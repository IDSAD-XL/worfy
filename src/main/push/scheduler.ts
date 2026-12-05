// The one scheduler of main's push updates (worfy-perf ticket 05): the clients of the app (src/main/clients.ts) subscribe
// to an answer instead of asking for it on a timer of their own, and main sends it again when it changed.
//
// - A key is a channel with its arguments: one read of it serves every client subscribed to it. A client that comes later
//   gets the answer as it is, and the last one to leave ends the key. A client leaves by its own close, when it is
//   destroyed, or when its window loads another document.
// - What tells of a change is a touch of a topic: an event of a file, of the transcript index's worker, of the registry of
//   Sessions. The touches of a key are merged: it is read once, COLLECT_MS after the change the first of them told of, and
//   never within GAP_MS of its last send. An answer equal to the last one is not sent.
// - The safety tick: a key is read every SAFETY_MS whatever its events said, with `fresh` — past what the reader keeps on
//   the word of events — so a change whose event was lost shows within that time. A source may have it later (PushPace).
// - A read that fails is an answer too: its reason is sent once, and the key is read again after RETRY_MS, twice as long
//   after each failure in a row and at most SAFETY_MS, whatever touches it meanwhile. A read with no answer for
//   READ_LIMIT_MS has failed.
// - At most READS_AT_ONCE reads of one channel run at once, but for a client's own first read.
// - A client over a connection (a Linked machine: one whose `deliver` says when what it was sent is out of this process)
//   is sent one update at a time. The keys that changed meanwhile wait, and each goes out as it is then: what a slow
//   connection carries is the latest answer, never a queue of them. A key all of whose clients wait is not read meanwhile.
//   An update too large for the connection is a failure of its key for that client.
// - Each send is told the update the subscriber was given last (`given`, by its call or a send), so a channel may send
//   only what changed since (src/main/push/handlers.ts, worfy-polish ticket 216).
//
// One timer serves every key; it never keeps the process running.
import { isDeepStrictEqual } from 'node:util'
import { ClientHolders, onNewDocument, type ClientId, type NavigatingClient } from '../clients'
import { runLabelled } from '../perf/watchdog'

/**
 * How long after a change its key is read, the time the read takes aside (it is read that much sooner, by its last
 * read): the answer is in the window within a second of the change.
 */
export const COLLECT_MS = 950
/** The least time between a send of a key and its next read. */
export const GAP_MS = 1_000
/** How often a key is read with nothing that told of a change, at most. */
export const SAFETY_MS = 30_000
/** When a failed read is tried again: doubled after each failure in a row, at most SAFETY_MS. */
export const RETRY_MS = 5_000
/** A read with no answer for this long has failed: a source that hangs does not stop its key for good. */
export const READ_LIMIT_MS = 120_000
/** How many reads of one channel run at once. */
export const READS_AT_ONCE = 4
/** A read that took longer than this is not started any sooner for it: the touches of a burst are still merged. */
const READ_AHEAD_MS = 450

/** An answer, or the reason there is none. */
export type PushResult<T> = { ok: true; value: T } | { ok: false; error: string }

/** An answer with its version: a higher one is newer, over every key of this process. */
export interface PushUpdate<T> {
  version: number
  result: PushResult<T>
}

/** How a key is read on, by its last answer. */
export interface PushPace {
  /** Read again this long after the last read: nothing tells of this answer's changes. */
  againMs?: number
  /** Its safety tick, SAFETY_MS at least and by default; Infinity — none: a read for nothing costs too much (it starts a process). */
  safetyMs?: number
}

export interface PushSource<T> {
  /** The channel: the label of its reads for the main-thread watchdog, and what READS_AT_ONCE counts by. */
  readonly channel: string
  /** What a touch may name to have the key read. */
  readonly topics: readonly string[]
  /** Reads the answer; `fresh` — nothing kept on the word of events is trusted. */
  read(fresh: boolean): Promise<T>
  pace?(value: T): PushPace
  /** Rejects when its clients may not have the answer (any more): asked before one is given an answer that was read already. */
  allowed?(): Promise<unknown>
  /** The key ended: its last client left. */
  closed?(): void
}

/**
 * Sends an update to a client. To one over a connection: false when it is too large for it, and then nothing was sent;
 * else `out` is called once the update is out of this process, or never will be. `given` is the update the client was
 * given last for this key, by its call or a send; null — none, or it did not fit.
 */
