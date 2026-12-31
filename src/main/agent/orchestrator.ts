// The Orchestrator of each Project: its main Session (CONTEXT.md, "Orchestrator") and the locked
// Node that shows it on the Canvas.
//
// open() finds the Project's Orchestrator Node in the Layout or creates it, then starts the
// Session in the Project's root: a new one, or the SDK session saved in the Node's `data`, resumed.
//
// The Node's data keeps only the SDK session id and the summed cost (ADR-0010). The model, effort
// and permission mode the user picked (ticket 19) are kept under the Node id in worfy's data folder
// (session-settings.ts); the Session starts (and resumes) with them. Everything else the Node
// shows lives in memory, in the Orchestrator's view: the model and the last status block come from the saved session's transcript when the
// Orchestrator opens (orchestrator-transcript.ts) and then from the live Session's events; the
// state is the live Session's. Views go to the windows on `orchestrator.changed`.
//
// Autopilot (worfy-daily ticket 04, ADR-0024) runs the Orchestrator unattended for the time of a
// run (setUnattended): its Session is started again with the unattended launch (ADR-0022),
// continuing the same SDK session, and started again attended when the run ends. With a turn still
// running or live background tasks it is not started again, which would kill them (ADR-0029): it goes
// back to a person as it runs, attended in the Node's own settings (worfy-autopilot-queue ticket 08);
// after a graceful Stop, or when that change fails, it is started again once the turn has ended and no
// background task lives. The settings of an unattended Session are not saved: its forced
// bypassPermissions would overwrite the mode the user picked for the Node. Going unattended is
// refused while a turn runs (also the last turn of a run that was just stopped), while background
// tasks of an attended Session live and while messages wait in the queue. A stopped run's Session
// that still waits to be given back is taken over by the next run as it is, without a relaunch, so
// its tasks live on (worfy-polish ticket 50). Going back to attended carries the queue over
// to the new Session. Before each Wave after a run's first, Autopilot asks for a new SDK session of
// the unattended Orchestrator (newUnattendedSession, worfy-throughput ticket 52): the old Session
// closes, as on "New Orchestrator Session", only while no turn, background task or queued message would be
// lost. Stop in Autopilot (worfy-week ticket 17, ADR-0050) gives the Orchestrator back
// at once instead (giveBackNow): its halted Session's process closes, and with it every background
// task and the turn the interrupt did not end.
//
// Each unattended Session starts with the Epic of the run that holds the Orchestrator (deps.waveEpic,
// worfy-continuity ticket 12): WORFY_EPIC in its agent's environment and a line of its system prompt, which the
// Harness's after-compact hook reads. An attended Session gets none; nor does "Run wave" by hand reach the
// environment of an Orchestrator already running, since the environment is fixed when its process starts.
//
// Every relaunch (worfy-week ticket 20, ADR-0064) starts the new Claude Code process only once the
// old one has exited (Session.exited: SIGKILL past the limit), so two processes never continue one
// SDK session. The new Session is live at once, `starting`, and holds what is sent to it meanwhile;
// setUnattended and giveBackNow answer once its process has started.
//
// The Orchestrator runs on the Project's defaultVendor (worfy-multi-vendor ticket 37), read when it
// starts — when it opens, and at "New Orchestrator Session" — and kept for every relaunch, so Autopilot's
// unattended Session and the give-back continue the same Vendor's session. The Node's data names
// the Vendor of the saved session (ADR-0095); when the Project's Vendor is another one, the
// Orchestrator starts a new session on it rather than resuming one its agent does not know. The
// Node's data keeps the old session, its Vendor and its cost until the new session's first init, so
// a start that fails on the new Vendor (nobody signed in, no binary) leaves the old one resumable.
// The Node's picked model and effort, which were the other Vendor's, go back to "Default"; the
// permission setting stays, and the new Vendor's driver reads it as its own nearest one
// (SessionPart.settingsFor). Autopilot drives the Orchestrator of either Vendor the same way,
// through its Session, but only on a Vendor whose `harness` capability holds: the guarantees of the
// workflow (gate, guards, read-only reviewers) are proven there (unattendedRefusal). A Vendor that
// turns the Harness's hooks off until the user approves them (Codex, worfy-multi-vendor ticket 39)
// is asked through its driver whether they are approved now, before each unattended start.
//
// A run started while the Orchestrator is busy waits for it (worfy-autopilot-queue ticket 07,
// ADR-0099): busy() says what keeps it busy — a turn, queued messages, live background tasks — by the
// same conditions that refuse setUnattended. Start now (takeNow) does not wait: it halts the Session,
// as Stop in Autopilot does, and starts it again unattended at once, so the old process ends its
// background tasks. The halted Session's queue does not go to the unattended Session: it is kept
// aside and goes, held, to the Session that gives the Orchestrator back attended, before the queue of
// the unattended one — a new Session, or the unattended one given back as it runs (ticket 08). Until
// then no Session has it, so the record of live Sessions is told of it (setAside): a quit in the middle
// of the run does not lose it (worfy-polish ticket 302).
//
// The Orchestrator's Session also runs under the Vendor account the Project uses (worfy-accounts ticket 06, ADR-0125),
// read with the Vendor when it starts and kept for every relaunch, as the Vendor is: Autopilot's unattended Session and
// the give-back go on under the account of the Session's record. The Node's data names the account of the saved session
// beside its Vendor; a saved session recorded under another account than the Project's now (or whose account's folder
// holds another sign-in since) is not resumed: the Orchestrator starts a new session, exactly as on another Vendor, and
// the Node keeps the old session, its account and its cost until the new session's first init.
//
// `/clear` begins another conversation in the same Session, and the user bound the Node, which stays: its manual Binding
// goes along with it, as on a Session Node (deps.bindings; worfy-polish ticket 423). A Session started anew — "New
// Orchestrator Session", Autopilot's next Wave, another Vendor or account — begins without the Binding of the one before.
// The Session's Browsers and Snippet terminals go along over `/clear` too (deps.nextConversation; ticket 439). A Session
// started anew lets the Browsers of the one before go: they are the user's own, driven by nobody (ticket 461).
//
// The status block the Node shows (worfy-adaptive-rules ticket 14): the app builds it
// (src/shared/agent/app-status.ts) from the Project's facts (deps.statusFacts) and the Session's own events — its
// Subagents, background tasks and turns — after each such event, for either Vendor alike; the block of the model's
// answer is not read. When the Project's facts change without an event of the Session (a Stage moved), the app calls
// statusChanged (worfy-adaptive-rules ticket 15). A saved session opens with the block of its transcript
// (orchestrator-transcript.ts) until the first one is built.
import { isOwnerCheckList } from '../../shared/actions/render-template'
import type { BackgroundTask } from '../../shared/agent/background-tasks'
import type { AgentEvent } from '../../shared/agent/events'
import { buildStatusBlock, NO_PROJECT_FACTS, type Mask, type ProjectStatusFacts, type SessionActivity, type StatusFacts } from '../../shared/agent/app-status'
import { DEFAULT_SETTINGS, sameSettings, type SessionSettings } from '../../shared/agent/settings'
import {
  ORCHESTRATOR_HEIGHT,
  ORCHESTRATOR_KIND,
  ORCHESTRATOR_WIDTH,
  readOrchestratorData,
  type OrchestratorData,
  type OrchestratorView,
} from '../../shared/ipc/orchestrator'
import type { LayoutNode, LayoutOpInput, LayoutState } from '../../shared/layout/types'
import { continuedSessionAccount, readSessionAccount, sameSessionAccount, sessionAccountPatch, type SessionAccount } from '../../shared/vendors/account'
import type { Capabilities } from '../../shared/vendors/capabilities'
import { UNNAMED_VENDOR, vendorLabel, type VendorId } from '../../shared/vendors/vendor'
import type { BindingStore } from '../layout/bindings'
import { placeNewNode } from '../layout/place'
import type { HarnessHooksPart } from '../vendors/harness-hooks'
import type { SetAside } from './live-sessions'
import type { TranscriptFacts } from './orchestrator-transcript'
import { interruptIn, personsOf, type TakenQueue } from './queue'
import { closeRefusal } from './resume'
import { EXIT_WAIT_MS, HALT_TURN_MS, type EventSink, type Session, type SessionRegistry } from './session'
import { ATTENDED, type SessionLaunch } from './session-settings'
import { costSinceLast } from './turn-cost'
import type { LaunchApproval } from './auto-approve/run-approval'

/**
 * What the agent answers when asked to resume a session it has no transcript for: Claude Code (it
 * removes transcripts older than `cleanupPeriodDays`, 30 by default), and Codex's app-server for a
 * thread it has no rollout of (test/fixtures/codex-messages/resume.jsonl).
 */
const NO_CONVERSATION = /No conversation found with session ID|no rollout found for thread id/i

/**
 * Where a new Orchestrator Node goes: the top-left corner of the Canvas when no Node there takes
 * it, otherwise under every Node, so it never covers one (src/main/layout/place.ts).
 */
export function orchestratorPlace(nodes: readonly LayoutNode[]): { x: number; y: number } {
  return placeNewNode(nodes, { w: ORCHESTRATOR_WIDTH, h: ORCHESTRATOR_HEIGHT })
}

