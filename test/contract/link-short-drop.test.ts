// A short drop of the link (worfy-polish ticket 190): Machine A shows Projects of Machine B, the
// connection breaks off and comes back within continueWithinMs. A window of A loads again when the
// epoch of B changes (src/renderer/projects/useProjects.ts), so the epoch must stay; and it may stay
// only while nothing the window subscribed to on B is lost: B keeps the client of the connection and
// A gets every event of the gap, once and in order. A longer drop starts a new epoch, as it always did.
// Two link services in one process (test/contract/link-bench.ts), 127.0.0.1 only.
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { z } from 'zod'
import { ClientHolders, ClientRegistry, type Client } from '../../src/main/clients'
import { defineHandler, emit, type HandlerModule } from '../../src/main/ipc/index'
import { LinkConnection } from '../../src/main/link/connection'
import { KEPT_EVENTS_BYTES } from '../../src/main/link/event-stream'
import { frameSchema, helloMessage, type Frame } from '../../src/main/link/messages'
import { RemoteCalls, RENEWED_WRITES, type RemoteEvent } from '../../src/main/link/remote-calls'
import { stopLink, wireAppLink, type AppLink } from '../../src/main/link/service'
import { browserFramesWatch, browserScreen } from '../../src/shared/ipc/browser'
import { definitionOf, eventChannel, invokeChannel, IPC_CHANNEL_PREFIX } from '../../src/shared/ipc/channels'
import { terminalInput } from '../../src/shared/ipc/terminal'
import { ms } from '../time-scale'
import { LinkBench, type BenchMachine, type BenchOptions } from './link-bench'

// Test-only channels of B.
export const dropWatch = invokeChannel('drop.watch', z.void(), z.object({ client: z.string() }), 'project', 'read')
export const dropSlowRead = invokeChannel('drop.slowRead', z.void(), z.object({ run: z.number() }), 'project', 'read')
export const dropSlowWrite = invokeChannel('drop.slowWrite', z.void(), z.object({ run: z.number() }), 'project', 'write')
export const dropTicked = eventChannel('drop.ticked', z.object({ n: z.number(), text: z.string().optional() }), 'project', 'read')

declare module '../../src/shared/ipc/channels' {
  interface IpcContract {
    'drop.watch': typeof dropWatch
    'drop.slowRead': typeof dropSlowRead
    'drop.slowWrite': typeof dropSlowWrite
    'drop.ticked': typeof dropTicked
  }
}

/** Who watches on B, by client id, as a hub keeps its subscribers (src/main/clients.ts). */
let watching: Map<string, Client>
let holders: ClientHolders
/** B's clients without a window: what a broadcast of B goes to. */
let clients: ClientRegistry
/** Every run of a slow handler of B; `answer` ends it. */
let slow: { channel: string; answer: () => void }[]
/** What was typed into B's Terminal. */
let typed: string[]

const testModule: HandlerModule = [
  defineHandler(dropWatch, (_input, { event }) => {
    const client = event.sender as unknown as Client
    if (holders.hold(client)) watching.set(String(client.id), client)
    return { client: String(client.id) }
  }),
  defineHandler(terminalInput, ({ data }) => {
    if (data === 'refused') throw new Error('no such Terminal')
    typed.push(data)
    // What the drop leaves without an answer.
    if (data === 'held') return new Promise<never>(() => undefined)
  }),
  ...[browserScreen, browserFramesWatch].map((channel) =>
    defineHandler(channel, () => new Promise<Record<string, never>>((resolve) => slow.push({ channel: channel.name, answer: () => resolve({}) }))),
  ),
  ...[dropSlowRead, dropSlowWrite].map((channel) =>
    defineHandler(channel, () => {
      const run = slow.length + 1
      return new Promise<{ run: number }>((resolve) => slow.push({ channel: channel.name, answer: () => resolve({ run }) }))
    }),
  ),
]

let bench: LinkBench
const links: AppLink[] = []

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const link of links.splice(0)) await stopLink(link)
  expect(bench?.leakedSecrets() ?? []).toEqual([])
  await bench?.close()
})

interface Pair {
  a: BenchMachine
  b: BenchMachine
  aId: string
  bId: string
  calls: RemoteCalls
  heard: RemoteEvent[]
}

/** A and B linked; B shares its Projects with A in full; A follows B's events. Not connected yet. */
async function pairOf({ callsWithinMs, ...options }: Pick<BenchOptions, 'continueWithinMs' | 'pingIntervalMs'> & { callsWithinMs?: number } = {}): Promise<Pair> {
  watching = new Map()
  holders = new ClientHolders((id) => watching.delete(String(id)))
  slow = []
  typed = []
  // Only B shares its Projects: A's side of a connection makes no client.
  clients = new ClientRegistry(() => [])
  bench = new LinkBench({
    ...options,
    ipcModules: { './drop.ts': () => Promise.resolve(testModule) },
    addClient: (client) => clients.add(client),
  })
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta')
  await bench.link(a, b)
  const aId = a.service.machine.id
  b.service.settings.set({ projectsAccess: true, machines: { [aId]: 'all' } })
  const within = callsWithinMs ?? options.continueWithinMs
  const calls = new RemoteCalls(a.service, within === undefined ? {} : { continueWithinMs: within })
  new RemoteCalls(b.service)
  const heard: RemoteEvent[] = []
  calls.on('event', (event) => heard.push(event))
  return { a, b, aId, bId: b.service.machine.id, calls, heard }
}

