// Where a pressed push leads (src/push/push.ts). That iOS gives the press to an app that was closed: uitests/simulator.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HomeAsk, HomeProjectShown } from '../../src/shared/home/read'
import { linkPing } from '../../src/shared/ipc/link'
import { type ComputerHome, createHome, type Homes } from '../src/data/home'
import { isTyped, noteTyped } from '../src/kit/typed'
import type { ComputerView } from '../src/link/computers'
import type { Transport } from '../src/link/transport'
import { createPresses, pageOf } from '../src/push/push'

const project = (id: string, asks: string[], asksMore = 0): HomeProjectShown => ({ id, name: id, path: `/home/user/${id}`, paused: false, at: 5, asks: asks.map((ask) => ({ id: ask }) as HomeAsk), asksMore, asksRead: true, counts: { review: 0, accept: 0, waits: 0 }, run: null, orchestrator: null, live: [], finished: [], results: [], next: [] })
const homes = (fresh: boolean, ...projects: HomeProjectShown[]): Homes => new Map([['studio', { projects, fresh, at: null, problem: '' } satisfies ComputerHome]])
const place = { computer: 'studio', project: 'lantern', ask: 'a1' }

describe('the page of a push', () => {
  it('is that of the thing as soon as a list has it, also an old one', () => {
    expect(pageOf(place, homes(true, project('lantern', ['a1'])), false)).toEqual(place)
    expect(pageOf(place, homes(false, project('lantern', ['a1'])), false)).toEqual(place)
  })

  it.each([true, false])('is not known while the list is an old one without it, or there is none (heard: %s)', (heard) => {
    expect(pageOf(place, homes(false, project('lantern', [])), heard)).toBeUndefined()
    expect(pageOf(place, homes(false), heard)).toBeUndefined()
    expect(pageOf(place, new Map(), heard)).toBeUndefined()
  })

  it('is not known from a list that lacks it until the computer was heard, however new the list seems', () => {
    for (const list of [project('lantern', ['a2']), project('lantern', ['a2'], 3), project('orchard', ['a1'])]) expect(pageOf(place, homes(true, list), false)).toBeUndefined()
  })

  it('is the same for a thing that was answered: that page says so', () => {
    expect(pageOf(place, homes(true, project('lantern', ['a2'])), true)).toEqual(place)
  })

  it('is the list of Projects for a Project that is gone, for no one thing, and where worfy left some out', () => {
    expect(pageOf(place, homes(true, project('orchard', ['a1'])), true)).toBeNull()
    expect(pageOf({ ...place, ask: null }, homes(true, project('lantern', ['a1'])), false)).toBeNull()
    expect(pageOf({ ...place, ask: null }, new Map(), false)).toBeNull()
    expect(pageOf(place, homes(true, project('lantern', ['a2'], 3)), true)).toBeNull()
  })
})

it('something is typed as long as one field of a page holds what the person wrote', () => {
  const [address, code] = [{}, {}]
  expect(isTyped()).toBe(false)
  noteTyped(address, '192.0.2.20')
  noteTyped(code, '1')
  noteTyped(code, '')
  expect(isTyped()).toBe(true)
  noteTyped(address, '')
  expect(isTyped()).toBe(false)
})

/** A phone whose pushes and lists the test holds. */
function stand() {
  let given: Record<string, string> | null = null
  let now: Homes = new Map()
  const [heard, changed] = [new Set<() => void>(), new Set<() => void>()]
  const opened: unknown[] = []
  const phone = { busy: false }
  const start = createPresses({
    alive: async () => undefined,
    busy: () => phone.busy,
    push: {
      take: async () => {
        const one = given
        given = null
        return one
      },
      addListener: (_name, listener) => {
        heard.add(listener)
        return { remove: () => heard.delete(listener) }
      },
    },
    home: {
      get: () => now,
      subscribe: (listener) => {
        changed.add(listener)
        return () => changed.delete(listener)
      },
    },
  })
  return Object.assign(phone, {
    opened,
    left: () => heard.size + changed.size,
    start: () => start((page) => opened.push(page)),
    press(one: Record<string, string>) {
      given = one
      for (const listener of heard) listener()
      return vi.advanceTimersByTimeAsync(0)
    },
    read(next: Homes) {
      now = next
      for (const listener of changed) listener()
    },
  })
}
const sent = { ...place, kind: 'answer' }

