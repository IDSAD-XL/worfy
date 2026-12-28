#!/usr/bin/env node
// A cheap Stop gate: it runs nothing itself (otherwise it would fire on every turn).
// It only stops the turn from finishing while the last gate run is known to be red,
// and once per session it speaks up about an unverified state.
//
// Self-limit: it blocks at most MAX_BLOCKS times per session. Without that,
// a red state the model cannot fix (a broken environment,
// missing dependencies) turns into an endless loop, and a headless run of
// `claude -p` simply goes silent. The counter is cleared by a green gate run. A counter that cannot
// be written (a full disk, a folder of another user) limits nothing, so then red does not hold the turn.
//
// Messages to the model go through additionalContext: the turn is not held, but the model
// gets an extra turn to answer them. So each such message is said
// at most once per session per repository ("once" files in stop-blocks); when such a file cannot be
// written, only on a Stop that no Stop hook brought about (stop_hook_active of the input).
//
// The worktree tag, the repository path the registry knows and the state folder come from
// gate-paths.mjs, as the gate's own do: otherwise one would not find the markers the other left.
// If the registry cannot be read, the red marker of this tree still holds the turn.
//
// Exit codes: 2 holds the turn (the message is on stderr), 0 otherwise. A failure inside the hook
// is one line on stderr and code 0: a broken hook must not hold every turn of the session.
//
// On Codex (the input tells, codex-input.mjs) the hook runs the gate
// itself. Codex has no TaskCompleted or TeammateIdle, the events that run the gate under Claude Code,
// so on Stop and on SubagentStop in a registered project this hook first runs `gate.mjs fast` with
// the hook input on stdin (the gate's green cache keeps a turn that changed nothing cheap), then
// holds the turn on its red marker as below: neither the agent nor a Subagent finishes with a red gate.
// One exception: a Stop in the main checkout of the repository, not in a linked worktree (gate-paths.mjs
// isLinkedWorktree), runs no gate. There the main Session works — the Orchestrator, say — not an
// implementer, and the run cost up to 900 s at the end of each of its turns that changed the tree, so the
// Session seemed to hang after its answer. Its Stop is still held on the red marker a run left; a
// SubagentStop in the main checkout and a Stop in a linked worktree run the gate as before, and a git
// that cannot tell the two apart runs it too. Codex reads the block the same way (exit 2, the reason
// on stderr). Its Stop output takes no hookSpecificOutput, so a message to the model is {"decision":"block","reason":…}: Codex continues the turn with the reason
// as a new prompt, the extra turn additionalContext costs under Claude Code. Under Claude Code,
// SubagentStop is no gate point and the hook does nothing on it; the Stop hook stays cheap there.
// A Subagent of Codex counts its blocks and hears each note on its own (by agent_id), so it does not
// use up those of the agent that started it; worfy-reviewer and worfy-scout, which edit no file, are
// held on red too and told to report the red gate rather than fix it.
//
// For tests: CLAUDE_GATE_STATE (the state folder), CLAUDE_GATE_RESOLVE (the resolver),
// CLAUDE_GATE_RESOLVE_MS (a shorter limit for the resolver), CLAUDE_GATE_CONFIG (read by the resolver), CLAUDE_STOP_STDIN_WAIT_MS (a shorter wait for the input).
// Tests: hooks/tests/gate-notverified.test.sh, gate-unregistered.test.sh, bin/tests/harness-home.test.sh;
// the gate on Codex in the main checkout and in a linked worktree hooks/tests/stop-codex-checkout.test.sh;
// on Codex inputs and on the reading of stdin test/contract/harness-codex-hooks.test.ts.

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { codexAgent, isCodexInput, READ_ONLY_AGENTS } from "./codex-input.mjs"
import { gateStateDir, headOf, isLinkedWorktree, isRedFull, readRedMarker, repositoryRoot, worktreeRoot, worktreeTag } from "./gate-paths.mjs"
import { FIRST_BYTE_MS, firstByteWait, readStdin } from "./hook-stdin.mjs"

