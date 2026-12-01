// Every source at once on live streaming. Ticket 05 (one scheduler of push updates) is the last code
// Ticket of the Epic to land; the Ticket that brings the scenario within the budget deletes the file.
// Measured 2026-12-01 on a Mac: the highest of three runs of test/contract/main-thread-budget.test.ts.
import type { KnownViolation } from '../../contract/perf/budget'

export default { scenario: 'all-at-once', ticket: '05', maxMs: 228, p99Ms: 214.1, speedMs: 10.8 } satisfies KnownViolation
