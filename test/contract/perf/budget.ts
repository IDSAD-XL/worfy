// The main-thread budget of worfy-perf (spec, owner's answer Q2): on the heavy-user fixture
// (test/contract/perf/heavy-user.ts) the p99 of a main-thread block stays at 50 ms or less and no block is
// longer than 200 ms. This file holds the meter of those blocks, the verdict on one scenario, the
// decision whether a run checks the 50 ms part at all (CI noise), and the reading of the known
// violations in test/perf/known/.
//
// This file and the fixture lie under test/contract/, not test/perf/ as ticket 01 lists them:
// tsconfig.test.node.json (composite) lists only test/unit and test/contract, as
// test/contract/scratch-gen.ts says. The known files are loaded at run time and need no listing.
//
// A block is the time the event loop does not answer: the lateness of a timer, as
// perf_hooks.monitorEventLoopDelay measures it. Under Electron's Node (pnpm test) the histogram
// records the whole interval between two ticks of its timer, the resolution included — an idle loop
// reads about 10-11 ms at a resolution of 10 ms — so the meter takes the resolution off each value.
import { readdir } from 'node:fs/promises'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The budget (owner's answer Q2). */
export const BUDGET = { p99Ms: 50, maxMs: 200 } as const

/**
 * The CI noise rule (spec: the noise of CI is decided by a measurement): a run measures the empty scenario this many
 * times; when its p99 is above NOISE_P99_MS — half the budget — in at least one of them, the run
 * checks the 200 ms part only, and the 50 ms part is checked by `pnpm test:perf` on a quiet machine.
 */
export const NOISE_RUNS = 5
export const NOISE_P99_MS = 25

/** The timer interval of the meter: Node's default for monitorEventLoopDelay. */
export const RESOLUTION_MS = 10

/** The folder of the known violations: one file per scenario that breaks the budget today. */
export const KNOWN_DIR = join(import.meta.dirname, '..', '..', 'perf', 'known')

export interface Blocks {
  /** The 99th percentile of the main-thread block over the scenario, ms. */
  p99Ms: number
  /** The longest block, ms. */
  maxMs: number
  /** How many times the meter's timer fired. */
  samples: number
  /** How long the scenario ran, ms. */
  durationMs: number
}

/** A value of the histogram (ns) as a block (ms): the interval of the timer taken off. */
export const block = (nanoseconds: number): number => Math.max(0, nanoseconds / 1e6 - RESOLUTION_MS)
const round = (value: number): number => Math.round(value * 10) / 10

/**
 * The main-thread blocks while `run` runs. The histogram is enabled before the first line of `run`
 * and disabled after its promise settles, so a block at either end counts.
 */
export async function measureBlocks(run: () => Promise<void>): Promise<Blocks> {
  const histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS })
  histogram.enable()
  const started = performance.now()
  try {
    await run()
  } finally {
    histogram.disable()
  }
  const durationMs = performance.now() - started
  // A scenario shorter than one tick has no sample: its one block is its own duration.
  if (histogram.count === 0) return { p99Ms: round(durationMs), maxMs: round(durationMs), samples: 0, durationMs: round(durationMs) }
  return { p99Ms: round(block(histogram.percentile(99))), maxMs: round(block(histogram.max)), samples: histogram.count, durationMs: round(durationMs) }
}

/**
 * `full` under `pnpm test:perf` — the package manager names the script in npm_lifecycle_event, and
 * vitest-electron passes the environment on — or with WORFY_PERF_BUDGET=full; undefined otherwise.
 * A variable set in the script itself would not work under cmd on Windows.
 */
export function budgetMode(env: NodeJS.ProcessEnv): 'full' | undefined {
  return env.WORFY_PERF_BUDGET === 'full' || env.npm_lifecycle_event === 'test:perf' ? 'full' : undefined
}

/**
 * What the empty scenario measured on the Linux CI runner, and the decision taken from it (the CI
 * noise rule): whether CI checks the 50 ms part. A run does not decide again; it compares its own
 * measure with this one (noiseDecision).
 */
export const RECORDED_NOISE = {
  // Every p99 of the empty scenario at 1.1 ms or less, far under NOISE_P99_MS: CI checks 50 ms and 200 ms.
  checksP99: true,
  /** The run that measured it: GitHub Actions run, job linux-tests (4/4), 2026-12-01. */
  run: '46697301979',
  emptyP99Ms: [0.1, 0.2, 0.1, 0.1, 1.1] as readonly number[],
} as const

export interface NoiseDecision {
  /** Whether this run checks p99 ≤ 50 ms. */
  checkP99: boolean
  /** Why the run is red: it measured a noisier runner than the recorded decision allows. */
  failure: string | null
  /** What the run says without turning red: it was quieter than the recorded decision assumed. */
  warning: string | null
}

