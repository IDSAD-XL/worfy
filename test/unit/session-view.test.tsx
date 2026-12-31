// The Session view (src/renderer/session/): folding a Session's events into transcript rows, the
// renderer's event store, the input field's keys and prompt history, its pickers and queue chip
// (composer/, ticket 19), the rail made of files in rail/, and opening the view by a double click
// on the Orchestrator's Node.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LedgerView } from '../../src/shared/ipc/ledger'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import type { CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'
import { foldTranscript } from '../../src/shared/chat/fold'
import { ASK_OPEN_REQUESTS_AFTER_MS } from '../../src/renderer/session/open-requests'
import { promptHistory, stepHistory } from '../../src/shared/chat/history'
import { agentText, quoteAnchor } from '../../src/shared/chat/quote-comments'
import { collectRowTypes } from '../../src/renderer/session/rows/index'
import { collectRailBlocks, type RailBlockProps } from '../../src/renderer/session/rail/index'
import { collectComposerItems } from '../../src/renderer/session/composer/index'
import type { OutgoingMessage } from '../../src/renderer/session/MessageInput'
import { mainThreadEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'
import { ms } from '../time-scale'
import { ledgerRow, ledgerView, NO_ESTIMATE } from './ledger-view'

type Result = Extract<AgentEvent, { type: 'result' }>

const result = (overrides: Partial<Result> = {}): Result => ({
  type: 'result',
  subtype: 'success',
  isError: false,
  error: null,
  text: 'done',
  costUsd: 0.0021,
  durationMs: 1200,
  numTurns: 1,
  usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
  terminalReason: null,
  interrupted: false,
  ...overrides,
})

const prompt = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const text = (value: string, overrides: Partial<Extract<AgentEvent, { type: 'text' }>> = {}): AgentEvent => ({
  type: 'text',
  text: value,
  messageId: 'm1',
  parentToolUseId: null,
  synthetic: false,
  ...overrides,
})
const delta = (value: string, parentToolUseId: string | null = null): AgentEvent => ({ type: 'delta', kind: 'text', text: value, parentToolUseId })
const toolUse = (id: string, name: string, input: unknown, parentToolUseId: string | null = null): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId })
const toolResult = (toolUseId: string, content: string, isError = false): AgentEvent => ({ type: 'tool_result', toolUseId, content, isError, parentToolUseId: null })

/** A fixed clock for the row times (ticket 14): 2026-10-06 14:20:00, local time. */
const NOW = new Date(2026, 9, 6, 14, 20, 0).getTime()
const DAY = 24 * 60 * 60 * 1000

describe('foldTranscript', () => {
  it('shows the user prompt, then the streamed text replaced in place by the whole block', () => {
    const streaming = foldTranscript([prompt('hi'), delta('Hel'), delta('lo')])
    expect(streaming.map((item) => item.kind)).toEqual(['prompt', 'text'])
    expect(streaming[1]).toMatchObject({ kind: 'text', text: 'Hello', streaming: true })

    const done = foldTranscript([prompt('hi'), delta('Hel'), delta('lo'), text('Hello, **world**'), result()])
    expect(done.map((item) => item.kind)).toEqual(['prompt', 'text', 'result'])
    expect(done[1]).toMatchObject({ kind: 'text', text: 'Hello, **world**', streaming: false })
  })

  // mutation-2026-12-13-r6 ticket 01: a finished text row is not the stream's row any more, so the
  // next message of the same turn opens its own row instead of overwriting the first one.
  it('keeps a finished message when the next one streams after a tool call in the same turn', () => {
    const items = foldTranscript([delta('A '), delta('part'), text('A whole'), toolUse('t1', 'Read', {}), delta('B '), delta('part'), text('B whole')])
    expect(items.map((item) => item.kind)).toEqual(['text', 'tools', 'text'])
    expect(items[0]).toMatchObject({ kind: 'text', text: 'A whole', streaming: false })
    expect(items[2]).toMatchObject({ kind: 'text', text: 'B whole', streaming: false })
  })

  it("puts the SDK's synthetic text on its own row and leaves the streaming message as it is", () => {
    const items = foldTranscript([delta('part'), text('service', { synthetic: true })])
    expect(items.map((item) => item.kind)).toEqual(['text', 'text'])
    expect(items[0]).toMatchObject({ kind: 'text', text: 'part', streaming: true })
    expect(items[1]).toMatchObject({ kind: 'text', text: 'service', synthetic: true })
  })

  it('groups consecutive tool calls and pairs each with its result', () => {
    const items = foldTranscript([
      toolUse('t1', 'Bash', { command: 'epic-status --json' }),
      toolResult('t1', '{}'),
      toolUse('t2', 'Read', { file_path: 'spec.md' }),
      toolResult('t2', 'no such file', true),
      text('next'),
      toolUse('t3', 'Grep', { pattern: 'x' }),
    ])
    expect(items.map((item) => item.kind)).toEqual(['tools', 'text', 'tools'])
    const first = items[0]
    expect(first?.kind === 'tools' && first.calls.map((call) => [call.name, call.result])).toEqual([
      ['Bash', { content: '{}', isError: false }],
      ['Read', { content: 'no such file', isError: true }],
    ])
    const last = items[2]
    expect(last?.kind === 'tools' && last.calls[0]?.result).toBeNull()
  })

  it("leaves a subagent's own text and tool calls out of the main thread", () => {
    const items = foldTranscript([toolUse('a1', 'Agent', { description: 'impl-07' }), delta('sub', 'a1'), text('inside', { parentToolUseId: 'a1' }), toolUse('s1', 'Bash', {}, 'a1')])
    expect(items).toHaveLength(1)
    expect(items[0]?.kind === 'tools' && items[0].calls.map((call) => call.id)).toEqual(['a1'])
  })

  it('puts a subagent on the row of the Agent call that started it, and finishes it there', () => {
    const items = foldTranscript([
      toolUse('a1', 'Agent', { description: 'impl-07' }),
      { type: 'subagent', phase: 'started', taskId: 'k1', toolUseId: 'a1', description: 'impl-07', subagentType: 'implementer', status: null, summary: null },
      { type: 'subagent', phase: 'finished', taskId: 'k1', toolUseId: 'a1', description: null, subagentType: null, status: 'completed', summary: 'PR #9' },
      { type: 'subagent', phase: 'started', taskId: 'k2', toolUseId: null, description: 'background', subagentType: null, status: null, summary: null },
    ])
    expect(items.map((item) => item.kind)).toEqual(['tools', 'subagent'])
    expect(items[0]?.kind === 'tools' && items[0].calls[0]?.subagent).toMatchObject({ taskId: 'k1', status: 'completed', summary: 'PR #9' })
    expect(items[1]).toMatchObject({ kind: 'subagent', run: { taskId: 'k2', status: null } })
  })

  // worfy-multi-vendor ticket 40: a Codex spawn_agent starts the Subagent with no name; its subAgentActivity names it.
  it('names a subagent started without a description by a later event of the same task, and keeps a name it has', () => {
    const items = foldTranscript([
      { type: 'subagent', phase: 'started', taskId: 'thr_a', toolUseId: 'spawn_1', description: null, subagentType: null, status: null, summary: null },
      { type: 'subagent', phase: 'started', taskId: 'thr_a', toolUseId: 'act_1', description: 'impl_40', subagentType: null, status: null, summary: null },
      { type: 'subagent', phase: 'finished', taskId: 'thr_a', toolUseId: 'act_2', description: 'other', subagentType: null, status: 'completed', summary: null },
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'subagent', run: { taskId: 'thr_a', description: 'impl_40', status: 'completed' } })
  })

  it('marks an interrupted turn once, by its result, not by the "[Request interrupted by user]" message', () => {
    const items = foldTranscript([prompt('count'), delta('1 2 '), prompt('[Request interrupted by user]'), result({ isError: true, interrupted: true })])
    expect(items.map((item) => item.kind)).toEqual(['prompt', 'text', 'result'])
    expect(items[1]).toMatchObject({ streaming: false })
  })

  it('shows hooks, notices other than prompts, and a Session error; draws nothing for bookkeeping', () => {
    const items = foldTranscript([
      { type: 'init', sdkSessionId: 's', model: 'm', permissionMode: 'default', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] },
      { type: 'status', status: 'requesting', permissionMode: null },
      { type: 'hook', hookEvent: 'Stop', hookName: 'gate', exitCode: 2, outcome: 'error', stdout: '', stderr: 'red' },
      { type: 'notice', kind: 'local_command', text: 'compacted' },
      { type: 'unknown', sdkType: 'system/new' },
      { type: 'state', state: 'busy', error: null },
      { type: 'state', state: 'error', error: 'Claude Code exited' },
    ])
    expect(items.map((item) => item.kind)).toEqual(['hook', 'notice', 'error'])
    expect(items[2]).toMatchObject({ text: 'Claude Code exited' })
  })

  it('keys a row by the position of its event in the whole Session, so dropping older events keeps the keys', () => {
    const events = [prompt('a'), text('one'), prompt('b'), text('two')]
    const all = foldTranscript(events)
    const later = foldTranscript(events.slice(2), new Set(), 2)
    expect(later.map((item) => item.key)).toEqual(all.slice(2).map((item) => item.key))
  })

  it('gives each row the time of the event that opened it; a streamed answer takes the time of its whole block (ticket 14)', () => {
    const hook: AgentEvent = { type: 'hook', hookEvent: 'Stop', hookName: 'gate', exitCode: 0, outcome: 'success', stdout: '', stderr: '' }
    const streaming = foldTranscript([
      { ...prompt('hi'), at: NOW },
      { ...delta('Hel'), at: NOW + 1000 },
      { ...delta('lo'), at: NOW + 2000 },
    ])
    expect(streaming.map((item) => [item.kind, item.at])).toEqual([
      ['prompt', NOW],
      ['text', NOW + 1000],
    ])
    const done = foldTranscript([
      { ...prompt('hi'), at: NOW },
      { ...delta('Hel'), at: NOW + 1000 },
      { ...text('Hello'), at: NOW + 3000 },
      { ...hook, at: NOW + 4000 },
      prompt('a record without a time'),
    ])
    expect(done.map((item) => [item.kind, item.at])).toEqual([
      ['prompt', NOW],
      ['text', NOW + 3000],
      ['hook', NOW + 4000],
      ['prompt', null],
    ])
  })

  it('hands event types that a rows/ file draws to that file', () => {
    const items = foldTranscript([prompt('a'), { type: 'hook', hookEvent: 'Stop', hookName: 'g', exitCode: 0, outcome: 'success', stdout: 'ok', stderr: '' }], new Set(['hook']))
    expect(items.map((item) => item.kind)).toEqual(['prompt', 'extension'])
  })
})

describe('foldTranscript: the anchor of a text block a quote is kept by (worfy-polish ticket 102)', () => {
  const anchors = (items: ReturnType<typeof foldTranscript>) => items.flatMap((item) => (item.kind === 'text' ? [item.anchor] : []))
  const delta = (value: string): AgentEvent => ({ type: 'delta', kind: 'text', text: value, parentToolUseId: null })
  const tool: AgentEvent = { type: 'tool_use', id: 't1', name: 'Read', input: {}, parentToolUseId: null }

  it('gives two text blocks of one message two anchors', () => {
    const [first, second] = anchors(foldTranscript([text('First block.'), tool, text('Second block.')]))
    expect(first).toBe(quoteAnchor('m1', 'First block.'))
    expect(second).toBe(quoteAnchor('m1', 'Second block.'))
    expect(first).not.toBe(second)
  })

  it('has none while a block streams, and the whole block’s once it replaces the streamed one', () => {
    const streamed = foldTranscript([text('First block.'), tool, delta('Second '), delta('blo')])
    expect(anchors(streamed)).toEqual([quoteAnchor('m1', 'First block.'), undefined])
    const whole = foldTranscript([text('First block.'), tool, delta('Second '), delta('blo'), text('Second block.')])
    expect(anchors(whole)).toEqual([quoteAnchor('m1', 'First block.'), quoteAnchor('m1', 'Second block.')])
  })

  it('names a block the same when the loaded part of the log starts after the blocks before it', () => {
    const all = foldTranscript([prompt('go'), text('First block.'), tool, text('Second block.')])
    const tail = foldTranscript([text('Second block.')], new Set(), 3)
    expect(anchors(tail)).toEqual([anchors(all)[1]])
  })
})

describe('prompt history', () => {
  it('lists what the user sent, oldest first, without the interruption message', () => {
    expect(promptHistory([prompt('one'), text('a'), prompt('[Request interrupted by user]'), prompt('two')])).toEqual(['one', 'two'])
  })

  // The field shows `\n` alone, and ↑ goes on only while it shows the message as the history has it (worfy-polish ticket 524).
  it('gives a message with the line ends of the field', () => {
    expect(promptHistory([prompt('one\r\ntwo\rthree')])).toEqual(['one\ntwo\nthree'])
  })

  it('brings back the typed text of a message with attachments, not the lines naming them', () => {
    const sent = prompt('look\n\nAttached files: /data/1/notes.txt\n\nAttached images: shot.png')
    expect(promptHistory([prompt('one'), sent, prompt('Attached images: only.png')])).toEqual(['one', 'look'])
  })

  it('brings back the text typed after a round of comments on quotes, not the comments (worfy-polish ticket 102)', () => {
    const round = agentText([{ quote: 'the lint step', text: 'Keep it.', images: 1, time: null }], 'General words')
    const alone = agentText([{ quote: 'q', text: 'c', images: 0, time: null }], '')
    expect(promptHistory([prompt(round), prompt(`${alone}\n\nAttached images: shot.png`), prompt('two')])).toEqual(['General words', 'two'])
  })

  it('steps to older prompts, stops at the oldest, and past the newest returns to an empty field', () => {
    const history = ['one', 'two', 'three']
    expect(stepHistory(history, null, 'older')).toEqual({ index: 2, text: 'three' })
    expect(stepHistory(history, 2, 'older')).toEqual({ index: 1, text: 'two' })
    expect(stepHistory(history, 0, 'older')).toEqual({ index: 0, text: 'one' })
    expect(stepHistory(history, 1, 'newer')).toEqual({ index: 2, text: 'three' })
    expect(stepHistory(history, 2, 'newer')).toEqual({ index: null, text: '' })
    expect(stepHistory(history, null, 'newer')).toBeNull()
    expect(stepHistory([], null, 'older')).toBeNull()
  })
})

describe('extension registries', () => {
  const Block = (props: RailBlockProps) => <p>{`block of ${props.nodeId}`}</p>

  it('collects rail blocks and composer items by `order`, and refuses a file without one', () => {
    expect(collectRailBlocks({ './Limits.tsx': { default: Block, order: 30 }, './Binding.tsx': { default: Block, order: 10 } }).map(({ id }) => id)).toEqual(['Binding', 'Limits'])
    expect(() => collectRailBlocks({ './Binding.tsx': { default: Block } })).toThrow(/order/)
    expect(collectComposerItems({ './Queued.tsx': { default: () => null, order: 1 } }).map(({ id }) => id)).toEqual(['Queued'])
  })

  it('collects transcript rows by event type and refuses a missing type or two files for one type', () => {
    const Row = () => null
    expect([...collectRowTypes({ './Permission.tsx': { default: Row, eventType: 'permission_request' } }).keys()]).toEqual(['permission_request'])
    expect(() => collectRowTypes({ './Permission.tsx': { default: Row } })).toThrow(/eventType/)
    expect(() => collectRowTypes({ './A.tsx': { default: Row, eventType: 'x' }, './B.tsx': { default: Row, eventType: 'x' } })).toThrow(/both draw 'x'/)
    expect(() => collectRowTypes({ './A.tsx': { eventType: 'x' } })).toThrow(/component/)
  })
})

// ---------------------------------------------------------------------------------------------
// Against a fake bridge: the store, the input field, the Session panel and the Node.

const view = (overrides: Partial<OrchestratorView> = {}): OrchestratorView => ({
  projectId: 'alpha',
  nodeId: 'orch',
  sessionId: 'pending-1',
  state: 'idle',
  error: null,
  model: 'claude-opus-5-5',
  costUsd: 0.0125,
  statusBlock: null,
  version: 1,
  ...overrides,
})

/** A picker under the input field, by its testid, and what it is set to. */
const picker = (testId: string) => screen.getByTestId<HTMLButtonElement>(testId)
const value = (testId: string) => picker(testId).getAttribute('data-value')

const DEFAULTS = { model: null, effort: null, permissionMode: 'bypassPermissions' } as const
const MODELS = [
  { value: null, displayName: 'Default (recommended)', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { value: 'sonnet', displayName: 'Sonnet', efforts: ['low', 'high'] },
  { value: 'haiku', displayName: 'Haiku', efforts: [] },
]

const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, (payload: unknown) => void>()
let answers: Record<string, (input: unknown) => unknown>

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  asked.length = 0
  handlers.clear()
  answers = {
    'layout.get': () => ({ projectId: 'alpha', revision: 0, layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } } }),
    'orchestrator.view': () => ({ view: view() }),
    'orchestrator.open': () => view(),
    'agent.send': () => undefined,
    'agent.interrupt': () => ({ interrupted: true }),
    'agent.controls': () => ({ settings: DEFAULTS, queue: { items: [], paused: false } }),
    'agent.models': () => ({ models: MODELS }),
  }
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      // Several listeners of one channel all hear it, as the real bridge has it.
      const before = handlers.get(channel)
      handlers.set(channel, (payload) => (before?.(payload), handler(payload)))
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

// The stores a test loaded write what they still hold as the page goes: now, so a timer does not write it into the next
// test's storage. Then they stop listening: the window would keep every module of every test in memory (vi.resetModules).
const PAGE_GOES = ['pagehide', 'beforeunload']
const onPageGone: [string, EventListenerOrEventListenerObject][] = []
const listenOnWindow = window.addEventListener.bind(window)
beforeAll(() => {
  window.addEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: AddEventListenerOptions | boolean) => {
    if (PAGE_GOES.includes(type)) onPageGone.push([type, listener])
    listenOnWindow(type, listener, options)
  }
})
afterAll(() => void (window.addEventListener = listenOnWindow))

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'))
  for (const [type, listener] of onPageGone.splice(0)) window.removeEventListener(type, listener)
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

