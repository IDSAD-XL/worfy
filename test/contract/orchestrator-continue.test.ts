// Auto-continue of a manual turn of the Orchestrator, outside an Autopilot run (worfy-retry ticket 06), on
// the fake agent: the real Session registry, Orchestrators and LimitsTracker, the module
// src/main/agent/orchestrator-continue.ts wired as app-orchestrators.ts wires it (the views of
// `publish`, the events of the registry). Auto-continue is the test's switch, the clock is fixed, the
// timers are the test's and the jitter is fixed at the middle (random 0.5: the first pause is 1 minute).
// The last test runs a real Autopilot run on the same registry: the module stays silent, the run retries.
// Nothing calls the model.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActionLauncher } from '../../src/main/actions/launch'
import { fakeQueryFactory, FakeReleases, type FakeCall } from '../../src/main/agent/fake-query'
import { LimitsTracker, observeSessionLimits } from '../../src/main/agent/limits'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import { OrchestratorContinue } from '../../src/main/agent/orchestrator-continue'
import { Session, SessionRegistry, type QueryRequest } from '../../src/main/agent/session'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { continueText } from '../../src/main/autopilot/limits-wait'
import { openRun, readRun } from '../../src/main/autopilot/journal'
import { Autopilot } from '../../src/main/autopilot/run'
import { projectDirName } from '../../src/main/claude-home/registry'
import { LayoutStore } from '../../src/main/layout/store'
import { MaskingStore } from '../../src/main/masking/store'
import { readWorkflow, type EpicStatusRunner } from '../../src/main/workflow/reader'
import { MAX_RETRIES, RETRY_DELAYS_MS, retryText } from '../../src/shared/agent/continue-plan'
import type { AgentEvent, SessionState } from '../../src/shared/agent/events'
import { RECHECK_MS, RESUME_MARGIN_MS } from '../../src/shared/autopilot/resume-at'
import type { MaskingSettings } from '../../src/shared/masking/engine'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { ms } from '../time-scale'

/** The listeners of the app's events (`will-quit`), and the registry the app's wiring runs its Sessions in. */
const stand = vi.hoisted(() => ({ listeners: new Map<string, (() => void)[]>(), registry: null as unknown }))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '/nowhere',
    on: (event: string, listener: () => void) => stand.listeners.set(event, [...(stand.listeners.get(event) ?? []), listener]),
  },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
vi.mock('../../src/main/agent/app-registry', async (original) => ({ ...(await original<object>()), sharedRegistry: () => stand.registry }))

const fixtures = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'agent-scripts')
const PROJECT = 'demo-000000c6'
/** A second Project, with its own Orchestrator. */
const PROJECT_B = 'other-000000c6'
const EPIC = 'demo'
const WAVE_1 = '/epic-wave Ticket-ы 01, 02 эпика demo'
/** 2026-10-05T06:10:00Z: the times of the test go from it. */
const START_MS = 1791180600 * 1000
/** The reset of the refused `seven_day` window of orchestrator-continue-limits.jsonl. */
const RESET_MS = 1791184200 * 1000
/** A person's message in the Orchestrator's chat. */
const PERSON = 'Merge the PRs of Wave 3, then start Wave 4 with background agents.'
/** The start of every continuation after an API error (retryText). */
const RETRY_START = 'The previous turn ended with a temporary API error'

let scratch: string
let repo: string
let repoB: string
let clock: number
let registries: SessionRegistry[] = []
let modules: OrchestratorContinue[] = []
let autopilots: Autopilot[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-orchestrator-continue-')))
  repo = join(scratch, 'repo')
  mkdirSync(join(repo, '.scratch', EPIC, 'issues'), { recursive: true })
  writeFileSync(join(repo, '.scratch', EPIC, 'spec.md'), '# demo\n')
  for (const num of [1, 2, 3]) writeTicket(num, 'open')
  repoB = join(scratch, 'repo-b')
  mkdirSync(repoB)
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(join(scratch, 'data', PROJECT_B), { recursive: true })
  clock = START_MS
})

afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  stand.listeners.clear()
  for (const autopilot of autopilots) await autopilot.stopAll()
  autopilots = []
  for (const module of modules) module.stop()
  modules = []
  for (const registry of registries) registry.closeAll()
  registries = []
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

// ── the Epic of the Autopilot run (Wave 1: 01 and 02; Wave 2: 03) ────────────

const nn = (num: number): string => String(num).padStart(2, '0')
const ticketPath = (num: number): string => join(repo, '.scratch', EPIC, 'issues', `${nn(num)}-ticket-${num}.md`)

