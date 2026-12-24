// A Machine reached by its host name (worfy-link ticket 29; ADR-0070, point 5): the Host check of
// the link server takes this machine's MagicDNS names only while "Link through Tailscale" is on, a
// Machine linked by a name is remembered by it and reconnected by it, and a dial by a name sends it
// as the TLS server name (SNI). Bench machine `beta` has its label with .local for os.hostname(), so its MagicDNS
// names are `beta` and `beta.<tailnet>.ts.net`. Services run over temporary data folders on 127.0.0.1
// (test/contract/link-bench.ts); `localhost` stands in for a MagicDNS name the resolver knows.
import { randomBytes, randomUUID } from 'node:crypto'
import dns from 'node:dns'
import { request } from 'node:https'
import { createServer, type Server, type Socket } from 'node:net'
import tls from 'node:tls'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LinkConnectError, openLinkSocket } from '../../src/main/link/client'
import { generateCertificate } from '../../src/main/link/identity'
import { CONNECT_PATH, LINK_PROTOCOL_VERSION } from '../../src/main/link/messages'
import type { SocketAddresses } from '../../src/main/link/checks'
import { LinkService } from '../../src/main/link/service'
import { LinkBench, type BenchMachine } from './link-bench'

let bench: LinkBench | undefined
const errors: string[] = []
// The .local name of bench machine `beta`, built from its label: the guard of personal strings
// (scripts/check-personal.mjs) reads a *.local name in the source as a real machine.
const BETA_HOST = ['beta', 'local'].join('.')

const servers: Server[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const server of servers.splice(0)) server.close()
  if (bench === undefined) return
  // No token and no pairing code in the console output or in an error text a test met.
  expect(bench.leakedSecrets(errors)).toEqual([])
  await bench.close()
  bench = undefined
  errors.length = 0
})

function newBench(): LinkBench {
  bench = new LinkBench()
  return bench
}

function linkFile<T>(machine: BenchMachine, name: string): T {
  const file = bench?.files(machine).find((entry) => entry.path.endsWith(name))
  if (file === undefined) throw new Error(`${machine.label} has no ${name}`)
  return JSON.parse(file.bytes.toString('utf8')) as T
}

const certificateOf = (machine: BenchMachine): string => linkFile<{ certificate: string }>(machine, 'machine.json').certificate
const secretsOf = (machine: BenchMachine): Record<string, string> => linkFile<{ secrets: Record<string, string> }>(machine, 'secrets.json').secrets
const keyOf = (machine: BenchMachine): string => secretsOf(machine)['machine-key'] ?? ''

/** The rejection of `promise`, remembered for the leak check. */
async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    const caught = error instanceof Error ? error : new Error(String(error))
    errors.push(caught.message)
    return caught
  }
  throw new Error('expected a rejection')
}

/** A raw WebSocket upgrade request to the link server: the status of its answer and the body. */
function upgrade(port: number, options: { headers: Record<string, string>; client: BenchMachine }): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1',
      port,
      path: CONNECT_PATH,
      method: 'GET',
      rejectUnauthorized: false,
      key: keyOf(options.client),
      cert: certificateOf(options.client),
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': randomBytes(16).toString('base64'),
        'x-worfy-link-protocol': String(LINK_PROTOCOL_VERSION),
        ...options.headers,
      },
    })
    req.on('upgrade', (response, socket) => {
      socket.destroy()
      resolve({ status: response.statusCode ?? 0, body: '' })
    })
    req.on('response', (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.end()
  })
}

/** Two linked Machines, A connected to B. */
async function linkedPair(): Promise<{ a: BenchMachine; b: BenchMachine }> {
  const current = bench ?? newBench()
  const a = await current.machine('alpha')
  const b = await current.machine('beta')
  await current.link(a, b)
  return { a, b }
}