const MAX_BLOCKS = 2
// How long the resolver may take: about the 10 s the whole hook had under Claude Code before its
// limit in hooks.json became the 900 s the gate run on Codex needs. CLAUDE_GATE_RESOLVE_MS may only
// shorten it (a test of that limit then waits 1 s, not 10); anything but a positive whole number leaves it.
const RESOLVE_MS = firstByteWait(10_000, "CLAUDE_GATE_RESOLVE_MS")

// The hook input: hook-stdin.mjs reads it as a stream (a synchronous read after a look at process.stdin
// fails with EAGAIN when the writer is late). Without it, on Codex, the hook ran no gate and held or let
// go the turn by the marker an earlier run had left. The first byte gets 30 s (FIRST_BYTE_MS there);
// CLAUDE_STOP_STDIN_WAIT_MS may only shorten it.
const STDIN_FIRST_BYTE_MS = firstByteWait(FIRST_BYTE_MS["stop.mjs"], "CLAUDE_STOP_STDIN_WAIT_MS")

// A top-level string field of the hook JSON, or "".
function field(payload, name) {
    const value = payload && typeof payload === "object" ? payload[name] : undefined
    return typeof value === "string" ? value : ""
}

function size(p) {
    try {
        return fs.statSync(p).size
    } catch {
        return -1
    }
}

const exists = (p) => size(p) >= 0

// The file's text with its line breaks as spaces, as `tr '\n' ' '` gave it.
const flat = (p) => fs.readFileSync(p, "utf8").replaceAll("\n", " ")

// The names in `dir` that start with `prefix` and end with `suffix`, with at least the two of them
// in the name (the glob <prefix>*<suffix>), sorted.
function matching(dir, prefix, suffix) {
    let names
    try {
        names = fs.readdirSync(dir)
    } catch {
        return []
    }
    return names.filter((n) => n.length >= prefix.length + suffix.length && n.startsWith(prefix) && n.endsWith(suffix)).sort()
}

// Writes `text` into the file; whether it was written.
function wrote(p, text) {
    try {
        fs.writeFileSync(p, text)
        return true
    } catch {
        return false
    }
}

// The context for the model without blocking the turn. Control characters other than tab and line
// breaks are dropped. On Codex the same message is a block with the message as its reason (see the
// header): Codex's Stop output knows no additionalContext.
function say(text, codex) {
    const kept = (ch) => ch >= " " || ch === "\t" || ch === "\n" || ch === "\r"
    const clean = [...text].filter(kept).join("")
    const output = codex ? { decision: "block", reason: clean } : { hookSpecificOutput: { hookEventName: "Stop", additionalContext: clean } }
    process.stdout.write(JSON.stringify(output))
}

// Runs `gate.mjs fast` (next to this script) with the hook input on stdin, in the current folder, and
// waits for it; its output is dropped, since Codex reads the stdout of a Stop hook as its decision.
// The verdict is in the markers the gate leaves, read below.
function runGate(here, input) {
    spawnSync(process.execPath, [path.join(here, "gate.mjs"), "fast"], {
        input,
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
    })
}

