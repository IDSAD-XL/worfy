// The Projects of the linked computers on the phone (src/data/home.ts). First against real link services of worfy with stand-ins
// of the app's parts (test/home-parts.ts), two computers at once: a drop, a change, an access taken away, Remove and Forget, and
// what the file holds. Then the order of what comes, which a real connection never mixes up, over a transport that does.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Client, ClientRegistry } from '../../src/main/clients'
import { emit } from '../../src/main/ipc/index'
import { homeHandlers } from '../../src/main/ipc/home'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { PushScheduler } from '../../src/main/push/scheduler'
import { homeWatchShown } from '../../src/shared/home/read'
import { homePushed, type HomeProject } from '../../src/shared/ipc/home'
import { type BenchMachine, LinkBench } from '../../test/contract/link-bench'
import { doneTicket, HomeStandIn } from '../../test/home-parts'
import { removeTestTree } from '../../test/remove'
import { ms } from '../../test/time-scale'
import { createHome, type Homes, type HomeStore, NO_HOME } from '../src/data/home'
import { type Computers, type ComputerView, createComputers, type Links, NotConnected } from '../src/link/computers'
import { type Waits, WAITS } from '../src/link/connection'
import { ContractError, createTransport, type Transport } from '../src/link/transport'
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

/** A computer with worfy on it, and what the app there has. */
interface Desk {
  stand: HomeStandIn
  machine: BenchMachine
  bench: LinkBench
  /** Its clients: the phone, once it is there. */
  clients: Client[]
}
let dir: string
let desks: Desk[]
let stops: (() => void)[]
let wire: NodeWire

async function computer(label: string): Promise<Desk> {
  const stand = new HomeStandIn(join(dir, label))
  const push = new PushScheduler()
  stops.push(() => push.dispose())
  const clients: Client[] = []
  const registry = new ClientRegistry(() => [])
  const bench = new LinkBench({
    ipcModules: { './home.ts': () => Promise.resolve(homeHandlers(push, () => stand.parts())) },
    addClient: (client) => (clients.push(client), registry.add(client)),
  })
  const machine = await bench.machine(label, { platform: 'mac' })
  machine.service.settings.set({ projectsAccess: true })
  new RemoteCalls(machine.service)
  const desk = { stand, machine, bench, clients }
  desks.push(desk)
  return desk
}
const idOf = ({ machine }: Desk): string => machine.service.machine.id
const allow = (desk: Desk, level: 'off' | 'read' | 'all'): void => void desk.machine.service.settings.setLevel(desk.machine.service.linkedMachines()[0]!.id, level)

/** The app over `wire`. */
async function app(waits: Partial<Waits> = {}): Promise<{ computers: Computers; home: HomeStore }> {
  const computers = createComputers(wire, { build: '1.0.0', waits: { ...WAITS, retry: 20, longest: 100, ...waits } })
  const home = createHome({ computers, transport: createTransport(computers), wire, waits: { retry: 50, save: 20 } })
  computers.front(true)
  const stop = home.start()
  stops.push(() => {
    stop()
    computers.front(false)
    wire.stop()
  })
  await computers.start()
  return { computers, home }
}
async function link(computers: Computers, desk: Desk, level: 'read' | 'all' = 'read'): Promise<void> {
  const code = await desk.bench.codeOf(desk.machine)
  expect(await computers.pair(`127.0.0.1:${desk.bench.portOf(desk.machine)}`, code)).toBe('')
  await until(() => expect(computers.get().computers.find(({ id }) => id === idOf(desk))).toMatchObject({ state: 'on', access: 'off' }))
  allow(desk, level)
}
/** What the phone has: of each computer its Projects by name, or null. */
const shown = (home: HomeStore): Record<string, unknown> => Object.fromEntries([...home.get()].map(([id, { projects, fresh }]) => [desks.find((desk) => idOf(desk) === id)?.machine.label ?? id, { fresh, names: projects?.map(({ name }) => name) ?? null }]))
const written = (): string => wire.files.get('home.json') ?? ''

beforeEach(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-phone-home-')))
  desks = []
  stops = []
  wire = await nodeWire()
})
afterEach(async () => {
  for (const stop of stops) stop()
  const leaked = desks.flatMap(({ bench }) => bench.leakedSecrets())
  for (const { bench } of [...desks].reverse()) await bench.close()
  removeTestTree(dir)
  expect(leaked).toEqual([])
})

