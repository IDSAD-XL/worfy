// The line over a Session's input field once its prompt cache is gone (src/renderer/session/CacheLine.tsx, Epic
// worfy-limits-ledger ticket 11): after a pause longer than the cache lives (5 minutes, or an hour when the last write
// went to the 1-hour cache) the next message re-reads the whole context; the line says how many tokens and, with k of
// the ledger (`ledger.cache`), what share of the week. Not before the cache runs out, not while a turn runs. After a
// resume the SessionStart hook can tell it, after a model switch the PostModelSwitch hook (the `cache` event). The
// Orchestrator's line offers «New Orchestrator Session» with what a new Session starts with. The line blocks nothing:
// the message still goes as typed.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LedgerCacheView } from '../../src/shared/ipc/ledger'
import type { OutgoingMessage } from '../../src/renderer/session/MessageInput'

const PROJECT = 'demo-0000000d'
const SESSION = 's'
const NOW = new Date(2026, 10, 7, 12, 0, 0).getTime()
const MINUTE = 60_000
const CONTEXT = 210_000
/** k such that re-reading CONTEXT on Opus (5-minute write, 5 $ per million) is 1.6 % of the week. */
const K = 0.016 / (CONTEXT * 5e-6)
const ESTIMATE: LedgerCacheView['calibration'] = { estimate: true, utilization: 0.4, since: 0, until: 1, weight: 0.4 / K, k: K, low: K * 0.99, high: K * 1.01, unreadable: 0 }
const NO_ESTIMATE: LedgerCacheView['calibration'] = { estimate: false, reason: 'below-minimum', why: 'too early', utilization: 0.01, since: 0, until: 1, weight: 1, unreadable: 0 }
/** The ledger of a Session Node whose last response wrote the 5-minute cache, `ago` ms before NOW; no estimate of the week. */
const fiveMinutes = (ago: number): LedgerCacheView => ({ projectId: PROJECT, calibration: NO_ESTIMATE, last: { at: NOW - ago, model: 'claude-opus-5-5', lifetime: '5m', context: CONTEXT }, newStart: null })

