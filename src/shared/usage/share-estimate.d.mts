// Types of share-estimate.mjs: the share of the 7-day Limits window per API dollar. See that file for the rule.
import type { UsageCounts, UsageRecord } from './response.mjs'

export declare const MIN_UTILIZATION: number
export declare const ROUNDING: number
export declare const SEVEN_DAY_MINUTES: number

export type NoEstimateReason = 'no-window' | 'below-minimum' | 'no-weight'
export declare const REASONS: Readonly<Record<NoEstimateReason, string>>

/** A record a weight is taken of: its time and what costOf of response.mjs reads. */
export type WeighedRecord = UsageCounts & Pick<UsageRecord, 'ts' | 'model' | 'fast'>

/** A call that comes with its weight in API dollars: an Assistant call of usage.json. */
export interface WeighedCall {
  /** When the call ended, ms since the epoch. */
  at: number
  costUsd: number
}

export interface ShareInput {
  /** The share of the window, 0..1 (`seven_day.utilization` of limits.json); null when unknown. */
  utilization: number | null | undefined
  /** When the window resets, Unix seconds; null when unknown. */
  resetsAt: number | null | undefined
  /** When the share was read, ms since the epoch. */
  receivedAt: number | null | undefined
  /** The length of the window in minutes; null when unknown. */
  windowMinutes: number | null | undefined
  records?: Iterable<WeighedRecord>
  calls?: Iterable<WeighedCall>
}

export interface ShareEstimate {
  estimate: true
  utilization: number
  /** The window start, ms since the epoch. */
  since: number
  /** The end of what W counts: the moment the share was read, ms. */
  until: number
  /** W: the weight in API dollars from `since` to `until`. */
  weight: number
  /** The share of the window per API dollar, U / W. */
  k: number
  /** k with U rounded down and up by ROUNDING. */
  low: number
  high: number
}

export interface NoShareEstimate {
  estimate: false
  reason: NoEstimateReason
  utilization: number | null
  since: number | null
  until: number | null
  /** W when the window is known, else null. */
  weight: number | null
  k?: undefined
  low?: undefined
  high?: undefined
}

export declare function windowWeight(span: { since: number; until: number }, records: Iterable<WeighedRecord>, calls?: Iterable<WeighedCall>): number
export declare function estimateShare(input: ShareInput): ShareEstimate | NoShareEstimate
export declare function shareOf(estimate: ShareEstimate | NoShareEstimate, weight: number): { share: number; low: number; high: number } | null
