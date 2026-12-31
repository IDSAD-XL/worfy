// The Sequence view of a turn (worfy-agent-turn ticket 05, src/renderer/agent-turn/): the chip of a tool and its
// argument (a file's name bold and its folder dim, a command's program bold), a short answer on the call's row and a
// dashed arrow for an error and a long call, the frames `parallel ×N` and `retry ×N`, folded sections and repeats, the
// step panel with «Show in Transcript», the choice of the turn, a Session's turn read through `claudeHome.agentTurn`
// with its Subagent's steps and the person's next message, the switch `Transcript | Sequence` in a Subagent's window,
// and the Subagents' lifelines, worked out once per layout rather than on each scroll step (worfy-polish ticket 236).
// Rendered against a fake bridge: no main process, no files.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentTurns } from '../../src/shared/agent-turn/model'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { AgentTurnAnswer, AgentTurnRead } from '../../src/shared/ipc/claude-home'
import type { HistoryRead } from '../../src/renderer/claude-home/useClaudeHome'
import { argumentParts, lifelinesOf, sequenceOf, type Lane, type SequenceRow } from '../../src/renderer/agent-turn/sequence'

const T0 = Date.UTC(2026, 11, 1, 10, 0, 0)
const s = (seconds: number): number => T0 + seconds * 1000

const prompt = (text: string, at: number): AgentEvent => ({ type: 'notice', kind: 'user', text, at })
const use = (id: string, name: string, input: unknown, at: number, messageId = `m-${id}`): AgentEvent => ({ type: 'tool_use', id, name, input, parentToolUseId: null, messageId, at })
const done = (toolUseId: string, content: string, at: number, isError = false): AgentEvent => ({ type: 'tool_result', toolUseId, content, isError, parentToolUseId: null, at })
const say = (text: string, at: number): AgentEvent => ({ type: 'text', text, messageId: `t-${at}`, parentToolUseId: null, synthetic: false, at })

const started = (taskId: string, toolUseId: string, at: number): AgentEvent => ({ type: 'subagent', phase: 'started', taskId, toolUseId, description: 'x', subagentType: 'Explore', status: null, summary: null, isBackgrounded: true, taskType: 'local_agent', at })
const ended = (taskId: string, toolUseId: string, at: number): AgentEvent => ({ type: 'subagent', phase: 'finished', taskId, toolUseId, description: null, subagentType: null, status: 'stopped', summary: null, isBackgrounded: null, taskType: null, at })

let answers: Record<string, (input: unknown) => unknown>
const asked: { channel: string; input: unknown }[] = []

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  answers = {}
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** The view over `events` alone, as a Subagent's window draws it. */
async function mount(events: AgentEvent[], props: { earlier?: { load: () => void; loading: boolean }; onShow?: (id: string) => void } = {}) {
  const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
  return render(<SequenceView events={events} session={null} earlier={props.earlier} onShowInTranscript={props.onShow ?? (() => undefined)} />)
}

const rowOf = (id: string): HTMLElement => screen.getByTestId(`sequence-row-${id}`)

describe('argumentParts', () => {
  it('splits a file into its folder and its name, a command into its program and the rest', () => {
    expect(argumentParts('Read', 'src/renderer/session/fold.ts')).toEqual({ kind: 'file', dir: 'src/renderer/session/', name: 'fold.ts' })
    expect(argumentParts('Edit', 'C:\\repo\\src\\a.ts')).toEqual({ kind: 'file', dir: 'C:\\repo\\src\\', name: 'a.ts' })
    expect(argumentParts('Bash', 'CI=1 pnpm test --run')).toEqual({ kind: 'command', before: 'CI=1 ', program: 'pnpm', rest: ' test --run' })
    expect(argumentParts('Grep', 'hideTools')).toEqual({ kind: 'text', text: 'hideTools' })
    // Only the first line of a long command.
    expect(argumentParts('Bash', 'git status\ngit diff')).toMatchObject({ program: 'git', rest: ' status' })
  })
})

