// The move of a project's workflow files between Full mode and Silent mode (profiles/README.md, "Full mode
// and Silent mode"): `bin/profile-set --move <full|silent>` plans it, checks it and runs it here, and writes
// `mode` and `workflow.folder` itself only once the files have moved.
//
// The workflow files are the paths the profile names relative to the Workflow folder: the tickets root
// (tickets.root, `.scratch` without it; the epic specs and evidence live in it) and the folders of
// tickets.path and tickets.spec before their first placeholder, the state file (docs.handoff.path), the ADR
// folder (docs.adr_dir, numbering.adr.dir), the glossary (docs.context.path) and the lessons (`lessons:
// "repo:<path>"`). An absolute or `~/` path is outside both folders and stays where it is. Full mode keeps
// them in the project's repository, Silent mode in the Workflow folder, a git repository outside it
// (`<profile folder>/workflow` by default, made with `git init` when absent). The Product Session folder moves
// too, from one fixed path to another: `docs/product` in the repository, `product` in the Workflow folder
// (src/shared/product/paths.ts); it stays where it is when another workflow path holds it or lies inside it.
//
//   planMove({ profile, resolved, to, folder, profileDir, gh }) → { problems, plan }
//     Reads; writes nothing but the list a long command of a refusal takes its files from (commandFor).
//     problems: the reasons the move is refused (empty — it may go ahead): already in that mode; Full mode for a
//     project of several repositories; a Workflow folder inside the repository (by its real path: a link on the
//     way counts) or, when the move would create it, inside any git work tree; a folder that is not a git repository of its own or has no branch checked out; uncommitted or
//     untracked files in the repository or the Workflow folder; files under the workflow paths that git ignores
//     on the side they would leave (only tracked files move: these would stay behind unseen; the refusal names
//     them); a workflow path with files there of which git lists none under that name, or some under a name that
//     differs only in case; on the way to Silent mode, a repository behind the main branch the window shows in Full
//     mode (behindMain): the older versions would move and the newer ones stay in that branch's history, unseen; a
//     file of the move already at its new place; an open PR of a ticket's branch (gh unable to tell is a
//     refusal too; gh is asked under the GH_TOKEN of the profile's github.account, `gh auth token -u <account>`,
//     and under the caller's own without one). `resolved` is `bin/profile --json`'s `_resolved`. plan.ignored: the files the receiving side's .gitignore ignores; the
//     move adds them all the same (`git add -f`), so nothing is left out of its commit. The files a system leaves in
//     folders it shows (SYSTEM_FILES) are nobody's work: untracked or ignored, they stop no move, take no place and
//     stay where they are; a tracked one moves like any file, and never over another.
//   runMove(plan, { failAt, killAt, alive }) → state
//     Goes on only while the side the files leave is at the commit the plan was made at (plan.fromHead). Writes the
//     marker of the move (markerPath: the plan, next to profile.json), then copies the tracked files of each path to the
//     other side, commits them there, removes them on this side with `git rm` and commits that. Every git gets the files
//     by name, never their folders, and commits them alone (`--only`): what somebody else writes, stages or commits
//     meanwhile is not the move's. A commit, an edit or a new file in the workflow paths of this side meanwhile is a
//     failure. Each commit's message names where the files went or came from. A failure puts both sides back
//     (undoMove) and throws, with `undoProblems` on the error when something could not be put back. A git that was
//     cut off (cutOff: a signal, which the quit of the app sends to the whole process group) is not undone here: what
//     it did is not known and this process may be ended next. The marker stays, the error has `interrupted`, and the
//     next move starts with recoverMove. A file git could not delete on this side is a failure too: git rm says
//     nothing of it. `failAt` (tests only): copy | to-commit | from-commit — fail as that step starts; `killAt` —
//     end the process there, as a kill would. `alive` is called before each step and every 200 copied files
//     (profile-set touches its lock with it).
//   undoMove(state) → { problems, notes, interrupted, said }
//     Puts both sides back as they were before runMove, by what git and the disk say now and not by the steps
//     runMove remembers: a git that failed may have done all of its work, a part or none. `said` ends the message of
//     the failure: "the move was rolled back" only once both sides were looked at again and are whole. profile-set
//     calls it when the profile cannot be written after the files moved, and removes the marker itself after a
//     written profile. What putBack does, for undoMove and recoverMove alike:
//       - it looks at both sides first; with a problem on one, neither is touched and the marker stays. A problem is
//         only what stands in the way, and its text says how to take it out of the way: a copy a person changed, a thing
//         at the place of a deleted file, another branch checked out. Any other change or commit since is left alone;
//       - a marker that says git rm was not reached (`removing`, false until runMove is about to start it): nothing was
//         taken from the side the files leave, so it is not touched, and what a person renamed or deleted there stays so;
//       - the side the files left first: the move's commit taken back (only while it is the last one and the branch is
//         still at it), the index entries given back by name, and the files that are not on the disk written again.
//         A file that stands there is never written over (`git checkout-index` without -f);
//       - then the side they came to: its commit, the index entries of the copies, and the copies, one by one by
//         name, each only while the file it was copied from stands on the other side with the same content. A folder
//         goes only once it is empty; the git repository the move made goes with the last copy, unless a commit or a
//         file of somebody else is in it;
//       - a person's commit is never taken back. When it lies above the move's commit, or took what the move had staged
//         with it, the files come back (the copies go) as a change that is not committed yet, and `notes` has the
//         commit to make. A command named here or by a refusal works on files by name (commandFor), and git checkout only
//         on those that do not stand on the disk: it writes over what does;
//       - each step may be cut off in its turn: the next move goes on from there.
//   recoverMove(profileDir, profile) → null | { finished } | { rolledBack, came, … as undoMove }
//     A marker left by a move that was cut off (the app's quit, a timeout, a power cut): when the profile
//     already has the new mode the move had finished and the marker goes; otherwise both sides are put back,
//     and `came` says whether files came back or none is missing (nor is one after a rollback that was cut off itself).
//     A marker that cannot be read throws an error that says to check both sides and delete it by hand.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { spawnSync } = require("node:child_process")
const { git: GIT } = require("../hooks/eval-env.cjs")
const { renameBusy } = require("./rename-busy.cjs")

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v)
const at = (object, dotted) => dotted.split(".").reduce((v, k) => (isObject(v) && Object.hasOwn(v, k) ? v[k] : undefined), object)
// The variables of a surrounding hook or `git -c` that would point git at another repository (the list
// `git rev-parse --local-env-vars` prints) are dropped; the rest stay. Dropping every GIT_* also dropped
// GIT_CONFIG_NOSYSTEM and GIT_CONFIG_GLOBAL: git then read another config than the caller's, and on Windows,
// whose system config has core.autocrlf=true, a rollback wrote CRLF files the caller's git saw as changed.
const LOCAL_REPO_ENV = new Set([
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_OBJECT_DIRECTORY",
    "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE", "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS",
    "GIT_REPLACE_REF_BASE", "GIT_PREFIX", "GIT_INTERNAL_SUPER_PREFIX", "GIT_SHALLOW_FILE", "GIT_COMMON_DIR",
])
const gitEnv = () =>
    Object.fromEntries(Object.entries(process.env).filter(([key]) => !LOCAL_REPO_ENV.has(key) && !/^GIT_CONFIG_(?:KEY|VALUE)_\d+$/.test(key)))
const git = (cwd, args) => spawnSync(GIT, ["-C", cwd, ...args], { encoding: "utf8", windowsHide: true, env: gitEnv(), maxBuffer: 1 << 26 })
/** git with `input` on stdin: lists of thousands of paths go there, not on a command line Windows caps at 32K characters. */
const gitIn = (cwd, args, input) => spawnSync(GIT, ["-C", cwd, ...args], { input, encoding: "utf8", windowsHide: true, env: gitEnv(), maxBuffer: 1 << 26 })
const said = (r) => (r.error ? r.error.message : (r.stderr || r.stdout || (r.signal ? `ended by ${r.signal}` : `exit ${r.status}`)).trim().split("\n")[0])
/** Whether git did not end by itself: a signal or a run node gave up on (no exit code), 128 + the signal from a shell in between. What it did is not known. */
const cutOff = (r) => r.status === null || r.status > 129
const realDir = (p) => {
    try {
        return fs.realpathSync.native(p)
    } catch {
        return path.resolve(p)
    }
}
const inside = (inner, outer) => {
    const rel = path.relative(outer, inner)
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))
}
/** The path with its nearest existing ancestor resolved through links (realpath), the rest joined as given. */
function resolveThroughLinks(p) {
    let existing = path.resolve(p)
    const rest = []
    while (!fs.existsSync(existing) && path.dirname(existing) !== existing) {
        rest.unshift(path.basename(existing))
        existing = path.dirname(existing)
    }
    return path.join(realDir(existing), ...rest)
}
/** The nearest existing folder at or above `p`. */
function nearestExisting(p) {
    let at = path.resolve(p)
    while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at)
    return at
}

