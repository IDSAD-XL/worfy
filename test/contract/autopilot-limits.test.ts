// Autopilot waits for the Limits (worfy-daily ticket 05) on the fake agent: the real Session
// registry, Orchestrators, launcher, run journal, cycle and LimitsTracker, over a copy of an Epic in
// a temporary folder. The fake agent plays test/fixtures/agent-scripts/autopilot-limits.jsonl: the
// Wave's turn is refused by the Limits (`rate_limit_event` rejected, then an error `result`), the
// next turn goes through. The clock is fixed and the wait's timer is the test's: the test moves the
// clock and fires the timer "at the reset". keep-awake is a fake, nothing calls the model.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActionLauncher, waveBriefText } from '../../src/main/actions/launch'
import { fakeQueryFactory, FakeReleases, type FakeCall } from '../../src/main/agent/fake-query'
import { LimitsTracker, LIMITS_FILE, observeSessionLimits, type SessionLimitsStatus } from '../../src/main/agent/limits'
import { LimitsRefresher, type UsageReader } from '../../src/main/agent/limits-usage'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import { SessionRegistry, type QueryRequest } from '../../src/main/agent/session'
import type { EventSink } from '../../src/main/agent/session/types'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { openRun, readRecentRuns, readRun } from '../../src/main/autopilot/journal'
import { CONTINUE_TEXT, continueText, LimitsWait, WALL_TICK_MS, wallTimer } from '../../src/main/autopilot/limits-wait'
import { Autopilot, STOP_TEXT } from '../../src/main/autopilot/run'
import { emit } from '../../src/main/ipc/index'
import { LayoutStore } from '../../src/main/layout/store'
import { AppSettingsStore } from '../../src/main/settings/store'
import { readWorkflow, type EpicStatusRunner } from '../../src/main/workflow/reader'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { LimitsState } from '../../src/shared/agent/limits'
import { sdkMessageToEvents } from '../../src/shared/vendors/claude/events'
import { budgetDecision, budgetFromSettings, budgetResumeAt, budgetStopText, daysToReset, nextLocalDayStart, type AutopilotBudget } from '../../src/shared/autopilot/budget'
import type { JournalEvent } from '../../src/shared/autopilot/journal'
import { MAX_WAIT_MS, RATE_LIMITED, RECHECK_MS, RESUME_MARGIN_MS } from '../../src/shared/autopilot/resume-at'
import { unknownDurationText, windowNeverFitsText, windowWaitText, type RunMode, type StartWindow } from '../../src/shared/autopilot/run-mode'
import { autopilotChanged, autopilotStateSchema, autopilotStatusLine, type AutopilotState } from '../../src/shared/ipc/autopilot'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import type { AutopilotRunSettings } from '../../src/shared/settings/app-settings'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const fixtures = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'agent-scripts')
const SCRIPT = 'autopilot-limits'
const PROJECT = 'demo-000000a4'
const EPIC = 'demo'
const WAVE_1 = '/epic-wave Ticket-ы 01, 02 эпика demo'
/** Wave 2 starts a new SDK session, so its text asks for wave-brief first (worfy-throughput ticket 52). */
const WAVE_2 = waveBriefText(EPIC, '/epic-wave Ticket-ы 03 эпика demo')

/** The reset of the refused 5-hour window in the fixture: 2026-10-05T07:10:00Z, in Unix seconds. */
const RESET_S = 1791184200
const RESET_MS = RESET_S * 1000
/** The run starts an hour before the reset. */
const START_MS = RESET_MS - 3_600_000

let scratch: string
let repo: string
let clock: number
let registries: SessionRegistry[] = []
let autopilots: Autopilot[] = []

// ── the Epic in a temporary folder (Wave 1: 01 and 02; Wave 2: 03) ───────────

const TICKETS = [
  { num: 1, blocked: '—' },
  { num: 2, blocked: '—' },
  { num: 3, blocked: '01, 02' },
]
const nn = (num: number): string => String(num).padStart(2, '0')
const ticketPath = (num: number): string => join(repo, '.scratch', EPIC, 'issues', `${nn(num)}-ticket-${num}.md`)
const written = new Map<string, string>()

function writeTicket(num: number, status: string): void {
  const { blocked } = TICKETS.find((each) => each.num === num)!
  const content = [`# ${nn(num)} — Ticket ${num}`, '', 'Type: task', `Status: ${status}`, `Blocked by: ${blocked}`, '', '## Где в коде', '', `- \`src/f${num}.ts\``, ''].join('\n')
  written.set(relative(repo, ticketPath(num)), content)
  writeFileSync(ticketPath(num), content)
}

const runner: EpicStatusRunner = (cwd) => {
  const dir = join(cwd, '.scratch', EPIC, 'issues')
  const tickets = readdirSync(dir).map((name) => {
    const text = readFileSync(join(dir, name), 'utf8')
    const field = (key: string) => new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(text)?.[1] ?? null
    const status = field('Status')
    const blocked = field('Blocked by')
    const word = (status ?? '').split(/\s/)[0] ?? ''
    const state = /^done$/i.test(word) ? 'done' : /^claimed$/i.test(word) ? 'work' : 'open'
    const nums = blocked && blocked !== '—' ? blocked.split(',').map((each) => Number(each.trim())) : []
    const match = /^(\d+)-(.*)\.md$/.exec(name)!
    return { epic: EPIC, num: Number(match[1]), slug: match[2], title: text.split('\n')[0]!.replace(/^#\s*/, ''), statusRaw: status, state, blockedRaw: blocked, blockedNums: nums, blockedParsed: true }
  })
  return Promise.resolve(JSON.stringify({ ref: 'main', epics: [{ epic: EPIC, hasSpec: true, hasMap: false }], tickets }))
}

function tree(): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) walk(path)
      else out[relative(repo, path)] = readFileSync(path, 'utf8')
    }
  }
  walk(repo)
  return out
}

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-autopilot-limits-')))
  repo = join(scratch, 'repo')
  mkdirSync(join(repo, '.scratch', EPIC, 'issues'), { recursive: true })
  writeFileSync(join(repo, '.scratch', EPIC, 'spec.md'), '# demo\n')
  for (const { num } of TICKETS) writeTicket(num, 'open')
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  clock = START_MS
})

