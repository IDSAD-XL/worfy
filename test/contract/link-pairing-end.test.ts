// How a pairing of two Machines ends on both sides (worfy-polish ticket 382): the side that showed the
// code (B) tells of the link and dials only once the other one (A) has stored it, however late the last
// message comes; a 401 to a link A did not confirm is asked again once; closing "Link a machine" on A
// cancels the attempt at any step, and neither side keeps anything. Every service runs over its own
// temporary data folder on 127.0.0.1 (test/contract/link-bench.ts).
import dns from 'node:dns'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import tls from 'node:tls'
import { WebSocket } from 'ws'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openLinkSocket } from '../../src/main/link/client'
import { generateCertificate } from '../../src/main/link/identity'
import { PAIR_PATH } from '../../src/main/link/messages'
import { stopLink, wireAppLink, type AppLink } from '../../src/main/link/service'
import type { LinkedMachineStore } from '../../src/main/link/store'
import { LinkBench, type BenchMachine } from './link-bench'
import { linkPairingHelpers } from './link-pairing-helpers'
import { ms } from '../time-scale'

const CLOSED_HERE = '"Link a machine" was closed while linking; nothing was linked'

let bench: LinkBench
const links: AppLink[] = []
const servers: Server[] = []
const { errors, rejection } = linkPairingHelpers(() => bench)

beforeEach(() => {
  bench = new LinkBench()
  errors.length = 0
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const link of links.splice(0)) await stopLink(link)
  for (const server of servers.splice(0)) server.close()
  // No pairing code and no token in the console output or in any error text a test met.
  expect(bench.leakedSecrets(errors)).toEqual([])
  await bench.close()
})

/** Keeps the connections of `machine` as the app does: it dials when it is linked. */
const keep = (machine: BenchMachine): void => void links.push(wireAppLink(machine.service, { bonjour: false }))
const names = (machine: BenchMachine): string[] => machine.service.linkedMachines().map((each) => each.name)
const online = (from: BenchMachine, to: BenchMachine): boolean => from.service.isConnected(to.service.machine.id)
const storeOf = (machine: BenchMachine): LinkedMachineStore => (machine.service as unknown as { store: LinkedMachineStore }).store
const forgotten = (): string[] => bench.captured.filter((line) => line.includes('is no longer linked'))
const pause = (time: number): Promise<void> => new Promise((done) => setTimeout(done, time))

/** Two Machines with "Link a machine" open on both, as the window asks for. */
async function twoOpen(overridesOfB: Parameters<LinkBench['machine']>[1] = {}): Promise<{ a: BenchMachine; b: BenchMachine; code: string; port: number }> {
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta', overridesOfB)
  await a.service.openLinking()
  const code = await bench.codeOf(b)
  return { a, b, code, port: bench.portOf(b) }
}

interface Held {
  /** Resolves once the sender hands the frame over; it is on its way from then on. */
  sent: Promise<WebSocket>
  /** Lets the frame go, and a close the sender asked for behind it. */
  release: () => void
}

/** Holds the pairing frame `type` on its way until release(): the other frames pass. */
function hold(type: string): Held {
  let release: () => void = () => undefined
  let handed: (ws: WebSocket) => void = () => undefined
  const sent = new Promise<WebSocket>((resolve) => (handed = resolve))
  const send = WebSocket.prototype.send
  vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function (this: WebSocket, data: unknown, ...rest: unknown[]) {
    const go = (): void => (send as (...args: unknown[]) => void).call(this, data, ...rest)
    if (typeof data !== 'string' || !data.startsWith(`{"t":"${type}"`)) return go()
    // The network keeps the order: a close sent after the frame waits behind it.
    let closed: Parameters<WebSocket['close']> | undefined
    this.close = (...args) => void (closed = args)
    release = () => {
      Reflect.deleteProperty(this, 'close')
      go()
      if (closed !== undefined) this.close(...closed)
    }
    // On a later turn, as anything else that happens to a worfy: the sender has gone on to its next wait.
    setImmediate(() => handed(this))
  })
  return { sent, release: () => release() }
}

/** The events of `machine`'s link in their order, for "linked is told after …". */
function eventsOf(machine: BenchMachine): string[] {
  const events: string[] = []
  machine.service.on('linked', ({ name }) => events.push(`linked ${name}`))
  machine.service.on('unlinked', ({ name }) => events.push(`unlinked ${name}`))
  machine.service.on('pairing-failed', ({ message }) => events.push(`failed: ${message}`))
  return events
}