/**
 * The cost of a Session's conversation across the Claude Code processes that ran it. Claude Code reports
 * `total_cost_usd` as the conversation's running total, growing with every turn
 * (test/fixtures/sdk-messages/controls.jsonl), and a process that resumes the conversation — after a crash, a
 * relaunch or a restart of the app — restores it (worfy-assistant ticket 27): each result adds only the rise since the
 * last one (costSinceLast, turn-cost.ts). A smaller figure comes from a process that restored nothing and counts from
 * zero.
 */
export class CostCounter {
  private totalValue: number
  private last: number | undefined
  /** The Node's data has a cost but no last report (saved before reportedUsd): the first result is the restored total. */
  private adopt: boolean

  /**
   * `saved`: the cost kept in the Node's data; `reported`: the last total its conversation reported, kept apart
   * (reportedUsd), since the two part as soon as a process restores nothing or a Node was saved by an older build.
   */
  constructor(saved: number, reported?: number) {
    this.totalValue = saved
    this.last = reported
    this.adopt = reported === undefined && saved > 0
  }

  get total(): number {
    return this.totalValue
  }

  /** The last total the conversation reported, for the Node's data; undefined before the first result of a new one. */
  get reported(): number | undefined {
    return this.last
  }

  /** A turn's `result`; answers the new total. */
  result(costUsd: number): number {
    // One that told no cost (a turn interrupted before its agent started) keeps the last total, or the next one counts whole.
    if (costUsd === 0 && this.totalValue > 0) return this.totalValue
    // shortcut: without a saved report, the first result's own turn is not added (its share of the restored total is
    // unknown); a Node saved by this build always has the report.
    if (!this.adopt) this.totalValue += costSinceLast(this.last, costUsd)
    this.adopt = false
    this.last = costUsd
    return this.totalValue
  }
}

export interface OrchestratorDeps {
  layout: {
    get(projectId: string): LayoutState
    apply(projectId: string, op: LayoutOpInput): LayoutState
  }
  /** The Project's repository root; throws for a Project that is not in the list. */
  projectPath(projectId: string): string
  registry: Pick<SessionRegistry, 'start'>
  /** Where the picked model, effort and permission mode of a Node are kept (session-settings.ts). */
  settings: {
    read(projectId: string, nodeId: string): SessionSettings | undefined
    write(projectId: string, nodeId: string, settings: SessionSettings): void
  }
  /** The stored Bindings (BindingStore): the manual one of the Node follows it over `/clear`. Absent: none is copied. */
  bindings?: Pick<BindingStore, 'carryManual'>
  /**
   * Conversation `to` begins on the Node of `from` (`/clear`): what else of the Session goes along (next-conversation.ts).
   * Null: `from` has no next one, and lets go of what it held.
   */
  nextConversation?(projectId: string, from: string, to: string | null): void
  /**
   * The Project's Vendor (its settings' `defaultVendor`, worfy-multi-vendor ticket 37), asked when the
   * Orchestrator starts. Absent, undefined or throwing: Claude Code.
   */
  vendor?(projectId: string): VendorId | undefined
  /**
   * The Vendor account the Project uses for `vendor` now, as a Session records it (worfy-accounts tickets 05 and 06),
   * asked with the Vendor when the Orchestrator starts. Absent: no account is recorded or checked.
   */
  account?(projectId: string, vendor: VendorId): SessionAccount
  /**
   * The model and the last status block of a saved session of `vendor`, read from its transcript
   * (Claude Code's under the Claude home); null when the Project has no transcript of that session.
   */
  transcript(projectRoot: string, sdkSessionId: string, vendor: VendorId): Promise<TranscriptFacts | null>
  /**
   * Where a session of `vendor` that it does not have may be, in the words a person sees (olderCodexThreads); null, and
   * absent: nothing to say.
   */
  elsewhere?(vendor: VendorId): Promise<string | null>
  /**
   * Why a session of `vendor` that it does not find may still be there, in the words a person sees: the login shell did
   * not answer, so its folder is a guess (codexFolderUnsure). The Orchestrator then keeps the session. Null, and absent:
   * a session it does not find is gone.
   */
  unsure?(vendor: VendorId): Promise<string | null>
  /**
   * What `vendor` can do (its driver's capabilities): Autopilot takes the Orchestrator only on a
   * Vendor whose `harness` holds (unattendedRefusal). Absent: no Vendor is refused.
   */
  capabilities?(vendor: VendorId): Promise<Pick<Capabilities, 'harness' | 'unsupported'>>
  /**
   * The driver's check that `vendor` runs the Harness's hooks now (HarnessHooksPart, worfy-multi-vendor
   * ticket 39: Codex; worfy-harness-guarantees ticket 07: Claude Code); undefined for a Vendor whose driver
   * has no such check. Absent: nothing is checked.
   */
  harnessHooks?(vendor: VendorId): HarnessHooksPart | undefined
  /** Gets every event of every Orchestrator, e.g. to send it to the windows. */
  broadcast: EventSink
  /**
   * Gets the queue Start now keeps aside for the person each time it changes, no items once it is given back: for the
   * record of live Sessions, as no Session has it (LiveSessions.setAside, worfy-polish ticket 302).
   */
  setAside?(aside: SetAside): void
  /** Gets every new view, e.g. to send it to the windows. */
  publish(view: OrchestratorView): void
  /**
   * How long a Session waiting to be given back waits, after its last background task ended, for
   * the turn the task-notification starts (default RETURN_GRACE_MS).
   */
  returnGraceMs?: number
  /**
   * How long a relaunch waits for the old Session's Claude Code process to exit before it sends
   * SIGKILL (default EXIT_WAIT_MS, Session.exited).
   */
  exitWaitMs?: number
  /**
   * The Epic of the Autopilot run that holds the Project's Orchestrator, or is starting to (Autopilot.runningEpic);
   * null when none does. Asked when an unattended Session starts — at the run's start and for the new SDK session
   * of each later Wave — for its WORFY_EPIC and its line of the system prompt (worfy-continuity ticket 12): the
   * environment of a process is fixed when it starts. Absent: no Session gets an Epic.
   */
  waveEpic?(projectId: string): string | null
  /**
   * What the app knows of the Project for the status block it builds: the Epic's line, an open question, a Ticket that
   * waits for the owner, the next step. Asked after every event that rebuilds the block. Absent: nothing is known.
   */
  statusFacts?(projectId: string): ProjectStatusFacts
}

/**
 * The events after which a built status block is built again: the Session's tasks, turns and answers, and its questions
 * and permission requests as they open and close (Waiting names the open one, worfy-adaptive-rules ticket 15).
 */
const STATUS_EVENTS: ReadonlySet<AgentEvent['type']> = new Set([
  'init',
  'state',
  'subagent',
  'background_tasks',
  'result',
  'text',
  'permission_request',
  'question_request',
  'permission_resolved',
  'question_resolved',
])

/** After the last background task of a Session waiting to be given back ended: the wait for its task-notification turn. */
export const RETURN_GRACE_MS = 30_000

/** One Session started for an Orchestrator; `current` turns false when another replaces it. */
interface Run {
  current: boolean
  /** The SDK session it was asked to resume. */
  resume: string | undefined
  /** Claude Code has reported the session (system/init): the resume, if any, worked. */
  initSeen: boolean
  /**
   * A new SDK session in place of the saved one (newUnattendedSession): the Node keeps the saved id
   * and cost until this Session's first init, so a give-back before it continues the saved session.
   */
  fresh: boolean
  session: Session | null
  /**
   * A turn has run in this Session since its background tasks last went to none (worfy-polish ticket 65), as its
   * events said, in order: a run that waits reads it (turnSinceLastTask), since it reads the Orchestrator after the
   * events and may come after that turn has ended.
   */
  turnSinceTasks: boolean
  /** The Subagents at work in this Session, by task id, named for the built status block. */
  subagents: Map<string, string>
  /** The Session's live background tasks, as its last `background_tasks` event listed them. */
  tasks: readonly BackgroundTask[]
  /** What the Session does when nothing runs in it, for the built status block. */
  activity: SessionActivity
  /** deps.unsure as the process that resumes the session was started; undefined while none is. */
  unsure?: Promise<string | null>
  /** The process that resumes the session has answered its start check. */
  up?: boolean
}

interface Entry {
  projectId: string
  nodeId: string
  path: string
  /** Set when the Project left the list before or while the Orchestrator started. */
  cancelled: boolean
  /** Settles once the first Session is started, or the start was given up. */
  ready: Promise<void>
  run: Run | null
  cost: CostCounter
  /** The session id last written to the Node's data. */
  savedSessionId: string | null
  /** The Vendor the Node's data names for that session (absent there: Claude Code). */
  savedVendor: VendorId
  /** Whose agent runs the Orchestrator's Sessions: the Project's Vendor as it was at the Orchestrator's start. */
  vendor: VendorId
  /** The account the Node's data names for the saved session; null: none (a Node of before worfy-accounts ticket 06). */
  savedAccount: SessionAccount | null
  /** The account the Orchestrator's Sessions run under, kept like `vendor`; null when the app records none. */
  account: SessionAccount | null
  /** The settings last saved for the Node (or the defaults); every Session of the Orchestrator starts with them. */
  settings: SessionSettings
  /** How the current Session runs: unattended while Autopilot has the Orchestrator. */
  launch: SessionLaunch
  /** A launch to switch to once the running turn ends; null when none waits. */
  wanted: SessionLaunch | null
  /** The grace time after the last background task, before the waiting launch goes on without its turn; null when none runs. */
  grace: ReturnType<typeof setTimeout> | null
}

