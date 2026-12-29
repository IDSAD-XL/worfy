// Where one Assistant of two Linked machines works (worfy-assistant-home ticket 01; ADR-0129): the rules of a record that
// came (src/main/assistant/home/record.ts), and two Machines in memory over the agreement itself (agreement.ts). On the
// way in: moves, turns of the switch, links that break off, crashes before any write of a file, restarts, files put back
// from a copy, messages in any order, a disk that refuses. On the way out: never two Assistants at work, but for a stop the
// disk refused until its retry, and exactly one once the two Machines are connected and the Assistant is on.
import { describe, expect, it, vi } from 'vitest'
import { followHomeLink, FIRST_RETRY_MS, HomeAgreement, LONGEST_MOVE_RETRY_MS, LONGEST_RETRY_MS } from '../../src/main/assistant/home/agreement'
import { answerTo, homeFileSchema, type HomeRecord, type NotMade } from '../../src/main/assistant/home/record'

/** The disk of a Machine: the record, `assistant.on`, and what the Assistant remembers, a number that grows as it works. */
interface Disk {
  record: HomeRecord | null
  on: boolean
  memory: number
}

/** What a disk refuses; «a listener»: the settings are written, and one of those who follow them throws before the switch hears. */
const REFUSALS = ['write the record', 'write the settings', 'read the record', 'read the settings', 'a listener'] as const
type Refusal = (typeof REFUSALS)[number]
class Refused extends Error {}

/** worfy running on a Machine; a crash ends it, and nothing it still does reaches the disk or the link. */
interface Process {
  alive: boolean
  agreement: HomeAgreement
  /** Whether the Assistant works: what its switch has started. */
  working: boolean
  /** Whether it was started where the record says the other Machine is the home: its stop was refused. */
  stray: boolean
}

interface Machine {
  id: string
  disk: Disk
  /** The disk as it was at each point of the past. */
  past: Disk[]
  process: Process | null
  /** How many more writes go through before the crash; null: none comes. */
  writesLeft: number | null
  /** How many more times the disk refuses each. */
  refuses: Record<Refusal, number>
}

interface Message {
  from: Machine
  to: Machine
  record: HomeRecord | null
}

class World {
  readonly machines: readonly [Machine, Machine]
  connected = false
  messages: Message[] = []
  /** The moves that wait for what the other Machine gives them. */
  sets: { finish(): void; fail(): void }[] = []
  /** The retries that are due. */
  timers: { process: Process; run(): void }[] = []
  /** How many times a disk refused. */
  refused = 0
  /** Steps done, for the text of a failure. */
  readonly steps: string[] = []
  /** What the person last chose where it counted. */
  wanted: boolean
  /** What must never be, once it was: kept here, for the agreement logs an error thrown under it and goes on. */
  wrong: string | null = null
  /** How many times the Assistant went to work on the other Machine. */
  arrivals = 0
  private last: Machine | null = null
  /** The newest memory of a working Assistant. */
  newest = 0
  /** Off once a file was put back: two may work, on an old memory, until the Machines connect. */
  strict = true

  constructor(ids: readonly [string, string], pair: { on: boolean } | null = { on: true }) {
    const [a, b] = ids
    const disk = (partner: string, on: boolean): Disk => ({ record: pair === null ? null : { partner, home: a, on: pair.on, version: 1 }, on, memory: 0 })
    this.machines = [this.machine(a, disk(b, pair?.on ?? false)), this.machine(b, disk(a, false))]
    this.wanted = pair?.on ?? false
    for (const machine of this.machines) this.start(machine)
  }

  private machine(id: string, disk: Disk): Machine {
    return { id, disk, past: [structuredClone(disk)], process: null, writesLeft: null, refuses: works() }
  }

  /** The disk refuses it now, if it is to. */
  private ask(machine: Machine, what: Refusal): void {
    if (machine.refuses[what] === 0) return
    machine.refuses[what] -= 1
    this.refused += 1
    throw new Refused(what)
  }

  /** The disks work again, and no crash comes. */
  heal(): void {
    for (const machine of this.machines) Object.assign(machine, { writesLeft: null, refuses: works() })
  }

  /** What must hold after every step: one that works where it does not belong is about to be stopped by a retry. */
  check(): void {
    for (const machine of this.working()) {
      if (!belongs(machine) && !this.timers.some((timer) => timer.process === machine.process)) this.wrong ??= `the Assistant of ${machine.id} works where it does not belong, and no retry is due`
    }
  }

  other(of: Machine): Machine {
    const [one, two] = this.machines
    return of === one ? two : one
  }

  working(): Machine[] {
    return this.machines.filter((machine) => machine.process?.working === true)
  }

  private write(machine: Machine, process: Process, change: (disk: Disk) => void): void {
    if (process.alive && machine.writesLeft === 0) this.crash(machine)
    if (!process.alive) throw new Error('worfy crashed')
    if (machine.writesLeft !== null) machine.writesLeft -= 1
    change(machine.disk)
    machine.past.push(structuredClone(machine.disk))
  }

  /** The switch of the Assistant follows `assistant.on`, after the agreement did. */
  private follow(machine: Machine, process: Process): void {
    if (!process.alive || process.working === machine.disk.on) return
    process.working = machine.disk.on
    if (!process.working) return
    process.stray = !belongs(machine) && !process.agreement.arriving()
    if (process.stray) return
    if (this.last !== null && this.last !== machine) this.arrivals += 1
    this.last = machine
    if (!this.strict) return
    // One that was the home and has not stopped yet counts: the other Machine was told too early.
    if (this.working().some((other) => other !== machine && other.process?.stray === false)) this.wrong ??= 'TWO Assistants work'
    if (machine.disk.memory !== this.newest) this.wrong ??= `the Assistant of ${machine.id} started on memory ${machine.disk.memory} of ${this.newest}`
  }

  private setOn(machine: Machine, process: Process, on: boolean): void {
    if (!process.alive) throw new Error('worfy crashed')
    if (machine.disk.on === on) return
    this.ask(machine, 'write the settings')
    this.write(machine, process, (disk) => void (disk.on = on))
    process.agreement.settingsChanged()
    this.ask(machine, 'a listener')
    this.follow(machine, process)
  }

  start(machine: Machine): void {
    const process: Process = {
      alive: true,
      working: false,
      stray: false,
      agreement: new HomeAgreement({
        store: {
          read: () => {
            this.ask(machine, 'read the record')
            return structuredClone(machine.disk.record)
          },
          write: (record) => {
            this.ask(machine, 'write the record')
            if (record !== null && 'offFor' in record) throw new Error('every pair here is made')
            this.write(machine, process, (disk) => void (disk.record = structuredClone(record)))
          },
        },
        works: () => {
          this.ask(machine, 'read the settings')
          return machine.disk.on
        },
        setWorks: (on) => this.setOn(machine, process, on),
        takeSet: (record) => this.takeSet(machine, process, record),
        later: (run) => {
          if (this.timers.some((timer) => timer.process === process)) this.wrong ??= 'two retries of one Machine are due'
          const timer = { process, run }
          if (process.alive) this.timers.push(timer)
          return () => void (this.timers = this.timers.filter((each) => each !== timer))
        },
        log: () => undefined,
      }),
    }
    machine.process = process
    process.agreement.onChange(() => this.follow(machine, process))
    // As src/main/index.ts: the record first, then what reads `assistant.on`, and the link last.
    process.agreement.start()
    this.follow(machine, process)
    if (!process.alive) return
    process.agreement.linked({
      self: machine.id,
      isLinked: () => true,
      accepts: () => process.alive && this.connected,
      send: (_id, record) => {
        if (process.alive) this.messages.push({ from: machine, to: this.other(machine), record: structuredClone(record) })
      },
      hasFullAccess: () => true,
    })
  }

