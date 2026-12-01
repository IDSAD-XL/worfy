// The main-thread budget test of worfy-perf (ticket 01; spec, Seam 1): main's services run on the
// heavy-user fixture (test/contract/perf/heavy-user.ts) as the app drives them — their polls, compressed —
// while a writer streams records into the heavy Session, and the meter (test/contract/perf/budget.ts) takes
// the main-thread blocks. One scenario per source of load the spec names, plus all of them at once.
// Each prints its p99 and longest block. The file is the vitest project `budget`, which runs after
// every other project of a run (vitest.config.ts); its scenarios run on Linux in CI and under
// `pnpm test:perf` (RUNS_SCENARIOS below).
//
// The verdict: p99 ≤ 50 ms and no block over 200 ms (owner's answer Q2). The 50 ms part is checked
// only when the empty scenario's p99 stays at 25 ms or less in each of its five runs (the CI noise
// rule), or always under `pnpm test:perf` (budgetMode). A scenario that breaks the
// budget today has a file in test/perf/known/ with its numbers and the Ticket that fixes it; it is
// red only when a number grew past the saved one (scaled to this machine's speed) by more than the
// noise margin.
//
// Everything runs in the fixture's folders: HOME, CLAUDE_CONFIG_DIR and WORFY_CLAUDE_HOME are the
// fixture's, and the last test checks that nothing was written into its Projects or its Claude home
// (ADR 0005). git, ps, epic-status and gh are stand-ins wherever a service takes one.
import { lstat, mkdir, mkdtemp, readdir, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { BindingSignalReader } from '../../src/main/claude-home/binding-signals'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { SubagentReader } from '../../src/main/claude-home/subagents'
import { DocsWatcher } from '../../src/main/docs/watch'
import { FlightRecorder, type RunProfile } from '../../src/main/flight-recorder/service'
import { archiveRegistry, AutoArchiver, sessionBindings } from '../../src/main/layout/archive'
import { LayoutStore } from '../../src/main/layout/store'
import { canvasBindings, LedgerService } from '../../src/main/usage/service'
import { LiveUsage } from '../../src/main/usage/live'
import { fullLayout } from '../../src/main/workflow/folder'
import { readWorkflow } from '../../src/main/workflow/reader'
import { StageReader, type StageSources } from '../../src/main/workflow/stages'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { bindingWorkflowOf } from '../../src/shared/binding/resolve'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { block, budgetMode, checksP99, judge, machineSpeedMs, measureBlocks, medianOf, noiseDecision, NOISE_RUNS, readKnown, RECORDED_NOISE, reportLine, SPEED_SCALE, speedScale, type Blocks, type KnownViolation, type NoiseDecision } from './perf/budget'
import { HEAVY_NOW, startStreaming, writeHeavyUser, type HeavyUser } from './perf/heavy-user'
import { removeTestTree } from '../remove'

/** The fixture's size: 1 is the heavy user of the spec; a slower machine may ask for less with WORFY_PERF_SCALE. */
const SCALE = Number(process.env.WORFY_PERF_SCALE ?? '1')
/** How long a scenario polls after its first call, ms: the app's 2–10 s polls run ten times as often for it. */
const POLL_FOR_MS = 1500
/** How long one run of the empty scenario waits, ms. */
const EMPTY_MS = 600

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Calls `call` every `periodMs` (from the start of one call to the next) for `forMs`, and at least `least` times. */
async function poll(periodMs: number, forMs: number, call: () => Promise<unknown>, least = 3): Promise<void> {
  const end = performance.now() + forMs
  for (let n = 0; n < least || performance.now() < end; n++) {
    const started = performance.now()
    await call()
    const left = periodMs - (performance.now() - started)
    if (left > 0) await delay(left)
  }
}

let base: string
let user: HeavyUser
let known: Map<string, KnownViolation>
let speedMs: number
/** The noise decision of this run (the noise test); a scenario run alone takes the recorded one. */
let decision: NoiseDecision | undefined
const checkP99 = (): boolean => (decision ?? noiseDecision(RECORDED_NOISE.checksP99, [], budgetMode(process.env))).checkP99
/** Each scenario's blocks, for the summary line at the end. */
const results = new Map<string, Blocks>()
/** Files of the fixture a writer of the test itself changes: the streamed transcripts and the noise of docs watch. */
let streamed: Set<string>
let before: Map<string, string>

/** Every file and folder under the fixture's Projects and Claude home, with its size and mtime; the test's own writes left out. */
async function snapshot(): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      // A noise folder is left out whole: walk() never enters it.
      if (streamed.has(path) || NOISE_DIRS.some((noise) => path === join(noiseRoot(), noise))) continue
      const stats = await lstat(path)
      if (entry.isDirectory()) {
        out.set(relative(base, path), 'dir')
        await walk(path)
      } else {
        out.set(relative(base, path), `${stats.size} ${stats.mtimeMs}`)
      }
    }
  }
  await walk(user.claudeHome)
  await walk(join(base, 'repos'))
  return out
}