/**
 * What keeps an Orchestrator busy, so a run waits before it takes it (worfy-autopilot-queue ticket 07):
 * a turn runs, messages wait in its queue, background tasks of a person's Session live.
 */
export interface OrchestratorBusy {
  turn: boolean
  queued: number
  tasks: BackgroundTask[]
}

/** Why "New Orchestrator Session" is refused while Autopilot runs the Orchestrator. */
export const AUTOPILOT_OWNS_ORCHESTRATOR = 'Autopilot runs this Orchestrator: stop Autopilot before starting a New Orchestrator Session'

/** Why Autopilot cannot take the Orchestrator while a turn runs: starting its Session again would kill the turn. */
export const ORCHESTRATOR_IN_TURN = 'The Orchestrator is in a turn: wait for it to end, or Interrupt it, before starting Autopilot'

/** Why Autopilot cannot take the Orchestrator while messages wait in its queue: they were meant for a person's Session. */
export const ORCHESTRATOR_HAS_QUEUE = 'Messages wait in the Orchestrator\'s queue: send or remove them before starting Autopilot'

/** Why Autopilot cannot take the Orchestrator while its background tasks live: starting its Session again would kill them. */
export const ORCHESTRATOR_HAS_TASKS = 'The Orchestrator\'s background tasks are still running: wait for them to end before starting Autopilot'

/**
 * What the chat says when a list of checks ("Accept by use") or of the owner's decisions waits in the queue of an Orchestrator
 * that is not on Claude Code any more (worfy-polish ticket 613): only the Harness of this build surely reads one, and worfy does not know which version
 * another Vendor runs. An older one records nothing.
 */
export const OWNER_CHECK_LIST_WAITS =
  'worfy: a message with a list of your decisions waits in the queue. An older Harness in Codex does not understand it, and none of the decisions would be recorded: if the version popover shows "Update Harness in Codex" or "Install in Codex", use it before "Send queued".'

/** Why the Orchestrator's Session cannot be started again now: a turn is running. */
const inTurn = (state: string): boolean => state === 'busy' || state === 'needs_permission'

/** The live background tasks of the Orchestrator's current Session (ADR-0029). */
const liveTasksOf = (entry: Entry): number => entry.run?.session?.backgroundTasks().length ?? 0

/** A stopped run's unattended Session that waits to be given back, for its turn or its background tasks. */
const awaitsGiveBack = (entry: Entry): boolean => entry.launch.unattended && entry.wanted !== null && !entry.wanted.unattended

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What one event of the Session changes in the facts of the built status block that the Session's events give. */
function noteStatusEvent(run: Run, event: AgentEvent): void {
  switch (event.type) {
    case 'subagent':
      if (event.phase === 'finished') run.subagents.delete(event.taskId)
      // A Bash is a task too (local_bash), never a Subagent: a background one is named through run.tasks.
      else if (event.ambient !== true && event.taskType !== 'local_bash') run.subagents.set(event.taskId, event.description ?? event.subagentType ?? event.taskId)
      break
    case 'background_tasks':
      run.tasks = event.tasks
      break
    case 'state': {
      // A permission asked within a turn keeps the turn's start; Waiting names the ask.
      const kind = event.state === 'busy' || event.state === 'needs_permission' ? 'working' : event.state
      const since = event.at ?? Date.now()
      if (kind === 'working') {
        if (run.activity.kind !== kind) run.activity = { kind, since }
      } else if (kind === 'idle') {
        // Idle right after the process started (a new Session, a restart, a relaunch): since when is not known.
        if (run.activity.kind !== kind) run.activity = { kind, since: run.activity.kind === 'starting' ? null : since }
      } else {
        run.activity = { kind }
      }
      // Out of a turn only background tasks live: a Subagent of the turn whose end never came (an interrupt) is gone.
      if (kind !== 'working') {
        const live = new Set(run.tasks.map((task) => task.taskId))
        for (const taskId of [...run.subagents.keys()]) if (!live.has(taskId)) run.subagents.delete(taskId)
      }
      break
    }
    default:
      break
  }
}

/** The running Orchestrators of the app, one per Project at most. */
export class Orchestrators {
  private readonly entries = new Map<string, Entry>()
  /** The last view of each Orchestrator Node, also after its Session closed. */
  private readonly views = new Map<string, OrchestratorView>()
  /** The facts the status block of a view was built from; none for a block read from a transcript. */
  private readonly builtFrom = new WeakMap<OrchestratorView, StatusFacts>()
  private version = 0
  /**
   * By Project, the queue of a Session that Start now halted (takeNow): a person's messages, kept for the attended
   * Session that gives the Orchestrator back. Not in the entry: that goes when its Session closes.
   */
  private readonly kept = new Map<string, SetAside>()

  constructor(private readonly deps: OrchestratorDeps) {}

  /**
   * Makes sure the Project has its Node and a running Session, and answers its view; a second call
   * while the Session runs (or starts) changes nothing. Rejects for a Project that is not in the
   * list, or that left it while the Orchestrator started. `firstSettings`: the picks a Node with
   * none saved starts with, saved for it (the Demo project's cheaper Orchestrator, worfy-onboarding
   * ticket 05); an Orchestrator already open, or a Node with saved picks, keeps its own.
   */
  async open(projectId: string, options: { firstSettings?: SessionSettings } = {}): Promise<OrchestratorView> {
    const path = this.deps.projectPath(projectId)
    let entry = this.entries.get(projectId)
    if (entry === undefined) {
      entry = this.begin(projectId, path, options.firstSettings)
      this.entries.set(projectId, entry)
    }
    await entry.ready
    const view = this.views.get(entry.nodeId)
    if (entry.cancelled || view === undefined) throw new Error(`the Orchestrator of ${projectId} was stopped`)
    return view
  }

  /**
   * "New Orchestrator Session" (ticket 18): the current Session closes and stays in the history as its
   * transcript; a new Session becomes the Project's Orchestrator, with its cost from zero. Refused like closing any
   * Session (closeRefusal, resume.ts): during a turn, and while more background tasks live — the agents of a Wave — than
   * the `endTasks` the person agreed to end. A person's messages that wait in its queue go to the new Session in their
   * order, held: they were written for the conversation before (worfy-polish ticket 568).
   */
  async newConversation(projectId: string, endTasks = 0): Promise<OrchestratorView> {
    await this.open(projectId)
    const entry = this.entries.get(projectId)
    if (entry === undefined) throw new Error(`the Orchestrator of ${projectId} was stopped`)
    if (entry.launch.unattended) throw new Error(AUTOPILOT_OWNS_ORCHESTRATOR)
    const session = entry.run?.session ?? null
    const refusal = session === null ? null : closeRefusal(session, 'a new Orchestrator Session', endTasks)
    if (refusal !== null) throw new Error(refusal)
    const old = entry.run
    if (old) {
      // Kept aside before the close, so a quit, or a new Session that does not start, loses none of it.
      const queue = old.session?.handOverQueue() ?? { items: [], paused: false }
      this.keep(entry, { ...queue, items: personsOf(queue.items) })
      old.current = false
      old.session?.close()
    }
    // A new session is a start of the Orchestrator: it runs on the Project's Vendor and account as they are now. On
    // another Vendor or account the Node keeps the old session until the new one's first init.
    if (this.take(entry)) {
      this.letGo(entry)
      this.leaveSession(entry)
    } else this.forgetSession(entry)
    this.launch(entry, undefined, { model: null, statusBlock: null })
    const next = entry.run?.session ?? null
    if (next !== null) this.giveKept(entry, next)
    const view = this.views.get(entry.nodeId)
    if (view === undefined) throw new Error(`the Orchestrator of ${projectId} has no view`)
    return view
  }

