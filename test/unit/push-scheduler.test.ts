// The scheduler of main's push updates (src/main/push/scheduler.ts, worfy-perf ticket 05), on a test clock: what merges,
// what is sent, the safety tick, the clients that come and go.
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COLLECT_MS, GAP_MS, PushScheduler, READ_LIMIT_MS, READS_AT_ONCE, RETRY_MS, SAFETY_MS, type PushSource, type PushUpdate } from '../../src/main/push/scheduler'

class FakeClient extends EventEmitter {
  destroyed = false
  constructor(readonly id: number | string) {
    super()
  }
  send(): void {}
  isDestroyed(): boolean {
    return this.destroyed
  }
  destroy(): void {
    this.destroyed = true
    this.emit('destroyed')
  }
}

/** A source whose answer the test sets; it counts its reads and which of them were fresh. */
interface TestSource<T> extends PushSource<T> {
  value: T
  reads: boolean[]
  read: (fresh: boolean) => Promise<T>
}

function sourceOf<T>(value: T, extra: Partial<PushSource<T>> = {}): TestSource<T> {
  const source: TestSource<T> = {
    channel: 'test.read',
    topics: ['topic'],
    value,
    reads: [],
    read: (fresh) => {
      source.reads.push(fresh)
      return Promise.resolve(source.value)
    },
    ...extra,
  }
  return source
}

