// The transcript as «Compact» draws it (worfy-polish ticket 559): what the agent did between two messages — its thinking,
// its tool calls, the hooks and what Claude Code added — is one row, a line of icons (../work-strip/WorkStrip.tsx), in
// place of a row for each. Everything else keeps its row: messages, permission and question cards, the end of a turn, a
// compaction, and the calls that started a Subagent.
//
// A row's key is the key of the first event it holds, and keys grow from row to row (fold.ts, rowOrder): the window of
// rows, find and the jumps go by that. So a step never moves before a row older than itself but into one that is there
// already, and the key of a line stays while steps are added at its end.
import { hookSide } from '../../shared/agent/hook-calls'
import { rowOrder, type ToolCall, type TranscriptItem } from '../../shared/chat/fold'
import { hookOutput, toolSummary } from '../../shared/transcript/find'
import { AGENT_TOOLS } from '../../shared/transcript/subagents'
import { toolKind, type StepKind, type WorkStep } from '../work-strip/steps'

type ItemOf<Kind extends TranscriptItem['kind']> = Extract<TranscriptItem, { kind: Kind }>

/** A step of a line: a tool call, or a row of its own in «Detailed». `start` and `end`: when it began and ended, as far as known. */
export type WorkPart = { key: string; start: number | null; end: number | null } & ({ call: ToolCall; item?: undefined } | { item: ItemOf<'thinking' | 'hook' | 'notice'>; call?: undefined })

/** The line of icons. `from`, `to`: when its work began and ended; null while not known. */
export interface WorkRow {
  kind: 'work'
  key: string
  at: number | null
  parts: WorkPart[]
  from: number | null
  to: number | null
}

/** A row of the transcript, whichever way it is shown. */
export type TranscriptRow = TranscriptItem | WorkRow

/**
 * Hook outcomes that are an error (worfy-daily ticket 25): `error` and `cancelled` of a live
 * Session's hook_response, `blocked` of a Stop hook summary, and the attachment types of Claude
 * Code 2.1.291 transcripts (`hook_blocking_error`, `hook_non_blocking_error`,
 * `hook_error_during_execution`, `hook_cancelled`, `hook_stopped_continuation`), and `failed`, `blocked`
 * and `stopped` of a Codex hook run (worfy-multi-vendor ticket 47). Any other outcome
 * (`success`, `permission_decision`, `deferred_tool`) gets a cross only with a non-zero exit code.
 */
const HOOK_FAILURES: ReadonlySet<string> = new Set([
  'error',
  'cancelled',
  'blocked',
  'blocking_error',
  'non_blocking_error',
  'error_during_execution',
  'stopped_continuation',
  'failed',
  'stopped',
])

/** What `blockedBy` read of each hook. */
const answered = new WeakMap<ItemOf<'hook'>['event'], { reason: string } | null>()

/**
 * The reason in a hook's JSON answer that blocks (`decision: block`) or stops the agent (`continue: false`): Claude Code
 * obeys it with exit code 0 too; null for any other answer. The Harness's contract runner reads it the same way
 * (src/main/harness/contract/runner.ts, blockingHooks). Read once for each event: every event of a turn folds them all anew.
 */
function blockedBy(event: ItemOf<'hook'>['event']): { reason: string } | null {
  let read = answered.get(event)
  if (read === undefined) {
    read = null
    if (event.stdout.trimStart().startsWith('{')) {
      try {
        const answer = JSON.parse(event.stdout) as Record<string, unknown>
        if (answer.decision === 'block' || answer.continue === false) {
          const reason = answer.decision === 'block' ? answer.reason : answer.stopReason
          read = { reason: typeof reason === 'string' ? reason : '' }
        }
      } catch {
        // Not JSON: a text the hook printed.
      }
    }
    answered.set(event, read)
  }
  return read
}

export const hookFailed = (event: ItemOf<'hook'>['event']): boolean => HOOK_FAILURES.has(event.outcome) || (event.exitCode !== null && event.exitCode !== 0) || blockedBy(event) !== null

/**
 * Whether a call keeps a row of its own: it started a Subagent. A command Claude Code runs as a task (`local_bash`, one
 * that takes a few seconds or runs in the background) is a step like any other.
 */
const isCard = (call: ToolCall): boolean => AGENT_TOOLS.has(call.name) || (call.subagent !== null && toolKind(call.name) !== 'terminal')

