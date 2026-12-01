// ledger.read of the week with the Bindings of the Canvas: the parse of the transcripts and the build
// of the ledger run in main. Ticket 09 moves the tails of the live Run into the worker and limits the
// reads; the ledger itself goes to a worker in worfy-polish 193.
// Measured 2026-12-01 on a Mac: the highest of three runs of test/contract/main-thread-budget.test.ts.
import type { KnownViolation } from '../../contract/perf/budget'

export default { scenario: 'limits', ticket: '09', maxMs: 252.7, p99Ms: 213.1, speedMs: 10.8 } satisfies KnownViolation
