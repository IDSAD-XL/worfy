// The agreement of two Linked machines on where their one Assistant works (worfy-assistant-home ticket 01; ADR-0129):
// this Machine's record (record.ts), its exchange with the other Machine, and `assistant.on` kept in step with it.
//
// Two values. «On» — the person turned the Assistant on — is `on` of the record and moves with it. «Works here» — on, and
// this Machine is the home — is `assistant.on` of the app settings: what starts and stops the Assistant, and what a worfy
// from before the record reads after a roll back. Without a record there is only the second.
//
// Never two at work, whatever breaks off between two writes:
// - The home gives the Assistant away (handOver) by writing the record first. That write is the decision: a crash right
//   after it leaves `assistant.on` true, and the next start turns it off (settle) before anything of the Assistant runs.
//   The other Machine is told only once this one has stopped: tell() sends nothing while the two values disagree.
// - The new home writes the record last, after the Assistant's own data (takeSet) and `assistant.on`. A crash before that
//   leaves the old record, so the next start turns `assistant.on` off again, and the move is made anew when the two
//   Machines connect.
// - So on the home `assistant.on` differs from the record only when the person turned the switch: a new record is written.
//   On the other Machine it is turned back off.
//
// A write or a read the disk refuses, on Windows also a file that something else holds for a moment, is tried again by one
// timer (retry), as is a record that came meanwhile. Two can work only between a refused stop and that retry: the switch
// turned on where the Assistant does not work, or an old file put back. In a move the other Machine hears after the stop.
//
// The record goes in the service message `assistant-home`, only to a Machine whose `hello` names it (ADR-0079), whatever
// access the Machines give each other. A Machine without a pair sends null, which ends a pair the other still believes in.
import { z } from 'zod'
import { defineLinkMessage } from '../../link/messages'
import type { LinkService } from '../../link/service'
import type { Left } from './left'
import { answerTo, homeRecordSchema, isHomeHere, type HomeRecord, type NotMade } from './record'

/** The record of the sender's pair with the receiver, or null when it has none. */
export const assistantHomeMessage = defineLinkMessage('assistant-home', z.object({ record: homeRecordSchema.nullable() }))

export interface HomeAgreementDeps {
  /** The record of this Machine, assistant/home.json, or what stands in its place; both throw when the disk refuses. */
  store: { read(): HomeRecord | NotMade | null; write(record: HomeRecord | NotMade | null): void }
  /** `assistant.on` of the app settings; throws while they cannot be read: off by default is not the person's word then. */
  works(): boolean
  /** Sets it; the Assistant has started or stopped when this returns. Throws when it was not written. */
  setWorks(on: boolean): void
  /**
   * Brings what moves with the Assistant from the other Machine, before it starts here; rejects when it could not, or not
   * in time: no other record is dealt with meanwhile. It writes nothing here once `stands` is false: the pair ended, or is
   * another one with the same Machine.
   */
  takeSet?(record: HomeRecord, stands: () => boolean): Promise<void>
  /** Runs `run` once after `ms`; answers the function that cancels it. A timer that does not hold the process, unless given. */
  later?(run: () => void, ms: number): () => void
  log?(message: string): void
}

/** The link as the agreement uses it. */
export interface HomeLink {
  /** The id of this Machine. */
  self: string
  isLinked(machineId: string): boolean
  /** Whether the Machine is connected and takes the message. */
  accepts(machineId: string): boolean
  send(machineId: string, record: HomeRecord | null): void
  /** Whether the Machine has Full access here. */
  hasFullAccess(machineId: string): boolean
}

/**
 * How long after a step that failed it is tried again, in ms: twice as long after each retry that fails too, up to the
 * longest. That is more for a move here: nobody works until it is done, so nothing can go wrong by waiting, and what holds
 * it is often for the person to put right.
 */
