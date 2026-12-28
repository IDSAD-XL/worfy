// Handlers of the `autopilot` domain (src/shared/ipc/autopilot.ts), and the app's Autopilot
// (src/main/autopilot/run.ts) wired to its Projects, Orchestrators, Sessions, workflow watch, run
// journal, keep-awake and the Limits (the wait after a refusal, worfy-daily ticket 05). Stop is
// graceful (worfy-week ticket 18); Force stop gives the Orchestrator back at once
// (Orchestrators.giveBackNow, worfy-week ticket 17). A run's
// changes go to every window, and masked to a Linked machine, as its calls are answered (autopilotStateForLinked,
// worfy-polish ticket 290). When the app quits during a run, the run is suspended, not stopped: the quit's
// coordinator (src/main/quit-grace.ts, worfy-continuity ticket 04) has it write `run-suspended` (existingAutopilot).
// Asking a Project's state also asks again, at most once a minute, whether the Harness in its main
// is newer than this build's (worfy-harness ticket 21, packaged builds only); a changed answer comes
// as `autopilot.changed`. The run reads the PRs of its Wave Tickets for the narrow fix round
// (worfy-harness ticket 20) through the app's one PR tracker, the PR badges' (checks.ts).
// One run per Epic and origin across the Linked machines (worfy-link ticket 15): a start asks them
// through the link (src/main/link/autopilot-runs.ts), and this Machine answers their questions from
// the moment its link starts, whether or not its Autopilot has been used. A start refused for a run
// elsewhere answers `runningElsewhere`, not an error. The question goes after the quit's wait
// (before-quit, quit-grace.ts) has begun no more: the link stops in will-quit, after it (service.ts). Before each
// Wave the run weighs the budget of the Limits (worfy-throughput ticket 41) with the settings of
// Settings → Autopilot and the journals of the Project's recent runs; a run goes in its Run mode,
// the default one of Settings when the start names none, and reads the Start window there before each
// Wave (worfy-resource-planner ticket 05). A start while the Orchestrator is busy waits for it
// (worfy-autopilot-queue ticket 07): Stop on such a run cancels it, Start now (`autopilot.startNow`)
// takes the Orchestrator at once (Orchestrators.takeNow). A start may name a queue of Epics, and
// `autopilot.queue` changes the queue of a run between Waves (worfy-autopilot-queue ticket 14, ADR-0100).
// At the start of the app the last Run of each Project, when a restart cut it off, goes on in its journal or waits for
// Resume (`autopilot.resume`) or Discard (`autopilot.discard`) (worfy-continuity ticket 06, continueCutOffRuns); the
// external calls of its cut-off Wave are read from the Orchestrator's transcript first (held-tickets.ts). A Ticket they
// leave to a person is given back with "Checked, include" (`autopilot.include`, worfy-continuity ticket 07).
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { app } from 'electron'
import type { LimitsState } from '../../shared/agent/limits'
import { budgetFromSettings } from '../../shared/autopilot/budget'
import { vendorLimitsOf, type VendorLimits } from '../../shared/autopilot/budget-window'
import { estimateAnswer } from '../../shared/autopilot/limits-estimate'
import {
  autopilotChanged,
  autopilotDiscard,
  autopilotInclude,
  autopilotEstimate,
  autopilotForceStop,
  autopilotQueue,
  autopilotResume,
  autopilotStart,
  autopilotStartNow,
  autopilotState,
  autopilotStop,
  type AutopilotState,
} from '../../shared/ipc/autopilot'
import { autopilotRunOf } from '../../shared/settings/app-settings'
import { appOrchestratorLimits, autopilotStateForLinked, heldMayGo, sharedOrchestrators } from '../agent/app-orchestrators'
import { sharedRegistry, tellLiveSessions } from '../agent/app-registry'
import { openRunApproval, sweepRunTemps } from '../agent/auto-approve/run-approval'
import { sendToClients } from '../agent/client-events'
import { agentEnv } from '../agent/env'
import { observeSessionLimits } from '../agent/limits'
import { appProjectLimits } from '../agent/project-limits'
import { refreshAppUsage } from '../agent/limits-usage'
import { ChatStarts } from '../autopilot/chat-start'
import { harnessDriftWatch } from '../autopilot/harness-drift'
import { heldTickets } from '../autopilot/held-tickets'
import { openRun, readAlive, readPastRuns, readRecentRuns, reopenRun } from '../autopilot/journal'
import { KeepAwake } from '../autopilot/power'
import { readOriginKey } from '../autopilot/origin'
import { Autopilot, NO_RUN_MESSAGE, RunningElsewhere, selfProjectRefusal, type AutopilotDeps } from '../autopilot/run'
import { tellAutopilotState } from '../autopilot/state-listeners'
import { toEveryWindow } from '../broadcast'
import { ClaudeHomeRegistry } from '../claude-home/registry'
import { readMainRed } from '../gate/state'
import { bundledHarnessVersion } from '../harness/bundled'
import { currentHarness } from '../harness/locate'
import { harnessScriptEnv } from '../harness/script-env'
import { AutopilotRunsLink } from '../link/autopilot-runs'
import { isRemoteCall } from '../link/caller'
import { appLinkService, onAppLinkStart, type LinkService } from '../link/service'
import { projectStore } from '../projects/store'
import { appSettingsStore, autoApprovalMode, autoContinueOn } from '../settings/store'
import { claudeHome, dataRoot, harnessHome } from '../storage/paths'
import { claudeHomes } from '../storage/vendor-homes'
import { readProjectLayout } from '../workflow/folder'
import { readWorkflow } from '../workflow/reader'
import type { WorkflowHub } from '../workflow/watch'
import { sharedLauncher } from './actions'
import { sharedPrTracker } from './checks'
import { defineHandler, type HandlerModule } from './index'
import { workflowHub } from './workflow'

