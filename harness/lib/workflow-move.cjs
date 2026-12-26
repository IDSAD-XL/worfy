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
//     Reads, writes nothing. problems: the reasons the move is refused (empty — it may go ahead): already in
//     that mode; Full mode for a project of several repositories; a Workflow folder inside the repository
//     (by its real path: a link on the way counts) or, when the move would create it, inside any git work
//     tree; a folder that is not a git repository of its own or has no branch checked out; uncommitted or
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
//     Writes the marker of the move (markerPath: the plan, next to profile.json), then copies the tracked
//     files of each path to the other side, commits them there, removes them on this side with `git rm` and
//     commits that. Each commit's message names where the files went or came from. A failure undoes what was
//     done (undoMove) and throws, with `undoProblems` on the error when the undo itself left something
//     behind. A file git could not delete on this side is a failure too: git rm says nothing of it. `failAt` (tests only): copy | to-commit | from-commit — fail as that step starts; `killAt` —
//     end the process there, as a kill would. `alive` is called before each step and every 200 copied files
//     (profile-set touches its lock with it).
//   undoMove(state) → problems
//     Puts both sides back as they were before runMove: the commits taken back, the removed files restored
//     from the commit before, the copied ones deleted one by one by name (a folder only once it is empty, so
//     a file anybody else put there stays), the git repository the move made removed. The marker goes when
//     nothing is left. profile-set calls it when the profile cannot be written after the
//     files moved, and removes the marker itself after a written profile.
//   recoverMove(profileDir, profile) → null | { finished } | { rolledBack, problems }
//     A marker left by a move that was killed (a timeout, the app's quit, a power cut): when the profile
//     already has the new mode the move had finished and the marker goes; otherwise both sides are put back
//     from what git says now, but only while each side is as that move left it: at the commit the marker
//     recorded or the move's own commit on top of it (changing only the move's files), and in the working
//     tree nothing but the move's own removals (the side the files left) or its own copies with the content
//     they had where they came from (the side they came to), files of SYSTEM_FILES aside. Anything else — a
//     person's new file (one at the place of a file that moved, ignored or not), an edit, a commit, a reset — is a problem that names the marker, and nothing is touched.
//     A marker that cannot be read throws an error that says to check both sides and delete it by hand.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { spawnSync } = require("node:child_process")
const { git: GIT } = require("../hooks/eval-env.cjs")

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
const said = (r) => (r.error ? r.error.message : (r.stderr || r.stdout || `exit ${r.status}`).trim().split("\n")[0])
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
    if (r.status !== 0 || r.error) throw new Error(`git ls-files in ${root} failed: ${said(r)}`)
    return r.stdout.split("\0").filter(Boolean)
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
 * The main branch worfy shows a Full mode project from, picked as the app picks it: `origin/HEAD`, else
 * `origin/<main>`; the local `<main>` with workflow.finish "local-green". `<main>` is worktree.base, else `main`.
 * { sha, name, bring }: its commit, its short name and the command that brings it into a folder; null when there is none.
 */
