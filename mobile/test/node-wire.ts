// The Wire of the app in Node, over worfy's own link client (src/main/link/client.ts), so that the code of the app meets a real
// LinkService. The Swift module does the same on a phone. What a phone keeps is in `kept` and `files`: a test looks there, and a
// second app over the same ones is the app after a restart.
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { generateCertificate, fingerprintOf } from '../../src/main/link/identity'
import { LinkConnectError, openLinkSocket } from '../../src/main/link/client'
import { parseLinkAddress } from '../../src/shared/ipc/link'
import type { Nearby, Opened, Secrets, Wire, WireEvents } from '../src/link/wire'

const hexOf = (fingerprint: string): string => fingerprint.replace(/:/g, '').toLowerCase()

export interface NodeWire extends Wire {
  readonly keychain: Map<string, { about: string; secrets: Secrets }>
  readonly files: Map<string, string>
  /** What Bonjour sees from now on; told only while the app looks. */
  sees(computers: Nearby[]): void
  tell<E extends keyof WireEvents>(name: E, body: Parameters<WireEvents[E]>[0]): void
  /** Breaks every open connection without a close frame, as a phone that changes its network does. */
  cut(): void
  /** While true, nothing is reachable. */
  offline: boolean
  /** Every dial: the address, and whether a token went along. */
  readonly dials: string[]
  readonly browsing: boolean
  /** Ends what is open, for the end of a test. */
  stop(): void
}

export async function nodeWire(before?: NodeWire): Promise<NodeWire> {
  const phone = before === undefined ? { id: randomUUID(), name: 'iPhone' } : await before.phone()
  const own = before === undefined ? await generateCertificate(phone.id) : keys.get(before)
  if (own === undefined) throw new Error('not a wire of this file')
  const kept = before?.keychain ?? new Map<string, { about: string; secrets: Secrets }>()
  const files = before?.files ?? new Map<string, string>()
  const heard = { message: new Set(), part: new Set(), pong: new Set(), closed: new Set(), nearby: new Set(), network: new Set() } as { [E in keyof WireEvents]: Set<WireEvents[E]> }
  const sockets = new Map<number, Awaited<ReturnType<typeof openLinkSocket>>['ws']>()
  const opening = new Map<number, AbortController>()
  let visible: Nearby[] = []
  let browsing = false
  const tell: NodeWire['tell'] = (name, body) => {
    for (const listener of heard[name]) (listener as (event: typeof body) => void)(body)
  }

  async function open(socket: number, to: Parameters<Wire['open']>[1]): Promise<Opened> {
    const parsed = parseLinkAddress(to.address)
    if (!parsed.ok) return { how: 'unreachable', why: parsed.error }
    const secrets = to.computer === null ? undefined : kept.get(to.computer)?.secrets
    if (to.computer !== null && secrets === undefined) return { how: 'unreachable', why: 'no link' }
    wire.dials.push(to.address)
    if (wire.offline) return { how: 'unreachable', why: 'offline' }
    const cancel = new AbortController()
    opening.set(socket, cancel)
    try {
      const { ws, serverFingerprint } = await openLinkSocket({
        ...parsed.address,
        path: to.path,
        key: own?.key ?? '',
        certificate: own?.certificate ?? '',
        timeoutMs: to.within,
        protocolVersion: to.protocol,
        signal: cancel.signal,
        ...(secrets === undefined ? {} : { token: secrets.token, expectFingerprint: secrets.fingerprint.toUpperCase().match(/../g)?.join(':') ?? '' }),
      })
      if (wire.offline || cancel.signal.aborted) {
        ws.terminate()
        return { how: 'unreachable', why: 'offline' }
      }
      sockets.set(socket, ws)
      // Each by itself, as they come out of the Swift module: `ws` gives several of one packet without a pause, and what waits for
      // the first of them would see all the others before it goes on.
      ws.on('message', (data: Buffer) => setImmediate(() => tell('message', { socket, text: data.toString() })))
      ws.on('pong', () => setImmediate(() => tell('pong', { socket })))
      ws.on('error', () => undefined)
      ws.on('close', (code) =>
        setImmediate(() => {
          if (sockets.delete(socket)) tell('closed', { socket, code: code === 1006 ? null : code, why: '' })
        }),
      )
      return { how: 'open', fingerprint: hexOf(serverFingerprint) }
    } catch (error) {
      if (!(error instanceof LinkConnectError)) throw error
      if (error.kind === 'certificate-changed') return { how: 'stranger' }
      if (error.kind === 'unauthorized') return { how: 'refused', status: 401, body: 'unauthorized' }
      if (error.kind === 'protocol') return { how: 'refused', status: 400, body: error.message }
      const refused = /refused the connection \((\d+): (.*)\)$/.exec(error.message)
      return refused === null ? { how: 'unreachable', why: error.message } : { how: 'refused', status: Number(refused[1]), body: refused[2] ?? '' }
    } finally {
      opening.delete(socket)
    }
  }

  const wire: NodeWire = {
    keychain: kept,
    files,
    dials: [],
    offline: false,
    get browsing() {
      return browsing
    },
    phone: () => Promise.resolve({ ...phone, fingerprint: hexOf(fingerprintOf(own.certificate)) }),
    random: (bytes) => randomBytes(bytes).toString('hex'),
    scrypt: async (password, salt, bytes) => scryptSync(password, salt, bytes, { N: 1 << 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex'),
    open,
    send: (socket, text) => sockets.get(socket)?.send(text),
    ping: (socket) => sockets.get(socket)?.ping(),
    close(socket, code, reason) {
      opening.get(socket)?.abort()
      sockets.get(socket)?.close(code, reason)
    },
    kept: () => Promise.resolve([...kept].map(([id, { about }]) => ({ id, about }))),
    async keep(id, about, secrets) {
      const now = secrets ?? kept.get(id)?.secrets
      if (now === undefined) throw new Error('no secrets')
      kept.set(id, { about, secrets: now })
    },
    async drop(id) {
      kept.delete(id)
    },
    read: (name) => Promise.resolve(files.get(name) ?? null),
    async write(name, text) {
      if (text === null) files.delete(name)
      else files.set(name, text)
    },
    browse(on) {
      browsing = on
      if (on) setImmediate(() => tell('nearby', { computers: visible }))
    },
    // Node goes on by itself.
    awake: () => undefined,
    sees(computers) {
      visible = computers
      if (browsing) tell('nearby', { computers })
    },
    tell,
    cut() {
      for (const ws of sockets.values()) ws.terminate()
    },
    stop() {
      for (const cancel of opening.values()) cancel.abort()
      for (const ws of sockets.values()) ws.terminate()
    },
    addListener(name, listener) {
      heard[name].add(listener)
      return { remove: () => heard[name].delete(listener) }
    },
  }
  keys.set(wire, own)
  return wire
}
const keys = new WeakMap<Wire, { key: string; certificate: string }>()
