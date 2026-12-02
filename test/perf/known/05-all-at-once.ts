// Every source at once on live streaming. What is left of it is the Flight Recorder's block (ticket 10): measured on a
// Mac on 2026-12-02, all-at-once is 35-38 / 158-178 ms, and 2.3-2.8 / 10-22 ms with the Flight Recorder left out of it.
// Within the budget on a Mac; on the Linux CI runner the Flight Recorder alone holds the main thread for 224 ms
// (10-flight-recorder.ts), so this file stays until ticket 10 takes that block away, and goes with it.
// The numbers below were measured 2026-12-01 on the Linux CI runner (GitHub Actions run 46697301979, linux-tests 4/4).
import type { KnownViolation } from '../../contract/perf/budget'

export default { scenario: 'all-at-once', ticket: '05', maxMs: 300.4, p99Ms: 239.4, speedMs: 14.5 } satisfies KnownViolation