function writeTicket(num: number, status: string): void {
  const blocked = num === 3 ? '01, 02' : '—'
  writeFileSync(ticketPath(num), [`# ${nn(num)} — Ticket ${num}`, '', 'Type: task', `Status: ${status}`, `Blocked by: ${blocked}`, '', '## Где в коде', '', `- \`src/f${num}.ts\``, ''].join('\n'))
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

// ── the harness ──────────────────────────────────────────────────────────────

async function until(condition: () => boolean | Promise<boolean>, what: string, limit = 3000): Promise<void> {
  const end = Date.now() + ms(limit)
  while (!(await condition())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((done) => setTimeout(done, 10))
  }
}

const tick = (wait = 50): Promise<void> => new Promise((done) => setTimeout(done, wait))

interface Timer {
  at: number
  fire: () => void
  cancelled: boolean
}

/** A timer of the test: fires only when the test calls `fire`. */
function timers() {
  const all: Timer[] = []
  const schedule = (at: number, fire: () => void): (() => void) => {
    const timer: Timer = { at, fire, cancelled: false }
    all.push(timer)
    return () => {
      timer.cancelled = true
    }
  }
  return { all, schedule, live: () => all.filter((timer) => !timer.cancelled) }
}

interface HarnessOptions {
  /** The script of the Orchestrator's Session, by its request (attended or unattended, its Project's folder). */
  script: string | ((request: QueryRequest) => string)
  /** Auto-continue at the start (default on), for PROJECT and PROJECT_B alike. */
  on?: boolean
  /** Whether the Sessions' rate_limit_event feed limits.json (default true). */
  feedLimits?: boolean
  /** The Masking settings of the Sessions, read at each message; without it they mask nothing. */
  masking?: () => MaskingSettings
  /** Whether the module hears of a change of the settings (default true). */
  observeSettings?: boolean
}

function harness(options: HarnessOptions) {
  const dataRoot = join(scratch, 'data-root')
  mkdirSync(dataRoot, { recursive: true })
  const tracker = new LimitsTracker({ dataDir: dataRoot, now: () => clock })
  /** What each fake query was asked to do, with the folder of its Session (whose Project). */
  const calls: { cwd: string; call: FakeCall }[] = []
  const releases = new FakeReleases()
  const scriptOf = (request: QueryRequest): string => (typeof options.script === 'string' ? options.script : options.script(request))
  const fake = (request: QueryRequest) => fakeQueryFactory({ scriptsDir: fixtures, script: scriptOf(request), releases, record: (call) => calls.push({ cwd: request.cwd, call }) })(request)
  const registry = new SessionRegistry(
    options.feedLimits === false ? fake : tracker.observe(fake),
    undefined,
    undefined,
    {},
    null,
    options.masking === undefined ? null : { settings: options.masking, store: new MaskingStore(join(scratch, 'masking.json')), copiesDir: join(scratch, 'copies') },
  )
  registries.push(registry)
  const events: { sessionId: string; event: AgentEvent }[] = []
  registry.observe((sessionId, event) => events.push({ sessionId, event }))
  let on = options.on ?? true
  /** The Session runs unattended as far as the module asks (a run took it), without a relaunch. */
  let forceUnattended = false
  /** The state the module reads for the Session instead of its own (null: its own state, the default). */
  let forceState: SessionState | null = null
  const settingsListeners = new Set<() => void>()
  /** The paused Projects (worfy-polish ticket 183), and who hears of a change of them. */
  const paused = new Set<string>()
  const pauseListeners = new Set<() => void>()
  const moduleTimers = timers()
  /** The module's own sink of the Sessions' events. */
  let emit: ((sessionId: string, event: AgentEvent) => void) | undefined
  const continuer = new OrchestratorContinue({
    observe: (sink) => {
      // The first is the module's; the others follow the Limits of a Session.
      emit ??= sink
      return registry.observe(sink)
    },
    session: (sessionId) => {
      const live = registry.get(sessionId)
      return {
        send: (...args: Parameters<typeof live.send>) => live.send(...args),
        notice: (text, time) => live.notice(text, time),
        get state() {
          return forceState ?? live.state
        },
        get unattended() {
          return forceUnattended || live.unattended
        },
      }
    },
    enabled: (projectId) => (projectId === PROJECT || projectId === PROJECT_B) && on,
    ...(options.observeSettings === false
      ? {}
      : {
          observeSettings: (listener: () => void) => {
            settingsListeners.add(listener)
            return () => void settingsListeners.delete(listener)
          },
        }),
    paused: (projectId) => paused.has(projectId),
    observePause: (listener) => {
      pauseListeners.add(listener)
      return () => void pauseListeners.delete(listener)
    },
    limits: () => tracker.snapshot(),
    now: () => clock,
    schedule: moduleTimers.schedule,
    random: () => 0.5,
  })
  modules.push(continuer)
  const views = new Map<string, OrchestratorView>()
  /** The events as the windows get them (the Orchestrators' broadcast, after the registry's observers). */
  const windowEvents: AgentEvent[] = []
  const orchestrators = new Orchestrators({
    layout: new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 }),
    projectPath: (projectId) => (projectId === PROJECT_B ? repoB : repo),
    registry,
    settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
    transcript: () => Promise.resolve({ model: null, statusBlock: null }),
    broadcast: (_sessionId, event) => windowEvents.push(event),
    publish: (view) => {
      views.set(view.projectId, view)
      continuer.view(view)
    },
  })
  /** The Project's Orchestrator Session id, as its last view names it. */
  const sessionId = (projectId = PROJECT): string => {
    const id = views.get(projectId)?.sessionId
    if (id === null || id === undefined) throw new Error(`the Orchestrator of ${projectId} has no Session`)
    return id
  }
  const session = (projectId = PROJECT) => registry.get(sessionId(projectId))
  /** Opens the Project's Orchestrator and waits until it takes messages. */
  const open = async (projectId = PROJECT): Promise<void> => {
    await orchestrators.open(projectId)
    await until(() => views.get(projectId)?.sessionId != null && session(projectId).state === 'idle', `the Orchestrator of ${projectId} to be idle`)
  }
  /** A person sends `text` in the Project's Orchestrator chat. */
  const write = (text: string, projectId = PROJECT): void => {
    session(projectId).send(text)
  }
  /** The messages the Project's Orchestrator got. */
  const messages = (projectId = PROJECT) =>
    calls.flatMap(({ cwd, call }) => (call.kind === 'message' && cwd === (projectId === PROJECT_B ? repoB : repo) ? [call.text] : []))
  /** worfy's lines in the transcript of the Project's Orchestrator: its `notice` events of kind `notification`. */
  const notices = (projectId?: string) =>
    events.flatMap(({ sessionId: id, event }) => (event.type === 'notice' && event.kind === 'notification' && (projectId === undefined || id === sessionId(projectId)) ? [event.text] : []))
  /** The time each of those lines names, as the event carries it for the window (worfy-polish ticket 603). */
  const times = () => events.flatMap(({ event }) => (event.type === 'notice' && event.kind === 'notification' ? [event.time] : []))
  /** The ends of the Project's turns so far: true for a turn that ended with an error. */
  const results = (projectId?: string) =>
    events.flatMap(({ sessionId: id, event }) => (event.type === 'result' && (projectId === undefined || id === sessionId(projectId)) ? [event.isError] : []))
  const setOn = (value: boolean): void => {
    on = value
    for (const listener of settingsListeners) listener()
  }
  /** Another setting of app-settings.json changed: the switch stays as it is. */
  const touchSettings = (): void => {
    for (const listener of settingsListeners) listener()
  }
  /** Turns the switch without telling the module (as when it cannot observe the settings). */
  const setOnSilently = (value: boolean): void => {
    on = value
  }
  const setUnattended = (value: boolean): void => {
    forceUnattended = value
  }
  /** The module reads `value` as the Session's state, without a turn behind it (null: its own state again). */
  const setState = (value: SessionState | null): void => {
    forceState = value
  }
  /** The module hears that the Session is in `state`, without a turn behind it. */
  const emitState = (state: SessionState): void => emit?.(sessionId(), { type: 'state', state, error: null })
  /** The person pauses the Project, or lifts the pause. */
  const setPaused = (value: boolean, projectId = PROJECT): void => {
    if (value) paused.add(projectId)
    else paused.delete(projectId)
    for (const listener of pauseListeners) listener()
  }
  return { registry, tracker, orchestrators, continuer, setPaused, open, write, session, sessionId, messages, notices, times, results, timers: moduleTimers, setOn, setOnSilently, touchSettings, setUnattended, setState, emitState, releases, windowEvents, dataRoot }
}

