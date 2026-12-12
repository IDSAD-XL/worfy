import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, chmodSync, copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type CDPSession, type ElectronApplication, type Page } from '@playwright/test'
import { blockLogFiles, parseBlockLine, WATCHDOG_TICK_MS } from '../../src/main/perf/watchdog'
import { machineSpeedMs, medianOf, readKnown } from '../contract/perf/budget'
import { startStreaming, writeHeavyUser, type HeavyUser, type Streaming } from '../contract/perf/heavy-user'
import { catScript } from '../harness-node'
import {
  callIn,
  cdpEvaluate,
  checkedParts,
  CPU_SAMPLE_MS,
  cpuInMain,
  FRAMES_KNOWN_DIR,
  FRAMES_LIVE_SUBAGENTS,
  FRAMES_SCENARIO,
  FRAMES_SUBAGENTS,
  frameBudgetMode,
  frameLine,
  frameNoiseDecision,
  frameStats,
  gpuStatusLine,
  heapLine,
  judgeFrames,
  LIBRARY_RESULTS,
  libraryEvidence,
  libraryPictureHeight,
  librarySection,
  liveTurnScript,
  markTraceInWindow,
  memoryInMain,
  memoryLine,
  mountLine,
  NOISE_WINDOWS,
  noisePng,
  onTimeMs,
  pressureOnMac,
  PROFILE_SAMPLE_US,
  profilesAttempt,
  RECORDED_FRAME_NOISE,
  recordFramesIn,
  reportOnlyLine,
  rendererCode,
  sentInMain,
  seenInWindow,
  SLOW_FRAME_MS,
  slowFrameLines,
  sourceReader,
  startMountsInWindow,
  startProfileAt,
  stopMountsInWindow,
  streamingScript,
  TRACE_MARK,
  traceConfig,
  traceEventsOf,
  traceReadRefusal,
  waitInWindow,
  watchCpuInMain,
  watchInWindow,
  watchSentInMain,
  WHEEL_EVERY_MS,
  WHEEL_STEP_PX,
  wheelBy,
  wheelToEnds,
  type CdpSend,
  type FrameStats,
  type HeapNode,
  type InWindow,
  type MainBlock,
  type MountsTaken,
  type ProfileSeen,
  type SlowFrame,
  type TraceSeen,
} from './frame-budget'
import { canvasReady, launchApp, repoRoot, viewButton } from './helpers'
import { BIG_TURN, writeBigTurn } from '../contract/perf/big-turn'
import { ms } from '../time-scale'

// The renderer's frame budget while a Session streams (worfy-perf ticket 02; spec, Seam 2), against the
// built app. Two launches:
//   1. the empty Canvas: a Project with nothing in it, measured NOISE_WINDOWS times without streaming.
//      It gives the refresh of the display (the median frame) and the CI noise decision: whether the
//      runner holds a frame on time at all (frameNoiseDecision);
//   2. the heavy user: the Workflow Project of the heavy-user fixture (test/contract/perf/heavy-user.ts)
//      open on the Canvas, with its Session of about 142 MB and its tree of 1700 Subagents, five of them
//      running, and the fixture's writer appending to them; the Orchestrator on the fake agent streams
//      an answer of STREAM_DELTAS text deltas. A release goes out every RELEASE_EVERY_MS and lets one delta of one
//      Session pass; the Orchestrator and the shipped Ticket's Session (below) take them in turn, so each gets one
//      every two RELEASE_EVERY_MS.
// With what worfy-agent-activity draws (ticket 09): the fixture's Epics and Tickets are on the Canvas (an `epic-status`
// stand-in prints the fixture's answer), and a Ticket shipped by hand (shippedTicket) has a Session of its own on the fake
// agent, bound to it by launch, so the Ticket's card and the Session's Node carry the status line of that Session. Both
// worfy Sessions play the same script: a turn with a background and a foreground Subagent whose steps come as the answer
// streams (frame-budget.ts, streamingScript), so the lines of the Sessions and their Subagents change on every step.
// The streaming run is measured in three parts, the stream held between them while the view changes:
//   a. the Canvas as it opens, the Subagent tree of the heavy Session on screen;
//   b. the Orchestrator's Session view, its status line and the lines of its two Subagents, the foreground one's row
//      open on its live steps;
//   c. the Canvas at the shipped Ticket's card with its line, until the Orchestrator's answer ends;
//   d. Library (worfy-polish ticket 225): over 300 Results of the Workflow Project — screenshots of 4 to 8 MB and clips,
//      the Evidence of its Tickets (frame-budget.ts, LIBRARY_RESULTS), written after part c so the parts before it
//      measure what they always measured — every page shown («Show older»), scrolled by wheel events of the window's
//      DevTools session at a steady pace to the end and back (frame-budget.ts, wheelToEnds: no trace snapshot in the
//      measure). The answer has ended by then: the part measures Library alone.
// What worfy-agent-turn draws (ticket 11) comes after part d, so the parts before measure what they always measured.
// Before it a second Session of the Workflow Project is written and runs (a `sleep` under its pid): one turn of 5638
// calls with 60 Subagents, the shape of the largest turn the Epic's measure found (test/contract/perf/big-turn.ts),
// ending a minute ago — so today's Day of Work track has it too. The Orchestrator gets its next message, which plays the
// second turn of its script (frame-budget.ts, liveTurnScript) on releases of a name of its own (LIVE_RELEASE):
//   e. live-turn: the Orchestrator's Session view in Sequence on that live turn, five Subagents at work, 4 s;
//   f. work-track: the Day of Work track, live, while the Sessions run, until the Orchestrator's turn ends;
//   g. sequence: the big Session's view — its Sequence opened inside the measure, so the worker's read of the turn and
//      the first draw of its 5638 calls are measured — wheeled to its end and back by the window's DevTools session.
// The parts are judged together, as one run, by the same budget, all but the report-only ones (REPORT_ONLY_PARTS):
// ticket and library, and — by the owner's decision of 2026-12-12 (worfy-polish ticket 236) — e, f and g.
// A frame is the interval between two requestAnimationFrame callbacks of the window while it streams.
// The test prints p95, p99 and the longest frame of each run, and judges the streaming run by
// test/e2e/frame-budget.ts: no frame over 200 ms and, when the noise decision checks it, p99 within one
// refresh of the display (16 ms budget); a known violation in test/perf/known/frames/ moves the limit
// to its saved numbers plus the noise margin.
//
// Each frame of the streaming run from SLOW_FRAME_MS on is printed with what came in it (worfy-polish ticket 214): the
// window's events, the renderer's long animation frames, main's blocks over 200 ms and the CPU each kind of process
// (main, renderer, GPU) used around it, with one line of Chromium's GPU feature status (frame-budget.ts, slowFrameLines,
// gpuStatusLine). The red run 47560449178 showed slow frames whose renderer thread ran no task over 50 ms and no script:
// the CPU around them says which process the frame waited for. Run 47569579016 showed the renderer busy at the end of a
// Session's turn with no script named, so on a retry a CPU profile of the window's JavaScript thread runs while it
// streams, and each slow frame also tells the functions its samples ran and the entries of worfy's code they began in
// (jsIn). The first attempt runs without it (profilesAttempt): its sampling cost is not measured. Run 47720724299 showed
// slow frames that wait rather than work, so a retry also records a Chromium trace of every process for each part
// (traceApp, kept in the test's output as trace-<part>.json), and each slow frame tells its longest frame stage, the time
// the main threads were off the CPU and the longest gap between BeginFrames (traceIn), with the longest gap between the
// profile's samples (sampleGapIn). None is a check. Run 48352860936 showed the `sequence` part's frames of 265 and 385 ms
// with no script: the retry's profile put a garbage collection pause of 333 ms in the second, on a main thread the
// Sequence view's lifelines kept busy — each scroll step scanned every row for each Subagent's lane, 2.65 s of the part's
// 20.7 s — and that view now works them out once per layout (worfy-polish ticket 236).
//
// It runs on macOS, where CI measured the budget: on the macos-e2e runner and under `pnpm test:frames`
// (frameBudgetMode), which checks the 16 ms part on any machine.

