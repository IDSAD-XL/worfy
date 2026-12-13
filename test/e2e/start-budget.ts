// The time an Auberge-sized Project may take to become interactive, in the start test of
// test/e2e/epic-frame.spec.ts. A pure function, so test/unit/e2e-start-budget.test.ts checks it
// without a window.

import { RUNNER_REFERENCE_START } from './runner-reference-start'

/** The budget everywhere but on GitHub Actions: the start holds it on the owner's Mac (564 ms measured). */
export const START_MS = 3_000

/**
 * On the GitHub macOS runner every Project starts several times slower than on the owner's Mac, so
 * there the budget is this many times the runner's own start of a one-Ticket Project in the same
 * test (the median of three starts, R). Over 108 macos-e2e jobs of main 2026-11-09..25 the
 * Auberge-sized start N against R was 3.33 at the median, 4.63 at the 95th percentile and 5.44 at
 * most, on the code before worfy-polish ticket 152; that ticket took the two late redraws of every
 * card (831 and 1080 ms of a 5511 ms start on the runner) out of N, and its first run measured
 * 2338 against 930 ms (2.51). 5 is above that 95th percentile, so the start before the fix would
 * have passed in 103 of the 108 jobs, and 5 × R reaches the ceiling only from R = 1460 ms: R, not
 * the ceiling, sets the budget in 83 of the 108 jobs (6 × R, the ratio before, did in 56).
 */
export const START_RATIO = 5

/**
 * The ceiling of a start on the runner with no reference measured (conversationStartBudget). The
 * slowest Auberge-sized start the runner measured is 4853 ms (3717–4853 ms over the runs of
 * 2026-10-28); 4853 × 1.5 = 7280, rounded up to 7.3 s. The margin of 1.5 holds the runner's spread
 * between runs: its Auberge-sized start ranged from 1736 to 4853 ms. startBudget no longer stops at
 * it: past R = 1460 ms it turned the ratio into a wall-time check, and the Auberge-sized start
 * failed on a slow runner with every ratio under 5 (runs 47479800901 and 47486089545 of 2026-12-05,
 * worfy-polish ticket 244).
 */
export const RUNNER_START_CAP_MS = 7_300

/**
 * The slowest one-Ticket start (R) the start test accepts on GitHub Actions: the slowest R the runner
 * measured times the margin, both recorded in test/e2e/runner-reference-start.ts, rounded up to
 * 100 ms. A one-Ticket start that got slower must not raise the budget with it: it fails here,
 * on its own check (slowReference), before the Auberge-sized start is judged against it.
 */
export const REFERENCE_LIMIT_MS = Math.ceil((RUNNER_REFERENCE_START.slowestMs * RUNNER_REFERENCE_START.margin) / 100) * 100

/**
 * The budget for an Auberge-sized start, given the median one-Ticket start `referenceMs` on the
 * same machine: START_MS, except on GitHub Actions (GITHUB_ACTIONS=true), where it is START_RATIO
 * times the reference and no less than START_MS. How slow the reference itself may be is
 * slowReference's check, not a ceiling here.
 */
export function startBudget(referenceMs: number, env: Readonly<Record<string, string | undefined>>): number {
  if (env.GITHUB_ACTIONS !== 'true') return START_MS
  return Math.max(START_MS, START_RATIO * referenceMs)
}

/**
 * Why the median one-Ticket start `referenceMs` is too slow to judge the Auberge-sized start by, or
 * null when it is not: only on GitHub Actions, where the reference is measured, and only over
 * REFERENCE_LIMIT_MS.
 */
export function slowReference(referenceMs: number, env: Readonly<Record<string, string | undefined>>): string | null {
  if (env.GITHUB_ACTIONS !== 'true' || referenceMs <= REFERENCE_LIMIT_MS) return null
  return (
    `a one-Ticket Project became interactive in ${referenceMs} ms (median of the reference starts), over ${REFERENCE_LIMIT_MS} ms: ` +
    `the runner's slowest known ${RUNNER_REFERENCE_START.slowestMs} ms times ${RUNNER_REFERENCE_START.margin} ` +
    `(test/e2e/runner-reference-start.ts; usually ${RUNNER_REFERENCE_START.typicalMs} ms). The start of a one-Ticket Project got slower, ` +
    `or the runner did: the Auberge-sized start is not judged against it`
  )
}

/**
 * The budget of a start on the Orchestrator's conversation (worfy-project-panel ticket 11, test/e2e/orchestrator-start.spec.ts):
 * from the start of the page load to the Orchestrator's input field taking text. START_MS everywhere but on GitHub
 * Actions; there RUNNER_START_CAP_MS, 1.5 times the runner's slowest Auberge-sized start, which a one-Project start on the
 * conversation — no Canvas drawn — stays far below. No reference start is measured for it: the conversation start of
 * the runner has no history yet, and the ceiling holds any start the runner measured.
 */
export function conversationStartBudget(env: Readonly<Record<string, string | undefined>>): number {
  return env.GITHUB_ACTIONS === 'true' ? RUNNER_START_CAP_MS : START_MS
}

/** Whether the start test measures the one-Ticket reference: only where the budget depends on it. */
export function measuresReference(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.GITHUB_ACTIONS === 'true'
}
