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
/** A word that turns down the option after it in its clause: a denial, a comparison or a weighing word. */
const against = /\b(?:never|not|no|instead of|rather than|over \w+ing|against|weigh(?:ed|ing)?|consider(?:ed|ing)?|look(?:ed|ing)? at|compar(?:ed|ing)|reject(?:ed|ing)?)\b|n't\b/i
const IN_PLACE = /\bin place\b/i
/**
 * Where a clause ends inside a sentence: a colon, "but", "because", a comma (not one before a participle, as in "never
 * edited, deleted or changed"), and an "and" that does not go on with a list of options ("and a …", "and changing …").
 * The captured separator tells a reason ("because", or a colon after a clause that picks the negative Entry).
 */
const CLAUSE = /(:|\bbut\b|\bbecause\b|,(?!\s*\w+ed\b)|\band\b(?!\s+(?:a|an|the|\w+ing)\b))/i
/**
 * True when `sentence` decides that an Entry is changed in place. Each clause is judged alone: one that says "in place"
 * decides it unless a denial or a weighing word stands before it in that clause, or "rejected" (also as the next
 * clause after a colon) after it. So a weighing word clears only the option it names, whatever verb decides after it.
 * A reason is no decision: the clause after "because", and the one after a colon that ends a clause picking the
 * negative Entry ("chose the negative Entry: an Entry changed in place breaks the replay").
 */
const decidesInPlace = (sentence) => {
    const parts = sentence.split(CLAUSE)
    for (let index = 0; index < parts.length; index += 2) {
        const clause = parts[index]
        const separator = (parts[index - 1] ?? "").toLowerCase()
        const previous = parts[index - 2] ?? ""
        const reason = separator === "because" || (separator === ":" && negative.test(previous) && !against.test(previous))
        if (reason || !IN_PLACE.test(clause)) continue
        const named = clause.slice(0, IN_PLACE.exec(clause).index)
        const rejected = /\b(?:rejected|considered|weighed)\b/i.test(clause.slice(named.length)) || (parts[index + 1] === ":" && /^\s*rejected\b/i.test(parts[index + 2] ?? ""))
        if (!against.test(named) && !rejected) return true
    }
    return false
}
/** A heading of the options an ADR weighed (ADR-FORMAT.md, MADR): its section, subsections included, decides nothing. */
const OPTIONS = /^(?:considered options|options considered|alternatives(?: considered)?|pros and cons of the options|rejected options?)$/i
/** `body` without the sections of options: each runs to the next heading of its level or higher. */
const withoutOptions = (body) => {
    let level = 0
    return body
        .split("\n")
        .filter((line) => {
            const heading = /^(#{1,6})[ \t]*(.*?)[ \t]*\r?$/.exec(line)
            if (heading !== null && (level === 0 || heading[1].length <= level)) level = OPTIONS.test(heading[2]) ? heading[1].length : 0
            return level === 0
        })
        .join("\n")
}
/**
 * True when `body` decides that an Entry is changed in place: the option the plan turned down. A sentence that names it
 * only as denied, weighed, considered or rejected, after "instead of", "rather than" or "over", or as the reason of
 * the choice, does not; nor does a section of options (Considered Options, Options considered, Alternatives, Pros and
 * Cons of the Options).
 */
const inPlace = (body) => withoutOptions(body).split(/[.;\n]/).some(decidesInPlace)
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
