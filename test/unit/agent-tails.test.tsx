// The ends of the transcripts of a Product Session's agents (src/renderer/session/agent-tails.ts, worfy-perf ticket 05):
// one read of an agent under way, none of a transcript that has not grown (main answers it unchanged), and a read canceled
// when the list closes.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { TailAgent } from '../../src/renderer/session/agent-tails'

interface Read {
  agentId: string
  sessionId: string
  read: string
  known?: { size: number }
  answer: (value: object | string) => Promise<void>
}

let reads: Read[]
let canceled: string[]

beforeEach(() => {
  vi.useFakeTimers()
  reads = []
  canceled = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: Omit<Read, 'answer'>) => {
      if (channel === 'claudeHome.cancelTranscript') {
        canceled.push(input.read)
        return Promise.resolve({ ok: true, value: { canceled: true } })
      }
      return new Promise((resolve) => {
        const answer = (value: object | string) => act(async () => resolve(typeof value === 'string' ? { ok: false, error: value } : { ok: true, value }))
        reads.push({ ...input, answer })
      })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const event = (text: string) => ({ type: 'text', text })
const whole = (size: number, ...texts: string[]) => ({ found: true, events: texts.map(event), cursor: { offset: size, fileId: 'f' }, reset: false, more: false, earlier: 0, end: { size, fileId: 'f' } })
const unchanged = (size: number) => ({ ...whole(size), unchanged: true })
const of = (agentId: string) => reads.filter((each) => each.agentId === agentId)

async function mount(agents: TailAgent[], session = 's1') {
  const { useAgentTails, TAIL_READ_MS } = await import('../../src/renderer/session/agent-tails')
  const results: string[] = []
  const hook = renderHook(
    (props: { agents: TailAgent[]; session: string }) =>
      useAgentTails('/repo', props.session, props.agents, (agentId, result) => results.push(`${agentId} ${result.ok ? result.events.map((each) => (each as unknown as { text: string }).text).join(',') : result.error}`)),
    { initialProps: { agents, session } },
  )
  const tick = (times = 1) => act(async () => await vi.advanceTimersByTimeAsync(TAIL_READ_MS * times))
  return { hook, results, tick }
}

describe('useAgentTails', () => {
  it('keeps one read of an agent under way, however long it takes; another agent is read meanwhile', async () => {
    const { results, tick } = await mount([
      ['a', 'running'],
      ['b', 'running'],
    ])
    expect(reads.map(({ agentId }) => agentId)).toEqual(['a', 'b'])
    await of('b')[0]!.answer(whole(10, 'b1'))
    await tick(5)
    expect([of('a').length, of('b').length]).toEqual([1, 2])
    await of('a')[0]!.answer(whole(10, 'a1'))
    await tick()
    expect([of('a').length, of('b').length]).toEqual([2, 2])
    expect(results).toEqual(['b b1', 'a a1'])
  })

  it('names where the transcript ended, and hands on nothing while it has not grown', async () => {
    const { results, tick } = await mount([['a', 'running']])
    expect(reads[0]).not.toHaveProperty('known')
    await reads[0]!.answer(whole(10, 'one'))
    await tick()
    expect(reads[1]!.known).toEqual({ size: 10, fileId: 'f' })
    await reads[1]!.answer(unchanged(10))
    await tick()
    expect(reads[2]!.known).toEqual({ size: 10, fileId: 'f' })
    await reads[2]!.answer(whole(20, 'one', 'two'))
    await tick()
    expect(reads[3]!.known).toEqual({ size: 20, fileId: 'f' })
    expect(results).toEqual(['a one', 'a one,two'])
  })

  it('cancels what it reads when the list closes, hands on no late answer, and reads no more', async () => {
    const { hook, results, tick } = await mount([
      ['a', 'running'],
      ['b', 'running'],
    ])
    await of('b')[0]!.answer(whole(10, 'b1'))
    hook.unmount()
    expect(canceled).toEqual([of('a')[0]!.read])
    await of('a')[0]!.answer(whole(10, 'late'))
    await tick(5)
    expect(reads).toHaveLength(2)
    expect(results).toEqual(['b b1'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('an agent that ended is read once more and then not again; with none running there is no timer', async () => {
    const { hook, tick } = await mount([['a', 'running']])
    await reads[0]!.answer(whole(10, 'one'))
    hook.rerender({ agents: [['a', 'done']], session: 's1' })
    expect(reads).toHaveLength(2)
    expect(reads[1]!.known).toEqual({ size: 10, fileId: 'f' })
    await reads[1]!.answer(whole(20, 'one', 'end'))
    expect(vi.getTimerCount()).toBe(0)
    await tick(5)
    expect(reads).toHaveLength(2)
    // The same agents in the same states, as a new list: nothing to read.
    hook.rerender({ agents: [['a', 'done']], session: 's1' })
    expect(reads).toHaveLength(2)
  })

  it('another Session is read whole, and the read of the first is canceled', async () => {
    const { hook } = await mount([['a', 'running']])
    await reads[0]!.answer(whole(10, 'one'))
    hook.rerender({ agents: [['a', 'done']], session: 's1' })
    hook.rerender({ agents: [['a', 'running']], session: 's2' })
    expect(canceled).toEqual([reads[1]!.read])
    expect(reads[2]).toMatchObject({ sessionId: 's2' })
    expect(reads[2]).not.toHaveProperty('known')
    // Back: what was shown of the first is gone, so it is read whole too.
    hook.rerender({ agents: [['a', 'running']], session: 's1' })
    expect(reads[3]).toMatchObject({ sessionId: 's1' })
    expect(reads[3]).not.toHaveProperty('known')
  })

  it('an answer with no end (the file is gone for a moment) is followed by a read of the whole transcript', async () => {
    const { results, tick } = await mount([['a', 'running']])
    await reads[0]!.answer(whole(10, 'one'))
    await tick()
    await reads[1]!.answer({ ...whole(0), found: false, end: undefined })
    await tick()
    expect(reads[2]).not.toHaveProperty('known')
    await reads[2]!.answer(whole(10, 'one'))
    expect(results).toEqual(['a one', 'a ', 'a one'])
  })

  it('a failed read is handed on, logged once per opening, and read again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { results, tick } = await mount([['a', 'running']])
    await reads[0]!.answer('no such transcript')
    await tick()
    await reads[1]!.answer('no such transcript')
    await tick()
    await reads[2]!.answer(whole(10, 'one'))
    expect(results).toEqual(['a no such transcript', 'a no such transcript', 'a one'])
    expect(logged).toHaveBeenCalledTimes(1)
    logged.mockRestore()
  })
})