describe('the Sequence view of a turn', () => {
  it('draws a call as the chip of its tool and its argument: a file with its name bold and its folder dim, a command with its program bold', async () => {
    await mount([prompt('fix the lint', s(0)), use('r1', 'Read', { file_path: 'src/renderer/session/fold.ts' }, s(1)), done('r1', 'line 1', s(1.4)), use('b1', 'Bash', { command: 'pnpm lint --fix' }, s(2)), done('b1', '0 problems', s(3))])
    const read = rowOf('r1')
    expect(within(read).getByTestId('sequence-chip').textContent).toBe('Read')
    expect(within(read).getByTestId('sequence-arg-dir').textContent).toBe('src/renderer/session/')
    expect(within(read).getByTestId('sequence-arg-name').tagName).toBe('B')
    expect(within(read).getByTestId('sequence-arg-name').textContent).toBe('fold.ts')
    const bash = rowOf('b1')
    expect(within(bash).getByTestId('sequence-chip').textContent).toBe('Bash')
    expect(within(bash).getByTestId('sequence-arg-program').tagName).toBe('B')
    expect(within(bash).getByTestId('sequence-arg-program').textContent).toBe('pnpm')
    expect(within(bash).getByTestId('sequence-arg').textContent).toBe('pnpm lint --fix')
    // The lanes: You, Agent, then each tool in the order it is called.
    expect(screen.getAllByTestId('sequence-lane').map((lane) => lane.textContent)).toEqual(['You', 'Agent', 'Read', 'Bash'])
  })

  it('keeps a short answer that went well on the call’s row; an error and a call of 10 s or more answer with a dashed arrow of their own', async () => {
    await mount([
      prompt('go', s(0)),
      use('r1', 'Read', { file_path: 'a.ts' }, s(1)),
      done('r1', 'ok', s(1.4)),
      use('e1', 'Edit', { file_path: 'b.ts' }, s(2)),
      done('e1', 'String to replace not found in file.\nmore', s(2.5), true),
      use('b1', 'Bash', { command: 'pnpm test' }, s(3)),
      done('b1', 'passed', s(15)),
    ])
    expect(within(rowOf('r1')).getByTestId('sequence-answer').textContent).toBe('✓ 0.4 s')
    expect(screen.queryByTestId('sequence-reply-r1')).toBeNull()
    const error = screen.getByTestId('sequence-reply-e1')
    expect(error.getAttribute('data-reason')).toBe('error')
    expect(error.textContent).toContain('String to replace not found in file.')
    expect(error.textContent).not.toContain('more')
    expect(error.querySelector('.w-seq__arrow--dashed')).not.toBeNull()
    expect(within(rowOf('e1')).getByTestId('sequence-chip').getAttribute('data-error')).toBe('true')
    const long = screen.getByTestId('sequence-reply-b1')
    expect(long.getAttribute('data-reason')).toBe('long')
    expect(long.textContent).toContain('✓ 12.0 s')
    expect(long.querySelector('.w-seq__arrow--dashed')).not.toBeNull()
    // The call's own arrow is solid.
    expect(rowOf('b1').querySelector('.w-seq__arrow--dashed')).toBeNull()
  })

  it('puts overlapping calls in a frame `parallel ×N` and a retry chain in a frame `retry ×N`; calls of one answer one after another are no frame', async () => {
    await mount([
      prompt('go', s(0)),
      // One answer, two calls one after another: no frame.
      use('a1', 'Glob', { pattern: '*.ts' }, s(1), 'm1'),
      done('a1', 'x', s(1.2)),
      use('a2', 'Grep', { pattern: 'y' }, s(1.5), 'm1'),
      done('a2', 'y', s(1.7)),
      // Overlapping.
      use('p1', 'Read', { file_path: 'a.ts' }, s(2)),
      use('p2', 'WebFetch', { url: 'https://example.com' }, s(2.1)),
      done('p2', 'page', s(2.5)),
      done('p1', 'file', s(3)),
      // Failed twice, then went well.
      use('t1', 'Bash', { command: 'pnpm test' }, s(4)),
      done('t1', 'failed', s(4.5), true),
      use('t2', 'Bash', { command: 'pnpm test' }, s(5)),
      done('t2', 'failed', s(5.5), true),
      use('t3', 'Bash', { command: 'pnpm test' }, s(6)),
      done('t3', 'passed', s(6.5)),
    ])
    const frames = screen.getAllByTestId('sequence-frame')
    expect(frames.map((frame) => frame.textContent)).toEqual(['parallel ×2', 'retry ×3'])
    expect(rowOf('p1').getAttribute('data-frame')).toBe('parallel')
    expect(rowOf('p2').getAttribute('data-frame')).toBe('parallel')
    expect(rowOf('t3').getAttribute('data-frame')).toBe('retry')
    expect(rowOf('a1').getAttribute('data-frame')).toBeNull()
    expect(rowOf('a2').getAttribute('data-frame')).toBeNull()
  })

  it('folds a run of the same tool into one row `Read ×N` that opens on a click, and a section into its header with its length and steps', async () => {
    const reads = [1, 2, 3, 4].flatMap((n) => [use(`r${n}`, 'Read', { file_path: `f${n}.ts` }, s(n)), done(`r${n}`, 'ok', s(n + 0.2))])
    await mount([prompt('read them', s(0)), ...reads, say('read', s(6))])
    const run = screen.getByTestId('sequence-repeat')
    expect(run.textContent).toContain('Read ×4')
    expect(screen.queryByTestId('sequence-row-r1')).toBeNull()
    fireEvent.click(within(run).getByRole('button'))
    expect(screen.queryByTestId('sequence-repeat')).toBeNull()
    expect(['r1', 'r2', 'r3', 'r4'].map((id) => rowOf(id).getAttribute('data-step'))).toEqual(['r1', 'r2', 'r3', 'r4'])

    const header = screen.getByTestId('sequence-section')
    expect(header.textContent).toContain('Turn 1 · you')
    expect(header.textContent).toContain('4 steps')
    expect(header.textContent).toContain('6.0 s')
    fireEvent.click(within(header).getByRole('button'))
    expect(within(header).getByRole('button').getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('sequence-row-r1')).toBeNull()
    expect(screen.getByTestId('sequence-section').textContent).toContain('4 steps')
  })

  it('opens the panel of a step: tool, argument, start, length, the first line of its result; «Show in Transcript» names the call', async () => {
    const onShow = vi.fn()
    await mount([prompt('go', s(0)), use('e1', 'Edit', { file_path: 'src/b.ts' }, s(2)), done('e1', 'String to replace not found in file.\nmore', s(2.5), true)], { onShow })
    fireEvent.click(within(rowOf('e1')).getByRole('button'))
    const panel = screen.getByRole('complementary', { name: 'Step' })
    expect(within(panel).getByTestId('sequence-panel-tool').textContent).toBe('Edit')
    expect(within(panel).getByTestId('sequence-panel-argument').textContent).toBe('src/b.ts')
    expect(within(panel).getByTestId('sequence-panel-start').textContent).toMatch(/^\d{2}:\d{2}:\d{2}$/)
    expect(within(panel).getByTestId('sequence-panel-took').textContent).toBe('0.5 s')
    expect(within(panel).getByTestId('sequence-panel-result').textContent).toBe('String to replace not found in file.')
    expect(within(panel).getByText('Error')).toBeTruthy()
    fireEvent.click(within(panel).getByRole('button', { name: 'Show in Transcript' }))
    expect(onShow).toHaveBeenCalledWith('e1')
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('complementary', { name: 'Step' })).toBeNull()
  })

  it('picks the turn: the last at first, `‹ Prompt N of M · K turns ›`, and «of the last M» while the Transcript has earlier events to read', async () => {
    const load = vi.fn()
    const events = [prompt('first', s(0)), use('a', 'Read', { file_path: 'a.ts' }, s(1)), done('a', 'ok', s(1.1)), prompt('second', s(10)), use('b', 'Grep', { pattern: 'b' }, s(11)), done('b', 'ok', s(11.1))]
    const view = await mount(events)
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 2 of 2 · 1 turn')
    expect(screen.getByTestId('sequence-row-b')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Next prompt' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Previous prompt' }))
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 1 of 2 · 1 turn')
    expect(screen.getByTestId('sequence-row-a')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Previous prompt' }) as HTMLButtonElement).disabled).toBe(true)
    view.unmount()

    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    const loaded = render(<SequenceView events={events} session={null} earlier={{ load, loading: false }} onShowInTranscript={() => undefined} />)
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 2 of the last 2 · 1 turn')
    fireEvent.click(screen.getByRole('button', { name: 'Previous prompt' }))
    fireEvent.click(screen.getByRole('button', { name: 'Previous prompt' }))
    expect(load).toHaveBeenCalledTimes(1)
    // The earlier part read: the turn before the first one shown is picked.
    loaded.rerender(<SequenceView events={[prompt('zero', s(-10)), ...events]} session={null} onShowInTranscript={() => undefined} />)
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 1 of 3 · 1 turn')
  })

  it('says so when the Session has no message of the person yet', async () => {
    await mount([say('hello', s(0))])
    expect(screen.getByTestId('sequence-empty').textContent).toBe('No message of yours in this Session yet')
    expect(screen.queryByTestId('sequence-load-earlier')).toBeNull()
  })

  // worfy-polish ticket 622.
  it('says nothing of the Session’s messages while its history is read, nor when it was not read', async () => {
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    const retry = vi.fn()
    const over = (history: HistoryRead | undefined) => <SequenceView events={[]} session={null} history={history} onShowInTranscript={() => undefined} />
    const view = render(over({ state: 'reading' }))
    expect(screen.getByTestId('sequence-reading')).toBeTruthy()
    expect(screen.queryByTestId('sequence-empty')).toBeNull()
    view.rerender(over({ state: 'failed', reason: 'the file is gone', retry }))
    expect(screen.queryByTestId('sequence-reading')).toBeNull()
    expect(screen.queryByText(/No message of yours/u)).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('The transcript was not read: the file is gone')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledTimes(1)
    view.rerender(over(undefined))
    expect(screen.queryByTestId('sequence-reading')).toBeNull()
    expect(screen.getByTestId('sequence-empty').textContent).toBe('No message of yours in this Session yet')
  })

  it('offers «Load earlier» when the person’s last message lies before the part of the transcript read', async () => {
    const load = vi.fn()
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    const view = render(<SequenceView events={[say('working', s(0))]} session={null} earlier={{ load, loading: false }} onShowInTranscript={() => undefined} />)
    expect(screen.getByTestId('sequence-empty').textContent).toBe('No message of yours in the part of the transcript read yet')
    fireEvent.click(screen.getByTestId('sequence-load-earlier'))
    expect(load).toHaveBeenCalledTimes(1)
    view.rerender(<SequenceView events={[say('working', s(0))]} session={null} earlier={{ load, loading: true }} onShowInTranscript={() => undefined} />)
    expect((screen.getByTestId('sequence-load-earlier') as HTMLButtonElement).disabled).toBe(true)
    // The earlier part read: its last message of the person is the turn shown.
    view.rerender(<SequenceView events={[prompt('fix it', s(-10)), use('r1', 'Read', { file_path: 'a.ts' }, s(-9)), done('r1', 'ok', s(-8.9)), say('working', s(0))]} session={null} onShowInTranscript={() => undefined} />)
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 1 of 1 · 1 turn')
    expect(rowOf('r1')).toBeTruthy()
  })

  it('never folds an error into a run of the same tool: the run breaks around it', async () => {
    // Seven reads of seven files, the fourth an error.
    const reads = [1, 2, 3, 4, 5, 6, 7].flatMap((n) => [use(`r${n}`, 'Read', { file_path: `f${n}.ts` }, s(n)), done(`r${n}`, n === 4 ? 'no such file' : 'ok', s(n + 0.2), n === 4)])
    await mount([prompt('read them', s(0)), ...reads, say('read', s(9))])
    expect(screen.getAllByTestId('sequence-repeat').map((run) => run.textContent)).toEqual([expect.stringContaining('Read ×3'), expect.stringContaining('Read ×3')])
    expect(within(rowOf('r4')).getByTestId('sequence-chip').getAttribute('data-error')).toBe('true')
    expect(screen.getByTestId('sequence-reply-r4')).toBeTruthy()
  })
})

