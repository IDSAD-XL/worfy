// The steps of a working Subagent in the Session view (worfy-agent-activity ticket 05): its row of the transcript opens
// by a click or a key into its latest steps, each with its time and how it ended, live; once the Subagent ended, the row
// is closed and as it was. The steps come from the Session's store, a short list per Subagent (store.ts, `steps`), and a
// Bash call of a Subagent that Claude Code reports as a task of its own (`local_bash`) is no Subagent.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { subagentLinesOf } from '../../src/renderer/claude-home/subagents'
import { foldTranscript, subagentSteps } from '../../src/renderer/session/fold'
import { rowTime } from '../../src/renderer/session/row-time'
import { acceptAgentEvent, useSessionLog, useSessionLogs } from '../../src/renderer/session/store'
import { Transcript } from '../../src/renderer/session/Transcript'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const T0 = Date.parse('2026-12-04T10:00:00.000Z')
let count = 0
/** A Session of its own for each test: the store of live events is the window's. */
const newSession = (): string => `steps-${String((count += 1))}-${Math.random().toString(36).slice(2)}`
const send = (sessionId: string, at: number, ...events: AgentEvent[]) => act(() => events.forEach((event) => acceptAgentEvent({ sessionId, event: { ...event, at } })))
const stepsOf = (sessionId: string, id: string): readonly AgentEvent[] => useSessionLogs.getState().logs[sessionId]?.steps?.[id] ?? []

const agentCall = (id: string): AgentEvent => ({ type: 'tool_use', id, name: 'Agent', input: { subagent_type: 'scout', description: 'Map the code', prompt: 'Map it' }, parentToolUseId: null })
const task = (phase: 'started' | 'finished', taskId: string, toolUseId: string, taskType: string): AgentEvent => ({
  type: 'subagent',
  phase,
  taskId,
  toolUseId,
  description: phase === 'started' ? 'Map the code' : null,
  subagentType: phase === 'started' && taskType === 'local_agent' ? 'scout' : null,
  status: phase === 'finished' ? 'completed' : null,
  summary: phase === 'finished' ? 'Mapped it' : null,
  ...(phase === 'started' ? { isBackgrounded: false, taskType } : {}),
})
const call = (id: string, parent: string, name: string, input: Record<string, unknown>): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: parent })
const answer = (id: string, parent: string | null, isError = false, content = 'ok'): AgentEvent => ({ type: 'tool_result', toolUseId: id, content, isError, parentToolUseId: parent })

/** The Session view's transcript of a live Session: its events from the store, as SessionView gives them. */
function LiveTranscript({ sessionId }: { sessionId: string }) {
  const log = useSessionLog(sessionId)
  return <Transcript events={log.events} firstIndex={log.first} sessionId={sessionId} />
}

/** The clock a step shows: the time it began, with seconds. */
const clockOf = (at: number): string => rowTime(at, at).full.slice(-8)

const stepRows = (scope: HTMLElement) =>
  within(scope)
    .queryAllByTestId('transcript-subagent-step')
    .map((step) => `${within(step).getByTestId('transcript-subagent-step-time').textContent ?? ''} ${within(step).getByTestId('transcript-subagent-step-text').textContent ?? ''} ${step.dataset.outcome ?? ''}`)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

function bridge(): void {
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: () => Promise.resolve({ ok: true, value: {} }),
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
}

