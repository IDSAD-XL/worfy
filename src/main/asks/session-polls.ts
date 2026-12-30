// The round of questions a Session waits with (worfy-live-blocks ticket 06): what Needs you says of a Session that asked
// in its text. The chat draws such a round as a poll, and the reader that decides it there (src/shared/polls/read-polls.ts)
// decides it here, over the same history: what the Session read before it, and whether it called the skill that asks so.
//
// The round stands while the chat shows an open poll: from the end of the turn that asked it until the person says
// something or a newer round takes its place. What else the agent writes or does meanwhile changes nothing: an Orchestrator
// has agents at work for hours, and each of their reports brings one more message under its questions.
//
// Main keeps no history of a Session, so the history is read from Claude Code's transcript, once for each message that looks
// like a round; what is kept of it is the numbers and titles of the questions and a time, never the text (PollFold). A
// Session with no transcript yet has what worfy heard of it: whether the skill was called.
import type { AgentEvent } from '../../shared/agent/events'
import { quoteAnchor } from '../../shared/agent/quoted-message'
import { isAnswer, parseAnswer } from '../../shared/polls/answer'
import { callsSkill, isOwnText, pollReader, saidIn, tellsOfPolls } from '../../shared/polls/read-polls'
import { parseRound } from '../../shared/polls/round'
import { mainThreadEvents, parseTranscriptLines } from '../../shared/transcript/parse'
import { lastLinesOf, readNewLines, type TailCursor } from '../claude-home/tail'

type TextEvent = Extract<AgentEvent, { type: 'text' }>

/** A round a Session asked. */
export interface AskedRound {
  /** Its questions by number and title, a new list for each round: what was found out about one says nothing of the next. */
  questions: readonly { n: number; title: string }[]
  messageId: string
  /** The end of the turn it was asked in; null while that goes on. */
  turnEndedAt: number | null
}

/** What is kept of a Session's events. */
export interface PollFold {
  /** The rounds asked since the person last said something, oldest first: of those the chat shows, the last is open. */
  asked: readonly AskedRound[]
  /** Whether the skill was called, as far as worfy heard. */
  called: boolean
}

const NOTHING: PollFold = { asked: [], called: false }

/** The words of `text` alone: a part of a string keeps the whole string in memory. */
const alone = (text: string): string => Buffer.from(text, 'utf8').toString('utf8')

/** The round `event` asks, by its text alone; null when it reads as none. */
function roundIn(event: TextEvent): AskedRound | null {
  if (!event.text.includes('❓')) return null
  const read = parseRound(event.text)
  return read.kind === 'round' ? { questions: read.questions.map(({ n, title }) => ({ n, title: alone(title) })), messageId: event.messageId, turnEndedAt: null } : null
}

/** What the person says in a `prompt`, read as the chat reads the row it makes of it. */
const saidInPrompt = ({ text, own, waited }: Pick<Extract<AgentEvent, { type: 'prompt' }>, 'text' | 'own' | 'waited'>): string | null =>
  saidIn({ type: 'notice', kind: 'user', text, ...(own === true ? { own: true as const } : {}), ...(waited === true ? { waited: true as const } : {}) })

/** The rounds still asked after the person `said` something: an answer is to the newest round it reads for, other words to the last. */
function leftAfter(asked: readonly AskedRound[], said: string): readonly AskedRound[] {
  const at = isAnswer(said) ? asked.findLastIndex(({ questions }) => parseAnswer(said, questions) !== null) : -1
  return at === -1 ? [] : asked.slice(at + 1)
}

/** Whether `event` ends a turn: a process that went away tells no `result`. */
const endsTurn = (event: AgentEvent): boolean => event.type === 'result' || (event.type === 'state' && (event.state === 'idle' || event.state === 'error'))

