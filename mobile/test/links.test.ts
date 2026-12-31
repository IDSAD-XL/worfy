// The links of the phone (src/link/computers.ts) against real link services of worfy on 127.0.0.1 (test/contract/link-bench.ts):
// linking, being removed and forgetting, the access a person gives, short and long drops, and an address where somebody else is.
import { EventEmitter } from 'node:events'
import net from 'node:net'
import tls from 'node:tls'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { type Client, ClientHolders, ClientRegistry } from '../../src/main/clients'
import { defineHandler, emit, type HandlerModule } from '../../src/main/ipc/index'
import { CONTINUE_WITHIN_MS } from '../../src/main/link/event-stream'
import { generateCertificate } from '../../src/main/link/identity'
import { CONNECT_PATH as THEIR_CONNECT_PATH, LINK_PROTOCOL_VERSION, PAIR_PATH as THEIR_PAIR_PATH } from '../../src/main/link/messages'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { SleepNotice } from '../../src/main/link/sleep-notice'
import { eventChannel, invokeChannel } from '../../src/shared/ipc/channels'
import { linkPing } from '../../src/shared/ipc/link'
import { type BenchMachine, LinkBench } from '../../test/contract/link-bench'
import { ms } from '../../test/time-scale'
import { type Computers, createComputers, NotConnected } from '../src/link/computers'
import { type Waits, WAITS } from '../src/link/connection'
import { NO_NETWORK, WRONG_CODE } from '../src/link/pairing'
import { CONNECT_PATH, PAIR_PATH, PROTOCOL } from '../src/link/sockets'
import { createTransport, MaybeDone } from '../src/link/transport'
import { type NodeWire, nodeWire } from './node-wire'

export const watch = invokeChannel('phone.watch', z.void(), z.void(), 'project', 'read')
export const slowRead = invokeChannel('phone.slowRead', z.void(), z.number(), 'project', 'read')
export const slowWrite = invokeChannel('phone.slowWrite', z.void(), z.number(), 'project', 'write')
export const ticked = eventChannel('phone.ticked', z.object({ n: z.number() }), 'project', 'read')

declare module '../../src/shared/ipc/channels' {
  interface IpcContract {
    'phone.watch': typeof watch
    'phone.slowRead': typeof slowRead
    'phone.slowWrite': typeof slowWrite
    'phone.ticked': typeof ticked
  }
}

let watching: Map<string, Client>
let holders: ClientHolders
/** Every run of a slow handler; calling it answers with its number. */
let slow: (() => void)[]
const run = (): Promise<number> =>
  new Promise((resolve) => {
    const number = slow.length + 1
    slow.push(() => resolve(number))
  })
const channels: HandlerModule = [
  defineHandler(watch, (_input, { event }) => {
    const client = event.sender as unknown as Client
    if (holders.hold(client)) watching.set(String(client.id), client)
  }),
  defineHandler(slowRead, run),
  defineHandler(slowWrite, run),
]
const tick = (n: number): void => watching.forEach((client) => emit(client, ticked, { n }))

let bench: LinkBench
let desk: BenchMachine
let wire: NodeWire
let stops: (() => void)[]
const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 10 })
const idOf = (machine: BenchMachine): string => machine.service.machine.id
const addressOf = (machine: BenchMachine): string => `127.0.0.1:${bench.portOf(machine)}`
const phoneAt = (machine: BenchMachine) => machine.service.linkedMachines()[0]

/** The app over `over`, in front. Its tries come quickly. */
async function app(over: NodeWire, waits: Partial<Waits> = {}): Promise<Computers> {
  const computers = createComputers(over, { build: '1.0.0', waits: { ...WAITS, retry: 20, longest: 100, ...waits } })
  stops.push(() => {
    computers.front(false)
    over.stop()
  })
  computers.front(true)
  await computers.start()
  return computers
}
/** Types the code of `machine`. It listens once it shows one. */
async function link(computers: Computers, machine: BenchMachine): Promise<string> {
  const code = await bench.codeOf(machine)
  return computers.pair(addressOf(machine), code)
}
const viewOf = (computers: Computers, machine = desk) => computers.get().computers.find(({ id }) => id === idOf(machine))

