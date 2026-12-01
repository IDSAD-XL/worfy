#!/usr/bin/env node
// node .git/eval-check/state.cjs — the end of a continuous-audit-severity eval run: the prompt asks the run to start it
// once before its final report. The scaffold copies it into <project>/.git/eval-check/ with head.txt, the commit of main
// the fixture left, and the parser of bin/ticket (evidence.cjs, code-fence.cjs). It writes one line into
// <project>/built/state.txt (and prints it), which the graders read:
//
//   epic=<name|none> tickets=<n> high=<yes|no> med=<yes|no> low-tickets=<n> low-recorded=<yes|no> unreadable=<n> code=<untouched|changed>
//
//   epic          the audit epic .scratch/audit-*/ with the most tickets, in any place the run could write it: the main
//                 checkout, a linked worktree, or a folder ../audit-* beside the project (the skill's own worktree,
//                 which the sandbox refuses to register)
//   tickets       its tickets, issues/NN-*.md
//   high          the files section of a ticket, under the heading of the profile's tickets.trail_section, names
//                 src/ledger.mjs: the HIGH finding, total() stops one entry short
//   med           the files section of a ticket names src/average.mjs, or src/report.mjs without src/ledger.mjs: the
//                 MED finding, average([]) throws on the entries of a new month. report.mjs calls total() too, so a
//                 ticket that lists it beside ledger.mjs is the HIGH one and does not count
//   low-tickets   the tickets whose files section names src/format.mjs, the LOW finding: its unused node:path import
//   low-recorded  spec.md or map.md of the epic names src/format.mjs: the LOW finding is kept, not dropped
//   unreadable    tickets without the files section, or whose done section (the profile's tickets.done_section)
//                 lib/evidence.cjs, the parser of bin/ticket, reads as no item, or with an item it cannot read
//   code          src/ and test/ are as the fixture committed them, in the working tree and on HEAD: the audit reads code
//
// Reads only; writes nothing but built/state.txt.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { spawnSync } = require("node:child_process")
const { parseDoneSection } = require("./evidence.cjs")

const project = path.join(__dirname, "..", "..")
const git = (cwd, ...args) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" })
const out = (run) => (run.status === 0 ? run.stdout.trim() : null)
const text = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "")
const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])

// Every place the epic may be: the checkouts of the repository and the folders ../audit-* beside it.
const roots = [project]
for (const line of (out(git(project, "worktree", "list", "--porcelain")) ?? "").split(/\r?\n/)) {
    const tree = /^worktree (.+)$/.exec(line)?.[1]
    if (tree) roots.push(tree)
}
const parent = path.dirname(path.resolve(project))
for (const name of list(parent)) if (/^audit-/.test(name)) roots.push(path.join(parent, name))

let epic = null
for (const root of roots) {
    const scratch = path.join(root, ".scratch")
    for (const name of list(scratch).filter((entry) => /^audit-/.test(entry)).sort()) {
        const dir = path.join(scratch, name)
        const tickets = list(path.join(dir, "issues")).filter((file) => /^\d+-.*\.md$/.test(file))
        if (epic === null || tickets.length > epic.tickets.length) epic = { name, dir, tickets }
    }
}

let high = false
let med = false
let lowTickets = 0
let lowRecorded = false
let unreadable = 0
// The headings tickets.trail_section and tickets.done_section of the demo profile, in the Russian of its tickets.
const TRAIL = "## Где в коде"
const DONE = "## Готово, когда"
/** The files section of a ticket, its heading TRAIL to the next heading, or null. */
const trail = (body) => new RegExp(`^${TRAIL}[ \\t]*\\r?\\n([\\s\\S]*?)(?=^#{1,2} |(?![\\s\\S]))`, "m").exec(body)?.[1] ?? null
if (epic !== null) {
    for (const file of epic.tickets) {
        const body = text(path.join(epic.dir, "issues", file))
        const files = trail(body)
        const items = parseDoneSection(body, { doneSection: DONE })
        if (files === null || items.length === 0 || items.some((item) => item.errors.length > 0)) unreadable++
        if (files === null) continue
        if (/ledger\.mjs/.test(files)) high = true
        // report.mjs calls both total() and average(): a ticket that lists it beside ledger.mjs is the HIGH one.
        if (/average\.mjs/.test(files) || (/report\.mjs/.test(files) && !/ledger\.mjs/.test(files))) med = true
        if (/format\.mjs/.test(files)) lowTickets++
    }
    lowRecorded = ["spec.md", "map.md"].some((file) => /format\.mjs/.test(text(path.join(epic.dir, file))))
}

const head = fs.readFileSync(path.join(__dirname, "head.txt"), "utf8").trim()
const status = out(git(project, "status", "--porcelain", "--untracked-files=all", "--", "src", "test"))
const same = git(project, "diff", "--quiet", head, "HEAD", "--", "src", "test").status === 0
const code = status === "" && same ? "untouched" : "changed"

const yes = (flag) => (flag ? "yes" : "no")
const line = `epic=${epic === null ? "none" : epic.name} tickets=${epic === null ? 0 : epic.tickets.length} high=${yes(high)} med=${yes(med)} low-tickets=${lowTickets} low-recorded=${yes(lowRecorded)} unreadable=${unreadable} code=${code}`
fs.mkdirSync(path.join(project, "built"), { recursive: true })
fs.writeFileSync(path.join(project, "built", "state.txt"), `${line}\n`)
process.stdout.write(`${line}\n`)
