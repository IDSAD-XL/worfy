// The question before an Interrupt while agents or commands work in the background of the Session
// (src/renderer/session/useInterruptQuestion.tsx, worfy-polish ticket 561), over the real renderer IPC client, the renderer's
// event store and a fake preload: when it opens and when the action goes at once, what it lists and that the list is
// current, and what closes it. Each button that asks is tested where the button is: session-view.test.tsx (the header and
// the input field, a Product Session's too), session-node-drop.test.tsx (a Session Node), quiet-turn.test.tsx (Interrupt
// and Restart of a quiet turn).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackgroundTask } from '../../src/shared/agent/background-tasks'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SubagentInfo } from '../../src/shared/transcript/subagents'
import { ms } from '../time-scale'

const SESSION = 'asked-session'
const SETTINGS = { model: null, effort: null, permissionMode: 'default' }

const task = (taskId: string, taskType: string | null = 'local_agent', description: string | null = `task ${taskId}`): BackgroundTask => ({ taskId, taskType, description })

/** What main lists in `agent.controls`; undefined: an older worfy, which lists none. */
let listed: BackgroundTask[] | undefined
/** More of what main answers in `agent.controls`. */
let more: { turn?: boolean }
/** Main fails `agent.controls`, once it is no longer held back. */
let fails: boolean
/** Holds the answer of `agent.controls` back until it resolves. */
let held: Promise<void>

beforeEach(() => {
  vi.resetModules()
  listed = []
  more = {}
  fails = false
  held = Promise.resolve()
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string) => {
      if (channel !== 'agent.controls') return { ok: false, error: `no ${channel}` }
      const value = { settings: SETTINGS, queue: { items: [], paused: false }, quietSince: null, ...(listed === undefined ? {} : { backgroundTasks: listed }), ...more }
      await held
      if (fails) return { ok: false, error: 'the Machine is unreachable' }
      return { ok: true, value }
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.doUnmock('../../src/renderer/ipc')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function accept(...events: AgentEvent[]) {
  const { acceptAgentEvent } = await import('../../src/renderer/session/store')
  act(() => {
    for (const event of events) acceptAgentEvent({ sessionId: SESSION, event })
  })
}

/**
 * A button that asks before `done`, as each Interrupt of worfy does. `vendor`: of the Session Node's view; `unnamed`: the
 * Session is an Orchestrator whose view names none; null: the window has no view of the Session.
 */
async function mount(action: 'Interrupt' | 'Restart' = 'Interrupt', vendor: 'claude' | 'codex' | 'unnamed' | null = 'claude') {
  const { useInterruptQuestion } = await import('../../src/renderer/session/useInterruptQuestion')
  const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
  const { acceptOrchestratorView } = await import('../../src/renderer/canvas/nodes/orchestrator-view')
  const session = { projectId: 'demo-00000601', nodeId: 'node', sessionId: SESSION, state: 'busy' as const, error: null, model: null, version: 1 }
  if (vendor === 'unnamed') acceptOrchestratorView({ ...session, costUsd: 0, statusBlock: null })
  else if (vendor !== null) acceptSessionNodeView({ ...session, vendor, sdkSessionId: null, cwd: '/work/demo' })
  const done = vi.fn()
  function Host({ turn }: { turn: boolean }) {
    const { ask, question } = useInterruptQuestion(SESSION, turn)
    return (
      <>
        <button type="button" onClick={() => ask(action, done)}>
          stop
        </button>
        {question}
      </>
    )
  }
  const view = render(<Host turn />)
  const press = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'stop', hidden: true })))
  return { done, press, turn: (turn: boolean) => view.rerender(<Host turn={turn} />) }
}

const said = () => screen.queryByTestId('interrupt-question-text')?.textContent
const names = () => screen.getAllByRole('listitem').map((row) => row.textContent)
const answer = (testId: string, init?: MouseEventInit) => act(async () => void fireEvent.click(screen.getByTestId(testId), init))