/** The Project whose node_modules, .git and out the docs watch scenario fills, as `pnpm install` and a build do. */
const noiseRoot = (): string => user.workflow.root
const NOISE_DIRS = ['node_modules', '.git', 'out']

const transcriptPath = (sessionId: string): string | null => {
  for (const project of user.projects) if (project.sessions.includes(sessionId)) return join(project.transcripts, `${sessionId}.jsonl`)
  return null
}

const projectId = (n: number): string => `p${String(n).padStart(2, '0')}`

// ── the scenarios ───────────────────────────────────────────────────────────────

/** Subagents: claudeHome.subagents, every 2 s per Session with a running Subagent (src/renderer/claude-home/subagents.ts). */
async function subagents(): Promise<void> {
  const reader = new SubagentReader({ processState: async () => 'alive' })
  await poll(200, POLL_FOR_MS, () => reader.session(user.session.transcript))
}

/** Binding signals: bindings.signals, every 3 s per live Session (src/renderer/binding/store.ts). */
async function bindingSignals(): Promise<void> {
  const reader = new BindingSignalReader()
  await poll(300, POLL_FOR_MS, () => reader.session(user.session.transcript))
}

/** registry.sessions on each change of the Claude home, over every Project (a switch of Projects), with the registry's watch of the heavy one. */
async function registrySessions(): Promise<void> {
  const registry = new ClaudeHomeRegistry({ home: user.claudeHome, listWorktrees: async () => [], isAlive: async () => true })
  const watch = await registry.watch(user.workflow.root, () => undefined)
  try {
    await watch.ready
    await poll(250, POLL_FOR_MS, async () => {
      for (const project of user.projects) await registry.sessions({ path: project.root, local: true })
    })
  } finally {
    await watch.close()
  }
}

/** The Flight Recorder of a live Run of the heavy Session, its 5 s recompute ten times as often. */
async function flightRecorder(): Promise<void> {
  const runStart = HEAVY_NOW - 2 * 86_400_000
  const run = makeRunId(new Date(runStart), 'f0f0f0')
  const project = projectId(0)
  const epic = user.workflow.epics[0]!
  const journal = join(user.dataDir, 'autopilot')
  await mkdir(journal, { recursive: true })
  const events: Record<string, unknown>[] = [
    { at: new Date(runStart).toISOString(), run, project, epic, kind: 'run-started' },
    { at: new Date(runStart + 1000).toISOString(), run, project, epic, kind: 'wave-started', wave: 1, tickets: ['01', '02', '03'], text: `/worfy:epic-wave tickets 01, 02, 03 of epic ${epic}`, session: user.session.id },
  ]
  await writeFile(join(journal, `${run}.jsonl`), events.map((event) => formatJournalLine(event as JournalEvent)).join(''))
  const profile: RunProfile = { name: 'heavy', mode: 'full', finish: 'pr-green-ci', pipeline: DEFAULT_PIPELINE, account: null, accountReason: null, crossMachineGate: null, reason: null }
  let tick: (() => Promise<void>) | null = null
  const recorder = new FlightRecorder({
    env: { WORFY_DATA_DIR: user.dataDir, WORFY_CLAUDE_HOME: user.claudeHome },
    harnessHome: join(user.home, 'harness'),
    projectRoot: () => user.workflow.root,
    profile: async () => profile,
    gh: async () => '[]',
    running: () => true,
    git: async () => ({ code: 128, stdout: '' }),
    schedule: (step) => {
      tick = step
      return () => (tick = null)
    },
  })
  try {
    await recorder.open(project, run, { id: 'perf', send: () => undefined })
    await poll(500, POLL_FOR_MS, async () => tick?.())
  } finally {
    recorder.dispose()
  }
}