function mainBranch(repo, profile) {
    const base = at(profile, "worktree.base")
    const named = (typeof base === "string" ? base.trim() : "").replace(/^refs\/(?:heads|remotes\/origin)\//, "").replace(/^origin\//, "") || "main"
    const local = at(profile, "workflow.finish") === "local-green"
    for (const ref of local ? [`refs/heads/${named}`] : ["refs/remotes/origin/HEAD", `refs/remotes/origin/${named}`]) {
        const commit = git(repo, ["rev-parse", "-q", "--verify", `${ref}^{commit}`])
        if (commit.status !== 0) continue
        // origin/HEAD points to the branch to name.
        const points = git(repo, ["symbolic-ref", "-q", ref])
        const name = (points.status === 0 ? points.stdout.trim() : ref).replace(/^refs\/(?:heads|remotes)\//, "")
        return { sha: commit.stdout.trim(), name, bring: local ? `git merge ${name}` : `git pull --no-rebase origin ${name.replace(/^origin\//, "")}` }
    }
    return null
}

/** The files under `rels` in the commit `sha`: path → blob. */
function filesAt(repo, sha, rels) {
    const listed = must(git(repo, ["--literal-pathspecs", "ls-tree", "-r", "-z", "--full-tree", sha, "--", ...rels]), `git ls-tree in ${repo}`)
    return new Map(
        listed
            .split("\0")
            .filter(Boolean)
            .map((entry) => [entry.slice(entry.indexOf("\t") + 1), entry.slice(0, entry.indexOf("\t")).split(" ")[2]]),
    )
}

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

    // Each side: a git repository of its own, with a branch checked out, and nothing uncommitted.
    const sides = [{ root: repo, what: "the repository" }]
    if (!createFolder) sides.push({ root: workflow, what: "the Workflow folder" })
    for (const side of sides) {
        if (!ownRepository(side.root)) {
            problems.push(`${side.what} ${side.root} is not a git repository of its own: the move commits on both sides`)
            continue
        }
        if (git(side.root, ["symbolic-ref", "-q", "HEAD"]).status !== 0) problems.push(`${side.what} has no branch checked out (detached HEAD): the move would commit on no branch`)
        // Every untracked file, whatever status.showUntrackedFiles says.
        try {
            if (changesOf(side.root).length > 0) problems.push(`${side.what} has uncommitted changes: commit or stash them first`)
        } catch (e) {
            problems.push(e.message)
        }
    }
    if (problems.length > 0) return { problems, plan: null }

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
    return { problems, plan: { to, repo, workflow, source, target, createFolder, madeTop, moves, ignored, profileDir } }
}

/** The identity flags for a commit in `root`: the repository's own, or a stand-in when it has none. */
function commitArgs(root) {
    const args = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"]
    const email = git(root, ["config", "user.email"])
    if (email.status !== 0 || email.stdout.trim() === "") args.push("-c", "user.name=Harness", "-c", "user.email=harness@localhost")
    return args
}

function must(r, what) {
    if (r.status !== 0 || r.error) throw new Error(`${what} failed: ${said(r)}`)
    return r.stdout
}

/** The commit a side is at, or null when it has none yet. */
const headOf = (root) => {
    const r = git(root, ["rev-parse", "-q", "--verify", "HEAD"])
    return r.status === 0 ? r.stdout.trim() : null
}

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

/** Runs the plan; a failure undoes what was done and throws. */
function runMove(plan, { failAt = "", killAt = "", alive = () => {} } = {}) {
    const files = plan.moves.flatMap((m) => m.files)
    const state = { plan, files, made: false, initialized: false, copied: [], staged: false, toHead: null, fromHead: null, toCommitted: false, removed: false, fromCommitted: false }
    const step = (name, fn) => {
        // A kill (tests only): the process ends here, the marker and what was done so far left as they are.
        if (killAt === name) process.exit(137)
        if (failAt === name) throw new Error(`failed at ${name} (PROFILE_SET_MOVE_FAIL_AT)`)
        alive()
        fn()
    }
    try {
        writeMarker(plan, files, headOf(plan.source), plan.createFolder ? null : headOf(plan.target))
        if (plan.createFolder === "make") {
            fs.mkdirSync(plan.workflow, { recursive: true })
            state.made = true
        }
        if (plan.createFolder) {
            must(git(plan.workflow, ["init", "-q"]), `git init in ${plan.workflow}`)
            state.initialized = true
        }
        state.toHead = headOf(plan.target)
        state.fromHead = headOf(plan.source)
        const rels = plan.moves.map((m) => m.rel)
        const targetRels = plan.moves.map((m) => m.to ?? m.rel)
        const text = messages(plan)
        step("copy", () => {
            for (const [i, file] of files.entries()) {
                if (i % 200 === 199) alive()
                const named = targetName(plan.moves, file)
                const from = path.join(plan.source, ...file.split("/"))
                const to = path.join(plan.target, ...named.split("/"))
                // Named before it is written: a copy cut short is the move's too, and the undo deletes it by name.
                state.copied.push(named)
                fs.mkdirSync(path.dirname(to), { recursive: true })
                const stat = fs.lstatSync(from)
                if (stat.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), to)
                else fs.copyFileSync(from, to)
            }
        })
        if (files.length === 0) return state
        step("to-commit", () => {
            // -f: a file the receiving side's .gitignore ignores (plan.ignored) moves with the rest.
            // The system files that stood there already are not the move's and stay out of its commit; one that was
            // tracked where it came from is, and is added by its own name.
            const notSystem = SYSTEM_FILES.map((name) => `:(exclude,icase,glob)**/${name}`)
            must(git(plan.target, ["add", "-f", "--", ...targetRels, ...notSystem]), "git add of the moved files")
            state.staged = true
            const system = state.copied.filter(isSystemFile)
            if (system.length > 0)
                must(gitIn(plan.target, ["--literal-pathspecs", "add", "-f", "--pathspec-from-file=-", "--pathspec-file-nul"], system.join("\0")), "git add of the moved files")
            must(git(plan.target, [...commitArgs(plan.target), "commit", "-q", "--no-verify", "-m", text.to]), `git commit in ${plan.target}`)
            state.toCommitted = true
        })
        step("from-commit", () => {
            must(git(plan.source, ["rm", "-r", "-q", "--", ...rels]), "git rm of the moved files")
            state.removed = true
            // git rm takes the files it can and exits 0: one it could not delete would stay behind, untracked.
            const stayed = files.filter((f) => atPlaceOf(plan.source, f) === f)
            if (stayed.length > 0) throw new Error(`git could not delete the moved files in ${plan.source} (${shown(stayed)}): the folder may not be written, or another program holds them`)
            must(git(plan.source, [...commitArgs(plan.source), "commit", "-q", "--no-verify", "-m", text.from]), `git commit in ${plan.source}`)
            state.fromCommitted = true
        })
        return state
    } catch (e) {
        const undoProblems = undoMove(state)
        const error = new Error(`${e.message}; the move was rolled back${undoProblems.length ? `, except: ${undoProblems.join("; ")}` : ""}`)
        error.undoProblems = undoProblems
        throw error
    }
}