const SEED = 2
/** The text deltas of the streamed answer and the pace of them: about 8 s of streaming. */
const STREAM_DELTAS = 400
const RELEASE_EVERY_MS = 20
const RELEASE = 'frames'
/** The releases of the Orchestrator's second turn (liveTurnScript): those of the parts before it were taken by no turn and stay kept. */
const LIVE_RELEASE = 'frames-live'
const SCRIPT = 'frames-stream'
/** The big turn's Session (part g) and the scroll of its Sequence view: a wheel step of many rows, to its end and back. */
const BIG_SESSION = 'b16b16b1-0000-4000-8000-0000000000f1'
const SEQUENCE_SCROLL = '.w-shell__view[data-view="session"] [data-testid="sequence-scroll"]'
const SEQUENCE_WHEEL_STEP_PX = 1500
const SEQUENCE_MAX_STEPS = 400
/** How long each run of the empty Canvas is measured. */
const EMPTY_WINDOW_MS = 2_000
/** How long the first two parts of the streaming run are measured; the third lasts until the answer ends. */
const PART_MS = 4_000
const WINDOW_SIZE = { width: 1400, height: 900 }

const FULL = frameBudgetMode(process.env) === 'full'

test.skip(process.platform !== 'darwin' && !FULL, 'the frame budget is measured on macOS (the macos-e2e runner); pnpm test:frames measures it anywhere')

type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown; error?: string }>; on(channel: string, listener: (payload: unknown) => void): void }
type StreamPage = { worfy: Bridge; __worfyStream?: { sessionId: string; deltas: number; done: boolean } }
type ReleaseMain = { worfyFakeRelease?: (name: string) => void; __worfyFramesRelease?: ReturnType<typeof setInterval> }

const processes: ChildProcess[] = []
const scratches: string[] = []

test.afterEach(async () => {
  for (const child of processes.splice(0)) child.kill('SIGTERM')
  await Promise.all(scratches.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })))
})

const delay = (msecs: number): Promise<void> => new Promise((done) => setTimeout(done, msecs))

/** The window's DevTools session: the measure starts, waits and stops over it, out of reach of the trace's DOM snapshots. */
interface WindowCdp {
  session: CDPSession
  send: CdpSend
  inWindow: InWindow
}

async function cdpOf(window: Page): Promise<WindowCdp> {
  const session = await window.context().newCDPSession(window)
  const send: CdpSend = (method, params) => session.send(method as never, params as never)
  return { session, send, inWindow: cdpEvaluate(send) }
}

/** The window's frames while `during` runs, how long it ran, and the frames from SLOW_FRAME_MS on (frame-budget.ts, recordFramesIn). */
const recordFrames = (cdp: WindowCdp, during: () => Promise<void>): ReturnType<typeof recordFramesIn> => recordFramesIn(cdp.inWindow, SLOW_FRAME_MS, during)


/** main's blocks over 200 ms in the data folder's watchdog log (worfy-perf ticket 03); none when there is no log. */
async function mainBlocks(dataDir: string): Promise<MainBlock[]> {
  const texts = await Promise.all(blockLogFiles(join(dataDir, 'diagnostics')).map((file) => readFile(file, 'utf8').catch(() => '')))
  return texts
    .join('\n')
    .split('\n')
    .map(parseBlockLine)
    .filter((block) => block !== null)
}

/**
 * Starts a CPU profile of the window's JavaScript thread (Chrome DevTools Protocol, Profiler domain; frame-budget.ts,
 * jsIn) and returns its stop, which answers the profile with the epoch time of its start; null where the profile
 * failed: the slow frames are told without it. The profile's own clock is not the epoch: its start is put between the
 * window's times read over the same session right before and right after `Profiler.start` (startProfileAt). Read by
 * `window.evaluate`, each of those two reads took a trace snapshot too, and the start was known only within ±509 ms.
 */
