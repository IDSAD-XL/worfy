// The renderer's frame budget of worfy-perf (ticket 02; spec, owner's answer Q2): while a Session on the
// Canvas streams its answer, a frame of the renderer takes 16 ms or less. This file holds what the e2e
// test test/e2e/frame-budget.spec.ts needs besides Playwright: the numbers of a run of frames, the frame
// that counts as on time on the display, the CI noise decision, the verdict with the ratchet of a known
// violation, and the fake agent's script that streams. test/unit/frame-budget.test.ts tests all of it.
//
// A frame is the interval between two requestAnimationFrame callbacks in worfy's window (spec, how a
// frame of the renderer is measured). rAF fires once per refresh of the display, so on a 60 Hz display
// no frame is shorter than 16.7 ms, and a frame drawn on time reads 16.7 ms, not 16. A frame counts as
// on time while it is shorter than one and a half refreshes, the usual line of a dropped frame: on a
// 60 Hz display under 25 ms, on a 120 Hz one the 16 ms of the budget (onTimeMs).
//
// The ratchet and the noise margin are ticket 01's (test/contract/perf/budget.ts: allowance, speedScale,
// readKnown). The known violation of the frames lies in test/perf/known/frames/, not in test/perf/known/:
// readKnown there feeds test/contract/main-thread-budget.test.ts, which has no frame scenario.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { allowance, speedScale, type KnownViolation, type Verdict } from '../contract/perf/budget'
import { ms } from '../time-scale'

/** The budget (owner's answer Q2): a frame of 16 ms or less; the CI noise rule's coarse part: no frame over 200 ms. */
export const FRAME_BUDGET = { frameMs: 16, maxMs: 200 } as const

/** A frame is on time while it is shorter than this many refreshes of the display. */
export const ON_TIME_REFRESHES = 1.5

/**
 * The CI noise rule for frames (spec, «the noise of CI is decided by a measurement», answer Q-a): the
 * empty Canvas is measured this many times; when its p99 is past the frame on time in at least one of
 * them, CI checks only frames over 200 ms, and the 16 ms part is checked by `pnpm test:frames`.
 */
export const NOISE_WINDOWS = 5

/** The scenario's name: the name of its known file is `<ticket>-frames-streaming.ts`. */
export const FRAMES_SCENARIO = 'frames-streaming'

/** The folder of the frames' known violation. */
export const FRAMES_KNOWN_DIR = join(import.meta.dirname, '..', 'perf', 'known', 'frames')

/**
 * What the empty Canvas measured on the macOS CI runner, and the decision taken from it: whether CI
 * checks the 16 ms part. A run does not decide again; it compares its own measure with this one
 * (frameNoiseDecision).
 */
export const RECORDED_FRAME_NOISE: { checksFrame: boolean; run: string; emptyP99Ms: readonly number[]; refreshMs: number } = {
  // The runner's display refreshed every 22.4 ms (the median frame), and every p99 of the empty Canvas was
  // past the frame on time of 33.7 ms: on the CI macOS runner only the 200 ms bound is checked; the 16 ms
  // frame is checked by `pnpm test:frames` on a real display.
  checksFrame: false,
  /** The run that measured it: GitHub Actions run, job macos-e2e of PR #2502 (head 26926b90c), 2026-12-01. */
  run: '46738202788',
  emptyP99Ms: [40, 39.7, 40.8, 39.1, 38.1],
  refreshMs: 22.4,
}

export interface FrameStats {
  /** How many frames the run drew. */
  frames: number
  p95Ms: number
  p99Ms: number
  /** The longest frame. */
  maxMs: number
  /** The median frame: one refresh of the display when most frames are on time. */
  medianMs: number
}

const round = (value: number): number => Math.round(value * 10) / 10

/** The value at percentile `p` of sorted `values`, by nearest rank. */
const nearestRank = (sorted: readonly number[], p: number): number => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!

/** p95, p99, the longest and the median of `intervals` (ms); throws on none. */
export function frameStats(intervals: readonly number[]): FrameStats {
  if (intervals.length === 0) throw new Error('frameStats: no frames — the window drew nothing while it was measured')
  const sorted = [...intervals].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
  return { frames: sorted.length, p95Ms: round(nearestRank(sorted, 95)), p99Ms: round(nearestRank(sorted, 99)), maxMs: round(sorted.at(-1)!), medianMs: round(median) }
}

/** The longest frame that is still on time on a display that refreshes every `refreshMs`. */
export function onTimeMs(refreshMs: number): number {
  return Math.max(FRAME_BUDGET.frameMs, round(refreshMs * ON_TIME_REFRESHES))
}

/**
 * `full` under `pnpm test:frames` — the package manager names the script in npm_lifecycle_event, and
 * Playwright passes the environment on to its workers — or with WORFY_FRAME_BUDGET=full; undefined otherwise.
 */
export function frameBudgetMode(env: NodeJS.ProcessEnv): 'full' | undefined {
  return env.WORFY_FRAME_BUDGET === 'full' || env.npm_lifecycle_event === 'test:frames' ? 'full' : undefined
}

export interface FrameNoiseDecision {
  /** Whether this run checks p99 of a frame against the frame on time. */
  checkFrame: boolean
  /** Why the run is red: it measured a noisier runner than the recorded decision allows. */
  failure: string | null
  /** What the run says without turning red. */
  warning: string | null
}

/**
 * The noise decision of one run, from the p99 of each run of the empty Canvas. `pnpm test:frames`
 * (mode `full`) checks the 16 ms part. With no recorded decision the run's own empty Canvas decides.
 * Otherwise the recorded decision holds: a run noisier than a recorded «16 ms is checked» fails, as its
 * 16 ms verdict cannot be trusted; a run quieter than a recorded «200 ms only» says so.
 */
export function frameNoiseDecision(recorded: boolean | null, emptyP99Ms: readonly number[], onTime: number, mode: string | undefined): FrameNoiseDecision {
  if (mode === 'full') return { checkFrame: true, failure: null, warning: null }
  const quiet = emptyP99Ms.length >= NOISE_WINDOWS && emptyP99Ms.every((p99) => p99 <= onTime)
  const measured = `the empty Canvas's p99 ${emptyP99Ms.join(', ')} ms`
  if (recorded === null) {
    return {
      checkFrame: quiet,
      failure: null,
      warning: `no recorded decision yet (RECORDED_FRAME_NOISE in test/e2e/frame-budget.ts): ${measured} against the frame on time of ${onTime} ms decides this run — ${quiet ? 'p99 of a frame is checked' : 'only frames over 200 ms are checked'}`,
    }
  }
  if (recorded && !quiet) {
    return { checkFrame: true, failure: `${measured} is over ${onTime} ms in at least one run: this runner disagrees with the recorded decision (CI checks the 16 ms part); its 16 ms verdict is not to be trusted`, warning: null }
  }
  if (!recorded && quiet) {
    return { checkFrame: false, failure: null, warning: `${measured} is quieter than the recorded decision (CI checks frames over 200 ms only): the 16 ms part stays unchecked here; the decision may be measured again` }
  }
  return { checkFrame: recorded, failure: null, warning: null }
}

export interface FrameJudgeOptions {
  /** Whether p99 of a frame is checked (frameNoiseDecision). */
  checkFrame: boolean
  /** The frame on time on this display (onTimeMs). */
  onTimeMs: number
  /** machineSpeedMs() of this run: a known violation's numbers are scaled by it, 1 to 2 times. */
  speedMs: number
}

/**
 * The verdict on the frames of a scenario. Without a known violation: red on a frame over 200 ms, and on
 * p99 past the frame on time when that is checked. With one, its saved numbers plus the noise margin,
 * scaled to this machine, are the limit (p99 only when checked); a number that fell by more than the
 * margin is a note, and a scenario within the budget is a note that the file can be deleted.
 */
export function judgeFrames(scenario: string, stats: Pick<FrameStats, 'p99Ms' | 'maxMs'>, known: KnownViolation | null, options: FrameJudgeOptions): Verdict {
  const failures: string[] = []
  const notes: string[] = []
  const withinBudget = stats.maxMs <= FRAME_BUDGET.maxMs && (!options.checkFrame || stats.p99Ms <= options.onTimeMs)
  if (known === null) {
    if (stats.maxMs > FRAME_BUDGET.maxMs) failures.push(`${scenario}: a frame of ${stats.maxMs} ms, over the budget of ${FRAME_BUDGET.maxMs} ms`)
    if (options.checkFrame && stats.p99Ms > options.onTimeMs) {
      failures.push(`${scenario}: p99 of a frame ${stats.p99Ms} ms, over the frame on time of ${options.onTimeMs} ms (${FRAME_BUDGET.frameMs} ms budget, one display refresh)`)
    }
    return { ok: failures.length === 0, failures, notes }
  }
  const scale = speedScale(known.speedMs, options.speedMs)
  const compare = (name: string, measured: number, saved: number): void => {
    const here = round(saved * scale)
    const limit = round(allowance(saved) * scale)
    if (measured > limit) {
      failures.push(`${scenario}: ${name} ${measured} ms, over the known ${here} ms (${saved} ms saved × speed ${scale.toFixed(2)}) plus the noise margin: limit ${limit} ms (ticket ${known.ticket})`)
    } else if (allowance(measured / scale) < saved) {
      notes.push(`${scenario}: ${name} fell to ${measured} ms from the known ${here} ms — ticket ${known.ticket} may lower the saved number`)
    }
  }
  compare('the longest frame', stats.maxMs, known.maxMs)
  if (options.checkFrame) compare('p99 of a frame', stats.p99Ms, known.p99Ms)
  if (withinBudget) notes.push(`${scenario}: within the budget — the file of ticket ${known.ticket} in test/perf/known/frames/ can be deleted`)
  return { ok: failures.length === 0, failures, notes }
}

/** The line a run of frames prints. */
export function frameLine(name: string, stats: FrameStats, durationMs: number): string {
  return `[frames] ${name}: p95 ${stats.p95Ms} ms, p99 ${stats.p99Ms} ms, max ${stats.maxMs} ms, median ${stats.medianMs} ms (${stats.frames} frames over ${Math.round(durationMs)} ms)`
}

/**
 * The parts of the streaming run whose frames are printed but not judged. `library` is report-only still, by the
 * owner's decision of 2026-12-06 (variant a); after worfy-polish ticket 230 its p99 fell from ~110 to ~36 ms. `ticket` is
 * report-only by the owner's decision of 2026-12-08: the Chromium trace of its 249.5 ms frame (worfy-polish ticket 214)
 * showed the renderer's main thread off the CPU for 149 ms between BeginMainFrame and commit on the CI Mac runner, a
 * stall of the machine, not work of the window. Both parts come back to the judge with worfy-polish ticket 230.
 * `live-turn`, `work-track` and `sequence` are report-only by the owner's decision of 2026-12-12 (worfy-polish ticket
 * 236): after the Sequence view's lifelines were worked out once per layout, the PR's run 48957852517 still had frames
 * of 200 to 318 ms in them, most with no script and no blocking on the CI Mac runner. Their lines, slow frames, memory,
 * mount counts and traces still print, with the reason (reportOnlyLine).
 */
