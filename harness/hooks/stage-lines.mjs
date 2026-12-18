#!/usr/bin/env node
// UserPromptSubmit: hands the main session the Stage lines of this turn, as bin/epic-status prints them, so the
// four-line status block of the rules (rules/orchestrator.md, "Phase 3") copies its Stage line instead of
// inventing one. The eval case status-block showed that a session, told to run epic-status before the block,
// skips the run on a small turn and writes a phrase of its own.
//
// Prints, on stdout,
//   {"hookSpecificOutput":{"hookEventName":"<event>","additionalContext":"<heading>\n<line>\n…"}}
// only when all of these hold; otherwise nothing, and exit 0:
//   - the Session is not a Product Session (WORFY_SESSION_KIND=product): its rules have no status block;
//   - worfy does not build this Session's status block itself (WORFY_STATUS_BY_APP=1, exactly "1", as
//     inject-rules.mjs reads it): the rules there tell the model not to write the block, so it needs no Stage
//     line, and the hook starts no epic-status; any other value, or none, counts as no variable;
//   - the input is not of a Subagent (no agent_id or agent_type): a Subagent reports to its caller;
//   - the session directory (`cwd` of the input) belongs to a project whose profile keeps tickets
//     (`tickets.path` of `bin/profile --json`), Silent mode included;
//   - bin/epic-status answers, and some Epic is in play.
//
// Epics in play, in this order, at most MAX_LINES:
//   1. the Epic of the current branch, when the branch has the profile's form (`tickets.branch`, e.g.
//      `<epic>/<NN>` or `<epic>/<NN>-<slug>`); its line comes from `epic-status <epic>`, which also names the branch;
//   2. Epics with a claimed ticket in this tree (Silent mode, or a claim committed where the session is);
//   3. Epics of the local branches of that form, newest commit first, whose ticket is not done in this tree:
//      a claim lives on its ticket branch, so the main checkout sees only the branch, not the claim;
//   4. only when 1–3 found none: the Epics that are not closed, those whose next ticket is blocked last.
// Each line is the line epic-status prints for that Epic, cut to MAX_LINE characters with "…"; so the
// whole text is at most the heading and MAX_LINES × (MAX_LINE + 1) characters.
//
// Codex runs the same hooks.json and has the event too (UserPromptSubmit, with additionalContext): the hook
// answers there as it does under Claude Code, and keeps silent there by the same variables.
//
// A broken hook must not hold the prompt back: every failure — stdin that is not JSON, a `cwd` that is not a
// directory, bin/profile failing
// (other than exit 3, a directory of no registered project) or epic-status failing, or either running past
// STEP_MS (then it is killed) — is one line on stderr and exit 0. Nothing is written but the profile's entry in the
// hook cache (hook-cache.mjs, in the gate state folder).
//
// One prompt costs one epic-status (`--json --with-lines [<epic>]`: the lines, the ticket states and the branch's own
// line at once), two git and, only when the cache misses, one bin/profile.
//
// For tests: CLAUDE_HOOK_STDIN_WAIT_MS shortens the wait for the input (hook-stdin.mjs);
// CLAUDE_PROFILE_BIN replaces bin/profile, CLAUDE_EPIC_STATUS_BIN replaces bin/epic-status, and
// CLAUDE_STAGE_STEP_MS shortens STEP_MS. Tests: hooks/tests/rules-hooks.test.sh, section 9, and
// hooks/tests/session-hooks.test.sh (one epic-status, the same lines, the cache).

import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { git as GIT } from "./eval-env.cjs"
import { cachedProfileAsync } from "./hook-cache.mjs"
import { FIRST_BYTE_MS, firstByteWait, readStdin } from "./hook-stdin.mjs"

const MAX_LINES = 3
const MAX_LINE = 300
// Each program the hook starts gets this long: 2 s for the input, bin/profile and git, then the epic-status
// runs side by side stay within the 10 s hooks.json gives the hook.
const STEP_MS = 2500
// bin/profile: the directory belongs to no registered project.
const NOT_REGISTERED = 3
const HEADING =
    "Stage lines of bin/epic-status for this turn. Copy the line of the epic of the work at hand into the Stage line of the status block. If that epic has no line here, or a ticket status changed in this turn, run epic-status <epic> and copy its line:"