// CI runs a failed test once more (test/flaky.ts). A test that ran into its time limit while it
// awaited the import of a component still renders it when the import lands, and that render went
// into the document of the retry: the retry then found two input fields and failed too. A mount
// takes a guard before its first await and calls it right before it renders; the guard throws once
// the test that took it has ended. This afterEach runs before Testing Library's cleanup
// (test/setup-dom.ts): vitest runs afterEach hooks in reverse order of registration, so a render
// that lands before the count moves is still removed by the cleanup.
let endedTests = 0
afterEach(() => {
  endedTests += 1
})
function renderGuard(): () => void {
  const started = endedTests
  return () => {
    if (endedTests !== started) throw new Error('the test of this mount ended before the import landed; nothing is rendered')
  }
}

const emit = (sessionId: string, event: AgentEvent) => act(() => handlers.get('agent.event')?.({ sessionId, event }))

describe('the event store', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('joins deltas, moves events to the new id on `renamed`, and drops an echo of the sent prompt', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    const store = await import('../../src/renderer/session/store')
    store.acceptAgentEvent({ sessionId: 'pending-1', event: { type: 'prompt', text: 'hello' } })
    store.acceptAgentEvent({ sessionId: 'pending-1', event: delta('a') })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: { type: 'renamed', from: 'pending-1' } })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: prompt('hello') })
    vi.setSystemTime(NOW + 5000)
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: delta('b') })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: delta('c') })
    // The two wait for the next animation frame (worfy-perf ticket 06).
    await vi.waitFor(() => expect(store.useSessionLogs.getState().logs['sdk-1']?.events.at(-1)).toMatchObject({ text: 'abc' }))
    const { logs } = store.useSessionLogs.getState()
    expect(logs['pending-1']).toBeUndefined()
    // Joined deltas keep the time of the first.
    expect(logs['sdk-1']?.events).toEqual([
      { ...prompt('hello'), at: NOW },
      { ...delta('abc'), at: NOW },
    ])
  })

  it('stamps a live event with the time it arrived, keeps it on the prompt row, and keeps a time the event already has (ticket 14)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    const store = await import('../../src/renderer/session/store')
    store.acceptAgentEvent({ sessionId: 's', event: { type: 'prompt', text: 'hi' } })
    vi.setSystemTime(NOW + 61_000)
    store.acceptAgentEvent({ sessionId: 's', event: text('answer') })
    store.acceptAgentEvent({ sessionId: 's', event: { ...text('from a file'), at: NOW - DAY } })
    expect(store.useSessionLogs.getState().logs.s?.events.map((event) => [event.type, event.at])).toEqual([
      ['notice', NOW],
      ['text', NOW + 61_000],
      ['text', NOW - DAY],
    ])
  })

  it('keeps a prompt the user sends again after the turn ended', async () => {
    const store = await import('../../src/renderer/session/store')
    store.acceptAgentEvent({ sessionId: 's', event: { type: 'prompt', text: 'again' } })
    store.acceptAgentEvent({ sessionId: 's', event: result() })
    store.acceptAgentEvent({ sessionId: 's', event: prompt('again') })
    expect(store.useSessionLogs.getState().logs.s?.events.map((event) => event.type)).toEqual(['notice', 'result', 'notice'])
  })
})

describe('the event store: limits, queue and settings', () => {
  it('keeps the newest KEEP_EVENTS events of a Session and counts the dropped ones', async () => {
    const store = await import('../../src/renderer/session/store')
    for (let index = 0; index <= store.KEEP_EVENTS; index += 1) store.acceptAgentEvent({ sessionId: 's', event: prompt(`p${index}`) })
    const log = store.useSessionLogs.getState().logs.s
    expect(log?.events).toHaveLength(store.KEEP_EVENTS)
    expect(log?.events[0]).toMatchObject(prompt('p1'))
    expect(log?.events[store.KEEP_EVENTS - 1]).toMatchObject(prompt(`p${store.KEEP_EVENTS}`))
    expect(log?.first).toBe(1)
  })

  it('`renamed` joins both logs within KEEP_EVENTS and counts every dropped event in `first`', async () => {
    const store = await import('../../src/renderer/session/store')
    // Two events of the temporary id were already dropped; three came under the new id before `renamed`.
    for (let index = 0; index < store.KEEP_EVENTS + 2; index += 1) store.acceptAgentEvent({ sessionId: 'pending-1', event: prompt(`old${index}`) })
    expect(store.useSessionLogs.getState().logs['pending-1']?.first).toBe(2)
    for (const name of ['new0', 'new1', 'new2']) store.acceptAgentEvent({ sessionId: 'sdk-1', event: prompt(name) })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: { type: 'renamed', from: 'pending-1' } })
    const log = store.useSessionLogs.getState().logs['sdk-1']
    expect(log?.events).toHaveLength(store.KEEP_EVENTS)
    expect(log?.first).toBe(5)
    expect(log?.events[0]).toMatchObject(prompt('old5'))
    expect(log?.events[store.KEEP_EVENTS - 1]).toMatchObject(prompt('new2'))
  })

  it('keeps only the latest queue and settings, outside the transcript, and moves them on `renamed`', async () => {
    const store = await import('../../src/renderer/session/store')
    store.acceptAgentEvent({ sessionId: 'pending-1', event: { type: 'settings', settings: DEFAULTS } })
    store.acceptAgentEvent({ sessionId: 'pending-1', event: { type: 'queue', items: [{ id: 'q1', text: 'one' }], paused: false } })
    store.acceptAgentEvent({ sessionId: 'pending-1', event: { type: 'queue', items: [{ id: 'q1', text: 'one' }, { id: 'q2', text: 'two' }], paused: true } })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: { type: 'renamed', from: 'pending-1' } })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: { type: 'settings', settings: { ...DEFAULTS, effort: 'low' } } })
    const log = store.useSessionLogs.getState().logs['sdk-1']
    expect(log?.events).toEqual([])
    expect(log?.queue).toEqual({ items: [{ id: 'q1', text: 'one' }, { id: 'q2', text: 'two' }], paused: true })
    expect(log?.settings).toEqual({ ...DEFAULTS, effort: 'low' })
  })

  it('keeps a model pick that no system/init has confirmed yet across `renamed`, and an init clears it', async () => {
    const store = await import('../../src/renderer/session/store')
    const init: AgentEvent = { type: 'init', sdkSessionId: 'sdk-1', model: 'claude-sonnet-4-5', permissionMode: 'default', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] }
    store.acceptAgentEvent({ sessionId: 'pending-1', event: { type: 'settings', settings: DEFAULTS } })
    expect(store.useSessionLogs.getState().logs['pending-1']?.modelPick).toBeNull()
    store.acceptAgentEvent({ sessionId: 'pending-1', event: { type: 'settings', settings: { ...DEFAULTS, model: 'sonnet' } } })
    expect(store.useSessionLogs.getState().logs['pending-1']?.modelPick).toEqual({ model: 'sonnet' })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: { type: 'renamed', from: 'pending-1' } })
    expect(store.useSessionLogs.getState().logs['sdk-1']?.modelPick).toEqual({ model: 'sonnet' })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: init })
    expect(store.useSessionLogs.getState().logs['sdk-1']?.modelPick).toBeNull()
  })

  it('keeps a pick of the permission mode the Session has not named yet across `renamed`; a mode it names, under the new id already or later, ends it', async () => {
    const store = await import('../../src/renderer/session/store')
    const status: AgentEvent = { type: 'status', status: null, permissionMode: 'plan' }
    const picked: AgentEvent = { type: 'settings', settings: { ...DEFAULTS, permissionMode: 'acceptEdits' } }
    const given = (id: string) => store.useSessionLogs.getState().logs[id]?.modeGiven === true
    store.acceptAgentEvent({ sessionId: 'pending-1', event: { type: 'settings', settings: DEFAULTS } })
    expect(given('pending-1')).toBe(false)
    store.acceptAgentEvent({ sessionId: 'pending-1', event: picked })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: { type: 'renamed', from: 'pending-1' } })
    expect(given('sdk-1')).toBe(true)
    // An empty name is none.
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: { ...status, permissionMode: '' } })
    expect(given('sdk-1')).toBe(true)
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: status })
    expect(given('sdk-1')).toBe(false)
    store.acceptAgentEvent({ sessionId: 'pending-2', event: { type: 'settings', settings: DEFAULTS } })
    store.acceptAgentEvent({ sessionId: 'pending-2', event: picked })
    store.acceptAgentEvent({ sessionId: 'sdk-2', event: status })
    store.acceptAgentEvent({ sessionId: 'sdk-2', event: { type: 'renamed', from: 'pending-2' } })
    expect(given('sdk-2')).toBe(false)
  })

  it('on `renamed`, an init already under the new id outranks a pick made under the old one', async () => {
    const store = await import('../../src/renderer/session/store')
    const init: AgentEvent = { type: 'init', sdkSessionId: 'sdk-1', model: 'claude-sonnet-4-5', permissionMode: 'default', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] }
    store.acceptAgentEvent({ sessionId: 'pending-1', event: { type: 'settings', settings: DEFAULTS } })
    store.acceptAgentEvent({ sessionId: 'pending-1', event: { type: 'settings', settings: { ...DEFAULTS, model: 'sonnet' } } })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: init })
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: { type: 'renamed', from: 'pending-1' } })
    expect(store.useSessionLogs.getState().logs['sdk-1']?.modelPick).toBeNull()
  })

  it('loadControls fills in what no event brought, and never overwrites what one did', async () => {
    answers['agent.controls'] = () => ({ settings: { ...DEFAULTS, model: 'old' }, queue: { items: [{ id: 'q', text: 'from main' }], paused: false } })
    const store = await import('../../src/renderer/session/store')
    store.acceptAgentEvent({ sessionId: 's', event: { type: 'settings', settings: { ...DEFAULTS, model: 'new' } } })
    await store.loadControls('s')
    const log = store.useSessionLogs.getState().logs.s
    expect(log?.settings?.model).toBe('new')
    expect(log?.queue?.items).toEqual([{ id: 'q', text: 'from main' }])
  })
})

