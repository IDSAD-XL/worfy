// The branch of a worktree in the middle of a rebase (worfy-polish tickets 389 and 522). While a rebase waits, on a
// conflict or on a step of an interactive one, HEAD is detached: `git worktree list` gives the worktree no branch, though
// the branch is still its own and git gives it back at the end. Everything here is read from files: no git process, no
// write.
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gitDirFromFile } from '../terminal-ai/git-branch'

/** A rebase that has not ended. */
export interface HeldBranch {
  /** The branch it gives back, without `refs/heads/`. */
  branch: string
  /** The commit the branch points to until then: the one from before the rebase. Null when git did not write it down. */
  tip: string | null
}

/** The git directory of the worktree git lists at `path`: of a submodule or a checkout made with `--separate-git-dir` git lists that directory itself. */
async function gitDirOf(path: string): Promise<string | null> {
  const dotGit = join(path, '.git')
  const found = await stat(dotGit).catch(() => null)
  if (found === null) return path
  return found.isDirectory() ? dotGit : gitDirFromFile(await readFile(dotGit, 'utf8').catch(() => ''), path)
}

/**
 * The branch a rebase holds in the worktree git lists at `path` as detached; null without a rebase, for `git am` (it
 * leaves the branch checked out) and for a rebase of a detached HEAD. Ask it only of a worktree listed without a branch:
 * the files of a rebase left behind for another branch stay in place.
 */
export async function rebasedBranch(path: string): Promise<HeldBranch | null> {
  const gitDir = await gitDirOf(path)
  if (gitDir === null) return null
  // `rebase-apply` is the state of `git rebase --apply`.
  for (const state of ['rebase-merge', 'rebase-apply']) {
    const read = async (name: string): Promise<string> => (await readFile(join(gitDir, state, name), 'utf8').catch(() => '')).trim()
    const head = await read('head-name')
    if (head.startsWith('refs/heads/')) return { branch: head.slice('refs/heads/'.length), tip: (await read('orig-head')) || null }
  }
  return null
}
