// The app's Session registry. Each Session runs on its Vendor's driver (worfy-multi-vendor ticket 23):
// Claude Code's (src/main/vendors/claude/session.ts, the fake agent under WORFY_AGENT=fake) or
// Codex's (src/main/vendors/codex/session.ts, the fake app-server under WORFY_CODEX=fake). The
// Orchestrator's Sessions run on the Project's defaultVendor (app-orchestrators.ts, ticket 37).
//
// The driver never imports this module (test/contract/vendor-imports.test.ts): what the fake agent
// needs from the registry — whether a Session runs unattended — is wired here, where the registry
// is made.
//
// The observer of the turns' cost (turn-cost.ts, worfy-assistant ticket 27) is attached as the registry is made, so the
// cost of every turn of every Session of the app reaches the Assistant's usage ledger, the first one too. So is the
// journal of the Sessions' states (session-states.ts, worfy-agent-turn ticket 02): it hears the first Session too.
//
// The registry's watcher of live-sessions.json (live-sessions.ts, worfy-continuity ticket 03) is made with it and
// stops before it closes the Sessions at quit, so the file keeps the Sessions the quit cut off.
//
// Every Session of the registry masks its messages (worfy-prompt-privacy ticket 03, appSessionMasking), and the tables
// of Sessions without history left are pruned once, as the registry is made (pruneMaskingTables), with the masked copies of
// their attached files.
import { app } from 'electron'
import { messageHabits } from '../../shared/habits'
import { CATEGORIES, enabledCategories, LEVELS } from '../../shared/masking/categories'
import type { ReadMaskingSettings } from '../../shared/masking/unreadable'
import { DEFAULT_MASKING } from '../../shared/projects/action-templates'
import { isArchived } from '../../shared/layout/types'
import type { AutoApprovalMode } from '../../shared/settings/app-settings'
import { appHabitStore, type HabitStore } from '../habits/store'
import { layoutStore } from '../layout/store'
import { dropMaskedCopies, maskedCopiesDir, waitingMessages } from '../masking/copies'
import { appMaskingStore, sessionHistoryLeft, type HistoryHomes, type MaskedNode, type MaskingStore } from '../masking/store'
import { exposeBrowserToolsToFakeAgent } from '../mcp/browser-server'
import { projectForCwd, projectOfFolder } from '../projects/project-of-folder'
import { projectMaskingSettings, writeProjectWords } from '../projects/settings'
import { projectStore, type StoredProject } from '../projects/store'
import { autoApprovalMode } from '../settings/store'
import { dataRoot } from '../storage/paths'
import { claudeHomes, codexHomes, homesKnown } from '../storage/vendor-homes'
import { vendorDriver } from '../vendors/registry'
import { maskedCopiesDir } from './attachments'
import { makeGuardLogFolder } from './guard-log'
import { LiveSessions } from './live-sessions'
import { SessionRegistry, type SessionApprovesAll, type SessionHabits } from './session'
import type { SessionMasking } from './session/masking'
import { journalSessionStates, type SessionStatesJournal } from './session-states'
import { turnCostObserver } from './turn-cost'
import { QUIET_LOOK_MS, type QuietWatch } from './session/quiet-signs'

/** Whether the Session `sessionId` of `registry` runs unattended now, as its launch says; false for a Session it does not hold. */
export function unattendedIn(registry: Pick<SessionRegistry, 'get'>, sessionId: string): boolean {
  try {
    return registry.get(sessionId).unattended
  } catch {
    return false
  }
}

/**
 * Under WORFY_AGENT=fake, the Browser tools a Session would call, in main for an e2e run to call
 * (test/e2e/browser-mcp.spec.ts): the fake agent calls no MCP tool. A Session of `registry` that
 * runs unattended gets them in Autopilot mode, as a real Session's server would be made.
 */
export function exposeBrowserToolsForFakeAgent(
  registry: Pick<SessionRegistry, 'get'>,
  env: NodeJS.ProcessEnv = process.env,
  expose: (unattended: (sessionId: string) => boolean) => void = exposeBrowserToolsToFakeAgent,
): void {
  if (env.WORFY_AGENT === 'fake') expose((sessionId) => unattendedIn(registry, sessionId))
}

/**
 * The e2e tests' seam (worfy-stuck-agents ticket 06): with WORFY_QUIET_MARK_MS a whole number of ms above zero, in a
 * build that is not packaged, a turn is marked quiet after that long without a sign of life, looked at as often —
 * seconds, not the 10 minutes of QUIET_MARK_MS. The app's own watch without it.
 */
