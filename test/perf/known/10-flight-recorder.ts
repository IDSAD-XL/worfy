// The live Run of the heavy Session in the Flight Recorder: open() and its recomputes read the
// transcripts in main. Over the budget on the Linux CI runner (a block of 224 ms), within it on a Mac
// (150-172 ms). Ticket 10 recomputes by new lines only.
// Measured 2026-12-01 on the Linux CI runner (GitHub Actions run 46697301979, linux-tests 4/4).
import type { KnownViolation } from '../../contract/perf/budget'

export default { scenario: 'flight-recorder', ticket: '10', maxMs: 223.8, p99Ms: 47.3, speedMs: 14.5 } satisfies KnownViolation
