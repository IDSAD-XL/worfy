// The round of questions a Session waits with (src/main/asks/session-polls.ts, worfy-live-blocks ticket 06): what its events
// leave of it, and what its transcript says of it. That main and the chat give one answer is checked against the reader the
// chat has, over the same events.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lastRound, pollAfter, showsPoll, type PollFold } from '../../src/main/asks/session-polls'
import type { AgentEvent } from '../../src/shared/agent/events'
import { answerText } from '../../src/shared/polls/answer'
import { pollReader } from '../../src/shared/polls/read-polls'
import { mainThreadEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'
import { good, near, SKILL_ROUND } from '../poll-samples'
import { removeTestTree } from '../remove'

type Text = Extract<AgentEvent, { type: 'text' }>

const T0 = Date.parse('2026-12-30T10:00:00Z')
const says = (text: string, messageId = 'm1', extra: Partial<Text> = {}): Text => ({ type: 'text', text, messageId, parentToolUseId: null, synthetic: false, ...extra })
const prompt = (text: string, extra: object = {}): AgentEvent => ({ type: 'prompt', text, ...extra })
const ended = (extra: object = {}): AgentEvent => ({ type: 'result', subtype: 'success', isError: false, error: null, text: null, at: T0, ...extra }) as unknown as AgentEvent
const SKILL: AgentEvent = { type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'worfy:grilling' }, parentToolUseId: null }
const after = (...events: AgentEvent[]): PollFold => events.reduce((fold, event) => pollAfter(fold, event, T0 + 1), { round: null, called: false } as PollFold)

describe('what the events of a Session leave of a round', () => {
  it('its titles and the end of its turn', () => {
    expect(after(prompt('grill me'), SKILL, says(SKILL_ROUND), ended())).toEqual({ round: { titles: ['Storage', 'Retries'], messageId: 'm1', turnEndedAt: T0 }, called: true })
    expect(after(says(SKILL_ROUND)).round?.turnEndedAt).toBeNull()
  })

  it.each<[string, AgentEvent[]]>([
    ['a turn that was interrupted', [says(SKILL_ROUND), ended({ interrupted: true })]],
    ['a turn that ended with an error', [says(SKILL_ROUND), ended({ isError: true, error: 'boom' })]],
    ['a later message of the agent', [says(SKILL_ROUND), says('I looked further, nothing is open.', 'm2'), ended()]],
    ['words of the person', [says(SKILL_ROUND), ended(), prompt('S3, and three times')]],
    ['the answers of the person', [says(SKILL_ROUND), ended(), prompt(answerText([{ n: 1, title: 'Storage', given: { kind: 'yes' } }]))]],
    ['a message that waited over a restart', [says(SKILL_ROUND), ended(), prompt('S3', { own: true, waited: true })]],
    ['a round of a Subagent', [says(SKILL_ROUND, 'm1', { parentToolUseId: 'toolu_1' }), ended()]],
    ['a round still being written', [says(SKILL_ROUND, ''), ended()]],
    ['a round in a code block', [says(`\`\`\`\n${SKILL_ROUND}\n\`\`\``), ended()]],
  ])('no round after %s', (_what, events) => {
    expect(after(...events).round).toBeNull()
  })

  it.each<[string, AgentEvent[]]>([
    ['a command, which is no answer', [prompt('/compact')]],
    ["worfy's own word", [prompt('worfy goes on with the work', { own: true })]],
    ['the end of the same message', [says('Answer in any form.')]],
    ['a turn with the report of a Subagent that failed', [ended(), ended({ isError: true, error: 'boom' })]],
  ])('it stays after %s', (_what, events) => {
    expect(after(says(SKILL_ROUND), ...events).round?.titles).toEqual(['Storage', 'Retries'])
  })

  it('the text is not kept, however long: the titles and a time', () => {
    const long = `${'What I read. '.repeat(5000)}\n\n${SKILL_ROUND}\n\n---\n\n${'More of it. '.repeat(5000)}`
    const fold = after(prompt(long), SKILL, says(long), ended())
    expect(fold.round?.titles).toEqual(['Storage', 'Retries'])
    expect(JSON.stringify(fold).length).toBeLessThan(150)
    // A Session that asks nothing leaves nothing.
    const nothing: PollFold = { round: null, called: false }
    expect([prompt(long), says('Done.'), ended()].reduce((kept, event) => pollAfter(kept, event, T0), nothing)).toBe(nothing)
  })
})

