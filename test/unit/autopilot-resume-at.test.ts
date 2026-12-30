// When an Autopilot run continues after a refusal by the Limits (worfy-daily ticket 05): reset times
// in seconds and milliseconds, the 5-hour and the 7-day window, no reset time, and the wait's limit.
import { describe, expect, it } from 'vitest'
import type { LimitsState, LimitWindowState } from '../../src/shared/agent/limits'
import { isLimitsMessage, isLimitsRefusalText, isPassingRateLimit, MAX_WAIT_MS, RATE_LIMITED, RECHECK_MS, RESUME_MARGIN_MS, resumeAt, toMs } from '../../src/shared/autopilot/resume-at'

const NOW = Date.UTC(2026, 9, 6, 1, 0, 0)
const H = 3_600_000
const S = (ms: number): number => ms / 1000

const win = (resetsAtS: number | null, status: string | null = null): LimitWindowState => ({ utilization: null, resetsAt: resetsAtS, status, receivedAt: NOW - 1000, source: 'sdk' })
const limits = (windows: Record<string, LimitWindowState> = {}): LimitsState => ({ windows })

describe('toMs', () => {
  it('reads Unix seconds and milliseconds', () => {
    expect(toMs(1791184200)).toBe(1791184200000)
    expect(toMs(1791184200000)).toBe(1791184200000)
  })
})

