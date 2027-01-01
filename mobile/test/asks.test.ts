// What the phone tells a computer about a Ticket and about what stands still (src/data/asks.ts). First through a real link service
// of worfy: the channels are open to a phone with Full access, and the answer to a Ticket is told once and marked once. Then every
// way it can go wrong, over a computer the test answers for; its answers go through the channel's own schema.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientRegistry } from '../../src/main/clients'
import { defineHandler, type HandlerModule } from '../../src/main/ipc/index'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import type { Ask, AskKind } from '../../src/shared/asks/asks'
import { ticketActionDoneMessage, ticketAnswerMessage } from '../../src/shared/chat/ticket-answer'
import { type HomeProjectShown, homeShown } from '../../src/shared/home/read'
import { agentSend } from '../../src/shared/ipc/agent'
import { asksAnswerSent, asksDismissRun } from '../../src/shared/ipc/asks'
import { autopilotInclude, autopilotResume, autopilotStateSchema } from '../../src/shared/ipc/autopilot'
import { sessionsStart, sessionsViews, type SessionNodeView } from '../../src/shared/ipc/sessions'
import { workflowClose, workflowOpen } from '../../src/shared/ipc/workflow'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { LinkBench } from '../../test/contract/link-bench'
import { autopilotState, HomeStandIn, keeping, ticket as blocked } from '../../test/home-parts'
import { removeTestTree } from '../../test/remove'
import { ms } from '../../test/time-scale'
import { createWays, readTicket, type ResumeAct, resumeShown, type TicketAnswer } from '../src/data/asks'
import type { Homes } from '../src/data/home'
import { askPlace, createNeeds, HOLD_MS, type Way } from '../src/data/needs'
import { followLists, queueOf } from '../src/data/queue'
import { type Computers, type ComputerView, createComputers, type Links, NotConnected } from '../src/link/computers'
import { Unanswered, WAITS } from '../src/link/connection'
import { createTransport, type Transport } from '../src/link/transport'
import { nodeWire } from './node-wire'

vi.mock('electron', () => ({
  app: { on: () => undefined, isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  epic: 'returns', num: 7, slug: 'the-label', title: 'The label is printed', statusRaw: 'blocked', state: 'blocked', blockedReason: 'Two printers fit', waits: 'owner',
  question: 'Which printer do we take?', options: ['The small one (recommended)', 'The large one'], action: null, blockedRaw: null, blockedNums: [], blockedParsed: true, files: [], filesListed: false, fromBranch: null, ...over,
})
const model = (...tickets: unknown[]) => ({ root: '/home/user/shop', epics: [], tickets, error: null, branchErrors: [] }) as unknown as WorkflowModel
const ask = (kind: AskKind, over: Partial<Ask> = {}): Ask & { known: true } => ({
  known: true, id: `the ${kind}`, verb: 'Resume', kind, title: 'returns', text: 'Which printer do we take?', since: 5, target: { kind: 'ticket', epic: 'returns', num: 7 }, answerHere: true, sent: null, ...over,
})
const QUESTION = ask('ticket', { verb: 'Answer', form: 'question' })
const project = (over: Partial<HomeProjectShown> = {}): HomeProjectShown => ({
  id: 'shop', name: 'shop', path: '/home/user/shop', paused: false, at: 5, asks: [QUESTION], asksMore: 0, asksRead: true, counts: { review: 0, accept: 0, waits: 1 }, run: null, live: [], finished: [], results: [], next: [],
  orchestrator: { nodeId: 'n-o', sessionId: 'live-o', sdkSessionId: 'sdk-o', kind: 'orchestrator', title: '', state: 'idle', at: 5, now: null, tasks: 0 }, ...over,
})
/** The list the phone has, which the test changes. */
function listOf(id: string, first: HomeProjectShown) {
  let homes: Homes = new Map([[id, { projects: [first], fresh: true, at: null, problem: '' }]])
  const listeners = new Set<() => void>()
  return {
    home: { get: () => homes, subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)) },
    /** The Project as it is, a new list all the same. */
    show(next: Partial<HomeProjectShown>, fresh = true): void {
      homes = new Map([[id, { projects: [{ ...first, ...next }], fresh, at: null, problem: '' }]])
      for (const listener of [...listeners]) listener()
    },
  }
}
const view = (over: Partial<SessionNodeView>): SessionNodeView => ({ projectId: 'shop', nodeId: 'n-1', vendor: 'claude', sessionId: 'live-1', sdkSessionId: 'sdk-1', state: 'closed', error: null, cwd: '/home/user/shop', model: null, version: 1, ...over })
const run = autopilotStateSchema.parse(autopilotState('shop'))

