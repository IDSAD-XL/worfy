#!/usr/bin/env node
// Maps changed files to the workspaces they belong to.
//
//   gate-resolve.mjs --which <path>          -> TSV: key \t repoRoot \t pm   (or empty)
//   <changed paths, NUL-separated> | gate-resolve.mjs <repoPath> <profile> <key>
//                                            -> one JSON object per line, one line per package:
//                                               {"dir", "name", "scripts": [...],
//                                                "fingerprint": [paths],
//                                                "outside": [pathspecs], "addedFrom": [dirs]}
//                                               (dir "." and name "" = the repository root;
//                                                the root has no last three fields; name "" with
//                                                another dir = a package.json without a name)
//                                               Exit code 5, the reason on stderr: the list of
//                                               workspaces holds something this file cannot read,
//                                               or a package.json cannot be read.
//                                               The scope also includes the workspaces that depend
//                                               on the changed ones (transitively).
//   GATE_ALL=1 ... gate-resolve.mjs <repoPath> <profile> <key>
//                                            -> the same, but all workspaces and the root, without
//                                               regard to the list of changes
//
// The plan is JSON, not tab-separated fields: a workspace folder may hold a tab or a line break in
// its name, and JSON keeps it whole (it escapes both), where a split by tabs and lines cut the folder
// into a folder and a package name, or one plan line into two.

import fs from "node:fs"
import path from "node:path"
import { gateConfigFile, isSameOrInside } from "./gate-paths.mjs"

// The gate registry: CLAUDE_GATE_CONFIG, else $HARNESS_HOME/gate/config.json (HARNESS_HOME
// defaults to ~/.claude/worfy-harness), else the old place — see gate-paths.mjs.
const CFG = gateConfigFile()

// An unreadable or broken registry is not "the project is not registered". There used to be
// `exit 0` with empty output here, and the gate and stop.mjs took a registered project for
// someone else's: the gate answered "not registered", and stop.mjs did not notice the red marker.
// Now it is code 4 and the reason on stderr; the callers treat this as "could not verify".
let cfg
try {
    cfg = JSON.parse(fs.readFileSync(CFG, "utf8"))
} catch (e) {
    process.stderr.write(`gate-resolve: registry ${CFG} cannot be read: ${e.message}\n`)
    process.exit(4)
}
// No `repos` field (`{}`, the typo `"Repos"`) is a broken registry too, not an empty one: otherwise all
// projects would silently become "not registered", and the red marker would stop holding the turn.
if (!cfg || typeof cfg !== "object" || !Array.isArray(cfg.repos)) {
    process.stderr.write(`gate-resolve: registry ${CFG} is broken: the "repos" field must be an array\n`)
    process.exit(4)
}
const repos = cfg.repos

// --- choosing the repository: the longest prefix match wins -------------------
// Letter case: on a case-insensitive file system (APFS by default) ~/work/acme is
// the same directory as ~/Work/Acme. fs.realpathSync.native (realpath(3)) returns
// the spelling from disk, the plain fs.realpathSync does not. So the target is normalized through native, and
// `match` through native too, but only if the result differs from the entry by case alone:
// that way nothing but the case changes (a trailing slash, symlinks and nonexistent paths
// stay as written). On a case-sensitive file system native changes nothing.
// Windows: the registry may spell `match` with `\` or `/` and in any letter case, and the target
// comes with `\` — isSameOrInside compares them whatever the separator and the case.
// Windows also has spellings of one folder that are not links: an 8.3 short name
// (C:\Users\RUNNER~1\…, the TEMP of an account with a long name) and a `subst` drive. native expands
// them, the plain fs.realpathSync follows links but keeps those spellings: when the plain one changes
// nothing but the separators and the case (path.normalize keeps a trailing slash, so such an entry
// stays as written), no link was followed on the way the plain one sees, and native's answer is
// taken. One exception: a `subst` drive whose target folder lies behind a link — the plain one does
// not look past the drive letter, native does; it is still the same folder.
const onDisk = (p) => {
    try {
        const n = fs.realpathSync.native(p)
        if (n.toLowerCase() === p.toLowerCase()) return n
        return process.platform === "win32" && fs.realpathSync(p).toLowerCase() === path.normalize(p).toLowerCase() ? n : p
    } catch {
        return p
    }
}
if (process.argv[2] === "--which") {
    let target = process.argv[3] || process.cwd()
    try {
        target = fs.realpathSync.native(target)
    } catch {}
    const hit = repos
        .map((r) => ({ ...r, m: onDisk(r.match) }))
        .filter((r) => isSameOrInside(target, r.m))
        .sort((a, b) => b.m.length - a.m.length)[0]
    if (hit) console.log([hit.key, hit.match, hit.pm || "npm"].join("\t"))
    process.exit(0)
}