describe('resumeAt', () => {
  it('continues at the reported reset of the 5-hour window, in seconds, plus the margin', () => {
    const reset = NOW + 2 * H
    expect(resumeAt({ hit: { window: 'five_hour', resetsAt: S(reset) }, limits: limits(), now: NOW, since: NOW })).toEqual({ kind: 'at', at: reset + RESUME_MARGIN_MS, resetsAt: reset, window: 'five_hour' })
  })

  it('takes a reset time in milliseconds as it is', () => {
    const reset = NOW + 2 * H
    expect(resumeAt({ hit: { window: 'five_hour', resetsAt: reset }, limits: limits(), now: NOW, since: NOW })).toMatchObject({ kind: 'at', at: reset + RESUME_MARGIN_MS })
  })

  it('waits for the 7-day window within the limit, and gives up past it', () => {
    const near = NOW + 20 * H
    expect(resumeAt({ hit: { window: 'seven_day', resetsAt: S(near) }, limits: limits(), now: NOW, since: NOW })).toMatchObject({ kind: 'at', at: near + RESUME_MARGIN_MS })
    const far = NOW + 3 * 24 * H
    const plan = resumeAt({ hit: { window: 'seven_day', resetsAt: S(far) }, limits: limits(), now: NOW, since: NOW })
    expect(plan).toEqual({ kind: 'give-up', reason: `The Limits reset at ${new Date(far).toISOString()}, more than 24 h after the wait began` })
  })

  it('without a reset time in the event takes the window\'s one from limits.json', () => {
    const reset = NOW + H
    const state = limits({ five_hour: win(S(reset)), seven_day: win(S(NOW + 5 * H)) })
    expect(resumeAt({ hit: { window: 'five_hour', resetsAt: null }, limits: state, now: NOW, since: NOW })).toMatchObject({ kind: 'at', at: reset + RESUME_MARGIN_MS })
    expect(resumeAt({ hit: { window: 'seven_day', resetsAt: null }, limits: state, now: NOW, since: NOW })).toMatchObject({ kind: 'at', at: NOW + 5 * H + RESUME_MARGIN_MS })
  })

  it('with no window known takes the latest reset of the rejected windows in limits.json', () => {
    const state = limits({ five_hour: win(S(NOW + H), 'rejected'), seven_day: win(S(NOW + 3 * H), 'rejected'), seven_day_opus: win(S(NOW + 9 * H), 'allowed') })
    expect(resumeAt({ hit: { window: null, resetsAt: null }, limits: state, now: NOW, since: NOW })).toMatchObject({ kind: 'at', at: NOW + 3 * H + RESUME_MARGIN_MS })
  })

  it('a reported reset time already past counts as missing', () => {
    const state = limits({ five_hour: win(S(NOW + H)) })
    expect(resumeAt({ hit: { window: 'five_hour', resetsAt: S(NOW - H) }, limits: state, now: NOW, since: NOW })).toMatchObject({ kind: 'at', at: NOW + H + RESUME_MARGIN_MS })
    expect(resumeAt({ hit: { window: 'five_hour', resetsAt: S(NOW - H) }, limits: limits(), now: NOW, since: NOW })).toEqual({ kind: 'recheck', at: NOW + RECHECK_MS })
  })

  it('a reported reset already past does not wait for a later window that refuses nothing', () => {
    const hit = { window: 'seven_day', resetsAt: S(NOW - H) }
    const later = S(NOW + 72 * H)
    // mergeLimits keeps the window that began since (worfy-polish ticket 576): the refusal is not of that one.
    for (const room of [win(later, 'allowed'), win(later, 'allowed_warning'), { ...win(later), utilization: 0.01 }]) {
      for (const more of [{}, { farReset: 'wait' as const }]) {
        expect(resumeAt({ hit, limits: limits({ seven_day: room }), now: NOW, since: NOW, ...more })).toEqual({ kind: 'recheck', at: NOW + RECHECK_MS })
      }
      // A refusal that named no reset at all still takes the one of its window.
      expect(resumeAt({ hit: { ...hit, resetsAt: null }, limits: limits({ seven_day: room }), now: NOW, since: NOW, farReset: 'wait' })).toMatchObject({ kind: 'at', resetsAt: NOW + 72 * H })
    }
    // Refused itself, or used up, it is the one to wait for.
    for (const full of [win(later, 'rejected'), { ...win(later), utilization: 1 }]) {
      expect(resumeAt({ hit, limits: limits({ seven_day: full }), now: NOW, since: NOW, farReset: 'wait' })).toMatchObject({ kind: 'at', resetsAt: NOW + 72 * H, window: 'seven_day' })
    }
  })

  // worfy-polish ticket 583.
  it('a reported reset already past, its window known to have room, does not wait for another refused window either', () => {
    const hit = { window: 'five_hour', resetsAt: S(NOW - H) }
    const opus = win(S(NOW + 96 * H), 'rejected')
    for (const more of [{}, { farReset: 'wait' as const }]) {
      for (const room of [win(S(NOW + 4 * H), 'allowed'), win(null, 'allowed'), { ...win(S(NOW + 4 * H)), utilization: 0.02 }]) {
        expect(resumeAt({ hit, limits: limits({ five_hour: room, seven_day_opus: opus }), now: NOW, since: NOW, ...more })).toEqual({ kind: 'recheck', at: NOW + RECHECK_MS })
      }
    }
    // Nothing known of its window now, or known used up: the refused one is waited for, as before.
    for (const five_hour of [win(S(NOW - H), 'allowed'), win(null, 'rejected'), win(null)]) {
      expect(resumeAt({ hit, limits: limits({ five_hour, seven_day_opus: opus }), now: NOW, since: NOW, farReset: 'wait' })).toMatchObject({ kind: 'at', window: 'seven_day_opus' })
    }
    // A refusal that named no reset has not told that its window is over.
    expect(resumeAt({ hit: { ...hit, resetsAt: null }, limits: limits({ five_hour: win(null, 'allowed'), seven_day_opus: opus }), now: NOW, since: NOW, farReset: 'wait' })).toMatchObject({ kind: 'at', window: 'seven_day_opus' })
  })

  // worfy-polish ticket 583.
  it('refused again by its text alone after such a try, it waits for the window that refuses now, never for one with room', () => {
    const hit = { window: 'seven_day', resetsAt: S(NOW - H), byText: true as const }
    const room = win(S(NOW + 144 * H), 'allowed')
    const refused = { kind: 'at', at: NOW + 2 * H + RESUME_MARGIN_MS, resetsAt: NOW + 2 * H, window: 'five_hour' }
    const recheck = { kind: 'recheck', at: NOW + RECHECK_MS }
    for (const more of [{}, { farReset: 'wait' as const }]) {
      const again = { now: NOW, since: NOW - RECHECK_MS, triedAt: NOW - RECHECK_MS, ...more }
      const both = limits({ seven_day: room, five_hour: win(S(NOW + 2 * H), 'rejected') })
      expect(resumeAt({ hit, limits: both, now: NOW, since: NOW, ...more })).toEqual(recheck)
      expect(resumeAt({ hit, limits: both, ...again })).toEqual(refused)
      // An event of the turn told the reset that has passed: the refusal is of that window, whatever was tried.
      expect(resumeAt({ hit: { window: 'seven_day', resetsAt: S(NOW - H) }, limits: both, ...again })).toEqual(recheck)
      // Nothing refuses: a try every 30 minutes up to the deadline.
      const free = limits({ seven_day: room, five_hour: win(S(NOW + 3 * H), 'allowed') })
      expect(resumeAt({ hit, limits: free, ...again })).toEqual(recheck)
      expect(resumeAt({ hit, limits: free, ...again, since: NOW - MAX_WAIT_MS + 60_000 })).toEqual({ kind: 'recheck', at: NOW + 60_000 })
      expect(resumeAt({ hit, limits: free, ...again, since: NOW - MAX_WAIT_MS })).toMatchObject({ kind: 'give-up' })
      // Its own window refuses anew, or is used up: that one.
      for (const full of [win(S(NOW + 2 * H), 'rejected'), { ...win(S(NOW + 2 * H)), utilization: 1 }]) {
        expect(resumeAt({ hit: { ...hit, window: 'five_hour' }, limits: limits({ five_hour: full, seven_day: room }), ...again })).toEqual(refused)
      }
      // The refusal told before was lifted, or named no reset: the window has room now, and is not waited for either.
      for (const resetsAt of [S(NOW + 100 * H), null]) {
        expect(resumeAt({ hit: { ...hit, resetsAt }, limits: free, now: NOW, since: NOW, ...more })).toEqual(recheck)
        expect(resumeAt({ hit: { ...hit, resetsAt }, limits: both, ...again })).toEqual(refused)
      }
    }
  })

  // worfy-polish ticket 603.
  describe('the week of a model', () => {
    const opus = win(S(NOW + 96 * H), 'rejected')
    const room = win(S(NOW + 4 * H), 'allowed')
    const byText = { window: 'five_hour', resetsAt: S(NOW - H), byText: true as const }
    const again = { now: NOW, since: NOW - RECHECK_MS, triedAt: NOW - RECHECK_MS, farReset: 'wait' as const }

    it('is not waited for by a Session on another model, whoever named it', () => {
      const recheck = { kind: 'recheck', at: NOW + RECHECK_MS }
      const state = limits({ five_hour: room, seven_day_opus: opus })
      for (const hit of [byText, { window: null, resetsAt: null }, { window: 'seven_day_opus', resetsAt: opus.resetsAt }, { window: 'seven_day_opus', resetsAt: null }]) {
        expect(resumeAt({ hit, limits: state, model: 'claude-sonnet-5-0', ...again }), JSON.stringify(hit)).toEqual(recheck)
      }
      // Another window that refuses is still waited for, though it resets sooner.
      const five = limits({ five_hour: win(S(NOW + 2 * H), 'rejected'), seven_day_opus: opus })
      expect(resumeAt({ hit: { window: null, resetsAt: null }, limits: five, model: 'claude-sonnet-5-0', ...again })).toMatchObject({ kind: 'at', window: 'five_hour' })
    })

    it('is waited for on its own model, on one worfy does not know, and when no model is known', () => {
      for (const model of ['claude-opus-5-6[1m]', 'Opus 5.6', 'my-gateway-model', null, undefined]) {
        const state = limits({ five_hour: room, seven_day_opus: opus })
        expect(resumeAt({ hit: byText, limits: state, ...(model === undefined ? {} : { model }), ...again }), String(model)).toMatchObject({ kind: 'at', window: 'seven_day_opus' })
      }
      // A week that names no model known counts for every one.
      const included = limits({ seven_day_overage_included: opus })
      expect(resumeAt({ hit: byText, limits: included, model: 'claude-sonnet-5-0', ...again })).toMatchObject({ kind: 'at', window: 'seven_day_overage_included' })
    })
  })

  // worfy-polish ticket 603.
  describe('refused by the text alone, and nothing known to refuse', () => {
    // As a terminal draws it: the share may be of its own last answer, before the refusal.
    const share = (hours: number, utilization = 0.3): LimitWindowState => ({ ...win(S(NOW + hours * H)), utilization, source: 'statusline' })
    const none = { window: null, resetsAt: null }
    const byText = { window: 'five_hour', resetsAt: S(NOW + 4 * H), byText: true as const }
    const five = { kind: 'at', at: NOW + 3 * H + RESUME_MARGIN_MS, resetsAt: NOW + 3 * H, window: 'five_hour' }
    const recheck = { kind: 'recheck', at: NOW + RECHECK_MS }
    const modes = [{}, { farReset: 'wait' as const }]

    it('one try after 30 minutes, then the next reset of a window that has a share and no status', () => {
      const state = limits({ seven_day: share(20), five_hour: share(3) })
      for (const more of modes) {
        for (const hit of [none, byText]) {
          expect(resumeAt({ hit, limits: state, now: NOW, since: NOW, ...more })).toEqual(recheck)
          expect(resumeAt({ hit, limits: state, now: NOW, since: NOW - RECHECK_MS, triedAt: NOW - RECHECK_MS, ...more })).toEqual(five)
        }
        // An event told that a window refuses and named a reset that has passed: a try is right, no wait for another one.
        expect(resumeAt({ hit: { window: 'five_hour', resetsAt: S(NOW - H) }, limits: state, now: NOW, since: NOW - RECHECK_MS, triedAt: NOW - RECHECK_MS, ...more })).toEqual(recheck)
      }
    })

    it('never the reset of a window told to have room, nor of the week of another model', () => {
      const state = limits({ five_hour: win(S(NOW + 3 * H), 'allowed'), seven_day_opus: share(5), seven_day: win(S(NOW + 9 * H), 'allowed_warning') })
      expect(resumeAt({ hit: none, limits: state, model: 'claude-sonnet-5-0', now: NOW, since: NOW - RECHECK_MS, triedAt: NOW - RECHECK_MS, farReset: 'wait' })).toEqual(recheck)
    })

    it('never one whose room the agent itself or the usage request told of since the refusal; a share of before it is no such word', () => {
      const triedAt = NOW - RECHECK_MS
      const plan = (window: LimitWindowState, more: object = {}) => resumeAt({ hit: none, limits: limits({ seven_day: window }), now: NOW, since: triedAt, triedAt, ...more })
      const week = { kind: 'at', at: NOW + 20 * H + RESUME_MARGIN_MS, resetsAt: NOW + 20 * H, window: 'seven_day' }
      for (const more of modes) {
        for (const source of ['sdk', 'usage']) {
          for (const receivedAt of [triedAt, NOW - 60_000]) expect(plan({ ...share(20, 0.1), source, receivedAt }, more), `${source} ${receivedAt}`).toEqual(recheck)
          expect(plan({ ...share(20, 0.1), source, receivedAt: triedAt - 1 }, more)).toEqual(week)
          // It names no share: no word of room.
          expect(plan({ ...share(20), utilization: null, source, receivedAt: NOW }, more)).toEqual(week)
        }
        expect(plan({ ...share(20, 0.1), receivedAt: NOW }, more)).toEqual(week)
      }
      // Nor is it waited for after the 24 hours of tries: the run stops with the reason, as before.
      const far = { ...share(116, 0.1), source: 'usage', receivedAt: NOW - 60_000 }
      expect(plan(far, { since: NOW - MAX_WAIT_MS, farReset: 'wait' })).toMatchObject({ kind: 'give-up' })
    })

    it('a reset past the 24 hours: the tries go on until then, and with Auto-continue on it is waited for after them, not given up', () => {
      const state = limits({ seven_day: share(120) })
      for (const more of modes) expect(resumeAt({ hit: none, limits: state, now: NOW, since: NOW - RECHECK_MS, triedAt: NOW - RECHECK_MS, ...more })).toEqual(recheck)
      const late = { hit: none, limits: state, now: NOW, since: NOW - MAX_WAIT_MS, triedAt: NOW - RECHECK_MS }
      expect(resumeAt(late)).toMatchObject({ kind: 'give-up' })
      expect(resumeAt({ ...late, farReset: 'wait' })).toEqual({ kind: 'at', at: NOW + 120 * H + RESUME_MARGIN_MS, resetsAt: NOW + 120 * H, window: 'seven_day', far: true })
    })

    it('a window known used up refuses, though no status came: it is waited for at once', () => {
      const state = limits({ five_hour: share(3, 1), seven_day: share(1) })
      expect(resumeAt({ hit: none, limits: state, now: NOW, since: NOW })).toEqual(five)
    })
  })

  it('with no reset time anywhere checks again after RECHECK_MS, never past the limit', () => {
    const state = limits({ five_hour: win(S(NOW - H), 'rejected') })
    expect(resumeAt({ hit: { window: null, resetsAt: null }, limits: state, now: NOW, since: NOW })).toEqual({ kind: 'recheck', at: NOW + RECHECK_MS })
    const since = NOW - MAX_WAIT_MS + 60_000
    expect(resumeAt({ hit: { window: null, resetsAt: null }, limits: limits(), now: NOW, since })).toEqual({ kind: 'recheck', at: since + MAX_WAIT_MS })
  })

  it('gives up once the wait has lasted MAX_WAIT_MS since its first refusal', () => {
    const since = NOW - MAX_WAIT_MS
    const plan = resumeAt({ hit: { window: 'five_hour', resetsAt: S(NOW + H) }, limits: limits(), now: NOW, since })
    expect(plan).toEqual({ kind: 'give-up', reason: `Waited for the Limits since ${new Date(since).toISOString()}, longer than 24 h` })
    // A millisecond before the limit the wait still goes on: it checks again at the limit.
    expect(resumeAt({ hit: { window: null, resetsAt: null }, limits: limits(), now: NOW, since: since + 1 })).toEqual({ kind: 'recheck', at: NOW + 1 })
  })

  it('a reset exactly at the limit still waits', () => {
    const since = NOW
    const reset = since + MAX_WAIT_MS - RESUME_MARGIN_MS
    expect(resumeAt({ hit: { window: 'seven_day', resetsAt: reset }, limits: limits(), now: NOW, since })).toMatchObject({ kind: 'at', at: since + MAX_WAIT_MS })
    expect(resumeAt({ hit: { window: 'seven_day', resetsAt: reset + 1 }, limits: limits(), now: NOW, since })).toMatchObject({ kind: 'give-up' })
  })
})