describe('with a real link service', () => {
  it('a Ticket is read whole, its answer goes to the Orchestrator once, and the mark goes after it; the ways of what stands still are open to a phone', async () => {
    const told: [string, unknown][] = []
    const heard = (name: string) => (input: unknown) => void told.push([name, input])
    const module = [
      defineHandler(workflowOpen, ({ root }) => ({ ...model(ticket()), root })),
      defineHandler(workflowClose, (input) => (heard('close')(input), { closed: true })),
      defineHandler(agentSend, heard('send')),
      defineHandler(asksAnswerSent, heard('mark')),
      defineHandler(asksDismissRun, heard('dismiss')),
      defineHandler(autopilotResume, (input) => (heard('resume')(input), run)),
      defineHandler(autopilotInclude, (input) => (heard('include')(input), run)),
      defineHandler(sessionsViews, () => ({ views: [view({})] })),
      defineHandler(sessionsStart, (input) => (heard('start')(input), view({}))),
    ] as unknown as HandlerModule
    const clients = new ClientRegistry(() => [])
    const bench = new LinkBench({ ipcModules: { './all.ts': () => Promise.resolve(module) }, addClient: (client) => clients.add(client) })
    const desk = await bench.machine('desk', { platform: 'mac' })
    desk.service.settings.set({ projectsAccess: true })
    new RemoteCalls(desk.service)
    const wire = await nodeWire()
    const computers = createComputers(wire, { build: '1.0.0', waits: { ...WAITS, retry: 20, longest: 100 } })
    const transport = createTransport(computers)
    try {
      computers.front(true)
      await computers.start()
      const code = await bench.codeOf(desk)
      expect(await computers.pair(`127.0.0.1:${bench.portOf(desk)}`, code)).toBe('')
      desk.service.settings.setLevel(desk.service.linkedMachines()[0]!.id, 'all')
      await vi.waitFor(() => expect(computers.get().computers[0]).toMatchObject({ state: 'on', access: 'all' }), { timeout: ms(10_000) })
      const id = desk.service.machine.id
      const { home, show } = listOf(id, project())
      const ways = createWays({ transport, home, nameOf: () => 'desk', settle: 1 })
      const needs = createNeeds({ transport, computers, nameOf: () => 'desk', hold: 1 })

      const shown = await readTicket(transport, id, '/home/user/shop', 'returns', 7)
      expect(shown).toMatchObject({ form: 'question', options: ['The small one (recommended)', 'The large one'] })
      const place = askPlace(id, 'shop', QUESTION)
      const answer = (): void => needs.act(place, ways.ticket(place, shown!, { kind: 'choice', text: 'The large one' }), 'The large one')
      answer()
      answer()
      await vi.waitFor(() => expect(needs.reply(place)).toMatchObject({ state: 'sent' }), { timeout: ms(10_000) })
      answer()
      const text = ticketAnswerMessage({ epic: 'returns', num: 7, title: 'The label is printed', blockedReason: 'Two printers fit', question: 'Which printer do we take?', action: null }, 'The large one', false, 'choice')
      expect(told).toEqual([
        ['close', { root: '/home/user/shop' }],
        ['send', { sessionId: 'live-o', text, attachments: [] }],
        ['mark', { projectId: 'shop', epic: 'returns', num: 7 }],
      ])

      told.length = 0
      const press = async (one: Ask & { known: true }, act: ResumeAct): Promise<void> => {
        show({ asks: [one] })
        expect(await ways.resume(askPlace(id, 'shop', one), one, act).tell()).toMatchObject({ counts: true, taken: expect.stringMatching(/^desk took it, /) as string })
      }
      await press(ask('run-cut-off', { target: { kind: 'run', runId: 'r', epic: 'returns' } }), 'resume')
      await press(ask('run-failed', { target: { kind: 'run', runId: 'r', epic: 'returns' } }), 'dismiss')
      await press(ask('side-effects'), 'include')
      await press(ask('session-cut-off', { target: { kind: 'session', sessionId: 'live-1' } }), 'continue')
      expect(told).toEqual([
        ['resume', { projectId: 'shop' }],
        ['dismiss', { projectId: 'shop', runId: 'r' }],
        ['include', { projectId: 'shop', epic: 'returns', ticket: 7 }],
        ['start', { projectId: 'shop', nodeId: 'n-1' }],
      ])
    } finally {
      computers.front(false)
      wire.stop()
      await bench.close()
    }
  })
})

