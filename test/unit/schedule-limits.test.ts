// Whether a scheduled run may start by the Limits (src/main/schedules/limits.ts, worfy-schedules ticket 04): the threshold
// of Settings and the Schedule's own one, the windows of Claude and of Codex, exactly at a threshold, a refused window, and
// no data. Claude's windows are read from a limits.json in a data folder of the test; Codex's are put into the tracker as
// its driver does. The last test goes through the app's own sources: WORFY_DATA_DIR with both files and no argument.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { appLimits, LimitsTracker } from '../../src/main/agent/limits'
import { mayStart, type KnownLimits } from '../../src/main/schedules/limits'
import { limitsCheck, LIMITS_STATUS_TTL_MS } from '../../src/main/agent/limits-gate'
import { codexLimitWindows } from '../../src/main/vendors/codex/limits'
import type { RateLimitSnapshot } from '../../src/main/vendors/codex/protocol/ts/v2/RateLimitSnapshot'
import { limitUpdatesFromStatusline, limitUpdatesFromUsage, type LimitWindowState } from '../../src/shared/agent/limits'
import type { Schedule } from '../../src/shared/schedules/schedule'
import type { AppSettings } from '../../src/shared/settings/app-settings'
import { removeTestTree } from '../remove'

const env = await vi.hoisted(async () => {
  // Before any module of main is imported: the app's tracker and settings sit over dataRoot().
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worfy-schedule-limits-app-'))
  process.env.WORFY_DATA_DIR = dataDir
  return { dataDir }
})

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const NOW = Date.parse('2026-12-02T07:40:00Z')
const HOUR = 3_600_000
const inHours = (hours: number): number => (NOW + hours * HOUR) / 1000

const root = mkdtempSync(join(tmpdir(), 'worfy-schedule-limits-'))
let made = 0

afterAll(() => {
  appLimits().stop()
  removeTestTree(root)
  removeTestTree(env.dataDir)
})

type Windows = Record<string, Partial<LimitWindowState>>

/** limits.json with `windows`; a window resets in 3 hours unless it says otherwise. */
function writeLimits(dir: string, windows: Windows, now = NOW): void {
  const whole = Object.entries(windows).map(([id, fields]) => [id, { utilization: null, resetsAt: now / 1000 + 3 * 3600, status: null, receivedAt: now - 60_000, source: 'sdk', ...fields }])
  writeFileSync(join(dir, 'limits.json'), JSON.stringify({ windows: Object.fromEntries(whole) }))
}

/** What main knows with Claude's `windows` in limits.json and the thresholds chosen in Settings. */
function known(windows: Windows, scheduleLimits?: AppSettings['scheduleLimits']): KnownLimits & { limits: LimitsTracker } {
  const dir = join(root, String(++made))
  mkdirSync(dir)
  writeLimits(dir, windows)
  return { limits: new LimitsTracker({ dataDir: dir }), settings: scheduleLimits === undefined ? {} : { scheduleLimits }, now: NOW }
}

type Asked = Pick<Schedule, 'projectId' | 'vendor' | 'limits'>
const claude = (limits: Schedule['limits'] = 'global'): Asked => ({ projectId: 'demo-project', vendor: 'claude', limits })
const codex = (limits: Schedule['limits'] = 'global'): Asked => ({ projectId: 'demo-project', vendor: 'codex', limits })

/** What main knows with Codex's windows as its driver reads them from `account/rateLimits/read`. */
function knownCodex(windows: Pick<RateLimitSnapshot, 'primary' | 'secondary'>, scheduleLimits?: AppSettings['scheduleLimits']): KnownLimits {
  const all = known({ five_hour: { utilization: 1, status: 'rejected' } }, scheduleLimits)
  all.limits.setWindows('codex', codexLimitWindows(windows as RateLimitSnapshot, NOW - 60_000, 'read'))
  return all
}
const primary = (usedPercent: number, windowDurationMins: number | null = 300) => ({ usedPercent, windowDurationMins, resetsAt: inHours(3) })
const secondary = (usedPercent: number, windowDurationMins: number | null = 10_080) => ({ usedPercent, windowDurationMins, resetsAt: inHours(60) })