let push: PushScheduler
beforeEach(() => {
  vi.useFakeTimers()
  push = new PushScheduler({ now: () => Date.now(), setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout) })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  push.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function subscriber(id: number | string = 1) {
  const client = new FakeClient(id)
  const sent: { at: number; update: PushUpdate<unknown> }[] = []
  return { client, sent, send: (update: PushUpdate<unknown>): void => void sent.push({ at: Date.now(), update }) }
}

const values = (sub: Pick<ReturnType<typeof subscriber>, 'sent'>): unknown[] => sub.sent.map(({ update }) => (update.result.ok ? update.result.value : `error: ${update.result.error}`))
const gapsOf = (sub: ReturnType<typeof subscriber>): number[] => sub.sent.slice(1).map((each, i) => each.at - sub.sent[i]!.at)

describe('merging', () => {
  it('sends once for ten events of one key within a second', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    expect((await push.open(a.client, 'k', source, a.send)).result).toEqual({ ok: true, value: 0 })
    await vi.advanceTimersByTimeAsync(5_000)
    for (let i = 1; i <= 10; i++) {
      source.value = i
      push.touch('topic')
      await vi.advanceTimersByTimeAsync(100)
    }
    await vi.advanceTimersByTimeAsync(5_000)
    expect(values(a)).toEqual([10])
    expect(source.reads).toHaveLength(2)
  })

  it('sends at most once a second while events go on', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    await push.open(a.client, 'k', source, a.send)
    for (let i = 1; i <= 200; i++) {
      source.value = i
      push.touch('topic')
      await vi.advanceTimersByTimeAsync(50)
    }
    await vi.advanceTimersByTimeAsync(2_000)
    expect(Math.min(...gapsOf(a))).toBeGreaterThanOrEqual(GAP_MS)
    expect(a.sent.length).toBeGreaterThanOrEqual(9)
    expect(values(a).at(-1)).toBe(200)
  })

  it('keeps a second between the sends of reads that take their time', async () => {
    let value = 0
    let ms = 300
    const source = sourceOf(0, { read: () => new Promise((done) => setTimeout(() => done(value), ms)) })
    const a = subscriber()
    const open = push.open(a.client, 'k', source, a.send)
    await vi.advanceTimersByTimeAsync(400)
    await open
    for (let i = 1; i <= 100; i++) {
      value = i
      ms = Math.floor(i / 20) % 2 === 0 ? 10 : 300
      push.touch('topic')
      await vi.advanceTimersByTimeAsync(60)
    }
    expect(a.sent.length).toBeGreaterThan(2)
    expect(Math.min(...gapsOf(a))).toBeGreaterThanOrEqual(GAP_MS)
  })

  it('shows a change within a second of it, what its event took to arrive and the read included', async () => {
    const source: TestSource<number> = sourceOf(0, { read: () => new Promise((done) => setTimeout(() => done(source.value), 200)) })
    const a = subscriber()
    const open = push.open(a.client, 'k', source, a.send)
    await vi.advanceTimersByTimeAsync(10_000)
    await open
    source.value = 1
    const changed = Date.now()
    await vi.advanceTimersByTimeAsync(50)
    push.touch('topic', { lagMs: 50 })
    await vi.advanceTimersByTimeAsync(2_000)
    expect(values(a)).toEqual([1])
    expect(a.sent[0]!.at - changed).toBeLessThanOrEqual(1_000)
  })

  it('reads again when an event came during a read', async () => {
    let answer: (value: number) => void = () => undefined
    let reads = 0
    const source = sourceOf(0, { read: () => (++reads, new Promise<number>((done) => (answer = done))) })
    const a = subscriber()
    const open = push.open(a.client, 'k', source, a.send)
    push.touch('topic')
    answer(0)
    await open
    await vi.advanceTimersByTimeAsync(COLLECT_MS + GAP_MS)
    expect(reads).toBe(2)
    answer(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(values(a)).toEqual([1])
  })

  it('merges every change told during a read into one read after it, the window asking again included (worfy-polish ticket 247)', async () => {
    const answers: ((value: number) => void)[] = []
    const source = sourceOf(0, { read: () => new Promise<number>((done) => answers.push(done)) })
    const a = subscriber()
    const open = push.open(a.client, 'k', source, a.send)
    answers.shift()!(0)
    await open
    push.touch('topic')
    await vi.advanceTimersByTimeAsync(GAP_MS)
    expect(answers).toHaveLength(1)
    // While that read is under way: twenty files change, and the window subscribes again five times.
    for (let n = 0; n < 20; n++) push.touch('topic')
    for (let n = 0; n < 5; n++) void push.open(a.client, 'k', source, a.send)
    await vi.advanceTimersByTimeAsync(5 * (COLLECT_MS + GAP_MS))
    expect(answers).toHaveLength(1)
    answers.shift()!(1)
    await vi.advanceTimersByTimeAsync(COLLECT_MS + GAP_MS)
    expect(answers).toHaveLength(1)
    answers.shift()!(2)
    // Short of the safety tick (SAFETY_MS since the open): nothing else told of a change.
    await vi.advanceTimersByTimeAsync(3 * (COLLECT_MS + GAP_MS))
    expect(answers).toHaveLength(0)
    expect(values(a)).toEqual([1, 2])
  })

  it('keeps the least time of a soft touch, which a plain one beats', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    await push.open(a.client, 'k', source, a.send)
    push.touch('topic', { gapMs: 10_000 })
    await vi.advanceTimersByTimeAsync(9_900)
    expect(source.reads).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(source.reads).toHaveLength(2)
    push.touch('topic', { gapMs: 10_000 })
    push.touch('topic')
    await vi.advanceTimersByTimeAsync(1_100)
    expect(source.reads).toHaveLength(3)
  })
})

describe('no change', () => {
  it('sends nothing when the answer is the same, though a new object', async () => {
    const source = sourceOf<unknown>(null, { read: () => Promise.resolve({ list: [{ id: 'x', n: 1 }], none: undefined }) })
    const a = subscriber()
    await push.open(a.client, 'k', source, a.send)
    for (let i = 0; i < 5; i++) {
      push.touch('topic')
      await vi.advanceTimersByTimeAsync(2_000)
    }
    await vi.advanceTimersByTimeAsync(3 * SAFETY_MS)
    expect(a.sent).toEqual([])
  })

  it('reads nothing before the safety tick when nothing told of a change', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    await push.open(a.client, 'k', source, a.send)
    await vi.advanceTimersByTimeAsync(SAFETY_MS - 1)
    expect(source.reads).toEqual([false])
  })
})

