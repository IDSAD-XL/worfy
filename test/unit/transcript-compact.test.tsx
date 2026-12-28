// «Compact» and «Detailed» of the Session view (worfy-polish ticket 559). Compact, how every Session opens: what the agent
// did between two messages — thinking, tool calls, hooks, what Claude Code added — is one line of icons; a step that failed
// says so under it without a click; a click, the keyboard and «Show in Transcript» open a step; while the turn runs the
// line says what goes on now. Messages, cards of Subagents, permission requests and the end of a turn keep their rows.
// Detailed: a row for each, as before. The choice is kept per Session in the window's localStorage
// (src/renderer/session/transcript-view.ts), under the name of the switch «Hide tools» it replaced: who hid the tools
// gets Compact.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DetailedButton } from '../../src/renderer/session/DetailedButton'
import { foldTranscript, rowOrder } from '../../src/renderer/session/fold'
import { acceptAgentEvent } from '../../src/renderer/session/store'
import { Transcript } from '../../src/renderer/session/Transcript'
import { extensionTypes, findItems, rowMatches } from '../../src/renderer/session/transcript-find'
import { detailedKey, detailedRenamed, useDetailed, useSessionDetailed } from '../../src/renderer/session/transcript-view'
import { compactRows, type TranscriptRow } from '../../src/renderer/session/work-rows'

const T0 = Date.parse('2026-12-28T06:51:00.000Z')
/** `events` one second apart. */
const timed = (...events: AgentEvent[]): AgentEvent[] => events.map((event, at) => ({ ...event, at: T0 + at * 1000 }))

const toolUse = (id: string, name: string, input: unknown = {}): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: null })
const toolResult = (toolUseId: string, content = 'ok', isError = false): AgentEvent => ({ type: 'tool_result', toolUseId, content, isError, parentToolUseId: null })
const text = (value: string): AgentEvent => ({ type: 'text', text: value, messageId: `m-${value}`, parentToolUseId: null, synthetic: false })
const thinking = (value = 'Let me think'): AgentEvent => ({ type: 'thinking', text: value, messageId: `m-${value}`, parentToolUseId: null })
const added: AgentEvent = { type: 'notice', kind: 'synthetic', text: 'a reminder' }
const hook = (hookEvent: string, more: Partial<Extract<AgentEvent, { type: 'hook' }>> = {}): AgentEvent => ({ type: 'hook', hookEvent, hookName: `${hookEvent}:name`, exitCode: 0, outcome: 'success', stdout: '', stderr: '', ...more })
const agent = (id: string): AgentEvent[] => [toolUse(id, 'Agent', { description: `Review ${id}` }), { type: 'subagent', phase: 'started', taskId: `task-${id}`, toolUseId: id, description: `Review ${id}`, subagentType: 'worfy:reviewer', status: null, summary: null }]
const turnEnd: AgentEvent = {
  type: 'result',
  subtype: 'success',
  isError: false,
  error: null,
  text: 'Done',
  costUsd: 0,
  durationMs: 9700,
  numTurns: 1,
  usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
  terminalReason: 'completed',
  interrupted: false,
}

/** The rows of `events` in Compact, each in a word; a line with the kinds of its steps. */
const rowsOf = (events: readonly AgentEvent[]): TranscriptRow[] => compactRows(foldTranscript(events, extensionTypes))
const stepWord = (part: Extract<TranscriptRow, { kind: 'work' }>['parts'][number]): string => part.call?.id ?? (part.item?.kind === 'hook' ? part.item.event.hookEvent : part.item!.kind)
const words = (events: readonly AgentEvent[]): string[] =>
  rowsOf(events).map((row) => (row.kind === 'work' ? `work: ${row.parts.map(stepWord).join(' ')}` : row.kind === 'tools' ? `cards: ${row.calls.map((call) => call.id).join(' ')}` : row.kind))

/** Four calls: two that succeeded, one with an error, one with no result yet. */
const run: AgentEvent[] = timed(
  toolUse('t1', 'Bash', { command: 'pnpm lint' }),
  toolResult('t1'),
  toolUse('t2', 'Read', { file_path: 'spec.md' }),
  toolResult('t2'),
  toolUse('t3', 'Edit', { file_path: 'fold.ts' }),
  toolResult('t3', 'old_string not found\nin fold.ts', true),
  toolUse('t4', 'Grep', { pattern: 'compact' }),
)

