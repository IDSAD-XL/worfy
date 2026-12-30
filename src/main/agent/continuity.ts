// The continuation of the Sessions a restart of worfy cut off (worfy-continuity ticket 05; the spec's section on
// continuing a Session). After the Projects are opened (app-orchestrators.ts) it takes what the run before left in
// `live-sessions.json` of every Project (the record of ticket 03, src/shared/agent/live-sessions.ts) — of all of them before
// the first Session goes on, from the watcher that writes the file (LiveSessions.before, worfy-polish ticket 332), as this
// run writes there too — and, for each Session that was in a turn or had a queue:
//
// 1. A Session a Run owns (`runId`) is left alone: the Run continues it (ticket 06), as Auto-continue stays silent
//    while a Run owns a Session (orchestrator-continue.ts). The queue in its record is not the Run's (live-sessions.ts):
//    it waits for the end of the Run, and goes back held (runQueuesApart, worfy-polish ticket 298). A scheduled run's Session has no record here at all
//    (live-sessions.ts): its run continues it, unattended, after steps 2–4 of this list (runRestartChecks,
//    worfy-schedules ticket 16).
// 2. The unknown side effects (ticket 16, unknownSideEffects) come first: a call of the cut-off turn, or of an
//    Interrupted Subagent of the Session, that may have reached outside and has no result keeps the Session from
//    being continued by itself. Only the cut-off turn is given to that function (cutOffTurn): it counts every call
//    without a result among the events it gets, and an earlier turn a person interrupted may hold one. The
//    transcript is read before the resume: Claude Code's resume writes a result of its own for such a call (spike
//    01, question 6).
// 3. The rule of the hour and the cap (continuityRule): the age is from the record's last event to the start; at
//    most CONTINUE_CAP continuations by worfy itself within the hour (the count is in the record).
// 4. The previous Claude Code process of the Session must be gone: after a crash of worfy it may run on without
//    its parent and still write the transcript, and the registry knows only the processes of this run of the app.
//    The Claude home names the process of a session (`~/.claude/sessions/<pid>.json`, as Resume reads it); the
//    list of processes tells whether its parent is gone (parentState), the way the swap helper of an Update tells
//    worfy's own processes (scripts/install-stable.mjs, copyProcesses): macOS gives an orphan to launchd (ppid 1),
//    Windows keeps the pid of the parent that is gone, which a later process may have taken. An orphan is waited
//    for EXIT_WAIT_MS, then killed and waited for KILL_EXIT_MS (ADR-0064). A process whose parent runs is another
//    program's: the Session is not continued.
// 5. The continuation: a Session Node through NodeSessions.start, the Orchestrator through its open() (both resume
//    the saved session; Codex through `thread/resume`), then one message, restartText, the queue as it was (held
//    stays held) and the `notice` line «worfy: restarted at 14:05 (update), sent "continue"».
//
// 6. After a restart at a Wave boundary (worfy-dev-speed ticket 07, restart.json `waveBoundary`): the Orchestrator of
//    each Project told to finish its Wave gets «worfy updated to <version>; continue <epic>» with the Epic's
//    wave-brief, idle before the restart or not; the hour and the cap of point 3 hold (continueWave). One cut off in a
//    turn gets it behind the message of point 5, once that one went. When the install did not take effect, the message
//    says «worfy was not updated to <version>» instead. The word of such an Update that still waited in a queue is
//    dropped once its restart does not come any more (WaveContinuation.over; worfy-polish ticket 447). An Update that
//    went without a restart, while worfy runs, leaves its Orchestrators the same message (goOn).
//
// 7. A paused Project (src/main/projects/pause.ts, worfy-polish ticket 183): what would go on is held instead, at the
//    moment it would start — the previous process of the Session is neither waited for nor stopped. The lift decides on
//    it once more (resume): the same rules, but its age stays the one at the start, so the pause makes nothing too old.
//    What a person has worked in meanwhile gets no message; the queue an Orchestrator had before the restart goes back
//    to it, held — once no Autopilot Run owns it. A start under way when the pause is pressed (the Session is being
//    opened) goes to its end, as a running turn does. The record stays in live-sessions.json (LiveSessions.hold), and a
//    held Wave in the Update state (WaveContinuation.hold), so a second restart during the pause holds both again.
//
// A Session Node that is not continued gets the chip «Interrupted by restart» and Continue (NodeSessions.interrupted):
// Continue is Resume, then the same message and queue; so does one whose start failed. An Orchestrator that is not
// continued is only logged: the spec puts the chip on the Session Node. It gets its queue back, held, all the same;
// while it cannot — it does not open, another program runs its session, a Run has it — the queue waits for the next
// occasion: the lift of a pause, the end of a Run, the next start. A Session that started and then refused what it was given
// (deliverRestart) keeps the queue the same way, without the message. A Session whose agent had not named its session
// yet has nothing to resume (vendorSessionId null): its Node's Continue starts a new conversation with the queue, held,
// and no message; an Orchestrator gets its queue back held, as one that waited for the lift of a pause.
// So does an Orchestrator that runs another session by now (New conversation, a Run, before its record was reached; or it
// was closed, and opens on a new session, as its Project names another Vendor or account): no turn of that one was cut off.
//
// A Session that worked since this start, before its record was reached — a person started it by hand and wrote — is not
// told to continue from where the restart stopped it: the person had its answer meanwhile, and the calls of the turn cut
// off, whose result nobody knows, are behind that. It gets its queue alone, held, as after the lift of a pause (WORKED_REASON).
// So does one the person went on with outside worfy, in a terminal: its transcript has a message newer than the last event
// worfy recorded of it (personWroteSince), and the turn cut off is not the last one there.
//
// A record leaves live-sessions.json once it is decided on (LiveSessions.release, .decided, .hold): a crash in the middle
// of the restore leaves the others to the next start, and nothing goes on twice. A start that was refused is no decision:
// an Orchestrator's record stays for the next start. That of a Session Node with the chip stays, whatever the
// reason, until NodeSessions gave what it holds or a person dropped it (NodeSessionsDeps.restartSettled): each start decides on it anew.
// A start that finds the Node gone, or archived, drops the record; one that cannot read the Layout keeps it. The automatic
// archive takes no Node whose record waits (LiveSessions.waitingNodes, src/main/layout/archive.ts).
//
// shortcut: the Subagents of a Codex Session (its own threads) are not read for unknown side effects, only the
// Session's thread; redo when the Codex driver gives a Subagent thread's items by its parent.
import { randomUUID } from 'node:crypto'
import { baseName, type Attachment } from '../../shared/agent/attachments'
import { restartText, waveContinueText, type RestartCause, type RestartSubagent } from '../../shared/agent/continue-plan'
import type { AgentEvent } from '../../shared/agent/events'
import type { LiveSession } from '../../shared/agent/live-sessions'
import type { NoticeTime } from '../../shared/agent/quoting-notices'
import { unknownSideEffects, type InterruptedSubagent, type UnknownSideEffects } from '../../shared/agent/unknown-side-effects'
import { resolveBinding } from '../../shared/binding/resolve'
import { emptySignalState, extendSignals } from '../../shared/binding/signals'
import { INTERRUPT_NOTICE, mainThreadEvents, type TranscriptEntry } from '../../shared/transcript/parse'
import { subagentFile } from '../../shared/transcript/subagents'
import { endedInWorkflow, subagentTranscripts } from '../claude-home/subagents'
import { CONTINUED_WINDOW_MS, heldQueue, TOUCH_MS } from './live-sessions'
import { waveMark, type QueueEntry, type TakenQueue } from './queue'
import { EXIT_WAIT_MS, KILL_EXIT_MS } from './session/process'
import type { SendOptions } from './session/run'

/** A Session cut off longer ago than this before the start is not continued by itself (spec Q3 (a)). */
export const CONTINUE_WITHIN_MS = 60 * 60_000

/** How many times worfy continues one Session by itself within CONTINUED_WINDOW_MS (spec, risk 2). */
export const CONTINUE_CAP = 2

/** How long before the Session's last event an Update's restart record still counts as this restart's. */
export const UPDATE_SLACK_MS = 5 * 60_000

/** Whether a Session cut off by the restart is continued by itself: within the hour, and not a third time in it. */
export function continuityRule(record: Pick<LiveSession, 'lastEventAt' | 'continuedAt'>, startedAt: number): 'continue' | 'too-old' | 'cap' {
  if (startedAt - record.lastEventAt >= CONTINUE_WITHIN_MS) return 'too-old'
  const recent = record.continuedAt.filter((at) => at > startedAt - CONTINUED_WINDOW_MS)
  return recent.length >= CONTINUE_CAP ? 'cap' : 'continue'
}

/** Whether an event is a message a person gave the Session: a turn starts with it. */
const startsTurn = (event: AgentEvent): boolean =>
  (event.type === 'notice' && event.kind === 'user' && !INTERRUPT_NOTICE.test(event.text)) || event.type === 'prompt'

/**
 * The events of the turn the restart cut off: the Session's own thread from the last message a person gave it on,
 * and when that message was written (null without one: then the whole thread). An earlier turn, a person's
 * Interrupt included, is left out: its calls are not this restart's.
 */
export function cutOffTurn(entries: readonly TranscriptEntry[]): { events: AgentEvent[]; since: number | null } {
  const own = entries.filter((entry) => !entry.sidechain)
  let start = -1
  for (let index = own.length - 1; index >= 0; index--) {
    if (startsTurn((own[index] as TranscriptEntry).event)) {
      start = index
      break
    }
  }
  if (start < 0) return { events: mainThreadEvents(own), since: null }
  const stamp = own[start]?.timestamp
  const since = stamp === undefined ? Number.NaN : Date.parse(stamp)
  return { events: mainThreadEvents(own.slice(start)), since: Number.isFinite(since) ? since : null }
}

/**
 * How much newer than the record's last event a person's message may be and still belong to the turn the restart cut
 * off: the record takes the time of an event alone every TOUCH_MS, and the agent writes a message a moment after it got it.
 */
export const NEWER_MESSAGE_MS = TOUCH_MS + 5_000

/**
 * Whether a person wrote to the Session after the last event worfy recorded of it (`lastEventAt`): it was gone on with
 * outside worfy, and its last turn is not the one the restart cut off. The summary of a compaction is not a person's
 * message. A message without a time does not tell.
 */
export function personWroteSince({ entries, since }: SessionTranscript, lastEventAt: number): boolean {
  const starts = entries.filter((entry) => !entry.sidechain && startsTurn(entry.event))
  const message = starts.at(-1)
  // The start of a turn longer than what was read of it is not among the entries.
  const at = starts.length === 0 ? (since ?? Number.NaN) : Date.parse(message?.timestamp ?? '')
  return at > lastEventAt + NEWER_MESSAGE_MS
}

