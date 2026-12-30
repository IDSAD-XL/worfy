// Turns a Session's events (src/shared/agent/events.ts) into the rows of its transcript. The
// events may come from the live Session (store.ts) or from a transcript file: this file does not
// know which. Each row takes the time of its event (`at`): the record's time for a file, the time
// it arrived for a live event (ticket 14).
//
// Only the main thread of the Session is folded: text, thinking and tool calls of a subagent
// (parentToolUseId set) belong to the subagent tree (ticket 15); a working Subagent's row opens into its latest
// steps (subagentSteps, worfy-agent-activity ticket 05). Bookkeeping events (init,
// status, commands, account, rate limits, unknown SDK messages) draw nothing.
import { typedText, type MessageAttachment } from '../../shared/agent/attachments'
import type { AgentEvent } from '../../shared/agent/events'
import { hookSide, hookTool } from '../../shared/agent/hook-calls'
import { shownNotice } from '../../shared/agent/quoting-notices'
import { visibleLines } from '../../shared/visible'
import { stepText } from './agent-status'
import { NO_APPROVALS, type ApprovedCalls, type SubagentApprovals } from './approved-calls'
import { INTERRUPT_NOTICE } from './history'
import { quoteAnchor } from './quote-comments'

type EventOf<T extends AgentEvent['type']> = Extract<AgentEvent, { type: T }>

/** A subagent the Session started, and how it ended once it did. */
export interface SubagentRun {
  taskId: string
  description: string | null
  subagentType: string | null
  /** null while it runs. */
  status: string | null
  summary: string | null
  /** When it ended; absent while it runs, and for an end with no time. */
  endedAt?: number
  /** The calls of its own that Auto-approval All said "yes" to (worfy-polish ticket 497); absent without one. */
  approved?: SubagentApprovals
}

export interface ToolCall {
  id: string
  name: string
  input: unknown
  /** null until the result arrives. */
  result: { content: string; isError: boolean } | null
  /** The subagent this call started (the Agent tool). */
  subagent: SubagentRun | null
  /** Auto-approval All said "yes" to its permission request (worfy-polish ticket 497); absent otherwise. */
  approved?: true
  /** The key a row this call opens has (rowOrder), when the call was made and when its result came (worfy-polish ticket 559). */
  key: string
  at: number | null
  endedAt: number | null
}

/**
 * A row of the transcript. `at`: when the event that opened the row happened (the event's `at`,
 * ms since the epoch), the whole block's time for an answer; null when the event has none.
 */
export type TranscriptItem = { at: number | null } & (
  /** The user's message: the text as typed, and what went with it (worfy-ui ticket 28). */
  | { kind: 'prompt'; key: string; text: string; attachments: MessageAttachment[]; recordUuid?: string }
  /**
   * `streaming`: still being written (deltas), replaced by the whole block when it arrives. `anchor`: the
   * whole block's message id and the hash of its text (quote-comments.ts, quoteAnchor), which a comment
   * on a quote of it keeps (worfy-polish ticket 102); none while it streams. `recordUuid`: the transcript record of a
   * message «Fork from here» may fork after (worfy-polish ticket 180).
   */
  | { kind: 'text'; key: string; text: string; synthetic: boolean; streaming: boolean; anchor?: string; recordUuid?: string }
  /** `since`: when the first part of a streamed block came; `at` is then the time of the whole block. */
  | { kind: 'thinking'; key: string; text: string; streaming: boolean; since?: number }
  /** Consecutive tool calls, drawn as one group. */
  | { kind: 'tools'; key: string; calls: ToolCall[] }
  /** `toolUseId`: the Agent call that started it, when that call is not among the events (it is in the part of the file not read). */
  | { kind: 'subagent'; key: string; run: SubagentRun; toolUseId?: string }
  /**
   * `calls`: the keys of the tool calls it ran for (ToolCall.key), several when it was one of them and nothing says which;
   * absent when that is not known, and for a hook of no call (worfy-polish ticket 579).
   */
  | { kind: 'hook'; key: string; event: EventOf<'hook'>; calls?: readonly string[] }
  | {
      kind: 'notice'
      key: string
      noticeKind: 'synthetic' | 'local_command' | 'notification'
      text: string
      action?: 'open-health-check' | 'open-health'
      /** A notice of worfy's own that stands as a block under this heading (worfy-harness-guarantees ticket 07). */
      title?: string
      /** What its "Copy details" copies. */
      details?: string
    }
  | { kind: 'result'; key: string; event: EventOf<'result'> }
  | { kind: 'error'; key: string; text: string }
  /** A write of a Product Session outside its folder that Auto-approval All allowed without a card (worfy-polish ticket 497). */
  | { kind: 'approved-write'; key: string; tool: string; path: string }
  /** An event drawn by a row of src/renderer/session/rows/ (rows/index.ts). */
  | { kind: 'extension'; key: string; event: AgentEvent }
)