describe('the steps of a working Subagent in the transcript', () => {
  it('its row opens by a click into its latest steps, each with its time and its end; a new step shows without a reload', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(T0 + 5000)
    bridge()
    const sessionId = newSession()
    send(sessionId, T0, agentCall('toolu_fg'), task('started', 'a-fg', 'toolu_fg', 'local_agent'))
    send(sessionId, T0 + 1000, call('toolu_read', 'toolu_fg', 'Read', { file_path: '/repo/src/notes.md' }))
    send(sessionId, T0 + 2000, answer('toolu_read', 'toolu_fg'))
    send(sessionId, T0 + 3000, call('toolu_edit', 'toolu_fg', 'Edit', { file_path: '/repo/src/fold.ts' }))
    send(sessionId, T0 + 4000, answer('toolu_edit', 'toolu_fg', true, 'no match'))
    render(<LiveTranscript sessionId={sessionId} />)
    const row = screen.getByTestId('tool-call')
    const toggle = within(row).getByRole('button', { expanded: false })
    expect(within(row).queryByTestId('transcript-subagent-steps')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const steps = within(row).getByTestId('transcript-subagent-steps')
    expect(toggle.getAttribute('aria-controls')).toBe(steps.id)
    expect(stepRows(row)).toEqual([`${clockOf(T0 + 1000)} Reading notes.md done`, `${clockOf(T0 + 3000)} Editing fold.ts error`])
    // Live: a new step comes in, the open row shows it running, then its end.
    send(sessionId, T0 + 6000, call('toolu_bash', 'toolu_fg', 'Bash', { command: 'pnpm lint' }))
    expect(stepRows(row).at(-1)).toBe(`${clockOf(T0 + 6000)} Running pnpm lint running`)
    send(sessionId, T0 + 7000, answer('toolu_bash', 'toolu_fg'))
    expect(stepRows(row).at(-1)).toBe(`${clockOf(T0 + 6000)} Running pnpm lint done`)
    // Each end is said in words too, not by its icon alone.
    const last = within(row).getAllByTestId('transcript-subagent-step').at(-1)!
    expect(within(last).getByLabelText('done')).toBeTruthy()
  })

  it('opens from the keyboard: the line is a native button, which Enter and Space press', () => {
    bridge()
    const sessionId = newSession()
    send(sessionId, T0, agentCall('toolu_kb'), task('started', 'a-kb', 'toolu_kb', 'local_agent'))
    render(<LiveTranscript sessionId={sessionId} />)
    const toggle = within(screen.getByTestId('tool-call')).getByRole('button', { expanded: false })
    // A native <button>: the browser turns Enter and Space into its click.
    expect(toggle.tagName).toBe('BUTTON')
    expect(toggle.getAttribute('type')).toBe('button')
    expect(toggle.tabIndex).toBe(0)
    fireEvent.click(toggle)
    // No step yet: the open row says so.
    expect(within(screen.getByTestId('tool-call')).getByTestId('transcript-subagent-steps').textContent).toBe('No steps yet')
  })

  it('shows only the latest steps of a long run', () => {
    bridge()
    const sessionId = newSession()
    send(sessionId, T0, agentCall('toolu_long'), task('started', 'a-long', 'toolu_long', 'local_agent'))
    for (let index = 0; index < 30; index += 1) send(sessionId, T0 + 1000 * (index + 1), call(`toolu_s${String(index)}`, 'toolu_long', 'Grep', { pattern: `p${String(index)}` }), answer(`toolu_s${String(index)}`, 'toolu_long'))
    render(<LiveTranscript sessionId={sessionId} />)
    fireEvent.click(within(screen.getByTestId('tool-call')).getByRole('button', { expanded: false }))
    const shown = stepRows(screen.getByTestId('tool-call'))
    expect(shown).toHaveLength(10)
    expect(shown.at(-1)).toBe(`${clockOf(T0 + 30_000)} Searching the files for “p29” done`)
  })

  it('once the Subagent ended, its row is closed and as it was: the call\'s input and answer behind the line, no steps', () => {
    bridge()
    const sessionId = newSession()
    send(sessionId, T0, agentCall('toolu_end'), task('started', 'a-end', 'toolu_end', 'local_agent'))
    send(sessionId, T0 + 1000, call('toolu_g', 'toolu_end', 'Glob', { pattern: '**/*.ts' }), answer('toolu_g', 'toolu_end'))
    render(<LiveTranscript sessionId={sessionId} />)
    fireEvent.click(within(screen.getByTestId('tool-call')).getByRole('button', { expanded: false }))
    expect(screen.getByTestId('transcript-subagent-steps')).toBeTruthy()
    send(sessionId, T0 + 2000, answer('toolu_end', null, false, 'Mapped it'), task('finished', 'a-end', 'toolu_end', 'local_agent'))
    const row = screen.getByTestId('tool-call')
    expect(within(row).queryByTestId('transcript-subagent-steps')).toBeNull()
    const line = within(row).getByRole('button', { expanded: false })
    expect(within(row).getByText('completed')).toBeTruthy()
    // As before the ticket: the line opens into the call's input and the Subagent's answer.
    fireEvent.click(line)
    expect(within(row).queryByTestId('transcript-subagent-steps')).toBeNull()
    expect(within(row).getByText(/"prompt": "Map it"/)).toBeTruthy()
    expect(within(row).getAllByText('Mapped it').length).toBeGreaterThan(0)
    // Its steps went with it.
    expect(stepsOf(sessionId, 'toolu_end')).toEqual([])
  })

  it('a Subagent row whose call is not among the events opens too; ended, it is the plain row it was', () => {
    bridge()
    const sessionId = newSession()
    send(sessionId, T0, task('started', 'a-row', 'toolu_row', 'local_agent'))
    send(sessionId, T0 + 1000, call('toolu_w', 'toolu_row', 'Write', { file_path: '/repo/docs/plan.md', content: 'x' }))
    render(<LiveTranscript sessionId={sessionId} />)
    const row = screen.getByTestId('transcript-subagent')
    const toggle = within(row).getByRole('button', { expanded: false })
    fireEvent.click(toggle)
    expect(stepRows(row)).toEqual([`${clockOf(T0 + 1000)} Writing plan.md running`])
    send(sessionId, T0 + 2000, task('finished', 'a-row', 'toolu_row', 'local_agent'))
    const ended = screen.getByTestId('transcript-subagent')
    expect(within(ended).queryByRole('button')).toBeNull()
    expect(within(ended).queryByTestId('transcript-subagent-steps')).toBeNull()
    expect(within(ended).getByText('completed')).toBeTruthy()
  })

  it('a transcript read from a file has no steps to open: its Subagent rows are as they were', () => {
    const events: AgentEvent[] = [{ ...agentCall('toolu_file'), at: T0 }, { ...task('started', 'a-file', 'toolu_file', 'local_agent'), at: T0 }]
    render(<Transcript events={events} sessionId={null} />)
    const toggle = within(screen.getByTestId('tool-call')).getByRole('button', { expanded: false })
    fireEvent.click(toggle)
    expect(screen.queryByTestId('transcript-subagent-steps')).toBeNull()
    expect(within(screen.getByTestId('tool-call')).getByText(/"prompt": "Map it"/)).toBeTruthy()
  })
})

