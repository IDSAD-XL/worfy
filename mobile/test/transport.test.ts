// Calls of the app by the channels of worfy: what goes out, what comes back, and what happens to an answer or an event of another
// shape. And the made-up computers of the UI tests, which stand on the same contract.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { eventChannel, invokeChannel } from '../../src/shared/ipc/channels'
import { homeShown } from '../../src/shared/home/read'
import { agentAnswerQuestion, agentPermission, agentRequests, agentSend } from '../../src/shared/ipc/agent'
import { asksAnswerSent, asksDismissRun } from '../../src/shared/ipc/asks'
import { autopilotDiscard, autopilotForceStop, autopilotInclude, autopilotResume, autopilotStart, autopilotStop } from '../../src/shared/ipc/autopilot'
import { claudeHomeClose, claudeHomeSessions } from '../../src/shared/ipc/claude-home'
import { homePushed, homeWatch } from '../../src/shared/ipc/home'
import { linkPing } from '../../src/shared/ipc/link'
import { sessionsStart, sessionsViews } from '../../src/shared/ipc/sessions'
import { workflowClose, workflowOpen } from '../../src/shared/ipc/workflow'
import { ms } from '../../test/time-scale'
import { createDemo, DEMO_CODE, SCENES } from '../src/demo/computer'
import { keptHome, madeHome } from '../src/demo/home'
import { type Computers, createComputers } from '../src/link/computers'
import { Unanswered } from '../src/link/connection'
import { WRONG_CODE } from '../src/link/pairing'
import { wordsOf } from '../src/link/sockets'
import { ContractError, createTransport, MaybeDone } from '../src/link/transport'

const ID = '11111111-1111-4111-8111-111111111111'

describe('the contract', () => {
  const add = invokeChannel('test.add', z.object({ a: z.number(), b: z.number().default(1) }), z.object({ sum: z.number() }), 'project', 'read')
  const save = invokeChannel('test.save', z.void(), z.void(), 'project', 'write')
  const told = eventChannel('test.told', z.object({ word: z.string() }), 'link')

  /** Computers whose answer is `answer`. */
  function stand(answer: () => Promise<Awaited<ReturnType<Computers['call']>>>) {
    const asked: unknown[][] = []
    const heard = new Map<string, (payload: unknown) => void>()
    const transport = createTransport({
      call: (...given) => (asked.push(given), answer()),
      hear: (_id, channel, listener) => (heard.set(channel, listener), () => heard.delete(channel)),
    })
    return { transport, asked, send: (channel: string, payload: unknown) => heard.get(channel)?.(payload) }
  }

  it('checks what goes out and what comes back', async () => {
    const { transport, asked } = stand(async () => ({ ok: true, value: { sum: 3, new: true } }))
    expect(await transport.call(ID, add, { a: 2 })).toEqual({ sum: 3 })
    expect(asked).toEqual([[ID, 'test.add', { a: 2, b: 1 }, true]])
    await expect(transport.call(ID, add, { a: 'two' } as never)).rejects.toThrow()
    expect(asked).toHaveLength(1)
  })

  it('names the channel whose answer it does not know', async () => {
    const call = stand(async () => ({ ok: true, value: { total: 3 } })).transport.call(ID, add, { a: 2 })
    await expect(call).rejects.toThrow(ContractError)
    await expect(call).rejects.toThrow('worfy answered test.add in a form this app does not know')
  })

  it('tells a refusal in the words of worfy, without the name of the channel', async () => {
    const { transport } = stand(async () => ({ ok: false, error: 'test.save failed: the disk is full' }))
    await expect(transport.call(ID, save, undefined)).rejects.toThrow(/^the disk is full$/)
  })

  it('says of a call that changes something, and only of it, that it may have been done', async () => {
    const { transport, asked } = stand(() => Promise.reject(new Unanswered('gone', true)))
    await expect(transport.call(ID, save, undefined)).rejects.toThrow(MaybeDone)
    await expect(transport.call(ID, add, { a: 1 })).rejects.toThrow('gone')
    expect(asked.map((given) => given[3])).toEqual([false, true])
  })

  it('hears the events of its channel until it stops, and leaves out one of another shape', () => {
    const { transport, send } = stand(async () => ({ ok: true }))
    const words: string[] = []
    const stop = transport.on(ID, told, ({ word }) => words.push(word))
    send('test.told', { word: 'one' })
    send('test.told', { ward: 'two' })
    stop()
    send('test.told', { word: 'three' })
    expect(words).toEqual(['one'])
  })

  it('shows the words of a Swift error without those of Expo', () => {
    expect(wordsOf(new Error("Calling the 'open' function has failed\n\u2192 Caused by: No network"))).toBe('No network')
    expect(wordsOf('off')).toBe('off')
  })
})

