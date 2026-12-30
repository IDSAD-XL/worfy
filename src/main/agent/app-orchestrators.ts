// The app's Orchestrators (orchestrator.ts) and when main opens them by itself: the active
// Project's as soon as there is a window to show it, and a Project's when it becomes active. A
// Project removed from the list stops its Orchestrator. src/main/index.ts calls
// startOrchestrators() once; the `orchestrator` IPC handlers only use sharedOrchestrators().
//
// Orchestrators run in the app's registry (app-registry.ts), so `agent.send`, `agent.interrupt`
// and `agent.close` reach them too. Like every Session of the app (the Sessions of `agent.start`
// and of Session Nodes too, ADR-0053 point 4), an Orchestrator belongs to the app rather than to a
// window: its events and views go to every client of the app, and closing a window does not stop
// it. It stops when the app quits, with every other Session.
//
// Each Orchestrator runs on its Project's `defaultVendor` (worfy-multi-vendor ticket 37), read from the
// Project's settings when it starts; a Project that names none runs it on Claude Code.
//
// Auto-continue of the Orchestrators' manual turns (worfy-retry ticket 06, orchestrator-continue.ts)
// follows the app's registry and learns from each view which Session is whose Orchestrator.
//
// Once the first window has loaded, the Sessions a restart of worfy cut off are continued
// (continueAfterRestart, continuity.ts; worfy-continuity ticket 05).
//
// An unattended Orchestrator starts with the Epic of the Autopilot run that holds it (waveEpic,
// Autopilot.runningEpic; worfy-continuity ticket 12): WORFY_EPIC for the Harness's after-compact hook.
//
// worfy builds each Orchestrator's status block (worfy-adaptive-rules ticket 15) from the facts of
// projectStatusFacts: the Stages of the Project's Tickets as the app computes them for its windows (the StageHub of
// ipc/pipeline.ts, read without starting a computation, as the live state of the Projects reads it), the Epic of the
// Autopilot run, the open questions and permission requests of the Orchestrator's own Session, and the Tickets of the
// workflow model (the WorkflowHub of ipc/workflow.ts, read again after each change of the Stages) for the next Ticket:
// the first of the Epic's ready Wave (readyWave). A change of the Stages builds the block again without an event of
// the Session (Orchestrators.statusChanged).
import { execFile } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { app, type BrowserWindow } from 'electron'
import type { Mask, ProjectStatusFacts } from '../../shared/agent/app-status'
import { codexRequestWords, isMcpCallTitle } from '../../shared/agent/codex-request'
import type { OpenRequestEvent } from '../../shared/agent/events'
import type { LiveSession } from '../../shared/agent/live-sessions'
import type { SessionSettings } from '../../shared/agent/settings'
import { whoWaits } from '../../shared/asks/who-waits'
import { clockText } from '../../shared/clock-text'
import type { AutopilotState } from '../../shared/ipc/autopilot'
import type { AutopilotPrepareAnswer } from '../../shared/ipc/autopilot-prepare'
import { ORCHESTRATOR_KIND, orchestratorChanged, readOrchestratorData, type OrchestratorView } from '../../shared/ipc/orchestrator'
import type { PipelineSnapshot, PipelineTicket } from '../../shared/ipc/pipeline'
import type { Ticket } from '../../shared/workflow/types'
import { readyWave } from '../../shared/workflow/waves'
import { parseTranscriptLines } from '../../shared/transcript/parse'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import type { VendorId } from '../../shared/vendors/vendor'
import { visible, visibleLines } from '../../shared/visible'
import { toEveryWindow } from '../broadcast'
import { ClaudeHomeRegistry, processState } from '../claude-home/registry'
import { lastLinesOf, readNewLines } from '../claude-home/tail'
import { appNow } from '../clock'
import { bindingStore } from '../layout/bindings'
import { layoutStore } from '../layout/store'
import { projectHolds } from '../projects/holds'
import { readProjectSettings } from '../projects/settings'
import { projectStore, type StoredProject } from '../projects/store'
import { appSettingsStore, autoContinueOn } from '../settings/store'
import { claudeHome } from '../storage/paths'
import { claudeFolderUnsure, claudeHomes, codexFolderUnsure, homesKnown, olderCodexThreads } from '../storage/vendor-homes'
import { harnessHomes, locateHarness, scriptEnv } from '../harness/locate'
import { accountAuth, ghRunner, type GhEnv } from '../github/prs'
import { harnessScriptEnv, type HarnessScriptEnv } from '../harness/script-env'
import { keepsLimitsWaits, takeLimitsWaits, type KeptLimitsWait } from '../update/limits-waits'
import { restartFile, restartRecordSchema, sameCommit } from '../update/restart'
import { updateDir, updateStateFile } from '../update/state'
import { boundaryMessageOver, boundaryWaits, forgetWaveContinued, heldWaves, holdWave, noteWaveContinued, releaseWave, settleWave, waveBriefOf, waveContinuedOf, waveRestart } from '../update/wave-boundary'
import { accountForGh, harnessScriptCommand, readGithubAccount } from '../workflow/profile'
import type { StageHub } from '../workflow/stages'
import type { WorkflowHub } from '../workflow/watch'
import { wallTimer, type WaitingLimits } from '../autopilot/limits-wait'
import { vendorDriver } from '../vendors/registry'
import { sharedNodeSessions } from './app-node-sessions'
import { sharedRegistry, tellLiveSessions } from './app-registry'
import { everyClientSink, linkedAnswer, maskedQuote, sendToClients, textForLinked, viewForLinked, type TextOwner } from './client-events'
import { allPreviousGone, claudeTranscript, CONTINUE_WITHIN_MS, Continuity, parentState, processListing, type ContinuityOutcome, type RestartCheckDeps, type RunClaim, type RunProgram } from './continuity'
import { appProjectAccountOf, appSessionAccount, projectLimitsOf, type ProjectAccountOf } from './project-limits'
import { agentEnv } from './env'
import { appAccountLimits } from './limits'
import { refreshAppUsage } from './limits-usage'
import { appNextConversation } from './next-conversation'
import { Orchestrators } from './orchestrator'
import { OrchestratorContinue } from './orchestrator-continue'
import { readTranscriptFacts, type TranscriptFacts } from './orchestrator-transcript'
import type { PromptMarks } from './queue'
import { SessionSettingsStore } from './session-settings'

