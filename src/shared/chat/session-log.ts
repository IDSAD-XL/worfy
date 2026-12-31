// What a chat holds of a live Session, and what each event of `agent.event` makes of it: a pure function, for the store of
// the window (src/renderer/session/store.ts) and for the phone app. No clock and no timer: who hears an event gives it its
// time first (TimedEvent). The log keeps worfy's own events (src/shared/agent/events.ts) as they came, with these adjustments:
//
// - a `renamed` event moves what was kept under the Session's temporary id to its new id. The new id
//   may already have a log: a Session started again with `resume` (the Orchestrator given back by
//   Autopilot, a resumed Session Node) is `pending-…` until its first system/init, then goes back
//   to the id of its SDK session, whose earlier turns the store kept. The log the store opened first
//   holds the older events and goes first, so a message sent under the temporary id stands after
//   those turns, not above them (worfy-polish ticket 123): renamedLog. A log of one Session alone goes on as it is;
// - consecutive `delta` events of one block are joined into one, so a long answer is not
//   thousands of events;
// - the user's own message is not an event of Claude Code: main reports it with a `prompt` event
//   when it gives the message to Claude Code (at once, or out of the queue after a turn), and the
//   log keeps it as a `notice` of kind `user`, the way a parsed transcript file has it (ticket
//   14). Should Claude Code echo the message back, the echo is dropped. A message that was not
//   sent never gets a `prompt`, so there is nothing to take back;
// - `queue` and `settings` events are not part of the transcript: the log keeps only the latest
//   of each (ticket 19);
// - a `context` event (how full the context window is, worfy-polish ticket 23) is not part of the
//   transcript either: the log keeps the latest, for the meter under the input field;
// - a `settings` event that changes the model is a pick in the picker: the log keeps it as
//   `modelPick` until the next `init` says which model the Session runs, so the Session view's
//   header does not show the model before the pick as the current one (worfy-week ticket 12);
// - a `narration` event (the live summary of a Product Session's turn, worfy-product-session ticket 32) is
//   not part of the transcript: the log keeps the latest lines, and a new message (`prompt`) or the end
//   of the turn (`result`) drops them;
// - an `mcp` event (the Session's MCP servers, worfy-mcp-live ticket 04) is not part of the transcript
//   either: the log keeps the latest rows, for the chip of the Session header (McpChip.tsx);
// - a `quiet` event (since when the running turn has gone without a sign of life, worfy-stuck-agents
//   ticket 03) is not part of the transcript either: the log keeps the latest `quietSince`, for the chip
//   and the hint line of a quiet turn (ticket 06).
//   A state other than `busy` ends the quiet; main says it again when the turn is still quiet;
// - a `background_tasks` event (the Session's live background tasks) is not part of the transcript either: the log
//   keeps the latest list, for the question before an Interrupt (useInterruptQuestion.tsx, worfy-polish ticket 561);
// - a `cache` event (what Claude Code's hooks told of the prompt cache, worfy-limits-ledger ticket 11) is not part of
//   the transcript either: the log keeps the latest, for the lines before a cache loss (cache-lines.ts), until the
//   next `result` — the response that came after it — spends it. The cache lifetime it named stays past that
//   `result` (`cacheLifetime`), and `resultAt` marks each live `result`, so the lines ask the ledger again;
// - the events of a Subagent (`parentToolUseId` set: its calls, their answers, its text) are not part of the main
//   thread: each Subagent keeps its own short list of its latest ones (`steps`, worfy-agent-activity ticket 05), so
//   however many steps Subagents take, they push no event of the main thread out of the log. A
//   Subagent's own Agent and Workflow calls and their answers go to the main list as well: the Subagent tree reads them
//   there (src/shared/transcript/subagents.ts, subagentSignals). The list goes when its Subagent's task finished, and
//   every list when the Session closed or stopped with an error, unless the caller keeps them (Keep.ended);
// - an `auto_approval` event (what Auto-approval All let through, worfy-polish ticket 497) is not part of the transcript
//   either: the log keeps the ids of the approved calls beside the events (`approved`), the main thread's and each
//   Subagent's apart, for the marks on their rows. Every call may have one, so in the list they would halve the history
//   kept of a Session, and a wave of Subagents would push the main thread out of it. One event goes to the list all the
//   same: the approval of a Product Session's write outside its folder (`productWrite`), which that chat draws as a line
//   of its own. A decision of the policy (On, Shadow) is the Journal's: the log keeps nothing of it.
import type { BackgroundTask } from '../agent/background-tasks'
import type { AgentEvent, ContextUsage, QueueSnapshot } from '../agent/events'
import type { McpServerRow } from '../agent/mcp-status'
import { sameSettings, type SessionSettings } from '../agent/settings'
import { withoutModelLine } from '../masking/model-line'
import { AGENT_TOOLS, WORKFLOW_TOOL } from '../transcript/subagents'
import type { CacheLifetime } from '../usage/cache-loss'
import { joinedApprovals, withApproval, type ApprovedCalls } from './approved-calls'