/** The local clock time of `at`, as the lines in the transcript show it. */
const hhmm = (at: number): string => {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

// ── manual turns ─────────────────────────────────────────────────────────────

describe('Auto-continue of a manual turn of the Orchestrator (worfy-retry ticket 06)', () => {
  it('on: a 529 of a manual turn gives one continuation at the timer, with its lines in the transcript; the next turn goes through', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')

    const at = START_MS + RETRY_DELAYS_MS[0]!
    expect(h.timers.live().map((timer) => timer.at)).toEqual([at])
    expect(h.continuer.wait(PROJECT)).toEqual({ kind: 'retry', attempt: 1, of: MAX_RETRIES, error: 'overloaded', until: at })
    expect(h.notices()).toEqual([`worfy: API error 529, retry 1 of ${MAX_RETRIES} at ${hhmm(at)}`])
    expect(h.times()).toEqual([{ at, words: hhmm(at) }])
    await tick()
    expect(h.messages()).toEqual([PERSON])
    // The windows get the line below the error row it tells of.
    const errorRow = h.windowEvents.findIndex((event) => event.type === 'result' && event.isError)
    const line = h.windowEvents.findIndex((event) => event.type === 'notice' && event.text.startsWith('worfy: API error 529'))
    expect(errorRow).toBeGreaterThanOrEqual(0)
    expect(line).toBeGreaterThan(errorRow)

    // The timer, even if it fires twice: one continuation, never the person's message again.
    clock = at
    const send = vi.spyOn(Session.prototype, 'send')
    const timer = h.timers.live()[0]!
    timer.fire()
    timer.fire()
    await until(() => h.results().length >= 2, 'the turn of the continuation')
    await tick()
    // `git status` only reads: the text names no action of the turn.
    expect(h.messages()).toHaveLength(2)
    expect(h.messages()[1]).toBe(retryText({ attempt: 1, of: MAX_RETRIES, error: 'overloaded', actions: [] }))
    expect(h.messages()[1]).toMatch(new RegExp(`^${RETRY_START}`, 'u'))
    expect(h.messages()[1]).not.toContain(PERSON)
    // Marked as worfy's own: a restart before its turn begins does not leave it to the person.
    expect(send.mock.calls.map(([, , options]) => options)).toEqual([{ own: true }])
    send.mockRestore()
    expect(h.notices()).toEqual([`worfy: API error 529, retry 1 of ${MAX_RETRIES} at ${hhmm(at)}`, `worfy: sent "continue" (retry 1 of ${MAX_RETRIES})`])
    // The continuation's turn went through: nothing waits, and no line came after it.
    expect(h.results()).toEqual([true, false])
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(h.timers.live()).toEqual([])
  })

  it('off: the same 529 ends the turn as before the ticket — no timer, no line, nothing more goes to the Orchestrator', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded', on: false })
    await h.open()
    h.write(PERSON)
    await until(() => h.results().length === 1, 'the turn with the error')
    await tick(200)
    expect(h.results()).toEqual([true])
    expect(h.timers.all).toEqual([])
    expect(h.notices()).toEqual([])
    expect(h.messages()).toEqual([PERSON])
    expect(h.continuer.wait(PROJECT)).toBeNull()
  })

  it('a person who writes during the wait takes its place: the timer is cancelled and no continuation goes', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!

    h.write('Go on with the merge.')
    await until(() => h.results().length >= 2, 'the person\'s turn')
    expect(timer.cancelled).toBe(true)
    expect(h.continuer.wait(PROJECT)).toBeNull()
    // A timer that fired before its cancel reached it sends nothing either.
    clock = timer.at
    timer.fire()
    await tick(200)
    expect(h.messages()).toEqual([PERSON, 'Go on with the merge.'])
    expect(h.messages().some((text) => text.startsWith(RETRY_START))).toBe(false)
    expect(h.notices()).toHaveLength(1)
  })

  it('the switch turned off during the wait cancels it; so does closing the Session', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    h.setOn(false)
    expect(timer.cancelled).toBe(true)
    expect(h.continuer.wait(PROJECT)).toBeNull()
    clock = timer.at
    timer.fire()
    await tick(200)
    expect(h.messages()).toEqual([PERSON])
    expect(h.notices().at(-1)).toBe('worfy: Auto-continue is off; nothing was sent')

    // On again: the script's next turn goes through, the one after it ends with a 529 again; closing
    // the Session ends that wait.
    h.setOn(true)
    h.write('Go on.')
    await until(() => h.results().length >= 2, 'the turn that goes through')
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the second wait')
    const second = h.timers.live()[0]!
    h.session().close()
    await until(() => second.cancelled, 'the wait to end with the Session')
    expect(h.continuer.wait(PROJECT)).toBeNull()
    clock = second.at
    second.fire()
    await tick(200)
    expect(h.messages()).toEqual([PERSON, 'Go on.', PERSON])
  })

  it('a git push without its result is not retried: the line «not retried» and nothing more', async () => {
    const h = harness({ script: 'autopilot-retry-in-flight' })
    await h.open()
    h.write(PERSON)
    await until(() => h.results().length === 1, 'the turn with the error')
    await tick(200)
    expect(h.timers.all).toEqual([])
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(h.notices()).toEqual(['worfy: not retried: `git push origin demo/01` may or may not have run'])
    expect(h.messages()).toEqual([PERSON])
  })

  it('a refusal by the Limits outside a run waits for the reset the stub reported, then sends one continuation', async () => {
    const h = harness({ script: 'orchestrator-continue-limits' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the Limits')

    const at = RESET_MS + RESUME_MARGIN_MS
    expect(h.timers.live().map((timer) => timer.at)).toEqual([at])
    expect(h.continuer.wait(PROJECT)).toEqual({ kind: 'limits', window: 'seven_day', until: at })
    expect(h.notices()).toEqual([`worfy: waiting for the Limits, resumes ${hhmm(at)}`])
    expect(h.times()).toEqual([{ at, words: hhmm(at) }])
    await tick()
    expect(h.messages()).toEqual([PERSON])

    clock = at
    const timer = h.timers.live()[0]!
    timer.fire()
    timer.fire()
    await until(() => h.results().length >= 2, 'the turn of the continuation')
    await tick()
    expect(h.messages()).toEqual([PERSON, continueText(START_MS, at)])
    expect(h.notices().at(-1)).toBe('worfy: sent "continue" after the Limits wait')
    expect(h.results()).toEqual([true, false])
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(h.timers.live()).toEqual([])
  })

  // worfy-polish ticket 603: the fake Session is on Opus.
  it.each([
    ['the refused week of another model is not waited for: a try in 30 minutes', 'seven_day_sonnet', { window: null, until: START_MS + RECHECK_MS }],
    ['the refused week of its own model is waited for', 'seven_day_opus', { window: 'seven_day_opus', until: START_MS + 96 * 3_600_000 + RESUME_MARGIN_MS }],
  ])('%s', async (_name, window, wait) => {
    const h = harness({ script: 'orchestrator-continue-limits-text' })
    h.tracker.record([{ window, state: { utilization: 1, resetsAt: START_MS / 1000 + 96 * 3600, status: 'rejected', receivedAt: START_MS - 1000, source: 'sdk' } }])
    await h.open()
    h.write(PERSON)
    await until(() => h.continuer.wait(PROJECT) !== null, 'the wait for the Limits')
    expect(h.continuer.wait(PROJECT)).toEqual({ kind: 'limits', ...wait })
  })

  it('the Masking settings cannot be read when the wait is over (worfy-polish ticket 427): the continuation does not go, and the chat says why', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let broken = false
    const h = harness({
      script: 'orchestrator-continue-limits',
      masking: () => {
        if (broken) throw new Error('settings.json cannot be read')
        return { level: 'secrets' }
      },
    })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the Limits')
    broken = true
    clock = RESET_MS + RESUME_MARGIN_MS
    h.timers.live()[0]!.fire()
    await until(() => h.notices().some((text) => text.includes('Not sent')), 'the refusal in the chat')
    await tick()
    expect(h.notices().at(-1)).toBe('worfy: Not sent: worfy could not read the Masking settings of the Project: settings.json cannot be read')
    expect(h.messages()).toEqual([PERSON])
    expect(h.continuer.wait(PROJECT)).toBeNull()
  })

  it('a passing 429 of the API, twice (worfy-polish ticket 419): a try every 30 minutes though a window is used up for days, and no line speaks of the Limits', async () => {
    const h = harness({ script: 'orchestrator-continue-rate-limited' })
    h.tracker.record([{ window: 'seven_day_opus', state: { utilization: 1, resetsAt: START_MS / 1000 + 96 * 3600, status: 'rejected', receivedAt: START_MS - 1000, source: 'sdk' } }])
    await h.open()
    h.write(PERSON)
    const first = START_MS + RECHECK_MS
    const second = first + RECHECK_MS
    await until(() => h.timers.live().length === 1, 'the first wait')
    expect(h.continuer.wait(PROJECT)).toEqual({ kind: 'limits', window: null, until: first, rateLimited: true })
    clock = first
    h.timers.live()[0]!.fire()
    await until(() => h.timers.live().some((timer) => timer.at === second), 'the second wait')
    clock = second
    h.timers.live().find((timer) => timer.at === second)!.fire()
    await until(() => h.results().length === 3, 'the turn that goes through')
    await tick()
    expect(h.messages()).toEqual([PERSON, continueText(START_MS, first, true), continueText(START_MS, second, true)])
    expect(h.notices()).toEqual([
      `worfy: API error (rate limited), next try at ${hhmm(first)}`,
      'worfy: sent "continue" after the wait: API error (rate limited)',
      `worfy: API error (rate limited), next try at ${hhmm(second)}`,
      'worfy: sent "continue" after the wait: API error (rate limited)',
    ])
    expect(h.results()).toEqual([true, true, false])
    expect(h.continuer.wait(PROJECT)).toBeNull()
  })
})

// ── the turn's boundaries, the guards at the timer, two Projects (review round 1) ─