  /**
   * Autopilot (worfy-daily ticket 04): starts the Orchestrator's Session again unattended, or
   * attended again, continuing the same SDK session. Going unattended opens the Orchestrator first
   * and is refused while a turn runs — also an unattended turn left over from a stopped run — while
   * an attended Session has live background tasks, and while messages wait in the queue; a stopped
   * run's Session that still waits to be given back is kept as it is (worfy-polish ticket 50).
   * Going back to attended while a turn runs or background tasks live gives the Session back as it
   * runs (Session.becomeAttended, worfy-autopilot-queue ticket 08): the same process goes on in the
   * Node's own settings, and its turn, tasks and queue stay. Should that change fail, or with
   * `waitForWork` (a graceful Stop, which lets the run's Wave end unattended), it waits for the turn's
   * end and the tasks' as before; the queue then goes over to the attended Session. Answers the view,
   * after a relaunch once the new Session's process has started (ADR-0064); for an Orchestrator that
   * is not open, going attended does nothing. `approval`: the
   * run's approval policy the unattended Session is launched with (worfy-auto-approve ticket 04); a
   * Session taken over as it runs keeps the one it was launched with, and the new Session of the next
   * Wave (newUnattendedSession) the one of its launch.
   */
  async setUnattended(projectId: string, unattended: boolean, approval?: LaunchApproval, options: { waitForWork?: boolean } = {}): Promise<OrchestratorView | null> {
    if (!unattended) {
      const entry = this.entries.get(projectId)
      if (entry === undefined) return null
      await entry.ready
      if (this.entries.get(projectId) !== entry || entry.cancelled) return null
      if (!entry.launch.unattended) {
        entry.wanted = null
      } else if (inTurn(this.current(entry).state) || liveTasksOf(entry) > 0) {
        const session = entry.run?.session ?? null
        const hadTasks = liveTasksOf(entry) > 0
        // A request parked for the owner would hold the turn, and so the give-back, up to its limit: a
        // stop of the run ends it as the limit would (worfy-auto-approve ticket 07).
        session?.releaseParked()
        if (options.waitForWork === true || session === null || !(await this.attendInPlace(entry, session))) {
          // Closed while the change was tried: there is nothing to give back.
          if (this.entries.get(projectId) !== entry) return null
          entry.wanted = ATTENDED
          // The turn and the tasks may have ended while the change was tried: nothing would start the wait's relaunch then.
          // The last task ending meanwhile gets the grace time for its task-notification turn, as on its own event.
          const run = entry.run
          if (run !== null && hadTasks && liveTasksOf(entry) === 0) this.relaunchAfterGrace(entry, run)
          else if (run !== null) this.relaunchIfFree(entry, run)
        }
      } else {
        await this.relaunch(entry, ATTENDED)
      }
      return this.views.get(entry.nodeId) ?? null
    }
    // Before anything starts: a Vendor without the Harness's guarantees opens no Session for a run.
    const refusal = await this.unattendedRefusal(projectId)
    if (refusal !== null) throw new Error(refusal)
    await this.open(projectId)
    const entry = this.entries.get(projectId)
    if (entry === undefined) throw new Error(`the Orchestrator of ${projectId} was stopped`)
    if (inTurn(this.current(entry).state)) throw new Error(ORCHESTRATOR_IN_TURN)
    // A stopped run's Session that waits to be given back — for its tasks, or for the turn the last
    // one's task-notification starts — is taken over as it runs, unattended: the give-back is called
    // off and nothing starts again, so its tasks live on (worfy-polish ticket 50). An attended
    // Session with live tasks is refused: starting it again unattended would kill them.
    if (!awaitsGiveBack(entry) && (liveTasksOf(entry) > 0 || entry.wanted !== null)) throw new Error(ORCHESTRATOR_HAS_TASKS)
    if ((entry.run?.session?.queued().items.length ?? 0) > 0) throw new Error(ORCHESTRATOR_HAS_QUEUE)
    entry.wanted = null
    // The grace time of the stopped run's give-back would otherwise fire into the new run's own one.
    this.cancelGrace(entry)
    if (!entry.launch.unattended) await this.relaunch(entry, { unattended: true, ...(approval === undefined ? {} : { approval }) })
    // The Project may have left the list while the old process was waited for.
    if (this.entries.get(projectId) !== entry || entry.cancelled) throw new Error(`the Orchestrator of ${projectId} was stopped`)
    const view = this.views.get(entry.nodeId)
    if (view === undefined) throw new Error(`the Orchestrator of ${projectId} has no view`)
    return view
  }

  /**
   * The unattended Session goes back to a person as it runs (worfy-autopilot-queue ticket 08): attended,
   * in the Node's own settings, with no new process, so its turn and background tasks live on. The
   * person's messages Start now kept aside (takeNow) go into its queue, first and held, as a relaunch
   * would put them. Answers whether it did; false when the Session refused the change (it stays
   * unattended, as it was). While the change is tried no give-back waits (entry.wanted stays null): a
   * new run meanwhile finds the Orchestrator busy rather than a Session left to it.
   */
  private async attendInPlace(entry: Entry, session: Session): Promise<boolean> {
    try {
      await session.becomeAttended(entry.settings)
    } catch (error) {
      console.warn(`[orchestrator] could not give the Session of ${entry.projectId} back as it runs; it goes back once its turn and tasks have ended`, error)
      return false
    }
    // A relaunch or a removal of the Project meanwhile has replaced or closed that Session: nothing more to change here.
    if (entry.run?.session === session && !entry.cancelled) {
      entry.launch = ATTENDED
      entry.wanted = null
      this.cancelGrace(entry)
      this.giveKept(entry, session)
    }
    return true
  }

  /**
   * Stop in Autopilot (worfy-week ticket 17, ADR-0050): starts the Orchestrator's Session again
   * attended at once, without waiting for a turn or background tasks — the Session has been halted
   * (Session.halt), and closing its process ends whatever outlived the interrupt. The queue goes
   * over held, as Session.halt left it. Answers the view once the new Session's process has started,
   * after the old one exited (ADR-0064); null for an Orchestrator that is not open.
   */
  async giveBackNow(projectId: string): Promise<OrchestratorView | null> {
    const entry = this.entries.get(projectId)
    if (entry === undefined) return null
    await entry.ready
    if (this.entries.get(projectId) !== entry || entry.cancelled) return null
    if (entry.launch.unattended) await this.relaunch(entry, ATTENDED)
    else entry.wanted = null
    return this.views.get(entry.nodeId) ?? null
  }

  /**
   * Autopilot's next Wave (worfy-throughput ticket 52): the unattended Orchestrator starts a new SDK
   * session instead of continuing the one of the last Wave. The old Session closes and stays in the
   * history as its transcript, as on "New Orchestrator Session"; the new one runs unattended too, its cost
   * from zero. The Node keeps the old SDK session id and cost until the new session's first init
   * (after its first prompt): a give-back before that continues the old session. Only while the Orchestrator is free — no turn, no live background task, nothing in its
   * queue and no give-back waiting — since closing the old Session would end what runs there or
   * leave a person's message out; then, and for an Orchestrator that is not open or not unattended,
   * it does nothing and answers null. Otherwise answers the view once the new process has started.
   */
  async newUnattendedSession(projectId: string): Promise<OrchestratorView | null> {
    const entry = this.entries.get(projectId)
    if (entry === undefined) return null
    await entry.ready
    if (this.entries.get(projectId) !== entry || entry.cancelled || !entry.launch.unattended) return null
    if (inTurn(this.current(entry).state) || liveTasksOf(entry) > 0 || entry.wanted !== null) return null
    if ((entry.run?.session?.queued().items.length ?? 0) > 0) return null
    await this.relaunch(entry, entry.launch, true)
    // The Project may have left the list while the old process was waited for.
    if (this.entries.get(projectId) !== entry || entry.cancelled) return null
    return this.views.get(entry.nodeId) ?? null
  }

  /**
   * Whether a turn has run in the Orchestrator's current Session since its background tasks last went to none
   * (worfy-polish ticket 65): a run that waits takes the Orchestrator once it is free, rather than wait the grace time
   * for the turn of the last task's task-notification when that turn has already ended. True too on a Vendor that starts
   * no such turn (Session.reportTurn): there is none to wait for (worfy-polish ticket 613).
   */
  turnSinceLastTask(projectId: string): boolean {
    const run = this.entries.get(projectId)?.run
    return run?.turnSinceTasks === true || run?.session?.reportTurn === false
  }

  /**
   * What keeps the Project's Orchestrator busy now, so a run cannot take it without killing or losing
   * something (worfy-autopilot-queue ticket 07): the conditions of setUnattended's refusals — a turn
   * runs, messages wait in the queue, background tasks live — where the tasks of a stopped run's
   * Session that waits to be given back do not count (it is taken over as it runs). Null when none
   * holds, and for an Orchestrator that is not open (setUnattended opens it).
   */
  busy(projectId: string): OrchestratorBusy | null {
    const entry = this.entries.get(projectId)
    const view = entry === undefined ? undefined : this.views.get(entry.nodeId)
    if (entry === undefined || view === undefined) return null
    const session = entry.run?.session ?? null
    const turn = inTurn(view.state)
    const queued = session?.queued().items.length ?? 0
    const tasks = awaitsGiveBack(entry) ? [] : (session?.backgroundTasks() ?? [])
    return turn || queued > 0 || tasks.length > 0 ? { turn, queued, tasks } : null
  }