afterEach(async () => {
  for (const autopilot of autopilots) await autopilot.stopAll()
  autopilots = []
  for (const registry of registries) registry.closeAll()
  registries = []
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

// ── the harness ──────────────────────────────────────────────────────────────

async function until(condition: () => boolean | Promise<boolean>, what: string, limit = 3000): Promise<void> {
  const wait = ms(limit)
  const end = Date.now() + wait
  while (!(await condition())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((done) => setTimeout(done, 10))
  }
}

const tick = (ms = 50): Promise<void> => new Promise((done) => setTimeout(done, ms))

/** The fixture's lines as objects, for a variant of the script. */
const fixtureLines = (): Record<string, unknown>[] =>
  readFileSync(join(fixtures, `${SCRIPT}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>)

const isRejected = (line: Record<string, unknown>): boolean =>
  line.type === 'rate_limit_event' && (line.rate_limit_info as { status?: string } | undefined)?.status === 'rejected'

/** The line, with no `resetsAt` in it when it is the refusal's `rate_limit_event`. */
function withoutResetsAt(line: Record<string, unknown>): Record<string, unknown> {
  if (!isRejected(line)) return line
  const info = { ...(line.rate_limit_info as Record<string, unknown>) }
  delete info.resetsAt
  return { ...line, rate_limit_info: info }
}

/** The fixture's two turns: the one refused by the Limits, then the one that goes through. */
function fixtureTurns(): { refused: Record<string, unknown>[]; passing: Record<string, unknown>[] } {
  const all = fixtureLines()
  const second = all.findIndex((line, i) => i > 0 && line.fake === 'wait_message')
  return { refused: all.slice(0, second), passing: all.slice(second) }
}

/** The Session's only live Session id (the Orchestrator's). */
const orchestratorSession = (registry: SessionRegistry): string => registry.list()[0]!.sessionId

/** The statuses a run went through, each run of the same status once. */
const statusesOf = (states: AutopilotState[]): string[] => states.map((state) => state.status).filter((status, i, all) => i === 0 || all[i - 1] !== status)

interface Timer {
  at: number
  fire: () => void
  cancelled: boolean
}

interface HarnessOptions {
  /** A variant of the fixture: its lines, changed; written to a scripts folder of the test. */
  lines?: Record<string, unknown>[]
  /**
   * The lines of every unattended Session after the run's first: a Wave after the first starts a new
   * SDK session, which plays its script from the start (worfy-throughput ticket 52). Default `lines`.
   */
  later?: Record<string, unknown>[]
  /** limits.json before the app starts. */
  limitsFile?: unknown
  /**
   * The usage ask of the app's LimitsRefresher (not started: no timer), on the test's clock; given,
   * the run asks the usage before a Wave's line through it (worfy-throughput ticket 40).
   */
  usage?: UsageReader
  /**
   * The budget of the Limits (worfy-throughput ticket 41), or the function the run reads it
   * through before each Wave; the run reads the journals of this test's data folder.
   */
  budget?: AutopilotBudget | (() => AutopilotBudget)
  /** The Start window the run reads before each Wave (worfy-resource-planner ticket 05); the start names the mode. */
  window?: StartWindow
  /** The Run settings the run reads, in place of `window`: the default mode at the start, the window before each Wave. */
  runSettings?: () => AutopilotRunSettings
}

function budgetSettings(budget: AutopilotBudget | (() => AutopilotBudget)): () => AutopilotBudget {
  return typeof budget === 'function' ? budget : () => budget
}

function harness(options: HarnessOptions = {}) {
  const dataRoot = join(scratch, 'data-root')
  mkdirSync(dataRoot, { recursive: true })
  if (options.limitsFile !== undefined) writeFileSync(join(dataRoot, LIMITS_FILE), JSON.stringify(options.limitsFile))
  let scriptsDir = fixtures
  if (options.lines !== undefined) {
    scriptsDir = join(scratch, 'scripts')
    mkdirSync(scriptsDir, { recursive: true })
    writeFileSync(join(scriptsDir, `${SCRIPT}.jsonl`), options.lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
    if (options.later !== undefined) writeFileSync(join(scriptsDir, `${SCRIPT}-later.jsonl`), options.later.map((line) => JSON.stringify(line)).join('\n') + '\n')
    // The attended Orchestrator's script, as in the fixtures: without it an attended start fails.
    writeFileSync(join(scriptsDir, 'autopilot-waves.jsonl'), readFileSync(join(fixtures, 'autopilot-waves.jsonl'), 'utf8'))
  }
  const tracker = new LimitsTracker({ dataDir: dataRoot, now: () => clock })
  const calls: FakeCall[] = []
  /** What every fake query was asked to do, attended ones too, with how its Session was launched. */
  const every: { unattended: boolean; call: FakeCall }[] = []
  const releases = new FakeReleases()
  let unattendedSessions = 0
  const scriptOf = (request: QueryRequest): string => {
    if (request.unattended !== true) return 'autopilot-waves'
    unattendedSessions += 1
    return unattendedSessions > 1 && options.later !== undefined ? `${SCRIPT}-later` : SCRIPT
  }
  const registry = new SessionRegistry(
    tracker.observe((request) =>
      fakeQueryFactory({
        scriptsDir,
        script: scriptOf(request),
        releases,
        record: (call) => {
          every.push({ unattended: request.unattended === true, call })
          if (request.unattended === true) calls.push(call)
        },
      })(request),
    ),
  )
  registries.push(registry)
  const orchestrators = new Orchestrators({
    layout: new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 }),
    projectPath: () => repo,
    registry,
    settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
    transcript: () => Promise.resolve({ model: null, statusBlock: null }),
    broadcast: () => undefined,
    publish: () => undefined,
  })
  const workflow = async (root: string) => (await readWorkflow({ root, claudeHome: join(scratch, 'claude-home'), env: () => Promise.resolve(process.env) }, runner)).model
  const launcher = new ActionLauncher({
    projectRoot: () => repo,
    settings: () => ({ actionTemplates: { ...DEFAULT_ACTION_TEMPLATES } }),
    branch: () => Promise.resolve('main'),
    workflow,
    sessions: { create: () => ({ nodeId: 'n', sessionId: 's' }) as never },
    orchestrators,
    registry,
    bindings: { setLaunch: () => undefined },
    pollMs: 5,
    waitMs: 200,
  })
  // What the agent does: marks the Wave's Tickets done when its "Run wave" arrives, or only claims
  // them (`marks`), as a Wave a Force stop then interrupts would.
  let marks: 'done' | 'claimed' = 'done'
  const status = (): string => (marks === 'done' ? 'done — 2026-10-06' : 'claimed — 2026-10-06')
  registry.observe((_sessionId, event) => {
    if (event.type !== 'prompt') return
    if (event.text === WAVE_1) for (const num of [1, 2]) writeTicket(num, status())
    if (event.text === WAVE_2) writeTicket(3, status())
  })
  const setMarks = (value: 'done' | 'claimed'): void => {
    marks = value
  }
  const env = { WORFY_DATA_DIR: dataRoot }
  /** The run's workflow watch: calling one is a change of the Tickets' files. */
  const watchers: (() => void)[] = []
  const timers: Timer[] = []
  const states: AutopilotState[] = []
  const power: string[] = []
  /** Every usage.refresh the run made: the age asked and the Vendor named. */
  const refreshes: { olderThanMs: number; vendor: string | undefined }[] = []
  const refresher = options.usage === undefined ? null : new LimitsRefresher({ limits: tracker, read: options.usage, now: () => clock, log: () => undefined })
  const autopilot = new Autopilot({
    projectRoot: () => repo,
    selfRefusal: () => Promise.resolve(null),
    workflow,
    watchWorkflow: (_root, onChange) => {
      watchers.push(onChange)
      return Promise.resolve(() => undefined)
    },
    orchestrators,
    registry,
    waves: launcher,
    ...(refresher === null
      ? {}
      : {
          usage: {
            refresh: (olderThanMs: number, vendor?: string) => {
              refreshes.push({ olderThanMs, vendor })
              return refresher.refreshIfOlder(olderThanMs, vendor)
            },
          },
        }),
    ...(options.budget === undefined ? {} : { budget: { settings: budgetSettings(options.budget), runs: (projectId: string) => readRecentRuns(projectId, { env }) } }),
    ...(options.runSettings !== undefined
      ? { runSettings: options.runSettings }
      : options.window === undefined
        ? {}
        : { runSettings: () => ({ mode: 'fastest' as const, window: options.window! }) }),
    journal: (start) => openRun(start, { env }),
    harness: () => 'plugin',
    keepAwake: () => ({ start: () => power.push('start'), stop: () => power.push('stop') }),
    onChange: (state) => states.push(state),
    settleMs: 60_000,
    limits: {
      state: () => tracker.snapshot(),
      observeSession: (isSession, listener) => observeSessionLimits((sink) => registry.observe(sink), isSession, listener),
      send: (sessionId, text) => {
        registry.get(sessionId).send(text)
      },
      now: () => clock,
      schedule: (at, fire) => {
        const timer: Timer = { at, fire, cancelled: false }
        timers.push(timer)
        return () => {
          timer.cancelled = true
        }
      },
    },
  })
  autopilots.push(autopilot)
  launcher.attachAutopilot(autopilot)
  const journal = async (): Promise<JournalEvent[]> => {
    const runs = readdirSync(join(dataRoot, 'autopilot'))
      .map((name) => name.replace(/\.jsonl$/, ''))
      .filter((run) => run !== PAST_RUN)
    expect(runs).toHaveLength(1)
    return (await readRun(runs[0]!, { env }))!.events
  }
  const kinds = async () => (await journal()).map((event) => event.kind)
  const messages = () => calls.filter((call): call is Extract<FakeCall, { kind: 'message' }> => call.kind === 'message').map((call) => call.text)
  const state = () => autopilot.state(PROJECT)
  /** The run's live timer: the last one set and not cancelled. */
  const live = () => timers.filter((timer) => !timer.cancelled)
  /** The texts each Claude Code process got, one list per process in start order, with how its Session was launched. */
  const processes = (): { unattended: boolean; messages: string[] }[] => {
    const out: { unattended: boolean; messages: string[] }[] = []
    for (const { unattended, call } of every) {
      if (call.kind === 'start') out.push({ unattended, messages: [] })
      else if (call.kind === 'message') out.at(-1)?.messages.push(call.text)
    }
    return out
  }
  return { autopilot, registry, orchestrators, tracker, timers, live, states, power, journal, kinds, messages, state, releases, processes, setMarks, launcher, watchers, refreshes }
}

const iso = (ms: number): string => new Date(ms).toISOString()
/** The run id of a past run a test writes before its own (worfy-resource-planner ticket 05): the journal of the test's run is the other one. */
const PAST_RUN = '2026-10-01T00-00-00-000Z-aaaaa1'
const S = (ms: number): number => ms / 1000
/** Any Cyrillic letter: what worfy sends an agent is English (ADR-0074, point 6). */
const CYRILLIC = /[\u0400-\u04FF]/u

// ── the runs ─────────────────────────────────────────────────────────────────

describe('Autopilot and the Limits on the fake agent', () => {
  it('waits for the reset after a refusal, sends the Orchestrator on exactly once at the reset, and runs again', async () => {
    const h = harness()
    const before = tree()
    written.clear()
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')

    // Waiting: until the reset of the refused window plus the margin; keep-awake is still held.
    const resumesAt = RESET_MS + RESUME_MARGIN_MS
    expect(h.state()).toMatchObject({ status: 'waiting', wave: 1, resumesAt, reason: null })
    expect(autopilotStateSchema.parse(h.state())).toEqual(h.state())
    expect(autopilotStatusLine(h.state(), { timeZone: 'UTC' })).toBe('waiting for limits · resumes 07:12')
    expect(h.power).toEqual(['start'])
    expect(h.live().map((timer) => timer.at)).toEqual([resumesAt])
    await tick()
    expect(h.messages()).toEqual([WAVE_1])

    // The reset: the Orchestrator gets the continuation once, even if the timer fires twice.
    clock = resumesAt
    const timer = h.live()[0]!
    timer.fire()
    timer.fire()
    await until(() => h.messages().length >= 3, 'the continuation and Wave 2')
    const [, continuation] = h.messages()
    expect(continuation).toBe(continueText(START_MS, resumesAt))
    expect(continuation).toContain('HANDOFF')
    expect(continuation!.startsWith(CONTINUE_TEXT)).toBe(true)
    // English, with the pause's start and end for the HANDOFF entry (worfy-neutral ticket 05).
    expect(continuation).not.toMatch(CYRILLIC)
    expect(continuation).toContain('Limits')
    expect(continuation).toContain(`from ${iso(START_MS)} until ${iso(resumesAt)}`)
    // The whole instruction, pinned: continue from the stop, record the pause with its start and end.
    expect(CONTINUE_TEXT).toBe(
      'Continue from where you stopped. Before you continue, add an entry to HANDOFF about the pause for the Limits: from what time until what time.',
    )
    expect(continueText(Date.parse('2026-10-20T04:00:00.000Z'), Date.parse('2026-10-20T07:12:00.000Z'))).toBe(
      `${CONTINUE_TEXT}\nPause for the Limits: from 2026-10-20T04:00:00.000Z until 2026-10-20T07:12:00.000Z.`,
    )
    expect(h.messages().filter((text) => text.startsWith(CONTINUE_TEXT))).toHaveLength(1)
    // Between the waits the run was running again: its states go waiting → running → waiting.
    const statuses = h.states.map((state) => state.status).filter((status, i, all) => i === 0 || all[i - 1] !== status)
    expect(statuses.slice(0, 3)).toEqual(['running', 'waiting', 'running'])

    // The continuation's turn went through: Wave 1 is finished, Wave 2 is refused in its turn too.
    await until(() => h.state().status === 'waiting' && h.messages().length === 3, 'the second wait')
    expect(h.messages()).toEqual([WAVE_1, continuation, WAVE_2])
    expect(h.state()).toMatchObject({ status: 'waiting', wave: 2 })

    await h.autopilot.forceStop(PROJECT)
    expect(await h.kinds()).toEqual([
      'run-started',
      'wave-started',
      'limits-hit',
      'waiting-until',
      'resumed',
      'wave-finished',
      'wave-started',
      'limits-hit',
      'waiting-until',
      'run-stopped',
      'orchestrator-returned',
    ])
    const events = await h.journal()
    expect(events.find((event) => event.kind === 'limits-hit')).toMatchObject({ window: 'five_hour', resetsAt: iso(RESET_MS) })
    expect(events.find((event) => event.kind === 'waiting-until')).toMatchObject({ until: iso(resumesAt) })
    expect(h.power).toEqual(['start', 'stop'])
    // worfy wrote nothing into the Project: every file is as before or what the agent wrote.
    expect(written.size).toBeGreaterThan(0)
    expect(tree()).toEqual({ ...before, ...Object.fromEntries(written) })
  })

  it('a graceful Stop during the wait keeps waiting; at the reset the Orchestrator gets one message, the continuation and STOP_TEXT, and the run ends with that turn (worfy-week ticket 18)', async () => {
    const h = harness()
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    const timer = h.live()[0]!
    const stopping = await h.autopilot.stop(PROJECT)
    expect(stopping).toMatchObject({ status: 'waiting', stopping: true, resumesAt: timer.at })
    // The status line keeps the wait: it says when the run goes on.
    expect(autopilotStatusLine(stopping, { timeZone: 'UTC' })).toBe('waiting for limits · resumes 07:12')
    expect(timer.cancelled).toBe(false)
    // Nothing goes during the wait: the Session would refuse the turn.
    await tick()
    expect(h.messages()).toEqual([WAVE_1])
    // The reset: one message, the continuation and then STOP_TEXT.
    clock = timer.at
    timer.fire()
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect(h.messages()).toEqual([WAVE_1, `${continueText(START_MS, timer.at)}\n\n${STOP_TEXT}`])
    expect(h.messages()[1]).not.toMatch(CYRILLIC)
    expect(h.state()).toMatchObject({ reason: 'user-stop', wave: 1, stopping: false, resumable: [] })
    // Wave 2 was ready after the continuation's turn and did not go.
    expect(await h.kinds()).toEqual(['run-started', 'wave-started', 'limits-hit', 'waiting-until', 'run-stopping', 'resumed', 'ticket-status', 'ticket-status', 'run-stopped'])
    await until(() => !h.orchestrators.isUnattended(PROJECT), 'the Orchestrator to be given back')
    expect(autopilotStatusLine(h.state())).toBe('stopped: user stop')
    expect(h.power).toEqual(['start', 'stop'])
  })

  it('a Stop clicked as the wait ends, its step behind the continuation\'s: still one message, the continuation and STOP_TEXT', async () => {
    const h = harness()
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    const timer = h.live()[0]!
    clock = timer.at
    // The reset fires first; the click lands before the run has sent the continuation.
    timer.fire()
    const answer = h.autopilot.stop(PROJECT)
    await until(() => h.state().status === 'stopped', 'the run to stop')
    await answer
    expect(h.messages()).toEqual([WAVE_1, `${continueText(START_MS, timer.at)}\n\n${STOP_TEXT}`])
    expect(h.state()).toMatchObject({ reason: 'user-stop', wave: 1 })
    expect(await h.kinds()).toEqual(['run-started', 'wave-started', 'limits-hit', 'waiting-until', 'resumed', 'run-stopping', 'ticket-status', 'ticket-status', 'run-stopped'])
  })

  it("a run on Claude does not read the windows anew after the wait (that is another Vendor's, worfy-multi-vendor ticket 38): no usage ask of age 0, the continuation goes", async () => {
    const answer = { rate_limits: { five_hour: { utilization: 20, resets_at: iso(RESET_MS) }, seven_day: { utilization: 40, resets_at: '2026-10-09T09:00:00.000Z' } } }
    const h = harness({ usage: () => Promise.resolve(answer) })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    const before = h.refreshes.length
    const timer = h.live()[0]!
    clock = timer.at
    timer.fire()
    await until(() => h.messages().length >= 2, 'the continuation')
    expect(h.messages()[1]!.startsWith(CONTINUE_TEXT)).toBe(true)
    expect(h.refreshes.slice(before).filter((each) => each.olderThanMs <= 0)).toEqual([])
    expect(h.refreshes.every((each) => each.vendor === undefined || each.vendor === 'claude')).toBe(true)
  })

  it('Force stop during the wait cancels the timer: no continuation goes out (worfy-week tickets 17, 18)', async () => {
    const h = harness()
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    const timer = h.live()[0]!
    const stopped = await h.autopilot.forceStop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-force-stop', resumesAt: null })
    expect(timer.cancelled).toBe(true)
    // A timer that fires late all the same sends nothing.
    clock = timer.at
    timer.fire()
    await tick()
    expect(h.messages()).toEqual([WAVE_1])
    // Force stop gives the Orchestrator back to the person at once (worfy-week ticket 17): its Session was idle, waiting.
    expect(await h.kinds()).toEqual(['run-started', 'wave-started', 'limits-hit', 'waiting-until', 'run-stopped', 'orchestrator-returned'])
    expect(h.orchestrators.isUnattended(PROJECT)).toBe(false)
    expect(autopilotStatusLine(h.state())).toBe('stopped: user force stop')
    expect(h.power).toEqual(['start', 'stop'])
  })

  it('the Orchestrator\'s Session dies during the wait: the run stops, and the continuation goes neither to the dead Session nor to the one given back', async () => {
    const { refused } = fixtureTurns()
    // Claude Code dies while idle, after the refused turn, when the test lets it.
    const lines = [...refused, { fake: 'wait_release', name: 'die' }, { fake: 'crash', error: 'Claude Code process exited with code 1' }]
    const h = harness({ lines })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    const timer = h.live()[0]!
    h.releases.release('die')
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect(h.state()).toMatchObject({ reason: 'session-error', resumesAt: null })
    expect(timer.cancelled).toBe(true)
    await until(() => !h.orchestrators.isUnattended(PROJECT), 'the Orchestrator to be given back')

    // The reset comes, and the timer fires late all the same, twice: nothing goes anywhere.
    clock = timer.at
    timer.fire()
    timer.fire()
    await tick()
    expect(h.processes()).toEqual([
      { unattended: false, messages: [] },
      { unattended: true, messages: [WAVE_1] },
      { unattended: false, messages: [] },
    ])
    const attended = h.registry.get(orchestratorSession(h.registry))
    expect(attended.unattended).toBe(false)
    expect(attended.queued().items).toEqual([])
    expect(await h.kinds()).toEqual(['run-started', 'wave-started', 'limits-hit', 'waiting-until', 'session-error', 'ticket-status', 'ticket-status', 'run-stopped'])
  })

  it('the Tickets a Force stop interrupted go with the first Wave of the next run only: the continuation after the Limits and the next Wave do not take them again', async () => {
    const h = harness()
    const waves = vi.spyOn(h.launcher, 'autopilotWave')
    // The first run: its Wave is taken, then interrupted by Force stop during the wait.
    h.setMarks('claimed')
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    expect(await h.autopilot.forceStop(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop', resumable: [1, 2] })

    // The next run: its first Wave takes 01 and 02 along; the agent finishes what it gets.
    h.setMarks('done')
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting' && h.live().length === 1, 'the wait of the next run')
    const timer = h.live()[0]!
    clock = timer.at
    timer.fire()
    await until(() => h.state().status === 'waiting' && h.state().wave === 2, 'Wave 2 of the next run')
    await h.autopilot.forceStop(PROJECT)

    expect(waves.mock.calls.map((call) => call[2])).toEqual([[], [1, 2], []])
    const runs = h.processes().filter((each) => each.unattended).map((each) => each.messages)
    // The continuation goes to the Session of the Wave it continues; Wave 2 has a new one (worfy-throughput ticket 52).
    expect(runs).toEqual([[WAVE_1], [WAVE_1, continueText(START_MS, timer.at)], [WAVE_2]])
  })

  it('takes the reset time from limits.json when the refusal has none', async () => {
    const known = RESET_S + 600
    const lines = fixtureLines().map(withoutResetsAt)
    const h = harness({ lines, limitsFile: { windows: { five_hour: { utilization: 0.97, resetsAt: known, status: 'allowed_warning', receivedAt: START_MS - 60_000, source: 'statusline' } } } })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    expect(h.state().resumesAt).toBe(known * 1000 + RESUME_MARGIN_MS)
    expect((await h.journal()).find((event) => event.kind === 'limits-hit')).toMatchObject({ window: 'five_hour', resetsAt: null })
    // The refusal without a reset time did not wipe the one known in limits.json.
    expect(h.tracker.snapshot().windows.five_hour).toMatchObject({ status: 'rejected', resetsAt: known })
    expect(JSON.parse(readFileSync(join(scratch, 'data-root', LIMITS_FILE), 'utf8'))).toMatchObject({ windows: { five_hour: { resetsAt: known } } })
  })

  it('waits by limits.json when the refusal\'s event did not parse, from the error text of the result', async () => {
    const lines = fixtureLines().map((line) => (isRejected(line) ? { ...line, rate_limit_info: { state: 'rejected', window: 'five_hour' } } : line))
    const sevenDay = RESET_S + 7200
    const h = harness({ lines, limitsFile: { windows: { seven_day: { utilization: 1, resetsAt: sevenDay, status: 'rejected', receivedAt: START_MS - 60_000, source: 'sdk' } } } })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    expect(h.state().resumesAt).toBe(sevenDay * 1000 + RESUME_MARGIN_MS)
    expect((await h.journal()).find((event) => event.kind === 'limits-hit')).toMatchObject({ window: null, resetsAt: null })
  })

  it('with no reset time anywhere tries again every RECHECK_MS, and past MAX_WAIT_MS stops with the reason', async () => {
    // Only the refused turn, without resetsAt: every try is refused again.
    const all = fixtureLines()
    const refused = all.slice(0, all.findIndex((line, i) => i > 0 && (line as { fake?: string }).fake === 'wait_message'))
    const lines = refused.map(withoutResetsAt)
    const h = harness({ lines })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the first wait')
    expect(h.live().map((timer) => timer.at)).toEqual([START_MS + RECHECK_MS])

    clock = START_MS + RECHECK_MS
    h.live()[0]!.fire()
    await until(() => h.live().length === 1 && h.live()[0]!.at === START_MS + 2 * RECHECK_MS, 'the second try')
    expect(h.messages()).toEqual([WAVE_1, continueText(START_MS, START_MS + RECHECK_MS)])

    clock = START_MS + MAX_WAIT_MS
    h.live()[0]!.fire()
    await until(() => h.state().status === 'stopped', 'the run to give up')
    expect(h.state()).toMatchObject({ reason: 'limits-timeout', resumesAt: null })
    expect(h.state().message).toContain('longer than 24 h')
    expect(autopilotStatusLine(h.state())).toBe('stopped: limits timeout')
    expect(await h.kinds()).toEqual([
      'run-started',
      'wave-started',
      'limits-hit',
      'waiting-until',
      'resumed',
      'limits-hit',
      'waiting-until',
      'resumed',
      'limits-hit',
      // The last read before run-stopped journals the Tickets' changes the watch had not reported (worfy-flight-recorder ticket 11).
      'ticket-status',
      'ticket-status',
      'run-stopped',
    ])
    expect((await h.journal()).at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'limits-timeout' })
    expect(h.power).toEqual(['start', 'stop'])
  })

  it('a turn that goes through ends the wait: a refusal more than MAX_WAIT_MS after the first one starts a new wait, not a stop', async () => {
    const h = harness()
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the first wait')
    // The continuation goes out a day and more after the first refusal; its turn goes through and
    // Wave 2 is refused in its turn. That refusal is the first of a new wait.
    clock = START_MS + MAX_WAIT_MS + 60_000
    h.live()[0]!.fire()
    await until(() => h.messages().length === 3 && h.state().status === 'waiting' && h.state().wave === 2, 'the second wait')
    expect(h.state()).toMatchObject({ status: 'waiting', reason: null, resumesAt: clock + RECHECK_MS })
    expect(await h.kinds()).toEqual(['run-started', 'wave-started', 'limits-hit', 'waiting-until', 'resumed', 'wave-finished', 'wave-started', 'limits-hit', 'waiting-until'])
  })

  it("a person's turn that goes through during the wait cancels it and writes resumed at its end: the timer sends no continuation (worfy-resource-planner ticket 02)", async () => {
    const h = harness()
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    const timer = h.live()[0]!
    // The Wave is not finished yet (its Tickets are still in work): the run settles, nothing else starts a wait.
    for (const num of [1, 2]) writeTicket(num, 'claimed — 2026-10-06')
    h.registry.get(orchestratorSession(h.registry)).send('how is it going?')
    // The state goes `running` before the append of resumed is done: wait for the line itself.
    await until(async () => (await h.kinds()).includes('resumed'), 'the wait to end with resumed')
    expect(h.state().status).toBe('running')
    expect(timer.cancelled).toBe(true)
    expect(h.state().resumesAt).toBeNull()
    // The wait ends with the person's turn, not at the timer and not at wave-finished: its
    // resumed is in the journal already (the Wave's duration counts the wait until here).
    expect((await h.kinds()).slice(0, 5)).toEqual(['run-started', 'wave-started', 'limits-hit', 'waiting-until', 'resumed'])
    // A timer that fired all the same resumes nothing.
    clock = timer.at
    timer.fire()
    await tick()
    expect(h.messages()).toEqual([WAVE_1, 'how is it going?'])
    expect(h.messages().some((text) => text.startsWith(CONTINUE_TEXT))).toBe(false)
    // The late timer writes no second resumed.
    // The claims of 01 and 02 are read at the end of that turn (worfy-polish ticket 511), after resumed: a slow disk needs a wait.
    await until(async () => (await h.kinds()).filter((kind) => kind === 'ticket-status').length === 2, 'the claims of 01 and 02 in the journal')
    expect(await h.kinds()).toEqual(['run-started', 'wave-started', 'limits-hit', 'waiting-until', 'resumed', 'ticket-status', 'ticket-status'])
  })

  it("the timer of a wait that a person's turn ended does not resume the next wait", async () => {
    const h = harness()
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the first wait')
    const first = h.live()[0]!
    // A person's turn goes through: Wave 1 is finished, Wave 2 is refused, and a new wait begins.
    h.registry.get(orchestratorSession(h.registry)).send('how is it going?')
    await until(() => h.messages().length === 3 && h.state().status === 'waiting' && h.state().wave === 2, 'the second wait')
    expect(statusesOf(h.states)).toEqual(['running', 'waiting', 'running', 'waiting'])
    const second = h.live()
    expect(second).toHaveLength(1)
    expect(second[0]).not.toBe(first)
    // The first wait's timer fires late, its step already queued: the second wait goes on.
    first.fire()
    await tick()
    expect(h.messages()).toEqual([WAVE_1, 'how is it going?', WAVE_2])
    expect(h.state()).toMatchObject({ status: 'waiting', resumesAt: second[0]!.at })
    // The person's turn closed the first wait with resumed; the late timer adds none.
    expect(await h.kinds()).toEqual(['run-started', 'wave-started', 'limits-hit', 'waiting-until', 'resumed', 'wave-finished', 'wave-started', 'limits-hit', 'waiting-until'])
  })

  it('a refusal of an earlier turn does not make a later error of another kind a refusal', async () => {
    // Turn 1 (Wave 1) is told `rejected` for a window that does not block it and goes through;
    // turn 2 (Wave 2) ends with a server error. Claude Code sends no new Limits event for turn 2.
    const { passing } = fixtureTurns()
    const [wait, init, , assistant, result] = passing as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]
    const opus = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: RESET_S, rateLimitType: 'seven_day_opus', isUsingOverage: false }, uuid: '00000000-0000-4000-8000-000000000590', session_id: '{{session}}' }
    const failed = { ...result, is_error: true, result: 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}', terminal_reason: 'api_error' }
    const h = harness({ lines: [wait, init, opus, assistant, result], later: [wait, init, failed] })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
    expect(h.state()).toMatchObject({ reason: 'turn-error', resumesAt: null })
    expect(await h.kinds()).not.toContain('limits-hit')
    expect(h.timers).toEqual([])
  })
})

describe('the Limits in the lines of a Wave (worfy-throughput ticket 40)', () => {
  /** An answer of the usage request: the 5-hour window at 20 %, the 7-day one at 40 %. */
  const usageAnswer = { rate_limits: { five_hour: { utilization: 20, resets_at: iso(RESET_MS) }, seven_day: { utilization: 40, resets_at: '2026-10-09T09:00:00.000Z' } } }
  /** Both Waves pass in one turn each: the fixture's turn that goes through, twice. */
  const twoPassingWaves = (): Record<string, unknown>[] => {
    const { passing } = fixtureTurns()
    return [...passing, ...passing]
  }
  const knownWindow = (receivedAt: number, utilization: number) => ({ utilization, resetsAt: RESET_S + 7 * 86_400, status: null, receivedAt, source: 'usage' })
  const limitsFile = (receivedAt: number) => ({ windows: { five_hour: knownWindow(receivedAt, 0.05), seven_day: knownWindow(receivedAt, 0.3) } })

  /** A usage reader that counts its asks and the Waves already sent at each. */
  function reader(h: () => ReturnType<typeof harness>) {
    const asks: { wavesSent: number }[] = []
    const read: UsageReader = () => {
      asks.push({ wavesSent: h().messages().length })
      return Promise.resolve(usageAnswer)
    }
    return { asks, read }
  }

  it('a number older than 5 minutes: exactly one usage ask before wave-started, and the line carries its answer', async () => {
    const box: { h?: ReturnType<typeof harness> } = {}
    const { asks, read } = reader(() => box.h!)
    const h = (box.h = harness({ lines: twoPassingWaves(), limitsFile: limitsFile(START_MS - 5 * 60_000 - 1), usage: read }))
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
    // One ask, before "Run wave" of Wave 1 went; the answer is fresh for every line after it.
    expect(asks).toEqual([{ wavesSent: 0 }])
    const waves = (await h.journal()).filter((event) => event.kind === 'wave-started' || event.kind === 'wave-finished')
    expect(waves.map((event) => event.kind)).toEqual(['wave-started', 'wave-finished', 'wave-started', 'wave-finished'])
    expect(waves[0]).toMatchObject({
      kind: 'wave-started',
      wave: 1,
      limits: { five_hour: { utilization: 0.2, receivedAt: iso(START_MS), resetsAt: iso(RESET_MS) }, seven_day: { utilization: 0.4, receivedAt: iso(START_MS), resetsAt: '2026-10-09T09:00:00.000Z' } },
    })
    for (const event of waves) expect(event).toMatchObject({ limits: { seven_day: { utilization: 0.4, receivedAt: iso(START_MS) } } })
  })

  it('a number at most 5 minutes old: no usage ask, and the lines carry the number known', async () => {
    const box: { h?: ReturnType<typeof harness> } = {}
    const { asks, read } = reader(() => box.h!)
    const h = (box.h = harness({ lines: twoPassingWaves(), limitsFile: limitsFile(START_MS - 5 * 60_000), usage: read }))
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
    expect(asks).toEqual([])
    const started = (await h.journal()).find((event) => event.kind === 'wave-started')
    expect(started).toMatchObject({ limits: { seven_day: { utilization: 0.3, receivedAt: iso(START_MS - 5 * 60_000) } } })
  })

  /**
   * A run waiting on a usage ask that never answers before "Run wave" of Wave 1: the number known
   * is older than 5 minutes. The reader ignores its abort signal, so only the run's own race ends the wait.
   */
  async function hungAsk() {
    let asks = 0
    const read: UsageReader = () => {
      asks += 1
      return new Promise<never>(() => undefined)
    }
    const h = harness({ lines: twoPassingWaves(), limitsFile: limitsFile(START_MS - 5 * 60_000 - 1), usage: read })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => asks === 1, 'the usage ask before Wave 1')
    return h
  }

  /** `promise` settles within `ms`, or the test fails at once instead of waiting for the ask's 30 s timeout. */
  async function within<T>(promise: Promise<T>, what: string, ms = 2000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} did not settle within ${ms} ms`)), ms)
    })
    try {
      return await Promise.race([promise, late])
    } finally {
      clearTimeout(timer)
    }
  }

  it('Force stop during a usage ask that never answers stops the run at once, and no Wave goes', async () => {
    const h = await hungAsk()
    const stopped = await within(h.autopilot.forceStop(PROJECT), 'Force stop')
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-force-stop' })
    expect(h.messages()).toEqual([])
    expect((await h.journal()).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'user-force-stop' }])
  })

  it("the app's quit during a usage ask that never answers stops the run at once, and no Wave goes", async () => {
    const h = await hungAsk()
    await within(h.autopilot.stopAll(), 'the quit')
    expect(h.state()).toMatchObject({ status: 'stopped', reason: 'app-quit' })
    expect(h.messages()).toEqual([])
    expect((await h.journal()).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'app-quit' }])
  })

  it('Stop during a usage ask that never answers answers at once, and no Wave goes', async () => {
    const h = await hungAsk()
    const stopped = await within(h.autopilot.stop(PROJECT), 'Stop')
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    expect(h.messages()).toEqual([])
    expect((await h.journal()).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'user-stop' }])
  })

  it('a number that got old during a Wave is asked anew before its wave-finished, which is fresh for the next wave-started', async () => {
    const box: { h?: ReturnType<typeof harness> } = {}
    const { asks, read } = reader(() => box.h!)
    const h = (box.h = harness({ lines: twoPassingWaves(), limitsFile: limitsFile(START_MS), usage: read }))
    // Each Wave's turn takes 6 minutes on the test's clock: the turn's result moves it.
    h.registry.observe((_sessionId, event) => {
      if (event.type === 'result') clock += 6 * 60_000
    })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'stopped', 'the run to stop')
    // None before Wave 1; one at the end of each Wave, none before Wave 2: the answer at Wave 1's end is fresh.
    expect(asks).toEqual([{ wavesSent: 1 }, { wavesSent: 2 }])
    const finished = (await h.journal()).find((event) => event.kind === 'wave-finished')
    expect(finished).toMatchObject({ limits: { seven_day: { utilization: 0.4, receivedAt: iso(START_MS + 6 * 60_000) } } })
  })
})

