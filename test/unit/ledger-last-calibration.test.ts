// The `ledger.read` handler keeps the calibration of its last answer (src/main/usage/last-calibration.ts, worfy-limits-ledger
// ticket 10): the Assistant's section and Settings → Assistant take the Assistant's share of the week from it
// (withLedgerShare, owner's decision 2026-11-28, Q8 (a)) without reading the transcripts again.
import { describe, expect, it } from 'vitest'
import { ledgerHandlers } from '../../src/main/ipc/ledger'
import { lastCalibration } from '../../src/main/usage/last-calibration'
import type { LedgerCalibration, LedgerView } from '../../src/shared/ipc/ledger'

const WITH_ESTIMATE: LedgerCalibration = { estimate: true, utilization: 0.3, since: 0, until: 1, weight: 2, k: 0.15, low: 0.1475, high: 0.1525, unreadable: 0 }
const NO_ESTIMATE: LedgerCalibration = { estimate: false, reason: 'no-window', why: 'no 7-day window', utilization: null, since: null, until: null, weight: null, unreadable: 0 }

/** Only the calibration is read here: the rest of the answer does not matter. */
const answer = (projectId: string, calibration: LedgerCalibration): LedgerView => ({ projectId, calibration }) as unknown as LedgerView

describe('the last calibration of the ledger', () => {
  it('is that of the last answer of `ledger.read`, whichever Project asked', async () => {
    expect(lastCalibration()).toBeNull()
    const answers = [answer('alpha', WITH_ESTIMATE), answer('beta', NO_ESTIMATE)]
    // `cache` (ticket 11) is not read here.
    const [handler] = ledgerHandlers(async () => ({ read: async () => answers.shift()!, cache: () => Promise.reject(new Error('not read')) })) as unknown as [{ handle: (input: unknown, context: unknown) => Promise<unknown> }]
    const scope = { kind: 'period', period: { kind: 'month', start: '2026-11-03T00:00:00.000Z' } }
    await handler.handle({ projectId: 'alpha', scope }, {})
    expect(lastCalibration()).toEqual(WITH_ESTIMATE)
    await handler.handle({ projectId: 'beta', scope }, {})
    expect(lastCalibration()).toEqual(NO_ESTIMATE)
  })
})
