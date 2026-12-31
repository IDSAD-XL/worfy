// The link service (worfy-link ticket 01; ADR-0052): this Machine, its Linked machines, the link
// server and the connections. One per data folder; src/main/index.ts starts the app's one after
// registerIpc, tests start several over temporary folders (test/contract/link-bench.ts).
//
// When the server listens (ADR-0052, point 6: without the user's action worfy does not listen):
// only while it has a reason. The reasons are "at least one Linked machine" (kept by this
// service), "Link a machine is open" (openLinking/closeLinking, the UI of worfy-link ticket 02),
// and "this Machine is linking itself to another" (for the duration of pair(), so the other side
// learns a port that answers). One more reason keeps it open only to refuse: a Machine was removed here
// and may not know it yet (REFUSE_REMOVED_MS). No reason — the server is closed; over a fresh data folder it never
// opens. The switch "Linked machines can work with my Projects" (worfy-link ticket 08) is another
// matter: it decides what a Linked machine may do, not whether the server listens.
//
// The port: the OS picks one on the first listen; it is kept in link/machine.json and asked for
// again on the next start, so a Linked machine finds this one where it was. When it is taken, the
// OS picks a new one, which is kept from then on; the other side learns it from `hello` the next
// time this Machine connects to it, from Bonjour or from an address typed by hand (ticket 02).
//
// Logs (ADR-0052, point 10): no pairing code and no token reaches console.*, an error text, an IPC
// answer or a worfy journal. Messages name a Machine by its id and name.
//
// A Linked machine may be a phone (worfy-mobile ticket 02; ADR-0133): it says so by its platform in `hello`, which the
// record keeps. It listens nowhere and its worfy runs nothing: it dials, and nobody dials it. Whatever is done to
// computers alone asks linkedComputers(). It is told the addresses of this Machine, and in everything else — pairing,
// tokens, access — it is a Linked machine like any other.
//
// The app's link (bottom of this file, worfy-link ticket 02) adds what a running worfy needs around
// the service: the connections kept to every Linked machine (connections.ts), Bonjour
// (discovery.ts), and (worfy-link ticket 14) "going to sleep" (sleep-notice.ts) and the keep-awake
// while Linked machines are connected (keep-awake.ts). Environment variables shape it: WORFY_LINK_HOST is the one address the server
// listens on (e2e tests set 127.0.0.1, so the macOS firewall never asks about incoming
// connections), and WORFY_LINK_BONJOUR=0 turns Bonjour off (e2e tests, so macOS never asks for
// the Local Network permission during a run). A third, WORFY_LINK_INTERFACES, gives the app's link
// the machine's interfaces in place of os.networkInterfaces() and lists them in "Link a machine"
// (e2e tests of the Tailscale address, worfy-link ticket 29); an unpacked build only, IP literals only.
import { EventEmitter } from 'node:events'
import { hostname as osHostname, networkInterfaces as osNetworkInterfaces, type NetworkInterfaceInfo } from 'node:os'
import { isIP } from 'node:net'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { z } from 'zod'
import type { IpcResult } from '../../shared/ipc/channels'
import { formatLinkAddress, isPhone, type LinkPlatform } from '../../shared/ipc/link'
import type { Client } from '../clients'
import type { ModuleLoader } from '../ipc/index'
import { healthReports } from '../first-run/health-reports'
import { dataRoot, type BuildKind } from '../storage/paths'
import { isAllowedPeer, isLinkAddress, isTailscaleAddress, normalizeAddress, type HostNames, type PeerAddresses, type SocketAddresses } from './checks'
import { DIAL_TIMEOUT_MS, LinkConnectError, openLinkSocket } from './client'
import { CLOSE_REPLACED, CLOSE_REVOKED, CLOSE_UNLINKED, LinkConnection } from './connection'
import { LinkConnections, MAX_RETRY_DELAY_MS, watchNetwork, type LinkConnectionsOptions } from './connections'
import { bonjourBackend, LinkDiscovery, mdnsInterfaces, onSameNetwork, type BonjourLike, type BonjourSocketOptions } from './discovery'
import { CONTINUE_CALL, CONTINUE_WITHIN_MS, continueInputSchema, EventStream } from './event-stream'
import { loadIdentity, MACHINE_KEY, saveIdentity, type MachineIdentity } from './identity'
import { createLinkIpc, LinkPeer, type LinkIpcAdapter, type LocalMachine } from './ipc-adapter'
import {
  CONNECT_PATH,
  helloMessage,
  LINK_PROTOCOL_VERSION,
  linkPlatform,
  MAX_ACCEPTS,
  MAX_ADDRESSES,
  MessageRegistry,
  PAIR_PATH,
  PATCHED_PUSHES,
  revokedMessage,
  type Frame,
  type LinkMessage,
  type MessageHandler,
} from './messages'
import {
  initiatePairing,
  PAIRING_CLOSE_CANCELLED,
  PAIRING_CLOSE_FAILED,
  PAIRING_CODE_PATTERN,
  PAIRING_CODE_TTL_MS,
  PAIRING_STEP_TIMEOUT_MS,
  PairingError,
  PairingWindow,
  respondToPairing,
  type Hello,
  type PairingResult,
} from './pairing'
import { LinkHealth, type LinkHealthReports } from './health'
import type { PhoneKeepAwake } from './keep-awake'
import { FileSecretStore, type SecretStore } from './secrets'
import { startLinkServer, UNAUTHORIZED, type Admission, type LinkServer, type Refusal } from './server'
import { LinkLogFile, teeLinkConsole } from './log-file'
import { LinkSettings, type LinkSettingsValue } from './settings'
import { SleepNotice, type PowerEvents } from './sleep-notice'
import { LinkedMachineStore, outgoingTokenKey, PORT_OF_NONE, tokenHash, type LinkedMachineRecord } from './store'
import { readSelfDnsName, TailnetSelfName } from './tailscale'

/** Why the server listens. */
export type ListenReason = 'linked' | 'linking' | 'pairing' | 'refusing'

/** What the UI (ticket 02) shows of the service. */
export interface LinkStatus {
  machine: { id: string; name: string }
  /** False too while the server is open only to refuse a removed Machine: nobody can link or connect then. */
  listening: boolean
  port: number | null
  /** The last problem of the server (a port it could not take, a key it could not read); null when none. */
  problem: string | null
}

/** A Linked machine as the UI shows it. */
export interface LinkedMachineInfo {
  id: string
  name: string
  address: string
  port: number
  fingerprint: string
  connected: boolean
  /** The last connection attempt met another certificate: the Machine must be linked again. */
  certificateChanged: boolean
  /** The platform it named last, connected or not; absent when it named none, and it is a computer then (isPhone). */
  platform?: LinkPlatform
  /** When a phone was last connected, in ms since epoch; a computer has none. */
  lastSeen?: number
}

export interface LinkServiceEvents {
  /** The server started or stopped listening, or met a problem. */
  status: [LinkStatus]
  /** The pairing code changed (opened, burnt, expired, closed); read it with pairingCode(). */
  'pairing-code': []
  /** A pairing attempt on this Machine (as B) failed; the message never carries the code. */
  'pairing-failed': [{ message: string }]
  /** Too many attempts failed within the hour: linking is paused (pairing.ts); once per pause. */
  'pairing-paused': [PairingPause]
  linked: [LinkedMachineInfo]
  /** A Linked machine was forgotten: revoked here, or the other side revoked this one. */
  unlinked: [{ id: string; name: string; by: 'this-machine' | 'other-machine' }]
  connected: [{ id: string; name: string }]
  /** `reason`: how the last connection ended, in words for the journal (connection.ts). */
  disconnected: [{ id: string; name: string; reason: string }]
  'certificate-changed': [{ id: string; name: string }]
  /** The network of this machine changed (wireAppLink watches it): addresses() answers anew. */
  addresses: []
  /**
   * An IPC event pushed by a Linked machine (worfy-link ticket 08), with the connection it came
   * over: with two connections open to one Machine, its broadcasts arrive on both, and the
   * receiver keeps one connection's (remote-calls.ts, worfy-link ticket 09).
   */
  'ipc-event': [{ machineId: string; channel: string; payload: unknown; connection: LinkConnection; stream?: string; n?: number }]
  /** A connection's Machine said who it is in a `hello` (its build and platform: announced()). */
  hello: [{ id: string }]
  /** The link settings changed (settings.ts). */
  settings: [LinkSettingsValue]
}

/** What a Linked machine said of itself in the last `hello` of a connection (worfy-acceptance ticket 07). */
export interface Announced {
  /** Its build version, `<semver>+<SHA>[.dirty]`. */
  build: string
  /** Its platform; absent for a build before ticket 07. */
  platform?: LinkPlatform
}

/** A pause of linking: how many attempts failed within the hour, from which addresses, and until when. */
export interface PairingPause {
  failures: number
  addresses: string[]
  until: number
}

export interface LinkServiceOptions {
  /** worfy's data folder; the link keeps its files in <dataDir>/link. */
  dataDir: string
  buildKind: BuildKind
  /** The build version, `<semver>+<SHA>[.dirty]`, sent in `hello` and named in a protocol mismatch. */
  buildVersion: string
  /** The platform `hello` names (worfy-acceptance ticket 07); this process's by default. Tests stand a PC in. */
  platform?: LinkPlatform
  /** Where the server listens: every interface by default; tests pass 127.0.0.1. */
  listenHost?: string
  hostname?: () => string
  networkInterfaces?: () => HostNames['interfaces']
  /**
   * Lists the interface addresses in "Link a machine" even while the server listens on one
   * `listenHost`: e2e tests listen on 127.0.0.1 and give the interfaces (WORFY_LINK_INTERFACES).
   */
  listInterfaces?: boolean
  /**
   * How a socket's two addresses are read, on the server's sockets and on the ones this Machine
   * dials; its own by default. Tests stand 127.0.0.1 in for a Tailscale address.
   */
  addressesOf?: (socket: SocketAddresses) => PeerAddresses
  now?: () => number
  /** The secret store; the 0600 file in <dataDir>/link by default. */
  secrets?: SecretStore
  /** Handler modules for IPC over the link; every src/main/ipc/<domain>.ts by default. */
  ipcModules?: Record<string, ModuleLoader>
  /**
   * Adds the client of a connection with access on to main's clients (src/main/broadcast.ts), so
   * broadcasts of `project` events reach the Linked machine (worfy-link ticket 08). Without it
   * such a client hears only what the handlers of its own calls send it.
   */
  addClient?: (client: Client) => void
  pingIntervalMs?: number
  /** How long a drop may last for the windows of the other side to go on; CONTINUE_WITHIN_MS by default. */
  continueWithinMs?: number
  /** The limit on each step of a dial to a Linked machine (client.ts); 10 s by default. */
  dialTimeoutMs?: number
  /** How long the server stays open for a removed Machine that may not know it; REFUSE_REMOVED_MS by default. */
  refuseRemovedMs?: number
  codeTtlMs?: number
  pairingStepTimeoutMs?: number
  /** Warnings for the worfy log; console.warn by default. */
  warn?: (message: string) => void
  /**
   * Reads the MagicDNS name Tailscale gives this machine for the Host check (worfy-link ticket 39),
   * kept per network (tailscale.ts, TailnetSelfName). None by default: the names are guessed from
   * os.hostname(), and no test starts a real `tailscale`; the app passes readSelfDnsName.
   */
  readMagicDnsName?: () => Promise<string | undefined>
  /**
   * Where the Linked machine row of Health check is told (health.ts, worfy-auth-check ticket 08): the
   * app's report; nowhere by default, so a test that does not ask for it tells nothing.
   */
  health?: LinkHealthReports
}