export function quietMarkSeam(env: NodeJS.ProcessEnv, packaged: boolean): Partial<QuietWatch> {
  const given = env.WORFY_QUIET_MARK_MS
  if (packaged || given === undefined || !/^[1-9]\d*$/u.test(given)) return {}
  const markMs = Number(given)
  return { markMs, lookMs: Math.min(markMs, QUIET_LOOK_MS) }
}

/**
 * What masks no less than either: the categories and own words of both, by the name of the stronger level. For a Session
 * whose Project left the list while another one holds the folder too.
 */
function maskedByBoth(one: ReadMaskingSettings, other: ReadMaskingSettings): ReadMaskingSettings {
  const ownWordsLost = one.ownWordsLost ?? other.ownWordsLost
  const both = [one, other].map((each) => ({ mode: each.mode, on: enabledCategories(each.level, each.categories) }))
  return {
    level: LEVELS.indexOf(other.level) > LEVELS.indexOf(one.level) ? other.level : one.level,
    categories: Object.fromEntries(CATEGORIES.map((category) => [category, both.some(({ on }) => on.has(category))])),
    // Detect only holds when neither of them, with a category on, masks.
    mode: both.some(({ mode, on }) => mode !== 'detect' && on.size > 0) ? 'mask' : 'detect',
    ownWords: [...new Set([...(one.ownWords ?? []), ...(other.ownWords ?? [])])],
    ...(ownWordsLost === undefined ? {} : { ownWordsLost }),
  }
}

/**
 * The Masking of the app's Sessions (worfy-prompt-privacy ticket 03): the settings of the Project a Session's cwd is
 * in (projectOfFolder, as for its Habits: a Habit is masked by the Project it came from), read at each message, its own word list from the app's one Masking store, which keeps the tables too; the
 * masked copies of attached files go to `<data root>/attachments/masked`.
 *
 * A Session that asks with its memory (MaskingMemory, worfy-polish ticket 301) is masked on when its Project leaves the
 * list. The memory keeps which Project it was, not a copy of the settings: the Project's data folder and word list stay
 * (ProjectStore.remove), so what the person saved after the last message counts. The former Project is looked for as if it
 * were still listed, last: one listed again at its root comes before it, and another repository made in the folder of a
 * removed worktree is not its. That lookup writes to the Session's own memory of worktrees: the app's holds listed
 * Projects only. A Project around the former one masks the Session too, also once it left the list itself: found by the
 * folder, or by the former root when the worktree was removed first. In a folder of no Project, a Session whose
 * conversation has a table goes by DEFAULT_MASKING.
 */
export function appSessionMasking(): SessionMasking {
  const store = appMaskingStore()
  return {
    settings: (cwd, memory) => {
      const projects = projectStore()
      const listed = projects.list()
      const settingsOf = ({ id }: { id: string }): ReadMaskingSettings => projectMaskingSettings(projects.dataDir(id), id, store, undefined, listed.some((each) => each.id === id))
      const project = projectOfFolder(listed, cwd)
      if (memory !== undefined) {
        const former = memory.project
        // Asked while the Project is listed too: the Session's own memory learns its worktree while that stands.
        const own = projectOfFolder<{ id: string; path: string }>(former === null ? listed : [...listed, former], cwd, memory.worktrees)
        if (former !== null && own === former) {
          const around = project ?? projectForCwd(listed, former.path)
          if (around !== undefined && !memory.around.some(({ id }) => id === around.id)) memory.around = [...memory.around, { id: around.id, path: around.path }]
          return [former, ...memory.around].map(settingsOf).reduce(maskedByBoth)
        }
        // The Session's own memory of a removed worktree goes first: the app's may name a Project around by now.
        if (own !== undefined) {
          // An object of its own: the former Project is told from the listed one by it.
          memory.project = { id: own.id, path: own.path }
          memory.around = []
          return settingsOf(own)
        }
      }
      if (project !== undefined) return settingsOf(project)
      return memory?.hadTable === true ? DEFAULT_MASKING : null
    },
    store,
    copiesDir: maskedCopiesDir(dataRoot()),
    // «Always mask» of the input field (ticket 06): onto the own word list in the same store, as Project settings keep it.
    addOwnWord: (cwd, word) => {
      const project = projectOfFolder(projectStore().list(), cwd)
      if (project === undefined) throw new Error('the Session is in no Project, and has no own word list')
      writeProjectWords(store, project.id, [...store.words(project.id), word])
    },
  }
}