describe('the Projects of two computers', () => {
  it('are both there; one that goes stays as it was and is read anew once it is back; a change that does not fit is not guessed at', async () => {
    const [desk, attic] = [await computer('desk'), await computer('attic')]
    desk.stand.add('returns-shop')
    desk.stand.add('lantern')
    attic.stand.add('paper-boat')
    const { computers, home } = await app({ short: 50 })
    await link(computers, desk)
    await link(computers, attic, 'all')
    await until(() => expect(shown(home)).toEqual({ desk: { fresh: true, names: ['returns-shop', 'lantern'] }, attic: { fresh: true, names: ['paper-boat'] } }))

    // Only what changed comes, and the Project that did not is the same object: its row is not drawn again.
    const still = home.get().get(idOf(desk))!.projects![1]
    desk.stand.tickets('returns-shop', [doneTicket('returns', 9, 'Ninth', desk.stand.now)])
    await until(() => expect(home.get().get(idOf(desk))!.projects![0]!.finished.map(({ title }) => title)).toEqual(['Ninth']))
    expect(home.get().get(idOf(desk))!.projects![1]).toBe(still)

    // A change since an answer the phone does not have. Joined blindly, it would leave one Project, twice.
    const [phone] = desk.clients
    emit(phone!, homePushed, { version: Number.MAX_SAFE_INTEGER, since: 5, patch: { projects: [1, 1] } })
    desk.stand.add('tide-table')
    desk.stand.projectList.tell()
    await until(() => expect(shown(home)).toMatchObject({ desk: { fresh: true, names: ['returns-shop', 'lantern', 'tide-table'] } }))

    // The attic goes: its list stays, and it is said to be old. The desk goes on.
    await attic.machine.service.stop()
    await until(() => expect(computers.get().computers.find(({ id }) => id === idOf(attic))?.state).toBe('away'))
    expect(shown(home)).toMatchObject({ attic: { fresh: false, names: ['paper-boat'] }, desk: { fresh: true } })
    attic.stand.add('orchard')
    await attic.bench.restart(attic.machine)
    new RemoteCalls(attic.machine.service)
    wire.sees([{ id: idOf(attic), name: 'attic', address: `127.0.0.1:${attic.bench.portOf(attic.machine)}`, protocol: 3 }])
    await until(() => expect(shown(home)).toMatchObject({ attic: { fresh: true, names: ['paper-boat', 'orchard'] } }))
  })

  it('a short drop asks for nothing again, and loses no change', async () => {
    const desk = await computer('desk')
    desk.stand.add('lantern')
    const { computers, home } = await app()
    await link(computers, desk)
    await until(() => expect(shown(home)).toMatchObject({ desk: { fresh: true } }))
    const { epoch } = computers.get().computers[0]!
    const fresh: unknown[] = []
    home.subscribe(() => fresh.push(home.get().get(idOf(desk))?.fresh))
    wire.cut()
    desk.stand.add('orchard')
    desk.stand.projectList.tell()
    // It may be back sooner than anybody looks.
    await until(() => expect(fresh).toContain(false))
    await until(() => expect(shown(home)).toEqual({ desk: { fresh: true, names: ['lantern', 'orchard'] } }))
    expect(computers.get().computers[0]!.epoch).toBe(epoch)
  })
})

