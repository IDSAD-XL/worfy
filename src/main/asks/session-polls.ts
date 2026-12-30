// The round of questions a Session waits with (worfy-live-blocks ticket 06): what Needs you says of a Session that asked
// in its text. The chat draws such a round as a poll, and the reader that decides it there (src/shared/polls/read-polls.ts)
// decides it here, over the same history: what the Session read before it, and whether it called the skill that asks so.
//
// The round stands while the chat shows an open poll: from the end of the turn that asked it until the person says
// something or a newer round takes its place. What else the agent writes or does meanwhile changes nothing: an Orchestrator
// has agents at work for hours, and each of their reports brings one more message under its questions.
//
// Main keeps no history of a Session, so the history is read from Claude Code's transcript, or asked of Codex (ticket 07;
// history-reads.ts), for each message that looks like a round; what is kept of it is the numbers and titles of the questions and a time,
// never the text (PollFold). A Session with no transcript yet has what worfy heard of it: whether the skill was called.
import type { AgentEvent } from '../../shared/agent/events'
import { quoteAnchor } from '../../shared/agent/quoted-message'
import { isAnswer, parseAnswer } from '../../shared/polls/answer'
import { callsSkill, isOwnText, pollReader, saidIn, tellsOfPolls, type ShownPoll } from '../../shared/polls/read-polls'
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
  /** The person said something to it, or to a later one. */
  settled: boolean
}

/** What is kept of a Session's events. */
export interface PollFold {
  /**
   * The last rounds asked, oldest first: of those the chat shows, the last is open unless settled. The settled ones stay for
   * an answer that comes late, from a poll opened again: it is theirs, and leaves a newer round open.
   */
  asked: readonly AskedRound[]
  /** Whether the skill was called, as far as worfy heard. */
  called: boolean
}

const NOTHING: PollFold = { asked: [], called: false }

/** How many rounds of a Session are kept. */
const KEPT_ROUNDS = 20

/** The words of `text` alone: a part of a string keeps the whole string in memory. */
const alone = (text: string): string => Buffer.from(text, 'utf8').toString('utf8')

/** The round of each text read: a text told again has the same one, with what was found out about it. */
const roundsRead = new WeakMap<TextEvent, AskedRound | null>()

/** The round `event` asks, by its text alone; null when it reads as none. */
function roundIn(event: TextEvent): AskedRound | null {
  if (!event.text.includes('❓')) return null
  const known = roundsRead.get(event)
  if (known !== undefined) return known
  const read = parseRound(event.text)
  const round = read.kind === 'round' ? { questions: read.questions.map(({ n, title }) => ({ n, title: alone(title) })), messageId: event.messageId, turnEndedAt: null, settled: false } : null
  roundsRead.set(event, round)
  return round
}

/** What the person says in a `prompt`, read as the chat reads the row it makes of it. */
const saidInPrompt = ({ text, own, waited }: Pick<Extract<AgentEvent, { type: 'prompt' }>, 'text' | 'own' | 'waited'>): string | null =>
  saidIn({ type: 'notice', kind: 'user', text, ...(own === true ? { own: true as const } : {}), ...(waited === true ? { waited: true as const } : {}) })

/** The rounds after the person `said` something: an answer is to the newest round it reads for, other words to the last. */
function settledBy(asked: readonly AskedRound[], said: string): readonly AskedRound[] {
  const at = isAnswer(said) ? asked.findLastIndex(({ questions }) => parseAnswer(said, questions) !== null) : -1
  return asked.map((round, n) => (round.settled || (at !== -1 && n > at) ? round : { ...round, settled: true }))
}

/** Whether a round of `fold` may be open. */
const waits = (fold: PollFold): boolean => fold.asked.some(({ settled }) => !settled)

/** Whether `event` ends a turn: a process that went away tells no `result`. */
const endsTurn = (event: AgentEvent): boolean => event.type === 'result' || (event.type === 'state' && (event.state === 'idle' || event.state === 'error'))

