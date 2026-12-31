// An answer given on the phone (src/data/needs.ts). First against a real link service of worfy, its own handlers and its own gate
// of requests: each kind of answer arrives and counts once, the first of two sides wins, and a connection that breaks off
// sends nothing twice. Then the four seconds of Undo and what is said, over a computer the test answers for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PermissionGate } from '../../src/main/agent/permissions'
import type { SessionRegistry } from '../../src/main/agent/session'
import { ClientRegistry } from '../../src/main/clients'
import { agentHandlers } from '../../src/main/ipc/agent'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import type { PermissionAsk } from '../../src/main/vendors/session'
import type { AgentEvent, OpenRequestEvent, PermissionOption } from '../../src/shared/agent/events'
import type { Question, QuestionPick } from '../../src/shared/agent/questions'
import type { HomeAsk } from '../../src/shared/home/read'
import { type BenchMachine, LinkBench } from '../../test/contract/link-bench'
import { ms } from '../../test/time-scale'
import { type Answer, createNeeds, endOf, HOLD_MS, LATE_MS, type NeedPlace, needsOf, type Needs, pieces, readRequest, shownOf, waitsOn } from '../src/data/needs'
import { type Computers, type ComputerView, createComputers, type Links, NotConnected } from '../src/link/computers'
import { Unanswered, WAITS } from '../src/link/connection'
import { createTransport, type Transport } from '../src/link/transport'
import { type NodeWire, nodeWire } from './node-wire'