const icons = () => screen.queryAllByTestId('work-step')
const iconNames = () => icons().map((icon) => icon.getAttribute('aria-label'))
const errors = () => screen.queryAllByTestId('work-error').map((line) => line.textContent)
const calls = () => screen.queryAllByTestId('tool-call')
const callNames = () => calls().map((each) => each.getAttribute('data-tool'))
const strips = () => screen.queryAllByTestId('work-strip')

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// The frame of a call and its hooks (worfy-polish ticket 579): whose hook it is, by what the events say.
describe('the calls a hook ran for', () => {
  /** Each hook of `events` with the ids of its calls; '-' for a hook of none that is known. */
  const owners = (events: readonly AgentEvent[]): string[] => {
    const items = foldTranscript(timed(...events), extensionTypes)
    const ids = new Map(items.flatMap((item) => (item.kind === 'tools' ? item.calls.map((call): [string, string] => [call.key, call.id]) : [])))
    return items.flatMap((item) => (item.kind === 'hook' ? [`${item.event.hookEvent} ${item.calls?.map((key) => ids.get(key)).join('+') ?? '-'}`] : []))
  }
  const call = (id: string, name: string, messageId?: string): AgentEvent => ({ type: 'tool_use', id, name, input: {}, parentToolUseId: null, ...(messageId === undefined ? {} : { messageId }) })
  const of = (hookEvent: string, tool: string, more: Parameters<typeof hook>[1] = {}): AgentEvent => hook(hookEvent, { hookName: `${hookEvent}:${tool}`, ...more })

  it('a live hook names its tool: the call of that tool that is open, whether its result came before the hook or after', () => {
    expect(owners([call('t1', 'Bash', 'm1'), of('PreToolUse', 'Bash'), toolResult('t1'), of('PostToolUse', 'Bash')])).toEqual(['PreToolUse t1', 'PostToolUse t1'])
    expect(owners([call('t1', 'Bash', 'm1'), of('PostToolUse', 'Bash'), toolResult('t1'), call('t2', 'Bash', 'm2'), of('PreToolUse', 'Bash'), of('PostToolUseFailure', 'Bash')])).toEqual(['PostToolUse t1', 'PreToolUse t2', 'PostToolUseFailure t2'])
    // Without the ids of the answers a call after a result is of the next one.
    expect(owners([call('t1', 'Bash'), toolResult('t1'), call('t2', 'Bash'), of('PostToolUse', 'Bash')])).toEqual(['PostToolUse t2'])
  })

  it('of calls made at once, the one of its tool; with several of that tool, all of them, and before a call only those not answered', () => {
    expect(owners([call('t1', 'Bash', 'm1'), call('t2', 'Read', 'm1'), of('PreToolUse', 'Read'), of('PreToolUse', 'Bash')])).toEqual(['PreToolUse t2', 'PreToolUse t1'])
    expect(owners([call('t1', 'Bash', 'm1'), call('t2', 'Bash', 'm1'), of('PreToolUse', 'Bash'), toolResult('t1'), of('PreToolUse', 'Bash'), of('PostToolUse', 'Bash')])).toEqual(['PreToolUse t1+t2', 'PreToolUse t2', 'PostToolUse t1+t2'])
  })

  it('nobody guesses: a hook of no call, one that names no tool or a tool not called, one that came while a Subagent worked', () => {
    const [started, ended] = (['started', 'finished'] as const).map((phase): AgentEvent => ({ type: 'subagent', phase, taskId: 'k1', toolUseId: 'a1', description: null, subagentType: null, status: null, summary: null, taskType: phase === 'started' ? 'local_agent' : null }))
    expect(owners([call('t1', 'Bash', 'm1'), hook('SessionStart', { hookName: 'SessionStart:Bash' }), hook('Stop'), of('PreToolUse', 'Read'), hook('PreToolUse', { hookName: 'guard.mjs' }), hook('PreToolUse', { hookName: 'preToolUse:0:/hooks.json' })])).toEqual(['SessionStart -', 'Stop -', 'PreToolUse -', 'PreToolUse -', 'PreToolUse -'])
    expect(owners([started!, call('t1', 'Bash', 'm1'), of('PreToolUse', 'Bash'), ended!, of('PostToolUse', 'Bash')])).toEqual(['PreToolUse -', 'PostToolUse t1'])
    // A command in the background is no Subagent, nor is a task that works for nobody.
    expect(owners([{ ...started!, ambient: true } as AgentEvent, call('t1', 'Bash', 'm1'), of('PreToolUse', 'Bash')])).toEqual(['PreToolUse t1'])
    expect(owners([call('t1', 'Bash', 'm1'), { ...started!, toolUseId: 't1', taskType: 'local_bash' } as AgentEvent, of('PostToolUse', 'Bash')])).toEqual(['PostToolUse t1'])
  })

  it('a hook read from a file names its call', () => {
    const named = (toolUseId: string): AgentEvent => hook('PreToolUse', { hookName: 'guard.mjs', toolUseId })
    expect(owners([call('t1', 'Bash', 'm1'), call('t2', 'Bash', 'm1'), named('t2'), named('gone')])).toEqual(['PreToolUse t2', 'PreToolUse -'])
  })

  it('of three calls made at once the one without a hook stands beside the frame, live and read from a file', () => {
    const calls = [call('t1', 'Bash', 'm1'), call('t2', 'Bash', 'm1'), call('t3', 'Read', 'm1')]
    const answers = ['t1', 't2', 't3'].map((id) => toolResult(id))
    const live = [...calls, of('PreToolUse', 'Bash'), of('PreToolUse', 'Bash'), ...answers, of('PostToolUse', 'Bash'), of('PostToolUse', 'Bash')]
    const file = [...calls, ...['t1', 't2'].map((toolUseId) => hook('PreToolUse', { hookName: 'guard.mjs', toolUseId })), ...answers, ...['t1', 't2'].map((toolUseId) => hook('PostToolUse', { hookName: 'lint.mjs', toolUseId }))]
    for (const events of [live, file]) {
      render(<Transcript events={timed(...events)} compact />)
      const frame = screen.getByRole('group', { name: '2 terminal steps with 4 hooks' })
      expect(within(frame).getAllByTestId('work-step').map((icon) => `${icon.dataset['kind']}${icon.textContent}`)).toEqual(['terminal×2', 'hook×4'])
      expect(frame.contains(screen.getByRole('button', { name: 'Read' }))).toBe(false)
      cleanup()
    }
  })

  it('in the chat: the call, with its hooks before and after it, in a frame', () => {
    render(<Transcript events={timed(call('t1', 'Edit', 'm1'), of('PreToolUse', 'Edit', { stdout: 'a' }), toolResult('t1'), of('PostToolUse', 'Edit', { stdout: 'b' }), hook('Stop'))} compact />)
    expect(within(screen.getByRole('group', { name: 'Edit with 2 hooks' })).getAllByTestId('work-step').map((icon) => icon.dataset['kind'])).toEqual(['hook', 'edit', 'hook'])
    expect(icons()).toHaveLength(4)
  })
})

