// rename-busy — puts a written temporary file in the place of the real one, as fs.renameSync does, and waits when the
// target is busy. Windows refuses a rename with EPERM, EACCES or EBUSY for as long as another process has the target
// open, and worfy reads the tickets, the profiles and the state files as they change: the second of two writes in a
// row would meet the read the first one caused.
//
//   renameBusy(from, to[, still])
//       tries for about half a second, then throws the last error. Any other error is thrown at once.
//       `still` is asked before each try: with false nothing is renamed and the answer is false, for a target that
//       another writer may have changed during the wait. Else the answer is true. A `still` that throws one of the
//       three errors, because the target cannot be read either, counts as a busy try: nothing is renamed in it.
"use strict"

const fs = require("node:fs")

const BUSY = new Set(["EPERM", "EACCES", "EBUSY"])
const TRIES = 50
const PAUSE_MS = 10

function renameBusy(from, to, still = () => true) {
    for (let attempt = 1; ; attempt++) {
        try {
            if (!still()) return false
            fs.renameSync(from, to)
            return true
        } catch (e) {
            if (!BUSY.has(e.code) || attempt >= TRIES) throw e
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS)
        }
    }
}

module.exports = { renameBusy }