/** Projects whose Orchestrator may not be opened for now, with how many holds each has. */
const keptClosed = new Map<string, number>()

/** What opening a held Project's Orchestrator answers: an error the caller shows, not a Session. */
export const BEING_REMOVED = 'the project is being removed'

/**
 * The app's Orchestrators with the holds of keepClosed: every opening — main's own (a new window,
 * the active Project, a Linked machine's screen), `orchestrator.open` and `orchestrator.newConversation`
 * of a window — goes through open(), which refuses a held Project before anything starts.
 */
class AppOrchestrators extends Orchestrators {
  override open(projectId: string, options?: { firstSettings?: SessionSettings }): Promise<OrchestratorView> {
    if (keptClosed.has(projectId)) return Promise.reject(new Error(`The Orchestrator was not opened: ${BEING_REMOVED}`))
    return super.open(projectId, options)
  }
}

let shared: Orchestrators | null = null

/**
 * The app's Autopilot module, for the Epic of a run (Orchestrators' waveEpic, worfy-continuity ticket 12). Loaded
 * by a dynamic import when the Orchestrators are made, not by a static one: ipc/autopilot.ts imports this module
 * itself (as src/main/mcp/browser-server.ts reaches it). A run exists only once that module has loaded, so an
 * unattended Session never starts before the lookup can answer.
 */
let autopilotModule: Pick<typeof import('../ipc/autopilot'), 'existingAutopilot'> | null = null

/** The Epic of the Project's run that goes on or is starting; null with no Autopilot made yet, or no run. */
function runningEpic(projectId: string): string | null {
  return autopilotModule?.existingAutopilot()?.runningEpic(projectId) ?? null
}

/** What the status block reads of one Project (projectStatusFacts). */
export interface StatusFactsInput {
  /** The Stages of the Project's Tickets as the app computes them now (StageHub.current); null while none does. */
  snapshot: PipelineSnapshot | null
  /** The Epic of the Autopilot run that holds the Orchestrator (runningEpic); null with none. */
  waveEpic: string | null
  /** The open questions and permission requests of the Orchestrator's Session, oldest first (Session.openRequests). */
  requests: readonly OpenRequestEvent[]
  /** The Tickets of the Project's workflow model, as last read (readTickets); null while none was read. */
  tickets: readonly Ticket[] | null
}

const ticketNumber = (num: number): string => String(num).padStart(2, '0')

/** A Ticket the agents or people work on now: neither waiting in the queue nor done. */
const inPlay = (ticket: PipelineTicket): boolean => ticket.kind !== 'queued' && ticket.kind !== 'done'

/**
 * The Epic of the block: the Wave's; without a run, the one Epic whose Tickets are in play when only one has any.
 * Null with none, or with several: the app does not pick one.
 */
function epicInPlay(input: StatusFactsInput): string | null {
  if (input.waveEpic !== null) return input.waveEpic
  const epics = new Set((input.snapshot?.tickets ?? []).filter(inPlay).map((ticket) => ticket.epic))
  return epics.size === 1 ? ([...epics][0] ?? null) : null
}

/** The Epic's line, as `epic-status` gives one: its name, done of all, and the Stage of each Ticket in play. */
function epicLine(epic: string, snapshot: PipelineSnapshot | null): string {
  const tickets = (snapshot?.tickets ?? []).filter((ticket) => ticket.epic === epic)
  if (tickets.length === 0) return epic
  const titles = new Map((snapshot?.pipeline ?? []).map((column) => [column.id, column.title]))
  const done = tickets.filter((ticket) => ticket.kind === 'done').length
  const working = tickets.filter(inPlay).map((ticket) => `${ticketNumber(ticket.num)} ${titles.get(ticket.stage) ?? ticket.stage}${ticket.blocked === null ? '' : ' (blocked)'}`)
  return [`${epic} ${String(done)}/${String(tickets.length)}`, ...(working.length === 0 ? [] : [working.join(', ')])].join(' · ')
}

/** An open request in words: the question asked now, or the command or action a permission is asked for, as its Ask words it (requestOf), through `mask`. */
function requestText(request: OpenRequestEvent): (mask: Mask) => string {
  if (request.type === 'question_request') {
    const question = request.questions[0]?.question ?? ''
    return (mask) => `question: ${mask(question)}`
  }
  const { toolName } = request
  const said = codexRequestWords(toolName, request.input)
  if (said !== null) return (mask) => `permission: ${said.words(mask)}`
  const input = request.input as { command?: unknown } | null
  const command = typeof input?.command === 'string' ? input.command : null
  if (command !== null) return (mask) => `permission: ${visible(mask(toolName))}: ${visibleLines(mask(command))}`
  const action = request.title ?? request.description ?? toolName
  return (mask) => `permission: ${isMcpCallTitle(request.title) ? visible(mask(action)) : visibleLines(mask(action))}`
}

/**
 * The Project's facts of the Orchestrator's status block (OrchestratorDeps.statusFacts): the Epic's line, the oldest
 * open request of the Session, the first Ticket of the Epic that waits for the owner (whoWaits, the rule of Needs you),
 * and the next step: the first Ticket of the Epic's ready Wave, as Autopilot takes it (readyWave). No Epic, no Tickets
 * read, or nothing ready: no next step, and the block has no Next line.
 */
export function projectStatusFacts(input: StatusFactsInput): ProjectStatusFacts {
  const epic = epicInPlay(input)
  const request = input.requests[0]
  const tickets = input.tickets ?? []
  const first = epic === null ? undefined : readyWave(tickets, epic).ready[0]
  const nextTicket = first === undefined ? undefined : tickets.find((ticket) => ticket.epic === epic && ticket.num === first.num)
  const owner =
    epic === null
      ? undefined
      : (input.snapshot?.tickets ?? [])
          .filter((ticket) => ticket.epic === epic && whoWaits({ kind: ticket.kind, blocked: ticket.blocked !== null, waits: ticket.waits }) === 'owner')
          .sort((a, b) => a.num - b.num)[0]
  return {
    epicLine: epic === null ? null : epicLine(epic, input.snapshot),
    ask: request === undefined ? null : requestText(request),
    ownerTicket: owner === undefined ? null : ticketNumber(owner.num),
    // As the epic-status line names a Ticket: «ticket 04: <title>».
    next: nextTicket === undefined ? null : `ticket ${ticketNumber(nextTicket.num)}: ${nextTicket.title}`,
  }
}

