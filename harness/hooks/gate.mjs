#!/usr/bin/env node
// Quality gate. Runs lint and tests where files changed relative to the
// merge-base with origin/main, and when the base is doubtful (there is none, HEAD is detached,
// the branch is far from origin/main) — in every package; it prints the chosen scope and the reason
// as a line «[gate] scope …». Caches green results by a fingerprint of the
// content (a hit is printed as «[gate] green (…): … (cache)») and exits
// with code 2 on red («[gate] red (…): …»).
//
//   node gate.mjs fast   -> the per-ticket profile (TaskCompleted / TeammateIdle, through gate.sh)
//   node gate.mjs full   -> everything (by hand or when an epic closes)
//
// The repository is identified by its common git directory, not by its path: worktrees
// live both inside the repository and next to it (acme-review, acme-hotfix).
//
// The main rule: «nothing ran» is not «green». The red marker
// is removed only by a run that actually checked something, and the one a `full` left only by a
// green `full` or by a green run on another commit (isRedFull in gate-paths.mjs).
//
// A warning is not a verdict. After the scope line the gate prints one line per file that the
// diff from the merge-base took over 1000 lines:
//   [gate] warning: file over 1000 lines: <path> (<lines at the merge-base> → <lines now>)
// It changes nothing else: the exit code, the verdict line, the verdict file, the markers and the
// cache are the same as without it, and a cache hit prints it again (see sizeWarnings below).
//
// Exit codes:
//   0 — green, «nothing ran», «not verified — environment
//       unavailable» (the unverified marker) or a directory outside git — they are told apart by
//       the «[gate] …» line, not by the code;
//   2 — red (TaskCompleted / TeammateIdle do not let the work finish on this code); also an
//       unknown profile (see "The profile argument" below), which writes nothing;
//   3 — not verified: neither green nor red. The line «[gate] not verified: …»
//       names the reason: the project is not registered in gate/config.json; the registry
//       cannot be read or the resolver crashed; the list of workspaces holds an entry the
//       resolver cannot read, or a package.json cannot be read; node was not found (that one
//       is said by gate.sh, see "Without node" below). The code does not block hooks
//       (only 2 blocks). The gate leaves a marker per tree and session; stop.mjs
//       tells the model about it at most once per session per repository
//       (through additionalContext — that costs the model an extra turn, hence only once)
//       and does not hold the turn. Agents put code 3 into not_verified, skills do not merge on it.
//   129, 130, 143, 149 (128 + the number of a signal) — the gate itself was stopped. This run
//       wrote no verdict, marker or cache entry of its own, removed the verdict file of the run
//       before and left its start marker, which bin/verify reads as "interrupted"; the work is not
//       verified: see "A run that was stopped" below, which also names the first moments of a run,
//       where an earlier verdict file may stay.
//
// The verdict file (a machine contract, so it carries no words of any one language).
// Every run inside a git worktree overwrites <state>/verdict-<tag>.json (the same folder and tag as
// the markers) with the outcome of that run; worfy reads it instead of the «[gate] …» line. A
// directory outside git leaves no file. The markers, the «[gate] …» lines and the exit codes stay
// as they are: stop.mjs, skills and agents read them. The file is one JSON object:
//   version  — 1;
//   outcome  — "green" | "red" | "unverified" | "none" (none = nothing ran, which is not green);
//   profile  — the profile argument ("fast" | "full");
//   worktree — the worktree root (git rev-parse --show-toplevel);
//   key      — the key of the gate registry entry, or null when the project was not determined;
//   head     — the SHA of HEAD, or null;
//   exit     — the exit code of this run (green 0, red 2, unverified 0 or 3, none 0);
//   at       — the time of the run, UTC, ISO 8601 without fractions (2026-10-07T12:00:00Z);
//   reason   — one line in English for "unverified" and "none", and for any outcome when the worktree
//              changed during the run (see `tree`), else null;
//   total_ms — how long the run took, in whole milliseconds (see "The timings" below), or null
//              when the run ended before the hook input was read;
//   steps    — [{ step, package, script, ms, exit }]: each script the run started, in order;
//   cached   — [{ step, ms, at }]: each script the green cache answered for, with the time it took
//              in the green run that wrote the entry, or null (see gate-log.mjs);
//   run      — the id of this run, the one of its start marker (below): <pid>-<8 hex digits>;
//   tree     — the fingerprint of what the worktree held as the run started: HEAD, uncommitted changes
//              and untracked files git does not ignore (treeFingerprint in gate-paths.mjs), or null
//              when there is none (no commit yet, or an untracked entry that cannot be read as a file,
//              such as a nested git repository). Null too when the worktree changed during the run: the
//              gate counts the fingerprint again right before it writes the outcome down, and looks
//              whether a file was written or changed meanwhile (writeStamps), even with the same
//              content — edited and put back, or written anew by a script. What the scripts saw is then unknown: `reason` says
//              «the worktree changed during the run» and names the first such file, and no package
//              of the run gets an entry in the green cache.
// `run` and `tree` came later than the rest, under the same version: a reader that does not know
// them reads the file as before. The file gate.sh writes without node carries neither.
//
// The start marker. Once it knows the worktree and its signal handlers are in place, every run writes
// <state>/started-<tag>.json, {"run": <id>, "at": <UTC time>}, over the one of the run before, and
// only then counts `tree`. A finished run leaves a verdict file with the same `run`; a run that was
// stopped, or killed with no chance to clean up (SIGKILL), leaves a marker newer than the verdict
// file and with another id. bin/verify reads both and answers whether the verdict is about this
// worktree as it is now: an older green after such a run is never taken for the new run's.
// A run removes the marker and the verdict file of every other worktree that is gone (removeGone).
// The output logs (see gate-log.mjs). The whole output of every script the gate runs, green ones
// too, goes to <state>/logs/<tag>/<run>/<NN>-<label>.log. The report of a failed script keeps its
// last 40 lines right under «--- FAILED: <label>», then, for Playwright-shaped output, the failure
// blocks above those lines under «--- Playwright failures above the last 40 lines …», then the
// line «--- full output (<N> lines): <path>». The logs are written with the outcome, so a run that
// was stopped leaves none, and a cache hit runs nothing and writes no log.
//
// The failure records (a contract for projects; the format is gate-failures.mjs). The gate does not
// know the tests of a script, so the project tells it: each script runs with GATE_FAILURES_FILE,
// the path of a file of its own, <state>/.run-<tag>-<pid>-<NN>.failures.jsonl, which no other script
// sees. The project's reporters append one JSON line per failed test there: the fields of a failure
// record (runner, file, line, name, test, ms, error, attempt, rerun) without `step`, which the gate
// adds. The gate reads and removes that file as soon as the script ends — and its signal handler
// removes it if the run is stopped meanwhile — and keeps the lines until the outcome. A red run then
// writes the run file <state>/failures/<tag>--<run>.json (<tag>/<run> names the run's log folder)
// with a record per line of each failed script: only the fields above are kept, each line passes
// scrubRecord here, whatever the project scrubbed, and a line that is not a failure record after
// that is skipped. A failed script that left no usable line — or skipped some — gets one record of
// the step: runner, file and name null, its error the first line of its output that holds
// «error», «Error» or «FAIL», else its last line that holds anything, scrubbed; `skipped` counts
// the lines left out. A script whose environment is missing (see UNVERIFIABLE) gives no record, nor
// do a green run, a run where nothing ran and a run that was stopped. `dirty` says whether `git
// status --porcelain` printed anything before the first script. After the run file the gate removes
// the records older than 60 days (pruneFailures). The red report ends with one line,
//   --- failure records: <file> (<n> tests, <m> steps without tests)
// or «--- failure records: not saved, <why>». The verdict file, the markers, the cache, the
// «[gate] …» lines and the exit codes do not depend on any of this.
//
// The timings. Each script, as it ends, prints a line on stdout:
//   [gate] time (<profile>): <label> <s> s            (« (exit <code>)» after it when it failed)
// A run that ran scripts or took them from the cache prints, right above its verdict line and on
// the same stream, one line with how long the run took and each script in it:
//   [gate] time (<profile>): <s> s in all; <label> <s> s, …; cached: <label> (green run <s> s), …
// A cached script is shown with the time it took in the green run that wrote the cache entry, or
// «(no recorded time)». "In all" is counted from the moment the hook input was read (up to 2 s of
// waiting on an open stdin are left out) to the outcome. The same figures, in milliseconds and with
// each script's exit code, go to the verdict file and to timings.json in the folder of the run's
// logs (see gate-log.mjs). The verdict line stays the last line of its stream, and its words do not
// change.
//
// The verdict file is written whole or not at all: a temporary file in the same folder, then a rename. A run
// that could not write it removes the previous file, so the file never tells an older run's outcome.
// One case is left on Windows: while another process holds the file open, it can be neither
// replaced nor removed. The gate tries for half a second (see `patiently`); a file held longer
// than that stays as it is and tells the outcome of the run before.
//
// The queue of the heavy checks (lib/heavy-queue.cjs). Each script the gate starts waits for a place among the heavy
// checks of this computer, one place per script and not per run, and says so on stdout while it waits. In a hook, whose
// limit is 900 s, the scripts of a run wait 5 minutes together. Else a script waits until 9 minutes after the run began,
// the time of the scripts before it counted, as an agent's Bash call takes 10 at most. bin/wave-gate, which runs by itself, and
// the gate full of one PR, which the orchestrator starts in the background, ask for 25 minutes together with GATE_LONG_WAIT=1;
// no script sees that variable (GATE_WAIT_MS).
// A script with no place by then does not run, and the run is not verified, never red. The time of a script is its own, without the wait.
// shortcut: a gate killed with SIGKILL frees the place while its script may still run, redo when the start through
// spawnSync goes, which names the child only once it has ended.
//
// A script that a signal ended is a failed script: an out-of-memory kill (SIGKILL), a crash of
// native code (SIGSEGV, SIGABRT), a SIGTERM, SIGINT or SIGHUP the script got or sent itself. The
// run is red like any other failed script — code 2, the red marker, a red verdict file — and the
// report names the signal.
//
// A run that was stopped leaves nothing behind but its start marker. Stopped means that the gate itself was told to
// stop and its own signal handler ran (a hook that ran out of time, Ctrl-C in the window of the
// gate): the gate exits with 128 + the number of the signal (SIGHUP 129, SIGINT 130, SIGTERM
// 143, Ctrl+Break of Windows 149) and writes no marker, no cache entry and no verdict file; the
// verdict file of the run before is removed, its markers stay. Its start marker stays too: that is
// how bin/verify tells that the run began and never ended.
// The gate looks for that signal (see "a signal while the gate waits"): after each call to the
// resolver or a script, after a call to git that a signal ended, before the cache answers and
// before a script starts, and once more right before the outcome is written down. A signal that
// comes during a call to git that ends well is seen at the next of these places, before any answer
// of that git is taken for a verdict or written down. Ctrl-C reaches the gate and the child it
// waits for, so the child's answer is never read before the handler of the gate has had its turn:
// the empty output of a killed `git diff` is not a clean tree, and a killed script does not make
// the run red. A child that a signal ended alone — no signal to the gate within half a second — is
// no answer either: a git ends the run as «[gate] not verified: git … was ended by the
// signal …» with code 3, the resolver as a resolver that crashed (code 3, the line names the
// signal), a script as a failed script (code 2). A git or a resolver whose output went past the
// limit the gate reads is ended by Node itself with SIGTERM: the line says so, not "the signal". Once the outcome is being written down, a signal no longer changes it: the gate
// exits with the code of that outcome.
// Two moments are left: a signal before the handlers exist — the first tens of milliseconds of
// the process, or the up to 2 s the gate waits on an open stdin that sends nothing — ends the
// process by the signal's default action. The code is the same, but the verdict file of an earlier
// run may still be in place. Such a run has not written its start marker yet either, so bin/verify
// still reads the earlier verdict, as the verdict about the worktree only while `tree` matches.
// An error inside the gate itself — a git that a signal ended alone among them — ends as «[gate]
// not verified: …» with code 3, the marker nokey-broken-<tag>-<session> and no verdict file:
// the file of the run before is removed. One call is before all that: the first call to git, the
// one that finds the worktree. Until it answers, the gate knows neither the worktree's verdict file
// nor its tag, so an error there (git ended alone) leaves the verdict file of the run before in
// place and no marker.
//
// Without node this file cannot run, so the hooks do not start it themselves: hooks.json calls
// gate.sh, a launcher in bash next to this file. The launcher finds node — on PATH, else in the
// places a hook with a bare PATH misses — and starts this file with the same arguments and
// stdin. With no node anywhere it answers itself, as the bash gate this file replaced did:
// «node not found», code 3, the marker nokey-broken-<tag>-<session> and an "unverified" verdict
// file in place of the one of the run before. Rules, skills and agents run this file as
// `node …/gate.mjs`: with no node on their PATH that command fails with code 127 before a line
// of the gate runs and nothing is written, so a verdict file of an earlier run stays as it is.
// The launcher departs from two rules of the Harness: a hook command names `node`, not a script
// started by its first line; and nothing outside tests needs bash. It exists because nothing else
// can replace a stale verdict when node is missing. That gate.sh is the entry point of the hook
// was decided on 2026-10-14.
//
// One file for macOS, Linux and Windows: no shell utility, no path of one machine.
// Child processes get the PATH of this process plus the folder of the node that runs the gate
// and PNPM_HOME when it is set.