/**
 * The owner's Habits of a Session (worfy-habits ticket 03), the one seam both Vendors read them through: the enabled
 * ones of the Project its cwd is in (projectOfFolder) among the Projects the Machine lists now — a Project removed
 * gives none, and its file is not read —, at most MAX_ENABLED, read at each call. messageHabits picks them, for the chip
 * too. A Habit it refuses for its text is left out with a log line that names its id and the reason, never its text: the
 * Habit files lie in worfy's data folder, and a hand edit or an agent writing there could put a long or many-line
 * "Habit" into them, which the store reads as it is.
 */
export function sessionHabitsOf(projects: () => readonly StoredProject[], store: Pick<HabitStore, 'list'>): SessionHabits {
  return (cwd) => {
    const project = projectOfFolder(projects(), cwd)
    if (project === undefined) return []
    const { sent, refused } = messageHabits(store.list(project.id))
    for (const { habit, problem } of refused) console.warn(`[habits] Habit ${habit.id} of Project ${project.id} is left out of the prompt: ${problem}`)
    return sent.map((habit) => habit.text.trim())
  }
}

/** The owner's Habits of the app's Sessions: the app's Projects and its one HabitStore (sessionHabitsOf). */
export function appSessionHabits(): SessionHabits {
  return sessionHabitsOf(() => projectStore().list(), { list: (projectId) => appHabitStore().list(projectId) })
}

/**
 * Whether Auto-approval of a Session's Project is All (worfy-polish ticket 497), the one seam every Session learns it
 * through: the mode of the Project its cwd is in (projectOfFolder, as for its Habits), a worktree of it included, read at
 * each call. False in a folder of no Project, of one taken off the list too.
 */
export function sessionApprovesAll(projects: () => readonly StoredProject[], mode: (projectId: string) => AutoApprovalMode): SessionApprovesAll {
  return (cwd) => {
    const project = projectOfFolder(projects(), cwd)
    return project !== undefined && mode(project.id) === 'all'
  }
}

/** Whether the Node may have a draft: it is on the Canvas, not archived. Throws for a Project that is not in the list. */
const onCanvas = ({ projectId, nodeId }: MaskedNode): boolean => layoutStore().get(projectId).layout.nodes.some((node) => node.id === nodeId && !isArchived(node))

/**
 * Drops the Masking tables of Sessions whose history is gone (worfy-prompt-privacy ticket 04, advisor's decision 2):
 * once, as the registry is made. The history is looked for in every Claude Code and Codex folder of the Machine
 * (src/main/storage/vendor-homes.ts, worfy-polish ticket 234), so a Session of CLAUDE_CONFIG_DIR keeps its table.
 * The last table of a Node on the Canvas stays without history too: the Node's draft may hold its placeholders
 * (worfy-polish ticket 308). Never throws: a prune that fails keeps every table till the next start.
 *
 * With `root`, worfy's data folder, the masked copies of attached files that no Session has go next (dropMaskedCopies). The
 * messages of before the restart are read first, before anything takes them out of their files; when one of these cannot be
 * read, every copy stays.
 */
export async function pruneMaskingTables(store: Pick<MaskingStore, 'pruneWithoutHistory'> & Partial<Pick<MaskingStore, 'copies'>>, homes?: HistoryHomes, root?: string): Promise<void> {
  let waiting: string | null = null
  try {
    if (root !== undefined) waiting = waitingMessages(root)
  } catch (error) {
    console.warn('[masking] no masked copy of an attached file is deleted: the messages that wait could not be read', error)
  }
  try {
    if (homes === undefined && !(await homesKnown())) {
      // A table deleted is not made again: with the folders not all known, a Session's history may lie in one left out.
      console.warn('[masking] no table pruned: the login shell environment was not read, so the Claude Code and Codex folders are not all known')
      return
    }
    const folders = homes ?? { claudeHomes: await claudeHomes(), codexHomes: await codexHomes() }
    const before = store.copies?.()
    await store.pruneWithoutHistory((session) => sessionHistoryLeft(session, folders), onCanvas)
    const now = store.copies?.()
    if (root !== undefined && waiting !== null && before !== undefined && now !== undefined) await dropMaskedCopies(root, { before, now, waiting })
  } catch (error) {
    console.warn('[masking] could not prune the tables of Sessions without history', error)
  }
}

let appRegistry: SessionRegistry | null = null
let appSessionStates: SessionStatesJournal | null = null
let appLiveSessions: LiveSessions | null = null