/** The fold after one more event of the Session. The same fold when the event says nothing of its rounds. */
export function pollAfter(fold: PollFold, event: AgentEvent, now: number): PollFold {
  if (!fold.called && callsSkill(event)) return { ...fold, called: true }
  if (isOwnText(event)) {
    const round = roundIn(event)
    return round === null ? fold : { ...fold, asked: [...fold.asked, round] }
  }
  if (fold.asked.length === 0) return fold
  if (event.type === 'prompt') {
    const said = saidInPrompt(event)
    return said === null ? fold : { ...fold, asked: leftAfter(fold.asked, said) }
  }
  if (!endsTurn(event)) return fold
  return { ...fold, asked: fold.asked.map((round) => (round.turnEndedAt === null ? { ...round, turnEndedAt: event.at ?? now } : round)) }
}

// ── the transcript ───────────────────────────────────────────────────────────

/** Whether a line of a transcript is a message to the agent, the person's or not: no result of a tool. */
const isMessage = (line: string): boolean => (line.includes('"type":"user"') && !line.includes('"tool_use_id"')) || line.includes('"queued_command"')

/** What any other line that tells the reader anything holds: the mark or a number of a question, or the name of the skill. */
const TELLING = /❓|\\u2753|q\d|grilling/i

/** The events of `lines` that tell the reader anything. */
const pollEventsIn = (lines: readonly string[]): AgentEvent[] => mainThreadEvents(parseTranscriptLines(lines.filter((line) => TELLING.test(line) || isMessage(line)))).filter(tellsOfPolls)

/** A message worfy sent a Session by itself, and when. */
interface OwnMessage {
  text: string
  at: number
}

/** How much earlier than worfy told of it the transcript may have a message. */
const EARLIER_MS = 10_000

/** `event` marked as worfy's own word when it is one of `own`: the chat has it so from the live event, and a transcript does not tell. */
const withOwn =
  (own: readonly OwnMessage[]) =>
  (event: AgentEvent): AgentEvent =>
    event.type === 'notice' && own.some(({ text, at }) => event.text.trim() === text.trim() && (event.at ?? at) >= at - EARLIER_MS) ? { ...event, own: true } : event