describe('a passing 429 of the API (worfy-polish ticket 419)', () => {
  it('is checked again after RECHECK_MS whatever the windows say, with Auto-continue too, and given up at the limit', () => {
    const state = limits({ seven_day_opus: win(S(NOW + 96 * H), 'rejected'), five_hour: win(S(NOW + H), 'rejected') })
    for (const farReset of [{}, { farReset: 'wait' as const }]) {
      expect(resumeAt({ hit: RATE_LIMITED, limits: state, now: NOW, since: NOW, ...farReset })).toEqual({ kind: 'recheck', at: NOW + RECHECK_MS })
      expect(resumeAt({ hit: RATE_LIMITED, limits: state, now: NOW, since: NOW - MAX_WAIT_MS + 60_000, ...farReset })).toEqual({ kind: 'recheck', at: NOW + 60_000 })
      const since = NOW - MAX_WAIT_MS
      expect(resumeAt({ hit: RATE_LIMITED, limits: state, now: NOW, since, ...farReset })).toEqual({ kind: 'give-up', reason: `The API has limited requests since ${new Date(since).toISOString()}, longer than 24 h` })
    }
  })

  it('is told by its text: neither a refusal of the Limits nor another error', () => {
    expect(isPassingRateLimit('API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited')).toBe(true)
    expect(isPassingRateLimit('API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}')).toBe(true)
    expect(isPassingRateLimit("You've hit your weekly limit · resets Thu 9am")).toBe(false)
    expect(isPassingRateLimit('API Error: 500 Internal server error')).toBe(false)
    expect(isPassingRateLimit(null)).toBe(false)
  })
})