/** The same over the real lists of the app (data/home.ts), of one computer whose connection and answers the test gives by hand. */
async function phoneOf(...asks: Parameters<typeof project>[]) {
  let view: ComputerView = { id: 'studio', name: 'Studio Mac', state: 'on', slow: false, justLost: false, why: '', access: 'read', sleeping: false, lastSeen: 1, address: '', build: '1', nearby: false, epoch: 1 }
  const links = new Set<() => void>()
  const calls: { channel: string; answer(value?: object): Promise<unknown>; fail(): Promise<unknown> }[] = []
  const hears = new Set<(event: never) => void>()
  const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)
  const transport = {
    call: (_id: string, channel: { name: string }) =>
      new Promise((done, refuse) => {
        calls.push({ channel: channel.name, answer: (value) => (done(value), settle()), fail: () => (refuse(new Error('Studio Mac is not reachable')), settle()) })
      }),
    on: (_id: string, _channel: unknown, heard: (event: never) => void) => (hears.add(heard), () => hears.delete(heard)),
  } as unknown as Transport
  const store = createHome({
    computers: { get: () => ({ loaded: true, error: '', found: false, removed: [], forgotten: [], nearby: [], computers: [view] }), subscribe: (heard) => (links.add(heard), () => links.delete(heard)) },
    transport,
    wire: { read: async () => null, write: async () => undefined },
  })
  store.start()
  const list = (version: number, ...projects: Parameters<typeof project>[]) => ({ version, result: { ok: true, value: { projects: projects.map((one) => project(...one)) } } })
  const opened: unknown[] = []
  let given: Record<string, string> | null = null
  let press = (): void => undefined
  const stop = createPresses({
    home: store,
    alive: (computer) => transport.call(computer, linkPing, undefined),
    busy: () => false,
    push: {
      take: async () => {
        const one = given
        given = null
        return one
      },
      addListener: (_name, heard) => ((press = heard), { remove: () => undefined }),
    },
  })((page) => opened.push(page))
  await calls[0]!.answer(list(1, ...asks))
  return {
    opened,
    list,
    stop,
    link(next: Partial<ComputerView>) {
      view = { ...view, ...next }
      for (const heard of links) heard()
      return settle()
    },
    hear(event: object) {
      for (const heard of hears) heard(event as never)
      return settle()
    },
    press(one = sent) {
      given = one
      press()
      return settle()
    },
    /** The questions of a channel that were asked so far. */
    of: (channel: string) => calls.filter((call) => call.channel === channel),
  }
}

