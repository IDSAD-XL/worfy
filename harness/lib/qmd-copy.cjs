// Whose documents the git copy of a project holds (bin/qmd-collections, bin/qmd-sync-main, and
// bin/project-connect, which names the copy a removed project leaves). A copy lies at
// ~/.cache/qmd/<project>-<branch> and outlives its project: another repository connected under the same name
// finds it there. ownCopy compares the origin of the copy with the origin of the project's repositories, and
// clones the copy anew when they are two repositories.
"use strict"

const fs = require("node:fs")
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
/** Text for a message: the URLs in it without the user, the password and the token. */
const withoutUser = (text) => text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s'"]*@/gi, "$1").replace(/(^|[\s'"(])[^\s'"(@/:]+@(?=[\w.[-])/g, "$1")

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

/** What tells one repository from another: the folder, or the service, host, port and path. */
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
    const host = (full ? full[2] : short[1]).toLowerCase()
    const plain = host.replace(SSH_OVER_443, "")
    let at = full ? full[4] : short[2]
    try {
        at = decodeURIComponent(at)
    } catch {
        // A lone % in the path: as it is.
    }
    return {
        service: SERVICES[scheme] || scheme,
        host: plain,
        port: !full || !full[3] || plain !== host || DEFAULT_PORTS.includes(full[3]) ? "" : full[3],
        // The hosting services take the path in any letter case.
        path: at.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "").toLowerCase(),
    }
}
/** Whether two URLs name one repository. The port tells servers apart only within one service: ssh and https of a server have two. */
function sameRepository(one, other) {
    if (one === other) return true
    const [a, b] = [identity(one), identity(other)]
    if ((a.service === "file") !== (b.service === "file")) return false
    return a.host === b.host && a.path === b.path && (a.service !== b.service || a.port === b.port)
}

/** The origin URL of the repository in `dir`, a relative one made absolute; null when there is none. `root`: `dir` is a repository itself, git does not look above it. */
function originOf(dir, root = false) {
    const run = git(["-C", dir, "remote", "get-url", "origin"], root ? { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(path.resolve(dir)) } : process.env)
    const url = run.status === 0 ? run.stdout.trim() : ""
    if (!url) return null
    return /^\.{1,2}[\\/]/.test(url) ? path.resolve(dir, url) : url
}

/** The origins when the copy is of another repository than all of the project's (`matches`), else null, also when an origin is not known. */
function foreignCopy(copy, matches) {
    const theirs = originOf(copy, true)
    const ours = matches.map((match) => originOf(match)).filter((url) => url !== null)
    if (theirs === null || ours.length === 0 || ours.some((url) => sameRepository(url, theirs))) return null
    return { theirs, ours: ours[0] }
}

