// The renderer's store of Session events (src/renderer/session/store.ts; worfy-perf ticket 06): a change of one
// Session's log wakes only that Session's readers, and the streamed `delta` events of one animation frame are one
// update of the store, with every other event taken at once and after the deltas that came before it.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'

const A = 'session-a'
const B = 'session-b'

const delta = (text: string, kind: 'text' | 'thinking' = 'text', parentToolUseId: string | null = null): AgentEvent => ({ type: 'delta', kind, text, parentToolUseId, at: 1 })
const prompt = (text: string): AgentEvent => ({ type: 'prompt', text, at: 1 })
const whole = (text: string): AgentEvent => ({ type: 'text', text, messageId: 'm1', parentToolUseId: null, synthetic: false, at: 1 })
const idle: AgentEvent = { type: 'state', state: 'idle', error: null, at: 1 }
const failed: AgentEvent = { type: 'state', state: 'error', error: 'stopped', at: 1 }
// The store reads only the type of these three.
const question = { type: 'question_request', requestId: 'q-1', at: 1 } as AgentEvent
const permission = { type: 'permission_request', requestId: 'p-1', at: 1 } as AgentEvent
const result = { type: 'result', isError: false, at: 1 } as AgentEvent

/** The animation frames asked for and not cancelled; `frame()` runs them, as the window does before it paints. */
let frames: Map<number, FrameRequestCallback>
const frame = (): void => {
  const due = [...frames.values()]
  frames.clear()
  for (const callback of due) callback(0)
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  frames = new Map()
  let asked = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    asked += 1
    frames.set(asked, callback)
    return asked
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void frames.delete(id))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** The store with a log of Session A and of Session B open, a counter of its updates, and the events of a Session in short. */
async function open() {
  const store = await import('../../src/renderer/session/store')
  for (const sessionId of [A, B]) store.acceptAgentEvent({ sessionId, event: prompt('go') })
  let updates = 0
  store.useSessionLogs.subscribe(() => {
    updates += 1
  })
  const logOf = (sessionId: string) => store.useSessionLogs.getState().logs[sessionId]
  return {
    store,
    accept: (sessionId: string, ...events: AgentEvent[]) => {
      for (const event of events) store.acceptAgentEvent({ sessionId, event })
    },
    updates: () => updates,
    logOf,
    shown: (sessionId: string) => (logOf(sessionId)?.events ?? []).map((event) => ('text' in event ? `${event.type}: ${event.text}` : event.type)),
  }
}

describe('readers of the log of one Session', () => {
  it('are not woken by an event of another Session', async () => {
    const { store, accept, shown } = await open()
    const wokenA = vi.fn()
    const wokenB = vi.fn()
    const off = store.subscribeSessions([A], wokenA)
    store.subscribeSessions([B], wokenB)
    accept(A, whole('answer'), idle)
    expect(wokenA).toHaveBeenCalledTimes(2)
    expect(wokenB).not.toHaveBeenCalled()
    accept(A, delta('a'))
    frame()
    expect(wokenA).toHaveBeenCalledTimes(3)
    expect(wokenB).not.toHaveBeenCalled()
    off()
    accept(A, idle)
    accept(B, idle)
    expect(wokenA).toHaveBeenCalledTimes(3)
    expect(wokenB).toHaveBeenCalledTimes(1)
    expect(shown(B)).toEqual(['notice: go', 'state'])
  })

  it('hear on when another reader of the Session leaves', async () => {
    const { store, accept } = await open()
    const stays = vi.fn()
    const leaves = vi.fn()
    store.subscribeSessions([A], stays)
    const off = store.subscribeSessions([A], leaves)
    off()
    accept(A, idle)
    expect(stays).toHaveBeenCalledTimes(1)
    expect(leaves).not.toHaveBeenCalled()
  })

  it('do not render for another Session, and keep its log the same object', async () => {
    const { store, accept, logOf } = await open()
    let renders = 0
    const view = renderHook(() => {
      renders += 1
      return store.useSessionLog(B)
    })
    const before = view.result.current
    const first = renders
    act(() => {
      accept(A, whole('answer'), delta('a'))
      frame()
    })
    expect(renders).toBe(first)
    expect(view.result.current).toBe(before)
    expect(logOf(B)).toBe(before)
    act(() => accept(B, idle))
    expect(view.result.current.events).toHaveLength(2)
  })

  it('follow the Session they are given next', async () => {
    const { store, accept } = await open()
    const view = renderHook(({ id }: { id: string | null }) => store.useSessionLog(id), { initialProps: { id: A as string | null } })
    view.rerender({ id: B })
    act(() => accept(B, idle))
    expect(view.result.current.events.map((event) => event.type)).toEqual(['notice', 'state'])
    view.rerender({ id: null })
    expect(view.result.current.events).toEqual([])
  })
})