/** The fold after one more event of the Session. The same fold when the event says nothing of its rounds. */
export function pollAfter(fold: PollFold, event: AgentEvent, now: number): PollFold {
  if (!fold.called && callsSkill(event)) return { ...fold, called: true }
  if (isOwnText(event)) {
    const round = roundIn(event)
    return round === null ? fold : { ...fold, asked: [...fold.asked, round].slice(-KEPT_ROUNDS) }
  }
  if (fold.asked.length === 0) return fold
  if (event.type === 'prompt') {
    const said = saidInPrompt(event)
    return said === null ? fold : { ...fold, asked: settledBy(fold.asked, said) }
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

/** The history of a Session: the path of its transcript, or its events, oldest first, from a Vendor that gives no file (Codex). */
type History = string | readonly AgentEvent[]

/** The events of the history `path` that tell the reader anything, oldest first; a missing file has none. */
async function pollEvents(path: History, own: readonly OwnMessage[] = []): Promise<AgentEvent[]> {
  if (typeof path !== 'string') return path.filter(tellsOfPolls).map(withOwn(own))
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
export async function showsPoll(path: History | null, event: TextEvent, called: boolean): Promise<boolean> {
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

/** The turn of a message, and when the agent last wrote in it. */
interface TurnTold {
  over: boolean
  endedAt: number | null
}

/** The turns of the messages of the agent in a history of events, by the id of the message. */
function turnsIn(events: readonly AgentEvent[]): Map<string, TurnTold> {
  const turns = new Map<string, TurnTold>()
  let turn: TurnTold = { over: false, endedAt: null }
  for (const event of events) {
    if (event.type === 'notice' && event.kind === 'user') {
      turn.over = true
      turn = { over: false, endedAt: null }
    } else {
      turn.endedAt = event.at ?? turn.endedAt
      if (isOwnText(event)) turns.set(event.messageId, turn)
    }
  }
  return turns
}

/**
 * The rounds of the history `path`, as PollFold has them; when the end of a file has none open, those of its end alone.
 * `own`: what worfy itself sent the Session, as far as heard.
 */
export async function roundsAsked(path: History, now: number, turnGoesOn: boolean, own: readonly OwnMessage[] = []): Promise<AskedRound[]> {
  if (typeof path !== 'string') {
    const events = await pollEvents(path, own)
    const turns = turnsIn(path)
    return roundsOf(events, [...pollReader()(events, true)], (messageId) => turns.get(messageId), now, turnGoesOn)
  }
  const read = (lines: readonly string[]): AgentEvent[] => pollEventsIn(lines).map(withOwn(own))
  const tail = await lastLinesOf(path, (window) => read(window).some(settles), SEARCHED_BYTES, 'stop')
  if (tail === null) return []
  // Without the beginning the reader takes a round for a poll sooner, never later: none open here is none at all.
  let events = read(tail.lines)
  let polls = [...pollReader()(events, false)]
  if (polls.some(([, { state }]) => state.kind === 'open')) {
    events = await pollEvents(path, own)
    polls = [...pollReader()(events, true)]
  }
  const turns = turnsOf(tail.lines)
  const turnOf = (messageId: string): TurnTold | undefined => {
    const turn = turns.get(messageId)
    return turn && { over: turn.over, endedAt: writtenAt(turn.last) }
  }
  return roundsOf(events, polls, turnOf, now, turnGoesOn)
}

/** The rounds of `polls`, which were read from `events`. */
function roundsOf(events: readonly AgentEvent[], polls: readonly [string, ShownPoll][], turnOf: (messageId: string) => TurnTold | undefined, now: number, turnGoesOn: boolean): AskedRound[] {
  const texts = new Map(events.filter(isOwnText).map((event) => [quoteAnchor(event.messageId, event.text), event]))
  // What came before the person last said something is settled; the open poll, when there is one, is the last.
  const last = polls.findLastIndex(([, { state }]) => state.kind === 'answered' || state.kind === 'chat')
  return polls
    .flatMap(([anchor], n) => {
      const event = texts.get(anchor)
      const round = event === undefined ? null : roundIn(event)
      if (event === undefined || round === null) return []
      const turn = turnOf(event.messageId)
      const turnEndedAt = turn?.over === false && turnGoesOn ? null : (turn?.endedAt ?? event.at ?? now)
      return [{ ...round, turnEndedAt, settled: n <= last }]
    })
    .slice(-KEPT_ROUNDS)
}

/** Where the history of a Session is. */
export interface PollHistory {
  /** Its transcript, or its events; null: there is none yet. */
  transcript(): Promise<History | null>
  /** How long a history that could not be read is left alone, in ms: reading Codex's starts a process. Absent: until the next event. */
  restMs?: number
}

export interface SessionPollParts {
  /** The history of a Session whose chat shows polls; null for any other: a Product Session. */
  history(sessionId: string): PollHistory | null
  /** The round of `sessionId` was found out later than its event came. */
  changed(sessionId: string): void
  now(): number
  log(message: string, error: unknown): void
}

/** A Session whose transcript is being looked at: its id now, its rounds as the look began, and what was heard of it since. */
interface Looking {
  sessionId: string
  asked: readonly AskedRound[]
  events: AgentEvent[]
}

/**
 * A history that could not be read: it is left alone until `until` (PollHistory.restMs). `timer`: the one look worfy takes
 * by itself then. It stays until a look succeeds, so that no history is asked for over and over while nothing happens.
 */
interface Rest {
  sessionId: string
  until: number
  timer: ReturnType<typeof setTimeout>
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
  private readonly rests = new Map<string, Rest>()

  constructor(private readonly parts: SessionPollParts) {}

  /** The round the chat of the Session shows open, once the person's messages in its queue, `queued`, are said; null: none. */
  of(sessionId: string, queued: readonly string[]): AskedRound | null {
    const said = queued.flatMap((text) => saidInPrompt({ text }) ?? [])
    const asked = said.reduce(settledBy, this.folds.get(sessionId)?.asked ?? [])
    return asked.findLast(({ questions, settled }) => !settled && this.shown.has(questions)) ?? null
  }

  /** Takes an event of a Session; answers whether what `of` says may have changed. */
  hear(sessionId: string, event: AgentEvent): boolean {
    if (event.type === 'renamed') {
      const fold = this.folds.get(event.from)
      const looking = this.looking.get(event.from)
      const looked = this.looked.has(event.from)
      const own = this.own.get(event.from)
      const rest = this.rests.get(event.from)
      if (event.newConversation !== true) this.rests.delete(event.from)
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
      if (rest !== undefined) this.rests.set(sessionId, Object.assign(rest, { sessionId }))
      return fold !== undefined
    }
    if (event.type === 'state' && event.state === 'closed') {
      this.forget(sessionId)
      return true
    }
    const said = event.type === 'prompt' ? saidInPrompt(event) : null
    // Words settle every round there is; an answer may be to one before the last, so the transcript is still to tell.
    if (said !== null && isAnswer(said)) this.see(sessionId, false)
    else if (said !== null) this.looked.add(sessionId)
    else if (event.type === 'prompt' && event.own === true && (this.looking.has(sessionId) || !this.looked.has(sessionId)) && this.parts.history(sessionId) !== null) {
      const own = this.own.get(sessionId) ?? []
      own.push({ text: event.text, at: event.at ?? this.parts.now() })
      this.own.set(sessionId, own)
    }
    const round = isOwnText(event) ? roundIn(event) : null
    if (event.type === 'prompt' || round !== null || endsTurn(event)) this.looking.get(sessionId)?.events.push(event)
    const before = this.folds.get(sessionId) ?? NOTHING
    const after = pollAfter(before, event, this.parts.now())
    if (after !== before) this.folds.set(sessionId, after)
    if (isOwnText(event) && round !== null) this.find(sessionId, round.questions, event, after.called)
    return (waits(before) || waits(after)) && (after !== before || event.type === 'queue')
  }

  /** A Session in the list: one resumed, or in work before anybody asked for Asks, may have asked before it was heard. */
  see(sessionId: string, turnGoesOn: boolean): void {
    if (this.looked.has(sessionId) || this.parts.now() < (this.rests.get(sessionId)?.until ?? 0)) return
    this.looked.add(sessionId)
    const history = this.parts.history(sessionId)
    if (history === null) return
    const looking: Looking = { sessionId, asked: this.folds.get(sessionId)?.asked ?? [], events: [] }
    this.looking.set(sessionId, looking)
    // One list, kept: what worfy sends while the file is read counts too.
    const own = this.own.get(sessionId) ?? []
    this.own.set(sessionId, own)
    void history
      .transcript()
      .then((path) => (path === null ? [] : roundsAsked(path, this.parts.now(), turnGoesOn, own)))
      .then((found) => {
        const id = looking.sessionId
        if (this.looking.get(id) !== looking) return
        this.looking.delete(id)
        this.own.delete(id)
        this.endRest(id)
        if (found.length === 0) return
        const fold = this.folds.get(id) ?? NOTHING
        for (const { questions } of found) this.shown.add(questions)
        // The file may lack what was heard last. The events since the look began are told again after its rounds, so an answer
        // among them finds its own; a round the file has too is there twice, and is settled twice.
        const asked = [...found, ...looking.asked.filter(({ messageId }) => found.every((round) => round.messageId !== messageId))]
        const told = looking.events.reduce<PollFold>((all, event) => pollAfter(all, event, this.parts.now()), { ...fold, asked })
        // Without those the chat was found to show as no poll meanwhile.
        const stay = new Set([...found, ...fold.asked].map(({ questions }) => questions))
        this.folds.set(id, { ...told, asked: told.asked.filter(({ questions }) => stay.has(questions)) })
        this.parts.changed(id)
      })
      .catch((error: unknown) => {
        this.parts.log(`[asks] the last rounds of ${sessionId} could not be read`, error)
        const id = looking.sessionId
        if (this.looking.get(id) !== looking) return
        this.looking.delete(id)
        this.lookAgain(id, history)
      })
  }

  /** The history of `sessionId` could not be read: it is looked at again once its rest is over. `anew`: for a round asked since. */
  private lookAgain(sessionId: string, { restMs = 0 }: PollHistory, anew = false): void {
    this.looked.delete(sessionId)
    if (restMs === 0) return
    if (anew) this.endRest(sessionId)
    const until = this.parts.now() + restMs
    const known = this.rests.get(sessionId)
    if (known !== undefined) {
      known.until = until
      return
    }
    const timer = setTimeout(() => {
      rest.until = 0
      this.parts.changed(rest.sessionId)
    }, restMs)
    timer.unref?.()
    const rest: Rest = { sessionId, until, timer }
    this.rests.set(sessionId, rest)
  }

  private endRest(sessionId: string): void {
    clearTimeout(this.rests.get(sessionId)?.timer)
    this.rests.delete(sessionId)
  }

  /** Forgets every Session. */
  clear(): void {
    this.folds.clear()
    this.looked.clear()
    this.looking.clear()
    this.own.clear()
    for (const sessionId of [...this.rests.keys()]) this.endRest(sessionId)
  }

  private forget(sessionId: string): void {
    this.folds.delete(sessionId)
    this.looked.delete(sessionId)
    this.looking.delete(sessionId)
    this.own.delete(sessionId)
    this.endRest(sessionId)
  }

  /** Finds out whether the chat shows the round `questions` of `event`, and drops it when not. */
  private find(sessionId: string, questions: AskedRound['questions'], event: TextEvent, called: boolean): void {
    /** Takes the answer in; the id the Session has by now, undefined once it is forgotten. */
    const found = (shows: boolean): string | undefined => {
      const [id, fold] = [...this.folds].find(([, { asked }]) => asked.some((round) => round.questions === questions)) ?? []
      if (id === undefined || fold === undefined) return undefined
      if (shows) this.shown.add(questions)
      else this.folds.set(id, { ...fold, asked: fold.asked.filter((round) => round.questions !== questions) })
      if (shows) this.parts.changed(id)
      return id
    }
    const history = this.parts.history(sessionId)
    if (history === null) return void found(false)
    void history
      .transcript()
      .then((path) => showsPoll(path, event, called))
      .then(found)
      .catch((error: unknown) => {
        this.parts.log(`[asks] the history of ${sessionId} could not be read`, error)
        // Its text is not kept: the next look at the transcript has it.
        const id = found(false)
        if (id !== undefined) this.lookAgain(id, history, true)
      })
  }
}
