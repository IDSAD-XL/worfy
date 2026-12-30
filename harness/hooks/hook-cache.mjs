// The answers the hooks would otherwise start a process for on every call, kept between calls:
//   - the work tree a folder is in and its branch (`git rev-parse --show-toplevel --abbrev-ref HEAD`), for guard.mjs;
//   - the profile of a folder (`bin/profile -C <folder> --json`, its exit code and output), for guard.mjs and
//     stage-lines.mjs.
// One `bin/profile` is a node with two git calls and the gate resolver, another node, under it: 100–250 ms of CPU, and
// the guard asked it on every write of a Subagent.
//
// An entry holds the answer and the files it was computed from, each with the hash of its content ("missing" when it
// does not exist, "dir" for a folder). It is used only while every one of those files still hashes the same; any change
// is a miss, and the hook asks the process as before. The files are:
//   - git: the `.git` entry of each folder from the asked one up to the first that has one (a `.git` that appears in a
//     folder below it is a change), the `gitdir:` file of a linked worktree, HEAD (the branch), the `commondir` file,
//     the config of the git folder and of the common one, and the head-name files of a rebase in progress;
//   - the profile: the git files of its folder, as above, the gate registry (CLAUDE_GATE_CONFIG, else the registry of
//     the Harness home and the old ~/.claude/gate/config.json, both), user.json of the Harness home, the profile.json
//     candidates of the profile's name — or, for a folder of no project (exit 3), of every name the registry has — and
//     the bin/profile script itself.
// The content, not the modification time: an edit within the same tick of the clock with the same size is still a
// change. The key is the folder, the program and the environment variables these answers depend on.
//
// The folder is taken with its symbolic links resolved, for the key and for the git files.
//
// Not cached, so asked every time: an answer that failed or ran out of time; a folder where git found nothing although
// a `.git` is there (git refused it: a safe.directory rule may be added later); any answer of bin/profile given while
// git did not answer for a folder with a `.git` above it — bin/profile then resolves the folder by its own path and
// says so on stderr (GIT_UNANSWERED) — and any answer whose stderr the hook did not read; a folder that cannot be
// resolved; a folder whose git the hook cannot read
// alone — any of GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, GIT_CEILING_DIRECTORIES or GIT_DISCOVERY_ACROSS_FILESYSTEM
// set, a `.git` file that names no folder; a relative EVAL_HARNESS_HOME (it is resolved with git).
// CLAUDE_HOOK_CACHE=off turns the cache off (the tests compare the decisions with and without it).
//
// The entries live in <gate state>/hook-cache/ (gate-paths.mjs: CLAUDE_GATE_STATE, else <Harness home>/gate/state),
// one file per key, written through a file next to it; at most once an hour a write removes the entries no hook has
// written for a day. A broken entry is a miss. Nothing is written into a repository.
// Tests: harness/hooks/tests/guard-cache.test.sh, the cost harness/hooks/tests/hook-cost.test.sh.

import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { harnessHome } from "./eval-env.cjs"
import { renameBusy } from "../lib/rename-busy.cjs"
import { gateStateDir } from "./gate-paths.mjs"

const HOUR_MS = 60 * 60 * 1000
const KEEP_MS = 24 * HOUR_MS
const SWEPT = ".swept"
// git reads its folder from these instead of from the folders above the asked one.
const GIT_VARS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM"]
// What else the answers depend on: where the Harness home, the registry and the profiles are, and the home folder;
// and every GIT_CONFIG* variable (configVars): git reads them as config, and the shell tests set some on every run.
const KEY_VARS = ["HOME", "USERPROFILE", "HARNESS_HOME", "EVAL_HARNESS_HOME", "EVAL_GIT", "CLAUDE_GATE_CONFIG", "CLAUDE_PROFILES_DIR", "CLAUDE_GATE_RESOLVE"]

// The GIT_CONFIG* variables of `env`, by name: GIT_CONFIG_COUNT with its KEY_<n> and VALUE_<n>, GIT_CONFIG_GLOBAL,
// GIT_CONFIG_NOSYSTEM and the rest. Like ~/.gitconfig, the content of a file they name is not a dependency: the one
// setting there that changes these answers in practice, safe.directory, only lets git accept a folder it refused, and
// a refusal is never kept.
const configVars = (env) => Object.keys(env).filter((v) => v.startsWith("GIT_CONFIG")).sort()

const sha1 = (text) => crypto.createHash("sha1").update(text).digest("hex")

/** Whether the cache is on for `env`. */
export function cacheOn(env = process.env) {
    if (env.CLAUDE_HOOK_CACHE === "off") return false
    if (GIT_VARS.some((v) => env[v] !== undefined)) return false
    const evalHome = env.EVAL_HARNESS_HOME
    return !(evalHome && !env.HARNESS_HOME && !path.isAbsolute(evalHome))
}

