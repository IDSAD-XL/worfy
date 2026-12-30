// Limits from rate_limit_event messages and the status line bridge file:
// src/shared/agent/limits.ts merges them per window and turns the result into the two bars.
import { describe, expect, it } from 'vitest'
import { agentEvent } from '../../src/shared/agent/events'
import { sdkMessageToEvents } from '../../src/shared/vendors/claude/events'
import {
  doubtsOf,
  emptyLimits,
  limitBars,
  limitsStateSchema,
  limitUpdatesFromSdk,
  limitUpdatesFromStatusline,
  limitUpdatesFromUsage,
  limitsStampedBy,
  limitWindows,
  mergeLimits,
  modelsWaiting,
  roomToldSince,
  vendorLimitBars,
  withoutAnswer,
  type LimitsState,
  type LimitWindow,
  type LimitWindowState,
} from '../../src/shared/agent/limits'

const AT = Date.UTC(2026, 9, 5, 5, 0) // Mon 2026-10-05 05:00 UTC
const TZ = 'UTC'

describe('a rate_limit_event without utilization and resetsAt', () => {
  const message = { type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'five_hour' } }

  it('becomes a window with its status and nothing else', () => {
    expect(limitUpdatesFromSdk(message, AT)).toEqual([
      { window: 'five_hour', state: { utilization: null, resetsAt: null, status: 'allowed_warning', receivedAt: AT, source: 'sdk' } },
    ])
  })

  it('shows the status in words, without a share or a reset time', () => {
    const state = mergeLimits(emptyLimits(), limitUpdatesFromSdk(message, AT))
    const [fiveHour, sevenDay] = limitBars(state, AT, { timeZone: TZ }) ?? []
    expect(fiveHour).toMatchObject({ window: 'five_hour', label: '5-hour', percent: null, value: 'near limit', resets: null, asOf: null, level: 'working' })
    expect(sevenDay).toMatchObject({ window: 'seven_day', label: '7-day', percent: null, value: 'no data', resets: null, level: 'normal' })
  })
})

/**
 * A hand-made rate_limit_event in the shape recorded in test/fixtures/sdk-messages/init.jsonl
 * (Claude Code 2.1.289); its numbers are not the recorded ones, so the two windows differ clearly.
 */
const recorded = {
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed',
    resetsAt: 1791184200,
    rateLimitType: 'five_hour',
    overageStatus: 'rejected',
    isUsingOverage: false,
    unifiedWindows: { five_hour: { utilization: 0.62, resetsAt: 1791184200 }, seven_day: { utilization: 0.38, resetsAt: 1791795600 } },
  },
  uuid: '00000000-0000-4000-8000-000000000009',
  session_id: '00000000-0000-4000-8000-000000000003',
}

describe('limitUpdatesFromSdk', () => {
  it('reads both windows; the status belongs to the rateLimitType window only', () => {
    expect(limitUpdatesFromSdk(recorded, AT)).toEqual([
      { window: 'seven_day', state: { utilization: 0.38, resetsAt: 1791795600, status: null, receivedAt: AT, source: 'sdk' } },
      { window: 'five_hour', state: { utilization: 0.62, resetsAt: 1791184200, status: 'allowed', receivedAt: AT, source: 'sdk' } },
    ])
  })

  it('falls back to the top-level utilization and resetsAt without unifiedWindows', () => {
    const message = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', utilization: 0.97, resetsAt: 1791795600 } }
    expect(limitUpdatesFromSdk(message, AT)).toEqual([
      { window: 'seven_day', state: { utilization: 0.97, resetsAt: 1791795600, status: 'rejected', receivedAt: AT, source: 'sdk' } },
    ])
  })

  it('keeps other limit types under their own name', () => {
    const message = { type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day_opus', utilization: 0.7 } }
    expect(limitUpdatesFromSdk(message, AT).map((update) => update.window)).toEqual(['seven_day_opus'])
  })

  it('treats fields of the wrong type, negative and non-finite numbers as missing', () => {
    const message = {
      type: 'rate_limit_event',
      rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: '62%', resetsAt: -1, unifiedWindows: { five_hour: 'x', seven_day: { utilization: Infinity, resetsAt: 'Thu' } } },
    }
    expect(limitUpdatesFromSdk(message, AT)).toEqual([
      { window: 'seven_day', state: { utilization: null, resetsAt: null, status: null, receivedAt: AT, source: 'sdk' } },
      { window: 'five_hour', state: { utilization: null, resetsAt: null, status: 'allowed', receivedAt: AT, source: 'sdk' } },
    ])
  })

  it('ignores other messages and a rate_limit_event without a status', () => {
    expect(limitUpdatesFromSdk({ type: 'result', subtype: 'success' }, AT)).toEqual([])
    expect(limitUpdatesFromSdk({ type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'five_hour' } }, AT)).toEqual([])
    expect(limitUpdatesFromSdk(null, AT)).toEqual([])
    expect(limitUpdatesFromSdk('rate_limit_event', AT)).toEqual([])
  })
})

describe('limitUpdatesFromStatusline', () => {
  it('turns used_percentage into a share and drops keys it does not know', () => {
    const value = { five_hour: { used_percentage: 29, resets_at: 1791202800, extra: 1 }, seven_day: { used_percentage: 9, resets_at: 1791777600 }, other: {} }
    expect(limitUpdatesFromStatusline(value, AT)).toEqual([
      { window: 'five_hour', state: { utilization: 0.29, resetsAt: 1791202800, status: null, receivedAt: AT, source: 'statusline' } },
      { window: 'seven_day', state: { utilization: 0.09, resetsAt: 1791777600, status: null, receivedAt: AT, source: 'statusline' } },
    ])
  })

  it('skips a window that is missing or carries nothing usable', () => {
    expect(limitUpdatesFromStatusline({ five_hour: { used_percentage: 'a lot' } }, AT)).toEqual([])
    expect(limitUpdatesFromStatusline({ seven_day: { resets_at: 1791777600 } }, AT)).toEqual([
      { window: 'seven_day', state: { utilization: null, resetsAt: 1791777600, status: null, receivedAt: AT, source: 'statusline' } },
    ])
    expect(limitUpdatesFromStatusline(null, AT)).toEqual([])
    expect(limitUpdatesFromStatusline([1, 2], AT)).toEqual([])
  })
})