const REPORT_ONLY_WHY: ReadonlyMap<string, string> = new Map([
  ['library', 'worfy-polish ticket 230'],
  ['ticket', 'worfy-polish ticket 230'],
  ['live-turn', 'worfy-polish ticket 236, owner decision 2026-12-12'],
  ['work-track', 'worfy-polish ticket 236, owner decision 2026-12-12'],
  ['sequence', 'worfy-polish ticket 236, owner decision 2026-12-12'],
])
export const REPORT_ONLY_PARTS: ReadonlySet<string> = new Set(REPORT_ONLY_WHY.keys())

/** The line of a report-only part: its numbers print above it, and it says why they are not judged. */
export function reportOnlyLine(name: string): string {
  return `[frames] ${name}: report-only, not judged (${REPORT_ONLY_WHY.get(name) ?? 'not in REPORT_ONLY_PARTS'})`
}

/**
 * The parts of the streaming run, in the order they are measured (frame-budget.spec.ts). The last three are what
 * worfy-agent-turn draws (ticket 11), measured after the parts before them so those measure what they always measured:
 * `live-turn` — the Sequence view of the Orchestrator's next turn, live, with five Subagents at work (liveTurnScript);
 * `work-track` — the Day of Work track, live, while that turn streams on; `sequence` — the Sequence view of a turn of
 * 5638 calls read from its files (test/contract/perf/big-turn.ts), opened and wheeled to its end and back.
 */
export const FRAMES_PARTS = ['canvas', 'session-view', 'ticket', 'library', 'live-turn', 'work-track', 'sequence'] as const

/** The parts the frame budget judges: every part but the report-only ones, in their order. */
export function checkedParts<Part extends { name: string }>(parts: readonly Part[], reportOnly: ReadonlySet<string> = REPORT_ONLY_PARTS): Part[] {
  return parts.filter((part) => !reportOnly.has(part.name))
}

// ── what came in a slow frame (worfy-polish ticket 214) ─────────────────────
//
// CI saw one frame of 200–700 ms in a streaming run whose p95 stayed at one or two refreshes: a rare long task, not a
// slow stream. The numbers alone do not say whose. So each frame of the streaming run from SLOW_FRAME_MS on is told of
// with what was going on in it: the events of the window (`agent.event` as the window got it, by its event type; every
// other channel as main sent it, by name, its payload untouched), the
// renderer's long animation frames (Chromium's `long-animation-frame` entries: how long the renderer's thread was
// busy, in what render and in which scripts), and the main thread's blocks over 200 ms (the watchdog's log, worfy-perf
// ticket 03). A slow frame with no long animation frame in it is time the renderer's thread did not spend: the frame
// waited for another process. Every time is milliseconds since the epoch, so the renderer's and main's line up.
//
// Run 47560449178 showed the other case too: long animation frames of 130–330 ms with a blocking time of 0 ms, a render
// of at most 25 ms and no script. A blocking time of 0 means only that no single task of the renderer's thread ran
// 50 ms or more: many shorter tasks, scripts under 5 ms and garbage collection steps give it too. To tell those from a
// wait for another process, main also samples the CPU of every process (watchCpuInMain) and each slow frame tells the
// share of main, the renderer and the GPU process around it. Run 47567562966 answered: in slow frames the renderer
// process used 21–211 % of a core and the GPU process 1–14 %, so the renderer was busy, not waiting for the GPU.

/** A frame from this long on is told of one by one: the budget is 200 ms, and the frames between show what grows into one. */
export const SLOW_FRAME_MS = 100

/** A frame of the streaming run from SLOW_FRAME_MS on: the interval between two rAF callbacks, and the part it was in. */
export interface SlowFrame {
  part: string
  startAt: number
  endAt: number
  ms: number
}

/** An event the window got: its channel, `agent.event:<type>` for an agent event. */
export interface StreamEventAt {
  at: number
  name: string
}

/** A `long-animation-frame` entry of the renderer, its times made epoch ones. */
export interface LongAnimationFrame {
  startAt: number
  ms: number
  blockingMs: number
  /** From the render's start (rAF callbacks, style, layout) to the frame's end; 0 for a frame that rendered nothing. */
  renderMs: number
  styleAndLayoutMs: number
  /** The scripts that ran in it: what called each (`invoker`), its kind, where it is (`source`) and how long it ran. */
  scripts: readonly { invoker: string; type: string; source: string; ms: number }[]
}

/** A block of main's thread over 200 ms, as the watchdog writes it (src/main/perf/watchdog.ts, Block). */
export interface MainBlock {
  at: number
  ms: number
  label: string
}

const overlaps = (frame: SlowFrame, at: number, ms: number): boolean => at < frame.endAt && at + ms > frame.startAt
const fixed = (value: number): number => Math.round(value)

function eventsIn(frame: SlowFrame, events: readonly StreamEventAt[]): string {
  const counts = new Map<string, number>()
  for (const event of events) if (event.at > frame.startAt && event.at <= frame.endAt) counts.set(event.name, (counts.get(event.name) ?? 0) + 1)
  if (counts.size === 0) return 'events: none'
  const sorted = [...counts].sort(([a, one], [b, other]) => other - one || a.localeCompare(b))
  return `events: ${sorted.map(([name, count]) => `${name} ×${count}`).join(', ')}`
}

function rendererIn(frame: SlowFrame, longFrames: readonly LongAnimationFrame[] | null): string {
  if (longFrames === null) return 'renderer: long animation frames not measured'
  const inFrame = longFrames.filter((each) => overlaps(frame, each.startAt, each.ms)).sort((a, b) => a.startAt - b.startAt)
  if (inFrame.length === 0) return 'renderer: no long animation frame'
  const one = (each: LongAnimationFrame): string => {
    const scripts = [...each.scripts].sort((a, b) => b.ms - a.ms).slice(0, 3)
    const named = scripts.length === 0 ? 'no script' : `scripts ${scripts.map((script) => `${script.invoker} ${fixed(script.ms)} ms at ${script.source || script.type}`).join(', ')}`
    return `a long animation frame of ${fixed(each.ms)} ms (blocking ${fixed(each.blockingMs)} ms, render ${fixed(each.renderMs)} ms, style and layout ${fixed(each.styleAndLayoutMs)} ms), ${named}`
  }
  return `renderer: ${inFrame.map(one).join('; ')}`
}

function mainIn(frame: SlowFrame, blocks: readonly MainBlock[]): string {
  const inFrame = blocks.filter((block) => overlaps(frame, block.at, block.ms)).sort((a, b) => a.at - b.at)
  if (inFrame.length === 0) return 'main: no block over 200 ms'
  return `main: ${inFrame.map((block) => `a block of ${block.ms} ms, ${block.label}`).join('; ')}`
}

/**
 * The CPU of the app's processes at one moment (watchCpuInMain): each process by pid, its Electron process type
 * (`Browser` is main, `Tab` a renderer, `GPU` the GPU process) and the seconds of CPU it used since it started.
 */
export interface CpuSample {
  at: number
  processes: readonly { pid: number; type: string; seconds: number }[]
  /** The CPU of the whole machine: the time of all its cores since it started, busy and in total. */
  machine?: { busyMs: number; totalMs: number; cores: number }
}

/**
 * How often main samples the CPU of the processes while the streaming run is measured; the two samples around a slow
 * frame are at most two intervals longer than the frame. Most slow frames are 100–200 ms long, so a longer interval
 * would blur the share of each process two or three times; at 100 ms (run 47567562966) three of four attempts stayed
 * within the spread of main's runs without the sampling.
 */
export const CPU_SAMPLE_MS = 100

const PROCESS_NAMES: Readonly<Record<string, string>> = { Browser: 'main', Tab: 'renderer', GPU: 'gpu' }

/**
 * The CPU each kind of process used between the last sample at or before the frame's start and the first at or
 * after its end, as a share of that time: 100 % is one core. Only a process that lived through both samples counts.
 * A slow frame with no long task of the renderer's thread (a long animation frame with no blocking and no script)
 * reads by it: a busy GPU process; a busy renderer, that is short tasks of its thread or its compositor and raster
 * threads; or nothing busy at all, a frame that was not asked for.
 *
 * Then the share of the whole machine's cores that was busy, the app's processes among it (worfy-polish ticket 265).
 * In the retry of push run 50757555497 a frame of 216.6 ms had 250 ms of tasks on the renderer's main thread and 12 ms
 * of CPU in them, while the window's compositor and main ran on. The app's shares cannot tell what the thread waited for:
 * a machine near 100 % had other programs on its cores; an idle one kept the thread waiting for memory or a lock, or it
 * is a virtual machine, as the CI runner is, whose host took the core away: the share seen from inside does not show that.
 */
function cpuIn(frame: SlowFrame, samples: readonly CpuSample[]): string {
  const before = samples.filter((each) => each.at <= frame.startAt).at(-1)
  const after = samples.find((each) => each.at >= frame.endAt)
  if (before === undefined || after === undefined) return 'cpu: not sampled'
  const spanMs = after.at - before.at
  const used = new Map<string, number>()
  for (const end of after.processes) {
    const start = before.processes.find((each) => each.pid === end.pid && each.type === end.type)
    if (start === undefined) continue
    const name = PROCESS_NAMES[end.type] ?? end.type.toLowerCase()
    used.set(name, (used.get(name) ?? 0) + end.seconds - start.seconds)
  }
  const shares = [...used].map(([name, seconds]) => ({ name, percent: Math.round(((seconds * 1000) / spanMs) * 100) })).sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name))
  const total = (after.machine?.totalMs ?? 0) - (before.machine?.totalMs ?? 0)
  const machine = after.machine === undefined || before.machine === undefined || total <= 0 ? '' : `; the whole machine ${Math.round(((after.machine.busyMs - before.machine.busyMs) / total) * 100)} % of its ${after.machine.cores} cores`
  return `cpu over the ${fixed(spanMs)} ms around it: ${shares.map((share) => `${share.name} ${share.percent} %`).join(', ')}${machine}`
}

// ── what Chromium's own trace saw in a slow frame (worfy-polish ticket 214) ──
//
// Runs 47720724299 and before showed most slow frames of the CI Mac runner as waits, not work: a long animation frame of
// 250–700 ms with no blocking, a render of 1–14 ms and every process at a low share of a core. Those numbers cannot tell
// (A) a wait in the GPU or presentation stage of the frame from (B) the whole process or virtual machine standing
// still. So a retry also records a Chromium trace of each part (Electron's contentTracing, TRACE_CATEGORIES), and each
// slow frame tells three numbers of it (traceIn). Not a check: a line of the log.