const infoOf = ({ calls, bId }: Pair) => {
  const info = calls.machines().find((machine) => machine.id === bId)
  if (info === undefined) throw new Error('B is not linked')
  return info
}

const until = (check: () => boolean): Promise<void> => vi.waitFor(() => expect(check()).toBe(true), { timeout: ms(5_000), interval: 5 })
const pause = (time: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, time))

/** Connects A to B and subscribes a window of A there; the client B holds. */
async function connected(pair: Pair): Promise<string> {
  if (!pair.a.service.isConnected(pair.bId)) await pair.a.service.connect(pair.bId)
  await until(() => infoOf(pair).sharing === 'yes' && pair.a.service.announced(pair.bId) !== undefined && pair.b.service.announced(pair.aId) !== undefined)
  return watch(pair)
}

async function watch({ calls, bId }: Pair): Promise<string> {
  const answer = await calls.call(bId, 'drop.watch', undefined)
  if (!answer.ok) throw new Error(answer.error)
  return (answer.value as { client: string }).client
}

/** B tells its subscribers; the ones away included. */
function tick(n: number, text?: string): void {
  for (const client of watching.values()) emit(client, dropTicked, text === undefined ? { n } : { n, text })
}
const ticks = ({ heard }: Pair): number[] => heard.map((event) => (event.payload as { n: number }).n)

/** Cuts A's end of the connection the calls use, and waits until B knows. */
async function cut(pair: Pair): Promise<void> {
  const closed = closing(pair)
  pair.a.service.connectionTo(pair.bId)?.terminate()
  await closed
  await gone(pair)
}
/** As cut(), with no wait that polls: vi.waitFor moves fake timers on with each look. */
async function cutByEvents({ a, b, bId }: Pair): Promise<void> {
  const closed = [a, b].map(({ service }) => new Promise<void>((resolve) => service.once('disconnected', () => resolve())))
  a.service.connectionTo(bId)?.terminate()
  await Promise.all(closed)
}
/** The connection the calls use has told its close: a socket that is closing is not open any more, and its calls have no answer yet. */
const closing = ({ a, bId }: Pair): Promise<void> => new Promise((resolve) => void (a.service.connectionTo(bId)?.once('close', () => resolve()) ?? resolve()))
const gone = (pair: Pair): Promise<void> => until(() => !pair.b.service.isConnected(pair.aId) && !pair.a.service.isConnected(pair.bId))

/** A gives up the connection the calls use, and no packet of that reaches B. */
function giveUp(pair: Pair): void {
  ;(pair.a.service.connectionTo(pair.bId) as unknown as { finish(code: number): void }).finish(1006)
}

const type = ({ calls, bId }: Pair, data: string, options: { gone?: () => boolean } = {}) =>
  calls.call(bId, terminalInput.name, { projectId: 'p', nodeId: 't', data }, options)

/** Whether `answer` comes without waiting for anything: a frame, a timer, a connection. */
const atOnce = (answer: Promise<unknown>): Promise<boolean> => Promise.race([answer.then(() => true), new Promise<boolean>((resolve) => setImmediate(() => resolve(false)))])

describe('a drop shorter than continueWithinMs', () => {
  it('over the link as the app runs it, with both sides dialling again: the epoch stays, B keeps the client, and the events of the gap come once, in order', async () => {
    const pair = await pairOf()
    const wire = (machine: BenchMachine): void => void links.push(wireAppLink(machine.service, { bonjour: false, retry: { firstDelayMs: 40, maxDelayMs: 40 } }))
    wire(pair.a)
    wire(pair.b)
    await until(() => pair.a.service.isConnected(pair.bId))
    const client = await connected(pair)
    tick(1)
    await until(() => pair.heard.length === 1)
    const { epoch } = infoOf(pair)
    const epochs = new Set<number>()
    let offline = false
    pair.calls.on('changed', () => {
      const info = infoOf(pair)
      epochs.add(info.epoch)
      offline ||= !info.online
    })
    while (pair.a.service.isConnected(pair.bId)) pair.a.service.connectionTo(pair.bId)?.terminate()
    await until(() => offline)
    tick(2)
    await until(() => infoOf(pair).online)
    tick(3)
    await until(() => pair.heard.length >= 3)
    expect(await watch(pair)).toBe(client)
    await pause(100)
    expect(ticks(pair)).toEqual([1, 2, 3])
    expect([...epochs]).toEqual([epoch])
    expect([...watching.keys()]).toEqual([client])
  })

  it('an event that was on its way when the connection broke off comes over the next one', async () => {
    const pair = await pairOf()
    await connected(pair)
    const { epoch } = infoOf(pair)
    tick(1)
    tick(2)
    // In the same turn: neither event has been read by A.
    await cut(pair)
    expect(pair.heard).toEqual([])
    await pair.a.service.connect(pair.bId)
    tick(3)
    await until(() => pair.heard.length >= 3)
    expect(ticks(pair)).toEqual([1, 2, 3])
    expect(infoOf(pair).epoch).toBe(epoch)
  })

  it('several drops in a row: nothing is lost or repeated', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    for (let n = 1; n <= 9; n += 3) {
      tick(n)
      await cut(pair)
      tick(n + 1)
      await pair.a.service.connect(pair.bId)
      await until(() => pair.heard.length >= n + 1)
      tick(n + 2)
      await until(() => pair.heard.length >= n + 2)
    }
    expect(ticks(pair)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(infoOf(pair).epoch).toBe(epoch)
    expect([...watching.keys()]).toEqual([client])
  })

  it('a connection that breaks off while it takes over: the next one goes on from the same place', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    tick(1)
    const opened = new Promise<void>((resolve) => pair.a.service.once('connected', () => resolve()))
    void pair.a.service.connect(pair.bId).catch(() => undefined)
    await opened
    await cut(pair)
    tick(2)
    await pair.a.service.connect(pair.bId)
    await until(() => pair.heard.length >= 2)
    await pause(50)
    expect(ticks(pair)).toEqual([1, 2])
    expect(infoOf(pair).epoch).toBe(epoch)
    expect([...watching.keys()]).toEqual([client])
  })

  it('B that has not noticed the drop yet hands its client over and closes the old connection', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    const ofB = pair.b.service.connectionTo(pair.aId)
    giveUp(pair)
    expect(ofB?.isOpen).toBe(true)
    tick(1)
    await pair.a.service.connect(pair.bId)
    tick(2)
    await until(() => pair.heard.length >= 2)
    expect(ticks(pair)).toEqual([1, 2])
    await until(() => ofB?.isOpen === false)
    expect(infoOf(pair).epoch).toBe(epoch)
    expect([...watching.keys()]).toEqual([client])
    // The client goes with its new connection now: a second drop keeps it as well.
    await cut(pair)
    await pair.a.service.connect(pair.bId)
    expect(await watch(pair)).toBe(client)
  })
})