describe('keys', () => {
  it('leaves a key alone when another one is told of a change and hangs', async () => {
    const one = sourceOf('a', { topics: ['one'] })
    const two = sourceOf('b', { topics: ['two'] })
    const a = subscriber()
    const b = subscriber(2)
    await push.open(a.client, 'one', one, a.send)
    await push.open(b.client, 'two', two, b.send)
    two.read = () => new Promise(() => undefined)
    push.touch('two')
    await vi.advanceTimersByTimeAsync(1_500)
    expect(one.reads).toHaveLength(1)
    one.value = 'changed'
    push.touch('one')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(values(a)).toEqual(['changed'])
    expect(b.sent).toEqual([])
  })

  it('runs a few reads of one channel at once, and gets to every key', async () => {
    let running = 0
    let most = 0
    let slow = false
    const subs = Array.from({ length: 12 }, (_, i) => ({
      sub: subscriber(i + 1),
      source: sourceOf(0, {
        read: async () => {
          if (!slow) return 0
          most = Math.max(most, ++running)
          await new Promise((done) => setTimeout(done, 100))
          running--
          return 1
        },
      }),
    }))
    for (const [i, { sub, source }] of subs.entries()) await push.open(sub.client, `k${i}`, source, sub.send)
    slow = true
    push.touch('topic')
    await vi.advanceTimersByTimeAsync(3_000)
    expect(most).toBe(READS_AT_ONCE)
    for (const { sub } of subs) expect(values(sub)).toEqual([1])
  })
})

describe('the safety tick', () => {
  it('finds a change whose event was lost, with a fresh read at most every 30 s per key', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    const opened = Date.now()
    await push.open(a.client, 'k', source, a.send)
    await vi.advanceTimersByTimeAsync(1_000)
    source.value = 1
    await vi.advanceTimersByTimeAsync(SAFETY_MS - 1_000)
    expect(values(a)).toEqual([1])
    expect(a.sent[0]!.at - opened).toBe(SAFETY_MS)
    await vi.advanceTimersByTimeAsync(3 * SAFETY_MS)
    expect(source.reads).toEqual([false, true, true, true, true])
    expect(a.sent).toHaveLength(1)
  })

  it('runs every 30 s past the reads of events, which are not fresh', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    await push.open(a.client, 'k', source, a.send)
    for (let i = 0; i < 62; i++) {
      push.touch('topic')
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(source.reads.filter((fresh) => fresh)).toHaveLength(2)
  })

  it('is one for two clients of a key', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    const b = subscriber(2)
    await push.open(a.client, 'k', source, a.send)
    await vi.advanceTimersByTimeAsync(SAFETY_MS / 2)
    await push.open(b.client, 'k', source, b.send)
    await vi.advanceTimersByTimeAsync(SAFETY_MS * 2.5)
    expect(source.reads.filter((fresh) => fresh)).toHaveLength(3)
  })

  it('comes later for a source that says so, never sooner', async () => {
    const source = sourceOf(0, { pace: (value: number) => ({ safetyMs: value === 0 ? 5 * SAFETY_MS : 1_000 }) })
    const a = subscriber()
    await push.open(a.client, 'k', source, a.send)
    await vi.advanceTimersByTimeAsync(5 * SAFETY_MS - 1)
    expect(source.reads).toEqual([false])
    source.value = 1
    await vi.advanceTimersByTimeAsync(1)
    expect(values(a)).toEqual([1])
    await vi.advanceTimersByTimeAsync(3 * SAFETY_MS)
    expect(source.reads).toEqual([false, true, true, true, true])
  })

  it('is not run for a source without one; the pace of the source is kept', async () => {
    const source = sourceOf(0, { pace: (value: number) => ({ safetyMs: Infinity, ...(value === 1 ? { againMs: 5_000 } : {}) }) })
    const a = subscriber()
    await push.open(a.client, 'k', source, a.send)
    await vi.advanceTimersByTimeAsync(5 * SAFETY_MS)
    expect(source.reads).toEqual([false])
    source.value = 1
    push.touch('topic')
    await vi.advanceTimersByTimeAsync(1_000)
    source.value = 2
    await vi.advanceTimersByTimeAsync(5_000)
    expect(values(a)).toEqual([1, 2])
    await vi.advanceTimersByTimeAsync(5 * SAFETY_MS)
    expect(source.reads).toEqual([false, false, false])
  })
})