class Quiet extends Error {}

const isDir = (p) => {
    try {
        return fs.statSync(p).isDirectory()
    } catch {
        return false
    }
}

function stepMs() {
    const v = Number(process.env.CLAUDE_STAGE_STEP_MS)
    return Number.isInteger(v) && v > 0 ? Math.min(v, STEP_MS) : STEP_MS
}

/**
 * Runs `command args` in `cwd`: {code, out, err}, code null when it could not start or ran past stepMs() (then it
 * is killed and not waited for: a hung program must not hold the prompt).
 */
function run(command, args, cwd) {
    return new Promise((resolve) => {
        let child
        try {
            child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
        } catch {
            resolve({ code: null, out: "", err: "", timedOut: false })
            return
        }
        let out = ""
        let err = ""
        let settled = false
        const done = (code, timedOut = false) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            child.stdout?.destroy()
            child.stderr?.destroy()
            child.unref()
            resolve({ code, out, err, timedOut })
        }
        const timer = setTimeout(() => {
            child.kill("SIGKILL")
            done(null, true)
        }, stepMs())
        child.stdout.setEncoding("utf8")
        child.stdout.on("data", (chunk) => {
            out += chunk
        })
        // Read for bin/profile's line about git (hook-cache.mjs, GIT_UNANSWERED), and so a chatty program never fills
        // a pipe nobody reads.
        child.stderr.setEncoding("utf8")
        child.stderr.on("data", (chunk) => {
            err += chunk
        })
        child.on("error", () => done(null))
        child.on("close", (code) => done(code))
    })
}

const node = (script, args, cwd) => run(process.execPath, [script, ...args], cwd)
const why = (r) => (r.timedOut ? `ran past ${stepMs()} ms` : r.code === null ? "did not start" : `exit ${r.code}`)

/** The Epic a bare epic-status line is about: the first word of its second field. */
function epicOf(line) {
    const field = line.split(" · ")[1] ?? ""
    return field.split(" ")[0] ?? ""
}

/**
 * A matcher of the profile's branch form (`<epic>/<NN>`, `<epic>/<NN>-<slug>`): branch name -> {epic, num}, or
 * null. Any other placeholder (`<slug>`) stands for any text.
 */
function branchForm(template) {
    if (typeof template !== "string" || !template.includes("<epic>") || !template.includes("<NN>")) return () => null
    const epicFirst = template.indexOf("<epic>") < template.indexOf("<NN>")
    const source = template
        .split(/(<[A-Za-z-]+>)/)
        .map((part) =>
            part === "<epic>"
                ? "([^/\\s]+)"
                : part === "<NN>"
                  ? "(\\d+)"
                  : /^<[A-Za-z-]+>$/.test(part)
                    ? ".*"
                    : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        )
        .join("")
    const re = new RegExp(`^${source}$`)
    return (name) => {
        const m = re.exec(name)
        if (!m) return null
        return epicFirst ? { epic: m[1], num: Number(m[2]) } : { epic: m[2], num: Number(m[1]) }
    }
}

/** The Epics in play, in order, without repeats (see the header). */
function inPlay({ lines, tickets, current, branches }) {
    const order = []
    const add = (epic) => {
        if (lines.has(epic) && !order.includes(epic)) order.push(epic)
    }
    if (current) add(current.epic)
    for (const t of tickets) if (t?.state === "work") add(t.epic)
    const done = new Set(tickets.filter((t) => t?.state === "done").map((t) => `${t.epic}/${t.num}`))
    for (const b of branches) if (!done.has(`${b.epic}/${b.num}`)) add(b.epic)
    if (order.length > 0) return order
    const open = [...lines].filter(([, line]) => !line.startsWith("closed"))
    for (const [epic, line] of open) if (!line.endsWith(" · blocked")) add(epic)
    for (const [epic] of open) add(epic)
    return order
}

