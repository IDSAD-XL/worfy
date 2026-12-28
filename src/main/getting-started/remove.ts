// Removing the Demo project of Getting started with one button (worfy-onboarding ticket 10; spec,
// decision 7 and R12 "what the removal takes away"). Nothing removes the demo by itself: neither
// Skip, nor Done, nor a restart.
//
// Before anything is asked, the folder of the record `demo` must prove to be the demo worfy made:
//   - it is never the root of a disk, the home folder, a folder that holds the home folder, nor
//     worfy's data folder or a folder inside or above it (protectedReason);
//   - `bin/profile -C <folder> --name` answers `worfy-demo`, and that Profile is the demo's: every gate
//     registry entry of it names this folder (profileIsOurs of demo.ts, the check of its forget()).
// Otherwise the answer is a refusal and nothing is touched. One case has no Profile to ask: a removal
// cut short in step 3 or after it (worfy closed in the middle). When the Harness has no Profile for the
// folder, no gate registry entry of that name is over another one, and the folder still holds the demo's
// repository, the removal goes on without step 3 (profileGone; worfy-polish ticket 454). Then:
//   1. the native dialog with the text of the spec, the folder and the git worktrees elsewhere, which lose
//      their repository; Cancel — nothing;
//   2. the demo's Orchestrator stops, and every Session and Terminal whose folder is inside the demo's,
//      or is a git worktree of its repository elsewhere (worfy-polish ticket 305), is closed and waited
//      for: Windows refuses to delete a folder a process works in, and a worktree is left without its
//      repository. The folder of such a worktree is the person's and stays. Until the
//      removal ends, whether it removed everything or not, the demo's Orchestrator is not opened —
//      neither by main itself nor for a window, whose `orchestrator.open` answers that the project
//      is being removed (keepClosed of src/main/agent/app-orchestrators.ts) — so no Session starts there;
//   3. `project-connect --remove worfy-demo`: the Profile, its gate registry entries, runs/worfy-demo/;
//   4. the Project leaves the list, and its worfy data folder is deleted;
//   5. the record `demo` goes, and steps 2–6 with it; step 1 stays. Before the folder, not after: the
//      Stages of the demo (a window's Pipeline, the marking of the steps) watch the folder while the
//      record names it, and a watched folder is busy on Windows;
//   6. the folder is deleted, tried again after a pause while it stays (on Windows files are let go
//      a moment after their process ends). What stays is named in the answer, with the reason.
// removeUnfinished is the same removal for what a creation cut short left (clearUnfinished of demo.ts).
// Its dialog is asked only when the folder is not as the creation left it or something works in it; the
// worfy data folder stays, since the demo created next at that path takes it up, and there is no record.
// Claude Code's transcripts in ~/.claude/projects stay: they are Claude Code's data, not worfy's.
//
// Everything that reaches outside comes in through RemoveDeps, so the contract test runs it over
// temporary folders (src/main/ipc/getting-started.ts wires the app's).
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, parse, resolve } from 'node:path'
import type { LeavingBrowser } from '../../shared/ipc/browser'
import type { RemoveDemoResult } from '../../shared/ipc/getting-started'
import { isInsidePath } from '../claude-home/registry'
import type { ConnectScript } from '../projects/connect'
import { projectOfFolder } from '../projects/project-of-folder'
import { realpathOrSelf } from '../projects/real-path'
import { removeTree } from '../storage/remove'
import { claudeConfigKey } from '../vendors/claude/project-mcp'
import { DEMO_PROFILE, holdsDemo, profileIsOurs, profileMissing, removeDemoProfile, type ConfirmFolder, type DemoDeps, type DemoQueue, type UnfinishedDemo } from './demo'
import type { GettingStartedState } from './state'

/** How many times a folder is asked to go, with FOLDER_PAUSE_MS between two tries. */
export const FOLDER_TRIES = 5
export const FOLDER_PAUSE_MS = 1000

/** What a confirmation says of the git worktrees elsewhere, with a space after it; empty when there are none. */
const worktreesLose = (worktrees: readonly string[]): string =>
  worktrees.length === 0 ? '' : `Git worktrees of its repository in other folders stop working, and their files stay: ${worktrees.join(', ')}. `

/** The confirmation of the spec, section "Texts (draft)", screen Done, with the git worktrees that lose their repository. */
export function removeConfirmation(folder: string, worktrees: readonly string[]): {
  message: string
  detail: string
} {
  return {
    message: 'Remove the demo project?',
    detail: `worfy closes the demo's Sessions, then deletes the folder ${folder}, and its worfy settings. ${worktreesLose(worktrees)}This cannot be undone.`,
  }
}