describe('the client that went on', () => {
  it.each(['cut', 'given up'])('outlives the time a drop may take, with its subscriptions; the connection was %s', async (how) => {
    const withinMs = ms(1_500)
    const pair = await pairOf({ continueWithinMs: withinMs })
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    const ofB = pair.b.service.connectionTo(pair.aId)!
    const close = vi.spyOn(ofB, 'close')
    const terminate = vi.spyOn(ofB, 'terminate')
    if (how === 'cut') await cut(pair)
    else giveUp(pair)
    await pair.a.service.connect(pair.bId)
    expect(await watch(pair)).toBe(client)
    // Closed with a handshake: a close frame of A that is on its way, with its code, still counts.
    if (how === 'given up') expect(close).toHaveBeenCalledWith(1000, expect.any(String))
    expect(terminate).not.toHaveBeenCalled()
    await until(() => !ofB.isOpen)
    await pause(withinMs + 200)
    tick(1)
    await until(() => pair.heard.length === 1)
    expect([...watching.keys()]).toEqual([client])
    expect(infoOf(pair).epoch).toBe(epoch)
  })

  it('has the whole time again in a second drop', async () => {
    const withinMs = ms(1_500)
    const pair = await pairOf({ continueWithinMs: withinMs })
    const client = await connected(pair)
    // The time a drop may take goes by hand on both sides: a machine that stands still for a second does not use it up.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await cutByEvents(pair)
    await pair.a.service.connect(pair.bId)
    expect(await watch(pair)).toBe(client)
    vi.advanceTimersByTime(withinMs / 2)
    await cutByEvents(pair)
    // Past the time of the first drop, within that of the second.
    vi.advanceTimersByTime(withinMs / 2 + 50)
    await pair.a.service.connect(pair.bId)
    expect(await watch(pair)).toBe(client)
  })

  it('gets what is pushed to it before, in and after the drop, in order, and the sender hears each is out once', async () => {
    const pair = await pairOf()
    const id = await connected(pair)
    const client = watching.get(id)
    if (client?.deliver === undefined) throw new Error('B has no client that delivers')
    const outs: number[] = []
    const push = (n: number): boolean => client.deliver!(`${IPC_CHANNEL_PREFIX}${dropTicked.name}`, { n }, () => outs.push(n))
    expect(push(1)).toBe(true)
    await until(() => pair.heard.length === 1)
    await cut(pair)
    expect(push(2)).toBe(true)
    await pair.a.service.connect(pair.bId)
    await until(() => pair.heard.length === 2)
    expect(push(3)).toBe(true)
    await until(() => pair.heard.length === 3 && outs.length === 3)
    expect(ticks(pair)).toEqual([1, 2, 3])
    expect(outs).toEqual([1, 2, 3])
  })
})

describe('a broadcast while B is asked to go on', () => {
  it('comes once: B has a client of the old connection and one of the new, and the one of the new is left out', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    // B has taken the connection by the time A has; what A asks over it is still on its way.
    const opened = new Promise<number>((resolve) =>
      pair.a.service.once('connected', () => {
        resolve(clients.list().length)
        clients.broadcast((target) => emit(target, dropTicked, { n: 1 }))
      }),
    )
    await pair.a.service.connect(pair.bId)
    expect(await opened).toBe(2)
    expect(await watch(pair)).toBe(client)
    clients.broadcast((target) => emit(target, dropTicked, { n: 2 }))
    await until(() => pair.heard.length >= 2)
    await pause(50)
    expect(ticks(pair)).toEqual([1, 2])
    expect(infoOf(pair).epoch).toBe(epoch)
  })
})

