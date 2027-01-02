// What stands on the page of a chat, line by line: the events of the Session folded by the rules of worfy itself
// (src/shared/chat/), and beside them what waits in the queue and what the person has just sent. Only plain values come out,
// and a line whose values stay is the same object again, so a long chat does not draw anew with every word of an answer.
// Pure: no React, no clock, no connection.
import type { AgentEvent, QueuedMessage } from '../../../src/shared/agent/events'
import { personsQueued } from '../../../src/shared/agent/events'
import { agentStatusLines, statusTracker } from '../../../src/shared/chat/agent-status'
import { answeredQuestion } from '../../../src/shared/chat/answered-question'
import type { ApprovedCalls } from '../../../src/shared/chat/approved-calls'
import { foldTranscript, type SubagentRun, type ToolCall, type TranscriptItem } from '../../../src/shared/chat/fold'
import { groupSteps, type StepKind, stepsWord, stripName, type WorkStep, workTime } from '../../../src/shared/chat/steps'
import { compactRows, partRuns, type TranscriptRow, type WorkRow, workStepOf } from '../../../src/shared/chat/work-rows'
import type { SubagentSteps } from '../../../src/shared/chat/session-log'
import { parseAnswer } from '../../../src/shared/polls/answer'
import { pollReader, type Polls, type ShownPoll } from '../../../src/shared/polls/read-polls'
import type { Round } from '../../../src/shared/polls/round'
import { toolSummary } from '../../../src/shared/transcript/find'
import type { PollStands } from './polls'

/** One step in the list a line of steps opens to. */
export interface StepLine {
  key: string
  kind: StepKind
  /** The tool, and what it was given on one line. */
  name: string
  detail: string
  state: 'done' | 'running' | 'error'
  /** The start of a failed step's error; else empty. */
  error: string
}

export type ChatLine = { key: string } & (
  /**
   * A message of the person. `files`: the names of what went with it. `state` is empty for one the agent has; `queued`: it goes
   * when the turn that runs is over; `held`: the queue was stopped; `sending`, `unknown`: of drafts.ts.
   */
  | { kind: 'me'; at: number | null; text: string; files: string; state: '' | 'queued' | 'held' | 'sending' | 'unknown' }
  | { kind: 'text'; at: number | null; text: string; streaming: boolean }
  /** `icons`: the last ones, of `more` others there is no icon. `words`: how many steps, and how long. `label`: for VoiceOver. */
  | { kind: 'steps'; at: number | null; icons: { kind: StepKind; failed: boolean }[]; words: string; label: string; running: boolean; steps: StepLine[] }
  | { kind: 'answered'; at: number | null; answers: { question: string; answer: string }[] }
  /** A Subagent. `line`: what it does now, or how it ended. */
  | { kind: 'agent'; name: string; line: string; state: 'works' | 'done' | 'failed' }
  /** A round of questions: the words before and after it are lines of their own. `anchor`: its message. `source`: all of that, as written. */
  | { kind: 'poll'; at: number | null; anchor: string; round: Round; source: string; stands: PollStands }
  | { kind: 'note'; at: number | null; text: string; failed: boolean }
)

/** A message on its way (drafts.ts). */
export interface OnItsWay {
  text: string
  at: number
  state: 'sending' | 'unknown'
  /** It answers the round of questions with this anchor. */
  poll?: string
}

export interface ChatParts {
  /** In the order of the conversation, and the place of the first in the whole Session. */
  events: readonly AgentEvent[]
  first: number
  approved?: ApprovedCalls | undefined
  /** The latest events of each Subagent, which are not among `events`. */
  subagents?: SubagentSteps | undefined
  /** A turn runs now. */
  turn: boolean
  /** The calls that ask the person now: each has a row of its own on the page. */
  asking: ReadonlySet<string>
  queue: { items: readonly QueuedMessage[]; paused: boolean }
  sent: OnItsWay | null
  /** The anchors of the rounds this phone answered. */
  mine?: ReadonlySet<string>
}

/** Of what the agent does now; null: nothing runs, or nobody knows. */
export interface NowLine {
  text: string
  since: number | null
}

/** The most icons a line of steps has on a phone: its count says the rest. */
export const ICONS_MAX = 8
/** Of one question among others that were answered. */
const NO_ANSWER = '\u2014'
const COMMAND: ReadonlySet<string> = new Set(['command'])

