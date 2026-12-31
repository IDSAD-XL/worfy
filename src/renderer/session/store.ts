// The events of every live Session in the renderer, by Session id: one subscription to
// `agent.event` (src/shared/ipc/agent.ts) serves every Session view. The store keeps worfy's own
// events (src/shared/agent/events.ts) as they came, with these adjustments:
//
// - a `renamed` event moves what was kept under the Session's temporary id to its new id. The new id
//   may already have a log: a Session started again with `resume` (the Orchestrator given back by
//   Autopilot, a resumed Session Node) is `pending-…` until its first system/init, then goes back
//   to the id of its SDK session, whose earlier turns the store kept. The log the store opened first
//   holds the older events and goes first, so a message sent under the temporary id stands after
//   those turns, not above them (worfy-polish ticket 123);
// - consecutive `delta` events of one block are joined into one, so a long answer is not
//   thousands of events. The deltas of one animation frame are one update of the store (worfy-perf ticket 06):
//   each waits for the next frame — HOLD_DELTAS_MS at the longest, for a window that draws none. Any other
//   event of the same Session is taken at once, in one update with the deltas that came before it, so no
//   reader sees it before them;
// - the user's own message is not an event of Claude Code: main reports it with a `prompt` event
//   when it gives the message to Claude Code (at once, or out of the queue after a turn), and the
//   store keeps it as a `notice` of kind `user`, the way a parsed transcript file has it (ticket
//   14). Should Claude Code echo the message back, the echo is dropped. A message that was not
//   sent never gets a `prompt`, so there is nothing to take back;
// - `queue` and `settings` events are not part of the transcript: the store keeps only the latest
//   of each (ticket 19), and asks main for both (`agent.controls`) when a view needs them before
//   any arrived; an ask that failed goes again (useSessionControls, worfy-polish ticket 448);
// - a `context` event (how full the context window is, worfy-polish ticket 23) is not part of the
//   transcript either: the store keeps the latest, for the meter under the input field;
// - a `settings` event that changes the model is a pick in the picker: the store keeps it as
//   `modelPick` until the next `init` says which model the Session runs, so the Session view's
//   header does not show the model before the pick as the current one (worfy-week ticket 12);
// - a `narration` event (the live summary of a Product Session's turn, worfy-product-session ticket 32) is
//   not part of the transcript: the store keeps the latest lines, and a new message (`prompt`) or the end
//   of the turn (`result`) drops them;
// - an `mcp` event (the Session's MCP servers, worfy-mcp-live ticket 04) is not part of the transcript
//   either: the store keeps the latest rows, for the chip of the Session header (McpChip.tsx), and asks
//   main for them (`agent.mcp`) when a view needs them before any arrived;
// - a `quiet` event (since when the running turn has gone without a sign of life, worfy-stuck-agents
//   ticket 03) is not part of the transcript either: the store keeps the latest `quietSince`, for the chip
//   and the hint line of a quiet turn (ticket 06), and takes main's from `agent.controls` when none came.
//   A state other than `busy` ends the quiet; main says it again when the turn is still quiet;
// - a `background_tasks` event (the Session's live background tasks) is not part of the transcript either: the store
//   keeps the latest list, for the question before an Interrupt (useInterruptQuestion.tsx, worfy-polish ticket 561), which
//   asks main for it (`agent.controls`) at each press;
// - a `cache` event (what Claude Code's hooks told of the prompt cache, worfy-limits-ledger ticket 11) is not part of
//   the transcript either: the store keeps the latest, for the lines before a cache loss (cache-lines.ts), until the
//   next `result` — the response that came after it — spends it. The cache lifetime it named stays past that
//   `result` (`cacheLifetime`), and `resultAt` marks each live `result`, so the lines ask the ledger again;
// - the events of a Subagent (`parentToolUseId` set: its calls, their answers, its text) are not part of the main
//   thread: each Subagent keeps its own short list of its latest ones (`steps`, worfy-agent-activity ticket 05), so
//   however many steps Subagents take, they push no event of the main thread out of the window of KEEP_EVENTS. A
//   Subagent's own Agent and Workflow calls and their answers go to the main list as well: the Subagent tree reads them
//   there (src/shared/transcript/subagents.ts, subagentSignals). The list goes when its Subagent's task finished, and
//   every list when the Session closed or stopped with an error. While a Sequence view of the Session is open
//   (holdSubagentSteps, worfy-agent-turn ticket 06) the lists keep every step of the turn, KEEP_TURN_STEPS in all, and
//   a finished Subagent's list stays; once the last view lets go, they are cut back as above.
//
// - an `auto_approval` event (what Auto-approval All let through, worfy-polish ticket 497) is not part of the transcript
//   either: the store keeps the ids of the approved calls beside the events (`approved`), the main thread's and each
//   Subagent's apart, for the marks on their rows. Every call may have one, so in the list they would halve the history
//   kept of a Session, and a wave of Subagents would push the main thread out of it. One event goes to the list all the
//   same: the approval of a Product Session's write outside its folder (`productWrite`), which that chat draws as a line
//   of its own. A decision of the policy (On, Shadow) is the Journal's: the store keeps nothing of it.
// - a Session that closed or stopped with an error keeps its log while a view reads it; of those nobody reads, the last
//   KEEP_ENDED_LOGS to end keep theirs (worfy-polish ticket 520). One opened after that is read from its transcript, as
//   in a window that reloaded. A log with what no transcript has stays: messages that wait in the queue, or a message
//   no turn of the agent began with (onlyInLog).
//
// Nothing here is saved: the transcript file is the record of the Session (ADR 0002, ADR 0005).
// A view of a Session that has a transcript — a resumed one, the Orchestrator after a restart —
// shows the transcript's events first and these after them (joinPastAndLive, worfy-daily ticket 22).
//
// A reader takes the logs of the Sessions it names, by id (useSessions), and only a change of one of those wakes it.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { typedText } from '../../shared/agent/attachments'
import type { BackgroundTask } from '../../shared/agent/background-tasks'
import type { AgentEvent, AgentEventEnvelope, ContextUsage, QueueSnapshot } from '../../shared/agent/events'
import type { McpServerRow } from '../../shared/agent/mcp-status'
import { sameSettings, type SessionSettings } from '../../shared/agent/settings'
import { joinedApprovals, NO_APPROVALS, withApproval, type ApprovedCalls } from '../../shared/chat/approved-calls'
import { withoutModelLine } from '../../shared/masking/model-line'
import { INTERRUPT_NOTICE } from '../../shared/transcript/parse'
import { AGENT_TOOLS, WORKFLOW_TOOL } from '../../shared/transcript/subagents'
import type { CacheLifetime } from '../../shared/usage/cache-loss'
import { invoke, subscribe } from '../ipc'
import { dropPicks } from '../project-panel/ask-drafts'
import { quietMinutes } from './format'
import { draftMaskingRenamed } from './drafts'
import { pollsRenamed } from '../polls/poll-store'
import { isTemporaryId, quotesRenamed } from './quote-store'
import { sideQuestionsRenamed } from './side-questions'
import { detailedRenamed } from './transcript-view'

/** Events kept per Session; older ones are dropped first. */
export const KEEP_EVENTS = 5000