describe('calls around a short drop', () => {
  it('a call made while the Machine is away waits for it', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    await cut(pair)
    const answer = watch(pair)
    await pause(50)
    await pair.a.service.connect(pair.bId)
    expect(await answer).toBe(client)
  })

  it('a read the drop left without an answer is asked again, and the epoch stays', async () => {
    const pair = await pairOf()
    await connected(pair)
    const { epoch } = infoOf(pair)
    const read = pair.calls.call(pair.bId, 'drop.slowRead', undefined)
    await until(() => slow.length === 1)
    await cut(pair)
    await pair.a.service.connect(pair.bId)
    await until(() => slow.length === 2)
    for (const run of slow) run.answer()
    expect(await read).toEqual({ ok: true, value: { run: 2 } })
    expect(infoOf(pair).epoch).toBe(epoch)
  })

  it('it is asked again once, not after every drop', async () => {
    const pair = await pairOf()
    await connected(pair)
    const read = pair.calls.call(pair.bId, 'drop.slowRead', undefined)
    await until(() => slow.length === 1)
    await cut(pair)
    await pair.a.service.connect(pair.bId)
    await until(() => slow.length === 2)
    await cut(pair)
    expect(await atOnce(read)).toBe(true)
    expect(await read).toEqual({ ok: false, error: 'drop.slowRead: beta is unreachable' })
    await pair.a.service.connect(pair.bId)
    expect(slow).toHaveLength(2)
  })

  it('it is asked again also when B went on before the old connection closed: "Change address…"', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    const before = pair.a.service.connectionTo(pair.bId)
    const read = pair.calls.call(pair.bId, 'drop.slowRead', undefined)
    await until(() => slow.length === 1)
    // The old connection closes only after B went on over the new one.
    const opened = new Promise<void>((resolve) => pair.calls.on('changed', () => void (pair.a.service.connectionTo(pair.bId) !== before && resolve())))
    const close = vi.spyOn(before!, 'close').mockImplementation(() => {
      // As a close whose handshake is on its way: not open any more, and the calls have no answer yet.
      Object.defineProperty(before, 'isOpen', { value: false })
    })
    await pair.a.service.setAddress(pair.bId, { host: '127.0.0.1', port: bench.portOf(pair.b) })
    expect(close).toHaveBeenCalled()
    await opened
    expect(await watch(pair)).toBe(client)
    before!.terminate()
    await until(() => slow.length === 2)
    for (const run of slow) run.answer()
    expect(await read).toEqual({ ok: true, value: { run: 2 } })
    expect(infoOf(pair).epoch).toBe(epoch)
  })

  it('a call made while the Machine stays away waits, answers "unreachable" once the time is over, and the next one answers so at once', async () => {
    const away = await pairOf()
    await connected(away)
    await cut(away)
    expect(await atOnce(watch(away).catch(() => undefined))).toBe(false)
    await bench.close()

    const pair = await pairOf({ continueWithinMs: 50 })
    await connected(pair)
    await cut(pair)
    expect(await pair.calls.call(pair.bId, 'drop.watch', undefined)).toEqual({ ok: false, error: 'drop.watch: beta is unreachable' })
    const next = pair.calls.call(pair.bId, 'drop.watch', undefined)
    expect(await atOnce(next)).toBe(true)
    expect(await next).toEqual({ ok: false, error: 'drop.watch: beta is unreachable' })
  })

  it('the time runs out although the clock of the Machine was set back in the drop, and main stays free', async () => {
    const pair = await pairOf({ callsWithinMs: 100 })
    await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    const real = Date.now.bind(Date)
    vi.spyOn(Date, 'now').mockImplementation(() => real() - 3_600_000)
    expect(await pair.calls.call(pair.bId, 'drop.watch', undefined)).toEqual({ ok: false, error: 'drop.watch: beta is unreachable' })
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
  })

  it('a waiting call ends at once when the time ran out while B was asked and the link drops again', async () => {
    const callsWithinMs = ms(1_000)
    const pair = await pairOf({ callsWithinMs })
    await connected(pair)
    await cut(pair)
    vi.spyOn(pair.a.service, 'continueOver').mockReturnValue(new Promise(() => undefined))
    await pair.a.service.connect(pair.bId)
    const answer = pair.calls.call(pair.bId, 'drop.watch', undefined)
    // Later than the timer of the drop, which is older and shorter.
    await pause(callsWithinMs + 50)
    expect(await atOnce(answer)).toBe(false)
    await cut(pair)
    expect(await atOnce(answer)).toBe(true)
    expect(await answer).toEqual({ ok: false, error: 'drop.watch: beta is unreachable' })
  })

  it('a waiting call ends when the Machine is unlinked', async () => {
    const pair = await pairOf()
    await connected(pair)
    await cut(pair)
    const answer = pair.calls.call(pair.bId, 'drop.watch', undefined)
    expect(await atOnce(answer)).toBe(false)
    pair.a.service.revoke(pair.bId)
    expect(await atOnce(answer)).toBe(true)
    expect(await answer).toEqual({ ok: false, error: 'drop.watch: beta is unreachable' })
  })
})