/** The app's Stages (ipc/pipeline.ts), once startOrchestrators has loaded them; null before. */
let stages: Pick<StageHub, 'current' | 'onChange'> | null = null

/** The Tickets of each Project's workflow model by its root, read after each change of the Stages (readTickets). */
const ticketsOf = new Map<string, readonly Ticket[]>()

/** What a Node shows before its Session says anything, when the transcript is not read. */
const NO_FACTS: TranscriptFacts = { model: null, statusBlock: null }

/**
 * What the transcript of a saved Claude Code session tells, read through `claude`; null when no folder of the list has
 * it, so the Orchestrator forgets the session (orchestrator.ts). While the list is not complete (homesKnown) a missing
 * transcript is not read as gone: this rejects, and the Orchestrator keeps the session (worfy-polish ticket 234).
 */
export function claudeTranscriptFacts(claude: ClaudeHomeRegistry): (projectRoot: string, sessionId: string) => Promise<TranscriptFacts | null> {
  return async (projectRoot, sessionId) => {
    // A caller of this Machine: a saved Session whose cwd is unknown is still found (RegistryRoot).
    // Asked first: a shell that answers meanwhile does not make the folders that were looked in all there are.
    const known = await homesKnown()
    const path = await claude.transcriptPath({ path: projectRoot, local: true }, sessionId)
    if (path !== null) return readTranscriptFacts(path)
    if (!known) throw new Error('the Claude Code folders of the Machine are not all known: the login shell environment was not read')
    return null
  }
}

/** The Session whose table masks what a Project's Orchestrator wrote: the live one, or `saved`, the one its Node keeps. */
const orchestratorOwner = (projectId: string, live: string | null, saved: (project: StoredProject) => string | null): TextOwner => {
  const project = projectStore().find(projectId)
  return { id: live ?? (project === undefined ? null : saved(project)), cwd: project?.path ?? null }
}

const savedOrchestrator = (project: StoredProject, isNode: (node: { id: string; kind: string }) => boolean): string | null => {
  const node = layoutStore().get(project.id).layout.nodes.find(isNode)
  return node === undefined ? null : (readOrchestratorData(node.data).sessionId ?? null)
}

/** What `make` builds for a Linked machine with the texts `quoted` masks by the table of the Orchestrator's Session of `projectId`. */
function quotingOrchestrator<T>(projectId: string, make: (quoted: (text: string) => string) => T): T {
  const live = sharedOrchestrators().liveSession(projectId)?.id ?? null
  const owner = orchestratorOwner(projectId, live, (project) => savedOrchestrator(project, (node) => node.kind === ORCHESTRATOR_KIND))
  return linkedAnswer(sharedRegistry(), (textsOf) => make((text) => textsOf(owner)((mask) => maskedQuote(mask, text))))
}

/** What keeps an Orchestrator busy, the description of each background task masked. */
const busyQuoted = <B extends { tasks: { description: string | null }[] }>(busy: B, quoted: (text: string) => string): B => ({
  ...busy,
  tasks: busy.tasks.map((task) => ({ ...task, description: task.description === null ? null : quoted(task.description) })),
})

/** The facts of the Start Autopilot window as a Linked machine gets them (worfy-polish ticket 290): what the Orchestrator does now, masked. */
export function autopilotPrepareForLinked(answer: AutopilotPrepareAnswer): AutopilotPrepareAnswer {
  const { busy } = answer
  return busy === null ? answer : quotingOrchestrator(answer.project.id, (quoted) => ({ ...answer, busy: busyQuoted(busy, quoted) }))
}

/**
 * The state of a Project's Autopilot as a Linked machine gets it (worfy-polish ticket 290): why the run stopped, what
 * keeps its Orchestrator busy, the tasks its held Tickets wait for and the calls without a result, masked by the table
 * of the Orchestrator's Session.
 */
export function autopilotStateForLinked(state: AutopilotState): AutopilotState {
  return quotingOrchestrator(state.projectId, (quoted) => {
    const { busy, held, unknownSideEffects } = state
    return {
      ...state,
      message: state.message === null ? null : quoted(state.message),
      ...(busy === undefined ? {} : { busy: busyQuoted(busy, quoted) }),
      ...(held === undefined ? {} : { held: busyQuoted(held, quoted) }),
      ...(unknownSideEffects === undefined ? {} : { unknownSideEffects: unknownSideEffects.map((left) => ({ ...left, actions: left.actions.map(quoted) })) }),
    }
  })
}

/**
 * An Orchestrator's view as a Linked machine gets it (worfy-polish ticket 272): the error its Session stopped with and its
 * status block, masked. `view`: one the Orchestrators gave out, not a copy — its block is masked by the facts it was
 * built from (Orchestrators.statusBlockThrough). Until its Session runs the view names none, and shows the status block of the one the Node keeps:
 * that one's table masks it.
 */
export function orchestratorViewForLinked(view: OrchestratorView): OrchestratorView {
  const owner = orchestratorOwner(view.projectId, view.sessionId, (project) => savedOrchestrator(project, (node) => node.id === view.nodeId))
  return {
    ...viewForLinked(sharedRegistry(), owner, view),
    statusBlock: view.statusBlock === null ? null : textForLinked(sharedRegistry(), owner, (mask) => sharedOrchestrators().statusBlockThrough(view, mask) ?? ''),
  }
}

