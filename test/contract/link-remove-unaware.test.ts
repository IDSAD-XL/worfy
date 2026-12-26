// "Remove" of a Machine that is not connected (worfy-polish ticket 486): the link server lives on for as long as the
// other side may take to dial, with nothing but the refusal, so that side forgets this Machine too and keeps no row
// "Offline" for good. Every service runs over its own temporary data folder on 127.0.0.1 (link-bench.ts).
import { connect as netConnect } from 'node:net'
import { WebSocket } from 'ws'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DIAL_TIMEOUT_MS, openLinkSocket } from '../../src/main/link/client'
import { LinkConnections } from '../../src/main/link/connections'
import { generateCertificate } from '../../src/main/link/identity'
import { CONNECT_PATH, PAIR_PATH } from '../../src/main/link/messages'
import { REFUSE_REMOVED_MS, stopLink, wireAppLink, type AppLink } from '../../src/main/link/service'
import { ms } from '../time-scale'
import { LinkBench, type BenchMachine, type MachineOverrides } from './link-bench'

let bench: LinkBench
const links: AppLink[] = []

beforeEach(() => {
  bench = new LinkBench()
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const link of links.splice(0)) await stopLink(link)
  expect(bench.leakedSecrets()).toEqual([])
  await bench.close()
})

/** Keeps the connections of `machine` as the app does, with short pauses. */
const keep = (machine: BenchMachine): void => void links.push(wireAppLink(machine.service, { bonjour: false, retry: { firstDelayMs: 50, maxDelayMs: 100 } }))
const names = (machine: BenchMachine): string[] => machine.service.linkedMachines().map((each) => each.name)
const until = (done: () => boolean): Promise<void> => expect.poll(done, { timeout: ms(5_000) }).toBe(true)

/** Whether something accepts TCP connections on 127.0.0.1:port. */
const accepts = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = netConnect({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })

/** A time to refuse that no other timer has. */
const WAIT_MS = 61_234

/** The waits of WAIT_MS from now on, in the order they start: whether each is over or cleared, and its end, run by hand. */
function watchWaits(): { ended: (n: number) => boolean; end: (n: number) => void; count: () => number } {
  const waits: { timer: unknown; run: () => void }[] = []
  const cleared = new Set<unknown>()
  const start = globalThis.setTimeout
  const stop = globalThis.clearTimeout
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: (...args: unknown[]) => void, delay?: number, ...rest: unknown[]) => {
    const timer = start(() => run(...rest), delay)
    if (delay === WAIT_MS) waits.push({ timer, run })
    return timer
  }) as typeof setTimeout)
  vi.spyOn(globalThis, 'clearTimeout').mockImplementation((timer) => {
    cleared.add(timer)
    stop(timer)
  })
  const ended = (n: number): boolean => cleared.has(waits[n]?.timer)
  return { ended, end: (n) => (ended(n) ? undefined : waits[n]?.run()), count: () => waits.length }
}

/** Two linked Machines without a connection; `b` is about to remove `a`. The port is the one `b` listened on. */
async function apart(overridesOfB: MachineOverrides = {}): Promise<{ a: BenchMachine; b: BenchMachine; port: number }> {
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta', overridesOfB)
  await bench.link(a, b)
  return { a, b, port: bench.portOf(b) }
}

