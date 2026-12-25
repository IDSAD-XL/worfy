// The Orchestrator's canvas tool `autopilot_start` (worfy-flight-recorder ticket 23, ADR-0091): a
// start of Autopilot that an agent asks for in a chat, confirmed by a person first.
//
// - A Session that runs unattended (Autopilot) is refused before any dialog: no one is there to
//   answer it. So is a call whose Session worfy cannot find: no one could tell whether it is. An
//   Orchestrator's Session whose run has stopped and which only waits to be given back (for its turn
//   or its background tasks) is no longer driven by a run: it gets the dialog, and the new run takes
//   it over as it is (Orchestrators.awaitsGiveBack, worfy-polish ticket 50).
// - The Assistant's Session is not in the Session registry (src/main/vendors/claude/assistant-session.ts
//   starts it past it): its server worfy-app says who asks (`assistant`), and it gets the dialog — no
//   Autopilot run ever drives it, and the person confirms as for any other Session (worfy-polish ticket 350).
// - While a run of the Project goes on, starts or waits for its Orchestrator, the refusal is
//   ChatStarts' own (chatRunningHint), also before any dialog, and nothing reaches the journal. An Epic or a Ticket the Project does not have is refused before
//   the dialog too (startRefusal): no one is asked about a start that cannot happen.
// - The dialog is the Start Autopilot window inside worfy, its "Agent asks" view
//   (src/renderer/autopilot/StartAutopilotModal.tsx; worfy-autopilot-queue ticket 11, owner's
//   decisions 10, 11 and 14 of that spec), no longer a native message box. The ask goes as the event
//   `autopilot.confirm.ask` (src/shared/ipc/autopilot-confirm.ts) to one window of the Machine of the
//   Project, which runs the Session and this tool (dialogOwner); a window that is minimised or hidden
//   is brought back first, one whose page has crashed or still loads is passed over (it would not hear the
//   question, worfy-polish ticket 425), and with no other worfy window the answer is NO_WINDOW_MESSAGE at once. Only
//   that window's answer (`autopilot.confirm.answer`) counts: a Linked machine's screen is a client
//   without a window (src/main/clients.ts), it gets no ask, and the `local` channels are closed to it.
//   The window names the Project, the Epic, the named Tickets and the Session that asks, and counts
//   down CONFIRM_WAIT_MS (10 minutes, as a Card's `session.ask`); without an answer by then the window
//   gets `autopilot.confirm.close` and the answer is NO_ONE_CONFIRMED. A window closed meanwhile, or
//   one whose page was reloaded or crashed (the question went with it, worfy-polish ticket 421),
//   answers NO_WINDOW_MESSAGE, and the agent may ask again. The time is
//   up by the wall clock (wallTimer), as the countdown of the window shows it: a sleep of the computer is in
//   it for both, and only main says that it is over. One ask per Project at a time. Nothing guards the window against a
//   click an agent makes in it (owner's decision 14 of the spec, 2026-11-05).
// - The person chooses the Run mode of this run in the window (worfy-resource-planner ticket 06,
//   ADR-0093): Fastest, Budget-aware or Start window, the default of Settings → Autopilot chosen.
//   The focus is on Cancel, so Enter alone starts nothing; Esc is Cancel.
// - The ask carries the Epic forecast (dialogLines, src/shared/autopilot/forecast-lines.ts): the
//   per-Ticket samples and Wave durations of the Project's recent run journals, the Waves left of the
//   same fresh workflow read the start is checked on (only the named Tickets in a run over them), the
//   app's Limits now and the reserve and window of Settings. Journals that cannot be read leave the
//   forecast out; the window still asks.
// - A queue of Epics (`epics`, worfy-autopilot-queue ticket 15): every Epic of it is checked before the
//   ask as the one Epic is, the ask carries the queue (`epics`, when more than one) and the forecast of
//   all their Waves left, one Epic after another, and the start goes with the queue. In the window's
//   "Queue" view (ticket 16) the person may untick Epics of it and reorder them: the answer then carries
//   the ticked Epics in their order, and the run starts over exactly those. A list that is empty, names
//   an Epic twice or one the Session did not ask for is refused (queueRefusal): nothing starts. An answer
//   without a list starts the queue as asked.
// - A refusal after the person's click (startFromChat's checks, a queue that cannot start) goes back to the window
//   they clicked in, as the answer of `autopilot.confirm.answer`, besides the Session: the Session may have ended
//   while the window waited, and the person would see nothing (worfy-polish ticket 350).
// - A start goes to startFromChat with `by: 'tool'` and its mode (src/main/autopilot/chat-start.ts),
//   as the command typed in a chat: the same run as the button. While the Orchestrator is busy, also
//   in the turn that asked, the run is accepted and waits for it (WAIT_MESSAGE, worfy-autopilot-queue ticket 07).
import { BrowserWindow } from 'electron'
import { ticketNumber } from '../../shared/actions/render-template'
import type { LimitsState } from '../../shared/agent/limits'
import { budgetFromSettings, type AutopilotBudget } from '../../shared/autopilot/budget'
import { vendorLimitsOf, type VendorLimits } from '../../shared/autopilot/budget-window'
import { epicForecast, remainingWaves } from '../../shared/autopilot/forecast'
import { dialogLines } from '../../shared/autopilot/forecast-lines'
import type { JournalEvent } from '../../shared/autopilot/journal'
import { waveSamples } from '../../shared/autopilot/limits-estimate'
import { RUN_MODES, type RunMode } from '../../shared/autopilot/run-mode'
import { waveDurationP90 } from '../../shared/autopilot/wave-duration'
import { autopilotConfirmAsk, autopilotConfirmClose, type AutopilotConfirmAnswer } from '../../shared/ipc/autopilot-confirm'
import { autopilotRunOf, type AutopilotRunSettings } from '../../shared/settings/app-settings'
import type { WorkflowModel } from '../../shared/workflow/types'
import { onNewDocument, onPageGone, type NavigatingClient } from '../clients'
import { projectStore } from '../projects/store'
import { claudeHome } from '../storage/paths'
import { harnessScriptEnv } from '../harness/script-env'
import { emit, type EventTarget } from '../ipc/index'
import { appWindows, isSignInContents } from '../sign-in-windows'
import { readWorkflow } from '../workflow/reader'
import type { ChatStartAnswer, ChatStartRequest } from './chat-start'
import { wallTimer } from './limits-wait'
import { startRefusal } from './run'