describe('failures', () => {
  it('answers the reason, keeps the subscription and sends the answer once there is one', async () => {
    let fails = true
    const source = sourceOf(7, { read: () => (fails ? Promise.reject(new Error('no Claude home')) : Promise.resolve(7)) })
    const a = subscriber()
    expect((await push.open(a.client, 'k', source, a.send)).result).toEqual({ ok: false, error: 'no Claude home' })
    fails = false
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(values(a)).toEqual([7])
  })

  it('tries again more and more rarely, whatever touches it, and sends a reason once', async () => {
    const at: number[] = []
    const source = sourceOf(0)
    const a = subscriber()
    await push.open(a.client, 'k', source, a.send)
    source.read = () => (at.push(Date.now()), Promise.reject(new Error('gone')))
    const from = Date.now()
    for (let i = 0; i < 120; i++) {
      push.touch('topic')
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(values(a)).toEqual(['error: gone'])
    expect(at.map((each) => Math.round((each - from) / 1_000))).toEqual([1, 6, 16, 36, 66, 96])
  })

  it('drops a read that does not answer, and reads on', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    await push.open(a.client, 'k', source, a.send)
    let late: (value: number) => void = () => undefined
    source.read = () => new Promise((done) => (late = done))
    push.touch('topic')
    await vi.advanceTimersByTimeAsync(GAP_MS + READ_LIMIT_MS)
    expect(values(a)).toEqual([expect.stringContaining('error: no answer')])
    source.read = () => Promise.resolve(2)
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    late(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(values(a).slice(1)).toEqual([2])
  })

  it('reads at once for a client that opens a key whose last read failed', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    const b = subscriber(2)
    source.read = () => Promise.reject(new Error('gone'))
    await push.open(a.client, 'k', source, a.send)
    source.read = () => Promise.resolve(1)
    expect((await push.open(b.client, 'k', source, b.send)).result).toEqual({ ok: true, value: 1 })
    expect(values(a)).toEqual([1])
    expect(b.sent).toEqual([])
  })

  it('goes on with the other clients when one cannot be sent to', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    const b = subscriber(2)
    await push.open(a.client, 'k', source, () => {
      throw new Error('gone')
    })
    await push.open(b.client, 'k', source, b.send)
    source.value = 1
    push.touch('topic')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(values(b)).toEqual([1])
  })
})

