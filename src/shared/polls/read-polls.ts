// The polls of a Session (worfy-live-blocks ticket 02, ADR-0131): which messages of the agent ask a round of questions, and
// what became of each. Pure over the Session's events, so the same history gives the same polls after a restart, on another
// Machine and in a second window, and nothing about them is stored. The chat draws them (src/renderer/polls/polls.ts), and
// Needs you names the one that waits (src/main/asks/session-polls.ts): one reading, so neither shows what the other does not.
//
// A message that reads as a round (src/shared/polls/round.ts) is still text when the agent only showed one:
//   - a question of it stands word for word in what the Session read before it: the result of a tool, a message of the person;
//   - the skill `grilling` was never called before it, and the whole history is here to tell. Claude Code has a tool that
//     calls it. Codex has none: there the agent reads the skill's SKILL.md with a command (`skills` of the events;
//     worfy-live-blocks ticket 07). A person who typed a skill that asks in rounds called it too.
// A Subagent's messages and reads are its own: neither counts.
import type { AgentEvent } from '../agent/events'
import { parseQuoted, quoteAnchor } from '../agent/quoted-message'
import { INTERRUPT_NOTICE } from '../transcript/parse'
import { isAnswer, parseAnswer, type PollAnswer } from './answer'
import { lookedThrough, parseRound, standsIn, type Round } from './round'

export type PollState =
  | { kind: 'open' }
  /** Messages after it read as its answer, `said`; the last one counts. */
  | { kind: 'answered'; answers: PollAnswer[]; said: readonly string[] }
  /** The person wrote something else, `said`; `last`: no round came after this one, so it can be opened again. */
  | { kind: 'chat'; last: boolean; said: readonly string[] }
  /** The agent asked a newer round, and the person had said nothing in between. */
  | { kind: 'replaced' }
  /** A new chat began below it: said by a chat that goes on over it, the Assistant's; the reader gives none. */
  | { kind: 'ended' }

export interface ShownPoll {
  round: Round
  state: PollState
}

/** The polls by the anchor of their message (quoteAnchor), as the rows of the Transcript know it. */
export type Polls = ReadonlyMap<string, ShownPoll>