/** Removes the folders from `dir` up to (not including) `top` while they are empty. */
function pruneEmpty(dir, top) {
    for (let at = dir; at !== top && inside(at, top); at = path.dirname(at)) {
        try {
            fs.rmdirSync(at)
        } catch {
            return
        }
    }
}

/**
 * Puts both sides back as they were before runMove; returns what could not be put back. The side the files came
 * to loses only the files the move copied, each by its own name: a folder goes only once it is empty, so a file
 * anybody else put there stays.
 */
function undoMove(state) {
    const { plan } = state
    const problems = []
    const tryStep = (what, fn) => {
        try {
            fn()
            return true
        } catch (e) {
            problems.push(`${what}: ${e.message}`)
            return false
        }
    }
    const rels = plan.moves.map((m) => m.rel)
    // The side the files left: the commit taken back and the files restored from the commit before. After the
    // commit, `reset --keep` does both in one step and leaves the index with the files' own stat data; it touches
    // only the files the commit changed, and refuses rather than overwrite a change made since.
    if (state.fromCommitted) tryStep("taking back the commit in " + plan.source, () => must(git(plan.source, ["reset", "-q", "--keep", state.fromHead]), "git reset --keep"))
    else if (state.removed) {
        tryStep("restoring the files in " + plan.source, () => {
            must(git(plan.source, ["reset", "-q", state.fromHead, "--", ...rels]), "git reset of the moved files")
            must(git(plan.source, ["checkout", state.fromHead, "--", ...rels]), "git checkout of the moved files")
        })
    }
    // The side the files came to: the commit taken back, the copies unstaged and deleted one by one.
    let targetOk = true
    if (state.toCommitted) {
        targetOk = tryStep("taking back the commit in " + plan.target, () =>
            must(git(plan.target, state.toHead ? ["reset", "-q", "--soft", state.toHead] : ["update-ref", "-d", "HEAD"]), "git reset --soft"),
        )
    }
    // Nothing staged: git took no copy (its index is locked, or may not be written) and need not give one back.
    if (targetOk && state.staged && state.copied.length > 0 && fs.existsSync(path.join(plan.target, ".git"))) {
        targetOk = tryStep("unstaging the copies in " + plan.target, () =>
            must(gitIn(plan.target, ["rm", "-q", "--cached", "--ignore-unmatch", "--pathspec-from-file=-", "--pathspec-file-nul"], state.copied.join("\0")), "git rm --cached"),
        )
    }
    if (targetOk) {
        for (const file of state.copied) {
            const at = path.join(plan.target, ...file.split("/"))
            if (tryStep("deleting " + file + " in " + plan.target, () => fs.rmSync(at, { force: true }))) pruneEmpty(path.dirname(at), plan.target)
        }
        // A git repository the move made goes with it; the folder too, when the move made it and it is empty now.
        if (state.initialized && problems.length === 0) {
            tryStep("removing the git repository made in " + plan.workflow, () => fs.rmSync(path.join(plan.workflow, ".git"), { recursive: true, force: true }))
            if (state.made && plan.madeTop) pruneEmpty(plan.workflow, path.dirname(plan.madeTop))
        }
    }
    // The marker stays while something is left, so the next move tries again and names it.
    if (problems.length === 0) clearMarker(plan.profileDir)
    return problems
}

