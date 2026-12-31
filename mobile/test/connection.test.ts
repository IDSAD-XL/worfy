// When a connection ends and when it does not: a computer that falls silent, a call nobody answers, a long answer over a slow
// network, an app that was in the background. The clock is that of the test.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDemo, DEMO_CODE } from '../src/demo/computer'
import { createComputers, NotConnected } from '../src/link/computers'
import { Connection, Unanswered, WAITS } from '../src/link/connection'
import { pair, WRONG_CODE } from '../src/link/pairing'
import type { Heard, Socket } from '../src/link/sockets'
import type { Wire } from '../src/link/wire'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** A connection to a computer that does what the test says. */
function stand() {
  const sent: { t: string; id?: number; result?: unknown }[] = []
  const closed: number[] = []
  const ended: string[] = []
  const told: unknown[] = []
  const at = { pings: 0, pongs: true }
  let heard: Heard | undefined
  const socket: Socket = {
    opened: Promise.resolve({ how: 'open', fingerprint: '' }),
    listen: (to) => (heard = to),
    send: (text) => sent.push(JSON.parse(text) as { t: string }),
    ping() {
      at.pings++
      if (at.pongs) heard?.sign(false)
    },
    close: (code = 1000) => closed.push(code),
  }
  const link = new Connection(socket, WAITS, { message: (name, payload) => told.push([name, payload]), event: (event) => told.push(event), ended: (_code, why) => ended.push(why) })
  link.listen()
  const computer = {
    says: (frame: unknown) => heard?.message(typeof frame === 'string' ? frame : JSON.stringify(frame)),
    part: () => heard?.sign(true),
    ends: (code: number | null) => heard?.closed(code, 'The connection broke off'),
  }
  const failure = (call: Promise<unknown>): Promise<Unanswered> => call.then(() => new Unanswered('answered', false), (error: unknown) => error as Unanswered)
  return { link, computer, sent, closed, ended, told, at, failure }
}

const SILENT = 'The computer does not answer any more'

describe('a silent computer', () => {
  it('ends the connection a while after the first ping without an answer, and every call with it', async () => {
    const { link, closed, ended, at, failure } = stand()
    at.pongs = false
    await vi.advanceTimersByTimeAsync(WAITS.pause)
    const call = failure(link.call('projects.list', undefined))
    await vi.advanceTimersByTimeAsync(WAITS.pong - 1)
    expect([at.pings, ended]).toEqual([1, []])
    await vi.advanceTimersByTimeAsync(1)
    expect(ended).toEqual([SILENT])
    expect(closed).toEqual([1001])
    expect(await call).toMatchObject({ message: SILENT, ended: true })
    expect(await failure(link.call('link.ping', undefined))).toMatchObject({ ended: true })
    // Nothing is left that would ask or end it again.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends it also when it falls silent later, and not while it answers', async () => {
    const { ended, at } = stand()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(ended).toEqual([])
    expect(at.pings).toBeGreaterThan(15)
    at.pongs = false
    await vi.advanceTimersByTimeAsync(WAITS.pause + 2 * WAITS.pong)
    expect(ended).toEqual([SILENT])
  })

  it('is noticed soon when the app comes back to the front', async () => {
    const { link, ended, at } = stand()
    link.check(WAITS.front)
    expect(at.pings).toBe(1)
    await vi.advanceTimersByTimeAsync(WAITS.front)
    expect(ended).toEqual([])
    at.pongs = false
    link.check(WAITS.front)
    await vi.advanceTimersByTimeAsync(WAITS.front)
    expect(ended).toEqual([SILENT])
  })
})

