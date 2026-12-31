// What the phone has of the Projects of every linked computer: one subscription to `home.watch` for each that is there
// (src/shared/ipc/home.ts), kept while the app is in front, and the last list of each in a file. No React Native here:
// use-home.ts gives it to a screen. The two halves of an answer are read by src/shared/home/read.ts.
//
// An answer and the events after it are joined by their versions. An event may overtake the answer of the call, so all that comes
// meanwhile is held and gone through after it; one that changes another answer than the phone has is not guessed at: the list is
// asked for whole. A list that was read stays until a newer one is there, also over a lost connection, but it is
// not `fresh` then: a page shows it pale, with the reason and the time (isOld and oldWords of projects.ts).
//
// The file holds what the computers let through to this phone and no line of a chat: names, states and the words of what waits.
// iOS encrypts it and opens it only while the phone is unlocked (Vault.swift, Files). What is of a computer goes from memory
// and file as soon as the phone knows that it is linked with it no more, or that its access there is off.
import { z } from 'zod'
import { homePushedShown, homeShown, homeWatchShown, type HomeProjectShown } from '../../../src/shared/home/read'
import { patchedHome } from '../../../src/shared/ipc/home'
import type { Computers, ComputerView } from '../link/computers'
import { jsonOf } from '../link/pairing'
import { ContractError, type Transport } from '../link/transport'
import type { Wire } from '../link/wire'

const FILE = 'home.json'

/** What the phone has of one computer. */
export interface ComputerHome {
  /** In the order of worfy's list; null: nothing was ever read. */
  projects: readonly HomeProjectShown[] | null
  /** Read over the connection that is there now. False: it is the last one that came, and may be old. */
  fresh: boolean
  /** Until when `projects` was the newest one; while it is `fresh`, that is now. null: nobody knows. */
  at: number | null
  /** Why a computer that is there gives no list, in words; else empty. */
  problem: string
}
export type Homes = ReadonlyMap<string, ComputerHome>
export const NO_HOME: ComputerHome = { projects: null, fresh: false, at: null, problem: '' }

export const projectOf = (homes: Homes, computer: string, project: string): HomeProjectShown | undefined => homes.get(computer)?.projects?.find(({ id }) => id === project)

type Pushed = z.output<typeof homePushedShown.payload>

/** One subscription, from its call to the end of its epoch. */
interface Reading {
  epoch: number
  /** The version of the list the phone has; null until the call is answered. */
  version: number | null
  /** What came before the answer; null once there is nothing to wait for. */
  held: Pushed[] | null
  stop: () => void
}

interface Waits {
  /** After a call that failed over a connection that holds; twice as long after each more, eight times at most. */
  retry: number
  /** The list is written this long after a change: it changes every second while agents work. */
  save: number
}

const saved = z.record(z.string(), z.unknown())
const savedOne = homeShown.extend({ at: z.number().nullable().catch(null) })

/** A Project as it is written down: `now` of a chat is a line of the chat itself. */
const written = (project: HomeProjectShown): HomeProjectShown => ({
  ...project,
  orchestrator: project.orchestrator === null ? null : { ...project.orchestrator, now: null },
  live: project.live.map((chat) => ({ ...chat, now: null })),
})