/** The 7-day reset of the fixture's passing turn: 2026-10-12T09:00:00Z. */
const WEEK_S = 1791795600
const week = (utilization: number, receivedAt: number) => ({ utilization, resetsAt: WEEK_S, status: null, receivedAt, source: 'usage' as const })
const five = (utilization: number, receivedAt: number, resetsAt = RESET_S) => ({ utilization, resetsAt, status: null, receivedAt, source: 'usage' as const })
const ON: AutopilotBudget = { enabled: true, reserve: 0.15 }
/** Both Waves pass in one turn each; each turn reports the 7-day window at 40 %. */
const twoPassingWaves = (): Record<string, unknown>[] => {
  const { passing } = fixtureTurns()
  return [...passing, ...passing]
}
/** Wave 1 starts at 30 % of the week; its turn takes it to 40 %: more than today's share. */
const spent = () => ({ windows: { five_hour: five(0.05, START_MS), seven_day: week(0.3, START_MS) } })

describe('the budget of the Limits before a Wave (worfy-throughput ticket 41)', () => {

  /** A run whose Wave 1 went and whose Wave 2 waits for the budget. */
  async function stoppedByBudget(budget: AutopilotBudget | (() => AutopilotBudget) = ON) {
    const h = harness({ lines: twoPassingWaves(), limitsFile: spent(), budget })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the budget wait before Wave 2')
    return h
  }

  it("today's share used: Wave 1 runs to its end, Wave 2 does not start; budget-stop, and Wave 2 goes once at the computed time", async () => {
    const h = await stoppedByBudget()
    // What the budget says on the lines the run wrote: from 30 % at Wave 1's start to 40 % now.
    const expected = budgetDecision({ budget: ON, now: START_MS, limits: h.tracker.snapshot(), runs: [await h.journal()], estimate: null, tickets: 1 })
    expect(expected).toMatchObject({ kind: 'stop', cause: 'daily-share', used: expect.closeTo(0.1, 10) })
    const until_ = nextLocalDayStart(START_MS)
    expect(h.messages()).toEqual([WAVE_1])
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'wave-started', 'wave-finished', 'budget-stop', 'waiting-until'])
    const events = await h.journal()
    const stop = events.find((event) => event.kind === 'budget-stop')
    expect(stop).toEqual({
      ...stop,
      cause: 'daily-share',
      share: expect.closeTo((expected as { share: number }).share, 10),
      used: expect.closeTo(0.1, 10),
      need: 0,
      until: iso(until_),
      text: budgetStopText('daily-share', until_),
    })
    expect(events.find((event) => event.kind === 'waiting-until')).toMatchObject({ until: iso(until_) })
    // Waiting, with the reason in words and the time; keep-awake is still held.
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'daily-share', wave: 1, resumesAt: until_, reason: null, message: budgetStopText('daily-share', until_) })
    expect(autopilotStateSchema.parse(h.state())).toEqual(h.state())
    expect(autopilotStatusLine(h.state())).toMatch(/^today's share used · resumes \d\d:\d\d$/)
    expect(h.power).toEqual(['start'])
    expect(h.live().map((timer) => timer.at)).toEqual([until_])

    // The next day: the share is counted anew from the number then, and Wave 2 goes once.
    clock = until_
    h.tracker.record([{ window: 'seven_day', state: week(0.41, clock) }])
    const timer = h.live()[0]!
    timer.fire()
    timer.fire()
    await until(() => h.state().status === 'stopped', 'the run to stop after Wave 2')
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
    // The end of the wait reads the statuses, and the Wave is decided by them (worfy-polish ticket 511).
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'wave-started', 'wave-finished', 'budget-stop', 'waiting-until', 'resumed', 'ticket-status', 'ticket-status', 'wave-started', 'wave-finished', 'ticket-status', 'run-stopped'])
    expect(h.state()).toMatchObject({ status: 'stopped', reason: 'no-ready-wave', message: null })
    expect(h.state().waitingFor).toBeUndefined()
    expect(h.power).toEqual(['start', 'stop'])
  })

  it('still used up at the time: a second budget wait, and the first wait\'s timer firing late resumes nothing', async () => {
    const h = await stoppedByBudget()
    const first = h.live()[0]!
    // The next day the reserve is reached: nothing for that day either.
    clock = first.at
    h.tracker.record([{ window: 'seven_day', state: week(0.86, clock) }])
    first.fire()
    await until(() => h.live().length === 1 && h.live()[0] !== first, 'the second budget wait')
    const second = h.live()[0]!
    expect(second.at).toBe(nextLocalDayStart(first.at))
    first.fire()
    await tick()
    expect(second.cancelled).toBe(false)
    expect(h.messages()).toEqual([WAVE_1])
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'wave-started', 'wave-finished', 'budget-stop', 'waiting-until', 'resumed', 'ticket-status', 'ticket-status', 'budget-stop', 'waiting-until'])
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'daily-share', resumesAt: second.at })
  })

  it('the reserve stored in Settings is the margin the run keeps: 40 % stored gives the share of 1 − 0.40 − 0.30', async () => {
    const store = new AppSettingsStore(join(scratch, 'app-settings.json'))
    store.set({ autopilotBudget: { enabled: true, reservePercent: 40 } })
    const h = await stoppedByBudget(() => budgetFromSettings(store.get()))
    const stop = (await h.journal()).find((event) => event.kind === 'budget-stop')
    expect(stop).toMatchObject({ cause: 'daily-share', share: expect.closeTo((1 - 0.4 - 0.3) / daysToReset(START_MS, WEEK_S * 1000), 10) })
  })

  it('the budget off: the same numbers start Wave 2 at once', async () => {
    const h = harness({ lines: twoPassingWaves(), limitsFile: spent(), budget: { enabled: false, reserve: 0.15 } })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
    expect(await h.kinds()).not.toContain('budget-stop')
    expect(h.timers).toEqual([])
  })

  it('Stop during the budget wait ends the run at once with user-stop: one run-stopped, the timer cancelled, no Wave', async () => {
    const h = await stoppedByBudget()
    const timer = h.live()[0]!
    const stopped = await h.autopilot.stop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-stop', resumesAt: null, message: null, stopping: false })
    expect(timer.cancelled).toBe(true)
    timer.fire()
    await tick()
    expect(h.messages()).toEqual([WAVE_1])
    const events = await h.journal()
    expect(events.map((event) => event.kind)).toEqual(['run-started', 'forecast', 'wave-started', 'wave-finished', 'budget-stop', 'waiting-until', 'run-stopping', 'ticket-status', 'ticket-status', 'run-stopped'])
    expect(events.filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'user-stop' }])
    expect(events.at(-1)).not.toHaveProperty('tickets')
    expect(h.power).toEqual(['start', 'stop'])
  })

  it('Force stop during the budget wait: one run-stopped with user-force-stop and no Tickets, nothing to resume, the timer cancelled', async () => {
    const h = await stoppedByBudget()
    const timer = h.live()[0]!
    const stopped = await h.autopilot.forceStop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-force-stop', resumable: [], resumesAt: null })
    expect(timer.cancelled).toBe(true)
    timer.fire()
    await tick()
    expect(h.messages()).toEqual([WAVE_1])
    const stops = (await h.journal()).filter((event) => event.kind === 'run-stopped')
    expect(stops).toHaveLength(1)
    expect(stops[0]).toMatchObject({ reason: 'user-force-stop' })
    expect(stops[0]).not.toHaveProperty('tickets')
    expect(h.orchestrators.isUnattended(PROJECT)).toBe(false)
  })

  it("the app's quit during the budget wait: one run-stopped with app-quit, the timer cancelled", async () => {
    const h = await stoppedByBudget()
    const timer = h.live()[0]!
    await h.autopilot.stopAll()
    expect(h.state()).toMatchObject({ status: 'stopped', reason: 'app-quit' })
    expect(timer.cancelled).toBe(true)
    expect((await h.journal()).filter((event) => event.kind === 'run-stopped')).toMatchObject([{ reason: 'app-quit' }])
  })

  it('a Stop clicked as the budget wait ends, its step behind the resume: Wave 2 does not go, one run-stopped', async () => {
    const h = await stoppedByBudget()
    const timer = h.live()[0]!
    clock = timer.at
    timer.fire()
    const answer = h.autopilot.stop(PROJECT)
    await until(() => h.state().status === 'stopped', 'the run to stop')
    await answer
    expect(h.messages()).toEqual([WAVE_1])
    const events = await h.journal()
    expect(events.map((event) => event.kind)).toEqual(['run-started', 'forecast', 'wave-started', 'wave-finished', 'budget-stop', 'waiting-until', 'resumed', 'run-stopping', 'ticket-status', 'ticket-status', 'run-stopped'])
    expect(events.at(-1)).toMatchObject({ reason: 'user-stop' })
  })

  it("today's share left but the 5-hour window full before Wave 2: waits for its reset, not for the next day, and goes on by itself", async () => {
    const fiveReset = RESET_S + 2 * 3600
    const h = harness({ lines: twoPassingWaves(), limitsFile: { windows: { five_hour: five(0.05, START_MS), seven_day: week(0.4, START_MS) } }, budget: ON })
    // Wave 1's turn fills the 5-hour window.
    let filled = false
    h.registry.observe((_sessionId, event) => {
      if (event.type !== 'result' || filled) return
      filled = true
      h.tracker.record([{ window: 'five_hour', state: five(1, clock, fiveReset) }])
    })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the 5-hour window')
    const expected = budgetResumeAt({ now: START_MS, dayLeft: true, fiveHourResetsAt: fiveReset * 1000, sevenDayResetsAt: WEEK_S * 1000 })
    expect(expected).toBe(Math.min(fiveReset * 1000 + RESUME_MARGIN_MS, nextLocalDayStart(START_MS)))
    expect((await h.journal()).find((event) => event.kind === 'budget-stop')).toMatchObject({ cause: 'five-hour', until: iso(expected) })
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'five-hour', resumesAt: expected, message: budgetStopText('five-hour', expected) })
    expect(autopilotStatusLine(h.state())).toMatch(/^5-hour limits full · resumes \d\d:\d\d$/)
    // The reset: Wave 2 goes.
    clock = expected
    h.tracker.record([{ window: 'five_hour', state: five(0, clock, fiveReset + 5 * 3600) }])
    h.live()[0]!.fire()
    await until(() => h.state().status === 'stopped', 'the run to stop after Wave 2')
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
  })

  it('with the budget on, a refusal of the Limits still goes limits-hit → waiting-until → resumed, waiting for the limits', async () => {
    const h = harness({ limitsFile: { windows: { seven_day: week(0.39, START_MS) } }, budget: { enabled: true, reserve: 0 } })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    const resumesAt = RESET_MS + RESUME_MARGIN_MS
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'limits', resumesAt, message: null })
    expect(autopilotStatusLine(h.state(), { timeZone: 'UTC' })).toBe('waiting for limits · resumes 07:12')
    clock = resumesAt
    h.live()[0]!.fire()
    await until(() => h.messages().length >= 3, 'the continuation and Wave 2')
    await h.autopilot.forceStop(PROJECT)
    const kinds = await h.kinds()
    expect(kinds.slice(0, 7)).toEqual(['run-started', 'forecast', 'wave-started', 'limits-hit', 'waiting-until', 'resumed', 'wave-finished'])
    expect(kinds).not.toContain('budget-stop')
  })
})

