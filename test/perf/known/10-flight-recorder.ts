// The live Run of the heavy Session in the Flight Recorder: open() and its recomputes read the
// transcripts in main. Within the budget on the Mac that measured it (150 ms of 200 ms), over it on a
// machine about 1.4 times slower, as a CI runner may be: the file keeps such a run from going red
// until ticket 10 recomputes by new lines only.
// Measured 2026-12-01 on a Mac: the highest of three runs of test/contract/main-thread-budget.test.ts.
import type { KnownViolation } from '../../contract/perf/budget'

export default { scenario: 'flight-recorder', ticket: '10', maxMs: 150.2, p99Ms: 33.6, speedMs: 10.8 } satisfies KnownViolation