/** How long the window waits for a person: as long as a Card's `session.ask` (owner's answer Q2). */
export const CONFIRM_WAIT_MS = 10 * 60_000

/** The answer when the window had no answer in CONFIRM_WAIT_MS. */
export const NO_ONE_CONFIRMED = 'No one confirmed the start of Autopilot within 10 minutes. Nothing started.'

/** The answer when the person chose "Cancel". */
export const CANCELED_MESSAGE = 'The user chose Cancel in the Start Autopilot window: Autopilot did not start.'

/** The answer to a Session that runs unattended: no dialog is shown. */
export const UNATTENDED_MESSAGE = 'No one is at this Session to confirm a start of Autopilot: it runs unattended (worfy Autopilot). Nothing started.'

/** The answer when worfy cannot tell which Session asked, so cannot tell whether a person is there. */
export const UNKNOWN_SESSION_MESSAGE = 'worfy cannot tell which Session asked, so no one can confirm a start of Autopilot. Nothing started.'

/** The answer while a dialog of this Project waits already. */
export const CONFIRM_PENDING_MESSAGE = 'A start of Autopilot in this Project already waits for the user to confirm it. Nothing started.'

/** The answer when the Project's Machine has no worfy window whose page hears the ask, or the one that asked closed, reloaded or crashed. */
export const NO_WINDOW_MESSAGE =
  "No worfy window on the Project's Machine asks the user to confirm this start of Autopilot: none is open, its page is still loading, or it was closed, reloaded or crashed. Nothing started."

