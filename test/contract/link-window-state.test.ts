// What the windows of this Machine are told without asking (worfy-polish ticket 383): the new addresses
// after a change of network, and why a Linked machine that answers stays offline when it speaks another
// link protocol. The real `link` handlers over a real service on the bench, wired as the app wires it
// (wireAppLink), and a window that records each `link.changed`.
import type { IpcMainInvokeEvent } from 'electron'
import dns from 'node:dns'
import { EventEmitter } from 'node:events'
import { createServer, type Server } from 'node:https'
import type { NetworkInterfaceInfo } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HealthReports } from '../../src/main/first-run/health-reports'
import { OTHER_PROTOCOL_HINT } from '../../src/main/ipc/link'
import { registerIpc } from '../../src/main/ipc/index'
import { LinkConnections } from '../../src/main/link/connections'
import { PhoneKeepAwake } from '../../src/main/link/keep-awake'
import { LinkService, stopLink, wireAppLink, type AppLink, type WireAppLinkOptions } from '../../src/main/link/service'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { LinkedMachineView, LinkState } from '../../src/shared/ipc/link'
import { LinkBench, type BenchMachine } from './link-bench'
import { linkPairingHelpers } from './link-pairing-helpers'

const app = vi.hoisted(() => ({ link: undefined as AppLink | undefined, told: [] as LinkState[] }))

vi.mock('../../src/main/link/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/link/service')>()),
  appLink: () => app.link,
  appLinkService: () => app.link?.service,
}))

vi.mock('electron', () => {
  const window = { isDestroyed: () => false, webContents: { id: 1, isDestroyed: () => false, send: (_channel: string, state: LinkState) => void app.told.push(state) } }
  return { BrowserWindow: { getAllWindows: () => [window] } }
})

let bench: LinkBench
const servers: Server[] = []
const { certificateOf, secretsOf } = linkPairingHelpers(() => bench)

beforeEach(() => {
  bench = new LinkBench()
})

afterEach(async () => {
  vi.restoreAllMocks()
  const link = app.link
  app.link = undefined
  if (link !== undefined) await stopLink(link)
  for (const server of servers.splice(0)) server.close()
  expect(bench.leakedSecrets([JSON.stringify(app.told)])).toEqual([])
  app.told.length = 0
  await bench.close()
})

type Handler = (event: IpcMainInvokeEvent, input: unknown) => Promise<IpcResult<unknown>>

/** Makes `service` the app's link and opens `channel` as a window does: from then on app.told records what main sends. */
async function windowOn(service: LinkService, channel: 'link.open' | 'link.state', options: Partial<WireAppLinkOptions> = {}): Promise<{ link: AppLink; state: LinkState; call: (name: string, input?: unknown) => Promise<IpcResult<unknown>> }> {
  const link = wireAppLink(service, { bonjour: false, ...options })
  app.link = link
  const handlers = new Map<string, Handler>()
  await registerIpc(
    { handle: (name, listener) => handlers.set(name, listener as Handler) },
    { modules: { './link.ts': () => import('../../src/main/ipc/link').then((module) => module.default) }, isTrustedSender: () => true },
  )
  const sender = { id: 1, send: () => undefined, isDestroyed: () => false, once: () => undefined }
  const call = (name: string, input?: unknown): Promise<IpcResult<unknown>> => {
    const handler = handlers.get(`${IPC_CHANNEL_PREFIX}${name}`)
    if (handler === undefined) throw new Error(`${name}: not registered`)
    return handler({ senderFrame: { url: 'app://worfy/index.html' }, sender } as unknown as IpcMainInvokeEvent, input)
  }
  const result = await call(channel)
  if (!result.ok) throw new Error(`${channel}: ${result.error}`)
  return { link, state: result.value as LinkState, call }
}

/** The row of the one Linked machine in the last state the window was sent. */
const row = (): LinkedMachineView | undefined => app.told.at(-1)?.linked[0]

