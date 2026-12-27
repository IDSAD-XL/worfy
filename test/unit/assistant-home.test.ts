// Where one Assistant of two Linked machines works (worfy-assistant-home ticket 01; ADR-0129): the rules of a record that
// came (src/main/assistant/home/record.ts), and two Machines in memory over the agreement itself (agreement.ts). On the
// way in: moves, turns of the switch, links that break off, crashes before any write of a file, restarts, files put back
// from a copy, messages in any order. On the way out: never two Assistants at work, and exactly one once the two Machines
// are connected and the Assistant is on.
import { describe, expect, it } from 'vitest'
import { HomeAgreement } from '../../src/main/assistant/home/agreement'
import { answerTo, type HomeRecord } from '../../src/main/assistant/home/record'

/** The disk of a Machine: the record, `assistant.on`, and what the Assistant remembers, a number that grows as it works. */
interface Disk {
  record: HomeRecord | null
  on: boolean
  memory: number
}

/** worfy running on a Machine; a crash ends it, and nothing it still does reaches the disk or the link. */
interface Process {
  alive: boolean
  agreement: HomeAgreement
  /** Whether the Assistant works: what its switch has started. */
  working: boolean
}

interface Machine {
  id: string
  disk: Disk
  /** The disk as it was at each point of the past. */
  past: Disk[]
  process: Process | null
  /** How many more writes go through before the crash; null: none comes. */
  writesLeft: number | null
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
    return { id, disk, past: [structuredClone(disk)], process: null, writesLeft: null }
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
    if (this.last !== null && this.last !== machine) this.arrivals += 1
    this.last = machine
    if (!this.strict) return
    if (this.working().length > 1) this.wrong ??= 'TWO Assistants work'
    if (machine.disk.memory !== this.newest) this.wrong ??= `the Assistant of ${machine.id} started on memory ${machine.disk.memory} of ${this.newest}`
  }

  private setOn(machine: Machine, process: Process, on: boolean): void {
    if (!process.alive) throw new Error('worfy crashed')
    if (machine.disk.on === on) return
    this.write(machine, process, (disk) => void (disk.on = on))
    process.agreement.settingsChanged()
    this.follow(machine, process)
  }

  start(machine: Machine): void {
    const process: Process = {
      alive: true,
      working: false,
      agreement: new HomeAgreement({
        store: {
          read: () => structuredClone(machine.disk.record),
          write: (record) => this.write(machine, process, (disk) => void (disk.record = structuredClone(record))),
        },
        works: () => machine.disk.on,
        setWorks: (on) => this.setOn(machine, process, on),
        takeSet: (record) => this.takeSet(machine, process, record),
        log: () => undefined,
      }),
    }
    machine.process = process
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

  /** The person turns the switch of Settings → Assistant. */
  click(machine: Machine, on: boolean): void {
    const { process } = machine
    if (process === null) return
    const counts = machine.disk.record === null || machine.disk.record.home === machine.id
    try {
      this.setOn(machine, process, on)
    } catch (error) {
      if (process.alive) throw error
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
      if (process.alive) throw error
    }
  }

  /** The Assistant learns something where it works. */
  learn(): void {
    for (const machine of this.working()) {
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
    for (const machine of this.machines) {
      machine.writesLeft = null
      if (machine.process === null) this.start(machine)
    }
    this.connect(first)
    for (let step = 0; this.messages.length + this.sets.length > 0; step += 1) {
      if (step === 100) throw new Error('the two Machines never stop writing to each other')
      if (this.messages.length > 0) this.deliver(pick(this.messages.length))
      else this.sets.shift()?.finish()
      await quiet()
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

/** One made-up history of two Machines; `putBack`: files are put back from a copy too. */
async function history(seed: number, putBack: boolean): Promise<World> {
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
  try {
    for (let step = 0; step < 60; step += 1) {
      const name = names[below(names.length)]!
      world.steps.push(name)
      steps[name]!()
      await quiet()
      if (world.wrong !== null) throw new Error(world.wrong)
    }
    world.steps.push('settle')
    await world.settle(below, below(2) as 0 | 1)
    world.expectSettled()
    if (!putBack) {
      expect(world.machines[0].disk.record?.on, 'on as the person left it').toBe(world.wanted)
      const home = world.machines.find((each) => each.disk.record?.home === each.id)
      expect(home?.disk.memory, 'nothing it learnt is lost').toBe(world.newest)
    }
  } catch (error) {
    throw new Error(`seed ${seed}${putBack ? ', files put back' : ''}: ${error instanceof Error ? error.message : String(error)}\n${world.steps.join(', ')}`, { cause: error })
  }
  return world
}

describe('two Machines with one Assistant, made-up histories', () => {
  it('never two at work, and exactly one once connected while the Assistant is on: moves, broken links, crashes before any write, restarts', async () => {
    const seen = { arrivals: 0, on: 0, off: 0 }
    for (let seed = 1; seed <= 3000; seed += 1) {
      const world = await history(seed, false)
      seen.arrivals += world.arrivals
      seen[world.machines[0].disk.record?.on === true ? 'on' : 'off'] += 1
    }
    // The histories go somewhere: the Assistant moves, and both ends are met.
    expect(seen.arrivals).toBeGreaterThan(1000)
    expect(Math.min(seen.on, seen.off)).toBeGreaterThan(500)
  })

  it('with files put back from a copy too, both agree and at most one works once connected', async () => {
    for (let seed = 1; seed <= 2000; seed += 1) await history(seed, true)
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

  it('1: without an own record it is not taken, whatever it says', () => {
    expect(answer(null, sent({ version: 9 }))).toEqual({ do: 'nothing' })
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
      agreement.linked({ self, isLinked: () => true, accepts: () => true, send: () => void writes.push('sent'), hasFullAccess: () => true })
      await agreement.receive(record === null ? 'pc' : 'laptop', sent({ home: 'pc', version: 9 }))
      await agreement.receive(record === null ? 'pc' : 'laptop', null)
      expect(writes).toEqual([])
      expect(agreement.record()).toEqual(record)
    }
  })
})

describe('the agreement of one Machine', () => {
  /** A Machine whose disk refuses what `refuse` names; `log` is what happened. */
  function machine(record: HomeRecord | null, on: boolean, { linked = true, accepts = true, takeSet }: { linked?: boolean; accepts?: boolean; takeSet?: () => Promise<void> } = {}) {
    const disk = { record, on }
    const refuse = new Set<'record' | 'settings' | 'read settings'>()
    const log: string[] = []
    const problems: string[] = []
    const agreement: HomeAgreement = new HomeAgreement({
      store: {
        read: () => disk.record,
        write: (next) => {
          if (refuse.has('record')) throw new Error('no space')
          disk.record = next
          log.push(`record ${next === null ? 'gone' : `${next.home} ${next.on} v${next.version}`}`)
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
      },
      ...(takeSet === undefined ? {} : { takeSet: () => (log.push('the set'), takeSet()) }),
      log: (message) => void problems.push(message),
    })
    agreement.start()
    const link = {
      self: 'mac',
      isLinked: () => linked,
      accepts: () => accepts,
      send: (id: string, sent: HomeRecord | null) => void log.push(`to ${id}: ${sent === null ? 'null' : `${sent.home} ${sent.on} v${sent.version}`}`),
      hasFullAccess: () => true,
    }
    return { disk, refuse, log, problems, agreement, link: () => agreement.linked(link) }
  }
  const here: HomeRecord = { partner: 'pc', home: 'mac', on: true, version: 5 }
  const there: HomeRecord = { ...here, home: 'pc' }

  it('a move away: the record, then the stop, and only then the other Machine hears', () => {
    const { agreement, link, log } = machine(here, true)
    link()
    agreement.handOver()
    expect(log).toEqual(['record pc true v6', 'works false', 'to pc: pc true v6'])
    expect(() => agreement.handOver()).toThrow('does not work on this Machine')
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
