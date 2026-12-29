// The share of a window after the person moved to another plan or account whose window resets earlier (worfy-polish
// ticket 583): random sequences over the real LimitsTracker and LimitsRefresher. Terminals of the new plan and an old one
// that never got a new answer draw their status lines in any order; the usage request is a stub that answers what is true
// at the moment of the ask, some seconds later. The clock is the test's; no Claude Code starts.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LimitsTracker } from '../../src/main/agent/limits'
import { LimitsRefresher } from '../../src/main/agent/limits-usage'
import { limitUpdatesFromSdk, limitUpdatesFromStatusline, limitUpdatesFromUsage } from '../../src/shared/agent/limits'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const START = Date.UTC(2026, 9, 5, 5, 0)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** The longest the stub usage request takes to answer. */
const ANSWER_MS = 20_000
/** Each is a test of its own, with its own time limit: one plays two hours of three terminals. */
const SEEDS = Array.from({ length: 16 }, (_, index) => index + 1)

let scratch: string
let refresher: LimitsRefresher | null = null

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-limits-plan-')))
  vi.useFakeTimers()
  vi.setSystemTime(START)
})

afterEach(() => {
  refresher?.stop()
  refresher = null
  vi.useRealTimers()
  removeTestTree(scratch)
})

/** A random number in [0, 1), the same in every run (mulberry32). */
function randomOf(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** What a terminal draws: the numbers of its own last answer. */
interface Line {
  share: number
  resetsAt: number
}

interface Played {
  /** The longest time the share stood more than 10 points too high, after a terminal first drew the new plan. */
  longestMs: number
  /** Whether the share was too high once more after the usage request had told of the new plan. */
  again: boolean
  /** The share and the reset at the end, and what is true then. */
  end: { utilization: number | null | undefined; resetsAt: number | null | undefined }
  truth: Line
  asks: number
}

/** Two hours: the plan changes after the first quarter; `answers`: whether the usage request gives an answer. */
async function play(seed: number, answers: boolean): Promise<Played> {
  vi.setSystemTime(START)
  const random = randomOf(seed)
  const dataDir = join(scratch, `${seed}-${answers}`)
  mkdirSync(dataDir)
  const tracker = new LimitsTracker({ dataDir, now: Date.now, watch: null })
  const oldReset = START / 1000 + 3 * 24 * 3600 + Math.floor(random() * 2 * 24 * 3600)
  const newReset = oldReset - 2 * 3600 - Math.floor(random() * 2 * 24 * 3600)
  let truth: Line = { share: 0.6 + random() * 0.2, resetsAt: oldReset }
  let asks = 0
  let toldAt: number | null = null
  const read = (): Promise<unknown> => {
    asks += 1
    const { share, resetsAt } = truth
    return new Promise((resolve, reject) =>
      setTimeout(
        () => {
          if (!answers) return reject(new Error('no answer'))
          if (resetsAt === newReset) toldAt ??= Date.now()
          resolve({ rate_limits: { seven_day: { utilization: share * 100, resets_at: new Date(resetsAt * 1000).toISOString() } } })
        },
        1000 + random() * (ANSWER_MS - 1000),
      ),
    )
  }
  refresher = new LimitsRefresher({ limits: tracker, read, now: Date.now, log: () => undefined })
  // The first terminal is the old one: it gets no answer after the change of the plan.
  const terminals: Line[] = [truth, truth, truth]
  const draw = (line: Line): void => tracker.record(limitUpdatesFromStatusline({ seven_day: { used_percentage: line.share * 100, resets_at: line.resetsAt } }, Date.now()))
  draw(truth)
  refresher.start()

  const changeAt = START + HOUR / 2
  let changed = false
  let newDrawn = false
  let highSince: number | null = null
  let longestMs = 0
  let again = false
  /** The share changes with the state alone, so it is looked at after each change of it, and after each line. */
  const look = (): void => {
    if (highSince !== null) longestMs = Math.max(longestMs, Date.now() - highSince)
    const high = newDrawn && (tracker.snapshot().windows.seven_day?.utilization ?? 0) > truth.share + 0.1
    if (!high) highSince = null
    else highSince ??= Date.now()
    if (high && toldAt !== null) again = true
  }
  tracker.subscribe(look)
  while (Date.now() < START + 2 * HOUR) {
    await vi.advanceTimersByTimeAsync(5000 + Math.floor(random() * 55_000))
    if (!changed && Date.now() >= changeAt) {
      changed = true
      truth = { share: 0.05 + random() * 0.1, resetsAt: newReset }
    }
    const which = Math.floor(random() * terminals.length)
    // A new answer in one of the terminals that work, or a terminal draws again what it had.
    if (which !== 0 && random() < 0.6) {
      truth = { ...truth, share: truth.share + random() * 0.002 }
      terminals[which] = truth
    }
    if (terminals[which]!.resetsAt === newReset) newDrawn = true
    draw(terminals[which]!)
    look()
  }
  refresher.stop()
  const known = tracker.snapshot().windows.seven_day
  return { longestMs, again, end: { utilization: known?.utilization, resetsAt: known?.resetsAt }, truth, asks }
}

describe('the plan changes to one whose window resets earlier', () => {
  it.each(SEEDS)('the share is too high no longer than one usage request a minute takes, and the old terminal does not bring the old one back (sequence %i)', async (seed) => {
    const { longestMs, again, end, truth, asks } = await play(seed, true)
    expect(longestMs).toBeLessThanOrEqual(MINUTE + ANSWER_MS + 1000)
    expect(again).toBe(false)
    expect(end.resetsAt).toBe(truth.resetsAt)
    expect(asks).toBeLessThanOrEqual(120 + 4)
  })

  it('without an answer the known window stays, as before, and the request still goes at most once a minute', async () => {
    const { end, asks } = await play(1, false)
    expect(end.resetsAt).toBeGreaterThan(START / 1000 + 3 * 24 * 3600)
    expect(asks).toBeGreaterThan(4)
    expect(asks).toBeLessThanOrEqual(12)
  })

  const DAY = 24 * HOUR
  const usage = ({ share, resetsAt }: Line) => ({ rate_limits: { seven_day: { utilization: share * 100, resets_at: new Date(resetsAt * 1000).toISOString() } } })
  const lineOf = ({ share, resetsAt }: Line) => limitUpdatesFromStatusline({ seven_day: { used_percentage: share * 100, resets_at: resetsAt } }, Date.now())
  const old: Line = { share: 0.9, resetsAt: (START + 6 * DAY) / 1000 }

  // Each ask starts a Claude Code process, and an old terminal may stay open until the reset of its window, days later.
  it.each<[string, Line, (truth: Line) => Promise<unknown>]>([
    ['the new window resets earlier', { share: 0.1, resetsAt: old.resetsAt - 24 * 3600 }, (truth) => Promise.resolve(usage(truth))],
    ['the new window resets later', { share: 0.1, resetsAt: old.resetsAt + 24 * 3600 }, (truth) => Promise.resolve(usage(truth))],
    ['every ask fails', { share: 0.1, resetsAt: old.resetsAt - 24 * 3600 }, () => Promise.reject(new Error('no answer'))],
    ['no answer has rate limits', { share: 0.1, resetsAt: old.resetsAt - 24 * 3600 }, () => Promise.resolve({ rate_limits: null })],
  ])(
    'an old terminal that draws all day beside a new one costs about two asks an hour, not one a minute: %s',
    async (_what, truth, answer) => {
      const tracker = new LimitsTracker({ dataDir: scratch, now: Date.now, watch: null })
      const read = vi.fn(() => answer(truth))
      refresher = new LimitsRefresher({ limits: tracker, read, now: Date.now, log: () => undefined })
      tracker.record(lineOf(old))
      refresher.start()
      const inHour: number[] = []
      for (let hour = 0; hour < 24; hour++) {
        const before = read.mock.calls.length
        for (let minute = 0; minute < 60; minute++) {
          await vi.advanceTimersByTimeAsync(MINUTE)
          tracker.record(lineOf(minute % 2 === 0 ? truth : old))
        }
        inHour.push(read.mock.calls.length - before)
      }
      expect(inHour[0]).toBeLessThanOrEqual(8)
      expect(Math.max(...inHour.slice(1))).toBeLessThanOrEqual(3)
      expect(read.mock.calls.length).toBeLessThanOrEqual(60)
    },
    ms(20_000),
  )

  /** The asks of each hour of a day in which `each` says every minute what the terminals and the Sessions do. */
  const dayOf = async (read: ReturnType<typeof vi.fn<() => Promise<unknown>>>, tracker: LimitsTracker, each: (minute: number) => void): Promise<number[]> => {
    refresher = new LimitsRefresher({ limits: tracker, read, now: Date.now, log: () => undefined })
    refresher.start()
    const inHour: number[] = []
    for (let hour = 0; hour < 24; hour++) {
      const before = read.mock.calls.length
      for (let minute = 0; minute < 60; minute++) {
        await vi.advanceTimersByTimeAsync(MINUTE)
        each(hour * 60 + minute)
      }
      inHour.push(read.mock.calls.length - before)
    }
    return inHour
  }
  const iso = (seconds: number): string => new Date(seconds * 1000).toISOString()
  const bothOf = (five: Line, week: Line) =>
    limitUpdatesFromStatusline({ five_hour: { used_percentage: five.share * 100, resets_at: five.resetsAt }, seven_day: { used_percentage: week.share * 100, resets_at: week.resetsAt } }, Date.now())
  const later: Line = { share: 0.1, resetsAt: old.resetsAt + 24 * 3600 }
  const earlier: Line = { share: 0.1, resetsAt: old.resetsAt - 24 * 3600 }

  // The terminal brings the reset that has passed back after each answer: no other window for that.
  it.each<[string, string | null]>([
    ['none', null],
    ['one that has passed too', iso(START / 1000 - 7200)],
  ])('a day with the five-hour window over, its reset in the lines and in the answers %s, costs no more', async (_what, resets_at) => {
    const tracker = new LimitsTracker({ dataDir: scratch, now: Date.now, watch: null })
    const over = (share: number): Line => ({ share, resetsAt: START / 1000 - 3600 })
    tracker.record(bothOf(over(0.5), old))
    const read = vi.fn(() => Promise.resolve({ rate_limits: { five_hour: { utilization: 0, resets_at }, seven_day: { utilization: 10, resets_at: iso(later.resetsAt) } } }))
    const inHour = await dayOf(read, tracker, (minute) => tracker.record(minute % 2 === 0 ? bothOf(over(0.3), later) : bothOf(over(0.5), old)))
    expect(inHour[0]).toBeLessThanOrEqual(8)
    expect(Math.max(...inHour.slice(1))).toBeLessThanOrEqual(3)
    expect(tracker.snapshot().windows.seven_day).toMatchObject({ resetsAt: later.resetsAt })
  }, ms(20_000))

  it('a day of five-hour windows that go by costs a few asks more for each', async () => {
    const tracker = new LimitsTracker({ dataDir: scratch, now: Date.now, watch: null })
    const five = (): Line => ({ share: 0.2, resetsAt: START / 1000 + (Math.floor((Date.now() - START) / (5 * HOUR)) + 1) * 5 * 3600 })
    const stale: Line = { share: 0.5, resetsAt: START / 1000 - 3600 }
    tracker.record(bothOf(stale, old))
    const read = vi.fn(() => Promise.resolve({ rate_limits: { five_hour: { utilization: 20, resets_at: iso(five().resetsAt) }, seven_day: { utilization: 10, resets_at: iso(later.resetsAt) } } }))
    const inHour = await dayOf(read, tracker, (minute) => tracker.record(minute % 2 === 0 ? bothOf(five(), later) : bothOf(stale, old)))
    expect(Math.max(...inHour)).toBeLessThanOrEqual(8)
    expect(read.mock.calls.length).toBeLessThanOrEqual(80)
  }, ms(20_000))

  it('a day with a Session of the old account beside a terminal of the new one: two known windows that alternate cost no more', async () => {
    const tracker = new LimitsTracker({ dataDir: scratch, now: Date.now, watch: null })
    tracker.record(lineOf(old))
    const event = { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', resetsAt: old.resetsAt, utilization: old.share } }
    const read = vi.fn(() => Promise.resolve(usage(earlier)))
    const inHour = await dayOf(read, tracker, (minute) => tracker.record(minute % 2 === 0 ? limitUpdatesFromSdk(event, Date.now()) : lineOf(earlier)))
    expect(inHour[0]).toBeLessThanOrEqual(8)
    expect(Math.max(...inHour.slice(1))).toBeLessThanOrEqual(3)
  }, ms(20_000))

  it.each<[string, number]>([
    ['earlier than both', -48 * 3600],
    ['later than both', 12 * 3600],
  ])('after such a day a third plan, never seen, is known within about a minute, also when its first line comes while an ask is on its way: %s', async (_what, offset) => {
    for (const inFlight of [false, true]) {
      const tracker = new LimitsTracker({ dataDir: mkdtempSync(join(scratch, 'plan-')), now: Date.now, watch: null })
      const start = Date.now()
      const known: Line = { share: 0.9, resetsAt: start / 1000 + 5 * 24 * 3600 }
      const second: Line = { share: 0.5, resetsAt: known.resetsAt - 24 * 3600 }
      const third: Line = { share: 0.1, resetsAt: known.resetsAt + offset }
      let truth = second
      const read = vi.fn(() => {
        const asked = truth
        return new Promise((resolve) => setTimeout(() => resolve(usage(asked)), 5000))
      })
      const event = { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', resetsAt: known.resetsAt, utilization: known.share } }
      refresher = new LimitsRefresher({ limits: tracker, read, now: Date.now, log: () => undefined })
      refresher.start()
      for (let minute = 0; minute < 180; minute++) {
        await vi.advanceTimersByTimeAsync(MINUTE)
        tracker.record(minute % 2 === 0 ? limitUpdatesFromSdk(event, Date.now()) : lineOf(second))
      }
      if (inFlight) {
        const asks = read.mock.calls.length
        for (let second10 = 0; read.mock.calls.length === asks; second10++) {
          expect(second10).toBeLessThan(400)
          await vi.advanceTimersByTimeAsync(1000 * 10)
          if (read.mock.calls.length === asks) tracker.record(lineOf(second))
        }
      }
      truth = third
      const changedAt = Date.now()
      while (tracker.snapshot().windows.seven_day?.resetsAt !== third.resetsAt || tracker.snapshot().windows.seven_day?.source !== 'usage') {
        expect(Date.now() - changedAt, `in flight ${inFlight}`).toBeLessThanOrEqual(MINUTE + 15_000)
        tracker.record(lineOf(third))
        await vi.advanceTimersByTimeAsync(2000)
        if (offset > 0 && !inFlight) break
      }
      expect(tracker.snapshot().windows.seven_day?.resetsAt).toBe(third.resetsAt)
      refresher.stop()
    }
  }, ms(20_000))

  it('two changes in a row: the terminals of both plans before bring nothing back', async () => {
    const tracker = new LimitsTracker({ dataDir: scratch, now: Date.now, watch: null })
    const second: Line = { share: 0.5, resetsAt: old.resetsAt - 24 * 3600 }
    const third: Line = { share: 0.1, resetsAt: old.resetsAt - 48 * 3600 }
    tracker.record(lineOf(old))
    for (const truth of [second, third]) {
      vi.advanceTimersByTime(MINUTE)
      tracker.record(limitUpdatesFromUsage(usage(truth), Date.now()))
    }
    for (const line of [old, second, third, old, second]) {
      vi.advanceTimersByTime(MINUTE)
      tracker.record(lineOf(line))
      expect(tracker.snapshot().windows.seven_day).toMatchObject({ utilization: 0.1, resetsAt: third.resetsAt })
    }
  })

  it('an answer asked just before the change and come after the first line of the new plan is asked once more after a minute', async () => {
    const tracker = new LimitsTracker({ dataDir: scratch, now: Date.now, watch: null })
    const later: Line = { share: 0.1, resetsAt: old.resetsAt + 24 * 3600 }
    let truth = old
    const read = vi.fn(() => {
      const asked = truth
      return new Promise((resolve) => setTimeout(() => resolve(usage(asked)), 5000))
    })
    refresher = new LimitsRefresher({ limits: tracker, read, now: Date.now, log: () => undefined })
    refresher.start()
    await vi.advanceTimersByTimeAsync(2000)
    truth = later
    tracker.record(lineOf(later))
    await vi.advanceTimersByTimeAsync(4000)
    expect(tracker.snapshot().windows.seven_day).toMatchObject({ utilization: 0.9, resetsAt: old.resetsAt })
    // The terminal draws nothing more: its one line is asked about all the same.
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(tracker.snapshot().windows.seven_day).toMatchObject({ utilization: 0.1, resetsAt: later.resetsAt })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('back on the first plan while every ask fails: its lines count after one failed ask, as before', async () => {
    const tracker = new LimitsTracker({ dataDir: scratch, now: Date.now, watch: null })
    const second: Line = { share: 0.1, resetsAt: old.resetsAt - 24 * 3600 }
    tracker.record(lineOf(old))
    tracker.record(limitUpdatesFromUsage(usage(second), Date.now()))
    const read = vi.fn(() => Promise.reject(new Error('no answer')))
    refresher = new LimitsRefresher({ limits: tracker, read, now: Date.now, log: () => undefined })
    refresher.start()
    const back: Line = { share: 0.97, resetsAt: old.resetsAt }
    // The ask of the start told nothing of it: only the one for these lines, 30 minutes after that, does.
    const shares: (number | null | undefined)[] = []
    for (let minute = 0; minute < 35; minute++) {
      await vi.advanceTimersByTimeAsync(MINUTE)
      tracker.record(lineOf(back))
      shares.push(tracker.snapshot().windows.seven_day?.utilization)
    }
    expect(shares.slice(0, 29)).toEqual(Array(29).fill(0.1))
    expect(shares.slice(30)).toEqual(Array(5).fill(0.97))
    expect(read.mock.calls.length).toBeLessThanOrEqual(3)
  })
})
