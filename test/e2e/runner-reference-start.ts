// The known start of a one-Ticket Project on the GitHub macOS runner, and the known speed of the runner itself
// (RUNNER_PROBE). The first is the value the reference start of the Auberge-sized start test
// (test/e2e/epic-frame.spec.ts) is held against, through REFERENCE_LIMIT_MS and slowReference in
// test/e2e/start-budget.ts. Recorded measurements, not settings: change them only with new runs, named
// here with their dates.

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

/**
 * The usual time of the probe window (test/e2e/probe-start.ts) on the GitHub runner of each system: what
 * machineOf in test/e2e/start-budget.ts holds the probe starts of a run against. A recorded measurement
 * too, of this probe on one major Electron: another one, or a change of the probe, needs new runs.
 */
export const RUNNER_PROBE = {
  /**
   * Windows: the median over the 8 windows-e2e runners of one run (450, 530, 554, 561, 672, 676, 697 and
   * 735 ms, each the median of 7 starts). No macOS number: two runners were measured, and there the probe
   * swung by a factor of two from start to start, so macOS keeps the plain limits until its logs give one.
   */
  usualMs: { win32: 616 } as Readonly<Record<string, number>>,
  source: 'the 8 windows-e2e jobs of run 51634986195, 2026-12-24, worfy-polish ticket 399',
  /** The major version of Electron it was measured on; test/unit/e2e-start-budget.test.ts holds it against package.json. */
  electronMajor: 44,
  /** From this many times the usual on, the runner is slow. The slowest of 11 normal Windows jobs 2026-12-05..24 was at 1.4, the slow one of 2026-12-24 at 2. */
  slowFrom: 1.5,
} as const
