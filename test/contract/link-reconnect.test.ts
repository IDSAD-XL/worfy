// Reconnecting after a change of address, a sleep or a change of network (worfy-link ticket 36):
// the limit on a dial, dialling at once on wake-up, a new network and `link.reconnect`, announcing
// again on Bonjour, the `.local` and MagicDNS names, and setting an address by hand. Real link
// services over temporary data folders on 127.0.0.1 (test/contract/link-bench.ts), except where the
// timing of retries is counted under fake timers.
import { randomUUID } from 'node:crypto'
import dns from 'node:dns'
import { EventEmitter } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import os, { type NetworkInterfaceInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HealthReports } from '../../src/main/first-run/health-reports'
import { firewallHint, rowHint } from '../../src/main/ipc/link'
import { LinkConnectError, openLinkSocket } from '../../src/main/link/client'
import { LinkConnections, networkSignature, watchNetwork, type NetworkChange } from '../../src/main/link/connections'
import {
  bonjourBackend,
  dialAddress,
  LinkDiscovery,
  worfyHost,
  mdnsInterfaces,
  mdnsName,
  onSameNetwork,
  type BonjourLike,
  type BonjourSocketOptions,
  type MdnsBackend,
  type MdnsService,
} from '../../src/main/link/discovery'
import { LinkConnection } from '../../src/main/link/connection'
import { fingerprintOf } from '../../src/main/link/identity'
import { LinkLogFile, teeLinkConsole } from '../../src/main/link/log-file'
import { PAIRING_FAILED } from '../../src/main/link/pairing'
import { LinkService, stopLink, wireAppLink, type AppLink, type LinkServiceOptions } from '../../src/main/link/service'
import { TailnetSelfName } from '../../src/main/link/tailscale'
import { accessOf } from '../../src/shared/ipc/channels'
import type { Check } from '../../src/shared/ipc/first-run'
import '../../src/shared/ipc/link'
import { LinkBench, type BenchMachine } from './link-bench'
import { linkPairingHelpers } from './link-pairing-helpers'

let bench: LinkBench
const keepers: LinkConnections[] = []
const links: AppLink[] = []
const servers: Server[] = []

beforeEach(() => {
  bench = new LinkBench()
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const keeper of keepers.splice(0)) keeper.stop()
  for (const link of links.splice(0)) await stopLink(link)
  for (const server of servers.splice(0)) server.close()
  // No pairing code and no token in the console output.
  expect(bench.leakedSecrets()).toEqual([])
  await bench.close()
})

const until = (check: () => boolean, timeout = 5_000): Promise<void> => vi.waitFor(() => expect(check()).toBe(true), { timeout, interval: 10 })
const online = (from: BenchMachine, to: BenchMachine): boolean => from.service.isConnected(to.service.machine.id)
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
const recordOf = (from: BenchMachine, to: BenchMachine) => from.service.linkedMachines().find((machine) => machine.id === to.service.machine.id)

/** Keeps `machine`'s connections with a pause of a minute: no retry comes within a test. */
function keepSlowly(machine: BenchMachine): LinkConnections {
  const keeper = new LinkConnections(machine.service, { firstDelayMs: 60_000, maxDelayMs: 60_000 })
  keeper.start()
  keepers.push(keeper)
  return keeper
}

// A .local name built from its label: the guard of personal strings (scripts/check-personal.mjs)
// reads a *.local name in the source as a real machine, and these are invented.
const local = (name: string): string => `${name}.local`

/**
 * Resolves `name` to 127.0.0.1 alone, as a name of the other Machine would resolve; every other name as the system
 * says. Returns the names looked up through it. A real `localhost` also resolves to ::1, and nothing keeps another
 * test's server (one listening on `::`, say) off ::1 at the port of B: a dial of `localhost` then reached that server and
 * failed with ECONNRESET (worfy-polish 92).
 */
function resolveOnLoopback(name: string): string[] {
  const lookup = dns.lookup.bind(dns)
  const resolved: string[] = []
  vi.spyOn(dns, 'lookup').mockImplementation(((host: string, options: unknown, callback?: unknown) => {
    const done = (typeof options === 'function' ? options : callback) as (...args: unknown[]) => void
    const all = typeof options === 'object' && options !== null && (options as { all?: boolean }).all === true
    if (host !== name) return lookup(host, (typeof options === 'function' ? {} : options) as dns.LookupOptions, done as never)
    resolved.push(host)
    return all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)
  }) as never)
  return resolved
}

const LOOPBACK: NetworkInterfaceInfo = { address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }

/** Starts `machine` again over its data folder with `extra` options (the bench's own, otherwise). */
async function restartWith(machine: BenchMachine, extra: Partial<LinkServiceOptions>): Promise<void> {
  await machine.service.stop()
  machine.service = await LinkService.start({
    dataDir: machine.dataDir,
    buildKind: 'packaged',
    buildVersion: '0.2.0+bench',
    listenHost: '127.0.0.1',
    hostname: () => `${machine.label}.local`,
    networkInterfaces: () => ({ lo0: [LOOPBACK] }),
    now: () => bench.now,
    ipcModules: { './link.ts': () => import('../../src/main/ipc/link').then((module) => module.default) },
    ...extra,
  })
}

/** A TCP server on `port` that takes every connection and never says a word, TLS included. */
function silentServer(port: number): Promise<{ server: Server; sockets: Socket[] }> {
  const sockets: Socket[] = []
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => {
      sockets.push(socket)
      socket.on('error', () => undefined)
      // Read and drop what comes (the ClientHello), so the client closing it is seen.
      socket.resume()
    })
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      servers.push(server)
      server.on('close', () => sockets.forEach((socket) => socket.destroy()))
      resolve({ server, sockets })
    })
  })
}

/** Rewrites `machine`'s record of `other` in link/linked.json; the service must be stopped. */
function editRecord(machine: BenchMachine, other: BenchMachine, change: Record<string, unknown>): void {
  const file = join(machine.dataDir, 'link', 'linked.json')
  const data = JSON.parse(readFileSync(file, 'utf8')) as { machines: Record<string, unknown>[] }
  for (const record of data.machines) if (record.id === other.service.machine.id) Object.assign(record, change)
  writeFileSync(file, JSON.stringify(data))
}

describe('the limit on a dial', () => {
  it('a dial to an address that takes TCP and stays silent fails at the limit, and the next Bonjour announcement is dialled', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    const oldPort = bench.portOf(b)
    await b.service.stop()
    // Something else took B's old port: it takes TCP and never answers TLS.
    const silent = await silentServer(oldPort)
    await restartWith(a, { dialTimeoutMs: 300 })
    const keeper = keepSlowly(a)
    const id = b.service.machine.id

    const started = Date.now()
    await until(() => keeper.lastError(id) !== null, 3_000)
    expect(Date.now() - started).toBeLessThan(2_500)
    expect(keeper.lastError(id)?.message).toContain('no answer within 0.3 s')
    expect(silent.sockets.length).toBeGreaterThan(0)
    await until(() => silent.sockets.every((socket) => socket.destroyed))

    // B is back elsewhere; its announcement is dialled: the failed dial is not "still dialling".
    await bench.restart(b)
    const newPort = bench.portOf(b)
    expect(newPort).not.toBe(oldPort)
    keeper.seen(id, '127.0.0.1', newPort)
    await until(() => online(a, b), 2_000)
    expect(recordOf(a, b)?.port).toBe(newPort)
  })
})

/** A power monitor for the test: suspend and resume are emitted by hand. */
class FakePower extends EventEmitter {}

/** A Bonjour backend that records what would reach the network. */
function recordingMdns(): MdnsBackend & { wire: string[] } {
  const wire: string[] = []
  return {
    wire,
    publish: ({ port }) => {
      wire.push(`announce ${port}`)
      return { stop: () => new Promise<void>((done) => setTimeout(() => (wire.push(`goodbye ${port}`), done()), 5)) }
    },
    browse: () => ({ stop: () => undefined, refresh: () => void wire.push('query') }),
    destroy: () => void wire.push('closed'),
  }
}