/** Events kept of each Subagent's steps (SessionLog.steps); older ones are dropped first. */
export const KEEP_SUBAGENT_EVENTS = 100

/**
 * Subagents whose steps a Session keeps at most (SessionLog.steps): the one that stepped longest ago goes first. A
 * Subagent of a Codex Subagent sends no end; its list goes by this cap, or when its tree says it ended
 * (dropSubagentSteps).
 */
export const KEEP_SUBAGENT_LISTS = 20

/**
 * Events of the Subagents' steps a Session keeps in all while a Sequence view holds them (holdSubagentSteps,
 * worfy-agent-turn ticket 06): every step of the running turn, of any number of Subagents, finished ones included, up
 * to this many — then the oldest steps of the Subagent that stepped longest ago go first. The largest turn measured had
 * more than 11 000 events with its Subagents' steps (.scratch/worfy-agent-turn/spec.md, the risk of size).
 */
export const KEEP_TURN_STEPS = 10_000

/**
 * Logs kept of the Sessions that ended (closed, or stopped with an error) and that no view reads: those that ended last.
 * Their transcript files hold the others.
 */
export const KEEP_ENDED_LOGS = 10

/**
 * How long a `delta` waits at the longest for the animation frame that brings it: a hidden window, or one another
 * covers, draws no frame (and a hidden window may run the timer up to a second late).
 */
export const HOLD_DELTAS_MS = 100

/** A `cache` event: what Claude Code's hooks told of the prompt cache (worfy-limits-ledger ticket 11). */
export type CacheEvent = Extract<AgentEvent, { type: 'cache' }>

export interface SessionLog {
  events: readonly AgentEvent[]
  /**
   * How many of this Session's events were dropped before `events[0]` (KEEP_EVENTS): the position
   * of `events[0]` in the whole Session. Transcript rows are keyed by that position, so dropping
   * old events does not rebuild every row.
   */
  first: number
  /**
   * The latest events of each Subagent, by the id its events carry in `parentToolUseId` (a Claude Code Subagent's
   * Agent call, a Codex Subagent's thread), oldest first, KEEP_SUBAGENT_EVENTS at most each. Absent: none came.
   */
  steps?: SubagentSteps
  /** The calls Auto-approval All let through; absent: none. */
  approved?: ApprovedCalls
  /** The last event the log took was a Subagent's: a delta of the main thread after it opens a block of its own. */
  afterStep?: boolean
  /** The last message the user sent and Claude Code has not echoed yet. */
  echo: string | null
  /** The Session's message queue; null until main reported it. */
  queue: QueueSnapshot | null
  /** The Session's model, effort and permission mode as worfy set them; null until main reported them. */
  settings: SessionSettings | null
  /**
   * The model picked since the last `init` (null in `model`: Claude Code's default); null when no
   * pick waits for an `init` to confirm it. The first report of the settings is no pick.
   */
  modelPick: { model: string | null } | null
  /**
   * The permission mode of `settings` was given to the Session since it last named the mode it runs in (`init`, `status`):
   * what it named is over. False or absent: the Session may have left the picked mode by itself (worfy-polish ticket 559).
   */
  modeGiven?: boolean
  /** How full the context window is, by the last `context` event; null: no data. */
  context: ContextUsage | null
  /** The live summary of the running turn, by the last `narration` event: its lines, oldest first, and the number of the first; absent: none. */
  narration?: NarrationLines
  /**
   * The Session's MCP servers, by the last `mcp` event or the answer of `agent.mcp`, and when they came
   * (Date.now()); null in `servers`: main has no data. Absent: nothing came yet.
   */
  mcp?: SessionMcp
  /** Since when the running turn has been quiet, by the last `quiet` event or `agent.controls`; null: it is not. Absent: nothing came yet. */
  quietSince?: number | null
  /** The Session's live background tasks, by the last `background_tasks` event or `agent.controls`. Absent: nothing came yet, or an older main does not say. */
  backgroundTasks?: readonly BackgroundTask[]
  /** Whether a turn of the Session runs or waits for an answer, by the last `state` event or `agent.controls`. Absent: nothing came yet, or an older main does not say. */
  turn?: boolean
  /**
   * Whether main restarts the Session when a person asks (`agent.restart`), by the last `agent.controls`. `without-tasks`: an
   * older main, which takes no yes to the end of background tasks and refuses while any lives. Absent: it did not say.
   */
  restarts?: boolean | 'without-tasks'
  /** What the last `cache` event told, while no `result` came after it; absent or null: nothing. */
  cache?: CacheEvent | null
  /** The cache lifetime the last `cache` event that named one gave; it outlives the `result` after it. Absent: none named. */
  cacheLifetime?: CacheLifetime
  /** When the last `result` that came live arrived (its `at`); the lines before a cache loss ask the ledger again after it. */
  resultAt?: number
  /**
   * When the store opened this log, counted over every log it opened: which of two logs `renamed` joins is
   * older. Absent: 0, the oldest — so is a log `renamed` joined, which holds the older of the two.
   */
  opened?: number
}

/** The MCP servers of a Session as the store keeps them (SessionLog.mcp). */
export interface SessionMcp {
  servers: readonly McpServerRow[] | null
  at: number
}

/** The logs of Sessions, by Session id. */
export type SessionLogs = Readonly<Record<string, SessionLog>>

/** The latest events of each Subagent of a Session, by the id of its thread of steps (SessionLog.steps). */
export type SubagentSteps = Readonly<Record<string, readonly AgentEvent[]>>

interface LogsStore {
  logs: SessionLogs
}

const EMPTY: readonly AgentEvent[] = []
/** The live summary's lines, oldest first, and the number of the first among the turn's lines (Narration.tsx). */
export interface NarrationLines {
  lines: readonly string[]
  first: number
}

/** The permission mode the Session runs in, as `event` names it; null when it names none. */
export const namedMode = (event: AgentEvent): string | null => (event.type === 'init' || event.type === 'status' ? event.permissionMode || null : null)

const NO_NARRATION: NarrationLines = { lines: [], first: 0 }
const EMPTY_LOG: SessionLog = { events: EMPTY, first: 0, echo: null, queue: null, settings: null, modelPick: null, context: null }

export const useSessionLogs = create<LogsStore>(() => ({ logs: {} }))

/** Keeps the newest KEEP_EVENTS events and counts the dropped ones into `first`. */
function capped(events: readonly AgentEvent[], first: number): Pick<SessionLog, 'events' | 'first'> {
  const over = events.length - KEEP_EVENTS
  return over > 0 ? { events: events.slice(over), first: first + over } : { events, first }
}

type DeltaEvent = Extract<AgentEvent, { type: 'delta' }>

/** The block `last` with `event` joined to it, when they are deltas of one block; null when not. */
function joined(last: AgentEvent | undefined, event: AgentEvent): DeltaEvent | null {
  if (event.type !== 'delta' || last?.type !== 'delta' || last.kind !== event.kind || last.parentToolUseId !== event.parentToolUseId) return null
  return { ...last, text: last.text + event.text }
}

type Appended = Pick<SessionLog, 'events' | 'first' | 'steps' | 'afterStep'>

