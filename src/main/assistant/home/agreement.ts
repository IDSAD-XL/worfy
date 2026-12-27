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
// The record goes in the service message `assistant-home`, only to a Machine whose `hello` names it (ADR-0079), whatever
// access the Machines give each other. A Machine without a pair sends null, which ends a pair the other still believes in.
import { z } from 'zod'
import { defineLinkMessage } from '../../link/messages'
import type { LinkService } from '../../link/service'
import { answerTo, homeRecordSchema, isHomeHere, type HomeRecord } from './record'

/** The record of the sender's pair with the receiver, or null when it has none. */
export const assistantHomeMessage = defineLinkMessage('assistant-home', z.object({ record: homeRecordSchema.nullable() }))

export interface HomeAgreementDeps {
  /** The record of this Machine, assistant/home.json; both throw when the disk refuses. */
  store: { read(): HomeRecord | null; write(record: HomeRecord | null): void }
  /** `assistant.on` of the app settings; throws while they cannot be read: off by default is not the person's word then. */
  works(): boolean
  /** Sets it; the Assistant has started or stopped when this returns. Throws when it was not written. */
  setWorks(on: boolean): void
  /** Brings what moves with the Assistant from the other Machine, before it starts here; rejects when it could not. */
  takeSet?(record: HomeRecord): Promise<void>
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

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export class HomeAgreement {
  /** The record as the file holds it; undefined until it could be read. */
  private own: HomeRecord | null | undefined
  private link: HomeLink | null = null
  private readonly listeners = new Set<() => void>()
  /** A record that came while another was being taken: the newest. */
  private waiting: { from: string; came: HomeRecord } | null = null
  private taking = false
  private arrivingNow = false
  private readonly log: (message: string) => void

  constructor(private readonly deps: HomeAgreementDeps) {
    this.log = deps.log ?? ((message) => console.warn(`[assistant] ${message}`))
  }

  /** The record in force; null without a pair. */
  record(): HomeRecord | null {
    return this.own ?? null
  }

  /** Whether the Assistant works on the other Machine, which has Full access here: what it needs of this one goes on. */
  servesPair(): boolean {
    const own = this.record()
    return own !== null && own.on && !isHomeHere(own) && (this.link?.hasFullAccess(own.partner) ?? false)
  }

  /** Whether `assistant.on` changes right now because of a record that came, not by the person. */
  arriving(): boolean {
    return this.arrivingNow
  }

  /** Calls `listener` after each change of the record, and of the access the other Machine has here. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Reads the record and brings `assistant.on` in step with it, without the link: before anything of the Assistant starts. */
  start(): void {
    this.tried('the record of where the Assistant works and its switch were not brought in step', () => this.settle())
  }

  /** The app settings changed: a turn of the switch on the home is a new record, one on the other Machine is taken back. */
  settingsChanged(): void {
    if (!this.arrivingNow) this.start()
  }

  /** The link has started. A pair whose other Machine was removed meanwhile (by an older worfy, say) is over. */
  linked(link: HomeLink): void {
    this.link = link
    this.tried('the pair of the Assistant was not checked against the Linked machines', () => {
      const own = this.known()
      if (own !== null && (!link.isLinked(own.partner) || (own.home !== own.partner && own.home !== link.self))) this.end()
    })
    this.changed()
  }

  /** The access of a Linked machine changed. */
  accessChanged(): void {
    this.changed()
  }

  /** Tells Machine `machineId` the record it shares with this one, or that there is none. Nothing goes while this Machine is not in step with it. */
  tell(machineId: string): void {
    if (this.link?.accepts(machineId) !== true) return
    this.tried(`Machine ${machineId} was not told where the Assistant works`, () => {
      this.settle()
      const own = this.known()
      this.link?.send(machineId, own?.partner === machineId ? own : null)
    })
  }

  /** Machine `machineId` is no longer linked. */
  unlinked(machineId: string): void {
    this.tried('the pair of the Assistant did not end with the link', () => {
      if (this.known()?.partner === machineId) this.end()
    })
  }

  /** A record came from Machine `from`; resolves once it is dealt with. Never rejects. */
  async receive(from: string, came: HomeRecord | null): Promise<void> {
    const answer = this.tried('a record of where the Assistant works was not read', () => this.answer(from, came))
    if (answer === undefined || answer.do === 'nothing') return
    // At once, also while a move here waits for its data: it then finds the record gone and stops.
    if (answer.do === 'end') return this.tried('the pair of the Assistant did not end', () => this.end())
    if (came === null) return
    if (this.waiting === null || came.version >= this.waiting.came.version) this.waiting = { from, came }
    if (this.taking) return
    this.taking = true
    try {
      while (this.waiting !== null) {
        const next: { from: string; came: HomeRecord } = this.waiting
        this.waiting = null
        try {
          const now = this.answer(next.from, next.came)
          if (now.do === 'take') await this.take(now.record)
          else if (now.do === 'reply') this.tell(next.from)
        } catch (error) {
          this.log(`the record of Machine ${next.from} was not taken, it is tried again when the two connect: ${messageOf(error)}`)
        }
      }
    } finally {
      this.taking = false
    }
  }

  /**
   * The home's step of a move (ticket 05 asks for it once the other Machine can take over): the record names the other
   * Machine, this one stops, and only then the other is told. Throws when this Machine is not the home.
   */
  handOver(): void {
    this.settle()
    const own = this.known()
    if (own === null || !isHomeHere(own)) throw new Error('The Assistant does not work on this Machine')
    this.keep({ ...own, home: own.partner, version: own.version + 1 })
    this.deps.setWorks(false)
    this.announce(own.partner)
  }

  private known(): HomeRecord | null {
    if (this.own === undefined) this.own = this.deps.store.read()
    return this.own
  }

  private answer(from: string, came: HomeRecord | null): ReturnType<typeof answerTo> {
    return this.link === null ? { do: 'nothing' } : answerTo(this.known(), came, { from, self: this.link.self })
  }

  /** `assistant.on` and the record say the same after this, or it throws. */
  private settle(): void {
    const own = this.known()
    if (own === null) return
    const works = this.deps.works()
    if (!isHomeHere(own)) {
      if (works) this.deps.setWorks(false)
    } else if (works !== own.on) {
      this.keep({ ...own, on: works, version: own.version + 1 })
      this.announce(own.partner)
    }
  }

  private async take(record: HomeRecord): Promise<void> {
    const before = this.known()
    if (!isHomeHere(record)) {
      this.keep(record)
      this.deps.setWorks(false)
    } else {
      if (before !== null && !isHomeHere(before)) {
        await this.deps.takeSet?.(record)
        // The pair ended meanwhile.
        if (this.own !== before) return
      }
      this.arrive(record)
    }
    this.announce(record.partner)
  }

  /** The record that names this Machine: `assistant.on` first, the record last; both or neither. */
  private arrive(record: HomeRecord): void {
    const before = this.deps.works()
    this.arrivingNow = true
    try {
      this.deps.setWorks(record.on)
      try {
        this.keep(record)
      } catch (error) {
        this.deps.setWorks(before)
        throw error
      }
    } finally {
      this.arrivingNow = false
    }
  }

  private end(): void {
    const partner = this.known()?.partner
    this.keep(null)
    if (partner !== undefined) this.announce(partner)
  }

  private keep(record: HomeRecord | null): void {
    this.deps.store.write(record)
    this.own = record
  }

  /** The record changed: what follows it here hears first, then the other Machine. */
  private announce(partner: string): void {
    this.changed()
    this.tell(partner)
  }

  private changed(): void {
    for (const listener of [...this.listeners]) this.tried('a listener of where the Assistant works failed', listener)
  }

  private tried<T>(what: string, work: () => T): T | undefined {
    try {
      return work()
    } catch (error) {
      this.log(`${what}: ${messageOf(error)}`)
      return undefined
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
    send: (id, record) => service.sendMessage(id, assistantHomeMessage, { record }),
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