describe('the Run mode at the boundary of a Wave (worfy-resource-planner ticket 05)', () => {
  // Local time is the process's: the window 23:00–07:00 is read in UTC here, and every moment is UTC.
  let zone: string | undefined
  beforeEach(() => {
    zone = process.env.TZ
    process.env.TZ = 'UTC'
  })
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })
  const NIGHT: StartWindow = { from: 23, to: 7 }
  const HOUR = 3_600_000
  /** 5 October 2026 at hh:mm UTC. */
  const oct5 = (hour: number, minute = 0): number => Date.UTC(2026, 9, 5, hour, minute)
  const utc = { timeZone: 'UTC' }

  /** A past run of the Project: `waves` Waves of `minutes` minutes each, before this test's run. */
  function pastWaves(waves: number, minutes: number): void {
    const dir = join(scratch, 'data-root', 'autopilot')
    mkdirSync(dir, { recursive: true })
    const run = PAST_RUN
    const start = Date.UTC(2026, 9, 1, 0, 0)
    const line = (at: number, fields: Record<string, unknown>) => JSON.stringify({ at: iso(at), run, project: PROJECT, epic: EPIC, ...fields })
    const lines = [line(start, { kind: 'run-started' })]
    for (let wave = 1; wave <= waves; wave++) {
      const from = start + (wave - 1) * (minutes + 60) * 60_000
      lines.push(line(from, { kind: 'wave-started', wave, tickets: ['01'] }), line(from + minutes * 60_000, { kind: 'wave-finished', wave, tickets: ['01'] }))
    }
    lines.push(line(start + waves * (minutes + 60) * 60_000, { kind: 'run-stopped', reason: 'no-ready-wave' }))
    writeFileSync(join(dir, `${run}.jsonl`), lines.join('\n') + '\n')
  }

  /** A run in `mode` started at `at` over two Waves that pass, with the window 23:00–07:00 and the budget off unless `options` say. */
  async function started(mode: RunMode, at: number, options: HarnessOptions = {}) {
    clock = at
    const h = harness({ lines: twoPassingWaves(), window: NIGHT, budget: { enabled: false, reserve: 0.15 }, ...options })
    await h.autopilot.start(PROJECT, EPIC, { mode })
    return h
  }

  /** A run in Start window started at 20:00, waiting for 23:00 before its first Wave. */
  async function outsideAtEight() {
    const h = await started('start-window', oct5(20))
    await until(() => h.state().status === 'waiting', 'the wait for the Start window')
    return h
  }

  it('Start window, started at 20:00 with the window 23:00–07:00: run-started, start-window outside, waiting-until 23:00; at 23:00 resumed and the Wave', async () => {
    const h = await outsideAtEight()
    const opens = oct5(23)
    const text = windowWaitText({ reason: 'outside', window: NIGHT, until: opens })
    expect(text).toBe('Outside the start window 23:00–07:00: Autopilot continues at 23:00')
    expect(h.messages()).toEqual([])
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'start-window', 'waiting-until'])
    const events = await h.journal()
    expect(events[0]).toMatchObject({ kind: 'run-started', mode: 'start-window', by: 'button' })
    expect(events[2]).toEqual({ ...events[2], kind: 'start-window', reason: 'outside', until: iso(opens), text })
    expect(events[2]).not.toHaveProperty('durationP90Ms')
    expect(events[3]).toMatchObject({ kind: 'waiting-until', until: iso(opens) })
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'start-window', windowReason: 'outside', wave: 0, resumesAt: opens, reason: null, message: text })
    expect(autopilotStateSchema.parse(h.state())).toEqual(h.state())
    expect(autopilotStatusLine(h.state(), utc)).toBe('outside start window · resumes 23:00')
    // The run lives and keeps the Mac awake while it waits.
    expect(h.power).toEqual(['start'])
    expect(h.live().map((timer) => timer.at)).toEqual([opens])

    clock = opens
    h.live()[0]!.fire()
    await until(() => h.state().status === 'stopped', 'the run to stop after Wave 2')
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
    const kinds = await h.kinds()
    expect(kinds.slice(0, 6)).toEqual(['run-started', 'forecast', 'start-window', 'waiting-until', 'resumed', 'wave-started'])
    expect(kinds.filter((kind) => kind === 'start-window')).toHaveLength(1)
    expect(h.state()).toMatchObject({ status: 'stopped', reason: 'no-ready-wave', message: null })
    expect(h.state().waitingFor).toBeUndefined()
    expect(h.state().windowReason).toBeUndefined()
  })

  it('after the wait the window is asked again: a timer that fires while the window is still shut waits once more, and the Wave goes only inside it', async () => {
    const h = await outsideAtEight()
    const first = h.live()[0]!
    // The wake-up lands before the window opens (an edge the clocks skipped wakes the run outside, too).
    clock = oct5(22, 59)
    first.fire()
    await until(() => h.live().length === 1 && h.live()[0] !== first, 'the second wait for the window')
    expect(h.messages()).toEqual([])
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'start-window', 'waiting-until', 'resumed', 'start-window', 'waiting-until'])
    expect(h.live()[0]!.at).toBe(oct5(23))
    // The first timer firing again resumes nothing.
    first.fire()
    await tick()
    expect(h.messages()).toEqual([])
    clock = oct5(23)
    h.live()[0]!.fire()
    await until(() => h.messages().length === 2, 'both Waves')
  })

  it("a person's turn during the wait for the window does not end it: no resumed, the timer stays", async () => {
    const h = await outsideAtEight()
    const timer = h.live()[0]!
    h.registry.get(orchestratorSession(h.registry)).send('how is it going?')
    await until(() => h.messages().length === 1, "the person's message")
    await tick(100)
    expect(timer.cancelled).toBe(false)
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'start-window', resumesAt: oct5(23) })
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'start-window', 'waiting-until'])
  })

  it('5 past Waves of 2 hours, now 06:00: start-window wave-too-long until 23:00, with the p90', async () => {
    pastWaves(5, 120)
    const h = await started('start-window', oct5(6))
    await until(() => h.state().status === 'waiting', 'the wait for the next window')
    const opens = oct5(23)
    const text = windowWaitText({ reason: 'wave-too-long', window: NIGHT, until: opens, wave: 1, p90: 2 * HOUR })
    expect(text).toBe('Wave 1 usually takes up to 2 h 0 min and would end after 07:00: Autopilot continues at 23:00')
    expect(h.messages()).toEqual([])
    const events = await h.journal()
    expect(events.map((event) => event.kind)).toEqual(['run-started', 'forecast', 'start-window', 'waiting-until'])
    expect(events[2]).toMatchObject({ kind: 'start-window', reason: 'wave-too-long', until: iso(opens), text, durationP90Ms: 2 * HOUR })
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'start-window', windowReason: 'wave-too-long', resumesAt: opens, message: text })
    expect(autopilotStatusLine(h.state(), utc)).toBe('wave too long for window · resumes 23:00')
  })

  it('4 past Waves of 2 hours, now 06:00: too few samples, the Wave goes, and its state says so while it runs; with the fifth sample the next Wave is checked', async () => {
    pastWaves(4, 120)
    const h = await started('start-window', oct5(6))
    await until(() => h.state().status === 'waiting', 'the wait before Wave 2')
    expect(h.messages()).toEqual([WAVE_1])
    const during = h.states.filter((state) => state.status === 'running' && state.wave === 1)
    expect(during.length).toBeGreaterThan(0)
    expect(during.every((state) => state.message === unknownDurationText(1))).toBe(true)
    expect(unknownDurationText(1)).toBe('Not enough data on Wave duration: Wave 1 started without the window check')
    // Wave 1 gives the fifth sample: the p90 is 2 hours, and Wave 2 would end after 07:00.
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'wave-started', 'wave-finished', 'start-window', 'waiting-until'])
    expect((await h.journal())[4]).toMatchObject({ kind: 'start-window', reason: 'wave-too-long', durationP90Ms: 2 * HOUR })
    expect(h.state()).toMatchObject({ status: 'waiting', wave: 1, windowReason: 'wave-too-long', message: windowWaitText({ reason: 'wave-too-long', window: NIGHT, until: oct5(23), wave: 2, p90: 2 * HOUR }) })
  })

  it('a Wave started at 06:50 runs to wave-finished at 08:00, past the window; the next one waits for the window', async () => {
    clock = oct5(6, 50)
    const h = harness({ lines: twoPassingWaves(), window: NIGHT })
    // Wave 1 takes 70 minutes on the test's clock.
    h.registry.observe((_sessionId, event) => {
      if (event.type === 'prompt' && event.text === WAVE_1) clock = oct5(8)
    })
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await until(() => h.state().status === 'waiting', 'the wait before Wave 2')
    expect(h.messages()).toEqual([WAVE_1])
    expect(await h.kinds()).toEqual(['run-started', 'wave-started', 'wave-finished', 'start-window', 'waiting-until'])
    expect((await h.journal()).find((event) => event.kind === 'start-window')).toMatchObject({ reason: 'outside', until: iso(oct5(23)) })
    expect(h.state()).toMatchObject({ status: 'waiting', wave: 1, waitingFor: 'start-window', windowReason: 'outside', resumesAt: oct5(23) })
  })

  it("Fastest with the budget on and today's share used: Wave 2 goes at once, no budget-stop, no window", async () => {
    const h = await started('fastest', START_MS, { limitsFile: spent(), budget: ON })
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
    const kinds = await h.kinds()
    expect(kinds).not.toContain('budget-stop')
    expect(kinds).not.toContain('start-window')
    expect((await h.journal())[0]).toMatchObject({ kind: 'run-started', mode: 'fastest' })
    expect(h.timers).toEqual([])
  })

  it('Fastest outside the window: the Wave goes at 20:00', async () => {
    const h = await started('fastest', oct5(20))
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
    expect(await h.kinds()).not.toContain('start-window')
  })

  it("Budget-aware with the budget's switch off: budget-stop before Wave 2 all the same, with the reserve of Settings", async () => {
    const h = await started('budget-aware', START_MS, { limitsFile: spent(), budget: { enabled: false, reserve: 0.15 } })
    await until(() => h.state().status === 'waiting', 'the budget wait before Wave 2')
    expect(h.messages()).toEqual([WAVE_1])
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'wave-started', 'wave-finished', 'budget-stop', 'waiting-until'])
    expect((await h.journal())[0]).toMatchObject({ kind: 'run-started', mode: 'budget-aware' })
    const expected = budgetDecision({ budget: ON, now: START_MS, limits: h.tracker.snapshot(), runs: [await h.journal()], estimate: null, tickets: 1 })
    expect((await h.journal()).find((event) => event.kind === 'budget-stop')).toMatchObject({ cause: 'daily-share', share: expect.closeTo((expected as { share: number }).share, 10) })
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'daily-share' })
    expect(h.state().windowReason).toBeUndefined()
  })

  it('Start window with the budget off: only the window; inside it both Waves go on a used share', async () => {
    // 06:10: inside 23:00–07:00.
    const h = await started('start-window', START_MS, { limitsFile: spent() })
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
    expect(await h.kinds()).not.toContain('budget-stop')
  })

  it('Start window with the budget on: the window lets Wave 2 go, then the budget stops it', async () => {
    const h = await started('start-window', START_MS, { limitsFile: spent(), budget: ON })
    await until(() => h.state().status === 'waiting', 'the budget wait before Wave 2')
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'wave-started', 'wave-finished', 'budget-stop', 'waiting-until'])
    expect(h.state()).toMatchObject({ waitingFor: 'daily-share' })
  })

  it('five_hour (stub Limits): Start window, budget on, the 5-hour window full until 07:30 — budget-stop five-hour first; after resumed at 07:32, start-window outside until 23:00', async () => {
    const fiveReset = oct5(7, 30) / 1000
    const at = oct5(6, 30)
    const limitsFile = { windows: { five_hour: five(1, at, fiveReset), seven_day: week(0.1, at) } }
    const h = await started('start-window', at, { limitsFile, budget: ON })
    await until(() => h.state().status === 'waiting', 'the wait for the 5-hour window')
    const resumes = budgetResumeAt({ now: at, dayLeft: true, fiveHourResetsAt: fiveReset * 1000, sevenDayResetsAt: WEEK_S * 1000 })
    expect(resumes).toBe(oct5(7, 32))
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'budget-stop', 'waiting-until'])
    expect((await h.journal())[2]).toMatchObject({ kind: 'budget-stop', cause: 'five-hour', until: iso(resumes) })
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'five-hour', resumesAt: resumes })
    // The 5-hour window resets; the Start window has closed by then.
    clock = resumes
    h.tracker.record([{ window: 'five_hour', state: five(0, clock, fiveReset + 5 * 3600) }])
    h.live()[0]!.fire()
    // The state says start-window only after both journal lines are written; a journal line can be
    // read before its append is done, and the state follows only then.
    await until(() => h.state().waitingFor === 'start-window', 'the wait for the Start window')
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'budget-stop', 'waiting-until', 'resumed', 'start-window', 'waiting-until'])
    expect((await h.journal())[5]).toMatchObject({ kind: 'start-window', reason: 'outside', until: iso(oct5(23)) })
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'start-window', windowReason: 'outside', resumesAt: oct5(23) })
    expect(h.messages()).toEqual([])
  })

  it('without a five_hour window in the Limits: Start window with the budget on waits for nothing and writes nothing of it', async () => {
    const at = oct5(6, 30)
    // The turns report the 7-day window only, as the owner's subscription does.
    const lines = twoPassingWaves().map((line) => {
      if (line.type !== 'rate_limit_event') return line
      const info = line.rate_limit_info as Record<string, unknown>
      const windows = { ...(info.unifiedWindows as Record<string, unknown>) }
      delete windows.five_hour
      // The week stays at 10 %: today's share is not used, so only the 5-hour window could stop a Wave.
      windows.seven_day = { ...(windows.seven_day as Record<string, unknown>), utilization: 0.1 }
      return { ...line, rate_limit_info: { ...info, rateLimitType: 'seven_day', resetsAt: WEEK_S, unifiedWindows: windows } }
    })
    const h = await started('start-window', at, { lines, limitsFile: { windows: { seven_day: week(0.1, at) } }, budget: ON })
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect(h.tracker.snapshot().windows.five_hour).toBeUndefined()
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
    const events = await h.journal()
    expect(events.map((event) => event.kind)).not.toContain('budget-stop')
    expect(events.map((event) => event.kind)).not.toContain('waiting-until')
    expect(JSON.stringify(events)).not.toMatch(/5-hour|five-hour/)
    expect(h.states.some((state) => state.waitingFor !== undefined)).toBe(false)
  })

  it('Stop during the wait for the window ends the run at once with user-stop: the timer cancelled, no Wave, no resumed after', async () => {
    const h = await outsideAtEight()
    const timer = h.live()[0]!
    const stopped = await h.autopilot.stop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-stop', resumesAt: null, message: null, stopping: false })
    expect(stopped.waitingFor).toBeUndefined()
    expect(timer.cancelled).toBe(true)
    timer.fire()
    await tick()
    expect(h.messages()).toEqual([])
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'start-window', 'waiting-until', 'run-stopping', 'run-stopped'])
    expect((await h.journal()).at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'user-stop' })
    expect(h.power).toEqual(['start', 'stop'])
  })

  it('Force stop during the wait for the window: user-force-stop and no Tickets, the timer cancelled, the Orchestrator given back', async () => {
    const h = await outsideAtEight()
    const timer = h.live()[0]!
    const stopped = await h.autopilot.forceStop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-force-stop', resumable: [], resumesAt: null })
    expect(timer.cancelled).toBe(true)
    timer.fire()
    await tick()
    expect(h.messages()).toEqual([])
    const events = await h.journal()
    expect(events.map((event) => event.kind)).not.toContain('resumed')
    const stops = events.filter((event) => event.kind === 'run-stopped')
    expect(stops).toHaveLength(1)
    expect(stops[0]).toMatchObject({ reason: 'user-force-stop' })
    expect(stops[0]).not.toHaveProperty('tickets')
    expect(h.orchestrators.isUnattended(PROJECT)).toBe(false)
  })

  it("the app's quit during the wait for the window: one run-stopped with app-quit, the timer cancelled", async () => {
    const h = await outsideAtEight()
    const timer = h.live()[0]!
    await h.autopilot.stopAll()
    expect(h.state()).toMatchObject({ status: 'stopped', reason: 'app-quit' })
    expect(timer.cancelled).toBe(true)
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'start-window', 'waiting-until', 'run-stopped'])
  })

  it('a Stop clicked as the wait for the window ends, its step behind the resume: resumed, then run-stopped, and no Wave', async () => {
    const h = await outsideAtEight()
    const timer = h.live()[0]!
    clock = timer.at
    timer.fire()
    const answer = h.autopilot.stop(PROJECT)
    await until(() => h.state().status === 'stopped', 'the run to stop')
    await answer
    expect(h.messages()).toEqual([])
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'start-window', 'waiting-until', 'resumed', 'run-stopping', 'run-stopped'])
    expect((await h.journal()).at(-1)).toMatchObject({ reason: 'user-stop' })
  })

  // Round 1 of the review of PR 1215.

  it('p90 of the Waves longer than the whole window: started at 14:00 with the window 03:00–04:00 and a p90 of 1 h 10 min, the run stops at once with window-too-short', async () => {
    const SHORT: StartWindow = { from: 3, to: 4 }
    // 5 past Waves of 70 minutes: the p90 is 1 h 10 min.
    pastWaves(5, 70)
    clock = oct5(14)
    const h = harness({ lines: twoPassingWaves(), budget: { enabled: false, reserve: 0.15 }, runSettings: () => ({ mode: 'start-window', window: SHORT }) })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'stopped', 'the run to stop')
    const text = windowNeverFitsText(SHORT, 1, 70 * 60_000)
    expect(text).toBe('Wave 1 usually takes up to 1 h 10 min, longer than the Start window 03:00–04:00: widen the window or start the Run in another mode.')
    expect(h.state()).toMatchObject({ status: 'stopped', reason: 'window-too-short', message: text, resumesAt: null })
    expect(autopilotStatusLine(h.state())).toBe('stopped: window too short')
    expect(autopilotStateSchema.parse(h.state())).toEqual(h.state())
    expect(h.messages()).toEqual([])
    expect(await h.kinds()).toEqual(['run-started', 'forecast', 'run-stopped'])
    expect((await h.journal()).at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'window-too-short' })
    expect(h.timers).toEqual([])
    expect(h.power).toEqual(['start', 'stop'])
  })

  it('p90 exactly as long as the window: no stop, the run waits for the window to open', async () => {
    const SHORT: StartWindow = { from: 3, to: 4 }
    pastWaves(5, 60)
    clock = oct5(14)
    const h = harness({ lines: twoPassingWaves(), budget: { enabled: false, reserve: 0.15 }, runSettings: () => ({ mode: 'start-window', window: SHORT }) })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait for the window')
    expect(h.state()).toMatchObject({ waitingFor: 'start-window', windowReason: 'outside', resumesAt: Date.UTC(2026, 9, 6, 3, 0) })
  })

  it('a Stop or a Force stop during the wait for the window, before any Wave: the Tickets of the last Force stop stay resumable for the next run', async () => {
    // Run A: its Wave takes 01 and 02 and is interrupted by Force stop during the wait for the Limits.
    clock = START_MS
    const h = harness({ window: NIGHT })
    const waves = vi.spyOn(h.launcher, 'autopilotWave')
    h.setMarks('claimed')
    await h.autopilot.start(PROJECT, EPIC, { mode: 'fastest' })
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    expect(await h.autopilot.forceStop(PROJECT)).toMatchObject({ reason: 'user-force-stop', resumable: [1, 2] })
    // Run B in Start window at 20:00: it waits, and a Stop ends it before any Wave.
    clock = oct5(20)
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await until(() => h.state().status === 'waiting' && h.state().waitingFor === 'start-window', 'run B to wait for the window')
    expect(await h.autopilot.stop(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [1, 2] })
    // Run C, the same, ended by Force stop.
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await until(() => h.state().status === 'waiting' && h.state().waitingFor === 'start-window', 'run C to wait for the window')
    expect(await h.autopilot.forceStop(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop', resumable: [1, 2] })
    // Run D goes at once and takes them along.
    h.setMarks('done')
    await h.autopilot.start(PROJECT, EPIC, { mode: 'fastest' })
    await until(() => waves.mock.calls.length === 2, 'the first Wave of run D')
    expect(waves.mock.calls.map((call) => call[2])).toEqual([[], [1, 2]])
    await h.autopilot.forceStop(PROJECT)
  })

  it('Settings changed between Wave 1 and Wave 2: the mode stays the run\'s, the new window counts from Wave 2', async () => {
    let settings: AutopilotRunSettings = { mode: 'start-window', window: NIGHT }
    clock = START_MS
    const h = harness({ lines: twoPassingWaves(), runSettings: () => settings })
    // While Wave 1 runs the person picks Fastest and the window 09:00–17:00.
    h.registry.observe((_sessionId, event) => {
      if (event.type === 'prompt' && event.text === WAVE_1) settings = { mode: 'fastest', window: { from: 9, to: 17 } }
    })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'waiting', 'the wait before Wave 2')
    expect(h.messages()).toEqual([WAVE_1])
    expect((await h.journal())[0]).toMatchObject({ kind: 'run-started', mode: 'start-window' })
    expect(await h.kinds()).toEqual(['run-started', 'wave-started', 'wave-finished', 'start-window', 'waiting-until'])
    expect(h.state()).toMatchObject({ waitingFor: 'start-window', windowReason: 'outside', resumesAt: oct5(9) })
  })

  it('Force stop during a Wave that went without the check of its duration: the stopped state has no message', async () => {
    // 06:10, inside the window, no past Waves: Wave 1 goes unchecked; its turn is refused by the Limits.
    clock = START_MS
    const h = harness({ window: NIGHT })
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await until(() => h.state().status === 'waiting', 'the wait for the Limits')
    expect(h.state()).toMatchObject({ waitingFor: 'limits', wave: 1, message: unknownDurationText(1) })
    const stopped = await h.autopilot.forceStop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-force-stop', message: null })
    expect(h.state().message).toBeNull()
  })

  it('a Limits wait begun while the Wave settles does not live on into the wait for the window: the refused turn puts the cycle back in `turn`, the files do not end the Wave, and the continuation goes before the boundary', async () => {
    const { refused, passing } = fixtureTurns()
    // Wave 1 goes through; a person's turn while its Tickets are still in work is refused by the Limits.
    clock = START_MS
    const h = harness({ lines: [...passing, ...refused, ...passing], window: NIGHT })
    h.setMarks('claimed')
    await h.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    await until(() => h.messages().length === 1, 'Wave 1')
    const session = h.registry.get(orchestratorSession(h.registry))
    await until(() => session.state === 'idle', 'the turn of Wave 1 to end')
    session.send('how is it going?')
    await until(() => h.state().status === 'waiting' && h.state().waitingFor === 'limits', 'the wait for the Limits while the Wave settles')
    const limitsTimer = h.live()[0]!
    // The Tickets are done at 08:00, after the window. The Wave does not end by the files while the Limits wait goes on.
    clock = oct5(8)
    const before = (await h.kinds()).length
    for (const num of [1, 2]) writeTicket(num, 'done — 2026-10-06')
    for (const watcher of h.watchers) watcher()
    await until(async () => (await h.kinds()).length === before + 2, 'the files read')
    await tick(100)
    // The claims of 01 and 02 at the end of the turn of Wave 1 (worfy-polish ticket 511), then both done.
    const settled = ['run-started', 'wave-started', 'ticket-status', 'ticket-status', 'limits-hit', 'waiting-until', 'ticket-status', 'ticket-status']
    expect(await h.kinds()).toEqual(settled)
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'limits', wave: 1 })
    expect(h.live()).toEqual([limitsTimer])
    // At the reset the continuation goes; its turn ends the Wave, and only then the boundary waits for the window.
    clock = limitsTimer.at
    limitsTimer.fire()
    // The state says start-window only after both journal lines, start-window and waiting-until, are written.
    await until(() => h.state().status === 'waiting' && h.state().waitingFor === 'start-window', 'the wait for the window')
    expect(await h.kinds()).toEqual([...settled, 'resumed', 'wave-finished', 'start-window', 'waiting-until'])
    expect(h.messages()).toHaveLength(3)
    expect(h.messages()[2]!.startsWith(CONTINUE_TEXT)).toBe(true)
    expect(h.state()).toMatchObject({ status: 'waiting', waitingFor: 'start-window', windowReason: 'outside' })
    expect(h.live()).toHaveLength(1)
    expect(h.live()[0]!.at).toBe(oct5(23))
  })

  it('a start that names no mode goes in the default of Settings, read at the start', async () => {
    clock = oct5(20)
    const h = harness({ lines: twoPassingWaves(), window: NIGHT })
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.state().status === 'stopped', 'the run to stop')
    expect((await h.journal())[0]).toMatchObject({ kind: 'run-started', mode: 'fastest' })
    expect(h.messages()).toEqual([WAVE_1, WAVE_2])
  })
})

