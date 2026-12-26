// The transcript says which calls Auto-approval All let through (worfy-polish ticket 497, point 7): a mark on the call's own
// row, on the step of a Subagent and on the Subagent's row, on the line the calls fold into with tools hidden. No mark for a
// decision of the policy (On, Shadow), which only a run has, nor for a call nobody was asked about.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { acceptAgentEvent, useSessionLog } from '../../src/renderer/session/store'
import { Transcript } from '../../src/renderer/session/Transcript'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const use = (id: string, parentToolUseId: string | null = null, name = 'Bash'): AgentEvent => ({ type: 'tool_use', id, name, input: { command: `run ${id}` }, parentToolUseId })
const done = (id: string, parentToolUseId: string | null = null): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: 'ok', isError: false, parentToolUseId })
const decided = (toolUseId: string, more: Partial<Extract<AgentEvent, { type: 'auto_approval' }>> = {}): AgentEvent => ({ type: 'auto_approval', mode: 'all', outcome: 'allow', rule: 'mode-all', tool: 'Bash', targets: [], command: null, toolUseId, ...more })
const subagent = (phase: 'started' | 'finished'): AgentEvent => ({
  type: 'subagent',
  phase,
  taskId: 'task-1',
  toolUseId: 'agent',
  description: phase === 'started' ? 'Map the code' : null,
  subagentType: null,
  status: phase === 'finished' ? 'completed' : null,
  summary: null,
  ...(phase === 'started' ? { isBackgrounded: false, taskType: 'local_agent' } : {}),
})

const marks = (scope: HTMLElement) => within(scope).queryAllByTestId('tool-approved').map((mark) => mark.textContent)
const rows = () => screen.getAllByTestId('tool-call').map((row) => marks(row))

beforeEach(() => {
  ;(globalThis as { worfy?: WorfyBridge }).worfy = { invoke: () => Promise.resolve({ ok: true, value: {} }), on: () => 1, off: () => undefined } as unknown as WorfyBridge
})
afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('the calls Auto-approval All let through', () => {
  it('carry the mark, whether the yes came after the call or before it; no other call does', () => {
    render(<Transcript events={[use('one'), decided('one'), done('one'), decided('two'), use('two'), use('three'), done('three'), use('four'), decided('four', { mode: 'on' })]} />)
    expect(rows()).toEqual([['auto-approved'], ['auto-approved'], [], []])
    expect(screen.getAllByTestId('tool-approved')[0]!.title).toBe('Auto-approval All said yes to this call')
  })

  it('are counted on the line they fold into with tools hidden', () => {
    render(<Transcript events={[use('one'), decided('one'), done('one'), use('two'), done('two')]} hideTools />)
    expect(marks(screen.getByTestId('tools-folded'))).toEqual(['1 auto-approved'])
  })

  it("of a Subagent are marked on its steps while it works and counted on its row, after its end too", () => {
    const sessionId = `approved-${Math.random().toString(36).slice(2)}`
    const send = (...events: AgentEvent[]) => act(() => events.forEach((event) => acceptAgentEvent({ sessionId, event })))
    function Live() {
      const log = useSessionLog(sessionId)
      return <Transcript events={log.events} firstIndex={log.first} sessionId={sessionId} />
    }
    send(use('agent', null, 'Agent'), subagent('started'), use('s1', 'agent'), decided('s1', { agent: 'task-1' }), done('s1', 'agent'), use('s2', 'agent'))
    render(<Live />)
    const row = screen.getByTestId('tool-call')
    expect(marks(row)).toEqual(['1 auto-approved'])
    fireEvent.click(within(row).getByRole('button', { expanded: false }))
    expect(within(row).getAllByTestId('transcript-subagent-step').map((step) => marks(step))).toEqual([['auto-approved'], []])
    send(done('agent'), subagent('finished'))
    expect(marks(screen.getByTestId('tool-call'))).toEqual(['1 auto-approved'])
  })
})
