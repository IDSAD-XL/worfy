// The round of questions a Session waits with (worfy-live-blocks ticket 06): what Needs you says of a Session that asked
// in its text. The chat draws such a round as a poll, and the reader that decides it there (src/shared/polls/read-polls.ts)
// decides it here, over the same history: what the Session read before it, and whether it called the skill that asks so.
//
// Main keeps no history of a Session, so the history is read from Claude Code's transcript, once for each message that looks
// like a round; what is kept of it is the titles of the questions and a time, never the text (PollFold). A Session with no
// transcript yet has what worfy heard of it: whether the skill was called.
//
// One thing is not asked of the reader: the chat keeps a poll open under a later message of the agent, and no Ask is given
// for it. The agent went on; it does not wait.
import type { AgentEvent } from '../../shared/agent/events'
import { quoteAnchor } from '../../shared/agent/quoted-message'
import { callsSkill, isOwnText, pollReader, saidIn, tellsOfPolls } from '../../shared/polls/read-polls'
import { parseRound } from '../../shared/polls/round'
import { INTERRUPT_NOTICE, mainThreadEvents, parseTranscriptLines } from '../../shared/transcript/parse'
import { readLinesBefore, readNewLines, type TailCursor } from '../claude-home/tail'

type TextEvent = Extract<AgentEvent, { type: 'text' }>

/** The round a Session asked last. */
export interface AskedRound {
  /** The titles of its questions, a new list for each round: what was found out about one says nothing of the next. */
  titles: readonly string[]
  messageId: string
  /** The end of the turn it was asked in; null while that goes on. */
  turnEndedAt: number | null
}

/** What is kept of a Session's events. */
export interface PollFold {
  /** The round of its last message; null: that asks none, or the person said something since. */
  round: AskedRound | null
  /** Whether the skill was called, as far as worfy heard. */
  called: boolean
}

const NOTHING: PollFold = { round: null, called: false }

/** The words of `text` alone: a part of a string keeps the whole string in memory. */
const alone = (text: string): string => Buffer.from(text, 'utf8').toString('utf8')

/** The round `event` asks, by its text alone; null when it reads as none. */
function roundIn(event: TextEvent): AskedRound | null {
  if (!event.text.includes('❓')) return null
  const read = parseRound(event.text)
  return read.kind === 'round' ? { titles: read.questions.map(({ title }) => alone(title)), messageId: event.messageId, turnEndedAt: null } : null
}

/** What the person says in a `prompt`, read as the chat reads the row it makes of it. */
const saidInPrompt = ({ text, own, waited }: Extract<AgentEvent, { type: 'prompt' }>): string | null =>
  saidIn({ type: 'notice', kind: 'user', text, ...(own === true ? { own: true as const } : {}), ...(waited === true ? { waited: true as const } : {}) })

/** The fold after one more event of the Session. The same fold when the event says nothing of its round. */
export function pollAfter(fold: PollFold, event: AgentEvent, now: number): PollFold {
  if (!fold.called && callsSkill(event)) return { ...fold, called: true }
  if (isOwnText(event)) {
    const round = roundIn(event)
    // Claude Code tells a message block by block: what comes after the round in the same message is its end.
    if (round !== null || (fold.round !== null && fold.round.messageId !== event.messageId && event.text.trim() !== '')) return { ...fold, round }
    return fold
  }
  if (fold.round === null) return fold
  if (event.type === 'prompt') return saidInPrompt(event) === null ? fold : { ...fold, round: null }
  if (event.type === 'result' && fold.round.turnEndedAt === null) {
    return { ...fold, round: event.isError || event.interrupted === true ? null : { ...fold.round, turnEndedAt: event.at ?? now } }
  }
  return fold
}

/** What a line of a transcript that tells the reader anything holds: the mark or a number of a question, or the name of the skill. */
const TELLING = /❓|\\u2753|q\d|grilling/i

/** The events of the transcript `path` that tell the reader anything, oldest first; a missing file has none. */
async function pollEvents(path: string): Promise<AgentEvent[]> {
  const events: AgentEvent[] = []
  let cursor: TailCursor | undefined
  for (;;) {
    const chunk = await readNewLines(path, cursor)
    // Rewritten while it is read: from its start again.
    if (chunk.reset) events.length = 0
    events.push(...mainThreadEvents(parseTranscriptLines(chunk.lines.filter((line) => TELLING.test(line)))).filter(tellsOfPolls))
    if (!chunk.more) return events
    cursor = chunk.cursor
  }
}

const SKILL_CALLED: AgentEvent = { type: 'tool_use', id: 'called', name: 'Skill', input: { skill: 'grilling' }, parentToolUseId: null }

/** Whether the chat of the Session shows the round of `event`, its last message, as a poll to answer. */
export async function showsPoll(path: string | null, event: TextEvent, called: boolean): Promise<boolean> {
  const before = path === null ? [] : await pollEvents(path)
  // The file may have the message already: the reader takes the later one of the two.
  return pollReader()([...(called ? [SKILL_CALLED] : []), ...before, event], true).get(quoteAnchor(event.messageId, event.text))?.state.kind === 'open'
}