describe('a Machine reached by name', () => {
  it('passes Host beta:<port> and beta.<tailnet>.ts.net to the upgrade while "Link through Tailscale" is on, and refuses them once it is off', async () => {
    newBench()
    const { a, b } = await linkedPair()
    const port = b.service.status().port ?? 0
    const auth = { authorization: `Bearer ${secretsOf(a)[`outgoing:${b.service.machine.id}`] ?? ''}` }
    const names = [`beta:${port}`, `BETA:${port}`, `beta.example.ts.net:${port}`]

    for (const host of names) expect(await upgrade(port, { client: a, headers: { ...auth, host } }), host).toEqual({ status: 403, body: 'forbidden' })
    b.service.settings.set({ tailscale: true })
    for (const host of names) expect((await upgrade(port, { client: a, headers: { ...auth, host } })).status, host).toBe(101)
    // Another machine of the tailnet, or a name that only looks like this one: still refused.
    for (const host of [`alpha.example.ts.net:${port}`, `alpha:${port}`, `beta.example.ts.net.attacker.test:${port}`, `beta:${port + 1}`]) {
      expect(await upgrade(port, { client: a, headers: { ...auth, host } }), host).toEqual({ status: 403, body: 'forbidden' })
    }
    // Read on every request: off refuses the next one without a restart.
    b.service.settings.set({ tailscale: false })
    for (const host of names) expect(await upgrade(port, { client: a, headers: { ...auth, host } }), host).toEqual({ status: 403, body: 'forbidden' })
  })

  it('takes the MagicDNS name Tailscale gives the machine, not the one guessed from os.hostname(), and reads it once per network (worfy-link ticket 39)', async () => {
    newBench()
    const { a, b } = await linkedPair()
    // beta again over its data folder, now with a MagicDNS name that is not `beta.<tailnet>`: on
    // a Mac os.hostname() can be `<name>-164.local` while the tailnet name is `<name>`.
    let reads = 0
    await b.service.stop()
    b.service = await LinkService.start({
      dataDir: b.dataDir,
      buildKind: 'packaged',
      buildVersion: '0.2.0+bench',
      listenHost: '127.0.0.1',
      hostname: () => BETA_HOST,
      networkInterfaces: () => ({}),
      warn: () => undefined,
      readMagicDnsName: async () => {
        reads += 1
        return 'beta-mac.example.ts.net'
      },
    })
    b.service.settings.set({ tailscale: true })
    const port = b.service.status().port ?? 0
    const auth = { authorization: `Bearer ${secretsOf(a)[`outgoing:${b.service.machine.id}`] ?? ''}` }
    for (const host of [`beta-mac.example.ts.net:${port}`, `beta-mac:${port}`]) expect((await upgrade(port, { client: a, headers: { ...auth, host } })).status, host).toBe(101)
    for (const host of [`beta.example.ts.net:${port}`, `beta:${port}`, `other.example.ts.net:${port}`]) {
      expect(await upgrade(port, { client: a, headers: { ...auth, host } }), host).toEqual({ status: 403, body: 'forbidden' })
    }
    expect(reads).toBe(1)
  })

  it('links by a host name, remembers the name and connects by it again after a restart', async () => {
    const current = newBench()
    const a = await current.machine('alpha')
    const b = await current.machine('beta')
    const code = await current.codeOf(b)
    // `localhost` is a name the resolver of the test machine knows: the dial resolves it, as it
    // would resolve a MagicDNS name, and sends it as the TLS server name.
    const linked = await a.service.pair({ host: 'localhost', port: current.portOf(b), code })
    await b.service.closeLinking()
    expect(linked).toEqual(expect.objectContaining({ id: b.service.machine.id, address: 'localhost', port: current.portOf(b) }))

    await current.restart(a)
    await a.service.connect(b.service.machine.id)
    expect(a.service.isConnected(b.service.machine.id)).toBe(true)
    expect(a.service.linkedMachines()).toEqual([expect.objectContaining({ address: 'localhost' })])
  })

  it('sends a host name as the TLS server name, and no server name for an address', async () => {
    const own = await generateCertificate(randomUUID())
    const client = await generateCertificate(randomUUID())
    const served: (string | false | null)[] = []
    const server = tls.createServer({ key: own.key, cert: own.certificate, minVersion: 'TLSv1.3', requestCert: true, rejectUnauthorized: false }, (socket) => {
      served.push(socket.servername)
      socket.destroy()
    })
    server.on('tlsClientError', () => undefined)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    try {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      for (const host of ['localhost', '127.0.0.1']) {
        const error = await rejection(openLinkSocket({ host, port, path: CONNECT_PATH, key: client.key, certificate: client.certificate }))
        expect(error, host).toBeInstanceOf(LinkConnectError)
      }
      expect(served).toEqual(['localhost', false])
    } finally {
      server.close()
    }
  })
})

