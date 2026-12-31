// The steps of the answers in the Assistant's chat (worfy-polish ticket 558): what the strip of icons above an answer is
// drawn from, the events of an ordinary Session (../session/chat-steps.ts).
//
// - Kept: `<WORFY_DATA_DIR>/assistant/chat-steps/<id of the answer>.jsonl`, in worfy's own data folder (ADR-0005), an event
//   a line, added as it comes; so the steps outlast a restart, and a worfy that broke off keeps those of its last answer.
//   A file goes with its answer: keepOnly() at each start and each message.
// - What is written went through redactSecrets, and a long text through clipText: a step opens to what its row in a
//   Session would show.
// - The window gets two forms. The strip, of every event but its short fields only (lightEvent): what the icons, their
//   tooltips and the line of what goes on now need. And one step whole, once it is opened.
// - The other Machine of a pair gets neither (ADR-0129, point 8): the name of each tool, its state and its time (bareStrip).
import { appendFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { agentEvent } from '../../../shared/agent/events'
import type { ChatStrip } from '../../../shared/assistant/window'
import { redactSecrets, REDACTED } from '../../../shared/terminal-ai/redact'
import { lookedThrough, standsIn, type Round } from '../../../shared/polls/round'
import { clipText, TEXT_LIMIT } from '../../../shared/transcript/find'
import { isStepEvent, type StepEvent } from '../session/chat-steps'
import { removeFile } from '../../storage/remove'

/** The most events a strip carries, the latest: each change of an answer under way sends its strip whole. */
export const STRIP_EVENTS_MAX = 600
/** The most characters of one text of a strip: the tooltip of a step shows one line. */
const LIGHT_TEXT = 300

const SECRET_KEY = /(?:password|passwd|secret|token|api_?key|authorization)$/iu

/** `text` without its secrets, at the length a row shows. What is past it is not searched, but for a secret the cut falls in. */
const kept = (text: string): string => (text.length > 2 * TEXT_LIMIT ? `${redactSecrets(text.slice(0, 2 * TEXT_LIMIT)).slice(0, TEXT_LIMIT)}\n… (${text.length - TEXT_LIMIT} more characters)` : clipText(redactSecrets(text)))

/** The input of a tool with each text in it kept so. */
function keptInput(value: unknown, key = ''): unknown {
  if (typeof value === 'string') return SECRET_KEY.test(key) && value !== '' ? REDACTED : kept(value)
  if (Array.isArray(value)) return value.map((each) => keptInput(each, key))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, keptInput(each, name)]))
  return value
}

/** An event as it is kept. */
export function keptEvent(event: StepEvent): StepEvent {
  switch (event.type) {
    case 'tool_use':
      return { ...event, input: keptInput(event.input) }
    case 'tool_result':
      return { ...event, content: kept(event.content) }
    case 'hook':
      return { ...event, stdout: kept(event.stdout), stderr: kept(event.stderr) }
    case 'subagent':
      return { ...event, description: event.description === null ? null : kept(event.description), summary: event.summary === null ? null : kept(event.summary) }
    default:
      return { ...event, text: kept(event.text) }
  }
}

/** What Claude Code writes in the person's name at a compaction: its own summary, which repeats the Assistant's rounds. */
const COMPACTED = 'This session is being continued from a previous conversation'

/** The texts of a step that came from elsewhere: a result, the report of an agent. */
function readIn(event: StepEvent): string[] {
  if (event.type === 'tool_result') return [event.content]
  if (event.type === 'notice') return event.text.startsWith(COMPACTED) ? [] : [event.text]
  return event.type === 'subagent' ? [event.summary, event.result].filter((text) => typeof text === 'string') : []
}

const light = (text: string): string => (text.length > LIGHT_TEXT ? `${text.slice(0, LIGHT_TEXT)}…` : text)

/** The answer of a hook in JSON; null when its output is none. */
function answerOf(stdout: string): Record<string, unknown> | null {
  if (!stdout.trimStart().startsWith('{')) return null
  try {
    return JSON.parse(stdout) as Record<string, unknown>
  } catch {
    return null
  }
}

/** Whether such an answer blocks or stops the agent, which its step says without a click (work-rows.ts, blockedBy). */
const blocks = (answer: Record<string, unknown> | null): boolean => answer !== null && (answer.decision === 'block' || answer.continue === false)