/** The question of "Create demo project" before the folder of an unfinished creation goes with what the user put there. */
export function recreateConfirmation(folder: string, worktrees: readonly string[]): { message: string; detail: string } {
  return {
    message: 'Create the demo project again?',
    detail: `worfy was closed before it finished creating the demo in ${folder}. That folder changed since, or a Session or Terminal works in it. worfy closes them, deletes the folder with everything in it, and creates the demo again. ${worktreesLose(worktrees)}This cannot be undone.`,
  }
}

/** «Remove with unsaved changes?» of the window (src/renderer/projects/LeaveQuestion.tsx), when the creation of the demo has to take its Project out of the list. */
export function pagesConfirmation(browsers: readonly LeavingBrowser[]): { message: string; detail: string; buttons: [string, string] } {
  const lines = browsers.map(({ profile, address, unsaved }) => `${profile ?? 'Browser'}${address === null ? '' : `, ${address}`}${unsaved ? '' : ' (the page did not answer, so worfy does not know)'}`)
  return {
    message: 'Remove with unsaved changes?',
    detail: `worfy removes the demo project from the list, which closes its pages. What was typed in ${browsers.length === 1 ? 'this Browser' : 'these Browsers'} may be lost:\n${lines.join('\n')}`,
    buttons: ['Remove and lose the changes', 'Stay'],
  }
}

