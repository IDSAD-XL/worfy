// Keeping a connection to every Linked machine (worfy-link ticket 02; ADR-0052, point 5).
//
// - At the start, and when a Machine is linked, this side dials it (LinkService.connect).
// - After a failed dial or a dropped connection: the next dial after a pause that doubles from
//   `firstDelayMs` up to `maxDelayMs` (1 s → 30 s by default). An open connection resets it.
// - An address for it from Bonjour (discovery.ts) while it is not connected: one dial there at
//   once. An announcement proves nothing — anyone can announce any Machine id — so the address is
//   kept only when the remembered certificate answers there (LinkService.connect, `via`); another
//   certificate leaves the record and the "certificate changed" mark alone. While a connection is
//   open, in either direction, an announcement is ignored.
// - A revoked or forgotten Machine is not dialled again. A 401 from the other side makes the service
//   forget it (service.ts, connect), which ends the dials too.
//
// - At once, without the pause and with the count of failures reset (worfy-link ticket 36): when
//   this Machine wakes up, when its network changes (watchNetwork below), and on `link.reconnect`
//   (reconnect). A dial already running is followed by another one at once when it fails. Each dial
//   tries the remembered address (with its names, LinkService.connect), then the address Bonjour
//   sees the Machine at now, when it sees one elsewhere (`seenAt`).
//
// A phone is never dialled (worfy-mobile ticket 02; ADR-0133): it listens nowhere, dials by itself and is away most of
// the day. Each dial goes to one of LinkService.linkedComputers(), and only they count as unavailable. A Machine that
// says it is a phone only in a `hello` stops being dialled then.
//
// Both sides dial: each keeps its own connections, and a Machine counts as online while any
// connection to it, made by either side, is open (LinkService.isConnected). A refusal for another
// certificate is shown in the row ("certificate changed") and keeps being retried at the long pause:
// linking again, or a connection to or from the Machine with the remembered certificate, clears it. A
// refusal for another link protocol is retried the same way, and the row says to update worfy (lastError).
import { EventEmitter } from 'node:events'
import { networkInterfaces as osNetworkInterfaces } from 'node:os'
import { isLocalNetworkAddress, isTailscaleAddress } from './checks'
import { LinkConnectError } from './client'
import type { LinkService } from './service'

/** Where Bonjour sees a Machine now. */
export interface SeenAddress {
  host: string
  port: number
}

export interface LinkConnectionsOptions {
  /** The pause before the first retry; 1 s by default. */
  firstDelayMs?: number
  /** The longest pause between retries; MAX_RETRY_DELAY_MS by default. */
  maxDelayMs?: number
  /** Where Bonjour sees Linked machine `id` now (discovery.ts, lastSeen); none by default. */
  seenAt?: (id: string) => SeenAddress | undefined
  /** Where a failed dial is told, once per new reason (the journal, log-file.ts); console.log by default. */
  log?: (message: string) => void
}

/** How the last dial to a Linked machine failed. */
export interface DialFailure {
  /** For the journal, once per new text; never a token. The other side's words may be in it, so no window shows it. */
  message: string
  /**
   * The Machine answered, with the remembered certificate, and refused this worfy's link protocol. A
   * dial at an announced address never takes it back: anyone may announce one where nothing answers.
   */
  otherProtocol: boolean
}

/** The longest pause between two dials to a Linked machine that does not answer. */
export const MAX_RETRY_DELAY_MS = 30_000

interface Peer {
  timer: NodeJS.Timeout | null
  /** Failed dials in a row: the next pause is delayFor(failures), at least the first one. */
  failures: number
  dialing: boolean
  /** A dial at once was asked for while one ran: when that one fails, the next starts without the pause. */
  again: boolean
  lastError: DialFailure | null
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const isOtherProtocol = (error: unknown): boolean => error instanceof LinkConnectError && error.kind === 'protocol'

export class LinkConnections extends EventEmitter<{ changed: [] }> {
  private readonly peers = new Map<string, Peer>()
  private readonly firstDelayMs: number
  private readonly maxDelayMs: number
  private readonly seenAt: (id: string) => SeenAddress | undefined
  private readonly log: (message: string) => void
  private readonly subscriptions: [string, (...args: never[]) => void][] = []
  private started = false
  private stopped = false

