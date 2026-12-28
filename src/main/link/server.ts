// The link server (ADR-0052, points 5, 7 and 8): HTTPS with TLS 1.3 under this Machine's
// certificate, and WebSocket over it through `ws` in noServer mode. Every check runs in the
// server's 'upgrade' event, before handleUpgrade, as the `ws` documentation advises: a refused
// request gets a plain HTTP answer and its socket is closed before any WebSocket handshake. The
// order: the peer may connect (isAllowedPeer: the local network, or Tailscale on the Tailscale
// interface while "Link through Tailscale" is on), no Origin header, the Host names this machine and port, the
// protocol version matches, then the endpoint's own check — the token for /link/connect, an open
// "Link a machine" for /link/pair. Refusal texts say what kind of refusal it is, never which part
// of a token was wrong.
//
// The server asks every client for its certificate (TLS client authentication without a CA): the
// certificate is not checked against a chain but by fingerprint — the one remembered at linking
// for /link/connect, and the one the pairing transcript binds for /link/pair.
import type { IncomingMessage } from 'node:http'
import { createServer, type Server } from 'node:https'
import type { Socket } from 'node:net'
import type { TLSSocket } from 'node:tls'
import { WebSocketServer, type WebSocket } from 'ws'
import { isAllowedHost, isAllowedPeer, normalizeAddress, type HostNames, type PeerAddresses, type SocketAddresses } from './checks'
import { CONNECT_PATH, LINK_MAX_PAYLOAD, LINK_PROTOCOL_HEADER, LINK_PROTOCOL_VERSION, PAIR_PATH, PAIRING_MAX_PAYLOAD } from './messages'

/** A refusal before the handshake: status and body. */
export interface Refusal {
  status: 400 | 401 | 403 | 404 | 409
  body: string
  /** Why, for this Machine's log only (checkUpgrade); never sent to the peer. */
  reason?: string
}

const STATUS_TEXT: Record<Refusal['status'], string> = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict' }

export const FORBIDDEN: Refusal = { status: 403, body: 'forbidden' }
export const UNAUTHORIZED: Refusal = { status: 401, body: 'unauthorized' }

/** The text of a protocol mismatch: both versions and the server's build, shown to the user as is. */
export function protocolMismatch(theirs: string | undefined, build: string): Refusal {
  return {
    status: 400,
    body: `worfy link protocol mismatch: this Machine (worfy ${build}) speaks link protocol ${LINK_PROTOCOL_VERSION}, the connecting worfy speaks ${theirs ?? 'none'}. Update both to the same version.`,
  }
}

export interface UpgradeRequest {
  peer: PeerAddresses
  headers: IncomingMessage['headers']
  url: string | undefined
}

/** The checks every upgrade passes, whatever the endpoint; null when they pass. A refusal says why in `reason`, for the log. */
export function checkUpgrade(request: UpgradeRequest, context: { port: number; names: HostNames; build: string; isAllowedPeer: (peer: PeerAddresses) => boolean }): Refusal | null {
  if (!context.isAllowedPeer(request.peer)) return { ...FORBIDDEN, reason: 'its address may not connect' }
  // A browser always sends Origin (and an old one Sec-WebSocket-Origin); worfy's client never does.
  if (request.headers.origin !== undefined || request.headers['sec-websocket-origin'] !== undefined) return { ...FORBIDDEN, reason: 'an Origin header, as a browser page sends' }
  if (!isAllowedHost(request.headers.host, context.port, context.names)) return { ...FORBIDDEN, reason: 'the Host does not name this machine and port' }
  const version = request.headers[LINK_PROTOCOL_HEADER]
  const theirs = Array.isArray(version) ? version.join(',') : version
  if (theirs !== String(LINK_PROTOCOL_VERSION)) return { ...protocolMismatch(theirs, context.build), reason: `link protocol ${printable(theirs ?? 'none')}, this Machine speaks ${LINK_PROTOCOL_VERSION}` }
  const path = (request.url ?? '').split('?')[0] ?? ''
  if (path !== PAIR_PATH && path !== CONNECT_PATH) return { status: 404, body: 'not found', reason: `no endpoint at ${printable(path)}` }
  return null
}

