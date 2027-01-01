// Which messages of a Session are polls and what became of each (src/renderer/polls/read-polls.ts): only the history tells.
import { describe, expect, it, vi } from 'vitest'
import { pollReader, type PollState } from '../../src/renderer/polls/read-polls'
import type { AgentEvent } from '../../src/shared/agent/events'
import { answerText } from '../../src/shared/polls/answer'
import * as round from '../../src/shared/polls/round'
import { good, near, SKILL_ROUND } from '../poll-samples'

vi.mock('../../src/shared/polls/round', { spy: true })

const person = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const says = (text: string, messageId = 'm1', more: Partial<Extract<AgentEvent, { type: 'text' }>> = {}): AgentEvent => ({ type: 'text', text, messageId, parentToolUseId: null, synthetic: false, ...more })
const skill = (name = 'worfy:grilling', parentToolUseId: string | null = null): AgentEvent => ({ type: 'tool_use', id: 'toolu_skill', name: 'Skill', input: { skill: name }, parentToolUseId })
const result = (content: string, parentToolUseId: string | null = null): AgentEvent => ({ type: 'tool_result', toolUseId: 'toolu_read', content, isError: false, parentToolUseId })

const NEXT = SKILL_ROUND.replace('Q1', 'Q3').replace('Q2', 'Q4').replace('Storage', 'Price').replace('Retries', 'Cancel')
const titles = [{ n: 1, title: 'Storage' }, { n: 2, title: 'Retries' }]
const ANSWER = answerText(titles.map((each) => ({ ...each, given: { kind: 'yes' } })))

const states = (events: AgentEvent[]): PollState['kind'][] => [...pollReader()(events).values()].map(({ state }) => state.kind)
const asked = [person('/worfy:grill-me the storage'), skill()]

describe('a message is a poll', () => {
  it('for every round of the samples, once the skill was called', () => {
    for (const { text } of good) expect(states([...asked, says(text)])).toEqual(['open'])
  })

  it('and for nothing that only looks like a round', () => {
    for (const { name, text, foreign = [] } of near) {
      const events = [person('hello'), skill(), ...foreign.map((each) => result(each)), says(text)]
      expect(states(events), name).toEqual([])
    }
  })

  it('of the main thread alone: not a Subagent’s, not Claude Code’s own, not one still being written', () => {
    expect(states([...asked, says(SKILL_ROUND, 'm1', { parentToolUseId: 'toolu_agent' })])).toEqual([])
    expect(states([...asked, says(SKILL_ROUND, 'm1', { synthetic: true })])).toEqual([])
    expect(states([...asked, says(SKILL_ROUND, '')])).toEqual([])
    expect(states([...asked, { type: 'delta', kind: 'text', text: SKILL_ROUND, parentToolUseId: null }])).toEqual([])
    expect(states([...asked, person(SKILL_ROUND), result(SKILL_ROUND)])).toEqual([])
  })
})

describe('whether a skill was called', () => {
  // worfy-polish ticket 625: an agent that knows the format asked three questions in it unasked, and they stayed text.
  it('makes no difference: what the agent asks is a poll', () => {
    for (const { text } of good) expect(states([person('What is new there?'), result('the notes'), says(text)])).toEqual(['open'])
    expect(states([says(SKILL_ROUND)])).toEqual(['open'])
  })

  // The chat opens on the end of the history and the beginning comes a moment later: the poll showed and went.
  it('the poll stands while the rest of the history comes', () => {
    const events = [person('What is new there?'), result('the notes'), says('Reading them.', 'm0'), says(SKILL_ROUND)]
    const read = pollReader()
    const kinds = events.map((_, index) => [...read(events.slice(events.length - 1 - index)).values()].map(({ state }) => state.kind))
    expect(kinds).toEqual([['open'], ['open'], ['open'], ['open']])
  })

  it('a message of the history of Codex that calls a skill answers no poll, as the typed command of a live chat does not; words that name a skill do', () => {
    const typed = (text: string, ...skills: string[]): AgentEvent => ({ type: 'notice', kind: 'user', text, skills })
    const asked = [typed('$worfy:grill-me the storage', 'worfy:grill-me'), says(SKILL_ROUND)]
    expect(states([...asked, typed('$release-notes for 1.2', 'release-notes')])).toEqual(['open'])
    expect(states([...asked, typed('S3, then $release-notes', 'release-notes')])).toEqual(['chat'])
    expect(states([...asked, person('$5 a month is fine')])).toEqual(['chat'])
  })
})

describe('a round the Session read before', () => {
  it('stays text, from a tool, a person, a command or a notice', () => {
    const copy = `The notes:\n${SKILL_ROUND}`
    for (const read of [result(copy), person(copy), { type: 'command', name: 'worfy:review', args: copy } satisfies AgentEvent, { type: 'notice', kind: 'synthetic', text: copy } satisfies AgentEvent]) expect(states([...asked, read, says(SKILL_ROUND)])).toEqual([])
  })

  it('is no reason when it was read after the message, or by a Subagent', () => {
    expect(states([...asked, says(SKILL_ROUND), result(SKILL_ROUND)])).toEqual(['open'])
    expect(states([...asked, result(SKILL_ROUND, 'toolu_agent'), says(SKILL_ROUND)])).toEqual(['open'])
  })

  it('is not the answer to it, a comment on a quote of it, or the summary of a compaction', () => {
    const again = says(SKILL_ROUND, 'm2')
    expect(states([...asked, says(SKILL_ROUND), person(ANSWER), again])).toEqual(['answered', 'open'])
    expect(states([...asked, says(SKILL_ROUND), person('Comments on parts of your messages (1):\n\n1. > «❓ Q1 - Storage: Where» (your message 10:00)\n   ask again'), again])).toEqual(['chat', 'open'])
    expect(states([...asked, says(SKILL_ROUND), person(`This session is being continued from a previous conversation that ran out of context.\n${SKILL_ROUND}`), again])).toEqual(['replaced', 'open'])
  })
})