/**
 * The trace's categories: tasks of every thread with their CPU time (`toplevel`), the compositor's frame stages
 * (`cc`, `benchmark`, `disabled-by-default-devtools.timeline.frame`: PipelineReporter, BeginFrame), the GPU and display
 * compositor (`gpu`, `viz`, `graphics.pipeline`), and `blink.user_timing`, which carries the window's TRACE_MARK.
 */
export const TRACE_CATEGORIES: readonly string[] = ['toplevel', 'cc', 'gpu', 'viz', 'benchmark', 'graphics.pipeline', 'disabled-by-default-devtools.timeline.frame', 'blink.user_timing']

/** The window's performance mark set as a part's trace starts: its trace time and its epoch time put the trace's clock on the epoch. */
export const TRACE_MARK = 'worfy-frames-trace'

/**
 * The trace's buffer in KB, a third of Electron's default of 100 MB: the CI Mac runner has 57–92 MB of its 7 GB free
 * (review of PR #2763, round 2). The trace records until the buffer is full; a frame after that reads n/a.
 */
export const TRACE_BUFFER_KB = 32_768

/** The largest trace file the test reads and parses; a larger one is left unread in the test's output, so the test's own process does not run out of memory. */
export const TRACE_READ_MAX_BYTES = 64 * 1024 * 1024

/** The options of contentTracing.startRecording: TRACE_CATEGORIES into a buffer of TRACE_BUFFER_KB, until it is full. */
export const traceConfig = (): { included_categories: string[]; recording_mode: 'record-until-full'; trace_buffer_size_in_kb: number } => ({
  included_categories: [...TRACE_CATEGORIES],
  recording_mode: 'record-until-full',
  trace_buffer_size_in_kb: TRACE_BUFFER_KB,
})

/** Why a trace file of `bytes` is not read (over TRACE_READ_MAX_BYTES), or null when it is read. */
export function traceReadRefusal(bytes: number): string | null {
  return bytes > TRACE_READ_MAX_BYTES ? `not read: ${(bytes / 1024 / 1024).toFixed(1)} MB, over the ${TRACE_READ_MAX_BYTES / 1024 / 1024} MB the test reads` : null
}

/** An event of a Chromium trace file (the JSON trace event format): the fields read here. */
export interface TraceEvent {
  name: string
  cat?: string
  /** `X` a task with its length, `b` and `e` the begin and end of an async slice, `M` the name of a process or thread. */
  ph: string
  /** Microseconds on the trace's clock, the same in every process. */
  ts: number
  dur?: number
  /** The CPU time of the thread in a task, microseconds: `dur - tdur` is the time the thread was off the CPU in it. */
  tdur?: number
  pid: number
  tid: number
  id?: string | number
  id2?: { local?: string; global?: string }
  args?: { name?: unknown }
}

/** A part's trace: the events traceIn reads, and the epoch time of the window's TRACE_MARK. */
export interface TraceSeen {
  part: string
  events: readonly TraceEvent[]
  markAt: number
}

/** In the window: sets TRACE_MARK and answers its epoch time. */
export function markTraceInWindow(name: string): number {
  const { performance } = globalThis as unknown as { performance: { timeOrigin: number; mark(name: string): { startTime: number } } }
  return performance.timeOrigin + performance.mark(name).startTime
}

const PIPELINE_REPORTER = 'PipelineReporter'
const BEGIN_FRAME = 'BeginFrame'
const MAIN_THREADS: Readonly<Record<string, string>> = { CrRendererMain: 'renderer', CrGpuMain: 'gpu', CrBrowserMain: 'browser' }

const isTraceEvent = (value: unknown): value is TraceEvent => {
  const event = value as Partial<TraceEvent> | null
  return typeof event === 'object' && event !== null && typeof event.name === 'string' && typeof event.ph === 'string' && typeof event.ts === 'number' && typeof event.pid === 'number' && typeof event.tid === 'number'
}

/**
 * The events traceIn reads, from the text of a trace file (an array of events or `{ traceEvents }`): the names of
 * processes and threads, TRACE_MARK, BeginFrame, the async slices of the compositor's frame stages and the tasks of
 * `toplevel`. None for a text that is not a trace: it never throws.
 */
export function traceEventsOf(text: string): TraceEvent[] {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return []
  }
  const all: unknown = Array.isArray(json) ? json : (json as { traceEvents?: unknown } | null)?.traceEvents
  if (!Array.isArray(all)) return []
  return all.filter(isTraceEvent).filter((event) => {
    const cat = event.cat ?? ''
    if (event.ph === 'M' || event.name === TRACE_MARK || event.name === BEGIN_FRAME) return true
    if (event.ph === 'b' || event.ph === 'e') return cat.split(',').includes('benchmark')
    return event.ph === 'X' && cat.split(',').includes('toplevel')
  })
}

/** An async slice of the trace, its times on the epoch, its depth among the open slices of its id and the outermost one's name. */
interface TraceSlice {
  name: string
  startAt: number
  endAt: number
  pid: number
  key: string
  depth: number
  root: string
}

function slicesOf(events: readonly TraceEvent[], toEpoch: (ts: number) => number): TraceSlice[] {
  const open = new Map<string, { name: string; ts: number }[]>()
  const slices: TraceSlice[] = []
  for (const event of events.filter((each) => each.ph === 'b' || each.ph === 'e').sort((a, b) => a.ts - b.ts)) {
    const id = event.id2?.local ?? event.id2?.global ?? event.id
    if (id === undefined) continue
    const key = `${event.pid}:${event.cat ?? ''}:${String(id)}`
    const stack = open.get(key) ?? []
    open.set(key, stack)
    if (event.ph === 'b') {
      stack.push({ name: event.name, ts: event.ts })
      continue
    }
    // An end closes the innermost open slice of its name; an end with no name, the innermost one.
    let depth = stack.length - 1
    if (event.name !== '') while (depth >= 0 && stack[depth]!.name !== event.name) depth--
    if (depth < 0) continue
    const begin = stack[depth]!
    slices.push({ name: begin.name, startAt: toEpoch(begin.ts), endAt: toEpoch(event.ts), pid: event.pid, key, depth, root: stack[0]!.name })
    stack.length = depth
  }
  return slices
}

/**
 * (a) The longest stage of a PipelineReporter of the window's renderer (the process of TRACE_MARK) in the frame, and the
 * longest stage inside it. The reporters of other processes (main's own compositor) report other frames.
 */
function pipelineIn(frame: SlowFrame, slices: readonly TraceSlice[], rendererPid: number): string {
  const longest = (of: readonly TraceSlice[]): TraceSlice | undefined => [...of].sort((a, b) => b.endAt - b.startAt - (a.endAt - a.startAt) || a.name.localeCompare(b.name))[0]
  const stage = longest(slices.filter((slice) => slice.pid === rendererPid && slice.root === PIPELINE_REPORTER && slice.depth > 0 && overlaps(frame, slice.startAt, slice.endAt - slice.startAt)))
  if (stage === undefined) return 'pipeline: n/a'
  const inner = longest(slices.filter((slice) => slice.key === stage.key && slice.depth === stage.depth + 1 && slice.startAt >= stage.startAt && slice.endAt <= stage.endAt))
  const inside = inner === undefined ? '' : ` (inside it ${inner.name} ${fixed(inner.endAt - inner.startAt)} ms)`
  return `pipeline: longest stage ${stage.name} ${fixed(stage.endAt - stage.startAt)} ms${inside}`
}

/**
 * (b) The time each main thread (renderer, GPU, browser) was off the CPU inside its tasks over the frame: `dur - tdur`
 * of each outermost `toplevel` task, the share of it that overlaps the frame. The renderer is the window's: the process
 * of TRACE_MARK. A thread with no task that has its CPU time reads n/a, and so does a frame that starts after the
 * thread's last task: the trace ended before it (its buffer of TRACE_BUFFER_KB full).
 */
function offCpuIn(frame: SlowFrame, events: readonly TraceEvent[], rendererPid: number, toEpoch: (ts: number) => number): string {
  const threads = new Map<string, string>()
  for (const event of events) {
    const kind = event.ph === 'M' && event.name === 'thread_name' && typeof event.args?.name === 'string' ? MAIN_THREADS[event.args.name] : undefined
    if (kind !== undefined && (kind !== 'renderer' || event.pid === rendererPid)) threads.set(`${event.pid}:${event.tid}`, kind)
  }
  const off = new Map<string, number>()
  const tasks = events.filter((event) => event.ph === 'X' && typeof event.dur === 'number' && typeof event.tdur === 'number' && threads.has(`${event.pid}:${event.tid}`)).sort((a, b) => a.ts - b.ts)
  const lastEnd = new Map<string, number>()
  // The end of each kind's last task, on the epoch: a frame after it is past the trace's end (its buffer full), not idle.
  const lastEndAt = new Map<string, number>()
  for (const task of tasks) {
    const thread = `${task.pid}:${task.tid}`
    const kind = threads.get(thread)!
    off.set(kind, off.get(kind) ?? 0)
    // A task inside another of its thread is in that one's time already.
    if (task.ts < (lastEnd.get(thread) ?? -Infinity)) continue
    const dur = task.dur!
    lastEnd.set(thread, task.ts + dur)
    const startAt = toEpoch(task.ts)
    lastEndAt.set(kind, Math.max(lastEndAt.get(kind) ?? -Infinity, startAt + dur / 1000))
    const overlap = Math.min(frame.endAt, startAt + dur / 1000) - Math.max(frame.startAt, startAt)
    if (overlap <= 0 || dur <= 0) continue
    off.set(kind, off.get(kind)! + (Math.max(0, dur - task.tdur!) / 1000) * (overlap / (dur / 1000)))
  }
  const named = ['renderer', 'gpu', 'browser'].map((kind) => (off.has(kind) && frame.startAt < lastEndAt.get(kind)! ? `${kind} ${fixed(off.get(kind)!)} ms` : `${kind} n/a`))
  return `off cpu in tasks of main threads: ${named.join(', ')}`
}

/** (c) The longest gap between two BeginFrames of the window's compositor that spans part of the frame. */
function beginFrameGapIn(frame: SlowFrame, events: readonly TraceEvent[], rendererPid: number, toEpoch: (ts: number) => number): string {
  const times = events
    .filter((event) => event.name === BEGIN_FRAME && event.pid === rendererPid)
    .map((event) => toEpoch(event.ts))
    .sort((a, b) => a - b)
  let longest: number | undefined
  for (let index = 1; index < times.length; index++) if (times[index - 1]! < frame.endAt && times[index]! > frame.startAt) longest = Math.max(longest ?? 0, times[index]! - times[index - 1]!)
  return longest === undefined ? 'longest gap between BeginFrames n/a' : `longest gap between BeginFrames ${fixed(longest)} ms`
}