/** What this side keeps for one connection of a Linked machine: its clients, and their events to it. */
interface LinkSide {
  readonly peer: LinkPeer
  readonly stream: EventStream
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const LINKING_CLOSED = '"Link a machine" was closed while linking; nothing was linked'

const linkedAgain = (record: LinkedMachineRecord): Error => new Error(`Machine ${record.id} (${record.name}) was linked again while connecting; connect again`)

/**
 * A pairing socket listens for 'error' for its whole life, as connection.ts does. nextFrame listens
 * only while it waits for a frame, and an 'error' with no listener is an uncaught exception in the
 * main process: a peer can send a malformed frame between two steps (in one TCP segment with a valid
 * one) or while a failed pairing waits for its close handshake. 'close' follows the error.
 */
function holdPairingErrors(ws: WebSocket): void {
  ws.on('error', () => undefined)
}

/**
 * Ends the socket of a failed pairing. One that is already closing (ws sent a close frame, e.g.
 * 1009 for a message over the limit) gets its close handshake: cut at once, the close frame is
 * lost on Windows and the peer sees 1006. A peer that never answers is cut off after a second.
 */
function endFailedPairing(ws: WebSocket): void {
  if (ws.readyState === ws.CLOSING) setTimeout(() => ws.terminate(), 1000).unref()
  else ws.terminate()
}

/** The close code of `ws` once it is closed; undefined when it still is open after `timeoutMs`. */
function closeCodeOf(ws: WebSocket, timeoutMs: number): Promise<number | undefined> {
  return new Promise((resolve) => {
    if (ws.readyState === ws.CLOSED) {
      resolve(undefined)
      return
    }
    const timer = setTimeout(() => resolve(undefined), timeoutMs)
    ws.once('close', (code: number) => {
      clearTimeout(timer)
      resolve(code)
    })
  })
}

/** The pause before a new link that was refused once is dialled again (LinkService.connectAt). */
const UNCONFIRMED_RETRY_MS = 1_000

/**
 * How long the server stays open to refuse a Machine removed here that was not told over a connection. Its next dial
 * gets a 401, and it forgets this Machine too. The time is the longest one between two of its dials here: the longest
 * pause (connections.ts), then every address it may try before this one answers — the remembered one, the
 * `.local` and the MagicDNS name, the one Bonjour sees — with both steps of each (client.ts), and the second dial
 * after a 401 (connectAt).
 */
export const REFUSE_REMOVED_MS = MAX_RETRY_DELAY_MS + 4 * 2 * DIAL_TIMEOUT_MS + UNCONFIRMED_RETRY_MS

/** Every interface, IPv6 and IPv4; on a system without IPv6, IPv4 only. */
const ALL_INTERFACES = '::'

/**
 * The addresses of the machine another worfy can link at, with the server's port, `host:port` (IPv6
 * in brackets, link-local IPv6 left out): IPv4, then IPv6. The server drops a peer that comes over a
 * public address, so none is shown (worfy-polish ticket 382). While "Link through Tailscale" is on the
 * Tailscale addresses come first (worfy-link ticket 29; ADR-0070, point 5): through Tailscale the
 * other worfy types one of them, or the MagicDNS name with this port. While it is off the server
 * drops a peer over them too; they come last, and the window says there what to turn on.
 */
export function linkAddresses(interfaces: HostNames['interfaces'], port: number, tailscale: boolean): string[] {
  const v4: string[] = []
  const v6: string[] = []
  const overlay: string[] = []
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal || (entry.family !== 'IPv4' && /^fe[89ab]/i.test(entry.address))) continue
      if (!isLinkAddress(entry.address, true)) continue
      const shown = entry.family === 'IPv4' ? `${entry.address}:${port}` : `[${entry.address}]:${port}`
      if (isTailscaleAddress(entry.address)) overlay.push(shown)
      else (entry.family === 'IPv4' ? v4 : v6).push(shown)
    }
  }
  return [...new Set(tailscale ? [...overlay, ...v4, ...v6] : [...v4, ...v6, ...overlay])]
}

export class LinkService extends EventEmitter<LinkServiceEvents> {
  private readonly linkDir: string
  private readonly secrets: SecretStore
  private readonly store: LinkedMachineStore
  /** The link settings of this Machine, kept in <dataDir>/link/settings.json. */
  readonly settings: LinkSettings
  private readonly messages = new MessageRegistry()
  private readonly pairingWindow: PairingWindow
  private readonly reasons = new Set<ListenReason>()
  private readonly connections = new Map<string, Set<LinkConnection>>()
  /** What each connection's Machine accepts, from its last `hello` (ADR-0079): in memory, gone with the connection. */
  private readonly accepted = new WeakMap<LinkConnection, ReadonlySet<string>>()
  /** The build and platform each connection's Machine said in its last `hello` (worfy-acceptance ticket 07); gone with the connection. */
  private readonly announcedBy = new WeakMap<LinkConnection, Announced>()
  /** The name of the other side's stream over each connection, from its last `hello`; absent for a build before worfy-polish ticket 190. */
  private readonly theirStream = new WeakMap<LinkConnection, string>()
  /** The push subscriptions each connection's Machine takes as patches, from its last `hello` (worfy-polish ticket 248); none for a build before it. */
  private readonly patchesTaken = new WeakMap<LinkConnection, ReadonlySet<string>>()
  /** The number of the last event that came over each connection. */
  private readonly lastEvent = new WeakMap<LinkConnection, number>()
  /** The clients of every connection and their events; they follow the access switch. */
  private readonly sides = new Map<LinkConnection, LinkSide>()
  /** The ones whose connection broke off, until the Machine goes on over another one or continueWithinMs is over. */
  private readonly away = new Map<LinkSide, NodeJS.Timeout>()
  private readonly certificateChanged = new Set<string>()
  /** The Linked machine row of Health check. */
  private readonly health: LinkHealth
  /** pair() calls running on this side, each with what cancels it; the 'pairing' reason holds while there is one. */
  private readonly pairingsOut = new Set<AbortController>()
  /** WebSockets of pairing attempts this side answers; stop() cuts them. */
  private readonly pairingSockets = new Set<WebSocket>()
  /**
   * Pairings this side answered and stored, until the other side closes the socket: it does once it
   * has stored the link too. No dial to that Machine starts before (linkSettled).
   */
  private readonly settling = new Map<WebSocket, { machineId: string; closed: Promise<number | undefined> }>()
  /**
   * New links whose other side did not say that it stored them (settle): a 401 may only mean that it
   * has not yet, so the first one is followed by another dial, and the second one counts.
   */
  private readonly unconfirmed = new Set<string>()
  /** The dial after that first 401, by Machine id, until it ended: a 401 to another dial meanwhile waits for it. */
  private readonly retries = new Map<string, Promise<unknown>>()
  /** WebSockets of pairing attempts this side started (pair()); turning Tailscale off cuts those to a Tailscale address. */
  private readonly pairingSocketsOut = new Set<WebSocket>()
  /** The other side's address of each connection and pairing attempt, both directions. */
  private readonly peerAddress = new WeakMap<LinkConnection | WebSocket, string>()
  /** Where each connection goes, for the journal: the dialled address and port, or where an incoming one came from. */
  private readonly endpoints = new WeakMap<LinkConnection, string>()
  /** Connections this side closed for an address set by hand; their journal line is already written. */
  private readonly replaced = new WeakSet<LinkConnection>()
  /** When each Machine was last heard over its connections that ended while another stayed open. */
  private readonly heardBefore = new Map<string, number>()
  /** Machines removed here that may not know it yet, each with the timer that ends the wait for its dial. */
  private readonly refusing = new Map<string, NodeJS.Timeout>()
  private server: LinkServer | null = null
  /** `listening` of the last 'status'. */
  private listeningTold = false
  /** The IPC adapter, made at the first call over the link: a worfy without Linked machines never loads it. */
  private ipc: Promise<LinkIpcAdapter> | undefined
  private listenChain: Promise<void> = Promise.resolve()
  private problem: string | null = null
  private stopped = false
  private readonly warn: (message: string) => void
  private readonly hostname: () => string
  private readonly interfaces: () => HostNames['interfaces']
  private readonly addressesOf: (socket: SocketAddresses) => PeerAddresses
  private readonly magicDnsName: TailnetSelfName | undefined

  private constructor(
    private readonly options: LinkServiceOptions,
    private identity: MachineIdentity,
    secrets: SecretStore,
  ) {
    super()
    this.linkDir = join(options.dataDir, 'link')
    this.secrets = secrets
    this.warn = options.warn ?? ((message) => console.warn(message))
    this.store = new LinkedMachineStore(this.linkDir, this.warn)
    this.health = new LinkHealth(options.health, () => {
      const phones = this.store.list().filter(({ platform }) => isPhone(platform)).length
      return { phones, computers: this.store.list().length - phones }
    })
    // loadIdentity read the store already: a file it found unreadable is told now.
    if (typeof secrets.setAside === 'string') this.health.secretsSetAside(secrets.setAside)
    this.settings = new LinkSettings(this.linkDir, { warn: this.warn, linked: () => this.store.list().map((record) => record.id) })
    this.settings.on('changed', (value) => {
      // Off, or another level: the connection's `project` client is destroyed now, and its
      // subscriptions with it; a level on makes a fresh one (ipc-adapter.ts, LinkPeer.setAccess).
      for (const [connection, side] of this.sides) {
        if (!this.followAccess(side)) continue
        // The old client's subscriptions are gone: nobody may go on with the stream they were made on.
        side.stream.restart()
        this.sendHello(connection)
      }
      for (const side of [...this.away.keys()]) if (this.followAccess(side)) this.dropAway(side)
      if (!value.tailscale) this.closeTailscalePeers()
      this.emit('settings', value)
    })
    this.hostname = options.hostname ?? osHostname
    this.interfaces = options.networkInterfaces ?? osNetworkInterfaces
    this.addressesOf = options.addressesOf ?? ((socket) => ({ remote: socket.remoteAddress, local: socket.localAddress }))
    this.magicDnsName = options.readMagicDnsName === undefined ? undefined : new TailnetSelfName(options.readMagicDnsName)
    this.pairingWindow = new PairingWindow(options.now ?? Date.now, options.codeTtlMs ?? PAIRING_CODE_TTL_MS, () => this.emit('pairing-code'))
    // Another network: a phone that is connected learns the new addresses now, for when it dials next.
    this.on('addresses', () => {
      for (const record of this.store.list()) if (isPhone(record.platform)) this.helloAgain(record.id)
    })
    this.messages.register(helloMessage, (hello, from) => this.onHello(hello, from.machineId))
    this.messages.register(revokedMessage, (_payload, from) => this.forget(from.machineId, 'other-machine'))
  }

  /** Loads or makes this Machine over the data folder and starts listening when it has Linked machines. */
  static async start(options: LinkServiceOptions): Promise<LinkService> {
    const linkDir = join(options.dataDir, 'link')
    const secrets = options.secrets ?? new FileSecretStore(join(linkDir, 'secrets.json'))
    const warn = options.warn ?? ((message: string) => console.warn(message))
    const identity = await loadIdentity({ linkDir, secrets, hostname: (options.hostname ?? osHostname)(), buildKind: options.buildKind, warn })
    const service = new LinkService(options, identity, secrets)
    service.updateReasons()
    await service.listenChain
    return service
  }

  get machine(): { id: string; name: string } {
    return { id: this.identity.id, name: this.identity.name }
  }