describe('mergeLimits', () => {
  const window = (utilization: number, receivedAt: number, source: 'sdk' | 'statusline' = 'sdk') => ({ utilization, resetsAt: 1791184200, status: null, receivedAt, source })

  it('lets a newer update replace the older one of the same window and keeps the others', () => {
    const first = mergeLimits(emptyLimits(), [
      { window: 'five_hour', state: window(0.1, AT) },
      { window: 'seven_day', state: window(0.3, AT) },
    ])
    const second = mergeLimits(first, [{ window: 'five_hour', state: window(0.2, AT + 1000, 'statusline') }])
    expect(second.windows.five_hour).toEqual({ ...window(0.2, AT + 1000, 'statusline'), roomToldAt: AT })
    expect(second.windows.seven_day).toEqual(window(0.3, AT))
  })

  it('does not let an older update undo a newer one', () => {
    const state = mergeLimits(emptyLimits(), [{ window: 'five_hour', state: window(0.5, AT) }])
    expect(mergeLimits(state, [{ window: 'five_hour', state: window(0.1, AT - 1) }])).toBe(state)
  })

  it('replaces the whole window: a newer event without a share drops the old share', () => {
    const state = mergeLimits(emptyLimits(), [{ window: 'five_hour', state: window(0.5, AT) }])
    const next = mergeLimits(state, [{ window: 'five_hour', state: { utilization: null, resetsAt: null, status: 'rejected', receivedAt: AT + 1, source: 'sdk' } }])
    expect(next.windows.five_hour).toMatchObject({ utilization: null, status: 'rejected' })
  })

  it('keeps the known reset time for an update without one while it is ahead, from either source, and drops it once passed', () => {
    const reset = 1791184200
    const known = mergeLimits(emptyLimits(), [{ window: 'seven_day', state: { utilization: 0.4, resetsAt: reset, status: 'allowed', receivedAt: AT, source: 'sdk' } }])
    const refusal = (receivedAt: number, source: 'sdk' | 'statusline' = 'sdk') => ({ window: 'seven_day', state: { utilization: null, resetsAt: null, status: 'rejected', receivedAt, source } })

    expect(mergeLimits(known, [refusal(reset * 1000 - 1)]).windows.seven_day).toEqual({ utilization: null, resetsAt: reset, status: 'rejected', receivedAt: reset * 1000 - 1, source: 'sdk' })
    expect(mergeLimits(known, [refusal(reset * 1000 - 1, 'statusline')]).windows.seven_day).toMatchObject({ resetsAt: reset, source: 'statusline' })
    // At the reset time or after it, the old time is no longer the window's.
    expect(mergeLimits(known, [refusal(reset * 1000)]).windows.seven_day).toMatchObject({ resetsAt: null, status: 'rejected' })
    // An update with its own reset time replaces the known one.
    const own = { ...refusal(AT + 1).state, resetsAt: reset + 60 }
    expect(mergeLimits(known, [{ window: 'seven_day', state: own }]).windows.seven_day).toEqual(own)
    // A window with nothing known keeps none.
    expect(mergeLimits(emptyLimits(), [refusal(AT)]).windows.seven_day).toMatchObject({ resetsAt: null })
  })

  describe('an update without a status (the status line bridge) after a status from the SDK', () => {
    // Both sources give the reset time in Unix seconds on the hour: 7-day 1791777600 in both
    // (recorded 2026-10-06). One window's reset time from the two may differ by up to an hour.
    const reset = 1791777600
    const warned = mergeLimits(emptyLimits(), [{ window: 'seven_day', state: { utilization: 0.45, resetsAt: reset, status: 'allowed_warning', receivedAt: AT, source: 'sdk' } }])
    const bridge = (resetsAt: number | null, receivedAt = AT + 1000) => limitUpdatesFromStatusline({ seven_day: { used_percentage: 33, resets_at: resetsAt } }, receivedAt)

    it('keeps the status while the window is the same: the same reset time, or one an hour apart at most', () => {
      expect(mergeLimits(warned, bridge(reset)).windows.seven_day).toEqual({ utilization: 0.33, resetsAt: reset, status: 'allowed_warning', receivedAt: AT + 1000, source: 'statusline', roomToldAt: AT })
      expect(mergeLimits(warned, bridge(reset + 3600)).windows.seven_day).toMatchObject({ status: 'allowed_warning', resetsAt: reset + 3600 })
      expect(mergeLimits(warned, bridge(reset - 3600)).windows.seven_day).toMatchObject({ status: 'allowed_warning' })
      // Without a reset time of its own the update takes the known one, which is still ahead.
      expect(mergeLimits(warned, bridge(null)).windows.seven_day).toMatchObject({ status: 'allowed_warning', resetsAt: reset })
      // The bar keeps its warning colour.
      expect(limitBars(mergeLimits(warned, bridge(reset)), AT + 1000, { timeZone: TZ })?.[1]).toMatchObject({ value: '33%', level: 'working' })
    })

    it('drops the status in a new window: another reset time, or the known one passed', () => {
      expect(mergeLimits(warned, bridge(reset + 3601)).windows.seven_day).toMatchObject({ status: null, resetsAt: reset + 3601 })
      expect(mergeLimits(warned, bridge(reset + 7 * 24 * 3600)).windows.seven_day).toMatchObject({ status: null })
      expect(mergeLimits(warned, bridge(reset + 7 * 24 * 3600, reset * 1000)).windows.seven_day).toMatchObject({ status: null })
      expect(mergeLimits(warned, bridge(null, reset * 1000)).windows.seven_day).toMatchObject({ status: null, resetsAt: null })
      // A late file still naming the passed reset time does not bring the old window's status back.
      expect(mergeLimits(warned, bridge(reset, reset * 1000)).windows.seven_day).toMatchObject({ status: null, resetsAt: reset })
    })

    it('drops it when the window had no reset time to compare with', () => {
      const noReset = mergeLimits(emptyLimits(), [{ window: 'seven_day', state: { utilization: null, resetsAt: null, status: 'allowed_warning', receivedAt: AT, source: 'sdk' } }])
      expect(mergeLimits(noReset, bridge(reset)).windows.seven_day).toMatchObject({ status: null })
    })

    it('lets a newer status replace the known one in the same window', () => {
      const allowed = { utilization: 0.4, resetsAt: reset, status: 'allowed', receivedAt: AT + 1000, source: 'sdk' as const }
      expect(mergeLimits(warned, [{ window: 'seven_day', state: allowed }]).windows.seven_day).toEqual(allowed)
    })
  })

  // worfy-polish ticket 528: what lifts a refusal, and what must not.
  describe('a refused window', () => {
    const reset = 1791777600
    const LATER = AT + 60_000
    const sdk = (info: Record<string, unknown>, receivedAt = LATER) => limitUpdatesFromSdk({ type: 'rate_limit_event', rate_limit_info: info }, receivedAt)
    const refused = mergeLimits(emptyLimits(), sdk({ status: 'rejected', rateLimitType: 'seven_day', resetsAt: reset, utilization: 1 }, AT))
    const week = (utilization: number | null, resets: number | null = reset) => ({ rate_limits: { seven_day: { utilization, resets_at: resets === null ? null : new Date(resets * 1000).toISOString() } } })
    const status = (updates: Parameters<typeof mergeLimits>[1]) => mergeLimits(refused, updates).windows.seven_day?.status
    /** An event about the 5-hour window that carries the week beside it. */
    const beside = (seven_day: Record<string, unknown>) => sdk({ status: 'allowed', rateLimitType: 'five_hour', resetsAt: AT / 1000 + 3600, unifiedWindows: { seven_day } })

    it('is free again by a share below 1 of the usage answer or of an event, with the same reset time (an early reset) or another (a raised plan)', () => {
      expect(mergeLimits(refused, limitUpdatesFromUsage(week(20), LATER)).windows.seven_day).toEqual({ utilization: 0.2, resetsAt: reset, status: null, receivedAt: LATER, source: 'usage', liftedUntil: reset * 1000 })
      expect(status(limitUpdatesFromUsage(week(99), LATER))).toBeNull()
      expect(status(limitUpdatesFromUsage(week(20, reset - 24 * 3600), LATER))).toBeNull()
      expect(status(beside({ utilization: 0.2, resetsAt: reset }))).toBeNull()
    })

    it('is free again, or refused, by the status an event gives beside another window', () => {
      expect(status(beside({ utilization: 0.2, resetsAt: reset, status: 'allowed' }))).toBe('allowed')
      expect(status(beside({ resetsAt: reset, status: 'allowed' }))).toBe('allowed')
      expect(status(beside({ utilization: 1, resetsAt: reset, status: 'rejected' }))).toBe('rejected')
      expect(mergeLimits(emptyLimits(), beside({ utilization: 1, resetsAt: reset, status: 'rejected' })).windows.seven_day?.status).toBe('rejected')
      // A word this build does not know is no permission.
      expect(status(beside({ resetsAt: reset, status: 'paused' }))).toBe('rejected')
    })

    it('stays refused by an update without a share, by a share of 1 and more, by news of another window', () => {
      expect(status(limitUpdatesFromUsage(week(null), LATER))).toBe('rejected')
      expect(status(beside({ resetsAt: reset }))).toBe('rejected')
      expect(status(limitUpdatesFromUsage(week(100), LATER))).toBe('rejected')
      expect(status(limitUpdatesFromUsage(week(104), LATER))).toBe('rejected')
      expect(status(sdk({ status: 'allowed', rateLimitType: 'five_hour', utilization: 0.1 }))).toBe('rejected')
      // An earlier reset time without a share is of a window before this one: the refusal keeps its own.
      expect(mergeLimits(refused, limitUpdatesFromUsage(week(null, reset - 24 * 3600), LATER)).windows.seven_day).toMatchObject({ status: 'rejected', resetsAt: reset })
    })

    it('stays refused by a word for the status that this build does not know', () => {
      const told = limitUpdatesFromSdk({ type: 'rate_limit_event', rate_limit_info: { status: 'queued', rateLimitType: 'five_hour' } }, AT + 1000)
      const refused = { windows: { five_hour: { utilization: 1, resetsAt: AT / 1000 + 3600, status: 'rejected', receivedAt: AT, source: 'sdk' } } }
      expect(told).toHaveLength(1)
      expect(mergeLimits(refused, told).windows.five_hour?.status).toBe('rejected')
    })

    it('stays refused by an answer older than the refusal', () => {
      expect(mergeLimits(refused, limitUpdatesFromUsage(week(20), AT - 1))).toBe(refused)
    })

    it('the status line says nothing of it, for a terminal draws the numbers of its own last answer; of a later window it does', () => {
      const line = (percent: number, resets: number) => limitUpdatesFromStatusline({ seven_day: { used_percentage: percent, resets_at: resets } }, LATER)
      expect(mergeLimits(refused, line(96, reset))).toBe(refused)
      expect(mergeLimits(refused, line(96, reset - 7 * 24 * 3600))).toBe(refused)
      expect(status(line(2, reset + 7 * 24 * 3600))).toBeNull()
    })

    it('without a reset time it counts for its hour: a share below 1 ends it; an update without one does not, nor makes the hour longer', () => {
      const noReset = mergeLimits(emptyLimits(), sdk({ status: 'rejected', rateLimitType: 'seven_day' }, AT))
      expect(mergeLimits(noReset, limitUpdatesFromUsage(week(20), LATER)).windows.seven_day?.status).toBeNull()
      expect(mergeLimits(noReset, limitUpdatesFromUsage(week(null), LATER)).windows.seven_day).toMatchObject({ status: 'rejected', resetsAt: reset })
      expect(mergeLimits(noReset, beside({})).windows.seven_day).toEqual(noReset.windows.seven_day)
      expect(mergeLimits(noReset, limitUpdatesFromUsage(week(null), AT + 3_600_000)).windows.seven_day?.status).toBeNull()
    })
  })

  // worfy-polish ticket 576: a source may be read late and tell of the window that is over.
  describe('an update of a window whose reset had passed as it came', () => {
    const HOUR = 3_600_000
    const NEXT = AT / 1000 + 5 * 3600
    const known = mergeLimits(emptyLimits(), [{ window: 'five_hour', state: { utilization: 0.95, resetsAt: NEXT, status: 'allowed_warning', receivedAt: AT, source: 'sdk' } }])
    const told = (over: Partial<LimitWindowState>) => [{ window: 'five_hour', state: { utilization: 0.4, resetsAt: AT / 1000 - 60, status: null, receivedAt: AT + 1000, source: 'statusline', ...over } }]

    it.each(['statusline', 'sdk', 'usage'])('from %s changes nothing while the known window is on', (source) => {
      expect(mergeLimits(known, told({ source }))).toBe(known)
      expect(mergeLimits(known, told({ source, status: 'rejected' }))).toBe(known)
      expect(mergeLimits(known, told({ source, resetsAt: (AT + HOUR) / 1000, receivedAt: AT + HOUR }))).toBe(known)
      expect(mergeLimits(known, told({ source, receivedAt: NEXT * 1000 - 1 }))).toBe(known)
    })

    it('is taken when the known window is over too, has no reset time, or there is none', () => {
      const late = told({ receivedAt: NEXT * 1000 })
      expect(mergeLimits(known, late).windows.five_hour).toEqual(late[0]!.state)
      const noReset = mergeLimits(emptyLimits(), told({ resetsAt: null, receivedAt: AT, source: 'sdk' }))
      expect(mergeLimits(noReset, told({})).windows.five_hour).toEqual(told({})[0]!.state)
      expect(mergeLimits(emptyLimits(), told({})).windows.five_hour).toEqual(told({})[0]!.state)
    })

    it('an update of the window that is on, or of the one after it, is taken as before', () => {
      expect(mergeLimits(known, told({ resetsAt: NEXT })).windows.five_hour).toMatchObject({ utilization: 0.4, status: 'allowed_warning' })
      const next = told({ resetsAt: NEXT + 5 * 3600 })
      expect(mergeLimits(known, next).windows.five_hour).toEqual(next[0]!.state)
    })

    it('a refusal without a reset time, and the word that the plan has no such window, count as before', () => {
      expect(mergeLimits(known, told({ utilization: null, resetsAt: null, status: 'rejected', source: 'sdk' })).windows.five_hour).toMatchObject({ status: 'rejected', resetsAt: NEXT })
      const gone = mergeLimits(known, [{ window: 'five_hour', absentAt: AT + 1000 }])
      expect(gone).toEqual({ windows: {}, absent: { five_hour: AT + 1000 } })
      expect(mergeLimits(gone, told({ receivedAt: AT + 2000 })).windows.five_hour).toBeDefined()
    })
  })

  // worfy-polish ticket 570: a terminal draws the numbers of its own last answer, also after the Limits were reset early.
  describe('the status line after a refusal was lifted', () => {
    const HOUR = 3_600_000
    const reset = AT / 1000 + 4 * 3600
    const at = (utilization: number, resetsAt: number | null, receivedAt: number, source = 'usage', status: string | null = null) => [{ window: 'five_hour', state: { utilization, resetsAt, status, receivedAt, source } }]
    const refused = mergeLimits(emptyLimits(), at(1, reset, AT, 'sdk', 'rejected'))
    const line = (state: typeof refused, utilization: number, resetsAt: number | null, receivedAt: number) => mergeLimits(state, at(utilization, resetsAt, receivedAt, 'statusline'))

    it.each<[string, (string | null)[]]>([
      ['a share', ['usage', null]],
      ['its status', ['sdk', 'allowed']],
    ])('by %s with the same reset time: tells nothing until that time, also over news of a live source', (_what, [source, status]) => {
      const lifted = mergeLimits(refused, at(0.05, reset, AT + 1000, source!, status!))
      expect(line(lifted, 1, reset, AT + 2000)).toBe(lifted)
      expect(line(lifted, 0.9, null, AT + 2000)).toBe(lifted)
      const later = mergeLimits(lifted, at(0.1, reset, AT + HOUR))
      expect(later.windows.five_hour).toMatchObject({ utilization: 0.1, status, receivedAt: AT + HOUR })
      expect(line(later, 1, reset, AT + HOUR + 1000)).toBe(later)
      // The window after it began: both sources count.
      expect(line(later, 0.02, reset + 5 * 3600, AT + 2 * HOUR).windows.five_hour).toEqual(at(0.02, reset + 5 * 3600, AT + 2 * HOUR, 'statusline')[0]!.state)
      expect(line(later, 0.02, null, reset * 1000).windows.five_hour).toEqual(at(0.02, null, reset * 1000, 'statusline')[0]!.state)
    })

    it('by a new window: the numbers of the one before it change nothing, those of the new one count at once', () => {
      const lifted = mergeLimits(refused, at(0.05, reset + 2 * 3600, AT + 1000))
      expect(line(lifted, 1, reset, AT + 2000)).toBe(lifted)
      expect(line(lifted, 0.3, reset + 2 * 3600, AT + 2000).windows.five_hour).toMatchObject({ utilization: 0.3, source: 'statusline' })
    })

    it('by a share with an earlier reset, of a larger plan or another account: the refused numbers are no new window', () => {
      const day = 24 * 3600
      const week = AT / 1000 + 5 * day
      const lifted = mergeLimits(mergeLimits(emptyLimits(), at(1, week, AT, 'sdk', 'rejected')), at(0.2, week - day, AT + 1000))
      expect(lifted.windows.five_hour).toMatchObject({ utilization: 0.2, resetsAt: week - day, liftedUntil: week * 1000 })
      expect(line(lifted, 1, week, AT + 2000)).toBe(lifted)
      expect(line(lifted, 1, week + 3600, AT + 2000)).toBe(lifted)
      // A live source with the reset of before keeps the time of the lift too.
      const again = mergeLimits(lifted, at(0.3, week, AT + 2000))
      expect(again.windows.five_hour).toMatchObject({ utilization: 0.3, liftedUntil: week * 1000 })
      expect(line(again, 1, week, AT + 3000)).toBe(again)
      // More than an hour after the refusal would have ended: a new window.
      expect(line(lifted, 0.1, week + 3601, AT + 2000).windows.five_hour).toEqual({ ...at(0.1, week + 3601, AT + 2000, 'statusline')[0]!.state, replacedResets: [week] })
      // The refusal is over: any window after the known one is new.
      expect(line(lifted, 0.1, week + 1800, week * 1000).windows.five_hour).toMatchObject({ utilization: 0.1 })
    })

    it('that had no reset time: it tells nothing for the hour the refusal had', () => {
      const lifted = mergeLimits(mergeLimits(emptyLimits(), at(1, null, AT, 'sdk', 'rejected')), at(0.05, reset, AT + 1000))
      expect(line(lifted, 1, reset, AT + HOUR - 1)).toBe(lifted)
      expect(line(lifted, 0.3, reset, AT + HOUR).windows.five_hour).toMatchObject({ utilization: 0.3 })
    })

    it('a window never refused takes the numbers of the status line, but not those of a window before it', () => {
      const known = mergeLimits(emptyLimits(), at(0.05, reset + 3 * 3600, AT))
      expect(line(known, 0.9, reset, AT + 1000)).toBe(known)
      expect(mergeLimits(known, at(0.9, reset, AT + 1000)).windows.five_hour).toMatchObject({ utilization: 0.9, resetsAt: reset })
      expect(line(known, 0.9, reset + 2 * 3600, AT + 1000).windows.five_hour).toMatchObject({ utilization: 0.9 })
      expect(limitsStateSchema.parse(mergeLimits(refused, at(0.05, reset, AT + 1000))).windows.five_hour?.liftedUntil).toBe(reset * 1000)
    })

    it('by a new window that a terminal then told of: an old terminal with the refused numbers changes nothing', () => {
      const lifted = mergeLimits(refused, at(0.02, reset + 7 * 24 * 3600, AT + 1000))
      const drawn = line(lifted, 0.03, reset + 7 * 24 * 3600, AT + 2000)
      expect(drawn.windows.five_hour).toMatchObject({ utilization: 0.03, source: 'statusline' })
      expect(line(drawn, 1, reset, AT + 3000)).toBe(drawn)
      expect(mergeLimits(drawn, at(0.04, reset, AT + 3000)).windows.five_hour).toMatchObject({ utilization: 0.04, resetsAt: reset })
    })

    it('refused anew, it stays refused for the status line, and a later lift starts the time anew', () => {
      const again = mergeLimits(mergeLimits(refused, at(0.05, reset, AT + 1000)), at(1, reset + 1800, AT + 2000, 'sdk', 'rejected'))
      expect(line(again, 0.2, reset, AT + 3000)).toBe(again)
      expect(mergeLimits(again, at(0.05, reset + 1800, AT + 4000)).windows.five_hour?.liftedUntil).toBe((reset + 1800) * 1000)
    })
  })

  // worfy-polish ticket 583: another plan or account has a window that resets earlier.
  describe('a window a live source replaced by one that resets earlier', () => {
    const reset = AT / 1000 + 5 * 24 * 3600
    const earlier = reset - 24 * 3600
    const at = (utilization: number, resetsAt: number | null, receivedAt: number, source = 'statusline', status: string | null = null) => [{ window: 'seven_day', state: { utilization, resetsAt, status, receivedAt, source } }]
    const old = mergeLimits(emptyLimits(), at(0.9, reset, AT))

    it.each(['usage', 'sdk'])('told by %s: an old terminal does not bring it back, the terminals of the new plan count', (source) => {
      const moved = mergeLimits(old, at(0.1, earlier, AT + 1000, source))
      expect(moved.windows.seven_day).toMatchObject({ utilization: 0.1, resetsAt: earlier, replacedResets: [reset] })
      expect(mergeLimits(moved, at(0.9, reset, AT + 2000))).toBe(moved)
      expect(mergeLimits(moved, at(0.9, reset + 3600, AT + 2000))).toBe(moved)
      const drawn = mergeLimits(moved, at(0.12, earlier, AT + 3000))
      expect(drawn.windows.seven_day).toMatchObject({ utilization: 0.12, source: 'statusline', replacedResets: [reset] })
      expect(mergeLimits(drawn, at(0.9, reset, AT + 4000))).toBe(drawn)
      // The new window is over before the old one would be: still nothing of the old one, and the next window counts.
      expect(mergeLimits(drawn, at(0.9, reset, earlier * 1000 + 1000))).toBe(drawn)
      expect(mergeLimits(drawn, at(0.01, earlier + 7 * 24 * 3600, earlier * 1000 + 1000)).windows.seven_day).toMatchObject({ utilization: 0.01 })
      // The time of the old one has come: it says nothing more.
      expect(mergeLimits(drawn, at(0.2, reset + 1800, reset * 1000)).windows.seven_day).toEqual(at(0.2, reset + 1800, reset * 1000)[0]!.state)
    })

    it('back on the first plan by a live source: its terminals count again', () => {
      const back = mergeLimits(mergeLimits(old, at(0.1, earlier, AT + 1000, 'usage')), at(0.91, reset, AT + 2000, 'usage'))
      expect(back.windows.seven_day).toEqual(at(0.91, reset, AT + 2000, 'usage')[0]!.state)
      expect(mergeLimits(back, at(0.92, reset, AT + 3000)).windows.seven_day).toMatchObject({ utilization: 0.92 })
    })

    it('an answer of the usage request counts over a status line that came while it was on its way, when it names another window that is still on', () => {
      const line = mergeLimits(emptyLimits(), at(0.9, reset, AT + 5000))
      expect(mergeLimits(line, at(0.1, earlier, AT, 'usage')).windows.seven_day).toMatchObject({ utilization: 0.1, resetsAt: earlier })
      expect(mergeLimits(line, at(0.1, reset + 24 * 3600, AT, 'usage')).windows.seven_day).toMatchObject({ utilization: 0.1, resetsAt: reset + 24 * 3600 })
      // The same window: the status line is newer, and its numbers stay. A window that was over by then: the status line tells of the next one.
      expect(mergeLimits(line, at(0.1, reset, AT, 'usage')).windows.seven_day).toMatchObject({ utilization: 0.9, source: 'statusline', receivedAt: AT + 5000 })
      expect(mergeLimits(line, at(0.95, (AT + 4000) / 1000, AT, 'usage'))).toBe(line)
      expect(mergeLimits(line, at(0.1, null, AT, 'usage'))).toBe(line)
      expect(mergeLimits(line, at(0.1, earlier, AT, 'sdk'))).toBe(line)
      const event = mergeLimits(emptyLimits(), at(0.9, reset, AT + 5000, 'sdk'))
      expect(mergeLimits(event, at(0.1, earlier, AT, 'usage'))).toBe(event)
    })

    it('several changes: each window replaced is remembered while it is ahead, five at most, and the window of now is none of them', () => {
      const HOUR_S = 3600
      const third = earlier - 24 * HOUR_S
      const two = mergeLimits(mergeLimits(old, at(0.5, earlier, AT + 1000, 'usage')), at(0.1, third, AT + 2000, 'usage'))
      expect(two.windows.seven_day?.replacedResets).toEqual([reset, earlier])
      for (const line of [at(0.9, reset, AT + 3000), at(0.5, earlier, AT + 3000)]) expect(mergeLimits(two, line)).toBe(two)
      // Back on the second: the first and no other is replaced still.
      const back = mergeLimits(two, at(0.55, earlier, AT + 4000, 'sdk'))
      expect(back.windows.seven_day?.replacedResets).toEqual([reset])
      expect(mergeLimits(back, at(0.56, earlier, AT + 5000)).windows.seven_day).toMatchObject({ utilization: 0.56 })
      // Its time has come: forgotten.
      expect(mergeLimits(two, at(0.2, third, reset * 1000, 'usage')).windows.seven_day).not.toHaveProperty('replacedResets')
      let many = old
      for (let n = 1; n <= 7; n++) many = mergeLimits(many, at(0.1, reset - n * 2 * HOUR_S, AT + n * 1000, 'usage'))
      expect(many.windows.seven_day?.replacedResets).toEqual([2, 3, 4, 5, 6].map((n) => reset - n * 2 * HOUR_S))
      // Between a replaced window and the known one, within an hour of both: the known one.
      const near = mergeLimits(old, at(0.1, reset - 1.5 * HOUR_S, AT + 1000, 'usage'))
      expect(mergeLimits(near, at(0.2, reset - 0.75 * HOUR_S, AT + 2000)).windows.seven_day).toMatchObject({ utilization: 0.2 })
    })

    it('withoutAnswer: a line of a replaced window counts by the other rules alone, and the others stay replaced', () => {
      const third = earlier - 24 * 3600
      const two = mergeLimits(mergeLimits(old, at(0.5, earlier, AT + 1000, 'usage')), at(0.1, third, AT + 2000, 'usage'))
      const line = at(0.92, reset, AT + 3000)
      const doubts = doubtsOf(mergeLimits(two, line), line, AT + 3000)
      expect(doubts).toMatchObject([{ window: 'seven_day', replaced: true }])
      const after = withoutAnswer(two, doubts)
      expect(after.windows.seven_day).toMatchObject({ utilization: 0.92, resetsAt: reset, replacedResets: [earlier] })
      expect(withoutAnswer(moved(), doubts).windows.seven_day).not.toHaveProperty('replacedResets')
      // Something newer is known: the line changes nothing now, and the next one counts.
      const newer = mergeLimits(two, at(0.11, third, AT + 4000))
      expect(withoutAnswer(newer, doubts).windows.seven_day).toMatchObject({ utilization: 0.11, replacedResets: [earlier] })
      // A doubt of a window never replaced: the known one stays.
      const other = at(0.1, earlier, AT + 1000)
      expect(withoutAnswer(old, doubtsOf(old, other, AT + 1000))).toBe(old)
    })
    const moved = () => mergeLimits(old, at(0.1, earlier, AT + 1000, 'usage'))

    it('doubtsOf: a status line that was left out with another reset still ahead, and whether its window was replaced', () => {
      const doubts = (state: typeof old, updates: ReturnType<typeof at>, now = updates[0]!.state.receivedAt) => doubtsOf(mergeLimits(state, updates), updates, now)
      const doubt = (...given: Parameters<typeof doubts>) => doubts(...given).length > 0
      expect(doubts(old, at(0.1, earlier, AT + 1000))).toEqual([{ ...at(0.1, earlier, AT + 1000)[0], replaced: false }])
      const moved = mergeLimits(old, at(0.1, earlier, AT + 1000, 'usage'))
      expect(doubts(moved, at(0.9, reset, AT + 2000))).toEqual([{ ...at(0.9, reset, AT + 2000)[0], replaced: true }])
      expect(doubt(mergeLimits(emptyLimits(), at(1, reset, AT, 'sdk', 'rejected')), at(0.1, earlier, AT + 1000))).toBe(true)
      // Taken, of the same window, without a reset time, of a window that is over, or older than what is known: no doubt.
      expect(doubt(moved, at(0.2, earlier + 3600, AT + 2000))).toBe(false)
      expect(doubt(old, at(0.1, reset + 24 * 3600, AT + 1000))).toBe(false)
      expect(doubt(old, at(0.1, null, AT + 1000))).toBe(false)
      expect(doubt(old, at(0.1, AT / 1000, AT + 1000))).toBe(false)
      expect(doubt(old, at(0.1, earlier, AT + 1000), earlier * 1000)).toBe(false)
      expect(doubt(old, at(0.1, earlier, AT - 1000))).toBe(false)
      expect(doubtsOf(old, [{ window: 'seven_day', absentAt: AT - 1 }], AT)).toEqual([])
      expect(doubt(emptyLimits(), at(0.1, earlier, AT, 'usage'))).toBe(false)
    })

    it('the replaced resets pass the schema of limits.json', () => {
      const moved = mergeLimits(old, at(0.1, earlier, AT + 1000, 'usage'))
      expect(limitsStateSchema.parse(moved).windows.seven_day?.replacedResets).toEqual([reset])
    })
  })

  // worfy-polish ticket 610: who else waits while a Session may work.
  it('modelsWaiting: the models whose own week is known to refuse, each until its last reset, the first to reset first; none for a model not known', () => {
    const [now, day] = [AT, 24 * 3600]
    const window = (utilization: number, resetsAt: number | null, status: string | null = null): LimitWindowState => ({ utilization, resetsAt, status, receivedAt: AT, source: 'usage' })
    const state: LimitsState = {
      windows: {
        seven_day: window(1, AT / 1000 + day, 'rejected'),
        seven_day_opus: window(1, AT / 1000 + 5 * day, 'rejected'),
        seven_day_sonnet: window(1, AT / 1000 + 3 * day),
        five_hour_haiku: window(1, AT / 1000 + day, 'rejected'),
        seven_day_haiku: window(1, AT / 1000 + 2 * day, 'rejected'),
        seven_day_fable: window(0.9, AT / 1000 + day, 'allowed_warning'),
      },
    }
    expect(modelsWaiting(state, 'claude-opus-5-5', now)).toEqual([
      { model: 'Haiku', until: AT + 2 * day * 1000 },
      { model: 'Sonnet', until: AT + 3 * day * 1000 },
    ])
    expect(modelsWaiting(state, null, now)).toEqual([])
    expect(modelsWaiting(state, 'claude-opus-5-5', AT + 2 * day * 1000)).toEqual([{ model: 'Sonnet', until: AT + 3 * day * 1000 }])
    expect(modelsWaiting({ windows: { seven_day_sonnet: window(1, null, 'rejected') } }, 'claude-opus-5-5', now)).toEqual([])
  })

  // worfy-polish ticket 610: a terminal draws its numbers anew all the time, over what the agent or the usage request told.
  describe('the word of a live source that a window has room, and the status line after it', () => {
    const reset = AT / 1000 + 4 * 3600
    const at = (utilization: number | null, resetsAt: number | null, receivedAt: number, source = 'statusline', status: string | null = null) => [{ window: 'five_hour', state: { utilization, resetsAt, status, receivedAt, source } }]
    const told = mergeLimits(emptyLimits(), at(0.4, reset, AT, 'usage'))
    const roomSince = (state: LimitsState, since: number): boolean => roomToldSince(state.windows.five_hour!, since)

    it('stands while the status line draws the same window, however often, with the time of the word', () => {
      const drawn = mergeLimits(mergeLimits(told, at(0.4, reset, AT + 1000)), at(0.5, null, AT + 2000))
      expect(drawn.windows.five_hour).toMatchObject({ utilization: 0.5, receivedAt: AT + 2000, source: 'statusline' })
      expect([roomSince(drawn, AT), roomSince(drawn, AT + 1)]).toEqual([true, false])
      expect(roomSince(limitsStateSchema.parse(drawn), AT)).toBe(true)
      // A newer word takes its place, and stands in its turn.
      const again = mergeLimits(mergeLimits(drawn, at(0.6, reset, AT + 3000, 'sdk')), at(0.6, reset, AT + 4000))
      expect([roomSince(again, AT + 3000), roomSince(again, AT + 3001)]).toEqual([true, false])
    })

    it.each<[string, LimitsState]>([
      ['a status line alone', mergeLimits(mergeLimits(emptyLimits(), at(0.4, reset, AT)), at(0.4, reset, AT + 1000))],
      ['a window that began after the word', mergeLimits(told, at(0.02, reset + 5 * 3600, reset * 1000 + 1000))],
      ['a window without a reset time to tell it by', mergeLimits(mergeLimits(emptyLimits(), at(0.4, null, AT, 'usage')), at(0.4, reset, AT + 1000))],
      ['a share of 100 % told since, though a terminal draws less again', mergeLimits(mergeLimits(told, at(1, reset, AT + 1000)), at(0.9, reset, AT + 2000))],
      ['a live source that told of 100 % since', mergeLimits(mergeLimits(told, at(1, reset, AT + 1000, 'usage')), at(0.9, reset, AT + 2000))],
    ])('is not there for %s', (_what, state) => {
      expect(roomSince(state, AT)).toBe(false)
    })

    // An answer of the usage request is stamped when it was asked: a status line may have come since.
    it('stands also when the status line came while the answer was on its way: the numbers are of the status line', () => {
      const drawn = mergeLimits(emptyLimits(), at(0.5, reset, AT + 1000))
      const answered = mergeLimits(drawn, at(0.4, reset, AT, 'usage'))
      expect(answered.windows.five_hour).toEqual({ ...drawn.windows.five_hour, roomToldAt: AT })
      expect(mergeLimits(answered, at(0.4, reset, AT - 1000, 'usage'))).toBe(answered)
    })

    it.each<[string, LimitsState, number | null, number]>([
      ['the agent was refused meanwhile', mergeLimits(mergeLimits(emptyLimits(), at(1, reset, AT + 500, 'sdk', 'rejected')), at(0.9, reset, AT + 1000)), 0.4, reset],
      ['the answer tells of 100 %', mergeLimits(emptyLimits(), at(0.5, reset, AT + 1000)), 1, reset],
      ['the answer is of the window before', mergeLimits(emptyLimits(), at(0.5, reset, AT + 1000)), 0.4, reset - 5 * 3600],
      ['the agent told something newer itself', mergeLimits(emptyLimits(), at(0.5, reset, AT + 1000, 'sdk')), 0.4, reset],
    ])('a late answer changes nothing when %s', (_what, known, utilization, resetsAt) => {
      expect(mergeLimits(known, at(utilization, resetsAt, AT, 'usage'))).toBe(known)
    })

    it('told by a clock that was ahead, comes back with the stamp', () => {
      const ahead = AT + 10 * 24 * 3_600_000
      const far = ahead / 1000 + 4 * 3600
      const drawn = mergeLimits(mergeLimits(emptyLimits(), at(0.4, far, ahead, 'usage')), at(0.4, far, ahead + 1000))
      const back = limitsStampedBy(drawn, AT)
      expect([roomSince(back, AT), roomSince(back, AT + 1)]).toEqual([true, false])
    })
  })

  // worfy-polish ticket 528.
  it('limitsStampedBy: a stamp of a clock that was ahead comes back to now, so newer data count again; a state without one stays as it is', () => {
    const ahead = AT + 10 * 24 * 3_600_000
    const stamped = { windows: { five_hour: window(0.9, ahead), seven_day: window(0.3, AT - 1000) }, absent: { other: ahead } }
    const back = limitsStampedBy(stamped, AT)
    expect(back).toEqual({ windows: { five_hour: window(0.9, AT), seven_day: window(0.3, AT - 1000) }, absent: { other: AT } })
    expect(mergeLimits(back, [{ window: 'five_hour', state: window(0.1, AT) }]).windows.five_hour?.utilization).toBe(0.1)
    expect(limitsStampedBy(back, AT)).toBe(back)
    // Asked at AT - 2000, answered at AT: the answer still counts.
    const asked = limitsStampedBy(stamped, AT, AT - 2000)
    expect(mergeLimits(asked, [{ window: 'five_hour', state: window(0.1, AT - 2000) }, { window: 'other', state: window(0.2, AT - 2000) }]).windows).toMatchObject({ five_hour: { utilization: 0.1 }, other: { utilization: 0.2 } })
  })

  // worfy-polish ticket 570: the hour of a refusal without a reset time was counted by that clock.
  it('limitsStampedBy: the time of a lifted refusal comes back with the stamp, unless the Vendor told it', () => {
    const HOUR = 3_600_000
    const ahead = AT + 10 * 24 * HOUR
    const reset = AT / 1000 + 4 * 3600
    const told = (state: Partial<LimitWindowState>): { window: string; state: LimitWindowState }[] => [{ window: 'five_hour', state: { ...window(0.05, ahead), resetsAt: reset, source: 'usage', ...state } }]
    const refusedAhead = (resetsAt: number | null) => mergeLimits(emptyLimits(), told({ utilization: 1, resetsAt, status: 'rejected', source: 'sdk' }))
    const back = limitsStampedBy(mergeLimits(refusedAhead(null), told({ receivedAt: ahead + 1000 })), AT)
    expect(back.windows.five_hour).toMatchObject({ receivedAt: AT, liftedUntil: AT + HOUR - 1000 })
    const terminal = told({ utilization: 0.3, source: 'statusline' })[0]!.state
    expect(mergeLimits(back, [{ window: 'five_hour', state: { ...terminal, receivedAt: AT + HOUR - 1001 } }])).toBe(back)
    expect(mergeLimits(back, [{ window: 'five_hour', state: { ...terminal, receivedAt: AT + HOUR } }]).windows.five_hour?.utilization).toBe(0.3)
    // The reset of the refused window, told by the Vendor: days after the clock, or the one the window still has.
    for (const [refusedReset, liftedReset] of [[ahead / 1000 + 2 * 24 * 3600, ahead / 1000 + 24 * 3600], [ahead / 1000 + 1800, ahead / 1000 + 1800]] as const) {
      const lifted = mergeLimits(refusedAhead(refusedReset), told({ resetsAt: liftedReset, receivedAt: ahead + 1000 }))
      expect(limitsStampedBy(lifted, AT).windows.five_hour).toMatchObject({ receivedAt: AT, liftedUntil: refusedReset * 1000 })
    }
  })

  it('returns the same state when nothing changed', () => {
    const state = mergeLimits(emptyLimits(), [{ window: 'five_hour', state: window(0.5, AT) }])
    expect(mergeLimits(state, [{ window: 'five_hour', state: window(0.5, AT) }])).toBe(state)
    expect(mergeLimits(state, [])).toBe(state)
  })
})

