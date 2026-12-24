// The link client: opens a WebSocket to another Machine's link server, presenting this Machine's
// certificate as the TLS client certificate.
//
// The server certificate is checked by fingerprint inside our own createConnection, before the
// socket is handed to the HTTP request: http.ClientRequest takes the socket only through the
// callback, so not one byte of the request — the Authorization header with the token included —
// is written to a server whose certificate is not the remembered one. Such a server ends the
// attempt as "certificate changed". (Node's checkServerIdentity is not used: it runs only after a
// chain check, which a self-signed certificate never passes without a CA.)
//
// While pairing there is nothing remembered yet: the fingerprint is only recorded, and the pairing
// transcript (pairing.ts) proves it.
//
// A name is resolved here. The addresses the link does not go over (OpenOptions.linkAddress) are left
// out, and the others are dialled until one answers TLS.
import dns, { type LookupAddress } from 'node:dns'
import net, { type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import tls from 'node:tls'
import WebSocket from 'ws'
import { normalizeAddress } from './checks'
import { LINK_MAX_PAYLOAD, LINK_PROTOCOL_HEADER, LINK_PROTOCOL_VERSION, PAIR_PATH, PAIRING_MAX_PAYLOAD } from './messages'

/** Why a connection attempt failed, for the service and the UI (worfy-link ticket 02). */
export type LinkFailureKind = 'certificate-changed' | 'unauthorized' | 'refused' | 'protocol' | 'unreachable'

export class LinkConnectError extends Error {
  constructor(
    readonly kind: LinkFailureKind,
    message: string,
  ) {
    super(message)
    this.name = 'LinkConnectError'
  }
}

export interface OpenOptions {
  host: string
  port: number
  path: string
  /** This Machine's key and certificate, presented to the server. */
  key: string
  certificate: string
  /** The remembered fingerprint of the server; absent while pairing. */
  expectFingerprint?: string
  /** Sent as `Authorization: Bearer …`, only once the server certificate checked out. */
  token?: string
  /**
   * The limit on each step of the dial: TCP connect plus the TLS handshake together, then the
   * WebSocket upgrade (ws's handshakeTimeout). DIAL_TIMEOUT_MS by default.
   */
  timeoutMs?: number
  /** Overrides the protocol version sent (tests of a mismatch). */
  protocolVersion?: number
  /** The largest message taken from the server; by default PAIRING_MAX_PAYLOAD on the pairing path, LINK_MAX_PAYLOAD otherwise. */
  maxPayload?: number
  /**
   * Asked once the TCP connection is up, before the first byte of TLS: true lets it go on, a text
   * refuses it ('refused', with that text for the user). The address a name resolved to is known
   * only here. Without it every server is dialed.
   */
  allowServer?: (socket: Socket) => true | string
  /**
   * Which addresses of a name are dialled (worfy-polish ticket 382): a server on a network with public
   * IPv6 drops a peer that came over it, so such an address of its name is no use. When a name has no
   * other, all are dialled, for the reason that gives. An address typed as it is, is always dialled.
   */
  linkAddress?: (address: string) => boolean
  /** Ends the dial while it runs, whatever step it is at; an opened WebSocket is the caller's. */
  signal?: AbortSignal
}

export interface OpenedSocket {
  ws: WebSocket
  /** The server certificate's fingerprint as seen in this connection. */
  serverFingerprint: string
  /** The address the connection went to (socket.remoteAddress). */
  remoteAddress: string | undefined
}

const hostForUrl = (host: string): string => (host.includes(':') && !host.startsWith('[') ? `[${host}]` : host)

/** How long a dial waits for each step before it gives up (worfy-link ticket 36). */
export const DIAL_TIMEOUT_MS = 10_000

/** Where one dial of a name got: the addresses it had, and whether the server there answered TLS. */
interface DialProgress {
  addresses: LookupAddress[]
  answered: boolean
  remoteAddress: string | undefined
}

/** Opens the WebSocket; rejects with LinkConnectError, whose message never carries the token. */
export async function openLinkSocket(options: OpenOptions): Promise<OpenedSocket> {
  const progress: DialProgress = { addresses: [], answered: false, remoteAddress: undefined }
  for (;;) {
    progress.remoteAddress = undefined
    try {
      return await dialOnce(options, progress)
    } catch (error) {
      // An address of the name took TCP and then gave no TLS: that is not the worfy, or it dropped this
      // peer. net tried the addresses that took no TCP itself, and nothing but a hello was written there.
      const { answered, remoteAddress, addresses } = progress
      if (answered || remoteAddress === undefined || !(error instanceof LinkConnectError) || error.kind !== 'unreachable') throw error
      const rest = addresses.filter(({ address }) => normalizeAddress(address) !== normalizeAddress(remoteAddress))
      if (rest.length === 0 || rest.length === addresses.length) throw error
      progress.addresses = rest
    }
  }
}

/** The lookup of a dial: what is left of the name's addresses, or on the first dial those the link goes over. */
function lookupFor(options: OpenOptions, progress: DialProgress): net.LookupFunction {
  return (host, lookupOptions, done) => {
    const answer = (addresses: LookupAddress[]): void => {
      progress.addresses = addresses
      const [first] = addresses
      if (lookupOptions.all === true || first === undefined) done(null, addresses)
      else done(null, first.address, first.family)
    }
    if (progress.addresses.length > 0) {
      process.nextTick(answer, progress.addresses)
      return
    }
    dns.lookup(host, { ...lookupOptions, all: true }, (error, found) => {
      if (error !== null) {
        done(error, [])
        return
      }
      const linked = found.filter(({ address }) => options.linkAddress?.(address) ?? true)
      answer(linked.length > 0 ? linked : found)
    })
  }
}

function dialOnce(options: OpenOptions, progress: DialProgress): Promise<OpenedSocket> {
  let serverFingerprint = ''
  let remoteAddress: string | undefined
  let certificateChanged = false
  /** Closes the sockets of the dial; ws then ends with an error. Set as soon as ws is made, which connects at once. */
  let cut = (): void => undefined
  const timeoutMs = options.timeoutMs ?? DIAL_TIMEOUT_MS
  const url = `wss://${hostForUrl(options.host)}:${options.port}${options.path}`
  const headers: Record<string, string> = { [LINK_PROTOCOL_HEADER]: String(options.protocolVersion ?? LINK_PROTOCOL_VERSION) }
  if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`

  const ws = new WebSocket(url, {
    headers,
    handshakeTimeout: timeoutMs,
    perMessageDeflate: false,
    maxPayload: options.maxPayload ?? (options.path === PAIR_PATH ? PAIRING_MAX_PAYLOAD : LINK_MAX_PAYLOAD),
    createConnection: ((_options: unknown, ready: (error: Error | null, socket?: Duplex) => void) => {
      const host = options.host.replace(/^\[|\]$/g, '')
      let settled = false
      let socket: tls.TLSSocket | undefined
      // ws's handshakeTimeout starts only once the request has its socket, after secureConnect: an
      // address that keeps silent on TCP, or takes TCP and never answers TLS, is cut here.
      const timer = setTimeout(() => {
        socket?.destroy()
        tcp.destroy()
        fail(new LinkConnectError('unreachable', `could not reach ${options.host}:${options.port} (no answer within ${timeoutMs / 1000} s)`))
      }, timeoutMs)
      const fail = (error: Error): void => {
        clearTimeout(timer)
        if (settled) return
        settled = true
        ready(error)
      }
      // TCP first, TLS over it: allowServer sees the address a name resolved to before the
      // ClientHello is written, so a refused server gets no byte of TLS.
      const tcp = net.connect({ host, port: options.port, lookup: lookupFor(options, progress) })
      cut = () => {
        tcp.destroy()
        fail(new LinkConnectError('refused', 'the dial was cancelled'))
      }
      tcp.once('error', fail)
      tcp.once('connect', () => {
        remoteAddress = tcp.remoteAddress
        progress.remoteAddress = remoteAddress
        const allowed = options.allowServer?.(tcp) ?? true
        if (allowed !== true) {
          tcp.destroy()
          fail(new LinkConnectError('refused', allowed))
          return
        }
        const secure = tls.connect({
          socket: tcp,
          host,
          port: options.port,
          ...(net.isIP(host) === 0 ? { servername: host } : {}),
          key: options.key,
          cert: options.certificate,
          minVersion: 'TLSv1.3',
          // The chain is not checked: trust is the fingerprint below.
          rejectUnauthorized: false,
        })
        socket = secure
        secure.once('secureConnect', () => {
          clearTimeout(timer)
          if (settled) return
          settled = true
          progress.answered = true
          serverFingerprint = secure.getPeerCertificate().fingerprint256 ?? ''
          if (options.expectFingerprint !== undefined && serverFingerprint !== options.expectFingerprint) {
            certificateChanged = true
            secure.destroy()
            ready(new LinkConnectError('certificate-changed', 'certificate changed: the other Machine presents a certificate other than the one remembered at linking; link it again'))
            return
          }
          ready(null, secure)
        })
        secure.once('error', fail)
      })
      return undefined
    }) as never,
  })

  return new Promise((resolve, reject) => {
    if (options.signal?.aborted === true) cut()
    options.signal?.addEventListener('abort', cut)
    ws.once('open', () => {
      options.signal?.removeEventListener('abort', cut)
      resolve({ ws, serverFingerprint, remoteAddress })
    })
    ws.once('unexpected-response', (_request, response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8').slice(0, 1000)
        const status = response.statusCode ?? 0
        ws.terminate()
        if (status === 401) reject(new LinkConnectError('unauthorized', 'the other Machine does not accept this Machine any more (401)'))
        else if (status === 400) reject(new LinkConnectError('protocol', body))
        else reject(new LinkConnectError('refused', `the other Machine refused the connection (${status}: ${body})`))
      })
      response.on('error', () => reject(new LinkConnectError('refused', `the other Machine refused the connection (${response.statusCode ?? 0})`)))
    })
    ws.once('error', (error: Error & { code?: string }) => {
      if (error instanceof LinkConnectError) reject(error)
      else if (certificateChanged) reject(new LinkConnectError('certificate-changed', 'certificate changed'))
      else reject(new LinkConnectError('unreachable', `could not reach ${options.host}:${options.port} (${error.code ?? error.message})`))
    })
  })
}
