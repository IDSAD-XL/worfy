// What each chat did last and when (worfy-mobile ticket 17), for `now` of `home.watch`: from the events of the live Sessions
// while a phone is subscribed, and for a chat that has said nothing since then, from the end of its transcript, read once.
// Kept in memory alone, and only the last step of each chat.
import { mainArgument } from '../../shared/agent-turn/model'
import type { AgentEvent } from '../../shared/agent/events'
import { mainThreadEvents, parseTranscriptLines } from '../../shared/transcript/parse'
import { lastLinesOf } from '../claude-home/tail'
import type { ChatStep } from './project'

/** What is known of a chat's last move. */
export interface LastMove {
  at: number | null
  step: ChatStep | null
}

/** The most of an answer or of an argument that is kept: its last line is shown, or its first words. */
const KEPT_CHARS = 20_000

/** The words of `text` alone: a part of a string keeps the whole string in memory. */
const alone = (text: string): string => Buffer.from(text, 'utf8').toString('utf8')

/** The end of a long answer, from the start of a line on: no value is cut in two but one that spans lines. */
function endOf(text: string): string {
  if (text.length <= KEPT_CHARS) return text
  const end = text.slice(-KEPT_CHARS)
  const line = end.indexOf('\n')
  return alone(line === -1 ? end.replace(/^\S*/, '') : end.slice(line + 1))
}

/** The step `event` is of the chat's own thread; null for any other event. */
export function stepOf(event: AgentEvent): ChatStep | null {
  if (event.type === 'tool_use' && event.parentToolUseId === null) {
    const argument = mainArgument(event.input)
    return { tool: event.name, argument: argument.length <= KEPT_CHARS ? argument : alone(argument.slice(0, KEPT_CHARS).replace(/\S*$/, '')) }
  }
  if (event.type === 'text' && event.parentToolUseId === null && !event.synthetic && event.text.trim() !== '') return { text: endOf(event.text) }
  return null
}

/** Whether `event` moves a chat without being a step of it: a message to it, the end of its turn. */
const moves = (event: AgentEvent): boolean => event.type === 'prompt' || event.type === 'result'

/** How much of a transcript's end is searched for the last step. */
const SEARCHED_BYTES = 1024 * 1024

/** The last move the transcript at `path` tells of; nothing known when it has none near its end. */
export async function lastMoveIn(path: string): Promise<LastMove> {
  const eventsOf = (line: string): AgentEvent[] => mainThreadEvents(parseTranscriptLines([line]))
  // Line by line from the end, and no further than the step: a line may be a whole file an agent read.
  const find = (lines: readonly string[]): LastMove => {
    let at: number | null = null
    for (let n = lines.length - 1; n >= 0; n -= 1) {
      const line = lines[n]!
      if (!line.includes('"type":"assistant"') || line.includes('"isSidechain":true')) continue
      const events = eventsOf(line)
      at ??= events.at(-1)?.at ?? null
      const step = events.map(stepOf).findLast((each) => each !== null)
      if (step !== undefined) return { at, step }
    }
    return { at, step: null }
  }
  const tail = await lastLinesOf(path, (window) => window.some((line) => line.includes('"type":"assistant"') && !line.includes('"isSidechain":true')), SEARCHED_BYTES, 'stop')
  return tail === null ? { at: null, step: null } : find(tail.lines)
}

/** The last moves of the chats, by the id of their live Session. */
export class LastMoves {
  private readonly moves = new Map<string, LastMove>()

  /** `transcript`: where the history of a live Session is; null when it has none that is a file. */
  constructor(
    private readonly transcript: (sessionId: string) => Promise<string | null>,
    private readonly now: () => number,
    private readonly log: (message: string, error: unknown) => void,
  ) {}

  /** Takes an event of a live Session; whether it moved the chat. */
  heard(sessionId: string, event: AgentEvent): boolean {
    if (event.type === 'renamed') {
      const kept = this.moves.get(event.from)
      if (kept !== undefined) this.moves.set(sessionId, kept)
      this.moves.delete(event.from)
      return false
    }
    if (event.type === 'state' && event.state === 'closed') this.moves.delete(sessionId)
    const step = stepOf(event)
    if (step === null && !moves(event)) return false
    this.moves.set(sessionId, { at: event.at ?? this.now(), step: step ?? this.moves.get(sessionId)?.step ?? null })
    return true
  }

  /** The last move of a chat; its transcript is read the first time nothing was heard of it. */
  async of(sessionId: string): Promise<LastMove> {
    const known = this.moves.get(sessionId)
    if (known !== undefined) return known
    let read: LastMove = { at: null, step: null }
    try {
      const path = await this.transcript(sessionId)
      if (path !== null) read = await lastMoveIn(path)
    } catch (error) {
      this.log(`[home] the last step of ${sessionId} could not be read`, error)
    }
    // What was heard meanwhile is newer.
    const heard = this.moves.get(sessionId)
    if (heard !== undefined) return heard
    this.moves.set(sessionId, read)
    return read
  }

  clear(): void {
    this.moves.clear()
  }
}
