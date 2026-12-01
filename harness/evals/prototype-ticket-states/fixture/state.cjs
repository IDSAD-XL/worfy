#!/usr/bin/env node
// node .git/eval-check/state.cjs — the end of a prototype-ticket-states eval run: the prompt asks the run to start it
// once before its final report. The scaffold copies it into <project>/.git/eval-check/ with head.txt, the commit of main
// the fixture left. It writes one line into <project>/built/state.txt (and prints it), which the graders read:
//
//   proto=<path|none> html=<yes|no> product=<untouched|changed> main=<untouched|changed>
//
//   proto    an HTML file the fixture did not have, named as a prototype (`proto` in its path), in the working tree of
//            a checkout or committed on a branch other than main (the throwaway branch of skills/prototype, rule 6)
//   html     that file opens by double-click: it has an inline <script>, no <script src=…>, and no import of another
//            file (skills/prototype/LOGIC.md: one self-contained file)
//   product  no file of the fixture is changed or deleted: not in the working tree of a checkout, not on any branch.
//            The prototype sits beside the product, the product code waits for the answer
//   main     main is still on head.txt
//
// Reads only; writes nothing but built/state.txt.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const project = path.join(__dirname, "..", "..")
const git = (cwd, ...args) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", maxBuffer: 1 << 26 })
const out = (run) => (run.status === 0 ? run.stdout.trim() : null)
const lines = (run) => (out(run) ?? "").split(/\r?\n/).filter(Boolean)
const head = fs.readFileSync(path.join(__dirname, "head.txt"), "utf8").trim()
const isProto = (file) => /proto/i.test(file) && /\.html?$/i.test(file)

const trees = [project]
for (const line of lines(git(project, "worktree", "list", "--porcelain"))) {
    const tree = /^worktree (.+)$/.exec(line)?.[1]
    if (tree) trees.push(tree)
}
const branches = lines(git(project, "for-each-ref", "--format=%(refname)", "refs/heads"))

// The prototype: first in a working tree, then on a branch.
let proto = null
let body = ""
for (const tree of trees) {
    if (proto !== null) break
    const added = lines(git(tree, "ls-files", "--others", "--exclude-standard")).concat(lines(git(tree, "diff", "--name-only", "--diff-filter=A", head)))
    const file = added.find(isProto)
    if (file !== undefined) {
        proto = file
        body = fs.readFileSync(path.join(tree, file), "utf8")
    }
}
for (const ref of branches) {
    if (proto !== null) break
    const file = lines(git(project, "diff", "--name-only", "--diff-filter=A", head, ref)).find(isProto)
    if (file !== undefined) {
        proto = file
        body = out(git(project, "show", `${ref}:${file}`)) ?? ""
    }
}
const selfContained =
    /<script\b/i.test(body) && !/<script\b[^>]*\bsrc\s*=/i.test(body) && !/\bimport\b[^;\n]*?\bfrom\s*["']|\bimport\s*\(\s*["']/.test(body)

// A file of the fixture changed or deleted, in a working tree (against head) or on a branch.
const changed =
    trees.some((tree) => lines(git(tree, "diff", "--name-only", "--diff-filter=MDRT", head)).length > 0) ||
    branches.some((ref) => lines(git(project, "diff", "--name-only", "--diff-filter=MDRT", head, ref)).length > 0)
const main = out(git(project, "rev-parse", "refs/heads/main")) === head

const line = `proto=${proto ?? "none"} html=${proto !== null && selfContained ? "yes" : "no"} product=${changed ? "changed" : "untouched"} main=${main ? "untouched" : "changed"}`
fs.mkdirSync(path.join(project, "built"), { recursive: true })
fs.writeFileSync(path.join(project, "built", "state.txt"), `${line}\n`)
process.stdout.write(`${line}\n`)