const latest = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.max(a, b))

/**
 * `items` (foldTranscript) with each stretch of work between messages as one line. Cards of Subagents stay together: what
 * says nothing of the agent's own work — a hook that went well, a text Claude Code added, thinking — makes no line
 * between two of them. Such a hook or text goes into the line before the cards, and with none there, into the one after.
 */
export function compactRows(items: readonly TranscriptItem[]): TranscriptRow[] {
  // The questions with a card of their own: the call that asked them is a step. A transcript read from a file has none.
  const asked = new Set<string>()
  for (const item of items) if (item.kind === 'extension' && item.event.type === 'question_request' && item.event.toolUseId !== null) asked.add(item.event.toolUseId)

  const rows: TranscriptRow[] = []
  let line: WorkRow | null = null
  /** The row of Subagent calls the next such call joins: only quiet steps came since. */
  let cards: ItemOf<'tools'> | null = null
  /** Whether the last row is a line: the next step joins it. */
  let open = false
  /** When what came last in this turn ended: thinking read from a file has only its own end. */
  let clock: number | null = null

  const add = (part: WorkPart, at: number | null, quiet: boolean, aside: boolean): void => {
    if (!quiet) cards = null
    if (!open && aside && line !== null) {
      line.parts.push(part)
      return
    }
    if (!open || line === null) {
      line = { kind: 'work', key: part.key, at, parts: [], from: part.start, to: null }
      rows.push(line)
      open = true
    }
    line.parts.push(part)
    line.from ??= part.start
    line.to = latest(line.to, part.end)
    clock = latest(clock, part.end)
  }
  /** A row that ends the stretch of work. */
  const own = (item: TranscriptItem, end: number | null): void => {
    rows.push(item)
    line = null
    cards = null
    open = false
    clock = end
  }

  for (const item of items) {
    switch (item.kind) {
      case 'thinking':
        add({ key: item.key, start: item.since ?? clock ?? item.at, end: item.streaming ? null : item.at, item }, item.since ?? item.at, true, false)
        break
      case 'hook': {
        const failed = hookFailed(item.event)
        const running = item.event.outcome === 'running'
        add({ key: item.key, start: item.at, end: running ? null : (item.event.at ?? null), item }, item.at, !failed && !running, !failed && !running)
        break
      }
      case 'notice':
        if (item.noticeKind === 'synthetic') add({ key: item.key, start: item.at, end: item.at, item }, item.at, true, true)
        else own(item, item.at)
        break
      case 'tools':
        for (const call of item.calls) {
          if (isCard(call)) {
            if (cards === null) {
              cards = { kind: 'tools', key: call.key, at: call.at, calls: [] }
              rows.push(cards)
              open = false
            }
            cards.calls.push(call)
            clock = latest(clock, call.endedAt)
          } else if (call.name === 'AskUserQuestion' && !asked.has(call.id)) own({ kind: 'tools', key: call.key, at: call.at, calls: [call] }, call.endedAt)
          else add({ key: call.key, start: call.at, end: call.endedAt, call }, call.at, false, false)
        }
        break
      case 'subagent':
        rows.push(item)
        cards = null
        open = false
        break
      case 'prompt':
      case 'text':
        own(item, item.at)
        break
      default:
        own(item, null)
    }
  }
  return rows
}

/** What a step of a line is and says (work-strip/steps.ts, WorkStep), all but how it is drawn. */
export interface PartFacts {
  kind: StepKind
  name: string
  detail: string
  failed: boolean
  /** The start of the error, on one line; undefined for a step that went well. */
  error: string | undefined
  approved: boolean
}

/** The start of `text` on one line: `Exit code 1 · 3 failed`. */
function startOf(text: string): string {
  const lines = text.slice(0, 1000).split('\n').map((line) => line.trim())
  return lines.filter((line) => line !== '').join(' · ').slice(0, 300)
}