// The API sends a block of thinking without its text to who did not ask for it (worfy-polish ticket 579).
describe('thinking without a text', () => {
  const events = timed(text('a'), { type: 'delta', kind: 'thinking', text: '', parentToolUseId: null }, thinking(''), toolUse('t1', 'Bash'), toolResult('t1'), thinking(' \n'), toolUse('t2', 'Read'), toolResult('t2'))

  it('is no icon and no step in Compact, no row in Detailed, and parts no calls', () => {
    expect(words(events)).toEqual(['text', 'work: t1 t2'])
    expect(foldTranscript(events, extensionTypes).map((item) => (item.kind === 'tools' ? item.calls.length : item.kind))).toEqual(['text', 2])
    render(<Transcript events={events} compact />)
    expect(screen.getByTestId('work-meta').textContent).toContain('2 steps')
  })

  it('takes away the row of what was streamed of it; one with a text stays', () => {
    const streamed: AgentEvent = { type: 'delta', kind: 'thinking', text: 'Let', parentToolUseId: null }
    expect(words(timed(streamed, thinking(''), toolUse('t1', 'Bash')))).toEqual(['work: t1'])
    expect(words(timed(streamed, thinking('Let me see'), toolUse('t1', 'Bash')))).toEqual(['work: thinking t1'])
    expect(words(timed(streamed))).toEqual(['work: thinking'])
  })

  it('find goes over it: the matches are those of the thinking that has a text', () => {
    const items = findItems(timed(thinking(''), toolUse('t1', 'Bash'), thinking('The niche looks small')), 0, false, true)
    expect(rowMatches(items, 'niche')).toEqual([{ row: 'e1', part: 'e2:thinking', occurrence: 0, reveal: 'step:e2' }])
  })
})