  /**
   * Start now (worfy-autopilot-queue ticket 07): the Orchestrator goes unattended at once, busy or not.
   * Its Session is halted as by Stop in Autopilot (Session.halt: the queue held, a running turn
   * interrupted and waited for `haltMs` at most), its queue is kept aside for the person's Session
   * after the run, and it starts again unattended with `approval`; closing the old process ends its
   * background tasks. Refused, before anything is halted, for a Vendor without the Harness's
   * guarantees (unattendedRefusal). Answers the view once the new process has started, with the
   * tasks that were alive at the halt or after it — those that died with the old process.
   * `goOn` is asked right before the halt, with nothing awaited between: on false nothing is touched, and the
   * answer is null (a Cancel while the refusal was read, worfy-polish ticket 567).
   */
  async takeNow(projectId: string, approval?: LaunchApproval, haltMs = HALT_TURN_MS, goOn?: () => boolean): Promise<{ view: OrchestratorView; killed: BackgroundTask[] } | null> {
    const refusal = await this.unattendedRefusal(projectId)
    if (refusal !== null) throw new Error(refusal)
    await this.open(projectId)
    const entry = this.entries.get(projectId)
    if (entry === undefined) throw new Error(`the Orchestrator of ${projectId} was stopped`)
    if (goOn?.() === false) return null
    const session = entry.run?.session ?? null
    const killed = new Map<string, BackgroundTask>()
    if (session !== null) {
      for (const task of session.backgroundTasks()) killed.set(task.taskId, task)
      try {
        await session.halt(haltMs)
      } catch (error) {
        console.warn(`[orchestrator] could not halt the Session of ${projectId}`, error)
      }
      for (const task of session.backgroundTasks()) killed.set(task.taskId, task)
      // Taken here, while the Session is the current one: relaunch hands an empty queue over.
      if (entry.run?.session === session) this.keep(entry, session.handOverQueue())
    }
    entry.wanted = null
    this.cancelGrace(entry)
    await this.relaunch(entry, { unattended: true, ...(approval === undefined ? {} : { approval }) })
    if (this.entries.get(projectId) !== entry || entry.cancelled) throw new Error(`the Orchestrator of ${projectId} was stopped`)
    const view = this.views.get(entry.nodeId)
    if (view === undefined) throw new Error(`the Orchestrator of ${projectId} has no view`)
    return { view, killed: [...killed.values()] }
  }

  /** Adds a halted Session's queue to the one kept for the person's Session; its record follows at once, before anything is written. */
  private keep(entry: Entry, queue: TakenQueue): void {
    if (queue.items.length === 0) return
    const { projectId, nodeId, vendor, account, savedSessionId } = entry
    const before = this.kept.get(projectId)
    const joined = before === undefined ? [queue] : [before, queue]
    const aside: SetAside = { projectId, nodeId, vendor, account, sessionId: savedSessionId, items: joined.flatMap(({ items }) => items), ...interruptIn(joined) }
    this.kept.set(projectId, aside)
    this.deps.setAside?.(aside)
  }

  /** Nothing is kept for the person's Session any more, and no record of it. */
  private forgetKept(projectId: string): void {
    const aside = this.kept.get(projectId)
    if (aside === undefined) return
    this.kept.delete(projectId)
    this.deps.setAside?.({ ...aside, items: [] })
  }

  /** The queue kept for the person's Session goes into `session`, first and held; it stays kept when the Session refuses it. */
  private giveKept(entry: Entry, session: Session): void {
    const kept = this.kept.get(entry.projectId)
    if (kept === undefined) return
    try {
      session.adoptQueue({ items: kept.items, paused: true, ...interruptIn([kept]) })
      this.forgetKept(entry.projectId)
      if (entry.vendor !== 'claude' && kept.items.some(({ text }) => isOwnerCheckList(text))) session.notice(OWNER_CHECK_LIST_WAITS)
    } catch (error) {
      console.warn(`[orchestrator] could not give the queue kept aside back to the Session of ${entry.projectId}`, error)
    }
  }

  /**
   * Why Autopilot may not take the Project's Orchestrator, or null. The Vendor its Session runs on —
   * the open Orchestrator's, else the Project's — lacks the `harness` capability, so the workflow's
   * guarantees are not proven there (worfy-multi-vendor ticket 37): the reason is the capability's
   * own, and capabilities that cannot be read refuse too. Or the Vendor's driver checks that it runs
   * the Harness's hooks now (deps.harnessHooks, ticket 39: Codex until the user approves them in
   * /hooks; worfy-harness-guarantees ticket 07: Claude Code while the Harness did not load), and the
   * check does not answer `approved`: the reason is the driver's refusal, with the reason its check
   * gave after it. Without deps.capabilities, null.
   */
  async unattendedRefusal(projectId: string): Promise<string | null> {
    if (this.deps.capabilities === undefined) return null
    const vendor = this.runsOn(projectId)
    let capabilities: Pick<Capabilities, 'harness' | 'unsupported'>
    try {
      capabilities = await this.deps.capabilities(vendor)
    } catch (error) {
      console.warn(`[orchestrator] could not read what ${vendor} can do`, error)
      return `Autopilot did not start: worfy could not read what ${vendorLabel(vendor)} can do.`
    }
    if (!capabilities.harness) return capabilities.unsupported.harness ?? `Autopilot does not run on ${vendorLabel(vendor)}: the Harness's guarantees are not proven there.`
    const hooks = this.deps.harnessHooks?.(vendor)
    if (hooks === undefined) return null
    // A Project removed meanwhile has no folder to ask for: the check runs in the Vendor's own folder.
    let root: string | undefined
    try {
      root = this.deps.projectPath(projectId)
    } catch {
      root = undefined
    }
    // trust() and check() never throw by their contract; a part that does anyway refuses, as `unknown` does.
    const unknown = { trust: 'unknown' as const, reason: null }
    const answer = hooks.check !== undefined ? await hooks.check(root).catch(() => unknown) : { trust: await hooks.trust(root).catch(() => 'unknown' as const), reason: null }
    if (answer.trust === 'approved') return null
    return answer.reason === null ? hooks.refusal : `${hooks.refusal} ${answer.reason}`
  }

  /** Whether the Project's Orchestrator runs unattended now. */
  isUnattended(projectId: string): boolean {
    return this.entries.get(projectId)?.launch.unattended ?? false
  }

  /**
   * Whether `sessionId` is the unattended Session of an Orchestrator whose run has stopped and which
   * only waits to be given back, for its turn or its background tasks (worfy-polish ticket 50): no
   * run drives it, so a person may be at it again, and a new run takes it over (setUnattended).
   */
  awaitsGiveBack(sessionId: string): boolean {
    for (const entry of this.entries.values()) {
      if (entry.run?.session?.id === sessionId) return awaitsGiveBack(entry)
    }
    return false
  }

  /** The last view of the Orchestrator behind a Node, or null. */
  view(nodeId: string): OrchestratorView | null {
    return this.views.get(nodeId) ?? null
  }

  /**
   * The status block of `view`, a view this module gave out, with what others wrote in it through `mask` (worfy-polish
   * ticket 272): a built one built again from its facts, so a text is masked before its lines are joined; one of a
   * transcript as the model wrote it. Null for a view without a block.
   */
  statusBlockThrough(view: OrchestratorView, mask: Mask): string | null {
    const facts = this.builtFrom.get(view)
    if (facts !== undefined) return buildStatusBlock(facts, mask).text
    return view.statusBlock === null ? null : mask(view.statusBlock)
  }

  /**
   * The Project's Orchestrator opened (open(): its saved session resumed) and its live Session, for the continuation
   * after a restart of worfy (continuity.ts, worfy-continuity ticket 05). Rejects when no Session started.
   */
  async openSession(projectId: string): Promise<Session> {
    await this.open(projectId)
    const session = this.entries.get(projectId)?.run?.session
    if (session === null || session === undefined) throw new Error(`the Orchestrator of ${projectId} did not start a Session`)
    return session
  }

  /**
   * The Project's facts of the status block may answer otherwise (a Stage moved, worfy-adaptive-rules ticket 15): the
   * open Orchestrator's block is built again now, without an event of its Session. Nothing for a Project with no
   * Orchestrator open.
   */
  statusChanged(projectId: string): void {
    const entry = this.entries.get(projectId)
    const run = entry?.run
    if (entry === undefined || run === null || run === undefined || !run.current || !this.views.has(entry.nodeId)) return
    const facts = this.statusFacts(entry, run)
    if (facts !== null) this.setView(entry, this.current(entry), facts)
  }

  /** The live Session of the Project's Orchestrator when it is open; null otherwise. Opens nothing (worfy-dev-speed ticket 07). */
  liveSession(projectId: string): Session | null {
    return this.entries.get(projectId)?.run?.session ?? null
  }

  /** The Node of the Project's Orchestrator when it is open; null otherwise. */
  nodeId(projectId: string): string | null {
    return this.entries.get(projectId)?.nodeId ?? null
  }

  /** Stops the Orchestrators of Projects that are no longer in the list, and forgets what Start now kept aside in them. */
  retain(projectIds: ReadonlySet<string>): void {
    // Also without an entry: that went with the Session of the run, and the Project may come back under the same id.
    for (const projectId of [...this.kept.keys()]) if (!projectIds.has(projectId)) this.forgetKept(projectId)
    for (const [projectId, entry] of [...this.entries]) {
      if (projectIds.has(projectId)) continue
      this.entries.delete(projectId)
      entry.cancelled = true
      this.views.delete(entry.nodeId)
      const run = entry.run
      if (run) run.current = false
      run?.session?.close()
    }
  }

