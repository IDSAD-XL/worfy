// ticket-lock — the lock every writer of a ticket file holds from reading the file to writing it: bin/ticket,
// skills/owner-check/record.cjs, and the worfy app for an edit a person makes in it.
//
//   takeTicketLock(file, { home, waitMs })
//       takes the lock of the ticket `file` and returns { release() }; null when another writer held it for the whole
//       `waitMs` (30 s). Throws when no lock can be made. `home` is the Harness state folder (eval-env.cjs).
//
// The lock is the folder <home>/ticket-locks/<the first 32 hex digits of the SHA-256 of the file's real path>.lock
// (write-lock.cjs), outside the tickets folder: a command ended with Ctrl+C leaves its lock behind until the next one on
// that ticket takes it over, and next to the ticket `git add` would commit it. The real path: a symbolic link to a ticket
// and the ticket have one lock.
//
// Two cases use the lock's old place, <ticket file>.lock:
//   - an older copy of the Harness locks there. When that folder is there, it is waited for and held too, or, left by a
//     command that is gone, taken over and so removed. The older copy does not see the lock in the Harness home: of the
//     two, only this one waits;
//   - the Harness home cannot be written (the sandbox of an agent): the lock is taken there alone. A writer that can
//     write the home is still waited for: its lock there is read, and one left by a command that is gone holds nobody.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { createHash, randomBytes } = require("node:crypto")
const { harnessHome } = require("../hooks/eval-env.cjs")
const { takeWriteLock, lockIsHeld, pause } = require("./write-lock.cjs")

/** Whether a file can be written in `dir`, which is made when it is not there. */
function writable(dir) {
    const probe = path.join(dir, `.probe-${process.pid}-${randomBytes(4).toString("hex")}`)
    try {
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(probe, "")
    } catch {
        return false
    }
    try {
        fs.unlinkSync(probe)
    } catch {
        /* an empty file is left; the folder can be written */
    }
    return true
}

// Who holds a lock no more: a process that is gone, at once (and by write-lock.cjs anyone after 60 s).
const RULE = { deadOwner: true }

function takeTicketLock(file, { home = harnessHome(), waitMs = 30_000 } = {}) {
    const target = fs.realpathSync.native(file)
    const beside = `${target}.lock`
    const until = Date.now() + waitMs
    const held = []
    const release = () => {
        while (held.length) held.pop().release()
    }
    const take = (lock) => {
        const taken = takeWriteLock(lock, { waitMs: Math.max(0, until - Date.now()), ...RULE })
        if (taken) held.push(taken)
        return taken !== null
    }
    try {
        const folder = path.resolve(home, "ticket-locks")
        const own = path.join(folder, `${createHash("sha256").update(target).digest("hex").slice(0, 32)}.lock`)
        if (writable(folder)) {
            if (take(own) && (!fs.existsSync(beside) || take(beside))) return { release }
        } else {
            // `own` can only be read. It is looked at again once `beside` is held: a writer that took it in between may
            // have found `beside` and wait for it, so that is given back; one that comes later finds `beside`.
            for (;;) {
                while (lockIsHeld(own, RULE)) {
                    if (Date.now() >= until) return null
                    pause(100)
                }
                if (!take(beside)) return null
                if (!lockIsHeld(own, RULE)) return { release }
                release()
            }
        }
    } catch (e) {
        release()
        throw e
    }
    release()
    return null
}

module.exports = { takeTicketLock }
