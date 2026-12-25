// src/shared/usage/cache-loss.ts: the prompt cache losses of one conversation, their causes in order, their price,
// and the estimates the lines before an action show (worfy-limits-ledger ticket 04).
import { describe, expect, it } from 'vitest'
import {
  beforePeriod,
  CACHE_LIFETIME_MS,
  cacheLosses,
  lifetimeOf,
  lossCostOf,
  newStartEstimate,
  rereadEstimate,
  toolsChangesOf,
} from '../../src/shared/usage/cache-loss'
import { pricesOf, type UsageRecord } from '../../src/shared/usage/response.mjs'

const T0 = Date.parse('2026-11-01T10:00:00.000Z')
const MIN = 60_000
const OPUS = 'claude-opus-5-5'
const SONNET = 'claude-sonnet-5-5'

const record = (over: Partial<UsageRecord>): UsageRecord => ({
  session: 's-1',
  subagent: null,
  id: null,
  ts: T0,
  model: OPUS,
  fast: false,
  input: 0,
  output: 0,
  cacheRead: 0,
  write5m: 0,
  write1h: 0,
  compacted: false,
  limitsRefused: false,
  ...over,
})

/** A response that read its context from the cache: no loss. */
const warm = (minute: number, over: Partial<UsageRecord> = {}) =>
  record({ ts: T0 + minute * MIN, input: 5, cacheRead: 100_000, write5m: 2_000, ...over })
/** A response that wrote its whole context again: a rewrite. */
const cold = (minute: number, over: Partial<UsageRecord> = {}) =>
  record({ ts: T0 + minute * MIN, input: 5, cacheRead: 10_000, write5m: 100_000, ...over })
/** The Limits refusal of the transcript: a `<synthetic>` response a reader marks, without tokens. */
const refused = (minute: number) => record({ ts: T0 + minute * MIN, model: '<synthetic>', limitsRefused: true })

const iso = (minute: number) => new Date(T0 + minute * MIN).toISOString()

/** The one loss of a list: the test fails on none or more. */
const only = <T>(list: T[]): T => {
  expect(list).toHaveLength(1)
  return list[0] as T
}

describe('cacheLosses', () => {
  it('does not count the first response of a conversation, though it writes its whole context', () => {
    expect(cacheLosses([cold(0), warm(1)])).toEqual([])
  })

  it('does not count a response that wrote half of its context or less', () => {
    const half = record({ ts: T0 + 30 * MIN, input: 0, cacheRead: 50_000, write5m: 50_000 })
    expect(cacheLosses([warm(0), half])).toEqual([])
  })

  it('names a compaction first, though the model changed too', () => {
    const loss = only(cacheLosses([warm(0), cold(1, { compacted: true, model: SONNET })]))
    expect(loss.cause).toBe('compaction')
  })

  it('names a model switch: the previous response ran on another model', () => {
    const losses = cacheLosses([warm(0), cold(1, { model: SONNET })])
    expect(losses.map((l) => l.cause)).toEqual(['model-switch'])
  })

  it('names a model switch before a Limits wait and a long pause', () => {
    const loss = only(cacheLosses([warm(0), refused(1), cold(300, { model: SONNET })]))
    expect(loss.cause).toBe('model-switch')
  })

  it('knows a Limits wait by a refusal in the transcript, without a journal', () => {
    const losses = cacheLosses([warm(0), refused(1), cold(300)])
    expect(losses).toHaveLength(1)
    expect(only(losses)).toMatchObject({ cause: 'limits-wait', pauseMs: 300 * MIN })
    expect(only(losses).previous.ts).toBe(T0)
  })

  it('knows a Limits wait by the Run journal, without a refusal in the transcript', () => {
    const journal = [
      { kind: 'wave-started', at: iso(-5) },
      { kind: 'limits-hit', at: iso(2) },
      { kind: 'waiting-until', at: iso(2) },
      { kind: 'resumed', at: iso(299) },
    ]
    const loss = only(cacheLosses([warm(0), cold(300)], { journal }))
    expect(loss.cause).toBe('limits-wait')
  })

  it('does not take a Limits wait the pause does not cover', () => {
    const before = [
      { kind: 'limits-hit', at: iso(-60) },
      { kind: 'resumed', at: iso(-30) },
    ]
    const hitOnly = [{ kind: 'limits-hit', at: iso(2) }]
    const after = [
      { kind: 'limits-hit', at: iso(301) },
      { kind: 'resumed', at: iso(400) },
    ]
    for (const journal of [before, hitOnly, after]) {
      expect(only(cacheLosses([warm(0), cold(300)], { journal })).cause).toBe('idle')
    }
  })

  it('names a Limits wait before a long pause and a change of tools', () => {
    const loss = only(cacheLosses([warm(0), refused(1), cold(300)], { toolsChanged: [T0 + 2 * MIN] }))
    expect(loss.cause).toBe('limits-wait')
  })

  it('names a pause longer than the 5-minute cache the previous response wrote', () => {
    expect(only(cacheLosses([warm(0), cold(6)])).cause).toBe('idle')
    expect(only(cacheLosses([warm(0), cold(5)])).cause).toBe('unknown')
  })

  it('gives a previous response that wrote only to the 1-hour cache an hour', () => {
    const hour = { write5m: 0, write1h: 2_000 }
    expect(only(cacheLosses([warm(0, hour), cold(30)])).cause).toBe('unknown')
    expect(only(cacheLosses([warm(0, hour), cold(61)])).cause).toBe('idle')
  })

  it('names a pause before a change of tools', () => {
    const loss = only(cacheLosses([warm(0), cold(30)], { toolsChanged: [T0 + 10 * MIN] }))
    expect(loss.cause).toBe('idle')
  })

  it('names a change of tools of a live Session between the two responses', () => {
    expect(only(cacheLosses([warm(0), cold(2)], { toolsChanged: [T0 + MIN] })).cause).toBe('tools-changed')
    expect(only(cacheLosses([warm(0), cold(2)], { toolsChanged: [T0 + 3 * MIN, T0 - MIN] })).cause).toBe('unknown')
  })

  it('names nothing it knows "unknown"', () => {
    const losses = cacheLosses([warm(0), cold(1)])
    expect(losses).toHaveLength(1)
    expect(only(losses)).toMatchObject({ cause: 'unknown', pauseMs: MIN, tokens: 100_000 })
  })

  it('reads the responses in time order and never counts a refusal as a loss or as the previous response', () => {
    const losses = cacheLosses([cold(300), refused(1), warm(0, { model: SONNET })])
    expect(losses).toHaveLength(1)
    expect(only(losses)).toMatchObject({ cause: 'model-switch', pauseMs: 300 * MIN })
    expect(only(losses).record.ts).toBe(T0 + 300 * MIN)
  })

  it('finds every loss of a conversation', () => {
    const losses = cacheLosses([warm(0), cold(1, { model: SONNET }), warm(2, { model: SONNET }), cold(20, { model: SONNET })])
    expect(losses.map((l) => l.cause)).toEqual(['model-switch', 'idle'])
  })
})