/** What `autopilot.estimate` reads; tests pass their own. */
export interface EstimateSources {
  runs(projectId: string): ReturnType<typeof readRecentRuns>
  /** The Limits of the Project's Claude Code account (worfy-accounts ticket 07). */
  limits(projectId?: string): LimitsState
  /**
   * The Vendor of the Project's Orchestrator and its windows when it is not Claude (worfy-multi-vendor
   * ticket 38, appVendorLimits); absent or undefined: Claude.
   */
  vendor?(projectId: string): VendorLimits | undefined
}

/**
 * The Vendor the Project's Orchestrator runs on (Orchestrators.runsOn) with that Vendor's windows as
 * last read, when it is not Claude; undefined on Claude. What the forecast of the Autopilot button and
 * of the autopilot_start dialog reads.
 */
export function appVendorLimits(projectId: string): VendorLimits | undefined {
  const vendor = sharedOrchestrators().runsOn(projectId)
  return vendorLimitsOf(vendor, appProjectLimits(projectId).windowsOf(vendor))
}

const appEstimateSources: EstimateSources = { runs: (projectId) => readRecentRuns(projectId), limits: (projectId) => appProjectLimits(projectId).snapshot(), vendor: appVendorLimits }

/** The handlers over an Autopilot; tests pass their own. */
export function autopilotHandlers(
  autopilot: () => Pick<Autopilot, 'start' | 'stop' | 'forceStop' | 'state'> & Partial<Pick<Autopilot, 'refreshHarness' | 'startNow' | 'editQueue' | 'resumeCutOff' | 'discardCutOff' | 'includeChecked'>>,
  sources: EstimateSources = appEstimateSources,
  forLinked: (state: AutopilotState) => AutopilotState = autopilotStateForLinked,
): HandlerModule {
  /** `state` as the caller gets it: masked for a Linked machine. */
  const told = async (event: { readonly sender?: unknown }, state: AutopilotState | Promise<AutopilotState>): Promise<AutopilotState> => (isRemoteCall(event) ? forLinked(await state) : state)
  return [
    defineHandler(autopilotStart, async ({ projectId, epic, epics, override, tickets, mode }, { event }) => {
      try {
        const started = await autopilot().start(projectId, epic, {
          override: override === true,
          ...(epics === undefined ? {} : { epics }),
          ...(tickets === undefined ? {} : { tickets }),
          ...(mode === undefined ? {} : { mode }),
        })
        return await told(event, started)
      } catch (error) {
        if (!(error instanceof RunningElsewhere)) throw error
        return { runningElsewhere: { epic: error.epic, machine: error.machine, message: error.message } }
      }
    }),
    defineHandler(autopilotStop, ({ projectId }, { event }) => told(event, autopilot().stop(projectId))),
    defineHandler(autopilotForceStop, ({ projectId }, { event }) => told(event, autopilot().forceStop(projectId))),
    defineHandler(autopilotQueue, ({ projectId, add, remove }, { event }) => {
      const current = autopilot()
      if (current.editQueue === undefined) throw new Error(NO_RUN_MESSAGE)
      return told(event, current.editQueue(projectId, { ...(add === undefined ? {} : { add }), ...(remove === undefined ? {} : { remove }) }))
    }),
    defineHandler(autopilotStartNow, ({ projectId }, { event }) => {
      const current = autopilot()
      return told(event, current.startNow?.(projectId) ?? current.state(projectId))
    }),
    // Resume and Discard of a Run a restart cut off (worfy-continuity ticket 06).
    defineHandler(autopilotResume, async ({ projectId }, { event }) => {
      const current = autopilot()
      try {
        return await told(event, (await current.resumeCutOff?.(projectId)) ?? current.state(projectId))
      } finally {
        // What the pause held beside that Run is told it was taken over (worfy-polish ticket 183).
        heldMayGo(projectId)
      }
    }),
    defineHandler(autopilotDiscard, ({ projectId }, { event }) => {
      const current = autopilot()
      return told(event, current.discardCutOff?.(projectId) ?? current.state(projectId))
    }),
    // Checked, include of a Ticket left to a person for Unknown side effects (worfy-continuity ticket 07).
    defineHandler(autopilotInclude, ({ projectId, epic, ticket }, { event }) => {
      const current = autopilot()
      return told(event, current.includeChecked?.(projectId, epic, ticket) ?? current.state(projectId))
    }),
    defineHandler(autopilotState, ({ projectId }, { event }) => {
      const current = autopilot()
      // The state answers at once; git answers later, through autopilot.changed.
      void current.refreshHarness?.(projectId)?.catch((error: unknown) => console.warn(`[autopilot] ${projectId}: could not compare the Harness with main`, error))
      return told(event, current.state(projectId))
    }),
    defineHandler(autopilotEstimate, async ({ projectId }) => estimateAnswer(await sources.runs(projectId), sources.limits(projectId), sources.vendor?.(projectId))),
  ]
}

