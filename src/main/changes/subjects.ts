// The subject of the Changes screen in part 1 — a Ticket (worfy-changes-view ticket 02; ADR-0110): in each
// repository of the Project, the Ticket's worktree, and without one, the Ticket's branch.
//
// - The worktree: an entry of `git worktree list` whose branch names the Ticket (ticketWorktrees of
//   src/main/workflow/reader.ts, the checkout itself too: with `parallel: single` the Ticket's branch is checked out
//   there). A branch names it as branchNamesTicket says: `<epic>/<NN>` or the one of its `Branch:` line, which wins
//   when both are checked out. Its changes are the work tree's, with what is not committed yet. A worktree whose folder
//   was deleted by hand, still in git's list until `git worktree prune`, is passed over: the branch is read.
// - A worktree in the middle of a rebase: git lists it `detached`, and the branch still points to the commits before the
//   rebase. Its branch is the one git gives back at the end (`rebase-merge/head-name` or `rebase-apply/head-name` of the
//   worktree's git directory). It is read as any worktree, from the HEAD the rebase has reached: the base is the
//   merge-base with that HEAD, and the commits not replayed yet are not in the answer. A detached HEAD without a rebase
//   is nobody's worktree.
// - The branch: a local branch that names the Ticket and is checked out in no folder (ticketBranches of the reader; in a
//   Project over several repositories one branch name stands in each repository the Ticket names, ADR-0104). Its
//   changes are its commits.
//
// A Project over several repositories gives one subject per repository: the repository is the top level of every
// answer of the screen. A repository where the Ticket has neither is left out, and so is a folder outside git; one git
// could not read (another owner, a timeout, a folder that is gone) comes with `error`, the words of git.
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, posix, resolve, win32 } from 'node:path'
import { PROJECT_FOLDER_NOT_FOUND } from '../workflow/profile'
import { ticketBranches, ticketWorktrees, type GitRunner, type TicketWorktree } from '../workflow/reader'
import { branchNamesTicket } from '../../shared/workflow/ticket-ref'
import type { ChangesGit } from './git'

/** The Ticket as the screen names it; `branch` and `repos` are its `Branch:` and `Repo:` lines, when it has them. */
export interface TicketSubjectRef {
  epic: string
  num: number
  branch?: string | null | undefined
  repos?: readonly string[] | undefined
}

/** A repository of the Project: its name in the Profile and its checkout. */
export interface SubjectCheckout {
  name: string
  path: string
}

/** The Ticket in one repository. */
export interface RepoSubject {
  /** The repository's name in the Profile. */
  repo: string
  /** The repository's checkout. */
  checkout: string
  /** Where git runs: the worktree in the OS's own form (nativePath), or the checkout for a branch checked out nowhere. */
  cwd: string
  /** A pull request (worfy-pr-review ticket 06) is read as a branch checked out nowhere, with its own base. */
  kind: 'worktree' | 'branch' | 'pr'
  branch: string
  /** What the changes end at: `HEAD` of the worktree, `refs/heads/<branch>` of a branch. */
  head: string
  /** The SHA `head` points to now; empty with `error`. */
  headSha: string
  /** git could not say what the Ticket has here: why. Nothing else of the repository is read then. */
  error?: string
}

/**
 * A path in the OS's own form. git for Windows prints `worktree D:/a/b` in `git worktree list --porcelain`, while the
 * Profile's checkout and the paths of main are `D:\a\b`: the worktree's cwd is given in the second form, so the same folder
 * reads as one path whether it came from git or from the Profile.
 */
export function nativePath(path: string, platform: NodeJS.Platform = process.platform): string {
  return (platform === 'win32' ? win32 : posix).normalize(path)
}

/**
 * Whether the folder of a worktree is still one: its `.git` is there. git marks a deleted worktree `prunable`, but not a
 * locked one, and in a folder without `.git` inside the checkout it would walk up and answer for the checkout. A folder
 * that cannot be read counts as there: the worktree stays, whatever message git's failure in it turns into.
 */
const hasGit = (folder: string): Promise<boolean> =>
  stat(join(folder, '.git')).then(
    () => true,
    (error: unknown) => !['ENOENT', 'ENOTDIR'].includes(String((error as NodeJS.ErrnoException).code)),
  )

/** Whether two paths git printed are one folder: it may name a link (`/var` on macOS) in one and its target in the other. */
async function samePlace(a: string, b: string, platform: NodeJS.Platform): Promise<boolean> {
  const [one, other] = await Promise.all([a, b].map((path) => realpath(path).catch(() => path)))
  return nativePath(one!, platform) === nativePath(other!, platform)
}

