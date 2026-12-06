import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, chmodSync, copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type CDPSession, type ElectronApplication, type Page } from '@playwright/test'
import { blockLogFiles, parseBlockLine, WATCHDOG_TICK_MS } from '../../src/main/perf/watchdog'
import { machineSpeedMs, medianOf, readKnown } from '../contract/perf/budget'
import { startStreaming, writeHeavyUser, type HeavyUser, type Streaming } from '../contract/perf/heavy-user'
import { catScript } from '../harness-node'
import {
  CPU_SAMPLE_MS,
  cpuInMain,
  FRAMES_KNOWN_DIR,
  FRAMES_SCENARIO,
  FRAMES_SUBAGENTS,
  frameBudgetMode,
  frameLine,
  frameNoiseDecision,
  frameStats,
  gpuStatusLine,
  judgeFrames,
  LIBRARY_RESULTS,
  libraryEvidence,
  libraryPictureHeight,
  librarySection,
  NOISE_WINDOWS,
  noisePng,
  onTimeMs,
  PROFILE_SAMPLE_US,
  profilesAttempt,
  RECORDED_FRAME_NOISE,
  rendererCode,
  sentInMain,
  seenInWindow,
  SLOW_FRAME_MS,
  slowFrameLines,
  sourceReader,
  streamingScript,
  watchCpuInMain,
  watchInWindow,
  watchSentInMain,
  WHEEL_EVERY_MS,
  WHEEL_STEP_PX,
  type FrameStats,
  type MainBlock,
  type ProfileSeen,
  type SlowFrame,
} from './frame-budget'
import { canvasReady, launchApp, repoRoot } from './helpers'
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
//      measure what they always measured — every page shown («Show older»), scrolled by the wheel at a steady pace to
//      the end and back. The answer has ended by then: the part measures Library alone.
// The parts are judged together, as one run, by the same budget.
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
// (jsIn). The first attempt runs without it (profilesAttempt): its sampling cost is not measured.
//
// It runs on macOS, where CI measured the budget: on the macos-e2e runner and under `pnpm test:frames`
// (frameBudgetMode), which checks the 16 ms part on any machine.

const SEED = 2
/** The text deltas of the streamed answer and the pace of them: about 8 s of streaming. */
const STREAM_DELTAS = 400
const RELEASE_EVERY_MS = 20
const RELEASE = 'frames'
const SCRIPT = 'frames-stream'
/** How long each run of the empty Canvas is measured. */
const EMPTY_WINDOW_MS = 2_000
/** How long the first two parts of the streaming run are measured; the third lasts until the answer ends. */
const PART_MS = 4_000
const WINDOW_SIZE = { width: 1400, height: 900 }

const FULL = frameBudgetMode(process.env) === 'full'

test.skip(process.platform !== 'darwin' && !FULL, 'the frame budget is measured on macOS (the macos-e2e runner); pnpm test:frames measures it anywhere')

type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown; error?: string }>; on(channel: string, listener: (payload: unknown) => void): void }
type FramesPage = {
  requestAnimationFrame(callback: (now: number) => void): number
  performance: { timeOrigin: number; now(): number }
  __worfyFrames?: { intervals: number[]; slow: Omit<SlowFrame, 'part'>[]; on: boolean }
}
type StreamPage = { worfy: Bridge; __worfyStream?: { sessionId: string; deltas: number; done: boolean } }
type ReleaseMain = { worfyFakeRelease?: (name: string) => void; __worfyFramesRelease?: ReturnType<typeof setInterval> }

const processes: ChildProcess[] = []
const scratches: string[] = []

test.afterEach(async () => {
  for (const child of processes.splice(0)) child.kill('SIGTERM')
  await Promise.all(scratches.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })))
})

const delay = (msecs: number): Promise<void> => new Promise((done) => setTimeout(done, msecs))

/**
 * The intervals between the window's animation frames while `during` runs, how long it ran, and the frames from
 * SLOW_FRAME_MS on with their epoch times.
 */
async function recordFrames(window: Page, during: () => Promise<void>): Promise<{ intervals: number[]; slow: Omit<SlowFrame, 'part'>[]; durationMs: number }> {
  await window.evaluate((slowMs) => {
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
  }, SLOW_FRAME_MS)
  const started = Date.now()
  const stop = (): Promise<{ intervals: number[]; slow: Omit<SlowFrame, 'part'>[] }> =>
    window.evaluate(() => {
      const state = (globalThis as unknown as FramesPage).__worfyFrames
      if (state === undefined) return { intervals: [], slow: [] }
      state.on = false
      return { intervals: state.intervals, slow: state.slow }
    })
  try {
    await during()
  } catch (error) {
    // Stopped also when `during` failed, so no rAF loop outlives the measure.
    await stop().catch(() => undefined)
    throw error
  }
  const { intervals, slow } = await stop()
  return { intervals, slow, durationMs: Date.now() - started }
}