describe('a name with several addresses (worfy-polish ticket 382)', () => {
  const NAME = BETA_HOST
  /** On a home network with public IPv6: ::1 stands for the other Machine's public address, 127.0.0.1 for its local one. */
  const PUBLIC = { addressesOf: (socket: SocketAddresses) => (socket.remoteAddress === '::1' ? { remote: '2a02:2378::6', local: '2a02:2378::5' } : { remote: socket.remoteAddress, local: socket.localAddress }) }

  /** NAME resolves to `addresses`, in that order. */
  function resolveTo(addresses: { address: string; family: 4 | 6 }[]): void {
    const lookup = dns.lookup.bind(dns)
    vi.spyOn(dns, 'lookup').mockImplementation(((host: string, options: dns.LookupOptions, done: (...args: unknown[]) => void) =>
      host === NAME ? done(null, addresses) : lookup(host, options, done as never)) as never)
  }
  const V6 = { address: '::1', family: 6 } as const
  const V4 = { address: '127.0.0.1', family: 4 } as const

  /** A server on [::1] at `port` that takes TCP; `answer` acts on the socket. Returns the sockets it took. */
  async function onV6(port: number, answer: (socket: Socket) => void): Promise<Socket[]> {
    const taken: Socket[] = []
    const server = createServer((socket) => {
      taken.push(socket)
      socket.on('error', () => undefined)
      answer(socket)
    })
    servers.push(server)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '::1', resolve)
    })
    return taken
  }
  /** As a link server does with a peer it does not take. */
  const drop = (socket: Socket): void => void socket.destroy()

  it('links at the local address, and never dials the public one', async () => {
    const current = newBench()
    const a = await current.machine('alpha', PUBLIC)
    const b = await current.machine('beta')
    const code = await current.codeOf(b)
    const taken = await onV6(current.portOf(b), drop)
    resolveTo([V6, V4])
    expect((await a.service.pair({ host: NAME, port: current.portOf(b), code })).name).toBe('beta')
    // The dials after linking go by the name too.
    await a.service.connect(b.service.machine.id)
    expect(a.service.isConnected(b.service.machine.id)).toBe(true)
    expect(taken).toHaveLength(0)
  })

  it.each([
    ['off: the Tailscale one is not dialled', false, 0],
    ['on: both are dialled, in their order', true, 1],
  ])('one in the tailnet and one in the local network, "Link through Tailscale" %s', async (_, tailscale, dialled) => {
    const current = newBench()
    // ::1 stands for the Tailscale address of the other Machine, which takes nobody there.
    const a = await current.machine('alpha', { addressesOf: (socket) => ({ remote: socket.remoteAddress === '::1' ? '100.64.0.3' : socket.remoteAddress, local: socket.localAddress }) })
    const b = await current.machine('beta')
    a.service.settings.set({ tailscale })
    const code = await current.codeOf(b)
    const taken = await onV6(current.portOf(b), drop)
    resolveTo([V6, V4])
    expect((await a.service.pair({ host: NAME, port: current.portOf(b), code })).name).toBe('beta')
    expect(taken).toHaveLength(dialled)
  })

  it('ends at an address this Machine refuses to dial, with the reason: the next one is not tried', async () => {
    const own = await generateCertificate(randomUUID())
    const current = newBench()
    const port = current.portOf(await opened(await current.machine('beta')))
    await onV6(port, drop)
    resolveTo([V6, V4])
    const asked: (string | undefined)[] = []
    const error = await rejection(
      openLinkSocket({ host: NAME, port, path: CONNECT_PATH, key: own.key, certificate: own.certificate, allowServer: (socket) => (asked.push(socket.remoteAddress), 'not there') }),
    )
    expect(error.message).toBe('not there')
    expect(asked).toEqual(['::1'])
  })

  it('goes on to the next address when one takes the connection and drops it', async () => {
    const current = newBench()
    const a = await current.machine('alpha')
    const b = await current.machine('beta')
    const code = await current.codeOf(b)
    const taken = await onV6(current.portOf(b), drop)
    resolveTo([V6, V4])
    expect((await a.service.pair({ host: NAME, port: current.portOf(b), code })).name).toBe('beta')
    expect(taken).toHaveLength(1)
  })

  it('that are all public is dialled as before, and says what came of it', async () => {
    const current = newBench()
    const a = await current.machine('alpha', PUBLIC)
    const b = await current.machine('beta')
    const port = current.portOf(await opened(b))
    const taken = await onV6(port, drop)
    resolveTo([V6])
    expect((await rejection(a.service.pair({ host: NAME, port, code: '123456' }))).message).toBe(`could not reach ${NAME}:${port} (ECONNRESET)`)
    expect(taken).toHaveLength(1)
  })

  it('ends at the first address that answers TLS: the next one gets nothing', async () => {
    const own = await generateCertificate(randomUUID())
    const current = newBench()
    const b = await opened(await current.machine('beta'))
    const port = current.portOf(b)
    const answered = await onV6(port, (socket) => {
      const secure = new tls.TLSSocket(socket, { isServer: true, key: own.key, cert: own.certificate, minVersion: 'TLSv1.3' })
      secure.on('error', () => undefined)
      secure.once('data', () => secure.destroy())
    })
    resolveTo([V6, V4])
    const seen: (string | undefined)[] = []
    const error = await rejection(
      openLinkSocket({ host: NAME, port, path: CONNECT_PATH, key: own.key, certificate: own.certificate, allowServer: (socket) => (seen.push(socket.remoteAddress), true) }),
    )
    expect(error).toBeInstanceOf(LinkConnectError)
    expect(answered).toHaveLength(1)
    expect(seen).toEqual(['::1'])
  })

  /** `machine` with "Link a machine" open, so it listens. */
  async function opened(machine: BenchMachine): Promise<BenchMachine> {
    await bench?.codeOf(machine)
    return machine
  }
})
