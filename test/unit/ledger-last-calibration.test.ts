// The `ledger.read` handler keeps the calibration of its last answer (src/main/usage/last-calibration.ts, worfy-limits-ledger
// ticket 10): the Assistant's section and Settings → Assistant take the Assistant's share of the week from it
// (withLedgerShare, owner's decision 2026-11-28, Q8 (a)) without reading the transcripts again.
import { describe, expect, it } from 'vitest'
import { ledgerHandlers } from '../../src/main/ipc/ledger'
import { lastCalibration } from '../../src/main/usage/last-calibration'
import { ledgerView, NO_ESTIMATE, WITH_ESTIMATE } from './ledger-view'

describe('the last calibration of the ledger', () => {
  it('is that of the last answer of `ledger.read`, whichever Project asked', async () => {
    const answers = [ledgerView('alpha', { calibration: WITH_ESTIMATE }), ledgerView('beta', { calibration: NO_ESTIMATE })]
    const [handler] = ledgerHandlers(async () => ({ read: async () => answers.shift()! })) as unknown as [{ handle: (input: unknown, context: unknown) => Promise<unknown> }]
    const scope = { kind: 'period', period: { kind: 'month', start: '2026-11-03T00:00:00.000Z' } }
    await handler.handle({ projectId: 'alpha', scope }, {})
    expect(lastCalibration()).toEqual(WITH_ESTIMATE)
    await handler.handle({ projectId: 'beta', scope }, {})
    expect(lastCalibration()).toEqual(NO_ESTIMATE)
  })
})
