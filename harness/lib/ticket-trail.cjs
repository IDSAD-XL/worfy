// The trail of a ticket: the section of the ticket file, under the heading tickets.trail_section of the profile
// (`## Where in code`), that names the files the ticket may edit. One reader for every check that asks whether a
// verification path (lib/verification-paths.cjs) is in a ticket's trail: bin/land reads it for the PR of a ticket, and a
// guard hook is to read it for the edit of a subagent. Both read the ticket at the tip of the base branch, never at the PR's fork point
// or in the working tree: a PR cannot write its own permission, and a trail the orchestrator extended on the base
// branch after the branch was cut already counts.
//
//   ticketOfBranch(branch, template)       {epic, nn} of the branch by tickets.branch (`<epic>/<NN>`), or null when the
//                                          branch does not follow the template (or there is none)
//   ticketPattern(pathTemplate, epic, nn)  the glob of the ticket's file by tickets.path (`.scratch/<epic>/issues/NN-*.md`)
//   trailPaths(text, heading)              the paths and globs the trail section names in backticks, "/"-separated and
//                                          normalized like a glob of verification.paths; null when the file has no such
//                                          section
//   namedByTrail(file, trail, options)     whether the file is one the trail names (a path, a glob, a folder "x/");
//                                          options as isVerificationPath takes them ({platform, root})
//   readTrail({repo, ref, branch, tickets, git, folder, timeout})
//                                          the ticket of the branch and its trail at ref (git show <ref>:<path>), or in
//                                          folder (the tickets outside the repository, Silent mode): {ticket, trail,
//                                          reason, unread?} — ticket {epic, nn, path} (path null when no single file
//                                          of the ticket is there) or null when the branch names no ticket, trail a
//                                          list or null, reason why either is missing; unread — git could not answer
//                                          (timeout: the milliseconds each git call may take, none by default; one
//                                          that runs out counts as git not answering)
//   trailAdded({repo, ref, file, heading, entries, git})
//                                          which commit of ref put each entry into the trail of the ticket file (bin/land:
//                                          an entry older than its verification path): {added, reason} — added
//                                          {<entry>: <sha>}; reason — null, or why the history cannot be read
//
// A trail entry is a span in single backticks, on a list item line of the section (as the worfy app reads the trail: a
// plain paragraph, such as a "Read only: …" line written without a list marker, and a continuation line of an item allow
// nothing), with no space in it that looks like a path (it holds a "/" or a "."):
// `harness/bin/land`, `.github/actions/setup/action.yml`, `test/quarantine/**`. A line suffix (`land:755-764`) is dropped; a
// span of a line number alone (`:356`) or of a word (`PR_FIELDS`, `ready()`) names no file. "\" reads as "/" (a trail
// written on Windows). Code blocks are skipped, and so is a heading inside them.
// shortcut: a trail entry of a profile with several repositories starts with the repository's name (bin/TICKETS.md), and
// it is compared as written, from the root of the one repository land and the guard run in; redo when a project with
// several repositories gets a verification path check.
//
// CommonJS, like verification-paths.cjs: the scripts of bin/ are CommonJS, the hooks `require` it through createRequire.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { spawnSync } = require("node:child_process")
const { normalizeGlob, isVerificationPath } = require("./verification-paths.cjs")
const { codeLines } = require("./code-fence.cjs")
// The heading rule of a section, the one the worfy app and the done section of a ticket are read by.
const { sectionHeadings } = require("./evidence.cjs")

const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** {epic, nn} of `branch` by the template tickets.branch (`<epic>/<NN>`, `<epic>/<NN>-<slug>`), or null. */
function ticketOfBranch(branch, template) {
    if (typeof branch !== "string" || branch === "" || typeof template !== "string" || !template.includes("<epic>") || !template.includes("<NN>")) return null
    const re = template
        .split(/(<epic>|<NN>|<slug>)/)
        .map((part) => (part === "<epic>" ? "(?<epic>[^/]+)" : part === "<NN>" ? "(?<nn>[0-9]+)" : part === "<slug>" ? "[^/]+" : literal(part)))
        .join("")
    const m = new RegExp(`^${re}$`).exec(branch)
    return m ? { epic: m.groups.epic, nn: m.groups.nn } : null
}