describe('limitBars', () => {
  const state = mergeLimits(emptyLimits(), limitUpdatesFromSdk(recorded, AT))

  it('is null when nothing is known about either window', () => {
    expect(limitBars(emptyLimits(), AT, { timeZone: TZ })).toBeNull()
    const onlyOpus = mergeLimits(emptyLimits(), [{ window: 'seven_day_opus', state: { utilization: 0.1, resetsAt: null, status: null, receivedAt: AT, source: 'sdk' } }])
    expect(limitBars(onlyOpus, AT, { timeZone: TZ })).toBeNull()
  })

  it('shows the share and the reset time: a clock for 5-hour, a weekday and a clock for 7-day', () => {
    // 1791184200 = Mon 2026-10-05 07:10 UTC, 1791795600 = Mon 2026-10-12 09:00 UTC.
    expect(limitBars(state, AT, { timeZone: TZ })).toEqual([
      { window: 'five_hour', label: '5-hour', percent: 62, value: '62%', resets: 'resets 07:10', asOf: null, level: 'working' },
      { window: 'seven_day', label: '7-day', percent: 38, value: '38%', resets: 'resets Mon 09:00', asOf: null, level: 'normal' },
    ])
  })

  it('shows times in the given time zone', () => {
    expect(limitBars(state, AT, { timeZone: 'Europe/Moscow' })?.[0]?.resets).toBe('resets 10:10')
  })

  it('marks data older than an hour with the time it arrived', () => {
    expect(limitBars(state, AT + 60 * 60 * 1000, { timeZone: TZ })?.[0]?.asOf).toBeNull()
    expect(limitBars(state, AT + 60 * 60 * 1000 + 1, { timeZone: TZ })?.[0]?.asOf).toBe('as of 05:00')
    expect(limitBars(state, AT + 24 * 60 * 60 * 1000, { timeZone: TZ })?.[0]?.asOf).toBe('as of Mon 05:00')
  })

  it('colours a bar working from 60% and blocked from 85%, or by status', () => {
    const at = (utilization: number | null, status: string | null = null) =>
      limitBars(mergeLimits(emptyLimits(), [{ window: 'five_hour', state: { utilization, resetsAt: null, status, receivedAt: AT, source: 'sdk' } }]), AT, { timeZone: TZ })?.[0]
    expect(at(0.59)?.level).toBe('normal')
    expect(at(0.6)?.level).toBe('working')
    expect(at(0.849)?.level).toBe('working')
    expect(at(0.85)?.level).toBe('blocked')
    expect(at(0.1, 'rejected')).toMatchObject({ level: 'blocked', value: '10%' })
    expect(at(null, 'rejected')).toMatchObject({ level: 'blocked', value: 'limit reached', percent: null })
    expect(at(null, 'allowed')).toMatchObject({ level: 'normal', value: 'allowed' })
    expect(at(null, 'paused')).toMatchObject({ value: 'paused' })
    expect(at(null)).toMatchObject({ value: 'unknown' })
  })
})