describe('the mode of a panel with the switch', () => {
  it('goes back to the Transcript when a jump of the panel’s own arrives (a quote’s «Show it»): in Sequence it would land in the hidden log', async () => {
    const { renderHook } = await import('@testing-library/react')
    const { useSessionMode } = await import('../../src/renderer/agent-turn/session-mode')
    const onJump = vi.fn()
    const hook = renderHook(({ jump }) => useSessionMode({ jump, onJump }), { initialProps: { jump: null as { seq: number; anchor: string } | null } })
    act(() => hook.result.current.setMode('sequence'))
    expect(hook.result.current.mode).toBe('sequence')
    hook.rerender({ jump: null })
    expect(hook.result.current.mode).toBe('sequence')
    const shown = { seq: 1, anchor: 'q1' }
    hook.rerender({ jump: shown })
    expect(hook.result.current.mode).toBe('transcript')
    expect(hook.result.current.jump).toBe(shown)
    // The same jump on the panel's next render does not take it off Sequence once more.
    act(() => hook.result.current.setMode('sequence'))
    hook.rerender({ jump: shown })
    expect(hook.result.current.mode).toBe('sequence')
  })
})

/** A turn of the Session as `claudeHome.agentTurn` answers it: an Agent call starts Explore in the background, which reports after the next message. */
function answer(): AgentTurnAnswer {
  const call = (id: string, name: string, argument: string, start: number, end: number | null, isError: boolean | null = false) => ({ id, name, argument, messageId: `m-${id}`, start, end, isError, resultLine: end === null ? null : 'ok' })
  const section = (index: number, origin: AgentTurnRead['sections'][number]['origin'], start: number, end: number, calls: ReturnType<typeof call>[]) => ({ index, origin, start, end, calls, responses: [], parallel: [], retries: [], result: null, waits: [], numbers: null })
  const turn: AgentTurnRead = {
    index: 0,
    prompt: 'map the parser',
    start: s(0),
    end: s(40),
    sections: [
      section(0, { kind: 'human' }, s(0), s(5), [call('ag1', 'Agent', 'Map the parser', s(1), s(1.1)), call('g1', 'Grep', 'parse', s(2), s(2.2))]),
      section(1, { kind: 'report', taskId: 'task-1', toolUseId: 'ag1' }, s(40), s(40), []),
    ],
    subagents: [{ taskId: 'task-1', toolUseId: 'ag1', description: 'Map the parser', subagentType: 'Explore', background: true, start: s(1), end: s(40), status: 'completed', afterTurnEnd: true }],
    compactions: [],
    waits: [],
    journal: false,
    quiet: [],
  }
  const step: AgentTurnRead = { ...turn, prompt: 'Map the parser', sections: [section(0, { kind: 'human' }, s(1), s(30), [call('x1', 'Read', 'src/shared/transcript/parse.ts', s(3), s(3.2))])], subagents: [] }
  return { found: true, vendor: 'claude', turn, next: s(20), subagents: [{ taskId: 'task-1', agentId: 'task-1', turns: [step] }] }
}

/** A turn where the Agent reads one file and its Subagent then reads two, each read short and fine. */
function fastReads(): AgentTurnAnswer {
  const call = (id: string, name: string, argument: string, start: number, end: number) => ({ id, name, argument, messageId: `m-${id}`, start, end, isError: false, resultLine: 'ok' })
  const section = (index: number, start: number, end: number, calls: ReturnType<typeof call>[]): AgentTurnRead['sections'][number] => ({ index, origin: { kind: 'human' }, start, end, calls, responses: [], parallel: [], retries: [], result: null, waits: [], numbers: null })
  const turn: AgentTurnRead = {
    index: 0,
    prompt: 'read the parser',
    start: s(0),
    end: s(5),
    sections: [section(0, s(0), s(5), [call('ag1', 'Agent', 'Read the parser', s(0.5), s(0.6)), call('r1', 'Read', 'src/a.ts', s(1), s(1.1))])],
    subagents: [{ taskId: 'task-1', toolUseId: 'ag1', description: 'Read the parser', subagentType: 'Explore', background: false, start: s(0.5), end: s(2), status: 'completed', afterTurnEnd: false }],
    compactions: [],
    waits: [],
    journal: false,
    quiet: [],
  }
  const step: AgentTurnRead = { ...turn, prompt: 'Read the parser', sections: [section(0, s(0.5), s(2), [call('r2', 'Read', 'src/b.ts', s(1.2), s(1.3)), call('r3', 'Read', 'src/c.ts', s(1.4), s(1.5))])], subagents: [] }
  return { found: true, vendor: 'claude', turn, next: null, subagents: [{ taskId: 'task-1', agentId: 'task-1', turns: [step] }] }
}