/** The app's Orchestrators, made on first use. */
export function sharedOrchestrators(): Orchestrators {
  if (shared === null) {
    void import('../ipc/autopilot').then(
      (module) => {
        autopilotModule = module
      },
      (error: unknown) => console.warn('[orchestrator] could not load Autopilot: no Session gets the Epic of a run', error),
    )
    const claude = new ClaudeHomeRegistry({ homes: claudeHomes })
    /** Each Vendor's reader of what a saved session's transcript tells the Node (TranscriptFacts). */
    const transcripts: Record<VendorId, (projectRoot: string, sessionId: string) => Promise<TranscriptFacts | null>> = {
      claude: claudeTranscriptFacts(claude),
      // shortcut: a Codex thread's transcript is not read; its Node shows no model or status block
      // until its first answer after a start, and a thread that is gone is found by the resume itself
      // (orchestrator.ts, NO_CONVERSATION). Redo when the Node must show them at once: read the tail
      // of the thread through the Codex driver (thread/read reads the whole thread).
      codex: () => Promise.resolve(NO_FACTS),
    }
    shared = new AppOrchestrators({
      layout: layoutStore(),
      projectPath: (projectId) => projectStore().get(projectId).path,
      registry: sharedRegistry(),
      // Asked through get(), like the Layout: a Project removed from the list is refused, so a
      // late write does not create its data folder again.
      settings: new SessionSettingsStore((projectId) => projectStore().dataDir(projectStore().get(projectId).id)),
      bindings: bindingStore(),
      nextConversation: appNextConversation,
      vendor: (projectId) => readProjectSettings(projectStore().dataDir(projectStore().get(projectId).id)).defaultVendor,
      // The Project's Vendor account, recorded by its Sessions (worfy-accounts ticket 06).
      account: appSessionAccount,
      transcript: (projectRoot, sdkSessionId, vendor) => transcripts[vendor](projectRoot, sdkSessionId),
      elsewhere: (vendor) => (vendor === 'codex' ? olderCodexThreads() : Promise.resolve(null)),
      unsure: (vendor) => (vendor === 'codex' ? codexFolderUnsure() : claudeFolderUnsure()),
      capabilities: (vendor) => vendorDriver(vendor).capabilities(),
      harnessHooks: (vendor) => vendorDriver(vendor).harnessHooks,
      waveEpic: runningEpic,
      // The facts of the status block worfy builds (worfy-adaptive-rules ticket 15); an Orchestrator's launch
      // carries WORFY_STATUS_BY_APP (session.ts), so the Harness does not ask the model for the block.
      statusFacts: (projectId) => {
        const root = projectStore().get(projectId).path
        return projectStatusFacts({
          snapshot: stages?.current(root) ?? null,
          waveEpic: runningEpic(projectId),
          requests: shared?.liveSession(projectId)?.openRequests() ?? [],
          tickets: ticketsOf.get(root) ?? null,
        })
      },
      broadcast: everyClientSink(toEveryWindow),
      publish: (view) => {
        try {
          sharedOrchestratorContinue().view(view)
        } catch (error) {
          console.warn('[orchestrator] Auto-continue could not take a view of the Orchestrator', error)
        }
        // Whose Session it is, for live-sessions.json (worfy-continuity ticket 03).
        tellLiveSessions((live) => live.orchestrator(view))
        sendToClients(toEveryWindow, orchestratorChanged, view, () => orchestratorViewForLinked(view))
      },
      setAside: (aside) => tellLiveSessions((live) => live.setAside(aside)),
    })
  }
  return shared
}

/**
 * The Limits a wait of the Project's Orchestrator goes by: of the account its Session runs under (runsUnder), for the
 * Vendor it runs on, whatever account the Project names by then (worfy-polish ticket 583); of the Project's for another.
 */
export function appOrchestratorLimits(projectId?: string): WaitingLimits {
  const accountOf: ProjectAccountOf = (id, vendor) => {
    const orchestrators = sharedOrchestrators()
    const running = orchestrators.runsOn(id) === vendor ? orchestrators.runsUnder(id) : null
    return running?.account ?? appProjectAccountOf(id, vendor)
  }
  return {
    ...projectLimitsOf(appAccountLimits(), accountOf, projectId),
    refresh: (olderThanMs, vendor) => refreshAppUsage(olderThanMs, vendor, projectId, projectId === undefined ? undefined : accountOf(projectId, vendor as VendorId)),
  }
}

let continuer: OrchestratorContinue | null = null

/**
 * The e2e tests' seam (worfy-retry ticket 07): with WORFY_CONTINUE_PAUSE_MS a whole number of ms above
 * zero, a manual wait sends its continuation that long after it began at the latest — seconds, not the
 * minutes of the plan; the wait still shows the time of the plan. Nothing without it.
 */
export function continuePauseSeam(env: NodeJS.ProcessEnv): { schedule?: (at: number, fire: () => void) => () => void } {
  const given = env.WORFY_CONTINUE_PAUSE_MS
  if (given === undefined || !/^[1-9]\d*$/u.test(given)) return {}
  const pause = Number(given)
  const timer = wallTimer()
  return { schedule: (at, fire) => timer(Math.min(at, Date.now() + pause), fire) }
}

/**
 * Auto-continue of the Orchestrators' manual turns, made on first use: the Project's switch of
 * app-settings.json, the Limits of limits.json, the pauses by the wall clock. It stops when the app
 * quits; the registry closes every Session then too, which ends any wait.
 */
export function sharedOrchestratorContinue(): OrchestratorContinue {
  if (continuer === null) {
    const made = new OrchestratorContinue({
      observe: (sink) => sharedRegistry().observe(sink),
      session: (sessionId) => sharedRegistry().get(sessionId),
      enabled: (projectId) => autoContinueOn(projectId),
      observeSettings: (listener) => {
        const store = appSettingsStore()
        store.on('changed', listener)
        return () => void store.off('changed', listener)
      },
      paused: (projectId) => projectStore().paused(projectId),
      observePause: (listener) => projectStore().onChange(() => listener()),
      // The Limits of the account the Orchestrator runs under, as a run's wait reads them.
      limits: (projectId) => appOrchestratorLimits(projectId).snapshot(),
      // Codex: the windows read anew before a continuation after the Limits, as a run does (ipc/autopilot.ts).
      windows: (vendor, projectId) => appOrchestratorLimits(projectId).windowsOf(vendor),
      usage: { refresh: (olderThanMs, vendor = 'claude', projectId) => appOrchestratorLimits(projectId).refresh(olderThanMs, vendor) },
      ...continuePauseSeam(process.env),
    })
    app.on('will-quit', () => made.stop())
    // What a restart of worfy into an Update keeps, by the Vendor's id of the session: worfy's own ends with this run.
    keepsLimitsWaits(() => {
      const now = made.limitsWaits().flatMap((wait) => {
        const sessionId = sharedRegistry().get(wait.sessionId).sdkId
        return sessionId === null ? [] : [{ ...wait, sessionId }]
      })
      return [...now, ...pausedLimitsWaits.filter((wait) => !now.some(({ projectId }) => projectId === wait.projectId))]
    })
    continuer = made
  }
  return continuer
}