/** The Subagent whose event `event` is, by the id its steps carry; null for an event of the main thread. */
const stepOwner = (event: AgentEvent): string | null => ('parentToolUseId' in event ? event.parentToolUseId : null)

/** Whether a Subagent's event, after its kept events `own`, is one the Subagent tree reads: its Agent or Workflow call, or that call's answer. */
function treeSignal(own: readonly AgentEvent[], event: AgentEvent): boolean {
  const opens = (name: string): boolean => AGENT_TOOLS.has(name) || name === WORKFLOW_TOOL
  if (event.type === 'tool_use') return opens(event.name)
  return event.type === 'tool_result' && own.some((each) => each.type === 'tool_use' && each.id === event.toolUseId && opens(each.name))
}

// ── the steps a Sequence view holds (worfy-agent-turn ticket 06) ────────────

/** How many Sequence views hold the Subagents' steps of each Session (holdSubagentSteps). */
const stepHolds = new Map<string, number>()
/**
 * The lists a held Session would have let go — their Subagent finished, their tree says it ended, the Session ended —,
 * by Session: they go once it is let go. A store of its own, so a view reads it: a Subagent of a Codex Subagent sends no end, and its
 * kept steps alone would keep its status line (agent-status.ts) after its tree said it ended.
 */
const useHeldEnded = create<{ bySession: Readonly<Record<string, ReadonlySet<string>>> }>(() => ({ bySession: {} }))

const NONE_ENDED: ReadonlySet<string> = new Set()

const isHeld = (sessionId: string): boolean => stepHolds.has(sessionId)

/** Notes that the lists `ids` of a held Session go once it is let go. */
function endWhenLetGo(sessionId: string, ids: readonly string[]): void {
  const before = useHeldEnded.getState().bySession[sessionId] ?? NONE_ENDED
  if (ids.every((id) => before.has(id))) return
  useHeldEnded.setState(({ bySession }) => ({ bySession: { ...bySession, [sessionId]: new Set([...before, ...ids]) } }))
}

/** Forgets that the lists `ids` of a held Session go: their Subagent works again (a Codex one, worfy-polish ticket 601). */
function keepAgain(sessionId: string, ids: readonly (string | null)[]): void {
  const before = useHeldEnded.getState().bySession[sessionId] ?? NONE_ENDED
  if (!ids.some((id) => id !== null && before.has(id))) return
  useHeldEnded.setState(({ bySession }) => ({ bySession: { ...bySession, [sessionId]: new Set([...before].filter((id) => !ids.includes(id))) } }))
}

/** The Subagents of a held Session whose lists stay only while it is held: their Subagent ended. */
export function stepsEndedWhileHeld(sessionId: string): ReadonlySet<string> {
  return useHeldEnded.getState().bySession[sessionId] ?? NONE_ENDED
}

/** stepsEndedWhileHeld, current while the calling component is mounted; none for null. */
export function useStepsEndedWhileHeld(sessionId: string | null): ReadonlySet<string> {
  return useHeldEnded((state) => (sessionId === null ? NONE_ENDED : (state.bySession[sessionId] ?? NONE_ENDED)))
}

/** `steps` with at most KEEP_TURN_STEPS events in all: the oldest of the lists at the front, which stepped longest ago, go first. */
function bounded(steps: Record<string, readonly AgentEvent[]>): Record<string, readonly AgentEvent[]> {
  let over = -KEEP_TURN_STEPS
  for (const id in steps) over += steps[id]!.length
  for (const id of Object.keys(steps)) {
    if (over <= 0) break
    const list = steps[id]!
    if (list.length <= over) {
      over -= list.length
      delete steps[id]
    } else {
      steps[id] = list.slice(over)
      over = 0
    }
  }
  return steps
}

/** A held Session's lists cut back as a Session nobody holds keeps them: no ended one, KEEP_SUBAGENT_LISTS of the latest KEEP_SUBAGENT_EVENTS. */
function cutBack(steps: SubagentSteps, ended: ReadonlySet<string>): SubagentSteps {
  const ids = Object.keys(steps).filter((id) => !ended.has(id))
  const next: Record<string, readonly AgentEvent[]> = {}
  for (const id of ids.slice(Math.max(0, ids.length - KEEP_SUBAGENT_LISTS))) {
    const list = steps[id]!
    next[id] = list.length > KEEP_SUBAGENT_EVENTS ? list.slice(list.length - KEEP_SUBAGENT_EVENTS) : list
  }
  return next
}

/**
 * Holds the Subagents' steps of a Session while a Sequence view shows its turn: every step of each Subagent is kept,
 * KEEP_TURN_STEPS in all, and a finished Subagent's list or the lists of a Session that ended stay. Returns the
 * function that lets go; once the last view let go, the lists are cut back to what a Session nobody holds keeps.
 * A Session with no log yet is held all the same: its steps are kept from the first.
 */
export function holdSubagentSteps(sessionId: string): () => void {
  stepHolds.set(sessionId, (stepHolds.get(sessionId) ?? 0) + 1)
  let holding = true
  return () => {
    if (!holding) return
    holding = false
    const left = (stepHolds.get(sessionId) ?? 1) - 1
    if (left > 0) {
      stepHolds.set(sessionId, left)
      return
    }
    stepHolds.delete(sessionId)
    dropEndedSoon()
    const ended = stepsEndedWhileHeld(sessionId)
    if (ended.size > 0) {
      useHeldEnded.setState(({ bySession }) => {
        const rest = { ...bySession }
        delete rest[sessionId]
        return { bySession: rest }
      })
    }
    if (useSessionLogs.getState().logs[sessionId]?.steps === undefined) return
    useSessionLogs.setState(({ logs }) => {
      const log = logs[sessionId]
      if (log?.steps === undefined) return { logs }
      return { logs: { ...logs, [sessionId]: { ...log, steps: cutBack(log.steps, ended) } } }
    })
  }
}

/**
 * `steps` with the list of `owner` now `list`, last in the order (the Subagent that stepped latest), and no more than
 * KEEP_SUBAGENT_LISTS lists: those at the front, which stepped longest ago, go. Held, every list stays, KEEP_TURN_STEPS
 * events in all.
 */
function withList(steps: SubagentSteps | undefined, owner: string, list: readonly AgentEvent[], held: boolean): SubagentSteps {
  const next: Record<string, readonly AgentEvent[]> = {}
  const others = steps === undefined ? [] : Object.keys(steps).filter((id) => id !== owner)
  for (const id of held ? others : others.slice(Math.max(0, others.length - (KEEP_SUBAGENT_LISTS - 1)))) next[id] = steps![id]!
  next[owner] = list
  return held ? bounded(next) : next
}

/** `log` after one more event; `held`: a Sequence view holds the Session's steps (holdSubagentSteps). */
function append(log: SessionLog, event: AgentEvent, held: boolean): Appended {
  const { events, first } = log
  const owner = stepOwner(event)
  if (owner !== null) {
    const own = log.steps?.[owner] ?? EMPTY
    const block = joined(own[own.length - 1], event)
    const kept = block === null ? [...own, event] : [...own.slice(0, -1), block]
    const steps = withList(log.steps, owner, held || kept.length <= KEEP_SUBAGENT_EVENTS ? kept : kept.slice(kept.length - KEEP_SUBAGENT_EVENTS), held)
    return treeSignal(own, event) ? { ...capped([...events, event], first), steps, afterStep: false } : { events, first, steps, afterStep: true }
  }
  const block = log.afterStep === true ? null : joined(events[events.length - 1], event)
  return { ...(block === null ? capped([...events, event], first) : { events: [...events.slice(0, -1), block], first }), afterStep: false }
}

