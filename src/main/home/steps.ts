// What each chat did last and when (worfy-mobile ticket 17), for `now` of `home.watch`: from the events of the live Sessions
// while a phone is subscribed, and for a chat that has said nothing since then, from the end of its transcript, read once.
// Kept in memory alone, and only the last step of each chat.
import type { AgentEvent } from '../../shared/agent/events'
import { mainThreadEvents, parseTranscriptLines } from '../../shared/transcript/parse'
import { lastLinesOf } from '../claude-home/tail'
import type { ChatStep } from './project'

/** What is known of a chat's last move. */
export interface LastMove {
  at: number | null
  step: ChatStep | null
}

/**
 * The longest answer, or input of a call as JSON, that is kept. It is kept whole: a part of it may lack what says that a
 * value is a secret (the head of a table, a key), and each answer to a phone masks it again. Of a longer one nothing is.
 */
const KEPT_CHARS = 100_000

/** The step `event` is of the chat's own thread; null for any other event. */
export function stepOf(event: AgentEvent): ChatStep | null {
  if (event.type === 'tool_use' && event.parentToolUseId === null) return { tool: event.name, input: (JSON.stringify(event.input) ?? '').length <= KEPT_CHARS ? event.input : undefined }
  if (event.type === 'text' && event.parentToolUseId === null && !event.synthetic && event.text.trim() !== '') return { text: event.text.length <= KEPT_CHARS ? event.text : '' }
  return null
}

/** Whether `event` moves a chat without being a step of it: a message to it, the end of its turn. */
const moves = (event: AgentEvent): boolean => event.type === 'prompt' || event.type === 'result'

/** How much of a transcript's end is searched for the last step. */
const SEARCHED_BYTES = 1024 * 1024

/** The last move the transcript at `path` tells of; nothing known when it has none near its end. Rejects when it could not be read. */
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
  if (tail === null) throw new Error('the transcript was rewritten each time it was read')
  return find(tail.lines)
}

/** The last moves of the chats, by the id of their live Session. */
export class LastMoves {
  private readonly moves = new Map<string, LastMove>()

  /** `transcript`: where the history of a live Session is; null when it has none that is a file. */
  constructor(
    private readonly transcript: (sessionId: string) => Promise<string | null>,
    private readonly now: () => number,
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

  /** The last move of a chat as heard or read so far; undefined when neither was yet. */
  known(sessionId: string): LastMove | undefined {
    return this.moves.get(sessionId)
  }

  /** Reads the last move of a chat nothing was heard of from its transcript. Rejects when that could not be read: `known` says nothing still. */
  async read(sessionId: string): Promise<void> {
    const path = await this.transcript(sessionId)
    const read = path === null ? { at: null, step: null } : await lastMoveIn(path)
    // What was heard meanwhile is newer.
    if (!this.moves.has(sessionId)) this.moves.set(sessionId, read)
  }

  clear(): void {
    this.moves.clear()
  }
}