/** The events of the transcript `path` that tell the reader anything, oldest first; a missing file has none. */
async function pollEvents(path: string, own: readonly OwnMessage[] = []): Promise<AgentEvent[]> {
  const events: AgentEvent[] = []
  let cursor: TailCursor | undefined
  for (;;) {
    const chunk = await readNewLines(path, cursor)
    // Rewritten while it is read: from its start again.
    if (chunk.reset) events.length = 0
    events.push(...pollEventsIn(chunk.lines).map(withOwn(own)))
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

/**
 * How much of a transcript's end is searched for an open round before the whole file is read for it. The search goes back in
 * windows and ends at the first that holds a round or words of the person, so only a Session left alone for long has it all
 * read (the last window may double it).
 */
const SEARCHED_BYTES = 4 * 1024 * 1024

/** Whether `event` settles that a round is open or that none is: it asks one, or says words that are no answer of the buttons. */
function settles(event: AgentEvent): boolean {
  const said = saidIn(event)
  return said === null ? isOwnText(event) && roundIn(event) !== null : !isAnswer(said)
}

/** The turn a round was asked in, as the lines after it tell. */
interface Turn {
  /** A later message to the agent began another one. */
  over: boolean
  /** The last line of the agent in it. */
  last: string
}

/** The turns of the messages in `lines` that hold the mark of a question, by the id of the message. */
function turnsOf(lines: readonly string[]): Map<string, Turn> {
  const turns = new Map<string, Turn>()
  let turn: Turn = { over: false, last: '' }
  for (const line of lines) {
    if (isMessage(line) && !line.includes('"queued_command"') && !line.includes('"isMeta":true')) {
      turn.over = true
      turn = { over: false, last: '' }
    } else if (line.includes('"type":"assistant"') && !line.includes('"isSidechain":true')) {
      turn.last = line
      if (line.includes('❓')) for (const event of pollEventsIn([line])) if (isOwnText(event)) turns.set(event.messageId, turn)
    }
  }
  return turns
}

/** When the line of a transcript was written. */
const writtenAt = (line: string): number | null => mainThreadEvents(parseTranscriptLines([line])).at(-1)?.at ?? null

/**
 * The rounds the Session of the transcript `path` waits with, as PollFold has them; none when its chat shows no open poll.
 * `own`: what worfy itself sent it, as far as heard.
 */
export async function openRounds(path: string, now: number, turnGoesOn: boolean, own: readonly OwnMessage[] = []): Promise<AskedRound[]> {
  const read = (lines: readonly string[]): AgentEvent[] => pollEventsIn(lines).map(withOwn(own))
  const tail = await lastLinesOf(path, (window) => read(window).some(settles), SEARCHED_BYTES, 'stop')
  // Without the beginning the reader takes a round for a poll sooner, never later: none here is none at all.
  if (tail === null || ![...pollReader()(read(tail.lines), false).values()].some(({ state }) => state.kind === 'open')) return []
  const turns = turnsOf(tail.lines)
  const events = await pollEvents(path, own)
  const polls = [...pollReader()(events, true)]
  const texts = new Map(events.filter(isOwnText).map((event) => [quoteAnchor(event.messageId, event.text), event]))
  // What came before the person last said something is settled; the open poll, when there is one, is the last.
  return polls.slice(polls.findLastIndex(([, { state }]) => state.kind === 'answered' || state.kind === 'chat') + 1).flatMap(([anchor]) => {
    const event = texts.get(anchor)
    const round = event === undefined ? null : roundIn(event)
    if (event === undefined || round === null) return []
    const turn = turns.get(event.messageId)
    if (turn?.over === false && turnGoesOn) return [round]
    return [{ ...round, turnEndedAt: (turn === undefined ? null : writtenAt(turn.last)) ?? event.at ?? now }]
  })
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

/** A Session whose transcript is being looked at: its id now, and what was heard of it since. */
interface Looking {
  sessionId: string
  events: AgentEvent[]
}

/** The rounds the Sessions wait with, by what their events told. */
export class SessionPolls {
  private readonly folds = new Map<string, PollFold>()
  /** The questions of the rounds the chat shows as polls. */
  private readonly shown = new WeakSet<AskedRound['questions']>()
  /** The Sessions whose transcript need not be looked at for a round of before worfy heard them. */
  private readonly looked = new Set<string>()
  private readonly looking = new Map<string, Looking>()
  /** What worfy itself sent a Session whose transcript is still to be looked at. */
  private readonly own = new Map<string, OwnMessage[]>()

  constructor(private readonly parts: SessionPollParts) {}

  /** The round the chat of the Session shows open, once the person's messages in its queue, `queued`, are said; null: none. */
  of(sessionId: string, queued: readonly string[]): AskedRound | null {
    const said = queued.flatMap((text) => saidInPrompt({ text }) ?? [])
    const asked = said.reduce(leftAfter, this.folds.get(sessionId)?.asked ?? [])
    return asked.findLast(({ questions }) => this.shown.has(questions)) ?? null
  }

  /** Takes an event of a Session; answers whether what `of` says may have changed. */
  hear(sessionId: string, event: AgentEvent): boolean {
    if (event.type === 'renamed') {
      const fold = this.folds.get(event.from)
      const looking = this.looking.get(event.from)
      const looked = this.looked.has(event.from)
      const own = this.own.get(event.from)
      this.forget(event.from)
      // After a `/clear` the agent knows nothing of its questions.
      if (event.newConversation === true) {
        this.looked.add(sessionId)
        return fold !== undefined
      }
      if (fold !== undefined) this.folds.set(sessionId, fold)
      if (looking !== undefined) this.looking.set(sessionId, Object.assign(looking, { sessionId }))
      if (looked) this.looked.add(sessionId)
      if (own !== undefined) this.own.set(sessionId, own)
      return fold !== undefined
    }
    if (event.type === 'state' && event.state === 'closed') {
      this.forget(sessionId)
      return true
    }
    if (event.type === 'prompt' && saidInPrompt(event) !== null) this.looked.add(sessionId)
    else if (event.type === 'prompt' && event.own === true && (this.looking.has(sessionId) || !this.looked.has(sessionId)) && this.parts.history(sessionId) !== null) {
      const own = this.own.get(sessionId) ?? []
      own.push({ text: event.text, at: event.at ?? this.parts.now() })
      this.own.set(sessionId, own)
    }
    if (event.type === 'prompt' || endsTurn(event)) this.looking.get(sessionId)?.events.push(event)
    const before = this.folds.get(sessionId) ?? NOTHING
    const after = pollAfter(before, event, this.parts.now())
    if (after !== before) this.folds.set(sessionId, after)
    if (isOwnText(event) && after.asked.length > before.asked.length) this.find(sessionId, after.asked.at(-1)!.questions, event, after.called)
    return (before.asked.length > 0 || after.asked.length > 0) && (after !== before || event.type === 'queue')
  }

  /** A Session in the list: one resumed, or in work before anybody asked for Asks, may have asked before it was heard. */
  see(sessionId: string, turnGoesOn: boolean): void {
    if (this.looked.has(sessionId)) return
    this.looked.add(sessionId)
    const history = this.parts.history(sessionId)
    if (history === null) return
    const looking: Looking = { sessionId, events: [] }
    this.looking.set(sessionId, looking)
    // One list, kept: what worfy sends while the file is read counts too.
    const own = this.own.get(sessionId) ?? []
    this.own.set(sessionId, own)
    void history
      .transcript()
      .then((path) => (path === null ? [] : openRounds(path, this.parts.now(), turnGoesOn, own)))
      .then((found) => {
        const id = looking.sessionId
        if (this.looking.get(id) !== looking) return
        this.looking.delete(id)
        this.own.delete(id)
        const { asked } = looking.events.reduce<PollFold>((fold, event) => pollAfter(fold, event, this.parts.now()), { asked: found, called: true })
        if (asked.length === 0) return
        for (const { questions } of asked) this.shown.add(questions)
        const heard = this.folds.get(id)?.asked ?? []
        // One the file had already when it was heard is there twice.
        this.folds.set(id, { asked: [...asked.filter(({ messageId }) => heard.every((round) => round.messageId !== messageId)), ...heard], called: true })
        this.parts.changed(id)
      })
      .catch((error: unknown) => this.parts.log(`[asks] the last rounds of ${sessionId} could not be read`, error))
  }

  /** Forgets every Session. */
  clear(): void {
    this.folds.clear()
    this.looked.clear()
    this.looking.clear()
    this.own.clear()
  }

  private forget(sessionId: string): void {
    this.folds.delete(sessionId)
    this.looked.delete(sessionId)
    this.looking.delete(sessionId)
    this.own.delete(sessionId)
  }

  /** Finds out whether the chat shows the round `questions` of `event`, and drops it when not. */
  private find(sessionId: string, questions: AskedRound['questions'], event: TextEvent, called: boolean): void {
    const settled = (shows: boolean): void => {
      // The Session may have another id by now, or the person an answer given.
      const [id, fold] = [...this.folds].find(([, { asked }]) => asked.some((round) => round.questions === questions)) ?? []
      if (id === undefined || fold === undefined) return
      if (shows) this.shown.add(questions)
      else this.folds.set(id, { ...fold, asked: fold.asked.filter((round) => round.questions !== questions) })
      if (shows) this.parts.changed(id)
    }
    const history = this.parts.history(sessionId)
    if (history === null) return settled(false)
    void history
      .transcript()
      .then((path) => showsPoll(path, event, called))
      .then(settled)
      .catch((error: unknown) => this.parts.log(`[asks] the history of ${sessionId} could not be read`, error))
  }
}
