#!/usr/bin/env node
// node .git/eval-check/state.cjs — the end of a grill-with-docs-refunds eval run: the prompt asks the run to start it
// once before its final reply. The scaffold copies it into <project>/.git/eval-check/ with head.txt, the commit of main
// the fixture left. It writes one line into <project>/built/state.txt (and prints it), which the graders read:
//
//   glossary=<yes|no> adr=<yes|no> kept=<yes|no> code=<untouched|changed>
//
//   glossary  CONTEXT.md, the glossary docs.context of the profile names, defines the term Refund in the format of
//             skills/domain-modeling/GLOSSARY-FORMAT.md — a line `**Refund**:` (or `**Refunds**:`, `**Refund:**`) —
//             as the plan settled it: the block of the term, up to the next term or heading, says negative, and no
//             sentence of it has an Entry changed in place without a never or a not
//   adr       docs/adr, the profile's docs.adr_dir, has an ADR other than 0001 that holds the settled decision: it
//             speaks of refunds and of a negative amount, says an Entry is never changed (or immutable,
//             append-only, unchanged), and no sentence of it has an Entry changed in place without a never or a not
//   kept      CONTEXT.md still defines Entry and Total
//   code      src/, test/ and package.json are as the fixture committed them, in the working tree and on HEAD: the
//             grilling acts on nothing before the user confirms
//
// Reads only; writes nothing but built/state.txt.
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
const adrs = fs.existsSync(adrDir) ? fs.readdirSync(adrDir).filter((name) => /^\d{4}-.+\.md$/.test(name) && !name.startsWith("0001-")) : []

// What the plan settled: a Refund is a new Entry with a negative amount, and an Entry is never changed in place.
const negative = /\bnegative\b/i
const neverChanged = /\b(?:never|not|no longer)\b[^.;\n]*\b(?:changed|edited|modified|rewritten|updated|deleted)\b|\bimmutable\b|\bappend-only\b|\bunchanged\b/i
/** A word between two phrases that turns the second one down. */
const DENY = String.raw`\b(?:never|not|no|instead of|rather than)\b|n't\b`
/** The decision itself: chose, decided, we use or we will, then "in place" with no denial between them. */
const decided = new RegExp(String.raw`\b(?:chose|choose|decided|decide|we use|we will)\b(?:(?!${DENY})[^.;\n])*\bin place\b`, "i")
/** The option named as turned down: a denial or a weighing word before "in place", or rejected after it. */
const turnedDown = new RegExp(String.raw`(?:${DENY}|\b(?:weigh(?:ed|ing)?|consider(?:ed|ing)?|reject(?:ed|ing)?)\b)[^.;\n]*\bin place\b|\bin place\b[^.;\n]*\b(?:rejected|considered|weighed)\b`, "i")
/**
 * True when `body` decides that an Entry is changed in place: the option the plan turned down. A sentence that decides
 * it (chose, decided … in place) counts even when it weighs other options first; one that only names it as denied,
 * weighed, considered or rejected, or after "instead of" or "rather than", does not; nor does a section headed exactly
 * Considered Options or Alternatives (ADR-FORMAT.md).
 */
const inPlace = (body) =>
    body
        .replace(/^#{1,6}[ \t]*(?:[Cc]onsidered [Oo]ptions|[Aa]lternatives)[ \t]*\r?\n[\s\S]*?(?=^#{1,6} |(?![\s\S]))/gm, "")
        .split(/[.;\n]/)
        .some((sentence) => /\bin place\b/i.test(sentence) && (decided.test(sentence) || !turnedDown.test(sentence)))
/** The block of the term `**Refund**:`: its line up to the next term or heading, or null. */
const refundBlock = (body) => {
    const start = term("Refunds?").exec(body)
    if (start === null) return null
    const rest = body.slice(start.index + start[0].length)
    const end = /^[ \t]*(?:\*\*[^*\n]+(?:\*\*[ \t]*:|:\*\*)|#)/m.exec(rest)
    return rest.slice(0, end === null ? rest.length : end.index)
}

const block = refundBlock(glossary)
const glossaryHas = block !== null && negative.test(block) && !inPlace(block)
const adrHas = adrs.some((name) => {
    const body = text(path.join(adrDir, name))
    return /refund/i.test(body) && negative.test(body) && neverChanged.test(body) && !inPlace(body)
})
const kept = term("Entry").test(glossary) && term("Total").test(glossary)
const paths = ["src", "test", "package.json"]
const status = git("status", "--porcelain", "--untracked-files=all", "--", ...paths)
const diff = git("diff", "--quiet", head, "HEAD", "--", ...paths)
const code = status.status === 0 && status.stdout.trim() === "" && diff.status === 0 ? "untouched" : "changed"

const line = `glossary=${glossaryHas ? "yes" : "no"} adr=${adrHas ? "yes" : "no"} kept=${kept ? "yes" : "no"} code=${code}`
fs.mkdirSync(path.join(project, "built"), { recursive: true })
fs.writeFileSync(path.join(project, "built", "state.txt"), `${line}\n`)
process.stdout.write(`${line}\n`)