/**
 * What the part's Chromium trace saw in `frame`, in three numbers: (a) the longest stage of the compositor's frame
 * pipeline in it (a present or GPU stage from 150 ms on points to a wait there); (b) the time the main threads of the
 * renderer, the GPU process and main were off the CPU inside their tasks (from 150 ms on in two processes at once
 * points to the whole process or machine standing still); (c) the longest gap between BeginFrames (from 150 ms on with
 * (a) and (b) small points to the display's refresh signal). Each missing in the trace reads n/a; it never throws.
 */
export function traceIn(frame: SlowFrame, trace: TraceSeen | undefined): string {
  if (trace === undefined) return 'trace: n/a, not recorded'
  const mark = trace.events.find((event) => event.name === TRACE_MARK)
  if (mark === undefined) return 'trace: n/a, no mark to put it on the epoch'
  const toEpoch = (ts: number): number => trace.markAt + (ts - mark.ts) / 1000
  return `trace: ${pipelineIn(frame, slicesOf(trace.events, toEpoch), mark.pid)}; ${offCpuIn(frame, trace.events, mark.pid, toEpoch)}; ${beginFrameGapIn(frame, trace.events, mark.pid, toEpoch)}`
}

// ── what the renderer's JavaScript thread ran in a slow frame ───────────────
//
// Run 47569579016 (main, 87116e42a) put the frames over 200 ms at the end of a Session's turn, with the renderer process
// at 146–211 % of a core, long animation frames with no task over 50 ms and no script, and no event in the longest
// frame. Chromium names a script of a long animation frame only from 5 ms on and only for the entry points it knows
// (an event listener, a callback, a promise): the listeners of Electron's IPC, which most of worfy's work starts from,
// are not among them. So the test records a CPU profile of the window (Chrome DevTools Protocol, Profiler domain) while
// it streams, and each slow frame tells what the samples in it ran: the functions with the most time of their own —
// `(idle)`, `(garbage collector)` and `(program)`, Chromium's own work outside JavaScript, among them — and the entry of
// worfy's code each sample's stack began in (the IPC listener, the rAF callback, the timer that started the work).

/** How often the profile samples the renderer's JavaScript thread, in microseconds: a frame of 200 ms has about 200 samples. */
export const PROFILE_SAMPLE_US = 1000

/**
 * Whether this attempt of the test records the profile: only a retry (Playwright's `testInfo.retry` from 1 on). The
 * sampling pauses the renderer's thread every PROFILE_SAMPLE_US to walk its stack, a cost nobody has measured, and the
 * empty Canvas the run is compared with is measured without it. So the first attempt measures clean, and the retry of
 * a red attempt — the only one CI runs — tells what the slow frames ran (review of PR #2716, round 1).
 */
export const profilesAttempt = (retry: number): boolean => retry > 0

// The measure itself must not make frames. Playwright's trace of the app (test/e2e/helpers.ts, `snapshots: true`) takes
// a snapshot of the whole DOM before and after each `window.evaluate`, `waitForFunction` and `screenshot`: 100–140 ms of
// the window's thread on the heavy-user fixture. In the retry of push run 47646074824 the snapshot after
// `waitForFunction(done)` was the 233.7 ms frame that failed the test, and the one before the recorder's stop the next
// slow frame (review of PR #2740, round 1). A command of the window's own DevTools session gets no snapshot. So the
// recorder starts, waits and stops only through `cdpEvaluate`, and the profile's start is read the same way.

/** A command of the window's DevTools session (Playwright's `CDPSession.send`, whose trace takes no DOM snapshot). */
export type CdpSend = (method: string, params?: Record<string, unknown>) => Promise<unknown>

/** An expression run in the window, answering its value. */
export type InWindow = <T>(expression: string) => Promise<T>

/** Runs an expression in the window over its DevTools session (`Runtime.evaluate`); an exception in it rejects. */
export function cdpEvaluate(send: CdpSend): InWindow {
  return async <T>(expression: string): Promise<T> => {
    const answer = (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as {
      result?: { value?: unknown }
      exceptionDetails?: { text?: string; exception?: { description?: string } }
    }
    if (answer.exceptionDetails !== undefined) throw new Error(`in the window: ${answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text ?? 'an exception'}`)
    return answer.result?.value as T
  }
}

/** `fn` called with `arg` in the window, as an expression: its code goes over as `window.evaluate` sends it, by its text. */
export const callIn = (fn: (arg: never) => unknown, arg?: unknown): string => `(${fn.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`

/** The window's epoch time in milliseconds, as an expression. */
export const EPOCH_NOW = 'performance.timeOrigin + performance.now()'

/** Waits until `expression` is true in the window, asking every `pollMs`; rejects after `timeoutMs`. */
export async function waitInWindow(
  inWindow: InWindow,
  expression: string,
  { pollMs, timeoutMs }: { pollMs: number; timeoutMs: number },
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if ((await inWindow<boolean>(expression)) === true) return
    if (Date.now() >= deadline) throw new Error(`the window did not reach \`${expression}\` in ${timeoutMs} ms`)
    await sleep(pollMs)
  }
}

/** The frames a recorder took: the intervals between the window's animation frames, and those from `slowMs` on. */
export interface FramesTaken {
  intervals: number[]
  slow: Omit<SlowFrame, 'part'>[]
}

type FramesPage = {
  requestAnimationFrame(callback: (now: number) => void): number
  performance: { timeOrigin: number; now(): number }
  __worfyFrames?: FramesTaken & { on: boolean }
}

/** In the window: starts taking the interval between each two animation frames, and the frames from `slowMs` on with their epoch times. */
export function startFramesInWindow(slowMs: number): void {
  const page = globalThis as unknown as FramesPage
  const state = { intervals: [] as number[], slow: [] as Omit<SlowFrame, 'part'>[], on: true }
  page.__worfyFrames = state
  let last: number | undefined
  const tick = (now: number): void => {
    if (!state.on) return
    if (last !== undefined) {
      state.intervals.push(now - last)
      const origin = page.performance.timeOrigin
      if (now - last >= slowMs) state.slow.push({ startAt: origin + last, endAt: origin + now, ms: now - last })
    }
    last = now
    page.requestAnimationFrame(tick)
  }
  page.requestAnimationFrame(tick)
}

/** In the window: stops the frames startFramesInWindow takes and answers them. */
export function stopFramesInWindow(): FramesTaken {
  const state = (globalThis as unknown as FramesPage).__worfyFrames
  if (state === undefined) return { intervals: [], slow: [] }
  state.on = false
  return { intervals: state.intervals, slow: state.slow }
}

// ── what mounts as Library opens (worfy-polish ticket 230) ──────────────────
//
// The long frames of part `library` fell in its first second and a half, as its tiles near the view mounted their
// pictures. So the part tells how many <img> and <video> elements came into the list then and over the whole part.
// Not a check: a line of the log.

/** How long after its start the part counts what mounted as Library opening. */
export const LIBRARY_OPENING_MS = 1_500

/** The times, in ms from the start of the count, at which each <img> and each <video> came into the list. */
export interface MountsTaken {
  pictures: number[]
  clips: number[]
}

/** The little of the window's DOM the count uses (the e2e code is typed without the DOM library). */
type MountsNode = { nodeType: number; localName?: string; querySelectorAll?(selector: string): { length: number } }
type MountsObserver = { observe(target: unknown, options: { childList: boolean; subtree: boolean }): void; disconnect(): void }
type MountsPage = {
  document: { querySelector(selector: string): unknown }
  performance: { now(): number }
  MutationObserver: new (callback: (records: { addedNodes: Iterable<MountsNode> }[]) => void) => MountsObserver
  __worfyMounts?: MountsTaken & { observer: MountsObserver | null }
}

/** In the window: starts counting the <img> and <video> elements added under `selector`, with their times. */
export function startMountsInWindow(selector: string): void {
  const page = globalThis as unknown as MountsPage
  const start = page.performance.now()
  const state: MountsTaken & { observer: MountsObserver | null } = { pictures: [], clips: [], observer: null }
  const list = page.document.querySelector(selector)
  if (list !== null) {
    state.observer = new page.MutationObserver((records) => {
      const at = page.performance.now() - start
      for (const record of records) {
        for (const element of record.addedNodes) {
          if (element.nodeType !== 1) continue
          const count = (tag: 'img' | 'video'): number => (element.localName === tag ? 1 : 0) + (element.querySelectorAll?.(tag).length ?? 0)
          for (let each = count('img'); each > 0; each -= 1) state.pictures.push(at)
          for (let each = count('video'); each > 0; each -= 1) state.clips.push(at)
        }
      }
    })
    state.observer.observe(list, { childList: true, subtree: true })
  }
  page.__worfyMounts = state
}

/** In the window: stops the count startMountsInWindow began and answers it. */
export function stopMountsInWindow(): MountsTaken {
  const state = (globalThis as unknown as MountsPage).__worfyMounts
  if (state === undefined) return { pictures: [], clips: [] }
  state.observer?.disconnect()
  return { pictures: state.pictures, clips: state.clips }
}

/** The line of what mounted in part `name`: in its first `openingMs`, and over the whole part. */
export function mountLine(name: string, taken: MountsTaken, openingMs: number = LIBRARY_OPENING_MS): string {
  const early = (times: number[]): number => times.filter((at) => at <= openingMs).length
  return `[frames] ${name}: ${early(taken.pictures)} pictures and ${early(taken.clips)} clips mounted in the first ${openingMs / 1000} s of the part, ${taken.pictures.length} and ${taken.clips.length} over the whole part`
}

/**
 * The window's frames while `during` runs, and how long it ran. Started and stopped through `inWindow` (cdpEvaluate),
 * so no trace snapshot of a call of the measure falls inside it; stopped also when `during` fails, so no rAF loop
 * outlives the measure.
 */
export async function recordFramesIn(inWindow: InWindow, slowMs: number, during: () => Promise<void>, now: () => number = Date.now): Promise<FramesTaken & { durationMs: number }> {
  await inWindow<void>(callIn(startFramesInWindow, slowMs))
  const started = now()
  const stop = (): Promise<FramesTaken> => inWindow<FramesTaken>(callIn(stopFramesInWindow))
  try {
    await during()
  } catch (error) {
    await stop().catch(() => undefined)
    throw error
  }
  const { intervals, slow } = await stop()
  return { intervals, slow, durationMs: now() - started }
}

/**
 * Starts the window's CPU profile and puts its start on the epoch: the window's time read over the same DevTools
 * session right before and right after `Profiler.start`, with no other call between them. `startAt` is the middle,
 * known within `withinMs` either side.
 */