describe('the price of a loss', () => {
  it('is the written tokens times the write weight less the read weight', () => {
    const [, , read, w5, w1] = pricesOf(OPUS)
    const r = record({ write5m: 1_000_000, write1h: 2_000_000 })
    expect(lossCostOf(r)).toBeCloseTo((w5 - read) * 1 + (w1 - read) * 2, 10)
    expect(lossCostOf(r)).toBeCloseTo(4.8 + 15.6, 10)
  })

  it('is twice that for a response in fast mode', () => {
    expect(lossCostOf(record({ write5m: 1_000_000, fast: true }))).toBeCloseTo(9.6, 10)
  })

  it('goes with each loss, at the model of the response', () => {
    const [, , read, w5] = pricesOf(SONNET)
    const loss = only(cacheLosses([warm(0), cold(1, { model: SONNET })]))
    expect(loss.cost).toBeCloseTo((100_000 * (w5 - read)) / 1e6, 10)
  })

  it('is nothing for a response of another Vendor: a Codex write is no Claude-priced loss (ticket 09 of worfy-limits-ledger)', () => {
    const codex = { ...record({ write5m: 1_000_000, model: 'gpt-5.5-codex' }), vendor: 'codex' as const }
    expect(lossCostOf(codex)).toBe(0)
    // The loss is still found and counted in tokens; only its price is 0.
    const codexRecords: (UsageRecord & { vendor: 'codex' })[] = [
      { ...warm(0), vendor: 'codex' },
      { ...cold(1), vendor: 'codex' },
    ]
    const loss = only(cacheLosses(codexRecords))
    expect(loss.tokens).toBeGreaterThan(0)
    expect(loss.cost).toBe(0)
    // A record that names Claude Code is priced as one without a Vendor.
    expect(lossCostOf({ ...record({ write5m: 1_000_000 }), vendor: 'claude' })).toBeCloseTo(4.8, 10)
  })
})