/** Interfaces the network watch reads; the test changes `address`. */
function fakeNetwork(): { address: string; read: () => Record<string, NetworkInterfaceInfo[]> } {
  const network = {
    address: '192.168.1.20',
    read: () => ({ lo0: [LOOPBACK], en0: [{ ...LOOPBACK, address: network.address, internal: false, cidr: `${network.address}/24` }] }),
  }
  return network
}

describe('dialling at once on wake-up and on a new network', () => {
  it('resume and a change of the machine addresses dial an unavailable Linked machine now, not after the pause', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    const power = new FakePower()
    const network = fakeNetwork()
    const link = wireAppLink(a.service, { bonjour: false, power, networkInterfaces: network.read, networkPollMs: 20, retry: { firstDelayMs: 60_000, maxDelayMs: 60_000 } })
    links.push(link)
    await until(() => online(a, b))

    for (const trigger of ['resume', 'network'] as const) {
      await b.service.stop()
      await until(() => !online(a, b))
      await bench.restart(b)
      // The next retry is a minute away.
      await pause(150)
      expect(online(a, b), trigger).toBe(false)
      if (trigger === 'resume') power.emit('resume')
      else network.address = '10.0.0.7'
      await until(() => online(a, b), 2_000)
    }
    expect(bench.captured.some((line) => line.startsWith('[link] this Machine woke up'))).toBe(true)
    expect(bench.captured.some((line) => line.startsWith('[link] the network of this Machine changed'))).toBe(true)
  })

  it('this Machine announces itself again after resume and after a change of network', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    const mdns = recordingMdns()
    const discovery = new LinkDiscovery({ backend: mdns, self: () => a.service.machine, isLinked: (id) => a.service.isLinked(id), protocol: 1 })
    const power = new FakePower()
    const network = fakeNetwork()
    const link = wireAppLink(a.service, { bonjour: true, discovery, power, networkInterfaces: network.read, networkPollMs: 20 })
    links.push(link)
    await bench.link(a, b)
    await until(() => online(a, b))
    const port = bench.portOf(a)
    expect(mdns.wire).toEqual([`announce ${port}`])

    power.emit('resume')
    await until(() => mdns.wire.length === 3)
    expect(mdns.wire).toEqual([`announce ${port}`, `goodbye ${port}`, `announce ${port}`])

    network.address = '10.0.0.7'
    await until(() => mdns.wire.length === 5)
    expect(mdns.wire.slice(3)).toEqual([`goodbye ${port}`, `announce ${port}`])
    // Nothing more while the network stays as it is.
    await pause(100)
    expect(mdns.wire).toHaveLength(5)
  })

  it('a network watch compares only the addresses outside loopback', () => {
    const one = { lo0: [LOOPBACK], en0: [{ ...LOOPBACK, address: '192.168.1.20', internal: false }] }
    expect(networkSignature(one)).toBe('en0 192.168.1.20')
    expect(networkSignature({ ...one, lo0: [{ ...LOOPBACK, address: '127.0.0.2' }] })).toBe(networkSignature(one))
    expect(networkSignature({ ...one, en0: [{ ...LOOPBACK, address: '10.0.0.7', internal: false }] })).not.toBe(networkSignature(one))
  })
})