describe('the global threshold', () => {
  it('is 80 % of the 5-hour window until the person changes it: below it a run may start, exactly at it and above it may not', () => {
    expect(mayStart(claude(), known({ five_hour: { utilization: 0.79 } }))).toEqual({ ok: true })
    expect(mayStart(claude(), known({ five_hour: { utilization: 0.8 } }))).toEqual({ ok: false, window: '5-hour', share: 80, threshold: 80 })
    expect(mayStart(claude(), known({ five_hour: { utilization: 0.84 } }))).toEqual({ ok: false, window: '5-hour', share: 84, threshold: 80 })
  })

  it('is the one of Settings once chosen', () => {
    expect(mayStart(claude(), known({ five_hour: { utilization: 0.84 } }, { fiveHour: 90 }))).toEqual({ ok: true })
    expect(mayStart(claude(), known({ five_hour: { utilization: 0.55 } }, { fiveHour: 50 }))).toEqual({ ok: false, window: '5-hour', share: 55, threshold: 50 })
  })

  it.each([29, 57, 58, 80, 99])('exactly at %i % a run may not start, whatever the share reads in binary', (percent) => {
    expect(mayStart(claude(), known({ five_hour: { utilization: percent / 100 } }, { fiveHour: percent }))).toEqual({ ok: false, window: '5-hour', share: percent, threshold: percent })
  })

  it('of the week is off until the person turns it on', () => {
    expect(mayStart(claude(), known({ seven_day: { utilization: 0.97 } }))).toEqual({ ok: true })
    expect(mayStart(claude(), known({ seven_day: { utilization: 0.97 } }, { week: null }))).toEqual({ ok: true })
    expect(mayStart(claude(), known({ seven_day: { utilization: 0.69 } }, { week: 70 }))).toEqual({ ok: true })
    expect(mayStart(claude(), known({ seven_day: { utilization: 0.7 } }, { week: 70 }))).toEqual({ ok: false, window: '7-day', share: 70, threshold: 70 })
  })

  it('a week turned on leaves the 5-hour threshold at 80 %', () => {
    expect(mayStart(claude(), known({ five_hour: { utilization: 0.81 } }, { week: 70 }))).toEqual({ ok: false, window: '5-hour', share: 81, threshold: 80 })
  })
})

describe("the Schedule's own threshold", () => {
  const full = { five_hour: { utilization: 0.85 }, seven_day: { utilization: 0.75 } }

  it('takes the place of the global one, whether it is higher or lower', () => {
    expect(mayStart(claude({ fiveHour: 95, week: null }), known(full))).toEqual({ ok: true })
    expect(mayStart(claude({ fiveHour: 40, week: null }), known({ five_hour: { utilization: 0.41 } }))).toEqual({ ok: false, window: '5-hour', share: 41, threshold: 40 })
  })

  it('takes the place of both: its week is off although the global one is on, and on although the global one is off', () => {
    expect(mayStart(claude({ fiveHour: 95, week: null }), known(full, { week: 50 }))).toEqual({ ok: true })
    expect(mayStart(claude({ fiveHour: 95, week: 75 }), known(full))).toEqual({ ok: false, window: '7-day', share: 75, threshold: 75 })
  })
})

describe('the windows of Codex', () => {
  it('the primary window has the 5-hour threshold', () => {
    expect(mayStart(codex(), knownCodex({ primary: primary(79), secondary: secondary(10) }))).toEqual({ ok: true })
    expect(mayStart(codex(), knownCodex({ primary: primary(80), secondary: secondary(10) }))).toEqual({ ok: false, window: '5h', share: 80, threshold: 80 })
  })

  it('the secondary window has the threshold of the week', () => {
    expect(mayStart(codex(), knownCodex({ primary: primary(10), secondary: secondary(90) }))).toEqual({ ok: true })
    expect(mayStart(codex(), knownCodex({ primary: primary(10), secondary: secondary(90) }, { week: 90 }))).toEqual({ ok: false, window: 'weekly', share: 90, threshold: 90 })
    expect(mayStart(codex({ fiveHour: 80, week: 60 }), knownCodex({ primary: primary(10), secondary: secondary(60) }))).toEqual({ ok: false, window: 'weekly', share: 60, threshold: 60 })
  })

  it('a plan whose one window is weekly sends it as the primary: its length, not its place, picks the threshold', () => {
    expect(mayStart(codex(), knownCodex({ primary: primary(90, 10_080), secondary: null }))).toEqual({ ok: true })
    expect(mayStart(codex(), knownCodex({ primary: primary(90, 10_080), secondary: null }, { week: 90 }))).toEqual({ ok: false, window: 'weekly', share: 90, threshold: 90 })
  })

  it('without a length the place picks it', () => {
    expect(mayStart(codex(), knownCodex({ primary: primary(80, null), secondary: null }))).toEqual({ ok: false, window: 'usage', share: 80, threshold: 80 })
    expect(mayStart(codex(), knownCodex({ primary: null, secondary: secondary(80, null) }))).toEqual({ ok: true })
    expect(mayStart(codex(), knownCodex({ primary: null, secondary: secondary(80, null) }, { week: 80 }))).toEqual({ ok: false, window: 'secondary usage', share: 80, threshold: 80 })
  })

  it('and those of Claude do not mix', () => {
    const both = known({ five_hour: { utilization: 0.2 } })
    both.limits.setWindows('codex', codexLimitWindows({ primary: primary(99), secondary: null } as RateLimitSnapshot, NOW, 'read'))
    expect(mayStart(claude(), both)).toEqual({ ok: true })
    expect(mayStart(codex(), both).ok).toBe(false)
  })
})

