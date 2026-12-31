// The computers this phone is linked with: finds each at home and away, keeps the connection to it, and says how it is. No React
// here: use-computers.ts draws it. Decisions: ADR-0135, Amendment on the link of the phone.
//
// Finding. Every address the computer has named and the one Bonjour sees are dialled at once, and the first that opens with the
// certificate kept at linking is the one. Swift checks the certificate before it writes a byte, so nobody else gets the token.
//
// A short drop. The computer numbers its events and keeps the last ones. Within `short` of a loss the next connection asks to go
// on after the last event that came (src/main/link/event-stream.ts of worfy): what was subscribed stays, and no event is lost or
// comes twice. Otherwise `epoch` grows, and a screen reads and subscribes again.
import { z } from 'zod'
import { accessLevelSchema, type AccessLevel, parseLinkAddress } from '../../../src/shared/ipc/link'
import { createSeen } from '../data/seen'
import { Connection, type Result, type Told, Unanswered, type Waits, WAITS } from './connection'
import { type Hello, helloOf, helloSchema, jsonOf, NO_NETWORK, pair, refusalOf } from './pairing'
import { alarm, CONNECT_PATH, createDial, type Socket, wordsOf } from './sockets'
import type { Nearby, Opened, Phone, Wire } from './wire'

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
  /** It has been connecting for more than a moment: the person is told so. */
  slow: boolean
  /** Of `away`, in words. */
  why: string
  /** What the phone may do there; null until the computer has said it. */
  access: AccessLevel | null
  /** It said that it goes to sleep, and has not been back since. */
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
  /** Computers in this network this phone is not linked with. */
  nearby: Nearby[]
}

/** The phone has no connection to the computer, and the call was not sent. */
export class NotConnected extends Error {
  override readonly name = 'NotConnected'
}

/** More addresses than this are not dialled at once. */
const MOST = 16
/** After this a person is told that the phone is still connecting. */
const SLOW_MS = 2_000
/** CLOSE_REVOKED and CLOSE_UNLINKED of worfy. */
const REVOKED = 4003
const UNLINKED = 4004
/** The service messages the phone hears; a computer sends a newer one only to who names it. */
const ACCEPTS = ['hello', 'revoked', 'projects-access', 'sleeping', 'awake']

const unique = (addresses: (string | undefined)[]): string[] => [...new Set(addresses.filter((address) => address !== undefined && address !== ''))] as string[]