/**
 * What Copy under a message copies: an answer's Markdown, a prompt as it is shown; '' for any other row. With
 * `attachmentLines` (TranscriptProps) a prompt read from the history has lines worfy added in its text, and goes
 * without them; one that shows attachments is live, and its text is the person's alone.
 * shortcut: such a history does not tell what went with a prompt, so a last paragraph of the same form (attachmentLines) the
 * person typed goes too, redo when codexTranscript (src/main/vendors/codex/history.ts) gives the attachments apart.
 */
export function copyText(item: TranscriptItem, attachmentLines: boolean): string {
  if (item.kind === 'prompt') return attachmentLines && item.attachments.length === 0 ? typedText(item.text) : item.text
  return item.kind === 'text' ? item.text : ''
}

/** The position in the Session of the event that opened a row (its key, foldTranscript): rows in order have growing positions. */
export const rowOrder = (key: string): number => Number(key.slice(1))

/**
 * Folds events into transcript rows. `extensionTypes` are the event types a row file draws; they
 * become `extension` items whatever else this file would do with them. `firstIndex` is the
 * position of `events[0]` in the whole Session (store.ts drops the oldest events): a row's key is
 * the position of the event that opened it, so it stays the same when older events are dropped. `approved`: the calls
 * Auto-approval All let through, which the store keeps beside the events (SessionLog.approved).
 */
