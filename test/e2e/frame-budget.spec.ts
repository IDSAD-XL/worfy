import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { machineSpeedMs, medianOf, readKnown } from '../contract/perf/budget'
import { startStreaming, writeHeavyUser, type Streaming } from '../contract/perf/heavy-user'
import { FRAMES_KNOWN_DIR, FRAMES_SCENARIO, frameBudgetMode, frameLine, frameNoiseDecision, frameStats, judgeFrames, NOISE_WINDOWS, onTimeMs, RECORDED_FRAME_NOISE, streamingScript, type FrameStats } from './frame-budget'
import { canvasReady, launchApp } from './helpers'
import { ms } from '../time-scale'

// The renderer's frame budget while a Session streams (worfy-perf ticket 02; spec, Seam 2), against the
// built app. Two launches:
//   1. the empty Canvas: a Project with nothing in it, measured NOISE_WINDOWS times without streaming.
//      It gives the refresh of the display (the median frame) and the CI noise decision: whether the
//      runner holds a frame on time at all (frameNoiseDecision);
//   2. the heavy user: the Workflow Project of the heavy-user fixture (test/contract/perf/heavy-user.ts)
//      open on the Canvas, with its Session of about 142 MB and its tree of 1700 Subagents, five of them
//      running, and the fixture's writer appending to them; the Orchestrator on the fake agent streams
//      an answer of STREAM_DELTAS text deltas, one every RELEASE_EVERY_MS.
// A frame is the interval between two requestAnimationFrame callbacks of the window while it streams.
// The test prints p95, p99 and the longest frame of each run, and judges the streaming run by
// test/e2e/frame-budget.ts: no frame over 200 ms and, when the noise decision checks it, p99 within one
// refresh of the display (16 ms budget); a known violation in test/perf/known/frames/ moves the limit
// to its saved numbers plus the noise margin.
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
const WINDOW_SIZE = { width: 1400, height: 900 }

const FULL = frameBudgetMode(process.env) === 'full'

test.skip(process.platform !== 'darwin' && !FULL, 'the frame budget is measured on macOS (the macos-e2e runner); pnpm test:frames measures it anywhere')

type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown; error?: string }>; on(channel: string, listener: (payload: unknown) => void): void }
type FramesPage = { requestAnimationFrame(callback: (now: number) => void): number; __worfyFrames?: { intervals: number[]; on: boolean } }
type StreamPage = { worfy: Bridge; __worfyStream?: { sessionId: string; deltas: number; done: boolean } }
type ReleaseMain = { worfyFakeRelease?: (name: string) => void; __worfyFramesRelease?: ReturnType<typeof setInterval> }

const processes: ChildProcess[] = []
const scratches: string[] = []

test.afterEach(async () => {
  for (const child of processes.splice(0)) child.kill('SIGTERM')
  await Promise.all(scratches.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })))
})

const delay = (msecs: number): Promise<void> => new Promise((done) => setTimeout(done, msecs))