describe('the deltas of one animation frame', () => {
  it('are one update of the store, joined into one event', async () => {
    const { accept, updates, shown } = await open()
    for (let index = 0; index < 50; index += 1) accept(A, delta(`${index} `))
    expect(updates()).toBe(0)
    expect(frames.size).toBe(1)
    frame()
    expect(updates()).toBe(1)
    expect(shown(A)).toEqual(['notice: go', `delta: ${Array.from({ length: 50 }, (_, index) => `${index} `).join('')}`])
    // The next frame's deltas join the same block.
    accept(A, delta('end'))
    frame()
    expect(shown(A)).toHaveLength(2)
    expect(shown(A)[1]).toMatch(/49 end$/)
    expect(frames.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keep blocks of another kind or of another Subagent apart, in their order; a Subagent\'s go to its own steps', async () => {
    const { accept, shown, logOf } = await open()
    accept(A, delta('t1', 'thinking'), delta('t2', 'thinking'), delta('a'), delta('b', 'text', 'toolu_1'), delta('c', 'text', 'toolu_1'), delta('d'))
    frame()
    // The Subagent's block came between: «d» opens a block of its own (worfy-agent-activity ticket 05).
    expect(shown(A)).toEqual(['notice: go', 'delta: t1t2', 'delta: a', 'delta: d'])
    expect(logOf(A)?.steps?.toolu_1).toEqual([delta('bc', 'text', 'toolu_1')])
  })

  it('of two Sessions are one update, each in its own log', async () => {
    const { accept, updates, shown } = await open()
    accept(A, delta('a1'))
    accept(B, delta('b1'))
    accept(A, delta('a2'))
    frame()
    expect(updates()).toBe(1)
    expect(shown(A)).toEqual(['notice: go', 'delta: a1a2'])
    expect(shown(B)).toEqual(['notice: go', 'delta: b1'])
  })

  it('arrive when no frame comes: a hidden or covered window gets none', async () => {
    const { store, accept, updates, shown } = await open()
    accept(A, delta('a'), delta('b'))
    vi.advanceTimersByTime(store.HOLD_DELTAS_MS - 1)
    expect(updates()).toBe(0)
    vi.advanceTimersByTime(1)
    expect(updates()).toBe(1)
    expect(shown(A)).toEqual(['notice: go', 'delta: ab'])
    // The frame that never came is given up, and the next deltas ask for their own.
    expect(frames.size).toBe(0)
    accept(A, delta('c'))
    expect(frames.size).toBe(1)
    vi.advanceTimersByTime(store.HOLD_DELTAS_MS)
    expect(shown(A)).toEqual(['notice: go', 'delta: abc'])
  })

  it('wait for the timer of the first of them: a later delta does not start it again', async () => {
    const { store, accept, shown } = await open()
    accept(A, delta('a'))
    vi.advanceTimersByTime(40)
    accept(A, delta('b'))
    vi.advanceTimersByTime(40)
    accept(A, delta('c'))
    vi.advanceTimersByTime(store.HOLD_DELTAS_MS - 80)
    expect(shown(A)).toEqual(['notice: go', 'delta: abc'])
  })

  it('keep the cap of the log as if each had come alone', async () => {
    const { store, accept, logOf } = await open()
    for (let index = 1; index < store.KEEP_EVENTS; index += 1) accept(A, idle)
    expect(logOf(A)?.events).toHaveLength(store.KEEP_EVENTS)
    accept(A, delta('a'), delta('b'), delta('t', 'thinking'))
    frame()
    expect(logOf(A)?.events).toHaveLength(store.KEEP_EVENTS)
    expect(logOf(A)?.first).toBe(2)
    expect(logOf(A)?.events.slice(-2)).toEqual([delta('ab'), delta('t', 'thinking')])
  })

  it('the delta that opens a log is taken at once', async () => {
    const { store, accept, shown } = await open()
    accept('new', delta('a'), delta('b'))
    expect(shown('new')).toEqual(['delta: a'])
    frame()
    expect(shown('new')).toEqual(['delta: ab'])
    expect(store.useSessionLogs.getState().logs.new?.opened).toBeGreaterThan(0)
  })
})

describe('an event that is not a delta', () => {
  it.each([
    ['the end of the turn', result],
    ['an error', failed],
    ['a question', question],
    ['a permission request', permission],
    ['the whole text', whole('ab')],
  ])('%s is taken at once, in one update with the deltas before it', async (_name, event) => {
    const { store, accept, shown } = await open()
    const seen: string[][] = []
    store.subscribeSessions([A], () => seen.push(shown(A)))
    accept(A, delta('a'), delta('b'))
    accept(B, delta('other'))
    accept(A, event)
    expect(seen).toHaveLength(1)
    expect(seen[0]?.slice(0, 2)).toEqual(['notice: go', 'delta: ab'])
    expect(seen[0]?.[2]?.startsWith(event.type)).toBe(true)
    // The deltas of the other Session wait for the frame, and none of A comes twice.
    expect(shown(B)).toEqual(['notice: go'])
    frame()
    expect(shown(B)).toEqual(['notice: go', 'delta: other'])
    expect(seen).toHaveLength(1)
    // A delta after the event starts a block of its own.
    accept(A, delta('c'))
    frame()
    expect(shown(A).at(-1)).toBe('delta: c')
  })

  it('outside the transcript takes the deltas before it along, too', async () => {
    const { accept, shown, logOf } = await open()
    accept(A, delta('a'), { type: 'quiet', quietSince: 5 })
    expect(shown(A)).toEqual(['notice: go', 'delta: a'])
    expect(logOf(A)?.quietSince).toBe(5)
    expect(frames.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a user notice with other text that comes before the echo of the prompt is shown, and the echo is not', async () => {
    const { accept, shown } = await open()
    accept(A, { type: 'notice', kind: 'user', text: 'b', at: 1 }, { type: 'notice', kind: 'user', text: 'go', at: 1 })
    expect(shown(A)).toEqual(['notice: go', 'notice: b'])
  })
})

describe('a Session that goes away with deltas held', () => {
  it('`renamed` takes the deltas of both ids along, in one update', async () => {
    const { store, accept, shown, updates, logOf } = await open()
    accept('pending-1', prompt('hello'))
    accept('sdk-1', prompt('later'))
    const before = updates()
    accept('pending-1', delta('a'))
    accept('sdk-1', delta('b'))
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: { type: 'renamed', from: 'pending-1' } })
    expect(updates()).toBe(before + 1)
    expect(logOf('pending-1')).toBeUndefined()
    expect(shown('sdk-1')).toEqual(['notice: hello', 'delta: a', 'notice: later', 'delta: b'])
    expect(frames.size).toBe(0)
    frame()
    expect(logOf('pending-1')).toBeUndefined()
  })

  it('`renamed` wakes the readers of both ids', async () => {
    const { store, accept } = await open()
    accept('pending-1', prompt('hello'))
    const from = vi.fn()
    const to = vi.fn()
    store.subscribeSessions(['pending-1'], from)
    store.subscribeSessions(['sdk-1'], to)
    store.acceptAgentEvent({ sessionId: 'sdk-1', event: { type: 'renamed', from: 'pending-1' } })
    expect([from.mock.calls.length, to.mock.calls.length]).toEqual([1, 1])
  })

  it('a reset of the store drops them, with no frame or timer left', async () => {
    const { store, accept } = await open()
    accept(A, delta('a'))
    store.useSessionLogs.setState({ logs: {} })
    expect(frames.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    frame()
    expect(store.useSessionLogs.getState().logs).toEqual({})
  })

  it('a Session removed drops its own only', async () => {
    const { store, accept, shown } = await open()
    accept(A, delta('a'))
    accept(B, delta('b'))
    store.useSessionLogs.setState(({ logs }) => ({ logs: Object.fromEntries(Object.entries(logs).filter(([id]) => id !== A)) }))
    frame()
    expect(store.useSessionLogs.getState().logs[A]).toBeUndefined()
    expect(shown(B)).toEqual(['notice: go', 'delta: b'])
  })
})

describe('readers of several Sessions', () => {
  it('the MCP servers of the newest are read from their own Sessions only', async () => {
    const { store, accept } = await open()
    const row = { name: 'example', status: 'connected' } as never
    let renders = 0
    const view = renderHook(() => {
      renders += 1
      return store.useLatestMcp([A, 'absent'])
    })
    const first = renders
    act(() => accept(B, { type: 'mcp', servers: [row], at: 9 }))
    expect(renders).toBe(first)
    act(() => accept(A, { type: 'mcp', servers: [row], at: 5 }))
    expect(view.result.current).toEqual([row])
  })

  it('are woken by each of their Sessions, not by the first alone', async () => {
    const { store, accept } = await open()
    accept('third', prompt('go'))
    const view = renderHook(() => store.useSessionLogsOf([A, B, 'third']))
    act(() => accept(B, idle))
    expect(view.result.current[B]?.events).toHaveLength(2)
    act(() => accept('third', idle))
    expect(view.result.current.third?.events).toHaveLength(2)
  })

  it('useSessionLogsOf keeps its record while none of its Sessions changed', async () => {
    const { store, accept, logOf } = await open()
    const view = renderHook(() => store.useSessionLogsOf([A, 'absent']))
    const before = view.result.current
    expect(Object.keys(before)).toEqual([A])
    act(() => accept(B, idle))
    expect(view.result.current).toBe(before)
    act(() => accept(A, idle))
    expect(view.result.current[A]).toBe(logOf(A))
    expect(view.result.current[A]?.events).toHaveLength(2)
  })
})

// Each Subagent keeps its own short list of its latest steps (worfy-agent-activity ticket 05): they do not share the
// window of KEEP_EVENTS with the main thread.
describe('the steps of Subagents', () => {
  const step = (id: string, parent: string): AgentEvent => ({ type: 'tool_use', id, name: 'Read', input: { file_path: `/repo/${id}` }, parentToolUseId: parent, at: 1 })
  const answer = (id: string, parent: string | null): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: 'ok', isError: false, parentToolUseId: parent, at: 1 })

  it('of many Subagents push no event of the main thread out of the window; each Subagent keeps only its latest', async () => {
    const { store, accept, logOf } = await open()
    for (let index = 1; index < store.KEEP_EVENTS; index += 1) accept(A, idle)
    const main = logOf(A)?.events
    expect(main).toHaveLength(store.KEEP_EVENTS)
    const agents = 30
    const each = 2 * store.KEEP_SUBAGENT_EVENTS
    for (let agent = 0; agent < agents; agent += 1) for (let index = 0; index < each; index += 1) accept(A, step(`s-${String(agent)}-${String(index)}`, `agent-${String(agent)}`))
    // agents × each = 6000 steps, more than the whole window: the main thread's events are all still there.
    expect(agents * each).toBeGreaterThan(store.KEEP_EVENTS)
    expect(logOf(A)?.events).toBe(main)
    expect(logOf(A)?.first).toBe(0)
    const steps = logOf(A)?.steps ?? {}
    expect(Object.keys(steps)).toHaveLength(store.KEEP_SUBAGENT_LISTS)
    const kept = steps['agent-27'] ?? []
    expect(kept).toHaveLength(store.KEEP_SUBAGENT_EVENTS)
    expect(kept[0]).toEqual(step(`s-27-${String(each - store.KEEP_SUBAGENT_EVENTS)}`, 'agent-27'))
    expect(kept.at(-1)).toEqual(step(`s-27-${String(each - 1)}`, 'agent-27'))
  })

  it('go once their Subagent finished, and all of them when the Session closes', async () => {
    const { accept, logOf } = await open()
    accept(A, step('s-1', 'toolu_a'), step('s-2', 'toolu_b'))
    accept(A, { type: 'subagent', phase: 'finished', taskId: 'task-a', toolUseId: 'toolu_a', description: null, subagentType: null, status: 'completed', summary: null, at: 1 })
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual(['toolu_b'])
    accept(A, { type: 'state', state: 'closed', error: null, at: 1 })
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual([])
    // A Session that stopped with an error lets them all go too.
    accept(A, step('s-3', 'toolu_c'))
    accept(A, failed)
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual([])
  })

  it('of at most KEEP_SUBAGENT_LISTS Subagents are kept: the one that stepped longest ago goes first', async () => {
    const { store, accept, logOf } = await open()
    const lists = store.KEEP_SUBAGENT_LISTS
    // A Codex Session sends no end of its Subagents: only the cap bounds their lists.
    for (let index = 0; index < lists - 1; index += 1) accept(A, step(`s-${String(index)}`, `thr-${String(index)}`))
    // The first one steps again while there is still room: now the second stepped longest ago.
    accept(A, step('s-again', 'thr-0'))
    accept(A, step('s-new', 'thr-new'))
    expect(Object.keys(logOf(A)?.steps ?? {})).toHaveLength(lists)
    accept(A, step('s-newer', 'thr-newer'))
    const kept = Object.keys(logOf(A)?.steps ?? {})
    expect(kept).toHaveLength(lists)
    expect(kept).not.toContain('thr-1')
    expect(kept).toContain('thr-0')
    expect(kept.slice(-3)).toEqual(['thr-0', 'thr-new', 'thr-newer'])
  })

  it('of the Subagents named go when asked (their tree says they ended); the log is the same while none was kept', async () => {
    const { store, accept, logOf } = await open()
    accept(A, step('s-1', 'thr-done'), step('s-2', 'thr-running'))
    const before = logOf(A)
    store.dropSubagentSteps(A, ['thr-absent'])
    expect(logOf(A)).toBe(before)
    store.dropSubagentSteps('no-such-session', ['thr-done'])
    expect(logOf('no-such-session')).toBeUndefined()
    store.dropSubagentSteps(A, ['thr-done'])
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual(['thr-running'])
    expect(logOf(A)?.events).toBe(before?.events)
  })

  it('a Subagent\'s own Workflow call and its answer stay in the main list too', async () => {
    const { accept, logOf } = await open()
    const workflow: AgentEvent = { type: 'tool_use', id: 'toolu_wf', name: 'Workflow', input: { script: 'review' }, parentToolUseId: 'toolu_outer', at: 1 }
    accept(A, workflow, answer('toolu_wf', 'toolu_outer'))
    expect(logOf(A)?.events.slice(1)).toEqual([workflow, answer('toolu_wf', 'toolu_outer')])
    expect(logOf(A)?.steps?.toolu_outer).toEqual([workflow, answer('toolu_wf', 'toolu_outer')])
  })

  it('a Subagent\'s own Agent call and its answer stay in the main list too: the Subagent tree reads them there', async () => {
    const { accept, shown, logOf } = await open()
    const nested: AgentEvent = { type: 'tool_use', id: 'toolu_inner', name: 'Agent', input: { description: 'Inner' }, parentToolUseId: 'toolu_outer', at: 1 }
    accept(A, step('s-1', 'toolu_outer'), nested, answer('s-1', 'toolu_outer'), answer('toolu_inner', 'toolu_outer'))
    expect(shown(A)).toEqual(['notice: go', 'tool_use', 'tool_result'])
    expect(logOf(A)?.events.slice(1)).toEqual([nested, answer('toolu_inner', 'toolu_outer')])
    expect(logOf(A)?.steps?.toolu_outer).toEqual([step('s-1', 'toolu_outer'), nested, answer('s-1', 'toolu_outer'), answer('toolu_inner', 'toolu_outer')])
  })

  // worfy-agent-turn ticket 06: while a Sequence view of the Session is open, the steps of the running turn are all kept.
  it('held by a Sequence view, each Subagent keeps every step and a finished one keeps its list; let go, the latest KEEP_SUBAGENT_EVENTS are left and the finished one\'s list goes', async () => {
    const { store, accept, logOf } = await open()
    const release = store.holdSubagentSteps(A)
    const each = 3 * store.KEEP_SUBAGENT_EVENTS
    for (let index = 0; index < each; index += 1) accept(A, step(`a-${String(index)}`, 'toolu_a'))
    accept(A, step('b-1', 'toolu_b'))
    expect(logOf(A)?.steps?.toolu_a).toHaveLength(each)
    accept(A, { type: 'subagent', phase: 'finished', taskId: 'task-b', toolUseId: 'toolu_b', description: null, subagentType: null, status: 'completed', summary: null, at: 1 })
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual(['toolu_a', 'toolu_b'])
    // Another Session's lists are as before: only the held one keeps more.
    for (let index = 0; index < each; index += 1) accept(B, step(`c-${String(index)}`, 'toolu_c'))
    expect(logOf(B)?.steps?.toolu_c).toHaveLength(store.KEEP_SUBAGENT_EVENTS)
    act(() => release())
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual(['toolu_a'])
    expect(logOf(A)?.steps?.toolu_a).toHaveLength(store.KEEP_SUBAGENT_EVENTS)
    expect(logOf(A)?.steps?.toolu_a?.[0]).toEqual(step(`a-${String(each - store.KEEP_SUBAGENT_EVENTS)}`, 'toolu_a'))
    // Released, a finished Subagent's list goes at once again.
    accept(A, { type: 'subagent', phase: 'finished', taskId: 'task-a', toolUseId: 'toolu_a', description: null, subagentType: null, status: 'completed', summary: null, at: 1 })
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual([])
  })

  it('held, they are bounded all the same: past KEEP_TURN_STEPS in all, the oldest steps of the Subagent that stepped longest ago go first', async () => {
    const { store, accept, logOf } = await open()
    store.holdSubagentSteps(A)
    const lists = store.KEEP_SUBAGENT_LISTS + 5
    const each = Math.ceil(store.KEEP_TURN_STEPS / lists) + 10
    for (let agent = 0; agent < lists; agent += 1) for (let index = 0; index < each; index += 1) accept(A, step(`s-${String(agent)}-${String(index)}`, `agent-${String(agent)}`))
    const steps = logOf(A)?.steps ?? {}
    // More Subagents than a released log keeps: held, none of them is dropped while there is room.
    expect(lists * each).toBeGreaterThan(store.KEEP_TURN_STEPS)
    expect(Object.values(steps).reduce((sum, list) => sum + list.length, 0)).toBe(store.KEEP_TURN_STEPS)
    expect(steps[`agent-${String(lists - 1)}`]).toHaveLength(each)
    expect(steps['agent-0']?.length ?? 0).toBeLessThan(each)
  })

  it('two holds keep them until both let go; a closed Session\'s lists wait for the last of them', async () => {
    const { store, accept, logOf } = await open()
    const first = store.holdSubagentSteps(A)
    const second = store.holdSubagentSteps(A)
    accept(A, step('s-1', 'toolu_a'))
    accept(A, { type: 'state', state: 'closed', error: null, at: 1 })
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual(['toolu_a'])
    act(() => first())
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual(['toolu_a'])
    act(() => second())
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual([])
    // Letting go twice changes nothing more; a Session with no log is held and let go with no log made for it.
    act(() => second())
    act(() => store.holdSubagentSteps('no-such-session')())
    expect(logOf('no-such-session')).toBeUndefined()
  })

  it('held, the lists of Subagents their tree says ended stay, are named as ended, and go once the view lets go', async () => {
    const { store, accept, logOf } = await open()
    const release = store.holdSubagentSteps(A)
    accept(A, step('s-1', 'thr-done'), step('s-2', 'thr-running'))
    // A Codex Session sends no end of its Subagents: only their tree tells.
    act(() => store.dropSubagentSteps(A, ['thr-done']))
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual(['thr-done', 'thr-running'])
    expect([...store.stepsEndedWhileHeld(A)]).toEqual(['thr-done'])
    expect([...store.stepsEndedWhileHeld(B)]).toEqual([])
    act(() => release())
    expect(Object.keys(logOf(A)?.steps ?? {})).toEqual(['thr-running'])
    expect([...store.stepsEndedWhileHeld(A)]).toEqual([])
  })

  it('held, a Subagent that starts again is no ended one: its status line may stand, and its steps outlive the hold until its next end (worfy-polish ticket 601)', async () => {
    const { store, accept, logOf } = await open()
    const release = store.holdSubagentSteps(A)
    const task = (phase: 'started' | 'finished', id: string): AgentEvent => ({ type: 'subagent', phase, taskId: id, toolUseId: id, description: null, subagentType: null, status: phase === 'started' ? null : 'completed', summary: null, at: 1 })
    accept(A, step('s-1', 'thr-again'), step('s-2', 'thr-done'), task('finished', 'thr-again'), task('finished', 'thr-done'))
    expect([...store.stepsEndedWhileHeld(A)]).toEqual(['thr-again', 'thr-done'])
    accept(A, task('started', 'thr-again'))
    expect([...store.stepsEndedWhileHeld(A)]).toEqual(['thr-done'])
    accept(A, step('s-3', 'thr-again'))
    act(() => release())
    expect(logOf(A)?.steps).toEqual({ 'thr-again': [step('s-1', 'thr-again'), step('s-3', 'thr-again')] })
    accept(A, task('finished', 'thr-again'))
    expect(logOf(A)?.steps).toEqual({})
  })

  it('a renamed Session keeps the steps of both its logs', async () => {
    const { store, accept, logOf } = await open()
    accept('pending-1', prompt('go'), step('s-1', 'toolu_a'))
    accept(A, step('s-2', 'toolu_b'))
    store.acceptAgentEvent({ sessionId: A, event: { type: 'renamed', from: 'pending-1', at: 1 } as AgentEvent })
    expect(Object.keys(logOf(A)?.steps ?? {}).sort()).toEqual(['toolu_a', 'toolu_b'])
  })
})