const pipelineProfile = { name: 'heavy', mode: 'full', finish: 'pr-green-ci', pipeline: DEFAULT_PIPELINE, pipelineReason: null, e2eLock: null, repos: [] } as const

/** The git of a Project as the reader and the Stages ask it: the worktrees of the Tickets in work, nothing else. */
const worktreeList = (): string =>
  [`worktree ${user.workflow.root}`, 'HEAD 0000000000000000000000000000000000000001', 'branch refs/heads/main', '']
    .concat(user.workflow.branches.flatMap((branch, n) => [`worktree ${join(user.workflow.root, '.claude', 'worktrees', String(n))}`, 'HEAD 0000000000000000000000000000000000000001', `branch refs/heads/${branch}`, '']))
    .join('\n')

/** Tickets and Stages: the reader on a change of the Tickets (300 ms debounce) and the Stages' read of the model it gives. */
async function ticketsAndStages(): Promise<void> {
  const root = user.workflow.root
  const epicStatus = async (_cwd: string, ref: string | null) => JSON.stringify({ ...user.workflow.epicStatus, ref: ref ?? 'main' })
  const git = async (_cwd: string, args: readonly string[]) => (args[0] === 'worktree' ? worktreeList() : '')
  const stages = new StageReader({
    workflow: { open: () => Promise.reject(new Error('unused')), close: () => Promise.resolve(false), model: () => Promise.resolve(null) },
    prs: { read: () => Promise.resolve({ gh: { available: true, error: null, intervalMs: 60_000 }, pulls: [] }) },
    profile: () => Promise.resolve({ ok: true, profile: pipelineProfile }),
    deployments: { environment: () => Promise.resolve([]), deployMarks: () => Promise.resolve([]) } as unknown as StageSources['deployments'],
    harnessHome: join(user.home, 'harness'),
    git: async () => ({ code: 0, stdout: '' }),
  })
  let branches: Awaited<ReturnType<typeof readWorkflow>>['branches'] = new Map()
  await poll(300, POLL_FOR_MS, async () => {
    const read = await readWorkflow({ root, claudeHome: user.claudeHome, env: async () => ({}), layout: fullLayout(root), git }, epicStatus, branches)
    branches = read.branches
    await stages.read(root, read.model)
  })
}

let archiveRuns = 0

/** Auto-archive: its 10-minute pass over every Project, on the registry and Binding reader the app gives it. */
async function autoArchive(): Promise<void> {
  const registry = archiveRegistry({ home: user.claudeHome, processState: async () => 'alive', listWorktrees: async () => [] })
  const reader = new BindingSignalReader()
  // Layouts of its own: an earlier run of the scenario archived the Sessions of the Layouts it saved.
  const layouts = join(user.dataDir, `layouts-${++archiveRuns}`)
  const store = new LayoutStore((id) => join(layouts, id), { now: () => HEAVY_NOW })
  const projects = user.projects.map((project, n) => ({ id: projectId(n), path: project.root }))
  for (const [n, project] of user.projects.entries()) {
    for (const sessionId of project.sessions) {
      store.apply(projectId(n), { op: 'create', node: { id: `session:${sessionId}`, kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { sessionId, origin: 'external', source: 'terminal', cwd: project.root } } })
    }
  }
  const local = (path: string) => ({ path, local: true })
  const archiver = new AutoArchiver({
    store,
    projects: () => projects,
    live: (project) => registry.live(local(project.path)),
    history: async (project) => (await registry.sessions(local(project.path))).history,
    running: () => new Set([user.session.id]),
    workflow: async () => undefined,
    bindings: (project, sessionIds, workflow) =>
      sessionBindings(project, sessionIds, workflow, { stored: () => [], transcriptPath: (root, sessionId) => registry.transcriptPath(local(root), sessionId), signals: (path) => reader.file(path, false) }),
    settings: () => ({ idleMs: 7 * 86_400_000, ticketDone: true }),
    now: () => HEAVY_NOW,
    batchId: () => 'perf',
    worktreeFailures: () => registry.worktreeFailures(),
  })
  await poll(500, POLL_FOR_MS, () => archiver.runAll())
}