/**
 * The steps of a Session's Subagents after `event` of the main thread: a finished task's go, and all go once the Session
 * closed or failed — unless a Sequence view holds them: then they go when it lets go.
 */
function stepsAfter(sessionId: string, steps: SubagentSteps | undefined, event: AgentEvent): SubagentSteps | undefined {
  if (steps === undefined) return steps
  const held = isHeld(sessionId)
  if (event.type === 'state' && (event.state === 'closed' || event.state === 'error')) {
    if (!held) return {}
    endWhenLetGo(sessionId, Object.keys(steps))
    return steps
  }
  if (event.type === 'subagent' && event.phase === 'started') keepAgain(sessionId, [event.toolUseId, event.taskId])
  if (event.type !== 'subagent' || event.phase !== 'finished') return steps
  const ids = [event.toolUseId, event.taskId].filter((id): id is string => id !== null && steps[id] !== undefined)
  if (ids.length === 0) return steps
  if (held) {
    endWhenLetGo(sessionId, ids)
    return steps
  }
  const left = { ...steps }
  for (const id of ids) delete left[id]
  return left
}

// ── deltas waiting for the animation frame ──────────────────────────────────

/** The deltas of each Session that wait for the frame, joined by block, oldest first. Only a Session with a log has any. */
const held = new Map<string, DeltaEvent[]>()
let frame: number | null = null
let timer: ReturnType<typeof setTimeout> | null = null

function hold(sessionId: string, event: DeltaEvent): void {
  const deltas = held.get(sessionId)
  const block = joined(deltas?.at(-1), event)
  if (deltas === undefined) held.set(sessionId, [event])
  else if (block === null) deltas.push(event)
  else deltas[deltas.length - 1] = block
  frame ??= requestAnimationFrame(applyHeld)
  timer ??= setTimeout(applyHeld, HOLD_DELTAS_MS)
}

/** `log` of the Session with its held deltas at the end; they are held no more. */
function withHeld(sessionId: string, log: SessionLog): SessionLog {
  const deltas = held.get(sessionId)
  if (deltas === undefined) return log
  held.delete(sessionId)
  const holds = isHeld(sessionId)
  return deltas.reduce<SessionLog>((each, event) => ({ ...each, ...append(each, event, holds) }), log)
}

/** Gives up the frame and the timer once nothing is held. */
function rest(): void {
  if (held.size > 0) return
  if (frame !== null) cancelAnimationFrame(frame)
  if (timer !== null) clearTimeout(timer)
  frame = null
  timer = null
}

/** The frame, or the timer when no frame came: the held deltas of every Session, in one update. */
function applyHeld(): void {
  useSessionLogs.setState(({ logs }) => {
    const next: Record<string, SessionLog> = { ...logs }
    for (const sessionId of [...held.keys()]) {
      const log = logs[sessionId]
      if (log !== undefined) next[sessionId] = withHeld(sessionId, log)
    }
    return { logs: next }
  })
}

// ── readers, by Session ─────────────────────────────────────────────────────

const readers = new Map<string, Set<() => void>>()

useSessionLogs.subscribe(({ logs }, { logs: before }) => {
  // The deltas of a Session whose log went away go with it.
  for (const sessionId of held.keys()) if (logs[sessionId] === undefined) held.delete(sessionId)
  rest()
  for (const [sessionId, listeners] of readers) if (logs[sessionId] !== before[sessionId]) for (const listener of listeners) listener()
})

/** The Sessions with a log whose last state is an end (closed, or stopped with an error), in the order they ended. */
const endedSessions = new Set<string>()
let dropAsked = false

/** Notes a Session's state. */
function noteState(sessionId: string, state: Extract<AgentEvent, { type: 'state' }>['state']): void {
  endedSessions.delete(sessionId)
  if (state !== 'closed' && state !== 'error') return
  endedSessions.add(sessionId)
  dropEndedSoon()
}

/** What the agent itself sends once a turn has begun: from then on the transcript has the message of that turn. */
const FROM_AGENT: ReadonlySet<AgentEvent['type']> = new Set(['init', 'text', 'thinking', 'delta', 'tool_use', 'tool_result'])
const ofAgent = (event: AgentEvent): boolean =>
  FROM_AGENT.has(event.type) || (event.type === 'result' && event.beforeAgent !== true) || (event.type === 'notice' && event.kind === 'user' && INTERRUPT_NOTICE.test(event.text))

/**
 * Whether a log holds what no transcript file has: messages that wait in the queue, or a message no turn began with, and
 * why it did not. A new Session whose agent did not start is one, under an id like any other. A window that reloaded in
 * the middle of a turn never saw its `init`, so any event of the agent tells that the turn began.
 */
function onlyInLog({ events, queue }: SessionLog): boolean {
  if (queue !== null && queue.items.length > 0) return true
  const last = events.findLast((event) => ofAgent(event) || (event.type === 'notice' && event.kind === 'user'))
  return last === undefined || !ofAgent(last)
}

/**
 * Drops the logs of ended Sessions nobody reads but the last KEEP_ENDED_LOGS, once the running code is through: a view
 * that gives way to another in one render lets go of the Session before the other takes it.
 */
function dropEndedSoon(): void {
  if (dropAsked) return
  dropAsked = true
  queueMicrotask(() => {
    dropAsked = false
    const { logs } = useSessionLogs.getState()
    const unread = [...endedSessions].filter((sessionId) => {
      const log = logs[sessionId]
      return !readers.has(sessionId) && !isHeld(sessionId) && (log === undefined || !onlyInLog(log))
    })
    const dropped = unread.slice(0, Math.max(0, unread.length - KEEP_ENDED_LOGS))
    if (dropped.length === 0) return
    useSessionLogs.setState(({ logs }) => {
      const left = { ...logs }
      for (const sessionId of dropped) {
        endedSessions.delete(sessionId)
        delete left[sessionId]
      }
      return { logs: left }
    })
  })
}

/** Calls `listener` when the log of one of `sessionIds` changes, and for no other Session. Returns the function that ends it. */
export function subscribeSessions(sessionIds: readonly string[], listener: () => void): () => void {
  for (const sessionId of sessionIds) {
    const listeners = readers.get(sessionId)
    if (listeners === undefined) readers.set(sessionId, new Set([listener]))
    else listeners.add(listener)
  }
  return () => {
    for (const sessionId of sessionIds) {
      const listeners = readers.get(sessionId)
      listeners?.delete(listener)
      if (listeners?.size === 0) readers.delete(sessionId)
    }
    dropEndedSoon()
  }
}

/**
 * What `read` takes from the logs of `sessionIds`, current while the calling component is mounted. `read` reads no
 * other Session's log, and answers the same value while nothing it reads changed.
 */