/** A Subagent of the Session: its id and the lines of its own transcript. */
export interface SubagentLines {
  agentId: string
  lines: readonly string[]
}

/**
 * The Subagents that became Interrupted with the restart: no end in their transcript, and a record at or after the
 * start of the cut-off turn (a background one started earlier and still working counts too). A Subagent that ended,
 * or whose last record lies before that turn, is left out. Without the turn's start every one without an end counts.
 */
export function interruptedSubagents(files: readonly SubagentLines[], since: number | null): InterruptedSubagent[] {
  return files.filter(({ agentId, lines }) => !notCutOff(agentId, lines, since)).map(({ agentId, lines }) => ({ agentId, lines }))
}

/** Whether a Subagent's lines show the restart did not cut it off: it ended, or its last record lies before the turn. */
function notCutOff(agentId: string, lines: readonly string[], since: number | null): boolean {
  const file = subagentFile(agentId, null, lines)
  return file.ended || (since !== null && file.lastAt !== null && file.lastAt < since)
}

/** Each Subagent with the Ticket of its Binding, from its own transcript's signals (as unknown-side-effects.ts resolves it). */
export function restartSubagents(subagents: readonly InterruptedSubagent[]): RestartSubagent[] {
  return subagents.map((subagent) => {
    const signals = extendSignals(emptySignalState(), subagent.lines, { subagent: true }).signals
    const binding = resolveBinding({ manual: subagent.manual, launch: subagent.launch, signals, subagent: true }, undefined)
    return { agentId: subagent.agentId, ticket: binding?.target.kind === 'ticket' ? { epic: binding.target.epic, num: binding.target.num } : null }
  })
}

interface Listed {
  pid: number
  ppid: number | null
  /** When it started, in ms (Windows only): a parent started after its child holds a reused pid. */
  created: number | null
}

const pidOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) ? value : typeof value === 'string' && /^\d+$/u.test(value) ? Number(value) : null

/** `/Date(1700000000000)/`, as Windows PowerShell's ConvertTo-Json writes a date; or an ISO date. */
function createdOf(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const ms = /\/Date\((\d+)\)\//u.exec(value)
  if (ms !== null) return Number(ms[1])
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** The processes of a listing (processListing): `ps -axo pid=,ppid=` elsewhere, Win32_Process as JSON on Windows. */
function listed(platform: NodeJS.Platform, listing: string): Listed[] {
  if (platform !== 'win32') {
    return listing.split('\n').flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)/u.exec(line)
      return match === null ? [] : [{ pid: Number(match[1]), ppid: Number(match[2]), created: null }]
    })
  }
  const text = listing.trim()
  const parsed: unknown = text === '' ? [] : JSON.parse(text)
  const each = Array.isArray(parsed) ? parsed : [parsed]
  return each.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return []
    const fields = item as Record<string, unknown>
    const pid = pidOf(fields.ProcessId)
    return pid === null ? [] : [{ pid, ppid: pidOf(fields.ParentProcessId), created: createdOf(fields.CreationDate) }]
  })
}

/**
 * Whether process `pid` of a listing was left by a worfy that is gone (`orphan`), runs under a parent that is there
 * (`owned`: another program's, or this worfy's, `self`), or is not in the listing (`gone`). macOS and Linux give an
 * orphan to pid 1 (or a subreaper); Windows keeps the pid of the parent that is gone, so a parent that is not listed,
 * or that started after the child (its pid was given out again), makes an orphan too.
 */
export function parentState(platform: NodeJS.Platform, listing: string, pid: number, self: number): 'orphan' | 'owned' | 'gone' {
  const processes = listed(platform, listing)
  const child = processes.find((each) => each.pid === pid)
  if (child === undefined) return 'gone'
  if (child.ppid === null || child.ppid <= 1) return 'orphan'
  if (child.ppid === self) return 'owned'
  const parent = processes.find((each) => each.pid === child.ppid)
  if (parent === undefined) return 'orphan'
  if (platform === 'win32' && parent.created !== null && child.created !== null && parent.created > child.created) return 'orphan'
  return 'owned'
}

/**
 * `update` when an Update's restart record (`update/restart.json`, its `at`) was written before the start and not
 * long before the Session's last event: the quit's grace lets a turn run on after the press of Restart now. Null
 * otherwise: a quit, a crash and a shutdown are not told apart.
 */
export function restartCause(updateAt: number | null, lastEventAt: number, startedAt: number): RestartCause {
  if (updateAt === null || updateAt > startedAt) return null
  return updateAt >= lastEventAt - UPDATE_SLACK_MS ? 'update' : null
}

/** The queue of a record as the Session takes it back (Session.adoptQueue); the bytes of its images were not kept. */
export function queueEntries(queue: LiveSession['queue']): TakenQueue & { items: QueueEntry[]; lostImages: number } {
  return {
    items: queue.items.map((item) => ({
      id: randomUUID(),
      text: item.text,
      attachments: item.files.map((path) => ({ kind: 'file' as const, name: baseName(path), path, size: 0, copied: false })),
      ...waveMark(item),
    })),
    paused: queue.held,
    ...(queue.interrupted === undefined ? {} : { interrupted: queue.interrupted }),
    lostImages: queue.items.reduce((count, item) => count + item.images.length, 0),
  }
}

/** The messages of a queue of before a restart with something to send: one of images alone has nothing left (lostImages). */
export const sendable = (items: readonly QueueEntry[]): QueueEntry[] => items.filter((item) => item.text.trim() !== '' || item.attachments.length > 0)

/** What the chat says of the images that went. */
export const lostImagesLine = (count: number): string => `worfy: ${count} image${count === 1 ? '' : 's'} of the queue did not survive the restart`

/** What a Session is given when it goes on after the restart: by continuity itself, or by Continue on its Node. */
export interface RestartDelivery {
  /** restartText, for a Session that was in a turn; null for one that only had a queue. */
  text: string | null
  queue: ReturnType<typeof queueEntries>
  /** The `notice` lines before the message (why it was not continued by itself), and after it. */
  before: string[]
  after: string[]
  /** The time `after` names: when worfy started again. */
  time?: NoticeTime
}

/** The live Session that goes on: the parts continuity uses. */
export interface ContinuedSession {
  send(text: string, attached?: readonly Attachment[], options?: SendOptions): unknown
  notice(text: string, time?: NoticeTime): void
  adoptQueue(taken: TakenQueue): void
  /** Names Masking leaves as they are in the Session's messages (Session.keepUnmasked, worfy-prompt-privacy 03). */
  keepUnmasked?(names: readonly string[]): void
}

/** `delivery` with its queue alone, held: nothing of it is sent until "Send queued". */
export const queueAlone = (delivery: RestartDelivery, before: string[]): RestartDelivery => ({ text: null, queue: { ...delivery.queue, paused: true }, before, after: [] })

/**
 * Gives the Session its message, its queue and the notice lines; a failure of one notice does not stop the rest. Null
 * once all is given. A Session that refuses the message or the queue did not take the queue (Session.adoptQueue throws
 * before it takes anything): `rest` is what a later delivery may still give — the queue, held, and never the message,
 * which the Session may have got.
 */
export function deliverRestart(session: ContinuedSession, delivery: RestartDelivery): { reason: string; rest: RestartDelivery } | null {
  const tell = (line: string, time?: NoticeTime): void => {
    try {
      session.notice(line, time)
    } catch (error) {
      console.warn(`[continuity] could not show "${line}"`, error)
    }
  }
  const { text, queue } = delivery
  const items = sendable(queue.items)
  for (const line of delivery.before) tell(line)
  try {
    if (text !== null) session.send(text, [], { own: true })
    if (items.length > 0) session.adoptQueue({ ...queue, items: items.map((item) => ({ ...item, beside: true, waited: true })) })
  } catch (error) {
    const reason = messageOf(error)
    return { reason, rest: queueAlone(delivery, [`worfy: not given after the restart: ${reason}`]) }
  }
  for (const line of delivery.after) tell(line, delivery.time)
  if (queue.lostImages > 0) tell(lostImagesLine(queue.lostImages))
  return null
}

/** What a Session Node not continued by itself keeps until Continue: the chip's reason and the delivery. */
export interface RestartMark {
  /** When worfy started again. */
  at: number
  /** Why it was not continued, for the chip's tooltip. */
  reason: string
  /**
   * The session the restart cut off (its record's vendorSessionId): Continue resumes it when the Node keeps none. Null
   * when its agent had not named it yet: Continue then starts a new conversation.
   */
  sessionId: string | null
  delivery: RestartDelivery
  /** The queue of a scheduled run that did not go on (src/main/schedules/run-queue.ts), not a record of continuity's. */
  run?: true
}

export interface ContinuityProject {
  id: string
  root: string
  /** The Project's data folder, where `live-sessions.json` lies. */
  dataDir: string
}

/** The Session's transcript as it was before the continuation, and its Subagents' own transcripts. */
export interface SessionTranscript {
  entries: readonly TranscriptEntry[]
  subagents: readonly SubagentLines[]
  /**
   * When the cut-off turn began, null without a start in the transcript: given when `entries` may not hold that start
   * (claudeTranscript keeps only the end of a turn longer than its bound). Undefined — cutOffTurn of `entries` finds it.
   */
  since?: number | null
}

/** The process of the Session's agent that still runs from before the restart. */
export interface PreviousProcess {
  pid: number
  /** The start time the Claude home recorded for it: a pid given out again is another process. */
  procStart?: string | undefined
  /** Its parent is gone: the worfy that started it died (parentState). */
  orphan: boolean
}

/** The Layout was read, and the Session Node is not on the Canvas: removed, or archived. */
export class NodeGoneError extends Error {}

