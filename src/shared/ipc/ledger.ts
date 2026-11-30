// The `ledger` domain (Epic worfy-limits-ledger, ticket 07): where the Limits of a Project went — the model responses
// of a period, a Run, a Ticket or a Session cut by Epic, Ticket, Session, role, round, model and Vendor
// (src/shared/usage/ledger.ts), the prompt cache losses by cause (src/shared/usage/cache-loss.ts), and the share of
// the 7-day window per API dollar calibrated by the current window (src/shared/usage/share-estimate.mjs) — computed in
// main each time it is read (src/main/usage/service.ts); nothing is stored (ADR-0092). Handled in
// src/main/ipc/ledger.ts.
//
// The share of a row is the renderer's own step: `k` (and `low`, `high`) of `calibration` times the row's `weight`
// (shareOf of share-estimate.mjs). Without an estimate (`calibration.estimate` false) the screens show tokens and the
// reason. Only this Machine is read: what a Linked machine or claude.ai spent is not in any row, so `k` errs high —
// a Run's «Not counted» (`run.notCounted`) is that gap against its Journal's `actual`.
//
// `project` and `read`: a window on a Linked machine reads the ledger of the Machine the Project is on.
import { z } from 'zod'
import { CACHE_LOSS_CAUSES } from '../usage/cache-loss'
import { workPeriodSchema } from './work-track'
import { invokeChannel } from './channels'

const projectId = z.string().min(1)
const iso = z.string().refine((text) => !Number.isNaN(Date.parse(text)), 'not a time')
const ms = z.number()
const count = z.number().int().nonnegative()
const amount = z.number().nonnegative()

/** What the ledger is read for: a Work track period, a Run, a Ticket (`<epic>/<NN>`) or a Session within a period. */
export const ledgerScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('period'), period: workPeriodSchema }),
  z.object({ kind: z.literal('run'), run: z.string().min(1) }),
  z.object({ kind: z.literal('ticket'), ticket: z.string().regex(/^.+\/\d+$/u, 'not <epic>/<NN>'), period: workPeriodSchema }),
  z.object({ kind: z.literal('session'), session: z.string().min(1), period: workPeriodSchema }),
])
export type LedgerScope = z.infer<typeof ledgerScopeSchema>

/** LedgerTotals of src/shared/usage/ledger.ts. */
export const ledgerTotalsSchema = z.object({
  responses: count,
  input: amount,
  output: amount,
  cacheRead: amount,
  cacheWrite: amount,
  tokens: amount,
  /** API dollars: the unit `k` turns into a share of the window. */
  weight: amount,
  cacheReadShare: z.number().nullable(),
})

/** LedgerRow of src/shared/usage/ledger.ts. */
export const ledgerRowSchema = ledgerTotalsSchema.extend({ key: z.string(), label: z.string() })

/** Ledger of src/shared/usage/ledger.ts: the total and every slice, the heaviest row first. */
export const ledgerSlicesSchema = z.object({
  total: ledgerTotalsSchema,
  // Readonly in Ledger.
  epics: z.array(ledgerRowSchema).readonly(),
  tickets: z.array(ledgerRowSchema).readonly(),
  sessions: z.array(ledgerRowSchema).readonly(),
  roles: z.array(ledgerRowSchema).readonly(),
  rounds: z.array(ledgerRowSchema).readonly(),
  models: z.array(ledgerRowSchema).readonly(),
  vendors: z.array(ledgerRowSchema).readonly(),
})

const lossSumSchema = z.object({
  /** How many responses wrote their context to the cache again. */
  losses: count,
  /** The tokens they wrote. */
  tokens: amount,
  /** What the writes cost over reading the same tokens from a live cache, in API dollars (lossCostOf). */
  cost: amount,
})

/** The prompt cache losses of the scope: one row per cause, in the order the causes are tried, and their sum. */
export const ledgerCacheLossesSchema = z.object({
  byCause: z.array(lossSumSchema.extend({ cause: z.enum(CACHE_LOSS_CAUSES) })),
  total: lossSumSchema,
})

/**
 * The calibration of the current 7-day window (estimateShare of share-estimate.mjs): `k` with its spread from the
 * rounding of `utilization`, or the reason there is none. `unreadable`: the files and folders of the other Projects
 * of this Machine that could not be read; W counts none of their responses, so with any `k` errs high.
 */