export function useSessions<T>(sessionIds: readonly string[], read: (logs: SessionLogs) => T): T {
  useEffect(ensureAgentEvents, [])
  const ids = sessionIds.join('\n')
  const subscribeIds = useCallback((listener: () => void) => subscribeSessions(ids.split('\n'), listener), [ids])
  return useSyncExternalStore(subscribeIds, () => read(useSessionLogs.getState().logs))
}

/** The logs of those of `sessionIds` that have one, by Session id; the same record while none of them changed. */
export function useSessionLogsOf(sessionIds: readonly string[]): SessionLogs {
  return useSessions(
    sessionIds,
    useShallow((logs: SessionLogs) => {
      const own: Record<string, SessionLog> = {}
      for (const id of sessionIds) if (logs[id] !== undefined) own[id] = logs[id]
      return own
    }),
  )
}

/** What `read` takes from the log of one Session; it gets undefined for null, or a Session without a log. */
function useSession<T>(sessionId: string | null, read: (log: SessionLog | undefined) => T): T {
  return useSessions(sessionId === null ? [] : [sessionId], (logs) => read(sessionId === null ? undefined : logs[sessionId]))
}

// ── events ──────────────────────────────────────────────────────────────────

/** How many Session logs the store has opened (SessionLog.opened). */
let openedLogs = 0

/** Changes the log of a Session, its held deltas applied first, in one update. */
function update(sessionId: string, change: (log: SessionLog) => SessionLog): void {
  useSessionLogs.setState(({ logs }) => {
    const log = logs[sessionId]
    return { logs: { ...logs, [sessionId]: change(log === undefined ? { ...EMPTY_LOG, opened: (openedLogs += 1) } : withHeld(sessionId, log)) } }
  })
}

/**
 * Whether the id a Session is renamed from was a temporary one, as far as this window can tell: an older main does not
 * say. Every turn begins with an `init`, so an id whose whole log has none has had no conversation. A `/clear` sent first
 * after a restart of worfy or of the window is taken for the end of a temporary id.
 */
function sameConversationGuess(from: string): boolean {
  const log = useSessionLogs.getState().logs[from]
  return isTemporaryId(from) || (log !== undefined && log.first === 0 && !log.events.some((each) => each.type === 'init'))
}

/** The permission and question requests the log of a Session holds, opened or resolved. */
function requestsIn(sessionId: string): Set<string> {
  const known = new Set<string>()
  for (const event of useSessionLogs.getState().logs[sessionId]?.events ?? EMPTY) if ('requestId' in event) known.add(event.requestId)
  return known
}

/** Takes one event of one Session, as `agent.event` delivers it. */
export function acceptAgentEvent({ sessionId, event: received }: AgentEventEnvelope): void {
  // Main's answer to `agent.requests` may bring a request before its own event comes: one card, not two.
  if ((received.type === 'permission_request' || received.type === 'question_request') && requestsIn(sessionId).has(received.requestId)) return
  // A live event carries no time of its own: the row shows when it arrived (ticket 14).
  const event: AgentEvent = received.at === undefined ? { ...received, at: Date.now() } : received
  // What was picked in a question and not sent goes with it (worfy-polish ticket 428).
  if (event.type === 'question_resolved') dropPicks(event.requestId)
  if (event.type === 'state') noteState(sessionId, event.state)
  if (event.type === 'renamed') {
    // A Session gets its id from a turn that begins: it runs, whatever an earlier one under this id came to.
    endedSessions.delete(event.from)
    endedSessions.delete(sessionId)
    // The Session view's choice of Compact or Detailed goes with the Session to its new id (worfy-ui ticket 25).
    detailedRenamed(event.from, sessionId)
    // So do the side questions asked of it (worfy-polish ticket 181).
    sideQuestionsRenamed(event.from, sessionId)
    // And the Masking choices of a message not sent yet (worfy-polish ticket 309).
    draftMaskingRenamed(event.from, sessionId)
    // And its comments and the one being written, while the conversation is the same (worfy-polish ticket 359).
    // The rounds that wait in its queue go with the queue, whichever conversation it is (ticket 368).
    const { logs } = useSessionLogs.getState()
    const waiting = (logs[sessionId]?.queue ?? logs[event.from]?.queue)?.items ?? []
    const sameConversation = event.newConversation === undefined ? sameConversationGuess(event.from) : !event.newConversation
    quotesRenamed(event.from, sessionId, sameConversation, waiting.map((each) => typedText(each.text)))
    // And what is filled in of its polls (worfy-live-blocks ticket 04).
    pollsRenamed(event.from, sessionId, sameConversation)
    useSessionLogs.setState(({ logs }) => {
      const from = logs[event.from]
      if (from === undefined) return { logs }
      const to = logs[sessionId]
      const before = withHeld(event.from, from)
      const after = to && withHeld(sessionId, to)
      const others = { ...logs }
      delete others[event.from]
      // The log opened first holds the older events: the temporary id's as a rule, the new id's when an
      // earlier Session ran under it (a Session started again with `resume`, worfy-polish ticket 123).
      const afterIsOlder = after !== undefined && (after.opened ?? 0) < (before.opened ?? 0)
      const older = afterIsOlder ? after : before
      const newer = after === undefined ? before : afterIsOlder ? before : after
      const merged = after ? capped([...older.events, ...newer.events], before.first) : before
      // An `init` in the newer log came after any pick made in the older one.
      const modelPick = newer !== older && (newer.modelPick !== null || newer.events.some((each) => each.type === 'init')) ? newer.modelPick : older.modelPick
      const modeGiven = newer !== older && (newer.modeGiven === true || newer.events.some((each) => namedMode(each) !== null)) ? newer.modeGiven : older.modeGiven
      const steps = newer === older ? older.steps : older.steps === undefined && newer.steps === undefined ? undefined : { ...older.steps, ...newer.steps }
      const approved = newer === older ? older.approved : joinedApprovals(older.approved, newer.approved)
      return {
        logs: {
          ...others,
          [sessionId]: {
            events: merged.events,
            first: merged.first,
            ...(steps === undefined ? {} : { steps }),
            ...(approved === undefined ? {} : { approved }),
            echo: newer.echo ?? older.echo,
            queue: newer.queue ?? older.queue,
            settings: newer.settings ?? older.settings,
            modelPick,
            ...(modeGiven === undefined ? {} : { modeGiven }),
            context: newer.context ?? older.context,
            narration: newer.narration ?? older.narration ?? NO_NARRATION,
            ...((newer.mcp ?? older.mcp) === undefined ? {} : { mcp: newer.mcp ?? older.mcp }),
            ...(newer.quietSince !== undefined ? { quietSince: newer.quietSince } : older.quietSince !== undefined ? { quietSince: older.quietSince } : {}),
            ...((newer.backgroundTasks ?? older.backgroundTasks) === undefined ? {} : { backgroundTasks: newer.backgroundTasks ?? older.backgroundTasks }),
            ...((newer.turn ?? older.turn) === undefined ? {} : { turn: newer.turn ?? older.turn }),
            ...((newer.restarts ?? older.restarts) === undefined ? {} : { restarts: newer.restarts ?? older.restarts }),
            ...(newer.cache !== undefined ? { cache: newer.cache } : older.cache !== undefined ? { cache: older.cache } : {}),
            ...((newer.cacheLifetime ?? older.cacheLifetime) === undefined ? {} : { cacheLifetime: newer.cacheLifetime ?? older.cacheLifetime }),
            ...((newer.resultAt ?? older.resultAt) === undefined ? {} : { resultAt: newer.resultAt ?? older.resultAt }),
          },
        },
      }
    })
    return
  }
  // The delta that opens a log is taken at once: it sets the log's place among the others (SessionLog.opened).
  if (event.type === 'delta' && useSessionLogs.getState().logs[sessionId] !== undefined) {
    hold(sessionId, event)
    return
  }
  update(sessionId, (log) => {
    switch (event.type) {
      case 'queue':
        return { ...log, queue: { items: event.items, paused: event.paused, ...(event.interrupted === undefined ? {} : { interrupted: event.interrupted }) } }
      case 'context':
        return { ...log, context: event.usage }
      case 'narration':
        return { ...log, narration: { lines: event.lines, first: event.first } }
      case 'mcp':
        return { ...log, mcp: { servers: event.servers, at: event.at ?? Date.now() } }
      case 'quiet':
        return { ...log, quietSince: event.quietSince }
      case 'background_tasks':
        return { ...log, backgroundTasks: event.tasks }
      case 'cache':
        return { ...log, cache: event, ...(event.lifetime !== null ? { cacheLifetime: event.lifetime } : {}) }
      case 'auto_approval': {
        const approved = withApproval(log.approved, event)
        const next = approved === log.approved || approved === undefined ? log : { ...log, approved }
        return event.productWrite === undefined ? next : { ...next, ...append(next, event, isHeld(sessionId)) }
      }
      case 'settings': {
        const before = log.settings
        const picked = before !== null && event.settings.model !== before.model
        // Settings that changed nothing give the same mode again: to a new process, or to one that had left it by itself.
        const given = before !== null && (event.settings.permissionMode !== before.permissionMode || sameSettings(event.settings, before))
        return { ...log, settings: event.settings, modelPick: picked ? { model: event.settings.model } : log.modelPick, ...(given ? { modeGiven: true } : {}) }
      }
      case 'prompt':
        return {
          ...log,
          narration: NO_NARRATION,
          ...append(log, { type: 'notice', kind: 'user', text: event.text, ...(event.attachments?.length ? { attachments: event.attachments } : {}), ...(event.own === true ? { own: true as const } : {}), ...(event.waited === true ? { waited: true as const } : {}), at: event.at }, isHeld(sessionId)),
          echo: event.text,
        }
      default: {
        // Claude Code's echo of the user's message holds what the model got: without the line Masking added for it,
        // it compares with the `prompt` and shows as the person wrote it (worfy-habits ticket 04). The uncut text
        // compares too: a message the person ended with the same sentence, the line given before, got none.
        const shown: AgentEvent = event.type === 'notice' && event.kind === 'user' ? { ...event, text: withoutModelLine(event.text) } : event
        if (event.type === 'notice' && shown.type === 'notice' && shown.kind === 'user' && log.echo !== null && (shown.text === log.echo || event.text === log.echo)) return { ...log, echo: null }
        const appended = append(log, shown, isHeld(sessionId))
        const steps = stepsAfter(sessionId, appended.steps ?? log.steps, shown)
        return {
          ...log,
          ...appended,
          ...(steps === undefined ? {} : { steps }),
          echo: event.type === 'result' ? null : log.echo,
          modelPick: event.type === 'init' ? null : log.modelPick,
          ...(log.modeGiven === true && namedMode(event) !== null ? { modeGiven: false } : {}),
          ...(event.type === 'result' ? { narration: NO_NARRATION } : {}),
          // No response of the model without an agent: what is known of the cache stays.
          ...(event.type === 'result' && event.beforeAgent !== true ? { cache: null, resultAt: event.at ?? Date.now() } : {}),
          ...(event.type === 'state' ? { turn: event.state === 'busy' || event.state === 'needs_permission' } : {}),
          ...(event.type === 'state' && event.state !== 'busy' ? { quietSince: null } : {}),
        }
      }
    }
  })
}