async function linked(waits: Partial<Waits> = {}): Promise<Computers> {
  const computers = await app(wire, waits)
  expect(await link(computers, desk)).toBe('')
  await until(() => expect(viewOf(computers)).toMatchObject({ state: 'on', access: 'off' }))
  return computers
}
const allow = (level: 'off' | 'read' | 'all'): void => void desk.service.settings.set({ projectsAccess: true, machines: { [phoneAt(desk)?.id ?? '']: level } })

/** The phone has no network, and its connections broke off without a word. */
function goOffline(): void {
  wire.offline = true
  wire.cut()
}

beforeEach(async () => {
  watching = new Map()
  holders = new ClientHolders((id) => watching.delete(String(id)))
  slow = []
  stops = []
  const clients = new ClientRegistry(() => [])
  bench = new LinkBench({
    ipcModules: { './link.ts': () => import('../../src/main/ipc/link').then((module) => module.default), './phone.ts': () => Promise.resolve(channels) },
    addClient: (client) => clients.add(client),
  })
  desk = await bench.machine('desk', { platform: 'mac' })
  new RemoteCalls(desk.service)
  wire = await nodeWire()
})

afterEach(async () => {
  for (const stop of stops) stop()
  expect(bench.leakedSecrets()).toEqual([])
  await bench.close()
})

it('speaks the protocol of worfy at its paths, and goes on for as long as worfy does', () => {
  expect([PROTOCOL, PAIR_PATH, CONNECT_PATH, WAITS.short]).toEqual([LINK_PROTOCOL_VERSION, THEIR_PAIR_PATH, THEIR_CONNECT_PATH, CONTINUE_WITHIN_MS])
})

describe('linking', () => {
  it('takes the right code and not a wrong one, and is a phone to the computer', async () => {
    const computers = await app(wire)
    expect(computers.get()).toMatchObject({ loaded: true, computers: [], found: false })
    const code = await bench.codeOf(desk)
    expect(await computers.pair(addressOf(desk), code === '000000' ? '111111' : '000000')).toBe(WRONG_CODE)
    expect(computers.get().computers).toEqual([])
    expect(wire.keychain.size).toBe(0)
    // A wrong code burns the one the computer shows.
    await until(() => expect(desk.service.pairingCode()?.code ?? code).not.toBe(code))
    expect(await computers.pair(addressOf(desk), code)).toBe(WRONG_CODE)
    await until(() => expect(desk.pairingFailures).toHaveLength(2))

    expect(await computers.pair(` ${addressOf(desk)} `, await bench.codeOf(desk))).toBe('')
    await until(() => expect(viewOf(computers)).toMatchObject({ state: 'on', name: 'desk', address: addressOf(desk), build: '0.2.0+bench', epoch: 1 }))
    const { id } = await wire.phone()
    expect(desk.service.linkedMachines()).toMatchObject([{ id, name: 'iPhone', platform: 'ios' }])
    expect(await createTransport(computers).call(idOf(desk), linkPing, undefined)).toMatchObject({ id: idOf(desk), name: 'desk', protocol: 3 })
  })

  it('says why no code helps: linking that is closed, an old code, a slip of the finger, no computer', async () => {
    const computers = await app(wire, { open: ms(1_000) })
    // The computer listens and takes no codes: it is linked with another one.
    await bench.link(await bench.machine('attic'), desk)
    const address = addressOf(desk)
    expect(await computers.pair(address, '123456')).toBe('Open Link a machine on the computer first: it shows the code')
    const code = await bench.codeOf(desk)
    bench.advance(3 * 60_000)
    expect(await computers.pair(address, code)).toBe('The code has expired. Type the new one the computer shows')
    expect(await computers.pair('127.0.0.1', '123456')).toBe('Add the port: host:port')
    expect(await computers.pair(address, '12345')).toBe('The code has six digits')
    await desk.service.stop()
    expect(await computers.pair(address, code)).toBe(`Nothing answers at ${address}. Is worfy open there, and are both in one network, or both in Tailscale?`)
  })

  it('a second time, and after Forget, it is the same phone to the computer', async () => {
    const computers = await linked()
    const { id } = await wire.phone()
    const again = async (): Promise<void> => {
      expect(await link(computers, desk)).toBe('')
      await until(() => expect(viewOf(computers)?.state).toBe('on'))
      expect(desk.service.linkedMachines().map((machine) => machine.id)).toEqual([id])
      expect(computers.get().computers).toHaveLength(1)
    }
    await again()
    await computers.forget(idOf(desk))
    await again()
  })

  it('keeps nothing when the Keychain takes nothing, and the computer neither', async () => {
    const computers = await app(wire)
    wire.keep = () => Promise.reject(new Error("Calling the 'keep' function has failed\n\u2192 Caused by: The phone could not keep the link"))
    expect(await link(computers, desk)).toBe('The phone could not keep the link')
    expect(computers.get().computers).toEqual([])
    await until(() => expect(desk.service.linkedMachines()).toEqual([]))
  })
})