// worfy-polish ticket 534: the budget and Autopilot's gate read a window past its reset as unknown; so do the bars.
describe('a window whose reset has passed', () => {
  const RESET = Date.UTC(2026, 9, 5, 12, 0)
  const known = (window: string, utilization: number | null, status: string | null) =>
    mergeLimits(emptyLimits(), [{ window, state: { utilization, resetsAt: RESET / 1000, status, receivedAt: RESET - 10 * 60_000, source: 'usage' } }])
  const unknown = { percent: null, value: 'unknown', resets: null, asOf: null, level: 'normal' }

  it.each(['five_hour', 'seven_day'])("Claude's %s: neither the share nor the refusal of the old window, from the very moment of the reset", (window) => {
    const bar = (state: ReturnType<typeof known>, now: number) => limitBars(state, now, { timeZone: TZ })?.find((each) => each.window === window)
    expect(bar(known(window, 0.96, null), RESET - 1)).toMatchObject({ percent: 96, value: '96%', level: 'blocked' })
    expect(bar(known(window, 0.96, null), RESET)).toMatchObject(unknown)
    expect(bar(known(window, 0.96, 'rejected'), RESET + 20 * 60_000)).toMatchObject(unknown)
    expect(bar(known(window, null, 'rejected'), RESET + 20 * 60_000)).toMatchObject(unknown)
    // Nothing new for more than an hour: dimmed as any old data.
    expect(bar(known(window, 0.96, null), RESET + 2 * 60 * 60_000)).toMatchObject({ ...unknown, asOf: 'as of 11:50' })
  })

  it("another Vendor's window the same; one still ahead or with no reset time keeps its share", () => {
    const codex = (id: string, windowMinutes: number, resetsAt: number | null): LimitWindow => ({ vendor: 'codex', id, label: id, usedPercent: 97, windowMinutes, resetsAt, state: 'reached', receivedAt: RESET - 10 * 60_000, source: 'read' })
    const windows = [codex('primary', 300, RESET / 1000), codex('secondary', 10_080, RESET / 1000 + 3600), codex('other', 20_000, null)]
    expect(vendorLimitBars(windows, RESET - 1, { timeZone: TZ })[0]).toMatchObject({ percent: 97, value: '97%', resets: 'resets 12:00', level: 'blocked' })
    expect(vendorLimitBars(windows, RESET, { timeZone: TZ })).toMatchObject([unknown, { percent: 97, resets: 'resets Mon 13:00', level: 'blocked' }, { percent: 97, resets: null, level: 'blocked' }])
  })
})