/**
 * The branch a rebase that has not ended gives back at its end: `head-name` of its folder in the git directory of the
 * worktree, `rebase-merge` or, with `git rebase --apply`, `rebase-apply`. Null without a rebase, for `git am` (it keeps no
 * such file) and for a rebase of a detached HEAD.
 */
async function rebasedBranch(gitDir: string): Promise<string | null> {
  for (const state of ['rebase-merge', 'rebase-apply']) {
    const name = (await readFile(join(gitDir, state, 'head-name'), 'utf8').catch(() => '')).trim()
    if (name.startsWith('refs/heads/')) return name.slice('refs/heads/'.length)
  }
  return null
}

/**
 * The worktrees of the repository where a rebase holds a branch, the checkout itself too. git runs once, for the common git
 * directory: the rest is read from the files there, so a repository with a hundred detached worktrees costs no more runs.
 */
async function rebasedWorktrees(checkout: string, run: GitRunner): Promise<{ path: string; branch: string }[]> {
  const line = (text: string): string => text.replace(/\r?\n$/u, '')
  const common = resolve(checkout, line(await run(checkout, ['rev-parse', '--git-common-dir'])))
  // As git names the main worktree in its list: the folder of `.git`, or a git directory that lies elsewhere.
  const main = basename(common) === '.git' ? dirname(common) : common
  const linked = (await readdir(join(common, 'worktrees')).catch(() => [])).map((name) => join(common, 'worktrees', name))
  const found = await Promise.all(
    [common, ...linked].map(async (gitDir) => {
      const branch = await rebasedBranch(gitDir)
      if (branch === null) return []
      if (gitDir === common) return [{ path: main, branch }]
      // `<worktree>/.git`; from the git directory itself with worktree.useRelativePaths.
      const link = line(await readFile(join(gitDir, 'gitdir'), 'utf8').catch(() => ''))
      return link === '' ? [] : [{ path: dirname(resolve(gitDir, link)), branch }]
    }),
  )
  return found.flat()
}

/** The work tree git finds from `folder`: its top folder, its git directory and its HEAD (`refs/heads/<branch>`, or `HEAD` when detached); else null. */
async function workTreeOf(folder: string, run: GitRunner): Promise<{ top: string; gitDir: string; ref: string } | null> {
  const said = await run(folder, ['rev-parse', '--show-toplevel', '--absolute-git-dir', '--symbolic-full-name', 'HEAD']).catch(() => '')
  const [top, gitDir, ref] = said.split(/\r?\n/u)
  return top && gitDir && ref ? { top, gitDir, ref } : null
}

/** A git runner in the form the workflow reader takes: stdout, or a rejection with git's exit code as `code`. */
function readerRun(git: ChangesGit): GitRunner {
  return async (cwd, args) => {
    const read = await git(cwd, args)
    if (read.code === 0) return read.stdout
    const words = read.stderr.trim().split(/\r?\n/u)[0] || `exit code ${String(read.code)}`
    // `killed`, as execFile says it: a git that did not start or was stopped is not asked a second question (gitTimedOut).
    throw Object.assign(new Error(`git ${args[0] ?? ''} failed: ${words}`), { code: read.code, killed: read.code === null })
  }
}

/** `run` that keeps the first failure: the workflow reader takes some as an empty answer, and Changes has to tell them apart. */
function watched(run: GitRunner): { run: GitRunner; failure: () => GitFailure | null } {
  let first: GitFailure | null = null
  return {
    run: (cwd, args) =>
      run(cwd, args).catch((error: unknown) => {
        first ??= { args, code: (error as { code?: unknown }).code, message: (error as Error).message }
        throw error
      }),
    failure: () => first,
  }
}

interface GitFailure {
  args: string[]
  code: unknown
  message: string
}

/**
 * Whether there is a repository for git to find from `folder`: a `.git` in it or above it. git ends with 128 both outside
 * a repository and in one it refuses (another owner), and its words are in the person's language: the folders tell.
 */
async function insideRepository(folder: string): Promise<boolean> {
  let at = await realpath(folder).catch(() => folder)
  for (;;) {
    if (await hasGit(at)) return true
    const above = dirname(at)
    if (above === at) return false
    at = above
  }
}

/**
 * The Ticket's subject in each repository of `checkouts`, in their order; only reads. `platform` is the OS whose paths git
 * prints; `there` tells whether a worktree's folder is still one (hasGit).
 */
