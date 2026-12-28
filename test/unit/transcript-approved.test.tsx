// The transcript says which calls Auto-approval All let through (worfy-polish ticket 497, point 7): a mark on the call's own
// row, on the step of a Subagent and on the Subagent's row, on the line of icons the calls make in Compact. No mark for a
// decision of the policy (On, Shadow), which only a run has, nor for a call nobody was asked about. A Product Session's chat
// draws no tool calls: there a write outside its folder is a line of its own. The approvals stand beside the events of the
// Session (store.ts, approved-calls.ts), so they take no place in its history.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KEEP_APPROVED_CALLS, KEEP_APPROVED_SUBAGENTS, KEEP_SUBAGENT_APPROVED_CALLS } from '../../src/renderer/session/approved-calls'
import { ProductSessionContext } from '../../src/renderer/session/product-session'
import { acceptAgentEvent, KEEP_EVENTS, KEEP_SUBAGENT_EVENTS, useSessionLog, useSessionLogs } from '../../src/renderer/session/store'
import { Transcript } from '../../src/renderer/session/Transcript'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const use = (id: string, parentToolUseId: string | null = null, name = 'Bash'): AgentEvent => ({ type: 'tool_use', id, name, input: { command: `run ${id}` }, parentToolUseId })
const done = (id: string, parentToolUseId: string | null = null): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: 'ok', isError: false, parentToolUseId })
const decided = (toolUseId: string, more: Partial<Extract<AgentEvent, { type: 'auto_approval' }>> = {}): AgentEvent => ({ type: 'auto_approval', mode: 'all', outcome: 'allow', rule: 'mode-all', tool: 'Bash', targets: [], command: null, toolUseId, ...more })
const subagent = (phase: 'started' | 'finished', toolUseId: string | null = 'agent'): AgentEvent => ({
  type: 'subagent',
  phase,
  taskId: 'task-1',
  toolUseId,
  description: phase === 'started' ? 'Map the code' : null,
  subagentType: null,
  status: phase === 'finished' ? 'completed' : null,
  summary: null,
  ...(phase === 'started' ? { isBackgrounded: false, taskType: 'local_agent' } : {}),
})

const marks = (scope: HTMLElement) => within(scope).queryAllByTestId('tool-approved').map((mark) => mark.textContent)
const rows = () => screen.getAllByTestId('tool-call').map((row) => marks(row))

let sessionId: string
/** Sends the events as main does, one after another. */
const send = (...events: AgentEvent[]) => act(() => events.forEach((event) => acceptAgentEvent({ sessionId, event })))
const log = () => useSessionLogs.getState().logs[sessionId]!

/** The transcript of the live Session. */
function Live({ compact }: { compact?: boolean }) {
  const { events, first } = useSessionLog(sessionId)
  return <Transcript events={events} firstIndex={first} sessionId={sessionId} compact={compact} />
}