/** Writes the marker of a move about to start: what recoverMove needs to put both sides back. */
function writeMarker(plan, files, fromHead, toHead) {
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
        fromHead,
        toHead,
        messages: messages(plan),
        started: new Date().toISOString(),
    }
    const file = markerPath(plan.profileDir)
    fs.writeFileSync(`${file}.tmp-${process.pid}`, JSON.stringify(marker, null, 2) + "\n")
    fs.renameSync(`${file}.tmp-${process.pid}`, file)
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
        isObject(marker.messages) &&
        typeof marker.messages.to === "string" &&
        typeof marker.messages.from === "string"
    if (!ok) throw fail("it is not the marker of a move")
    return marker
}

/**
 * How a side stands after a killed move: { at: "before" } (still at `base`), { at: "committed" } (one commit on
 * top of `base` with the move's own message, changing only the move's files), or { problem } — it is gone, moved on
 * or was moved elsewhere since, and only a person can tell what to keep.
 */
function sideState(root, base, message, files, named) {
    if (!fs.existsSync(root)) return { problem: `${root} is gone since ${named}: put it back by hand, then delete the marker` }
    const head = headOf(root)
    if (head === base) return { at: "before" }
    const parent = git(root, ["rev-parse", "-q", "--verify", "HEAD^"])
    const parentSha = parent.status === 0 ? parent.stdout.trim() : null
    const subject = git(root, ["log", "-1", "--format=%s"]).stdout.trim()
    if (head !== null && parentSha === base && subject === message) {
        const changed = git(root, ["diff-tree", "--root", "-r", "--no-commit-id", "--name-only", "-z", "HEAD"]).stdout.split("\0").filter(Boolean)
        const listed = new Set(files)
        const foreign = changed.filter((f) => !listed.has(f))
        if (foreign.length === 0) return { at: "committed" }
        return { problem: `the commit "${message}" in ${root} changes files the move did not (${shown(foreign)}): put it back by hand, then delete the marker` }
    }
    const since = base !== null && head !== null && git(root, ["merge-base", "--is-ancestor", base, "HEAD"]).status === 0
    if (since || base === null) return { problem: `${root} has commits since ${named}: put it back by hand, then delete the marker` }
    return {
        problem: `${root} is not at the commit ${base.slice(0, 9)} that ${named} recorded (its branch was reset or another one checked out): put it back by hand, then delete the marker`,
    }
}