describe('the last Linked machine is removed while it is not connected', () => {
  it('it learns it from its next dial and forgets this Machine too', async () => {
    const { a, b } = await apart()
    b.service.revoke(a.service.machine.id)
    await b.service.settled()
    expect([names(a), names(b)]).toEqual([['beta'], []])
    keep(a)
    await until(() => names(a).length === 0)
  })

  it('also while it still stores the link it was just given', async () => {
    const a = await bench.machine('alpha')
    const b = await bench.machine('beta')
    keep(a)
    keep(b)
    const code = await bench.codeOf(b)
    // The last message of the pairing is on its way: B has stored the link, A has not.
    let release = (): void => undefined
    const send = WebSocket.prototype.send
    const sent = new Promise<void>((resolve) => {
      vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function (this: WebSocket, data: unknown, ...rest: unknown[]) {
        const go = (): void => (send as (...args: unknown[]) => void).call(this, data, ...rest)
        if (typeof data !== 'string' || !data.startsWith('{"t":"pake6"')) return go()
        release = go
        setImmediate(resolve)
      })
    })
    const pairing = a.service.pair({ host: '127.0.0.1', port: bench.portOf(b), code })
    await sent
    expect(names(b)).toEqual(['alpha'])
    b.service.revoke(a.service.machine.id)
    await b.service.closeLinking()
    release()
    await pairing
    await until(() => names(a).length === 0)
    expect(names(b)).toEqual([])
  })

  it('for that time the server gives nothing but the refusal, and nobody is told that it listens', async () => {
    const { a, b, port } = await apart()
    const told: boolean[] = []
    b.service.on('status', ({ listening }) => told.push(listening))
    b.service.revoke(a.service.machine.id)
    await b.service.settled()
    expect(b.service.status()).toMatchObject({ listening: false, port: null })
    expect(b.service.addresses()).toEqual([])
    expect(told).toEqual([false])
    const { key, certificate } = await generateCertificate('stranger')
    const dial = { host: '127.0.0.1', port, key, certificate }
    await expect(openLinkSocket({ ...dial, path: PAIR_PATH })).rejects.toMatchObject({ kind: 'refused' })
    await expect(openLinkSocket({ ...dial, path: CONNECT_PATH, token: 'x'.repeat(43) })).rejects.toMatchObject({ kind: 'unauthorized' })
    expect(names(b)).toEqual([])
  })

  it('then it closes', async () => {
    const { a, b, port } = await apart({ refuseRemovedMs: 200 })
    b.service.revoke(a.service.machine.id)
    await expect.poll(() => accepts(port), { timeout: ms(5_000) }).toBe(false)
  })

  it('the time covers the longest pause between two dials and a dial of every address', async () => {
    const { a } = await apart()
    expect(REFUSE_REMOVED_MS).toBeGreaterThan(new LinkConnections(a.service).delayFor(99) + 8 * DIAL_TIMEOUT_MS)
    expect(REFUSE_REMOVED_MS).toBeLessThan(120_000)
  })

  it('a stop does not wait for it', async () => {
    const { a, b, port } = await apart()
    b.service.revoke(a.service.machine.id)
    await b.service.settled()
    await b.service.stop()
    expect(await accepts(port)).toBe(false)
  })

  it('"Link a machine" opened meanwhile works as ever, and the new link keeps the server after that time', async () => {
    const { a, b, port } = await apart({ refuseRemovedMs: 300 })
    b.service.revoke(a.service.machine.id)
    await b.service.settled()
    const told: (number | null)[] = []
    b.service.on('status', (status) => told.push(status.port))
    await bench.link(a, b)
    expect(told).toEqual([port])
    await new Promise((done) => setTimeout(done, 500))
    expect(b.service.status()).toMatchObject({ listening: true, port })
    await a.service.connect(b.service.machine.id)
    expect([names(a), names(b)]).toEqual([['beta'], ['alpha']])
  })
})

describe('each removed Machine has its own wait', () => {
  it('the answer of one does not end the wait for the other', async () => {
    const { a, b, port } = await apart({ refuseRemovedMs: WAIT_MS })
    const c = await bench.machine('gamma')
    await bench.link(c, b)
    await c.service.connect(b.service.machine.id)
    const waits = watchWaits()
    b.service.revoke(a.service.machine.id)
    b.service.revoke(c.service.machine.id)
    await until(() => waits.ended(1))
    await b.service.settled()
    expect([names(c), waits.ended(0), await accepts(port)]).toEqual([[], false, true])
    keep(a)
    await until(() => names(a).length === 0)
  })

  it('removed, linked and removed again: the first wait does not cut the second one short', async () => {
    const { a, b, port } = await apart({ refuseRemovedMs: WAIT_MS })
    const waits = watchWaits()
    b.service.revoke(a.service.machine.id)
    await bench.link(a, b)
    b.service.revoke(a.service.machine.id)
    expect(waits.count()).toBe(2)
    waits.end(0)
    await b.service.settled()
    expect(await accepts(port)).toBe(true)
    waits.end(1)
    await b.service.settled()
    expect(await accepts(port)).toBe(false)
  })
})

describe('a Machine removed while it is connected', () => {
  it('is told over the connection, and the server closes once it has answered', async () => {
    const { a, b, port } = await apart()
    await a.service.connect(b.service.machine.id)
    b.service.revoke(a.service.machine.id)
    await until(() => names(a).length === 0)
    await expect.poll(() => accepts(port), { timeout: ms(5_000) }).toBe(false)
  })

  it('and gone without an answer: the server waits for its dial', async () => {
    const { a, b } = await apart()
    await a.service.connect(b.service.machine.id)
    // The network breaks off: nothing B sends arrives, and the connection ends without a close frame.
    const send = WebSocket.prototype.send
    vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function (this: WebSocket, ...args: unknown[]) {
      if (typeof args[0] === 'string' && args[0].includes('"revoked"')) this.terminate()
      else (send as (...rest: unknown[]) => void).apply(this, args)
    })
    b.service.revoke(a.service.machine.id)
    await until(() => !a.service.isConnected(b.service.machine.id))
    await b.service.settled()
    expect(names(a)).toEqual(['beta'])
    keep(a)
    await until(() => names(a).length === 0)
  })
})