vi.mock('electron', () => ({
  app: { on: () => undefined, isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(15_000), interval: 10 })

const OPTIONS: PermissionOption[] = [
  { id: 'allow', label: 'Allow', kind: 'allow' },
  { id: 'always_allow', label: 'Always allow this command', kind: 'allow_always' },
  { id: 'deny', label: 'Deny', kind: 'deny' },
]
const TEXTS: Question = { question: 'Which text goes out?', header: 'Text', multiSelect: false, options: [{ label: 'The short one', description: 'Two lines', preview: null }, { label: 'The long one', description: '', preview: null }] }
const DAYS: Question = { question: 'On which days?', header: 'Days', multiSelect: true, options: ['Monday', 'Friday', 'Sunday'].map((label) => ({ label, description: '', preview: null })) }
const SESSION = 'live-1'

describe('with a real link service', () => {
  let bench: LinkBench
  let desk: BenchMachine
  let wire: NodeWire
  let computers: Computers
  let needs: Needs
  let transport: Transport
  let gate: PermissionGate
  let said: AgentEvent[]
  /** Every answer that reached the computer, whatever became of it, and how often the phone read what waits. */
  let answered: string[]
  let reads: number
  /** Called before the computer takes an answer. */
  let before: () => void
  /** Whether the Session runs. */
  let live: boolean

  beforeEach(async () => {
    live = true
    said = []
    answered = []
    reads = 0
    before = () => undefined
    gate = new PermissionGate((event) => void said.push(event), () => undefined)
    const session = {
      id: SESSION,
      openRequests: () => (reads++, gate.openRequests()),
      answerPermission: (id: string, option: string) => gate.answer(id, option),
      answerQuestion: (id: string, picks: readonly QuestionPick[] | null) => gate.answerQuestion(id, picks),
      maskedAnswer: (text: string | null) => text,
    }
    const registry = {
      get: (id: string) => {
        if (!live || id !== SESSION) throw new Error(`No live Session ${id}`)
        return session
      },
      find: () => session,
      vendorOf: () => 'claude',
      masking: null,
      noteInput: (_id: string, what: string) => (answered.push(what), before()),
    } as unknown as SessionRegistry
    const clients = new ClientRegistry(() => [])
    bench = new LinkBench({ ipcModules: { './agent.ts': () => Promise.resolve(agentHandlers(() => registry)) }, addClient: (client) => clients.add(client) })
    desk = await bench.machine('desk', { platform: 'mac' })
    desk.service.settings.set({ projectsAccess: true })
    new RemoteCalls(desk.service)
    wire = await nodeWire()
    computers = createComputers(wire, { build: '1.0.0', waits: { ...WAITS, retry: 20, longest: 100 } })
    transport = createTransport(computers)
    needs = createNeeds({ transport, computers, nameOf: () => 'desk', hold: 40 })
    computers.front(true)
    await computers.start()
    const code = await bench.codeOf(desk)
    expect(await computers.pair(`127.0.0.1:${bench.portOf(desk)}`, code)).toBe('')
    await until(() => expect(computers.get().computers[0]).toMatchObject({ state: 'on', access: 'off' }))
    desk.service.settings.setLevel(desk.service.linkedMachines()[0]!.id, 'all')
    await until(() => expect(computers.get().computers[0]).toMatchObject({ access: 'all' }))
  })
  afterEach(async () => {
    computers.front(false)
    wire.stop()
    const leaked = bench.leakedSecrets()
    await bench.close()
    expect(leaked).toEqual([])
  })

  const idOf = (): string => desk.service.machine.id
  const place = (request: string): NeedPlace => ({ computer: idOf(), session: SESSION, request })
  const reply = (request: string) => needs.reply(place(request))
  /** The agent asks to run a command; resolves with what it was told. */
  function ask(command: string): { id: string; told: Promise<unknown> } {
    const request: PermissionAsk = { subject: 'Bash', remember: `Bash ${command}`, toolName: 'Bash', toolUseId: command, input: { command }, title: null, description: null, blockedPath: null, suggestions: [], options: OPTIONS, signal: new AbortController().signal }
    const told = gate.ask(request)
    return { id: gate.openRequests().at(-1)!.requestId, told }
  }
  function question(...questions: Question[]): { id: string; told: Promise<unknown> } {
    const told = gate.askQuestions({ toolUseId: 't', questions, signal: new AbortController().signal })
    return { id: gate.openRequests().at(-1)!.requestId, told }
  }

  it.each<[string, () => { id: string; told: Promise<unknown> }, Answer, string, unknown]>([
    ['Allow', () => ask('npm test'), { kind: 'option', id: 'allow' }, 'answered a permission request', 'allow'],
    ['Always allow', () => ask('npm test'), { kind: 'option', id: 'always_allow' }, 'answered a permission request', 'always_allow'],
    ['Deny', () => ask('npm test'), { kind: 'option', id: 'deny' }, 'answered a permission request', 'deny'],
    ['one option', () => question(TEXTS), { kind: 'picks', picks: [{ selected: ['The long one'], other: null }] }, 'answered a question', { outcome: 'answered', answers: { [TEXTS.question]: 'The long one' } }],
    ['own words', () => question(TEXTS), { kind: 'picks', picks: [{ selected: [], other: 'Neither: ask the shop' }] }, 'answered a question', { outcome: 'answered', answers: { [TEXTS.question]: 'Neither: ask the shop' } }],
    [
      'several questions, several options and own words',
      () => question(TEXTS, DAYS),
      { kind: 'picks', picks: [{ selected: ['The short one'], other: ' ' }, { selected: ['Sunday', 'Monday'], other: 'and holidays' }] },
      'answered a question',
      { outcome: 'answered', answers: { [TEXTS.question]: 'The short one', [DAYS.question]: 'Monday, Sunday, and holidays' } },
    ],
    ['Decline', () => question(TEXTS), { kind: 'decline' }, 'declined a question', { outcome: 'declined' }],
  ])('%s arrives, and counts once', async (_what, asks, answer, note, told) => {
    const one = asks()
    needs.answer(place(one.id), answer, 'words')
    needs.answer(place(one.id), answer, 'words')
    expect(reply(one.id)).toMatchObject({ state: 'held' })
    expect(await one.told).toEqual(told)
    await until(() => expect(reply(one.id)).toEqual({ state: 'sent', words: 'words' }))
    needs.answer(place(one.id), answer, 'words')
    needs.leave()
    await new Promise((done) => setTimeout(done, 80))
    expect(answered).toEqual([note])
    expect(said.filter(({ type }) => type.endsWith('_resolved'))).toHaveLength(1)
  })

  it('of two sides the first counts, and the other hears that it is answered: before the phone sends, and while it does', async () => {
    const [early, late] = [ask('npm test'), ask('npm run build')]
    needs.answer(place(early.id), { kind: 'option', id: 'allow' }, 'Allow')
    gate.answer(early.id, 'deny')
    await until(() => expect(reply(early.id)).toEqual({ state: 'already', words: 'Allow' }))
    // It read that the request is gone, so nothing was sent.
    expect(answered).toEqual([])

    before = () => void gate.answer(late.id, 'deny')
    needs.answer(place(late.id), { kind: 'option', id: 'allow' }, 'Allow')
    await until(() => expect(reply(late.id)).toEqual({ state: 'already', words: 'Allow' }))
    expect(answered).toHaveLength(1)
    expect(await Promise.all([early.told, late.told])).toEqual(['deny', 'deny'])
  })

  it('two requests of one Session are answered each by itself', async () => {
    const [first, second] = [ask('npm test'), question(TEXTS)]
    expect((await needsOf(transport, idOf(), SESSION)).map(({ id, request }) => [id, request?.type])).toEqual([[first.id, 'permission_request'], [second.id, 'question_request']])
    needs.answer(place(second.id), { kind: 'picks', picks: [{ selected: ['The short one'], other: null }] }, 'The short one')
    needs.answer(place(first.id), { kind: 'option', id: 'deny' }, 'Deny')
    expect(await Promise.all([first.told, second.told])).toEqual(['deny', { outcome: 'answered', answers: { [TEXTS.question]: 'The short one' } }])
  })

  it('Undo sends nothing, and the request can be answered another way', async () => {
    const one = ask('npm test')
    needs.answer(place(one.id), { kind: 'option', id: 'allow' }, 'Allow')
    needs.undo(place(one.id))
    expect(reply(one.id)).toBeUndefined()
    await new Promise((done) => setTimeout(done, 120))
    expect([answered, reads]).toEqual([[], 0])
    needs.answer(place(one.id), { kind: 'option', id: 'deny' }, 'Deny')
    expect(await one.told).toBe('deny')
  })

  it('an app that leaves the front sends what it holds at once, and once', async () => {
    const slow = createNeeds({ transport, computers, nameOf: () => 'desk', hold: 60_000 })
    const one = ask('npm test')
    slow.answer(place(one.id), { kind: 'option', id: 'allow' }, 'Allow')
    computers.front(false)
    slow.leave()
    slow.leave()
    expect(await one.told).toBe('allow')
    await until(() => expect(slow.reply(place(one.id))).toMatchObject({ state: 'sent' }))
    computers.front(true)
    slow.leave()
    expect(answered).toHaveLength(1)
  })

  it('a connection that breaks off before the answer of the computer: nobody knows, nothing is sent twice, and then the computer is asked', async () => {
    const [taken, lost] = [ask('npm test'), ask('npm run build')]
    // The computer takes it, and its word does not come through.
    before = () => {
      wire.cut()
      before = () => undefined
    }
    needs.answer(place(taken.id), { kind: 'option', id: 'allow' }, 'Allow')
    const states: unknown[] = []
    needs.subscribe(() => states.push(reply(taken.id)?.state))
    expect(await taken.told).toBe('allow')
    await until(() => expect(reply(taken.id)).toEqual({ state: 'unknown', words: 'Allow', problem: 'It does not wait any more. The connection was lost while your answer was on its way, so the phone cannot say whether it was yours that counted: the chat shows it.' }))
    expect(states).toContain('unknown')
    expect(answered).toHaveLength(1)

    // Here the word of the phone does not come through: it breaks off with the sending.
    const send = wire.send
    wire.send = (socket, text) => {
      if (!text.includes('agent.permission')) return send(socket, text)
      wire.send = send
      wire.cut()
    }
    needs.answer(place(lost.id), { kind: 'option', id: 'allow' }, 'Allow')
    await until(() => expect(reply(lost.id)).toEqual({ state: 'failed', words: 'Allow', problem: 'desk still waits: your answer did not arrive. Answer again.' }))
    await new Promise((done) => setTimeout(done, 100))
    expect(answered).toHaveLength(1)
    needs.answer(place(lost.id), { kind: 'option', id: 'deny' }, 'Deny')
    expect(await lost.told).toBe('deny')
  })

  it('a phone that may only read sees the request whole, and its answer is refused in words', async () => {
    const command = `echo ${'long '.repeat(2_000)}end`
    const one = ask(command)
    desk.service.settings.setLevel(desk.service.linkedMachines()[0]!.id, 'read')
    await until(() => expect(computers.get().computers[0]).toMatchObject({ state: 'on', access: 'read' }))
    const [need] = await needsOf(transport, idOf(), SESSION)
    expect(need!.request).toMatchObject({ type: 'permission_request', input: { command }, options: OPTIONS })
    needs.answer(place(one.id), { kind: 'option', id: 'allow' }, 'Allow')
    await until(() => expect(reply(one.id)).toMatchObject({ state: 'failed', problem: expect.stringMatching(/^Not sent: .*read/i) as string }))
    expect(gate.pending).toBe(1)
  })

  it.each(['read', 'off'] as const)('an answer that is held while the access is set to %s does not count, and the page says so', async (level) => {
    const slow = createNeeds({ transport, computers, nameOf: () => 'desk', hold: 60_000 })
    const one = ask('npm test')
    slow.answer(place(one.id), { kind: 'option', id: 'allow' }, 'Allow')
    desk.service.settings.setLevel(desk.service.linkedMachines()[0]!.id, level)
    await until(() => expect(computers.get().computers[0]).toMatchObject({ state: 'on', access: level }))
    expect(slow.reply(place(one.id))).toMatchObject({ state: 'held' })
    slow.leave()
    await until(() => expect(slow.reply(place(one.id))).toMatchObject({ state: 'failed', problem: expect.stringMatching(/^Not sent: /) as string }))
    expect([answered, gate.pending]).toEqual([[], 1])
  })

  it('a Session that ended while its page is open: the chat is closed, an answer did not count, and nobody reads an inner id', async () => {
    const one = ask('npm test')
    expect(await readRequest(transport, place(one.id))).toMatchObject({ is: 'waits', request: { requestId: one.id } })
    live = false
    const read = await readRequest(transport, place(one.id))
    expect(read).toEqual({ is: 'closed' })
    expect(endOf(read, true, false)).toBe('closed')
    needs.answer(place(one.id), { kind: 'option', id: 'allow' }, 'Allow')
    await until(() => expect(reply(one.id)).toEqual({ state: 'already', words: 'Allow' }))
    expect(answered).toEqual([])
  })

  it('nothing of a computer that is forgotten stays: no answer goes out, and no word of one is kept', async () => {
    const slow = createNeeds({ transport, computers, nameOf: () => 'desk', hold: 60_000 })
    const one = question(TEXTS)
    const picks = [{ selected: [], other: 'ask the shop' }]
    slow.pick(place(one.id), picks)
    slow.answer(place(one.id), { kind: 'picks', picks }, 'ask the shop')
    await computers.forget(idOf())
    await until(() => expect([slow.reply(place(one.id)), slow.picks(place(one.id)), slow.replies().size]).toEqual([undefined, undefined, 0]))
    slow.leave()
    expect(slow.replies().size).toBe(0)
  })
})

// ---------- What a person is told, and when

type Reply = Awaited<ReturnType<Computers['call']>>
const REQUEST: OpenRequestEvent = { type: 'permission_request', requestId: 'r1', subject: 'Bash', toolName: 'Bash', toolUseId: 't1', input: { command: 'npm test' }, title: null, description: null, blockedPath: null, suggestions: [], options: OPTIONS }

describe('the four seconds and after', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const settle = (): Promise<void> => vi.advanceTimersByTimeAsync(0).then(() => undefined)
  const at: NeedPlace = { computer: 's', session: SESSION, request: 'r1' }

  function stand() {
    const calls: { channel: string; input: unknown; again: boolean; done(value: unknown): void; refuse(error: string): void; fail(error: Error): void }[] = []
    const awake: boolean[] = []
    const transport = createTransport({
      call: (_id, channel, input, again) => new Promise<Reply>((resolve, reject) => calls.push({ channel, input, again, done: (value) => resolve({ ok: true, value }), refuse: (error) => resolve({ ok: false, error }), fail: reject })),
      hear: () => () => undefined,
    })
    // What the phone says of the computer, as far as an answer looks at it.
    const listeners = new Set<() => void>()
    let links = {} as Links
    const say = (view: Partial<ComputerView> | null, over: Partial<Links> = {}): void => {
      const all = view === null ? [] : [{ id: at.computer, state: 'on', access: 'all', epoch: 1, ...view } as ComputerView]
      links = { loaded: true, error: '', found: false, removed: [], forgotten: [], nearby: [], computers: all, ...over }
      for (const listener of listeners) listener()
    }
    say({})
    const computers = { get: () => links, subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)) }
    const needs = createNeeds({ transport, computers, nameOf: () => 'Studio Mac', awake: (on) => awake.push(on) })
    /** An answer whose word got lost: the connection is gone, and the phone does not know whether it arrived. */
    const lose = async (): Promise<void> => {
      needs.answer(at, { kind: 'option', id: 'allow' }, 'Allow')
      await vi.advanceTimersByTimeAsync(HOLD_MS)
      calls.at(-1)!.done({ requests: [REQUEST] })
      await settle()
      say({ state: 'connecting' })
      calls.at(-1)!.fail(new Unanswered('The connection is closed', true))
      await settle()
    }
    return { needs, calls, transport, awake, say, lose, allow: () => needs.answer(at, { kind: 'option', id: 'allow' }, 'Allow'), names: () => calls.map(({ channel }) => channel) }
  }

  it('holds for four seconds, reads the request again, and sends then', async () => {
    const { needs, calls, awake, allow, names } = stand()
    expect(HOLD_MS).toBe(4_000)
    allow()
    expect(awake).toEqual([true])
    await vi.advanceTimersByTimeAsync(HOLD_MS - 1)
    expect([calls, needs.reply(at)?.state]).toEqual([[], 'held'])
    await vi.advanceTimersByTimeAsync(1)
    expect([names(), needs.reply(at)?.state]).toEqual([['agent.requests'], 'sending'])
    // Too late to take back.
    needs.undo(at)
    expect(needs.reply(at)?.state).toBe('sending')
    calls[0]!.done({ requests: [REQUEST] })
    await settle()
    expect(calls[1]).toMatchObject({ channel: 'agent.permission', input: { sessionId: SESSION, requestId: 'r1', decision: 'allow' }, again: false })
    expect(awake).toEqual([true])
    calls[1]!.done({ answered: true })
    await settle()
    expect([needs.reply(at), awake]).toEqual([{ state: 'sent', words: 'Allow' }, [true, false]])
  })

  it('iOS is asked for time as long as one of several is under way', () => {
    const { needs, awake, allow } = stand()
    allow()
    needs.answer({ ...at, request: 'r2' }, { kind: 'decline' }, 'Decline')
    needs.undo(at)
    // For each anew: the time of the first may be over already. The phone has one, however often it is asked (WorfyLinkModule.swift).
    expect(awake).toEqual([true, true])
    needs.undo({ ...at, request: 'r2' })
    expect(awake).toEqual([true, true, false])
  })

  it.each<[string, (call: ReturnType<typeof stand>['calls'][number]) => void, string]>([
    ['it is away', (call) => call.fail(new NotConnected('Studio Mac is not reachable')), 'Not sent: Studio Mac is not connected. Answer again once it is.'],
    ['it was lost while the request was read again', (call) => call.fail(new Unanswered('The connection is closed', true)), 'Not sent: Studio Mac is not connected. Answer again once it is.'],
    ['it refuses', (call) => call.refuse('agent.requests: the disk does not answer'), 'Not sent: the disk does not answer'],
  ])('nothing is sent when the computer cannot be asked: %s', async (_why, fails, problem) => {
    const { needs, calls, allow, names } = stand()
    allow()
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    fails(calls[0]!)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(needs.reply(at)).toEqual({ state: 'failed', words: 'Allow', problem })
    expect(names()).toEqual(['agent.requests'])
    // The person may answer again, and once the page is left its words are read.
    needs.read(at)
    expect(needs.reply(at)).toBeUndefined()
  })

  it('an answer that could not be sent for long is not sent at all: the person has gone on since', async () => {
    const { needs, calls, allow, names } = stand()
    allow()
    needs.leave()
    // iOS put the app to sleep in the middle of it.
    await vi.advanceTimersByTimeAsync(LATE_MS + 1)
    calls[0]!.done({ requests: [REQUEST] })
    await settle()
    expect(names()).toEqual(['agent.requests'])
    expect(needs.reply(at)).toEqual({ state: 'failed', words: 'Allow', problem: 'Not sent in time. It still waits for you.' })
  })

  it('one the computer did not confirm stays unknown until the computer has said what waits', async () => {
    const { needs, calls, allow, lose } = stand()
    await lose()
    const words = 'The connection was lost while your answer was on its way. The phone does not know whether it arrived, and does not send it twice.'
    expect(needs.reply(at)).toEqual({ state: 'unknown', words: 'Allow', problem: words })
    // A press meanwhile would be the second one.
    allow()
    expect(needs.reply(at)?.state).toBe('unknown')
    // Another Session of the same computer says nothing about this one.
    needs.learned({ computer: 's', session: 'live-2' }, [{ id: 'r1', request: REQUEST }])
    expect(needs.reply(at)).toMatchObject({ state: 'unknown', problem: words })
    // The page has read what waits, over the next connection.
    needs.learned({ computer: 's', session: SESSION }, [{ id: 'r1', request: REQUEST }])
    expect(needs.reply(at)).toMatchObject({ state: 'failed' })
    expect(calls).toHaveLength(2)
  })

  it('each new connection asks once for what is unknown, with no page open, until the computer has said it', async () => {
    const { needs, calls, say, lose, names } = stand()
    await lose()
    needs.answer({ ...at, request: 'r2' }, { kind: 'decline' }, 'Decline')
    needs.undo({ ...at, request: 'r2' })
    say({ state: 'away' })
    // The computer is there and has not said yet what the phone may do; with the access off it would refuse.
    say({ epoch: 2, access: null })
    say({ epoch: 2, access: 'off' })
    expect(names()).toEqual(['agent.requests', 'agent.permission'])
    say({ epoch: 3 })
    say({ epoch: 3, sleeping: true })
    expect(calls).toHaveLength(3)
    expect(calls[2]).toMatchObject({ channel: 'agent.requests', input: { sessionId: SESSION }, again: true })
    calls[2]!.fail(new NotConnected('away'))
    await settle()
    say({ epoch: 3 })
    expect([calls.length, needs.reply(at)?.state]).toEqual([3, 'unknown'])
    say({ epoch: 4 })
    calls[3]!.done({ requests: [REQUEST] })
    await settle()
    expect(needs.reply(at)).toEqual({ state: 'failed', words: 'Allow', problem: 'Studio Mac still waits: your answer did not arrive. Answer again.' })
    say({ epoch: 5 })
    expect(calls).toHaveLength(4)
  })

  it.each<[string, (call: ReturnType<typeof stand>['calls'][number]) => void]>([
    ['its request is over', (call) => call.done({ requests: [] })],
    ['its Session ended', (call) => call.refuse(`agent.requests: No live Session ${SESSION}`)],
  ])('what is unknown is asked for over the same connection too, and not again once %s', async (_why, says) => {
    const { needs, calls, say, lose } = stand()
    await lose()
    // The answer was lost, and the computer goes on where it was: `epoch` stays.
    say({})
    says(calls[2]!)
    await settle()
    expect(needs.reply(at)).toMatchObject({ state: 'unknown', problem: expect.stringMatching(/^It does not wait any more/) as string })
    say({ epoch: 2 })
    expect(calls).toHaveLength(3)
  })

  it('an answer of the computer in a form this app does not know leaves it unknown too', async () => {
    const { needs, calls, allow } = stand()
    allow()
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done({ requests: [REQUEST] })
    await settle()
    calls[1]!.done({ taken: 'yes' })
    await settle()
    expect(needs.reply(at)?.state).toBe('unknown')
  })

  it('a page that reads what waits, or is left, changes nothing of an answer that is held, on its way or there', async () => {
    const { needs, calls, allow } = stand()
    const looks = (): string | undefined => {
      needs.learned(at, [{ id: 'r1', request: REQUEST }])
      needs.read(at)
      return needs.reply(at)?.state
    }
    allow()
    expect(looks()).toBe('held')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    expect(looks()).toBe('sending')
    calls[0]!.done({ requests: [REQUEST] })
    await settle()
    calls[1]!.done({ answered: true })
    await settle()
    expect(looks()).toBe('sent')
  })

  it('one the computer refuses says why', async () => {
    const { needs, calls, allow } = stand()
    allow()
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done({ requests: [REQUEST] })
    await settle()
    calls[1]!.refuse('agent.permission: This request does not offer "allow"')
    await settle()
    expect(needs.reply(at)).toEqual({ state: 'failed', words: 'Allow', problem: 'Not sent: This request does not offer "allow"' })
  })

  it('what is picked and typed stays until it is sent', async () => {
    const { needs, calls } = stand()
    const picks = [{ selected: [], other: 'both' }]
    needs.pick(at, picks)
    expect(needs.picks(at)).toBe(picks)
    needs.answer(at, { kind: 'picks', picks }, 'both')
    needs.undo(at)
    expect(needs.picks(at)).toBe(picks)
    needs.answer(at, { kind: 'picks', picks }, 'both')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done({ requests: [REQUEST] })
    await settle()
    calls[1]!.done({ answered: true })
    await settle()
    expect(needs.picks(at)).toBeUndefined()
  })

  it('what was typed goes too when somebody else was faster', async () => {
    const { needs, calls } = stand()
    const picks = [{ selected: [], other: 'ask the shop' }]
    needs.pick(at, picks)
    needs.answer(at, { kind: 'picks', picks }, 'ask the shop')
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done({ requests: [] })
    await settle()
    expect([needs.reply(at)?.state, needs.picks(at)]).toEqual(['already', undefined])
    // Nothing was answered here, and the page reads that the request is over.
    const next = { ...at, request: 'r2' }
    needs.pick(next, picks)
    needs.learned(at, [{ id: 'r2', request: null }])
    expect(needs.picks(next)).toBe(picks)
    needs.learned(at, [])
    expect(needs.picks(next)).toBeUndefined()
  })

  it('a computer the phone is not linked with any more takes its answers along, and only then', async () => {
    const { needs, calls, awake, say, allow } = stand()
    needs.pick({ ...at, request: 'r2' }, [{ selected: [], other: 'both' }])
    allow()
    // The Keychain is not read yet, or cannot be; an app that is back asks the person first.
    say(null, { loaded: false })
    say(null, { error: 'The Keychain cannot be read' })
    say(null, { found: true })
    expect([needs.replies().size, needs.picks({ ...at, request: 'r2' })]).toEqual([1, [{ selected: [], other: 'both' }]])
    say(null)
    expect([needs.replies().size, needs.picks({ ...at, request: 'r2' })]).toEqual([0, undefined])
    expect(awake).toEqual([true, false])
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    expect(calls).toEqual([])

    // One that is on its way leaves nothing behind either, and is not sent any more.
    say({})
    allow()
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    say(null)
    calls[0]!.done({ requests: [REQUEST] })
    await settle()
    expect([calls.length, needs.replies().size, awake]).toEqual([1, 0, [true, false, true, false]])
  })

  it('a Session that ends between the two calls does not wait any more, and its id is not shown', async () => {
    const { needs, calls, allow } = stand()
    allow()
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    calls[0]!.done({ requests: [REQUEST] })
    await settle()
    calls[1]!.refuse(`agent.permission: No live Session ${SESSION}`)
    await settle()
    expect(needs.reply(at)).toEqual({ state: 'already', words: 'Allow' })
  })

  it('a Session that closes right now says so with another id of its own: the chat is closed all the same', async () => {
    const { calls, transport } = stand()
    const read = readRequest(transport, at)
    calls[0]!.refuse('agent.requests: Session 7c1f is closed')
    expect(await read).toEqual({ is: 'closed' })
  })

  it('a request is over when the newest list has it no more and the computer refuses to read it', async () => {
    const { calls, transport } = stand()
    const read = readRequest(transport, at)
    calls[0]!.refuse('agent.requests: the disk does not answer')
    const refused = await read
    expect(refused).toEqual({ is: 'refused', problem: 'the disk does not answer' })
    expect([endOf(refused, false, false), endOf(refused, true, false), endOf(refused, false, true)]).toEqual(['over', null, null])
    const away = readRequest(transport, at)
    calls[1]!.fail(new NotConnected('Studio Mac is not reachable'))
    // The list says nothing of what waits beyond its most: only the computer can.
    expect(endOf(await away, false, false)).toBeNull()
    const over = readRequest(transport, at)
    calls[2]!.done({ requests: [] })
    expect(endOf(await over, true, false)).toBe('over')
  })

  it('a request of a newer worfy is there without its content, and takes none of the others along', async () => {
    const { calls } = stand()
    const transport = createTransport({ call: () => Promise.resolve({ ok: true, value: { requests: [{ type: 'signature_request', requestId: 'r9' }, { type: 'nothing' }, REQUEST] } }), hear: () => () => undefined })
    expect(await needsOf(transport, 's', SESSION)).toEqual([{ id: 'r9', request: null }, { id: 'r1', request: REQUEST }])
    expect(calls).toEqual([])
  })
})