type Answered = Awaited<ReturnType<Computers['call']>>
function stand(first = project()) {
  const calls: { channel: string; input: unknown; done(value?: unknown): void; refuse(error: string): void; fail(error: Error): void }[] = []
  const call = (_id: string, channel: string, input: unknown): Promise<Answered> => new Promise((resolve, reject) => calls.push({ channel, input, done: (value) => resolve({ ok: true, value }), refuse: (error) => resolve({ ok: false, error }), fail: reject }))
  const transport: Transport = createTransport({ call, hear: () => () => undefined })
  const links = { loaded: true, error: '', found: false, computers: [{ id: 's', state: 'on', access: 'all', epoch: 1 }] } as unknown as Links
  const list = listOf('s', first)
  const nameOf = (): string => 'Studio Mac'
  const needs = createNeeds({ transport, computers: { get: () => links, subscribe: () => () => undefined }, nameOf })
  followLists(list.home, needs)
  const ways = createWays({ transport, home: list.home, nameOf })
  return { ...list, calls, transport, needs, ways, names: () => calls.map(({ channel }) => channel) }
}
const settle = (): Promise<void> => vi.advanceTimersByTimeAsync(0).then(() => undefined)
const PLACE = askPlace('s', 'shop', QUESTION)
const SHOWN = { ticket: { epic: 'returns', num: 7, title: 'The label is printed', blockedReason: null, question: 'Which printer do we take?', action: null }, form: 'question', options: [] } as const