describe('a turn of a Session read through claudeHome.agentTurn', () => {
  it('keeps fast reads of one tool by the Agent and by its Subagent on their own lanes, not folded into one `Read ×N` row', async () => {
    answers['claudeHome.watchAgentTurn'] = () => ({ version: 1, result: { ok: true, value: fastReads() } })
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    render(<SequenceView events={[prompt('read the parser', s(0))]} session={{ projectRoot: '/repo/example', sessionId: 'eeeeeeee-0000-4000-8000-000000000006', codex: false }} onShowInTranscript={() => undefined} />)
    await screen.findByTestId('sequence-row-ag1')
    expect(screen.queryByTestId('sequence-repeat')).toBeNull()
    expect(['r1', 'r2', 'r3'].map((id) => rowOf(id).getAttribute('data-by'))).toEqual(['agent', 'sub:task-1', 'sub:task-1'])
  })


  it('subscribes to the turn of the person’s message, draws the Subagent’s lane, its steps and its report after the next message', async () => {
    answers['claudeHome.watchAgentTurn'] = () => ({ version: 1, result: { ok: true, value: answer() } })
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    const view = render(<SequenceView events={[prompt('map the parser', s(0))]} session={{ projectRoot: '/repo/example', sessionId: 'eeeeeeee-0000-4000-8000-000000000005', codex: false }} onShowInTranscript={() => undefined} />)
    await screen.findByTestId('sequence-row-x1')
    expect(asked).toContainEqual({ channel: 'claudeHome.watchAgentTurn', input: { projectRoot: '/repo/example', sessionId: 'eeeeeeee-0000-4000-8000-000000000005', turn: { at: s(0) } } })
    expect(screen.getAllByTestId('sequence-lane').map((lane) => lane.textContent)).toEqual(['You', 'Agent', 'Explore', 'Grep', 'Read'])
    // The Agent call goes to the Subagent's lane, its step from there to its tool.
    expect(rowOf('ag1').getAttribute('data-to')).toBe('sub:task-1')
    expect(rowOf('x1').getAttribute('data-by')).toBe('sub:task-1')
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 1 of 1 · 2 turns')
    // The report came after the person's next message: the line of that message stands before it, the report is marked.
    const rows = screen.getAllByTestId(/^sequence-(next|report|section)$/u).map((row) => row.getAttribute('data-testid'))
    expect(rows).toEqual(['sequence-section', 'sequence-next', 'sequence-section', 'sequence-report'])
    expect(screen.getByTestId('sequence-report').getAttribute('data-after')).toBe('true')
    expect(screen.getByTestId('sequence-report').textContent).toContain('report from Explore')
    expect(screen.getAllByTestId('sequence-section')[1]?.textContent).toContain('Turn 2 · report from Explore')
    // Closed with the view: the subscription ends with the same input.
    view.unmount()
    expect(asked).toContainEqual({ channel: 'claudeHome.unwatchAgentTurn', input: { projectRoot: '/repo/example', sessionId: 'eeeeeeee-0000-4000-8000-000000000005', turn: { at: s(0) } } })
  })

  it('asks a Codex Session’s turn once while its thread rests, with no subscription to the turn', async () => {
    answers['claudeHome.agentTurn'] = () => ({ ...answer(), vendor: 'codex', subagents: [{ taskId: 'task-1', agentId: null, turns: null }] })
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    render(<SequenceView events={[prompt('map the parser', s(0))]} session={{ projectRoot: '/repo/example', sessionId: 'thr-1', codex: true }} onShowInTranscript={() => undefined} />)
    await screen.findByTestId('sequence-row-g1')
    expect(asked.map((call) => call.channel).filter((channel) => /AgentTurn$/iu.test(channel))).toEqual(['claudeHome.agentTurn'])
    // A Codex Subagent is one lane with no steps.
    expect(screen.getAllByTestId('sequence-lane').map((lane) => lane.textContent)).toEqual(['You', 'Agent', 'Explore', 'Grep'])
  })

  it('says so when the Session’s files have no such turn', async () => {
    answers['claudeHome.watchAgentTurn'] = () => ({ version: 1, result: { ok: true, value: { found: false, vendor: 'claude', turn: null, next: null, subagents: [] } } })
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    render(<SequenceView events={[prompt('map the parser', s(0))]} session={{ projectRoot: '/repo/example', sessionId: 'eeeeeeee-0000-4000-8000-000000000005', codex: false }} onShowInTranscript={() => undefined} />)
    expect((await screen.findByTestId('sequence-empty')).textContent).toBe('This turn is not in the Session’s transcript yet')
  })
})

/**
 * The turn of history 1 with its journal (worfy-agent-turn ticket 07): `git push` held 25 minutes by a wait for the
 * person's permission, a section with its numbers, and a quiet stretch of the Agent.
 */
function journaled(journal: boolean): AgentTurnAnswer {
  const minute = 60_000
  const push = { id: 'p1', name: 'Bash', argument: 'git push origin main', messageId: 'm-p1', start: s(60), end: s(60) + 25 * minute + 2000, isError: false, resultLine: 'ok' }
  const wait = { start: s(60) + 500, end: s(60) + 25 * minute + 500, toolUseId: 'p1' }
  const numbers = { durationMs: 40 * minute, numTurns: 3, tokens: { input: 10, output: 2000, cacheCreation: 8000, cacheRead: 110_000 }, costUsd: 0.4231 }
  const turn: AgentTurnRead = {
    index: 0,
    prompt: 'ship it',
    start: s(0),
    end: s(0) + 40 * minute,
    sections: [{ index: 0, origin: { kind: 'human' }, start: s(0), end: s(0) + 40 * minute, calls: [push], responses: [], parallel: [], retries: [], result: null, waits: journal ? [wait] : [], numbers: journal ? numbers : null }],
    subagents: [],
    compactions: [],
    waits: journal ? [wait] : [],
    journal,
    quiet: [{ start: s(0) + 26 * minute, end: s(0) + 40 * minute }],
  }
  return { found: true, vendor: 'claude', turn, next: null, subagents: [] }
}

