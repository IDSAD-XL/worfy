// The list of Projects and the active one, kept in `<WORFY_DATA_DIR>/projects.json` (ADR 0005).
// A Project is a git repository, or a folder above several repositories that the Harness knows as
// one Project (ADR-0045: `profile -C <folder>` answers with code 0 and a `_resolved.workspace`).
// worfy only reads the repository, with `git rev-parse` and `git symbolic-ref`, and never writes
// into it: the list, the settings and the data folder of a Project all live under worfy's data root.
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve as resolvePath } from 'node:path'
import { z } from 'zod'
import { CARD_PICTURES_DIR } from '../../shared/images'
import type { ProjectsState, ProjectView } from '../../shared/ipc/projects'
import { harnessScriptEnv, type HarnessScriptEnv, type HarnessScriptEnvSource } from '../harness/script-env'
import { JIRA_DIR } from '../jira/store'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { claudeHome, dataRoot } from '../storage/paths'
import { removeTree } from '../storage/remove'
import { readResolvedProfile } from '../workflow/profile'
import { clearPause, readPaused, writePause } from './pause'
import { realpathOrSelf } from './real-path'
import { ensureProjectSettings } from './settings'
import { couldNotRead, workTreeOf } from './work-tree'
import { PROJECT_ID_HASH_LENGTH, PROJECT_ID_HASH_SUFFIX } from '../../shared/projects/project-id'

const storedProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  path: z.string().min(1),
  /**
   * Only for this Machine: no Linked machine sees it or reaches into it (the Demo project). A list
   * saved before the field reads as before; a Project added without it is written without it.
   */
  localOnly: z.literal(true).optional(),
})
export type StoredProject = z.output<typeof storedProjectSchema>

const projectsFileSchema = z.object({
  projects: z.array(storedProjectSchema),
  activeId: z.string().nullable(),
  /** Removed Projects whose `jira/` is still to be deleted: Windows may hold it open. Tried when the list is next read, and at each add and removal. */
  jiraLeft: z.array(z.string()).optional(),
})
type ProjectsFile = z.output<typeof projectsFileSchema>

/** Runs git with `args`; resolves to trimmed stdout, rejects when git fails. Tests pass a fake. */
export type GitRunner = (args: readonly string[]) => Promise<string>

/** How long one git call may take. */
const GIT_TIMEOUT_MS = 5_000

/**
 * git with the variables of `source` but its GIT_* ones (a GIT_DIR from a hook would point every call at
 * another repository), without optional locks, so not even an index refresh is written, and with its
 * messages in English (LC_ALL=C): work-tree.ts tells a folder outside git by the text.
 */
function execGit(args: readonly string[], source: HarnessScriptEnv): Promise<string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && !key.startsWith('GIT_')) env[key] = value
  }
  env.GIT_OPTIONAL_LOCKS = '0'
  env.LC_ALL = 'C'
  return new Promise((resolve, reject) => {
    execFile('git', args, { env, timeout: GIT_TIMEOUT_MS, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (!error) resolve(stdout.trim())
      else if (error.killed === true) reject(new Error(`git did not answer within ${GIT_TIMEOUT_MS / 1000} s`, { cause: error }))
      else reject(new Error(stderr.trim() || error.message, { cause: error }))
    })
  })
}