export type PushSend<T> = (update: PushUpdate<T>, out: () => void, given: PushUpdate<T> | null) => boolean | void

const TOO_LARGE = 'the answer is too large to send over the link'

/** The clock and the timer of a scheduler; a test passes its own. */
export interface PushClock {
  now(): number
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
}

const realClock: PushClock = {
  now: () => performance.now(),
  setTimeout: (run, ms) => setTimeout(run, ms).unref(),
  clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout),
}

export interface TouchOptions {
  /** How long ago the change was: what told of it took that long. */
  lagMs?: number
  /** The least time since the key's last read; GAP_MS by default. For a source of many touches and a read that costs. */
  gapMs?: number
}

interface Subscriber {
  readonly client: NavigatingClient
  readonly send: PushSend<unknown>
  /** Whether its own call is answered: until then the answer goes there. */
  answered: boolean
  /** Its last update was too large for its connection. */
  tooLarge: boolean
  /** The update it was given last, by its call or a send. */
  given: PushUpdate<unknown> | null
}

/** What a client over a connection is sent. */
interface Outbox {
  /** An update is on its way out. */
  busy: boolean
  /** The keys that changed meanwhile, the first to change first. */
  readonly waiting: Set<string>
}

interface Entry {
  readonly key: string
  readonly source: PushSource<unknown>
  readonly subscribers: Map<ClientId, Subscriber>
  update: PushUpdate<unknown> | null
  /** The read under way. */
  reading: Promise<void> | null
  /** When the last read started, and how long it took. */
  readAt: number
  readMs: number
  sentAt: number
  /** When the key was last read past what events tell; at first, when it was opened. */
  freshAt: number
  /** When a touch, the pace or a retry wants a read; Infinity — none does. */
  dueAt: number
  /** No read before this: the last one failed. */
  notBefore: number
  failures: number
  pace: PushPace
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export class PushScheduler {
  private readonly entries = new Map<string, Entry>()
  /** The clients whose new documents are watched: once per client object. */
  private readonly watched = new WeakSet<object>()
  private readonly holders = new ClientHolders((id) => this.drop(id))
  /** By client object: a client that comes back under the id of an old one has its own. */
  private readonly outboxes = new WeakMap<object, Outbox>()
  /** How many scheduled reads of each channel run. */
  private readonly running = new Map<string, number>()
  /** The last version given; it starts at the clock, so a Machine that started again gives higher ones than before. */
  private versions = Date.now() * 1_000
  private timer: unknown = null
  private timerAt = Infinity

  constructor(private readonly clock: PushClock = realClock) {}

  /** How many keys are kept. */
  get size(): number {
    return this.entries.size
  }

  /**
   * Subscribes `client` to `key` and answers it as it is. The subscription is in place before this first waits, so a
   * close right after finds it, and it stays when the read failed: the answer is sent once there is one. An answer the
   * key already has is given at once, and read again soon, in case something changed untold.
   */
  async open<T>(client: NavigatingClient, key: string, source: PushSource<T>, send: PushSend<T>): Promise<PushUpdate<T>> {
    // A client destroyed meanwhile: an answer nobody waits for, and nothing kept.
    if (!this.holders.hold(client)) {
      const result = await this.resultOf(source, false)
      source.closed?.()
      return { version: ++this.versions, result }
    }
    if (!this.watched.has(client)) {
      this.watched.add(client)
      // View ▸ Reload keeps the webContents: the old page's subscriptions go with its document.
      onNewDocument(client, () => this.drop(client.id))
    }
    let entry = this.entries.get(key)
    if (entry === undefined) {
      entry = { key, source: source as PushSource<unknown>, subscribers: new Map(), update: null, reading: null, readAt: -Infinity, readMs: 0, sentAt: -Infinity, freshAt: this.clock.now(), dueAt: Infinity, notBefore: -Infinity, failures: 0, pace: {} }
      this.entries.set(key, entry)
    }
    // One that asks again (a second window behind one client of a Linked machine) keeps being sent to meanwhile.
    const subscriber: Subscriber = entry.subscribers.get(client.id) ?? { client, send: send as Subscriber['send'], answered: false, tooLarge: false, given: null }
    entry.subscribers.set(client.id, subscriber)
    if (entry.update === null || !entry.update.result.ok) await (entry.reading ?? this.read(entry, false))
    else {
      const refused = source.allowed === undefined ? null : await this.refusalOf(source.allowed)
      if (refused === null) this.want(entry, {})
      else this.take(entry, { ok: false, error: refused })
    }
    const update = entry.update as PushUpdate<T>
    subscriber.answered = true
    subscriber.given = update
    this.arm()
    return update
  }

  private async refusalOf(allowed: () => Promise<unknown>): Promise<string | null> {
    try {
      await allowed()
      return null
    } catch (error) {
      return reasonOf(error)
    }
  }

  /** Ends the subscription of a client to a key; false when it had none. */
  close(id: ClientId, key: string): boolean {
    const entry = this.entries.get(key)
    const subscriber = entry?.subscribers.get(id)
    if (entry === undefined || subscriber === undefined) return false
    entry.subscribers.delete(id)
    this.outboxes.get(subscriber.client)?.waiting.delete(key)
    if (entry.subscribers.size === 0) {
      this.entries.delete(key)
      entry.source.closed?.()
    }
    this.arm()
    return true
  }

  /** Something changed that the keys of `topic` may show. */
  touch(topic: string, options: TouchOptions = {}): void {
    let touched = false
    for (const entry of this.entries.values()) {
      if (!entry.source.topics.includes(topic)) continue
      this.want(entry, options)
      touched = true
    }
    if (touched) this.arm()
  }

  /** Ends every subscription. */
  dispose(): void {
    this.entries.clear()
    this.arm()
  }

  private drop(id: ClientId): void {
    for (const key of [...this.entries.keys()]) this.close(id, key)
  }

  private want(entry: Entry, { lagMs = 0, gapMs = GAP_MS }: TouchOptions): void {
    const changed = this.clock.now() - Math.max(0, lagMs)
    const at = Math.max(changed + COLLECT_MS - Math.min(entry.readMs, READ_AHEAD_MS), entry.readAt + gapMs)
    entry.dueAt = Math.min(entry.dueAt, at)
  }

  private freshDueOf({ freshAt, pace: { safetyMs = SAFETY_MS } }: Entry): number {
    return freshAt + Math.max(safetyMs, SAFETY_MS)
  }

  /** When the key is read next; Infinity — while it is read or none of its clients can be sent to, or never. */
  private nextOf(entry: Entry): number {
    if (entry.reading !== null || [...entry.subscribers.values()].every(({ client }) => this.outboxes.get(client)?.waiting.has(entry.key) === true)) return Infinity
    return Math.max(Math.min(entry.dueAt, this.freshDueOf(entry)), entry.sentAt + GAP_MS, entry.notBefore)
  }

  private arm(): void {
    let at = Infinity
    for (const entry of this.entries.values()) {
      if ((this.running.get(entry.source.channel) ?? 0) < READS_AT_ONCE) at = Math.min(at, this.nextOf(entry))
    }
    if (at === this.timerAt) return
    if (this.timer !== null) this.clock.clearTimeout(this.timer)
    this.timer = null
    this.timerAt = at
    if (at !== Infinity) this.timer = this.clock.setTimeout(() => this.run(), Math.max(0, at - this.clock.now()))
  }

  private run(): void {
    this.timer = null
    this.timerAt = Infinity
    const now = this.clock.now()
    // The longest due first, so a channel of more keys than READS_AT_ONCE gets to each of them.
    const due = [...this.entries.values()].map((entry) => ({ entry, at: this.nextOf(entry) }))
    for (const { entry } of due.filter(({ at }) => at <= now).sort((a, b) => a.at - b.at)) {
      const { channel } = entry.source
      const running = this.running.get(channel) ?? 0
      if (running >= READS_AT_ONCE) continue
      this.running.set(channel, running + 1)
      const fresh = this.freshDueOf(entry) <= now
      void this.read(entry, fresh).then(() => {
        this.running.set(channel, (this.running.get(channel) ?? 1) - 1)
        this.arm()
      })
    }
    this.arm()
  }

  /** Reads the key and sends what changed; never rejects. */
  private read(entry: Entry, fresh: boolean): Promise<void> {
    const started = this.clock.now()
    entry.readAt = started
    entry.dueAt = Infinity
    if (fresh) entry.freshAt = started
    entry.reading = this.resultOf(entry.source, fresh).then((result) => {
      entry.reading = null
      entry.readMs = this.clock.now() - started
      this.take(entry, result)
      this.arm()
    })
    return entry.reading
  }

  private async resultOf<T>(source: PushSource<T>, fresh: boolean): Promise<PushResult<T>> {
    let limit: unknown = null
    try {
      const late = new Promise<never>((_resolve, reject) => {
        limit = this.clock.setTimeout(() => reject(new Error(`no answer within ${READ_LIMIT_MS / 1_000} s`)), READ_LIMIT_MS)
      })
      const value = await Promise.race([runLabelled(source.channel, () => source.read(fresh)), late])
      return { ok: true, value }
    } catch (error) {
      return { ok: false, error: reasonOf(error) }
    } finally {
      this.clock.clearTimeout(limit)
    }
  }

  private take(entry: Entry, result: PushResult<unknown>): void {
    const now = this.clock.now()
    if (result.ok) {
      entry.failures = 0
      entry.notBefore = -Infinity
      entry.pace = entry.source.pace?.(result.value) ?? {}
      if (entry.pace.againMs !== undefined) entry.dueAt = Math.min(entry.dueAt, entry.readAt + entry.pace.againMs)
    } else {
      // Said once, not at every try.
      if (entry.failures === 0) console.error(`[push] ${entry.source.channel} failed: ${result.error}`)
      entry.notBefore = now + Math.min(RETRY_MS * 2 ** entry.failures, SAFETY_MS)
      entry.dueAt = entry.notBefore
      entry.failures += 1
    }
    if (entry.update !== null && isDeepStrictEqual(entry.update.result, result)) return
    entry.update = { version: ++this.versions, result }
    for (const subscriber of [...entry.subscribers.values()]) if (subscriber.answered) this.send(entry, entry.update, subscriber)
  }

  /** Sends the key's answer to a client, or has it wait for the one before it to be out. */
  private send(entry: Entry, update: PushUpdate<unknown>, subscriber: Subscriber): void {
    const { client } = subscriber
    if (client.isDestroyed()) {
      this.close(client.id, entry.key)
      return
    }
    const outbox = this.outboxOf(client)
    if (outbox?.busy === true) {
      outbox.waiting.add(entry.key)
      return
    }
    entry.sentAt = this.clock.now()
    let gone = false
    const out = (): void => {
      if (gone || outbox === null) return
      gone = true
      outbox.busy = false
      this.sendNext(client, outbox)
    }
    if (outbox !== null) outbox.busy = true
    try {
      const given = subscriber.given
      // Until it is sent, what the client has is not known: a send that throws leaves it so.
      subscriber.given = null
      const fits = subscriber.send(update, out, given) !== false
      if (!fits) {
        // Said once, not at every change.
        if (!subscriber.tooLarge) console.error(`[push] ${entry.source.channel} for ${String(client.id)} failed: ${TOO_LARGE}`)
        if (subscriber.tooLarge || subscriber.send({ version: update.version, result: { ok: false, error: TOO_LARGE } }, out, null) === false) out()
      } else subscriber.given = update
      subscriber.tooLarge = !fits
    } catch (error) {
      console.error(`[push] ${entry.source.channel} could not be sent`, error)
      out()
    }
  }

  /**
   * What a client over a connection was sent is out: sends it the first key that waits, also when a call of it was answered
   * with that meanwhile. All windows of a Machine are one client, and only the one that called has the answer.
   */
  private sendNext(client: NavigatingClient, outbox: Outbox): void {
    for (const key of outbox.waiting) {
      if (outbox.busy) break
      outbox.waiting.delete(key)
      const entry = this.entries.get(key)
      const subscriber = entry?.subscribers.get(client.id)
      if (entry === undefined || entry.update === null || subscriber?.client !== client) continue
      this.send(entry, entry.update, subscriber)
    }
    this.arm()
  }

  private outboxOf(client: NavigatingClient): Outbox | null {
    if (client.deliver === undefined) return null
    let outbox = this.outboxes.get(client)
    if (outbox === undefined) {
      outbox = { busy: false, waiting: new Set() }
      this.outboxes.set(client, outbox)
    }
    return outbox
  }
}

/** The app's scheduler: one for every domain. */
export const appPush = new PushScheduler()
