// Where a pressed push leads (src/push/push.ts). That iOS gives the press to an app that was closed: uitests/simulator.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HomeAsk, HomeProjectShown } from '../../src/shared/home/read'
import type { ComputerHome, Homes } from '../src/data/home'
import { createPresses, pageOf } from '../src/push/push'

const project = (id: string, asks: string[], asksMore = 0): HomeProjectShown => ({ id, name: id, path: `/home/user/${id}`, paused: false, at: 5, asks: asks.map((ask) => ({ id: ask }) as HomeAsk), asksMore, counts: { review: 0, accept: 0, waits: 0 }, run: null, orchestrator: null, live: [], finished: [], results: [], next: [] })
const homes = (fresh: boolean, ...projects: HomeProjectShown[]): Homes => new Map([['studio', { projects, fresh, at: null, problem: '' } satisfies ComputerHome]])
const place = { computer: 'studio', project: 'lantern', ask: 'a1' }

describe('the page of a push', () => {
  it('is that of the thing as soon as a list has it, also an old one', () => {
    expect(pageOf(place, homes(true, project('lantern', ['a1'])))).toEqual(place)
    expect(pageOf(place, homes(false, project('lantern', ['a1'])))).toEqual(place)
  })

  it('is not known while the list is an old one without it, or there is none', () => {
    expect(pageOf(place, homes(false, project('lantern', [])))).toBeUndefined()
    expect(pageOf(place, homes(false))).toBeUndefined()
    expect(pageOf(place, new Map())).toBeUndefined()
  })

  it('is the same for a thing that was answered: that page says so', () => {
    expect(pageOf(place, homes(true, project('lantern', ['a2'])))).toEqual(place)
  })

  it('is the list of Projects for a Project that is gone, for no one thing, and where worfy left some out', () => {
    expect(pageOf(place, homes(true, project('orchard', ['a1'])))).toBeNull()
    expect(pageOf({ ...place, ask: null }, homes(true, project('lantern', ['a1'])))).toBeNull()
    expect(pageOf({ ...place, ask: null }, new Map())).toBeNull()
    expect(pageOf(place, homes(true, project('lantern', ['a2'], 3)))).toBeNull()
  })
})

/** A phone whose pushes and lists the test holds. */
function stand() {
  let given: Record<string, string> | null = null
  let now: Homes = new Map()
  const [heard, changed] = [new Set<() => void>(), new Set<() => void>()]
  const opened: unknown[] = []
  const start = createPresses({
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
  return {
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
  }
}
const sent = { ...place, kind: 'answer' }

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
