// The status line of a Session in its Session view (worfy-agent-activity ticket 03): while a turn runs, the end of the
// transcript says what the agent does now and how long this step has taken (agent-status.ts, worfy-agent-activity
// ticket 02), for a Session of Claude Code and of Codex alike. Once the turn ended there is no line. A Product
// Session keeps its own line and Live summary (AdvisorStatus.tsx, Narration.tsx), with no second line.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProductSessionContext } from '../../src/renderer/session/product-session'
import { Transcript } from '../../src/renderer/session/Transcript'
import type { AgentEvent } from '../../src/shared/agent/events'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const T0 = Date.parse('2026-12-04T10:00:00.000Z')
const prompt = (at = T0): AgentEvent => ({ type: 'prompt', text: 'Map the code', at })
const call = (id: string, name: string, input: unknown, at: number): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: null, at })
const answered = (id: string, at: number): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: 'ok', isError: false, parentToolUseId: null, at })
const turnEnd = (at: number): AgentEvent => ({
  type: 'result',
  subtype: 'success',
  isError: false,
  error: null,
  text: 'Done',
  costUsd: 0,
  durationMs: 1000,
  numTurns: 1,
  usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
  terminalReason: 'completed',
  interrupted: false,
  at,
})

/** The rows of the log as drawn, in order. */
const rowsOf = (): Element[] => Array.from(screen.getByTestId('transcript').children)

function clock(now: number): void {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(now)
}

describe('the status line of a Session in its Session view', () => {
  it('a Session of Claude Code: while the turn runs, the end of the transcript says what it does and for how long; once the turn ended, no line', () => {
    clock(T0 + 3000)
    const events = [prompt(), call('t1', 'Read', { file_path: '/repo/src/deep/folder/notes.md' }, T0 + 1000)]
    const view = render(<Transcript events={events} sessionId="cc-1" working />)
    const line = screen.getByTestId('session-status-line')
    // The last row of the log, after every row of the transcript.
    expect(rowsOf().at(-1)?.contains(line)).toBe(true)
    expect(screen.getByTestId('session-status-line-text').textContent).toBe('Reading notes.md')
    expect(screen.getByTestId('session-status-line-time').textContent).toBe('· 2 s')
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByTestId('session-status-line-time').textContent).toBe('· 4 s')
    // Its call answered: «Thinking…» from that answer, the count started again.
    view.rerender(<Transcript events={[...events, answered('t1', T0 + 5000)]} sessionId="cc-1" working />)
    expect(screen.getByTestId('session-status-line-text').textContent).toBe('Thinking…')
    expect(screen.getByTestId('session-status-line-time').textContent).toBe('· 0 s')
    // The turn ended: no line, the transcript as before the ticket.
    view.rerender(<Transcript events={[...events, answered('t1', T0 + 5000), turnEnd(T0 + 6000)]} sessionId="cc-1" working={false} />)
    expect(screen.queryByTestId('session-status-line')).toBeNull()
  })

  it('the turn just started, before any event of the agent: «Thinking…»', () => {
    clock(T0 + 1000)
    render(<Transcript events={[prompt()]} sessionId="cc-2" working />)
    expect(screen.getByTestId('session-status-line-text').textContent).toBe('Thinking…')
  })

  it('a Session of Codex shows the line by the same rules, from its own items', () => {
    clock(T0 + 2000)
    const events = [prompt(), call('item-1', 'commandExecution', { command: 'pnpm lint', cwd: '/repo' }, T0 + 1000)]
    const view = render(<Transcript events={events} sessionId="codex-1" working />)
    expect(screen.getByTestId('session-status-line-text').textContent).toBe('Running pnpm lint')
    expect(screen.getByTestId('session-status-line-time').textContent).toBe('· 1 s')
    view.rerender(<Transcript events={[...events, call('item-2', 'fileChange', { changes: [{ path: '/repo/src/a.ts', kind: 'update' }] }, T0 + 2000)]} sessionId="codex-1" working />)
    expect(screen.getByTestId('session-status-line-text').textContent).toBe('Editing a.ts')
    view.rerender(<Transcript events={[...events, turnEnd(T0 + 3000)]} sessionId="codex-1" working={false} />)
    expect(screen.queryByTestId('session-status-line')).toBeNull()
  })

  it('a turn that waits for a permission (main says `needs_permission`, not `busy`) keeps its line, saying so', () => {
    clock(T0 + 4000)
    const events: AgentEvent[] = [
      prompt(),
      call('t1', 'Bash', { command: 'rm -rf build' }, T0 + 1000),
      {
        type: 'permission_request',
        requestId: 'r1',
        subject: 'Bash',
        toolName: 'Bash',
        toolUseId: 't1',
        input: { command: 'rm -rf build' },
        title: null,
        description: null,
        blockedPath: null,
        suggestions: [],
        options: [{ id: 'allow', label: 'Allow', kind: 'allow' }],
        at: T0 + 2000,
      },
    ]
    const view = render(<Transcript events={events} sessionId="cc-4" working={false} />)
    expect(screen.getByTestId('session-status-line-text').textContent).toBe('Waiting for your permission')
    expect(screen.getByTestId('session-status-line-time').textContent).toBe('· 2 s')
    // Answered: the turn runs again, the line back on its call.
    view.rerender(<Transcript events={[...events, { type: 'permission_resolved', requestId: 'r1', decision: 'allow', at: T0 + 3000 }]} sessionId="cc-4" working />)
    expect(screen.getByTestId('session-status-line-text').textContent).toBe('Running rm -rf build')
  })

  it('a Session that is not running a turn has no line, and neither has a transcript read from a file', () => {
    clock(T0 + 2000)
    const events = [prompt(), call('t1', 'Read', { file_path: 'notes.md' }, T0 + 1000)]
    const view = render(<Transcript events={events} sessionId="cc-3" />)
    expect(screen.queryByTestId('session-status-line')).toBeNull()
    view.rerender(<Transcript events={events} sessionId={null} working />)
    expect(screen.queryByTestId('session-status-line')).toBeNull()
  })

  it('a Product Session keeps its one status line and its Live summary: no second line', () => {
    clock(T0 + 2000)
    const events = [prompt(), call('t1', 'Read', { file_path: 'docs/product/roadmap/map.md' }, T0 + 1000)]
    render(
      <ProductSessionContext value={true}>
        <Transcript events={events} sessionId="product-1" projectId="p1" working narration={{ lines: ['Reading the roadmap'], first: 0 }} />
      </ProductSessionContext>,
    )
    expect(screen.getAllByTestId('product-status').map((each) => each.textContent)).toEqual(['Reading map.md'])
    expect(screen.getByTestId('product-status-elapsed').textContent).toBe('1 s')
    expect(screen.getByTestId('product-chat-end').textContent).toContain('Reading the roadmap')
    expect(screen.queryByTestId('session-status-line')).toBeNull()
  })
})