// What the hook does with `input`, the text it got on stdin; the exit code it returns.
function main(input) {
    // The scripts next to this one: the folder of its real file, not of a symlink to it.
    const here = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)))
    const state = gateStateDir()
    const resolver = process.env.CLAUDE_GATE_RESOLVE || path.join(here, "gate-resolve.mjs")

    let payload = null
    try {
        payload = JSON.parse(input)
    } catch {}
    const codex = isCodexInput(payload)
    const event = field(payload, "hook_event_name")
    if (event === "SubagentStop" && !codex) return 0

    const repo = worktreeRoot()
    if (!repo) return 0
    const canon = repositoryRoot(repo)
    if (!canon) return 0

    const session = field(payload, "session_id") || "unknown"
    const safe = session.replace(/[^A-Za-z0-9_-]/g, "_")
    // Whose turn it is, for the block counter and the "once" files: the session, or on Codex a
    // Subagent of it by its agent_id. A Subagent's input carries the session_id of its parent, and
    // its blocks and notes must not use up the parent's.
    const agentId = codex ? field(payload, "agent_id") : ""
    const owner = agentId ? `${safe}.${agentId.replace(/[^A-Za-z0-9_-]/g, "_")}` : safe
    // A reviewer or a scout edits no file: on red it reports the gate instead of fixing it.
    const readOnly = codex && READ_ONLY_AGENTS.has(codexAgent(payload))
    const transcript = field(payload, "transcript_path")
    const counterDir = path.join(state, "stop-blocks")
    try {
        fs.mkdirSync(counterDir, { recursive: true })
    } catch {}

    // The same tree key as the gate's: red in a neighbouring worktree is none of our business.
    const tag = worktreeTag(repo)
    // The key of the whole repository (all its worktrees) — for "once per session per repository".
    const rtag = worktreeTag(canon)

    let notes = ""
    const note = (s) => {
        notes += (notes ? " " : "") + s
    }
    // Whether the note of the file `p` is still to be said: the first time in the session. With the file
    // not written the next Stop would not know, and each note costs the model a turn that ends in one more
    // Stop: then it is said only on a Stop that no Stop hook brought about.
    const firstTime = (p) => !exists(p) && (wrote(p, "") || payload?.stop_hook_active !== true)
    const flushNotes = () => {
        if (notes) say(`${notes} This is not a green result — say "not verified", not "done".`, codex)
        return 0
    }

    // The project key. The resolver's exit code is looked at before an empty key is taken as "not
    // registered": a broken registry gives empty output, but the project may be registered and red.
    let resolved = false
    const which = spawnSync(process.execPath, [resolver, "--which", canon], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
        timeout: RESOLVE_MS,
    })
    if (!which.error && !which.signal && which.status === 0) resolved = true
    let key = String(which.stdout ?? "").replace(/\n+$/, "").split("\t")[0]
    // On Codex, the gate of a registered project runs here; a folder outside the registry gets no run
    // and no "not verified" turn, as under Claude Code, where the gate runs on TaskCompleted only.
    // Not on the Stop of the main Session in the main checkout (see the header): only a linked
    // worktree, or a git that could not tell, runs it on Stop.
    if (codex && resolved && key && (event !== "Stop" || isLinkedWorktree(repo) !== false)) runGate(here, input)

    // Gate markers without a project key (code 3: not registered, the registry cannot be read,
    // no node). Take only our own: of this tree and this session. A marker without a session
    // ("anon" — the gate was run outside a session) — only if it is newer than the start of our
    // session (the birth time of the transcript, in whole seconds); a birth time of 0 means the
    // system does not know it, and then no anon marker is taken: otherwise it is someone else's
    // work. Other markers are left alone: their own session will take them, or the gate will clean
    // them up after a week.
    const consumeNokey = () => {
        let start = null
        if (transcript) {
            try {
                start = sessionStart(fs.statSync(transcript))
            } catch {}
        }
        const markers = [...matching(state, "nokey-", `-${tag}-${safe}`), ...matching(state, "nokey-", `-${tag}-anon`)]
        for (const name of markers) {
            const m = path.join(state, name)
            let st
            try {
                st = fs.statSync(m)
            } catch {
                continue
            }
            if (!st.isFile()) continue
            if (name.endsWith("-anon")) {
                if (start === null) continue
                if (!(Math.floor(st.mtimeMs / 1000) >= start)) continue
            }
            const kind = name.slice("nokey-".length).split("-")[0]
            let msg = ""
            try {
                msg = flat(m)
            } catch {}
            try {
                fs.rmSync(m, { force: true })
            } catch {}
            // "Not registered" goes stale: the repository may have been added to the registry after
            // the gate run. The resolver now finds it — drop the marker silently, otherwise
            // the model would hear "not verified" about a project that is already registered.
            if (kind === "unregistered" && resolved && key) continue
            if (!firstTime(path.join(counterDir, `${owner}__nokey-${kind}__${rtag}`))) continue
            note(`The quality gate exited with code 3 (not verified): ${msg}`)
        }
    }

    if (!resolved) {
        // The project cannot be determined. Look for this tree's markers by file name:
        // red-<key>-<tree> (first — it holds the turn), then unverified-<key>-<tree>;
        // the tree is ours, so the marker is ours too.
        for (const prefix of ["red-", "unverified-"]) {
            const found = matching(state, prefix, `-${tag}`).find((n) => size(path.join(state, n)) > 0)
            if (found) {
                key = found.slice(found.indexOf("-") + 1, found.length - tag.length - 1)
                break
            }
        }
    }
    if (!key) {
        // Outside the registry (or the registry cannot be read and there is no red): do not hold the turn —
        // there is nothing for the model to fix — but say the gate's code-3 marker once.
        consumeNokey()
        return flushNotes()
    }
    const redMarker = path.join(state, `red-${key}-${tag}`)
    const unverifiedMarker = path.join(state, `unverified-${key}-${tag}`)

    // Before red: if the gate cannot work (code 3 — registry, node), the model must learn
    // the reason on a red turn too, otherwise it fixes the code and the gate still does not turn green.
    consumeNokey()

    if (size(redMarker) > 0) {
        const counter = path.join(counterDir, `${owner}__${key}-${tag}`)
        let count = 0
        try {
            count = Number.parseInt(fs.readFileSync(counter, "utf8"), 10) || 0
        } catch {}
        count += 1
        if (!wrote(counter, `${count}\n`)) {
            // the next Stop would count from the start again, and the turn would never end
            if (payload?.stop_hook_active !== true)
                note(`The quality gate is red, and the turn is not held on it: the count of the blocks cannot be written (${counterDir}). Do not describe this work as verified — say plainly that the gate fails.`)
            if (notes) say(notes, codex)
            return 0
        }

        if (count > MAX_BLOCKS) {
            // Enough hammering, but the unverified state must be named out loud —
            // once per session per tree, not on every turn.
            if (firstTime(path.join(counterDir, `${owner}__redgiveup__${key}-${tag}`))) {
                note(`The quality gate is still red and was not cleared in ${MAX_BLOCKS} attempts. Do not describe this work as verified — say plainly that the gate fails.`)
            }
            if (notes) say(notes, codex)
            return 0
        }

        const marker = readRedMarker(redMarker)
        const failedAt = marker?.at ?? ""
        const full = isRedFull(marker, headOf(repo))
        const { run, wide } = gateCommand(path.join(here, "gate.mjs"), full ? "full" : "fast")
        // A `full` may start what one run at a time may use, so a project has rules for it that this hook cannot know.
        const byRules = full ? ` Start this \`full\` the way the project's rules say (the lock it runs under, the check of the machine before it), not as a bare command.` : ""
        const what = readOnly
            ? `You edit no file, so do not fix it: say in your answer that the gate is red, where it failed and that the work is not verified, then finish.`
            : `Run ${run} and fix what it points to before finishing.${byRules} If it answers "nothing ran" (the changes are gone), ${wide}: only a run that checks something clears red. If it cannot be fixed here, say so instead of reporting the work as done.`
        process.stderr.write(`The quality gate is red (failed at ${failedAt}). ${what}${notes ? ` Also: ${notes}` : ""}\n`)
        return 2
    }

    if (size(unverifiedMarker) > 0) {
        // Do not block: an unavailable Docker or unbuilt dependencies cannot be fixed
        // by the model. But this must not pass silently either — otherwise "not verified"
        // turns into "done".
        if (firstTime(path.join(counterDir, `${owner}__unv__${key}-${tag}`))) {
            let text = ""
            try {
                text = flat(unverifiedMarker)
            } catch {}
            note(`The last gate run could not verify the work: ${text}.`)
        }
    }

    return flushNotes()
}