describe('as the Limits check of an automatic call (src/main/agent/limits-gate.ts)', () => {
  it('no data lets a run start: no file, no window, a window without a share, a Vendor signed out', () => {
    const none = known({})
    expect(mayStart(claude(), none)).toEqual({ ok: true })
    expect(mayStart(claude(), { ...none, limits: new LimitsTracker({ dataDir: join(root, 'no such folder') }) })).toEqual({ ok: true })
    expect(mayStart(claude(), known({ five_hour: { status: 'allowed' } }))).toEqual({ ok: true })
    expect(mayStart(codex(), known({ five_hour: { utilization: 1, status: 'rejected' } }))).toEqual({ ok: true })
  })

  it('a window whose reset time has passed is not counted', () => {
    expect(mayStart(claude(), known({ five_hour: { utilization: 0.99, resetsAt: inHours(0) } }))).toEqual({ ok: true })
    expect(mayStart(claude(), known({ five_hour: { utilization: 0.99, status: 'rejected', resetsAt: inHours(-1) } }))).toEqual({ ok: true })
  })

  it('a window without a reset time is counted for an hour after it came', () => {
    const came = (ago: number) => known({ five_hour: { utilization: 0.99, resetsAt: null, receivedAt: NOW - ago } })
    expect(mayStart(claude(), came(LIMITS_STATUS_TTL_MS - 1)).ok).toBe(false)
    expect(mayStart(claude(), came(LIMITS_STATUS_TTL_MS))).toEqual({ ok: true })
  })

  it('a refused window is used up: no run starts, without a share, with the threshold off, and of any name', () => {
    expect(mayStart(claude(), known({ five_hour: { status: 'rejected' } }))).toEqual({ ok: false, window: '5-hour', share: 100, threshold: 80 })
    expect(mayStart(claude(), known({ seven_day: { status: 'rejected', utilization: 0.97 } }))).toEqual({ ok: false, window: '7-day', share: 100, threshold: 100 })
    expect(mayStart(claude(), known({ seven_day_opus: { status: 'rejected' } }))).toEqual({ ok: false, window: '7-day opus', share: 100, threshold: 100 })
    expect(mayStart(codex(), knownCodex({ primary: primary(10), secondary: secondary(104) }))).toEqual({ ok: false, window: 'weekly', share: 104, threshold: 100 })
  })

  it("a warning is not a threshold: the person's threshold decides", () => {
    expect(mayStart(claude(), known({ five_hour: { status: 'allowed_warning', utilization: 0.6 }, seven_day: { status: 'allowed_warning', utilization: 0.9 } }))).toEqual({ ok: true })
  })

  it('the share of a window of one model is under no threshold: only the 5 hours and the 7 days are', () => {
    expect(mayStart(claude({ fiveHour: 50, week: 50 }), known({ seven_day_opus: { utilization: 0.9 }, overage: { utilization: 0.9 } }))).toEqual({ ok: true })
  })

  it('of several windows the one that holds the run the longest is named', () => {
    const both = { five_hour: { utilization: 0.9, resetsAt: inHours(2) }, seven_day: { utilization: 0.9, resetsAt: inHours(40) } }
    expect(mayStart(claude(), known(both, { week: 85 }))).toEqual({ ok: false, window: '7-day', share: 90, threshold: 85 })
    const sooner = { five_hour: { utilization: 0.9, resetsAt: inHours(4) }, seven_day: { utilization: 0.9, resetsAt: inHours(1) } }
    expect(mayStart(claude(), known(sooner, { week: 85 }))).toEqual({ ok: false, window: '5-hour', share: 90, threshold: 80 })
  })
})