export interface ContinuityDeps {
  projects(): readonly ContinuityProject[]
  /** What the run before left in the Project's `live-sessions.json`, whatever this run wrote there since (LiveSessions.before). */
  before(project: ContinuityProject): readonly LiveSession[]
  /** The Session's transcript before the continuation; null when there is none. */
  transcript(project: ContinuityProject, record: LiveSession): Promise<SessionTranscript | null>
  /** The previous process of the Session that still runs; null when none does (or its Vendor keeps no record of it). */
  previous(project: ContinuityProject, record: LiveSession): Promise<PreviousProcess | null>
  /** Settles true once the process is gone, false when it still runs after `withinMs`. */
  exited(process: PreviousProcess, withinMs: number): Promise<boolean>
  kill(process: PreviousProcess): void
  /** Opens the Project's Orchestrator (Orchestrators.open: its saved session, resumed) and answers its live Session. */
  orchestrator(projectId: string): Promise<ContinuedSession>
  /**
   * Starts the Node's Session (NodeSessions.start: its saved session, resumed) and answers it; `sessionId`, the
   * session the restart cut off, is resumed when the Node keeps none.
   */
  node(projectId: string, nodeId: string, sessionId: string): Promise<ContinuedSession>
  /**
   * The session id the Session Node keeps in layout.json (NodeSessions.keptSessionOf); null when it keeps none. Throws
   * NodeGoneError for a Node that was removed or archived; any other error says nothing of the Node.
   */
  keptSession(projectId: string, nodeId: string): string | null
  /** The Session Node keeps the chip «Interrupted by restart» and Continue (NodeSessions.interrupted). */
  interrupted(projectId: string, nodeId: string, mark: RestartMark): void
  /** worfy continued the Session of Node `nodeId` by itself at `at` (LiveSessions.noteContinued). */
  noteContinued(nodeId: string, at: number): void
  /** The Session counted at `at` did not start (LiveSessions.notContinued): only one that ran, or took worfy down, counts. */
  notContinued?(nodeId: string, at: number): void
  /** When the last Update's restart record was written (`update/restart.json`); null without one. */
  updatedAt(): Promise<number | null>
  now(): number
  /** `at` in the time zone of this Machine (clockText, src/shared/clock-text.ts); a notice carries the number too (NoticeTime). */
  clock(at: number, now: number): string
  log?(line: string): void
  exitWaitMs?: number
  killExitMs?: number
  /** The continuation after a restart at a Wave boundary (worfy-dev-speed ticket 07); without it, none. */
  wave?: WaveContinuation
  /** Whether the Project is paused now (ProjectStore.paused, worfy-polish ticket 183); without it, none is. Never throws. */
  paused?(projectId: string): boolean
  /**
   * Whether what the pause held is still as the restart left it: the Node (null: the Project's Orchestrator) has not
   * worked since, and is on session `sessionId` still (null: whichever). Without it, always.
   */
  untouched?(projectId: string, nodeId: string | null, sessionId: string | null): boolean
  /**
   * What the Wave of the Project's Orchestrator waits for (worfy-polish ticket 462): a message in its queue that takes
   * the Wave's place once it goes — a person's (`message`), or with none of theirs the word of a newer `update` or one of
   * a `run` —, the person who pressed `interrupt` in the turn it waited for, or the end of a `turn` or the start of a
   * process: the continue goes only when the agent gets it at once, never into the queue (Session.sendsNow, worfy-polish
   * ticket 474). Without it, nothing.
   */
  behind?(projectId: string): 'message' | 'update' | 'run' | 'interrupt' | 'turn' | null
  /** A line of worfy's own in the chat of the Project's Orchestrator; false when it is not open. */
  tell?(projectId: string, line: string): boolean
  /** A record waits for the lift of its Project's pause (LiveSessions.hold), or its Session has what it waited for (LiveSessions.release). */
  hold?(projectId: string, record: LiveSession): void
  release?(projectId: string, nodeId: string): void
  /** What the run before left of the Node is decided on (LiveSessions.decided): no later start does it again. */
  decided?(projectId: string, nodeId: string): void
  /** The Session Node shows the chip: its record waits for Continue, over restarts too (LiveSessions.keep); `turnTold`: only its queue. */
  keep?(projectId: string, nodeId: string, turnTold?: boolean): void
  /** Whether the Node's Session got a message or began a turn since this start (LiveSessions.worked). Without it, never. */
  worked?(projectId: string, nodeId: string): boolean
  /**
   * Whether the Project's Orchestrator runs another session than `sessionId` now, or a Run's: started since worfy came
   * back, it was not cut off. Without it, never.
   */
  replaced?(projectId: string, sessionId: string): boolean
  /**
   * Whether an Autopilot Run has a claim on the Project's Orchestrator: it goes on, starts or waits (`owns`), a restart
   * cut it off and it waits for Resume or Discard (`cut-off`), or that is not known yet. Without it, none has.
   */
  run?(projectId: string): RunClaim
}

export type RunClaim = 'none' | 'owns' | 'cut-off' | 'unknown'

/** Why a Session of a paused Project was not continued: the chip's reason. */
export const PAUSED_REASON = 'the Project is paused'

/** A Session, or an Orchestrator's Wave, that waits for the lift of its Project's pause. */
interface Held {
  projectId: string
  /** '' for the continuation of a Wave. */
  nodeId: string
  kind: LiveSession['kind']
  sessionId: string | null
  /**
   * Decides once more, as at the start: every rule, then the continuation, or held again. Null: only the queue waits.
   * `mayOpen`: false for a Wave behind a turn of its Orchestrator that does not go on.
   */
  again: ((mayOpen: boolean) => Promise<ContinuityOutcome>) | null
  /** The queue of before the restart of an Orchestrator: what keeps it from going on leaves it waiting. Null without one. */
  queue: WaitingQueue | null
  /** Its continuation failed: the chip of the Session Node says why from now on. */
  failed?(reason: string): void
  /** Of a Wave a person held before the restart: the chat is only told that it does not go by itself (staysWithPerson), unless an Update lets a newer one go before the lift. */
  tellsOnly?: true
}

/** An Orchestrator's queue of before the restart: given back held, with a notice; nothing is sent with it. */
interface WaitingQueue {
  project: ContinuityProject
  record: LiveSession
  delivery: RestartDelivery
}

/** Why the queue of before the restart waits on after the lift of the pause. */
export const RUN_OWNS_REASON = 'an Autopilot run owns the Orchestrator; its queue of before the restart waits'
/** Why nothing goes on yet: whether a restart cut off a Run of the Project is not read yet. */
export const RUN_UNKNOWN_REASON = 'whether an Autopilot run owns the Orchestrator is not known yet'
/** Why nothing goes on yet: the Run is a person's to decide on, and a Resume takes the Orchestrator. */
export const RUN_CUT_OFF_REASON = 'an Autopilot run a restart cut off waits for Resume or Discard'
/** Why what was held does not go on at all. */
export const RUN_TOOK_REASON = 'an Autopilot run took the Orchestrator over; what the restart cut off is not continued'
/** Why a Session cut off before its agent named its session does not go on: there is nothing to resume. */
const UNNAMED_REASON = 'its agent had not named its session yet'
/** Why the turn cut off of an Orchestrator is not continued: a person or a Run began another session in it. */
export const REPLACED_REASON = 'the Orchestrator runs another session now'
const WORKED_REASON = 'it has worked since, started by hand'
const QUEUE_BACK_REASON = 'its queue of before the restart is back, held'

/** Why a Wave does not go on yet: a message that waits in the queue takes its place, unless it is taken out before it goes. */
const OUTRUN_REASON = 'a message that takes its place waits in the queue of the Orchestrator'
const INTERRUPT_REASON = 'a person interrupted the turn it waited for, and has not gone on yet'
const TURN_REASON = 'the continue waits for the end of the turn that runs'
/** Why a Wave of before the restart does not go by itself any more: the person it waited for decides. */
const STAYS_REASON = 'it waited for a person when worfy went down'

/** Why a Wave an Update let go does not go on: the state does not keep it any more, and what it keeps for the Project is a newer one's. */
const WAVE_GONE_REASON = 'it waits no more: a newer Update took it into its wait, or it was decided on'

/** The reasons of what is still held, or of what a newer one holds: nothing is given up for them. */
const HELD_REASONS: ReadonlySet<string | null> = new Set([PAUSED_REASON, RUN_UNKNOWN_REASON, RUN_CUT_OFF_REASON, OUTRUN_REASON, INTERRUPT_REASON, TURN_REASON, WAVE_GONE_REASON])
/** Why nothing of the Orchestrator goes on yet, by the claim of a Run; null for the claims that decide. */
const claimHolds = (claim: RunClaim): string | null => (claim === 'unknown' ? RUN_UNKNOWN_REASON : claim === 'cut-off' ? RUN_CUT_OFF_REASON : null)

/** A record of which only the queue waits (an Orchestrator's, held). */
const queueOnly = (record: LiveSession): boolean => record.kind === 'orchestrator' && record.paused === true && !inTurn(record) && record.queue.held

const entriesOf = (record: LiveSession): number => record.queue.items.length

/** An Orchestrator's record without the messages of its queue that are `over` (WaveContinuation.over). */
const without = (record: LiveSession, over: (text: string) => boolean): LiveSession =>
  record.kind === 'orchestrator' && record.queue.items.some((item) => over(item.text)) ? { ...record, queue: { ...record.queue, items: record.queue.items.filter((item) => !over(item.text)) } } : record

/**
 * The queue in the record of a Run put in a record apart, as one that waits (queueOnly), behind the one that waited
 * already, since a restart before or put aside by Start now (LiveSessions.setAside): the Run goes on with none of it, and
 * a person's message is not lost with it (worfy-polish ticket 298).
 */
function runQueuesApart(records: readonly LiveSession[]): LiveSession[] {
  const queued = (record: LiveSession): boolean => record.kind === 'orchestrator' && record.runId !== null && entriesOf(record) > 0
  return records.flatMap((record): LiveSession[] => {
    if (queueOnly(record) && records.some((each) => queued(each) && each.nodeId === record.nodeId)) return []
    if (!queued(record)) return [record]
    const joined = [...records.filter((each) => queueOnly(each) && each.nodeId === record.nodeId), record]
    return [
      { ...record, queue: { items: [], held: false } },
      { ...record, runId: null, state: 'idle', paused: true, queue: heldQueue(joined.flatMap((each) => each.queue.items), joined) },
    ]
  })
}

/**
 * The records of a Project, an Orchestrator's queue that waits (queueOnly) put before the queue of its record of a turn
 * of its own, held: one Session goes on once. The record of a Run stays apart: the Run goes on with none of it.
 */
function withWaiting(records: readonly LiveSession[]): LiveSession[] {
  const ownOf = (queue: LiveSession): LiveSession | undefined => records.find((each) => each !== queue && each.nodeId === queue.nodeId && each.runId === null)
  return records.flatMap((record): LiveSession[] => {
    if (queueOnly(record) && ownOf(record) !== undefined) return []
    const queue = record.runId !== null ? undefined : records.find((each) => queueOnly(each) && ownOf(each) === record)
    if (queue === undefined) return [record]
    return [{ ...record, vendorSessionId: record.vendorSessionId ?? queue.vendorSessionId, queue: heldQueue([...queue.queue.items, ...record.queue.items], [queue, record]) }]
  })
}