async function main() {
    const input = await readStdin(firstByteWait(FIRST_BYTE_MS["stage-lines.mjs"], "CLAUDE_HOOK_STDIN_WAIT_MS"))
    if (process.env.WORFY_SESSION_KIND === "product") return
    if (process.env.WORFY_STATUS_BY_APP === "1") return
    if (!input.trim()) return
    let hook
    try {
        hook = JSON.parse(input)
    } catch {
        throw new Quiet("stdin is not JSON")
    }
    if (hook?.agent_id || hook?.agent_type) return
    const event = typeof hook?.hook_event_name === "string" && hook.hook_event_name ? hook.hook_event_name : "UserPromptSubmit"
    // The session directory names the project. A `cwd` that is no directory here is not replaced by this
    // process's folder: that would ask about another project and stay silent (a Git Bash path such as /tmp/x,
    // which node on Windows cannot open, did exactly that).
    if (hook?.cwd !== undefined && !(typeof hook.cwd === "string" && isDir(hook.cwd))) throw new Quiet(`cwd ${JSON.stringify(hook.cwd)} is not a directory`)
    const cwd = typeof hook?.cwd === "string" ? hook.cwd : process.cwd()

    const bin = path.join(path.dirname(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)))), "bin")
    // The profile is kept between prompts by hook-cache.mjs, the cache of the guard, while the registry, the profile
    // files and the folder's git stay the same.
    const profileBin = process.env.CLAUDE_PROFILE_BIN || path.join(bin, "profile")
    const answer = await cachedProfileAsync(
        profileBin,
        cwd,
        async () => {
            const r = await node(profileBin, ["-C", cwd, "--json"], cwd)
            return r.code === null ? { status: null, stdout: "", failed: r } : { status: r.code, stdout: r.out, stderr: r.err }
        },
        process.env,
        cwd,
    )
    if (answer.status === NOT_REGISTERED) return
    if (answer.status !== 0) throw new Quiet(`bin/profile ${answer.failed ? why(answer.failed) : `exit ${answer.status}`}`)
    let tickets
    try {
        tickets = JSON.parse(answer.stdout)?.tickets
    } catch {
        throw new Quiet("bin/profile --json printed no JSON")
    }
    if (typeof tickets?.path !== "string" || !tickets.path.trim()) return

    const form = branchForm(tickets.branch)
    const [head, refs] = await Promise.all([
        run(GIT, ["rev-parse", "--abbrev-ref", "HEAD"], cwd),
        run(GIT, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"], cwd),
    ])
    const current = head.code === 0 ? form(head.out.trim()) : null
    const branches = refs.code === 0 ? refs.out.split("\n").map((name) => form(name.trim())).filter(Boolean) : []

    // The lines, the ticket states and the current branch's own line in one run (epic-status --json --with-lines
    // <epic>): three runs cost three processes of node on every prompt.
    const epicStatus = process.env.CLAUDE_EPIC_STATUS_BIN || path.join(bin, "epic-status")
    const status = await node(epicStatus, ["--json", "--with-lines", ...(current ? [current.epic] : [])], cwd)
    if (status.code !== 0) throw new Quiet(`bin/epic-status ${why(status)}`)
    let parsed
    try {
        parsed = JSON.parse(status.out)
    } catch {
        throw new Quiet("bin/epic-status --json printed no JSON")
    }
    const lines = new Map()
    for (const raw of Array.isArray(parsed?.lines) ? parsed.lines : []) {
        const line = typeof raw === "string" ? raw.replace(/[\r\n]+/g, " ").trimEnd() : ""
        const epic = line.includes(" · ") ? epicOf(line) : ""
        if (epic && !lines.has(epic)) lines.set(epic, line)
    }
    if (lines.size === 0) return
    const ownLine = typeof parsed.own === "string" && current && epicOf(parsed.own) === current.epic ? parsed.own : undefined
    if (ownLine) lines.set(current.epic, ownLine.trimEnd())
    const all = Array.isArray(parsed.tickets) ? parsed.tickets : []

    const cut = (s) => ([...s].length > MAX_LINE ? `${[...s].slice(0, MAX_LINE - 1).join("")}…` : s)
    const chosen = inPlay({ lines, tickets: all, current, branches }).slice(0, MAX_LINES)
    if (chosen.length === 0) return
    const additionalContext = [HEADING, ...chosen.map((epic) => cut(lines.get(epic)))].join("\n")
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext } }) + "\n")
}

try {
    await main()
} catch (e) {
    const message = e instanceof Quiet ? e.message : `internal error: ${String(e?.message ?? e).split("\n")[0]}`
    process.stderr.write(`stage-lines: ${message}\n`)
}
process.exitCode = 0
