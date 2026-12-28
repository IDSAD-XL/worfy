// Where the gate keeps its files and how it names a worktree and a repository. gate.mjs and
// gate-resolve.mjs take these from here, and so does the Stop hook once it is a Node script:
// the tag and the registry path must be the same in all of them, or
// one would not find the markers the other left.
//
// Everything here goes through Node (os.homedir, path, crypto) and git, with no shell utility:
// the same code runs on macOS, Linux and Windows.

import { spawnSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { git, harnessHome as harnessHomeOf } from "./eval-env.cjs"

// The Harness state on this machine: the gate registry and markers. HARNESS_HOME,
// else EVAL_HARNESS_HOME of an eval run (see eval-env.cjs; a relative one is taken from the git
// common directory of `cwd`), else ~/.claude/worfy-harness. The home folder comes from
// os.homedir(): on Windows that is USERPROFILE, and HOME may be unset there.
export function harnessHome(env = process.env, cwd) {
    return harnessHomeOf(cwd, env)
}

// The gate registry: CLAUDE_GATE_CONFIG, else $HARNESS_HOME/gate/config.json. Transition: with no
// registry there but one in the old place, ~/.claude/gate/config.json, read the old one. Only
// read it — the state is always written under HARNESS_HOME.
export function gateConfigFile(env = process.env, cwd) {
    if (env.CLAUDE_GATE_CONFIG) return env.CLAUDE_GATE_CONFIG
    const current = path.join(harnessHome(env, cwd), "gate", "config.json")
    const legacy = path.join(os.homedir(), ".claude", "gate", "config.json")
    return !fs.existsSync(current) && fs.existsSync(legacy) ? legacy : current
}

// Whether this machine has no gate registry at all for `cwd`: no CLAUDE_GATE_CONFIG and nothing at the path
// gateConfigFile gives ($HARNESS_HOME/gate/config.json, else the old ~/.claude/gate/config.json). The Harness is
// not set up here (a fresh container of an eval run): bin/profile exits 1 there ("registry … cannot be read:
// ENOENT"), which means no folder is in a project, not a profile that cannot be read. Only ENOENT of lstat counts
// as missing: a dangling link where the registry goes, a gate/ folder that cannot be searched, and a registry
// CLAUDE_GATE_CONFIG names that is gone are a registry that cannot be read. hooks/guard.mjs (section 6) and
// hooks/inject-rules.mjs (the part orchestrator) read the same answer from here.
export function noGateRegistry(env = process.env, cwd) {
    if (env.CLAUDE_GATE_CONFIG) return false
    try {
        fs.lstatSync(gateConfigFile(env, cwd))
        return false
    } catch (e) {
        return e?.code === "ENOENT"
    }
}

// The folder of the markers, the verdict files and the cache; CLAUDE_GATE_STATE is for tests.
export function gateStateDir(env = process.env, cwd) {
    return env.CLAUDE_GATE_STATE || path.join(harnessHome(env, cwd), "gate", "state")
}

// The error of a child process that a signal ended, `what` naming it ("git rev-parse HEAD"). Such
// a child gave no answer, and its empty output must not be read as one. gate.mjs ends the run on
// it (see its catch, below main).
export function endedBySignal(what, signal) {
    return Object.assign(new Error(`${what} was ended by the signal ${signal}`), { childSignal: signal })
}

// One line of git output without its line break, or null when git failed or is not installed.
// Throws when a signal ended git.
function gitLine(cwd, args) {
    const run = spawnSync(git, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true })
    if (run.signal) throw endedBySignal(`git ${args.join(" ")}`, run.signal)
    return run.status === 0 ? run.stdout.replace(/\n+$/, "") : null
}

// The root of the worktree `cwd` is in, exactly as `git rev-parse --show-toplevel` prints it, or
// null outside git. On Windows git prints C:/…: a capital drive letter and `/`. The string
// is kept as it is, because the tag below is a hash of it. Without `cwd` git runs in the current
// folder of the process; the folder is not asked for here, because process.cwd() throws when it
// was deleted, and a deleted folder is simply not a git folder.
export function worktreeRoot(cwd) {
    return gitLine(cwd, ["rev-parse", "--show-toplevel"]) || null
}