const SKILL = 'grilling'
/** The skills a person types to be asked in rounds: each of them has the agent call SKILL. */
const TYPED: ReadonlySet<string | undefined> = new Set([SKILL, 'grill-me', 'grill-with-docs', 'wayfinder'])
/** The name of a skill without the slash and its plugin. */
const bareName = (name: string): string | undefined => name.replace(/^\//, '').split(':').at(-1)
const isSkill = (name: unknown): boolean => typeof name === 'string' && bareName(name) === SKILL
const isTypedSkill = (name: string | undefined): boolean => name !== undefined && TYPED.has(bareName(name))
/** The first word of a typed message is a slash command. A path («/tmp/x is full») is none. */
const COMMAND = /^\/([\w:-]+)(?=\s|$)/
/** What Claude Code writes in the person's name at a compaction: its own summary, which repeats the round. */
const COMPACTED = 'This session is being continued from a previous conversation'

/** The events readBy finds a text in. */
const READ: ReadonlySet<AgentEvent['type']> = new Set(['tool_result', 'command', 'notice'])

/** The text of an event that the Session read, as it may hold somebody's round; null for any other event. */
function readBy(event: AgentEvent): string | null {
  if (event.type === 'tool_result') return event.parentToolUseId === null ? event.content : null
  if (event.type === 'command') return event.args
  if (event.type !== 'notice' || event.text.startsWith(COMPACTED)) return null
  // Both repeat the agent's own round: the answer to it, and the quotes comments are on.
  if (event.kind !== 'user') return event.text
  return isAnswer(event.text) ? null : (parseQuoted(event.text)?.general ?? event.text)
}

/** Whether the skill that asks in rounds is called here. */
export function callsSkill(event: AgentEvent): boolean {
  if (event.type === 'tool_use') return event.parentToolUseId === null && ((event.name === 'Skill' && isSkill((event.input as { skill?: unknown } | null)?.skill)) || event.skills?.some(isSkill) === true)
  if (event.type === 'command') return isTypedSkill(event.name)
  return event.type === 'notice' && event.kind === 'user' && (isTypedSkill(COMMAND.exec(event.text)?.[1]) || event.skills?.some(isTypedSkill) === true)
}

/** Whether a message of the person is a command. The history of Codex has a skill called by `/name` as `$name`. */
const isCommand = ({ text, skills = [] }: Extract<AgentEvent, { type: 'notice' }>): boolean => COMMAND.test(text) || skills.some((name) => text.startsWith(`$${name}`))

/**
 * What the person says to the agent in `event`; null when it is no such message: a command asks for something else than an
 * answer, and worfy's own word is nobody's. What waited in the queue over a restart is the person's, though worfy delivers
 * it as its own (deliverRestart, src/main/agent/continuity.ts); a build that does not say so is known by an answer to a poll.
 */
export function saidIn(event: AgentEvent): string | null {
  if (event.type !== 'notice' || event.kind !== 'user' || (event.own === true && event.waited !== true && !isAnswer(event.text))) return null
  return INTERRUPT_NOTICE.test(event.text) || event.text.startsWith(COMPACTED) || isCommand(event) ? null : event.text
}

/** Whether `event` is a text of the agent itself that a poll can stand in: not a Subagent's, not Claude Code's own, not one still being written. */
export const isOwnText = (event: AgentEvent): event is Extract<AgentEvent, { type: 'text' }> => event.type === 'text' && event.parentToolUseId === null && !event.synthetic && event.messageId !== ''

/** Whether the reader finds anything in `event`: who reads a long history keeps these alone. */
export function tellsOfPolls(event: AgentEvent): boolean {
  if (isOwnText(event)) return event.text.includes('❓')
  if (callsSkill(event) || saidIn(event) !== null) return true
  const read = READ.has(event.type) ? readBy(event) : null
  return read !== null && lookedThrough(read) !== null
}

interface Found {
  anchor: string
  round: Round
  state: PollState
}

/** What tells one result from another. Of the messages in the chat the count stands for them: they only come. */
const signature = (polls: readonly Found[]): string => polls.map(({ anchor, state }) => `${anchor} ${state.kind} ${state.kind === 'chat' ? `${state.last} ${state.said.length}` : state.kind === 'answered' ? `${state.said.length} ${JSON.stringify(state.answers)}` : ''}`).join('\n')

/**
 * A reader of one Session's polls. It is called with every new event, dozens a second while the agent writes, so it keeps
 * what it knows: each message is parsed once, each text the Session read is made plain once, and a round is compared with
 * a text once. The same polls come back as the same map. `whole`: `events` begin where the Session does.
 */
export function pollReader(): (events: readonly AgentEvent[], whole: boolean) => Polls {
  /** The round of each text of the agent that has a question mark of the format; null: it reads as none. */
  const rounds = new Map<string, Round | null>()
  /** What each event the Session read holds, as it is looked through; null: no question of a round. They go with their events. */
  const texts = new WeakMap<AgentEvent, string | null>()
  /** Whether the message of an anchor is a copy, and what that was looked up in: all of it, and the first and the count. */
  const copies = new Map<string, { copy: boolean; seen: WeakSet<AgentEvent>; first: AgentEvent | undefined; count: number }>()
  let before: { signature: string; polls: Polls } = { signature: '', polls: new Map() }

  const roundOf = (text: string): Round | null => {
    const known = rounds.get(text)
    if (known !== undefined) return known
    const read = parseRound(text)
    const round = read.kind === 'round' ? read : null
    rounds.set(text, round)
    return round
  }

  const textOf = (event: AgentEvent): string | null => {
    const known = texts.get(event)
    if (known !== undefined) return known
    const read = readBy(event)
    const text = read === null ? null : lookedThrough(read)
    texts.set(event, text)
    return text
  }

  const isCopy = (anchor: string, round: Round, reads: readonly AgentEvent[]): boolean => {
    const known = copies.get(anchor) ?? { copy: false, seen: new WeakSet<AgentEvent>(), first: undefined, count: 0 }
    // Once a copy, always one, though the file it was read from leaves the window. «Load earlier» puts more in front.
    if (known.copy || (known.first === reads[0] && known.count === reads.length)) return known.copy
    const more = reads.filter((event) => !known.seen.has(event))
    for (const event of more) known.seen.add(event)
    copies.set(anchor, { copy: more.some((event) => standsIn(round, textOf(event)!)), seen: known.seen, first: reads[0], count: reads.length })
    return copies.get(anchor)!.copy
  }

  return (events, whole) => {
    const found: Found[] = []
    const reads: AgentEvent[] = []
    let called = false
    for (const event of events) {
      called ||= callsSkill(event)
      const said = saidIn(event)
      if (said !== null) hear(found, said)
      if (READ.has(event.type) && textOf(event) !== null) reads.push(event)
      if (!isOwnText(event) || !event.text.includes('❓')) continue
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
      poll.state = { kind: 'answered', answers, said: [...(poll.state.kind === 'answered' ? poll.state.said : []), said] }
      return
    }
  }
  const last = found.at(-1)
  if (last?.state.kind === 'open') last.state = { kind: 'chat', last: true, said: [said] }
  else if (last?.state.kind === 'chat') last.state = { ...last.state, said: [...last.state.said, said] }
}
