// LimitsWait.stillRefused (src/main/autopilot/limits-wait.ts, worfy-retry ticket 08): after a wait for the
// Limits on a Vendor other than Claude, the windows are read anew (usage.refresh with the Vendor and age 0),
// then judged. A run's Force stop or the quit (`cutShort`) does not wait for the read; a read that fails
// leaves the windows known to decide. Claude reads nothing. Shared by a run (run.ts) and Auto-continue of a
// manual turn (orchestrator-continue.ts). Also what the wait says refused it (resume).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { continueText, LimitsWait, type VendorUsage } from '../../src/main/autopilot/limits-wait'
import { codexLimitWindows } from '../../src/main/vendors/codex/limits'
import type { LimitsState, LimitWindow, LimitWindowState } from '../../src/shared/agent/limits'
import { RATE_LIMITED, RECHECK_MS, RESUME_MARGIN_MS, type LimitsHit } from '../../src/shared/autopilot/resume-at'

const NOW = 1_793_000_000_000

/** Codex's 5-hour window `used` % full, resetting `inMinutes` after NOW. */
const fiveHour = (used: number, inMinutes: number): LimitWindow => ({
  vendor: 'codex',
  id: 'primary',
  label: '5h',
  usedPercent: used,
  windowMinutes: 300,
  resetsAt: NOW / 1000 + inMinutes * 60,
  state: used >= 100 ? 'reached' : 'ok',
  receivedAt: NOW,
  source: 'read',
})

function limitsWait(known: { windows: readonly LimitWindow[] | null }) {
  return new LimitsWait({
    state: () => ({ windows: {} }),
    windows: (vendor) => (vendor === 'codex' ? known.windows : null),
    observeSession: () => () => undefined,
    send: () => undefined,
    now: () => NOW,
    schedule: () => () => undefined,
  })
}

/** A read that never answers by itself. */
const heldUsage = (): VendorUsage & { calls: [number, string | undefined][] } => {
  const calls: [number, string | undefined][] = []
  return {
    calls,
    refresh: (olderThanMs, vendor) => {
      calls.push([olderThanMs, vendor])
      return new Promise<void>(() => undefined)
    },
  }
}

/** `promise`'s answer, or 'held' when it has not answered after a few turns of the event loop. */
const answerOrHeld = <T>(promise: Promise<T>): Promise<T | 'held'> => Promise.race([promise, new Promise<'held'>((done) => setTimeout(() => done('held'), 50))])

afterEach(() => {
  vi.restoreAllMocks()
})

describe('LimitsWait: what refused since the wait began (worfy-polish ticket 425)', () => {
  it('a turn that went through ends the wait: the next one, of a passing 429 alone, does not speak of the Limits', () => {
    const wait = limitsWait({ windows: [] })
    wait.plan({ window: null, resetsAt: null })
    wait.plan(RATE_LIMITED)
    expect(wait.resume()).toBe(continueText(NOW, NOW))
    wait.passed()
    wait.plan(RATE_LIMITED)
    expect(wait.resume()).toBe(continueText(NOW, NOW, true))
  })
})