describe('isLimitsRefusalText', () => {
  it('is a refusal of the Limits, and no rate limiting of the API', () => {
    expect(isLimitsRefusalText("You've hit your weekly limit · resets Thu 9am")).toBe(true)
    expect(isLimitsRefusalText('API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited')).toBe(false)
    expect(isLimitsRefusalText('Server is temporarily limiting requests (not your usage limit) · Rate limited')).toBe(false)
    expect(isLimitsRefusalText('API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}')).toBe(false)
    expect(isLimitsRefusalText('Prompt is too long')).toBe(false)
    expect(isLimitsRefusalText(null)).toBe(false)
  })
})

describe('isLimitsMessage', () => {
  it('tells the error texts of a refusal by the Limits', () => {
    expect(isLimitsMessage("You've hit your limit · resets 3pm (Europe/Berlin)")).toBe(true)
    expect(isLimitsMessage("You've hit your weekly limit · resets Thu 9am")).toBe(true)
    expect(isLimitsMessage('Claude AI usage limit reached|1791184200')).toBe(true)
    expect(isLimitsMessage('API Error: rate_limit')).toBe(true)
  })

  it('does not take other errors for one', () => {
    expect(isLimitsMessage(null)).toBe(false)
    expect(isLimitsMessage('Not logged in · Please run /login')).toBe(false)
    expect(isLimitsMessage('Prompt is too long')).toBe(false)
    expect(isLimitsMessage('error_during_execution')).toBe(false)
  })
})