export async function ticketSubjects(
  checkouts: readonly SubjectCheckout[],
  ticket: TicketSubjectRef,
  git: ChangesGit,
  platform: NodeJS.Platform = process.platform,
  there: (folder: string) => Promise<boolean> = hasGit,
): Promise<RepoSubject[]> {
  const run = readerRun(git)
  const named = ticket.repos && ticket.repos.length > 0 ? checkouts.filter(({ name }) => ticket.repos!.includes(name)) : checkouts

  const ours = (branch: string): boolean => branchNamesTicket(branch, ticket)

  /** The folder of a worktree whose HEAD is `ref`; null when it is gone. */
  const folderOf = async (path: string, ref: string, checkout: string): Promise<string | null> => {
    if (await there(nativePath(path, platform))) return path
    // Of a submodule or a checkout made with --separate-git-dir git lists the git directory, not the checkout.
    const own = await workTreeOf(checkout, run)
    if (own?.ref === ref && (ref !== 'HEAD' || (await samePlace(own.gitDir, path, platform)))) return own.top
    // Only from a git directory: from a folder left without `.git` git walks up into a repository around it.
    const listed = await workTreeOf(path, run)
    return listed?.ref === ref && (await samePlace(listed.gitDir, path, platform)) ? listed.top : null
  }

  /** The Ticket's worktree; the branch of the `Branch:` line wins. Rejects when git refuses the folder of a rebase. */
  const worktreeOf = async (listed: TicketWorktree[], checkout: string): Promise<TicketWorktree | undefined> => {
    const isNamed = ({ branch }: { branch: string }): boolean => branch === ticket.branch
    const kept = await Promise.all(listed.map(async (entry) => ({ ...entry, path: await folderOf(entry.path, `refs/heads/${entry.branch}`, checkout) })))
    const attached = kept.filter((entry): entry is TicketWorktree => entry.path !== null)
    const sure = ticket.branch ? attached.find(isNamed) : attached[0]
    if (sure) return sure
    const held = (await rebasedWorktrees(checkout, run)).filter(({ branch }) => ours(branch))
    const rebased = held.find(isNamed) ?? (attached[0] ? undefined : held[0])
    const path = rebased ? await folderOf(rebased.path, 'HEAD', checkout) : null
    if (path === null) return attached[0]
    const [head, ref] = (await run(path, ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD'])).split(/\r?\n/u)
    // Another branch was checked out there since: the rebase was left behind, though its files are still in place.
    return ref === 'HEAD' || ref === `refs/heads/${rebased!.branch}` ? { path, branch: rebased!.branch, head: head! } : attached[0]
  }

  const found = await Promise.all(
    named.map(async ({ name, path }): Promise<RepoSubject | null> => {
      const branchSubject = (branch: string, headSha: string): RepoSubject => ({ repo: name, checkout: path, cwd: path, kind: 'branch', branch, head: `refs/heads/${branch}`, headSha })
      const unread = async (message: string): Promise<RepoSubject> => {
        const isThere = await stat(path).then(() => true, () => false)
        return { ...branchSubject(ticket.branch || `${ticket.epic}/${String(ticket.num).padStart(2, '0')}`, ''), error: isThere ? message : `${PROJECT_FOLDER_NOT_FOUND}: ${path}` }
      }

      const list = watched(run)
      const listed = await ticketWorktrees(path, list.run, true, ours).catch(() => [])
      const refused = list.failure()
      if (refused !== null) return refused.code === 128 && !(await insideRepository(path)) ? null : unread(refused.message)
      const worktree = await worktreeOf(listed, path).catch((error: Error) => error)
      if (worktree instanceof Error) return unread(worktree.message)
      if (worktree) return { repo: name, checkout: path, cwd: nativePath(worktree.path, platform), kind: 'worktree', branch: worktree.branch, head: 'HEAD', headSha: worktree.head }

      const like = { epic: ticket.epic, num: ticket.num, branch: ticket.branch ?? null, repo: null, pr: null, repos: [name] }
      const refs = watched(run)
      const [branch] = await ticketBranches([{ name, path }], [like], refs.run)
      if (branch) return branchSubject(branch.branch, branch.head)
      const failure = refs.failure()
      // git has just answered here, so its 128 to `rev-parse --show-toplevel` says there is no work tree: a bare repository.
      return failure === null || (failure.args[0] === 'rev-parse' && failure.code === 128) ? null : unread(failure.message)
    }),
  )
  return found.filter((subject): subject is RepoSubject => subject !== null)
}