describe('observeSessionLimits', () => {
  it('reports the changes of the Limits status of one Session only, once per change', () => {
    const sinks = new Set<(sessionId: string, event: AgentEvent) => void>()
    const seen: SessionLimitsStatus[] = []
    const off = observeSessionLimits(
      (sink) => {
        sinks.add(sink)
        return () => sinks.delete(sink)
      },
      (sessionId) => sessionId === 'mine',
      (status) => seen.push(status),
    )
    // The events of a rate_limit_event (`limits`, and `limit_reached` for a refusal), as a Session sends them.
    const emit = (sessionId: string, status: string, resetsAt: number | null) => {
      const message = { type: 'rate_limit_event', rate_limit_info: { status, rateLimitType: 'five_hour', resetsAt } }
      for (const event of sdkMessageToEvents(message)) for (const sink of sinks) sink(sessionId, event)
    }
    emit('mine', 'allowed', 1)
    emit('mine', 'allowed', 1)
    emit('other', 'rejected', 2)
    emit('mine', 'rejected', 2)
    for (const sink of sinks) sink('mine', { type: 'busy' } as unknown as AgentEvent)
    off()
    emit('mine', 'allowed', 3)
    expect(seen).toEqual([
      { status: 'allowed', window: 'five_hour', resetsAt: 1 },
      { status: 'rejected', window: 'five_hour', resetsAt: 2 },
    ])
  })
})