/**
 * What the continuation after a restart at a Wave boundary needs (worfy-dev-speed ticket 07; the app's parts are
 * src/main/update/wave-boundary.ts): the restart, the count of such continuations per Project and the wave-brief.
 */
export interface WaveContinuation {
  /** The restart at a Wave boundary that started this copy: its version (`failed`: not installed), when it was asked (ms), and the Projects told; null for any other start. */
  restart(): Promise<{ version: string; at: number; projects: readonly { projectId: string; epic: string }[]; failed?: true } | null>
  /** Whether a queued message is the word of an Update at a Wave boundary whose restart does not come any more. Without it, none is. */
  over?(): (text: string) => boolean
  /** When worfy continued the Project's Orchestrator so within the hour before `now` (ms). */
  continued(projectId: string, now: number): number[]
  /** Counts one at `at`. */
  note(projectId: string, at: number): void
  /** Takes back the one counted at `at`: it did not go. */
  forget?(projectId: string, at: number): void
  /** What `wave-brief <epic>` prints in the Project's root; null when it could not be read. */
  brief(projectId: string, epic: string): Promise<string | null>
  /** The continuations the pause of their Project holds, also those a run of the app before this one held. */
  held?(): readonly HeldWave[]
  /** The pause of its Project holds the continuation (one per Project), or no longer does: it went. */
  hold?(wave: HeldWave): void
  release?(projectId: string): void
  /** Whether an Update waits for its restart with the Project's Wave, and has not waited in vain yet. */
  waits?(projectId: string): boolean
  /** The one held will not go: its restart, still the last one at the next start, does not bring it back. */
  settle?(projectId: string): void
}

/** A continuation after a restart at a Wave boundary: it goes at the start, or waits for the lift of its Project's pause. */
export interface HeldWave {
  projectId: string
  epic: string
  version: string
  /** When the restart was asked, in ms. */
  at: number
  /** It will not go (WaveContinuation.settle). */
  settled?: true | undefined
  /** The restart did not install `version`, or never came. */
  failed?: true | undefined
  /** No restart came (WaveBoundary.letGo): from then on (ms) nothing goes, unless a pause has held it since. */
  until?: number | undefined
  /** Beside `settled`: a person holds it, by a message in the queue or an Interrupt, and it goes if they take that back in this run of worfy. */
  outrun?: true | undefined
}

const goOnByHand = (epic: string): string => `write "continue ${epic}" to go on with the Epic`
/** What the chat says of a Wave a person holds, once per Wave and cause. */
const HOLDS_LINE = {
  message: (epic: string): string => `worfy: "continue ${epic}" waits for the message in the queue: sending it takes the place of the continue, removing it lets the Epic go on`,
  interrupt: (epic: string): string => `worfy: "continue ${epic}" waits, as you interrupted the turn before it: your next message, or "Send queued", takes its place; ${goOnByHand(epic)}`,
}
const TOOK_PLACE_LINE = (epic: string): string => `worfy: "continue ${epic}" was not sent: your message took its place; ${goOnByHand(epic)}`
const STAYS_LINE = (epic: string): string => `worfy: "continue ${epic}" does not go by itself after the restart: it waited for your message in the queue, or after your Interrupt; ${goOnByHand(epic)}`

/** Why the continuation of a Wave does not go: the Orchestrator is not told to go on past what keeps its cut-off turn. */
const RECORD_DECIDED_REASON = 'it was cut off in a turn, and its record of live Sessions decided already'

/** What became of one record. */
export interface ContinuityOutcome {
  projectId: string
  nodeId: string
  kind: LiveSession['kind']
  /** `wave`: the continuation of an Orchestrator after a restart at a Wave boundary, which has no record (nodeId ''). */
  from?: 'record' | 'wave'
  outcome: 'continued' | 'interrupted' | 'skipped'
  /** Why it was not continued, or skipped. */
  reason: string | null
}

const waveOutcome = (projectId: string, outcome: ContinuityOutcome['outcome'], reason: string | null): ContinuityOutcome => ({ projectId, nodeId: '', kind: 'orchestrator', from: 'wave', outcome, reason })

const toldKey = ({ projectId, at }: HeldWave, cause: string): string => `${projectId} ${at} ${cause}`

const inTurn = (record: LiveSession): boolean => record.state === 'busy' || record.state === 'needs_permission'

/** The calls without a result, each in backticks, the Subagents' with their id: «`git push`, `gh pr merge 12` (Subagent a1)». */
function callsText(found: UnknownSideEffects): string {
  const own = found.session.map((call) => `\`${call.description}\``)
  const theirs = found.subagents.flatMap((subagent) => subagent.calls.map((call) => `\`${call.description}\` (Subagent ${subagent.agentId})`))
  return [...own, ...theirs].join(', ')
}

const hasCalls = (found: UnknownSideEffects): boolean => found.session.length > 0 || found.subagents.length > 0

/** The continuation of every Project's Sessions after a restart; run() once, at the start, and resume() when a Project's pause is lifted. */
export class Continuity {
  private held: Held[] = []
  /** The Projects whose Wave the state has as settled only while a person, or the word of a newer Update, holds it in this run of worfy (queueChanged). */
  private readonly outrun = new Set<string>()
  /** What the chats were told of (HOLDS_LINE): each cause once per Wave. */
  private readonly told = new Set<string>()

  constructor(private readonly deps: ContinuityDeps) {}

  /** The Projects with something that waits for the lift of their pause. */
  heldProjects(): string[] {
    return [...new Set(this.held.map((each) => each.projectId))]
  }

  /** Whether a Wave of the Project waits here. */
  waveWaits(projectId: string): boolean {
    return this.held.some((each) => each.projectId === projectId && each.nodeId === '')
  }

  /** Whether what the Orchestrators do still matters here: something is held, or the state has a Wave settled for what waits in a queue. */
  get follows(): boolean {
    return this.held.length > 0 || this.outrun.size > 0
  }

  /**
   * The queue of the Project's Orchestrator changed, or its turn ended. While a person holds a Wave held here, by a message
   * that takes its place or an Interrupt, the state has that Wave as settled: after a restart that message is in the queue
   * given back, and nothing tells it from the others. The word of a newer Update settles it too, but not as held by a
   * person: that Update brings a Wave of its own. A Run's message does not: it is in no queue given back. Once what holds
   * it is out the state keeps the Wave again, until the message begins its turn; true then: when it was taken out instead,
   * the Wave may go.
   */
  queueChanged(projectId: string): boolean {
    const { wave } = this.deps
    try {
      const kept = this.keptWave(projectId)
      const behind = this.deps.behind?.(projectId) ?? null
      const byPerson = behind === 'message' || behind === 'interrupt'
      if (byPerson || behind === 'update') {
        if (kept === undefined || (kept.settled === true ? !this.outrun.has(projectId) : !this.waveWaits(projectId))) return false
        if (kept.settled !== true || (kept.outrun === true) !== byPerson) wave?.hold?.({ ...kept, settled: true, outrun: byPerson ? true : undefined })
        this.outrun.add(projectId)
        if (!byPerson) return false
        if (!this.wasTold(kept, behind)) this.deps.tell?.(projectId, HOLDS_LINE[behind](kept.epic))
        this.told.add(toldKey(kept, behind))
        return false
      }
      if (!this.outrun.delete(projectId) || kept?.settled !== true) return false
      wave?.hold?.({ ...kept, settled: undefined, outrun: undefined })
      return true
    } catch (error) {
      this.log(`worfy: the Wave of ${projectId} could not be kept by what waits in the queue of its Orchestrator: ${messageOf(error)}`)
      return false
    }
  }

  /**
   * A message that takes the place of the Project's Wave went to its Orchestrator: the Wave will not go, at a later start
   * either, and the chat says so when it was a person's (`byPerson`) and it was not told yet what that message does. The
   * word of a newer Update leaves a Wave a person holds as it is: their message still waits, for that Update's Wave too.
   */
  tookPlace(projectId: string, byPerson: boolean): void {
    try {
      const kept = this.keptWave(projectId)
      if (kept === undefined || (!byPerson && kept.outrun === true)) return
      if (!this.outrun.delete(projectId) && kept.settled === true && kept.outrun !== true) return
      this.deps.wave?.settle?.(projectId)
      if (byPerson && !this.wasTold(kept, 'message') && !this.wasTold(kept, 'interrupt')) this.deps.tell?.(projectId, TOOK_PLACE_LINE(kept.epic))
    } catch (error) {
      this.log(`worfy: the Wave of ${projectId} could not be given up for the message that took its place: ${messageOf(error)}`)
    }
  }

  private keptWave(projectId: string): HeldWave | undefined {
    return this.deps.wave?.held?.().find((each) => each.projectId === projectId)
  }

  private wasTold(wave: HeldWave, cause: keyof typeof HOLDS_LINE): boolean {
    return this.told.has(toldKey(wave, cause))
  }

  /** The Wave does not go; one a person holds stays marked as theirs (tookPlace). */
  private giveUpWave(projectId: string): void {
    if (!this.outrun.has(projectId)) this.deps.wave?.settle?.(projectId)
  }

