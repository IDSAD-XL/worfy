// heavy-queue — the queue of the heavy checks (type checks, lint, builds, whole test runs) of one computer: many agents
// that start theirs at once take all its memory, and the system then stops every app of the person. bin/heavy runs a
// command in a place of the queue, hooks/gate.mjs each script of a gate run.
//
//   await takePlace({ label, key, waitMs, tellMs, say, env })
//       waits for a place and answers { release(), child(pid), env } once it has one: `child` notes the process that works
//       in it, `env` goes to that process, so that a check it starts itself asks for no second place. Answers
//       { refused: <why> } when `waitMs` passed first. `say` gets a line that tells what is waited for, after SAY_MS and
//       again every `tellMs`. `label` is what others who wait are told, `key` tells this check from any other of the same
//       folder: the whole command, of which only a hash is written (the label without one).
//   heavyFolder(env)   where the queue lies
//   labelOf(words)     that label for a command: the program and the script it runs, nothing that a person may have written
//   GATE_WAIT_MS       how long the scripts of one gate run wait together, by who started it (hooks/gate.mjs)
//
// Who gets a place (admits). A check with no other one running always gets one, whatever the memory: so the queue moves
// on as long as checks end. Any other needs free memory: NEED for itself and NEED for each check younger than YOUNG_MS,
// which has not taken its own yet. Up to `places` checks that is all (a place for each 12 GB of the computer: 24 GB two,
// 48 GB four); beyond them a quarter of the memory must stay free as well, so a computer with much free memory holds
// nobody back. A computer of up to SMALL has two places, and the second is given while the memory is not short, whatever
// the first may still take: NEED twice would never be free there. Where the memory cannot be read the places alone decide.
//
// The queue is a folder, <Harness home>/heavy-checks, with one file per check and no process of its own:
//   w-<since>-<id>.json   one that waits; it touches the file each time it looks
//   h-<since>-<id>.json   one that holds a place: { pid, child, label }, or { check, label } of leftBehind
//   admit.lock            held while a waiter counts the others and takes its place (lib/write-lock.cjs)
// The first in the queue is the oldest file whose owner runs and still looks (WAITS_MS); only it is let in. A place is free once
// neither its process nor the noted child runs: nobody has to clean up after a kill. It is free too HOLDS_MS after it was
// taken: a check that hangs, a server started through the queue or a pid handed to another process keeps nobody out for
// longer, and what such a check really uses is in the free memory anyway.
// On Windows the noted child is the cmd.exe around the check (start in bin/heavy), not the check. A holder that is killed
// hard takes that cmd.exe along (libuv holds its direct child in a job object), while the check itself, the child of
// cmd.exe, may run on. Windows keeps the parent of a process that is gone, so whoever finds both gone asks once, by one
// PowerShell for all such places, for the process cmd.exe left behind (leftBehind) and notes it in their place; a normal end
// removes the file and asks nothing. Without an answer the place is free, unless another waiter has noted its own.
//
// A check that gave up (the limit of a Bash call is 10 minutes) and is started again in the same folder within KEEPS_MS
// goes on from the place in the queue it had: otherwise a long queue would never let it through. Of several that gave up
// with the same command, each that comes back takes one place, the oldest left.
//
// The queue never stands in the way of a check: a folder that cannot be written (a sandbox) means no queue, and one line
// says so.
//
// For tests: WORFY_HEAVY_DIR replaces the folder, WORFY_MEMORY_GB the numbers of the computer (lib/computer-memory.cjs),
// WORFY_HEAVY_POLL_MS how often a waiter looks.
"use strict"

const { spawnSync } = require("node:child_process")
const { createHash, randomBytes } = require("node:crypto")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { harnessHome } = require("../hooks/eval-env.cjs")
const { GB, LOW_SHARE, memoryIsLow, readMemory, sayMemory } = require("./computer-memory.cjs")
const { takeWriteLock } = require("./write-lock.cjs")