describe('a change of network is an address that may carry the link, held for two reads (worfy-link ticket 42)', () => {
  const v4 = (address: string): NetworkInterfaceInfo => ({ address, netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:02', internal: false, cidr: `${address}/24` })
  const v6 = (address: string): NetworkInterfaceInfo => ({ address, netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '00:00:00:00:00:02', internal: false, cidr: `${address}/64`, scopeid: 0 })
  /** A Windows PC: Wi-Fi with IPv4 and IPv6, Tailscale, and the loopback. */
  const pc = (): Record<string, NetworkInterfaceInfo[]> => ({
    'Loopback Pseudo-Interface 1': [LOOPBACK],
    'Wi-Fi': [v4('192.168.0.193'), v6('2a02:2378:1000::1a'), v6('fe80::1c2d:3e4f:5a6b:7c8d')],
    Tailscale: [v4('100.64.0.3'), v6('fd7a:115c:a1e0::1')],
  })

  it('IPv6, fe80::, 169.254/16 and an adapter without IPv4 are not a change; a local IPv4 or a Tailscale address is', () => {
    const before = networkSignature(pc())
    expect(before).toBe(['Tailscale 100.64.0.3', 'Wi-Fi 192.168.0.193'].join('\n'))
    // Windows rotates its temporary IPv6 addresses on a timer.
    expect(networkSignature({ ...pc(), 'Wi-Fi': [v4('192.168.0.193'), v6('2a02:2378:1000::77'), v6('fe80::1c2d:3e4f:5a6b:7c8d')] })).toBe(before)
    expect(networkSignature({ ...pc(), 'Wi-Fi': [v4('192.168.0.193'), v6('2a02:2378:1000::1a'), v6('fe80::99')] })).toBe(before)
    expect(networkSignature({ ...pc(), Ethernet: [v4('169.254.12.34')] })).toBe(before)
    // A Hyper-V or WSL switch coming up with only its link-local IPv6 address.
    expect(networkSignature({ ...pc(), 'vEthernet (WSL)': [v6('fe80::215:5dff:fe00:1')] })).toBe(before)

    expect(networkSignature({ ...pc(), 'vEthernet (WSL)': [v4('172.30.16.1')] })).toBe([before, 'vEthernet (WSL) 172.30.16.1'].join('\n'))
    expect(networkSignature({ ...pc(), 'Wi-Fi': [v4('10.0.0.7')] })).not.toBe(before)
    expect(networkSignature({ ...pc(), Tailscale: [v4('100.64.0.16')] })).not.toBe(before)
  })

  it('the MagicDNS name is read again when the Tailscale address changes, not when only IPv6 does', async () => {
    const read = vi.fn(async (): Promise<string | undefined> => 'pc.example.ts.net')
    const cache = new TailnetSelfName(read)
    await cache.get(pc())
    await cache.get({ ...pc(), 'Wi-Fi': [v4('192.168.0.193'), v6('2a02:2378:1000::77')] })
    expect(read).toHaveBeenCalledTimes(1)
    await cache.get({ ...pc(), Tailscale: [v4('100.64.0.16')] })
    expect(read).toHaveBeenCalledTimes(2)
  })

  /** Interfaces read in turn from `script`; its last entry repeats. */
  const scripted = (script: Record<string, NetworkInterfaceInfo[]>[]) => {
    const state = { script, reads: 0 }
    const read = (): Record<string, NetworkInterfaceInfo[]> => {
      const at = Math.min(state.reads, state.script.length - 1)
      state.reads += 1
      const next = state.script[at]
      if (next === undefined) throw new Error('an empty script')
      return next
    }
    return Object.assign(state, { read })
  }
  const moved = (): Record<string, NetworkInterfaceInfo[]> => ({ ...pc(), 'Wi-Fi': [v4('10.0.0.7')] })
  const other = (): Record<string, NetworkInterfaceInfo[]> => ({ ...pc(), 'Wi-Fi': [v4('10.0.0.8')] })

  it('an address that flips back within one read is no change; a new one held for two reads is one change', () => {
    vi.useFakeTimers()
    const changes: NetworkChange[] = []
    const network = scripted([pc(), moved(), pc()])
    const stop = watchNetwork((change) => changes.push(change), { interfaces: network.read, intervalMs: 100 })
    vi.advanceTimersByTime(1_000)
    expect(changes).toEqual([])

    network.script = [moved()]
    vi.advanceTimersByTime(100)
    expect(changes).toEqual([])
    vi.advanceTimersByTime(100)
    expect(changes).toEqual([{ added: ['Wi-Fi 10.0.0.7'], removed: ['Wi-Fi 192.168.0.193'] }])
    vi.advanceTimersByTime(1_000)
    expect(changes).toHaveLength(1)
    stop()
  })

  it('a second change while the first settles waits for its own two reads and is told against the last accepted network', () => {
    vi.useFakeTimers()
    const changes: NetworkChange[] = []
    const network = scripted([pc(), moved(), other()])
    const stop = watchNetwork((change) => changes.push(change), { interfaces: network.read, intervalMs: 100 })
    vi.advanceTimersByTime(200)
    expect(changes).toEqual([])
    vi.advanceTimersByTime(100)
    expect(changes).toEqual([{ added: ['Wi-Fi 10.0.0.8'], removed: ['Wi-Fi 192.168.0.193'] }])
    stop()
  })

  it('an unreadable read neither counts nor resets the settle; a stop while it settles ends it', () => {
    vi.useFakeTimers()
    const changes: NetworkChange[] = []
    let fail = false
    const network = scripted([pc(), moved()])
    const read = (): Record<string, NetworkInterfaceInfo[]> => {
      if (fail) throw new Error('the adapter went away')
      return network.read()
    }
    const stop = watchNetwork((change) => changes.push(change), { interfaces: read, intervalMs: 100 })
    vi.advanceTimersByTime(100)
    fail = true
    vi.advanceTimersByTime(300)
    expect(changes).toEqual([])
    fail = false
    vi.advanceTimersByTime(100)
    expect(changes).toHaveLength(1)

    const later = scripted([pc(), moved()])
    const stopLater = watchNetwork((change) => changes.push(change), { interfaces: later.read, intervalMs: 100 })
    vi.advanceTimersByTime(100)
    stopLater()
    vi.advanceTimersByTime(1_000)
    expect(changes).toHaveLength(1)
    expect(later.reads).toBe(2)
    stop()
  })

  it('the app link: a flip gives no line and no announcement; a held change gives one line naming the addresses and one announcement', async () => {
    const a = await bench.machine('a')
    const discovery = new LinkDiscovery({ backend: recordingMdns(), self: () => a.service.machine, isLinked: (id) => a.service.isLinked(id), protocol: 1 })
    const announceAgain = vi.spyOn(discovery, 'announceAgain')
    const network = scripted([pc(), moved(), pc()])
    links.push(wireAppLink(a.service, { bonjour: true, discovery, networkInterfaces: network.read, networkPollMs: 20 }))
    const lines = (): string[] => bench.captured.filter((line) => line.startsWith('[link] the network of this Machine changed'))

    await until(() => network.reads >= 6)
    expect(lines()).toEqual([])
    expect(announceAgain).not.toHaveBeenCalled()

    network.script = [moved()]
    network.reads = 0
    await until(() => lines().length > 0)
    await until(() => network.reads >= 6)
    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toContain('+Wi-Fi 10.0.0.7')
    expect(lines()[0]).toContain('-Wi-Fi 192.168.0.193')
    expect(announceAgain).toHaveBeenCalledTimes(1)
  })
})

/** A link service that only counts dials, for the timing of retries under fake timers. */
class DialCounter extends EventEmitter {
  readonly id = '55555555-5555-4555-8555-555555555555'
  isStopped = false
  connected = false
  readonly dials: { at: number; via?: { host: string; port: number } }[] = []

  connect(_id: string, via?: { host: string; port: number }): Promise<void> {
    this.dials.push({ at: Date.now(), ...(via === undefined ? {} : { via }) })
    return Promise.reject(new Error('unreachable'))
  }

  isConnected(): boolean {
    return this.connected
  }

  linkedMachines(): { id: string; address: string; port: number }[] {
    return [{ id: this.id, address: '192.168.1.30', port: 53000 }]
  }

  linkedComputers(): { id: string }[] {
    return this.linkedMachines()
  }
}

describe('link.reconnect and the count of failures', () => {
  const bonjour = { host: '192.168.1.40', port: 53001 }

  function counted(seen?: { host: string; port: number }): { service: DialCounter; keeper: LinkConnections } {
    vi.useFakeTimers({ now: 0 })
    const service = new DialCounter()
    const keeper = new LinkConnections(service as unknown as LinkService, { seenAt: () => seen })
    keepers.push(keeper)
    return { service, keeper }
  }

  it('reconnect dials at once, the remembered address and then where Bonjour sees the Machine, and the pauses start again from 1 s', async () => {
    const { service, keeper } = counted(bonjour)
    keeper.start()
    // Failures at 0, 1, 3, 7 and 15 s: the next pause would be 16 s.
    await vi.advanceTimersByTimeAsync(20_000)
    expect(service.dials.filter((dial) => dial.via === undefined).map((dial) => dial.at)).toEqual([0, 1_000, 3_000, 7_000, 15_000])
    service.dials.length = 0

    keeper.reconnect(service.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(service.dials).toEqual([{ at: 20_000 }, { at: 20_000, via: bonjour }])
    expect(keeper.lastError(service.id)?.message).toContain('where Bonjour sees it')
    // The count of failures started again: the next retry is 1 s away, not 30 s.
    await vi.advanceTimersByTimeAsync(1_000)
    expect(service.dials.map((dial) => dial.at)).toEqual([20_000, 20_000, 21_000, 21_000])
  })

  it('reconnect with no id dials every unavailable Linked machine; one Bonjour sees at its remembered address is dialled once', async () => {
    const { service, keeper } = counted({ host: '192.168.1.30', port: 53000 })
    keeper.start()
    await vi.advanceTimersByTimeAsync(10_000)
    service.dials.length = 0
    keeper.reconnect()
    await vi.advanceTimersByTimeAsync(0)
    expect(service.dials).toEqual([{ at: 10_000 }])
  })

  it('a reconnect while a dial runs dials again at once when that one fails; nothing while connected', async () => {
    vi.useFakeTimers({ now: 0 })
    const service = new DialCounter()
    let fail: (() => void) | undefined
    service.connect = (_id, via) => {
      service.dials.push({ at: Date.now(), ...(via === undefined ? {} : { via }) })
      if (service.dials.length === 1) return new Promise((_resolve, reject) => (fail = () => reject(new Error('timed out'))))
      return Promise.reject(new Error('unreachable'))
    }
    const keeper = new LinkConnections(service as unknown as LinkService)
    keepers.push(keeper)
    keeper.start()
    await vi.advanceTimersByTimeAsync(5_000)
    keeper.reconnect(service.id)
    expect(service.dials).toHaveLength(1)
    fail?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(service.dials.map((dial) => dial.at)).toEqual([0, 5_000])

    service.connected = true
    keeper.reconnect(service.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(service.dials).toHaveLength(2)
  })
})

describe('the reason of the last failed dial, once the Machine connected by itself', () => {
  it('is hidden from the moment the connection is open, and a dial that fails after that leaves none for when it closes', async () => {
    const service = new DialCounter()
    const fail: ((error: Error) => void)[] = []
    vi.spyOn(service, 'connect').mockImplementation(() => new Promise((_, reject) => fail.push(reject)))
    const keeper = new LinkConnections(service as unknown as LinkService, { firstDelayMs: 60_000, maxDelayMs: 60_000 })
    keepers.push(keeper)
    keeper.start()
    fail[0]?.(new LinkConnectError('protocol', 'another version'))
    await expect.poll(() => keeper.lastError(service.id)).toEqual({ message: 'another version', otherProtocol: true })
    keeper.reconnect(service.id)
    expect(fail).toHaveLength(2)

    // Open, but its 'connected' has not reached the keeper yet.
    service.connected = true
    expect(keeper.lastError(service.id)).toBeNull()
    service.emit('connected', { id: service.id })

    fail[1]?.(new LinkConnectError('protocol', 'another version'))
    await expect.poll(() => keeper.isDialing(service.id)).toBe(false)
    service.connected = false
    service.emit('disconnected', { id: service.id })
    expect(keeper.lastError(service.id)).toBeNull()
  })
})

describe('link.reconnect on either side', () => {
  for (const side of ['A', 'B'] as const) {
    it(`reconnect on ${side} brings the link back at once, without the pause of the retries`, async () => {
      const a = await bench.machine('a')
      const b = await bench.machine('b')
      await bench.link(a, b)
      const [dialer, other] = side === 'A' ? [a, b] : [b, a]
      const keeper = keepSlowly(dialer)
      await until(() => online(a, b) && online(b, a))

      // The other side goes away and comes back where it was, dialling nobody itself.
      await bench.restart(other)
      await until(() => !online(dialer, other))
      await pause(150)
      expect(online(dialer, other)).toBe(false)

      keeper.reconnect(other.service.machine.id)
      await until(() => online(dialer, other) && online(other, dialer), 2_000)
    })
  }
})

describe('the names of a Linked machine', () => {
  it('the remembered address does not answer: the .local name is dialled, and the address it resolved to is kept', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    await a.service.stop()
    // The address B had is gone (::1 answers with no B); its mDNS name points at it now.
    const resolved = resolveOnLoopback('localhost')
    editRecord(a, b, { address: '::1', localName: 'localhost' })
    await bench.restart(a)

    await a.service.connect(b.service.machine.id)
    expect(resolved).toContain('localhost')
    expect(online(a, b)).toBe(true)
    expect(recordOf(a, b)?.address).toBe('127.0.0.1')
    expect(JSON.parse(readFileSync(join(a.dataDir, 'link', 'linked.json'), 'utf8')).machines[0].localName).toBe('localhost')
  })

  it('the MagicDNS name is dialled only while "Link through Tailscale" is on', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    await a.service.stop()
    const resolved = resolveOnLoopback('localhost')
    editRecord(a, b, { address: '::1', tailnetName: 'localhost' })
    await bench.restart(a)

    const off = await a.service.connect(b.service.machine.id).catch((error: unknown) => error as Error)
    expect(off).toBeInstanceOf(Error)
    expect(String(off)).not.toContain('also tried')
    expect(online(a, b)).toBe(false)

    expect(resolved).toEqual([])
    a.service.settings.set({ tailscale: true })
    await a.service.connect(b.service.machine.id)
    expect(resolved).toContain('localhost')
    expect(online(a, b)).toBe(true)
    expect(recordOf(a, b)?.address).toBe('127.0.0.1')
  })

  it('a name where another worfy answers changes nothing, and the "certificate changed" mark waits for the names', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    const impostor = await bench.machine('impostor')
    await bench.link(a, b)
    await bench.codeOf(impostor)
    await a.service.stop()
    // The remembered address and port now answer with the impostor; so does the name.
    editRecord(a, b, { port: bench.portOf(impostor), localName: 'localhost' })
    await bench.restart(a)
    const before = recordOf(a, b)

    const error = await a.service.connect(b.service.machine.id).catch((caught: unknown) => caught as Error)
    expect(String(error)).toContain('also tried localhost')
    expect(String(error)).toContain('is not Machine')
    expect(recordOf(a, b)).toEqual({ ...before, certificateChanged: true })
  })

  it('another worfy at the remembered address: no "certificate changed" before the names are tried, and the name where the remembered certificate answers connects', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    const impostor = await bench.machine('impostor')
    await bench.link(a, b)
    const port = bench.portOf(b)
    // B moves to ::1 on the same port; another worfy takes 127.0.0.1 with that port.
    await restartWith(b, { listenHost: '::1' })
    expect(b.service.status()).toMatchObject({ listening: true, port })
    await impostor.service.stop()
    const machineFile = join(impostor.dataDir, 'link', 'machine.json')
    writeFileSync(machineFile, JSON.stringify({ ...JSON.parse(readFileSync(machineFile, 'utf8')), port }))
    await bench.restart(impostor)
    await bench.codeOf(impostor)
    expect(bench.portOf(impostor)).toBe(port)
    await a.service.stop()
    editRecord(a, b, { address: '127.0.0.1', port, localName: '::1' })
    await bench.restart(a)
    const marks: string[] = []
    a.service.on('certificate-changed', ({ id }) => marks.push(id))

    await a.service.connect(b.service.machine.id)
    expect(marks).toEqual([])
    expect(online(a, b)).toBe(true)
    expect(recordOf(a, b)).toMatchObject({ address: '::1', port, certificateChanged: false })
  })

  it('the learnt worfy name: a dial by it reaches the other Machine, whose Host check takes its own worfy name', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    const name = worfyHost(b.service.machine.id)
    // The name resolves to B, as mDNS would answer it.
    const resolved = resolveOnLoopback(name)
    await a.service.stop()
    editRecord(a, b, { address: '::1', localName: name })
    await bench.restart(a)

    await a.service.connect(b.service.machine.id)
    expect(resolved).toContain(name)
    expect(online(a, b)).toBe(true)
    expect(recordOf(a, b)?.address).toBe('127.0.0.1')
  })

  it('a .local name from Bonjour is kept only when it was announced at the address of an open connection', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    await a.service.connect(b.service.machine.id)
    const id = b.service.machine.id
    const localName = (): unknown => (JSON.parse(readFileSync(join(a.dataDir, 'link', 'linked.json'), 'utf8')) as { machines: { localName?: string }[] }).machines[0]?.localName

    a.service.learnLocalName(id, '192.168.1.66', local('evil'))
    expect(localName()).toBeUndefined()
    a.service.learnLocalName(id, '127.0.0.1', 'Someones-Mac.local')
    expect(localName()).toBe('someones-mac.local')
    // What an announcement may name: a `.local` name, or a bare computer name (Windows).
    expect([mdnsName('Someones-Mac.local.'), mdnsName('DESKTOP-7Q'), mdnsName('evil.example.com')]).toEqual(['someones-mac.local', local('desktop-7q'), undefined])
  })
})