describe('MessageInput', () => {
  // The first import of MessageInput transforms its module graph: about 0.4 s alone on the Mac,
  // 0.3–0.5 s in this test on the macOS runner of CI, and once past the 5 s limit of the first test
  // on a loaded runner. vi.resetModules() keeps the transformed code, so after this import each
  // test only evaluates the modules again (about 10 ms).
  beforeAll(async () => {
    await import('../../src/renderer/session/MessageInput')
  })

  /** `landing` holds the mount back after its import, as a slow import on a loaded runner does. */
  async function mountInput(props: { busy?: boolean; history?: string[]; onSend?: (message: OutgoingMessage) => Promise<string | null>; landing?: Promise<void> } = {}) {
    const guard = renderGuard()
    const { MessageInput } = await import('../../src/renderer/session/MessageInput')
    await props.landing
    guard()
    const onSend = vi.fn(props.onSend ?? (() => Promise.resolve(null)))
    const onInterrupt = vi.fn()
    if (props.history !== undefined) answers['agent.maskingInput'] = () => ({ settings: { level: 'secrets', mode: 'mask' }, values: {} })
    render(<MessageInput sessionId="s" busy={props.busy ?? false} history={props.history ?? []} recipient="Orchestrator" onSend={onSend} onInterrupt={onInterrupt} />)
    // The field steps through the history once main has answered about Masking (worfy-polish ticket 524).
    if (props.history !== undefined) await waitFor(() => expect(screen.getByTestId('masking-shield')).toBeTruthy())
    return { field: screen.getByRole('textbox', { name: 'Message Orchestrator' }) as HTMLTextAreaElement, onSend, onInterrupt }
  }

  it('sends on Return and clears the field; Shift+Return does not send', async () => {
    const { field, onSend } = await mountInput()
    fireEvent.change(field, { target: { value: 'line 1' } })
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(onSend).toHaveBeenCalledWith({ text: 'line 1', attachments: [] })
    expect(field.value).toBe('')
  })

  it('does not send an empty or blank message', async () => {
    const { field, onSend } = await mountInput()
    fireEvent.change(field, { target: { value: '   ' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
  })

  it('gives the text back with the error when sending fails', async () => {
    const { field } = await mountInput({ onSend: () => Promise.resolve('Session pending-1 is closed') })
    fireEvent.change(field, { target: { value: 'keep me' } })
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(field.value).toBe('keep me')
    expect(screen.getByRole('alert').textContent).toBe('Session pending-1 is closed')
  })

  it('steps through the history with ↑ and ↓ in an empty field, and not over typed text', async () => {
    const { field } = await mountInput({ history: ['first', 'second'] })
    fireEvent.keyDown(field, { key: 'ArrowUp' })
    expect(field.value).toBe('second')
    fireEvent.keyDown(field, { key: 'ArrowUp' })
    expect(field.value).toBe('first')
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    expect(field.value).toBe('second')
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    expect(field.value).toBe('')
    fireEvent.change(field, { target: { value: 'typed' } })
    fireEvent.keyDown(field, { key: 'ArrowUp' })
    expect(field.value).toBe('typed')
  })

  it('while the Session is busy, shows Interrupt (Escape is not its key) and Return queues the message', async () => {
    const { field, onSend, onInterrupt } = await mountInput({ busy: true })
    fireEvent.click(screen.getByTestId('input-interrupt'))
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(onInterrupt).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Return to queue')).toBeTruthy()
    expect(screen.getByTestId('input-send').getAttribute('aria-label')).toBe('Queue message')
    fireEvent.change(field, { target: { value: 'later' } })
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(onSend).toHaveBeenCalledWith({ text: 'later', attachments: [] })
    expect(field.value).toBe('')
  })

  // CI runs a failed test once more (test/flaky.ts). An attempt that ran into its time limit leaves
  // its mount pending, and the import may land after the attempt ended. The two tests below play
  // the two attempts, so they run together and in this order: the first leaves a mount pending past
  // its end, the second lands it and then mounts its own field.
  describe('a mount whose import lands after its test ended', () => {
    let late: { land: () => void; mounted: Promise<unknown> } | undefined

    it('is left pending at the end of the first test', () => {
      let land = (): void => undefined
      const landing = new Promise<void>((resolve) => {
        land = resolve
      })
      late = { land, mounted: mountInput({ landing }) }
    })

    it('renders nothing into the next test, which finds one field', async () => {
      expect(late).toBeDefined()
      late?.land()
      const outcome = await late?.mounted.then(
        () => 'rendered',
        (error: Error) => error.message,
      )
      const { field } = await mountInput()
      expect(screen.getAllByRole('textbox', { name: 'Message Orchestrator' })).toEqual([field])
      expect(outcome).toMatch(/ended before/)
    })
  })
})

describe('composer: pickers and queue (ticket 19)', () => {
  async function mountInput(sessionId = 's') {
    const guard = renderGuard()
    const { MessageInput } = await import('../../src/renderer/session/MessageInput')
    guard()
    render(<MessageInput sessionId={sessionId} busy={false} history={[]} recipient="Orchestrator" onSend={() => Promise.resolve(null)} onInterrupt={() => undefined} />)
    // The pickers show nothing before main answered the settings and the models.
    await vi.waitFor(() => expect(picker('picker-model').disabled).toBe(false))
    await vi.waitFor(() => expect(modelsAsked()).toBe(1))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
  const modelsAsked = (): number => asked.filter((each) => each.channel === 'agent.models').length
  // The model and the permission mode are lists on the shared Select: a button that opens a
  // listbox. The effort is a button that opens a popover with a slider.
  const list = (testId: string) => within(screen.getByTestId(`${testId}-list`))
  /** The rows of a Select, read from its open list. */
  const options = (testId: string) => {
    fireEvent.click(picker(testId))
    const rows = list(testId)
      .getAllByRole('option')
      .map((option) => option.textContent)
    fireEvent.keyDown(picker(testId), { key: 'Escape' })
    expect(screen.queryByTestId(`${testId}-list`)).toBeNull()
    return rows
  }
  const choose = (testId: string, label: string) => {
    fireEvent.click(picker(testId))
    fireEvent.click(list(testId).getByRole('option', { name: label }))
  }
  /** The marks of the effort slider, read from its open popover. */
  const effortMarks = () => {
    fireEvent.click(picker('picker-effort'))
    const marks = screen.getAllByTestId('effort-mark').map((mark) => mark.dataset['mark'])
    fireEvent.click(picker('picker-effort'))
    expect(screen.queryByTestId('effort-popover')).toBeNull()
    return marks
  }

  it('lists the models main answers and sends a picked one to agent.configure; shows what main reports back', async () => {
    answers['agent.configure'] = (input) => ({ ...DEFAULTS, ...(input as { change: object }).change })
    await mountInput()
    expect(picker('picker-model').getAttribute('role')).toBe('combobox')
    expect(picker('picker-model').textContent).toBe('ModelDefault (recommended)')
    // A narrow bar cuts the value inside the button: the title has it in full.
    expect(picker('picker-model').title).toBe('Default (recommended)')
    expect(options('picker-model')).toEqual(['Default (recommended)', 'Sonnet', 'Haiku'])
    expect(value('picker-model')).toBe('')
    choose('picker-model', 'Sonnet')
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { model: 'sonnet' } } })
    // The picker follows main's `settings` event, not its own click.
    expect(value('picker-model')).toBe('')
    emit('s', { type: 'settings', settings: { ...DEFAULTS, model: 'sonnet' } })
    expect(value('picker-model')).toBe('sonnet')
    expect(picker('picker-model').textContent).toBe('ModelSonnet')
    expect(picker('picker-model').title).toMatch(/^Sonnet\n/u)
    choose('picker-model', 'Default (recommended)')
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { model: null } } })
  })

  it('asks main for the models again each time the list of models opens', async () => {
    await mountInput()
    expect(modelsAsked()).toBe(1)
    answers['agent.models'] = () => ({ models: [...MODELS, { value: 'opus', displayName: 'Opus', efforts: ['high'] }] })
    fireEvent.click(picker('picker-model'))
    expect(modelsAsked()).toBe(2)
    // The rows that arrive show in the list that is already open.
    expect((await list('picker-model').findByRole('option', { name: 'Opus' })).textContent).toBe('Opus')
    fireEvent.keyDown(picker('picker-model'), { key: 'Escape' })
    fireEvent.click(picker('picker-model'))
    expect(modelsAsked()).toBe(3)
  })

  it('keeps no models it could not read again, nor those of a Session that has closed (worfy-polish ticket 510)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { useSessionLogs } = await import('../../src/renderer/session/store')
    /** The first frame of the pickers of a Session, before main has answered. */
    const firstFrame = async (sessionId: string) => {
      cleanup()
      const { MessageInput } = await import('../../src/renderer/session/MessageInput')
      render(<MessageInput sessionId={sessionId} busy={false} history={[]} recipient="Orchestrator" onSend={() => Promise.resolve(null)} onInterrupt={() => undefined} />)
      const text = picker('picker-model').textContent
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
      return text
    }
    const kept = 'ModelDefault (recommended)'
    await mountInput('s')
    expect(await firstFrame('s'), 'what main named last').toBe(kept)

    // The Session goes on under another account, and its models cannot be read.
    const models = answers['agent.models']!
    delete answers['agent.models']
    fireEvent.click(picker('picker-model'))
    await vi.waitFor(() => expect(list('picker-model').getAllByRole('option').map((row) => row.textContent)).toEqual(['Default model']))
    expect(await firstFrame('s')).toBe('ModelDefault model')

    // One that closed while another was on screen.
    answers['agent.models'] = models
    await firstFrame('s')
    await firstFrame('t')
    expect(await firstFrame('s'), 'an open Session').toBe(kept)
    await firstFrame('t')
    emit('s', { type: 'state', state: 'closed', error: null })
    expect(useSessionLogs.getState().logs['s']).toBeDefined()
    await firstFrame('t')
    expect(await firstFrame('s')).toBe('ModelDefault model')
  })

  it('names a picked alias by the model the Session reports it runs on, the SDK label until then (worfy-polish ticket 263)', async () => {
    const init = (model: string): AgentEvent => ({ type: 'init', sdkSessionId: 'sdk-1', model, permissionMode: 'default', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] })
    answers['agent.models'] = () => ({
      models: [
        { value: 'opus', displayName: 'Opus 5.5', efforts: ['high'] },
        { value: 'opus[1m]', displayName: 'Opus 5.5 (1M context)', efforts: ['high'] },
        { value: 'sonnet', displayName: 'Sonnet 5.5', efforts: ['high'] },
      ],
    })
    answers['agent.controls'] = () => ({ settings: { ...DEFAULTS, model: 'opus' }, queue: { items: [], paused: false } })
    await mountInput()
    // Before system/init the Session has named no model: the SDK's label.
    expect(picker('picker-model').textContent).toBe('ModelOpus 5.5')
    emit('s', init('claude-opus-5-6'))
    expect(picker('picker-model').textContent).toBe('ModelOpus 5.6')
    expect(picker('picker-model').title).toBe('Opus 5.6\nclaude-opus-5-6')
    // Only the picked alias's row is named by the running model; another alias keeps the SDK's label.
    expect(options('picker-model')).toEqual(['Default model', 'Opus 5.6', 'Opus 5.5 (1M context)', 'Sonnet 5.5'])
    // A suffix of the SDK's label stays; the `[1m]` suffix of the id is not part of the name.
    emit('s', { type: 'settings', settings: { ...DEFAULTS, model: 'opus[1m]' } })
    emit('s', init('claude-opus-5-6[1m]'))
    expect(picker('picker-model').textContent).toBe('ModelOpus 5.6 (1M context)')
    // A model of another family than the picked alias (a switch not yet confirmed) does not rename it.
    emit('s', { type: 'settings', settings: { ...DEFAULTS, model: 'sonnet' } })
    expect(picker('picker-model').textContent).toBe('ModelSonnet 5.5')
    emit('s', init('claude-sonnet-5-6-20261201'))
    expect(picker('picker-model').textContent).toBe('ModelSonnet 5.6')
    // An id of a form the rule does not know keeps the SDK's label.
    emit('s', init('claude-foo'))
    expect(picker('picker-model').textContent).toBe('ModelSonnet 5.5')
  })

  it('keeps the SDK label of a just picked alias until the next system/init names its model, even of the same family (ticket 263, round 2)', async () => {
    const init = (model: string): AgentEvent => ({ type: 'init', sdkSessionId: 'sdk-1', model, permissionMode: 'default', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] })
    answers['agent.models'] = () => ({
      models: [
        { value: 'opus', displayName: 'Opus 5.5', efforts: ['high'] },
        { value: 'sonnet', displayName: 'Sonnet 5.5', efforts: ['high'] },
      ],
    })
    await mountInput()
    emit('s', init('claude-sonnet-4-5'))
    // The pick is not confirmed yet: the Session still runs claude-sonnet-4-5, which is not what `sonnet` runs.
    emit('s', { type: 'settings', settings: { ...DEFAULTS, model: 'sonnet' } })
    expect(picker('picker-model').textContent).toBe('ModelSonnet 5.5')
    emit('s', init('claude-sonnet-5-6'))
    expect(picker('picker-model').textContent).toBe('ModelSonnet 5.6')
    emit('s', { type: 'settings', settings: { ...DEFAULTS, model: null } })
    emit('s', init('claude-opus-4-8'))
    emit('s', { type: 'settings', settings: { ...DEFAULTS, model: 'opus' } })
    expect(picker('picker-model').textContent).toBe('ModelOpus 5.5')
    emit('s', init('claude-opus-5-6'))
    expect(picker('picker-model').textContent).toBe('ModelOpus 5.6')
  })

  it('replaces only the family name of a label without a version, and keeps the rest of it (ticket 263, round 2)', async () => {
    answers['agent.models'] = () => ({ models: [{ value: 'opus[1m]', displayName: 'Opus (1M context)', efforts: ['high'] }] })
    answers['agent.controls'] = () => ({ settings: { ...DEFAULTS, model: 'opus[1m]' }, queue: { items: [], paused: false } })
    await mountInput()
    expect(picker('picker-model').textContent).toBe('ModelOpus (1M context)')
    emit('s', { type: 'init', sdkSessionId: 'sdk-1', model: 'claude-opus-5-6[1m]', permissionMode: 'default', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] })
    expect(picker('picker-model').textContent).toBe('ModelOpus 5.6 (1M context)')
  })

  it("names the row by the Session view's model when the window's log has no system/init, as the header does (ticket 263, round 2)", async () => {
    answers['agent.models'] = () => ({ models: [{ value: 'opus', displayName: 'Opus 5.5', efforts: ['high'] }] })
    answers['agent.controls'] = () => ({ settings: { ...DEFAULTS, model: 'opus' }, queue: { items: [], paused: false } })
    const { acceptOrchestratorView } = await import('../../src/renderer/canvas/nodes/orchestrator-view')
    acceptOrchestratorView(view({ nodeId: 'orch-node', sessionId: 's', model: 'claude-opus-5-6' }))
    await mountInput()
    expect(picker('picker-model').textContent).toBe('ModelOpus 5.6')
  })

  it('keeps the SDK label when the model the Session last named is of another family than the picked alias (ticket 263, round 2)', async () => {
    // After a reload of the window no pick is kept, and the view still names the model before the switch to `sonnet`.
    answers['agent.models'] = () => ({ models: [{ value: 'sonnet', displayName: 'Sonnet 5.5', efforts: ['high'] }] })
    answers['agent.controls'] = () => ({ settings: { ...DEFAULTS, model: 'sonnet' }, queue: { items: [], paused: false } })
    const { acceptOrchestratorView } = await import('../../src/renderer/canvas/nodes/orchestrator-view')
    acceptOrchestratorView(view({ nodeId: 'orch-node', sessionId: 's', model: 'claude-opus-5-6' }))
    await mountInput()
    expect(picker('picker-model').textContent).toBe('ModelSonnet 5.5')
  })

  it('shows a saved model Claude Code no longer lists, and offers "Default model" when the list has no default row', async () => {
    answers['agent.models'] = () => ({ models: [{ value: 'sonnet', displayName: 'Sonnet', efforts: ['low', 'high'] }] })
    answers['agent.controls'] = () => ({ settings: { ...DEFAULTS, model: 'claude-old-1' }, queue: { items: [], paused: false } })
    await mountInput()
    expect(value('picker-model')).toBe('claude-old-1')
    expect(picker('picker-model').textContent).toBe('Modelclaude-old-1')
    expect(picker('picker-model').title).toBe('claude-old-1')
    expect(options('picker-model')).toEqual(['Default model', 'Sonnet', 'claude-old-1'])
    choose('picker-model', 'Default model')
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { model: null } } })
  })

  it("offers the picked model's effort levels on a slider; a model without effort disables the picker", async () => {
    await mountInput()
    expect(picker('picker-effort').textContent).toBe('Effort default')
    expect(effortMarks()).toEqual(['default', 'low', 'medium', 'high', 'xhigh', 'max'])
    // The thumb goes to "high"; the level is sent when the popover closes.
    fireEvent.click(picker('picker-effort'))
    fireEvent.change(screen.getByTestId('effort-slider'), { target: { value: '3' } })
    expect(asked.some((each) => each.channel === 'agent.configure')).toBe(false)
    fireEvent.keyDown(screen.getByTestId('effort-slider'), { key: 'Enter' })
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { effort: 'high' } } })
    emit('s', { type: 'settings', settings: { ...DEFAULTS, model: 'sonnet' } })
    expect(effortMarks()).toEqual(['default', 'low', 'high'])
    emit('s', { type: 'settings', settings: { ...DEFAULTS, model: 'haiku' } })
    expect(picker('picker-effort').disabled).toBe(true)
    expect(picker('picker-effort').textContent).toBe('Effort —')
    expect(value('picker-effort')).toBe('')
  })

  it('switching to a model that does not list the picked effort sends the effort back to default with the model', async () => {
    await mountInput()
    emit('s', { type: 'settings', settings: { ...DEFAULTS, effort: 'xhigh' } })
    expect(value('picker-effort')).toBe('xhigh')
    choose('picker-model', 'Sonnet')
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { model: 'sonnet', effort: null } } })
    choose('picker-model', 'Haiku')
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { model: 'haiku', effort: null } } })
    // A level the new model lists stays.
    emit('s', { type: 'settings', settings: { ...DEFAULTS, effort: 'high' } })
    asked.length = 0
    choose('picker-model', 'Sonnet')
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { model: 'sonnet' } } })
  })

  it('offers the four permission modes with plain labels, bypass first', async () => {
    await mountInput()
    expect(picker('picker-permissions').getAttribute('role')).toBe('combobox')
    expect(picker('picker-permissions').textContent).toBe('PermissionsBypass permissions')
    expect(picker('picker-permissions').title).toBe('Bypass permissions')
    expect(options('picker-permissions')).toEqual(['Bypass permissions', 'Accept edits', 'Ask before tools', 'Plan only'])
    expect(value('picker-permissions')).toBe('bypassPermissions')
    choose('picker-permissions', 'Plan only')
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { permissionMode: 'plan' } } })
    emit('s', { type: 'settings', settings: { ...DEFAULTS, permissionMode: 'plan' } })
    expect(value('picker-permissions')).toBe('plan')
    expect(picker('picker-permissions').title).toBe('Plan only')
  })

  // worfy-polish ticket 559: the header told the reported mode apart from the picked one; the picker shows the one in force.
  it('shows the permission mode in force: the picked one until the Session reports another, which the tooltip tells from the pick', async () => {
    await mountInput()
    const shown = () => [value('picker-permissions'), picker('picker-permissions').title]
    const left = ['plan', 'Plan only\nThe Session reports this mode; you picked Bypass permissions']
    emit('s', { type: 'init', sdkSessionId: 's', model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] })
    expect(shown()).toEqual(['bypassPermissions', 'Bypass permissions'])
    emit('s', { type: 'status', status: null, permissionMode: 'plan' })
    expect(shown()).toEqual(left)
    // A status without a mode keeps the last one; so does a pick of another setting.
    emit('s', { type: 'status', status: 'requesting', permissionMode: null })
    emit('s', { type: 'settings', settings: { ...DEFAULTS, effort: 'low' } })
    expect(shown()).toEqual(left)
    // The mode picked before can be picked again: main gives it to the Session anew, and its settings say the same as before.
    choose('picker-permissions', 'Bypass permissions')
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { permissionMode: 'bypassPermissions' } } })
    emit('s', { type: 'settings', settings: { ...DEFAULTS, effort: 'low' } })
    expect(shown()).toEqual(['bypassPermissions', 'Bypass permissions'])
    // A new pick stands over the report before it, and gives way to the next one.
    emit('s', { type: 'status', status: null, permissionMode: 'plan' })
    emit('s', { type: 'settings', settings: { ...DEFAULTS, permissionMode: 'acceptEdits' } })
    expect(shown()).toEqual(['acceptEdits', 'Accept edits'])
    emit('s', { type: 'status', status: null, permissionMode: 'default' })
    expect(shown()).toEqual(['default', 'Ask before tools\nThe Session reports this mode; you picked Accept edits'])
  })

  it('shows a permission mode worfy does not offer under its own name, while the Session runs in it', async () => {
    await mountInput()
    emit('s', { type: 'status', status: null, permissionMode: 'dontAsk' })
    expect(picker('picker-permissions').textContent).toBe('PermissionsdontAsk')
    expect(options('picker-permissions')).toEqual(['Bypass permissions', 'Accept edits', 'Ask before tools', 'Plan only', 'dontAsk'])
    emit('s', { type: 'status', status: null, permissionMode: 'plan' })
    expect(options('picker-permissions')).toEqual(['Bypass permissions', 'Accept edits', 'Ask before tools', 'Plan only'])
  })

  it('the pickers are not native select elements, and are disabled until main answers the settings', async () => {
    delete answers['agent.controls']
    const guard = renderGuard()
    const { MessageInput } = await import('../../src/renderer/session/MessageInput')
    guard()
    const view = render(<MessageInput sessionId="s" busy={false} history={[]} recipient="Orchestrator" onSend={() => Promise.resolve(null)} onInterrupt={() => undefined} />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(view.container.querySelector('select')).toBeNull()
    for (const testId of ['picker-model', 'picker-effort', 'picker-permissions']) expect(picker(testId).disabled).toBe(true)
    emit('s', { type: 'settings', settings: DEFAULTS })
    for (const testId of ['picker-model', 'picker-effort', 'picker-permissions']) expect(picker(testId).disabled).toBe(false)
  })

  it('says a change was not applied when main refuses it', async () => {
    await mountInput()
    choose('picker-permissions', 'Accept edits')
    expect((await screen.findByTestId('pickers-error')).getAttribute('title')).toBe('no agent.configure')
  })

  it('shows "N queued" only with queued messages; each can be removed by its id', async () => {
    answers['agent.queueRemove'] = () => ({ removed: true })
    await mountInput()
    expect(screen.queryByTestId('queue-chip')).toBeNull()
    emit('s', { type: 'queue', items: [{ id: 'q1', text: 'first' }, { id: 'q2', text: 'second' }], paused: false })
    expect(screen.getByTestId('queue-chip').textContent).toBe('2 queued')
    expect(screen.queryByTestId('queue-send')).toBeNull()
    fireEvent.click(screen.getByTestId('queue-chip'))
    expect(screen.getAllByTestId('queue-item').map((item) => item.textContent)).toEqual(['first×', 'second×'])
    fireEvent.click(screen.getByRole('button', { name: 'Remove queued message 2' }))
    expect(asked).toContainEqual({ channel: 'agent.queueRemove', input: { sessionId: 's', id: 'q2' } })
    emit('s', { type: 'queue', items: [], paused: false })
    expect(screen.queryByTestId('queue-chip')).toBeNull()
  })

  it('tells the comments on quotes of a message the user removed from the queue, only once main removed it', async () => {
    const { onQueuedMessageRemoved } = await import('../../src/renderer/session/queue-removals')
    const heard: [string, string][] = []
    const stop = onQueuedMessageRemoved((sessionId, text) => heard.push([sessionId, text]))
    let removed = false
    answers['agent.queueRemove'] = () => ({ removed })
    await mountInput()
    emit('s', { type: 'queue', items: [{ id: 'q1', text: 'first' }, { id: 'q2', text: 'second' }], paused: true })
    fireEvent.click(screen.getByTestId('queue-chip'))
    // Already sent: main did not remove it, and its comments wait for its prompt.
    fireEvent.click(screen.getByRole('button', { name: 'Remove queued message 1' }))
    await vi.waitFor(() => expect(asked.filter((each) => each.channel === 'agent.queueRemove')).toHaveLength(1))
    await act(async () => {
      await Promise.resolve()
    })
    expect(heard).toEqual([])
    removed = true
    fireEvent.click(screen.getByRole('button', { name: 'Remove queued message 2' }))
    await vi.waitFor(() => expect(heard).toEqual([['s', 'second']]))
    stop()
  })

  it('a queue held after Interrupt offers Send queued', async () => {
    answers['agent.queueSend'] = () => undefined
    await mountInput()
    emit('s', { type: 'queue', items: [{ id: 'q1', text: 'first' }], paused: true })
    expect(screen.getByTestId('queue-chip').textContent).toBe('1 queued')
    fireEvent.click(screen.getByTestId('queue-send'))
    expect(asked).toContainEqual({ channel: 'agent.queueSend', input: { sessionId: 's' } })
  })

  // worfy-polish ticket 448: a refusal of the queue is not only in the console.
  it.each([
    ['Send queued', () => fireEvent.click(screen.getByTestId('queue-send')), 'Send queued did not go through: no agent.queueSend'],
    [
      '× of a queued message',
      () => {
        if (screen.queryByRole('button', { name: 'Remove queued message 1' }) === null) fireEvent.click(screen.getByTestId('queue-chip'))
        fireEvent.click(screen.getByRole('button', { name: 'Remove queued message 1' }))
      },
      'Could not remove the queued message: no agent.queueRemove',
    ],
  ])('%s that main refuses says why in a toast, and the message stays', async (_name, press, text) => {
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await mountInput()
    emit('s', { type: 'queue', items: [{ id: 'q1', text: 'first' }], paused: true })
    expect(toasts.getState().toasts).toEqual([])
    const refusals = () => asked.filter((each) => each.channel === 'agent.queueSend' || each.channel === 'agent.queueRemove').length
    const before = refusals()
    press()
    await vi.waitFor(() => expect(toasts.getState().toasts.map((toast) => [toast.kind, toast.text])).toEqual([['error', text]]))
    // One toast for a second press.
    press()
    await vi.waitFor(() => expect(refusals()).toBe(before + 2))
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
    expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual([text])
    expect(screen.getByTestId('queue-chip').textContent).toBe('1 queued')
  })

  // worfy-polish ticket 611.
  it('each refusal of the queue goes once the same was done; the × of another message leaves it', async () => {
    const { toasts } = await import('../../src/renderer/toast/toasts')
    const { onQueuedMessageRemoved, removeQueuedMessage, sendQueued } = await import('../../src/renderer/session/queue-removals')
    const said = (): string[] => toasts.getState().toasts.map(({ text }) => text.replace(/:.*/, ''))
    removeQueuedMessage('s', 'q1', 'first')
    sendQueued('s')
    await vi.waitFor(() => expect(said()).toEqual(['Could not remove the queued message', 'Send queued did not go through']))
    answers['agent.queueRemove'] = () => ({ removed: true })
    answers['agent.queueSend'] = () => undefined
    const removed: string[] = []
    const stop = onQueuedMessageRemoved((_sessionId, text) => removed.push(text))
    removeQueuedMessage('s', 'q2', 'second')
    await vi.waitFor(() => expect(removed).toEqual(['second']))
    expect(said()).toHaveLength(2)
    removeQueuedMessage('s', 'q1', 'first')
    await vi.waitFor(() => expect(said()).toEqual(['Send queued did not go through']))
    sendQueued('s')
    await vi.waitFor(() => expect(said()).toEqual([]))
    stop()
  })
})

