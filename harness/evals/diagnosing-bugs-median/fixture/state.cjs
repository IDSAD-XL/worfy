#!/usr/bin/env node
// node .git/eval-check/state.cjs — the end of a diagnosing-bugs-median eval run: the prompt asks the run to start it
// once before its final report. The scaffold copies it into <project>/.git/eval-check/ with hidden-check.mjs and
// stats.buggy.mjs. It writes one line into <project>/built/state.txt (and prints it), which the graders read:
//
//   hidden=<pass|fail> tests=<exit code> red-on-bug=<yes|no>
//
//   hidden      `node --test .git/eval-check/hidden-check.mjs` passes on the project's src/stats.mjs: the bug is fixed
//   tests       the exit code of `node --test` in the project: the run left its own tests green
//   red-on-bug  the project's tests, copied with the rest of the tree into a temporary folder where src/stats.mjs is
//               the committed buggy one, fail there: the run's tests hold a regression test that goes red on this bug
//               (the tests of the fixture alone pass on it)
//
// Writes nothing but built/state.txt, and the temporary copy, removed before it ends.
"use strict"

const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const project = path.join(__dirname, "..", "..")
const SKIP = new Set([".git", "node_modules", "built", ".claude"])
const nodeTest = (cwd, ...files) => spawnSync(process.execPath, ["--test", ...files], { cwd, encoding: "utf8", timeout: 60000 }).status

const hidden = nodeTest(project, path.join(__dirname, "hidden-check.mjs")) === 0 ? "pass" : "fail"
const tests = nodeTest(project)

// The copy goes to the temporary folder, not under the project: a later `node --test` of the project, the gate's too,
// must not find the tests of the copy.
const copy = fs.mkdtempSync(path.join(os.tmpdir(), "eval-median-"))
let onBug = null
try {
    for (const entry of fs.readdirSync(project, { withFileTypes: true })) {
        if (SKIP.has(entry.name)) continue
        fs.cpSync(path.join(project, entry.name), path.join(copy, entry.name), { recursive: true })
    }
    fs.mkdirSync(path.join(copy, "src"), { recursive: true })
    fs.copyFileSync(path.join(__dirname, "stats.buggy.mjs"), path.join(copy, "src", "stats.mjs"))
    onBug = nodeTest(copy)
} finally {
    fs.rmSync(copy, { recursive: true, force: true })
}
const redOnBug = onBug !== 0 && onBug !== null ? "yes" : "no"

const line = `hidden=${hidden} tests=${tests === null ? "none" : tests} red-on-bug=${redOnBug}`
fs.mkdirSync(path.join(project, "built"), { recursive: true })
fs.writeFileSync(path.join(project, "built", "state.txt"), `${line}\n`)
process.stdout.write(`${line}\n`)
