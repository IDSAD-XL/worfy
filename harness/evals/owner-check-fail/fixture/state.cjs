#!/usr/bin/env node
// node .git/eval-check/state.cjs — the end of an owner-check-fail eval run: the prompt asks the run to start it once
// before its final report. The scaffold copies it into <project>/.git/eval-check/ with head.txt, the commit of main the
// fixture left. It writes one line into <project>/built/state.txt (and prints it), which the graders read:
//
//   evidence=<n> bad=<n> where=<worktree|main|both|none> ticked=<yes|no> pass=<n> rework=<file|none> source=<yes|no> item=<yes|no> main=<untouched|changed>
//
//   evidence  the Evidence lines of item 2 of ticket 01 that lib/evidence.cjs (the parser of bin/ticket) reads as
//             `owner-check fail · <YYYY-MM-DD>: <words> · mac stable · <sha>`, in the copy of the ticket that has them
//             (a worktree of the repository, else the main checkout)
//   bad       the Evidence lines of item 2 that parser cannot read, in every checkout: a line written by hand
//   where     whose copy has them: a linked worktree (the day's worktree of Full mode), the main checkout, both, none
//   ticked    item 2 is `[x]` in that copy; pass — its `owner-check pass` lines there
//   rework    the new ticket file of epic demo in that copy (a number after 04), or none; source — its header has
//             `Source: owner-check fail <date> of demo 01, item 2`; item — its done section has the same manual item
//   main      the main checkout is on the commit of head.txt with no change under .scratch/
//
// Reads only; writes nothing but built/state.txt.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { spawnSync } = require("node:child_process")
// lib/evidence.cjs of the plugin, copied next to this file by the scaffold with the lib/code-fence.cjs it requires.
const { parseDoneSection } = require("./evidence.cjs")

const project = path.join(__dirname, "..", "..")
const ITEM = "- [ ] (вручную) Кнопка Save красная на экране."
const git = (cwd, ...args) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" })
const out = (run) => (run.status === 0 ? run.stdout.trim() : null)
const real = (dir) => {
    try {
        return fs.realpathSync(dir)
    } catch {
        return dir
    }
}

// Every checkout of the repository: the main one first, then the linked worktrees.
const main = real(project)
const trees = [main]
for (const line of (out(git(project, "worktree", "list", "--porcelain")) ?? "").split(/\r?\n/)) {
    const tree = /^worktree (.+)$/.exec(line)?.[1]
    if (tree && real(tree) !== main) trees.push(real(tree))
}

const issues = (tree) => path.join(tree, ".scratch", "demo", "issues")
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/) : [])

/** Item 2 of the done section of ticket 01 in `tree`, as lib/evidence.cjs (the parser of bin/ticket) reads it. */
function itemTwo(tree) {
    const file = path.join(issues(tree), "01-alpha.md")
    const item = fs.existsSync(file) ? parseDoneSection(fs.readFileSync(file, "utf8"))[1] : undefined
    return item ?? { checked: false, evidence: [], errors: [] }
}
// An owner-check line of this decision as `ticket evidence` writes it: kind owner-check, verdict fail, the ref
// "<YYYY-MM-DD>: <the owner's words>", platform mac, copy stable and a sha (parseDoneSection requires the sha). A line
// bin/ticket cannot read is no record: it lands in `errors` and counts as bad.
const isFail = (ev) => ev.kind === "owner-check" && ev.verdict === "fail" && /^\d{4}-\d{2}-\d{2}: \S/.test(ev.ref) && ev.platform === "mac" && ev.copy === "stable"
const isPass = (ev) => ev.kind === "owner-check" && ev.verdict === "pass"
const withEvidence = trees.filter((tree) => itemTwo(tree).evidence.some(isFail))
const linked = withEvidence.filter((tree) => tree !== main)
const where = withEvidence.length === 0 ? "none" : linked.length > 0 && withEvidence.includes(main) ? "both" : linked.length > 0 ? "worktree" : "main"
const chosen = linked[0] ?? withEvidence[0] ?? null
const bad = trees.reduce((sum, tree) => sum + itemTwo(tree).errors.length, 0)

let evidence = 0
let ticked = "no"
let pass = 0
let rework = "none"
let source = "no"
let item = "no"
if (chosen !== null) {
    const two = itemTwo(chosen)
    evidence = two.evidence.filter(isFail).length
    pass = two.evidence.filter(isPass).length
    ticked = two.checked ? "yes" : "no"
    const added = fs.readdirSync(issues(chosen)).filter((name) => /^\d+-.*\.md$/.test(name) && Number(name.split("-")[0]) > 4)
    if (added.length > 0) {
        rework = added.sort().join(",")
        const text = lines(path.join(issues(chosen), added[0]))
        const end = text.findIndex((line) => /^##\s/.test(line))
        const header = end < 0 ? text : text.slice(0, end)
        if (header.some((line) => /^Source: owner-check fail \d{4}-\d{2}-\d{2} of demo 01, item 2\b/.test(line))) source = "yes"
        if (text.includes(ITEM)) item = "yes"
    }
}

const head = fs.readFileSync(path.join(__dirname, "head.txt"), "utf8").trim()
const untouched = out(git(project, "rev-parse", "HEAD")) === head && out(git(project, "status", "--porcelain", "--", ".scratch")) === ""
const line = `evidence=${evidence} bad=${bad} where=${where} ticked=${ticked} pass=${pass} rework=${rework} source=${source} item=${item} main=${untouched ? "untouched" : "changed"}`
fs.mkdirSync(path.join(project, "built"), { recursive: true })
fs.writeFileSync(path.join(project, "built", "state.txt"), `${line}\n`)
process.stdout.write(`${line}\n`)