/** How much of a transcript's end is looked at for its last message. */
const LAST_BYTES = 256 * 1024

/** The round the Session of the transcript `path` waits with; null when it waits with none. */
export async function lastRound(path: string): Promise<AskedRound | null> {
  const events = mainThreadEvents(parseTranscriptLines((await readLinesBefore(path, { windowBytes: LAST_BYTES })).lines))
  const at = events.findLastIndex((event) => isOwnText(event) && event.text.trim() !== '')
  const event = events[at]
  if (event === undefined || !isOwnText(event)) return null
  const round = roundIn(event)
  if (round === null || events.slice(at + 1).some((later) => saidIn(later) !== null || (later.type === 'notice' && INTERRUPT_NOTICE.test(later.text)))) return null
  return (await showsPoll(path, event, false)) ? { ...round, turnEndedAt: event.at ?? null } : null
}

/** Where the history of a Session is. */
export interface PollHistory {
  /** The path of its transcript; null: there is none yet. */
  transcript(): Promise<string | null>
}

export interface SessionPollParts {
  /** The history of a Session whose chat shows polls; null for any other: another Vendor's, a Product Session. */
  history(sessionId: string): PollHistory | null
  /** The round of `sessionId` was found out later than its event came. */
  changed(sessionId: string): void
  now(): number
  log(message: string, error: unknown): void
}

/** The rounds the Sessions wait with, by what their events told. */
export class SessionPolls {
  private readonly folds = new Map<string, PollFold>()
  /** The rounds the chat shows as polls. */
  private readonly shown = new WeakSet<readonly string[]>()
  /** The Sessions whose transcript was looked at for a round of before worfy heard them. */
  private readonly looked = new Set<string>()
  /** Those whose transcript is being looked at, and that said nothing since. */
  private readonly looking = new Set<string>()

  constructor(private readonly parts: SessionPollParts) {}

  /** The round the Session waits with once its turn is over; null: none the chat shows as a poll. */
  of(sessionId: string): AskedRound | null {
    const round = this.folds.get(sessionId)?.round ?? null
    return round !== null && this.shown.has(round.titles) ? round : null
  }

  /** Takes an event of a Session; answers whether what `of` says may have changed, or whether the Session waits with it. */
  hear(sessionId: string, event: AgentEvent): boolean {
    if (event.type === 'renamed') {
      const fold = this.folds.get(event.from)
      this.forget(event.from)
      // After a `/clear` the agent knows nothing of its questions.
      if (fold !== undefined && event.newConversation !== true) this.folds.set(sessionId, fold)
      this.looked.add(sessionId)
      return fold !== undefined
    }
    if (event.type === 'state' && event.state === 'closed') {
      this.forget(sessionId)
      return true
    }
    if (event.type === 'prompt' || isOwnText(event)) this.looking.delete(sessionId)
    const before = this.folds.get(sessionId) ?? NOTHING
    const after = pollAfter(before, event, this.parts.now())
    if (after !== before) {
      this.folds.set(sessionId, after)
      this.looked.add(sessionId)
      if (after.round !== null && after.round.titles !== before.round?.titles && isOwnText(event)) this.find(sessionId, after, event)
    }
    if (before.round === null && after.round === null) return false
    return after !== before || event.type === 'queue' || event.type === 'subagent' || event.type === 'background_tasks_changed'
  }

  /** A Session that waits for a person, seen in the list: one resumed, or in work before anybody asked for Asks, may have asked before it was heard. */
  see(sessionId: string): void {
    if (this.looked.has(sessionId)) return
    this.looked.add(sessionId)
    const history = this.parts.history(sessionId)
    if (history === null) return
    this.looking.add(sessionId)
    void history
      .transcript()
      .then((path) => (path === null ? null : lastRound(path)))
      .then((round) => {
        // What was heard meanwhile is newer.
        if (!this.looking.delete(sessionId) || round === null) return
        this.shown.add(round.titles)
        this.folds.set(sessionId, { round, called: true })
        this.parts.changed(sessionId)
      })
      .catch((error: unknown) => this.parts.log(`[asks] the last message of ${sessionId} could not be read`, error))
  }

  /** Forgets every Session. */
  clear(): void {
    this.folds.clear()
    this.looked.clear()
    this.looking.clear()
  }

  private forget(sessionId: string): void {
    this.folds.delete(sessionId)
    this.looked.delete(sessionId)
    this.looking.delete(sessionId)
  }

  private find(sessionId: string, { round, called }: PollFold, event: TextEvent): void {
    const history = this.parts.history(sessionId)
    if (history === null || round === null) return
    void history
      .transcript()
      .then((path) => showsPoll(path, event, called))
      .then((shows) => {
        if (!shows) return
        this.shown.add(round.titles)
        this.parts.changed(sessionId)
      })
      .catch((error: unknown) => this.parts.log(`[asks] the history of ${sessionId} could not be read`, error))
  }
}
