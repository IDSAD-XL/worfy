// The known start of a one-Ticket Project on the GitHub macOS runner: the value the reference start of
// the Auberge-sized start test (test/e2e/epic-frame.spec.ts) is held against, through REFERENCE_LIMIT_MS
// and slowReference in test/e2e/start-budget.ts. A recorded measurement, not a setting: change it only
// with new runs, named here with their ids and date.

export const RUNNER_REFERENCE_START = {
  /**
   * The median one-Ticket start (R, the median of three starts) over 108 macos-e2e jobs of main
   * 2026-11-09..25, measured for worfy-polish ticket 152: the runner's usual R. Its 75th percentile
   * was 1406 ms and its 90th 1658 ms.
   */
  typicalMs: 1204,
  /**
   * The slowest R the runner measured: run 47479800901 of main (2026-12-05 04:39 UTC), job
   * macos-e2e (3/3), its retry: one-Ticket starts 2924, 3382 and 2332 ms. The runner was slow as a
   * whole that hour, not the one-Ticket start alone: the Auberge-sized start took 8661 ms, 3.0 times
   * R, inside its usual ratio. Other R of the same weeks: 2248 (the same run, first attempt), 1854
   * and 2418 (run 47486089545, 2026-12-05 05:53 UTC), 1373 and 1696 (runs 48319713195 and
   * 48352860936, 2026-12-09).
   */
  slowestMs: 2924,
  source: 'macos-e2e (3/3) of main push run 47479800901, 2026-12-05 04:39 UTC, retry 1',
  /**
   * The headroom over the slowest R, the same 1.5 the runner's ceiling RUNNER_START_CAP_MS takes over
   * the slowest Auberge-sized start: R spread from 565 to 2924 ms between runs of the same code.
   */
  margin: 1.5,
} as const