// worfy-polish ticket 455: a period starts in the middle of conversations.
describe('beforePeriod', () => {
  const start = T0 + 30 * MIN

  it('gives the last response of each conversation before the period, its last writer and a refusal after them', () => {
    const writer = warm(10, { write5m: 0, write1h: 2_000 })
    const reader = warm(20, { write5m: 0 })
    const other = cold(5, { subagent: 'u1' })
    const wall = refused(25)
    // In any order; what the period itself holds, from its first moment on, is no part of it.
    expect(beforePeriod([cold(30), wall, other, reader, cold(0), refused(15), writer, cold(40)], start)).toEqual([writer, reader, wall, other])
    expect(beforePeriod([cold(30), cold(40)], start)).toEqual([])
    // A refusal with no response before it says nothing of a pause.
    expect(beforePeriod([wall], start)).toEqual([])
    // One the conversation went on after is no wait any more.
    expect(beforePeriod([warm(0), refused(5), reader, writer], start)).toEqual([writer, reader])
  })

  it.each([
    ['a pause within the hour of the cache the last writer wrote', [warm(0, { write5m: 0, write1h: 2_000 }), warm(20, { write5m: 0 }), cold(50)], 'unknown'],
    ['a pause past the life of the cache', [warm(0), cold(20), cold(50)], 'idle'],
    ['a Limits refusal before the period', [warm(0), refused(5), warm(20), refused(25), cold(50)], 'limits-wait'],
    ['a refusal answered before the period', [warm(0), refused(5), warm(28), cold(31)], 'unknown'],
    ['another model before the period', [warm(20, { model: SONNET }), cold(50)], 'model-switch'],
  ])('with it the losses of the period are those the whole conversation has: %s', (_name, all, cause) => {
    const inPeriod = all.filter((each) => each.ts >= start)
    const whole = cacheLosses(all).filter((loss) => loss.record.ts >= start)
    expect(only(whole).cause).toBe(cause)
    expect(cacheLosses([...beforePeriod(all, start), ...inPeriod]).filter((loss) => loss.record.ts >= start)).toEqual(whole)
  })
})

describe('lifetimeOf', () => {
  it('is an hour only for a response that wrote to the 1-hour cache alone', () => {
    expect(lifetimeOf(record({ write1h: 10 }))).toBe('1h')
    expect(lifetimeOf(record({ write5m: 10, write1h: 10 }))).toBe('5m')
    expect(lifetimeOf(record({ write5m: 10 }))).toBe('5m')
    expect(lifetimeOf(record({}))).toBe('5m')
    expect(CACHE_LIFETIME_MS).toEqual({ '5m': 5 * MIN, '1h': 60 * MIN })
  })
})

describe('rereadEstimate', () => {
  it('weighs the context as a cache write against a cache read', () => {
    const [, , read, w5, w1] = pricesOf(OPUS)
    expect(rereadEstimate({ context: 200_000, model: OPUS })).toEqual({
      tokens: 200_000,
      reread: (200_000 * w5) / 1e6,
      cached: (200_000 * read) / 1e6,
    })
    expect(rereadEstimate({ context: 200_000, model: OPUS, lifetime: '1h' }).reread).toBeCloseTo((200_000 * w1) / 1e6, 10)
  })

  it('writes at the new model and reads at the current one for a model switch', () => {
    const estimate = rereadEstimate({ context: 1_000_000, model: SONNET, current: OPUS, fast: true })
    expect(estimate.reread).toBeCloseTo(pricesOf(SONNET)[3] * 2, 10)
    expect(estimate.cached).toBeCloseTo(pricesOf(OPUS)[2] * 2, 10)
  })
})

describe('newStartEstimate', () => {
  it('is the context of the first response of the new Session and its weight', () => {
    const [input, , read, w5, w1] = pricesOf(OPUS)
    const first = record({ ts: T0 + MIN, input: 10, output: 500, cacheRead: 20_000, write5m: 8_000, write1h: 2_000 })
    const later = record({ ts: T0 + 2 * MIN, cacheRead: 90_000 })
    const estimate = newStartEstimate([later, refused(0), first])
    expect(estimate?.tokens).toBe(30_010)
    expect(estimate?.cost).toBeCloseTo((10 * input + 20_000 * read + 8_000 * w5 + 2_000 * w1) / 1e6, 12)
  })

  it('is null without a response', () => {
    expect(newStartEstimate([])).toBeNull()
    expect(newStartEstimate([refused(0)])).toBeNull()
  })
})

describe('toolsChangesOf', () => {
  const row = (name: string, status: 'connected' | 'failed', tools: number | null) => ({ name, status, tools })

  it('gives the times the tools of the connected servers changed, from the first list on', () => {
    const events = [
      { type: 'mcp' as const, at: 1, servers: [row('a', 'connected', 3), row('b', 'failed', null)] },
      { type: 'mcp' as const, at: 2, servers: null },
      { type: 'mcp' as const, at: 3, servers: [row('b', 'failed', null), row('a', 'connected', 3)] },
      { type: 'mcp' as const, at: 4, servers: [row('a', 'connected', 3), row('b', 'connected', 2)] },
      { type: 'mcp' as const, servers: [row('a', 'connected', 3)] },
      { type: 'mcp' as const, at: 6, servers: [row('a', 'connected', 4)] },
    ]
    expect(toolsChangesOf(events)).toEqual([4, 6])
  })
})