// The tag of a worktree in the names of markers and verdict files: the first 8 hex digits of the
// SHA-1 of its root as worktreeRoot gives it. The worfy app counts the same tag
// after it brings its own path to the spelling of git.
export function worktreeTag(worktree) {
    return crypto.createHash("sha1").update(worktree).digest("hex").slice(0, 8)
}

// What a red marker says: «<time> <profile> <head>», the run that left it. Only the time (`{at}`) for any other text: a
// marker of an older gate, or of a run in a repository with no commit. null when there is no marker.
export function readRedMarker(file) {
    let text
    try {
        text = fs.readFileSync(file, "utf8").trim()
    } catch {
        return null
    }
    const [, at, profile, head] = /^(\S+) (\S+) ([0-9a-f]{40,64})$/.exec(text) ?? []
    return head ? { at, profile, head } : { at: text }
}

// Whether a red marker is of a `full` on the commit `head`. Only another `full` clears such a red, or a green run on
// another commit: `fast` does not run what `full` failed on.
export const isRedFull = (marker, head) => marker?.profile === "full" && marker.head === head

// The SHA of HEAD, or null.
export const headOf = (worktree) => gitLine(worktree, ["rev-parse", "-q", "--verify", "HEAD"]) || null

// The name of the start marker of a worktree's gate run, next to its verdict file: gate.mjs writes
// {run, at} there as a run starts, and bin/verify compares it with the verdict file.
export const startedFileName = (tag) => `started-${tag}.json`

// The whole output of a git command in the worktree, or null when git failed or wrote more than the
// limit. Throws when a signal ended git.
const TREE_OUTPUT_MAX = 1024 ** 3
function treeOutput(worktree, args, encoding) {
    const run = spawnSync(git, ["-C", worktree, ...args], { encoding, stdio: ["ignore", "pipe", "ignore"], maxBuffer: TREE_OUTPUT_MAX, windowsHide: true })
    if (run.error?.code === "ENOBUFS") return null
    if (run.signal) throw endedBySignal(`git ${args.join(" ")}`, run.signal)
    return run.status === 0 ? run.stdout : null
}

