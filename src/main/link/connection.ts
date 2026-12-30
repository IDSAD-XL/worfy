// One established link connection to a Linked machine, whichever side opened it: frames in and out
// (messages.ts), IPC calls with their answers, and a ping/pong heartbeat. A connection that misses
// a pong within the interval is terminated, and 'close' tells the service it is gone.
import { EventEmitter } from 'node:events'
import type WebSocket from 'ws'
import type { IpcResult } from '../../shared/ipc/channels'
import { frameSchema, LINK_MAX_PAYLOAD, type Frame } from './messages'

/** How often a connection pings; a connection without a pong by the next ping is dropped. */
export const PING_INTERVAL_MS = 15_000

/** How long an IPC call over the link waits for its answer. */
export const CALL_TIMEOUT_MS = 30_000

/** Close codes the link uses on top of the WebSocket ones. */
export const CLOSE_REVOKED = 4003
export const CLOSE_UNLINKED = 4004
/** An address set by hand replaced this connection (worfy-link ticket 40): the Machine stays connected over the new one. */
export const CLOSE_REPLACED = 4005

/** A size in MB, two decimals cut, as people read it in a message. */
const megabytes = (bytes: number): string => `${Math.floor((bytes / (1024 * 1024)) * 100) / 100} MB`

export interface LinkConnectionEvents {
  frame: [Frame]
  /** `why` says in words for the journal how it ended: no address, no name of a Machine. */
  close: [code: number, why: string]
}

/** The place of an event in its stream (event-stream.ts). */
export interface EventMark {
  /** The stream. */
  s: string
  /** The number of the event in it. */
  n: number
  /** Takes the frame of an event that fits a connection, whether or not this one still sends it. */
  keep: (text: string, bytes: number) => void
}

const missedPong = (since: number): string => `no answer to a ping for ${((performance.now() - since) / 1000).toFixed(1)} s`

/** How the other side ended it: 1006 is ws's own code for a connection without a close frame. */
const closedThere = (code: number): string => `closed by the other side${code === 1006 ? ' without a close frame' : ''}, code ${code}`

/** The code of a socket error (ECONNRESET, WS_ERR_UNSUPPORTED_MESSAGE_LENGTH); its message may name an address. */
function socketError(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code) ? `socket error ${code}` : 'socket error'
}

export class LinkConnection extends EventEmitter<LinkConnectionEvents> {
  private nextCallId = 0
  private readonly pending = new Map<number, { resolve: (result: IpcResult<unknown>) => void; timer: NodeJS.Timeout }>()
  private readonly heartbeat: NodeJS.Timeout
  private alive = true
  /** Pongs so far: checkNow waits for one more, apart from the heartbeat's own `alive`. */
  private pongs = 0
  private closed = false
  /** When the heartbeat's last ping went out. */
  private pingedAt = 0
  /** Why this side ended the connection, or the error its socket met; the first one counts. */
  private why: string | undefined
  /** The channels of the events that did not fit, each told of once. */
  private readonly tooLarge = new Set<string>()
  private readonly warn: (message: string) => void
  /** When the other side last answered or said something, by `now`: a pong or any message. Its end may be noticed much later, after a sleep of this computer. */
  heardAt: number

  constructor(
    private readonly ws: WebSocket,
    /** The Linked machine at the other end. */
    readonly machineId: string,
    /** Which side opened it: 'out' — this Machine connected, 'in' — the other one did. */
    readonly direction: 'in' | 'out',
    options: { pingIntervalMs?: number; now?: () => number; warn: (message: string) => void },
  ) {
    super()
    this.warn = options.warn
    const now = options.now ?? Date.now
    this.heardAt = now()
    ws.on('message', (data) => {
      this.heardAt = now()
      // Once either side started closing (a revoke, linking again), nothing more is acted on.
      if (ws.readyState !== ws.OPEN) return
      let frame: Frame
      try {
        const parsed = frameSchema.safeParse(JSON.parse(String(data)))
        if (!parsed.success) throw new Error('not a frame')
        frame = parsed.data
      } catch {
        options.warn(`[link] Machine ${machineId} sent a malformed frame; dropped`)
        return
      }
      if (frame.t === 'result') {
        const waiting = this.pending.get(frame.id)
        if (waiting === undefined) return
        this.pending.delete(frame.id)
        clearTimeout(waiting.timer)
        // JSON drops a `value` that is undefined (a void channel); the result still has one.
        waiting.resolve(frame.result.ok ? { ok: true, value: frame.result.value } : frame.result)
        return
      }
      this.emit('frame', frame)
    })
    ws.on('pong', () => {
      this.alive = true
      this.pongs += 1
      this.heardAt = now()
    })
    ws.on('close', (code) => this.finish(code))
    ws.on('error', (error) => {
      // 'close' follows.
      this.why ??= socketError(error)
    })
    this.heartbeat = setInterval(() => {
      if (!this.alive) {
        this.why ??= missedPong(this.pingedAt)
        ws.terminate()
        return
      }
      this.alive = false
      this.pingedAt = performance.now()
      ws.ping()
    }, options.pingIntervalMs ?? PING_INTERVAL_MS)
    this.heartbeat.unref()
  }

  get isOpen(): boolean {
    return !this.closed && this.ws.readyState === this.ws.OPEN
  }

  send(frame: Frame): void {
    if (!this.isOpen) return
    this.ws.send(JSON.stringify(frame))
  }