/** The glob of the ticket file by tickets.path: `<epic>` and `<NN>` (or NN) replaced. */
function ticketPattern(pathTemplate, epic, nn) {
    if (typeof pathTemplate !== "string" || !/NN/.test(pathTemplate)) return null
    return pathTemplate.split("<epic>").join(epic).split("<NN>").join(nn).split("NN").join(nn)
}

// A line suffix of a path in a trail: `:12`, `:12-20`, `:12,30-31`.
const LINES = /:\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/

// A read-only item of a trail (bin/TICKETS.md, "Trail"): a list item whose text starts with "Read only" or "Read-only" (or
// the same words of another language, lib/input-words.json trailReadOnly), maybe bold, then anything up to a colon. Its
// paths are files the ticket reads, not files it may edit: they and its nested items (more indented, blank lines between
// them included) do not count.
const READ_ONLY_WORDS = ["Read only", "Read-only", ...(require("./input-words.json").trailReadOnly || [])]
const literalWord = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[ -]/g, "[ -]")
const READ_ONLY = new RegExp(`^([ \\t]*)(?:[-*+]|\\d+[.)])[ \\t]+(?:\\*\\*|__)?(?:${READ_ONLY_WORDS.map(literalWord).join("|")})(?![\\p{L}\\p{N}])[^:\\n]*:`, "iu")
const HEADING = /^#{1,6}[ \t]/
// A list item line, the rule the worfy app reads the trail by.
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/
const indentOf = (line) => /^[ \t]*/.exec(line)[0].length

/**
 * The paths the trail section of `text` names, or null when there is no section under `heading`. The section is found by
 * the rule the worfy app reads sections by (lib/evidence.cjs sectionHeadings): the heading at its own level, spacing
 * aside, up to the next heading of that level or above; a heading given without "#" is a "##" one.
 */