/** The signature of a file: the hash of its content, "dir" for a folder, "missing" when there is nothing there. */
export function signature(file) {
    let st
    try {
        st = fs.statSync(file)
    } catch {
        return "missing"
    }
    if (st.isDirectory()) return "dir"
    try {
        return sha1(fs.readFileSync(file))
    } catch {
        return "unreadable"
    }
}

const readText = (file) => {
    try {
        return fs.readFileSync(file, "utf8")
    } catch {
        return null
    }
}

/**
 * The git files the answer for `dir` depends on (see the header), as [file, signature] pairs, and whether git has a
 * folder there at all: {deps, found}. null when the hook cannot tell them alone: a `.git` file that names no folder.
 */
export function gitDeps(dir) {
    const deps = []
    const add = (file) => {
        const sig = signature(file)
        deps.push([file, sig])
        return sig
    }
    let at = path.resolve(dir)
    for (;;) {
        const dotGit = path.join(at, ".git")
        const sig = add(dotGit)
        if (sig !== "missing") {
            let gitDir = dotGit
            if (sig !== "dir") {
                const m = /^gitdir:\s*(.+?)\s*$/m.exec(readText(dotGit) || "")
                if (!m) return null
                gitDir = path.resolve(at, m[1])
            }
            add(path.join(gitDir, "HEAD"))
            add(path.join(gitDir, "config"))
            add(path.join(gitDir, "config.worktree"))
            add(path.join(gitDir, "rebase-merge", "head-name"))
            add(path.join(gitDir, "rebase-apply", "head-name"))
            const common = readText(path.join(gitDir, "commondir"))
            add(path.join(gitDir, "commondir"))
            if (common !== null && common.trim()) add(path.join(path.resolve(gitDir, common.trim()), "config"))
            return { deps, found: true }
        }
        const up = path.dirname(at)
        if (up === at) return { deps, found: false }
        at = up
    }
}

/** The gate registry files bin/profile may read for `at`: the one CLAUDE_GATE_CONFIG names, else both places. */
function registryFiles(env, at) {
    if (env.CLAUDE_GATE_CONFIG) return [env.CLAUDE_GATE_CONFIG]
    return [path.join(harnessHome(at, env), "gate", "config.json"), path.join(os.homedir(), ".claude", "gate", "config.json")]
}

/** The profile.json files bin/profile looks at for the profile `name`, in its order. */
function profileFiles(env, at, name) {
    const dirs = env.CLAUDE_PROFILES_DIR ? [env.CLAUDE_PROFILES_DIR] : [path.join(harnessHome(at, env), "projects"), path.join(os.homedir(), ".claude", "profiles")]
    return dirs.map((d) => path.join(d, name, "profile.json"))
}

/** The profile names the registry files hold: bin/profile takes the name of a folder's profile from the registry. */
function registryNames(files) {
    const names = new Set()
    for (const file of files) {
        try {
            for (const r of JSON.parse(fs.readFileSync(file, "utf8")).repos || []) if (typeof r?.profile === "string" && r.profile) names.add(r.profile)
        } catch {}
    }
    return [...names].sort()
}

/**
 * The files the answer of `bin/profile -C <at> --json` depends on, as [file, signature] pairs (see the header): the
 * profile files of every name the registry holds, so the list does not depend on the answer and is taken before and
 * after it. null when the folder's git is one the hook cannot read alone.
 */
export function profileDeps(profileBin, at, env = process.env) {
    const git = gitDeps(at)
    if (!git) return null
    const registries = registryFiles(env, at)
    const files = [profileBin, ...registries, path.join(harnessHome(at, env), "user.json"), ...registryNames(registries).flatMap((n) => profileFiles(env, at, n))]
    return [...git.deps, ...files.map((f) => [f, signature(f)])]
}

/** Whether two lists of [file, signature] pairs are the same: nothing changed while a process answered. */
export const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b)

/**
 * The folder `at` with its symbolic links resolved (the native spelling, as bin/profile resolves it), or null when it
 * cannot be resolved: then nothing is kept for it. The key and the git files are taken from this path, so a folder
 * spelled through a link is the folder it points to, and a link pointed elsewhere is another key.
 */
function realOf(at) {
    try {
        return fs.realpathSync.native(at)
    } catch {
        return null
    }
}

/**
 * The answer of `bin/profile -C <at> --json` ({status, stdout, stderr}): the kept one, else `ask()`'s, kept when
 * keepable() says so and the files did not change while it ran. `ask` returns {status, stdout, stderr} or null.
 */
export function cachedProfile(profileBin, at, ask, env = process.env, cwd) {
    const real = realOf(at)
    const key = [profileBin, real ?? at]
    const kept = real ? lookup("profile", key, env, cwd) : undefined
    if (kept !== undefined) return kept
    const before = real && cacheOn(env) ? profileDeps(profileBin, real, env) : null
    const answer = ask()
    keepProfile(answer, key, before, profileBin, real, env, cwd)
    return answer
}