describe('a call without an answer', () => {
  it('fails alone while the computer is there: the other calls and the events go on', async () => {
    const { link, computer, ended, told, failure } = stand()
    const lost = failure(link.call('slow.one', undefined))
    await vi.advanceTimersByTimeAsync(WAITS.answer - 1_000)
    const other = link.call('link.ping', undefined)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await lost).toMatchObject({ message: 'The computer did not answer in 30 s', ended: false })
    computer.says({ t: 'result', id: 2, result: { ok: true, value: 'here' } })
    expect(await other).toEqual({ ok: true, value: 'here' })
    // The late answer of the first says nothing to anybody.
    computer.says({ t: 'result', id: 1, result: { ok: true } })
    computer.says({ t: 'event', channel: 'a.told', payload: 1 })
    expect(told).toEqual([{ t: 'event', channel: 'a.told', payload: 1 }])
    expect(ended).toEqual([])
  })

  it('does not fail while a long answer is on its way over a slow network, and neither does the connection', async () => {
    const { link, computer, ended, at, failure } = stand()
    // The pong stands behind the answer.
    at.pongs = false
    const call = link.call('session.history', undefined)
    const settled = vi.fn()
    void failure(call).then(settled)
    for (let second = 0; second < 90; second++) {
      await vi.advanceTimersByTimeAsync(1_000)
      computer.part()
    }
    expect(settled).not.toHaveBeenCalled()
    expect(ended).toEqual([])
    computer.says({ t: 'result', id: 1, result: { ok: true, value: 'long' } })
    expect(await call).toEqual({ ok: true, value: 'long' })
  })
})

describe('an app that was in the background', () => {
  it('does not take its own sleep for the silence of the computer', async () => {
    const { link, computer, ended, at, failure } = stand()
    at.pongs = false
    const call = link.call('projects.list', undefined)
    const settled = vi.fn()
    void failure(call).then(settled)
    await vi.advanceTimersByTimeAsync(WAITS.pause + 1_000)
    expect(at.pings).toBe(1)
    // iOS stops the app for an hour: the clock goes on, the timers do not, and then all are late.
    vi.setSystemTime(Date.now() + 3_600_000)
    await vi.advanceTimersByTimeAsync(WAITS.pong)
    expect(ended).toEqual([])
    expect(settled).not.toHaveBeenCalled()
    computer.says({ t: 'result', id: 1, result: { ok: true } })
    expect(await call).toEqual({ ok: true })
  })
})

describe('frames', () => {
  it('ends with one that is no JSON, leaves out a kind it does not know, and answers no calls', () => {
    const { computer, closed, ended, sent, told } = stand()
    computer.says({ t: 'later', name: 'x' })
    computer.says({ t: 'call', id: 7, channel: 'projects.list' })
    expect(sent).toEqual([{ t: 'result', id: 7, result: { ok: false, error: 'a phone answers no calls' } }])
    computer.says({ t: 'msg', name: 'awake', payload: {} })
    expect(told).toEqual([['awake', {}]])
    computer.says('{')
    expect([closed, ended]).toEqual([[1002], ['The computer sent something this app cannot read']])
    computer.says({ t: 'msg', name: 'awake', payload: {} })
    expect(told).toHaveLength(1)
  })
})

describe('a pairing', () => {
  const phone = { id: '99999999-9999-4999-8999-999999999999', name: 'iPhone', fingerprint: '99'.repeat(32) }
  const typed = '192.0.2.20:51234'
  const given = (socket: Partial<Socket>) => {
    const closed: number[] = []
    const dial = (): Socket => ({ opened: Promise.resolve({ how: 'open', fingerprint: '11'.repeat(32) }), listen: () => undefined, send: () => undefined, ping: () => undefined, close: (code = 1000) => closed.push(code), ...socket })
    return { closed, with: { wire: createDemo(), dial, phone, build: '1', within: WAITS.open, step: WAITS.step } }
  }

  it('with a silent computer ends after its step, and the computer hears that it failed', async () => {
    const { closed, with: it_ } = given({})
    const store = vi.fn()
    const said = pair(it_, typed, DEMO_CODE, store).catch((error: Error) => error.message)
    await vi.advanceTimersByTimeAsync(WAITS.step - 1)
    expect(closed).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(await said).toBe('The computer did not answer in 15 s. Nothing was linked')
    expect(closed).toEqual([4001])
    expect(store).not.toHaveBeenCalled()
  })

  it('with somebody who does not know the code sends them neither its name nor a token', async () => {
    const sent: string[] = []
    let heard: Heard | undefined
    const { closed, with: it_ } = given({
      listen: (to) => (heard = to),
      send(text) {
        sent.push(text)
        const { pA } = JSON.parse(text) as { pA?: string }
        // The phone's own share is a point of the curve, and nobody who knows the code confirms it.
        if (pA !== undefined) heard?.message(JSON.stringify({ t: 'pake2', pB: pA, cB: btoa('0'.repeat(32)) }))
      },
    })
    await expect(pair(it_, typed, DEMO_CODE, vi.fn())).rejects.toThrow(WRONG_CODE)
    expect(closed).toEqual([4001])
    expect(sent.map((text) => (JSON.parse(text) as { t: string }).t)).toEqual(['pake1'])
  })
})