describe('the rows of Compact', () => {
  it('eleven steps between the end of a turn and the next words — hooks, texts of Claude Code, thinking, calls — are one line', () => {
    const start = hook('SessionStart')
    const events = timed(text('Built.'), turnEnd, start, start, start, added, start, start, start, added, thinking(), toolUse('t1', 'Bash'), toolResult('t1'), toolUse('t2', 'Bash'), toolResult('t2'), text('Two commits.'))
    expect(words(events)).toEqual(['text', 'result', `work: ${'SessionStart '.repeat(3)}notice ${'SessionStart '.repeat(3)}notice thinking t1 t2`, 'text'])
    const line = rowsOf(events)[2]!
    // Its time is the first step's; it took from that step to the last result.
    expect(line).toMatchObject({ kind: 'work', key: 'e2', at: T0 + 2000, from: T0 + 2000, to: T0 + 14_000 })
  })

  it('messages, permission requests, a compaction and the end of a turn end a line; an empty one is never made', () => {
    const request: AgentEvent = {
      type: 'permission_request',
      requestId: 'req-1',
      toolName: 'Bash',
      toolUseId: 't1',
      input: { command: 'git push' },
      title: null,
      description: null,
      blockedPath: null,
      subject: 'Bash',
      options: [{ id: 'allow', label: 'Allow', kind: 'allow' }],
      suggestions: [],
    }
    expect(words(timed({ type: 'notice', kind: 'user', text: 'Go' }, thinking(), toolUse('t1', 'Bash'), request, toolResult('t1'), toolUse('t2', 'Read'), text('a'), text('b'), turnEnd))).toEqual(['prompt', 'work: thinking t1', 'extension', 'work: t2', 'text', 'text', 'result'])
  })

  it('nothing goes past a message: a hook after it starts a line of its own, a card after it a row of its own', () => {
    expect(words(timed(toolUse('t1', 'Bash'), text('a'), hook('SessionStart'), text('b')))).toEqual(['work: t1', 'text', 'work: SessionStart', 'text'])
    expect(words(timed(...agent('a1'), text('a'), ...agent('a2')))).toEqual(['cards: a1', 'text', 'cards: a2'])
  })

  it('cards of Subagents stand together: hooks that went well and texts of Claude Code between them go into the line before', () => {
    const started = hook('SubagentStart')
    expect(words(timed(text('a'), toolUse('t1', 'Bash'), ...agent('a1'), started, ...agent('a2'), started, added, ...agent('a3'), hook('SubagentStop'), text('b')))).toEqual(['text', 'work: t1 SubagentStart SubagentStart notice SubagentStop', 'cards: a1 a2 a3', 'text'])
    // With no line before them, such steps wait for the line after; they never part the cards.
    expect(words(timed(text('a'), ...agent('a1'), started, ...agent('a2'), toolUse('t1', 'Bash')))).toEqual(['text', 'cards: a1 a2', 'work: SubagentStart t1'])
  })

  it('a step that says something parts the cards: a call of the agent, a hook that failed', () => {
    expect(words(timed(...agent('a1'), toolUse('t1', 'Bash'), ...agent('a2')))).toEqual(['cards: a1', 'work: t1', 'cards: a2'])
    expect(words(timed(toolUse('t1', 'Bash'), ...agent('a1'), hook('SubagentStart', { outcome: 'blocked', exitCode: 2 }), ...agent('a2')))).toEqual(['work: t1', 'cards: a1', 'work: SubagentStart', 'cards: a2'])
  })

  it('a command that runs in the background is a step; a call that started a Subagent under another name is a card', () => {
    const task = (id: string, taskType: string): AgentEvent => ({ type: 'subagent', phase: 'started', taskId: `task-${id}`, toolUseId: id, description: 'd', subagentType: null, status: null, summary: null, taskType })
    expect(words(timed(toolUse('t1', 'Bash'), task('t1', 'local_bash'), toolUse('t2', 'Workflow'), task('t2', 'local_workflow')))).toEqual(['work: t1', 'cards: t2'])
  })

  it('the call that asked a question is a step beside its question card, and a row of its own where there is no card (a transcript read from a file)', () => {
    const card: AgentEvent = { type: 'question_request', requestId: 'q-1', toolUseId: 't1', questions: [{ question: 'Which?', header: 'Way', options: [{ label: 'a', description: '', preview: null }, { label: 'b', description: '', preview: null }], multiSelect: false }] }
    const events = timed(thinking(), toolUse('t1', 'AskUserQuestion'), card, toolResult('t1'), toolUse('t2', 'Read'))
    expect(words(events)).toEqual(['work: thinking t1', 'extension', 'work: t2'])
    expect(words(events.filter((event) => event.type !== 'question_request'))).toEqual(['work: thinking', 'cards: t1', 'work: t2'])
  })

  it('a key belongs to the first event of its row, grows down the transcript, and stays as steps come', () => {
    const events = timed(text('a'), thinking(), toolUse('t1', 'Bash'), ...agent('a1'), hook('SubagentStart'), toolResult('t1'), toolUse('t2', 'Read'), text('b'), toolUse('t3', 'Read'), turnEnd)
    const whole = rowsOf(events)
    const orders = whole.map((row) => rowOrder(row.key))
    expect(orders).toEqual([...orders].sort((a, b) => a - b))
    expect(new Set(orders).size).toBe(orders.length)
    for (let count = 1; count <= events.length; count += 1) {
      const part = rowsOf(events.slice(0, count))
      expect(part.map((row) => [row.kind, row.key])).toEqual(whole.slice(0, part.length).map((row) => [row.kind, row.key]))
    }
  })

  it('a Product Session’s chat has no such row', () => {
    expect(findItems(timed(text('a'), thinking(), toolUse('t1', 'Bash')), 0, true, true).map((row) => row.kind)).toEqual(['text'])
  })
})

