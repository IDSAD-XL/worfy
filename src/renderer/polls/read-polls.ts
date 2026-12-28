// The polls of a Session's chat (worfy-live-blocks ticket 02, ADR-0131): which messages of the agent ask a round of
// questions, and what became of each. Pure over the Session's events, so the same history gives the same polls after a
// restart, on another Machine and in a second window, and nothing about them is stored.
//
// A message that reads as a round (src/shared/polls/round.ts) is still text when the agent only showed one:
//   - a question of it stands word for word in what the Session read before it: the result of a tool, a message of the person;
//   - the skill `grilling` was never called before it, and the whole history is here to tell.
// A Subagent's messages and reads are its own: neither counts.
import type { AgentEvent } from '../../shared/agent/events'
import { isAnswer, parseAnswer, type PollAnswer } from '../../shared/polls/answer'
import { parseRound, standsIn, type Round } from '../../shared/polls/round'
import { INTERRUPT_NOTICE } from '../../shared/transcript/parse'
import { parseQuoted, quoteAnchor } from '../session/quote-comments'

export type PollState =
  | { kind: 'open' }
  /** A message after it reads as its answer. */
  | { kind: 'answered'; answers: PollAnswer[] }
  /** The person wrote something else, `said`; `last`: no round came after this one, so it can be opened again. */
  | { kind: 'chat'; last: boolean; said: readonly string[] }
  /** The agent asked a newer round, and the person had said nothing in between. */
  | { kind: 'replaced' }

export interface ShownPoll {
  round: Round
  state: PollState
}

/** The polls by the anchor of their message (quoteAnchor), as the rows of the Transcript know it. */
export type Polls = ReadonlyMap<string, ShownPoll>

const SKILL = 'grilling'
const isSkill = (name: unknown): boolean => typeof name === 'string' && name.replace(/^\//, '').split(':').at(-1) === SKILL
/** The first word of a typed message is a slash command. A path («/tmp/x is full») is none. */
const COMMAND = /^\/([\w:-]+)(?=\s|$)/
/** What Claude Code writes in the person's name at a compaction: its own summary, which repeats the round. */
const COMPACTED = 'This session is being continued from a previous conversation'

/** The text of an event that the Session read, as it may hold somebody's round; null for any other event. */
function readBy(event: AgentEvent): string | null {
  if (event.type === 'tool_result') return event.parentToolUseId === null ? event.content : null
  if (event.type === 'command') return event.args
  if (event.type !== 'notice' || event.text.startsWith(COMPACTED)) return null
  // Both repeat the agent's own round: the answer to it, and the quotes comments are on.
  if (event.kind !== 'user') return event.text
  return isAnswer(event.text) ? null : (parseQuoted(event.text)?.general ?? event.text)
}

function callsSkill(event: AgentEvent): boolean {
  if (event.type === 'tool_use') return event.parentToolUseId === null && event.name === 'Skill' && isSkill((event.input as { skill?: unknown } | null)?.skill)
  if (event.type === 'command') return isSkill(event.name)
  return event.type === 'notice' && event.kind === 'user' && isSkill(COMMAND.exec(event.text)?.[1])
}

/** What the person says to the agent in `event`; null when it is no such message. A command asks for something else than an answer. */
function saidIn(event: AgentEvent): string | null {
  if (event.type !== 'notice' || event.kind !== 'user') return null
  return INTERRUPT_NOTICE.test(event.text) || event.text.startsWith(COMPACTED) || COMMAND.test(event.text) ? null : event.text
}

interface Found {
  anchor: string
  round: Round
  state: PollState
}

/** What tells one result from another: messages only come, so their count stands for them. */
const signature = (polls: readonly Found[]): string => polls.map(({ anchor, state }) => `${anchor} ${state.kind} ${state.kind === 'chat' ? `${state.last} ${state.said.length}` : ''}`).join('\n')

/**
 * A reader of one Session's polls. It is called with every new event, dozens a second while the agent writes, so it keeps
 * what it knows: each message is parsed once and compared with what stood before it once, and the same polls come back as
 * the same map. `whole`: `events` begin where the Session does.
 */
export function pollReader(): (events: readonly AgentEvent[], whole: boolean) => Polls {
  /** The round of each text of the agent that has a question mark of the format; null: it reads as none. */
  const rounds = new Map<string, Round | null>()
  /** Whether the message of an anchor is a copy, and how many reads that was looked up in. */
  const copies = new Map<string, { reads: number; copy: boolean }>()
  let before: { signature: string; polls: Polls } = { signature: '', polls: new Map() }

  const roundOf = (text: string): Round | null => {
    const known = rounds.get(text)
    if (known !== undefined) return known
    const read = parseRound(text)
    const round = read.kind === 'round' ? read : null
    rounds.set(text, round)
    return round
  }

  const isCopy = (anchor: string, round: Round, reads: readonly string[]): boolean => {
    const known = copies.get(anchor)
    // «Load earlier» puts more reads before a message; nothing else changes what stood there.
    if (known !== undefined && (known.copy || known.reads === reads.length)) return known.copy
    const copy = reads.some((text) => standsIn(round, text))
    copies.set(anchor, { reads: reads.length, copy })
    return copy
  }

  return (events, whole) => {
    const found: Found[] = []
    const reads: string[] = []
    let called = false
    for (const event of events) {
      called ||= callsSkill(event)
      const said = saidIn(event)
      if (said !== null) hear(found, said)
      const read = readBy(event)
      if (read !== null) reads.push(read)
      if (event.type !== 'text' || event.parentToolUseId !== null || event.synthetic || event.messageId === '' || !event.text.includes('❓')) continue
      const round = roundOf(event.text)
      if (round === null || (whole && !called)) continue
      const anchor = quoteAnchor(event.messageId, event.text)
      if (isCopy(anchor, round, reads)) continue
      const previous = found.at(-1)
      if (previous !== undefined) previous.state = replaced(previous.state)
      found.push({ anchor, round, state: { kind: 'open' } })
    }
    const now = signature(found)
    if (now !== before.signature) before = { signature: now, polls: new Map(found.map(({ anchor, round, state }) => [anchor, { round, state }])) }
    return before.polls
  }
}

/** The state of a poll once a newer one stands after it. */
function replaced(state: PollState): PollState {
  if (state.kind === 'open') return { kind: 'replaced' }
  return state.kind === 'chat' ? { ...state, last: false } : state
}

/** What a message of the person does to the polls before it: it answers the newest one it reads for, else the last one in words. */
function hear(found: Found[], said: string): void {
  if (isAnswer(said)) {
    for (const poll of found.toReversed()) {
      const answers = parseAnswer(said, poll.round.questions)
      if (answers === null) continue
      poll.state = { kind: 'answered', answers }
      return
    }
  }
  const last = found.at(-1)
  if (last?.state.kind === 'open') last.state = { kind: 'chat', last: true, said: [said] }
  else if (last?.state.kind === 'chat') last.state = { ...last.state, said: [...last.state.said, said] }
}
