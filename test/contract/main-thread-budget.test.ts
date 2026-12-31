// The main-thread budget test of worfy-perf (ticket 01; spec, Seam 1): main's services run on the
// heavy-user fixture (test/contract/perf/heavy-user.ts) as the app drives them — their polls, compressed —
// while a writer streams records into the heavy Session, and the meter (test/contract/perf/budget.ts) takes
// the main-thread blocks. One scenario per source of load the spec names, plus all of them at once, and one of the
// hub of Asks (worfy-project-panel ticket 04), which keeps the budget too. The read of a turn of 5638 calls for the
// Sequence view (worfy-agent-turn ticket 11) is measured apart, on its own fixture (test/contract/perf/big-turn.ts).
// Each prints its p99 and longest block. The file is the vitest project `budget`, which runs after
// every other project of a run (vitest.config.ts); its scenarios run on Linux in CI and under
// `pnpm test:perf` (RUNS_SCENARIOS below).
//
// The verdict: p99 ≤ 50 ms and no block over 200 ms (owner's answer Q2), as numbers on the reference
// Linux CI runner; a slower machine scales them by its speed, 1 to 2 times. The 50 ms part is checked
// only when the empty scenario's p99 stays at 25 ms or less in each of its five runs (the CI noise
// rule), or always under `pnpm test:perf` (budgetMode). A scenario that breaks the
// budget today has a file in test/perf/known/ with its numbers and the Ticket that fixes it; it is
// red only when a number grew past the saved one plus the noise margin (scaled to this machine's
// speed). A scenario red after a run runs again, up to SCENARIO_RUNS runs, and the verdict takes the
// best of them.
//
// Everything runs in the fixture's folders: HOME, CLAUDE_CONFIG_DIR and WORFY_CLAUDE_HOME are the
// fixture's, and the last test checks that nothing was written into its Projects or its Claude home
// (ADR 0005). git, ps, epic-status and gh are stand-ins wherever a service takes one.
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { appendFileSync, mkdirSync } from 'node:fs'
import { appendFile, lstat, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { deserialize, serialize } from 'node:v8'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { HistoryMasking } from '../../src/main/agent/session/masking'
import { AsksHub } from '../../src/main/asks/hub'
import { askSources, type AppAskParts } from '../../src/main/asks/sources'
import { ScheduleStore } from '../../src/main/schedules/store'
import { CardStore } from '../../src/main/cards/store'
import { BindingSignalReader } from '../../src/main/claude-home/binding-signals'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { SubagentReader } from '../../src/main/claude-home/subagents'
import { MOTION_MS } from '../../src/main/home/keeper'
import { ClaudeHomeSubscriptions, claudeHomeHandlers } from '../../src/main/ipc/claude-home'
import { homeHandlers } from '../../src/main/ipc/home'
import { LinkSender } from '../../src/main/link/ipc-adapter'
import { PushScheduler } from '../../src/main/push/scheduler'
import { touchSession } from '../../src/main/push/transcripts'
import { DocsWatcher } from '../../src/main/docs/watch'
import { ResultsHub } from '../../src/main/results/hub'
import { readResultFileChunk, type ResultFilesDeps } from '../../src/main/results/result-files'
import { ResultSources } from '../../src/main/results/sources'
import { FlightRecorder, type RunProfile } from '../../src/main/flight-recorder/service'
import { POLL_INTERVAL_MS, TicketPathReader } from '../../src/main/flight-recorder/ticket-path-reader'
import { archiveRegistry, AutoArchiver, sessionBindings } from '../../src/main/layout/archive'
import { LayoutStore } from '../../src/main/layout/store'
import { canvasBindings, LedgerService } from '../../src/main/usage/service'
import { LiveUsage } from '../../src/main/usage/live'
import { forkTranscript } from '../../src/main/vendors/claude/fork'
import { WorkerIndex, type TranscriptIndexPort } from '../../src/main/usage/transcript-index/client'
import type { IndexStart } from '../../src/main/usage/transcript-index/start'
import { fullLayout } from '../../src/main/workflow/folder'
import { readWorkflow } from '../../src/main/workflow/reader'
import { StageReader, type StageSources } from '../../src/main/workflow/stages'
import type { RecurrenceRule } from '../../src/shared/schedules/recurrence'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { bindingWorkflowOf } from '../../src/shared/binding/resolve'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { bundleForkWorker } from './fork-worker-bundle'
import { bundleIndexWorker, UNWATCHED_INDEX_WORKER } from './index-worker-bundle'
import { appendToSession, appendToSubagent, writeLongSession, type LongSession } from './perf/long-session'
import { allowance, bestOf, block, BUDGET, budgetMode, budgetScale, checksP99, judge, machineSpeedMs, measureBlocks, medianOf, NOISE_MARGIN, noiseDecision, NOISE_RUNS, readKnown, RECORDED_NOISE, REFERENCE, reportLine, SCENARIO_RUNS, SPEED_SCALE, speedScale, type Blocks, type KnownViolation, type NoiseDecision, type Verdict } from './perf/budget'
import { HEAVY_NOW, startStreaming, writeHeavyUser, type HeavyUser } from './perf/heavy-user'
import { BIG_TURN, writeBigTurn, type BigTurn } from './perf/big-turn'
import { LINKED_ANSWER, linkedAnswer, linkedTable, type LinkedAnswer } from './perf/linked-answer'
import type { HandlerModule } from '../../src/main/ipc/index'
import { localTurnIndex } from '../../src/main/usage/transcript-index/turns'
import { CARD_PICTURE_FILE_PATTERN } from '../../src/shared/images'
import { CARD_FILE_CHUNK_BYTES } from '../../src/shared/ipc/cards'
import { claudeHomeWatchSubagents, type AgentTurnAnswer } from '../../src/shared/ipc/claude-home'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { RESULT_FILE_LIMIT_BYTES } from '../../src/shared/ipc/results'
import { doneTicket, HomeStandIn, keeping, said, settled } from '../home-parts'
import { maskedSessions } from '../masked-sessions'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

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

/** The worker of a fork, bundled as the app bundles it (src/main/vendors/claude/fork.ts). */
const forkWorker = vi.hoisted(() => ({ file: '' }))
vi.mock('../../src/main/vendors/claude/fork-worker?modulePath', () => ({
  get default() {
    return forkWorker.file
  },
}))

let base: string
/** The worker of the transcript index, bundled as the app bundles it. */
let indexWorker: string
let user: HeavyUser
let known: Map<string, KnownViolation>
let speedMs: number
/** The noise decision of this run (the noise test); a scenario run alone takes the recorded one. */
let decision: NoiseDecision | undefined
const checkP99 = (): boolean => (decision ?? noiseDecision(RECORDED_NOISE.checksP99, [], budgetMode(process.env))).checkP99
/** Each scenario's best blocks, for the summary line at the end. */
const results = new Map<string, Pick<Blocks, 'p99Ms' | 'maxMs'>>()
/** The time limit of one scenario test. The same number is the `testTimeout` of the `budget` project in vitest.config.ts: change both together. */
const SCENARIO_LIMIT_MS = ms(15_000)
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

/** Writes the Journal of a live Run of the heavy Session, the Run the Flight Recorder and the ledger read: its id. */
async function liveRun(): Promise<{ project: string; run: string }> {
  const { run } = await writeRun(HEAVY_NOW - 2 * 86_400_000, 'f0f0f0', null)
  return { project: projectId(0), run }
}

/** Writes the Journal of a Run of the heavy Session from `runStart`, stopped at `stoppedAt` (null — it goes on): its id and file. */
async function writeRun(runStart: number, suffix: string, stoppedAt: number | null): Promise<{ run: string; file: string }> {
  const run = makeRunId(new Date(runStart), suffix)
  const project = projectId(0)
  const epic = user.workflow.epics[0]!
  const journal = join(user.dataDir, 'autopilot')
  await mkdir(journal, { recursive: true })
  const events: Record<string, unknown>[] = [
    { at: new Date(runStart).toISOString(), run, project, epic, kind: 'run-started' },
    { at: new Date(runStart + 1000).toISOString(), run, project, epic, kind: 'wave-started', wave: 1, tickets: ['01', '02', '03'], text: `/worfy:epic-wave tickets 01, 02, 03 of epic ${epic}`, session: user.session.id },
    ...(stoppedAt === null ? [] : [{ at: new Date(stoppedAt).toISOString(), run, project, epic, kind: 'run-stopped', reason: 'tickets-done' }]),
  ]
  const file = join(journal, `${run}.jsonl`)
  await writeFile(file, events.map((event) => formatJournalLine(event as JournalEvent)).join(''))
  return { run, file }
}

/** The Journals of `count` Runs that are over, each of `events` lines, as a Project keeps them: their files. */
async function earlierJournals(count: number, events: number): Promise<string[]> {
  const files: string[] = []
  // One after the other: the writing of them is no block of the scenario.
  for (let n = 0; n < count; n++) {
    const start = HEAVY_NOW - (n + 10) * 86_400_000
    const { run, file } = await writeRun(start, 'e1e1e1', start + 3_600_000)
    const lines = Array.from({ length: events }, (_, at) => formatJournalLine({ at: new Date(start + 2_000 + at * 1000).toISOString(), run, project: projectId(0), epic: user.workflow.epics[0]!, kind: 'background-tasks', tasks: [] } as JournalEvent))
    await appendFile(file, lines.join(''))
    files.push(file)
  }
  return files
}

/**
 * The Flight Recorder of a live Run of the heavy Session, its 5 s recompute ten times as often, its timeline made in the
 * worker thread of the transcript index, as the app wires it (src/main/ipc/runs.ts): what is measured is the main thread's
 * part. `earlier` Runs of the Project that are over stand for its history: the service read their Journals at every
 * recompute before worfy-perf ticket 10. The numbers of both are in that ticket.
 */
async function flightRecorder(earlier = 400): Promise<void> {
  const { project, run } = await liveRun()
  const over = await earlierJournals(earlier, 400)
  const index = new WorkerIndex(() => new Worker(indexWorker, { workerData: { home: user.claudeHome, folder: join(user.dataDir, 'usage-index') } satisfies IndexStart, name: 'worfy transcript index' }))
  const profile: RunProfile = { name: 'heavy', mode: 'full', finish: 'pr-green-ci', pipeline: DEFAULT_PIPELINE, account: null, accountReason: null, crossMachineGate: null, reason: null }
  let tick: (() => Promise<void>) | null = null
  const recorder = new FlightRecorder({
    env: { WORFY_DATA_DIR: user.dataDir, WORFY_CLAUDE_HOME: user.claudeHome },
    index: index.port,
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
    await recorder.open(project, run, { id: 'perf', send: () => undefined, patch: () => undefined })
    await poll(500, POLL_FOR_MS, async () => tick?.())
    // The scenario measures a live Run to its end: its timer still runs.
    expect(tick).not.toBeNull()
  } finally {
    recorder.dispose()
    await index.close()
    for (const file of over) await rm(file, { force: true })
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

/**
 * The limits ledger: ledger.read of the week after each turn (costUsd changes) and every 120 s, with the Bindings of the
 * Canvas and the live Run of the heavy Session. The ledger, the Run's transcripts and the Binding signals are read through
 * the transcript index in its worker thread, as the app wires it (src/main/ipc/ledger.ts, app-index.ts), with its state on
 * disk in the fixture's data folder: what is measured is the main thread's part.
 *
 * `earlier` Runs that are over stand for the other Runs of the user's week: the same Session over the same time, so their
 * records are as many again (on a real Canvas they would be other Sessions'). With the records of the Runs sent to the
 * worker twice a read, as before the ticket, the scenario is red with two of them and green with none: 105.6/277.6 ms and
 * 25.2/189.4 ms on a Mac, against 2.3/6.9 ms now.
 */
async function limits(earlier = 2): Promise<void> {
  const { run } = await liveRun()
  const over = await Promise.all(Array.from({ length: earlier }, (_, n) => writeRun(HEAVY_NOW - 2 * 86_400_000 - (n + 1) * 60_000, `e0e0e${n}`, HEAVY_NOW - 1000)))
  const index = new WorkerIndex(() => new Worker(indexWorker, { workerData: { home: user.claudeHome, folder: join(user.dataDir, 'usage-index') } satisfies IndexStart, name: 'worfy transcript index' }))
  try {
    await limitsThrough(index.port, run)
  } finally {
    await index.close()
    for (const { file } of over) await rm(file, { force: true })
  }
}

async function limitsThrough(index: TranscriptIndexPort, run: string): Promise<void> {
  const reader = new BindingSignalReader({ index })
  const workflow = bindingWorkflowOf((await readWorkflow({ root: user.workflow.root, claudeHome: user.claudeHome, env: async () => ({}), layout: fullLayout(user.workflow.root), git: async () => '' }, async () => JSON.stringify(user.workflow.epicStatus))).model)
  const service = new LedgerService({
    env: { WORFY_CLAUDE_HOME: user.claudeHome, WORFY_DATA_DIR: user.dataDir },
    projectRoot: () => user.workflow.root,
    canvas: () => Promise.resolve([{ id: user.session.id, title: 'Orchestrator', hidden: false, orchestrator: true }]),
    running: () => true,
    live: new LiveUsage(() => HEAVY_NOW),
    platform: 'linux',
    now: () => HEAVY_NOW,
    index,
    bindings: canvasBindings({
      stored: () => [],
      signals: async (_root, _session, transcript) => (transcript === null ? null : reader.session(transcript)),
      workflow: async () => workflow,
    }),
  })
  const week = { kind: 'period', period: { kind: 'week', start: new Date(HEAVY_NOW - 6 * 86_400_000).toISOString() } } as const
  let responses = 0
  await poll(500, POLL_FOR_MS, async () => (responses = (await service.read(projectId(0), week)).ledger.total.responses))
  // The scenario measures a ledger of the heavy Session, not an empty one.
  expect(responses).toBeGreaterThan(0)
  // And the live Run's transcripts, which the worker read: the responses of its scope are the Run's alone.
  expect((await service.read(projectId(0), { kind: 'run', run })).ledger.total.responses).toBeGreaterThan(0)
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

/** How many records the transcript has that is forked: a Session that went on for weeks, about 150 MB. */
const FORK_RECORDS = 120_000
/** How far into the transcript the fork goes: to its last message, so the whole of it is copied. */
const forkUuid = (n: number): string => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const FORK_SOURCE = 'f0000000-0000-4000-8000-0000000000f1'
/** The transcript «Fork from here» copies, out of the fixture's Claude home, as a fork writes next to it. */
const forkSource = (): string => join(base, 'fork', `${FORK_SOURCE}.jsonl`)

/** Writes that transcript: prompts and answers of 900 characters in turn. */
function writeForkSource(): void {
  mkdirSync(join(base, 'fork'))
  const words = 'a word or two of it '.repeat(45)
  for (let from = 1; from <= FORK_RECORDS; from += 1000) {
    let lines = ''
    for (let n = from; n < from + 1000 && n <= FORK_RECORDS; n++) {
      const talk = n % 2 === 1 ? { type: 'user', message: { role: 'user', content: `${n} ${words}` } } : { type: 'assistant', message: { id: `msg-${n}`, model: 'claude-opus-5', role: 'assistant', content: [{ type: 'text', text: `${n} ${words}` }] } }
      lines += `${JSON.stringify({ ...talk, uuid: forkUuid(n), parentUuid: n === 1 ? null : forkUuid(n - 1), sessionId: FORK_SOURCE, timestamp: '2026-12-01T10:00:00.000Z', isSidechain: false })}\n`
    }
    appendFileSync(forkSource(), lines)
  }
}

/** «Fork from here» on the last message of a long conversation (worfy-polish ticket 180). */
async function sessionFork(): Promise<void> {
  await forkTranscript(forkSource(), FORK_SOURCE, forkUuid(FORK_RECORDS))
}

/** The workflow model of the heavy Workflow folder, read once for the hub of Asks: the app's workflow hub keeps it in memory. */
let asksModel: WorkflowModel | undefined

let asksRuns = 0

/** A rule of a Schedule of the scenario: every day at 07:40. */
const ASKS_DAILY: RecurrenceRule = { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-11-01T07:40', timeZone: 'Europe/Berlin' }

/**
 * The hub of Asks (worfy-project-panel ticket 04) over its real sources (src/main/asks/sources.ts): the list of every
 * Project from the heavy model's Tickets, four Sessions with an open question each, and 20 Schedules of a real Schedule
 * store in a folder of the fixture, with a subscriber. Every 10 ms a Session of one Project asks a new question; every
 * 30 ms its PR inbox, every 50 ms its journal, every 70 ms its Ticket files tell; every 500 ms a Schedule is paused or
 * resumed (the store writes its files) and a Run dismissed. The Sessions, the workflow hub, the PR inbox, Acceptance
 * and Autopilot are stand-ins that answer from memory, as the app's do. The app's second between two builds of a
 * Project is ten times shorter here, as the polls of the other scenarios are.
 */
async function asksHub(): Promise<void> {
  const root = user.workflow.root
  const git = async (_cwd: string, args: readonly string[]) => (args[0] === 'worktree' ? worktreeList() : '')
  asksModel ??= (await readWorkflow({ root, claudeHome: user.claudeHome, env: async () => ({}), layout: fullLayout(root), git }, async (_cwd, ref) => JSON.stringify({ ...user.workflow.epicStatus, ref: ref ?? 'main' }))).model
  const model = asksModel
  const projects = user.projects.map((project, n) => ({ id: projectId(n), path: project.root }))
  const dir = join(user.dataDir, `asks-${++asksRuns}`)
  const store = new ScheduleStore(join(dir, 'schedules'), { now: () => HEAVY_NOW })
  const ids = Array.from({ length: 20 }, (_, n) => store.create({ name: `audit ${n}`, projectId: projectId(n % projects.length), vendor: 'claude', model: 'claude-opus-5-5', modelAlias: null, prompt: 'Audit the modules.', rule: ASKS_DAILY, limits: 'global' }, { kind: 'form' }).id)

  const infos = projects.flatMap((project) => Array.from({ length: 4 }, (_, n) => ({ sessionId: `${project.id}-s${n}`, sdkSessionId: null, cwd: project.path, state: 'needs_permission' as const })))
  /** The id of each Session's open question; a new id is a new question. */
  const open = new Map(infos.map((info) => [info.sessionId, 'q0']))
  const question = (requestId: string) => ({ type: 'question_request', requestId, toolUseId: null, questions: [{ question: 'Which of the three plans should the Wave take? '.repeat(4) }] })
  const sinks = new Set<(sessionId: string, event: never) => void>()
  const lines = new Set<(event: JournalEvent) => void>()
  const prs = new Set<(projectId: string) => void>()
  const workflow = new Map<string, { send: (delta: never) => void }>()
  const listen =
    <T>(set: Set<T>) =>
    (listener: T) => {
      set.add(listener)
      return () => void set.delete(listener)
    }
  let tick = 0
  const parts: AppAskParts = {
    projects: () => projects,
    dataDir: (id) => join(dir, 'projects', id),
    onProjectsChange: () => () => undefined,
    sessions: {
      list: () => infos,
      find: (id: string) => ({ openRequests: () => [question(open.get(id) ?? 'q0')], queued: () => ({ items: [] }) }) as never,
      observe: listen(sinks as Set<never>),
    },
    workflow: {
      open: (path: string, subscriber: { send: (delta: never) => void }) => {
        workflow.set(path, subscriber)
        return Promise.resolve(model)
      },
      close: (path: string) => Promise.resolve(workflow.delete(path)),
      model: () => Promise.resolve(model),
    } as unknown as AppAskParts['workflow'],
    prInbox: { snapshot: (id) => ({ projectId: id, enabled: true, viewer: 'me', groups: [{ group: 'needs-review', rows: Array.from({ length: tick % 3 }, () => ({})) }] }) as never, onChange: listen(prs) },
    acceptance: () => Promise.resolve({ subscribe: () => Promise.resolve({ groups: [] } as never), unsubscribe: () => true }),
    autopilot: () => Promise.resolve(null),
    onAutopilotChange: () => () => undefined,
    journal: { onLine: listen(lines), newest: () => Promise.resolve(null) },
    schedules: store,
    now: () => Date.now(),
  }
  const hub = new AsksHub(askSources(parts), { gapMs: 100, now: () => Date.now() })
  let sent = 0
  hub.subscribe('budget', () => (sent += 1))
  try {
    await Promise.all(projects.map((project) => hub.list(project.id)))
    await poll(10, POLL_FOR_MS, async () => {
      tick += 1
      const project = projects[tick % projects.length]!
      const session = `${project.id}-s${tick % 4}`
      open.set(session, `q${tick}`)
      for (const sink of sinks) sink(session, { type: 'question_request' } as never)
      if (tick % 3 === 0) for (const listener of prs) listener(project.id)
      if (tick % 5 === 0) for (const listener of lines) listener({ kind: 'wave-sent', run: 'run-1', project: project.id, epic: 'heavy', at: new Date().toISOString() } as unknown as JournalEvent)
      if (tick % 7 === 0) workflow.get(project.path)?.send({} as never)
      if (tick % 50 === 0) {
        const id = ids[(tick / 50) % ids.length]!
        if (store.get(id).paused === null) store.pause(id, { kind: 'user' })
        else store.resume(id)
        hub.dismissRun(project.id, `run-${tick}`)
      }
    })
  } finally {
    hub.close()
  }
  // The scenario measures lists that were built and sent, not a hub that told nobody.
  expect(sent).toBeGreaterThan(0)
}

let homeRuns = 0

/** How often the cost of one Project is measured; the lowest is taken, which the load of the machine moves least. */
const HOME_BUILDS = 60
/**
 * The most one busy Project may cost, in round trips of the whole answer of 20 Projects through JSON on the same machine.
 * Measured on a Mac, quiet and loaded: 8 to 11, and 48 to 53 with each Project made ten times. The speed of the machine
 * is in both parts of the ratio.
 */
const HOME_COST_MAX = 25

/**
 * What the phone's answer costs when one Project changed (worfy-mobile ticket 17). The blocks alone do not tell: a Project
 * is built in a few ms, so one ten times as dear, or all 20 at every read, stay under 50 ms.
 */
async function homeBuildCost(stand: HomeStandIn): Promise<void> {
  stand.reads.length = 0
  const kept = keeping(stand)
  try {
    await settled(stand, kept)
    // Each chat says what it does: what is masked is most of the cost.
    stand.speak()
    kept.state.clock += MOTION_MS
    const { id } = stand.projects.at(-1)!
    const answer = await kept.keeper.read(false)
    stand.reads.length = 0
    const [builds, trips]: [number[], number[]] = [[], []]
    const timed = async (into: number[], run: () => unknown): Promise<void> => {
      const from = performance.now()
      await run()
      into.push(performance.now() - from)
    }
    for (let n = 0; n < HOME_BUILDS; n += 1) {
      stand.nodeChanges.tell(id)
      await timed(builds, () => kept.keeper.read(false))
      await timed(trips, () => JSON.parse(JSON.stringify(answer)))
    }
    expect(stand.reads.filter((what) => what.startsWith('model ')), 'a read builds the one Project that changed').toEqual(Array.from({ length: HOME_BUILDS }, () => `model ${id}`))
    const [build, trip] = [Math.min(...builds), Math.min(...trips)]
    console.info(`[perf] home: one busy Project ${build.toFixed(2)} ms, the answer through JSON ${trip.toFixed(3)} ms: ${(build / trip).toFixed(1)} times (limit ${HOME_COST_MAX})`)
    expect(build / trip, 'one busy Project, in round trips of the answer through JSON').toBeLessThan(HOME_COST_MAX)
  } finally {
    kept.keeper.closed()
  }
}

/**
 * The phone's answer for all Projects (worfy-mobile ticket 17, `home.watch`): 20 Projects of the sizes a usual computer
 * has over stand-ins that answer from memory (test/home-parts.ts), a real hub of Asks and real Masking, and a phone that
 * takes patches. The usual Projects have the 500 Tickets of the heavy model, and the first chat of each the transcript of
 * the heavy Session, whose end is read once. Every 10 ms the chats of one Project take a step, every 50 ms a Ticket file
 * of one changes, every 70 ms its Asks, every 90 ms its run, and every 110 ms a chat answers with 100,000 characters, the
 * most that is masked at once. The clock of the push scheduler and of the keeper runs ten times as fast.
 */
async function homeWatched(): Promise<void> {
  const root = user.workflow.root
  asksModel ??= (await readWorkflow({ root, claudeHome: user.claudeHome, env: async () => ({}), layout: fullLayout(root), git: async (_cwd, args) => (args[0] === 'worktree' ? worktreeList() : '') }, async (_cwd, ref) => JSON.stringify({ ...user.workflow.epicStatus, ref: ref ?? 'main' }))).model
  const { tickets } = asksModel
  const dir = join(user.dataDir, `home-${++homeRuns}`)
  const { sessions } = maskedSessions(dir)
  const clock = (): number => performance.now() * 10
  const stand = new HomeStandIn(dir, { now: HEAVY_NOW, sessions, asksGapMs: 100, timing: { clock } })
  stand.addTwenty()
  const longAnswer = 'The refund of a split payment goes back to each card in its share, the unit tests pass.\n'.repeat(1_200).slice(0, 99_900)
  for (const project of stand.projects) {
    if (project.chats.length === 0) continue
    project.model = { ...project.model!, tickets: [...project.model!.tickets, ...tickets] }
    stand.transcripts.set(project.chats[0]!.sessionId!, user.session.transcript)
  }
  const push = new PushScheduler({ now: clock, setTimeout: (run, after) => setTimeout(run, after / 10).unref(), clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout) })
  let sent = 0
  let patches = 0
  const phone = new LinkSender(
    'phone',
    'project',
    () => undefined,
    () => ({ id: 'desk', name: 'desk' }) as never,
    true,
    (_channel, payload, out) => {
      sent += 1
      if (JSON.stringify(payload).includes('"patch"')) patches += 1
      setImmediate(out)
      return true
    },
    () => true,
    () => true,
  )
  const [watch] = homeHandlers(push, () => stand.parts())
  try {
    const first = (await watch!.handle({} as never, { event: { sender: phone } as never })) as { result: { ok: boolean; value: { projects: unknown[] } } }
    expect(first.result.value.projects.length).toBe(20)
    let tick = 0
    await poll(10, POLL_FOR_MS, async () => {
      tick += 1
      const project = stand.projects[tick % stand.projects.length]!
      for (const { sessionId } of project.chats) stand.event(sessionId!, said(`Step ${tick}: the refund of a split payment goes back to each card in its share`, HEAVY_NOW + tick))
      if (tick % 11 === 0 && project.chats.length > 0) stand.event(project.chats[0]!.sessionId!, said(`${longAnswer}Step ${tick}`, HEAVY_NOW + tick))
      if (tick % 5 === 0) stand.tickets(project.id, [doneTicket('returns', tick, `Ticket ${tick}`, HEAVY_NOW), ...project.model!.tickets.slice(-tickets.length)])
      if (tick % 7 === 0) stand.ask(project.id, { ...project.asks, readyToCheck: [] })
      if (tick % 9 === 0 && project.autopilot !== null) stand.run(project.id, { ...project.autopilot, revision: tick })
    })
  } finally {
    phone.destroy()
    push.dispose()
  }
  // The scenario measures Projects that were built again and sent, by their patches.
  expect([sent > 3, patches > 3], `${sent} sent, ${patches} of them patches`).toEqual([true, true])
  await homeBuildCost(stand)
}

/** A PR of a Ticket branch as gh answers it: 20 commits, the Gate's comments, the agents' marks. */
function ticketPr(branch: string, n: number): Record<string, unknown> {
  const at = (minutes: number) => new Date(HEAVY_NOW - 86_400_000 + minutes * 60_000).toISOString()
  const oid = (k: number) => (n * 100 + k).toString(16).padStart(40, '0')
  return {
    number: 1000 + n,
    headRefName: branch,
    state: 'OPEN',
    createdAt: at(5),
    mergedAt: null,
    closedAt: null,
    headRefOid: oid(19),
    commits: Array.from({ length: 20 }, (_, k) => ({ oid: oid(k), committedDate: at(k * 30) })),
    comments: [0, 1, 2].map((k) => ({ author: { login: 'owner' }, body: k === 2 ? 'VERIFIED' : 'REJECTED: a finding', createdAt: at(k * 200 + 100) })),
    statusCheckRollup: [{ __typename: 'StatusContext', context: 'review', state: 'SUCCESS', createdAt: at(590) }],
    mergeCommit: null,
  }
}

/**
 * The paths of Tickets (worfy-ticket-path ticket 03): the reader polls the Tickets in work of the heavy Project — its
 * 5-minute poll every 100 ms here — while the path of a Ticket in Done is asked as the popover «path» asks it, a new one
 * each step. gh and git are stand-ins: a PR of 20 commits and 50 runs for each branch, the history of each Ticket file.
 */
async function ticketPaths(): Promise<void> {
  const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
  const root = user.workflow.root
  const git = async (_cwd: string, args: readonly string[]) => (args[0] === 'worktree' ? worktreeList() : '')
  const { model } = await readWorkflow({ root, claudeHome: user.claudeHome, env: async () => ({}), layout: fullLayout(root), git }, async (_cwd, ref) => JSON.stringify({ ...user.workflow.epicStatus, ref: ref ?? 'main' }))
  const runs = JSON.stringify(Array.from({ length: 50 }, (_, k) => ({ databaseId: k + 1, attempt: 1, name: 'ci', event: 'pull_request', headSha: k.toString(16).padStart(40, '0'), status: 'completed', conclusion: k % 4 === 0 ? 'failure' : 'success', createdAt: new Date(HEAVY_NOW - 86_400_000 + k * 600_000).toISOString(), startedAt: new Date(HEAVY_NOW - 86_400_000 + k * 600_000).toISOString(), updatedAt: new Date(HEAVY_NOW - 86_400_000 + k * 600_000 + 300_000).toISOString() })))
  const history = (spec: string): string => {
    const file = spec.replace('*', 'a-ticket')
    return [3, 2, 1]
      .flatMap((k) => [`\x1e${k.toString(16).padStart(40, '0')}\t2026-11-0${k}T10:00:00Z\t2026-11-0${k}T10:00:00Z\tTicket`, `diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, '@@ -4 +4 @@', `-Status: ${k === 1 ? 'open' : 'claimed'}`, `+Status: ${k === 1 ? 'claimed' : k === 2 ? 'blocked' : 'claimed'} 2026-11-0${k}T10:00Z`])
      .join('\n')
  }
  let tick: (() => Promise<void>) | null = null
  // The reader's clock: each step of the timer comes an interval after the last, so each poll has a new budget.
  let clock = HEAVY_NOW
  const reader = new TicketPathReader({
    projectRoot: () => root,
    profile: async () => ({ name: 'heavy', mode: 'full', finish: 'pr-green-ci', pipeline: DEFAULT_PIPELINE, account: 'owner', accountReason: null, crossMachineGate: null, reason: null }),
    // Each answer comes in a later turn of the loop, as a child process's output does.
    gh: async (_root, args) => {
      await turn()
      if (args[0] === 'pr') {
        const branch = args[args.indexOf('--head') + 1] ?? ''
        return JSON.stringify([ticketPr(branch, branch.length)])
      }
      return args.includes('--branch') ? runs : '[]'
    },
    git: async (_cwd, args) => {
      await turn()
      if (args.includes('--show-toplevel')) return { code: 0, stdout: `${root}\n.scratch/\n` }
      return args.includes('log') ? { code: 0, stdout: args.includes('--remotes') ? '' : history(String(args.at(-2))) } : { code: 0, stdout: '' }
    },
    tickets: async () => model.tickets,
    harnessHome: join(user.home, 'harness'),
    now: () => clock,
    schedule: (step) => {
      tick = step
      return () => (tick = null)
    },
  })
  const done = model.tickets.filter((ticket) => ticket.state === 'done')
  let asked = 0
  let read = 0
  reader.subscribe(() => (read += 1))
  const stop = reader.watch(projectId(0))
  try {
    await poll(100, POLL_FOR_MS, async () => {
      clock += POLL_INTERVAL_MS
      await tick?.()
      const ticket = done[asked++ % Math.max(done.length, 1)]
      if (ticket !== undefined) await reader.read(projectId(0), ticket)
    })
  } finally {
    stop()
    reader.dispose()
  }
  // The scenario measures paths that were read, not a reader that read nothing.
  expect(read).toBeGreaterThan(0)
}

/**
 * Results (worfy-results ticket 03): the list of the Workflow Project — its 40 Cards, 36 prototypes, the screenshots of
 * 300 Tickets and its Code stories — read when a window asks, then again on each move of the main branch, which comes
 * every 100 ms: the app reads a Project at most once a second, the scenario ten times as often. Each move is another
 * commit, so each read parses git's history anew; git is a stand-in, its answers as long as the fixture's history.
 */
async function resultsList(): Promise<void> {
  const root = user.workflow.root
  const epicStatus = async (_cwd: string, ref: string | null) => JSON.stringify({ ...user.workflow.epicStatus, ref: ref ?? 'main' })
  const read = await readWorkflow({ root, claudeHome: user.claudeHome, env: async () => ({}), layout: fullLayout(root), git: async (_cwd, args) => (args[0] === 'worktree' ? worktreeList() : '') }, epicStatus)
  let commit = 1
  const sha = (): string => commit.toString(16).padStart(40, '0')
  const files: string[] = []
  const shot = (ticket: { epic: string; num: number }, n: number) => {
    // Two screens, each in both themes: one screenshot each.
    const file = `${String(ticket.num).padStart(2, '0')}-shot-${Math.floor(n / 2)}-${n % 2 === 0 ? 'light' : 'dark'}.png`
    files.push(`${ticket.epic}/evidence/${file}`)
    return { kind: 'screenshot', verdict: 'pass' as const, ref: `\`../evidence/${file}\``, platform: 'mac', copy: 'dev', sha: 'abcdef1', scrub: null, line: 9 }
  }
  const tickets = read.model.tickets.map((ticket, n) =>
    n >= 300 ? ticket : { ...ticket, evidence: [{ index: 1, text: 'Shown', checked: true, manual: true, needs: null, errors: [], line: 8, state: 'verified' as const, reason: null, evidence: [0, 1, 2, 3].map((k) => shot(ticket, k)) }] },
  )
  const epics = read.model.epics.map((epic) => ({ ...epic, stories: Array.from({ length: 15 }, (_, n) => ({ kind: 'pr' as const, path: `${epic.epic}/stories/${String(n + 1).padStart(2, '0')}-story.md`, ticket: String(n + 1).padStart(2, '0'), version: 'v' })) }))
  for (const epic of epics) files.push(...epic.stories.map((story) => story.path))
  const model = (): WorkflowModel => ({ ...read.model, epics, tickets, source: { ref: 'refs/remotes/origin/main', sha: sha(), updatedAt: null, notice: null } })
  const added = files.map((file, n) => `@${String(Math.floor(HEAVY_NOW / 1000) - n * 60)}\n\n.scratch/${file}\n`).join('')
  const versions = user.results.prototypes.map((file, n) => `@${String(Math.floor(HEAVY_NOW / 1000) - n * 600)}\n\n:000000 100644 ${'0'.repeat(40)} ${'2'.repeat(40)} A\t${file}\n`).join('')
  const git = async (_cwd: string, args: readonly string[]): Promise<string> => {
    if (args[0] === 'rev-parse') return `${root}\n`
    if (args[0] === 'for-each-ref') return `refs/remotes/origin/main\0${sha()}\0\0${String(Math.floor(HEAVY_NOW / 1000))}\n`
    if (args.includes('--diff-filter=A')) return added
    if (args.includes('--raw')) return versions
    // Every prototype on disk is the version main has.
    if (args[0] === 'hash-object') return args.slice(args.indexOf('--') + 1).map(() => `${'2'.repeat(40)}\n`).join('')
    return ''
  }
  let moved: ((at: string) => void) | null = null
  const id = 'heavy-0000000a'
  const cards = new CardStore({ dataDirOf: () => user.results.dataDir, projectIds: () => [id], watch: false })
  const hub = new ResultsHub(
    new ResultSources({
      project: () => ({ id, root, dataDir: user.results.dataDir }),
      layout: async () => ({ ...fullLayout(root), finish: 'pr-green-ci' }),
      cards,
      nodes: () => [],
      workflow: { open: async () => model(), close: async () => true, model: async () => model() },
      git,
      topicsPollMs: 200,
      onMainMoved: (listener) => ((moved = listener), () => void (moved = null)),
      onStorySaved: () => () => undefined,
    }),
    { gapMs: 100, now: () => performance.now() },
  )
  try {
    const first = await hub.subscribe(id, 'window', () => undefined)
    expect(first.length).toBeGreaterThan(500)
    await poll(100, POLL_FOR_MS, async () => {
      commit += 1
      moved?.(root)
    })
    await vi.waitFor(() => expect(hub.reads).toBeGreaterThan(3), { timeout: ms(5000), interval: 50 })
  } finally {
    hub.close()
    await cards.close()
  }
}

/**
 * The smaller copies of a phone's grid (worfy-mobile ticket 27): `results.file` for 60 Card pictures of 1 MB in one go,
 * again and again; the heaviest screenshot of this repository's evidence/ has 0.9 MB. The hidden renderer is a stand-in: main
 * copies the bytes into its message, and gets a copy of 80 KB back after 20 ms. Each answer is put into a message of the Link.
 */
async function smallPictures(): Promise<void> {
  const id = 'grid-0000000b'
  const stamp = '0123456789abcdef'
  const dir = join(await mkdtemp(join(base, 'small-pictures-')), 'card-pictures')
  await mkdir(dir)
  const picture = Buffer.alloc(1024 * 1024, 7)
  const image = (n: number) => ({ status: 'picture', stamp, light: `c${n}.${stamp}.light.png`, dark: null, gaveUp: false }) as const
  for (let n = 0; n < 60; n++) await writeFile(join(dir, image(n).light), picture)
  const origin = { session: null, epic: null, ticket: null, pr: null, topic: null }
  const deps: ResultFilesDeps = {
    hasProject: () => true,
    result: async (_projectId, resultId) => ({ id: resultId, kind: 'card', title: resultId, at: new Date(HEAVY_NOW).toISOString(), origin, image: image(Number(resultId.slice(6))), open: { kind: 'card', cardId: resultId.slice(5) } }),
    cardPictures: async () => ({ dir, names: CARD_PICTURE_FILE_PATTERN, limit: RESULT_FILE_LIMIT_BYTES }),
    evidence: async () => null,
    prototypeTopic: async () => null,
    resize: async (bytes, width) => {
      serialize({ id: 1, width, bytes })
      await delay(20)
      return { bytes: new Uint8Array(80 * 1024), type: 'image/jpeg' }
    },
  }
  await poll(100, POLL_FOR_MS, async () => {
    const sent = await Promise.all(
      Array.from({ length: 60 }, async (_, n) => {
        const answer = await readResultFileChunk(deps, { projectId: id, resultId: `card:c${n}`, part: 'light-small', offset: 0, length: CARD_FILE_CHUNK_BYTES })
        expect(answer.status).toBe('file')
        return JSON.stringify(answer).length
      }),
    )
    expect(Math.max(...sent)).toBeLessThan(120 * 1024)
  })
}

/** Every source at once, on live streaming. */
async function allAtOnce(): Promise<void> {
  // Settled, not raced: a source that fails leaves none of the others running into the next test.
  const settled = await Promise.allSettled([subagents(), bindingSignals(), registrySessions(), flightRecorder(0), ticketsAndStages(), autoArchive(), limits(0), docsWatch()])
  for (const result of settled) if (result.status === 'rejected') throw result.reason
}

const SCENARIOS: readonly [string, () => Promise<void>][] = [
  ['subagents', subagents],
  ['binding-signals', bindingSignals],
  ['registry-sessions', registrySessions],
  ['flight-recorder', () => flightRecorder()],
  ['tickets-and-stages', ticketsAndStages],
  ['auto-archive', autoArchive],
  ['limits', () => limits()],
  ['docs-watch', docsWatch],
  ['session-fork', sessionFork],
  ['asks-hub', asksHub],
  ['home', homeWatched],
  ['ticket-path', ticketPaths],
  ['results-list', resultsList],
  ['results-small-pictures', smallPictures],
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
// Not where CI runs the changed tests again by their names (WORFY_TESTS_BY_NAME, set by that step of ci.yml): it skips the scenarios on purpose.
afterAll(() => {
  if (process.env.WORFY_TESTS_BY_NAME === undefined && process.env.CI === 'true' && process.platform === 'linux' && results.size < SCENARIOS.length) {
    throw new Error(`[perf] ${results.size} of ${SCENARIOS.length} budget scenarios ran on Linux in CI`)
  }
})

describe.skipIf(!RUNS_SCENARIOS)('the main-thread budget on the heavy-user fixture (Linux in CI and pnpm test:perf only)', () => {
  beforeAll(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-budget-')))
    indexWorker = (await bundleIndexWorker(base)).file
    forkWorker.file = join(base, 'fork-worker.mjs')
    await bundleForkWorker(forkWorker.file)
    writeForkSource()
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
    // The speed of the machine at the start of the run, right before and right after each run of the
    // scenario, and the median of them: the load of a shared machine changes within a run, and one
    // slow probe must not set the scale.
    const started = performance.now()
    const speeds = [speedMs]
    const runs: Blocks[] = []
    let verdict: Verdict
    for (;;) {
      const runStarted = performance.now()
      speeds.push(machineSpeedMs())
      const streaming = startStreaming(user)
      try {
        runs.push(await measureBlocks(scenario))
      } finally {
        await streaming.stop()
      }
      speeds.push(machineSpeedMs())
      console.info(reportLine(runs.length === 1 ? name : `${name} (run ${runs.length})`, runs.at(-1)!, medianOf(speeds)))
      verdict = judge(name, bestOf(runs), known.get(name) ?? null, { checkP99: checkP99(), speedMs: medianOf(speeds) })
      // Another run only after a red one, and only while it fits in the test's time limit with room to spare.
      const runMs = performance.now() - runStarted
      if (verdict.ok || runs.length >= SCENARIO_RUNS || performance.now() - started + 1.5 * runMs > SCENARIO_LIMIT_MS) break
    }
    const speed = medianOf(speeds)
    const best = bestOf(runs)
    results.set(name, best)
    if (runs.length > 1) console.info(`[perf] ${name}: best of ${runs.length} runs: p99 ${best.p99Ms} ms, max ${best.maxMs} ms (machine speed ${speed} ms)`)
    for (const note of verdict.notes) console.info(`[perf] ${note}`)
    if (!verdict.ok) console.info(`[perf] to record as known: ${JSON.stringify({ scenario: name, maxMs: best.maxMs, p99Ms: best.p99Ms, speedMs: speed })}`)
    expect(verdict.failures).toEqual([])
  })

  // worfy-polish ticket 216: an Orchestrator's Session of thousands of Subagents, open in a window, writes every few
  // seconds, and each write is one read of its Subagents push — the transcript index's answer, its cut for the window,
  // the scheduler's compare with the last answer and the send. Each read held the app's main thread 760–830 ms. One read
  // is one task of the main thread: it holds it no longer than the budget's 50 ms (ADR-0116, scaled by the machine's speed).
  describe('the Subagents push of a long Session', () => {
    let session: LongSession
    let index: WorkerIndex
    let push: PushScheduler
    /** How many reads of the Subagents the push made, how many updates the window was sent, and the bytes of the last one and of the whole answer. */
    const counts = { reads: 0, sent: 0, bytes: 0, whole: 0 }

    beforeAll(async () => {
      session = writeLongSession(join(base, 'long-session'), { seed: 216, agents: 2400, running: 5, bulkBytes: 8 * 1024 * 1024 })
      const folder = join(base, 'unwatched-index')
      await mkdir(folder)
      // The index with no watch: a write is seen at the next question, with no event of the file system to wait for.
      const worker = (await bundleIndexWorker(folder, UNWATCHED_INDEX_WORKER)).file
      index = new WorkerIndex(() => new Worker(worker, { workerData: { home: session.claudeHome }, name: 'worfy transcript index' }))
      const reader = new SubagentReader({ index: index.port, processState: async () => 'alive' })
      const read = reader.session.bind(reader)
      reader.session = async (path) => {
        const answer = await read(path)
        counts.reads += 1
        return answer
      }
      const registry = new ClaudeHomeRegistry({ home: session.claudeHome, listWorktrees: async (root) => [root], isAlive: async () => true })
      push = new PushScheduler()
      const handlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), reader, () => [{ path: session.projectRoot }], undefined, undefined, undefined, undefined, push)
      // A window: what it is sent is serialized, as Electron's IPC serializes it in main.
      const window = Object.assign(new EventEmitter(), {
        id: 1,
        isDestroyed: () => false,
        send: (_channel: string, payload: unknown) => {
          counts.bytes = serialize(payload).length
          counts.sent += 1
        },
      })
      const watch = handlers.find((handler) => handler.channel.name === 'claudeHome.watchSubagents')!
      counts.whole = serialize(await watch.handle({ projectRoot: session.projectRoot, sessionId: session.sessionId }, { event: { sender: window } as never })).length
    })

    afterAll(async () => {
      push?.dispose()
      await index?.close()
    })

    /** The longest block while the push reads once after `write` — and sends, when `sends`. */
    async function onePush(write: () => Promise<void>, sends: boolean): Promise<Blocks> {
      const { reads, sent } = counts
      return measureBlocks(async () => {
        await write()
        touchSession(push, session.sessionId)
        while (counts.reads === reads || (sends && counts.sent === sent)) await delay(5)
        // What the read set going after its answer — the cut, the compare, the send — ends in the same task.
        await delay(20)
      })
    }

    it('holds the main thread at most 50 ms in one read after a write of the Session or of one of its Subagents', async () => {
      const speeds = [speedMs]
      const runs: number[] = []
      let limit: number
      for (let n = 1; ; n++) {
        speeds.push(machineSpeedMs())
        // A write of the Session's own transcript changes no Subagent; one of a running Subagent changes that one.
        const ofSession = await onePush(() => appendToSession(session, n), false)
        const ofSubagent = await onePush(() => appendToSubagent(session, session.running[0]!, n), true)
        speeds.push(machineSpeedMs())
        runs.push(Math.max(ofSession.maxMs, ofSubagent.maxMs))
        limit = BUDGET.p99Ms * budgetScale(medianOf(speeds))
        console.info(`[perf] subagents push of a long Session${n === 1 ? '' : ` (run ${n})`}: one read after a write of the Session ${ofSession.maxMs} ms, of a Subagent ${ofSubagent.maxMs} ms (limit ${limit.toFixed(1)} ms, machine speed ${medianOf(speeds)} ms); sent ${counts.bytes} bytes of the whole ${counts.whole}`)
        // Another run only after a red one (ADR-0116, point 6).
        if (Math.min(...runs) <= limit || n >= SCENARIO_RUNS) break
      }
      expect(Math.min(...runs)).toBeLessThanOrEqual(limit)
      // The window is sent what changed: the one Subagent, the others by their index (src/main/push/handlers.ts).
      expect(counts.bytes).toBeLessThan(counts.whole / 100)
    })
  })

  // worfy-polish ticket 619: the same push for a Linked machine, with 3000 Subagents, 25 000 signals and 60 MB of text
  // (test/contract/perf/linked-answer.ts). Each text goes through Masking in main, and all of them did in one go: the main
  // thread stood 15-17 s at each read, and the link broke for it. No block is longer than the budget's 200 ms (scaled by
  // the machine's speed) at the first answer, and after a restart of the transcript index, whose objects are all new.
  // Each read takes its answer from bytes, as main takes one from the worker of the index; the read of the files is not here.
  describe('the Subagents push of a long Session for a Linked machine', () => {
    const input = { projectRoot: '', sessionId: '61900000-0000-4000-8000-000000000619' }
    let bytes: Buffer
    let table: PlaceholderTable
    let handlers: HandlerModule
    const push = new PushScheduler()

    beforeAll(async () => {
      input.projectRoot = join(base, 'linked-session')
      await mkdir(input.projectRoot)
      bytes = serialize(linkedAnswer())
      table = linkedTable(300)
      const reader = new SubagentReader()
      reader.session = async () => deserialize(bytes) as LinkedAnswer
      const registry = new ClaudeHomeRegistry({ home: join(input.projectRoot, 'home'), listWorktrees: async (root) => [root], isAlive: async () => true })
      registry.transcriptPath = async () => join(input.projectRoot, 'session.jsonl')
      const masking: HistoryMasking = {
        settings: () => ({ level: 'secrets' }),
        store: { table: () => PlaceholderTable.restore(table.snapshot()), saveTable: (_session, next) => void (table = PlaceholderTable.restore(next.snapshot())) },
      }
      handlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), reader, () => [{ path: input.projectRoot }], undefined, undefined, undefined, undefined, push, async () => masking)
    })

    afterAll(() => push.dispose())

    /** The Linked machine subscribes and is answered, as the IPC wrapper checks the answer and the link writes it. */
    async function answered(): Promise<{ value: LinkedAnswer & { truncated?: boolean }; blocks: Blocks }> {
      let value: LinkedAnswer | undefined
      const blocks = await measureBlocks(async () => {
        // The meter counts from its first tick on: a block that begins before it would not be seen.
        await delay(50)
        const client = Object.assign(new EventEmitter(), { id: `link:${randomUUID()}`, isDestroyed: () => false, send: () => undefined, deliver: () => true })
        const handler = handlers.find(({ channel }) => channel.name === 'claudeHome.watchSubagents')!
        const answer = (await handler.handle(input, { event: { sender: client } as never })) as { result: { ok: true; value: LinkedAnswer } }
        const parsed = await claudeHomeWatchSubagents.output.safeParseAsync(answer)
        expect(parsed.success).toBe(true)
        expect(JSON.stringify({ t: 'result', id: 1, result: parsed.data }).length).toBeGreaterThan(1_000_000)
        value = answer.result.value
        client.emit('destroyed')
        await delay(20)
      })
      return { value: value!, blocks }
    }

    it('holds the main thread at most 200 ms at the first answer, when the table grew, and after a restart of the index', { timeout: ms(120_000) }, async () => {
      const speeds = [speedMs]
      const longest: Record<string, number> = {}
      for (const name of ['the first answer', 'the next one, the table grown by the first', 'after a restart of the index']) {
        speeds.push(machineSpeedMs())
        const { value, blocks } = await answered()
        expect(value.files).toHaveLength(LINKED_ANSWER.agents)
        longest[name] = blocks.maxMs
        console.info(`[perf] the Subagents of a long Session for a Linked machine, ${name}: longest block ${blocks.maxMs} ms, p99 ${blocks.p99Ms} ms, ${(blocks.durationMs / 1000).toFixed(1)} s in all`)
      }
      const limit = BUDGET.maxMs * budgetScale(medianOf(speeds))
      expect(Object.entries(longest).filter(([, maxMs]) => maxMs > limit)).toEqual([])
    })
  })

  // worfy-agent-turn ticket 11: the Sequence view of a turn of 5638 calls (test/contract/perf/big-turn.ts, the
  // shape of the largest turn the Epic's measure found) asks for the turn and then follows it. The worker of the
  // transcript index reads the Session's transcript and the files of its 60 Subagents, about 72 MB, and builds the model
  // (ticket 04); main only gets the finished model from it and sends it to the window. Neither the ask nor a push after
  // a Subagent's file grew holds the main thread longer than the budget's 50 ms (ADR-0116, point 7; scaled by the
  // machine's speed): the read of the turn does not block main.
  describe('the read of a big turn in the worker', () => {
    const SESSION = 'b16b16b1-0000-4000-8000-0000000000a1'
    let turn: BigTurn
    let projectRoot: string
    let index: WorkerIndex
    let push: PushScheduler
    let handlers: HandlerModule
    /** How many updates the window was sent, the bytes of the last one, and the turn it last got. */
    const counts = { sent: 0, bytes: 0 }
    /** The turns asked of the worker's port, and of this thread's reader (localTurnIndex), which must stay unasked. */
    const asked = { worker: 0, inMain: 0 }
    let localSpy: { mockRestore(): void } | undefined
    let last: AgentTurnAnswer | null = null
    /** A window: what it is sent is serialized, as Electron's IPC serializes it in main. */
    let window: EventEmitter & { id: number; isDestroyed(): boolean; send(channel: string, payload: unknown): void }
    const input = (): { projectRoot: string; sessionId: string; turn: { at: number } } => ({ projectRoot, sessionId: SESSION, turn: { at: turn.start } })
    const handlerOf = (channel: string) => handlers.find((handler) => handler.channel.name === channel)!

    beforeAll(async () => {
      const root = join(base, 'big-turn')
      const home = join(root, 'home', '.claude')
      projectRoot = join(root, 'repos', 'workflow')
      await mkdir(projectRoot, { recursive: true })
      turn = writeBigTurn(home, { sessionId: SESSION, projectRoot, end: HEAVY_NOW })
      const folder = join(root, 'unwatched-index')
      await mkdir(folder)
      // The index with no watch: a write is seen at the next question, with no event of the file system to wait for.
      const worker = (await bundleIndexWorker(folder, UNWATCHED_INDEX_WORKER)).file
      index = new WorkerIndex(() => new Worker(worker, { workerData: { home }, name: 'worfy transcript index' }))
      const registry = new ClaudeHomeRegistry({ home, listWorktrees: async (each) => [each], isAlive: async () => true })
      push = new PushScheduler()
      handlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), undefined, () => [{ path: projectRoot }], undefined, undefined, undefined, undefined, push, undefined, {
        agentTurn: (path, question, journal) => {
          asked.worker += 1
          return index.port.agentTurn(path, question, journal)
        },
      })
      // A read in this thread would go through localTurnIndex: counted, so the test sees it was never used.
      const local = localTurnIndex.agentTurn
      localSpy = vi.spyOn(localTurnIndex, 'agentTurn').mockImplementation((...args) => {
        asked.inMain += 1
        return local(...args)
      })
      window = Object.assign(new EventEmitter(), {
        id: 1,
        isDestroyed: () => false,
        send: (_channel: string, payload: unknown) => {
          counts.bytes = serialize(payload).length
          counts.sent += 1
          last = (payload as { result?: { ok: boolean; value?: AgentTurnAnswer } }).result?.value ?? last
        },
      })
    })

    afterAll(async () => {
      localSpy?.mockRestore()
      push?.dispose()
      await index?.close()
    })

    /** The calls of a turn's answer: the Session's own and its Subagents' steps. */
    const callsOf = (answer: AgentTurnAnswer): number =>
      (answer.turn?.sections.flatMap((section) => section.calls).length ?? 0) + answer.subagents.flatMap((subagent) => (subagent.turns ?? []).flatMap((each) => each.sections.flatMap((section) => section.calls))).length

    /** Runs `once` until its longest block is within the budget, at most SCENARIO_RUNS times; the best of them and the limit. */
    async function withinBudget(name: string, once: (n: number) => Promise<Blocks>): Promise<{ best: number; limit: number }> {
      const speeds = [speedMs]
      const runs: number[] = []
      let limit: number
      for (let n = 1; ; n++) {
        speeds.push(machineSpeedMs())
        const blocks = await once(n)
        speeds.push(machineSpeedMs())
        runs.push(blocks.maxMs)
        limit = BUDGET.p99Ms * budgetScale(medianOf(speeds))
        console.info(`[perf] ${name}${n === 1 ? '' : ` (run ${n})`}: the longest block ${blocks.maxMs} ms (limit ${limit.toFixed(1)} ms, machine speed ${medianOf(speeds)} ms); sent ${counts.bytes} bytes`)
        // Another run only after a red one (ADR-0116, point 6).
        if (Math.min(...runs) <= limit || n >= SCENARIO_RUNS) break
      }
      return { best: Math.min(...runs), limit }
    }

    it('the ask of the turn: the worker reads it whole, and main holds its thread at most 50 ms while it takes the model and answers the window', async () => {
      /** How long this thread — main, in the app — was busy over each ask, ms: in pieces or not, the read of the files is not its work. */
      const busy: number[] = []
      const { best, limit } = await withinBudget('the ask of a big turn', () =>
        measureBlocks(async () => {
          const before = performance.eventLoopUtilization()
          const answer = (await handlerOf('claudeHome.agentTurn').handle(input(), { event: { sender: window } as never })) as AgentTurnAnswer
          // What Electron's IPC does with the answer in main.
          counts.bytes = serialize(answer).length
          last = answer
          busy.push(performance.eventLoopUtilization(before).active)
        }),
      )
      console.info(`[perf] the ask of a big turn: main busy ${busy.map((ms) => ms.toFixed(1)).join(', ')} ms in all over the ask`)
      expect(best).toBeLessThanOrEqual(limit)
      expect(Math.min(...busy)).toBeLessThanOrEqual(limit)
      // And by its path: each ask went to the worker's port, none to this thread's reader.
      expect(asked.worker).toBe(busy.length)
      expect(asked.inMain).toBe(0)
      // The window got the whole turn: every call of it, as a model, not the 72 MB of its files.
      expect(last?.found).toBe(true)
      expect(callsOf(last!)).toBe(BIG_TURN.calls)
      expect(counts.bytes).toBeLessThan(turn.subagentBytes / 20)
    })

    it('a push of the turn after a Subagent took one more step holds the main thread at most 50 ms', async () => {
      const watched = (await handlerOf('claudeHome.watchAgentTurn').handle(input(), { event: { sender: window } as never })) as { result: { ok: boolean; value: AgentTurnAnswer } }
      expect(callsOf(watched.result.value)).toBe(BIG_TURN.calls)
      const agentId = turn.agentIds.at(-1)!
      const file = join(turn.subagents, `agent-${agentId}.jsonl`)
      const { best, limit } = await withinBudget('a push of a big turn', (n) => {
        const { sent } = counts
        return measureBlocks(async () => {
          // One more step of the last Subagent, after its end: the turn grows by one call.
          const at = new Date(turn.end + n * 1000).toISOString()
          const step = `toolu_big_more_${n}`
          await appendFile(file, `${JSON.stringify({ isSidechain: true, sessionId: SESSION, agentId, cwd: projectRoot, type: 'assistant', uuid: `${agentId}-more-${n}`, timestamp: at, message: { id: `msg_${step}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'tool_use', id: step, name: 'Read', input: { file_path: `src/more-${n}.ts` } }] } })}\n`)
          touchSession(push, SESSION)
          while (counts.sent === sent) await delay(5)
          // What the push set going after its answer — the compare, the send — ends in the same task.
          await delay(20)
        })
      })
      expect(best).toBeLessThanOrEqual(limit)
      expect(callsOf(last!)).toBeGreaterThan(BIG_TURN.calls)
      expect(asked.inMain).toBe(0)
      await handlerOf('claudeHome.unwatchAgentTurn').handle(input(), { event: { sender: window } as never })
    })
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
    const verdict = judge('block', blocks, null, { checkP99: false, speedMs: REFERENCE.speedMs })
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
  /** The reference runner itself: the budget is 50 ms and 200 ms as the owner set it. */
  const reference = { checkP99: true, speedMs: REFERENCE.speedMs }

  it('pins the rule: the budget, the reference runner, the noise margin, the runs and the speed bounds', async () => {
    expect(BUDGET).toEqual({ p99Ms: 50, maxMs: 200 })
    expect(REFERENCE).toEqual({ run: '46697301979', speedMs: 14.5 })
    expect(REFERENCE.run).toBe(RECORDED_NOISE.run)
    // CI checks the 50 ms part: turning it off is a decision (the CI noise rule), and its numbers say it stands.
    expect(RECORDED_NOISE.checksP99).toBe(true)
    expect(checksP99(RECORDED_NOISE.emptyP99Ms, undefined)).toBe(RECORDED_NOISE.checksP99)
    expect(NOISE_MARGIN).toEqual({ share: 0.5, floorMs: 25 })
    expect(SCENARIO_RUNS).toBe(3)
    expect(SPEED_SCALE).toEqual({ min: 1, max: 2 })
    // Every known file was measured on the reference runner.
    for (const file of (await readKnown()).values()) expect(file.speedMs, file.scenario).toBe(REFERENCE.speedMs)
  })

  it('without a known violation: red on a block over 200 ms, and on p99 over 50 ms only when that is checked', () => {
    expect(judge('s', { maxMs: 200, p99Ms: 50 }, null, reference).ok).toBe(true)
    expect(judge('s', { maxMs: 201, p99Ms: 10 }, null, reference).ok).toBe(false)
    expect(judge('s', { maxMs: 100, p99Ms: 51 }, null, reference).ok).toBe(false)
    expect(judge('s', { maxMs: 100, p99Ms: 51 }, null, { ...reference, checkP99: false }).ok).toBe(true)
    // A faster machine keeps the owner's numbers.
    expect(judge('s', { maxMs: 100, p99Ms: 51 }, null, { ...reference, speedMs: 10 }).ok).toBe(false)
  })

  it('without a known violation: scales the budget by the speed of the machine against the reference runner', () => {
    // A runner 1.5 times slower than the reference: the budget is 75 ms and 300 ms there.
    const slower = { ...reference, speedMs: REFERENCE.speedMs * 1.5 }
    expect(budgetScale(slower.speedMs)).toBe(1.5)
    expect(judge('s', { maxMs: 300, p99Ms: 75 }, null, slower).ok).toBe(true)
    const red = judge('s', { maxMs: 301, p99Ms: 75.1 }, null, slower)
    expect(red.failures).toEqual([
      's: a block of 301 ms, over the budget of 300 ms (50 / 200 ms on the reference runner × speed 1.50)',
      's: p99 75.1 ms, over the budget of 75 ms (50 / 200 ms on the reference runner × speed 1.50)',
    ])
    // Never by more than 2: a probe ten times slower gives 100 ms and 400 ms.
    expect(judge('s', { maxMs: 400, p99Ms: 100 }, null, { ...reference, speedMs: REFERENCE.speedMs * 10 }).ok).toBe(true)
    expect(judge('s', { maxMs: 401, p99Ms: 100 }, null, { ...reference, speedMs: REFERENCE.speedMs * 10 }).ok).toBe(false)
  })

  it('with a known violation: red only past the saved number plus 50 % or 25 ms, whichever is more', () => {
    // 1000 ms saved: the margin is 50 % (500 ms); 300 ms saved: 50 % is 150 ms.
    expect(allowance(1000)).toBe(1500)
    expect(judge('heavy', { maxMs: 1500, p99Ms: 450 }, saved, same).ok).toBe(true)
    const grown = judge('heavy', { maxMs: 1501, p99Ms: 300 }, saved, same)
    expect(grown.ok).toBe(false)
    expect(grown.failures.join('\n')).toMatch(/ticket 04/)
    expect(judge('heavy', { maxMs: 1000, p99Ms: 451 }, saved, same).ok).toBe(false)
    // A small saved number: 25 ms is more than 50 % of 30 ms.
    const small: KnownViolation = { ...saved, maxMs: 250, p99Ms: 30 }
    expect(judge('heavy', { maxMs: 250, p99Ms: 55 }, small, same).ok).toBe(true)
    expect(judge('heavy', { maxMs: 250, p99Ms: 55.1 }, small, same).ok).toBe(false)
  })

  it('turns red on a scenario three times slower than its known number on the same machine', () => {
    // The smallest saved number of test/perf/known/ (flight-recorder p99, 47.3 ms) and a larger one, on the reference runner.
    const flight: KnownViolation = { scenario: 'flight-recorder', ticket: '10', maxMs: 223.8, p99Ms: 47.3, speedMs: REFERENCE.speedMs }
    expect(judge('flight-recorder', { maxMs: 223.8 * 3, p99Ms: 47.3 }, flight, reference).ok).toBe(false)
    expect(judge('flight-recorder', { maxMs: 223.8, p99Ms: 47.3 * 3 }, flight, reference).ok).toBe(false)
    // Three times slower on a runner 1.54 times slower too: red as well.
    const slow = { ...reference, speedMs: 22.3 }
    expect(judge('flight-recorder', { maxMs: 223.8 * 3 * 1.54, p99Ms: 47.3 }, flight, slow).ok).toBe(false)
    expect(judge('flight-recorder', { maxMs: 223.8, p99Ms: 47.3 * 3 * 1.54 }, flight, slow).ok).toBe(false)
    // A scenario without a file, within the budget at 24.2 ms (binding-signals), three times slower: over 50 ms.
    expect(judge('binding-signals', { maxMs: 78.9, p99Ms: 24.2 * 3 }, null, reference).ok).toBe(false)
  })

  it('passes every scenario of both Linux CI runs: the reference run and a runner 1.54 times slower', () => {
    const files = new Map<string, KnownViolation>(
      [
        { scenario: 'subagents', ticket: '04', maxMs: 249, p99Ms: 135.6 },
        { scenario: 'all-at-once', ticket: '05', maxMs: 300.4, p99Ms: 239.4 },
        { scenario: 'limits', ticket: '09', maxMs: 311.9, p99Ms: 204.3 },
        { scenario: 'flight-recorder', ticket: '10', maxMs: 223.8, p99Ms: 47.3 },
      ].map((file) => [file.scenario, { ...file, speedMs: REFERENCE.speedMs }]),
    )
    // [scenario, p99, max, machine speed]: every try of each run, its [perf] lines.
    const runs: Record<string, [string, number, number, number][]> = {
      '46697301979': [
        ['subagents', 100.6, 249, 13.1],
        ['subagents', 135.6, 242.8, 13.7],
        ['binding-signals', 24.2, 78.9, 14.7],
        ['registry-sessions', 0.9, 1.1, 15],
        ['flight-recorder', 47.3, 223.8, 14.7],
        ['tickets-and-stages', 9.5, 18.3, 14.4],
        ['auto-archive', 0.7, 1, 14.1],
        ['limits', 204.3, 311.9, 14.1],
        ['docs-watch', 1.7, 1.7, 14.2],
        ['all-at-once', 239.4, 300.4, 14.3],
      ],
      '46706889574': [
        ['subagents', 168.9, 368.5, 22.3],
        ['binding-signals', 56.3, 153.2, 22.3],
        ['binding-signals', 76.6, 139.6, 22.3],
        ['registry-sessions', 1.1, 1.3, 21.3],
        ['flight-recorder', 106.3, 343.4, 22.3],
        ['flight-recorder', 99.1, 310.6, 22.3],
        ['tickets-and-stages', 17.5, 58.1, 21.2],
        ['auto-archive', 1.2, 2.2, 22.3],
        ['limits', 142.8, 607.6, 22],
        ['limits', 216.2, 477.6, 21.9],
        ['docs-watch', 1.1, 1.1, 22.3],
        ['all-at-once', 241.9, 485.7, 21.5],
      ],
    }
    // Each try alone is green: none of them needs the best of runs.
    for (const [run, tries] of Object.entries(runs)) {
      for (const [scenario, p99Ms, maxMs, speed] of tries) {
        expect({ run, scenario, failures: judge(scenario, { p99Ms, maxMs }, files.get(scenario) ?? null, { checkP99: true, speedMs: speed }).failures }).toEqual({ run, scenario, failures: [] })
      }
    }
  })

  it('takes the lowest p99 and the lowest longest block of the runs', () => {
    expect(bestOf([{ p99Ms: 76.6, maxMs: 139.6 }, { p99Ms: 56.3, maxMs: 153.2 }])).toEqual({ p99Ms: 56.3, maxMs: 139.6 })
    expect(bestOf([{ p99Ms: 10, maxMs: 20 }])).toEqual({ p99Ms: 10, maxMs: 20 })
    expect(() => bestOf([])).toThrow()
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

  it('scales the saved numbers and their margin by the speed of the machine', () => {
    // Measured where the workload took 100 ms; this machine takes 150 ms: the known 1000 ms is 1500 ms here, the limit 2250 ms.
    const verdict = judge('heavy', { maxMs: 2251, p99Ms: 600 }, saved, { ...same, speedMs: 150 })
    expect(verdict.failures).toEqual(['heavy: the longest block 2251 ms, over the known 1500 ms (1000 ms saved × speed 1.50) plus the noise margin: limit 2250 ms (ticket 04)'])
    expect(judge('heavy', { maxMs: 2250, p99Ms: 675 }, saved, { ...same, speedMs: 150 }).ok).toBe(true)
    expect(judge('heavy', { maxMs: 2250, p99Ms: 675.1 }, saved, { ...same, speedMs: 150 }).ok).toBe(false)
    // The 25 ms floor is reference ms too: a saved 30 ms on a machine twice as slow is (30 + 25) × 2 = 110 ms, not 60 + 30.
    const small: KnownViolation = { ...saved, maxMs: 250, p99Ms: 30 }
    expect(judge('heavy', { maxMs: 250, p99Ms: 110 }, small, { ...same, speedMs: 200 }).ok).toBe(true)
    expect(judge('heavy', { maxMs: 250, p99Ms: 110.1 }, small, { ...same, speedMs: 200 }).ok).toBe(false)
  })

  it('bounds the speed scale to 1–2, so one slow probe cannot hide a regression', () => {
    // A probe ten times slower than the saved one scales by 2, not 10: the known 1000 ms is 2000 ms, the limit 3000 ms.
    expect(speedScale(100, 1000)).toBe(SPEED_SCALE.max)
    expect(judge('heavy', { maxMs: 3000, p99Ms: 300 }, saved, { ...same, speedMs: 1000 }).ok).toBe(true)
    expect(judge('heavy', { maxMs: 3001, p99Ms: 300 }, saved, { ...same, speedMs: 1000 }).ok).toBe(false)
    // A faster machine keeps the saved numbers of the Linux CI runner: the Mac probes at 10.5 ms against its 14.5 ms,
    // yet its p99 of limits was 207 ms against 204 ms there — scaled down, it would be red without a change of code.
    expect(speedScale(14.5, 10.5)).toBe(1)
    expect(speedScale(100, 10)).toBe(SPEED_SCALE.min)
    expect(judge('heavy', { maxMs: 1500, p99Ms: 300 }, saved, { ...same, speedMs: 10 }).ok).toBe(true)
    expect(judge('heavy', { maxMs: 1501, p99Ms: 300 }, saved, { ...same, speedMs: 10 }).ok).toBe(false)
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