describe('limitUpdatesFromUsage (the answer of the SDK usage request)', () => {
  it('reads the share 0..100 and the ISO reset time of both windows', () => {
    const value = { rate_limits_available: true, rate_limits: { five_hour: { utilization: 10, resets_at: '2026-10-05T07:10:00.000Z' }, seven_day: { utilization: 8, resets_at: '2026-10-12T09:00:00Z' }, seven_day_opus: { utilization: 50, resets_at: null } } }
    expect(limitUpdatesFromUsage(value, AT)).toEqual([
      { window: 'five_hour', state: { utilization: 0.1, resetsAt: 1791184200, status: null, receivedAt: AT, source: 'usage' } },
      { window: 'seven_day', state: { utilization: 0.08, resetsAt: 1791795600, status: null, receivedAt: AT, source: 'usage' } },
    ])
  })

  it('a missing share or an unreadable time counts as missing; a window with neither is skipped', () => {
    const value = { rate_limits: { five_hour: { utilization: null, resets_at: 'not a time' }, seven_day: { utilization: 'x', resets_at: '2026-10-12T09:00:00Z' } } }
    expect(limitUpdatesFromUsage(value, AT)).toEqual([{ window: 'seven_day', state: { utilization: null, resetsAt: 1791795600, status: null, receivedAt: AT, source: 'usage' } }])
  })

  it('no rate limits (an API key, Bedrock, Vertex) and anything that is not an answer give nothing', () => {
    for (const value of [null, undefined, 'text', 42, {}, { rate_limits_available: false, rate_limits: null }, { rate_limits: 'x' }]) {
      expect(limitUpdatesFromUsage(value, AT)).toEqual([])
    }
  })

  it('keeps an SDK status of the same window, as the status line does', () => {
    const known = mergeLimits(emptyLimits(), [{ window: 'seven_day', state: { utilization: 0.8, resetsAt: 1791795600, status: 'allowed_warning', receivedAt: AT - 1000, source: 'sdk' } }])
    const next = mergeLimits(known, limitUpdatesFromUsage({ rate_limits: { seven_day: { utilization: 81, resets_at: '2026-10-12T09:00:00Z' } } }, AT))
    expect(next.windows.seven_day).toEqual({ utilization: 0.81, resetsAt: 1791795600, status: 'allowed_warning', receivedAt: AT, source: 'usage' })
  })
})