/**
 * The watcher that writes live-sessions.json of `registry`, over the Projects' data folders. The Sessions' agents get a
 * person's "yes" only once it says so (LiveSessions.beforeYes, worfy-polish ticket 504).
 */
export function liveSessionsOf(registry: SessionRegistry, dirOf: (projectId: string) => string): LiveSessions {
  const live = new LiveSessions({
    observe: (sink) => registry.observe(sink),
    observeInput: (listener) => registry.observeInput(listener),
    session: (sessionId) => {
      try {
        return registry.get(sessionId)
      } catch {
        return null
      }
    },
    dirOf,
  })
  registry.holdYes((toolUseId, over) => live.beforeYes(toolUseId, over))
  return live
}

/**
 * The app's registry, made on first use; its Sessions close when the app quits. The Sessions of
 * `agent.start` (src/main/ipc/agent.ts) and the Orchestrators (app-orchestrators.ts) run in it,
 * so `agent.*` reaches every one of them.
 */
export function sharedRegistry(): SessionRegistry {
  if (appRegistry === null) {
    // Each Session on the session part of its Vendor's driver, made when the first Session of that
    // Vendor starts; the driver's capabilities and commands answer its pickers and slash menu. Claude's: queryFactoryFromEnv, with every Session's rate_limit_event feeding the
    // Limits (ticket 22), the fake agent's too.
    const registry = new SessionRegistry(
      { sessionsOf: (vendor) => vendorDriver(vendor).session, partsOf: (vendor) => vendorDriver(vendor) },
      undefined,
      undefined,
      quietMarkSeam(process.env, app.isPackaged),
      // Every Session gets WORFY_GUARD_LOG, a file in worfy's data folder (worfy-harness-guarantees ticket 10).
      makeGuardLogFolder(),
      appSessionMasking(),
      appSessionHabits(),
      sessionApprovesAll(() => projectStore().list(), (projectId) => autoApprovalMode(projectId)),
    )
    void pruneMaskingTables(appMaskingStore(), undefined, dataRoot())
    const live = liveSessionsOf(registry, (projectId) => {
      // Asked every time, so a Project removed from the list is refused and its folder is not made again.
      const projects = projectStore()
      return projects.dataDir(projects.get(projectId).id)
    })
    app.on('will-quit', () => {
      live.stop()
      registry.closeAll()
      // The tables the disk refused so far: the last chance to keep what their placeholders stand for.
      appMaskingStore().saveHeld()
    })
    registry.observe(turnCostObserver())
    // The Project of each Session's folder is looked up as the Session starts (its first `settings`), through its Masking,
    // so a worktree removed (projectOfFolder) or a Project taken out of the list (MaskingMemory) before the first message
    // is known too.
    registry.observe((sessionId, event) => {
      if (event.type === 'settings') registry.get(sessionId).inputMasking()?.masker.projectSettings()
    })
    // The journal of every Session's states, in worfy's data folder (session-states.ts, worfy-agent-turn ticket 02).
    appSessionStates = journalSessionStates(registry)
    exposeBrowserToolsForFakeAgent(registry)
    appRegistry = registry
    appLiveSessions = live
  }
  return appRegistry
}

/**
 * The app's registry and its watcher of live Sessions, if made; null otherwise. The quit (src/main/quit-grace.ts,
 * worfy-continuity ticket 04) acts on them only if they exist: a quit before the first Session makes none.
 */
export function madeRegistry(): { registry: SessionRegistry; live: LiveSessions } | null {
  return appRegistry === null || appLiveSessions === null ? null : { registry: appRegistry, live: appLiveSessions }
}

/**
 * Settles once the app's journal of Session states has written every event its observer got so far (at once when the
 * registry is not made yet): a reader of the journal then finds them in the files (Work track's signal, worfy-agent-turn
 * ticket 10).
 */
export function sessionStatesWritten(): Promise<void> {
  return appSessionStates?.flush() ?? Promise.resolve()
}

/**
 * The watcher of the app's registry (live-sessions.ts), made with it: the Orchestrators, the Session Nodes and
 * Autopilot tell it whose each Session is.
 */
export function sharedLiveSessions(): LiveSessions {
  sharedRegistry()
  if (appLiveSessions === null) throw new Error('The registry was made without its watcher of live Sessions')
  return appLiveSessions
}

/** Tells the app's watcher of live Sessions something; a failure is logged, never thrown at the teller. */
export function tellLiveSessions(tell: (live: LiveSessions) => void): void {
  try {
    tell(sharedLiveSessions())
  } catch (error) {
    console.warn('[agent] the watcher of live Sessions could not take a change', error)
  }
}