  constructor(
    private readonly service: LinkService,
    options: LinkConnectionsOptions = {},
  ) {
    super()
    this.firstDelayMs = options.firstDelayMs ?? 1_000
    this.maxDelayMs = options.maxDelayMs ?? MAX_RETRY_DELAY_MS
    this.seenAt = options.seenAt ?? (() => undefined)
    this.log = options.log ?? ((message) => console.log(message))
  }

  /** Dials every Linked machine but the phones, and follows the service from now on. */
  start(): void {
    if (this.started) return
    this.started = true
    this.listen('linked', ({ id }: { id: string }) => this.dial(id))
    this.listen('connected', ({ id }: { id: string }) => {
      const peer = this.peer(id)
      peer.failures = 0
      peer.lastError = null
      this.clearTimer(peer)
      this.emit('changed')
    })
    this.listen('disconnected', ({ id }: { id: string }) => {
      if (this.isDialled(id)) this.schedule(id)
      this.emit('changed')
    })
    this.listen('unlinked', ({ id }: { id: string }) => this.drop(id))
    this.listen('hello', ({ id }: { id: string }) => {
      if (this.peers.has(id) && !this.isDialled(id)) this.drop(id)
    })
    this.listen('certificate-changed', () => this.emit('changed'))
    for (const machine of this.service.linkedComputers()) this.dial(machine.id)
  }

  /** Stops dialling; open connections stay with the service. */
  stop(): void {
    this.stopped = true
    for (const [event, listener] of this.subscriptions) this.service.off(event as 'linked', listener as never)
    this.subscriptions.length = 0
    for (const peer of this.peers.values()) this.clearTimer(peer)
    this.peers.clear()
  }

  /** Bonjour announced Linked machine `id` at host:port: when it is not connected, one dial there at once. */
  seen(id: string, host: string, port: number): void {
    if (this.stopped || this.service.isStopped || !this.isDialled(id) || this.service.isConnected(id)) return
    if (this.peers.get(id)?.dialing === true) return
    this.dial(id, { host, port })
  }

  /**
   * Dials Linked machine `id` now, or every one that is not connected when `id` is absent: the pause
   * is skipped and the count of failures starts again (wake-up, a new network, `link.reconnect`).
   */
  reconnect(id?: string): void {
    if (this.stopped || this.service.isStopped) return
    const ids = id === undefined ? this.service.linkedComputers().map((machine) => machine.id) : [id]
    for (const each of ids) {
      if (!this.isDialled(each) || this.service.isConnected(each)) continue
      const peer = this.peer(each)
      peer.failures = 0
      this.clearTimer(peer)
      if (peer.dialing) peer.again = true
      else this.dial(each)
    }
  }

  /** Whether any Linked machine that is dialled is not connected (Bonjour then keeps searching for it). */
  anyUnavailable(): boolean {
    return this.service.linkedComputers().some((machine) => !this.service.isConnected(machine.id))
  }

  /** Whether a dial to `id` runs now; the row's "Reconnect" waits for it (worfy-link ticket 37). */
  isDialing(id: string): boolean {
    return this.peers.get(id)?.dialing === true
  }

  /** How the last dial to `id` failed; null when it did not, or it is connected. */
  lastError(id: string): DialFailure | null {
    return this.service.isConnected(id) ? null : (this.peers.get(id)?.lastError ?? null)
  }

  /** The pause after `failures` failed dials in a row (1-based): firstDelayMs · 2^(failures − 1), at most maxDelayMs. */
  delayFor(failures: number): number {
    return Math.min(this.maxDelayMs, this.firstDelayMs * 2 ** Math.max(0, failures - 1))
  }