// worfy-resource-planner ticket 13: a plan without the 5-hour window. Only the usage answer lists the
// plan's windows; the SDK event and the status line leave out a window they have no data for, so a window
// missing there is "no data yet", and one the usage answer leaves out or gives as null is "no such window".
describe('a plan without the five_hour window', () => {
  const SEVEN_DAY = { utilization: 41, resets_at: '2026-10-12T09:00:00Z' }
  const weekOnly = (at: number) => limitUpdatesFromUsage({ rate_limits_available: true, rate_limits: { five_hour: null, seven_day: SEVEN_DAY } }, at)

  it('the usage answer that gives five_hour as null says the plan has no such window', () => {
    expect(limitUpdatesFromUsage({ rate_limits_available: true, rate_limits: { five_hour: null, seven_day: SEVEN_DAY } }, AT)).toEqual([
      { window: 'five_hour', absentAt: AT },
      { window: 'seven_day', state: { utilization: 0.41, resetsAt: 1791795600, status: null, receivedAt: AT, source: 'usage' } },
    ])
  })

  // Claude Code answers from earlier rate-limit headers when the usage endpoint fails (a 429): a window
  // whose reset has passed is then left out although the plan has it (review of PR #2186).
  it('a window the answer leaves out is unknown, not absent: earlier data and its bar stay; {} marks nothing absent', () => {
    expect(limitUpdatesFromUsage({ rate_limits_available: true, rate_limits: { seven_day: SEVEN_DAY } }, AT)).toEqual([
      { window: 'seven_day', state: { utilization: 0.41, resetsAt: 1791795600, status: null, receivedAt: AT, source: 'usage' } },
    ])
    expect(limitUpdatesFromUsage({ rate_limits_available: true, rate_limits: {} }, AT)).toEqual([])
    const passedReset = { window: 'five_hour', state: { utilization: 0.7, resetsAt: Math.floor(AT / 1000) - 60, status: null, receivedAt: AT - 6 * 60 * 60 * 1000, source: 'sdk' } }
    const known = mergeLimits(emptyLimits(), [passedReset])
    const after = mergeLimits(known, limitUpdatesFromUsage({ rate_limits_available: true, rate_limits: { seven_day: SEVEN_DAY } }, AT))
    expect(after.windows.five_hour).toEqual(passedReset.state)
    expect(after.absent).toBeUndefined()
    expect(limitBars(after, AT, { timeZone: TZ })?.map((bar) => bar.window)).toEqual(['five_hour', 'seven_day'])
  })

  it('an absence that removes no known window is still recorded: five_hour null next to a 7-day window without data draws no 5-hour bar', () => {
    const known = mergeLimits(emptyLimits(), [{ window: 'seven_day', state: { utilization: 0.41, resetsAt: 1791795600, status: 'allowed', receivedAt: AT - 1000, source: 'sdk' } }])
    expect(mergeLimits(known, [{ window: 'five_hour', absentAt: AT }]).absent).toEqual({ five_hour: AT })
    const answer = limitUpdatesFromUsage({ rate_limits_available: true, rate_limits: { five_hour: null, seven_day: { utilization: null, resets_at: null } } }, AT)
    expect(limitBars(mergeLimits(known, answer), AT, { timeZone: TZ })?.map((bar) => bar.window)).toEqual(['seven_day'])
  })

  it('a window the answer gives but cannot be read is not an absent one', () => {
    expect(limitUpdatesFromUsage({ rate_limits: { five_hour: 'x', seven_day: SEVEN_DAY } }, AT).map((update) => update.window)).toEqual(['seven_day'])
  })

  it('the toolbar draws only the windows the plan has', () => {
    expect(limitBars(mergeLimits(emptyLimits(), weekOnly(AT)), AT, { timeZone: TZ })).toEqual([
      { window: 'seven_day', label: '7-day', percent: 41, value: '41%', resets: 'resets Mon 09:00', asOf: null, level: 'normal' },
    ])
  })

  it('a plan with the window but no data for it yet keeps its "no data" bar', () => {
    const sdkWeekOnly = mergeLimits(emptyLimits(), [{ window: 'seven_day', state: { utilization: 0.41, resetsAt: 1791795600, status: 'allowed', receivedAt: AT, source: 'sdk' } }])
    expect(limitBars(sdkWeekOnly, AT, { timeZone: TZ })?.map((bar) => [bar.window, bar.value])).toEqual([
      ['five_hour', 'no data'],
      ['seven_day', '41%'],
    ])
  })

  it('a newer absence removes the window known before; an older one does not', () => {
    const fiveHour = (receivedAt: number) => ({ window: 'five_hour', state: { utilization: 0.2, resetsAt: 1791184200, status: null, receivedAt, source: 'statusline' } })
    const known = mergeLimits(emptyLimits(), [fiveHour(AT - 1000)])
    const after = mergeLimits(known, weekOnly(AT))
    expect(after.windows.five_hour).toBeUndefined()
    expect(after.absent).toEqual({ five_hour: AT })
    const before = mergeLimits(known, weekOnly(AT - 2000))
    expect(before.windows.five_hour).toEqual(fiveHour(AT - 1000).state)
    expect(before.absent).toBeUndefined()
  })

  it('the window comes back with data newer than the absence, and not with older data', () => {
    const absent = mergeLimits(emptyLimits(), weekOnly(AT))
    const fiveHour = (receivedAt: number) => ({ window: 'five_hour', state: { utilization: 0.2, resetsAt: 1791184200, status: null, receivedAt, source: 'sdk' } })
    expect(mergeLimits(absent, [fiveHour(AT - 1)])).toBe(absent)
    const back = mergeLimits(absent, [fiveHour(AT + 1)])
    expect(back.windows.five_hour?.utilization).toBe(0.2)
    expect(back.absent).toBeUndefined()
    expect(limitBars(back, AT + 1, { timeZone: TZ })?.map((bar) => bar.window)).toEqual(['five_hour', 'seven_day'])
  })

  it('keeps the time of the newest word: data older than the last answer stays out, an answer read late changes nothing', () => {
    const later = AT + 30 * 60 * 1000
    const absent = mergeLimits(mergeLimits(emptyLimits(), weekOnly(AT)), weekOnly(later))
    expect(absent.absent).toEqual({ five_hour: later })
    expect(mergeLimits(absent, [{ window: 'five_hour', state: { utilization: 0.2, resetsAt: 1791184200, status: null, receivedAt: later - 1, source: 'sdk' } }])).toBe(absent)
    expect(mergeLimits(absent, [{ window: 'five_hour', absentAt: AT }])).toBe(absent)
  })

  it('limits.json keeps the absence', () => {
    const absent = mergeLimits(emptyLimits(), weekOnly(AT))
    expect(limitsStateSchema.parse(JSON.parse(JSON.stringify(absent)))).toEqual(absent)
  })
})