describe('wallTimer', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('goes by the wall clock: after a sleep that moved the clock past the time it fires within WALL_TICK_MS', () => {
    vi.useFakeTimers()
    let now = 0
    const fired: number[] = []
    wallTimer(() => now)(3 * 3_600_000, () => fired.push(now))
    vi.advanceTimersByTime(2 * WALL_TICK_MS)
    expect(fired).toEqual([])
    // The Mac slept: the wall clock is past the time, the process's timers are not.
    now = 3 * 3_600_000 + 5_000
    vi.advanceTimersByTime(WALL_TICK_MS)
    expect(fired).toEqual([now])
    vi.advanceTimersByTime(10 * WALL_TICK_MS)
    expect(fired).toHaveLength(1)
  })

  it('fires once when the wall clock reaches the time, and not at all once cancelled', async () => {
    let now = 0
    const schedule = wallTimer(() => now)
    const fired: string[] = []
    schedule(40, () => fired.push('first'))
    const cancel = schedule(40, () => fired.push('cancelled'))
    cancel()
    await tick(10)
    expect(fired).toEqual([])
    now = 40
    await tick(120)
    expect(fired).toEqual(['first'])
  })
})

describe('the waiting state on autopilot.changed', () => {
  const waiting: AutopilotState = { projectId: 'p', epic: 'e', status: 'waiting', wave: 2, backgroundTasks: 0, resumesAt: RESET_MS + RESUME_MARGIN_MS, reason: null, message: null, resumable: [], stopping: false, ticketsInWork: 0, harnessBehind: null, revision: 4 }

  it('sends the state and its resume time, without keys outside the contract', () => {
    const sent: unknown[] = []
    const target = { send: (_channel: string, payload: unknown) => sent.push(payload) }
    emit(target, autopilotChanged, { ...waiting, timer: 7 } as AutopilotState)
    expect(sent).toEqual([waiting])
    expect(autopilotStatusLine(waiting, { timeZone: 'Europe/Berlin' })).toBe('waiting for limits · resumes 09:12')
    expect(autopilotStatusLine({ ...waiting, resumesAt: null })).toBe('waiting for limits')
  })

  it('refuses a resume time of the wrong type and an unknown status', () => {
    const target = { send: () => undefined }
    for (const bad of [{ resumesAt: '07:12' }, { resumesAt: -1 }, { resumesAt: 1.5 }, { status: 'sleeping' }]) {
      expect(() => emit(target, autopilotChanged, { ...waiting, ...bad } as unknown as AutopilotState), JSON.stringify(bad)).toThrow('invalid event payload')
    }
    expect(autopilotStateSchema.safeParse({ ...waiting, resumesAt: undefined }).success).toBe(false)
  })
})