  private listen(event: string, listener: (payload: never) => void): void {
    this.service.on(event as 'linked', listener as never)
    this.subscriptions.push([event, listener])
  }

  /** Whether Machine `id` is linked and is a computer: a phone, and one forgotten, is not dialled. */
  private isDialled(id: string): boolean {
    return this.service.linkedComputers().some((machine) => machine.id === id)
  }

  private peer(id: string): Peer {
    let peer = this.peers.get(id)
    if (peer === undefined) {
      peer = { timer: null, failures: 0, dialing: false, again: false, lastError: null }
      this.peers.set(id, peer)
    }
    return peer
  }

  private clearTimer(peer: Peer): void {
    if (peer.timer !== null) clearTimeout(peer.timer)
    peer.timer = null
  }

  private drop(id: string): void {
    const peer = this.peers.get(id)
    if (peer !== undefined) this.clearTimer(peer)
    this.peers.delete(id)
    this.emit('changed')
  }

  private schedule(id: string): void {
    if (this.stopped || this.service.isStopped) return
    const peer = this.peer(id)
    if (peer.timer !== null || peer.dialing) return
    peer.timer = setTimeout(() => {
      peer.timer = null
      this.dial(id)
    }, this.delayFor(Math.max(1, peer.failures)))
    peer.timer.unref()
  }

  /**
   * Dials `id` at its remembered address and names, then where Bonjour sees it now when that is
   * elsewhere; or once at `via` (an address from Bonjour).
   */
  private dial(id: string, via?: SeenAddress): void {
    if (this.stopped || this.service.isStopped || !this.isDialled(id) || this.service.isConnected(id)) return
    const peer = this.peer(id)
    if (peer.dialing) return
    this.clearTimer(peer)
    peer.dialing = true
    peer.again = false
    // The windows show the dial (isDialing); its end announces itself below.
    this.emit('changed')
    this.attempt(id, via).then(
      () => {
        peer.dialing = false
        peer.again = false
        peer.failures = 0
        peer.lastError = null
        // Closed again right after opening: the 'disconnected' came while dialing, schedule now.
        if (!this.service.isConnected(id) && this.isDialled(id)) this.schedule(id)
        this.emit('changed')
      },
      (error: unknown) => {
        peer.dialing = false
        // Forgotten meanwhile (a 401 makes the service forget it), or a phone, as its `hello` said: no more dials.
        if (!this.isDialled(id)) {
          this.peers.delete(id)
          this.emit('changed')
          return
        }
        // A failed try at an announced address does not lengthen the pause: the announcement may be forged.
        if (via === undefined) peer.failures += 1
        // Once per reason, not once per retry: a Machine that is off fails every 30 s for hours.
        const reason = messageOf(error)
        if (reason !== peer.lastError?.message) {
          const name = this.service.linkedMachines().find((machine) => machine.id === id)?.name
          this.log(`[link] a dial to Machine ${id}${name === undefined ? '' : ` (${name})`} failed: ${reason}`)
        }
        // Connected by itself while this dial ran: the failure is out of date, also once that connection closes.
        peer.lastError = this.service.isConnected(id)
          ? null
          : { message: reason, otherProtocol: isOtherProtocol(error) || (via !== undefined && peer.lastError?.otherProtocol === true) }
        if (peer.again) {
          peer.again = false
          peer.failures = 0
          this.dial(id)
        } else if (!this.service.isConnected(id)) this.schedule(id)
        this.emit('changed')
      },
    )
  }