describe('the Linked machine row of Health check (worfy-auth-check ticket 08)', () => {
  /** a remembers b at an address where another worfy answers now, and reports to Health check. */
  async function anotherWorfyAtItsAddress(change: Record<string, unknown> = {}): Promise<{ a: BenchMachine; b: BenchMachine; impostor: BenchMachine; reports: HealthReports }> {
    const reports = new HealthReports()
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    const impostor = await bench.machine('impostor')
    await bench.link(a, b)
    await bench.codeOf(impostor)
    await a.service.stop()
    editRecord(a, b, { port: bench.portOf(impostor), ...change })
    await restartWith(a, { health: reports })
    return { a, b, impostor, reports }
  }

  it('the Machine that connects by itself takes back "certificate changed" and the row: its certificate was checked (worfy-polish ticket 383)', async () => {
    const { a, b, impostor, reports } = await anotherWorfyAtItsAddress()
    await expect(a.service.connect(b.service.machine.id)).rejects.toThrow(/certificate changed/)
    expect(recordOf(a, b)).toMatchObject({ connected: false, certificateChanged: true })
    expect(rows(reports)).toHaveLength(1)

    // A claimed address where another worfy answers, or nobody, proves nothing.
    for (const port of [bench.portOf(impostor), 1]) {
      await expect(a.service.connect(b.service.machine.id, { host: '127.0.0.1', port })).rejects.toThrow(/is not Machine|could not reach/)
      expect(recordOf(a, b)).toMatchObject({ connected: false, certificateChanged: true })
    }

    // The right token under another certificate proves nothing: refused, and the mark stays.
    const { certificateOf, secretsOf, outgoingToken, rejection } = linkPairingHelpers(() => bench)
    const stolen = await rejection(
      openLinkSocket({ host: '127.0.0.1', port: bench.portOf(a), path: '/link/connect', key: secretsOf(impostor)['machine-key'] ?? '', certificate: certificateOf(impostor), token: outgoingToken(b, a) }),
    )
    expect(stolen).toMatchObject({ kind: 'unauthorized' })
    expect(recordOf(a, b)).toMatchObject({ connected: false, certificateChanged: true })
    expect(rows(reports)).toHaveLength(1)

    await b.service.connect(a.service.machine.id)
    await until(() => online(a, b))
    expect(recordOf(a, b)).toMatchObject({ connected: true, certificateChanged: false })
    expect(rows(reports)).toEqual([])
  })

  it('a dial that ends at another worfy after the Machine connected by itself marks nothing', async () => {
    const name = 'b-elsewhere.test'
    const { a, b, reports } = await anotherWorfyAtItsAddress({ localName: name })
    // The dial has met the other certificate and looks its name up when b comes in.
    vi.spyOn(dns, 'lookup').mockImplementation(((_host: string, _options: unknown, done: (...args: unknown[]) => void) => {
      void b.service
        .connect(a.service.machine.id)
        .then(() => until(() => online(a, b)))
        .finally(() => done(Object.assign(new Error('not found'), { code: 'ENOTFOUND' })))
    }) as never)
    await expect(a.service.connect(b.service.machine.id)).rejects.toThrow(/certificate changed.*also tried b-elsewhere\.test/)
    expect(recordOf(a, b)).toMatchObject({ connected: true, certificateChanged: false })
    expect(rows(reports)).toEqual([])
  })

  it('a Machine that connects by itself does not take back a lost secrets file: it shows no token of this side', async () => {
    const reports = new HealthReports()
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    await a.service.stop()
    writeFileSync(join(a.dataDir, 'link', 'secrets.json'), '{"version":1,')
    await restartWith(a, { health: reports })
    // a has a new certificate; b is made to remember that one, so its own token still lets it in.
    await b.service.stop()
    editRecord(b, a, { fingerprint: fingerprintOf(linkPairingHelpers(() => bench).certificateOf(a)) })
    await bench.restart(b)
    await b.service.connect(a.service.machine.id)
    await until(() => online(a, b))
    expect(rows(reports)[0]?.detail).toMatch(/^the link secrets file could not be read and was set aside/)
  })

  const rows = (reports: HealthReports): Check[] => (reports.current()?.checks ?? []).filter((check) => check.id === 'linked-machine')

  it('another certificate at the remembered address fails the row with the step and «Link a machine…»; linking again takes it back; no token reaches it', async () => {
    const reports = new HealthReports()
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    const impostor = await bench.machine('impostor')
    await bench.link(a, b)
    await bench.codeOf(impostor)
    await a.service.stop()
    editRecord(a, b, { port: bench.portOf(impostor) })
    await restartWith(a, { health: reports })
    expect(rows(reports)).toEqual([])

    await expect(a.service.connect(b.service.machine.id)).rejects.toThrow(/certificate changed/)
    expect(rows(reports)).toEqual([
      expect.objectContaining({
        group: 'Linked machines',
        title: 'Linked machine',
        status: 'fail',
        severity: 'non-critical',
        detail: `${b.service.machine.name} answered with another certificate than the one remembered at linking`,
        hint: 'Link it again by code: open Link a machine… on both computers',
        actions: [{ id: 'link-machine', label: 'Link a machine…' }],
        opensFirstRun: false,
      }),
    ])
    expect(rows(reports)[0]?.project).toBeUndefined()
    const text = JSON.stringify(reports.current())
    for (const token of bench.tokens()) expect(text).not.toContain(token)

    await bench.link(a, b)
    expect(rows(reports)).toEqual([])
  })

  it('a secrets file that could not be read fails the row, naming only the file it was set aside as, until a Machine is linked again', async () => {
    const reports = new HealthReports()
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    await a.service.stop()
    const secrets = join(a.dataDir, 'link', 'secrets.json')
    const secret = `secret-${'Ab3'.repeat(8)}`
    writeFileSync(secrets, `{"version":1,"secrets":{"outgoing:x":"${secret}"`)
    await restartWith(a, { health: reports })

    const [row] = rows(reports)
    expect(row).toMatchObject({
      status: 'fail',
      severity: 'non-critical',
      hint: 'On each Linked machine first remove this one: Machines in its sidebar, the row of this Machine, Remove. Then link it again by code: open Link a machine… on both computers',
      actions: [{ id: 'link-machine', label: 'Link a machine…' }],
    })
    expect(row?.detail).toMatch(/^the link secrets file could not be read and was set aside as secrets\.json\.unreadable-[0-9TZ-]+: the tokens of the Linked machines are gone$/)
    expect(JSON.stringify(reports.current())).not.toContain(secret)

    // A has a new key now, which B does not take for A's; a Machine linked by code takes the row back.
    const c = await bench.machine('c')
    await bench.link(a, c)
    expect(rows(reports)).toEqual([])
  })

  it('the step after a lost secrets file speaks to a phone in its own words, beside those for a computer (worfy-mobile ticket 02)', async () => {
    const ON_PHONE = 'On the iPhone first remove this computer in worfy. Then link it again with the code Link a machine… shows here'
    const reports = new HealthReports()
    const a = await bench.machine('a')
    const phone = await bench.machine('phone', { platform: 'ios' })
    await bench.link(phone, a)
    const loseSecrets = async (): Promise<string | undefined> => {
      await a.service.stop()
      writeFileSync(join(a.dataDir, 'link', 'secrets.json'), '{"version":1,')
      await restartWith(a, { health: reports })
      return rows(reports)[0]?.hint
    }
    expect(await loseSecrets()).toBe(ON_PHONE)

    const b = await bench.machine('b')
    await bench.link(a, b)
    expect(rows(reports)).toEqual([])
    expect(await loseSecrets()).toBe(`On each Linked machine first remove this one: Machines in its sidebar, the row of this Machine, Remove. Then link it again by code: open Link a machine… on both computers. ${ON_PHONE}`)
  })

  it('the step after a lost secrets file links the two again, to the letter; without its first part B refuses', async () => {
    const reports = new HealthReports()
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    await a.service.stop()
    writeFileSync(join(a.dataDir, 'link', 'secrets.json'), '{"version":1,')
    await restartWith(a, { health: reports })
    const pair = async (): Promise<string> =>
      a.service.pair({ host: '127.0.0.1', port: bench.portOf(b), code: await bench.codeOf(b) }).then(
        ({ name }) => `linked with ${name}`,
        (error: unknown) => (error as Error).message,
      )

    // A stranger with the right code who claims a known id is told nothing of why.
    expect(await pair()).toBe(PAIRING_FAILED)
    expect(rows(reports)).toHaveLength(1)
    b.service.revoke(a.service.machine.id)
    expect(await pair()).toBe('linked with b')
    expect(rows(reports)).toEqual([])
    await b.service.connect(a.service.machine.id)
    expect(online(b, a)).toBe(true)
  })
})

