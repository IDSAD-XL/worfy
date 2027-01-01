// Sessions in main. A Session drives its Vendor's agent only through the driver's SessionHandle
// (src/main/vendors/session.ts, ADR-0094; worfy-multi-vendor ticket 14): it sends worfy's messages
// into it and reads worfy's events out of it (src/shared/agent/events.ts). One handle is one process
// of the agent; it is not recreated between turns. The Claude driver (src/main/vendors/claude/session.ts)
// runs Claude Code through the SDK's query() and translates its messages.
//
// The Session keeps its state: `busy` from a send until the turn's `result`, which comes once per
// turn even when the user's Stop hook continues the turn (ticket 06, question 2). An `init` while
// idle is the start of a queued turn and makes the Session busy again. When the agent dies, the
// Session goes to `error`; the next send starts a new process that resumes the same Vendor session.
//
// A new Session names its SDK session itself (worfy-daily ticket 24): its id is a new uuid, passed
// to Claude Code as `sessionId`, so the id is known before system/init. Claude Code writes that id
// to ~/.claude/sessions/<pid>.json as soon as it starts; worfy then already knows the entry as its
// own and makes no read-only Node for it. A resumed Session keeps a temporary `pending-…` id until
// system/init, as Claude Code may report another id there; a Claude Code process started after
// one that died before its first turn gets a new uuid, so no two processes are given one id.
//
// A message sent while a turn runs waits in the Session's queue (queue.ts) and goes after the
// turn's `result`, one per turn (ticket 19); Interrupt and a crash hold the queue until "Send
// queued". The model, effort and permission mode (src/shared/agent/settings.ts) are applied to
// the live process through the handle (setModel, setEffort, setPermissionPreset) and passed to
// every process started later.
//
// A message may carry attachments (ticket 20, attachments.ts): the driver gives them to its agent.
// The slash menu's commands and the model picker's rows come from the handle.
//
// The MCP servers of the Session (worfy-mcp-live ticket 02) come from the mcp part of the Vendor's
// driver: the handle sends them as `mcp` events, a window asks for them (mcp()), and an action on a
// server (mcpAction()) goes to the driver, then the rows are asked again. Only a change goes out, and
// an answer older than what the Session holds — asked before another ask or before the agent's last
// `mcp` event, or of a process gone since — is not taken.
//
// Restart with the same conversation (worfy-mcp-live ticket 03): `restart`, `turn-off` and `turn-on`
// of a driver whose mcp part `restarts` are done here, the same for every Vendor. The process is closed
// — a running turn interrupted first, as Interrupt does, the queue held — and the Session starts a new
// one that resumes the same Vendor session once the old one has exited (begin(), ADR-0064): the same
// Session, so its windows and its owner (an Orchestrator, a Session Node) stay, and so does its id once
// a turn has run. Before the first turn there is no conversation to resume: the new process starts a
// new Vendor session under a new id, and the Session is `renamed`, as after a process that died before
// its first turn (newSessionId). Two Restarts at once, or a close while a Restart waits for the
// interrupted turn, start no second process: only the Restart whose process is still current goes
// on. What a person sends meanwhile waits for the new process: nothing of the queue goes into one a Restart or
// stopWork() is ending (`stopping`, worfy-polish ticket 443). Turn off keeps the server in the Session's own set
// (`mcpOff`): every process of the Session starts without it (SessionStart.mcpOff), and its row stays,
// `disabled`, offering Turn on; neither the Profile nor the Vendor's config changes, and a new Session
// gets every server again. An unattended Session (Autopilot) refuses all three: its set of servers is
// fixed for the Wave. The same Restart, with no server changed, is the Restart of the hint line of a quiet
// turn (restart(), worfy-stuck-agents ticket 06): refused for an unattended or halted Session, answered with
// the reason while background tasks live.
//
// Allow (worfy-mcp-live ticket 05) of a server whose row offers it: the caller's writer puts its name on the
// Profile's list (`McpActionDeps.allow`: agent.mcpAction writes through bin/profile-set), then the Session
// restarts with the same conversation, as above, and the new process starts with the new list. The rows are
// asked until the server is out of `pending` (ALLOW_SETTLE_MS at most), so the answer shows it without
// another turn; a server the new process still lacks then is answered as an error (allowNotStarted), not
// as done. A refused write changes nothing in the Session. An unattended Session gets the write but no
// Restart: the server joins from the next Wave, whose Session reads the list at its start.
//
// Allow all (worfy-mcp-live ticket 09, owner's Q3): every server of the group «Not allowed in this Project»
// at once — one write with all the names, then one Restart, the rest as Allow. worfy's own servers
// (isWorfyOwnServer: worfy-canvas, worfy-browser, worfy-mind-map) are never turned off for a Session (ticket
// 09, owner's Q2): their row offers no Turn off, and the Session refuses one asked for all the same. A
// server of a plugin the user installed keeps Turn off.
//
// Outside bypassPermissions the agent asks before tools (ticket 21): the Session's own
// PermissionGate (permissions.ts) waits for the user's pick of the options the Vendor offers, and
// the Session is `needs_permission` while a request is open during a turn. Interrupt, /clear, close and a crash
// cancel open requests; the end of a turn cancels its own, not one of a Subagent in the background (worfy-polish
// ticket 408), which waits on while the Session is `idle` or in its next turn, until its Subagent is over (takeTasks).
//
// A Session launched unattended (Autopilot, worfy-daily ticket 02, session-settings.ts) never waits
// for a person: it runs in bypassPermissions, refuses a change of mode, and its driver answers every
// permission request at once. At Auto-approval Off it refuses each, and each refusal reaches its
// subscribers as a `refused_dialog` event; at Shadow and On the driver asks the run's approval policy
// (SessionLaunch.approval, worfy-auto-approve ticket 04), and each decision is an `auto_approval` event.
// At All (worfy-polish ticket 497) the gate says "yes" to every permission request, in any Session of the Project, one
// with a person too: the Session reads the mode at each request (allApproved()), and the driver reads no settings.
// A stopped run gives such a Session back to a person as it runs (becomeAttended, worfy-autopilot-queue
// ticket 08): the same process goes on in the Node's own permission setting, its background tasks live,
// and the driver asks the person from the next permission request on. The variables of the run stay in its environment,
// and the guard of the Harness reads there that no person is present (WORFY_UNATTENDED, WORFY_SCHEDULED_RUN). So the
// first message of a person after the give-back goes to a new process without them, which resumes the same conversation
// (renewed(), worfy-polish ticket 442). Live background tasks keep the old process: it answers until they end, and the
// chat says so once. A task that has just ended has a report, with which Claude Code starts a turn by itself: the message
// waits in the queue until that turn is over, or REPORT_WAIT_MS when none begins (awaitsReport()); messages held there
// stay held, and it goes past them. The give-back alone, and a message of worfy's own, replace nothing; one a person let
// go with "Send queued" is theirs.
//
// Stop in Autopilot halts the Orchestrator's Session before the Orchestrator is given back
// (halt(), worfy-week ticket 17, ADR-0050): the queue is held, open requests are refused, and a
// running turn is interrupted and waited for, HALT_TURN_MS at most. From then on the Session sends
// nothing more into its process: what a person queues stays held, for the Session that replaces it. So does a
// person's message this process took and began no turn on (handOverQueue(), worfy-polish ticket 443).
// Stop and Take over of an Agent review stop the work alone (stopWork(), worfy-polish ticket 409): a person goes on
// in the same Session.
//
// While worfy quits (hold(), src/main/quit-grace.ts, worfy-continuity ticket 04) a Session sends nothing more
// either, but its queue stays as it is — not held — so the record of live Sessions keeps it for the start after.
//
// A message shown as sent is not lost with a process that never began its turn (audit-2026-12-21 ticket 14): until
// the turn's `init` it waits for the process (Run.waiting) or was given to it unanswered (Run.given). A process that
// dies then puts it back at the front of the queue, held (fail()); a quit puts one no process got back, not held
// (hold()); the record of live Sessions keeps both (unconfirmed()). worfy never sends one a process got again by itself.
// That is for a person's messages, in an unattended Session too. One of worfy's own (SendOptions.own: a "continue", what an
// Autopilot run sends) is dropped with a notice when the process dies: the next start or run sends its own again.
//
// A Session knows when its agent's process has exited (worfy-week ticket 20, ADR-0064): the
// driver tells it of each process it starts (SessionStart.spawned), and exited() settles once
// none is left, killing with SIGKILL one that outlives EXIT_WAIT_MS. A Session may also be started
// with its process held back until a promise settles (start(after)): the Orchestrator's relaunch
// starts the new process only once the old one is gone, so two processes never write one transcript.
// Until then the Session is `starting`, and what is sent to it waits in its queue.
//
// A Session runs on sonnet or a larger model, never on haiku (worfy-daily ticket 07,
// isSelectableModel): the model list leaves haiku out and a saved haiku goes back to the default
// model. `null` — "Default" in the pickers — is the Vendor's default model and effort: the Session's
// settings keep `null`, so its header shows "no pick", and the driver says what it means (Claude:
// the user's own from settings.json, sonnet for a haiku).
//
// A Session knows when its turn last showed a sign of life (worfy-stuck-agents ticket 03): any event of
// its agent, the hidden `alive` ones too (hook runs, thinking tokens), or the start of the turn. While a
// turn runs it looks once a minute (QuietWatch, session/quiet-signs.ts); once the turn has gone the mark
// (QUIET_MARK_MS) without one, and quietFor (src/shared/agent/quiet.ts) finds no other sign — an open
// permission request the turn waits for (turnWaits: not one of a Subagent in the background), a hook
// still running, a background task's output file or the gate's output that grew, a live e2e lock — it
// sends `quiet` with the time of the last sign. The next event of the agent, or the end of the turn, sends `quiet` null. The Session only reports it: nothing is interrupted.
// A look that comes far too late tells that the computer slept (worfy-polish ticket 420): that time is taken out of
// the quiet, and `quiet` goes out again with the time moved on by it.
//
// send() is the one point of Masking (worfy-prompt-privacy ticket 03, session/masking.ts): each message — from the
// input field, a Card, Autopilot, the Orchestrator, Link — is masked by its Project's settings before it is queued,
// shown in the `prompt` event or given to the driver, so the queue, the events and both drivers see only
// placeholders. A side question is masked the same way, and so is what is typed into "Other" of a question (answerQuestion).
//
// Every process of the Orchestrator's Session (launch.orchestrator, worfy-adaptive-rules ticket 15) starts with
// WORFY_STATUS_BY_APP=1 among the variables of its start (SessionStart.environment), on either Vendor, attended or
// unattended: worfy builds the status block of that Session (orchestrator.ts). Any other Session — a Session Node, a
// scheduled run — starts without it, so it is not one of the guard's variables (guardVariables).
import { randomUUID } from 'node:crypto'
import { messageText, type Attachment } from '../../shared/agent/attachments'
import { emptyTaskFold, foldTaskEvent, isTaskEvent, liveTasks, sameTasks, tasksWouldEnd, type BackgroundTask, type TaskFold } from '../../shared/agent/background-tasks'
import type { SlashCommand } from '../../shared/agent/commands'
import { sameContextUsage, type AgentEvent, type ContextUsage, type OpenRequestEvent, type QueueSnapshot, type SessionState } from '../../shared/agent/events'
import type { NoticeTime } from '../../shared/agent/quoting-notices'
import { quietSince, type QuietFacts, type Sleep } from '../../shared/agent/quiet'
import type { QuestionPick } from '../../shared/agent/questions'
import { NO_SIDE_QUESTIONS, NOT_RUNNING, SIDE_QUESTION_EMPTY, type SideReply } from '../../shared/agent/side-question'
import {
  DEFAULT_SETTINGS,
  isSelectableModel,
  sameSettings,
  withSelectableModel,
  type ModelOption,
  type SessionSettings,
  type SettingsChange,
} from '../../shared/agent/settings'
import type { SessionAccount } from '../../shared/vendors/account'
import { CLAUDE_CAPABILITIES, type Capabilities } from '../../shared/vendors/capabilities'
import type { VendorId } from '../../shared/vendors/vendor'
import type { VendorDriver } from '../vendors/driver'
import type { AgentProcess, RefusalDetails, SessionHandle, SessionMessage, SessionPart, SessionStart } from '../vendors/session'
import { isWorfyOwnServer, sameMcpRows, type McpServerAction, type McpServerRow } from '../../shared/agent/mcp-status'
import { claudeMcp } from '../vendors/claude/mcp'
import { McpActionRefused } from '../vendors/mcp'
import { rememberTaskOutputs } from '../autopilot/task-output'
import { shownAttachments } from './attachments'
import { guardLogFile } from './guard-log'
import { PermissionGate, UNKNOWN_AGENT } from './permissions'
import { MessageQueue, personsOf, promptMarks, waveMark, type QueuedMarks, type QueuedMessage, type QueueEntry, type TakenQueue } from './queue'
import { MaskingUnreadable, NOT_SHOWN, type CarriedMasking, type MessageMasking, type SessionMasker } from './session/masking'
import { mergeSettings } from './session/models'
import { EXIT_WAIT_MS, exitOf, HALT_TURN_MS, hasExited, KILL_EXIT_MS, stopWaiting, waitForExit, within } from './session/process'
import { defaultQuietWatch, NO_OUTSIDE_SIGNS, sleptBetween, type OutsideSigns, type QuietWatch } from './session/quiet-signs'
import { pushSettings, STDERR_KEEP, type MaskedOutgoing, type Run, type SendOptions } from './session/run'
import type { EventSink, SessionApprovesAll, SessionBeforeYes, SessionControls, SessionHabits, SessionInfo } from './session/types'
import { ATTENDED, launchSettings, settingsChangeRefusal, type SessionLaunch } from './session-settings'