describe('Auto-continue of a manual turn: turns without a prompt, the guards at the timer, two Projects (worfy-retry ticket 06)', () => {
  /** Runs the person's turn (a background push, a `rejected` 7-day status) and the task-notification turn that ends with a 529. */
  async function taskTurnWait(h: ReturnType<typeof harness>): Promise<void> {
    await h.open()
    h.write(PERSON)
    await until(() => h.results().length === 1, 'the turn that started the push')
    expect(h.results()).toEqual([false])
    // The task-notification turn: Claude Code starts it itself, with no prompt.
    h.releases.release('task')
    await until(() => h.session().state === 'busy', 'the turn of the task-notification')
    h.releases.release('end')
    await until(() => h.results().length === 2, 'the end of the task-notification turn')
  }

  it('a turn a background task starts is judged by its own calls and its own Limits status, not by the turn before', async () => {
    const h = harness({ script: 'orchestrator-continue-task-turn' })
    await taskTurnWait(h)
    await tick()
    // Not refused for the push of the turn before (no result there), not taken for a refusal by that turn's `rejected`.
    const at = START_MS + RETRY_DELAYS_MS[0]!
    expect(h.continuer.wait(PROJECT)).toEqual({ kind: 'retry', attempt: 1, of: MAX_RETRIES, error: 'overloaded', until: at })
    expect(h.timers.live().map((timer) => timer.at)).toEqual([at])
    expect(h.notices()).toEqual([`worfy: API error 529, retry 1 of ${MAX_RETRIES} at ${hhmm(at)}`])
    expect(h.messages()).toEqual([PERSON])
  })

  it('a turn under way when the timer fires takes the continuation\'s place: nothing is sent, a line says so, and its end decides', async () => {
    const h = harness({ script: 'orchestrator-continue-task-turn' })
    await taskTurnWait(h)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    h.releases.release('task2')
    await until(() => h.session().state === 'busy', 'the second task-notification turn')
    clock = timer.at
    timer.fire()
    await tick()
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(h.notices().at(-1)).toBe('worfy: a turn is under way; nothing was sent, its end decides')
    h.releases.release('end2')
    await until(() => h.results().length === 3, 'the end of the second task-notification turn')
    await tick(200)
    expect(h.results()).toEqual([false, true, false])
    expect(h.messages()).toEqual([PERSON])
    expect(h.timers.live()).toEqual([])
    expect(h.continuer.wait(PROJECT)).toBeNull()
  })

  it('at the timer: the switch found off sends nothing and says so, also when the module did not hear of the change', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded', observeSettings: false })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    h.setOnSilently(false)
    clock = timer.at
    timer.fire()
    await tick(200)
    expect(h.messages()).toEqual([PERSON])
    expect(h.notices().at(-1)).toBe('worfy: Auto-continue is off; nothing was sent')
    expect(h.continuer.wait(PROJECT)).toBeNull()
  })

  it('at the timer: a Session a run has taken by then gets nothing from the module', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    h.setUnattended(true)
    clock = timer.at
    timer.fire()
    await tick(200)
    expect(h.messages()).toEqual([PERSON])
    expect(h.notices()).toHaveLength(1)
    expect(h.continuer.wait(PROJECT)).toBeNull()
  })

  it('another setting of app-settings.json changed during the wait leaves it: one continuation follows', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    h.touchSettings()
    await tick()
    expect(timer.cancelled).toBe(false)
    expect(h.continuer.wait(PROJECT)).toMatchObject({ kind: 'retry', attempt: 1 })
    clock = timer.at
    timer.fire()
    await until(() => h.results().length >= 2, 'the turn of the continuation')
    expect(h.messages()).toHaveLength(2)
    expect(h.messages()[1]!.startsWith(RETRY_START)).toBe(true)
    expect(h.notices()).not.toContain('worfy: Auto-continue is off; nothing was sent')
  })

  it('a turn the person interrupted is not continued, though the Limits refused during it and its error reads as the Limits', async () => {
    const h = harness({ script: 'orchestrator-continue-interrupted-limits' })
    await h.open()
    h.write(PERSON)
    await until(() => h.session().state === 'busy', 'the turn')
    await tick()
    await h.session().interrupt()
    await until(() => h.results().length === 1, 'the end of the interrupted turn')
    await tick(200)
    const end = h.windowEvents.find((event) => event.type === 'result')
    expect(end).toMatchObject({ type: 'result', isError: true, interrupted: true })
    expect(h.timers.all).toEqual([])
    expect(h.notices()).toEqual([])
    expect(h.messages()).toEqual([PERSON])
    expect(h.continuer.wait(PROJECT)).toBeNull()
  })

  it('a turn the person interrupted is not retried, though its error reads as a 529', async () => {
    const h = harness({ script: 'orchestrator-continue-interrupted-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.session().state === 'busy', 'the turn')
    await tick()
    await h.session().interrupt()
    await until(() => h.results().length === 1, 'the end of the interrupted turn')
    await tick(200)
    expect(h.windowEvents.find((event) => event.type === 'result')).toMatchObject({ type: 'result', isError: true, interrupted: true })
    expect(h.timers.all).toEqual([])
    expect(h.notices()).toEqual([])
    expect(h.messages()).toEqual([PERSON])
    expect(h.continuer.wait(PROJECT)).toBeNull()
  })

  it('a message the person queued during the turn goes right after its 529: no wait, and no line about a retry that will not come', async () => {
    const h = harness({ script: 'orchestrator-continue-queued' })
    await h.open()
    h.write(PERSON)
    await until(() => h.session().state === 'busy', 'the turn')
    h.write('Go on with the merge.')
    h.releases.release('end')
    await until(() => h.results().length === 2, 'the person\'s queued turn')
    await tick(200)
    expect(h.messages()).toEqual([PERSON, 'Go on with the merge.'])
    expect(h.timers.live()).toEqual([])
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(h.notices()).toEqual([])
  })

  it('a permission answered mid-turn (busy, needs_permission, busy) keeps the turn\'s calls: a push without its result is not retried after a 529', async () => {
    const h = harness({ script: 'orchestrator-continue-permission-push' })
    await h.open()
    h.write(PERSON)
    await until(() => h.windowEvents.some((event) => event.type === 'permission_request'), 'the permission request')
    const request = h.windowEvents.find((event) => event.type === 'permission_request')
    if (request?.type !== 'permission_request') throw new Error('no permission request')
    await until(() => h.session().state === 'needs_permission', 'the open request')
    expect(h.session().answerPermission(request.requestId, 'allow')).toBe(true)
    await until(() => h.results().length === 1, 'the turn with the error')
    await tick(200)
    const states = h.windowEvents.flatMap((event) => (event.type === 'state' ? [event.state] : []))
    expect(states.slice(states.indexOf('needs_permission'))).toEqual(['needs_permission', 'busy', 'idle'])
    expect(h.timers.all).toEqual([])
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(h.notices()).toEqual(['worfy: not retried: `git push origin demo/01` may or may not have run'])
    expect(h.messages()).toEqual([PERSON])
  })

  it('a Session given back to the person mid-turn keeps the calls the turn made while a run had it: a push without its result is not retried after a 529', async () => {
    const h = harness({ script: 'orchestrator-continue-handback-push' })
    await h.open()
    // A run owns the Session when the turn starts and while the turn runs `git push`.
    h.setUnattended(true)
    h.write(PERSON)
    await until(() => h.windowEvents.some((event) => event.type === 'tool_use'), 'the push of the turn')
    await tick()
    // The person takes the Session back before the push's result; the turn then ends with a 529.
    h.setUnattended(false)
    h.releases.release('handback')
    await until(() => h.results().length === 1, 'the turn with the error')
    await tick(200)
    expect(h.timers.all).toEqual([])
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(h.notices()).toEqual(['worfy: not retried: `git push origin demo/01` may or may not have run'])
    expect(h.messages()).toEqual([PERSON])
  })

  it('two Projects: each Orchestrator waits on its own refusal, with its own Limits status, and gets only its own continuation', async () => {
    // limits.json stays empty: a refusal without a window of its own has no reset time to wait for.
    const h = harness({ script: (request) => (request.cwd === repoB ? 'orchestrator-continue-limits' : 'orchestrator-continue-limits-text'), feedLimits: false })
    await h.open(PROJECT)
    await h.open(PROJECT_B)
    // B is refused with the 7-day window and its reset.
    h.write(PERSON, PROJECT_B)
    await until(() => h.timers.live().length === 1, 'B to wait for the Limits')
    const waitB = { kind: 'limits', window: 'seven_day', until: RESET_MS + RESUME_MARGIN_MS }
    expect(h.continuer.wait(PROJECT_B)).toEqual(waitB)
    expect(h.continuer.wait(PROJECT)).toBeNull()
    // A is refused by the text alone: it does not borrow B's window, it tries again after RECHECK_MS.
    h.write(PERSON, PROJECT)
    await until(() => h.timers.live().length === 2, 'A to wait too')
    const untilA = START_MS + RECHECK_MS
    expect(h.continuer.wait(PROJECT)).toEqual({ kind: 'limits', window: null, until: untilA })
    expect(h.continuer.wait(PROJECT_B)).toEqual(waitB)
    await tick()
    expect(h.notices(PROJECT)).toEqual([`worfy: waiting for the Limits, no reset time reported, next try at ${hhmm(untilA)}`])
    expect(h.notices(PROJECT_B)).toEqual([`worfy: waiting for the Limits, resumes ${hhmm(RESET_MS + RESUME_MARGIN_MS)}`])

    // A's timer: A alone gets its continuation; B still waits.
    const timerA = h.timers.live().find((timer) => timer.at === untilA)!
    clock = untilA
    timerA.fire()
    await until(() => h.results(PROJECT).length >= 2, 'A\'s continuation turn')
    await tick()
    expect(h.messages(PROJECT)).toEqual([PERSON, continueText(START_MS, untilA)])
    expect(h.messages(PROJECT_B)).toEqual([PERSON])
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(h.continuer.wait(PROJECT_B)).toEqual(waitB)
  })

  it("sessionOf names each Project's Orchestrator Session, for the closed list of the Assistant (worfy-assistant ticket 08)", async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    expect(h.continuer.sessionOf(PROJECT)).toBeNull()
    await h.open(PROJECT)
    await h.open(PROJECT_B)
    expect(h.continuer.sessionOf(PROJECT)).toBe(h.sessionId(PROJECT))
    expect(h.continuer.sessionOf(PROJECT_B)).toBe(h.sessionId(PROJECT_B))
    expect(h.continuer.sessionOf(PROJECT)).not.toBe(h.continuer.sessionOf(PROJECT_B))
  })
})

// ── the countdown's buttons ──────────────────────────────────────────────────