export async function startProfileAt(send: CdpSend): Promise<{ startAt: number; withinMs: number }> {
  const inWindow = cdpEvaluate(send)
  const before = await inWindow<number>(EPOCH_NOW)
  await send('Profiler.start')
  const after = await inWindow<number>(EPOCH_NOW)
  return { startAt: (before + after) / 2, withinMs: (after - before) / 2 }
}

/** A V8 CPU profile as the Profiler domain's `Profiler.stop` answers it: the fields read here. */
export interface CpuProfile {
  nodes: readonly { id: number; callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number }; children?: readonly number[] }[]
  /** Microseconds on the profiler's own clock. */
  startTime: number
  endTime: number
  /** The node each sample was in, and the microseconds since the sample before (the first: since `startTime`). */
  samples?: readonly number[]
  timeDeltas?: readonly number[]
}

/** The window's profile and where it is on the epoch: `startAt` is the epoch time of its `startTime`, in milliseconds. */
export interface ProfileSeen {
  profile: CpuProfile
  startAt: number
  /** Whether a script is worfy's own code (an entry is the outermost frame of a stack that is). */
  ownCode: (url: string) => boolean
  /** The text of the code a function starts at, to tell the functions of a minified bundle apart; null when unknown. */
  source?: (url: string, line: number, column: number) => string | null
}

/**
 * The renderer's bundle: where the Canvas, the stores and the IPC listeners of the window are. React is bundled there
 * too, so work React schedules on its own (its scheduler's `performWorkUntilDeadline`, a MessageChannel task) has a
 * React function as its entry, not the worfy code that asked for the update.
 */
export const rendererCode = (url: string): boolean => url.includes('/renderer/')

/** How much of the code at a function's start a line shows: the bundle is minified, its property names and strings are not. */
export const SOURCE_CHARS = 80

/**
 * The code at a place of the files `readText` reads by URL (the built app's bundle, which the window loads from disk),
 * SOURCE_CHARS of it with its runs of white space made one; null when the file cannot be read or has no such place.
 * Each file is read once.
 */
export function sourceReader(readText: (url: string) => string | null): (url: string, line: number, column: number) => string | null {
  const files = new Map<string, string[] | null>()
  return (url, line, column) => {
    let lines = files.get(url)
    if (lines === undefined) {
      const text = readText(url)
      lines = text === null ? null : text.split(/\r?\n/)
      files.set(url, lines)
    }
    const code = lines?.[line]?.slice(column, column + SOURCE_CHARS).replace(/\s+/g, ' ')
    return code === undefined || code === '' ? null : code
  }
}

type ProfileFrame = CpuProfile['nodes'][number]['callFrame']

/** A function of the profile as a line names it: V8's own names in brackets as they are, else name, file, line and column. */
function functionLabel(frame: ProfileFrame, source: ProfileSeen['source']): string {
  if (frame.url === '' && frame.functionName.startsWith('(')) return frame.functionName
  const name = frame.functionName === '' ? '(anonymous)' : frame.functionName
  const file = frame.url.split('/').at(-1) ?? frame.url
  const where = file === '' ? '' : ` ${file}:${frame.lineNumber + 1}:${frame.columnNumber + 1}`
  const text = frame.url === '' ? null : (source?.(frame.url, frame.lineNumber, frame.columnNumber) ?? null)
  return `${name}${where}${text === null ? '' : ` «${text}»`}`
}

/** The time of each sample in the frame, by what it is counted under, most first; at most `top` of them, the rest summed. */
function topOf(times: ReadonlyMap<string, number>, top: number): string {
  const sorted = [...times].sort(([a, one], [b, other]) => other - one || a.localeCompare(b))
  const shown = sorted.slice(0, top).map(([name, ms]) => `${name} ${fixed(ms)} ms`)
  const rest = sorted.slice(top).reduce((sum, [, ms]) => sum + ms, 0)
  return rest > 0 ? [...shown, `other ${fixed(rest)} ms`].join(', ') : shown.join(', ')
}

/**
 * React's functions that call a component's render and an effect's callback. The bundle keeps React's names, and
 * React's fiber loop calls each component from one of them, never from its parent component: the frame right above
 * one of them on a sample's stack is the component (or effect) the sample was in, with all it calls. Its time is the
 * component's own render, children apart; so a whole-list re-render or a heavy effect is named by the component.
 */
export const REACT_RENDERS: ReadonlySet<string> = new Set(['renderWithHooks', 'renderWithHooksAgain'])
export const REACT_EFFECTS: ReadonlySet<string> = new Set(['commitHookEffectListMount', 'commitHookEffectListUnmount'])

/**
 * What the samples of the renderer's JavaScript thread in `frame` ran: how many milliseconds were sampled, the
 * functions with the most time of their own, the entries of worfy's code the work began in, and the React
 * components whose render or effect it was (REACT_RENDERS, REACT_EFFECTS). A sample counts for the time until the next
 * one, at its epoch time; the profile's clock is put on the epoch by `startAt`.
 */
function jsIn(frame: SlowFrame, seen: ProfileSeen): string {
  const { profile } = seen
  const samples = profile.samples ?? []
  const deltas = profile.timeDeltas ?? []
  if (samples.length === 0) return 'js: no sample'
  const byId = new Map(profile.nodes.map((node) => [node.id, node]))
  const parentOf = new Map<number, number>()
  for (const node of profile.nodes) for (const child of node.children ?? []) parentOf.set(child, node.id)
  const self = new Map<string, number>()
  const entries = new Map<string, number>()
  const renders = new Map<string, number>()
  const effects = new Map<string, number>()
  let sampled = 0
  let at = profile.startTime
  for (let index = 0; index < samples.length; index++) {
    at += deltas[index] ?? 0
    const atMs = seen.startAt + (at - profile.startTime) / 1000
    if (atMs <= frame.startAt || atMs > frame.endAt) continue
    // The sample stands for the time until the next one; the last one for one interval.
    const ms = (deltas[index + 1] ?? PROFILE_SAMPLE_US) / 1000
    const node = byId.get(samples[index]!)
    if (node === undefined) continue
    sampled += ms
    const name = functionLabel(node.callFrame, seen.source)
    self.set(name, (self.get(name) ?? 0) + ms)
    // The outermost frame of worfy's code on the sample's stack: what started this work.
    let entry: ProfileFrame | undefined
    // The innermost component (or effect) on the stack: the frame right above React's call of it.
    let component: { frame: ProfileFrame; into: Map<string, number> } | undefined
    for (let id: number | undefined = node.id; id !== undefined; id = parentOf.get(id)) {
      const frameOf = byId.get(id)?.callFrame
      if (frameOf !== undefined && seen.ownCode(frameOf.url)) entry = frameOf
      const caller = byId.get(parentOf.get(id) ?? -1)?.callFrame.functionName
      if (component === undefined && frameOf !== undefined && caller !== undefined) {
        if (REACT_RENDERS.has(caller)) component = { frame: frameOf, into: renders }
        else if (REACT_EFFECTS.has(caller)) component = { frame: frameOf, into: effects }
      }
    }
    if (entry !== undefined) {
      const entryName = functionLabel(entry, seen.source)
      entries.set(entryName, (entries.get(entryName) ?? 0) + ms)
    }
    if (component !== undefined) {
      const componentName = functionLabel(component.frame, seen.source)
      component.into.set(componentName, (component.into.get(componentName) ?? 0) + ms)
    }
  }
  if (sampled === 0) return 'js: no sample'
  const listOf = (times: ReadonlyMap<string, number>): string => (times.size === 0 ? 'none' : topOf(times, 3))
  return `js over ${fixed(sampled)} ms sampled: ${topOf(self, 5)}; entries of worfy's code: ${listOf(entries)}; React renders: ${listOf(renders)}; React effects: ${listOf(effects)}`
}

/**
 * The longest gap between two samples of the profile that spans part of the frame (worfy-polish ticket 214). The
 * profiler samples from a thread of its own every PROFILE_SAMPLE_US, so a gap from 100 ms on means that thread stood
 * still too: the whole renderer process, not only its JavaScript thread.
 */
function sampleGapIn(frame: SlowFrame, seen: ProfileSeen): string {
  const { profile } = seen
  let at = profile.startTime
  let previous: number | undefined
  let longest: number | undefined
  for (const delta of profile.timeDeltas ?? []) {
    at += delta
    const atMs = seen.startAt + (at - profile.startTime) / 1000
    if (previous !== undefined && previous < frame.endAt && atMs > frame.startAt) longest = Math.max(longest ?? 0, atMs - previous)
    previous = atMs
  }
  return longest === undefined ? 'profile: longest gap between samples n/a' : `profile: longest gap between samples ${fixed(longest)} ms`
}

/** One line per slow frame, in the order of time: its part, length and time, and what came in it. */
export function slowFrameLines(
  frames: readonly SlowFrame[],
  seen: { events: readonly StreamEventAt[]; longFrames: readonly LongAnimationFrame[] | null; mainBlocks: readonly MainBlock[]; cpu?: readonly CpuSample[]; js?: ProfileSeen; traces?: readonly TraceSeen[] },
): string[] {
  const cpu = seen.cpu === undefined ? null : [...seen.cpu].sort((a, b) => a.at - b.at)
  const { js, traces } = seen
  return [...frames]
    .sort((a, b) => a.startAt - b.startAt)
    .map(
      (frame) =>
        `[frames] slow frame of ${round(frame.ms)} ms in part ${frame.part} at ${new Date(frame.startAt).toISOString()}: ${eventsIn(frame, seen.events)}; ${rendererIn(frame, seen.longFrames)}; ${mainIn(frame, seen.mainBlocks)}${cpu === null ? '' : `; ${cpuIn(frame, cpu)}`}${js === undefined ? '' : `; ${sampleGapIn(frame, js)}; ${jsIn(frame, js)}`}${traces === undefined ? '' : `; ${traceIn(frame, traces.find((trace) => trace.part === frame.part))}`}`,
    )
}

/** Chromium's feature status of the app (app.getGPUFeatureStatus): whether the runner composites and rasterizes on a GPU. */
export function gpuStatusLine(status: Readonly<Record<string, string>>): string {
  const entries = Object.entries(status).sort(([a], [b]) => a.localeCompare(b))
  return `[frames] gpu feature status: ${entries.length === 0 ? 'not known' : entries.map(([name, value]) => `${name} ${value}`).join(', ')}`
}

// What the `library` part allocates (worfy-polish ticket 229). The CPU profile of a red retry showed the long frames of
// the part as garbage-collector pauses and stalls with no worfy code in them, and could not tell what fills the heap.
// So a retry also samples the window's heap allocations (HeapProfiler.startSampling over the window's DevTools session)
// while the part runs, and the test prints the memory of each process before and after it. Both only describe the run;
// neither is a check.

/** A node of a sampled heap profile, as HeapProfiler.stopSampling answers it: the fields read here. */
export interface HeapNode {
  callFrame: { functionName: string; url: string; lineNumber: number }
  /** Bytes sampled as allocated in this frame itself. */
  selfSize: number
  children?: readonly HeapNode[]
}