/**
 * The noise decision of one run. `pnpm test:perf` (mode `full`) checks the whole budget. Otherwise
 * the recorded decision holds, and the run's own empty-scenario p99s are checked against it: a run
 * noisier than a recorded «50 ms is checked» fails — its 50 ms verdicts cannot be trusted, and a
 * quiet run would go red on code it did not touch; a run quieter than a recorded «200 ms only» says
 * so loudly, as the decision may be measured again. Without measures (a scenario run alone) the
 * recorded decision holds.
 */
export function noiseDecision(recorded: boolean, emptyP99Ms: readonly number[], mode: string | undefined): NoiseDecision {
  if (mode === 'full') return { checkP99: true, failure: null, warning: null }
  if (emptyP99Ms.length === 0) return { checkP99: recorded, failure: null, warning: null }
  const quiet = checksP99(emptyP99Ms, undefined)
  if (recorded && !quiet) {
    return {
      checkP99: true,
      failure: `the empty scenario's p99 ${emptyP99Ms.join(', ')} ms is over ${NOISE_P99_MS} ms: this runner disagrees with the recorded decision (CI checks p99 ≤ 50 ms, run ${RECORDED_NOISE.run}); its 50 ms verdicts are not to be trusted`,
      warning: null,
    }
  }
  if (!recorded && quiet) {
    return {
      checkP99: false,
      failure: null,
      warning: `the empty scenario's p99 ${emptyP99Ms.join(', ')} ms is quieter than the recorded decision (CI checks 200 ms only, run ${RECORDED_NOISE.run}): p99 ≤ 50 ms stays unchecked here; the decision may be measured again`,
    }
  }
  return { checkP99: recorded, failure: null, warning: null }
}

/**
 * The bounds of the speed scale: the probe is CPU work only and tells little about the reads of the
 * I/O scenarios. The known numbers come from the Linux CI runner, the reference; a faster machine
 * keeps them as they are (min 1): the Mac probes at 10.5 ms against the runner's 14.5 ms, yet its p99
 * of limits was 207 ms against 204 ms there, and a scale of 0.72 turned it red with no change of code.
 */
export const SPEED_SCALE = { min: 1, max: 2 } as const

/** The factor on a known violation's saved numbers: this machine's speed over the saved one, within SPEED_SCALE. */
export function speedScale(savedSpeedMs: number, speedMs: number): number {
  if (!(savedSpeedMs > 0) || !(speedMs > 0)) return 1
  return Math.min(SPEED_SCALE.max, Math.max(SPEED_SCALE.min, speedMs / savedSpeedMs))
}

/** The median of `values` (the mean of the two middle ones for an even count); throws on none. */
export function medianOf(values: readonly number[]): number {
  if (values.length === 0) throw new Error('medianOf: no values')
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** Whether a run checks the 50 ms part by its own empty-scenario p99s alone: forced by `full`; noiseDecision weighs it against the recorded decision. */
export function checksP99(emptyP99Ms: readonly number[], mode: string | undefined): boolean {
  if (mode === 'full') return true
  return emptyP99Ms.length > 0 && emptyP99Ms.every((p99) => p99 <= NOISE_P99_MS)
}

/**
 * How long a fixed synchronous workload takes on this machine, ms (the median of five runs): the
 * parse and print of 20 000 transcript-shaped records, the work the heavy scenarios do. A known
 * violation saves it next to its numbers, and the ratchet scales the saved numbers by the ratio of
 * this machine's speed to the saved one — a known violation measured on a Mac would otherwise be
 * "worse" on every slower CI runner.
 */
export function machineSpeedMs(): number {
  const lines: string[] = []
  for (let n = 0; n < 20_000; n++) {
    lines.push(JSON.stringify({ type: 'assistant', uuid: `u${n}`, timestamp: new Date(1_790_000_000_000 + n * 1000).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: `Answer ${n} `.repeat(8) }] } }))
  }
  const times: number[] = []
  for (let run = 0; run < 5; run++) {
    const started = performance.now()
    let sum = 0
    for (const line of lines) sum += JSON.stringify(JSON.parse(line) as unknown).length
    times.push(performance.now() - started + (sum < 0 ? 1 : 0))
  }
  times.sort((a, b) => a - b)
  return round(times[2]!)
}

/** One file of test/perf/known/: a scenario that breaks the budget today. */
export interface KnownViolation {
  /** The scenario's name in test/contract/main-thread-budget.test.ts. */
  scenario: string
  /** The Ticket of epic worfy-perf that fixes it (two digits). */
  ticket: string
  /** The measured longest block, ms. */
  maxMs: number
  /** The measured p99 of a block, ms. */
  p99Ms: number
  /** machineSpeedMs() on the machine that measured them. */
  speedMs: number
}