beforeEach(() => {
  sessionId = `approved-${Math.random().toString(36).slice(2)}`
  ;(globalThis as { worfy?: WorfyBridge }).worfy = { invoke: () => Promise.resolve({ ok: true, value: {} }), on: () => 1, off: () => undefined } as unknown as WorfyBridge
})
afterEach(() => {
  cleanup()
  useSessionLogs.setState({ logs: {} })
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('the calls Auto-approval All let through', () => {
  it('carry the mark, whether the yes came after the call or before it; no other call does', () => {
    send(use('one'), decided('one'), done('one'), decided('two'), use('two'), use('three'), done('three'), use('four'), decided('four', { mode: 'on' }), use('five'), decided('five', { outcome: 'deny' }), use('six'), decided('six', { toolUseId: undefined }))
    render(<Live />)
    expect(rows()).toEqual([['auto-approved'], ['auto-approved'], [], [], [], []])
    expect(screen.getAllByTestId('tool-approved')[0]!.title).toBe('Auto-approval All said yes to this call')
  })

  it('are counted on their line of icons in Compact, and named in the tooltip of the icon', () => {
    send(use('one'), decided('one'), done('one'), use('two'), done('two'))
    render(<Live compact />)
    expect(marks(screen.getByTestId('work-strip'))).toEqual(['1 auto-approved'])
    expect(screen.getByTestId('work-step').getAttribute('data-kit-hint')).toBe('Bash: run one · auto-approved\nBash: run two')
  })

  it('of a Subagent are marked on its steps while it works and counted on its row, after its end too', () => {
    send(use('agent', null, 'Agent'), subagent('started'), use('s1', 'agent'), decided('s1', { agent: 'task-1' }), done('s1', 'agent'), use('s2', 'agent'))
    render(<Live />)
    const row = screen.getByTestId('tool-call')
    expect(marks(row)).toEqual(['1 auto-approved'])
    fireEvent.click(within(row).getByRole('button', { expanded: false }))
    expect(within(row).getAllByTestId('transcript-subagent-step').map((step) => marks(step))).toEqual([['auto-approved'], []])
    send(done('agent'), subagent('finished'))
    expect(marks(screen.getByTestId('tool-call'))).toEqual(['1 auto-approved'])
  })

  it('of a Subagent count when they come before its own event, and on its row when the call that started it is not there; asked about twice, a call is one', () => {
    send(decided('s1', { agent: 'task-1' }), decided('s1', { agent: 'task-1' }), decided('s2', { agent: 'task-1' }), subagent('started', null))
    render(<Live />)
    expect(marks(screen.getByTestId('transcript-subagent'))).toEqual(['2 auto-approved'])
  })

  it('take no place in the history: not those of a wave of Subagents, not thousands of the main thread', () => {
    const prompt: AgentEvent = { type: 'notice', kind: 'user', text: 'the first message' }
    send(prompt)
    for (let agent = 0; agent < 26; agent += 1) for (let call = 0; call < 200; call += 1) send(decided(`s-${String(agent)}-${String(call)}`, { agent: `task-${String(agent)}` }))
    expect(log().events).toHaveLength(1)
    expect(log().events[0]).toMatchObject(prompt)
    // Every call of the main thread approved: the log holds as many calls as it would with a person asked about none.
    for (let call = 0; call < KEEP_EVENTS; call += 1) send(use(`m-${String(call)}`), decided(`m-${String(call)}`))
    expect(log().first).toBe(1)
    expect(log().events).toHaveLength(KEEP_EVENTS)
    expect(log().events.every((event) => event.type === 'tool_use')).toBe(true)
  })

  it('are kept as long as the rows they mark, and no longer', () => {
    expect(KEEP_APPROVED_CALLS).toBe(KEEP_EVENTS)
    expect(KEEP_SUBAGENT_APPROVED_CALLS).toBe(KEEP_SUBAGENT_EVENTS)
    for (let call = 0; call <= KEEP_APPROVED_CALLS; call += 1) send(decided(`m-${String(call)}`))
    expect(log().approved!.calls.size).toBe(KEEP_APPROVED_CALLS)
    expect(log().approved!.calls.has('m-0')).toBe(false)
    for (let call = 0; call <= KEEP_SUBAGENT_APPROVED_CALLS; call += 1) send(decided(`s-${String(call)}`, { agent: 'long' }))
    expect(log().approved!.subagents.long).toMatchObject({ count: KEEP_SUBAGENT_APPROVED_CALLS + 1, calls: { length: KEEP_SUBAGENT_APPROVED_CALLS, 0: 's-1' } })
    for (let agent = 0; agent < KEEP_APPROVED_SUBAGENTS; agent += 1) send(decided('one', { agent: `task-${String(agent)}` }))
    expect(Object.keys(log().approved!.subagents)).toHaveLength(KEEP_APPROVED_SUBAGENTS)
    expect(log().approved!.subagents.long).toBeUndefined()
  })

  it('go with the Session to its new id, those of both ids together', () => {
    const to = sessionId
    const from = `pending-${to}`
    act(() => {
      acceptAgentEvent({ sessionId: from, event: use('one') })
      acceptAgentEvent({ sessionId: from, event: decided('one') })
      acceptAgentEvent({ sessionId: from, event: decided('s1', { agent: 'task-1' }) })
    })
    send(use('two'), decided('two'), subagent('started', null), { type: 'renamed', from })
    render(<Live />)
    expect(rows()).toEqual([['auto-approved'], ['auto-approved']])
    expect(marks(screen.getByTestId('transcript-subagent'))).toEqual(['1 auto-approved'])
  })
})

describe('a write of a Product Session outside its folder, allowed at All', () => {
  const written: AgentEvent = decided('w1', { tool: 'Write', targets: ['/home/user/site/index.html'], productWrite: { path: '/home/user/site/index.html', folder: '/home/user/site' } })

  it('is one line of the chat: the tool, the path and the mark; an approved call that is no such write is none', () => {
    send(use('w1', null, 'Write'), written, use('b1'), decided('b1'))
    function Product() {
      const { events, first } = useSessionLog(sessionId)
      return (
        <ProductSessionContext value={true}>
          <Transcript events={events} firstIndex={first} sessionId={sessionId} projectId="p1" />
        </ProductSessionContext>
      )
    }
    render(<Product />)
    const line = screen.getByTestId('transcript-approved-write')
    expect(line.textContent).toContain('Write/home/user/site/index.htmlauto-approved')
    expect(screen.queryByTestId('tool-call')).toBeNull()
    expect(screen.getAllByTestId('tool-approved')).toHaveLength(1)
  })

  it('by a Subagent too, whose calls the chat never had', () => {
    send(use('w1', 'critic', 'Write'), { ...written, agent: 'task-1' } as AgentEvent)
    render(
      <ProductSessionContext value={true}>
        <Transcript events={log().events} sessionId={sessionId} projectId="p1" />
      </ProductSessionContext>,
    )
    expect(screen.getByTestId('transcript-approved-write')).toBeTruthy()
  })
})