describe('limits.json with a source this build does not know', () => {
  it('is read, not set aside: the status, the reset times and the source stay as written', () => {
    const file = {
      windows: {
        seven_day: { utilization: null, resetsAt: 1791795600, status: 'rejected', receivedAt: AT, source: 'a-source-of-a-newer-build' },
        five_hour: { utilization: 0.4, resetsAt: 1791184200, status: null, receivedAt: AT, source: 'statusline' },
      },
    }
    const parsed = limitsStateSchema.safeParse(file)
    expect(parsed.success).toBe(true)
    expect(parsed.data?.windows.seven_day).toEqual({ utilization: null, resetsAt: 1791795600, status: 'rejected', receivedAt: AT, source: 'a-source-of-a-newer-build' })
    expect(parsed.data?.windows.five_hour?.source).toBe('statusline')
  })
})

describe('limitWindows (the neutral view of the stored state, worfy-multi-vendor ticket 11)', () => {
  const stored = (utilization: number | null, status: string | null, source: LimitWindowState['source'] = 'sdk'): LimitWindowState => ({
    utilization,
    resetsAt: 1791184200,
    status,
    receivedAt: AT,
    source,
  })

  it('gives each of the three Claude statuses its own state, and none for no status', () => {
    const windows = (status: string | null) => limitWindows('claude', { windows: { five_hour: stored(0.5, status) } }).map((window) => window.state)
    expect(windows('allowed')).toEqual(['ok'])
    expect(windows('allowed_warning')).toEqual(['warning'])
    expect(windows('rejected')).toEqual(['reached'])
    expect(windows(null)).toEqual([null])
    expect(windows('something_new')).toEqual([null])
  })

  it('turns the share into a percentage to hundredths: 0.62 is 62, 0.1234 is 12.34, an unknown share is null', () => {
    const [fiveHour, sevenDay] = limitWindows('claude', { windows: { five_hour: stored(0.62, null), seven_day: stored(null, 'allowed') } })
    expect(fiveHour?.usedPercent).toBe(62)
    expect(sevenDay?.usedPercent).toBeNull()
    expect(limitWindows('claude', { windows: { five_hour: stored(0.1234, null) } })[0]?.usedPercent).toBe(12.34)
  })

  it('names the Vendor, the length and the label of each window, five_hour and seven_day first', () => {
    const state = { windows: { overage: stored(0.1, null), seven_day_opus: stored(0.7, 'allowed_warning'), seven_day: stored(0.38, null, 'usage'), five_hour: stored(0.07, 'allowed', 'statusline') } }
    expect(limitWindows('claude', state)).toEqual([
      { vendor: 'claude', id: 'five_hour', label: '5-hour', usedPercent: 7, windowMinutes: 300, resetsAt: 1791184200, state: 'ok', receivedAt: AT, source: 'statusline' },
      { vendor: 'claude', id: 'seven_day', label: '7-day', usedPercent: 38, windowMinutes: 10080, resetsAt: 1791184200, state: null, receivedAt: AT, source: 'usage' },
      { vendor: 'claude', id: 'overage', label: 'overage', usedPercent: 10, windowMinutes: null, resetsAt: 1791184200, state: null, receivedAt: AT, source: 'sdk' },
      { vendor: 'claude', id: 'seven_day_opus', label: '7-day opus', usedPercent: 70, windowMinutes: 10080, resetsAt: 1791184200, state: 'warning', receivedAt: AT, source: 'sdk' },
    ])
  })

  it('is empty when nothing is known', () => {
    expect(limitWindows('claude', emptyLimits())).toEqual([])
  })
})