// The fingerprint of what the worktree holds now: HEAD, every uncommitted change to a tracked file
// (staged or not, a deletion too) and every untracked file git does not ignore, with its content.
// Binary changes go in whole (--binary), not as "Binary files differ", and no external diff or text
// conversion of the user's git config takes part. A SHA-1 in hex, or null when there is
// nothing to fingerprint: no commit yet, a git that failed or wrote more than the limit, or an
// untracked entry that is neither a symbolic link nor readable as a file — a nested git repository
// git lists as `dir/`, a file without read permission. Such an entry's content would go in by its name
// only, and an edit inside it would leave the fingerprint as it was. An untracked symbolic link goes in
// by its target, as git records a link, and is never followed. The gate writes the fingerprint into the
// verdict file as `tree`, bin/verify counts it again; null never matches, so such a worktree never
// has a current verdict.
// With `paths` (git pathspecs from the root) it is the key of the cache of green runs (gate.mjs): only
// what lies under these paths, and the paths themselves. Two things differ there. An untracked entry
// that cannot be read as a file is left out instead of ending the count: a nested repository would keep
// its package out of the cache for good. And an untracked symbolic link counts by the content of the
// file it leads to, which the scripts read.
// Throws when a signal ended git, as gitLine does: gate.mjs ends the run on it.
// The worfy app counts the same fingerprint with a git it does not wait for; a contract test of the app
// holds the two together. --no-renames: with `diff.renames=copies` in the user's config the patch would
// depend on which unchanged files git takes for touched, not on the content alone.
export function treeFingerprint(worktree, paths = null) {
    const under = paths ?? []
    const out = (args, encoding) => treeOutput(worktree, args, encoding)
    const head = out(["rev-parse", "--verify", "--quiet", "HEAD"], "utf8")?.trim()
    if (!head) return null
    const diff = out(["diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "HEAD", "--", ...under], "buffer")
    const others = out(["ls-files", "--others", "--exclude-standard", "-z", "--", ...under], "utf8")
    if (diff === null || others === null) return null
    const hash = crypto.createHash("sha1")
    hash.update(`${head}\n`)
    if (paths) hash.update(`scope: ${paths.join(" ")}\n`)
    hash.update(diff)
    for (const file of others.split("\0")) {
        if (!file) continue
        const where = path.join(worktree, file)
        let content
        try {
            if (!paths && fs.lstatSync(where).isSymbolicLink()) {
                // A link is its target, as git records it: never followed, so a broken one is fine.
                content = fs.readlinkSync(where, { encoding: "buffer" })
                hash.update(`\0${file}\0link\0${content.length}\0`)
            } else {
                content = fs.readFileSync(where)
                hash.update(`\0${file}\0file\0${content.length}\0`)
            }
        } catch {
            if (paths) continue
            return null
        }
        hash.update(content)
    }
    return hash.digest("hex")
}

// When a file was last written or changed: its size, the time of the last write (mtime) and of the last
// change of the file itself (ctime). A program can set the first time back (`cp -p`, `mv` of a backup
// over the file), not the second. Empty for one that is gone, and for a
// folder (a submodule, a nested repository), whose time says nothing of the files in it.
function writeStamp(file) {
    try {
        const info = fs.lstatSync(file, { bigint: true })
        return info.isDirectory() ? "" : `${info.size} ${info.mtimeNs} ${info.ctimeNs}`
    } catch {
        return ""
    }
}

// The write stamps of every tracked file and every untracked one git does not ignore, by path; null
// when git does not answer. A file edited and put back as it was has the content of before, so two
// fingerprints do not tell, but another time: firstWritten finds it. Throws when a signal ended git.
export function writeStamps(worktree) {
    const files = treeOutput(worktree, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], "utf8")
    return files === null ? null : new Map(files.split("\0").filter(Boolean).map((file) => [file, writeStamp(path.join(worktree, file))]))
}

// The first of these files written or removed since its stamp was taken, or null.
export function firstWritten(worktree, stamps) {
    for (const [file, stamp] of stamps) if (writeStamp(path.join(worktree, file)) !== stamp) return file
    return null
}

// The path the registry knows a repository by: the folder that holds its common git directory.
// It is the same for every worktree of the repository, wherever the worktree lives. null when
// git does not answer. git is asked from the worktree root: from a subfolder it prints the
// common directory relative to that subfolder (`../.git`).
export function repositoryRoot(worktree) {
    const common = gitLine(worktree, ["rev-parse", "--git-common-dir"])
    if (!common) return null
    const dir = path.dirname(path.resolve(worktree, common))
    try {
        if (fs.statSync(dir).isDirectory()) return dir
    } catch {}
    return worktree
}

// Whether `worktree` is a linked worktree of its repository (`git worktree add`), not its main
// checkout: a linked worktree has a git directory of its own, <common>/worktrees/<name>, while the
// main checkout's git directory is the common one. null when git does not answer. Both paths come
// from one git call with --path-format=absolute, so they share one spelling on every system (C:/…
// on Windows) and are compared as strings, from any subfolder.
export function isLinkedWorktree(worktree) {
    const lines = gitLine(worktree, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"])
    const [own, common] = (lines ?? "").split("\n").map((line) => line.replace(/\r$/, ""))
    if (!own || !common) return null
    return own !== common
}

// True when `target` is `base` or lies under it. On Windows both `\` and `/` separate folders
// and letter case does not tell two names apart (NTFS keeps the case and ignores it), so
// C:\Work\repo and c:/work/repo/src match. Elsewhere `\` is an ordinary character of a
// name and the comparison is exact. `platform` is a parameter so that the Windows rule can be
// checked on any system. A base that already ends with a separator — the root of a disk, C:\ or /,
// or a `match` written with one — does not get a second one: the folders under it lie under it.
// Such a base is also the folder written without that separator, except a root: `C:` and an
// empty path are not the roots `C:/` and `/`.
export function isSameOrInside(target, base, platform = process.platform) {
    const fold = (p) => (platform === "win32" ? p.replaceAll("\\", "/").toLowerCase() : p)
    const t = fold(target)
    const b = fold(base)
    const root = b === "/" || (platform === "win32" && /^[a-z]:\/$/.test(b))
    const bare = b.endsWith("/") && !root ? b.slice(0, -1) : b
    return t === b || t === bare || t.startsWith(b.endsWith("/") ? b : b + "/")
}