describe('the answer to a Ticket', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  /** Holds the answer, sends it, and gives what became of it. */
  function answers(first = project(), answer: TicketAnswer = { kind: 'words', text: 'Neither' }) {
    const one = stand(first)
    const send = async (): Promise<void> => {
      one.needs.act(PLACE, one.ways.ticket(PLACE, SHOWN, answer), 'Neither')
      await vi.advanceTimersByTimeAsync(HOLD_MS)
    }
    return { ...one, send, reply: () => one.needs.reply(PLACE) }
  }

  it.each<[string, TicketAnswer, HomeProjectShown['run'], string]>([
    ['own words, no run', { kind: 'words', text: 'Neither' }, null, ticketAnswerMessage(SHOWN.ticket, 'Neither', false)],
    ['an option while a run goes on', { kind: 'choice', text: 'The large one' }, { status: 'waiting' } as HomeProjectShown['run'], ticketAnswerMessage(SHOWN.ticket, 'The large one', true, 'choice')],
    ['a step that is done, the run stopped', { kind: 'done' }, { status: 'stopped' } as HomeProjectShown['run'], ticketActionDoneMessage(SHOWN.ticket, false)],
  ])('is the message of worfy: %s', async (_what, answer, now, text) => {
    const { calls, send } = answers(project({ run: now }), answer)
    await send()
    expect(calls).toMatchObject([{ channel: 'agent.send', input: { sessionId: 'live-o', text } }])
  })

  it('a mark that did not go is said, and neither is repeated', async () => {
    const { calls, send, reply, needs, names } = answers()
    await send()
    calls[0]!.done()
    await settle()
    expect(reply()).toMatchObject({ state: 'sending' })
    calls[1]!.refuse('asks.answerSent: the disk is full')
    await settle()
    expect(reply()).toEqual({ state: 'sent', words: 'Neither', note: 'The answer went to the Orchestrator, but Studio Mac did not keep that it is sent: the disk is full. It stays in the list until the Orchestrator has recorded it, and the phone does not send it twice.' })
    needs.read(PLACE)
    needs.again(PLACE)
    await send()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(names()).toEqual(['agent.send', 'asks.answerSent'])
  })

  it('the connection was lost before the mark was answered: the same, and nothing is unknown of the answer', async () => {
    const { calls, send, reply } = answers()
    await send()
    calls[0]!.done()
    await settle()
    calls[1]!.fail(new Unanswered('The connection is closed', true))
    await settle()
    expect(reply()).toMatchObject({ state: 'sent', note: expect.stringMatching(/did not keep that it is sent: the connection was lost\./) as string })
  })

  it('the connection was lost while the message was on its way: nobody knows, no mark goes, and only the person answers again', async () => {
    const { calls, send, reply, needs, names } = answers()
    await send()
    calls[0]!.fail(new Unanswered('The connection is closed', true))
    await settle()
    expect(reply()).toEqual({ state: 'unknown', words: 'Neither', problem: 'The connection was lost while your answer was on its way. The phone does not know whether it arrived, and does not send it twice. The chat of the Orchestrator shows it.' })
    await send()
    expect(names()).toEqual(['agent.send'])
    needs.again(PLACE)
    expect(reply()).toBeUndefined()
    await send()
    expect(names()).toEqual(['agent.send', 'agent.send'])
  })

  it.each<[string, Partial<HomeProjectShown>, boolean, object]>([
    ['was answered at the computer', { asks: [ask('ticket', { ...QUESTION, sent: { at: 6, state: 'sent' } })] }, true, { state: 'already' }],
    ['waits no more', { asks: [] }, true, { state: 'already' }],
    ['asks another thing', { asks: [ask('ticket', { ...QUESTION, text: 'And which paper?' })] }, true, { state: 'already' }],
    ['is not in a list that was not read', { asks: [], asksRead: false }, true, { state: 'failed', problem: 'Not sent: the list of Studio Mac does not have it now, and does not say whether it still waits.' }],
    ['is not among the first of a long list', { asks: [], asksMore: 1 }, true, { state: 'failed', problem: 'Not sent: the list of Studio Mac does not have it now, and does not say whether it still waits.' }],
    ['has no Orchestrator', { orchestrator: null }, true, { state: 'failed', problem: 'Not sent: the Orchestrator is not running. Open it on Studio Mac and answer again.' }],
    ['is only in an old list', {}, false, { state: 'failed', problem: 'Not sent: Studio Mac is not connected. Answer again once it is.' }],
  ])('does not go when the Ticket %s meanwhile', async (_what, next, fresh, became) => {
    const { send, reply, calls, show, needs, ways } = answers()
    needs.act(PLACE, ways.ticket(PLACE, SHOWN, { kind: 'done' }), 'Done')
    show(next, fresh)
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    expect(reply()).toMatchObject(became)
    expect(calls).toEqual([])
    void send
  })

  it('an Orchestrator that has just closed is said without its id', async () => {
    const { calls, send, reply } = answers()
    await send()
    calls[0]!.refuse('agent.send: No live Session live-o')
    await settle()
    expect(reply()).toMatchObject({ state: 'failed', problem: 'Not sent: the Orchestrator is not running. Open it on Studio Mac and answer again.' })
  })

  it('the same question that comes back later waits anew', async () => {
    const { calls, send, reply, needs, home, show } = answers()
    const listed = (...asks: (Ask & { known: true })[]): void => show({ asks })
    await send()
    calls[0]!.done()
    await settle()
    calls[1]!.done()
    await settle()
    // Another computer says nothing of this one, and the list still has it for a moment.
    needs.listed('t', [], new Set(['shop']))
    listed({ ...QUESTION, sent: { at: 6, state: 'sent' } })
    expect(reply()).toMatchObject({ state: 'sent' })
    listed()
    expect(reply()).toMatchObject({ state: 'sent' })
    listed(QUESTION)
    expect(reply()).toBeUndefined()
    // One that was not recorded for a day is another thing already.
    expect(askPlace('s', 'shop', { ...QUESTION, sent: { at: 6, state: 'not-recorded' } }).mark).not.toBe(PLACE.mark)
    expect(home.get().size).toBe(1)
  })

  // The id of a Project is the name of its folder and a hash.
  it('an answer is over also in a Project whose folder has a space in its name', () => {
    const { needs } = answers()
    const at = askPlace('s', 'My Shop-a2cd477b', QUESTION)
    needs.pick(at, [{ selected: [], other: 'Later' }])
    needs.listed('s', [], new Set(['My-a2cd477b']))
    expect(needs.picks(at)).toBeDefined()
    needs.listed('s', [], new Set(['My Shop-a2cd477b']))
    expect(needs.picks(at)).toBeUndefined()
  })

  it.each<[string, Partial<HomeProjectShown>]>([
    ['was not read', { asks: [], asksRead: false }],
    ['has only the first of many', { asks: [], asksMore: 4 }],
  ])('a list that %s takes nothing back: not what was sent, nor what is typed, nor what nobody knows', async (_what, less) => {
    const other = ask('ticket', { ...QUESTION, id: 'other', text: 'And which paper?' })
    const typed = ask('session-error', { target: { kind: 'session', sessionId: 'live-1' } })
    const { calls, send, reply, needs, ways, show, names } = answers(project({ asks: [QUESTION, other, typed] }))
    await send()
    calls[0]!.done()
    await settle()
    calls[1]!.refuse('asks.answerSent: the disk is full')
    await settle()
    const [at, field] = [askPlace('s', 'shop', other), askPlace('s', 'shop', typed)]
    needs.act(at, ways.ticket(at, SHOWN, { kind: 'words', text: 'Blue' }), 'Blue')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[2]!.fail(new Unanswered('The connection is closed', true))
    await settle()
    needs.pick(field, [{ selected: [], other: 'Go on' }])
    const [sent, unknown] = [reply(), needs.reply(at)]
    expect([sent?.state, unknown?.state]).toEqual(['sent', 'unknown'])
    show(less)
    expect([reply(), needs.reply(at), needs.picks(field)]).toEqual([sent, unknown, [{ selected: [], other: 'Go on' }]])
    // And when they are there again they are the same, not new ones.
    show({ asks: [QUESTION, other, typed] })
    await send()
    expect([reply(), needs.reply(at), needs.picks(field)]).toEqual([sent, unknown, [{ selected: [], other: 'Go on' }]])
    expect(names()).toEqual(['agent.send', 'asks.answerSent', 'agent.send'])
    // A list that was read and has all of them says that they are over.
    show({ asks: [] })
    expect([needs.reply(at), needs.picks(field)]).toMatchObject([{ state: 'unknown', problem: expect.stringMatching(/^It does not wait any more/) as string }, undefined])
  })

  it('a new list touches neither an answer that is held nor one on its way', async () => {
    const { calls, send, reply, needs, ways, show } = answers()
    const act = (): void => needs.act(PLACE, ways.ticket(PLACE, SHOWN, { kind: 'done' }), 'Done')
    act()
    show({ asks: [] })
    show({ asks: [QUESTION] })
    expect(reply()).toMatchObject({ state: 'held' })
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    expect(reply()).toMatchObject({ state: 'sending' })
    show({ asks: [] })
    show({ asks: [QUESTION] })
    expect(reply()).toMatchObject({ state: 'sending' })
    await send()
    expect(calls).toHaveLength(1)
  })

  it('is read out of all Tickets, also past one this app does not know, and the subscription is given back', async () => {
    const { calls, transport } = stand()
    const read = readTicket(transport, 's', '/home/user/shop', 'returns', 7)
    calls[0]!.done(model({ of: 'a newer worfy' }, ticket({ num: 6 }), { ...ticket({ question: null, action: 'Plug the printer in', options: undefined }), state: 'a new state' }))
    expect(await read).toEqual({ ticket: { epic: 'returns', num: 7, title: 'The label is printed', blockedReason: 'Two printers fit', question: null, action: 'Plug the printer in' }, form: 'action', options: [] })
    expect(calls.map(({ channel }) => channel)).toEqual(['workflow.open', 'workflow.close'])
    const none = readTicket(transport, 's', '/home/user/shop', 'returns', 8)
    calls[2]!.done(model(ticket()))
    expect(await none).toBeNull()
    const failed = expect(readTicket(transport, 's', '/home/user/shop', 'returns', 7)).rejects.toThrow('epic-status was not found')
    calls[4]!.done({ ...model(), error: { code: 'not-found', message: 'epic-status was not found' } })
    await failed
  })

  it.each<[string, (call: ReturnType<typeof stand>['calls'][number]) => void]>([
    ['refuses', (call) => call.refuse('workflow.open: git did not answer')],
    ['says what this app does not understand', (call) => call.done({ of: 'a newer worfy' })],
    ['does not answer in time', (call) => call.fail(new Unanswered('No answer', true))],
  ])('the subscription is given back too when the computer %s', async (_what, ends) => {
    const { calls, transport } = stand()
    const failed = expect(readTicket(transport, 's', '/home/user/shop', 'returns', 7)).rejects.toThrow()
    ends(calls[0]!)
    await failed
    expect(calls.map(({ channel, input }) => [channel, input])).toEqual([['workflow.open', { root: '/home/user/shop' }], ['workflow.close', { root: '/home/user/shop' }]])
  })
})

