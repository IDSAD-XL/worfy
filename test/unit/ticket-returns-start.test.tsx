// The count of returns stays off a Project's start (src/renderer/pipeline/useTicketReturns.ts; the red main of
// 9ea1c08a1, where an Auberge-sized Project became interactive in 10 s against a 7.3 s budget): the window asks main's
// Ticket path reader to watch a Project only once the renderer is idle, and a path read with no returns changes
// nothing the Canvas lays out or draws — `↺0` and «not read yet» look alike, so neither re-lays a frame. main is stood in.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ipc = vi.hoisted(() => {
  const listeners = new Set<(event: unknown) => void>()
  return {
    listeners,
    invoke: vi.fn<(channel: string, input: unknown) => Promise<unknown>>(() => Promise.resolve({ ok: true, value: { watching: true } })),
    subscribe: vi.fn((_channel: string, listener: (event: unknown) => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    }),
  }
})
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({ ...(await importOriginal<object>()), invoke: ipc.invoke, subscribe: ipc.subscribe }))

const { useTicketReturns } = await import('../../src/renderer/pipeline/useTicketReturns')

/** The idle callbacks the renderer would run, run only when the test says so. */
let idle: (() => void)[] = []
const runIdle = async () => {
  const due = idle
  idle = []
  for (const run of due) run()
  // The open goes out after the one sent before it was answered: a few turns of the microtask queue.
  for (let n = 0; n < 5; n += 1) await Promise.resolve()
}
const flush = async () => {
  for (let n = 0; n < 5; n += 1) await Promise.resolve()
}

const opens = () => ipc.invoke.mock.calls.filter(([channel]) => channel === 'ticketPath.open')
const closes = () => ipc.invoke.mock.calls.filter(([channel]) => channel === 'ticketPath.close')

const readPath = (ticket: string, returnCount: number) => ({
  state: 'read' as const,
  path: { ticket, done: false, attempts: [], stages: [], returns: [], arcs: [], returnCount, unknownReturns: 0, journal: null },
  at: 1,
  problems: [],
})
const emit = (projectId: string, ticket: string, state: unknown) => {
  for (const listener of [...ipc.listeners]) listener({ projectId, ticket, state })
}

let project = 0
beforeEach(() => {
  ipc.invoke.mockClear()
  idle = []
  vi.stubGlobal('requestIdleCallback', (run: () => void) => {
    idle.push(run)
    return idle.length
  })
  vi.stubGlobal('cancelIdleCallback', () => undefined)
  project += 1
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the count of returns stays off the start of a Project', () => {
  it('asks main to watch the Project only once the renderer is idle, not while the Canvas is being drawn', async () => {
    const projectId = `p-start-${project}`
    renderHook(() => useTicketReturns(projectId))
    await flush()
    expect(opens()).toEqual([])
    await runIdle()
    expect(opens()).toEqual([['ticketPath.open', { projectId }]])
  })

  it('a view gone before the renderer was idle opens nothing and closes nothing', async () => {
    const projectId = `p-start-${project}`
    const view = renderHook(() => useTicketReturns(projectId))
    view.unmount()
    await runIdle()
    expect(opens()).toEqual([])
    expect(closes()).toEqual([])
  })

  it('paths read with no returns render nothing new; a path with returns does, and its count going to none does too', async () => {
    const projectId = `p-start-${project}`
    let renders = 0
    const view = renderHook(() => {
      renders += 1
      return useTicketReturns(projectId)
    })
    await runIdle()
    const before = renders
    const first = view.result.current
    act(() => {
      for (let num = 1; num <= 15; num += 1) emit(projectId, `demo/${String(num).padStart(2, '0')}`, readPath(`demo/${String(num).padStart(2, '0')}`, 0))
    })
    expect(renders).toBe(before)
    expect(view.result.current).toBe(first)

    act(() => emit(projectId, 'demo/03', readPath('demo/03', 2)))
    expect(view.result.current).toEqual({ 'demo/3': 2 })
    act(() => emit(projectId, 'demo/03', readPath('demo/03', 0)))
    expect(view.result.current).toEqual({})
  })
})