export const FIRST_RETRY_MS = 3_000
export const LONGEST_RETRY_MS = 60_000
export const LONGEST_MOVE_RETRY_MS = 5 * 60_000

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function laterByTimeout(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

export class HomeAgreement {
  /** The record as the file holds it; undefined until it could be read. */
  private own: HomeRecord | null | undefined
  /** What offFor() answers; only without a record. */
  private off: string | null = null
  /** Another one after each beginning and each end of a pair: what waited for something of the one before finds it changed. */
  private pair = {}
  private link: HomeLink | null = null
  private readonly listeners = new Set<() => void>()
  /** By sender, the newest record that came and is not dealt with: another is being taken, or the disk refused. */
  private readonly waiting = new Map<string, HomeRecord | null>()
  private taking = false
  /** What coming() answers. */
  private onItsWay: { version: number; problem: unknown } | null = null
  /** The Machine this one asks for a pair right now (asks). */
  private asked: string | null = null
  /** `assistant.on` is being changed by the agreement itself, not by the person. */
  private turning = false
  private arrivingNow = false
  /** The record or `assistant.on` changed, and the listeners have not heard of it. */
  private unheard = false
  /** The newest record the other Machine of this pair said it holds, as this one keeps it: it sends each record it takes back. */
  private heard: HomeRecord | null = null
  /** The Machines that have yet to be told of this one's record. */
  private readonly untold = new Set<string>()
  /** Cancels the retry that is due; null while none is. */
  private cancelRetry: (() => void) | null = null
  /** The longest that one may have waited. */
  private retryLongest = LONGEST_RETRY_MS
  private retryMs = FIRST_RETRY_MS
  private started = false
  private stopped = false
  private readonly log: (message: string) => void

  constructor(private readonly deps: HomeAgreementDeps) {
    this.log = deps.log ?? ((message) => console.warn(`[assistant] ${message}`))
  }

  /** The record in force; null without a pair. */
  record(): HomeRecord | null {
    return this.own ?? null
  }

  /**
   * The Machine for which the Assistant of this one was turned off, though the pair was not made: this Machine agreed, and the
   * other one did not hear of it. Null: none, or the person has turned the Assistant on here since.
   */
  offFor(): string | null {
    return this.off
  }

  /** Whether the file of the record could not be read yet: record() then says nothing of a pair. False before start(). */
  unread(): boolean {
    return this.started && this.own === undefined
  }

  /** Whether the Assistant works on the other Machine, which has Full access here: what it needs of this one goes on. */
  servesPair(): boolean {
    const own = this.record()
    return own !== null && own.on && !isHomeHere(own) && (this.link?.hasFullAccess(own.partner) ?? false)
  }

  /**
   * Whether the other Machine said it holds the record in force here. What goes there under the version of the record
   * waits for this: a call sent before is refused, for listeners hear of a new record before the other Machine does.
   */
  agreed(): boolean {
    const [own, heard] = [this.record(), this.heard]
    return own !== null && heard !== null && heard.partner === own.partner && heard.version === own.version && heard.home === own.home && heard.on === own.on
  }

  /**
   * The Assistant is on its way here: the `version` of the other Machine's record that names this one as the home, from when
   * it came until it is in force here, and why the last try failed (`problem`, another one after each; null: none did yet).
   * Null: it is not. Not known after a restart until the two are connected.
   */
  coming(): Readonly<{ version: number; problem: unknown }> | null {
    return this.onItsWay
  }

  /**
   * This Machine asks Machine `machineId` for a pair (HomeMove); null: it has its answer, or gave up. That one writes its
   * record, and says so, first: without this the word of a pair that is none here is answered with null.
   */
  asks(machineId: string | null): void {
    this.asked = machineId
  }

  /** Whether `assistant.on` changes right now because of a record that came, not by the person. */
  arriving(): boolean {
    return this.arrivingNow
  }

  /** Calls `listener` after each change of the record, and of the access the other Machine has here, and when that one says it holds the record in force. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Reads the record and brings `assistant.on` in step with it, without the link: before anything of the Assistant starts. */
  start(): void {
    this.stopped = false
    this.started = true
    this.bringInStep()
  }

  /** worfy quits: nothing is tried again. */
  stop(): void {
    this.stopped = true
    this.dropRetry()
  }

  /** The app settings changed: a turn of the switch on the home is a new record, one on the other Machine is taken back. */
  settingsChanged(): void {
    if (!this.turning) this.bringInStep()
  }

  /** The link has started. A pair whose other Machine was removed meanwhile (by an older worfy, say) is over. */
  linked(link: HomeLink): void {
    this.link = link
    this.attempt('the pair of the Assistant was not checked against the Linked machines', () => this.checkLinked())
    this.changed()
  }

  /** The access of a Linked machine changed. The other Machine tries at once to bring here what it could not read here before. */
  accessChanged(): void {
    if (this.own?.moving === true) this.tell(this.own.partner)
    this.changed()
  }

  /** Tells Machine `machineId` the record it shares with this one, or that there is none. Nothing goes while this Machine is not in step with it. */
  tell(machineId: string): void {
    this.untold.add(machineId)
    this.attempt(`Machine ${machineId} was not told where the Assistant works`, () => this.settle())
  }

  /** Machine `machineId` is no longer linked. */
  unlinked(machineId: string): void {
    this.attempt('the pair of the Assistant did not end with the link', () => {
      if (this.known()?.partner === machineId) this.end()
    })
  }

  /** A record came from Machine `from`; resolves once it is dealt with, or kept for a retry. Never rejects. */
  async receive(from: string, came: HomeRecord | null): Promise<void> {
    if (this.link === null) return
    if (came === null) {
      // At once, also while a move here waits for its data: it then finds the record gone and stops.
      this.waiting.set(from, null)
      this.attempt('the pair of the Assistant did not end', () => this.takeNull(from))
      return
    }
    const before = this.waiting.get(from)
    // A lower version that comes after a higher one was only on its way for longer.
    if (before === undefined || before === null || came.version >= before.version) this.waiting.set(from, came)
    await this.takeWaiting()
  }

  /**
   * The home's step of a move (ticket 05 asks for it once the other Machine can take over): the record names the other
   * Machine, this one stops, and only then the other is told. Throws when this Machine is not the home, and when the disk
   * refused: once the record is written the move is decided, and what is left of the step is tried again.
   */
  handOver(): void {
    this.orRetry(() => this.settle())
    const own = this.known()
    if (own === null || !isHomeHere(own)) throw new Error('The Assistant does not work on this Machine')
    this.keep({ ...own, home: own.partner, version: own.version + 1, moving: true })
    this.orRetry(() => this.settle())
  }

  /**
   * A new pair (ticket 05): `record`, as this Machine keeps it, is what the other Machine asked for, or has just agreed to.
   * So no earlier word of that one counts any more. Whether it wrote the record too is not known where it asked
   * (`unconfirmed`): its answer may be lost, and then there is no pair, but the Assistant here is off: offFor() says so if it
   * was on, also when it was an earlier try that turned it off. Throws when the disk refused.
   */
  pairUp(record: HomeRecord): void {
    this.orRetry(() => {
      this.waiting.delete(record.partner)
      const wasOn = record.unconfirmed === true && (this.off !== null || this.own?.wasOn === true || this.deps.works())
      this.keep(wasOn ? { ...record, wasOn } : record)
      this.pair = {}
      this.heard = { ...record }
      this.settle()
    })
  }

  /** The pair ends by the person's click, on both Machines. The Assistant stays where it works. Throws when the disk refused. */
  separate(): void {
    this.orRetry(() => {
      if (this.known() !== null) this.end()
    })
  }

  /** Notes with the record what this Machine keeps of its own while the Assistant works on the other one. Throws when the disk refused. */
  leaves(left: Left): void {
    const own = this.known()
    if (own === null || isHomeHere(own)) return
    const record = { ...own, left }
    this.deps.store.write(record)
    this.own = record
  }

  private known(): HomeRecord | null {
    if (this.own === undefined) {
      const read = this.deps.store.read()
      const off = read !== null && 'offFor' in read ? read.offFor : null
      this.own = read === null || 'offFor' in read ? null : read
      this.off = off
      if (read !== null) this.unheard = true
    }
    return this.own
  }

  private answer(from: string, came: HomeRecord | null): ReturnType<typeof answerTo> {
    return this.link === null ? { do: 'nothing' } : answerTo(this.known(), came, { from, self: this.link.self })
  }

  private bringInStep(): void {
    this.attempt('the record of where the Assistant works and its switch were not brought in step', () => this.settle())
  }

  private checkLinked(): void {
    const own = this.known()
    if (this.link === null || own === null) return
    if (!this.link.isLinked(own.partner) || (own.home !== own.partner && own.home !== this.link.self)) this.end()
  }

  /**
   * `assistant.on` and the record say the same after this, or it throws. What follows them here hears of the change first,
   * then the Machines not told yet: the Assistant has stopped here before the other one may start it.
   */
  private settle(): void {
    if (this.known() !== null) {
      const works = this.deps.works()
      // Read after the switch: reading that can announce the settings, and so settle on its own.
      const own = this.known()
      if (own !== null && !isHomeHere(own)) {
        if (works) this.stopHere(own.partner)
      } else if (own !== null && works !== own.on) {
        this.keep({ ...own, on: works, version: own.version + 1 })
      }
    } else if (this.off !== null && this.deps.works()) {
      this.keep(null)
    }
    if (this.unheard) {
      this.unheard = false
      this.changed()
    }
    for (const machineId of [...this.untold]) {
      // One that is not connected is told when it is.
      if (this.link?.accepts(machineId) === true) this.link.send(machineId, this.own?.partner === machineId ? this.own : null)
      this.untold.delete(machineId)
    }
  }

  private stopHere(partner: string): void {
    // Before the write: one that throws may have come through, with only some of those who follow the settings told.
    this.unheard = true
    this.untold.add(partner)
    this.turn(false)
  }

  private turn(on: boolean): void {
    this.turning = true
    try {
      this.deps.setWorks(on)
    } finally {
      this.turning = false
    }
  }

  private takeNull(from: string): void {
    if (this.answer(from, null).do === 'end') this.end()
    if (this.heard?.partner === from) this.heard = null
    this.waiting.delete(from)
  }

  /** Deals with the records that wait, one at a time; one the disk refused goes on waiting, unless a newer one came. */
  private async takeWaiting(): Promise<void> {
    if (this.taking) return
    this.taking = true
    try {
      for (const [from, came] of this.waiting) {
        this.waiting.delete(from)
        const { pair } = this
        try {
          if (came === null) this.takeNull(from)
          else await this.deal(from, came)
        } catch (error) {
          this.log(`the record of Machine ${from} was not taken: ${messageOf(error)}`)
          // The pair ended meanwhile, and the same two may have begun another: the record must not wait for the next one.
          if (this.own === null || this.pair !== pair) continue
          const moves = this.onItsWay !== null && came?.version === this.onItsWay.version
          if (moves) {
            this.onItsWay = { version: came.version, problem: error }
            this.changed()
          }
          this.retryLater(moves ? LONGEST_MOVE_RETRY_MS : LONGEST_RETRY_MS)
          const newer = this.waiting.get(from)
          if (newer === null || (newer !== undefined && came !== null && newer.version >= came.version)) continue
          this.waiting.set(from, came)
          return
        }
      }
    } finally {
      this.taking = false
    }
  }

  private async deal(from: string, came: HomeRecord): Promise<void> {
    // A turn of the switch that is not in the record yet counts before what came.
    this.settle()
    // Only the other Machine of the pair is heard, on this pair. Without one the last word counts: the other Machine may
    // write the record of a new pair, and say so, before this one does. The same said twice is no news.
    const [own, agreed] = [this.known(), this.agreed()]
    const counts = own === null || (own.partner === from && (this.heard === null || came.version >= this.heard.version))
    if (counts && came.partner === this.link?.self) this.heard = { ...came, partner: from }
    if (!agreed && this.agreed()) this.changed()
    const answer = this.answer(from, came)
    if (own?.partner === from) this.expect(answer.do === 'take' && isHomeHere(answer.record) && !isHomeHere(own) ? answer.record.version : null)
    // It keeps a record of a pair this Machine has none of: it hears so, unless it is just being asked for one.
    if (answer.do === 'reply' && own === null && this.asked === from) return
    if (answer.do === 'reply') this.untold.add(from)
    else if (answer.do === 'take') await this.take(answer.record)
    else if (answer.do === 'settled') this.settled()
    this.settle()
  }

  /** By the last word of the other Machine the Assistant comes here with the record of `version`; null: it does not. */
  private expect(version: number | null): void {
    if (version === (this.onItsWay?.version ?? null)) return
    this.onItsWay = version === null ? null : { version, problem: null }
    this.changed()
  }

  /** The other Machine has the record this one waited to hear of (`moving`, `unconfirmed`): nothing new to tell it. */
  private settled(): void {
    if (this.own == null) return
    const { partner, home, on, version, left } = this.own
    const record: HomeRecord = { partner, home, on, version, ...(left === undefined ? {} : { left }) }
    this.deps.store.write(record)
    this.own = record
    this.unheard = true
  }

  private async take(record: HomeRecord): Promise<void> {
    if (!isHomeHere(record)) return this.keep(record)
    const before = this.known()
    if (before !== null && !isHomeHere(before)) {
      const stands = (): boolean => this.own === before
      await this.deps.takeSet?.(record, stands)
      // Turned on meanwhile and not back off yet: it must not go on as it is, without what moved.
      this.settle()
      // The pair ended meanwhile.
      if (!stands()) return
    }
    this.arrive(record)
  }

  /** The record that names this Machine: `assistant.on` first, the record last; both or neither. */
  private arrive(record: HomeRecord): void {
    const before = this.deps.works()
    this.arrivingNow = true
    try {
      this.turn(record.on)
      this.keep(record)
    } catch (error) {
      this.turn(before)
      throw error
    } finally {
      this.arrivingNow = false
    }
  }

  private end(): void {
    this.keep(null, this.own?.wasOn === true ? this.own.partner : null)
    this.waiting.clear()
    this.dropRetry()
    this.settle()
  }

  /** The disk first: a record it refused is not in force. `off`: what offFor() answers without one. */
  private keep(next: HomeRecord | null, off: string | null = null): void {
    // What this Machine left behind stays noted until the Assistant is back.
    const left = next?.partner === this.own?.partner && next !== null && !isHomeHere(next) ? this.own?.left : undefined
    const record = next === null || next.left !== undefined || left === undefined ? next : { ...next, left }
    const partner = (record ?? this.own)?.partner
    this.deps.store.write(record ?? (off === null ? null : { offFor: off }))
    this.off = off
    if (record?.partner !== this.own?.partner) {
      this.pair = {}
      // The versions of a pair start anew, so what was heard before says nothing of it, unless it is its record.
      if (this.heard?.partner !== record?.partner || this.heard?.version !== record?.version) this.heard = null
    }
    this.own = record
    // What was on its way here has come, or the pair is another one.
    this.onItsWay = null
    this.unheard = true
    if (partner !== undefined) this.untold.add(partner)
  }

  private changed(): void {
    for (const listener of [...this.listeners]) this.tried('a listener of where the Assistant works failed', listener)
  }

  /** One retry at a time; one that may wait longer than `longest` gives way. */
  private retryLater(longest = LONGEST_RETRY_MS): void {
    if (this.stopped) return
    if (this.cancelRetry !== null) {
      if (this.retryLongest <= longest) return
      this.cancelRetry()
    }
    this.retryLongest = longest
    this.cancelRetry = (this.deps.later ?? laterByTimeout)(() => void this.retry(), Math.min(this.retryMs, longest))
    this.retryMs *= 2
  }

  private dropRetry(): void {
    this.cancelRetry?.()
    this.cancelRetry = null
    this.retryMs = FIRST_RETRY_MS
  }

  private async retry(): Promise<void> {
    this.cancelRetry = null
    this.attempt('the pair of the Assistant is not in step yet', () => {
      this.checkLinked()
      this.settle()
    })
    // A move here needs the other Machine, which sends its record anew when the two connect.
    for (const [from, came] of this.waiting) if (came !== null && came.home !== from && this.link?.accepts(from) !== true) this.waiting.delete(from)
    await this.takeWaiting()
    if (this.cancelRetry === null) this.retryMs = FIRST_RETRY_MS
  }

  /** Does `work`; when it throws, the pair is brought in step again later. */
  private orRetry(work: () => void): void {
    try {
      work()
    } catch (error) {
      this.retryLater()
      throw error
    }
  }

  private attempt(what: string, work: () => void): void {
    this.tried(what, () => this.orRetry(work))
  }

  private tried(what: string, work: () => void): void {
    try {
      work()
    } catch (error) {
      this.log(`${what}: ${messageOf(error)}`)
    }
  }
}

type Followed = Pick<LinkService, 'machine' | 'settings' | 'linkedMachines' | 'isLinked' | 'accepts' | 'registerMessage' | 'sendMessage' | 'on' | 'off'>

/** Keeps `agreement` over the link of `service`: once per service, for its message is registered on it. Answers the function that stops following. */
export function followHomeLink(agreement: HomeAgreement, service: Followed): () => void {
  service.registerMessage(assistantHomeMessage, ({ record }, { machineId }) => agreement.receive(machineId, record))
  agreement.linked({
    self: service.machine.id,
    isLinked: (id) => service.isLinked(id),
    accepts: (id) => service.accepts(id, assistantHomeMessage),
    // Through the schema of the message: what a Machine keeps for itself alone stays.
    send: (id, record) => service.sendMessage(id, assistantHomeMessage, assistantHomeMessage.schema.parse({ record })),
    hasFullAccess: (id) => service.settings.levelOf(id) === 'all',
  })
  // `hello`, not `connected`: only it says what the other Machine takes.
  const hello = ({ id }: { id: string }): void => agreement.tell(id)
  const unlinked = ({ id }: { id: string }): void => agreement.unlinked(id)
  const settings = (): void => agreement.accessChanged()
  service.on('hello', hello)
  service.on('unlinked', unlinked)
  service.on('settings', settings)
  // Those whose `hello` came before this.
  for (const { id } of service.linkedMachines()) agreement.tell(id)
  return () => {
    service.off('hello', hello)
    service.off('unlinked', unlinked)
    service.off('settings', settings)
  }
}
