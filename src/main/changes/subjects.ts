// The subject of the Changes screen in part 1 — a Ticket (worfy-changes-view ticket 02; ADR-0110): in each
// repository of the Project, the Ticket's worktree, and without one, the Ticket's branch.
//
// - The worktree: an entry of `git worktree list` whose branch names the Ticket (ticketWorktrees of
//   src/main/workflow/reader.ts, the checkout itself too: with `parallel: single` the Ticket's branch is checked out
//   there). A branch names it as branchNamesTicket says: `<epic>/<NN>` or the one of its `Branch:` line, which wins
//   when both are checked out. Its changes are the work tree's, with what is not committed yet. A worktree whose folder
//   was deleted by hand, still in git's list until `git worktree prune`, is passed over: the branch is read.
// - The branch: a local branch that names the Ticket and is checked out in no folder (ticketBranches of the reader; in a
//   Project over several repositories one branch name stands in each repository the Ticket names, ADR-0104). Its
//   changes are its commits.
//
// A Project over several repositories gives one subject per repository: the repository is the top level of every
// answer of the screen. A repository where the Ticket has neither is left out.
import { realpath, stat } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import { ticketBranches, ticketWorktrees } from '../workflow/reader'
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
  /** The SHA `head` points to now. */
  headSha: string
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

/** The work tree git finds from `folder`, its top folder and its git directory, when `branch` is checked out there; else null. */
async function workTreeOn(branch: string, folder: string, run: (cwd: string, args: string[]) => Promise<string>): Promise<{ top: string; gitDir: string } | null> {
  const said = await run(folder, ['rev-parse', '--show-toplevel', '--absolute-git-dir', '--symbolic-full-name', 'HEAD']).catch(() => '')
  const [top, gitDir, ref] = said.split(/\r?\n/u)
  return top && gitDir && ref === `refs/heads/${branch}` ? { top, gitDir } : null
}

/** A git runner in the form the workflow reader takes: stdout, or a rejection with git's exit code as `code`. */
function readerRun(git: ChangesGit): (cwd: string, args: string[]) => Promise<string> {
  return async (cwd, args) => {
    const read = await git(cwd, args)
    if (read.code === 0) return read.stdout
    throw Object.assign(new Error(`git ${args[0] ?? ''} failed: ${read.stderr.trim() || `exit code ${String(read.code)}`}`), { code: read.code })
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
  const found = await Promise.all(
    named.map(async ({ name, path }): Promise<RepoSubject | null> => {
      const listed = await ticketWorktrees(path, run, true, (branch) => branchNamesTicket(branch, ticket)).catch(() => [])
      const kept = await Promise.all(
        listed.map(async (entry) => {
          if (await there(nativePath(entry.path, platform))) return [entry]
          // Of a submodule or a checkout made with --separate-git-dir git lists the git directory, not the checkout.
          const own = await workTreeOn(entry.branch, path, run)
          if (own !== null) return [{ ...entry, path: own.top }]
          // Only from a git directory: from a folder left without `.git` git walks up into a repository around it.
          const listedDir = await workTreeOn(entry.branch, entry.path, run)
          return listedDir !== null && (await samePlace(listedDir.gitDir, entry.path, platform)) ? [{ ...entry, path: listedDir.top }] : []
        }),
      )
      const worktrees = kept.flat()
      const worktree = worktrees.find((entry) => entry.branch === ticket.branch) ?? worktrees[0]
      if (worktree) return { repo: name, checkout: path, cwd: nativePath(worktree.path, platform), kind: 'worktree', branch: worktree.branch, head: 'HEAD', headSha: worktree.head }
      const like = { epic: ticket.epic, num: ticket.num, branch: ticket.branch ?? null, repo: null, pr: null, repos: [name] }
      const [branch] = await ticketBranches([{ name, path }], [like], run).catch(() => [])
      if (!branch) return null
      return { repo: name, checkout: path, cwd: path, kind: 'branch', branch: branch.branch, head: `refs/heads/${branch.branch}`, headSha: branch.head }
    }),
  )
  return found.filter((subject): subject is RepoSubject => subject !== null)
}