describe('what the phone keeps', () => {
  it('is the last list, for an app that starts without the computer; a line of a chat is not in it', async () => {
    const desk = await computer('desk')
    const { nodeId } = desk.stand.addSized('usual', 1).chats[0]!
    const { computers, home } = await app()
    await link(computers, desk)
    await until(() => expect(home.get().get(idOf(desk))?.projects?.[0]?.live).toHaveLength(3))
    const { sessionId } = desk.stand.projects[0]!.chats[0]!
    desk.stand.event(sessionId!, { type: 'text', text: 'The refund goes to the card', messageId: 'm1', parentToolUseId: null, synthetic: false, at: desk.stand.now })
    await until(() => expect(home.get().get(idOf(desk))!.projects![0]!.live.find((chat) => chat.nodeId === nodeId)!.now).toBe('The refund goes to the card'))
    await home.save()
    const { projects } = home.get().get(idOf(desk))!
    expect(written()).toContain(projects![0]!.asks[0]!.text)
    expect(written()).not.toContain('The refund goes to the card')

    // iOS ended the app, and there is no network.
    for (const stop of stops.splice(0)) stop()
    wire = await nodeWire(wire)
    wire.offline = true
    const later = await app()
    await until(() => expect(later.home.get().get(idOf(desk))?.projects).toHaveLength(1))
    const [kept] = later.home.get().get(idOf(desk))!.projects!
    expect(later.home.get().get(idOf(desk))!.fresh).toBe(false)
    expect({ ...kept, live: kept!.live.map(({ title, state }) => [title, state]), orchestrator: null }).toEqual({ ...projects![0], live: projects![0]!.live.map(({ title, state }) => [title, state]), orchestrator: null })
    expect(kept!.live.map(({ now }) => now)).toEqual([null, null, null])
  })

  it.each<[string, (desk: Desk, computers: Computers) => unknown]>([
    ['the computer removed this phone', (desk) => desk.machine.service.revoke(desk.machine.service.linkedMachines()[0]!.id)],
    ['the person forgot the computer', (desk, computers) => computers.forget(idOf(desk))],
    ['the access there is off', (desk) => allow(desk, 'off')],
  ])('goes from memory and file: %s', async (_why, act) => {
    const [desk, attic] = [await computer('desk'), await computer('attic')]
    desk.stand.add('lantern')
    attic.stand.add('paper-boat')
    const { computers, home } = await app()
    await link(computers, desk)
    await link(computers, attic)
    await until(() => expect([written().includes('lantern'), written().includes('paper-boat')]).toEqual([true, true]))
    await act(desk, computers)
    await until(() => expect(shown(home)).toEqual({ attic: { fresh: true, names: ['paper-boat'] } }))
    await until(() => expect([written().includes('lantern'), written().includes('paper-boat')]).toEqual([false, true]))
  })

  it('goes also when the phone hears of it at its next start', async () => {
    const desk = await computer('desk')
    desk.stand.add('lantern')
    const { computers, home } = await app()
    await link(computers, desk)
    await until(() => expect(written()).toContain('lantern'))
    for (const stop of stops.splice(0)) stop()
    await until(() => expect(shown(home)).toMatchObject({ desk: {} }))
    await desk.machine.service.revoke(desk.machine.service.linkedMachines()[0]!.id)
    wire = await nodeWire(wire)
    const later = await app()
    await until(() => expect(later.computers.get().removed).toHaveLength(1))
    await until(() => expect([shown(later.home), wire.files.has('home.json')]).toEqual([{}, false]))
  })

  it('comes back with the access: Off, then Read only', async () => {
    const desk = await computer('desk')
    desk.stand.add('lantern')
    const { computers, home } = await app()
    await link(computers, desk)
    await until(() => expect(shown(home)).toMatchObject({ desk: { fresh: true } }))
    allow(desk, 'off')
    await until(() => expect(shown(home)).toEqual({}))
    allow(desk, 'read')
    await until(() => expect(shown(home)).toEqual({ desk: { fresh: true, names: ['lantern'] } }))
  })
})

// ---------- The order of what comes

const ID = '11111111-1111-4111-8111-111111111111'
const project = (id: string, over: Partial<HomeProject> = {}): HomeProject => ({ id, name: id, path: '/home/user/shop', paused: false, at: 5, asks: [], asksMore: 0, asksRead: true, counts: { review: 0, accept: 0, waits: 0 }, run: null, orchestrator: null, live: [], finished: [], results: [], next: [], ...over })
const whole = (version: number, ...names: string[]) => ({ version, result: { ok: true, value: { projects: names.map((name) => project(name)) } } })
const patch = (version: number, since: number, ...projects: (number | HomeProject)[]) => ({ version, since, patch: { projects } })

