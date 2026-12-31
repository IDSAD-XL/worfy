// The events of every live Session in the renderer, by Session id: one subscription to
// `agent.event` (src/shared/ipc/agent.ts) serves every Session view. What each event makes of the log of its
// Session is a pure function the phone app has too (src/shared/chat/session-log.ts, logAfter). Here is what
// the window adds to it:
//
// - the deltas of one animation frame are one update of the store (worfy-perf ticket 06):
//   each waits for the next frame — HOLD_DELTAS_MS at the longest, for a window that draws none. Any other
//   event of the same Session is taken at once, in one update with the deltas that came before it, so no
//   reader sees it before them;
// - it asks main for the queue and the settings (`agent.controls`) when a view needs them before
//   any arrived; an ask that failed goes again (useSessionControls, worfy-polish ticket 448). The same answer brings
//   `quietSince` when no event did, and the background tasks at each press of Interrupt (useInterruptQuestion.tsx);
// - it asks main for the MCP servers (`agent.mcp`) when a view needs them before any arrived;
// - while a Sequence view of the Session is open
//   (holdSubagentSteps, worfy-agent-turn ticket 06) the Subagents' lists keep every step of the turn, KEEP_TURN_STEPS in all, and
//   a finished Subagent's list stays; once the last view lets go, they are cut back;
// - a Session that closed or stopped with an error keeps its log while a view reads it; of those nobody reads, the last
//   KEEP_ENDED_LOGS to end keep theirs (worfy-polish ticket 520). One opened after that is read from its transcript, as
//   in a window that reloaded. A log with what no transcript has stays: messages that wait in the queue, or a message
//   no turn of the agent began with (onlyInLog).
//
// Nothing here is saved: the transcript file is the record of the Session (ADR 0002, ADR 0005).
// A view of a Session that has a transcript — a resumed one, the Orchestrator after a restart —
// shows the transcript's events first and these after them (src/shared/chat/past-and-live.ts, worfy-daily ticket 22).
//
// A reader takes the logs of the Sessions it names, by id (useSessions), and only a change of one of those wakes it.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { typedText } from '../../shared/agent/attachments'
import type { BackgroundTask } from '../../shared/agent/background-tasks'
import type { AgentEvent, AgentEventEnvelope, ContextUsage } from '../../shared/agent/events'
import type { McpServerRow } from '../../shared/agent/mcp-status'
import { NO_APPROVALS, type ApprovedCalls } from '../../shared/chat/approved-calls'
import { EMPTY_LOG, endedSteps, holdsRequest, joined, logAfter, renamedLog, withDeltas, type DeltaEvent, type Keep, type SessionLog, type SessionMcp, type SubagentSteps, type TimedEvent } from '../../shared/chat/session-log'
import { INTERRUPT_NOTICE } from '../../shared/transcript/parse'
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

/** What a log of this window keeps (src/shared/chat/session-log.ts). */
const KEEP: Keep = { events: KEEP_EVENTS, steps: KEEP_SUBAGENT_EVENTS, lists: KEEP_SUBAGENT_LISTS, allSteps: Infinity, ended: false }
/** What it keeps while a Sequence view holds the Session's steps (holdSubagentSteps). */
const KEEP_HELD: Keep = { events: KEEP_EVENTS, steps: Infinity, lists: Infinity, allSteps: KEEP_TURN_STEPS, ended: true }

/** The logs of Sessions, by Session id. */
export type SessionLogs = Readonly<Record<string, SessionLog>>

interface LogsStore {
  logs: SessionLogs
}

export const useSessionLogs = create<LogsStore>(() => ({ logs: {} }))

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
const keepOf = (sessionId: string): Keep => (isHeld(sessionId) ? KEEP_HELD : KEEP)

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

/** Notes which lists of a held Session `event` ends — they stay in the log, and go when the Sequence view lets go — or sets to work again. */
function noteEnds(sessionId: string, steps: SubagentSteps | undefined, event: AgentEvent): void {
  if (steps === undefined || !isHeld(sessionId)) return
  if (event.type === 'subagent' && event.phase === 'started') keepAgain(sessionId, [event.toolUseId, event.taskId])
  else endWhenLetGo(sessionId, endedSteps(steps, event))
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
  return withDeltas(log, deltas, keepOf(sessionId))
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

/** Takes one event of one Session, as `agent.event` delivers it. */
export function acceptAgentEvent({ sessionId, event: received }: AgentEventEnvelope): void {
  // Main's answer to `agent.requests` may bring a request before its own event comes: one card, not two.
  if (holdsRequest(useSessionLogs.getState().logs[sessionId], received)) return
  // A live event carries no time of its own: the row shows when it arrived (ticket 14).
  const event = received.at === undefined ? { ...received, at: Date.now() } : (received as TimedEvent)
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
      return { logs: { ...others, [sessionId]: renamedLog(before, after, keepOf(sessionId)) } }
    })
    return
  }
  // The delta that opens a log is taken at once: it sets the log's place among the others (SessionLog.opened).
  if (event.type === 'delta' && useSessionLogs.getState().logs[sessionId] !== undefined) {
    hold(sessionId, event)
    return
  }
  update(sessionId, (log) => {
    noteEnds(sessionId, log.steps, event)
    return logAfter(log, event, keepOf(sessionId))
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