// --- who else reads the folder ---------------------------------------------------------------
/** The collections of qmd's index.yml: { name, path, update }. */
function indexCollections() {
    let text
    try {
        text = fs.readFileSync(q.indexYml(), "utf8")
    } catch {
        return []
    }
    const found = []
    let inside = false
    for (const line of text.split(/\r?\n/)) {
        if (/^[^ #\s]/.test(line)) inside = /^collections:/.test(line)
        if (!inside) continue
        const key = /^ {2}([^ #][^:]*):\s*$/.exec(line)
        const field = /^ {4}(path|update):(.*)$/.exec(line)
        if (key) found.push({ name: key[1], path: "", update: "" })
        else if (field && found.length > 0) found[found.length - 1][field[1]] = q.unquote(field[2])
    }
    return found
}
/**
 * Who reads the folder `copy` besides the project `name`: another project whose copy it is or whose profile names a
 * collection in it, and a collection that is not of `name`. `profiles`: [{ name, profile }] of this machine.
 */
function otherReaders(name, copy, profiles) {
    const readers = []
    const names = (each) => (each.profile.qmd && Array.isArray(each.profile.qmd.collections) && each.profile.qmd.collections) || []
    const others = profiles.filter((each) => each.name !== name)
    const own = new Set(profiles.filter((each) => each.name === name).flatMap(names))
    for (const other of others) if (within(copyOf(other.profile).copy, copy)) readers.push(`the project ${other.name}`)
    for (const c of indexCollections()) {
        if (!c.path || !within(c.path.replace(/^~(?=[\\/]|$)/, q.home()), copy)) continue
        const by = others.filter((other) => names(other).includes(c.name)).map((other) => other.name)
        if (by.length > 0) readers.push(`the project ${by.join(", ")} (collection ${c.name})`)
        else if (q.syncProfile(c.update) !== name && !own.has(c.name)) readers.push(`the collection ${c.name}`)
    }
    return [...new Set(readers)]
}

// --- another repository: a copy of its own ----------------------------------------------------
/** Deletes a folder. Node on Windows may refuse the read-only files git writes: they are made writable, and it tries again. */
function removeTree(dir) {
    try {
        fs.rmSync(dir, { recursive: true, force: true })
        return
    } catch {
        // Below.
    }
    const writable = (at) => {
        const stat = fs.lstatSync(at)
        if (stat.isSymbolicLink()) return
        fs.chmodSync(at, stat.isDirectory() ? 0o700 : 0o600)
        if (stat.isDirectory()) for (const entry of fs.readdirSync(at)) writable(path.join(at, entry))
    }
    writable(dir)
    fs.rmSync(dir, { recursive: true, force: true })
}

/**
 * Clones `url` next to `copy` and puts the clone in its place; the old copy is deleted only after that. Throws with
 * the reason, and `copy` is then as it was. Returns a note about what could not be deleted, or null.
 */
function replaceCopy(copy, url, branch, auth) {
    const aside = fs.mkdtempSync(`${copy}.swap-`)
    const [fresh, old] = [path.join(aside, "new"), path.join(aside, "old")]
    try {
        const clone = git([...auth, "clone", "-q", "--depth", "1", "--branch", branch, "--", url, fresh])
        if (clone.status !== 0) throw new Error(`cloning ${url} (${branch}) failed: ${(clone.stderr || "").trim() || (clone.error ? clone.error.message : `exit ${clone.status}`)}`)
        fs.renameSync(copy, old)
        try {
            fs.renameSync(fresh, copy)
        } catch (error) {
            fs.renameSync(old, copy)
            throw error
        }
    } catch (error) {
        if (!fs.existsSync(copy)) throw new Error(`${error.message}; the previous copy is in ${old}`, { cause: error })
        try {
            removeTree(aside)
        } catch {
            // An unfinished clone stays: the reason above is what matters.
        }
        throw error
    }
    try {
        removeTree(aside)
        return null
    } catch (error) {
        return `the previous copy is left in ${aside}: ${error.message}`
    }
}

/**
 * Makes sure the copy holds the project's own repository.
 *   name, copy, branch, named  the project and its copy, as copyOf gives them;
 *   auth                       git arguments with the token of the profile's account;
 *   repos                      the entries of the gate registry;
 *   profileBin                 bin/profile, asked about every project when the copy is to be replaced;
 *   withLock(work)             runs `work` under the lock of the index update, or throws.
 * Returns null (the copy is the project's, or its origin cannot be told), { replaced: <text> } or { error: <text> }.
 * The texts are one line, without the user or token of a URL.
 */
function ownCopy({ name, copy, branch, named, auth, repos, profileBin, withLock }) {
    const registered = repos.filter((each) => each && each.profile && each.match)
    const matches = registered.filter((each) => each.profile === name).map((each) => each.match)
    const found = foreignCopy(copy, matches)
    if (!found) return null
    const text = (s) => withoutUser(s).split(/\s*\r?\n\s*/).join(" ")
    const what = `${copy} is a copy of ${found.theirs}, and the repository of ${name} is ${found.ours}`
    if (named) return { error: text(`${what}: qmd.mirror.path names this folder, so it is left as it is; name another folder there, or take the key out of the profile`) }
    const profiles = []
    for (const each of registered) {
        if (profiles.some((one) => one.name === each.profile)) continue
        try {
            profiles.push({ name: each.profile, profile: JSON.parse(q.runScript(profileBin, ["-C", each.match, "--json"]).stdout) })
        } catch {
            // A broken profile names no copy and no collection.
        }
    }
    const readers = otherReaders(name, copy, profiles)
    if (readers.length > 0) return { error: text(`${what}; ${readers.join(" and ")} read${readers.length > 1 ? "" : "s"} the folder too, so it is left as it is; name another folder for ${name} in qmd.mirror.path of its profile`) }
    try {
        // qmd runs an `update:` line in the folder of its collection, which lies in the copy.
        let here = null
        try {
            here = process.cwd()
        } catch {
            // The folder is gone.
        }
        if (here !== null && within(here, copy)) {
            // shortcut: Windows renames no folder a process works in, redo when qmd runs `update:` lines in another folder.
            if (q.WINDOWS) return { error: text(`${what}; Windows does not let go of the folder during qmd update: run qmd-collections ${name}`) }
            process.chdir(path.dirname(copy))
        }
        return withLock(() => {
            if (!foreignCopy(copy, matches)) return null // another run was first
            const left = replaceCopy(copy, found.ours, branch, auth)
            return { replaced: text(`${copy} was a copy of ${found.theirs}: ${found.ours} is cloned in its place${left ? `; ${left}` : ""}`) }
        })
    } catch (error) {
        return { error: text(`${what}; the copy is not replaced: ${error.message}`) }
    }
}

module.exports = { copyOf, otherReaders, ownCopy, realOf, sameRepository, withoutUser }