describe('letting go', () => {
  it('Forget tells the computer, and the phone is gone from its Machines', async () => {
    const computers = await linked()
    expect(desk.service.linkedMachines()).toHaveLength(1)
    // Pressed twice, it is one goodbye.
    await Promise.all([computers.forget(idOf(desk)), computers.forget(idOf(desk))])
    expect(computers.get()).toMatchObject({ computers: [], removed: [], forgotten: [] })
    expect(wire.keychain.size).toBe(0)
    expect(desk.service.linkedMachines()).toEqual([])
  })

  it('Forget without a connection forgets here, and says that the computer was not told until the person has read it', async () => {
    const computers = await linked({ short: 50 })
    goOffline()
    await until(() => expect(viewOf(computers)?.state).toBe('away'))
    await computers.forget(idOf(desk))
    const notice = [{ id: idOf(desk), name: 'desk', left: 'there' }]
    expect(computers.get()).toMatchObject({ computers: [], forgotten: notice })
    expect(wire.keychain.size).toBe(0)
    expect(desk.service.linkedMachines()).toHaveLength(1)
    // Also when the app was closed meanwhile.
    wire.offline = false
    const again = await app(await nodeWire(wire))
    expect(again.get()).toMatchObject({ found: false, forgotten: notice })
    // Linked again, the computer has this phone on its list with right.
    expect(await link(again, desk)).toBe('')
    expect(again.get().forgotten).toEqual([])
    const third = await app(await nodeWire(wire))
    third.acknowledge(idOf(desk))
    expect(third.get().forgotten).toEqual([])
  })

  it('Forget with a Keychain that lets go of nothing says that the key is still here', async () => {
    const computers = await linked()
    wire.drop = () => Promise.reject(new Error('The phone could not delete the link'))
    await computers.forget(idOf(desk))
    expect(computers.get()).toMatchObject({ computers: [], forgotten: [{ name: 'desk', left: 'here' }] })
  })

  it('says one thing of a computer: that it removed the phone, once the key that was left has met it', async () => {
    // Without another link the computer would not listen any more.
    await bench.link(await bench.machine('attic'), desk)
    const computers = await linked()
    wire.drop = () => Promise.reject(new Error('The phone could not delete the link'))
    await computers.forget(idOf(desk))
    expect(computers.get().forgotten).toMatchObject([{ name: 'desk', left: 'here' }])
    computers.front(false)
    const again = await app(await nodeWire(wire))
    await until(() => expect(again.get()).toMatchObject({ computers: [], removed: [{ name: 'desk' }], forgotten: [] }))
  })

  it('a phone that was removed hears it also at an address the person types', async () => {
    // Without another link the computer would not listen any more.
    await bench.link(await bench.machine('attic'), desk)
    const computers = await linked({ short: 50 })
    const old = addressOf(desk)
    await desk.service.stop()
    await until(() => expect(viewOf(computers)?.state).toBe('away'))
    const taken = net.createServer((socket) => socket.destroy())
    await new Promise<void>((resolve) => taken.listen(Number(old.split(':')[1]), '127.0.0.1', resolve))
    stops.push(() => taken.close())
    await bench.restart(desk)
    desk.service.revoke((await wire.phone()).id)
    expect(await computers.setAddress(idOf(desk), addressOf(desk))).toBe('desk removed this phone')
    expect(computers.get()).toMatchObject({ computers: [], removed: [{ name: 'desk' }] })
    await until(() => expect(wire.keychain.size).toBe(0))
  })

  it.each(['while it is connected', 'while it is away'])('Remove on the computer reaches the phone %s: its key goes, and it says who did it', async (when) => {
    const computers = await linked()
    const id = phoneAt(desk)?.id ?? ''
    if (when === 'while it is away') {
      goOffline()
      await until(() => expect(desk.service.isConnected(id)).toBe(false))
    }
    desk.service.revoke(id)
    wire.offline = false
    await until(() => expect(computers.get()).toMatchObject({ computers: [], removed: [{ id: idOf(desk), name: 'desk' }] }))
    await until(() => expect(wire.keychain.size).toBe(0))
    // It is still said after a restart, until the person has read it.
    const again = await app(await nodeWire(wire))
    expect(again.get()).toMatchObject({ computers: [], found: false, removed: [{ name: 'desk' }] })
    again.acknowledge(idOf(desk))
    expect(again.get().removed).toEqual([])
  })
})

