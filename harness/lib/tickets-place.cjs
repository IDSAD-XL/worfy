// Where the tickets of a project are, the base branch, and the ticket a branch names, by its profile (bin/land and its
// land --check).
//
//   ticketsPlace(profile, repo)      {inside, folder}: inside — the tickets root inside the repository, relative to it and
//                                    "/"-separated, with folder null (git at the base branch); else inside null and
//                                    folder the absolute folder outside git: Silent mode (under the Workflow folder), a
//                                    root outside the repository, or the repository itself
//   baseBranch(profile, git)         {base, remote, branch, names}: the main branch as the worfy app reads worktree.base.
//                                    `origin/develop`, `develop` and `refs/heads/develop` are the one of origin;
//                                    `up/dev` is the branch of origin with that whole name, or, with a remote `up`, else its
//                                    `dev`. None named, or `origin/HEAD`: the branch origin/HEAD points to. names — every
//                                    name it may go by, for a check that must miss none. remote and branch are null, and
//                                    names empty, when it cannot be told
//   ticketOfBranch(branch, template) {epic, nn} of the branch by tickets.branch (`<epic>/<NN>`), or null when the
//                                    branch does not follow the template (or there is none)
//
// profile — what `bin/profile --json` prints. Nothing here starts a program: git(args) of the caller runs git in the
// repository within its own limits and answers its trimmed stdout, "" when git failed.
//
// CommonJS: the scripts of bin/ are CommonJS, the hooks `require` it through createRequire.
"use strict"

const os = require("node:os")
const path = require("node:path")

/** Where the tickets of `profile` are for the repository `repo`: {inside, folder}, one of the two null. */
function ticketsPlace(profile, repo) {
    const resolved = profile?._resolved
    const root = profile?.tickets?.root
    const written = typeof root === "string" && root.trim() !== "" ? root : ".scratch"
    if (resolved?.mode !== "silent") {
        const abs = written.startsWith("~/") ? path.join(os.homedir(), written.slice(2)) : written
        const rel = (path.isAbsolute(abs) ? path.relative(repo, abs) : abs).split(path.sep).join("/").replace(/\/+$/, "")
        if (rel !== "" && rel !== "." && !rel.startsWith("..") && !path.isAbsolute(rel)) return { inside: rel, folder: null }
    }
    // the folder `bin/ticket root` prints
    const w = written.trim()
    const named = w === "~" || w.startsWith("~/") ? path.join(os.homedir(), w.slice(1)) : w
    const from = resolved?.mode === "silent" && typeof resolved.workflow_folder === "string" ? resolved.workflow_folder : repo
    return { inside: null, folder: path.resolve(from, named) }
}

/** The base branch of `profile`: {base, remote, branch, names}; remote and branch null when it cannot be told. */
function baseBranch(profile, git) {
    const written = typeof profile?.worktree?.base === "string" ? profile.worktree.base.trim() : ""
    if (written === "" || /(?:^|\/)HEAD$/.test(written)) {
        const head = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
        const branch = head.startsWith("origin/") ? head.slice("origin/".length) : ""
        return branch ? { base: head, remote: "origin", branch, names: [branch] } : { base: written || head, remote: null, branch: null, names: [] }
    }
    const own = written.replace(/^refs\/(?:heads|remotes\/origin)\//, "").replace(/^origin\//, "")
    if (own === "" || own.startsWith("/") || own.endsWith("/")) return { base: written, remote: null, branch: null, names: [] }
    const places = [{ remote: "origin", branch: own }]
    const names = []
    if (own.includes("/")) {
        const full = written.replace(/^refs\/remotes\//, "")
        const remotes = git(["remote"])
        // git told no remote: the first part may be one all the same, so the rest is a name of the branch too
        if (remotes === "" && !/^(?:origin|refs)\//.test(full)) names.push(full.slice(full.indexOf("/") + 1))
        const [remote] = remotes
            .split(/\r?\n/)
            .filter((r) => r !== "" && full.startsWith(`${r}/`) && full.length > r.length + 1)
            .sort((a, b) => b.length - a.length)
        if (remote !== undefined && remote !== "origin") {
            const other = { remote, branch: full.slice(remote.length + 1) }
            // Written in full, `refs/remotes/up/dev`, it is that remote's and no branch of origin.
            if (full === written) places.push(other)
            else places[0] = other
        }
    }
    const has = (place) => git(["rev-parse", "-q", "--verify", `refs/remotes/${place.remote}/${place.branch}^{commit}`]) !== ""
    const place = places.length === 1 || has(places[0]) ? places[0] : places[1]
    return { base: written, ...place, names: [...places.map((each) => each.branch), ...names] }
}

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

module.exports = { ticketsPlace, baseBranch, ticketOfBranch }
