// The signals of automatic Bindings in the renderer (src/renderer/binding/store.ts): pushed by main while a Session is on
// screen, with no timer of their own; the same signals stay the same objects (worfy-perf ticket 05).
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionBindingSignals } from '../../src/shared/ipc/bindings'

const ROOT = '/repo'
const A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const B = 'bbbbbbbb-0000-4000-8000-00000000000b'
const signalsOf = (gitBranch: string): SessionBindingSignals => ({ found: true, session: { claim: null, cwd: ROOT, gitBranch, skill: null, task: null }, subagents: [] })
const moved = (sessionId: string): SessionBindingSignals => signalsOf(`${sessionId} moved`)

let asked: { channel: string; sessionId: string }[]
let pushes: boolean
let fails: boolean
let version: number
let plain: SessionBindingSignals | undefined
let pushed: ((payload: unknown) => void) | undefined
let changed: ((payload: unknown) => void) | undefined

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  asked = []
  pushes = true
  fails = false
  version = 0
  plain = undefined
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, { sessionId }: { sessionId: string }) => {
      asked.push({ channel, sessionId })
      if (fails) return Promise.resolve({ ok: false, error: `${channel}: Mini is not connected` })
      if (channel === 'bindings.watchSignals') return Promise.resolve(pushes ? { ok: true, value: { version: (version += 1), result: { ok: true, value: signalsOf(sessionId) } } } : { ok: false, error: `${channel}: not open to Linked machines` })
      if (channel === 'bindings.signals') return Promise.resolve({ ok: true, value: plain ?? signalsOf(sessionId) })
      return Promise.resolve({ ok: true, value: { closed: true } })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      if (channel === 'bindings.signalsPushed') pushed = handler
      if (channel === 'claudeHome.changed') changed = handler
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const times = (channel: string, sessionId: string) => asked.filter((each) => each.channel === channel && each.sessionId === sessionId).length
const push = (sessionId: string, value: SessionBindingSignals) => act(() => pushed?.({ projectRoot: ROOT, sessionId, version: (version += 1), result: { ok: true, value } }))

async function mount(ids: string[], liveIds: string[] = []) {
  const store = await import('../../src/renderer/binding/store')
  let renders = 0
  const hook = renderHook(
    ({ list }: { list: string[] }) => {
      renders += 1
      return store.useSessionSignals(ROOT, list, liveIds)
    },
    { initialProps: { list: ids } },
  )
  await vi.waitFor(() => expect(hook.result.current.size).toBe(ids.length))
  return { hook, store, renders: () => renders }
}

describe('useSessionSignals', () => {
  it('subscribes to each Session once, live or not, and runs no timer', async () => {
    const { store } = await mount([A, B], [A, B])
    renderHook(() => store.useSessionSignals(ROOT, [A], [A]))
    await act(async () => Promise.resolve())
    expect([times('bindings.watchSignals', A), times('bindings.watchSignals', B)]).toEqual([1, 1])
    expect(vi.getTimerCount()).toBe(0)
    await act(async () => changed?.({ projectRoot: ROOT, sessions: false, transcripts: [A, B] }))
    expect(asked.map(({ channel }) => channel)).toEqual(['bindings.watchSignals', 'bindings.watchSignals'])
  })

  it('closes the subscription of a Session that leaves the list; one that stays keeps its own', async () => {
    const { hook } = await mount([A, B])
    await act(async () => hook.rerender({ list: [B] }))
    expect([times('bindings.unwatchSignals', A), times('bindings.unwatchSignals', B)]).toEqual([1, 0])
    expect(times('bindings.watchSignals', B)).toBe(1)
    await act(async () => hook.unmount())
    expect(times('bindings.unwatchSignals', B)).toBe(1)
  })

  it('the same signals again render nothing; changed ones keep those of the other Session the same object', async () => {
    const { hook, renders } = await mount([A, B])
    const before = hook.result.current
    const drawn = renders()
    push(A, signalsOf(A))
    expect(renders()).toBe(drawn)
    expect(hook.result.current).toBe(before)
    push(A, moved(A))
    expect(hook.result.current.get(A)).toEqual(moved(A))
    expect(hook.result.current.get(B)).toBe(before.get(B))
  })

  it('signals of a Session outside the list render nothing, and the Map is the same object', async () => {
    const { hook, renders } = await mount([A])
    const other = await mount([B])
    const before = hook.result.current
    const drawn = renders()
    push(B, moved(B))
    expect(other.hook.result.current.get(B)).toEqual(moved(B))
    expect(renders()).toBe(drawn)
    expect(hook.result.current).toBe(before)
  })

  it('a plain read that a push overtook does not bring the older signals back', async () => {
    const { hook, store } = await mount([A])
    plain = signalsOf(A)
    const read = store.refreshSessionSignals(ROOT, A)
    push(A, moved(A))
    await act(async () => read)
    expect(hook.result.current.get(A)).toEqual(moved(A))
    // With none meanwhile, it counts.
    await act(async () => store.refreshSessionSignals(ROOT, A))
    expect(hook.result.current.get(A)).toEqual(signalsOf(A))
  })

  it('a Machine that cannot be reached is named in one line for all the Sessions', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    fails = true
    const store = await import('../../src/renderer/binding/store')
    renderHook(() => store.useSessionSignals(ROOT, [A, B], [A, B]))
    await act(async () => void vi.advanceTimersByTime(0))
    await act(async () => Promise.resolve())
    expect([times('bindings.watchSignals', A), times('bindings.watchSignals', B)]).toEqual([1, 1])
    expect(logged).toHaveBeenCalledOnce()
    logged.mockRestore()
  })

  it('a Machine that does not push is asked on one timer for the live Sessions, and for any of them when its transcript changes', async () => {
    pushes = false
    const { hook } = await mount([A, B], [A])
    const { UNPUSHED_MS } = await import('../../src/renderer/push')
    expect(vi.getTimerCount()).toBe(1)
    await act(async () => void vi.advanceTimersByTime(UNPUSHED_MS))
    await vi.waitFor(() => expect(times('bindings.signals', A)).toBe(2))
    expect(times('bindings.signals', B)).toBe(1)
    await act(async () => changed?.({ projectRoot: ROOT, sessions: false, transcripts: [B] }))
    await vi.waitFor(() => expect(times('bindings.signals', B)).toBe(2))
    await act(async () => hook.unmount())
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a view that names no live Session does not stop the timer of one that does, while it is there or once it is gone', async () => {
    pushes = false
    const { hook, store } = await mount([A], [A])
    const { UNPUSHED_MS } = await import('../../src/renderer/push')
    const ticks = async (count: number): Promise<number> => {
      const before = times('bindings.signals', A)
      for (let i = 0; i < count; i++) {
        await act(async () => void vi.advanceTimersByTime(UNPUSHED_MS))
        await act(async () => Promise.resolve())
      }
      return times('bindings.signals', A) - before
    }
    expect(await ticks(2)).toBe(2)
    // The Session rail (BindingRail.tsx): the same Session, no list of the live ones.
    const rail = renderHook(() => store.useSessionSignals(ROOT, [A]))
    expect(await ticks(2)).toBe(2)
    await act(async () => rail.unmount())
    expect(await ticks(2)).toBe(2)
    // Two that name it: the last one ends it, and a Session that ended in the list of one is asked for by the other's.
    const other = renderHook(({ live }: { live: string[] }) => store.useSessionSignals(ROOT, [A], live), { initialProps: { live: [A] } })
    other.rerender({ live: [] })
    expect(await ticks(2)).toBe(2)
    other.rerender({ live: [A] })
    await act(async () => hook.unmount())
    expect(await ticks(2)).toBe(2)
    other.rerender({ live: [] })
    expect(await ticks(2)).toBe(0)
  })
})