/** The limits ledger: ledger.read of the week after each turn (costUsd changes) and every 120 s, with the Bindings of the Canvas. */
async function limits(): Promise<void> {
  const reader = new BindingSignalReader()
  const workflow = bindingWorkflowOf((await readWorkflow({ root: user.workflow.root, claudeHome: user.claudeHome, env: async () => ({}), layout: fullLayout(user.workflow.root), git: async () => '' }, async () => JSON.stringify(user.workflow.epicStatus))).model)
  const service = new LedgerService({
    env: { WORFY_CLAUDE_HOME: user.claudeHome, WORFY_DATA_DIR: user.dataDir },
    projectRoot: () => user.workflow.root,
    canvas: () => Promise.resolve([{ id: user.session.id, title: 'Orchestrator', hidden: false, orchestrator: true }]),
    running: () => true,
    live: new LiveUsage(() => HEAVY_NOW),
    platform: 'linux',
    now: () => HEAVY_NOW,
    bindings: canvasBindings({
      stored: () => [],
      signals: async (_root, sessionId) => {
        const path = transcriptPath(sessionId)
        return path === null ? null : reader.session(path)
      },
      workflow: async () => workflow,
    }),
  })
  const week = { kind: 'period', period: { kind: 'week', start: new Date(HEAVY_NOW - 6 * 86_400_000).toISOString() } } as const
  await poll(500, POLL_FOR_MS, () => service.read(projectId(0), week))
}

/** Docs watch: the recursive watch of a Project's root while `pnpm install` and a build write into node_modules, .git and out. */
async function docsWatch(): Promise<void> {
  const root = noiseRoot()
  const watcher = await DocsWatcher.start({ root, onChange: () => undefined })
  try {
    let n = 0
    await poll(20, POLL_FOR_MS, async () => {
      const batch = n++
      await Promise.all(
        NOISE_DIRS.map(async (dir) => {
          const folder = join(root, dir, `pkg-${batch % 50}`)
          await mkdir(folder, { recursive: true })
          for (let f = 0; f < 10; f++) await writeFile(join(folder, `file-${f}.js`), `module.exports = ${batch}\n`)
        }),
      )
    })
  } finally {
    await watcher.close()
  }
}

/** Every source at once, on live streaming. */
async function allAtOnce(): Promise<void> {
  // Settled, not raced: a source that fails leaves none of the others running into the next test.
  const settled = await Promise.allSettled([subagents(), bindingSignals(), registrySessions(), flightRecorder(), ticketsAndStages(), autoArchive(), limits(), docsWatch()])
  for (const result of settled) if (result.status === 'rejected') throw result.reason
}

const SCENARIOS: readonly [string, () => Promise<void>][] = [
  ['subagents', subagents],
  ['binding-signals', bindingSignals],
  ['registry-sessions', registrySessions],
  ['flight-recorder', flightRecorder],
  ['tickets-and-stages', ticketsAndStages],
  ['auto-archive', autoArchive],
  ['limits', limits],
  ['docs-watch', docsWatch],
  ['all-at-once', allAtOnce],
]

// ── the run ─────────────────────────────────────────────────────────────────────

/**
 * Where the scenarios run: on Linux in CI, where the noise rule measures the runner, and under
 * `pnpm test:perf` anywhere. A plain `pnpm test` elsewhere skips them: a Mac or a PC that runs other
 * work beside it measures that work, not worfy's (the meter and the verdict below still run).
 */
const RUNS_SCENARIOS = budgetMode(process.env) === 'full' || (process.env.CI === 'true' && process.platform === 'linux')

it('has a scenario for every file in test/perf/known/', async () => {
  const names = new Set(SCENARIOS.map(([name]) => name))
  expect([...(await readKnown()).keys()].filter((name) => !names.has(name))).toEqual([])
})

if (!RUNS_SCENARIOS) console.info('[perf] the budget scenarios are skipped: they run on Linux in CI and under pnpm test:perf')

// On Linux in CI every scenario must have run: a wrong RUNS_SCENARIOS would skip them all, the ADR 0005 check with them, and stay green.
afterAll(() => {
  if (process.env.CI === 'true' && process.platform === 'linux' && results.size < SCENARIOS.length) {
    throw new Error(`[perf] ${results.size} of ${SCENARIOS.length} budget scenarios ran on Linux in CI`)
  }
})