describe('the Transcript in Compact', () => {
  it('draws the calls as icons with no row of their own; the failed one says why without a click', () => {
    render(<Transcript events={run} compact />)
    expect(strips()).toHaveLength(1)
    expect(iconNames()).toEqual(['Bash', 'Read', 'Edit, failed', 'Grep'])
    expect(calls()).toEqual([])
    expect(errors()).toEqual(['Editold_string not found · in fold.ts'])
    expect(icons()[0]!.getAttribute('data-kit-hint')).toBe('Bash: pnpm lint · 1 s')
    expect(screen.getByTestId('work-meta').textContent).toBe('4 steps · 5 s')
  })

  it('a hook that blocked, one that failed and a background command that failed say so without a click', () => {
    const failedTask: AgentEvent = { type: 'subagent', phase: 'finished', taskId: 'task-t1', toolUseId: 't1', description: null, subagentType: null, status: 'failed', summary: 'pnpm build exited with 2' }
    render(<Transcript events={timed(hook('PreToolUse', { exitCode: 2, outcome: 'blocked', stderr: 'Refused: main is protected\n' }), hook('Stop', { exitCode: null, outcome: 'error' }), hook('Stop'), toolUse('t1', 'Bash'), failedTask)} compact />)
    expect(errors()).toEqual(['PreToolUse hookexit 2: Refused: main is protected', 'Stop hookerror', 'Bashpnpm build exited with 2'])
    expect(icons().map((icon) => icon.dataset['failed'])).toEqual(['true', undefined, 'true'])
  })

  it('a hook that blocked or stopped the agent by its JSON answer, exit code 0, says so with its reason; another answer is quiet', () => {
    const answer = (value: unknown): Parameters<typeof hook>[1] => ({ stdout: typeof value === 'string' ? value : `${JSON.stringify(value)}\n` })
    const said = (events: AgentEvent[]) => {
      render(<Transcript events={timed(...events)} compact />)
      const lines = errors()
      cleanup()
      return lines
    }
    expect(said([hook('Stop', answer({ decision: 'block', reason: 'Lint fails:\nfold.ts' }))])).toEqual(['Stop hookblocked: Lint fails: · fold.ts'])
    expect(said([hook('PostToolUse', answer({ continue: false, stopReason: 'Out of budget' }))])).toEqual(['PostToolUse hookblocked: Out of budget'])
    expect(said([hook('Stop', answer({ continue: false }))])).toEqual(['Stop hookblocked'])
    expect(said([hook('Stop', answer({ decision: 'approve' })), hook('SessionStart', answer({ continue: true })), hook('Stop', answer('{ not JSON')), hook('Stop', answer('null'))])).toEqual([])
  })

  it('a click on an icon opens the step as Detailed draws it, with its content; the chevron opens every step', () => {
    render(<Transcript events={run} compact />)
    fireEvent.click(icons()[0]!)
    expect(callNames()).toEqual(['Bash'])
    expect(within(calls()[0]!).getByTestId('tool-ok')).toBeTruthy()
    expect(within(calls()[0]!).getByRole('button', { expanded: true })).toBeTruthy()
    fireEvent.click(icons()[0]!)
    expect(calls()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Show every step' }))
    expect(callNames()).toEqual(['Bash', 'Read', 'Edit', 'Grep'])
    expect(calls().every((call) => within(call).queryByRole('button', { expanded: true }) === null)).toBe(true)
    // The errors are in the open rows now.
    expect(errors()).toEqual([])
  })

  it('an open line stays open while the turn adds steps to it', () => {
    const { rerender } = render(<Transcript events={run.slice(0, 2)} compact />)
    fireEvent.click(screen.getByRole('button', { name: 'Show every step' }))
    rerender(<Transcript events={run} compact />)
    expect(callNames()).toEqual(['Bash', 'Read', 'Edit', 'Grep'])
  })

  it('leaves Subagent, permission request and message rows as they are in Detailed', () => {
    const others: AgentEvent[] = timed(
      text('before'),
      { type: 'subagent', phase: 'started', taskId: 'task-1', toolUseId: null, description: 'Scout the code', subagentType: 'worfy:scout', status: null, summary: null },
      thinking(),
      ...agent('a1'),
      { type: 'permission_request', requestId: 'req-1', toolName: 'Bash', toolUseId: 'toolu_9', input: { command: 'git push' }, title: null, description: 'Push the branch', blockedPath: null, subject: 'Bash', options: [{ id: 'allow', label: 'Allow', kind: 'allow' }, { id: 'deny', label: 'Deny', kind: 'deny' }], suggestions: [] },
      text('after'),
      turnEnd,
    )
    const rows = () => ['transcript-subagent', 'tool-call', 'permission-card', 'transcript-text', 'transcript-result'].map((id) => [id, screen.queryAllByTestId(id).map((row) => row.textContent)])
    render(<Transcript events={others} />)
    const detailed = rows()
    expect(strips()).toEqual([])
    cleanup()
    render(<Transcript events={others} compact />)
    expect(rows()).toEqual(detailed)
    expect(detailed.filter(([, texts]) => texts!.length > 0).length).toBeGreaterThanOrEqual(4)
    expect(iconNames()).toEqual(['Thinking'])
  })

  // worfy-agent-turn ticket 05: «Show in Transcript» of the Sequence view brings the row of a call into view.
  it('«Show in Transcript» opens the call in its line, once per request, and brings the card of a call that started a Subagent', () => {
    const onJump = vi.fn()
    const { rerender } = render(<Transcript events={run} compact jump={{ seq: -1, toolUseId: 't2' }} onJump={onJump} />)
    expect(onJump).toHaveBeenCalledTimes(1)
    const [row, jump] = onJump.mock.calls[0] as [HTMLElement, unknown]
    expect(jump).toEqual({ seq: -1, toolUseId: 't2' })
    // What the Session view lights: the step, not the whole line.
    expect(row.dataset['step']).toBe('e2')
    expect(within(row).getByTestId('tool-call').getAttribute('data-tool')).toBe('Read')
    expect(callNames()).toEqual(['Read'])
    fireEvent.click(icons()[1]!)
    rerender(<Transcript events={run} compact jump={{ seq: -1, toolUseId: 't2' }} onJump={onJump} />)
    expect(onJump).toHaveBeenCalledTimes(1)
    expect(calls()).toEqual([])
    // Asked for again, it opens again.
    rerender(<Transcript events={run} compact jump={{ seq: -2, toolUseId: 't2' }} onJump={onJump} />)
    expect(callNames()).toEqual(['Read'])
    cleanup()
    render(<Transcript events={timed(text('a'), toolUse('t1', 'Bash'), ...agent('a1'))} compact jump={{ seq: -3, toolUseId: 'a1' }} onJump={onJump} />)
    expect(within(onJump.mock.calls.at(-1)?.[0] as HTMLElement).getByTestId('tool-call').getAttribute('data-tool')).toBe('Agent')
    // A call the events do not hold: nothing to bring.
    const before = onJump.mock.calls.length
    cleanup()
    render(<Transcript events={run} compact jump={{ seq: -4, toolUseId: 'gone' }} onJump={onJump} />)
    expect(onJump).toHaveBeenCalledTimes(before)
  })

  it('«Show in Transcript» of one of twenty commands under one icon opens that one with its content; a click on the icon closes it, one more opens all', () => {
    const commands = timed(...Array.from({ length: 20 }, (_, at) => [toolUse(`t${at}`, 'Bash', { command: `echo ${at}` }), toolResult(`t${at}`, `said ${at}`)]).flat())
    const onJump = vi.fn()
    render(<Transcript events={commands} compact jump={{ seq: -1, toolUseId: 't7' }} onJump={onJump} />)
    expect(icons()).toHaveLength(1)
    expect(icons()[0]!.getAttribute('aria-expanded')).toBe('true')
    expect(calls()).toHaveLength(1)
    expect(calls()[0]!.textContent).toContain('said 7')
    expect((onJump.mock.calls[0]![0] as HTMLElement).textContent).toContain('echo 7')
    fireEvent.click(icons()[0]!)
    expect(calls()).toEqual([])
    fireEvent.click(icons()[0]!)
    expect(calls()).toHaveLength(20)
  })

  it('«Show in Transcript» into a line with every step open keeps them and brings the one', () => {
    const onJump = vi.fn()
    const { rerender } = render(<Transcript events={run} compact onJump={onJump} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show every step' }))
    rerender(<Transcript events={run} compact jump={{ seq: -1, toolUseId: 't2' }} onJump={onJump} />)
    expect(callNames()).toEqual(['Bash', 'Read', 'Edit', 'Grep'])
    expect((onJump.mock.calls[0]![0] as HTMLElement).dataset['step']).toBe('e2')
  })

  it('draws a row for each step in Detailed', () => {
    render(<Transcript events={run} />)
    expect(strips()).toEqual([])
    expect(callNames()).toEqual(['Bash', 'Read', 'Edit', 'Grep'])
  })

  it('a long transcript whose rows fold into a few lines still draws only the part in sight', () => {
    const turn = (at: number): AgentEvent[] => [thinking(`t${at}`), hook('Stop'), added, text(`answer ${at}`)]
    // 240 rows in Detailed, 120 in Compact: fewer than a short transcript may have, but not a short transcript.
    const events = timed(...Array.from({ length: 60 }, (_, at) => turn(at)).flat())
    render(<Transcript events={events} compact />)
    expect(rowsOf(events)).toHaveLength(120)
    expect(document.querySelector('[data-space]')).not.toBeNull()
    cleanup()
    render(<Transcript events={events.slice(0, 80)} compact />)
    expect(document.querySelector('[data-space]')).toBeNull()
  })
})

describe('the line of a running turn', () => {
  const view = (events: readonly AgentEvent[], working = true) => <Transcript events={events} sessionId="s-live" working={working} compact />
  const now = () => screen.queryByTestId('work-now')?.textContent ?? null

  it('gets an icon with each step, says what goes on now beside the last one, and is the same one line all the while', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 3000)
    const prompt: AgentEvent = { type: 'prompt', text: 'Fix the fold', at: T0 }
    const at = (event: AgentEvent, seconds: number): AgentEvent => ({ ...event, at: T0 + seconds * 1000 })
    const events = [prompt, at(toolUse('t1', 'Read', { file_path: 'fold.ts' }), 1)]
    const { rerender } = render(view(events))
    const line = strips()[0]!
    const children = () => Array.from(line.children).map((each) => each.className)
    expect(iconNames()).toEqual(['Read'])
    expect(icons()[0]!.dataset['running']).toBe('true')
    expect(now()).toBe('Reading fold.ts· 2 s')
    expect(children()).toEqual(['w-work__line'])
    // Its call answered: the agent thinks, and an icon of thinking stands last until the step comes.
    events.push(at(toolResult('t1'), 3))
    rerender(view([...events]))
    expect(icons()[0]!.dataset['running']).toBeUndefined()
    expect(screen.getByTestId('work-coming').dataset['kind']).toBe('thinking')
    expect(now()).toBe('Thinking…· 0 s')
    expect(children()).toEqual(['w-work__line'])
    events.push(at(toolUse('t2', 'Bash', { command: 'pnpm lint' }), 3))
    rerender(view([...events]))
    expect(iconNames()).toEqual(['Read', 'Bash'])
    expect(screen.queryByTestId('work-coming')).toBeNull()
    expect(now()).toBe('Running pnpm lint· 0 s')
    expect(strips()).toEqual([line])
    expect(children()).toEqual(['w-work__line'])
    // The status is said once, on the line.
    expect(screen.getAllByTestId('session-status-line')).toHaveLength(1)
    events.push(at(toolResult('t2'), 9), at(text('Done.'), 10), at(turnEnd, 11))
    rerender(view([...events], false))
    expect(now()).toBeNull()
    expect(screen.queryByTestId('session-status-line')).toBeNull()
    expect(screen.getByTestId('work-meta').textContent).toBe('2 steps · 8 s')
  })

  it('a command in the background runs until its task ends, also in a line the turn left behind, and says no time before; then the time of the task', () => {
    const task = (phase: 'started' | 'finished', status: string | null): AgentEvent => ({ type: 'subagent', phase, taskId: 'task-t1', toolUseId: 't1', description: 'pnpm dev', subagentType: null, status, summary: null, taskType: 'local_bash' })
    const events = timed(toolUse('t1', 'Bash', { command: 'pnpm dev' }), task('started', null), toolResult('t1', 'Command running in background'), text('It serves.'), turnEnd)
    const { rerender } = render(view(events, false))
    expect(icons()[0]!.dataset['running']).toBe('true')
    expect(icons()[0]!.getAttribute('data-kit-hint')).toBe('Bash: pnpm dev · running')
    // The time of the line is the agent's own work.
    expect(screen.getByTestId('work-meta').textContent).toBe('1 step · 2 s')
    const ended: AgentEvent = { ...task('finished', 'completed'), at: T0 + 90_000 }
    rerender(view([...events, ended], false))
    expect(icons()[0]!.dataset['running']).toBeUndefined()
    expect(icons()[0]!.getAttribute('data-kit-hint')).toBe('Bash: pnpm dev · 1 min 30 s')
    rerender(view([...events, { ...ended, status: 'failed' } as AgentEvent], false))
    expect(icons()[0]!.dataset['failed']).toBe('true')
    expect(errors()).toEqual(['Bashfailed'])
  })

  it('a call without its answer runs while its turn does, in any line of that turn; after an Interrupt, and in an older turn, it does not', () => {
    const interrupted: AgentEvent = { ...(turnEnd as Extract<AgentEvent, { type: 'result' }>), interrupted: true }
    const events = timed(toolUse('t1', 'Bash'), text('meanwhile'), toolUse('t2', 'Read'))
    const running = () => icons().map((icon) => icon.dataset['running'])
    const { rerender } = render(view(events))
    expect(running()).toEqual(['true', 'true'])
    expect(icons()[0]!.getAttribute('data-kit-hint')).toBe('Bash · running')
    rerender(view([...events, interrupted], false))
    expect(running()).toEqual([undefined, undefined])
    expect(icons()[0]!.getAttribute('data-kit-hint')).toBe('Bash')
    // The next turn runs: what the one before left unanswered does not.
    rerender(view([...events, interrupted, { type: 'prompt', text: 'Go on' }, toolUse('t3', 'Grep')]))
    expect(running()).toEqual([undefined, undefined, 'true'])
  })

  it('has a row of its own while the last row is no line: a turn just started, an answer being written', () => {
    render(view(timed(text('Built.'), turnEnd, { type: 'prompt', text: 'Go on' })))
    expect(strips()).toEqual([])
    expect(screen.getAllByTestId('session-status-line')).toHaveLength(1)
  })
})

