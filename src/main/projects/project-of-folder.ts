// The Project of a folder: the one lookup of main (worfy-polish 292 and 296). A Session's cwd is in the Project whose
// root holds it, or is a git worktree of the Project's repository that lies elsewhere. Which places still go by the path
// alone, and why, is in the result section of the Ticket worfy-polish 296.
//
// One module, so one memory of removed worktrees for every place that asks. It starts no process and imports no feature
// of the app, so every module of main can import it without a cycle.
import { existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { isInsidePath } from '../claude-home/project-dir'
import { claudeConfigKey, gitRootOf } from '../vendors/claude/project-mcp'
import { realpathOrSelf } from './real-path'

/** What the lookup needs of a Project: its root. */
interface Rooted {
  readonly path: string
}

/**
 * A path in the spelling on disk (the native realpath, as git prints a Project root): a `cwd` in an
 * 8.3 short name, through a `subst` drive or in another letter case finds the Project it is in.
 * A path no realpath can read stays as resolved.
 */
const onDisk = (path: string): string => realpathOrSelf(resolve(path))

/**
 * The Project whose root is `cwd` or holds it (a worktree inside the repository); of nested
 * Projects, the deepest one. By the path alone: projectOfFolder finds a worktree outside the root too.
 */
export function projectForCwd<P extends Rooted>(projects: readonly P[], cwd: string): P | undefined {
  const folder = onDisk(cwd)
  let best: { project: P; depth: number } | undefined
  for (const project of projects) {
    const root = onDisk(project.path)
    if (folder !== root && !folder.startsWith(root.endsWith(sep) ? root : root + sep)) continue
    if (best === undefined || root.length > best.depth) best = { project, depth: root.length }
  }
  return best?.project
}

/** A folder outside every root that was found in a Project through its git files. */
interface FoundWorktree {
  /** The root of the Project. */
  project: string
  /** The folder as the disk had it, and the root of the worktree that held it. */
  folder: string
  worktree: string
  /** The text of the worktree's `.git` file. */
  link: string
}

/** The folders found through their git files, by the cwd they were asked for with. */
export type WorktreeMemory = Map<string, FoundWorktree>

/** The memory of the whole app. */
const foundWorktrees: WorktreeMemory = new Map()

/**
 * Whether another repository stands now where `found` was: in the worktree's own folder, not above it. While the worktree
 * itself is there, a repository made inside it changes nothing, as one inside a Project's root does not.
 */
function isAnotherRepository(found: FoundWorktree): boolean {
  if (gitRootOf(found.worktree)?.link === found.link) return false
  const now = gitRootOf(found.folder)
  return now !== null && isInsidePath(now.root, found.worktree)
}

/**
 * The Project of a Session's folder: the one that holds it, else the one whose repository the folder is a linked git
 * worktree of (worfy-polish 292), much as the canvas tools of the Session find it (projectOfSession,
 * src/main/mcp/canvas-server.ts). For a Project over several repositories (ADR-0018) that is a worktree of any of them:
 * the repository lies inside the Project's root. The common git folder is read from the worktree's own files
 * (claudeConfigKey), not asked of git: a message waits for the answer, both Vendors read the Habits synchronously, and
 * a list asks for each of its Sessions. The two differ for a worktree of a submodule: its common folder lies inside the
 * repository that holds the submodule, so this gives that Project, as for the submodule itself, and the canvas tools
 * give none.
 *
 * A worktree removed while its Session lives takes its git files along, and Masking must not go off with them: where
 * both searches give nothing, the Project found for the folder before answers, while it is listed and until another
 * repository is made in that folder. A folder made there again without git files keeps the Project: `git worktree
 * remove` may leave files behind, and a Session that lives on writes into it. A cwd that is a symbolic link leading to
 * another folder now is forgotten too. The memory is this process's own: after a restart of worfy the folder of a removed
 * worktree is in no Project. Resume refuses a Session whose folder is gone (resumeVerdict, src/main/agent/resume.ts); in
 * a folder left behind or made again without git files it goes on, without its Project. What masks it there, and a live
 * Session whose Project left the list, is appSessionMasking's (src/main/agent/app-registry.ts).
 *
 * With `own`, a memory of the caller's, only that one is written; the app's is read where `own` knows nothing. A lookup
 * over more than the listed Projects gives one (worfy-polish 301): what it finds must not change the answer of others.
 */
export function projectOfFolder<P extends Rooted>(projects: readonly P[], cwd: string, own: WorktreeMemory = foundWorktrees): P | undefined {
  const holds = projectForCwd(projects, cwd)
  if (holds !== undefined) return holds
  const folder = realpathOrSelf(cwd)
  const linked = projectForCwd(projects, claudeConfigKey(folder))
  if (linked !== undefined) {
    const git = gitRootOf(folder)
    if (git !== null && git.link !== null) own.set(cwd, { project: linked.path, folder, worktree: git.root, link: git.link })
    return linked
  }
  const found = own.get(cwd) ?? foundWorktrees.get(cwd)
  if (found === undefined) return undefined
  const movedLink = folder !== found.folder && existsSync(folder)
  if (movedLink || isAnotherRepository(found)) {
    own.delete(cwd)
    return undefined
  }
  return projects.find((project) => project.path === found.project)
}
