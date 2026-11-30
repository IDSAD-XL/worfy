// A `ledger.read` answer (src/shared/ipc/ledger.ts) for the unit tests of the screens that show the Limits ledger
// (worfy-limits-ledger ticket 10): rows by Ticket and Session, a calibration with or without an estimate.
import { CACHE_LOSS_CAUSES } from '../../src/shared/usage/cache-loss'
import type { LedgerCalibration, LedgerView } from '../../src/shared/ipc/ledger'

type Row = LedgerView['ledger']['tickets'][number]

/** A row of `tokens` tokens weighing `weight` API dollars, `cached` of its context read from the cache. */
export function ledgerRow(key: string, tokens: number, weight: number, cached: number | null = 0.9, label = key): Row {
  const cacheRead = cached === null ? 0 : Math.round(tokens * cached)
  return { key, label, responses: 1, input: tokens - cacheRead, output: 0, cacheRead, cacheWrite: 0, tokens, weight, cacheReadShare: cached }
}

/** k = 0.3 / 2 dollars: a row of 0.1 dollars is 1.5 % of the week, the week at 30 %. */
export const WITH_ESTIMATE: LedgerCalibration = { estimate: true, utilization: 0.3, since: 0, until: 1, weight: 2, k: 0.15, low: 0.1475, high: 0.1525, unreadable: 0 }
export const NO_ESTIMATE: LedgerCalibration = {
  estimate: false,
  reason: 'below-minimum',
  why: 'too little of the window is used',
  utilization: 0.02,
  since: 0,
  until: 1,
  weight: 2,
  unreadable: 0,
}

export interface LedgerParts {
  tickets?: Row[]
  sessions?: Row[]
  roles?: Row[]
  rounds?: Row[]
  models?: Row[]
  vendors?: Row[]
  calibration?: LedgerCalibration
  losses?: { cause: (typeof CACHE_LOSS_CAUSES)[number]; losses: number; tokens: number; cost: number }[]
}

export function ledgerView(projectId: string, parts: LedgerParts = {}): LedgerView {
  const total = ledgerRow('total', 0, 0, null)
  const byCause = CACHE_LOSS_CAUSES.map((cause) => parts.losses?.find((loss) => loss.cause === cause) ?? { cause, losses: 0, tokens: 0, cost: 0 })
  const sum = (key: 'losses' | 'tokens' | 'cost') => byCause.reduce((all, row) => all + row[key], 0)
  return {
    projectId,
    scope: { kind: 'period', period: { kind: 'month', start: '2026-11-03T00:00:00.000Z' } },
    now: '2026-11-30T12:00:00.000Z',
    period: { start: 0, end: 1 },
    ledger: {
      total: { responses: total.responses, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, weight: 0, cacheReadShare: null },
      epics: [],
      tickets: parts.tickets ?? [],
      sessions: parts.sessions ?? [],
      roles: parts.roles ?? [],
      rounds: parts.rounds ?? [],
      models: parts.models ?? [],
      vendors: parts.vendors ?? [],
    },
    cacheLosses: { byCause, total: { losses: sum('losses'), tokens: sum('tokens'), cost: sum('cost') } },
    calibration: parts.calibration ?? WITH_ESTIMATE,
    share: null,
    run: null,
  }
}