describe('the made-up computers', () => {
  const open: Computers[] = []
  afterEach(() => {
    for (const computers of open.splice(0)) computers.front(false)
  })
  async function app(scene: string): Promise<Computers> {
    const computers = createComputers(createDemo(scene), { build: '1' })
    open.push(computers)
    computers.front(true)
    await computers.start()
    return computers
  }

  it('answer through the same contract, and link only with their own code', async () => {
    const computers = await app('new')
    computers.browse()
    await vi.waitFor(() => expect(computers.get().nearby.map(({ name }) => name)).toEqual(['Studio Mac', 'Attic PC']), { timeout: ms(10_000) })
    expect(await computers.pair('192.0.2.20:51234', '000000')).toBe(WRONG_CODE)
    expect(await computers.pair('192.0.2.20:51234', DEMO_CODE)).toBe('')
    expect(await createTransport(computers).call(ID, linkPing, undefined)).toMatchObject({ name: 'Studio Mac' })
    expect(computers.get().nearby.map(({ name }) => name)).toEqual(['Attic PC'])
    await computers.forget(ID)
    expect(computers.get()).toMatchObject({ computers: [], forgotten: [] })
  })

  const STATES: Record<keyof typeof SCENES, object> = {
    '1': { computers: [{ state: 'on', access: 'all' }] },
    new: { computers: [] },
    alone: { computers: [] },
    two: { computers: [{ name: 'Attic PC', state: 'away' }, { name: 'Studio Mac', state: 'on', access: 'read' }] },
    off: { computers: [{ state: 'on', access: 'off' }] },
    read: { computers: [{ state: 'on', access: 'read' }] },
    connecting: { computers: [{ state: 'connecting', slow: true }] },
    away: { computers: [{ state: 'away', why: '', sleeping: false }] },
    sleeps: { computers: [{ state: 'connecting', sleeping: true, justLost: true }] },
    removed: { computers: [], removed: [{ name: 'Studio Mac' }] },
    newer: { computers: [{ state: 'away', why: 'Update the app: Studio Mac has a newer worfy than this app knows' }] },
    older: { computers: [{ state: 'away', why: 'Update worfy on Studio Mac: it is older than this app' }] },
    stranger: { computers: [{ state: 'away', why: 'Something else answers at the address of Studio Mac. The phone told it nothing' }] },
    found: { found: true, computers: [{ name: 'Attic PC' }, { name: 'Studio Mac' }] },
    locked: { error: 'The Keychain of the phone cannot be read' },
    both: { computers: [{ name: 'Attic PC', state: 'on' }, { name: 'Studio Mac', state: 'on' }] },
    empty: { computers: [{ state: 'on' }] },
    old: { computers: [{ state: 'on' }] },
    stopped: { computers: [{ state: 'on' }] },
    cut: { computers: [{ state: 'on' }] },
    elsewhere: { computers: [{ state: 'on' }] },
    waits: { computers: [{ state: 'on' }] },
    stuck: { computers: [{ state: 'on' }] },
    lost: { computers: [{ state: 'on' }] },
    unread: { computers: [{ state: 'on' }] },
    many: { computers: [{ state: 'on' }] },
    talks: { computers: [{ state: 'on' }] },
    long: { computers: [{ state: 'on' }] },
    leaves: { computers: [{ state: 'on' }] },
    asks: { computers: [{ state: 'on' }] },
    held: { computers: [{ state: 'on' }] },
    taken: { computers: [{ state: 'on' }] },
    broken: { computers: [{ state: 'on' }] },
    refuses: { computers: [{ state: 'on' }] },
    lively: { computers: [{ state: 'on' }] },
  }
  it.each(Object.keys(SCENES))('show the state of the scene "%s"', async (scene) => {
    const computers = await app(scene)
    await vi.waitFor(() => expect(computers.get()).toMatchObject(STATES[scene] ?? {}), { timeout: ms(10_000) })
  })

  /** The app reads leniently, so a made-up answer that worfy would never send has to be found here. */
  it.each(['usual', 'other', 'empty', 'stopped', 'waits', 'cut', 'stuck', 'elsewhere', 'many'] as const)('answer about the Projects of "%s" as worfy does, and tell of what a press changed', async (kind) => {
    const told: unknown[] = []
    const answers = madeHome(kind, { push: (channel, payload) => told.push([channel, homePushed.payload.parse(payload)]), lose: () => undefined })
    const given = { projectId: 'returns-shop', projectRoot: '/Users/user/work/returns-shop' }
    for (const channel of [homeWatch, claudeHomeSessions, claudeHomeClose, autopilotStop, autopilotForceStop, autopilotStart, autopilotResume, autopilotDiscard]) expect(channel.output.safeParse(answers.get(channel.name)?.(given)).error?.message, channel.name).toBeUndefined()
    expect(homeShown.parse(keptHome(kind)).projects.map(({ id }) => id)).toEqual(keptHome(kind).projects.map(({ id }) => id))
    await vi.waitFor(() => expect(told).toHaveLength(kind === 'elsewhere' || kind === 'stuck' ? 4 : 5), { timeout: ms(10_000) })
  })

  it('read nothing in the scene "unread" until they are asked for a history the second time', async () => {
    const told: { payload: unknown }[] = []
    const answers = madeHome('unread', { push: (_, payload) => told.push({ payload: homePushed.payload.parse(payload) }), lose: () => undefined })
    expect(homeWatch.output.parse(answers.get('home.watch')!({}))).toMatchObject({ result: { ok: false } })
    const asked = (): unknown => answers.get('claudeHome.sessions')!({ projectRoot: '/Users/user/work/returns-shop' })
    expect(asked).toThrow('its disk does not answer')
    expect(claudeHomeSessions.output.parse(asked()).history).toHaveLength(9)
    await vi.waitFor(() => expect(told).toMatchObject([{ payload: { result: { ok: true } } }]), { timeout: ms(10_000) })
  })

  it('answer about what waits as worfy does, and count an answer once', async () => {
    const told: z.output<typeof homePushed.payload>[] = []
    const answers = madeHome('asks', { push: (_, payload) => told.push(homePushed.payload.parse(payload)), lose: () => undefined })
    const waits = (sessionId: string): string[] => (answers.get('agent.requests')!({ sessionId }) as { requests: { requestId: string }[] }).requests.map(({ requestId }) => requestId)
    // The one of the photo is of a kind that no worfy sends yet.
    for (const sessionId of ['live-label', 'live-mail', 'live-shelf', 'live-undo', 'live-list', 'live-nobody']) expect(agentRequests.output.safeParse(answers.get('agent.requests')!({ sessionId })).error?.message, sessionId).toBeUndefined()
    expect(waits('live-label')).toEqual(['r1', 'r2'])
    const allow = (): unknown => agentPermission.output.parse(answers.get('agent.permission')!({ sessionId: 'live-label', requestId: 'r1', decision: 'allow' }))
    expect([allow(), allow()]).toEqual([{ answered: true }, { answered: false }])
    expect(waits('live-label')).toEqual(['r2'])
    await vi.waitFor(() => expect(told).toHaveLength(2), { timeout: ms(10_000) })
    const { result } = told[0] as { result: { ok: boolean; value: { projects: { asks: { id: string }[] }[] } } }
    expect(result.value.projects.flatMap(({ asks }) => asks.map(({ id }) => id))).toEqual(['o1', 'q1', 'a2', 'c1', 'q2', 'p1', 's1', 'g1'])
    expect(agentAnswerQuestion.output.parse(madeHome('taken', { push: () => undefined, lose: () => undefined }).get('agent.answerQuestion')!({ sessionId: 'live-mail', requestId: 'q1', answers: null }))).toEqual({ answered: false })
  })

  it('answer about Tickets and what stands still as worfy does, and take each off the list once it is done', async () => {
    let last: string[] = []
    const push = (channel: string, payload: unknown): void => {
      // A chat that took the message tells of its answer too.
      if (channel !== homePushed.name) return
      const { result } = homePushed.payload.parse(payload) as { result: { value: { projects: { asks: { id: string; sent: object | null }[] }[] } } }
      last = result.value.projects.flatMap(({ asks }) => asks.map(({ id, sent }) => `${id}${sent === null ? '' : ' sent'}`))
    }
    const tickets = madeHome('tickets', { push, lose: () => undefined })
    const input = { projectId: 'returns-shop', root: '/Users/user/work/returns-shop', epic: 'returns', num: 21, runId: 'r2', sessionId: 'live-photo', ticket: 19, nodeId: 'old' }
    for (const channel of [workflowOpen, workflowClose, agentSend, asksAnswerSent]) expect(channel.output.safeParse(tickets.get(channel.name)!(input)).error?.message, channel.name).toBeUndefined()
    await vi.waitFor(() => expect(last).toContain('ticket:returns/21:answer sent'), { timeout: ms(10_000) })
    // Of what was pressed only that goes: Dismiss takes its own run off the list, and not the other.
    madeHome('still', { push, lose: () => undefined }).get('asks.dismissRun')!(input)
    await vi.waitFor(() => expect(last.filter((id) => id.startsWith('run:'))).toEqual(['run:r1:cut-off']), { timeout: ms(10_000) })
    const still = madeHome('still', { push, lose: () => undefined })
    for (const channel of [agentSend, asksDismissRun, autopilotInclude, sessionsViews, sessionsStart, autopilotResume]) expect(channel.output.safeParse(still.get(channel.name)!(input)).error?.message, channel.name).toBeUndefined()
    await vi.waitFor(() => expect(last).toEqual(['schedule:night:paused', 'session:live-list:product']), { timeout: ms(10_000) })
    for (const kind of ['tickets', 'still', 'folded'] as const) expect(homeShown.parse(keptHome(kind))).toMatchObject({ projects: keptHome(kind).projects.map(({ asks }) => ({ asks: asks.map(({ id, kind: what }) => ({ id, kind: what, known: true })) })) })
  })

  it('end a chat after its request was read once in the scene "closed", as worfy says it', async () => {
    const push = vi.fn()
    const read = (): unknown => madeClosed.get('agent.requests')!({ sessionId: 'live-label' })
    const madeClosed = madeHome('closed', { push, lose: () => undefined })
    expect(agentRequests.output.parse(read()).requests).not.toEqual([])
    expect(read).toThrow('No live Session live-label')
    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(1), { timeout: ms(10_000) })
    expect(JSON.stringify(push.mock.calls)).not.toContain('live-label')
  })

  it('end the connection in the middle of an answer in the scene "broken"', () => {
    const lose = vi.fn()
    expect(madeHome('broken', { push: () => undefined, lose }).get('agent.permission')!({ sessionId: 'live-label', requestId: 'r1', decision: 'allow' })).toBeUndefined()
    expect(lose).toHaveBeenCalledOnce()
  })

  it('end the connection in the middle of Stop in the scene "lost"', () => {
    const lose = vi.fn()
    expect(madeHome('lost', { push: () => undefined, lose }).get('autopilot.stop')!({ projectId: 'returns-shop' })).toBeUndefined()
    expect(lose).toHaveBeenCalledOnce()
  })
})