/** The answer of a hook that blocks or stops the agent; its output else. */
function lightOutput(stdout: string): string {
  const answer = stdout.length <= LIGHT_TEXT ? null : answerOf(stdout)
  if (answer === null) return light(stdout)
  if (!blocks(answer)) return ''
  const { decision, reason, continue: goesOn, stopReason } = answer
  return JSON.stringify({ decision, continue: goesOn, ...(typeof reason === 'string' ? { reason: light(reason) } : {}), ...(typeof stopReason === 'string' ? { stopReason: light(stopReason) } : {}) })
}

/** A kept event with its short fields alone. */
export function lightEvent(event: StepEvent): StepEvent {
  switch (event.type) {
    case 'tool_use': {
      const { input } = event
      if (typeof input !== 'object' || input === null) return { ...event, input: typeof input === 'string' ? light(input) : input }
      const short = Object.entries(input).flatMap(([key, value]): [string, unknown][] => (typeof value === 'string' ? [[key, light(value)]] : typeof value === 'object' && value !== null ? [] : [[key, value]]))
      return { ...event, input: Object.fromEntries(short) }
    }
    case 'tool_result':
      return { ...event, content: light(event.content) }
    case 'hook':
      return { ...event, stdout: lightOutput(event.stdout), stderr: light(event.stderr) }
    case 'subagent':
      return { ...event, description: event.description === null ? null : light(event.description), summary: event.summary === null ? null : light(event.summary) }
    default:
      return { ...event, text: light(event.text) }
  }
}

/** An event with the name, the state and the time of its step alone. Field by field: one added later stays out until it is named here. */
function bareEvent(event: StepEvent): StepEvent {
  const at = event.at === undefined ? {} : { at: event.at }
  switch (event.type) {
    case 'tool_use':
      return { type: event.type, id: event.id, name: event.name, input: {}, parentToolUseId: event.parentToolUseId, ...at }
    case 'tool_result':
      return { type: event.type, toolUseId: event.toolUseId, content: '', isError: event.isError, parentToolUseId: event.parentToolUseId, ...at }
    case 'hook':
      return { type: event.type, hookEvent: event.hookEvent, hookName: event.hookName, exitCode: event.exitCode, outcome: blocks(answerOf(event.stdout)) ? 'blocked' : event.outcome, stdout: '', stderr: '', ...at }
    case 'thinking':
      // A sign in place of its text: thinking without one is no step (src/shared/chat/fold.ts, worfy-polish ticket 579).
      return { type: event.type, text: event.text.trim() === '' ? '' : '…', messageId: event.messageId, parentToolUseId: event.parentToolUseId, ...at }
    case 'notice':
      return { type: event.type, kind: event.kind, text: '', ...at }
    case 'subagent':
      return { type: event.type, phase: event.phase, taskId: event.taskId, toolUseId: event.toolUseId, description: null, subagentType: null, status: event.status, summary: null, ...(event.taskType === undefined ? {} : { taskType: event.taskType }), ...at }
  }
}

/** A strip, or a step, as the other Machine of a pair gets it: what was run there and what came of it stays here. */
export const bareStrip = ({ messageId, first, events }: ChatStrip): ChatStrip => ({ messageId, first, bare: true, events: events.filter(isStepEvent).map(bareEvent) })

/** Where the events of each answer are kept, oldest first. */
export interface StepsStore {
  /** Throws when it cannot write. */
  append(id: string, events: readonly StepEvent[]): void
  /** None for an answer it has nothing of. */
  read(id: string): Promise<StepEvent[]>
  /** The ids it has something of. */
  ids(): string[]
  remove(id: string): void
}

/** The folder under worfy's data root. */
export const chatStepsPath = (root: string): string => join(root, 'assistant', 'chat-steps')

const FILE = /^([\w-]+)\.jsonl$/u

/** The store over the folder `dir`; a line that cannot be read, the last of a worfy that broke off, is left out. */
export function chatStepsFolder(dir: string): StepsStore {
  const fileOf = (id: string): string => {
    const name = `${id}.jsonl`
    if (!FILE.test(name)) throw new Error('not the id of an answer')
    return join(dir, name)
  }
  return {
    append: (id, events) => {
      const file = fileOf(id)
      mkdirSync(dir, { recursive: true })
      appendFileSync(file, events.map((event) => `${JSON.stringify(event)}\n`).join(''), { mode: 0o600 })
    },
    read: async (id) => {
      const file = fileOf(id)
      if (!existsSync(file)) return []
      return (await readFile(file, 'utf8')).split('\n').flatMap((line) => {
        try {
          const event = agentEvent.safeParse(JSON.parse(line)).data
          return event !== undefined && isStepEvent(event) ? [event] : []
        } catch {
          return []
        }
      })
    },
    ids: () => (existsSync(dir) ? readdirSync(dir).flatMap((name) => FILE.exec(name)?.[1] ?? []) : []),
    remove: (id) => removeFile(fileOf(id)),
  }
}