async function profileWindow(cdp: WindowCdp): Promise<() => Promise<Omit<ProfileSeen, 'ownCode' | 'source'> | null>> {
  try {
    await cdp.session.send('Profiler.enable')
    await cdp.session.send('Profiler.setSamplingInterval', { interval: PROFILE_SAMPLE_US })
    const { startAt, withinMs } = await startProfileAt(cdp.send)
    console.info(`[frames] js profile: sampled every ${PROFILE_SAMPLE_US / 1000} ms, its start known within ±${Math.ceil(withinMs)} ms`)
    let stopped = false
    return async () => {
      if (stopped) return null
      stopped = true
      try {
        const { profile } = await cdp.session.send('Profiler.stop')
        return { profile, startAt }
      } catch (error) {
        console.info(`[frames] js profile: not recorded (${error instanceof Error ? error.message : String(error)})`)
        return null
      }
    }
  } catch (error) {
    console.info(`[frames] js profile: not recorded (${error instanceof Error ? error.message : String(error)})`)
    // A profile that started runs on until stopped: it would sample the rest of the test. Stopping one that did not start only fails.
    await cdp.session.send('Profiler.stop').catch(() => undefined)
    return () => Promise.resolve(null)
  }
}

/** A part's trace file in the test's output and the epoch time of the window's TRACE_MARK in it. */
interface TraceTaken {
  part: string
  file: string
  markAt: number
}

/**
 * Starts a Chromium trace of every process of the app (Electron's contentTracing, TRACE_CATEGORIES; frame-budget.ts,
 * traceIn) and sets the window's TRACE_MARK in it, over the window's DevTools session; returns its stop, which writes the
 * trace to `file`. Null where the trace did not start, and a stop that fails answers null: the slow frames are told
 * without it.
 */
async function traceApp(app: ElectronApplication, cdp: WindowCdp, part: string, file: string): Promise<(() => Promise<TraceTaken | null>) | null> {
  try {
    await app.evaluate(({ contentTracing }, config) => contentTracing.startRecording(config), traceConfig())
  } catch (error) {
    console.info(`[frames] trace of part ${part}: not recorded (${error instanceof Error ? error.message : String(error)})`)
    return null
  }
  const markAt = await cdp.inWindow<number>(callIn(markTraceInWindow, TRACE_MARK)).catch(() => Number.NaN)
  return async () => {
    try {
      await app.evaluate(({ contentTracing }, path) => contentTracing.stopRecording(path), file)
      return Number.isNaN(markAt) ? null : { part, file, markAt }
    } catch (error) {
      console.info(`[frames] trace of part ${part}: not written (${error instanceof Error ? error.message : String(error)})`)
      return null
    }
  }
}

/**
 * The trace of each part, read from its file; a file that cannot be read or parsed, or one over TRACE_READ_MAX_BYTES
 * (traceReadRefusal), has no events, so its frames read n/a.
 */
async function tracesOf(taken: readonly TraceTaken[]): Promise<TraceSeen[]> {
  const seen: TraceSeen[] = []
  for (const { part, file, markAt } of taken) {
    const refusal = traceReadRefusal(await stat(file).then(({ size }) => size, () => 0))
    if (refusal !== null) {
      console.info(`[frames] trace of part ${part}: ${basename(file)} in the test's output, ${refusal}`)
      seen.push({ part, events: [], markAt })
      continue
    }
    const events = traceEventsOf(await readFile(file, 'utf8').catch(() => ''))
    console.info(`[frames] trace of part ${part}: ${basename(file)} in the test's output, ${events.length} events read`)
    seen.push({ part, events, markAt })
  }
  return seen
}

/** The text of a file the window loaded from disk (the built bundle), by its URL; null for any other URL or an unreadable file. */
function readLoaded(url: string): string | null {
  if (!url.startsWith('file:')) return null
  try {
    return readFileSync(fileURLToPath(url), 'utf8')
  } catch {
    return null
  }
}

/** The Project id worfy gives a folder (src/main/projects/store.ts, projectId). */
const projectIdOf = (root: string): string => `${basename(root)}-${createHash('sha256').update(root).digest('hex').slice(0, 8)}`

/** A data folder with one Project, open, whose Canvas shows the whole of `zoom`. */
function dataFolder(dataDir: string, roots: readonly string[], zoom: number): string {
  const projects = roots.map((root) => ({ id: projectIdOf(root), name: basename(root), path: root }))
  const active = projects[0]!.id
  mkdirSync(join(dataDir, active), { recursive: true })
  writeFileSync(join(dataDir, active, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 20, y: 40, zoom } }))
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects, activeId: active }))
  return active
}

function scratchDir(name: string): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), `worfy-e2e-frames-${name}-`)))
  scratches.push(dir)
  return dir
}

async function orchestratorOf(window: Page): Promise<string> {
  let sessionId = ''
  await expect
    .poll(
      async () => {
        sessionId = await window.evaluate(async () => {
          const listed = await (globalThis as unknown as StreamPage).worfy.invoke('agent.list')
          return ((listed.value as { sessionId: string }[] | undefined) ?? [])[0]?.sessionId ?? ''
        })
        return sessionId
      },
      { timeout: ms(30_000), message: 'the Orchestrator runs' },
    )
    .not.toBe('')
  return sessionId
}

/** Releases the script's deltas waiting for `name` from main at the pace of a streaming answer; returns the stop. */
async function releaseDeltas(app: ElectronApplication, name: string): Promise<() => Promise<void>> {
  await app.evaluate((_, input) => {
    const main = globalThis as unknown as ReleaseMain
    main.__worfyFramesRelease = setInterval(() => main.worfyFakeRelease?.(input.name), input.every)
  }, { name, every: RELEASE_EVERY_MS })
  return () =>
    app.evaluate(() => {
      const main = globalThis as unknown as ReleaseMain
      clearInterval(main.__worfyFramesRelease)
    })
}

const invokeIn = (window: Page, channel: string, input: unknown) =>
  window.evaluate(([name, value]) => (globalThis as unknown as StreamPage).worfy.invoke(name as string, value), [channel, input] as const)

/** The `epic-status` the app runs, of the Harness under the fixture's Claude home: it prints the fixture's answer. */
function epicStatusStandIn(user: HeavyUser, root: string): void {
  const answer = join(root, 'epic-status.json')
  writeFileSync(answer, JSON.stringify({ ...user.workflow.epicStatus, ref: 'main' }))
  const bin = join(user.claudeHome, 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'epic-status'), catScript(answer))
  chmodSync(join(bin, 'epic-status'), 0o755)
}