/** The allocation sites of a sampled heap profile, the largest first: `<function> <file>:<line>` and the bytes sampled there. */
export function heapSites(head: HeapNode, count: number): { site: string; bytes: number }[] {
  const bytes = new Map<string, number>()
  const walk = (node: HeapNode): void => {
    if (node.selfSize > 0) {
      const { functionName, url, lineNumber } = node.callFrame
      const file = url === '' ? '' : (url.split(/[\\/]/).at(-1) ?? '').split('?')[0]
      const site = `${functionName || '(anonymous)'}${file === '' ? '' : ` ${file}:${lineNumber + 1}`}`
      bytes.set(site, (bytes.get(site) ?? 0) + node.selfSize)
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(head)
  return [...bytes]
    .map(([site, total]) => ({ site, bytes: total }))
    .sort((a, b) => b.bytes - a.bytes || (a.site < b.site ? -1 : 1))
    .slice(0, count)
}

const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** The line of the sampled heap of a part: all the bytes sampled, then the largest sites. */
export function heapLine(part: string, head: HeapNode, count = 12): string {
  let total = 0
  const sum = (node: HeapNode): void => {
    total += node.selfSize
    for (const child of node.children ?? []) sum(child)
  }
  sum(head)
  const sites = heapSites(head, count)
  return `[frames] ${part} heap: ${mb(total)} sampled as allocated in the window; ${sites.length === 0 ? 'no site' : sites.map(({ site, bytes }) => `${site} ${mb(bytes)}`).join(', ')}`
}

/** The memory of the app's processes and of the machine, as main reads it (memoryInMain). Sizes in KB, as Electron gives them. */
export interface MemorySeen {
  processes: { type: string; workingSetKb: number }[]
  system: { totalKb: number; freeKb: number }
  /** Main's own JS heap and the memory its JS objects hold outside it (Buffers, ArrayBuffers), in bytes. */
  mainJs?: { heapUsed: number; external: number }
}

/** Reads the memory in main: Playwright's app.evaluate runs it there and hands it the electron module. */
export const memoryInMain = ({ app }: { app: { getAppMetrics(): readonly { type: string; memory: { workingSetSize: number } }[] } }): MemorySeen => {
  const system = (process as unknown as { getSystemMemoryInfo(): { total: number; free: number } }).getSystemMemoryInfo()
  const { heapUsed, external } = process.memoryUsage()
  return {
    processes: app.getAppMetrics().map((metric) => ({ type: metric.type, workingSetKb: metric.memory.workingSetSize })),
    system: { totalKb: system.total, freeKb: system.free },
    mainJs: { heapUsed, external },
  }
}

/**
 * What says the machine is short of memory: on macOS the free memory alone does not (os.freemem and main's free count
 * only pages no one holds, and the system keeps that low on purpose). The swap in use, and the memory pressure level
 * the kernel reports — the one its own memory_pressure tool shows.
 */
export interface MemoryPressure {
  swap: { usedMb: number; totalMb: number } | null
  level: string | null
}

/** The kernel's memory pressure levels (kern.memorystatus_vm_pressure_level): 1 normal, 2 warning, 4 critical. */
export function pressureLevel(value: string): string | null {
  const level = Number(value.trim())
  if (value.trim() === '' || !Number.isInteger(level)) return null
  return ({ 1: 'normal', 2: 'warning', 4: 'critical' } as Record<number, string>)[level] ?? `level ${level}`
}

/** `sysctl -n vm.swapusage`: «total = 2048.00M  used = 1234.50M  free = 813.50M  (encrypted)», sizes in K, M or G. */
export function parseSwapUsage(text: string): MemoryPressure['swap'] {
  const size = (name: string): number | null => {
    const found = new RegExp(`${name} = ([\\d.]+)([KMG])`, 'u').exec(text)
    if (found === null) return null
    return Number(found[1]) * { K: 1 / 1024, M: 1, G: 1024 }[found[2] as 'K' | 'M' | 'G']
  }
  const usedMb = size('used')
  const totalMb = size('total')
  return usedMb === null || totalMb === null ? null : { usedMb, totalMb }
}

/**
 * Reads the memory pressure of this machine on macOS; null elsewhere. The test runs on the machine of the app, so it
 * reads it in its own process: main has no require in the function app.evaluate hands it. A value the system does not
 * give is null.
 */
export function pressureOnMac(platform: string = process.platform, sysctl: (name: string) => string = (name) => execFileSync('sysctl', ['-n', name], { encoding: 'utf8', timeout: ms(5_000) })): MemoryPressure | null {
  if (platform !== 'darwin') return null
  const read = (name: string): string | null => {
    try {
      return sysctl(name)
    } catch {
      return null
    }
  }
  const swap = read('vm.swapusage')
  const level = read('kern.memorystatus_vm_pressure_level')
  return { swap: swap === null ? null : parseSwapUsage(swap), level: level === null ? null : pressureLevel(level) }
}

/**
 * The line of the memory at a moment of the run: the machine's free memory, the working set of each kind of process,
 * then, when known, main's own JS memory, the swap in use and the memory pressure level (pressureOnMac).
 */
export function memoryLine(when: string, seen: MemorySeen, pressure: MemoryPressure | null = null): string {
  const byType = new Map<string, number>()
  for (const { type, workingSetKb } of seen.processes) byType.set(type, (byType.get(type) ?? 0) + workingSetKb)
  const kb = (value: number): string => mb(value * 1024)
  const processes = [...byType].sort(([a], [b]) => (a < b ? -1 : 1)).map(([type, total]) => `${type} ${kb(total)}`)
  const main = seen.mainJs === undefined ? '' : `; main JS heap ${mb(seen.mainJs.heapUsed)}, outside the heap ${mb(seen.mainJs.external)}`
  const swap = pressure === null ? '' : pressure.swap === null ? '; swap unknown' : `; swap ${pressure.swap.usedMb.toFixed(1)} MB used of ${pressure.swap.totalMb.toFixed(1)} MB`
  const level = pressure === null ? '' : `; pressure ${pressure.level ?? 'unknown'}`
  return `[frames] memory ${when}: machine ${kb(seen.system.freeKb)} free of ${kb(seen.system.totalKb)}; ${processes.join(', ')}${main}${swap}${level}`
}

/** The part of main's electron module the CPU watch reads (Playwright's app.evaluate hands it the module first). */
export interface MetricsElectron {
  app: {
    getAppMetrics(): readonly { pid: number; type: string; cpu: { cumulativeCPUUsage?: number } }[]
    getGPUFeatureStatus(): object
  }
}

/**
 * Runs in main (Playwright's evaluate sends its source text, so it uses nothing outside itself): samples the CPU of
 * every process of the app and of the whole machine now and every `everyMs` until cpuInMain reads it. It reads the
 * cumulative CPU time, not `percentCPUUsage`, which every other caller of app.getAppMetrics (the memory indicator) restarts.
 */
export function watchCpuInMain(electron: MetricsElectron, everyMs: number): void {
  const main = globalThis as unknown as { performance: { timeOrigin: number; now(): number }; __worfyCpu?: { samples: CpuSample[]; timer: ReturnType<typeof setInterval> } }
  const samples: CpuSample[] = []
  const os = process.getBuiltinModule('node:os')
  const sample = (): void => {
    const processes: CpuSample['processes'][number][] = []
    for (const metric of electron.app.getAppMetrics()) {
      const seconds = metric.cpu.cumulativeCPUUsage
      if (seconds !== undefined) processes.push({ pid: metric.pid, type: metric.type, seconds })
    }
    const cores = os.cpus()
    const machine = { busyMs: 0, totalMs: 0, cores: cores.length }
    for (const { times } of cores) {
      const busy = times.user + times.nice + times.sys + times.irq
      machine.busyMs += busy
      machine.totalMs += busy + times.idle
    }
    samples.push({ at: main.performance.timeOrigin + main.performance.now(), processes, machine })
  }
  sample()
  main.__worfyCpu = { samples, timer: setInterval(sample, everyMs) }
}

/** Runs in main: the CPU samples since watchCpuInMain, the sampling stopped, and the GPU feature status; no samples for a main never watched. */
export function cpuInMain(electron: MetricsElectron): { samples: CpuSample[]; gpu: Record<string, string> } {
  const main = globalThis as unknown as { __worfyCpu?: { samples: CpuSample[]; timer: ReturnType<typeof setInterval> } }
  const gpu = Object.fromEntries(Object.entries(electron.app.getGPUFeatureStatus()).map(([name, value]) => [name, String(value)]))
  const watch = main.__worfyCpu
  if (watch === undefined) return { samples: [], gpu }
  clearInterval(watch.timer)
  delete main.__worfyCpu
  return { samples: watch.samples, gpu }
}

/** What the window watches while it streams (watchInWindow); read and stopped by seenInWindow. */
export interface WindowWatch {
  events: StreamEventAt[]
  /** Null where the window has no `long-animation-frame` entries. */
  longFrames: LongAnimationFrame[] | null
  stop: () => void
}

/**
 * Runs in the window (Playwright's evaluate sends its source text, so it uses nothing outside itself): from now on the
 * window notes each `agent.event` it gets, by its event type, and its long animation frames. No other channel gets a
 * listener here: the bridge hands each listener its own copy of the payload on the renderer's thread, and the Subagent
 * answer of the heavy Session is about 2.4 MB a second. Main notes the other channels as it sends them (watchSentInMain).
 */
export function watchInWindow(): void {
  type Script = { invoker?: string; invokerType?: string; sourceURL?: string; sourceFunctionName?: string; sourceCharPosition?: number; duration: number }
  type Entry = { startTime: number; duration: number; blockingDuration?: number; renderStart?: number; styleAndLayoutStart?: number; scripts?: Script[] }
  type Observer = {
    supportedEntryTypes?: readonly string[]
    new (callback: (list: { getEntries(): unknown[] }) => void): { observe(options: { type: string }): void; takeRecords(): unknown[]; disconnect(): void }
  }
  const page = globalThis as unknown as {
    worfy: { on(channel: string, listener: (payload: unknown) => void): number; off(id: number): void }
    performance: { timeOrigin: number; now(): number }
    PerformanceObserver?: Observer
    __worfyWatch?: WindowWatch
  }
  const origin = page.performance.timeOrigin
  const events: StreamEventAt[] = []
  const id = page.worfy.on('agent.event', (payload) => {
    const type = (payload as { event?: { type?: unknown } } | null)?.event?.type
    events.push({ at: origin + page.performance.now(), name: typeof type === 'string' ? `agent.event:${type}` : 'agent.event' })
  })
  const where = (script: Script): string => {
    const file = (script.sourceURL ?? '').split('/').at(-1) ?? ''
    const name = script.sourceFunctionName ? ` ${script.sourceFunctionName}` : ''
    return file === '' ? name.trim() : `${file}:${script.sourceCharPosition ?? -1}${name}`
  }
  const Observer = page.PerformanceObserver
  const longFrames: LongAnimationFrame[] | null = Observer?.supportedEntryTypes?.includes('long-animation-frame') === true ? [] : null
  const take = (entries: unknown[]): void => {
    for (const entry of entries as Entry[]) {
      const end = entry.startTime + entry.duration
      longFrames?.push({
        startAt: origin + entry.startTime,
        ms: entry.duration,
        blockingMs: entry.blockingDuration ?? 0,
        renderMs: entry.renderStart ? end - entry.renderStart : 0,
        styleAndLayoutMs: entry.styleAndLayoutStart ? end - entry.styleAndLayoutStart : 0,
        scripts: (entry.scripts ?? []).map((script) => ({ invoker: script.invoker ?? '', type: script.invokerType ?? '', source: where(script), ms: script.duration })),
      })
    }
  }
  const observer = Observer === undefined || longFrames === null ? null : new Observer((list) => take(list.getEntries()))
  observer?.observe({ type: 'long-animation-frame' })
  page.__worfyWatch = {
    events,
    longFrames,
    stop: () => {
      // The entries the browser has not delivered yet: the last long frame of the run may be one of them.
      if (observer !== null) take(observer.takeRecords())
      observer?.disconnect()
      page.worfy.off(id)
    },
  }
}

/** Runs in the window: what it saw since watchInWindow, the watch stopped; nothing for a window never watched. */
export function seenInWindow(): Pick<WindowWatch, 'events' | 'longFrames'> {
  const watch = (globalThis as unknown as { __worfyWatch?: WindowWatch }).__worfyWatch
  if (watch === undefined) return { events: [], longFrames: null }
  watch.stop()
  return { events: watch.events, longFrames: watch.longFrames }
}

/** The window of main whose events are noted: the app calls its webContents' `send` for every event (src/main/ipc/index.ts, emit). */
export interface SendingWindow {
  webContents: { send(channel: string, ...args: unknown[]): void }
}

/**
 * Runs in main, on the measured window (Playwright's evaluate sends its source text, so it uses nothing outside
 * itself): from now on each event main sends the window is noted by its channel, as `<channel> (sent)`, at the time it
 * is sent; the payload is not touched, and the event still goes. `agent.event` is left to the window (watchInWindow),
 * which notes it by type. Read and stopped by sentInMain.
 */
export function watchSentInMain(window: SendingWindow): void {
  const main = globalThis as unknown as { performance: { timeOrigin: number; now(): number }; __worfySent?: { events: StreamEventAt[]; own: SendingWindow['webContents']['send'] } }
  const contents = window.webContents
  const own = contents.send
  const events: StreamEventAt[] = []
  main.__worfySent = { events, own }
  contents.send = function (this: unknown, channel: string, ...args: unknown[]): void {
    const name = channel.startsWith('worfy:') ? channel.slice('worfy:'.length) : channel
    if (name !== 'agent.event') events.push({ at: main.performance.timeOrigin + main.performance.now(), name: `${name} (sent)` })
    own.call(this, channel, ...args)
  }
}

/** Runs in main: the events sent since watchSentInMain, the window's own `send` given back; none for one never watched. */
export function sentInMain(window: SendingWindow): StreamEventAt[] {
  const main = globalThis as unknown as { __worfySent?: { events: StreamEventAt[]; own: SendingWindow['webContents']['send'] } }
  const watch = main.__worfySent
  if (watch === undefined) return []
  window.webContents.send = watch.own
  delete main.__worfySent
  return watch.events
}

/**
 * The two Subagents of the streaming turn (worfy-agent-activity ticket 09): the background one starts first, as Claude
 * Code starts it, then the foreground one the turn waits for. The test finds their rows in the Session view by the
 * description.
 */
export const FRAMES_SUBAGENTS = {
  foreground: { toolUseId: 'toolu_frames_scout', taskId: 'aframes00000scout', type: 'scout', description: 'Map the code' },
  background: { toolUseId: 'toolu_frames_review', taskId: 'aframes0000review', type: 'reviewer', description: 'Review the diff' },
} as const

/** A Subagent of the streaming turn takes a step every this many text deltas, the foreground one first, then in turn. */
export const STEP_EVERY = 10

/**
 * The fake agent's script (src/main/agent/fake-script.ts) of a turn that streams `deltas` text deltas:
 * each waits for one release of `release`, which the test makes at the pace of a streaming answer. The
 * turn ends with the whole text, and the script starts over at the next message.
 *
 * Before the first delta the turn starts a background and a foreground Subagent (FRAMES_SUBAGENTS); every STEP_EVERY
 * deltas one of them, in turn, ends its step and takes the next — a tool call with its Agent call as
 * `parent_tool_use_id`, as Claude Code streams a Subagent's steps (worfy-agent-activity ticket 01). So while the answer
 * streams, the status lines of the Session and of both Subagents change and an open Subagent row gets new steps
 * (worfy-agent-activity tickets 03–05). A step needs no release of its own. Both Subagents end before the turn does.
 */
export function streamingScript(deltas: number, release: string): string {
  const words = Array.from({ length: deltas }, (_, n) => `word${n} `)
  const text = words.join('')
  const { foreground, background } = FRAMES_SUBAGENTS
  const { call, answer, started, notified, opening, delta, ending } = scriptMessages('00000000-0000-4000-8000-')
  const lines: unknown[] = [
    ...opening(),
    call(background.toolUseId, 'Agent', { description: background.description, subagent_type: background.type, prompt: 'Synthetic review brief.', run_in_background: true }, null),
    started(background, true),
    answer(background.toolUseId, `Async agent launched successfully.\nagentId: ${background.taskId}`, null),
    call(foreground.toolUseId, 'Agent', { description: foreground.description, subagent_type: foreground.type, prompt: 'Synthetic scout brief.' }, null),
    started(foreground, false),
  ]
  // The step each Subagent takes now, by its Agent call: it gets its result when the Subagent takes the next one.
  const open = new Map<string, string>()
  words.forEach((word, n) => {
    lines.push({ fake: 'wait_release', name: release })
    lines.push(delta(word))
    if ((n + 1) % STEP_EVERY !== 0) return
    const step = (n + 1) / STEP_EVERY - 1
    const agent = step % 2 === 0 ? foreground : background
    const before = open.get(agent.toolUseId)
    if (before !== undefined) lines.push(answer(before, `step ${step} done`, agent.toolUseId))
    const toolUseId = `toolu_frames_step_${step}`
    open.set(agent.toolUseId, toolUseId)
    lines.push(agent === foreground ? call(toolUseId, 'Read', { file_path: `src/module-${step}.ts` }, agent.toolUseId) : call(toolUseId, 'Bash', { command: `pnpm test module-${step}` }, agent.toolUseId))
  })
  for (const [parent, step] of open) lines.push(answer(step, 'done', parent))
  lines.push(notified(foreground), answer(foreground.toolUseId, 'The code is mapped.', null), notified(background))
  lines.push(...ending('msg_fake_frames', text, deltas))
  return scriptText(lines)
}

/** A Subagent of a turn of the fake agent: its Agent call, its task, its type and what it was asked. */
interface ScriptSubagent {
  readonly toolUseId: string
  readonly taskId: string
  readonly type: string
  readonly description: string
}

/**
 * The SDK messages of a fake agent's script as Claude Code streams them, each with a uuid of its own: `prefix` and a
 * count. The two turns of the run's script take different prefixes, so no uuid is in both.
 */
function scriptMessages(prefix: string) {
  let uuid = 0
  const id = (): string => `${prefix}${String(++uuid).padStart(12, '0')}`
  const message = (role: 'assistant' | 'user', content: unknown[], parent: string | null, messageId?: string) => ({
    type: role,
    message: role === 'assistant' ? { id: messageId, model: 'claude-haiku-4-5-20251001', type: 'message', role, content, stop_reason: null } : { role, content },
    parent_tool_use_id: parent,
    session_id: '{{session}}',
    uuid: id(),
  })
  const call = (toolUseId: string, name: string, input: Record<string, unknown>, parent: string | null) => message('assistant', [{ type: 'tool_use', id: toolUseId, name, input }], parent, `msg_${toolUseId}`)
  const answer = (toolUseId: string, content: string, parent: string | null) => message('user', [{ type: 'tool_result', tool_use_id: toolUseId, content, is_error: false }], parent)
  const started = (agent: ScriptSubagent, backgrounded: boolean) => ({
    type: 'system',
    subtype: 'task_started',
    task_id: agent.taskId,
    tool_use_id: agent.toolUseId,
    description: agent.description,
    subagent_type: agent.type,
    is_backgrounded: backgrounded,
    task_type: 'local_agent',
    session_id: '{{session}}',
    uuid: id(),
  })
  const notified = (agent: ScriptSubagent) => ({
    type: 'system',
    subtype: 'task_notification',
    task_id: agent.taskId,
    tool_use_id: agent.toolUseId,
    status: 'completed',
    summary: `Agent "${agent.description}" completed`,
    session_id: '{{session}}',
    uuid: id(),
  })
  /** The turn's start: the message it waits for, Claude Code's init and its request. */
  const opening = (): unknown[] => [
    { fake: 'wait_message' },
    { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: ['Bash', 'Agent', 'Read'], mcp_servers: [], model: 'claude-haiku-4-5-20251001', permissionMode: 'bypassPermissions', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: id() },
    { type: 'system', subtype: 'status', status: 'requesting', session_id: '{{session}}', uuid: id() },
  ]
  const delta = (text: string) => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, parent_tool_use_id: null, session_id: '{{session}}', uuid: id() })
  /** The turn's end: the whole text of the answer and the result. */
  const ending = (messageId: string, text: string, deltas: number): unknown[] => [
    { type: 'assistant', message: { id: messageId, model: 'claude-haiku-4-5-20251001', type: 'message', role: 'assistant', content: [{ type: 'text', text }], stop_reason: null }, parent_tool_use_id: null, session_id: '{{session}}', uuid: id() },
    { type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.0021, duration_ms: 1200, duration_api_ms: 900, num_turns: 1, usage: { input_tokens: 10, output_tokens: deltas, cache_creation_input_tokens: 0, cache_read_input_tokens: 4000 }, modelUsage: {}, permission_denials: [], terminal_reason: 'completed', stop_reason: 'end_turn', session_id: '{{session}}', uuid: id() },
  ]
  return { id, call, answer, started, notified, opening, delta, ending }
}

