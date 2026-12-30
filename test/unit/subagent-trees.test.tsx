// The renderer's store of Subagent trees (ticket 15, src/renderer/claude-home/subagents.ts): when
// the list of Sessions on the Canvas changes, a Session that stays in the list keeps its tree and
// its reader, and is not asked again; a Session that leaves the list is released. Main pushes the files; a
// Machine that does not is asked on one timer while a Subagent runs, by the files or by a live Session's events.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SubagentFile, SubagentInfo, SubagentSignal } from '../../src/shared/transcript/subagents'

const ROOT = '/Users/test/projects/demo'
const A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const B = 'bbbbbbbb-0000-4000-8000-00000000000b'

/** A running Subagent of the Session: one Agent call without a result. */
const running = (sessionId: string): SubagentSignal[] => [
  { kind: 'call', toolUseId: `toolu_${sessionId.slice(0, 4)}`, at: 1000, parentToolUseId: null, subagentType: 'scout', description: null, name: null, model: null, background: false },
]

let asked: Array<{ channel: string; input: unknown }>
let changed: ((payload: unknown) => void) | undefined
/** What main answers for a Session's files; by default, a running Subagent. */
let filesOf: (sessionId: string) => { signals: SubagentSignal[]; files: SubagentFile[]; found: boolean; processStartedAt?: number; tree?: SubagentInfo[] }
/** The Project's history main answers; with `codex`, the window asks for it every CODEX_SESSIONS_POLL_MS. */
let history: { sessionId: string; modifiedAt: number }[]
let codexList: boolean
/** Whether main pushes the files: false is an older Linked machine. */
let pushes: boolean
/** While set, the answer of a subscription waits for it. */
let hold: Promise<void> | undefined
let pushed: ((payload: unknown) => void) | undefined
let version: number

