// A phone among the Linked machines (worfy-mobile ticket 02; ADR-0133). Real link services over temporary data folders on
// 127.0.0.1 (test/contract/link-bench.ts); the phone is a service that says `ios` in its `hello` and keeps its connection
// to the computer itself, as the app on the phone does. The computer never dials it, waits for it or asks it for its
// runs, tells it alone the addresses it answers at, and a phone gets no right by being one.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutopilotRunsLink } from '../../src/main/link/autopilot-runs'
import type { LinkConnection } from '../../src/main/link/connection'
import { LinkConnections } from '../../src/main/link/connections'
import { linkedMachinesMet } from '../../src/main/link/first-connection'
import { defineLinkMessage, helloMessage, MAX_ADDRESSES } from '../../src/main/link/messages'
import { wireAppLink } from '../../src/main/link/service'
import { LinkedMachineStore, PORT_OF_NONE } from '../../src/main/link/store'
import { ms } from '../time-scale'
import { LinkBench, type BenchMachine } from './link-bench'

let bench: LinkBench
const stops: (() => void)[] = []

beforeEach(() => {
  bench = new LinkBench()
})

afterEach(async () => {
  for (const stop of stops.splice(0)) stop()
  expect(bench.leakedSecrets()).toEqual([])
  await bench.close()
})

const until = (check: () => boolean): Promise<void> => vi.waitFor(() => expect(check()).toBe(true), { timeout: ms(10_000), interval: 10 })

/** Keeps the connections of `machine`, trying again after 10 ms. */
function keep(machine: BenchMachine): LinkConnections {
  const keeper = new LinkConnections(machine.service, { firstDelayMs: 10, maxDelayMs: 20 })
  keeper.start()
  stops.push(() => keeper.stop())
  return keeper
}

const online = (from: BenchMachine, to: BenchMachine): boolean => from.service.isConnected(to.service.machine.id)
/** Resolves once `from` has told of the end of its last connection: what it keeps of it is written by then. */
const ended = (from: BenchMachine): Promise<void> => new Promise((resolve) => from.service.once('disconnected', () => resolve()))
const recordOf = (from: BenchMachine, to: BenchMachine) => from.service.linkedMachines().find(({ id }) => id === to.service.machine.id)
/** What `machine` sends in each `hello` from now on. */
function hellosOf(machine: BenchMachine): { to: string; addresses: unknown; platform: unknown }[] {
  const said: { to: string; addresses: unknown; platform: unknown }[] = []
  const service = machine.service as unknown as { sendHello(connection: { machineId: string; send(frame: unknown): void }): void }
  const real = service.sendHello.bind(machine.service)
  service.sendHello = (connection) => {
    const send = vi.spyOn(connection, 'send')
    real(connection)
    const frame = send.mock.calls.at(-1)?.[0] as { payload: { addresses?: unknown; platform?: unknown } }
    send.mockRestore()
    said.push({ to: connection.machineId, addresses: frame.payload.addresses, platform: frame.payload.platform })
  }
  return said
}
/** The addresses in every `hello` that came to `machine` from now on; undefined for one without them. */
function heardBy(machine: BenchMachine): unknown[] {
  const heard: unknown[] = []
  const service = machine.service as unknown as { onHello(hello: { addresses?: unknown }, from: string): void }
  const real = service.onHello.bind(machine.service)
  service.onHello = (hello, from) => {
    heard.push(hello.addresses)
    real(hello, from)
  }
  return heard
}

