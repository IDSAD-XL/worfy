// What stands on the page of a chat (src/data/chat-lines.ts): the events folded by the rules of worfy, and what a phone shows in
// another way than a window does: a round of questions as one line, the steps of a turn as a few icons and a count.
import { describe, expect, it } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { type ChatLine, chatLines, type ChatParts, ICONS_MAX, plainOf } from '../src/data/chat-lines'

const NOW = 1_790_000_000_000
let clock = 0
const at = <E extends AgentEvent>(event: E): E => ({ ...event, at: NOW + (clock += 1_000) })
const me = (text: string, over: object = {}): AgentEvent => at({ type: 'notice', kind: 'user', text, ...over } as AgentEvent)
const says = (text: string, messageId = `m${clock}`): AgentEvent => at({ type: 'text', text, messageId, parentToolUseId: null, synthetic: false })
const calls = (id: string, name: string, input: object = {}): AgentEvent => at({ type: 'tool_use', id, name, input, parentToolUseId: null })
const gives = (id: string, content = 'ok', isError = false): AgentEvent => at({ type: 'tool_result', toolUseId: id, content, isError, parentToolUseId: null })
const result = (over: object = {}): AgentEvent => at({ type: 'result', subtype: 'success', isError: false, error: null, text: null, costUsd: 0, durationMs: 1, numTurns: 1, usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, terminalReason: null, interrupted: false, ...over })
const parts = (events: AgentEvent[], over: Partial<ChatParts> = {}): ChatParts => ({ events, first: 0, whole: true, turn: false, asking: new Set(), queue: { items: [], paused: false }, sent: null, ...over })
const linesOf = (events: AgentEvent[], over: Partial<ChatParts> = {}): readonly ChatLine[] => chatLines()(parts(events, over)).lines

const ROUND = 'Two things first.\n\n\u2753 **Q1** - **Which list comes first**: the open or the closed one?\n\n\u27a1\ufe0f The open one.\n\n---\n\n\u2753 **Q2** - **Names**: is a name shown?\n\n\u27a1\ufe0f Yes.'