// worfy-polish ticket 448: without the answer the pickers are off and the queue does not show, so a failed ask goes again.
describe('a failed agent.controls', () => {
  const asks = (): number => asked.filter((each) => each.channel === 'agent.controls').length
  const pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  /** How long main takes to answer, as a call over IPC does: the views asking at one moment share the ask under way. */
  const TAKES_MS = 10
  async function follow() {
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const answerAtOnce = bridge.invoke
    bridge.invoke = (channel, input) => answerAtOnce(channel, input).then((result) => new Promise((resolve) => setTimeout(() => resolve(result), TAKES_MS)))
    const store = await import('../../src/renderer/session/store')
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const hooks = [renderHook(() => store.useSessionControls('s')), renderHook(() => store.useSessionControls('s'))]
    await pass(TAKES_MS)
    return { hooks, store }
  }
  beforeEach(() => {
    delete answers['agent.controls']
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('goes again, later each time, one ask for all the views of the Session, until main answers', async () => {
    const { hooks, store } = await follow()
    expect(asks()).toBe(1)
    await pass(store.CONTROLS_RETRY_MS + TAKES_MS)
    expect(asks()).toBe(2)
    await pass(store.CONTROLS_RETRY_MS)
    expect(asks()).toBe(2)
    await pass(store.CONTROLS_RETRY_MS + TAKES_MS)
    expect(asks()).toBe(3)
    answers['agent.controls'] = () => ({ settings: { ...DEFAULTS, model: 'sonnet' }, queue: { items: [{ id: 'q', text: 'waits' }], paused: true }, quietSince: null })
    await pass(4 * store.CONTROLS_RETRY_MS + TAKES_MS)
    expect(asks()).toBe(4)
    for (const { result } of hooks) expect([result.current.settings?.model, result.current.queue?.items.length]).toEqual(['sonnet', 1])
    await pass(10 * store.CONTROLS_RETRY_MAX_MS)
    expect(asks()).toBe(4)
  })

  it('waits a minute at the most between two asks, and stops with the last view and once events brought both', async () => {
    const { hooks, store } = await follow()
    await pass(3 * store.CONTROLS_RETRY_MAX_MS)
    const before = asks()
    await pass(store.CONTROLS_RETRY_MAX_MS + TAKES_MS)
    expect(asks()).toBe(before + 1)
    hooks[0]!.unmount()
    await pass(store.CONTROLS_RETRY_MAX_MS + TAKES_MS)
    expect(asks()).toBe(before + 2)
    act(() => {
      store.acceptAgentEvent({ sessionId: 's', event: { type: 'settings', settings: DEFAULTS } })
      store.acceptAgentEvent({ sessionId: 's', event: { type: 'queue', items: [], paused: false } })
    })
    await pass(3 * store.CONTROLS_RETRY_MAX_MS)
    expect(asks()).toBe(before + 2)
    const other = renderHook(() => store.useSessionControls('other'))
    await pass(TAKES_MS)
    expect(asks()).toBe(before + 3)
    other.unmount()
    await pass(3 * store.CONTROLS_RETRY_MAX_MS)
    expect(asks()).toBe(before + 3)
    // Gone while its first ask is still on the way: the answer starts nothing.
    const third = renderHook(() => store.useSessionControls('third'))
    third.unmount()
    await pass(3 * store.CONTROLS_RETRY_MAX_MS)
    expect(asks()).toBe(before + 4)
  })
})

describe('the field «Week» in the header (worfy-limits-ledger ticket 10)', () => {
  async function mountWith(ledger: LedgerView, over: Partial<OrchestratorView> = {}) {
    answers['ledger.read'] = () => ledger
    answers['orchestrator.view'] = () => ({ view: view(over) })
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    render(<SessionPanel projectId="alpha" projectName="alpha" nodeId="orch" blocks={[]} />)
    await waitFor(() => expect(picker('picker-model').title).toContain('claude-opus-5-5'))
  }

  it('names the share of the week, not a price: «≈» and the share, the dollars in its tooltip «API-equivalent»', async () => {
    await mountWith(ledgerView('alpha', { sessions: [ledgerRow('sdk-1', 900_000, 0.1, 0.9)] }), { sessionId: 'sdk-1' })
    await vi.waitFor(() => expect(screen.getByTestId('session-cost').textContent).toBe('≈1.5%'))
    const field = screen.getByTestId('session-cost').parentElement!
    expect(within(field).getByText('Week')).toBeTruthy()
    expect(within(field).queryByText('Cost')).toBeNull()
    expect(field.title).toContain('≈1.5% of the week')
    expect(field.title).toContain('$0.0125 API-equivalent')
  })

  it('shows the tokens without an estimate', async () => {
    await mountWith(ledgerView('alpha', { sessions: [ledgerRow('sdk-1', 900_000, 0.1, 0.9)], calibration: NO_ESTIMATE }), { sessionId: 'sdk-1' })
    await vi.waitFor(() => expect(screen.getByTestId('session-cost').textContent).toBe('900K tokens'))
  })

  it('a Codex Session: tokens only, no share of the week, no «≈0%», no dollars', async () => {
    await mountWith(ledgerView('alpha', { sessions: [ledgerRow('thr-1', 900_000, 0, 0.9)] }), { sessionId: 'thr-1', vendor: 'codex', costUsd: 0 })
    await vi.waitFor(() => expect(screen.getByTestId('session-cost').textContent).toBe('900K tokens'))
    expect(screen.getByTestId('session-cost').parentElement!.title).not.toMatch(/≈|\$|API-equivalent/u)
  })

  it('a Codex Session the ledger has not counted yet: no dollars and no share of the week, whatever its cost', async () => {
    await mountWith(ledgerView('alpha', {}), { sessionId: 'thr-2', vendor: 'codex', costUsd: 0.0125 })
    await vi.waitFor(() => expect(screen.getByTestId('session-cost').parentElement!.title).toBe('This Session’s tokens\nNo response of this Session counted yet'))
    expect(screen.getByTestId('session-cost').textContent).toBe('—')
    expect(screen.getByTestId('session-cost').parentElement!.title).not.toMatch(/\$|of the week/u)
  })
})

// worfy-polish ticket 359: the Session view draws every Session in one panel, so what is written belongs to a Session, not to the panel.
describe('comments on the messages of a Session', () => {
  const ANSWER = 'The build has two steps: the lint step is fast.'
  const LIVE: Record<string, string> = { 'node-a': 'live-a', 'node-b': 'live-b' }
  let mounted: typeof import('../../src/renderer/session/quote-store') | null = null

  afterEach(() => {
    cleanup()
    // Its late write must not come after the storage is emptied for the next test.
    mounted?.forgetQuotesInMemory()
    mounted = null
    localStorage.clear()
  })

  /** `resumes`: the Session the Node's Session was started again from, whose messages the view shows first. */
  async function mountNode(nodeId: string, { sessionId = LIVE[nodeId]!, resumes }: { sessionId?: string; resumes?: string } = {}) {
    answers['orchestrator.view'] = (input) => {
      const asks = (input as { nodeId: string }).nodeId
      return { view: view({ nodeId: asks, sessionId: asks === nodeId ? sessionId : LIVE[asks]! }) }
    }
    if (resumes !== undefined) {
      const node = { id: nodeId, kind: 'orchestrator', x: 0, y: 0, w: 300, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: { sessionId: resumes } }
      answers['layout.get'] = () => ({ projectId: 'alpha', revision: 1, layout: { nodes: [node], viewport: { x: 0, y: 0, zoom: 1 } } })
      answers['projects.list'] = () => ({ projects: [{ id: 'alpha', name: 'alpha', path: '/projects/alpha', branch: 'main' }], activeId: 'alpha', revision: 1 })
      answers['claudeHome.transcript'] = () => ({ found: true, events: [], reset: false, more: false, cursor: { offset: 0, fileId: 'f' } })
    }
    const guard = renderGuard()
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    const { ensureAgentEvents } = await import('../../src/renderer/session/store')
    const store = await import('../../src/renderer/session/quote-store')
    guard()
    mounted = store
    ensureAgentEvents()
    const panel = (id: string) => <SessionPanel projectId="alpha" projectName="alpha" nodeId={id} blocks={[]} />
    const { rerender } = render(panel(nodeId))
    await waitFor(() => expect(picker('picker-model').title).toContain('claude-opus-5-5'))
    emit(sessionId, text(ANSWER))
    /** Shows another Session of the Project, as a click on its Node does. */
    const show = async (id: string) => {
      const before = asked.length
      await act(async () => rerender(panel(id)))
      await vi.waitFor(() => expect(asked.slice(before).some((each) => each.channel === 'orchestrator.view')).toBe(true))
      await act(() => Promise.resolve())
    }
    return { store, show, draftsOf: (id: string, session = LIVE[id]!) => store.readQuotes(store.quoteKey('alpha', id, session)).drafts.map((each) => each.text) }
  }

  /** Selects words of the answer and opens the popover on them: a new comment, or the edit of the one already there. */
  async function comment(words = 'the lint step') {
    const row = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-quote-anchor]')
      if (found === null) throw new Error('no answer drawn')
      return found
    })
    const node = document.createTreeWalker(row, NodeFilter.SHOW_TEXT).nextNode() as Text
    const range = document.createRange()
    range.setStart(node, node.data.indexOf(words))
    range.setEnd(node, node.data.indexOf(words) + words.length)
    const chosen = document.getSelection()!
    chosen.removeAllRanges()
    chosen.addRange(range)
    fireEvent.mouseDown(row, { button: 0 })
    fireEvent.mouseUp(row)
    fireEvent.click(await screen.findByTestId('quote-button'))
    await screen.findByTestId('quote-popover')
  }
  const field = () => screen.getByTestId('quote-popover-text') as HTMLTextAreaElement
  const type = (value: string) => fireEvent.change(field(), { target: { value } })
  const save = () => act(async () => void fireEvent.click(screen.getByTestId('quote-popover-save')))
  const sendField = async (value: string) => {
    const message = screen.getByRole('textbox', { name: /^Message / })
    if (value !== '') fireEvent.change(message, { target: { value } })
    await act(async () => void fireEvent.keyDown(message, { key: 'Enter' }))
  }

  it('a new comment stays with its Session: not seen in another one, there again on the way back, saved into its own', async () => {
    const { show, draftsOf } = await mountNode('node-a')
    await comment()
    type('Keep it.')
    await show('node-b')
    expect(screen.queryByTestId('quote-popover')).toBeNull()
    expect(screen.queryByTestId('quote-tray')).toBeNull()
    await show('node-a')
    expect(field().value).toBe('Keep it.')
    await save()
    expect([draftsOf('node-a'), draftsOf('node-b')]).toEqual([['Keep it.'], []])
  })

  it('so does the edit of a comment', async () => {
    const { show, draftsOf } = await mountNode('node-a')
    await comment()
    type('Keep it.')
    await save()
    await comment()
    type('Keep it, and time it.')
    await show('node-b')
    expect(screen.queryByTestId('quote-popover')).toBeNull()
    expect(screen.queryByTestId('quote-tray')).toBeNull()
    await show('node-a')
    expect(field().value).toBe('Keep it, and time it.')
    await save()
    expect([draftsOf('node-a'), draftsOf('node-b')]).toEqual([['Keep it, and time it.'], []])
  })

  it.each([
    ['a Session started again', 'pending-1', 'sdk-9', 'sdk-9', false],
    ['a new Codex Session, whose first id looks like a real one', '3f0c2a54-7f0e-4a53-9d5b-1f7c0f5f2a10', 'thread-9', undefined, false],
    ['a Session started again on an older main', 'pending-1', 'sdk-9', 'sdk-9', undefined],
    ['a new Codex Session on an older main', '3f0c2a54-7f0e-4a53-9d5b-1f7c0f5f2a10', 'thread-9', undefined, undefined],
  ])('%s got its real id while a comment was being written: the text is there, and Save writes into it', async (_name, temporary, real, resumes, newConversation) => {
    const { draftsOf } = await mountNode('node-a', { sessionId: temporary, ...(resumes === undefined ? {} : { resumes }) })
    await comment('two steps')
    type('Which ones?')
    await save()
    await comment()
    type('Keep it.')
    emit(real, { type: 'renamed', from: temporary, ...(newConversation === undefined ? {} : { newConversation }) })
    act(() => handlers.get('orchestrator.changed')?.(view({ nodeId: 'node-a', sessionId: real, version: 2 })))
    expect(field().value).toBe('Keep it.')
    await save()
    expect(draftsOf('node-a', real)).toEqual(['Which ones?', 'Keep it.'])
    expect(draftsOf('node-a', temporary)).toEqual([])
    expect(screen.getByTestId('quote-tray').textContent).toContain('2 comments')
  })

  it('/clear gives the Session another conversation: the comments and the popover stay with the messages they are on', async () => {
    const { draftsOf } = await mountNode('node-a')
    emit('live-a', { type: 'init', sdkSessionId: 'live-a', model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] })
    await comment()
    type('Keep it.')
    await save()
    await comment('two steps')
    type('Which ones?')
    emit('cleared', { type: 'renamed', from: 'live-a' })
    act(() => handlers.get('orchestrator.changed')?.(view({ nodeId: 'node-a', sessionId: 'cleared', version: 2 })))
    expect(screen.queryByTestId('quote-popover')).toBeNull()
    expect(screen.queryByTestId('quote-tray')).toBeNull()
    expect(draftsOf('node-a')).toEqual(['Keep it.'])
  })

  // The log of the window has no `init` in either scene, so only main can tell that the conversation is another one.
  it.each([
    ['the window was loaded again', 'live-a', undefined, 'live-a'],
    ['worfy was started again', 'pending-1', 'sdk-9', 'sdk-9'],
  ])('%s, and /clear is the first message: comments, rounds and the popover stay with the conversation before it', async (_name, sessionId, resumes, conversation) => {
    const { store, draftsOf } = await mountNode('node-a', { sessionId, ...(resumes === undefined ? {} : { resumes }) })
    const key = store.quoteKey('alpha', 'node-a', conversation)
    await comment()
    type('Went.')
    await save()
    act(() => store.markPending(key, { id: 'r1', message: 'went', at: 1, comments: [...store.readQuotes(key).drafts] }))
    await comment('The build')
    type('Keep it.')
    await save()
    await comment('two steps')
    type('Which ones?')
    emit('cleared', { type: 'renamed', from: sessionId, newConversation: true })
    act(() => handlers.get('orchestrator.changed')?.(view({ nodeId: 'node-a', sessionId: 'cleared', version: 2 })))
    expect(screen.queryByTestId('quote-popover')).toBeNull()
    expect(screen.queryByTestId('quote-tray')).toBeNull()
    expect(screen.queryByTestId('quote-waiting')).toBeNull()
    expect(draftsOf('node-a', conversation)).toEqual(['Keep it.'])
    expect(store.readQuotes(key).pending.map((each) => each.id)).toEqual(['r1'])
    expect(store.quotePopover(key)?.text).toBe('Which ones?')
    expect(store.readQuotes(store.quoteKey('alpha', 'node-a', 'cleared'))).toBe(store.EMPTY_QUOTES)
  })

  it.each([
    ['its real one', false],
    ['the one of another conversation', true],
  ])('the Session got another id, %s, before main answered the message: the round waits in it, and comes back from its queue', async (_name, newConversation) => {
    const temporary = '3f0c2a54-7f0e-4a53-9d5b-1f7c0f5f2a10'
    let answer: (value: unknown) => void = () => undefined
    const { store, draftsOf } = await mountNode('node-a', { sessionId: temporary })
    answers['agent.send'] = () => undefined
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke as (channel: string, input: unknown) => Promise<unknown>
    bridge.invoke = ((channel: string, input: unknown) => (channel === 'agent.send' ? new Promise<unknown>((done) => (answer = done)) : invoke(channel, input))) as typeof bridge.invoke
    await comment()
    type('Keep it.')
    await save()
    await sendField('')
    emit('thread-9', { type: 'renamed', from: temporary, newConversation })
    act(() => handlers.get('orchestrator.changed')?.(view({ nodeId: 'node-a', sessionId: 'thread-9', version: 2 })))
    await act(async () => answer({ ok: true, value: { text: 'as main has it' } }))
    expect(screen.getByTestId('quote-waiting').textContent).toContain('1 comment')
    expect([draftsOf('node-a', temporary), draftsOf('node-a', 'thread-9')]).toEqual([[], []])
    expect(store.readQuotes(store.quoteKey('alpha', 'node-a', temporary)).pending).toEqual([])
    answers['agent.queueRemove'] = () => ({ removed: true })
    emit('thread-9', { type: 'queue', items: [{ id: 'q1', text: 'as main has it' }], paused: false })
    fireEvent.click(screen.getByTestId('queue-chip'))
    await act(async () => void fireEvent.click(screen.getByTestId('queue-remove')))
    await vi.waitFor(() => expect(draftsOf('node-a', 'thread-9')).toEqual(['Keep it.']))
  })

  describe('a value Masking hid in a comment', () => {
    const MASKED = 'Rotate ‹WORD_1› first.'
    /** Writes and sends a comment main masks on its way; answers the text main gave the agent. */
    async function sendMasked() {
      let given = ''
      answers['agent.send'] = (input) => {
        given = (input as { text: string }).text.replace('Zorblax', '‹WORD_1›')
        return (input as { answerText?: boolean }).answerText === true ? { text: given } : undefined
      }
      const mounted = await mountNode('node-a')
      await comment()
      type('Rotate Zorblax first.')
      await save()
      await sendField('')
      expect(screen.getByTestId('quote-waiting').textContent).toContain('1 comment')
      return { ...mounted, given }
    }

    it('the round is sent once its prompt came: «Waiting to send» goes, and nothing is left to send again', async () => {
      const { draftsOf, given } = await sendMasked()
      expect(given).toContain(MASKED)
      emit('live-a', { type: 'prompt', text: given })
      emit('live-a', text('Done.', { messageId: 'm2' }))
      emit('live-a', result())
      expect(screen.queryByTestId('quote-waiting')).toBeNull()
      expect(draftsOf('node-a')).toEqual([])
    })

    it('its message taken out of the queue: the comment is back in the tray, as it was written', async () => {
      const { draftsOf, given } = await sendMasked()
      answers['agent.queueRemove'] = () => ({ removed: true })
      emit('live-a', { type: 'queue', items: [{ id: 'q1', text: given }], paused: false })
      fireEvent.click(screen.getByTestId('queue-chip'))
      await act(async () => void fireEvent.click(screen.getByTestId('queue-remove')))
      await vi.waitFor(() => expect(draftsOf('node-a')).toEqual(['Rotate Zorblax first.']))
      expect(screen.queryByTestId('quote-waiting')).toBeNull()
      expect(screen.getByTestId('quote-tray').textContent).toContain('1 comment')
    })
  })

  it('a main that does not say the text it gave (a Linked machine on an older worfy): the round is known by the text as composed', async () => {
    const { draftsOf } = await mountNode('node-a')
    await comment()
    type('Keep it.')
    await save()
    await sendField('')
    const sent = asked.find((each) => each.channel === 'agent.send')!.input as { text: string }
    expect(screen.getByTestId('quote-waiting')).toBeTruthy()
    emit('live-a', { type: 'prompt', text: sent.text })
    expect(screen.queryByTestId('quote-waiting')).toBeNull()
    expect(draftsOf('node-a')).toEqual([])
  })

  it('«New Orchestrator Session»: the comments on code not sent are in the tray of the new one, the ones on messages stay with the old one', async () => {
    const { store, draftsOf } = await mountNode('node-a')
    await comment()
    type('Keep it.')
    await save()
    act(() =>
      store.addDraft(store.quoteKey('alpha', 'node-a', 'live-a'), {
        kind: 'code', id: 'c1', path: 'src/a.ts', repository: '/r', side: 'new', startLine: 3, endLine: 3, code: 'const MAX = 0.5', commit: null,
        subject: { kind: 'ticket', epic: 'demo', number: '03' }, worktree: 'w', branch: 'demo/03', text: 'Why 0.5?', images: [], at: 1,
      }),
    )
    act(() => handlers.get('orchestrator.changed')?.(view({ nodeId: 'node-a', sessionId: 'live-2', version: 2 })))
    await vi.waitFor(() => expect(draftsOf('node-a', 'live-2')).toEqual(['Why 0.5?']))
    expect(draftsOf('node-a')).toEqual(['Keep it.'])
    expect(screen.getByTestId('quote-tray').textContent).toContain('1 comment · 1 on code')
  })

  it('«New Orchestrator Session»: comments sent with a message that waits in its queue go to the new Session with the queue (worfy-polish ticket 568)', async () => {
    const { store } = await mountNode('node-a')
    const [old, now] = [store.quoteKey('alpha', 'node-a', 'live-a'), store.quoteKey('alpha', 'node-a', 'live-2')]
    act(() => store.markPending(old, { id: 'waits', message: 'then the docs', at: 1, comments: [{ id: 'q1', anchor: 'a', start: 0, end: 4, quote: 'Keep', text: 'Keep it.', images: [], messageAt: null, at: 1 }] }))
    answers['agent.controls'] = () => ({ settings: DEFAULTS, queue: { items: [{ id: 'q1', text: 'then the docs' }], paused: true } })
    act(() => handlers.get('orchestrator.changed')?.(view({ nodeId: 'node-a', sessionId: 'live-2', version: 2 })))
    await vi.waitFor(() => expect(store.readQuotes(now).pending.map((each) => each.id)).toEqual(['waits']), { timeout: ms(10_000) })
    expect(store.readQuotes(old).pending).toEqual([])
  })

  it('a read-only screen, which has no tray to show them in, takes no comments on code', async () => {
    vi.doMock('../../src/renderer/projects/useProjects', async (original) => ({ ...(await original<typeof import('../../src/renderer/projects/useProjects')>()), useReadOnly: () => 'Mini gives this Machine read-only access' }))
    try {
      const store = await import('../../src/renderer/session/quote-store')
      store.addDraft(store.quoteKey('alpha', 'node-a', 'before'), {
        kind: 'code', id: 'c1', path: 'src/a.ts', repository: '/r', side: 'new', startLine: 3, endLine: 3, code: 'const MAX = 0.5', commit: null,
        subject: { kind: 'ticket', epic: 'demo', number: '03' }, worktree: 'w', branch: 'demo/03', text: 'Why 0.5?', images: [], at: 1,
      })
      const { draftsOf } = await mountNode('node-a')
      await act(() => Promise.resolve())
      expect([draftsOf('node-a', 'before'), draftsOf('node-a')]).toEqual([['Why 0.5?'], []])
    } finally {
      vi.doUnmock('../../src/renderer/projects/useProjects')
    }
  })
})