/** The answer when the window was open for another start already, so the ask was not shown. */
export const WINDOW_OCCUPIED_MESSAGE = 'The Start Autopilot window of worfy is open for another start, so this one was not shown. Nothing started.'

/** What the window hears when it answers an ask that main waits for no longer. */
export const ASK_OVER_MESSAGE = 'worfy no longer waits for this answer. Nothing started.'

/** What the window names. */
export interface AutopilotPrompt {
  projectId: string
  /** The Project's name, as its list shows it. */
  project: string
  epic: string
  /** The queue of Epics the run goes through, the first being `epic`, when it has more than one; absent: the Epic alone. */
  epics?: readonly string[] | undefined
  /** The named Tickets; absent: the whole Epic. */
  tickets?: readonly number[] | undefined
  /** The id of the Session that asks. */
  session: string
  /** The Assistant asks: the window says so instead of the id. */
  assistant?: true | undefined
  /** The default Run mode of Settings → Autopilot, chosen when the window opens. */
  mode: RunMode
  /** The forecast lines of the start (dialogLines); empty: none. */
  forecast: readonly string[]
}

/**
 * What became of the ask: the Run mode the person started in — with `epics`, the Epics of the queue the
 * person left ticked, in their order — or why nothing starts; 'no-window': there was no window to show it
 * on, or its page was loading, or it closed, or its page was reloaded or crashed; 'occupied': the window was busy with another start.
 */
export type Confirmation = RunMode | { mode: RunMode; epics: readonly string[] } | 'cancel' | 'timeout' | 'no-window' | 'occupied'

const NOT_STARTED = 'Autopilot did not start.'

const isRunMode = (answer: AutopilotConfirmAnswer): answer is RunMode => (RUN_MODES as readonly string[]).includes(answer)

/** Why the Epics the window answered cannot start in place of `queue`, the one asked for; null when they are a part of it. */
export function queueRefusal(queue: readonly string[], chosen: readonly string[]): string | null {
  if (chosen.length === 0) return `The Start Autopilot window answered no Epic: ${NOT_STARTED}`
  const seen = new Set<string>()
  for (const epic of chosen) {
    if (seen.has(epic)) return `The Start Autopilot window answered Epic ${epic} twice: ${NOT_STARTED}`
    if (!queue.includes(epic)) return `The Start Autopilot window answered Epic ${epic}, which the Session did not ask for: ${NOT_STARTED}`
    seen.add(epic)
  }
  return null
}

const ticketsText = (tickets: readonly number[]): string => `${tickets.length === 1 ? 'Ticket' : 'Tickets'} ${tickets.map(ticketNumber).join(', ')}`

/** A window of this Machine as an ask uses it: its page gets the events, and its close, a new document in it or its crash ends the ask. */
export interface AskWindow {
  readonly webContents: EventTarget & Pick<NavigatingClient, 'on'> & { readonly id: number; isDestroyed(): boolean; isCrashed(): boolean; isLoadingMainFrame(): boolean }
  isDestroyed(): boolean
  once(event: 'closed', listener: () => void): unknown
  removeListener(event: 'closed', listener: () => void): unknown
}

/** An ask a window has not answered yet. */
interface PendingAsk {
  /** The webContents id of the window asked: only its answer counts. */
  sender: number
  done(answer: Confirmation): void
  /** Why nothing starts after the person's choice of a Run mode; null when the start went. Never rejects. */
  refused: Promise<string | null>
}

/** Whether the page of a window hears an ask: the window is open, its page is loaded and has not crashed (worfy-polish ticket 425). */
function hears(window: AskWindow): boolean {
  if (window.isDestroyed() || window.webContents.isDestroyed()) return false
  return !window.webContents.isCrashed() && !window.webContents.isLoadingMainFrame()
}