/** The noise margin of the ratchet: 20 % or 20 ms, whichever is more. */
export const allowance = (savedMs: number): number => savedMs + Math.max(savedMs * 0.2, 20)

export interface Verdict {
  ok: boolean
  /** Why it is red; empty when green. */
  failures: string[]
  /** What the run should say without turning red: a number that fell, a file that can go. */
  notes: string[]
}

export interface JudgeOptions {
  /** Whether the 50 ms part is checked (checksP99). */
  checkP99: boolean
  /** machineSpeedMs() of this run (the median of its probes); the saved numbers of a known violation are scaled by it, within SPEED_SCALE. */
  speedMs: number
}

/**
 * The verdict on one scenario. Without a known violation it is the budget itself. With one, the
 * saved numbers (scaled to this machine, by 1 to 2) are the limit plus the noise margin; a number that fell
 * below the saved one by more than that margin is a note, and a scenario within the budget is a
 * note that the file can be deleted.
 */
export function judge(scenario: string, blocks: Pick<Blocks, 'p99Ms' | 'maxMs'>, known: KnownViolation | null, options: JudgeOptions): Verdict {
  const failures: string[] = []
  const notes: string[] = []
  const withinBudget = blocks.maxMs <= BUDGET.maxMs && (!options.checkP99 || blocks.p99Ms <= BUDGET.p99Ms)
  if (known === null) {
    if (blocks.maxMs > BUDGET.maxMs) failures.push(`${scenario}: a block of ${blocks.maxMs} ms, over the budget of ${BUDGET.maxMs} ms`)
    if (options.checkP99 && blocks.p99Ms > BUDGET.p99Ms) failures.push(`${scenario}: p99 ${blocks.p99Ms} ms, over the budget of ${BUDGET.p99Ms} ms`)
    return { ok: failures.length === 0, failures, notes }
  }
  const scale = speedScale(known.speedMs, options.speedMs)
  const compare = (name: string, measured: number, saved: number): void => {
    const here = round(saved * scale)
    const limit = round(allowance(here))
    if (measured > limit) {
      failures.push(`${scenario}: ${name} ${measured} ms, over the known ${here} ms (${saved} ms saved × speed ${scale.toFixed(2)}) plus the noise margin: limit ${limit} ms (ticket ${known.ticket})`)
    } else if (allowance(measured) < here) {
      // Fell by more than the noise margin: a drop within it is the noise of the run.
      notes.push(`${scenario}: ${name} fell to ${measured} ms from the known ${here} ms — ticket ${known.ticket} may lower the saved number`)
    }
  }
  compare('the longest block', blocks.maxMs, known.maxMs)
  compare('p99', blocks.p99Ms, known.p99Ms)
  if (withinBudget) notes.push(`${scenario}: within the budget — the file of ticket ${known.ticket} in test/perf/known/ can be deleted`)
  return { ok: failures.length === 0, failures, notes }
}

const isKnown = (value: unknown): value is KnownViolation => {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.scenario === 'string' &&
    typeof record.ticket === 'string' &&
    /^\d{2}$/.test(record.ticket) &&
    [record.maxMs, record.p99Ms, record.speedMs].every((field) => typeof field === 'number' && Number.isFinite(field) && field >= 0)
  )
}

/** The known violations in `dir`, by scenario; a file not named `<NN>-<scenario>.ts` after its content throws. */
export async function readKnown(dir: string = KNOWN_DIR): Promise<Map<string, KnownViolation>> {
  const known = new Map<string, KnownViolation>()
  let names: string[]
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith('.ts')).sort()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return known
    throw error
  }
  for (const name of names) {
    const loaded = ((await import(pathToFileURL(join(dir, name)).href)) as { default?: unknown }).default
    if (!isKnown(loaded)) throw new Error(`test/perf/known/${name}: not a known violation (scenario, ticket NN, maxMs, p99Ms, speedMs)`)
    if (name !== `${loaded.ticket}-${loaded.scenario}.ts`) throw new Error(`test/perf/known/${name}: must be named ${loaded.ticket}-${loaded.scenario}.ts`)
    if (known.has(loaded.scenario)) throw new Error(`test/perf/known/${name}: a second file for scenario ${loaded.scenario}`)
    known.set(loaded.scenario, loaded)
  }
  return known
}

/** The line a scenario prints: its numbers, and the content of a known file that would hold them. */
export function reportLine(scenario: string, blocks: Blocks, speedMs: number): string {
  return `[perf] ${scenario}: p99 ${blocks.p99Ms} ms, max ${blocks.maxMs} ms (${blocks.samples} samples over ${blocks.durationMs} ms; machine speed ${speedMs} ms)`
}