// The profile argument. `node gate.mjs [<profile>]`, `fast` when none is given. A profile is known
// when it is `fast` or `full` (the hooks and the skills run these two, and a project whose registry
// entry has no scripts for them answers "nothing ran") or a key of `root` or `workspace` in
// some entry of the gate registry. `--help` and `-h` print the usage and exit with 0; any other
// unknown profile — an option such as `--verbose` among them — prints the usage on stderr and exits
// with 2. Both happen before the run starts: no folder, verdict file, marker or cache entry is made
// or removed. Before this check a `--help` ran as a profile of that name and wrote a verdict file
// `none` into the state folder of whoever ran it. A registry that cannot be read leaves the name to
// the run, which reports that registry as it always has (code 3).

import { spawn, spawnSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { cachedTimes, cacheTimeRecord, playwrightFailures, pruneLogs, runLogDir, stepLine, timingLine, writeScriptLog, writeTimings } from "./gate-log.mjs"
import { endedBySignal, firstWritten, gateConfigFile, gateStateDir, harnessHome, isRedFull, readRedMarker, repositoryRoot, startedFileName, treeFingerprint, worktreeRoot, worktreeTag, writeStamps } from "./gate-paths.mjs"
import { git as GIT } from "./eval-env.cjs"
import { GATE_WAIT_MS, takePlace } from "../lib/heavy-queue.cjs"

const WINDOWS = process.platform === "win32"
const USAGE = "usage: node gate.mjs [<profile>]   profile: fast (the default), full, or a key of root or workspace in the gate registry\n"
if (process.argv[2] === "--help" || process.argv[2] === "-h") {
    process.stdout.write(USAGE)
    process.exit(0)
}
const PROFILE = process.argv[2] || "fast"
// The scripts next to this one: the folder of its real file, not of a symlink to it.
const HERE = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)))
const CONFIG = gateConfigFile()
if (!knownProfile(PROFILE, CONFIG)) {
    process.stderr.write(`[gate] unknown profile: ${PROFILE}\n${USAGE}`)
    process.exit(2)
}
process.env.CLAUDE_GATE_CONFIG = CONFIG // the resolver reads the same registry
const STATE = gateStateDir()
const CACHE = path.join(STATE, "cache")
const BLOCKS = path.join(STATE, "stop-blocks") // stop.mjs counters and "once" files
const RESOLVE = process.env.CLAUDE_GATE_RESOLVE || path.join(HERE, "gate-resolve.mjs")
const GIT_OUTPUT_MAX = 1024 ** 3

const say = (text) => process.stdout.write(`${text}\n`)
const complain = (text) => process.stderr.write(`${text}\n`)
const lines = (text) => (text ? text.split("\n") : [])
// The plan of gate-resolve.mjs: one JSON object per line, one line per package — its folder (`dir`),
// its name ("" — the root, or a package.json without one), its scripts, the paths of its fingerprint, those outside
// every package and what it was added from. null when a line is not such an object: a plan the gate cannot read must
// not pass for a short one.
const readPlan = (text) => {
    const list = (value) => value === undefined || (Array.isArray(value) && value.every((item) => typeof item === "string"))
    try {
        const plan = lines(text)
            .map((line) => line.replace(/\r$/, ""))
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        const valid = (p) => typeof p?.dir === "string" && typeof p.name === "string" && Array.isArray(p.scripts) && list(p.scripts) && list(p.fingerprint) && list(p.outside) && list(p.addedFrom)
        return plan.every(valid) ? plan : null
    } catch {
        return null
    }
}
// A folder as the gate's lines name it: as it is, or in quotes, escaped as JSON, when it holds a
// control character (a tab, a line break) that would break the line or hide in it.
const shown = (dir) => ([...dir].some((c) => c < " " || c === "\x7f") ? JSON.stringify(dir) : dir)
const sha1 = (data) => crypto.createHash("sha1").update(data).digest("hex")
const utcNow = () => new Date().toISOString().replace(/\.\d+Z$/, "Z")

let repo = "" // the worktree root, as git prints it
let tag = "" // the worktree tag in the names of markers and verdict files
let KEY = "" // the registry key; set once the resolver has named the project
let PM = "" // the package manager of the registry entry
let SESSION = ""
let mb = "" // the merge-base of HEAD with the base branch, or empty
let changed = [] // paths changed relative to the merge-base, plus the worktree and the index
let verdictFile = ""
// The id of this run in the start marker and the verdict file, made as the tail of a temporary file name is.
const RUN = `${process.pid}-${crypto.randomBytes(4).toString("hex")}`
let tree = null // the fingerprint of the worktree as the run started (treeFingerprint), for the verdict file; null once the worktree is found changed during the run
let stamps = null // when each file of the worktree was last written, as the run started (writeStamps)
let disturbed = null // why the verdict is not about the worktree as the run started, in English; set by `settle`
let verdictWritten = false
let head = null // the SHA of HEAD for the verdict file, read by `settle`
let settled = false // the outcome is about to be written down: a signal no longer stops the run
let outcomeCode // the exit code of the outcome being written down, set by `settle`
let code // the exit code of the run, once main has returned
let began = null // performance.now() once the hook input is read: the start of "in all"
let totalMs = null // how long the run took, fixed when the outcome is known
const steps = [] // { step, package, script, ms, exit } of each script that ran
const cachedSteps = [] // { step, ms, at } of each script the cache answered for
let failuresFile = null // the GATE_FAILURES_FILE of the script running now, for the signal handler
let dirty // whether `git status --porcelain` printed anything before the first script

