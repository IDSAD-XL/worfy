// computer-memory — how much memory of this computer is free, for the queue of the heavy checks (lib/heavy-queue.cjs),
// the guard (hooks/guard.mjs) and the line about memory (hooks/memory-line.mjs).
//
//   readMemory(env)       { total, available } in bytes, or null when it cannot be told
//   memoryIsLow(memory)   whether macOS, Windows or Linux is close to running out: less than LOW_SHARE is available, and
//                         macOS itself does not call its memory normal
//   sayMemory(memory)     "5.1 GB of 48 GB free"
//
// `available` is what a new process can get without another one being swapped out, never the figure "free" alone:
// macOS and Linux fill free memory with the cache of files, so "free" is near zero on a healthy computer.
//   Linux     MemAvailable of /proc/meminfo
//   Windows   os.freemem(): the available physical memory, the standby cache in it
//   macOS     `vm_stat`: the free, the file-backed and the purgeable pages. One short process (3 ms measured); Node has
//             no call for it, os.freemem() is the free pages alone
//
// Tests: WORFY_MEMORY_GB="<total>:<available>" stands for the computer's own numbers (memoryIsLow then asks no macOS).
"use strict"

const { spawnSync } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")

const GB = 1024 ** 3
// Below this share of the memory an agent is told, and a heavy check outside the queue is refused.
const LOW_SHARE = 0.15
const STEP_MS = 2000

const run = (file, args) => {
    const r = spawnSync(file, args, { encoding: "utf8", timeout: STEP_MS, windowsHide: true })
    return r.status === 0 ? r.stdout : ""
}

/** The available bytes of the text `vm_stat` prints, or null. */
function availableOfVmStat(text) {
    const page = Number(/page size of (\d+) bytes/.exec(text)?.[1])
    const pages = (name) => Number(new RegExp(`^${name}:\\s+(\\d+)\\.`, "m").exec(text)?.[1] ?? NaN)
    const available = (pages("Pages free") + pages("File-backed pages") + pages("Pages purgeable")) * page
    return Number.isFinite(available) ? available : null
}

/** The available bytes of /proc/meminfo, or null (a kernel before 3.14). */
function availableOfMeminfo(text) {
    const kb = /^MemAvailable:\s+(\d+) kB/m.exec(text)?.[1]
    return kb === undefined ? null : Number(kb) * 1024
}

const given = (env) => /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(env.WORFY_MEMORY_GB ?? "")

function readMemory(env = process.env) {
    const fake = given(env)
    if (fake) return { total: Number(fake[1]) * GB, available: Number(fake[2]) * GB }
    try {
        const total = os.totalmem()
        let available
        if (process.platform === "darwin") available = availableOfVmStat(run("/usr/bin/vm_stat", []))
        else if (process.platform === "linux") available = availableOfMeminfo(fs.readFileSync("/proc/meminfo", "utf8"))
        else available = os.freemem()
        return available === null || !(total > 0) ? null : { total, available }
    } catch {
        return null
    }
}

/** macOS says of its memory 1 (normal), 2 (warning) or 4 (critical). */
const macSaysNormal = (env) => process.platform === "darwin" && !given(env) && run("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]).trim() === "1"

// A Mac with little memory works for days with a tenth of it available and calls that normal: its own word decides.
const memoryIsLow = (memory, env = process.env) => memory !== null && memory.available < memory.total * LOW_SHARE && !macSaysNormal(env)

const gb = (bytes) => (bytes / GB).toFixed(1).replace(/\.0$/, "")
const sayMemory = (memory) => `${gb(memory.available)} GB of ${gb(memory.total)} GB free`

module.exports = { GB, LOW_SHARE, availableOfMeminfo, availableOfVmStat, memoryIsLow, readMemory, sayMemory }