// What the importers of this module read from it lives in src/main/agent/session/; it stays importable from here.
export type {
  AccountInfoLike,
  ClaudeCodeProcess,
  EventSink,
  InputListener,
  ModelInfoLike,
  QueryFactory,
  QueryHandle,
  QueryRequest,
  SessionApprovesAll,
  SessionControls,
  SessionHabits,
  SessionInfo,
} from './session/types'
export { modelOptions, USER_MODEL_FALLBACK } from './session/models'
export { EXIT_WAIT_MS, HALT_TURN_MS, KILL_EXIT_MS } from './session/process'
export { SessionRegistry } from './session/registry'

/**
 * What a Session reads of its Vendor's driver besides the session part (worfy-multi-vendor ticket 25):
 * the capabilities — the pickers' presets and effort levels, which a settings change must keep to — and
 * the rows of the slash menu; and the MCP servers of the Session (worfy-mcp-live ticket 02), when given.
 */
export type SessionVendorParts = Pick<VendorDriver, 'capabilities' | 'commands'> & Partial<Pick<VendorDriver, 'mcp' | 'runnableModels'>>

/** Claude Code's capabilities as such, the rows the handle itself lists and its MCP servers: a Session started without its driver's parts. */
export const STATIC_CLAUDE_PARTS: SessionVendorParts = {
  capabilities: () => Promise.resolve(CLAUDE_CAPABILITIES),
  commands: { list: (handle) => handle.commands() },
  mcp: claudeMcp,
}

/** How many turns of a Session ended, a process that died counted as one, and why the last one failed; null: it did not. */
export interface TurnsEnded {
  count: number
  failure: string | null
}

/** What an action on an MCP server may need beyond the Session (worfy-mcp-live ticket 05). */
export interface McpActionDeps {
  /** Puts the server on the Profile's list of the Session's Project (Allow); rejects with the reason it was not written. */
  allow?: (name: string) => Promise<void>
  /** Puts every server of `names` on that list in one write (Allow all, ticket 09); rejects with the reason nothing was written. */
  allowAll?: (names: readonly string[]) => Promise<void>
  /** How long Allow asks for the rows after its Restart; ALLOW_SETTLE_MS by default. */
  settleMs?: number
}

/** How long Allow asks for the rows after its Restart, until the server has left `pending`. */
export const ALLOW_SETTLE_MS = 10_000

/**
 * The variable of the Orchestrator's processes (worfy-adaptive-rules ticket 15): worfy builds the status block of this
 * Session; the Harness rules do not ask the model for it (harness/hooks/inject-rules.mjs).
 */
export const STATUS_BY_APP_VARIABLE = 'WORFY_STATUS_BY_APP'

/** The error of an Allow whose write landed but whose Restart did not bring the server: the person must not take it for done. */
export const allowNotStarted = (name: string): string =>
  `${name} is on the Project's list now, but Claude Code did not start it in this Session after the Restart.`
/** The same for Allow all, of the servers `names` the restarted process lacks (one name: allowNotStarted's words). */
export const allowAllNotStarted = (names: readonly string[]): string =>
  names.length === 1
    ? allowNotStarted(names[0] ?? '')
    : `${names.join(', ')} are on the Project's list now, but Claude Code did not start them in this Session after the Restart.`
/**
 * The error of Turn off, Turn on, Restart, Allow and Allow all while `count` background tasks of the Session
 * live (ADR-0029, worfy-mcp-live ticket 13): their Restart would end the process, and the tasks with it.
 */
export const restartWouldEndTasks = (count: number): string =>
  `${tasksWouldEnd(count, 'a Restart')} Try again once ${count === 1 ? 'it finishes' : 'they finish'}.`
/** How often it asks meanwhile. */
const ALLOW_POLL_MS = 250
/** The statuses of a row that is not a server of the Session's process. */
const NOT_IN_SESSION: ReadonlySet<McpServerRow['status']> = new Set(['not-allowed', 'not-started'])

/** What an action on an MCP server answers: the rows after it (null: no data), and the Vendor's error when it refused the action. */
export interface McpActionAnswer {
  servers: McpServerRow[] | null
  error: string | null
}

/** What a Restart of the Session answers (Session.restart): whether it restarted, and why not when it did not. */
export interface RestartAnswer {
  restarted: boolean
  reason: string | null
}

/** Why `change` is not one the Vendor of `capabilities` offers, or null when it is. */
function offeredRefusal(capabilities: Capabilities, change: SettingsChange): string | null {
  if (change.permissionMode !== undefined && !capabilities.permissionPresets.some((preset) => preset.id === change.permissionMode)) {
    return `${change.permissionMode} is no permission preset of this Session's agent`
  }
  if (change.effort !== undefined && change.effort !== null && !capabilities.effortLevels.includes(change.effort)) {
    return `${change.effort} is no effort level of this Session's agent`
  }
  return null
}

/** Whether a Session state is a running turn. */
const inTurn = (state: SessionState): boolean => state === 'busy' || state === 'needs_permission'

/** Why «Move to background» moved nothing (Session.moveToBackground, worfy-polish ticket 205). */
export const NOTHING_TO_MOVE = 'Nothing to move: no such command runs in the foreground any more'
export const CANNOT_MOVE = 'The agent of this Session cannot move a command to the background'
/** What the variables of a run keep its agent from, once a person is there, by Vendor: what the guard of the Harness does with them. */
const RUN_LIMITS: Record<VendorId, string> = {
  claude: 'a change in a protected area is refused without asking you',
  codex: 'a scheduled run writes nothing to GitHub, so it does not push',
}
/** What the chat says when a person writes to a run they took over whose old process has to stay (Session.renewed): `tasks` live, or a Subagent asks. */
export const limitsStay = (vendor: VendorId, tasks: boolean): string =>
  `worfy: ${tasks ? 'background tasks of the run are still working' : 'a Subagent of the run still waits for your answer'}, so its agent goes on with the limits of a run without a person: ${RUN_LIMITS[vendor]}. The limits end with your first message after that.`