  /** What `link.ping` answers. */
  localMachine(): LocalMachine {
    return { id: this.identity.id, name: this.identity.name, protocol: LINK_PROTOCOL_VERSION, build: this.options.buildVersion }
  }

  status(): LinkStatus {
    const port = this.listeningPort()
    return { machine: this.machine, listening: port !== null, port, problem: this.problem }
  }

  /** The port another Machine can link or connect at; null while there is none, or the server only refuses. */
  private listeningPort(): number | null {
    return [...this.reasons].some((reason) => reason !== 'refusing') ? (this.server?.port ?? null) : null
  }

  /** Resolves once the server has followed the latest change of reasons. */
  settled(): Promise<void> {
    return this.listenChain
  }

  /** Every Linked machine, phones among them. */
  linkedMachines(): LinkedMachineInfo[] {
    return this.store.list().map((record) => this.info(record))
  }

  /**
   * The Linked machines that are computers, all but the phones (worfy-mobile ticket 02): those this side dials and waits
   * for, asks for their runs of Autopilot and for what waits there, and offers as a home of the Assistant. A phone does
   * none of it. Never for a right: the platform is what the other side says of itself.
   */
  linkedComputers(): LinkedMachineInfo[] {
    return this.linkedMachines().filter(({ platform }) => !isPhone(platform))
  }

  /**
   * The remembered address and MagicDNS name (`tailnetName`) of every Linked machine: the tailnet
   * list of "Link a machine" leaves out the peers they name (worfy-link ticket 30, tailscale.ts).
   */
  linkedHosts(): string[] {
    return this.store.list().flatMap((record) => (record.tailnetName === undefined ? [record.address] : [record.address, record.tailnetName]))
  }

  isLinked(machineId: string): boolean {
    return this.store.get(machineId) !== undefined
  }

  /** Whether stop() has run: the service connects and listens no more. */
  get isStopped(): boolean {
    return this.stopped
  }