/** The wait before the first repeat of a failed `agent.controls`; it doubles up to CONTROLS_RETRY_MAX_MS. */
export const CONTROLS_RETRY_MS = 1000
/** An ended Session main no longer knows is asked for as well while a view shows it: once a minute at the most. */
export const CONTROLS_RETRY_MAX_MS = 60_000

/** The asks under way, by Session: the views of one Session share one. */
const controlsAsked = new Map<string, Promise<boolean>>()

/**
 * Asks main for a Session's queue and settings, for a view that opened after their last events
 * went out. What events brought in the meantime is newer and stays. Resolves to whether main answered.
 */
export function loadControls(sessionId: string): Promise<boolean> {
  const under = controlsAsked.get(sessionId)
  if (under !== undefined) return under
  const ask = askControls(sessionId).finally(() => controlsAsked.delete(sessionId))
  controlsAsked.set(sessionId, ask)
  return ask
}

async function askControls(sessionId: string): Promise<boolean> {
  const tasksBefore = tasksOf(sessionId)
  const turnBefore = useSessionLogs.getState().logs[sessionId]?.turn
  const result = await invoke('agent.controls', { sessionId })
  if (!result.ok) {
    console.error(`agent.controls ${sessionId} failed:`, result.error)
    return false
  }
  const { queue, settings, quietSince, backgroundTasks, turn } = result.value
  const restarts = result.value.restarts ?? (backgroundTasks === undefined ? 'without-tasks' : true)
  update(sessionId, (log) => ({
    ...log,
    queue: log.queue ?? queue,
    settings: log.settings ?? settings,
    quietSince: log.quietSince !== undefined ? log.quietSince : quietSince,
    // Main's answer replaces a list kept from before the ask: Interrupt decides by it (useInterruptQuestion.tsx).
    ...(backgroundTasks !== undefined && log.backgroundTasks === tasksBefore ? { backgroundTasks } : {}),
    ...(turn !== undefined && log.turn === turnBefore ? { turn } : {}),
    restarts,
  }))
  return true
}

/** The live background tasks of a Session as the store has them now; undefined: nothing said so yet. */
export const tasksOf = (sessionId: string): readonly BackgroundTask[] | undefined => useSessionLogs.getState().logs[sessionId]?.backgroundTasks

/** The same, kept current while the calling component is mounted. */
export function useTasksOf(sessionId: string): readonly BackgroundTask[] | undefined {
  return useSession(sessionId, (log) => log?.backgroundTasks)
}

/** Whether the last answer of main to `agent.controls` said which background tasks live: an older one does not. */
export const saysTasks = (sessionId: string): boolean => useSessionLogs.getState().logs[sessionId]?.restarts !== 'without-tasks'

/** Whether a turn of the Session runs, kept current; true while nothing says so: who asks shows a turn. */
export function useTurnOf(sessionId: string): boolean {
  return useSession(sessionId, (log) => log?.turn !== false)
}

/** Whether main would restart the Session at a person's word, as far as it told; true while it did not say. */
export function useRestarts(sessionId: string | null): boolean {
  return useSession(sessionId, (log) => (log?.restarts === 'without-tasks' ? (log.backgroundTasks ?? []).length === 0 : log?.restarts !== false))
}

