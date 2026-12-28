// The open requests of a Session a window did not see go out (worfy-product-session ticket 30): the owner's
// Product Session stood at «needs permission» with no card to answer. A window that opened or reloaded after
// the request has no event to draw its card from; useWaitingRequests (src/renderer/session/open-requests.ts)
// then asks main (`agent.requests`) and takes the open requests into the Session's log, so the card is drawn
// and the Node's badge tells a question from a permission request. When main has none either, `unseen` says
// so and the chat shows a line instead of nothing.
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const QUESTION: AgentEvent = {
  type: 'question_request',
  requestId: 'q-1',
  toolUseId: 'toolu_q',
  questions: [{ question: 'Which group first?', header: 'Users', multiSelect: false, options: [{ label: 'Teams', description: '', preview: null }, { label: 'Solo', description: '', preview: null }] }],
}
const PERMISSION: AgentEvent = {
  type: 'permission_request',
  requestId: 'p-1',
  subject: 'Bash',
  toolName: 'Bash',
  toolUseId: 'toolu_p',
  input: { command: 'gh pr view 12' },
  title: null,
  description: null,
  blockedPath: null,
  suggestions: [],
  options: [
    { id: 'allow', label: 'Allow', kind: 'allow' },
    { id: 'deny', label: 'Deny', kind: 'deny' },
  ],
}

/** What main answers `agent.requests` with, and every call the renderer made. */
let open: AgentEvent[]
let asked: string[]
/** Main answers `agent.requests` with an error. */
let refusing: boolean

