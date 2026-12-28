// What git says of a folder the person picked in "Add project" (worfy-polish ticket 525). "Outside git" is git's own
// answer alone; whatever else stops it — a repository of another user (`dubious ownership`), a worktree whose repository
// is gone, no git on the PATH — is a refusal with git's words, the command it gives included, never "not a repository".
import type { GitRunner } from './store'

/** Why git could not answer, for a person: it completes "git could not read <folder>: ", but for NO_GIT, which stands alone. */
export interface GitRefusal {
  kind: 'refused'
  why: string
}

/** The text of one `git rev-parse` in a folder; empty where git has a repository there but no working tree. */
type Said = { kind: 'said'; text: string } | { kind: 'outside' } | GitRefusal

/**
 * git's answer for a folder in no repository: "not a git repository (or any of the parent directories): .git", "… (or
 * any parent up to mount point …)". With a path after the colon it is a `.git` file that names a repository git cannot
 * find: that folder is a worktree or a submodule, not a plain folder.
 */
const OUTSIDE = /not a git repository(?!: )/iu
/** A bare repository, or the inside of a `.git` folder. */
const NO_WORK_TREE = /must be run in a work tree/iu
/** execFile found no git (runGit, src/main/projects/store.ts). */
const NOT_FOUND = /^spawn git(?:\.exe)? ENOENT$/u
/** It is git that is missing, not the folder. */
const NO_GIT = 'git was not found on this computer. Settings → Health says how to install it.'

/** git's words on one line, without its `fatal:`; the command it gives stays whole at the end. */
function words(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  if (NOT_FOUND.test(text)) return NO_GIT
  const lines = text.split('\n').map((line) => line.trim())
  return lines
    .filter((line) => line !== '')
    .join(' ')
    .replace(/^fatal: /u, '')
}

async function revParse(folder: string, args: readonly string[], git: GitRunner): Promise<Said> {
  try {
    return { kind: 'said', text: await git(['-C', folder, 'rev-parse', ...args]) }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    if (OUTSIDE.test(text)) return { kind: 'outside' }
    if (NO_WORK_TREE.test(text)) return { kind: 'said', text: '' }
    return { kind: 'refused', why: words(error) }
  }
}

/** The root of the working tree `folder` lies in, as git spells it; empty in a repository without one. */
export const topLevelOf = (folder: string, git: GitRunner): Promise<Said> => revParse(folder, ['--show-toplevel'], git)

/** The working tree `folder` lies in: its root (empty in a repository without one) and the repository's `.git` folder. */
export async function workTreeOf(folder: string, git: GitRunner): Promise<{ kind: 'work-tree'; toplevel: string; commonDir: string } | { kind: 'outside' } | GitRefusal> {
  const toplevel = await topLevelOf(folder, git)
  if (toplevel.kind !== 'said') return toplevel
  const commonDir = await revParse(folder, ['--path-format=absolute', '--git-common-dir'], git)
  return commonDir.kind === 'said' ? { kind: 'work-tree', toplevel: toplevel.text, commonDir: commonDir.text } : commonDir
}

/** The refusal of a folder git did not answer about. */
export const couldNotRead = (folder: string, { why }: GitRefusal): string => (why === NO_GIT ? why : `git could not read ${folder}: ${why}`)