describe('LimitsWait', () => {
  function wait() {
    let now = START_MS
    const cancelled: number[] = []
    const subject = new LimitsWait({
      state: () => ({ windows: {} }),
      observeSession: () => () => undefined,
      send: () => undefined,
      now: () => now,
      schedule: (at) => () => cancelled.push(at),
    })
    return { subject, cancelled, at: (ms: number) => (now = ms) }
  }

  it('counts the wait from its first refusal until a turn goes through, then starts over', () => {
    const w = wait()
    const hit = { window: null, resetsAt: null }
    expect(w.subject.plan(hit)).toMatchObject({ kind: 'recheck' })
    w.at(START_MS + MAX_WAIT_MS)
    expect(w.subject.plan(hit)).toMatchObject({ kind: 'give-up' })
    w.subject.passed()
    expect(w.subject.plan(hit)).toEqual({ kind: 'recheck', at: START_MS + MAX_WAIT_MS + RECHECK_MS })
  })

  it('a turn that goes through during the wait cancels its timer', () => {
    const w = wait()
    w.subject.wait(START_MS + 1000, () => undefined)
    expect(w.subject.until).toBe(START_MS + 1000)
    w.subject.passed()
    expect(w.cancelled).toEqual([START_MS + 1000])
    expect(w.subject.until).toBeNull()
  })

  it('takes a `rejected` for a refusal only when it came during the turn; from before, only with an error text about the Limits', () => {
    let listener: ((status: SessionLimitsStatus) => void) | null = null
    const subject = new LimitsWait({
      state: () => ({ windows: {} }),
      observeSession: (_isSession, each) => {
        listener = each
        return () => undefined
      },
      send: () => undefined,
    })
    subject.watch(() => true)
    const rejected: SessionLimitsStatus = { status: 'rejected', window: 'seven_day_opus', resetsAt: RESET_S }
    const serverError = { isError: true, interrupted: false, message: 'API Error: 500' }
    const limitsError = { isError: true, interrupted: false, message: "You've hit your limit · resets 3pm" }

    subject.turnStarted()
    listener!(rejected)
    expect(subject.hitOf(serverError)).toEqual({ window: 'seven_day_opus', resetsAt: RESET_S })
    subject.turnStarted()
    expect(subject.hitOf(serverError)).toBeNull()
    expect(subject.hitOf(limitsError)).toEqual({ window: 'seven_day_opus', resetsAt: RESET_S, byText: true })
    listener!({ status: 'allowed', window: 'five_hour', resetsAt: RESET_S })
    expect(subject.hitOf(serverError)).toBeNull()
    expect(subject.hitOf(limitsError)).toEqual({ window: null, resetsAt: null })
  })

  // worfy-polish ticket 583.
  it('refused by the text alone with a `rejected` left from before: one try after 30 minutes, then the window that refuses now, until every window has room; a turn that goes through starts over', () => {
    let listener: ((status: SessionLimitsStatus) => void) | null = null
    let sooner: () => boolean = () => false
    let now = START_MS
    const H = 3_600_000
    const week = { utilization: 0.1, resetsAt: S(START_MS + 144 * H), status: null, receivedAt: START_MS, source: 'usage' }
    const refusing = { utilization: 1, resetsAt: S(START_MS + 2 * H), status: 'rejected', receivedAt: START_MS, source: 'sdk' }
    let windows: LimitsState['windows'] = { seven_day: week, five_hour: refusing }
    const subject = new LimitsWait({
      state: () => ({ windows }),
      observeSession: (_isSession, each) => {
        listener = each
        return () => undefined
      },
      send: () => undefined,
      now: () => now,
      schedule: (_at, _fire, early) => {
        sooner = early ?? sooner
        return () => undefined
      },
    })
    subject.watch(() => true)
    subject.turnStarted()
    listener!({ status: 'rejected', window: 'seven_day', resetsAt: S(START_MS - 60_000) })
    const refused = () => {
      subject.turnStarted()
      return subject.plan(subject.hitOf({ isError: true, interrupted: false, message: "You've hit your limit · resets 3pm" })!)
    }
    expect(refused()).toEqual({ kind: 'recheck', at: START_MS + RECHECK_MS })
    now += RECHECK_MS
    subject.resume()
    const plan = refused()
    expect(plan).toEqual({ kind: 'at', at: START_MS + 2 * H + RESUME_MARGIN_MS, resetsAt: START_MS + 2 * H, window: 'five_hour' })
    subject.wait((plan as { at: number }).at, () => undefined)
    now += 60_000
    expect(sooner()).toBe(false)
    windows = { ...windows, five_hour: { ...refusing, utilization: 0.02, status: null, receivedAt: now, source: 'usage' } }
    expect(sooner()).toBe(true)
    // Refused once more with room everywhere: a try every 30 minutes.
    subject.resume()
    expect(refused()).toEqual({ kind: 'recheck', at: now + RECHECK_MS })
    subject.passed()
    windows = { seven_day: week, five_hour: refusing }
    expect(refused()).toEqual({ kind: 'recheck', at: now + RECHECK_MS })
  })

  // worfy-polish ticket 603.
  it('goes by the model of the last `init` of its Session: the week of another model is not waited for, and holds no wait that is over', () => {
    const sinks: EventSink[] = []
    let sooner: () => boolean = () => false
    let now = START_MS
    const H = 3_600_000
    const opus = { utilization: 1, resetsAt: S(START_MS + 100 * H), status: 'rejected', receivedAt: START_MS, source: 'sdk' }
    const week = { ...opus, resetsAt: S(START_MS + 50 * H) }
    let windows: LimitsState['windows'] = { seven_day_opus: opus }
    const subject = new LimitsWait({
      state: () => ({ windows }),
      observeSession: (isSession, listener, onModel) => observeSessionLimits((sink) => (sinks.push(sink), () => undefined), isSession, listener, onModel),
      send: () => undefined,
      now: () => now,
      schedule: (_at, _fire, early) => {
        sooner = early ?? sooner
        return () => undefined
      },
    })
    subject.watch((id) => id === 'mine')
    const init = (sessionId: string, model: string): void => {
      for (const sink of sinks) sink(sessionId, { type: 'init', sdkSessionId: 's', model, permissionMode: 'default', apiKeySource: 'none', cwd: '/nowhere', claudeCodeVersion: null, slashCommands: [] } as unknown as AgentEvent)
    }
    const refused = () => subject.plan({ window: null, resetsAt: null }, true)
    init('mine', 'claude-sonnet-5-0')
    init('another', 'claude-opus-5-6')
    expect(refused()).toEqual({ kind: 'recheck', at: START_MS + RECHECK_MS })
    // The person picked Opus meanwhile.
    init('mine', 'claude-opus-5-6')
    expect(refused()).toMatchObject({ kind: 'at', window: 'seven_day_opus' })
    init('mine', 'claude-sonnet-5-0')
    windows = { seven_day_opus: opus, seven_day: week }
    const plan = refused()
    expect(plan).toMatchObject({ kind: 'at', window: 'seven_day' })
    subject.wait((plan as { at: number }).at, () => undefined)
    now += 60_000
    expect(sooner()).toBe(false)
    windows = { seven_day_opus: opus, seven_day: { ...week, utilization: 0.1, status: null, receivedAt: now, source: 'usage' } }
    expect(sooner()).toBe(true)
    // The event of the turn named the week of Opus, refused to a Subagent say: one try, then the window that may refuse.
    subject.passed()
    windows = { seven_day_opus: opus, five_hour: { ...opus, utilization: 0.4, resetsAt: S(START_MS + 3 * H), status: null } }
    const named = { window: 'seven_day_opus', resetsAt: opus.resetsAt }
    expect(subject.plan(named)).toEqual({ kind: 'recheck', at: now + RECHECK_MS })
    expect(subject.plan(named)).toMatchObject({ kind: 'at', window: 'five_hour' })
  })

  // worfy-polish ticket 603: the refusal of a Session that was told nothing names no window.
  it('a refusal by the text alone with nothing told before: a try after 30 minutes, then the reset of the window with a share', () => {
    let now = START_MS
    const reset = START_MS + 3 * 3_600_000
    const subject = new LimitsWait({
      state: () => ({ windows: { five_hour: { utilization: 0.4, resetsAt: S(reset), status: null, receivedAt: START_MS, source: 'statusline' } } }),
      observeSession: () => () => undefined,
      send: () => undefined,
      now: () => now,
    })
    const refused = () => subject.plan(subject.hitOf({ isError: true, interrupted: false, message: "You've hit your limit · resets 3pm" })!)
    expect(refused()).toEqual({ kind: 'recheck', at: START_MS + RECHECK_MS })
    now += RECHECK_MS
    subject.resume()
    expect(refused()).toEqual({ kind: 'at', at: reset + RESUME_MARGIN_MS, resetsAt: reset, window: 'five_hour' })
  })

  /** A LimitsWait over Limits the test sets, with the early end of its last wait. */
  function follows(vendor?: () => string) {
    const world = { now: START_MS, windows: {} as LimitsState['windows'], sooner: (): boolean => false }
    const deps = {
      state: () => ({ windows: world.windows }),
      observeSession: () => () => undefined,
      send: () => undefined,
      now: () => world.now,
      schedule: (_at: number, _fire: () => void, early?: () => boolean) => {
        world.sooner = early ?? world.sooner
        return () => undefined
      },
    }
    return Object.assign(world, { subject: new LimitsWait(deps, undefined, vendor) })
  }
  const NONE = { window: null, resetsAt: null }

  // worfy-polish ticket 603.
  it('a try after a passing 429 is none of the Limits: the first refusal of the Limits after it gets a try of its own, the second one waits for the reset', () => {
    const w = follows()
    const reset = START_MS + 3 * 3_600_000
    w.windows = { five_hour: { utilization: 0.4, resetsAt: S(reset), status: null, receivedAt: START_MS, source: 'statusline' } }
    expect(w.subject.plan(RATE_LIMITED)).toEqual({ kind: 'recheck', at: START_MS + RECHECK_MS })
    w.now += RECHECK_MS
    expect(w.subject.plan(NONE)).toEqual({ kind: 'recheck', at: w.now + RECHECK_MS })
    // The usage request told of room after the 429, but before that refusal: no word of room.
    w.windows = { five_hour: { ...w.windows.five_hour!, source: 'usage', receivedAt: w.now - 60_000 } }
    w.now += RECHECK_MS
    expect(w.subject.plan(NONE)).toMatchObject({ kind: 'at', resetsAt: reset, window: 'five_hour' })
  })

  // worfy-polish ticket 603.
  it('a wait for a window that may refuse ends early once the agent or the usage request tells of its room; a status line does not end it', () => {
    const w = follows()
    const drawn = { utilization: 0.4, resetsAt: S(START_MS + 5 * 3_600_000), status: null, receivedAt: START_MS, source: 'statusline' }
    w.windows = { five_hour: drawn }
    w.subject.plan(NONE)
    w.now += RECHECK_MS
    const plan = w.subject.plan(NONE)
    expect(plan).toMatchObject({ kind: 'at', window: 'five_hour' })
    w.subject.wait((plan as { at: number }).at, () => undefined)
    w.now += 60_000
    expect(w.sooner()).toBe(false)
    w.windows = { five_hour: { ...drawn, receivedAt: w.now } }
    expect(w.sooner()).toBe(false)
    w.windows = { five_hour: { ...drawn, receivedAt: w.now, source: 'usage', utilization: 1 } }
    expect(w.sooner()).toBe(false)
    w.windows = { five_hour: { ...drawn, receivedAt: w.now, source: 'usage' } }
    expect(w.sooner()).toBe(true)
    // Refused after that too: the tries go on.
    w.subject.resume()
    expect(w.subject.plan(NONE)).toEqual({ kind: 'recheck', at: w.now + RECHECK_MS })
  })

  // worfy-polish ticket 603: the stored state holds the windows of Claude alone.
  it('a Session of another Vendor waits for no window of Claude, whatever its status; for the one its own refusal names as before', () => {
    const w = follows(() => 'codex')
    const week = { utilization: 1, resetsAt: S(START_MS + 100 * 3_600_000), receivedAt: START_MS, source: 'usage' }
    for (const status of [null, 'rejected']) {
      w.windows = { seven_day: { ...week, status }, five_hour: { ...week, utilization: 0.2, status: null, source: 'statusline' } }
      for (const far of [false, true]) {
        for (let tries = 0; tries < 3; tries++) expect(w.subject.plan(NONE, far)).toEqual({ kind: 'recheck', at: w.now + RECHECK_MS })
      }
    }
    const reset = START_MS + 3_600_000
    expect(w.subject.plan({ window: 'primary', resetsAt: S(reset) })).toMatchObject({ kind: 'at', resetsAt: reset, window: 'primary' })
  })

  // worfy-polish ticket 583.
  it('a wait for a window known used up without a status ends early once newer data give it room, not when they draw it full again', () => {
    let sooner: () => boolean = () => false
    let now = START_MS
    let known = { utilization: 1, resetsAt: S(START_MS + 3 * 3_600_000), status: null, receivedAt: START_MS - 1000, source: 'statusline' }
    const subject = new LimitsWait({
      state: () => ({ windows: { five_hour: known } }),
      observeSession: () => () => undefined,
      send: () => undefined,
      now: () => now,
      schedule: (_at, _fire, early) => {
        sooner = early ?? sooner
        return () => undefined
      },
    })
    const plan = subject.plan({ window: 'five_hour', resetsAt: null })
    expect(plan).toMatchObject({ kind: 'at', window: 'five_hour' })
    subject.wait((plan as { at: number }).at, () => undefined)
    now += 60_000
    known = { ...known, receivedAt: now }
    expect(sooner()).toBe(false)
    known = { ...known, utilization: 0.3, receivedAt: now, source: 'usage' }
    expect(sooner()).toBe(true)
  })

  it('knows only its last wait as current, and none once it is cancelled or resumed', () => {
    const w = wait()
    const first = w.subject.wait(START_MS + 1000, () => undefined)
    expect(w.subject.isCurrent(first)).toBe(true)
    const second = w.subject.wait(START_MS + 2000, () => undefined)
    expect(w.subject.isCurrent(first)).toBe(false)
    expect(w.subject.isCurrent(second)).toBe(true)
    w.subject.resume()
    expect(w.subject.isCurrent(second)).toBe(false)
    const third = w.subject.wait(START_MS + 3000, () => undefined)
    w.subject.cancel()
    expect(w.subject.isCurrent(third)).toBe(false)
  })

  it('takes a turn for refused only when it ended with an error, not interrupted', () => {
    const w = wait()
    expect(w.subject.hitOf({ isError: true, interrupted: false, message: "You've hit your limit · resets 3pm" })).toEqual({ window: null, resetsAt: null })
    expect(w.subject.hitOf({ isError: true, interrupted: true, message: "You've hit your limit · resets 3pm" })).toBeNull()
    expect(w.subject.hitOf({ isError: false, interrupted: false, message: null })).toBeNull()
    expect(w.subject.hitOf({ isError: true, interrupted: false, message: 'Not logged in · Please run /login' })).toBeNull()
  })
})

describe('LimitsTracker and a refusal without a reset time', () => {
  const rejected = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day' } }
  const allowed = (resetsAt: number) => ({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', resetsAt } })

  it('keeps the window\'s known reset time while it is ahead, and drops it once it has passed', () => {
    const tracker = new LimitsTracker({ dataDir: join(scratch, 'tracker'), now: () => clock })
    tracker.recordSdkMessage(allowed(S(START_MS + 3_600_000)))
    clock += 1000
    tracker.recordSdkMessage(rejected)
    expect(tracker.snapshot().windows.seven_day).toMatchObject({ status: 'rejected', resetsAt: S(START_MS + 3_600_000) })

    clock = START_MS + 2 * 3_600_000
    tracker.recordSdkMessage(allowed(S(START_MS + 3_600_000)))
    clock += 1000
    tracker.recordSdkMessage(rejected)
    expect(tracker.snapshot().windows.seven_day).toMatchObject({ status: 'rejected', resetsAt: null })
  })
})
