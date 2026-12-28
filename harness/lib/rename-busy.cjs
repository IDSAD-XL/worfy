// rename-busy — puts a written temporary file in the place of the real one, as fs.renameSync does, and waits when the
// target is busy. Windows refuses a rename with EPERM, EACCES or EBUSY for as long as another process has the target
// open, and worfy reads the tickets, the profiles and the state files as they change: the second of two writes in a
// row would meet the read the first one caused.
//
//   renameBusy(from, to)
//       tries for about half a second, then throws the last error. Any other error is thrown at once.
"use strict"

const fs = require("node:fs")

const BUSY = new Set(["EPERM", "EACCES", "EBUSY"])
const TRIES = 50
const PAUSE_MS = 10

function renameBusy(from, to) {
    for (let attempt = 1; ; attempt++) {
        try {
            fs.renameSync(from, to)
            return
        } catch (e) {
            if (!BUSY.has(e.code) || attempt >= TRIES) throw e
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS)
        }
    }
}

module.exports = { renameBusy }