const [, , repoPath, profile, key] = process.argv
const rc = repos.find((r) => r.key === key)
if (!rc || !repoPath) process.exit(0)

// "Everything" mode: the gate does not trust the diff from the merge-base (no base, HEAD
// detached, the branch far from origin/main) and asks for the full scope.
const ALL = process.env.GATE_ALL === "1"
// The paths come NUL-separated and are taken as they are: a file name may hold a line break, and
// one may start or end with a space (git -z prints them so). Split by lines and trimmed, such a path
// fell apart or lost its edge, and the scope could lose the workspace it belongs to.
const changed = fs.readFileSync(0, "utf8").split("\0").filter(Boolean)
if (!changed.length && !ALL) process.exit(0)

const pick = (table) => (table && (table[profile] || [])) || []
const rootWanted = pick(rc.root)
// There is no point running the root scripts for documents alone: root_if
// limits them to the paths those scripts look at at all.
const rootIf = rc.root_if ? new RegExp(rc.root_if) : null
const rootApplies = ALL || !rootIf || changed.some((f) => rootIf.test(f))
const wsWanted = pick(rc.workspace)

// --- where the workspaces live -----------------------------------------------
// Entries are literal ("shared") or with a star as the last folder ("apps/*"); one that starts
// with "!" takes folders away. Nothing more complex is read here: a full glob or a YAML parser would
// drag a dependency into the hook. What cannot be read ends the run (code 5): a workspace dropped in
// silence is a package whose scripts nobody runs under a green line.
function notRead(file, what) {
    process.stderr.write(`gate-resolve: the workspaces are not known, ${file} holds an entry the gate cannot read: ${what.trim()}\n`)
    process.exit(5)
}
// The package.json of the folder dir, null when there is none. One that cannot be read ends the run too, whichever
// package it is: neither its scripts nor what it depends on is known. A byte order mark is read over, as the package
// managers do.
function readPkg(dir) {
    const file = path.posix.join(dir, "package.json")
    let why = "it holds no JSON object"
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(repoPath, file), "utf8").replace(/^\uFEFF/, ""))
        if (pkg && typeof pkg === "object" && !Array.isArray(pkg)) return pkg
    } catch (e) {
        if (e.code === "ENOENT") return null
        why = e.message
    }
    process.stderr.write(`gate-resolve: the packages are not known, ${JSON.stringify(file)} cannot be read: ${why.replace(/\s+/g, " ")}\n`)
    process.exit(5)
}

const PNPM_LIST = "pnpm-workspace.yaml"
// A YAML string on one line, in double or single quotes or plain. The plain one ends before a comment
// (a "#" after a space) and holds no ": "; `ends` are the characters that end it as well.
const yamlString = (ends) =>
    `(?:"([^"\\\\]*)"|'([^']*)'|([^\\s\\-?:,[\\]{}#&*!|>'"%@\`](?:[^\\s#:${ends}]|(?<=\\S)[#:](?=\\S)|[ \\t]+(?=[^\\s#]))*))`
const YAML_ITEM = new RegExp(`^\\s*-[ \\t]+${yamlString("")}(?:[ \\t]+#.*|[ \\t]*)$`)
// Spaces, line breaks and comments between the entries of a list in brackets. A comment goes to the end of its
// line and no less: cut short, its tail would be read as an entry, and one with many "#" in many ways.
const YAML_GAP = "(?:\\s|(?<=\\s)#[^\\n]*(?=\\n|$))*"

