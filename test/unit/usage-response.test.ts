// src/shared/usage/response.mjs: the rule that turns a model response of a Claude Code transcript into
// tokens, and the price weights of those tokens. scripts/agent-cost.mjs reports by this rule
// (test/unit/agent-cost.test.ts holds its report); the app's readers use the same module.
import { describe, expect, it } from 'vitest'
import {
  FALLBACK_MODEL,
  FAST_MULTIPLIER,
  PRICES,
  contextOf,
  costOf,
  isPriced,
  isRewrite,
  mergeById,
  pricesOf,
  responseOf,
  tokensOf,
  type UsageRecord,
} from '../../src/shared/usage/response.mjs'

interface Line {
  /** null: a line whose message has no id. */
  id?: string | null
  model?: string
  timestamp?: string
  usage?: Record<string, unknown>
  type?: string
  sessionId?: string
  agentId?: string
  requestId?: string
}

/** A transcript line of an assistant response, as Claude Code writes it. */
function line({ id = 'msg_1', model = 'claude-opus-5-5', timestamp = '2026-11-01T10:00:00.000Z', usage, type = 'assistant', sessionId = 's-1', agentId, requestId }: Line = {}) {
  return {
    type,
    sessionId,
    ...(agentId === undefined ? {} : { agentId }),
    ...(requestId === undefined ? {} : { requestId }),
    timestamp,
    message: {
      ...(id === null ? {} : { id }),
      model,
      role: 'assistant',
      content: [{ type: 'text', text: 'ok' }],
      usage: usage ?? {
        input_tokens: 3,
        output_tokens: 100,
        cache_read_input_tokens: 2000,
        cache_creation_input_tokens: 700,
        cache_creation: { ephemeral_5m_input_tokens: 500, ephemeral_1h_input_tokens: 200 },
      },
    },
  }
}