describe('the status line from the kept steps', () => {
  it('a Subagent\'s line comes from its own steps; once its call answered, the steps still kept of it draw no line', () => {
    const sessionId = newSession()
    const log = () => useSessionLogs.getState().logs[sessionId]
    send(sessionId, T0, agentCall('toolu_kept'), task('started', 'a-kept', 'toolu_kept', 'local_agent'))
    send(sessionId, T0 + 1000, call('toolu_r', 'toolu_kept', 'Read', { file_path: '/repo/src/store.ts' }))
    // The step is not in the main thread's events, only in the Subagent's own list.
    expect(log()?.events.some((event) => event.type === 'tool_use' && event.id === 'toolu_r')).toBe(false)
    expect(subagentLinesOf(sessionId, log()).get('toolu_kept')?.text).toBe('Reading store.ts')
    // The call answered with no task-notification yet: the steps stay kept, the line ends.
    send(sessionId, T0 + 2000, answer('toolu_kept', null, false, 'Done'))
    expect(stepsOf(sessionId, 'toolu_kept')).toHaveLength(1)
    expect(subagentLinesOf(sessionId, log()).has('toolu_kept')).toBe(false)
  })

  it.each([
    ['the turn\'s result', { type: 'result', subtype: 'error_during_execution', isError: true, error: null, text: '', costUsd: 0, durationMs: 1, numTurns: 1, usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, terminalReason: 'aborted', interrupted: true } as AgentEvent],
    ['an idle Session', { type: 'state', state: 'idle', error: null } as AgentEvent],
  ])('a foreground Subagent cut off by the end of its turn (%s), with no answer and no task-notification, draws no line from its kept steps', (_, end) => {
    const sessionId = newSession()
    const log = () => useSessionLogs.getState().logs[sessionId]
    send(sessionId, T0, agentCall('toolu_cut'), task('started', 'a-cut', 'toolu_cut', 'local_agent'))
    send(sessionId, T0 + 1000, call('toolu_x', 'toolu_cut', 'Read', { file_path: '/repo/x.md' }))
    expect(subagentLinesOf(sessionId, log()).get('toolu_cut')?.text).toBe('Reading x.md')
    send(sessionId, T0 + 2000, end)
    expect(stepsOf(sessionId, 'toolu_cut')).toHaveLength(1)
    expect(subagentLinesOf(sessionId, log()).has('toolu_cut')).toBe(false)
  })

  it('a Codex Subagent\'s line outlives the end of its parent\'s turn: only its tree ends it', () => {
    const sessionId = newSession()
    const log = () => useSessionLogs.getState().logs[sessionId]
    send(sessionId, T0, call('exec-1', 'thr-dee', 'commandExecution', { command: 'ls' }))
    send(sessionId, T0 + 1000, { type: 'state', state: 'idle', error: null })
    expect(subagentLinesOf(sessionId, log()).get('thr-dee')?.text).toBe('Running ls')
  })
})