describe('what a thing that waits is', () => {
  const ask = (over: object): HomeAsk => ({ known: true, id: 'a', verb: 'Answer', kind: 'session-question', title: '', text: '', since: null, target: { kind: 'session', sessionId: SESSION }, answerHere: true, sent: null, ...over }) as HomeAsk
  it.each<[string, HomeAsk, object]>([
    ['a permission', ask({ kind: 'permission', target: { kind: 'session', sessionId: SESSION, requestId: 'r1' } }), { kind: 'request', session: SESSION, request: 'r1' }],
    ['a question', ask({ target: { kind: 'session', sessionId: SESSION, requestId: 'q1' } }), { kind: 'request', session: SESSION, request: 'q1' }],
    ['a poll has no request', ask({ answerHere: false }), { kind: 'poll' }],
    ['a Session in an error', ask({ kind: 'session-error', verb: 'Resume' }), { kind: 'resume' }],
    ['a Ticket', ask({ kind: 'ticket', target: { kind: 'ticket', epic: 'returns', num: 3 } }), { kind: 'ticket' }],
    ['one of a newer worfy', { known: false, id: 'a', title: '', text: '', since: null }, { kind: 'other' }],
  ])('%s', (_what, one, what) => {
    expect(waitsOn(one)).toEqual(what)
  })
})

describe('a long command', () => {
  it('is cut into pieces a phone can draw, and loses nothing', () => {
    const lines = Array.from({ length: 300 }, (_, n) => `line ${n} ${'x'.repeat(n)}`).join('\n')
    const cut = pieces(lines)
    expect(cut.join('\n')).toBe(lines)
    expect(Math.max(...cut.map((piece) => piece.length))).toBeLessThanOrEqual(2_000)
    // One endless line, with a letter of two halves right at the edge.
    const long = `${'y'.repeat(1_999)}\u{1f9ea}${'z'.repeat(3_000)}`
    expect(pieces(long).join('')).toBe(long)
    // It throws for half a letter.
    expect(() => pieces(long).map(encodeURIComponent)).not.toThrow()
    expect(pieces('')).toEqual([''])
  })

  it('shows its first five pieces, says how much is left, and then all of it', () => {
    const text = `${'x'.repeat(10_000)}end`
    expect(shownOf(text, false)).toEqual({ some: Array.from({ length: 5 }, () => 'x'.repeat(2_000)), left: 3 })
    expect(shownOf(text, true).some.join('')).toBe(text)
    expect(shownOf(text, true).left).toBe(0)
    expect(shownOf('x'.repeat(10_000), false).left).toBe(0)
  })
})
