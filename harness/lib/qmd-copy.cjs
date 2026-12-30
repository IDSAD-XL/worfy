// Whose documents the git copy of a project holds (bin/qmd-collections, bin/qmd-sync-main, and
// bin/project-connect, which names the copy a removed project leaves). A copy lies at
// ~/.cache/qmd/<project>-<branch> and outlives its project: another repository connected under the same name
// finds it there. ownCopy compares the origin of the copy with the origins of the project's repositories. When they
// are two repositories, the project's own is cloned in its place, and the folder that was there is kept under
// another name, <copy>.before-<UTC time>: nothing that was in it is deleted.
//
// Environment for tests: QMD_COPY_SSH, the ssh to ask about a host.
"use strict"

const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { fileURLToPath } = require("node:url")
const { spawnSync } = require("node:child_process")
const { git: GIT } = require("../hooks/eval-env.cjs")
const q = require("./qmd-common.cjs")

const git = (args, env = process.env) => spawnSync(GIT, args, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env })

/** The copy a profile reads its documents from; `named`: a person gave its path (qmd.mirror.path). */
function copyOf(profile) {
    const mirror = (profile.qmd && profile.qmd.mirror) || {}
    const base = (profile.worktree && profile.worktree.base) || "origin/main"
    const branch = mirror.branch || base.replace(/^origin\//, "")
    const named = Boolean(mirror.path)
    const copy = named ? path.normalize(mirror.path.replace(/^~(?=[\\/]|$)/, q.home())) : path.join(q.home(), ".cache", "qmd", `${profile.name}-${branch}`)
    return { copy, branch, named, account: (profile.github && profile.github.account) || "" }
}

const realOf = (p) => {
    try {
        return fs.realpathSync.native(p)
    } catch {
        return path.resolve(p)
    }
}
/** Whether `inner` is the folder `outer` or lies in it, links followed. */
function within(inner, outer) {
    const rel = path.relative(realOf(outer), realOf(inner))
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

// --- one repository, written in several ways ------------------------------------------------
/** Text for a message: the URLs in it without the user, the password and the token, which may stand in the query too. */
const withoutUser = (text) =>
    text.replace(/([a-z][a-z0-9+.-]*:\/\/[^\s'"?#]*)[?#][^\s'"]*/gi, "$1").replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s'"]*@/gi, "$1").replace(/(^|[\s'"(])[^\s'"(@/:]+@(?=[\w.[-])/g, "$1")

/** The folder a URL names on this machine, or null: git takes a URL without a colon before its first slash for a path. */
function localPath(url) {
    if (/^file:\/\//i.test(url)) {
        try {
            return fileURLToPath(url)
        } catch {
            return null
        }
    }
    return /^[A-Za-z]:[\\/]/.test(url) || !/^[^/\\]*:/.test(url) ? url : null
}
const SERVICES = { http: "http", https: "http", ssh: "ssh", "git+ssh": "ssh", "ssh+git": "ssh" }
const DEFAULT_PORTS = ["80", "443", "22", "9418"]
// GitHub, GitLab and Bitbucket serve ssh on port 443 under a host of their own.
const SSH_OVER_443 = /^(?:alt)?ssh\.(?=(?:github\.com|gitlab\.com|bitbucket\.org)$)/

/** What tells one repository from another: the folder, or the service, host, port and path. `named`: the host as the URL has it. */
function identity(url) {
    const local = localPath(url)
    if (local !== null) {
        // As git finds it: the path itself, else the path with .git.
        const found = [local, `${local}.git`].find((each) => fs.existsSync(each)) || local
        const folder = realOf(found).replace(/[\\/]\.git$/, "")
        return { service: "file", host: "", port: "", path: q.WINDOWS ? folder.toLowerCase() : folder }
    }
    const full = /^([a-z][a-z0-9+.-]*):\/\/(?:[^/]*@)?(\[[^\]]*\]|[^/:]*)(?::(\d*))?(.*)$/i.exec(url)
    const short = full ? null : /^(?:[^/@]*@)?(\[[^\]]*\]|[^/:]*):(.*)$/.exec(url)
    if (!full && !short) return { service: "other", host: "", port: "", path: url }
    const scheme = full ? full[1].toLowerCase() : "ssh"
    const named = full ? full[2] : short[1]
    let at = full ? full[4] : short[2]
    try {
        at = decodeURIComponent(at)
    } catch {
        // A lone % in the path: as it is.
    }
    return {
        service: SERVICES[scheme] || scheme,
        named,
        ...server(named, (full && full[3]) || ""),
        // The hosting services take the path in any letter case.
        path: at.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "").toLowerCase(),
    }
}
/** A host and port in one form for one server; a default port is "". */
function server(named, port) {
    const host = named.toLowerCase()
    const plain = host.replace(SSH_OVER_443, "")
    return { host: plain, port: plain !== host || DEFAULT_PORTS.includes(port) ? "" : port }
}
/**
 * The server ssh connects to for the host of an ssh URL: a name there may be an entry of ~/.ssh/config
 * (`Host github-work`). `ssh -G` prints the settings and connects to nothing. For another service, or when ssh does
 * not answer, `id` as it is.
 */
function behindSsh(id) {
    if (id.service !== "ssh" || id.named === "" || id.named.startsWith("-")) return id
    const args = ["-G", "-o", "CanonicalizeHostname=no", id.named]
    // In the home folder: Windows looks for a program in the current folder first, and that may be the copy.
    const options = { cwd: q.home(), encoding: "utf8", windowsHide: true, timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }
    const run = process.env.QMD_COPY_SSH ? q.runScript(process.env.QMD_COPY_SSH, args, options) : spawnSync("ssh", args, options)
    const setting = (key) => (new RegExp(`^${key} (\\S+)`, "m").exec(run.stdout || "") || ["", ""])[1]
    if (run.status !== 0 || setting("hostname") === "") return id
    return { ...id, ...server(setting("hostname"), id.port || setting("port")) }
}
// The port tells servers apart only within one service: ssh and https of a server have two.
const sameServer = (a, b) => a.host === b.host && (a.service !== b.service || a.port === b.port)
/** Whether two URLs name one repository. */
function sameRepository(one, other) {
    if (one === other) return true
    const [a, b] = [identity(one), identity(other)]
    if (a.path !== b.path || (a.service === "file") !== (b.service === "file")) return false
    return sameServer(a, b) || ((a.service === "ssh" || b.service === "ssh") && sameServer(behindSsh(a), behindSsh(b)))
}

/** The origin URL of the repository in `dir`, a relative one made absolute; null when there is none. `root`: `dir` is a repository itself, git does not look above it. */
function originOf(dir, root = false) {
    const run = git(["-C", dir, "remote", "get-url", "origin"], root ? { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(path.resolve(dir)) } : process.env)
    const url = run.status === 0 ? run.stdout.trim() : ""
    if (!url) return null
    return /^\.{1,2}[\\/]/.test(url) ? path.resolve(dir, url) : url
}

/** The names a replaced copy is kept under start with this. */
const beforeOf = (copy) => `${copy}.before-`
/** Whether the copy is gone while an earlier one is kept: a run was killed between the two renames of putClone. */
function lost(copy) {
    if (fs.existsSync(copy)) return false
    try {
        return fs.readdirSync(path.dirname(copy)).some((entry) => entry.startsWith(path.basename(beforeOf(copy))))
    } catch {
        return false
    }
}
/**
 * What is wrong with the copy of a project over the repositories `matches`: null (it is of one of them, or its own
 * origin is not known), { unknown: <the repository without a known origin> }, whose copy it may be, or
 * { theirs, ours }: the origin of the copy, null when the copy is lost, and the one to clone.
 */
function trouble(copy, matches) {
    const theirs = originOf(copy, true)
    const ours = matches.map((match) => ({ match, url: originOf(match) }))
    if (theirs !== null && ours.some(({ url }) => url !== null && sameRepository(url, theirs))) return null
    const unknown = ours.find(({ url }) => url === null)
    if (unknown) return { unknown: unknown.match }
    return theirs !== null || lost(copy) ? { theirs, ours: ours[0].url } : null
}

// --- who else reads the folder ---------------------------------------------------------------
// `name:` with what follows it: a name in quotes without escapes, or a plain one, which is no list item, anchor, tag,
// bracket or `---`.
const KEY = /^(?!---\s)("[^"\\]*"|'(?:[^']|'')*'|(?:[^\s"'#&*!|>%@`{}[\],?:-]|[?:-](?=\S))(?:(?!\s#).)*?)\s*:(?:\s+(.*))?$/
/**
 * Reads index.yml, a YAML file, by its lines, without a YAML parser: the one reader of whoever writes the file or asks who
 * reads a folder. The line numbers are from 0, -1 for none.
 *   lines               the lines of the text;
 *   start, end, empty   the `collections:` line, the first line after its block, whether it is `collections: {}`;
 *   collections         [{ name, path, pathLine, update, updateLine }]; a path or an update that is not one plain or
 *                       quoted value on one line is null, and its line is there;
 *   inline              the `collections:` line when it holds any other value;
 *   unread              the first line that may be anything, a collection too: nothing may be written then;
 *   kept                the first line that begins a text which takes in the blank lines behind it, or the end of the file: a
 *                       block added there may change it, and nothing may be written then either;
 *   opaque              the first line where a collection is plain to see and its path or update is not.
 */
function readCollections(text) {
    const lines = text.split("\n")
    const read = { lines, collections: [], start: -1, end: -1, empty: false, inline: -1, unread: -1, kept: -1, opaque: -1 }
    const mark = (what, n) => {
        if (read[what] < 0) read[what] = n
    }
    let top = null // the key at the start of a line that this line is under
    let marker = -1 // the line `---` before everything
    let current = null
    let value = null // the field of the line before, which a deeper line goes on with
    for (const [n, raw] of lines.entries()) {
        const line = raw.replace(/\r$/, "")
        if (line.includes("\r")) mark("unread", n) // a line end of its own in YAML
        if (/^[ \t]*(?:#|$)/.test(line)) continue // not \s, which takes in a byte order mark
        const indent = /^ */.exec(line)[0].length
        const [, key, rest = ""] = KEY.exec(line.slice(indent)) || []
        const alone = /^(?:#|$)/.test(rest) // nothing on the line behind the name
        if (indent === 0) {
            if (read.start >= 0) mark("end", n)
            current = null
            if (top === null && marker < 0 && /^---\s*(?:#.*)?$/.test(line)) marker = n
            else if (key !== undefined) {
                top = q.unquote(key)
                if (top !== "collections") continue
                if (read.start >= 0) mark("unread", n)
                read.start = n
                read.empty = /^\{\s*\}\s*$/.test(rest)
                if (!alone && !read.empty) read.inline = n
            } else if (top === null || top === "collections" || !/^-\s/.test(line)) mark("unread", n)
            continue
        }
        if (top === null) mark("unread", n)
        if (top !== "collections") continue
        const block = /\s[|>]([+\d]*)\s*(?:\s#.*)?$/.exec(line)
        if (block && (block[1].includes("+") || !text.endsWith("\n"))) mark("kept", n)
        if (indent === 2 && key !== undefined) {
            current = { name: q.unquote(key), path: null, pathLine: -1, update: null, updateLine: -1, indent: alone ? 0 : -1 }
            read.collections.push(current)
            value = null
            if (!alone) mark("opaque", n)
            continue
        }
        if (current === null || indent <= 2) {
            current = null
            mark("unread", n)
            continue
        }
        if (current.indent === 0) current.indent = indent // of its fields
        if (current.indent !== 4) mark("opaque", n)
        else if (indent > 4) {
            if (value === null) continue
            current[value] = null
            mark("opaque", n)
        } else {
            // A value in whole quotes, or a plain one without a comment.
            const field = /^ {4}(path|update):\s+(("|').*\3|(?!.*\s#)[^\s"'>|&*!].*?)\s*$/.exec(line)
            value = field && field[1]
            if (field) Object.assign(current, { [field[1]]: q.unquote(field[2]), [`${field[1]}Line`]: n })
            else if (key === undefined ? !/^ {4}-\s/.test(line) : ["path", "update"].includes(q.unquote(key))) {
                mark("opaque", n)
                if (key !== undefined) current[`${q.unquote(key)}Line`] = n
            }
        }
    }
    if (read.start < 0) mark("unread", marker) // the block would come before it, in a document of its own
    else mark("end", lines.length)
    return read
}
/** The collections of qmd's index.yml, as readCollections gives them. Throws on a line that is not understood: a collection there may read the copy. */
function indexCollections() {
    const file = q.indexYml()
    if (!fs.existsSync(file)) return []
    const { collections, inline, unread, opaque } = readCollections(fs.readFileSync(file, "utf8"))
    const bad = [inline, unread, opaque].filter((n) => n >= 0)
    if (bad.length > 0) throw new Error(`line ${Math.min(...bad) + 1} of ${file} is not in the form qmd writes`)
    return collections.map((c) => ({ ...c, path: c.path ?? "", update: c.update ?? "" }))
}
const thrown = (error) => {
    throw error
}
/**
 * The profiles of this machine, in the folders bin/profile looks in: { name, silent, copy, collections }. Read as files, not
 * through bin/profile, which answers only when the repository is there. One that cannot be read may name the copy:
 * `unreadable` gets the error with its name, the name and the file, and by default the error is thrown.
 */
function readProfiles(unreadable = thrown) {
    const dirs = process.env.CLAUDE_PROFILES_DIR ? [process.env.CLAUDE_PROFILES_DIR] : [path.join(q.harnessHome(), "projects"), path.join(os.homedir(), ".claude", "profiles")]
    const found = new Map()
    for (const dir of dirs.filter((each) => fs.existsSync(each))) {
        for (const name of fs.readdirSync(dir)) {
            const file = path.join(dir, name, "profile.json")
            // A link whose target is gone (a disk that is not connected) is a profile that cannot be read; a folder without the file is none.
            if (found.has(name) || (!fs.existsSync(file) && ![path.join(dir, name), file].some(isLink))) continue
            try {
                const profile = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))
                const collections = (profile.qmd && Array.isArray(profile.qmd.collections) && profile.qmd.collections) || []
                found.set(name, { name, silent: profile.mode === "silent", copy: copyOf({ ...profile, name }).copy, collections })
            } catch (error) {
                unreadable(new Error(`the profile of the project ${name} cannot be read, and it may name the folder: ${error.message}`, { cause: error }), name, file)
            }
        }
    }
    return [...found.values()]
}
function isLink(file) {
    try {
        return fs.lstatSync(file).isSymbolicLink()
    } catch {
        return false
    }
}
/**
 * Who reads the folder `copy` besides the project `name`, whose profile names the collections `own`: another project
 * whose copy it is or whose profile names a collection in it, and a collection that is not of `name`. Throws when
 * that cannot be told.
 */
function otherReaders(name, copy, own) {
    const readers = []
    const others = readProfiles().filter((each) => each.name !== name)
    for (const other of others) if (within(other.copy, copy)) readers.push(`the project ${other.name}`)
    let collections
    try {
        collections = indexCollections()
    } catch (error) {
        throw new Error(`${error.message}, so who reads the folder is not known`, { cause: error })
    }
    for (const c of collections) {
        if (!c.path || !within(c.path.replace(/^~(?=[\\/]|$)/, q.home()), copy)) continue
        const by = others.filter((other) => other.collections.includes(c.name)).map((other) => other.name)
        if (by.length > 0) readers.push(`the project ${by.join(", ")} (collection ${c.name})`)
        else if (q.syncProfile(c.update) !== name && !own.includes(c.name)) readers.push(`the collection ${c.name}`)
    }
    return [...new Set(readers)]
}

// --- another repository: a copy of its own ----------------------------------------------------
/**
 * Clones `url` next to `copy` and puts the clone in its place; what was there is renamed, never deleted. Returns its
 * new folder, null when there was nothing. Throws with the reason, and `copy` is then as it was.
 */
function putClone(copy, url, branch, auth) {
    const fresh = fs.mkdtempSync(`${copy}.new-`)
    let before = null
    try {
        const clone = git([...auth, "clone", "-q", "--depth", "1", "--branch", branch, "--", url, fresh])
        if (clone.status !== 0) throw new Error(`cloning ${url} (${branch}) failed: ${(clone.stderr || "").trim() || (clone.error ? clone.error.message : `exit ${clone.status}`)}`)
        if (fs.existsSync(copy)) {
            const name = `${beforeOf(copy)}${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`
            for (let n = 1; before === null; n++) if (!fs.existsSync(n === 1 ? name : `${name}-${n}`)) before = n === 1 ? name : `${name}-${n}`
            fs.renameSync(copy, before)
        }
        try {
            fs.renameSync(fresh, copy)
        } catch (error) {
            if (before !== null) fs.renameSync(before, copy)
            throw error
        }
        return before
    } catch (error) {
        try {
            fs.rmSync(fresh, { recursive: true, force: true })
        } catch {
            // The unused clone stays: the reason above is what matters.
        }
        if (before !== null && !fs.existsSync(copy)) throw new Error(`${error.message}; the previous copy is in ${before}`, { cause: error })
        throw error
    }
}

/**
 * Makes sure the copy holds the project's own repository.
 *   name, copy, branch, named  the project and its copy, as copyOf gives them;
 *   collections, connected     the collections its profile names; false while it is being connected;
 *   auth                       git arguments with the token of the profile's account;
 *   repos                      the entries of the gate registry;
 *   withLock(work)             runs `work` under the lock of the index update, or throws.
 * Returns null (nothing to do, or for a connected project an origin that cannot be told), { replaced: <text> } or
 * { error: <text> }. The texts are one line, without the user or token of a URL.
 */
function ownCopy({ name, copy, branch, named, collections, connected, auth, repos, withLock }) {
    const matches = repos.filter((each) => each && each.profile === name && each.match).map((each) => each.match)
    const text = (s) => withoutUser(s).split(/\s*\r?\n\s*/).join(" ")
    const found = trouble(copy, matches)
    if (!found) return null
    // Whose the copy is cannot be told: the project goes on with the one it has, and does not start with a stranger's.
    if (found.unknown) return connected ? null : { error: text(`${copy} may be a copy of another repository, and ${found.unknown} has no origin to clone its own copy from`) }
    const what = found.theirs === null ? `${copy} is missing` : `${copy} is a copy of ${found.theirs}, and the repository of ${name} is ${found.ours}`
    if (named) return found.theirs === null ? null : { error: text(`${what}: qmd.mirror.path names this folder, so it is left as it is; name another folder there, or take the key out of the profile`) }
    try {
        const readers = otherReaders(name, copy, collections)
        if (readers.length > 0) return { error: text(`${what}; ${readers.join(" and ")} read${readers.length > 1 ? "" : "s"} the folder too, so it is left as it is; name another folder for ${name} in qmd.mirror.path of its profile`) }
        // qmd runs an `update:` line in the folder of its collection, which lies in the copy.
        // shortcut: Windows renames no folder a process works in, redo when qmd runs `update:` lines in another folder.
        if (q.WINDOWS && within(process.cwd(), copy)) return { error: text(`${what}; Windows does not let go of the folder during qmd update: run qmd-collections ${name}`) }
        return withLock(() => {
            const now = trouble(copy, matches)
            if (!now || now.unknown) return null // another run was first, or an origin is gone
            const before = putClone(copy, now.ours, branch, auth)
            return { replaced: text(`${before === null ? `${copy} was missing` : `${copy} was a copy of ${now.theirs}, which is now in ${before}`}: ${now.ours} is cloned in its place`) }
        })
    } catch (error) {
        return { error: text(`${what}; the copy is not replaced: ${error.message}`) }
    }
}

// --- the folders qmd runs its lines in ----------------------------------------------------------
function isFolder(at) {
    try {
        return fs.statSync(at).isDirectory()
    } catch {
        return false
    }
}
const hasGit = (copy) => fs.existsSync(path.join(copy, ".git"))
/** The folder of a collection that keepFolders may make, by the profiles `copies`: a qmd-sync-main line of one of them keeps it, inside its copy. Else null. */
function folderInCopy(c, copies) {
    const folder = path.resolve(c.path.replace(/^~(?=[\\/]|$)/, q.home()))
    let there = folder // the part of the path that is there
    while (!fs.existsSync(there) && there !== path.dirname(there)) there = path.dirname(there)
    return copies.some(({ name, copy }) => q.syncProfile(c.update) === name && hasGit(copy) && isFolder(there) && within(there, copy)) ? folder : null
}
/**
 * Makes the folder of each collection that a qmd-sync-main line keeps up to date, when the repository in the copy
 * does not have it (no Tickets yet, or none any more). qmd runs an `update:` line in the folder of its collection, and
 * one that is not there ends the whole `qmd update`: no collection below it is updated. git does not see an empty
 * folder, and the pull that brings the first file puts it there. For every project of the machine, since a folder
 * missing in one stops the others; one whose profile cannot be read is passed over. Only inside a copy that is there,
 * links followed. Never throws: without a folder qmd stops as it would have.
 *
 * shortcut: a file where the folder belongs still stops qmd: missingFolders names the collection and passOver takes its
 * command away, but the read of the file as a folder fails then. Redo when a repository has one there.
 */
function keepFolders() {
    let copies
    let collections
    try {
        copies = readProfiles(() => {})
        collections = indexCollections()
    } catch {
        return
    }
    for (const folder of collections.map((c) => folderInCopy(c, copies)).filter((each) => each !== null)) {
        try {
            fs.mkdirSync(folder, { recursive: true })
        } catch {
            // See the shortcut above.
        }
    }
}

/**
 * The collections that would end `qmd update`: with an `update:` line and without their folder, looked for as qmd does
 * it, from the home folder and with no `~`. A copy that was deleted whole, a removed project whose collections stayed, a
 * folder of a person; a file in the place of the folder counts too. worfy removes none of them: { name, updateLine,
 * text: what is wrong and what to do, command: that in a terminal, null when a Profile is to be mended first }. Writes
 * nothing; an index.yml that is not understood has none.
 */
function missingFolders() {
    try {
        const unread = new Map()
        const copies = readProfiles((_error, name, file) => unread.set(name, file))
        const gone = indexCollections().filter((c) => c.update && !isFolder(path.resolve(q.home(), c.path)))
        return gone.map((c) => {
            const project = copies.find(({ name, silent, copy }) => !silent && q.syncProfile(c.update) === name && !hasGit(copy) && within(c.path, copy))
            const profile = unread.get(q.syncProfile(c.update))
            const name = /^[\w.-]+$/.test(c.name) ? c.name : `"${c.name}"`
            // The command is printed, not started here: resolve, since evals/lib/coverage.json takes a join of a script for a start.
            const [what, command] = project
                ? ["to clone the copy again, run: ", `node "${path.resolve(__dirname, "../bin/qmd-collections")}" ${project.name}`]
                : profile
                  ? [`mend the Profile ${profile}, which cannot be read`, null]
                  : ["bring the folder back, or remove the collection with: ", `qmd collection remove ${name}`]
            return { name: c.name, updateLine: c.updateLine, text: `${c.name}: its folder ${c.path} is not there, so qmd does not update it; ${what}${command ?? ""}`, command, kept: folderInCopy(c, copies) !== null }
        })
    } catch {
        return []
    }
}
/**
 * The variables for a `qmd update` that reaches its end without the folders of missingFolders. qmd 2.8.3 cannot leave
 * a collection out: it gets a copy of index.yml without the `update:` lines of these collections, and it finds no
 * documents in them, as in any folder that is empty. index.yml itself stays as it is, and the scripts of the Harness
 * that qmd starts still read it. `say` gets one line for each collection. {} when there is none. To be called under
 * the lock of the index update and after keepFolders: the copy has one place, and the next update writes it anew.
 */
function passOver(say) {
    const gone = missingFolders()
    if (gone.length === 0) return {}
    for (const { text } of gone) say(text)
    const index = path.resolve(q.indexYml())
    const folder = path.join(q.cacheDir(), "update-config")
    try {
        const lines = fs.readFileSync(index, "utf8").split(/\r?\n/)
        fs.mkdirSync(folder, { recursive: true })
        fs.writeFileSync(path.join(folder, "index.yml"), lines.filter((_line, n) => !gone.some((c) => c.updateLine === n)).join("\n"), { mode: 0o600 })
    } catch (error) {
        say(`${folder} cannot be written, so qmd stops at the first of these collections: ${error.message}`)
        return {}
    }
    return { QMD_CONFIG_DIR: folder, QMD_INDEX_YML: index }
}

module.exports = { copyOf, keepFolders, missingFolders, otherReaders, ownCopy, passOver, putClone, readCollections, realOf, sameRepository, within, withoutUser }
