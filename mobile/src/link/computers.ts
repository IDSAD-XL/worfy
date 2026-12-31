// The computers this phone is linked with: finds each at home and away, keeps the connection to it, and says how it is. No React
// here: use-computers.ts draws it. Decisions: ADR-0135, Amendment on the link of the phone.
//
// Finding. Every address the computer has named and all Bonjour sees under its id are dialled at once, and the first that opens with
// the certificate kept at linking is the one: anybody in the network may announce any id. Swift checks the certificate before it writes a byte, so nobody else gets the token.
//
// A short drop. The computer numbers its events and keeps the last ones. Within `short` of a loss the next connection asks to go
// on after the last event that came (src/main/link/event-stream.ts of worfy): what was subscribed stays, and no event is lost or
// comes twice. Otherwise `epoch` grows, and a screen reads and subscribes again.
import { z } from 'zod'
import { homeWatch } from '../../../src/shared/ipc/home'
import { accessLevelSchema, type AccessLevel, parseLinkAddress } from '../../../src/shared/ipc/link'
import { createSeen, type Forgotten, type Seen } from '../data/seen'
import { Connection, type Result, type Told, Unanswered, type Waits, WAITS } from './connection'
import { type Hello, helloOf, helloSchema, jsonOf, NO_NETWORK, pair, refusalOf } from './pairing'
import { alarm, CONNECT_PATH, createDial, type Socket, wordsOf } from './sockets'
import type { Nearby, Opened, Phone, Wire } from './wire'
import { strangerAt } from './words'

/** What the Keychain keeps of a computer beside its secrets: a phone with a new app says by it whom it was linked with. */
const aboutSchema = z.object({
  name: z.string(),
  build: z.string(),
  /** The one that worked last is the first. */
  addresses: z.array(z.string()),
  /** The SHA-256 of its certificate: no secret, every connection shows it. */
  fingerprint: z.string(),
})
type About = z.output<typeof aboutSchema>

export interface ComputerView {
  id: string
  name: string
  /** `connecting`: also for a short while after a connection was lost. `away`: it did not answer; the phone goes on trying. */
  state: 'connecting' | 'on' | 'away'
  /** It has been connecting for more than a moment, or the person has waited already: they are told so. */
  slow: boolean
  /** Of `connecting`: it was `on` just before, and nothing changes for the person yet (words.ts, `seemsOn`). */
  justLost: boolean
  /** Of `away`, in words. */
  why: string
  /** What the phone may do there; null until the computer has said it. */
  access: AccessLevel | null
  /** It said that it goes to sleep, and nothing has answered at its addresses since. */
  sleeping: boolean
  /** When it was last there, in ms by the clock of the phone; null: never. */
  lastSeen: number | null
  /** The address of the connection, or the last one that worked. */
  address: string
  build: string
  /** Bonjour sees it in this network. */
  nearby: boolean
  /** Grows when the subscriptions at the computer are gone: read and subscribe again. */
  epoch: number
}

export interface Links {
  /** False until the Keychain has been read: a moment, in which nothing is shown. */
  loaded: boolean
  /** Why the links could not be read; empty when they were. */
  error: string
  /** In the order of their names. */
  computers: ComputerView[]
  /** The app was deleted and is back, and iOS kept its links: nothing connects until the person says goOn() or startOver(). */
  found: boolean
  /** Computers that removed this phone, until acknowledge(). */
  removed: { id: string; name: string }[]
  /** Computers the person forgot, where something is left, until acknowledge(). */
  forgotten: Forgotten[]
  /** Computers in this network this phone is not linked with. */
  nearby: Nearby[]
}

/** The phone has no connection to the computer, and the call was not sent. */
export class NotConnected extends Error {
  override readonly name = 'NotConnected'
}

/** So many addresses that the computer named are dialled at once, and as many that Bonjour sees. */
const MOST = 16
/** So often a call that only reads is asked: the answer itself may be what ends each connection. */
const ASKED_MOST = 10
/** After this a person is told that the phone is still connecting. */
const SLOW_MS = 2_000
/** CLOSE_REVOKED and CLOSE_UNLINKED of worfy. */
const REVOKED = 4003
const UNLINKED = 4004
/** The service messages the phone hears; a computer sends a newer one only to who names it. */
const ACCEPTS = ['hello', 'revoked', 'projects-access', 'sleeping', 'awake']
/** The subscriptions whose changes the phone joins to what it has (data/home.ts): of any other it is sent the whole answer each time. */
const PATCHES = [homeWatch.name]