  /**
   * Sends an IPC event. One over LINK_MAX_PAYLOAD bytes is not sent: the receiver would close the connection (code 1009),
   * and every call on it.
   */
  event(channel: string, payload: unknown, mark?: EventMark): void {
    const bytes = this.sendEvent(channel, payload, undefined, mark)
    if (bytes <= LINK_MAX_PAYLOAD || this.tooLarge.has(channel)) return
    this.tooLarge.add(channel)
    this.warn(`[link] the event ${channel} is ${bytes} bytes, more than the ${LINK_MAX_PAYLOAD} a link connection carries; Machine ${this.machineId} does not get it`)
  }

  /**
   * Sends an IPC event: false when it is over LINK_MAX_PAYLOAD bytes, and it was not sent; else `out` is called once the
   * socket has written it, with all that was sent before it, or the connection is closed.
   */
  deliver(channel: string, payload: unknown, out: () => void, mark?: EventMark): boolean {
    return this.sendEvent(channel, payload, out, mark) <= LINK_MAX_PAYLOAD
  }

  /** Sends the frame of an event kept from an earlier connection (event-stream.ts). */
  sendText(text: string): void {
    if (this.isOpen) this.ws.send(text)
  }

  /** The size of the event, in bytes; 0 when nobody takes it any more. */
  private sendEvent(channel: string, payload: unknown, out?: () => void, mark?: EventMark): number {
    if (!this.isOpen && mark === undefined) {
      out?.()
      return 0
    }
    const text = JSON.stringify({ t: 'event', channel, payload, ...(mark === undefined ? {} : { s: mark.s, n: mark.n }) } satisfies Frame)
    // The receiver counts the UTF-8 bytes of a text message, not its UTF-16 length.
    const bytes = Buffer.byteLength(text)
    if (bytes > LINK_MAX_PAYLOAD) return bytes
    mark?.keep(text, bytes)
    if (!this.isOpen) {
      out?.()
      return 0
    }
    if (out === undefined) this.ws.send(text)
    else this.ws.send(text, () => out())
    return bytes
  }

  /**
   * Answers call `id` of `channel` with its result. The receiver closes a connection that sends it
   * a message over LINK_MAX_PAYLOAD bytes (code 1009), which would break every call on it; a result
   * that large goes out as an error of this one call instead, and the connection stays.
   */
  answer(id: number, channel: string, result: IpcResult<unknown>): void {
    if (!this.isOpen) return
    const text = JSON.stringify({ t: 'result', id, result } satisfies Frame)
    // The receiver counts the UTF-8 bytes of a text message, not its UTF-16 length.
    const bytes = Buffer.byteLength(text)
    if (bytes <= LINK_MAX_PAYLOAD) {
      this.ws.send(text)
      return
    }
    this.warn(`[link] the answer to ${channel} is ${bytes} bytes, more than the ${LINK_MAX_PAYLOAD} a link connection carries; Machine ${this.machineId} gets an error instead`)
    this.send({ t: 'result', id, result: { ok: false, error: `${channel}: the answer is too large to send over the link` } })
  }

  /**
   * Calls an IPC channel on the other Machine; resolves with its IpcResult, never rejects. A call
   * over LINK_MAX_PAYLOAD bytes (an image or an attachment of many megabytes) is refused here,
   * before it is sent: the receiver would close the connection (code 1009) and every call on it.
   */
  call(channel: string, input: unknown, timeoutMs = CALL_TIMEOUT_MS): Promise<IpcResult<unknown>> {
    if (!this.isOpen) return Promise.resolve({ ok: false, error: `${channel}: the Linked machine is not connected` })
    const id = this.nextCallId++
    const text = JSON.stringify({ t: 'call', id, channel, input } satisfies Frame)
    // The receiver counts the UTF-8 bytes of a text message, not its UTF-16 length.
    const bytes = Buffer.byteLength(text)
    if (bytes > LINK_MAX_PAYLOAD) {
      return Promise.resolve({ ok: false, error: `${channel}: the request is ${megabytes(bytes)}, more than the ${megabytes(LINK_MAX_PAYLOAD)} a link to another machine carries` })
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        resolve({ ok: false, error: `${channel}: the Linked machine did not answer in time` })
      }, timeoutMs)
      this.pending.set(id, { resolve, timer })
      this.ws.send(text)
    })
  }

  close(code = 1000, reason = ''): void {
    if (this.closed) return
    this.why ??= `closed by this Machine, code ${code}`
    this.ws.close(code, reason)
    // A peer that never answers the close handshake is cut off after a second.
    setTimeout(() => this.ws.terminate(), 1000).unref()
  }

  /**
   * Pings now and cuts the connection when no pong comes within `timeoutMs`: after a change of
   * network a connection over an address this machine no longer has is dead, and the heartbeat
   * would take up to two intervals to notice (worfy-link ticket 36).
   */
  checkNow(timeoutMs: number): void {
    if (this.closed) return
    const before = this.pongs
    const at = performance.now()
    try {
      this.ws.ping()
    } catch {
      this.why ??= 'a ping could not be sent'
      this.ws.terminate()
      return
    }
    setTimeout(() => {
      if (this.closed || this.pongs !== before) return
      this.why ??= missedPong(at)
      this.ws.terminate()
    }, timeoutMs).unref()
  }

  /** Cuts the connection at once (service stop). */
  terminate(): void {
    this.why ??= 'cut by this Machine'
    this.ws.terminate()
  }

  private finish(code: number): void {
    if (this.closed) return
    this.closed = true
    clearInterval(this.heartbeat)
    for (const [id, waiting] of this.pending) {
      clearTimeout(waiting.timer)
      waiting.resolve({ ok: false, error: `call ${id}: the connection to the Linked machine closed` })
    }
    this.pending.clear()
    const { why } = this
    this.emit('close', code, why === undefined ? closedThere(code) : why.startsWith('socket error') ? `${why}, code ${code}` : why)
  }
}