describe('the app comes to the front', () => {
  it('asks for a sign of life at once, and does not say "Connected" for longer than the limit', async () => {
    const pings: number[] = []
    const demo = createDemo('1')
    let silent = false
    const wire: Wire = {
      ...demo,
      ping(socket) {
        pings.push(Date.now())
        if (!silent) demo.ping(socket)
      },
      // After the change of the network the computer cannot be reached at the old address at all.
      open: (socket, to) => (silent ? new Promise(() => undefined) : demo.open(socket, to)),
    }
    const computers = createComputers(wire, { build: '1' })
    computers.front(true)
    await computers.start()
    await vi.advanceTimersByTimeAsync(100)
    const state = () => computers.get().computers[0]?.state
    expect(state()).toBe('on')
    computers.front(false)
    silent = true
    computers.front(true)
    expect(pings).toEqual([Date.now()])
    await vi.advanceTimersByTimeAsync(WAITS.front)
    expect(state()).toBe('connecting')
    expect(computers.get().computers[0]?.slow).toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(computers.get().computers[0]?.slow).toBe(true)
    computers.front(false)
  })

  it('looks for a computer again at once, and not while it is away from the front', async () => {
    const demo = createDemo('away')
    const dials: number[] = []
    const computers = createComputers({ ...demo, open: (socket, to) => (dials.push(socket), demo.open(socket, to)) }, { build: '1' })
    computers.front(true)
    await computers.start()
    await vi.advanceTimersByTimeAsync(5_000)
    computers.front(false)
    const before = dials.length
    expect(before).toBeGreaterThan(4)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(dials).toHaveLength(before)
    computers.front(true)
    expect(dials).toHaveLength(before + 2)
    computers.front(false)
  })
})

describe('a computer that opens the connection and never says who it is', () => {
  it('is not reachable, and a call does not wait for it without end', async () => {
    const demo = createDemo('1')
    let mute = true
    const wire: Wire = {
      ...demo,
      addListener: (event, heard) => demo.addListener(event, event === 'message' ? (((given: never) => (mute ? undefined : (heard as (given: never) => void)(given))) as typeof heard) : heard),
    }
    const computers = createComputers(wire, { build: '1' })
    computers.front(true)
    await computers.start()
    await vi.advanceTimersByTimeAsync(100)
    const { id } = computers.get().computers[0] as { id: string }
    const call = computers.call(id, 'link.ping', undefined, true).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(WAITS.open)
    expect(await call).toBeInstanceOf(NotConnected)
    expect(computers.get().computers[0]?.state).toBe('away')
    mute = false
    await vi.advanceTimersByTimeAsync(WAITS.longest)
    expect(computers.get().computers[0]?.state).toBe('on')
    computers.front(false)
  })
})

describe('an event', () => {
  it('that comes a second time, or of a stream that is over, is not heard', async () => {
    const demo = createDemo('1')
    let computer: (text: string) => void = () => undefined
    let stream = ''
    const wire: Wire = {
      ...demo,
      addListener(event, heard) {
        if (event !== 'message') return demo.addListener(event, heard)
        const hears = (given: { socket: number; text: string }): void => {
          const frame = JSON.parse(given.text) as { name?: string; payload?: { stream: string } }
          if (frame.name === 'hello') stream = frame.payload?.stream ?? ''
          ;(heard as typeof hears)(given)
          computer = (text) => (heard as typeof hears)({ socket: given.socket, text })
        }
        return demo.addListener('message', hears)
      },
    }
    const computers = createComputers(wire, { build: '1' })
    computers.front(true)
    await computers.start()
    await vi.advanceTimersByTimeAsync(100)
    const heard: unknown[] = []
    computers.hear(computers.get().computers[0]?.id ?? '', 'x', (payload) => heard.push(payload))
    const says = (payload: string, n: number, s = stream): void => computer(JSON.stringify({ t: 'event', channel: 'x', payload, s, n }))
    says('one', 1)
    says('two', 2)
    says('one again', 1)
    says('two again', 2)
    says('of the old stream', 9, 'old')
    says('three', 3)
    expect(heard).toEqual(['one', 'two', 'three'])
    computers.front(false)
  })
})