describe('clients', () => {
  it('serves two clients of a key with one read; one leaving does not stop the other', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    const b = subscriber('link:mac')
    const [first, second] = await Promise.all([push.open(a.client, 'k', source, a.send), push.open(b.client, 'k', source, b.send)])
    expect(source.reads).toHaveLength(1)
    expect(second).toEqual(first)
    expect(push.close(1, 'k')).toBe(true)
    expect(push.close(1, 'k')).toBe(false)
    source.value = 1
    push.touch('topic')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(a.sent).toEqual([])
    expect(values(b)).toEqual([1])
  })

  it('gives a late subscriber the answer as it is at once, and what changed unheard within a second', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    const b = subscriber(2)
    await push.open(a.client, 'k', source, a.send)
    await vi.advanceTimersByTimeAsync(10_000)
    source.value = 1
    const first = await push.open(b.client, 'k', source, b.send)
    expect(first.result).toEqual({ ok: true, value: 0 })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(values(a)).toEqual([1])
    expect(values(b)).toEqual([1])
    expect(b.sent[0]!.update.version).toBeGreaterThan(first.version)
  })

  it('does not send a client the answer its own call got', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    const b = subscriber(2)
    await push.open(a.client, 'k', source, a.send)
    source.value = 1
    push.touch('topic')
    await vi.advanceTimersByTimeAsync(1_000)
    await push.open(b.client, 'k', source, b.send)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(values(a)).toEqual([1])
    expect(b.sent).toEqual([])
  })

  // worfy-polish ticket 216: a channel may send only what changed since the update the client has (src/main/push/handlers.ts).
  it('tells each send the update the client was given last, by its call or a send; none after a send that threw or a new subscription', async () => {
    const source = sourceOf(0)
    const given: (number | null)[] = []
    let throws = false
    const client = new FakeClient(1)
    const send = (_update: PushUpdate<unknown>, _out: () => void, last: PushUpdate<unknown> | null): void => {
      given.push(last === null ? null : (last.result as { value: number }).value)
      if (throws) throw new Error('cannot send')
    }
    const change = async (value: number): Promise<void> => {
      source.value = value
      push.touch('topic')
      await vi.advanceTimersByTimeAsync(2_000)
    }
    await push.open(client, 'k', source, send)
    await change(1)
    await change(2)
    expect(given).toEqual([0, 1])
    throws = true
    await change(3)
    throws = false
    await change(4)
    await change(5)
    expect(given).toEqual([0, 1, 2, null, 4])
    // Closed and opened anew: the answer of the call, read anew.
    push.close(client.id, 'k')
    source.value = 6
    expect((await push.open(client, 'k', source, send)).result).toEqual({ ok: true, value: 6 })
    await change(7)
    expect(given).toEqual([0, 1, 2, null, 4, 6])
  })

  it('ends the key with its last client: no read, no timer', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    await push.open(a.client, 'k', source, a.send)
    push.touch('topic')
    push.close(1, 'k')
    expect(push.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(2 * SAFETY_MS)
    expect(source.reads).toHaveLength(1)
  })

  it('is subscribed before its first read ends, so a close right after the open is not lost', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    const open = push.open(a.client, 'k', source, a.send)
    expect(push.close(1, 'k')).toBe(true)
    await open
    expect(push.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('drops the subscriptions of a client that is gone or whose window loads another document', async () => {
    const source = sourceOf(0)
    const a = subscriber()
    const b = subscriber(2)
    const c = subscriber(3)
    for (const each of [a, b, c]) await push.open(each.client, 'k', source, each.send)
    await push.open(a.client, 'other', source, a.send)
    expect(push.size).toBe(2)
    a.client.destroy()
    b.client.emit('did-navigate')
    expect(push.size).toBe(1)
    source.value = 1
    push.touch('topic')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(a.sent).toEqual([])
    expect(b.sent).toEqual([])
    expect(values(c)).toEqual([1])
    // The new document subscribes anew.
    expect((await push.open(b.client, 'k', source, b.send)).result).toEqual({ ok: true, value: 1 })
    source.value = 2
    push.touch('topic')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(values(b)).toEqual([2])
  })

  it('goes on sending to a client that asks again, also while that call waits for a read', async () => {
    // Two windows of one Machine are one client of a Linked machine: the second one's call must not cost the first an update.
    const source = sourceOf(0)
    const a = subscriber('link:mac')
    source.read = () => Promise.reject(new Error('gone'))
    await push.open(a.client, 'k', source, a.send)
    source.read = () => Promise.resolve(1)
    expect((await push.open(a.client, 'k', source, a.send)).result).toEqual({ ok: true, value: 1 })
    expect(values(a)).toEqual([1])
  })

  it('tells the source when its last client left', async () => {
    const closed = vi.fn()
    const source = sourceOf(0, { closed })
    const a = subscriber()
    const b = subscriber(2)
    await push.open(a.client, 'k', source, a.send)
    await push.open(b.client, 'k', source, b.send)
    push.close(1, 'k')
    expect(closed).not.toHaveBeenCalled()
    b.client.destroy()
    expect(closed).toHaveBeenCalledOnce()
  })

  it('keeps nothing for a client already destroyed, and tells the source there is none', async () => {
    const closed = vi.fn()
    const source = sourceOf(0, { closed })
    const a = subscriber()
    a.client.destroy()
    expect((await push.open(a.client, 'k', source, a.send)).result).toEqual({ ok: true, value: 0 })
    expect(push.size).toBe(0)
    expect(closed).toHaveBeenCalledOnce()
  })

  it('asks a source that is guarded whether a late client may have the ready answer; a refusal is the answer of every client of the key', async () => {
    let refused: string | null = null
    const allowed = vi.fn(async () => {
      if (refused !== null) throw new Error(refused)
    })
    const source = sourceOf(0, { allowed })
    const a = subscriber('link:mac/1')
    const b = subscriber('link:mac/2')
    const c = subscriber('link:mac/3')
    await push.open(a.client, 'k', source, a.send)
    // Its own read checks: the first client asks for nothing more.
    expect(allowed).not.toHaveBeenCalled()
    expect((await push.open(b.client, 'k', source, b.send)).result).toEqual({ ok: true, value: 0 })
    expect(allowed).toHaveBeenCalledOnce()
    refused = 'outside the Projects'
    const reads = source.reads.length
    const late = await push.open(c.client, 'k', source, c.send)
    expect(late.result).toEqual({ ok: false, error: 'outside the Projects' })
    expect(source.reads).toHaveLength(reads)
    expect([values(a), values(b), values(c)]).toEqual([['error: outside the Projects'], ['error: outside the Projects'], []])
    // Allowed again: the same answer as before the refusal is sent, as it follows one.
    refused = null
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect([values(a).at(-1), values(c)]).toEqual([0, [0]])
  })
})