// The type check of a middle-sized TypeScript project took 4.3 GB, its lint about as much.
const NEED = 4 * GB
const PLACE_PER = 12 * GB
const SMALL = 16 * GB
const YOUNG_MS = 60_000
const HOLDS_MS = 30 * 60_000
const WAITS_MS = 15_000
const KEEPS_MS = 5 * 60_000
const POLL_MS = 1000
// A wait shorter than this is not worth a line.
const SAY_MS = 3000
// The memory is read by the first in the queue only, and no more often than this: on macOS it is a process.
const MEASURE_MS = 5000
const HELD = "WORFY_HEAVY_PLACE"
// The hook has 900 s in all; an agent's Bash call ends after 10 minutes at most, and the gate must have answered by then:
// there the time its scripts took counts as well. `long` is for a gate that no such limit ends: bin/wave-gate, and the gate full
// of one PR in the background (skills/epic-wave/step-4-land-run-and-set.md).
const GATE_WAIT_MS = { hook: 5 * 60_000, agent: 9 * 60_000, long: 25 * 60_000 }

const placesOf = (total) => Math.max(2, Math.floor(total / PLACE_PER))
const isShort = (memory) => memory.available < memory.total * LOW_SHARE

/** Whether a check may start beside `ages`, the ages in ms of those that hold a place; `short`: the memory is, in the words of the guard. */
function admits(ages, memory, total, short = isShort) {
    if (ages.length === 0) return true
    const beyond = ages.length >= placesOf(total)
    if (memory === null) return !beyond
    if (!beyond && total <= SMALL) return !short(memory)
    const room = memory.available - NEED * ages.filter((age) => age < YOUNG_MS).length
    return room >= NEED + (beyond ? memory.total / 4 : 0)
}

const heavyFolder = (env = process.env) => env.WORFY_HEAVY_DIR || path.join(harnessHome(undefined, env), "heavy-checks")

// The programs whose first word is what they run: a script of the project, a program, a file. Any other word of a command
// may be a folder, a file or a secret.
const RUNS_WORD = /^(pnpm|npm|yarn|bun|npx|pnpx|bunx|node|deno|python3?|make|cargo|go)$/
const RUN_WORDS = /^(run|run-script|exec|dlx|x)$/
const WITH_VALUE = /^(-C|--dir|--cwd|--prefix|-F|--filter|--workspace)$/
const BARE = /^(-r|--recursive|-s|--silent|-y|--yes|-w|--workspace-root|--if-present|--no-install|--)$/

/** "pnpm lint" of `GH_TOKEN=x /opt/bin/pnpm -C web lint src`; an option not known here ends the label, as its value may follow. */
function labelOf(words) {
    const name = (word) => word.split(/[\\/]/).pop()
    // Any name: `env` takes `A-B=x`, make `A:=x`, and the value of either may be a secret.
    const assigns = (word) => /^[^-=][^=]*=/.test(word)
    let at = 0
    if (name(words[0] ?? "") === "env") for (at = 1; words[at]?.startsWith("-"); at += 1) if (/^(-u|-C|-S|--unset|--chdir)$/.test(words[at])) at += 1
    while (at < words.length && assigns(words[at])) at += 1
    const program = name(words[at] ?? "")
    const said = [program]
    for (at += 1; RUNS_WORD.test(program.replace(/\.(exe|cmd)$/i, "")) && at < words.length; at += 1) {
        const word = words[at]
        // npm's `-w` names a workspace, pnpm's has no value.
        if (WITH_VALUE.test(word) || (word === "-w" && /^npm\b/.test(program))) at += 1
        else if (BARE.test(word) || /^--[\w-]+=/.test(word) || assigns(word)) continue
        else if (word.startsWith("-")) break
        else {
            said.push(name(word))
            if (!RUN_WORDS.test(word)) break
        }
    }
    return said.join(" ").trim().replace(/[^\w.:@ -]/g, "_").slice(0, 60) || "a check"
}

const runs = (pid) => {
    if (!Number.isInteger(pid) || pid <= 0) return false
    try {
        process.kill(pid, 0)
        return true
    } catch (e) {
        return e.code === "EPERM"
    }
}
/**
 * The processes that the cmd.exe of `places` ([{ record, since }]) left behind: for each place the pid of a process its
 * `record.child`, gone by now, started after `since`; null: none, or it cannot be told. One question for all of them:
 * the waiter that asks touches its own file only afterwards, and the limit is shorter than WAITS_MS.
 */