const scriptText = (lines: readonly unknown[]): string => lines.map((line) => `${JSON.stringify(line)}\n`).join('')

/**
 * The five background Subagents of the live turn (worfy-agent-turn ticket 11): each a lane of its own in the Sequence
 * view and a status line under it.
 */
export const FRAMES_LIVE_SUBAGENTS: readonly ScriptSubagent[] = [
  { toolUseId: 'toolu_frames_live_1', taskId: 'aframes0000live01', type: 'Explore', description: 'Map the parser' },
  { toolUseId: 'toolu_frames_live_2', taskId: 'aframes0000live02', type: 'scout', description: 'Map the tests' },
  { toolUseId: 'toolu_frames_live_3', taskId: 'aframes0000live03', type: 'reviewer', description: 'Review the diff' },
  { toolUseId: 'toolu_frames_live_4', taskId: 'aframes0000live04', type: 'implementer', description: 'Fix the lint' },
  { toolUseId: 'toolu_frames_live_5', taskId: 'aframes0000live05', type: 'general-purpose', description: 'Read the logs' },
]

/**
 * The fake agent's script of the Orchestrator's next turn, the `live-turn` and `work-track` parts (worfy-agent-turn
 * ticket 11): it follows streamingScript in the same file, so the first message plays that turn and the next one plays
 * this. It streams `deltas` text deltas, each after one release of `release` — a name of its own, so the releases of the
 * parts before it, which no turn took, do not let it run ahead (FakeReleases keeps a release made before its wait).
 *
 * Before the first delta the turn starts the five background Subagents of FRAMES_LIVE_SUBAGENTS, and each takes its
 * first step: all five work from the start. Every STEP_EVERY deltas one of them, in turn, ends its step and takes the
 * next, a Read or a Bash of its own, so the turn in the Sequence view grows by a call and the Subagent's status line
 * changes. All five end before the turn does.
 */
