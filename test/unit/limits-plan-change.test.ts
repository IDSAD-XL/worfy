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
import { limitUpdatesFromStatusline } from '../../src/shared/agent/limits'
import { removeTestTree } from '../remove'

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
    expect(asks).toBeLessThanOrEqual(120 + 4)
  })
})
