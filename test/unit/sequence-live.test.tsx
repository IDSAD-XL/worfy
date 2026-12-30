// The live turn of the Sequence view (worfy-agent-turn ticket 06): the turn of a live Session grows with the events of
// its stream — new calls, answers, sections, a Subagent's report after `result` —, the steps of its background
// Subagents come from the Session's store (store.ts, `steps`), held whole while the view is open, a wait for the
// person's answer grows while it lasts, and the status line of agent-status.ts stands at the end while anything runs.
// (The fake agent's calls of one answer: sequence-live-script.test.ts.) Rendered against a fake bridge: no main
// process, no files.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveWaits } from '../../src/renderer/agent-turn/live'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const T0 = Date.UTC(2026, 11, 9, 10, 0, 0)
const s = (seconds: number): number => T0 + seconds * 1000

let count = 0
/** A Session of its own for each test: the store of live events is the window's. */
const newSession = (): string => `eeeeeeee-0000-4000-8000-${String((count += 1)).padStart(12, '0')}`

const prompt = (text: string): AgentEvent => ({ type: 'prompt', text })
const use = (id: string, name: string, input: unknown, parent: string | null = null, messageId = `m-${id}`): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: parent, messageId })
const done = (toolUseId: string, content: string, parent: string | null = null, isError = false): AgentEvent => ({ type: 'tool_result', toolUseId, content, isError, parentToolUseId: parent })
const result: AgentEvent = { type: 'result', subtype: 'success', isError: false, durationMs: 500, interrupted: false } as AgentEvent
const busy: AgentEvent = { type: 'state', state: 'busy', error: null }
const idle: AgentEvent = { type: 'state', state: 'idle', error: null }
const started = (taskId: string, toolUseId: string): AgentEvent => ({ type: 'subagent', phase: 'started', taskId, toolUseId, description: 'Map the parser', subagentType: 'Explore', status: null, summary: null, isBackgrounded: true, taskType: 'local_agent' })
const finished = (taskId: string, toolUseId: string): AgentEvent => ({ type: 'subagent', phase: 'finished', taskId, toolUseId, description: null, subagentType: null, status: 'completed', summary: 'Mapped it', isBackgrounded: null, taskType: null })
const asks = (requestId: string, toolUseId: string): AgentEvent =>
  ({ type: 'permission_request', requestId, subject: 'Bash', toolName: 'Bash', toolUseId, input: { command: 'git push' }, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'Allow' }] }) as unknown as AgentEvent
const answered = (requestId: string): AgentEvent => ({ type: 'permission_resolved', requestId, decision: 'allow' }) as unknown as AgentEvent