describe('the logs of Sessions that ended (worfy-polish ticket 520)', () => {
  const closed: AgentEvent = { type: 'state', state: 'closed', error: null, at: 1 }
  const init = { type: 'init', at: 1 } as AgentEvent
  /** Ends `count` Sessions nobody reads, each after an answer. */
  const endOthers = async (accept: (sessionId: string, ...events: AgentEvent[]) => void, count: number, end: AgentEvent = closed) => {
    for (let n = 0; n < count; n += 1) accept(`other-${n}`, prompt('go'), init, whole('answer'), end)
    await Promise.resolve()
  }

  it.each([
    ['closed', closed],
    ['stopped with an error', failed],
  ])('go once more than KEEP_ENDED_LOGS %s with no reader, those that ended first at first; a running one stays', async (_, end) => {
    const { store, accept, logOf, updates } = await open()
    await endOthers(accept, 300, end)
    const kept = Object.keys(store.useSessionLogs.getState().logs)
    expect(kept).toEqual([A, B, ...Array.from({ length: store.KEEP_ENDED_LOGS }, (_each, n) => `other-${300 - store.KEEP_ENDED_LOGS + n}`)])
    // One that runs is not touched, however long ago it began.
    expect(logOf(A)?.events).toHaveLength(1)
    // With nothing to drop, no update of the store.
    const before = updates()
    store.subscribeSessions([A], () => undefined)()
    await Promise.resolve()
    expect(updates()).toBe(before)
  })

  it('stay while a view reads them, or a Sequence view holds their steps, and go with the last of them', async () => {
    const { store, accept, logOf } = await open()
    const leave = [store.subscribeSessions([A], () => undefined), store.subscribeSessions([A], () => undefined)]
    const letGo = store.holdSubagentSteps(B)
    accept(A, init, closed)
    accept(B, init, closed)
    await endOthers(accept, store.KEEP_ENDED_LOGS)
    expect(logOf('other-0')).toBeDefined()
    leave[0]!()
    await Promise.resolve()
    expect(logOf(A)?.events.at(-1)).toEqual(closed)
    leave[1]!()
    await Promise.resolve()
    expect(logOf(A)).toBeUndefined()
    expect(logOf(B)?.events.at(-1)).toEqual(closed)
    letGo()
    await Promise.resolve()
    expect(logOf(B)).toBeUndefined()
    expect(logOf('other-0')).toBeDefined()
  })

  it('stay when one view gives way to another in one go', async () => {
    const { store, accept, logOf } = await open()
    const off = store.subscribeSessions([A], () => undefined)
    accept(A, init, closed)
    await endOthers(accept, store.KEEP_ENDED_LOGS)
    const before = logOf(A)
    off()
    store.subscribeSessions([A], () => undefined)
    await Promise.resolve()
    expect(logOf(A)).toBe(before)
  })

  it('stay when the Session runs again: by its state, or by a `renamed` to its id', async () => {
    const { store, accept, logOf } = await open()
    accept(A, init, failed, idle)
    accept(B, init, closed)
    accept('pending-1', prompt('go on'), init)
    store.acceptAgentEvent({ sessionId: B, event: { type: 'renamed', from: 'pending-1', at: 1 } as AgentEvent })
    await endOthers(accept, store.KEEP_ENDED_LOGS + 1)
    expect(logOf('other-0')).toBeUndefined()
    expect(logOf(A)).toBeDefined()
    expect(logOf(B)?.events.map((event) => event.type)).toEqual(['notice', 'init', 'state', 'notice', 'init'])
    // Its next end counts as any other.
    accept(B, closed)
    await endOthers(accept, store.KEEP_ENDED_LOGS)
    expect(logOf(B)).toBeUndefined()
  })

  // A new Session has its own id from the start (src/main/agent/session.ts), a resumed one a temporary id until its first turn.
  it.each(['8f14e45f-ceea-467f-a0e6-3b1f0c2d9a11', 'pending-1'])('of a Session whose agent did not start stays, closed too: no transcript has its message (%s)', async (id) => {
    const { store, accept, shown } = await open()
    accept(id, prompt('the first message'), failed, { type: 'result', isError: true, beforeAgent: true, at: 1 } as AgentEvent, closed)
    await endOthers(accept, store.KEEP_ENDED_LOGS + 5)
    expect(shown(id)).toEqual(['notice: the first message', 'state', 'result', 'state'])
    // It takes no place of those that go.
    expect(Object.keys(store.useSessionLogs.getState().logs).filter((each) => each.startsWith('other-'))).toHaveLength(store.KEEP_ENDED_LOGS)
  })

  it('stays while its last message had no turn, it has only the reason of its end, or messages wait in the queue; goes once none is so', async () => {
    const { store, accept, logOf } = await open()
    accept('unanswered', prompt('one'), init, whole('answer'), result, prompt('two'), failed)
    accept('no message', failed)
    accept('queued', prompt('one'), init, whole('answer'), result, { type: 'queue', items: [{ id: 'q1', text: 'two' }], paused: true, at: 1 }, closed)
    await endOthers(accept, store.KEEP_ENDED_LOGS + 5)
    expect([logOf('unanswered'), logOf('no message'), logOf('queued')]).not.toContain(undefined)
    accept('unanswered', init, closed)
    accept('queued', { type: 'queue', items: [], paused: false, at: 1 })
    await endOthers(accept, store.KEEP_ENDED_LOGS)
    expect([logOf('unanswered'), logOf('queued')]).toEqual([undefined, undefined])
  })

  it.each<[string, AgentEvent[]]>([
    ['its interrupted turn', [init, { type: 'notice', kind: 'user', text: '[Request interrupted by user]', at: 1 }]],
    ['a summary of a compaction and a result', [init, { type: 'notice', kind: 'user', text: 'The conversation so far', at: 1 }, result]],
    ['a text, its `init` before the window reloaded', [whole('answer')]],
  ])('goes with %s at its end', async (_, events) => {
    const { store, accept, logOf } = await open()
    accept('one', prompt('go'), ...events, closed)
    await endOthers(accept, store.KEEP_ENDED_LOGS)
    expect(logOf('one')).toBeUndefined()
  })

  it('take the trackers of the status lines along', async () => {
    const { store, accept, logOf } = await open()
    const { subagentLinesOf, trackedLineSessions } = await import('../../src/renderer/claude-home/subagents')
    const { ticketAgentLine, trackedMainSessions } = await import('../../src/renderer/canvas/ticket-agent-line')
    const view = { sessionId: A, sdkSessionId: A, state: 'busy' } as SessionNodeView
    expect(subagentLinesOf(A, logOf(A)).size).toBe(0)
    ticketAgentLine([{ sessionId: A, agentId: null, lineKey: null }], { node: view }, store.useSessionLogs.getState().logs)
    expect([trackedLineSessions(), trackedMainSessions()]).toEqual([1, 1])
    accept(A, init, failed)
    await endOthers(accept, store.KEEP_ENDED_LOGS)
    expect(logOf(A)).toBeUndefined()
    expect([trackedLineSessions(), trackedMainSessions()]).toEqual([0, 0])
  })
})