const unique = (addresses: (string | undefined)[]): string[] => [...new Set(addresses.filter((address) => address !== undefined && address !== ''))] as string[]

/** Tells a screen. One that fails takes nothing from the others; the log names no computer and no word of what came. */
function tell(what: string, act: () => void): void {
  try {
    act()
  } catch (error) {
    console.warn(`A screen failed on ${what}: ${error instanceof Error ? error.name : typeof error}`)
  }
}

/** One look at all addresses at once: it ends with the first that opens, or when none has. */
interface Round {
  /** The addresses that have not answered yet. */
  asking: Set<string>
  /** How often an address was dialled, one that was dialled again included. */
  dialled: number
  sockets: Set<Socket>
  failed: Opened[]
}

export function createComputers(wire: Wire, { build, waits = WAITS }: { build: string; waits?: Waits }) {
  const dial = createDial(wire)
  const seen = createSeen(wire)
  const listeners = new Set<() => void>()
  const all = new Map<string, Desk>()
  let phone: Phone | null = null
  let front = false
  /** So many pages look for a computer to link. */
  let wanted = 0
  let browsing = false
  let visible: Nearby[] = []
  let links: Links = { loaded: false, error: '', computers: [], found: false, removed: [], forgotten: [], nearby: [] }

  /** Not while the links could not be read: the file alone says that the app was not deleted, and nobody has been asked yet. */
  const remember = (next: Partial<Seen>): void => {
    if (links.error === '') void seen.change(next)
  }

  const change = (next: Partial<Links> = {}): void => {
    const computers = [...all.values()].map((desk) => desk.view).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    const { removed, forgotten } = seen.get()
    links = { ...links, ...next, computers, removed, forgotten, nearby: visible.filter(({ id }) => !all.has(id)) }
    // Bonjour is asked while it can help: a person links a computer, or one of the linked is not there.
    const browse = front && (wanted > 0 || (!links.found && computers.some(({ state }) => state !== 'on')))
    if (browse !== browsing) {
      browsing = browse
      wire.browse(browse)
    }
    for (const listener of listeners) tell('the links', listener)
  }

  const seenBut = (id: string): Record<string, number> => Object.fromEntries(Object.entries(seen.get().lastSeen).filter(([other]) => other !== id))
  /** What the person has still to read, without what is about computer `id`. */
  const unread = (id: string): Pick<Seen, 'removed' | 'forgotten'> => ({ removed: seen.get().removed.filter((one) => one.id !== id), forgotten: seen.get().forgotten.filter((one) => one.id !== id) })

  /** One linked computer. */
  class Desk {
    view: ComputerView
    /** The open connection, whether or not it is ready for calls. */
    link: Connection | null = null
    /** The look that goes on. */
    private round: Round | null = null
    private tries = 0
    private stopRetry = (): void => undefined
    private stopSlow = (): void => undefined
    /** For a short while after a loss it is `connecting`, not `away`. */
    private patient = false
    /** Why the last look found nothing, kept until that while is over. */
    private missedWhy: string | null = null
    private stopPatience = (): void => undefined
    /** What the computer last said of itself over the open connection. */
    private hello: Hello | null = null
    /** The events of the computer that go to the screens, and the last one that came. */
    private stream: string | undefined
    private received = 0
    /** What a next connection may go on with. */
    private lost: { stream: string; received: number; at: number } | null = null
    /** Events that came before the computer said whether it goes on. */
    private held: Told[] | null = []
    private onAt = 0
    /** Calls that wait for the connection. */
    private readonly waiting = new Set<(ready: Error | null) => void>()
    readonly hears = new Map<string, Set<(payload: unknown) => void>>()
    gone = false
    /** The code the connection closed with, for a phone that says goodbye. */
    farewell: ((code: number | null) => void) | null = null

    constructor(
      readonly id: string,
      public about: About,
    ) {
      const { name, build, addresses } = about
      this.view = { id, name, build, address: addresses[0] ?? '', state: 'connecting', slow: false, justLost: false, why: '', access: null, sleeping: false, lastSeen: seen.get().lastSeen[id] ?? null, nearby: this.sightings().length > 0, epoch: 0 }
    }

    /** Where Bonjour sees it. */
    sightings(): string[] {
      return visible.filter(({ id }) => id === this.id).map(({ address }) => address)
    }

    set(next: Partial<ComputerView>): void {
      const before = this.view.state
      this.view = { ...this.view, ...next }
      if (this.view.state !== before) {
        this.stopSlow()
        if (this.view.state !== 'connecting') {
          this.stopPatience()
          this.view = { ...this.view, slow: false, justLost: false }
        } else if (!this.view.slow) this.watchSlow()
      }
      if (all.get(this.id) === this) change()
    }

    private watchSlow(): void {
      this.stopSlow = alarm(SLOW_MS, () => this.set({ slow: true }))
    }

    /** Looks for the computer now, everywhere at once. `shown`: the person waits for it. */
    look(shown: boolean): void {
      if (this.gone || this.link !== null || !front) return
      if (shown) {
        this.tries = 0
        // What an earlier look found is old news.
        this.missedWhy = null
        if (this.view.state === 'away') this.set({ state: 'connecting', why: '' })
        else if (!this.view.slow) {
          this.stopSlow()
          this.watchSlow()
        }
      }
      this.stopRetry()
      this.stopRound()
      const round: Round = { asking: new Set(), dialled: 0, sockets: new Set(), failed: [] }
      this.round = round
      const { addresses } = this.about
      this.ask(round, [addresses[0], ...this.sightings().slice(0, MOST), ...addresses.slice(0, MOST)])
      if (round.sockets.size === 0) this.missed(round)
    }

    /** Bonjour sees it at new addresses: worfy was started again and has another port, or the phone came home. */
    sighted(fresh: string[]): void {
      // A look that goes on is not begun anew: whoever changes what they announce again and again would keep it from its end.
      if (this.round === null) this.look(false)
      else this.ask(this.round, fresh)
    }

    /**
     * Dials beside what is dialled already. An address that failed in this look is dialled again: worfy may be back there while
     * another address keeps the look going. All in all no more than 2 * MOST times, whatever is announced.
     */
    private ask(round: Round, addresses: (string | undefined)[]): void {
      for (const address of unique(addresses)) {
        if (round.asking.has(address) || round.dialled >= 2 * MOST) continue
        round.asking.add(address)
        round.dialled++
        const socket = dial({ address, path: CONNECT_PATH, within: waits.open, computer: this.id })
        round.sockets.add(socket)
        void socket.opened.then((opened) => this.answered(round, socket, address, opened))
      }
    }

    private answered(round: Round, socket: Socket, address: string, opened: Opened): void {
      round.sockets.delete(socket)
      round.asking.delete(address)
      if (opened.how === 'open') {
        if (round !== this.round) return socket.close()
        // The first one that opens is the one; the others are let go.
        this.stopRound()
        return this.meet(socket, address)
      }
      round.failed.push(opened)
      if (round === this.round && round.sockets.size === 0) this.missed(round)
    }

    private stopRound(): void {
      const { round } = this
      this.round = null
      for (const socket of round?.sockets ?? []) socket.close()
    }

    /** No address of the round opened. */
    private missed({ failed }: Round): void {
      this.round = null
      const refusals = failed.filter((opened) => opened.how === 'refused')
      // The certificate was right, so it is the computer itself that no longer knows this phone.
      if (refusals.some(({ status }) => status === 401)) return void this.removed()
      const refused = refusals.find(({ status }) => status === 400) ?? refusals[0]
      const { name } = this.view
      const stranger = failed.some(({ how }) => how === 'stranger')
      // Nobody answers for a computer that sleeps.
      if (this.view.sleeping && (refused !== undefined || stranger)) this.set({ sleeping: false })
      const why =
        refused !== undefined
          ? refusalOf(refused.status, refused.body, name)
          : stranger
            ? strangerAt(name)
            : failed.some((opened) => opened.how === 'unreachable' && opened.denied === true)
              ? NO_NETWORK
              : ''
      if (refused === undefined) this.giveUp(why)
      else this.away(why)
      const pause = Math.min(waits.retry * 2 ** this.tries++, waits.longest)
      this.stopRetry = alarm(pause, () => this.look(false))
    }

    /** A connection was lost. A plain timer: whatever happens to the clock of the phone, the while is no longer than `short`. */
    private waitABit(): void {
      this.patient = true
      this.missedWhy = null
      const timer = setTimeout(() => {
        this.patient = false
        if (this.missedWhy !== null && this.link === null) this.away(this.missedWhy)
      }, waits.short)
      this.stopPatience = () => {
        clearTimeout(timer)
        this.patient = false
      }
    }

    /** It is away now, or once the short while after a loss is over. */
    private giveUp(why: string): void {
      if (this.patient) this.missedWhy = why
      else this.away(why)
    }

    private away(why: string): void {
      if (this.view.state === 'on') return
      this.set({ state: 'away', why })
      this.release(new NotConnected(`${this.view.name} is not reachable`))
    }

    private release(error: Error | null): void {
      for (const wake of [...this.waiting]) wake(error)
    }

    /** A socket to the computer is open: both say who they are. */
    private meet(socket: Socket, address: string): void {
      this.stopRetry()
      this.held = []
      this.hello = null
      // It has the right certificate, so it is awake.
      if (this.view.sleeping) this.set({ sleeping: false })
      const link: Connection = new Connection(socket, waits, {
        message: (name, payload) => {
          if (link !== this.link) return
          if (name !== 'hello') return this.message(name, payload)
          const hello = helloSchema.safeParse(payload)
          if (!hello.success) return
          const first = this.hello === null
          this.hello = hello.data
          if (!first) return this.heardAgain(hello.data)
          stop()
          void this.settle(link, hello.data, address)
        },
        event: (event) => {
          if (link === this.link) this.event(event)
        },
        ended: (code, _why, silent) => {
          stop()
          if (link === this.link) this.ended(link, code, silent)
        },
      })
      const stop = alarm(waits.open, () => link.end(1002, 'The computer did not say who it is'))
      this.link = link
      // `stream`: the computer keeps the side of a phone that names one, for a short drop.
      link.say('hello', { ...helloOf(phone as Phone, build), stream: wire.random(9), accepts: ACCEPTS, patches: PATCHES })
      link.listen()
    }

    /** The computer said who it is: asks it to go on after a short drop, and lets the calls go. */
    private async settle(link: Connection, first: Hello, address: string): Promise<void> {
      const { lost } = this
      let goes = false
      if (lost !== null && first.stream !== undefined && Date.now() - lost.at < waits.short) {
        try {
          const answer = await link.call('link.continue', { stream: lost.stream, received: lost.received }, waits.short)
          goes = answer.ok && answer.value === true
        } catch (error) {
          // Without an answer nobody knows which stream the computer goes on with: the next connection starts afresh.
          if (!(error instanceof Unanswered && error.ended)) this.lost = null
          link.end(1001, 'The computer does not answer any more')
        }
      }
      if (link !== this.link) return
      // It may have said hello again meanwhile: a change of the access ends both streams, and the events come over a third.
      const hello = this.hello ?? first
      goes &&= hello.stream === first.stream || hello.stream === lost?.stream
      this.lost = null
      this.stream = goes ? lost?.stream : hello.stream
      this.received = goes ? (lost?.received ?? 0) : 0
      this.onAt = Date.now()
      this.learn(hello, address)
      this.set({ state: 'on', why: '', address, sleeping: false, lastSeen: this.onAt, epoch: this.view.epoch + (goes ? 0 : 1) })
      remember({ lastSeen: { ...seen.get().lastSeen, [this.id]: this.onAt } })
      const held = this.held ?? []
      this.held = null
      for (const event of held) this.event(event)
      this.release(null)
    }

    /** `hello` comes again when the computer has a new address, or began a new stream because it changed the access. */
    private heardAgain(hello: Hello): void {
      // Until it is on, settle() takes the last one.
      if (this.view.state !== 'on') return
      this.learn(hello, this.view.address)
      if (hello.stream === undefined || hello.stream === this.stream) return
      this.stream = hello.stream
      this.received = 0
      this.set({ epoch: this.view.epoch + 1 })
    }

    private learn(hello: Hello, address: string): void {
      const about = { ...this.about, name: hello.name, build: hello.build, addresses: unique([address, ...(hello.addresses ?? this.about.addresses)]) }
      if (JSON.stringify(about) === JSON.stringify(this.about)) return
      this.about = about
      this.set({ name: about.name, build: about.build })
      // Without it the phone looks where the computer was before.
      wire.keep(this.id, JSON.stringify(about), null).catch(() => undefined)
    }

    private message(name: string, payload: unknown): void {
      if (name === 'revoked') return void this.removed()
      if (name === 'sleeping' || name === 'awake') return this.set({ sleeping: name === 'sleeping' })
      if (name !== 'projects-access') return
      // A level of a later worfy: nothing here says that the phone may write.
      const said = z.object({ on: z.boolean(), level: accessLevelSchema.optional().catch('read') }).safeParse(payload)
      if (!said.success) return
      const access = said.data.on ? (said.data.level ?? 'all') : 'off'
      // From Off there was no stream to begin anew, and what the screens asked for was refused.
      this.set({ access, epoch: this.view.epoch + (this.view.access === 'off' && access !== 'off' ? 1 : 0) })
    }

    private event(event: Told): void {
      if (this.held !== null) return void this.held.push(event)
      // After a short drop the computer sends the old stream on, and may have begun another before it was asked.
      if (this.stream !== undefined && event.s !== undefined) {
        if (event.s !== this.stream || (event.n ?? 0) <= this.received) return
        this.received = event.n ?? this.received
      }
      for (const heard of this.hears.get(event.channel) ?? []) tell(event.channel, () => heard(event.payload))
    }

    private ended(link: Connection, code: number | null, silent: boolean): void {
      this.link = null
      this.farewell?.(code)
      if (this.gone) return
      if (code === REVOKED) return void this.removed()
      const wasOn = this.view.state === 'on'
      if (wasOn) {
        if (this.stream !== undefined) this.lost = { stream: this.stream, received: this.received, at: Date.now() }
        remember({ lastSeen: { ...seen.get().lastSeen, [this.id]: link.heardAt } })
        // After a silence the person has waited already.
        this.set({ state: 'connecting', justLost: !silent, slow: silent, lastSeen: link.heardAt })
        this.waitABit()
      } else this.giveUp('')
      // At once after a connection that held; one that opens and ends again and again is not asked without a pause.
      if (wasOn && Date.now() - this.onAt > waits.retry) this.tries = 0
      const pause = this.tries === 0 && wasOn ? 0 : Math.min(waits.retry * 2 ** this.tries, waits.longest)
      this.tries++
      this.stopRetry = alarm(pause, () => this.look(false))
    }

    /** The person at the computer removed this phone. What the phone had of it goes. */
    async removed(): Promise<void> {
      if (this.gone) return
      const { id, view } = this
      this.leave()
      // This is the last word on the link: a Forget that left the key here is not said beside it.
      const { removed, forgotten } = unread(id)
      remember({ lastSeen: seenBut(id), removed: [...removed, { id, name: view.name }], forgotten })
      change()
      await wire.drop(id).catch(() => undefined)
    }

    /** Lets go of everything; the desk is of no use any more. */
    leave(): void {
      this.gone = true
      // Linked anew meanwhile, another desk has the place.
      if (all.get(this.id) === this) all.delete(this.id)
      this.rest()
      this.stopSlow()
      this.stopPatience()
      this.stopRound()
      const { link } = this
      this.link = null
      link?.end(1000, 'The phone let go of the computer')
      this.release(new NotConnected(`This phone is not linked with ${this.view.name} any more`))
    }

    /** No more tries: the app is not in front. */
    rest(): void {
      this.stopRetry()
    }

    /** Resolves when the connection is there; rejects when the computer is away. */
    ready(): Promise<void> {
      if (this.view.state === 'on') return Promise.resolve()
      if (this.view.state === 'away' || this.gone) return Promise.reject(new NotConnected(`${this.view.name} is not reachable`))
      return new Promise((resolve, reject) => {
        const wake = (error: Error | null): void => {
          this.waiting.delete(wake)
          if (error === null) resolve()
          else reject(error)
        }
        this.waiting.add(wake)
      })
    }
  }

  const deskOf = (id: string): Desk => {
    const desk = all.get(id)
    if (desk === undefined) throw new NotConnected('This phone is not linked with the computer')
    return desk
  }
  const lookAll = (): void => {
    if (!links.found) for (const desk of all.values()) desk.look(true)
  }

  wire.addListener('nearby', ({ computers }) => {
    const before = new Map([...all.values()].map((desk) => [desk, desk.sightings()]))
    visible = computers
    for (const [desk, addresses] of before) {
      const now = desk.sightings()
      if (now.length > 0 !== desk.view.nearby) desk.set({ nearby: now.length > 0 })
      const fresh = now.filter((address) => !addresses.includes(address))
      if (fresh.length > 0 && !links.found) desk.sighted(fresh)
    }
    change()
  })
  wire.addListener('network', () => {
    for (const desk of all.values()) {
      if (desk.link !== null) desk.link.check(waits.front)
      else if (!links.found) desk.look(false)
    }
  })

  /** Says goodbye to a computer that is there, and deletes what the phone has of it. What is left is kept for the person to read. */
  async function letGoOf(desk: Desk): Promise<void> {
    const { id } = desk
    const { name } = desk.view
    let told = false
    if (desk.view.state === 'on') {
      told = await new Promise<boolean>((resolve) => {
        const stop = alarm(waits.forget, () => resolve(false))
        desk.gone = true
        desk.farewell = (code) => {
          stop()
          resolve(code === UNLINKED || code === REVOKED)
        }
        desk.link?.say('revoked', {})
      })
    }
    // Linked anew meanwhile: that link stays.
    if (all.get(id) !== desk) return
    desk.leave()
    let left: Forgotten['left'] | null = told ? null : 'there'
    try {
      await wire.drop(id)
    } catch {
      left = 'here'
    }
    const others = seen.get().forgotten.filter((one) => one.id !== id)
    remember({ lastSeen: seenBut(id), forgotten: left === null ? others : [...others, { id, name, left }] })
    change()
  }
  /** Goodbyes that go on, by the id of the computer. */
  const goodbyes = new Map<string, Promise<void>>()

  return {
    get: (): Links => links,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    /** Reads the links; again after an error. */
    async start(): Promise<void> {
      try {
        const [known, kept] = await Promise.all([seen.load(), wire.kept(), wire.phone().then((mine) => (phone = mine))])
        for (const { id, about } of kept) {
          const read = aboutSchema.safeParse(jsonOf(about))
          if (read.success && !all.has(id)) all.set(id, new Desk(id, read.data))
        }
        change({ loaded: true, error: '', found: !known && all.size > 0 })
        lookAll()
      } catch (error) {
        change({ loaded: true, error: wordsOf(error) })
      }
    },

    /** The app came to the front, or left it. */
    front(is: boolean): void {
      front = is
      if (is) {
        for (const desk of all.values()) desk.link?.check(waits.front)
        lookAll()
      } else {
        for (const desk of all.values()) desk.rest()
        const lastSeen = { ...seen.get().lastSeen }
        for (const { view, link } of all.values()) if (link !== null && view.state === 'on') lastSeen[view.id] = link.heardAt
        if (links.loaded && !links.found) remember({ leftAt: Date.now(), lastSeen })
      }
      change()
    },

    /** A person looks for a computer to link: Bonjour is asked until every page that wants it has called what this returns. */
    browse(): () => void {
      let stopped = false
      wanted++
      change()
      return () => {
        if (stopped) return
        stopped = true
        wanted--
        change()
      }
    },

    /** Links with the computer at `address`. Empty when it worked, else what to tell the person. */
    async pair(address: string, code: string): Promise<string> {
      try {
        const mine = (phone ??= await wire.phone())
        await pair({ wire, dial, phone: mine, build, within: waits.open, step: waits.step }, address, code, async ({ machine, address: typed, secrets }) => {
          const before = all.get(machine.id)
          if (before !== undefined && before.about.fingerprint !== secrets.fingerprint) throw new Error(`${before.view.name} has another certificate than when you linked it. If you set up worfy there anew, forget it on this phone first`)
          const about: About = { name: machine.name, build: machine.build, addresses: unique([typed, ...(before?.about.addresses ?? [])]), fingerprint: secrets.fingerprint }
          await wire.keep(machine.id, JSON.stringify(about), secrets)
          before?.leave()
          const desk = new Desk(machine.id, about)
          all.set(machine.id, desk)
          remember(unread(machine.id))
          // The computer hears of the kept link first, by the close of the pairing: until then it knows no token.
          setTimeout(() => desk.look(true), 0)
          change({ found: false })
        })
        return ''
      } catch (error) {
        return wordsOf(error)
      }
    },

    /** "Try again". */
    again(id: string): void {
      const desk = all.get(id)
      desk?.look(true)
      // The press is answered at once.
      if (desk?.view.state === 'connecting') desk.set({ slow: true })
    },

    /**
     * Another address of a linked computer, typed by the person. Empty when it answers there, else why not. The link stays as it is,
     * unless the computer says there that it removed this phone. After an abort of `signal` nothing is kept, and the answer is empty.
     */
    async setAddress(id: string, typed: string, signal?: AbortSignal): Promise<string> {
      const parsed = parseLinkAddress(typed)
      if (!parsed.ok) return parsed.error
      const desk = deskOf(id)
      const address = typed.trim()
      const { name } = desk.view
      const socket = dial({ address, path: CONNECT_PATH, within: waits.open, computer: id })
      signal?.addEventListener('abort', () => socket.close())
      const opened = await socket.opened
      if (opened.how === 'open') socket.close()
      if (signal?.aborted === true || desk.gone) return ''
      if (opened.how === 'stranger') return `This is not ${name}: something else answers at ${address}. The phone told it nothing`
      if (opened.how === 'refused' && opened.status === 401) {
        void desk.removed()
        return `${name} removed this phone`
      }
      if (opened.how === 'refused') return refusalOf(opened.status, opened.body, name)
      if (opened.how === 'unreachable') return opened.denied === true ? NO_NETWORK : `Nothing answers at ${address}`
      desk.about = { ...desk.about, addresses: unique([address, ...desk.about.addresses]) }
      try {
        await wire.keep(id, JSON.stringify(desk.about), null)
      } catch (error) {
        return wordsOf(error)
      }
      desk.look(true)
      return ''
    },

    /** Forgets the computer, and tells it. What could not be done stands in `forgotten` then, whatever page is open. */
    forget(id: string): Promise<void> {
      const desk = all.get(id)
      const going = goodbyes.get(id)
      if (going !== undefined || desk === undefined) return going ?? Promise.resolve()
      const goodbye = letGoOf(desk).finally(() => goodbyes.delete(id))
      goodbyes.set(id, goodbye)
      return goodbye
    },

    /** The links iOS kept over a deleted app are used again. */
    goOn(): void {
      remember({})
      change({ found: false })
      lookAll()
    },
    /** They are deleted instead, and the person links anew. The phone stays the same phone to a computer it is linked with again. */
    async startOver(): Promise<void> {
      for (const desk of [...all.values()]) {
        await wire.drop(desk.id)
        desk.leave()
      }
      await seen.change({})
      change({ found: false })
    },

    /** The person has read what became of the link with the computer. */
    acknowledge(id: string): void {
      remember(unread(id))
      change()
    },

    /**
     * Calls a channel of computer `id`. While it is connecting, the call waits. `again`: the call only reads, so it is asked again
     * whenever the connection broke off before the answer and `epoch` is as it was: the screen would wait for ever. Once `epoch` has
     * grown the screen reads anew itself. Rejects with NotConnected when the computer is away, with Unanswered when the call was sent
     * and may have been done.
     */
    async call(id: string, channel: string, input: unknown, again: boolean): Promise<Result> {
      const desk = deskOf(id)
      await desk.ready()
      const { epoch } = desk.view
      for (let asked = 1; ; asked++) {
        try {
          return await linkOf(desk).call(channel, input)
        } catch (error) {
          if (!again || asked === ASKED_MOST || !(error instanceof Unanswered) || !error.ended) throw error
          await desk.ready()
          if (desk.view.epoch !== epoch) throw error
        }
      }
    },

    /** Hears the events of a channel of computer `id`, over one connection after another. Returns what stops it. */
    hear(id: string, channel: string, heard: (payload: unknown) => void): () => void {
      const desk = all.get(id)
      if (desk === undefined) return () => undefined
      const set = desk.hears.get(channel) ?? new Set()
      desk.hears.set(channel, set.add(heard))
      return () => set.delete(heard)
    },
  }

  function linkOf(desk: Desk): Connection {
    if (desk.link === null) throw new NotConnected(`${desk.view.name} is not reachable`)
    return desk.link
  }
}
export type Computers = ReturnType<typeof createComputers>