describe('writes around a short drop', () => {
  it('first made while the Machine is away: they wait and run in their order, and the epoch stays', async () => {
    const pair = await pairOf()
    await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    const answers = [type(pair, 'l'), type(pair, 's'), type(pair, '\r')]
    expect(await atOnce(Promise.race(answers))).toBe(false)
    await pair.a.service.connect(pair.bId)
    expect(await Promise.all(answers)).toMatchObject([{ ok: true }, { ok: true }, { ok: true }])
    expect(typed).toEqual(['l', 's', '\r'])
    expect(infoOf(pair).epoch).toBe(epoch)
  })

  it('one of a window that has gone meanwhile does not run', async () => {
    const pair = await pairOf()
    await connected(pair)
    await cut(pair)
    let closed = false
    const answers = [type(pair, 'a', { gone: () => closed }), type(pair, 'b')]
    closed = true
    await pair.a.service.connect(pair.bId)
    expect(await Promise.all(answers)).toMatchObject([{ ok: false, error: 'terminal.input: the window is gone' }, { ok: true }])
    expect(typed).toEqual(['b'])
  })

  it('a Terminal: a key the drop left without an answer starts a new epoch, and what is typed in the drop does not run', async () => {
    const pair = await pairOf()
    await connected(pair)
    const { epoch } = infoOf(pair)
    expect(await type(pair, 'rm -rf build')).toMatchObject({ ok: true })
    const lost = type(pair, '/cache')
    await cut(pair)
    const unreachable = { ok: false, error: 'terminal.input: beta is unreachable' }
    expect(await lost).toEqual(unreachable)
    const enter = type(pair, '\r')
    expect(await atOnce(enter)).toBe(true)
    expect(await enter).toEqual(unreachable)
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
    expect(await watch(pair)).not.toBe(undefined)
    expect(typed[0]).toBe('rm -rf build')
    expect(typed).not.toContain('\r')
  })

  it('a read left without an answer in such a drop answers "unreachable" too', async () => {
    const pair = await pairOf()
    await connected(pair)
    const read = pair.calls.call(pair.bId, 'drop.slowRead', undefined)
    const write = pair.calls.call(pair.bId, 'drop.slowWrite', undefined)
    await until(() => slow.length === 2)
    await cut(pair)
    expect(await Promise.all([read, write])).toEqual([
      { ok: false, error: 'drop.slowRead: beta is unreachable' },
      { ok: false, error: 'drop.slowWrite: beta is unreachable' },
    ])
  })

  it('a write that was answered late, after its time, counts as one without an answer', async () => {
    const pair = await pairOf()
    await connected(pair)
    const { epoch } = infoOf(pair)
    const connection = pair.a.service.connectionTo(pair.bId)!
    const call = connection.call.bind(connection)
    vi.spyOn(connection, 'call').mockImplementation((channel, input) => call(channel, input, 20))
    expect(await pair.calls.call(pair.bId, 'drop.slowWrite', undefined)).toEqual({ ok: false, error: 'drop.slowWrite: beta did not answer in time' })
    await cut(pair)
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
  })

  it.each(['{ok:true}', '{ok:false}'])('a write that was answered %s leaves nothing behind: a drop after it keeps the epoch', async (answer) => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    expect(await type(pair, answer === '{ok:true}' ? 'x' : 'refused')).toMatchObject({ ok: answer === '{ok:true}' })
    await cut(pair)
    await pair.a.service.connect(pair.bId)
    expect(await watch(pair)).toBe(client)
    expect(infoOf(pair).epoch).toBe(epoch)
  })

  it('one answered late, within its time, leaves nothing behind either', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    const write = pair.calls.call(pair.bId, 'drop.slowWrite', undefined)
    await until(() => slow.length === 1)
    slow[0]?.answer()
    expect(await write).toMatchObject({ ok: true })
    await cut(pair)
    await pair.a.service.connect(pair.bId)
    expect(await watch(pair)).toBe(client)
    expect(infoOf(pair).epoch).toBe(epoch)
  })
})

describe('the writes an idle Canvas repeats', () => {
  /** Nobody answers a ping from here on: the first side whose ping is due cuts the connection. */
  async function missAPong(pair: Pair): Promise<void> {
    const closed = closing(pair)
    const silent = vi.spyOn(WebSocket.prototype, 'pong').mockImplementation(() => undefined)
    await closed
    await gone(pair)
    silent.mockRestore()
  }

  const screen = { projectId: 'p', visible: [], zoom: 1, screen: 's' }
  const frames = { projectId: 'p', nodeId: 'n', screen: 's', watch: true }

  it.each([
    ['browser.screen', screen],
    ['browser.frames.watch', frames],
  ])('a missed pong with %s on its way: the write answers "unreachable", is not repeated, and the epoch stays', async (channel, input) => {
    const pair = await pairOf({ pingIntervalMs: ms(1_000) })
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    const lost = pair.calls.call(pair.bId, channel, input)
    await until(() => slow.length === 1)
    await missAPong(pair)
    expect(await lost).toEqual({ ok: false, error: `${channel}: beta is unreachable` })
    await pair.a.service.connect(pair.bId)
    expect(await watch(pair)).toBe(client)
    expect(infoOf(pair).epoch).toBe(epoch)
    expect(slow).toHaveLength(1)
    // The window says it again.
    const again = pair.calls.call(pair.bId, channel, input)
    await until(() => slow.length === 2)
    slow[1]?.answer()
    expect(await again).toEqual({ ok: true, value: {} })
  })

  it('a missed pong with them and a key of a Terminal on their way: a new epoch', async () => {
    const pair = await pairOf({ pingIntervalMs: ms(1_000) })
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    const lost = [pair.calls.call(pair.bId, 'browser.screen', screen), type(pair, 'held')]
    await until(() => slow.length === 1 && typed.length === 1)
    await missAPong(pair)
    expect(await Promise.all(lost)).toMatchObject([{ ok: false }, { ok: false }])
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
    expect(await watch(pair)).not.toBe(client)
  })

  it('a key of a Terminal lost beside one of them that was answered: a new epoch all the same', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    const key = type(pair, 'held')
    const told = pair.calls.call(pair.bId, 'browser.screen', screen)
    await until(() => slow.length === 1 && typed.length === 1)
    slow[0]?.answer()
    expect(await told).toEqual({ ok: true, value: {} })
    await cut(pair)
    expect(await key).toMatchObject({ ok: false })
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
    expect(await watch(pair)).not.toBe(client)
  })

  it.each(RENEWED_WRITES)('%s is a write', (channel) => {
    expect(definitionOf(channel)).toMatchObject({ kind: 'invoke', access: 'project', use: 'write' })
  })
})