/**
 * The asks in the windows of this Machine: each goes to one window as `autopilot.confirm.ask` and
 * waits for that window's `autopilot.confirm.answer`. After `waitMs` of the wall clock the window gets
 * `autopilot.confirm.close` and the answer is 'timeout'; a window closed meanwhile answers 'no-window', and so does
 * one whose page is gone: a new document in it (View ▸ Reload) or the end of its renderer. A page that has crashed or still loads is not asked: 'no-window' at once.
 */
export class WindowAsks {
  private readonly pending = new Map<string, PendingAsk>()
  private made = 0
  /** The webContents whose page is followed: the listeners of clients.ts stay, so each gets them once. */
  private readonly followed = new WeakSet<AskWindow['webContents']>()

  constructor(private readonly waitMs: number = CONFIRM_WAIT_MS) {}

  /** `refused`: what became of the start the person chose, for the window that asked (answer). */
  ask(owner: AskWindow, prompt: AutopilotPrompt, refused: Promise<string | null> = Promise.resolve(null)): Promise<Confirmation> {
    if (!hears(owner)) return Promise.resolve('no-window')
    this.made += 1
    const id = `ask-${this.made}`
    return new Promise<Confirmation>((resolve) => {
      const finish = (answer: Confirmation): void => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        cancelTimer()
        owner.removeListener('closed', onClosed)
        resolve(answer)
      }
      const onClosed = (): void => finish('no-window')
      const cancelTimer = wallTimer()(Date.now() + this.waitMs, () => {
        if (!owner.webContents.isDestroyed()) emit(owner.webContents, autopilotConfirmClose, { id })
        finish('timeout')
      })
      this.pending.set(id, { sender: owner.webContents.id, done: finish, refused })
      owner.once('closed', onClosed)
      this.follow(owner.webContents)
      emit(owner.webContents, autopilotConfirmAsk, {
        id,
        projectId: prompt.projectId,
        project: prompt.project,
        epic: prompt.epic,
        ...(prompt.epics === undefined || prompt.epics.length < 2 ? {} : { epics: [...prompt.epics] }),
        ...(prompt.tickets === undefined || prompt.tickets.length === 0 ? {} : { tickets: [...prompt.tickets] }),
        session: prompt.session,
        ...(prompt.assistant === true ? { assistant: true as const } : {}),
        mode: prompt.mode,
        forecast: [...prompt.forecast],
        waitMs: this.waitMs,
      })
    })
  }

  /** Ends the asks that wait in the page of `contents` once that page is gone, with the question in it. */
  private follow(contents: AskWindow['webContents']): void {
    if (this.followed.has(contents)) return
    this.followed.add(contents)
    const { id } = contents
    const gone = (): void => {
      for (const ask of [...this.pending.values()]) if (ask.sender === id) ask.done('no-window')
    }
    onNewDocument(contents, gone)
    onPageGone(contents, gone)
  }

  /**
   * The answer of the window whose webContents id is `sender` to ask `id`; `epics`, with a Run mode: the
   * Epics of the queue left ticked, in their order. An ask that is over (its time was up, its window
   * closed, its page gone) takes it and changes nothing; another window's answer is refused. Resolves, once the start went or was
   * refused, to why nothing started after a Run mode; to null when it went, and at once for any other answer.
   */
  answer(id: string, answer: AutopilotConfirmAnswer, sender: number, epics?: readonly string[]): Promise<string | null> {
    const pending = this.pending.get(id)
    if (pending === undefined) return Promise.resolve(isRunMode(answer) ? ASK_OVER_MESSAGE : null)
    if (pending.sender !== sender) throw new Error('This window was not asked to confirm this start of Autopilot')
    pending.done(epics !== undefined && isRunMode(answer) ? { mode: answer, epics: [...epics] } : answer)
    return isRunMode(answer) ? pending.refused : Promise.resolve(null)
  }
}

let appAsks: WindowAsks | null = null

