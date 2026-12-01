// Every source at once on live streaming. Ticket 05 (one scheduler of push updates) is the last code
// Ticket of the Epic to land; the Ticket that brings the scenario within the budget deletes the file.
// Measured 2026-12-01 on the Linux CI runner (GitHub Actions run 46697301979, linux-tests 4/4).
import type { KnownViolation } from '../../contract/perf/budget'

export default { scenario: 'all-at-once', ticket: '05', maxMs: 300.4, p99Ms: 239.4, speedMs: 14.5 } satisfies KnownViolation