export interface RemoveDeps {
  /** The user's home folder (os.homedir()). */
  home: string
  /** worfy's data folder (dataRoot()). */
  dataRoot: string
  /** The native dialog; true only for "Confirm". */
  confirm: ConfirmFolder
  profileName: DemoDeps['profileName']
  registeredRepos: DemoDeps['registeredRepos']
  /** `bin/project-connect` of the Harness on the machine. */
  connect: ConnectScript
  projects: {
    find(id: string): unknown
    /** Takes the Project out of the list (its Layout written and forgotten, as `projects.remove` does). */
    remove(id: string): void
    dataDir(id: string): string
  }
  /**
   * Stops the Project's Orchestrator and keeps main from opening it again by itself (a new window,
   * the active Project); the returned function lets go. Held until the removal ends.
   */
  stopOrchestrator: (projectId: string) => () => void
  /** The live Sessions; close() resolves once the Session's processes have exited. */
  sessions: {
    list(): readonly { sessionId: string; cwd: string }[]
    close(sessionId: string): Promise<void>
  }
  /** The Terminals with their folder (null: unknown); close() resolves once the shell has exited. */
  terminals: {
    list(): readonly { key: string; cwd: string | null }[]
    close(key: string): Promise<void>
  }
  state: Pick<GettingStartedState, 'demo' | 'forgetDemo'>
  /** removeTree of src/main/storage/remove.ts when absent. */
  removeTree?: (path: string) => void
  /** Waits between two tries; a timer when absent. */
  wait?: (ms: number) => Promise<void>
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const refused = (reason: string): RemoveDemoResult => ({
  removed: false,
  reason,
})

/** The folder as given and as it is on disk: a link on the way (/tmp, /var on macOS) spells it twice. */
const spellings = (path: string): string[] => [...new Set([path, realpathOrSelf(path)])]

/** Whether `path` is `root` or inside it, by either spelling of each. */
function within(path: string, root: string): boolean {
  return spellings(path).some((one) => spellings(root).some((other) => isInsidePath(one.normalize('NFC'), other.normalize('NFC'))))
}

/**
 * Why `folder` may never be deleted, or null. Each guard has its own reason: the root of a disk, the
 * home folder, a folder that holds it, worfy's data folder or a folder inside or above it.
 */
export function protectedReason(folder: string, places: { home: string; dataRoot: string }): string | null {
  if (!isAbsolute(folder)) return `${folder} is not an absolute path`
  if (spellings(folder).some((one) => parse(one).root === one)) return `${folder} is the root of a disk`
  if (within(folder, places.home) && within(places.home, folder)) return `${folder} is your home folder`
  if (within(places.home, folder)) return `${folder} holds your home folder`
  if (within(folder, places.dataRoot) || within(places.dataRoot, folder)) return `${folder} is worfy's data folder or overlaps it`
  return null
}

/** Why the record's folder is not proven to be the demo worfy made, or null when it is. */
async function notOurs(deps: RemoveDeps, folder: string): Promise<string | null> {
  if (!existsSync(folder)) return `the folder ${folder} is not there`
  let run: { code: number | null; stdout: string }
  try {
    run = await deps.profileName(folder)
  } catch (error) {
    return `bin/profile could not be run: ${messageOf(error)}`
  }
  const name = run.stdout.trim()
  if (run.code !== 0 || name !== DEMO_PROFILE) {
    return `the Harness does not know ${folder} as the demo (bin/profile answers ${run.code === 0 ? `"${name}"` : `exit code ${String(run.code)}`}, not ${DEMO_PROFILE})`
  }
  if (!(await profileIsOurs(deps, { profile: DEMO_PROFILE, path: folder }))) {
    return `the Profile ${DEMO_PROFILE} of the Harness is not tied to ${folder} alone`
  }
  return null
}

/**
 * Whether an earlier removal took the Profile and was cut short before the record went: the Harness has
 * no Profile for the folder, no gate registry entry of that name is over another one, and the folder
 * still holds the demo's repository. An entry over this folder (project-connect was killed before it
 * took it out) stays: the next creation says what to do with it.
 */
async function profileGone(deps: RemoveDeps, folder: string): Promise<boolean> {
  if (!holdsDemo(folder) || !(await profileMissing(deps, folder))) return false
  return (await deps.registeredRepos(DEMO_PROFILE)).length === 0 || (await profileIsOurs(deps, { profile: DEMO_PROFILE, path: folder }))
}

/** The git worktrees of the repository in `folder` that lie outside it and are there: git keeps the place of each in its folder. */
function worktreesElsewhere(folder: string): string[] {
  const kept = join(folder, '.git', 'worktrees')
  if (!existsSync(kept)) return []
  return readdirSync(kept).flatMap((name) => {
    try {
      const worktree = dirname(resolve(kept, name, readFileSync(join(kept, name, 'gitdir'), 'utf8').trim()))
      return existsSync(worktree) && !within(worktree, folder) ? [worktree] : []
    } catch {
      // No place is written: git does not know it either.
      return []
    }
  })
}

/**
 * Whether `cwd` is inside the demo's `folder` or in a git worktree of its repository elsewhere, one removed since
 * included (projectOfFolder). The folder is the record's, so a demo that left the list is found too.
 */
function ofDemo(cwd: string, folder: string): boolean {
  if (within(cwd, folder)) return true
  // A worktree of another repository, one made inside the demo's folder, is not the demo's.
  const repository = claudeConfigKey(realpathOrSelf(cwd))
  if (within(repository, folder) && !within(folder, repository)) return false
  const demo = spellings(folder).map((path) => ({ path }))
  // A memory of its own: this lookup is not over the listed Projects, so the app's must not learn from it.
  return projectOfFolder(demo, cwd, new Map()) !== undefined
}

/** The Sessions and Terminals of the demo in `folder` (ofDemo). Asks git's files, so before the deletion. */
function liveInside(deps: RemoveDeps, folder: string) {
  const inside = (cwd: string | null): boolean => cwd !== null && ofDemo(cwd, folder)
  return {
    sessions: deps.sessions.list().filter((session) => inside(session.cwd)),
    terminals: deps.terminals.list().filter((terminal) => inside(terminal.cwd)),
  }
}

/** Closes every Session and Terminal of the demo in `folder`, and waits for them. */
async function closeInside(deps: RemoveDeps, folder: string): Promise<void> {
  const { sessions, terminals } = liveInside(deps, folder)
  const closing = [...sessions.map((session) => deps.sessions.close(session.sessionId)), ...terminals.map((terminal) => deps.terminals.close(terminal.key))]
  for (const result of await Promise.allSettled(closing)) {
    // Gone already, or not closable: the deletion below says what stays and why.
    if (result.status === 'rejected') console.warn('[getting-started] closing a Session or Terminal of the demo failed', result.reason)
  }
}

/** Why one try failed: the code and the path of the system's error, or its words. */
function whyOf(error: unknown): string {
  const { code, path } = (error ?? {}) as NodeJS.ErrnoException
  return code !== undefined ? `${code}${path !== undefined ? ` on ${path}` : ''}` : messageOf(error)
}

/**
 * Deletes `path`, again after a pause while it stays, FOLDER_TRIES times at most. Null when it is
 * gone; otherwise what stays and why.
 */
async function removeWithRetries(deps: RemoveDeps, path: string): Promise<string | null> {
  const remove = deps.removeTree ?? removeTree
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  let why = 'it is still there'
  for (let attempt = 1; attempt <= FOLDER_TRIES; attempt++) {
    try {
      remove(path)
      if (!existsSync(path)) return null
      why = 'it is still there'
    } catch (error) {
      why = whyOf(error)
    }
    if (attempt < FOLDER_TRIES) await wait(FOLDER_PAUSE_MS)
  }
  let entries = ''
  try {
    entries = `, ${String(readdirSync(path).length)} entries left in it`
  } catch {
    // Not a folder any more, or not readable: the reason says enough.
  }
  return `the folder ${path} stays (${why}${entries})`
}

/**
 * Removes the Demo project after the user confirms (see the top of this file). Never throws: a
 * refusal or what stays is `{ removed: false, reason }`; Cancel is `{ removed: false, reason: null }`.
 */
export async function removeDemo(deps: RemoveDeps): Promise<RemoveDemoResult> {
  try {
    return await removeChecked(deps)
  } catch (error) {
    return refused(`The demo project was not removed: ${messageOf(error) || 'no reason given'}`)
  }
}

async function removeChecked(deps: RemoveDeps): Promise<RemoveDemoResult> {
  const record = deps.state.demo()
  if (record === null) return refused('There is no demo project to remove.')
  const folder = record.path
  const guarded = protectedReason(folder, deps)
  if (guarded !== null) return refused(`worfy does not delete it: ${guarded}.`)
  const gone = await profileGone(deps, folder)
  const foreign = gone ? null : await notOurs(deps, folder)
  if (foreign !== null) return refused(`Nothing was removed: ${foreign}.`)
  if (!(await deps.confirm(folder, worktreesElsewhere(folder)))) return { removed: false, reason: null }
  return held(deps, record.projectId, () => removeConfirmed(deps, record, { profile: !gone, record: true }))
}

/**
 * Removes what a creation that was cut short left in `left.path` (see the top of this file), with the
 * same guards and proof as removeDemo. Asks first unless the folder is `untouched` and nothing works in it.
 */
export async function removeUnfinished(deps: RemoveDeps, left: UnfinishedDemo, untouched: boolean): Promise<RemoveDemoResult> {
  const guarded = protectedReason(left.path, deps)
  if (guarded !== null) return refused(`worfy does not delete it: ${guarded}.`)
  const foreign = await notOurs(deps, left.path)
  if (foreign !== null) return refused(`Nothing was removed: ${foreign}.`)
  const { sessions, terminals } = liveInside(deps, left.path)
  const ask = !untouched || sessions.length > 0 || terminals.length > 0
  if (ask && !(await deps.confirm(left.path, worktreesElsewhere(left.path)))) return { removed: false, reason: null }
  return held(deps, left.projectId, () => removeConfirmed(deps, left, { profile: true, record: false }))
}

/** Runs `removal` with the Orchestrator of the Project stopped and held closed. */
async function held(deps: RemoveDeps, projectId: string | null, removal: () => Promise<RemoveDemoResult>): Promise<RemoveDemoResult> {
  // Held until the folder is gone: a window that opens meanwhile would start the Orchestrator's
  // Session in the folder again.
  const release = projectId === null ? () => undefined : deps.stopOrchestrator(projectId)
  try {
    return await removal()
  } finally {
    release()
  }
}

/**
 * Steps 2–6 of the top of this file, once the user has confirmed. `has.profile`: whether there is a
 * Profile to remove. `has.record`: whether it is the demo of the record, whose data folder and record go.
 */
async function removeConfirmed(deps: RemoveDeps, demo: UnfinishedDemo, has: { profile: boolean; record: boolean }): Promise<RemoveDemoResult> {
  const { path: folder, projectId } = demo
  await closeInside(deps, folder)
  const failed = has.profile ? await removeDemoProfile(deps, DEMO_PROFILE) : null
  if (failed !== null)
    return refused(`The demo's Sessions were closed, but its Profile ${DEMO_PROFILE} could not be removed, so nothing was deleted: ${failed}`)
  if (projectId !== null && deps.projects.find(projectId) !== undefined) deps.projects.remove(projectId)

  const left: string[] = []
  if (has.record && projectId !== null) {
    const data = deps.projects.dataDir(projectId)
    // The data folder of one Project lies inside worfy's data folder, never is it.
    if (within(data, deps.dataRoot) && !within(deps.dataRoot, data)) {
      const stays = await removeWithRetries(deps, data)
      if (stays !== null) left.push(`its worfy settings: ${stays}`)
    } else {
      left.push(`its worfy settings in ${data}, which is not inside ${deps.dataRoot}`)
    }
    deps.state.forgetDemo()
  }
  const stays = await removeWithRetries(deps, folder)
  if (stays !== null) left.unshift(stays)
  if (left.length === 0) return { removed: true }
  return refused(
    `The demo's Sessions, Profile and place in the list were removed, but ${left.join('; ')}. Something may still hold a file there (an editor, a terminal outside worfy): close it, then delete what stays by hand.`,
  )
}

/** One removal at a time: a call while one runs gets that one's answer. It waits for a creation that runs (`queue`). */
export class DemoRemover {
  private running: Promise<RemoveDemoResult> | null = null

  /** `deps` is asked on each removal, so building the remover does no I/O. */
  constructor(
    private readonly deps: (confirm: ConfirmFolder) => RemoveDeps,
    private readonly queue: DemoQueue,
  ) {}

  remove(confirm: ConfirmFolder): Promise<RemoveDemoResult> {
    this.running ??= this.queue.run(() => removeDemo(this.deps(confirm))).finally(() => {
      this.running = null
    })
    return this.running
  }
}