describe('link.setAddress', () => {
  it('an address where another certificate answers is refused and the record stays; the right one is kept without linking again', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    const impostor = await bench.machine('impostor')
    await bench.link(a, b)
    await bench.codeOf(impostor)
    await b.service.stop()
    const before = recordOf(a, b)
    const id = b.service.machine.id
    const linked: string[] = []
    a.service.on('linked', (info) => linked.push(info.id))

    await expect(a.service.setAddress(id, { host: '127.0.0.1', port: bench.portOf(impostor) })).rejects.toThrow(/is not Machine .*another certificate; nothing was changed/)
    expect(recordOf(a, b)).toEqual(before)
    await expect(a.service.setAddress(id, { host: '127.0.0.1', port: before?.port ?? 0 })).rejects.toThrow(/could not reach/)
    expect(recordOf(a, b)).toEqual(before)

    // B comes back on another port: its old one is taken.
    const holder = await silentServer(before?.port ?? 0)
    await bench.restart(b)
    const newPort = bench.portOf(b)
    holder.server.close()
    resolveOnLoopback('localhost')
    const info = await a.service.setAddress(id, { host: 'localhost', port: newPort })
    expect(info).toMatchObject({ id, address: 'localhost', port: newPort, fingerprint: before?.fingerprint, connected: true })
    expect(linked).toEqual([])
    expect(b.service.pairingCode()).toBeNull()
  })

  // worfy-link ticket 40: "Change address…" means "the link goes over this address", not "one more path".
  /** `from`'s connections to `to` that have not closed yet (open or closing). */
  const connectionsOf = (from: BenchMachine, to: BenchMachine): LinkConnection[] => [
    ...((from.service as unknown as { connections: Map<string, Set<LinkConnection>> }).connections.get(to.service.machine.id) ?? []),
  ]

  /** A and B linked, each with a connection it dialled itself: the two connections the design allows. */
  async function linkedBothWays(): Promise<{ a: BenchMachine; b: BenchMachine; aId: string; bId: string; disconnected: string[] }> {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    const aId = a.service.machine.id
    const bId = b.service.machine.id
    await a.service.connect(bId)
    await b.service.connect(aId)
    await until(() => connectionsOf(a, b).length === 2 && connectionsOf(b, a).length === 2)
    const disconnected: string[] = []
    a.service.on('disconnected', ({ id }) => disconnected.push(`a lost ${id}`))
    b.service.on('disconnected', ({ id }) => disconnected.push(`b lost ${id}`))
    return { a, b, aId, bId, disconnected }
  }

  it('the address set by hand closes every other connection of the pair on both sides, with no "disconnected", and calls go over it', async () => {
    const { a, b, bId, disconnected } = await linkedBothWays()
    const old = [...connectionsOf(a, b), ...connectionsOf(b, a)]
    const port = bench.portOf(b)

    // A second address of B: its name, at the same port (the Host check of the server wants that port).
    resolveOnLoopback('localhost')
    const info = await a.service.setAddress(bId, { host: 'localhost', port })
    expect(info).toMatchObject({ address: 'localhost', port, connected: true })
    await until(() => connectionsOf(a, b).length === 1 && connectionsOf(b, a).length === 1)
    const [kept] = connectionsOf(a, b)
    expect(old).not.toContain(kept)
    expect(old.filter((connection) => connection.isOpen)).toEqual([])
    expect(a.service.connectionTo(bId)).toBe(kept)
    expect(connectionsOf(b, a)[0]?.isOpen).toBe(true)

    const over = vi.spyOn(kept as LinkConnection, 'call')
    expect(await a.service.call(bId, 'link.ping')).toMatchObject({ ok: true, value: { id: bId } })
    expect(over).toHaveBeenCalledWith('link.ping', undefined)
    // Long enough for a late close or a `disconnected` to show.
    await pause(200)
    expect(disconnected).toEqual([])
    expect(online(a, b) && online(b, a)).toBe(true)
  })

  it('both sides write the replacement to the journal, with the old and the new address', async () => {
    const { a, b, aId, bId } = await linkedBothWays()
    const oldPort = bench.portOf(b)

    resolveOnLoopback('localhost')
    await a.service.setAddress(bId, { host: 'localhost', port: oldPort })
    await until(() => connectionsOf(a, b).length === 1 && connectionsOf(b, a).length === 1)

    const has = (text: string): number => bench.captured.filter((line) => line.includes(text)).length
    // A: its own dial to the old address, and B's dial to it.
    expect(has(`[link] Machine ${bId} (b): the connection at 127.0.0.1:${oldPort} is closed, replaced by localhost:${oldPort}`)).toBe(1)
    expect(has(`[link] Machine ${bId} (b): the connection at 127.0.0.1 is closed, replaced by localhost:${oldPort}`)).toBe(1)
    // B: A's old dial and its own one to A, each once.
    expect(has(`[link] Machine ${aId} (a): the connection at 127.0.0.1 is closed, replaced by `)).toBe(1)
    expect(has(`[link] Machine ${aId} (a): the connection at 127.0.0.1:${bench.portOf(a)} is closed, replaced by `)).toBe(1)
  })

  it('a refused address, another certificate or no answer, leaves the open connections alone', async () => {
    const { a, b, bId, disconnected } = await linkedBothWays()
    const impostor = await bench.machine('impostor')
    await bench.codeOf(impostor)
    const before = connectionsOf(a, b)

    await expect(a.service.setAddress(bId, { host: '127.0.0.1', port: bench.portOf(impostor) })).rejects.toThrow(/another certificate; nothing was changed/)
    // Right before its use: another test of the run may take a port that is free again.
    const nobody = await silentServer(0)
    const nobodyPort = (nobody.server.address() as AddressInfo).port
    await new Promise((done) => nobody.server.close(done))
    await expect(a.service.setAddress(bId, { host: '127.0.0.1', port: nobodyPort })).rejects.toThrow(/could not reach/)
    await pause(200)
    expect(connectionsOf(a, b)).toEqual(before)
    expect(before.every((connection) => connection.isOpen)).toBe(true)
    expect(connectionsOf(b, a)).toHaveLength(2)
    expect(disconnected).toEqual([])
    expect(bench.captured.filter((line) => line.includes('is closed, replaced by'))).toEqual([])
  })
})