  /**
   * Addresses another worfy may type to reach this one, `host:port` (IPv6 in brackets): the listen
   * address when it is a single one, else the machine's addresses as linkAddresses lists them.
   * Empty while the server does not listen. `tailscaleFirst`: whether those of Tailscale come first; as the switch says by default.
   */
  addresses(tailscaleFirst = this.settings.get().tailscale): string[] {
    const port = this.listeningPort()
    if (port === null) return []
    const host = this.options.listenHost
    if (host !== undefined && host !== ALL_INTERFACES && host !== '0.0.0.0' && this.options.listInterfaces !== true) return [host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`]
    return linkAddresses(this.interfaces(), port, tailscaleFirst)
  }

  // ---- "Link a machine" on this side (B) -------------------------------------------------------

  /** Opens "Link a machine": a code to show, and the server listens. */
  async openLinking(): Promise<void> {
    // Paused after too many failed attempts (pairing.ts): linking stays closed until the pause ends.
    if (!this.pairingWindow.open()) return
    this.reasons.add('linking')
    this.updateReasons()
    await this.listenChain
  }

  /** Closes "Link a machine"; an attempt in flight, in either direction, is cut off and stores nothing. */
  async closeLinking(): Promise<void> {
    this.pairingWindow.close()
    for (const ws of this.pairingSockets) ws.terminate()
    for (const cancel of this.pairingsOut) cancel.abort()
    this.reasons.delete('linking')
    this.updateReasons()
    await this.listenChain
  }

  /** Until when linking is paused after too many failed attempts within the hour, or null. */
  pairingPausedUntil(): number | null {
    return this.pairingWindow.pausedUntil()
  }

  /** The code "Link a machine" shows and when it expires; null while it is closed. */
  pairingCode(): { code: string; expiresAt: number } | null {
    return this.pairingWindow.code()
  }

  // ---- linking from this side (A) --------------------------------------------------------------

  /**
   * Links this Machine with the one at host:port, whose "Link a machine" shows `code`. closeLinking
   * cancels it at any step until the link is stored, the dial included; the other side drops the link
   * if it has stored it already (settle).
   */
  async pair(target: { host: string; port: number; code: string }): Promise<LinkedMachineInfo> {
    if (!PAIRING_CODE_PATTERN.test(target.code)) throw new PairingError('the pairing code is six digits')
    const cancel = new AbortController()
    const throwIfCancelled = (): void => {
      if (cancel.signal.aborted) throw new PairingError(LINKING_CLOSED)
    }
    this.pairingsOut.add(cancel)
    this.reasons.add('pairing')
    this.updateReasons()
    try {
      await this.listenChain
      throwIfCancelled()
      // The other side stores the port this one listens on: without a server there is none to give.
      if (this.server === null) throw new PairingError(`this Machine cannot listen, so it cannot be linked: ${this.problem ?? 'the link server is not running'}`)
      const key = this.machineKey()
      const { ws, serverFingerprint, remoteAddress } = await openLinkSocket({
        host: target.host,
        port: target.port,
        path: PAIR_PATH,
        key,
        certificate: this.identity.certificate,
        ...(this.options.pairingStepTimeoutMs === undefined ? {} : { timeoutMs: this.options.pairingStepTimeoutMs }),
        allowServer: (socket) => this.mayDial(socket, target.host),
        linkAddress: (address) => this.isLinkAddress(address),
        signal: cancel.signal,
      }).catch((error: unknown) => {
        throwIfCancelled()
        throw error
      })
      holdPairingErrors(ws)
      let stored: LinkedMachineRecord | undefined
      const cut = (): void => {
        ws.close(PAIRING_CLOSE_CANCELLED, 'linking cancelled')
        endFailedPairing(ws)
      }
      try {
        cancel.signal.addEventListener('abort', cut)
        this.admitDialed(ws, remoteAddress, target.host)
        this.pairingSocketsOut.add(ws)
        await initiatePairing(ws, target.code, {
          local: this.hello(),
          clientFingerprint: this.identity.fingerprint,
          serverFingerprint,
          ...(this.options.pairingStepTimeoutMs === undefined ? {} : { stepTimeoutMs: this.options.pairingStepTimeoutMs }),
          accept: (peer) => this.checkPeerId(peer.id, serverFingerprint),
          commit: (result) => {
            // The last message may still come while the socket closes.
            throwIfCancelled()
            stored = this.commitLink(result, serverFingerprint, normalizeAddress(target.host), result.peer.port ?? target.port)
          },
        })
      } catch (error) {
        endFailedPairing(ws)
        throwIfCancelled()
        throw error
      } finally {
        cancel.signal.removeEventListener('abort', cut)
        this.pairingSocketsOut.delete(ws)
      }
      if (stored === undefined) throw new PairingError('linking ended without a result')
      const info = this.info(stored)
      this.emit('linked', info)
      return info
    } finally {
      this.pairingsOut.delete(cancel)
      if (this.pairingsOut.size === 0) this.reasons.delete('pairing')
      this.updateReasons()
      await this.listenChain
    }
  }

  // ---- connections -----------------------------------------------------------------------------

  /**
   * Connects to Linked machine `machineId` (once per call; connections.ts retries). A 401 from a
   * Machine whose certificate checked out means it has forgotten this one: this side forgets it
   * too. Another certificate at the remembered address marks it "certificate changed", unless a
   * connection to it is open by then: whichever side made it, the remembered certificate proved it.
   *
   * When the remembered address does not answer, or another worfy answers there, the Machine's
   * names are tried next (worfy-link ticket 36): its `.local` name, then, while "Link through
   * Tailscale" is on, its MagicDNS name (store.ts). A name is checked as an address from Bonjour is
   * (below); where the remembered certificate answers, that address is kept. A name that refuses this
   * link protocol does not end the search: an old copy of the data folder has the same certificate, and
   * the next name may lead to the Machine itself. When none does, that refusal is the error.
   *
   * `via` is an address someone else claims for it — a Bonjour announcement (connections.ts), which
   * anyone in the network can send with any Machine id, or an address typed by hand (setAddress).
   * It is tried once and proves nothing until the certificate there is the remembered one: only
   * then is the address kept (after the connection opened). Another certificate there means "not
   * that Machine": an error, with neither the record nor the "certificate changed" mark touched. No
   * token is sent before that check (client.ts).
   */
  async connect(machineId: string, via?: { host: string; port: number }): Promise<void> {
    if (this.isSettling(machineId)) await this.linkSettled(machineId)
    const record = this.store.get(machineId)
    if (record === undefined) throw new Error(`Machine ${machineId} is not linked`)
    if (via !== undefined) {
      await this.connectAt(record, via, 'claimed')
      return
    }
    let first: LinkConnectError
    try {
      await this.connectAt(record, { host: record.address, port: record.port }, 'remembered')
      return
    } catch (error) {
      // The Machine answered there and said no: no name will do better.
      if (!(error instanceof LinkConnectError) || error.kind === 'unauthorized' || error.kind === 'protocol') throw error
      first = error
    }
    const tried: string[] = []
    let otherProtocol = false
    for (const name of this.fallbackNames(record)) {
      if (this.stopped || this.store.get(machineId) === undefined) break
      try {
        await this.connectAt(record, { host: name, port: record.port }, 'name')
        return
      } catch (error) {
        if (error instanceof LinkConnectError && error.kind === 'unauthorized') throw error
        otherProtocol ||= error instanceof LinkConnectError && error.kind === 'protocol'
        tried.push(`${name}: ${messageOf(error)}`)
      }
    }
    const kind = otherProtocol ? 'protocol' : first.kind
    if (kind === 'certificate-changed' && this.store.get(machineId) !== undefined && !this.isConnected(machineId)) {
      this.certificateChanged.add(record.id)
      this.health.certificateChanged(record)
      this.emit('certificate-changed', { id: record.id, name: record.name })
    }
    if (tried.length === 0) throw first
    throw new LinkConnectError(kind, `${first.message}; also tried ${tried.join('; ')}`)
  }

  /** The names connect tries after the address: `.local`, then MagicDNS while "Link through Tailscale" is on. */
  private fallbackNames(record: LinkedMachineRecord): string[] {
    const names = [record.localName, this.settings.get().tailscale ? record.tailnetName : undefined]
    return names.filter((name): name is string => name !== undefined && name !== record.address)
  }

  /**
   * One dial of `record` at `target`, which is its remembered address, one of its names (connect),
   * or an address someone claims for it (Bonjour, typed by hand). Anywhere but the remembered
   * address another certificate is "not that Machine", and the address is kept once the connection
   * opened: a name as the address it resolved to, a claimed address as it is. A 401 forgets the
   * Machine either way, once it refused the token the link has now; a new link the other side did not
   * confirm is dialled once more first (`unconfirmed`; `isRetry` marks that dial). Resolves with the
   * connection it opened.
   */
  private async connectAt(record: LinkedMachineRecord, target: { host: string; port: number }, kind: 'remembered' | 'name' | 'claimed', isRetry = false): Promise<LinkConnection> {
    const claimed = kind !== 'remembered'
    const token = this.secrets.get(record.outgoingTokenKey)
    if (token === undefined) throw new Error(`the token for Machine ${record.id} (${record.name}) is missing; link it again`)
    let opened: Awaited<ReturnType<typeof openLinkSocket>>
    try {
      opened = await openLinkSocket({
        host: target.host,
        port: target.port,
        path: CONNECT_PATH,
        key: this.machineKey(),
        certificate: this.identity.certificate,
        expectFingerprint: record.fingerprint,
        token,
        ...(this.options.dialTimeoutMs === undefined ? {} : { timeoutMs: this.options.dialTimeoutMs }),
        allowServer: (socket) => this.mayDial(socket, target.host),
        linkAddress: (address) => this.isLinkAddress(address),
      })
    } catch (error) {
      if (claimed && error instanceof LinkConnectError && error.kind === 'certificate-changed') {
        throw new LinkConnectError('refused', `the worfy at ${target.host}:${target.port} is not Machine ${record.id} (${record.name}): another certificate; nothing was changed`)
      }
      // The request goes out only after the certificate check (client.ts), so this is that Machine.
      if (error instanceof LinkConnectError && error.kind === 'protocol') this.certificateProved(record.id)
      if (!(error instanceof LinkConnectError) || error.kind !== 'unauthorized') throw error
      const now = this.store.get(record.id)
      if (now !== undefined && this.secrets.get(now.outgoingTokenKey) !== token) throw linkedAgain(record)
      const again = async (after: Promise<unknown>, retry: boolean): Promise<LinkConnection> => {
        await after
        const kept = this.store.get(record.id)
        if (this.stopped || kept === undefined) throw error
        return this.connectAt(kept, target, kind, retry)
      }
      const underway = this.retries.get(record.id)
      if (underway !== undefined && !isRetry) return again(underway, false)
      if (now !== undefined && this.unconfirmed.delete(record.id)) {
        const retry = again(new Promise((done) => setTimeout(done, UNCONFIRMED_RETRY_MS)), true)
        this.retries.set(record.id, retry.catch(() => undefined))
        return retry.finally(() => this.retries.delete(record.id))
      }
      this.forget(record.id, 'other-machine')
      throw error
    }
    this.certificateChanged.delete(record.id)
    this.health.linkedAgain(record.id)
    this.admitDialed(opened.ws, opened.remoteAddress, target.host)
    // Linked again while connecting: this socket was opened with the old token.
    const current = this.store.get(record.id)
    if (current !== undefined && this.secrets.get(current.outgoingTokenKey) !== token) {
      opened.ws.close(CLOSE_UNLINKED, 'linked again')
      throw linkedAgain(record)
    }
    const connection = this.attach(opened.ws, current ?? record, 'out', this.peerAddress.get(opened.ws), formatLinkAddress(target))
    if (connection === undefined) throw new Error(`Machine ${record.id} (${record.name}) was unlinked while connecting`)
    if (!claimed) return connection
    // The remembered certificate answered there: from now on it is where this Machine is.
    const resolved = kind === 'name' ? this.peerAddress.get(opened.ws) : undefined
    const address = resolved ?? normalizeAddress(target.host)
    this.store.touch(record.id, { address, port: target.port })
    if (kind === 'name') this.warn(`[link] Machine ${record.id} (${record.name}) answered at ${target.host}; its address is now ${resolved ?? target.host}`)
    else if (address !== record.address || target.port !== record.port) {
      this.warn(`[link] Machine ${record.id} (${record.name}) answered at ${formatLinkAddress({ host: address, port: target.port })}; its address was ${formatLinkAddress({ host: record.address, port: record.port })}`)
    }
    return connection
  }

  /**
   * Sets the address of Linked machine `machineId` by hand (`link.setAddress`, worfy-link ticket 36),
   * without linking again: the address is kept only when the remembered certificate answers there,
   * and this dial is then the connection: every other one to the Machine, whichever side dialled it,
   * is closed (replaceConnections, worfy-link ticket 40). Another certificate, or no answer, is a
   * refusal with the reason; the record and the open connections stay as they were.
   */
  async setAddress(machineId: string, target: { host: string; port: number }): Promise<LinkedMachineInfo> {
    if (this.isSettling(machineId)) await this.linkSettled(machineId)
    const record = this.store.get(machineId)
    if (record === undefined) throw new Error(`Machine ${machineId} is not linked`)
    this.warn(`[link] the address of Machine ${record.id} (${record.name}) is being set by hand to ${target.host}:${target.port}`)
    this.replaceConnections(machineId, await this.connectAt(record, target, 'claimed'))
    const saved = this.store.get(machineId)
    if (saved === undefined) throw new Error(`Machine ${machineId} was unlinked while its address was checked`)
    return this.info(saved)
  }

  /**
   * "Change address…" means "the link goes over this address", not "one more path" (worfy-link
   * ticket 40): every other connection to Machine `machineId` is closed with CLOSE_REPLACED, its own
   * dials and the other side's alike, so the pair keeps exactly `kept`. Calls and events go over the
   * first open connection (remote-calls.ts), which would otherwise stay the old one. Neither side
   * emits `disconnected` for these (attach): `kept` is open. When `kept` closed meanwhile, the old
   * connections are all the link has, and they stay. Only setAddress calls it: the automatic dials
   * (connections.ts) never open a second connection over an open one, and two connections that
   * both sides dialled at once are by design.
   */
  private replaceConnections(machineId: string, kept: LinkConnection): void {
    if (!kept.isOpen) return
    for (const connection of [...(this.connections.get(machineId) ?? [])]) {
      if (connection === kept) continue
      if (connection.isOpen) this.logReplaced(machineId, connection, kept)
      this.replaced.add(connection)
      connection.close(CLOSE_REPLACED, 'replaced by an address set by hand')
    }
  }

  /** The journal line of a connection an address set by hand replaced; `by` is the one that stays. */
  private logReplaced(machineId: string, closed: LinkConnection, by: LinkConnection | undefined): void {
    const name = this.store.get(machineId)?.name ?? machineId
    const where = (connection: LinkConnection): string => this.endpoints.get(connection) ?? 'an unknown address'
    this.warn(`[link] Machine ${machineId} (${name}): the connection at ${where(closed)} is closed, ${by === undefined ? 'replaced by an address set by hand there, but no other connection is open' : `replaced by ${where(by)}`}`)
  }

  /**
   * Bonjour announced Linked machine `machineId` at `address` under the mDNS name `name`: the name
   * is kept for later dials (connect) when a connection to the Machine is open from that very
   * address, which its certificate proved. Anyone may announce anything, so nothing else counts.
   */
  learnLocalName(machineId: string, address: string, name: string): void {
    const record = this.store.get(machineId)
    if (record === undefined || record.localName === name.toLowerCase()) return
    const at = normalizeAddress(address)
    const proven = [...(this.connections.get(machineId) ?? [])].some((connection) => connection.isOpen && this.peerAddress.get(connection) === at)
    if (!proven) return
    this.store.touch(machineId, { localName: name.toLowerCase() })
    this.warn(`[link] Machine ${record.id} (${record.name}) is also ${name.toLowerCase()} (from Bonjour)`)
  }

  /** Calls an IPC channel on Linked machine `machineId` over an open connection. */
  call(machineId: string, channel: string, input?: unknown): Promise<IpcResult<unknown>> {
    const connection = this.openConnection(machineId)
    if (connection === undefined) return Promise.resolve({ ok: false, error: `${channel}: Machine ${machineId} is not connected` })
    return connection.call(channel, input)
  }

  isConnected(machineId: string): boolean {
    return this.openConnection(machineId) !== undefined
  }

  /**
   * Checks every open connection now (LinkConnection.checkNow): one that does not answer within
   * `timeoutMs` is cut, and the Machine is dialled again (connections.ts). After a change of network.
   */
  checkConnections(timeoutMs = 3_000): void {
    for (const set of this.connections.values()) for (const connection of set) connection.checkNow(timeoutMs)
  }

  /** An open connection to Linked machine `machineId`, the one call() uses; undefined when none is. */
  connectionTo(machineId: string): LinkConnection | undefined {
    return this.openConnection(machineId)
  }

  /** The other side's stream over `connection`, also after it closed; undefined when it names none. */
  streamOf(connection: LinkConnection): string | undefined {
    return this.theirStream.get(connection)
  }

  /** The number of the last event that came over `connection`; 0 when none did, or the other side numbers none. */
  receivedOver(connection: LinkConnection): number {
    return this.lastEvent.get(connection) ?? 0
  }

  /**
   * Asks the other side of `connection` to go on over it with `stream`, after its event `received`
   * (event-stream.ts). True when it does: what was subscribed over the old connection stays.
   */
  async continueOver(connection: LinkConnection, stream: string, received: number): Promise<boolean> {
    const result = await connection.call(CONTINUE_CALL, { stream, received }, this.continueWithinMs)
    if (!result.ok || result.value !== true) return false
    this.theirStream.set(connection, stream)
    return true
  }

  // ---- service messages ------------------------------------------------------------------------

  /**
   * Registers a service message of a module (messages.ts); each name once per service. A module may
   * register after connections opened (the notes follow the app's link once it started,
   * src/main/link/notes.ts): each open connection then gets `hello` again, so the other side's
   * list of what this Machine accepts names the new message without waiting for a new connection.
   */
  registerMessage<S extends z.ZodType>(message: LinkMessage<S>, handle: MessageHandler<S>): void {
    this.messages.register(message, handle)
    for (const set of this.connections.values()) for (const connection of set) if (connection.isOpen) this.sendHello(connection)
  }

  /** Whether the connection sendMessage would use to `machineId` named `message` in its last `hello` (ADR-0079). */
  accepts(machineId: string, message: LinkMessage): boolean {
    const connection = this.newestConnection(machineId)
    return connection !== undefined && (this.accepted.get(connection)?.has(message.name) ?? false)
  }

  /**
   * The build and platform Linked machine `machineId` said in the last `hello` of `connection` (the one sendMessage
   * would use by default); undefined while it is not connected or has not said it yet. `platform` is absent for a build
   * before worfy-acceptance ticket 07.
   */
  announced(machineId: string, connection: LinkConnection | undefined = this.newestConnection(machineId)): Announced | undefined {
    return connection === undefined || connection.machineId !== machineId || !connection.isOpen ? undefined : this.announcedBy.get(connection)
  }

  /**
   * Sends a service message to Linked machine `machineId` over the newest open connection to it;
   * throws when it is not connected. Not the oldest (worfy-polish 202): an older one may be open
   * here and dead on the network until its heartbeat cuts it, and the message would be lost there.
   * Not over every one: the other side would hand a note (notes.ts) on once per connection.
   */
  sendMessage<S extends z.ZodType>(machineId: string, message: LinkMessage<S>, payload: z.input<S>): void {
    const parsed = this.messages.outgoing(message, payload)
    const connection = this.newestConnection(machineId)
    if (connection === undefined) throw new Error(`link message ${message.name}: Machine ${machineId} is not connected`)
    connection.send({ t: 'msg', name: message.name, payload: parsed })
  }

  // ---- revoking --------------------------------------------------------------------------------

  /**
   * Forgets Linked machine `machineId` (its record, the hash of its token, the token this side
   * presents to it), tells it `revoked` over every open connection and closes them. A Machine that
   * is not connected learns it from a 401 on its next connection: the server waits for that one
   * (REFUSE_REMOVED_MS), with no other reason left too.
   */
  revoke(machineId: string): void {
    this.waitToRefuse(machineId)
    for (const connection of this.connections.get(machineId) ?? []) {
      // It answered the close: it knows. A connection that breaks off (1006) says nothing.
      connection.once('close', (code) => {
        if (code === CLOSE_REVOKED || code === CLOSE_UNLINKED) this.endRefusing(machineId)
      })
      connection.send({ t: 'msg', name: revokedMessage.name, payload: {} })
      connection.close(CLOSE_REVOKED, 'revoked')
    }
    this.forget(machineId, 'this-machine')
  }

  /** Closes everything: connections, the server, linking. The files stay. */
  async stop(): Promise<void> {
    this.stopped = true
    // A cut connection closes on a later turn of the event loop, and its close prints `disconnected`:
    // the stop settles after those closes, so the journal stopped after it (stopLink) still gets the lines.
    const closed: Promise<void>[] = []
    for (const set of this.connections.values()) {
      for (const connection of set) {
        closed.push(new Promise((done) => connection.once('close', () => done())))
        connection.terminate()
      }
    }
    this.connections.clear()
    for (const side of [...this.away.keys()]) this.dropAway(side)
    for (const ws of this.pairingSockets) ws.terminate()
    this.pairingSockets.clear()
    for (const ws of this.settling.keys()) ws.terminate()
    for (const cancel of this.pairingsOut) cancel.abort()
    this.pairingWindow.close()
    for (const machineId of [...this.refusing.keys()]) this.endRefusing(machineId)
    this.reasons.clear()
    this.updateReasons()
    await this.listenChain
    await Promise.all(closed)
  }

  // ---- internals -------------------------------------------------------------------------------

  /** Keeps the server open for the next dial of a Machine being removed. */
  private waitToRefuse(machineId: string): void {
    const record = this.store.get(machineId)
    if (record === undefined || this.stopped) return
    clearTimeout(this.refusing.get(machineId))
    const timeoutMs = this.options.refuseRemovedMs ?? REFUSE_REMOVED_MS
    const timer = setTimeout(() => this.endRefusing(machineId), timeoutMs)
    timer.unref()
    this.refusing.set(machineId, timer)
    if (!this.isConnected(machineId)) this.warn(`[link] Machine ${record.id} (${record.name}) is removed while it is not connected: the link server waits for its next dial for ${timeoutMs / 1000} s, to refuse it`)
  }

  private endRefusing(machineId: string): void {
    clearTimeout(this.refusing.get(machineId))
    if (this.refusing.delete(machineId)) this.updateReasons()
  }

  private machineKey(): string {
    const key = this.secrets.get(MACHINE_KEY)
    if (key === undefined) throw new Error('the key of this Machine is missing from link/secrets.json; restart worfy to make a new one')
    return key
  }

  private hello(): Hello {
    return { ...this.localMachine(), port: this.server?.port ?? this.identity.port, platform: this.options.platform ?? linkPlatform() }
  }

  private info(record: LinkedMachineRecord): LinkedMachineInfo {
    return {
      id: record.id,
      name: record.name,
      address: record.address,
      port: record.port,
      fingerprint: record.fingerprint,
      connected: this.isConnected(record.id),
      certificateChanged: this.certificateChanged.has(record.id),
      ...(record.platform === undefined ? {} : { platform: record.platform }),
      ...(record.lastSeen === undefined || !isPhone(record.platform) ? {} : { lastSeen: record.lastSeen }),
    }
  }

  private now(): number {
    return (this.options.now ?? Date.now)()
  }

  /** Machine `machineId` showed the remembered certificate, though no token of this side was taken: "certificate changed" goes. */
  private certificateProved(machineId: string): void {
    this.certificateChanged.delete(machineId)
    this.health.settled(machineId)
  }

  private openConnection(machineId: string): LinkConnection | undefined {
    for (const connection of this.connections.get(machineId) ?? []) if (connection.isOpen) return connection
    return undefined
  }

  /** The open connection to `machineId` that opened last, the one sendMessage uses; a set keeps the order connections were added in. */
  private newestConnection(machineId: string): LinkConnection | undefined {
    let newest: LinkConnection | undefined
    for (const connection of this.connections.get(machineId) ?? []) if (connection.isOpen) newest = connection
    return newest
  }

  /**
   * A Machine id is bound to the certificate it was linked with: linking it again is fine with the
   * same certificate, and refused with another one — else whoever knows a code could take over the
   * record (and the trust) of a Machine linked before. Such a Machine is revoked first, then linked.
   */
  private checkPeerId(peerId: string, fingerprint: string): void {
    if (peerId === this.identity.id) throw new PairingError('that address is this Machine; type the address of the other worfy; nothing was linked')
    const existing = this.store.get(peerId)
    if (existing !== undefined && existing.fingerprint !== fingerprint) {
      throw new PairingError(
        `Machine ${existing.id} (${existing.name}) is already linked with another certificate; remove it on this Machine first, then link again; nothing was linked`,
      )
    }
  }

  /**
   * Stores a finished pairing: the token this side presents first, then the record that names it.
   * Linking a Machine again closes its connections: they were opened with the old tokens. When the
   * disk refuses one of the writes, nothing is linked and an earlier link goes on, its access off
   * when its level was cleared by then. The id
   * is checked again first: another attempt with the same id and another certificate may have
   * been stored while this one waited on the network since its own check.
   */
  private commitLink(result: PairingResult, fingerprint: string, address: string, port: number | null): LinkedMachineRecord {
    this.checkPeerId(result.peer.id, fingerprint)
    // A phone listens nowhere, and nobody dials it (linkedComputers).
    if (port === null && !isPhone(result.peer.platform)) throw new PairingError('the other Machine did not say which port it listens on; nothing was linked')
    const key = outgoingTokenKey(result.peer.id)
    const before = this.secrets.get(key)
    this.secrets.set(key, result.outgoingToken)
    const record: LinkedMachineRecord = {
      id: result.peer.id,
      name: result.peer.name,
      address,
      port: port ?? PORT_OF_NONE,
      fingerprint,
      incomingTokenHash: tokenHash(result.incomingToken),
      outgoingTokenKey: key,
      linkedAt: new Date(this.now()).toISOString(),
      ...(result.peer.platform === undefined ? {} : { platform: result.peer.platform }),
    }
    try {
      // A new link starts with access off (worfy-link ticket 18), also when the Machine was linked
      // before; when the old level cannot be cleared, nothing is linked.
      this.settings.setLevel(record.id, 'off')
      this.store.put(record)
    } catch (error) {
      this.takeBackToken(record.id, before)
      throw error
    }
    this.unconfirmed.delete(record.id)
    for (const connection of this.connections.get(record.id) ?? []) connection.close(CLOSE_UNLINKED, 'linked again')
    this.certificateChanged.delete(record.id)
    this.health.linkedAgain(record.id)
    this.updateReasons()
    return record
  }

  /**
   * A pairing was not stored: the token goes back to the one of the earlier link, or goes when there was none. With
   * the new one the earlier link would answer 401, and this side would forget it (worfy-polish ticket 523).
   */
  private takeBackToken(machineId: string, before: string | undefined): void {
    try {
      this.secrets.update({ [outgoingTokenKey(machineId)]: before })
    } catch (error) {
      this.warn(`[link] the token of Machine ${machineId} could not be put back: ${messageOf(error)}`)
    }
  }

  private forget(machineId: string, by: 'this-machine' | 'other-machine'): void {
    const record = this.store.get(machineId)
    for (const connection of this.connections.get(machineId) ?? []) connection.close(by === 'this-machine' ? CLOSE_REVOKED : CLOSE_UNLINKED, 'unlinked')
    this.dropSides(machineId)
    this.unconfirmed.delete(machineId)
    if (record === undefined) return
    // First: when the disk refuses the write of the list, the Machine is still linked, with its access off.
    try {
      this.settings.setLevel(machineId, 'off')
    } catch (error) {
      // Linking it again resets the level before anything else (commitLink).
      this.warn(`[link] the access level of Machine ${record.id} could not be cleared: ${messageOf(error)}`)
    }
    this.store.remove(machineId)
    this.secrets.delete(record.outgoingTokenKey)
    this.certificateChanged.delete(machineId)
    this.health.settled(machineId)
    this.warn(`[link] Machine ${record.id} (${record.name}) is no longer linked (${by === 'this-machine' ? 'revoked on this Machine' : 'revoked by that Machine'})`)
    this.emit('unlinked', { id: record.id, name: record.name, by })
    this.updateReasons()
  }

  private get continueWithinMs(): number {
    return this.options.continueWithinMs ?? CONTINUE_WITHIN_MS
  }

  /** Gives the clients of `side` the access level of their Machine; true when that ended a `project` client. */
  private followAccess({ peer }: LinkSide): boolean {
    const before = peer.projectClient
    peer.setAccess(this.settings.levelOf(peer.machineId))
    return before !== null && before !== peer.projectClient
  }

  /** Machine `machineId` is forgotten: its clients go now, also when its access level could not be cleared. */
  private dropSides(machineId: string): void {
    for (const side of [...this.sides.values(), ...this.away.keys()]) {
      if (side.peer.machineId !== machineId) continue
      this.dropAway(side)
      side.peer.close()
    }
  }

  private dropAway(side: LinkSide): void {
    clearTimeout(this.away.get(side))
    if (this.away.delete(side)) side.peer.close()
  }

  /**
   * The connection of `side` closed. Its clients stay for a while when the Machine may go on with
   * them: it still is a Linked machine (dropSides closed them otherwise), its build can ask for it,
   * and it has a `project` client.
   */
  private leave(connection: LinkConnection, side: LinkSide): void {
    this.sides.delete(connection)
    if (this.stopped || side.peer.projectClient === null || !this.theirStream.has(connection)) {
      side.peer.close()
      return
    }
    const timer = setTimeout(() => this.dropAway(side), this.continueWithinMs)
    timer.unref()
    this.away.set(side, timer)
  }

  /**
   * Answers CONTINUE_CALL over `connection`: the clients that Machine had over an earlier connection
   * go on over this one, with the events after `received`; the ones made for this connection go.
   * An earlier connection this side still holds open is given up at the other end, and is closed.
   */
  private answerContinue(connection: LinkConnection, id: number, input: unknown): void {
    const asked = continueInputSchema.safeParse(input)
    const own = this.sides.get(connection)
    const found = asked.success ? this.sideOf(connection.machineId, asked.data.stream) : undefined
    const goes = asked.success && own !== undefined && found !== undefined && found.side !== own && found.side.stream.canContinue(asked.data.received)
    // Before the events: the other side knows then which stream they belong to.
    connection.answer(id, CONTINUE_CALL, { ok: true, value: goes })
    if (found === undefined) return
    if (!goes) {
      // Its windows start afresh: what they had is of no use any more.
      this.dropAway(found.side)
      return
    }
    clearTimeout(this.away.get(found.side))
    this.away.delete(found.side)
    if (found.connection !== undefined) this.sides.delete(found.connection)
    // Closed, not cut: the close frame of the other side, with its code for the journal, may still be on its way.
    found.connection?.close(1000, 'replaced by a newer connection')
    own.peer.close()
    this.sides.set(connection, found.side)
    found.side.stream.moveTo(connection, asked.data.received)
  }

  /** The side of Machine `machineId` whose events are `stream`, and its connection while that is open here. */
  private sideOf(machineId: string, stream: string): { side: LinkSide; connection?: LinkConnection } | undefined {
    for (const side of this.away.keys()) if (side.peer.machineId === machineId && side.stream.id === stream) return { side }
    for (const [connection, side] of this.sides) if (side.peer.machineId === machineId && side.stream.id === stream) return { side, connection }
    return undefined
  }

  /**
   * Takes an established WebSocket of a Linked machine into service; undefined (and the socket
   * closed) when the Machine was forgotten while the handshake ran, or the service stopped.
   * `dialledAt` is the address and port this side dialled, for the journal.
   */
  private attach(ws: WebSocket, record: LinkedMachineRecord, direction: 'in' | 'out', peerAddress?: string, dialledAt?: string): LinkConnection | undefined {
    if (this.stopped || this.store.get(record.id) === undefined) {
      ws.close(CLOSE_UNLINKED, 'unlinked')
      return undefined
    }
    const connection = new LinkConnection(ws, record.id, direction, {
      ...(this.options.pingIntervalMs === undefined ? {} : { pingIntervalMs: this.options.pingIntervalMs }),
      now: () => this.now(),
      warn: this.warn,
    })
    const stream = new EventStream(connection)
    const peer = new LinkPeer({
      machineId: record.id,
      describe: () => `${record.id} (${this.store.get(record.id)?.name ?? record.name})`,
      push: (channel, payload) => stream.event(channel, payload),
      deliver: (channel, payload, out) => stream.deliver(channel, payload, out),
      // What the Machine said over the connection its events go over now: after a short drop, the next one.
      takesPatches: (watch) => this.patchesTaken.get(stream.over)?.has(watch) === true,
      isPhone: () => isPhone(this.store.get(record.id)?.platform),
      local: () => this.localMachine(),
      ...(this.options.addClient === undefined ? {} : { addClient: this.options.addClient }),
      warn: this.warn,
    })
    if (peerAddress !== undefined) this.peerAddress.set(connection, peerAddress)
    const endpoint = dialledAt ?? peerAddress
    if (endpoint !== undefined) this.endpoints.set(connection, endpoint)
    this.sides.set(connection, { peer, stream })
    peer.setAccess(this.settings.levelOf(record.id))
    let set = this.connections.get(record.id)
    if (set === undefined) {
      set = new Set()
      this.connections.set(record.id, set)
    }
    set.add(connection)
    this.unconfirmed.delete(record.id)
    connection.on('frame', (frame) => void this.onFrame(connection, frame))
    connection.once('close', (code, reason) => {
      // Absent once its clients went on over another connection.
      const side = this.sides.get(connection)
      if (side !== undefined) this.leave(connection, side)
      const current = this.connections.get(record.id)
      current?.delete(connection)
      if (current?.size === 0) this.connections.delete(record.id)
      // The other side set an address by hand: the connection it dialled there stays, so no `disconnected` below.
      if (code === CLOSE_REPLACED && !this.replaced.has(connection)) this.logReplaced(record.id, connection, this.openConnection(record.id))
      const now = this.store.get(record.id)
      const name = now?.name ?? record.name
      const heardAt = Math.max(connection.heardAt, this.heardBefore.get(record.id) ?? 0)
      if (this.isConnected(record.id)) {
        this.heardBefore.set(record.id, heardAt)
        return
      }
      this.heardBefore.delete(record.id)
      // Not this moment: a computer that slept, or whose network went, notices the end long after the phone left.
      if (isPhone(now?.platform)) this.store.touch(record.id, { lastSeen: heardAt })
      this.emit('disconnected', { id: record.id, name, reason })
    })
    this.sendHello(connection)
    this.emit('connected', { id: record.id, name: record.name })
    return connection
  }

  /** `hello` of a connection: who this Machine is, the service messages it accepts (ADR-0079) and the stream of its events (event-stream.ts); to a phone, also where this Machine answers. Pairing's `hello` carries none of these. */
  private sendHello(connection: LinkConnection): void {
    const hello: Hello = { ...this.hello(), accepts: this.messages.names().slice(0, MAX_ACCEPTS), patches: [...PATCHED_PUSHES] }
    const side = this.sides.get(connection)
    if (side !== undefined) hello.stream = side.stream.id
    // Whole whatever "Link through Tailscale" says: turned on later, the phone need not come home to learn the address. Those
    // of Tailscale first: they work at home and away, and no list of local ones cuts them off.
    if (isPhone(this.store.get(connection.machineId)?.platform)) hello.addresses = this.addresses(true).slice(0, MAX_ADDRESSES)
    connection.send({ t: 'msg', name: helloMessage.name, payload: this.messages.outgoing(helloMessage, hello) })
  }

  private async onFrame(connection: LinkConnection, frame: Frame): Promise<void> {
    // A Machine forgotten meanwhile gets nothing more from this side.
    if (this.store.get(connection.machineId) === undefined) {
      connection.close(CLOSE_UNLINKED, 'unlinked')
      return
    }
    switch (frame.t) {
      case 'msg':
        if (frame.name === helloMessage.name) {
          // Each `hello` on a connection replaces what it accepts; one without `accepts` names nothing.
          const hello = helloMessage.schema.safeParse(frame.payload)
          if (hello.success) {
            this.accepted.set(connection, new Set(hello.data.accepts ?? []))
            this.patchesTaken.set(connection, new Set(hello.data.patches ?? []))
            const { build, platform, stream } = hello.data
            if (stream === undefined) this.theirStream.delete(connection)
            else this.theirStream.set(connection, stream)
            this.announcedBy.set(connection, platform === undefined ? { build } : { build, platform })
          }
        }
        await this.messages.dispatch(frame.name, frame.payload, { machineId: connection.machineId }, this.warn)
        if (frame.name === helloMessage.name && this.announcedBy.has(connection)) this.emit('hello', { id: connection.machineId })
        return
      case 'call': {
        // Of the link itself: no handler answers it, and it opens no IPC channel.
        if (frame.channel === CONTINUE_CALL) {
          this.answerContinue(connection, frame.id, frame.input)
          return
        }
        const peer = this.sides.get(connection)?.peer
        if (peer === undefined) return
        const result = await this.ipcAdapter().then(
          (adapter) => adapter.call(peer, frame.channel, frame.input, this.identity.name),
          (error: unknown): IpcResult<unknown> => ({ ok: false, error: `${frame.channel}: IPC over the link is unavailable (${messageOf(error)})` }),
        )
        connection.answer(frame.id, frame.channel, result)
        return
      }
      case 'event':
        if (frame.n !== undefined) this.lastEvent.set(connection, frame.n)
        this.emit('ipc-event', { machineId: connection.machineId, channel: frame.channel, payload: frame.payload, connection, ...(frame.s === undefined || frame.n === undefined ? {} : { stream: frame.s, n: frame.n }) })
        return
      case 'result':
        return
    }
  }

  private onHello(hello: Hello, machineId: string): void {
    if (hello.id !== machineId) {
      this.warn(`[link] Machine ${machineId} introduced itself as ${hello.id}; the connection is closed`)
      for (const connection of this.connections.get(machineId) ?? []) connection.close(CLOSE_UNLINKED, 'wrong machine')
      return
    }
    const before = this.store.get(machineId)?.platform
    // One that names no platform any more, or one unknown here, stays what it was.
    const platform = hello.platform ?? before
    this.store.touch(machineId, {
      name: hello.name,
      ...(hello.port === null ? {} : { port: hello.port }),
      ...(platform === undefined ? {} : { platform }),
      ...(isPhone(platform) ? { lastSeen: this.now() } : {}),
    })
    // The `hello` this side sent when the connection opened did not know: it carried no addresses.
    if (isPhone(platform) && !isPhone(before)) this.helloAgain(machineId)
  }

  /** Sends `hello` once more over every open connection to Machine `machineId`: something it says is new. */
  private helloAgain(machineId: string): void {
    for (const connection of this.connections.get(machineId) ?? []) if (connection.isOpen) this.sendHello(connection)
  }

  /** The IPC handlers for calls over the link, registered on first use; a failure stays and answers every call. */
  private ipcAdapter(): Promise<LinkIpcAdapter> {
    this.ipc ??= createLinkIpc({
      ...(this.options.ipcModules === undefined ? {} : { modules: this.options.ipcModules }),
      isLinked: (machineId) => this.store.get(machineId) !== undefined,
    })
    return this.ipc
  }

  /**
   * "Link through Tailscale" went off: connections and pairing attempts with a Tailscale address,
   * in either direction, are cut. The server now drops such a peer on TCP, and this Machine dials
   * no such address (ADR-0070, points 3 and 4: the setting is on on both Machines).
   */
  private closeTailscalePeers(): void {
    for (const set of this.connections.values()) {
      for (const connection of set) {
        const address = this.peerAddress.get(connection)
        if (address !== undefined && isTailscaleAddress(address)) connection.terminate()
      }
    }
    for (const ws of [...this.pairingSockets, ...this.settling.keys(), ...this.pairingSocketsOut]) if (isTailscaleAddress(this.peerAddress.get(ws) ?? '')) ws.terminate()
  }

  /** Whether the link goes over `address`, for the addresses of a name that is dialled (client.ts). */
  private isLinkAddress(address: string): boolean {
    return isLinkAddress(this.addressesOf({ remoteAddress: address }).remote ?? address, this.settings.get().tailscale)
  }

  /**
   * Asked on the TCP connection of a dial, before TLS, and again once it opened: true, or the
   * refusal for the user while "Link through Tailscale" is off and the dial went to a Tailscale
   * address. A name (MagicDNS) that resolved to one counts too.
   */
  private mayDial(socket: SocketAddresses, host: string): true | string {
    const address = this.addressesOf(socket).remote
    if (address === undefined || !isTailscaleAddress(address) || this.settings.get().tailscale) return true
    const where = normalizeAddress(host) === normalizeAddress(address) ? `${host} is a Tailscale address` : `${host} is at the Tailscale address ${normalizeAddress(address)}`
    return `${where}, and "Link through Tailscale" is off on this Machine: turn it on in Settings → Machines`
  }

  /**
   * Checks a dialed WebSocket again once it opened, and remembers where it went. The setting may
   * have gone off during the TLS and WebSocket handshakes, after the check on TCP: such a socket
   * is cut and the dial fails. Runs in the same tick as attach(), so nothing can switch in between.
   */
  private admitDialed(ws: WebSocket, remoteAddress: string | undefined, host: string): void {
    const verdict = this.mayDial({ remoteAddress }, host)
    if (verdict !== true) {
      ws.terminate()
      throw new LinkConnectError('refused', verdict)
    }
    const address = this.addressesOf({ remoteAddress }).remote
    if (address !== undefined) this.peerAddress.set(ws, normalizeAddress(address))
  }

  /** The server's endpoint checks after the common ones (server.ts). */
  private admit(upgrade: { path: string; clientFingerprint: string | undefined; remoteAddress: string; token: string | undefined }): Refusal | Admission {
    if (upgrade.path === PAIR_PATH) {
      if (upgrade.clientFingerprint === undefined) return { status: 403, body: 'linking needs the client certificate of the other worfy' }
      const refusal = this.pairingWindow.begin()
      if (refusal !== null) return { status: refusal.startsWith('another') ? 409 : 403, body: refusal }
      const clientFingerprint = upgrade.clientFingerprint
      return { accept: (ws) => void this.respond(ws, clientFingerprint, upgrade.remoteAddress), abort: () => this.endAttempt(false, upgrade.remoteAddress) }
    }
    if (upgrade.token === undefined) return UNAUTHORIZED
    const record = this.store.byToken(upgrade.token)
    // The token and the certificate must both be the ones of one Linked machine.
    if (record === undefined || record.fingerprint !== upgrade.clientFingerprint) return UNAUTHORIZED
    return {
      // handleUpgrade calls back synchronously after this check, so the record is still current.
      accept: (ws) => {
        // The certificate checked above is the remembered one, and TLS made the client sign with its
        // key: this is that Machine, whatever another worfy answered at its old address.
        this.certificateProved(record.id)
        this.store.touch(record.id, { address: upgrade.remoteAddress })
        this.attach(ws, record, 'in', upgrade.remoteAddress)
      },
      abort: () => undefined,
    }
  }

  private async respond(ws: WebSocket, clientFingerprint: string, remoteAddress: string): Promise<void> {
    let stored: LinkedMachineRecord | undefined
    holdPairingErrors(ws)
    this.peerAddress.set(ws, remoteAddress)
    this.pairingSockets.add(ws)
    try {
      await respondToPairing(ws, () => this.pairingWindow.take(), {
        local: this.hello(),
        clientFingerprint,
        serverFingerprint: this.identity.fingerprint,
        ...(this.options.pairingStepTimeoutMs === undefined ? {} : { stepTimeoutMs: this.options.pairingStepTimeoutMs }),
        accept: (peer) => this.checkPeerId(peer.id, clientFingerprint),
        commit: (result) => {
          // "Link a machine" closed while the attempt ran: nothing is stored.
          if (!this.pairingWindow.isOpen) throw new PairingError(LINKING_CLOSED)
          // A cancelled right behind its last message: an earlier link of the two stays as it is.
          if (ws.readyState !== ws.OPEN) throw new PairingError('the other Machine closed the connection while linking; nothing was linked')
          stored = this.commitLink(result, clientFingerprint, remoteAddress, result.peer.port)
        },
      })
    } catch (error) {
      endFailedPairing(ws)
      const message = error instanceof PairingError ? error.message : `linking failed: ${messageOf(error)}`
      this.warn(`[link] a pairing attempt from ${remoteAddress} failed: ${message}`)
      this.emit('pairing-failed', { message })
    } finally {
      this.pairingSockets.delete(ws)
      this.endAttempt(stored !== undefined, remoteAddress)
    }
    if (stored === undefined) return
    try {
      await this.settle(ws, stored)
    } catch (error) {
      this.warn(`[link] the link with Machine ${stored.id} could not be settled: ${messageOf(error)}`)
    }
  }

  /**
   * The link `stored` as B is told to this worfy, and dialled, only once A closed the socket
   * (worfy-polish ticket 382): A closes it after it stored the link, and before that it would answer
   * the dial with 401. closeLinking leaves the socket alone: the link is stored. When A says that it
   * stored nothing (cancelled there, or refused), this side drops the link too. When it says nothing —
   * the socket broke, or the time of a step is over — the link stays, `unconfirmed`.
   */
  private async settle(ws: WebSocket, stored: LinkedMachineRecord): Promise<void> {
    const closed = closeCodeOf(ws, this.options.pairingStepTimeoutMs ?? PAIRING_STEP_TIMEOUT_MS)
    this.settling.set(ws, { machineId: stored.id, closed })
    const code = await closed
    this.settling.delete(ws)
    ws.terminate()
    const current = this.store.get(stored.id)
    // Removed here, or linked again, in the meantime.
    if (this.stopped || current === undefined || current.incomingTokenHash !== stored.incomingTokenHash) return
    if (code === PAIRING_CLOSE_CANCELLED || code === PAIRING_CLOSE_FAILED) {
      try {
        this.forget(stored.id, 'other-machine')
      } finally {
        this.emit('pairing-failed', { message: 'the other Machine did not keep the link: linking was closed or refused there; nothing was linked' })
      }
      return
    }
    if (code !== 1000 && !this.isConnected(stored.id)) this.unconfirmed.add(stored.id)
    this.emit('linked', this.info(current))
  }

  private isSettling(machineId: string): boolean {
    return [...this.settling.values()].some((pairing) => pairing.machineId === machineId)
  }

  /** Waits until the pairings of Machine `machineId` this side answered are settled (settle). */
  private async linkSettled(machineId: string): Promise<void> {
    for (const pairing of [...this.settling.values()]) if (pairing.machineId === machineId) await pairing.closed
    if (this.stopped) throw new Error('the link is stopped')
  }

  /**
   * Ends a pairing attempt; too many failures in a row close "Link a machine", and too many within
   * the hour pause it (pairing.ts). The pause is announced once, when it starts: no attempt runs
   * during it, so no later attempt ends one.
   */
  private endAttempt(succeeded: boolean, address: string): void {
    const pausedBefore = this.pairingWindow.pausedUntil()
    const result = this.pairingWindow.end(succeeded, address)
    const until = this.pairingWindow.pausedUntil()
    const paused = pausedBefore === null && until !== null
    if (result === 'closed' && this.reasons.has('linking')) {
      if (paused) {
        this.warn(`[link] "Link a machine" is paused until ${new Date(until).toISOString()} after too many failed pairing attempts within an hour`)
        this.emit('pairing-failed', { message: 'too many failed pairing attempts within an hour; "Link a machine" is paused' })
      } else {
        this.warn('[link] "Link a machine" closed after too many failed pairing attempts')
        this.emit('pairing-failed', { message: 'too many failed pairing attempts; "Link a machine" was closed' })
      }
      this.reasons.delete('linking')
      this.updateReasons()
    }
    if (paused) this.emit('pairing-paused', { ...this.pairingWindow.recentFailures(), until })
  }

  /** Recomputes the reasons from the state and makes the server follow them. */
  private updateReasons(): void {
    if (this.store.list().length > 0 && !this.stopped) this.reasons.add('linked')
    else this.reasons.delete('linked')
    if (this.refusing.size > 0) this.reasons.add('refusing')
    else this.reasons.delete('refusing')
    this.listenChain = this.listenChain.then(() => this.applyListening())
  }

  private async applyListening(): Promise<void> {
    const want = this.reasons.size > 0 && !this.stopped
    if (want && this.server === null) {
      try {
        this.server = await this.listen()
        this.problem = null
        if (this.identity.port !== this.server.port) {
          this.identity = { ...this.identity, port: this.server.port }
          saveIdentity(this.linkDir, this.identity)
        }
      } catch (error) {
        this.problem = `the link server could not start: ${messageOf(error)}`
        this.warn(`[link] ${this.problem}`)
      }
    } else if (!want && this.server !== null) {
      this.server.close()
      this.server = null
    } else if (this.status().listening === this.listeningTold) return
    const status = this.status()
    this.listeningTold = status.listening
    this.emit('status', status)
  }

  /** Listens on the kept port, or on a new one the OS picks when that one is taken. */
  private async listen(): Promise<LinkServer> {
    const key = this.machineKey()
    const magicDnsName = this.magicDnsName
    const hosts = this.options.listenHost === undefined ? [ALL_INTERFACES, '0.0.0.0'] : [this.options.listenHost]
    let lastError: unknown
    for (const host of hosts) {
      for (const port of this.identity.port === null ? [0] : [this.identity.port, 0]) {
        try {
          return await startLinkServer({
            key,
            certificate: this.identity.certificate,
            host,
            port,
            build: this.options.buildVersion,
            // The setting is read on every request too: off refuses a MagicDNS name at once.
            hostNames: () => ({ interfaces: this.interfaces(), hostname: this.hostname(), tailscale: this.settings.get().tailscale, machineId: this.identity.id }),
            admit: (upgrade) => this.admit(upgrade),
            // Read on every connection: the switch acts without a restart, and the Tailscale adapter
            // may get its address after worfy started.
            isAllowedPeer: (peer) => isAllowedPeer(peer, { tailscale: this.settings.get().tailscale, interfaces: this.interfaces() }),
            addressesOf: this.addressesOf,
            ...(magicDnsName === undefined ? {} : { magicDnsName: (interfaces: HostNames['interfaces']) => magicDnsName.get(interfaces) }),
            warn: this.warn,
          })
        } catch (error) {
          lastError = error
          const code = error instanceof Error && 'code' in error ? error.code : undefined
          // A taken port: the next one is the OS's pick. No IPv6: the next host is IPv4.
          if (code === 'EADDRINUSE') continue
          if (code === 'EAFNOSUPPORT' || code === 'EADDRNOTAVAIL') break
          throw error
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('could not listen')
  }
}

// ---- the app's link ------------------------------------------------------------------------------

/** The app's link: the service and what keeps it connected and findable. */
export interface AppLink {
  service: LinkService
  connections: LinkConnections
  /** Null when Bonjour is off (WORFY_LINK_BONJOUR=0). */
  discovery: LinkDiscovery | null
  /** "Going to sleep" to and from the Linked machines, and which of them sleep. */
  sleep: SleepNotice
  /** The blocker held while Linked machines are connected; null where none is made (tests). */
  keepAwake: { stop(): void } | null
  /** The blocker held for a linked phone (worfy-mobile ticket 13), and what the windows say of it; null where none is made (tests). */
  phoneAwake: PhoneKeepAwake | null
  /** The watch on this machine's addresses (connections.ts, watchNetwork). */
  network: { stop(): void }
  /** The copy of `[link]` lines into link/link.log (log-file.ts); null where none is made (tests). */
  journal: { stop(): void } | null
}

let appLinkValue: AppLink | undefined
let appProblem: string | undefined
const appLinkListeners = new Set<() => void>()

/** The app's link service; undefined before its start finished, or when it failed. */
export function appLinkService(): LinkService | undefined {
  return appLinkValue?.service
}

/** The app's link with its connections and Bonjour; undefined before its start finished, or when it failed. */
export function appLink(): AppLink | undefined {
  return appLinkValue
}

/** Why the app's link service is not running, for the UI; undefined when it runs. */
export function appLinkProblem(): string | undefined {
  return appProblem
}

/** Calls `listener` when the app's link has started or failed to; returns the unsubscribe. */
export function onAppLinkStart(listener: () => void): () => void {
  appLinkListeners.add(listener)
  return () => appLinkListeners.delete(listener)
}

function announceAppLink(): void {
  for (const listener of appLinkListeners) {
    try {
      listener()
    } catch (error) {
      console.warn(`[link] a listener of the link start failed: ${messageOf(error)}`)
    }
  }
}

const interfacesSchema = z.record(z.string(), z.array(z.string()))

/**
 * WORFY_LINK_INTERFACES (e2e tests): a JSON map of interface names to addresses, say
 * `{"utun4":["100.64.0.1"]}`, the app's link takes for os.networkInterfaces(); undefined, with
 * a warning, when it is not such a map. Only IP literals are kept: these addresses join the Host
 * allowlist (checks.ts, allowedHostNames), and a name there would let a site that points it at this
 * machine past the DNS rebinding check. Any other entry is dropped with a warning.
 */
function interfacesFrom(text: string): HostNames['interfaces'] | undefined {
  let parsed: z.output<typeof interfacesSchema>
  try {
    parsed = interfacesSchema.parse(JSON.parse(text))
  } catch (error) {
    console.warn(`[link] WORFY_LINK_INTERFACES is not a JSON map of interface names to addresses, ignored: ${messageOf(error)}`)
    return undefined
  }
  const isAddress = (address: string): boolean => {
    if (isIP(address) !== 0) return true
    console.warn(`[link] WORFY_LINK_INTERFACES: ${JSON.stringify(address)} is not an IP address, ignored`)
    return false
  }
  const entry = (address: string): NetworkInterfaceInfo =>
    address.includes(':')
      ? { address, netmask: 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', family: 'IPv6', mac: '00:00:00:00:00:00', internal: false, cidr: `${address}/128`, scopeid: 0 }
      : { address, netmask: '255.255.255.255', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: `${address}/32` }
  return Object.fromEntries(Object.entries(parsed).map(([name, addresses]) => [name, addresses.filter(isAddress).map(entry)]))
}

/**
 * Reads WORFY_LINK_HOST, WORFY_LINK_BONJOUR and WORFY_LINK_INTERFACES (see the top of this file).
 * WORFY_LINK_INTERFACES is read only in an unpacked build (`buildKind` 'dev': app.isPackaged false,
 * as e2e tests run out/): a packaged worfy.app started from a shell that still has it set keeps
 * its real interfaces, for the peer rule and the Host check alike.
 */
export function appLinkEnvironment(
  buildKind: BuildKind,
  env: NodeJS.ProcessEnv = process.env,
): { listenHost?: string; bonjour: boolean; interfaces?: HostNames['interfaces'] } {
  const host = env.WORFY_LINK_HOST?.trim()
  const bonjour = env.WORFY_LINK_BONJOUR?.trim()
  const text = buildKind === 'packaged' ? undefined : env.WORFY_LINK_INTERFACES?.trim()
  const interfaces = text ? interfacesFrom(text) : undefined
  return {
    ...(host ? { listenHost: host } : {}),
    bonjour: bonjour !== '0' && bonjour !== 'false' && bonjour !== 'off',
    ...(interfaces === undefined ? {} : { interfaces }),
  }
}

export interface WireAppLinkOptions {
  bonjour: boolean
  discovery?: LinkDiscovery
  /** Electron's powerMonitor: `suspend` and `resume` are told to the Linked machines. */
  power?: PowerEvents
  /** Makes the keep-awake over the service (keep-awake.ts); the app passes it, tests may not. */
  keepAwake?: (service: LinkService) => { stop(): void }
  /** Makes the keep-awake for a linked phone, likewise. */
  phoneAwake?: (service: LinkService) => PhoneKeepAwake
  /** Makes the `bonjour-service` instance of one mDNS socket (discovery.ts); tests pass a fake. */
  mdnsCreate?: (socket: BonjourSocketOptions) => BonjourLike
  /** How long checkConnections waits for a pong after a wake-up or a change of network; 3 s by default. */
  checkTimeoutMs?: number
  /** The journal of `[link]` lines (log-file.ts); stopLink stops it last. The app passes it, tests may not. */
  journal?: { stop(): void }
  /** The machine's interfaces as the network watch reads them; os.networkInterfaces() by default. */
  networkInterfaces?: () => HostNames['interfaces']
  /** How often the network watch reads them; 5 s by default. */
  networkPollMs?: number
  /** The pauses of the connections' retries (connections.ts); tests shorten or lengthen them. */
  retry?: Pick<LinkConnectionsOptions, 'firstDelayMs' | 'maxDelayMs'>
}

/**
 * Wires the connections, Bonjour, "going to sleep" and the keep-awake around a started service.
 * A wake-up and a change of the machine's addresses (worfy-link ticket 36) dial every unavailable
 * Linked machine at once and announce this Machine again.
 */
export function wireAppLink(service: LinkService, options: WireAppLinkOptions): AppLink {
  const sleep = new SleepNotice(service, options.power === undefined ? {} : { power: options.power })
  const keepAwake = options.keepAwake?.(service) ?? null
  const phoneAwake = options.phoneAwake?.(service) ?? null
  // Assigned below; the connections ask it only when they dial, after this function returned.
  let discovery: LinkDiscovery | null = null
  const connections = new LinkConnections(service, {
    ...options.retry,
    seenAt: (id) => {
      const found = discovery?.lastSeen(id)
      return found === undefined ? undefined : { host: found.host, port: found.port }
    },
  })
  const again = (why: string): void => {
    console.log(`[link] ${why}: checking the open connections, dialling the unavailable Linked machines now and announcing this Machine again`)
    // A connection over an address this machine no longer has stays "online" until the heartbeat
    // notices, 15 to 30 s; checked now, it is cut within seconds and dialled again.
    service.checkConnections(options.checkTimeoutMs)
    connections.reconnect()
    void discovery?.announceAgain()
  }
  // The journal's account of each Linked machine (log-file.ts): when it comes and goes, and where.
  // A new address has its own line (connectAt): `connected` comes before the address is kept.
  service.on('connected', ({ id, name }) => console.log(`[link] Machine ${id} (${name}) is connected`))
  service.on('disconnected', ({ id, name, reason }) => console.log(`[link] Machine ${id} (${name}) is disconnected: ${reason}`))
  sleep.on('resumed', () => again('this Machine woke up'))
  // The line names what changed (worfy-link ticket 42): `+Wi-Fi 10.0.0.7, -Wi-Fi 192.168.0.193`.
  const stopWatch = watchNetwork(
    ({ added, removed }) => {
      again(`the network of this Machine changed (${[...added.map((entry) => `+${entry}`), ...removed.map((entry) => `-${entry}`)].join(', ')})`)
      // An open "Link a machine" shows the addresses (src/main/ipc/link.ts).
      service.emit('addresses')
    },
    {
      ...(options.networkInterfaces === undefined ? {} : { interfaces: options.networkInterfaces }),
      ...(options.networkPollMs === undefined ? {} : { intervalMs: options.networkPollMs }),
    },
  )
  discovery =
    options.discovery ??
    (options.bonjour
      ? new LinkDiscovery({
          // One mDNS socket per interface that may carry the link, followed on a change of network
          // and of "Link through Tailscale" (discovery.ts, bonjourBackend).
          backend: bonjourBackend({
            ...(options.mdnsCreate === undefined ? {} : { create: options.mdnsCreate }),
            interfaces: () => mdnsInterfaces((options.networkInterfaces ?? osNetworkInterfaces)(), service.settings.get().tailscale),
          }),
          self: () => service.machine,
          isLinked: (id) => service.isLinked(id),
          protocol: LINK_PROTOCOL_VERSION,
          sameNetwork: (address) => onSameNetwork(address, (options.networkInterfaces ?? osNetworkInterfaces)()),
        })
      : null)
  if (discovery !== null) {
    // Announced while the server listens, on its port.
    const followServer = (): void => {
      const { listening, port } = service.status()
      discovery.advertise(listening ? port : null)
    }
    service.on('status', followServer)
    followServer()
    const found = discovery
    // "Link through Tailscale" decides which interfaces carry mDNS; no other setting does.
    let tailscale = service.settings.get().tailscale
    service.on('settings', (value) => {
      if (value.tailscale === tailscale) return
      tailscale = value.tailscale
      void found.announceAgain()
    })
    // The `.local` name of a Linked machine, learnt where Bonjour sees it at a connection's address.
    const learnName = (id: string): void => {
      const seen = found.lastSeen(id)
      const name = found.lastSeenName(id)
      if (seen !== undefined && name !== undefined) service.learnLocalName(id, seen.host, name)
    }
    service.on('connected', ({ id }) => learnName(id))
    discovery.on('seen', (machine) => {
      learnName(machine.id)
      connections.seen(machine.id, machine.host, machine.port)
    })
    // Searched for while a Linked machine is unavailable: a new address reconnects at once.
    const followConnections = (): void => discovery.browse('reconnect', connections.anyUnavailable())
    connections.on('changed', followConnections)
    followConnections()
  }
  connections.start()
  return { service, connections, discovery, sleep, keepAwake, phoneAwake, network: { stop: stopWatch }, journal: options.journal ?? null }
}

/**
 * Stops a link for good: no more dials, Bonjour sends its goodbye (other worfy drop this one from
 * their list now, not when the announcement's TTL runs out) and closes its socket, and the service
 * closes its connections and the server. The order matters: dials stop first, so none starts
 * against a service being stopped.
 */
export async function stopLink(link: AppLink): Promise<void> {
  link.connections.stop()
  link.network.stop()
  link.sleep.stop()
  link.keepAwake?.stop()
  link.phoneAwake?.stop()
  try {
    await link.discovery?.stop()
  } finally {
    try {
      await link.service.stop()
    } finally {
      // Last: what the stop itself prints still reaches the file.
      link.journal?.stop()
    }
  }
}

/** Stops the app's link on quit (src/main/index.ts, before-quit); undefined when it is not running. */
export function stopAppLink(): Promise<void> | undefined {
  const link = appLinkValue
  if (link === undefined) return undefined
  appLinkValue = undefined
  return stopLink(link)
}

/** The part of Electron's `app` stopLinkOnQuit uses; the contract test passes a model of Electron's quit. */
export interface QuitApp {
  on(event: 'will-quit', listener: (event: { preventDefault(): void }) => void): unknown
  quit(): void
}

/** How long quitting waits for the link to say goodbye on Bonjour and close its connections. */
export const LINK_QUIT_WAIT_MS = 1500

/**
 * Stops the app's link when worfy quits (src/main/index.ts), so Bonjour's goodbye goes out (other
 * worfy drop this one from "Link a machine" at once, not after the announcement's TTL of 8 hours)
 * and the Linked machines see the connections close.
 *
 * In `will-quit`, not `before-quit`: Electron fires `will-quit` only once every `before-quit`
 * handler has let the quit through, so the link never quits over another part's wait — Autopilot
 * holds `before-quit` until its runs have stopped and their journal is written
 * (src/main/ipc/autopilot.ts), and a later app.quit() from here would find its handler already
 * done and quit under it. In `will-quit` the link holds the quit while its stop is pending — on
 * every `will-quit`, not only the first: another part waiting there (the shells,
 * src/main/ipc/terminal.ts) may quit again before the link is done. At most `waitMs`.
 */
export function stopLinkOnQuit(app: QuitApp, stop: () => Promise<void> | undefined = stopAppLink, waitMs = LINK_QUIT_WAIT_MS): void {
  let stopping: Promise<void> | undefined
  let done = false
  app.on('will-quit', (event) => {
    if (stopping === undefined) {
      const started = stop()
      if (started === undefined) return
      const waited = new Promise<void>((resolve) => setTimeout(resolve, waitMs))
      stopping = Promise.race([started, waited])
        .catch((error: unknown) => console.warn(`[link] could not stop the link on quit: ${messageOf(error)}`))
        .finally(() => {
          done = true
        })
    }
    if (done) return
    event.preventDefault()
    // On a later turn of the event loop, never from a microtask: Electron ignores app.quit() until
    // its `will-quit` dispatch has returned, and a stop with nothing to wait for settles before that.
    void stopping.finally(() => setTimeout(() => app.quit(), 0))
  })
}

/** The undo of the app's journal of `[link]` lines (log-file.ts); set once it is on. */
let appJournal: (() => void) | undefined

/**
 * Starts the app's link over worfy's data folder (src/main/index.ts, after registerIpc). The
 * `[link]` lines go to <dataDir>/link/link.log from here on (log-file.ts, worfy-link ticket 36),
 * the warning of src/main/index.ts about a failed start included.
 */
export async function startAppLink(options: { buildKind: BuildKind; buildVersion: string }): Promise<LinkService> {
  const environment = appLinkEnvironment(options.buildKind)
  try {
    appJournal ??= teeLinkConsole(new LinkLogFile({ dir: join(dataRoot(), 'link') }))
    // Imported here, not at the top: broadcast.ts and keep-awake.ts reach Electron, and the link
    // tests run without it.
    const [{ addClient }, { powerMonitor }, { LinkKeepAwake, PhoneKeepAwake }] = await Promise.all([import('../broadcast'), import('electron'), import('./keep-awake')])
    const service = await LinkService.start({
      dataDir: dataRoot(),
      ...options,
      addClient,
      ...(environment.listenHost === undefined ? {} : { listenHost: environment.listenHost }),
      ...(environment.interfaces === undefined ? {} : { networkInterfaces: () => environment.interfaces ?? {}, listInterfaces: true }),
      readMagicDnsName: () => readSelfDnsName(),
      health: healthReports(),
    })
    const journal = {
      stop: (): void => {
        appJournal?.()
        appJournal = undefined
      },
    }
    appLinkValue = wireAppLink(service, {
      bonjour: environment.bonjour,
      power: powerMonitor,
      keepAwake: (followed) => new LinkKeepAwake(followed),
      phoneAwake: (followed) => new PhoneKeepAwake(followed, powerMonitor),
      journal,
    })
    appProblem = undefined
    return service
  } catch (error) {
    appProblem = `the link service could not start: ${messageOf(error)}`
    throw error
  } finally {
    announceAppLink()
  }
}