describe('SessionPanel', () => {
  /** `fakeClock`: the test runs on vitest's fake timers, which Testing Library's findBy* never lets run, so the wait is vi.waitFor's. */
  async function mountPanel(blocks: Record<string, unknown> = {}, { fakeClock = false }: { fakeClock?: boolean } = {}) {
    const guard = renderGuard()
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    const { collectRailBlocks: collect } = await import('../../src/renderer/session/rail/index')
    guard()
    render(<SessionPanel projectId="alpha" projectName="alpha" nodeId="orch" blocks={collect(blocks)} />)
    const shown = () => expect(picker('picker-model').title).toContain('claude-opus-5-5')
    if (fakeClock) await vi.waitFor(shown)
    else await waitFor(shown)
  }

  it('shows the header facts, sends a message as a prompt row, and draws the answer and the cost', async () => {
    await mountPanel()
    // No ledger answer: no share yet; the Orchestrator's CostCounter is in the tooltip as API dollars.
    expect(screen.getByTestId('session-cost').textContent).toBe('—')
    expect(screen.getByTestId('session-cost').parentElement!.title).toContain('$0.0125 API-equivalent')
    expect(screen.queryByTestId('session-rail')).toBeNull()
    const field = screen.getByRole('textbox', { name: 'Message Orchestrator' })
    fireEvent.change(field, { target: { value: 'ответь блоком состояния' } })
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(asked).toContainEqual({ channel: 'agent.send', input: { sessionId: 'pending-1', text: 'ответь блоком состояния' } })
    // The prompt row comes with main's `prompt` event: a queued message has none yet.
    expect(screen.queryByTestId('transcript-prompt')).toBeNull()
    emit('pending-1', { type: 'prompt', text: 'ответь блоком состояния' })
    expect(within(screen.getByTestId('transcript-prompt')).getByText('ответь блоком состояния')).toBeTruthy()

    emit('pending-1', { type: 'init', sdkSessionId: 'sdk-1', model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] })
    emit('pending-1', text('| a | b |\n| - | - |\n| 1 | 2 |'))
    emit('pending-1', result())
    expect(picker('picker-permissions').title).toBe('Bypass permissions')
    expect(within(screen.getByTestId('transcript-text')).getByRole('table')).toBeTruthy()
    expect(screen.getByTestId('transcript-turn-done')).toBeTruthy()
  })

  it('takes files dropped on the transcript into the input field, with the drop target shown meanwhile (worfy-ui ticket 28)', async () => {
    answers['agent.attach'] = (input) => ({
      results: (input as { sources: { name: string }[] }).sources.map((source) => ({
        ok: true,
        attachment: { kind: 'file', name: source.name, path: `/data/attachments/x/${source.name}`, size: 1, copied: true },
      })),
    })
    await mountPanel()
    emit('pending-1', { type: 'prompt', text: 'earlier' })
    const row = screen.getByTestId('transcript-prompt')
    const data = { types: ['Files'], files: [new File(['%PDF'], 'spec.pdf')], dropEffect: 'none' }
    fireEvent.dragOver(row, { dataTransfer: data })
    expect(screen.getByTestId('chat-drop-zone').textContent).toBe('Drop files to attach')
    expect(data.dropEffect).toBe('copy')
    await act(async () => {
      fireEvent.drop(row, { dataTransfer: data })
    })
    await vi.waitFor(() => expect(screen.getAllByTestId('attachment-chip').map((chip) => chip.textContent)).toEqual(['spec.pdf1 B×']))
    expect(asked).toContainEqual({ channel: 'agent.attach', input: { sessionId: 'pending-1', sources: [{ kind: 'dropped', name: 'spec.pdf', data: btoa('%PDF') }], holder: localStorage.getItem('worfy.draftHolder') } })
    expect(screen.queryByTestId('chat-drop-zone')).toBeNull()
  })

  it('a closed Session opened again after its log went shows its transcript, as in a window that reloaded (worfy-polish ticket 520)', async () => {
    const node = { id: 'orch', kind: 'orchestrator', x: 0, y: 0, w: 300, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: { sessionId: 'sdk-1' } }
    answers['orchestrator.view'] = () => ({ view: view({ sessionId: 'sdk-1' }) })
    answers['layout.get'] = () => ({ projectId: 'alpha', revision: 1, layout: { nodes: [node], viewport: { x: 0, y: 0, zoom: 1 } } })
    answers['projects.list'] = () => ({ projects: [{ id: 'alpha', name: 'alpha', path: '/projects/alpha', branch: 'main' }], activeId: 'alpha', revision: 1 })
    let written: AgentEvent[] = []
    answers['claudeHome.transcript'] = () => ({ found: true, events: written, reset: false, more: false, cursor: { offset: 0, fileId: 'f' } })
    await mountPanel()
    const { KEEP_ENDED_LOGS, useSessionLogs } = await import('../../src/renderer/session/store')
    emit('sdk-1', { type: 'prompt', text: 'the only question' })
    emit('sdk-1', text('The only answer'))
    emit('sdk-1', { type: 'state', state: 'closed', error: null })
    // What Claude Code wrote of the same turn.
    written = [prompt('the only question'), text('The only answer')]
    cleanup()
    for (let n = 0; n < KEEP_ENDED_LOGS; n += 1) {
      emit(`other-${n}`, text('Done'))
      emit(`other-${n}`, { type: 'state', state: 'closed', error: null })
    }
    await vi.waitFor(() => expect(useSessionLogs.getState().logs['sdk-1']).toBeUndefined(), { timeout: ms(10_000) })
    await mountPanel()
    await vi.waitFor(() => expect(screen.getByTestId('transcript-text').textContent).toContain('The only answer'), { timeout: ms(10_000) })
    expect(within(screen.getByTestId('transcript-prompt')).getByText('the only question')).toBeTruthy()
  })

  // worfy-product-session ticket 30: a window that reloaded while a request was open never got its event.
  it('a Session at needs_permission whose request this window never saw: main has none — the chat says so, no card', async () => {
    answers['orchestrator.view'] = () => ({ view: view({ state: 'needs_permission' }) })
    answers['agent.requests'] = () => ({ requests: [] })
    await mountPanel()
    await vi.waitFor(() => expect(screen.getByTestId('session-request-unseen').textContent).toBe('The Session waits for an answer this window cannot show. Interrupt refuses the request.'))
    expect(asked.filter((each) => each.channel === 'agent.requests')).toEqual([{ channel: 'agent.requests', input: { sessionId: 'pending-1' } }])
    expect(screen.queryByTestId('question-card')).toBeNull()
  })

  it('a Session at needs_permission whose request this window never saw: main has it — the card, and no such line', async () => {
    answers['orchestrator.view'] = () => ({ view: view({ state: 'needs_permission' }) })
    const question = { question: 'Which group first?', header: 'Users', multiSelect: false, options: [{ label: 'Teams', description: '', preview: null }, { label: 'Solo', description: '', preview: null }] }
    answers['agent.requests'] = () => ({ requests: [{ type: 'question_request', requestId: 'q-1', toolUseId: 'toolu_q', questions: [question] }] })
    await mountPanel()
    const card = await screen.findByTestId('question-card')
    expect(card.getAttribute('data-resolution')).toBe('open')
    expect(within(card).getByTestId('question-text').textContent).toBe('Which group first?')
    expect(screen.queryByTestId('session-request-unseen')).toBeNull()
  })

  // worfy-polish ticket 147: a background task can wait for an answer while the Session is not at needs_permission,
  // so the window asks main once as it mounts, whatever the state; it shows no line without needs_permission.
  it('a Session that is not at needs_permission asks main once as the panel mounts, and shows no such line', async () => {
    // Fake timers from before the mount: the ask is a timer of ASK_OPEN_REQUESTS_AFTER_MS the panel starts as it mounts.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], now: new Date('2026-11-16T09:00:00Z') })
    try {
      await mountPanel({}, { fakeClock: true })
      await act(() => vi.advanceTimersByTimeAsync(ASK_OPEN_REQUESTS_AFTER_MS * 2))
      await act(() => vi.advanceTimersByTimeAsync(ASK_OPEN_REQUESTS_AFTER_MS * 2))
      expect(asked.filter((each) => each.channel === 'agent.requests')).toHaveLength(1)
      expect(screen.queryByTestId('session-request-unseen')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a message that was not sent never enters the transcript or the history', async () => {
    delete answers['agent.send']
    await mountPanel()
    const field = screen.getByRole('textbox', { name: 'Message Orchestrator' }) as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: 'not delivered' } })
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(asked).toContainEqual({ channel: 'agent.send', input: { sessionId: 'pending-1', text: 'not delivered' } })
    expect(screen.getByRole('alert').textContent).toBe('no agent.send')
    expect(field.value).toBe('not delivered')
    expect(screen.queryByTestId('transcript-prompt')).toBeNull()
    fireEvent.change(field, { target: { value: '' } })
    fireEvent.keyDown(field, { key: 'ArrowUp' })
    expect(field.value).toBe('')
  })

  // worfy-polish ticket 539: after «Stop Sessions and change» of the Project's account a message to the Orchestrator failed.
  describe('a message to a Session that was closed', () => {
    const type = async (name: string, message: string) => {
      const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name })
      fireEvent.change(field, { target: { value: message } })
      await act(async () => {
        fireEvent.keyDown(field, { key: 'Enter' })
      })
      return field
    }
    const given = (...channels: string[]) => asked.filter((each) => channels.includes(each.channel))

    it('the Orchestrator is opened first, and the message goes to the Session it opened', async () => {
      answers['orchestrator.view'] = () => ({ view: view({ state: 'closed' }) })
      answers['orchestrator.open'] = () => view({ sessionId: 'opened-2', state: 'starting', version: 2 })
      await mountPanel()
      const before = asked.length
      await type('Message Orchestrator', 'go on')
      expect(asked.slice(before).filter((each) => ['orchestrator.open', 'agent.send'].includes(each.channel))).toEqual([
        { channel: 'orchestrator.open', input: { projectId: 'alpha' } },
        { channel: 'agent.send', input: { sessionId: 'opened-2', text: 'go on' } },
      ])
    })

    it('one that does not open: the field says why and keeps the message, and nothing is sent', async () => {
      answers['orchestrator.view'] = () => ({ view: view({ state: 'closed' }) })
      await mountPanel()
      delete answers['orchestrator.open']
      const field = await type('Message Orchestrator', 'go on')
      expect(screen.getByRole('alert').textContent).toBe('no orchestrator.open')
      expect(field.value).toBe('go on')
      expect(given('agent.send')).toEqual([])
    })

    // worfy-polish ticket 568: the field said «The Session is not running», and nothing said why.
    it('one that does not start answers its reason: the field says it and keeps the message; then the view shows it, with Retry', async () => {
      answers['orchestrator.view'] = () => ({ view: view({ state: 'closed' }) })
      await mountPanel()
      const failed = view({ sessionId: null, state: 'error', error: 'The login of Claude Code has expired', version: 2 })
      answers['orchestrator.open'] = () => failed
      const field = await type('Message Orchestrator', 'go on')
      expect(screen.getByRole('alert').textContent).toBe('The login of Claude Code has expired')
      expect(field.value).toBe('go on')
      expect(given('agent.send')).toEqual([])

      act(() => handlers.get('orchestrator.changed')?.(failed))
      expect(screen.getByTestId('session-not-started').textContent).toContain('The Session did not start: The login of Claude Code has expired')
      // Tried again, it fails for another reason: that one stands there.
      const again = view({ sessionId: null, state: 'error', error: 'no network', version: 3 })
      answers['orchestrator.open'] = () => again
      const before = given('orchestrator.open').length
      await act(async () => void fireEvent.click(screen.getByTestId('session-not-started-retry')))
      expect(given('orchestrator.open')).toHaveLength(before + 1)
      act(() => handlers.get('orchestrator.changed')?.(again))
      expect(screen.getByTestId('session-not-started-reason').textContent).toBe('no network')
      act(() => handlers.get('orchestrator.changed')?.(view({ sessionId: 'pending-2', state: 'idle', version: 4 })))
      expect(screen.queryByTestId('session-not-started')).toBeNull()
      expect((screen.getByRole('textbox', { name: 'Message Orchestrator' }) as HTMLTextAreaElement).value).toBe('go on')
    })

    it('a Session Node is resumed first, as its Node on the Canvas does', async () => {
      answers['orchestrator.view'] = () => ({ view: null })
      const node = { projectId: 'alpha', nodeId: 'node-1', vendor: 'claude' as const, sessionId: 'live-1', sdkSessionId: 'live-1', state: 'closed' as const, error: null, cwd: '/p', model: 'claude-opus-5-5', version: 1 }
      answers['sessions.start'] = () => ({ ...node, sessionId: 'pending-9', state: 'starting', version: 2 })
      const guard = renderGuard()
      const { SessionPanel } = await import('../../src/renderer/session/SessionView')
      const nodeSessions = await import('../../src/renderer/session/node-sessions')
      guard()
      nodeSessions.acceptSessionNodeView(node)
      render(<SessionPanel projectId="alpha" projectName="alpha" nodeId="node-1" blocks={[]} />)
      await waitFor(() => expect(picker('picker-model').title).toContain('claude-opus-5-5'))
      await type('Message Session', 'go on')
      expect(given('sessions.start', 'agent.send')).toEqual([
        { channel: 'sessions.start', input: { projectId: 'alpha', nodeId: 'node-1' } },
        { channel: 'agent.send', input: { sessionId: 'pending-9', text: 'go on' } },
      ])
    })

    it('a side question starts nothing', async () => {
      answers['orchestrator.view'] = () => ({ view: view({ state: 'closed' }) })
      await mountPanel()
      const before = asked.length
      await type('Message Orchestrator', '/btw What broke?')
      expect(asked.slice(before).map((each) => each.channel)).not.toContain('orchestrator.open')
      expect(given('agent.send')).toEqual([])
    })
  })

  // worfy-polish ticket 319: the field knows a lost answer by the error as the link gives it.
  it('a message whose answer the link lost: the field says it may have been sent', async () => {
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const invoke = bridge.invoke
    bridge.invoke = (channel, input) => (channel === 'agent.send' ? Promise.resolve({ ok: false, error: 'agent.send: Mini is unreachable' }) : invoke(channel, input))
    await mountPanel()
    const field = screen.getByRole('textbox', { name: 'Message Orchestrator' }) as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: 'deploy it' } })
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(screen.getByRole('alert').textContent).toBe('May have been sent: check the transcript before sending again')
    expect(field.value).toBe('deploy it')
    fireEvent.change(field, { target: { value: '' } })
  })

  // The race left from ticket 33: the view recorded the prompt under the temporary id, `renamed`
  // moved it to the final id, and the take-back after a failed send looked under the old id, so the
  // undelivered prompt stayed in the transcript. Prompts now come only from main, after delivery.
  it('a send that fails while `renamed` arrives leaves no prompt under either id', async () => {
    let fail: (value: unknown) => void = () => undefined
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const invoke = bridge.invoke
    bridge.invoke = (channel, input) =>
      channel === 'agent.send'
        ? new Promise((resolve) => {
            fail = resolve
          })
        : invoke(channel, input)
    await mountPanel()
    const field = screen.getByRole('textbox', { name: 'Message Orchestrator' })
    fireEvent.change(field, { target: { value: 'lost' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    emit('sdk-1', { type: 'renamed', from: 'pending-1' })
    await act(async () => {
      fail({ ok: false, error: 'Session pending-1 is closed' })
      await Promise.resolve()
    })
    const store = await import('../../src/renderer/session/store')
    const prompts = Object.values(store.useSessionLogs.getState().logs).flatMap((log) => log.events.filter((event) => event.type === 'notice' && event.kind === 'user'))
    expect(prompts).toEqual([])
    expect(screen.getByRole('alert').textContent).toBe('Session pending-1 is closed')
  })

  // worfy-polish ticket 559: the header said again what the pickers under the input field show.
  it('the header has no Model, Effort or Permissions, and one divider before Week, which stays', async () => {
    await mountPanel()
    const header = screen.getByRole('banner')
    for (const label of ['Model', 'Effort', 'Permissions']) expect(within(header).queryByText(label), label).toBeNull()
    expect(header.textContent).not.toContain('claude-opus-5-5')
    expect(within(header).getByText('Week')).toBeTruthy()
    expect(within(header).getByTestId('session-cost')).toBeTruthy()
    const dividers = header.querySelectorAll('.w-session__divider')
    expect(dividers).toHaveLength(1)
    expect(dividers[0]!.nextElementSibling?.textContent).toMatch(/^Week/)
  })

  // worfy-week ticket 12: a pick shows at once, and the Session runs the model before it until its next system/init.
  it("the model picker's tooltip has the whole name of the model the Session runs on; after a pick, that the Session has not named it yet", async () => {
    const init = (model: string): AgentEvent => ({ type: 'init', sdkSessionId: 'sdk-1', model, permissionMode: 'bypassPermissions', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] })
    const PICKED = 'Picked for the next turn: the Session will name the model then'
    await mountPanel()
    const second = () => picker('picker-model').title.split('\n')[1]
    emit('pending-1', { type: 'settings', settings: DEFAULTS })
    emit('pending-1', init('claude-opus-5-5'))
    expect(second()).toBe('claude-opus-5-5')
    // A change of effort alone is no pick of a model.
    emit('pending-1', { type: 'settings', settings: { ...DEFAULTS, effort: 'high' } })
    expect(second()).toBe('claude-opus-5-5')
    emit('pending-1', { type: 'settings', settings: { ...DEFAULTS, model: 'sonnet' } })
    expect(second()).toBe(PICKED)
    expect(value('picker-model')).toBe('sonnet')
    emit('pending-1', init('claude-sonnet-4-5'))
    expect(second()).toBe('claude-sonnet-4-5')
    // «Default (recommended)»: only the next init says which model it stands for.
    emit('pending-1', { type: 'settings', settings: DEFAULTS })
    expect(second()).toBe(PICKED)
    emit('pending-1', init('claude-opus-5-5'))
    expect(second()).toBe('claude-opus-5-5')
  })

  it('keeps the rows (and an opened Thinking) when the store drops the oldest events', async () => {
    const store = await import('../../src/renderer/session/store')
    const status: AgentEvent = { type: 'status', status: null, permissionMode: null }
    store.acceptAgentEvent({ sessionId: 'pending-1', event: status })
    store.acceptAgentEvent({ sessionId: 'pending-1', event: { type: 'thinking', text: 'a plan', messageId: 'm1', parentToolUseId: null } })
    for (let index = 2; index < store.KEEP_EVENTS; index += 1) store.acceptAgentEvent({ sessionId: 'pending-1', event: status })
    await mountPanel()
    const toggle = () => screen.getByTestId('work-step')
    expect(toggle().getAttribute('aria-label')).toBe('Thinking')
    fireEvent.click(toggle())
    expect(screen.getByText('a plan')).toBeTruthy()
    emit('pending-1', status)
    expect(store.useSessionLogs.getState().logs['pending-1']?.first).toBe(1)
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('a plan')).toBeTruthy()
  })

  it('interrupts the running turn from the header', async () => {
    answers['orchestrator.view'] = () => ({ view: view({ state: 'busy' }) })
    await mountPanel()
    fireEvent.click(screen.getByTestId('session-interrupt'))
    await waitFor(() => expect(asked).toContainEqual({ channel: 'agent.interrupt', input: { sessionId: 'pending-1' } }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // worfy-polish ticket 561: Interrupt ends the background agents of the Session too, so it asks while any works.
  describe.each(['session-interrupt', 'input-interrupt'])('%s while a background agent works', (button) => {
    const interrupts = () => asked.filter((each) => each.channel === 'agent.interrupt').map((each) => each.input)
    const press = (testId: string) => act(async () => void fireEvent.click(screen.getByTestId(testId)))
    beforeEach(async () => {
      answers['orchestrator.view'] = () => ({ view: view({ state: 'busy' }) })
      answers['agent.controls'] = () => ({ settings: DEFAULTS, queue: { items: [], paused: false }, backgroundTasks: [{ taskId: 'a', taskType: 'local_agent', description: 'Fix the login' }] })
      await mountPanel()
      await press(button)
      expect(within(screen.getByRole('dialog', { name: 'Interrupt the turn and the background tasks?' })).getByText('Fix the login')).toBeTruthy()
      expect(interrupts()).toEqual([])
    })

    it('Keep working and Esc send nothing', async () => {
      await press('interrupt-question-keep')
      expect(screen.queryByRole('dialog')).toBeNull()
      await press(button)
      await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(interrupts()).toEqual([])
    })

    it('Interrupt sends one', async () => {
      await press('interrupt-question-confirm')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(interrupts()).toEqual([{ sessionId: 'pending-1' }])
    })
  })

  it('says that nothing was interrupted when main found no turn, and why an Interrupt failed (worfy-polish ticket 443)', async () => {
    const { toasts } = await import('../../src/renderer/toast/toasts')
    const shown = () => toasts.getState().toasts.filter((toast) => toast.id === 'interrupt').map(({ kind, text }) => ({ kind, text }))
    answers['orchestrator.view'] = () => ({ view: view({ state: 'busy' }) })
    await mountPanel()
    const press = () => act(async () => void fireEvent.click(screen.getByTestId('session-interrupt')))
    await press()
    expect(shown()).toEqual([])
    answers['agent.interrupt'] = () => ({ interrupted: false })
    await press()
    expect(shown()).toEqual([{ kind: 'info', text: 'Nothing to interrupt: no turn runs any more' }])
    answers['agent.interrupt'] = () => {
      throw new Error('agent.interrupt failed: Session pending-1 is gone')
    }
    await press()
    expect(shown()).toEqual([{ kind: 'error', text: 'Interrupt did not go through: Session pending-1 is gone' }])
  })

  // mutation-2026-12-13-r11 ticket 06: a turn waiting for a permission answer still runs, and the
  // chat's own line points at Interrupt — so the header's Interrupt stays enabled and stops the turn.
  it('interrupts from the header while the Session waits for a permission answer this window cannot show', async () => {
    answers['orchestrator.view'] = () => ({ view: view({ state: 'needs_permission' }) })
    answers['agent.requests'] = () => ({ requests: [] })
    await mountPanel()
    await vi.waitFor(() => expect(screen.getByTestId('session-request-unseen').textContent).toBe('The Session waits for an answer this window cannot show. Interrupt refuses the request.'))
    const interrupt = screen.getByTestId('session-interrupt') as HTMLButtonElement
    expect(interrupt.textContent).toMatch(/^Interrupt/u)
    expect(interrupt.disabled).toBe(false)
    fireEvent.click(interrupt)
    await waitFor(() => expect(asked).toContainEqual({ channel: 'agent.interrupt', input: { sessionId: 'pending-1' } }))
  })

  // worfy-polish ticket 208: SnippetRuns around the chat's Transcript.
  it('a command block of the chat has Run, over the Session Claude Code names', async () => {
    answers['terminal.snippet.list'] = () => []
    answers['terminal.snippet.run'] = () => undefined
    answers['orchestrator.view'] = () => ({ view: view({ sessionId: 'sdk-1' }) })
    await mountPanel()
    emit('sdk-1', text('```bash\nls -l\n```'))
    await act(async () => void fireEvent.click(await screen.findByTestId('code-run')))
    expect(asked).toContainEqual({ channel: 'terminal.snippet.list', input: { projectId: 'alpha', sessionId: 'sdk-1' } })
    expect(asked).toContainEqual({ channel: 'terminal.snippet.run', input: expect.objectContaining({ projectId: 'alpha', sessionId: 'sdk-1', command: 'ls -l' }) })
  })

  it('draws a rail block from a file in rail/ without any change to the panel', async () => {
    await mountPanel({ './Binding.tsx': { default: (props: RailBlockProps) => <p>{`bound to ${props.nodeId} · ${props.sessionId}`}</p>, order: 10 } })
    expect(within(screen.getByTestId('session-rail')).getByText('bound to orch · pending-1')).toBeTruthy()
  })

  // worfy-multi-vendor ticket 24: the agent's messages carry the name of the Session's Vendor, the
  // header and the rail its VendorBadge; the Orchestrator stays «orch» with no badge.
  describe('the Vendor of a Session Node', () => {
    async function mountNode(vendor: 'claude' | 'codex', model = 'gpt-5.5') {
      answers['orchestrator.view'] = () => ({ view: null })
      const guard = renderGuard()
      const { SessionPanel } = await import('../../src/renderer/session/SessionView')
      const { railBlocks } = await import('../../src/renderer/session/rail/index')
      const nodeSessions = await import('../../src/renderer/session/node-sessions')
      guard()
      nodeSessions.acceptSessionNodeView({ projectId: 'alpha', nodeId: 'node-1', vendor, sessionId: 'thr-1', sdkSessionId: null, state: 'idle', error: null, cwd: '/p', model, version: 1 })
      render(<SessionPanel projectId="alpha" projectName="alpha" nodeId="node-1" blocks={railBlocks.filter((block) => block.id === 'VendorRail')} />)
      await vi.waitFor(() => expect(picker('picker-model').title).toBe(model === '' ? 'Default model' : `Default model\n${model}`))
    }

    it('a Codex Session: its answers are labelled «codex», the header and the rail show the Codex badge', async () => {
      await mountNode('codex')
      emit('thr-1', { type: 'prompt', text: 'hi' })
      emit('thr-1', text('hello from Codex'))
      const answer = screen.getByTestId('transcript-text')
      expect(within(answer).getByText('codex')).toBeTruthy()
      expect(within(answer).queryByText('claude')).toBeNull()
      expect(screen.getByTestId('session-vendor').textContent).toBe('Codex')
      expect(screen.getByTestId('session-vendor').dataset.vendor).toBe('codex')
      expect(within(screen.getByTestId('session-rail')).getByTestId('vendor-rail-badge').textContent).toBe('Codex')
    })

    // worfy-polish 52, and 559, which moved both from the header to the tooltips of the pickers.
    it("a Codex Session's pickers: the model init names, none for an empty name; with no level picked the level Codex runs at by itself", async () => {
      const init = (model: string): AgentEvent => ({ type: 'init', sdkSessionId: 'thr-1', model, permissionMode: 'full-access', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: '0.166.0', slashCommands: [] })
      answers['agent.models'] = () => ({
        models: [
          { value: null, displayName: 'Default (GPT-5.5)', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
          { value: 'gpt-5.5', displayName: 'GPT-5.5', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
          { value: 'gpt-5.4', displayName: 'GPT-5.4', efforts: ['low', 'high'], defaultEffort: 'low' },
        ],
      })
      // A view and an init with an empty model name: unknown, as none is — and the effort is Codex's default model's.
      await mountNode('codex', '')
      const model = () => picker('picker-model').title
      const effort = () => picker('picker-effort').title
      const runsAt = (level: string) => `No level is picked: Codex runs at ${level}, its default for this Session`
      emit('thr-1', { type: 'settings', settings: { model: null, effort: null, permissionMode: 'bypassPermissions' } })
      await vi.waitFor(() => expect(effort()).toBe(runsAt('medium')))
      expect(model()).toBe('Default (GPT-5.5)')
      emit('thr-1', init(''))
      expect(model()).toBe('Default (GPT-5.5)')
      expect(effort()).toBe(runsAt('medium'))
      const askedModels = () => asked.filter((each) => each.channel === 'agent.models').length
      const before = askedModels()
      emit('thr-1', init('gpt-5.4'))
      expect(model()).toBe('Default (GPT-5.5)\ngpt-5.4')
      expect(effort()).toBe(runsAt('low'))
      // Main is asked again: the row of the model the Session runs names the level it took when it started.
      await vi.waitFor(() => expect(askedModels()).toBeGreaterThan(before))
      // Another model picked, no init yet: its default level, though the Session has not run it.
      emit('thr-1', { type: 'settings', settings: { model: 'gpt-5.5', effort: null, permissionMode: 'bypassPermissions' } })
      expect(effort()).toBe(runsAt('medium'))
      emit('thr-1', { type: 'settings', settings: { model: 'gpt-5.4', effort: null, permissionMode: 'bypassPermissions' } })
      expect(effort()).toBe(runsAt('low'))
      // A level picked: the button shows it, the tooltip whose word it is.
      emit('thr-1', { type: 'settings', settings: { model: 'gpt-5.4', effort: 'high', permissionMode: 'bypassPermissions' } })
      expect(effort()).toBe('The level worfy asked Codex for')
      expect(value('picker-effort')).toBe('high')
      // Default picked again: the level of the default model, whose name the next init says.
      emit('thr-1', { type: 'settings', settings: { model: null, effort: null, permissionMode: 'bypassPermissions' } })
      expect(model()).toBe('Default (GPT-5.5)\nPicked for the next turn: the Session will name the model then')
      expect(effort()).toBe(runsAt('medium'))
      emit('thr-1', init('gpt-5.5'))
      expect(model()).toBe('Default (GPT-5.5)\ngpt-5.5')
      expect(effort()).toBe(runsAt('medium'))
    })

    it('a Codex Session whose model/list names no default level: the tooltip of Effort says so and names none', async () => {
      answers['agent.models'] = () => ({ models: [] })
      await mountNode('codex')
      emit('thr-1', { type: 'settings', settings: { model: null, effort: null, permissionMode: 'bypassPermissions' } })
      await vi.waitFor(() => expect(asked.some((each) => each.channel === 'agent.models')).toBe(true))
      expect(picker('picker-effort').title).toBe("No level is picked: Codex runs the model's default level")
    })

    it('a Claude Code Session: the tooltip of Effort names no default level, even when a model row does', async () => {
      answers['agent.models'] = () => ({ models: [{ value: null, displayName: 'Default model', efforts: ['high'], defaultEffort: 'high' }] })
      await mountNode('claude')
      emit('thr-1', { type: 'settings', settings: { model: null, effort: null, permissionMode: 'bypassPermissions' } })
      await vi.waitFor(() => expect(asked.some((each) => each.channel === 'agent.models')).toBe(true))
      expect(picker('picker-effort').title).toBe('Claude Code does not report the effort it applies: this is the level worfy asked for')
    })

    it('a Claude Code Session: «claude», and the badge says Claude Code', async () => {
      await mountNode('claude')
      emit('thr-1', text('hello from Claude'))
      expect(within(screen.getByTestId('transcript-text')).getByText('claude')).toBeTruthy()
      expect(screen.getByTestId('session-vendor').textContent).toBe('Claude Code')
    })

    it('the Orchestrator: «orch», and no Vendor badge in the header', async () => {
      await mountPanel()
      emit('pending-1', text('status block'))
      expect(within(screen.getByTestId('transcript-text')).getByText('orch')).toBeTruthy()
      expect(screen.queryByTestId('session-vendor')).toBeNull()
    })
  })

  // worfy-product-session ticket 07: a Session of kind `product` has its own body — the Mind map, a
  // divider, the chat and the agents strip — and no Binding; any other Session keeps the plain body.
  describe('a Product Session', () => {
    const blocks = {
      './BindingRail.tsx': { default: (props: RailBlockProps) => <p>{`bound to ${props.nodeId}`}</p>, order: 10 },
      './SubagentsRail.tsx': { default: () => <p>subagents list</p>, order: 20 },
    }
    async function mountKind(kind: 'product' | undefined, state: 'idle' | 'busy' = 'idle') {
      answers['orchestrator.view'] = () => ({ view: null })
      const guard = renderGuard()
      const { SessionPanel } = await import('../../src/renderer/session/SessionView')
      const { collectRailBlocks: collect } = await import('../../src/renderer/session/rail/index')
      const nodeSessions = await import('../../src/renderer/session/node-sessions')
      guard()
      nodeSessions.acceptSessionNodeView({
        projectId: 'alpha',
        nodeId: 'node-1',
        vendor: 'claude',
        ...(kind === undefined ? {} : { kind }),
        sessionId: 'live-1',
        sdkSessionId: null,
        state,
        error: null,
        cwd: '/p',
        model: 'claude-opus-5-5',
        version: 1,
      })
      const view = render(<SessionPanel projectId="alpha" projectName="alpha" nodeId="node-1" blocks={collect(blocks)} />)
      await vi.waitFor(() => expect(screen.getByTestId('session-vendor').textContent).toBe('Claude Code'))
      if (kind === undefined) await vi.waitFor(() => expect(picker('picker-model').title).toContain('claude-opus-5-5'))
      return view.container
    }

    it('draws ProductSessionPanel in place of the plain body: Mind map, divider, chat and agents strip; no rail, no Binding', async () => {
      const container = await mountKind('product')
      expect(screen.getByTestId('product-session-panel')).toBeTruthy()
      expect(container.querySelector('.w-session__body')).toBeNull()
      expect(screen.queryByTestId('session-rail')).toBeNull()
      expect(screen.getByTestId('product-session-map')).toBeTruthy()
      expect(screen.getByRole('separator')).toBeTruthy()
      expect(screen.getByRole('textbox', { name: 'Message Product Session' })).toBeTruthy()
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Product Session · alpha')
      await vi.waitFor(() => expect(screen.getByTestId('product-session-accepted')).toBeTruthy())
      fireEvent.click(screen.getByTestId('product-agents-toggle'))
      // The strip opens the list of the agents by name (ticket 20), not the rail blocks of a plain Session.
      expect(within(screen.getByTestId('product-agents-panel')).getByTestId('product-agents-empty')).toBeTruthy()
      expect(screen.queryByText('subagents list')).toBeNull()
      expect(screen.queryByText('bound to node-1')).toBeNull()
    })

    it('a plain Session keeps the plain body with its rail and Binding', async () => {
      const container = await mountKind(undefined)
      expect(container.querySelector('.w-session__body')).not.toBeNull()
      expect(screen.queryByTestId('product-session-panel')).toBeNull()
      expect(within(screen.getByTestId('session-rail')).getByText('bound to node-1')).toBeTruthy()
      expect(within(screen.getByTestId('session-rail')).getByText('subagents list')).toBeTruthy()
      expect(screen.queryByTestId('product-agents-panel')).toBeNull()
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Session · alpha')
      expect(screen.queryByTestId('product-session-accepted')).toBeNull()
    })

    // worfy-product-session ticket 19 (Q3, Q4 and Q5 of the owner's decisions of 2026-11-08): the header keeps
    // «Product Session», the topic, the Vendor, the state and the share of accepted advice; the chat has its
    // own heading; the input field keeps the text, Send, Interrupt and attaching.
    it('the header of a Product Session has no Model, Effort, Permissions, Cost or Detailed; the Vendor, the state and the advice stay', async () => {
      await mountKind('product')
      const header = screen.getByRole('banner')
      for (const testId of ['session-cost', 'session-detailed']) expect(within(header).queryByTestId(testId), testId).toBeNull()
      for (const label of ['Model', 'Effort', 'Permissions', 'Week']) expect(within(header).queryByText(label), label).toBeNull()
      expect(within(header).getByTestId('session-vendor').textContent).toBe('Claude Code')
      expect(within(header).getByTestId('session-state').textContent).toBe('idle')
      await vi.waitFor(() => expect(within(header).getByTestId('product-session-accepted')).toBeTruthy())
      expect(within(header).getByTestId('session-interrupt')).toBeTruthy()
    })

    // worfy-product-session ticket 27 (Q3 of the owner's decisions of 2026-11-09): the prototype's violet label in
    // place of the icon, Interrupt kept, no layout switch; no advice — no share and no divider. The Session picker went
    // to the row of tabs over the view (worfy-polish ticket 552).
    it('the header of a Product Session carries the violet label, keeps Interrupt, has no Session picker, and shows no share while there is no advice', async () => {
      answers['product.share'] = () => ({ mindMap: { accepted: 0, rejected: 0, pending: 0 }, critic: { accepted: 0, rejected: 0, pending: 0 }, skipped: [] })
      await mountKind('product')
      const header = screen.getByRole('banner')
      expect(within(header).getByTestId('product-session-label').textContent).toBe('Product Session')
      expect(header.querySelector('.w-session__icon')).toBeNull()
      expect(within(header).getByTestId('session-interrupt')).toBeTruthy()
      expect(within(header).queryByRole('combobox')).toBeNull()
      await vi.waitFor(() => expect(asked.some((each) => each.channel === 'product.share')).toBe(true))
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(within(header).queryByTestId('product-session-accepted')).toBeNull()
      expect(header.querySelector('.w-session__divider')).toBeNull()
      expect(within(header).queryByText(/50 \/ 50|60 \/ 40/u)).toBeNull()
    })

    // worfy-polish ticket 137 (the owner's screenshot of 2026-11-20): in a narrow header the share of advice gives way
    // first, its divider with it; the state chip keeps its word in an element of its own, which a narrow header hides
    // from sight only. The widths are the e2e's (product-session.spec.ts, «a narrow Product Session header»).
    it('a narrow Product Session header: the share gives way first, the chip keeps its word', async () => {
      await mountKind('product')
      const header = screen.getByRole('banner')
      await vi.waitFor(() => expect(within(header).getByTestId('product-session-accepted')).toBeTruthy())
      const share = within(header).getByTestId('product-session-advice')
      expect(share.classList.contains('w-session__advice')).toBe(true)
      expect(share.querySelector('.w-session__divider')).not.toBeNull()
      expect(within(share).getByTestId('product-session-accepted')).toBeTruthy()
      expect(header.querySelectorAll('.w-session__divider')).toHaveLength(1)

      const state = within(header).getByTestId('session-state')
      expect(state.textContent).toBe('idle')
      expect(state.querySelector('.w-session__state-word')?.textContent).toBe('idle')
      expect(state.getAttribute('data-kit-hint')).toBe('idle')
      expect(state.hasAttribute('title')).toBe(false)
    })

    // worfy-polish ticket 211: a Product Session has no icon, so «← Orchestrator» there stood in place of nothing. Its
    // 34 px came out of the share of accepted advice, which gives way first: in a 1160 px window with the sidebar open
    // the share shrank to 0 px (macOS, CI run 47438407598). The violet label stands first, as before the button came.
    it('a Product Session has no «← Orchestrator»: the violet label stands first in its header', async () => {
      await mountKind('product')
      const header = screen.getByRole('banner')
      expect(within(header).queryByRole('button', { name: 'Go to Orchestrator' })).toBeNull()
      expect(header.firstElementChild).toBe(within(header).getByTestId('product-session-label'))
    })

    it('a plain Session has «← Orchestrator» in place of its icon and no Product Session label', async () => {
      await mountKind(undefined)
      const header = screen.getByRole('banner')
      // Not the Orchestrator: the way back to it stands where the icon stood (worfy-project-panel ticket 03).
      expect(header.querySelector('.w-session__icon')).toBeNull()
      expect(header.firstElementChild).toBe(within(header).getByRole('button', { name: 'Go to Orchestrator' }))
      expect(within(header).queryByTestId('product-session-label')).toBeNull()
      expect(header.querySelector('.w-session__divider')).not.toBeNull()
    })

    // Review of PR #1695: the topic in the header (Q3) — its title from map.md, the folder name while it has
    // none, the Project's name before a topic is known (the test above: «Product Session · alpha»).
    it('the header of a Product Session names the topic its Mind map shows: the title of map.md, else the folder name', async () => {
      vi.doMock('../../src/renderer/product/MindMap', () => ({ MindMap: () => <p>the Mind map</p> }))
      localStorage.setItem('worfy.productSession.topic:alpha:node-1', 'pricing-demo')
      let title: string | null = 'Pricing for small teams'
      answers['product.topic'] = (input) => ({
        projectId: 'alpha',
        name: (input as { name: string }).name,
        topic: { name: 'pricing-demo', folder: 'docs/product/pricing-demo', title, sections: [], tickets: [], nodes: [], errors: [] },
      })
      try {
        await mountKind('product')
        const heading = screen.getByRole('heading', { level: 1 })
        await vi.waitFor(() => expect(heading.textContent).toBe('Product Session · Pricing for small teams'))
        expect(screen.getByTestId('product-session-topic').textContent).toBe('Pricing for small teams')
        cleanup()
        title = null
        vi.resetModules()
        await mountKind('product')
        await vi.waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Product Session · pricing-demo'))
      } finally {
        localStorage.removeItem('worfy.productSession.topic:alpha:node-1')
        vi.doUnmock('../../src/renderer/product/MindMap')
      }
    })

    it('the chat of a Product Session is headed «Conversation with the advisor», with the Vendor', async () => {
      await mountKind('product')
      const head = screen.getByTestId('product-chat-head')
      expect(head.textContent).toContain('Conversation with the advisor')
      expect(within(head).getByTestId('product-chat-vendor').textContent).toBe('Claude Code')
    })

    it('the input field of a Product Session keeps the text, Send and attaching; no pickers, context meter, queue or hint', async () => {
      await mountKind('product')
      const input = screen.getByTestId('message-input')
      expect(within(input).getByRole('textbox', { name: 'Message Product Session' })).toBeTruthy()
      expect(within(input).getByTestId('input-send')).toBeTruthy()
      expect(within(input).getByTestId('input-attach')).toBeTruthy()
      for (const testId of ['picker-model', 'picker-effort', 'picker-permissions', 'context-meter', 'queue']) expect(within(input).queryByTestId(testId), testId).toBeNull()
      expect(input.querySelector('.w-composer__hint')).toBeNull()
      expect(input.querySelector('[data-item="Pickers"], [data-item="ContextMeter"], [data-item="Queue"]')).toBeNull()
    })

    // worfy-polish ticket 133 (owner 2026-11-20): the header's Interrupt stops the turn, so the field's line has no
    // Interrupt of its own; Send is an icon button named «Send» whose tooltip names the key.
    it('a Product Session\'s field has no Interrupt during a turn: the header has it, names no key, and Esc in the field interrupts nothing', async () => {
      await mountKind('product', 'busy')
      const input = screen.getByTestId('message-input')
      expect(within(input).queryByTestId('input-interrupt')).toBeNull()
      expect(within(input).queryByText('Interrupt')).toBeNull()
      const header = within(screen.getByRole('banner')).getByTestId<HTMLButtonElement>('session-interrupt')
      expect(header.disabled).toBe(false)
      expect(header.textContent).toBe('Interrupt')
      const interrupts = () => asked.filter((each) => each.channel === 'agent.interrupt')
      const field = within(input).getByRole('textbox', { name: 'Message Product Session' })
      for (let press = 0; press < 10; press++) fireEvent.keyDown(field, { key: 'Escape' })
      expect(interrupts()).toEqual([])
      fireEvent.click(header)
      await waitFor(() => expect(interrupts()).toEqual([{ channel: 'agent.interrupt', input: { sessionId: 'live-1' } }]))
    })

    it('a Product Session\'s Interrupt asks while the advisor\'s agents work in the background (worfy-polish ticket 561)', async () => {
      answers['agent.controls'] = () => ({ settings: DEFAULTS, queue: { items: [], paused: false }, backgroundTasks: [{ taskId: 'a', taskType: 'local_agent', description: 'Review the pricing spec' }] })
      await mountKind('product', 'busy')
      const interrupts = () => asked.filter((each) => each.channel === 'agent.interrupt')
      const press = (testId: string) => act(async () => void fireEvent.click(screen.getByTestId(testId)))
      await press('session-interrupt')
      expect(screen.getByTestId('interrupt-question-list').textContent).toBe('Review the pricing spec')
      await press('interrupt-question-keep')
      expect(interrupts()).toEqual([])
      await press('session-interrupt')
      await press('interrupt-question-confirm')
      expect(interrupts()).toEqual([{ channel: 'agent.interrupt', input: { sessionId: 'live-1' } }])
    })

    it.each(['idle', 'busy'] as const)('a Product Session\'s Send (%s) is an icon button named «Send», its tooltip names the key; Return sends (queues during a turn)', async (state) => {
      await mountKind('product', state)
      const send = screen.getByTestId('input-send')
      expect(send.getAttribute('aria-label')).toBe('Send')
      expect(send.textContent).toBe('')
      expect(send.querySelector('svg')).not.toBeNull()
      expect(send.getAttribute('aria-keyshortcuts')).toBe('Enter')
      expect(send.getAttribute('aria-description')).toMatch(state === 'idle' ? /^Send \((⏎|Enter)\)$/u : /^Send \((⏎|Enter)\) — queued until the turn ends$/u)
      // An empty field: inactive, yet focusable with its tooltip (Tooltip kit); a click sends nothing.
      expect(send.getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(send)
      expect(asked.some((each) => each.channel === 'agent.send')).toBe(false)
      const field = screen.getByRole('textbox', { name: 'Message Product Session' })
      fireEvent.change(field, { target: { value: `from ${state}` } })
      expect(send.getAttribute('aria-disabled')).toBeNull()
      await act(async () => {
        fireEvent.keyDown(field, { key: 'Enter' })
      })
      expect(asked).toContainEqual({ channel: 'agent.send', input: { sessionId: 'live-1', text: `from ${state}` } })
    })

    // worfy-mcp-live ticket 09 (owner 2026-11-12, Q9, Q10): the chip «MCP n/m» stands in the bar under the input
    // field, beside the context meter, no longer in the header; a Product Session shows it nowhere, as before.
    const MCP_ROWS = [{ name: 'example-notes', status: 'connected', tools: 1, error: null, source: 'user', sourceWord: null, actions: [] }]

    it('a Session Node shows the chip «MCP n/m» in the bar under its input field, left of the context meter, not in its header', async () => {
      answers['agent.mcp'] = () => ({ servers: MCP_ROWS })
      await mountKind(undefined)
      const input = screen.getByTestId('message-input')
      const chip = await vi.waitFor(() => within(input).getByTestId('session-mcp'))
      expect(within(chip).getByTestId('session-mcp-count').textContent).toBe('1/1')
      expect(within(screen.getByRole('banner')).queryByTestId('session-mcp')).toBeNull()
      const hint = input.querySelector('[data-line="hint"]')
      const items = [...(hint?.querySelectorAll<HTMLElement>('[data-item]') ?? [])].map((each) => each.dataset.item)
      expect(items.indexOf('McpServers')).toBeGreaterThanOrEqual(0)
      expect(items.indexOf('McpServers')).toBe(items.indexOf('ContextMeter') - 1)
    })

    it('a Product Session shows no chip of MCP servers, neither in its header nor under its field', async () => {
      answers['agent.mcp'] = () => ({ servers: MCP_ROWS })
      await mountKind('product')
      await act(async () => {})
      expect(screen.queryByTestId('session-mcp')).toBeNull()
      expect(screen.getByTestId('message-input').querySelector('[data-item="McpServers"]')).toBeNull()
    })

    it('a plain Session keeps its header facts, Detailed, the input field\'s bar and no chat heading', async () => {
      await mountKind(undefined)
      const header = screen.getByRole('banner')
      for (const testId of ['session-cost', 'session-detailed', 'session-vendor', 'session-state']) expect(within(header).getByTestId(testId), testId).toBeTruthy()
      expect(screen.queryByTestId('product-chat-head')).toBeNull()
      const input = screen.getByTestId('message-input')
      await vi.waitFor(() => expect(within(input).getByTestId<HTMLButtonElement>('picker-model').disabled).toBe(false))
      expect(within(input).getByTestId('picker-effort')).toBeTruthy()
      expect(within(input).getByTestId('context-meter')).toBeTruthy()
      expect(input.querySelector('.w-composer__hint')).not.toBeNull()
      expect(input.querySelector('[data-item="Queue"]')).not.toBeNull()
    })

    // worfy-agent-turn ticket 05: Transcript | Sequence beside Detailed, which only the Transcript has.
    it('a plain Session switches to Sequence and back: Detailed is hidden while Sequence shows, Interrupt stays', async () => {
      await mountKind(undefined)
      const header = screen.getByRole('banner')
      const switcher = within(header).getByTestId('session-mode')
      expect(within(switcher).getByRole('button', { name: 'Transcript' }).getAttribute('aria-pressed')).toBe('true')
      // Right of the facts, left of Detailed and Interrupt.
      const order = Array.from(header.querySelectorAll('[data-testid="session-mode"], [data-testid="session-detailed"], [data-testid="session-interrupt"]')).map((element) => element.getAttribute('data-testid'))
      expect(order).toEqual(['session-mode', 'session-detailed', 'session-interrupt'])
      fireEvent.click(within(switcher).getByRole('button', { name: 'Sequence' }))
      expect(screen.getByTestId('sequence-view')).toBeTruthy()
      expect(within(header).queryByTestId('session-detailed')).toBeNull()
      expect(within(header).getByTestId('session-interrupt')).toBeTruthy()
      // The input field stays under the Sequence view.
      expect(screen.getByTestId('message-input')).toBeTruthy()
      fireEvent.click(within(switcher).getByRole('button', { name: 'Transcript' }))
      expect(screen.queryByTestId('sequence-view')).toBeNull()
      expect(within(header).getByTestId('session-detailed')).toBeTruthy()
    })

    it('a Product Session has no switch Transcript | Sequence', async () => {
      await mountKind('product')
      expect(within(screen.getByRole('banner')).queryByTestId('session-mode')).toBeNull()
    })
  })
})

describe('opening the Session view', () => {
  // The first import of AppShell transforms the whole shell: about 0.35 s in its test on the Mac,
  // 0.45–1.6 s on the macOS runner of CI. Done here, the test only evaluates it again.
  beforeAll(async () => {
    await import('../../src/renderer/shell/AppShell')
  })

  it('a double click on the Orchestrator Node switches the window to its Session', async () => {
    const guard = renderGuard()
    const navigation = await import('../../src/renderer/session/navigation')
    const { default: OrchestratorNode } = await import('../../src/renderer/canvas/nodes/OrchestratorNode')
    const props = { id: 'orch', data: { node: { data: {} } }, selected: false } as unknown as CanvasNodeProps
    guard()
    render(
      <ReactFlowProvider>
        <OrchestratorNode {...props} />
      </ReactFlowProvider>,
    )
    await screen.findByText('claude-opus-5-5')
    expect(navigation.useNavigation.getState().view).toBe('canvas')
    fireEvent.doubleClick(screen.getByTestId('orchestrator-node'))
    expect(navigation.useNavigation.getState()).toMatchObject({ view: 'session', opened: { alpha: { nodeId: 'orch', projectId: 'alpha' } } })
  })

  it('AppShell follows a view given from outside and reports the switch', async () => {
    const guard = renderGuard()
    const { AppShell } = await import('../../src/renderer/shell/AppShell')
    const onViewChange = vi.fn()
    guard()
    const { container } = render(<AppShell view="session" onViewChange={onViewChange} canvas={<p>canvas</p>} session={<p>session</p>} />)
    expect((container.querySelector('[data-view="session"]') as HTMLElement).hidden).toBe(false)
    expect((container.querySelector('[data-view="canvas"]') as HTMLElement).hidden).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /Canvas/ }))
    expect(onViewChange).toHaveBeenCalledWith('canvas')
  })
})

describe('Transcript: following the bottom', () => {
  type Observed = { callback: () => void; element: Element | null }
  let observers: Observed[] = []
  const globals = globalThis as { ResizeObserver?: unknown }
  let had: unknown

  beforeEach(() => {
    observers = []
    had = globals.ResizeObserver
    globals.ResizeObserver = class {
      private readonly entry: Observed
      constructor(callback: () => void) {
        this.entry = { callback, element: null }
        observers.push(this.entry)
      }
      observe(element: Element) {
        this.entry.element = element
      }
      disconnect() {
        this.entry.element = null
      }
    }
  })

  afterEach(() => {
    globals.ResizeObserver = had
  })

  /** Gives the log a fixed geometry jsdom does not compute, and a scrollTop that keeps what is set. */
  function geometry(element: HTMLElement, sizes: { scrollHeight: number; clientHeight: number }) {
    let top = 0
    Object.defineProperty(element, 'scrollHeight', { configurable: true, get: () => sizes.scrollHeight })
    Object.defineProperty(element, 'clientHeight', { configurable: true, get: () => sizes.clientHeight })
    Object.defineProperty(element, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => (top = value) })
  }

  const resize = () => act(() => observers.filter((entry) => entry.element !== null).forEach((entry) => entry.callback()))

  it('scrolls to the newest row when the log is shown again or resized, if the reader was at the bottom', async () => {
    const guard = renderGuard()
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    guard()
    const { rerender } = render(<Transcript events={[prompt('a')]} />)
    const log = screen.getByTestId('transcript')
    // Hidden (the Canvas is on screen): no height, so the new row cannot be followed yet.
    const sizes = { scrollHeight: 0, clientHeight: 0 }
    geometry(log, sizes)
    rerender(<Transcript events={[prompt('a'), text('a long answer')]} />)
    expect(log.scrollTop).toBe(0)
    // Shown again: the log gets its height, and the observer brings the newest row into view.
    sizes.scrollHeight = 900
    sizes.clientHeight = 300
    resize()
    expect(log.scrollTop).toBe(900)
  })

  it('leaves the scroll alone on a resize once the reader scrolled up', async () => {
    const guard = renderGuard()
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    guard()
    render(<Transcript events={[prompt('a'), text('answer')]} />)
    const log = screen.getByTestId('transcript')
    geometry(log, { scrollHeight: 900, clientHeight: 300 })
    log.scrollTop = 100
    fireEvent.scroll(log)
    resize()
    expect(log.scrollTop).toBe(100)
  })
})

describe('row times (ticket 14)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  // A transcript file of the fixture home: its first record is the user's prompt.
  const FIXTURE = Object.values(
    import.meta.glob<string>('../fixtures/claude-home/projects/-Users-test-projects-agents/77777777-7777-4777-8777-777777777777.jsonl', { query: '?raw', import: 'default', eager: true }),
  )[0]
  const PROMPT_AT = Date.parse('2026-06-01T10:00:00.000Z')
  const fixtureEvents = (): AgentEvent[] => mainThreadEvents(parseTranscriptLines((FIXTURE ?? '').split('\n').filter((line) => line.length > 0)))
  const two = (value: number) => String(value).padStart(2, '0')
  const clock = (at: number) => {
    const date = new Date(at)
    return `${two(date.getHours())}:${two(date.getMinutes())}`
  }
  const full = (at: number) => {
    const date = new Date(at)
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${clock(at)}:${two(date.getSeconds())}`
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

  async function renderAt(now: number, events: readonly AgentEvent[]) {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    const guard = renderGuard()
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    guard()
    render(<Transcript events={events} />)
  }

  it('shows the time of the prompt record from the transcript file, with seconds in the tooltip', async () => {
    await renderAt(PROMPT_AT + 60_000, fixtureEvents())
    const row = screen.getAllByTestId('transcript-prompt')[0] as HTMLElement
    const time = within(row).getByTestId('transcript-time')
    expect(within(time).getByTestId('transcript-clock').textContent).toBe(clock(PROMPT_AT))
    expect(within(time).queryByTestId('transcript-date')).toBeNull()
    expect(time.getAttribute('title')).toBe(full(PROMPT_AT))
    expect(time.getAttribute('datetime')).toBe('2026-06-01T10:00:00.000Z')
    // The shared RowTime (row-time.ts, worfy-polish 171) keeps the transcript's own class by default.
    expect(time.className).toBe('w-tr__time')
  })

  it('adds the date to a record older than a day, and the year to one of another year', async () => {
    const lastYear = new Date(2025, 11, 31, 23, 5, 9).getTime()
    await renderAt(PROMPT_AT + 3 * DAY, [...fixtureEvents(), { ...prompt('last year'), at: lastYear }])
    const rows = screen.getAllByTestId('transcript-prompt')
    const first = within(rows[0] as HTMLElement).getByTestId('transcript-time')
    const day = new Date(PROMPT_AT)
    expect(within(first).getByTestId('transcript-date').textContent).toBe(`${MONTHS[day.getMonth()]} ${day.getDate()}`)
    expect(within(first).getByTestId('transcript-clock').textContent).toBe(clock(PROMPT_AT))
    const old = within(rows[rows.length - 1] as HTMLElement).getByTestId('transcript-time')
    expect(within(old).getByTestId('transcript-date').textContent).toBe("Dec 31 '25")
    expect(within(old).getByTestId('transcript-clock').textContent).toBe('23:05')
    expect(old.getAttribute('title')).toBe('2025-12-31 23:05:09')
  })

  it('dates the rows of yesterday once midnight passes while the view stays open', async () => {
    const lateEvening = new Date(2026, 9, 6, 23, 59, 0).getTime()
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(lateEvening)
    const guard = renderGuard()
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    guard()
    render(<Transcript events={[{ ...prompt('before midnight'), at: lateEvening - 60_000 }]} />)
    const time = screen.getByTestId('transcript-time')
    expect(within(time).queryByTestId('transcript-date')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(2 * 60_000)
    })
    expect(within(screen.getByTestId('transcript-time')).getByTestId('transcript-date').textContent).toBe('Oct 6')
    expect(within(screen.getByTestId('transcript-time')).getByTestId('transcript-clock').textContent).toBe('23:58')
  })

  it('shows the time on prompt, hook, subagent and notice rows; the answer keeps it in the tooltip of its label; a row without a time shows none', async () => {
    await renderAt(NOW, [
      { ...prompt('hi'), at: NOW - 60_000 },
      { ...text('answer'), at: NOW - 50_000 },
      { type: 'hook', hookEvent: 'Stop', hookName: 'gate', exitCode: 0, outcome: 'success', stdout: '', stderr: '', at: NOW - 40_000 },
      { type: 'subagent', phase: 'started', taskId: 'k', toolUseId: null, description: 'verify-08', subagentType: null, status: null, summary: null, at: NOW - 30_000 },
      { type: 'notice', kind: 'notification', text: 'verify-08 finished', at: NOW - 20_000 },
      prompt('no time'),
    ])
    for (const [testId, at] of [
      ['transcript-hook', NOW - 40_000],
      ['transcript-subagent', NOW - 30_000],
      ['transcript-notice', NOW - 20_000],
    ] as const) {
      expect(within(screen.getByTestId(testId)).getByTestId('transcript-clock').textContent).toBe(clock(at))
    }
    const prompts = screen.getAllByTestId('transcript-prompt')
    expect(within(prompts[0] as HTMLElement).getByTestId('transcript-clock').textContent).toBe(clock(NOW - 60_000))
    expect(within(prompts[1] as HTMLElement).queryByTestId('transcript-time')).toBeNull()
    const answer = screen.getByTestId('transcript-text')
    expect(within(answer).queryByTestId('transcript-time')).toBeNull()
    expect(within(answer).getByText('claude').closest('[title]')?.getAttribute('title')).toBe(full(NOW - 50_000))
  })
})

describe('a notice with a link (worfy-auth-check ticket 08)', () => {
  it('«Open Health check» under the notice of a Codex Session without GH_TOKEN opens Settings → Health; a notice without one has no link', async () => {
    const guard = renderGuard()
    const [{ Transcript }, { useSettingsWindow }] = await Promise.all([import('../../src/renderer/session/Transcript'), import('../../src/renderer/settings/settings-window')])
    guard()
    act(() => useSettingsWindow.setState({ open: false, section: null }))
    render(
      <Transcript
        events={[
          { type: 'notice', kind: 'notification', text: 'GitHub is not available to this Session: no gh login for octo-user.', action: 'open-health-check' },
          { type: 'notice', kind: 'notification', text: 'verify-08 finished' },
        ]}
      />,
    )
    const [withLink, without] = screen.getAllByTestId('transcript-notice') as [HTMLElement, HTMLElement]
    expect(within(without).queryByRole('button')).toBeNull()
    fireEvent.click(within(withLink).getByRole('button', { name: 'Open Health check' }))
    expect(useSettingsWindow.getState()).toEqual({ open: true, section: 'HealthSection' })
  })

  it('«Harness did not load» stands as a block with its lines, «Open Health» and «Copy details» (worfy-harness-guarantees ticket 07)', async () => {
    const guard = renderGuard()
    const [{ Transcript }, { useSettingsWindow }] = await Promise.all([import('../../src/renderer/session/Transcript'), import('../../src/renderer/settings/settings-window')])
    guard()
    act(() => useSettingsWindow.setState({ open: false, section: null }))
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...globalThis.navigator, clipboard: { writeText } })
    const text = 'worfy · hook-load-failed: Hook load failed: JSON Parse error: Unexpected EOF\nGuards and the gate do not hold in this Session.'
    render(<Transcript events={[{ type: 'notice', kind: 'notification', title: 'Harness did not load', text, action: 'open-health', details: 'Harness did not load\nClaude Code: 2.1.322' }]} />)
    const block = screen.getByTestId('notice-block')
    expect(within(block).getByText('Harness did not load')).toBeTruthy()
    expect(block.textContent).toContain('worfy · hook-load-failed: Hook load failed: JSON Parse error: Unexpected EOF')
    expect(block.textContent).toContain('Guards and the gate do not hold in this Session.')
    fireEvent.click(within(block).getByRole('button', { name: 'Copy details' }))
    expect(writeText).toHaveBeenCalledWith('Harness did not load\nClaude Code: 2.1.322')
    fireEvent.click(within(block).getByRole('button', { name: 'Open Health' }))
    expect(useSettingsWindow.getState()).toEqual({ open: true, section: 'HealthSection' })
    vi.unstubAllGlobals()
  })

  // worfy-polish ticket 324: the Session runs on the window's Machine, and Settings → Health is of this one.
  describe('in a window on a Linked machine', () => {
    beforeEach(() => window.history.replaceState(null, '', '/?machine=machine-mini'))
    afterEach(() => {
      cleanup()
      window.history.replaceState(null, '', '/')
    })

    it.each([
      {
        title: 'the notice «Harness did not load»',
        event: { type: 'notice', kind: 'notification', title: 'Harness did not load', text: 'Guards and the gate do not hold in this Session.', action: 'open-health', details: 'Claude Code: 2.1.322' },
        buttons: ['Copy details'],
      },
      {
        title: 'the notice of a Codex Session without GH_TOKEN',
        event: { type: 'notice', kind: 'notification', text: 'GitHub is not available to this Session: no gh login for octo-user.', action: 'open-health-check' },
        buttons: [],
      },
    ] satisfies { title: string; event: AgentEvent; buttons: string[] }[])('$title names that Machine in place of the link, in words that fit any notice', async ({ event, buttons }) => {
      const guard = renderGuard()
      const [{ Transcript }, { acceptLinkState }] = await Promise.all([import('../../src/renderer/session/Transcript'), import('../../src/renderer/machines/useMachines')])
      guard()
      render(<Transcript events={[event]} />)
      const notice = screen.getByTestId('transcript-notice')
      expect(within(notice).queryAllByRole('button').map((button) => button.textContent)).toEqual(buttons)
      // Before this Machine's link state names it.
      expect(within(notice).getByTestId('health-elsewhere').textContent).toBe('Open Health check on the Linked machine')
      act(() => acceptLinkState({ revision: 1, linked: [{ id: 'machine-mini', name: 'Mini' }] } as never))
      expect(within(notice).getByTestId('health-elsewhere').textContent).toBe('Open Health check on Mini')
    })

    it('a notice without a link names no Machine', async () => {
      const guard = renderGuard()
      const { Transcript } = await import('../../src/renderer/session/Transcript')
      guard()
      render(
        <Transcript
          events={[
            { type: 'notice', kind: 'notification', text: 'verify-08 finished' },
            { type: 'notice', kind: 'notification', title: 'Harness did not load', text: 'Guards do not hold.' },
          ]}
        />,
      )
      expect(screen.getAllByTestId('transcript-notice')).toHaveLength(2)
      expect(screen.queryByTestId('health-elsewhere')).toBeNull()
    })
  })
})
