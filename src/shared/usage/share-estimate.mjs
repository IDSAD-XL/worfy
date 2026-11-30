// The share of the 7-day Limits window that an API dollar of weight takes, calibrated by the current window (Epic
// worfy-limits-ledger, ticket 02; the owner's decision of 2026-11-28 after objection 1 of the critic). worfy sees only
// the share of the whole window U (`seven_day.utilization` of limits.json), never that of one response. So the weight W
// of every response of this Machine from the window start to the moment U was read — the responses of the transcripts,
// weighed by costOf of response.mjs, and the calls that come with a ready weight in API dollars (the Assistant's calls
// of usage.json, their `costUsd`) — gives k = U / W, the share per API dollar; the share of any slice is k times its
// weight. A period before the window start is counted at the same k ("at this window's rate"): worfy keeps no past k.
// Plain JavaScript without Node modules, so scripts/ can import it without a build (types in share-estimate.d.mts).
import { costOf } from './response.mjs'

/**
 * Below this share of the window there is no estimate: U is a whole percent, and under 5 points the rounding errs by
 * more than 10 %. Usually the first hours after the window resets.
 */
export const MIN_UTILIZATION = 0.05
/** U is known to a whole percent: the true share lies within U ± ROUNDING. */
export const ROUNDING = 0.005
/** The length of the 7-day window in minutes: claudeWindowMinutes('seven_day') of src/shared/agent/limits.ts. */
export const SEVEN_DAY_MINUTES = 7 * 24 * 60

/** Why there is no estimate, in words a report prints. */
export const REASONS = {
  'no-window': 'the share of the window, its reset time or its length is unknown, or the share was read outside the window',
  'below-minimum': `the window is used less than ${MIN_UTILIZATION * 100}%: rounding it to a whole percent errs by more than 10%`,
  'no-weight': 'no response of this Machine weighs anything from the window start to the moment the share was read',
}

/** The weight in API dollars of the records and the calls from `since` to `until`, both included. */
export function windowWeight({ since, until }, records, calls = []) {
  let weight = 0
  for (const record of records) if (record.ts >= since && record.ts <= until) weight += costOf(record).cost
  for (const call of calls) if (call.at >= since && call.at <= until) weight += call.costUsd
  return weight
}

/**
 * The estimate of the window share per API dollar. The window starts at `resetsAt` (Unix seconds) less its length, as
 * limitsShare of the Assistant (src/shared/assistant/budget.ts) counts it; W runs from there to `receivedAt` (ms), when
 * U was read. No estimate, with the reason: no window (U, the reset time or the length unknown, or U read outside the
 * window), U below MIN_UTILIZATION, or W of 0. `weight` is given whenever the window is known.
 */
export function estimateShare({ utilization, resetsAt, receivedAt, windowMinutes, records = [], calls = [] }) {
  const known = utilization != null && resetsAt != null && windowMinutes != null && receivedAt != null
  const since = known ? resetsAt * 1000 - windowMinutes * 60_000 : null
  if (!known || receivedAt < since || receivedAt > resetsAt * 1000) {
    return { estimate: false, reason: 'no-window', utilization: utilization ?? null, since, until: receivedAt ?? null, weight: null }
  }
  const weight = windowWeight({ since, until: receivedAt }, records, calls)
  const base = { utilization, since, until: receivedAt, weight }
  if (utilization < MIN_UTILIZATION) return { estimate: false, reason: 'below-minimum', ...base }
  if (!(weight > 0)) return { estimate: false, reason: 'no-weight', ...base }
  return { estimate: true, ...base, k: utilization / weight, low: Math.max(0, utilization - ROUNDING) / weight, high: (utilization + ROUNDING) / weight }
}

/** The share of the window a slice of `weight` API dollars took, with its spread; null without an estimate. */
export function shareOf(estimate, weight) {
  if (!estimate.estimate) return null
  return { share: estimate.k * weight, low: estimate.low * weight, high: estimate.high * weight }
}