/** Whether two plain values are the same. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false
  const [mine, theirs] = [a as Record<string, unknown>, b as Record<string, unknown>]
  const keys = Object.keys(mine)
  return keys.length === Object.keys(theirs).length && keys.every((key) => Object.hasOwn(theirs, key) && same(mine[key], theirs[key]))
}

/** The bare words of a line, for a page that could not draw it. */
export function plainOf(line: ChatLine): string {
  switch (line.kind) {
    case 'me':
    case 'text':
    case 'note':
      return line.text
    case 'steps':
      return line.label
    case 'agent':
      return [line.name, line.line].filter((part) => part !== '').join(': ')
    case 'answered':
      return line.answers.map(({ question, answer }) => `${question} ${answer}`).join('\n')
    case 'poll':
      return line.source
  }
}

const stepLine = ({ id, kind, name, detail, state, error }: WorkStep): StepLine => ({ key: id, kind, name, detail, state, error: error ?? '' })

function stepsOf(row: WorkRow, turn: boolean): ChatLine | null {
  // One that asks the person stands on the page by itself.
  const steps = row.parts.map((part) => workStepOf(part, partRuns(part, turn)))
  if (steps.length === 0) return null
  const running = steps.some(({ state }) => state === 'running')
  const time = running || row.from === null || row.to === null ? null : workTime(row.to - row.from)
  return {
    key: row.key,
    kind: 'steps',
    at: row.at,
    icons: groupSteps(steps).slice(-ICONS_MAX).map(({ kind, failed }) => ({ kind, failed })),
    words: time === null ? stepsWord(steps.length) : `${stepsWord(steps.length)}, ${time}`,
    label: time === null ? stripName(steps) : `${stripName(steps)}, ${time}`,
    running,
    steps: steps.map(stepLine),
  }
}

/** `completed` is Claude's word and Codex's: any other end is no good one. */
function agentLine(key: string, run: SubagentRun, now: string | undefined, name: string): ChatLine {
  const state = run.status === null ? 'works' : run.status === 'completed' ? 'done' : 'failed'
  return { key, kind: 'agent', name: run.description ?? run.subagentType ?? name, line: state === 'works' ? (now ?? '') : state === 'failed' ? (run.summary ?? run.status ?? '') : '', state }
}