/** One computer whose answers and events the test gives by hand. */
function stand(view: Partial<ComputerView> = {}, files = new Map<string, string>(), write: (name: string, text: string | null) => Promise<void> = async (name, text) => void (text === null ? files.delete(name) : files.set(name, text))) {
  let links: Links = { loaded: true, error: '', found: false, removed: [], forgotten: [], nearby: [], computers: [{ id: ID, name: 'Studio Mac', state: 'on', slow: false, justLost: false, why: '', access: 'read', sleeping: false, lastSeen: 1, address: '', build: '1', nearby: false, epoch: 1, ...view }] }
  const listeners = new Set<() => void>()
  const calls: { done(answer: object): void; fail(error: Error): void }[] = []
  const hears = new Set<(payload: never) => void>()
  const transport = {
    call: () => new Promise((resolve, reject) => calls.push({ done: (answer) => resolve(homeWatchShown.output.parse(answer)), fail: reject })),
    on: (_id: string, _channel: unknown, heard: (payload: never) => void) => (hears.add(heard), () => hears.delete(heard)),
  } as unknown as Transport
  const home = createHome({ computers: { get: () => links, subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)) }, transport, wire: { read: async (name) => files.get(name) ?? null, write }, waits: { retry: 1_000, save: 1_000 } })
  stops.push(home.start())
  return {
    home,
    calls,
    hears,
    files,
    say: (event: object) => hears.forEach((heard) => heard(event as never)),
    links(next: Partial<Links>, computer: Partial<ComputerView> | null = {}): void {
      links = { ...links, ...next, computers: computer === null ? [] : links.computers.map((one) => ({ ...one, ...computer })) }
      for (const listener of [...listeners]) listener()
    },
    names: () => home.get().get(ID)?.projects?.map(({ name }) => name) ?? null,
    of: () => home.get().get(ID) ?? NO_HOME,
  }
}
const settle = (): Promise<void> => vi.advanceTimersByTimeAsync(0).then(() => undefined)