describe('the choice, per Session', () => {
  const key = (nodeId: string, sessionId: string | null, agentId?: string) => detailedKey({ projectId: 'alpha-0000000a', nodeId, sessionId, agentId })
  const stored = (name: string) => `worfy.transcript.hideTools:${name}`
  function Header({ storeKey }: { storeKey: string }) {
    const [detailed, setDetailed] = useDetailed(storeKey)
    return <DetailedButton detailed={detailed} onChange={setDetailed} />
  }
  const button = () => screen.getByTestId('session-detailed')
  const pressed = () => button().getAttribute('aria-pressed')

  it('is Compact by default, says so in its tooltip, and is remembered for its Session after the view is mounted again', () => {
    const a = key('node-1', 's-1')
    const view = render(<Header storeKey={a} />)
    expect(pressed()).toBe('false')
    expect(button().getAttribute('data-kit-hint')).toMatch(/^Compact: .*Remembered for this Session$/)
    expect(screen.getByRole('button', { name: 'Detailed' })).toBe(button())
    fireEvent.click(button())
    expect(pressed()).toBe('true')
    expect(button().getAttribute('data-kit-hint')).toMatch(/^Detailed: /)
    view.unmount()
    render(<Header storeKey={a} />)
    expect(pressed()).toBe('true')
    fireEvent.click(button())
    expect(pressed()).toBe('false')
    expect(localStorage.length).toBe(0)
  })

  it('who hid the tools before the switch had these names gets Compact, and can choose Detailed over it', () => {
    const a = key('node-1', 's-1')
    localStorage.setItem(stored(a), '1')
    render(<Header storeKey={a} />)
    expect(pressed()).toBe('false')
    fireEvent.click(button())
    expect(pressed()).toBe('true')
    expect(localStorage.getItem(stored(a))).toBe('0')
  })

  it('keeps each Session and each Subagent apart', () => {
    const session = key('node-1', 's-1')
    const subagent = key('node-1', 's-1', 'agent-7')
    // A New Orchestrator Session on the same Node is another Session.
    const other = key('node-1', 's-2')
    expect(new Set([session, subagent, other]).size).toBe(3)
    // The same Session opened from the Command palette (a `session:<id>` Node) or read-only keeps its key.
    expect(key('session:s-1', 's-1')).toBe(session)
    // While no Session id is known, the Node stands in: one per Node.
    expect(key('node-1', null)).not.toBe(key('node-2', null))
    expect(key('node-1', null)).not.toBe(session)
    const view = render(<Header storeKey={subagent} />)
    fireEvent.click(button())
    view.unmount()
    for (const [key, expected] of [
      [session, 'false'],
      [other, 'false'],
      [subagent, 'true'],
    ] as const) {
      const each = render(<Header storeKey={key} />)
      expect(pressed()).toBe(expected)
      each.unmount()
    }
  })

  it('follows a change of the key without a remount, as the Session view does when it shows another Session', () => {
    const a = key('node-1', 's-1')
    const b = key('node-1', 's-2')
    function Switching() {
      const [key, setKey] = useState(a)
      return (
        <>
          <Header storeKey={key} />
          <button type="button" onClick={() => setKey(b)}>
            switch
          </button>
        </>
      )
    }
    render(<Switching />)
    fireEvent.click(button())
    expect(pressed()).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'switch' }))
    expect(pressed()).toBe('false')
  })

  it('follows a change another window of worfy made', () => {
    const a = key('node-1', 's-1')
    render(<Header storeKey={a} />)
    // Another window wrote the choice: this window hears it as a `storage` event.
    const fresh = new Map<string, string>()
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation((name: string) => fresh.get(name) ?? null)
    fresh.set(stored(a), '0')
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: stored(a) }))
    })
    expect(pressed()).toBe('true')
  })

  it('still switches, for this window, when the storage cannot be read or written', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    // What could not be written stays with the window for as long as it is open: a Node no other run of this test had.
    render(<Header storeKey={key(`node-${crypto.randomUUID()}`, null)} />)
    expect(pressed()).toBe('false')
    fireEvent.click(button())
    expect(pressed()).toBe('true')
  })
})

