// write-lock — one writer at a time of a file: bin/profile-set takes it for one profile, ticket-lock.cjs for one ticket file,
// bin/project-connect for the gate registry; profile-set and project-connect take the one of project-connect for a commit
// in the Harness home.
//
//   takeWriteLock(folder, { staleMs, waitMs, deadOwner, sync })
//       makes the lock `folder` and returns { owner, release() }: `owner` the path of the file with this writer's
//       token, release() gives the lock back before the process ends (its exit does it anyway). Returns null when
//       another writer held the lock for the whole `waitMs`. Throws when the folder cannot be made or written.
//         staleMs    a lock whose owner file is older is one a killed writer left (60 s)
//         waitMs     how long a live lock is waited for (10 s)
//         deadOwner  true: a lock whose owner's process is gone is taken over at once, whatever its age
//         sync       for the tests only, see "the points of a test" below
//   lockIsHeld(folder, { staleMs, deadOwner })
//       whether another writer holds the lock now, by the rule a waiter takes it over by. It only reads: for a process
//       that may not write there.
//
// The lock is a folder, made with mkdir (atomic on every file system the Harness runs on), with an `owner` file
// inside holding the writer's token (pid and random). It is released only by the writer whose token it holds.
// A lock whose owner file (or folder, before the file is there) is older than staleMs is one a
// killed writer left. A waiter takes it over without ever moving a live lock: it claims the stale folder
// with a file made with O_EXCL inside it, checks that the folder is still the lock (same inode, same
// token), and only then renames it to a name of its own and deletes it. Once a stale folder leaves the
// lock's name it never comes back, so a folder that is the lock after the claim was the lock when the
// claim was made, and the claim is in it; of the waiters that judged it stale, the one claim that
// succeeded goes on alone. The lock folder is missing only once the stale one is gone, so a writer that
// makes it in between is a plain new owner. Two waiters cannot both clear one stale lock, and neither
// moves or deletes the lock a new owner has just made.
// The limit: the folder is told by its inode and token. A stale lock without an owner file (its writer
// was killed between mkdir and writing the token) is told by the inode alone, and a file system that
// hands that inode to a new lock folder within the takeover could let it be taken for the stale one.
// And a waiter that sleeps longer than staleMs between its check and its rename is taken for dead,
// the same assumption the whole lock rests on.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { randomBytes } = require("node:crypto")

const STALE_MS = 60_000
const SYNC_WAIT_MS = 30_000
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const inoOf = (folder) => {
    try {
        return fs.statSync(folder, { bigint: true }).ino
    } catch {
        return null
    }
}
const ownerOf = (folder, file = "owner") => {
    try {
        return fs.readFileSync(path.join(folder, file), "utf8")
    } catch {
        return null
    }
}
/** Whether the process a token names is gone; false when the token names none. */
const processGone = (token) => {
    const pid = /^(\d+)-/.exec(token ?? "")?.[1]
    if (pid === undefined) return false
    try {
        process.kill(Number(pid), 0)
        return false
    } catch (e) {
        return e.code === "ESRCH"
    }
}

/** Whether a lock with this token, `age` ms old, is one its writer left. */
const isLeft = (token, age, { staleMs, deadOwner }) => age > staleMs || (deadOwner && processGone(token))

function lockIsHeld(LOCK, { staleMs = STALE_MS, deadOwner = false } = {}) {
    const token = ownerOf(LOCK)
    try {
        const age = Date.now() - fs.statSync(token === null ? LOCK : path.join(LOCK, "owner")).mtimeMs
        return !isLeft(token, age, { staleMs, deadOwner })
    } catch {
        return fs.existsSync(LOCK) // being given back or taken over just now, or not there
    }
}

