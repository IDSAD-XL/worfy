// «Move to background» in the Session view (worfy-polish ticket 205; src/renderer/session/move-to-background.ts,
// MoveToBackground.tsx): on the row of a foreground command or Subagent that has run 5 s, in the line «Waiting to send»
// and at the first message of the queue; what it asks main and what it says when main refuses; and where it is not.
// What main does on `agent.moveToBackground` is checked in test/contract/agent-move-to-background.test.ts.
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { CLAUDE_CAPABILITIES } from '../../src/shared/vendors/capabilities'
import { foregroundCalls } from '../../src/renderer/session/move-to-background'
import type { QuoteComment } from '../../src/renderer/session/quote-comments'

const readOnly = vi.hoisted(() => ({ hint: null as string | null }))
vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useReadOnly: () => readOnly.hint,
}))

const PROJECT = 'alpha-0000000a'
const ROOT = '/repo/alpha'
const NODE = 'node-1'
const SDK = '20520520-0205-4205-8205-205205205205'
const LIVE = 'live-205'
/** The clock of every test. */
const NOW = new Date(2026, 11, 3, 12, 0, 0).getTime()
const S = 1000

const call = (id: string, name = 'Bash', rest: Record<string, unknown> = {}): AgentEvent => ({ type: 'tool_use', id, name, input: { command: `run ${id}` }, parentToolUseId: null, ...rest })
const answer = (toolUseId: string, at?: number): AgentEvent => ({ type: 'tool_result', toolUseId, content: 'ok', isError: false, parentToolUseId: null, ...(at === undefined ? {} : { at }) })
const asks = (toolUseId: string, requestId = `r-${toolUseId}`): AgentEvent => ({
  type: 'permission_request',
  requestId,
  subject: 'Bash',
  toolName: 'Bash',
  toolUseId,
  input: {},
  title: null,
  description: null,
  blockedPath: null,
  suggestions: [],
  options: [{ id: 'allow', label: 'Allow', kind: 'allow' }],
})
const allowed = (toolUseId: string, at?: number): AgentEvent => ({ type: 'permission_resolved', requestId: `r-${toolUseId}`, decision: 'allow', ...(at === undefined ? {} : { at }) })
const user = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const state = (value: 'busy' | 'idle' | 'error' | 'closed' | 'starting' | 'needs_permission'): AgentEvent => ({ type: 'state', state: value, error: null })
const init: AgentEvent = { type: 'init', sdkSessionId: SDK, model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', apiKeySource: 'none', cwd: ROOT, claudeCodeVersion: null, slashCommands: [] }
const result: AgentEvent = { type: 'result', subtype: 'success', isError: false, text: 'done', error: null, costUsd: 0, durationMs: 1, numTurns: 1, usage: { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }, interrupted: false, terminalReason: null } as unknown as AgentEvent
const task = (toolUseId: string, phase: 'started' | 'finished', at?: number): AgentEvent => ({ ...(at === undefined ? {} : { at }), type: 'subagent', phase, taskId: `task-${toolUseId}`, toolUseId, description: `run ${toolUseId}`, subagentType: null, status: phase === 'finished' ? 'completed' : null, summary: null })

const ids = (events: readonly AgentEvent[], liveFrom = 0) => foregroundCalls(events, liveFrom).map((each) => each.id)

describe('foregroundCalls', () => {
  it('a Bash call or a Subagent call of the main thread with no result yet, and no call that is neither', () => {
    expect(ids([init, call('a')])).toEqual(['a'])
    expect(ids([init, call('a', 'Agent')])).toEqual(['a'])
    expect(ids([init, call('a', 'Task')])).toEqual(['a'])
    expect(ids([init, call('a', 'Read')])).toEqual([])
    expect(ids([init, call('a', 'Bash', { parentToolUseId: 'b' })])).toEqual([])
    expect(ids([init, call('a'), answer('a')])).toEqual([])
  })

  it('a call that starts in the background is no foreground call', () => {
    expect(ids([init, call('a', 'Bash', { input: { command: 'x', run_in_background: true } })])).toEqual([])
    expect(ids([init, call('a', 'Agent', { input: { run_in_background: false } })])).toEqual(['a'])
    expect(ids([init, call('a', 'Agent', { input: null })])).toEqual(['a'])
    expect(ids([init, call('r', 'Read'), call('b', 'Agent'), { ...task('b', 'started'), isBackgrounded: true } as AgentEvent])).toEqual([])
  })

  it('a call behind one with no result has not begun, and its time counts from that result', () => {
    const two = [init, call('a', 'Bash', { at: 1 }), call('b', 'Bash', { at: 2 })]
    expect(foregroundCalls(two, 0)).toEqual([{ id: 'a', at: 1 }])
    expect(foregroundCalls([...two, answer('a', 500)], 0)).toEqual([{ id: 'b', at: 500 }])
    expect(ids([init, call('r', 'Read'), call('b')])).toEqual([])
    // A result of a call after it says nothing of it.
    expect(foregroundCalls([...two, answer('b', 700)], 0)).toEqual([{ id: 'a', at: 1 }])
    expect(foregroundCalls([init, call('a', 'Bash', { at: 1 }), answer('a', 500), call('b', 'Bash', { at: 600 })], 0)).toEqual([{ id: 'b', at: 600 }])
  })

  it('a call behind an open permission request has not begun, whatever the call that waits is', () => {
    expect(ids([init, call('a'), asks('a'), call('b')])).toEqual([])
    expect(ids([init, call('a', 'Edit'), asks('a'), call('b')])).toEqual([])
    const denied = [init, call('a', 'Edit', { at: 1 }), asks('a'), call('b', 'Bash', { at: 2 }), allowed('a', 300), answer('a', 400)]
    expect(foregroundCalls(denied, 0)).toEqual([{ id: 'b', at: 400 }])
  })

  it('Subagents that run beside each other all run, each since its task began', () => {
    const two = [init, call('a', 'Agent', { at: 1 }), call('b', 'Agent', { at: 1 }), task('a', 'started', 10), task('b', 'started', 11)]
    expect(foregroundCalls(two, 0)).toEqual([
      { id: 'a', at: 1 },
      { id: 'b', at: 11 },
    ])
    expect(foregroundCalls([...two, answer('a', 900)], 0)).toEqual([{ id: 'b', at: 11 }])
    expect(ids([...two, call('c')])).toEqual(['a', 'b'])
  })

  it('a call that waits for a permission answer does not run; one that got it runs since then', () => {
    expect(ids([init, call('a', 'Bash', { at: 1 }), asks('a')])).toEqual([])
    expect(foregroundCalls([init, call('a', 'Bash', { at: 1 }), asks('a'), allowed('a', 900)], 0)).toEqual([{ id: 'a', at: 900 }])
    expect(foregroundCalls([init, call('a', 'Bash', { at: 1 }), asks('b'), allowed('b', 900)], 0)).toEqual([{ id: 'a', at: 1 }])
  })

  it.each([
    ['the end of the turn', [result]],
    ['the start of a turn', [init]],
    ['a Session that is idle', [state('idle'), state('busy')]],
    ['one that died', [state('error'), state('busy')]],
    ['one that closed', [state('closed')]],
    ['one that starts again', [state('starting'), state('busy')]],
  ])('%s leaves the calls before it behind', (_name, between) => {
    expect(ids([init, call('old'), ...between])).toEqual([])
    expect(ids([init, call('old'), ...between, call('new')])).toEqual(['new'])
  })

  it('a turn goes on through its permission requests and through a message the agent took into it', () => {
    expect(ids([init, call('a'), state('needs_permission'), state('busy')])).toEqual(['a'])
    // Sent while the agent ran a turn of its own (worfy-polish ticket 114): it waits for this command.
    expect(ids([init, call('a'), user('where are you?'), state('busy')])).toEqual(['a'])
  })

  it('a window that opened in the middle of a turn reads it from the transcript file, down to the message that began it', () => {
    const file = [user('first'), call('cut off'), user('second'), call('a')]
    expect(ids(file, 4)).toEqual(['a'])
    expect(ids([...file, state('busy'), task('a', 'started')], 4)).toEqual(['a'])
    // A message just sent to a Session that was resumed: the file's last turn is over, whatever it left open.
    expect(ids([...file, user('third'), state('busy')], 4)).toEqual([])
  })
})

const asked: { channel: string; input: unknown }[] = []
let answers: Record<string, (input: unknown) => unknown>
let hear: (payload: unknown) => void

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(NOW)
  readOnly.hint = null
  // Detailed (transcript-view.ts): a row for each call. The line of icons has a test of its own.
  localStorage.setItem(`worfy.transcript.hideTools:session:${LIVE}`, '0')
  asked.length = 0
  answers = {
    'projects.list': () => ({ projects: [{ id: PROJECT, name: 'alpha', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 }),
    'linked.state': () => ({ machines: [] }),
    'claudeHome.sessions': () => ({ live: [], history: [] }),
    'claudeHome.live': () => ({ live: [] }),
    'claudeHome.close': () => ({ closed: true }),
    'claudeHome.transcript': () => ({ found: true, events: [], reset: false, more: false, cursor: { offset: 0, fileId: 'f' } }),
    'orchestrator.view': () => ({ view: null }),
    'sessions.views': () => ({ views: [] }),
    'layout.get': () => ({ projectId: PROJECT, layout: { nodes: [{ id: NODE, kind: 'session', x: 0, y: 0, w: 340, h: 220, hidden: false, locked: false, pinned: false, data: { origin: 'worfy', vendor: 'claude', sessionId: SDK } }], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 }),
    'agent.capabilities': () => CLAUDE_CAPABILITIES,
    'agent.controls': () => ({ settings: { model: null, effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false }, quietSince: null }),
    'agent.moveToBackground': () => ({ refused: null }),
  }
  const bridge = {
    invoke: async (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const given = answers[channel]
      if (given === undefined) return { ok: false, error: `no ${channel}` }
      const value = given(input)
      return value instanceof Error ? { ok: false, error: `${channel} failed: ${value.message}` } : { ok: true, value: await value }
    },
    on: (channel: string, listener: (payload: unknown) => void) => {
      if (channel === 'agent.event') hear = listener
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
const emit = (...events: AgentEvent[]) =>
  act(() => {
    for (const event of events) hear({ sessionId: LIVE, event })
  })

const sessionView = (rest: Record<string, unknown> = {}) => ({ projectId: PROJECT, nodeId: NODE, vendor: 'claude', sessionId: LIVE, sdkSessionId: SDK, state: 'busy', error: null, cwd: ROOT, model: null, version: 1, ...rest })

/** The view of the live Session on its Node, in a turn. */
async function open(rest: Record<string, unknown> = {}) {
  const { SessionPanel } = await import('../../src/renderer/session/SessionView')
  const sessions = await import('../../src/renderer/session/node-sessions')
  sessions.acceptSessionNodeView(sessionView(rest) as never)
  render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId={NODE} blocks={[]} />)
  await pass(0)
  return { become: (next: Record<string, unknown>) => act(() => sessions.acceptSessionNodeView(sessionView({ ...next, version: 2 }) as never)) }
}

const onRows = () => screen.queryAllByTestId('tool-to-background')
const onWaiting = () => screen.queryAllByTestId('waiting-to-background')
/** The props React drew an element with last. */
const propsOf = (element: Element) => (element as unknown as Record<string, Record<string, unknown>>)[Object.keys(element).find((key) => key.startsWith('__reactProps'))!]!
const moves = () => asked.filter((each) => each.channel === 'agent.moveToBackground').map((each) => each.input)
async function toasts() {
  const { toasts: store } = await import('../../src/renderer/toast/toasts')
  return store.getState().toasts.filter((toast) => toast.testId === 'move-to-background-toast').map((toast) => [toast.kind, toast.text])
}
const queue = (...texts: string[]): AgentEvent => ({ type: 'queue', items: texts.map((text, index) => ({ id: `q${index}`, text })), paused: false })

describe('on the row of a running call', () => {
  it('shows after 5 s of work, on a Bash call and a Subagent alone; a press asks main with the id of its row', async () => {
    await open()
    emit(init, call('a'), call('b', 'Agent'), call('c', 'Read'), task('b', 'started'))
    await pass(5 * S - 1)
    expect(onRows()).toEqual([])
    await pass(1)
    expect(onRows().map((button) => button.closest('[data-testid="tool-call"]')?.getAttribute('data-tool'))).toEqual(['Bash', 'Agent'])
    const [first, second] = onRows()
    expect(first!.getAttribute('aria-label')).toBe('Move to background')
    expect(first!.title).toContain('Move to background')
    expect(first!.tabIndex).toBe(0)
    await act(async () => void fireEvent.click(second!.querySelector('svg')!))
    expect(moves()).toEqual([{ sessionId: LIVE, toolUseId: 'b' }])
    // Moved, before its result is here: not offered again. The other call still is.
    expect(onRows()).toHaveLength(1)
    await act(async () => void fireEvent.click(onRows()[0]!))
    expect(moves()).toEqual([{ sessionId: LIVE, toolUseId: 'b' }, { sessionId: LIVE, toolUseId: 'a' }])
    expect(await toasts()).toEqual([])
  })

  it('the press does not open the row, and neither the row nor its button has a click handler of its own', async () => {
    await open()
    emit(init, call('a'))
    await pass(5 * S)
    const button = onRows()[0]!
    fireEvent.click(button)
    expect(document.querySelector('.w-tr__tool-line')!.getAttribute('aria-expanded')).toBe('false')
    for (const element of [button, button.parentElement!, button.closest('[data-testid="tool-call"]')!]) expect(propsOf(element)['onClick']).toBeUndefined()
  })

  it('other events of the turn do not start the 5 s again, and a Machine whose clock runs ahead delays it no longer than that', async () => {
    await open()
    emit(init, call('a', 'Bash', { at: NOW + 60 * S }))
    for (let second = 1; second < 5; second += 1) {
      await pass(S)
      emit({ type: 'delta', kind: 'text', text: 'x', parentToolUseId: null })
    }
    expect(onRows()).toEqual([])
    await pass(S)
    expect(onRows()).toHaveLength(1)
  })

  it('a call that had run longer when the window opened has it at once', async () => {
    await open()
    emit(init, call('a', 'Bash', { at: NOW - 60 * S }))
    await pass(0)
    expect(onRows()).toHaveLength(1)
  })

  it('goes once the call has its result; moved to the background its row says running until its end comes', async () => {
    await open()
    emit(init, call('a'), task('a', 'started'))
    await pass(5 * S)
    expect(onRows()).toHaveLength(1)
    emit(answer('a'))
    expect(onRows()).toEqual([])
    const row = screen.getByTestId('tool-call')
    expect(row.textContent).toContain('running')
    emit(result, task('a', 'finished'))
    expect(row.textContent).toContain('completed')
  })

  it('a call that waits for a permission answer has none', async () => {
    await open({ state: 'needs_permission' })
    emit(init, call('a', 'Bash', { at: NOW - 60 * S }), asks('a'))
    await pass(5 * S)
    expect(onRows()).toEqual([])
  })

  it('a Session that is not in a turn any more has none', async () => {
    const view = await open()
    emit(init, call('a'))
    await pass(5 * S)
    expect(onRows()).toHaveLength(1)
    view.become({ state: 'idle' })
    expect(onRows()).toEqual([])
  })

  it('in Compact it stands on the line of icons, for the command that runs and not those behind it, and goes with its result', async () => {
    await open()
    emit(init, call('a'), call('b'), call('c', 'Read'))
    fireEvent.click(screen.getByRole('button', { name: 'Detailed' }))
    await pass(5 * S)
    const line = screen.getByTestId('work-strip')
    expect(within(line).getAllByTestId('tool-to-background').map((button) => button.dataset['toolUseId'])).toEqual(['a'])
    await act(async () => void fireEvent.click(onRows()[0]!))
    expect(moves()).toEqual([{ sessionId: LIVE, toolUseId: 'a' }])
    expect(screen.queryByTestId('work-steps')).toBeNull()
    emit(answer('a'))
    expect(onRows()).toEqual([])
  })
})

describe('a refusal is a short message', () => {
  it("main's reason, and the action stays", async () => {
    answers['agent.moveToBackground'] = () => ({ refused: 'The agent refused: Background tasks are disabled' })
    await open()
    emit(init, call('a'))
    await pass(5 * S)
    await act(async () => void fireEvent.click(onRows()[0]!))
    expect(await toasts()).toEqual([['error', 'The agent refused: Background tasks are disabled']])
    expect(onRows()).toHaveLength(1)
  })

  it('a call that failed', async () => {
    answers['agent.moveToBackground'] = () => new Error('Session live-205 is closed')
    await open()
    emit(init, call('a'))
    await pass(5 * S)
    await act(async () => void fireEvent.click(onRows()[0]!))
    expect(await toasts()).toEqual([['error', 'Move to background did not go through: Session live-205 is closed']])
    await act(async () => void fireEvent.click(onRows()[0]!))
    expect(moves()).toHaveLength(2)
  })

  it('a press main does not answer holds the next ones for 10 s and no longer', async () => {
    answers['agent.moveToBackground'] = () => new Promise(() => undefined)
    await open()
    emit(init, call('a'))
    await pass(5 * S)
    fireEvent.click(onRows()[0]!)
    await pass(10 * S - 1)
    fireEvent.click(onRows()[0]!)
    expect(moves()).toHaveLength(1)
    await pass(1)
    fireEvent.click(onRows()[0]!)
    expect(moves()).toHaveLength(2)
  })

  it('a second press before main answered asks nothing', async () => {
    let done: (value: unknown) => void = () => undefined
    answers['agent.moveToBackground'] = () => new Promise((resolve) => (done = resolve))
    await open()
    emit(init, call('a'))
    await pass(5 * S)
    fireEvent.click(onRows()[0]!)
    fireEvent.click(onRows()[0]!)
    expect(moves()).toHaveLength(1)
    await act(async () => done({ refused: 'no' }))
    await act(async () => void fireEvent.click(onRows()[0]!))
    expect(moves()).toHaveLength(2)
  })
})

describe('where a message waits', () => {
  const waitingRound = async () => {
    const { markPending, quoteKey } = await import('../../src/renderer/session/quote-store')
    const comment: QuoteComment = { id: 'c1', anchor: 'm1#0', start: 0, end: 4, quote: 'Sell', text: 'Why?', images: [], messageAt: null, at: 1 }
    await open()
    act(() => markPending(quoteKey(PROJECT, NODE, LIVE), { id: 'r1', message: 'the round', at: NOW, comments: [comment] }))
    return screen.getByTestId('quote-waiting')
  }
  const rowIds = () => onRows().map((button) => button.getAttribute('data-tool-use-id'))

  it('«Waiting to send»: a press moves the command that runs; the next one of the turn is offered when it runs', async () => {
    const line = await waitingRound()
    expect(line.textContent).toBe('Waiting to send · 1 commentBack to drafts')
    emit(init, call('a'), call('b'))
    await pass(5 * S)
    expect(line.textContent).toBe('Waiting to send · 1 commentMove to backgroundBack to drafts')
    expect(rowIds()).toEqual(['a'])
    await act(async () => void fireEvent.click(within(line).getByTestId('waiting-to-background')))
    expect(moves()).toEqual([{ sessionId: LIVE, toolUseId: 'a' }])
    expect(onWaiting()).toEqual([])
    // The message still waits: it goes by the queue, at the end of the turn. b runs now, and it holds the turn.
    emit(answer('a'))
    await pass(5 * S - 1)
    expect(onWaiting()).toEqual([])
    await pass(1)
    expect(onWaiting()).toHaveLength(1)
    expect(rowIds()).toEqual(['b'])
    await act(async () => void fireEvent.click(onWaiting()[0]!))
    expect(moves()).toEqual([
      { sessionId: LIVE, toolUseId: 'a' },
      { sessionId: LIVE, toolUseId: 'b' },
    ])
    expect(await toasts()).toEqual([])
    expect(screen.getByTestId('quote-waiting')).toBe(line)
  })

  it('«Waiting to send»: each call that runs is asked of by itself, in their order, and only one that main says was moved is not offered again', async () => {
    const line = await waitingRound()
    let give: (value: unknown) => void = () => undefined
    answers['agent.moveToBackground'] = (input) => ((input as { toolUseId: string }).toolUseId === 'a' ? new Promise((resolve) => (give = resolve)) : { refused: null })
    emit(init, call('a', 'Agent'), call('b', 'Agent'), task('a', 'started'), task('b', 'started'))
    await pass(5 * S - 1000)
    // One that began later and has no icon yet runs as well: it would hold the turn.
    emit(call('c', 'Agent'), task('c', 'started'))
    await pass(1000)
    expect(rowIds()).toEqual(['a', 'b'])
    await act(async () => void fireEvent.click(within(line).getByTestId('waiting-to-background')))
    expect(moves()).toEqual([{ sessionId: LIVE, toolUseId: 'a' }])
    await act(async () => give({ refused: 'Nothing to move' }))
    expect(moves().map((input) => (input as { toolUseId: string }).toolUseId)).toEqual(['a', 'b', 'c'])
    expect(rowIds()).toEqual(['a'])
    expect(within(line).queryAllByTestId('waiting-to-background')).toHaveLength(1)
    expect(await toasts()).toEqual([])
  })

  it('«Waiting to send»: a toast says why when none was moved, and the calls are offered again', async () => {
    const line = await waitingRound()
    answers['agent.moveToBackground'] = () => ({ refused: 'Nothing to move' })
    emit(init, call('a', 'Agent'), call('b', 'Agent'), task('a', 'started'), task('b', 'started'))
    await pass(5 * S)
    await act(async () => void fireEvent.click(within(line).getByTestId('waiting-to-background')))
    expect(moves()).toHaveLength(2)
    expect(await toasts()).toEqual([['error', 'Nothing to move']])
    expect(rowIds()).toEqual(['a', 'b'])
    expect(onWaiting()).toHaveLength(1)
  })

  it('«Waiting to send»: none while the queue is held, whose message would not go', async () => {
    const line = await waitingRound()
    emit(init, call('a'), { type: 'queue', items: [{ id: 'q0', text: 'the round' }], paused: true })
    await pass(5 * S)
    expect(onRows()).toHaveLength(1)
    expect(line.textContent).toBe('Waiting to send · 1 commentBack to drafts')
    emit(queue('the round'))
    expect(onWaiting()).toHaveLength(1)
  })

  it('the queue of a plain Session: at its first message, and at none while the queue is held', async () => {
    await open()
    emit(init, call('a'), queue('first', 'second'))
    await pass(5 * S)
    expect(onWaiting()).toEqual([])
    fireEvent.click(screen.getByTestId('queue-chip'))
    await pass(50)
    const items = screen.getAllByTestId('queue-item')
    expect(items.map((item) => within(item).queryAllByTestId('waiting-to-background').length)).toEqual([1, 0])
    await act(async () => void fireEvent.click(onWaiting()[0]!))
    expect(moves()).toEqual([{ sessionId: LIVE, toolUseId: 'a' }])
    emit(answer('a'), call('b', 'Bash', { at: NOW - 60 * S }))
    await pass(0)
    expect(onWaiting()).toHaveLength(1)
    emit({ type: 'queue', items: [{ id: 'q0', text: 'first' }], paused: true })
    expect(onWaiting()).toEqual([])
  })

  it("a Product Session's chat: at the first queued message, which shows no tool rows", async () => {
    const { QueuedRows } = await import('../../src/renderer/session/QueuedMessages')
    const { MoveToBackgroundContext } = await import('../../src/renderer/session/move-to-background')
    const move = vi.fn()
    const items = [{ id: 'q1', text: 'one' }, { id: 'q2', text: 'two' }]
    const rows = (status: 'queued' | 'held' | 'not-sent', offered: boolean) => (
      <MoveToBackgroundContext.Provider value={offered ? { ids: new Set(['a']), refusal: null, move } : null}>
        <QueuedRows queue={{ items, status }} sessionId="s1" />
      </MoveToBackgroundContext.Provider>
    )
    const { rerender } = render(rows('queued', true))
    expect(screen.getAllByTestId('product-queued').map((item) => within(item).queryAllByTestId('waiting-to-background').length)).toEqual([1, 0])
    fireEvent.click(onWaiting()[0]!)
    expect(move.mock.calls).toEqual([[null]])
    for (const status of ['held', 'not-sent'] as const) {
      rerender(rows(status, true))
      expect(onWaiting()).toEqual([])
    }
    rerender(rows('queued', false))
    expect(onWaiting()).toEqual([])
  })
})

describe('of the turn that runs', () => {
  const file = (...events: AgentEvent[]) => {
    answers['claudeHome.transcript'] = () => ({ found: true, events, reset: false, more: false, cursor: { offset: 1, fileId: 'f' } })
  }

  it('a call a turn of the transcript file left without a result is not offered, and holds nothing back', async () => {
    file(user('first'), call('cut off', 'Bash', { at: NOW - 60 * S }), user('second'), call('a', 'Bash', { at: NOW - 50 * S }))
    await open()
    await pass(0)
    emit({ type: 'delta', kind: 'text', text: 'x', parentToolUseId: null })
    await pass(0)
    expect(onRows().map((button) => button.getAttribute('data-tool-use-id'))).toEqual(['a'])
  })

  it('a message that came into the live turn does not end it', async () => {
    await open()
    emit(call('a'), user('where are you?'), state('busy'))
    await pass(5 * S)
    expect(onRows().map((button) => button.getAttribute('data-tool-use-id'))).toEqual(['a'])
  })
})

describe('useMoveToBackground', () => {
  type Props = { sessionId: string; events: readonly AgentEvent[] }
  async function hook(events: readonly AgentEvent[]) {
    const { useMoveToBackground } = await import('../../src/renderer/session/move-to-background')
    const view = renderHook(({ sessionId, events: given }: Props) => useMoveToBackground({ sessionId, busy: true, events: given, liveFrom: 0, refusal: null }), { initialProps: { sessionId: LIVE, events } })
    // The capabilities come, then the call is ripe.
    await pass(0)
    await pass(0)
    return view
  }
  const running = call('a', 'Bash', { at: NOW - 60 * S })

  it('gives the same value while the same calls run, whatever other events come: what reads it is not drawn anew', async () => {
    const events = [init, running]
    const view = await hook(events)
    const before = view.result.current
    expect([...before!.ids]).toEqual(['a'])
    view.rerender({ sessionId: LIVE, events: [...events, { type: 'delta', kind: 'text', text: 'x', parentToolUseId: null }] })
    await pass(0)
    expect(view.result.current).toBe(before)
  })

  it('a press that main does not answer for one Session does not hold one of another', async () => {
    answers['agent.moveToBackground'] = () => new Promise(() => undefined)
    const view = await hook([init, running])
    act(() => view.result.current!.move('a'))
    act(() => view.result.current!.move('a'))
    expect(moves()).toHaveLength(1)
    view.rerender({ sessionId: 'live-other', events: [init, running] })
    await pass(0)
    await pass(0)
    act(() => view.result.current!.move('a'))
    expect(moves()).toEqual([
      { sessionId: LIVE, toolUseId: 'a' },
      { sessionId: 'live-other', toolUseId: 'a' },
    ])
  })

  it('the answer of an older press does not end the wait of the press after it', async () => {
    const gives: ((value: unknown) => void)[] = []
    answers['agent.moveToBackground'] = () => new Promise((resolve) => gives.push(resolve))
    const view = await hook([init, running])
    act(() => view.result.current!.move('a'))
    await pass(10 * S)
    act(() => view.result.current!.move('a'))
    expect(moves()).toHaveLength(2)
    await act(async () => gives[0]!({ refused: 'no' }))
    act(() => view.result.current!.move('a'))
    expect(moves()).toHaveLength(2)
  })
})

describe('where there is none', () => {
  it.each([
    ['of a Vendor without the capability (Codex), and of a worfy on a Linked machine that does not know it', undefined],
    ['whose Vendor says it cannot', false],
  ])('a Session %s', async (_name, moveToBackground) => {
    answers['agent.capabilities'] = () => JSON.parse(JSON.stringify({ ...CLAUDE_CAPABILITIES, moveToBackground })) as unknown
    await open()
    emit(init, call('a', 'Bash', { at: NOW - 60 * S }), queue('first'))
    await pass(5 * S)
    expect(screen.getAllByTestId('tool-call')).toHaveLength(1)
    expect(onRows()).toEqual([])
    fireEvent.click(screen.getByTestId('queue-chip'))
    await pass(50)
    expect(screen.getAllByTestId('queue-item')).toHaveLength(1)
    expect(onWaiting()).toEqual([])
  })

  it('a Session worfy does not run: the transcript of a file', async () => {
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    render(<Transcript events={[user('go'), call('a', 'Bash', { at: NOW - 60 * S })]} sessionId={null} projectId={PROJECT} />)
    await pass(5 * S)
    expect(screen.getAllByTestId('tool-call')).toHaveLength(1)
    expect(onRows()).toEqual([])
  })

  it('the read-only screen of a Linked machine: inactive with the reason, as Interrupt is, and a press asks nothing', async () => {
    readOnly.hint = 'Mini gives this Machine read-only access'
    await open()
    emit(init, call('a'), queue('first'))
    await pass(5 * S)
    fireEvent.click(screen.getByTestId('queue-chip'))
    await pass(50)
    const buttons = [...onRows(), ...onWaiting()]
    expect(buttons).toHaveLength(2)
    const interrupt = screen.getByTestId('session-interrupt')
    for (const button of buttons) {
      for (const name of ['aria-disabled', 'aria-description', 'data-read-only']) expect(button.getAttribute(name)).toBe(interrupt.getAttribute(name))
      expect(button.getAttribute('aria-description')).toBe(readOnly.hint)
      expect(button.hasAttribute('title')).toBe(false)
      await act(async () => void fireEvent.click(button))
    }
    expect(moves()).toEqual([])
  })
})