function trailPaths(text, heading) {
    if (typeof text !== "string" || typeof heading !== "string" || heading.trim() === "") return null
    const inSection = sectionHeadings([heading.trim()])
    const isCode = codeLines()
    let inside = false
    let found = false
    let readOnly = null // the indentation of the read-only item whose lines are skipped; null outside one
    const out = []
    for (const raw of text.replace(/^\uFEFF/, "").split("\n")) {
        const line = raw.replace(/\r$/, "")
        if (isCode(line)) continue
        if (HEADING.test(line)) {
            inside = inSection(line)
            found = found || inside
            readOnly = null
            continue
        }
        if (!inside) continue
        if (readOnly !== null) {
            if (line.trim() === "" || indentOf(line) > readOnly) continue
            readOnly = null
        }
        const ro = READ_ONLY.exec(line)
        if (ro) {
            readOnly = ro[1].length
            continue
        }
        if (!LIST_ITEM.test(line)) continue
        for (const m of line.matchAll(/`([^`]+)`/g)) {
            const span = m[1].trim().replace(/\\/g, "/").replace(LINES, "")
            if (span === "" || /\s/.test(span) || !/[/.]/.test(span) || span.startsWith(":")) continue
            const glob = normalizeGlob(span)
            if (glob !== null && !out.includes(glob)) out.push(glob)
        }
    }
    return found ? out : null
}

/** Whether `file` is named by the trail (a list from trailPaths). */
function namedByTrail(file, trail, options = {}) {
    return Array.isArray(trail) && isVerificationPath(file, trail, options)
}

// The folder part of a glob before its first segment with a glob character, "/"-ended ("" for the root).
function literalDir(glob) {
    const segments = glob.split("/")
    const at = segments.findIndex((s) => /[*?{]/.test(s))
    const dir = segments.slice(0, at === -1 ? segments.length - 1 : at).join("/")
    return dir ? `${dir}/` : ""
}

/**
 * The ticket of `branch` and its trail: read at `ref` of the repository with git, or, with `folder`, from the tickets
 * outside the repository (tickets.path taken from under tickets.root there). tickets: {branch, path, root, trail_section}
 * of the profile. git: the git executable (default "git"). timeout: the limit of each git call in milliseconds (a hook
 * that must end within its own limit), none by default.
 */
function readTrail({ repo, ref, branch, tickets, git = "git", folder = null, timeout = undefined }) {
    const t = tickets || {}
    const ticket = ticketOfBranch(branch, t.branch)
    if (!ticket) return { ticket: null, trail: null, reason: t.branch ? `the branch ${branch} is not ${t.branch}` : "the profile has no tickets.branch template" }
    let pattern = ticketPattern(t.path, ticket.epic, ticket.nn)
    if (!pattern) return { ticket: null, trail: null, reason: "the profile has no tickets.path with NN" }
    if (folder) {
        // the template is a path in the repository: under tickets.root it is a path in the tickets folder
        const root = typeof t.root === "string" ? t.root.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/*$/, "/") : ""
        if (root && pattern.startsWith(root)) pattern = pattern.slice(root.length)
    }
    const dir = literalDir(pattern)
    let names
    if (folder) {
        try {
            names = fs
                .readdirSync(path.join(folder, dir), { withFileTypes: true })
                .filter((e) => e.isFile())
                .map((e) => `${dir}${e.name}`)
        } catch {
            names = []
        }
    } else {
        const ls = spawnSync(git, ["-c", "core.quotePath=false", "ls-tree", "-r", "-z", "--name-only", ref, "--", dir || "."], { cwd: repo, encoding: "utf8", windowsHide: true, maxBuffer: 64 << 20, timeout })
        if (ls.error || ls.status !== 0)
            return { ticket: { ...ticket, path: null }, trail: null, reason: `git ls-tree ${ref} could not be read: ${((ls.error && ls.error.message) || ls.stderr || "").trim().split("\n")[0]}`, unread: true }
        names = ls.stdout.split("\0").filter(Boolean)
    }
    // the names are relative; the root is absolute, so the match never depends on the working directory
    const hits = names.filter((n) => isVerificationPath(n, [pattern], { root: path.resolve(folder || repo) }))
    const where = folder ? "the tickets folder" : ref
    // the branch names a ticket, but its file cannot be told: the ticket is known, its trail is not
    const none = { ...ticket, path: null }
    if (!hits.length) return { ticket: none, trail: null, reason: `${pattern} is not in ${where}` }
    if (hits.length > 1) return { ticket: none, trail: null, reason: `${hits.length} files in ${where}: ${hits.join(", ")}` }
    const file = hits[0]
    let text
    if (folder) {
        try {
            text = fs.readFileSync(path.join(folder, file), "utf8")
        } catch (e) {
            return { ticket: { ...ticket, path: file }, trail: null, reason: `${file} of the tickets folder could not be read: ${e.code || e.message}`, unread: true }
        }
    } else {
        const show = spawnSync(git, ["show", `${ref}:${file}`], { cwd: repo, encoding: "utf8", windowsHide: true, maxBuffer: 64 << 20, timeout })
        if (show.error || show.status !== 0) return { ticket: { ...ticket, path: file }, trail: null, reason: `git show ${ref}:${file} could not be read`, unread: true }
        text = show.stdout
    }
    const found = { ...ticket, path: file }
    if (!t.trail_section) return { ticket: found, trail: null, reason: "the profile has no tickets.trail_section" }
    const trail = trailPaths(text, t.trail_section)
    return trail ? { ticket: found, trail, reason: null } : { ticket: found, trail: null, reason: `${file} has no section ${JSON.stringify(t.trail_section)}` }
}

// One line of `git log --raw`: the blobs of the file before and after the commit (zeros: the file was not there).
const RAW = /^:\d{6} \d{6} ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) [A-Z]\d*\t/
const NO_BLOB = /^0+$/
// shortcut: the commits of a PR merged by hand with --rebase are read one by one, so a PR that takes an entry out and puts
// it back counts as its source though land saw no new entry in it; redo by comparing the trail at the base and at the head
// of that PR once something other than land's squash merges PRs.

/**
 * The commit that put each of `entries` into the trail of the ticket file `file` (a path of the repository) for the last
 * time: the newest commit of the first-parent history of `ref` whose trail holds the entry while the trail before it does
 * not. So a line moved or reformatted keeps its commit, an entry taken out and put back has the later one, and a renamed
 * file puts in every entry anew — as bin/land reads a PR that adds entries (the trail at the fork point of the same path).
 * A squash and a merge commit are read alike: the diff with the first parent. Asked in one `git log` and one
 * `git cat-file` per version of the file until every entry is found.
 */
function trailAdded({ repo, ref, file, heading, entries, git = "git" }) {
    const call = (...args) => spawnSync(git, args, { cwd: repo, encoding: "utf8", windowsHide: true, maxBuffer: 64 << 20 })
    const unread = (reason) => ({ added: {}, reason })
    const said = (r) => ((r.error && r.error.message) || r.stderr || `exit ${r.status}`).trim().split("\n")[0]
    // the settings of the user's git that would change the listing are switched off
    const own = ["-c", "log.showSignature=false", "-c", "log.follow=false", "-c", "log.showRoot=true"]
    const log = call("--literal-pathspecs", ...own, "log", "--first-parent", "--diff-merges=first-parent", "--raw", "--no-abbrev", "--format=commit %H %P", ref, "--", file)
    if (log.error || log.status !== 0) return unread(`git log of ${file} on ${ref} could not be read: ${said(log)}`)
    const commits = []
    for (const line of log.stdout.split("\n").map((l) => l.replace(/\r$/, ""))) {
        if (line === "") continue
        const head = /^commit ([0-9a-f]{40,64}) ?(.*)$/.exec(line)
        const raw = RAW.exec(line)
        const last = commits[commits.length - 1]
        if (head) commits.push({ sha: head[1], root: head[2] === "", change: null })
        else if (raw && last && !last.change) last.change = { before: raw[1], after: raw[2] }
        else return unread(`git log of ${file} on ${ref} printed ${JSON.stringify(line)}`)
    }
    if (commits.some((c) => !c.change)) return unread(`git log of ${file} on ${ref} names a commit with no change of the file`)
    const blobs = new Map()
    const trailOf = (blob) => {
        if (NO_BLOB.test(blob)) return []
        if (!blobs.has(blob)) {
            const r = call("cat-file", "blob", blob)
            blobs.set(blob, r.error || r.status !== 0 ? null : trailPaths(r.stdout, heading) || [])
        }
        return blobs.get(blob)
    }
    const added = {}
    let left = [...new Set(entries)]
    for (const c of commits) {
        if (!left.length) break
        const after = trailOf(c.change.after)
        const before = after && trailOf(c.change.before)
        if (!after || !before) return unread(`a version of ${file} at ${c.sha.slice(0, 8)} could not be read`)
        const gone = left.find((e) => !after.includes(e))
        if (gone !== undefined) return unread(`the trail of ${file} at ${c.sha.slice(0, 8)} does not name ${gone}`)
        const here = left.filter((e) => !before.includes(e))
        // the history of a shallow clone ends at a commit that shows every file as new: what came before is not there
        if (here.length && c.root) {
            const shallow = call("rev-parse", "--is-shallow-repository")
            if (shallow.error || shallow.status !== 0 || shallow.stdout.trim() !== "false") return unread(`the history of ${file} ends at ${c.sha.slice(0, 8)}: the clone is shallow`)
        }
        for (const e of here) added[e] = c.sha
        left = left.filter((e) => !here.includes(e))
    }
    return left.length ? unread(`no commit of ${ref} adds ${left[0]} to the trail of ${file}`) : { added, reason: null }
}

module.exports = { ticketOfBranch, ticketPattern, trailPaths, namedByTrail, readTrail, trailAdded }