/** The same for a hook that asks bin/profile asynchronously: `ask` returns a promise of that object or null. */
export async function cachedProfileAsync(profileBin, at, ask, env = process.env, cwd) {
    const real = realOf(at)
    const key = [profileBin, real ?? at]
    const kept = real ? lookup("profile", key, env, cwd) : undefined
    if (kept !== undefined) return kept
    const before = real && cacheOn(env) ? profileDeps(profileBin, real, env) : null
    const answer = await ask()
    keepProfile(answer, key, before, profileBin, real, env, cwd)
    return answer
}

function keepProfile(answer, key, before, profileBin, real, env, cwd) {
    if (!answer || !before || !keepable(answer)) return
    const after = profileDeps(profileBin, real, env)
    if (sameDeps(before, after)) store("profile", key, before, { status: answer.status, stdout: answer.stdout, stderr: "" }, env, cwd)
}

/**
 * The line bin/profile writes on stderr when git did not answer although a `.git` is above the folder: it then resolves
 * the folder by its own path, and with git healthy the same folder may belong to another project.
 */
export const GIT_UNANSWERED = "profile: git did not answer for "

// An answer is kept only when git answered inside bin/profile — its stderr was read and holds no GIT_UNANSWERED line —
// and it is exit 3 (no project) or exit 0 with JSON. Any other answer, or one given while git refused a folder with a
// `.git` (another owner without safe.directory, a broken git config, no git on PATH), is asked again on the next call:
// kept, it would decide later calls with git healthy, where a worktree outside the registry's folder looked like no
// project or like the workspace it lies in.
function keepable(answer) {
    if (typeof answer.stderr !== "string" || answer.stderr.includes(GIT_UNANSWERED)) return false
    if (answer.status === 3) return true
    if (answer.status !== 0) return false
    try {
        JSON.parse(answer.stdout)
        return true
    } catch {
        return false
    }
}

/**
 * The work tree `dir` is in: the kept answer, else `ask()`'s ({tree} — {top, branch} or null — or null when git did not
 * answer), kept when git answered and the files did not change while it ran. A null tree is kept only where no `.git`
 * is found above `dir`: where there is one, git refused it, and it may not refuse the next time.
 */
export function cachedTree(dir, ask, env = process.env, cwd) {
    const real = realOf(dir)
    const key = [real ?? dir]
    const kept = real ? lookup("tree", key, env, cwd) : undefined
    if (kept !== undefined) return kept
    const before = real && cacheOn(env) ? gitDeps(real) : null
    const answer = ask()
    if (answer && before && (answer.tree !== null || !before.found)) {
        const after = gitDeps(real)
        if (after && sameDeps(before.deps, after.deps)) store("tree", key, before.deps, answer.tree, env, cwd)
    }
    return answer ? answer.tree : null
}

/** The folder of the entries for a hook running in `cwd`. */
export function cacheDir(env = process.env, cwd) {
    return path.join(gateStateDir(env, cwd), "hook-cache")
}

function entryFile(kind, key, env, cwd) {
    const vars = [...KEY_VARS, ...configVars(env)].map((v) => `${v}=${env[v] ?? ""}`).join("\u0000")
    return path.join(cacheDir(env, cwd), `${kind}-${sha1(`${kind}\u0000${key.join("\u0000")}\u0000${vars}`).slice(0, 24)}.json`)
}

/**
 * The kept answer of `kind` for `key` (an array of strings), or undefined: none, a broken entry, another key in it, or a
 * file it depends on that changed.
 */
export function lookup(kind, key, env = process.env, cwd) {
    if (!cacheOn(env)) return undefined
    let entry
    try {
        entry = JSON.parse(fs.readFileSync(entryFile(kind, key, env, cwd), "utf8"))
    } catch {
        return undefined
    }
    if (!entry || JSON.stringify(entry.key) !== JSON.stringify(key) || !Array.isArray(entry.deps) || !("value" in entry)) return undefined
    for (const dep of entry.deps) if (!Array.isArray(dep) || signature(dep[0]) !== dep[1]) return undefined
    return entry.value
}

/** Keeps `value` for `key` with the files it depends on, [file, signature] pairs taken before or with the answer. */
export function store(kind, key, deps, value, env = process.env, cwd) {
    if (!cacheOn(env) || !deps) return
    const file = entryFile(kind, key, env, cwd)
    const tmp = `${file}.${process.pid}.tmp`
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(tmp, JSON.stringify({ key, deps, value }))
        renameBusy(tmp, file)
    } catch {
        try {
            fs.unlinkSync(tmp)
        } catch {}
        return
    }
    sweep(path.dirname(file))
}

/** At most once an hour (by the time of the .swept file): removes the entries not written for a day. */
function sweep(dir) {
    const now = Date.now()
    const marker = path.join(dir, SWEPT)
    try {
        if (now - fs.statSync(marker).mtimeMs < HOUR_MS) return
    } catch {}
    try {
        fs.writeFileSync(marker, "")
        for (const name of fs.readdirSync(dir)) {
            if (name === SWEPT) continue
            const file = path.join(dir, name)
            try {
                if (now - fs.statSync(file).mtimeMs > KEEP_MS) fs.unlinkSync(file)
            } catch {}
        }
    } catch {}
}