export function createHome({
  computers,
  transport,
  wire,
  waits = { retry: 5_000, save: 15_000 },
}: {
  computers: Pick<Computers, 'get' | 'subscribe'>
  transport: Transport
  wire: Pick<Wire, 'read' | 'write'>
  waits?: Waits
}) {
  let homes: Homes = new Map()
  const listeners = new Set<() => void>()
  const readings = new Map<string, Reading>()
  const failures = new Map<string, number>()
  /** Whether the file has been read: until then nothing of it is known to be gone. */
  let loaded = false
  let dirty = false
  let saving: ReturnType<typeof setTimeout> | null = null
  let writing = Promise.resolve()

  function set(id: string, next: Partial<ComputerHome>): void {
    const before = homes.get(id) ?? NO_HOME
    const ends = before.fresh && next.fresh === false
    homes = new Map(homes).set(id, { ...before, ...(ends ? { at: Date.now() } : {}), ...next })
    if (next.projects !== undefined || ends) later()
    for (const listener of listeners) listener()
  }

  // ---- The file

  function later(): void {
    dirty = true
    saving ??= setTimeout(() => void save(), waits.save)
  }
  /** Resolves once the file holds the lists, or could not be written: then it is tried again. */
  function save(): Promise<void> {
    if (saving !== null) clearTimeout(saving)
    saving = null
    if (!dirty || !loaded) return writing
    dirty = false
    const lists = [...homes].flatMap(([id, { projects, fresh, at }]) => (projects === null ? [] : [[id, { projects: projects.map(written), at: fresh ? Date.now() : at }] as const]))
    const text = lists.length === 0 ? null : JSON.stringify(Object.fromEntries(lists))
    return (writing = writing.then(() => wire.write(FILE, text)).catch(later))
  }

  async function load(): Promise<void> {
    const text = await wire.read(FILE).catch(() => null)
    const all = saved.safeParse(jsonOf(text ?? '{}'))
    const before = new Map(homes)
    for (const [id, one] of Object.entries(all.success ? all.data : {})) {
      const list = savedOne.safeParse(one)
      // What came from the computer meanwhile is newer.
      if (list.success && (before.get(id)?.projects ?? null) === null) before.set(id, { ...(before.get(id) ?? NO_HOME), ...list.data })
    }
    homes = before
    loaded = true
    if (dirty) later()
    for (const listener of listeners) listener()
    look()
  }

  /** Nothing of the computer stays, and the file is written at once. */
  function erase(id: string): void {
    end(id)
    failures.delete(id)
    if (!homes.has(id)) return
    const rest = new Map(homes)
    rest.delete(id)
    homes = rest
    dirty = true
    void save()
    for (const listener of listeners) listener()
  }

  // ---- The subscriptions

  function end(id: string): void {
    readings.get(id)?.stop()
    readings.delete(id)
  }

  /** What the links say now: whom to ask, whom to wait for, and whose list goes. */
  function look(): void {
    const links = computers.get()
    // Without the Keychain nobody knows who is linked; an app that is back asks the person first.
    if (!links.loaded || links.error !== '' || links.found) return
    if (loaded) for (const id of homes.keys()) if (!links.computers.some((view) => view.id === id)) erase(id)
    for (const id of readings.keys()) if (!links.computers.some((view) => view.id === id)) end(id)
    for (const view of links.computers) follow(view)
  }

  function follow({ id, state, access, epoch, name, lastSeen }: ComputerView): void {
    // The computer shows this phone nothing any more, so neither does the phone.
    if (access === 'off') return erase(id)
    const reading = readings.get(id)
    if (reading !== undefined && reading.epoch !== epoch) end(id)
    if (state !== 'on') {
      // The phone may have slept since it last heard the computer.
      if (homes.get(id)?.fresh === true) set(id, { fresh: false, at: lastSeen ?? Date.now() })
      return
    }
    // It has said nothing of the access yet.
    if (access === null) return
    if (!readings.has(id)) ask(id, epoch, name)
    // Gone on with after a short drop: the subscription at the computer stayed, and no event is lost.
    else if (reading !== undefined && reading.held === null && reading.version !== null && homes.get(id)?.fresh === false && homes.get(id)?.problem === '') set(id, { fresh: true })
  }

  function ask(id: string, epoch: number, name: string): void {
    const reading: Reading = { epoch, version: null, held: [], stop: () => undefined }
    readings.set(id, reading)
    // What was read by another subscription is an old list from now on.
    if (homes.get(id)?.fresh === true) set(id, { fresh: false })
    reading.stop = transport.on(id, homePushedShown, (event) => {
      if (reading.held !== null) reading.held.push(event)
      else take(id, name, reading, event)
    })
    void call(id, name, reading)
  }

  async function call(id: string, name: string, reading: Reading): Promise<void> {
    try {
      const answer = await transport.call(id, homeWatchShown, {})
      if (readings.get(id) !== reading) return
      failures.delete(id)
      const held = reading.held ?? []
      reading.held = null
      take(id, name, reading, answer)
      for (const event of held) take(id, name, reading, event)
    } catch (error) {
      if (readings.get(id) === reading) failed(id, name, reading, error)
    }
  }

  function failed(id: string, name: string, reading: Reading, error: unknown): void {
    const words = error instanceof Error ? error.message : String(error)
    // Neither gets better by asking: the next connection may be to another build.
    if (/not open to Linked machines$/.test(words)) return set(id, { fresh: false, problem: `worfy on ${name} is older than this app. Update it to see its Projects here` })
    if (error instanceof ContractError) return set(id, { fresh: false, problem: `The app and worfy on ${name} do not understand each other. Update both` })
    end(id)
    // Without a connection its words say enough.
    if (computers.get().computers.find((view) => view.id === id)?.state !== 'on') return look()
    set(id, { fresh: false, problem: `${name} does not give its list: ${words}. The phone asks again` })
    const times = failures.get(id) ?? 0
    failures.set(id, times + 1)
    // The place is taken until then, so that no change of the links asks sooner.
    const place: Reading = { epoch: reading.epoch, version: null, held: null, stop: () => clearTimeout(timer) }
    const timer = setTimeout(() => {
      if (readings.get(id) !== place) return
      end(id)
      look()
    }, waits.retry * Math.min(2 ** times, 8))
    readings.set(id, place)
  }

  function take(id: string, name: string, reading: Reading, event: Pushed): void {
    // What was held may have shown that the list has to be asked for whole: then the rest waits for that.
    if (reading.held !== null) return void reading.held.push(event)
    const { version } = reading
    if (version !== null && event.version <= version) return
    if ('patch' in event) {
      const before = homes.get(id)?.projects ?? null
      const next = event.since === version && before !== null ? patchedHome({ projects: before }, event.patch) : null
      if (next === null) {
        reading.held = []
        return void call(id, name, reading)
      }
      reading.version = event.version
      return set(id, { projects: next.projects, fresh: true, problem: '' })
    }
    reading.version = event.version
    if (event.result.ok) set(id, { projects: event.result.value.projects, fresh: true, problem: '' })
    // The computer goes on trying, and tells once it has a list.
    else set(id, { fresh: false, problem: `${name} could not read its Projects: ${event.result.error}` })
  }

  return {
    get: (): Homes => homes,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** Reads the file and follows the links from then on; returns what stops it. */
    start(): () => void {
      const stop = computers.subscribe(look)
      void load()
      look()
      return () => {
        stop()
        for (const id of [...readings.keys()]) end(id)
        if (saving !== null) clearTimeout(saving)
        saving = null
      }
    },
    /** The app leaves the front: iOS may end it any time from now on. The time of a list that is the newest is written too. */
    save(): Promise<void> {
      if ([...homes.values()].some(({ fresh }) => fresh)) dirty = true
      return save()
    },
  }
}
export type HomeStore = ReturnType<typeof createHome>