describe('a phone is linked', () => {
  it('it comes, goes and comes back by itself: the computer never dials it, and still dials the other computer', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const attic = await bench.machine('attic', { platform: 'windows' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    const dials = vi.spyOn(desk.service, 'connect')
    const keeper = keep(desk)
    const phones = keep(phone)
    await bench.link(phone, desk)
    await bench.link(desk, attic)
    await until(() => online(desk, phone) && online(desk, attic))
    expect(recordOf(desk, phone)).toMatchObject({ platform: 'ios', connected: true })
    expect(desk.service.linkedComputers().map(({ name }) => name)).toEqual(['attic'])
    expect(desk.service.linkedMachines().map(({ name }) => name).sort()).toEqual(['attic', 'phone'])

    // It goes: nobody looks for it, by a dial or by Bonjour.
    phones.stop()
    await phone.service.stop()
    await until(() => !online(desk, phone))
    expect(keeper.anyUnavailable()).toBe(false)
    keeper.reconnect()
    keeper.reconnect(phone.service.machine.id)
    keeper.seen(phone.service.machine.id, '127.0.0.1', 9)
    // The other computer goes too: it is dialled again and again meanwhile.
    await attic.service.stop()
    const before = dials.mock.calls.length
    await until(() => dials.mock.calls.length >= before + 3)
    expect(keeper.anyUnavailable()).toBe(true)

    // It comes back, and is known as the phone it is.
    await bench.restart(phone)
    keep(phone)
    await until(() => online(desk, phone))
    expect(dials.mock.calls.map(([id]) => id)).not.toContain(phone.service.machine.id)
    expect(new Set(dials.mock.calls.map(([id]) => id))).toEqual(new Set([attic.service.machine.id]))
  })

  it('the platform and the time it was last connected are read without a connection, and after a restart', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    const phones = keep(phone)
    await bench.link(phone, desk)
    await until(() => online(desk, phone) && recordOf(desk, phone)?.lastSeen !== undefined)
    phones.stop()
    // The computer slept through the end of the connection: it notices hours after the phone last answered.
    const answered = bench.now
    bench.advance(9 * 3_600_000)
    const end = ended(desk)
    await phone.service.stop()
    await end
    expect(recordOf(desk, phone)).toMatchObject({ platform: 'ios', lastSeen: answered, connected: false })
    await bench.restart(desk)
    expect(recordOf(desk, phone)).toMatchObject({ platform: 'ios', lastSeen: answered, connected: false })
    expect(desk.service.linkedComputers()).toEqual([])
  })

  it('a pong counts as an answer of the phone: the time is kept at the end of the connection, and no pong writes the record', async () => {
    await bench.close()
    bench = new LinkBench({ pingIntervalMs: 25 })
    const desk = await bench.machine('desk', { platform: 'mac' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    const phones = keep(phone)
    await bench.link(phone, desk)
    await until(() => online(desk, phone) && recordOf(desk, phone)?.lastSeen !== undefined)
    const linked = bench.now
    const file = join(desk.dataDir, 'link', 'linked.json')
    const written = readFileSync(file, 'utf8')
    bench.advance(60_000)
    const [connection] = (desk.service as unknown as { connections: Map<string, Set<LinkConnection>> }).connections.get(phone.service.machine.id)!
    await until(() => connection!.heardAt === bench.now)
    expect(readFileSync(file, 'utf8')).toBe(written)
    expect(recordOf(desk, phone)?.lastSeen).toBe(linked)
    phones.stop()
    const end = ended(desk)
    await phone.service.stop()
    await end
    expect(recordOf(desk, phone)?.lastSeen).toBe(linked + 60_000)
  })

  it('of two connections the later answer counts, whichever ends last', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    await bench.link(phone, desk)
    await phone.service.connect(desk.service.machine.id)
    await until(() => recordOf(desk, phone)?.lastSeen !== undefined)
    const connections = (desk.service as unknown as { connections: Map<string, Set<LinkConnection>> }).connections.get(phone.service.machine.id)!
    const [first] = connections
    bench.advance(60_000)
    const answered = bench.now
    // A second one, while the first stays open and silent.
    const phoneSide = phone.service as unknown as { connections: Map<string, Set<LinkConnection>> }
    const own = phoneSide.connections.get(desk.service.machine.id)!
    phoneSide.connections.delete(desk.service.machine.id)
    await phone.service.connect(desk.service.machine.id)
    await until(() => connections.size === 2 && [...connections].at(-1)!.heardAt === answered)
    bench.advance(60_000)
    ;[...connections].at(-1)!.terminate()
    await until(() => connections.size === 1)
    // The one left heard nothing since the first minute.
    expect([...connections]).toEqual([first])
    expect(first!.heardAt).toBeLessThan(answered)
    const end = ended(desk)
    first!.terminate()
    for (const each of own) each.terminate()
    await end
    expect(recordOf(desk, phone)?.lastSeen).toBe(answered)
  })

  it('of more addresses than a `hello` holds the ones through Tailscale stay, also while «Link through Tailscale» is off', async () => {
    const entry = (address: string) => ({ address, netmask: '255.255.255.0', family: 'IPv4' as const, mac: '00:00:00:00:00:00', internal: false, cidr: `${address}/24` })
    const local = Array.from({ length: MAX_ADDRESSES + 10 }, (_, index) => entry(`10.0.0.${index + 1}`))
    const desk = await bench.machine('desk', { platform: 'mac', listInterfaces: true, networkInterfaces: () => ({ en0: local, utun4: [entry('100.64.0.7')] }) })
    const phone = await bench.machine('phone', { platform: 'ios' })
    const heard = heardBy(phone)
    keep(phone)
    await bench.link(phone, desk)
    await until(() => heard.length > 0)
    expect(desk.service.settings.get().tailscale).toBe(false)
    const port = bench.portOf(desk)
    expect(heard[0]).toHaveLength(MAX_ADDRESSES)
    expect((heard[0] as string[]).slice(0, 2)).toEqual([`100.64.0.7:${port}`, `10.0.0.1:${port}`])
  })

  it('alone it gets the addresses of the computer, at once and after a change of network, and no line of the log has them', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const attic = await bench.machine('attic', { platform: 'windows' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    const said = hellosOf(desk)
    const heard = heardBy(phone)
    const atticHeard = heardBy(attic)
    const link = wireAppLink(desk.service, { bonjour: false, networkInterfaces: () => ({}), networkPollMs: 60_000 })
    stops.push(() => {
      link.connections.stop()
      link.network.stop()
      link.sleep.stop()
    })
    const own = ['192.0.2.7:52000', '198.51.100.7:52000', '100.64.0.7:52000']
    vi.spyOn(desk.service, 'addresses').mockReturnValue(own)
    keep(phone)
    await bench.link(phone, desk)
    await bench.link(desk, attic)
    await until(() => heard.length > 0 && atticHeard.length > 0)
    expect(heard).toEqual([own])

    const moved = ['192.0.2.99:52000', '100.64.0.7:52000']
    vi.spyOn(desk.service, 'addresses').mockReturnValue(moved)
    desk.service.emit('addresses')
    await until(() => heard.length === 2)
    expect(heard).toEqual([own, moved])

    const phoneId = phone.service.machine.id
    expect(said.filter(({ to }) => to !== phoneId).length).toBeGreaterThan(0)
    expect(said.filter(({ to }) => to !== phoneId).map(({ addresses }) => addresses)).toEqual(said.filter(({ to }) => to !== phoneId).map(() => undefined))
    expect(atticHeard.every((addresses) => addresses === undefined)).toBe(true)
    for (const address of [...own, ...moved]) expect(bench.captured.join('\n')).not.toContain(address.split(':')[0])
  })

  it('one that says what it is only in the `hello` of a connection is taken for a phone from then on', async () => {
    // The trial app: it links without a platform, and with the port 9, at which nobody answers.
    const desk = await bench.machine('desk', { platform: 'mac' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    const own = phone.service as unknown as { hello(): object }
    const real = own.hello.bind(phone.service)
    own.hello = () => ({ ...real(), platform: undefined, port: 9 })
    const heard = heardBy(phone)
    await bench.link(phone, desk)
    own.hello = real
    expect(recordOf(desk, phone)).toMatchObject({ port: 9 })
    expect(recordOf(desk, phone)?.platform).toBeUndefined()
    keep(phone)
    await until(() => recordOf(desk, phone)?.platform === 'ios')
    await until(() => heard.some((addresses) => addresses !== undefined))
    // The first one went out before the computer knew.
    expect(heard).toEqual([undefined, desk.service.addresses()])
    const dials = vi.spyOn(desk.service, 'connect')
    keep(desk)
    await phone.service.stop()
    await until(() => !online(desk, phone))
    expect(dials).not.toHaveBeenCalled()
    expect(desk.service.linkedComputers()).toEqual([])
  })

  it('one that was dialled as a computer until its `hello` said what it is is dialled no more, a dial under way included', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const attic = await bench.machine('attic', { platform: 'windows' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    const own = phone.service as unknown as { hello(): object }
    const real = own.hello.bind(phone.service)
    own.hello = () => ({ ...real(), platform: undefined, port: 9 })
    const dialled = vi.spyOn(desk.service, 'connect')
    const dialsTo = (machine: BenchMachine): number => dialled.mock.calls.filter(([id]) => id === machine.service.machine.id).length
    const keeper = keep(desk)
    await bench.link(phone, desk)
    await bench.link(desk, attic)
    own.hello = real
    await until(() => dialsTo(phone) >= 2)
    // A dial that hangs, as to a port behind a firewall, until the phone has come and gone.
    let fail: () => void = () => undefined
    const connect = desk.service.connect.bind(desk.service)
    dialled.mockImplementation((id, ...rest) => (id === phone.service.machine.id ? new Promise((_resolve, reject) => (fail = () => reject(new Error('timed out')))) : connect(id, ...rest)))
    const before = dialsTo(phone)
    await until(() => dialsTo(phone) > before)
    const phones = keep(phone)
    await until(() => recordOf(desk, phone)?.platform === 'ios')
    phones.stop()
    const end = ended(desk)
    await phone.service.stop()
    await end
    const last = dialsTo(phone)
    fail()
    await until(() => !keeper.isDialing(phone.service.machine.id))
    await attic.service.stop()
    const there = dialsTo(attic)
    await until(() => dialsTo(attic) >= there + 3)
    expect(dialsTo(phone)).toBe(last)
    expect(keeper.lastError(phone.service.machine.id)).toBeNull()
  })

  it('one whose `hello` names no platform stays a phone, and that it was connected counts', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    await bench.link(phone, desk)
    expect(recordOf(desk, phone)).toMatchObject({ platform: 'ios' })
    expect(recordOf(desk, phone)?.lastSeen).toBeUndefined()
    const own = phone.service as unknown as { hello(): object }
    const real = own.hello.bind(phone.service)
    own.hello = () => ({ ...real(), platform: undefined })
    keep(phone)
    await until(() => recordOf(desk, phone)?.lastSeen === bench.now)
    expect(recordOf(desk, phone)?.platform).toBe('ios')
    expect(desk.service.linkedComputers()).toEqual([])
  })

  it('its access starts Off like every other, and only the person raises it', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    keep(phone)
    await bench.link(phone, desk)
    await until(() => online(phone, desk))
    expect(desk.service.settings.levelOf(phone.service.machine.id)).toBe('off')
  })
})

describe('linking a phone that listens nowhere', () => {
  /** The service says no port while it links, as an app that has no server. */
  function withoutPort(machine: BenchMachine): void {
    const service = machine.service as unknown as { hello(): object }
    const real = service.hello.bind(machine.service)
    service.hello = () => ({ ...real(), port: null })
  }

  it('links, and its record keeps a port no build before this one refuses to read', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    withoutPort(phone)
    keep(phone)
    await bench.link(phone, desk)
    await until(() => online(desk, phone))
    expect(recordOf(desk, phone)).toMatchObject({ platform: 'ios', port: PORT_OF_NONE })
    const stored = JSON.parse(readFileSync(join(desk.dataDir, 'link', 'linked.json'), 'utf8')) as { machines: { port: number }[] }
    expect(stored.machines.map(({ port }) => port)).toEqual([PORT_OF_NONE])
  })

  it('a computer without a port is refused as before', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const attic = await bench.machine('attic', { platform: 'windows' })
    withoutPort(attic)
    await expect(bench.link(attic, desk)).rejects.toThrow()
    expect(desk.pairingFailures).toEqual([expect.stringContaining('did not say which port it listens on')])
    expect(desk.service.linkedMachines()).toEqual([])
  })
})

describe('what a phone is not asked for', () => {
  it('the runs of Autopilot are asked of the computers alone, and the start waits for them alone', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const attic = await bench.machine('attic', { platform: 'windows' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    const runs = new AutopilotRunsLink(desk.service, () => [], { warn: () => undefined })
    new AutopilotRunsLink(attic.service, () => [{ epic: 'demo', origin: 'https://example.com/demo.git' }], { warn: () => undefined })
    await bench.link(phone, desk)
    // Linked and away: it holds nobody, though the wait has a limit of a minute.
    const start = { service: () => desk.service, failed: () => false, onStart: () => () => undefined, anyLinked: () => desk.service.linkedComputers().length > 0 }
    await linkedMachinesMet(60_000, start)
    expect(await runs.ask()).toEqual([])

    await bench.link(desk, attic)
    keep(desk)
    await linkedMachinesMet(60_000, start)
    expect(online(desk, attic)).toBe(true)
    expect(await runs.ask()).toEqual([{ machine: 'attic', runs: [{ epic: 'demo', origin: 'https://example.com/demo.git' }] }])
  })
})

describe('one side of an older build', () => {
  /** `hello` as the builds before this one read it: a schema that knows four platforms less one, and drops what it does not know. */
  const before = helloMessage.schema.omit({ addresses: true })

  it('an older side reads a `hello` with the new fields and drops them', () => {
    const machine = { id: '11111111-1111-4111-8111-111111111111', name: 'desk', protocol: 3, build: '1.0.0+x', port: 52000 }
    expect(before.parse({ ...machine, platform: 'mac', addresses: ['192.0.2.7:52000'], later: { any: 'thing' } })).toEqual({ ...machine, platform: 'mac' })
  })

  it('a `hello` without the new fields, with unknown ones and with a platform nobody knows counts here, and that Machine is a computer', () => {
    const machine = { id: '11111111-1111-4111-8111-111111111111', name: 'desk', protocol: 3, build: '1.0.0+x', port: 52000 }
    expect(helloMessage.schema.parse(machine)).toEqual(machine)
    expect(helloMessage.schema.parse({ ...machine, platform: 'toaster', later: 1, addresses: 'none' })).toEqual(machine)
  })

  it('a link with a side that says neither works both ways, and it is dialled as before', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const old = await bench.machine('old', { platform: 'linux' })
    const service = old.service as unknown as { hello(): object; sendHello(connection: { send(frame: unknown): void }): void }
    const real = service.hello.bind(old.service)
    service.hello = () => ({ ...real(), platform: undefined })
    service.sendHello = (connection) => connection.send({ t: 'msg', name: 'hello', payload: { ...old.service.localMachine(), port: bench.portOf(old), accepts: [], tomorrow: [1, 2] } })
    keep(desk)
    await bench.link(desk, old)
    await until(() => online(desk, old) && online(old, desk) && desk.service.announced(old.service.machine.id) !== undefined)
    expect(recordOf(desk, old)?.platform).toBeUndefined()
    expect(desk.service.linkedComputers().map(({ name }) => name)).toEqual(['old'])
  })

  it('a record written before is a computer, and one this build does not understand keeps its Machine', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const attic = await bench.machine('attic', { platform: 'windows' })
    await bench.link(desk, attic)
    const dir = join(desk.dataDir, 'link')
    const file = join(dir, 'linked.json')
    const { machines, ...rest } = JSON.parse(readFileSync(file, 'utf8')) as { machines: Record<string, unknown>[] }
    const read = (change: Record<string, unknown>): unknown => {
      writeFileSync(file, JSON.stringify({ ...rest, machines: machines.map((machine) => ({ ...machine, ...change })) }))
      return new LinkedMachineStore(dir).list().map(({ name, platform, lastSeen }) => ({ name, platform, lastSeen }))
    }
    const unsaid = [{ name: 'attic', platform: undefined, lastSeen: undefined }]
    expect(read({ platform: undefined })).toEqual(unsaid)
    expect(read({ platform: 'watch', lastSeen: 'yesterday' })).toEqual(unsaid)
    await bench.restart(desk)
    expect(desk.service.linkedComputers().map(({ name }) => name)).toEqual(['attic'])
  })

  it('a message a phone sends is held to the same rules: it does not become another Machine by its platform', async () => {
    const desk = await bench.machine('desk', { platform: 'mac' })
    const phone = await bench.machine('phone', { platform: 'ios' })
    const secret = defineLinkMessage('not-registered', helloMessage.schema)
    keep(phone)
    await bench.link(phone, desk)
    await until(() => online(phone, desk))
    expect(desk.service.accepts(phone.service.machine.id, secret)).toBe(false)
    const reply = await phone.service.call(desk.service.machine.id, 'link.state')
    expect(reply.ok).toBe(false)
  })
})