/** The intervals between the window's animation frames while `during` runs, and how long it ran. */
async function recordFrames(window: Page, during: () => Promise<void>): Promise<{ intervals: number[]; durationMs: number }> {
  await window.evaluate(() => {
    const page = globalThis as unknown as FramesPage
    const state = { intervals: [] as number[], on: true }
    page.__worfyFrames = state
    let last: number | undefined
    const tick = (now: number): void => {
      if (!state.on) return
      if (last !== undefined) state.intervals.push(now - last)
      last = now
      page.requestAnimationFrame(tick)
    }
    page.requestAnimationFrame(tick)
  })
  const started = Date.now()
  const stop = (): Promise<number[]> =>
    window.evaluate(() => {
      const state = (globalThis as unknown as FramesPage).__worfyFrames
      if (state === undefined) return []
      state.on = false
      return state.intervals
    })
  try {
    await during()
  } catch (error) {
    // Stopped also when `during` failed, so no rAF loop outlives the measure.
    await stop().catch(() => undefined)
    throw error
  }
  const intervals = await stop()
  return { intervals, durationMs: Date.now() - started }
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
  const noise = frameNoiseDecision(RECORDED_FRAME_NOISE?.checksFrame ?? null, empty.map((stats) => stats.p99Ms), onTime, FULL ? 'full' : undefined)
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
  dataFolder(user.dataDir, user.projects.map((project) => project.root), 0.45)
  const scripts = join(root, 'agent-scripts')
  mkdirSync(scripts)
  writeFileSync(join(scripts, `${SCRIPT}.jsonl`), streamingScript(STREAM_DELTAS, RELEASE))

  const launched = await launchApp({ env: { WORFY_DATA_DIR: user.dataDir, WORFY_CLAUDE_HOME: user.claudeHome, WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: SCRIPT } })
  let writer: Streaming | undefined
  let stopReleases: (() => Promise<void>) | undefined
  try {
    const { app, window } = launched
    await canvasReady(launched, { size: WINDOW_SIZE, visible: [window.getByTestId('orchestrator-node')], timeout: ms(60_000) })
    await window.locator(`[data-testid="session-node"][data-session-id="${user.session.id}"]`).waitFor({ state: 'visible', timeout: ms(120_000) })
    await window.locator('[data-testid="subagent-node"][data-status="running"]').first().waitFor({ state: 'visible', timeout: ms(120_000) })
    const orchestrator = await orchestratorOf(window)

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

    writer = startStreaming(user)
    const { intervals, durationMs } = await recordFrames(window, async () => {
      await window.evaluate(async (sessionId) => {
        const sent = await (globalThis as unknown as StreamPage).worfy.invoke('agent.send', { sessionId, text: 'stream an answer' })
        if (!sent.ok) throw new Error(sent.error)
      }, orchestrator)
      stopReleases = await releaseDeltas(app)
      await window.waitForFunction(() => (globalThis as unknown as StreamPage).__worfyStream?.done === true, undefined, { polling: 100, timeout: ms(120_000) })
    })
    await stopReleases?.()
    stopReleases = undefined
    const written = await writer.stop()
    writer = undefined

    const deltas = await window.evaluate(() => (globalThis as unknown as StreamPage).__worfyStream?.deltas ?? 0)
    console.info(`[frames] streamed ${deltas} deltas of the Orchestrator; the fixture's writer appended ${written.records} records`)
    // The text deltas of a turn may reach the renderer merged; at least one in ten must have come on its own.
    expect(deltas, 'text deltas the renderer received while it streamed').toBeGreaterThanOrEqual(STREAM_DELTAS / 10)

    const stats = frameStats(intervals)
    console.info(frameLine(FRAMES_SCENARIO, stats, durationMs))
    const known = (await readKnown(FRAMES_KNOWN_DIR)).get(FRAMES_SCENARIO) ?? null
    const verdict = judgeFrames(FRAMES_SCENARIO, stats, known, { checkFrame: noise.checkFrame, onTimeMs: onTime, speedMs })
    for (const note of verdict.notes) console.info(`[frames] ${note}`)
    console.info(`[frames] summary (machine speed ${speedMs} ms, refresh ${refreshMs.toFixed(1)} ms, ${noise.checkFrame ? 'p99 checked' : '200 ms only'}): empty p99 ${empty.map((each) => each.p99Ms).join(', ')}; streaming p95 ${stats.p95Ms}, p99 ${stats.p99Ms}, max ${stats.maxMs}`)
    if (!verdict.ok) console.info(`[frames] to record as known: ${JSON.stringify({ scenario: FRAMES_SCENARIO, ticket: '06', maxMs: stats.maxMs, p99Ms: stats.p99Ms, speedMs })}`)
    test.info().annotations.push({ type: 'measure', description: `${FRAMES_SCENARIO}: p95 ${stats.p95Ms} ms, p99 ${stats.p99Ms} ms, max ${stats.maxMs} ms` })
    expect(verdict.failures, 'the frame budget while a Session streams').toEqual([])
  } finally {
    await stopReleases?.().catch(() => undefined)
    await writer?.stop()
    await launched.close()
  }
})