/** A text the peer sent, fit for one log line: control characters as `?`, at most 200 characters. */
function printable(text: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  const clean = text.replace(/[\u0000-\u001f\u007f]/g, '?')
  return clean.length > 200 ? `${clean.slice(0, 200)}…` : clean
}

/** The `[link]` line of a refused upgrade: the peer, why, and the Host it asked for. No token, no query string. */
function refusalLine(remoteAddress: string | undefined, reason: string, host: string | undefined): string {
  const peer = remoteAddress === undefined ? 'an unknown address' : normalizeAddress(remoteAddress)
  return `[link] refused a connection from ${peer}: ${reason} (Host ${host === undefined ? 'none' : printable(host)})`
}

/** The bearer token of an Authorization header; undefined when there is none. */
export function bearerToken(header: string | undefined): string | undefined {
  const match = /^Bearer ([A-Za-z0-9_-]{16,200})$/.exec(header ?? '')
  return match?.[1]
}

function refuse(socket: Socket, refusal: Refusal): void {
  const body = Buffer.from(refusal.body, 'utf8')
  socket.once('finish', () => socket.destroy())
  socket.end(
    `HTTP/1.1 ${refusal.status} ${STATUS_TEXT[refusal.status]}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${body.length}\r\n\r\n${refusal.body}`,
  )
}

export interface AcceptedUpgrade {
  path: typeof PAIR_PATH | typeof CONNECT_PATH
  /** The client's certificate fingerprint; undefined when it sent none. */
  clientFingerprint: string | undefined
  remoteAddress: string
  token: string | undefined
}

export interface LinkServerOptions {
  key: string
  certificate: string
  host: string
  port: number
  build: string
  hostNames: () => HostNames
  /** The endpoint's own check after the common ones: a refusal, or an admission. */
  admit: (upgrade: AcceptedUpgrade) => Refusal | Admission
  /**
   * Which peers may connect at all, asked on every connection and again at its upgrade: by default
   * the local network only, as with "Link through Tailscale" off (checks.ts, isAllowedPeer).
   */
  isAllowedPeer?: (peer: PeerAddresses) => boolean
  /** How a socket's two addresses are read; its own by default. Tests stand 127.0.0.1 in for a Tailscale address. */
  addressesOf?: (socket: SocketAddresses) => PeerAddresses
  /**
   * The MagicDNS name Tailscale gives this machine (tailscale.ts, TailnetSelfName), asked before
   * the Host check of every upgrade while "Link through Tailscale" is on, with the interfaces of
   * hostNames(); undefined keeps the names guessed from os.hostname(). None by default: the server
   * starts no `tailscale` of its own (worfy-link ticket 39).
   */
  magicDnsName?: (interfaces: HostNames['interfaces']) => Promise<string | undefined>
  /** Where a refused upgrade is told (refusalLine), for link.log; console.warn by default. */
  warn?: (message: string) => void
}

const LOCAL_NETWORK_ONLY = { tailscale: false, interfaces: {} }
const socketAddresses = (socket: SocketAddresses): PeerAddresses => ({ remote: socket.remoteAddress, local: socket.localAddress })

/** What to do with an admitted request: `accept` gets the WebSocket, `abort` runs when the handshake fails instead. */
export interface Admission {
  accept: (ws: WebSocket) => void
  abort: () => void
}

export interface LinkServer {
  readonly port: number
  close(): void
}