describe('the choice follows its Session to a new id', () => {
  const projectId = 'alpha-0000000a'
  const stored = () =>
    Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
      .filter((name): name is string => name !== null)
      .sort()
  function Live({ nodeId, liveId, sessionId }: { nodeId: string; liveId: string | null; sessionId: string | null }) {
    const [detailed, setDetailed] = useSessionDetailed({ projectId, nodeId, liveId, sessionId })
    return <DetailedButton detailed={detailed} onChange={setDetailed} />
  }
  const pressed = () => screen.getByTestId('session-detailed').getAttribute('aria-pressed')

  it('a rename by main (the `renamed` event) moves the choice and its Subagents\' to the new id, and the view follows', () => {
    localStorage.setItem('worfy.transcript.hideTools:session:old-1/agent-7', '0')
    const { rerender } = render(<Live nodeId="node-1" liveId="old-1" sessionId="old-1" />)
    fireEvent.click(screen.getByTestId('session-detailed'))
    // main's view names the new id before the `renamed` event arrives.
    rerender(<Live nodeId="node-1" liveId="new-1" sessionId="new-1" />)
    act(() => acceptAgentEvent({ sessionId: 'new-1', event: { type: 'renamed', from: 'old-1' } }))
    expect(pressed()).toBe('true')
    expect(stored()).toEqual(['worfy.transcript.hideTools:session:new-1', 'worfy.transcript.hideTools:session:new-1/agent-7'])
  })

  it('a resumed Session keyed by the id it resumes keeps its choice when Claude Code answers with another id', () => {
    const { rerender } = render(<Live nodeId="node-1" liveId="pending-1" sessionId="resumed-1" />)
    fireEvent.click(screen.getByTestId('session-detailed'))
    rerender(<Live nodeId="node-1" liveId="other-1" sessionId="other-1" />)
    act(() => detailedRenamed('pending-1', 'other-1'))
    expect(pressed()).toBe('true')
    expect(stored()).toEqual(['worfy.transcript.hideTools:session:other-1'])
  })

  it('a choice made before the Session had an id moves from the Node to the Session once the id appears', () => {
    const { rerender } = render(<Live nodeId="node-1" liveId={null} sessionId={null} />)
    fireEvent.click(screen.getByTestId('session-detailed'))
    expect(stored()).toEqual([`worfy.transcript.hideTools:node:${projectId}/node-1`])
    rerender(<Live nodeId="node-1" liveId="s-1" sessionId="s-1" />)
    expect(pressed()).toBe('true')
    expect(stored()).toEqual(['worfy.transcript.hideTools:session:s-1'])
  })

  it('another Session shown on the same view does not take the choice: only a rename or a new id moves it', () => {
    const { rerender } = render(<Live nodeId="node-1" liveId="s-1" sessionId="s-1" />)
    fireEvent.click(screen.getByTestId('session-detailed'))
    rerender(<Live nodeId="node-1" liveId="s-2" sessionId="s-2" />)
    expect(pressed()).toBe('false')
    expect(stored()).toEqual(['worfy.transcript.hideTools:session:s-1'])
  })
})