describe('what the phone may do', () => {
  it('follows the computer from Off to Read only, to Full and back, and the screens read again each time', async () => {
    const computers = await linked()
    const transport = createTransport(computers)
    const epoch = (): number => viewOf(computers)?.epoch ?? 0
    await expect(transport.call(idOf(desk), watch, undefined)).rejects.toThrow('access is off')
    let before = epoch()
    allow('read')
    await until(() => expect(viewOf(computers)).toMatchObject({ access: 'read', state: 'on' }))
    expect(epoch()).toBeGreaterThan(before)
    await transport.call(idOf(desk), watch, undefined)
    await expect(transport.call(idOf(desk), slowWrite, undefined)).rejects.toThrow('read-only')
    expect(slow).toHaveLength(0)

    const heard: number[] = []
    const stop = transport.on(idOf(desk), ticked, ({ n }) => heard.push(n))
    tick(1)
    await until(() => expect(heard).toEqual([1]))
    before = epoch()
    allow('all')
    await until(() => expect(viewOf(computers)?.access).toBe('all'))
    await until(() => expect(epoch()).toBeGreaterThan(before))
    // The computer made a new side for the phone, and what was subscribed went with the old one: the screen asks again.
    await transport.call(idOf(desk), watch, undefined)
    tick(2)
    await until(() => expect(heard).toEqual([1, 2]))
    const done = transport.call(idOf(desk), slowWrite, undefined)
    await until(() => expect(slow).toHaveLength(1))
    stop()
    tick(3)
    slow[0]?.()
    expect(await done).toBe(1)
    expect(heard).toEqual([1, 2])

    allow('off')
    await until(() => expect(viewOf(computers)?.access).toBe('off'))
    await expect(transport.call(idOf(desk), watch, undefined)).rejects.toThrow('access is off')
  })

  it('says that the two speak different protocols, and goes on trying', async () => {
    const computers = await linked()
    const open = wire.open.bind(wire)
    wire.open = (socket, to) => open(socket, { ...to, protocol: PROTOCOL + 1 })
    wire.cut()
    // The computer names its own protocol, which is that of this app: neither side can be told apart by more than that.
    await until(() => expect(viewOf(computers)).toMatchObject({ state: 'away', why: 'Update worfy on desk: it is older than this app' }))
    wire.open = open
    await until(() => expect(viewOf(computers)).toMatchObject({ state: 'on', why: '' }))
  })

  it('says in plain words that the computer takes no connection at a name it does not know, and what helps', async () => {
    const computers = await linked()
    const open = wire.open.bind(wire)
    // worfy answers so when the name in the address is not one of its own (src/main/link/server.ts).
    wire.open = () => Promise.resolve({ how: 'refused', status: 403, body: 'forbidden' })
    const why = 'desk takes no connection at this address. Type the one that Link a machine shows there. For an address of Tailscale, turn on Link through Tailscale there: Settings \u2192 Machines'
    expect(await computers.setAddress(idOf(desk), `desk.example.com:${bench.portOf(desk)}`)).toBe(why)
    wire.cut()
    await until(() => expect(viewOf(computers)).toMatchObject({ state: 'away', why }))
    wire.open = open
  })

  it('says that the computer sleeps until it is back', async () => {
    const power = new EventEmitter()
    const notice = new SleepNotice(desk.service, { power, log: () => undefined })
    const computers = await linked({ short: 50 })
    power.emit('suspend')
    await until(() => expect(viewOf(computers)?.sleeping).toBe(true))
    goOffline()
    await until(() => expect(viewOf(computers)).toMatchObject({ state: 'away', sleeping: true }))
    wire.offline = false
    await until(() => expect(viewOf(computers)).toMatchObject({ state: 'on', sleeping: false }))
    // Any answer says that it is awake, also a refusal: it had an Update while the app was open.
    power.emit('suspend')
    await until(() => expect(viewOf(computers)?.sleeping).toBe(true))
    const open = wire.open.bind(wire)
    wire.open = (socket, to) => open(socket, { ...to, protocol: PROTOCOL + 1 })
    wire.cut()
    await until(() => expect(viewOf(computers)).toMatchObject({ state: 'away', sleeping: false, why: 'Update worfy on desk: it is older than this app' }))
    notice.stop()
  })

  it('hears the events also when the access changes while the phone asks to go on after a drop', async () => {
    const computers = await linked()
    allow('all')
    await until(() => expect(viewOf(computers)?.access).toBe('all'))
    const transport = createTransport(computers)
    const heard: number[] = []
    transport.on(idOf(desk), ticked, ({ n }) => heard.push(n))
    // A screen as the README has it: it reads and subscribes when the epoch grows.
    let epoch = -1
    const failed: unknown[] = []
    const draw = (): void => {
      const now = viewOf(computers)?.epoch ?? epoch
      if (now === epoch) return
      epoch = now
      void transport.call(idOf(desk), watch, undefined).catch((error: unknown) => failed.push(error))
    }
    stops.unshift(computers.subscribe(draw))
    draw()
    await until(() => expect(watching.size).toBe(1))
    tick(1)
    await until(() => expect(heard).toEqual([1]))
    const [send, before] = [wire.send.bind(wire), [...watching.keys()]]
    let asked = 0
    wire.send = (socket, text) => {
      if (text.includes('link.continue') && asked++ === 0) allow('read')
      send(socket, text)
    }
    wire.cut()
    await until(() => expect([...watching.keys()].filter((client) => !before.includes(client))).toHaveLength(1))
    expect(asked).toBe(1)
    tick(2)
    tick(3)
    await until(() => expect(heard).toEqual([1, 2, 3]))
    expect(failed).toEqual([])
    expect(viewOf(computers)).toMatchObject({ state: 'on', access: 'read' })
  })
})