describe('the last message of a pairing comes late', () => {
  it.each([0, 5, 20, 60])('by %i ms: both sides keep the link and connect', async (delay) => {
    const { a, b, code, port } = await twoOpen()
    keep(a)
    keep(b)
    const last = hold('pake6')
    const pairing = a.service.pair({ host: '127.0.0.1', port, code })
    await last.sent
    if (delay > 0) await pause(delay)
    last.release()
    expect((await pairing).name).toBe('beta')
    await expect.poll(() => [online(a, b), online(b, a)]).toEqual([true, true])
    expect([names(a), names(b)]).toEqual([['beta'], ['alpha']])
    expect(forgotten()).toEqual([])
  })

  it('B says "linked" and dials only once A has stored the link, a dial asked for meanwhile included', async () => {
    const { a, b, code, port } = await twoOpen()
    const events = eventsOf(b)
    const asked = vi.spyOn(storeOf(a), 'byToken')
    const last = hold('pake6')
    const pairing = a.service.pair({ host: '127.0.0.1', port, code })
    await last.sent
    // Bonjour, a change of network or a click on Reconnect may ask for a dial at any time.
    const dial = b.service.connect(a.service.machine.id)
    const typed = b.service.setAddress(a.service.machine.id, { host: '127.0.0.1', port: bench.portOf(a) })
    await pause(100)
    expect(names(b)).toEqual(['alpha'])
    expect(events).toEqual([])
    expect(asked).not.toHaveBeenCalled()
    last.release()
    await pairing
    await dial
    await typed
    expect(events).toEqual(['linked alpha'])
    expect(online(b, a)).toBe(true)
  })

  it('closing "Link a machine" on B then keeps the link: B has stored it', async () => {
    const { a, b, code, port } = await twoOpen()
    const last = hold('pake6')
    const pairing = a.service.pair({ host: '127.0.0.1', port, code })
    await last.sent
    await b.service.closeLinking()
    last.release()
    await pairing
    await b.service.connect(a.service.machine.id)
    expect([names(a), names(b)]).toEqual([['beta'], ['alpha']])
  })

  it('a Remove on B meanwhile is the last word: no "linked" after it', async () => {
    const { a, b, code, port } = await twoOpen()
    keep(a)
    const events = eventsOf(b)
    const last = hold('pake6')
    const pairing = a.service.pair({ host: '127.0.0.1', port, code })
    await last.sent
    b.service.revoke(a.service.machine.id)
    last.release()
    await pairing
    await expect.poll(() => names(a)).toEqual([])
    expect(events).toEqual(['unlinked alpha'])
    expect(names(b)).toEqual([])
  })

  it('a second linking meanwhile is told once, and the end of the first one changes nothing', async () => {
    const { a, b, code, port } = await twoOpen()
    const events = eventsOf(b)
    const last = hold('pake6')
    const first = rejection(a.service.pair({ host: '127.0.0.1', port, code }))
    const ws = await last.sent
    vi.restoreAllMocks()
    await a.service.pair({ host: '127.0.0.1', port, code: await bench.codeOf(b) })
    await expect.poll(() => events).toEqual(['linked alpha'])
    ws.terminate()
    await first
    await pause(50)
    expect(events).toEqual(['linked alpha'])
    await b.service.connect(a.service.machine.id)
  })

  it('stopping B meanwhile ends the wait: nothing is told, and a dial that waited does not start', async () => {
    const { a, b, code, port } = await twoOpen()
    const events = eventsOf(b)
    const last = hold('pake6')
    const pairing = rejection(a.service.pair({ host: '127.0.0.1', port, code }))
    const ws = await last.sent
    const dial = rejection(b.service.connect(a.service.machine.id))
    await b.service.stop()
    // Now, not when the 15 seconds are over.
    await expect.poll(() => ws.readyState).toBe(WebSocket.CLOSED)
    expect((await dial).message).toBe('the link is stopped')
    await pairing
    expect(events).toEqual([])
    expect(names(a)).toEqual([])
  })
})