describe('a press', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('that opened the closed app shows the Projects, and the page of the thing once the list is there', async () => {
    const phone = stand()
    await phone.press(sent)
    expect(phone.opened).toEqual([])
    phone.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(phone.opened).toEqual([null])
    phone.read(homes(false, project('lantern', [])))
    expect(phone.opened).toEqual([null])
    phone.read(homes(true, project('lantern', ['a1'])))
    phone.read(homes(true, project('lantern', ['a1'])))
    expect(phone.opened).toEqual([null, place])
  })

  it('while the app is there does the same, and the last of two counts', async () => {
    const phone = stand()
    phone.start()
    await phone.press(sent)
    await phone.press({ ...sent, ask: 'a2' })
    phone.read(homes(true, project('lantern', ['a1', 'a2'])))
    expect(phone.opened).toEqual([null, null, { ...place, ask: 'a2' }])
  })

  it.each<Record<string, string>>([{}, { computer: 'studio' }, { ...sent, project: '' }, { ...sent, ask: '' }])('on a push that names no thing shows the Projects: %j', async (given) => {
    const phone = stand()
    phone.start()
    await phone.press(given)
    phone.read(homes(true, project('lantern', ['a1'])))
    expect(phone.opened).toEqual([null])
  })

  it('opens nothing more after a quarter of a minute: the person is elsewhere by then', async () => {
    const phone = stand()
    phone.start()
    await phone.press(sent)
    await vi.advanceTimersByTimeAsync(15_001)
    phone.read(homes(true, project('lantern', ['a1'])))
    expect(phone.opened).toEqual([null])
  })

  it('does not take the person from a page where something is typed, also when the thing is known', async () => {
    const phone = stand()
    phone.start()
    phone.busy = true
    phone.read(homes(true, project('lantern', ['a1'])))
    await phone.press(sent)
    phone.busy = false
    phone.read(homes(true, project('lantern', ['a1'])))
    await vi.advanceTimersByTimeAsync(0)
    expect(phone.opened).toEqual([])
    await phone.press(sent)
    expect(phone.opened).toEqual([null, place])
  })

  it('that is taken when nobody listens any more opens nothing', async () => {
    const phone = stand()
    const stop = phone.start()
    const taken = phone.press(sent)
    stop()
    await taken
    expect(phone.opened).toEqual([])
  })

  // iOS had stopped the app: the phone still takes the connection for one that lives, and its list for the newest.
  describe('right after the app is back', () => {
    it('is not judged by the list from before: the thing comes with the news the computer has kept', async () => {
      const phone = await phoneOf(['lantern', ['a2']])
      await phone.press()
      expect(phone.opened).toEqual([null])
      await phone.hear(phone.list(2, ['lantern', ['a2', 'a1']]))
      expect(phone.opened).toEqual([null, place])
      await phone.of('link.ping')[0]!.answer()
      expect(phone.opened).toEqual([null, place])
    })

    it.each<[string, Parameters<typeof project>[]]>([
      ['one worfy left out of a long list', [['lantern', ['a2'], 3]]],
      ['one of a Project the phone does not know yet', [['orchard', []]]],
      ['one of the first Project', []],
    ])('waits for %s', async (_what, before) => {
      const phone = await phoneOf(...before)
      await phone.press()
      await phone.hear(phone.list(2, ['lantern', ['a1']], ...before.filter(([id]) => id !== 'lantern')))
      expect(phone.opened).toEqual([null, place])
    })

    it('is judged by a connection that breaks off no more than by a list: the next one decides', async () => {
      const phone = await phoneOf(['lantern', ['a2']])
      await phone.press()
      await phone.link({ state: 'connecting', epoch: 2 })
      await phone.of('link.ping')[0]!.fail()
      await phone.link({ state: 'on' })
      expect(phone.opened).toEqual([null])
      await phone.of('home.watch')[1]!.answer(phone.list(1, ['lantern', ['a1', 'a2']]))
      expect(phone.opened).toEqual([null, place])
    })

    it('opens the page of a thing that was answered, once the computer has given a sign and the list still lacks it', async () => {
      const phone = await phoneOf(['lantern', ['a2']])
      await phone.press()
      expect(phone.of('link.ping')).toHaveLength(1)
      await phone.hear(phone.list(2, ['lantern', ['a2', 'a3']]))
      expect(phone.opened).toEqual([null])
      expect(phone.of('link.ping')).toHaveLength(1)
      await phone.of('link.ping')[0]!.answer()
      expect(phone.opened).toEqual([null, place])
    })

    it.each<[string, Parameters<typeof project>[]]>([
      ['a Project that is gone', [['orchard', []]]],
      ['a list worfy left some out of', [['lantern', ['a2'], 3]]],
    ])('stays on the Projects for %s, once the computer has given a sign', async (_what, now) => {
      const phone = await phoneOf(...now)
      await phone.press()
      await phone.of('link.ping')[0]!.answer()
      await phone.hear(phone.list(2, ['lantern', ['a1']]))
      expect(phone.opened).toEqual([null])
    })

    it('asks anew when the sign came over a list that is an old one by now', async () => {
      const phone = await phoneOf(['lantern', ['a2']])
      await phone.press()
      await phone.link({ state: 'connecting' })
      await phone.of('link.ping')[0]!.answer()
      expect(phone.opened).toEqual([null])
      await phone.link({ state: 'on' })
      expect(phone.of('link.ping')).toHaveLength(2)
      await phone.of('link.ping')[1]!.answer()
      expect(phone.opened).toEqual([null, place])
    })

    it('does not ask again and again a computer that refuses the sign', async () => {
      const phone = await phoneOf(['lantern', ['a2']])
      await phone.press()
      await phone.of('link.ping')[0]!.fail()
      expect(phone.of('link.ping')).toHaveLength(1)
      await phone.hear(phone.list(2, ['lantern', ['a3']]))
      expect(phone.of('link.ping')).toHaveLength(2)
    })

    it('asks once more when a new list was there before the refusal: nothing else would come', async () => {
      const phone = await phoneOf(['lantern', ['a2']])
      await phone.press()
      await phone.link({ state: 'connecting', epoch: 2 })
      await phone.link({ state: 'on' })
      await phone.of('home.watch')[1]!.answer(phone.list(1, ['lantern', ['a2']]))
      await phone.of('link.ping')[0]!.fail()
      expect(phone.of('link.ping')).toHaveLength(2)
      await phone.of('link.ping')[1]!.answer()
      expect(phone.opened).toEqual([null, place])
    })

    it('counts for the last of two presses: the sign asked for by the first says nothing about the second', async () => {
      const phone = await phoneOf(['lantern', ['a2']])
      await phone.press()
      await phone.press({ ...sent, ask: 'a3' })
      expect(phone.of('link.ping')).toHaveLength(2)
      await phone.of('link.ping')[0]!.answer()
      expect(phone.opened).toEqual([null, null])
      await phone.of('link.ping')[1]!.answer()
      expect(phone.opened).toEqual([null, null, { ...place, ask: 'a3' }])
    })

    it('opens nothing when the sign comes too late, or after the end', async () => {
      const late = await phoneOf(['lantern', ['a2']])
      await late.press()
      await vi.advanceTimersByTimeAsync(15_001)
      await late.of('link.ping')[0]!.answer()
      expect(late.opened).toEqual([null])
      const ended = await phoneOf(['lantern', ['a2']])
      await ended.press()
      ended.stop()
      await ended.of('link.ping')[0]!.answer()
      expect(ended.opened).toEqual([null])
    })
  })

  it('leaves no listener behind', async () => {
    const phone = stand()
    const stop = phone.start()
    await phone.press(sent)
    stop()
    phone.read(homes(true, project('lantern', ['a1'])))
    expect(phone.left()).toBe(0)
    expect(phone.opened).toEqual([null])
  })
})