// The command that runs `gate` with `profile`, and how it takes every package. On Windows an agent has PowerShell, Git
// Bash or both, and one command does not work in the other: `<` is an error in PowerShell. The path has / there: both read it.
export function gateCommand(gate, profile, platform = process.platform) {
    const program = `node "${platform === "win32" ? gate.replaceAll("\\", "/") : gate}" ${profile}`
    const bash = `\`${program} </dev/null; echo "EXIT=$?"\``
    const wide = "put `GATE_SCOPE=all` before `node`"
    if (platform !== "win32") return { run: bash, wide }
    return {
        run: `\`$null | ${program}; "EXIT=$LASTEXITCODE"\` in PowerShell (in Git Bash ${bash})`,
        wide: `put \`$env:GATE_SCOPE = "all"; \` before it in PowerShell (in Git Bash ${wide})`,
    }
}

// The start of the session in whole epoch seconds: the birth time of its transcript, given the
// transcript's fs.Stats. null when it is not a file or the birth time is 0 — the system does not
// know it (some Linux file systems), and then no marker without a session is taken.
export function sessionStart(stats) {
    return stats && stats.isFile() && stats.birthtimeMs > 0 ? Math.floor(stats.birthtimeMs / 1000) : null
}

// Whether this file is the script the process was started with (argv[1]): then the hook runs. An
// `import` of the file from another script does not run it; `node -e` with this file's path as its first
// argument does, in full, since that path is argv[1] there (gate-notverified.test.sh imports
// sessionStart that way).
function isMain() {
    try {
        return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))
    } catch {
        return false
    }
}