  /** One dial: `via`, or the remembered address and names, then the address Bonjour sees now. */
  private async attempt(id: string, via?: SeenAddress): Promise<void> {
    if (via !== undefined) return this.service.connect(id, via)
    try {
      await this.service.connect(id)
    } catch (error) {
      const seen = this.seenAt(id)
      const record = this.service.linkedMachines().find((machine) => machine.id === id)
      if (seen === undefined || record === undefined || this.stopped || this.service.isStopped || this.service.isConnected(id)) throw error
      if (seen.host === record.address && seen.port === record.port) throw error
      try {
        await this.service.connect(id, seen)
      } catch (second) {
        const message = `${messageOf(error)}; at ${seen.host}:${seen.port}, where Bonjour sees it: ${messageOf(second)}`
        // The row needs to know it whichever of the two addresses said it.
        if (isOtherProtocol(error) || isOtherProtocol(second)) throw new LinkConnectError('protocol', message)
        throw new Error(message, { cause: second })
      }
    }
  }
}

/**
 * What watchNetwork compares: this machine's addresses that may carry the link, as
 * `"<interface> <address>"`, sorted. The rules are those of mdnsInterfaces (discovery.ts) and of the
 * server's peer check (checks.ts): IPv4 only, not internal, not link-local 169.254/16, in a local
 * range or in Tailscale's (whatever "Link through Tailscale" says, so TailnetSelfName in tailscale.ts
 * still reads the name again when the Tailscale address changes). IPv6 is left out (worfy-link
 * ticket 42): Windows rotates its temporary addresses on a timer, and Hyper-V and WSL switches come
 * and go with only `fe80::`, and none of them carries the link.
 */
export function networkSignature(interfaces: ReturnType<typeof osNetworkInterfaces>): string {
  return signatureEntries(interfaces).join('\n')
}

function signatureEntries(interfaces: ReturnType<typeof osNetworkInterfaces>): string[] {
  const entries = new Set<string>()
  for (const [name, list] of Object.entries(interfaces)) {
    for (const entry of list ?? []) {
      if (entry.family !== 'IPv4' || entry.internal || entry.address.startsWith('169.254.') || entry.address.startsWith('127.')) continue
      if (isTailscaleAddress(entry.address) || isLocalNetworkAddress(entry.address)) entries.add(`${name} ${entry.address}`)
    }
  }
  return [...entries].sort()
}

/** A change of network as watchNetwork tells it: the `"<interface> <address>"` entries that came and went. */
export interface NetworkChange {
  added: string[]
  removed: string[]
}

/**
 * Calls `changed` when the machine's addresses change: another network, a new DHCP address, the
 * Tailscale adapter up or down. Node and Electron have no event for it, so the interfaces are read
 * every `intervalMs` (5 s by default). A new set of addresses counts once two reads in a row see it
 * (worfy-link ticket 42): an adapter that goes and comes back between two reads is no change, and a
 * real one is told 5 to 10 s after it happens. An unreadable read is skipped. The change is told
 * against the last set that counted. Returns the stop.
 */
export function watchNetwork(
  changed: (change: NetworkChange) => void,
  options: { interfaces?: () => ReturnType<typeof osNetworkInterfaces>; intervalMs?: number } = {},
): () => void {
  const read = options.interfaces ?? osNetworkInterfaces
  const signature = (): string[] | undefined => {
    try {
      return signatureEntries(read())
    } catch {
      // Unreadable this time (it throws on some systems while an adapter goes away): the next read decides.
      return undefined
    }
  }
  const key = (entries: string[]): string => entries.join('\n')
  // The set that counts, and a new one seen once, waiting for the next read to confirm it.
  let last = signature()
  let pending: string[] | undefined
  const timer = setInterval(() => {
    const now = signature()
    if (now === undefined) return
    if (last === undefined) {
      last = now
      return
    }
    if (key(now) === key(last)) {
      pending = undefined
      return
    }
    if (pending === undefined || key(pending) !== key(now)) {
      pending = now
      return
    }
    const before = new Set(last)
    const after = new Set(now)
    last = now
    pending = undefined
    changed({ added: now.filter((entry) => !before.has(entry)), removed: [...before].filter((entry) => !after.has(entry)) })
  }, options.intervalMs ?? 5_000)
  timer.unref()
  return () => clearInterval(timer)
}