  /** What ticket 05 does: the other Machine gives its memory while its record names this one, with the same version. */
  private takeSet(machine: Machine, process: Process, record: HomeRecord): Promise<void> {
    return new Promise((resolve, reject) => {
      this.sets.push({
        fail: () => reject(new Error('unreachable')),
        finish: () => {
          const giver = this.other(machine)
          const theirs = giver.process === null ? null : giver.disk.record
          if (!this.connected || theirs === null) return reject(new Error('unreachable'))
          // After a file was put back the two may have got here by another way than a move.
          if (this.strict && (theirs.home !== machine.id || theirs.version !== record.version)) return reject(new Error('refused'))
          try {
            this.write(machine, process, (disk) => void (disk.memory = giver.disk.memory))
          } catch (error) {
            return reject(error as Error)
          }
          resolve()
        },
      })
    })
  }

  crash(machine: Machine): void {
    if (machine.process !== null) Object.assign(machine.process, { alive: false, working: false })
    this.timers = this.timers.filter((timer) => timer.process !== machine.process)
    machine.process = null
    machine.writesLeft = null
    this.disconnect()
  }

  connect(first: 0 | 1 = 0): void {
    if (this.connected || this.machines.some((machine) => machine.process === null)) return
    this.connected = true
    for (const machine of first === 0 ? this.machines : [...this.machines].reverse()) machine.process?.agreement.tell(this.other(machine).id)
  }

  disconnect(): void {
    this.connected = false
    this.messages = []
    for (const set of this.sets.splice(0)) set.fail()
  }

  deliver(index: number): void {
    const [message] = this.messages.splice(index, 1)
    void message?.to.process?.agreement.receive(message.from.id, message.record)
  }

  /** The time of the retry `index` comes. */
  pass(index: number): void {
    const [timer] = this.timers.splice(index, 1)
    timer?.run()
  }

  /** The person turns the switch of Settings → Assistant. */
  click(machine: Machine, on: boolean): void {
    const { process } = machine
    if (process === null) return
    const counts = machine.disk.record === null || machine.disk.record.home === machine.id
    try {
      this.setOn(machine, process, on)
    } catch (error) {
      if (process.alive && !(error instanceof Refused)) throw error
    }
    // Written before a crash, it counts: the next start makes the record of it.
    if (counts && machine.disk.on === on) this.wanted = on
  }

  move(): void {
    const home = this.machines.find((machine) => machine.disk.record?.home === machine.id)
    if (!this.connected || home?.process == null) return
    const { process } = home
    try {
      process.agreement.handOver()
    } catch (error) {
      if (process.alive && !(error instanceof Refused)) throw error
    }
  }

  /** The Assistant learns something where it works. */
  learn(): void {
    for (const machine of this.working()) {
      if (!belongs(machine)) continue
      try {
        this.write(machine, machine.process!, (disk) => void (disk.memory += 1))
      } catch {
        return
      }
      this.newest = Math.max(this.newest, machine.disk.memory)
    }
  }

  /** Both run, connect anew, and every message and every move gets through; `pick` chooses the next message of `count`. */
  async settle(pick: (count: number) => number = () => 0, first: 0 | 1 = 0): Promise<void> {
    this.disconnect()
    await quiet()
    this.heal()
    for (const machine of this.machines) if (machine.process === null) this.start(machine)
    this.connect(first)
    await this.goOn(pick)
  }

  /** The disks work again; every message, every move and every retry gets through, over the link as it is. */
  async goOn(pick: (count: number) => number = () => 0): Promise<void> {
    this.heal()
    for (let step = 0; this.messages.length + this.sets.length + this.timers.length > 0; step += 1) {
      if (step === 100) throw new Error('the two Machines never come to rest')
      if (this.messages.length > 0) this.deliver(pick(this.messages.length))
      else if (this.sets.length > 0) this.sets.shift()?.finish()
      else this.pass(pick(this.timers.length))
      await quiet()
      this.check()
    }
  }

  /** What has to hold once the two are connected and quiet. */
  expectSettled(): void {
    expect(this.wrong).toBeNull()
    const [a, b] = this.machines
    const [one, two] = [a.disk.record, b.disk.record]
    if (one === null || two === null) throw new Error(`the pair is gone: ${JSON.stringify([one, two])}`)
    expect({ ...two, partner: b.id }, 'both records say the same').toEqual({ ...one, partner: b.id })
    expect(this.working().map((machine) => machine.id), 'who works').toEqual(one.on ? [one.home] : [])
    for (const machine of this.machines) expect(machine.disk.on, 'assistant.on').toBe(machine.process?.working)
  }
}

/** A disk that refuses nothing. */
function works(): Record<Refusal, number> {
  return { 'write the record': 0, 'write the settings': 0, 'read the record': 0, 'read the settings': 0, 'a listener': 0 }
}

/** Whether the Assistant may work on `machine` by its record. */
const belongs = ({ id, disk }: Machine): boolean => disk.record === null || disk.record.home === id

/** The promises under way have gone as far as they can. */
async function quiet(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
}