/** An event with the time it came. A live one carries none of its own: who hears it writes its clock on it (ticket 14). */
export type TimedEvent = AgentEvent & { at: number }

/** What a log keeps at the most; the oldest goes first. */
export interface Keep {
  /** Events of the main thread. */
  events: number
  /** Events of each Subagent's steps (SessionLog.steps). */
  steps: number
  /**
   * Subagents whose steps are kept: the one that stepped longest ago goes first. A Subagent of a Codex Subagent sends no
   * end; its list goes by this cap, or when its tree says it ended (store.ts, dropSubagentSteps).
   */
  lists: number
  /** Events of the steps of all Subagents together: then the oldest steps of the Subagent that stepped longest ago go first. */
  allSteps: number
  /** The steps of a Subagent stay after its end and the Session's; the caller lets them go (endedSteps says which). */
  ended: boolean
}

/** A `cache` event: what Claude Code's hooks told of the prompt cache (worfy-limits-ledger ticket 11). */
export type CacheEvent = Extract<AgentEvent, { type: 'cache' }>

export interface SessionLog {
  events: readonly AgentEvent[]
  /**
   * How many of this Session's events were dropped before `events[0]` (Keep.events): the position
   * of `events[0]` in the whole Session. Transcript rows are keyed by that position, so dropping
   * old events does not rebuild every row.
   */
  first: number
  /**
   * The latest events of each Subagent, by the id its events carry in `parentToolUseId` (a Claude Code Subagent's
   * Agent call, a Codex Subagent's thread), oldest first, Keep.steps at most each. Absent: none came.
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

/** The MCP servers of a Session as the log keeps them (SessionLog.mcp). */
export interface SessionMcp {
  servers: readonly McpServerRow[] | null
  at: number
}

/** The latest events of each Subagent of a Session, by the id of its thread of steps (SessionLog.steps). */
export type SubagentSteps = Readonly<Record<string, readonly AgentEvent[]>>

const EMPTY: readonly AgentEvent[] = []
/** The live summary's lines, oldest first, and the number of the first among the turn's lines (Narration.tsx). */
export interface NarrationLines {
  lines: readonly string[]
  first: number
}

/** The permission mode the Session runs in, as `event` names it; null when it names none. */
export const namedMode = (event: AgentEvent): string | null => (event.type === 'init' || event.type === 'status' ? event.permissionMode || null : null)

const NO_NARRATION: NarrationLines = { lines: [], first: 0 }
export const EMPTY_LOG: SessionLog = { events: EMPTY, first: 0, echo: null, queue: null, settings: null, modelPick: null, context: null }

/** Keeps the newest `most` events and counts the dropped ones into `first`. */
function capped(events: readonly AgentEvent[], first: number, most: number): Pick<SessionLog, 'events' | 'first'> {
  const over = events.length - most
  return over > 0 ? { events: events.slice(over), first: first + over } : { events, first }
}

export type DeltaEvent = Extract<AgentEvent, { type: 'delta' }>

/** The block `last` with `event` joined to it, when they are deltas of one block; null when not. */
export function joined(last: AgentEvent | undefined, event: AgentEvent): DeltaEvent | null {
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

/** `steps` with at most `most` events in all: the oldest of the lists at the front, which stepped longest ago, go first. */
function bounded(steps: Record<string, readonly AgentEvent[]>, most: number): Record<string, readonly AgentEvent[]> {
  let over = -most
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

/**
 * `steps` with the list of `owner` now `list`, last in the order (the Subagent that stepped latest), and no more than
 * Keep.lists lists: those at the front, which stepped longest ago, go. Keep.allSteps events in all.
 */
function withList(steps: SubagentSteps | undefined, owner: string, list: readonly AgentEvent[], keep: Keep): SubagentSteps {
  const next: Record<string, readonly AgentEvent[]> = {}
  const others = steps === undefined ? [] : Object.keys(steps).filter((id) => id !== owner)
  for (const id of others.slice(Math.max(0, others.length - (keep.lists - 1)))) next[id] = steps![id]!
  next[owner] = list
  return keep.allSteps === Infinity ? next : bounded(next, keep.allSteps)
}

/** `log` after one more event of its transcript. */
function append(log: SessionLog, event: AgentEvent, keep: Keep): Appended {
  const { events, first } = log
  const owner = stepOwner(event)
  if (owner !== null) {
    const own = log.steps?.[owner] ?? EMPTY
    const block = joined(own[own.length - 1], event)
    const kept = block === null ? [...own, event] : [...own.slice(0, -1), block]
    const steps = withList(log.steps, owner, kept.length <= keep.steps ? kept : kept.slice(kept.length - keep.steps), keep)
    return treeSignal(own, event) ? { ...capped([...events, event], first, keep.events), steps, afterStep: false } : { events, first, steps, afterStep: true }
  }
  const block = log.afterStep === true ? null : joined(events[events.length - 1], event)
  return { ...(block === null ? capped([...events, event], first, keep.events) : { events: [...events.slice(0, -1), block], first }), afterStep: false }
}

/** `log` with `deltas` at its end, for who holds them a while and gives many at once. */
export const withDeltas = (log: SessionLog, deltas: readonly DeltaEvent[], keep: Keep): SessionLog => deltas.reduce<SessionLog>((each, event) => ({ ...each, ...append(each, event, keep) }), log)

const isEnd = (event: AgentEvent): boolean => event.type === 'state' && (event.state === 'closed' || event.state === 'error')

/** The Subagents of `steps` that `event` of the main thread ends: a finished task's, and all of them once the Session closed or failed. */
export function endedSteps(steps: SubagentSteps, event: AgentEvent): string[] {
  if (isEnd(event)) return Object.keys(steps)
  if (event.type !== 'subagent' || event.phase !== 'finished') return []
  return [event.toolUseId, event.taskId].filter((id): id is string => id !== null && steps[id] !== undefined)
}

/** The steps of a Session's Subagents after `event` of the main thread: those of the ended ones go, unless the caller keeps them. */
function stepsAfter(steps: SubagentSteps | undefined, event: AgentEvent, keep: Keep): SubagentSteps | undefined {
  if (steps === undefined || keep.ended) return steps
  const ids = endedSteps(steps, event)
  if (ids.length === 0) return steps
  const left = { ...steps }
  for (const id of ids) delete left[id]
  return left
}

/**
 * Whether `log` holds the permission or question request of `event` already, opened or resolved: main's answer to
 * `agent.requests` may bring a request before its own event comes, and that is one card, not two.
 */
export function holdsRequest(log: SessionLog | undefined, event: AgentEvent): boolean {
  if (event.type !== 'permission_request' && event.type !== 'question_request') return false
  return (log?.events ?? EMPTY).some((each) => 'requestId' in each && each.requestId === event.requestId)
}

/** `log` after `event` of its Session. A `renamed` event changes no log: renamedLog joins the logs of two ids. */
export function logAfter(log: SessionLog, event: TimedEvent, keep: Keep): SessionLog {
  switch (event.type) {
    case 'renamed':
      return log
    case 'queue':
      return { ...log, queue: { items: event.items, paused: event.paused, ...(event.interrupted === undefined ? {} : { interrupted: event.interrupted }) } }
    case 'context':
      return { ...log, context: event.usage }
    case 'narration':
      return { ...log, narration: { lines: event.lines, first: event.first } }
    case 'mcp':
      return { ...log, mcp: { servers: event.servers, at: event.at } }
    case 'quiet':
      return { ...log, quietSince: event.quietSince }
    case 'background_tasks':
      return { ...log, backgroundTasks: event.tasks }
    case 'cache':
      return { ...log, cache: event, ...(event.lifetime !== null ? { cacheLifetime: event.lifetime } : {}) }
    case 'auto_approval': {
      const approved = withApproval(log.approved, event)
      const next = approved === log.approved || approved === undefined ? log : { ...log, approved }
      return event.productWrite === undefined ? next : { ...next, ...append(next, event, keep) }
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
        ...append(log, { type: 'notice', kind: 'user', text: event.text, ...(event.attachments?.length ? { attachments: event.attachments } : {}), ...(event.own === true ? { own: true as const } : {}), ...(event.waited === true ? { waited: true as const } : {}), at: event.at }, keep),
        echo: event.text,
      }
    default: {
      // Claude Code's echo of the user's message holds what the model got: without the line Masking added for it,
      // it compares with the `prompt` and shows as the person wrote it (worfy-habits ticket 04). The uncut text
      // compares too: a message the person ended with the same sentence, the line given before, got none.
      const shown: AgentEvent = event.type === 'notice' && event.kind === 'user' ? { ...event, text: withoutModelLine(event.text) } : event
      if (event.type === 'notice' && shown.type === 'notice' && shown.kind === 'user' && log.echo !== null && (shown.text === log.echo || event.text === log.echo)) return { ...log, echo: null }
      const appended = append(log, shown, keep)
      const steps = stepsAfter(appended.steps ?? log.steps, shown, keep)
      return {
        ...log,
        ...appended,
        ...(steps === undefined ? {} : { steps }),
        echo: event.type === 'result' ? null : log.echo,
        modelPick: event.type === 'init' ? null : log.modelPick,
        ...(log.modeGiven === true && namedMode(event) !== null ? { modeGiven: false } : {}),
        ...(event.type === 'result' ? { narration: NO_NARRATION } : {}),
        // No response of the model without an agent: what is known of the cache stays.
        ...(event.type === 'result' && event.beforeAgent !== true ? { cache: null, resultAt: event.at } : {}),
        ...(event.type === 'state' ? { turn: event.state === 'busy' || event.state === 'needs_permission' } : {}),
        ...(event.type === 'state' && event.state !== 'busy' ? { quietSince: null } : {}),
      }
    }
  }
}

/** The log of a Session that got another id: `before`, kept under the id it had, joined with `after`, the one its new id has already. */
export function renamedLog(before: SessionLog, after: SessionLog | undefined, keep: Keep): SessionLog {
  // The log opened first holds the older events: the temporary id's as a rule, the new id's when an
  // earlier Session ran under it (a Session started again with `resume`, worfy-polish ticket 123).
  const afterIsOlder = after !== undefined && (after.opened ?? 0) < (before.opened ?? 0)
  const older = afterIsOlder ? after : before
  const newer = after === undefined ? before : afterIsOlder ? before : after
  const merged = after ? capped([...older.events, ...newer.events], before.first, keep.events) : before
  // An `init` in the newer log came after any pick made in the older one.
  const modelPick = newer !== older && (newer.modelPick !== null || newer.events.some((each) => each.type === 'init')) ? newer.modelPick : older.modelPick
  const modeGiven = newer !== older && (newer.modeGiven === true || newer.events.some((each) => namedMode(each) !== null)) ? newer.modeGiven : older.modeGiven
  const steps = newer === older ? older.steps : older.steps === undefined && newer.steps === undefined ? undefined : { ...older.steps, ...newer.steps }
  const approved = newer === older ? older.approved : joinedApprovals(older.approved, newer.approved)
  return {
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
  }
}
