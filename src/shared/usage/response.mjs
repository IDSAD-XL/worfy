// The rule that turns a model response of a Claude Code transcript into tokens, and the weights of those tokens: the
// one rule by which worfy counts usage — in scripts/agent-cost.mjs and in the app's readers, slices, prompt cache
// losses and the calibration of the Limits share (Epic worfy-limits-ledger). Plain JavaScript without Node modules,
// so scripts/ can import it without a build (types in response.d.mts), like src/shared/workflow/verdict.mjs.
//
// Every model response is an `assistant` line whose `message.usage` holds the token counts. A response of several
// content blocks is written as several lines with one `message.id`, and the output count grows from line to line; a
// subagent's response may be written both in its own transcript and in the main session's. So a response is counted
// once, by `message.id` across all files: the earliest time, the largest count of each kind (mergeById). A response
// of the model `<synthetic>` is Claude Code's own text, not a model call: it has no tokens and is skipped.

/**
 * API list prices, dollars per million tokens: input, output, cache read, cache write with a 5-minute lifetime, cache
 * write with a 1-hour lifetime. The same table the process analytics of 2026-10-27 used. The weights of a
 * subscription's Limits are not published; the ratios of these prices stand in for them, so the unit of a weight is
 * the API dollar (API-equivalent), the same unit as `total_cost_usd` of the SDK. A model not in the table is priced
 * as FALLBACK_MODEL.
 */
export const PRICES = {
  // The 5.6 rows, and the cache read of Sonnet 5.5 (0.05x its input): https://platform.claude.com/docs/en/about-claude/pricing,
  // read 2026-12-22.
  'claude-opus-5-6': [4, 20, 0.2, 5, 8],
  'claude-sonnet-5-6': [2, 10, 0.1, 2.5, 4],
  'claude-opus-5-5': [4, 20, 0.2, 5, 8],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5, 4],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125, 0.2],
  'claude-opus-4-8': [5, 25, 0.5, 6.25, 10],
  'claude-haiku-4-5-20251001': [1, 5, 0.1, 1.25, 2],
}
export const FALLBACK_MODEL = 'claude-opus-5-5'
/** A response in fast mode (`usage.speed` "fast") costs this many times the table. */
export const FAST_MULTIPLIER = 2

/** The token counts of a record, the ones merged by their largest value. */
const COUNTS = ['input', 'output', 'cacheRead', 'write5m', 'write1h']

const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0)
const text = (value) => (typeof value === 'string' && value !== '' ? value : undefined)

/**
 * The record of one transcript line, or null when the line is no model response: not an `assistant` line, no
 * `message.usage`, the model `<synthetic>`, or a timestamp that does not parse. The cache write is split into its
 * 5-minute and 1-hour parts by `usage.cache_creation`; a line without that split writes it all with 5 minutes.
 * The id is `message.id`, else the line's `requestId`, else `fallbackId`, else null. The Session and the Subagent are the
 * caller's, else the line's `sessionId` and `agentId`. The reader marks start false: a reader sets them.
 */
export function responseOf(entry, { session, subagent, fallbackId } = {}) {
  const message = entry?.type === 'assistant' ? entry.message : undefined
  const usage = message?.usage
  if (!usage || typeof usage !== 'object' || message.model === '<synthetic>') return null
  const ts = Date.parse(entry.timestamp)
  if (Number.isNaN(ts)) return null
  const split = usage.cache_creation
  const hasSplit = split && typeof split === 'object' && ('ephemeral_5m_input_tokens' in split || 'ephemeral_1h_input_tokens' in split)
  const written = count(usage.cache_creation_input_tokens)
  return {
    session: session ?? text(entry.sessionId) ?? '',
    subagent: subagent !== undefined ? subagent : (text(entry.agentId) ?? null),
    id: message.id || entry.requestId || fallbackId || null,
    ts,
    model: message.model || '',
    fast: usage.speed === 'fast',
    input: count(usage.input_tokens),
    output: count(usage.output_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    write5m: hasSplit ? count(split.ephemeral_5m_input_tokens) : written,
    write1h: hasSplit ? count(split.ephemeral_1h_input_tokens) : 0,
    compacted: false,
    limitsRefused: false,
  }
}

/**
 * The records counted once by id, in the order each id first came; a record without an id stays on its own. A later
 * copy of an id is merged into the first record, which is changed in place: the largest of each count, a reader mark
 * set by either copy, and the time, Session and Subagent of the earlier copy. The model and `fast` stay the first
 * copy's. `onMerge(seen, copy, earlier)` runs after each merge, so a caller merges the fields of its own; `earlier`
 * says the copy was earlier than every copy before it. `duplicates` is the number of copies merged.
 */
export function mergeById(records, onMerge) {
  const byId = new Map()
  let duplicates = 0
  for (const record of records) {
    const seen = record.id === null ? undefined : byId.get(record.id)
    if (seen === undefined) {
      byId.set(record.id ?? Symbol('no id'), record)
      continue
    }
    duplicates++
    for (const key of COUNTS) seen[key] = Math.max(seen[key], record[key])
    seen.compacted ||= record.compacted
    seen.limitsRefused ||= record.limitsRefused
    const earlier = record.ts < seen.ts
    if (earlier) {
      seen.ts = record.ts
      seen.session = record.session
      seen.subagent = record.subagent
    }
    onMerge?.(seen, record, earlier)
  }
  return { records: [...byId.values()], duplicates }
}

/** The context of a request: what it sent uncached, read from the cache and wrote to it. */
export const contextOf = (record) => record.input + record.cacheRead + record.write5m + record.write1h

/** Every token of a response: its context and its output. */
export const tokensOf = (record) => record.input + record.output + record.cacheRead + record.write5m + record.write1h

/** A rewrite: the response wrote more than half of its context to the cache, so the cache it had was lost. */
export const isRewrite = (record) => record.write5m + record.write1h > contextOf(record) / 2

/** Whether the table has the model; another one is priced as FALLBACK_MODEL. */
export const isPriced = (model) => Object.hasOwn(PRICES, model)

/** The list prices of a model, FALLBACK_MODEL's for a model not in the table. */
export const pricesOf = (model) => (isPriced(model) ? PRICES[model] : PRICES[FALLBACK_MODEL])

/** The factor from a token count times its list price to API dollars: per million, times FAST_MULTIPLIER when fast. */
export const scaleOf = (record) => (record.fast ? FAST_MULTIPLIER : 1) / 1e6

/** The weight of a response in API dollars: `cost`, all of it; `write`, its cache write part. */
export function costOf(record) {
  const [input, output, read, write5m, write1h] = pricesOf(record.model)
  const k = scaleOf(record)
  const write = (record.write5m * write5m + record.write1h * write1h) * k
  return { cost: (record.input * input + record.output * output + record.cacheRead * read) * k + write, write }
}