let calls: { channel: string; input: unknown }[]
let facts: LedgerCacheView | null
/** Why main refuses a new Orchestrator Session; null — it starts one. */
let refusal: string | null

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(NOW)
  calls = []
  facts = null
  refusal = null
  const answers: Record<string, unknown> = {
    'agent.commands': { commands: [] },
    'agent.controls': { settings: { model: 'opus', effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false } },
    'agent.models': { models: [] },
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      calls.push({ channel, input })
      if (channel === 'ledger.cache') return Promise.resolve(facts === null ? { ok: false, error: 'no ledger' } : { ok: true, value: facts })
      if (channel === 'orchestrator.newConversation' && refusal !== null) return Promise.resolve({ ok: false, error: refusal })
      if (channel === 'orchestrator.newConversation') return Promise.resolve({ ok: true, value: { projectId: PROJECT } })
      return Promise.resolve(channel in answers ? { ok: true, value: answers[channel] } : { ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })

const result = (at: number): AgentEvent => ({
  type: 'result',
  subtype: 'success',
  isError: false,
  error: null,
  text: 'done',
  costUsd: 0,
  durationMs: 1,
  numTurns: 1,
  usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
  terminalReason: null,
  interrupted: false,
  at,
})
const context = (totalTokens: number): AgentEvent => ({ type: 'context', usage: { percentage: 20, totalTokens, windowTokens: 1_000_000, autoCompactThreshold: null, autoCompactEnabled: true } })

/**
 * The field of Session SESSION after `events`; an Orchestrator's of PROJECT when `orchestrator`, a Session Node's of
 * PROJECT on the agent of `node` when given, else of a Session the window knows no Project of. `tasks` — the live
 * background tasks of the Orchestrator.
 */
async function mount(events: AgentEvent[], { orchestrator = false, busy = false, node, tasks = 0 }: { orchestrator?: boolean; busy?: boolean; node?: 'claude' | 'codex'; tasks?: number } = {}) {
  const { acceptAgentEvent } = await import('../../src/renderer/session/store')
  for (const event of events) acceptAgentEvent({ sessionId: SESSION, event })
  if (orchestrator) {
    const { acceptOrchestratorView } = await import('../../src/renderer/canvas/nodes/orchestrator-view')
    acceptOrchestratorView({ projectId: PROJECT, nodeId: 'orch-node', sessionId: SESSION, state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, backgroundTasks: tasks, version: 1 })
  }
  if (node !== undefined) {
    const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
    acceptSessionNodeView({ projectId: PROJECT, nodeId: 'node', vendor: node, sessionId: SESSION, sdkSessionId: null, state: 'idle', error: null, cwd: '/p', model: null, version: 1 })
  }
  const { MessageInput } = await import('../../src/renderer/session/MessageInput')
  const send = vi.fn<(message: OutgoingMessage) => Promise<string | null>>(() => Promise.resolve(null))
  render(<MessageInput sessionId={SESSION} busy={busy} history={[]} recipient="Session" onSend={send} onInterrupt={() => undefined} />)
  await settle()
  return { send }
}

const line = () => screen.queryByTestId('cache-line-text')?.textContent ?? null

describe('the line over the input field once the cache is gone (worfy-limits-ledger ticket 11)', () => {
  it('not before the cache runs out; after it, the tokens the next message re-reads', async () => {
    facts = fiveMinutes(4 * MINUTE)
    await mount([context(CONTEXT), result(NOW - 4 * MINUTE)], { node: 'claude' })
    expect(line()).toBeNull()
    await act(async () => {
      vi.setSystemTime(NOW + MINUTE + 1)
      await vi.advanceTimersByTimeAsync(MINUTE + 1)
    })
    expect(line()).toBe('Not cached any more: the next message re-reads ≈210K tokens')
    expect(screen.getByTestId('cache-line').getAttribute('data-cause')).toBe('idle')
    // A Session that is no Orchestrator offers no new Orchestrator Session.
    expect(screen.queryByTestId('cache-line-new-session')).toBeNull()
  })

  it("the Orchestrator's: the share of the week by k, and «New Orchestrator Session» with what a new one starts with", async () => {
    facts = { ...fiveMinutes(20 * MINUTE), calibration: ESTIMATE, newStart: { tokens: 30_000, cost: 0.15, orchestrator: true } }
    await mount([context(CONTEXT), result(NOW - 20 * MINUTE)], { orchestrator: true })
    expect(calls).toContainEqual({ channel: 'ledger.cache', input: { projectId: PROJECT, session: SESSION } })
    expect(line()).toBe('Not cached any more: the next message re-reads ≈210K tokens (≈1.6% of the week)')
    const button = screen.getByTestId('cache-line-new-session')
    expect(button.textContent).toBe('New Orchestrator Session · starts with ≈30K')
    await act(async () => {
      fireEvent.click(button)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(calls).toContainEqual({ channel: 'orchestrator.newConversation', input: { projectId: PROJECT } })
  })

  // worfy-polish ticket 568: the second one would close the Session the first one made.
  it('a second press while main answers asks for no second Session', async () => {
    facts = fiveMinutes(20 * MINUTE)
    await mount([context(CONTEXT), result(NOW - 20 * MINUTE)], { orchestrator: true })
    act(() => void fireEvent.click(screen.getByTestId('cache-line-new-session')))
    act(() => void fireEvent.click(screen.getByTestId('cache-line-new-session')))
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
    expect(calls.filter((each) => each.channel === 'orchestrator.newConversation')).toHaveLength(1)
  })

  it('once main refused, the button may be pressed again', async () => {
    facts = fiveMinutes(20 * MINUTE)
    refusal = 'not now'
    await mount([context(CONTEXT), result(NOW - 20 * MINUTE)], { orchestrator: true })
    for (let press = 0; press < 2; press += 1) {
      act(() => void fireEvent.click(screen.getByTestId('cache-line-new-session')))
      await settle()
    }
    expect(calls.filter((each) => each.channel === 'orchestrator.newConversation')).toHaveLength(2)
  })

  // worfy-polish ticket 539: the offer ended the agents of a Wave in work at one click.
  it('offers no new Orchestrator Session while background tasks live, and says so; once they have ended it does again', async () => {
    facts = fiveMinutes(20 * MINUTE)
    await mount([context(CONTEXT), result(NOW - 20 * MINUTE)], { orchestrator: true, tasks: 2 })
    expect(line()).toBe('Not cached any more: the next message re-reads ≈210K tokens')
    expect(screen.queryByTestId('cache-line-new-session')).toBeNull()
    const held = screen.getByTestId('cache-line-held')
    expect(held.textContent).toBe('2 background tasks run: no new Session now')
    expect(held.title).toBe('2 background tasks of this Session are still running, and a new Orchestrator Session would end them.')
    const { acceptOrchestratorView } = await import('../../src/renderer/canvas/nodes/orchestrator-view')
    act(() => acceptOrchestratorView({ projectId: PROJECT, nodeId: 'orch-node', sessionId: SESSION, state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, backgroundTasks: 0, version: 2 }))
    expect(screen.queryByTestId('cache-line-held')).toBeNull()
    expect(screen.getByTestId('cache-line-new-session')).toBeDefined()
  })

  it('main refuses a new Orchestrator Session: the reason stands in the line, not in a tooltip alone', async () => {
    facts = fiveMinutes(20 * MINUTE)
    refusal = 'The Session is in a turn: Interrupt it before closing'
    await mount([context(CONTEXT), result(NOW - 20 * MINUTE)], { orchestrator: true })
    await act(async () => {
      fireEvent.click(screen.getByTestId('cache-line-new-session'))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByRole('alert').textContent).toBe(`Not started: ${refusal}`)
  })

  it('blocks nothing: the message goes as typed, with no question first', async () => {
    facts = fiveMinutes(20 * MINUTE)
    const { send } = await mount([context(CONTEXT), result(NOW - 20 * MINUTE)], { node: 'claude' })
    expect(line()).not.toBeNull()
    const field = screen.getByRole('textbox', { name: 'Message Session' })
    await act(async () => {
      fireEvent.change(field, { target: { value: 'go on' } })
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('input-send'))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(send).toHaveBeenCalledWith({ text: 'go on', attachments: [] })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('no line while a turn runs, nor without a context', async () => {
    facts = fiveMinutes(20 * MINUTE)
    await mount([context(CONTEXT), result(NOW - 20 * MINUTE)], { busy: true, node: 'claude' })
    expect(line()).toBeNull()
    cleanup()
    vi.resetModules()
    facts = { ...fiveMinutes(20 * MINUTE), last: null }
    await mount([result(NOW - 20 * MINUTE)], { node: 'claude' })
    expect(line()).toBeNull()
  })

  it('no line while the lifetime of the cache is not known: no ledger answer, no hook that named it', async () => {
    await mount([context(CONTEXT), result(NOW - 20 * MINUTE)])
    expect(line()).toBeNull()
  })

  it('a Session of another Vendor (Codex): no line, whatever the pause — the weights, lifetimes and k are Claude\'s', async () => {
    facts = { ...fiveMinutes(20 * MINUTE), calibration: ESTIMATE }
    await mount([context(CONTEXT), result(NOW - 20 * MINUTE)], { node: 'codex' })
    expect(line()).toBeNull()
    expect(screen.queryByTestId('cache-line')).toBeNull()
    // Nor is the ledger asked, not even after a response.
    const { acceptAgentEvent } = await import('../../src/renderer/session/store')
    await act(async () => {
      acceptAgentEvent({ sessionId: SESSION, event: result(NOW) })
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(calls.some((call) => call.channel === 'ledger.cache')).toBe(false)
  })

  it('the 1-hour lifetime PostModelSwitch named outlives the response after it: 6 minutes later the cache still lives', async () => {
    const switched: AgentEvent = { type: 'cache', source: 'model-switch', contextTokens: CONTEXT, warm: true, sinceLastResponseMs: null, lifetime: '1h', model: 'claude-sonnet-5-5', at: NOW - 7 * MINUTE }
    await mount([context(CONTEXT), switched, result(NOW - 6 * MINUTE)])
    expect(line()).toBeNull()
    await act(async () => {
      vi.setSystemTime(NOW + 55 * MINUTE)
      await vi.advanceTimersByTimeAsync(55 * MINUTE)
    })
    expect(line()).toBe('Not cached any more: the next message re-reads ≈210K tokens')
  })

  it('a new Session: the ledger is asked again after its first response, and its lifetime then counts', async () => {
    facts = { ...fiveMinutes(0), last: null }
    await mount([context(CONTEXT)], { node: 'claude' })
    expect(calls.filter((call) => call.channel === 'ledger.cache')).toHaveLength(1)
    facts = fiveMinutes(0)
    const { acceptAgentEvent } = await import('../../src/renderer/session/store')
    await act(async () => {
      acceptAgentEvent({ sessionId: SESSION, event: result(NOW) })
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(calls.filter((call) => call.channel === 'ledger.cache')).toHaveLength(2)
    expect(line()).toBeNull()
    await act(async () => {
      vi.setSystemTime(NOW + 6 * MINUTE)
      await vi.advanceTimersByTimeAsync(6 * MINUTE)
    })
    expect(line()).toBe('Not cached any more: the next message re-reads ≈210K tokens')
  })

  it('the last write went to the 1-hour cache (by the ledger): 30 minutes later the cache still lives', async () => {
    facts = { projectId: PROJECT, calibration: ESTIMATE, last: { at: NOW - 30 * MINUTE, model: 'claude-opus-5-5', lifetime: '1h', context: CONTEXT }, newStart: null }
    await mount([], { orchestrator: true })
    expect(line()).toBeNull()
    cleanup()
    facts = { ...facts, last: { at: NOW - 61 * MINUTE, model: 'claude-opus-5-5', lifetime: '1h', context: CONTEXT } }
    vi.resetModules()
    await mount([], { orchestrator: true })
    // The next message writes the 1-hour cache again: 8 $ per million on Opus, not the 5 of a 5-minute write.
    expect(line()).toBe('Not cached any more: the next message re-reads ≈210K tokens (≈2.6% of the week)')
  })

  it('a resumed Session whose SessionStart hook says the cache is likely gone: the line, with the context the hook gave', async () => {
    await mount([{ type: 'cache', source: 'resume', contextTokens: 150_000, warm: false, sinceLastResponseMs: 3 * MINUTE, lifetime: null, model: 'claude-opus-5-5', at: NOW }])
    expect(line()).toBe('Not cached any more: the next message re-reads ≈150K tokens')
  })

  it('a model switch (PostModelSwitch): the next message re-reads on the new model, until it has answered', async () => {
    await mount([context(CONTEXT), result(NOW - MINUTE), { type: 'cache', source: 'model-switch', contextTokens: 180_000, warm: true, sinceLastResponseMs: null, lifetime: '1h', model: 'claude-sonnet-5-5', at: NOW }])
    // The hook's context is newer than the last `context` event.
    expect(line()).toBe('New model, nothing cached yet: the next message re-reads ≈180K tokens')
    expect(screen.getByTestId('cache-line').getAttribute('data-cause')).toBe('model-switch')
    const { acceptAgentEvent } = await import('../../src/renderer/session/store')
    await act(async () => {
      acceptAgentEvent({ sessionId: SESSION, event: result(NOW + 1) })
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(line()).toBeNull()
  })

  // Session.interrupt while the agent is still being started ends the turn with a `result` of worfy's own (worfy-polish
  // tickets 443 and 477): no request was made, so what the line knows of the cache stays. The events are a real Session's.
  describe('a turn interrupted before its agent started', () => {
    async function interrupted(): Promise<AgentEvent[]> {
      const path: string = '../contract/interrupted-start'
      const events = await ((await import(/* @vite-ignore */ path)) as { interruptedStart: () => Promise<AgentEvent[]> }).interruptedStart()
      expect(events.filter((event) => event.type === 'result')).toEqual([expect.objectContaining({ interrupted: true })])
      return events
    }

    it('the line of a pause longer than the cache lives stays', async () => {
      facts = fiveMinutes(20 * MINUTE)
      await mount([context(CONTEXT), result(NOW - 20 * MINUTE), ...(await interrupted())], { node: 'claude' })
      expect(line()).toBe('Not cached any more: the next message re-reads ≈210K tokens')
    })

    it('so does what the hook of a resume said', async () => {
      await mount([{ type: 'cache', source: 'resume', contextTokens: 150_000, warm: false, sinceLastResponseMs: 3 * MINUTE, lifetime: null, model: 'claude-opus-5-5', at: NOW }, ...(await interrupted())])
      expect(line()).toBe('Not cached any more: the next message re-reads ≈150K tokens')
    })

    it('a turn interrupted while the agent answered is a response', async () => {
      facts = fiveMinutes(20 * MINUTE)
      await mount([context(CONTEXT), result(NOW - 20 * MINUTE), { ...result(NOW), interrupted: true, numTurns: 0 } as AgentEvent], { node: 'claude' })
      expect(line()).toBeNull()
    })
  })
})