export function foldTranscript(events: readonly AgentEvent[], extensionTypes: ReadonlySet<string> = new Set(), firstIndex = 0, approved: ApprovedCalls = NO_APPROVALS): TranscriptItem[] {
  const items: TranscriptItem[] = []
  const calls = new Map<string, ToolCall>()
  const subagents = new Map<string, SubagentRun>()
  // The tasks of Bash calls inside Subagents (`local_bash`): no Subagents.
  const bashTasks = new Set<string>()
  let streamingText: number | null = null
  let streamingThinking: number | null = null
  // The open group of tool calls: the next tool_use joins it until another row comes between.
  let group: Extract<TranscriptItem, { kind: 'tools' }> | null = null
  // A whole text block's anchor: its message id and its text, whatever came before it (quoteAnchor).
  const anchorOf = (messageId: string, text: string): { anchor?: string } => (messageId === '' ? {} : { anchor: quoteAnchor(messageId, text) })
  const recordOf = (event: EventOf<'text'> | EventOf<'notice'>): { recordUuid?: string } => (event.recordUuid === undefined ? {} : { recordUuid: event.recordUuid })
  // The rows of hooks shown while they run (a Stop hook of Codex), by event and name: the run's end takes
  // the row's place, or drops it when it said nothing (worfy-multi-vendor ticket 47).
  const runningHooks = new Map<string, number>()
  const dropped = new Set<number>()
  // For the hooks of a live Session, which name a tool and not its call (hookCalls): the calls of the latest answer of the
  // model, and the Subagents that run, whose calls are not among these events.
  let batch: ToolCall[] = []
  let batchOf: string | undefined
  const agents = new Set<string>()
  /**
   * The calls hook `event` ran for. A live one names its tool alone: it ran for the calls of that tool the model made at
   * once, those not answered yet when it ran before the call. While a Subagent runs it may be a hook of the Subagent's own
   * call, so it is nobody's.
   */
  const hookCalls = (event: EventOf<'hook'>): { calls?: readonly string[] } => {
    const side = hookSide(event.hookEvent)
    if (side === null) return {}
    if (event.toolUseId !== undefined) {
      const call = calls.get(event.toolUseId)
      return call === undefined ? {} : { calls: [call.key] }
    }
    const tool = hookTool(event)
    if (tool === null || agents.size > 0) return {}
    const owners = batch.filter((call) => call.name === tool && (side === 'after' || call.result === null))
    return owners.length === 0 ? {} : { calls: owners.map((call) => call.key) }
  }
  const dropRunningHooks = (): void => {
    for (const open of runningHooks.values()) dropped.add(open)
    runningHooks.clear()
  }

  const push = (item: TranscriptItem): void => {
    items.push(item)
    group = null
  }
  const replace = (index: number, item: TranscriptItem): void => {
    items[index] = item
  }
  const endStreaming = (): void => {
    for (const index of [streamingText, streamingThinking]) {
      const item = index === null ? undefined : items[index]
      if (item && (item.kind === 'text' || item.kind === 'thinking')) replace(index as number, { ...item, streaming: false })
    }
    streamingText = null
    streamingThinking = null
  }

  events.forEach((event, index) => {
    const key = `e${firstIndex + index}`
    const at = event.at ?? null
    if (extensionTypes.has(event.type)) {
      push({ kind: 'extension', key, at, event })
      return
    }
    switch (event.type) {
      case 'notice':
        if (event.kind === 'user') {
          // The interruption is shown once, by the turn's result.
          if (!INTERRUPT_NOTICE.test(event.text)) push({ kind: 'prompt', key, at, text: event.text, attachments: event.attachments ?? [], ...recordOf(event) })
        } else {
          push({
            kind: 'notice',
            key,
            at,
            noticeKind: event.kind,
            text: shownNotice(event),
            ...(event.action === undefined ? {} : { action: event.action }),
            ...(event.title === undefined ? {} : { title: event.title }),
            ...(event.details === undefined ? {} : { details: event.details }),
          })
        }
        return
      case 'delta': {
        if (event.parentToolUseId !== null) return
        const slot = event.kind === 'text' ? streamingText : streamingThinking
        const current = slot === null ? undefined : items[slot]
        if (current && (current.kind === 'text' || current.kind === 'thinking')) {
          replace(slot as number, { ...current, text: current.text + event.text })
          return
        }
        if (event.kind === 'thinking' && event.text.trim() === '') return
        push(event.kind === 'text' ? { kind: 'text', key, at, text: event.text, synthetic: false, streaming: true } : { kind: 'thinking', key, at, text: event.text, streaming: true })
        if (event.kind === 'text') streamingText = items.length - 1
        else streamingThinking = items.length - 1
        return
      }
      case 'text': {
        if (event.parentToolUseId !== null) return
        const slot = event.synthetic ? null : streamingText
        const current = slot === null ? undefined : items[slot]
        if (current?.kind === 'text') {
          // The whole block replaces the streamed one, and so does its time: a transcript file
          // has only the block, and the row reads the same after a restart.
          replace(slot as number, { ...current, at: at ?? current.at, text: event.text, streaming: false, ...anchorOf(event.messageId, event.text), ...recordOf(event) })
          streamingText = null
        } else {
          push({ kind: 'text', key, at, text: event.text, synthetic: event.synthetic, streaming: false, ...anchorOf(event.messageId, event.text), ...recordOf(event) })
        }
        return
      }
      case 'thinking': {
        if (event.parentToolUseId !== null) return
        const current = streamingThinking === null ? undefined : items[streamingThinking]
        // Without a text there is nothing to open: no row and no step (worfy-polish ticket 579).
        if (event.text.trim() === '') {
          if (streamingThinking !== null) dropped.add(streamingThinking)
          streamingThinking = null
          return
        }
        if (current?.kind === 'thinking') {
          replace(streamingThinking as number, { ...current, at: at ?? current.at, text: event.text, streaming: false, ...(current.at === null ? {} : { since: current.at }) })
          streamingThinking = null
        } else {
          push({ kind: 'thinking', key, at, text: event.text, streaming: false })
        }
        return
      }
      case 'tool_use': {
        if (event.parentToolUseId !== null) return
        const call: ToolCall = { id: event.id, name: event.name, input: event.input, result: null, subagent: null, key, at, endedAt: null, ...(approved.calls.has(event.id) ? { approved: true } : {}) }
        calls.set(event.id, call)
        if (event.messageId === undefined ? batch.some((each) => each.result !== null) : event.messageId !== batchOf) batch = []
        batchOf = event.messageId
        batch.push(call)
        if (group === null) {
          const opened: Extract<TranscriptItem, { kind: 'tools' }> = { kind: 'tools', key, at, calls: [call] }
          push(opened)
          group = opened
        } else {
          group.calls.push(call)
        }
        return
      }
      case 'tool_result': {
        const call = calls.get(event.toolUseId)
        // The paths of a file change are the Vendor's as they came (src/main/vendors/codex/items.ts, changeLine).
        if (call) {
          call.result = { content: call.name === 'fileChange' ? visibleLines(event.content) : event.content, isError: event.isError }
          call.endedAt = at
        }
        return
      }
      case 'subagent': {
        if (event.phase === 'finished') agents.delete(event.taskId)
        else if (event.ambient !== true && event.taskType !== 'local_bash') agents.add(event.taskId)
        // A Bash call of a Subagent that Claude Code reports as a task of its own (`local_bash`, a call of ~3 s or longer)
        // is no Subagent: no row of its own, at its start or its end (worfy-agent-activity ticket 05). One of the main
        // thread, run in the background, stays on its call's row.
        if (bashTasks.has(event.taskId)) return
        const known = subagents.get(event.taskId)
        if (known) {
          // A start that named no one (a Codex spawn_agent) is named by a later event of the same task.
          known.description ??= event.description
          if (event.phase === 'finished') {
            known.status = event.status
            known.summary = event.summary
            if (at !== null) known.endedAt = at
          } else {
            // Set working again after its end (a Codex Subagent, worfy-polish ticket 601): the end was of the task before.
            known.status = null
            known.summary = null
            delete known.endedAt
          }
          return
        }
        const run: SubagentRun = {
          taskId: event.taskId,
          description: event.description,
          subagentType: event.subagentType,
          status: event.phase === 'finished' ? event.status : null,
          summary: event.summary,
          ...(approved.subagents[event.taskId] === undefined ? {} : { approved: approved.subagents[event.taskId]! }),
        }
        // A subagent started by an Agent tool call of this thread is shown on that call's row.
        const call = event.toolUseId === null ? undefined : calls.get(event.toolUseId)
        if (event.taskType === 'local_bash' && !call) {
          bashTasks.add(event.taskId)
          return
        }
        subagents.set(event.taskId, run)
        if (call) call.subagent = run
        else push({ kind: 'subagent', key, at, run, ...(event.toolUseId === null ? {} : { toolUseId: event.toolUseId }) })
        return
      }
      case 'auto_approval':
        if (event.productWrite !== undefined) push({ kind: 'approved-write', key, at, tool: event.tool, path: event.productWrite.path })
        return
      case 'hook': {
        const run = `${event.hookEvent}\0${event.hookName}`
        const open = event.outcome === 'running' ? undefined : runningHooks.get(run)
        const row = open === undefined ? undefined : items[open]
        if (open !== undefined && row !== undefined) {
          runningHooks.delete(run)
          if (quietHook(event)) dropped.add(open)
          else replace(open, { kind: 'hook', key: row.key, at: row.at, event })
          return
        }
        if (quietHook(event)) return
        push({ kind: 'hook', key, at, event, ...hookCalls(event) })
        if (event.outcome === 'running') runningHooks.set(run, items.length - 1)
        return
      }
      case 'result':
        endStreaming()
        // A hook still shown as running when its turn ended did not end by itself (an interrupted turn stops it).
        dropRunningHooks()
        push({ kind: 'result', key, at, event })
        return
      case 'state':
        // A process that died, or a Session closed or idle again, ends whatever hook was still shown as running.
        if (event.state === 'error' || event.state === 'closed' || event.state === 'idle') dropRunningHooks()
        if (event.state === 'error' || event.state === 'closed') agents.clear()
        if (event.state === 'error') {
          endStreaming()
          push({ kind: 'error', key, at, text: event.error ?? 'The Session stopped with an error' })
        }
        return
      default:
        return
    }
  })
  return dropped.size === 0 ? items : items.filter((_, index) => !dropped.has(index))
}

