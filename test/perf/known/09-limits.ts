// ledger.read of the week with the Bindings of the Canvas: the parse of the transcripts and the build
// of the ledger run in main. Ticket 09 moves the tails of the live Run into the worker and limits the
// reads; the ledger itself goes to a worker in worfy-polish 193.
// Measured 2026-12-01 on the Linux CI runner (GitHub Actions run 46697301979, linux-tests 4/4).
import type { KnownViolation } from '../../contract/perf/budget'

export default { scenario: 'limits', ticket: '09', maxMs: 311.9, p99Ms: 204.3, speedMs: 14.5 } satisfies KnownViolation