describe('what starts a new epoch, as before', () => {
  it('a drop longer than continueWithinMs: B lets go of the client, and the windows start afresh', async () => {
    const pair = await pairOf({ continueWithinMs: 100 })
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    await until(() => watching.size === 0)
    // A's own time is over as well.
    expect(await pair.calls.call(pair.bId, 'drop.watch', undefined)).toMatchObject({ ok: false })
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
    expect(infoOf(pair).online).toBe(true)
    expect(await watch(pair)).not.toBe(client)
  })

  it('a drop too long for A alone: A does not ask B to go on', async () => {
    const pair = await pairOf({ callsWithinMs: 50 })
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    // Answers once the time is over.
    expect(await pair.calls.call(pair.bId, 'drop.watch', undefined)).toMatchObject({ ok: false })
    expect([...watching.keys()]).toEqual([client])
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
  })

  it.each(['asked and answered no', 'not asked'])('what came over a connection while another carried the calls does not come again later; B was %s', async (how) => {
    const pair = await pairOf()
    await connected(pair)
    await pair.b.service.connect(pair.aId)
    expect(clients.list()).toHaveLength(2)
    const { epoch } = infoOf(pair)
    for (const n of [1, 2]) clients.broadcast((client) => emit(client, dropTicked, { n }))
    await until(() => pair.heard.length === 2)
    const first = pair.a.service.connectionTo(pair.bId)
    if (how === 'not asked') void pair.calls.call(pair.bId, 'drop.slowWrite', undefined)
    // More than B keeps, to the client of the first connection alone, and none of it reaches A.
    else for (let n = 0; n < 5; n += 1) tick(90 + n, 'x'.repeat(KEPT_EVENTS_BYTES / 4))
    first?.terminate()
    await until(() => infoOf(pair).epoch !== epoch)
    const fresh = infoOf(pair).epoch
    await watch(pair)
    await cut(pair)
    await pair.a.service.connect(pair.bId)
    clients.broadcast((client) => emit(client, dropTicked, { n: 3 }))
    await until(() => ticks(pair).includes(3))
    expect(ticks(pair)).toEqual([1, 2, 3])
    expect(infoOf(pair).epoch).toBe(fresh)
  })

  it('B that started again in between', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    const address = { host: '127.0.0.1', port: bench.portOf(pair.b) }
    await bench.restart(pair.b)
    new RemoteCalls(pair.b.service)
    expect(watching.size).toBe(0)
    await pair.a.service.connect(pair.bId, address)
    await until(() => infoOf(pair).epoch !== epoch)
    expect(await watch(pair)).not.toBe(client)
  })

  it(`more than ${KEPT_EVENTS_BYTES} bytes of events in the gap: B keeps no more, and says it cannot go on`, async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    const text = 'x'.repeat(KEPT_EVENTS_BYTES / 4)
    for (let n = 1; n <= 5; n += 1) tick(n, text)
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
    expect(await watch(pair)).not.toBe(client)
    expect([...watching.keys()]).not.toContain(client)
    expect(ticks(pair)).toEqual([])
  })

  it('the access level changed and changed back in the gap: the subscriptions went with the client', async () => {
    const pair = await pairOf()
    await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    pair.b.service.settings.setLevel(pair.aId, 'off')
    expect(watching.size).toBe(0)
    pair.b.service.settings.setLevel(pair.aId, 'all')
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
  })

  it('the level changed and changed back on a connection that broke off before A heard of it', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    pair.b.service.settings.setLevel(pair.aId, 'read')
    pair.b.service.settings.setLevel(pair.aId, 'all')
    await cut(pair)
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
    expect([...watching.keys()]).not.toContain(client)
  })

  it.each(['away', 'connected'])('another Machine that knows the stream cannot go on with the client of A, which is %s', async (where) => {
    const pair = await pairOf()
    const client = await connected(pair)
    const c = await bench.machine('gamma')
    await bench.link(c, pair.b)
    pair.b.service.settings.setLevel(c.service.machine.id, 'all')
    const ofA = pair.a.service.connectionTo(pair.bId)
    const stream = ofA === undefined ? undefined : pair.a.service.streamOf(ofA)
    if (stream === undefined) throw new Error('B named no stream')
    if (where === 'away') await cut(pair)
    await c.service.connect(pair.bId)
    const connection = c.service.connectionTo(pair.bId)
    if (connection === undefined) throw new Error('gamma is not connected')
    expect(await c.service.continueOver(connection, stream, 0)).toBe(false)
    expect([...watching.keys()]).toEqual([client])
    if (where === 'connected') {
      tick(1)
      await until(() => pair.heard.length === 1)
      expect(pair.a.service.connectionTo(pair.bId)).toBe(ofA)
    }
  })

  it('an input of link.continue that is none: no, and nothing happens to the client', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const connection = pair.a.service.connectionTo(pair.bId)!
    const stream = pair.a.service.streamOf(connection)
    for (const input of [undefined, null, 'x', {}, { stream }, { received: 0 }, { stream: '', received: 0 }, { stream: 7, received: 0 }, { stream: 'x'.repeat(101), received: 0 }, { stream, received: -1 }, { stream, received: 0.5 }, { stream, received: '0' }, { stream, received: 999 }, { stream, received: 0 }, { stream: 'none', received: 0 }]) {
      expect([input, await connection.call('link.continue', input)]).toEqual([input, { ok: true, value: false }])
    }
    expect([...watching.keys()]).toEqual([client])
    tick(1)
    await until(() => pair.heard.length === 1)
  })
})