  private begin(projectId: string, path: string, firstSettings?: SessionSettings): Entry {
    const node = this.node(projectId)
    const saved = readOrchestratorData(node.data)
    const entry: Entry = {
      projectId,
      nodeId: node.id,
      path,
      cancelled: false,
      ready: Promise.resolve(),
      run: null,
      cost: new CostCounter(saved.costUsd ?? 0, saved.reportedUsd),
      savedSessionId: saved.sessionId ?? null,
      savedVendor: saved.vendor ?? UNNAMED_VENDOR,
      vendor: UNNAMED_VENDOR,
      savedAccount: readSessionAccount(node.data),
      account: null,
      settings: this.savedSettings(projectId, node.id, firstSettings),
      launch: ATTENDED,
      wanted: null,
      grace: null,
    }
    // A session of another Vendor than the Project's is not resumed: its agent does not know it. Nor is one of another
    // account (worfy-accounts ticket 06): a conversation never goes on under another account than it was started under.
    if (this.take(entry)) this.leaveSession(entry)
    entry.ready = this.start(entry)
    return entry
  }

  /**
   * The Orchestrator's next Session runs on the Project's Vendor and under its account as they are now (takeVendor,
   * takeAccount). Answers whether that is another Vendor or another account than the saved session's.
   */
  private take(entry: Entry): boolean {
    const otherVendor = this.takeVendor(entry, this.vendorOf(entry.projectId))
    const otherAccount = this.takeAccount(entry)
    return otherVendor || otherAccount
  }

  /**
   * The Orchestrator's next Session runs under the account the Project uses for its Vendor now. Answers whether the
   * saved session was recorded under another one (sameSessionAccount): then it is not resumed.
   */
  private takeAccount(entry: Entry): boolean {
    const project = this.deps.account?.(entry.projectId, entry.vendor) ?? null
    if (project === null) {
      entry.account = null
      return false
    }
    const same = sameSessionAccount(entry.savedAccount, project, entry.savedVendor)
    entry.account = same ? continuedSessionAccount(entry.savedAccount, project) : project
    return !same
  }

  /**
   * The account the Project's Orchestrator runs under: the open Orchestrator's, else the Project's now for the Vendor it
   * would run on; null when the app records none. What the Autopilot journal names (worfy-accounts ticket 06).
   */
  runsUnder(projectId: string): SessionAccount | null {
    const entry = this.entries.get(projectId)
    if (entry !== undefined) return entry.account
    return this.deps.account?.(projectId, this.vendorOf(projectId)) ?? null
  }

  /**
   * The Node's saved picks; when there are none, `firstSettings` (saved for the Node) or the
   * defaults; the defaults also when they cannot be read, so the start goes on.
   */
  private savedSettings(projectId: string, nodeId: string, firstSettings?: SessionSettings): SessionSettings {
    let saved: SessionSettings | undefined
    try {
      saved = this.deps.settings.read(projectId, nodeId)
    } catch (error) {
      console.warn(`[orchestrator] could not read the saved settings of ${projectId}; starting with the defaults`, error)
      return DEFAULT_SETTINGS
    }
    if (saved !== undefined) return saved
    if (firstSettings === undefined) return DEFAULT_SETTINGS
    try {
      this.deps.settings.write(projectId, nodeId, firstSettings)
    } catch (error) {
      // The live Session keeps them; only the next start of the app loses them.
      console.warn(`[orchestrator] could not save the first settings of ${projectId}`, error)
    }
    return firstSettings
  }

  /**
   * The Vendor the Project's Orchestrator runs on: the open Orchestrator's, else the Project's
   * (defaultVendor), Claude Code when it names none. What Autopilot's forecast and budget of the
   * Project read their Limits by (worfy-multi-vendor ticket 38).
   */
  runsOn(projectId: string): VendorId {
    return this.entries.get(projectId)?.vendor ?? this.vendorOf(projectId)
  }

  /** The Project's Vendor for its Orchestrator; Claude Code when it names none or cannot be read. */
  private vendorOf(projectId: string): VendorId {
    try {
      return this.deps.vendor?.(projectId) ?? UNNAMED_VENDOR
    } catch (error) {
      console.warn(`[orchestrator] could not read the Vendor of ${projectId}; starting on ${UNNAMED_VENDOR}`, error)
      return UNNAMED_VENDOR
    }
  }

  /**
   * The Orchestrator's next Session runs on `vendor`. Answers whether that is another Vendor than the
   * saved session's: the Node's picked model and effort were that Vendor's, so they go back to the
   * Vendor's default ("Default"), saved. The permission setting stays as saved: the new Vendor's
   * driver turns it into its own nearest one at the start (SessionPart.settingsFor: Claude Code's
   * bypassPermissions is Codex's full-access, and back), and the start's `settings` event saves that.
   */
  private takeVendor(entry: Entry, vendor: VendorId): boolean {
    entry.vendor = vendor
    if (vendor === entry.savedVendor) return false
    if (entry.settings.model !== null || entry.settings.effort !== null) {
      entry.settings = { ...entry.settings, model: null, effort: null }
      this.saveSettings(entry, entry.settings)
    }
    return true
  }

  /** Reads the saved session's transcript, then starts the Session: resumed, or new when it is gone. */
  private async start(entry: Entry): Promise<void> {
    let resume = entry.savedSessionId ?? undefined
    let facts: TranscriptFacts = { model: null, statusBlock: null }
    if (resume !== undefined) {
      try {
        const found = await this.deps.transcript(entry.path, resume, entry.vendor)
        if (found === null) {
          // Claude Code would refuse the resume, and every message after it.
          if (!entry.cancelled) this.forgetSession(entry)
          resume = undefined
        } else {
          facts = found
        }
      } catch (error) {
        // A transcript that cannot be read is not a missing one: keep the session and resume it.
        console.warn(`[orchestrator] could not read the transcript of ${resume}`, error)
      }
    }
    if (entry.cancelled) return
    this.launch(entry, resume, facts)
    // The unattended Session closed before it was given back: this one is the person's.
    const session = entry.run?.session ?? null
    if (session !== null) this.giveKept(entry, session)
  }

  /** Starts the Orchestrator's Session; with `after`, its Claude Code process waits for `after` (relaunch). */
  private launch(entry: Entry, resume: string | undefined, facts: TranscriptFacts, after?: Promise<void>, fresh = false): void {
    const run: Run = { current: true, resume, initSeen: false, fresh, session: null, turnSinceTasks: false, subagents: new Map(), tasks: [], activity: { kind: 'starting' } }
    entry.run = run
    // The view goes first: the registry reports `starting` before start() returns.
    this.setView(entry, {
      projectId: entry.projectId,
      nodeId: entry.nodeId,
      sessionId: null,
      state: 'starting',
      error: null,
      vendor: entry.vendor,
      model: facts.model,
      costUsd: entry.cost.total,
      statusBlock: facts.statusBlock,
    })
    try {
      // Marked as the Orchestrator for its autocompact window, and an unattended one with the Epic of its run;
      // the launch kept in the entry stays as it is.
      const epic = entry.launch.unattended ? this.waveEpic(entry.projectId) : null
      // Every process under the account the Orchestrator took at its start, never the Project's of the moment.
      const launch: SessionLaunch = { ...entry.launch, orchestrator: true, node: { projectId: entry.projectId, nodeId: entry.nodeId }, ...(epic === null ? {} : { epic }), ...(entry.account === null ? {} : { account: entry.account }) }
      run.session = this.deps.registry.start(entry.path, resume, (sessionId, event) => this.onEvent(entry, run, sessionId, event), entry.settings, launch, after, entry.vendor)
    } catch (error) {
      // E.g. the session is already live in another Session; the next open tries again.
      run.current = false
      if (this.entries.get(entry.projectId) === entry) this.entries.delete(entry.projectId)
      this.setView(entry, { ...this.current(entry), state: 'error', error: messageOf(error) })
    }
  }

  private onEvent(entry: Entry, run: Run, sessionId: string, event: AgentEvent): void {
    if (run.current) this.apply(entry, run, sessionId, event)
    try {
      this.deps.broadcast(sessionId, event)
    } catch (error) {
      console.warn('[orchestrator] could not send an event to the windows', error)
    }
  }