/** The asks of the app, one for every Session and every window. */
export function sharedWindowAsks(): WindowAsks {
  appAsks ??= new WindowAsks()
  return appAsks
}

/** The windows of this Machine as dialogOwner reads them. */
export interface LocalWindows {
  getFocusedWindow(): BrowserWindow | null
  getAllWindows(): BrowserWindow[]
}

/**
 * The window of this Machine the dialog goes on, of those whose page hears the ask (hears): the focused
 * one when it is on screen, else the first one on screen, else the first one there is, restored and shown
 * first; null when there is none (macOS keeps the app running without a window). An Integration's sign-in window is a service's
 * page, not worfy's (src/main/sign-in-windows.ts): the dialog never goes there, where nobody would see it.
 */
export function dialogOwner(windows: LocalWindows = BrowserWindow): BrowserWindow | null {
  const onScreen = (window: BrowserWindow): boolean => window.isVisible() && !window.isMinimized()
  const focused = windows.getFocusedWindow()
  if (focused !== null && hears(focused) && !isSignInContents(focused.webContents) && onScreen(focused)) return focused
  const live = appWindows(windows.getAllWindows()).filter(hears)
  const shown = live.find(onScreen)
  if (shown !== undefined) return shown
  const [first] = live
  if (first === undefined) return null
  if (first.isMinimized()) first.restore()
  first.show()
  return first
}

/** A call of the tool, as the canvas server of one Session makes it. */
export interface AutopilotToolRequest {
  projectId: string
  epic: string
  /** A queue of Epics, the first being `epic` (worfy-autopilot-queue ticket 15); absent: the Epic alone. */
  epics?: readonly string[] | undefined
  /** The named Tickets; absent: the whole Epic. */
  tickets?: readonly number[] | undefined
  /** The calling Session's id (the SDK id, which the Session registry keys it by); null before it is known. */
  session: string | null
  /** The calling Session is the Assistant's, as its own server worfy-app says: the Session registry does not hold it, and no run drives it. */
  assistant?: true
}

export interface AutopilotToolDeps {
  /** Whether the Session runs unattended now; null when the app has no such Session. */
  unattended(sessionId: string): boolean | null
  /** Whether the Session is an Orchestrator's whose run has stopped and which only waits to be given back (Orchestrators.awaitsGiveBack). */
  awaitsGiveBack(sessionId: string): boolean
  /** Why a start from a chat is refused now: a run of the Project under way, starting or waiting for its Orchestrator (ChatStarts.busyRefusal); null when none. */
  busy(projectId: string): string | null
  /** A fresh read of the Project's Epics and Tickets. */
  workflow(projectId: string): Promise<Pick<WorkflowModel, 'epics' | 'tickets' | 'error'>>
  /** The Project's name, as its list shows it. */
  projectName(projectId: string): string
  /** Asks the person in a window of this Machine (WindowAsks.ask on dialogOwner), which hears of a `refused` start. */
  confirm(prompt: AutopilotPrompt, refused: Promise<string | null>): Promise<Confirmation>
  /** The start from a chat (ChatStarts.startFromChat). */
  startFromChat(request: ChatStartRequest): Promise<ChatStartAnswer>
  /** What the dialog's forecast and its default mode read. */
  forecast: ForecastSources
}

/** What the dialog's forecast and its default mode read (worfy-resource-planner ticket 06). */
export interface ForecastSources {
  /** The events of the Project's recent runs, one list per journal (readRecentRuns); a rejection leaves the forecast out. */
  runs(projectId: string): Promise<JournalEvent[][]>
  /** The app's Limits now, of the Project's Claude Code account (worfy-accounts ticket 07). */
  limits(projectId?: string): LimitsState
  /** Settings → Autopilot: the default Run mode and the Start window, and the budget with its reserve. */
  settings(): { run: AutopilotRunSettings; budget: AutopilotBudget }
  now(): number
  /**
   * The Vendor of the Project's Orchestrator and its windows when it is not Claude (worfy-multi-vendor
   * ticket 38): the samples and the lines are that Vendor's. Absent or undefined: Claude.
   */
  vendor?(projectId: string): VendorLimits | undefined
}