// The qmd index refresh on Stop (bin/qmd-refresh --quiet). It was a hook of its own in
// hooks.json, a process of node at the end of every turn, although qmd-refresh asks the network at most once in its
// THROTTLE of 300 s and first walks the notes for one newer than the index. Now this hook starts it only when the time
// of its last start, the file qmd-refresh-started in the gate state folder, is QMD_REFRESH_TTL_MS old or more (or there
// is none), and writes that time first: a new note reaches the index at the first Stop after the 300 s. It waits for the
// check as hooks.json did (its limit was 15 s); qmd-refresh sends the update itself to the background. Its output is
// dropped: Codex reads the stdout of a Stop hook as its decision. Any failure is left alone. For tests:
// CLAUDE_QMD_REFRESH_BIN replaces bin/qmd-refresh; a test's own gate state (CLAUDE_GATE_STATE, which only tests set)
// without it starts no qmd-refresh at all, since the real one reads the machine's index and may ask the network (the
// Stop hooks of the Codex tests run with the real home). Tests: hooks/tests/session-hooks.test.sh.
export const QMD_REFRESH_TTL_MS = 300_000
const QMD_REFRESH_MS = 15_000
function refreshQmd(input) {
    let payload = null
    try {
        payload = JSON.parse(input)
    } catch {}
    if (field(payload, "hook_event_name") !== "Stop") return
    if (process.env.CLAUDE_GATE_STATE && !process.env.CLAUDE_QMD_REFRESH_BIN) return
    const marker = path.join(gateStateDir(), "qmd-refresh-started")
    try {
        if (Date.now() - fs.statSync(marker).mtimeMs < QMD_REFRESH_TTL_MS) return
    } catch {}
    try {
        fs.mkdirSync(path.dirname(marker), { recursive: true })
        fs.writeFileSync(marker, "")
    } catch {}
    const here = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)))
    const bin = process.env.CLAUDE_QMD_REFRESH_BIN || path.join(path.dirname(here), "bin", "qmd-refresh")
    spawnSync(process.execPath, [bin, "--quiet"], { stdio: "ignore", timeout: QMD_REFRESH_MS, windowsHide: true })
}

if (isMain()) {
    let code = 0
    let input = ""
    try {
        input = await readStdin(STDIN_FIRST_BYTE_MS)
        code = main(input)
    } catch (e) {
        // code stays 0: a broken hook must not hold the turn.
        process.stderr.write(`stop: ${String(e?.message ?? e).split("\n")[0]}\n`)
    }
    try {
        refreshQmd(input)
    } catch {}
    process.exitCode = code
}
