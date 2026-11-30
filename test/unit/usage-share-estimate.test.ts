// src/shared/usage/share-estimate.mjs: the share of the 7-day Limits window per API dollar, calibrated by the current
// window (Epic worfy-limits-ledger, ticket 02). The window of these tests resets at 2026-11-30T00:00Z, so it began at
// 2026-11-23T00:00Z; the share was read at 2026-11-28T00:00Z. Every response is claude-opus-5-5 output only, so its
// weight is easy to read: 50 000 output tokens at $20 per million is $1.
import { describe, expect, it } from 'vitest'
import { claudeWindowMinutes } from '../../src/shared/agent/limits'
import type { UsageRecord } from '../../src/shared/usage/response.mjs'
import { MIN_UTILIZATION, REASONS, ROUNDING, SEVEN_DAY_MINUTES, estimateShare, shareOf, windowWeight } from '../../src/shared/usage/share-estimate.mjs'

const RESETS_AT = Date.parse('2026-11-30T00:00:00Z') / 1000
const SINCE = Date.parse('2026-11-23T00:00:00Z')
const RECEIVED_AT = Date.parse('2026-11-28T00:00:00Z')

/** A response at `time` of `dollars` API dollars: claude-opus-5-5 output only. */
function response(time: string, dollars: number): UsageRecord {
  return { session: 's', subagent: null, id: time, ts: Date.parse(time), model: 'claude-opus-5-5', fast: false, input: 0, output: dollars * 50_000, cacheRead: 0, write5m: 0, write1h: 0, compacted: false, limitsRefused: false }
}

const window = { utilization: 0.58, resetsAt: RESETS_AT, receivedAt: RECEIVED_AT, windowMinutes: SEVEN_DAY_MINUTES }

describe('estimateShare', () => {
  it('gives k = U / W over the responses and the calls from the window start to the moment the share was read', () => {
    const records = [response('2026-11-23T00:00:00Z', 1), response('2026-11-25T12:00:00Z', 2), response('2026-11-28T00:00:00Z', 1)]
    const calls = [{ at: Date.parse('2026-11-26T00:00:00Z'), costUsd: 1 }]
    const estimate = estimateShare({ ...window, records, calls })
    expect(estimate.estimate).toBe(true)
    expect(estimate.since).toBe(SINCE)
    expect(estimate.until).toBe(RECEIVED_AT)
    expect(estimate.weight).toBeCloseTo(5, 9)
    expect(estimate.k).toBeCloseTo(0.58 / 5, 12)
  })

  it('leaves out of W a response or a call before the window start and one after the share was read', () => {
    const records = [response('2026-11-22T23:59:59Z', 100), response('2026-11-24T00:00:00Z', 2), response('2026-11-28T00:00:01Z', 100)]
    const calls = [
      { at: SINCE - 1, costUsd: 100 },
      { at: RECEIVED_AT + 1, costUsd: 100 },
    ]
    const estimate = estimateShare({ ...window, records, calls })
    expect(estimate.weight).toBeCloseTo(2, 9)
    expect(estimate.k).toBeCloseTo(0.29, 12)
    expect(windowWeight({ since: SINCE, until: RECEIVED_AT }, records, calls)).toBeCloseTo(2, 9)
  })

  it('counts a call exactly at the window start and one exactly when the share was read', () => {
    const calls = [
      { at: SINCE, costUsd: 0.25 },
      { at: RECEIVED_AT, costUsd: 0.75 },
    ]
    expect(estimateShare({ ...window, calls }).weight).toBeCloseTo(1, 9)
  })

  it('gives the spread of k from rounding U to a whole percent: (U ± 0.005) / W', () => {
    const estimate = estimateShare({ ...window, records: [response('2026-11-24T00:00:00Z', 2)] })
    expect(ROUNDING).toBe(0.005)
    expect(estimate.low).toBeCloseTo(0.575 / 2, 12)
    expect(estimate.high).toBeCloseTo(0.585 / 2, 12)
  })

  it('gives no estimate below MIN_UTILIZATION, and names the reason', () => {
    expect(MIN_UTILIZATION).toBe(0.05)
    const records = [response('2026-11-24T00:00:00Z', 2)]
    const below = estimateShare({ ...window, utilization: 0.04, records })
    expect(below).toMatchObject({ estimate: false, reason: 'below-minimum', utilization: 0.04, since: SINCE })
    expect(below.weight).toBeCloseTo(2, 9)
    expect(below.k).toBeUndefined()
    expect(estimateShare({ ...window, utilization: MIN_UTILIZATION, records }).estimate).toBe(true)
    expect(REASONS['below-minimum']).toMatch(/less than 5%/)
  })

  it('gives no estimate without a window: no share, no reset time, no length, or the share read outside the window', () => {
    const records = [response('2026-11-24T00:00:00Z', 2)]
    for (const missing of [{ utilization: null }, { resetsAt: null }, { windowMinutes: null }, { receivedAt: SINCE - 1 }, { receivedAt: RESETS_AT * 1000 + 1 }]) {
      expect(estimateShare({ ...window, ...missing, records })).toMatchObject({ estimate: false, reason: 'no-window' })
    }
    expect(REASONS['no-window']).not.toBe('')
  })

  it('gives no estimate when nothing in the window weighs anything', () => {
    const estimate = estimateShare({ ...window, records: [response('2026-11-20T00:00:00Z', 3)], calls: [] })
    expect(estimate).toMatchObject({ estimate: false, reason: 'no-weight', weight: 0 })
    expect(REASONS['no-weight']).not.toBe('')
  })

  it('takes the 7-day window length the app takes', () => {
    expect(SEVEN_DAY_MINUTES).toBe(claudeWindowMinutes('seven_day'))
  })
})

describe('shareOf', () => {
  it('gives a slice the share k times its weight, with its spread, and nothing without an estimate', () => {
    const estimate = estimateShare({ ...window, records: [response('2026-11-24T00:00:00Z', 2)] })
    const share = shareOf(estimate, 0.5)
    expect(share?.share).toBeCloseTo(0.145, 12)
    expect(share?.low).toBeCloseTo(0.575 / 4, 12)
    expect(share?.high).toBeCloseTo(0.585 / 4, 12)
    expect(shareOf(estimateShare({ ...window, utilization: 0.01, records: [] }), 1)).toBeNull()
  })
})