/** git with the environment of `source`; when none is found on that PATH, once more with a fresh one. */
export function gitWith(source: HarnessScriptEnvSource): GitRunner {
  return async (args) => {
    try {
      return await execGit(args, await source())
    } catch (error) {
      if (((error as Error).cause as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') throw error
      return execGit(args, await source({ fresh: 'always' }))
    }
  }
}

/**
 * git with worfy's own environment: the list of Projects shows the branches without waiting for the login shell. Where
 * that one has no git, with the environment First run checked: git may be installed since worfy started.
 */
export const runGit: GitRunner = gitWith(async ({ fresh } = {}) => (fresh === undefined ? process.env : harnessScriptEnv()))

/**
 * git of "Add project", with the environment First run checks git in (worfy-polish ticket 525): one row must not say
 * that git works while the dialog finds none. With no git there, the environment is read again, so git installed a
 * moment ago works without a restart of worfy. Also for a command that may start a filter of the repository
 * (`status`, `diff`: git-lfs is often on the PATH of the login shell alone).
 */
export const runGitAsChecked: GitRunner = gitWith(harnessScriptEnv)

/**
 * The folder above several repositories that the Harness knows as one Project, for a folder outside
 * git; null when it knows none. Tests pass a fake.
 */
export type WorkspaceOf = (folder: string) => Promise<string | null>

/**
 * `_resolved.workspace` of `bin/profile -C <folder> --json` of the Harness in the app's Claude home.
 * The script runs with the environment of `env` (src/main/harness/script-env.ts): it is
 * `#!/usr/bin/env node`, and worfy's own PATH from Finder has no node.
 */
export function harnessWorkspaceOf(env: HarnessScriptEnvSource): WorkspaceOf {
  return async (folder) => {
    const read = await readResolvedProfile({ root: folder, claudeHome: claudeHome(), env: await env(), log: () => undefined })
    return read.ok ? read.profile.workspace : null
  }
}

/** Hex characters of the path hash that ends every Project id, and that hash at the end of an id (src/shared/projects/project-id.ts). */
const ID_HASH_LENGTH = PROJECT_ID_HASH_LENGTH
const ID_HASH_PATTERN = new RegExp(`^[0-9a-f]{${ID_HASH_LENGTH}}$`)
const ID_HASH_SUFFIX = PROJECT_ID_HASH_SUFFIX

/**
 * `<folder name>-<sha256(path)[0:8]>`: the Project's id and the name of its data folder. `path` is the
 * root as git (or the Harness) spells it, not the stored path: on Windows git writes `C:/…`, and
 * Project ids saved before the stored path became `C:\…` must stay the same.
 */
export function projectId(repositoryRoot: string): string {
  const hash = createHash('sha256').update(repositoryRoot).digest('hex').slice(0, ID_HASH_LENGTH)
  return `${basename(repositoryRoot) || 'root'}-${hash}`
}

/**
 * The path hash that ends a Project id, or null when the id does not end with one. Unlike the
 * folder-name part, it is always lowercase ASCII, so other parts of main may use it where only
 * such text fits (the host of a Card's address, src/main/cards/protocol.ts).
 */
export function projectIdHash(id: string): string | null {
  return ID_HASH_SUFFIX.exec(id)?.[1] ?? null
}

/** Whether `text` has the form of a Project id and names a folder right in the data root. */
const isProjectId = (text: string): boolean => projectIdHash(text) !== null && !/[\\/]/u.test(text)

/** Whether a text has the form of the hash that ends a Project id. */
export function isProjectIdHash(text: string): boolean {
  return ID_HASH_PATTERN.test(text)
}

export type AddResult =
  | { status: 'added'; project: StoredProject; notice: string | null }
  | { status: 'rejected'; reason: string }

export interface ProjectsChange {
  activeId: string | null
  previousActiveId: string | null
  revision: number
}

type Resolved = { ok: true; root: string; notice: string | null } | { ok: false; reason: string }


export class ProjectStore {
  private loaded: ProjectsFile | undefined
  private revision = 0
  private readonly listeners = new Set<(change: ProjectsChange) => void>()

  /** Does no I/O: the file is read on first use. `gitOfAdd` answers about a folder to add; `git` by default. */
  constructor(
    private readonly root: string,
    private readonly git: GitRunner,
    private readonly workspaceOf: WorkspaceOf,
    private readonly gitOfAdd: GitRunner = git,
  ) {}

  get file(): string {
    return join(this.root, 'projects.json')
  }

  /** The folder for a Project's own data (settings, layout, cards); never inside its repository. */
  dataDir(id: string): string {
    return join(this.root, id)
  }

  private data(): ProjectsFile {
    if (!this.loaded) {
      const saved = readJsonFile(this.file, projectsFileSchema) ?? { projects: [], activeId: null }
      const activeId = saved.projects.some((project) => project.id === saved.activeId) ? saved.activeId : null
      // A list saved on Windows before the paths were resolved holds git's `C:/…` spelling.
      const projects = saved.projects.map((project) => ({ ...project, path: resolvePath(project.path) }))
      // An id names a folder to delete: only one of a form worfy gives, and not of a Project of the list.
      const jiraLeft = (saved.jiraLeft ?? []).filter((id) => isProjectId(id) && !projects.some((project) => project.id === id))
      this.loaded = { projects, activeId, ...this.withoutJira(jiraLeft) }
    }
    return this.loaded
  }

  /** Deletes the Jira view's folder of each removed Project of `ids`: it holds the text of a team (worfy-jira ticket 01). Answers with those still there. */
  private withoutJira(ids: readonly string[]): Pick<ProjectsFile, 'jiraLeft'> {
    const left = ids.filter((id) => {
      try {
        removeTree(join(this.dataDir(id), JIRA_DIR))
        return false
      } catch (error) {
        console.warn(`[projects] the Jira files of ${id} could not be deleted; the next try is when the list is next read or changed`, error)
        return true
      }
    })
    return left.length === 0 ? {} : { jiraLeft: left }
  }

  /** Deletes what `jiraLeft` names and takes it off the list; never throws. */
  private deleteJiraLeft(): void {
    const { projects, activeId, jiraLeft = [] } = this.data()
    this.loaded = { projects, activeId, ...this.withoutJira(jiraLeft) }
    try {
      writeJsonFile(this.file, projectsFileSchema, this.loaded)
    } catch (error) {
      // The file still names folders that are gone: the next start finds nothing to delete there.
      console.warn('[projects] the list could not be written after the Jira files were deleted', error)
    }
  }

  private commit(next: ProjectsFile): void {
    const previousActiveId = this.data().activeId
    writeJsonFile(this.file, projectsFileSchema, next)
    this.loaded = next
    this.changed(previousActiveId)
  }

  /** A new revision, told to every listener. */
  private changed(previousActiveId: string | null): void {
    this.revision += 1
    const change = { activeId: this.data().activeId, previousActiveId, revision: this.revision }
    for (const listener of this.listeners) {
      try {
        listener(change)
      } catch (error) {
        console.error('[projects] a change listener threw', error)
      }
    }
  }

  /**
   * Called after every change of the list, of the active Project or of a Project's pause. This is the event other parts
   * of main subscribe to for "the active Project switched" (compare activeId with previousActiveId).
   * Returns the function that unsubscribes.
   */
  onChange(listener: (change: ProjectsChange) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  list(): readonly StoredProject[] {
    return this.data().projects
  }

  active(): StoredProject | undefined {
    const { projects, activeId } = this.data()
    return projects.find((project) => project.id === activeId)
  }

  find(id: string): StoredProject | undefined {
    return this.data().projects.find((project) => project.id === id)
  }

  /** Like find, but an unknown id is an error. */
  get(id: string): StoredProject {
    const project = this.find(id)
    if (!project) throw new Error(`No Project with id ${id}`)
    return project
  }

  /** Whether the Project is paused now (pause.ts): asked of the disk each time, by whoever is about to start work in it. Never throws. */
  paused(id: string): boolean {
    return readPaused(this.dataDir(id))
  }

  /** Pauses the Project, or lifts its pause; told as a change also when it was so already. An unknown id is an error. */
  setPaused(id: string, paused: boolean): void {
    this.get(id)
    if (paused) writePause(this.dataDir(id))
    else clearPause(this.dataDir(id))
    this.changed(this.data().activeId)
  }

  /** The checked-out branch, `HEAD` when detached, null when git cannot read the repository. */
  async branch(path: string): Promise<string | null> {
    try {
      // symbolic-ref also answers in a repository without commits yet, where rev-parse fails.
      return await this.git(['-C', path, 'symbolic-ref', '--short', '-q', 'HEAD'])
    } catch {
      try {
        return await this.git(['-C', path, 'rev-parse', '--abbrev-ref', 'HEAD'])
      } catch {
        return null
      }
    }
  }

  /** The state for the renderer, with each Project's current branch. */
  async state(): Promise<ProjectsState> {
    return (await this.states()).all
  }

  /**
   * The state for this Machine's windows (`all`) and as a Linked machine sees it (`linked`), from one
   * read of the list. `linked` leaves out the Projects local to this Machine; when the active one is
   * such a Project, the first of the others is active, or none (as after a removal).
   */
  async states(): Promise<{ all: ProjectsState; linked: ProjectsState }> {
    // Read synchronously before the git calls, so the revision matches the list it goes with.
    const { projects, activeId } = this.data()
    const revision = this.revision
    const paused = new Set(projects.filter(({ id }) => this.paused(id)).map(({ id }) => id))
    const views: ProjectView[] = await Promise.all(
      projects.map(async ({ id, name, path }) => ({ id, name, path, branch: await this.branch(path), ...(paused.has(id) ? { paused: true } : {}) })),
    )
    const all = { projects: views, activeId, revision }
    const local = new Set(projects.filter((project) => project.localOnly === true).map((project) => project.id))
    if (local.size === 0) return { all, linked: all }
    const shared = views.filter((project) => !local.has(project.id))
    const linkedActive = activeId !== null && local.has(activeId) ? (shared[0]?.id ?? null) : activeId
    return { all, linked: { projects: shared, activeId: linkedActive, revision } }
  }

  /** Finds the repository root for a folder the user picked. */
  private async resolve(folder: string): Promise<Resolved> {
    try {
      if (!statSync(folder).isDirectory()) return { ok: false, reason: `${folder} is not a folder.` }
    } catch {
      return { ok: false, reason: `${folder} does not exist.` }
    }
    const tree = await workTreeOf(folder, this.gitOfAdd)
    if (tree.kind === 'outside') return this.resolveWorkspace(folder)
    if (tree.kind === 'refused') return { ok: false, reason: couldNotRead(folder, tree) }
    const { toplevel, commonDir } = tree
    if (!toplevel) return { ok: false, reason: `${folder} is not inside a working tree of a git repository.` }

    // A linked worktree shares the main repository's .git folder: its parent is the repository root.
    const root = basename(commonDir) === '.git' ? dirname(commonDir) : toplevel
    let notice: string | null = null
    if (realpathOrSelf(root) !== realpathOrSelf(toplevel)) {
      notice = `${resolvePath(toplevel)} is a worktree of ${resolvePath(root)}; the repository root was added instead.`
    } else if (realpathOrSelf(folder) !== realpathOrSelf(root)) {
      notice = `${realpathOrSelf(folder)} is inside the repository ${resolvePath(root)}; the repository root was added instead.`
    }
    return { ok: true, root, notice }
  }

  /**
   * A folder outside git: a Project over several repositories when the Harness knows it as one
   * (ADR-0045), its common folder as the root; any other is refused.
   */
  private async resolveWorkspace(folder: string): Promise<Resolved> {
    const workspace = await this.workspaceOf(folder).catch(() => null)
    if (workspace === null) {
      return {
        ok: false,
        reason: `${folder} is not a git repository. Choose the folder of a git repository ("git init" in a folder makes it one); a Project over several repositories is connected in the Harness first.`,
      }
    }
    const notice = realpathOrSelf(folder) === realpathOrSelf(workspace) ? null : `${folder} is inside the Project ${resolvePath(workspace)} over several repositories; its folder was added instead.`
    return { ok: true, root: workspace, notice }
  }

  /**
   * Adds the repository that contains `folder` and makes it active (or selects it, if it is already
   * listed). With `keepActive` the active Project stays as it is: an add from a Linked machine does
   * not switch the screens of this Machine (worfy-link ticket 08). With `localOnly` a Project new to
   * the list is only for this Machine (StoredProject.localOnly); one already listed stays as it is.
   */
  async add(folder: string, options: { keepActive?: boolean; localOnly?: boolean } = {}): Promise<AddResult> {
    const resolved = await this.resolve(folder)
    if (!resolved.ok) return { status: 'rejected', reason: resolved.reason }

    const id = projectId(resolved.root)
    // The git calls above awaited; re-read the list now, so a concurrent change is not lost.
    const { projects, activeId } = this.data()
    const existing = projects.find((project) => project.id === id)
    const path = resolvePath(resolved.root)
    const project = existing ?? { id, name: basename(path) || path, path, ...(options.localOnly === true ? { localOnly: true as const } : {}) }

    mkdirSync(this.dataDir(id), { recursive: true })
    ensureProjectSettings(this.dataDir(id))
    // Added again, the Project starts without what its removal should have deleted. Of a Project not in the list it may go before the list is written.
    const jiraLeft = this.withoutJira(this.data().jiraLeft ?? []).jiraLeft?.filter((left) => left !== id) ?? []
    this.commit({ projects: existing ? projects : [...projects, project], activeId: options.keepActive === true ? activeId : id, ...(jiraLeft.length === 0 ? {} : { jiraLeft }) })

    const notice = resolved.notice ?? (existing ? `${project.name} is already in the list.` : null)
    return { status: 'added', project, notice }
  }

  select(id: string): void {
    this.get(id)
    this.commit({ ...this.data(), activeId: id })
  }

  /**
   * Removes the Project from the list; its data folder is kept, but for its Card pictures and its Jira
   * files, which go with the Project (ADR-0120, item 7; worfy-results ticket 07; worfy-jira ticket 01).
   * Jira files that Windows holds open go at the next try, which the list remembers (`jiraLeft`). With `keepActive` the active
   * Project may not be removed (a Linked machine does not switch the screens of this Machine,
   * worfy-link ticket 08): that throws, and nothing changes.
   */
  remove(id: string, options: { keepActive?: boolean } = {}): void {
    this.get(id)
    const { projects, activeId } = this.data()
    if (options.keepActive === true && activeId === id) throw new Error(`${this.get(id).name} is the active Project of this Machine; only its own screen removes it`)
    const rest = projects.filter((project) => project.id !== id)
    // The list first: when it cannot be written, the Project stays with all it has. It names the folder until that is gone.
    const jiraLeft = [...(this.data().jiraLeft ?? []), id]
    this.commit({ projects: rest, activeId: activeId === id ? (rest[0]?.id ?? null) : activeId, jiraLeft })
    this.deleteJiraLeft()
    try {
      removeTree(join(this.dataDir(id), CARD_PICTURES_DIR))
    } catch (error) {
      // The Project is out of the list all the same; a picture a window still holds open (Windows) stays.
      console.warn(`[projects] the Card pictures of ${id} could not be deleted`, error)
    }
  }
}

let shared: ProjectStore | undefined

/** The store of the running app, over dataRoot(). Created on first use; creating it does no I/O. */
export function projectStore(): ProjectStore {
  shared ??= new ProjectStore(dataRoot(), runGit, harnessWorkspaceOf(harnessScriptEnv), runGitAsChecked)
  return shared
}