/**
 * The Project's Orchestrator is not opened — by main itself or for a window — until the returned
 * function is called (AppOrchestrators). The removal of the Demo project holds it while it closes
 * the demo's Sessions and deletes the folder (worfy-onboarding ticket 10).
 */
export function keepClosed(projectId: string): () => void {
  keptClosed.set(projectId, (keptClosed.get(projectId) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const left = (keptClosed.get(projectId) ?? 1) - 1
    if (left > 0) keptClosed.set(projectId, left)
    else keptClosed.delete(projectId)
  }
}

function openActive(): void {
  try {
    const active = projectStore().active()
    if (active) {
      sharedOrchestrators()
        .open(active.id)
        .catch((error: unknown) => console.error(`[orchestrator] could not open the Orchestrator of ${active.id}`, error))
    }
  } catch (error) {
    console.error('[orchestrator] could not open the Orchestrator of the active Project', error)
  }
}

/**
 * Opens the Orchestrator of every Project a screen of a Linked machine shows (worfy-link ticket
 * 09, projects/holds.ts), as for the active Project. Opening one that is open does nothing.
 */
function openHeld(): void {
  for (const projectId of projectHolds().projectIds()) {
    try {
      sharedOrchestrators()
        .open(projectId)
        .catch((error: unknown) => console.error(`[orchestrator] could not open the Orchestrator of ${projectId}`, error))
    } catch (error) {
      console.error(`[orchestrator] could not open the Orchestrator of the held Project ${projectId}`, error)
    }
  }
}

/** Reads a file as text; null when it is not there. */
async function textOf(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return null
    throw error
  }
}

/** Every line of a file, read in chunks as the Session view reads a transcript; a torn last line is left out. */
async function linesOf(path: string): Promise<string[]> {
  const lines: string[] = []
  let chunk = await readNewLines(path)
  for (const line of chunk.lines) lines.push(line)
  while (chunk.more) {
    chunk = await readNewLines(path, chunk.cursor)
    for (const line of chunk.lines) lines.push(line)
  }
  return lines
}

/** When a file was last written; null when it is not there. */
async function modifiedAtOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs
  } catch {
    return null
  }
}