describe('a Bash call of a Subagent that Claude Code reports as a task (local_bash)', () => {
  it('gives no Subagent row and is no part of the Subagent\'s steps; its step begins with the tool_use and ends with the tool_result', () => {
    const sessionId = newSession()
    send(sessionId, T0, agentCall('toolu_parent'), task('started', 'a-parent', 'toolu_parent', 'local_agent'))
    send(sessionId, T0 + 1000, call('toolu_sleep', 'toolu_parent', 'Bash', { command: 'sleep 3' }))
    // Claude Code makes a task of a Subagent's Bash call that runs ~3 s or longer (ticket 01).
    send(sessionId, T0 + 1100, task('started', 'b-sleep', 'toolu_sleep', 'local_bash'))
    expect(subagentSteps(stepsOf(sessionId, 'toolu_parent')).map(({ text, at, outcome }) => ({ text, at, outcome }))).toEqual([{ text: 'Running sleep 3', at: T0 + 1000, outcome: 'running' }])
    send(sessionId, T0 + 4000, task('finished', 'b-sleep', 'toolu_sleep', 'local_bash'))
    send(sessionId, T0 + 4100, answer('toolu_sleep', 'toolu_parent'))
    const log = useSessionLogs.getState().logs[sessionId]!
    expect(stepsOf(sessionId, 'toolu_parent').some((event) => event.type === 'subagent')).toBe(false)
    expect(subagentSteps(stepsOf(sessionId, 'toolu_parent')).map(({ text, outcome }) => `${text} ${outcome}`)).toEqual(['Running sleep 3 done'])
    // The fold makes one Subagent of the two tasks: the Agent call's.
    const subagentRows = foldTranscript(log.events).flatMap((item) => (item.kind === 'subagent' ? [item.run.taskId] : item.kind === 'tools' ? item.calls.flatMap((each) => (each.subagent === null ? [] : [each.subagent.taskId])) : []))
    expect(subagentRows).toEqual(['a-parent'])
  })

  it('the fold gives such a task no row of its own, at its start or at its end', () => {
    const events: AgentEvent[] = [task('started', 'b-only', 'toolu_inner', 'local_bash'), task('finished', 'b-only', 'toolu_inner', 'local_bash')]
    expect(foldTranscript(events)).toEqual([])
  })

  it('one of the main thread, run in the background, stays on its Bash row: running, then completed, as before', () => {
    const bash: AgentEvent = { type: 'tool_use', id: 'toolu_bg_bash', name: 'Bash', input: { command: 'pnpm test', run_in_background: true }, parentToolUseId: null }
    const started = foldTranscript([bash, task('started', 'b-bg', 'toolu_bg_bash', 'local_bash'), answer('toolu_bg_bash', null, false, 'Command running in background')])
    const runOf = (items: ReturnType<typeof foldTranscript>) => (items[0]?.kind === 'tools' ? items[0].calls[0]?.subagent : undefined)
    expect(started).toHaveLength(1)
    expect(runOf(started)?.status).toBeNull()
    const ended = foldTranscript([bash, task('started', 'b-bg', 'toolu_bg_bash', 'local_bash'), answer('toolu_bg_bash', null, false, 'Command running in background'), task('finished', 'b-bg', 'toolu_bg_bash', 'local_bash')])
    expect(ended).toHaveLength(1)
    expect(runOf(ended)?.status).toBe('completed')
  })

  it('a live Session\'s Bash row of such a task opens into its input, not into steps', () => {
    bridge()
    const sessionId = newSession()
    send(sessionId, T0, { type: 'tool_use', id: 'toolu_bg_row', name: 'Bash', input: { command: 'pnpm test', run_in_background: true }, parentToolUseId: null }, task('started', 'b-row', 'toolu_bg_row', 'local_bash'))
    render(<LiveTranscript sessionId={sessionId} />)
    const row = screen.getByTestId('tool-call')
    fireEvent.click(within(row).getByRole('button', { expanded: false }))
    expect(within(row).queryByTestId('transcript-subagent-steps')).toBeNull()
    expect(within(row).getByText(/"command": "pnpm test"/)).toBeTruthy()
  })
})