describe('the journal of a Linked machine', () => {
  it('a drop, a failed dial (once per reason), a return and a new address each write a line to link.log', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    const undo = teeLinkConsole(new LinkLogFile({ dir: join(a.dataDir, 'link') }))
    const link = wireAppLink(a.service, { bonjour: false, retry: { firstDelayMs: 60_000, maxDelayMs: 60_000 }, journal: { stop: undo } })
    links.push(link)
    await until(() => online(a, b))
    const id = b.service.machine.id
    const oldPort = bench.portOf(b)

    await b.service.stop()
    await until(() => !online(a, b))
    // Two dials that fail for the same reason: one line.
    link.connections.reconnect()
    await until(() => link.connections.lastError(id) !== null)
    link.connections.reconnect()
    await pause(100)
    // Something else took B's old port, so B comes back on another one.
    await silentServer(oldPort)
    await bench.restart(b)
    const newPort = bench.portOf(b)
    expect(newPort).not.toBe(oldPort)
    // Bonjour sees B at its new port: the dial there is the return, and the address changes.
    link.connections.seen(id, '127.0.0.1', newPort)
    await until(() => online(a, b))

    const lines = readFileSync(join(a.dataDir, 'link', 'link.log'), 'utf8').split('\n')
    const has = (text: string): number => lines.filter((line) => line.includes(text)).length
    expect(has(`[link] Machine ${id} (b) is disconnected`)).toBe(1)
    expect(has(`[link] a dial to Machine ${id} (b) failed:`)).toBe(1)
    expect(has(`[link] Machine ${id} (b) is connected`)).toBeGreaterThanOrEqual(1)
    expect(has(`[link] Machine ${id} (b) answered at 127.0.0.1:${newPort}; its address was 127.0.0.1:${oldPort}`)).toBe(1)
  })
})

describe('checking the open connections after a change of network', () => {
  /** A WebSocket for LinkConnection: pings are counted, a pong is sent by the test. */
  const fakeSocket = () => Object.assign(new EventEmitter(), { OPEN: 1, readyState: 1, pings: 0, terminated: 0, send: () => undefined, ping(this: { pings: number }) { this.pings += 1 }, terminate(this: { terminated: number }) { this.terminated += 1 } })

  it('a connection that does not answer the ping within the time is cut; one that answers stays', () => {
    vi.useFakeTimers()
    const silent = fakeSocket()
    const answering = fakeSocket()
    const quiet = new LinkConnection(silent as never, randomUUID(), 'out', { pingIntervalMs: 60_000, warn: () => undefined })
    const alive = new LinkConnection(answering as never, randomUUID(), 'out', { pingIntervalMs: 60_000, warn: () => undefined })
    quiet.checkNow(3000)
    alive.checkNow(3000)
    expect([silent.pings, answering.pings]).toEqual([1, 1])
    answering.emit('pong')
    vi.advanceTimersByTime(2999)
    expect(silent.terminated).toBe(0)
    vi.advanceTimersByTime(1)
    expect([silent.terminated, answering.terminated]).toEqual([1, 0])
  })

  it('a change of network checks every open connection: a Linked machine that answers stays online', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    const network = fakeNetwork()
    const link = wireAppLink(a.service, { bonjour: false, networkInterfaces: network.read, networkPollMs: 20, checkTimeoutMs: 200 })
    links.push(link)
    await until(() => online(a, b))
    const connection = a.service.connectionTo(b.service.machine.id)
    const check = vi.spyOn(connection as LinkConnection, 'checkNow')
    network.address = '10.0.0.7'
    await until(() => check.mock.calls.length > 0)
    expect(check).toHaveBeenCalledWith(200)
    await pause(400)
    expect(a.service.connectionTo(b.service.machine.id)).toBe(connection)
  })
})