// worfy-polish ticket 528: the timer is the real one (wallTimer), which looks at the clock every minute.
describe('LimitsWait: a wait that is over before its time', () => {
  const MINUTE = 60_000
  const RESET = NOW + 5 * 60 * MINUTE
  const window = (over: Partial<LimitWindowState> = {}): LimitWindowState => ({ utilization: 1, resetsAt: RESET / 1000, status: 'rejected', receivedAt: NOW, source: 'sdk', ...over })
  const free = (over: Partial<LimitWindowState> = {}): LimitWindowState => window({ utilization: 0.2, status: null, receivedAt: Date.now(), source: 'usage', ...over })

  /** A wait after `hit` (a refusal of the 5-hour window), over the Limits `windows`; `fired`: its continuation. */
  function waiting(windows: LimitsState['windows'], hit: LimitsHit = { window: 'five_hour', resetsAt: RESET / 1000 }) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW })
    const state: LimitsState = { windows }
    const wait = new LimitsWait({ state: () => state, observeSession: () => () => undefined, send: () => undefined })
    const plan = wait.plan(hit)
    if (!('at' in plan)) throw new Error(`no wait: ${plan.kind}`)
    const fired = vi.fn()
    wait.wait(plan.at, fired)
    return { state, wait, fired }
  }
  afterEach(() => {
    vi.useRealTimers()
  })

  it('goes on within a minute once the refused window was reset early, with that moment as its end', async () => {
    const { state, wait, fired } = waiting({ five_hour: window() })
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(fired).not.toHaveBeenCalled()
    state.windows = { five_hour: free() }
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(fired).toHaveBeenCalledTimes(1)
    expect(wait.until).toBe(NOW + 11 * MINUTE)
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE)
    expect(fired).toHaveBeenCalledTimes(1)
  })

  it.each<[string, () => LimitsState['windows']]>([
    ['the window is refused still', () => ({ five_hour: window({ receivedAt: Date.now() }) })],
    ['another window is refused', () => ({ five_hour: free(), seven_day: window({ resetsAt: RESET / 1000 + 86_400 }) })],
    ['nothing newer than the refusal came', () => ({ five_hour: free({ receivedAt: NOW }) })],
    ['nothing is known of the window any more', () => ({})],
  ])('waits on while %s', async (_why, windows) => {
    const { state, fired } = waiting({ five_hour: window() })
    await vi.advanceTimersByTimeAsync(MINUTE)
    state.windows = windows()
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(fired).not.toHaveBeenCalled()
  })

  it('newer data name the reset ten minutes earlier: a window refused still is no early reset at that minute', async () => {
    const { state, fired } = waiting({ five_hour: window() })
    await vi.advanceTimersByTimeAsync(MINUTE)
    state.windows = { five_hour: window({ resetsAt: (RESET - 10 * MINUTE) / 1000, receivedAt: Date.now() }) }
    vi.setSystemTime(RESET - 10 * MINUTE)
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    expect(fired).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(8 * MINUTE)
    expect(fired).toHaveBeenCalledTimes(1)
  })

  it('a window whose reset has come is no early reset: the margin after it holds', async () => {
    const { state, fired } = waiting({ five_hour: window() })
    vi.setSystemTime(RESET)
    state.windows = { five_hour: free() }
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(fired).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2 * MINUTE)
    expect(fired).toHaveBeenCalledTimes(1)
  })

  it.each<[string, LimitsState['windows']]>([
    ['nothing', {}],
    ['a share alone', { five_hour: { utilization: 0.96, resetsAt: RESET / 1000, status: null, receivedAt: NOW, source: 'statusline' } }],
  ])('a refusal the store never knew, with %s of the window, ends by its time alone', async (_what, windows) => {
    const { state, fired } = waiting(windows)
    state.windows = { five_hour: free({ receivedAt: NOW + MINUTE }) }
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(fired).not.toHaveBeenCalled()
  })

  it('the plan has the window no more: the wait ends when that word is newer than the refusal, and while no other window refuses', async () => {
    for (const [absentAt, others, times] of [[2 * MINUTE, {}, 1], [-MINUTE, {}, 0], [2 * MINUTE, { seven_day: window({ resetsAt: RESET / 1000 + 86_400 }) }, 0]] as const) {
      const { state, fired } = waiting({ five_hour: window() })
      await vi.advanceTimersByTimeAsync(2 * MINUTE)
      state.windows = { ...others }
      state.absent = { five_hour: NOW + absentAt }
      await vi.advanceTimersByTimeAsync(2 * MINUTE)
      expect(fired).toHaveBeenCalledTimes(times)
    }
  })

  /** A wait a restart cut off, refused at NOW and restored an hour later over `state`. */
  function restored(state: LimitsState, refusedAt: number | null = NOW, rateLimited = false) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW + 60 * MINUTE })
    const wait = new LimitsWait({ state: () => state, observeSession: () => () => undefined, send: () => undefined })
    wait.restore('five_hour', false, rateLimited, null, refusedAt)
    const fired = vi.fn()
    wait.wait(RESET + RESUME_MARGIN_MS, fired)
    return { wait, fired }
  }

  it('a restored wait whose refusal was lifted before it began ends at once', async () => {
    const states: LimitsState[] = [{ windows: { five_hour: free({ receivedAt: NOW + MINUTE }) } }, { windows: {}, absent: { five_hour: NOW + MINUTE } }]
    for (const state of states) {
      const { wait, fired } = restored(state)
      await vi.advanceTimersByTimeAsync(0)
      expect(fired).toHaveBeenCalledTimes(1)
      expect(wait.until).toBe(NOW + 60 * MINUTE)
    }
  })

  it.each<[string, LimitsState, (number | null)?, boolean?]>([
    ['the window is refused still', { windows: { five_hour: window() } }],
    ['the data are older than the refusal', { windows: { five_hour: free({ receivedAt: NOW - MINUTE }) } }],
    ['nothing is known of the window', { windows: {} }],
    ['nobody knows when the refusal came', { windows: { five_hour: free({ receivedAt: NOW + MINUTE }) } }, null],
    ['the API limited requests, not the Limits', { windows: { five_hour: free({ receivedAt: NOW + MINUTE }) } }, NOW, true],
  ])('a restored wait goes on while %s', async (_why, state, refusedAt, rateLimited) => {
    const { fired } = restored(state, refusedAt, rateLimited)
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(fired).not.toHaveBeenCalled()
  })

  // worfy-polish ticket 610: the window has no status and was waited for after a try, as nobody knows that it has room.
  describe('a restored wait for a window that only may refuse', () => {
    const drawn = (): LimitsState => ({ windows: { five_hour: free({ utilization: 0.95, receivedAt: NOW + 2 * MINUTE, source: 'statusline' }) } })
    const restoredAfterTry = (state: LimitsState, triedAt: number | null) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW + 60 * MINUTE })
      const wait = new LimitsWait({ state: () => state, observeSession: () => () => undefined, send: () => undefined })
      wait.restore('five_hour', false, false, NOW, NOW, triedAt)
      const fired = vi.fn()
      wait.wait(RESET + RESUME_MARGIN_MS, fired)
      return { wait, fired }
    }

    it('goes on although the status line draws it with room, and ends once the usage request tells of room', async () => {
      const state = drawn()
      const { wait, fired } = restoredAfterTry(state, NOW + MINUTE)
      expect(wait.tried).toBe(NOW + MINUTE)
      await vi.advanceTimersByTimeAsync(10 * MINUTE)
      expect(fired).not.toHaveBeenCalled()
      state.windows = { five_hour: free() }
      await vi.advanceTimersByTimeAsync(MINUTE)
      expect(fired).toHaveBeenCalledTimes(1)
    })

    it('without the time of the try, a record of an older worfy, it goes at once', async () => {
      const { fired } = restoredAfterTry(drawn(), null)
      await vi.advanceTimersByTimeAsync(0)
      expect(fired).toHaveBeenCalledTimes(1)
    })

    it('refused once more by the text alone, it waits for the reset of that window, not another 30 minutes', () => {
      const { wait } = restoredAfterTry(drawn(), NOW + MINUTE)
      expect(wait.plan({ window: null, resetsAt: null })).toEqual({ kind: 'at', at: RESET + RESUME_MARGIN_MS, resetsAt: RESET, window: 'five_hour' })
    })
  })

  it('the time of a restored refusal is not that of the next one', async () => {
    const state: LimitsState = { windows: { five_hour: free({ receivedAt: NOW + MINUTE }) } }
    const { wait, fired } = restored(state)
    await vi.advanceTimersByTimeAsync(0)
    expect(fired).toHaveBeenCalledTimes(1)
    wait.resume()
    const plan = wait.plan({ window: 'five_hour', resetsAt: RESET / 1000 })
    if (!('at' in plan)) throw new Error(`no wait: ${plan.kind}`)
    wait.wait(plan.at, fired)
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(fired).toHaveBeenCalledTimes(1)
  })

  it('a refusal stamped by a clock that was ahead: once the clock is right, a free window ends the wait', async () => {
    const { state, fired } = waiting({ five_hour: window() })
    vi.setSystemTime(NOW - 60 * MINUTE)
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(fired).not.toHaveBeenCalled()
    state.windows = { five_hour: free() }
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(fired).toHaveBeenCalledTimes(1)
  })

  it('a try again set by a clock ten days ahead goes once the clock is right, not ten days later', async () => {
    const { fired } = waiting({}, { window: null, resetsAt: null })
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    expect(fired).not.toHaveBeenCalled()
    vi.setSystemTime(NOW - 10 * 24 * 60 * MINUTE)
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(fired).toHaveBeenCalledTimes(1)
  })
})