describe('answers and events', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('events that overtake the answer are gone through after it, and an older one is dropped', async () => {
    const one = stand()
    one.say(patch(12, 11, 0, project('orchard')))
    one.say(patch(11, 10, 0))
    one.calls[0]!.done(whole(11, 'lantern'))
    await settle()
    expect(one.names()).toEqual(['lantern', 'orchard'])
    one.say(whole(9, 'old'))
    one.say(patch(12, 11, 0))
    expect(one.names()).toEqual(['lantern', 'orchard'])
    expect(one.calls).toHaveLength(1)
  })

  it('one that changes an answer the phone does not have has the list asked for whole; the late one before it changes nothing', async () => {
    const one = stand()
    one.calls[0]!.done(whole(1, 'lantern'))
    await settle()
    one.say(patch(3, 2, 0, 1, project('tide-table')))
    expect(one.names()).toEqual(['lantern'])
    expect(one.calls).toHaveLength(2)
    one.say(patch(2, 1, 0, project('orchard')))
    one.calls[1]!.done(whole(3, 'lantern', 'orchard', 'tide-table'))
    await settle()
    expect(one.names()).toEqual(['lantern', 'orchard', 'tide-table'])
    one.say(patch(4, 3, 2))
    expect(one.names()).toEqual(['tide-table'])
    expect(one.calls).toHaveLength(2)
  })

  it('a place that is not in the list has it asked for whole', async () => {
    const one = stand()
    one.calls[0]!.done(whole(1, 'lantern'))
    await settle()
    one.say(patch(2, 1, 7))
    expect(one.names()).toEqual(['lantern'])
    expect(one.calls).toHaveLength(2)
  })

  it('a new epoch is read anew, also with lower versions, and an answer to the one before is nobody\u2019s', async () => {
    const one = stand()
    one.links({}, { epoch: 2 })
    expect(one.calls).toHaveLength(2)
    expect(one.hears.size).toBe(1)
    one.calls[1]!.done(whole(3, 'orchard'))
    await settle()
    one.calls[0]!.done(whole(900, 'lantern'))
    await settle()
    expect(one.names()).toEqual(['orchard'])
    one.links({}, { epoch: 3 })
    // What was read stays until the next list is there.
    expect(one.names()).toEqual(['orchard'])
    one.calls[2]!.done(whole(1, 'lantern'))
    await settle()
    expect(one.names()).toEqual(['lantern'])
  })

  it('waits for the word on the access', async () => {
    const one = stand({ access: null })
    expect(one.calls).toHaveLength(0)
    one.links({}, { access: 'all' })
    expect(one.calls).toHaveLength(1)
  })

  it('says why there is no list: an older worfy and another form are not asked again over this connection', async () => {
    const one = stand()
    one.calls[0]!.fail(new Error('not open to Linked machines'))
    await settle()
    expect(one.of()).toEqual({ projects: null, fresh: false, at: null, problem: 'worfy on Studio Mac is older than this app. Update it to see its Projects here' })
    one.links({}, {})
    await vi.advanceTimersByTimeAsync(600_000)
    expect(one.calls).toHaveLength(1)
    // It was updated.
    one.links({}, { epoch: 2 })
    one.calls[1]!.fail(new ContractError('x'))
    await settle()
    expect(one.of().problem).toBe('The app and worfy on Studio Mac do not understand each other. Update both')
    one.links({}, { epoch: 3 })
    one.calls[2]!.done(whole(1, 'lantern'))
    await settle()
    expect(one.of()).toMatchObject({ fresh: true, problem: '' })
  })

  it('asks again after another failure, later each time, and at once with a new connection', async () => {
    const one = stand()
    one.calls[0]!.fail(new Error('the disk is full'))
    await settle()
    expect(one.of().problem).toBe('Studio Mac does not give its list: the disk is full. The phone asks again')
    one.links({}, {})
    await vi.advanceTimersByTimeAsync(999)
    expect(one.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(one.calls).toHaveLength(2)
    one.calls[1]!.fail(new Error('the disk is full'))
    await vi.advanceTimersByTimeAsync(1_999)
    expect(one.calls).toHaveLength(2)
    one.links({}, { epoch: 2 })
    expect(one.calls).toHaveLength(3)
    // The timer of before asks nothing more.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(one.calls).toHaveLength(3)
  })

  it('a connection that went during the call says nothing of the list, and the next one asks', async () => {
    const one = stand()
    one.links({}, { state: 'connecting' })
    one.calls[0]!.fail(new NotConnected('Studio Mac is not reachable'))
    await settle()
    expect(one.of().problem).toBe('')
    one.links({}, { state: 'on' })
    expect(one.calls).toHaveLength(2)
  })

  it('a computer that could not read its Projects says why, and its next list takes the words away', async () => {
    const one = stand()
    one.calls[0]!.done({ version: 1, result: { ok: false, error: 'the disk is full' } })
    await settle()
    expect(one.of()).toMatchObject({ fresh: false, problem: 'Studio Mac could not read its Projects: the disk is full' })
    // A short drop does not make it a list.
    one.links({}, { state: 'connecting' })
    one.links({}, { state: 'on' })
    expect(one.of()).toMatchObject({ fresh: false })
    one.say(whole(2, 'lantern'))
    expect(one.of()).toMatchObject({ fresh: true, problem: '' })
  })

  it('a list is of the time until which it was the newest: until the computer was last heard, or could not read a new one', async () => {
    vi.setSystemTime(1_000)
    const one = stand()
    one.calls[0]!.done(whole(1, 'lantern'))
    await settle()
    // Nothing changed there for a while.
    vi.setSystemTime(50_000)
    one.links({}, { state: 'connecting', lastSeen: 40_000 })
    expect(one.of()).toMatchObject({ fresh: false, at: 40_000 })
    one.links({}, { state: 'on', lastSeen: 60_000, epoch: 2 })
    expect(one.of()).toMatchObject({ fresh: false, at: 40_000 })
    one.calls[1]!.done(whole(1, 'lantern'))
    await settle()
    vi.setSystemTime(70_000)
    one.say({ version: 2, result: { ok: false, error: 'the disk is full' } })
    expect(one.of()).toMatchObject({ fresh: false, at: 70_000 })
    vi.setSystemTime(80_000)
    one.say({ version: 3, result: { ok: false, error: 'the disk is full' } })
    expect(one.of()).toMatchObject({ at: 70_000 })
  })

  it('a list read under the access of before is an old one until the next answer', async () => {
    const one = stand()
    one.calls[0]!.done(whole(1, 'lantern'))
    await settle()
    one.links({}, { access: 'all', epoch: 2 })
    expect(one.of()).toMatchObject({ fresh: false, problem: '', projects: [{ name: 'lantern' }] })
  })
})