describe('a Machine that is let go of', () => {
  it('is let go of at once when B forgets it while it is away', async () => {
    const pair = await pairOf()
    await connected(pair)
    await cut(pair)
    expect(watching.size).toBe(1)
    pair.b.service.revoke(pair.aId)
    expect(watching.size).toBe(0)
  })

  it.each(['away', 'connected'])('B forgets it while it is %s, and its access level cannot be cleared', async (where) => {
    const pair = await pairOf()
    await connected(pair)
    if (where === 'away') await cut(pair)
    expect(watching.size).toBe(1)
    const setLevel = vi.spyOn(pair.b.service.settings, 'setLevel').mockImplementation(() => {
      throw new Error('the disk is full')
    })
    pair.b.service.revoke(pair.aId)
    expect(setLevel).toHaveBeenCalled()
    expect(watching.size).toBe(0)
  })

  it('B stops while the Machine is away', async () => {
    const pair = await pairOf()
    await connected(pair)
    await cut(pair)
    expect(watching.size).toBe(1)
    await pair.b.service.stop()
    expect(watching.size).toBe(0)
  })
})

describe('an older build on the other side', () => {
  /** `machine` says `hello` as a build before this ticket does: without `stream`. */
  function older(machine: BenchMachine): void {
    const send = LinkConnection.prototype.send
    vi.spyOn(LinkConnection.prototype, 'send').mockImplementation(function (this: LinkConnection, frame: Frame) {
      const payload = frame.t === 'msg' && frame.name === helloMessage.name ? { ...(frame.payload as Record<string, unknown>) } : undefined
      if (frame.t !== 'msg' || payload?.id !== machine.service.machine.id) return send.call(this, frame)
      delete payload.stream
      send.call(this, { ...frame, payload })
    })
  }

  it('B is older: a new epoch at once, and a call made in the gap does not wait', async () => {
    const pair = await pairOf()
    older(pair.b)
    await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    const answer = pair.calls.call(pair.bId, 'drop.watch', undefined)
    expect(await atOnce(answer)).toBe(true)
    expect(await answer).toEqual({ ok: false, error: 'drop.watch: beta is unreachable' })
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
  })

  it('A is older: B lets go of its client with the connection', async () => {
    const pair = await pairOf()
    older(pair.a)
    await connected(pair)
    await cut(pair)
    expect(watching.size).toBe(0)
  })

  it('the fields of this ticket are dropped by the schemas of a build before it', () => {
    // As src/main/link/messages.ts declared them before this ticket.
    const oldEvent = z.discriminatedUnion('t', [z.object({ t: z.literal('event'), channel: z.string().min(1).max(200), payload: z.unknown().optional() })])
    expect(oldEvent.parse({ t: 'event', channel: 'drop.ticked', payload: { n: 1 }, s: 'stream', n: 4 })).toEqual({ t: 'event', channel: 'drop.ticked', payload: { n: 1 } })
    const oldHello = z.object({ id: z.uuid(), name: z.string(), protocol: z.number(), build: z.string(), port: z.number().nullable(), accepts: z.array(z.string()).optional() })
    const hello = { id: randomUUID(), name: 'beta', protocol: 3, build: '0.4.0+x', port: 4000 }
    expect(oldHello.parse({ ...hello, stream: 'stream' })).toEqual(hello)
  })

  it('a stream in `hello` this build cannot read is dropped and the rest counts; an event with a bad stream or number is no frame', () => {
    const hello = { id: randomUUID(), name: 'beta', protocol: 3, build: '0.4.0+x', port: 4000 }
    expect(helloMessage.schema.parse({ ...hello, stream: 'x'.repeat(100) }).stream).toHaveLength(100)
    for (const stream of ['', 'x'.repeat(101), 7, null, {}]) expect(helloMessage.schema.parse({ ...hello, stream })).toEqual({ ...hello, platform: undefined, stream: undefined })
    const event = { t: 'event', channel: 'drop.ticked', payload: { n: 1 } }
    expect(frameSchema.safeParse({ ...event, s: 'x'.repeat(100), n: 1 }).success).toBe(true)
    for (const bad of [{ s: '' }, { s: 'x'.repeat(101) }, { s: 7 }, { s: null }, { n: 0 }, { n: -1 }, { n: 1.5 }, { n: '1' }, { n: null }]) {
      expect([bad, frameSchema.safeParse({ ...event, s: 'x', n: 1, ...bad }).success]).toEqual([bad, false])
    }
  })
})