const calibrationCommon = {
  /** U, the share of the window k is counted from (0..1); null when unknown. */
  utilization: z.number().nonnegative().nullable(),
  /** The window start and the moment U was read, ms; null when unknown. */
  since: ms.nullable(),
  until: ms.nullable(),
  /** W, API dollars from `since` to `until`; null when the window is unknown. */
  weight: amount.nullable(),
  unreadable: count,
}
export const ledgerCalibrationSchema = z.discriminatedUnion('estimate', [
  z.object({ estimate: z.literal(true), ...calibrationCommon, utilization: z.number().nonnegative(), since: ms, until: ms, weight: amount, k: amount, low: amount, high: amount }),
  z.object({ estimate: z.literal(false), ...calibrationCommon, reason: z.enum(['no-window', 'below-minimum', 'no-weight']), why: z.string() }),
])
export type LedgerCalibration = z.infer<typeof ledgerCalibrationSchema>

/** A share of the window with its spread; null without an estimate. */
export const ledgerShareSchema = z.object({ share: amount, low: amount, high: amount }).nullable()

/** A Run's own numbers: the Journal's `actual` and what the ledger did not see of it. */
export const ledgerRunSchema = z.object({
  /** `run-stopped.actual`: the share of the week the Run's Waves took; null without it. */
  actual: z.object({ share: amount, waves: count, counted: count }).nullable(),
  /** The ledger's estimate of the Run's share: `k` times the weight of its responses; null without an estimate. */
  estimate: ledgerShareSchema,
  /**
   * «Not counted»: `actual` less the estimate — work outside this Machine's transcripts. Negative when the estimate
   * is higher. Null without either.
   */
  notCounted: z.number().nullable(),
})

export const ledgerViewSchema = z.object({
  projectId,
  scope: ledgerScopeSchema,
  now: iso,
  /** The time the slices cover, ms: from `start`, up to but not including `end`. */
  period: z.object({ start: ms, end: ms }),
  ledger: ledgerSlicesSchema,
  cacheLosses: ledgerCacheLossesSchema,
  calibration: ledgerCalibrationSchema,
  /** The share of the window the scope's total took (`k` times `ledger.total.weight`); null without an estimate. */
  share: ledgerShareSchema,
  /** For a Run's scope only; null for the others. */
  run: ledgerRunSchema.nullable(),
})
export type LedgerView = z.infer<typeof ledgerViewSchema>

/** The ledger of the Project for the scope, computed now. A Run the Project has no Journal of fails the call. */
export const ledgerRead = invokeChannel('ledger.read', z.object({ projectId, scope: ledgerScopeSchema }), ledgerViewSchema, 'project', 'read')

/**
 * What the lines before a cache loss of a Session read (worfy-limits-ledger ticket 11; src/renderer/session/cache-lines.ts):
 * `k` of the current window, the Session's last response and what a new Session starts with. The renderer weighs the
 * context itself (rereadEstimate of src/shared/usage/cache-loss.ts) and takes the share with `k`.
 */
export const ledgerCacheViewSchema = z.object({
  projectId,
  calibration: ledgerCalibrationSchema,
  /**
   * The Session's last response of its own (no Subagent's) this Machine's transcripts hold: when, on which model, what
   * context it sent, and the lifetime of the cache the conversation's last write went to (lifetimeOf; 5 minutes
   * without a write). Null without one.
   */
  last: z.object({ at: ms, model: z.string(), lifetime: z.enum(['5m', '1h']), context: amount }).nullable(),
  /**
   * What a new Session starts with (newStartEstimate): the first response of the Orchestrator's latest Session
   * (`orchestrator` true), else of the Project's latest Session. Null without any.
   */
  newStart: z.object({ tokens: amount, cost: amount, orchestrator: z.boolean() }).nullable(),
})
export type LedgerCacheView = z.infer<typeof ledgerCacheViewSchema>

/** What the lines before a cache loss of the Session read, computed now. */
export const ledgerCache = invokeChannel('ledger.cache', z.object({ projectId, session: z.string().min(1) }), ledgerCacheViewSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'ledger.read': typeof ledgerRead
    'ledger.cache': typeof ledgerCache
  }
}