/** Takes the MCP servers main answered for a Session (an action's answer): newer than any event before it. */
export function acceptMcpServers(sessionId: string, servers: readonly McpServerRow[]): void {
  update(sessionId, (log) => ({ ...log, mcp: { servers, at: Date.now() } }))
}

/** Asks main for a Session's MCP servers, for a view that opened after their last event went out; an event that came meanwhile stays. */
export async function loadMcp(sessionId: string): Promise<void> {
  const result = await invoke('agent.mcp', { sessionId })
  if (!result.ok) {
    console.warn(`agent.mcp ${sessionId} failed:`, result.error)
    return
  }
  update(sessionId, (log) => (log.mcp !== undefined ? log : { ...log, mcp: { servers: result.value.servers, at: Date.now() } }))
}

/**
 * Asks main for a Session's MCP servers with `pickUp` (worfy-mcp-live ticket 03): the chip's popover
 * opened, so main may take in a server allowed since the Session started (Claude: reloadPlugins()).
 * main alone decides whether it does — never in an unattended Session nor while a turn runs — and sends
 * the rows it took in as an `mcp` event too. The answer is taken only when no event came meanwhile.
 */
export async function pickUpMcp(sessionId: string): Promise<void> {
  const before = useSessionLogs.getState().logs[sessionId]?.mcp
  const result = await invoke('agent.mcp', { sessionId, pickUp: true })
  if (!result.ok) {
    console.warn(`agent.mcp ${sessionId} (pickUp) failed:`, result.error)
    return
  }
  const servers = result.value.servers
  if (servers === null) return
  update(sessionId, (log) => (log.mcp !== before ? log : { ...log, mcp: { servers, at: Date.now() } }))
}

/**
 * Asks main for a Session's open permission and question requests (worfy-product-session ticket 30), for a
 * view whose window did not see their events go out — it opened or reloaded after them — while the Session
 * stands at `needs_permission`. A request the log already holds, opened or resolved, is not added again;
 * the others are taken as if they had just arrived, so their cards are drawn at the end of the transcript.
 * False: main did not answer, so nothing is known of its requests (askOpenRequests of open-requests.ts asks again).
 */
export async function loadOpenRequests(sessionId: string): Promise<boolean> {
  const result = await invoke('agent.requests', { sessionId })
  if (!result.ok) {
    console.error(`agent.requests ${sessionId} failed:`, result.error)
    return false
  }
  for (const event of result.value.requests) acceptAgentEvent({ sessionId, event })
  return true
}

let subscribed = false

/** Subscribes to `agent.event` once for the whole renderer; safe to call on every render. */
export function ensureAgentEvents(): void {
  if (subscribed) return
  subscribed = true
  try {
    subscribe('agent.event', acceptAgentEvent)
  } catch (error) {
    subscribed = false
    console.error('agent.event: cannot subscribe', error)
  }
}

/**
 * Lets the kept steps of Subagents `ids` of a Session go: their tree says they ended (claude-home/subagents.ts). A live
 * Codex Session sends no event at the end of a Subagent's own Subagent, so only its tree tells. Nothing changes while none of them is kept;
 * while a Sequence view holds the Session's steps, they go when it lets go.
 */
export function dropSubagentSteps(sessionId: string, ids: readonly string[]): void {
  const steps = useSessionLogs.getState().logs[sessionId]?.steps
  if (steps === undefined || !ids.some((id) => steps[id] !== undefined)) return
  if (isHeld(sessionId)) {
    endWhenLetGo(sessionId, ids)
    return
  }
  useSessionLogs.setState(({ logs }) => {
    const log = logs[sessionId]
    if (log?.steps === undefined) return { logs }
    const left = { ...log.steps }
    for (const id of ids) delete left[id]
    return { logs: { ...logs, [sessionId]: { ...log, steps: left } } }
  })
}

const NO_STEPS: SubagentSteps = {}

/**
 * The latest events of each Subagent of a live Session (SessionLog.steps); none for null or a Session without a log.
 * It reads the store as it is and subscribes to no Session: the view of a live Session already does (useSessionLog),
 * and a transcript read from a file, which gets none, starts no subscription for it.
 */
export function useSubagentSteps(sessionId: string | null): SubagentSteps {
  return useSessionLogs((state) => (sessionId === null ? NO_STEPS : (state.logs[sessionId]?.steps ?? NO_STEPS)))
}

/** The calls of a live Session that Auto-approval All let through (SessionLog.approved); it reads the store as useSubagentSteps does. */
export function useApprovedCalls(sessionId: string | null): ApprovedCalls {
  return useSessionLogs((state) => (sessionId === null ? NO_APPROVALS : (state.logs[sessionId]?.approved ?? NO_APPROVALS)))
}

/**
 * The Subagents' steps of a Session, as useSubagentSteps reads them, held whole while the calling view is mounted
 * (holdSubagentSteps): the Sequence view of a live turn (worfy-agent-turn ticket 06).
 */
export function useHeldSubagentSteps(sessionId: string | null): SubagentSteps {
  useEffect(() => {
    if (sessionId === null) return undefined
    return holdSubagentSteps(sessionId)
  }, [sessionId])
  return useSubagentSteps(sessionId)
}

/** The kept events of a Session and the position of the first of them; empty for null or a Session nothing arrived from yet. */
export function useSessionLog(sessionId: string | null): SessionLog {
  return useSession(sessionId, (log) => log ?? EMPTY_LOG)
}

// ── the turns before the live events (worfy-daily ticket 22) ─────────────────

/**
 * What only one event carries: the ids Claude Code gave to a message, a tool call and a task. Both
 * the transcript file and the live Session carry them, so they tell where one starts in the other.
 */
export function identity(event: AgentEvent): string | null {
  switch (event.type) {
    case 'text':
    case 'thinking':
      return `message:${event.messageId}`
    case 'tool_use':
      return `tool:${event.id}`
    case 'tool_result':
      return `result:${event.toolUseId}`
    case 'subagent':
      return `task:${event.taskId}:${event.phase}`
    default:
      return null
  }
}

/**
 * The text the user typed, for an event that opens a turn: a prompt (`notice` of kind `user`), or a
 * slash command, which a transcript file records as a `command` event and the live Session as the
 * prompt the user typed. Without the leading slash, and without the lines naming attachments, which
 * a transcript of an older worfy may still carry in the text (typedText), so the two compare equal. Claude Code's own `[Request interrupted by user]` is a prompt here too: it
 * closes a turn in the file.
 */
export function typed(event: AgentEvent): string | null {
  // Codex keeps a skill called by `/name` as `$name`.
  if (event.type === 'notice' && event.kind === 'user') return typedText(event.text).trim().replace(/^[/$]/, '')
  if (event.type === 'command') return `${event.name.replace(/^\//, '')} ${event.args}`.trim()
  return null
}