it('the open "Link a machine" gets the new address of this Machine after a change of network', async () => {
  let address = '192.168.1.20'
  const interfaces = (): Record<string, NetworkInterfaceInfo[]> => ({
    en0: [{ address, netmask: '255.255.255.0', family: 'IPv4', mac: '02:00:00:00:00:01', internal: false, cidr: `${address}/24` }],
  })
  const a = await bench.machine('alpha')
  await a.service.stop()
  a.service = await LinkService.start({ dataDir: a.dataDir, buildKind: 'packaged', buildVersion: '0.2.0+bench', listenHost: '127.0.0.1', listInterfaces: true, hostname: () => 'alpha', networkInterfaces: interfaces })
  const { state } = await windowOn(a.service, 'link.open', { networkInterfaces: interfaces, networkPollMs: 20 })
  const port = bench.portOf(a)
  expect(state.addresses).toEqual([`192.168.1.20:${port}`])
  // What opening itself sent is out of the way: only the change of network speaks from here on.
  await expect.poll(() => app.told.length).toBeGreaterThan(0)
  app.told.length = 0

  address = '10.0.0.7'
  await expect.poll(() => app.told.at(-1)?.addresses).toEqual([`10.0.0.7:${port}`])
  expect(app.told.at(-1)?.linking).toMatchObject({ open: true, code: a.service.pairingCode()?.code })
})

it('a phone in the windows: its platform, when it was last connected, no hint, and no dial at the person\'s wish (worfy-mobile ticket 02)', async () => {
  const desk = await bench.machine('desk', { platform: 'windows' })
  const phone = await bench.machine('phone', { platform: 'ios' })
  await bench.link(phone, desk)
  const { call } = await windowOn(desk.service, 'link.state')
  const keeper = new LinkConnections(phone.service, { firstDelayMs: 10, maxDelayMs: 20 })
  keeper.start()
  const { id } = phone.service.machine
  await expect.poll(() => row()).toMatchObject({ id, state: 'online', platform: 'ios' })

  // The iPhone is put away: the row says when it last answered, not when its connection ended a minute later.
  keeper.stop()
  const heardAt = bench.now
  bench.advance(60_000)
  await phone.service.stop()
  await expect.poll(() => row()?.state).toBe('unavailable')
  expect(row()).toMatchObject({ platform: 'ios', lastSeen: heardAt })
  expect(row()?.hint).toBeUndefined()

  const dials = vi.spyOn(desk.service, 'connect')
  for (const [channel, input] of [['link.reconnect', { id }], ['link.setAddress', { id, address: '127.0.0.1:9' }]] as const) {
    const answer = await call(channel, input)
    expect(answer.ok ? null : answer.error).toContain('An iPhone connects by itself: open worfy on it')
  }
  expect(dials).not.toHaveBeenCalled()
  const removed = await call('link.revoke', { id })
  expect(removed).toMatchObject({ ok: true, value: { linked: [] } })
})

it('the keep-awake of a phone in the windows: there with a phone alone, and told when the plug is pulled (worfy-mobile ticket 13)', async () => {
  const desk = await bench.machine('desk', { platform: 'mac' })
  const phone = await bench.machine('phone', { platform: 'ios' })
  await bench.link(phone, desk)
  const { id } = phone.service.machine
  let battery = false
  const power = Object.assign(new EventEmitter(), { isOnBatteryPower: () => battery })
  let held = false
  const blocker = { get held() { return held }, start: () => void (held = true), stop: () => void (held = false) }
  const { state, link, call } = await windowOn(desk.service, 'link.state', { phoneAwake: (service) => new PhoneKeepAwake(service, power, blocker) })
  expect(state.phoneAwake).toEqual({ on: true, now: 'no-access' })
  await call('link.setAccess', { projectsAccess: true })
  expect(await call('link.setMachineAccess', { id, access: 'all' })).toMatchObject({ ok: true, value: { phoneAwake: { on: true, now: 'awake' } } })
  expect(held).toBe(true)

  battery = true
  power.emit('on-battery')
  await expect.poll(() => app.told.at(-1)?.phoneAwake).toEqual({ on: true, now: 'battery' })
  battery = false
  power.emit('on-ac')
  await expect.poll(() => app.told.at(-1)?.phoneAwake).toEqual({ on: true, now: 'awake' })

  expect(await call('link.setPhoneAwake', { phoneAwake: false })).toMatchObject({ ok: true, value: { phoneAwake: { on: false, now: 'off' }, keepAwake: true } })
  expect(held).toBe(false)
  await call('link.setPhoneAwake', { phoneAwake: true })
  expect(held).toBe(true)
  const removed = await call('link.revoke', { id })
  expect(removed.ok ? (removed.value as LinkState).phoneAwake : removed.error).toBeUndefined()
  expect(held).toBe(false)
  // Quit stops the link: it follows the power no more.
  app.link = undefined
  await stopLink(link)
  expect(power.eventNames()).toEqual([])
})

