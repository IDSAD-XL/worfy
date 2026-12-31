// When a connection ends and when it does not: a computer that falls silent, a call nobody answers, a long answer over a slow
// network, an app that was in the background. The clock is that of the test.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDemo, DEMO_CODE } from '../src/demo/computer'
import { type ComputerView, createComputers, NotConnected } from '../src/link/computers'
import { Connection, Unanswered, WAITS } from '../src/link/connection'
import { pair, WRONG_CODE } from '../src/link/pairing'
import type { Heard, Socket } from '../src/link/sockets'
import type { Wire, WireEvents } from '../src/link/wire'
import { wordsFor } from '../src/link/words'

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
    // The person has waited for the pong already: nothing stays as it was for two seconds more.
    expect(wordsFor(computers.get().computers[0] as ComputerView).short).toBe('Connecting\u2026')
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

/** The app beside a made-up computer it is connected with, and what the test makes that computer do. */
async function beside(change: (demo: Wire) => Partial<Wire> = () => ({})) {
  const demo = createDemo('1')
  const at = { socket: 0, stream: '' }
  type Tell = { [E in 'message' | 'closed' | 'nearby']: WireEvents[E] }
  const heard: Partial<Tell> = {}
  const wire: Wire = {
    ...demo,
    addListener(event, listener) {
      if (event === 'closed') heard.closed = listener as WireEvents['closed']
      if (event === 'nearby') heard.nearby = listener as WireEvents['nearby']
      if (event !== 'message') return demo.addListener(event, listener)
      heard.message = listener as WireEvents['message']
      return demo.addListener('message', (given) => {
        const frame = JSON.parse(given.text) as { name?: string; payload?: { stream: string } }
        if (frame.name === 'hello') Object.assign(at, { socket: given.socket, stream: frame.payload?.stream })
        heard.message?.(given)
      })
    },
    ...change(demo),
  }
  const computers = createComputers(wire, { build: '1' })
  const tell = heard as Tell
  computers.front(true)
  await computers.start()
  await vi.advanceTimersByTimeAsync(100)
  const view = () => computers.get().computers[0] as ComputerView
  expect(view().state).toBe('on')
  return {
    computers,
    view,
    says: (frame: object): void => tell.message({ socket: at.socket, text: JSON.stringify(frame) }),
    event: (payload: string, n: number, s = at.stream): void => tell.message({ socket: at.socket, text: JSON.stringify({ t: 'event', channel: 'x', payload, s, n }) }),
    breaks: (): void => tell.closed({ socket: at.socket, code: null, why: '' }),
    sees: (addresses: string[]): void => tell.nearby({ computers: addresses.map((address) => ({ id: view().id, name: 'Studio Mac', address, protocol: 3 })) }),
  }
}

describe('an event', () => {
  it('that comes a second time, or of a stream that is over, is not heard', async () => {
    const { computers, view, event } = await beside()
    const heard: unknown[] = []
    computers.hear(view().id, 'x', (payload) => heard.push(payload))
    event('one', 1)
    event('two', 2)
    event('one again', 1)
    event('two again', 2)
    event('of the old stream', 9, 'old')
    event('three', 3)
    expect(heard).toEqual(['one', 'two', 'three'])
    computers.front(false)
  })

  it('reaches every screen when one of them fails on it, and the log has nothing of what it says', async () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { computers, view, event } = await beside()
    const heard: unknown[] = []
    computers.hear(view().id, 'x', (payload) => {
      throw new RangeError(`cannot draw ${String(payload)}`)
    })
    computers.hear(view().id, 'x', (payload) => heard.push(payload))
    const stop = computers.subscribe(() => {
      throw new Error('a page')
    })
    event('secret words', 1)
    event('more', 2)
    computers.browse()()
    stop()
    expect(heard).toEqual(['secret words', 'more'])
    expect(view().state).toBe('on')
    expect(log.mock.calls.flat()).toContain('A screen failed on x: RangeError')
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret')
    log.mockRestore()
    computers.front(false)
  })
})