// worfy-retry ticket 05: the windows differ by plan (the owner's top plan has no `five_hour`, only
// `seven_day` or no window at all), and the Auto-continue switch decides a reset more than 24 h away.
describe('resumeAt with the Auto-continue switch (worfy-retry ticket 05)', () => {
  const SWITCH = [{ name: 'off', farReset: undefined }, { name: 'on', farReset: 'wait' as const }]

  it.each(SWITCH)('switch $name: the Limits have five_hour and seven_day, the five_hour refused → its reset plus the margin', ({ farReset }) => {
    const reset = NOW + 2 * H
    const state = limits({ five_hour: win(S(reset), 'rejected'), seven_day: win(S(NOW + 4 * 24 * H), 'allowed') })
    expect(resumeAt({ hit: { window: 'five_hour', resetsAt: S(reset) }, limits: state, now: NOW, since: NOW, farReset })).toEqual({ kind: 'at', at: reset + RESUME_MARGIN_MS, resetsAt: reset, window: 'five_hour' })
    // The event without a time: the five_hour of limits.json, not the later seven_day.
    expect(resumeAt({ hit: { window: 'five_hour', resetsAt: null }, limits: state, now: NOW, since: NOW, farReset })).toEqual({ kind: 'at', at: reset + RESUME_MARGIN_MS, resetsAt: reset, window: 'five_hour' })
  })

  it.each(SWITCH)('switch $name: only seven_day (the top plan) → the seven_day reset; five_hour is needed nowhere', ({ farReset }) => {
    const reset = NOW + 6 * H
    const state = limits({ seven_day: win(S(reset), 'rejected') })
    expect(resumeAt({ hit: { window: 'seven_day', resetsAt: S(reset) }, limits: state, now: NOW, since: NOW, farReset })).toEqual({ kind: 'at', at: reset + RESUME_MARGIN_MS, resetsAt: reset, window: 'seven_day' })
    // Neither the event's window nor its time: the rejected seven_day of limits.json names both.
    expect(resumeAt({ hit: { window: null, resetsAt: null }, limits: state, now: NOW, since: NOW, farReset })).toEqual({ kind: 'at', at: reset + RESUME_MARGIN_MS, resetsAt: reset, window: 'seven_day' })
  })

  it.each(SWITCH)('switch $name: no window at all → recheck after 30 minutes', ({ farReset }) => {
    expect(RECHECK_MS).toBe(30 * 60_000)
    expect(resumeAt({ hit: { window: null, resetsAt: null }, limits: limits(), now: NOW, since: NOW, farReset })).toEqual({ kind: 'recheck', at: NOW + RECHECK_MS })
    // The rechecks stay within the 24 h of the wait, whatever the switch.
    expect(resumeAt({ hit: { window: null, resetsAt: null }, limits: limits(), now: NOW, since: NOW - MAX_WAIT_MS, farReset })).toMatchObject({ kind: 'give-up' })
  })

  it.each(SWITCH)('switch $name: a quota without a reset → no wait, the run stops with the reason', ({ farReset }) => {
    const state = limits({ seven_day: win(S(NOW + 6 * H), 'rejected') })
    expect(resumeAt({ hit: { window: null, resetsAt: null, quota: true }, limits: state, now: NOW, since: NOW, farReset })).toEqual({ kind: 'quota' })
  })

  it('a reset in 3 days: off → give-up (as before the switch), on → at the reset', () => {
    const far = NOW + 3 * 24 * H
    const hit = { window: 'seven_day', resetsAt: S(far) }
    expect(resumeAt({ hit, limits: limits(), now: NOW, since: NOW })).toEqual({ kind: 'give-up', reason: `The Limits reset at ${new Date(far).toISOString()}, more than 24 h after the wait began` })
    expect(resumeAt({ hit, limits: limits(), now: NOW, since: NOW, farReset: 'wait' })).toEqual({ kind: 'at', at: far + RESUME_MARGIN_MS, resetsAt: far, window: 'seven_day', far: true })
    // On, a wait that has already lasted a day still waits for a known reset.
    expect(resumeAt({ hit, limits: limits(), now: NOW, since: NOW - MAX_WAIT_MS, farReset: 'wait' })).toMatchObject({ kind: 'at', at: far + RESUME_MARGIN_MS })
    expect(resumeAt({ hit, limits: limits(), now: NOW, since: NOW - MAX_WAIT_MS })).toMatchObject({ kind: 'give-up' })
  })
})