function leftBehind(places) {
    const parents = [...new Set(places.map((each) => each.record.child).filter((pid) => Number.isInteger(pid) && pid > 0))]
    if (process.platform !== "win32" || parents.length === 0) return places.map(() => null)
    const shell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    const ask =
        `Get-CimInstance Win32_Process -Filter '${parents.map((pid) => `ParentProcessId=${pid}`).join(" OR ")}' | ` +
        "ForEach-Object { '{0} {1} {2} {3}' -f $_.ParentProcessId, $_.ProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.Name }"
    const r = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-Command", ask], { encoding: "utf8", timeout: 10_000, windowsHide: true })
    const found = r.status === 0 ? [...r.stdout.matchAll(/^(\d+) (\d+) (\d+) ([^\r\n]*)/gm)].map((m) => ({ parent: Number(m[1]), pid: Number(m[2]), at: Number(m[3]), name: m[4] })) : []
    // By the time as well: a pid is given again, and an older process may name a parent of this number.
    return places.map(({ record, since }) => found.find((each) => each.parent === record.child && each.at >= since && each.name !== "conhost.exe" && runs(each.pid))?.pid ?? null)
}
const drop = (file) => {
    try {
        fs.unlinkSync(file)
    } catch {
        /* gone already */
    }
}

/** What the file of a place says; null while it is being written: it holds its place. */
const recordOf = (file) => {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"))
    } catch {
        return null
    }
}
const inUse = (record) => record === null || runs(record.pid) || runs(record.child) || runs(record.check)

/** The queue as its folder tells it: `holders` and `waiters`, oldest first, the files of the dead removed. */
function look(folder, now) {
    const holders = []
    const waiters = []
    const orphans = []
    for (const name of fs.readdirSync(folder)) {
        const parts = /^([hw])-(\d+)-(.+)\.json$/.exec(name)
        if (!parts) continue
        const file = path.join(folder, name)
        const since = Number(parts[2])
        let touched
        try {
            touched = fs.statSync(file).mtimeMs
        } catch {
            continue
        }
        if (parts[1] === "w") {
            const alive = runs(Number(parts[3].split("-")[1]))
            if (alive && now - touched < WAITS_MS) waiters.push({ name, since })
            else if (now - touched > KEEPS_MS) drop(file)
            continue
        }
        const record = recordOf(file)
        const age = Math.abs(now - since)
        if (age >= HOLDS_MS) drop(file)
        else if (inUse(record)) holders.push({ age, label: record?.label ?? "a check" })
        else orphans.push({ file, since, age, record })
    }
    const checks = leftBehind(orphans)
    orphans.forEach(({ file, age, record }, k) => {
        if (checks[k] !== null)
            try {
                fs.writeFileSync(file, JSON.stringify({ check: checks[k], label: record.label }))
            } catch {
                /* the file is busy: the next look asks again */
            }
        // Read again: another waiter may have got the answer this one did not.
        else if (!fs.existsSync(file) || !inUse(recordOf(file))) return drop(file)
        holders.push({ age, label: record.label ?? "a check" })
    })
    // By time, then by name: two that came in the same millisecond agree on who is first.
    waiters.sort((a, b) => a.since - b.since || (a.name < b.name ? -1 : 1))
    return { holders, waiters }
}

const minutes = (ms) => (ms < 60_000 ? "just started" : `${Math.floor(ms / 60_000)} min`)
function waitLine(state, name, memory) {
    const before = state.waiters.findIndex((each) => each.name === name)
    const running = state.holders.map((each) => `${each.label} (${minutes(each.age)})`).join(", ")
    return (
        `waiting for a place in the queue of heavy checks, so that this computer does not run out of memory: ${memory === null ? "" : `${sayMemory(memory)}; `}` +
        `running now: ${running || "none"}${before > 0 ? `; ${before} wait${before === 1 ? "s" : ""} before this one` : ""}`
    )
}

// The places this process holds: one listener of its end gives all of them back, however many a gate run takes.
const held = new Set()
const releaseAll = () => held.forEach(drop)
function hold(place) {
    if (held.size === 0) process.once("exit", releaseAll)
    held.add(place)
    return () => {
        if (held.delete(place) && held.size === 0) process.off("exit", releaseAll)
        drop(place)
    }
}