describe('stopping the link', () => {
  it('stops the journal last, after the service, and gives console its own methods back; the disconnections of the stop are in it', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    const before = { log: console.log, warn: console.warn }
    const undo = teeLinkConsole(new LinkLogFile({ dir: join(a.dataDir, 'link') }))
    expect(console.warn).not.toBe(before.warn)
    let serviceStopped: boolean | undefined
    const link = wireAppLink(a.service, {
      bonjour: false,
      journal: {
        stop: () => {
          serviceStopped = a.service.isStopped
          undo()
        },
      },
    })
    await until(() => online(a, b))
    console.warn('[link] before the stop')
    await stopLink(link)
    expect(serviceStopped).toBe(true)
    expect({ log: console.log, warn: console.warn }).toEqual(before)
    console.warn('[link] after the stop')
    const text = readFileSync(join(a.dataDir, 'link', 'link.log'), 'utf8')
    expect(text).toContain('[link] before the stop')
    // The connections the stop cut have closed before it settled: their line is in the journal, and
    // nothing of them comes after the stop.
    expect(text).toContain(`[link] Machine ${b.service.machine.id} (b) is disconnected`)
    expect(text).not.toContain('after the stop')
  })
})

describe('the new channels', () => {
  it('link.reconnect and link.setAddress are for this Machine\'s windows only', () => {
    expect(accessOf('link.reconnect')).toBe('local')
    expect(accessOf('link.setAddress')).toBe('local')
  })
})

describe('the Windows firewall hint', () => {
  const base = { platform: 'win32' as const, bonjour: true, connected: false, seen: false, port: 52000, program: 'C:\\dev\\electron.exe' }

  it('names the likely reasons and the firewall check for this program on Windows when Bonjour does not see an unavailable Machine; nothing otherwise', () => {
    expect(firewallHint(base)).toContain('off, asleep or on another network')
    expect(firewallHint(base)).toContain('lets C:\\dev\\electron.exe receive connections')
    expect(firewallHint(base)).toContain('UDP 5353')
    expect(firewallHint(base)).toContain('TCP 52000')
    expect(firewallHint(base)).not.toContain('Private')
    expect(firewallHint({ ...base, port: null })).toContain('its link port')
    expect(firewallHint({ ...base, platform: 'darwin' })).toBeUndefined()
    expect(firewallHint({ ...base, bonjour: false })).toBeUndefined()
    expect(firewallHint({ ...base, connected: true })).toBeUndefined()
    expect(firewallHint({ ...base, seen: true })).toBeUndefined()
  })

  it('a Machine gone without a goodbye gets the hint once it stops answering, though Bonjour still keeps its announcement', () => {
    vi.useFakeTimers()
    const id = randomUUID()
    let events: { up(service: MdnsService): void; down(service: MdnsService): void; answered?(service: MdnsService): void } | undefined
    const backend: MdnsBackend = {
      publish: () => ({ stop: () => Promise.resolve() }),
      browse: (given) => ((events = given), { stop: () => undefined, refresh: () => undefined }),
      destroy: () => undefined,
    }
    const discovery = new LinkDiscovery({ backend, self: () => ({ id: randomUUID(), name: 'PC' }), isLinked: (other) => other === id, protocol: 1, refreshMs: 1000 })
    discovery.browse('reconnect', true)
    const mac = { name: 'Mac', fqdn: 'Mac._worfy._tcp.local', host: 'someones-mac.local', port: 52000, addresses: ['192.168.0.137'], txt: { id, proto: '1', name: 'Mac' } }
    events?.up(mac)
    const row = { id, connected: false }
    expect(rowHint(discovery, row, 52000, 'win32')).toBeUndefined()
    vi.advanceTimersByTime(5000)
    expect(discovery.lastSeen(id)).toBeDefined()
    expect(rowHint(discovery, row, 52000, 'win32')).toContain('off, asleep or on another network')
    events?.answered?.(mac)
    expect(rowHint(discovery, row, 52000, 'win32')).toBeUndefined()
    void discovery.stop()
  })
})

/** bonjour-service instances made by bonjourBackend, one per mDNS socket, with what each did. */
function fakeBonjour(): { create: (socket: BonjourSocketOptions) => BonjourLike; made: FakeInstance[] } {
  const made: FakeInstance[] = []
  return {
    made,
    create: (socket) => {
      const instance: FakeInstance = { socket, published: [], probes: [], hosts: [], goodbyes: [], browsers: 0, browsersStopped: 0, destroyed: false }
      made.push(instance)
      return {
        publish: ({ port, probe, host }) => {
          instance.published.push(port)
          instance.probes.push(probe)
          instance.hosts.push(host)
          return { stop: (done?: () => void) => (instance.goodbyes.push(port), done?.()), on: () => undefined }
        },
        find: () => {
          instance.browsers += 1
          return { on: () => undefined, stop: () => void (instance.browsersStopped += 1), update: () => undefined, expire: () => undefined }
        },
        destroy: () => void (instance.destroyed = true),
      }
    },
  }
}

/** A service as bonjour-service's Registry returns it. */
type BonjourLikeService = ReturnType<BonjourLike['publish']>

interface FakeInstance {
  socket: BonjourSocketOptions
  published: number[]
  /** The `probe` option of each announcement. */
  probes: (boolean | undefined)[]
  /** The `host` of each announcement: its SRV target. */
  hosts: (string | undefined)[]
  goodbyes: number[]
  browsers: number
  browsersStopped: number
  destroyed: boolean
}

const ipv4 = (address: string, netmask = '255.255.255.0', internal = false): NetworkInterfaceInfo => ({ address, netmask, family: 'IPv4', mac: '00:00:00:00:00:01', internal, cidr: `${address}/24` })