describe('with the list of a real worfy whose Asks come late', () => {
  let dir: string
  beforeEach(() => void (dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-phone-asks-')))))
  afterEach(() => removeTestTree(dir))

  it('an answer that went and could not be marked is not offered and not sent a second time after a reconnect', async () => {
    const worfy = new HomeStandIn(dir, { timing: { patienceMs: 5 } })
    worfy.add('shop', {
      orchestrator: { nodeId: 'n-o', sessionId: 'live-o', state: 'idle' },
      asks: { tickets: [blocked('returns', 7, 'The label is printed', { state: 'blocked', waits: 'owner', question: 'Which printer do we take?' })] },
    })
    const until = (check: () => Promise<void>): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 5 })
    /** What the phone reads over one connection: a new keeper each time, as after a reconnect. */
    let bench = keeping(worfy)
    const next = async (): Promise<HomeProjectShown> => homeShown.parse(await bench.read()).projects[0]!
    await until(async () => expect((await next()).asksRead).toBe(true))
    const first = await next()
    const { calls, needs, ways, show, home, names } = stand(first)
    const place = askPlace('s', 'shop', first.asks[0]!)
    const studio = { id: 's', name: 'Studio Mac', state: 'on', access: 'all' } as ComputerView
    const offered = (): unknown[] => queueOf(home.get(), [studio], needs.replies()).rows.filter(({ open }) => open)
    const answer = async (): Promise<void> => {
      needs.act(place, ways.ticket(place, SHOWN, { kind: 'words', text: 'Neither' }), 'Neither')
      needs.leave()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect(offered()).toHaveLength(1)
    await answer()
    calls[0]!.done()
    await vi.waitFor(() => expect(calls).toHaveLength(2), { timeout: ms(10_000) })
    calls[1]!.fail(new Unanswered('The connection is closed', true))
    await vi.waitFor(() => expect(needs.reply(place)).toMatchObject({ state: 'sent' }), { timeout: ms(10_000) })
    show({}, false)

    bench.keeper.closed()
    let open = (): void => undefined
    worfy.held.set('asks shop', new Promise((resolve) => (open = resolve)))
    bench = keeping(worfy)
    const late = await next()
    expect([late.asks, late.asksRead]).toEqual([[], false])
    show(late)
    worfy.held.clear()
    open()
    await until(async () => expect((await next()).asks).toHaveLength(1))
    show(await next())
    expect(offered()).toEqual([])
    await answer()
    expect(names()).toEqual(['agent.send', 'asks.answerSent'])
    bench.keeper.closed()
  })
})

describe('what stands still', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const RUN: Ask['target'] = { kind: 'run', runId: 'run-1', epic: 'returns' }
  const SESSION: Ask['target'] = { kind: 'session', sessionId: 'live-1' }
  const TAKEN = 'Studio Mac took it, and the phone has no list yet that shows it done. Look there before you press again.'
  function press(kind: AskKind, target: Ask['target'], act: ResumeAct, words = '') {
    const one = ask(kind, { target })
    const all = stand(project({ asks: [one] }))
    const place = askPlace('s', 'shop', one)
    const way: Way = all.ways.resume(place, one, act, words)
    all.needs.act(place, way, act)
    return { ...all, one, place, reply: () => all.needs.reply(place) }
  }

  it.each<[AskKind, Ask['target'], ResumeAct, [string, object][], unknown[]]>([
    ['run-cut-off', RUN, 'resume', [['autopilot.resume', { projectId: 'shop' }]], [run]],
    ['run-cut-off', RUN, 'discard', [['autopilot.discard', { projectId: 'shop' }]], [run]],
    ['run-failed', RUN, 'start', [['autopilot.start', { projectId: 'shop', epic: 'returns' }]], [run]],
    ['run-failed', RUN, 'dismiss', [['asks.dismissRun', { projectId: 'shop', runId: 'run-1' }]], [undefined]],
    ['session-error', SESSION, 'message', [['agent.send', { sessionId: 'live-1', text: 'Go on' }]], [undefined]],
    ['session-cut-off', SESSION, 'continue', [['sessions.views', { projectId: 'shop' }], ['sessions.start', { projectId: 'shop', nodeId: 'n-2' }]], [{ views: [{ of: 'a newer worfy' }, view({ sessionId: 'live-9', sdkSessionId: null }), view({ nodeId: 'n-2' })] }, view({})]],
    ['side-effects', { kind: 'ticket', epic: 'returns', num: 7 }, 'include', [['autopilot.include', { projectId: 'shop', epic: 'returns', ticket: 7 }]], [run]],
  ])('%s: %s, and it is done once the list has it no more', async (kind, target, act, wanted, given) => {
    const { calls, reply, show } = press(kind, target, act, 'Go on')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    for (const [at, value] of given.entries()) {
      calls[at]!.done(value)
      await settle()
    }
    expect(calls).toMatchObject(wanted.map(([channel, input]) => ({ channel, input })))
    expect(calls).toHaveLength(wanted.length)
    expect(reply()).toMatchObject({ state: 'sending' })
    show({ asks: [] })
    await settle()
    expect(reply()).toEqual({ state: 'sent', words: act })
    // The page offers exactly these.
    expect(resumeShown(ask(kind, { target }), 'Studio Mac').acts.map((each) => each.act)).toContain(act)
  })

  it('what the computer took and did not do says why, and can be pressed again', async () => {
    const { calls, reply } = press('run-cut-off', RUN, 'resume')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done({ ...run, cutOff: { at: 5, after: 'crash' }, message: 'The Epic is gone' })
    await settle()
    expect(reply()).toMatchObject({ state: 'failed', problem: 'Autopilot did not resume: The Epic is gone' })
  })

  it('a list that goes on showing it says so', async () => {
    const { calls, reply } = press('side-effects', { kind: 'ticket', epic: 'returns', num: 7 }, 'include')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done(run)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reply()).toMatchObject({ state: 'taken', problem: TAKEN })
  })

  it('a list that is old, or was taken from the phone meanwhile, says nothing of it', async () => {
    const { calls, reply, show } = press('side-effects', { kind: 'ticket', epic: 'returns', num: 7 }, 'include')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done(run)
    await settle()
    show({ asks: [] }, false)
    await settle()
    expect(reply()).toMatchObject({ state: 'sending' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reply()).toMatchObject({ state: 'taken', problem: TAKEN })
    // Nor does one that was not read. It is done by the first one that was.
    show({ asks: [], asksRead: false })
    expect(reply()).toMatchObject({ state: 'taken' })
    show({ asks: [] })
    expect(reply()).toEqual({ state: 'sent', words: 'include' })
    // The same thing there again waits anew.
    show({ asks: [ask('side-effects', { target: { kind: 'ticket', epic: 'returns', num: 7 } })] })
    expect(reply()).toBeUndefined()
  })

  it('what the computer took is not pressed again by itself, only by the person who has looked', async () => {
    const { calls, reply, needs, place } = press('run-cut-off', RUN, 'resume')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done(run)
    await vi.advanceTimersByTimeAsync(60_000)
    needs.read(place)
    expect(reply()).toMatchObject({ state: 'taken' })
    needs.again(place)
    expect(reply()).toBeUndefined()
  })

  it('what did not go keeps its own words when the thing is gone', async () => {
    const { calls, reply, show } = press('run-failed', RUN, 'start')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done({ ...run, status: 'stopped', message: 'The Orchestrator has no Session' })
    await settle()
    const why = reply()
    expect(why).toMatchObject({ state: 'failed', problem: expect.stringContaining('The Orchestrator has no Session') as string })
    show({ asks: [ask('run-failed', { id: 'the next run', target: { kind: 'run', runId: 'run-2', epic: 'returns' } })] })
    expect(reply()).toEqual(why)
  })

  it.each<[string, object, object]>([
    ['its calls are still unknown', { message: 'Could not include Ticket 07: Cannot read the workflow', unknownSideEffects: [{ epic: 'returns', ticket: 7, actions: ['git push'] }] }, { state: 'failed', problem: 'Could not include Ticket 07: Cannot read the workflow' }],
    ['it says so of another Ticket', { message: 'Could not include Ticket 08', unknownSideEffects: [{ epic: 'returns', ticket: 8, actions: ['git push'] }] }, { state: 'sending' }],
  ])('a Ticket that was not included says why: %s', async (_what, answered, became) => {
    const { calls, reply } = press('side-effects', { kind: 'ticket', epic: 'returns', num: 7 }, 'include')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done({ ...run, ...answered })
    await settle()
    expect(reply()).toMatchObject(became)
  })

  it.each<[string, (call: { refuse(error: string): void; fail(error: Error): void; done(value: unknown): void }) => void, object]>([
    ['it is not connected', (call) => call.fail(new NotConnected('away')), { state: 'failed', problem: 'Not sent: Studio Mac is not connected. Press again once it is.' }],
    ['it refuses', (call) => call.refuse('sessions.views: the disk is full'), { state: 'failed', problem: 'Not sent: the disk is full' }],
    ['its chat is gone', (call) => call.done({ views: [] }), { state: 'failed', problem: 'Studio Mac does not find this chat any more. Look there.' }],
  ])('nothing is continued when %s', async (_why, answered, became) => {
    const { calls, reply } = press('session-cut-off', SESSION, 'continue')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    answered(calls[0]!)
    await settle()
    expect(reply()).toMatchObject(became)
    expect(calls).toHaveLength(1)
  })

  it('a press nobody knows of says where it shows, and that it is over once it is', async () => {
    const { calls, reply, show } = press('run-cut-off', RUN, 'resume')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.fail(new Unanswered('The connection is closed', true))
    await settle()
    expect(reply()).toMatchObject({ state: 'unknown', problem: expect.stringMatching(/The list of Studio Mac shows it once it is connected\.$/) as string })
    show({ asks: [] })
    expect(reply()).toMatchObject({ state: 'unknown', problem: expect.stringMatching(/^It does not wait any more/) as string })
  })

  it('a run without an Epic cannot be started again', () => {
    expect(resumeShown(ask('run-failed', { target: { kind: 'run', runId: 'run-1', epic: '' } }), 'Studio Mac').acts.map(({ act }) => act)).toEqual(['dismiss'])
  })
})