describe('what the transcript of a Session says of a round', () => {
  let dir: string
  let path: string
  let uuid = 0
  const line = (type: 'user' | 'assistant', message: object): string => `${JSON.stringify({ type, uuid: `u${++uuid}`, isSidechain: false, timestamp: new Date(T0 + uuid * 1000).toISOString(), message: { role: type, ...message } })}\n`
  const person = (text: string): string => line('user', { content: text })
  const wrote = (text: string, id = 'm1'): string => line('assistant', { id, content: [{ type: 'text', text }] })
  const skill = (): string => line('assistant', { id: 'm0', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Skill', input: { skill: 'worfy:grilling' } }] })
  const read = (content: string): string => line('user', { content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content }] })
  const write = (...lines: string[]): string => {
    writeFileSync(path, lines.join(''))
    return path
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'worfy-session-polls-'))
    path = join(dir, 'session.jsonl')
  })
  afterEach(() => removeTestTree(dir))

  it('a round is a poll once the skill was called, in the file or as worfy heard', async () => {
    expect(await showsPoll(write(person('grill me'), skill()), says(SKILL_ROUND), false)).toBe(true)
    expect(await showsPoll(write(person('grill me')), says(SKILL_ROUND), true)).toBe(true)
    expect(await showsPoll(write(person('grill me')), says(SKILL_ROUND), false)).toBe(false)
    expect(await showsPoll(null, says(SKILL_ROUND), true)).toBe(true)
    expect(await showsPoll(join(dir, 'missing.jsonl'), says(SKILL_ROUND), false)).toBe(false)
  })

  it('a round the Session read before is none, a megabyte back too', async () => {
    const filler = Array.from({ length: 300 }, () => read('x'.repeat(8000)))
    expect(await showsPoll(write(skill(), read(`# Notes\n\n${SKILL_ROUND}`), ...filler), says(SKILL_ROUND), true)).toBe(false)
    expect(await showsPoll(write(skill(), ...filler, read(`# Notes\n\n${SKILL_ROUND}`)), says(SKILL_ROUND), true)).toBe(false)
    expect(await showsPoll(write(skill(), ...filler), says(SKILL_ROUND), true)).toBe(true)
  })

  it('the message may be in the file already', async () => {
    expect(await showsPoll(write(skill(), wrote(SKILL_ROUND)), says(SKILL_ROUND), true)).toBe(true)
  })

  it('answers as the reader of the chat does, for every sample', async () => {
    const samples = [...good.map(({ text }) => ({ text, foreign: [] as string[], called: true })), ...near.map(({ text, foreign = [], skillCalled = true }) => ({ text, foreign, called: skillCalled }))]
    let shown = 0
    for (const { text, foreign, called } of samples) {
      const lines = [person('grill me'), ...(called ? [skill()] : []), ...foreign.map(read), wrote(text)]
      const chat = pollReader()(mainThreadEvents(parseTranscriptLines(lines.map((each) => each.trimEnd()))), true)
      const round = await lastRound(write(...lines))
      expect(round !== null, text).toBe([...chat.values()].some(({ state }) => state.kind === 'open'))
      if (round !== null) shown += 1
    }
    expect(shown).toBe(good.length)
  })

  it('the last message of a Session resumed asks the round, with the time it was written', async () => {
    const asked = wrote(SKILL_ROUND)
    expect(await lastRound(write(skill(), asked))).toEqual({ titles: ['Storage', 'Retries'], messageId: 'm1', turnEndedAt: Date.parse((JSON.parse(asked) as { timestamp: string }).timestamp) })
    expect(await lastRound(write(skill(), asked, person('S3')))).toBeNull()
    expect(await lastRound(write(skill(), asked, person('[Request interrupted by user]')))).toBeNull()
    expect(await lastRound(write(skill(), asked, wrote('I looked further.', 'm2')))).toBeNull()
    expect(await lastRound(write(person('hello')))).toBeNull()
    expect(await lastRound(join(dir, 'missing.jsonl'))).toBeNull()
  })
})
