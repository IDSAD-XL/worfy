// LimitsWait.stillRefused (src/main/autopilot/limits-wait.ts, worfy-retry ticket 08): after a wait for the
// Limits on a Vendor other than Claude, the windows are read anew (usage.refresh with the Vendor and age 0),
// then judged. A run's Force stop or the quit (`cutShort`) does not wait for the read; a read that fails
// leaves the windows known to decide. Claude reads nothing. Shared by a run (run.ts) and Auto-continue of a
// manual turn (orchestrator-continue.ts). Also what the wait says refused it (resume).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { continueText, LimitsWait, type VendorUsage } from '../../src/main/autopilot/limits-wait'
import { codexLimitWindows } from '../../src/main/vendors/codex/limits'
import type { LimitWindow } from '../../src/shared/agent/limits'
import { RATE_LIMITED, RECHECK_MS } from '../../src/shared/autopilot/resume-at'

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