describe('what became of a poll', () => {
  const after = (...events: AgentEvent[]) => states([...asked, says(SKILL_ROUND), ...events])

  it('answered: by a message that reads as its answer, also after other messages', () => {
    expect(after(person(ANSWER))).toEqual(['answered'])
    expect(after(person('What do you mean by storage?'), person(ANSWER))).toEqual(['answered'])
    const [poll] = [...pollReader()([...asked, says(SKILL_ROUND), person(ANSWER)]).values()]
    expect(poll!.state).toEqual({ kind: 'answered', answers: titles.map((each) => ({ ...each, given: { kind: 'yes' } })), said: [ANSWER] })
  })

  it('answered in the chat: by any other message', () => {
    expect(after(person('1 yes, 2 later'))).toEqual(['chat'])
    expect(after(person(ANSWER.replace('Storage', 'Shop')))).toEqual(['chat'])
  })

  it('open still: after an interruption, a command, a notice and the agent’s own work', () => {
    expect(after(person('[Request interrupted by user]'), person('/compact'), { type: 'notice', kind: 'notification', text: 'done' }, says('One more thing.', 'm2'), result('ok'))).toEqual(['open'])
  })

  it('answered in the chat: by words that waited over a restart, though worfy brings them itself (worfy-live-blocks ticket 06)', () => {
    expect(after({ ...person('S3, three times'), own: true, waited: true } as AgentEvent)).toEqual(['chat'])
  })

  it('open still: after a message of worfy itself', () => {
    expect(after({ ...person('continue'), own: true } as AgentEvent)).toEqual(['open'])
  })

  it('answered: by the last answer, when there are two', () => {
    const read = pollReader()
    const second = answerText(titles.map((each) => ({ ...each, given: { kind: 'own', text: 'later' } })))
    const events = [...asked, says(SKILL_ROUND), person(ANSWER)]
    const first = read(events)
    const [poll] = [...read([...events, person(second)]).values()]
    expect([...first.values()][0]!.state).toMatchObject({ answers: titles.map(() => ({ given: { kind: 'yes' } })) })
    expect(poll!.state).toMatchObject({ kind: 'answered', answers: titles.map(() => ({ given: { kind: 'own', text: 'later' } })) })
  })

  it('replaced: by a newer round, which alone can be answered', () => {
    expect(after(says(NEXT, 'm2'))).toEqual(['replaced', 'open'])
    const polls = [...pollReader()([...asked, says(SKILL_ROUND), person('later'), says(NEXT, 'm2')]).values()]
    expect(polls.map(({ state }) => state)).toEqual([{ kind: 'chat', last: false, said: ['later'] }, { kind: 'open' }])
  })
})

describe('the reader', () => {
  it('gives the same polls back while nothing about them changes', () => {
    const read = pollReader()
    const events = [...asked, says(SKILL_ROUND)]
    const polls = read(events)
    expect(read([...events, { type: 'delta', kind: 'text', text: 'a', parentToolUseId: null }])).toBe(polls)
    expect(read([...events, says('Another message', 'm2')])).toBe(polls)
    expect(read([...events, person('later')])).not.toBe(polls)
  })

  it('makes each text plain once and compares a round with it once, though old events leave the window', () => {
    const looked = vi.mocked(round.lookedThrough).mockClear()
    const compared = vi.mocked(round.standsIn).mockClear()
    const read = pollReader()
    const files = Array.from({ length: 10 }, (_, i) => result(`notes ${i} of Q${i}`))
    let events = [...files, skill(), says(SKILL_ROUND), says(NEXT, 'm2')]
    expect(read(events).size).toBe(2)
    expect(looked.mock.calls.filter(([text]) => text.startsWith('notes'))).toHaveLength(10)
    expect(compared).toHaveBeenCalledTimes(20)
    for (let i = 0; i < 5; i += 1) {
      events = [...events.slice(1), result('ok')]
      read(events)
    }
    expect(looked.mock.calls.filter(([text]) => text.startsWith('notes'))).toHaveLength(10)
    expect(compared).toHaveBeenCalledTimes(20)
  })

  it('takes a copy for one still when the file it was read from leaves the window, and looks at a file that came in place of another', () => {
    const [file, notes, other] = [result(SKILL_ROUND), result('notes of Q3'), result('notes of Q4')]
    const message = says(SKILL_ROUND)
    const long = pollReader()
    expect(long([file, notes, message]).size).toBe(0)
    expect(long([notes, message]).size).toBe(0)
    // As many texts as before, with another one first.
    const moved = pollReader()
    expect(moved([notes, other, message]).size).toBe(1)
    expect(moved([file, notes, message]).size).toBe(0)
  })

  it('looks again at a round when «Load earlier» brings the file it is a copy of', () => {
    const read = pollReader()
    expect(read([says(SKILL_ROUND)]).size).toBe(1)
    expect(read([result(SKILL_ROUND), says(SKILL_ROUND)]).size).toBe(0)
    const [late, own] = [pollReader(), result('notes of Q3')]
    expect(late([own, says(SKILL_ROUND)]).size).toBe(1)
    expect(late([result(SKILL_ROUND), own, says(SKILL_ROUND)]).size).toBe(0)
  })
})