const record = (over: Partial<UsageRecord> = {}): UsageRecord => ({
  session: 's-1',
  subagent: null,
  id: 'msg_1',
  ts: 0,
  model: 'claude-opus-5-5',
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

describe('responseOf', () => {
  it('turns an assistant line into a record: its counts, the 5-minute and 1-hour writes apart', () => {
    expect(responseOf(line({ agentId: 'a1' }))).toEqual({
      session: 's-1',
      subagent: 'a1',
      id: 'msg_1',
      ts: Date.parse('2026-11-01T10:00:00.000Z'),
      model: 'claude-opus-5-5',
      fast: false,
      input: 3,
      output: 100,
      cacheRead: 2000,
      write5m: 500,
      write1h: 200,
      compacted: false,
      limitsRefused: false,
    })
  })

  it('puts the whole cache write into the 5-minute part when the line has no split', () => {
    const r = responseOf(line({ usage: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 900 } }))
    expect(r).toMatchObject({ write5m: 900, write1h: 0, cacheRead: 0, subagent: null })
  })

  it('takes a split with only one lifetime as the split', () => {
    const r = responseOf(line({ usage: { cache_creation_input_tokens: 900, cache_creation: { ephemeral_1h_input_tokens: 900 } } }))
    expect(r).toMatchObject({ write5m: 0, write1h: 900 })
  })

  it('marks a fast response', () => {
    expect(responseOf(line({ usage: { output_tokens: 5, speed: 'fast' } }))?.fast).toBe(true)
    expect(responseOf(line({ usage: { output_tokens: 5, speed: 'standard' } }))?.fast).toBe(false)
  })

  it('counts a missing, negative or non-numeric count as none', () => {
    const r = responseOf(line({ usage: { input_tokens: -4, output_tokens: 'x', cache_read_input_tokens: Number.NaN } }))
    expect(r).toMatchObject({ input: 0, output: 0, cacheRead: 0, write5m: 0, write1h: 0 })
  })

  it('skips a <synthetic> response, a line that is no response, one without usage and one without a time', () => {
    expect(responseOf(line({ model: '<synthetic>' }))).toBeNull()
    expect(responseOf(line({ type: 'user' }))).toBeNull()
    expect(responseOf({ type: 'assistant', timestamp: '2026-11-01T10:00:00.000Z', message: { id: 'm', model: 'claude-opus-5-5' } })).toBeNull()
    expect(responseOf(line({ timestamp: 'not a time' }))).toBeNull()
    expect(responseOf(null)).toBeNull()
    expect(responseOf('text')).toBeNull()
  })

  it('identifies a response by message.id, else by requestId, else by the id the caller gives', () => {
    expect(responseOf(line({ id: 'msg_x', requestId: 'req_1' }))?.id).toBe('msg_x')
    expect(responseOf(line({ id: null, requestId: 'req_1' }))?.id).toBe('req_1')
    expect(responseOf(line({ id: null }), { fallbackId: 'file#3' })?.id).toBe('file#3')
    expect(responseOf(line({ id: null }))?.id).toBeNull()
  })

  it('takes the Session and the Subagent the caller gives over those of the line', () => {
    expect(responseOf(line({ agentId: 'a1' }), { session: 's-2', subagent: 'a2' })).toMatchObject({ session: 's-2', subagent: 'a2' })
  })
})

describe('mergeById', () => {
  it('counts a response written in two files once: the earliest time, the largest count of each kind', () => {
    // The main session's copy comes first, with the smaller output; the subagent's copy is earlier.
    const later = record({ id: 'msg_1', ts: 2000, output: 10, cacheRead: 500, write5m: 100, session: 's-main' })
    const earlier = record({ id: 'msg_1', ts: 1000, output: 300, input: 4, write1h: 50, session: 's-main', subagent: 'a1' })
    const other = record({ id: 'msg_2', ts: 1500, output: 7 })
    const { records, duplicates } = mergeById([later, other, earlier])
    expect(duplicates).toBe(1)
    expect(records.map((r) => r.id)).toEqual(['msg_1', 'msg_2'])
    expect(records[0]).toMatchObject({ ts: 1000, input: 4, output: 300, cacheRead: 500, write5m: 100, write1h: 50, subagent: 'a1' })
    expect(records[1]).toBe(other)
  })

  it('keeps the Subagent of the first copy when the second one is not earlier, and joins the reader marks', () => {
    const first = record({ ts: 1000, subagent: 'a1' })
    const second = record({ ts: 1000, subagent: null, compacted: true, limitsRefused: true })
    const { records } = mergeById([first, second])
    expect(records).toEqual([{ ...first, compacted: true, limitsRefused: true }])
  })

  it('never merges records without an id', () => {
    const a = record({ id: null, output: 1 })
    const b = record({ id: null, output: 2 })
    expect(mergeById([a, b])).toEqual({ records: [a, b], duplicates: 0 })
  })

  it('tells the caller of each merge and whether the copy was earlier', () => {
    const calls: Array<[string, string, boolean]> = []
    const a = record({ id: 'm', ts: 5, session: 'a' })
    const b = record({ id: 'm', ts: 3, session: 'b' })
    const c = record({ id: 'm', ts: 9, session: 'c' })
    mergeById([a, b, c], (seen, copy, earlier) => calls.push([seen.session, copy.session, earlier]))
    expect(calls).toEqual([
      ['b', 'b', true],
      ['b', 'c', false],
    ])
  })
})

describe('context, tokens and the rewrite rule', () => {
  const r = record({ input: 10, output: 40, cacheRead: 300, write5m: 200, write1h: 100 })

  it('takes the context as input, cache read and both writes; the tokens add the output', () => {
    expect(contextOf(r)).toBe(610)
    expect(tokensOf(r)).toBe(650)
  })

  it('calls a response that writes more than half of its context to the cache a rewrite', () => {
    expect(isRewrite(record({ cacheRead: 100, write5m: 101 }))).toBe(true)
    expect(isRewrite(record({ cacheRead: 100, write1h: 100 }))).toBe(false)
    expect(isRewrite(r)).toBe(false)
    expect(isRewrite(record())).toBe(false)
  })
})

describe('weights', () => {
  it('prices each kind of token by the model, in API dollars per million', () => {
    // Cache hits of Sonnet 5.5 are 0.05x its input, $0.10 (https://platform.claude.com/docs/en/about-claude/pricing; ticket 263).
    expect(pricesOf('claude-sonnet-5-5')).toEqual([2, 10, 0.1, 2.5, 4])
    const [input, output, read, w5m, w1h] = pricesOf('claude-sonnet-5-5')
    const r = record({ model: 'claude-sonnet-5-5', input: 1e6, output: 1e6, cacheRead: 1e6, write5m: 1e6, write1h: 1e6 })
    expect(costOf(r)).toEqual({ cost: input + output + read + w5m + w1h, write: w5m + w1h })
  })

  it('prices the 5-minute and the 1-hour write apart', () => {
    const [, , , w5m, w1h] = pricesOf('claude-opus-5-5')
    expect(w1h).not.toBe(w5m)
    expect(costOf(record({ write5m: 1e6 })).write).toBe(w5m)
    expect(costOf(record({ write1h: 1e6 })).write).toBe(w1h)
  })

  it('weighs a fast response FAST_MULTIPLIER times the table, and that is twice', () => {
    const slow = record({ output: 1e6, write5m: 1e6 })
    expect(FAST_MULTIPLIER).toBe(2)
    expect(costOf({ ...slow, fast: true })).toEqual({ cost: 2 * costOf(slow).cost, write: 2 * costOf(slow).write })
  })

  it('prices Opus 5.6 and Sonnet 5.6 by their own rows, not as FALLBACK_MODEL (worfy-polish ticket 263)', () => {
    // https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-22.
    expect(isPriced('claude-opus-5-6')).toBe(true)
    expect(isPriced('claude-sonnet-5-6')).toBe(true)
    expect(pricesOf('claude-opus-5-6')).toEqual([4, 20, 0.2, 5, 8])
    expect(pricesOf('claude-sonnet-5-6')).toEqual([2, 10, 0.1, 2.5, 4])
    const tokens = { input: 1e6, output: 1e6, cacheRead: 1e6, write5m: 1e6, write1h: 1e6 }
    expect(costOf(record({ ...tokens, model: 'claude-sonnet-5-6' })).cost).toBeCloseTo(18.6)
    expect(costOf(record({ ...tokens, model: 'claude-sonnet-5-6' })).cost).toBeLessThan(costOf(record({ ...tokens, model: FALLBACK_MODEL })).cost)
  })

  it('weighs a model not in the table as FALLBACK_MODEL', () => {
    const tokens = { input: 5, output: 7, cacheRead: 11, write5m: 13, write1h: 17 }
    expect(costOf(record({ ...tokens, model: 'claude-unknown-9' }))).toEqual(costOf(record({ ...tokens, model: FALLBACK_MODEL })))
    expect(pricesOf('claude-unknown-9')).toBe(PRICES[FALLBACK_MODEL])
    expect(isPriced('claude-unknown-9')).toBe(false)
    expect(isPriced('claude-haiku-5-5')).toBe(true)
    expect(isPriced('toString')).toBe(false)
  })
})