// The "packages" list of pnpm-workspace.yaml: an entry per line, indented or not, or a list in
// brackets; comments may stand anywhere. A file without this key (settings alone) has no workspaces.
function pnpmPackages(text) {
    const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/)
    const blank = (row) => /^\s*(#.*)?$/.test(row)
    // The keys stand at the start of a line, unless the file is one value in braces or indented as a whole.
    const first = rows.find((row) => !blank(row) && !/^(---|%)/.test(row))
    if (first && /^[\s{]/.test(first)) notRead(PNPM_LIST, first)
    const at = rows.findIndex((row) => /^(packages|"packages"|'packages')\s*:(\s|$)/.test(row))
    if (at === -1) return []
    const value = rows[at].slice(rows[at].indexOf(":") + 1)
    const found = []
    if (blank(value)) {
        for (const row of rows.slice(at + 1)) {
            if (blank(row)) continue
            const item = YAML_ITEM.exec(row)
            if (item) found.push(item[1] ?? item[2] ?? item[3])
            else if (/^[^\s-]/.test(row)) break // the next key
            else notRead(PNPM_LIST, row)
        }
        return found
    }
    const list = [value, ...rows.slice(at + 1)].join("\n")
    const open = /\s*\[/y
    const entry = new RegExp(`${YAML_GAP}${yamlString(",[\\]{}")}${YAML_GAP}(?:,|(?=\\]))`, "y")
    const close = new RegExp(`${YAML_GAP}\\](?:[ \\t]+#.*|[ \\t]*)(?:\\n|$)`, "y")
    if (!open.test(list)) notRead(PNPM_LIST, rows[at])
    entry.lastIndex = close.lastIndex = open.lastIndex
    for (let item; (item = entry.exec(list)); close.lastIndex = entry.lastIndex) found.push((item[1] ?? item[2] ?? item[3]).trim())
    if (!close.test(list)) notRead(PNPM_LIST, rows[at])
    return found
}

// [the file that lists the workspaces, its entries]
function workspaceGlobs() {
    const yaml = path.join(repoPath, PNPM_LIST)
    if (fs.existsSync(yaml)) return [PNPM_LIST, pnpmPackages(fs.readFileSync(yaml, "utf8"))]
    const root = readPkg(".")
    const ws = root?.workspaces
    return ["package.json", Array.isArray(ws) ? ws : ws?.packages || []]
}

// The folders an entry with "!" takes away, "**" in it being any folders: "!**/test/**".
const STARS = { "/**": "(?:/.*)?", "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*" }
const excludes = (glob) => new RegExp(`^${glob.replace(/[.+^$|\\]/g, "\\$&").replace(/\/\*\*$|\*\*\/|\*\*|\*/g, (stars) => STARS[stars])}$`)

function workspaceDirs() {
    const dirs = new Set()
    const without = []
    const [file, globs] = workspaceGlobs()
    const hasPackage = (d) => fs.existsSync(path.join(repoPath, d, "package.json"))
    for (const entry of globs) {
        // "./apps/*" and "apps/*/" are "apps/*": the changed paths carry neither
        const g = entry.replace(/^(!?)(?:\.\/)+(?=.)/, "$1").replace(/(?<=.)\/+$/, "")
        if (g.startsWith("!")) {
            if (/[?{[(]/.test(g)) notRead(file, JSON.stringify(entry))
            without.push(excludes(g.slice(1)))
            continue
        }
        const star = /^(?:(.*)\/)?\*$/.exec(g)
        const literal = star ? (star[1] ?? "") : g
        if (!star && hasPackage(g)) dirs.add(g)
        else if (/[*?{[(]/.test(literal)) notRead(file, JSON.stringify(entry))
        if (!star) continue
        let entries = []
        try {
            entries = fs.readdirSync(path.join(repoPath, literal), { withFileTypes: true })
        } catch {}
        for (const e of entries) {
            const d = literal ? `${literal}/${e.name}` : e.name
            if (e.isDirectory() && hasPackage(d)) dirs.add(d)
        }
    }
    return [...dirs].filter((d) => !without.some((glob) => glob.test(d))).sort((a, b) => b.length - a.length) // the longest path first
}

const dirs = wsWanted.length ? workspaceDirs() : []
const hit = new Set(ALL ? dirs : [])
const uncovered = []
for (const file of ALL ? [] : changed) {
    const owner = dirs.find((d) => isSameOrInside(file, d))
    if (owner) hit.add(owner)
    else uncovered.push(file)
}

// --- the dependency graph between workspaces -----------------------------------------
// A changed package breaks those who import it: a branch changed a type in
// packages/shared, the gate checked shared, api and web, and demo-bot, which also
// depends on shared, stayed unchecked and red on typecheck. So all workspaces
// that depend on the changed ones are added to the scope, transitively.
// A dependency is an entry of dependencies/devDependencies/peerDependencies/optionalDependencies
// that names another workspace, with any version (workspace:* or not), or whose version is the
// path of one.
const DEP_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
const pkgOf = new Map(dirs.map((d) => [d, readPkg(d)]))
const hasName = (p) => typeof p?.name === "string" && p.name !== ""
// The name a workspace is depended on by. One without a name goes by that of its folder, as in npm, with the
// folder above when that is a scope: «packages/@acme/ui» is @acme/ui.
const calledBy = (d, p) => (hasName(p) ? p.name : d.split("/").slice(/(^|\/)@[^/]+\/[^/]+$/.test(d) ? -2 : -1).join("/"))
// Two may go by one name (a folder and a package named so): both count, one too many is only a run more.
const dirsByName = new Map()
for (const [d, p] of pkgOf) dirsByName.set(calledBy(d, p), [...(dirsByName.get(calledBy(d, p)) || []), d])
const dirByPath = new Map(dirs.map((d) => [path.resolve(repoPath, d), d]))
// The workspace a version leads to as a path: file:, link:, portal:, workspace: or the path alone, from the folder
// of the package or, as yarn reads workspace:, from the root of the repository.
function dirOfVersion(version, d) {
    const at = /^(?:(?:file|link|portal|workspace):|(?=\.{1,2}[\\/]))(.+)$/.exec(version)?.[1]
    return at && (dirByPath.get(path.resolve(repoPath, d, at)) ?? dirByPath.get(path.resolve(repoPath, at)))
}
const depsOf = new Map() // dir -> direct workspace dependencies (dirs)
for (const [d, p] of pkgOf) {
    const out = new Set()
    for (const f of DEP_FIELDS)
        for (const [name, version] of Object.entries(p?.[f] || {}))
            for (const dd of [...(dirsByName.get(name) || []), dirOfVersion(version, d)]) if (dd && dd !== d) out.add(dd)
    depsOf.set(d, out)
}
const closure = (d) => {
    // all workspaces d depends on transitively (without d itself)
    const seen = new Set()
    const stack = [...(depsOf.get(d) || [])]
    while (stack.length) {
        const x = stack.pop()
        if (seen.has(x) || x === d) continue
        seen.add(x)
        stack.push(...(depsOf.get(x) || []))
    }
    return seen
}
const direct = new Set(hit)
const addedFrom = new Map() // dir -> the changed packages it was added because of
if (!ALL) {
    for (const d of dirs) {
        if (direct.has(d)) continue
        const from = [...closure(d)].filter((x) => direct.has(x)).sort()
        if (from.length) {
            hit.add(d)
            addedFrom.set(d, from)
        }
    }
}

// The files that lie in no workspace, as git pathspecs: a script of a package may read them (a root
// tsconfig, a lock file), so they count in its cache too. Documents and tickets do not: a script
// that reads them is rare, and an edit of one would run every package again. A workspace outside the
// repository ("../shared") is not named: git refuses such a path, and no package would be cached.
const inside = dirs.filter((d) => d !== "." && !/^\.\.(?:[\\/]|$)/.test(path.normalize(d)))
const outside = [".", ...inside.map((d) => `:(exclude,literal)${d}`), ":(exclude,icase)*.md", ":(exclude).scratch"]

// --- output -------------------------------------------------------------------
if (rootWanted.length && rootApplies) {
    const pkg = readPkg(".")
    const scripts = rootWanted.filter((s) => pkg?.scripts?.[s])
    if (scripts.length) console.log(JSON.stringify({ dir: ".", name: "", scripts }))
}

for (const dir of [...hit].sort()) {
    const pkg = pkgOf.get(dir)
    // A targeted relaxation: a workspace that has its own set of scripts in this profile.
    const wanted = pick(rc.workspace_overrides?.[dir]) || wsWanted
    const scripts = (wanted.length ? wanted : wsWanted).filter((s) => pkg?.scripts?.[s])
    // `fingerprint` is the paths for the cache fingerprint: the package itself and all its workspace
    // dependencies. Otherwise an uncommitted edit in shared did not change the fingerprint of
    // demo-bot, and the cache handed out a stale «green». `addedFrom` is what the package was added
    // from as a dependent (empty if it changed itself).
    const fingerprint = [dir, ...[...closure(dir)].sort()]
    const from = addedFrom.get(dir) || []
    // Without a name the gate runs the scripts in the folder: a package left out here is one nobody checked.
    const name = hasName(pkg) ? pkg.name : ""
    if (scripts.length) console.log(JSON.stringify({ dir, name, scripts, fingerprint, outside, addedFrom: from }))
}

// The root scripts cover the whole repository, so a file that belongs to no workspace is a problem
// only where there are no root scripts at all. Filtering by root_if is a deliberate
// decision (the linter does not need documents), and there is no reason to complain about it.
// Each path goes in quotes, escaped as JSON: a tab or a line break in it stays on the one line.
if (uncovered.length && !rootWanted.length) {
    process.stderr.write(
        `[gate] ${key}: changes outside workspaces and with no root scripts: ${uncovered.length} — ` +
            uncovered
                .slice(0, 5)
                .map((file) => JSON.stringify(file))
                .join(", ") +
            (uncovered.length > 5 ? ", ..." : "") +
            "\n"
    )
}