  /**
   * The Project's pause was lifted, or a Run left its Orchestrator: what run() held in it goes on as it would have at the
   * start, one after another — unless a person has worked in it meanwhile. Nothing while the Project is paused, and what
   * had not started when it was paused again stays held. While a Run a restart cut off waits for Resume or Discard, the
   * Orchestrator's stays held whole: Discard lets it go on, a Run that goes on takes its place. The queue of an
   * Orchestrator that does not go on waits, and is given back held as soon as no Run has a claim on it.
   */
  async resume(projectId: string): Promise<ContinuityOutcome[]> {
    if (this.paused(projectId)) return []
    const claim = this.claim(projectId)
    const waits = claimHolds(claim)
    const mine = this.held.filter((each) => each.projectId === projectId)
    const left = mine.filter((each) => waits !== null && each.kind === 'orchestrator')
    const taken = mine.filter((each) => !left.includes(each))
    this.held = this.held.filter((each) => !taken.includes(each))
    // Asked of all before the first goes on: a message of worfy's own is work of the Orchestrator too.
    const judged = taken.map((each) => {
      const owned = claim === 'owns' && each.kind === 'orchestrator'
      const why = each.again === null ? QUEUE_BACK_REASON : owned ? RUN_TOOK_REASON : WORKED_REASON
      return { each, again: !owned && this.untouched(each) ? each.again : null, why }
    })
    const outcomes: ContinuityOutcome[] = []
    /** The turn of the Orchestrator does not go on: nor does its Wave, which was held behind it. */
    let turnRefused = false
    // One that is not known yet is told of when it is.
    if (waits === RUN_CUT_OFF_REASON) for (const { nodeId, kind } of left) outcomes.push({ projectId, nodeId, kind, outcome: 'interrupted', reason: waits })
    for (const { each, ...judgement } of judged) {
      const { nodeId, kind } = each
      const { again, why } = nodeId === '' && turnRefused && each.tellsOnly !== true ? { again: null, why: RECORD_DECIDED_REASON } : judgement
      // One let go in this run of worfy that a person holds by now is asked about like any other: the chat has told them so (queueChanged).
      if (nodeId === '' && again !== null && (each.tellsOnly !== true || this.outrun.has(projectId))) {
        const reason = this.behind(projectId)
        if (reason !== null) this.held.push(each)
        // Asked in both cases: the Orchestrator may run another Session by now, without that queue.
        this.queueChanged(projectId)
        if (reason !== null) {
          outcomes.push({ projectId, nodeId, kind, outcome: 'interrupted', reason: this.paused(projectId) ? PAUSED_REASON : reason })
          continue
        }
      }
      let outcome: ContinuityOutcome = { projectId, nodeId, kind, outcome: 'skipped', reason: why }
      let refused = false
      try {
        if (again !== null) outcome = await again(!turnRefused)
      } catch (error) {
        const reason = messageOf(error)
        this.log(`worfy: the Session of ${nodeId} (${projectId}) was not continued after the pause: ${reason}`)
        outcome = { ...outcome, reason }
        refused = true
        try {
          each.failed?.(reason)
        } catch (gone) {
          // Its Node was removed or archived during the pause: no chip, and the others go on.
          this.log(`worfy: the Session of ${nodeId} (${projectId}) keeps no chip: ${messageOf(gone)}`)
        }
      }
      if (outcome.outcome === 'continued') this.released(each, true)
      else if (!HELD_REASONS.has(outcome.reason)) {
        if (kind === 'orchestrator' && nodeId !== '' && again !== null) turnRefused = true
        // Where a person worked the queue goes back at once; what worfy could not continue waits for the next occasion.
        const waits = nodeId !== '' && again !== null && (kind === 'session-node' ? this.nodeStays(projectId, nodeId) : refused && each.queue === null)
        if (waits) this.deps.keep?.(projectId, nodeId)
        else if (each.queue === null) {
          // A Wave that could not be sent stays in the state: the next start tries again.
          if (nodeId !== '' || !refused) this.released(each, false)
        }
        else if (again !== null && outcome.reason !== WORKED_REASON && outcome.reason !== REPLACED_REASON) this.keepQueue(each.queue)
        else {
          const reason = await this.giveBack(each.queue)
          if (why === RUN_TOOK_REASON && reason !== null) outcome = { ...outcome, reason: `${why}; ${reason}` }
          else outcome = { ...outcome, reason: reason ?? outcome.reason }
        }
      }
      outcomes.push(outcome)
    }
    return outcomes
  }

  /**
   * Gives the Orchestrator its queue of before the restart, held; or leaves it waiting and answers why: a Run has a claim
   * on the Orchestrator (a held queue would stop its Waves), its previous process still runs, or it did not open.
   */
  private async giveBack(queue: WaitingQueue): Promise<string | null> {
    const { project, record } = queue
    const claimed = (): string | null => {
      const claim = this.claim(project.id)
      return claim === 'owns' ? RUN_OWNS_REASON : claimHolds(claim)
    }
    let reason = claimed()
    try {
      // Opening it resumes its session: never beside a process of before the restart that still writes it (ADR-0064).
      if (reason === null && record.vendorSessionId !== null) reason = await previousGone(this.deps, record, project)
      if (reason === null) {
        const session = await this.deps.orchestrator(project.id)
        // Asked again: opening takes a moment.
        reason = claimed()
        if (reason === null) {
          const refused = deliverRestart(session, queue.delivery)
          if (refused !== null) throw new Error(refused.reason)
          // At once, before the record is written with the same queue twice.
          this.deps.release?.(project.id, record.nodeId)
          return null
        }
      }
    } catch (error) {
      reason = messageOf(error)
      this.log(`worfy: the queue of the Orchestrator of ${project.id} of before the restart could not be given back: ${reason}`)
    }
    this.keepQueue(queue)
    return reason
  }

  /** The queue waits for the next occasion, over a restart too. */
  private keepQueue(queue: WaitingQueue): void {
    const { project, record } = queue
    this.held.push({ projectId: project.id, nodeId: record.nodeId, kind: record.kind, sessionId: record.vendorSessionId, again: null, queue })
    this.deps.hold?.(project.id, { ...record, state: 'idle', queue: { ...record.queue, held: true } })
  }

  private released(held: Held, continued: boolean): void {
    if (held.nodeId !== '') this.deps.release?.(held.projectId, held.nodeId)
    else if (!continued) this.giveUpWave(held.projectId)
  }

  private claim(projectId: string): RunClaim {
    return this.deps.run?.(projectId) ?? 'none'
  }

  /** Why the Wave of an open Orchestrator does not go yet; null when it may. */
  private behind(projectId: string): string | null {
    const behind = this.deps.behind?.(projectId) ?? null
    return behind === null ? null : behind === 'interrupt' ? INTERRUPT_REASON : behind === 'turn' ? TURN_REASON : OUTRUN_REASON
  }

  private paused(projectId: string): boolean {
    return this.deps.paused?.(projectId) === true
  }

  /**
   * Whether the Session Node is still on the Canvas: a record of one that was removed or archived has nothing to wait for.
   * A Layout that could not be read tells nothing: the record stays.
   */
  private nodeStays(projectId: string, nodeId: string): boolean {
    try {
      this.deps.keptSession(projectId, nodeId)
      return true
    } catch (error) {
      return !(error instanceof NodeGoneError)
    }
  }

  private untouched(held: Held): boolean {
    try {
      return this.deps.untouched?.(held.projectId, held.kind === 'orchestrator' ? null : held.nodeId, held.sessionId) ?? true
    } catch (error) {
      this.log(`worfy: the Session of ${held.nodeId} (${held.projectId}) is not continued after the pause: ${messageOf(error)}`)
      return false
    }
  }