describe('the file', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const KEPT = JSON.stringify({ [ID]: { projects: [project('kept')] } })

  it('is read once, and does not undo what came meanwhile', async () => {
    const files = new Map([['home.json', KEPT]])
    const away = stand({ state: 'away' }, files)
    await settle()
    // The app of before wrote no time.
    expect(away.of()).toMatchObject({ fresh: false, at: null, projects: [{ name: 'kept' }] })
    const timed = stand({ state: 'away' }, new Map([['home.json', JSON.stringify({ [ID]: { projects: [project('kept')], at: 9 } })]]))
    await settle()
    expect(timed.of()).toMatchObject({ at: 9, projects: [{ name: 'kept' }] })
    const on = stand({}, files)
    on.calls[0]!.done(whole(1, 'lantern'))
    await settle()
    expect(on.names()).toEqual(['lantern'])
  })

  it.each([['not json', '{'], ['of another form', '[1]'], ['with a Project that has no id', JSON.stringify({ [ID]: { projects: [{ name: 'x' }] } })]])('that is %s is as none', async (_what, text) => {
    const one = stand({ state: 'away' }, new Map([['home.json', text]]))
    await settle()
    expect(one.of()).toEqual(NO_HOME)
  })

  it('keeps an Ask of a newer worfy as it was shown', async () => {
    const one = stand()
    const strange = { id: 'budget:1', verb: 'Decide', kind: 'budget', title: 'Budget', text: 'Raise it?', since: 3 }
    one.calls[0]!.done({ version: 1, result: { ok: true, value: { projects: [{ ...project('lantern'), asks: [strange] }] } } })
    await settle()
    await one.home.save()
    const later = stand({ state: 'away' }, one.files)
    await settle()
    expect(later.of().projects![0]!.asks).toEqual([{ known: false, id: 'budget:1', title: 'Budget', text: 'Raise it?', since: 3 }])
  })

  it('stays as it is while the Keychain cannot be read, or the person has not said whether to go on', async () => {
    for (const links of [{ error: 'The Keychain of the phone cannot be read' }, { found: true }, { loaded: false }]) {
      const one = stand({ state: 'away' }, new Map([['home.json', KEPT]]))
      one.links(links, null)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(one.files.get('home.json')).toBe(KEPT)
      one.links({ loaded: true, error: '', found: false }, null)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(one.files.has('home.json')).toBe(false)
    }
  })

  it('is written a while after a change and at once when the app leaves, and again after it could not be', async () => {
    const texts: (string | null)[] = []
    let full = true
    const one = stand({}, new Map(), async (_name, text) => {
      if (full) throw new Error('the phone is locked')
      texts.push(text)
    })
    one.calls[0]!.done(whole(1, 'lantern'))
    await settle()
    await one.home.save()
    full = false
    await vi.advanceTimersByTimeAsync(1_000)
    expect(texts).toHaveLength(1)
    // Nothing new there: only until when it was so is written, once the app leaves or the computer goes.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(texts).toHaveLength(1)
    await one.home.save()
    one.links({}, { state: 'away', lastSeen: 7 })
    await vi.advanceTimersByTimeAsync(60_000)
    await one.home.save()
    const at = Date.now() - 60_000
    expect(texts.map((text) => (JSON.parse(text!) as Record<string, { at: number }>)[ID]!.at)).toEqual([at - 60_000, at, 7])
    one.links({}, { state: 'on', epoch: 2 })
    one.calls[1]!.done(whole(2, 'orchard'))
    await settle()
    await one.home.save()
    expect(texts.at(-1)).toContain('orchard')
    // Without waiting for anything.
    one.links({}, { access: 'off' })
    await settle()
    expect(texts.at(-1)).toBeNull()
  })
})

/** What a screen is given: a new map for each change, so that React sees it. */
it('tells its listeners of each change with another map', async () => {
  vi.useFakeTimers()
  try {
    const one = stand()
    const seen: Homes[] = []
    one.home.subscribe(() => seen.push(one.home.get()))
    one.calls[0]!.done(whole(1, 'lantern'))
    await settle()
    one.say(patch(2, 1, 0, project('orchard')))
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen.length).toBeGreaterThan(1)
  } finally {
    vi.useRealTimers()
  }
})