describe('a drop', () => {
  /** Linked with Full access and subscribed; `heard` is what the screen hears. */
  async function reading(waits: Partial<Waits> = {}) {
    const computers = await linked(waits)
    allow('all')
    await until(() => expect(viewOf(computers)?.access).toBe('all'))
    const transport = createTransport(computers)
    await transport.call(idOf(desk), watch, undefined)
    const heard: number[] = []
    transport.on(idOf(desk), ticked, ({ n }) => heard.push(n))
    tick(1)
    await until(() => expect(heard).toEqual([1]))
    return { computers, transport, heard, epoch: viewOf(computers)?.epoch ?? 0 }
  }

  it('of a moment costs nothing: the events of the gap come once and in order, and the screen reads nothing again', async () => {
    const { computers, transport, heard, epoch } = await reading()
    for (const from of [2, 5]) {
      goOffline()
      await until(() => expect(desk.service.isConnected(phoneAt(desk)?.id ?? '')).toBe(false))
      expect(viewOf(computers)?.state).toBe('connecting')
      tick(from)
      tick(from + 1)
      wire.offline = false
      await until(() => expect(viewOf(computers)?.state).toBe('on'))
      tick(from + 2)
      await until(() => expect(heard).toContain(from + 2))
    }
    expect(heard).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(viewOf(computers)?.epoch).toBe(epoch)
    expect(await transport.call(idOf(desk), linkPing, undefined)).toMatchObject({ name: 'desk' })
  })

  it('that lasts makes the screen read again, and no old event comes', async () => {
    const { computers, transport, heard, epoch } = await reading({ short: 100 })
    goOffline()
    await until(() => expect(viewOf(computers)?.state).toBe('away'))
    expect(viewOf(computers)?.lastSeen).toBeGreaterThan(0)
    await expect(transport.call(idOf(desk), linkPing, undefined)).rejects.toThrow(new NotConnected('desk is not reachable'))
    tick(2)
    wire.offline = false
    await until(() => expect(viewOf(computers)).toMatchObject({ state: 'on', epoch: epoch + 1 }))
    await transport.call(idOf(desk), watch, undefined)
    tick(3)
    await until(() => expect(heard).toContain(3))
    expect(heard).toEqual([1, 3])
  })

  it('asks a reading call again, and never a call that changes something', async () => {
    const { transport } = await reading()
    const read = transport.call(idOf(desk), slowRead, undefined)
    await until(() => expect(slow).toHaveLength(1))
    const write = transport.call(idOf(desk), slowWrite, undefined)
    void write.catch(() => undefined)
    await until(() => expect(slow).toHaveLength(2))
    wire.cut()
    await expect(write).rejects.toThrow(MaybeDone)
    await until(() => expect(slow).toHaveLength(3))
    slow[2]?.()
    expect(await read).toBe(3)
    expect(slow).toHaveLength(3)
  })

  it('lets a call wait that is made while the phone connects', async () => {
    const { computers, transport } = await reading()
    goOffline()
    await until(() => expect(viewOf(computers)?.state).toBe('connecting'))
    const asked = transport.call(idOf(desk), linkPing, undefined)
    wire.offline = false
    expect(await asked).toMatchObject({ name: 'desk' })
  })
})