export function createComputers(wire: Wire, { build, waits = WAITS }: { build: string; waits?: Waits }) {
  const dial = createDial(wire)
  const seen = createSeen(wire)
  const listeners = new Set<() => void>()
  const all = new Map<string, Desk>()
  let phone: Phone | null = null
  let front = false
  let wanted = false
  let browsing = false
  let visible: Nearby[] = []
  let links: Links = { loaded: false, error: '', computers: [], found: false, removed: [], nearby: [] }

  const change = (next: Partial<Links> = {}): void => {
    const computers = [...all.values()].map((desk) => desk.view).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    links = { ...links, ...next, computers, removed: seen.get().removed, nearby: visible.filter(({ id }) => !all.has(id)) }
    // Bonjour is asked while it can help: a person links a computer, or one of the linked is not there.
    const browse = front && (wanted || (!links.found && computers.some(({ state }) => state !== 'on')))
    if (browse !== browsing) {
      browsing = browse
      wire.browse(browse)
    }
    for (const listener of listeners) listener()
  }

  const seenBut = (id: string): Record<string, number> => Object.fromEntries(Object.entries(seen.get().lastSeen).filter(([other]) => other !== id))

  /** One linked computer. */
  class Desk {
    view: ComputerView
    /** The open connection, whether or not it is ready for calls. */
    link: Connection | null = null
    /** Sockets that are being opened, by the count of the round. */
    private dialling: Socket[] = []
    private round = 0
    private tries = 0
    private stopRetry = (): void => undefined
    private stopSlow = (): void => undefined
    /** After a loss: until then it is `connecting`, not `away`. */
    private patientUntil = 0
    private stopPatience = (): void => undefined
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
      this.view = { id, name, build, address: addresses[0] ?? '', state: 'connecting', slow: false, why: '', access: null, sleeping: false, lastSeen: seen.get().lastSeen[id] ?? null, nearby: false, epoch: 0 }
      this.set({ nearby: this.sighting() !== undefined })
    }

    sighting(): string | undefined {
      return visible.find(({ id }) => id === this.id)?.address
    }

    set(next: Partial<ComputerView>): void {
      const before = this.view.state
      this.view = { ...this.view, ...next }
      if (this.view.state !== before) {
        this.stopSlow()
        if (this.view.state === 'connecting') this.watchSlow()
        else {
          this.stopPatience()
          this.view = { ...this.view, slow: false }
        }
      }
      if (all.get(this.id) === this) change()
    }

    private watchSlow(): void {
      this.stopSlow = alarm(SLOW_MS, () => this.set({ slow: true }))
    }

    /** Looks for the computer now, everywhere at once. `shown`: the person waits for it. */
    async look(shown: boolean): Promise<void> {
      if (this.gone || this.link !== null || !front) return
      if (shown) {
        this.tries = 0
        if (this.view.state === 'away') this.set({ state: 'connecting', why: '' })
        else if (!this.view.slow) {
          this.stopSlow()
          this.watchSlow()
        }
      }
      this.stopRetry()
      this.stopRound()
      const mine = ++this.round
      const addresses = unique([this.about.addresses[0], this.sighting(), ...this.about.addresses]).slice(0, MOST)
      const sockets = addresses.map((address) => ({ address, socket: dial({ address, path: CONNECT_PATH, within: waits.open, computer: this.id }) }))
      this.dialling = sockets.map(({ socket }) => socket)
      const failed: Opened[] = []
      await Promise.all(
        sockets.map(async ({ address, socket }) => {
          const opened = await socket.opened
          if (opened.how !== 'open') return failed.push(opened)
          if (mine !== this.round || this.gone) return socket.close()
          // The first one that opens is the one; the others are let go.
          this.round++
          this.dialling = this.dialling.filter((other) => other !== socket)
          this.stopRound()
          this.meet(socket, address)
        }),
      )
      if (mine === this.round && !this.gone) this.missed(failed)
    }

    private stopRound(): void {
      for (const socket of this.dialling.splice(0)) socket.close()
    }

    /** No address of the round opened. */
    private missed(failed: Opened[]): void {
      const refusals = failed.filter((opened) => opened.how === 'refused')
      // The certificate was right, so it is the computer itself that no longer knows this phone.
      if (refusals.some(({ status }) => status === 401)) return void this.removed()
      const refused = refusals.find(({ status }) => status === 400) ?? refusals[0]
      const { name } = this.view
      const why =
        refused !== undefined
          ? refusalOf(refused.status, refused.body, name)
          : failed.some(({ how }) => how === 'stranger')
            ? `Something else answers at the address of ${name}. The phone told it nothing`
            : failed.some((opened) => opened.how === 'unreachable' && opened.denied === true)
              ? NO_NETWORK
              : ''
      if (refused === undefined) this.giveUp(why)
      else this.away(why)
      const pause = Math.min(waits.retry * 2 ** this.tries++, waits.longest)
      this.stopRetry = alarm(pause, () => void this.look(false))
    }

    /** It is away now, or once the short while after a loss is over. */
    private giveUp(why: string): void {
      this.stopPatience()
      const left = this.patientUntil - Date.now()
      if (left > 0) this.stopPatience = alarm(left, () => this.away(why))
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
      let met = false
      const link: Connection = new Connection(socket, waits, {
        message: (name, payload) => {
          if (link !== this.link) return
          if (name === 'hello') {
            const hello = helloSchema.safeParse(payload)
            if (!hello.success) return
            if (met) return this.heardAgain(hello.data)
            met = true
            stop()
            void this.settle(link, hello.data, address)
          } else this.message(name, payload)
        },
        event: (event) => {
          if (link === this.link) this.event(event)
        },
        ended: (code) => {
          stop()
          if (link === this.link) this.ended(link, code)
        },
      })
      const stop = alarm(waits.open, () => link.end(1002, 'The computer did not say who it is'))
      this.link = link
      // `stream`: the computer keeps the side of a phone that names one, for a short drop.
      link.say('hello', { ...helloOf(phone as Phone, build), stream: wire.random(9), accepts: ACCEPTS })
      link.listen()
    }

    /** The computer said who it is: asks it to go on after a short drop, and lets the calls go. */
    private async settle(link: Connection, hello: Hello, address: string): Promise<void> {
      const { lost } = this
      let goes = false
      if (lost !== null && hello.stream !== undefined && Date.now() - lost.at < waits.short) {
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
      this.lost = null
      this.stream = goes ? lost?.stream : hello.stream
      this.received = goes ? (lost?.received ?? 0) : 0
      this.onAt = Date.now()
      this.learn(hello, address)
      this.set({ state: 'on', why: '', address, sleeping: false, lastSeen: this.onAt, epoch: this.view.epoch + (goes ? 0 : 1) })
      void seen.change({ lastSeen: { ...seen.get().lastSeen, [this.id]: this.onAt } })
      const held = this.held ?? []
      this.held = null
      for (const event of held) this.event(event)
      this.release(null)
    }

    /** `hello` comes again when the computer has a new address, or began a new stream because it changed the access. */
    private heardAgain(hello: Hello): void {
      this.learn(hello, this.view.address)
      if (this.view.state !== 'on' || hello.stream === undefined || hello.stream === this.stream) return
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
      const said = z.object({ on: z.boolean(), level: accessLevelSchema.optional().catch(undefined) }).safeParse(payload)
      if (!said.success) return
      const access = said.data.level ?? (said.data.on ? 'all' : 'off')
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
      for (const heard of this.hears.get(event.channel) ?? []) heard(event.payload)
    }

    private ended(link: Connection, code: number | null): void {
      this.link = null
      this.farewell?.(code)
      if (this.gone) return
      if (code === REVOKED) return void this.removed()
      const wasOn = this.view.state === 'on'
      if (wasOn) {
        if (this.stream !== undefined) this.lost = { stream: this.stream, received: this.received, at: Date.now() }
        this.patientUntil = Date.now() + waits.short
        void seen.change({ lastSeen: { ...seen.get().lastSeen, [this.id]: link.heardAt } })
        this.set({ state: 'connecting', lastSeen: link.heardAt })
      } else this.giveUp('')
      // At once after a connection that held; one that opens and ends again and again is not asked without a pause.
      if (wasOn && Date.now() - this.onAt > waits.retry) this.tries = 0
      const pause = this.tries === 0 && wasOn ? 0 : Math.min(waits.retry * 2 ** this.tries, waits.longest)
      this.tries++
      this.stopRetry = alarm(pause, () => void this.look(false))
    }

    /** The person at the computer removed this phone. What the phone had of it goes. */
    private async removed(): Promise<void> {
      if (this.gone) return
      const { id, view } = this
      this.leave()
      void seen.change({ lastSeen: seenBut(id), removed: [...seen.get().removed.filter((one) => one.id !== id), { id, name: view.name }] })
      change()
      await wire.drop(id).catch(() => undefined)
    }

    /** Lets go of everything; the desk is of no use any more. */
    leave(): void {
      this.gone = true
      all.delete(this.id)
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
    if (!links.found) for (const desk of all.values()) void desk.look(true)
  }

  wire.addListener('nearby', ({ computers }) => {
    const before = new Map([...all.values()].map((desk) => [desk, desk.sighting()]))
    visible = computers
    for (const [desk, address] of before) {
      const now = desk.sighting()
      if ((now !== undefined) !== desk.view.nearby) desk.set({ nearby: now !== undefined })
      // worfy was started again and has another port, or the phone came home.
      if (now !== undefined && now !== address && !links.found) void desk.look(false)
    }
    change()
  })
  wire.addListener('network', () => {
    for (const desk of all.values()) {
      if (desk.link !== null) desk.link.check(waits.front)
      else if (!links.found) void desk.look(false)
    }
  })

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
        if (links.loaded && !links.found) void seen.change({ leftAt: Date.now(), lastSeen })
      }
      change()
    },

    /** A person looks for a computer to link: Bonjour is asked meanwhile. */
    browse(on: boolean): void {
      wanted = on
      change()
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
          void seen.change({ removed: seen.get().removed.filter(({ id }) => id !== machine.id) })
          // The computer hears of the kept link first, by the close of the pairing: until then it knows no token.
          setTimeout(() => void desk.look(true), 0)
          change({ found: false })
        })
        return ''
      } catch (error) {
        return wordsOf(error)
      }
    },

    /** "Try again". */
    again(id: string): void {
      void all.get(id)?.look(true)
    },

    /** Another address of a linked computer, typed by the person. Empty when it answers there, else why not. The link stays as it is. */
    async setAddress(id: string, typed: string): Promise<string> {
      const parsed = parseLinkAddress(typed)
      if (!parsed.ok) return parsed.error
      const desk = deskOf(id)
      const address = typed.trim()
      const socket = dial({ address, path: CONNECT_PATH, within: waits.open, computer: id })
      const opened = await socket.opened
      if (opened.how === 'stranger') return `This is not ${desk.view.name}: something else answers at ${address}. The phone told it nothing`
      if (opened.how === 'refused') return refusalOf(opened.status, opened.body, desk.view.name)
      if (opened.how === 'unreachable') return `Nothing answers at ${address}`
      socket.close()
      desk.about = { ...desk.about, addresses: unique([address, ...desk.about.addresses]) }
      try {
        await wire.keep(id, JSON.stringify(desk.about), null)
      } catch (error) {
        return wordsOf(error)
      }
      void desk.look(true)
      return ''
    },

    /** Forgets the computer, and tells it. `told`: it answered, and this phone is gone from its list. */
    async forget(id: string): Promise<{ told: boolean }> {
      const desk = deskOf(id)
      let told = false
      if (desk.view.state === 'on') {
        told = await new Promise<boolean>((resolve) => {
          const stop = alarm(waits.forget, () => resolve(false))
          desk.gone = true
          desk.farewell = (code) => {
            stop()
            resolve(code === UNLINKED)
          }
          desk.link?.say('revoked', {})
        })
      }
      desk.leave()
      void seen.change({ lastSeen: seenBut(id) })
      change()
      await wire.drop(id)
      return { told }
    },

    /** The links iOS kept over a deleted app are used again. */
    goOn(): void {
      void seen.change({})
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

    /** The person has read that the computer removed this phone. */
    acknowledge(id: string): void {
      void seen.change({ removed: seen.get().removed.filter((one) => one.id !== id) })
      change()
    },

    /**
     * Calls a channel of computer `id`. While it is connecting, the call waits. `again`: the call only reads, so it is asked once more
     * when the connection broke off before the answer. Rejects with NotConnected when it was not sent, with Unanswered when it was.
     */
    async call(id: string, channel: string, input: unknown, again: boolean): Promise<Result> {
      const desk = deskOf(id)
      await desk.ready()
      try {
        return await linkOf(desk).call(channel, input)
      } catch (error) {
        if (!again || !(error instanceof Unanswered) || !error.ended) throw error
        await desk.ready()
        return linkOf(desk).call(channel, input)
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