describe.skipIf(!RUNS_SCENARIOS)('the main-thread budget on the heavy-user fixture (Linux in CI and pnpm test:perf only)', () => {
  beforeAll(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-budget-')))
    user = writeHeavyUser(base, { seed: 20261201, scale: SCALE })
    // The test's HOME and Claude home are the fixture's: nothing below reaches the machine's own.
    vi.stubEnv('HOME', user.home)
    vi.stubEnv('USERPROFILE', user.home)
    vi.stubEnv('CLAUDE_CONFIG_DIR', user.claudeHome)
    vi.stubEnv('WORFY_CLAUDE_HOME', user.claudeHome)
    vi.stubEnv('WORFY_DATA_DIR', user.dataDir)
    streamed = new Set([user.session.transcript, ...user.session.running.map((agentId) => join(user.session.subagents, `agent-${agentId}.jsonl`))])
    before = await snapshot()
    known = await readKnown()
    speedMs = machineSpeedMs()
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    if (results.size > 0) console.info(`[perf] summary (scale ${SCALE}, machine speed at the start ${speedMs} ms, 50 ms ${checkP99() ? 'checked' : 'not checked'}): ${[...results].map(([name, blocks]) => `${name} ${blocks.p99Ms}/${blocks.maxMs}`).join(', ')}`)
    if (base !== undefined) await removeTestTree(base)
  })

  it(`measures the CI noise: the empty scenario ${NOISE_RUNS} times`, async () => {
    const p99s: number[] = []
    for (let n = 0; n < NOISE_RUNS; n++) {
      const blocks = await measureBlocks(() => delay(EMPTY_MS))
      p99s.push(blocks.p99Ms)
      console.info(reportLine(`empty ${n + 1}`, blocks, speedMs))
    }
    decision = noiseDecision(RECORDED_NOISE.checksP99, p99s, budgetMode(process.env))
    console.info(
      `[perf] noise: empty p99 ${p99s.join(', ')} ms (alone it would decide: ${checksP99(p99s, undefined) ? '50 ms and 200 ms' : '200 ms only'}) → this run checks ${decision.checkP99 ? 'p99 ≤ 50 ms and no block > 200 ms' : 'no block > 200 ms only; p99 ≤ 50 ms is checked by pnpm test:perf'} (recorded decision: run ${RECORDED_NOISE.run})`,
    )
    if (decision.warning !== null) console.warn(`[perf] WARNING: ${decision.warning}`)
    // An idle loop never holds the main thread for long, noisy runner or not.
    expect(Math.max(...p99s)).toBeLessThan(200)
    expect(decision.failure).toBeNull()
  })

  it.each(SCENARIOS)('%s', async (name, scenario) => {
    // The speed of the machine at the start of the run, right before and right after the scenario,
    // and the median of the three: the load of a shared machine changes within a run, and one slow
    // probe must not set the scale.
    const speedBefore = machineSpeedMs()
    const streaming = startStreaming(user)
    let blocks: Blocks
    try {
      blocks = await measureBlocks(scenario)
    } finally {
      await streaming.stop()
    }
    const speed = medianOf([speedMs, speedBefore, machineSpeedMs()])
    results.set(name, blocks)
    console.info(reportLine(name, blocks, speed))
    const verdict = judge(name, blocks, known.get(name) ?? null, { checkP99: checkP99(), speedMs: speed })
    for (const note of verdict.notes) console.info(`[perf] ${note}`)
    if (!verdict.ok) console.info(`[perf] to record as known: ${JSON.stringify({ scenario: name, maxMs: blocks.maxMs, p99Ms: blocks.p99Ms, speedMs: speed })}`)
    expect(verdict.failures).toEqual([])
  })

  it('wrote nothing into the Projects or the Claude home of the fixture (ADR 0005)', async () => {
    const after = await snapshot()
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path))
    expect(changed).toEqual([])
  })
})

// ── the meter and the verdict ───────────────────────────────────────────────────