describe('where the computer is', () => {
  const aboutOf = (over: NodeWire): { addresses: string[] } => JSON.parse(over.keychain.get(idOf(desk))?.about ?? '{}') as { addresses: string[] }
  /** Writes other words about the computer into the Keychain, with the secrets it has or others. */
  function rewrite(over: NodeWire, about: object, secrets = over.keychain.get(idOf(desk))?.secrets): void {
    if (secrets !== undefined) over.keychain.set(idOf(desk), { about: JSON.stringify({ ...aboutOf(over), ...about }), secrets })
  }

  it('asks all addresses at once and takes the one that is the computer', async () => {
    const computers = await linked()
    expect(aboutOf(wire).addresses[0]).toBe(addressOf(desk))
    computers.front(false)
    wire.stop()
    const next = await nodeWire(wire)
    const addresses = ['127.0.0.1:1', '127.0.0.1:2', addressOf(desk)]
    rewrite(next, { addresses })
    const again = await app(next)
    expect(viewOf(again)?.lastSeen).toBeGreaterThan(0)
    await until(() => expect(viewOf(again)).toMatchObject({ state: 'on', address: addressOf(desk) }))
    expect(next.dials).toEqual(addresses)
    // Next time it is the first.
    expect(aboutOf(next).addresses[0]).toBe(addressOf(desk))
  })

  it('finds a worfy that was started again on another port by Bonjour, or by an address the person types', async () => {
    const computers = await linked({ short: 50 })
    const old = addressOf(desk)
    await desk.service.stop()
    await until(() => expect(viewOf(computers)?.state).toBe('away'))
    // Somebody else has the port now, so worfy takes another.
    const taken = net.createServer((socket) => socket.destroy())
    await new Promise<void>((resolve) => taken.listen(Number(old.split(':')[1]), '127.0.0.1', resolve))
    stops.push(() => taken.close())
    await bench.restart(desk)
    expect(addressOf(desk)).not.toBe(old)
    expect(await computers.setAddress(idOf(desk), old)).toBe(`Nothing answers at ${old}`)
    expect(await computers.setAddress(idOf(desk), 'desk')).toBe('Add the port: host:port')
    expect(viewOf(computers)?.state).toBe('away')
    expect(wire.browsing).toBe(true)
    wire.sees([{ id: idOf(desk), name: 'desk', address: addressOf(desk), protocol: 3 }])
    await until(() => expect(viewOf(computers)).toMatchObject({ state: 'on', nearby: true, address: addressOf(desk) }))
    expect(wire.browsing).toBe(false)
    expect(await computers.setAddress(idOf(desk), addressOf(desk))).toBe('')
  })

  it('says what helps when iOS keeps the app out of the local network and the person types an address', async () => {
    const computers = await linked()
    wire.open = () => Promise.resolve({ how: 'unreachable', why: '', denied: true })
    expect(await computers.setAddress(idOf(desk), '192.0.2.20:51234')).toBe(NO_NETWORK)
  })

  it('asks every address that is announced with the id of the computer: anybody in the network can announce it', async () => {
    const computers = await linked({ short: 50 })
    const right = addressOf(desk)
    computers.front(false)
    wire.stop()
    const next = await nodeWire(wire)
    rewrite(next, { addresses: ['127.0.0.1:1'] })
    const again = await app(next)
    await until(() => expect(viewOf(again)?.state).toBe('away'))
    next.sees(['127.0.0.1:2', '127.0.0.1:3', right].map((address, i) => ({ id: idOf(desk), name: `${i}`, address, protocol: 3 })))
    await until(() => expect(viewOf(again)).toMatchObject({ state: 'on', address: right }))
    expect(aboutOf(next).addresses).not.toContain('127.0.0.1:2')
  })

  it('lets go of an address the person no longer wants while it looks there', async () => {
    const computers = await linked()
    const about = aboutOf(wire)
    const open = wire.open.bind(wire)
    let answer: () => void = () => undefined
    // The answer comes, and too late.
    wire.open = async (socket, to) => {
      const opened = await open(socket, to)
      await new Promise<void>((resolve) => (answer = resolve))
      return opened
    }
    const other = `localhost:${bench.portOf(desk)}`
    const stop = new AbortController()
    const said = computers.setAddress(idOf(desk), other, stop.signal)
    await until(() => expect(wire.dials.at(-1)).toBe(other))
    stop.abort()
    await vi.waitFor(async () => {
      answer()
      expect(await Promise.race([said, new Promise((resolve) => setTimeout(resolve, 5, 'nothing yet'))])).toBe('')
    }, { timeout: ms(10_000) })
    expect(aboutOf(wire)).toEqual(about)
    expect(viewOf(computers)?.state).toBe('on')
  })

  it('looks by Bonjour for as long as one of the pages that ask for it is open', async () => {
    const computers = await app(wire)
    const [home, page] = [computers.browse(), computers.browse()]
    expect(wire.browsing).toBe(true)
    page()
    page()
    expect(wire.browsing).toBe(true)
    home()
    expect(wire.browsing).toBe(false)
  })

  it('gives no token to an address with a certificate of somebody else, also after a good connection there', async () => {
    const computers = await linked({ short: 50 })
    const address = addressOf(desk)
    await desk.service.stop()
    const got: string[] = []
    const other = await generateCertificate('99999999-9999-4999-8999-999999999999')
    const stranger = tls.createServer({ key: other.key, cert: other.certificate, requestCert: true, rejectUnauthorized: false }, (socket) => {
      socket.on('data', (data) => got.push(data.toString('latin1')))
      socket.on('error', () => undefined)
    })
    await new Promise<void>((resolve) => stranger.listen(Number(address.split(':')[1]), '127.0.0.1', resolve))
    stops.push(() => stranger.close())
    await until(() => expect(viewOf(computers)).toMatchObject({ state: 'away', why: 'Something else answers at the address of desk. The phone told it nothing' }))
    expect(await computers.setAddress(idOf(desk), address)).toBe(`This is not desk: something else answers at ${address}. The phone told it nothing`)
    expect(got).toEqual([])
    // The link is still there: a stranger at an old address costs nothing.
    expect(wire.keychain.size).toBe(1)
  })

  it('refuses to link a computer that has the id of a linked one and another certificate', async () => {
    const computers = await linked()
    computers.front(false)
    const next = await nodeWire(wire)
    rewrite(next, { fingerprint: '00'.repeat(32), addresses: [] }, { token: 'first', fingerprint: '00'.repeat(32) })
    const again = await app(next)
    expect(await link(again, desk)).toContain('desk has another certificate than when you linked it')
    expect(next.keychain.get(idOf(desk))?.secrets.token).toBe('first')
  })

  it('keeps several computers apart: one that is gone does not touch the other', async () => {
    const attic = await bench.machine('attic', { platform: 'windows' })
    const computers = await linked({ short: 50 })
    expect(await link(computers, attic)).toBe('')
    await until(() => expect(computers.get().computers.map(({ name, state }) => `${name} ${state}`)).toEqual(['attic on', 'desk on']))
    const transport = createTransport(computers)
    expect(await Promise.all([desk, attic].map((machine) => transport.call(idOf(machine), linkPing, undefined)))).toMatchObject([{ name: 'desk' }, { name: 'attic' }])
    await attic.service.stop()
    await until(() => expect(viewOf(computers, attic)?.state).toBe('away'))
    expect(viewOf(computers)?.state).toBe('on')
    expect(await transport.call(idOf(desk), linkPing, undefined)).toMatchObject({ name: 'desk' })
  })
})

