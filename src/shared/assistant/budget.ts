// The budget of the Assistant (epic worfy-assistant, ticket 05): what it spent and how often it may
// wake by itself. Everything here is pure; main keeps the ledger (src/main/assistant/budget/ledger.ts)
// and checks a wake (src/main/assistant/budget/wake-gate.ts), the Assistant's screen shows the summary.
//
// - Every call is noted with its tokens and its cost: a turn of an Assistant Session (a `wake` the
//   Assistant woke for by itself, or the `conversation` the user started) every `source-check`
//   and every request for the text of Summary (`summary`, Haiku; worfy-polish ticket 370).
// - The summary covers the local day (since the local midnight) and the week (the local day and the
//   six before it, counted by calendar dates, so a day of 23 or 25 hours is one day). It breaks the
//   tokens down by source, by wake and for the conversation. The calls of a wake count on the day of
//   the wake, so a wake at 23:59 and its call at 00:05 stay together; a `wake` call whose wake the
//   ledger does not hold (no id, or dropped after USAGE_KEEP_MS) counts at its own time, in
//   `wakes.total` but in no `byWake` entry.
// - The share of a Limits window is an estimate: worfy sees only the share of the whole window, never
//   that of one call. Method `cost-share`: the window's share times the Assistant's part of the cost
//   of all turns worfy saw since the window began — the Assistant's calls plus every other turn noted
//   with noteOtherTurn. The cost (the SDK's `total_cost_usd`) weighs a model and the cache the way
//   the price does, closer to what a window counts than a plain sum of tokens. Claude used outside
//   worfy is not seen and only adds to the window, so for the turns counted the estimate errs high;
//   with no other turn noted it is the whole window. Other turns are kept by the hour, so both sides
//   are counted from the start of the hour the window began in: up to an hour of turns from before
//   the window, the Assistant's and the others' alike.
// - Method `ledger` (worfy-limits-ledger ticket 10; owner's decision 2026-11-28, Q8 (a)): the share of the 7-day window
//   the Limits ledger gives the Assistant's calls — `k` of its calibration by every response of this Machine
//   (share-estimate.mjs) times the Assistant's cost since the window began (withLedgerShare). The ledger sees the
//   terminal too, so it divides the window among more turns than `cost-share` does; `cost-share` stays while the ledger
//   has no estimate, and for the windows the ledger does not calibrate.
import { z } from 'zod'
import { claudeWindowMinutes, SAME_WINDOW_RESET_GAP_S } from '../agent/limits'
import { shareOf, windowWeight, type NoShareEstimate, type ShareEstimate } from '../usage/share-estimate.mjs'

/** Automatic wakes of the Assistant a local day allows by default; the user's own calls are not counted. */
export const ASSISTANT_DAILY_WAKE_LIMIT = 20

/** The calls, wakes and other turns older than this are dropped from the ledger: the week and a day of margin. */
export const USAGE_KEEP_MS = 8 * 24 * 60 * 60_000

const tokens = z.number().nonnegative()

/** The tokens of one call, as the `result` event of a Session gives them (src/shared/agent/events.ts). */
export const callUsageSchema = z.object({
  inputTokens: tokens,
  outputTokens: tokens,
  cacheCreationInputTokens: tokens,
  cacheReadInputTokens: tokens,
})
export type CallUsage = z.infer<typeof callUsageSchema>

/**
 * How many requests for the text of Summary (worfy-polish ticket 370) take as much of the daily limit as one wake. A
 * wake is a Session of a larger model with tools and several turns, a request one short answer of Haiku. Decided
 * without the owner (ticket 370, result section).
 */
export const SUMMARY_REQUESTS_PER_WAKE = 10

/** `summary`: a request for the text of Summary. */
export const USAGE_CALL_KINDS = ['wake', 'conversation', 'source-check', 'summary'] as const

export const usageCallSchema = z.object({
  /** When the call ended, in milliseconds since the epoch. */
  at: z.number(),
  kind: z.enum(USAGE_CALL_KINDS),
  /** The source a `source-check` read (`slack`, `jira`, …); null for the other kinds. */
  source: z.string().nullable(),
  /** The wake a `wake` call belongs to (AssistantUsageLedger.noteWake); null for the other kinds. */
  wakeId: z.string().nullable(),
  model: z.string().nullable(),
  usage: callUsageSchema,
  costUsd: z.number().nonnegative(),
})
export type UsageCall = z.infer<typeof usageCallSchema>
/** A call as its caller notes it: the ledger stamps the time. */
export type UsageCallInput = Omit<UsageCall, 'at'>

export const usageWakeSchema = z.object({
  id: z.string(),
  at: z.number(),
  /** Whether the wake was urgent; both kinds count against the daily limit. */
  urgent: z.boolean(),
})
export type UsageWake = z.infer<typeof usageWakeSchema>