// --- a signal while the gate waits -------------------------------------------------------------
// A signal sent to the gate itself (a hook that ran out of time, Ctrl-C) waits while the gate
// waits for a child in a call that blocks it — git, the resolver, a script. Its handler (see
// main) runs when the event loop next looks for events, so the gate lets the loop go round after
// such a call and before it takes any answer as a verdict or writes anything down. Twice: an
// immediate set by code that runs from that look itself (as after stdin was read) comes before the
// next look, and only the one set from an immediate comes after it. Measured: one turn delivers
// nothing in that case.
//
// `childSignal` — the signal that ended the child, if one did. A signal to the whole process group
// reaches its processes one after another, so the gate may see the child ended before its own copy
// has come; it waits half a second for it before it reads the child as ended alone.
const STOP_WAIT_MS = 500
const turn = () => new Promise((resolve) => setImmediate(resolve))
async function stopIfTold(childSignal) {
    if (childSignal) await new Promise((resolve) => setTimeout(resolve, STOP_WAIT_MS))
    await turn()
    await turn()
}

// Called right before the outcome is written down, and nothing after it starts a child: what the
// verdict file needs from git is read first, then a pending signal still ends the run as stopped.
// After it the outcome is written in one go, and a signal only ends the gate with that outcome's code.
// `exit` is that code: the signal handler takes it from here, not from the return of main, so it
// holds even if the code between `settle` and the return of main ever waits for something.
async function settle(exit) {
    head = gitText("rev-parse", "-q", "--verify", "HEAD") || null
    if (tree !== null) {
        // Both: the fingerprint tells a change that is still there, the time of the last write one
        // that was undone before the run ended.
        const same = treeFingerprint(repo) === tree
        const written = firstWritten(repo, stamps)
        if (!same || written !== null) {
            tree = null
            disturbed = `the worktree changed during the run${written === null ? "" : `: ${written}`}`
        }
    }
    await stopIfTold()
    outcomeCode = exit
    settled = true
}

// --- stdin ------------------------------------------------------------------------------
// Hooks send JSON on stdin and close it. When run by hand from the Bash tool, stdin is open and
// empty, and reading to the end would wait forever (that is how the gate "hung" until the owner
// asked "Are you stuck?"): read while data comes, and stop after two seconds of
// silence. On a terminal (stdin is a TTY) there is nothing to read.
const STDIN_SILENCE_MS = 2000
function readHookInput() {
    return new Promise((resolve) => {
        let stdin
        try {
            stdin = process.stdin // a closed descriptor 0 makes this getter throw
        } catch {
            return resolve("")
        }
        if (stdin.isTTY) return resolve("")
        let text = ""
        let timer = null
        const done = () => {
            clearTimeout(timer)
            stdin.removeAllListeners("data")
            stdin.pause()
            resolve(text)
        }
        const wait = () => {
            clearTimeout(timer)
            timer = setTimeout(done, STDIN_SILENCE_MS)
        }
        stdin.setEncoding("utf8")
        stdin.on("data", (chunk) => {
            text += chunk
            wait()
        })
        stdin.on("end", done)
        stdin.on("error", done)
        wait()
    })
}

// --- git ---------------------------------------------------------------------------------
// A git that a signal ended gave no answer: its empty output would read as "no edits" or "nothing
// changed", and the cache would answer for a tree it never saw. The run ends at the catch below main.
// So does a git whose output went past GIT_OUTPUT_MAX: Node ends such a child itself with SIGTERM,
// and its cut output is no answer either, but no signal came from outside.
function git(args, options = {}) {
    const run = spawnSync(GIT, ["-C", repo, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        maxBuffer: GIT_OUTPUT_MAX,
        windowsHide: true,
        ...options,
    })
    if (tooMuchOutput(run)) throw new Error(`git ${args.join(" ")} ${OUTPUT_PAST_LIMIT}`)
    if (run.signal) throw endedBySignal(`git ${args.join(" ")}`, run.signal)
    return run
}

// A child whose output went past `maxBuffer`: Node ended it with SIGTERM itself, so its `signal`
// names no signal that came from outside.
const tooMuchOutput = (run) => run.error?.code === "ENOBUFS"
const OUTPUT_PAST_LIMIT = "wrote more output than the gate reads, and Node ended it"
// How a child that failed ended, in English, for a reason: past the output limit, by a signal from
// outside, or with an exit code.
function howEnded(run) {
    if (tooMuchOutput(run)) return OUTPUT_PAST_LIMIT
    if (run.signal) return `was ended by the signal ${run.signal}`
    return `exited with code ${run.status ?? 1}`
}
// The signal from outside that ended a child, if one did: what `stopIfTold` waits on.
const outsideSignal = (run) => (tooMuchOutput(run) ? null : run.signal)
const gitOk = (...args) => git(args).status === 0
// The output without its last line break, or empty when git failed.
const gitText = (...args) => {
    const run = git(args)
    return run.status === 0 ? run.stdout.replace(/\n+$/, "") : ""
}

// --- the verdict file and the markers ----------------------------------------------------
// Writes <state>/verdict-<tag>.json (see the header). A failed write changes nothing else: the
// markers, the line and the code stay; the exit handler in main removes the previous file.
function writeVerdict(outcome, exit, reason) {
    const why = [reason, disturbed].filter(Boolean).join("; ")
    const verdict = {
        version: 1,
        outcome,
        profile: PROFILE,
        worktree: repo,
        key: KEY || null,
        head,
        exit,
        at: utcNow(),
        reason: why ? why.replaceAll("\n", " ") : null,
        total_ms: totalMs ?? (began === null ? null : Math.round(performance.now() - began)),
        steps,
        cached: cachedSteps,
        run: RUN,
        tree,
    }
    const tmp = path.join(STATE, `.verdict-${tag}.${process.pid}-${crypto.randomBytes(4).toString("hex")}`)
    try {
        fs.writeFileSync(tmp, `${JSON.stringify(verdict)}\n`, { flag: "wx" })
        patiently(() => fs.renameSync(tmp, verdictFile))
        verdictWritten = true
    } catch {
        remove(tmp)
    }
}

// Writes the start marker <state>/started-<tag>.json, {run, at}, as the run starts (see the header),
// whole or not at all, as the verdict file. A marker that cannot be written takes the one of the run
// before with it: an older run's id must not stand for this run.
function writeStarted() {
    const file = path.join(STATE, startedFileName(tag))
    const tmp = path.join(STATE, `.started-${tag}.${RUN}`)
    try {
        fs.writeFileSync(tmp, `${JSON.stringify({ run: RUN, at: utcNow() })}\n`, { flag: "wx" })
        patiently(() => fs.renameSync(tmp, file))
    } catch {
        remove(tmp)
        remove(file)
    }
}

// On Windows a file that another process holds open cannot be replaced, and often cannot be
// removed: the answer is EPERM, EBUSY or EACCES until the other process closes it. worfy reads the
// verdict file for a moment at a time, so the action is tried again: ten times, 50 ms apart.
const HELD = new Set(["EPERM", "EBUSY", "EACCES"])
const HELD_TRIES = 10
const HELD_PAUSE_MS = 50
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
function patiently(action) {
    for (let tries = 1; ; tries++) {
        try {
            return action()
        } catch (error) {
            if (tries >= HELD_TRIES || !HELD.has(error?.code)) throw error
            pause(HELD_PAUSE_MS)
        }
    }
}

const writeMarker = (file, text) => {
    try {
        fs.writeFileSync(file, text)
    } catch {}
}
const remove = (file) => {
    try {
        patiently(() => fs.rmSync(file, { force: true }))
    } catch {}
}

// A name of a file made of `text`: every character that is not safe in a file name on every
// system — a separator, a colon, a space — becomes `_`.
const fileNamePart = (text) => text.replace(/[^A-Za-z0-9._-]/g, "_")

// Files of `dir` whose name passes `mine` and that were not touched for more than a week.
function removeOld(dir, mine) {
    const limit = Date.now() - 8 * 24 * 60 * 60 * 1000
    let names = []
    try {
        names = fs.readdirSync(dir)
    } catch {}
    for (const name of names.filter(mine)) {
        const file = path.join(dir, name)
        try {
            if (fs.statSync(file).mtimeMs < limit) fs.rmSync(file)
        } catch {}
    }
}

// Removes the start marker and the verdict file of every worktree that is gone (`git worktree remove`);
// the verdict file names it. Never by age: bin/verify takes a verdict for current only with the start
// marker of its own run, so a marker of a worktree that is still there stays however old it is. The
// marker goes first: if the removal stops between the two, the verdict file still names the worktree
// for the next run.
function removeGone() {
    let names = []
    try {
        names = fs.readdirSync(STATE)
    } catch {}
    for (const name of names) {
        const other = /^verdict-([0-9a-f]{8})\.json$/.exec(name)?.[1]
        if (!other || other === tag) continue
        const file = path.join(STATE, name)
        try {
            const { worktree } = JSON.parse(fs.readFileSync(file, "utf8"))
            if (typeof worktree !== "string" || !path.isAbsolute(worktree) || !isGone(worktree)) continue
            fs.rmSync(path.join(STATE, startedFileName(other)), { force: true })
            fs.rmSync(file, { force: true })
        } catch {}
    }
}
// Only "no such folder" counts: a folder that cannot be looked at may still be there.
function isGone(dir) {
    try {
        fs.statSync(dir)
        return false
    } catch (error) {
        return error?.code === "ENOENT" || error?.code === "ENOTDIR"
    }
}

