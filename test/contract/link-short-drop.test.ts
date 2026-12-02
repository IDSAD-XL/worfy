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
import { helloMessage, type Frame } from '../../src/main/link/messages'
import { RemoteCalls, type RemoteEvent } from '../../src/main/link/remote-calls'
import { stopLink, wireAppLink, type AppLink } from '../../src/main/link/service'
import { eventChannel, invokeChannel } from '../../src/shared/ipc/channels'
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

const testModule: HandlerModule = [
  defineHandler(dropWatch, (_input, { event }) => {
    const client = event.sender as unknown as Client
    if (holders.hold(client)) watching.set(String(client.id), client)
    return { client: String(client.id) }
  }),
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
async function pairOf(options: Pick<BenchOptions, 'continueWithinMs' | 'pingIntervalMs'> = {}): Promise<Pair> {
  watching = new Map()
  holders = new ClientHolders((id) => watching.delete(String(id)))
  slow = []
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
  const calls = new RemoteCalls(a.service, options.continueWithinMs === undefined ? {} : { continueWithinMs: options.continueWithinMs })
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
  pair.a.service.connectionTo(pair.bId)?.terminate()
  await until(() => !pair.b.service.isConnected(pair.aId) && !pair.a.service.isConnected(pair.bId))
}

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

  it('B that has not noticed the drop yet hands its client over and cuts the old connection', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    const ofB = pair.b.service.connectionTo(pair.aId)
    // A gives its connection up, and no packet of that reaches B.
    ;(pair.a.service.connectionTo(pair.bId) as unknown as { finish(code: number): void }).finish(1006)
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

  it('a read the drop left without an answer is asked again; a write is not, it answers "unreachable"', async () => {
    const pair = await pairOf()
    await connected(pair)
    const read = pair.calls.call(pair.bId, 'drop.slowRead', undefined)
    const write = pair.calls.call(pair.bId, 'drop.slowWrite', undefined)
    await until(() => slow.length === 2)
    await cut(pair)
    expect(await write).toEqual({ ok: false, error: 'drop.slowWrite: beta is unreachable' })
    await pair.a.service.connect(pair.bId)
    await until(() => slow.length === 3)
    for (const run of slow) run.answer()
    expect(await read).toEqual({ ok: true, value: { run: 3 } })
    expect(slow.map((run) => run.channel)).toEqual(['drop.slowRead', 'drop.slowWrite', 'drop.slowRead'])
  })

  it('a call made while the Machine stays away answers "unreachable" once the time is over', async () => {
    const pair = await pairOf({ continueWithinMs: 1_000 })
    await connected(pair)
    await cut(pair)
    const started = performance.now()
    expect(await pair.calls.call(pair.bId, 'drop.watch', undefined)).toEqual({ ok: false, error: 'drop.watch: beta is unreachable' })
    expect(performance.now() - started).toBeGreaterThan(200)
    const later = performance.now()
    expect(await pair.calls.call(pair.bId, 'drop.watch', undefined)).toEqual({ ok: false, error: 'drop.watch: beta is unreachable' })
    expect(performance.now() - later).toBeLessThan(500)
  })
})

describe('what starts a new epoch, as before', () => {
  it('a drop longer than continueWithinMs: B lets go of the client, and the windows start afresh', async () => {
    const pair = await pairOf({ continueWithinMs: 100 })
    const client = await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    await until(() => watching.size === 0)
    await pause(50)
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
    expect(infoOf(pair).online).toBe(true)
    expect(await watch(pair)).not.toBe(client)
  })

  it('a drop too long for A alone: A does not ask B to go on', async () => {
    const pair = await pairOf({ continueWithinMs: 5_000 })
    ;(pair.calls as unknown as { continueWithinMs: number }).continueWithinMs = 50
    await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    await pause(100)
    await pair.a.service.connect(pair.bId)
    await until(() => infoOf(pair).epoch !== epoch)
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

  it('another Machine cannot go on with the client of A', async () => {
    const pair = await pairOf()
    const client = await connected(pair)
    const c = await bench.machine('gamma')
    await bench.link(c, pair.b)
    pair.b.service.settings.setLevel(c.service.machine.id, 'all')
    const ofA = pair.a.service.connectionTo(pair.bId)
    const stream = ofA === undefined ? undefined : pair.a.service.streamOf(ofA)
    if (stream === undefined) throw new Error('B named no stream')
    await cut(pair)
    await c.service.connect(pair.bId)
    const connection = c.service.connectionTo(pair.bId)
    if (connection === undefined) throw new Error('gamma is not connected')
    expect(await c.service.continueOver(connection, stream, 0)).toBe(false)
    expect([...watching.keys()]).toEqual([client])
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
  /** Makes `machine` say `hello` as a build before this ticket does: without `stream`. */
  function older(machine: BenchMachine): void {
    const service = machine.service as unknown as { sendHello(connection: LinkConnection): void }
    const send = service.sendHello.bind(machine.service)
    service.sendHello = (connection) => {
      const own = connection.send.bind(connection)
      connection.send = (frame: Frame) => {
        if (frame.t !== 'msg' || frame.name !== helloMessage.name) return own(frame)
        const payload = { ...(frame.payload as Record<string, unknown>) }
        delete payload.stream
        own({ ...frame, payload })
      }
      try {
        send(connection)
      } finally {
        connection.send = own
      }
    }
  }

  it('B is older: a new epoch at once, and a call made in the gap does not wait', async () => {
    const pair = await pairOf()
    older(pair.b)
    await connected(pair)
    const { epoch } = infoOf(pair)
    await cut(pair)
    const started = performance.now()
    expect(await pair.calls.call(pair.bId, 'drop.watch', undefined)).toEqual({ ok: false, error: 'drop.watch: beta is unreachable' })
    expect(performance.now() - started).toBeLessThan(5_000)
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
    // And a `hello` whose stream this build cannot read still counts.
    expect(helloMessage.schema.parse({ ...hello, stream: 7 })).toEqual({ ...hello, platform: undefined, stream: undefined })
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