/**
 * A Codex hook run that ended and said nothing: `completed`, no exit code but 0, no output. Only the end of a
 * running row is that quiet; a hook of Claude Code reaches the fold only when it said something.
 */
function quietHook(event: EventOf<'hook'>): boolean {
  return event.outcome === 'completed' && (event.exitCode === null || event.exitCode === 0) && event.stdout.trim() === '' && event.stderr.trim() === ''
}

/** One step of a working Subagent, as its open row shows it (worfy-agent-activity ticket 05): a call and how it ended. */
export interface SubagentStep {
  id: string
  /** What the step does, as the Subagent's status line says it (agent-status.ts, stepText). */
  text: string
  /** When the call was made. */
  at: number | null
  outcome: 'running' | 'done' | 'error'
}

/** The steps an open Subagent row shows at most: the latest. */
export const SHOWN_STEPS = 10

/**
 * The latest steps of a Subagent from its kept events (store.ts, `steps`), oldest first: each call it made, from its
 * `tool_use` to its `tool_result`. A task Claude Code reports (`subagent`) is no step.
 */
export function subagentSteps(events: readonly AgentEvent[], most = SHOWN_STEPS): SubagentStep[] {
  const steps: SubagentStep[] = []
  const byId = new Map<string, number>()
  for (const event of events) {
    if (event.type === 'tool_use') {
      byId.set(event.id, steps.length)
      steps.push({ id: event.id, text: stepText(event.name, event.input), at: event.at ?? null, outcome: 'running' })
    } else if (event.type === 'tool_result') {
      const at = byId.get(event.toolUseId)
      if (at !== undefined) steps[at] = { ...steps[at]!, outcome: event.isError ? 'error' : 'done' }
    }
  }
  return steps.slice(-most)
}

// ── the rows the Transcript draws (worfy-ui ticket 22) ──────────────────────────

// The row window lives in row-window.ts, shared with the Sequence view (worfy-agent-turn ticket 03); its
// names stay importable from here.
export { DRAW_ALL_UP_TO, FIRST_DRAWN, MAX_DRAWN, OVERSCAN, rowWindow, spanOf, stepOf } from './row-window'

/** The height a row not measured yet is taken to have, while no row is measured: 60, and the 12 a message's icons add (session.css, .w-tr__actions). */
export const ROW_ESTIMATE = 72

/**
 * The row of `rows` that stands for row `key` when that row is gone: the last one whose key comes
 * before it, which holds its event now (a run of tool calls that an earlier call, read later,
 * joined starts at that call's key), else the first one (the cap of the events dropped it). -1
 * without rows.
 */
export function rowFor(rows: readonly { key: string }[], key: string): number {
  const order = rowOrder(key)
  let holder = -1
  for (let row = 0; row < rows.length && rowOrder(rows[row]!.key) <= order; row += 1) holder = row
  return holder >= 0 ? holder : rows.length > 0 ? 0 : -1
}