/** Whether `p` is a symlink (a dangling one included). */
function isLink(p) {
    try {
        return fs.lstatSync(p).isSymbolicLink()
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

/** Up to five names, and how many more. */
const shown = (list) => `${list.slice(0, 5).join(", ")}${list.length > 5 ? ` and ${list.length - 5} more` : ""}`

/** The entries of `git status --porcelain -z --untracked-files=all` in `root`: { xy, file }. */
function statusOf(root) {
    const r = git(root, ["status", "--porcelain", "-z", "--untracked-files=all"])
    if (r.status !== 0 || r.error) throw new Error(`git status in ${root} failed: ${said(r)}`)
    const parts = r.stdout.split("\0")
    const entries = []
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i]
        if (part === "") continue
        const xy = part.slice(0, 2)
        entries.push({ xy, file: part.slice(3) })
        // A rename or copy is followed by its old name.
        if (xy[0] === "R" || xy[0] === "C") i += 1
    }
    return entries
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

/** Rolls back or closes a move a killed profile-set left behind; see the header. */
function recoverMove(profileDir, profile, { alive = () => {} } = {}) {
    const marker = readMarker(profileDir)
    if (marker === null) return null
    if (profile.mode === marker.to) {
        clearMarker(profileDir)
        return { finished: true }
    }
    const plan = {
        to: marker.to,
        repo: marker.repo,
        workflow: marker.workflow,
        source: marker.source,
        target: marker.target,
        createFolder: marker.createFolder,
        madeTop: marker.madeTop ?? null,
        moves: marker.rels.map((rel) => ({ rel, to: (marker.renames ?? []).find((r) => r.from === rel)?.to ?? rel, files: [] })),
        profileDir,
    }
    const files = marker.files
    const listed = new Set(files)
    // The same files by their names on the side they came to.
    const copies = files.map((f) => targetName(plan.moves, f))
    const listedCopies = new Set(copies)
    const named = `the marker ${markerPath(profileDir)} of a move that did not end`
    const problems = []
    const targetGit = fs.existsSync(path.join(plan.target, ".git"))
    const from = sideState(plan.source, marker.fromHead, marker.messages.from, files, named)
    // A Workflow folder the move made or git-initialized has no repository yet when the move was killed before
    // `git init`: it stands "before" while nothing is in it.
    const to = targetGit || !plan.createFolder ? sideState(plan.target, marker.toHead, marker.messages.to, copies, named) : { at: "before" }
    for (const side of [from, to]) if (side.problem) problems.push(side.problem)
    alive()
    // The working trees: on each side only what the move itself left may differ from its commit. On the side the
    // files left: the move's own removals. On the side they came to, before its commit: the move's copies, each
    // with the content it had where it came from. Anything else is a person's change: nothing is touched.
    if (from.at) {
        const entries = changesOf(plan.source)
        const changed = entries.filter((e) => !(from.at === "before" && (e.xy === "D " || e.xy === " D") && listed.has(e.file))).map((e) => e.file)
        // What stands at the place of a file the move removed, a system file too: the rollback would write over it, and
        // git status does not name it when git ignores the path.
        const removed = from.at === "committed" ? files : entries.filter((e) => e.xy === "D " && listed.has(e.file)).map((e) => e.file)
        const foreign = [...new Set([...changed, ...removed.map((f) => atPlaceOf(plan.source, f)).filter((f) => f !== null)])]
        if (foreign.length > 0) problems.push(`${plan.source} has changes since ${named} (${shown(foreign)}): commit, move or remove them by hand, then move again`)
    }
    if (to.at && plan.createFolder && !targetGit) {
        const foreign = filesUnder(plan.target).filter((f) => !listedCopies.has(f) && !isSystemFile(f))
        if (foreign.length > 0) problems.push(`${plan.target} has files since ${named} (${shown(foreign)}): move or remove them by hand, then move again`)
    } else if (to.at) {
        const foreign = changesOf(plan.target).filter((e) => !(to.at === "before" && (e.xy === "??" || e.xy === "A ") && listedCopies.has(e.file))).map((e) => e.file)
        if (foreign.length > 0) problems.push(`${plan.target} has changes since ${named} (${shown(foreign)}): commit, move or remove them by hand, then move again`)
    }
    // The copies on the side the files came to, before its commit, still hold what the move wrote: the bytes of
    // the file they were copied from, which is still on the side the files left (its commit comes after this one).
    // Compared byte for byte here, not through git: a symlink, or a file whose bytes on disk are not what git
    // stores (eol=crlf, a filter), would never match git's view of the copy. A copy edited since is a person's change.
    if (problems.length === 0 && to.at === "before") {
        const edited = files.filter((f) => {
            const copy = path.join(plan.target, ...targetName(plan.moves, f).split("/"))
            return fs.existsSync(copy) || isLink(copy) ? !sameEntry(path.join(plan.source, ...f.split("/")), copy) : false
        })
        if (edited.length > 0) problems.push(`${plan.target} has files changed since ${named} (${shown(edited)}): keep a copy of them elsewhere and restore them, then move again`)
    }
    if (problems.length > 0) return { rolledBack: false, problems }
    alive()
    const state = {
        plan,
        files,
        made: plan.createFolder === "make",
        initialized: Boolean(plan.createFolder),
        copied: copies,
        // The move may have been killed with the copies in the index.
        staged: true,
        toHead: marker.toHead,
        fromHead: marker.fromHead,
        toCommitted: to.at === "committed",
        removed: from.at === "before",
        fromCommitted: from.at === "committed",
    }
    return { rolledBack: true, problems: undoMove(state) }
}

module.exports = { workflowPaths, ticketBranches, planMove, runMove, undoMove, recoverMove, clearMarker, markerPath, readMarker }