/** A store in memory, for tests. */
export function memoryChatSteps(files: Map<string, StepEvent[]> = new Map()): StepsStore {
  return {
    append: (id, events) => void files.set(id, [...(files.get(id) ?? []), ...events]),
    read: (id) => Promise.resolve([...(files.get(id) ?? [])]),
    ids: () => [...files.keys()],
    remove: (id) => void files.delete(id),
  }
}

/** The events of the step that began with event `index`: that event, and what came of it. */
function stepOf(events: readonly StepEvent[], index: number): StepEvent[] {
  const first = events[index]
  if (first?.type !== 'tool_use') return first === undefined ? [] : [first]
  return [first, ...events.slice(index + 1).filter((event) => (event.type === 'tool_result' || event.type === 'subagent') && event.toolUseId === first.id)]
}

const stripOf = (messageId: string, events: readonly StepEvent[]): ChatStrip => {
  // shortcut: the first steps of a longer answer have no icon, redo when an answer of 300 calls is an ordinary one.
  const first = Math.max(0, events.length - STRIP_EVENTS_MAX)
  return { messageId, first, events: events.slice(first).map(lightEvent) }
}

/** The steps of the answers of the chat: those of the one under way, and those kept. */
export class AnswerSteps {
  private under: { id: string; events: StepEvent[]; strip: ChatStrip | null } | null = null

  constructor(
    private readonly store: StepsStore,
    private readonly log: (message: string, error: unknown) => void,
  ) {}

  /** The steps of answer `id` go on with `events`. */
  add(id: string, events: readonly StepEvent[]): void {
    if (this.under?.id !== id) this.under = { id, events: [], strip: null }
    const now = events.map(keptEvent)
    this.under.events.push(...now)
    this.under.strip = null
    try {
      this.store.append(id, now)
    } catch (error) {
      // They show until worfy ends.
      this.log('[assistant] the steps of an answer in the chat were not kept', error)
    }
  }

  /** The strip of answer `id` while it is the one under way; null before its first step. */
  now(id: string): ChatStrip | null {
    if (this.under?.id !== id) return null
    this.under.strip ??= stripOf(id, this.under.events)
    return this.under.strip
  }

  private async eventsOf(id: string): Promise<readonly StepEvent[]> {
    if (this.under?.id === id) return this.under.events
    try {
      return await this.store.read(id)
    } catch (error) {
      this.log('[assistant] the steps of an answer in the chat cannot be read', error)
      return []
    }
  }

  /** The strips of these answers; without those that have no steps. */
  async strips(ids: readonly string[]): Promise<ChatStrip[]> {
    const strips: ChatStrip[] = []
    // One after another: the files of a long conversation are not in memory at once.
    for (const id of new Set(ids)) {
      const events = await this.eventsOf(id)
      if (events.length > 0) strips.push(stripOf(id, events))
    }
    return strips
  }

  /**
   * Whether a question of `round` came to these answers from elsewhere, by a tool or an agent: the round is somebody's, as in the chat of a Session
   * (src/renderer/polls/read-polls.ts). It is told here, for the other Machine of a pair gets no text of a step.
   */
  async read(ids: readonly string[], round: Round): Promise<boolean> {
    // shortcut: past TEXT_LIMIT a result is not kept, so a round there is not known; redo when the chat reads files that long.
    for (const id of ids) {
      for (const text of (await this.eventsOf(id)).flatMap(readIn)) {
        const seen = lookedThrough(text)
        if (seen !== null && standsIn(round, seen)) return true
      }
    }
    return false
  }

  /** The step of answer `id` that began with event `index`, whole; null when it is not kept. */
  async step(id: string, index: number): Promise<ChatStrip | null> {
    const events = stepOf(await this.eventsOf(id), index)
    return events.length === 0 ? null : { messageId: id, first: index, events }
  }

  /** Drops the steps of every answer that is not among `ids`. */
  keepOnly(ids: ReadonlySet<string>): void {
    try {
      for (const id of this.store.ids()) if (!ids.has(id)) this.store.remove(id)
    } catch (error) {
      this.log('[assistant] the steps of answers that left the chat were not removed', error)
    }
  }
}