/**
 * The Product Session folder on each side, relative to it: the copy of PRODUCT_FULL_DIR and PRODUCT_SILENT_DIR of
 * src/shared/product/paths.ts, which the app reads it by.
 */
const PRODUCT_DIR = { full: "docs/product", silent: "product" }

/**
 * The name a file of the side the files leave has on the side they come to: the same, except under a move whose
 * folder sits at another path there (the Product Session folder). `moves`: { rel, to?, files }.
 */
function targetName(moves, file) {
    for (const m of moves) {
        const to = m.to ?? m.rel
        if (to !== m.rel && (file === m.rel || file.startsWith(`${m.rel}/`))) return to + file.slice(m.rel.length)
    }
    return file
}

/** Where the marker of a move in progress lives: next to profile.json. */
const markerPath = (profileDir) => path.join(profileDir, ".move-in-progress.json")

/** The workflow paths of a profile, relative to the Workflow folder, with "/" between parts; one inside another is left out. */
function workflowPaths(profile) {
    const ticketsRoot = at(profile, "tickets.root")
    const lessons = profile.lessons
    const given = [
        typeof ticketsRoot === "string" && ticketsRoot.trim() ? ticketsRoot : ".scratch",
        at(profile, "docs.handoff.path"),
        at(profile, "docs.adr_dir"),
        at(profile, "numbering.adr.dir"),
        at(profile, "docs.context.path"),
        typeof lessons === "string" && lessons.startsWith("repo:") ? lessons.slice("repo:".length) : undefined,
        // The folders of the ticket and spec templates before their first placeholder or wildcard.
        ...["tickets.path", "tickets.spec"].map((f) => {
            const v = at(profile, f)
            if (typeof v !== "string") return undefined
            const parts = v.trim().replace(/\\/g, "/").split("/")
            const fixed = []
            for (const part of parts.slice(0, -1)) {
                if (/[<*?[]/.test(part)) break
                fixed.push(part)
            }
            return fixed.length > 0 ? fixed.join("/") : undefined
        }),
    ]
    const paths = []
    for (const raw of given) {
        if (typeof raw !== "string") continue
        const p = raw.trim().replace(/\\/g, "/")
        if (p === "" || p === "~" || p.startsWith("~/") || path.posix.isAbsolute(p) || path.win32.isAbsolute(p)) continue
        const norm = path.posix.normalize(p).replace(/\/+$/, "")
        // The root itself or a path above it is no workflow file of its own: nothing to move.
        if (norm === "." || norm === "" || norm === ".." || norm.startsWith("../")) continue
        if (!paths.includes(norm)) paths.push(norm)
    }
    const within = (a, b) => a === b || a.startsWith(`${b}/`)
    return paths.filter((p) => !paths.some((q) => q !== p && within(p, q)))
}

/** Whether `folder` is the top of a git repository of its own (not a folder inside another one). */
function ownRepository(folder) {
    const top = git(folder, ["rev-parse", "--show-toplevel"])
    return top.status === 0 && !top.error && realDir(top.stdout.trim()) === realDir(folder)
}

/** What `git ls-files` lists of `rel` in the repository at `root`, with "/" between parts: the tracked files without `args`. */
function listFiles(root, rel, args = []) {
    const r = git(root, ["ls-files", "-z", ...args, "--", rel])
    return must(r, `git ls-files in ${root}`).split("\0").filter(Boolean)
}

/** The files Finder and Windows Explorer write into the folders they show, by name, whatever its case. */
const SYSTEM_FILES = [".DS_Store", "Thumbs.db", "desktop.ini"]
const isSystemFile = (file) => SYSTEM_FILES.some((name) => name.toLowerCase() === file.slice(file.lastIndexOf("/") + 1).toLowerCase())

/** Whether `p` is a file or a link, or a folder with anything but system files below it (or one that cannot be read). */
function isTaken(p) {
    if (!fs.existsSync(p) && !isLink(p)) return false
    try {
        if (!fs.lstatSync(p).isDirectory()) return true
        return fs.readdirSync(p, { withFileTypes: true }).some((e) => (e.isDirectory() ? isTaken(path.join(p, e.name)) : !isSystemFile(e.name)))
    } catch {
        return true
    }
}

/** What stands at the place of `file` in `root`: the file itself, or a part of its path that is no folder; null — nothing does. */
function atPlaceOf(root, file) {
    const parts = file.split("/")
    for (let i = 1; i <= parts.length; i++) {
        const p = parts.slice(0, i)
        try {
            if (!fs.lstatSync(path.join(root, ...p)).isDirectory() || i === parts.length) return p.join("/")
        } catch {
            return null
        }
    }
    return null
}

/**
 * The refs the main branch of a Full mode project may be, in the order the app looks for them. With worktree.base: the
 * branch of that name, `main` for `origin/main`. Without: `main`, else the branch the remote's HEAD points to, else
 * `master`. They are local with workflow.finish "local-green", where `upstream/main` is also `main` when `upstream` is a
 * remote. Else they are origin's, the only remote the app fetches; its HEAD comes first when the profile names no branch,
 * and stands in for a named one that origin does not have.
 */
function mainRefs(repo, profile) {
    const lines = (args) => git(repo, args).stdout.split("\n").filter(Boolean)
    const base = at(profile, "worktree.base")
    const written = typeof base === "string" ? base.trim() : ""
    // `origin/HEAD` names no branch: it is what is looked for when none is named.
    const named = /(?:^|\/)HEAD$/.test(written) ? "" : written.replace(/^refs\/(?:heads|remotes\/origin)\//, "").replace(/^origin\//, "")
    if (at(profile, "workflow.finish") !== "local-green") {
        const head = "refs/remotes/origin/HEAD"
        return named ? [`refs/remotes/origin/${named}`, head] : [head, "refs/remotes/origin/main", "refs/remotes/origin/master"]
    }
    if (named) {
        const full = written.replace(/^refs\/remotes\//, "")
        const [remote] = lines(["remote"]).filter((r) => full.startsWith(`${r}/`) && full.length > r.length + 1).sort((a, b) => b.length - a.length)
        const own = remote === undefined || remote === "origin" ? [] : [full.slice(remote.length + 1)]
        // Written in full, `refs/remotes/upstream/main`, it is no local branch's name.
        return [...(own.length === 0 || full === written ? [named] : []), ...own].map((name) => `refs/heads/${name}`)
    }
    const heads = lines(["for-each-ref", "--format=%(refname)\t%(symref)", "refs/remotes/*/HEAD"]).map((line) => line.split("\t"))
    const [ref, points] = heads.find(([r]) => r === "refs/remotes/origin/HEAD") ?? (heads.length === 1 ? heads[0] : ["", ""])
    const own = ref.replace(/HEAD$/, "")
    return ["main", ...(own && points.startsWith(own) ? [points.slice(own.length)] : []), "master"].map((name) => `refs/heads/${name}`)
}

/**
 * The main branch worfy shows a Full mode project from: the first of mainRefs there is.
 * { sha, name, bring }: its commit, its short name and the command that brings it into a folder; null when there is none.
 */
function mainBranch(repo, profile) {
    const local = at(profile, "workflow.finish") === "local-green"
    for (const ref of mainRefs(repo, profile)) {
        const commit = git(repo, ["rev-parse", "-q", "--verify", `${ref}^{commit}`])
        if (commit.status !== 0) continue
        // origin/HEAD points to the branch to name.
        const points = git(repo, ["symbolic-ref", "-q", ref])
        const name = (points.status === 0 ? points.stdout.trim() : ref).replace(/^refs\/(?:heads|remotes)\//, "")
        return { sha: commit.stdout.trim(), name, bring: local ? `git merge ${name}` : `git pull --no-rebase origin ${name.replace(/^origin\//, "")}` }
    }
    return null
}

/** The files under `rels` in the commit `sha`: path → { mode, blob }. */
function entriesAt(repo, sha, rels) {
    if (rels.length === 0) return new Map()
    const listed = must(git(repo, ["--literal-pathspecs", "ls-tree", "-r", "-z", "--full-tree", sha, "--", ...rels]), `git ls-tree in ${repo}`)
    return new Map(
        listed
            .split("\0")
            .filter(Boolean)
            .map((entry) => {
                const [mode, , blob] = entry.slice(0, entry.indexOf("\t")).split(" ")
                return [entry.slice(entry.indexOf("\t") + 1), { mode, blob }]
            }),
    )
}
/** The files under `rels` in the commit `sha`: path → blob. */
const filesAt = (repo, sha, rels) => new Map([...entriesAt(repo, sha, rels)].map(([file, { blob }]) => [file, blob]))

/**
 * The versions the files under `rels` got in the commits of `range`: path → its blobs, undefined among them for a
 * commit that deleted it. `own`: only the branch's own line (--first-parent), without the steps of what was merged in.
 */
function versionsIn(repo, range, rels, own) {
    // The person's log.* settings would change what is printed.
    const settings = ["-c", "log.showSignature=false", "-c", "log.diffMerges=separate"]
    const printed = ["--format=", "--raw", "-m", "-z", "--no-abbrev", "--no-renames", ...(own ? ["--first-parent"] : [])]
    const parts = must(git(repo, ["--literal-pathspecs", ...settings, "log", ...printed, range, "--", ...rels]), `git log in ${repo}`).split("\0")
    const versions = new Map()
    for (let i = 0; i < parts.length; i++) {
        // `:<mode> <mode> <blob before> <blob after> <status>`, then the path.
        const blob = /^\s*:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [A-Z]/.exec(parts[i])?.[1]
        if (blob === undefined) continue
        const file = parts[++i]
        if (!versions.has(file)) versions.set(file, new Set())
        versions.get(file).add(/^0+$/.test(blob) ? undefined : blob)
    }
    return versions
}

/**
 * The files under `rels` of which the main branch has a version the branch checked out in `repo` never had, or left
 * behind: { main, files }, null without a main branch. The move takes the files of the checkout, and Full mode shows
 * those of main. A file that is the same in both is not behind. One that differs is not either when
 *   - main's version is in this branch's past (at the merge base, or in a commit since: a branch merged by squash and
 *     continued), so the difference is this branch's own work, not merged yet,
 *   - and the version here is not one main itself had since the merge base and changed again (a squashed ticket whose
 *     change main took back).
 * A file absent on one side is a version like any other. Without a common commit every difference counts. The main
 * branch is the one of the last fetch: nothing is fetched here.
 */
function behindMain(repo, profile, rels) {
    const main = mainBranch(repo, profile)
    if (main === null || rels.length === 0) return null
    const head = headOf(repo)
    const here = head === null ? new Map() : filesAt(repo, head, rels)
    const there = filesAt(repo, main.sha, rels)
    const differ = [...new Set([...there.keys(), ...here.keys()])].filter((f) => here.get(f) !== there.get(f))
    if (differ.length === 0 || head === null) return { main, files: differ }
    const common = git(repo, ["merge-base", "--all", head, main.sha])
    // Exit 1: no common commit.
    if (common.status !== 1) must(common, `git merge-base in ${repo}`)
    const bases = common.stdout.split("\n").filter(Boolean)
    if (bases.length === 0) return { main, files: differ }
    const atBases = bases.map((sha) => filesAt(repo, sha, rels))
    const ofMain = versionsIn(repo, `${head}..${main.sha}`, rels, true)
    const ofHead = versionsIn(repo, `${main.sha}..${head}`, rels, false)
    const has = (versions, file, blob) => versions.get(file)?.has(blob) ?? false
    const knows = (file, blob) => atBases.some((files) => files.get(file) === blob) || has(ofHead, file, blob)
    return { main, files: differ.filter((f) => has(ofMain, f, here.get(f)) || !knows(f, there.get(f))) }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
/** The branches of the tickets under `ticketsRoot`: their `Branch:` lines and the profile's branch template for each epic. */
function ticketBranches(ticketsRoot, template) {
    const exact = new Set()
    const patterns = []
    let epics
    try {
        epics = fs.readdirSync(ticketsRoot, { withFileTypes: true }).filter((e) => e.isDirectory())
    } catch {
        return { exact, patterns }
    }
    for (const epic of epics) {
        const issues = path.join(ticketsRoot, epic.name, "issues")
        let files
        try {
            files = fs.readdirSync(issues).filter((f) => f.endsWith(".md"))
        } catch {
            continue
        }
        if (typeof template === "string" && template.includes("<epic>")) {
            const source = escapeRe(template)
                .replace(/<epic>/g, escapeRe(epic.name))
                .replace(/<NN>/g, "\\d+")
                .replace(/<[a-z-]+>/g, ".+")
            patterns.push(new RegExp(`^${source}$`))
        }
        for (const file of files) {
            let text
            try {
                text = fs.readFileSync(path.join(issues, file), "utf8")
            } catch {
                continue
            }
            // The header: the lines before the first section.
            const header = text.split(/\r?\n## /)[0]
            for (const m of header.matchAll(/^Branch:[ \t]*(\S+)[ \t]*$/gm)) exact.add(m[1])
        }
    }
    return { exact, patterns }
}

/** Starts `gh` (a test's stand-in; a .mjs, .cjs or .js one runs with this node) with `args`. */
function runGh(gh, args, options) {
    const [program, argv] = /\.(mjs|cjs|js)$/.test(gh) ? [process.execPath, [gh, ...args]] : [gh, args]
    return spawnSync(program, argv, { encoding: "utf8", windowsHide: true, timeout: 30_000, ...options })
}

// A GitHub login, the rule hooks/gh-token-env.mjs checks github.account by: letters, digits and single inner
// hyphens, at most 39 characters. Anything else would be read by gh as an option.
const GITHUB_LOGIN = /^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/

/**
 * The token gh keeps for the GitHub account `account` (`gh auth token -u <account>`, as hooks/gh-token-env.mjs
 * gives a session), or null: no account, not a login, or no gh login under it. The token goes only into the
 * environment of the gh it is for: never into the output, an error or a file.
 */
function accountToken(gh, account, env) {
    if (typeof account !== "string" || account.length > 39 || !GITHUB_LOGIN.test(account)) return null
    // A GH_TOKEN of the caller's own environment must not answer for the account.
    const own = { ...env }
    delete own.GH_TOKEN
    delete own.GITHUB_TOKEN
    const r = runGh(gh, ["auth", "token", "-u", account], { env: own, stdio: ["ignore", "pipe", "ignore"] })
    if (r.error || r.status !== 0) return null
    const token = String(r.stdout ?? "").trim()
    return token === "" ? null : token
}

/**
 * The open PRs of the repository at `repo`: { prs } or { error }. A repository without a remote has none.
 * `gh` is the program to start (runGh). `account` — the profile's github.account: gh is asked under its token, as
 * a session of the project is (a private repository the global gh account cannot see); without one, or with no gh
 * login under it, under the caller's own GH_TOKEN or gh account.
 */
function openPrs(repo, gh, account) {
    const remotes = git(repo, ["remote"])
    if (remotes.status === 0 && remotes.stdout.trim() === "") return { prs: [] }
    // gh runs git too: an inherited GIT_DIR would point the check at another repository.
    const env = { ...gitEnv(), GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" }
    const token = accountToken(gh, account, env)
    if (token !== null) env.GH_TOKEN = token
    const r = runGh(gh, ["pr", "list", "--state", "open", "--limit", "500", "--json", "number,headRefName"], { cwd: repo, env })
    if (r.error) return { error: r.error.code === "ENOENT" ? "gh not found" : r.error.message }
    if (r.status !== 0) {
        const unused = typeof account === "string" && account !== "" && token === null
        return { error: `${said(r)}${unused ? ` (gh has no login under github.account ${account}: asked under the caller's gh account)` : ""}` }
    }
    try {
        const list = JSON.parse(r.stdout)
        if (!Array.isArray(list)) throw new Error("not a list")
        return { prs: list.filter((pr) => isObject(pr) && typeof pr.headRefName === "string") }
    } catch (e) {
        return { error: `gh printed no list of PRs (${e.message})` }
    }
}

/** The plan of a move, and the reasons it is refused. Writes nothing. */
function planMove({ profile, resolved, to, folder, profileDir, gh }) {
    const problems = []
    const from = resolved.mode
    if (to === from) return { problems: [`the project is already in ${to === "full" ? "Full" : "Silent"} mode`], plan: null }
    const repos = Array.isArray(resolved.repos) ? resolved.repos : []
    if (repos.length > 1) {
        return { problems: ["a project over several repositories is always in Silent mode: it cannot move to Full mode"], plan: null }
    }
    if (repos.length === 0) return { problems: ["the project has no repository in the gate registry"], plan: null }
    const repo = realDir(repos[0].path)
    let workflow
    let createFolder = false
    let madeTop = null
    if (to === "silent") {
        if (folder !== null && !path.isAbsolute(folder)) return { problems: [`the Workflow folder must be an absolute path, not ${folder}`], plan: null }
        // Through links: a folder reached through a link into the repository is inside it.
        workflow = resolveThroughLinks(folder ?? path.join(profileDir, "workflow"))
        if (fs.existsSync(workflow)) {
            if (!isTaken(workflow)) createFolder = "init"
        } else {
            createFolder = "make"
            // The topmost folder the move makes: an undo removes up to it, once each is empty.
            const above = nearestExisting(workflow)
            madeTop = path.join(above, path.relative(above, workflow).split(path.sep)[0])
        }
        // A folder this move would create must not land in another git work tree, where it would show as
        // untracked files. The default one lies in the Harness home, whose .gitignore leaves it out.
        const byDefault = workflow === resolveThroughLinks(path.join(profileDir, "workflow"))
        if (createFolder && !byDefault) {
            const above = createFolder === "init" ? path.dirname(workflow) : nearestExisting(workflow)
            const top = git(above, ["rev-parse", "--show-toplevel"])
            if (top.status === 0 && !top.error && top.stdout.trim() !== "")
                problems.push(`the Workflow folder ${workflow} would be made inside the git repository ${realDir(top.stdout.trim())}: choose a folder outside every repository`)
        }
    } else {
        if (folder !== null) return { problems: ["Full mode has no Workflow folder: the files move into the repository"], plan: null }
        workflow = realDir(resolved.workflow_folder)
        if (!fs.existsSync(workflow)) return { problems: [`the Workflow folder ${workflow} does not exist`], plan: null }
    }
    if (inside(workflow, repo) || inside(repo, workflow)) problems.push("the Workflow folder must lie outside the project's repository")

    const source = to === "silent" ? repo : workflow
    const target = to === "silent" ? workflow : repo
    const moves = []
    const paths = workflowPaths(profile)
    const pairs = paths.map((rel) => ({ rel, to: rel }))
    // The Product Session folder, from its path on this side to its path on the other. A workflow path that holds it
    // or lies inside it on either side moves as it is: the folder is not moved twice.
    const product = { rel: PRODUCT_DIR[from], to: PRODUCT_DIR[to] }
    const overlap = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
    if (product.rel && product.to && !paths.some((p) => overlap(p, product.rel) || overlap(p, product.to))) pairs.push(product)

    // Each side: a git repository of its own, with a branch checked out, and nothing uncommitted.
    const sides = [{ root: repo, what: "the repository", name: "repository" }]
    if (!createFolder) sides.push({ root: workflow, what: "the Workflow folder", name: "workflow" })
    for (const side of sides) {
        if (!ownRepository(side.root)) {
            problems.push(`${side.what} ${side.root} is not a git repository of its own: the move commits on both sides`)
            continue
        }
        if (git(side.root, ["symbolic-ref", "-q", "HEAD"]).status !== 0) problems.push(`${side.what} has no branch checked out (detached HEAD): the move would commit on no branch`)
        // Every untracked file, whatever status.showUntrackedFiles says.
        try {
            if (changesOf(side.root).length > 0) {
                // What a rollback left to commit (putBack): a stash would take these files away, and the move would go on without them.
                const [change, key] = side.root === source ? ["A", "rel"] : ["D", "to"]
                const first = commitFirst(side.root, change, (f) => pairs.some((p) => f === p[key] || f.startsWith(`${p[key]}/`)), listPath(profileDir, side.name))
                problems.push(`${side.what} has uncommitted changes${first === null ? ": commit or stash them first" : `, workflow files among them (${shown(first.files)}): ${first.how}, then move again`}`)
            }
        } catch (e) {
            problems.push(e.message)
        }
    }
    if (problems.length > 0) return { problems, plan: null }

    // Before the list of files is taken: runMove goes on only while the branch is still there, so the list is of this commit.
    let fromHead
    try {
        fromHead = headOf(source)
    } catch (e) {
        return { problems: [e.message], plan: null }
    }
    const [sourceSide, targetSide] = to === "silent" ? ["the repository", "the Workflow folder"] : ["the Workflow folder", "the repository"]
    // The files git ignores on this side: only tracked files move, so these would stay where nothing reads them.
    let unseen = []
    for (const pair of pairs) {
        const ignoredHere = listFiles(source, pair.rel, ["--others", "--ignored", "--exclude-standard"]).filter((f) => !isSystemFile(f))
        unseen = unseen.concat(ignoredHere)
        const files = listFiles(source, pair.rel)
        if (files.length === 0) {
            // Files on the disk that git knows under another name (docs/ADR for docs/adr), or behind a link it ignores.
            if (ignoredHere.length === 0 && isTaken(path.join(source, ...pair.rel.split("/"))))
                problems.push(`git lists no file under ${pair.rel} in ${sourceSide}, though files are there: the move would leave them behind. Its name in git differs in case, or a link leads there: make the path in git and in the Profile the same`)
            continue
        }
        // Files of the same path under another case (docs/ADR beside docs/adr): a disk that takes both for one shows one folder.
        const twin = listFiles(source, `:(icase,literal)${pair.rel}`).find((f) => f !== pair.rel && !f.startsWith(`${pair.rel}/`))
        if (twin !== undefined)
            problems.push(`git lists files under ${pair.rel} and under ${twin.slice(0, pair.rel.length)} in ${sourceSide}, names that differ only in case: the move would leave the second ones behind. Bring them under one name in git, the one in the Profile`)
        const there = (file) => path.join(target, ...file.split("/"))
        // A system file takes no place, but the move does not write over one either: the rollback would delete it.
        const taken = isTaken(there(pair.to)) ? pair.to : files.map((f) => pair.to + f.slice(pair.rel.length)).find((f) => fs.existsSync(there(f)))
        if (taken !== undefined) problems.push(`${taken} is already in ${targetSide}: nothing is moved over it`)
        moves.push({ ...pair, files })
    }
    // A repository inside this one is listed as a folder, with "/" at the end: git adds none of its files.
    const [nested, loose] = [unseen.filter((f) => f.endsWith("/")), unseen.filter((f) => !f.endsWith("/"))]
    if (loose.length > 0)
        problems.push(`git ignores workflow files in ${sourceSide}, and the move would leave them behind (${shown(loose)}): add them to git (git add -f) and commit, or take them out of there`)
    if (nested.length > 0)
        problems.push(`git ignores repositories of their own among the workflow files in ${sourceSide}, and the move would leave them behind (${shown(nested)}): take these folders out of there`)
    if (to === "silent") {
        try {
            const behind = behindMain(repo, profile, pairs.map((p) => p.rel))
            if (behind !== null && behind.files.length > 0) {
                const { main, files } = behind
                const have = files.length === 1 ? "1 workflow file has" : `${files.length} workflow files have`
                problems.push(`the repository's folder is behind ${main.name}: ${have} a version there that is not in this folder (${shown(files)}), and the move would take the older one. Bring ${main.name} into this folder (${main.bring}), then move again`)
            }
        } catch (e) {
            problems.push(`whether the repository's folder is behind the main branch cannot be told: ${e.message}`)
        }
    }
    // The files the receiving side's .gitignore would leave out of its commit: added all the same, and said.
    let ignored = []
    const all = moves.flatMap((m) => m.files.map((f) => targetName(moves, f)))
    if (!createFolder && all.length > 0) {
        const r = spawnSync(GIT, ["-C", target, "check-ignore", "--no-index", "-z", "--stdin"], { input: all.join("\0"), encoding: "utf8", windowsHide: true, env: gitEnv() })
        // Exit 1: none is ignored.
        if (r.status === 0) ignored = r.stdout.split("\0").filter(Boolean)
        else if (r.status !== 1 || r.error) problems.push(`git check-ignore in ${target} failed: ${said(r)}`)
    }

    // The open PRs of the tickets' branches.
    const ticketsRel = workflowPaths({ tickets: profile.tickets })[0]
    const branches = ticketBranches(path.join(source, ...(ticketsRel || ".scratch").split("/")), at(profile, "tickets.branch"))
    const listed = openPrs(repo, gh, at(profile, "github.account"))
    if (listed.error) problems.push(`whether a ticket has an open PR cannot be told (gh: ${listed.error})`)
    else {
        const open = listed.prs.filter((pr) => branches.exact.has(pr.headRefName) || branches.patterns.some((re) => re.test(pr.headRefName)))
        if (open.length > 0) problems.push(`tickets have open PRs: ${open.map((pr) => `#${pr.number} (${pr.headRefName})`).join(", ")} — merge or close them first`)
    }
    if (problems.length > 0) return { problems, plan: null }
    return { problems, plan: { to, repo, workflow, source, target, createFolder, madeTop, moves, ignored, fromHead, profileDir } }
}

/** The identity flags for a commit in `root`: the repository's own name and email, a stand-in for the one it has none of. */
function commitArgs(root) {
    const args = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"]
    for (const [key, standIn] of [["user.name", "Harness"], ["user.email", "harness@localhost"]]) {
        const own = git(root, ["config", key])
        if (cutOff(own)) must(own, `git config in ${root}`)
        if (own.status !== 0 || own.stdout.trim() === "") args.push("-c", `${key}=${standIn}`)
    }
    return args
}

function must(r, what) {
    if (r.status !== 0 || r.error) throw Object.assign(new Error(`${what} failed: ${said(r)}`), { interrupted: cutOff(r) })
    return r.stdout
}

/** The commit `rev` names in `root`, or null when there is none (exit 1). A git that failed is no answer: it throws. */
function commitOf(root, rev) {
    const r = git(root, ["rev-parse", "-q", "--verify", rev])
    return r.status === 1 && !r.error ? null : must(r, `git rev-parse ${rev} in ${root}`).trim()
}
/** The commit a side is at, or null when it has none yet. */
const headOf = (root) => commitOf(root, "HEAD")
/** The branch checked out on a side (refs/heads/…), or null when HEAD names none. */
function branchOf(root) {
    const r = git(root, ["symbolic-ref", "-q", "HEAD"])
    return r.status === 1 && !r.error ? null : must(r, `git symbolic-ref in ${root}`).trim()
}
const shortRef = (ref) => ref.replace(/^refs\/heads\//, "")

function messages(plan) {
    const name = (p) => path.basename(p)
    return plan.to === "silent"
        ? {
              to: `Move the workflow files here from the repository ${name(plan.repo)} (Full mode to Silent mode)`,
              from: "Move the workflow files out of the repository into the project's Workflow folder (Silent mode)",
          }
        : {
              to: "Move the workflow files into the repository from the project's Workflow folder (Silent mode to Full mode)",
              from: `Move the workflow files to the repository ${name(plan.repo)} (Silent mode to Full mode)`,
          }
}

/** Runs the plan; a failure puts both sides back and throws, unless a git was cut off: see the header. */
function runMove(plan, { failAt = "", killAt = "", alive = () => {} } = {}) {
    const files = plan.moves.flatMap((m) => m.files)
    const state = { marker: null, profileDir: plan.profileDir, copied: [], alive }
    const step = (name, fn) => {
        // A kill (tests only): the process ends here, the marker and what was done so far left as they are.
        if (killAt === name) process.exit(137)
        if (failAt === name) throw new Error(`failed at ${name} (PROFILE_SET_MOVE_FAIL_AT)`)
        alive()
        fn()
    }
    try {
        // The plan took its time (gh is asked over the network): a commit since may hold a file its list does not have.
        if (headOf(plan.source) !== plan.fromHead) throw new Error(`${plan.source} got a commit while the move was being checked: move again`)
        state.marker = writeMarker(plan, files)
        if (plan.createFolder === "make") fs.mkdirSync(plan.workflow, { recursive: true })
        if (plan.createFolder) {
            must(git(plan.workflow, ["init", "-q"]), `git init in ${plan.workflow}`)
            state.marker.toRef = branchOf(plan.workflow)
            saveMarker(state.marker, plan.profileDir)
        }
        const text = messages(plan)
        // Each git works on the files of the plan by name, never on their folders: what somebody else writes, stages or
        // commits there meanwhile is not the move's.
        const byName = (root, args, names, what) => must(gitIn(root, ["--literal-pathspecs", ...args, "--pathspec-from-file=-", "--pathspec-file-nul"], names.join("\0")), what)
        step("copy", () => {
            for (const [i, file] of files.entries()) {
                if (i % 200 === 199) alive()
                const named = targetName(plan.moves, file)
                const from = path.join(plan.source, ...file.split("/"))
                const to = path.join(plan.target, ...named.split("/"))
                fs.mkdirSync(path.dirname(to), { recursive: true })
                const stat = fs.lstatSync(from)
                // Never over a file that came there since the plan was made: that one is not the move's.
                if (stat.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), to)
                else fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL)
                state.copied.push(named)
            }
        })
        if (files.length === 0) return state
        step("to-commit", () => {
            // -f: a file the receiving side's .gitignore ignores (plan.ignored) moves with the rest.
            byName(plan.target, ["add", "-f"], state.copied, "git add of the moved files")
            byName(plan.target, [...commitArgs(plan.target), "commit", "-q", "--no-verify", "--only", "-m", text.to], state.copied, `git commit in ${plan.target}`)
        })
        step("from-commit", () => {
            // The copies are of the commit the plan was made at. git rm refuses a file edited since; one edited and
            // committed looks unchanged to it, so the branch is looked at before it and after it: a commit made
            // between the two has its files put back by the rollback.
            const still = () => {
                if (headOf(plan.source) !== plan.fromHead) throw new Error(`${plan.source} got a commit while its files were being moved`)
            }
            still()
            // A file that came to these folders since would stay where nothing reads it.
            const came = changesOf(plan.source).filter((e) => plan.moves.some((m) => e.file === m.rel || e.file.startsWith(`${m.rel}/`)))
            if (came.length > 0) throw new Error(`${plan.source} got changes while its files were being moved (${shown(came.map((e) => e.file))})`)
            // On the disk before the first file goes: until then the files missing here are not the move's doing.
            const removing = { ...state.marker, removing: true }
            saveMarker(removing, plan.profileDir)
            state.marker = removing
            byName(plan.source, ["rm", "-q"], files, "git rm of the moved files")
            // git rm takes the files it can and exits 0: one it could not delete would stay behind, untracked.
            const stayed = files.filter((f) => atPlaceOf(plan.source, f) === f)
            if (stayed.length > 0) throw new Error(`git could not delete the moved files in ${plan.source} (${shown(stayed)}): the folder may not be written, or another program holds them`)
            still()
            byName(plan.source, [...commitArgs(plan.source), "commit", "-q", "--no-verify", "--only", "-m", text.from], files, `git commit in ${plan.source}`)
        })
        return state
    } catch (e) {
        const back = undoMove(state, e.interrupted === true)
        throw Object.assign(new Error(`${e.message}; ${back.said}`), { undoProblems: back.problems, interrupted: back.interrupted })
    }
}

/** Removes the folders from `dir` up to (not including) `top` while they are empty. */
function pruneEmpty(dir, top) {
    for (let at = dir; at !== top && inside(at, top); at = path.dirname(at)) {
        try {
            fs.rmdirSync(at)
        } catch (e) {
            // One that is not there says nothing of the folder above it.
            if (e.code !== "ENOENT") return
        }
    }
}

/**
 * Puts both sides back after a failure of the move, or leaves that to the next one: `cut` — a git of the move was cut
 * off. { problems, notes, interrupted, said }: what could not be put back; what the person has to commit after a whole
 * rollback; whether the move is left as interrupted; the end of the failure's message.
 */
function undoMove(state, cut = false) {
    if (state.marker === null) return { problems: [], notes: [], interrupted: false, said: "nothing was moved" }
    const file = markerPath(state.profileDir)
    const left = (why) => ({ problems: [], notes: [], interrupted: true, said: `${why}the move was interrupted: its marker ${file} stays, and the next move first puts both sides back` })
    if (cut) return left("")
    let back
    try {
        back = putBack(state.marker, state.profileDir, { copied: state.copied, alive: state.alive })
    } catch (e) {
        if (e.interrupted) return left(`${e.message}; `)
        back = { problems: [e.message], notes: [] }
    }
    const { problems, notes, kept, differ, lost } = back
    if (problems.length === 0) {
        const other = differ.length > 0 ? [`not as committed there: ${shown(differ)} — edited since, or cut off while git wrote it; git -C ${quoted(state.marker.source)} diff shows it`] : []
        return { problems, notes, interrupted: false, differ: other, lost, said: ["the move was rolled back", ...other, ...(kept ? [kept] : []), ...notes].join("; ") }
    }
    return { problems, notes: [], interrupted: false, said: `the move could not be put back: ${problems.join("; ")}; its marker ${file} stays` }
}

/** Writes the marker of a move about to start, and returns it: what putBack needs to put both sides back. */
function writeMarker(plan, files) {
    const marker = {
        to: plan.to,
        repo: plan.repo,
        workflow: plan.workflow,
        source: plan.source,
        target: plan.target,
        createFolder: plan.createFolder,
        madeTop: plan.madeTop ?? null,
        rels: plan.moves.map((m) => m.rel),
        // The moves whose folder sits at another path on the side the files came to (the Product Session folder).
        renames: plan.moves.filter((m) => (m.to ?? m.rel) !== m.rel).map((m) => ({ from: m.rel, to: m.to })),
        files,
        fromHead: plan.fromHead,
        toHead: plan.createFolder ? null : headOf(plan.target),
        // The branches the commits of the move go to; null: none yet, in a folder the move makes (runMove fills it in).
        fromRef: branchOf(plan.source),
        toRef: plan.createFolder ? null : branchOf(plan.target),
        // Whether git rm was about to start on the side the files leave (runMove).
        removing: false,
        messages: messages(plan),
        started: new Date().toISOString(),
    }
    // The lists of the commands an earlier rollback named: those files are committed, or this move would not start.
    for (const side of ["repository", "workflow"]) fs.rmSync(listPath(plan.profileDir, side), { force: true })
    saveMarker(marker, plan.profileDir)
    return marker
}
function saveMarker(marker, profileDir) {
    const file = markerPath(profileDir)
    fs.writeFileSync(`${file}.tmp-${process.pid}`, JSON.stringify(marker, null, 2) + "\n", { flush: true })
    renameBusy(`${file}.tmp-${process.pid}`, file)
}

/** Removes the marker; a marker already gone is fine. */
function clearMarker(profileDir) {
    fs.rmSync(markerPath(profileDir), { force: true })
}

/**
 * The marker of a move that did not end, or null. A marker that cannot be read (cut short, edited) throws an
 * error that says what to do: nothing can be put back from it.
 */
function readMarker(profileDir) {
    const file = markerPath(profileDir)
    if (!fs.existsSync(file)) return null
    const fail = (why) =>
        new Error(
            `the marker ${file} of a move that did not end cannot be read (${why}): check the repository and the Workflow folder, put back by hand what that move left (its commits "Move the workflow files…" and the files it copied), then delete the marker`,
        )
    let marker
    try {
        marker = JSON.parse(fs.readFileSync(file, "utf8"))
    } catch (e) {
        throw fail(e.message)
    }
    const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string")
    const shaOrNull = (v) => v === null || (typeof v === "string" && /^[0-9a-f]{7,64}$/.test(v))
    const ok =
        isObject(marker) &&
        (marker.to === "full" || marker.to === "silent") &&
        ["repo", "workflow", "source", "target"].every((k) => typeof marker[k] === "string" && path.isAbsolute(marker[k])) &&
        [false, "make", "init"].includes(marker.createFolder) &&
        strings(marker.rels) &&
        // A marker written before the Product Session folder moved has no renames.
        (marker.renames === undefined ||
            (Array.isArray(marker.renames) && marker.renames.every((r) => isObject(r) && typeof r.from === "string" && typeof r.to === "string"))) &&
        strings(marker.files) &&
        shaOrNull(marker.fromHead) &&
        shaOrNull(marker.toHead) &&
        // A marker written before the branches were kept has none.
        [marker.fromRef, marker.toRef].every((ref) => ref === undefined || ref === null || (typeof ref === "string" && ref.startsWith("refs/heads/"))) &&
        // Nor does it say whether git rm was reached: it may have been.
        [undefined, false, true].includes(marker.removing) &&
        isObject(marker.messages) &&
        typeof marker.messages.to === "string" &&
        typeof marker.messages.from === "string"
    if (!ok) throw fail("it is not the marker of a move")
    return marker
}

/** What the commit `sha` of `root` changed against its parent: path → { status, blob }. */
function changedIn(root, sha) {
    const parts = must(git(root, ["diff-tree", "--root", "-r", "--no-commit-id", "--raw", "--no-abbrev", "--no-renames", "-z", sha]), `git diff-tree in ${root}`).split("\0")
    const changed = new Map()
    // `:<mode> <mode> <blob before> <blob after> <status>`, then the path.
    for (let i = 0; i + 1 < parts.length; i += 2) {
        const [, , , blob, status] = parts[i].split(" ")
        changed.set(parts[i + 1], { status, blob })
    }
    return changed
}

/**
 * How a side stands after a move that began there at the commit `base` (null: none yet) on the branch `ref`:
 *   { problem }   the move's commit is on that branch, and another one is checked out: only there can it be taken back
 *   { head, ours, top, own }
 *     head   the commit checked out, null without one
 *     ours   whether it is the move's own commit (its message, one parent, `isMoves`), with nothing on top
 *     top    the commit the side is at without the move's: the parent of an `ours`, else `head`. A person's commits
 *            since, above the move's or below it, are never taken back
 *     own    whether this is still the line the move began on: the same branch, or one with `base` in its past
 * `ref` is undefined or null when it is not known: a marker of an earlier version, a repository the move made.
 */
function sideState(root, base, ref, message, isMoves) {
    const quiet = ["-c", "log.showSignature=false"]
    const head = headOf(root)
    const branch = branchOf(root)
    const known = typeof ref === "string"
    if (known && branch !== ref) {
        const tip = commitOf(root, ref)
        const since = tip === null ? [] : must(git(root, [...quiet, "log", "--format=%s", tip, ...(base === null ? [] : ["--not", base])]), `git log in ${root}`).split("\n")
        if (since.includes(message)) return { problem: `the commit of the move is on the branch ${shortRef(ref)} of ${root}, and ${branch === null ? "no branch" : shortRef(branch)} is checked out there: ${backTo(root, ref)}, then move again` }
    }
    const inPast = () => {
        if (base === null) return true
        if (head === null) return false
        const r = git(root, ["merge-base", "--is-ancestor", base, head])
        return r.status === 1 && !r.error ? false : must(r, `git merge-base in ${root}`) !== null
    }
    const own = (known && branch === ref) || inPast()
    if (head !== null) {
        const [parents, subject] = must(git(root, [...quiet, "log", "-1", "--format=%P%n%s", head]), `git log in ${root}`).split("\n")
        if (subject === message && !parents.includes(" ") && isMoves(changedIn(root, head))) return { head, ours: true, top: parents === "" ? null : parents, own }
    }
    return { head, ours: false, top: head, own }
}

/** Whether `p` is a symlink (a dangling one included). */
function isLink(p) {
    try {
        return fs.lstatSync(p).isSymbolicLink()
    } catch {
        return false
    }
}

/** Whether a file or a link stands at `p`, not a folder. */
function isFileOrLink(p) {
    try {
        return !fs.lstatSync(p).isDirectory()
    } catch {
        return false
    }
}

/** Whether `a` and `b` are the same entry: both symlinks with the same target (never followed), or files with the same bytes. */
function sameEntry(a, b) {
    try {
        const sa = fs.lstatSync(a)
        const sb = fs.lstatSync(b)
        if (sa.isSymbolicLink() || sb.isSymbolicLink()) return sa.isSymbolicLink() && sb.isSymbolicLink() && fs.readlinkSync(a) === fs.readlinkSync(b)
        return sa.isFile() && sb.isFile() && sa.size === sb.size && fs.readFileSync(a).equals(fs.readFileSync(b))
    } catch {
        return false
    }
}

/** `text` as one word of a shell command, for the commands a refusal names. */
const quoted = (text) => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`)

/** Up to five names, and how many more. */
const shown = (list) => `${list.slice(0, 5).join(", ")}${list.length > 5 ? ` and ${list.length - 5} more` : ""}`

/** The list of files a long command of a refusal reads (commandFor), one for each side, next to the marker. */
const listPath = (profileDir, side) => path.join(profileDir, `.move-files-${side}`)

/**
 * The git command a person runs in `root` on `files`: by name, never by a folder, which may hold other files of theirs,
 * and each name as it is, not as a pattern. More than 20 names go into the file `list`.
 */
function commandFor(root, args, files, list) {
    const command = ["git", "-C", quoted(root), "--literal-pathspecs", ...args.map(quoted)].join(" ")
    if (files.length <= 20) return `${command} -- ${files.map(quoted).join(" ")}`
    fs.writeFileSync(list, files.join("\0"))
    return `${command} --pathspec-from-file=${quoted(list)} --pathspec-file-nul`
}

/**
 * The files `ours` takes that are staged in `root` as new (`change` "A") or as removed ("D"), and how to commit them and
 * nothing else: { files, how, drop }, null without any. One changed on the disk since is not in the command: it would go in unseen.
 * `drop`: with "A", how to delete the files of that command instead, all of them: git commits no change made of nothing; else null.
 * New ones that are all gone from the disk are no change to commit either: `how` takes them out of what is staged.
 */
function commitFirst(root, change, ours, list) {
    const found = statusOf(root).filter((e) => e.xy[0] === change && ours(e.file))
    if (found.length === 0) return null
    const ready = found.filter((e) => e.xy[1] === " " && (change === "A" || atPlaceOf(root, e.file) === null)).map((e) => e.file)
    const message = change === "A" ? "Add the workflow files" : "Take the copies of the workflow files out"
    const gone = change === "A" ? found.filter((e) => e.xy[1] === "D").map((e) => e.file) : []
    const how =
        ready.length > 0
            ? `run ${commandFor(root, ["commit", "-m", message, "--only"], ready, list)}`
            : gone.length > 0
              ? `run ${commandFor(root, ["rm", "--cached"], gone, list)}`
              : `look at git -C ${quoted(root)} diff, then commit them`
    const drop = change === "A" && ready.length > 0 ? `run ${commandFor(root, ["rm", "-f"], ready, list)}` : null
    return { files: found.map((e) => e.file), how, drop }
}

/** How to get back to the branch `ref`, not checked out in `root`. */
function backTo(root, ref) {
    const elsewhere = must(git(root, ["for-each-ref", "--format=%(worktreepath)", ref]), `git for-each-ref in ${root}`).trim()
    return `${elsewhere === "" ? "" : `it is open in the worktree ${elsewhere}, check out another one there first; `}run git -C ${quoted(root)} checkout ${quoted(shortRef(ref))}`
}

/** The entries of `git status --porcelain -z --untracked-files=all` in `root`: { xy, file }; a rename is a removal and a new file. */
function statusOf(root) {
    return must(git(root, ["status", "--porcelain", "-z", "--untracked-files=all", "--no-renames"]), `git status in ${root}`)
        .split("\0")
        .filter(Boolean)
        .map((entry) => ({ xy: entry.slice(0, 2), file: entry.slice(3) }))
}

/** What statusOf lists without the new system files: they are nobody's change. */
const changesOf = (root) => statusOf(root).filter((e) => !(e.xy === "??" && isSystemFile(e.file)))

/** Every file of `root` below it, with "/" between parts, the .git folder left out. */
function filesUnder(root) {
    const out = []
    const walk = (dir, rel) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (rel === "" && entry.name === ".git") continue
            const name = rel === "" ? entry.name : `${rel}/${entry.name}`
            if (entry.isDirectory()) walk(path.join(dir, entry.name), name)
            else out.push(name)
        }
    }
    if (fs.existsSync(root)) walk(root, "")
    return out
}

/** The files git has in its index under `rels` of the repository at `root`, each `rel` by its own name. */
const indexedUnder = (root, rels) => (rels.length === 0 ? [] : must(git(root, ["--literal-pathspecs", "ls-files", "-z", "--", ...rels]), `git ls-files in ${root}`).split("\0").filter(Boolean))

/**
 * Puts both sides of the move of `marker` back, by what git and the disk say now; the header of this file has the
 * order. { problems, notes, kept, differ }: a look that finds a problem touches nothing, and the marker goes when there are none;
 * `notes` — what is whole again but only as a change not committed yet, since a person's commit is above the move's or
 * holds what it had staged; `kept` — why a repository the move made stays, or null; `differ` — the
 * files that are not as committed on the side they left; `lost` — how many files were missing there. A git that was cut off throws (`interrupted`): the next call goes on from there.
 *   copied   the copies this process wrote; null — each file of the move may have one
 */
function putBack(marker, profileDir, { copied = null, alive = () => {} } = {}) {
    const { source, target, files, createFolder } = marker
    const file = markerPath(profileDir)
    const moves = marker.rels.map((rel) => ({ rel, to: (marker.renames ?? []).find((r) => r.from === rel)?.to ?? rel }))
    const targetRels = moves.map((m) => m.to)
    // The name of each copy on the side the files came to → the file it is of.
    const originalOf = new Map(files.map((f) => [targetName(moves, f), f]))
    const inSource = (name) => path.join(source, ...name.split("/"))
    const inTarget = (copy) => path.join(target, ...copy.split("/"))
    if (!fs.existsSync(source)) return { problems: [`${source} is gone: put the folder back, then move again`], notes: [] }
    /** The files as they were in the commit the move began at. */
    const began = marker.fromHead === null ? new Map() : entriesAt(source, marker.fromHead, marker.rels)
    /** Whether `p` holds what `name` had in that commit, as git on the side it left would store it. */
    const isOriginal = (name, p) => {
        const entry = began.get(name)
        const link = isLink(p)
        if (entry === undefined || link !== (entry.mode === "120000") || !(link || fs.lstatSync(p).isFile())) return false
        const hashed = link ? gitIn(source, ["hash-object", "--stdin"], fs.readlinkSync(p)) : git(source, ["hash-object", `--path=${name}`, "--", p])
        return must(hashed, `git hash-object of ${p}`).trim() === entry.blob
    }
    /**
     * Whether the copy is what the move wrote: the bytes of the file it was copied from, or of that file as committed.
     * The bytes are compared first: a symlink, or a file whose bytes on disk are not what git stores (eol=crlf, a
     * filter), is a true copy all the same.
     */
    const isUntouched = (copy) => sameEntry(inSource(originalOf.get(copy)), inTarget(copy)) || isOriginal(originalOf.get(copy), inTarget(copy))
    const problems = []
    const notes = []
    let kept = null

    const list = (root) => listPath(profileDir, root === marker.repo ? "repository" : "workflow")

    // --- the look: the side the files left ---
    // A move cut off before git rm took nothing here: what is missing, a person removed or renamed, and it is left so.
    const begun = marker.removing !== false
    const from = begun
        ? sideState(source, marker.fromHead, marker.fromRef, marker.messages.from, (changed) => changed.size === files.length && files.every((f) => changed.get(f)?.status === "D"))
        : { ours: false, own: true }
    const listed = new Set(begun ? files : [])
    const indexed = new Set(indexedUnder(source, marker.rels))
    const unindexed = [...listed].filter((f) => !indexed.has(f))
    const lost = [...new Set([...unindexed, ...changesOf(source).filter((e) => listed.has(e.file) && e.xy.includes("D")).map((e) => e.file)])]
    // A file that stands at its place, written again or edited since, stays as it is: only its index entry comes back.
    const missing = lost.filter((f) => atPlaceOf(source, f) === null)
    const stands = (f) => atPlaceOf(source, f) === f && isFileOrLink(inSource(f))
    const inTheWay = lost.filter((f) => atPlaceOf(source, f) !== null && !stands(f)).map((f) => atPlaceOf(source, f))
    if (from.problem) problems.push(from.problem)
    else if (lost.length > 0 && !from.own) {
        const elsewhere = `${source} is not at the commit ${marker.fromHead?.slice(0, 9)} the move began at, and files`
        if (typeof marker.fromRef === "string" && commitOf(source, marker.fromRef) !== null)
            problems.push(`${source} has another branch checked out than the move began on: ${backTo(source, marker.fromRef)}, then move again`)
        // git checkout writes over what stands there: only the files that do not stand are in the command.
        else if (missing.length > 0)
            problems.push(`${elsewhere} are missing there (${shown(missing)}): run ${commandFor(source, ["checkout", marker.fromHead.slice(0, 12)], missing, list(source))}, commit them, then move again`)
        else if (lost.some(stands))
            problems.push(`${elsewhere} of the move stand there that git does not have (${shown(lost.filter(stands))}): run ${commandFor(source, ["add", "-f"], lost.filter(stands), list(source))}, commit them, then move again`)
    }
    if (inTheWay.length > 0) problems.push(`${source} has something else where files of the move stood (${shown([...new Set(inTheWay)])}): take it to another place, then move again`)
    alive()

    // --- the look: the side they came to ---
    const gone = !createFolder && !fs.existsSync(target)
    // A Workflow folder the move made or git-initialized has no whole repository yet when `git init` did not end.
    const hasRepository = !gone && (!createFolder || ["HEAD", "objects", "refs"].every((name) => fs.existsSync(path.join(target, ".git", name))))
    const isMovesTo = (changed) =>
        changed.size === originalOf.size &&
        [...originalOf].every(([copy, name]) => {
            const { status, blob } = changed.get(copy) ?? {}
            // The other side may store the same file in other bytes (an eol or a filter of its own).
            return status === "A" && (blob === began.get(name)?.blob || (atPlaceOf(target, copy) === copy && isUntouched(copy) && must(git(target, ["hash-object", `--path=${copy}`, "--", inTarget(copy)]), `git hash-object of ${copy}`).trim() === blob))
        })
    const to = hasRepository ? sideState(target, marker.toHead, marker.toRef, marker.messages.to, isMovesTo) : { head: null, ours: false, top: null, own: true }
    if (to.problem) problems.push(to.problem)
    const atHead = to.problem || to.head === null ? new Map() : entriesAt(target, to.head, targetRels)
    // On a branch of another line the files committed there are that branch's own, not the copies.
    const copies = (copied ?? [...originalOf.keys()]).filter((c) => to.own || !atHead.has(c))
    const inIndex = new Set(hasRepository ? indexedUnder(target, targetRels) : [])
    const staged = copies.filter((c) => inIndex.has(c))
    const standing = copies.filter((c) => atPlaceOf(target, c) === c)
    if (!to.problem && !to.own && typeof marker.toRef !== "string" && atHead.size > 0)
        problems.push(`${target} is not at the commit ${marker.toHead.slice(0, 9)} the move began at: check out the branch that has it, then move again`)
    if (createFolder && !hasRepository) {
        const others = filesUnder(target).filter((f) => !originalOf.has(f) && !isSystemFile(f))
        if (others.length > 0) problems.push(`${target} has files that are not of the move (${shown(others)}), and no whole git repository yet: take them to another place, then move again`)
    }
    if (problems.length === 0) {
        // What git says is as committed, and committed as it was where it came from, needs no look at its bytes.
        const changed = new Set(hasRepository ? changesOf(target).map((e) => e.file) : [])
        const asCommitted = (c) => atHead.has(c) && !changed.has(c) && atHead.get(c).blob === began.get(originalOf.get(c))?.blob
        const edited = standing.filter((c) => !asCommitted(c) && !isUntouched(c))
        if (edited.length > 0) problems.push(`${target} has copies changed since the move (${shown(edited)}): take your version of them to another place, delete them in ${target}, then move again`)
    }
    if (problems.length > 0) return { problems, notes }
    alive()

    // --- the side the files left: whole before anything goes from the other ---
    // Only while the branch is still at the move's commit: git compares and sets in one step.
    if (from.ours) must(git(source, ["update-ref", "-m", ROLLBACK, "HEAD", from.top, from.head]), `taking back the commit in ${source}: git update-ref`)
    if (unindexed.length > 0) {
        // The version of the commit the side is at: a person may have committed a newer one. A commit without the file
        // holds the removal the move had staged, or is above the move's own: the file comes back as the next change.
        const now = from.top === null ? new Map() : entriesAt(source, from.top, marker.rels)
        const entries = unindexed.map((f) => {
            const { mode, blob } = now.get(f) ?? began.get(f) ?? {}
            return `${mode} ${blob}\t${f}`
        })
        must(gitIn(source, ["update-index", "-z", "--index-info"], entries.join("\0")), `restoring the files in ${source}: git update-index`)
    }
    // Without -f: git writes a file only where none stands.
    if (missing.length > 0) must(gitIn(source, ["checkout-index", "-u", "-z", "--stdin"], missing.join("\0")), `restoring the files in ${source}: git checkout-index`)
    const back = new Set(indexedUnder(source, marker.rels))
    const absent = lost.filter((f) => !back.has(f) || atPlaceOf(source, f) !== f)
    if (absent.length > 0 || (begun && headOf(source) !== from.top)) return { problems: [`the files are not all back in ${source} (${shown(absent)}): what the move wrote in ${target} stays`], notes }
    // By git's status and not by what was done just now: a rollback cut off in between may have done it.
    const again = commitFirst(source, "A", (f) => listed.has(f), list(source))
    if (again !== null) {
        const n = again.files.length
        // A person's merge may have brought another version of a file and still accepted its removal.
        const since = marker.fromHead === null || from.top === null ? new Map() : versionsIn(source, `${marker.fromHead}..${from.top}`, marker.rels, false)
        const others = again.files.filter((f) => [...(since.get(f) ?? [])].some((blob) => blob !== undefined && blob !== began.get(f)?.blob))
        const history = others.length > 0 ? `; the history there has another version of ${shown(others)} since the move began` : ""
        const theirs =
            n === 1 && again.drop !== null
                ? `when a person renamed or deleted it there, ${again.drop} instead of the commit`
                : `one that a person renamed or deleted there may be among them: delete it first with a plain rm, not git rm, after which the commit fails${again.drop === null ? "" : `, or, to delete all the files of the commit, ${again.drop} instead`}`
        notes.push(`${n === 1 ? "a file is" : `${n} files are`} back in ${source} as a change not committed yet (${shown(again.files)}), since the last commit there does not have them${history}; ${theirs}; ${again.how}`)
    }
    alive()

    // --- the side they came to: the commit, the index, the copies one by one ---
    if (gone) return { problems: [`${target} is gone, so what the move wrote there could not be taken back; the files are whole in ${source}. Put the folder back and move again, or, when it is gone for good, delete the marker ${file}`], notes }
    if (to.ours) {
        const takeBack = to.top === null ? ["update-ref", "-d", "HEAD", to.head] : ["update-ref", "-m", ROLLBACK, "HEAD", to.top, to.head]
        must(git(target, takeBack), `taking back the commit in ${target}: git update-ref`)
    }
    if (staged.length > 0) must(gitIn(target, ["update-index", "--force-remove", "-z", "--stdin"], staged.join("\0")), `unstaging the copies in ${target}: git update-index`)
    for (const [i, copy] of standing.entries()) {
        if (i % 200 === 199) alive()
        try {
            // Looked at again right before it goes: the file it was copied from stands there with the same content.
            if (!isUntouched(copy)) throw new Error("it is not what the move wrote, and stays")
            fs.rmSync(inTarget(copy), { force: true })
        } catch (e) {
            if (e.interrupted) throw e
            problems.push(`deleting ${copy} in ${target}: ${e.message}`)
        }
    }
    // The folders the copies stood in, those of a copy that could not be written too.
    for (const folder of new Set([...originalOf.keys()].map((c) => path.dirname(inTarget(c))))) pruneEmpty(folder, target)
    if (hasRepository && problems.length === 0) {
        const left = new Set(indexedUnder(target, targetRels))
        const stayed = copies.filter((c) => left.has(c) || atPlaceOf(target, c) === c)
        // A commit of somebody else that came just now is no copy of the move.
        if (stayed.length > 0 || (to.ours && headOf(target) === to.head)) problems.push(`${target} is not as it was before the move (${shown(stayed)})`)
        const taken = new Set(copies)
        const out = commitFirst(target, "D", (c) => taken.has(c), list(target))
        if (out !== null) notes.push(`the copies are out of ${target} as a change not committed yet, since the last commit there still has them: ${out.how}`)
    }
    if (createFolder && problems.length === 0) {
        // The git repository the move made goes with the last copy, unless a person's work is in it: a commit, a file.
        // Then it stays, and the next move takes the folder as it is. The folder goes too, when the move made it.
        const refs = hasRepository ? must(git(target, ["for-each-ref", "--format=%(refname)"]), `git for-each-ref in ${target}`).split("\n").filter(Boolean) : []
        if (refs.length === 0 && filesUnder(target).every(isSystemFile)) {
            fs.rmSync(path.join(target, ".git"), { recursive: true, force: true })
            if (createFolder === "make" && marker.madeTop) pruneEmpty(target, path.dirname(marker.madeTop))
        } else kept = `the git repository made in ${target} stays, since work that is not the move's is in it`
    }
    // The marker stays while something is left, so the next move tries again and names it.
    if (problems.length === 0) clearMarker(profileDir)
    // A file that stood there was left as it is: a person's edit, or one a cut git had written the beginning of.
    const differ = changesOf(source).filter((e) => listed.has(e.file) && e.xy[1] === "M").map((e) => e.file)
    return { problems, notes, kept, differ, lost: lost.length }
}

/** What the reflog of each side says of a commit taken back. */
const ROLLBACK = "the move of the workflow files rolled back"

/** Rolls back or closes a move an earlier profile-set left behind; see the header. */
function recoverMove(profileDir, profile, { alive = () => {} } = {}) {
    const marker = readMarker(profileDir)
    if (marker === null) return null
    if (profile.mode === marker.to) {
        clearMarker(profileDir)
        return { finished: true }
    }
    const back = undoMove({ marker, profileDir, copied: null, alive })
    // Before git rm nothing was the move's to bring back: what a person deleted or renamed there since stays so.
    const came =
        marker.removing === false
            ? `the move had deleted nothing in ${marker.source} yet`
            : back.lost === 0
              ? `none of its files is missing in ${marker.source}`
              : `its files are back in ${marker.source}`
    return { ...back, came, rolledBack: back.problems.length === 0 && !back.interrupted }
}

module.exports = { gitEnv, workflowPaths, ticketBranches, planMove, runMove, undoMove, recoverMove, clearMarker, markerPath, readMarker }