/** Listens; rejects with the listen error (EADDRINUSE and the like). */
export function startLinkServer(options: LinkServerOptions): Promise<LinkServer> {
  const server: Server = createServer({
    key: options.key,
    cert: options.certificate,
    minVersion: 'TLSv1.3',
    requestCert: true,
    rejectUnauthorized: false,
  })
  const pairing = new WebSocketServer({ noServer: true, maxPayload: PAIRING_MAX_PAYLOAD })
  const connections = new WebSocketServer({ noServer: true, maxPayload: LINK_MAX_PAYLOAD })
  let port = options.port
  const allowed = options.isAllowedPeer ?? ((peer: PeerAddresses) => isAllowedPeer(peer, LOCAL_NETWORK_ONLY))
  const addressesOf = options.addressesOf ?? socketAddresses
  const warn = options.warn ?? ((message: string) => console.warn(message))

  // A peer that may not connect is dropped on the TCP connection, before the TLS handshake: it
  // never gets as far as the certificate (whose name carries the Machine id). The check at
  // 'upgrade' below stays as the second line.
  server.on('connection', (socket: Socket) => {
    if (!allowed(addressesOf(socket))) socket.destroy()
  })

  // Plain HTTPS requests have nothing here.
  server.on('request', (_request, response) => {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' })
    response.end('not found')
  })
  const upgrade = (request: IncomingMessage, socket: Socket, head: Buffer, names: HostNames): void => {
    const peerAddresses = addressesOf(socket)
    const remoteAddress = peerAddresses.remote
    const common = checkUpgrade({ peer: peerAddresses, headers: request.headers, url: request.url }, { port, names, build: options.build, isAllowedPeer: allowed })
    if (common !== null || remoteAddress === undefined) {
      warn(refusalLine(remoteAddress, common?.reason ?? 'no address of the peer', request.headers.host))
      refuse(socket, common ?? FORBIDDEN)
      return
    }
    const peer = (socket as TLSSocket).getPeerCertificate()
    const path = (request.url ?? '').split('?')[0] === PAIR_PATH ? PAIR_PATH : CONNECT_PATH
    const authorization = request.headers.authorization
    const decision = options.admit({
      path,
      clientFingerprint: peer.fingerprint256 || undefined,
      remoteAddress: normalizeAddress(remoteAddress),
      token: bearerToken(authorization),
    })
    if ('status' in decision) {
      refuse(socket, decision)
      return
    }
    // handleUpgrade never calls back when the handshake itself is malformed; the socket then closes.
    let accepted = false
    socket.once('close', () => {
      if (!accepted) decision.abort()
    })
    const wss = path === PAIR_PATH ? pairing : connections
    wss.handleUpgrade(request, socket, head, (ws) => {
      accepted = true
      try {
        decision.accept(ws)
      } catch (error) {
        // Nobody listens on this socket: left open, the other Machine would show this one online and get no answer.
        warn(`[link] the connection from ${normalizeAddress(remoteAddress)} could not be taken and is closed: ${error instanceof Error ? error.message : String(error)}`)
        ws.terminate()
      }
    })
  }
  server.on('upgrade', (request: IncomingMessage, socket: Socket, head: Buffer) => {
    socket.on('error', () => socket.destroy())
    const names = options.hostNames()
    const ask = options.magicDnsName
    if (!names.tailscale || ask === undefined) {
      upgrade(request, socket, head, names)
      return
    }
    // The name comes from a cache, or from the Tailscale CLI on the first request of a network
    // (TAILSCALE_TIMEOUT_MS at most); the request waits for it, the main thread does not.
    void ask(names.interfaces)
      .catch(() => undefined)
      .then((magicDnsName) => {
        if (socket.destroyed) return
        upgrade(request, socket, head, magicDnsName === undefined ? names : { ...names, magicDnsName })
      })
  })
  server.on('tlsClientError', () => {
    // A client that fails the TLS handshake (a browser probing the port) is dropped by Node itself.
  })

  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => reject(error)
    server.once('error', onError)
    server.listen({ host: options.host, port: options.port }, () => {
      server.off('error', onError)
      server.on('error', () => {
        // After the listen, a server error is a socket's; the socket is gone already.
      })
      const address = server.address()
      port = typeof address === 'object' && address !== null ? address.port : options.port
      resolve({
        port,
        close: () => {
          server.close()
          pairing.close()
          connections.close()
        },
      })
    })
  })
}