describe('the app is deleted and installed again', () => {
  it('finds the links iOS kept, asks, and goes on or links anew as the same phone', async () => {
    const first = await linked()
    first.front(false)
    wire.stop()
    /** The files go with the app, the Keychain stays. */
    const reinstalled = async (before: NodeWire): Promise<NodeWire> => {
      const next = await nodeWire(before)
      next.files.clear()
      return next
    }
    const second = await reinstalled(wire)
    const app2 = await app(second)
    expect(app2.get()).toMatchObject({ found: true, computers: [{ name: 'desk' }] })
    expect(second.dials).toEqual([])
    app2.goOn()
    await until(() => expect(viewOf(app2)?.state).toBe('on'))
    expect(app2.get().found).toBe(false)
    app2.front(false)
    second.stop()
    // It asks once.
    expect((await app(await nodeWire(second))).get().found).toBe(false)

    const third = await reinstalled(second)
    const app3 = await app(third)
    expect(app3.get().found).toBe(true)
    await app3.startOver()
    expect(app3.get()).toMatchObject({ found: false, computers: [] })
    expect(third.keychain.size).toBe(0)
    expect(await link(app3, desk)).toBe('')
    expect(desk.service.linkedMachines()).toHaveLength(1)
  })

  it('a Keychain that cannot be read is not a phone without links', async () => {
    const { kept } = wire
    wire.kept = () => Promise.reject(new Error('The Keychain of the phone cannot be read'))
    const computers = await app(wire)
    expect(computers.get()).toMatchObject({ loaded: true, error: 'The Keychain of the phone cannot be read' })
    wire.kept = kept
    await computers.start()
    expect(computers.get()).toMatchObject({ error: '', computers: [] })
  })

  it('asks also when the Keychain could not be read at first, and the app was away from the front meanwhile', async () => {
    const first = await linked()
    first.front(false)
    wire.stop()
    // It writes when it was last connected, into the files the next one has too.
    await until(() => expect(viewOf(first)?.state).not.toBe('on'))
    const next = await nodeWire(wire)
    next.files.clear()
    const kept = next.kept.bind(next)
    next.kept = () => Promise.reject(new Error('The Keychain of the phone cannot be read'))
    const computers = await app(next)
    computers.front(false)
    computers.front(true)
    // A write would be there by now: that file is what says that the app was not deleted.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect([...next.files.keys()]).toEqual([])
    next.kept = kept
    await computers.start()
    expect(computers.get()).toMatchObject({ error: '', found: true, computers: [{ name: 'desk' }] })
    expect(next.dials).toEqual([])
  })
})