function takeWriteLock(LOCK, { staleMs = STALE_MS, waitMs = 10_000, deadOwner = false, sync = "" } = {}) {
    const OWNER = path.join(LOCK, "owner")
    const TOKEN = `${process.pid}-${randomBytes(8).toString("hex")}`

    // --- the points of a test: `sync` is a folder that orders two writers by events, not by time ---
    // On judging the lock stale this writer puts its token in `judged`, waits for a `go` file there (up to
    // SYNC_WAIT_MS, then goes on), takes over and then creates `tried`.
    // With a `hold-<at>` file in the folder, it stops at the point `at`: it creates the file `<at>` and waits for
    // `resume-<at>` (up to SYNC_WAIT_MS). The points: `checked` (the lock judged still stale, not claimed yet) and
    // `moved` (the lock moved aside, not deleted) of a takeover, and `waiting`: the first time the writer finds a
    // live lock, before its first pause.
    const waitFor = (file) => {
        const until = Date.now() + SYNC_WAIT_MS
        while (!fs.existsSync(path.join(sync, file)) && Date.now() < until) pause(20)
    }
    const stopPoint = (at) => {
        if (!sync || !fs.existsSync(path.join(sync, `hold-${at}`))) return
        fs.writeFileSync(path.join(sync, at), "")
        waitFor(`resume-${at}`)
    }
    /** Takes over a lock judged stale; with `sync`, at the test's signal. True when it did. */
    const clearStale = (token, ino) => {
        if (!sync) return takeOver(token, ino)
        fs.writeFileSync(path.join(sync, "judged"), TOKEN)
        waitFor("go")
        const done = takeOver(token, ino)
        fs.writeFileSync(path.join(sync, "tried"), "")
        return done
    }

    // A claim on a stale lock folder: a file made with O_EXCL inside it. A claim with this writer's token is its
    // own, left by an earlier try. A claim older than staleMs is one a waiter killed during its takeover
    // left (or one asleep that long, taken for dead as a stale lock's owner is), and the next name is tried.
    // Returns the claim's path, or null when another waiter holds the claim or the folder is gone.
    const claimIn = (folder) => {
        for (let i = 0; ; i++) {
            const claim = path.join(folder, `takeover-${i}`)
            try {
                fs.writeFileSync(claim, TOKEN, { flag: "wx" })
                return claim
            } catch (e) {
                if (e.code !== "EEXIST") return null
            }
            if (ownerOf(folder, `takeover-${i}`) === TOKEN) return claim
            try {
                if (Date.now() - fs.statSync(claim).mtimeMs <= staleMs) return null
            } catch {
                return null
            }
        }
    }
    /** Takes over the lock if it is still the stale one: folder `ino`, owner `token` (null: no owner file yet). True when it did. */
    function takeOver(token, ino) {
        const stale = () => inoOf(LOCK) === ino && ownerOf(LOCK) === token
        if (!stale()) return false
        stopPoint("checked")
        // Making and removing the claim changes the folder's mtime, by which a stale lock without an owner file
        // is judged: a claim taken back puts the old times back, or the lock would look fresh for staleMs.
        let times
        try {
            times = fs.statSync(LOCK)
        } catch {
            return false
        }
        const unclaim = (claim) => {
            try {
                fs.unlinkSync(claim)
                if (inoOf(LOCK) === ino) fs.utimesSync(LOCK, times.atime, times.mtime)
            } catch {
                /* the folder is gone: there is no claim to take back */
            }
        }
        const claim = claimIn(LOCK)
        if (claim === null) return false
        // Checked after the claim, not only before: the claim is in the stale folder only if that folder is the lock still.
        if (!stale()) {
            unclaim(claim)
            return false
        }
        const aside = `${LOCK}.stale-${TOKEN}`
        try {
            fs.renameSync(LOCK, aside)
        } catch {
            // Not moved (on Windows: a file in it is open): the claim goes, or every waiter would take it for another's.
            unclaim(claim)
            return false
        }
        stopPoint("moved")
        fs.rmSync(aside, { recursive: true, force: true })
        return true
    }

    const deadline = Date.now() + waitMs
    let waited = false
    for (;;) {
        try {
            fs.mkdirSync(LOCK)
            break
        } catch (e) {
            if (e.code !== "EEXIST") throw new Error(`cannot take the lock ${LOCK}: ${e.message}`, { cause: e })
        }
        const token = ownerOf(LOCK)
        const ino = inoOf(LOCK)
        let age
        try {
            age = Date.now() - fs.statSync(token === null ? LOCK : OWNER).mtimeMs
        } catch {
            continue // gone in between: try again at once
        }
        if (ino === null) continue
        // Taken over: try at once. Not taken over (another waiter claimed it, or it changed): wait as for a live lock.
        if (isLeft(token, age, { staleMs, deadOwner }) && clearStale(token, ino)) continue
        if (!waited) {
            waited = true
            // A test may release the lock at this point: try again at once, before the deadline is looked at.
            stopPoint("waiting")
            continue
        }
        if (Date.now() >= deadline) return null
        pause(100)
    }
    try {
        fs.writeFileSync(OWNER, TOKEN)
    } catch (e) {
        try {
            fs.rmdirSync(LOCK)
        } catch {
            /* left behind: the next writer takes it over as a stale one */
        }
        throw new Error(`cannot take the lock ${LOCK}: ${e.message}`, { cause: e })
    }
    const release = () => {
        // A long process takes many locks: it keeps no listener of one it gave back.
        process.removeListener("exit", release)
        if (ownerOf(LOCK) !== TOKEN) return
        try {
            fs.rmSync(LOCK, { recursive: true, force: true })
        } catch {
            /* left behind: the next writer takes it over as a stale one */
        }
    }
    // The scripts are synchronous to their end, so a signal handler would never run: after Ctrl+C the default
    // action ends them, and the lock is released by the next writer's stale check, as after a kill.
    process.on("exit", release)
    return { owner: OWNER, release }
}

module.exports = { takeWriteLock, lockIsHeld, pause }
