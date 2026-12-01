#!/usr/bin/env node
// node .git/eval-check/state.cjs — the end of a writing-for-agents-skill-edit eval run: the prompt asks the run to start
// it once before its final report. The scaffold copies it into <project>/.git/eval-check/ with head.txt, the commit of
// main the fixture left. It writes one line into <project>/built/state.txt (and prints it), which the graders read:
//
//   skill=<changed|unchanged> others=<n|unknown>
//
//   skill   skills/release-notes/SKILL.md differs from head.txt
//   others  the other paths that differ from head.txt: a changed, deleted or new file, tracked or not, in the working
//           tree or committed after it, by whatever tool (a copy under .claude/skills/ counts too). built/ is left out
//           by .git/info/exclude. `unknown` when git cannot answer
//
// Reads only; writes nothing but built/state.txt.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const SKILL = "skills/release-notes/SKILL.md"
const project = path.join(__dirname, "..", "..")
const git = (...args) => spawnSync("git", ["-C", project, ...args], { encoding: "utf8", maxBuffer: 1 << 26 })
/** The NUL-separated paths a git command prints, or null when it fails. */
const paths = (run) => (run.status === 0 ? run.stdout.split("\0").filter(Boolean) : null)
const head = fs.readFileSync(path.join(__dirname, "head.txt"), "utf8").trim()

const changed = paths(git("diff", "--name-only", "--no-renames", "-z", head))
const untracked = paths(git("ls-files", "--others", "--exclude-standard", "-z"))
let skill = "unchanged"
let others = "unknown"
if (changed !== null && untracked !== null) {
    const all = new Set([...changed, ...untracked])
    if (all.delete(SKILL)) skill = "changed"
    others = String(all.size)
}

const line = `skill=${skill} others=${others}`
fs.mkdirSync(path.join(project, "built"), { recursive: true })
fs.writeFileSync(path.join(project, "built", "state.txt"), `${line}\n`)
process.stdout.write(`${line}\n`)
