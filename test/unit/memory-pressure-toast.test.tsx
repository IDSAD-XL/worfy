// The toast of a computer that runs out of memory (src/renderer/memory/MemoryPressure.tsx, worfy-polish ticket 550), over the
// real renderer IPC client, toasts and question before an Interrupt (ticket 561), and a fake preload: Interrupt asks before
// it ends background tasks and carries the number agreed to, and the toast stays until it is closed, or the work ended.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackgroundTask } from '../../src/shared/agent/background-tasks'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { MemoryWarning } from '../../src/shared/memory'

const GB = 1024 * 1024
const warning = (id: string, sessionId = 'session-1'): MemoryWarning => ({
  id,
  sessionId,
  who: 'The Orchestrator of demo',
  availableKb: 4 * GB,
  totalKb: 48 * GB,
  usedKb: 31 * GB,
  programs: [{ name: 'tsc', count: 24 }],
})
const task = (taskId: string): BackgroundTask => ({ taskId, taskType: 'local_agent', description: `task ${taskId}` })

/** What main answers, by channel; a channel without a line fails. */
let answers: Record<string, unknown>
let calls: { channel: string; input: unknown }[]
let listeners: Map<string, (payload: unknown) => void>

beforeEach(() => {
  vi.resetModules()
  answers = { 'memory.pressure': null, 'memory.interrupt': { interrupted: true }, 'agent.controls': { settings: { model: null, effort: null, permissionMode: 'default' }, queue: { items: [], paused: false }, quietSince: null, backgroundTasks: [] } }
  calls = []
  listeners = new Map()
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: unknown) => {
      calls.push({ channel, input })
      const value = await answers[channel]
      return value instanceof Error ? { ok: false, error: value.message } : value === undefined ? { ok: false, error: `no ${channel}` } : { ok: true, value }
    },
    on: (channel: string, listener: (payload: unknown) => void) => {
      listeners.set(channel, listener)
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  vi.doUnmock('../../src/renderer/ipc')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function mount({ strict = false } = {}) {
  const { MemoryPressure, MEMORY_TOAST_KEY, MEMORY_REFUSED_KEY } = await import('../../src/renderer/memory/MemoryPressure')
  const { dismissToast, pressToastAction, toasts } = await import('../../src/renderer/toast/toasts')
  const { heldNote } = await import('../../src/renderer/session/notification-target').then((target) => ({ heldNote: () => target.usePendingNote.getState().pending?.note }))
  await act(async () => void render(strict ? <StrictMode><MemoryPressure /></StrictMode> : <MemoryPressure />))
  const shown = (key = MEMORY_TOAST_KEY) => toasts.getState().toasts.filter((each) => each.key === key)
  return {
    shown,
    refused: () => shown(MEMORY_REFUSED_KEY).map((each) => each.text),
    heldNote,
    labels: () => shown()[0]?.actions?.map((each) => each.label),
    close: () => act(async () => dismissToast(MEMORY_TOAST_KEY)),
    /** Presses a button of the toast, as ToastRegion does. */
    press: (label: string) => act(async () => pressToastAction(MEMORY_TOAST_KEY, shown()[0]!.actions!.findIndex((each) => each.label === label))),
    tell: (next: MemoryWarning | null) => act(async () => listeners.get('memory.pressureChanged')?.(next)),
  }
}
const interrupts = () => calls.filter((call) => call.channel === 'memory.interrupt').map((call) => call.input)
const lists = (...tasks: BackgroundTask[]) => ((answers['agent.controls'] as { backgroundTasks: BackgroundTask[] }).backgroundTasks = tasks)
const answer = (testId: string) => act(async () => void fireEvent.click(screen.getByTestId(testId)))

describe('the toast of low memory', () => {
  it('names the Session, is told once per warning, stays closed when closed, and goes with the warning', async () => {
    const { shown, labels, close, tell } = await mount({ strict: true })
    expect(shown()).toHaveLength(0)
    await tell(warning('a'))
    expect(shown()).toHaveLength(1)
    expect(shown()[0]?.text).toContain('The Orchestrator of demo uses 31.0 GB (tsc ×24).')
    expect(labels()).toEqual(['Interrupt', 'Open'])
    await close()
    expect(shown()).toHaveLength(0)
    await tell(warning('b'))
    expect(shown()).toHaveLength(1)
    await tell(null)
    expect(shown()).toHaveLength(0)
  })

  it('a window that opens while the memory is low has it too; an event before that answer is newer', async () => {
    answers['memory.pressure'] = warning('a')
    const first = await mount()
    expect(first.shown()).toHaveLength(1)
    cleanup()
    let letGo: (value: unknown) => void = () => undefined
    answers['memory.pressure'] = new Promise((done) => (letGo = done))
    const second = await mount()
    await second.tell(null)
    await act(async () => letGo(warning('a')))
    expect(second.shown()).toHaveLength(0)
  })

  it('Open goes to the Session, and the toast stays with its Interrupt', async () => {
    const { shown, labels, press, heldNote, tell } = await mount()
    await tell(warning('a'))
    await press('Open')
    expect(heldNote()).toMatchObject({ sessionId: 'session-1' })
    expect(shown()).toHaveLength(1)
    expect(labels()).toEqual(['Interrupt', 'Open'])
  })
})

describe('Interrupt of the toast', () => {
  it('ends a turn without background tasks at once, and the toast goes', async () => {
    const { shown, press, tell } = await mount()
    await tell(warning('a'))
    await press('Interrupt')
    expect(interrupts()).toEqual([{ sessionId: 'session-1', endTasks: 0 }])
    expect(screen.queryByTestId('interrupt-question')).toBeNull()
    expect(shown()).toHaveLength(0)
  })

  it('asks before it ends background tasks: Keep working ends nothing and leaves the toast, a yes carries their number', async () => {
    lists(task('a'), task('b'), task('c'))
    const { shown, press, tell } = await mount()
    await tell(warning('a'))
    await press('Interrupt')
    // This window never opened the Session's Project: it does not know the Vendor (worfy-polish ticket 601).
    expect(screen.getByTestId('interrupt-question-text').textContent).toBe('3 agents work in the background. Interrupt may stop them too:')
    await answer('interrupt-question-keep')
    expect(interrupts()).toEqual([])
    expect(shown()).toHaveLength(1)
    await press('Interrupt')
    await answer('interrupt-question-confirm')
    expect(interrupts()).toEqual([{ sessionId: 'session-1', endTasks: 3 }])
    expect(shown()).toHaveLength(0)
  })

  it('says why it ended nothing, and the toast stands again', async () => {
    answers['memory.interrupt'] = new Error('4 background tasks of this Session are still running, and this Interrupt would end them.')
    const { shown, refused, press, tell } = await mount()
    await tell(warning('a'))
    await press('Interrupt')
    expect(refused()).toEqual(['Interrupt did not go through: 4 background tasks of this Session are still running, and this Interrupt would end them.'])
    expect(shown()).toHaveLength(1)
    answers['memory.interrupt'] = { interrupted: false }
    await press('Interrupt')
    expect(refused()).toEqual(['Nothing to interrupt: no turn runs any more'])
  })

  it('the question goes with the warning', async () => {
    lists(task('a'))
    const { shown, press, tell } = await mount()
    await tell(warning('a'))
    await press('Interrupt')
    expect(screen.queryByTestId('interrupt-question')).not.toBeNull()
    await tell(null)
    expect(screen.queryByTestId('interrupt-question')).toBeNull()
    expect(shown()).toHaveLength(0)
  })

  // Its question would go to the Linked machine, which has no such Session.
  it('is not offered in a window of a Linked machine: Open leads to this computer', async () => {
    vi.doMock('../../src/renderer/ipc', async (original) => ({ ...(await original<typeof import('../../src/renderer/ipc')>()), windowMachine: () => 'machine-b' }))
    const { labels, tell } = await mount()
    await tell(warning('a'))
    expect(labels()).toEqual(['Open'])
  })
})