// worfy-polish ticket 528: the store as the app fills it, asked by a Schedule and by the check of the Assistant's calls.
describe('a week that was refused', () => {
  const RESETS = NOW + 100 * HOUR
  const tracker = (now: () => number): LimitsTracker => {
    const dir = join(root, String(++made))
    mkdirSync(dir)
    return new LimitsTracker({ dataDir: dir, now })
  }
  const refuse = (limits: LimitsTracker): void => limits.recordSdkMessage({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', resetsAt: RESETS / 1000, utilization: 1 } })
  const answers = (limits: LimitsTracker, now: number) => [mayStart(claude(), { limits, settings: {}, now }).ok, limitsCheck(limits.snapshot(), 'on-demand', now).ok]
  const usage = (percent: number) => ({ rate_limits: { five_hour: { utilization: 3, resets_at: new Date(NOW + 4 * HOUR).toISOString() }, seven_day: { utilization: percent, resets_at: new Date(RESETS).toISOString() } } })

  it('and reset early, with the same reset time, lets a Schedule and the Assistant go at once', () => {
    let now = NOW
    const limits = tracker(() => now)
    refuse(limits)
    expect(answers(limits, now)).toEqual([false, false])
    now += HOUR
    limits.record(limitUpdatesFromUsage(usage(20), now))
    expect(answers(limits, now)).toEqual([true, true])
    refuse(limits)
    expect(answers(limits, now)).toEqual([false, false])
  })

  it('and reset early: a terminal that draws its old numbers again holds no Schedule, up to the threshold of the week (ticket 570)', () => {
    let now = NOW
    const limits = tracker(() => now)
    refuse(limits)
    now += HOUR
    limits.record(limitUpdatesFromUsage(usage(20), now))
    now += HOUR
    limits.record(limitUpdatesFromStatusline({ seven_day: { used_percentage: 100, resets_at: RESETS / 1000 } }, now))
    expect(mayStart(claude({ fiveHour: 80, week: 90 }), { limits, settings: {}, now })).toEqual({ ok: true })
    limits.record(limitUpdatesFromUsage(usage(95), now))
    expect(mayStart(claude({ fiveHour: 80, week: 90 }), { limits, settings: {}, now })).toEqual({ ok: false, window: '7-day', share: 95, threshold: 90 })
  })

  it('holds them on while only the 5-hour window is free, for an old answer and for one without a share', () => {
    let now = NOW
    const limits = tracker(() => now)
    refuse(limits)
    limits.record(limitUpdatesFromUsage(usage(20), NOW - 1))
    now += HOUR
    limits.recordSdkMessage({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: (NOW + 4 * HOUR) / 1000, utilization: 0.04, unifiedWindows: { seven_day: { resetsAt: RESETS / 1000 } } } })
    expect(answers(limits, now)).toEqual([false, false])
  })

  it('told by a clock ten days ahead, is told anew once the clock is right, not ten days later', () => {
    let now = NOW + 240 * HOUR
    const limits = tracker(() => now)
    const share = (utilization: number): void => limits.recordSdkMessage({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization } })
    share(0.99)
    now = NOW
    share(0.1)
    expect(limits.snapshot().windows.five_hour).toMatchObject({ utilization: 0.1, receivedAt: NOW })
  })
})

it("the app's own sources: limits.json and app-settings.json of WORFY_DATA_DIR, at main's clock", () => {
  writeLimits(env.dataDir, { five_hour: { utilization: 0.65 } }, Date.now())
  writeFileSync(join(env.dataDir, 'app-settings.json'), JSON.stringify({ scheduleLimits: { fiveHour: 60 } }))
  expect(mayStart(claude())).toEqual({ ok: false, window: '5-hour', share: 65, threshold: 60 })
  expect(mayStart(claude({ fiveHour: 70, week: null }))).toEqual({ ok: true })
})