beforeEach(() => {
  vi.resetModules()
  // A chain of timeouts polls too: the tests that count the timers see it.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  asked = []
  changed = undefined
  filesOf = (sessionId) => ({ signals: running(sessionId), files: [], found: true })
  history = []
  codexList = false
  pushes = true
  hold = undefined
  pushed = undefined
  version = 0
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      if (channel === 'claudeHome.watchSubagents') {
        if (!pushes) return Promise.resolve({ ok: false, error: `${channel}: not open to Linked machines` })
        const update = { version: (version += 1), result: { ok: true, value: filesOf((input as { sessionId: string }).sessionId) } }
        return (hold ?? Promise.resolve()).then(() => ({ ok: true, value: update }))
      }
      if (channel === 'claudeHome.subagents') {
        const { sessionId } = input as { sessionId: string }
        return Promise.resolve({ ok: true, value: filesOf(sessionId) })
      }
      if (channel === 'claudeHome.sessions') {
        const entries = history.map((entry) => ({ ...entry, size: 0, live: false }))
        return Promise.resolve({ ok: true, value: { live: [], history: entries, ...(codexList ? { codex: true } : {}) } })
      }
      if (channel === 'claudeHome.watchLive') return Promise.resolve({ ok: true, value: { version: 1, result: { ok: true, value: { live: [] } } } })
      return Promise.resolve({ ok: true, value: {} })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      if (channel === 'claudeHome.changed') changed = handler
      if (channel === 'claudeHome.subagentsPushed') pushed = handler
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const asksOf = (channel: string, sessionId: string) => asked.filter((each) => each.channel === channel && (each.input as { sessionId: string }).sessionId === sessionId).length
/** How often the Session's files were asked for: by the subscription, or by the plain call of a Machine that does not push. */
const readsOf = (sessionId: string) => asksOf(pushes ? 'claudeHome.watchSubagents' : 'claudeHome.subagents', sessionId)
const closesOf = (sessionId: string) => asksOf('claudeHome.unwatchSubagents', sessionId)
/** Main sends the files of a Session. */
const push = (sessionId: string, value: ReturnType<typeof filesOf>) => act(() => pushed?.({ projectRoot: ROOT, sessionId, version: (version += 1), result: { ok: true, value } }))

async function mount(ids: string[]) {
  const store = await import('../../src/renderer/claude-home/subagents')
  const hook = renderHook(({ list }: { list: string[] }) => store.useSubagentTrees(ROOT, list), { initialProps: { list: ids } })
  return { hook, store }
}

describe('useSubagentTrees: the list of Sessions changes', () => {
  it('keeps the tree of a Session that stays in the list and does not ask for it again', async () => {
    const { hook } = await mount([A])
    await vi.waitFor(() => expect(hook.result.current.get(A)).toHaveLength(1))
    expect(readsOf(A)).toBe(1)

    act(() => hook.rerender({ list: [A, B] }))
    // No frame without the tree of A while B is read.
    expect(hook.result.current.get(A)).toHaveLength(1)
    await vi.waitFor(() => expect(hook.result.current.get(B)).toHaveLength(1))
    expect(hook.result.current.get(A)).toHaveLength(1)
    expect(readsOf(A)).toBe(1)
    expect(readsOf(B)).toBe(1)
    expect(closesOf(A)).toBe(0)

    // A is still subscribed to: what main sends of it is shown.
    push(A, { signals: [], files: [], found: true })
    expect(hook.result.current.has(A)).toBe(false)
    expect(hook.result.current.get(B)).toHaveLength(1)
  })

  it('closes the subscription of a Session that leaves the list, and every one on unmount', async () => {
    const { hook, store } = await mount([A, B])
    await vi.waitFor(() => expect(hook.result.current.size).toBe(2))

    await act(async () => hook.rerender({ list: [B] }))
    expect(Object.keys(store.useSubagentsStore.getState().bySession)).toEqual([`${ROOT}\0${B}`])
    expect([closesOf(A), closesOf(B)]).toEqual([1, 0])
    // One that main had on its way.
    push(A, { signals: running(A), files: [], found: true })
    expect(Object.keys(store.useSubagentsStore.getState().bySession)).toEqual([`${ROOT}\0${B}`])

    await act(async () => hook.unmount())
    expect(store.useSubagentsStore.getState().bySession).toEqual({})
    expect([closesOf(A), closesOf(B)]).toEqual([1, 1])
    expect([readsOf(A), readsOf(B)]).toEqual([1, 1])
  })

  it('two views of one Session share one subscription; the last of them closes it', async () => {
    const { hook, store } = await mount([A])
    const other = renderHook(() => store.useSubagentTree(ROOT, A))
    await vi.waitFor(() => expect(other.result.current).toHaveLength(1))
    expect(readsOf(A)).toBe(1)
    await act(async () => hook.unmount())
    expect(closesOf(A)).toBe(0)
    push(A, { signals: [...running(A), ...running(B)], files: [], found: true })
    expect(other.result.current).toHaveLength(2)
    await act(async () => other.unmount())
    expect(closesOf(A)).toBe(1)
  })
})

/** A live Session of worfy whose Orchestrator called a Subagent, and maybe got its result. */
async function live(sessionId: string, result: boolean) {
  const { useSessionLogs } = await import('../../src/renderer/session/store')
  const events: AgentEvent[] = [{ type: 'tool_use', id: 'toolu_live', name: 'Agent', input: { subagent_type: 'implementer' }, parentToolUseId: null }]
  if (result) events.push({ type: 'tool_result', toolUseId: 'toolu_live', content: 'done', isError: false, parentToolUseId: null })
  act(() => useSessionLogs.setState(({ logs }) => ({ logs: { ...logs, [sessionId]: { events, first: 0, echo: null, queue: null, settings: null, modelPick: null, context: null } } })))
}

describe('useSubagentTrees: main pushes the files (worfy-perf ticket 05)', () => {
  it('runs no timer, though a Subagent of each Session runs, and asks for nothing by itself', async () => {
    await live(A, false)
    const { hook } = await mount([A, B])
    await vi.waitFor(() => expect(hook.result.current.size).toBe(2))
    expect(vi.getTimerCount()).toBe(0)
    // The event the other watcher sends about the same write is not a reason to ask either.
    await act(async () => changed?.({ projectRoot: ROOT, sessions: false, transcripts: [A, B] }))
    expect([readsOf(A), readsOf(B)]).toEqual([1, 1])
  })

  it('the same files sent again keep the trees the same objects; changed ones rebuild the tree of their Session only', async () => {
    const { hook, store } = await mount([A, B])
    await vi.waitFor(() => expect(hook.result.current.size).toBe(2))
    const before = hook.result.current
    const files = store.useSubagentsStore.getState().bySession
    push(A, { signals: running(A), files: [], found: true })
    expect(store.useSubagentsStore.getState().bySession).toBe(files)
    expect(hook.result.current).toBe(before)

    push(A, { signals: [...running(A), ...running(B)], files: [], found: true })
    expect(hook.result.current.get(A)).toHaveLength(2)
    expect(hook.result.current.get(B)).toBe(before.get(B))
  })

  it('an update older than the one shown is dropped, whichever came first', async () => {
    let answer: (() => void) | undefined
    hold = new Promise((resolve) => (answer = resolve))
    const { hook } = await mount([A])
    await vi.waitFor(() => expect(readsOf(A)).toBe(1))
    // Sent while the answer of the subscription is on its way, with the newer files.
    push(A, { signals: [...running(A), ...running(B)], files: [], found: true })
    expect(hook.result.current.get(A)).toHaveLength(2)
    await act(async () => answer!())
    await act(async () => Promise.resolve())
    expect(hook.result.current.get(A)).toHaveLength(2)
  })

  it('asks once more when the last running Subagent ends by the live events: the event of its files may be lost', async () => {
    filesOf = () => ({ signals: [], files: [], found: false })
    await live(A, false)
    const { hook } = await mount([A])
    await vi.waitFor(() => expect(hook.result.current.get(A)?.[0]?.status).toBe('running'))
    await vi.waitFor(() => expect(readsOf(A)).toBe(1))
    await live(A, true)
    await vi.waitFor(() => expect(hook.result.current.get(A)?.[0]?.status).toBe('done'))
    await vi.waitFor(() => expect(readsOf(A)).toBe(2))
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('useSubagentTrees: a Machine that does not push the files (an older worfy)', () => {
  let poll: () => Promise<void>
  beforeEach(async () => {
    pushes = false
    const { UNPUSHED_MS } = await import('../../src/renderer/push')
    poll = () => act(async () => void vi.advanceTimersByTime(UNPUSHED_MS))
  })

  it('a change of its transcript reads the Session again, until it leaves the list', async () => {
    const { hook } = await mount([A, B])
    await vi.waitFor(() => expect(hook.result.current.size).toBe(2))
    await act(async () => changed?.({ projectRoot: ROOT, sessions: false, transcripts: [A] }))
    await vi.waitFor(() => expect(readsOf(A)).toBe(2))
    expect(readsOf(B)).toBe(1)
    await act(async () => hook.rerender({ list: [B] }))
    await act(async () => changed?.({ projectRoot: ROOT, sessions: false, transcripts: [A] }))
    expect(readsOf(A)).toBe(2)
  })

  it('asks on one timer while only the live events show a running Subagent, once more when it ends, then stops', async () => {
    // Claude Code has not written the Session's files yet, and no change of them comes: a late
    // file event (FSEvents under load) must not leave the Subagent unopenable.
    filesOf = () => ({ signals: [], files: [], found: false })
    await live(A, false)
    const { hook } = await mount([A])
    await vi.waitFor(() => expect(readsOf(A)).toBe(1))
    expect(hook.result.current.get(A)?.[0]?.status).toBe('running')

    await poll()
    await vi.waitFor(() => expect(readsOf(A)).toBe(2))
    await poll()
    await vi.waitFor(() => expect(readsOf(A)).toBe(3))
    expect(vi.getTimerCount()).toBe(1)

    // The Subagent ends before the next tick: its transcript may have appeared since the last read,
    // and its file event may be lost, so the files are read once more when it ends.
    await live(A, true)
    await vi.waitFor(() => expect(hook.result.current.get(A)?.[0]?.status).toBe('done'))
    await vi.waitFor(() => expect(readsOf(A)).toBe(4))
    for (let i = 0; i < 3; i += 1) await poll()
    expect(readsOf(A)).toBe(4)
  })

  it('stops asking when the hook unmounts while a Subagent runs', async () => {
    filesOf = () => ({ signals: [], files: [], found: false })
    await live(A, false)
    const { hook } = await mount([A])
    await vi.waitFor(() => expect(readsOf(A)).toBe(1))
    await poll()
    await vi.waitFor(() => expect(readsOf(A)).toBe(2))

    await act(async () => hook.unmount())
    expect(vi.getTimerCount()).toBe(0)
  })

  it('asks again only for the Session whose live events show a running Subagent', async () => {
    filesOf = () => ({ signals: [], files: [], found: false })
    await live(A, false)
    await mount([A, B])
    await vi.waitFor(() => expect(readsOf(A)).toBe(1))
    await vi.waitFor(() => expect(readsOf(B)).toBe(1))
    for (const reads of [2, 3, 4]) {
      await poll()
      await vi.waitFor(() => expect(readsOf(A)).toBe(reads))
    }
    expect(readsOf(B)).toBe(1)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('does not ask again for a Session whose Subagents have only ended or were interrupted (ADR-0085)', async () => {
    // The Subagent's call is at 1000; the Session's running process started at 5000, after it.
    filesOf = (sessionId) => ({ signals: running(sessionId), files: [], found: true, processStartedAt: 5000 })
    const { hook } = await mount([A])
    await vi.waitFor(() => expect(hook.result.current.get(A)?.[0]?.status).toBe('interrupted'))
    for (let i = 0; i < 3; i += 1) await poll()
    expect(readsOf(A)).toBe(1)
  })

  it('asks the Machine to push once, not at every read', async () => {
    const { hook } = await mount([A])
    await vi.waitFor(() => expect(hook.result.current.get(A)).toHaveLength(1))
    await poll()
    await vi.waitFor(() => expect(readsOf(A)).toBe(2))
    expect(asked.filter(({ channel }) => channel === 'claudeHome.watchSubagents')).toHaveLength(1)
    await act(async () => hook.unmount())
    expect(closesOf(A)).toBe(0)
  })
})

// «Hide» (ADR-0085): the first read of a Project's hidden entries may answer after a Hide did; the
// older list must not replace the newer one.
describe('hidden Subagent entries', () => {
  it('keeps the list of a Hide answered while the first read was under way', async () => {
    let answerRead: ((value: unknown) => void) | undefined
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string) => {
        if (channel === 'claudeHome.hiddenSubagents') return new Promise((resolve) => (answerRead = resolve))
        if (channel === 'claudeHome.hideSubagents') return Promise.resolve({ ok: true, value: { sessions: { [A]: ['toolu_x'] } } })
        return Promise.resolve({ ok: true, value: {} })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    const store = await import('../../src/renderer/claude-home/subagents')
    const hook = renderHook(() => store.useHiddenSubagents('p-race'))
    await vi.waitFor(() => expect(answerRead).toBeDefined())
    await act(async () => store.hideSubagents('p-race', A, ['toolu_x']))
    expect(hook.result.current).toEqual({ [A]: ['toolu_x'] })
    // The read asked before the Hide answers now, with the list as it was then.
    await act(async () => answerRead!({ ok: true, value: { sessions: {} } }))
    expect(hook.result.current).toEqual({ [A]: ['toolu_x'] })
  })

  // worfy-polish ticket 448: a refusal is not only in the console.
  it('Hide and «Show hidden Subagents» that main refuses say why in a toast of the Project', async () => {
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string) => Promise.resolve({ ok: false, error: `${channel} failed: The disk is full.` }),
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    const store = await import('../../src/renderer/claude-home/subagents')
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await store.hideSubagents('p-refused', A, ['toolu_x'])
    await store.showHiddenSubagents('p-refused', A)
    expect(toasts.getState().toasts.map(({ kind, projectId, text }) => ({ kind, projectId, text }))).toEqual([
      { kind: 'error', projectId: 'p-refused', text: 'Could not hide the Subagents: The disk is full.' },
      { kind: 'error', projectId: 'p-refused', text: 'Could not show the hidden Subagents: The disk is full.' },
    ])
  })

  // worfy-polish ticket 611.
  it('each refusal goes once the same was done; another Hide leaves it', async () => {
    let refuses = true
    const hidden: string[] = []
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (_channel: string, { ids }: { ids?: string[] }) => {
        if (refuses) return Promise.resolve({ ok: false, error: 'The disk is full.' })
        hidden.push(...(ids ?? []))
        return Promise.resolve({ ok: true, value: { sessions: { [A]: [...hidden] } } })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    const store = await import('../../src/renderer/claude-home/subagents')
    const { resetToasts, toasts } = await import('../../src/renderer/toast/toasts')
    const said = (): string[] => toasts.getState().toasts.map(({ text }) => text.replace(/:.*/, ''))
    resetToasts()
    await store.hideSubagents('p-again', A, ['toolu_x', 'toolu_y'])
    await store.showHiddenSubagents('p-again', A)
    expect(said()).toEqual(['Could not hide the Subagents', 'Could not show the hidden Subagents'])
    refuses = false
    await store.hideSubagents('p-again', A, ['toolu_y'])
    expect(said()).toHaveLength(2)
    // «Hide finished» again: one more has finished meanwhile.
    await store.hideSubagents('p-again', A, ['toolu_x', 'toolu_z'])
    expect(said()).toEqual(['Could not show the hidden Subagents'])
    await store.showHiddenSubagents('p-again', A)
    expect(said()).toEqual([])
  })
})

describe('useSubagentTrees: events of a live Session (worfy-perf ticket 06)', () => {
  /** Live Sessions in the store, each with one running Subagent. */
  async function start(sessionIds: string[]) {
    const { acceptAgentEvent, subscribeSessions, useSessionLogs } = await import('../../src/renderer/session/store')
    const call = (sessionId: string, id: string) =>
      act(() => acceptAgentEvent({ sessionId, event: { type: 'tool_use', id, name: 'Agent', input: { subagent_type: 'scout' }, parentToolUseId: null } }))
    for (const sessionId of sessionIds) call(sessionId, `call-${sessionId.slice(0, 4)}`)
    /** Streams a delta and waits for the frame that brings it. */
    const stream = async (sessionId: string) => {
      const arrived = vi.fn()
      const off = subscribeSessions([sessionId], arrived)
      await act(async () => {
        acceptAgentEvent({ sessionId, event: { type: 'delta', kind: 'text', text: 'more ', parentToolUseId: null } })
        await vi.waitFor(() => expect(arrived).toHaveBeenCalled())
      })
      off()
      expect(useSessionLogs.getState().logs[sessionId]?.events.at(-1)?.type).toBe('delta')
    }
    return { call, stream }
  }

  /** The trees of `ids`, with how often the hook rendered; the files of every one of them are in. */
  async function watch(ids: string[]) {
    const store = await import('../../src/renderer/claude-home/subagents')
    let renders = 0
    const hook = renderHook(() => {
      renders += 1
      return store.useSubagentTrees(ROOT, ids)
    })
    await vi.waitFor(() => expect(Object.keys(store.useSubagentsStore.getState().bySession)).toHaveLength(ids.length))
    await act(async () => Promise.resolve())
    return { hook, renders: () => renders }
  }

  beforeEach(() => {
    filesOf = () => ({ signals: [], files: [], found: false })
  })

  it('text streaming in one Session keeps every tree, and renders nothing', async () => {
    const { stream } = await start([A, B])
    const { hook, renders } = await watch([A, B])
    const before = hook.result.current
    const drawn = renders()
    expect([...before.keys()]).toEqual([A, B])
    await stream(A)
    await stream(A)
    expect(renders()).toBe(drawn)
    expect(hook.result.current).toBe(before)
  })

  it('a Subagent started in one Session rebuilds the tree of that one; the tree of the other is the same object', async () => {
    const { call } = await start([A, B])
    const { hook } = await watch([A, B])
    const before = hook.result.current
    call(A, 'call-more')
    expect(hook.result.current.get(A)).toHaveLength(2)
    expect(hook.result.current.get(B)).toBe(before.get(B))
  })

  it('text streaming in one Session reads no event of another', async () => {
    const { stream } = await start([A, B])
    const { useSessionLogs } = await import('../../src/renderer/session/store')
    const { hook } = await watch([A, B])
    // The events of B, with each read of one of them counted.
    let reads = 0
    const counted = new Proxy([...(useSessionLogs.getState().logs[B]?.events ?? [])], {
      get: (events, key, self) => {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1
        return Reflect.get(events, key, self) as unknown
      },
    })
    act(() => useSessionLogs.setState(({ logs }) => ({ logs: { ...logs, [B]: { ...logs[B]!, events: counted } } })))
    expect(hook.result.current.get(B)).toHaveLength(1)
    expect(reads).toBeGreaterThan(0)
    reads = 0
    await stream(A)
    expect(reads).toBe(0)
  })

  it('a Subagent started at the cap of the log, as an older one is dropped, shows', async () => {
    const { call } = await start([])
    const { KEEP_EVENTS, acceptAgentEvent, useSessionLogs } = await import('../../src/renderer/session/store')
    call(A, 'call-old')
    const full: AgentEvent[] = [...(useSessionLogs.getState().logs[A]?.events ?? [])]
    while (full.length < KEEP_EVENTS) full.push({ type: 'status', status: null, permissionMode: null })
    act(() => useSessionLogs.setState(({ logs }) => ({ logs: { ...logs, [A]: { ...logs[A]!, events: full } } })))
    const { hook } = await watch([A])
    expect(hook.result.current.get(A)?.map((info) => info.toolUseId)).toEqual(['call-old'])
    act(() => acceptAgentEvent({ sessionId: A, event: { type: 'tool_use', id: 'call-new', name: 'Agent', input: { subagent_type: 'scout' }, parentToolUseId: null } }))
    expect(hook.result.current.get(A)?.map((info) => info.toolUseId)).toEqual(['call-new'])
  })

  it('an event of a Session outside the list renders nothing', async () => {
    const { call } = await start([B])
    const { renders } = await watch([A])
    const drawn = renders()
    call(B, 'call-more')
    expect(renders()).toBe(drawn)
  })
})

// A Session whose tree main builds from its Vendor's process (a Codex Session, worfy-multi-vendor ticket 34):
// no file event comes for it, so it is asked again while a Subagent of it runs, less often than files,
// and when the Project's history shows the Session changed.
describe('useSubagentTrees: a tree main builds (a Codex Session)', () => {
  const entry = (status: SubagentInfo['status']): SubagentInfo => ({
    id: 'agent:thr-ada',
    agentId: 'thr-ada',
    toolUseId: null,
    parentAgentId: null,
    name: 'Ada',
    subagentType: 'explorer',
    model: null,
    description: null,
    status,
    background: true,
    startedAt: 1000,
    durationMs: status === 'running' ? null : 5000,
    summary: null,
    verdict: null,
    depth: 1,
    transcript: false,
    children: [],
  })

  it('shows the tree as main built it, and as main sends it while a Subagent of it runs; asks for it only once more, when it ended', async () => {
    filesOf = () => ({ signals: [], files: [], found: true, tree: [entry('running')] })
    const { hook } = await mount([A])
    await vi.waitFor(() => expect(hook.result.current.get(A)).toEqual([entry('running')]))
    expect(readsOf(A)).toBe(1)
    expect(vi.getTimerCount()).toBe(0)

    filesOf = () => ({ signals: [], files: [], found: true, tree: [entry('done')] })
    push(A, { signals: [], files: [], found: true, tree: [entry('done')] })
    expect(hook.result.current.get(A)?.[0]?.status).toBe('done')
    await vi.waitFor(() => expect(readsOf(A)).toBe(2))
    expect(vi.getTimerCount()).toBe(0)
  })

  // worfy-polish ticket 613: Codex names a Subagent by its thread, so its second task has the id of the first.
  it('a tree read before the second task of a Subagent does not let its steps go; one that has the end of that task does', async () => {
    const { acceptAgentEvent, useSessionLogs } = await import('../../src/renderer/session/store')
    const live = (at: number, event: AgentEvent) => act(() => acceptAgentEvent({ sessionId: A, event: { ...event, at } }))
    const task = (phase: 'started' | 'finished'): AgentEvent => ({ type: 'subagent', phase, taskId: 'thr-ada', toolUseId: 'thr-ada', description: null, subagentType: null, status: phase === 'started' ? null : 'completed', summary: null })
    const step = (id: string): AgentEvent => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'pnpm lint' }, parentToolUseId: 'thr-ada' })
    const steps = () => useSessionLogs.getState().logs[A]?.steps?.['thr-ada']?.length ?? 0
    /** The tree with Ada's end `durationMs` after her first start, at 1000. */
    const ended = (durationMs: number) => ({ signals: [], files: [], found: true, tree: [{ ...entry('done'), durationMs }] })
    filesOf = () => ({ signals: [], files: [], found: true, tree: [entry('running')] })
    const { hook } = await mount([A])
    await vi.waitFor(() => expect(hook.result.current.get(A)).toHaveLength(1))
    live(1000, task('started'))
    live(6000, task('finished'))
    live(9000, task('started'))
    live(9500, step('cmd_1'))
    // Read before the second task, and here only now.
    push(A, ended(5000))
    expect(steps()).toBe(1)
    push(A, ended(11_000))
    expect(steps()).toBe(0)
  })

  it('asks again when the history shows the Session changed, and so for a Session main did not find yet', async () => {
    const { CODEX_SESSIONS_POLL_MS } = await import('../../src/shared/ipc/claude-home')
    codexList = true
    history = [{ sessionId: A, modifiedAt: 1 }]
    filesOf = (sessionId) => (sessionId === A ? { signals: [], files: [], found: true, tree: [entry('done')] } : { signals: [], files: [], found: false })
    const { hook } = await mount([A, B])
    await vi.waitFor(() => expect(hook.result.current.get(A)).toHaveLength(1))
    await vi.waitFor(() => expect(readsOf(B)).toBe(1))
    expect(readsOf(A)).toBe(1)

    // The next list: A changed, B appears.
    history = [
      { sessionId: A, modifiedAt: 2 },
      { sessionId: B, modifiedAt: 2 },
    ]
    await act(async () => vi.advanceTimersByTime(CODEX_SESSIONS_POLL_MS))
    await vi.waitFor(() => expect(readsOf(A)).toBe(2))
    await vi.waitFor(() => expect(readsOf(B)).toBe(2))
    // The same list again changes nothing.
    await act(async () => vi.advanceTimersByTime(CODEX_SESSIONS_POLL_MS))
    expect(readsOf(A)).toBe(2)
    expect(readsOf(B)).toBe(2)
  })

  it('does not ask a Session of files again when the history shows it changed: its file events do', async () => {
    const { CODEX_SESSIONS_POLL_MS } = await import('../../src/shared/ipc/claude-home')
    codexList = true
    history = [{ sessionId: A, modifiedAt: 1 }]
    filesOf = () => ({ signals: [], files: [], found: true })
    await mount([A])
    await vi.waitFor(() => expect(readsOf(A)).toBe(1))
    history = [{ sessionId: A, modifiedAt: 2 }]
    await act(async () => vi.advanceTimersByTime(CODEX_SESSIONS_POLL_MS))
    await vi.waitFor(() => expect(asked.filter(({ channel }) => channel === 'claudeHome.sessions').length).toBeGreaterThan(1))
    expect(readsOf(A)).toBe(1)
  })
})

describe('useSubagentTrees: when a Subagent file last changed (worfy-stuck-agents ticket 04)', () => {
  it('keeps the change time main read for a Subagent file in the tree, for the mark `quiet N min`', async () => {
    const { subagentFile } = await import('../../src/shared/transcript/subagents')
    const file = { ...subagentFile('a1', { toolUseId: `toolu_${A.slice(0, 4)}` }, []), changedAt: 4000 }
    filesOf = (sessionId) => ({ signals: running(sessionId), files: [file], found: true })
    const { hook } = await mount([A])
    await vi.waitFor(() => expect(hook.result.current.get(A)?.[0]).toMatchObject({ agentId: 'a1', status: 'running', changedAt: 4000 }))
  })
})
