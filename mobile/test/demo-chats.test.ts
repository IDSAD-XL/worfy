// The made-up chats of the UI tests (src/demo/chats.ts) answer as worfy does: the app reads leniently, so an answer that worfy would
// never send has to be found here. And what they are there to show stands in them.
import { describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import type { InvokeChannel } from '../../src/shared/ipc/channels'
import { agentControls, agentEvent, agentFollow, agentSend } from '../../src/shared/ipc/agent'
import { claudeHomeTranscript } from '../../src/shared/ipc/claude-home'
import type { HomeProject } from '../../src/shared/ipc/home'
import { sessionsResume } from '../../src/shared/ipc/sessions'
import { briefly } from '../../src/shared/polls/text'
import { ms } from '../../test/time-scale'
import { type ChatLine, chatLines } from '../src/data/chat-lines'
import { READ } from '../src/data/chats'
import { isAsked } from '../src/data/polls'
import { madeChats, ROUNDS } from '../src/demo/chats'

function computer(kind = 'usual') {
  const told: z.output<(typeof agentEvent)['payload']>[] = []
  const changes: ((project: HomeProject) => HomeProject)[] = []
  const [drop, lose] = [vi.fn(), vi.fn()]
  const answers = madeChats(kind, { push: (_channel, payload) => told.push(agentEvent.payload.parse(payload)), drop, lose, list: (_id, change) => changes.push(change) })
  const call = <I extends z.ZodType, O extends z.ZodType>(channel: InvokeChannel<string, I, O>, input: z.input<I>): z.output<O> => channel.output.parse(answers[channel.name]!(channel.input.parse(input) as Record<string, unknown>))
  return { told, changes, drop, lose, call }
}
const at = (sessionId: string) => ({ projectRoot: '/Users/user/work/returns-shop', sessionId, brief: true })
const linesOf = ({ call }: ReturnType<typeof computer>, session: string): readonly ChatLine[] => chatLines()({ events: call(claudeHomeTranscript, { ...at(session), back: { bytes: READ.end } }).events, first: 0, turn: true, asking: new Set(), queue: { items: [], paused: false }, sent: null }).lines

describe('the made-up chats', () => {
  it.each(['live-list', 'live-mail', 'live-label', 'live-returns-orchestrator', 'live-wick'])('%s is followed and read as a real one', (session) => {
    const { call } = computer()
    call(agentFollow, { sessions: [session] })
    call(agentControls, { sessionId: session })
    const { events, cursor, earlier } = call(claudeHomeTranscript, { ...at(session.replace('live-', '00000000-')), back: { bytes: READ.end } })
    expect(events.length).toBeGreaterThan(3)
    expect(earlier).toBe(0)
    expect(call(claudeHomeTranscript, { ...at(session.replace('live-', '00000000-')), cursor }).events).toEqual([])
  })

  it('show every kind of line', () => {
    const made = computer()
    const kinds = ['live-list', 'live-mail', 'live-returns-orchestrator'].flatMap((session) => linesOf(made, session)).map(({ kind }) => kind)
    expect([...new Set(kinds)].sort()).toEqual(['agent', 'answered', 'me', 'poll', 'steps', 'text'])
  })

  it.each(Object.entries(ROUNDS))('the round of %s waits, and the list names it in the words of worfy', (node, text) => {
    const made = computer('polls')
    const lines = node === 'far' ? chatLines()({ events: [{ type: 'text', text, messageId: 'm', parentToolUseId: null, synthetic: false }], first: 0, turn: false, asking: new Set(), queue: { items: [], paused: false }, sent: null }).lines : linesOf(made, `live-${node}`)
    const poll = lines.find((line) => line.kind === 'poll')
    expect(poll).toMatchObject({ stands: { is: 'open' } })
    expect(poll?.kind === 'poll' && isAsked(briefly(text), poll.round)).toBe(true)
  })

  it('a round further up than the first read is there on the next one', () => {
    const { call } = computer('polls')
    const end = call(claudeHomeTranscript, { ...at('live-far'), back: { bytes: READ.end } })
    expect(JSON.stringify(end.events)).not.toContain('The night')
    const before = call(claudeHomeTranscript, { ...at('live-far'), back: { bytes: READ.page, before: { offset: end.earlier!, fileId: end.cursor.fileId } } })
    expect(JSON.stringify(before.events)).toContain('The night')
  })

  it('a long one is read by the windows of its file, and nothing is missing between them', () => {
    const { call } = computer('long')
    const all: unknown[] = []
    let windows = 0
    for (let before: { offset: number; fileId: string | null } | undefined; ; windows += 1) {
      const { events, earlier, cursor } = call(claudeHomeTranscript, { ...at('live-list'), back: { bytes: READ.page, ...(before === undefined ? {} : { before }) } })
      all.unshift(...events)
      if (earlier === 0) break
      before = { offset: earlier!, fileId: cursor.fileId }
    }
    expect(windows).toBe(1)
    expect(JSON.stringify(all).length).toBeGreaterThan(1_000_000)
    const said = all.flatMap((event) => ((event as { type: string }).type === 'text' ? [Number(/^Answer number (\d+)/.exec((event as { text: string }).text)![1])] : []))
    expect(said).toEqual(said.map((_, n) => n + 1))
  })

  it('answer what is written to them, refuse it, or lose it', async () => {
    const { call, told, drop } = computer()
    call(agentSend, { sessionId: 'live-mail', text: 'The short one' })
    await vi.waitFor(() => expect(told.at(-1)?.event.type).toBe('result'), { timeout: ms(10_000) })
    expect(told.map(({ event }) => event.type).filter((type, n, all) => type !== all[n - 1])).toEqual(['prompt', 'state', 'delta', 'text', 'state', 'result'])
    // One that works takes it into its queue.
    call(agentSend, { sessionId: 'live-list', text: 'And the export' })
    expect(call(agentControls, { sessionId: 'live-list' }).queue.items).toMatchObject([{ text: 'And the export' }])
    expect(() => call(agentSend, { sessionId: 'live-mail', text: 'Refuse this' })).toThrow('The queue is full')
    expect(drop).not.toHaveBeenCalled()
    call(agentSend, { sessionId: 'live-mail', text: 'Lose this' })
    expect(drop).toHaveBeenCalledOnce()
  })

  it('a closed one runs again after Continue', async () => {
    const { call, changes } = computer()
    const { nodeId, sessionId } = call(sessionsResume, { projectId: 'returns-shop', sessionId: '10000000-0000-4000-8000-000000000000' })
    await vi.waitFor(() => expect(changes).toHaveLength(1), { timeout: ms(10_000) })
    expect(changes[0]!({ live: [] } as unknown as HomeProject).live).toMatchObject([{ nodeId, sessionId, state: 'idle' }])
  })
})