describe('one mDNS socket per interface that may carry the link', () => {
  it('lists local-network IPv4 interfaces only: no loopback, link-local, IPv6 or public address; Tailscale only with the setting on', () => {
    const pc: Record<string, NetworkInterfaceInfo[]> = {
      lo: [ipv4('127.0.0.1', '255.0.0.0', true)],
      'Radmin VPN': [ipv4('26.204.152.2', '255.0.0.0')],
      'vEthernet (WSL)': [ipv4('172.30.16.1', '255.255.240.0')],
      Ethernet: [ipv4('192.168.0.193'), { address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '00:00:00:00:00:01', internal: false, cidr: 'fe80::1/64', scopeid: 4 }],
      APIPA: [ipv4('169.254.10.2', '255.255.0.0')],
      Tailscale: [ipv4('100.64.0.3', '255.255.255.255')],
    }
    expect(mdnsInterfaces(pc, false)).toEqual(['172.30.16.1', '192.168.0.193'])
    expect(mdnsInterfaces(pc, true)).toEqual(['172.30.16.1', '192.168.0.193', '100.64.0.3'])
  })

  it('announces and searches on every interface, each socket joined and sending on its own; follows a change; closes all on destroy', async () => {
    const fake = fakeBonjour()
    let addresses = ['192.168.0.193', '172.30.16.1']
    const backend = bonjourBackend({ create: fake.create, interfaces: () => addresses, warn: () => undefined })
    expect(fake.made).toEqual([])

    const announcement = backend.publish({ name: 'PC (11111111)', port: 52000, txt: { id: '11111111-1111-4111-8111-111111111111' } })
    const search = backend.browse({ up: () => undefined, down: () => undefined })
    expect(fake.made.map((instance) => instance.socket)).toEqual([
      { interface: '192.168.0.193', bind: '0.0.0.0' },
      { interface: '172.30.16.1', bind: '0.0.0.0' },
    ])
    expect(fake.made.map((instance) => [instance.published, instance.browsers])).toEqual([
      [[52000], 1],
      [[52000], 1],
    ])
    // No probe for the name: the sockets of one machine would take each other for a rival.
    expect(fake.made.map((instance) => instance.probes)).toEqual([[false], [false]])
    // The SRV target is worfy's own name, not the computer's: the OS answers for that one itself.
    expect(fake.made.map((instance) => instance.hosts)).toEqual([[local('worfy-11111111')], [local('worfy-11111111')]])
    expect(worfyHost('ABCDEF12-1111-4111-8111-111111111111')).toBe(local('worfy-abcdef12'))

    // WSL goes, Wi-Fi comes: the WSL socket says goodbye and closes, the new one announces and searches.
    addresses = ['192.168.0.193', '192.168.1.40']
    backend.refresh?.()
    await vi.waitFor(() => expect(fake.made[1]?.destroyed).toBe(true))
    expect(fake.made[1]).toMatchObject({ goodbyes: [52000], browsersStopped: 1 })
    expect(fake.made[0]).toMatchObject({ destroyed: false, published: [52000], browsers: 1 })
    expect(fake.made[2]).toMatchObject({ socket: { interface: '192.168.1.40', bind: '0.0.0.0' }, published: [52000], browsers: 1 })

    await announcement.stop()
    search.stop()
    expect([fake.made[0]?.goodbyes, fake.made[2]?.goodbyes]).toEqual([[52000], [52000]])
    backend.destroy()
    expect(fake.made.every((instance) => instance.destroyed)).toBe(true)
  })

  it('each socket announces and withdraws A records of its own interface only, for worfy\'s own name (the real records of bonjour-service)', async () => {
    type Record = { name: string; type: string; data: unknown; ttl: number }
    const ownNetworkInterfaces = os.networkInterfaces
    const { Registry } = (await import('bonjour-service/dist/lib/registry')) as unknown as { Registry: new (server: unknown) => { publish(config: object): BonjourLikeService } }
    const sent: { [address: string]: Record[][] } = {}
    const create = (socket: BonjourSocketOptions): BonjourLike => {
      const packets: Record[][] = (sent[socket.interface] = [])
      const server = {
        register: () => undefined,
        unregister: () => undefined,
        mdns: { respond: (records: Record[], done: () => void) => (packets.push(records.map((record) => ({ ...record }))), done()) },
      }
      const registry = new Registry(server)
      return { publish: (config) => registry.publish(config), find: () => ({ on: () => undefined, stop: () => undefined, update: () => undefined, expire: () => undefined }), destroy: () => undefined }
    }
    const backend = bonjourBackend({ create, interfaces: () => ['192.168.0.193', '172.30.16.1'], warn: () => undefined })
    const handle = backend.publish({ name: 'PC (83a67a58)', port: 62057, txt: { id: '83a67a58-1111-4111-8111-111111111111' } })
    await handle.stop()
    const hostRecords = (records: Record[]): Record[] => records.filter((record) => record.type === 'A' || record.type === 'AAAA')
    expect(Object.keys(sent)).toEqual(['192.168.0.193', '172.30.16.1'])
    for (const [address, packets] of Object.entries(sent)) {
      expect(packets.length, address).toBe(2)
      const [announced = [], goodbye = []] = packets
      expect(hostRecords(announced), address).toEqual([{ name: local('worfy-83a67a58'), type: 'A', ttl: 120, data: address }])
      expect(hostRecords(goodbye), address).toEqual([{ name: local('worfy-83a67a58'), type: 'A', ttl: 0, data: address }])
      expect(announced.find((record) => record.type === 'SRV')?.data).toMatchObject({ target: local('worfy-83a67a58'), port: 62057 })
    }
    // The view of the interfaces is gone once the calls return: the os module has its own function back.
    expect(os.networkInterfaces).toBe(ownNetworkInterfaces)
    backend.destroy()
  })

  it('stopping the link sends the goodbye on every socket before closing them all; a goodbye that never goes out holds it for the wait only', async () => {
    for (const silent of [false, true]) {
      const fake = fakeBonjour()
      const events: string[] = []
      const create = (socket: BonjourSocketOptions): BonjourLike => {
        const made = fake.create(socket)
        return {
          ...made,
          publish: (announcement) => {
            const service = made.publish(announcement)
            return {
              ...service,
              stop: (done?: () => void) => {
                events.push(`goodbye ${socket.interface}`)
                if (!silent) service.stop?.(done)
              },
            }
          },
          destroy: () => (events.push(`close ${socket.interface}`), made.destroy()),
        }
      }
      const backend = bonjourBackend({ create, interfaces: () => ['192.168.0.193', '172.30.16.1'], goodbyeWaitMs: 200, warn: () => undefined })
      const discovery = new LinkDiscovery({ backend, self: () => ({ id: '11111111-1111-4111-8111-111111111111', name: 'PC' }), isLinked: () => false, protocol: 1 })
      discovery.advertise(52000)
      discovery.browse('reconnect', true)
      const started = Date.now()
      await discovery.stop()
      expect(events, String(silent)).toEqual(['goodbye 192.168.0.193', 'goodbye 172.30.16.1', 'close 192.168.0.193', 'close 172.30.16.1'])
      expect(fake.made.every((instance) => instance.destroyed && instance.browsersStopped === 1)).toBe(true)
      if (silent) expect(Date.now() - started).toBeGreaterThanOrEqual(150)
      else expect(Date.now() - started).toBeLessThan(150)
    }
  })

  it('the app link: sockets on the machine interfaces, rebuilt when the network changes and when Tailscale is turned on, closed on stop', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    await bench.link(a, b)
    const fake = fakeBonjour()
    const network = { address: '192.168.0.193' }
    const read = (): Record<string, NetworkInterfaceInfo[]> => ({ lo0: [LOOPBACK], en0: [ipv4(network.address)], utun4: [ipv4('100.64.0.3', '255.255.255.255')] })
    const link = wireAppLink(a.service, { bonjour: true, mdnsCreate: fake.create, networkInterfaces: read, networkPollMs: 20 })
    const port = bench.portOf(a)
    const live = (): (string | undefined)[] => fake.made.filter((instance) => !instance.destroyed).map((instance) => instance.socket.interface)
    expect(live()).toEqual(['192.168.0.193'])
    expect(fake.made[0]?.published).toEqual([port])

    network.address = '10.0.0.7'
    await until(() => live().join() === '10.0.0.7')
    expect(fake.made.find((instance) => instance.socket.interface === '10.0.0.7')?.published.at(-1)).toBe(port)

    // Settings other than Tailscale leave the announcements alone: no goodbye, no new announcement.
    const announcements = (): number => fake.made.reduce((sum, instance) => sum + instance.published.length + instance.goodbyes.length, 0)
    const before = announcements()
    a.service.settings.set({ projectsAccess: true, keepAwake: false })
    a.service.settings.setLevel(b.service.machine.id, 'read')
    await pause(100)
    expect(announcements()).toBe(before)

    a.service.settings.set({ tailscale: true })
    await until(() => live().join() === '10.0.0.7,100.64.0.3')

    await stopLink(link)
    expect(live()).toEqual([])
  })

  it('of the addresses a worfy announces, one on a network of this machine is dialled first', () => {
    const interfaces = { en0: [ipv4('192.168.0.137')] }
    expect(onSameNetwork('192.168.0.193', interfaces)).toBe(true)
    expect(onSameNetwork('172.30.16.1', interfaces)).toBe(false)
    expect(onSameNetwork('192.168.1.193', interfaces)).toBe(false)
    const service = { host: 'DESKTOP-0000000', addresses: ['172.30.16.1', '172.19.208.1', '192.168.0.193'] }
    expect(dialAddress(service, (address) => onSameNetwork(address, interfaces))).toBe('192.168.0.193')
    expect(dialAddress(service)).toBe('172.30.16.1')
  })
})