describe("Retry now, Cancel and the wait's changes for the countdown (worfy-retry ticket 07)", () => {
  it('Retry now: the continuation of the same retry goes at once, once; the timer sends nothing after it', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    const told: string[] = []
    h.continuer.observeWaits((projectId) => told.push(projectId))
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    expect(told).toEqual([PROJECT])
    const timer = h.timers.live()[0]!
    await tick()

    // Long before the timer's time: the clock has not moved.
    expect(h.continuer.retryNow(PROJECT)).toBe(true)
    // A double click: the second finds the wait already sent.
    expect(h.continuer.retryNow(PROJECT)).toBe(false)
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(timer.cancelled).toBe(true)
    await until(() => h.results().length >= 2, 'the turn of the continuation')
    await tick()
    expect(h.messages()).toEqual([PERSON, retryText({ attempt: 1, of: MAX_RETRIES, error: 'overloaded', actions: [] })])
    expect(h.notices().at(-1)).toBe(`worfy: sent "continue" (retry 1 of ${MAX_RETRIES})`)
    expect(told).toEqual([PROJECT, PROJECT])

    // The timer fires anyway, late: nothing more goes; a second click finds nothing to send.
    clock = timer.at
    timer.fire()
    await tick(100)
    expect(h.continuer.retryNow(PROJECT)).toBe(false)
    await tick(100)
    expect(h.messages()).toHaveLength(2)
    expect(h.timers.live()).toEqual([])
  })

  it.each(['needs_permission', 'starting'] as const)('Retry now while the Session is %s: nothing is sent, the wait ends, a line says a turn is under way', async (state) => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    await tick()

    // Not idle and not busy: a permission request waits for the person, or the Session is still starting.
    h.setState(state)
    h.continuer.retryNow(PROJECT)
    await tick(200)
    expect(h.messages()).toEqual([PERSON])
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(timer.cancelled).toBe(true)
    expect(h.notices().at(-1)).toBe('worfy: a turn is under way; nothing was sent, its end decides')
    expect(h.results()).toEqual([true])
  })

  it('Cancel: the wait ends with nothing sent, also when its timer fires later; the next 529 is retry 1 again', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    const told: string[] = []
    h.continuer.observeWaits((projectId) => told.push(projectId))
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    await tick()

    expect(h.continuer.cancel(PROJECT)).toBe(true)
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(timer.cancelled).toBe(true)
    expect(told).toEqual([PROJECT, PROJECT])
    clock = timer.at
    timer.fire()
    await tick(200)
    expect(h.messages()).toEqual([PERSON])
    expect(h.results()).toEqual([true])
    expect(h.notices().at(-1)).toBe('worfy: the wait was cancelled; nothing was sent')
    expect(h.continuer.cancel(PROJECT)).toBe(false)
    expect(h.continuer.retryNow(PROJECT)).toBe(false)

    // The person goes on: the script's next turn goes through, the one after fails again — retry 1 of a new count.
    h.write('Go on.')
    await until(() => h.results().length === 2, 'the turn that goes through')
    h.write(PERSON)
    await until(() => h.continuer.wait(PROJECT) !== null, 'the next wait')
    expect(h.continuer.wait(PROJECT)).toMatchObject({ kind: 'retry', attempt: 1 })
  })

  it('a Limits wait: Retry now has nothing to send, Cancel ends it with nothing sent', async () => {
    const h = harness({ script: 'orchestrator-continue-limits' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the Limits')
    const timer = h.timers.live()[0]!
    expect(h.continuer.retryNow(PROJECT)).toBe(false)
    expect(h.continuer.wait(PROJECT)).toMatchObject({ kind: 'limits', window: 'seven_day' })
    expect(h.continuer.cancel(PROJECT)).toBe(true)
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(timer.cancelled).toBe(true)
    clock = timer.at
    timer.fire()
    await tick(200)
    expect(h.messages()).toEqual([PERSON])
  })

  it('Cancel starts the count over: the very next turn failing with a 529 is retry 1, with no turn going through between', async () => {
    // Every turn of this script ends with a 529.
    const h = harness({ script: 'autopilot-retry-overloaded-5' })
    await h.open()
    h.write(PERSON)
    await until(() => h.continuer.wait(PROJECT) !== null, 'the wait for the continuation')
    expect(h.continuer.wait(PROJECT)).toMatchObject({ kind: 'retry', attempt: 1 })
    await tick()
    expect(h.continuer.cancel(PROJECT)).toBe(true)

    h.write('Go on.')
    await until(() => h.results().length === 2 && h.continuer.wait(PROJECT) !== null, 'the wait after the next 529')
    expect(h.results()).toEqual([true, true])
    expect(h.continuer.wait(PROJECT)).toMatchObject({ kind: 'retry', attempt: 1 })
    expect(h.messages()).toEqual([PERSON, 'Go on.'])
  })

  it('Retry now when the Session is no longer ready (a run took it): the wait ends with nothing sent, and the windows are told at once', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    const told: string[] = []
    h.continuer.observeWaits((projectId) => told.push(projectId))
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    await tick()
    expect(told).toEqual([PROJECT])

    h.setUnattended(true)
    expect(h.continuer.retryNow(PROJECT)).toBe(true)
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(told).toEqual([PROJECT, PROJECT])
    await tick(100)
    expect(h.messages()).toEqual([PERSON])
  })

  it('nothing waits, or another Project waits: both buttons find nothing, and only the Project that waits is told', async () => {
    const h = harness({ script: (request) => (request.cwd === repoB ? 'orchestrator-continue-overloaded' : 'orchestrator') })
    const told: string[] = []
    h.continuer.observeWaits((projectId) => told.push(projectId))
    expect(h.continuer.retryNow(PROJECT)).toBe(false)
    expect(h.continuer.cancel(PROJECT)).toBe(false)
    await h.open(PROJECT)
    await h.open(PROJECT_B)
    h.write(PERSON, PROJECT_B)
    await until(() => h.timers.live().length === 1, 'B to wait')
    expect(h.continuer.retryNow(PROJECT)).toBe(false)
    expect(h.continuer.cancel(PROJECT)).toBe(false)
    expect(h.continuer.wait(PROJECT_B)).not.toBeNull()
    expect(told).toEqual([PROJECT_B])
  })
})

// ── the pause of the Project (worfy-polish ticket 183) ───────────────────────

describe('a paused Project (worfy-polish ticket 183)', () => {
  it('the pause pressed during the wait: the timer sends nothing and the wait stays; the lift sends one continuation, the same attempt', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    await tick()

    // Set before the pause: the check is made when the timer fires, not when it was set.
    h.setPaused(true)
    expect(h.continuer.wait(PROJECT)).not.toBeNull()
    clock = timer.at
    timer.fire()
    await tick(100)
    expect(h.messages()).toEqual([PERSON])
    expect(h.results()).toEqual([true])
    expect(h.continuer.wait(PROJECT)).toMatchObject({ kind: 'retry', attempt: 1 })
    expect(h.notices().at(-1)).toBe('worfy: the Project is paused; the continuation goes when it is resumed')
    const lines = h.notices().length

    // The pause told again holds it still, with no second line.
    h.setPaused(true)
    await tick(50)
    expect(h.messages()).toEqual([PERSON])
    expect(h.notices()).toHaveLength(lines)

    h.setPaused(false)
    await until(() => h.results().length >= 2, 'the turn of the continuation')
    await tick()
    expect(h.messages()).toEqual([PERSON, retryText({ attempt: 1, of: MAX_RETRIES, error: 'overloaded', actions: [] })])
    expect(h.notices().at(-1)).toBe(`worfy: sent "continue" (retry 1 of ${MAX_RETRIES})`)
    // Once: a second lift finds nothing.
    h.setPaused(true)
    h.setPaused(false)
    await tick(100)
    expect(h.messages()).toHaveLength(2)
  })

  it('the pause lifted before the time: nothing goes early, the timer sends the continuation as before', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    h.setPaused(true)
    h.setPaused(false)
    await tick(100)
    expect(h.messages()).toEqual([PERSON])
    clock = timer.at
    timer.fire()
    await until(() => h.results().length >= 2, 'the turn of the continuation')
    expect(h.messages()).toHaveLength(2)
  })

  it('a turn under way when the pause is pressed runs to its end; its 529 then waits, and nothing goes until the lift', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    h.setPaused(true)
    await until(() => h.timers.live().length === 1, 'the end of the turn and its wait')
    expect(h.results()).toEqual([true])
    const timer = h.timers.live()[0]!
    clock = timer.at
    timer.fire()
    await tick(100)
    expect(h.messages()).toEqual([PERSON])
    h.setPaused(false)
    await until(() => h.results().length >= 2, 'the turn of the continuation')
    expect(h.messages()).toHaveLength(2)
  })

  it('a refusal by the Limits: the reset passes on the pause with nothing sent; the lift continues once', async () => {
    const h = harness({ script: 'orchestrator-continue-limits' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the Limits')
    const timer = h.timers.live()[0]!
    h.setPaused(true)
    clock = timer.at
    timer.fire()
    await tick(100)
    expect(h.messages()).toEqual([PERSON])
    expect(h.continuer.wait(PROJECT)).toMatchObject({ kind: 'limits' })
    h.setPaused(false)
    await until(() => h.results().length >= 2, 'the turn of the continuation')
    await tick()
    expect(h.messages()).toEqual([PERSON, continueText(START_MS, timer.at)])
    expect(h.continuer.wait(PROJECT)).toBeNull()
  })

  it('Retry now on the pause sends the held continuation: a person asked; the lift sends nothing more', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    h.setPaused(true)
    clock = timer.at
    timer.fire()
    await tick(50)
    expect(h.continuer.retryNow(PROJECT)).toBe(true)
    await until(() => h.results().length >= 2, 'the turn of the continuation')
    h.setPaused(false)
    await tick(100)
    expect(h.messages()).toHaveLength(2)
  })

  it('Cancel ends a held wait; a later wait is not sent by the lift before its own time', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    h.setPaused(true)
    const first = h.timers.live()[0]!
    clock = first.at
    first.fire()
    await tick(50)
    expect(h.continuer.cancel(PROJECT)).toBe(true)
    // A person works on the paused Project: the script's next turn goes through, the one after fails — a new wait.
    h.write('Go on.')
    await until(() => h.results().length === 2, 'the turn that goes through')
    h.write(PERSON)
    await until(() => h.continuer.wait(PROJECT) !== null, 'the next wait')
    await tick()
    h.setPaused(false)
    await tick(100)
    expect(h.messages()).toEqual([PERSON, 'Go on.', PERSON])
    expect(h.continuer.wait(PROJECT)).not.toBeNull()
  })

  it('the lift goes by the guards of the timer: a Session a run took meanwhile gets nothing', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    h.setPaused(true)
    const timer = h.timers.live()[0]!
    clock = timer.at
    timer.fire()
    await tick(50)
    h.setUnattended(true)
    h.setPaused(false)
    await tick(100)
    expect(h.messages()).toEqual([PERSON])
    expect(h.continuer.wait(PROJECT)).toBeNull()
  })

  it('a paused Project holds only its own Orchestrator', async () => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.setPaused(true, PROJECT_B)
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    clock = timer.at
    timer.fire()
    await until(() => h.results().length >= 2, 'the turn of the continuation')
    expect(h.messages()).toHaveLength(2)
  })
})