/**
 * The forecast lines of the dialog for the Epics of `queue`, each one's Waves left after the one before's
 * (only the named Tickets when there are any); none when the journals cannot be read.
 */
async function forecastLines(sources: ForecastSources, projectId: string, model: Pick<WorkflowModel, 'tickets'>, queue: readonly string[], tickets: readonly number[] | undefined, settings: ReturnType<ForecastSources['settings']>): Promise<string[]> {
  let runs: JournalEvent[][]
  try {
    runs = await sources.runs(projectId)
  } catch (error) {
    console.warn(`[autopilot] ${projectId}: the start dialog shows no forecast, the run journals cannot be read`, error)
    return []
  }
  const vendor = sources.vendor?.(projectId)
  const left = queue.map((epic) => remainingWaves(model.tickets, epic, tickets))
  const waves = { waves: left.flatMap((part) => part.waves), uncounted: left.flatMap((part) => part.uncounted) }
  const forecast = epicForecast({ samples: waveSamples(runs, vendor?.vendor), waves })
  return dialogLines({ forecast, wave: waveDurationP90(runs), limits: sources.limits(projectId), now: sources.now(), reserve: settings.budget.reserve, window: settings.run.window, ...(vendor === undefined ? {} : { vendor }) })
}

/** Answers a call of the tool: the text of a start, or throws the refusal. */
export type AutopilotStarter = (request: AutopilotToolRequest) => Promise<string>

/** The tool over `deps`; one dialog per Project at a time. */
export function autopilotStarter(deps: AutopilotToolDeps): AutopilotStarter {
  const asking = new Set<string>()
  return async ({ projectId, epic, epics, tickets, session, assistant }) => {
    if (session === null) throw new Error(UNKNOWN_SESSION_MESSAGE)
    const unattended = assistant === true ? false : deps.unattended(session)
    if (unattended === null) throw new Error(UNKNOWN_SESSION_MESSAGE)
    if (unattended && !deps.awaitsGiveBack(session)) throw new Error(UNATTENDED_MESSAGE)
    const busy = deps.busy(projectId)
    if (busy !== null) throw new Error(busy)
    if (asking.has(projectId)) throw new Error(CONFIRM_PENDING_MESSAGE)
    asking.add(projectId)
    let tell: (refusal: string | null) => void = () => undefined
    const refused = new Promise<string | null>((resolve) => {
      tell = resolve
    })
    try {
      const model = await deps.workflow(projectId)
      if (model.error !== null) throw new Error(`Cannot read the workflow: ${model.error.message}`)
      const queue = epics !== undefined && epics.length > 1 ? epics : [epic]
      for (const each of queue) {
        const refusal = startRefusal(model, each, each === epic ? tickets : undefined)
        if (refusal !== null) throw new Error(refusal)
      }
      const many = queue.length > 1 ? { epics: queue } : {}
      const settings = deps.forecast.settings()
      const forecast = await forecastLines(deps.forecast, projectId, model, queue, tickets, settings)
      const answer = await deps.confirm({ projectId, project: deps.projectName(projectId), epic, ...many, ...(tickets === undefined ? {} : { tickets }), session, ...(assistant === true ? { assistant } : {}), mode: settings.run.mode, forecast }, refused)
      if (answer === 'no-window') throw new Error(NO_WINDOW_MESSAGE)
      if (answer === 'occupied') throw new Error(WINDOW_OCCUPIED_MESSAGE)
      if (answer === 'timeout') throw new Error(NO_ONE_CONFIRMED)
      if (answer === 'cancel') throw new Error(CANCELED_MESSAGE)
      // The queue the person left in the window, a part of the one asked for; without a list, that one.
      const chosen = typeof answer === 'string' ? queue : answer.epics
      const refusal = queueRefusal(queue, chosen)
      if (refusal !== null) throw new Error(refusal)
      const [first = epic] = chosen
      const mode = typeof answer === 'string' ? answer : answer.mode
      const started = await deps.startFromChat({ projectId, epic: first, ...(chosen.length > 1 ? { epics: [...chosen] } : {}), ...(tickets === undefined ? {} : { tickets }), by: 'tool', session, mode })
      if (started.kind === 'refused') throw new Error(started.message)
      if (started.kind === 'after-turn') return started.message
      if (chosen.length > 1) return `Autopilot started a queue of ${chosen.length} Epics: ${chosen.join(', ')}.`
      return `Autopilot started ${tickets === undefined ? `Epic ${first}` : `${ticketsText(tickets)} of Epic ${first}`}.`
    } catch (error) {
      tell(error instanceof Error ? error.message : String(error))
      throw error
    } finally {
      tell(null)
      asking.delete(projectId)
    }
  }
}

