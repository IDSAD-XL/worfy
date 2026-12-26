// The calls that wait for a person's permission (src/main/agent/waiting-calls.ts, worfy-polish ticket 504): a call is one
// of them from its request to the end of it, and never again. What has started must not be taken for what has not.
import { describe, expect, it } from 'vitest'
import { WaitingCalls } from '../../src/main/agent/waiting-calls'
import type { AgentEvent } from '../../src/shared/agent/events'

const ask = (requestId: string, toolUseId: string | null, over: Partial<Extract<AgentEvent, { type: 'permission_request' }>> = {}): AgentEvent => ({
  type: 'permission_request',
  requestId,
  subject: 'Bash',
  toolName: 'Bash',
  toolUseId,
  input: {},
  title: null,
  description: null,
  blockedPath: null,
  suggestions: [],
  options: [{ id: 'allow', label: 'Allow', kind: 'allow' }],
  ...over,
})
const end = (requestId: string, decision: string): AgentEvent => ({ type: 'permission_resolved', requestId, decision })

describe('WaitingCalls', () => {
  for (const decision of ['allow', 'deny', 'cancelled']) {
    it(`a call waits while its request is open; "${decision}" ends that for good, also when it asks again`, () => {
      const calls = new WaitingCalls()
      expect(calls.take(ask('r1', 't1'))).toBe(true)
      expect(calls.has('t1')).toBe(true)
      expect(calls.ids()).toEqual(['t1'])
      expect(calls.take(end('r1', decision))).toBe(true)
      expect(calls.has('t1')).toBe(false)
      calls.take(ask('r2', 't1'))
      expect(calls.has('t1')).toBe(false)
      expect(calls.ids()).toEqual([])
    })
  }

  it('two requests of one call: the first answer is enough for it to have started', () => {
    const calls = new WaitingCalls()
    calls.take(ask('r1', 't1'))
    calls.take(ask('r2', 't1'))
    expect(calls.ids()).toEqual(['t1'])
    calls.take(end('r1', 'allow'))
    expect(calls.has('t1')).toBe(false)
    expect(calls.ids()).toEqual([])
  })

  it('a request from the middle of a call is of a call that runs, also beside one that asked to start it', () => {
    const calls = new WaitingCalls()
    calls.take(ask('r1', 't1', { begun: true }))
    expect(calls.has('t1')).toBe(false)
    calls.take(ask('r2', 't2'))
    calls.take(ask('r3', 't2', { begun: true }))
    expect(calls.has('t2')).toBe(false)
    expect(calls.ids()).toEqual([])
  })

  it('a request that names no call, an end of an unknown one and any other event change nothing', () => {
    const calls = new WaitingCalls()
    expect(calls.take(ask('r1', null))).toBe(false)
    expect(calls.take(end('r1', 'allow'))).toBe(false)
    expect(calls.take({ type: 'tool_use', id: 't1', name: 'Bash', input: {}, parentToolUseId: null })).toBe(false)
    expect(calls.ids()).toEqual([])
  })
})