/**
 * The events of a Session's transcript file (`past`) followed by its live events, with no turn
 * twice. The Session writes its transcript while a turn runs, so the file read after Resume may
 * already hold turns the live events bring as well; those are shown from the live events.
 *
 * The live part starts in the file at the first event that carries an id one of the live events
 * carries too (`identity`), or else at its end. The file records a prompt before its answer, so
 * the live part starts earlier, at the prompts the live events bring before that event (all of
 * theirs when the file has none of their ids) that lie right before that point, after the last
 * event with an id. A prompt in the file that already has an answer,
 * that an interruption closed, or whose turn has a `result` older than the live events (the thread of a
 * Codex Session, worfy-polish ticket 529) is a turn from before Resume and stays, even when the user typed
 * the same text again. A prompt from before Resume that got neither and reads like a live one the
 * live events bring before that event cannot be told from it and is shown once. While the file has
 * none of the live ids yet, that is any live prompt: such a prompt from before Resume is shown
 * once, from the live events, until the file catches up with them.
 *
 * The id of a Codex Subagent is its thread, which gets one task after another: an event of it from before the live ones
 * is of an earlier task and tells no place (worfy-polish ticket 601). Live, its `toolUseId` is that thread too
 * (src/main/vendors/codex/subagent-events.ts); an id of Claude Code's is of one task.
 */
export function joinPastAndLive(past: readonly AgentEvent[], live: readonly AgentEvent[]): readonly AgentEvent[] {
  if (live.length === 0) return past
  if (past.length === 0) return live
  const liveFrom = live.find((event) => event.at !== undefined)?.at ?? -Infinity
  // Codex tells the end of a turn in whole seconds: one of the second the live events began in may be theirs.
  const older = (event: AgentEvent): boolean => event.at !== undefined && event.at + 1000 <= liveFrom
  const ids = new Set<string>()
  const lasting = new Set<string>()
  for (const event of live) {
    const id = identity(event)
    if (id !== null) ids.add(id)
    if (id !== null && event.type === 'subagent' && event.taskId === event.toolUseId) lasting.add(id)
  }
  let cut = past.findIndex((event) => {
    const id = identity(event)
    return id !== null && ids.has(id) && !(lasting.has(id) && older(event))
  })
  if (cut < 0) cut = past.length
  // The prompts the live events open with, each as often as it comes: those before the live event
  // the file has at `cut`. A live event with an id the file never records — the end of a background
  // task Claude Code took in without a turn — may come first; it does not end the opening
  // (worfy-link ticket 41).
  const anchor = cut < past.length ? identity(past[cut] as AgentEvent) : null
  const anchorAt = anchor === null ? -1 : live.findIndex((event) => identity(event) === anchor)
  const opening = new Map<string, number>()
  for (const event of anchorAt < 0 ? live : live.slice(0, anchorAt)) {
    const text = typed(event)
    if (text !== null) opening.set(text, (opening.get(text) ?? 0) + 1)
  }
  // Back to the last event with an id: the prompts in between are live ones as long as each is one
  // the live events open with. Any other — a prompt from before Resume, the interruption that
  // closed one — ends the live part there.
  let start = cut
  for (let at = cut - 1; at >= 0; at -= 1) {
    const event = past[at] as AgentEvent
    if (identity(event) !== null) break
    if (event.type === 'result' && older(event)) break
    const text = typed(event)
    if (text === null) continue
    const left = opening.get(text) ?? 0
    if (left === 0) break
    opening.set(text, left - 1)
    start = at
  }
  return [...past.slice(0, start), ...live]
}

/**
 * Whether `kept`, the events joinPastAndLive keeps of the file before the live ones, holds a turn
 * from before Resume for sure: an event with an id (none of the live events has it: the live part
 * starts at the first that has), or a prompt (one that opened the live part would not be kept). Events
 * without an id — an added notice, a hook's output, a local command — may be from after Resume:
 * joinPastAndLive keeps those that come before the first live event with an id.
 */
export function keepsTurnBeforeResume(kept: readonly AgentEvent[]): boolean {
  return kept.some((event) => identity(event) !== null || typed(event) !== null)
}

/**
 * A Session's queue, settings and picks; asks main for the first two when no event has brought them yet, again and
 * again while main does not answer: without them the pickers are off and the queue does not show.
 */
export function useSessionControls(sessionId: string | null): Pick<SessionLog, 'queue' | 'settings' | 'modelPick'> & { modeGiven: boolean } {
  const queue = useSession(sessionId, (log) => log?.queue ?? null)
  const settings = useSession(sessionId, (log) => log?.settings ?? null)
  const modelPick = useSession(sessionId, (log) => log?.modelPick ?? null)
  const modeGiven = useSession(sessionId, (log) => log?.modeGiven === true)
  const missing = sessionId !== null && (queue === null || settings === null)
  useEffect(() => {
    if (!missing) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let active = true
    const ask = (wait: number): void => {
      void loadControls(sessionId).then((answered) => {
        if (active && !answered) timer = setTimeout(() => ask(Math.min(2 * wait, CONTROLS_RETRY_MAX_MS)), wait)
      })
    }
    ask(CONTROLS_RETRY_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [sessionId, missing])
  return { queue, settings, modelPick, modeGiven }
}

/** How full a Session's context window is, by its last `context` event; null: no data yet, or none. */
export function useSessionContext(sessionId: string | null): ContextUsage | null {
  return useSession(sessionId, (log) => log?.context ?? null)
}

/** Since when the running turn of a Session has been quiet, by its last `quiet` event; null: it is not, or nothing says so. */
export function useQuietSince(sessionId: string | null): number | null {
  return useSession(sessionId, (log) => log?.quietSince ?? null)
}

/**
 * For how many whole minutes the running turn of a Session has been quiet, by its last `quiet` event (worfy-stuck-agents
 * ticket 06); the minutes go on by the second while it lasts. null: the turn is not quiet, or nothing says so.
 */
export function useQuietMinutes(sessionId: string | null): number | null {
  const since = useQuietSince(sessionId)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (since === null) return
    const tick = () => setNow(Date.now())
    // At once too: the clock may have stood since the last quiet.
    const first = setTimeout(tick, 0)
    const timer = setInterval(tick, 1000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [since])
  // The clock read before this quiet came says nothing of it.
  return since === null ? null : quietMinutes(since, Math.max(now, since))
}

/** When the last `result` of a Session that came live arrived; null: none did. */
export function useResultAt(sessionId: string | null): number | null {
  return useSession(sessionId, (log) => log?.resultAt ?? null)
}

/** A Session's MCP servers, by its last `mcp` event; asks main once when none came yet. Null: no data. */
export function useSessionMcp(sessionId: string | null): readonly McpServerRow[] | null {
  const mcp = useSession(sessionId, (log) => log?.mcp)
  const missing = sessionId !== null && mcp === undefined
  useEffect(() => {
    if (missing) void loadMcp(sessionId)
  }, [sessionId, missing])
  return mcp?.servers ?? null
}

/**
 * The MCP servers of the newest of `sessionIds` that has any, by when they came; null when none has. It
 * asks nothing of main: a Session no view showed has its rows from its own `mcp` events.
 */
export function useLatestMcp(sessionIds: readonly string[]): readonly McpServerRow[] | null {
  return useSessions(sessionIds, (logs) => {
    let found: SessionMcp | undefined
    for (const id of sessionIds) {
      const mcp = logs[id]?.mcp
      if (mcp !== undefined && mcp.servers !== null && (found === undefined || mcp.at > found.at)) found = mcp
    }
    return found?.servers ?? null
  })
}
