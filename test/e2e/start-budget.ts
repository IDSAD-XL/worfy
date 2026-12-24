// The time an Auberge-sized Project may take to become interactive, in the start test of
// test/e2e/epic-frame.spec.ts. A pure function, so test/unit/e2e-start-budget.test.ts checks it
// without a window.

import { RUNNER_PROBE, RUNNER_REFERENCE_START } from './runner-reference-start'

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
 * The ceiling of a normal runner: no start on GitHub Actions passes over it, however slow the one-Ticket
 * reference; only a runner slow by itself gets more (startLimits). The slowest Auberge-sized start the runner measured is 4853 ms (3717–4853 ms over the
 * runs of 2026-10-28); 4853 × 1.5 = 7280, rounded up to 7.3 s. The margin of 1.5 holds the runner's
 * spread between runs: its Auberge-sized start ranged from 1736 to 4853 ms. A check of its own
 * (overCeiling), not a Math.min inside startBudget, so its failure says it was the ceiling
 * (worfy-polish ticket 244).
 */
export const RUNNER_START_CAP_MS = 7_300

/**
 * The slowest one-Ticket start (R) the start test accepts on a normal runner of GitHub Actions (startLimits has the others): the 90th percentile of R
 * over normal runs times the margin, both recorded in test/e2e/runner-reference-start.ts, rounded up
 * to 100 ms (1658 × 1.5 = 2487, 2.5 s).
 */
export const REFERENCE_LIMIT_MS = Math.ceil((RUNNER_REFERENCE_START.p90Ms * RUNNER_REFERENCE_START.margin) / 100) * 100

type Env = Readonly<Record<string, string | undefined>>

/** The speed of the machine a start ran on, measured without worfy: the probe window of test/e2e/probe-start.ts. */
export interface Machine {
  /** The median probe start of this run. */
  probeMs: number
  /** That start against the usual one of the runner: 2 is a machine half as fast. */
  times: number
}

/**
 * The machine by its `probes`, or null when it cannot be judged: no probe, one that failed, or a `platform`
 * without a recorded usual time (RUNNER_PROBE).
 */
export function machineOf(probes: readonly (number | null)[], platform: string): Machine | null {
  const usualMs = RUNNER_PROBE.usualMs[platform]
  const sorted = probes.filter((probe) => probe !== null).sort((a, b) => a - b)
  if (usualMs === undefined || sorted.length === 0 || sorted.length < probes.length) return null
  const probeMs = sorted[Math.floor(sorted.length / 2)]!
  return { probeMs, times: probeMs / usualMs }
}

const isSlow = (times: number): boolean => times >= RUNNER_PROBE.slowFrom

/**
 * The limits of a start on `machine`. On a slow runner both grow with its slowness, so a slow machine
 * alone passes and a slow worfy on it still fails. Between the usual speed and a slow one they stay as they
 * are: a normal runner gets no more than before. On a faster runner the one-Ticket limit shrinks with
 * it, or a worfy twice as slow would pass there (927 ms doubled is far below 2500); the ceiling, over a start
 * that varies more, does not. A machine not measured keeps the plain limits.
 */
export function startLimits(machine: Machine | null): { referenceMs: number; ceilingMs: number } {
  const times = machine?.times ?? 1
  const slow = isSlow(times) ? times : 1
  const reference = isSlow(times) ? times : Math.min(1, times)
  return { referenceMs: Math.round(REFERENCE_LIMIT_MS * reference), ceilingMs: Math.round(RUNNER_START_CAP_MS * slow) }
}

const howFast = (machine: Machine): string => `the probe window, which has no worfy in it, took ${machine.probeMs} ms, ${machine.times.toFixed(2)} × its usual time on this runner`

/** The line of the log that says how fast the runner was and what it did to the limits. */
export function machineLine(probes: readonly (number | null)[], machine: Machine | null): string {
  const starts = `probe window ${probes.map((probe) => (probe === null ? 'failed' : `${probe} ms`)).join(', ')}`
  if (machine === null) return `runner speed: ${starts}; not judged, so the limits are the plain ones`
  const { referenceMs, ceilingMs } = startLimits(machine)
  return `runner speed: ${isSlow(machine.times) ? 'SLOW RUNNER, ' : ''}${starts}; ${howFast(machine)}; one-Ticket limit ${referenceMs} ms, ceiling ${ceilingMs} ms`
}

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
 * Actions, where the reference is measured, and only over the limit of its `machine` (startLimits).
 */
export function slowReference(referenceMs: number, env: Env, machine: Machine | null = null): string | null {
  const limit = startLimits(machine).referenceMs
  if (env.GITHUB_ACTIONS !== 'true' || referenceMs <= limit) return null
  if (machine !== null) {
    return (
      `a one-Ticket Project became interactive in ${referenceMs} ms (median of the reference starts), over ${limit} ms, the limit for a runner of this speed: ` +
      `${howFast(machine)}. The speed of the runner does not explain it: the start of worfy got slower`
    )
  }
  return (
    `a one-Ticket Project became interactive in ${referenceMs} ms (median of the reference starts), over ${limit} ms: ` +
    `${RUNNER_REFERENCE_START.margin} × the runner's 90th percentile of ${RUNNER_REFERENCE_START.p90Ms} ms on normal runs ` +
    `(test/e2e/runner-reference-start.ts; usually ${RUNNER_REFERENCE_START.typicalMs} ms). The start of a one-Ticket Project got slower, or the runner did`
  )
}

/** Why the Auberge-sized start `interactiveMs` is over the ceiling of its `machine` (startLimits), or null: only on GitHub Actions. */
export function overCeiling(interactiveMs: number, env: Env, machine: Machine | null = null): string | null {
  const ceiling = startLimits(machine).ceilingMs
  if (env.GITHUB_ACTIONS !== 'true' || interactiveMs <= ceiling) return null
  const speed = machine === null ? '' : ` (${howFast(machine)})`
  return `the Auberge-sized Project became interactive in ${interactiveMs} ms, over the runner's ceiling of ${ceiling} ms, whatever the one-Ticket start${speed}`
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
 * start passes all three. `machine` is the speed of the runner by itself (machineOf); null, the limits are
 * those of a normal runner.
 */
export function startFailures(interactiveMs: number, referenceMs: number, env: Env, machine: Machine | null = null): string[] {
  return [slowReference(referenceMs, env, machine), overCeiling(interactiveMs, env, machine), overRatio(interactiveMs, referenceMs, env)].filter((failure): failure is string => failure !== null)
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