const asked: { channel: string; input: unknown }[] = []

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(s(0))
  asked.length = 0
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      // The Session's files have no such turn yet: the fake agent writes no transcript.
      if (channel === 'claudeHome.watchAgentTurn') return Promise.resolve({ ok: true, value: { version: 1, result: { ok: true, value: { found: false, vendor: 'claude', turn: null, next: null, subagents: [] } } } })
      return Promise.resolve({ ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** The Session view's Sequence of a live Session: its events from the store, as SessionView gives them. */
async function live(sessionId: string) {
  const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
  const store = await import('../../src/renderer/session/store')
  function Live({ aim = null }: { aim?: { at: number; seq: number } | null }) {
    const log = store.useSessionLog(sessionId)
    return <SequenceView events={log.events} session={{ projectRoot: '/repo/example', sessionId, codex: false }} aim={aim} onShowInTranscript={() => undefined} />
  }
  const send = (seconds: number, ...events: AgentEvent[]) =>
    act(() => {
      vi.setSystemTime(s(seconds))
      for (const event of events) store.acceptAgentEvent({ sessionId, event: { ...event, at: s(seconds) } })
    })
  return { store, send, Live }
}

const rowOf = (id: string): HTMLElement => screen.getByTestId(`sequence-row-${id}`)
const sections = (): string[] => screen.getAllByTestId('sequence-section').map((row) => row.querySelector('b')?.textContent ?? '')

describe('liveWaits: the waits for the person from the stream', () => {
  it('a request opens a wait on its call; its answer ends it; one still open has no end', () => {
    const waits = liveWaits([{ ...asks('p-1', 'b1'), at: s(1) }, { ...answered('p-1'), at: s(4) }, { ...asks('p-2', 'b2'), at: s(5) }])
    expect(waits).toEqual([
      { start: s(1), end: s(4), toolUseId: 'b1' },
      { start: s(5), end: null, toolUseId: 'b2' },
    ])
  })
})

describe('the live turn of a Session in the Sequence view', () => {
  it('grows with the stream: a new call, its answer, a wait for permission that grows, the Subagent\'s steps and its report after `result`', async () => {
    const sessionId = newSession()
    const { send, Live } = await live(sessionId)
    send(0, busy, prompt('map the parser and push'))
    render(<Live />)
    // Drawn from the stream at once: the Session's files have no such turn yet.
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 1 of 1 · 1 turn')

    send(1, use('ag1', 'Agent', { description: 'Map the parser', subagent_type: 'Explore', run_in_background: true }), started('task-1', 'ag1'), done('ag1', 'Async agent launched successfully.'))
    send(2, use('r1', 'Read', { file_path: '/repo/example/src/parse.ts' }, 'ag1'))
    expect(rowOf('ag1').getAttribute('data-to')).toBe('sub:task-1')
    // The Subagent's step comes from the store's list of its steps: running, on its own lane.
    expect(rowOf('r1').getAttribute('data-by')).toBe('sub:task-1')
    expect(within(rowOf('r1')).getByTestId('sequence-answer').textContent).toBe('running')

    // A call that asks: the wait for the person's answer grows while it lasts.
    send(3, use('b1', 'Bash', { command: 'git push' }), asks('p-1', 'b1'))
    expect(screen.getByTestId('sequence-wait').textContent).toContain('waiting for you · 0 s')
    act(() => vi.advanceTimersByTime(5000))
    expect(screen.getByTestId('sequence-wait').textContent).toContain('waiting for you · 5 s')
    send(10, answered('p-1'), done('b1', 'pushed'))
    expect(screen.getByTestId('sequence-wait').textContent).toContain('waiting for you · 7.0 s')
    // The call's own time leaves out the wait (ticket 07): `git push` itself took no time here.
    expect(within(rowOf('b1')).getByTestId('sequence-answer').textContent).toBe('✓ 0.0 s')

    // The turn of Claude Code ends; the Subagent goes on, and its steps still come.
    send(11, result, idle)
    send(12, done('r1', '1\t// the parser', 'ag1'), use('g1', 'Grep', { pattern: 'parseTranscript' }, 'ag1'))
    expect(screen.getByTestId('sequence-reply-r1').textContent).toContain('✓ 10.0 s')
    expect(rowOf('g1').getAttribute('data-by')).toBe('sub:task-1')
    // Its report starts the next section of the turn.
    send(13, done('g1', 'src/parse.ts', 'ag1'), finished('task-1', 'ag1'))
    expect(sections()).toEqual(['Turn 1 · you', 'Turn 2 · report from Explore'])
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 1 of 1 · 2 turns')
    // The steps of the finished Subagent stay while the view is open.
    expect(rowOf('g1')).toBeTruthy()
  })

  // worfy-polish 537: a dead process answers no call; the Session says only its state.
  it.each(['error', 'closed', 'starting'] as const)('the process of the agent is gone (state `%s`): its call and its background Subagent end there, and nothing counts on', async (state) => {
    const sessionId = newSession()
    const { send, Live } = await live(sessionId)
    send(0, busy, prompt('run it'))
    render(<Live />)
    send(1, use('ag1', 'Agent', { description: 'Map the parser', subagent_type: 'Explore', run_in_background: true }), started('task-1', 'ag1'), done('ag1', 'Async agent launched successfully.'))
    send(2, use('r1', 'Read', { file_path: '/repo/example/src/parse.ts' }, 'ag1'), use('b1', 'Bash', { command: 'pnpm test' }))
    send(5, { type: 'state', state, error: state === 'error' ? 'The agent exited' : null })
    for (const id of ['b1', 'r1']) {
      expect(within(rowOf(id)).queryByTestId('sequence-answer')).toBeNull()
      expect(screen.getByTestId(`sequence-reply-${id}`).textContent).toContain('no result')
    }
    expect(screen.getByTestId('sequence-reply-b1').getAttribute('data-reason')).toBe('no-result')
    const time = () => screen.getByTestId('sequence-time').textContent
    // The strip counts by the window's clock: its next tick.
    act(() => vi.advanceTimersByTime(2000))
    const before = time()
    expect(screen.getByTestId('sequence-time-tools').textContent).toContain('3.0 s')
    act(() => vi.advanceTimersByTime(3_600_000))
    expect(time()).toBe(before)
  })

  it('a call still running with a wait still open: the strip and «Waited for you» count up to now (worfy-agent-turn 07 over the live turn)', async () => {
    const sessionId = newSession()
    const { send, Live } = await live(sessionId)
    send(0, busy, prompt('push'))
    render(<Live />)
    send(3, use('b1', 'Bash', { command: 'git push' }), asks('p-1', 'b1'))
    act(() => vi.advanceTimersByTime(5000))
    fireEvent.click(within(rowOf('b1')).getByRole('button'))
    expect(screen.getByTestId('sequence-panel-took').textContent).toBe('running')
    expect(screen.getByTestId('sequence-panel-waited').textContent).toBe('5.0 s')
    expect(screen.getByTestId('sequence-time-wait').textContent).toContain('5.0 s')
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByTestId('sequence-panel-waited').textContent).toBe('7.0 s')
    expect(screen.getByTestId('sequence-time-wait').textContent).toContain('7.0 s')
  })

  it('does not pull the view to the bottom while a section a moment asked for is in view; the reader back at the bottom, it follows again', async () => {
    const sessionId = newSession()
    const { send, Live } = await live(sessionId)
    send(0, busy, prompt('lint it'))
    const view = render(<Live />)
    send(1, use('b1', 'Bash', { command: 'pnpm lint' }))
    // jsdom lays nothing out: the scroller says it is 5000 px high, 500 px of it shown.
    const scroller = screen.getByTestId('sequence-scroll')
    let top = 0
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 5000 })
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => 500 })
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => (top = Math.min(value, 4500)) })
    send(2, done('b1', '0 problems'), use('r1', 'Read', { file_path: '/repo/example/src/parse.ts' }))
    expect(top).toBe(4500)
    // Open in Sequence aims at the turn's first section: it comes to the top, and the rows that come leave it there.
    view.rerender(<Live aim={{ at: s(1), seq: 1 }} />)
    expect(top).toBe(0)
    view.rerender(<Live aim={null} />)
    send(3, use('b2', 'Bash', { command: 'pnpm test' }))
    send(4, done('b2', 'passed'))
    expect(top).toBe(0)
    // The reader scrolls to near the bottom: the view follows the rows again.
    top = 4490
    fireEvent.scroll(scroller)
    send(5, use('b3', 'Bash', { command: 'git status' }))
    expect(top).toBe(4500)
  })

  // worfy-polish 607: a tick of the clock may give the strip above a second line, and the diagram gets lower with no new row.
  it('keeps the last row in view when the diagram gets lower with no new row; a reader who scrolled up or came to a moment is not moved', async () => {
    const watched = new Map<Element, () => void>()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly seen: Element[] = []
        constructor(private readonly tell: () => void) {}
        observe(element: Element) {
          this.seen.push(element)
          watched.set(element, this.tell)
        }
        disconnect() {
          for (const element of this.seen) watched.delete(element)
        }
      },
    )
    const sessionId = newSession()
    const { send, Live } = await live(sessionId)
    send(0, busy, prompt('push it'))
    const view = render(<Live />)
    send(1, use('b1', 'Bash', { command: 'git push' }), asks('p-1', 'b1'))
    // jsdom lays nothing out: 5000 px of rows, `height` of them shown.
    const scroller = screen.getByTestId('sequence-scroll')
    let height = 500
    let top = 4500
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 5000 })
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => height })
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => (top = Math.min(value, 5000 - height)) })
    fireEvent.scroll(scroller)
    const lower = (to: number) => {
      height = to
      act(() => watched.get(scroller)?.())
    }
    lower(479)
    expect(top).toBe(4521)
    // The reader scrolled up: nothing moves them.
    top = 3000
    fireEvent.scroll(scroller)
    lower(458)
    expect(top).toBe(3000)
    // Back at the bottom, then brought to the turn's first section by Open in Sequence: it stays in view.
    top = 4542
    fireEvent.scroll(scroller)
    view.rerender(<Live aim={{ at: s(1), seq: 1 }} />)
    lower(437)
    expect(top).toBe(0)
    view.unmount()
    expect(watched.has(scroller)).toBe(false)
  })

  it('puts the calls of one answer that run together in a frame `parallel ×3`, their answers out of order', async () => {
    const sessionId = newSession()
    const { send, Live } = await live(sessionId)
    send(0, busy, prompt('lint, grep and push'))
    render(<Live />)
    send(1, use('p1', 'Bash', { command: 'pnpm lint' }, null, 'msg-1'), use('p2', 'Grep', { pattern: 'x' }, null, 'msg-1'), use('p3', 'Bash', { command: 'git push' }, null, 'msg-1'))
    send(2, done('p3', 'pushed'))
    send(3, done('p2', 'found'))
    send(4, done('p1', '0 problems'))
    const frame = screen.getByTestId('sequence-frame')
    expect(frame.textContent).toBe('parallel ×3')
    expect(['p1', 'p2', 'p3'].map((id) => rowOf(id).getAttribute('data-frame'))).toEqual(['parallel', 'parallel', 'parallel'])
  })

  it('says at the end what the agent and each working Subagent do now, from agent-status.ts; nothing once all ended', async () => {
    const sessionId = newSession()
    const { send, Live } = await live(sessionId)
    send(0, busy, prompt('map the parser'))
    render(<Live />)
    send(1, use('ag1', 'Agent', { description: 'Map the parser', subagent_type: 'Explore', run_in_background: true }), started('task-1', 'ag1'), done('ag1', 'Async agent launched successfully.'))
    send(2, use('b1', 'Bash', { command: 'pnpm lint' }), use('r1', 'Read', { file_path: '/repo/example/src/parse.ts' }, 'ag1'))
    const status = (time = true) =>
      screen.queryAllByTestId('sequence-status-row').map((row) => {
        const who = row.querySelector('.w-seq__status-who')?.textContent ?? ''
        const text = within(row).getByTestId('sequence-status-line-text').textContent ?? ''
        return time ? `${who}: ${text} ${within(row).getByTestId('sequence-status-line-time').textContent ?? ''}` : `${who}: ${text}`
      })
    expect(status()).toEqual(['Agent: Running pnpm lint · 0 s', 'Explore: Reading parse.ts · 0 s'])
    act(() => vi.advanceTimersByTime(3000))
    expect(status()).toEqual(['Agent: Running pnpm lint · 3 s', 'Explore: Reading parse.ts · 3 s'])
    // The turn ends; the background Subagent still works: its line alone stands at the end.
    send(6, done('b1', '0 problems'), result, idle)
    expect(status(false)).toEqual(['Explore: Reading parse.ts'])
    send(8, done('r1', 'ok', 'ag1'), finished('task-1', 'ag1'))
    expect(screen.queryByTestId('sequence-status')).toBeNull()
  })

  it('drops the line of a Subagent its tree says ended, though the view still holds its steps (a Codex Subagent sends no end)', async () => {
    const sessionId = newSession()
    const { store, send, Live } = await live(sessionId)
    send(0, busy, prompt('map the parser'))
    render(<Live />)
    send(1, use('b1', 'Bash', { command: 'pnpm lint' }), use('c1', 'Bash', { command: 'git log' }, 'thr-1'), done('c1', 'ok', 'thr-1'))
    const who = () => screen.queryAllByTestId('sequence-status-row').map((row) => row.querySelector('.w-seq__status-who')?.textContent ?? '')
    expect(who()).toEqual(['Agent', 'Subagent'])
    act(() => store.dropSubagentSteps(sessionId, ['thr-1']))
    expect(who()).toEqual(['Agent'])
    // Its steps stay in the store while the view is open.
    expect(store.useSessionLogs.getState().logs[sessionId]?.steps?.['thr-1']).toHaveLength(2)
  })

  it('holds every step of the Subagents while open, folds a run of the same tool into `Read ×N`; closed, the store keeps the latest KEEP_SUBAGENT_EVENTS again', async () => {
    const sessionId = newSession()
    const { store, send, Live } = await live(sessionId)
    send(0, busy, prompt('read it all'), use('ag1', 'Agent', { description: 'Map the parser', subagent_type: 'Explore', run_in_background: true }), started('task-1', 'ag1'), done('ag1', 'launched'))
    const view = render(<Live />)
    const reads = store.KEEP_SUBAGENT_EVENTS
    send(
      1,
      ...Array.from({ length: reads }, (_, index) => [use(`r${String(index)}`, 'Read', { file_path: `/repo/example/f${String(index)}.ts` }, 'ag1'), done(`r${String(index)}`, 'ok', 'ag1')]).flat(),
    )
    expect(store.useSessionLogs.getState().logs[sessionId]?.steps?.ag1).toHaveLength(2 * reads)
    // Every step of the run is in the view, folded into one row that opens on a click.
    const repeat = screen.getByTestId('sequence-repeat')
    expect(within(repeat).getByText(`Read ×${String(reads)}`)).toBeTruthy()
    fireEvent.click(within(repeat).getByRole('button'))
    expect(rowOf('r0').getAttribute('data-by')).toBe('sub:task-1')
    view.unmount()
    expect(store.useSessionLogs.getState().logs[sessionId]?.steps?.ag1).toHaveLength(store.KEEP_SUBAGENT_EVENTS)
  })

  it('draws an old turn of a live Session from its files, as before', async () => {
    const sessionId = newSession()
    const { send, Live } = await live(sessionId)
    send(0, busy, prompt('first'), use('x1', 'Bash', { command: 'ls' }), done('x1', 'ok'), result, idle)
    send(5, busy, prompt('second'))
    render(<Live />)
    fireEvent.click(screen.getByRole('button', { name: 'Previous prompt' }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByTestId('sequence-empty').textContent).toBe('This turn is not in the Session’s transcript yet')
    expect(asked.map((call) => call.channel)).toContain('claudeHome.watchAgentTurn')
  })
})