// "Could not verify" without a project key: code 3, the line «[gate] not
// verified: …» and a marker for stop.mjs. The marker is per tree and per session
// (nokey-<kind>-<tree>-<session>); with no session it is "anon", and stop.mjs takes such a
// marker only if it is newer than the start of its own session.
//   kind — unregistered | broken, text — what follows «not verified: »,
//   explain — an explanation for the model. Both go into the marker: "<text>. <explain>".
//   reason — the reason in English for the verdict file.
async function notVerified(kind, text, explain, reason) {
    await settle(3)
    writeMarker(path.join(STATE, `nokey-${kind}-${tag}-${SESSION || "anon"}`), `${text}. ${explain}\n`)
    writeVerdict("unverified", 3, reason)
    complain("[gate] not verified: " + text)
    complain(explain)
    return 3
}

// A path under the home folder with `~` in its place, as the message about the registry shows
// it. On Windows the rest gets `/`: that is how Git Bash, where the agent types, spells it.
function shortHome(file) {
    const home = os.homedir()
    if (!home) return file
    if (!WINDOWS) return file.startsWith(home) ? `~${file.slice(home.length)}` : file
    const fold = (p) => p.replaceAll("\\", "/").toLowerCase()
    return fold(file).startsWith(fold(home)) ? `~${file.slice(home.length).replaceAll("\\", "/")}` : file
}

// --- what changed --------------------------------------------------------------------------
// A rename counts as its two paths (`--no-renames`: the old path arrives as a deletion), so a file
// moved from one package to another puts both in the scope. `-z`: the paths come NUL-separated,
// never quoted or escaped. `--untracked-files=all`: without it git names a new folder alone (`src/new/`), and neither
// root_if nor the list of workspaces knows the files in it: a broken new file was not checked, whatever the person's
// status.showUntrackedFiles says. An untracked nested repository stays one entry with a trailing slash.
function changedPaths() {
    const nul = (text) => (text ? text.split("\0") : [])
    const found = []
    // the worktree and the index: two status letters and a space, then the path
    for (const entry of nul(git(["status", "--porcelain", "--untracked-files=all", "--no-renames", "-z"]).stdout)) found.push(entry.slice(3))
    // everything the branch added on top of its base
    if (mb) for (const file of nul(git(["diff", "--name-only", "--no-renames", "-z", `${mb}...HEAD`, "--"]).stdout)) found.push(file)
    return [...new Set(found.filter(Boolean))].sort()
}

// --- files that grew past the size limit --------------------------------------------
// Counting lines is a deterministic check, so it lives here and not in a reviewer's prompt. The
// rule is about crossing the limit: a file that was already longer at the merge-base is left alone.
const FILE_LINES_MAX = 1000

// Each long file costs a few calls of git, so only so many are looked up: a new folder of a package manager that no
// .gitignore names holds thousands of them, and the gate would stand on this warning for minutes.
const LONG_FILES_MAX = 100

// Not counted: lock files and generated files — nobody writes or reads them by hand.
const SIZE_EXEMPT =
    /(\.lock|-lock\.json|-lock\.yaml|\.min\.js|\.map|\.snap)$|(^|\/)(npm-shrinkwrap\.json|go\.sum)$|(^|\/)(dist|out|build)\//

// The lines of a file's bytes. A last line without a line break counts, as it does for git.
function countLines(bytes) {
    if (!bytes || !bytes.length) return 0
    let count = bytes[bytes.length - 1] === 10 ? 0 : 1
    for (let at = bytes.indexOf(10); at !== -1; at = bytes.indexOf(10, at + 1)) count++
    return count
}

// Prints the warning lines for the paths in `changed`. Without a merge-base there is nothing to
// compare with, and the check is skipped silently. It only reads: the worktree, the index and the
// gate state are left as they are.
function sizeWarnings() {
    if (!mb || !changed.length) return
    let long = 0
    let renames = null // new path -> old path, read from git once and only when a long file is new
    for (const file of changed) {
        if (SIZE_EXEMPT.test(file)) continue
        const full = path.join(repo, file)
        let now
        try {
            // a deleted file, a folder (a submodule) and a symlink are not files to count
            if (!fs.lstatSync(full).isFile()) continue
            // Most files stop here, with no call to git: only a file that is long now is looked up.
            now = countLines(fs.readFileSync(full))
        } catch {
            continue
        }
        if (now <= FILE_LINES_MAX) continue
        if (++long > LONG_FILES_MAX) {
            say(`[gate] warning: more than ${LONG_FILES_MAX} changed files are over ${FILE_LINES_MAX} lines; the others from ${file} on are not named. Is a generated folder missing in .gitignore?`)
            return
        }
        // binary — by content or by .gitattributes: git prints "-" instead of the line counts
        if (git(["diff", "--no-index", "--numstat", "--", "/dev/null", file]).stdout?.startsWith("-\t")) continue
        // The file at the merge-base: under the same path, or under its old one after a rename —
        // a long file that only moved did not grow. A path that is in neither place is a new file.
        let old = file
        if (!gitOk("cat-file", "-e", `${mb}:${file}`)) {
            if (!renames) {
                renames = new Map()
                // -z: records of R<score>, the old path and the new one, each ended by NUL; the
                // paths are never quoted, so they match the real paths in `changed`
                const moved = (git(["diff", "-M", "--name-status", "-z", "--diff-filter=R", mb, "--"]).stdout ?? "").split("\0")
                for (let at = 0; at + 2 < moved.length; at += 3) {
                    const [from, to] = [moved[at + 1], moved[at + 2]]
                    if (to && !renames.has(to)) renames.set(to, from)
                }
            }
            old = renames.get(file) ?? ""
        }
        const before = old ? countLines(git(["cat-file", "blob", `${mb}:${old}`], { encoding: "buffer" }).stdout) : 0
        if (before > FILE_LINES_MAX) continue
        // A template literal on purpose: test/unit/gate-state.test.ts takes every double-quoted
        // «[gate] <word>» of this file for a verdict word, and this line is not a verdict.
        say(`[gate] warning: file over ${FILE_LINES_MAX} lines: ${file} (${before} → ${now})`)
    }
}