describe('the question before an Interrupt', () => {
  it('nothing works in the background: the first press acts, and no window opens', async () => {
    const { done, press } = await mount()
    await press()
    expect(done).toHaveBeenCalledExactlyOnceWith(SESSION, 0)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('two presses before main answered are one action', async () => {
    let letGo = () => {}
    held = new Promise((resolve) => (letGo = resolve))
    const { done, press } = await mount()
    await press()
    await press()
    expect(done).not.toHaveBeenCalled()
    await act(async () => letGo())
    expect(done).toHaveBeenCalledTimes(1)
    await press()
    expect(done).toHaveBeenCalledTimes(2)
  })

  it('a window that has just loaded, with no event yet, asks with the tasks main lists; the focus is on Keep working', async () => {
    listed = [task('a', 'local_agent', 'Fix the login'), task('b', 'local_agent', 'Review the login'), task('c', 'local_bash', 'pnpm test')]
    const { done, press } = await mount()
    await press()
    expect(said()).toBe('2 agents and 1 command work in the background. Interrupt stops them too:')
    expect(names()).toEqual(['Fix the login', 'Review the login', 'pnpm test'])
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep working' }))
    expect(done).not.toHaveBeenCalled()
    await answer('interrupt-question-confirm')
    expect(done).toHaveBeenCalledExactlyOnceWith(SESSION, 3)
  })

  it('names five and counts the others; a task without a description or of another type is counted too', async () => {
    listed = [task('a'), task('b', 'local_workflow'), task('c', null), task('d', 'local_bash', null), task('e'), task('f'), task('g')]
    const { press } = await mount()
    await press()
    expect(said()).toBe('4 agents, 1 command, 1 workflow and 1 other task work in the background. Interrupt stops them too:')
    expect(names()).toEqual(['task a', 'task b', 'task c', 'command without a name', 'task e', 'and 2 more'])
  })

  it('the list is current while the window is open, and says when nothing is left; Interrupt stays', async () => {
    listed = [task('a')]
    const { done, press } = await mount()
    await press()
    expect(said()).toBe('1 agent works in the background. Interrupt stops it too:')
    await accept({ type: 'background_tasks', tasks: [task('a'), task('b')] })
    expect(said()).toBe('2 agents work in the background. Interrupt stops them too:')
    await accept({ type: 'background_tasks', tasks: [] })
    expect(said()).toBe('Nothing works in the background now. Interrupt stops only the turn.')
    expect(screen.queryByTestId('interrupt-question-list')).toBeNull()
    await answer('interrupt-question-confirm')
    expect(done).toHaveBeenCalledExactlyOnceWith(SESSION, 0)
  })

  it('the turn ends by itself: the window closes, and the next turn does not open it again', async () => {
    listed = [task('a')]
    const { done, press, turn } = await mount()
    await press()
    expect(screen.getByRole('dialog', { name: 'Interrupt the turn and the background tasks?' })).toBeTruthy()
    turn(false)
    expect(screen.queryByRole('dialog')).toBeNull()
    turn(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(done).not.toHaveBeenCalled()
  })

  it('main’s answer wins over a list kept from before; an event that came during the ask wins over the answer', async () => {
    await accept({ type: 'background_tasks', tasks: [task('old')] })
    const { done, press } = await mount()
    await press()
    expect(done).toHaveBeenCalledTimes(1)
    let letGo = () => {}
    held = new Promise((resolve) => (letGo = resolve))
    await press()
    await accept({ type: 'background_tasks', tasks: [task('new')] })
    await act(async () => letGo())
    expect(names()).toEqual(['task new'])
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('an older worfy on the Linked machine lists no tasks: the action goes at once, or asks by what its events told', async () => {
    listed = undefined
    const { done, press } = await mount()
    await press()
    expect(done).toHaveBeenCalledTimes(1)
    await accept({ type: 'background_tasks', tasks: [task('a')] })
    await press()
    expect(names()).toEqual(['task a'])
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('the second click of a double click, and a click outside the window, answer nothing', async () => {
    listed = [task('a')]
    const { done, press } = await mount()
    await press()
    await answer('interrupt-question-confirm', { detail: 2 })
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(done).not.toHaveBeenCalled()
    await answer('interrupt-question-confirm', { detail: 1 })
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('a Codex Session tells no tasks: its running Subagents are named, and Interrupt may stop them', async () => {
    const { useSubagentsStore } = await import('../../src/renderer/claude-home/subagents')
    const agent = (id: string, status: SubagentInfo['status'], description: string | null, children: SubagentInfo[] = []) =>
      ({ id, agentId: id, toolUseId: null, parentAgentId: null, name: null, subagentType: 'worfy:reviewer', model: null, description, status, background: true, startedAt: 1, durationMs: null, summary: null, verdict: null, depth: 1, transcript: false, children }) satisfies SubagentInfo
    const tree = [agent('t1', 'done', 'Read the spec', [agent('t2', 'running', 'Try the fix')]), agent('t3', 'running', null)]
    useSubagentsStore.setState({ bySession: { [`/work/demo\0${SESSION}`]: { signals: [], files: [], found: true, tree }, '/work/demo\0other': { signals: [], files: [], found: true, tree } } })
    const { done, press } = await mount('Interrupt', 'codex')
    await press()
    expect(said()).toBe('2 agents work in the background. Interrupt may stop them too:')
    // The title promises no more than is known.
    expect(screen.getByRole('dialog', { name: 'Interrupt the turn?' })).toBeTruthy()
    expect(names()).toEqual(['Try the fix', 'reviewer'])
    await answer('interrupt-question-confirm')
    expect(done).toHaveBeenCalledExactlyOnceWith(SESSION, 0)
  })

  it('a Codex Session with a Subagent from the turn before counts each once, and the answer covers its tasks (worfy-polish ticket 601)', async () => {
    const { useSubagentsStore } = await import('../../src/renderer/claude-home/subagents')
    const agent = (id: string, description: string) =>
      ({ id: `agent:${id}`, agentId: id, toolUseId: null, parentAgentId: null, name: null, subagentType: null, model: null, description, status: 'running', background: true, startedAt: 1, durationMs: null, summary: null, verdict: null, depth: 1, transcript: false, children: [] }) satisfies SubagentInfo
    // The tree is asked for once in a while: it has no agent the tasks have only just told of.
    useSubagentsStore.setState({ bySession: { [`/work/demo\0${SESSION}`]: { signals: [], files: [], found: true, tree: [agent('thr_a', 'docs'), agent('thr_b', 'parser')] } } })
    listed = [task('thr_a', 'local_agent', 'docs'), task('thr_c', 'local_agent', 'release')]
    const { done, press } = await mount('Interrupt', 'codex')
    await press()
    expect(said()).toBe('3 agents work in the background. Interrupt may stop them too:')
    expect(names()).toEqual(['docs', 'parser', 'release'])
    // Main refuses an Interrupt that ends more tasks than the person agreed to.
    await answer('interrupt-question-confirm')
    expect(done).toHaveBeenCalledExactlyOnceWith(SESSION, 2)
  })

  it.each([
    ['codex', 'Interrupt may stop it too:', 'Interrupt the turn?'],
    ['claude', 'Interrupt stops it too:', 'Interrupt the turn and the background tasks?'],
    // A view that names no Vendor is Claude Code's.
    ['unnamed', 'Interrupt stops it too:', 'Interrupt the turn and the background tasks?'],
    // A Session of a Project never opened in this window has no view here: whose it is is not known.
    [null, 'Interrupt may stop it too:', 'Interrupt the turn?'],
  ] as const)('what an Interrupt ends is known by the Vendor, before its tree is read: %s (worfy-polish ticket 601)', async (vendor, stops, title) => {
    listed = [task('a')]
    const { press } = await mount('Interrupt', vendor)
    await press()
    expect(said()).toBe(`1 agent works in the background. ${stops}`)
    expect(screen.getByRole('dialog', { name: title })).toBeTruthy()
  })

  it('the title names what stops: the turn, the background tasks, or both, as it is now (worfy-polish ticket 582)', async () => {
    listed = [task('a')]
    more = { turn: false }
    const { press } = await mount()
    await press()
    expect(screen.getByRole('dialog', { name: 'Interrupt the background tasks?' })).toBeTruthy()
    expect(said()).toBe('1 agent works in the background. Interrupt stops it:')
    await accept({ type: 'state', state: 'busy', error: null })
    expect(screen.getByRole('dialog', { name: 'Interrupt the turn and the background tasks?' })).toBeTruthy()
    expect(said()).toBe('1 agent works in the background. Interrupt stops it too:')
    await accept({ type: 'background_tasks', tasks: [] })
    expect(screen.getByRole('dialog', { name: 'Interrupt the turn?' })).toBeTruthy()
    await accept({ type: 'state', state: 'idle', error: null })
    expect(said()).toBe('Nothing works any more: there is nothing left to interrupt.')
    // A turn that waits for an answer is a turn.
    await accept({ type: 'state', state: 'needs_permission', error: null })
    expect(said()).toBe('Nothing works in the background now. Interrupt stops only the turn.')
  })

  it('a turn that ended while main was asked has ended: the answer is older than its event (worfy-polish ticket 582)', async () => {
    let letGo = () => {}
    held = new Promise((resolve) => (letGo = resolve))
    listed = [task('a')]
    more = { turn: true }
    const { press } = await mount()
    await press()
    await accept({ type: 'state', state: 'idle', error: null })
    await act(async () => letGo())
    expect(screen.getByRole('dialog', { name: 'Interrupt the background tasks?' })).toBeTruthy()
  })

  describe('main does not answer (worfy-polish ticket 582)', () => {
    let letGo: () => void
    beforeEach(() => {
      vi.useFakeTimers()
      held = new Promise((resolve) => (letGo = resolve))
    })
    const wait = (time: number) => act(() => vi.advanceTimersByTimeAsync(time))

    it('in two seconds the window opens with what is known here, and says so; the late answer brings the numbers of now', async () => {
      await accept({ type: 'background_tasks', tasks: [task('old')] })
      listed = [task('a'), task('b', 'local_bash')]
      const { done, press } = await mount()
      await press()
      await wait(1_999)
      expect(screen.queryByRole('dialog')).toBeNull()
      await wait(1)
      expect(said()).toBe('worfy does not answer. As far as this window knows, 1 agent works in the background. Interrupt stops it too:')
      expect(names()).toEqual(['task old'])
      letGo()
      await wait(0)
      expect(said()).toBe('1 agent and 1 command work in the background. Interrupt stops them too:')
      expect(names()).toEqual(['task a', 'task b'])
      await answer('interrupt-question-confirm')
      expect(done).toHaveBeenCalledExactlyOnceWith(SESSION, 2)
    })

    it('it opens with nothing known too, and names the Linked machine; the late answer that nothing works does nothing by itself', async () => {
      vi.doMock('../../src/renderer/ipc', async (original) => ({ ...(await original<typeof import('../../src/renderer/ipc')>()), windowMachine: () => 'machine-b' }))
      const { done, press } = await mount()
      await press()
      await wait(2_000)
      expect(said()).toBe('The Linked machine does not answer: what works in the background is not known. Interrupt may stop it too.')
      letGo()
      await wait(0)
      expect(said()).toBe('Nothing works in the background now. Interrupt stops only the turn.')
      expect(done).not.toHaveBeenCalled()
    })

    it.each([
      ['of an older worfy, which does not say what works', () => (listed = undefined)],
      ['that is an error', () => (fails = true)],
    ])('a late answer %s changes nothing: what works is still not known', async (_what, answers) => {
      answers()
      const unknown = 'worfy does not answer: what works in the background is not known. Interrupt may stop it too.'
      const { press } = await mount()
      await press()
      await wait(2_000)
      expect(said()).toBe(unknown)
      letGo()
      await wait(0)
      expect(said()).toBe(unknown)
      await accept({ type: 'background_tasks', tasks: [task('a')] })
      expect(said()).toBe('worfy does not answer. As far as this window knows, 1 agent works in the background. Interrupt stops it too:')
    })

    it('Keep working is the end of that press: its late answer opens nothing, and the next press asks again', async () => {
      listed = [task('a')]
      const { done, press } = await mount()
      await press()
      await wait(2_000)
      await answer('interrupt-question-keep')
      letGo()
      await wait(ms(60_000))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(done).not.toHaveBeenCalled()
      await press()
      expect(said()).toBe('1 agent works in the background. Interrupt stops it too:')
    })
  })

  it('a Restart says so', async () => {
    listed = [task('a')]
    const { done, press } = await mount('Restart')
    await press()
    expect(screen.getByRole('dialog', { name: 'Restart the agent?' })).toBeTruthy()
    expect(said()).toBe('1 agent works in the background. A Restart stops it too:')
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }))
    expect(done).toHaveBeenCalledExactlyOnceWith(SESSION, 1)
  })
})