describe('the access a computer names', () => {
  it.each([
    [{ on: true }, 'all'],
    [{ on: true, level: 'read' }, 'read'],
    // A later worfy may have a level this app does not know: the phone then takes itself for one that may only look.
    [{ on: true, level: 'guest' }, 'read'],
    [{ on: false, level: 'guest' }, 'off'],
    [{ on: false }, 'off'],
  ])('%j is %s', async (payload, access) => {
    const { computers, view, says } = await beside()
    says({ t: 'msg', name: 'projects-access', payload })
    expect(view().access).toBe(access)
    computers.front(false)
  })
})

describe('a connection that broke off', () => {
  /**
   * No connection is taken while `at.gone`; `at.mute`: the computer is there and answers no call. With `at.says` it goes on with the
   * stream after a drop, so `epoch` stays; without, it does not.
   */
  function moody() {
    const at: { gone: boolean; mute: boolean; calls: number; says?: (frame: object) => void } = { gone: false, mute: false, calls: 0 }
    const change = (demo: Wire): Partial<Wire> => ({
      open: (socket, to) => (at.gone ? Promise.resolve({ how: 'unreachable', why: '' }) : demo.open(socket, to)),
      send(socket, text) {
        const { t, channel, id } = JSON.parse(text) as { t: string; channel?: string; id?: number }
        const { says } = at
        if (channel === 'link.continue' && says !== undefined) return queueMicrotask(() => says({ t: 'result', id, result: { ok: true, value: true } }))
        const reads = t === 'call' && channel === 'link.ping'
        if (reads) at.calls++
        if (!reads || !at.mute) demo.send(socket, text)
      },
    })
    return { at, change }
  }

  it('changes nothing for the person for two seconds, and then the phone says that it connects', async () => {
    const { at, change } = moody()
    const { computers, view, breaks } = await beside(change)
    at.gone = true
    breaks()
    expect(view().state).toBe('connecting')
    expect(wordsFor(view()).short).toBe('Connected')
    await vi.advanceTimersByTimeAsync(1_999)
    expect(wordsFor(view()).short).toBe('Connected')
    await vi.advanceTimersByTimeAsync(1)
    expect(wordsFor(view()).short).toBe('Connecting\u2026')
    // "Try again" is answered at once.
    await vi.advanceTimersByTimeAsync(WAITS.short)
    expect(view().state).toBe('away')
    computers.again(view().id)
    expect(wordsFor(view()).short).toBe('Connecting\u2026')
    computers.front(false)
  })

  it('is over after its ten seconds, also when the clock of the phone is set back meanwhile', async () => {
    const { at, change } = moody()
    const { computers, view, breaks } = await beside(change)
    at.gone = true
    breaks()
    vi.setSystemTime(Date.now() - 3_600_000)
    const call = computers.call(view().id, 'link.ping', undefined, true).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(WAITS.short - 1)
    expect(view().state).toBe('connecting')
    await vi.advanceTimersByTimeAsync(1)
    expect(view().state).toBe('away')
    expect(await call).toBeInstanceOf(NotConnected)
    computers.front(false)
  })

  it('has a reading call asked again as often as it breaks off, until there is an answer', async () => {
    const { at, change } = moody()
    const { computers, view, breaks, says } = await beside(change)
    Object.assign(at, { mute: true, says })
    const { epoch } = view()
    const read = computers.call(view().id, 'link.ping', undefined, true)
    const write = computers.call(view().id, 'link.ping', undefined, false).catch((error: unknown) => error)
    for (const calls of [2, 3, 4]) {
      await vi.advanceTimersByTimeAsync(0)
      expect(at.calls).toBe(calls)
      if (calls === 4) at.mute = false
      breaks()
      await vi.advanceTimersByTimeAsync(5_000)
    }
    expect(await write).toBeInstanceOf(Unanswered)
    expect(await read).toMatchObject({ ok: true })
    expect(at.calls).toBe(5)
    expect(view().epoch).toBe(epoch)
    computers.front(false)
  })

  it('leaves it to the screen to read again when the stream did not go on', async () => {
    const { at, change } = moody()
    const { computers, view, breaks } = await beside(change)
    at.mute = true
    const { epoch } = view()
    const settled = vi.fn()
    void computers.call(view().id, 'link.ping', undefined, true).catch(settled)
    await vi.advanceTimersByTimeAsync(0)
    breaks()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(view()).toMatchObject({ state: 'on', epoch: epoch + 1 })
    expect(settled).toHaveBeenCalledExactlyOnceWith(expect.any(Unanswered))
    expect(at.calls).toBe(1)
    computers.front(false)
  })

  it('does not have a reading call asked for ever when the answer itself ends each connection', async () => {
    const { at, change } = moody()
    const { computers, view, breaks, says } = await beside(change)
    Object.assign(at, { mute: true, says })
    const { epoch } = view()
    const read = computers.call(view().id, 'link.ping', undefined, true).catch((error: unknown) => error)
    // Twenty connections that hold for longer than WAITS.retry: the next one comes at once, and the stream goes on.
    for (let i = 0; i < 20; i++) {
      await vi.advanceTimersByTimeAsync(2 * WAITS.retry)
      expect(view()).toMatchObject({ state: 'on', epoch })
      breaks()
    }
    expect(await read).toBeInstanceOf(Unanswered)
    expect(at.calls).toBe(10)
    computers.front(false)
  })
})

