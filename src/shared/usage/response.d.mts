// Types of response.mjs: the rule that turns a model response into tokens, and their weights. See that file for the rule.

/** One model response of a transcript, counted once by its id. */
export interface UsageRecord {
  /** The Session the response belongs to: the caller's, else the line's `sessionId`; '' when neither is known. */
  session: string
  /** The Subagent that made the response: the caller's, else the line's `agentId`; null for a main session. */
  subagent: string | null
  /** `message.id`, else the line's `requestId`, else the caller's fallback id; null without any. */
  id: string | null
  /** The time of the response, ms since the epoch; after mergeById, the earliest copy's. */
  ts: number
  /** The model of the response, '' when the line names none. */
  model: string
  /** The response ran in fast mode (`usage.speed` "fast"): its weight is FAST_MULTIPLIER times the table. */
  fast: boolean
  /** Tokens sent uncached. */
  input: number
  output: number
  /** Tokens read from the prompt cache. */
  cacheRead: number
  /** Tokens written to the cache with a 5-minute lifetime; all of the write when the line has no split. */
  write5m: number
  /** Tokens written to the cache with a 1-hour lifetime. */
  write1h: number
  /**
   * Set by a reader, not by responseOf: the line before the response is a compaction summary (`isCompactSummary`),
   * so the context the response sends is the summary, not the conversation before it.
   */
  compacted: boolean
  /** Set by a reader, not by responseOf: the response is a refusal of the Limits (the window is spent). */
  limitsRefused: boolean
}

/** List prices, dollars per million tokens: input, output, cache read, 5-minute cache write, 1-hour cache write. */
export type Prices = readonly [input: number, output: number, cacheRead: number, write5m: number, write1h: number]

export declare const PRICES: Readonly<Record<string, Prices>>
export declare const FALLBACK_MODEL: string
export declare const FAST_MULTIPLIER: number

export interface ResponseOptions {
  session?: string
  subagent?: string | null
  /** The id of a response whose line has neither `message.id` nor `requestId`. */
  fallbackId?: string
}

export declare function responseOf(entry: unknown, options?: ResponseOptions): UsageRecord | null

export declare function mergeById<R extends UsageRecord>(
  records: Iterable<R>,
  onMerge?: (seen: R, copy: R, earlier: boolean) => void,
): { records: R[]; duplicates: number }

/** The token counts of a record: what contextOf, tokensOf, isRewrite and costOf read. */
export type UsageCounts = Pick<UsageRecord, 'input' | 'output' | 'cacheRead' | 'write5m' | 'write1h'>

export declare function contextOf(record: UsageCounts): number
export declare function tokensOf(record: UsageCounts): number
export declare function isRewrite(record: UsageCounts): boolean
export declare function isPriced(model: string): boolean
export declare function pricesOf(model: string): Prices
export declare function scaleOf(record: Pick<UsageRecord, 'fast'>): number
export declare function costOf(record: UsageCounts & Pick<UsageRecord, 'model' | 'fast'>): { cost: number; write: number }
