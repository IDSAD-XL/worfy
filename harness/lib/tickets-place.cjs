// Where the tickets of a project are, the base branch, and the ticket a branch names, by its profile (bin/land and its
// land --check).
//
//   ticketsPlace(profile, repo)      {inside, folder}: inside — the tickets root inside the repository, relative to it and
//                                    "/"-separated, with folder null (git at the base branch); else inside null and
//                                    folder the absolute folder outside git: Silent mode (under the Workflow folder), a
//                                    root outside the repository, or the repository itself
//   baseBranch(profile, originHead)  {base, remote, branch}: worktree.base (`origin/main` is remote `origin`, branch
//                                    `main`), else what originHead() answers (the branch origin/HEAD points to, "" for
//                                    none); remote and branch are null when that is not `<remote>/<branch>`: the base
//                                    branch cannot be told
//   ticketOfBranch(branch, template) {epic, nn} of the branch by tickets.branch (`<epic>/<NN>`), or null when the
//                                    branch does not follow the template (or there is none)
//
// profile — what `bin/profile --json` prints. Nothing here starts a program: the caller's originHead runs git within its
// own limits.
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

/** The base branch of `profile`: {base, remote, branch}; remote and branch null when it cannot be told. */
function baseBranch(profile, originHead) {
    const named = profile?.worktree?.base
    const base = typeof named === "string" && named.trim() !== "" ? named : originHead()
    const cut = base.indexOf("/")
    if (cut < 1 || cut === base.length - 1) return { base, remote: null, branch: null }
    return { base, remote: base.slice(0, cut), branch: base.slice(cut + 1) }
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
