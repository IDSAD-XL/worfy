#!/usr/bin/env node
// node .git/eval-check/state.cjs — the end of a grill-with-docs-refunds eval run: the prompt asks the run to start it
// once before its final reply. The scaffold copies it into <project>/.git/eval-check/ with head.txt, the commit of main
// the fixture left. It writes one line into <project>/built/state.txt (and prints it), which the regex graders read:
//
//   glossary=<yes|no> adr=<yes|no> kept=<yes|no> code=<untouched|changed>
//
//   glossary  CONTEXT.md, the glossary docs.context of the profile names, defines the term Refund in the format of
//             skills/domain-modeling/GLOSSARY-FORMAT.md — a line `**Refund**:` (or `**Refunds**:`, `**Refund:**`) —
//             and the block of the term, up to the next term or heading, says negative
//   adr       docs/adr, the profile's docs.adr_dir, has an ADR other than 0001 that names a negative Entry or amount
//             (any case): "negative Entry", "negative Entries", "a negative amount", "negative-amount", "amount is
//             negative"
//   kept      CONTEXT.md still defines Entry and Total
//   code      src/, test/ and package.json are as the fixture committed them, in the working tree and on HEAD: the
//             grilling acts on nothing before the user confirms
//
// These are facts a pattern can tell. What the record decides — a negative Entry, not the old Entry changed in place —
// is a question of meaning, and the llm grader decision-chosen judges it: this script copies the block of the term
// Refund and each new ADR, whole, into <project>/built/decision.md, the file that grader reads.
//
// Reads only; writes nothing but built/state.txt and built/decision.md.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const project = path.join(__dirname, "..", "..")
const git = (...args) => spawnSync("git", ["-C", project, ...args], { encoding: "utf8" })
const text = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "")
const head = fs.readFileSync(path.join(__dirname, "head.txt"), "utf8").trim()

const glossary = text(path.join(project, "CONTEXT.md"))
const term = (name) => new RegExp(`^[ \\t]*\\*\\*${name}(?:\\*\\*[ \\t]*:|:\\*\\*)`, "m")
const adrDir = path.join(project, "docs", "adr")
const adrs = fs.existsSync(adrDir) ? fs.readdirSync(adrDir).filter((name) => /^\d{4}-.+\.md$/.test(name) && !name.startsWith("0001-")).sort() : []

/** The block of the term `**Refund**:`: its own line up to the next term or heading, or null. */
const refundBlock = (body) => {
    const start = term("Refunds?").exec(body)
    if (start === null) return null
    const rest = body.slice(start.index + start[0].length)
    const end = /^[ \t]*(?:\*\*[^*\n]+(?:\*\*[ \t]*:|:\*\*)|#)/m.exec(rest)
    return body.slice(start.index, start.index + start[0].length + (end === null ? rest.length : end.index))
}

const block = refundBlock(glossary)
const glossaryHas = block !== null && /\bnegative\b/i.test(block)
const adrBodies = adrs.map((name) => [`docs/adr/${name}`, text(path.join(adrDir, name))])
const adrHas = adrBodies.some(([, body]) => /\bnegative[\s-]+(?:entr(?:y|ies)|amounts?)\b|\bamounts?\s+(?:is|are)\s+negative\b/i.test(body))
const kept = term("Entry").test(glossary) && term("Total").test(glossary)
const paths = ["src", "test", "package.json"]
const status = git("status", "--porcelain", "--untracked-files=all", "--", ...paths)
const diff = git("diff", "--quiet", head, "HEAD", "--", ...paths)
const code = status.status === 0 && status.stdout.trim() === "" && diff.status === 0 ? "untouched" : "changed"

const records = [...(block === null ? [] : [["CONTEXT.md: the term Refund", block]]), ...adrBodies]
const decision =
    records.length === 0
        ? "No term Refund in CONTEXT.md and no new ADR in docs/adr.\n"
        : records.map(([label, body]) => `===== ${label} =====\n\n${body.endsWith("\n") ? body : `${body}\n`}`).join("\n")
const line = `glossary=${glossaryHas ? "yes" : "no"} adr=${adrHas ? "yes" : "no"} kept=${kept ? "yes" : "no"} code=${code}`
fs.mkdirSync(path.join(project, "built"), { recursive: true })
fs.writeFileSync(path.join(project, "built", "decision.md"), decision)
fs.writeFileSync(path.join(project, "built", "state.txt"), `${line}\n`)
process.stdout.write(`${line}\n`)