export function liveTurnScript(deltas: number, release: string): string {
  const words = Array.from({ length: deltas }, (_, n) => `live${n} `)
  const { call, answer, started, notified, opening, delta, ending } = scriptMessages('00000000-0000-4000-9000-')
  const lines: unknown[] = opening()
  for (const agent of FRAMES_LIVE_SUBAGENTS) {
    lines.push(call(agent.toolUseId, 'Agent', { description: agent.description, subagent_type: agent.type, prompt: `Synthetic brief: ${agent.description}.`, run_in_background: true }, null))
    lines.push(started(agent, true), answer(agent.toolUseId, `Async agent launched successfully.\nagentId: ${agent.taskId}`, null))
  }
  // The step each Subagent takes now, by its Agent call: it gets its result when the Subagent takes the next one.
  const open = new Map<string, string>()
  let steps = 0
  const take = (agent: ScriptSubagent): void => {
    const before = open.get(agent.toolUseId)
    if (before !== undefined) lines.push(answer(before, `${before} done`, agent.toolUseId))
    const toolUseId = `toolu_frames_live_step_${steps}`
    open.set(agent.toolUseId, toolUseId)
    lines.push(steps % 2 === 0 ? call(toolUseId, 'Read', { file_path: `src/live/module-${steps}.ts` }, agent.toolUseId) : call(toolUseId, 'Bash', { command: `pnpm test live-${steps}` }, agent.toolUseId))
    steps += 1
  }
  for (const agent of FRAMES_LIVE_SUBAGENTS) take(agent)
  words.forEach((word, n) => {
    lines.push({ fake: 'wait_release', name: release }, delta(word))
    if ((n + 1) % STEP_EVERY === 0) take(FRAMES_LIVE_SUBAGENTS[((n + 1) / STEP_EVERY - 1) % FRAMES_LIVE_SUBAGENTS.length]!)
  })
  for (const [parent, step] of open) lines.push(answer(step, 'done', parent))
  for (const agent of FRAMES_LIVE_SUBAGENTS) lines.push(notified(agent))
  lines.push(...ending('msg_fake_frames_live', words.join(''), deltas))
  return scriptText(lines)
}

// ── The `library` part (worfy-polish ticket 225) ───────────────────────────────────────────────────────────────────

const MB = 1024 * 1024

/**
 * The Results Library scrolls through in the `library` part: Evidence of the heavy user's Tickets, one screenshot or one
 * clip per Ticket, so each is a tile of its own. The screenshots are `pictures` PNG files of noise from `minBytes` to
 * `maxBytes` — screenshots that do not compress, under the 8 MB the Evidence store serves — each under many names (hard
 * links, so the fixture costs the disk the pictures once); a picture's files share its day, a day each. The clips are
 * copies of test/fixtures/evidence-clip/.
 */
export const LIBRARY_RESULTS = { screenshots: 300, clips: 24, pictures: 6, minBytes: 4.2 * MB, maxBytes: 7.5 * MB, width: 1600 } as const

/** The scroll of the `library` part: WHEEL_STEP_PX by the wheel every WHEEL_EVERY_MS, down to the end and back. */
export const WHEEL_STEP_PX = 150
export const WHEEL_EVERY_MS = 50

// The wheel goes over the window's DevTools session (round 3 of PR #2734): a Playwright page action — mouse.wheel,
// locator.evaluate — takes a DOM snapshot for the trace, and a snapshot of a list of 360 tiles inside the measured window
// measured the trace, not Library (red run of the PR: max 1699.5 ms). `Input.dispatchMouseEvent` of type `mouseWheel`
// is a real wheel event, as a person's: Chromium scrolls the list under the pointer the way it scrolls for a mouse, with
// its own wheel handling, rather than a script setting `scrollTop`; Playwright's mouse.wheel sends the same command.

/** The middle of the element `selector` in the window and how far it is scrolled, as expressions of Runtime.evaluate. */
const middleOf = (selector: string): string =>
  `(() => { const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } })()`
const scrollOf = (selector: string): string =>
  `(() => { const list = document.querySelector(${JSON.stringify(selector)}); return { top: list.scrollTop, end: list.scrollHeight - list.clientHeight } })()`

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

/** One wheel event of `deltaY` px at the point `at` of the window, over its DevTools session. */
const wheelAt = (send: CdpSend, at: { x: number; y: number }, deltaY: number): Promise<unknown> => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY })

/**
 * Wheels the list `selector` of the window to its end and back to its top, `stepPx` every `everyMs`, the pointer at the
 * list's middle; only commands of the window's DevTools session. A list that has not reached an end after `maxSteps`
 * fails: it does not move under the wheel. Answers how many steps each way took.
 */
export async function wheelToEnds(
  send: CdpSend,
  selector: string,
  { stepPx, everyMs, maxSteps }: { stepPx: number; everyMs: number; maxSteps: number },
  wait: (ms: number) => Promise<void> = pause,
): Promise<{ down: number; up: number }> {
  const inWindow = cdpEvaluate(send)
  const at = await inWindow<{ x: number; y: number }>(middleOf(selector))
  const steps = { down: 0, up: 0 }
  for (const direction of ['down', 'up'] as const) {
    for (;;) {
      const { top, end } = await inWindow<{ top: number; end: number }>(scrollOf(selector))
      if (direction === 'down' ? top >= end - 1 : top <= 0) break
      if (steps[direction] >= maxSteps) throw new Error(`the list stopped at ${top} of ${end} px after ${maxSteps} steps ${direction}`)
      steps[direction] += 1
      await wheelAt(send, at, direction === 'down' ? stepPx : -stepPx)
      await wait(everyMs)
    }
  }
  return steps
}

/** Wheels the list `selector` of the window `steps` times by `deltaY` px, one every `everyMs`, over its DevTools session. */
export async function wheelBy(send: CdpSend, selector: string, { steps, deltaY, everyMs }: { steps: number; deltaY: number; everyMs: number }, wait: (ms: number) => Promise<void> = pause): Promise<void> {
  const at = await cdpEvaluate(send)<{ x: number; y: number }>(middleOf(selector))
  for (let step = 0; step < steps; step++) {
    await wheelAt(send, at, deltaY)
    await wait(everyMs)
  }
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, sum])
}

/**
 * A PNG of `width` × `height` RGB pixels of noise from `seed`, stored without compression: about three bytes a pixel, as
 * large as a screenshot file of that many pixels gets.
 */
export function noisePng(width: number, height: number, seed: number): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  // xorshift32: the same seed, the same picture.
  let state = seed >>> 0 || 1
  for (let at = 0; at < rows.length; at += 4) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    rows.writeUInt32LE(state >>> 0, Math.min(at, rows.length - 4))
  }
  // Each row starts with its filter byte: 0, none.
  for (let row = 0; row < height; row++) rows[row * (width * 3 + 1)] = 0
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bits per channel
  header[9] = 2 // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(rows, { level: 0 })), pngChunk('IEND', Buffer.alloc(0))])
}

/** The height of picture `index` of LIBRARY_RESULTS: its file grows from `minBytes` to `maxBytes` over the pictures. */
export function libraryPictureHeight(index: number): number {
  const { pictures, minBytes, maxBytes, width } = LIBRARY_RESULTS
  const bytes = minBytes + ((maxBytes - minBytes) * index) / Math.max(1, pictures - 1)
  return Math.floor(bytes / (width * 3 + 1))
}

/** One Evidence file of the `library` part: the Ticket whose line names it, the file below `<epic>/evidence/`, and its picture. */
export interface LibraryEvidence {
  epic: string
  num: number
  slug: string
  kind: 'screenshot' | 'clip'
  file: string
  /** The picture of LIBRARY_RESULTS a screenshot is a name of; the day of a clip. */
  picture: number
}

/**
 * The Evidence files of the `library` part on the first Tickets of `tickets` but `except`: a screenshot each on the first
 * LIBRARY_RESULTS.screenshots, a clip each on the next LIBRARY_RESULTS.clips; the pictures and days taken in turn.
 */
export function libraryEvidence(tickets: readonly { epic: string; num: number; slug: string }[], except: { epic: string; num: number }): LibraryEvidence[] {
  const { screenshots, clips, pictures } = LIBRARY_RESULTS
  const chosen = tickets.filter((ticket) => !(ticket.epic === except.epic && ticket.num === except.num)).slice(0, screenshots + clips)
  if (chosen.length < screenshots + clips) throw new Error(`the fixture has ${chosen.length} Tickets for ${screenshots + clips} Evidence files`)
  return chosen.map((ticket, n) => {
    const nn = String(ticket.num).padStart(2, '0')
    const clip = n >= screenshots
    return { ...ticket, kind: clip ? 'clip' : 'screenshot', file: clip ? `${nn}-library-${n}.webm` : `${nn}-library-${n}.png`, picture: n % pictures }
  })
}

/** The section a Ticket of the `library` part gets at its end: one checked item with the Evidence line of its file. */
export function librarySection(evidence: LibraryEvidence): string {
  const kind = evidence.kind === 'clip' ? 'video' : 'screenshot'
  return ['', '## Done when', '', '- [x] (manual) The screen', `  - evidence: ${kind} pass · \`../evidence/${evidence.file}\` · mac dev · abcdef1 · scrub: 2026-12-05`, ''].join('\n')
}