export const usageLedgerSchema = z.object({
  /** The automatic wakes, in the order they happened. */
  wakes: z.array(usageWakeSchema),
  calls: z.array(usageCallSchema),
  /** The cost of the turns of every other Session worfy ran, in USD, by the start of the hour (ms, as a string key). */
  otherCost: z.record(z.string(), z.number().nonnegative()),
  /**
   * The last running total in USD each conversation of another Session reported, and when (worfy-assistant ticket 27):
   * Claude Code restores it when it resumes the conversation, so its next turn costs only the rise. Absent in a file
   * written before it: none known.
   */
  otherTotals: z.record(z.string(), z.object({ totalUsd: z.number().nonnegative(), at: z.number() })).default({}),
})
export type UsageLedger = z.infer<typeof usageLedgerSchema>

export const emptyUsageLedger = (): UsageLedger => ({ wakes: [], calls: [], otherCost: {}, otherTotals: {} })

export interface TokenTotals {
  calls: number
  inputTokens: number
  outputTokens: number
  cacheCreationInputTokens: number
  cacheReadInputTokens: number
  /** The four kinds together. */
  tokens: number
  costUsd: number
}

export interface UsagePeriod {
  /** The start of the period, a local midnight, in ms. */
  from: number
  total: TokenTotals
  /** The checks of sources, by source. */
  sources: Record<string, TokenTotals>
  wakes: {
    /** The automatic wakes in the period. */
    count: number
    total: TokenTotals
    /** Each wake of the period with its calls, in the order of the wakes. */
    byWake: { id: string; at: number; urgent: boolean; total: TokenTotals }[]
  }
  /** What the user started: their messages to the Assistant. */
  conversation: TokenTotals
  /** The requests for the text of Summary. */
  summary: TokenTotals
}

export interface UsageSummary {
  day: UsagePeriod
  week: UsagePeriod
}

/** How the Assistant's share of a window was found: from its own cost, or by the Limits ledger. */
export const LIMITS_SHARE_METHODS = ['cost-share', 'ledger'] as const
export type LimitsShareMethod = (typeof LIMITS_SHARE_METHODS)[number]

export interface LimitsShareEstimate {
  window: string
  /** Always true: the share of one caller is never known, see the method. */
  estimate: true
  method: LimitsShareMethod
  /** The share of the whole window, 0..1, as the Limits give it. */
  utilization: number
  /** The Assistant's estimated part of it, 0..utilization. */
  share: number
  /** When the window began, in ms: its reset less its length. */
  since: number
}

const HOUR_MS = 60 * 60_000

/** The start of the hour of `at`, the key of `otherCost`. */
export function hourKey(at: number): string {
  return String(Math.floor(at / HOUR_MS) * HOUR_MS)
}

/** The local midnight `daysBack` calendar days before the day of `now`. */
export function localMidnight(now: number, daysBack = 0): number {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  day.setDate(day.getDate() - daysBack)
  return day.getTime()
}

/** The local midnight after the day of `now`. */
export function nextLocalMidnight(now: number): number {
  const day = new Date(now)
  day.setHours(24, 0, 0, 0)
  return day.getTime()
}

const noTokens = (): TokenTotals => ({ calls: 0, inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, tokens: 0, costUsd: 0 })

function add(totals: TokenTotals, call: UsageCall): void {
  const { inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens } = call.usage
  totals.calls += 1
  totals.inputTokens += inputTokens
  totals.outputTokens += outputTokens
  totals.cacheCreationInputTokens += cacheCreationInputTokens
  totals.cacheReadInputTokens += cacheReadInputTokens
  totals.tokens += inputTokens + outputTokens + cacheCreationInputTokens + cacheReadInputTokens
  totals.costUsd += call.costUsd
}

/**
 * When a call counts: a `wake` call at the time of its wake when the ledger holds it, any other at its own time. The
 * Limits ledger counts the calls of a period by it too (src/main/usage/service.ts), so both screens agree.
 */
export function countedAt(call: UsageCall, wakeTimes: ReadonlyMap<string, number>): number {
  return (call.kind === 'wake' && call.wakeId !== null ? wakeTimes.get(call.wakeId) : undefined) ?? call.at
}

// Nothing here has an upper bound at `now`: a note stamped later than now (the clock went back) still counts.
function period(ledger: UsageLedger, from: number): UsagePeriod {
  const wakeTimes = new Map(ledger.wakes.map((wake) => [wake.id, wake.at]))
  const wakes = ledger.wakes.filter((wake) => wake.at >= from)
  const byWake = new Map(wakes.map((wake) => [wake.id, { ...wake, total: noTokens() }]))
  const out: UsagePeriod = { from, total: noTokens(), sources: {}, wakes: { count: wakes.length, total: noTokens(), byWake: [] }, conversation: noTokens(), summary: noTokens() }
  for (const call of ledger.calls) {
    if (countedAt(call, wakeTimes) < from) continue
    add(out.total, call)
    if (call.kind === 'conversation') add(out.conversation, call)
    else if (call.kind === 'summary') add(out.summary, call)
    else if (call.kind === 'source-check') add((out.sources[call.source ?? 'unknown'] ??= noTokens()), call)
    else {
      add(out.wakes.total, call)
      const wake = call.wakeId === null ? undefined : byWake.get(call.wakeId)
      if (wake !== undefined) add(wake.total, call)
    }
  }
  out.wakes.byWake = [...byWake.values()]
  return out
}