/** How long a person's message waits for the turn an ended background task's report starts: as the give-back of an Orchestrator (RETURN_GRACE_MS). */
export const REPORT_WAIT_MS = 30_000
/** What the chat says meanwhile (Session.awaitsReport). */
export const REPORT_COMING = 'worfy: a background task of the run has just ended. Your message waits in the queue until the agent has answered its report, or 30 seconds when no report comes.'
/** The same, when messages are held in the queue. */
export const REPORT_COMING_PAST_HELD = `${REPORT_COMING} It goes by itself then; the messages held before it stay held.`
/** Why a turn a person interrupted, or worfy did for them, failed (TurnsEnded): the Vendor's own words tell a person nothing. */
const TURN_INTERRUPTED = 'The turn was interrupted'
/** The longest refusal of the agent's own shown, in characters. */
const REFUSAL_TEXT = 200

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export class Session {
  private current: string
  private sdkSessionId: string | null
  private stateValue: SessionState = 'starting'
  private turnsEndedValue: TurnsEnded = { count: 0, failure: null }
  private run: Run | null = null
  private interrupted = false
  /** See interruptId. */
  private interruptValue: string | null = null
  private closing = false
  /** Set by halt(): nothing more goes into the process; queued messages stay held. */
  private halted = false
  /** How many of stopWork() and restartProcess() wait for the turn's end: what is sent meanwhile goes after that, maybe into the next process. */
  private stopping = 0
  /** The stopWork() under way, which another call waits for; null: none. */
  private stopUnderWay: Promise<void> | null = null
  /** Set by hold() while worfy quits: nothing more goes into the process; the queue stays as it is. */
  private holding = false
  /** Set while the agent answers the change of hands (startHandOver()): nothing goes into the process. `held`: something else holds the queue too. */
  private handing: { held: boolean } | null = null
  /** The queue entries, held, that stood there when the last message went past them: takeBackWaiting() puts it behind them. */
  private sentAfter: ReadonlySet<string> = new Set()
  /** Told when the running turn ends: the Session leaves `busy` and `needs_permission`. */
  private turnEndWaiters: (() => void)[] = []
  private settingsValue: SessionSettings
  /** Settings changes run one after another, in the order they were asked for. */
  private configuring: Promise<unknown> = Promise.resolve()
  /** The model of the last `init`: the model list's fallback; and the model chosen for the Session as it came. */
  private initModel: string | null = null
  private chosenAtInit: string | null = null
  /** The background tasks of the agent's current process (ADR-0029); a new process starts empty. */
  private taskFold: TaskFold = emptyTaskFold()
  /** Processes started for this Session without a Vendor session to resume. */
  private processes = 0
  /** Processes of this Session's agent that have not exited yet (ADR-0064). */
  private readonly alive = new Set<AgentProcess>()
  /** Starts of the agent whose driver has not answered yet: a process may still come of them. */
  private readonly pendingStarts = new Set<Promise<unknown>>()
  /** Set while start(after) holds the process back: what is sent waits in the queue. */
  private heldBack = false
  /** Settles once the Session has started its process, or closed before it could (start()). */
  private launched: Promise<void> = Promise.resolve()
  private liveTaskList: BackgroundTask[] = []
  /** The context usage last sent; null: none, or the last ask failed. */
  private contextValue: ContextUsage | null = null
  /** The MCP servers last sent; null: none, or the last ask failed. */
  private mcpValue: McpServerRow[] | null = null
  /** Asks for the MCP servers (mcp()); an answer to any but the latest is not taken. */
  private mcpAsks = 0
  /** The agent's `mcp` events so far: an answer asked before the latest of them is not taken. */
  private mcpEvents = 0
  /** A read that takes in new servers first (`pickUp`) and has not answered yet: a plain read waits for it. */
  private pickingUp: Promise<unknown> | null = null
  /**
   * The servers turned off for this Session (worfy-mcp-live ticket 03), each with the row it is shown
   * as: `disabled`, offering Turn on. Every process of the Session starts without them.
   */
  private readonly mcpOff = new Map<string, McpServerRow>()
  private readonly queue = new MessageQueue((snapshot) => this.emit({ type: 'queue', ...snapshot }))
  /** The Session's permission requests and what "Always allow" covers (the commands, files, hosts, tools), across its processes. */
  private readonly permissions = new PermissionGate(
    (event) => this.emit(event),
    (pending) => this.permissionsChanged(pending),
    (agent) => this.worksBeside(agent),
    () => this.allApproved(),
    (toolUseId, over) => this.beforeYes?.(toolUseId, over) ?? null,
  )
  /** The requests that were open when the running turn began: none of them is one the turn waits for. */
  private openBefore: ReadonlySet<string> = new Set()
  /** The handle of the agent's latest process, kept after it died: the slash menu still lists what it said. */
  private lastHandle: SessionHandle | null = null
  /** When the running turn last showed a sign of life: an event of the agent, or the turn's start. */
  private lastSignAt = 0
  /** The last look of the turn, or its last sign of life when that came later: the computer was awake then. */
  private awakeAt = 0
  /** When the computer slept since the last sign of life. */
  private sleeps: Sleep[] = []
  /** Signs of life so far: a look that read files meanwhile takes no decision from them. */
  private signs = 0
  /** The hook runs of the turn that started and have not ended, by the run's id. */
  private readonly openHooks = new Set<string>()
  /** The output file of each background task a tool result named, by task id (src/main/autopilot/task-output.ts). */
  private readonly taskOutputFiles = new Map<string, string>()
  /** When the quiet of the running turn began, once it was marked, moved on by the sleeps the looks saw; null otherwise. */
  private quietSinceValue: number | null = null
  /** The state the watch for quiet last followed (watchedState). */
  private watched: SessionState = 'starting'
  /** The look for quiet while a turn runs; null outside a turn. */
  private looking: ReturnType<typeof setInterval> | null = null
  /** Set while a look reads the files: the next one does not start beside it. */
  private lookBusy = false
  private readonly quietWatch: QuietWatch
  /**
   * The file the Harness's guard hook appends its refusals of this Session to (WORFY_GUARD_LOG), the same for every
   * process of the Session; an Autopilot run reads it into its Journal. Null: the Session's agent gets no such variable.
   */
  readonly guardLog: string | null

  constructor(
    readonly cwd: string,
    /** The session part of the Vendor's driver: what starts the agent's processes. */
    private readonly sessions: SessionPart,
    private readonly sink: EventSink,
    private readonly onRenamed: (from: string, to: string) => void,
    resume: string | undefined,
    settings: SessionSettings = DEFAULT_SETTINGS,
    private launch: SessionLaunch = ATTENDED,
    /** The Vendor's capabilities and slash menu (SessionVendorParts). */
    private readonly parts: SessionVendorParts = STATIC_CLAUDE_PARTS,
    /** How the Session watches its turns for quiet: the app's (defaultQuietWatch), with what a test gives. */
    quiet: Partial<QuietWatch> = {},
    /**
     * The folder of the guard's refusals (src/main/agent/guard-log.ts, worfy-harness-guarantees ticket 10): the
     * Session's file in it is its `WORFY_GUARD_LOG`, the same for every process it starts. Null: no such variable.
     */
    guardLogFolder: string | null = null,
    /**
     * The Masking of this Session (worfy-prompt-privacy ticket 03, session/masking.ts): every text and attachment
     * for the agent passes it in send(). Null: the Session gives the agent its messages as they are.
     */
    private readonly masker: SessionMasker | null = null,
    /**
     * The owner's enabled Habits of the Project a folder is in (worfy-habits ticket 03): every process of the
     * Session reads them for its `cwd` at each prompt (SessionStart.habits), beside the user's text, never in it.
     * Null: the agent gets no Habits.
     */
    private readonly habitsOf: SessionHabits | null = null,
    /** Whose agent runs the Session. */
    private readonly vendor: VendorId = 'claude',
    /** Whether Auto-approval of the Project a folder is in is All (worfy-polish ticket 497); null: never. */
    private readonly approvesAll: SessionApprovesAll | null = null,
    /** What must be done before the agent gets a person's "yes" (worfy-polish ticket 504); null: nothing. */
    private readonly beforeYes: SessionBeforeYes | null = null,
  ) {
    this.quietWatch = { ...defaultQuietWatch(), ...quiet }
    this.guardLog = guardLogFolder === null ? null : guardLogFile(guardLogFolder)
    // A new Session's id is the Vendor session id it asks the driver for (begin()).
    this.current = resume === undefined ? randomUUID() : `pending-${randomUUID()}`
    this.sdkSessionId = resume ?? null
    for (const row of launch.mcpOff ?? []) this.mcpOff.set(row.name, row)
    // A haiku saved before ticket 07 goes back to the default model; a permission setting or effort
    // the Vendor does not offer becomes its nearest one (SessionPart.settingsFor). The start's
    // `settings` event lets the Orchestrator and the Node save the corrected picks.
    const launched = withSelectableModel(launchSettings(settings, launch))
    this.settingsValue = sessions.settingsFor?.(launched) ?? launched
  }

  /** The servers turned off for this Session (worfy-mcp-live ticket 03), as the rows it shows: a fork of it starts without them too. */
  mcpTurnedOff(): McpServerRow[] {
    return [...this.mcpOff.values()]
  }

  /** No person is at this Session (Autopilot): nothing it does may wait for the UI. */
  get unattended(): boolean {
    return this.launch.unattended
  }

  /** The kind of this Session (SessionLaunch.kind): a Product Session; undefined for a plain one. */
  get kind(): SessionLaunch['kind'] {
    return this.launch.kind
  }

  /** The Vendor account this Session runs under, as its record keeps it (worfy-accounts ticket 06); null: none recorded. */
  get account(): SessionAccount | null {
    return this.launch.account ?? null
  }

  /**
   * Tells the subscribers that this Session refused something that would have waited for a person
   * (a permission request, a Card's `session.ask`), and logs it: the record a check of an
   * unattended run reads. `details`: the Subagent that asked and Claude Code's reason, when given.
   */
  refuseDialog(dialog: 'permission_request' | 'card_ask', subject: string, message: string, details: RefusalDetails = {}): void {
    console.warn(`[agent] unattended Session ${this.current} refused a ${dialog} (${subject})`)
    this.emit({ type: 'refused_dialog', dialog, subject, message, ...details })
  }

  /**
   * Shows `text` in the Session's view as a notice of worfy's own (kind `notification`), outside any
   * turn; Claude Code does not see it. A start of Autopilot from a chat that waited for the busy
   * Orchestrator says so when it is refused once the Orchestrator is free (src/main/autopilot/chat-start.ts,
   * worfy-autopilot-queue ticket 07). `time`: the time `text` names, which each window writes by its own clock.
   */
  notice(text: string, time?: NoticeTime): void {
    this.emit({ type: 'notice', kind: 'notification', text, ...(time === undefined ? {} : { time }) })
  }

  get id(): string {
    return this.current
  }

  get state(): SessionState {
    return this.stateValue
  }

  /** The turns that ended so far, for who looks at the Session instead of following its events (an Agent review). */
  get turnsEnded(): TurnsEnded {
    return this.turnsEndedValue
  }

  /** The Vendor session (Claude: the SDK session) this one runs or will resume, once known. */
  get sdkId(): string | null {
    return this.sdkSessionId
  }

  get settings(): SessionSettings {
    return { ...this.settingsValue }
  }

  /**
   * The model the next turn runs on, for whose windows of the Limits count (worfy-polish ticket 610): that of the last
   * `init`, or the one chosen since; null when neither tells, as with the Vendor's default before the first turn on it.
   */
  get model(): string | null {
    const chosen = this.settingsValue.model
    return this.initModel !== null && chosen === this.chosenAtInit ? this.initModel : chosen
  }

  info(): SessionInfo {
    return { sessionId: this.current, sdkSessionId: this.sdkSessionId, cwd: this.cwd, state: this.stateValue }
  }

  /**
   * The live background tasks of the Session's agent process, ambient ones left out
   * (src/shared/agent/background-tasks.ts). Empty while no process runs.
   */
  backgroundTasks(): BackgroundTask[] {
    return this.liveTaskList.map((task) => ({ ...task }))
  }

  controls(): SessionControls {
    return { settings: this.settings, queue: this.queue.snapshot(), quietSince: this.quietSinceValue === null ? null : this.quietSinceValue + this.sleptSince(this.quietWatch.now()), backgroundTasks: this.backgroundTasks(), turn: this.interruptible, restarts: !this.launch.unattended && !this.halted }
  }

  /** The permission and question requests still open, as their events went out (agent.requests, worfy-product-session ticket 30). */
  openRequests(): OpenRequestEvent[] {
    return this.permissions.openRequests()
  }

  /**
   * Starts the agent; the Session is `starting` until its `account` event. With `after`, the
   * process starts only once `after` settles (Orchestrators.relaunch: the old process has exited);
   * meanwhile messages wait in the queue, and a Session closed before then starts no process.
   */
  start(after?: Promise<void>): void {
    this.emit({ type: 'state', state: 'starting', error: null })
    this.emit({ type: 'settings', settings: this.settings })
    if (after === undefined) {
      void this.begin()
      return
    }
    this.heldBack = true
    this.launched = after
      .catch((error: unknown) => console.warn(`[agent] waiting to start ${this.current} failed; starting now`, error))
      .then(() => {
        this.heldBack = false
        // Messages that came meanwhile wait in the queue: they go once the process is idle, as at any start.
        if (!this.closing) void this.begin()
      })
  }

  /** Settles once the Session has started its agent's process, or was closed before it did. */
  started(): Promise<void> {
    return this.launched
  }

  /**
   * Settles once every process of this Session's agent has exited — for a closed Session, the
   * moment its Vendor session may be resumed by another process (ADR-0064). A process still held back
   * (start(after)) is waited for first, then a start still in progress. A process alive `killAfterMs`
   * after that gets SIGKILL and is waited for KILL_EXIT_MS more; one that outlives even that is left
   * with a warning, so the caller is never held for good. Never rejects. Meant for a closed Session.
   */
  async exited(killAfterMs = EXIT_WAIT_MS): Promise<void> {
    await this.launched
    const deadline = Date.now() + killAfterMs
    const left = (): number => Math.max(0, deadline - Date.now())
    await within(Promise.allSettled([...this.pendingStarts]), left())
    await this.endProcesses(left(), `${killAfterMs} ms after the close`)
  }

  /**
   * Waits `waitMs` for the Session's live processes to exit; one still alive then gets SIGKILL and is
   * waited for KILL_EXIT_MS more, and one that outlives even that is left with a warning. Never
   * rejects. `waited`: what the warning says the process outlived ("7500 ms after the close").
   */
  private async endProcesses(waitMs: number, waited: string): Promise<void> {
    await within(Promise.all([...this.alive].map(waitForExit)), waitMs)
    const survivors = [...this.alive]
    if (survivors.length === 0) return
    for (const child of survivors) {
      console.warn(`[agent] Claude Code ${child.pid ?? ''} of ${this.current} did not exit ${waited}; sending SIGKILL`)
      try {
        child.kill('SIGKILL')
      } catch (error) {
        console.warn(`[agent] could not kill Claude Code ${child.pid ?? ''} of ${this.current}`, error)
      }
    }
    if (!(await within(Promise.all(survivors.map(waitForExit)), KILL_EXIT_MS))) {
      console.warn(`[agent] Claude Code of ${this.current} did not exit after SIGKILL; going on without it`)
      for (const child of survivors) stopWaiting(child)
    }
  }

  /**
   * Sends one user message: at once, or into the queue while a turn runs. A Session in `error` is
   * started again with `resume` first, once the process it closed has exited (begin()); the message
   * waits for the new process meanwhile. Throws MaskingUnreadable, and nothing goes, when the Masking settings cannot be
   * read; the chat says so too of a message of worfy's own, which nobody sees refused (worfy-polish ticket 427).
   */
  send(given: string, attached: readonly Attachment[] = [], { own = false, run, beside, update, wave, gateQueue, onText, ...choice }: SendOptions = {}): 'sent' | 'queued' {
    this.assertOpen()
    if (given.trim() === '' && attached.length === 0) throw new Error('The message is empty')
    // The one point of Masking (worfy-prompt-privacy ticket 03): the queue, the `prompt` event and the driver all
    // get the masked message. `choice`: the input field's shield and Send as is (ticket 06); the values of Send as
    // is are opened only in what the driver gets (forDriver).
    let masked: ReturnType<Session['masked']>
    try {
      masked = this.masked(given, attached, choice)
    } catch (error) {
      if (own && error instanceof MaskingUnreadable) this.notice(`worfy: ${error.message}`)
      throw error
    }
    const { text, attachments, notices } = masked
    // An attached file Masking could not cover is left out, and the person is told; nothing left: no message.
    if (text.trim() === '' && attachments.length === 0) throw new Error(notices.join('\n'))
    for (const notice of notices) this.notice(notice)
    onText?.(text)
    // The choice goes with the message, with the table it was masked by: Send as is opens only by that table.
    const masking: CarriedMasking | undefined =
      choice.override === undefined && (choice.reveal ?? []).length === 0 ? undefined : { ...choice, ...(this.masker === null ? {} : { maskedIn: { masker: this.masker, id: this.maskingId() } }) }
    const marks = { own, run, beside, update, ...waveMark({ wave, gateQueue }) }
    if (this.halted) {
      // The process is about to be closed: the message waits, held, for the Session after it.
      this.queue.add(text, attachments, masking, marks)
      this.queue.pause()
      return 'queued'
    }
    if (this.occupied) {
      // What was held before the change of hands is out of the queue: it holds nothing that comes now.
      if (this.handing !== null && !this.queue.paused) this.handing.held = false
      // Written behind one that goes past the held messages, it goes after that one. Held for the change of hands alone, all of them go then.
      const past = this.queue.paused && (this.queue.first !== undefined || (this.handing !== null && this.heldByPerson(this.handing)))
      this.queue.add(text, attachments, masking, marks, past)
      if (this.handing !== null && !past) this.queue.pause()
      return 'queued'
    }
    const message = { text, attachments, masking, ...marks }
    // Behind a message that waits for a report too. Its wait may be over by the clock and the timer late, as after a sleep of the computer.
    const waits = this.queue.first !== undefined
    if (waits || this.awaitsReport(message)) {
      this.queue.add(text, attachments, masking, marks, true)
      if (waits) this.next()
      return 'queued'
    }
    this.deliver(message, this.queue.heldIds())
    return 'sent'
  }

  /** Whether a message sent now waits: for the end of a turn, for a process, or behind what already waits for a process that starts. */
  private get occupied(): boolean {
    const behind = this.stateValue === 'starting' && this.queue.first !== undefined
    return inTurn(this.stateValue) || this.stopping > 0 || behind || this.heldBack || this.holding || this.handing !== null
  }

  /**
   * Whether a message of worfy's own sent now goes at once, past the held ones, rather than into the queue, where an
   * Interrupt, a crash or a queue given back held could keep it (worfy-polish ticket 474).
   */
  get sendsNow(): boolean {
    return !this.closing && !this.halted && !this.occupied && this.queue.first === undefined
  }

  /**
   * An id of the last Interrupt of a person, until a message goes that is not worfy's own; null: none. The Epic that waits
   * for the interrupted turn waits on for the person (app-orchestrators.ts, worfy-polish ticket 474).
   */
  get interruptId(): string | null {
    return this.interruptValue
  }

  /**
   * `text` as send() gives it to the agent, masked by the Project's Masking (worfy-prompt-privacy ticket 03): what a
   * sender journals or looks for in the `prompt` event. A text already masked comes back as it is; one send() would refuse,
   * as the Masking settings cannot be read, is not shown.
   */
  agentText(text: string): string {
    try {
      return this.masked(text, []).text
    } catch (error) {
      if (error instanceof MaskingUnreadable) return NOT_SHOWN
      throw error
    }
  }

  /**
   * Names worfy writes into this Session's messages itself — Epic, Ticket and branch names, the Project's path —
   * that Masking leaves as they are from now on (advisor's decision 3 of worfy-prompt-privacy).
   */
  keepUnmasked(names: readonly string[]): void {
    this.masker?.keepUnmasked(names)
  }

  /**
   * The Masking of this Session for its input field (worfy-prompt-privacy ticket 06): its masker and the id its table
   * is under now. Null for a Session that masks nothing.
   */
  inputMasking(): { masker: SessionMasker; id: string | null } | null {
    return this.masker === null ? null : { masker: this.masker, id: this.maskingId() }
  }

  /**
   * The Vendor's id of the Session, as the Masking store keys its table. Never null for a resumed Session, which has the
   * id it resumes from its start, nor for a new one, which has its own: null only guards against a temporary `pending-…` id.
   */
  private maskingId(): string | null {
    return this.sdkSessionId ?? (this.current.startsWith('pending-') ? null : this.current)
  }

  private masked(text: string, attachments: readonly Attachment[], choice: MessageMasking = {}): { text: string; attachments: readonly Attachment[]; notices: readonly string[] } {
    if (this.masker === null) return { text, attachments, notices: [] }
    return this.masker.message(text, attachments, this.maskingId(), choice)
  }

  /** The queue as it is now. */
  queued(): QueueSnapshot {
    return this.queue.snapshot()
  }

  /** Each queued message, oldest first: whether it is held, and what its `prompt` event will say. */
  queuedMarks(): QueuedMarks[] {
    return this.queue.marks
  }

  /**
   * The person's messages shown as sent whose turn the agent has not begun, oldest first, as the queue shows a message:
   * they wait for the process, or it got them and has not answered. The record of live Sessions keeps them (live-sessions.ts).
   */
  unconfirmed(): Omit<QueuedMessage, 'id'>[] {
    const { given = [], waiting = [] } = this.run ?? {}
    return [...given, ...waiting].filter((message) => message.own !== true).map((message) => ({ text: messageText(message.text, message.attachments), ...waveMark(message) }))
  }

  /** How many messages of a person wait, in the queue or for a process still being started: what a close would lose. */
  get personsWaiting(): number {
    return personsOf(this.run?.waiting ?? []).length + this.queue.persons
  }

  /** Takes a queued message out before it is sent; false when it is not in the queue (any more). */
  removeQueued(id: string): boolean {
    this.assertOpen()
    return this.queue.remove(id)
  }

  /**
   * Takes the queue out for the Session that replaces this one (Orchestrators.relaunch): its
   * messages, and whether they were held. Answers nothing once the Session is closed.
   * Messages sent while the process is still being started — begin() may wait seconds for the
   * process before it (ADR-0064) — have reached no process yet: they go too, first, as they were
   * sent before anything still queued. A held queue keeps them held with it.
   * A halted Session (Start now, Force stop) also gives a person's messages its process took and began no turn on, held:
   * the process may have them, so only the person sends them again. Any other Session keeps those: its process goes on.
   * What an Autopilot run sent stays behind: the run follows this Session alone, and nobody would follow
   * its turn in the next one (worfy-polish ticket 298).
   */
  handOverQueue(): TakenQueue & { items: QueueEntry[] } {
    if (this.closing) return { items: [], paused: false }
    const unbegun = this.halted ? (this.run?.given.splice(0) ?? []).filter((message) => message.own !== true) : []
    // Taken only while the run has no handle: consume() hands them to the process once it has one.
    const sent = this.run?.waiting.splice(0) ?? []
    const queued = this.queue.takeAll()
    const items = [...[...unbegun, ...sent].map((message) => ({ id: randomUUID(), ...message })), ...queued.items].filter((message) => message.run === undefined)
    return { ...queued, items, paused: queued.paused || unbegun.length > 0 }
  }

  /**
   * Takes over the queue of the Session this one replaces, held as it was there. Messages that were
   * not held go once this Session is idle; held ones wait for "Send queued", as before.
   */
  adoptQueue(taken: TakenQueue): void {
    this.assertOpen()
    this.queue.adopt(taken)
    if (!this.queue.paused && (this.stateValue === 'idle' || this.stateValue === 'error')) this.next()
  }

  /**
   * The Session of a run goes to a person (RunSession.giveBack): from now on, until the function answered is called, nothing
   * goes into its process, where the rules of the run would answer the permission requests. What waits, and what is sent
   * meanwhile, stands held in the queue, where the record of live Sessions keeps it over a quit. `given`: the Session is
   * theirs, and what was held for this alone goes; else it stays held for "Send queued" (worfy-polish ticket 484).
   */
  startHandOver(): (given: boolean) => void {
    const queue = this.handOverQueue()
    this.handing = { held: queue.paused }
    if (!this.closing) this.adoptQueue({ ...queue, paused: true })
    return (given) => {
      const held = this.handing !== null && this.heldByPerson(this.handing)
      this.handing = null
      if (this.closing) return
      if (!given) this.queue.pause()
      else if (!held) this.adoptQueue({ ...this.queue.takeAll(), paused: false })
      if (this.stateValue === 'idle' || this.stateValue === 'error') this.next()
    }
  }

  /** Holds the queue for "Send queued", also past the end of a change of hands under way. */
  private holdQueue(): void {
    if (this.handing !== null) this.handing.held = true
    this.queue.pause()
  }

  /** Whether more than the change of hands holds the queue: it was held before, the process ended (holdQueue), or an Interrupt came meanwhile. */
  private heldByPerson(handing: { held: boolean }): boolean {
    return handing.held || this.queued().interrupted === true
  }

  /** "Send queued": lets a held queue go again; a Session with no turn running sends the next message now. */
  sendQueued(): void {
    this.assertOpen()
    if (this.handing !== null) this.handing.held = false
    this.queue.resume()
    if (this.stateValue === 'idle' || this.stateValue === 'error') this.next()
  }

  /** Whether a turn runs that interrupt() would stop: also one whose message waits for a process still being started. */
  get interruptible(): boolean {
    return inTurn(this.stateValue)
  }

  /**
   * Stops the current turn and holds the queue; the turn ends with a `result` marked as
   * interrupted. A permission request still open is refused first. False: no turn runs.
   */
  async interrupt(): Promise<boolean> {
    if (!this.interruptible) return false
    this.interruptValue = randomUUID()
    const handle = this.run?.handle
    if (!handle) {
      this.interruptStart()
      return true
    }
    this.interrupted = true
    this.queue.pause(true)
    this.permissions.cancelAll()
    await handle.interrupt()
    return true
  }

  /**
   * Interrupt while the process is still being started (worfy-polish ticket 443): the message has reached none, so it goes
   * back to the queue, held, as stopWork() puts it.
   */
  private interruptStart(): void {
    this.takeBackWaiting()
    this.queue.pause(true)
    this.permissions.cancelAll()
    this.endBeforeAgent()
  }

  /** Ends a turn whose message has reached no process, which is still being started. */
  private endBeforeAgent(): void {
    this.tellInterrupted('The turn was interrupted before the agent started.', true)
    this.turnEnds(TURN_INTERRUPTED)
    this.setState('starting')
  }

  /**
   * An interrupted `result` of worfy's own, where no agent gives one: who follows the work (the chat, an Autopilot run, a
   * scheduled run) hears its end as of any interrupted turn. It tells no cost (0). `noRequest`: no turn of the agent ended.
   */
  private tellInterrupted(error: string, noRequest: boolean): void {
    this.emit({
      type: 'result',
      subtype: 'interrupted',
      isError: true,
      error,
      text: null,
      costUsd: 0,
      durationMs: 0,
      numTurns: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
      terminalReason: 'interrupted',
      interrupted: true,
      ...(noRequest ? { beforeAgent: true as const } : {}),
    })
  }

  private turnEnds(failure: string | null): void {
    this.turnsEndedValue = { count: this.turnsEndedValue.count + 1, failure }
  }

  /**
   * «Move to background» (worfy-polish ticket 205): the running foreground call `toolUseId`
   * goes on as a background task. Nothing is interrupted and the queue is left alone: its first message goes when the
   * turn ends, as always. Answers why nothing was moved; null: it was.
   */
  async moveToBackground(toolUseId: string): Promise<string | null> {
    this.assertOpen()
    const handle = this.run?.handle
    if (!inTurn(this.stateValue) || !handle) return NOTHING_TO_MOVE
    try {
      const moved = (await handle.moveToBackground?.(toolUseId)) ?? null
      return moved === null ? CANNOT_MOVE : moved ? null : NOTHING_TO_MOVE
    } catch (error) {
      const line = messageOf(error).split(/\r?\n/u, 1)[0] ?? ''
      return `The agent refused: ${line.length > REFUSAL_TEXT ? `${line.slice(0, REFUSAL_TEXT)}…` : line}`
    }
  }

  /**
   * Stop in Autopilot (worfy-week ticket 17): holds the queue, refuses open permission requests,
   * and from now on sends nothing more into this process. A running turn is interrupted and waited
   * for — its `result`, an error or the close — `timeoutMs` at most; the caller then closes the
   * process, which ends whatever is still running in it, background tasks included. Answers whether
   * a turn was interrupted. A message that waits for a process still being started has reached
   * none: it goes back to its place in the queue, held with the rest (ADR-0050), rather than into
   * that process or, unheld, to the Session the relaunch gives the queue to (handOverQueue).
   */
  async halt(timeoutMs = HALT_TURN_MS): Promise<boolean> {
    if (this.closing) return false
    this.halted = true
    this.takeBackWaiting()
    this.holdQueue()
    this.permissions.cancelAll()
    const handle = this.run?.handle
    if (!inTurn(this.stateValue) || !handle) return false
    await this.interruptTurn(handle, timeoutMs)
    return true
  }

  /**
   * Stop and Take over of an Agent review (worfy-polish ticket 409): what the Session does ends as with halt(), but a
   * person goes on in it. Their next message reaches the agent; what was in the queue waits for "Send queued". A turn that
   * outlives `timeoutMs`, or a background task this process ever had, would let the agent go on by itself: its process is
   * replaced then, with the same conversation. An ended task counts too: its notification waits in Claude Code's own
   * queue, an interrupt leaves it there, and it starts a turn. Work that ends so, without an interrupted `result` of the
   * agent, gets worfy's own: a run that waits for it would send its message again, or wait for ever (worfy-polish ticket
   * 550). Settles once the work is stopped and that process has started; a call meanwhile is the same stop.
   */
  stopWork(timeoutMs = HALT_TURN_MS): Promise<void> {
    this.stopUnderWay ??= this.stopNow(timeoutMs).finally(() => (this.stopUnderWay = null))
    return this.stopUnderWay
  }

  private async stopNow(timeoutMs: number): Promise<void> {
    if (this.closing || this.halted) return
    this.takeBackWaiting()
    this.queue.pause()
    this.permissions.cancelAll()
    const run = this.run
    if (!run?.handle) {
      // The process is still being started, and what waited for it is back in the queue.
      if (inTurn(this.stateValue)) this.endBeforeAgent()
      return
    }
    const ended = this.turnsEndedValue.count
    let untold = this.liveTaskList.length > 0
    if (inTurn(this.stateValue)) {
      this.stopping += 1
      try {
        await this.interruptTurn(run.handle, timeoutMs)
      } finally {
        this.stopping -= 1
      }
      untold = this.turnsEndedValue.count === ended || this.turnsEndedValue.failure !== TURN_INTERRUPTED
    }
    // Closed, or its process replaced meanwhile. After a halt (worfy quits) neither line below does anything.
    if (this.run !== run) return
    if (inTurn(this.stateValue) || run.hadTasks) await this.restartProcess({ atOnce: true, tell: untold })
    else if (this.stateValue === 'idle') this.next()
  }

  /** Interrupts the running turn of `handle` and waits for its end — its `result`, an error or the close — `timeoutMs` at most. */
  private async interruptTurn(handle: SessionHandle, timeoutMs: number): Promise<void> {
    this.interrupted = true
    const ended = new Promise<void>((done) => this.turnEndWaiters.push(done))
    // Not awaited: an interrupt that never answers must not hold the stop past its limit.
    handle.interrupt().catch((error: unknown) => console.warn(`[agent] interrupting ${this.current} failed`, error))
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<void>((done) => {
      timer = setTimeout(done, timeoutMs)
    })
    try {
      await Promise.race([ended, limit])
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * The user's answer to an open permission request: the id of one of its options. False when it is
   * no longer open; throws for an option the request does not offer.
   */
  answerPermission(requestId: string, optionId: string): boolean {
    this.assertOpen()
    return this.permissions.answer(requestId, optionId)
  }

  /**
   * Ends the requests the approval policy parked for the owner (worfy-auto-approve ticket 07): the run
   * that parked them is stopping. Each is refused as one that waited out its limit; other requests stay.
   */
  releaseParked(): void {
    this.permissions.releaseParked()
  }

  /** Cancels each "yes" its agent has not got yet: worfy stops its agents to quit (worfy-polish ticket 504). */
  dropYes(): void {
    this.permissions.dropYes()
  }

  /**
   * Whether Auto-approval All answers this Session's permission requests now (worfy-polish ticket 497): the mode the run
   * gave its launch, or the one of the Project its folder is in, which a Session with a person has alone. One that cannot
   * be read is Off.
   */
  private allApproved(): boolean {
    try {
      return this.launch.approval?.mode() === 'all' || this.approvesAll?.(this.cwd) === true
    } catch (error) {
      console.warn(`[agent] Session ${this.current}: could not read the Auto-approval mode, the request is answered as at Off`, error)
      return false
    }
  }

  /** Answers the open permission requests Auto-approval All covers, once it was turned on; questions and plans stay open. */
  approveOpen(): void {
    this.permissions.approveOpen()
  }

  /** The open requests the approval policy parked for the owner (worfy-auto-approve ticket 07). */
  parkedRequests(): number {
    return this.permissions.parked
  }

  /**
   * The user's picks for an open question request (null: "Decline"); false when it is no longer open. What was typed into
   * "Other" is masked as a message is (worfy-polish ticket 290); a label picked is the agent's own. `masked`: it was
   * already, where a Linked machine's answer is read (picksFromLinked), which opens a value the question itself holds.
   */
  answerQuestion(requestId: string, picks: readonly QuestionPick[] | null, { masked = false } = {}): boolean {
    this.assertOpen()
    return this.permissions.answerQuestion(requestId, masked ? picks : (picks?.map((pick) => ({ ...pick, other: this.maskedAnswer(pick.other) })) ?? null))
  }

  /** `other`, typed into the "Other" field of a question, as the agent gets it. */
  maskedAnswer(other: string | null): string | null {
    return other === null || this.masker === null ? other : this.masker.answer(other, this.maskingId())
  }

  /**
   * Changes the model, effort or permission mode: on the live process through the handle, and for
   * every process started later. Resolves to the settings now in force; a change the handle refuses
   * rejects and leaves the settings as they were.
   */
  configure(change: SettingsChange): Promise<SessionSettings> {
    this.assertOpen()
    // The setting an unattended Session runs in, in its Vendor's own terms (launchSettings, settingsFor).
    const forced = this.sessions.settingsFor?.({ ...DEFAULT_SETTINGS, permissionMode: 'bypassPermissions' }).permissionMode
    const refusal = settingsChangeRefusal(this.launch, change, forced)
    if (refusal !== null) return Promise.reject(new Error(refusal))
    if (typeof change.model === 'string' && !isSelectableModel(change.model)) {
      return Promise.reject(new Error(`${change.model}: a Session runs on sonnet or a larger model`))
    }
    const task = this.configuring.then(async () => {
      const offered = offeredRefusal(await this.capabilities(), change)
      if (offered !== null) throw new Error(offered)
      const before = this.settingsValue
      const wanted = mergeSettings(before, change)
      const run = this.run
      // The agent left the picked mode by itself: a pick of the same mode goes to it as well, and the window hears of it.
      const left = change.permissionMode !== undefined && run?.reportedMode !== undefined && run.reportedMode !== run.applied.permissionMode
      if (left) run.applied = { ...run.applied, permissionMode: run.reportedMode! }
      // Without a live process the settings go to the next one (begin() or the process being started).
      if (run?.handle) await pushSettings(run, run.handle, wanted)
      this.settingsValue = wanted
      if (left || !sameSettings(before, wanted)) this.emit({ type: 'settings', settings: this.settings })
      return this.settings
    })
    this.configuring = task.catch(() => undefined)
    return task
  }

  /**
   * Gives an unattended Session back to a person as it runs (worfy-autopilot-queue ticket 08): its launch turns
   * attended and its settings become `settings`, the Node's own picks — on the live process through its handle (the
   * permission setting through setPermissionPreset: Claude Code's setPermissionMode at once, Codex from its next
   * turn/start), and for every process started later. The process, its background tasks, a running turn and the
   * queue stay; the driver asks the person each permission request from then on (SessionStart.unattended). The run's
   * approval policy and environment are no longer given to a later process, and a person's next message starts one
   * (deliver, renewed). Rejects when the handle refuses a
   * change: the Session stays unattended and the caller decides. What the handle took before its refusal stays on the
   * live process (pushSettings goes model, then permission mode, then effort): a refused effort leaves it in the Node's
   * mode, still unattended, until the process is started again. Resolves at once for an attended Session.
   */
  becomeAttended(settings: SessionSettings): Promise<SessionSettings> {
    if (this.closing) return Promise.reject(new Error(`Session ${this.current} is closed`))
    if (!this.launch.unattended) return Promise.resolve(this.settings)
    const task = this.configuring.then(async () => {
      if (this.closing) throw new Error(`Session ${this.current} is closed`)
      const before = this.settingsValue
      const picked = withSelectableModel(settings)
      const wanted = this.sessions.settingsFor?.(picked) ?? picked
      const run = this.run
      // Without a live process the settings go to the next one (begin() or the process being started: catchUp).
      if (run?.handle) await pushSettings(run, run.handle, wanted)
      // The run's approval policy goes; the role, the kind and the account of the Session stay.
      this.launch = {
        unattended: false,
        ...(this.launch.orchestrator === undefined ? {} : { orchestrator: this.launch.orchestrator }),
        ...(this.launch.kind === undefined ? {} : { kind: this.launch.kind }),
        ...(this.launch.account === undefined ? {} : { account: this.launch.account }),
      }
      this.settingsValue = wanted
      if (!sameSettings(before, wanted)) this.emit({ type: 'settings', settings: this.settings })
      return this.settings
    })
    this.configuring = task.catch(() => undefined)
    return task
  }

  /** The model picker's rows: those of the live process, or else the model of the last `init`. */
  async models(): Promise<ModelOption[]> {
    const listed = await this.listedModels()
    if (listed.length > 0) return listed
    const model = this.initModel ?? this.settingsValue.model
    return model === null || !isSelectableModel(model) ? [] : [{ value: model, displayName: model, efforts: [] }]
  }

  /** The rows the live process lists; none without one, or while it lists none. */
  async listedModels(): Promise<ModelOption[]> {
    return (await this.run?.handle?.models()) ?? []
  }

  /**
   * What the Session's Vendor can do (worfy-multi-vendor ticket 25): its capabilities as its driver
   * gives them for the live process, the models of the running agent among them; without one, as such.
   */
  capabilities(): Promise<Capabilities> {
    return this.parts.capabilities(this.run?.handle ?? undefined)
  }

  /**
   * Every model id the live process can run, those its picker hides too (VendorDriver.runnableModels; worfy-polish
   * 218). None without a live process, or when the Vendor gives no such list.
   */
  runnableModels(): Promise<string[]> {
    const handle = this.run?.handle
    return handle === undefined || handle === null || this.parts.runnableModels === undefined ? Promise.resolve([]) : this.parts.runnableModels(handle)
  }

  /** The slash menu's rows, from the commands part of the Vendor's driver: those of the live process, or what the latest one said of them. */
  commands(): Promise<SlashCommand[]> {
    const handle = this.run?.handle ?? this.lastHandle
    return handle === null ? Promise.resolve([]) : this.parts.commands.list(handle)
  }

  /**
   * Asks the live process a side question (`/btw`, worfy-polish ticket 181), in a turn or between turns; nothing of
   * it becomes an event, a message or the Session's state. `refused`: nothing was asked, and why. `choice`: the input
   * field's Masking choices for it (worfy-polish ticket 309).
   */
  askAside(question: string, choice: MessageMasking = {}): { refused: string } | { reply: Promise<SideReply> } {
    this.assertOpen()
    if (question.trim() === '') return { refused: SIDE_QUESTION_EMPTY }
    const handle = this.run?.handle ?? null
    if (handle === null) return { refused: NOT_RUNNING }
    // Text for the agent as any message is: masked (worfy-prompt-privacy ticket 03), by the field's choice when it has one.
    const { text } = this.masked(question.trim(), [], choice)
    const reply = handle.askAside?.(this.openedAside(text, choice.reveal)) ?? null
    return reply === null ? { refused: NO_SIDE_QUESTIONS } : { reply }
  }

  /**
   * A masked side question with the values of Send as is opened, for the driver alone. The line for the model does not go
   * with it (level Off adds none): an answer beside the conversation would use up the line of its first masked message.
   */
  private openedAside(text: string, reveal: MessageMasking['reveal']): string {
    if (this.masker === null) return text
    const id = this.maskingId()
    return this.masker.forDriver(text, [], id, { override: { level: 'off', mode: 'mask' }, reveal, maskedIn: { masker: this.masker, id } }, (notice) => this.notice(notice))
  }

  /**
   * The rows of the MCP servers of the live process, asked now (agent.mcp); sent as an `mcp` event when
   * they changed. null: no data — no process runs, the driver reads no status, or the ask failed.
   * `pickUp`: the driver takes in servers added to the Vendor's config first (agent.mcp from the chip's
   * popover, worfy-mcp-live ticket 03).
   */
  async mcp(read: { pickUp?: boolean } = {}): Promise<McpServerRow[] | null> {
    const handle = this.run?.handle ?? null
    const status = this.parts.mcp?.status
    if (handle === null || status === undefined) return null
    // A plain read asked while servers are being taken in would answer before them and, being the latest
    // ask, hide the answer that has them: it reads after that one instead.
    if (read.pickUp !== true && this.pickingUp !== null) await this.pickingUp.catch(() => undefined)
    if (this.run?.handle !== handle) return this.mcpValue
    const ask = ++this.mcpAsks
    const events = this.mcpEvents
    let servers: McpServerRow[] | null = null
    const asking = status.call(this.parts.mcp, handle, { pickUp: read.pickUp === true })
    if (read.pickUp === true) {
      const picking = asking.finally(() => {
        if (this.pickingUp === picking) this.pickingUp = null
      })
      this.pickingUp = picking
    }
    try {
      servers = await asking
    } catch (error) {
      console.warn(`[agent] could not read the MCP servers of ${this.current}: ${messageOf(error)}`)
    }
    // An answer of a process that is gone since says nothing of the Session now; one asked before
    // another ask, or before the agent's last `mcp` event, is older than what the Session holds.
    if (this.run?.handle === handle && ask === this.mcpAsks && events === this.mcpEvents) this.takeMcp(servers)
    return this.mcpValue
  }

  /**
   * Does `action` on the MCP server `name` of the live process through the Vendor's driver, then asks
   * for the rows again (mcp()). Throws — nothing reaching the agent — when the Session is closed, no
   * process runs, or the driver does not do the action (McpActionRefused); the Vendor's own refusal is
   * answered as `error`, with the rows after it. An action that restarts the process is answered as `error`,
   * nothing changed, while background tasks of the Session live (restartWouldEndTasks, ticket 13).
   */
  async mcpAction(name: string, action: McpServerAction, deps: McpActionDeps = {}): Promise<McpActionAnswer> {
    this.assertOpen()
    if (action === 'turn-off' || action === 'turn-on' || action === 'restart') return this.restartFor(name, action)
    if (action === 'allow') {
      const write = deps.allow
      if (write === undefined) throw new McpActionRefused('allow')
      return this.allowNames([name], ([one]) => write(one ?? name), deps.settleMs ?? ALLOW_SETTLE_MS)
    }
    const part = this.parts.mcp
    if (part?.act === undefined) throw new McpActionRefused(action)
    // Sign in opens a page in the browser: only for a server whose row offers it (needs-auth, ticket 05).
    if (action === 'sign-in' && this.mcpValue?.find((each) => each.name === name)?.actions.includes('sign-in') !== true) throw new McpActionRefused(action)
    const handle = this.run?.handle ?? null
    if (handle === null) throw new Error("The Session's agent is not running")
    let error: string | null = null
    try {
      await part.act(handle, name, action)
    } catch (failure) {
      if (failure instanceof McpActionRefused) throw failure
      error = messageOf(failure)
    }
    return { servers: await this.mcp(), error }
  }

  /**
   * Allow all (worfy-mcp-live ticket 09): every server of `names` onto the Profile's list with one write
   * (`deps.allowAll`), then one Restart with the same conversation, as Allow does for one. Refused — nothing
   * written — when `names` is empty, a name repeats, a server's row does not offer Allow, or there is no
   * writer. A server the restarted process still lacks is named in the answer's error.
   */
  async mcpAllowAll(names: readonly string[], deps: McpActionDeps = {}): Promise<McpActionAnswer> {
    this.assertOpen()
    const write = deps.allowAll
    if (write === undefined || names.length === 0 || new Set(names).size !== names.length) throw new McpActionRefused('allow')
    return this.allowNames(names, write, deps.settleMs ?? ALLOW_SETTLE_MS)
  }

  /**
   * Allow (worfy-mcp-live ticket 05) and Allow all (ticket 09): `write` puts `names` on the Profile's list, then
   * the process restarts with the same conversation — once, whatever the number of names — and the rows are
   * asked until each server has a row of the new process out of `pending`, `settleMs` at most. Refused —
   * nothing written — when a server has no row offering Allow; a write that fails rejects with its reason
   * and the Session stays as it was. A server the restarted process still lacks (`not-allowed`, `not-started`,
   * no row) is answered with an error: the list is written, but the Session did not take the server. While
   * another action's Restart starts a process (Allow pressed on several servers), Allow waits for that start
   * and restarts again only when the new process lacks a server; with no process at all it answers the error.
   * An unattended or halted Session gets the write without a Restart: the list holds from its next start (the
   * next Wave).
   */
  private async allowNames(names: readonly string[], write: (names: readonly string[]) => Promise<void>, settleMs: number): Promise<McpActionAnswer> {
    const offers = (name: string): boolean => this.mcpValue?.find((each) => each.name === name)?.actions.includes('allow') === true
    if (!names.every(offers)) throw new McpActionRefused('allow')
    const restarts = !this.launch.unattended && !this.halted && this.parts.mcp?.restarts === true
    // Nothing written while live background tasks would keep the Restart from happening (ticket 13).
    if (restarts && this.liveTaskList.length > 0) return this.keptForTasks()
    await write(names)
    if (!restarts || this.halted) return { servers: await this.mcp(), error: null }
    const missing = (rows: McpServerRow[] | null): string[] =>
      names.filter((name) => {
        const now = rows?.find((each) => each.name === name)
        return now === undefined || NOT_IN_SESSION.has(now.status)
      })
    const answer = (rows: McpServerRow[] | null): McpActionAnswer => {
      const lacking = rows === null ? [] : missing(rows)
      return { servers: rows, error: lacking.length === 0 ? null : allowAllNotStarted(lacking) }
    }
    // Another action's Restart may be starting a process now, with a list read before this write: its start
    // is waited for, and the process restarted again unless it has the servers all the same.
    while (this.pendingStarts.size > 0) await Promise.allSettled([...this.pendingStarts])
    if ((this.run?.handle ?? null) === null) {
      const rows = await this.mcp()
      return { servers: rows, error: missing(rows).length === 0 ? null : allowAllNotStarted(missing(rows)) }
    }
    // Asked of the process itself: mcp() answers what the Session holds when another ask overtakes this one
    // (the other action's own read), and that may still be the rows of the process before (ticket 09).
    // A task started since the check above keeps the process: the list is written, the reason says why it did not
    // take, and the same Allow restarts once the tasks end (the list then needs no write).
    if (missing(await this.rowsNow()).length > 0 && !(await this.restartProcess())) return this.keptForTasks()
    const until = Date.now() + settleMs
    let servers = await this.mcp()
    const settled = (rows: McpServerRow[] | null): boolean => missing(rows).length === 0 && names.every((name) => rows?.find((each) => each.name === name)?.status !== 'pending')
    while (!settled(servers) && Date.now() < until && this.run !== null) {
      await new Promise((done) => setTimeout(done, ALLOW_POLL_MS))
      servers = await this.mcp()
    }
    return answer(servers)
  }

  /**
   * The rows of the live process as its driver answers them now, with the servers turned off for this Session;
   * nothing is sent or kept. null: no process, no status, or the ask failed. For a decision that must not take
   * the rows the Session holds for the process's own (allowNames).
   */
  private async rowsNow(): Promise<McpServerRow[] | null> {
    const handle = this.run?.handle ?? null
    const status = this.parts.mcp?.status
    if (handle === null || status === undefined) return null
    if (this.pickingUp !== null) await this.pickingUp.catch(() => undefined)
    try {
      return this.withOffRows(await status.call(this.parts.mcp, handle, { pickUp: false }))
    } catch {
      return null
    }
  }

  /**
   * Turn off, Turn on and Restart (worfy-mcp-live ticket 03): the Session's set of servers turned off
   * changes, then its process is restarted with the same conversation (restartProcess). Refused —
   * nothing changes — for a driver that does not `restart`, an unattended or halted Session, a server
   * whose row does not offer Turn off or that is one of worfy's own (isWorfyOwnServer, ticket 09: whatever a
   * driver offered), and one not turned off for Turn on. Answered with the reason — nothing changes either — while
   * background tasks of the Session live (ticket 13).
   */
  private async restartFor(name: string, action: 'turn-off' | 'turn-on' | 'restart'): Promise<McpActionAnswer> {
    if (this.parts.mcp?.restarts !== true || this.launch.unattended || this.halted) throw new McpActionRefused(action)
    if ((this.run?.handle ?? null) === null) throw new Error("The Session's agent is not running")
    const was = this.mcpOff.get(name)
    const row = this.mcpValue?.find((each) => each.name === name)
    if (action === 'turn-off' && (row === undefined || isWorfyOwnServer(row) || !row.actions.includes('turn-off'))) throw new McpActionRefused(action)
    if (action === 'turn-on' && was === undefined) throw new McpActionRefused(action)
    if (this.liveTaskList.length > 0) return this.keptForTasks()
    if (action === 'turn-off' && row !== undefined) this.mcpOff.set(name, { ...row, status: 'disabled', tools: null, error: null, actions: ['turn-on'] })
    if (action === 'turn-on') this.mcpOff.delete(name)
    if (await this.restartProcess()) return { servers: await this.mcp(), error: null }
    // A task started while the turn was ending kept the process: the server stays as it was.
    if (was === undefined) this.mcpOff.delete(name)
    else this.mcpOff.set(name, was)
    return this.keptForTasks()
  }

  /**
   * Restart of the hint line of a quiet turn (worfy-stuck-agents ticket 06): the Session's process restarted with
   * the same conversation (restartProcess), asked by a person. Throws — nothing changes — for a closed, unattended
   * or halted Session (an unattended one is the run's, as restartFor refuses it) and one whose agent is not running.
   * Answers the reason, nothing restarted and the turn running on, while more background tasks of the Session live
   * than `endTasks`, the number the person agreed to end (the words of keptForTasks, ADR-0029; worfy-polish ticket 561).
   */
  async restart(endTasks = 0): Promise<RestartAnswer> {
    this.assertOpen()
    if (this.launch.unattended) throw new Error('An unattended Session is not restarted by hand: its run decides')
    if (this.halted) throw new Error('This Session was stopped: a Restart would start a second process on its conversation')
    if (this.liveTaskList.length > endTasks) return { restarted: false, reason: restartWouldEndTasks(this.liveTaskList.length) }
    if (await this.restartProcess({ endTasks })) return { restarted: true, reason: null }
    // A task started while the turn was ending kept the process: the turn stays interrupted, as after an Interrupt.
    return { restarted: false, reason: restartWouldEndTasks(this.liveTaskList.length) }
  }

  /**
   * The answer of an action whose Restart live background tasks keep from happening (ADR-0029, worfy-mcp-live
   * ticket 13): the rows as they are and the reason. Nothing restarted, so the same action works once they end.
   */
  private async keptForTasks(): Promise<McpActionAnswer> {
    const count = this.liveTaskList.length
    return { servers: await this.mcp(), error: restartWouldEndTasks(count) }
  }

  /**
   * Restart with the same conversation (worfy-mcp-live ticket 03): a running turn is interrupted as
   * Interrupt does — the queue held, open requests refused — and waited for, HALT_TURN_MS at most; the
   * process is closed, and a new one resumes the same Vendor session once the old one has exited
   * (begin(), ADR-0064). The Session is `starting` meanwhile and keeps what is sent to it. Settles once
   * the new process has started, or failed to (the Session is then in `error`). false, the process kept: live
   * background tasks of the Session (ADR-0029, worfy-mcp-live ticket 13), also one the interrupted turn started
   * before it ended; the turn stays interrupted and what was in the queue held, as after an Interrupt, and what was sent
   * since goes on in that process. `endTasks`: that
   * many live tasks do not keep it, a person said they may end. `atOnce` (stopWork): no turn is waited for, and live
   * background tasks end with the process. `tell`: worfy tells the end of that work, as no agent did.
   */
  private async restartProcess({ atOnce = false, endTasks = 0, tell = false } = {}): Promise<boolean> {
    const run = this.run
    const handle = run?.handle ?? null
    if (run === null || handle === null) throw new Error("The Session's agent is not running")
    if (!atOnce && this.liveTaskList.length > endTasks) return false
    if (!atOnce && inTurn(this.stateValue)) {
      this.queue.pause()
      this.permissions.cancelAll()
      this.stopping += 1
      try {
        await this.interruptTurn(handle, HALT_TURN_MS)
      } finally {
        this.stopping -= 1
      }
    }
    // Closed (close() clears the run), halted or restarted by another Restart while the turn was
    // ending: a new process here would be a second one on the same conversation (ADR-0064).
    if (this.halted || this.run !== run) return true
    if (!atOnce && this.liveTaskList.length > endTasks) {
      if (this.stateValue === 'idle') this.next()
      return false
    }
    // An interrupt without an answer: the turn ends with its process, and no result of the agent tells of it.
    const cut = inTurn(this.stateValue)
    if (cut) this.turnEnds(TURN_INTERRUPTED)
    // Before resetTasks(): a run that hears first that no task lives would take its work for done.
    if (tell) this.tellInterrupted(cut ? 'The turn was interrupted, and the agent did not answer: worfy ended it.' : 'The background tasks were ended.', !cut)
    this.returnUnbegun(run)
    // The old process is closed first: begin() then only waits for its exit, never kills it at the limit.
    this.run = null
    this.closeHandle(handle)
    this.permissions.cancelAll()
    // Closing ends the process, and its background tasks with it.
    this.resetTasks()
    this.setState('starting')
    await this.begin()
    return true
  }

  close(): void {
    if (this.closing) return
    this.closing = true
    this.permissions.cancelAll()
    const run = this.run
    this.run = null
    try {
      // A process still being started is closed once its driver answers (consume()).
      run?.handle?.close()
    } catch (error) {
      console.warn(`[agent] closing ${this.current} failed`, error)
    }
    // Closing ends the process, and its background tasks with it.
    this.resetTasks()
    this.setState('closed')
  }

  private assertOpen(): void {
    if (this.closing) throw new Error(`Session ${this.current} is closed`)
  }

  /** Gives the agent one user message, masked, and starts its turn. */
  private deliver(message: MaskedOutgoing, after: ReadonlySet<string> = new Set()): void {
    const { text, attachments } = message
    this.sentAfter = after
    if (this.stateValue === 'error' || this.run === null || this.renewed(this.run, message)) void this.begin()
    const marks = promptMarks(message)
    if (marks.own !== true) this.interruptValue = null
    // The row shows the text as typed and the attachments by name (worfy-ui ticket 28); placeholders stay.
    this.emit({ type: 'prompt', text: text.trim() === '' ? '' : text, attachments: shownAttachments(attachments), ...marks, ...waveMark(message) })
    const run = this.run
    if (run?.handle) this.give(run, run.handle, message)
    else run?.waiting.push(message)
    this.turnBegins()
  }

  /**
   * Whether the process of `run` has the variables of a run a person took over since (becomeAttended), and `message` is a
   * person's: written by them, or let go by them with "Send queued".
   */
  private outlivesItsRun(run: Run, message: Pick<MaskedOutgoing, 'own' | 'asked'>): boolean {
    return run.unattended && !this.launch.unattended && (message.own !== true || message.asked === true)
  }

  /** Whether the old process has to stay for what works in it: closing it would end that (ADR-0029). */
  private workLives(): boolean {
    return this.liveTaskList.length > 0 || this.permissions.pending > 0
  }

  /** Whether a turn may start with the end of a background task: not with every Vendor (SessionHandle.noReportTurn). */
  get reportTurn(): boolean {
    return this.run?.handle?.noReportTurn !== true
  }

  /**
   * Whether `message`, which would replace the process of a run (renewed), waits in the queue for the reports of the
   * background tasks that ended: Claude Code keeps them in a queue of its own and starts a turn with each, which would go
   * with the process. The end of the last of these turns sends the message (onEvent), or the end of REPORT_WAIT_MS when no
   * turn begins, as for a task whose output the agent read in the turn it ended in. The chat says so once per wait.
   */
  private awaitsReport(message: Pick<MaskedOutgoing, 'own' | 'asked'>): boolean {
    const run = this.run
    const report = run?.report ?? null
    if (run === null || report === null || run.handle === null || !this.outlivesItsRun(run, message) || this.workLives()) return false
    const left = Math.min(REPORT_WAIT_MS, report.since + REPORT_WAIT_MS - Date.now())
    if (left <= 0) {
      this.dropReport(run)
      return false
    }
    if (!report.told) this.notice(this.queue.paused ? REPORT_COMING_PAST_HELD : REPORT_COMING)
    report.told = true
    if (report.timer === null) {
      report.timer = setTimeout(() => {
        report.timer = null
        if (this.run === run && this.stateValue === 'idle') this.next()
      }, left)
      // The wait never keeps the app (or a test) running.
      report.timer.unref?.()
    }
    return true
  }

  private dropReport(run: Run): void {
    if (run.report?.timer) clearTimeout(run.report.timer)
    run.report = null
  }

  /**
   * Before `message` goes to the process of `run`, between turns: a process of a run that a person took over is closed
   * for it, and the caller starts the next one, which resumes the same conversation once this one has exited (begin()).
   * Not while background tasks live or a Subagent's request is open (workLives): the
   * message goes there, and the chat says so once. Nor while the process is still being started: consume() replaces it.
   */
  private renewed(run: Run, message: MaskedOutgoing): boolean {
    if (run.handle === null || !this.outlivesItsRun(run, message)) return false
    if (this.workLives()) {
      if (!run.limitsTold) this.notice(limitsStay(this.vendor, this.liveTaskList.length > 0))
      run.limitsTold = true
      return false
    }
    this.run = null
    this.dropReport(run)
    this.closeHandle(run.handle)
    this.resetTasks()
    return true
  }

  private closeHandle(handle: SessionHandle): void {
    try {
      handle.close()
    } catch (error) {
      console.warn(`[agent] closing ${this.current} failed`, error)
    }
  }

  /** Gives `message` to the process of `run`; it stays in Run.given until its turn begins. */
  private give(run: Run, handle: SessionHandle, message: MaskedOutgoing): void {
    run.given.push(message)
    void handle.send(this.forDriver(message))
  }

  /**
   * The process of `run` is gone or about to be: a person's message whose turn never began goes back to the queue, held —
   * the process may have taken it, so worfy does not send it again. One of worfy's own is only told of, as each prompt
   * of an Autopilot run is (src/main/autopilot/run.ts): the run's own rules send its Wave again.
   */
  private returnUnbegun(run: Run): void {
    this.masker?.turnNeverBegan()
    const unbegun = [...run.given.splice(0), ...run.waiting.splice(0)]
    const persons = unbegun.filter((message) => message.own !== true)
    this.takeBack(persons, true)
    if (persons.length < unbegun.length) this.notice('worfy: the agent stopped before it began a turn on the last message; it was not sent again')
  }

  /**
   * Puts messages shown as sent back into the queue, behind the entries of `after` and before the rest; `held`: nothing of
   * the queue goes until "Send queued".
   */
  private takeBack(messages: readonly MaskedOutgoing[], held: boolean, after?: ReadonlySet<string>): void {
    this.queue.adopt({ items: messages.map((message) => ({ id: randomUUID(), ...message })), paused: held }, after)
    if (held && messages.length > 0) this.queue.pause()
  }

  /** Puts what waits for a process still being started back into the queue, held, in the order it was sent (worfy-polish ticket 443). */
  private takeBackWaiting(): void {
    this.takeBack(this.run?.waiting.splice(0) ?? [], true, this.sentAfter)
  }

  /**
   * A masked message as the driver gives it to the agent, and nothing else gets it: the values of Send as is opened,
   * and the line for the model about placeholders with the first masked message (worfy-prompt-privacy ticket 06).
   */
  private forDriver({ text, attachments, masking }: MaskedOutgoing): SessionMessage {
    if (this.masker === null) return { text, attachments }
    return { text: this.masker.forDriver(text, attachments, this.maskingId(), masking, (notice) => this.notice(notice)), attachments }
  }

  /**
   * What an unattended Session's driver gets of the run's approval policy (worfy-auto-approve ticket
   * 04): the mode, read at each request; the decision, judged with this Session's id and where the
   * agent's shell stands — a decision that fails is a deny, never an allow; each decision of Shadow
   * and On as an `auto_approval` event; and the environment the agent's process starts with. Nothing
   * for an attended Session or a launch without a policy.
   */
  private approvalStart(): Pick<SessionStart, 'approval' | 'environment'> {
    const approval = this.launch.approval
    if (!this.launch.unattended || approval === undefined) return {}
    let environment: Readonly<Record<string, string>> = {}
    try {
      environment = approval.environment()
    } catch (error) {
      console.warn(`[agent] unattended Session ${this.current}: no environment of the run`, error)
    }
    // The process is judged in the environment it starts with, whatever run or mode comes later.
    const started = environment
    const judgePush = approval.judgePush
    return {
      approval: {
        mode: () => approval.mode(),
        judge: async (request, where) => {
          try {
            return await approval.judge(request, { ...where, sessionId: this.current, started })
          } catch (error) {
            console.warn(`[agent] unattended Session ${this.current}: the approval policy failed, the request is refused`, error)
            return { outcome: 'deny', rule: 'policy-failed', hint: null, targets: [] }
          }
        },
        decided: (decision) => this.emit({ type: 'auto_approval', ...decision }),
        parks: () => approval.parks?.() ?? true,
        // A scheduled run's (worfy-schedules ticket 06): judged with this Session's id and the environment it started with.
        // One that fails puts the push to the owner: a question, never an allowance.
        ...(judgePush === undefined
          ? {}
          : {
              judgePush: async (request, where) => {
                try {
                  return await judgePush.call(approval, request, { ...where, sessionId: this.current, started })
                } catch (error) {
                  console.warn(`[agent] scheduled run Session ${this.current}: judgePush failed, the owner is asked`, error)
                  return { answer: 'ask', decision: { outcome: 'deny', rule: 'policy-failed', hint: null, targets: [] } }
                }
              },
            }),
      },
      // In Off, none: the process starts in the shell's environment as before.
      ...(Object.keys(environment).length === 0 ? {} : { environment }),
    }
  }

  /**
   * The approval policy and the environment a process of this Session starts with: approvalStart's, and for the
   * Orchestrator's Session STATUS_BY_APP_VARIABLE beside the run's variables. The policy judges in the run's own
   * environment (approvalStart); the variable only tells the Harness who builds the status block.
   */
  private startEnvironment(): Pick<SessionStart, 'approval' | 'environment'> {
    const start = this.approvalStart()
    if (this.launch.orchestrator !== true) return start
    return { ...start, environment: { ...start.environment, [STATUS_BY_APP_VARIABLE]: '1' } }
  }

  /**
   * worfy quits (src/main/quit-grace.ts): from now on a message sent waits in the queue, and the end of a turn
   * sends nothing from it. Unlike halt() the queue is not held and the turn runs on: a start after the quit
   * finds the queue as it was (live-sessions.ts). A person's message that waits for a process still being started goes
   * back to the front of the queue: no process has it, and none gets it after the record of live Sessions was written.
   * One of worfy's own waits on: the record says its turn was cut off.
   */
  hold(): void {
    this.holding = true
    const waiting = this.run?.waiting.splice(0) ?? []
    const own = waiting.filter((message) => message.own === true)
    this.run?.waiting.push(...own)
    if (own.length === waiting.length) return
    this.takeBack(waiting.filter((message) => message.own !== true), false)
    // No turn runs: the process is still being started.
    if (own.length === 0) this.setState('starting')
  }

  /** Sends the next queued message, unless the queue is held or empty, or the Session is halted, being stopped or restarted, held (hold()), or changing hands (startHandOver()). */
  private next(): void {
    if (this.halted || this.stopping > 0 || this.holding || this.handing !== null) return
    // Masked when it was queued, but the settings it was masked by cannot be read now: the queue waits, and the chat says why.
    const first = this.queue.first
    const refusal = first === undefined ? null : (this.masker?.unreadable(first.masking?.override) ?? null)
    if (refusal !== null) {
      this.queue.pause()
      this.notice(`worfy: ${refusal}. The queue is held`)
      return
    }
    // Its end, or the turn's, comes back here.
    if (first !== undefined && this.awaitsReport(first)) return
    const item = this.queue.take()
    if (item !== undefined) this.deliver(item, this.queue.heldIds())
  }

  /** Starts the agent's next process; settles once it has started, or failed to. */
  private begin(): Promise<void> {
    // A new process starts with an empty set of background tasks: a new Session has none yet, and
    // fail() emptied it when the process before this one died. The new process reports its own
    // only when they change.
    const settings = this.settings
    const run: Run = { handle: null, waiting: [], given: [], stderr: [], applied: settings, hadTasks: false, unattended: this.launch.unattended, limitsTold: false, report: null }
    this.run = run
    this.interrupted = false
    const resume = this.sdkSessionId ?? undefined
    const launch = (): SessionLaunch => this.launch
    const opts: SessionStart = {
      cwd: this.cwd,
      settings,
      // Read by the driver at each permission request: becomeAttended turns it false in the running process.
      get unattended() {
        return launch().unattended
      },
      orchestrator: this.launch.orchestrator === true,
      ...(this.launch.kind === undefined ? {} : { kind: this.launch.kind }),
      ...(this.launch.epic === undefined ? {} : { epic: this.launch.epic }),
      ...(this.launch.privateSkills === undefined ? {} : { privateSkills: this.launch.privateSkills }),
      ...(this.launch.startReview === undefined ? {} : { startReview: this.launch.startReview }),
      ...(this.guardLog === null ? {} : { guardLog: this.guardLog }),
      // The account of the Session's record (worfy-accounts ticket 06): every process of the Session, a Restart's too.
      ...(this.launch.account === undefined ? {} : { account: this.launch.account }),
      permissions: this.permissions,
      refused: (subject, message, details) => this.refuseDialog('permission_request', subject, message, details),
      ...this.startEnvironment(),
      stderr: (data) => {
        run.stderr.push(data)
        if (run.stderr.length > STDERR_KEEP) run.stderr.shift()
      },
      spawned: (child) => this.watch(child),
      previous: this.lastHandle ?? undefined,
      // Turned off for this Session (worfy-mcp-live ticket 03): every process starts without them.
      ...(this.mcpOff.size === 0 ? {} : { mcpOff: [...this.mcpOff.keys()] }),
      // Read at each prompt, so a Habit turned on or off reaches the next message (worfy-habits ticket 03), and masked
      // as a message of the Session is: every text worfy gives the agent is masked (worfy-prompt-privacy). With Masking
      // settings that cannot be read it throws, and the prompt goes without them.
      ...(this.habitsOf === null ? {} : { habits: () => (this.habitsOf?.(this.cwd) ?? []).map((line) => this.masked(line, []).text) }),
    }
    // Object.assign, not a spread: a spread would copy `unattended` once instead of keeping its getter.
    const startNow = (): Promise<SessionHandle> =>
      resume === undefined ? this.sessions.start(Object.assign(opts, { sessionId: this.newSessionId() })) : this.sessions.resume(resume, opts)
    // A process this Session closed may still run: fail() closed it, and Claude Code exits up to 7 s
    // after the SDK's close(). The next one starts once it has exited, or was killed at the limit
    // exited() keeps, never beside it: two processes would write one transcript (ADR-0064).
    const starting =
      this.alive.size === 0
        ? startNow()
        : this.endProcesses(EXIT_WAIT_MS, `${EXIT_WAIT_MS} ms after its next process was asked for`).then(() => {
            // close() clears the run: a Session closed meanwhile starts nothing.
            if (this.run !== run) throw new Error(`Session ${this.current} closed before its agent started`)
            return startNow()
          })
    void this.consume(run, starting)
    return starting.then(
      () => undefined,
      () => undefined,
    )
  }

  /** Whether exited() of this closed Session would still wait: a process of it lives, or is still being started. */
  get leaving(): boolean {
    return this.alive.size > 0 || this.pendingStarts.size > 0
  }

  /** The pids of the Session's processes that live (exited()). */
  pids(): number[] {
    return [...this.alive].flatMap((child) => (child.pid === undefined ? [] : [child.pid]))
  }

  /** Keeps a started process until it exits, for exited(). */
  private watch(child: AgentProcess): void {
    if (child.pid === undefined || hasExited(child)) return
    this.alive.add(child)
    void exitOf(child).then(() => this.alive.delete(child))
  }

  /**
   * The id a process with no Vendor session to resume is asked for: the Session's own id for its
   * first process. A process started after one that died before its first turn gets a new id, and
   * the Session is renamed to it: the Vendor may have kept the first one.
   */
  private newSessionId(): string {
    if (this.processes > 0) {
      const from = this.current
      this.current = randomUUID()
      // Before anyone hears of the new id: a read for a Linked machine would begin another table under it (worfy-polish ticket 482).
      this.masker?.rekey(this.current)
      this.onRenamed(from, this.current)
      // No Vendor session to resume: no conversation has begun.
      this.emit({ type: 'renamed', from, newConversation: false })
    }
    this.processes += 1
    return this.current
  }

  /** Settings changed while the process was being started: the process gets them now. */
  private catchUp(run: Run, handle: SessionHandle): void {
    this.configuring = this.configuring.then(async () => {
      if (this.run !== run || sameSettings(run.applied, this.settingsValue)) return
      try {
        await pushSettings(run, handle, this.settingsValue)
      } catch (error) {
        console.warn(`[agent] could not apply the settings of ${this.current}`, error)
      }
    })
  }

  private async consume(run: Run, starting: Promise<SessionHandle>): Promise<void> {
    const isCurrent = () => this.run === run && !this.closing
    try {
      this.pendingStarts.add(starting)
      const forget = (): boolean => this.pendingStarts.delete(starting)
      // Beside the await, not chained into it: the handle is taken as soon as before (an Interrupt
      // right after the send finds it).
      starting.then(forget, forget)
      const handle = await starting
      if (!isCurrent()) {
        handle.close()
        return
      }
      // Given back to a person while it was being started: what they wrote meanwhile goes to a process of theirs.
      if (run.waiting.some((message) => this.outlivesItsRun(run, message))) {
        this.closeHandle(handle)
        void this.begin()
        this.run?.waiting.push(...run.waiting.splice(0))
        return
      }
      run.handle = handle
      this.lastHandle = handle
      for (let message = run.waiting.shift(); message !== undefined; message = run.waiting.shift()) this.give(run, handle, message)
      this.catchUp(run, handle)
      for await (const event of handle.events) {
        if (!isCurrent()) return
        this.onEvent(event)
      }
      if (isCurrent()) this.fail(run, 'The agent exited')
    } catch (error) {
      if (isCurrent()) this.fail(run, messageOf(error))
    }
  }

  private fail(run: Run, reason: string): void {
    const details = run.stderr.join('').trim()
    const error = details ? `${reason}\n${details}` : reason
    this.run = null
    // The process may still be alive: a subscriber threw on one of its events. It is closed before
    // anything here can throw, or the next message would resume its Vendor session in a second
    // live process beside it (ADR-0064). Closing a handle whose process is gone does nothing.
    try {
      run.handle?.close()
    } catch (closeError) {
      console.warn(`[agent] closing ${this.current} failed`, closeError)
    }
    this.interrupted = false
    // The process is gone, and its background tasks with it.
    this.resetTasks()
    this.returnUnbegun(run)
    // What waits in the queue goes when the user asks ("Send queued"), not into a new process by itself.
    this.holdQueue()
    this.turnEnds(error)
    this.setState('error', error)
    // The agent is gone: nobody waits for these answers any more.
    this.permissions.cancelAll()
  }

  /** A turn runs: `needs_permission` at once while a background Subagent's request still waits. */
  private turnBegins(): void {
    this.openBefore = new Set(this.permissions.openRequests().map((request) => request.requestId))
    this.setState('busy')
    this.permissionsChanged(this.permissions.pending)
  }

  /**
   * Whether a Subagent in the background may still ask or read an answer: a live task that is no shell. An agent that
   * never listed its tasks (Codex; Claude Code before the first) leaves it open: a card too many, not lost work.
   */
  private subagentsMayLive(): boolean {
    return this.taskFold.level === null || this.liveTaskList.some((task) => task.taskType !== 'local_bash')
  }

  /**
   * Takes in an event about the tasks; the requests of a Subagent it ends are cancelled, as is every Subagent's once
   * none is left and no turn runs (a Subagent inside another one is no task of the list by its own id).
   */
  private takeTasks(event: AgentEvent): void {
    const over = new Set(this.liveTaskList.map((task) => task.taskId))
    this.trackTasks(foldTaskEvent(this.taskFold, event))
    if (event.type === 'subagent' && event.phase === 'finished') over.add(event.taskId)
    // One still listed was resumed under its id: its request is a new one.
    for (const { taskId } of this.liveTaskList) over.delete(taskId)
    const none = !inTurn(this.stateValue) && !this.subagentsMayLive()
    this.permissions.cancelOf((agent) => agent !== null && (none || over.has(agent)))
  }

  /**
   * Whether the main thread goes on while the Subagent `agent` waits for a person (worfy-polish ticket 413): one of the
   * live background tasks, or of a Vendor whose Subagents all work beside it, unless the main thread waits for them now.
   */
  private worksBeside(agent: string): boolean {
    const waits = this.run?.handle?.waitsForSubagents?.()
    return waits === undefined ? this.liveTaskList.some((task) => task.taskId === agent) : !waits && agent !== UNKNOWN_AGENT
  }

  /**
   * Whether the running turn itself waits for the answer to an open request: the main thread's, or one of a Subagent
   * it waits for. A request worfy cannot place counts as such in the turn it was asked in.
   */
  private turnWaits(): boolean {
    const forSubagents = this.run?.handle?.waitsForSubagents?.() === true
    return this.permissions.some((agent, requestId) => agent === null || forSubagents || !(this.openBefore.has(requestId) || this.worksBeside(agent)))
  }

  /** The Session's state as the watch for quiet reads it: `busy` while a person is asked and the turn goes on without the answer. */
  private watchedState(): SessionState {
    return this.stateValue === 'needs_permission' && !this.turnWaits() ? 'busy' : this.stateValue
  }

  /**
   * Whether the main thread works now, so closing the Session would cut a turn off (closeRefusal, resume.ts): `busy`, and
   * `needs_permission` of a request it does not wait for — a Subagent's in the background (worfy-polish ticket 539).
   */
  get turnWorks(): boolean {
    return this.watchedState() === 'busy'
  }

  /** `needs_permission` while a request is open during a turn, `busy` again once none is. */
  private permissionsChanged(pending: number): void {
    if (this.closing) return
    if (pending > 0 && this.stateValue === 'busy') this.setState('needs_permission')
    else if (pending === 0 && this.stateValue === 'needs_permission') this.setState('busy')
    // The state may stand while the turn no longer waits, or begins to: its own request, beside one of the background.
    this.turnWatch()
  }

  /** One event of the agent: a sign of life; the Session's state follows it, and its subscribers get it. */
  private onEvent(event: AgentEvent): void {
    this.signOfLife(event)
    // The turn of what was given has begun, or the agent answered without one: it does not come back to the queue.
    if ((event.type === 'init' || event.type === 'result') && this.run !== null) {
      // A turn no message of worfy began: the one of a report. The report of a task that ended in a turn comes after it.
      if (event.type === 'init' && this.run.given.length === 0 && this.run.report !== null && --this.run.report.due === 0) this.dropReport(this.run)
      if (event.type === 'result' && this.run.report !== null) this.run.report.since = Date.now()
      this.run.given = []
    }
    if ((event.type === 'init' || event.type === 'status') && event.permissionMode && this.run !== null) this.run.reportedMode = event.permissionMode
    if (event.type === 'init') this.masker?.turnBegan(this.maskingId(), this.sdkSessionId !== null && this.sdkSessionId !== event.sdkSessionId)
    // Without an `init` before it the agent refused the message (Codex, turn/start), and its model never saw it.
    if (event.type === 'result') this.masker?.turnNeverBegan()
    switch (event.type) {
      case 'alive':
        // Taken in by signOfLife; shown nowhere.
        return
      case 'tool_result':
        // A background task's output file, named by the tool result that started it, is a sign of life of its own.
        rememberTaskOutputs(this.taskOutputFiles, event.content)
        this.emit(event)
        return
      case 'account':
        this.emit(event)
        // The agent answered its start check: the Session takes messages.
        if (this.stateValue === 'starting') {
          this.setState('idle')
          this.next()
        }
        return
      case 'context':
        // Sent only when it differs from the last one.
        if (sameContextUsage(event.usage, this.contextValue)) return
        this.contextValue = event.usage
        this.emit(event)
        return
      case 'mcp':
        this.mcpEvents += 1
        this.takeMcp(event.servers)
        return
      case 'init': {
        /** The conversation the Session had, also one it was to resume and had only a temporary id for. */
        const conversation = this.sdkSessionId
        this.sdkSessionId = event.sdkSessionId
        this.masker?.rekey(event.sdkSessionId)
        this.initModel = event.model
        this.chosenAtInit = this.settingsValue.model
        if (event.sdkSessionId !== this.current) {
          const from = this.current
          this.current = event.sdkSessionId
          this.onRenamed(from, this.current)
          const began = conversation !== null && conversation !== event.sdkSessionId
          this.emit({ type: 'renamed', from, newConversation: began, ...(began && conversation !== from ? { after: conversation } : {}) })
        }
        // /clear: what the conversation before it asked waits no longer.
        if (conversation !== null && conversation !== event.sdkSessionId) this.permissions.cancelAll()
        this.emit(event)
        // A turn the user queued while the previous one ran starts with its own init.
        if (this.stateValue === 'idle' || this.stateValue === 'starting') this.turnBegins()
        return
      }
      case 'result': {
        // A failed turn after agent.interrupt counts as interrupted even when the Vendor gives no
        // abort reason; a turn that finished normally despite the request does not.
        const interrupted = event.interrupted || (this.interrupted && event.isError)
        this.turnEnds(interrupted ? TURN_INTERRUPTED : event.isError ? (event.error ?? 'The turn ended with an error') : null)
        this.emit({ ...event, interrupted })
        this.interrupted = false
        // A turn that ended leaves no request of its own to answer; a Subagent in the background still waits for its answer.
        this.permissions.cancelOf((agent) => agent === null || !this.subagentsMayLive())
        this.setState('idle')
        this.next()
        return
      }
      default:
        this.emit(event)
        if (isTaskEvent(event)) this.takeTasks(event)
    }
  }

  /** Keeps the rows of the MCP servers, those turned off for this Session added; tells the subscribers when they changed. */
  private takeMcp(servers: McpServerRow[] | null): void {
    const shown = this.withOffRows(servers)
    if (sameMcpRows(shown, this.mcpValue)) return
    this.mcpValue = shown
    this.emit({ type: 'mcp', servers: shown })
  }

  /** `servers` and, after them, the row of each server turned off for this Session that the agent does not list. */
  private withOffRows(servers: McpServerRow[] | null): McpServerRow[] | null {
    if (servers === null || this.mcpOff.size === 0) return servers
    const listed = new Set(servers.map((server) => server.name))
    return [...servers, ...[...this.mcpOff.values()].filter((row) => !listed.has(row.name))]
  }

  /** Takes a new fold of the tasks; tells the subscribers when the live set changed. */
  private trackTasks(fold: TaskFold): void {
    this.taskFold = fold
    const live = liveTasks(fold)
    if (sameTasks(live, this.liveTaskList)) return
    const ended = this.liveTaskList.filter((task) => !live.some((other) => other.taskId === task.taskId)).length
    this.liveTaskList = live
    if (ended > 0 && this.run !== null && this.reportTurn) {
      const report = (this.run.report ??= { due: 0, since: 0, timer: null, told: false })
      report.due += ended
      report.since = Date.now()
    }
    if (live.length > 0 && this.run !== null) this.run.hadTasks = true
    this.emit({ type: 'background_tasks', tasks: live.map((task) => ({ ...task })) })
  }

  private resetTasks(): void {
    this.trackTasks(emptyTaskFold())
    this.taskOutputFiles.clear()
  }

  private setState(state: SessionState, error: string | null = null): void {
    if (this.stateValue === state && error === null) return
    this.stateValue = state
    if (!inTurn(state)) for (const done of this.turnEndWaiters.splice(0)) done()
    this.emit({ type: 'state', state, error })
    this.turnWatch()
    // Still quiet: a window took the state for the end of the quiet.
    if (this.quietSinceValue !== null) this.emit({ type: 'quiet', quietSince: this.quietSinceValue })
  }

  /**
   * The watch for a quiet turn follows the state (watchedState): a turn that starts, or goes on after a person answered,
   * counts its quiet from now, and is looked at once a minute; a turn that ends forgets its hooks and its quiet.
   * A turn that starts forgets the hooks too: one that started outside a turn and never ended (between turns no
   * state change clears them) would hold off every quiet mark of the turns after it.
   */
  private turnWatch(): void {
    const was = this.watched
    const state = this.watchedState()
    if (state === was) return
    this.watched = state
    if (state === 'busy') this.countFromNow()
    if (state === 'busy' && !inTurn(was)) this.openHooks.clear()
    if (state !== 'busy') this.unquiet()
    if (inTurn(state)) {
      if (this.looking === null) {
        this.looking = setInterval(() => void this.look(), this.quietWatch.lookMs)
        // The look never keeps the app (or a test) running.
        this.looking.unref?.()
      }
      return
    }
    this.openHooks.clear()
    if (this.looking !== null) clearInterval(this.looking)
    this.looking = null
  }

  /** An event of the agent: the turn is not quiet; a hook run that starts or ends is counted. */
  private signOfLife(event: AgentEvent): void {
    this.countFromNow()
    this.signs += 1
    if (event.type === 'alive' && event.hook !== null) {
      if (event.hook.phase === 'running') this.openHooks.add(event.hook.id)
      else this.openHooks.delete(event.hook.id)
    }
    this.unquiet()
  }

  /** The quiet of the turn counts from now: what the computer slept before is out of it. */
  private countFromNow(): void {
    this.lastSignAt = this.awakeAt = this.quietWatch.now()
    this.sleeps = []
  }

  /** How long the computer slept since the last look, at `now` (sleptBetween). */
  private sleptSince(now: number): number {
    return sleptBetween(this.awakeAt, now, this.quietWatch.sleepMs)
  }

  /** Takes the sleep since the last look out of the quiet; a turn marked quiet says the time moved on by it. */
  private takeSleep(): void {
    const now = this.quietWatch.now()
    const slept = this.sleptSince(now)
    this.awakeAt = now
    if (slept === 0) return
    this.sleeps.push({ from: now - slept, to: now })
    if (this.quietSinceValue === null) return
    this.quietSinceValue += slept
    this.emit({ type: 'quiet', quietSince: this.quietSinceValue })
  }

  /** What the rule judges the turn by; without `outside`, by the agent's events alone. */
  private quietFacts(outside: OutsideSigns = NO_OUTSIDE_SIGNS): QuietFacts {
    return { state: this.watched, lastSignAt: this.lastSignAt, openHooks: this.openHooks.size, sleeps: this.sleeps, ...outside }
  }

  /** The turn is no longer quiet: sends `quiet` null when it was. */
  private unquiet(): void {
    if (this.quietSinceValue === null) return
    this.quietSinceValue = null
    this.emit({ type: 'quiet', quietSince: null })
  }

  /**
   * Whether the running turn went quiet (quietFor, src/shared/agent/quiet.ts): first by the agent's events
   * alone, and only when they say so by the files outside them too. Sends `quiet` when the mark is reached,
   * and `quiet` null when a file shows the turn at work again.
   */
  private async look(): Promise<void> {
    // The turn may begin to wait for a Subagent, or end that, with no request opened or answered.
    this.turnWatch()
    this.takeSleep()
    if (this.lookBusy || this.watched !== 'busy') return
    if (quietSince(this.quietWatch.now(), this.quietFacts(), this.quietWatch.markMs) === null) return
    const signs = this.signs
    const live = new Set(this.liveTaskList.map((task) => task.taskId))
    const taskOutputs = new Map([...this.taskOutputFiles].filter(([taskId]) => live.has(taskId)))
    this.lookBusy = true
    try {
      const outside = await this.quietWatch.outside({ cwd: this.cwd, taskOutputs })
      // A sign of life or another state meanwhile has decided already.
      if (this.signs !== signs || this.watched !== 'busy' || this.closing) return
      // The computer may have slept while the files were read.
      this.takeSleep()
      const since = quietSince(this.quietWatch.now(), this.quietFacts(outside), this.quietWatch.markMs)
      if (since === null) {
        this.unquiet()
        return
      }
      if (since === this.quietSinceValue) return
      this.quietSinceValue = since
      this.emit({ type: 'quiet', quietSince: since })
    } catch (error) {
      console.warn(`[agent] could not tell whether ${this.current} went quiet`, error)
    } finally {
      this.lookBusy = false
    }
  }

  private emit(event: AgentEvent): void {
    this.sink(this.current, event)
  }
}