describe('a wait for the Limits over a restart worfy makes itself (worfy-polish ticket 447)', () => {
  const AT = RESET_MS + RESUME_MARGIN_MS
  /** The wait of a run of the app before this one, as its module told it. */
  const waited = async () => {
    const before = harness({ script: 'orchestrator-continue-limits' })
    await before.open()
    expect(before.continuer.limitsWaits()).toEqual([])
    before.write(PERSON)
    await until(() => before.timers.live().length === 1, 'the wait for the Limits')
    const [record] = before.continuer.limitsWaits()
    expect(record).toEqual({ projectId: PROJECT, sessionId: before.sessionId(), vendor: 'claude', until: AT, since: START_MS, window: 'seven_day', far: false, rateLimited: false })
    before.continuer.stop()
    before.registry.closeAll()
    return record!
  }

  it('the next run waits on: the same line and countdown, and one continuation that names the whole pause', async () => {
    const record = await waited()
    const h = harness({ script: 'orchestrator' })
    await h.open()
    clock = START_MS + 60_000
    expect(h.continuer.restoreLimitsWait(record)).toBe(true)
    // Once: the wait goes on already.
    expect(h.continuer.restoreLimitsWait(record)).toBe(false)
    expect(h.continuer.wait(PROJECT)).toEqual({ kind: 'limits', window: 'seven_day', until: AT })
    await tick()
    expect(h.notices()).toEqual([`worfy: waiting for the Limits, resumes ${hhmm(AT)}`])
    expect(h.messages()).toEqual([])
    clock = AT
    const timer = h.timers.live()[0]!
    timer.fire()
    timer.fire()
    await until(() => h.messages().length > 0, 'the continuation')
    await tick()
    expect(h.messages()).toEqual([continueText(START_MS, AT)])
  })

  // worfy-polish ticket 610: without it a status line, drawn all the time, ended the wait at the first look at the clock.
  it('the time of the try goes with the record, through the file of the Update state, and out again; an older record has none', async () => {
    const record = await waited()
    const { updateStateSchema } = await import('../../src/shared/ipc/update')
    const h = harness({ script: 'orchestrator' })
    await h.open()
    clock = START_MS + 60_000
    const kept = (waits: unknown[]) => updateStateSchema.parse({ limitsWaits: { at: clock, waits } }).limitsWaits!.waits
    expect(kept([record])).toEqual([record])
    expect(kept([{ ...record, triedAt: 'soon' }])).toEqual([record])
    const tried = { ...record, triedAt: START_MS + 1000 }
    expect(kept([tried])).toEqual([tried])
    expect(h.continuer.restoreLimitsWait(kept([tried])[0]!)).toBe(true)
    expect(h.continuer.limitsWaits()).toEqual([{ ...tried, sessionId: h.sessionId() }])
  })

  it('its time comes before the Session has started: the continuation goes once the Session takes messages', async () => {
    const record = await waited()
    const h = harness({ script: 'orchestrator' })
    await h.open()
    h.setState('starting')
    h.continuer.restoreLimitsWait(record)
    clock = AT
    h.timers.live()[0]!.fire()
    await tick()
    expect(h.messages()).toEqual([])
    expect(h.continuer.wait(PROJECT)).not.toBeNull()
    h.setState(null)
    h.emitState('idle')
    await until(() => h.messages().length > 0, 'the continuation')
    await tick()
    expect(h.messages()).toEqual([continueText(START_MS, AT)])
  })

  it('Auto-continue off by now, a run that has the Session, a turn under way, or a Project not open: nothing waits', async () => {
    const record = await waited()
    const h = harness({ script: 'orchestrator' })
    expect(h.continuer.restoreLimitsWait(record)).toBe(false)
    await h.open()
    h.setOn(false)
    expect(h.continuer.restoreLimitsWait(record)).toBe(false)
    h.setOn(true)
    h.setUnattended(true)
    expect(h.continuer.restoreLimitsWait(record)).toBe(false)
    h.setUnattended(false)
    h.emitState('busy')
    expect(h.continuer.restoreLimitsWait(record)).toBe(false)
    expect(h.timers.live()).toEqual([])
  })
})

// ── the app's wiring ─────────────────────────────────────────────────────────

