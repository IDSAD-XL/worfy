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
 * The ceiling of the runner: no start on GitHub Actions passes over it, however slow the one-Ticket
 * reference. The slowest Auberge-sized start the runner measured is 4853 ms (3717–4853 ms over the
 * runs of 2026-10-28); 4853 × 1.5 = 7280, rounded up to 7.3 s. The margin of 1.5 holds the runner's
 * spread between runs: its Auberge-sized start ranged from 1736 to 4853 ms. A check of its own
 * (overCeiling), not a Math.min inside startBudget, so its failure says it was the ceiling
 * (worfy-polish ticket 244).
 */
export const RUNNER_START_CAP_MS = 7_300

/**
 * The slowest one-Ticket start (R) the start test accepts on GitHub Actions: the 90th percentile of R
 * over normal runs times the margin, both recorded in test/e2e/runner-reference-start.ts, rounded up
 * to 100 ms (1658 × 1.5 = 2487, 2.5 s).
 */
export const REFERENCE_LIMIT_MS = Math.ceil((RUNNER_REFERENCE_START.p90Ms * RUNNER_REFERENCE_START.margin) / 100) * 100

type Env = Readonly<Record<string, string | undefined>>

/**
 * The ratio budget of an Auberge-sized start, given the median one-Ticket start `referenceMs` on the
 * same machine: START_MS, except on GitHub Actions (GITHUB_ACTIONS=true), where it is START_RATIO
 * times the reference and no less than START_MS. The ceiling is overCeiling's check, not a part of it.
 */
export function startBudget(referenceMs: number, env: Env): number {
  if (env.GITHUB_ACTIONS !== 'true') return START_MS
  return Math.max(START_MS, START_RATIO * referenceMs)
}

/**
 * Why the median one-Ticket start `referenceMs` is too slow, or null when it is not: only on GitHub
 * Actions, where the reference is measured, and only over REFERENCE_LIMIT_MS.
 */
export function slowReference(referenceMs: number, env: Env): string | null {
  if (env.GITHUB_ACTIONS !== 'true' || referenceMs <= REFERENCE_LIMIT_MS) return null
  return (
    `a one-Ticket Project became interactive in ${referenceMs} ms (median of the reference starts), over ${REFERENCE_LIMIT_MS} ms: ` +
    `${RUNNER_REFERENCE_START.margin} × the runner's 90th percentile of ${RUNNER_REFERENCE_START.p90Ms} ms on normal runs ` +
    `(test/e2e/runner-reference-start.ts; usually ${RUNNER_REFERENCE_START.typicalMs} ms). The start of a one-Ticket Project got slower, or the runner did`
  )
}

/** Why the Auberge-sized start `interactiveMs` is over the runner's ceiling, or null: only on GitHub Actions. */
export function overCeiling(interactiveMs: number, env: Env): string | null {
  if (env.GITHUB_ACTIONS !== 'true' || interactiveMs <= RUNNER_START_CAP_MS) return null
  return `the Auberge-sized Project became interactive in ${interactiveMs} ms, over the runner's ceiling of ${RUNNER_START_CAP_MS} ms, whatever the one-Ticket start`
}

/** Why the Auberge-sized start `interactiveMs` is over its ratio budget (startBudget), or null. */
function overRatio(interactiveMs: number, referenceMs: number, env: Env): string | null {
  const budget = startBudget(referenceMs, env)
  if (interactiveMs <= budget) return null
  const why = env.GITHUB_ACTIONS !== 'true' ? '3 s off GitHub Actions' : budget === START_MS ? '3 s at least' : `${START_RATIO} × the ${referenceMs} ms of a one-Ticket Project`
  return `the Auberge-sized Project became interactive in ${interactiveMs} ms, over ${budget} ms: ${why}`
}

/**
 * Every check of the Auberge-sized start test that failed, each with its own text: the one-Ticket
 * start (slowReference), the runner's ceiling (overCeiling), the ratio (startBudget). Empty when the
 * start passes all three.
 */
export function startFailures(interactiveMs: number, referenceMs: number, env: Env): string[] {
  return [slowReference(referenceMs, env), overCeiling(interactiveMs, env), overRatio(interactiveMs, referenceMs, env)].filter((failure): failure is string => failure !== null)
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