/** The tokens of the local day and of the week, at `now`. */
export function usageSummary(ledger: UsageLedger, now: number): UsageSummary {
  return { day: period(ledger, localMidnight(now)), week: period(ledger, localMidnight(now, 6)) }
}

/**
 * The automatic wakes of the local day of `now`, one stamped later that day than `now` included. One stamped on a later
 * day came while the clock was ahead (worfy-polish ticket 528): it would count against every day until then.
 */
export function automaticWakesToday(ledger: UsageLedger, now: number): number {
  const from = localMidnight(now)
  const until = nextLocalMidnight(now)
  return ledger.wakes.filter((wake) => wake.at >= from && wake.at < until).length
}

/** The requests for the text of Summary of the local day of `now`, counted as automaticWakesToday counts. */
export function summaryRequestsToday(ledger: UsageLedger, now: number): number {
  const from = localMidnight(now)
  const until = nextLocalMidnight(now)
  return ledger.calls.filter((call) => call.kind === 'summary' && call.at >= from && call.at < until).length
}

/** The Assistant's estimated share of each Limits window in force whose share, reset and length are known. */
export function limitsShare(ledger: UsageLedger, windows: Readonly<Record<string, { utilization: number | null; resetsAt: number | null }>>, now: number): LimitsShareEstimate[] {
  const out: LimitsShareEstimate[] = []
  for (const [window, state] of Object.entries(windows)) {
    const minutes = claudeWindowMinutes(window)
    if (minutes === null || state.utilization === null || state.resetsAt === null || state.resetsAt * 1000 <= now) continue
    const since = state.resetsAt * 1000 - minutes * 60_000
    // Both sides from the start of the hour the window began in: the other turns are kept by the hour.
    const from = Number(hourKey(since))
    let assistant = 0
    for (const call of ledger.calls) if (call.at >= from) assistant += call.costUsd
    let other = 0
    for (const [hour, cost] of Object.entries(ledger.otherCost)) if (Number(hour) >= from) other += cost
    const all = assistant + other
    out.push({ window, estimate: true, method: 'cost-share', utilization: state.utilization, share: all > 0 ? (state.utilization * assistant) / all : 0, since })
  }
  return out
}

/**
 * The shares with the 7-day window's by the Limits ledger (method `ledger`) when its calibration has an estimate of the
 * same window (the sources give its reset time up to SAME_WINDOW_RESET_GAP_S apart): `k` — the window's rate per API dollar, as the calibration found it — times the Assistant's calls from
 * the window start up to `now`. So the share grows with each call made after the calibration was read, as `cost-share`
 * did, and never goes above the window's own share. Without an estimate, or for another window, `cost-share` stays.
 */
export function withLedgerShare(shares: readonly LimitsShareEstimate[], calibration: ShareEstimate | NoShareEstimate | null, calls: UsageLedger['calls'], now: number): LimitsShareEstimate[] {
  if (calibration === null || !calibration.estimate) return [...shares]
  const { since } = calibration
  return shares.map((share) => {
    if (share.window !== 'seven_day' || Math.abs(share.since - since) > SAME_WINDOW_RESET_GAP_S * 1000) return share
    const found = shareOf(calibration, windowWeight({ since, until: now }, [], calls))
    return found === null ? share : { ...share, method: 'ledger', share: Math.min(found.share, share.utilization) }
  })
}

/** How many of the newest wakes and requests of Summary stay whatever their age: as many as the highest daily limit counts. */
export const USAGE_KEEP_WAKES = 200
const USAGE_KEEP_SUMMARIES = USAGE_KEEP_WAKES * SUMMARY_REQUESTS_PER_WAKE

/**
 * The ledger without what is older than USAGE_KEEP_MS at `now`. What the daily limit counts stays by number too: with a
 * clock that is ahead by more than that, today's would go, and the limit could be spent twice (worfy-polish ticket 528).
 */
export function pruneUsage(ledger: UsageLedger, now: number): UsageLedger {
  const from = now - USAGE_KEEP_MS
  const summaries = new Set(ledger.calls.filter((call) => call.kind === 'summary').slice(-USAGE_KEEP_SUMMARIES))
  return {
    wakes: ledger.wakes.filter((wake, index) => wake.at >= from || index >= ledger.wakes.length - USAGE_KEEP_WAKES),
    calls: ledger.calls.filter((call) => call.at >= from || summaries.has(call)),
    otherCost: Object.fromEntries(Object.entries(ledger.otherCost).filter(([hour]) => Number(hour) >= from - HOUR_MS)),
    otherTotals: Object.fromEntries(Object.entries(ledger.otherTotals).filter(([, last]) => last.at >= from)),
  }
}