/** main's blocks over 200 ms in the data folder's watchdog log (worfy-perf ticket 03); none when there is no log. */
async function mainBlocks(dataDir: string): Promise<MainBlock[]> {
  const texts = await Promise.all(blockLogFiles(join(dataDir, 'diagnostics')).map((file) => readFile(file, 'utf8').catch(() => '')))
  return texts
    .join('\n')
    .split('\n')
    .map(parseBlockLine)
    .filter((block) => block !== null)
}

/** The epoch time in the window now, in milliseconds. */
const epochIn = (window: Page): Promise<number> => window.evaluate(() => performance.timeOrigin + performance.now())

/**
 * Starts a CPU profile of the window's JavaScript thread (Chrome DevTools Protocol, Profiler domain; frame-budget.ts,
 * jsIn) and returns its stop, which answers the profile with the epoch time of its start; null where the window has no
 * DevTools session or the profile failed: the slow frames are told without it. The profile's own clock is not the
 * epoch: its start is put between the window's time just before and just after `Profiler.start`.
 */
async function profileWindow(window: Page): Promise<() => Promise<Omit<ProfileSeen, 'ownCode' | 'source'> | null>> {
  let cdp: CDPSession | undefined
  let started = false
  try {
    cdp = await window.context().newCDPSession(window)
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: PROFILE_SAMPLE_US })
    const before = await epochIn(window)
    await cdp.send('Profiler.start')
    started = true
    const after = await epochIn(window)
    const session = cdp
    console.info(`[frames] js profile: sampled every ${PROFILE_SAMPLE_US / 1000} ms, its start known within ±${Math.ceil((after - before) / 2)} ms`)
    let stopped = false
    return async () => {
      if (stopped) return null
      stopped = true
      try {
        const { profile } = await session.send('Profiler.stop')
        return { profile, startAt: (before + after) / 2 }
      } catch (error) {
        console.info(`[frames] js profile: not recorded (${error instanceof Error ? error.message : String(error)})`)
        return null
      } finally {
        await session.detach().catch(() => undefined)
      }
    }
  } catch (error) {
    console.info(`[frames] js profile: not recorded (${error instanceof Error ? error.message : String(error)})`)
    // A profile that started runs on until stopped: it would sample the rest of the test.
    if (started) await cdp?.send('Profiler.stop').catch(() => undefined)
    await cdp?.detach().catch(() => undefined)
    return () => Promise.resolve(null)
  }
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