beforeEach(() => {
  vi.resetModules()
  open = []
  asked = []
  refusing = false
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string) => {
      asked.push(channel)
      return Promise.resolve(channel === 'agent.requests' && !refusing ? { ok: true, value: { requests: open } } : { ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const modules = async () => ({ ...(await import('../../src/renderer/session/open-requests')), ...(await import('../../src/renderer/session/store')) })

describe('useWaitingRequests', () => {
  it('a Session at needs_permission whose request this window never saw: asks main and takes the question into its log', async () => {
    open = [QUESTION]
    const { useWaitingRequests, useSessionLogs } = await modules()
    const { result } = renderHook(() => useWaitingRequests('s', 'needs_permission'))
    await waitFor(() => expect(result.current.questions.map((each) => each.requestId)).toEqual(['q-1']))
    expect(result.current.permissions).toBe(0)
    expect(result.current.unseen).toBe(false)
    expect(asked.filter((each) => each === 'agent.requests')).toHaveLength(1)
    expect(useSessionLogs.getState().logs.s?.events.map((each) => each.type)).toEqual(['question_request'])
  })

  it('asks nothing at once, whether the window holds the open request or the Session is not at needs_permission', async () => {
    const { useWaitingRequests, acceptAgentEvent } = await modules()
    acceptAgentEvent({ sessionId: 's', event: PERMISSION })
    const { result } = renderHook(() => useWaitingRequests('s', 'needs_permission'))
    expect(result.current.permissions).toBe(1)
    renderHook(() => useWaitingRequests('t', 'busy'))
    renderHook(() => useWaitingRequests(null, 'needs_permission'))
    await act(() => Promise.resolve())
    expect(asked).toEqual([])
  })

  it('takes no request twice: one the log holds, opened or resolved, stays as it is', async () => {
    open = [PERMISSION, QUESTION]
    const { loadOpenRequests, acceptAgentEvent, useSessionLogs } = await modules()
    acceptAgentEvent({ sessionId: 's', event: { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: { 'Which group first?': 'Teams' } } })
    await loadOpenRequests('s')
    await loadOpenRequests('s')
    expect(useSessionLogs.getState().logs.s?.events.map((each) => each.type)).toEqual(['question_resolved', 'permission_request'])
  })

  it("main's answer brings a request before its own event comes: one card", async () => {
    open = [PERMISSION, QUESTION]
    const { loadOpenRequests, acceptAgentEvent, useSessionLogs } = await modules()
    await loadOpenRequests('s')
    acceptAgentEvent({ sessionId: 's', event: PERMISSION })
    acceptAgentEvent({ sessionId: 's', event: QUESTION })
    expect(useSessionLogs.getState().logs.s?.events.map((each) => each.type)).toEqual(['permission_request', 'question_request'])
  })

  it('a card answered here: the moment between its resolution and the state leaving needs_permission asks main nothing and shows no line', async () => {
    open = [QUESTION]
    const { useWaitingRequests, acceptAgentEvent, ASK_OPEN_REQUESTS_AFTER_MS } = await modules()
    const { result, rerender } = renderHook(({ state }) => useWaitingRequests('s', state), { initialProps: { state: 'needs_permission' } })
    await waitFor(() => expect(result.current.questions).toHaveLength(1))
    open = []
    act(() => acceptAgentEvent({ sessionId: 's', event: { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: { 'Which group first?': 'Teams' } } }))
    expect(result.current.unseen).toBe(false)
    // main's `state` event comes right after the resolution.
    rerender({ state: 'busy' })
    await act(() => new Promise((resolve) => setTimeout(resolve, ASK_OPEN_REQUESTS_AFTER_MS + 150)))
    expect(asked.filter((each) => each === 'agent.requests')).toHaveLength(1)
    expect(result.current.unseen).toBe(false)
  })

  it('a new stretch at needs_permission is not `unseen` before main has answered again', async () => {
    const { useWaitingRequests } = await modules()
    const { result, rerender } = renderHook(({ state }) => useWaitingRequests('s', state), { initialProps: { state: 'needs_permission' } })
    await waitFor(() => expect(result.current.unseen).toBe(true))
    rerender({ state: 'busy' })
    expect(result.current.unseen).toBe(false)
    rerender({ state: 'needs_permission' })
    expect(result.current.unseen).toBe(false)
    await waitFor(() => expect(result.current.unseen).toBe(true))
    expect(asked.filter((each) => each === 'agent.requests')).toHaveLength(2)
  })

  // worfy-polish ticket 147 (audit finding 184): a background task of a Session can wait for the user's answer
  // while the Session itself stands `idle`. A window opened or reloaded after that request asks main once per
  // mount, whatever the state, so the card is drawn before the request runs out.
  it('a Session that is not at needs_permission, with no request in this window: asks main once per mount, after ASK_OPEN_REQUESTS_AFTER_MS', async () => {
    open = [PERMISSION]
    const { useWaitingRequests, ASK_OPEN_REQUESTS_AFTER_MS } = await modules()
    const { result, rerender } = renderHook(({ state }) => useWaitingRequests('s', state), { initialProps: { state: 'idle' } })
    expect(asked).toEqual([])
    await waitFor(() => expect(result.current.permissions).toBe(1))
    expect(asked.filter((each) => each === 'agent.requests')).toHaveLength(1)
    expect(result.current.unseen).toBe(false)
    // Another render, and a state that still is not needs_permission, ask nothing more.
    open = []
    rerender({ state: 'idle' })
    rerender({ state: 'busy' })
    await act(() => new Promise((resolve) => setTimeout(resolve, ASK_OPEN_REQUESTS_AFTER_MS + 150)))
    expect(asked.filter((each) => each === 'agent.requests')).toHaveLength(1)
  })

  // A closed Session has no live requests, and main refuses to be asked about it («No live Session»): a badge
  // mounted again and again on the canvas must not ask each time.
  it('a closed Session: asks main nothing on mounting', async () => {
    const { useWaitingRequests, ASK_OPEN_REQUESTS_AFTER_MS } = await modules()
    renderHook(() => useWaitingRequests('s', 'closed'))
    await act(() => new Promise((resolve) => setTimeout(resolve, ASK_OPEN_REQUESTS_AFTER_MS + 150)))
    expect(asked).toEqual([])
  })

  // worfy-polish ticket 518: the window loaded between two requests and has the later one only.
  it.each(['idle', 'needs_permission'])('a Session at %s with a later request in this window: asks main once on opening, and the earlier one is there', async (state) => {
    open = [PERMISSION, QUESTION]
    const { useWaitingRequests, acceptAgentEvent, ASK_OPEN_REQUESTS_AFTER_MS } = await modules()
    acceptAgentEvent({ sessionId: 's', event: QUESTION })
    const { result } = renderHook(() => useWaitingRequests('s', state))
    await waitFor(() => expect(result.current).toMatchObject({ permissions: 1, questions: [{ requestId: 'q-1' }], unseen: false, unread: false }))
    // Answered here, the Session goes on: nothing more is asked.
    open = []
    act(() => acceptAgentEvent({ sessionId: 's', event: { type: 'question_resolved', requestId: 'q-1', outcome: 'declined', answers: {} } }))
    await act(() => new Promise((resolve) => setTimeout(resolve, ASK_OPEN_REQUESTS_AFTER_MS + 150)))
    expect(asked).toEqual(['agent.requests'])
  })

  // worfy-polish ticket 518: a refusal is no answer that there is nothing.
  it('main refuses to say: `unread`, not `unseen`, and it is asked again until it answers', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      open = [PERMISSION]
      refusing = true
      const { useWaitingRequests, ASK_AGAIN_AFTER_MS, ASK_OPEN_REQUESTS_AFTER_MS } = await modules()
      const pass = (time: number) => act(() => vi.advanceTimersByTimeAsync(time))
      const { result, unmount } = renderHook(() => useWaitingRequests('s', 'needs_permission'))
      await pass(ASK_OPEN_REQUESTS_AFTER_MS)
      expect(result.current).toMatchObject({ permissions: 0, unseen: false, unread: true })
      await pass(ASK_AGAIN_AFTER_MS[0])
      expect(asked).toHaveLength(2)
      expect(result.current.unread).toBe(true)
      refusing = false
      await pass(ASK_AGAIN_AFTER_MS[1])
      expect(result.current).toMatchObject({ permissions: 1, unseen: false, unread: false })
      await pass(60_000)
      expect(asked).toHaveLength(3)
      unmount()
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it('a view that closes asks no more', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      refusing = true
      const { useWaitingRequests } = await modules()
      const { unmount } = renderHook(() => useWaitingRequests('s', 'needs_permission'))
      await act(() => vi.advanceTimersByTimeAsync(300))
      expect(asked).toHaveLength(1)
      unmount()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(asked).toHaveLength(1)
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it('main has no open request either: `unseen`, so the view says what the Session waits for', async () => {
    const { useWaitingRequests } = await modules()
    const { result } = renderHook(() => useWaitingRequests('s', 'needs_permission'))
    await waitFor(() => expect(result.current.unseen).toBe(true))
    expect(asked).toEqual(['agent.requests'])
  })
})