describe('LimitsWait.stillRefused (worfy-retry ticket 08)', () => {
  it('Claude: reads nothing and answers null', async () => {
    const usage = heldUsage()
    expect(await limitsWait({ windows: [fiveHour(100, 60)] }).stillRefused('claude', usage)).toBeNull()
    expect(usage.calls).toEqual([])
  })

  it('reads the Vendor anew with age 0, then judges the windows read: one still used up is the hit to wait for; open ones answer null', async () => {
    const known = { windows: [fiveHour(100, -1)] as readonly LimitWindow[] }
    const wait = limitsWait(known)
    const reads: [number, string | undefined][] = []
    let next: readonly LimitWindow[] = [fiveHour(100, 60)]
    const usage: VendorUsage = {
      refresh: (olderThanMs, vendor) => {
        reads.push([olderThanMs, vendor])
        known.windows = next
        return Promise.resolve()
      },
    }
    expect(await wait.stillRefused('codex', usage)).toEqual({ window: 'primary', resetsAt: NOW / 1000 + 3600 })
    next = [fiveHour(10, 60)]
    expect(await wait.stillRefused('codex', usage)).toBeNull()
    expect(reads).toEqual([
      [0, 'codex'],
      [0, 'codex'],
    ])
  })

  it('a read that fails: the windows known decide, and the failure is a warning, not a rejection', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const failing: VendorUsage = { refresh: () => Promise.reject(new Error('no answer from Codex')) }
    expect(await limitsWait({ windows: [fiveHour(100, 60)] }).stillRefused('codex', failing)).toEqual({ window: 'primary', resetsAt: NOW / 1000 + 3600 })
    expect(await limitsWait({ windows: [fiveHour(100, -1)] }).stillRefused('codex', failing)).toBeNull()
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not read the Limits of codex after the wait'), expect.any(Error))
  })

  it('cutShort (a Force stop or the quit) ends the wait for a read that does not answer: the windows known decide at once', async () => {
    const usage = heldUsage()
    let cut!: () => void
    const cutShort = new Promise<void>((done) => (cut = done))
    const answer = limitsWait({ windows: [fiveHour(100, 60)] }).stillRefused('codex', usage, cutShort)
    expect(await answerOrHeld(answer)).toBe('held')
    cut()
    expect(await answerOrHeld(answer)).toEqual({ window: 'primary', resetsAt: NOW / 1000 + 3600 })
    expect(usage.calls).toEqual([[0, 'codex']])
  })

  it('a read that names a reached limit with only the 5-hour window used up waits for the 5-hour reset, not the weekly one (audit 47)', async () => {
    const inMinutes = (minutes: number): number => NOW / 1000 + minutes * 60
    const read = codexLimitWindows(
      {
        limitId: 'codex',
        limitName: null,
        normalModelSlug: null,
        primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: inMinutes(60) },
        secondary: { usedPercent: 64, windowDurationMins: 10080, resetsAt: inMinutes(3 * 24 * 60) },
        credits: null,
        individualLimit: null,
        spendControlReached: null,
        planType: null,
        rateLimitReachedType: 'rate_limit_reached',
      },
      NOW,
      'read',
    )
    expect(await limitsWait({ windows: read }).stillRefused('codex', undefined)).toEqual({ window: 'primary', resetsAt: inMinutes(60) })
  })

  it('after a passing 429 nothing is read and no window holds the wait, until the Limits refuse again (worfy-polish ticket 419)', async () => {
    const usage = heldUsage()
    const wait = limitsWait({ windows: [fiveHour(100, 60)] })
    const refusal = (message: string) => wait.hitOf({ isError: true, interrupted: false, message })
    expect(wait.plan(refusal('Server is temporarily limiting requests (not your usage limit) · Rate limited')!)).toEqual({ kind: 'recheck', at: NOW + RECHECK_MS })
    expect(await wait.stillRefused('codex', usage)).toBeNull()
    expect(usage.calls).toEqual([])
    wait.plan(refusal("You've hit your usage limit.")!)
    expect(await wait.stillRefused('codex', undefined)).toEqual({ window: 'primary', resetsAt: NOW / 1000 + 3600 })
  })

  it('without usage nothing is read: the windows known decide', async () => {
    expect(await limitsWait({ windows: [fiveHour(100, 60)] }).stillRefused('codex', undefined)).toEqual({ window: 'primary', resetsAt: NOW / 1000 + 3600 })
    expect(await limitsWait({ windows: null }).stillRefused('codex', undefined)).toBeNull()
  })
})