/** The first Ticket of the fixture that Ship ticket starts: open, every blocker done (test/contract/scratch-gen.ts). */
function shippedTicket(user: HeavyUser): { epic: string; num: number } {
  const { tickets } = user.workflow.epicStatus
  const done = (epic: string, num: number): boolean => tickets.some((ticket) => ticket.epic === epic && ticket.num === num && ticket.state === 'done')
  const ticket = tickets.find((each) => each.state === 'open' && each.blockedNums.every((num) => done(each.epic, num)))
  if (ticket === undefined) throw new Error('the fixture has no Ticket Ship ticket can start')
  return { epic: ticket.epic, num: ticket.num }
}

const CLIP_FIXTURE = join(repoRoot, 'test', 'fixtures', 'evidence-clip', 'clip.webm')
const DAY_MS = 86_400_000
/** The short scroll after part d: 6 wheel steps down and back, 900 px, within the 1500 px a tile keeps its picture. */
const SHORT_SCROLL_STEPS = 6

/**
 * The Results of part d (worfy-polish ticket 225; frame-budget.ts, LIBRARY_RESULTS): a screenshot or a clip on each of
 * the heavy user's first Tickets but the shipped one — its file in the Epic's `evidence/` folder, its Evidence line at the
 * end of the Ticket file. A screenshot is a hard link to one of the noise pictures, whose time on disk puts it on a day
 * of its own before today; the clips take those days in turn. The Workflow Project is no git repository, so worfy reads
 * the Tickets and the files from the folder, each file with its time on disk. Answers how many files it wrote.
 */
function writeLibraryResults(user: HeavyUser, root: string, shipped: { epic: string; num: number }): number {
  const evidence = libraryEvidence(user.workflow.epicStatus.tickets, shipped)
  const pictures = join(root, 'library-pictures')
  mkdirSync(pictures)
  const now = Date.now()
  const dayOf = (picture: number): Date => new Date(now - (picture + 1) * DAY_MS)
  const sources = Array.from({ length: LIBRARY_RESULTS.pictures }, (_, index) => {
    const file = join(pictures, `picture-${index}.png`)
    writeFileSync(file, noisePng(LIBRARY_RESULTS.width, libraryPictureHeight(index), index + 1))
    utimesSync(file, dayOf(index), dayOf(index))
    return file
  })
  const scratch = join(user.workflow.root, '.scratch')
  for (const each of evidence) {
    const dir = join(scratch, each.epic, 'evidence')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, each.file)
    if (each.kind === 'screenshot') linkSync(sources[each.picture]!, file)
    else {
      copyFileSync(CLIP_FIXTURE, file)
      utimesSync(file, dayOf(each.picture), dayOf(each.picture))
    }
    appendFileSync(join(scratch, each.epic, 'issues', `${String(each.num).padStart(2, '0')}-${each.slug}.md`), librarySection(each))
  }
  return evidence.length
}

/** Library's list, the element that scrolls. */
const LIBRARY_LIST = '[data-testid="library"] .w-library__body'
/** More wheel steps than a list of every page of part d takes one way: a list that does not move fails, not hangs. */
const LIBRARY_MAX_STEPS = 2000

/** Shows `view` of the window by its button in the View group of the toolbar. */
const showView = (window: Page, view: 'Canvas' | 'Session'): Promise<void> => window.getByRole('group', { name: 'View', exact: true }).getByRole('button', { name: view }).click()