describe('the meter', () => {
  it('sees a synchronous block of 300 ms as a block over 200 ms, and the budget turns red on it', async () => {
    const blocks = await measureBlocks(async () => {
      await delay(30)
      const started = performance.now()
      while (performance.now() - started < 300) {
        // Holds the main thread, as a synchronous parse of a large transcript does.
      }
      await delay(30)
    })
    expect(blocks.maxMs).toBeGreaterThan(200)
    expect(blocks.maxMs).toBeLessThan(400)
    const verdict = judge('block', blocks, null, { checkP99: false, speedMs: 100 })
    expect(verdict.ok).toBe(false)
    expect(verdict.failures.join('\n')).toMatch(/over the budget of 200 ms/)
  })

  it('takes the timer interval off each value of the histogram', () => {
    // An idle loop under Electron's Node reads 10-11 ms at a resolution of 10 ms: no block.
    expect(block(10_600_000)).toBeCloseTo(0.6)
    expect(block(9_300_000)).toBe(0)
    expect(block(308_000_000)).toBe(298)
  })

  it('sees an idle loop as no block', async () => {
    const blocks = await measureBlocks(() => delay(200))
    expect(blocks.samples).toBeGreaterThan(5)
    expect(blocks.maxMs).toBeLessThan(100)
  })
})

