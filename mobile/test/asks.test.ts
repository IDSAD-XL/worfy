// What the phone tells a computer about a Ticket and about what stands still (src/data/asks.ts). First through a real link service
// of worfy: the channels are open to a phone with Full access, and the answer to a Ticket is told once and marked once. Then every
// way it can go wrong, over a computer the test answers for; its answers go through the channel's own schema.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientRegistry } from '../../src/main/clients'
import { defineHandler, type HandlerModule } from '../../src/main/ipc/index'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import type { Ask, AskKind } from '../../src/shared/asks/asks'
import { ticketActionDoneMessage, ticketAnswerMessage } from '../../src/shared/chat/ticket-answer'
import type { HomeProjectShown } from '../../src/shared/home/read'
import { agentSend } from '../../src/shared/ipc/agent'
import { asksAnswerSent, asksDismissRun } from '../../src/shared/ipc/asks'
import { autopilotInclude, autopilotResume, autopilotStateSchema } from '../../src/shared/ipc/autopilot'
import { sessionsStart, sessionsViews, type SessionNodeView } from '../../src/shared/ipc/sessions'
import { workflowClose, workflowOpen } from '../../src/shared/ipc/workflow'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { LinkBench } from '../../test/contract/link-bench'
import { autopilotState } from '../../test/home-parts'
import { ms } from '../../test/time-scale'
import { createWays, readTicket, type ResumeAct, resumeShown, type TicketAnswer } from '../src/data/asks'
import type { Homes } from '../src/data/home'
import { askPlace, createNeeds, HOLD_MS, type Way } from '../src/data/needs'
import { type Computers, createComputers, type Links, NotConnected } from '../src/link/computers'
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
      const { home } = listOf(id, project())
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
      const press = async (one: Ask & { known: true }, act: ResumeAct): Promise<void> => void (await ways.resume(askPlace(id, 'shop', one), one, act).tell().catch((error: Error) => expect(error.message).toMatch(/still shows it/)))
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
    const { calls, send, reply, needs, home } = answers()
    const listed = (...asks: Ask[]): void => needs.listed('s', asks.map((one) => askPlace('s', 'shop', { ...one, known: true })))
    await send()
    calls[0]!.done()
    await settle()
    calls[1]!.done()
    await settle()
    // Another computer says nothing of this one, and the list still has it for a moment.
    needs.listed('t', [])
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
})

describe('what stands still', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const RUN: Ask['target'] = { kind: 'run', runId: 'run-1', epic: 'returns' }
  const SESSION: Ask['target'] = { kind: 'session', sessionId: 'live-1' }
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
    expect(reply()).toMatchObject({ state: 'failed', problem: 'Studio Mac took it, and its list still shows it. Look there before you press again.' })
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
    expect(reply()).toMatchObject({ state: 'failed', problem: 'Studio Mac took it, and the phone has no new list from it. Look there before you press again.' })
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
    const { calls, reply, needs } = press('run-cut-off', RUN, 'resume')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.fail(new Unanswered('The connection is closed', true))
    await settle()
    expect(reply()).toMatchObject({ state: 'unknown', problem: expect.stringMatching(/The list of Studio Mac shows it once it is connected\.$/) as string })
    needs.listed('s', [])
    expect(reply()).toMatchObject({ state: 'unknown', problem: expect.stringMatching(/^It does not wait any more/) as string })
  })

  it('a run without an Epic cannot be started again', () => {
    expect(resumeShown(ask('run-failed', { target: { kind: 'run', runId: 'run-1', epic: '' } }), 'Studio Mac').acts.map(({ act }) => act)).toEqual(['dismiss'])
  })
})