/** The words of a refusal, which the other side chooses. */
const THEIR_WORDS = 'worfy link protocol mismatch: words of the other side'

/** A worfy of another link protocol on `port` of `host`, with the key and certificate of `machine`: it answers every upgrade with 400. */
async function otherProtocolOn(machine: BenchMachine, port: number, host = '127.0.0.1'): Promise<{ server: Server; asked: () => number }> {
  let asked = 0
  const server = createServer({ key: secretsOf(machine)['machine-key'] ?? '', cert: certificateOf(machine), minVersion: 'TLSv1.3', requestCert: true, rejectUnauthorized: false })
  server.on('upgrade', (_request, socket) => {
    asked += 1
    socket.on('error', () => undefined)
    socket.end(`HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: ${THEIR_WORDS.length}\r\n\r\n${THEIR_WORDS}`)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(port, host, resolve))
  return { server, asked: () => asked }
}

const closed = (server: Server): Promise<void> => new Promise((done) => server.close(() => done()))

/** alpha linked to beta, and beta gone: its port is free. */
async function betaGone(): Promise<{ a: BenchMachine; b: BenchMachine; port: number }> {
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta')
  await bench.link(a, b)
  const port = bench.portOf(b)
  await b.service.stop()
  return { a, b, port }
}

it('a Linked machine of another link protocol gets a hint of this Machine\'s own words, until it connects', async () => {
  const { a, b, port } = await betaGone()
  const { server } = await otherProtocolOn(b, port)
  await windowOn(a.service, 'link.state', { retry: { firstDelayMs: 20, maxDelayMs: 50 } })

  await expect.poll(() => row()).toMatchObject({ state: 'unavailable', certificateChanged: false, hint: OTHER_PROTOCOL_HINT })
  expect(OTHER_PROTOCOL_HINT).toContain('Update worfy on both computers')
  expect(JSON.stringify(app.told)).not.toContain('words of the other side')
  expect(bench.captured.filter((line) => line.includes(THEIR_WORDS))).toHaveLength(1)

  // beta was updated: the next retry connects.
  await closed(server)
  await bench.restart(b)
  expect(bench.portOf(b)).toBe(port)
  await expect.poll(() => row()?.state).toBe('online')
  expect(row()?.hint).toBeUndefined()
})

it('the hint goes once the Machine does not answer any more', async () => {
  const { a, b, port } = await betaGone()
  const { server } = await otherProtocolOn(b, port)
  await windowOn(a.service, 'link.state', { retry: { firstDelayMs: 20, maxDelayMs: 50 } })
  await expect.poll(() => row()?.hint).toBe(OTHER_PROTOCOL_HINT)
  await closed(server)
  await expect.poll(() => row()?.hint).toBeUndefined()
  expect(row()?.state).toBe('unavailable')
})

it('its refusal takes back "Certificate changed" and the Health check row: the certificate was checked first; the 400 of another host does not', async () => {
  const { a, b, port } = await betaGone()
  const reports = new HealthReports()
  const checks = (): number => (reports.current()?.checks ?? []).filter((check) => check.id === 'linked-machine').length
  await a.service.stop()
  a.service = await LinkService.start({ dataDir: a.dataDir, buildKind: 'packaged', buildVersion: '0.2.0+bench', listenHost: '127.0.0.1', hostname: () => 'alpha', networkInterfaces: () => ({}), health: reports })
  const other = await otherProtocolOn(await bench.machine('other'), port)
  const { link } = await windowOn(a.service, 'link.state', { retry: { firstDelayMs: 20, maxDelayMs: 50 } })
  await expect.poll(() => row()).toMatchObject({ state: 'unavailable', certificateChanged: true })
  expect(row()?.hint).toBeUndefined()
  expect(checks()).toBe(1)
  expect(other.asked()).toBe(0)

  await closed(other.server)
  await otherProtocolOn(b, port)
  await expect.poll(() => row()).toMatchObject({ certificateChanged: false, hint: OTHER_PROTOCOL_HINT })
  expect(checks()).toBe(0)
  expect(link.service.isConnected(b.service.machine.id)).toBe(false)
})

it('an old copy of beta that refuses the protocol at one name does not hide beta at the next one', async () => {
  const { a, b, port } = await betaGone()
  const copy = await otherProtocolOn(b, port, '::1')
  await bench.restart(b)
  expect(bench.portOf(b)).toBe(port)
  const { store } = a.service as unknown as { store: { touch(id: string, change: Record<string, unknown>): void } }
  store.touch(b.service.machine.id, { address: 'gone.test', localName: '::1', tailnetName: 'localhost' })
  a.service.settings.set({ tailscale: true })
  vi.spyOn(dns, 'lookup').mockImplementation(((host: string, _options: unknown, done: (...args: unknown[]) => void) =>
    host === 'localhost' ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(Object.assign(new Error('not found'), { code: 'ENOTFOUND' }))) as never)
  await a.service.connect(b.service.machine.id)
  expect(copy.asked()).toBe(1)
  expect(a.service.isConnected(b.service.machine.id)).toBe(true)
})

it('an announced address neither takes the hint back nor gives one with another certificate', async () => {
  const { a, b, port } = await betaGone()
  const other = await bench.machine('other')
  const foreign = await otherProtocolOn(other, 0)
  const foreignPort = (foreign.server.address() as { port: number }).port
  const { link } = await windowOn(a.service, 'link.state', { retry: { firstDelayMs: 60_000, maxDelayMs: 60_000 } })
  const id = b.service.machine.id
  const error = (): string | undefined => link.connections.lastError(id)?.message
  await expect.poll(error).toContain('could not reach')

  // A stranger announced as beta: its certificate is not beta's, so it is not even asked.
  link.connections.seen(id, '127.0.0.1', foreignPort)
  await expect.poll(error).toContain('is not Machine')
  expect(foreign.asked()).toBe(0)
  await expect.poll(() => row()?.dialing).toBeUndefined()
  expect(row()?.hint).toBeUndefined()

  await otherProtocolOn(b, port)
  link.connections.reconnect(id)
  await expect.poll(() => row()?.hint).toBe(OTHER_PROTOCOL_HINT)
  link.connections.seen(id, '127.0.0.1', foreignPort)
  await expect.poll(error).toContain('is not Machine')
  await expect.poll(() => row()?.dialing).toBeUndefined()
  expect(row()?.hint).toBe(OTHER_PROTOCOL_HINT)
})

it.each(['at its .local name', 'where Bonjour sees it', 'at its remembered address, and Bonjour names a dead one'] as const)('the Machine of another protocol answers %s: the same hint', async (where) => {
  const { a, b, port } = await betaGone()
  const id = b.service.machine.id
  const remembered = where.startsWith('at its remembered')
  const { server, asked } = await otherProtocolOn(b, remembered ? port : 0)
  const at = (server.address() as { port: number }).port
  if (where === 'at its .local name') {
    const name = 'beta-moved.test'
    const { store } = a.service as unknown as { store: { touch(id: string, change: Record<string, unknown>): void } }
    store.touch(id, { address: '::1', port: at, localName: name })
    const lookup = dns.lookup.bind(dns)
    vi.spyOn(dns, 'lookup').mockImplementation(((host: string, options: dns.LookupOptions, done: (...args: unknown[]) => void) =>
      host === name ? done(null, [{ address: '127.0.0.1', family: 4 }]) : lookup(host, options, done as never)) as never)
  }
  // Bonjour is off here: what it would see is told by hand, once the link is wired. The dial of the start does not wait for that.
  const seenAt = where === 'at its .local name' ? undefined : { host: '127.0.0.1', port: remembered ? 1 : at }
  vi.spyOn(LinkConnections.prototype as unknown as { attempt: () => Promise<void> }, 'attempt').mockRejectedValueOnce(new Error('not yet'))
  const { link } = await windowOn(a.service, 'link.state', { retry: { firstDelayMs: 60_000, maxDelayMs: 60_000 } })
  vi.spyOn(link.connections as unknown as { seenAt: () => unknown }, 'seenAt').mockReturnValue(seenAt)
  link.connections.reconnect(id)
  await expect.poll(() => row()?.hint).toBe(OTHER_PROTOCOL_HINT)
  expect(asked()).toBe(1)
  expect(row()?.certificateChanged).toBe(false)
})