/** Reads the lines of one chat again and again; it keeps what it knows of the chat, so each chat has one of its own. */
export function chatLines(): (parts: ChatParts) => { lines: readonly ChatLine[]; now: NowLine | null; polls: Polls } {
  const status = statusTracker()
  const polls = pollReader()
  let before = new Map<string, ChatLine>()
  /**
   * The line each step stood in. «Load earlier» puts older steps before those of the first line: it stays the same line, else the
   * list loses the place the person looks at, and a line they opened closes.
   */
  let lineOf = new Map<string, string>()
  let last: readonly ChatLine[] = []
  /** The anchors of the rounds that stood open here. */
  const waited = new Set<string>()

  return ({ events, first, approved, subagents, turn, asking, queue, sent, mine: answered }) => {
    const statuses = agentStatusLines(status(events, first), subagents)
    const found = polls(events)
    const lines: ChatLine[] = []

    const standsOf = (anchor: string, { round, state }: ShownPoll): PollStands => {
      if (state.kind === 'answered') return { is: 'answered', answers: state.answers, text: state.said.at(-1)!, elsewhere: waited.has(anchor) && answered?.has(anchor) !== true }
      const over = state.kind === 'open' ? null : ({ is: state.kind === 'chat' ? 'chat' : 'replaced' } as const)
      if (over === null) waited.add(anchor)
      // An answer from here may wait still, though something else was said before it.
      else if (answered?.has(anchor) !== true) return over
      for (const { text } of queue.items.toReversed()) {
        const answers = parseAnswer(text, round.questions)
        if (answers !== null) return { is: 'queued', answers, text }
      }
      return over ?? { is: 'open' }
    }
    const calls = (row: Extract<TranscriptItem, { kind: 'tools' }>): void => {
      for (const call of row.calls) {
        if (asking.has(call.id)) continue
        const line = callLine(call, statuses.subagents.get(call.id)?.text)
        if (line !== null) lines.push(line)
      }
    }
    const add = (row: TranscriptRow): void => {
      const { key, at } = row
      switch (row.kind) {
        case 'prompt':
          return void lines.push({ key, kind: 'me', at, text: row.text, files: row.attachments.map(({ name }) => name).join(', '), state: '' })
        case 'text': {
          const poll = row.anchor === undefined ? undefined : found.get(row.anchor)
          if (poll === undefined) return void lines.push({ key, kind: 'text', at, text: row.text, streaming: row.streaming })
          const { intro, tail } = poll.round
          if (intro.trim() !== '') lines.push({ key: `${key}-intro`, kind: 'text', at, text: intro, streaming: false })
          lines.push({ key, kind: 'poll', at, anchor: row.anchor!, round: poll.round, source: row.text, stands: standsOf(row.anchor!, poll) })
          if (tail.trim() !== '') lines.push({ key: `${key}-tail`, kind: 'text', at, text: tail, streaming: false })
          return
        }
        case 'work': {
          const parts = row.parts.filter(({ call }) => call === undefined || !asking.has(call.id))
          const line = stepsOf(parts.length === row.parts.length ? row : { ...row, parts }, turn)
          return void (line !== null && lines.push(line))
        }
        case 'tools':
          return calls(row)
        case 'subagent':
          return void lines.push(agentLine(key, row.run, statuses.subagents.get(row.toolUseId ?? row.run.taskId)?.text, 'Subagent'))
        case 'extension':
          return void (row.event.type === 'command' && lines.push({ key, kind: 'me', at, text: `${row.event.name} ${row.event.args}`.trim(), files: '', state: '' }))
        case 'approved-write':
          return void lines.push({ key, kind: 'note', at, text: `${row.tool} ${row.path}`, failed: false })
        case 'notice':
          return void lines.push({ key, kind: 'note', at, text: row.title === undefined ? row.text : `${row.title}: ${row.text}`, failed: false })
        case 'error':
          return void lines.push({ key, kind: 'note', at, text: row.text, failed: true })
        case 'result':
          // A turn that went well ends with its answer.
          if (row.event.interrupted) lines.push({ key, kind: 'note', at, text: 'Interrupted', failed: false })
          else if (row.event.isError) lines.push({ key, kind: 'note', at, text: row.event.error ?? 'The turn failed', failed: true })
      }
    }
    for (const row of compactRows(foldTranscript(events, COMMAND, first, approved))) add(row)
    for (const { id, text } of personsQueued({ items: queue.items })) lines.push({ key: `queue-${id}`, kind: 'me', at: null, text, files: '', state: queue.paused ? 'held' : 'queued' })
    // An answer to an open round stands in the card of the round.
    if (sent !== null && (sent.poll === undefined || found.get(sent.poll)?.state.kind !== 'open')) lines.push({ key: 'sent', kind: 'me', at: sent.at, text: sent.text, files: '', state: sent.state })

    const taken = new Set(lines.map(({ key }) => key))
    const shared = lines.map((line) => {
      const known = line.kind === 'steps' && !before.has(line.key) ? line.steps.map(({ key }) => lineOf.get(key)).find((key) => key !== undefined) : undefined
      const mine = known === undefined || taken.has(known) ? line : { ...line, key: known }
      const old = before.get(mine.key)
      return old !== undefined && same(old, mine) ? old : mine
    })
    before = new Map(shared.map((line) => [line.key, line]))
    lineOf = new Map(shared.flatMap((line) => (line.kind === 'steps' ? line.steps.map(({ key }): [string, string] => [key, line.key]) : [])))
    if (shared.length !== last.length || shared.some((line, at) => line !== last[at])) last = shared
    return { lines: last, now: turn && statuses.main !== null ? { text: statuses.main.text, since: statuses.main.since } : null, polls: found }
  }
}

/** A call with a row of its own: it started a Subagent, or asked the person something. */
function callLine(call: ToolCall, now: string | undefined): ChatLine | null {
  if (call.name === 'AskUserQuestion') {
    const answered = answeredQuestion(call)
    if (answered === null) {
      // Not answered, or in words nobody knows: the step says that it was asked.
      const error = call.result?.isError === true ? call.result.content : ''
      return { key: call.key, kind: 'note', at: call.at, text: call.result === null || error === '' ? 'Asked a question' : 'Asked a question, and got no answer', failed: false }
    }
    return { key: call.key, kind: 'answered', at: call.at, answers: answered.questions.map(({ question }) => ({ question, answer: Object.hasOwn(answered.answers, question) ? answered.answers[question]! : NO_ANSWER })) }
  }
  const run: SubagentRun = call.subagent ?? { taskId: call.id, description: null, subagentType: null, status: call.result === null ? null : call.result.isError ? 'failed' : 'completed', summary: call.result?.isError === true ? call.result.content : null }
  return agentLine(call.key, run, now, toolSummary(call.input))
}