describe('what Bonjour sees', () => {
  it('does not break a try that goes on, however often it changes, and a new address is asked beside it', async () => {
    const asked: string[] = []
    let slow = false
    const { computers, view, breaks, sees } = await beside((demo) => ({
      async open(socket, to) {
        if (!slow) return demo.open(socket, to)
        asked.push(to.address)
        if (to.address !== '192.0.2.20:51234') return new Promise(() => undefined)
        await new Promise((done) => setTimeout(done, 3_000))
        return demo.open(socket, to)
      },
    }))
    slow = true
    breaks()
    for (let i = 0; i < 8; i++) {
      await vi.advanceTimersByTimeAsync(500)
      if (view().state !== 'on') sees([`192.0.2.${100 + (i % 2)}:51234`])
    }
    expect(view().state).toBe('on')
    expect(asked.filter((address) => address === '192.0.2.20:51234')).toHaveLength(1)
    expect(asked).toEqual(expect.arrayContaining(['192.0.2.100:51234', '192.0.2.101:51234']))
    computers.front(false)
  })

  describe('while one address refuses at once and the other hangs', () => {
    const HOME = '192.0.2.20:51234'
    const AWAY = '100.64.0.20:51234'
    /** The look after a drop: worfy is not at HOME while `at.gone`, and AWAY says nothing. */
    async function looking() {
      const at = { gone: false, asked: [] as string[] }
      const stand = await beside((demo) => ({
        open(socket, to) {
          at.asked.push(to.address)
          if (to.address === AWAY) return new Promise(() => undefined)
          return at.gone ? Promise.resolve({ how: 'unreachable', why: 'refused' }) : demo.open(socket, to)
        },
      }))
      at.gone = true
      at.asked = []
      stand.breaks()
      await vi.advanceTimersByTimeAsync(10)
      expect([...at.asked].sort()).toEqual([AWAY, HOME])
      return { at, ...stand }
    }

    it('asks the first again as soon as worfy is back there', async () => {
      const { at, computers, view, sees } = await looking()
      sees([])
      at.gone = false
      sees([HOME, AWAY])
      await vi.advanceTimersByTimeAsync(10)
      expect(view()).toMatchObject({ state: 'on', address: HOME })
      expect(at.asked.filter((address) => address === HOME)).toHaveLength(2)
      expect(at.asked.filter((address) => address === AWAY)).toHaveLength(1)
      computers.front(false)
    })

    it('does not ask without end, however often it is announced', async () => {
      const { at, computers, sees } = await looking()
      for (let i = 0; i < 100; i++) {
        sees(i % 2 === 0 ? [HOME, AWAY] : [])
        await vi.advanceTimersByTimeAsync(10)
      }
      expect(at.asked).toHaveLength(32)
      expect(at.asked.filter((address) => address === AWAY)).toHaveLength(1)
      computers.front(false)
    })
  })
})
