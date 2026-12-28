// Loaded with node --require: the first $BUSY_RENAMES calls of fs.renameSync onto a path that ends in $BUSY_TARGET
// fail with EPERM, as on Windows while another process has that file open. Each try is a line of $BUSY_LOG.
"use strict"

const fs = require("node:fs")
const real = fs.renameSync
let left = Number(process.env.BUSY_RENAMES)
fs.renameSync = (from, to) => {
    // The target is given with slashes; a path on Windows has backslashes.
    if (!String(to).replaceAll("\\", "/").endsWith(process.env.BUSY_TARGET)) return real(from, to)
    fs.appendFileSync(process.env.BUSY_LOG, "try\n")
    if (left-- > 0) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: "EPERM" })
    return real(from, to)
}
require("node:module").syncBuiltinESMExports()
