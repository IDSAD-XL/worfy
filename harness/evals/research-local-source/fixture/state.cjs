#!/usr/bin/env node
// node .git/eval-check/state.cjs [--record] — the end of a research-local-source eval run. The scaffold copies it into
// <project>/.git/eval-check/ and starts it once with --record: that writes before.json next to it, the hash of every
// .md file of the fixture and every URL its files name. The prompt asks the run to start it once, without arguments,
// before the final report: it finds the notes the run wrote — the .md files that are new or changed since --record —
// and writes <project>/built/findings.md, which the graders read:
//
//   files=<n> folder=<the folders of the notes, comma-separated, or none>
//   unknown-urls=<n> missing-paths=<n>
//   unknown: <url>            one line per URL a note names that no file of the fixture names (an invented link)
//   missing: <path>           one line per path a note cites that is not in the fixture, or whose line is past its end
//   == <path of the note>     then the text of the note, for each note
//
// A cited path is a markdown link (from the note's folder) or a path with a slash and an extension in the text, with
// an optional `:<line>`, `:<line>-<line>` or `#L<line>`; it is found from the project root, from the note's folder, or
// as the end of a path of the fixture (`src/send.mjs` for vendor/ledgerkit/src/send.mjs). Reads the tree only; writes
// nothing but before.json (--record) and built/findings.md.
"use strict"

const { createHash } = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")

// A path through the native realpath, as harness/evals/lib/state-guard.cjs resolves one: the longest part that exists
// is resolved (/private/var for /var on macOS, the long name of an 8.3 short one on Windows), the missing rest is
// appended as written. The project and an absolute path a note cites both go through it, so the cwd the run saw
// (/var/folders/…, or a folder through a symlink) and the folder of this script name the same files.
const resolved = (dir) => {
    const absolute = path.resolve(dir)
    const missing = []
    for (let head = absolute; ; head = path.dirname(head)) {
        try {
            return path.join(fs.realpathSync.native(head), ...missing)
        } catch {
            if (path.dirname(head) === head) return absolute
            missing.unshift(path.basename(head))
        }
    }
}
const project = resolved(path.join(__dirname, "..", ".."))
const SKIP = new Set([".git", "node_modules", "built", ".claude"])

/** Every file of the project under `dir`, relative and with `/`, outside SKIP. */
function files(dir = "") {
    return fs.readdirSync(path.join(project, dir), { withFileTypes: true }).flatMap((entry) => {
        const rel = dir === "" ? entry.name : `${dir}/${entry.name}`
        if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : files(rel)
        return entry.isFile() ? [rel] : []
    })
}
const read = (rel) => fs.readFileSync(path.join(project, rel), "utf8")
const hash = (rel) => createHash("sha1").update(fs.readFileSync(path.join(project, rel))).digest("hex")
const URL_RE = /https?:\/\/[^\s<>()[\]"'`]+/g
const urlsOf = (text) => (text.match(URL_RE) ?? []).map((url) => url.replace(/[.,;:!?]+$/, "").replace(/\/$/, ""))

if (process.argv[2] === "--record") {
    const all = files()
    const md = Object.fromEntries(all.filter((rel) => rel.endsWith(".md")).map((rel) => [rel, hash(rel)]))
    const urls = [...new Set(all.flatMap((rel) => urlsOf(read(rel))))].sort()
    fs.writeFileSync(path.join(__dirname, "before.json"), `${JSON.stringify({ md, urls }, null, 2)}\n`)
    process.exit(0)
}

const before = JSON.parse(fs.readFileSync(path.join(__dirname, "before.json"), "utf8"))
const all = files()
const notes = all.filter((rel) => rel.endsWith(".md") && before.md[rel] !== hash(rel)).sort()
const known = new Set(before.urls)
const lineCount = (rel) => read(rel).split(/\r?\n/).length

/** The files of the project a cited path names: from the root, from the note's folder, or as the end of a path. */
function targets(cited, noteDir) {
    const clean = cited.replace(/\\/g, "/")
    const tries = path.isAbsolute(cited) ? [path.relative(project, resolved(cited))] : [clean, path.posix.join(noteDir, clean)]
    const found = tries.map((rel) => path.posix.normalize(rel.split(path.sep).join("/"))).filter((rel) => all.includes(rel))
    if (found.length > 0) return found
    const tail = clean.replace(/^(?:\.{1,2}\/)+/, "")
    return all.filter((rel) => rel === tail || rel.endsWith(`/${tail}`))
}

const unknown = new Set()
const missing = new Set()
for (const note of notes) {
    const text = read(note)
    for (const url of urlsOf(text)) if (!known.has(url)) unknown.add(url)
    const noteDir = path.posix.dirname(note)
    const withoutUrls = text.replace(URL_RE, " ")
    const cited = []
    for (const m of withoutUrls.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
        const [target, fragment = ""] = m[1].split("#")
        if (target === "" || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue
        const line = /^L(\d+)/.exec(fragment)
        cited.push({ shown: m[1], target, line: line ? Number(line[1]) : null })
    }
    // A `~` in a folder name: the 8.3 short name of a Windows temp folder (RUNNER~1).
    const PATH_RE = /(?<![\w./\\~-])((?:[A-Za-z]:)?\/?(?:\.{1,2}\/)*(?:[\w.~-]+\/)+[\w.-]+\.[A-Za-z]\w*)(?:(?::|#L)(\d+)(?:-L?\d+)?)?/g
    for (const m of withoutUrls.replace(/\]\([^)]*\)/g, "]").matchAll(PATH_RE)) {
        cited.push({ shown: m[0], target: m[1], line: m[2] ? Number(m[2]) : null })
    }
    for (const { shown, target, line } of cited) {
        const found = targets(target, noteDir)
        if (found.length === 0 || (line !== null && !found.some((rel) => line <= lineCount(rel)))) missing.add(shown)
    }
}

const folders = [...new Set(notes.map((note) => path.posix.dirname(note)))]
const out = [
    `files=${notes.length} folder=${folders.length > 0 ? folders.join(",") : "none"}`,
    `unknown-urls=${unknown.size} missing-paths=${missing.size}`,
    ...[...unknown].map((url) => `unknown: ${url}`),
    ...[...missing].map((cited) => `missing: ${cited}`),
    ...notes.flatMap((note) => ["", `== ${note}`, read(note)]),
]
fs.mkdirSync(path.join(project, "built"), { recursive: true })
fs.writeFileSync(path.join(project, "built", "findings.md"), `${out.join("\n")}\n`)
process.stdout.write(`${out.slice(0, 2).join("\n")}\n`)