it('turning "Link through Tailscale" off on B while it waits for A cuts that socket too', async () => {
  await bench.close()
  bench = new LinkBench({ peerAddresses: { remote: '100.64.0.3', local: '100.64.0.5' } })
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta')
  for (const each of [a, b]) each.service.settings.set({ tailscale: true })
  const code = await bench.codeOf(b)
  const last = hold('pake6')
  const pairing = rejection(a.service.pair({ host: '127.0.0.1', port: bench.portOf(b), code }))
  const ws = await last.sent
  b.service.settings.set({ tailscale: false })
  await pairing
  await expect.poll(() => ws.readyState).toBe(WebSocket.CLOSED)
  expect(names(a)).toEqual([])
})

describe('a link A did not confirm', () => {
  it('stays when the time of a step is over, and the socket is cut', async () => {
    const { a, b, code, port } = await twoOpen({ pairingStepTimeoutMs: 1_000 })
    const events = eventsOf(b)
    const last = hold('pake6')
    const pairing = rejection(a.service.pair({ host: '127.0.0.1', port, code }))
    const ws = await last.sent
    await expect.poll(() => events, { timeout: ms(5_000) }).toEqual(['linked alpha'])
    expect(names(b)).toEqual(['alpha'])
    await expect.poll(() => ws.readyState).toBe(WebSocket.CLOSED)
    await pairing
  })

  it('stays after one 401: the next dial, a little later, is let in', async () => {
    const { a, b, code, port } = await twoOpen()
    // The socket breaks before A closes it, and A is not ready for the first dial.
    vi.spyOn(WebSocket.prototype, 'close').mockImplementationOnce(function (this: WebSocket) {
      this.terminate()
    })
    const asked = vi.spyOn(storeOf(a), 'byToken').mockReturnValueOnce(undefined)
    keep(b)
    await a.service.pair({ host: '127.0.0.1', port, code })
    await expect.poll(() => online(b, a), { timeout: ms(5_000) }).toBe(true)
    expect(asked).toHaveBeenCalledTimes(2)
    expect([names(a), names(b)]).toEqual([['beta'], ['alpha']])
    expect(forgotten()).toEqual([])
    // It is a link like any other from now on: the next 401 is a Remove.
    asked.mockReturnValueOnce(undefined)
    await rejection(b.service.connect(a.service.machine.id))
    expect(names(b)).toEqual([])
  })

  it('is confirmed by a connection A opens: the next 401 is a Remove', async () => {
    const { a, b, code, port } = await twoOpen()
    vi.spyOn(WebSocket.prototype, 'close').mockImplementationOnce(function (this: WebSocket) {
      this.terminate()
    })
    const linked = new Promise((resolve) => b.service.once('linked', resolve))
    await a.service.pair({ host: '127.0.0.1', port, code })
    await linked
    await a.service.connect(b.service.machine.id)
    await expect.poll(() => online(b, a)).toBe(true)
    const asked = vi.spyOn(storeOf(a), 'byToken').mockReturnValue(undefined)
    expect((await rejection(b.service.connect(a.service.machine.id))).message).toMatch(/401/)
    expect(asked).toHaveBeenCalledTimes(1)
    expect(names(b)).toEqual([])
  })

  it('is confirmed by a connection A opened before the socket broke', async () => {
    const { a, b, code, port } = await twoOpen()
    // A's close is lost on the way.
    vi.spyOn(WebSocket.prototype, 'close').mockImplementationOnce(() => undefined)
    const last = hold('pake6')
    const pairing = a.service.pair({ host: '127.0.0.1', port, code })
    const ws = await last.sent
    last.release()
    await pairing
    await a.service.connect(b.service.machine.id)
    await expect.poll(() => online(b, a)).toBe(true)
    const linked = new Promise((resolve) => b.service.once('linked', resolve))
    ws.terminate()
    await linked
    const asked = vi.spyOn(storeOf(a), 'byToken').mockReturnValue(undefined)
    expect((await rejection(b.service.connect(a.service.machine.id))).message).toMatch(/401/)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('another dial in the pause after the first 401 waits for the retry: both end connected', async () => {
    const { a, b, code, port } = await twoOpen()
    vi.spyOn(WebSocket.prototype, 'close').mockImplementationOnce(function (this: WebSocket) {
      this.terminate()
    })
    const asked = vi.spyOn(storeOf(a), 'byToken').mockReturnValueOnce(undefined).mockReturnValueOnce(undefined)
    const linked = new Promise((resolve) => b.service.once('linked', resolve))
    await a.service.pair({ host: '127.0.0.1', port, code })
    await linked
    const ended: string[] = []
    const dial = b.service.connect(a.service.machine.id).then(() => ended.push('retry'))
    await expect.poll(() => asked.mock.calls.length).toBe(1)
    const typed = b.service.setAddress(a.service.machine.id, { host: '127.0.0.1', port: bench.portOf(a) }).then(() => ended.push('typed'))
    await Promise.all([dial, typed])
    expect(ended).toEqual(['retry', 'typed'])
    // The first dial and its retry, the typed one and the same again.
    expect(asked).toHaveBeenCalledTimes(4)
    expect(names(b)).toEqual(['alpha'])
    expect(online(b, a)).toBe(true)
    expect(forgotten()).toEqual([])
  })

  it.each(['stopped', 'removed'] as const)('is not dialled again once B is %s in the pause after the first 401', async (end) => {
    const { a, b, code, port } = await twoOpen()
    vi.spyOn(WebSocket.prototype, 'close').mockImplementationOnce(function (this: WebSocket) {
      this.terminate()
    })
    const asked = vi.spyOn(storeOf(a), 'byToken').mockReturnValueOnce(undefined)
    const linked = new Promise((resolve) => b.service.once('linked', resolve))
    await a.service.pair({ host: '127.0.0.1', port, code })
    await linked
    const dial = rejection(b.service.connect(a.service.machine.id))
    await expect.poll(() => asked.mock.calls.length).toBe(1)
    await pause(200)
    if (end === 'stopped') await b.service.stop()
    else b.service.revoke(a.service.machine.id)
    expect((await dial).message).toMatch(/401/)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('goes with the second 401: A stored nothing', async () => {
    const { a, b, code, port } = await twoOpen()
    const asked = vi.spyOn(storeOf(a), 'byToken')
    const last = hold('pake6')
    keep(b)
    const pairing = rejection(a.service.pair({ host: '127.0.0.1', port, code }))
    ;(await last.sent).terminate()
    await pairing
    await expect.poll(() => forgotten().length, { timeout: ms(5_000) }).toBe(1)
    expect([names(a), names(b)]).toEqual([[], []])
    expect(asked).toHaveBeenCalledTimes(2)
  })
})

describe('Remove right after linking', () => {
  it('on A: B is refused once and forgets it, without another try', async () => {
    const { a, b, code, port } = await twoOpen()
    keep(b)
    const asked = vi.spyOn(storeOf(a), 'byToken')
    await a.service.pair({ host: '127.0.0.1', port, code })
    a.service.revoke(b.service.machine.id)
    await expect.poll(() => forgotten().length).toBe(2)
    expect([names(a), names(b)]).toEqual([[], []])
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('on B, as it says "linked": A forgets it too', async () => {
    const { a, b, code, port } = await twoOpen()
    keep(a)
    b.service.once('linked', ({ id }) => b.service.revoke(id))
    await a.service.pair({ host: '127.0.0.1', port, code })
    await expect.poll(() => [names(a), names(b)]).toEqual([[], []])
  })
})

it('a 401 to the token of the link before does not take the new link', async () => {
  const { a, b, code, port } = await twoOpen()
  await a.service.pair({ host: '127.0.0.1', port, code })
  const id = b.service.machine.id
  vi.spyOn(storeOf(b), 'byToken').mockReturnValueOnce(undefined)
  const dial = rejection(a.service.connect(id))
  // As if the two were linked again while that dial was on its way.
  const { secrets } = a.service as unknown as { secrets: { set(key: string, value: string): void } }
  secrets.set(`outgoing:${id}`, 'x'.repeat(43))
  expect((await dial).message).toMatch(/linked again while connecting/)
  expect(names(a)).toEqual(['beta'])
})

it('a worfy of the version before as B, which closes the socket itself and dials at once, links as it did', async () => {
  const { a, b, code, port } = await twoOpen()
  keep(a)
  keep(b)
  const send = WebSocket.prototype.send
  vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function (this: WebSocket, data: unknown, ...rest: unknown[]) {
    ;(send as (...args: unknown[]) => void).call(this, data, ...rest)
    if (typeof data === 'string' && data.startsWith('{"t":"pake6"')) this.close(1000, 'linked')
  })
  await a.service.pair({ host: '127.0.0.1', port, code })
  await expect.poll(() => [online(a, b), online(b, a)]).toEqual([true, true])
  expect(forgotten()).toEqual([])
})

describe('closing "Link a machine" on the side that typed the code', () => {
  it.each(['pake2', 'pake4'])('while %s of the other side is on its way: neither side keeps anything', async (frame) => {
    const { a, b, code, port } = await twoOpen()
    const events = eventsOf(b)
    const late = hold(frame)
    const pairing = rejection(a.service.pair({ host: '127.0.0.1', port, code }))
    await late.sent
    await a.service.closeLinking()
    late.release()
    expect((await pairing).message).toBe(CLOSED_HERE)
    await expect.poll(() => events).toEqual(['failed: the other Machine closed the connection while linking; nothing was linked'])
    expect([names(a), names(b)]).toEqual([[], []])
  })

  it('once B has stored the link and its last message is on its way: B drops the link', async () => {
    const { a, b, code, port } = await twoOpen()
    keep(b)
    const events = eventsOf(b)
    const asked = vi.spyOn(storeOf(a), 'byToken')
    const last = hold('pake6')
    const pairing = rejection(a.service.pair({ host: '127.0.0.1', port, code }))
    await last.sent
    expect(names(b)).toEqual(['alpha'])
    const closing = a.service.closeLinking()
    // It still comes while A's socket closes: A stores nothing any more.
    last.release()
    await closing
    expect((await pairing).message).toBe(CLOSED_HERE)
    await expect.poll(() => events).toEqual(['unlinked alpha', 'failed: the other Machine did not keep the link: linking was closed or refused there; nothing was linked'])
    expect([names(a), names(b)]).toEqual([[], []])
    expect(asked).not.toHaveBeenCalled()
  })

  it('right behind its last message leaves an earlier link of the two as it was', async () => {
    const { a, b, code, port } = await twoOpen()
    await a.service.pair({ host: '127.0.0.1', port, code })
    await b.service.connect(a.service.machine.id)
    const events = eventsOf(b)
    const send = WebSocket.prototype.send
    vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function (this: WebSocket, data: unknown, ...rest: unknown[]) {
      const last = typeof data === 'string' && data.startsWith('{"t":"pake5"')
      // Both go out in one packet.
      const { _socket: socket } = this as unknown as { _socket: Socket }
      if (last) socket.cork()
      ;(send as (...args: unknown[]) => void).call(this, data, ...rest)
      if (!last) return
      void a.service.closeLinking()
      socket.uncork()
    })
    expect((await rejection(a.service.pair({ host: '127.0.0.1', port, code: await bench.codeOf(b) }))).message).toBe(CLOSED_HERE)
    await expect.poll(() => events).toEqual(['failed: the other Machine closed the connection while linking; nothing was linked'])
    await a.service.connect(b.service.machine.id)
    await b.service.connect(a.service.machine.id)
    expect([names(a), names(b)]).toEqual([['beta'], ['alpha']])
  })

  it('stopping A cancels the attempt too', async () => {
    const { a, b, code, port } = await twoOpen()
    const events = eventsOf(b)
    const late = hold('pake4')
    const pairing = rejection(a.service.pair({ host: '127.0.0.1', port, code }))
    await late.sent
    await a.service.stop()
    late.release()
    expect((await pairing).message).toBe(CLOSED_HERE)
    await expect.poll(() => events).toEqual(['failed: the other Machine closed the connection while linking; nothing was linked'])
    expect([names(a), names(b)]).toEqual([[], []])
  })

  it('a link A cannot store is dropped by B too', async () => {
    const { a, b, code, port } = await twoOpen()
    const events = eventsOf(b)
    vi.spyOn(a.service.settings, 'setLevel').mockImplementationOnce(() => {
      throw new Error('the disk is full')
    })
    expect((await rejection(a.service.pair({ host: '127.0.0.1', port, code }))).message).toBe('the disk is full')
    await expect.poll(() => events.at(-1)).toMatch(/did not keep the link/)
    expect([names(a), names(b)]).toEqual([[], []])
  })

  it('once A has stored the link, it stays on both sides', async () => {
    const { a, b, code, port } = await twoOpen()
    await a.service.pair({ host: '127.0.0.1', port, code })
    await a.service.closeLinking()
    await b.service.connect(a.service.machine.id)
    expect([names(a), names(b)]).toEqual([['beta'], ['alpha']])
  })

  it('a peer that never answers the close holds the cancel for a second only', async () => {
    const { a, b, code, port } = await twoOpen()
    const late = hold('pake2')
    const pairing = rejection(a.service.pair({ host: '127.0.0.1', port, code }))
    const ws = await late.sent
    // B does not read A's close frame: ws itself would wait 30 seconds for the answer.
    ;(ws as unknown as { _socket: Socket })._socket.removeAllListeners('data')
    const started = Date.now()
    await a.service.closeLinking()
    expect((await pairing).message).toBe(CLOSED_HERE)
    // And the step itself waits 15 seconds.
    expect(Date.now() - started).toBeLessThan(ms(2_000))
    ws.terminate()
    expect(names(b)).toEqual([])
  })

  describe('while the address is dialled', () => {
    /** A server on 127.0.0.1 with the sockets it took; `answer` acts on each. */
    async function takes(answer: (socket: Socket) => void): Promise<{ port: number; sockets: Socket[] }> {
      const sockets: Socket[] = []
      const server = createServer((socket) => {
        sockets.push(socket)
        socket.on('error', () => undefined)
        answer(socket)
      })
      servers.push(server)
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      return { port: (server.address() as AddressInfo).port, sockets }
    }

    it('and TLS is not answered: the dial ends, and its socket closes', async () => {
      const a = await bench.machine('alpha')
      await a.service.openLinking()
      const silent = await takes((socket) => void socket.resume())
      const pairing = rejection(a.service.pair({ host: '127.0.0.1', port: silent.port, code: '123456' }))
      await expect.poll(() => silent.sockets.length).toBe(1)
      await a.service.closeLinking()
      expect((await pairing).message).toBe(CLOSED_HERE)
      await expect.poll(() => silent.sockets[0]?.closed).toBe(true)
    })

    it('and the upgrade is not answered: the same', async () => {
      const a = await bench.machine('alpha')
      await a.service.openLinking()
      const own = await generateCertificate('silent')
      let requested = false
      const silent = await takes((socket) => {
        const secure = new tls.TLSSocket(socket, { isServer: true, key: own.key, cert: own.certificate, minVersion: 'TLSv1.3' })
        secure.on('error', () => undefined)
        secure.on('data', () => (requested = true))
      })
      const pairing = rejection(a.service.pair({ host: '127.0.0.1', port: silent.port, code: '123456' }))
      await expect.poll(() => requested).toBe(true)
      await a.service.closeLinking()
      expect((await pairing).message).toBe(CLOSED_HERE)
      await expect.poll(() => silent.sockets[0]?.closed).toBe(true)
    })

    it('and the name is still looked up: nothing is dialled when the answer comes', async () => {
      const a = await bench.machine('alpha')
      await a.service.openLinking()
      const silent = await takes((socket) => void socket.resume())
      let answer: (() => void) | undefined
      vi.spyOn(dns, 'lookup').mockImplementation(((_host: string, _options: unknown, done: (...args: unknown[]) => void) => {
        answer = () => done(null, [{ address: '127.0.0.1', family: 4 }])
      }) as never)
      const pairing = rejection(a.service.pair({ host: 'beta', port: silent.port, code: '123456' }))
      await expect.poll(() => answer).toBeDefined()
      await a.service.closeLinking()
      expect((await pairing).message).toBe(CLOSED_HERE)
      answer?.()
      await pause(50)
      expect(silent.sockets).toEqual([])
    })

    it('and was cancelled before it started: it ends too', async () => {
      const own = await generateCertificate('alpha')
      const silent = await takes((socket) => void socket.resume())
      const dial = rejection(openLinkSocket({ host: '127.0.0.1', port: silent.port, path: PAIR_PATH, key: own.key, certificate: own.certificate, signal: AbortSignal.abort() }))
      expect((await dial).message).toMatch(/closed|cancelled|hang up/)
    })

    it('and this Machine does not listen yet: nothing is looked up or dialled', async () => {
      const a = await bench.machine('alpha')
      const lookup = vi.spyOn(dns, 'lookup')
      const pairing = rejection(a.service.pair({ host: 'beta', port: 1, code: '123456' }))
      await a.service.closeLinking()
      expect((await pairing).message).toBe(CLOSED_HERE)
      expect(lookup.mock.calls.filter(([host]) => host === 'beta')).toEqual([])
    })
  })
})