let appStarter: AutopilotStarter | undefined

/**
 * The app's tool: the Session registry, the app's starts from a chat, the Project list, the run
 * journals, Limits and Settings of the forecast, and the Start Autopilot window of this Machine. The Autopilot module and the registry are loaded on the
 * first call: they load the canvas server, which loads this module. One for the canvas servers and the Assistant's
 * worfy-app alike, so a Project has one dialog at a time whoever asks.
 */
export function appAutopilotStarter(): AutopilotStarter {
  return (appStarter ??= makeAppStarter())
}

function makeAppStarter(): AutopilotStarter {
  let tool: Promise<AutopilotStarter> | null = null
  const load = async (): Promise<AutopilotStarter> => {
    const [{ sharedChatStarts }, { sharedRegistry }, { sharedOrchestrators }, { appProjectLimits }, { appSettingsStore }, { readRecentRuns }] = await Promise.all([
      import('../ipc/autopilot'),
      import('../agent/app-registry'),
      import('../agent/app-orchestrators'),
      import('../agent/project-limits'),
      import('../settings/store'),
      import('./journal'),
    ])
    return autopilotStarter({
      unattended: (sessionId) => {
        try {
          return sharedRegistry().get(sessionId).unattended
        } catch {
          return null
        }
      },
      awaitsGiveBack: (sessionId) => sharedOrchestrators().awaitsGiveBack(sessionId),
      busy: (projectId) => sharedChatStarts().busyRefusal(projectId),
      workflow: async (projectId) => (await readWorkflow({ root: projectStore().get(projectId).path, claudeHome: claudeHome(), env: harnessScriptEnv })).model,
      projectName: (projectId) => projectStore().get(projectId).name,
      confirm: (prompt, refused) => {
        const owner = dialogOwner()
        return owner === null ? Promise.resolve('no-window') : sharedWindowAsks().ask(owner, prompt, refused)
      },
      startFromChat: (request) => sharedChatStarts().startFromChat(request),
      // The same sources as the button's estimate (autopilot.estimate) and the run's start.
      forecast: {
        runs: (projectId) => readRecentRuns(projectId),
        limits: (projectId) => appProjectLimits(projectId).snapshot(),
        settings: () => {
          const settings = appSettingsStore().get()
          return { run: autopilotRunOf(settings), budget: budgetFromSettings(settings) }
        },
        now: () => Date.now(),
        // As appVendorLimits of the button's estimate (ipc/autopilot.ts): the Vendor the Project's Orchestrator runs on.
        vendor: (projectId) => {
          const vendor = sharedOrchestrators().runsOn(projectId)
          return vendorLimitsOf(vendor, appProjectLimits(projectId).windowsOf(vendor))
        },
      },
    })
  }
  return async (request) => {
    // A load that failed is tried again by the next call.
    tool ??= load().catch((error: unknown) => {
      tool = null
      throw error
    })
    return (await tool)(request)
  }
}
