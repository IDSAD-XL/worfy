// The known start of a one-Ticket Project on the GitHub macOS runner: the value the reference start of
// the Auberge-sized start test (test/e2e/epic-frame.spec.ts) is held against, through REFERENCE_LIMIT_MS
// and slowReference in test/e2e/start-budget.ts. A recorded measurement, not a setting: change it only
// with new runs, named here with their dates.

export const RUNNER_REFERENCE_START = {
  /** The median one-Ticket start (R, the median of three starts) over those runs: the runner's usual R. */
  typicalMs: 1204,
  /**
   * The 90th percentile of R over those runs (the 75th was 1406 ms). Normal runs, not failed ones:
   * the slow R of 2026-12-05 (1854–2924 ms, runs 47479800901 and 47486089545) came with a runner slow
   * as a whole, and a limit taken from them would let a slow one-Ticket start pass.
   */
  p90Ms: 1658,
  source: '108 macos-e2e jobs of push runs of main 2026-11-09..25, measured for worfy-polish ticket 152',
  /** The headroom over the 90th percentile: the same 1.5 the runner's ceiling RUNNER_START_CAP_MS takes over its slowest start. */
  margin: 1.5,
} as const