describe('time on a turn: «Where time went», the wait apart from the call, the mark of quiet', () => {
  const session = { projectRoot: '/repo/example', sessionId: 'eeeeeeee-0000-4000-8000-000000000007', codex: false }

  it('draws the strip above the diagram with the share of the wait for you; `git push` answers in 2 s and the wait is an arrow of its own', async () => {
    answers['claudeHome.watchAgentTurn'] = () => ({ version: 1, result: { ok: true, value: journaled(true) } })
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    render(<SequenceView events={[prompt('ship it', s(0))]} session={session} onShowInTranscript={() => undefined} />)
    const strip = await screen.findByTestId('sequence-time')
    expect(strip.textContent).toContain('Where time went')
    // Above the diagram.
    expect(strip.compareDocumentPosition(screen.getByTestId('sequence-scroll')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const wait = within(strip).getByTestId('sequence-time-wait')
    expect(wait.textContent).toContain('Waiting for you')
    expect(wait.textContent).toContain('25 m 0 s')
    expect(wait.textContent).toContain('63%')
    expect(within(strip).getByTestId('sequence-time-tools').textContent).toContain('2.0 s')
    // The call answers on its row in its own 2 s; the 25 minutes are the wait's dashed arrow to You.
    expect(within(rowOf('p1')).getByTestId('sequence-answer').textContent).toBe('✓ 2.0 s')
    expect(screen.queryByTestId('sequence-reply-p1')).toBeNull()
    const arrow = screen.getByTestId('sequence-wait')
    expect(arrow.textContent).toContain('waiting for you · 25 m 0 s')
    expect(arrow.querySelector('.w-seq__arrow--dashed')).not.toBeNull()
    // The section's numbers from the journal: its duration, tokens and cost.
    const header = screen.getByTestId('sequence-section')
    expect(header.textContent).toContain('40 m 0 s')
    expect(within(header).getByTestId('sequence-section-tokens').textContent).toBe('120K tokens')
    expect(within(header).getByTestId('sequence-section-cost').textContent).toBe('$0.4231')
    // The panel of the call says how long it waited for you.
    fireEvent.click(within(rowOf('p1')).getByRole('button'))
    expect(screen.getByTestId('sequence-panel-took').textContent).toBe('2.0 s')
    expect(screen.getByTestId('sequence-panel-waited').textContent).toBe('25 m 0 s')
    expect(screen.queryByTestId('sequence-no-journal')).toBeNull()
  })

  it('marks the Agent\'s lifeline `quiet N min` where the turn went quiet', async () => {
    answers['claudeHome.watchAgentTurn'] = () => ({ version: 1, result: { ok: true, value: journaled(true) } })
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    render(<SequenceView events={[prompt('ship it', s(0))]} session={session} onShowInTranscript={() => undefined} />)
    const mark = await screen.findByTestId('sequence-quiet')
    expect(mark.textContent).toBe('quiet 14 min')
    expect(mark.getAttribute('data-lane')).toBe('agent')
  })

  it('a turn with no journal says so, with no wait and no numbers', async () => {
    answers['claudeHome.watchAgentTurn'] = () => ({ version: 1, result: { ok: true, value: journaled(false) } })
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    render(<SequenceView events={[prompt('ship it', s(0))]} session={session} onShowInTranscript={() => undefined} />)
    const note = (await screen.findByTestId('sequence-no-journal')).textContent
    expect(note).toContain('no journal')
    // Both reasons: a turn from before the journal, and a Session worfy did not run.
    expect(note).toContain('before worfy kept one')
    expect(note).toContain('worfy did not run')
    expect(screen.queryByTestId('sequence-wait')).toBeNull()
    expect(screen.queryByTestId('sequence-section-tokens')).toBeNull()
    expect(screen.queryByTestId('sequence-time-wait')).toBeNull()
    // Without the journal the 25 minutes are the call's own.
    expect(screen.getByTestId('sequence-reply-p1').textContent).toContain('25 m 2 s')
  })
})

describe('sequenceOf: the rows drawn', () => {
  it('draws at most the window of rows of a long turn, the rest stand as space', async () => {
    const many = Array.from({ length: 600 }, (_, n) => [use(`c${n}`, n % 2 === 0 ? 'Read' : 'Grep', { file_path: `f${n}.ts` }, s(n + 1)), done(`c${n}`, 'ok', s(n + 1.1))]).flat()
    await mount([prompt('go', s(0)), ...many])
    const drawn = screen.getAllByTestId(/^sequence-row-c/u).length
    expect(drawn).toBeGreaterThan(0)
    expect(drawn).toBeLessThanOrEqual(250)
    expect(screen.getByTestId('sequence-space-after').style.height).not.toBe('0px')
  })

  it('a call both in a parallel group and in a retry chain is drawn once, in the chain (worfy-polish 537)', () => {
    const lint = [use('a', 'Bash', { command: 'pnpm lint' }, s(1)), use('b', 'Bash', { command: 'pnpm test' }, s(1.1))]
    const again = [use('b2', 'Bash', { command: 'pnpm test' }, s(4)), done('b2', 'ok', s(5))]
    const drawn = (...events: AgentEvent[]) => {
      const { rows } = sequenceOf(agentTurns([prompt('go', s(0)), ...events])[0]!, [], { next: null })
      return rows.flatMap((row) => (row.kind === 'section' ? [`${row.steps} steps`] : row.kind === 'frame' ? [`${row.frame} ×${row.count}`] : row.kind === 'call' ? [row.step.id] : []))
    }
    // Two together, one failed and was repeated: the other is alone, so no frame `parallel`.
    expect(drawn(...lint, done('b', 'failed', s(2), true), done('a', 'ok', s(3)), ...again)).toEqual(['3 steps', 'a', 'retry ×2', 'b', 'b2'])
    // Three together: the two others stay in theirs.
    expect(drawn(use('c', 'Read', { file_path: 'c.ts' }, s(0.9)), ...lint, done('b', 'failed', s(2), true), done('a', 'ok', s(3)), done('c', 'ok', s(3)), ...again)).toEqual(['4 steps', 'parallel ×2', 'c', 'a', 'retry ×2', 'b', 'b2'])
  })

  it('a row with no time stands after what came before it, and leaves the rows with a time in order (worfy-polish 537)', () => {
    const call = (id: string, start: number | null) => ({ id, name: id, argument: '', messageId: null, start, end: start, isError: false, resultLine: 'ok' })
    const turn = agentTurns([prompt('go', s(0))])[0]!
    const orderOf = (...calls: ReturnType<typeof call>[]): string[] =>
      sequenceOf({ ...turn, sections: [{ ...turn.sections[0]!, calls }] }, [], { next: null }).rows.flatMap((row) => (row.kind === 'call' ? [row.step.id] : []))
    expect(orderOf(call('late', s(9)), call('none', null), call('early', s(1)))).toEqual(['early', 'late', 'none'])
    expect(orderOf(call('none', null), call('late', s(9)), call('early', s(1)))).toEqual(['none', 'early', 'late'])
  })

  it('a step with no result of a Subagent that ended ends with it (worfy-polish 537)', () => {
    const turn = agentTurns([prompt('go', s(0)), use('ag', 'Agent', { description: 'x' }, s(1)), started('task-1', 'ag', s(1)), ended('task-1', 'ag', s(8))])[0]!
    const own = agentTurns([prompt('look', s(1)), use('r1', 'Read', { file_path: 'a.ts' }, s(2))])
    const step = (of: typeof turn) => sequenceOf(of, [{ taskId: 'task-1', turns: own }], { next: null }).steps.get('r1')
    expect(step(turn)).toMatchObject({ end: s(8), isError: null })
    expect(step({ ...turn, subagents: turn.subagents.map((each) => ({ ...each, end: null })) })).toMatchObject({ end: null })
  })

  // The Agent goes on with a Subagent by a message: its next call begins after the end the turn holds, and runs.
  it.each([
    ['after a restart', { type: 'state', state: 'starting', error: null, at: s(8) } as AgentEvent],
    ['after its report, in the same process', ended('task-1', 'ag', s(8))],
  ])('a command that runs now of a Subagent gone on with %s reads as running, the one it left as ended (worfy-polish 537)', (_when, end) => {
    const events: AgentEvent[] = [prompt('go', s(0)), { type: 'state', state: 'busy', error: null, at: s(0) }, use('ag', 'Agent', { description: 'x' }, s(1)), started('task-1', 'ag', s(1)), done('ag', 'Launched', s(1.2)), end]
    const turn = agentTurns(events)[0]!
    expect(turn.subagents.map((each) => each.end)).toEqual([s(8)])
    const own = agentTurns([prompt('look', s(1)), use('old', 'Bash', { command: 'pnpm lint' }, s(8)), use('new', 'Bash', { command: 'pnpm test' }, s(20))])
    const { steps } = sequenceOf(turn, [{ taskId: 'task-1', turns: own }], { next: null })
    expect(steps.get('old')).toMatchObject({ end: s(8), isError: null })
    expect(steps.get('new')).toMatchObject({ start: s(20), end: null, isError: null })
  })

  it('a step of a Subagent before the turn’s first section lands in the first one', () => {
    const { turn } = answer()
    const layout = sequenceOf(turn!, [{ taskId: 'task-1', turns: null }], { next: null })
    expect(layout.rows.filter((row) => row.kind === 'next')).toEqual([])
    expect(layout.lanes.map((lane) => lane.id)).toEqual(['you', 'agent', 'sub:task-1', 'tool:Grep'])
  })
})

/** The lifelines as the view drew them before worfy-polish ticket 236: a scan of every row for each end of each Subagent's lane. */
function lifelinesByScan(lanes: readonly Lane[], rows: readonly SequenceRow[], tops: readonly number[], rowHeight: number) {
  const total = tops[tops.length - 1] ?? 0
  const yOf = (at: number | null, fallback: number): number => {
    if (at === null) return fallback
    const row = rows.findIndex((each) => each.kind !== 'section' && each.at !== null && each.at >= at)
    return row === -1 ? total : tops[row]!
  }
  const afterRow = rows.findIndex((row) => row.after)
  const afterY = afterRow === -1 ? total : tops[afterRow]!
  return lanes
    .filter((lane) => lane.kind === 'subagent')
    .map((lane) => {
      const from = yOf(lane.start, 0)
      const to = lane.end === null ? total : Math.min(total, yOf(lane.end, total) + rowHeight)
      return { lane: lane.id, from, solidTo: Math.max(from, Math.min(to, afterY)), to }
    })
}

describe('lifelinesOf: where a Subagent’s lifeline runs (worfy-polish ticket 236)', () => {
  // Rows out of time order (a Subagent's step lands in its section after the Agent's later calls), sections and rows
  // with no time between them, and a part after the person's next message.
  const row = (key: string, at: number | null, kind: 'call' | 'section' | 'next' = 'call', after = false): SequenceRow =>
    kind === 'section'
      ? { key, at, after, kind, section: 0, label: key, durationMs: null, steps: 0, folded: false, numbers: null }
      : kind === 'next'
        ? { key, at, after, kind }
        : ({ key, at, after, kind: 'report', from: 'x', label: key } as SequenceRow)
  const rows: SequenceRow[] = [
    row('s0', s(0), 'section'),
    row('a', s(1)),
    row('b', s(5)),
    row('c', s(3)),
    row('d', null),
    row('s1', s(20), 'section'),
    row('e', s(9)),
    row('f', s(12)),
    row('n', null, 'next', true),
    row('g', s(30), 'call', true),
    row('h', s(25), 'call', true),
  ]
  const tops = rows.reduce<number[]>((at, each) => [...at, at[at.length - 1]! + (each.kind === 'section' ? 30 : 26)], [0])
  const lane = (id: string, start: number | null, end: number | null): Lane => ({ id, kind: 'subagent', label: id, start, end })
  const lanes: Lane[] = [
    { id: 'you', kind: 'you', label: 'You', start: null, end: null },
    { id: 'agent', kind: 'agent', label: 'Agent', start: null, end: null },
    ...[-5, 0, 1, 2, 3, 4, 5, 6, 9, 10, 12, 13, 20, 25, 26, 30, 31].flatMap((from) => [lane(`sub:${from}`, s(from), null), lane(`sub:${from}-end`, s(from), s(from + 4))]),
    lane('sub:none', null, null),
    lane('sub:open-end', null, s(10)),
    lane('sub:after-all', s(40), s(50)),
    { id: 'tool:Read', kind: 'tool', label: 'Read', start: null, end: null },
  ]

  it('puts each end at the first row at or after its moment, as the scan of every row did', () => {
    expect(lifelinesOf(lanes, rows, tops, 26)).toEqual(lifelinesByScan(lanes, rows, tops, 26))
  })

  it('a turn with no row of a time, and no row at all', () => {
    const untimed = [row('s0', null, 'section'), row('a', null)]
    const untimedTops = [0, 30, 56]
    expect(lifelinesOf(lanes, untimed, untimedTops, 26)).toEqual(lifelinesByScan(lanes, untimed, untimedTops, 26))
    expect(lifelinesOf(lanes, [], [0], 26)).toEqual(lifelinesByScan(lanes, [], [0], 26))
  })

  it('a long turn works its lifelines out once per layout, not on each scroll step of its view', async () => {
    const actual = await vi.importActual<typeof import('../../src/renderer/agent-turn/sequence')>('../../src/renderer/agent-turn/sequence')
    const counted = vi.fn(actual.lifelinesOf)
    const many = Array.from({ length: 600 }, (_, n) => [use(`c${n}`, n % 2 === 0 ? 'Read' : 'Grep', { file_path: `f${n}.ts` }, s(n + 1)), done(`c${n}`, 'ok', s(n + 1.1))]).flat()
    vi.doMock('../../src/renderer/agent-turn/sequence', () => ({ ...actual, lifelinesOf: counted }))
    try {
      await mount([prompt('go', s(0)), ...many])
      const calls = counted.mock.calls.length
      expect(calls).toBeGreaterThan(0)
      const scroller = screen.getByTestId('sequence-scroll')
      const before = screen.getByTestId('sequence-space-before')
      for (const top of [1500, 3000, 4500, 3000]) {
        scroller.scrollTop = top
        fireEvent.scroll(scroller)
      }
      // The view moved: the rows drawn are further down the turn.
      expect(before.style.height).not.toBe('0px')
      expect(counted.mock.calls.length).toBe(calls)
    } finally {
      vi.doUnmock('../../src/renderer/agent-turn/sequence')
    }
  })
})

describe('the switch Transcript | Sequence in a Subagent’s window', () => {
  it('shows the Subagent’s turn in Sequence, hides «Detailed» there, and «Show in Transcript» goes back to the Transcript', async () => {
    const PROJECT = 'alpha-0000000a'
    const SESSION = '77777777-7777-4777-8777-777777777777'
    const events = [prompt('Map the parser', s(0)), use('x1', 'Read', { file_path: 'src/parse.ts' }, s(1)), done('x1', 'ok', s(1.2)), say('mapped', s(2))]
    Object.assign(answers, {
      'projects.list': () => ({ projects: [{ id: PROJECT, name: 'alpha', path: '/repo/alpha', branch: 'main' }], activeId: PROJECT, revision: 1 }),
      'linked.state': () => ({ machines: [] }),
      'claudeHome.sessions': () => ({ live: [], history: [{ sessionId: SESSION, title: 'Wave 3', size: 10, modifiedAt: 0, live: false }] }),
      'claudeHome.watchLive': () => ({ version: 1, result: { ok: true, value: { live: [] } } }),
      'claudeHome.close': () => ({ closed: true }),
      'claudeHome.watchSubagents': () => ({ version: 1, result: { ok: true, value: { found: true, signals: [], files: [] } } }),
      'claudeHome.subagentTranscript': () => ({ found: true, events, reset: false, more: false, cursor: { offset: 0, fileId: null } }),
      'layout.get': () => ({ projectId: PROJECT, layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 }),
      'sessions.views': () => ({ views: [] }),
      'orchestrator.view': () => ({ view: null }),
    })
    const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
    render(<ExternalSessionPanel projectId={PROJECT} nodeId="orch" sessionId={SESSION} agentId="aimpl" />)
    await screen.findByTestId('transcript-text')
    expect(screen.getByRole('button', { name: 'Detailed' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sequence' }))
    await screen.findByTestId('sequence-view')
    expect(screen.queryByRole('button', { name: 'Detailed' })).toBeNull()
    // The Transcript stays where the reader left it, unseen.
    expect(screen.getByTestId('transcript-text').closest('[hidden]')).not.toBeNull()
    // The Subagent's own turn, from the events its window read: no second read of its file.
    expect(asked.filter((call) => call.channel === 'claudeHome.agentTurn' || call.channel === 'claudeHome.watchAgentTurn')).toEqual([])
    fireEvent.click(within(rowOf('x1')).getByRole('button'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show in Transcript' }))
    })
    expect(screen.queryByTestId('sequence-view')).toBeNull()
    expect(screen.getByTestId('transcript-text').closest('[hidden]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Detailed' })).toBeTruthy()
    // The step of the call is brought into view and lit, not the whole line it stands on.
    expect(screen.getByTestId('tool-call').closest('[data-item]')?.hasAttribute('data-sequence-shown')).toBe(false)
    expect(screen.getByTestId('tool-call').closest('[data-step]')?.hasAttribute('data-sequence-shown')).toBe(true)
    expect(screen.getByRole('button', { name: 'Transcript' }).getAttribute('aria-pressed')).toBe('true')
  })
})

/**
 * A turn of two sections whose Subagent reported before the person's next message: section 0 from s(0) — the Agent
 * call at s(1) —, section 1, the report, from s(8).
 */
function reported(): AgentTurnAnswer {
  const base = answer()
  const turn = base.turn!
  const [first, second] = turn.sections
  return {
    ...base,
    next: s(30),
    turn: {
      ...turn,
      end: s(9),
      sections: [first!, { ...second!, start: s(8), end: s(9), calls: [{ id: 'w1', name: 'Write', argument: 'notes.md', messageId: 'm-w1', start: s(8.5), end: s(8.6), isError: false, resultLine: 'ok' }] }],
      subagents: [{ ...turn.subagents[0]!, end: s(8), afterTurnEnd: false }],
    },
  }
}

const SESSION_FILES = { projectRoot: '/repo/example', sessionId: 'eeeeeeee-0000-4000-8000-000000000005', codex: false }
const THREE_PROMPTS = [prompt('older', s(-60)), prompt('map the parser', s(0)), prompt('later', s(30))]

describe('the Sequence view opened on a moment of a turn (worfy-agent-turn ticket 08)', () => {
  it('picks the turn the moment falls in, reads it, and brings the section that holds the moment into view, lit', async () => {
    answers['claudeHome.watchAgentTurn'] = () => ({ version: 1, result: { ok: true, value: reported() } })
    const onAimed = vi.fn()
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    render(<SequenceView events={THREE_PROMPTS} session={SESSION_FILES} aim={{ at: s(8.5), seq: 1 }} onAimed={onAimed} onShowInTranscript={() => undefined} />)
    await screen.findByTestId('sequence-row-w1')
    // The turn of the message at s(0), not the last one.
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 2 of 3 · 2 turns')
    expect(asked.filter((call) => call.channel === 'claudeHome.watchAgentTurn').map((call) => call.input)).toEqual([{ projectRoot: SESSION_FILES.projectRoot, sessionId: SESSION_FILES.sessionId, turn: { at: s(0) } }])
    // The second section, the report, holds s(8.5): it is the one brought into view.
    const sections = screen.getAllByTestId('sequence-section')
    expect(sections.map((section) => section.getAttribute('data-aimed'))).toEqual([null, 'true'])
    expect(onAimed).toHaveBeenCalledTimes(1)
  })

  it('a moment before the first message read reads the earlier part of the transcript until its turn is there', async () => {
    const load = vi.fn()
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    const events = [prompt('later', s(100)), use('r2', 'Read', { file_path: 'b.ts' }, s(101)), done('r2', 'ok', s(101.2))]
    const view = render(<SequenceView events={events} session={null} earlier={{ load, loading: false }} aim={{ at: s(2), seq: 1 }} onAimed={() => undefined} onShowInTranscript={() => undefined} />)
    expect(load).toHaveBeenCalledTimes(1)
    view.rerender(<SequenceView events={events} session={null} earlier={{ load, loading: true }} aim={{ at: s(2), seq: 1 }} onAimed={() => undefined} onShowInTranscript={() => undefined} />)
    expect(load).toHaveBeenCalledTimes(1)
    const all = [prompt('first', s(0)), use('r1', 'Read', { file_path: 'a.ts' }, s(1)), done('r1', 'ok', s(1.2)), ...events]
    view.rerender(<SequenceView events={all} session={null} aim={{ at: s(2), seq: 1 }} onAimed={() => undefined} onShowInTranscript={() => undefined} />)
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 1 of 2 · 1 turn')
    expect(rowOf('r1')).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('a read of the earlier part that brings nothing — failed, or the file moved — is not asked again: the first turn read opens', async () => {
    const load = vi.fn()
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    const events = [prompt('later', s(100)), use('r2', 'Read', { file_path: 'b.ts' }, s(101)), done('r2', 'ok', s(101.2)), prompt('last', s(200))]
    const view = render(<SequenceView events={events} session={null} earlier={{ load, loading: false }} aim={{ at: s(2), seq: 1 }} onAimed={() => undefined} onShowInTranscript={() => undefined} />)
    expect(load).toHaveBeenCalledTimes(1)
    view.rerender(<SequenceView events={events} session={null} earlier={{ load, loading: true }} aim={{ at: s(2), seq: 1 }} onAimed={() => undefined} onShowInTranscript={() => undefined} />)
    // The read ended with no new event, the earlier part still there (useClaudeHome.ts: a failure keeps its offset).
    view.rerender(<SequenceView events={events} session={null} earlier={{ load, loading: false }} aim={{ at: s(2), seq: 1 }} onAimed={() => undefined} onShowInTranscript={() => undefined} />)
    expect(load).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 1 of the last 2 · 1 turn')
    expect(rowOf('r2')).toBeTruthy()
  })

  it('a picked turn stays: once aimed, ‹ and › move as before, and the same aim does not pull the view back', async () => {
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    const events = [prompt('first', s(0)), use('a', 'Read', { file_path: 'a.ts' }, s(1)), done('a', 'ok', s(1.1)), prompt('second', s(10)), use('b', 'Read', { file_path: 'b.ts' }, s(11)), done('b', 'ok', s(11.1)), prompt('third', s(20))]
    const view = render(<SequenceView events={events} session={null} aim={{ at: s(5), seq: 1 }} onAimed={() => undefined} onShowInTranscript={() => undefined} />)
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 1 of 3 · 1 turn')
    fireEvent.click(screen.getByRole('button', { name: 'Next prompt' }))
    view.rerender(<SequenceView events={events} session={null} aim={{ at: s(5), seq: 1 }} onAimed={() => undefined} onShowInTranscript={() => undefined} />)
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 2 of 3 · 1 turn')
    // A new ask, of the same moment, opens it again.
    view.rerender(<SequenceView events={events} session={null} aim={{ at: s(5), seq: 2 }} onAimed={() => undefined} onShowInTranscript={() => undefined} />)
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 1 of 3 · 1 turn')
  })

  it('«Back» leads where the view was opened from; without a place to go back to there is none', async () => {
    const onBack = vi.fn()
    const { SequenceView } = await import('../../src/renderer/agent-turn/SequenceView')
    const view = render(<SequenceView events={[prompt('go', s(0))]} session={null} back={{ name: 'Run history', onBack }} onShowInTranscript={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Back to Run history' }))
    expect(onBack).toHaveBeenCalledTimes(1)
    view.rerender(<SequenceView events={[prompt('go', s(0))]} session={null} onShowInTranscript={() => undefined} />)
    expect(screen.queryByRole('button', { name: /^Back to/u })).toBeNull()
  })

  it('the mode of a panel: an opened turn switches it to Sequence and aims once; a new ask of it aims again', async () => {
    const { renderHook } = await import('@testing-library/react')
    const { useSessionMode } = await import('../../src/renderer/agent-turn/session-mode')
    const hook = renderHook(({ turn }) => useSessionMode(null, turn), { initialProps: { turn: undefined as { at: number; seq: number } | undefined } })
    expect(hook.result.current.mode).toBe('transcript')
    expect(hook.result.current.aim).toBeNull()
    hook.rerender({ turn: { at: s(3), seq: 1 } })
    expect(hook.result.current.mode).toBe('sequence')
    expect(hook.result.current.aim).toEqual({ at: s(3), seq: 1 })
    act(() => hook.result.current.aimed())
    expect(hook.result.current.aim).toBeNull()
    act(() => hook.result.current.setMode('transcript'))
    hook.rerender({ turn: { at: s(3), seq: 1 } })
    expect(hook.result.current.mode).toBe('transcript')
    hook.rerender({ turn: { at: s(3), seq: 2 } })
    expect(hook.result.current.mode).toBe('sequence')
    expect(hook.result.current.aim).toEqual({ at: s(3), seq: 2 })
  })

  it('a Session opened on a turn from Run history: its window opens in Sequence on that turn, and «Back» goes back to Run history once', async () => {
    const PROJECT = 'alpha-0000000a'
    const SESSION = SESSION_FILES.sessionId
    Object.assign(answers, {
      'projects.list': () => ({ projects: [{ id: PROJECT, name: 'alpha', path: '/repo/example', branch: 'main' }], activeId: PROJECT, revision: 1 }),
      'linked.state': () => ({ machines: [] }),
      'claudeHome.sessions': () => ({ live: [], history: [{ sessionId: SESSION, title: 'Wave 3', size: 10, modifiedAt: 0, live: false }] }),
      'claudeHome.watchLive': () => ({ version: 1, result: { ok: true, value: { live: [] } } }),
      'claudeHome.close': () => ({ closed: true }),
      'claudeHome.transcript': () => ({ found: true, events: THREE_PROMPTS, reset: false, more: false, cursor: { offset: 0, fileId: null } }),
      'claudeHome.watchAgentTurn': () => ({ version: 1, result: { ok: true, value: reported() } }),
      'layout.get': () => ({ projectId: PROJECT, layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 }),
      'layout.apply': () => ({ revision: 2 }),
      'sessions.views': () => ({ views: [] }),
      'orchestrator.view': () => ({ view: null }),
    })
    const { openSessionTurn, setView, useNavigation } = await import('../../src/renderer/session/navigation')
    setView('history')
    openSessionTurn({ nodeId: `session:${SESSION}`, projectId: PROJECT, external: { sessionId: SESSION } }, s(8.5), 'Run history')
    expect(useNavigation.getState().view).toBe('session')
    const turn = useNavigation.getState().opened[PROJECT]?.turn
    expect(turn).toEqual({ at: s(8.5), seq: expect.any(Number), back: { view: 'history', name: 'Run history' } })
    const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
    const view = render(<ExternalSessionPanel projectId={PROJECT} nodeId={`session:${SESSION}`} sessionId={SESSION} turn={turn} />)
    await screen.findByTestId('sequence-row-w1')
    expect(screen.getByRole('button', { name: 'Sequence' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 2 of 3 · 2 turns')
    expect(screen.getAllByTestId('sequence-section')[1]?.getAttribute('data-aimed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Back to Run history' }))
    expect(useNavigation.getState().view).toBe('history')
    // The place is used up: the same Session shown again has no «Back», and stays on its turn.
    const after = useNavigation.getState().opened[PROJECT]?.turn
    expect(after).toEqual({ at: s(8.5), seq: turn!.seq })
    view.rerender(<ExternalSessionPanel projectId={PROJECT} nodeId={`session:${SESSION}`} sessionId={SESSION} turn={after} />)
    expect(screen.queryByRole('button', { name: 'Back to Run history' })).toBeNull()
    expect(screen.getByTestId('sequence-picker-label').textContent).toBe('Prompt 2 of 3 · 2 turns')
  })
})