describe('why a connection ended', () => {
  /** A WebSocket for LinkConnection; the test sends its pongs and its close. */
  const fakeSocket = () => {
    const socket = Object.assign(new EventEmitter(), {
      OPEN: 1,
      readyState: 1,
      send: () => undefined,
      ping: () => undefined,
      close: () => undefined,
      terminate: () => void socket.emit('close', 1006),
    })
    return socket
  }
  const endOf = (socket: ReturnType<typeof fakeSocket>, pingIntervalMs = 15_000) => {
    const ends: [number, string][] = []
    const connection = new LinkConnection(socket as never, randomUUID(), 'in', { pingIntervalMs, warn: () => undefined })
    connection.on('close', (code, why) => ends.push([code, why]))
    return { connection, ends }
  }

  it('a missed pong, and how long it was waited for', () => {
    vi.useFakeTimers()
    const socket = fakeSocket()
    const { ends } = endOf(socket)
    vi.advanceTimersByTime(15_000)
    socket.emit('pong')
    vi.advanceTimersByTime(15_000)
    expect(ends).toEqual([])
    vi.advanceTimersByTime(15_000)
    expect(ends).toEqual([[1006, 'no answer to a ping for 15.0 s']])
  })

  it('a missed pong of a check after a change of network', () => {
    vi.useFakeTimers()
    const { connection, ends } = endOf(fakeSocket())
    connection.checkNow(3_000)
    vi.advanceTimersByTime(3_000)
    expect(ends).toEqual([[1006, 'no answer to a ping for 3.0 s']])
  })

  it('the other side closed it, with a code or without a word', () => {
    const closed = fakeSocket()
    const first = endOf(closed)
    closed.emit('close', 1001)
    expect(first.ends).toEqual([[1001, 'closed by the other side, code 1001']])
    const gone = fakeSocket()
    const second = endOf(gone)
    gone.emit('close', 1006)
    expect(second.ends).toEqual([[1006, 'closed by the other side without a close frame, code 1006']])
  })

  it('an error of the socket: its code alone, never its message', () => {
    const socket = fakeSocket()
    const { ends } = endOf(socket)
    socket.emit('error', Object.assign(new Error('read ECONNRESET 192.168.0.7:4000'), { code: 'ECONNRESET' }))
    socket.emit('close', 1006)
    expect(ends).toEqual([[1006, 'socket error ECONNRESET, code 1006']])
    const odd = fakeSocket()
    const other = endOf(odd)
    odd.emit('error', Object.assign(new Error('x'), { code: '192.168.0.7:4000' }))
    odd.emit('close', 1006)
    expect(other.ends).toEqual([[1006, 'socket error, code 1006']])
  })

  it('this side closed or cut it', () => {
    const closed = fakeSocket()
    const first = endOf(closed)
    first.connection.close(4003, 'revoked')
    closed.emit('close', 4003)
    expect(first.ends).toEqual([[4003, 'closed by this Machine, code 4003']])
    const second = endOf(fakeSocket())
    second.connection.terminate()
    expect(second.ends).toEqual([[1006, 'cut by this Machine']])
  })

  it('a real peer that stops answering pings', async () => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0, autoPong: false })
    await new Promise<void>((resolve) => server.once('listening', () => resolve()))
    const ws = new WebSocket(`ws://127.0.0.1:${(server.address() as { port: number }).port}`)
    await new Promise((resolve) => ws.once('open', resolve))
    const connection = new LinkConnection(ws, randomUUID(), 'out', { pingIntervalMs: 60, warn: () => undefined })
    const why = await new Promise<string>((resolve) => connection.once('close', (_code, reason) => resolve(reason)))
    expect(why).toMatch(/^no answer to a ping for \d+\.\d s$/)
    server.close()
  })

  it('is in the line of the journal, on both sides', async () => {
    const pair = await pairOf()
    await pair.a.service.connect(pair.bId)
    for (const machine of [pair.a, pair.b]) links.push(wireAppLink(machine.service, { bonjour: false, retry: { firstDelayMs: 60_000, maxDelayMs: 60_000 } }))
    await pause(100)
    while (pair.a.service.isConnected(pair.bId)) pair.a.service.connectionTo(pair.bId)?.terminate()
    const line = (id: string, name: string): string | undefined => bench.captured.find((text) => text.startsWith(`[link] Machine ${id} (${name}) is disconnected`))
    await until(() => line(pair.aId, 'alpha') !== undefined && line(pair.bId, 'beta') !== undefined)
    expect(line(pair.bId, 'beta')).toBe(`[link] Machine ${pair.bId} (beta) is disconnected: cut by this Machine`)
    expect(line(pair.aId, 'alpha')).toMatch(/ is disconnected: (closed by the other side without a close frame|socket error [A-Z]+), code 1006$/)
  })
})
