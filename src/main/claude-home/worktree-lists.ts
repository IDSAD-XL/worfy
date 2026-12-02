// The git worktrees of each Project, listed once while nothing about them changed (worfy-perf ticket 11).
//
// `git worktree list` was started at every read of a Project's Sessions, live Sessions or one transcript. What it
// prints follows from a few small files, so they are read instead (worktreesStamp): the list is asked again when they
// changed, and at least every WORKTREES_KEEP_MS for what they do not tell (a config, a link swapped in the path of a
// worktree, git installed meanwhile). A list that failed is not kept, nor an empty one of a repository with linked
// worktrees (git not found, or a failure read as "not a repository"). Nothing here writes.
import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

/** How long a list is used, though the files it follows from are as they were. */
export const WORKTREES_KEEP_MS = 30_000

/** `read`, or null when the file or folder is not there. Any other error is thrown. */
async function there<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw error
  }
}

/** The repository's common folder, for `gitDir`, the git folder of one checkout: a linked worktree names it in `commondir`. */
async function commonDirOf(gitDir: string): Promise<string> {
  const common = await there(readFile(join(gitDir, 'commondir'), 'utf8'))
  return common === null ? gitDir : resolve(gitDir, common.trim())
}

/**
 * The common git folder of the repository `root` lies in, found the way git finds it: `.git` of the folder or of one
 * above it — a folder, or a file that names the folder (a linked worktree, a submodule) — or a bare repository. Null
 * when there is none.
 */
async function commonGitDir(root: string): Promise<string | null> {
  for (let dir = root; ; dir = dirname(dir)) {
    const dotGit = join(dir, '.git')
    const found = await there(stat(dotGit))
    if (found?.isDirectory() === true) return commonDirOf(dotGit)
    if (found !== null) {
      const named = /^gitdir: (.+?)\s*$/.exec(await readFile(dotGit, 'utf8'))?.[1]
      if (named === undefined) throw new Error(`${dotGit} names no git folder`)
      return commonDirOf(resolve(dir, named))
    }
    if ((await there(stat(join(dir, 'HEAD')))) !== null && (await there(stat(join(dir, 'objects')))) !== null) return dir
    if (dirname(dir) === dir) return null
  }
}

/**
 * Equal while `git worktree list` in `root` prints the same worktrees: the common git folder and, of each folder of
 * its `worktrees/`, the path its `gitdir` file holds. A worktree added or pruned changes the folders; one moved
 * (`git worktree move`) changes only its `gitdir`, not the folder `worktrees/`, so the file is read, not the time of
 * the folder. Null when they cannot be read.
 */
export async function worktreesStamp(root: string): Promise<string | null> {
  try {
    const common = await commonGitDir(resolve(root))
    if (common === null) return 'no repository'
    const linked = join(common, 'worktrees')
    const names = ((await there(readdir(linked))) ?? []).sort()
    const paths = await Promise.all(names.map((name) => there(readFile(join(linked, name, 'gitdir'), 'utf8'))))
    return (paths.some((path) => path !== null) ? LINKED : '') + JSON.stringify([common, names, paths])
  } catch {
    return null
  }
}

/** Starts the stamp of a repository with linked worktrees. */
const LINKED = 'linked '

/** Whether `stamp` (worktreesStamp) names a linked worktree: git then lists at least one path besides any root of the repository. */
export const namesWorktrees = (stamp: string): boolean => stamp.startsWith(LINKED)

interface Kept {
  stamp: string
  /** When the list was asked. */
  at: number
  list: Promise<string[]>
}

/** `lister`, asked again for a root only when its worktreesStamp changed or the list is WORKTREES_KEEP_MS old. */
export class WorktreeLists {
  private readonly kept = new Map<string, Kept>()

  constructor(
    private readonly lister: (root: string) => Promise<string[]>,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** The worktrees of `root`; rejects when they cannot be listed, as the lister does. */
  readonly list = async (root: string): Promise<string[]> => {
    // The stamp first: what changes while git lists is another stamp at the next call.
    const stamp = await worktreesStamp(root)
    const known = this.kept.get(root)
    if (known !== undefined && known.stamp === stamp && this.now() - known.at < WORKTREES_KEEP_MS) return known.list
    const at = this.now()
    const list = this.lister(root)
    if (stamp === null) {
      this.kept.delete(root)
      return list
    }
    // A root nobody asks about any more is dropped here.
    for (const [each, { at: askedAt }] of this.kept) if (at - askedAt >= WORKTREES_KEEP_MS) this.kept.delete(each)
    const kept = { stamp, at, list }
    this.kept.set(root, kept)
    const forget = (): void => {
      if (this.kept.get(root) === kept) this.kept.delete(root)
    }
    list.then((paths) => {
      if (paths.length === 0 && namesWorktrees(stamp)) forget()
    }, forget)
    return list
  }
}
