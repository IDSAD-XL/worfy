// What the main thread spends taking each answer of the transcript index's worker (worfy-polish ticket 249), on the
// heavy-user fixture (test/contract/perf/heavy-user.ts: a long Session of an Orchestrator with its Subagents, and the
// other Projects of the user), with the index in its worker as the app runs it. The services that ask the index —
// the Limits ledger (a week, a Run, a cache loss) with the Bindings, the Flight Recorder of a live Run, the Subagents of
// the Session and Work track — ask it once as the app does; every question they asked is then asked again alone, and
// the meter takes the main thread's longest block over it (longestBlock: the lateness of a 1 ms timer, so a block
// outside any callback counts too — the deserialization of a cloned message from a worker is one). Beside it: how long
// the thread was busy in all over the question, the bytes of the answer serialized, how many objects and arrays it
// holds, and what one v8.deserialize of it costs here. A second part asks for the whole Subagent tree and the Binding
// signals of a long Session of 2400 Subagents (test/contract/perf/long-session.ts), as a window's first subscription does.
//
// The old turn of the Sequence view (`agentTurn`) is not measured here: its own scenario in
// test/contract/main-thread-budget.test.ts holds the ask of a turn of 5638 calls to the budget's 50 ms.
//
// It runs on demand only — it writes the fixture (about 150 MB at scale 1) and its numbers depend on the machine:
//
//   WORFY_MEASURE_INDEX_ANSWERS=1 node scripts/vitest-electron.mjs test/contract/transcript-index-answer-cost.test.ts
//
// The numbers go to test-results/transcript-index-answer-cost.txt (WORFY_MEASURE_OUT names another file);
// WORFY_PERF_SCALE sets the fixture's scale (1 by default). The run is red when a method's longest block is 50 ms or
// more (the ticket's bound). Nothing here is real data; the fixture is written into the test's own temporary folder.
import { appendFileSync, mkdirSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { deserialize, serialize } from 'node:v8'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { BindingSignalReader } from '../../src/main/claude-home/binding-signals'
import { SubagentReader } from '../../src/main/claude-home/subagents'
import { FlightRecorder, type RunProfile } from '../../src/main/flight-recorder/service'
import { canvasBindings, LedgerService } from '../../src/main/usage/service'
import { LiveUsage } from '../../src/main/usage/live'
import { WorkerIndex, type TranscriptIndexPort } from '../../src/main/usage/transcript-index/client'
import type { IndexMethod } from '../../src/main/usage/transcript-index/protocol'
import { fullLayout } from '../../src/main/workflow/folder'
import { readWorkflow } from '../../src/main/workflow/reader'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { bindingWorkflowOf } from '../../src/shared/binding/resolve'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { removeTestTree } from '../remove'
import { ms as scaled } from '../time-scale'
import { bundleIndexWorker, UNWATCHED_INDEX_WORKER } from './index-worker-bundle'
import { HEAVY_NOW, writeHeavyUser, type HeavyUser } from './perf/heavy-user'
import { writeLongSession, type LongSession } from './perf/long-session'

const MEASURES = process.env.WORFY_MEASURE_INDEX_ANSWERS === '1'
const OUT = process.env.WORFY_MEASURE_OUT ?? join('test-results', 'transcript-index-answer-cost.txt')
const SCALE = Number(process.env.WORFY_PERF_SCALE ?? '1')
/** The ticket's bound for the main thread's longest block on one answer. */
const BOUND_MS = 50
/** How many times each question is asked again; the verdict takes the median block, the row shows each. */
const REPEATS = 3

let base: string
let workerFile: string
let user: HeavyUser
beforeAll(async () => {
  if (!MEASURES) return
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-index-answers-')))
  workerFile = (await bundleIndexWorker(base, UNWATCHED_INDEX_WORKER)).file
  user = writeHeavyUser(base, { seed: 20261218, scale: SCALE })
  // The test's HOME and Claude home are the fixture's: nothing below reaches the machine's own.
  vi.stubEnv('HOME', user.home)
  vi.stubEnv('USERPROFILE', user.home)
  vi.stubEnv('CLAUDE_CONFIG_DIR', user.claudeHome)
  vi.stubEnv('WORFY_CLAUDE_HOME', user.claudeHome)
  vi.stubEnv('WORFY_DATA_DIR', user.dataDir)
}, scaled(600_000))
afterAll(() => {
  if (!MEASURES) return
  vi.unstubAllEnvs()
  removeTestTree(base)
})

/** One question a service asked. */
interface Asked {
  method: IndexMethod
  args: unknown[]
}

/** `port`, with every question it is asked kept in `asked`. */
function recording(port: TranscriptIndexPort, asked: Asked[]): TranscriptIndexPort {
  const methods = Object.entries(port).map(([method, ask]) => [
    method,
    (...args: unknown[]) => {
      asked.push({ method: method as IndexMethod, args })
      return (ask as (...each: unknown[]) => Promise<unknown>)(...args)
    },
  ])
  return Object.fromEntries(methods) as TranscriptIndexPort
}

const projectId = (n: number): string => `p${String(n).padStart(2, '0')}`

/** Writes the Journal of a live Run of the heavy Session, as the Autopilot keeps it: its id and file. */
async function liveRun(): Promise<{ run: string; file: string }> {
  const runStart = HEAVY_NOW - 2 * 86_400_000
  const run = makeRunId(new Date(runStart), 'f0f0f0')
  const project = projectId(0)
  const epic = user.workflow.epics[0]!
  const journal = join(user.dataDir, 'autopilot')
  await mkdir(journal, { recursive: true })
  const events = [
    { at: new Date(runStart).toISOString(), run, project, epic, kind: 'run-started' },
    { at: new Date(runStart + 1000).toISOString(), run, project, epic, kind: 'wave-started', wave: 1, tickets: ['01', '02', '03'], text: `/worfy:epic-wave tickets 01, 02, 03 of epic ${epic}`, session: user.session.id },
  ]
  const file = join(journal, `${run}.jsonl`)
  await writeFile(file, events.map((event) => formatJournalLine(event as JournalEvent)).join(''))
  return { run, file }
}

/** The services of the app ask `port` once each, as they ask it while the app runs. */
async function askAsTheAppDoes(port: TranscriptIndexPort): Promise<void> {
  const { run } = await liveRun()
  const root = user.workflow.root
  const week = { kind: 'week', start: new Date(HEAVY_NOW - 6 * 86_400_000).toISOString() } as const
  const canvas = [{ id: user.session.id, title: 'Orchestrator', hidden: false }]

  // The Limits ledger, with the Bindings of the Canvas (src/main/ipc/ledger.ts).
  const signals = new BindingSignalReader({ index: port })
  const workflow = bindingWorkflowOf((await readWorkflow({ root, claudeHome: user.claudeHome, env: async () => ({}), layout: fullLayout(root), git: async () => '' }, async () => JSON.stringify(user.workflow.epicStatus))).model)
  const ledger = new LedgerService({
    env: { WORFY_CLAUDE_HOME: user.claudeHome, WORFY_DATA_DIR: user.dataDir },
    projectRoot: () => root,
    canvas: () => Promise.resolve(canvas.map((session) => ({ ...session, orchestrator: true }))),
    running: () => true,
    live: new LiveUsage(() => HEAVY_NOW),
    platform: 'linux',
    now: () => HEAVY_NOW,
    index: port,
    bindings: canvasBindings({
      stored: () => [],
      signals: async (_root, _session, transcript) => (transcript === null ? null : signals.session(transcript)),
      workflow: async () => workflow,
    }),
  })
  await ledger.read(projectId(0), { kind: 'period', period: week })
  await ledger.read(projectId(0), { kind: 'run', run })
  await ledger.cache(projectId(0), user.session.id)

  // The Flight Recorder of the live Run: its open and one recompute (src/main/ipc/runs.ts).
  const profile: RunProfile = { name: 'heavy', mode: 'full', finish: 'pr-green-ci', pipeline: DEFAULT_PIPELINE, account: null, accountReason: null, crossMachineGate: null, reason: null }
  let tick: (() => Promise<void>) | null = null
  const recorder = new FlightRecorder({
    env: { WORFY_DATA_DIR: user.dataDir, WORFY_CLAUDE_HOME: user.claudeHome },
    index: port,
    harnessHome: join(user.home, 'harness'),
    projectRoot: () => root,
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
    await recorder.open(projectId(0), run, { id: 'measure', send: () => undefined, patch: () => undefined })
    await (tick as (() => Promise<void>) | null)?.()
  } finally {
    recorder.dispose()
  }

  // The Subagents of the Session and one Binding file (src/main/ipc/claude-home.ts, src/main/ipc/bindings.ts).
  await new SubagentReader({ index: port, processState: async () => 'alive' }).session(user.session.transcript)
  await signals.file(user.session.transcript, false)

  // Work track (src/main/work-track/service.ts), and the Project's transcripts and the other Projects as the ledger reads them.
  const input = { root, period: week, now: new Date(HEAVY_NOW).toISOString(), canvas }
  await port.workTrackTranscripts(input, 'linux')
  await port.projectTranscripts(input, 'linux')
  await port.otherProjects({ root, since: week.start }, 'linux')
}

/** The questions of a window open on the long Session of thousands of Subagents: its whole tree and its Binding signals, as at a first subscription. */
function askOfALongSession(session: LongSession): Asked[] {
  return [
    { method: 'subagents', args: [session.transcript, null] },
    { method: 'bindingSignals', args: [session.transcript, null] },
    { method: 'bindingFile', args: [session.transcript, false] },
    { method: 'sessionBranches', args: [session.transcript] },
  ]
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
const fixed = (value: number): string => value.toFixed(1)

describe.skipIf(!MEASURES)('the answers of the transcript index on the heavy-user fixture (WORFY_MEASURE_INDEX_ANSWERS=1 only)', () => {
  it('each holds the main thread under 50 ms while it is taken', { timeout: scaled(900_000) }, async () => {
    const index = new WorkerIndex(() => new Worker(workerFile, { workerData: { home: user.claudeHome, folder: join(user.dataDir, 'usage-index') }, name: 'worfy transcript index' }), scaled(120_000))
    const asked: Asked[] = []
    const longest = new Map<IndexMethod, number>()
    const rows: string[] = []
    try {
      await askAsTheAppDoes(recording(index.port, asked))
      await measureEach(index, asked, longest, rows)
      mkdirSync(dirname(OUT), { recursive: true })
      appendFileSync(OUT, `\n=== ${new Date().toISOString()} heavy user scale ${SCALE}, Session transcript ${user.session.transcriptBytes} B, ${user.session.agentIds.length} Subagents\n${rows.join('\n')}\n`)
    } finally {
      await index.close()
    }
    const over = [...longest].filter(([, block]) => block >= BOUND_MS)
    expect(over, 'the methods whose answer holds the main thread 50 ms or more').toEqual([])
  })

  it('each holds the main thread under 50 ms on a long Session of 2400 Subagents', { timeout: scaled(900_000) }, async () => {
    // The long Session of the Subagents push scenario (test/contract/main-thread-budget.test.ts, worfy-polish ticket 216).
    const session = writeLongSession(join(base, 'long-session'), { seed: 216, agents: 2400, running: 5, bulkBytes: 8 * 1024 * 1024 })
    const index = new WorkerIndex(() => new Worker(workerFile, { workerData: { home: session.claudeHome }, name: 'worfy transcript index' }), scaled(120_000))
    const longest = new Map<IndexMethod, number>()
    const rows: string[] = []
    try {
      await measureEach(index, askOfALongSession(session), longest, rows)
      mkdirSync(dirname(OUT), { recursive: true })
      appendFileSync(OUT, `\n=== ${new Date().toISOString()} long Session of ${session.agentIds.length} Subagents\n${rows.join('\n')}\n`)
    } finally {
      await index.close()
    }
    const over = [...longest].filter(([, block]) => block >= BOUND_MS)
    expect(over, 'the methods whose answer holds the main thread 50 ms or more').toEqual([])
  })
})

/** Asks each of `asked` again alone, REPEATS times: the median of its longest blocks goes to `longest`, a row of it to `rows`. */
async function measureEach(index: WorkerIndex, asked: readonly Asked[], longest: Map<IndexMethod, number>, rows: string[]): Promise<void> {
  for (const { method, args } of asked) {
    const ask = index.port[method] as (...each: unknown[]) => Promise<unknown>
    let answer: unknown
    const blocks: number[] = []
    const busy: number[] = []
    for (let n = 0; n < REPEATS; n++) {
      const before = performance.eventLoopUtilization()
      blocks.push(
        await longestBlock(async () => {
          answer = await ask(...args)
        }),
      )
      busy.push(performance.eventLoopUtilization(before).active)
    }
    const packed = answer === undefined ? null : serialize(answer)
    const at = performance.now()
    if (packed !== null) deserialize(packed)
    const took = performance.now() - at
    const block = median(blocks)
    longest.set(method, Math.max(longest.get(method) ?? 0, block))
    rows.push(`${method}: longest block ${blocks.map(fixed).join(' / ')} ms, busy ${busy.map(fixed).join(' / ')} ms | answer ${packed?.length ?? 0} B, ${valuesOf(answer)} objects and arrays, v8 deserialize ${fixed(took)} ms`)
  }
}

/**
 * The main thread's longest block while `run` runs, ms: the lateness of a 1 ms timer (perf_hooks.monitorEventLoopDelay),
 * which sees a block outside any callback too. Under Electron's Node the histogram records the whole interval between
 * two ticks of its timer, so the resolution is taken off (test/contract/perf/budget.ts).
 */
async function longestBlock(run: () => Promise<void>): Promise<number> {
  const histogram = monitorEventLoopDelay({ resolution: 1 })
  histogram.enable()
  try {
    await run()
    // The tick after the answer: a block at the end is in the histogram.
    await delay(5)
  } finally {
    histogram.disable()
  }
  return histogram.count === 0 ? 0 : Math.max(0, histogram.max / 1e6 - 1)
}

/** How many objects and arrays `value` holds, itself among them: what the deserialization of a clone of it makes. */
function valuesOf(value: unknown): number {
  if (typeof value !== 'object' || value === null) return 0
  let count = 1
  for (const each of Object.values(value)) count += valuesOf(each)
  return count
}