/** Numbers in [0, 1) from a seed (mulberry32). */
function randomOf(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** One made-up history of two Machines; `putBack`: files are put back from a copy too; `refusals`: the disks refuse too. */
async function history(seed: number, { putBack = false, refusals = false }: { putBack?: boolean; refusals?: boolean }): Promise<World & { rested: boolean }> {
  const random = randomOf(seed)
  const below = (count: number): number => Math.floor(random() * count)
  const world = new World(below(2) === 0 ? ['aaa', 'bbb'] : ['bbb', 'aaa'], { on: below(4) > 0 })
  const machine = (): Machine => world.machines[below(2) as 0 | 1]
  const restart = (): void => {
    for (const each of world.machines) if (each.process === null) world.start(each)
  }
  /** The steps, those that let a move come through more often than the others. */
  const steps: Record<string, () => void> = {
    connect: () => world.connect(below(2) as 0 | 1),
    'connect again': () => world.connect(below(2) as 0 | 1),
    disconnect: () => world.disconnect(),
    deliver: () => world.deliver(below(world.messages.length)),
    'deliver again': () => world.deliver(below(world.messages.length)),
    move: () => world.move(),
    'move again': () => world.move(),
    'turn on': () => world.click(machine(), true),
    'turn off': () => world.click(machine(), false),
    learn: () => world.learn(),
    'crash soon': () => void (machine().writesLeft = below(5)),
    crash: () => world.crash(machine()),
    restart,
    'restart again': restart,
    'the data came': () => world.sets.shift()?.finish(),
    'the data did not come': () => world.sets.shift()?.fail(),
    ...(refusals
      ? {
          'refuse once': () => void (machine().refuses[REFUSALS[below(REFUSALS.length)]!] = 1),
          'refuse once more': () => void (machine().refuses[REFUSALS[below(REFUSALS.length)]!] = 1),
          'refuse until it works again': () => void (machine().refuses[REFUSALS[below(REFUSALS.length)]!] = Infinity),
          'the disks work again': () => {
            for (const each of world.machines) each.refuses = works()
          },
          'time passes': () => world.pass(below(world.timers.length)),
        }
      : {}),
    ...(putBack
      ? {
          'put back': () => {
            const one = machine()
            world.crash(one)
            world.strict = false
            const old = structuredClone(one.past[below(one.past.length)]!)
            if (below(2) === 0) one.disk.record = old.record
            else one.disk = old
          },
        }
      : {}),
  }
  const names = Object.keys(steps)
  let rested = false
  const expectKept = (): void => {
    if (putBack) return
    expect(world.machines[0].disk.record?.on, 'on as the person left it').toBe(world.wanted)
    const home = world.machines.find((each) => each.disk.record?.home === each.id)
    expect(home?.disk.memory, 'nothing it learnt is lost').toBe(world.newest)
  }
  try {
    for (let step = 0; step < 60; step += 1) {
      const name = names[below(names.length)]!
      world.steps.push(name)
      steps[name]!()
      await quiet()
      world.check()
      if (world.wrong !== null) throw new Error(world.wrong)
    }
    // Connected as they are: no new connection, no restart and no change of the settings is needed.
    if (world.connected) {
      world.steps.push('go on')
      await world.goOn(below)
      world.expectSettled()
      expectKept()
      rested = true
    }
    world.steps.push('settle')
    await world.settle(below, below(2) as 0 | 1)
    world.expectSettled()
    expectKept()
  } catch (error) {
    throw new Error(`seed ${seed}${putBack ? ', files put back' : ''}: ${error instanceof Error ? error.message : String(error)}\n${world.steps.join(', ')}`, { cause: error })
  }
  return Object.assign(world, { rested })
}

describe('two Machines with one Assistant, made-up histories', () => {
  it('never two at work, and exactly one once connected while the Assistant is on: moves, broken links, crashes before any write, restarts', async () => {
    const seen = { arrivals: 0, on: 0, off: 0 }
    for (let seed = 1; seed <= 2000; seed += 1) {
      const world = await history(seed, {})
      seen.arrivals += world.arrivals
      seen[world.machines[0].disk.record?.on === true ? 'on' : 'off'] += 1
    }
    // The histories go somewhere: the Assistant moves, and both ends are met.
    expect(seen.arrivals).toBeGreaterThan(700)
    expect(Math.min(seen.on, seen.off)).toBeGreaterThan(300)
  })

  it('with files put back from a copy too, both agree and at most one works once connected', async () => {
    for (let seed = 1; seed <= 1500; seed += 1) await history(seed, { putBack: true, refusals: seed % 2 === 0 })
  })

  it('while a disk refuses, once or many times, no more than a stray one beside the home, until its retry; after it works again exactly one, over the same link', async () => {
    const seen = { arrivals: 0, rested: 0, refused: 0 }
    for (let seed = 1; seed <= 2500; seed += 1) {
      const world = await history(seed, { refusals: true })
      seen.arrivals += world.arrivals
      seen.rested += world.rested ? 1 : 0
      seen.refused += world.refused
    }
    expect(seen.arrivals).toBeGreaterThan(500)
    expect(seen.rested).toBeGreaterThan(500)
    expect(seen.refused).toBeGreaterThan(2500)
  })
})

describe('a record put back from a copy', () => {
  const orders = [
    { first: 0, pick: () => 0 },
    { first: 1, pick: () => 0 },
    { first: 0, pick: (count: number) => count - 1 },
    { first: 1, pick: (count: number) => count - 1 },
  ] as const

  it('any old file of either Machine, alone or with its settings: exactly one works after they connect, in any order of delivery', async () => {
    let cases = 0
    for (const ids of [['aaa', 'bbb'], ['bbb', 'aaa']] as const) {
      for (let moves = 0; moves <= 4; moves += 1) {
        for (const which of [0, 1] as const) {
          for (const alone of [true, false]) {
            for (const order of orders) {
              for (let age = 0; ; age += 1) {
                const world = new World(ids)
                await world.settle()
                for (let move = 0; move < moves; move += 1) {
                  world.move()
                  await world.settle()
                }
                const machine = world.machines[which]
                const old = machine.past[age]
                if (old === undefined) break
                world.crash(machine)
                world.strict = false
                if (alone) machine.disk.record = structuredClone(old.record)
                else machine.disk = structuredClone(old)
                await world.settle(order.pick, order.first)
                world.expectSettled()
                expect(world.working(), JSON.stringify({ ids, moves, which, alone, age })).toHaveLength(1)
                cases += 1
              }
            }
          }
        }
      }
    }
    expect(cases).toBeGreaterThan(100)
  })

  it('the same version with another home on each: the one with the greater id works, in any order of delivery', async () => {
    for (const ids of [['aaa', 'bbb'], ['bbb', 'aaa']] as const) {
      for (const crossed of [false, true]) {
        for (const order of orders) {
          const world = new World(ids)
          world.strict = false
          for (const machine of world.machines) {
            world.crash(machine)
            const partner = world.other(machine).id
            machine.disk = { record: { partner, home: crossed ? partner : machine.id, on: true, version: 5 }, on: !crossed, memory: 0 }
          }
          await world.settle(order.pick, order.first)
          world.expectSettled()
          expect(world.working().map((machine) => machine.id)).toEqual(['bbb'])
        }
      }
    }
  })
})

describe('a record that came', () => {
  const self = 'mac'
  const from = 'pc'
  const own: HomeRecord = { partner: 'pc', home: 'mac', on: true, version: 5 }
  /** As the other Machine keeps and sends it. */
  const sent = (change: Partial<HomeRecord>): HomeRecord => ({ partner: 'mac', home: 'mac', on: true, version: 5, ...change })
  const answer = (mine: HomeRecord | null, came: HomeRecord | null, sender = from) => answerTo(mine, came, { from: sender, self })

  it('1: without an own record it is not taken, whatever it says; the sender that holds a pair with this one hears that there is none', () => {
    expect(answer(null, sent({ version: 9 }))).toEqual({ do: 'reply' })
    expect(answer(null, sent({ partner: 'laptop', version: 9 }))).toEqual({ do: 'nothing' })
    expect(answer(null, null)).toEqual({ do: 'nothing' })
  })

  it('2: from a Machine that is not of the pair it is not taken, and its null ends nothing', () => {
    expect(answer(own, sent({ version: 9 }), 'laptop')).toEqual({ do: 'nothing' })
    expect(answer(own, null, 'laptop')).toEqual({ do: 'nothing' })
  })

  it('2: a record of the sender with a third Machine is not taken either', () => {
    expect(answer(own, sent({ partner: 'laptop', home: 'pc', version: 9 }))).toEqual({ do: 'nothing' })
    expect(answer(own, sent({ home: 'laptop', version: 9 }))).toEqual({ do: 'nothing' })
  })

  it('3: null from the other Machine of the pair ends it', () => {
    expect(answer(own, null)).toEqual({ do: 'end' })
  })

  it('4: a higher version is taken, with the sender as the partner', () => {
    expect(answer(own, sent({ home: 'pc', version: 6 }))).toEqual({ do: 'take', record: { partner: 'pc', home: 'pc', on: true, version: 6 } })
    expect(answer(own, sent({ home: 'pc', on: false, version: 6 }))).toMatchObject({ do: 'take', record: { on: false } })
  })

  it('5: a lower version is answered with the own record', () => {
    expect(answer(own, sent({ home: 'pc', version: 4 }))).toEqual({ do: 'reply' })
  })

  it('6: the same version with another home: the greater id is the home', () => {
    expect(answer(own, sent({ home: 'pc' }))).toMatchObject({ do: 'take', record: { home: 'pc' } })
    expect(answer({ ...own, home: 'pc' }, sent({ home: 'mac' }))).toEqual({ do: 'reply' })
  })

  it('6: but one that is off does not win over one that is on', () => {
    expect(answer(own, sent({ home: 'pc', on: false }))).toEqual({ do: 'reply' })
    expect(answer({ ...own, home: 'pc', on: false }, sent({ home: 'mac' }))).toMatchObject({ do: 'take', record: { home: 'mac', on: true } })
  })

  it('the same record again does nothing; the same version and home with another `on` is as the home says', () => {
    expect(answer(own, sent({}))).toEqual({ do: 'nothing' })
    expect(answer(own, sent({ on: false }))).toEqual({ do: 'reply' })
    expect(answer({ ...own, home: 'pc' }, sent({ home: 'pc', on: false }))).toMatchObject({ do: 'take', record: { on: false } })
  })

  it('without a pair, or from another Machine, nothing is written and nothing is turned', async () => {
    for (const record of [null, own]) {
      const writes: string[] = []
      const agreement = new HomeAgreement({
        store: { read: () => record, write: () => void writes.push('record') },
        works: () => true,
        setWorks: (on) => void writes.push(`on ${on}`),
        log: (message) => void writes.push(message),
      })
      agreement.start()
      agreement.linked({ self, isLinked: () => true, accepts: () => true, send: (id, said) => void writes.push(`${id}: ${JSON.stringify(said)}`), hasFullAccess: () => true })
      await agreement.receive(record === null ? 'pc' : 'laptop', sent({ home: 'pc', version: 9 }))
      await agreement.receive(record === null ? 'pc' : 'laptop', null)
      // The PC is in a pair of its own: it hears that there is none.
      expect(writes).toEqual(record === null ? ['pc: null'] : [])
      expect(agreement.record()).toEqual(record)
    }
  })
})

describe('the agreement of one Machine', () => {
  /** A Machine whose disk refuses what `refuse` names; `log` is what happened. */
  function machine(record: HomeRecord | NotMade | null, on: boolean, { linked = true, accepts = true, unread = false, takeSet }: { linked?: boolean; accepts?: boolean; unread?: boolean; takeSet?: () => Promise<void> } = {}) {
    const disk: { record: HomeRecord | NotMade | null; on: boolean } = { record, on }
    const refuse = new Set<'record' | 'settings' | 'read settings' | 'read record' | 'listener'>()
    /** The retries that are due, with their delay; more than one is wrong. */
    const timers: { ms: number; run(): void }[] = []
    const log: string[] = []
    const problems: string[] = []
    const agreement: HomeAgreement = new HomeAgreement({
      store: {
        read: () => {
          if (refuse.has('read record')) throw new Error('busy')
          return disk.record
        },
        write: (next) => {
          if (refuse.has('record')) throw new Error('no space')
          disk.record = next
          log.push(`record ${next === null ? 'gone' : 'offFor' in next ? `off for ${next.offFor}` : `${next.home} ${next.on} v${next.version}`}`)
        },
      },
      works: () => {
        if (refuse.has('read settings')) throw new Error('busy')
        return disk.on
      },
      setWorks: (next) => {
        if (disk.on === next) return
        if (refuse.has('settings')) throw new Error('no space')
        disk.on = next
        log.push(`works ${next}${agreement.arriving() ? ', arriving' : ''}`)
        agreement.settingsChanged()
        if (refuse.has('listener')) throw new Error('a listener failed')
      },
      later: (run, ms) => {
        const timer = { ms, run }
        timers.push(timer)
        return () => void timers.splice(timers.indexOf(timer), 1)
      },
      ...(takeSet === undefined ? {} : { takeSet: () => (log.push('the set'), takeSet()) }),
      log: (message) => void problems.push(message),
    })
    const start = (): void => agreement.start()
    if (!unread) start()
    else {
      refuse.add('read record')
      start()
    }
    /** The time of the retry comes; answers how long it was waited for. */
    const pass = async (): Promise<number> => {
      expect(timers).toHaveLength(1)
      const [timer] = timers.splice(0)
      timer!.run()
      await quiet()
      return timer!.ms
    }
    const link = {
      self: 'mac',
      isLinked: () => linked,
      accepts: () => accepts,
      send: (id: string, sent: HomeRecord | null) => void log.push(`to ${id}: ${sent === null ? 'null' : `${sent.home} ${sent.on} v${sent.version}`}`),
      hasFullAccess: () => true,
    }
    return { disk, refuse, log, problems, timers, pass, agreement, link: () => agreement.linked(link) }
  }
  const here: HomeRecord = { partner: 'pc', home: 'mac', on: true, version: 5 }
  const there: HomeRecord = { ...here, home: 'pc' }

  it('knows that the other Machine holds the record in force only by its word, and tells of it', async () => {
    const { agreement, link, disk } = machine(here, true)
    link()
    const heard: boolean[] = []
    agreement.onChange(() => void heard.push(agreement.agreed()))
    const says = (record: Partial<HomeRecord>): Promise<void> => agreement.receive('pc', { ...here, partner: 'mac', ...record })
    expect(agreement.agreed()).toBe(false)
    await says({})
    await says({})
    expect([agreement.agreed(), heard]).toEqual([true, [true]])
    // A turn of the switch: a new record, which the other Machine has yet to take.
    disk.on = false
    agreement.settingsChanged()
    expect([agreement.agreed(), heard]).toEqual([false, [true, false]])
    await says({ on: false, version: 6 })
    // One of before that was on its way for longer says nothing new.
    await says({})
    expect(agreement.agreed()).toBe(true)
    // Its record of a pair with a third Machine is none of this one's; without a pair there is nothing to agree on.
    disk.on = true
    agreement.settingsChanged()
    await says({ partner: 'laptop', version: 7 })
    expect(agreement.agreed()).toBe(false)
    await says({ version: 7 })
    expect(agreement.agreed()).toBe(true)
    // Off and on again: the record says the same but for its version.
    for (const on of [false, true]) {
      disk.on = on
      agreement.settingsChanged()
    }
    expect(agreement.agreed()).toBe(false)
    await says({ version: 9 })
    expect(agreement.agreed()).toBe(true)
    // A Machine of an earlier pair still sends its record of that one.
    await agreement.receive('laptop', { ...here, partner: 'mac', version: 20 })
    expect(agreement.agreed()).toBe(true)
    agreement.unlinked('pc')
    expect(agreement.agreed()).toBe(false)
  })

  it('hears the other Machine anew in the next pair with it, whose versions start again', async () => {
    const { agreement, link } = machine(here, true)
    link()
    const says = (version: number): Promise<void> => agreement.receive('pc', { ...here, partner: 'mac', version })
    await says(5)
    await agreement.receive('pc', null)
    // Sent before it heard that the pair is over.
    await says(5)
    expect([agreement.record(), agreement.agreed()]).toEqual([null, false])
    // `join` (ticket 05) makes a pair; its step here is this write.
    agreement['keep']({ ...here, version: 1 })
    expect(agreement.agreed()).toBe(false)
    await says(1)
    expect(agreement.agreed()).toBe(true)
  })

  it.each([
    ['its word alone', [1], true],
    ['an old word of the former pair, then its word', [5, 1], true],
    ['its word, then that it has no pair after all', [1, null], false],
  ])('the other Machine writes the record of a new pair first (ticket 05), before this one does: %s', async (_what, words, agreed) => {
    const { agreement, link } = machine(null, true)
    link()
    for (const version of words) await agreement.receive('pc', version === null ? null : { ...here, partner: 'mac', version })
    const heard: boolean[] = []
    agreement.onChange(() => void heard.push(agreement.agreed()))
    agreement['keep']({ ...here, version: 1 })
    agreement['settle']()
    // The other Machine has the same record, so it says nothing more.
    expect([agreement.agreed(), heard]).toEqual([agreed, [agreed]])
  })

  it('hears what the other Machine holds also when the own record could be read only later', async () => {
    const { agreement, link, refuse, pass } = machine(here, true, { unread: true })
    link()
    await agreement.receive('pc', { ...here, partner: 'mac' })
    expect(agreement.agreed()).toBe(false)
    refuse.clear()
    await pass()
    expect(agreement.agreed()).toBe(true)
  })

  it('a move away: the record, then the stop, and only then the other Machine hears', () => {
    const { agreement, link, log } = machine(here, true)
    link()
    agreement.handOver()
    expect(log).toEqual(['record pc true v6', 'works false', 'to pc: pc true v6'])
    expect(() => agreement.handOver()).toThrow('does not work on this Machine')
  })

  // worfy-assistant-home ticket 03: until then the section says that the Assistant is on its way.
  it('a move away is under way, over a restart too, until the other Machine says the same record; neither the message nor a record taken has the mark', async () => {
    const { agreement, link, disk } = machine(here, true, { accepts: false })
    link()
    agreement.handOver()
    expect(disk.record).toEqual({ ...there, version: 6, moving: true })
    const sent: unknown[] = []
    const after = machine(disk.record, false)
    followHomeLink(after.agreement, { machine: { id: 'mac' }, settings: { levelOf: () => 'all' }, linkedMachines: () => [], isLinked: () => true, accepts: () => true, registerMessage: () => undefined, sendMessage: (_id: string, _message: unknown, { record }: { record: unknown }) => void sent.push(record), on: () => undefined, off: () => undefined } as never)
    expect(after.agreement.record()?.moving).toBe(true)
    after.agreement.tell('pc')
    expect(sent).toEqual([{ partner: 'pc', home: 'pc', on: true, version: 6 }])
    const heard = vi.fn()
    after.agreement.onChange(heard)
    await after.agreement.receive('pc', { partner: 'mac', home: 'pc', on: true, version: 6 })
    expect([after.disk.record, after.agreement.record()]).toEqual([{ ...there, version: 6 }, { ...there, version: 6 }])
    expect(heard).toHaveBeenCalled()
    // The other Machine takes the record, not the mark, though a worfy sent it.
    const other = machine({ partner: 'mac', home: 'mac', on: true, version: 5 }, false)
    other.agreement.linked({ self: 'pc', isLinked: () => true, accepts: () => true, send: () => undefined, hasFullAccess: () => true })
    await other.agreement.receive('mac', { partner: 'pc', home: 'mac', on: false, version: 6, moving: true } as HomeRecord)
    expect(other.disk.record).toEqual({ partner: 'mac', home: 'mac', on: false, version: 6 })
  })

  it('a move here: what moves, then the start, and the record last', async () => {
    const { agreement, link, log } = machine(there, false, { takeSet: () => Promise.resolve() })
    link()
    await agreement.receive('pc', { partner: 'mac', home: 'mac', on: true, version: 6 })
    expect(log).toEqual(['the set', 'works true, arriving', 'record mac true v6', 'to pc: mac true v6'])
  })

  it('a move here of an Assistant that is off starts nothing', async () => {
    const { agreement, link, log } = machine(there, false)
    link()
    await agreement.receive('pc', { partner: 'mac', home: 'mac', on: false, version: 6 })
    expect(log).toEqual(['record mac false v6', 'to pc: mac false v6'])
  })

  it('what moves could not be brought: the record stays, and the next one that comes tries again', async () => {
    let tries = 0
    const { agreement, link, disk } = machine(there, false, { takeSet: () => (tries++ === 0 ? Promise.reject(new Error('unreachable')) : Promise.resolve()) })
    link()
    const move = { partner: 'mac', home: 'mac', on: true, version: 6 }
    await agreement.receive('pc', move)
    expect(disk).toEqual({ record: there, on: false })
    await agreement.receive('pc', move)
    expect(disk).toEqual({ record: { ...here, version: 6 }, on: true })
  })

  it('a record of another home stops the Assistant here, also when the link broke off right after it came', async () => {
    const { agreement, link, disk } = machine(here, true, { accepts: false })
    link()
    await agreement.receive('pc', { partner: 'mac', home: 'pc', on: true, version: 6 })
    expect(disk).toEqual({ record: { ...there, version: 6 }, on: false })
  })

  it('an old record is answered with the own one', async () => {
    const { agreement, link, log } = machine(here, true)
    link()
    await agreement.receive('pc', { partner: 'mac', home: 'pc', on: true, version: 4 })
    expect(log).toEqual(['to pc: mac true v5'])
  })

  it('records that come while a move waits for its data are taken after it, one at a time, the newest last', async () => {
    const given: (() => void)[] = []
    const { agreement, link, disk } = machine(there, false, { takeSet: () => new Promise((resolve) => given.push(resolve)) })
    link()
    const came = (change: Partial<HomeRecord>): Promise<void> => agreement.receive('pc', { partner: 'mac', home: 'mac', on: true, version: 6, ...change })
    const moved = came({})
    void came({})
    void came({ on: false, version: 7 })
    void came({})
    expect(given).toHaveLength(1)
    given[0]!()
    await moved
    expect(given).toHaveLength(1)
    expect(disk).toEqual({ record: { ...here, on: false, version: 7 }, on: false })
  })

  it('a pair that ends while the move waits for its data: nothing starts here', async () => {
    let came = (): void => undefined
    const { agreement, link, disk } = machine(there, false, { takeSet: () => new Promise((resolve) => (came = resolve)) })
    link()
    const moved = agreement.receive('pc', { partner: 'mac', home: 'mac', on: true, version: 6 })
    await agreement.receive('pc', null)
    came()
    await moved
    expect(disk).toEqual({ record: null, on: false })
  })

  it('the disk refuses the record of a move here: the Assistant is off again', async () => {
    const { agreement, link, disk, refuse, problems } = machine(there, false)
    link()
    refuse.add('record')
    await agreement.receive('pc', { partner: 'mac', home: 'mac', on: true, version: 6 })
    expect(disk).toEqual({ record: there, on: false })
    expect(problems).toHaveLength(1)
  })

  it('the disk refuses to turn it off in a move away: the other Machine is not told until it is off', () => {
    const { agreement, link, log, refuse } = machine(here, true)
    link()
    refuse.add('settings')
    expect(() => agreement.handOver()).toThrow('no space')
    agreement.tell('pc')
    expect(log).toEqual(['record pc true v6'])
    refuse.clear()
    agreement.tell('pc')
    expect(log).toEqual(['record pc true v6', 'works false', 'to pc: pc true v6'])
  })

  it('settings that cannot be read are no word of the person: no new record says «off», and nothing is sent', () => {
    const { agreement, link, disk, log, refuse } = machine(here, true)
    link()
    refuse.add('read settings')
    disk.on = false
    agreement.settingsChanged()
    agreement.tell('pc')
    expect(disk.record).toEqual(here)
    expect(log).toEqual([])
  })

  describe('what the disk refuses is tried again', () => {
    const move = { partner: 'mac', home: 'mac', on: true, version: 6 }

    it('the way back of a switch turned on at the other Machine', async () => {
      const { agreement, link, disk, log, refuse, timers, pass } = machine(there, false)
      link()
      refuse.add('settings')
      disk.on = true
      agreement.settingsChanged()
      expect(disk.on).toBe(true)
      refuse.clear()
      await pass()
      expect(log).toEqual(['works false', 'to pc: pc true v5'])
      expect(timers).toEqual([])
    })

    it('the stop of a move away, and the other Machine hears after it', async () => {
      const { agreement, link, log, refuse, pass } = machine(here, true)
      link()
      refuse.add('settings')
      expect(() => agreement.handOver()).toThrow('no space')
      refuse.clear()
      await pass()
      expect(log).toEqual(['record pc true v6', 'works false', 'to pc: pc true v6'])
    })

    it('a move away whose stop any later change of the settings brings: the other Machine hears of it', () => {
      const { agreement, link, log, refuse } = machine(here, true)
      link()
      refuse.add('settings')
      expect(() => agreement.handOver()).toThrow('no space')
      refuse.clear()
      agreement.settingsChanged()
      expect(log).toEqual(['record pc true v6', 'works false', 'to pc: pc true v6'])
    })

    it('a stop that is written while a listener of the settings throws: those who follow the pair hear, then the other Machine', async () => {
      const { agreement, link, log, refuse, pass } = machine(here, true)
      link()
      agreement.onChange(() => void log.push('heard'))
      refuse.add('listener')
      expect(() => agreement.handOver()).toThrow('a listener failed')
      expect(log).toEqual(['record pc true v6', 'works false'])
      refuse.clear()
      await pass()
      expect(log.slice(2)).toEqual(['heard', 'to pc: pc true v6'])
    })

    it('a move that is refused before the record is written did not happen: nothing is tried again', () => {
      const { agreement, link, disk, refuse, timers } = machine(here, true)
      link()
      refuse.add('record')
      expect(() => agreement.handOver()).toThrow('no space')
      expect(disk).toEqual({ record: here, on: true })
      expect(agreement.record()).toEqual(here)
      expect(timers).toEqual([])
    })

    it('the record of the person\'s click', async () => {
      const { agreement, link, disk, log, refuse, pass } = machine(here, true)
      link()
      refuse.add('record')
      disk.on = false
      agreement.settingsChanged()
      expect(agreement.record()).toEqual(here)
      refuse.clear()
      await pass()
      expect(log).toEqual(['record mac false v6', 'to pc: mac false v6'])
    })

    it('a record that stops the Assistant here, at either write', async () => {
      for (const what of ['record', 'settings'] as const) {
        const { agreement, link, disk, refuse, pass, timers } = machine(here, true)
        link()
        refuse.add(what)
        await agreement.receive('pc', { ...move, home: 'pc' })
        expect(disk.on).toBe(true)
        refuse.clear()
        await pass()
        expect(disk).toEqual({ record: { ...there, version: 6 }, on: false })
        expect(timers).toEqual([])
      }
    })

    it('a move here, at either write, or when what moves did not come', async () => {
      for (const what of ['record', 'settings', 'listener', 'set'] as const) {
        let given = what !== 'set'
        const { agreement, link, disk, refuse, pass } = machine(there, false, { takeSet: () => (given ? Promise.resolve() : Promise.reject(new Error('unreachable'))) })
        link()
        if (what !== 'set') refuse.add(what)
        await agreement.receive('pc', move)
        expect(disk.record).toEqual(there)
        refuse.clear()
        given = true
        await pass()
        expect(disk, what).toEqual({ record: { ...here, version: 6 }, on: true })
      }
    })

    it('a newer record that came meanwhile takes the place of the one that waits, an older one does not', async () => {
      const { agreement, link, disk, refuse, pass } = machine(there, false)
      link()
      refuse.add('record')
      await agreement.receive('pc', { ...move, version: 7 })
      await agreement.receive('pc', { ...move, on: false, version: 8 })
      await agreement.receive('pc', { ...move, version: 6 })
      refuse.clear()
      await pass()
      expect(disk).toEqual({ record: { ...here, on: false, version: 8 }, on: false })
    })

    it('of two that wait with one version the later counts, also after the one before them failed', async () => {
      const given: ((ok: boolean) => void)[] = []
      const { agreement, link, disk } = machine(there, false, { takeSet: () => new Promise((resolve, reject) => given.push((ok) => (ok ? resolve() : reject(new Error('unreachable'))))) })
      link()
      const moved = agreement.receive('pc', move)
      void agreement.receive('pc', { ...move, version: 7 })
      void agreement.receive('pc', { ...move, on: false, version: 7 })
      given[0]!(false)
      await quiet()
      // At once, not at the retry.
      expect(given).toHaveLength(2)
      given[1]!(true)
      await moved
      expect(disk).toEqual({ record: { ...here, on: false, version: 7 }, on: false })
    })

    it('one turned on here by hand stops before what moves is written, and before it starts anew', async () => {
      let given = (): void => undefined
      const { agreement, link, disk, log, refuse } = machine(there, false, { takeSet: () => new Promise((resolve) => (given = resolve)) })
      const clickRefused = (): void => {
        refuse.add('settings')
        disk.on = true
        agreement.settingsChanged()
        refuse.clear()
      }
      link()
      clickRefused()
      const moved = agreement.receive('pc', move)
      expect(log.filter((line) => !line.startsWith('to '))).toEqual(['works false', 'the set'])
      clickRefused()
      given()
      await moved
      expect(log.filter((line) => !line.startsWith('to '))).toEqual(['works false', 'the set', 'works false', 'works true, arriving', 'record mac true v6'])
    })

    it('a move that waits while the other Machine is away is dropped: its record comes again with it', async () => {
      let tries = 0
      const { agreement, link, timers, pass } = machine(there, false, { accepts: false, takeSet: () => (tries++, Promise.reject(new Error('unreachable'))) })
      link()
      await agreement.receive('pc', move)
      await pass()
      expect(tries).toBe(1)
      expect(timers).toEqual([])
    })

    it('a record that cannot be read is not «no pair»: the other Machine is not told null, and what it sent is taken later', async () => {
      const { agreement, link, disk, log, refuse, pass } = machine(here, true, { unread: true })
      link()
      agreement.tell('pc')
      await agreement.receive('pc', { ...move, home: 'pc' })
      expect(log).toEqual([])
      expect(disk.record).toEqual(here)
      // record() answers null here, as without a pair; what must not take it for that asks unread() too.
      expect([agreement.record(), agreement.unread()]).toEqual([null, true])
      refuse.clear()
      await pass()
      expect(agreement.unread()).toBe(false)
      expect(disk).toEqual({ record: { ...there, version: 6 }, on: false })
      expect(log).not.toContain('to pc: null')
    })

    it('the end of the pair that came while the record could not be read or removed', async () => {
      for (const what of ['read record', 'record'] as const) {
        const { agreement, link, disk, refuse, pass, timers } = machine(here, true, { unread: what === 'read record' })
        link()
        refuse.add(what)
        await agreement.receive('pc', null)
        expect(disk.record).toEqual(here)
        refuse.clear()
        await pass()
        expect(disk).toEqual({ record: null, on: true })
        expect(timers).toEqual([])
      }
    })

    it('one retry at a time, after a few seconds, then ever later up to a minute; at once again after it passed', async () => {
      const { agreement, link, disk, refuse, pass, timers } = machine(there, false)
      link()
      refuse.add('settings')
      disk.on = true
      agreement.settingsChanged()
      agreement.settingsChanged()
      agreement.tell('pc')
      const waited: number[] = []
      for (let turn = 0; turn < 7; turn += 1) waited.push(await pass())
      expect(waited).toEqual([3_000, 6_000, 12_000, 24_000, 48_000, 60_000, 60_000])
      expect([waited[0], waited.at(-1)]).toEqual([FIRST_RETRY_MS, LONGEST_RETRY_MS])
      refuse.clear()
      await pass()
      expect(timers).toEqual([])
      refuse.add('settings')
      disk.on = true
      agreement.settingsChanged()
      expect(await pass()).toBe(FIRST_RETRY_MS)
    })

    it('a move here is on its way from the word of the other Machine until it is in force, with the last failure; its retries wait up to five minutes', async () => {
      const failures: Error[] = []
      let given = false
      const { agreement, link, pass } = machine(there, false, { takeSet: () => (given ? Promise.resolve() : (failures.push(new Error(`failure ${failures.length + 1}`)), Promise.reject(failures.at(-1)!))) })
      link()
      expect(agreement.coming()).toBeNull()
      const heard: unknown[] = []
      agreement.onChange(() => void heard.push(agreement.coming()))
      await agreement.receive('pc', move)
      // On its way at once, then with the failure.
      expect(heard).toEqual([{ version: 6, problem: null }, { version: 6, problem: failures[0] }])
      const waited: number[] = []
      for (let turn = 0; turn < 8; turn += 1) waited.push(await pass())
      expect(waited).toEqual([3_000, 6_000, 12_000, 24_000, 48_000, 96_000, 192_000, LONGEST_MOVE_RETRY_MS])
      expect(agreement.coming()).toEqual({ version: 6, problem: failures.at(-1) })
      expect(new Set(failures).size).toBe(9)
      given = true
      await pass()
      expect([agreement.coming(), agreement.record()]).toEqual([null, { ...move, partner: 'pc' }])
    })

    it('a stop that the disk refused is tried within a minute, also while a move waits longer', async () => {
      const { agreement, link, disk, refuse, timers, pass } = machine(there, false, { takeSet: () => Promise.reject(new Error('unreachable')) })
      link()
      await agreement.receive('pc', move)
      for (let turn = 0; turn < 8; turn += 1) await pass()
      expect(timers.map((timer) => timer.ms)).toEqual([LONGEST_MOVE_RETRY_MS])
      refuse.add('settings')
      disk.on = true
      agreement.settingsChanged()
      expect(timers.map((timer) => timer.ms)).toEqual([LONGEST_RETRY_MS])
    })

    it('a move is off when the other Machine takes its word back, or the pair ends', async () => {
      const { agreement, link } = machine(there, false, { takeSet: () => Promise.reject(new Error('unreachable')) })
      link()
      await agreement.receive('pc', move)
      expect(agreement.coming()).not.toBeNull()
      await agreement.receive('pc', { ...move, home: 'pc', version: 7 })
      expect(agreement.coming()).toBeNull()
      await agreement.receive('pc', { ...move, version: 8 })
      await agreement.receive('pc', null)
      expect(agreement.coming()).toBeNull()
    })

    it('a Machine asked for a pair writes and says its record first: it is not told that there is none', async () => {
      const { agreement, link, log } = machine(null, true)
      link()
      agreement.asks('pc')
      await agreement.receive('pc', { ...here, partner: 'mac', version: 1 })
      expect(log).toEqual([])
      // Another Machine still is, and this one once it is asked no more.
      await agreement.receive('laptop', { ...here, partner: 'mac', version: 1 })
      agreement.asks(null)
      await agreement.receive('pc', { ...here, partner: 'mac', version: 1 })
      expect(log).toEqual(['to laptop: null', 'to pc: null'])
    })

    it('the access of the other Machine changed during a move away: it hears of the move again, and brings it on', () => {
      const { agreement, link, log } = machine({ ...there, moving: true }, false)
      link()
      agreement.accessChanged()
      expect(log).toEqual(['to pc: pc true v5'])
      const steady = machine(here, true)
      steady.link()
      steady.agreement.accessChanged()
      expect(steady.log).toEqual([])
    })

    it('no retry once the pair ended, nor once worfy quits', async () => {
      const ended = machine(there, false)
      ended.link()
      const quits = machine(there, false)
      quits.link()
      for (const { agreement, disk, refuse, timers } of [ended, quits]) {
        refuse.add('settings')
        disk.on = true
        agreement.settingsChanged()
        expect(timers).toHaveLength(1)
      }
      await ended.agreement.receive('pc', null)
      quits.agreement.stop()
      quits.agreement.settingsChanged()
      expect([ended.timers, quits.timers]).toEqual([[], []])
    })

    it('the data of a move that did not come after the pair ended is no reason for one', async () => {
      let fail = (): void => undefined
      const { agreement, link, timers } = machine(there, false, { takeSet: () => new Promise((_resolve, reject) => (fail = () => reject(new Error('unreachable')))) })
      link()
      const moved = agreement.receive('pc', move)
      await agreement.receive('pc', null)
      fail()
      await moved
      expect(timers).toEqual([])
    })

    it('nor is it, or its late coming, once the same two are a new pair: the move was of the old one', async () => {
      for (const came of [false, true]) {
        const ends: ((came: boolean) => void)[] = []
        const { agreement, link, disk, log, timers } = machine(there, false, { takeSet: () => new Promise((resolve, reject) => ends.push((well) => (well ? resolve() : reject(new Error('unreachable'))))) })
        link()
        const moved = agreement.receive('pc', move)
        await agreement.receive('pc', null)
        const begun = { partner: 'pc', home: 'pc', on: true, version: 1 }
        agreement.pairUp(begun)
        ends[0]!(came)
        await moved
        expect([disk, timers, log.filter((line) => line === 'the set')]).toEqual([{ record: begun, on: false }, [], ['the set']])
      }
    })
  })

  describe('a new pair', () => {
    const begun: HomeRecord = { partner: 'pc', home: 'mac', on: true, version: 1 }

    it('counts for both at once, though a late word of the other Machine, that it has none, came just before the record here', async () => {
      const { agreement, link, disk, log } = machine(null, true)
      link()
      const heard: boolean[] = []
      agreement.onChange(() => heard.push(agreement.agreed()))
      agreement.asks('pc')
      await agreement.receive('pc', { ...begun, partner: 'mac' })
      await agreement.receive('pc', null)
      agreement.pairUp(begun)
      expect([disk, agreement.agreed(), heard]).toEqual([{ record: begun, on: true }, true, [true]])
      expect(log).toEqual(['record mac true v1', 'to pc: mac true v1'])
    })

    it('turns the Assistant off where it does not work before the other Machine hears of the record', () => {
      const { agreement, link, disk, log } = machine(null, true)
      link()
      agreement.pairUp(there)
      expect(disk).toEqual({ record: there, on: false })
      expect(log).toEqual(['record pc true v5', 'works false', 'to pc: pc true v5'])
    })

    it('ends by the click of the person: the Assistant stays where it works, and the other Machine hears of it', () => {
      const { agreement, link, disk, log } = machine(here, true)
      link()
      agreement.separate()
      agreement.separate()
      expect([disk, log]).toEqual([{ record: null, on: true }, ['record gone', 'to pc: null']])
    })
  })

  // worfy-polish ticket 591.
  describe('a pair the other Machine did not make', () => {
    const asked: HomeRecord = { partner: 'pc', home: 'pc', on: true, version: 1, unconfirmed: true }

    it('says for whom the Assistant was turned off, also after a restart, until the person turns it on', async () => {
      const { agreement, link, disk, log, problems } = machine(null, true)
      link()
      agreement.pairUp(asked)
      expect([disk, agreement.offFor()]).toEqual([{ record: { ...asked, wasOn: true }, on: false }, null])
      const heard = vi.fn()
      agreement.onChange(heard)
      await agreement.receive('pc', null)
      expect([disk, agreement.record(), agreement.offFor()]).toEqual([{ record: { offFor: 'pc' }, on: false }, null, 'pc'])
      expect(heard).toHaveBeenCalled()

      const next = machine(disk.record, false)
      next.link()
      expect([next.agreement.record(), next.agreement.offFor(), next.disk.record]).toEqual([null, 'pc', { offFor: 'pc' }])
      // A setting of something else is no answer to it.
      next.agreement.settingsChanged()
      expect(next.agreement.offFor()).toBe('pc')
      next.disk.on = true
      const told = vi.fn()
      next.agreement.onChange(told)
      next.agreement.settingsChanged()
      expect([next.agreement.offFor(), next.disk, told.mock.calls.length]).toEqual([null, { record: null, on: true }, 1])
      expect([...log, ...next.log].filter((line) => line.startsWith('to pc'))).toEqual(['to pc: pc true v1', 'to pc: null'])
      expect([problems, next.problems]).toEqual([[], []])
    })

    it('says nothing when the Assistant was off before, and nothing of a pair that was made', async () => {
      const off = machine(null, false)
      off.link()
      off.agreement.pairUp(asked)
      await off.agreement.receive('pc', null)
      expect([off.disk.record, off.agreement.offFor()]).toEqual([null, null])

      const made = machine(null, true)
      made.link()
      made.agreement.pairUp(asked)
      await made.agreement.receive('pc', { partner: 'mac', home: 'pc', on: true, version: 1 })
      expect(made.disk.record).toEqual({ partner: 'pc', home: 'pc', on: true, version: 1 })
      await made.agreement.receive('pc', null)
      expect([made.disk.record, made.agreement.offFor()]).toEqual([null, null])
    })

    it('a second try that fails too does not forget the first; one that is made does', async () => {
      const { agreement, link, disk } = machine({ offFor: 'pc' }, false)
      link()
      agreement.pairUp(asked)
      expect(agreement.offFor()).toBeNull()
      agreement.pairUp({ ...asked, version: 2 })
      await agreement.receive('pc', null)
      expect(agreement.offFor()).toBe('pc')
      agreement.pairUp(asked)
      await agreement.receive('pc', { partner: 'mac', home: 'pc', on: true, version: 1 })
      agreement.separate()
      expect([disk.record, agreement.offFor()]).toEqual([null, null])
    })

    it('the other Machine is removed before it answered: the same', () => {
      const { agreement, link } = machine(null, true)
      link()
      agreement.pairUp(asked)
      agreement.unlinked('pc')
      expect(agreement.offFor()).toBe('pc')
    })
  })

  it('the note of what stayed here outlives a word of the other Machine, and goes when the Assistant comes', async () => {
    const left = { rules: ['rule-1'], cards: [], snoozes: [], duties: [], chosen: {}, items: [], ratings: [], starts: [] }
    const { agreement, link, disk } = machine(here, true)
    link()
    agreement.leaves(left)
    expect(disk.record).toEqual(here)
    agreement.handOver()
    agreement.leaves(left)
    expect(disk.record).toMatchObject({ home: 'pc', moving: true, left })
    // It holds the record; the person turns it off there.
    await agreement.receive('pc', { partner: 'mac', home: 'pc', on: true, version: 6 })
    expect(disk.record).toEqual({ ...here, home: 'pc', version: 6, left })
    await agreement.receive('pc', { partner: 'mac', home: 'pc', on: false, version: 7 })
    expect(disk.record).toEqual({ ...here, home: 'pc', on: false, version: 7, left })
    await agreement.receive('pc', { partner: 'mac', home: 'mac', on: false, version: 8 })
    expect(disk.record).toEqual({ ...here, on: false, version: 8 })
  })

  it('the file: one of a worfy from before the note is read as it is, and a note this one cannot read costs only itself', () => {
    expect(homeFileSchema.parse(there)).toEqual(there)
    expect(homeFileSchema.parse({ ...there, left: { rules: 'all' } })).toEqual(there)
    expect(homeFileSchema.parse({ offFor: 'pc' })).toEqual({ offFor: 'pc' })
    expect(homeFileSchema.safeParse({}).success).toBe(false)
  })

  it('at the start: a switch on where the Assistant does not work goes off; one turned at the home is a new record', () => {
    expect(machine(there, true).log).toEqual(['works false'])
    expect(machine(here, false).log).toEqual(['record mac false v6'])
    expect(machine(here, true).log).toEqual([])
    expect(machine(null, true).log).toEqual([])
  })

  it('the other Machine is no longer linked when the link starts: the pair is over, and the switch is the person\'s again', () => {
    const { disk, link, agreement } = machine(there, false, { linked: false })
    link()
    expect(disk.record).toBeNull()
    disk.on = true
    agreement.settingsChanged()
    expect(disk.on).toBe(true)
  })

  it('Remove of the other Machine ends the pair, of a third one does not', () => {
    const { disk, link, agreement } = machine(here, true)
    link()
    agreement.unlinked('laptop')
    expect(disk.record).toEqual(here)
    agreement.unlinked('pc')
    expect(disk).toEqual({ record: null, on: true })
  })
})