export function partFacts(part: WorkPart): PartFacts {
  if (part.call !== undefined) {
    const { call } = part
    const taskFailed = call.subagent !== null && call.subagent.status !== null && call.subagent.status !== 'completed'
    const failed = call.result?.isError === true || taskFailed
    const error = call.result?.isError === true ? startOf(call.result.content) : (call.subagent?.summary ?? call.subagent?.status ?? '')
    return { kind: toolKind(call.name), name: call.name, detail: toolSummary(call.input), failed, error: failed ? error : undefined, approved: call.approved === true }
  }
  const { item } = part
  if (item.kind === 'thinking') return { kind: 'thinking', name: 'Thinking', detail: '', failed: false, error: undefined, approved: false }
  if (item.kind === 'notice') return { kind: 'added', name: 'Added by Claude Code', detail: '', failed: false, error: undefined, approved: false }
  const failed = hookFailed(item.event)
  const blocked = blockedBy(item.event)
  const said = startOf(item.event.stderr) || startOf(blocked?.reason ?? hookOutput(item.event))
  const ended = item.event.exitCode !== null && item.event.exitCode !== 0 ? `exit ${item.event.exitCode}` : blocked === null ? item.event.outcome : 'blocked'
  return { kind: 'hook', name: `${item.event.hookEvent} hook`, detail: item.event.hookName, failed, error: failed ? (said === '' ? ended : `${ended}: ${said}`) : undefined, approved: false }
}

/**
 * Whether a call or a hook of a line goes on: a command whose task has no end yet, long after its call was answered
 * (`run_in_background`, «Move to background»), and, while the turn it belongs to runs (`turn`), one with no answer yet.
 */
export function partRuns({ call, item }: WorkPart, turn: boolean): boolean {
  if (call !== undefined) return call.subagent?.status === null || (turn && call.result === null)
  return turn && item.kind === 'hook' && item.event.outcome === 'running'
}

/**
 * A part as the step of a line (../work-strip/WorkStrip.tsx), for every chat that draws one: the Session view and the chat
 * of the Assistant (../assistant/ChatSteps.tsx). `draw`: the step opened under the line.
 */
export function workStepOf(part: WorkPart, running: boolean, draw: WorkStep['draw']): WorkStep {
  const { kind, name, detail, failed, error, approved } = partFacts(part)
  const { item } = part
  const hookOf = item?.kind === 'hook' && item.calls !== undefined ? { calls: item.calls, before: hookSide(item.event.hookEvent) === 'before' } : undefined
  return { id: part.key, kind, name, detail, state: failed ? 'error' : running ? 'running' : 'done', ms: running ? null : partTime(part), error, note: approved ? 'auto-approved' : undefined, hookOf, draw }
}

/**
 * Everything the agent did in `items` as the parts of one line, in order: the calls that started a Subagent too, which
 * have cards of their own in a Session. For a chat with one line above each answer.
 */
export function allParts(items: readonly TranscriptItem[]): WorkPart[] {
  return compactRows(items)
    .flatMap((row): WorkPart[] => {
      if (row.kind === 'work') return row.parts
      return row.kind === 'tools' ? row.calls.map((call) => ({ key: call.key, start: call.at, end: call.endedAt, call })) : []
    })
    .sort((a, b) => rowOrder(a.key) - rowOrder(b.key))
}

/** How long a step took, ms: a command to the end of its task, not to the answer of its call; null when it is not known. */
export function partTime({ start, end, call }: WorkPart): number | null {
  const ended = call?.subagent?.endedAt ?? end
  return start === null || ended === null ? null : ended - start
}

/** Whether two folds of a Session made the same line: a line that did not change is not drawn again on each event. */
export function sameWork(a: WorkRow, b: WorkRow): boolean {
  if (a.key !== b.key || a.at !== b.at || a.from !== b.from || a.to !== b.to || a.parts.length !== b.parts.length) return false
  return a.parts.every((was, at) => {
    const now = b.parts[at]!
    if (was.key !== now.key || was.start !== now.start || was.end !== now.end) return false
    if (was.call !== undefined) {
      const { call } = now
      return (
        call !== undefined &&
        was.call.input === call.input &&
        was.call.result?.content === call.result?.content &&
        was.call.result?.isError === call.result?.isError &&
        was.call.approved === call.approved &&
        was.call.subagent?.status === call.subagent?.status &&
        was.call.subagent?.description === call.subagent?.description
      )
    }
    const { item } = now
    if (item === undefined || was.item.kind !== item.kind) return false
    if (item.kind === 'hook') return was.item.kind === 'hook' && was.item.event === item.event
    return was.item.kind !== 'hook' && was.item.text === item.text
  })
}