describe("the app's wiring (app-orchestrators.ts): the switch of app-settings.json, the Orchestrators' views, the quit", () => {
  /**
   * The app's Orchestrators and Auto-continue over a data folder of the test, the registry on the fake
   * agent; the wall clock starts at `now` (START_MS: a morning, so a retry minutes later is on the same day).
   */
  async function app(now = START_MS, script = 'orchestrator-continue-overloaded') {
    const data = join(scratch, 'app-data')
    mkdirSync(join(data, PROJECT), { recursive: true })
    mkdirSync(join(scratch, 'claude-home'), { recursive: true })
    writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
    writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES }))
    vi.stubEnv('WORFY_DATA_DIR', data)
    vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
    const calls: FakeCall[] = []
    const registry = new SessionRegistry(fakeQueryFactory({ scriptsDir: fixtures, script, record: (call) => calls.push(call) }))
    registries.push(registry)
    stand.registry = registry
    const events: AgentEvent[] = []
    registry.observe((_sessionId, event) => events.push(event))
    // The pause goes by the wall clock (wallTimer, Date.now as the module takes it when made): the test
    // moves that clock. It starts at `now`, not at the real time: the line of the wait carries a date
    // when the retry falls on the next day, and a test run a minute before midnight saw one
    // (worfy-polish ticket 85).
    vi.useFakeTimers({ now, toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
    vi.resetModules()
    const wiring = await import('../../src/main/agent/app-orchestrators')
    const { appSettingsStore } = await import('../../src/main/settings/store')
    const view = await wiring.sharedOrchestrators().open(PROJECT)
    const session = () => registry.get(wiring.sharedOrchestrators().view(view.nodeId)!.sessionId!)
    await until(() => wiring.sharedOrchestrators().view(view.nodeId)?.sessionId != null && session().state === 'idle', 'the Orchestrator to be idle')
    const messages = () => calls.flatMap((call) => (call.kind === 'message' ? [call.text] : []))
    const notices = () => events.flatMap((event) => (event.type === 'notice' && event.kind === 'notification' ? [event.text] : []))
    const results = () => events.filter((event) => event.type === 'result').length
    const quit = () => {
      for (const listener of stand.listeners.get('will-quit') ?? []) listener()
    }
    return { wiring, store: appSettingsStore(), session, messages, notices, results, quit }
  }

  describe('a wait for the Limits, and worfy quits (worfy-polish ticket 447)', () => {
    /** The app at `now` until its Orchestrator waits for the Limits, then a quit: for an Update, or a person's. */
    const quitWaiting = async (update: boolean) => {
      const a = await app(START_MS, 'orchestrator-continue-limits')
      a.store.setAutoContinue(PROJECT, true)
      a.session().send(PERSON)
      await until(() => a.notices().length === 1, 'the line of the wait')
      const sessionId = a.session().sdkId!
      if (update) {
        const { setAppQuitGrace } = await import('../../src/main/quit-grace')
        setAppQuitGrace({ leave: () => Promise.resolve() } as never)
        const { quitForUpdate } = await import('../../src/main/ipc/update')
        quitForUpdate()
      }
      a.quit()
      ;(stand.registry as SessionRegistry).closeAll()
      const { layoutStore } = await import('../../src/main/layout/store')
      layoutStore().flushAll()
      // The fake agent writes no transcript; without one the session is not resumed.
      const dir = join(scratch, 'claude-home', 'projects', projectDirName(repo))
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ type: 'user', cwd: repo, sessionId, isSidechain: false, message: { role: 'user', content: PERSON } })}\n`)
      return sessionId
    }
    /** The start after, its Orchestrator closed, as one of a Project that is not active. */
    const startAgain = async () => {
      const calls: FakeCall[] = []
      const registry = new SessionRegistry(fakeQueryFactory({ scriptsDir: fixtures, script: 'orchestrator', record: (call) => calls.push(call) }))
      registries.push(registry)
      stand.registry = registry
      vi.resetModules()
      const wiring = await import('../../src/main/agent/app-orchestrators')
      return { wiring, messages: () => calls.flatMap((call) => (call.kind === 'message' ? [call.text] : [])), wait: () => wiring.sharedOrchestratorContinue().wait(PROJECT) }
    }

    it('for an Update: the start after opens the Orchestrator, waits on, and sends the continuation at the reset, once; a start after that has nothing to wait for', async () => {
      const sessionId = await quitWaiting(true)
      const next = await startAgain()
      await next.wiring.continueAfterRestart()
      expect(next.wiring.sharedOrchestrators().liveSession(PROJECT)?.sdkId).toBe(sessionId)
      expect(next.wait()).toEqual({ kind: 'limits', window: 'seven_day', until: RESET_MS + RESUME_MARGIN_MS })
      expect(next.messages()).toEqual([])
      const third = await startAgain()
      await third.wiring.continueAfterRestart()
      expect(third.wait()).toBeNull()
    })

    it('for an Update, and the reset passes meanwhile: the continuation goes as soon as the Session is ready', async () => {
      await quitWaiting(true)
      vi.setSystemTime(RESET_MS + RESUME_MARGIN_MS + 1000)
      const { changeUpdateState, updateStateFile } = await import('../../src/main/update/state')
      // worfy went down shortly before the reset.
      changeUpdateState((state) => ({ ...state, limitsWaits: { ...state.limitsWaits!, at: RESET_MS } }), updateStateFile())
      const next = await startAgain()
      await next.wiring.continueAfterRestart()
      await until(() => next.messages().length > 0, 'the continuation')
      await tick(100)
      expect(next.messages()).toHaveLength(1)
      expect(next.messages()[0]).toMatch(/^Continue from where you stopped/u)
    })

    it('a paused Project: nothing is opened, and no previous process looked for, until the lift; another Update meanwhile keeps the wait (worfy-polish ticket 447, review)', async () => {
      const sessionId = await quitWaiting(true)
      const first = await startAgain()
      const paused = async (value: boolean): Promise<void> => {
        const { projectStore } = await import('../../src/main/projects/store')
        projectStore().setPaused(PROJECT, value)
      }
      await paused(true)
      await first.wiring.continueAfterRestart()
      expect(first.wiring.sharedOrchestrators().liveSession(PROJECT)).toBeNull()
      const { setAppQuitGrace } = await import('../../src/main/quit-grace')
      setAppQuitGrace({ leave: () => Promise.resolve() } as never)
      const { quitForUpdate } = await import('../../src/main/ipc/update')
      quitForUpdate()

      const next = await startAgain()
      await next.wiring.continueAfterRestart()
      expect(next.wiring.sharedOrchestrators().liveSession(PROJECT)).toBeNull()
      expect(next.wait()).toBeNull()
      await paused(false)
      await until(() => next.wait() !== null, 'the wait after the lift')
      expect(next.wait()).toEqual({ kind: 'limits', window: 'seven_day', until: RESET_MS + RESUME_MARGIN_MS })
      expect(next.wiring.sharedOrchestrators().liveSession(PROJECT)?.sdkId).toBe(sessionId)
      expect(next.messages()).toEqual([])
    })

    it('a person who quits ends the wait; so do an hour before the next start, Auto-continue turned off, and another session by then', async () => {
      const sessionId = await quitWaiting(false)
      const { changeUpdateState, readUpdateState, updateStateFile } = await import('../../src/main/update/state')
      expect(readUpdateState(updateStateFile()).limitsWaits).toBeUndefined()
      const kept = (at: number, id = sessionId) =>
        void changeUpdateState((state) => ({ ...state, limitsWaits: { at, waits: [{ projectId: PROJECT, vendor: 'claude' as const, sessionId: id, until: Date.now() + 60_000, since: null, window: null, far: false, rateLimited: false }] } }), updateStateFile())
      for (const change of [() => kept(Date.now() - 61 * 60_000), () => kept(Date.now(), 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')]) {
        change()
        const next = await startAgain()
        await next.wiring.continueAfterRestart()
        expect(next.wait()).toBeNull()
        expect(readUpdateState(updateStateFile()).limitsWaits).toBeUndefined()
      }
      const off = await startAgain()
      const { appSettingsStore } = await import('../../src/main/settings/store')
      appSettingsStore().setAutoContinue(PROJECT, false)
      kept(Date.now())
      await off.wiring.continueAfterRestart()
      expect(off.wait()).toBeNull()
      expect(off.wiring.sharedOrchestrators().liveSession(PROJECT)).toBeNull()
    })
  })

  it('off in app-settings.json: the 529 waits for nothing, and nothing goes even two hours later', async () => {
    const a = await app()
    expect(a.store.autoContinue(PROJECT)).toBe(false)
    a.session().send(PERSON)
    await until(() => a.results() === 1, 'the turn with the error')
    await tick(100)
    expect(a.wiring.sharedOrchestratorContinue().wait(PROJECT)).toBeNull()
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000)
    await tick(100)
    expect(a.notices()).toEqual([])
    expect(a.messages()).toEqual([PERSON])
    a.quit()
  })

  it('on in app-settings.json: one continuation at the wall-clock time', async () => {
    const a = await app()
    a.store.setAutoContinue(PROJECT, true)
    a.session().send(PERSON)
    await until(() => a.notices().length === 1, 'the line of the wait')
    expect(a.notices()[0]).toMatch(/^worfy: API error 529, retry 1 of 5 at \d{2}:\d{2}$/u)
    expect(a.wiring.sharedOrchestratorContinue().wait(PROJECT)).toMatchObject({ kind: 'retry', attempt: 1, error: 'overloaded' })
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    await until(() => a.results() >= 2, 'the turn of the continuation')
    expect(a.messages()).toHaveLength(2)
    expect(a.messages()[1]!.startsWith(RETRY_START)).toBe(true)
    a.quit()
  })

  it('the Project moves to another account during a wait for the Limits: the news of that account end nothing, those of the one the Orchestrator runs under do (worfy-polish ticket 583)', async () => {
    const WORK = 'work0000example'
    const a = await app(START_MS, 'orchestrator-continue-limits')
    const { appAccountLimits } = await import('../../src/main/agent/limits')
    const { appProjectLimits } = await import('../../src/main/agent/project-limits')
    const data = join(scratch, 'app-data')
    const accounts = [
      { id: 'claude-first', vendor: 'claude', label: 'Personal', folder: null, signIn: null, addedAt: null },
      { id: WORK, vendor: 'claude', label: 'Work', folder: join(scratch, 'claude-work'), signIn: null, addedAt: '2026-12-01T00:00:00.000Z' },
    ]
    writeFileSync(join(data, 'vendor-accounts.json'), JSON.stringify({ version: 1, accounts }))
    const week = (utilization: number, status: string | null) => [{ window: 'seven_day', state: { utilization, resetsAt: RESET_MS / 1000, status, receivedAt: Date.now(), source: 'sdk' } }]
    appAccountLimits().of('claude-first').record(week(1, 'rejected'))
    a.store.setAutoContinue(PROJECT, true)
    a.session().send(PERSON)
    await until(() => a.notices().length === 1, 'the line of the wait')
    const waited = { kind: 'limits', window: 'seven_day', until: RESET_MS + RESUME_MARGIN_MS }
    expect(a.wiring.sharedOrchestratorContinue().wait(PROJECT)).toEqual(waited)

    writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES, vendorAccounts: { claude: WORK } }))
    await vi.advanceTimersByTimeAsync(1000)
    appAccountLimits().of(WORK).record(week(0.1, 'allowed'))
    expect(appProjectLimits(PROJECT).snapshot().windows.seven_day?.utilization).toBe(0.1)
    expect(a.wiring.appOrchestratorLimits(PROJECT).snapshot().windows.seven_day?.status).toBe('rejected')
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(a.wiring.sharedOrchestratorContinue().wait(PROJECT)).toEqual(waited)
    expect(a.messages()).toEqual([PERSON])

    appAccountLimits().of('claude-first').record(week(0.1, 'allowed'))
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    await until(() => a.messages().length === 2, 'the continuation')
    a.quit()
    appAccountLimits().stop()
  })

  it('the Project paused (pause.json of its data folder): the wall-clock time passes with nothing sent; resumed, the continuation goes', async () => {
    const a = await app()
    const { projectStore } = await import('../../src/main/projects/store')
    a.store.setAutoContinue(PROJECT, true)
    a.session().send(PERSON)
    await until(() => a.notices().length === 1, 'the line of the wait')
    projectStore().setPaused(PROJECT, true)
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    await tick(100)
    expect(a.messages()).toEqual([PERSON])
    projectStore().setPaused(PROJECT, false)
    await until(() => a.results() >= 2, 'the turn of the continuation')
    expect(a.messages()).toHaveLength(2)
    a.quit()
  })

  it('a retry that falls on the next day: the line of the wait gives its date as well as its time', async () => {
    // 23:59:30 local time; the first retry comes 48–72 s later (one minute ± 20 %), after midnight.
    const a = await app(new Date(2026, 9, 5, 23, 59, 30).getTime())
    a.store.setAutoContinue(PROJECT, true)
    a.session().send(PERSON)
    await until(() => a.notices().length === 1, 'the line of the wait')
    // The minute depends on the spread of the pause and on how long the test took to get here.
    expect(a.notices()[0]).toMatch(/^worfy: API error 529, retry 1 of 5 at 2026-10-06 00:0\d$/u)
    a.quit()
  })

  it('WORFY_CONTINUE_PAUSE_MS (the e2e seam): the continuation goes that long after the wait began, the wait still shows the plan; only a whole number above zero counts', async () => {
    vi.stubEnv('WORFY_CONTINUE_PAUSE_MS', '3000')
    const a = await app()
    a.store.setAutoContinue(PROJECT, true)
    a.session().send(PERSON)
    await until(() => a.notices().length === 1, 'the line of the wait')
    const wait = a.wiring.sharedOrchestratorContinue().wait(PROJECT)
    expect(wait).toMatchObject({ kind: 'retry', attempt: 1 })
    expect(wait!.until - Date.now()).toBeGreaterThan(30_000)
    await vi.advanceTimersByTimeAsync(3_100)
    await until(() => a.results() >= 2, 'the turn of the continuation')
    expect(a.messages()).toHaveLength(2)
    expect(a.messages()[1]!.startsWith(RETRY_START)).toBe(true)
    a.quit()
    for (const given of [undefined, '', '0', '-5', '1.5', 'soon']) expect(a.wiring.continuePauseSeam(given === undefined ? {} : { WORFY_CONTINUE_PAUSE_MS: given })).toEqual({})
  })

  it('turned off in Modes during the wait: the wait ends at once; on again, the quit ends the next one', async () => {
    const a = await app()
    a.store.setAutoContinue(PROJECT, true)
    a.session().send(PERSON)
    await until(() => a.notices().length === 1, 'the line of the wait')
    // The store's change ends the wait before its time comes.
    a.store.setAutoContinue(PROJECT, false)
    await tick(50)
    expect(a.notices().at(-1)).toBe('worfy: Auto-continue is off; nothing was sent')
    expect(a.wiring.sharedOrchestratorContinue().wait(PROJECT)).toBeNull()

    // On again: the script's next turn goes through, the one after it fails; then the app quits.
    a.store.setAutoContinue(PROJECT, true)
    a.session().send('Go on.')
    await until(() => a.results() === 2, 'the turn that goes through')
    a.session().send(PERSON)
    await until(() => a.wiring.sharedOrchestratorContinue().wait(PROJECT) !== null, 'the second wait')
    a.quit()
    expect(a.wiring.sharedOrchestratorContinue().wait(PROJECT)).toBeNull()
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000)
    await tick(100)
    expect(a.messages()).toEqual([PERSON, 'Go on.', PERSON])
  })
})

// ── a run owns the Session ───────────────────────────────────────────────────

describe('while an Autopilot run owns the Orchestrator (worfy-retry ticket 06, spec risk 6)', () => {
  it('the module sends nothing and sets no timer; the run retries once', async () => {
    const h = harness({ script: (request) => (request.unattended === true ? 'autopilot-retry-500' : 'autopilot-waves') })
    const env = { WORFY_DATA_DIR: h.dataRoot }
    const workflow = async (root: string) => (await readWorkflow({ root, claudeHome: join(scratch, 'claude-home'), env: () => Promise.resolve(process.env) }, runner)).model
    const launcher = new ActionLauncher({
      projectRoot: () => repo,
      settings: () => ({ actionTemplates: { ...DEFAULT_ACTION_TEMPLATES } }),
      branch: () => Promise.resolve('main'),
      workflow,
      sessions: { create: () => ({ nodeId: 'n', sessionId: 's' }) as never },
      orchestrators: h.orchestrators,
      registry: h.registry,
      bindings: { setLaunch: () => undefined },
      pollMs: 5,
      waitMs: 200,
    })
    h.registry.observe((_sessionId, event) => {
      if (event.type === 'prompt' && event.text === WAVE_1) for (const num of [1, 2]) writeTicket(num, 'done — 2026-10-06')
    })
    const runTimers = timers()
    const send = (sessionId: string, text: string): void => {
      h.registry.get(sessionId).send(text)
    }
    const autopilot = new Autopilot({
      projectRoot: () => repo,
      selfRefusal: () => Promise.resolve(null),
      workflow,
      watchWorkflow: () => Promise.resolve(() => undefined),
      orchestrators: h.orchestrators,
      registry: h.registry,
      waves: launcher,
      journal: (start) => openRun(start, { env }),
      harness: () => 'plugin',
      keepAwake: () => ({ start: () => undefined, stop: () => undefined }),
      onChange: () => undefined,
      settleMs: 60_000,
      limits: {
        state: () => h.tracker.snapshot(),
        observeSession: (isSession, listener) => observeSessionLimits((sink) => h.registry.observe(sink), isSession, listener),
        send,
        now: () => clock,
        schedule: runTimers.schedule,
      },
      retry: { enabled: () => true, send, now: () => clock, schedule: runTimers.schedule, random: () => 0.5 },
    })
    autopilots.push(autopilot)
    launcher.attachAutopilot(autopilot)

    const retryLines = async (): Promise<number> => {
      const runs = readdirSync(join(h.dataRoot, 'autopilot')).map((name) => name.replace(/\.jsonl$/, ''))
      return (await readRun(runs[0]!, { env }))!.events.filter((event) => event.kind === 'turn-retry').length
    }
    const continuations = () => h.messages().filter((text) => text.startsWith(RETRY_START))

    await autopilot.start(PROJECT, EPIC)
    await until(() => autopilot.state(PROJECT).status === 'waiting' && runTimers.live().length === 1, 'the run\'s wait to retry')
    await tick(200)
    // The run waits; the module, which saw the same 500 of the same Session, does not.
    expect(await retryLines()).toBe(1)
    expect(h.timers.all).toEqual([])
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(h.notices()).toEqual([])
    expect(continuations()).toEqual([])

    // The run's timer: one continuation, the run's own; the module adds none.
    clock = runTimers.live()[0]!.at
    runTimers.live()[0]!.fire()
    await until(() => continuations().length >= 1, 'the run\'s continuation')
    await until(() => h.messages().length >= 3, 'the run to send its next Wave')
    await tick(200)
    expect(continuations()).toHaveLength(1)
    expect(h.messages()[0]).toBe(WAVE_1)
    expect(h.timers.all).toEqual([])
    expect(h.notices()).toEqual([])
  })
})