/** Releases the script's deltas from main at the pace of a streaming answer; returns the stop. */
async function releaseDeltas(app: ElectronApplication): Promise<() => Promise<void>> {
  await app.evaluate((_, input) => {
    const main = globalThis as unknown as ReleaseMain
    main.__worfyFramesRelease = setInterval(() => main.worfyFakeRelease?.(input.name), input.every)
  }, { name: RELEASE, every: RELEASE_EVERY_MS })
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

/**
 * Scrolls Library's list by the wheel at a steady pace, WHEEL_STEP_PX every WHEEL_EVERY_MS, to its end and back to its
 * top. The pointer stands over the list, as a person's would.
 */
async function scrollLibrary(window: Page): Promise<void> {
  const list = window.getByTestId('library').locator('.w-library__body')
  const box = await list.boundingBox()
  if (box === null) throw new Error('Library shows no list to scroll')
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (const direction of [1, -1]) {
    let steps = 0
    for (;;) {
      const { top, end } = await list.evaluate((element) => ({ top: element.scrollTop, end: element.scrollHeight - element.clientHeight }))
      if (direction > 0 ? top >= end - 1 : top <= 0) break
      // A list that does not move under the wheel would scroll forever.
      if (++steps > 2000) throw new Error(`Library's list stopped at ${top} of ${end} px`)
      await window.mouse.wheel(0, direction * WHEEL_STEP_PX)
      await delay(WHEEL_EVERY_MS)
    }
    console.info(`[frames] library: scrolled ${direction > 0 ? 'down' : 'up'} in ${steps} steps of ${WHEEL_STEP_PX} px`)
  }
}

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
      for (let run = 1; run <= NOISE_WINDOWS; run++) {
        const { intervals, durationMs } = await recordFrames(launched.window, () => delay(EMPTY_WINDOW_MS))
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
  writeFileSync(join(scripts, `${SCRIPT}.jsonl`), streamingScript(STREAM_DELTAS, RELEASE))

  const launched = await launchApp({ env: { WORFY_DATA_DIR: user.dataDir, WORFY_CLAUDE_HOME: user.claudeHome, WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: SCRIPT } })
  let writer: Streaming | undefined
  let stopReleases: (() => Promise<void>) | undefined
  let stopProfile: Awaited<ReturnType<typeof profileWindow>> | undefined
  try {
    const { app, window } = launched
    await canvasReady(launched, { size: WINDOW_SIZE, visible: [window.getByTestId('orchestrator-node')], timeout: ms(60_000) })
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
    if (profilesAttempt(test.info().retry)) stopProfile = await profileWindow(window)
    else console.info('[frames] js profile: not on the first attempt; a retry records it')

    writer = startStreaming(user)
    const parts: { name: string; intervals: number[]; slow: Omit<SlowFrame, 'part'>[]; durationMs: number }[] = []
    /** One part of the streaming run: the releases go on while `during` runs and stop after it, out of the measure. */
    const measurePart = async (name: string, during: () => Promise<void>): Promise<void> => {
      const part = await recordFrames(window, async () => {
        stopReleases = await releaseDeltas(app)
        await during()
      })
      await stopReleases?.()
      stopReleases = undefined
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
      await window.waitForFunction(() => (globalThis as unknown as StreamPage).__worfyStream?.done === true, undefined, { polling: 100, timeout: ms(120_000) })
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
    console.info(`[frames] library: ${await tiles.count()} tiles, ${await library.locator('img').count()} pictures and ${await library.locator('video').count()} clips in the DOM at the top`)
    await measurePart('library', () => scrollLibrary(window))
    console.info(`[frames] library: ${await library.locator('img').count()} pictures and ${await library.locator('video').count()} clips in the DOM after the scroll`)
    // A short scroll back keeps the pictures near the view (KEEP_MARGIN of Library.tsx, against the list that scrolls):
    // the first tile's picture is the same element after the list went a few steps down and back; the tiles far from
    // the view hold none.
    const mounted = library.locator('[data-testid="result-picture"], [data-testid="result-clip"], [data-testid="result-drawn"], [data-testid="result-elsewhere"]')
    const first = tiles.first().locator('[data-testid^="result-"]').first()
    await expect(first).toBeVisible({ timeout: ms(10_000) })
    await first.evaluate((element) => element.setAttribute('data-frames-kept', ''))
    const before = await mounted.count()
    const list = library.locator('.w-library__body')
    for (const direction of [1, -1]) {
      for (let step = 0; step < SHORT_SCROLL_STEPS; step++) {
        await window.mouse.wheel(0, direction * WHEEL_STEP_PX)
        await delay(WHEEL_EVERY_MS)
      }
    }
    await expect.poll(() => list.evaluate((element) => element.scrollTop), { timeout: ms(10_000), message: 'the list is back at its top' }).toBe(0)
    const after = await mounted.count()
    console.info(`[frames] library: ${before} pictures mounted before a short scroll of ${SHORT_SCROLL_STEPS * WHEEL_STEP_PX} px and back, ${after} after, ${await library.locator('img').count()} <img>; ${await tiles.count()} tiles`)
    expect(await library.locator('[data-frames-kept]').count(), 'the first tile keeps its picture over a short scroll back').toBe(1)
    expect(after, 'pictures mounted after a short scroll back').toBeGreaterThanOrEqual(before)
    expect(after, 'the tiles far from the view hold no picture').toBeLessThan(await tiles.count())
    const intervals = parts.flatMap((part) => part.intervals)
    const durationMs = parts.reduce((sum, part) => sum + part.durationMs, 0)
    const written = await writer.stop()
    writer = undefined

    const deltas = await window.evaluate(() => (globalThis as unknown as StreamPage).__worfyStream?.deltas ?? 0)
    console.info(`[frames] streamed ${deltas} deltas of the Orchestrator; the fixture's writer appended ${written.records} records`)
    // The text deltas of a turn may reach the renderer merged; at least one in ten must have come on its own.
    expect(deltas, 'text deltas the renderer received while it streamed').toBeGreaterThanOrEqual(STREAM_DELTAS / 10)

    const stats = frameStats(intervals)
    console.info(frameLine(FRAMES_SCENARIO, stats, durationMs))
    // What came in each slow frame. The watchdog writes a block at its next tick: one tick more, and its log has them all.
    const { events, longFrames } = await window.evaluate(seenInWindow)
    const sent = await measured.evaluate(sentInMain)
    const { samples: cpu, gpu } = await app.evaluate(cpuInMain)
    const profiled = stopProfile === undefined ? null : await stopProfile()
    console.info(gpuStatusLine(gpu))
    const seen = { events: [...events, ...sent], longFrames, cpu, ...(profiled === null ? {} : { js: { ...profiled, ownCode: rendererCode, source: sourceReader(readLoaded) } }) }
    await delay(WATCHDOG_TICK_MS + 100)
    const slow = parts.flatMap((part) => part.slow.map((frame) => ({ part: part.name, ...frame })))
    for (const line of slowFrameLines(slow, { ...seen, mainBlocks: await mainBlocks(user.dataDir) })) console.info(line)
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