/** The turn a check with `key` left behind when it gave up: the time of the oldest one, taken; `started` when there is none. */
function turnOf(folder, key, started) {
    const left = fs.readdirSync(folder).flatMap((name) => {
        const parts = /^w-(\d+)-([0-9a-f]+)-(\d+)-/.exec(name)
        return parts?.[2] === key && !runs(Number(parts[3])) ? [{ file: path.join(folder, name), since: Number(parts[1]) }] : []
    })
    for (const { file, since } of left.sort((a, b) => a.since - b.since)) {
        try {
            if (started - fs.statSync(file).mtimeMs >= KEEPS_MS) continue
            // Only one of two that come back at the same moment deletes it, and that one has the turn.
            fs.unlinkSync(file)
            return Math.min(started, since)
        } catch {
            /* gone meanwhile: another one's turn */
        }
    }
    return started
}

const NO_PLACE = { release() {}, child() {}, env: {} }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function takePlace({ label, key: command = label, waitMs, tellMs = 60_000, say, env = process.env }) {
    // Started by a check that has a place, and still has it: a gate run through bin/heavy, a check inside a gate's script.
    if (env[HELD] && fs.existsSync(env[HELD])) return NO_PLACE
    const folder = heavyFolder(env)
    const poll = Number(env.WORFY_HEAVY_POLL_MS) || POLL_MS
    // The same folder and command again: a check that gave up goes on from where it was.
    const key = createHash("sha1").update(`${process.cwd()}\n${command}`).digest("hex").slice(0, 10)
    const id = `${key}-${process.pid}-${randomBytes(3).toString("hex")}`
    const nameOf = (kind, since) => `${kind}-${String(since).padStart(15, "0")}-${id}.json`
    const started = Date.now()
    let waiting = null
    const leave = () => waiting !== null && drop(waiting)
    try {
        fs.mkdirSync(folder, { recursive: true })
        const name = nameOf("w", turnOf(folder, key, started))
        waiting = path.join(folder, name)
        fs.writeFileSync(waiting, "")
        let memory = null
        let measured = -Infinity
        let told = started + SAY_MS - tellMs
        for (;;) {
            const now = Date.now()
            const state = look(folder, now)
            const first = state.waiters.length === 0 || state.waiters[0].name === name
            const alone = state.holders.length === 0
            if (((first && !alone) || now - told >= tellMs) && now - measured >= MEASURE_MS) {
                memory = readMemory(env)
                measured = now
            }
            const allowed = (holders) => admits(holders.map((each) => each.age), memory, memory?.total ?? os.totalmem(), (given) => memoryIsLow(given, env))
            if (first && allowed(state.holders)) {
                // Counted again under the lock: two that came at the same moment may each think they are first.
                const lock = takeWriteLock(path.join(folder, "admit.lock"), { waitMs: 5000, deadOwner: true })
                if (lock !== null)
                    try {
                        const sure = look(folder, Date.now())
                        if ((sure.waiters.length === 0 || sure.waiters[0].name === name) && allowed(sure.holders)) {
                            const place = path.join(folder, nameOf("h", Date.now()))
                            const record = { pid: process.pid, label }
                            fs.writeFileSync(place, JSON.stringify(record))
                            leave()
                            return {
                                release: hold(place),
                                child(pid) {
                                    try {
                                        fs.writeFileSync(place, JSON.stringify({ ...record, child: pid }))
                                    } catch {
                                        /* the place is still held by this process */
                                    }
                                },
                                env: { [HELD]: place },
                            }
                        }
                    } finally {
                        lock.release()
                    }
            }
            // The file stays: started again within KEEPS_MS, the check goes on from here.
            if (now - started >= waitMs) return { refused: `no place in the queue of heavy checks in ${Math.round(waitMs / 1000)} s (${waitLine(state, name, memory)})` }
            if (now - told >= tellMs) {
                say(waitLine(state, name, memory))
                told = now
            }
            await sleep(Math.min(poll, Math.max(1, waitMs - (now - started))))
            const at = new Date()
            try {
                fs.utimesSync(waiting, at, at)
            } catch {
                fs.writeFileSync(waiting, "") // removed by hand, or after a long sleep of the computer
            }
        }
    } catch (e) {
        leave()
        say(`the queue of heavy checks cannot be used (${e.code ?? e.message}), so this one runs without it`)
        return NO_PLACE
    }
}

module.exports = { GATE_WAIT_MS, HOLDS_MS, NEED, YOUNG_MS, admits, heavyFolder, labelOf, placesOf, takePlace }
