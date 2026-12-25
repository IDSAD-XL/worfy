// A scheduled run in a Project over several repositories (worfy-polish ticket 342; the Amendments of ADR-0118, item 7,
// and ADR-0005 of 2026-12-23): the Project folder is no git repository, and holds those its Profile names.
//
// - The run's folder `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>/` is a plain folder with a worktree of
//   each repository under the repository's own place in the Project. The Session starts in it, so the neighbours lie as
//   they do for a person.
// - A repository is taken by its place in the Project folder, `apps/web`: a folder there, reached through no link, that is
//   itself the top of a git repository, inside no other of the list and listed once (projectRepositories). The place is
//   what the record keeps; each use walks it again (repositoryRoot), so a record leads nowhere else.
// - One branch name in all: a name taken in one is taken for all. The branch is claimed by an update-ref that fails on
//   one that is there, so only a branch this run made is ever undone.
// - All or nothing: when one repository fails, the worktrees and branches made before it go, and the folder.
// - After the run each repository's worktree goes when it is clean, by the same check as the one of a run in one
//   repository; the folder goes once nothing is left in it.
// - The Project's instructions: Claude Code reads CLAUDE.md (AGENTS.md without one) of every folder above the one it
//   starts in, so the Project's own reaches it. Codex looks up only to the project root, which it finds by `.git`; with
//   none it reads the starting folder alone. A Codex run gets a copy in the run's folder.
import { lstat, mkdir, readdir, readFile, realpath, rmdir, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { INSIDE_ANOTHER, NEEDS_COMMIT, NEEDS_GIT, type SchedulePlace } from '../../shared/schedules/acceptance'
import type { RunRepositoryLine, ScheduledRun } from '../../shared/schedules/schedule'
import type { VendorId } from '../../shared/vendors/vendor'
import { localName } from '../changes/base'
import { removeTreeAsync } from '../storage/remove'
import { profileRunner, readResolvedProfile, type ProfileEnv, type ProfileMissRead, type ProfileRunner, type ResolvedProfile } from '../workflow/profile'
import type { KeptWorktrees, RunWorktrees } from './run'
import { ServerFailed } from './reach'
import { sameSpelling, straightBelow } from './same-folder'

/** Whether a worktree went; `branch kept`: it did, its branch did not. */
export type WorktreeRemoved = boolean | 'branch kept'

/** What of its worktree and branch a line names after `removed`. */
export const namedAfter = (removed: WorktreeRemoved): Partial<Record<'worktree' | 'branch', null>> => (removed === false ? {} : removed === true ? { worktree: null, branch: null } : { worktree: null })

/** A repository of the Project as a run takes it. */
export interface RunRepository {
  /** Its place in the Project folder, with `/`: what its line and every message name. */
  repository: string
  root: string
}

/** What git does in one repository of several (gitWorktrees of run.ts). */
export interface RepositoryGit extends Pick<RunWorktrees, 'isRepository' | 'removeIfClean'> {
  /** Where `root` lies in the repository git finds from it: empty at its top, also before the first commit; null when git finds none. */
  placeInRepository(root: string): Promise<string | null>
  /** The git folder all worktrees of the repository share, by its real path. */
  commonDir(root: string): Promise<string>
  /** The commit a run starts from, after a fetch of the default branch; `offline`: origin could not be reached. */
  startOf(root: string): Promise<{ base: string; offline: boolean }>
  /** Whether the repository has the branch, or lists a worktree at `path`. */
  taken(root: string, branch: string, path: string): Promise<boolean>
  /** Makes the branch at `base`; false when it is there already. */
  claim(root: string, branch: string, base: string): Promise<boolean>
  /** Makes the worktree at `path` on the branch claimed. */
  add(root: string, branch: string, path: string): Promise<void>
  /** Takes back the branch claimed, while it is at `base`, and the worktree at `path` before anybody worked in it. */
  undo(root: string, branch: string, base: string, path: string | null): Promise<void>
}

/** The repositories the Project's Profile names, by their folders; `none`: it names none, for `reason`, else the read failed. */
export type ListedRepositories = { ok: true; paths: readonly string[] } | { ok: false; none: boolean; reason: string }

/** One read of the Profile (readResolvedProfile); `fresh`: with the environment of the scripts taken again. */
type ProfileRead = (fresh: boolean) => Promise<{ ok: true; profile: ResolvedProfile } | ProfileMissRead>

/** The Profile by `read`, asked again, `fresh`, once when the failure points at the environment. */
async function profileBy(read: ProfileRead): ReturnType<ProfileRead> {
  const first = await read(false)
  return !first.ok && first.miss === 'failed' && first.environment ? read(true) : first
}

/** The repositories the Profile names (`_resolved.repos`), by `read`. */
export async function profileRepositories(read: ProfileRead): Promise<ListedRepositories> {
  const answer = await profileBy(read)
  return answer.ok ? { ok: true, paths: answer.profile.repos.map(({ path }) => path) } : { ok: false, none: answer.miss === 'none', reason: answer.reason }
}

/**
 * profileRepositories of the Project at `root`, with the script's environment from `envOf`. No script to run is a failed
 * read here, not a Project without a Profile: the Harness may be back at the next date.
 */
export function readProfileRepositories(root: string, home: string, envOf: (fresh: boolean) => Promise<ProfileEnv>, runner: typeof profileRunner = profileRunner): Promise<ListedRepositories> {
  return profileRepositories(async (fresh) => {
    const env = await envOf(fresh)
    const run: ProfileRunner = (...call) =>
      runner(home, env)(...call).catch((error: unknown) => {
        throw codeOf(error) === 'ENOENT' ? new Error(messageOf(error)) : error
      })
    return readResolvedProfile({ root, claudeHome: home, env, run, log: () => undefined })
  })
}

/** A branch on the server of a remote. */
export interface BasePlace {
  remote: string
  branch: string
}

/**
 * The branches `base`, a `worktree.base`, may stand for in a clone with `remotes`: `origin/develop` and `develop` are the one
 * of origin. `upstream/dev`, with a remote `upstream`, is a branch of origin with that whole name or else `dev` of upstream, in
 * this order (`harness/bin/land` takes the remote alone). Of two remotes that fit, the longer name.
 */
export function basePlaces(base: string, remotes: readonly string[]): [BasePlace, BasePlace?] {
  const own: BasePlace = { remote: 'origin', branch: localName(base) }
  const name = base.trim().replace(/^refs\/remotes\//u, '')
  const [remote] = remotes.filter((each) => name.startsWith(`${each}/`) && name.length > each.length + 1).sort((a, b) => b.length - a.length)
  if (remote === undefined || remote === 'origin') return [own]
  const other: BasePlace = { remote, branch: name.slice(remote.length + 1) }
  // Written in full it is that remote's, and no branch of origin.
  return name === base.trim() ? [own, other] : [other]
}

/**
 * The branch a run in the Project of one repository at `root` starts from by its Profile (worfy-polish ticket 430):
 * `worktree.base` as it is written, which basePlaces reads by the remotes of the clone; null when the Profile names no
 * branch, and where there is no Profile, no Harness among them. Rejects when the Profile is there and could not be read:
 * which branch it names is then not known.
 */
export async function readBaseBranch(root: string, home: string, envOf: (fresh: boolean) => Promise<ProfileEnv>, runner: typeof profileRunner = profileRunner): Promise<string | null> {
  const answer = await profileBy(async (fresh) => {
    const env = await envOf(fresh)
    return readResolvedProfile({ root, claudeHome: home, env, run: runner(home, env), log: () => undefined })
  })
  if (!answer.ok) {
    if (answer.miss === 'none') return null
    throw new Error(`the Profile, which may name the branch to start from, could not be read: ${answer.reason}`)
  }
  const base = answer.profile.mainBranch?.trim() ?? ''
  return localName(base) === '' ? null : base
}

/** The repositories of a run, or why there is no run: `gone` — the Project has none to run in, and its Schedule pauses. */
export type FoundRepositories = { ok: true; repositories: RunRepository[] } | { ok: false; gone: boolean; reason: string }

/** The worktrees of a run, as its line keeps them. */
export type RunPlaces = Pick<ScheduledRun, 'worktree' | 'branch'> & { repositories: RunRepositoryLine[] }

/** What a run over several repositories does with them. */
export interface SeveralWorktrees {
  /** The repositories of the Project folder at `root`, each checked. Never rejects. */
  repositories(root: string): Promise<FoundRepositories>
  /** Makes the worktrees under `name` or the next free one; rejects with the repository that failed, and leaves nothing then. */
  make(root: string, repositories: readonly RunRepository[], name: { path: string; branch: string }, vendor: VendorId): Promise<RunPlaces & { worktree: string; branch: string }>
  /** Removes each clean worktree with its branch, and the run's folder once it is empty; answers what is left. Never rejects. */
  removeIfClean(root: string, places: RunPlaces): Promise<RunPlaces>
}

/** How many names a run tries: `-2` … `-20`, as in one repository. */
const NAME_TRIES = 20

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code
const isThere = async (path: string): Promise<boolean> => (await lstat(path).catch(() => null)) !== null

/** The folder of the place `repository` under `folder`. */
export const placeIn = (folder: string, repository: string): string => join(folder, ...repository.split('/'))

/**
 * The top of the repository at the place `repository` of the Project folder `root`. Throws when the place is none
 * inside it, when a folder on the way is a link or no folder, and when it holds no `.git` of its own.
 */
export async function repositoryRoot(root: string, repository: string): Promise<string> {
  const parts = repository.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..' || part !== basename(part))) throw new Error(`${repository} is no place in the Project folder`)
  let folder = root
  for (const part of parts) {
    folder = join(folder, part)
    const found = await lstat(folder).catch(() => null)
    if (found === null) throw new Error(`${repository}: ${folder} is not there`)
    // A Windows junction is a link to lstat as well.
    if (found.isSymbolicLink()) throw new Error(`${repository}: ${folder} is a link`)
    if (!found.isDirectory()) throw new Error(`${repository}: ${folder} is no folder`)
  }
  const dotGit = await lstat(join(folder, '.git')).catch(() => null)
  if (dotGit?.isDirectory() !== true && dotGit?.isFile() !== true) throw new Error(`${repository} is not the top of a git repository`)
  return folder
}

/** The place of `path` in the Project folder `root`, '' for the folder itself; links above the folder are taken as given. */
async function placeOf(root: string, path: string): Promise<string> {
  const real = await realpath(root)
  let found: string[] | null = null
  const below: string[] = []
  // The outermost folder that is the Project's: a link inside it that leads back to it stays on the way, and is refused.
  for (let at = resolve(path); ; at = dirname(at)) {
    const here = await realpath(at).catch(() => null)
    if (here !== null && sameSpelling(here, real)) found = [...below]
    if (dirname(at) === at) break
    below.unshift(basename(at))
  }
  if (found === null) throw new Error(`${path} is outside the Project folder`)
  return found.join('/')
}

/** The repositories at `paths`, each by its place; throws with the one that is refused. '' alone: the Project folder itself. */
async function projectRepositories(git: RepositoryGit, root: string, paths: readonly string[]): Promise<RunRepository[]> {
  const found: (RunRepository & { common: string })[] = []
  for (const path of paths) {
    const repository = await placeOf(root, path)
    if (repository === '') throw new Error('its Profile names the Project folder itself beside other repositories')
    const folder = await repositoryRoot(root, repository)
    if (!(await git.isRepository(folder))) throw new Error(`${repository} is not a git repository with a commit`)
    const common = await git.commonDir(folder).catch((error: unknown) => {
      throw new Error(`${repository}: ${messageOf(error)}`)
    })
    const twin = found.find((each) => sameSpelling(each.common, common))
    if (twin !== undefined) throw new Error(`${repository} is the same repository as ${twin.repository}`)
    found.push({ repository, root: folder, common })
  }
  // The worktree of one inside another's would be a new file of that one: never clean.
  for (const inner of found) {
    const outer = found.find((each) => inner.repository.startsWith(`${each.repository}/`))
    if (outer !== undefined) throw new Error(`${inner.repository} lies inside ${outer.repository}`)
  }
  return found.map(({ repository, root: folder }) => ({ repository, root: folder }))
}

/** What the run's folder gets for Codex, and the first of the Project's files it is taken from. */
const INSTRUCTIONS = [
  { name: 'AGENTS.override.md', from: ['AGENTS.override.md'] },
  { name: 'AGENTS.md', from: ['AGENTS.md', 'CLAUDE.md'] },
] as const

/** The Project's instructions by the name Codex reads them under; an empty file counts as none, as for Codex. */
async function instructionsOf(root: string): Promise<{ name: string; text: Buffer }[]> {
  const found: { name: string; text: Buffer }[] = []
  for (const { name, from } of INSTRUCTIONS) {
    for (const file of from) {
      const text = await readFile(join(root, file)).catch((error: unknown) => {
        if (codeOf(error) === 'ENOENT') return null
        throw new Error(`the Project's ${file} could not be read: ${messageOf(error)}`)
      })
      if (text === null || text.toString('utf8').trim() === '') continue
      found.push({ name, text })
      break
    }
  }
  return found
}

/**
 * Removes the copies of the Project's instructions from the run's folder, each while it is the text of the Project's file.
 */
// shortcut: a copy is told by the Project's file as it is now, so an edit of that file during the run keeps the run's
// folder until Remove worktree; keep a hash on the run's line when that happens to anyone.
async function dropInstructions(root: string, folder: string): Promise<void> {
  for (const { name, text } of await instructionsOf(root).catch(() => [])) {
    const copy = join(folder, name)
    if ((await lstat(copy).catch(() => null))?.isFile() !== true) continue
    if ((await readFile(copy).catch(() => null))?.equals(text) === true) await unlink(copy).catch(() => undefined)
  }
}

/** Removes the run's folder and those between it and the worktrees, each while it is empty; no link (on Windows an rmdir takes a junction) and nothing behind one. */
async function dropEmpty(folder: string, repositories: readonly { repository: string }[]): Promise<void> {
  const between = new Set<string>([folder])
  for (const { repository } of repositories) {
    for (let at = dirname(placeIn(folder, repository)); at.length > folder.length; at = dirname(at)) between.add(at)
  }
  for (const each of [...between].sort((a, b) => b.length - a.length)) if (await straightBelow(dirname(folder), each)) await rmdir(each).catch(() => undefined)
}

/** What is left of the run in its folder, by what `repositories` still name: a worktree among them keeps the folder on the line, gone or not, for Remove worktree. */
async function left(folder: string | null, branch: string | null, repositories: RunRepositoryLine[]): Promise<RunPlaces> {
  return {
    worktree: folder !== null && (repositories.some((each) => each.worktree !== null) || (await isThere(folder))) ? folder : null,
    branch: repositories.some((each) => each.branch !== null) ? branch : null,
    repositories,
  }
}

/** The worktrees of a run over several repositories, by `git`; `listed` reads the Project's repositories at each start. */
export function severalWorktrees({ git, listed }: { git: RepositoryGit; listed: (root: string) => Promise<ListedRepositories> }): SeveralWorktrees {
  /**
   * Runs `work` in every repository at once and waits for all; throws with the first that failed, by its name. A ServerFailed
   * only when nothing but the servers failed: any other failure is named before it.
   */
  const inEach = async <T>(repositories: readonly RunRepository[], work: (each: RunRepository) => Promise<T>): Promise<T[]> => {
    const done = await Promise.allSettled(repositories.map(work))
    const failures = done.flatMap((each, n) => (each.status === 'fulfilled' ? [] : [{ reason: each.reason as unknown, repository: repositories[n]?.repository ?? '' }]))
    const failure = failures.find(({ reason }) => !(reason instanceof ServerFailed)) ?? failures[0]
    if (failure !== undefined) {
      const words = `${failure.repository}: ${messageOf(failure.reason)}`
      throw failure.reason instanceof ServerFailed ? new ServerFailed(words) : new Error(words)
    }
    return done.flatMap((each) => (each.status === 'fulfilled' ? [each.value] : []))
  }

  return {
    repositories: async (root) => {
      const none = `${root} is not a git repository`
      // With a `.git` of its own it is a Project of one repository, without a commit or broken: no other is looked for.
      if ((await lstat(root).catch(() => null)) === null || (await isThere(join(root, '.git')))) return { ok: false, gone: true, reason: none }
      try {
        const read = await listed(root)
        if (!read.ok) return read.none ? { ok: false, gone: true, reason: `${none}, and its Profile names no repositories: ${read.reason}` } : { ok: false, gone: false, reason: read.reason }
        if (read.paths.length === 0) return { ok: false, gone: true, reason: `${none}, and its Profile names no repositories` }
        // The Profile of a Project of one repository names the Project folder.
        const [only] = read.paths
        if (read.paths.length === 1 && only !== undefined && (await placeOf(root, only).catch(() => null)) === '') return { ok: false, gone: true, reason: none }
        return { ok: true, repositories: await projectRepositories(git, root, read.paths) }
      } catch (error) {
        return { ok: false, gone: false, reason: messageOf(error) }
      }
    },

    make: async (root, repositories, name, vendor) => {
      const starts = await inEach(repositories, (each) => git.startOf(each.root))
      const instructions = vendor === 'codex' ? await instructionsOf(root) : []
      const all = repositories.map((each, n) => ({ ...each, base: starts[n]?.base ?? '', offline: starts[n]?.offline === true }))
      for (let n = 1; n <= NAME_TRIES; n++) {
        const suffix = n === 1 ? '' : `-${n}`
        const folder = `${name.path}${suffix}`
        const branch = `${name.branch}${suffix}`
        if ((await isThere(folder)) || (await inEach(repositories, (each) => git.taken(each.root, branch, placeIn(folder, each.repository)))).includes(true)) continue
        await mkdir(dirname(folder), { recursive: true })
        // Not recursive: a folder somebody made meanwhile is not the run's.
        const mine = await mkdir(folder).then(
          () => true,
          (error: unknown) => {
            if (codeOf(error) === 'EEXIST') return false
            throw error
          },
        )
        if (!mine) continue
        /** What this name made, to be taken back: the branch, and the worktree once git was asked for it. */
        const made: { root: string; repository: string; base: string; path: string | null }[] = []
        /** Takes back what this name made; answers what could not be. */
        const undo = async (): Promise<string> => {
          const stays: string[] = []
          for (const each of made.toReversed()) {
            await git.undo(each.root, branch, each.base, each.path).catch((error: unknown) => stays.push(`${each.repository} keeps ${branch}: ${messageOf(error)}`))
          }
          await dropInstructions(root, folder)
          await dropEmpty(folder, repositories)
          if (await isThere(folder)) stays.push(`${folder} is not empty`)
          return stays.length === 0 ? '' : ` (${stays.join('; ')})`
        }
        try {
          let claimed = true
          for (const { root: at, repository, base } of all) {
            claimed = await git.claim(at, branch, base).catch((error: unknown) => {
              throw new Error(`${repository}: ${messageOf(error)}`)
            })
            if (!claimed) break
            made.push({ root: at, repository, base, path: null })
          }
          if (!claimed) {
            await undo()
            continue
          }
          for (const each of made) {
            each.path = placeIn(folder, each.repository)
            await git.add(each.root, branch, each.path).catch((error: unknown) => {
              throw new Error(`${each.repository}: ${messageOf(error)}`)
            })
          }
          for (const { name: file, text } of instructions) await writeFile(join(folder, file), text, { flag: 'wx' })
        } catch (error) {
          throw new Error(`${messageOf(error)}${await undo()}`, { cause: error })
        }
        return {
          worktree: folder,
          branch,
          repositories: all.map(({ repository, base, offline }) => ({ repository, worktree: placeIn(folder, repository), branch, base, ...(offline ? { offline: true as const } : {}), pr: null })),
        }
      }
      throw new Error(`every name of ${name.branch} is taken`)
    },

    removeIfClean: async (root, places) => {
      const { worktree: folder, branch } = places
      const repositories = await Promise.all(
        places.repositories.map(async (each) => {
          if (each.worktree === null || each.branch === null) return each
          const at = await repositoryRoot(root, each.repository).catch(() => null)
          return at === null ? each : { ...each, ...namedAfter(await git.removeIfClean(at, { path: each.worktree, branch: each.branch, base: each.base })) }
        }),
      )
      if (folder !== null) {
        // With a worktree left the copies stay with it, for the Session a person resumes there.
        if (repositories.every((each) => each.worktree === null)) await dropInstructions(root, folder)
        await dropEmpty(folder, repositories)
      }
      return left(folder, branch, repositories)
    },
  }
}

/**
 * Where a run of the Project at `root` would work now, for the Accept of its Schedule (worfy-polish ticket 343): the two
 * looks a run takes at its start (ScheduledRuns.begin), so what is accepted here is what a run finds. The error of a
 * Project over several repositories names the one that is missing; of a folder that is no repository a run can take and
 * names none, it says what git finds there. Never rejects.
 */
export async function schedulePlace(git: Pick<RepositoryGit, 'isRepository' | 'placeInRepository'>, several: Pick<SeveralWorktrees, 'repositories'>, root: string): Promise<SchedulePlace> {
  if (await git.isRepository(root)) return { ok: true, repositories: [] }
  const found = await several.repositories(root)
  if (found.ok) return { ok: true, repositories: found.repositories.map(({ repository }) => repository) }
  if (!found.gone) return { ok: false, error: `A run cannot work in this project: ${found.reason.replace(/\.$/u, '')}.` }
  const at = await git.placeInRepository(root)
  if (at === null) return { ok: false, error: NEEDS_GIT }
  return { ok: false, error: at === '' ? NEEDS_COMMIT : INSIDE_ANOTHER }
}

/** The first git repository in `folder`, at any depth, a bare one too; null when there is none. Links are not followed. */
async function repositoryBelow(folder: string): Promise<string | null> {
  const entries = await readdir(folder, { withFileTypes: true })
  const names = new Set(entries.map((entry) => entry.name))
  if (names.has('.git') || ['HEAD', 'objects', 'refs'].every((name) => names.has(name))) return folder
  for (const entry of entries) {
    const found = entry.isDirectory() ? await repositoryBelow(join(folder, entry.name)) : null
    if (found !== null) return found
  }
  return null
}

/**
 * Remove worktree of a run over several repositories, after the person confirmed it: each worktree left goes as the one of
 * a run in one repository does (KeptWorktrees.removeKept), and then the run's folder with what else lies in it. One that
 * refuses does not hide the others: `refused` names it with its reason, and it stays on the line. A repository somebody made
 * in the folder is never removed.
 */
export async function removeKeptRepositories(worktrees: KeptWorktrees, root: string, folder: string, line: RunPlaces): Promise<{ places: RunPlaces; refused: string[] }> {
  const refused: string[] = []
  const repositories: RunRepositoryLine[] = []
  for (const each of line.repositories) {
    if (each.worktree === null) {
      repositories.push(each)
      continue
    }
    // The errors of repositoryRoot name the repository themselves.
    let named = false
    try {
      // Only what a run makes: ADR-0005 lets worfy touch no other worktree or branch.
      if (!sameSpelling(resolve(each.worktree), resolve(placeIn(folder, each.repository)))) throw new Error(`${each.worktree} is not a worktree of this run`)
      if (!(await straightBelow(folder, each.worktree))) throw new Error(`a link leads to ${each.worktree} from ${folder}`)
      if (each.branch !== null && !each.branch.startsWith('schedule/')) throw new Error(`${each.branch} is not a branch of a scheduled run`)
      named = true
      const at = await repositoryRoot(root, each.repository)
      named = false
      const { branchRemoved } = await worktrees.removeKept(at, { path: each.worktree, branch: each.branch, base: each.base })
      repositories.push({ ...each, worktree: null, branch: branchRemoved ? null : each.branch })
    } catch (error) {
      refused.push(named ? messageOf(error) : `${each.repository}: ${messageOf(error)}`)
      repositories.push(each)
    }
  }
  await dropEmpty(folder, line.repositories)
  if (refused.length === 0 && (await isThere(folder))) {
    try {
      const own = await repositoryBelow(folder)
      if (own !== null) throw new Error(`${own} is a git repository the run did not get from the Project: move it first`)
      await removeTreeAsync(folder)
    } catch (error) {
      refused.push(messageOf(error))
    }
  }
  return { places: await left(folder, line.branch, repositories), refused }
}
