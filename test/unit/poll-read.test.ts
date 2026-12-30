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

const states = (events: AgentEvent[], whole = true): PollState['kind'][] => [...pollReader()(events, whole).values()].map(({ state }) => state.kind)
const asked = [person('/worfy:grill-me the storage'), skill()]

describe('a message is a poll', () => {
  it('for every round of the samples, once the skill was called', () => {
    for (const { text } of good) expect(states([...asked, says(text)])).toEqual(['open'])
  })

  it('and for nothing that only looks like a round', () => {
    for (const { name, text, foreign = [], skillCalled } of near) {
      const events = [person('hello'), ...(skillCalled === false ? [] : [skill()]), ...foreign.map((each) => result(each)), says(text)]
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

describe('the skill was called', () => {
  it('by its tool or by the typed command, before the message and in the main thread', () => {
    for (const call of [skill(), skill('grilling'), person('/worfy:grilling my plan'), person('/grilling'), { type: 'command', name: '/worfy:grilling', args: 'my plan' } satisfies AgentEvent]) expect(states([call, says(SKILL_ROUND)])).toEqual(['open'])
    for (const call of [skill('worfy:tdd'), skill('grilling-notes'), skill('worfy:grilling', 'toolu_agent'), person('about /worfy:grilling'), person('/tmp/grilling is full')]) expect(states([call, says(SKILL_ROUND)])).toEqual([])
    expect(states([says(SKILL_ROUND), skill()])).toEqual([])
  })

  it('by a typed skill that asks in rounds, whose call of `grilling` the history may not have', () => {
    for (const name of ['/grill-me', '/worfy:grill-me', '/worfy:grill-with-docs', '/worfy:wayfinder']) expect(states([person(`${name} the storage`), says(SKILL_ROUND)]), name).toEqual(['open'])
    // The model may read about these without the one that asks.
    for (const name of ['grill-me', 'worfy:wayfinder']) expect(states([skill(name), says(SKILL_ROUND)]), name).toEqual([])
  })

  describe('in a Codex Session (worfy-live-blocks ticket 07)', () => {
    const command = (more: { skills?: string[]; parentToolUseId?: string } = {}): AgentEvent => ({ type: 'tool_use', id: 'exec-1', name: 'commandExecution', input: { command: "/bin/zsh -lc 'cat /plugins/worfy/skills/grilling/SKILL.md'", cwd: '/repo' }, parentToolUseId: null, ...more })
    const typed = (text: string, ...skills: string[]): AgentEvent => ({ type: 'notice', kind: 'user', text, skills })

    it('by the command that reads its instructions, not by a command that names their path', () => {
      expect(states([command({ skills: ['grill-me', 'grilling'] }), says(SKILL_ROUND)])).toEqual(['open'])
      for (const call of [command(), command({ skills: ['grill-me'] }), command({ skills: ['grilling'], parentToolUseId: 'thr_agent' })]) expect(states([call, says(SKILL_ROUND)])).toEqual([])
    })

    it('by the skill a message of the history calls', () => {
      for (const name of ['worfy:grill-me', 'grill-with-docs', 'worfy:wayfinder', 'grilling']) expect(states([typed(`$${name} the storage`, name), says(SKILL_ROUND)]), name).toEqual(['open'])
      expect(states([typed('$release-notes for 1.2', 'release-notes'), says(SKILL_ROUND)])).toEqual([])
      expect(states([person('$worfy:grill-me is a skill'), says(SKILL_ROUND)])).toEqual([])
    })

    it('and such a message answers no poll, as the typed command of a live chat does not; words that name a skill do', () => {
      const asked = [typed('$worfy:grill-me the storage', 'worfy:grill-me'), says(SKILL_ROUND)]
      expect(states([...asked, typed('$release-notes for 1.2', 'release-notes')])).toEqual(['open'])
      expect(states([...asked, typed('S3, then $release-notes', 'release-notes')])).toEqual(['chat'])
      expect(states([...asked, person('$5 a month is fine')])).toEqual(['chat'])
    })
  })

  it('is not known while earlier messages are not loaded: the round is a poll', () => {
    expect(states([says(SKILL_ROUND)], false)).toEqual(['open'])
    expect(states([says(SKILL_ROUND)], true)).toEqual([])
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
    const [poll] = [...pollReader()([...asked, says(SKILL_ROUND), person(ANSWER)], true).values()]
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
    const first = read(events, true)
    const [poll] = [...read([...events, person(second)], true).values()]
    expect([...first.values()][0]!.state).toMatchObject({ answers: titles.map(() => ({ given: { kind: 'yes' } })) })
    expect(poll!.state).toMatchObject({ kind: 'answered', answers: titles.map(() => ({ given: { kind: 'own', text: 'later' } })) })
  })

  it('replaced: by a newer round, which alone can be answered', () => {
    expect(after(says(NEXT, 'm2'))).toEqual(['replaced', 'open'])
    const polls = [...pollReader()([...asked, says(SKILL_ROUND), person('later'), says(NEXT, 'm2')], true).values()]
    expect(polls.map(({ state }) => state)).toEqual([{ kind: 'chat', last: false, said: ['later'] }, { kind: 'open' }])
  })
})

describe('the reader', () => {
  it('gives the same polls back while nothing about them changes', () => {
    const read = pollReader()
    const events = [...asked, says(SKILL_ROUND)]
    const polls = read(events, true)
    expect(read([...events, { type: 'delta', kind: 'text', text: 'a', parentToolUseId: null }], true)).toBe(polls)
    expect(read([...events, says('Another message', 'm2')], true)).toBe(polls)
    expect(read([...events, person('later')], true)).not.toBe(polls)
  })

  it('makes each text plain once and compares a round with it once, though old events leave the window', () => {
    const looked = vi.mocked(round.lookedThrough).mockClear()
    const compared = vi.mocked(round.standsIn).mockClear()
    const read = pollReader()
    const files = Array.from({ length: 10 }, (_, i) => result(`notes ${i} of Q${i}`))
    let events = [...files, skill(), says(SKILL_ROUND), says(NEXT, 'm2')]
    expect(read(events, false).size).toBe(2)
    expect(looked.mock.calls.filter(([text]) => text.startsWith('notes'))).toHaveLength(10)
    expect(compared).toHaveBeenCalledTimes(20)
    for (let i = 0; i < 5; i += 1) {
      events = [...events.slice(1), result('ok')]
      read(events, false)
    }
    expect(looked.mock.calls.filter(([text]) => text.startsWith('notes'))).toHaveLength(10)
    expect(compared).toHaveBeenCalledTimes(20)
  })

  it('takes a copy for one still when the file it was read from leaves the window, and looks at a file that came in place of another', () => {
    const [file, notes, other] = [result(SKILL_ROUND), result('notes of Q3'), result('notes of Q4')]
    const message = says(SKILL_ROUND)
    const long = pollReader()
    expect(long([file, notes, message], false).size).toBe(0)
    expect(long([notes, message], false).size).toBe(0)
    // As many texts as before, with another one first.
    const moved = pollReader()
    expect(moved([notes, other, message], false).size).toBe(1)
    expect(moved([file, notes, message], false).size).toBe(0)
  })

  it('looks again at a round when «Load earlier» brings the file it is a copy of', () => {
    const read = pollReader()
    expect(read([says(SKILL_ROUND)], false).size).toBe(1)
    expect(read([result(SKILL_ROUND), says(SKILL_ROUND)], false).size).toBe(0)
    const [late, own] = [pollReader(), result('notes of Q3')]
    expect(late([own, says(SKILL_ROUND)], false).size).toBe(1)
    expect(late([result(SKILL_ROUND), own, says(SKILL_ROUND)], false).size).toBe(0)
  })
})