  /** What one event of the current Session changes: the view, the Node's data for the session id and cost, and the saved settings. */
  private apply(entry: Entry, run: Run, sessionId: string, event: AgentEvent): void {
    const next = { ...this.current(entry), sessionId }
    switch (event.type) {
      case 'init':
        next.model = event.model
        if ((run.fresh && !run.initSeen) || entry.vendor !== entry.savedVendor || this.otherAccount(entry)) {
          // The new session is the Node's from now on, its cost from zero: a new SDK session
          // (newUnattendedSession), or the first session on the Project's new Vendor or account (leaveSession),
          // whose Vendor and account the Node then names.
          run.initSeen = true
          this.letGo(entry)
          const vendor = entry.vendor === entry.savedVendor ? {} : { vendor: entry.vendor }
          entry.savedSessionId = event.sdkSessionId
          entry.savedVendor = entry.vendor
          entry.cost = new CostCounter(0)
          next.costUsd = 0
          this.patch(entry, { sessionId: event.sdkSessionId, costUsd: 0, reportedUsd: 0, ...vendor, ...this.accountRecord(entry) })
          break
        }
        run.initSeen = true
        if (event.sdkSessionId !== entry.savedSessionId) {
          // `/clear`: a Session started anew has no saved id, or took the branch above. Before the Node names the new
          // conversation, so it is never seen, or left by a crash, without its Binding.
          if (entry.savedSessionId !== null) this.carryOver(entry, entry.savedSessionId, event.sdkSessionId)
          entry.savedSessionId = event.sdkSessionId
          this.patch(entry, { sessionId: event.sdkSessionId, ...this.accountRecord(entry) })
        } else {
          // A resumed session of a Node that named no account, or no fingerprint yet, names them now.
          const record = this.accountRecord(entry)
          if (Object.keys(record).length > 0) this.patch(entry, record)
        }
        break
      case 'account':
        run.up = true
        break
      case 'state':
        next.state = event.state
        next.error = event.error
        // A Restart: the process that was up ends, and the next one looks in the folder that is known now. An interrupt before the
        // process is up says `starting` too, and changes nothing.
        if (event.state === 'starting' && run.up === true) {
          run.up = false
          run.unsure = undefined
        }
        if (inTurn(event.state) && (run.session?.backgroundTasks().length ?? 0) === 0) run.turnSinceTasks = true
        if (event.state === 'error') {
          const asStarted = run.unsure
          // The next message starts another process.
          run.unsure = undefined
          run.up = false
          if (run.resume !== undefined && !run.initSeen && NO_CONVERSATION.test(event.error ?? '')) {
            const unsure = asStarted ?? this.unsureNow(entry)
            if (unsure === undefined) this.startOver(entry, run)
            else void this.lost(entry, run, sessionId, unsure)
            return
          }
        } else if (run.resume !== undefined && !run.initSeen && event.state !== 'closed') run.unsure ??= this.unsureNow(entry)
        if (event.state === 'closed') {
          if (this.entries.get(entry.projectId) === entry) this.entries.delete(entry.projectId)
          // Whoever closed it wants no Session: the give-back that waited, its grace time included, is off (worfy-polish
          // ticket 447). The next open() starts one, under the Project's account of then.
          this.cancelGrace(entry)
          entry.wanted = null
        }
        if ((event.state === 'idle' || event.state === 'error') && entry.wanted !== null) this.relaunchLater(entry, run)
        break
      case 'settings':
        // The forced bypassPermissions of an unattended Session is not the user's pick (ADR-0022).
        if (entry.launch.unattended) break
        if (!sameSettings(entry.settings, event.settings)) {
          entry.settings = event.settings
          this.saveSettings(entry, event.settings)
        }
        break
      case 'background_tasks':
        next.backgroundTasks = event.tasks.length
        // A task still alive, or the last one ending outside a turn: the turn its task-notification starts is still to come.
        run.turnSinceTasks = event.tasks.length === 0 && inTurn(this.current(entry).state)
        // The last task ended: its task-notification starts a turn, which the relaunch waits for;
        // when none comes within the grace time, the relaunch goes on without it.
        if (event.tasks.length === 0 && entry.wanted !== null) this.relaunchAfterGrace(entry, run)
        break
      case 'result':
        next.costUsd = entry.cost.result(event.costUsd)
        // A result follows its Session's init on both Vendors (Claude Code's system init, Codex's
        // turn/started), so the Node already names the new Vendor's session here (leaveSession).
        this.patch(entry, { costUsd: next.costUsd, ...(entry.cost.reported === undefined ? {} : { reportedUsd: entry.cost.reported }) })
        break
      default:
        // Nothing to show, but a `renamed` event carries the Session's final id.
        break
    }
    const builds = STATUS_EVENTS.has(event.type)
    if (builds) noteStatusEvent(run, event)
    this.setView(entry, next, builds ? this.statusFacts(entry, run) : null)
  }

  /** The status block's facts: the Project's and those of the Session's events; null when the Project's cannot be read (the block stays). */
  private statusFacts(entry: Entry, run: Run): StatusFacts | null {
    let project: ProjectStatusFacts
    try {
      project = this.deps.statusFacts?.(entry.projectId) ?? NO_PROJECT_FACTS
    } catch (error) {
      console.warn(`[orchestrator] could not read the status facts of ${entry.projectId}`, error)
      return null
    }
    const subagentIds = new Set(run.subagents.keys())
    const tasks = run.tasks.filter((task) => !subagentIds.has(task.taskId)).map((task) => task.description ?? task.taskType ?? task.taskId)
    return { ...project, subagents: [...run.subagents.values()], tasks, activity: run.activity }
  }

  /** Why the folder the agent looks in now may be the wrong one (deps.unsure); undefined when nobody can say. */
  private unsureNow(entry: Entry): Promise<string | null> | undefined {
    return this.deps.unsure?.(entry.savedVendor).catch((error: unknown) => {
      console.warn(`[orchestrator] could not tell whether the conversation of ${entry.projectId} is gone`, error)
      return null
    })
  }

  /**
   * The agent did not find the saved session. It is gone only when the agent looked in the right folder (`unsure`, as it
   * was at the start of the process: the login shell may have answered since): then the Orchestrator starts over.
   * Otherwise it keeps the session, and the message fails with the reason, as at any other error of a start: the next
   * one tries again.
   */
  private async lost(entry: Entry, run: Run, sessionId: string, unsure: Promise<string | null>): Promise<void> {
    const reason = await unsure
    if (!run.current || entry.run !== run) return
    if (reason === null) return this.startOver(entry, run)
    console.warn(`[orchestrator] ${run.resume ?? ''} was not found; ${entry.projectId} keeps it: the login shell did not answer`)
    const error = `The saved conversation (${run.resume ?? ''}) was not found, and worfy keeps it. ${reason}`
    run.session?.notice(error)
    this.setView(entry, { ...this.current(entry), sessionId, state: 'error', error })
    if (entry.wanted !== null) this.relaunchLater(entry, run)
  }

  /**
   * Claude Code refused to resume the saved session: its transcript is gone. The Orchestrator
   * starts a new session in a new Session, rather than failing every message the same way. The messages
   * that waited go over to it, held: they were written for the conversation that is gone. When it may be in another
   * folder of the Vendor, the chat says so.
   */
  private startOver(entry: Entry, failed: Run): void {
    const vendor = entry.savedVendor
    console.warn(`[orchestrator] ${failed.resume ?? ''} cannot be resumed; ${entry.projectId} starts a new session`)
    failed.current = false
    // Before the close: a closed Session gives nothing.
    const queue = failed.session?.handOverQueue() ?? { items: [], paused: false }
    failed.session?.close()
    this.forgetSession(entry)
    this.launch(entry, undefined, { model: null, statusBlock: null })
    try {
      entry.run?.session?.adoptQueue({ ...queue, paused: true })
    } catch (error) {
      console.warn(`[orchestrator] could not carry the queue of ${entry.projectId} over`, error)
    }
    const run = entry.run
    void this.deps.elsewhere?.(vendor).then(
      (elsewhere) => {
        if (elsewhere !== null && entry.run === run) run?.session?.notice(`The earlier conversation (${failed.resume ?? ''}) was not found, so a new one begins. ${elsewhere}`)
      },
      (error: unknown) => console.warn(`[orchestrator] could not tell where the conversation of ${entry.projectId} may be`, error),
    )
  }

  /**
   * Starts the Orchestrator's Session again with `launch`, continuing the saved SDK session. What
   * waits in the old Session's queue goes over to the new one, held as it was; an attended launch
   * also takes the queue Start now kept aside (takeNow), first and held. The old Session's
   * error is not carried: the new Session starts a new Claude Code process — once the old one has
   * exited (ADR-0064). The new Session is live at once and holds what is sent to it until then; a
   * second relaunch meanwhile closes it before it started, so it waits for the same old process.
   * Settles once the new process has started (or the new Session was closed first); never rejects.
   * `fresh`: a new SDK session instead (newUnattendedSession), with no status block; the saved id and
   * the cost go only at its first init (Run.fresh).
   */
  private relaunch(entry: Entry, launch: SessionLaunch, fresh = false): Promise<void> {
    entry.wanted = null
    entry.launch = launch
    const old = entry.run
    let queue = old?.session?.handOverQueue() ?? { items: [], paused: false }
    // Back to a person: the messages Start now kept aside come first, held (worfy-autopilot-queue ticket 07).
    const kept = launch.unattended ? undefined : this.kept.get(entry.projectId)
    if (kept !== undefined) queue = { items: [...kept.items, ...queue.items], paused: true, ...interruptIn([kept, queue]) }
    let oldExit: Promise<void> | undefined
    if (old) {
      old.current = false
      old.session?.close()
      oldExit = old.session?.exited(this.deps.exitWaitMs ?? EXIT_WAIT_MS)
    }
    // The new process restores the conversation's cost when it resumes it (CostCounter); a fresh one is counted from
    // zero at its init.
    const view = this.current(entry)
    if (fresh) this.launch(entry, undefined, { model: view.model, statusBlock: null }, oldExit, true)
    else this.launch(entry, entry.savedSessionId ?? undefined, { model: view.model, statusBlock: view.statusBlock }, oldExit)
    const next = entry.run
    if (next === null || next === old || next.session === null) return oldExit ?? Promise.resolve()
    if (queue.items.length > 0) {
      try {
        next.session.adoptQueue(queue)
        if (kept !== undefined) this.forgetKept(entry.projectId)
      } catch (error) {
        console.warn(`[orchestrator] could not carry the queue of ${entry.projectId} over`, error)
      }
    }
    return next.session.started()
  }