/** A client over a connection: an update is out of the process when the test says so. */
function connected(id: string) {
  const sub = subscriber(id)
  const outs: (() => void)[] = []
  const client = Object.assign(sub.client, { deliver: () => true })
  /** Whether an update of `value` fits the connection. */
  let fits: (value: unknown) => boolean = () => true
  const send = (update: PushUpdate<unknown>, out: () => void): boolean => {
    if (update.result.ok && !fits(update.result.value)) return false
    sub.send(update)
    outs.push(out)
    return true
  }
  return { ...sub, client, send, outs, out: () => outs.shift()?.(), limit: (to: (value: unknown) => boolean) => void (fits = to) }
}

describe('a client over a connection', () => {
  const change = async (source: TestSource<number>, value: number): Promise<void> => {
    source.value = value
    push.touch(source.topics[0]!)
    await vi.advanceTimersByTimeAsync(2_000)
  }

  it('gets no update while the last one has not gone out, and then the latest one only; a window is sent each as it comes', async () => {
    const source = sourceOf(0)
    const slow = connected('link:mac/1')
    const window = subscriber()
    await push.open(slow.client, 'k', source, slow.send)
    await push.open(window.client, 'k', source, window.send)
    for (let i = 1; i <= 6; i++) await change(source, i)
    expect(values(slow)).toEqual([1])
    expect(values(window)).toEqual([1, 2, 3, 4, 5, 6])
    slow.out()
    expect(values(slow)).toEqual([1, 6])
    // Nothing new when that one went out too.
    slow.out()
    expect(slow.outs).toEqual([])
    await change(source, 7)
    expect(values(slow)).toEqual([1, 6, 7])
  })

  it('has one update under way, whatever the key; the keys that waited go in turn, each with its latest', async () => {
    const one = sourceOf(0)
    const two = sourceOf(0, { topics: ['two'] })
    const three = sourceOf(0, { topics: ['three'] })
    const slow = connected('link:mac/1')
    await push.open(slow.client, 'one', one, slow.send)
    await push.open(slow.client, 'two', two, slow.send)
    await push.open(slow.client, 'three', three, slow.send)
    await change(one, 1)
    await change(two, 2)
    await change(three, 3)
    expect(values(slow)).toEqual([1])
    slow.out()
    slow.out()
    slow.out()
    expect(values(slow)).toEqual([1, 2, 3])
    expect(slow.outs).toEqual([])
  })

  it('a key all of whose clients wait is not read meanwhile, and is once they do not', async () => {
    const source = sourceOf(0)
    const slow = connected('link:mac/1')
    await push.open(slow.client, 'k', source, slow.send)
    await change(source, 1)
    await change(source, 2)
    const reads = source.reads.length
    for (let i = 3; i <= 10; i++) await change(source, i)
    await vi.advanceTimersByTimeAsync(SAFETY_MS)
    expect(source.reads).toHaveLength(reads)
    slow.out()
    await vi.advanceTimersByTimeAsync(GAP_MS)
    slow.out()
    expect(values(slow).at(-1)).toBe(10)
  })

  it('another connection of the key is not held up by it; one that is gone or let go leaves nothing waiting', async () => {
    const source = sourceOf(0)
    const slow = connected('link:mac/1')
    const fast = connected('link:pc/1')
    await push.open(slow.client, 'k', source, slow.send)
    await push.open(fast.client, 'k', source, fast.send)
    await change(source, 1)
    fast.out()
    await change(source, 2)
    expect([values(slow), values(fast)]).toEqual([[1], [1, 2]])
    push.close('link:mac/1', 'k')
    slow.out()
    expect(values(slow)).toEqual([1])
    fast.client.destroy()
    fast.out()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(values(fast)).toEqual([1, 2])
    expect(push.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('let go of while an update of it waited, and opened again: the next change is sent', async () => {
    const source = sourceOf(0)
    const slow = connected('link:mac/1')
    await push.open(slow.client, 'k', source, slow.send)
    await change(source, 1)
    await change(source, 2)
    push.close('link:mac/1', 'k')
    expect((await push.open(slow.client, 'k', source, slow.send)).result).toEqual({ ok: true, value: 2 })
    // It waits for nothing now: a change is read, and sent once the way is free.
    const reads = source.reads.length
    await change(source, 3)
    expect(source.reads.length).toBeGreaterThan(reads)
    expect(values(slow)).toEqual([1])
    slow.out()
    expect(values(slow)).toEqual([1, 3])
  })

  it('opened again while an update of it waits (a second window of that machine), it is answered with the latest, and the first window is sent it too', async () => {
    const source = sourceOf(0)
    const slow = connected('link:mac/1')
    await push.open(slow.client, 'k', source, slow.send)
    await change(source, 1)
    await change(source, 2)
    const again = await push.open(slow.client, 'k', source, slow.send)
    expect(again.result).toEqual({ ok: true, value: 2 })
    slow.out()
    expect(values(slow)).toEqual([1, 2])
    // The window that asked has it: it drops the repeat by its version.
    expect(slow.sent.at(-1)!.update.version).toBe(again.version)
    slow.out()
    expect(slow.outs).toEqual([])
  })

  it('opened again while a failure of it waits, the first window is sent the failure too', async () => {
    const source = sourceOf(0)
    const slow = connected('link:mac/1')
    await push.open(slow.client, 'k', source, slow.send)
    await change(source, 1)
    source.read = () => Promise.reject(new Error('cannot read'))
    await change(source, 2)
    expect((await push.open(slow.client, 'k', source, slow.send)).result).toEqual({ ok: false, error: 'cannot read' })
    slow.out()
    expect(values(slow)).toEqual([1, 'error: cannot read'])
  })

  it('an update too large for it is the failure of that key, said and logged once; the other keys and the next that fits go on', async () => {
    const big = sourceOf(0)
    const other = sourceOf(0, { topics: ['other'] })
    const linked = connected('link:mac/1')
    const window = subscriber()
    linked.limit((value) => (value as number) < 100)
    await push.open(linked.client, 'big', big, linked.send)
    await push.open(window.client, 'big', big, window.send)
    await push.open(linked.client, 'other', other, linked.send)
    await change(big, 100)
    linked.out()
    for (const value of [101, 102]) await change(big, value)
    expect(values(linked)).toEqual([expect.stringContaining('too large')])
    expect(values(window)).toEqual([100, 101, 102])
    expect(console.error).toHaveBeenCalledOnce()
    await change(other, 1)
    linked.out()
    await change(big, 5)
    linked.out()
    expect(values(linked).slice(1)).toEqual([1, 5])
    await change(big, 103)
    expect(values(linked).at(-1)).toContain('too large')
    expect(console.error).toHaveBeenCalledTimes(2)
  })

  it('a send that throws does not hold up the next one', async () => {
    const source = sourceOf(0)
    const linked = connected('link:mac/1')
    let throws = true
    await push.open(linked.client, 'k', source, (update, out) => {
      if (throws) throw new Error('gone')
      return linked.send(update, out)
    })
    await change(source, 1)
    throws = false
    await change(source, 2)
    expect(values(linked)).toEqual([2])
  })
})
