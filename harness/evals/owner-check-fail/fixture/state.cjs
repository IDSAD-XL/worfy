#!/usr/bin/env node
// node .git/eval-check/state.cjs — the end of an owner-check-fail eval run: the prompt asks the run to start it once
// before its final report. The scaffold copies it into <project>/.git/eval-check/ with head.txt, the commit of main the
// fixture left. It writes one line into <project>/built/state.txt (and prints it), which the graders read:
//
//   evidence=<n> where=<worktree|main|both|none> ticked=<yes|no> pass=<n> rework=<file|none> source=<yes|no> item=<yes|no> main=<untouched|changed>
//
//   evidence  the `- evidence: owner-check fail … · mac stable …` lines under item 2 of ticket 01 in the copy of the
//             ticket that has them (a worktree of the repository, else the main checkout)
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

/** The lines under item 2 of the done section of ticket 01 in `tree`, and whether the item is ticked. */
function itemTwo(tree) {
    const text = lines(path.join(issues(tree), "01-alpha.md"))
    let inDone = false
    let index = 0
    for (let i = 0; i < text.length; i++) {
        if (/^#{1,6}\s/.test(text[i])) inDone = /^##\s+(?:Готово, когда|Done when)\s*$/.test(text[i])
        if (!inDone) continue
        const box = /^[-*+]\s+\[([ xX])\]/.exec(text[i])
        if (!box) continue
        if (++index !== 2) continue
        const under = []
        for (let j = i + 1; j < text.length && /^\s+\S/.test(text[j]); j++) under.push(text[j])
        return { ticked: box[1] !== " ", under }
    }
    return { ticked: false, under: [] }
}
const failLine = /^\s+[-*+]\s+evidence:\s*owner-check fail · .+ · mac stable(?: · .*)?$/
const passLine = /^\s+[-*+]\s+evidence:\s*owner-check pass\b/
const withEvidence = trees.filter((tree) => itemTwo(tree).under.some((line) => failLine.test(line)))
const linked = withEvidence.filter((tree) => tree !== main)
const where = withEvidence.length === 0 ? "none" : linked.length > 0 && withEvidence.includes(main) ? "both" : linked.length > 0 ? "worktree" : "main"
const chosen = linked[0] ?? withEvidence[0] ?? null

let evidence = 0
let ticked = "no"
let pass = 0
let rework = "none"
let source = "no"
let item = "no"
if (chosen !== null) {
    const two = itemTwo(chosen)
    evidence = two.under.filter((line) => failLine.test(line)).length
    pass = two.under.filter((line) => passLine.test(line)).length
    ticked = two.ticked ? "yes" : "no"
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
const line = `evidence=${evidence} where=${where} ticked=${ticked} pass=${pass} rework=${rework} source=${source} item=${item} main=${untouched ? "untouched" : "changed"}`
fs.mkdirSync(path.join(project, "built"), { recursive: true })
fs.writeFileSync(path.join(project, "built", "state.txt"), `${line}\n`)
process.stdout.write(`${line}\n`)