/** The repository's common git folder of `dir`, absolute; null outside git. */
export function gitCommonDir(dir: string): Promise<string | null> {
  return new Promise((done) => {
    execFile('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dir, encoding: 'utf8' }, (error, stdout) => done(error ? null : stdout.trim() || null))
  })
}

/** Subscribers of the workflow watch get ids of their own, apart from the windows' webContents ids. */
let watchIds = 0

/**
 * Autopilot's watch of a Project's workflow over `hub` (the app's workflowHub). The cycle reads the
 * Tickets' fields: an edit of a Ticket's text alone is no event of it, so it subscribes `fieldsOnly`.
 */
export function workflowWatch(hub: Pick<WorkflowHub, 'open' | 'close'>): AutopilotDeps['watchWorkflow'] {
  return async (root, onChange) => {
    watchIds -= 1
    const id = watchIds
    await hub.open(root, { id, fieldsOnly: true, send: () => onChange() })
    return async () => {
      await hub.close(root, id)
    }
  }
}

let shared: Autopilot | undefined

/** The question about Autopilot runs on each link service (one per app; tests may start more). */
const runsLinks = new WeakMap<LinkService, AutopilotRunsLink>()

/** The question on the app's link service, registered on first use; undefined while the link does not run. */
function runsLink(): AutopilotRunsLink | undefined {
  const service = appLinkService()
  if (service === undefined) return undefined
  let link = runsLinks.get(service)
  if (link === undefined) {
    link = new AutopilotRunsLink(service, () => shared?.runKeys() ?? [])
    runsLinks.set(service, link)
  }
  return link
}

// This Machine answers from the start of its link: a Linked machine asking must not wait 3 s for a
// worfy whose Autopilot was never opened.
onAppLinkStart(() => void runsLink())
runsLink()

/** The app's Autopilot, made on first use. */
export function sharedAutopilot(): Autopilot {
  if (shared !== undefined) return shared
  // No run is alive yet: the folders for temporary files earlier runs left behind go (worfy-auto-approve ticket 04).
  void sweepRunTemps(dataRoot())
  const autopilot = new Autopilot({
    projectRoot: (projectId) => projectStore().get(projectId).path,
    selfRefusal: (root) => selfProjectRefusal({ packaged: app.isPackaged, appPath: app.getAppPath(), projectRoot: root, gitCommonDir }),
    // A worktree list that fails twice, or times out once, is the read's error (workflow-error, a refused start), not a held Wave (audit finding 203).
    workflow: async (root) => (await readWorkflow({ root, claudeHome: claudeHome(), env: harnessScriptEnv, listFailure: 'error' })).model,
    watchWorkflow: workflowWatch(workflowHub),
    orchestrators: {
      setUnattended: (projectId, unattended, approval, options) => sharedOrchestrators().setUnattended(projectId, unattended, approval, options),
      giveBackNow: (projectId) => sharedOrchestrators().giveBackNow(projectId),
      newUnattendedSession: (projectId) => sharedOrchestrators().newUnattendedSession(projectId),
      unattendedRefusal: (projectId) => sharedOrchestrators().unattendedRefusal(projectId),
      busy: (projectId) => sharedOrchestrators().busy(projectId),
      turnSinceLastTask: (projectId) => sharedOrchestrators().turnSinceLastTask(projectId),
      takeNow: (projectId, approval, haltMs, goOn) => sharedOrchestrators().takeNow(projectId, approval, haltMs, goOn),
      runsOn: (projectId) => sharedOrchestrators().runsOn(projectId),
      runsUnder: (projectId) => sharedOrchestrators().runsUnder(projectId),
    },
    registry: {
      get: (sessionId) => sharedRegistry().get(sessionId),
      observe: (sink) => sharedRegistry().observe(sink),
      observeInput: (listener) => sharedRegistry().observeInput(listener),
    },
    waves: {
      autopilotWave: (projectId, epic, resume, brief, named, continuation, run) => sharedLauncher().autopilotWave(projectId, epic, resume, brief, named, continuation, run),
      autopilotRefusal: (projectId) => sharedLauncher().autopilotRefusal(projectId),
      autopilotGateQueue: (projectId) => sharedLauncher().autopilotGateQueue(projectId),
    },
    journal: (start) => openRun(start),
    // What the last run left resumable, read from the journals so that a restart keeps it (worfy-continuity ticket 02).
    // A journal that cannot be read fails it: a Run is not gone on with by an older one in its place.
    pastRuns: (projectId) => readPastRuns(projectId, { strict: true }),
    // A Run a restart cut off goes on in its own journal (worfy-continuity ticket 06), its cut-off Wave's external
    // calls read first from the transcripts of the Claude home.
    reopenJournal: (run) => reopenRun(run),
    // A Run that waited for hours wrote no line: the mark beside its journal says when it was last alive (worfy-polish ticket 444).
    aliveAt: (run) => readAlive(run),
    paused: (projectId) => projectStore().paused(projectId),
    heldTickets: (cut) => heldTickets({ transcriptPath: (root, sessionId) => new ClaudeHomeRegistry({ homes: claudeHomes }).transcriptPath({ path: root, local: true }, sessionId) }, cut),
    harness: () => currentHarness().kind,
    keepAwake: () => new KeepAwake(),
    // The continuation ladder (worfy-stuck-agents ticket 05): land's main-red marker in the gate folder of the
    // Harness on the machine now, and the Harness's `ticket` the set-aside message names.
    mainRed: (root) => readMainRed(currentHarness().gateDir, root),
    ticketTool: () => join(currentHarness().binDir, 'ticket'),
    // Where the set-aside message says to run `ticket block`: the Ticket's worktree (Full) or any directory (Silent).
    projectMode: async (root) => (await readProjectLayout({ root, claudeHome: claudeHome(), env: await harnessScriptEnv() })).mode,
    harnessDrift: harnessDriftWatch({ packaged: app.isPackaged, harnessVersion: () => bundledHarnessVersion() }),
    prs: sharedPrTracker(),
    origin: (root) => readOriginKey(root),
    linkedRuns: async () => (await runsLink()?.ask()) ?? [],
    // Named only while this Machine has Linked machines: alone, which Machine runs it says nothing.
    machine: () => {
      const service = appLinkService()
      return service !== undefined && service.linkedMachines().length > 0 ? service.machine : null
    },
    onChange: (state: AutopilotState) => {
      // Which Run owns the Project's Orchestrator, for live-sessions.json (worfy-continuity ticket 03).
      tellLiveSessions((live) => live.autopilot(state))
      if (state.status === 'stopped') heldMayGo(state.projectId)
      sendToClients(toEveryWindow, autopilotChanged, state, () => autopilotStateForLinked(state))
      // The hub of Asks (worfy-project-panel ticket 04): a Run cut off by a restart is an Ask without a journal line.
      tellAutopilotState(state)
    },
    // Auto-approval (worfy-auto-approve ticket 04): the mode of app-settings.json, Off while a debugging
    // port or the inspector is open (autoApprovalMode); the policy's side of each run, with the shell
    // environment the Session's agent gets, in which the run's git reads run too.
    approval: {
      mode: (projectId) => autoApprovalMode(projectId),
      open: async (_projectId, root, epic) =>
        openRunApproval({ root, epic, dataDir: dataRoot(), harnessHome: harnessHome(), shellEnv: (await agentEnv()).env, sessions: sharedRegistry() }),
    },
    // Before a Wave's line in the journal: one usage ask when the number is older than 5 minutes.
    usage: { refresh: (olderThanMs, vendor, projectId) => refreshAppUsage(olderThanMs, vendor, projectId) },
    // Read before each Wave: a change in Settings counts from the next Wave of a run that goes on.
    budget: {
      settings: () => budgetFromSettings(appSettingsStore().get()),
      runs: (projectId) => readRecentRuns(projectId),
    },
    // The default Run mode at a start without one, and the Start window before each Wave (worfy-resource-planner ticket 05).
    runSettings: () => autopilotRunOf(appSettingsStore().get()),
    limits: {
      // The Limits of the run's Project account (worfy-accounts ticket 07): a run waits for the reset of its own window.
      state: (projectId) => appProjectLimits(projectId).snapshot(),
      // A run on another Vendor than Claude reads that Vendor's windows (worfy-multi-vendor ticket 38).
      windows: (vendor, projectId) => appProjectLimits(projectId).windowsOf(vendor),
      // The wait itself goes by the account the refused Orchestrator runs under (worfy-polish ticket 583).
      waiting: (projectId) => appOrchestratorLimits(projectId),
      observeSession: (isSession, listener) => observeSessionLimits((sink) => sharedRegistry().observe(sink), isSession, listener),
      send: (sessionId, text, run) => {
        // The run's own message, not a person's (worfy-polish ticket 279), and of which run (ticket 298).
        sharedRegistry().get(sessionId).send(text, [], { own: true, ...(run === undefined ? {} : { run }) })
      },
    },
    // Auto-continue (worfy-retry ticket 04): the Project's switch of app-settings.json, read before each
    // retry; the pause by the wall clock.
    retry: {
      enabled: (projectId) => autoContinueOn(projectId),
      // A far Limits wait ends when the switch is turned off (worfy-retry ticket 05).
      observe: (listener) => {
        const store = appSettingsStore()
        store.on('changed', listener)
        return () => void store.off('changed', listener)
      },
      send: (sessionId, text, run) => {
        // The run's own message, not a person's (worfy-polish ticket 279), and of which run (ticket 298).
        sharedRegistry().get(sessionId).send(text, [], { own: true, ...(run === undefined ? {} : { run }) })
      },
    },
  })
  sharedLauncher().attachAutopilot(autopilot)
  shared = autopilot
  return autopilot
}

/**
 * At the start of the app (src/main/index.ts, once the first window is made): the last Run of each Project of this
 * Machine, when a restart cut it off, goes on or waits for Resume or Discard (Autopilot.continueCutOff, worfy-continuity
 * ticket 06). One Project after another; a failure is logged and the next one goes. A Run the pause of its Project held
 * goes on when the pause is lifted (worfy-polish ticket 183).
 */
export async function continueCutOffRuns(): Promise<void> {
  const autopilot = sharedAutopilot()
  projectStore().onChange(() => {
    for (const { id } of projectStore().list()) {
      autopilot
        .pauseLifted(id)
        .catch((error: unknown) => console.error(`[autopilot] ${id}: could not continue the Run its pause held`, error))
        .finally(() => heldMayGo(id))
    }
  })
  // The journals of all of them first: the first Run that goes on waits for the Linked machines (worfy-polish ticket 287).
  await autopilot.readCutOffs(projectStore().list().map((project) => project.id))
  for (const project of projectStore().list()) {
    try {
      await autopilot.continueCutOff(project.id)
    } catch (error) {
      console.error(`[autopilot] ${project.id}: could not continue the Run cut off by the restart`, error)
    }
    heldMayGo(project.id)
  }
}

/** The app's Autopilot if it was made; undefined otherwise — the quit (quit-grace.ts) makes none just to suspend nothing. */
export function existingAutopilot(): Autopilot | undefined {
  return shared
}

let sharedStarts: ChatStarts | undefined

/**
 * The app's starts of Autopilot from a chat (src/main/autopilot/chat-start.ts, worfy-flight-recorder
 * ticket 21): the command typed in a chat and the Orchestrator's tool `autopilot_start` call it.
 */
export function sharedChatStarts(): ChatStarts {
  sharedStarts ??= new ChatStarts({
    autopilot: sharedAutopilot(),
    workflow: async (projectId) => (await readWorkflow({ root: projectStore().get(projectId).path, claudeHome: claudeHome(), env: harnessScriptEnv, listFailure: 'error' })).model,
    notify: (sessionId, text) => {
      try {
        sharedRegistry().get(sessionId).notice(text)
      } catch {
        // The Session is gone: there is no one to tell.
      }
    },
  })
  return sharedStarts
}

export default autopilotHandlers(sharedAutopilot) satisfies HandlerModule