const run: RunProgram = (file, args, options) =>
  new Promise((done, fail) => execFile(file, [...args], { ...options, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => (error ? fail(error) : done(stdout))))

/** How often the wait for a previous process of a Session asks whether it is gone. */
const EXIT_POLL_MS = 250

/**
 * What the checks of a Session a restart cut off read and do on the machine (continuity.ts, RestartCheckDeps): its
 * transcript — the Claude home (read only, ADR-0005) for a Claude Code Session, its Vendor's history for a Codex
 * thread —, its previous process, the wait for its exit and its kill. The continuation of a person's Sessions
 * (continueAfterRestart) and of a scheduled run's (src/main/schedules/app.ts, worfy-schedules ticket 16) share them.
 */
export function restartCheckParts(claude = new ClaudeHomeRegistry({ homes: claudeHomes })): RestartCheckDeps {
  return {
    transcript: async (project, record) => {
      const id = record.vendorSessionId
      if (id === null) return null
      if (record.vendor !== 'claude') return { entries: await vendorDriver(record.vendor).history.read(id, project.root), subagents: [] }
      return claudeTranscript(() => claude.transcriptPath({ path: project.root, local: true }, id), {
        lines: linesOf,
        // The end of the Session's transcript back to the cut-off turn, and only the Subagents written since:
        // a long Session read whole crashed worfy at every start (claudeTranscript).
        last: (file, enough, bound) => (bound === undefined ? lastLinesOf(file, enough) : lastLinesOf(file, enough, bound, 'stop')),
        modifiedAt: modifiedAtOf,
        names: async (dir) => (await readdir(dir).catch(() => [])).map(String),
        parse: (lines) => parseTranscriptLines(lines),
      })
    },
    previous: async (project, record) => {
      // Codex: worfy's own app-server per Session, no record of it under the Claude home (spec, risk 10).
      if (record.vendor !== 'claude' || record.vendorSessionId === null) return null
      const running = (await claude.live({ path: project.root, local: true })).filter((live) => live.sessionId === record.vendorSessionId)
      if (running.length === 0) return null
      const listing = await processListing(process.platform, run)
      // The Orchestrator may be open already, resumed on this very session: main opens the active Project's at the start.
      const own = record.kind === 'orchestrator' ? (sharedOrchestrators().liveSession(project.id)?.pids() ?? []) : []
      for (const found of running) {
        if (found.entrypoint === 'sdk-ts' && own.includes(found.pid)) continue
        const state = parentState(process.platform, listing, found.pid, process.pid)
        if (state === 'gone') continue
        // Another program's Claude Code (a terminal, Claude desktop) is never the Session worfy left behind.
        const ours = found.entrypoint === undefined || found.entrypoint === 'sdk-ts'
        return { pid: found.pid, orphan: ours && state === 'orphan' }
      }
      return null
    },
    exited: async (previous, withinMs) => {
      const until = Date.now() + withinMs
      for (;;) {
        if ((await processState(previous.pid, previous.procStart)) === 'gone') return true
        if (Date.now() >= until) return false
        await new Promise((done) => setTimeout(done, EXIT_POLL_MS))
      }
    },
    kill: (previous) => void process.kill(previous.pid, 'SIGKILL'),
  }
}

let retryHeld: (projectId: string) => void = () => undefined

/**
 * A Run of the Project left its Orchestrator, or it is known that none has a claim on it (ipc/autopilot.ts): what waited
 * for that goes on (worfy-polish ticket 183). Nothing while nothing is held.
 */
export function heldMayGo(projectId: string): void {
  queueMicrotask(() => retryHeld(projectId))
}

let goOnWithWave: (projectId: string) => void = () => undefined

/**
 * The Update these Projects' Orchestrators finished their Wave for went without its restart (WaveBoundary.letGo): each is
 * told so and goes on with its Epic (worfy-polish ticket 447). Before the continuation of this start began there is
 * nothing to do: it takes what the Update state keeps for them.
 */
export function wavesGoOn(projectIds: readonly string[]): void {
  for (const projectId of projectIds) goOnWithWave(projectId)
}

/**
 * The continuation of the Sessions a restart of worfy cut off (continuity.ts, worfy-continuity ticket 05), over the
 * app's parts: every Project's `live-sessions.json`, the Claude home (read only, ADR-0005) for a Claude Code
 * Session's transcript and its previous process, a Codex thread through its driver's history, the Orchestrators,
 * the Session Nodes and the record of live Sessions for the count of continuations.
 */
export async function continueAfterRestart(): Promise<void> {
  const claude = new ClaudeHomeRegistry({ homes: claudeHomes })
  const projects = projectStore()
  /** The Project whose Orchestrator Session `sessionId` is now; undefined for any other Session. */
  const projectOf = (sessionId: string): string | undefined => projects.list().find(({ id }) => sharedOrchestrators().liveSession(id)?.id === sessionId)?.id
  /** The Projects whose Orchestrator got a message or began a turn since this start, whichever its Session was then. */
  const worked = new Set<string>()
  /** Of these, the Projects where a message takes the place of the Wave a restart cut off (not carriesOn); true: a person's. */
  const ledElsewhere = new Map<string, boolean>()
  /**
   * What is older than a Project's Wave and so no answer to it, as it was let go: the ids of the messages held in the queue of
   * its Orchestrator and of the Interrupt before it, and the versions of the Updates whose word waited there, held or not.
   */
  const stood = new Map<string, ReadonlySet<string>>()
  /**
   * Whether a message goes on with the work the Orchestrator has, so it takes no Wave's place. The word of an Update does
   * for the Wave of that Update or a later one alone: after a newer one's the Orchestrator starts no Wave before the next restart.
   */
  const carriesOn = (projectId: string, { own, update }: PromptMarks): boolean =>
    own === true && (update === undefined || stood.get(projectId)?.has(update) === true || heldWaves(updateStateFile()).some((held) => held.projectId === projectId && held.version === update))
  /** The messages and Interrupts of a person that held a Wave: they hold the Wave of a later Update too, never `stood`. */
  const heldWave = new Set<string>()
  const observe = (): (() => void) => sharedRegistry().observe((sessionId, event) => {
    // A turn that failed with its process ends what waited for it, as any end does.
    const over = event.type === 'state' && (event.state === 'idle' || event.state === 'error')
    if (event.type !== 'queue' && event.type !== 'prompt' && !over && !(event.type === 'state' && event.state === 'busy')) return
    const projectId = projectOf(sessionId)
    if (projectId === undefined) return
    if (event.type === 'queue' || over) {
      // One about to go is out of the queue already: its `prompt` comes before the lift. Back with a person, after a Run: a
      // queue that waited for that goes back too.
      if (continuity.queueChanged(projectId) || over) queueMicrotask(() => lift(projectId))
      return
    }
    worked.add(projectId)
    // A turn no message began (the report of a background task) takes no Wave's place.
    if (event.type !== 'prompt' || carriesOn(projectId, event)) return
    const byPerson = event.update === undefined && sharedOrchestrators().liveSession(projectId)?.unattended !== true
    ledElsewhere.set(projectId, byPerson)
    continuity.tookPlace(projectId, byPerson)
  })
  const runClaim = (projectId: string): RunClaim =>
    sharedOrchestrators().liveSession(projectId)?.unattended === true ? 'owns' : (autopilotModule?.existingAutopilot()?.claim(projectId) ?? 'unknown')
  const continuity = new Continuity({
    run: runClaim,
    paused: (projectId) => projects.paused(projectId),
    untouched: (projectId, nodeId, sessionId) => {
      if (nodeId !== null) return sharedNodeSessions().keepsRestart(nodeId)
      // A Wave has no session of its own; it waits behind the turn of the record.
      if (sessionId === null) return !ledElsewhere.has(projectId)
      if (worked.has(projectId)) return false
      // "New Orchestrator Session" during the pause: the Session cut off is no longer the Orchestrator's.
      const node = layoutStore().get(projectId).layout.nodes.find((each) => each.kind === ORCHESTRATOR_KIND)
      return node !== undefined && readOrchestratorData(node.data).sessionId === sessionId
    },
    behind: (projectId) => {
      const session = sharedOrchestrators().liveSession(projectId)
      if (session === null) return null
      const old = (id: string): boolean => stood.get(projectId)?.has(id) === true
      const messages = session.queuedMarks().filter((each) => !(each.held && old(each.id)) && !carriesOn(projectId, each))
      const theirs = messages.filter((each) => each.update === undefined && each.run !== true).map((each) => each.id)
      const interrupt = session.interruptId !== null && !old(session.interruptId) ? [session.interruptId] : []
      if (continuity.waveWaits(projectId)) for (const id of [...interrupt, ...theirs]) heldWave.add(id)
      if (interrupt.length > 0) return 'interrupt'
      if (theirs.length > 0) return 'message'
      if (messages.length > 0) return messages.some((each) => each.update !== undefined) ? 'update' : 'run'
      return session.sendsNow ? null : 'turn'
    },
    tell: (projectId, line) => {
      const session = sharedOrchestrators().liveSession(projectId)
      // Not from within the event of the queue.
      if (session !== null) queueMicrotask(() => session.notice(line))
      return session !== null
    },
    hold: (projectId, record) => tellLiveSessions((watcher) => watcher.hold(projectId, record)),
    release: (projectId, nodeId) => tellLiveSessions((watcher) => watcher.release(projectId, nodeId)),
    projects: () => projects.list().map((project) => ({ id: project.id, root: project.path, dataDir: projects.dataDir(project.id) })),
    // From the watcher, which reads each file before this run writes it (worfy-polish ticket 332).
    before: (project) => {
      let records: readonly LiveSession[] = []
      tellLiveSessions((watcher) => {
        records = watcher.before(project.id)
      })
      return records
    },
    decided: (projectId, nodeId) => tellLiveSessions((watcher) => watcher.decided(projectId, nodeId)),
    keep: (projectId, nodeId, turnTold) => tellLiveSessions((watcher) => watcher.keep(projectId, nodeId, turnTold)),
    // From the watcher too: it follows every Session from the first, before this function is called.
    worked: (_projectId, nodeId) => {
      let found = false
      tellLiveSessions((watcher) => {
        found = watcher.worked(nodeId)
      })
      return found
    },
    replaced: (projectId, sessionId) => {
      const session = sharedOrchestrators().liveSession(projectId)
      return session !== null && (session.unattended || session.sdkId !== sessionId)
    },
    ...restartCheckParts(claude),
    orchestrator: (projectId) => sharedOrchestrators().openSession(projectId),
    node: (projectId, nodeId, sessionId) => sharedNodeSessions().started(projectId, nodeId, sessionId),
    keptSession: (projectId, nodeId) => sharedNodeSessions().keptSessionOf(projectId, nodeId),
    interrupted: (projectId, nodeId, mark) => sharedNodeSessions().interrupted(projectId, nodeId, mark),
    noteContinued: (nodeId, at) => tellLiveSessions((live) => live.noteContinued(nodeId, at)),
    notContinued: (nodeId, at) => tellLiveSessions((live) => live.notContinued(nodeId, at)),
    updatedAt: async () => {
      const text = await textOf(restartFile(updateDir()))
      const parsed = text === null ? null : restartRecordSchema.safeParse(JSON.parse(text))
      if (parsed?.success !== true) return null
      const { action, sha, at } = parsed.data
      const running = (await import('../ipc/update')).appRunning().commit
      // An install that did not take effect updated nothing, and no message says it did (worfy-polish ticket 447).
      return action === 'install' && running !== '' && !sameCommit(running, sha) ? null : Date.parse(at)
    },
    now: appNow,
    clock: clockText,
    // After a restart at a Wave boundary (worfy-dev-speed ticket 07): the record of it, the count of such
    // continuations in the Update state, and the Epic's wave-brief by the Harness on the machine.
    wave: {
      restart: async () => waveRestart(updateDir(), (await import('../ipc/update')).appRunning().commit),
      continued: (projectId, now) => waveContinuedOf(updateStateFile(), projectId, now),
      note: (projectId, at) => noteWaveContinued(updateStateFile(), projectId, at),
      forget: (projectId, at) => forgetWaveContinued(updateStateFile(), projectId, at),
      held: () => heldWaves(updateStateFile()),
      hold: (held) => {
        holdWave(updateStateFile(), held)
        const byPerson = ledElsewhere.get(held.projectId)
        if (byPerson !== undefined) continuity.tookPlace(held.projectId, byPerson)
      },
      release: (projectId) => releaseWave(updateStateFile(), projectId),
      settle: (projectId) => settleWave(updateStateFile(), projectId),
      waits: (projectId) => boundaryWaits(updateStateFile(), projectId),
      over: () => boundaryMessageOver(updateDir(), updateStateFile()),
      brief: async (projectId, epic) => {
        const harness = locateHarness(harnessHomes(claudeHome()))
        const { path: root } = projects.get(projectId)
        const scripts = await harnessScriptEnv()
        const env = { ...scriptEnv(harness, scripts), ...(await briefAccount(root, epic, scripts)) }
        return waveBriefOf(harness.binDir, root, epic, env, (script, args) => harnessScriptCommand(script, args, env))
      },
    },
  })
  const report = (outcomes: readonly ContinuityOutcome[]): void => {
    for (const outcome of outcomes) console.warn(`[continuity] ${outcome.projectId} ${outcome.nodeId} (${outcome.kind}): ${outcome.outcome}${outcome.reason === null ? '' : `: ${outcome.reason}`}`)
  }
  /** The run and the resumes under way: each may still hold something. */
  let working = 1
  /** What is held in the Project goes on, when its pause is lifted (Continuity.resume asks). */
  const lift = (projectId: string): void => {
    if (projects.find(projectId) === undefined || !continuity.heldProjects().includes(projectId)) return
    working += 1
    void continuity
      .resume(projectId)
      .then(report)
      .catch((error: unknown) => console.error(`[continuity] the Sessions of ${projectId} held for its pause were not continued`, error))
      .finally(settle)
  }
  retryHeld = lift
  const follow = (): (() => void)[] => [
    observe(),
    projects.onChange(() => {
      const waits = takeLiftedLimitsWaits()
      if (waits.length > 0) {
        working += 1
        void waitOnForLimits(waits, hasWorked).finally(settle)
      }
      for (const projectId of continuity.heldProjects()) lift(projectId)
    }),
  ]
  /** The registry and the list of Projects, followed while something may be held. */
  let followed = follow()
  /** Nothing is held any more: they are followed no longer. */
  const settle = (): void => {
    working -= 1
    if (working > 0 || continuity.follows || pausedLimitsWaits.length > 0) return
    for (const unfollow of followed.splice(0)) unfollow()
  }
  const hasWorked = (projectId: string): boolean => worked.has(projectId)
  const run = async (): Promise<void> => {
    try {
      report(await continuity.run())
    } finally {
      await waitOnForLimits(takeLimitsWaits(updateStateFile(), appNow() - CONTINUE_WITHIN_MS), hasWorked)
    }
  }
  const ran = run()
  goOnWithWave = (projectId) => {
    working += 1
    if (followed.length === 0) followed = follow()
    const session = sharedOrchestrators().liveSession(projectId)
    const before = (session?.queuedMarks() ?? []).flatMap(({ id, held, update }) => [...(held ? [id] : []), ...(update === undefined ? [] : [update])])
    if (session !== null && session.interruptId !== null) before.push(session.interruptId)
    stood.set(projectId, new Set(before.filter((id) => !heldWave.has(id))))
    void ran
      .catch(() => undefined)
      .then(async () => {
        // What it did before its Wave was let go is no reason to keep it from going on.
        ledElsewhere.delete(projectId)
        report(await continuity.goOn(projectId))
        // One held here before takes this one up; what held it may be older than this one.
        lift(projectId)
      })
      .catch((error: unknown) => console.error(`[continuity] the Orchestrator of ${projectId} does not go on without the Update`, error))
      .finally(settle)
  }
  try {
    await ran
  } finally {
    settle()
  }
}

/**
 * What gh within the wave-brief of the Project at `root` runs as: GH_TOKEN of the account its Profile names, as every gh
 * call of the Project (accountForGh; worfy-polish ticket 484). A Profile that could not be read, or a login gh lacks, does
 * not keep the Epic from going on: gh then runs as its own account, and the log says why. `env`: for bin/profile.
 */
async function briefAccount(root: string, epic: string, env: HarnessScriptEnv): Promise<GhEnv> {
  const stub = process.env.WORFY_GH
  const run = ghRunner({ env: stub ? () => Promise.resolve(process.env) : async () => (await agentEnv()).env })
  try {
    return await accountAuth({ account: async (folder) => accountForGh(await readGithubAccount({ root: folder, claudeHome: claudeHome(), env, log: () => undefined })), run })(root)
  } catch (error) {
    console.warn(`[continuity] the wave-brief of ${epic} asks gh as gh's own account: ${redactSecrets(error instanceof Error ? error.message : String(error))}`)
    return {}
  }
}

/** The waits for the Limits of paused Projects (waitOnForLimits); a restart into an Update before the lift keeps them again. */
let pausedLimitsWaits: readonly KeptLimitsWait[] = []

/** Takes those whose Project is paused no more. */
function takeLiftedLimitsWaits(): readonly KeptLimitsWait[] {
  const all = pausedLimitsWaits
  const paused = (wait: KeptLimitsWait): boolean => projectStore().find(wait.projectId) !== undefined && projectStore().paused(wait.projectId)
  pausedLimitsWaits = all.filter(paused)
  return all.filter((wait) => !pausedLimitsWaits.includes(wait))
}

/**
 * The Orchestrators that waited for the Limits when worfy restarted itself into an Update wait on (worfy-polish ticket
 * 447): each is opened, as it was before the restart, and gets its continuation at the time it waited for. Not one that
 * `worked` since — the end of that turn decides —, whose Wave the pause holds, or that opens on another session; nor any
 * when the restart was more than an hour ago, as for a turn cut off (takeLimitsWaits). In a paused Project nothing is
 * opened, and the previous process of the Session neither waited for nor stopped, until the lift.
 */
async function waitOnForLimits(waits: readonly KeptLimitsWait[], worked: (projectId: string) => boolean): Promise<void> {
  const projects = projectStore()
  for (const wait of waits) {
    const { projectId, sessionId, vendor } = wait
    try {
      const project = projects.find(projectId)
      if (project === undefined || worked(projectId) || !autoContinueOn(projectId)) continue
      if (heldWaves(updateStateFile()).some((held) => held.projectId === projectId && held.settled !== true)) continue
      if (projects.paused(projectId)) {
        pausedLimitsWaits = [...pausedLimitsWaits, wait]
        // Made by now, so that a quit for an Update asks for them (keepsLimitsWaits).
        sharedOrchestratorContinue()
        continue
      }
      const record: LiveSession = { nodeId: ORCHESTRATOR_KIND, kind: 'orchestrator', vendor, vendorSessionId: sessionId, state: 'idle', queue: { items: [], held: false }, runId: null, lastEventAt: 0, continuedAt: [] }
      const reason = await allPreviousGone(restartCheckParts(), record, { id: projectId, root: project.path, dataDir: projects.dataDir(projectId) })
      const session = reason === null ? await sharedOrchestrators().openSession(projectId) : null
      if (session?.sdkId === sessionId && !worked(projectId) && sharedOrchestratorContinue().restoreLimitsWait(wait)) continue
      console.warn(`[continuity] the Orchestrator of ${projectId} does not wait on for the Limits: ${reason ?? 'it works, or runs another session, by now'}`)
    } catch (error) {
      console.warn(`[continuity] the Orchestrator of ${projectId} does not wait on for the Limits`, error)
    }
  }
}

let started = false
let continuing = false

/** Every open Orchestrator's status block is built again from the facts now. */
function statusChangedEverywhere(): void {
  if (shared === null) return
  try {
    for (const project of projectStore().list()) shared.statusChanged(project.id)
  } catch (error) {
    console.warn('[orchestrator] the status blocks could not be built after a change of the Stages', error)
  }
}

/**
 * The Tickets of every Project's workflow model, as `models` holds it now (WorkflowHub.model: nothing is started for a
 * Project no window watches, and its Tickets are forgotten).
 */
async function readTickets(models: Pick<WorkflowHub, 'model'>): Promise<void> {
  for (const project of projectStore().list()) {
    const model = await models.model(project.path).catch(() => null)
    if (model === null) ticketsOf.delete(project.path)
    else ticketsOf.set(project.path, model.tickets)
  }
}

/**
 * The status block reads `hub`'s Stages, and every open Orchestrator's block is built again when they change: at once
 * with the new Stages, and again once the Tickets of the workflow model (for the next Ticket) are read anew — the
 * Stages are computed after each change of that model.
 */
function followStages(hub: Pick<StageHub, 'current' | 'onChange'>, models: Pick<WorkflowHub, 'model'>): void {
  stages = hub
  hub.onChange(() => {
    statusChangedEverywhere()
    readTickets(models).then(statusChangedEverywhere, (error: unknown) => console.warn('[orchestrator] the Tickets for the status block could not be read', error))
  })
}

/** Opens the active Project; on the first window, once its page has loaded, continues the Sessions a restart cut off. */
function onWindow(_event?: unknown, window?: BrowserWindow): void {
  openActive()
  if (continuing || window === undefined) return
  continuing = true
  window.webContents.once('did-finish-load', () => {
    continueAfterRestart().catch((error: unknown) => console.error('[continuity] the Sessions cut off by the restart were not continued', error))
  })
}

/**
 * Subscribes main's own opening of Orchestrators; a second call does nothing. Subscribing reads
 * nothing: the Project list is read on the first window, not when this runs. Once the first window
 * has loaded, the Sessions a restart cut off are continued (continueAfterRestart): its page then
 * hears their events and notice lines.
 */
export function startOrchestrators(): void {
  if (started) return
  started = true
  // The app's Stages and workflow model, by a dynamic import as Autopilot is: ipc/pipeline.ts and ipc/workflow.ts are
  // modules of IPC handlers that the app loads anyway, and the status block only reads what its windows compute.
  void Promise.all([import('../ipc/pipeline'), import('../ipc/workflow')]).then(
    ([pipeline, workflow]) => followStages(pipeline.stageHub, workflow.workflowHub),
    (error: unknown) => console.warn('[orchestrator] could not load the Stages: the status block names no Epic', error),
  )
  app.on('browser-window-created', onWindow)
  projectHolds().onChange(openHeld)
  projectStore().onChange(({ activeId, previousActiveId }) => {
    if (activeId !== previousActiveId) openActive()
    shared?.retain(new Set(projectStore().list().map((project) => project.id)))
  })
}