  /** Takes every Project's records and continues, marks or skips each Session; one Session's failure does not stop the rest. */
  async run(): Promise<ContinuityOutcome[]> {
    const over = this.messageOver()
    // Of all Projects before the first Session goes on.
    const found = this.deps.projects().map((project) => ({ project, records: withWaiting(runQueuesApart(this.deps.before(project).map((record) => without(record, over)))) }))
    const startedAt = this.deps.now()
    const updatedAt = await this.deps.updatedAt().catch(() => null)
    const outcomes: ContinuityOutcome[] = []
    /** The Projects whose Orchestrator is a Run's, or was cut off in a turn that does not go on: its record decides, not the Wave boundary. */
    const leftToRecord = new Set<string>()
    for (const { project, records } of found) {
      /** The Orchestrator whose start was refused: no decision, its record stays. */
      const refused = new Set<string>()
      for (const [index, record] of records.entries()) {
        let waits = false
        const ownTurn = record.kind === 'orchestrator' && record.runId === null && inTurn(record)
        if (ownTurn || (record.kind === 'orchestrator' && record.runId !== null)) leftToRecord.add(project.id)
        try {
          const outcome = await this.one(project, record, startedAt, updatedAt)
          outcomes.push(outcome)
          // Its turn goes on, now or at the lift of the pause: the Wave it was told to finish does behind it.
          if (ownTurn && (outcome.outcome === 'continued' || outcome.reason === PAUSED_REASON)) leftToRecord.delete(project.id)
          // Its record is what the chip gives: NodeSessions says when it is done with.
          waits = record.kind === 'session-node' && outcome.outcome === 'interrupted'
          if (waits && !HELD_REASONS.has(outcome.reason)) this.deps.keep?.(project.id, record.nodeId)
        } catch (error) {
          if (record.kind === 'orchestrator') refused.add(record.nodeId)
          else waits = this.nodeStays(project.id, record.nodeId)
          this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${messageOf(error)}`)
          outcomes.push({ projectId: project.id, nodeId: record.nodeId, kind: record.kind, outcome: 'skipped', reason: messageOf(error) })
        }
        // The queue of a Run's record stands behind it, as a record of the same Node (runQueuesApart).
        const last = !records.slice(index + 1).some((each) => each.nodeId === record.nodeId)
        if (last && !waits && !refused.has(record.nodeId)) this.deps.decided?.(project.id, record.nodeId)
      }
    }
    if (this.deps.wave !== undefined) outcomes.push(...(await this.continueWave(this.deps.wave, leftToRecord, startedAt)))
    return outcomes
  }

  /** Which queued messages are dropped (WaveContinuation.over); one that cannot be told of stays. */
  private messageOver(): (text: string) => boolean {
    try {
      return this.deps.wave?.over?.() ?? (() => false)
    } catch (error) {
      this.log(`worfy: whether an Update still waits for a Wave boundary could not be read (${messageOf(error)}); its message stays in the queue`)
      return () => false
    }
  }

  /**
   * After a restart at a Wave boundary (worfy-dev-speed ticket 07): the Orchestrator of each Project told to finish its
   * Wave gets waveContinueText with its Epic's wave-brief and a `notice` line, idle before the restart or not. The rule
   * of the hour (from when the restart was asked) and the cap (CONTINUE_CAP within the hour) hold as for a record. An
   * Orchestrator cut off in a turn gets it behind the message of its record, and none when that turn does not go on; a
   * Run's gets none. One whose record kept only its queue still gets the continue.
   */
  private async continueWave(wave: WaveContinuation, leftToRecord: ReadonlySet<string>, startedAt: number): Promise<ContinuityOutcome[]> {
    let restart: Awaited<ReturnType<WaveContinuation['restart']>>
    try {
      restart = await wave.restart()
    } catch (error) {
      this.log(`worfy: the restart at a Wave boundary could not be read (${messageOf(error)}); no Orchestrator is continued by it`)
      return []
    }
    // A Wave held before this restart counts as long as its Project is in the list; a newer one takes its place.
    const listed = new Set(this.deps.projects().map((project) => project.id))
    let kept: readonly HeldWave[] = []
    try {
      kept = wave.held?.() ?? []
    } catch (error) {
      this.log(`worfy: the Waves held for a pause could not be read (${messageOf(error)})`)
    }
    const heldBefore = kept.filter((each) => listed.has(each.projectId) && (each.settled !== true || each.outrun === true))
    const told = (restart?.projects ?? [])
      .map(({ projectId, epic }): HeldWave => ({ projectId, epic, version: restart?.version ?? '', at: restart?.at ?? 0, ...(restart?.failed === true ? { failed: true } : {}) }))
      // The last restart may be older than the Wave held: that one was told of an Update after it (WaveBoundary.letGo).
      .filter((each) => !heldBefore.some((held) => held.projectId === each.projectId && held.at > each.at))
    const settled = (each: HeldWave): boolean => kept.some((one) => one.projectId === each.projectId && one.at === each.at && one.settled === true)
    const waves = [...told, ...heldBefore.filter((each) => !told.some(({ projectId }) => projectId === each.projectId))]
    const outcomes: ContinuityOutcome[] = []
    for (const each of waves) {
      const { projectId } = each
      // Also when the restart brings a newer Wave: the message that held the one before is in the queue given back.
      if (kept.some((one) => one.projectId === projectId && one.outrun === true)) {
        try {
          outcomes.push(await this.staysWithPerson(wave, each, !leftToRecord.has(projectId)))
        } catch (error) {
          this.log(`worfy: the Orchestrator of ${projectId} was not told that ${each.epic} does not go on by itself: ${messageOf(error)}`)
          outcomes.push(waveOutcome(projectId, 'skipped', messageOf(error)))
        }
      }
      else if (settled(each)) outcomes.push(waveOutcome(projectId, 'skipped', 'it was decided already, during the pause or at its lift'))
      else if (leftToRecord.has(projectId)) {
        wave.settle?.(projectId)
        outcomes.push(waveOutcome(projectId, 'skipped', RECORD_DECIDED_REASON))
      }
      // One a start before this one held was within the hour then, as a record is: the pause is not its age.
      else outcomes.push(await this.decideWave(wave, each, startedAt, heldBefore.some((before) => before.projectId === projectId && before.at === each.at)))
    }
    return outcomes
  }

  /**
   * A person held the Wave when worfy went down, by a message in the queue or an Interrupt: nothing is sent, and the chat
   * says that it does not go by itself, as it was told before the restart that taking the message out would do
   * (worfy-polish ticket 474). In a paused Project at the lift: nothing is opened before; a Wave an Update let go meanwhile
   * is decided on in this one's place, and nothing is said of one the next Update waits with. Only once the chat was told is the Wave marked as settled: an Orchestrator that does
   * not open rejects, and the next start tries again. `mayOpen`: false where the record of the Orchestrator has decided
   * whether it opens, or a Run does.
   */
  private async staysWithPerson(wave: WaveContinuation, each: HeldWave, mayOpen: boolean): Promise<ContinuityOutcome> {
    const { projectId, epic } = each
    /** What the state keeps in this one's place by now. */
    const newer = (): HeldWave | undefined => {
      const now = this.keptWave(projectId)
      return now !== undefined && now.at > each.at ? now : undefined
    }
    if (mayOpen && this.paused(projectId)) {
      const again = async (opens: boolean): Promise<ContinuityOutcome> => {
        // Kept no more: they had let it go, and the next Update took it into its wait. While that runs, its restart or its failure continues it.
        if (this.keptWave(projectId) === undefined && wave.waits?.(projectId) === true) return waveOutcome(projectId, 'skipped', WAVE_GONE_REASON)
        const now = newer()
        // One the person does not hold: they went on since, before it was let go.
        if (now !== undefined && now.outrun !== true) return this.oneWave(wave, now, this.deps.now(), true)
        return this.staysWithPerson(wave, now ?? each, opens)
      }
      this.held.push({ projectId, nodeId: '', kind: 'orchestrator', sessionId: null, queue: null, tellsOnly: true, again })
      return waveOutcome(projectId, 'interrupted', PAUSED_REASON)
    }
    if (mayOpen) await this.deps.orchestrator(projectId)
    if (this.deps.tell?.(projectId, STAYS_LINE(epic)) === false) throw new Error('its Orchestrator is not open')
    // One let go while the Orchestrator opened has its own way (goOn).
    if (newer() === undefined) wave.hold?.({ ...each, settled: true, outrun: undefined })
    return waveOutcome(projectId, 'skipped', STAYS_REASON)
  }

  /** One Wave sent, held or given up, and the state told of it; a failure is logged, and the next start tries again. */
  private async decideWave(wave: WaveContinuation, each: HeldWave, startedAt: number, heldBefore: boolean): Promise<ContinuityOutcome> {
    const { projectId } = each
    try {
      const outcome = await this.oneWave(wave, each, startedAt, heldBefore)
      if (outcome.outcome !== 'continued' && !HELD_REASONS.has(outcome.reason)) this.giveUpWave(projectId)
      return outcome
    } catch (error) {
      this.log(`worfy: the Orchestrator of ${projectId} was not continued after the restart at a Wave boundary: ${messageOf(error)}`)
      return waveOutcome(projectId, 'skipped', messageOf(error))
    }
  }

  /**
   * The restart the Project's Orchestrator finished its Wave for does not come, and worfy runs on (worfy-polish ticket
   * 447): the Wave the state keeps for it goes on now, by the rules of one a start before this one held. Nothing when it
   * keeps none, or one waits here already. One a person held under the Update before is asked again: their message may
   * have gone since. After run().
   */
  async goOn(projectId: string): Promise<ContinuityOutcome[]> {
    const { wave } = this.deps
    const kept = this.keptWave(projectId)
    if (wave === undefined || kept === undefined || (kept.settled === true && kept.outrun !== true) || this.waveWaits(projectId)) return []
    if (kept.outrun === true) wave.hold?.({ ...kept, settled: undefined, outrun: undefined })
    return [await this.decideWave(wave, { ...kept, settled: undefined, outrun: undefined }, this.deps.now(), true)]
  }

  /**
   * The Wave of one Project told to finish it (continueWave). The state has it from here until its message went to the
   * agent, so that worfy going down in between loses none; whether it may go is asked before each wait and right before
   * it is sent (waveStops), and what stops it for now holds it (worfy-polish ticket 474).
   */
  private async oneWave(wave: WaveContinuation, restart: HeldWave, startedAt: number, heldBefore: boolean): Promise<ContinuityOutcome> {
    const { projectId, epic } = restart
    const at = this.deps.clock(startedAt, startedAt)
    const continued = wave.continued(projectId, startedAt)
    /** What the state keeps for the Project now: this Wave, or a newer one in its place. A state that does not read says nothing (`unread`). */
    let unread = wave.held === undefined
    const kept = (): HeldWave | undefined => {
      try {
        return wave.held?.().find((each) => each.projectId === projectId && each.settled !== true)
      } catch {
        unread = true
        return undefined
      }
    }
    // Counted, and in the state still: worfy went down before it was sent.
    if (continued.some((each) => each >= restart.at) && kept()?.at !== restart.at) return waveOutcome(projectId, 'skipped', 'it was continued after this restart already')
    let refused: string | null = null
    if (startedAt - restart.at >= CONTINUE_WITHIN_MS && !heldBefore) refused = 'worfy restarted more than an hour before it started again'
    else if (restart.until !== undefined && startedAt >= restart.until) refused = 'it was told of the Update longer ago than worfy waits for a Wave'
    else if (continued.length >= CONTINUE_CAP) refused = `worfy continued it ${CONTINUE_CAP} times within the hour already`
    const notContinued = (reason: string): ContinuityOutcome => {
      this.log(`worfy: the Orchestrator of ${projectId} was not continued with ${epic} after the restart at a Wave boundary: ${reason}`)
      return waveOutcome(projectId, 'interrupted', reason)
    }
    if (refused !== null) return notContinued(refused)
    if (kept()?.at !== restart.at) wave.hold?.({ ...restart, until: restart.until ?? restart.at + CONTINUE_WITHIN_MS })

    /** Why it does not go now; null when it may. */
    const waveStops = (): string | null => {
      if (this.deps.untouched?.(projectId, null, null) === false) return WORKED_REASON
      // A newer one took its place, or the next Update became ready since and waits to restart: its restart tells the Orchestrator to go on.
      if (kept()?.at !== restart.at && !unread) return WAVE_GONE_REASON
      // One the pause held, and a Run with a claim on its Orchestrator by now; one not known yet, or not decided on, is waited for.
      const claim = heldBefore ? this.claim(projectId) : 'none'
      if (claim === 'owns') return 'an Autopilot run owns the Orchestrator'
      return this.paused(projectId) ? PAUSED_REASON : (claimHolds(claim) ?? this.behind(projectId))
    }
    let stop = waveStops()
    const brief = stop === null ? await wave.brief(projectId, epic) : null
    stop ??= waveStops()
    if (stop === null) {
      // Counted before it starts, as for a record.
      wave.note(projectId, startedAt)
      let sent = false
      try {
        const session = await this.deps.orchestrator(projectId)
        stop = waveStops()
        if (stop === null) {
          // The Epic's name goes to the agent unmasked (worfy-prompt-privacy 03): `continue <epic>` and `wave-brief <epic>`.
          session.keepUnmasked?.([epic])
          session.send(waveContinueText({ version: restart.version, failed: restart.failed === true, epic, brief }), [], { own: true })
          // Gone, and only now: it went past the queue, straight to the agent (waveStops).
          sent = true
          wave.release?.(projectId)
          session.notice(`worfy: ${restart.failed === true ? 'not updated' : 'updated'} to ${restart.version} at ${at} (Wave boundary), sent "continue ${epic}"`, { at: startedAt, words: at })
          return waveOutcome(projectId, 'continued', null)
        }
      } finally {
        // It did not go: it is not to count.
        if (!sent) wave.forget?.(projectId, startedAt)
      }
    }
    if (stop === WORKED_REASON || stop === WAVE_GONE_REASON) return waveOutcome(projectId, 'skipped', stop)
    if (HELD_REASONS.has(stop)) {
      const again = (): Promise<ContinuityOutcome> => {
        // What the state keeps by then: a newer Update may have taken this one's place, or taken the Project into its wait.
        const now = kept() ?? (unread ? restart : undefined)
        if (now === undefined) return Promise.resolve(waveOutcome(projectId, 'skipped', WAVE_GONE_REASON))
        const same = now.at === restart.at && now.version === restart.version
        return this.oneWave(wave, same ? restart : now, Math.max(startedAt, now.at), heldBefore || !same)
      }
      this.held.push({ projectId, nodeId: '', kind: 'orchestrator', sessionId: null, queue: null, again })
      // In time until now: from here on the pause is not its age.
      wave.hold?.({ ...restart, until: undefined })
      this.queueChanged(projectId)
    }
    return notContinued(stop)
  }

  /**
   * Decides on one record; `lifted`: the second time, after the lift of the pause that held it.
   */
  private async one(project: ContinuityProject, record: LiveSession, startedAt: number, updatedAt: number | null, { lifted = false }: { lifted?: boolean } = {}): Promise<ContinuityOutcome> {
    const done = (outcome: ContinuityOutcome['outcome'], reason: string | null): ContinuityOutcome => ({ projectId: project.id, nodeId: record.nodeId, kind: record.kind, outcome, reason })
    // 1. A Run's Session: the Run continues it (ticket 06).
    if (record.runId !== null) return done('skipped', `the Run ${record.runId} owns it`)
    // Its queue held the word of an Update alone (without).
    if (record.kind === 'orchestrator' && !inTurn(record) && entriesOf(record) === 0) return done('skipped', 'it waits for nothing')
    const sessionId = record.vendorSessionId
    const queue = queueEntries(record.queue)
    const at = this.deps.clock(startedAt, startedAt)
    const cause = restartCause(updatedAt, record.lastEventAt, startedAt)
    const time: NoticeTime = { at: startedAt, words: at }
    const said = cause === 'update' ? `worfy: restarted at ${at} (update)` : `worfy: restarted at ${at}`
    /** The queue of `from` as it waits for its Orchestrator; null without one. */
    const waitingOf = (from: LiveSession): WaitingQueue | null =>
      from.kind !== 'orchestrator' || entriesOf(from) === 0
        ? null
        : { project, record: from, delivery: { text: null, queue: { ...queueEntries(from.queue), paused: true }, before: [], after: [`${said}; the queue is back, held`], time } }
    /** An Orchestrator that did not open at a start, or refused its queue, keeps it waiting (at a lift: resume()). */
    const keepWaiting = (): void => {
      const back = waitingOf(record)
      if (back !== null) this.keepQueue(back)
    }
    /** Why the turn cut off is not continued: its Session worked since this start. At a lift resume() has asked (untouched). */
    const workedSince = (): string | null => {
      if (lifted || this.deps.worked?.(project.id, record.nodeId) !== true) return null
      return record.kind === 'orchestrator' && sessionId !== null && this.deps.replaced?.(project.id, sessionId) === true ? REPLACED_REASON : WORKED_REASON
    }
    /** The Session Node keeps the chip, and its Continue gives the queue alone, held: nothing is sent. */
    const queueKept = (reason: string): ContinuityOutcome => {
      this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${reason}`)
      const delivery = queueAlone({ text: null, queue, before: [], after: [] }, [`worfy: not continued: ${reason}`])
      this.deps.interrupted(project.id, record.nodeId, { at: startedAt, reason, sessionId, delivery })
      return done('interrupted', reason)
    }
    // Nothing to resume without a session: an Orchestrator gets its queue alone, as one that waited; a Node keeps it.
    if (queueOnly(record) || (sessionId === null && record.kind === 'orchestrator')) {
      const unnamed = queueOnly(record) ? null : UNNAMED_REASON
      const back = waitingOf(record)
      if (back === null) return done('skipped', unnamed)
      if (this.paused(project.id)) {
        this.keepQueue(back)
        return done('interrupted', PAUSED_REASON)
      }
      const reason = (await this.giveBack(back)) ?? unnamed
      return reason === null ? done('continued', null) : done('interrupted', reason)
    }
    if (sessionId === null) return queueKept(UNNAMED_REASON)
    // A Node that names another session than the one cut off: resuming either could send the message to the wrong
    // session. The Node keeps the chip; Continue resumes its own session and sends nothing, its queue held.
    const kept = record.kind === 'session-node' ? this.deps.keptSession(project.id, record.nodeId) : null
    if (kept !== null && kept !== sessionId) return queueKept(`its Node names the session ${kept}, not ${sessionId} that the restart cut off`)

    let worked = workedSince()
    let reason = worked
    let text: string | null = null
    // 2. The unknown side effects, over the cut-off turn alone, read before the resume.
    if (reason === null && inTurn(record)) {
      const cut = await cutOffTurnCheck(this.deps, project, record, at, cause)
      if (cut.wroteSince) reason = worked = WORKED_REASON
      else ({ reason, text } = cut)
    }
    // 3. The hour and the cap.
    reason ??= hourAndCap(record, startedAt)
    // 4. The pause of the Project, before the previous process is waited for or stopped, and once more after the wait,
    // right before the Session starts; between the two, the previous process of the Session.
    let held = reason === null && this.paused(project.id)
    if (reason === null && !held) {
      reason = await previousGone(this.deps, record, project)
      held = reason === null && this.paused(project.id)
    }
    if (held) reason = PAUSED_REASON
    // What the pause held, and a Run with a claim on its Orchestrator by now; one not known yet, or not decided on, is waited for.
    const claim = reason === null && record.kind === 'orchestrator' && (lifted || record.paused === true) ? this.claim(project.id) : 'none'
    if (claim === 'owns') reason = RUN_TOOK_REASON
    const waits = claimHolds(claim)
    if (waits !== null) {
      held = true
      reason = waits
    }
    // At a lift resume() has asked (untouched).
    if (reason === null && !lifted && record.kind === 'orchestrator' && this.deps.replaced?.(project.id, sessionId) === true) reason = REPLACED_REASON
    // Asked again: the checks take a moment.
    worked = workedSince() ?? worked
    if (worked !== null) {
      reason = worked
      held = false
    }
    if (worked !== null && record.kind === 'session-node') {
      // Its queue is all a later start gives, and nothing without one: work in a terminal is known from this record alone.
      this.deps.keep?.(project.id, record.nodeId, true)
      return queueKept(worked)
    }

    const after = [text === null ? `${said}; the queue is back` : `${said}, sent "continue"`]
    /** The Session Node keeps the chip, and its Continue gives the message and the queue as they were. */
    const chip = (why: string): void => {
      if (record.kind !== 'session-node') return
      const delivery: RestartDelivery = { text, queue, before: [`worfy: not continued: ${why}`], after, time }
      this.deps.interrupted(project.id, record.nodeId, { at: startedAt, reason: why, sessionId, delivery })
    }
    if (reason !== null) {
      this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${reason}`)
      if (held) {
        this.held.push({
          projectId: project.id,
          nodeId: record.nodeId,
          kind: record.kind,
          sessionId,
          queue: waitingOf(record),
          again: () => this.one(project, record, startedAt, updatedAt, { lifted: true }),
          failed: chip,
        })
        this.deps.hold?.(project.id, record)
      }
      // After the hold: a Session started by hand that runs takes the queue at once, and nothing waits any more.
      chip(reason)
      if (!held && !lifted) {
        // No message goes to an Orchestrator, but its queue is not lost: back now, held, or at the next occasion.
        const back = waitingOf(record)
        if (back !== null && this.paused(project.id)) this.keepQueue(back)
        else if (back !== null) await this.giveBack(back)
      }
      return done('interrupted', reason)
    }

    // 5. The continuation, counted against the cap before it starts.
    for (const continued of record.continuedAt) this.deps.noteContinued(record.nodeId, continued)
    const countedAt = lifted ? this.deps.now() : startedAt
    this.deps.noteContinued(record.nodeId, countedAt)
    if (record.kind === 'session-node') {
      let session: ContinuedSession
      try {
        session = await this.deps.node(project.id, record.nodeId, sessionId)
      } catch (error) {
        this.deps.notContinued?.(record.nodeId, countedAt)
        // At a lift resume() marks the Node (Held.failed).
        if (lifted) throw error
        const why = messageOf(error)
        this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${why}`)
        chip(why)
        return done('interrupted', why)
      }
      // A Node the pause held keeps its delivery (interrupted), and its start has just given it.
      const refused = lifted ? null : deliverRestart(session, { text, queue, before: [], after, time })
      if (refused === null) {
        // At once, before the record is written with the same queue twice; at a lift resume() does it.
        if (!lifted) this.deps.release?.(project.id, record.nodeId)
        return done('continued', null)
      }
      this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was started but not continued: ${refused.reason}`)
      // It may have the message: a later start gives the queue alone.
      this.deps.keep?.(project.id, record.nodeId, true)
      this.deps.interrupted(project.id, record.nodeId, { at: startedAt, reason: refused.reason, sessionId, delivery: refused.rest })
      return done('interrupted', refused.reason)
    }
    let session: ContinuedSession
    try {
      session = await this.deps.orchestrator(project.id)
    } catch (error) {
      this.deps.notContinued?.(record.nodeId, countedAt)
      if (!lifted) keepWaiting()
      throw error
    }
    // Asked of the open one too: a closed Orchestrator starts a new session when its Project names another Vendor or
    // account by now, and what was cut off, and queued, belongs to the session before it (worfy-polish ticket 447).
    if (this.deps.replaced?.(project.id, sessionId) === true) {
      this.deps.notContinued?.(record.nodeId, countedAt)
      this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${REPLACED_REASON}`)
      // At a lift resume() gives the queue back.
      const back = lifted ? null : waitingOf(record)
      if (back !== null) await this.giveBack(back)
      return done('interrupted', REPLACED_REASON)
    }
    const refused = deliverRestart(session, { text, queue, before: [], after, time })
    if (refused !== null) {
      this.log(`worfy: the Orchestrator of ${project.id} was opened but not continued: ${refused.reason}`)
      if (!lifted) keepWaiting()
      return done('interrupted', refused.reason)
    }
    // At once, before the record is written with the same queue twice.
    this.deps.release?.(project.id, record.nodeId)
    return done('continued', null)
  }

  private log(line: string): void {
    logTo(this.deps, line)
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const logTo = (deps: Pick<ContinuityDeps, 'log'>, line: string): void => (deps.log ?? ((text) => console.warn(`[continuity] ${text}`)))(line)

/** What the checks of a Session cut off in a turn read and do on the machine: its transcript, its previous process. */
export type RestartCheckDeps = Pick<ContinuityDeps, 'transcript' | 'previous' | 'exited' | 'kill' | 'exitWaitMs' | 'killExitMs' | 'log'>

/**
 * Step 2: the unknown side effects of the turn the restart cut off, read before the resume, and the message the Session
 * goes on with (restartText). `reason` says why it does not go on by itself; null when its calls hold nothing.
 * `wroteSince`: the last turn is not the one the restart cut off (personWroteSince), so neither tells of that one.
 */
async function cutOffTurnCheck(deps: Pick<ContinuityDeps, 'transcript'>, project: ContinuityProject, record: LiveSession, at: string, cause: RestartCause): Promise<{ reason: string | null; text: string; wroteSince: boolean }> {
  const transcript = await deps.transcript(project, record)
  if (transcript === null) return { reason: 'its transcript could not be read, so its last commands are not known', text: restartText({ at, cause, subagents: [] }), wroteSince: false }
  const cut = cutOffTurn(transcript.entries)
  const subagents = interruptedSubagents(transcript.subagents, transcript.since === undefined ? cut.since : transcript.since)
  const found = unknownSideEffects({ session: record, events: cut.events, subagents, workflow: undefined })
  return { reason: hasCalls(found) ? `${callsText(found)} may or may not have run` : null, text: restartText({ at, cause, subagents: restartSubagents(subagents) }), wroteSince: personWroteSince(transcript, record.lastEventAt) }
}

/** Step 3: why the hour or the cap (continuityRule) keeps the Session from going on by itself; null when neither does. */
function hourAndCap(record: LiveSession, startedAt: number): string | null {
  const rule = continuityRule(record, startedAt)
  // A record a start before this one held for the pause was within the hour then: the pause is not its age.
  if (rule === 'too-old' && record.paused !== true) return 'it was cut off more than an hour before worfy started again'
  if (rule === 'cap') return `worfy continued it ${CONTINUE_CAP} times within the hour already`
  return null
}

/** Step 4: null once no previous process of the Session runs (an orphan waited for, then killed); else why it is not continued. */
async function previousGone(deps: PreviousDeps, record: LiveSession, project: ContinuityProject): Promise<string | null> {
  const previous = await deps.previous(project, record)
  return previous === null ? null : oneGone(deps, record, previous)
}

type PreviousDeps = Omit<RestartCheckDeps, 'transcript'>

/** How many previous processes of one Session allPreviousGone stops: more than a person and worfy ever leave. */
const PREVIOUS_MAX = 5

/**
 * As previousGone, for all of them: `previous` names one at a time, and after an orphan is stopped the Session may run in
 * a terminal of the person still. For what must touch nothing while any runs (the clean-up of a scheduled run's worktree).
 */
export async function allPreviousGone(deps: PreviousDeps, record: LiveSession, project: ContinuityProject): Promise<string | null> {
  for (let n = 0; n < PREVIOUS_MAX; n++) {
    const previous = await deps.previous(project, record)
    if (previous === null) return null
    const reason = await oneGone(deps, record, previous)
    if (reason !== null) return reason
  }
  return 'its previous processes keep coming'
}

/** Null once `previous` runs no more; else why it does. */
async function oneGone(deps: PreviousDeps, record: LiveSession, previous: NonNullable<Awaited<ReturnType<PreviousDeps['previous']>>>): Promise<string | null> {
  if (!previous.orphan) return `it runs in another program (pid ${previous.pid})`
  logTo(deps, `worfy: waiting for the previous process of the Session of ${record.nodeId} (pid ${previous.pid}) to exit`)
  if (await deps.exited(previous, deps.exitWaitMs ?? EXIT_WAIT_MS)) return null
  try {
    deps.kill(previous)
  } catch (error) {
    logTo(deps, `worfy: could not stop the previous process (pid ${previous.pid}): ${messageOf(error)}`)
  }
  if (await deps.exited(previous, deps.killExitMs ?? KILL_EXIT_MS)) return null
  return `its previous Claude Code process (pid ${previous.pid}) did not exit`
}

/**
 * The checks of ADR-0108 for the Session of a scheduled run a restart cut off (worfy-schedules ticket 16): steps 2–4 of
 * a person's Session in Continuity.one, in its order — the unknown side effects of the cut-off turn, the hour and the
 * cap, the previous process gone. The run, not Continuity, continues it (ScheduledRuns.afterRestart), never attended;
 * the scheduler holds a paused Project and the run's 2 hours itself. `record`: the run's line as a record of a Session
 * Node in a turn (runRecord of src/main/schedules/run.ts). Answers the message it goes on with, or why it does not.
 */
export async function runRestartChecks(
  deps: RestartCheckDeps,
  project: ContinuityProject,
  record: LiveSession,
  startedAt: number,
  at: string,
): Promise<{ go: true; text: string } | { go: false; reason: string }> {
  const { reason: calls, text } = await cutOffTurnCheck(deps, project, record, at, null)
  const reason = calls ?? hourAndCap(record, startedAt) ?? (await previousGone(deps, record, project))
  return reason === null ? { go: true, text } : { go: false, reason }
}

/** The Windows PowerShell script of processListing: every process with its parent and its start, as JSON. */
export const PROCESS_PARENTS_SCRIPT =
  "Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, @{ Name = 'CreationDate'; Expression = { if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } } } | ConvertTo-Json -Compress"

/** Runs a program and answers its stdout; rejects when it fails. */
export type RunProgram = (file: string, args: readonly string[], options: { timeout: number; windowsHide: boolean }) => Promise<string>

/** The listing parentState reads: `ps -axo pid=,ppid=` on macOS and Linux, Win32_Process through Windows PowerShell on Windows. */
export async function processListing(platform: NodeJS.Platform, run: RunProgram, systemRoot: string | undefined = process.env.SystemRoot): Promise<string> {
  if (platform !== 'win32') return run('ps', ['-axo', 'pid=,ppid='], { timeout: 10_000, windowsHide: true })
  const root = systemRoot !== undefined && /^[A-Za-z]:[\\/]/u.test(systemRoot) ? systemRoot : 'C:\\Windows'
  return run(`${root.replace(/[\\/]$/u, '')}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', PROCESS_PARENTS_SCRIPT], {
    timeout: 30_000,
    windowsHide: true,
  })
}

/** Lists a folder's names; none when it is not there. */
export type ListNames = (dir: string) => Promise<string[]>
/** The lines of a file, a torn last line left out. */
export type ReadLines = (file: string) => Promise<string[]>
/**
 * The last lines of a file, read back from its end window by window until `enough` says a window (its lines, oldest
 * first) holds what is needed, or the file's start; a bound may stop keeping the lines before (`whole` false), the
 * search for the window going on. With `bound` the read ends once that many bytes are read instead, `enough` not held:
 * `whole` false, `found` null. `found` — that window's lines, null when none held it; `bytes` — how many were read;
 * null — the file could not be read (src/main/claude-home/tail.ts, lastLinesOf).
 */
export type ReadLastLines = (
  file: string,
  enough: (window: readonly string[]) => boolean,
  bound?: number,
) => Promise<{ lines: string[]; whole: boolean; found: readonly string[] | null; bytes: number } | null>
/** When a file was last written, in ms; null when it is not there. */
export type ModifiedAt = (file: string) => Promise<number | null>

/**
 * How much earlier than the start of the cut-off turn a Subagent's file may have been last written and still be read:
 * the time a record carries is taken before its line is written, and the file's time is the disk's.
 */
export const SUBAGENT_WRITTEN_MARGIN_MS = 60_000

/** How many bytes of its Subagents' transcripts claudeTranscript reads back to their start, all of them together. */
export const SUBAGENTS_MAX_BYTES = 64 * 1024 * 1024

/**
 * A Claude Code Session's transcript and the transcripts of its Subagents, read only: `<session>.jsonl` (found by
 * `transcriptPath`, as Resume finds it), `<session>/subagents/agent-<id>.jsonl` next to it and the agents of its workflow
 * scripts (subagentTranscripts). Such an agent ends with no `end_turn` in its transcript (ADR-0035), so its run's
 * `journal.jsonl` says whether it ended; one that did is left out.
 *
 * With `read.last` only the end of the Session's transcript is kept, back to the start of the turn the restart cut
 * off (cutOffTurn); with `read.modifiedAt` a Subagent whose file was last written before that turn is not read: it
 * cannot be one the restart cut off (interruptedSubagents); one whose records carry no time is left out then too, which
 * a whole read would count. Without the turn's start (none in the file) every Subagent is read. A long Session —
 * hundreds of MB and thousands of Subagents — read whole held more than the main process's heap, and worfy crashed at
 * every start that checked it. A turn longer than the bound of `read.last` keeps only its end, its start still found,
 * and given as `since`.
 *
 * With `read.last` a Subagent is read from its end too: one whose last window shows it ended, or quiet since before
 * the turn, is read no further; one the restart may have cut off is read back to its start (its task names its
 * Ticket), out of `read.subagentBytes` (SUBAGENTS_MAX_BYTES) shared by them all. A Subagent past that budget, or whose
 * file could not be read, makes the whole transcript unreadable (null): its calls are not known, and it is never taken
 * for one that ended.
 */
export async function claudeTranscript(
  transcriptPath: () => Promise<string | null>,
  read: {
    lines: ReadLines
    names: ListNames
    parse: (lines: readonly string[]) => TranscriptEntry[]
    last?: ReadLastLines
    modifiedAt?: ModifiedAt
    subagentBytes?: number
  },
): Promise<SessionTranscript | null> {
  const path = await transcriptPath()
  if (path === null) return null
  let entries: TranscriptEntry[]
  let since: number | null
  if (read.last === undefined) {
    entries = read.parse(await read.lines(path))
    since = cutOffTurn(entries).since
  } else {
    const holdsTurnStart = (lines: readonly string[]): boolean => read.parse(lines).some((entry) => !entry.sidechain && startsTurn(entry.event))
    const last = await read.last(path, holdsTurnStart)
    if (last === null) return null
    entries = read.parse(last.lines)
    // The turn's start from the window that held it: past the bound it is not among the lines kept.
    since = last.found === null ? null : cutOffTurn(read.parse(last.found)).since
  }
  const subagents: SubagentLines[] = []
  const ended = endedInWorkflow(read.lines)
  let budget = read.subagentBytes ?? SUBAGENTS_MAX_BYTES
  for (const subagent of await subagentTranscripts(path, read.names)) {
    const { agentId, file } = subagent
    if (since !== null && read.modifiedAt !== undefined) {
      const modified = await read.modifiedAt(file)
      if (modified !== null && modified < since - SUBAGENT_WRITTEN_MARGIN_MS) continue
    }
    if (await ended(subagent)) continue
    if (read.last === undefined) {
      subagents.push({ agentId, lines: await read.lines(file) })
      continue
    }
    // Only the last window can tell one not cut off: an older one may hold an end the Subagent went on from.
    let newest = true
    const settled = (window: readonly string[]): boolean => {
      const first = newest
      newest = false
      return first && notCutOff(agentId, window, since)
    }
    const last = await read.last(file, settled, budget)
    if (last === null || (last.found === null && !last.whole)) return null
    if (last.found !== null) continue
    budget = Math.max(0, budget - last.bytes)
    subagents.push({ agentId, lines: last.lines })
  }
  return { entries, subagents, since }
}