test('renderer frames while a Session streams on the heavy-user fixture: p95, p99 and the longest frame', async () => {
  test.setTimeout(ms(300_000))
  const speedMs = machineSpeedMs()

  // ── 1. The empty Canvas, no streaming: the display's refresh and the CI noise decision.
  const empty: FrameStats[] = []
  const emptyIntervals: number[] = []
  {
    const scratch = scratchDir('empty')
    const project = join(scratch, 'empty')
    mkdirSync(project)
    const dataDir = join(scratch, 'data')
    dataFolder(dataDir, [project], 1)
    const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir } })
    try {
      await canvasReady(launched, { size: WINDOW_SIZE, timeout: ms(30_000) })
      const cdp = await cdpOf(launched.window)
      for (let run = 1; run <= NOISE_WINDOWS; run++) {
        const { intervals, durationMs } = await recordFrames(cdp, () => delay(EMPTY_WINDOW_MS))
        const stats = frameStats(intervals)
        empty.push(stats)
        emptyIntervals.push(...intervals)
        console.info(frameLine(`empty ${run}`, stats, durationMs))
      }
    } finally {
      await launched.close()
    }
  }
  const refreshMs = medianOf(emptyIntervals)
  const onTime = onTimeMs(refreshMs)
  const noise = frameNoiseDecision(RECORDED_FRAME_NOISE.checksFrame, empty.map((stats) => stats.p99Ms), onTime, FULL ? 'full' : undefined)
  console.info(`[frames] noise: refresh ${refreshMs.toFixed(1)} ms, frame on time ≤ ${onTime} ms; empty p99 ${empty.map((stats) => stats.p99Ms).join(', ')} ms → this run ${noise.checkFrame ? 'checks p99 of a frame and no frame over 200 ms' : 'checks only that no frame is over 200 ms'}`)
  if (noise.warning !== null) console.info(`[frames] WARNING: ${noise.warning}`)
  // Soft: the streaming run is still measured and printed.
  expect.soft(noise.failure, 'the CI noise decision').toBeNull()

  // ── 2. The heavy user: its Project open, its Session's Subagent tree on the Canvas, the Orchestrator streaming.
  const root = scratchDir('heavy')
  const user = writeHeavyUser(root, { seed: SEED })
  // The fixture's Session runs: a `sleep` plays its Claude Code process, under the pid its registry entry names.
  const claude = spawn('sleep', ['600'], { stdio: 'ignore' })
  processes.push(claude)
  rmSync(join(user.claudeHome, 'sessions', `${user.session.pid}.json`))
  writeFileSync(
    join(user.claudeHome, 'sessions', `${claude.pid}.json`),
    JSON.stringify({ pid: claude.pid, sessionId: user.session.id, cwd: user.session.cwd, kind: 'interactive', entrypoint: 'cli', status: 'busy', version: '2.1.289', name: 'heavy' }),
  )
  // Every Project of the fixture is worfy's; the Workflow Project, the first, is open, zoomed out so the tree is on screen.
  const projectId = dataFolder(user.dataDir, user.projects.map((project) => project.root), 0.45)
  // Its Epics and Tickets on the Canvas (worfy-agent-activity ticket 09): the cards the status line of a Ticket stands on.
  epicStatusStandIn(user, root)
  const shipped = shippedTicket(user)
  const scripts = join(root, 'agent-scripts')
  mkdirSync(scripts)
  // The first message plays the streaming turn, the next one the live turn of part e.
  writeFileSync(join(scripts, `${SCRIPT}.jsonl`), streamingScript(STREAM_DELTAS, RELEASE) + liveTurnScript(STREAM_DELTAS, LIVE_RELEASE))

  const launched = await launchApp({ env: { WORFY_DATA_DIR: user.dataDir, WORFY_CLAUDE_HOME: user.claudeHome, WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: SCRIPT } })
  let writer: Streaming | undefined
  let stopReleases: (() => Promise<void>) | undefined
  let stopProfile: Awaited<ReturnType<typeof profileWindow>> | undefined
  try {
    const { app, window } = launched
    await canvasReady(launched, { size: WINDOW_SIZE, visible: [window.getByTestId('orchestrator-node')], timeout: ms(60_000) })
    const cdp = await cdpOf(window)
    await window.locator(`[data-testid="session-node"][data-session-id="${user.session.id}"]`).waitFor({ state: 'visible', timeout: ms(120_000) })
    await window.locator('[data-testid="subagent-node"][data-status="running"]').first().waitFor({ state: 'visible', timeout: ms(120_000) })
    const orchestrator = await orchestratorOf(window)

    // Ship ticket by hand, with no Autopilot: a Session of its own on the fake agent, bound by launch to the Ticket. Its
    // turn starts at once and waits for the same releases as the Orchestrator's, so both stream in turn.
    const launchedShip = await invokeIn(window, 'actions.shipTicket', { projectId, epic: shipped.epic, num: shipped.num })
    expect(launchedShip.ok, `Ship ticket for ${shipped.epic}/${shipped.num}: ${launchedShip.error ?? ''}`).toBe(true)

    await window.evaluate((sessionId) => {
      const page = globalThis as unknown as StreamPage
      const stream = { sessionId, deltas: 0, done: false }
      page.__worfyStream = stream
      page.worfy.on('agent.event', (payload) => {
        const { sessionId: from, event } = payload as { sessionId: string; event: { type: string } }
        if (from !== stream.sessionId) return
        if (event.type === 'delta') stream.deltas += 1
        if (event.type === 'result') stream.done = true
      })
    }, orchestrator)
    await window.evaluate(watchInWindow)
    const measured = await app.browserWindow(window)
    await measured.evaluate(watchSentInMain)
    await app.evaluate(watchCpuInMain, CPU_SAMPLE_MS)
    // Only a retry samples the renderer (profilesAttempt): the first attempt is measured as the empty Canvas was, clean.
    if (profilesAttempt(test.info().retry)) stopProfile = await profileWindow(cdp)
    else console.info('[frames] js profile: not on the first attempt; a retry records it')

    writer = startStreaming(user)
    const parts: { name: string; intervals: number[]; slow: Omit<SlowFrame, 'part'>[]; durationMs: number }[] = []
    // On a retry each part also records a Chromium trace (frame-budget.ts, traceIn), kept in the test's output.
    const tracing = profilesAttempt(test.info().retry)
    const traces: TraceTaken[] = []
    /** One part of the streaming run: the releases of `release` go on while `during` runs and stop after it, out of the measure. */
    const measurePart = async (name: string, during: () => Promise<void>, release = RELEASE): Promise<void> => {
      // Only a retry traces too, with the same gate as the profile: the first attempt keeps the timing it is judged by.
      const stopTrace = tracing ? await traceApp(app, cdp, name, test.info().outputPath(`trace-${name}.json`)) : null
      let part: Awaited<ReturnType<typeof recordFrames>>
      try {
        part = await recordFrames(cdp, async () => {
          stopReleases = await releaseDeltas(app, release)
          await during()
        })
        await stopReleases?.()
        stopReleases = undefined
      } finally {
        const trace = await stopTrace?.()
        if (trace) traces.push(trace)
      }
      parts.push({ name, ...part })
      console.info(frameLine(`${FRAMES_SCENARIO} ${name}`, frameStats(part.intervals), part.durationMs))
      await window.screenshot({ path: test.info().outputPath(`frames-${name}.png`) })
    }

    // a. The Canvas as it opens: the heavy Session's tree on screen, the Orchestrator streaming.
    await window.evaluate(async (sessionId) => {
      const sent = await (globalThis as unknown as StreamPage).worfy.invoke('agent.send', { sessionId, text: 'stream an answer' })
      if (!sent.ok) throw new Error(sent.error)
    }, orchestrator)
    await measurePart('canvas', () => delay(PART_MS))

    // b. The Orchestrator's Session view: its status line, the lines of its two Subagents, the foreground one's row open
    // on its steps.
    await window.getByTestId('orchestrator-node').locator('.w-orchestrator__header').dblclick()
    const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(view).toBeVisible()
    const scout = view.locator('[data-testid="tool-call"][data-tool="Agent"]').filter({ hasText: FRAMES_SUBAGENTS.foreground.description })
    await scout.locator('.w-tr__tool-line').click()
    await expect(scout.getByTestId('transcript-subagent-steps')).toBeVisible()
    await expect(view.getByTestId('session-status-line')).toBeVisible()
    await expect(view.getByTestId('transcript-subagent-line')).toHaveCount(2)
    const lastStep = scout.getByTestId('transcript-subagent-step-text').last()
    const stepBefore = (await lastStep.count()) === 0 ? null : await lastStep.textContent()
    await measurePart('session-view', () => delay(PART_MS))
    // The open row got the steps that came while it was measured: its last one is another.
    expect(await lastStep.textContent(), 'the last step of the open Subagent row').not.toBe(stepBefore)

    // c. The Canvas at the shipped Ticket's card, which says what its Session does now, until the answer ends.
    await showView(window, 'Canvas')
    await window.keyboard.press('ControlOrMeta+k')
    const ref = `${shipped.epic}/${String(shipped.num).padStart(2, '0')}`
    await window.getByTestId('palette-input').fill(ref)
    await window.locator(`[data-testid="palette-option"][data-command="ticket:${ref}"]`).click()
    const card = window.locator(`[data-testid="ticket-node"][data-epic="${shipped.epic}"][data-ticket="${shipped.num}"]`)
    await expect(card.getByTestId('ticket-agent-line')).toBeVisible({ timeout: ms(30_000) })
    console.info(`[frames] on screen at the shipped Ticket: ${await window.getByTestId('ticket-node').count()} Ticket cards, ${await window.getByTestId('session-node-line').count()} Session Node lines`)
    await measurePart('ticket', async () => {
      await waitInWindow(cdp.inWindow, 'globalThis.__worfyStream?.done === true', { pollMs: 100, timeoutMs: ms(120_000) })
    })

    // d. Library (worfy-polish ticket 225): over 300 Results with large screenshots and clips, every page shown, scrolled
    // to the end and back.
    const libraryFiles = writeLibraryResults(user, root, shipped)
    await window.keyboard.press('ControlOrMeta+k')
    await window.getByTestId('palette-input').fill('Library')
    await window.locator('[data-testid="palette-option"][data-command="library"]').click()
    const library = window.getByTestId('library')
    await expect(library).toBeVisible()
    // The Evidence written is read by the watch of the Tickets: Library gets it as a change of the list. Every page is
    // shown, so the list holds every Result.
    const tiles = library.getByTestId('library-tile')
    await expect
      .poll(
        async () => {
          const older = library.getByRole('button', { name: 'Show older' })
          if ((await older.count()) > 0) await older.click()
          return (await tiles.count()) >= libraryFiles && (await older.count()) === 0
        },
        { timeout: ms(60_000), message: `Library shows the ${libraryFiles} Results written, every page` },
      )
      .toBe(true)
    // A click on «Show older» scrolled the list to it, near the end: the measure starts at the top, so the wheel goes
    // over the whole list both ways (a CI run of round 3 went 21 steps down and 117 up).
    await cdp.inWindow(`document.querySelector(${JSON.stringify(LIBRARY_LIST)}).scrollTop = 0`)
    await waitInWindow(cdp.inWindow, `document.querySelector(${JSON.stringify(LIBRARY_LIST)}).scrollTop === 0`, { pollMs: 100, timeoutMs: ms(10_000) })
    console.info(`[frames] library: ${await tiles.count()} tiles, ${await library.locator('img').count()} pictures and ${await library.locator('video').count()} clips in the DOM at the top`)
    // Inside the measure only commands of the window's DevTools session: no Playwright page action, whose trace snapshot
    // of the whole list would land in the measured frames (frame-budget.ts, wheelToEnds).
    let wheeled = { down: 0, up: 0 }
    // What the part allocates (worfy-polish ticket 229; frame-budget.ts, heapLine): the memory of each process before and
    // after it, read in main, with the swap and the memory pressure of the machine (pressureOnMac), and on a retry the
    // window's heap allocations sampled over its DevTools session. None is a check, nor a Playwright page action inside
    // the measure.
    console.info(memoryLine('before library', await app.evaluate(memoryInMain), pressureOnMac()))
    const sampling = profilesAttempt(test.info().retry)
      ? await cdp.session
          .send('HeapProfiler.enable')
          .then(() => cdp.session.send('HeapProfiler.startSampling'))
          .then(
            () => true,
            (error: unknown) => {
              console.info(`[frames] library heap: not sampled (${error instanceof Error ? error.message : String(error)})`)
              return false
            },
          )
      : false
    // How many pictures and clips mount as Library opens (worfy-polish ticket 230; frame-budget.ts, mountLine): counted
    // in the window, through its DevTools session, from just before the measure. Not a check.
    await cdp.inWindow<void>(callIn(startMountsInWindow, LIBRARY_LIST))
    await measurePart('library', async () => {
      wheeled = await wheelToEnds(cdp.send, LIBRARY_LIST, { stepPx: WHEEL_STEP_PX, everyMs: WHEEL_EVERY_MS, maxSteps: LIBRARY_MAX_STEPS })
    })
    console.info(mountLine('library', await cdp.inWindow<MountsTaken>(callIn(stopMountsInWindow))))
    if (sampling) {
      const heap = await cdp.session.send('HeapProfiler.stopSampling').then(
        ({ profile }) => profile.head as unknown as HeapNode,
        (error: unknown) => {
          console.info(`[frames] library heap: not read (${error instanceof Error ? error.message : String(error)})`)
          return null
        },
      )
      if (heap !== null) {
        writeFileSync(test.info().outputPath('renderer-library.heapprofile'), JSON.stringify({ head: heap }))
        console.info(heapLine('library', heap))
      }
    }
    console.info(memoryLine('after library', await app.evaluate(memoryInMain), pressureOnMac()))
    console.info(`[frames] library: wheeled ${wheeled.down} steps down and ${wheeled.up} up, ${WHEEL_STEP_PX} px every ${WHEEL_EVERY_MS} ms`)
    console.info(`[frames] library: ${await library.locator('img').count()} pictures and ${await library.locator('video').count()} clips in the DOM after the scroll`)
    // A short scroll back keeps the pictures near the view (KEEP_MARGIN of Library.tsx, against the list that scrolls):
    // the first tile's picture is the same element after the list went a few steps down and back; the tiles far from
    // the view hold none.
    const mounted = library.locator('[data-testid="result-picture"], [data-testid="result-clip"], [data-testid="result-drawn"], [data-testid="result-elsewhere"]')
    const first = tiles.first().locator('[data-testid^="result-"]').first()
    await expect(first).toBeVisible({ timeout: ms(10_000) })
    await first.evaluate((element) => element.setAttribute('data-frames-kept', ''))
    const before = await mounted.count()
    for (const deltaY of [WHEEL_STEP_PX, -WHEEL_STEP_PX]) await wheelBy(cdp.send, LIBRARY_LIST, { steps: SHORT_SCROLL_STEPS, deltaY, everyMs: WHEEL_EVERY_MS })
    await waitInWindow(cdp.inWindow, `document.querySelector(${JSON.stringify(LIBRARY_LIST)}).scrollTop === 0`, { pollMs: 100, timeoutMs: ms(10_000) })
    const after = await mounted.count()
    console.info(`[frames] library: ${before} pictures mounted before a short scroll of ${SHORT_SCROLL_STEPS * WHEEL_STEP_PX} px and back, ${after} after, ${await library.locator('img').count()} <img>; ${await tiles.count()} tiles`)
    expect(await library.locator('[data-frames-kept]').count(), 'the first tile keeps its picture over a short scroll back').toBe(1)
    expect(after, 'pictures mounted after a short scroll back').toBeGreaterThanOrEqual(before)
    expect(after, 'the tiles far from the view hold no picture').toBeLessThan(await tiles.count())

    // worfy-agent-turn ticket 11. The Orchestrator's first turn has ended: its deltas are counted now, the stream's watch
    // starts over for its next turn.
    const deltas = await window.evaluate(() => {
      const stream = (globalThis as unknown as StreamPage).__worfyStream!
      const counted = stream.deltas
      stream.deltas = 0
      stream.done = false
      return counted
    })
    // A second Session of the Workflow Project, running: one turn of 5638 calls that ended a minute ago.
    const big = writeBigTurn(user.claudeHome, { sessionId: BIG_SESSION, projectRoot: user.workflow.root, end: Date.now() - 60_000 })
    const bigClaude = spawn('sleep', ['600'], { stdio: 'ignore' })
    processes.push(bigClaude)
    writeFileSync(
      join(user.claudeHome, 'sessions', `${bigClaude.pid}.json`),
      JSON.stringify({ pid: bigClaude.pid, sessionId: BIG_SESSION, cwd: user.workflow.root, kind: 'interactive', entrypoint: 'cli', status: 'busy', version: '2.1.332', name: 'big turn' }),
    )
    console.info(`[frames] big turn: ${big.calls} calls, ${big.ownCalls} of the Session, ${big.agentIds.length} Subagents, ${(big.subagentBytes / 1024 / 1024).toFixed(1)} MB of Subagent files`)

    // e. The Orchestrator's next turn in its Session view's Sequence, live: five background Subagents at work. Library
    // is a modal dialog over the window (Library.tsx): while it is open the View buttons behind it are out of reach, so
    // it is closed first, by its own Close, as a person leaves it.
    await library.locator('.w-library__head').getByRole('button', { name: 'Close', exact: true }).click()
    await expect(library).toHaveCount(0)
    await showView(window, 'Session')
    const liveView = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(liveView).toBeVisible()
    await liveView.getByTestId('session-mode').getByRole('button', { name: 'Sequence' }).click()
    const liveSequence = liveView.getByTestId('sequence-view')
    await expect(liveSequence).toBeVisible()
    await invokeIn(window, 'agent.send', { sessionId: orchestrator, text: 'stream the live turn' }).then((sent) => expect(sent.ok, `the second message: ${sent.error ?? ''}`).toBe(true))
    await expect(liveSequence.locator('[data-testid="sequence-lane"][data-lane^="sub:"]')).toHaveCount(FRAMES_LIVE_SUBAGENTS.length, { timeout: ms(30_000) })
    await expect.poll(() => liveSequence.getByTestId('sequence-status-row').count(), { timeout: ms(30_000), message: 'a status line for each Subagent at work' }).toBeGreaterThanOrEqual(FRAMES_LIVE_SUBAGENTS.length)
    const liveRows = liveSequence.locator('[data-testid^="sequence-row-"]')
    const rowsBefore = await liveRows.count()
    await measurePart('live-turn', () => delay(PART_MS), LIVE_RELEASE)
    // The live turn grew while it was measured: its Subagents' steps came as rows.
    expect(await liveRows.count(), 'the rows of the live turn').toBeGreaterThan(rowsBefore)

    // f. The Day of Work track, live, while the Sessions run, until the Orchestrator's live turn ends.
    await viewButton(window, 'history').click()
    await window.getByRole('button', { name: 'Work track' }).click()
    await window.locator('[role="group"][aria-label="Period"]').getByRole('button', { name: 'Day' }).click()
    await expect(window.getByTestId('work-track-now')).toBeVisible({ timeout: ms(30_000) })
    // A Session's lane comes of its transcript's turns, or of a wait or an error in worfy's journal of its states
    // (src/shared/work-track/lanes.ts, lanesBySession). The Orchestrator on the fake agent writes no transcript and here
    // neither waits nor fails, so it has no lane; the heavy Session's work is of the fixture's day, not today. Today's
    // Session lane is the big turn's, which ended a minute ago: its lane id is the Session's id, whatever it is named.
    await expect(window.locator(`[data-testid="work-track-lane"][data-lane-id="session:${BIG_SESSION}"]`)).toBeVisible({ timeout: ms(30_000) })
    console.info(`[frames] work track: ${await window.getByTestId('work-track-lane').count()} lanes, ${await window.getByTestId('work-track-span').count()} spans on today's Day`)
    await measurePart(
      'work-track',
      async () => {
        await waitInWindow(cdp.inWindow, 'globalThis.__worfyStream?.done === true', { pollMs: 100, timeoutMs: ms(120_000) })
      },
      LIVE_RELEASE,
    )
    const liveDeltas = await window.evaluate(() => (globalThis as unknown as StreamPage).__worfyStream?.deltas ?? 0)

    // g. The big Session's view: its Sequence opened inside the measure — the worker reads the turn, the window draws
    // its 5638 calls — then wheeled to the end and back.
    await showView(window, 'Canvas')
    await window.keyboard.press('ControlOrMeta+k')
    await window.getByTestId('palette-input').fill(BIG_SESSION)
    await window.locator(`[data-testid="palette-option"][data-command="node:session:${BIG_SESSION}"]`).click()
    const bigNode = window.locator(`[data-testid="session-node"][data-session-id="${BIG_SESSION}"]`)
    await expect(bigNode).toBeVisible({ timeout: ms(30_000) })
    await bigNode.getByTestId('session-node-title').dblclick()
    const bigView = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(bigView).toHaveAttribute('data-session-id', BIG_SESSION)
    await expect(bigView.getByTestId('session-mode')).toBeVisible({ timeout: ms(30_000) })
    let bigWheeled = { down: 0, up: 0 }
    const openSequence = `document.querySelector('.w-shell__view[data-view="session"] [data-testid="session-mode-sequence"]').click()`
    const firstRow = `document.querySelector(${JSON.stringify(`${SEQUENCE_SCROLL} [data-testid^="sequence-row-"]`)}) !== null`
    await measurePart(
      'sequence',
      async () => {
        await cdp.inWindow(openSequence)
        await waitInWindow(cdp.inWindow, firstRow, { pollMs: 50, timeoutMs: ms(60_000) })
        bigWheeled = await wheelToEnds(cdp.send, SEQUENCE_SCROLL, { stepPx: SEQUENCE_WHEEL_STEP_PX, everyMs: WHEEL_EVERY_MS, maxSteps: SEQUENCE_MAX_STEPS })
      },
      LIVE_RELEASE,
    )
    console.info(`[frames] sequence: wheeled ${bigWheeled.down} steps down and ${bigWheeled.up} up, ${SEQUENCE_WHEEL_STEP_PX} px every ${WHEEL_EVERY_MS} ms`)
    // The whole turn is in the view: its 60 Subagents' lanes, a row for each of its calls, and its last call at the end.
    const bigSequence = bigView.getByTestId('sequence-view')
    await expect(bigSequence.getByTestId('sequence-picker-label')).toHaveText(/^Prompt 1 of 1 · \d+ turns$/u)
    await expect(bigSequence.locator('[data-testid="sequence-lane"][data-lane^="sub:"]')).toHaveCount(BIG_TURN.subagents)
    expect(await cdp.inWindow<number>(`document.querySelector(${JSON.stringify(SEQUENCE_SCROLL)}).scrollHeight`), 'the height of the turn').toBeGreaterThan(BIG_TURN.calls * 20)
    await cdp.inWindow(`(() => { const list = document.querySelector(${JSON.stringify(SEQUENCE_SCROLL)}); list.scrollTop = list.scrollHeight })()`)
    await expect(bigSequence.getByTestId(`sequence-row-${big.lastCallId}`)).toBeAttached({ timeout: ms(10_000) })

    // The budget judges every part but the report-only ones (REPORT_ONLY_PARTS: `library`, by the owner's decision of
    // 2026-12-06, variant a; `ticket`, by the owner's decision of 2026-12-08: single no-script stalls of the CI Mac runner,
    // worfy-polish ticket 214), both coming back to the judge with worfy-polish ticket 230; `live-turn`, `work-track` and
    // `sequence`, by the owner's decision of 2026-12-12 (worfy-polish ticket 236). Their lines above still print.
    const judged = checkedParts(parts)
    for (const part of parts.filter((each) => !judged.includes(each))) console.info(reportOnlyLine(part.name))
    const intervals = judged.flatMap((part) => part.intervals)
    const durationMs = judged.reduce((sum, part) => sum + part.durationMs, 0)
    const written = await writer.stop()
    writer = undefined

    console.info(`[frames] streamed ${deltas} deltas of the Orchestrator's first turn and ${liveDeltas} of its live turn; the fixture's writer appended ${written.records} records`)
    // The text deltas of a turn may reach the renderer merged; at least one in ten must have come on its own.
    expect(deltas, 'text deltas the renderer received while it streamed').toBeGreaterThanOrEqual(STREAM_DELTAS / 10)
    expect(liveDeltas, 'text deltas of the live turn the renderer received').toBeGreaterThanOrEqual(STREAM_DELTAS / 10)

    const stats = frameStats(intervals)
    console.info(frameLine(FRAMES_SCENARIO, stats, durationMs))
    // What came in each slow frame. The watchdog writes a block at its next tick: one tick more, and its log has them all.
    const { events, longFrames } = await window.evaluate(seenInWindow)
    const sent = await measured.evaluate(sentInMain)
    const { samples: cpu, gpu } = await app.evaluate(cpuInMain)
    const profiled = stopProfile === undefined ? null : await stopProfile()
    // The whole profile goes with the test's output (CI keeps it with a failed run): the lines name five functions of
    // a slow frame, DevTools (Performance, Load profile) opens all of it. Epoch of its start: the line below.
    if (profiled !== null) {
      writeFileSync(test.info().outputPath('renderer.cpuprofile'), JSON.stringify(profiled.profile))
      console.info(`[frames] js profile: renderer.cpuprofile in the test's output, started at ${new Date(profiled.startAt).toISOString()}`)
    }
    console.info(gpuStatusLine(gpu))
    const seen = { events: [...events, ...sent], longFrames, cpu, ...(profiled === null ? {} : { js: { ...profiled, ownCode: rendererCode, source: sourceReader(readLoaded) } }) }
    await delay(WATCHDOG_TICK_MS + 100)
    const slow = parts.flatMap((part) => part.slow.map((frame) => ({ part: part.name, ...frame })))
    const traced = tracing ? { traces: await tracesOf(traces) } : {}
    for (const line of slowFrameLines(slow, { ...seen, ...traced, mainBlocks: await mainBlocks(user.dataDir) })) console.info(line)
    const known = (await readKnown(FRAMES_KNOWN_DIR)).get(FRAMES_SCENARIO) ?? null
    const verdict = judgeFrames(FRAMES_SCENARIO, stats, known, { checkFrame: noise.checkFrame, onTimeMs: onTime, speedMs })
    for (const note of verdict.notes) console.info(`[frames] ${note}`)
    console.info(`[frames] summary (machine speed ${speedMs} ms, refresh ${refreshMs.toFixed(1)} ms, ${noise.checkFrame ? 'p99 checked' : '200 ms only'}): empty p99 ${empty.map((each) => each.p99Ms).join(', ')}; streaming p95 ${stats.p95Ms}, p99 ${stats.p99Ms}, max ${stats.maxMs}`)
    if (!verdict.ok) console.info(`[frames] to record as known: ${JSON.stringify({ scenario: FRAMES_SCENARIO, ticket: '06', maxMs: stats.maxMs, p99Ms: stats.p99Ms, speedMs })}`)
    test.info().annotations.push({ type: 'measure', description: `${FRAMES_SCENARIO}: p95 ${stats.p95Ms} ms, p99 ${stats.p99Ms} ms, max ${stats.maxMs} ms` })
    expect(verdict.failures, 'the frame budget while a Session streams').toEqual([])
  } finally {
    await stopReleases?.().catch(() => undefined)
    await stopProfile?.().catch(() => undefined)
    await writer?.stop()
    await launched.close()
  }
})