  /**
   * The launch that waited for the turn's end: applied after the Session has finished handling
   * the event that ended the turn (it may start a queued turn right after, which waits again).
   */
  private relaunchLater(entry: Entry, run: Run): void {
    queueMicrotask(() => this.relaunchIfFree(entry, run))
  }

  /** The waiting launch, once the Session has neither a turn nor a live background task. */
  private relaunchIfFree(entry: Entry, run: Run): void {
    const wanted = entry.wanted
    if (wanted === null || entry.run !== run || !run.current || entry.cancelled) return
    if (inTurn(this.current(entry).state) || liveTasksOf(entry) > 0) return
    void this.relaunch(entry, wanted)
  }

  /** The waiting launch after the turn the last task's end starts, or after the grace time; at once on a Vendor that starts none (Session.reportTurn). */
  private relaunchAfterGrace(entry: Entry, run: Run): void {
    this.cancelGrace(entry)
    const timer = setTimeout(() => {
      if (entry.grace === timer) entry.grace = null
      this.relaunchIfFree(entry, run)
    }, run.session?.reportTurn === false ? 0 : (this.deps.returnGraceMs ?? RETURN_GRACE_MS))
    entry.grace = timer
    // A relaunch that never comes due must not keep the app (or a test) alive.
    ;(timer as { unref?: () => void }).unref?.()
  }

  /**
   * Drops the grace time that runs, if any (worfy-polish ticket 50): a new run took the Session
   * over, or a later last task starts its own. An older one would otherwise give the Session back
   * before the turn of the task that ended last.
   */
  private cancelGrace(entry: Entry): void {
    if (entry.grace !== null) clearTimeout(entry.grace)
    entry.grace = null
  }

  /**
   * The Orchestrator moves to another Vendor (takeVendor): its next Session is a new one, its cost from
   * zero, but the Node's data keeps the old session, Vendor and cost until the new session's first
   * init (apply). A start that fails on the new Vendor leaves the old session resumable.
   */
  private leaveSession(entry: Entry): void {
    entry.savedSessionId = null
    entry.cost = new CostCounter(0)
  }

  /**
   * A new session: no id to resume, and its cost starts from zero. Its Vendor is the Orchestrator's,
   * written to the Node's data when the data named another one.
   */
  private forgetSession(entry: Entry): void {
    this.letGo(entry)
    entry.savedSessionId = null
    entry.cost = new CostCounter(0)
    const vendor = entry.vendor === entry.savedVendor ? {} : { vendor: entry.vendor }
    entry.savedVendor = entry.vendor
    this.patch(entry, { sessionId: null, costUsd: 0, reportedUsd: 0, ...vendor, ...this.accountRecord(entry) })
  }

  /** Whether the Node's data names another account than the Orchestrator's Sessions run under: not the saved session's. */
  private otherAccount(entry: Entry): boolean {
    return entry.account !== null && !sameSessionAccount(entry.savedAccount, entry.account, entry.savedVendor)
  }

  /**
   * The keys that make the Node's data name the account of the Orchestrator's Sessions (sessionAccountPatch), noted as
   * the saved one; none when it names it already, or when the app records no account.
   */
  private accountRecord(entry: Entry): Record<string, string | null> {
    if (entry.account === null) return {}
    let data: Readonly<Record<string, unknown>> = {}
    try {
      data = this.deps.layout.get(entry.projectId).layout.nodes.find((node) => node.id === entry.nodeId)?.data ?? {}
    } catch (error) {
      // The Project left the list while its Session still reported: patch() says so too.
      console.warn(`[orchestrator] could not read the Node of ${entry.projectId}`, error)
    }
    entry.savedAccount = entry.account
    return sessionAccountPatch(data, entry.account) ?? {}
  }

  /** The Epic of the run that holds the Project's Orchestrator (deps.waveEpic); null without one, or when the ask fails. */
  private waveEpic(projectId: string): string | null {
    try {
      const epic = this.deps.waveEpic?.(projectId) ?? null
      return epic === '' ? null : epic
    } catch (error) {
      // The Session starts all the same, only without the Epic: its hooks fall back to the checkout's branch.
      console.warn(`[orchestrator] could not tell the Epic of the run of ${projectId}`, error)
      return null
    }
  }

  private current(entry: Entry): Omit<OrchestratorView, 'version'> {
    const view = this.views.get(entry.nodeId)
    if (view === undefined) throw new Error(`the Orchestrator of ${entry.projectId} has no view`)
    return view
  }

  /** `built`: the facts to build the view's status block from; null: the block is the one before, or a transcript's. */
  private setView(entry: Entry, shown: Omit<OrchestratorView, 'version'>, built: StatusFacts | null = null): void {
    if (entry.cancelled) return
    const view = built === null ? shown : { ...shown, statusBlock: buildStatusBlock(built).text }
    const before = this.views.get(entry.nodeId)
    if (before !== undefined && sameView(before, view)) {
      // The same line may stand for another text (a line break in place of a space): the newest facts are masked.
      if (built !== null) this.builtFrom.set(before, built)
      return
    }
    this.version += 1
    const next: OrchestratorView = { ...view, version: this.version }
    const facts = built ?? (before?.statusBlock === view.statusBlock ? this.builtFrom.get(before) : undefined)
    if (facts !== undefined) this.builtFrom.set(next, facts)
    this.views.set(entry.nodeId, next)
    try {
      this.deps.publish(next)
    } catch (error) {
      console.warn('[orchestrator] could not send a view to the windows', error)
    }
  }

  /** The Project's Orchestrator Node: the first Node of the kind, or a new locked one. */
  private node(projectId: string): LayoutNode {
    const { layout } = this.deps.layout.get(projectId)
    const existing = layout.nodes.find((node) => node.kind === ORCHESTRATOR_KIND)
    if (existing) return existing
    const { x, y } = orchestratorPlace(layout.nodes)
    const after = this.deps.layout.apply(projectId, {
      op: 'create',
      node: { kind: ORCHESTRATOR_KIND, x, y, w: ORCHESTRATOR_WIDTH, h: ORCHESTRATOR_HEIGHT, locked: true, data: {} },
    })
    const created = after.layout.nodes.find((node) => node.kind === ORCHESTRATOR_KIND)
    if (!created) throw new Error(`the Orchestrator Node of ${projectId} was not created`)
    return created
  }

  /** Copies the manual Binding of the Node's conversation `from` to `to`, which `/clear` began after it; its Browsers and Snippet terminals go along. */
  private carryOver(entry: Entry, from: string, to: string): void {
    try {
      this.deps.bindings?.carryManual(entry.projectId, from, to)
    } catch (error) {
      // The Session goes on; only the Node's new conversation is not bound.
      console.warn(`[orchestrator] could not keep the manual Binding of ${entry.nodeId} for its new conversation`, error)
    }
    try {
      this.deps.nextConversation?.(entry.projectId, from, to)
    } catch (error) {
      console.warn(`[orchestrator] could not keep the Browsers and terminals of ${entry.nodeId} for its new conversation`, error)
    }
  }

  /**
   * The Node's conversation has no next one: a Session started anew takes the Node. Before the Node names another, or none.
   * Not when another Node shows that conversation, resumed there from the history: it goes on.
   */
  private letGo(entry: Entry): void {
    try {
      const { nodes } = this.deps.layout.get(entry.projectId).layout
      const from = nodes.find((node) => node.id === entry.nodeId)?.data.sessionId
      if (typeof from !== 'string' || nodes.some((node) => node.id !== entry.nodeId && node.data.sessionId === from)) return
      this.deps.nextConversation?.(entry.projectId, from, null)
    } catch (error) {
      console.warn(`[orchestrator] could not let go of the Browsers of ${entry.nodeId}`, error)
    }
  }

  private saveSettings(entry: Entry, settings: SessionSettings): void {
    try {
      this.deps.settings.write(entry.projectId, entry.nodeId, settings)
    } catch (error) {
      // The live Session keeps the picks; only the next start of the app loses them.
      console.warn(`[orchestrator] could not save the settings of ${entry.projectId}`, error)
    }
  }

  private patch(entry: Entry, data: Partial<OrchestratorData>): void {
    try {
      this.deps.layout.apply(entry.projectId, { op: 'patchData', id: entry.nodeId, data })
    } catch (error) {
      // The Project was removed from the list while its Session still reported.
      console.warn(`[orchestrator] could not update the Node of ${entry.projectId}`, error)
    }
  }
}

function sameView(a: Omit<OrchestratorView, 'version'>, b: Omit<OrchestratorView, 'version'>): boolean {
  return (
    a.projectId === b.projectId &&
    a.nodeId === b.nodeId &&
    a.sessionId === b.sessionId &&
    a.state === b.state &&
    a.error === b.error &&
    a.vendor === b.vendor &&
    a.model === b.model &&
    a.costUsd === b.costUsd &&
    a.statusBlock === b.statusBlock &&
    a.backgroundTasks === b.backgroundTasks
  )
}