describe('the verdict on a scenario', () => {
  const saved: KnownViolation = { scenario: 'heavy', ticket: '04', maxMs: 1000, p99Ms: 300, speedMs: 100 }
  const same = { checkP99: true, speedMs: 100 }

  it('without a known violation: red on a block over 200 ms, and on p99 over 50 ms only when that is checked', () => {
    expect(judge('s', { maxMs: 200, p99Ms: 50 }, null, same).ok).toBe(true)
    expect(judge('s', { maxMs: 201, p99Ms: 10 }, null, same).ok).toBe(false)
    expect(judge('s', { maxMs: 100, p99Ms: 51 }, null, same).ok).toBe(false)
    expect(judge('s', { maxMs: 100, p99Ms: 51 }, null, { ...same, checkP99: false }).ok).toBe(true)
  })

  it('with a known violation: red only past the saved number plus 20 % or 20 ms, whichever is more', () => {
    // 1000 ms saved: the margin is 20 % (200 ms); 300 ms saved: 20 % is 60 ms.
    expect(judge('heavy', { maxMs: 1200, p99Ms: 360 }, saved, same).ok).toBe(true)
    const grown = judge('heavy', { maxMs: 1201, p99Ms: 300 }, saved, same)
    expect(grown.ok).toBe(false)
    expect(grown.failures.join('\n')).toMatch(/ticket 04/)
    expect(judge('heavy', { maxMs: 1000, p99Ms: 361 }, saved, same).ok).toBe(false)
    // A small saved number: 20 ms is more than 20 % of 30 ms.
    const small: KnownViolation = { ...saved, maxMs: 250, p99Ms: 30 }
    expect(judge('heavy', { maxMs: 250, p99Ms: 50 }, small, same).ok).toBe(true)
    expect(judge('heavy', { maxMs: 250, p99Ms: 50.1 }, small, same).ok).toBe(false)
  })

  it('with a known violation: a number that fell is a note, not red', () => {
    const verdict = judge('heavy', { maxMs: 600, p99Ms: 120 }, saved, same)
    expect(verdict.ok).toBe(true)
    expect(verdict.notes.join('\n')).toMatch(/the longest block fell to 600 ms from the known 1000 ms/)
    expect(verdict.notes.join('\n')).toMatch(/p99 fell to 120 ms/)
    expect(verdict.notes.join('\n')).not.toMatch(/can be deleted/)
    // A drop within the noise margin is the noise of the run: no note.
    expect(judge('heavy', { maxMs: 900, p99Ms: 280 }, saved, same)).toEqual({ ok: true, failures: [], notes: [] })
  })

  it('with a known violation: a scenario within the budget is a note that its file can be deleted', () => {
    const verdict = judge('heavy', { maxMs: 150, p99Ms: 20 }, saved, same)
    expect(verdict.ok).toBe(true)
    expect(verdict.notes.join('\n')).toMatch(/within the budget — the file of ticket 04 in test\/perf\/known\/ can be deleted/)
  })

  it('scales the saved numbers by the speed of the machine', () => {
    // Measured where the workload took 100 ms; this machine takes 200 ms: the known 1000 ms is 2000 ms here.
    expect(judge('heavy', { maxMs: 2300, p99Ms: 600 }, saved, { ...same, speedMs: 200 }).ok).toBe(true)
    expect(judge('heavy', { maxMs: 2500, p99Ms: 600 }, saved, { ...same, speedMs: 200 }).ok).toBe(false)
  })

  it('bounds the speed scale to 1–2, so one slow probe cannot hide a regression', () => {
    // A probe ten times slower than the saved one scales by 2, not 10: the known 1000 ms is 2000 ms, the limit 2400 ms.
    expect(speedScale(100, 1000)).toBe(SPEED_SCALE.max)
    expect(judge('heavy', { maxMs: 2500, p99Ms: 300 }, saved, { ...same, speedMs: 1000 }).ok).toBe(false)
    // A faster machine keeps the saved numbers of the Linux CI runner: the Mac probes at 10.5 ms against its 14.5 ms,
    // yet its p99 of limits was 207 ms against 204 ms there — scaled down, it would be red without a change of code.
    expect(speedScale(14.5, 10.5)).toBe(1)
    expect(speedScale(100, 10)).toBe(SPEED_SCALE.min)
    expect(judge('heavy', { maxMs: 1150, p99Ms: 300 }, saved, { ...same, speedMs: 10 }).ok).toBe(true)
    expect(judge('heavy', { maxMs: 1300, p99Ms: 300 }, saved, { ...same, speedMs: 10 }).ok).toBe(false)
    expect(speedScale(100, 150)).toBe(1.5)
  })

  it('takes the median of the probes, not the slowest', () => {
    // Ten probes on a loaded Mac read 13–103 ms: one slow probe must not set the scale.
    expect(medianOf([13, 103, 14])).toBe(14)
    expect(medianOf([13, 103, 14, 15])).toBe(14.5)
    expect(() => medianOf([])).toThrow()
  })

  it('takes the recorded noise decision, and fails a run that measures a noisier runner than it allows', () => {
    const quiet = [2, 2, 3, 2, 2]
    const noisy = [2, 30, 3, 2, 2]
    // Recorded «CI checks 50 ms and 200 ms»: a quiet run agrees; a noisy one cannot trust its 50 ms verdict and fails.
    expect(noiseDecision(true, quiet, undefined)).toEqual({ checkP99: true, failure: null, warning: null })
    const louder = noiseDecision(true, noisy, undefined)
    expect(louder.checkP99).toBe(true)
    expect(louder.failure).toMatch(/disagrees with the recorded decision/)
    // Recorded «CI checks 200 ms only»: the 50 ms part stays off; a quiet run says the decision may be measured again.
    expect(noiseDecision(false, noisy, undefined)).toEqual({ checkP99: false, failure: null, warning: null })
    const calmer = noiseDecision(false, quiet, undefined)
    expect(calmer.checkP99).toBe(false)
    expect(calmer.failure).toBeNull()
    expect(calmer.warning).toMatch(/quieter than the recorded decision/)
    // pnpm test:perf checks the whole budget, whatever was recorded or measured.
    expect(noiseDecision(false, noisy, 'full')).toEqual({ checkP99: true, failure: null, warning: null })
    // A scenario run alone, without the noise test: the recorded decision.
    expect(noiseDecision(true, [], undefined).checkP99).toBe(true)
    expect(noiseDecision(false, [], undefined).checkP99).toBe(false)
  })

  it('decides from the empty runs whether p99 is checked', () => {
    expect(checksP99([3, 4, 25, 2, 1], undefined)).toBe(true)
    expect(checksP99([3, 4, 25.1, 2, 1], undefined)).toBe(false)
    expect(checksP99([90], 'full')).toBe(true)
    expect(checksP99([], undefined)).toBe(false)
    // pnpm test:perf checks the whole budget, whatever the noise.
    expect(budgetMode({ npm_lifecycle_event: 'test:perf' })).toBe('full')
    expect(budgetMode({ WORFY_PERF_BUDGET: 'full' })).toBe('full')
    expect(budgetMode({ npm_lifecycle_event: 'test' })).toBeUndefined()
  })

  it('reads the known violations of a folder and refuses a file named for another scenario', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'worfy-budget-known-'))
    try {
      await writeFile(join(dir, '04-heavy.ts'), `export default ${JSON.stringify(saved)}\n`)
      expect([...(await readKnown(dir))]).toEqual([['heavy', saved]])
      await writeFile(join(dir, '05-light.ts'), `export default ${JSON.stringify(saved)}\n`)
      await expect(readKnown(dir)).rejects.toThrow(/must be named 04-heavy.ts/)
      expect(await readKnown(join(dir, 'none'))).toEqual(new Map())
    } finally {
      await removeTestTree(dir)
    }
  })
})