// --- starting the package manager ----------------------------------------------------------
// On macOS and Linux the package manager is started without a shell: the names of the package
// and the script are arguments of the process, and no shell reads them.
//
// On Windows pnpm, npm and yarn are usually `.cmd` files (pnpm installed by npm or corepack has
// no .exe), and Node does not start a .cmd or .bat without a shell (CVE-2024-27980: EINVAL). So:
//   - the gate finds the file itself, the way cmd.exe would — the folders of PATH, the extensions
//     of PATHEXT, but not the current folder. A package manager that is not installed is then
//     known before anything starts, in the same words on every system: cmd.exe says it in the
//     language of the system and in its console code page, which no sign below can match;
//   - the file is started through cmd.exe as one command line with every word in double quotes.
//     Inside double quotes cmd.exe still expands %NAME% and, when delayed expansion is on, !NAME!;
//     a double quote ends the quoting; `^` and a `\` before the closing quote change what the
//     batch file or the program behind it receives. No escaping makes these safe for every batch
//     file, so a command line with such a word is not given to cmd.exe at all;
//   - the command line runs in a console of its own, switched to UTF-8 (code page 65001) before
//     the cmd.exe that reads the line starts. cmd.exe names a missing tool in the language of the
//     system and in the code page of its console (Russian in code page 866 on the owner's PC),
//     which no sign below can match. A cmd.exe that starts in a UTF-8 console answers in English,
//     and so does every cmd.exe the package manager starts for a script, because they share that
//     console. A program that writes UTF-8 itself (node) is not affected. What it takes:
//       * the child gets pipes, never a file the gate opened. With a stream handed over like that
//         Node starts a child in the console of its parent, `windowsHide` or not, and `chcp`
//         there would change the window of a person who runs the gate by hand, or the console
//         another gate is running in. With pipes and `windowsHide` the child has a hidden console
//         of its own (measured both ways);
//       * a first cmd.exe runs `chcp 65001` and then starts a second cmd.exe, which reads the
//         line. `chcp 65001 &` in front of the line itself is not enough: the cmd.exe that reads
//         it has chosen its language by then (measured: a .cmd that calls a missing tool is
//         answered in Russian);
//       * the second cmd.exe gets the line through an environment variable, expanded late
//         (`/v:on`, `!NAME!`): the first cmd.exe then passes it on unread, with its `&`, `|`,
//         `<`, `>` and brackets as they are;
//       * stderr joins stdout inside the line (`2>&1`), so the two come in the order they were
//         written;
//       * Ctrl+C in the window of the gate does not reach a console of another process, so the
//         gate ends the script itself: it waits for cmd.exe without blocking, and a signal to
//         the gate ends cmd.exe with everything it started (`taskkill /t`) before the gate exits;
//       * the gate waits for the script, not for the pipe: a process the script left behind may
//         hold the pipe open, and what is still in the pipe is read for half a second at most;
//       * a line longer than cmd.exe takes (8191 characters with the command in front of it) is
//         not started: the second cmd.exe would get an empty line and end with code 0;
//   - cmd.exe is the one of the system (<SystemRoot>\System32), not ComSpec: ComSpec may name
//     another shell, which would read the command line in its own way;
//   - cmd.exe cannot stand in a network folder (it would start in the Windows folder instead).
//     There, and for a word cmd.exe cannot be given, an .exe or .com is started directly, in the
//     console of the gate, and a .cmd or .bat is not started: the gate says "could not verify"
//     and why.
const CMD_UNSAFE = /["%!^\r\n\0]|\\$/
const SYSTEM32 = path.win32.join(process.env.SystemRoot || process.env.windir || "C:\\Windows", "System32")
const CMD_EXE = path.win32.join(SYSTEM32, "cmd.exe")
const CHCP = path.win32.join(SYSTEM32, "chcp.com")
const TASKKILL = path.win32.join(SYSTEM32, "taskkill.exe")
// The environment variable that carries the command line to the second cmd.exe, and how long
// that line may be: measured, a value of up to 8144 characters runs whole.
const LINE_VARIABLE = "WORFY_GATE_LINE"
const LINE_LIMIT = 8000
// How long the gate reads on from the pipe of a script that has ended.
const PIPE_GRACE_MS = 500
// The cmd.exe the gate is waiting for on Windows, if any (see `throughCmd` and `endRunning`).
let running = null

function findOnWindows(command) {
    const exts = (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
    const names = [...(path.win32.extname(command) ? [command] : []), ...exts.map((ext) => command + ext)]
    const dirs = /[\\/]/.test(command)
        ? [repo]
        : (process.env.PATH || "")
              .split(";")
              .map((dir) => dir.replace(/^"|"$/g, ""))
              .filter(Boolean)
    for (const dir of dirs) {
        for (const name of names) {
            const file = path.win32.resolve(dir, name)
            try {
                if (fs.statSync(file).isFile()) return file
            } catch {}
        }
    }
    return null
}

const notFound = () => ({ error: Object.assign(new Error("not found"), { code: "ENOENT" }) })

// Ends the cmd.exe the gate is waiting for, with every process under it. A signal handler calls
// this: the script runs in a console of its own, where Ctrl+C in the window of the gate does not
// reach it.
function endRunning() {
    if (running?.pid === undefined) return
    spawnSync(TASKKILL, ["/pid", String(running.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true })
}

// Runs `line` — the command line for the second cmd.exe — in a hidden console of its own and
// waits for it without blocking, so that a signal handler can run meanwhile. Resolves with
// { result, out } as `start` returns them. `env` — variables added to those of the gate.
function throughCmd(line, env, cwd) {
    return new Promise((resolve) => {
        const chunks = []
        const late = []
        let child
        let done = false
        const finish = (result) => {
            if (done) return
            done = true
            running = null
            child?.stdout?.destroy()
            child?.stderr?.destroy()
            resolve({ result, out: Buffer.concat([...chunks, ...late]).toString("utf8") })
        }
        try {
            child = spawn(CMD_EXE, ["/d", "/v:on", "/s", "/c", `""${CHCP}" 65001 >nul 2>&1 & "${CMD_EXE}" /d /v:off /s /c !${LINE_VARIABLE}!"`], {
                cwd,
                env: { ...process.env, ...env, [LINE_VARIABLE]: line },
                stdio: ["ignore", "pipe", "pipe"],
                windowsHide: true,
                windowsVerbatimArguments: true,
            })
        } catch (error) {
            finish({ error })
            return
        }
        running = child
        child.stdout.on("data", (chunk) => chunks.push(chunk))
        // Only the first cmd.exe writes here: the line sends its own stderr to stdout.
        child.stderr.on("data", (chunk) => late.push(chunk))
        child.on("error", (error) => finish({ error }))
        child.on("exit", (status, signal) => {
            const timer = setTimeout(() => finish({ status, signal }), PIPE_GRACE_MS)
            child.on("close", () => {
                clearTimeout(timer)
                finish({ status, signal })
            })
        })
    })
}

// Starts `words` (a command and its arguments) in the folder `cwd` of the worktree and waits. Returns { result, out },
// through a promise when the start goes through cmd.exe: `result` is that of spawnSync (or its
// `status`, `signal` and `error` alone), or { refused: <why> } when Windows cannot be given these
// words safely; `out` is what the child wrote, stdout and stderr in the order they were written.
// `env` — variables added to those of the gate, the same on both paths.
function start(words, env = {}, cwd = repo) {
    const direct = (file) => captured((stdio) => spawnSync(file, words.slice(1), { cwd, stdio, env: { ...process.env, ...env }, windowsHide: true }))
    // An empty name is what a shell calls ": command not found"; spawnSync would throw on it.
    if (!words[0]) return { result: notFound(), out: "" }
    if (!WINDOWS) return direct(words[0])
    const file = findOnWindows(words[0])
    if (!file) return { result: notFound(), out: "" }
    const line = [file, ...words.slice(1)]
    const unsafe = line.find((word) => CMD_UNSAFE.test(word))
    let refused = ""
    if (/^[\\/]{2}/.test(path.win32.resolve(repo))) refused = `cmd.exe cannot start ${file} in the network folder ${repo}`
    else if (unsafe !== undefined) refused = `cmd.exe cannot be given ${JSON.stringify(unsafe)} safely (a quote, %, !, ^ or a trailing backslash)`
    if (refused) return /\.(exe|com)$/i.test(file) ? direct(file) : { result: { refused }, out: "" }
    // What `shell: true` would do, with the shell, the console and its code page chosen here.
    // /s makes cmd.exe drop the outer quotes and read the rest as it is.
    const command = `"${line.map((word) => `"${word}"`).join(" ")} 2>&1"`
    if (command.length > LINE_LIMIT) return { result: { refused: `cmd.exe cannot be given a command line of ${command.length} characters (${file} …)` }, out: "" }
    return throughCmd(command, env, cwd)
}

// The output of a child process started without cmd.exe, stdout and stderr in the order they
// were written: both go to one file in the state folder, which is read and removed. With no way
// to create the file the two are read apart and joined.
function captured(run) {
    const file = path.join(STATE, `.run-${tag}-${process.pid}.out`)
    let fd
    try {
        fd = fs.openSync(file, "w")
    } catch {
        const result = run(["ignore", "pipe", "pipe"])
        return { result, out: `${result.stdout ?? ""}${result.stderr ?? ""}` }
    }
    try {
        const result = run(["ignore", fd, fd])
        return { result, out: fs.readFileSync(file, "utf8") }
    } finally {
        try {
            fs.closeSync(fd)
        } catch {}
        remove(file)
    }
}

// Runs one script of the profile. pkg — the package name; empty = the repository root, or a package whose
// package.json has no name: no package manager can choose that one by a name, so it runs in its folder `dir`.
// Returns { rc, out }; { refused } too when the script was not started on purpose. A script
// that a signal ended has failed: `rc` is what a shell reports for it, 128 + the number of the
// signal (SIGKILL 137, SIGTERM 143), `out` is what the script wrote up to then plus one line
// that names the signal, and `signal` is its name. On Windows a script ends by a signal only when
// Node itself ended it. `env` — variables added to those of the gate for this script alone.
async function runScript(pkg, dir, script, env) {
    let words
    if (!pkg) words = [PM, "run", script]
    else if (PM === "pnpm") words = ["pnpm", "--filter", pkg, "run", script]
    else if (PM === "yarn") words = ["yarn", "workspace", pkg, "run", script]
    else words = ["npm", "run", script, "--workspace", pkg]
    const { result, out } = await start(words, env, pkg ? repo : path.join(repo, dir))
    if (result.refused) return { rc: 126, out: result.refused, refused: result.refused }
    // The words a shell would say: "command not found" is one of the signs of a missing environment.
    if (result.error?.code === "ENOENT") return { rc: 127, out: `gate: ${words[0]}: command not found` }
    if (result.error) return { rc: 126, out: `gate: ${words[0]}: ${result.error.message}` }
    // Without the line breaks at the end; on Windows a line break is CR LF.
    const text = out.replace(/[\r\n]+$/, "")
    if (result.signal) {
        const ended = `gate: ${words[0]}: ended by the signal ${result.signal}`
        return { rc: 128 + (os.constants.signals[result.signal] ?? 0), out: text ? `${text}\n${ended}` : ended, signal: result.signal }
    }
    return { rc: result.status ?? 1, out: text }
}

// A missing environment is not a defect in the code. It must not block, but it must
// not count as green either: such work stays unverified. The second sign is what cmd.exe says
// about a missing tool where bash says "command not found"; cmd.exe says it in English because
// the gate starts it in a console that is at UTF-8 already (see `start`). It is a sign on
// Windows only: elsewhere no shell says it, and a failed script that prints it has failed.
const UNVERIFIABLE = new RegExp(
    [
        "command not found",
        ...(WINDOWS ? ["is not recognized as an internal or external command"] : []),
        "Cache entry required but missing",
        "ENOENT.*node_modules",
        "Cannot connect to the Docker daemon",
        "Could not find a working container runtime",
        "docker daemon is not running",
        "ECONNREFUSED.*:5432",
        "could not connect to server",
    ].join("|")
)

// An environment line can also turn up in the stack trace of a real test failure.
// The sign of a live run matters more: if the tests reported, it is a failure, not the environment.
const REAL_FAILURE = /Tests?[ \t]+[0-9]+[ \t]+(failed|passed)|^ *FAIL |AssertionError|✗|Expected .* to/

// Whether `name` is a profile the gate can run (see "The profile argument" above). A registry that
// cannot be read or has no `repos` list says nothing against the name: the run reports it.
function knownProfile(name, config) {
    if (name === "fast" || name === "full") return true
    let repos
    try {
        repos = JSON.parse(fs.readFileSync(config, "utf8"))?.repos
    } catch {
        return true
    }
    if (!Array.isArray(repos)) return true
    const has = (table) => table !== null && typeof table === "object" && Object.hasOwn(table, name)
    return repos.some((entry) => entry !== null && typeof entry === "object" && (has(entry.root) || has(entry.workspace)))
}

// --- the failure records (see the header) ------------------------------------------------------
// True unless `git status --porcelain` printed nothing: a tree git could not tell about is not
// taken for a clean one. --no-optional-locks: the gate does not take the index lock from a git
// running in the worktree meanwhile.
function treeDirty() {
    const run = git(["--no-optional-locks", "status", "--porcelain"])
    return run.status !== 0 || run.stdout !== ""
}

// The lines a script's reporters wrote to its GATE_FAILURES_FILE; the file is removed. None when the
// script wrote nothing or the file cannot be read.
function takeLines(file) {
    let text = ""
    try {
        text = fs.readFileSync(file, "utf8")
    } catch {}
    remove(file)
    return text.split(/\r?\n/).filter((line) => line.trim() !== "")
}

// The fields of a failure record (gate-failures.mjs): a line keeps only these, so nothing else it
// carries reaches the run file unscrubbed.
const FAILURE_FIELDS = ["runner", "file", "line", "name", "test", "ms", "error", "attempt", "rerun"]

// The record of one line of a reporter, of the step `label`, scrubbed; null when the line is not a
// failure record once scrubbed. `run` is the run record it goes into: the check is that of the file.
// F — gate-failures.mjs.
function failureOf(F, line, label, ctx, run) {
    let value
    try {
        value = JSON.parse(line)
    } catch {
        return null
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null
    const record = F.scrubRecord({ step: label, ...Object.fromEntries(FAILURE_FIELDS.map((field) => [field, value[field]])) }, ctx)
    return F.checkRunRecord({ ...run, failures: [record] }) === null ? record : null
}

// The error of a failed script without test records: the first line of its output with «error»,
// «Error» or «FAIL», else its last line that holds anything; without control sequences, scrubbed,
// at most ERROR_CHARS characters. F — gate-failures.mjs.
function stepError(F, out, ctx) {
    const outLines = out.split(/\r?\n/)
    const line = outLines.find((l) => /error|Error|FAIL/.test(l)) ?? outLines.findLast((l) => l.trim() !== "") ?? ""
    return F.firstLine(F.scrub(F.firstLine(line, Infinity), ctx))
}

const userName = () => {
    try {
        return os.userInfo().username
    } catch {
        return ""
    }
}

// Writes the run file of a red run and removes the records past their time; returns the line of
// the red report. `failed` — [label, log file name, lines, ms] of each failed script, `outputs` —
// the output by log file name, `logDir` — the run's log folder, whose name is the run's.
// The modules of the records are loaded here, for a red run alone: one that is missing or broken
// costs the records of the run, never its verdict.
async function saveFailureRecords(failed, outputs, logDir) {
    let F
    let file
    let run
    try {
        F = await import("./gate-failures.mjs")
        const privacy = createRequire(import.meta.url)("../lib/privacy.cjs")
        const home = harnessHome()
        const ctx = { repo, home: os.homedir(), user: userName(), host: os.hostname(), deny: privacy.personal(home).deny }
        run = {
            version: 1,
            kind: "run",
            run: `${tag}/${path.basename(logDir)}`,
            at: utcNow(),
            key: KEY || null,
            profile: PROFILE,
            head,
            outcome: "red",
            computer: F.ensureComputer(home),
            dirty: dirty !== false,
            failures: [],
        }
        for (const [label, name, lines, ms] of failed) {
            const own = lines.map((line) => failureOf(F, line, label, ctx, run)).filter(Boolean)
            const skipped = lines.length - own.length
            run.failures.push(...own)
            if (!own.length || skipped) {
                const error = stepError(F, outputs.get(name) ?? "", ctx)
                run.failures.push({ step: label, runner: null, file: null, line: null, name: null, test: null, ms, error, attempt: 1, rerun: null, ...(skipped ? { skipped } : {}) })
            }
        }
        file = F.writeRunFile(STATE, run)
    } catch (error) {
        const why = String(error?.message ?? error).split(/\r?\n/)[0].trim()
        return `--- failure records: not saved, ${why || "unknown error"}\n`
    }
    // Errors are left alone, as in pruneLogs: the file of this run is written.
    try {
        F.pruneFailures(STATE)
    } catch {}
    const tests = run.failures.filter((f) => f.runner !== null).length
    return `--- failure records: ${file} (${tests} tests, ${run.failures.length - tests} steps without tests)\n`
}

// --- the run --------------------------------------------------------------------------------
async function main() {
    try {
        fs.mkdirSync(CACHE, { recursive: true })
        fs.mkdirSync(BLOCKS, { recursive: true })
    } catch {}

    const hookIn = await readHookInput()
    began = performance.now()

    // Whose session this is: session_id from the hook JSON, else CLAUDE_CODE_SESSION_ID (a
    // manual run from the Bash tool sees it; subagents have the same one as their parent).
    // Needed so that the "could not verify" marker without a project key is delivered only to
    // the session that ran the gate, not to a neighbouring one in the same tree.
    SESSION = /"session_id"\s*:\s*"([^"]+)"/.exec(hookIn)?.[1] || process.env.CLAUDE_CODE_SESSION_ID || ""
    SESSION = SESSION.replace(/[^A-Za-z0-9_-]/g, "_")

    // The package manager and what it starts must find node and pnpm also where the PATH of the
    // hook is a bare one: the folder of this node and PNPM_HOME go after the PATH of the process.
    const known = (process.env.PATH || "").split(path.delimiter)
    const extra = [path.dirname(process.execPath), process.env.PNPM_HOME].filter((dir) => dir && !known.includes(dir))
    if (extra.length) process.env.PATH = [process.env.PATH, ...extra].filter(Boolean).join(path.delimiter)

    // What is checked is the worktree; what is identified is the repository as a whole.
    repo = worktreeRoot() ?? ""
    if (!repo) return 0
    tag = worktreeTag(repo)

    // The verdict file tells the outcome of the last run or nothing: a run that ends without writing
    // it (the write or the rename failed — a full disk — or any exit before writeVerdict) removes the
    // previous run's file, or worfy would show that outcome over what this run printed. The first
    // call to git, the one that finds the worktree, is the only one before this handler: until it
    // answers the gate does not know which file is the worktree's.
    verdictFile = path.join(STATE, `verdict-${tag}.json`)
    process.on("exit", () => {
        if (!verdictWritten) remove(verdictFile)
    })
    // SIGBREAK is Ctrl+Break in a console of Windows (signal 21); nothing sends it elsewhere.
    // Once the outcome is written down (see `settle`) the run has ended: the signal only cuts its
    // output short, and the gate exits with the code of that outcome, 3 if `settle` was given none.
    for (const [signal, stopped] of [["SIGHUP", 129], ["SIGINT", 130], ["SIGTERM", 143], ["SIGBREAK", 149]]) {
        process.on(signal, () => {
            endRunning()
            if (failuresFile) remove(failuresFile)
            process.exit(settled ? (outcomeCode ?? 3) : stopped)
        })
    }
    // The start marker, then what the worktree holds as the run starts: bin/verify tells by them a
    // run that began and wrote no verdict, and a verdict about other content than the worktree's now.
    writeStarted()
    stamps = writeStamps(repo)
    tree = stamps && treeFingerprint(repo)

    const canon = repositoryRoot(repo)
    if (!canon) return 0

    // Markers without a project key (project not determined) older than a week are garbage from
    // abandoned sessions and deleted worktrees; so are the temporary files (.run-…, .verdict-…)
    // of a gate that was killed before it removed them.
    removeOld(STATE, (name) => /^(nokey-|\.run-|\.verdict-|\.started-)/.test(name))
    removeOld(BLOCKS, (name) => name.includes("__"))
    removeGone()

    const which = spawnSync(process.execPath, [RESOLVE, "--which", canon], { encoding: "utf8", windowsHide: true })
    await stopIfTold(outsideSignal(which))
    if (which.status !== 0) {
        // A crashed resolver (broken registry, broken node) is not "a directory outside
        // the repositories" and not "not registered". Staying silent and exiting with 0 is not allowed either.
        // A resolver that a signal or the output limit ended has no exit code: the line says
        // what ended it, in English, as the line of a git that a signal ended does.
        const ended = howEnded(which)
        const byCode = !which.signal && !tooMuchOutput(which)
        const why = (which.stderr || (byCode ? which.error?.message : "") || "").split(/\r?\n/)[0]
        return notVerified(
            "broken",
            byCode ? "the registry resolver gate-resolve.mjs exited with code " + (which.status ?? 1) : `the registry resolver gate-resolve.mjs ${ended}`,
            `Repository: ${repo}. ${why ? `Reason: ${why}. ` : ""}Project not determined, nothing was checked — this is not green.`,
            `the registry resolver gate-resolve.mjs ${ended}${why ? `: ${why}` : ""}`
        )
    }
    // A repository outside the registry: there used to be a silent `exit 0` here, and "the gate is silent"
    // read as "the gate is happy". Now it is loud, with code 3.
    const entry = which.stdout.replace(/\r?\n+$/, "")
    if (!entry) {
        return notVerified(
            "unregistered",
            "the project is not registered in " + shortHome(CONFIG),
            `Repository ${repo} is not registered in ${CONFIG} — the gate checked nothing. This is not green: the work was not verified by the gate.`,
            `the project is not registered in ${CONFIG}`
        )
    }
    // Split by tabs by hand: the fields may be empty and must stay in their places.
    ;[KEY = "", , PM = ""] = entry.split("\t")

    // Markers are per worktree (tag above): a busy repository has a couple of dozen of them, and
    // red in one must not stop the turn from finishing in another.
    const redMarker = path.join(STATE, `red-${KEY}-${tag}`)
    const unverifiedMarker = path.join(STATE, `unverified-${KEY}-${tag}`)

    // --- which scope to check -------------------------------------------------------
    // Narrowing by the diff from the merge-base with origin/main is right only for an ordinary branch
    // forked recently. In every other case the diff errs on the small side, and
    // the gate silently checked one or two packages. Hence: no base, the merge-base cannot
    // be found, HEAD is detached or the branch is far from origin/main — check everything.
    // GATE_SCOPE=all forces the full scope.
    const maxAhead = process.env.GATE_MAX_AHEAD || "50"
    const maxBehind = process.env.GATE_MAX_BEHIND || "300"
    let scopeWhy = "" // not empty = every package
    let baseRef = gitText("symbolic-ref", "--short", "refs/remotes/origin/HEAD")
    if (!baseRef && gitOk("rev-parse", "--verify", "-q", "refs/remotes/origin/main")) baseRef = "origin/main"
    mb = baseRef ? gitText("merge-base", "HEAD", baseRef) : ""
    let ahead = ""
    let behind = ""
    if (process.env.GATE_SCOPE === "all") {
        scopeWhy = "set by GATE_SCOPE=all"
    } else if (!baseRef) {
        scopeWhy = "neither origin/HEAD nor origin/main exists — no base for a diff"
    } else if (!mb) {
        scopeWhy = `no merge-base of HEAD with ${baseRef}`
    } else if (!gitOk("symbolic-ref", "-q", "HEAD")) {
        scopeWhy = "HEAD is detached — unknown which branch is being checked"
    } else {
        const counts = /^(\d+)\s+(\d+)$/.exec(gitText("rev-list", "--left-right", "--count", `${baseRef}...HEAD`))
        if (!counts) {
            scopeWhy = `could not count the divergence from ${baseRef}`
        } else {
            ;[, behind, ahead] = counts
            if (Number(ahead) > Number(maxAhead)) {
                scopeWhy = `the branch is ${ahead} commits ahead of ${baseRef} (threshold GATE_MAX_AHEAD=${maxAhead}) — a long-lived branch`
            } else if (Number(behind) > Number(maxBehind)) {
                scopeWhy = `the branch is ${behind} commits behind ${baseRef} (threshold GATE_MAX_BEHIND=${maxBehind})`
            }
        }
    }
    const short = mb.slice(0, 8)

    // A run that checks nothing leaves red as it is, and with the changes thrown away the same run answers so
    // for ever: the way out is named. Above the verdict line, which stays the last. Where the run took every package
    // already, a wider scope is no way out.
    const redOfFull = () => PROFILE !== "full" && isRedFull(readRedMarker(redMarker), head)
    const nothingRan = (reason) => {
        writeVerdict("none", 0, reason)
        if (fs.existsSync(redMarker)) {
            const ways = [redOfFull() && "the profile full", !scopeWhy && "GATE_SCOPE=all"].filter(Boolean).join(" and ")
            say(`[gate] warning: this worktree is still red from an earlier run, and only a run that checks something clears it${ways ? `: run the gate with ${ways}` : `; this run took every package and found no script of the profile ${PROFILE}`}`)
        }
        say("[gate] nothing ran (" + PROFILE + "): " + reason + ". This is not green.")
        return 0
    }

    changed = changedPaths()
    if (!scopeWhy && !changed.length) {
        await settle(0)
        return nothingRan(`no changes relative to the merge-base ${short} with ${baseRef}`)
    }

    const planned = spawnSync(process.execPath, [RESOLVE, repo, PROFILE, KEY], {
        // NUL-separated, as git printed them: a path may hold a line break or a space at its edge
        input: changed.map((file) => `${file}\0`).join(""),
        encoding: "utf8",
        env: { ...process.env, GATE_ALL: scopeWhy ? "1" : "0" },
        maxBuffer: GIT_OUTPUT_MAX,
        windowsHide: true,
    })
    await stopIfTold(outsideSignal(planned))
    // Code 5: the list of workspaces or a package.json cannot be read, and the line the resolver wrote is the reason.
    const unread = planned.status === 5 ? planned.stderr.trim().replace(/^gate-resolve: /, "").replaceAll("\n", " ") : ""
    if (planned.stderr && !unread) process.stderr.write(planned.stderr)
    const plan = planned.status === 0 ? readPlan(planned.stdout) : null
    if (!plan) {
        // A crashed resolver would give an empty plan, and an empty plan reads as "nothing
        // touched". That is not so: verification failed. The red marker is left alone. A plan the
        // gate cannot read (an older resolver's tab-separated lines) is the same: nothing is known.
        const ended = planned.status === 0 ? "printed a plan the gate cannot read" : howEnded(planned)
        const byCode = planned.status !== 0 && !planned.signal && !tooMuchOutput(planned)
        await settle(3)
        writeMarker(unverifiedMarker, `Profile ${PROFILE}, repository ${KEY}. Could not verify: ${unread || `the plan resolver ${ended}`}.\n`)
        writeVerdict("unverified", 3, unread || `the plan resolver gate-resolve.mjs ${ended}`)
        complain(
            "[gate] not verified: " +
                (unread || (byCode ? "the plan resolver gate-resolve.mjs exited with code " + (planned.status ?? 1) : `the plan resolver gate-resolve.mjs ${ended}`)) +
                " — nothing was checked, this is not green."
        )
        return 3
    }

    // The scope is always printed: it shows whether the gate narrowed and why.
    const planDirs = plan.map(({ dir }) => ` ${shown(dir)}`).join("") || " none"
    const planAdded = plan
        .filter(({ addedFrom }) => addedFrom?.length)
        .map(({ dir, addedFrom }) => `${shown(dir)} (from ${addedFrom.map(shown).join(", ")})`)
        .join(", ")
    if (scopeWhy) {
        say("[gate] scope (" + PROFILE + `): all packages —${planDirs} (reason: ${scopeWhy})`)
    } else {
        say(
            "[gate] scope (" +
                PROFILE +
                `): narrowed by the diff from merge-base ${short} with ${baseRef} (branch ahead by ${ahead}, behind by ${behind}; files changed: ${changed.length}) —${planDirs}${planAdded ? `; added as dependents: ${planAdded}` : ""}. Full scope: GATE_SCOPE=all`
        )
    }
    // Before the cache is looked at and before any verdict: a green cache hit must not hide a warning.
    sizeWarnings()
    if (!plan.length) {
        await settle(0)
        return nothingRan("the changes touch no checked package")
    }

    let ran = ""
    let cached = ""
    let failedLabels = ""
    let envBroken = ""
    const logs = [] // [log file name, output] of each script that ran
    const failures = [] // [label, log file name, lines of its GATE_FAILURES_FILE, ms] of each script that failed; the output is in `logs`
    const logDir = runLogDir(STATE, tag) // named by the time the scripts start, written at the end
    // How long the scripts of this run may still wait for a place, all together.
    // A test may shorten it (CLAUDE_GATE_PLACE_WAIT_MS), never lengthen it.
    const starter = /"hook_event_name"\s*:/.test(hookIn) ? "hook" : process.env.GATE_LONG_WAIT === "1" ? "long" : "agent"
    delete process.env.GATE_LONG_WAIT
    const placeLimit = Math.min(Number(process.env.CLAUDE_GATE_PLACE_WAIT_MS) || Infinity, GATE_WAIT_MS[starter])
    let waitedMs = 0
    let around // the fingerprint of the files outside every package, the same for each of them; counted once
    const greens = [] // [cache file, fingerprint] of each package whose scripts all passed
    for (const { dir: wsdir, name: pkgname = "", scripts, fingerprint: fpscope = [], outside } of plan) {
        if (!scripts.length) continue
        const scriptList = scripts.join(" ")
        const where = `${KEY}/${shown(wsdir)}` // the package in the labels of its scripts

        // The key includes the set of scripts too: the profile was widened — the old green does not count.
        // The key, the folder and the profile come from the registry, the workspace list and the
        // command line: in the name they keep only characters of a file name, so the file lies in
        // the cache folder whatever they hold (`packages\a`, `..`); the hash keeps apart two
        // folders that give the same name.
        const cacheName = [KEY, tag, wsdir, PROFILE].map(fileNamePart).join("__")
        const cacheFile = path.join(CACHE, `${cacheName}__${sha1(`${wsdir}\n${scriptList}`).slice(0, 8)}`)
        // The cache of green runs is keyed by the fingerprint of the package itself and its workspace
        // dependencies: an uncommitted edit in packages/shared must change the fingerprint of every
        // package that depends on it. The files outside every package count too (`outside`): a script may
        // read a root tsconfig. null (no commit yet) is no fingerprint: such a run is not cached.
        const own = treeFingerprint(repo, fpscope.length ? fpscope : [wsdir])
        if (outside && around === undefined) around = treeFingerprint(repo, outside)
        const fp = !outside ? own : own && around ? sha1(`${own}\n${around}`) : null
        // Before the cache answers and before a script starts: a gate that was told to stop
        // starts nothing.
        await stopIfTold()
        let green = ""
        try {
            green = fs.readFileSync(cacheFile, "utf8").trim()
        } catch {}
        if (fp && green === fp) {
            // Unchanged since it turned green. Only green is cached:
            // red is always run again, so that a flaky test does not stick.
            for (const script of scripts) cached += ` ${where}:${script}`
            cachedSteps.push(...cachedTimes(`${cacheFile}.time`, fp, scripts.map((script) => `${where}:${script}`)))
            continue
        }

        let wsOk = true
        const wsSteps = [] // this package's steps, for the record of its cache entry
        for (const script of scripts) {
            const label = `${where}:${script}`
            const number = String(logs.length + 1).padStart(2, "0")
            if (dirty === undefined) {
                dirty = treeDirty()
                await stopIfTold()
            }
            // The file of this script alone (see "The failure records" above), read and removed as
            // soon as it ends, as `captured` does with its output.
            failuresFile = path.join(STATE, `.run-${tag}-${process.pid}-${number}.failures.jsonl`)
            remove(failuresFile)
            const asked = performance.now()
            const place = await takePlace({ label: `gate ${script}`, key: `gate ${PROFILE} ${label}`, waitMs: Math.max(0, placeLimit - (starter === "agent" ? asked - began : waitedMs)), say: (text) => say(`[gate] ${label}: ${text}`) })
            const startedAt = performance.now()
            waitedMs += startedAt - asked
            await stopIfTold()
            let result
            let rows
            try {
                result = place.refused
                    ? { rc: 126, out: place.refused, refused: place.refused }
                    : await runScript(pkgname, wsdir, script, { GATE_FAILURES_FILE: failuresFile, ...place.env })
            } finally {
                place.release?.()
                rows = takeLines(failuresFile)
                failuresFile = null
            }
            const { rc, out, refused, signal } = result
            const step = { step: label, package: wsdir, script, ms: Math.round(performance.now() - startedAt), exit: rc }
            // Right after the script returns and before its result is looked at: a script that
            // Ctrl-C ended together with the gate would otherwise count as failed, and one that
            // ended well on the signal as passed.
            await stopIfTold(signal)
            steps.push(step)
            wsSteps.push(step)
            say(stepLine(PROFILE, step))
            const outLines = out.split(/\r?\n/)
            const logName = `${number}-${fileNamePart(label)}.log`
            logs.push([logName, out])
            if (rc === 0) {
                ran += ` ${label}`
                continue
            }
            wsOk = false
            const sign = refused ?? (outLines.some((line) => REAL_FAILURE.test(line)) ? undefined : outLines.find((line) => UNVERIFIABLE.test(line)))
            if (sign !== undefined) {
                envBroken += `\n  ${label}: ${sign}`
            } else {
                failedLabels += ` ${label}`
                failures.push([label, logName, rows, step.ms])
            }
        }

        // Written down with the outcome below, so that a stopped run leaves no cache entry.
        if (wsOk && fp) greens.push([cacheFile, fp, wsSteps])
    }

    // Red is code 2; the environment unavailable, green and nothing ran are all code 0.
    await settle(failedLabels ? 2 : 0)
    // Only after `settle`: a run stopped before it writes no cache entry. And whatever the outcome:
    // a package whose scripts all passed is green for its fingerprint, even when another package
    // of the same run is red. A worktree that changed during the run gives no entry: its scripts may
    // have seen other content than the fingerprint names, and the next run would call that green.
    if (disturbed !== null) greens.length = 0
    // The time of each script goes next to the entry, for a later cache hit to print.
    for (const [cacheFile, fp, wsSteps] of greens) {
        writeMarker(cacheFile, `${fp}\n`)
        writeMarker(`${cacheFile}.time`, cacheTimeRecord(fp, utcNow(), wsSteps))
    }
    // The logs too: a run that was stopped leaves nothing in the state folder but its start marker.
    const saved = new Set(logs.filter(([name, out]) => writeScriptLog(logDir, name, out)).map(([name]) => name))
    totalMs = Math.round(performance.now() - began)
    const outcome = failedLabels ? "red" : envBroken ? "unverified" : ran || cached ? "green" : "none"
    if (logs.length) {
        const record = { version: 1, profile: PROFILE, key: KEY, worktree: repo, head, outcome, exit: failedLabels ? 2 : 0, at: utcNow(), total_ms: totalMs, steps, cached: cachedSteps }
        writeTimings(logDir, record)
        pruneLogs(STATE, tag, logDir)
    }
    // Right above the verdict line and on its stream, so that the verdict line stays the last.
    const timing = steps.length || cachedSteps.length ? timingLine(PROFILE, totalMs, steps, cachedSteps) : ""
    if (failedLabels) {
        let report = ""
        const outputs = new Map(logs)
        for (const [label, name] of failures) {
            const outLines = outputs.get(name).split(/\r?\n/)
            report += `\n--- FAILED: ${label}\n${outLines.slice(-40).join("\n")}\n`
            const above = playwrightFailures(outLines, Math.max(0, outLines.length - 40))
            if (above.length) report += `--- Playwright failures above the last 40 lines (from the full output):\n${above.join("\n")}\n`
            report += saved.has(name) ? `--- full output (${outLines.length} lines): ${path.join(logDir, name)}\n` : `--- full output: not saved, ${logDir} could not be written\n`
        }
        // The red of a `full` on this commit stays the one named: a green `fast` would clear a red `fast`.
        if (!redOfFull()) writeMarker(redMarker, `${utcNow()}${head ? ` ${PROFILE} ${head}` : ""}\n`)
        writeVerdict("red", 2, "")
        // After the verdict file: the records wait for their modules, and a signal meanwhile may
        // only cut the output short (see `settle`), never leave a red run without its verdict.
        report += await saveFailureRecords(failures, outputs, logDir)
        if (timing) complain(timing)
        complain("[gate] red (" + PROFILE + "):" + failedLabels + (ran ? " (passed:" + ran + ")" : ""))
        complain(`The quality gate did not pass (profile: ${PROFILE}, repository: ${KEY}).`)
        complain("This must be fixed before reporting the work as done.")
        complain(report)
        return 2
    }

    if (envBroken) {
        writeMarker(unverifiedMarker, `Profile ${PROFILE}, repository ${KEY}. Could not verify:${envBroken}\n`)
        writeVerdict("unverified", 0, `the environment is unavailable:${envBroken.replaceAll("\n", " ").replace(/ +/g, " ")}`)
        if (timing) complain(timing)
        complain("[gate] not verified — environment unavailable:")
        complain(envBroken)
        complain("This is not a green result. Say so: the work is not verified — instead of a success report.")
    } else if (ran || cached) {
        // Clear only on the result of a check that actually checked something:
        // a fresh run or a cache entry written by a green run of the same content.
        // Otherwise a red state could be washed away by editing a document.
        const stillRed = redOfFull()
        if (!stillRed) remove(redMarker)
        remove(unverifiedMarker)
        // The "could not verify" marker an error of the gate or a crashed resolver left in this
        // tree and session: a green run has shown that the gate works here now.
        remove(path.join(STATE, `nokey-broken-${tag}-${SESSION || "anon"}`))
        let blocks = []
        try {
            blocks = fs.readdirSync(BLOCKS)
        } catch {}
        if (!stillRed) for (const name of blocks) if (name.endsWith(`__${KEY}-${tag}`)) remove(path.join(BLOCKS, name))
        writeVerdict("green", 0, "")
        // The line «[gate] green (<profile>): …» is the only sign of green, and
        // on a cache hit it is printed too, marked «(cache)».
        if (stillRed) say(`[gate] warning: this worktree is still red: the profile full failed on this commit, and ${PROFILE} does not run all of it; run the gate with the profile full`)
        if (timing) say(timing)
        if (!ran) say("[gate] green (" + PROFILE + "):" + cached + " (cache)")
        else if (cached) say("[gate] green (" + PROFILE + "):" + ran + " (cache:" + cached + ")")
        else say("[gate] green (" + PROFILE + "):" + ran)
    } else {
        return nothingRan("the selected packages have no scripts of the profile")
    }
    return 0
}

// The lines above are written before the process ends: on some systems stdout and stderr of a
// pipe or a terminal are written in the background, and process.exit would cut them short.
const written = (stream) => new Promise((resolve) => stream.write("", () => resolve()))
process.stdout.on("error", () => {})
process.stderr.on("error", () => {})
try {
    code = await main()
} catch (error) {
    // An error of the gate itself is neither green nor red: code 3 and one line, not a stack
    // trace with code 1. Whatever verdict this run wrote no longer holds: the exit handler removes it.
    // A git that a signal ended (see `git`) is such an error, unless the signal came to the gate
    // too: then its handler ends the run as stopped while the gate waits here. Such an error
    // comes only before `settle` has finished.
    // Once the worktree is known (`tag`), the error leaves the marker of a resolver that crashed,
    // nokey-broken-<tag>-<session>: stop.mjs tells the model about it as about any "could not verify".
    // The loop goes round for every error, not only for a child ended by a signal: the gate may
    // have been told to stop while it waited on a git that then failed in another way (past the
    // output limit, say), and such a run is stopped, not "could not verify".
    verdictWritten = false
    await stopIfTold(error?.childSignal)
    outcomeCode = 3
    settled = true
    const text = String(error?.message ?? error).split(/\r?\n/)[0]
    const explain = "The gate itself failed and checked nothing — this is not green."
    if (tag) writeMarker(path.join(STATE, `nokey-broken-${tag}-${SESSION || "anon"}`), `${text}. ${explain}\n`)
    complain("[gate] not verified: " + text)
    complain(explain)
    code = 3
}
await written(process.stdout)
await written(process.stderr)
process.exit(code)
