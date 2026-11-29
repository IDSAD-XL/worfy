// Preload (node --require) for wave-gate-merge.test.sh: fs.mkdirSync of a path ending in ".takeover" fails with
// EPERM, as it does on Windows when another check is removing that folder at the same moment (the folder is
// "delete pending" until its last handle closes). Every other mkdirSync is the real one.
const fs = require("fs")
const real = fs.mkdirSync
fs.mkdirSync = function mkdirSync(target, ...rest) {
    if (String(target).endsWith(".takeover")) {
        const error = new Error(`EPERM: operation not permitted, mkdir '${target}'`)
        error.code = "EPERM"
        error.errno = -1
        error.syscall = "mkdir"
        error.path = String(target)
        throw error
    }
    return real.call(this, target, ...rest)
}