describe('the lines of a chat', () => {
  it('a turn: what the person said, the steps with their time, the answer', () => {
    const events = [me('Sort the list', { attachments: [{ kind: 'file', name: 'list.csv', ext: 'csv' }] }), calls('t1', 'Read', { file_path: 'list.ts' }), gives('t1'), calls('t2', 'Bash', { command: 'npm test' }), gives('t2', '3 failed', true), says('Sorted.'), result()]
    const [first, steps, answer, ...rest] = linesOf(events)
    expect(first).toMatchObject({ kind: 'me', text: 'Sort the list', files: 'list.csv', state: '' })
    expect(steps).toMatchObject({
      kind: 'steps',
      words: '2 steps, 3 s',
      label: '2 steps: 1 read, 1 terminal, 1 failed, 3 s',
      running: false,
      icons: [{ kind: 'read', failed: false }, { kind: 'terminal', failed: true }],
      steps: [{ name: 'Read', detail: 'list.ts', state: 'done', error: '' }, { name: 'Bash', detail: 'npm test', state: 'error', error: '3 failed' }],
    })
    expect(answer).toMatchObject({ kind: 'text', text: 'Sorted.', streaming: false })
    expect(rest).toEqual([])
  })

  it('a turn that runs says what goes on, and a step without an answer runs only then', () => {
    const events = [me('Test it'), calls('t1', 'Bash', { command: 'npm test' })]
    const running = chatLines()(parts(events, { turn: true }))
    expect(running.lines[1]).toMatchObject({ words: '1 step', running: true })
    expect(running.now).toEqual({ text: 'Running npm test', since: events[1]!.at })
    const over = chatLines()(parts(events))
    expect(over.lines[1]).toMatchObject({ running: false })
    expect(over.now).toBeNull()
  })

  it('has icons for the last of many steps', () => {
    const names = ['Read', 'Bash', 'Grep', 'Edit', 'WebFetch', 'Read', 'Bash', 'Grep', 'Edit', 'WebFetch', 'Skill']
    const [line] = linesOf(names.flatMap((name, n) => [calls(`t${n}`, name), gives(`t${n}`)]))
    expect(line).toMatchObject({ kind: 'steps', label: '11 steps: 2 read, 2 terminal, 2 search, 2 edit, 2 web, 1 skill, 21 s' })
    expect(line?.kind === 'steps' && line.icons.map(({ kind }) => kind)).toEqual(['edit', 'web', 'read', 'terminal', 'search', 'edit', 'web', 'skill'])
    expect(ICONS_MAX).toBe(8)
  })

  it('a round of questions that waits is one line between the words around it; an answered one is what was written', () => {
    const skill = calls('s', 'Skill', { skill: 'grilling' })
    const open = [me('Ask me'), skill, gives('s'), says(ROUND, 'round')]
    expect(linesOf(open).slice(2)).toMatchObject([{ kind: 'text', text: expect.stringContaining('Two things first.') }, { kind: 'poll', questions: 2 }])
    const answered = linesOf([...open, me('Answers to your questions (2 of 2):\n\nQ1. Which list comes first: yes, as you advise\nQ2. Names: yes, as you advise')])
    expect(answered.some(({ kind }) => kind === 'poll')).toBe(false)
    expect(answered).toContainEqual(expect.objectContaining({ kind: 'text', text: ROUND }))
  })

  it('a question that was answered stands with its answer; one that waits now has a row of its own on the page', () => {
    const input = { questions: [{ question: 'Which build?', header: 'Build', options: [{ label: 'The last one' }, { label: 'The one before' }] }] }
    const asked = [me('Build it'), calls('q', 'AskUserQuestion', input)]
    expect(linesOf([...asked, gives('q', 'Your questions have been answered: "Which build?"="The last one".')]).at(-1)).toMatchObject({ kind: 'answered', answers: [{ question: 'Which build?', answer: 'The last one' }] })
    // One of a round that got none keeps its place, with a dash, as in the window.
    const two = { questions: [...input.questions, { question: 'Which name?', header: 'Name', options: [{ label: 'The short one' }, { label: 'The long one' }] }] }
    expect(linesOf([calls('q', 'AskUserQuestion', two), gives('q', 'Your questions have been answered: "Which name?"="The short one".')]).at(-1)).toMatchObject({
      answers: [
        { question: 'Which build?', answer: '\u2014' },
        { question: 'Which name?', answer: 'The short one' },
      ],
    })
    expect(linesOf(asked, { asking: new Set(['q']), turn: true })).toHaveLength(1)
    expect(linesOf([...asked, gives('q', 'The user declined', true)]).at(-1)).toMatchObject({ kind: 'note', text: 'Asked a question, and got no answer' })
  })

  it('each has its bare words, for a page that could not draw it', () => {
    const key = 'a'
    const [step, at] = [{ key, kind: 'read', name: 'Read', detail: '', state: 'done', error: '' } as const, null]
    const all: ChatLine[] = [
      { key, kind: 'me', at, text: 'Sort it', files: '', state: '' },
      { key, kind: 'steps', at, icons: [], words: '1 step', label: '1 step: 1 read', running: false, steps: [step] },
      { key, kind: 'agent', name: 'Look', line: 'Reading a.ts', state: 'works' },
      { key, kind: 'agent', name: 'Look', line: '', state: 'done' },
      { key, kind: 'answered', at, answers: [{ question: 'Which?', answer: 'The last' }] },
      { key, kind: 'poll', questions: 1 },
      { key, kind: 'poll', questions: 2 },
    ]
    expect(all.map(plainOf)).toEqual(['Sort it', '1 step: 1 read', 'Look: Reading a.ts', 'Look', 'Which? The last', '1 question', '2 questions'])
  })

  it('a Subagent: what it does now, and how it ended', () => {
    const start = [calls('a', 'Agent', { description: 'Look for the sort' }), at({ type: 'subagent', phase: 'started', taskId: 'a1', toolUseId: 'a', description: 'Look for the sort', subagentType: null, status: null, summary: null } as unknown as AgentEvent)]
    const steps = { a: [at({ type: 'tool_use', id: 'x', name: 'Read', input: { file_path: 'sort.ts' }, parentToolUseId: 'a' } as AgentEvent)] }
    expect(linesOf(start, { turn: true, subagents: steps })).toEqual([{ key: 'e0', kind: 'agent', name: 'Look for the sort', line: 'Reading sort.ts', state: 'works' }])
    const end = (status: string, summary: string): AgentEvent => at({ type: 'subagent', phase: 'finished', taskId: 'a1', toolUseId: 'a', description: null, subagentType: null, status, summary } as unknown as AgentEvent)
    expect(linesOf([...start, end('completed', 'Found it')])).toMatchObject([{ state: 'done', line: '' }])
    expect(linesOf([...start, end('failed', 'No such file')])).toMatchObject([{ state: 'failed', line: 'No such file' }])
  })

  it('the end of a turn is said when it was no good one', () => {
    expect(linesOf([says('Half'), result({ interrupted: true })]).at(-1)).toMatchObject({ kind: 'note', text: 'Interrupted', failed: false })
    expect(linesOf([says('Half'), result({ isError: true, error: 'The limit is reached' })]).at(-1)).toMatchObject({ kind: 'note', text: 'The limit is reached', failed: true })
    expect(linesOf([at({ type: 'state', state: 'error', error: 'The process ended' })])).toMatchObject([{ kind: 'note', text: 'The process ended', failed: true }])
  })

  it('after the last event: what is queued by the person, held or not, and what is on its way', () => {
    const items = [{ id: 'q1', text: 'Then the names' }, { id: 'q2', text: 'of worfy', own: true as const }]
    const sent = { text: 'And the dates', at: 5, state: 'unknown' as const }
    expect(linesOf([says('Hm')], { queue: { items, paused: false }, sent }).slice(1)).toEqual([
      { key: 'queue-q1', kind: 'me', at: null, text: 'Then the names', files: '', state: 'queued' },
      { key: 'sent', kind: 'me', at: 5, text: 'And the dates', files: '', state: 'unknown' },
    ])
    expect(linesOf([], { queue: { items, paused: true } })).toMatchObject([{ state: 'held' }])
  })

  it('a line that did not change is the same object, also when older ones come above it', () => {
    const read = chatLines()
    const events = [me('Sort the list'), calls('t1', 'Read'), gives('t1'), says('Sorted.')]
    const { lines } = read(parts(events, { first: 10 }))
    expect(read(parts([...events], { first: 10 })).lines).toBe(lines)
    const more = read(parts([...events, says('And more.')], { first: 10 })).lines
    expect(more.slice(0, 3).map((line, n) => line === lines[n])).toEqual([true, true, true])
    // «Load earlier» puts older events before the first: the places go below zero.
    const older = Array.from({ length: 12 }, (_, n) => says(`Older ${n}`, `old${n}`))
    const all = read(parts([...older, ...events], { first: -2 })).lines
    expect(all.slice(-3).map((line, n) => line === more[n])).toEqual([true, true, true])
    expect(new Set(all.map(({ key }) => key)).size).toBe(all.length)
  })

  it('the line of steps a chat begins with stays the same line when older steps come before them', () => {
    const read = chatLines()
    const events = [calls('t2', 'Bash'), gives('t2'), says('Sorted.')]
    const { lines } = read(parts(events, { first: 10, whole: false }))
    const older = [me('Sort the list'), calls('t1', 'Read'), gives('t1')]
    const all = read(parts([...older, ...events], { first: 7 })).lines
    expect(all.map(({ kind }) => kind)).toEqual(['me', 'steps', 'text'])
    expect(all[1]).toMatchObject({ key: lines[0]!.key, steps: [{ name: 'Read' }, { name: 'Bash' }] })
    // And also later.
    expect(read(parts([...older, ...events, says('And more.')], { first: 7 })).lines[1]).toBe(all[1])
  })
})