describe('the events of a rate_limit_event (worfy-multi-vendor ticket 11)', () => {
  it('a recorded one gives `limits` with its two windows, and no limit_reached while allowed', () => {
    const window = { vendor: 'claude', receivedAt: AT, source: 'sdk' }
    expect(sdkMessageToEvents(recorded, AT)).toEqual([
      {
        type: 'limits',
        vendor: 'claude',
        windows: [
          { ...window, id: 'five_hour', label: '5-hour', usedPercent: 62, windowMinutes: 300, resetsAt: 1791184200, state: 'ok' },
          { ...window, id: 'seven_day', label: '7-day', usedPercent: 38, windowMinutes: 10080, resetsAt: 1791795600, state: null },
        ],
        status: { text: 'allowed', state: 'ok', windowId: 'five_hour', resetsAt: 1791184200 },
      },
    ])
  })

  it('a refusal gives limit_reached too, for its window and reset time', () => {
    const refused = { ...recorded, rate_limit_info: { ...recorded.rate_limit_info, status: 'rejected' } }
    const events = sdkMessageToEvents(refused, AT)
    expect(events.map((event) => event.type)).toEqual(['limits', 'limit_reached'])
    expect(events[0]).toMatchObject({
      windows: [{ id: 'five_hour', state: 'reached' }, { id: 'seven_day', state: null }],
      status: { text: 'rejected', state: 'reached', windowId: 'five_hour', resetsAt: 1791184200 },
    })
    expect(events[1]).toEqual({ type: 'limit_reached', vendor: 'claude', windowId: 'five_hour', resetsAt: 1791184200, reason: 'window' })
  })

  it('the events of a refusal pass the schema of agent.event, as they travel to the windows', () => {
    const refused = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day_opus', resetsAt: 1791795600, utilization: 1 } }
    const events = sdkMessageToEvents(refused, AT)
    expect(events.map((event) => event.type)).toEqual(['limits', 'limit_reached'])
    for (const event of events) expect(agentEvent.parse(event)).toEqual(event)
  })

  it('the status keeps the SDK word, the window and the reset time as sent, even when its window says another time or none is named', () => {
    const status = (info: Record<string, unknown>) => (sdkMessageToEvents({ type: 'rate_limit_event', rate_limit_info: info }, AT)[0] as { status: unknown }).status
    expect(status({ status: 'allowed', rateLimitType: 'five_hour', resetsAt: 100, unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: 200 } } })).toEqual({
      text: 'allowed',
      state: 'ok',
      windowId: 'five_hour',
      resetsAt: 100,
    })
    expect(status({ status: 'allowed_warning', resetsAt: -1 })).toEqual({ text: 'allowed_warning', state: 'warning', windowId: null, resetsAt: -1 })
    expect(status({ status: 'something_new' })).toEqual({ text: 'something_new', state: null, windowId: null, resetsAt: null })
  })

  it('a refusal without its own reset time says none, whatever its window says; one without a window still says it was refused', () => {
    const withoutReset = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', unifiedWindows: { seven_day: { utilization: 1, resetsAt: 1791795600 } } } }
    expect(sdkMessageToEvents(withoutReset, AT)[1]).toEqual({ type: 'limit_reached', vendor: 'claude', windowId: 'seven_day', resetsAt: null, reason: 'window' })
    const withoutWindow = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1791184200 } }
    expect(sdkMessageToEvents(withoutWindow, AT)).toEqual([
      { type: 'limits', vendor: 'claude', windows: [], status: { text: 'rejected', state: 'reached', windowId: null, resetsAt: 1791184200 } },
      { type: 'limit_reached', vendor: 'claude', windowId: null, resetsAt: 1791184200, reason: 'window' },
    ])
  })
})
