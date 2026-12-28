// The scheduler of the Schedules (src/main/schedules/scheduler.ts, worfy-schedules ticket 05; ADR-0118, item 5; the
// spec's section on the scheduler and its table of failures): a run at its date; after worfy was closed or the Mac slept,
// one catch-up run and «Missed (N−1)» for a gap of at most 6 hours, «Missed (N)» and an Attention item for a longer one;
// no timer while the Mac sleeps; no two runs of one Schedule at once; a paused Project skips its date; 2 hours end a run
// Timed out; three failed runs in a row pause the Schedule; a change of the Machine's time zone moves no date.
//
// The scheduler drives the real ScheduledRuns (run.ts) over the real store (store.ts) in a data folder of its own, with
// vitest's fake timers as the clock. No git, no model: the worktrees, the policy and the Sessions are stand-ins.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import { ServerFailed } from '../../src/main/schedules/reach'
import { ScheduledRuns, type RunSession, type ScheduleItem, type ScheduleRunNote } from '../../src/main/schedules/run'
import {
  CATCH_UP_MS,
  datesUpTo,
  failuresInRow,
  ON_TIME_MS,
  onScheduledRunsInFlight,
  QUIT_LOOK_MS,
  RETRY_MS,
  RUN_LIMIT_MS,
  ScheduleScheduler,
  scheduledRunsInFlight,
  TIMEOUT_GRACE_MS,
  type ScheduleSchedulerDeps,
} from '../../src/main/schedules/scheduler'
import { consentHolds, ScheduleStore } from '../../src/main/schedules/store'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { RecurrenceRule } from '../../src/shared/schedules/recurrence'
import type { ScheduledRun, ScheduleFields } from '../../src/shared/schedules/schedule'
import { removeTestTree } from '../remove'

const HOUR = 3_600_000
const MINUTE = 60_000
/** 07:40 in Berlin on 4 December 2026 (UTC+1). */
const DATE = Date.parse('2026-12-04T06:40:00Z')
const PROJECT = 'demo-0000000a'
const PAUSED_PROJECT = 'paused-0000000b'
/** The notification of a run a restart cut off and worfy did not continue. */
const INTERRUPTED_BODY = 'Interrupted in demo: worfy restarted during the run and did not continue it'

const DAILY: RecurrenceRule = { freq: 'DAILY', interval: 1, byHour: [7], byMinute: 40, start: '2026-11-01T07:40', timeZone: 'Europe/Berlin' }
const HOURLY: RecurrenceRule = { freq: 'HOURLY', interval: 1, byMinute: 0, start: '2026-11-01T00:00', timeZone: 'Europe/Berlin' }
/** Once, on 4 December 2026 at 07:40 in Berlin. */
const ONCE: RecurrenceRule = { ...DAILY, start: '2026-12-04T07:40', count: 1 }

const fields = (over: Partial<ScheduleFields> = {}): ScheduleFields => ({
  name: 'nightly-audit',
  projectId: PROJECT,
  vendor: 'claude',
  model: 'claude-opus-5-5',
  modelAlias: null,
  prompt: 'Audit the modules.',
  rule: DAILY,
  limits: 'global',
  ...over,
})

const at = (event: Record<string, unknown>): AgentEvent => ({ at: Date.now(), ...event }) as AgentEvent
const turnEnd = (more: Record<string, unknown> = {}): AgentEvent =>
  at({
    type: 'result',
    subtype: 'success',
    isError: false,
    error: null,
    text: 'Done.',
    costUsd: 0,
    durationMs: 1,
    numTurns: 1,
    usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    terminalReason: null,
    interrupted: false,
    ...more,
  })

/** A Session stand-in: the test sends its events. */
class FakeSession implements RunSession {
  readonly nodeId: string
  listener: ((sessionId: string, event: AgentEvent) => void) | null = null
  closed = false
  interrupted = false
  /** While set, `close` answers only once it settles: the process of the Session exits seconds after it closed. */
  exit: Promise<void> | null = null
  constructor(readonly id: string) {
    this.nodeId = `node-${id}`
  }
  sessionId(): string {
    return this.id
  }
  observe(listener: (sessionId: string, event: AgentEvent) => void): () => void {
    this.listener = listener
    return () => (this.listener = null)
  }
  emit(event: AgentEvent): void {
    this.listener?.(this.id, event)
  }
  giveBack(): Promise<void> {
    return Promise.resolve()
  }
  close(): Promise<void> {
    this.closed = true
    return this.exit ?? Promise.resolve()
  }
  interrupt(): Promise<void> {
    this.interrupted = true
    return Promise.resolve()
  }
}

const approvalStub = (): ScheduleApproval => ({
  runTemp: '/data/schedule-tmp/run',
  launch: { mode: () => 'on', environment: () => ({}), judge: () => Promise.resolve({ outcome: 'allow', rule: 'r', hint: null, targets: [] }), parks: () => true },
  judgePush: () => Promise.resolve({ answer: 'ask', decision: { outcome: 'park', rule: 'git-push', hint: null, targets: [] } }),
  close: () => Promise.resolve(),
})

let root: string
let store: ScheduleStore
let sessions: FakeSession[]
let items: ScheduleItem[]
let notes: ScheduleRunNote[]
/** The starts, in order: the Schedule's id, the kind, the date. */
let starts: [string, string, number][]
/** How many keep-awake holders hold now, and how many ever started. */
let awake: { held: number; started: number }
let scheduler: ScheduleScheduler | null
/** While set, a Session starts only once it settles: a start that takes its time (a slow `git fetch`). */
let startGate: Promise<void> | null
/** While set, the model of a run is known only once it settles: the checks before a run's line take their time. */
let modelGate: Promise<void> | null
/** The look at who works in a worktree at a start of worfy: it answers once it settles. */
let useGate: Promise<string | null>
/** Whether worfy is on its way out (SessionRegistry.isDeparting): between the quit or the Update and `will-quit`. */
let departing: boolean
/** While set, the worktree of a run cannot be made, for this. */
let noWorktree: Error | null
/** Whether each run ends a second after it started. */
let quickRuns: boolean
/** Whether PAUSED_PROJECT is on pause. */
let onPause: boolean
/** How long the Mac slept: both clocks go on then, and vi.setSystemTime moves only the wall clock. */
let slept: number
/** What the scheduler wrote to the log. */
let logged: string[]

/** The store the scheduler sees; `over` replaces some of its calls (a write that fails). */
function storeFor(over: Partial<Pick<ScheduleStore, 'markHandled' | 'takeBack' | 'moveOn' | 'putRun' | 'history'>> = {}): ConstructorParameters<typeof ScheduleScheduler>[0]['store'] {
  return {
    list: () => store.list(),
    stateOf: (schedule) => store.stateOf(schedule),
    markHandled: (id, until, keep) => store.markHandled(id, until, keep),
    takeBack: (id, until) => store.takeBack(id, until),
    moveOn: (id, until, resumedAt) => store.moveOn(id, until, resumedAt),
    putRun: (id, line) => store.putRun(id, line),
    pause: (id, reason) => store.pause(id, reason),
    history: (id) => store.history(id),
    ...over,
  }
}

/** `restart`: the checks of ADR-0108 for a run a restart cut off (app.ts gives continuity.ts's); without it, none goes on. */
function startScheduler(schedulerStore = storeFor(), restart?: ScheduleSchedulerDeps['restart']): ScheduleScheduler {
  const runs = new ScheduledRuns({
    store,
    project: (projectId) => ({ name: projectId === PROJECT ? 'demo' : 'paused', root: `/projects/${projectId}` }),
    model: async (schedule) => {
      if (modelGate !== null) await modelGate
      return schedule.model
    },
    consentHolds: (schedule, model) => consentHolds(schedule, model),
    mayStart: () => ({ ok: true }),
    worktrees: {
      isRepository: () => Promise.resolve(true),
      make: (projectRoot, slug, plannedAt) => noWorktree !== null ? Promise.reject(noWorktree) : Promise.resolve({ path: `${projectRoot}/.claude/worktrees/${slug}-${plannedAt}`, branch: `schedule/${slug}/${plannedAt}`, base: 'abc123', offline: false }),
      removeIfClean: () => Promise.resolve(true),
    },
    worktreeInUse: () => useGate,
    sessionLiveIn: () => false,
    removeTemp: () => Promise.resolve(),
    approval: () => Promise.resolve(approvalStub()),
    startSession: async () => {
      if (startGate !== null) await startGate
      const session = new FakeSession(`session-${sessions.length + 1}`)
      sessions.push(session)
      if (quickRuns) setTimeout(() => session.emit(turnEnd()), 1_000)
      return session
    },
    attention: { raise: (item) => items.push(item), resolve: () => undefined },
    notify: (note) => notes.push(note),
    now: () => Date.now(),
    departing: () => departing,
    log: () => undefined,
  })
  const start = runs.start.bind(runs)
  runs.start = (scheduleId, kind, plannedAt, lineId) => {
    starts.push([scheduleId, kind, plannedAt])
    return start(scheduleId, kind, plannedAt, lineId)
  }
  scheduler = new ScheduleScheduler({
    store: schedulerStore,
    runs,
    projectPaused: (projectId) => onPause && projectId === PAUSED_PROJECT,
    keepAwake: () => {
      let holding = false
      return {
        start: () => {
          if (holding) return
          holding = true
          awake.held += 1
          awake.started += 1
        },
        stop: () => {
          if (!holding) return
          holding = false
          awake.held -= 1
        },
      }
    },
    now: () => Date.now(),
    steady: () => performance.now() + slept,
    onChange: (listener) => {
      store.on('changed', listener)
      return () => store.off('changed', listener)
    },
    departing: () => departing,
    log: (message) => logged.push(message),
    ...(restart === undefined ? {} : { restart }),
  })
  scheduler.start()
  return scheduler
}

/** Creates a Schedule at the moment `createdAt`: its dates up to then are dealt with. */
function scheduleAt(createdAt: number, over: Partial<ScheduleFields> = {}): string {
  vi.setSystemTime(createdAt)
  return store.create(fields(over), { kind: 'form' }).id
}

const history = (id: string): ScheduledRun[] => store.history(id)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] })
  root = mkdtempSync(join(tmpdir(), 'worfy-scheduler-'))
  store = new ScheduleStore(join(root, 'schedules'), { now: () => Date.now() })
  sessions = []
  items = []
  notes = []
  starts = []
  awake = { held: 0, started: 0 }
  scheduler = null
  startGate = null
  modelGate = null
  useGate = Promise.resolve(null)
  departing = false
  noWorktree = null
  logged = []
  slept = 0
  quickRuns = false
  onPause = true
})

afterEach(() => {
  scheduler?.stop()
  vi.useRealTimers()
  removeTestTree(root)
})

describe('the dates of a rule up to now', () => {
  it('counts every date after the last one dealt with, past a batch of 500', () => {
    const after = Date.parse('2026-11-01T00:30:00Z')
    const dates = datesUpTo(HOURLY, after, after + 600 * HOUR)
    expect(dates?.count).toBe(600)
    expect(dates?.first).toBe(after + 30 * MINUTE)
    expect(dates?.latest).toBe(after + 599 * HOUR + 30 * MINUTE)
    expect(datesUpTo(DAILY, DATE, DATE + HOUR)).toBeNull()
  })

  it('counts the runs that failed in a row: Skipped and Missed neither count nor end the row, a Done ends it', () => {
    const line = (outcome: ScheduledRun['outcome']): ScheduledRun => ({ id: 'x', plannedAt: 0, kind: 'scheduled', startedAt: 0, endedAt: 0, outcome, sessionId: null, nodeId: null, worktree: null, branch: null, pr: null })
    const error = line({ kind: 'error', reason: 'x' })
    expect(failuresInRow([error, line({ kind: 'skipped', reason: 'Limits' }), line({ kind: 'timed-out' }), line({ kind: 'missed', reason: 'Mac asleep', count: 2 }), error])).toBe(3)
    expect(failuresInRow([error, line({ kind: 'done' }), error, error])).toBe(1)
    expect(failuresInRow([line({ kind: 'needs-you', reason: 'x' }), error])).toBe(0)
    // After a Resume only the runs that ended later count: one that started before it and failed after it does.
    const ended = (endedAt: number): ScheduledRun => ({ ...error, endedAt })
    expect(failuresInRow([ended(5), ended(4), ended(3), ended(2)], 3)).toBe(2)
    // A run that is over counts while it closes still, by when it ended (worfy-polish ticket 396).
    const closing = (outcome: NonNullable<ScheduledRun['outcome']>): ScheduledRun => ({ ...line(null), endedAt: null, closing: { at: 4, outcome } })
    expect(failuresInRow([closing({ kind: 'timed-out' }), error, error])).toBe(3)
    expect(failuresInRow([closing({ kind: 'timed-out' }), ended(3)], 4)).toBe(0)
    expect(failuresInRow([closing({ kind: 'done' }), error])).toBe(0)
    expect(failuresInRow([{ ...line(null), endedAt: null }, error])).toBe(1)
    // An Error of the server of origin neither counts nor ends the row, also while its run is put away (worfy-polish 430).
    const server = { kind: 'error', reason: '503', server: true } as const
    expect(failuresInRow([line(server), line(server), line(server)])).toBe(0)
    expect(failuresInRow([line(server), error, closing(server), line({ kind: 'timed-out' }), line(server), error])).toBe(3)
  })
})

describe('ScheduleScheduler: a run at its date', () => {
  it('starts the run at its date, not before, with keep-awake only while it runs', async () => {
    const id = scheduleAt(DATE - 40 * MINUTE)
    startScheduler()
    await vi.advanceTimersByTimeAsync(40 * MINUTE - 1_000)
    expect(starts).toEqual([])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(starts).toEqual([[id, 'scheduled', DATE]])
    expect(awake.held).toBe(1)
    expect(history(id)[0]).toMatchObject({ kind: 'scheduled', plannedAt: DATE, startedAt: DATE, outcome: null })
    sessions[0]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)[0]?.outcome).toEqual({ kind: 'done' })
    expect(awake).toEqual({ held: 0, started: 1 })
    expect(notes).toEqual([])
  })

  it('a change of the Machine’s time zone moves no date', async () => {
    const zone = process.env.TZ
    try {
      process.env.TZ = 'Europe/Berlin'
      const id = scheduleAt(DATE - 3 * HOUR)
      startScheduler()
      await vi.advanceTimersByTimeAsync(HOUR)
      process.env.TZ = 'America/New_York'
      scheduler?.plan()
      await vi.advanceTimersByTimeAsync(2 * HOUR - 1_000)
      expect(starts).toEqual([])
      await vi.advanceTimersByTimeAsync(1_000)
      expect(starts).toEqual([[id, 'scheduled', DATE]])
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  it('plans again at most an hour ahead: a date three days off still starts on time', async () => {
    const id = scheduleAt(DATE - 3 * 24 * HOUR + MINUTE, { rule: ONCE })
    const timers = vi.spyOn(globalThis, 'setTimeout')
    startScheduler()
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(3 * 24 * HOUR - MINUTE - 1_000)
    expect(starts).toEqual([])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(starts).toEqual([[id, 'scheduled', DATE]])
    // The one timer waited an hour at a time, not three days.
    const waits = timers.mock.calls.map(([, ms]) => Number(ms ?? 0))
    expect(Math.max(...waits)).toBe(HOUR)
    expect(waits.filter((ms) => ms === HOUR).length).toBeGreaterThanOrEqual(71)
  })

  it('Schedules of one minute start one after the other, each once', async () => {
    const first = scheduleAt(DATE - HOUR)
    const second = store.create(fields({ name: 'weekly-deps' }), { kind: 'form' }).id
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(starts).toEqual([
      [first, 'scheduled', DATE],
      [second, 'scheduled', DATE],
    ])
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(starts).toHaveLength(2)
  })

  it('a run is in flight from the moment its date is dealt with until it ends: a Once is Finished before its run starts (worfy-schedules ticket 11)', async () => {
    const id = scheduleAt(DATE - HOUR, { rule: ONCE })
    // Other tests may leave a run of theirs under way: the count is read against this one's start.
    const before = scheduledRunsInFlight()
    const seen: [string, number][] = []
    store.on('changed', () => seen.push([store.stateOf(store.get(id)), scheduledRunsInFlight() - before]))
    let changes = 0
    const stop = onScheduledRunsInFlight(() => (changes += 1))
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    // The date dealt with makes the Once Finished, and its run is counted already.
    expect(seen[0]).toEqual(['Finished', 1])
    expect(scheduledRunsInFlight() - before).toBe(1)
    sessions[0]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    expect(scheduledRunsInFlight() - before).toBe(0)
    expect(changes).toBe(2)
    stop()
  })

  it('a date that starts no run gives its count back: a paused Project', async () => {
    const before = scheduledRunsInFlight()
    const paused = scheduleAt(DATE - HOUR, { projectId: PAUSED_PROJECT, rule: ONCE })
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(history(paused)[0]?.outcome).toEqual({ kind: 'skipped', reason: 'Project is paused' })
    expect(starts).toEqual([])
    expect(scheduledRunsInFlight() - before).toBe(0)
  })

  it('a date that starts no run gives its count back: dates missed over 6 hours ago', async () => {
    const before = scheduledRunsInFlight()
    const missed = scheduleAt(DATE - 3 * 24 * HOUR, { rule: DAILY })
    vi.setSystemTime(DATE + 10 * HOUR)
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(history(missed)[0]?.outcome).toMatchObject({ kind: 'missed', count: 3 })
    expect(starts).toEqual([])
    expect(scheduledRunsInFlight() - before).toBe(0)
  })

  it('a Once is Finished after its run, and the scheduler starts nothing more', async () => {
    const id = scheduleAt(DATE - HOUR, { rule: ONCE })
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    sessions[0]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    expect(store.stateOf(store.get(id))).toBe('Finished')
    await vi.advanceTimersByTimeAsync(48 * HOUR)
    expect(starts).toHaveLength(1)
    // The hourly look stays: a clock set back may give it its date again (worfy-polish ticket 528).
    expect(vi.getTimerCount()).toBe(1)
    store.pause(id, { kind: 'user' })
    expect(vi.getTimerCount()).toBe(0)
  })
})

// worfy-polish ticket 528. The clock is ahead for a while and then set right; a run ends as soon as it started.
describe('ScheduleScheduler: the clock was ahead and is set back', () => {
  const DAY = 24 * HOUR
  /** Passes `ms`, ending each run that started meanwhile. */
  async function pass(ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= 10 * MINUTE) {
      await vi.advanceTimersByTimeAsync(Math.min(left, 10 * MINUTE))
      for (const session of sessions) if (!session.closed) session.emit(turnEnd())
      await vi.advanceTimersByTimeAsync(0)
    }
  }
  const datesOf = (id: string): number[] => starts.filter(([schedule]) => schedule === id).map(([, , date]) => date)

  it('ten days ahead for two hours: the next real dates run, each once, and Next says the next one', async () => {
    const id = scheduleAt(DATE - 3 * HOUR)
    startScheduler()
    vi.setSystemTime(DATE - 3 * HOUR + 10 * DAY)
    await pass(2 * HOUR)
    vi.setSystemTime(DATE - HOUR)
    starts = []
    await pass(HOUR)
    expect(store.nextOf(store.get(id))).toBe(DATE + DAY)
    await pass(2 * DAY)
    expect(datesOf(id)).toEqual([DATE, DATE + DAY, DATE + 2 * DAY])
  })

  it('a date that comes between the clock set right and the next look is caught up, not lost', async () => {
    const id = scheduleAt(DATE - 3 * HOUR)
    startScheduler()
    vi.setSystemTime(DATE - 3 * HOUR + 10 * DAY)
    // The looks are an hour apart: set right 10 minutes after one and 20 before the date, the next one comes 30 past it.
    await pass(HOUR + 10 * MINUTE)
    vi.setSystemTime(DATE - 20 * MINUTE)
    starts = []
    await pass(HOUR)
    expect(starts).toEqual([[id, 'catch-up', DATE]])
  })

  it('three hours ahead over an hourly rule: no date gets two runs, whichever clock it ran by, and those that passed while the clock was ahead are «Missed»', async () => {
    const id = scheduleAt(DATE, { rule: HOURLY })
    startScheduler()
    await pass(HOUR)
    vi.setSystemTime(Date.now() + 3 * HOUR)
    await pass(2 * HOUR)
    vi.setSystemTime(Date.now() - 3 * HOUR)
    await pass(8 * HOUR)
    const first = DATE + 20 * MINUTE
    expect([...datesOf(id)].sort((a, b) => a - b)).toEqual([0, 3, 4, 5, 6, 7, 8, 9, 10].map((hour) => first + hour * HOUR))
    // The third of them was still to come once the clock was right: it ran then, as above.
    expect(history(id).filter((line) => line.outcome?.kind === 'missed').map(({ plannedAt, outcome }) => [plannedAt, outcome])).toEqual([[first + HOUR, { kind: 'missed', reason: 'Mac asleep', count: 3 }]])
  })

  it('a clock set right just after the run it was early for: the date gets no second run', async () => {
    const id = scheduleAt(DATE - 3 * HOUR)
    startScheduler()
    vi.setSystemTime(DATE - 5 * MINUTE)
    await pass(HOUR)
    expect(datesOf(id)).toEqual([DATE])
    vi.setSystemTime(DATE - 2 * HOUR)
    await pass(HOUR)
    expect(store.nextOf(store.get(id))).toBe(DATE + DAY)
    await pass(5 * HOUR)
    expect(datesOf(id)).toEqual([DATE])
    expect(store.nextOf(store.get(id))).toBe(DATE + DAY)
  })

  it('dates that passed while worfy was closed, one of them run by the clock that was ahead: that one is neither run again nor counted as Missed', async () => {
    vi.setSystemTime(DATE)
    startScheduler()
    const id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
    const first = DATE + 20 * MINUTE
    vi.setSystemTime(DATE + 3 * HOUR)
    await pass(20 * MINUTE)
    expect(datesOf(id)).toEqual([first + 3 * HOUR])
    scheduler?.stop()
    vi.setSystemTime(DATE)
    startScheduler()
    scheduler?.stop()
    vi.setSystemTime(first + 2 * HOUR + 10 * MINUTE)
    startScheduler()
    await pass(20 * MINUTE)
    expect(datesOf(id)).toEqual([first + 3 * HOUR, first + 2 * HOUR])
    expect(history(id).filter((line) => line.outcome?.kind === 'missed').map(({ outcome }) => outcome)).toEqual([{ kind: 'missed', reason: 'worfy closed', count: 2 }])
    await pass(HOUR)
    expect(datesOf(id)).toHaveLength(2)
    expect(store.nextOf(store.get(id))).toBe(first + 4 * HOUR)
  })

  it('a date that waits its turn as the clock is set back gets one run', async () => {
    const slow = scheduleAt(DATE - 3 * HOUR, { name: 'slow' })
    const id = store.create(fields(), { kind: 'form' }).id
    startScheduler()
    let open!: () => void
    startGate = new Promise((done) => (open = done))
    vi.setSystemTime(DATE - 5 * MINUTE)
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(datesOf(slow)).toHaveLength(1)
    expect(datesOf(id)).toEqual([])
    vi.setSystemTime(DATE - 2 * HOUR)
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    startGate = null
    open()
    await pass(HOUR)
    expect(datesOf(slow)).toHaveLength(1)
    expect(datesOf(id)).toEqual([DATE])
  })

  it('a Once missed by a clock ten days ahead is Active again and runs at its date; one that ran stays Finished', async () => {
    const id = scheduleAt(DATE - 3 * HOUR, { rule: ONCE })
    startScheduler()
    vi.setSystemTime(DATE + 10 * DAY)
    await pass(HOUR)
    expect(store.stateOf(store.get(id))).toBe('Finished')
    vi.setSystemTime(DATE - 2 * HOUR)
    // Alone and Finished: the hourly look finds its mark in the future.
    await pass(HOUR)
    expect(store.stateOf(store.get(id))).toBe('Active')
    await pass(HOUR)
    expect(datesOf(id)).toEqual([DATE])
    vi.setSystemTime(DATE - 3 * HOUR)
    scheduler?.stop()
    startScheduler()
    await pass(6 * HOUR)
    expect(datesOf(id)).toEqual([DATE])
    expect(store.stateOf(store.get(id))).toBe('Finished')
  })

  it('a change of the time zone and of summer time moves no date and starts none twice', async () => {
    const zone = process.env.TZ
    try {
      process.env.TZ = 'Europe/Berlin'
      // 07:40 in Berlin on 28 March 2027, just after the clock went forward there.
      const changed = Date.parse('2027-03-28T05:40:00Z')
      const id = scheduleAt(changed - 26 * HOUR)
      startScheduler()
      await pass(20 * HOUR)
      process.env.TZ = 'America/Los_Angeles'
      await pass(30 * HOUR)
      expect(datesOf(id)).toEqual([changed - 23 * HOUR, changed, changed + DAY])
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  it('a clock that is right never takes a date back: one skipped at its time is not tried again', async () => {
    const id = scheduleAt(DATE - HOUR, { projectId: PAUSED_PROJECT, rule: HOURLY })
    const back = vi.spyOn(store, 'takeBack')
    startScheduler()
    await pass(5 * HOUR)
    expect(back).not.toHaveBeenCalled()
    const planned = history(id).map((line) => line.plannedAt)
    expect(planned).toHaveLength(5)
    expect(new Set(planned).size).toBe(5)
  })

  it('the 2 hours of a run under way count from the look after the clock was set right, not to the time of the clock that was ahead', async () => {
    const id = scheduleAt(DATE - 3 * HOUR)
    startScheduler()
    vi.setSystemTime(DATE + 10 * DAY - 5 * MINUTE)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(sessions).toHaveLength(1)
    vi.setSystemTime(DATE - 6 * HOUR)
    await vi.advanceTimersByTimeAsync(HOUR + RUN_LIMIT_MS + 2 * MINUTE)
    expect(sessions[0]?.interrupted).toBe(true)
    expect(history(id).some((line) => line.outcome?.kind === 'timed-out')).toBe(true)
  })

  it('failures stamped after now do not count', () => {
    const line = (endedAt: number): ScheduledRun => ({ id: 'x', plannedAt: 0, kind: 'scheduled', startedAt: 0, endedAt, outcome: { kind: 'error', reason: 'x' }, sessionId: null, nodeId: null, worktree: null, branch: null, pr: null })
    expect(failuresInRow([line(3), line(90), line(80)], 0, 10)).toBe(1)
    expect(failuresInRow([line(3), line(2), line(1)], 2, 10)).toBe(1)
  })
})

/**
 * The random sequences of clock faults below: how many, from which seed, and by how much the clock goes wrong. Of the
 * seeds 5000 to 5299 three (5081, 5199, 5201) lose one date: the clock was wrong by three different amounts within hours,
 * and a mark of one of them holds again by the next. In doubt nothing runs (worfy-polish ticket 528).
 */
const SEQUENCES = 12
const FIRST_SEED = 1
const MOVES = [-26 * HOUR, -3 * HOUR, -150 * MINUTE, -HOUR, -20 * MINUTE, 20 * MINUTE, HOUR, 150 * MINUTE, 3 * HOUR, 26 * HOUR]

// worfy-polish ticket 528, round 2: one measure of the jump for all Schedules, in both directions.
describe('ScheduleScheduler: the clock is set anew', () => {
  const DAY = 24 * HOUR
  async function pass(ms: number, end: Record<string, unknown> = {}): Promise<void> {
    for (let left = ms; left > 0; left -= 10 * MINUTE) {
      await vi.advanceTimersByTimeAsync(Math.min(left, 10 * MINUTE))
      for (const session of sessions) if (!session.closed) session.emit(turnEnd(end))
      await vi.advanceTimersByTimeAsync(0)
    }
  }
  const FAILS = { isError: true, error: 'boom', subtype: 'error_during_execution' }
  const datesOf = (id: string): number[] => starts.filter(([schedule]) => schedule === id).map(([, , date]) => date)
  const errors = (id: string): number => history(id).filter((line) => line.outcome?.kind === 'error').length

  it('set back: a date before the next look is caught up for every Schedule, not for the first alone', async () => {
    const one = scheduleAt(DATE - 3 * HOUR, { name: 'one' })
    const two = store.create(fields({ name: 'two' }), { kind: 'form' }).id
    startScheduler()
    vi.setSystemTime(DATE - 3 * HOUR + 10 * DAY)
    await pass(HOUR + 10 * MINUTE)
    vi.setSystemTime(DATE - 20 * MINUTE)
    starts = []
    await pass(3 * HOUR)
    expect(starts).toEqual([[one, 'catch-up', DATE], [two, 'catch-up', DATE]])
  })

  it('set back: a change of another Schedule before the next look loses no date', async () => {
    const id = scheduleAt(DATE - 3 * HOUR)
    const other = store.create(fields({ name: 'other' }), { kind: 'form' }).id
    store.pause(other, { kind: 'user' })
    startScheduler()
    vi.setSystemTime(DATE - 3 * HOUR + 10 * DAY)
    await pass(HOUR + 10 * MINUTE)
    vi.setSystemTime(DATE - 20 * MINUTE)
    starts = []
    await pass(30 * MINUTE)
    store.update(other, { name: 'renamed' })
    await pass(3 * HOUR)
    expect(datesOf(id)).toEqual([DATE])
  })

  it('set back: a mark that cannot be written is moved at the next try, from the same look', async () => {
    const id = scheduleAt(DATE - 3 * HOUR)
    let full = false
    startScheduler(storeFor({
      takeBack: (schedule, until) => {
        if (full) throw new Error('ENOSPC')
        return store.takeBack(schedule, until)
      },
    }))
    vi.setSystemTime(DATE - 3 * HOUR + 10 * DAY)
    await pass(HOUR + 10 * MINUTE)
    vi.setSystemTime(DATE - 20 * MINUTE)
    starts = []
    full = true
    await pass(HOUR)
    expect(starts).toEqual([])
    full = false
    await pass(10 * MINUTE)
    expect(datesOf(id)).toEqual([DATE])
  })

  it.each<[string, () => string]>([
    ['before the Schedule was made', () => scheduleAt(DATE + HOUR)],
    ['of the time of a pause', () => {
      const id = scheduleAt(DATE - 20 * DAY)
      store.pause(id, { kind: 'user' })
      vi.setSystemTime(DATE + HOUR)
      store.resume(id)
      return id
    }],
    ['the Schedule skipped', () => {
      const id = scheduleAt(DATE - HOUR)
      store.putRun(id, { id: '00000000-0000-4000-8000-000000000001', plannedAt: DATE, kind: 'scheduled', startedAt: null, endedAt: DATE, outcome: { kind: 'skipped', reason: 'Limits' }, sessionId: null, nodeId: null, worktree: null, branch: null, pr: null })
      store.markHandled(id, DATE)
      return id
    }],
  ])('worfy starts with a clock that is behind, which is then set right: a date %s does not run', async (_what, make) => {
    for (const behind of [90 * MINUTE, 30 * DAY]) {
      starts = []
      const id = make()
      const before = history(id).length
      const { handledUntil, resumedAt } = store.get(id)
      vi.setSystemTime(DATE - behind)
      startScheduler()
      expect(store.get(id).handledUntil).toBe(DATE - behind)
      await pass(10 * MINUTE)
      vi.setSystemTime(DATE + 90 * MINUTE)
      await pass(2 * HOUR)
      expect([datesOf(id), history(id).length, items]).toEqual([[], before, []])
      expect(store.get(id).handledUntil).toBe(handledUntil)
      expect(store.get(id).resumedAt).toBe(resumedAt)
      await pass(DAY)
      expect(datesOf(id)).toEqual([DATE + DAY])
      scheduler?.stop()
      store.remove(id)
    }
  })

  it('the same over a restart of worfy while the clock is behind', async () => {
    scheduleAt(DATE + HOUR)
    vi.setSystemTime(DATE - 90 * MINUTE)
    startScheduler()
    scheduler?.stop()
    vi.setSystemTime(DATE + 90 * MINUTE)
    startScheduler()
    await pass(2 * HOUR)
    expect(starts).toEqual([])
  })

  it('behind for a while with worfy open: no date before it runs again, and none after it is lost', async () => {
    const id = scheduleAt(DATE - HOUR, { rule: HOURLY })
    startScheduler()
    await pass(4 * HOUR)
    const ran = datesOf(id)
    vi.setSystemTime(Date.now() - 150 * MINUTE)
    await pass(10 * MINUTE)
    vi.setSystemTime(Date.now() + 150 * MINUTE)
    await pass(2 * HOUR)
    expect(ran).toHaveLength(4)
    expect(datesOf(id)).toEqual([...ran, ran[3]! + HOUR, ran[3]! + 2 * HOUR])
    expect(history(id).some((line) => line.outcome?.kind === 'missed')).toBe(false)
  })

  it.each<[string, (id: string) => void]>([
    ['made', () => undefined],
    ['resumed', (id) => {
      store.pause(id, { kind: 'user' })
      store.resume(id)
    }],
    ['given another rule', (id) => void store.update(id, { rule: { ...DAILY, byHour: [7, 15] } })],
  ])('a Schedule %s by a clock that is behind: the dates the clock then jumps over do not run', async (_what, act) => {
    vi.setSystemTime(DATE - 3 * HOUR)
    startScheduler()
    await pass(10 * MINUTE)
    const id = store.create(fields(), { kind: 'form' }).id
    act(id)
    await pass(10 * MINUTE)
    vi.setSystemTime(DATE + HOUR)
    await pass(HOUR)
    expect(starts).toEqual([])
    expect(store.get(id).handledUntil).toBeGreaterThan(DATE)
  })

  // The click is the first change of a Schedule since the clock was set right: it brings the look.
  it.each<[string, (id: string) => string]>([
    ['made', () => store.create(fields(), { kind: 'form' }).id],
    ['resumed', (id) => store.resume(id).id],
    ['given another rule', (id) => store.update(id, { rule: ONCE }).id],
    ['accepted anew', (id) => store.accept(id, fields(), { kind: 'form' }).id],
  ])('a Schedule %s after the clock was set right and before the next look: its next date runs', async (what, act) => {
    const before = scheduleAt(DATE - 5 * HOUR)
    if (what === 'resumed') store.pause(before, { kind: 'user' })
    if (what === 'made') store.remove(before)
    // It is DATE - 1 hour, and the clock is 3 hours behind.
    vi.setSystemTime(DATE - 4 * HOUR)
    startScheduler()
    await pass(10 * MINUTE)
    vi.setSystemTime(DATE - 50 * MINUTE)
    await vi.advanceTimersByTimeAsync(20 * MINUTE)
    const id = act(before)
    expect(store.get(id).handledUntil).toBe(DATE - 30 * MINUTE)
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(store.get(id).handledUntil).toBe(DATE - 30 * MINUTE)
    await pass(HOUR)
    expect(starts).toEqual([[id, 'scheduled', DATE]])
  })

  it('a click by the clock that was right does not move when the clock comes back to it', async () => {
    const other = scheduleAt(DATE - 5 * HOUR, { name: 'other', projectId: PAUSED_PROJECT })
    vi.setSystemTime(DATE - 2 * HOUR)
    startScheduler()
    await pass(HOUR)
    const id = store.create(fields(), { kind: 'form' }).id
    await pass(50 * MINUTE)
    vi.setSystemTime(DATE - 50 * MINUTE)
    store.update(other, { name: 'renamed' })
    await pass(10 * MINUTE)
    // 40 minutes back and 90 ahead: the click lies at DATE - 10 minutes by this clock, not at DATE + 30.
    vi.setSystemTime(DATE + 50 * MINUTE)
    await pass(HOUR)
    expect(datesOf(id)).toEqual([DATE])
  })

  it('a click by the clock that was behind moves once, though the mark of another Schedule cannot be written for a while', async () => {
    const stuck = scheduleAt(DATE + HOUR, { name: 'stuck' })
    vi.setSystemTime(DATE - 5 * HOUR)
    let full = true
    startScheduler(storeFor({
      moveOn: (schedule, until) => {
        if (full && schedule === stuck) throw new Error('ENOSPC')
        return store.moveOn(schedule, until)
      },
    }))
    const id = store.create(fields(), { kind: 'form' }).id
    await pass(3 * HOUR + 30 * MINUTE)
    // Behind by 3 hours: DATE + 90 minutes, and the click was at DATE - 2 hours.
    vi.setSystemTime(DATE + 90 * MINUTE)
    await pass(3 * HOUR)
    expect(store.get(id).handledUntil).toBe(DATE)
    full = false
    await pass(10 * MINUTE)
    expect(store.get(stuck).handledUntil).toBe(DATE + HOUR)
    expect(datesOf(stuck)).toEqual([])
  })

  it('a click whose mark cannot be moved at once is moved at the next try, by the same jump', async () => {
    vi.setSystemTime(DATE - 3 * HOUR)
    let full = true
    startScheduler(storeFor({
      moveOn: (schedule, until) => {
        if (full) throw new Error('ENOSPC')
        return store.moveOn(schedule, until)
      },
    }))
    const id = store.create(fields(), { kind: 'form' }).id
    await pass(10 * MINUTE)
    vi.setSystemTime(DATE + HOUR)
    await pass(2 * HOUR)
    full = false
    await pass(10 * MINUTE)
    expect(store.get(id).handledUntil).toBe(DATE + 50 * MINUTE)
    expect(starts).toEqual([])
  })

  it('a mark kept from a clock ten days ahead does not hide the one of a clock that is behind after it', async () => {
    vi.setSystemTime(DATE - 3 * HOUR)
    startScheduler()
    const id = store.create(fields({ projectId: PAUSED_PROJECT }), { kind: 'form' }).id
    vi.setSystemTime(DATE - 3 * HOUR + 10 * DAY)
    await pass(HOUR)
    vi.setSystemTime(DATE - 2 * HOUR)
    await pass(4 * HOUR)
    const skipped = history(id).filter((line) => line.plannedAt === DATE)
    expect(skipped).toHaveLength(1)
    scheduler?.stop()
    vi.setSystemTime(DATE - 2 * HOUR)
    startScheduler()
    await pass(10 * MINUTE)
    vi.setSystemTime(DATE + 3 * HOUR)
    await pass(2 * HOUR)
    expect(history(id).filter((line) => line.plannedAt === DATE)).toEqual(skipped)
  })

  it('a date the clock jumps over is caught up for a Schedule that waited for it before', async () => {
    const id = scheduleAt(DATE - 4 * HOUR)
    vi.setSystemTime(DATE - 3 * HOUR)
    startScheduler()
    await pass(10 * MINUTE)
    vi.setSystemTime(DATE + 2 * HOUR)
    await pass(HOUR)
    expect(starts).toEqual([[id, 'catch-up', DATE]])
  })

  it('on waking a jump ahead moves no mark of a click: the date slept through is caught up, though the steady clock stood', async () => {
    startScheduler()
    const id = scheduleAt(DATE - HOUR)
    scheduler?.suspend()
    vi.setSystemTime(DATE + HOUR)
    scheduler?.resume()
    await pass(10 * MINUTE)
    expect(starts).toEqual([[id, 'catch-up', DATE]])
  })

  it('a date only skipped, or run by hand, by a clock that was ahead runs at its time', async () => {
    const skipped = scheduleAt(DATE - 3 * HOUR, { projectId: PAUSED_PROJECT })
    const byHand = store.create(fields({ name: 'by hand' }), { kind: 'form' }).id
    startScheduler()
    vi.setSystemTime(DATE - 5 * MINUTE)
    await pass(HOUR)
    expect(history(skipped)).toHaveLength(1)
    // What a click at the very moment of the date leaves: a line with no date of the rule.
    const line = history(byHand)[0]!
    store.putRun(byHand, { ...line, kind: 'run now' })
    vi.setSystemTime(DATE - 2 * HOUR)
    starts = []
    await pass(4 * HOUR)
    expect(history(skipped).map(({ plannedAt }) => plannedAt)).toEqual([DATE, DATE])
    expect(datesOf(byHand)).toEqual([DATE])
  })

  it('a Resume by a clock that was ahead starts the count anew also once the clock is right', async () => {
    const id = scheduleAt(DATE - 4 * DAY)
    startScheduler()
    await pass(3 * DAY + 10 * MINUTE, FAILS)
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
    const real = Date.now()
    vi.setSystemTime(real + 10 * DAY)
    store.resume(id)
    await pass(10 * MINUTE)
    vi.setSystemTime(real + 10 * MINUTE)
    await pass(2 * DAY, FAILS)
    expect(errors(id)).toBe(5)
    expect(store.get(id).paused).toBeNull()
    await pass(DAY, FAILS)
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
  })

  it('failures by a clock that was ahead do not add to one by the right clock', async () => {
    const id = scheduleAt(DATE - 3 * HOUR)
    startScheduler()
    vi.setSystemTime(DATE + 10 * DAY - HOUR)
    await pass(26 * HOUR, FAILS)
    expect(errors(id)).toBe(2)
    vi.setSystemTime(DATE - HOUR)
    await pass(2 * HOUR, FAILS)
    expect(errors(id)).toBe(3)
    expect(store.get(id).paused).toBeNull()
  })

  it('a Schedule made by a clock that was ahead, after the last look: a date before that does not run once the clock is right', async () => {
    const ahead = 10 * DAY
    scheduleAt(DATE - 3 * HOUR, { name: 'other', rule: HOURLY })
    vi.setSystemTime(DATE + ahead - 25 * MINUTE)
    startScheduler()
    await pass(35 * MINUTE)
    const id = store.create(fields(), { kind: 'form' }).id
    await pass(5 * MINUTE)
    vi.setSystemTime(DATE + 15 * MINUTE)
    await pass(2 * HOUR)
    expect(datesOf(id)).toEqual([])
  })

  it('set right, but the former mark cannot be written: nothing runs until it is', async () => {
    const id = scheduleAt(DATE + HOUR)
    vi.setSystemTime(DATE - 90 * MINUTE)
    let full = true
    startScheduler(storeFor({
      moveOn: (schedule, until) => {
        if (full) throw new Error('ENOSPC')
        return store.moveOn(schedule, until)
      },
    }))
    await pass(10 * MINUTE)
    vi.setSystemTime(DATE + 90 * MINUTE)
    await pass(2 * HOUR)
    full = false
    await pass(10 * MINUTE)
    expect(starts).toEqual([])
    expect(store.get(id).handledUntil).toBe(DATE + HOUR)
  })

  it('set back twice before it is right: the first mark holds again', async () => {
    const id = scheduleAt(DATE + HOUR)
    vi.setSystemTime(DATE - 90 * MINUTE)
    startScheduler()
    await pass(10 * MINUTE)
    vi.setSystemTime(DATE - 4 * HOUR)
    await pass(HOUR)
    vi.setSystemTime(DATE + 90 * MINUTE)
    await pass(2 * HOUR)
    expect(starts).toEqual([])
    expect(store.get(id).handledUntil).toBe(DATE + HOUR)
  })

  it.each<[string, (id: string) => void]>([
    ['resumed', (id) => {
      store.pause(id, { kind: 'user' })
      store.resume(id)
    }],
    ['given another rule', (id) => void store.update(id, { rule: { ...DAILY, byHour: [7, 15] } })],
    ['accepted anew', (id) => void store.accept(id, fields(), { kind: 'form' })],
  ])('a Schedule taken back and then %s: the click counts, not the former mark', async (_what, act) => {
    const id = scheduleAt(DATE - 20 * MINUTE)
    // It is DATE - 10 minutes, and the clock is 3 hours behind.
    vi.setSystemTime(DATE - 10 * MINUTE - 3 * HOUR)
    startScheduler()
    await pass(20 * MINUTE)
    act(id)
    await pass(10 * MINUTE)
    vi.setSystemTime(DATE + 20 * MINUTE)
    await pass(HOUR)
    expect(starts).toEqual([])
  })

  // worfy-polish ticket 570, item 1: what ran by the clock that was behind is not run once more for the time it ran in.
  it.each([
    ['3 hours, one date', 180, 70, [10]],
    ['3 hours, five dates', 180, 5 * 60 + 10, [10, 11, 12, 13, 14]],
    ['1 hour, two dates', 60, 2 * 60 + 10, [10, 11]],
    ['2 hours and a half, one date', 150, 45, [10]],
    ['20 minutes, one date', 20, 40, [10]],
  ])('an hourly Schedule made by a clock behind by %s: no catch-up after the correction, and the next date runs', async (_what, behind, minutes, ran) => {
    const hour = (n: number): number => Date.parse('2026-12-04T00:00:00Z') + n * HOUR
    vi.setSystemTime(hour(9))
    startScheduler()
    await pass(30 * MINUTE)
    const id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
    await pass(minutes * MINUTE)
    expect(datesOf(id)).toEqual(ran.map(hour))
    const right = Date.now() + behind * MINUTE
    vi.setSystemTime(right)
    store.update(id, { name: 'renamed' })
    await pass(MINUTE)
    expect([datesOf(id), history(id).length]).toEqual([ran.map(hour), ran.length])
    const next = store.nextOf(store.get(id))!
    expect(next - right).toBeLessThanOrEqual(HOUR)
    await pass(next - Date.now() + 10 * MINUTE)
    expect(datesOf(id)).toEqual([...ran.map(hour), next])
  })

  it('a clock behind that is set right in two steps, or further back first: no date before the Schedule was made runs', async () => {
    const hour = (n: number): number => Date.parse('2026-12-04T00:00:00Z') + n * HOUR
    for (const steps of [[60, 180], [-60, 180]]) {
      starts = []
      // It is 12:58, and the clock is 3 hours behind.
      vi.setSystemTime(hour(9))
      startScheduler()
      await pass(50 * MINUTE)
      const id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
      await pass(2 * MINUTE)
      for (const step of steps) {
        const wrong = Date.now() - hour(9) - 52 * MINUTE
        vi.setSystemTime(hour(9) + 52 * MINUTE + step * MINUTE + (step === 180 ? wrong - (steps[0]! * MINUTE) : 0))
        store.update(id, { name: `at ${step}` })
        await pass(2 * MINUTE)
      }
      expect(Date.now()).toBe(hour(12) + 56 * MINUTE)
      expect([datesOf(id), history(id)]).toEqual([[], []])
      await pass(10 * MINUTE)
      expect(datesOf(id)).toEqual([hour(13)])
      scheduler?.stop()
      store.remove(id)
    }
  })

  it('an hourly Schedule made by a clock behind that is set right in two steps after its first run: no catch-up either', async () => {
    const hour = (n: number): number => Date.parse('2026-12-04T00:00:00Z') + n * HOUR
    vi.setSystemTime(hour(9))
    startScheduler()
    await pass(30 * MINUTE)
    const id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
    await pass(50 * MINUTE)
    for (const name of ['one', 'two']) {
      vi.setSystemTime(Date.now() + 90 * MINUTE)
      store.update(id, { name })
      await pass(5 * MINUTE)
    }
    expect(Date.now()).toBe(hour(13) + 30 * MINUTE)
    expect(datesOf(id)).toEqual([hour(10)])
    await pass(HOUR)
    expect(datesOf(id)).toEqual([hour(10), hour(14)])
  })

  // The review of worfy-polish ticket 570: the runs by the clock ahead stand for the dates that passed meanwhile.
  it.each([['created', 3], ['created', 26], ['resumed', 3]])('an hourly Schedule %s right before the clock jumps %i hours ahead, for four hours: no catch-up and no «Missed» once it is right', async (how, ahead) => {
    const hour = (n: number): number => Date.parse('2026-12-04T00:00:00Z') + n * HOUR
    quickRuns = true
    vi.setSystemTime(hour(10) + 5 * MINUTE)
    const earlier = store.create(fields({ name: 'earlier', rule: HOURLY }), { kind: 'form' }).id
    startScheduler()
    await pass(5 * MINUTE)
    let id = earlier
    if (how === 'created') id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
    else {
      store.pause(id, { kind: 'user' })
      store.resume(id)
    }
    await pass(5 * MINUTE)
    vi.setSystemTime(Date.now() + ahead * HOUR)
    await pass(4 * HOUR)
    const before = datesOf(id)
    expect(before).toHaveLength(4)
    vi.setSystemTime(Date.now() - ahead * HOUR)
    store.update(id, { name: 'right' })
    await pass(30 * MINUTE)
    expect(Date.now()).toBe(hour(14) + 45 * MINUTE)
    expect(datesOf(id)).toEqual(before)
    expect(history(id).filter((line) => line.outcome?.kind === 'missed')).toEqual([])
    await pass(HOUR)
    // Three hours ahead 15:00 ran already.
    expect(datesOf(id).slice(4)).toEqual(ahead === 3 ? [] : [hour(15)])
    await pass(5 * HOUR)
    expect(datesOf(id).slice(-3)).toEqual([hour(18), hour(19), hour(20)])
  })

  it('a late run by a clock ahead stands for the time it went at, not for its date: no catch-up of the hour it went in', async () => {
    const hour = (n: number): number => Date.parse('2026-12-04T00:00:00Z') + n * HOUR
    quickRuns = true
    vi.setSystemTime(hour(6) + 23 * MINUTE)
    startScheduler()
    const id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
    await pass(50 * MINUTE)
    // It is 07:13, and the clock says 09:43. The timer comes at 08:00, half an hour after the date of 10:00.
    vi.setSystemTime(Date.now() + 150 * MINUTE)
    await pass(50 * MINUTE)
    expect(starts).toEqual([[id, 'scheduled', hour(7)], [id, 'catch-up', hour(10)]])
    vi.setSystemTime(Date.now() - 150 * MINUTE)
    await pass(HOUR)
    expect(datesOf(id)).toEqual([hour(7), hour(10), hour(9)])
  })

  it('a date that waits its turn as the clock ahead is set back stands for the one that passed meanwhile: no catch-up of that', async () => {
    const hour = (n: number): number => Date.parse('2026-12-04T00:00:00Z') + n * HOUR
    vi.setSystemTime(hour(9) + 5 * MINUTE)
    const slow = store.create(fields({ name: 'slow', rule: HOURLY }), { kind: 'form' }).id
    startScheduler()
    let open!: () => void
    startGate = new Promise((done) => (open = done))
    await vi.advanceTimersByTimeAsync(HOUR)
    const id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    vi.setSystemTime(Date.now() + 3 * HOUR)
    await vi.advanceTimersByTimeAsync(HOUR)
    // It is 11:10, and the clock says 14:10: the date of 14:00 waits for the run of the other Schedule, with no line yet.
    expect(starts).toEqual([[slow, 'scheduled', hour(10)]])
    vi.setSystemTime(Date.now() - 3 * HOUR)
    store.update(id, { name: 'right' })
    startGate = null
    open()
    await pass(30 * MINUTE)
    expect(datesOf(id)).toEqual([hour(14)])
    await pass(HOUR)
    expect(datesOf(id)).toEqual([hour(14), hour(12)])
  })

  it('a run of an earlier clock, a day ahead, stands for nothing of a later jump: the date skipped by it still comes', async () => {
    const hour = (n: number): number => Date.parse('2026-12-04T00:00:00Z') + n * HOUR
    quickRuns = true
    vi.setSystemTime(hour(9) + 5 * MINUTE)
    startScheduler()
    const id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
    const move = (by: number): void => {
      vi.setSystemTime(Date.now() + by)
      store.update(id, { name: `at ${Date.now()}` })
    }
    move(26 * HOUR)
    await pass(HOUR)
    move(-26 * HOUR)
    await pass(30 * MINUTE)
    store.pause(id, { kind: 'user' })
    store.resume(id)
    await pass(10 * MINUTE)
    const before = datesOf(id)
    // It is 10:45, and the clock says 13:15. No date of it comes before 11:30.
    move(150 * MINUTE)
    await pass(20 * MINUTE)
    move(0)
    await pass(5 * MINUTE)
    expect(datesOf(id)).toEqual(before)
    move(-150 * MINUTE)
    await pass(MINUTE)
    expect(Date.now()).toBe(hour(11) + 11 * MINUTE)
    expect(datesOf(id)).toEqual([...before, hour(11)])
  })

  it('a click by a clock that jumped ahead by mistake: once it is set back, no date before the click runs', async () => {
    const hour = (n: number): number => Date.parse('2026-12-04T00:00:00Z') + n * HOUR
    vi.setSystemTime(hour(9))
    startScheduler()
    await pass(5 * MINUTE)
    const id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
    await pass(5 * MINUTE)
    vi.setSystemTime(Date.now() + 3 * HOUR)
    store.update(id, { name: 'ahead' })
    await pass(HOUR)
    store.pause(id, { kind: 'user' })
    store.resume(id)
    await pass(5 * MINUTE)
    vi.setSystemTime(Date.now() - 3 * HOUR)
    store.update(id, { name: 'right' })
    await pass(10 * MINUTE)
    expect(Date.now()).toBe(hour(10) + 25 * MINUTE)
    expect(datesOf(id)).toEqual([hour(13)])
    await pass(HOUR)
    expect(datesOf(id)).toEqual([hour(13), hour(11)])
  })

  it.each<[string, (id: string) => void, number[]]>([
    ['the date that was only Skipped by it comes at its time', () => undefined, [DATE]],
    ['no date runs from before a click since', (id) => void store.update(id, { rule: { ...DAILY, byHour: [7, 15] } }), []],
  ])('a clock half an hour ahead that is set back, seen only past the date: %s', async (_what, act, ran) => {
    vi.setSystemTime(DATE - 10 * MINUTE)
    startScheduler()
    const id = store.create(fields({ projectId: PAUSED_PROJECT }), { kind: 'form' }).id
    await pass(15 * MINUTE)
    expect(history(id)).toHaveLength(1)
    // It is DATE - 25 minutes. No look comes by the timer until DATE + 10 minutes.
    vi.setSystemTime(DATE - 25 * MINUTE)
    onPause = false
    await pass(35 * MINUTE)
    act(id)
    store.update(id, { name: 'renamed' })
    await pass(10 * MINUTE)
    expect(datesOf(id)).toEqual(ran)
  })

  it('another rule by a clock behind leaves the failures before it in the count (worfy-polish ticket 570)', async () => {
    const id = scheduleAt(DATE - 3 * DAY)
    startScheduler()
    await pass(2 * DAY + 10 * MINUTE, FAILS)
    expect(store.get(id).paused).toBeNull()
    const real = Date.now()
    vi.setSystemTime(real - 5 * HOUR)
    store.update(id, { rule: { ...DAILY, interval: 1, byMinute: 41 } })
    await pass(10 * MINUTE)
    vi.setSystemTime(real + 10 * MINUTE)
    await pass(DAY, FAILS)
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
  })

  it('half a day of runs by a clock ahead does not push out the mark of before it: what was Missed is not Missed once more', async () => {
    const hour = (n: number): number => Date.parse('2026-12-04T00:00:00Z') + n * HOUR
    quickRuns = true
    vi.setSystemTime(hour(5) + MINUTE)
    const id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
    const missed = (): [number, number][] => history(id).flatMap(({ plannedAt, outcome }) => (outcome?.kind === 'missed' ? [[plannedAt, outcome.count]] : []))
    vi.setSystemTime(hour(9) + 10 * MINUTE)
    startScheduler()
    await pass(5 * MINUTE)
    expect(missed()).toEqual([[hour(6), 3]])
    vi.setSystemTime(Date.now() + 3 * DAY)
    store.update(id, { name: 'ahead' })
    await pass(12 * HOUR)
    vi.setSystemTime(hour(5) + 30 * MINUTE)
    store.update(id, { name: 'behind' })
    await pass(10 * MINUTE)
    vi.setSystemTime(hour(21) + 30 * MINUTE)
    store.update(id, { name: 'right' })
    await pass(10 * MINUTE)
    expect(missed().filter(([date]) => date < hour(10))).toEqual([[hour(6), 3]])
    expect(datesOf(id).slice(-1)).toEqual([hour(21)])
  })

  it('a clock that jumps ahead by mistake, and is set back: a date the Schedule skipped by it runs, and none runs twice', async () => {
    vi.setSystemTime(DATE - 2 * HOUR)
    startScheduler()
    const daily = store.create(fields(), { kind: 'form' }).id
    const hourly = store.create(fields({ name: 'hourly', rule: HOURLY }), { kind: 'form' }).id
    await pass(110 * MINUTE)
    const before = datesOf(hourly)
    expect(before).toHaveLength(2)
    vi.setSystemTime(DATE - 10 * MINUTE + 3 * HOUR)
    store.update(daily, { name: 'renamed' })
    await pass(50 * MINUTE)
    expect(datesOf(daily)).toEqual([])
    vi.setSystemTime(DATE + 40 * MINUTE)
    store.update(daily, { name: 'renamed again' })
    await pass(10 * MINUTE)
    expect(starts.filter(([id]) => id === daily)).toEqual([[daily, 'catch-up', DATE]])
    await pass(5 * HOUR)
    const dates = datesOf(hourly)
    expect(new Set(dates).size).toBe(dates.length)
    expect(datesOf(daily)).toEqual([DATE])
  })

  it('a small correction after the large one takes nothing back but what lies between them', async () => {
    vi.setSystemTime(DATE - 5 * HOUR)
    startScheduler()
    const id = store.create(fields(), { kind: 'form' }).id
    await pass(10 * MINUTE)
    // The click was at DATE + 5 minutes by this clock, and is at DATE + 2 by the next one.
    vi.setSystemTime(DATE + 15 * MINUTE)
    store.update(id, { name: 'renamed' })
    await pass(10 * MINUTE)
    vi.setSystemTime(DATE + 22 * MINUTE)
    store.update(id, { name: 'renamed again' })
    await pass(HOUR)
    expect(starts).toEqual([])
    // At DATE - 1 minute by this one: the date is after the click.
    vi.setSystemTime(Date.now() - 3 * MINUTE)
    store.update(id, { name: 'daily' })
    await pass(10 * MINUTE)
    expect(datesOf(id)).toEqual([DATE])
  })

  it('a Resume by a clock that was behind starts the count anew also once the clock is right', async () => {
    const id = scheduleAt(DATE - 4 * DAY)
    startScheduler()
    await pass(3 * DAY + 10 * MINUTE, FAILS)
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
    const real = Date.now()
    vi.setSystemTime(real - 5 * HOUR)
    store.resume(id)
    await pass(10 * MINUTE)
    vi.setSystemTime(real + 10 * MINUTE)
    await pass(2 * DAY, FAILS)
    expect(store.get(id).paused).toBeNull()
    await pass(DAY, FAILS)
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
  })

  // worfy-polish ticket 570, item 2.
  it.each<[string, boolean]>([
    ['worfy open', false],
    ['worfy started anew at each step', true],
  ])('ahead, then behind, then right: a date the Schedule had Missed or skipped before does not run, %s', async (_what, restarts) => {
    const move = (to: number): void => {
      if (restarts) scheduler?.stop()
      vi.setSystemTime(to)
      if (restarts) startScheduler()
      else store.update(other, { name: `at ${to}` })
    }
    const other = scheduleAt(DATE - 9 * HOUR, { name: 'other', projectId: PAUSED_PROJECT })
    // The last date before was the day before: it was Missed.
    const missed = store.create(fields({ name: 'missed' }), { kind: 'form' }).id
    const skipped = store.create(fields({ name: 'skipped', projectId: PAUSED_PROJECT }), { kind: 'form' }).id
    vi.setSystemTime(DATE + 7 * HOUR)
    startScheduler()
    await pass(10 * MINUTE)
    expect(history(missed).map((line) => line.outcome?.kind)).toEqual(['missed'])
    expect(history(skipped)).toHaveLength(1)
    move(DATE + 3 * DAY)
    await pass(2 * HOUR)
    starts = []
    move(DATE - 2 * HOUR)
    await pass(10 * MINUTE)
    const lines = [missed, skipped].map((id) => history(id).filter((line) => line.plannedAt === DATE))
    move(DATE + 9 * HOUR + 30 * MINUTE)
    await pass(2 * HOUR)
    expect(starts).toEqual([])
    expect([missed, skipped].map((id) => history(id).filter((line) => line.plannedAt === DATE))).toEqual(lines)
    await pass(DAY)
    expect(datesOf(missed)).toEqual([DATE + DAY])
  })

  // worfy-polish tickets 528 and 570: whatever the clock went through, once it is right the dates run as if it had always been.
  it.each(Array.from({ length: SEQUENCES }, (_, at) => FIRST_SEED + at))('random moves of the clock, clicks, sleeps and restarts, seed %i', async (seed) => {
    let state = seed * 2_654_435_761
    const random = (): number => {
      state = (Math.imul(state ^ (state >>> 15), 1 | state) + 0x6d2b79f5) | 0
      return ((state ^ (state >>> 14)) >>> 0) / 4_294_967_296
    }
    const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)]!
    const told: string[] = []
    /** The time as it is; the clock of the Machine is `wrong` away from it. */
    const origin = DATE - performance.now()
    const real = (): number => origin + performance.now() + slept
    let wrong = 0
    /** When each run started, in the order of `starts`. */
    const ranAt: number[] = []
    const go = async (minutes: number): Promise<void> => {
      for (let left = minutes; left > 0; left -= 10) {
        await pass(Math.min(left, 10) * MINUTE)
        while (ranAt.length < starts.length) ranAt.push(real())
        // What a clock that is right has dealt with is dealt with for good.
        if (wrong === 0 && real() - movedAt > HOUR) dealt = Math.max(dealt, store.get(id).handledUntil)
      }
    }
    /** When the clock was last moved: the scheduler looks within the hour. */
    let movedAt = 0
    let dealt = 0
    let clicked = { at: 0, wrong: 0, sameStart: true }
    /** Whether a start of worfy met a clock it could not know. */
    let blind = false
    const click = (): void => {
      clicked = { at: real(), wrong, sameStart: true }
      dealt = 0
      blind = false
    }
    quickRuns = true
    vi.setSystemTime(DATE)
    const other = store.create(fields({ name: 'other', projectId: PAUSED_PROJECT }), { kind: 'form' }).id
    if (random() < 0.5) {
      wrong = pick(MOVES)
      vi.setSystemTime(real() + wrong)
    }
    startScheduler()
    await pass(pick([0, 10, 70]) * MINUTE)
    const id = store.create(fields({ rule: HOURLY }), { kind: 'form' }).id
    click()
    await go(pick([0, 10, 50, 130]))
    for (let step = 0; step < 6; step += 1) {
      const what = pick(['move', 'move', 'move', 'click', 'sleep', 'restart'] as const)
      const moved = what === 'click' ? wrong : pick([...MOVES, 0, 0])
      told.push(`${what} ${moved / MINUTE} at ${new Date(real()).toISOString()}`)
      const set = (): void => {
        if (wrong !== moved) movedAt = real()
        wrong = moved
        vi.setSystemTime(real() + wrong)
      }
      if (what === 'click') {
        store.pause(id, { kind: 'user' })
        store.resume(id)
        click()
      } else if (what === 'sleep') {
        scheduler?.suspend()
        slept += pick([20, 90, 400]) * MINUTE
        set()
        scheduler?.resume()
      } else if (what === 'restart') {
        scheduler?.stop()
        if (wrong !== 0 || moved !== 0) blind = true
        clicked.sameStart = false
        slept += pick([0, 90]) * MINUTE
        set()
        startScheduler()
      } else {
        set()
        if (random() < 0.5) store.update(other, { name: `step ${step}` })
      }
      await go(pick([10, 50, 130, 250]))
    }
    const right = real()
    const dealtBefore = dealt
    wrong = 0
    vi.setSystemTime(real())
    await go(26 * 60)
    const dates = datesOf(id)
    const hours = (after: number, until: number): number[] => {
      const list: number[] = []
      for (let at = Math.floor(after / HOUR) * HOUR + HOUR; at <= until; at += HOUR) list.push(at)
      return list
    }
    const since = starts.flatMap(([, , date], at) => (ranAt[at]! > right ? [date] : []))
    const lines = history(id)
    const missed = new Set(lines.flatMap(({ plannedAt, outcome }) => {
      const list = [plannedAt]
      for (let at = plannedAt + HOUR; outcome?.kind === 'missed' && list.length < outcome.count; at += HOUR) if (!dates.includes(at)) list.push(at)
      return list
    }))
    const said = told.join('\n')
    expect(dates.filter((date, at) => dates.indexOf(date) !== at), said).toEqual([])
    expect(hours(right + 70 * MINUTE, real() - 10 * MINUTE).filter((date) => !dates.includes(date)), said).toEqual([])
    if (clicked.sameStart || clicked.wrong === 0) expect(since.filter((date) => date <= clicked.at), said).toEqual([])
    expect(since.filter((date) => date <= dealtBefore), said).toEqual([])
    if (clicked.wrong === 0 && !blind) expect(hours(clicked.at, right).filter((date) => !dates.includes(date) && !missed.has(date) && !ranAt.some((at) => at >= date && at < date + HOUR)), said).toEqual([])
  })

  it('a correction of half a minute right after a date brings it no second line', async () => {
    const id = scheduleAt(DATE - HOUR, { projectId: PAUSED_PROJECT })
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(history(id)).toHaveLength(1)
    vi.setSystemTime(DATE - 30_000)
    store.update(id, { name: 'renamed' })
    await pass(HOUR)
    expect(history(id)).toHaveLength(1)
  })

  it('a small correction of the clock moves nothing', async () => {
    scheduleAt(DATE - HOUR)
    const back = vi.spyOn(store, 'takeBack')
    startScheduler()
    await pass(HOUR)
    vi.setSystemTime(Date.now() - 30_000)
    await pass(HOUR)
    expect(back).not.toHaveBeenCalled()
    expect(starts).toHaveLength(1)
  })
})

describe('ScheduleScheduler: worfy was closed, the Mac slept', () => {
  it('worfy closed for 3 hours over an hourly rule: one catch-up for the latest date and «Missed (2)», no item, no notification', async () => {
    const closedAt = Date.parse('2026-12-04T06:30:00Z')
    const id = scheduleAt(closedAt, { rule: HOURLY })
    vi.setSystemTime(closedAt + 3 * HOUR)
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    const latest = Date.parse('2026-12-04T09:00:00Z')
    expect(starts).toEqual([[id, 'catch-up', latest]])
    const [catchUp, missed] = history(id)
    expect(catchUp).toMatchObject({ kind: 'catch-up', plannedAt: latest, outcome: null })
    expect(missed).toMatchObject({ plannedAt: Date.parse('2026-12-04T07:00:00Z'), startedAt: null, outcome: { kind: 'missed', reason: 'worfy closed', count: 2 } })
    expect(items).toEqual([])
    expect(notes).toEqual([])
  })

  it('the latest date 3 hours ago, the only one: one catch-up, no Missed line', async () => {
    const id = scheduleAt(DATE - MINUTE)
    vi.setSystemTime(DATE + 3 * HOUR)
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(starts).toEqual([[id, 'catch-up', DATE]])
    expect(history(id)).toHaveLength(1)
  })

  it('the latest date 8 hours ago: «Missed (1)» and an Attention item, no run and no notification', async () => {
    const id = scheduleAt(DATE - MINUTE)
    vi.setSystemTime(DATE + 8 * HOUR)
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(starts).toEqual([])
    const [missed] = history(id)
    expect(missed).toMatchObject({ plannedAt: DATE, outcome: { kind: 'missed', reason: 'worfy closed', count: 1 } })
    expect(items).toEqual([expect.objectContaining({ scheduleId: id, projectId: PROJECT, kind: 'missed', text: 'nightly-audit: Missed 1 run in demo', revision: missed?.id })])
    expect(notes).toEqual([])
    // Dealt with: a restart does not count it again.
    scheduler?.stop()
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)).toHaveLength(1)
  })

  it('exactly 6 hours is still a catch-up; a minute more is Missed', async () => {
    const id = scheduleAt(DATE - MINUTE)
    vi.setSystemTime(DATE + CATCH_UP_MS)
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(starts).toEqual([[id, 'catch-up', DATE]])
    scheduler?.stop()
    const late = scheduleAt(DATE - MINUTE, { name: 'late' })
    vi.setSystemTime(DATE + CATCH_UP_MS + MINUTE)
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(starts.filter(([scheduleId]) => scheduleId === late)).toEqual([])
    expect(history(late)[0]?.outcome).toEqual({ kind: 'missed', reason: 'worfy closed', count: 1 })
  })

  it('while the Mac sleeps no run starts; on waking the slept dates are a catch-up and «Missed (N−1)», for «Mac asleep»', async () => {
    const id = scheduleAt(Date.parse('2026-12-04T06:30:00Z'), { rule: HOURLY })
    startScheduler()
    scheduler?.suspend()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    expect(starts).toEqual([])
    scheduler?.resume()
    await vi.advanceTimersByTimeAsync(0)
    expect(starts).toEqual([[id, 'catch-up', Date.parse('2026-12-04T09:00:00Z')]])
    expect(history(id)[1]?.outcome).toEqual({ kind: 'missed', reason: 'Mac asleep', count: 2 })
  })

  it('a timer that comes long after its date (a sleep without the event) is a catch-up, not a run on time', async () => {
    const id = scheduleAt(DATE - HOUR)
    startScheduler()
    // Both clocks went on in the sleep, and the timer fires late.
    vi.setSystemTime(DATE + HOUR)
    slept += 2 * HOUR
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(starts).toEqual([[id, 'catch-up', DATE]])
  })

  it('a line a restart cut off ends Interrupted, with a notification', async () => {
    const id = scheduleAt(DATE + HOUR)
    store.putRun(id, { id: '00000000-0000-4000-8000-000000000001', plannedAt: DATE, kind: 'scheduled', startedAt: DATE, endedAt: null, outcome: null, sessionId: 'session-old', nodeId: 'node-old', worktree: '/w', branch: 'schedule/x', pr: null })
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)[0]?.outcome).toEqual({ kind: 'interrupted' })
    expect(notes).toEqual([{ title: 'nightly-audit', body: INTERRUPTED_BODY, sessionId: 'session-old', root: `/projects/${PROJECT}` }])
    // No second run of that date, and its worktree stays as it was.
    expect(starts).toEqual([])
    expect(history(id)).toHaveLength(1)
    expect(history(id)[0]).toMatchObject({ worktree: '/w', branch: 'schedule/x' })
  })

  it('a write of the date that fails is tried again after RETRY_MS, not at once', async () => {
    scheduleAt(DATE - MINUTE)
    vi.setSystemTime(DATE + HOUR)
    const timers = vi.spyOn(globalThis, 'setTimeout')
    startScheduler(
      storeFor({
        markHandled: () => {
          throw new Error('no space left')
        },
      }),
    )
    expect(timers.mock.calls.at(-1)?.[1]).toBe(RETRY_MS)
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(timers.mock.calls.at(-1)?.[1]).toBe(RETRY_MS)
    expect(starts).toEqual([])
  })

  it('a history that cannot be read once its date is found due: the date is not lost, its line is written at the next try (audit-2026-12-21 ticket 22)', async () => {
    const id = scheduleAt(DATE - HOUR)
    store.update(id, { prompt: 'Audit the modules again.' })
    let broken = true
    startScheduler(
      storeFor({
        history: (scheduleId) => {
          if (broken) throw new Error('the disk is away')
          return store.history(scheduleId)
        },
      }),
    )
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(history(id)).toEqual([])
    expect(store.get(id).handledUntil).toBeLessThan(DATE)
    broken = false
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(history(id)).toHaveLength(1)
    expect(history(id)[0]).toMatchObject({ plannedAt: DATE, outcome: { kind: 'skipped', reason: 'consent lost' } })
    expect(store.get(id).handledUntil).toBe(DATE)
  })

  it('a «Missed» line that cannot be written leaves its dates due: the line comes at the next try', async () => {
    const id = scheduleAt(DATE - MINUTE)
    vi.setSystemTime(DATE + 8 * HOUR)
    let broken = true
    startScheduler(
      storeFor({
        putRun: (scheduleId, line) => {
          if (broken) throw new Error('no space left')
          store.putRun(scheduleId, line)
        },
      }),
    )
    expect(store.get(id).handledUntil).toBeLessThan(DATE)
    expect(items).toEqual([])
    broken = false
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(history(id).map((line) => line.outcome)).toEqual([expect.objectContaining({ kind: 'missed', count: 1 })])
    expect(items).toHaveLength(1)
    expect(store.get(id).handledUntil).toBe(DATE)
  })

  it('dates whose «Missed» line was written but not marked as dealt with keep one line, however many tries it takes', async () => {
    const id = scheduleAt(Date.parse('2026-12-04T06:30:00Z'), { rule: HOURLY })
    vi.setSystemTime(Date.parse('2026-12-04T09:30:00Z'))
    let broken = true
    startScheduler(
      storeFor({
        markHandled: (scheduleId, until) => {
          if (broken) throw new Error('no space left')
          return store.markHandled(scheduleId, until)
        },
      }),
    )
    await vi.advanceTimersByTimeAsync(2 * RETRY_MS)
    expect(starts).toEqual([])
    broken = false
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(starts).toEqual([[id, 'catch-up', Date.parse('2026-12-04T09:00:00Z')]])
    expect(history(id).map((line) => line.outcome?.kind ?? null)).toEqual([null, 'missed'])
  })

  // worfy-polish ticket 274: the retry comes from the timer, which alone would say «Mac asleep».
  it.each(['putRun', 'markHandled'] as const)('dates missed while worfy was closed keep that reason when %s fails and they are tried again: one line, one run', async (call) => {
    const id = scheduleAt(Date.parse('2026-12-04T06:30:00Z'), { rule: HOURLY })
    vi.setSystemTime(Date.parse('2026-12-04T09:30:00Z'))
    let broken = true
    const failing = <Args extends unknown[], Answer>(write: (...args: Args) => Answer) => (...args: Args): Answer => {
      if (broken) throw new Error('no space left')
      return write(...args)
    }
    startScheduler(storeFor(call === 'putRun' ? { putRun: failing((scheduleId, line) => store.putRun(scheduleId, line)) } : { markHandled: failing((scheduleId, until) => store.markHandled(scheduleId, until)) }))
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    // Neither lost nor started before both writes went through.
    expect(store.get(id).handledUntil).toBeLessThan(Date.parse('2026-12-04T07:00:00Z'))
    expect(starts).toEqual([])
    broken = false
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(history(id).map((line) => line.outcome)).toEqual([null, { kind: 'missed', reason: 'worfy closed', count: 2 }])
    expect(starts).toEqual([[id, 'catch-up', Date.parse('2026-12-04T09:00:00Z')]])
  })

  it('a «Missed» line written before a restart keeps its reason when its dates are tried again after it', async () => {
    const id = scheduleAt(Date.parse('2026-12-04T06:30:00Z'), { rule: HOURLY })
    const unmarked = storeFor({
      markHandled: () => {
        throw new Error('no space left')
      },
    })
    startScheduler(unmarked)
    scheduler?.suspend()
    vi.setSystemTime(Date.parse('2026-12-04T09:30:00Z'))
    scheduler?.resume()
    expect(history(id).map((line) => line.outcome)).toEqual([{ kind: 'missed', reason: 'Mac asleep', count: 2 }])
    scheduler?.stop()
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id).map((line) => line.outcome)).toEqual([null, { kind: 'missed', reason: 'Mac asleep', count: 2 }])
  })

  it('the reason kept for a try again is of those dates only: later ones get their own', async () => {
    const id = scheduleAt(Date.parse('2026-12-04T06:30:00Z'), { rule: HOURLY })
    vi.setSystemTime(Date.parse('2026-12-04T09:30:00Z'))
    let broken = true
    startScheduler(
      storeFor({
        putRun: (scheduleId, line) => {
          if (broken) throw new Error('no space left')
          store.putRun(scheduleId, line)
        },
      }),
    )
    // Dealt with past the scheduler, as a Resume of the Schedule does: the dates that failed are due no more.
    store.markHandled(id, Date.parse('2026-12-04T09:00:00Z'))
    broken = false
    scheduler?.suspend()
    vi.setSystemTime(Date.parse('2026-12-04T12:30:00Z'))
    scheduler?.resume()
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)[1]).toMatchObject({ plannedAt: Date.parse('2026-12-04T10:00:00Z'), outcome: { kind: 'missed', reason: 'Mac asleep', count: 2 } })
  })

  it('a date on time that cannot be marked as dealt with starts no run until it is, and then one (worfy-polish ticket 274)', async () => {
    const id = scheduleAt(DATE - HOUR)
    let broken = true
    startScheduler(
      storeFor({
        markHandled: (scheduleId, until) => {
          if (broken) throw new Error('no space left')
          return store.markHandled(scheduleId, until)
        },
      }),
    )
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(starts).toEqual([])
    broken = false
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(starts).toEqual([[id, 'scheduled', DATE]])
    expect(history(id)).toHaveLength(1)
  })
})

describe('ScheduleScheduler: a run a restart cut off (worfy-schedules ticket 16; ADR-0108)', () => {
  const LINE = '00000000-0000-4000-8000-0000000000c1'
  /** A line the restart left without an outcome: the run started at `startedAt`, its Session last seen at `lastEventAt`. */
  const cutOff = (id: string, startedAt: number, more: Partial<ScheduledRun> = {}): ScheduledRun => {
    const line: ScheduledRun = {
      id: LINE,
      plannedAt: startedAt,
      kind: 'scheduled',
      startedAt,
      endedAt: null,
      outcome: null,
      sessionId: 'session-old',
      nodeId: 'node-old',
      worktree: '/w',
      branch: 'schedule/x',
      base: 'abc123',
      pr: null,
      lastEventAt: startedAt,
      ...more,
    }
    store.putRun(id, line)
    return line
  }
  /** The checks pass: the run's Session goes on as `session-old`; each call is kept. */
  const goesOn = (asked: [string, string, number][]): NonNullable<ScheduleSchedulerDeps['restart']> => {
    return (schedule, line, startedAt) => {
      asked.push([schedule.id, line.id, startedAt])
      return Promise.resolve(() => {
        const session = new FakeSession('session-old')
        sessions.push(session)
        return Promise.resolve(session)
      })
    }
  }

  it('within its 2 hours and with the checks passed, the Session goes on, watched, and no second run of that date starts', async () => {
    const id = scheduleAt(DATE + 90 * MINUTE)
    const line = cutOff(id, DATE)
    const asked: [string, string, number][] = []
    startScheduler(storeFor(), goesOn(asked))
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toEqual([[id, line.id, DATE + 90 * MINUTE]])
    expect(sessions).toHaveLength(1)
    expect(history(id)).toHaveLength(1)
    expect(history(id)[0]).toMatchObject({ id: line.id, startedAt: DATE, outcome: null, continuedAt: [DATE + 90 * MINUTE] })
    expect(starts).toEqual([])
    expect(awake).toEqual({ held: 1, started: 1 })
    sessions[0]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)[0]).toMatchObject({ id: line.id, outcome: { kind: 'done' } })
    expect(awake.held).toBe(0)
    expect(notes).toEqual([])
  })

  it('the 2 hours count from the first start, not from the continuation', async () => {
    const id = scheduleAt(DATE + 90 * MINUTE)
    cutOff(id, DATE)
    startScheduler(storeFor(), goesOn([]))
    await vi.advanceTimersByTimeAsync(30 * MINUTE - 1)
    expect(sessions[0]?.interrupted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(sessions[0]?.interrupted).toBe(true)
    await vi.advanceTimersByTimeAsync(TIMEOUT_GRACE_MS)
    expect(history(id)[0]?.outcome).toEqual({ kind: 'timed-out' })
  })

  it('a run whose 2 hours are over by the restart is Interrupted, and its checks are not asked', async () => {
    const id = scheduleAt(DATE + RUN_LIMIT_MS)
    cutOff(id, DATE)
    const asked: [string, string, number][] = []
    startScheduler(storeFor(), goesOn(asked))
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toEqual([])
    expect(sessions).toEqual([])
    expect(history(id)[0]?.outcome).toEqual({ kind: 'interrupted' })
    expect(notes).toEqual([{ title: 'nightly-audit', body: INTERRUPTED_BODY, sessionId: 'session-old', root: `/projects/${PROJECT}` }])
  })

  it('a millisecond short of its 2 hours, the run still goes on', async () => {
    const id = scheduleAt(DATE + RUN_LIMIT_MS - 1)
    cutOff(id, DATE)
    const asked: [string, string, number][] = []
    startScheduler(storeFor(), goesOn(asked))
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toHaveLength(1)
    expect(history(id)[0]?.outcome).toBeNull()
  })

  it('checks that say no (an hour gone, a previous process, unknown side effects) end it Interrupted, with a notification', async () => {
    const id = scheduleAt(DATE + 10 * MINUTE)
    cutOff(id, DATE)
    startScheduler(storeFor(), () => Promise.resolve(null))
    await vi.advanceTimersByTimeAsync(0)
    expect(sessions).toEqual([])
    expect(history(id)[0]?.outcome).toEqual({ kind: 'interrupted' })
    expect(notes).toEqual([{ title: 'nightly-audit', body: INTERRUPTED_BODY, sessionId: 'session-old', root: `/projects/${PROJECT}` }])
    expect(awake.started).toBe(0)
  })

  it('checks that fail are a no: Interrupted', async () => {
    const id = scheduleAt(DATE + 10 * MINUTE)
    cutOff(id, DATE)
    startScheduler(storeFor(), () => Promise.reject(new Error('the Claude home could not be read')))
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)[0]?.outcome).toEqual({ kind: 'interrupted' })
  })

  it('a paused Project: the run is Interrupted, its checks not asked', async () => {
    const id = scheduleAt(DATE + 10 * MINUTE, { projectId: PAUSED_PROJECT })
    cutOff(id, DATE)
    const asked: [string, string, number][] = []
    startScheduler(storeFor(), goesOn(asked))
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toEqual([])
    expect(history(id)[0]?.outcome).toEqual({ kind: 'interrupted' })
  })

  it('a run is judged by the Project it went in, not by the one its Schedule has now (worfy-polish ticket 465)', async () => {
    const id = scheduleAt(DATE + 10 * MINUTE, { projectId: PAUSED_PROJECT })
    cutOff(id, DATE)
    const store = storeFor()
    store.putRun(id, { ...history(id)[0]!, projectId: PROJECT })
    const projects: string[] = []
    startScheduler(store, (schedule) => (projects.push(schedule.projectId), Promise.resolve(null)))
    await vi.advanceTimersByTimeAsync(0)
    expect(projects).toEqual([PROJECT])
  })

  it.each([
    ['claude', 'codex'],
    ['codex', 'claude'],
  ] as const)('a run on %s is checked and continued as one, its Schedule being on %s by now; an earlier line goes by its Schedule (worfy-polish ticket 480)', async (ran, now) => {
    for (const recorded of [true, false]) {
      const id = scheduleAt(DATE + 10 * MINUTE, { name: `audit ${recorded}`, vendor: now })
      cutOff(id, DATE, recorded ? { vendor: ran } : {})
      const asked: string[] = []
      startScheduler(storeFor(), (schedule) => (asked.push(schedule.vendor), Promise.resolve(null)))
      await vi.advanceTimersByTimeAsync(0)
      scheduler?.stop()
      expect(asked).toEqual([recorded ? ran : now])
    }
  })

  it('a date that comes while the continued run goes on is «Skipped: previous run still in progress»', async () => {
    const id = scheduleAt(Date.parse('2026-12-04T06:40:00Z'), { rule: HOURLY })
    cutOff(id, Date.parse('2026-12-04T06:00:00Z'))
    startScheduler(storeFor(), goesOn([]))
    await vi.advanceTimersByTimeAsync(20 * MINUTE)
    expect(starts).toEqual([[id, 'scheduled', Date.parse('2026-12-04T07:00:00Z')]])
    expect(history(id)[0]).toMatchObject({ plannedAt: Date.parse('2026-12-04T07:00:00Z'), outcome: { kind: 'skipped', reason: 'previous run still in progress' } })
    expect(history(id)[1]).toMatchObject({ id: LINE, outcome: null })
    expect(sessions).toHaveLength(1)
  })
})

describe('ScheduleScheduler: worfy goes while a run that is over still closes (worfy-polish ticket 396)', () => {
  const never = new Promise<void>(() => undefined)
  /** A run whose turn ended with `end`; worfy goes a second later, before the process of its Session exited, and starts again. */
  async function goneWhileClosing(id: string, end: AgentEvent, restart?: ScheduleSchedulerDeps['restart']): Promise<void> {
    startScheduler()
    await vi.advanceTimersByTimeAsync(DATE - Date.now())
    const session = sessions.at(-1)
    if (session === undefined) throw new Error('no Session started')
    session.exit = never
    session.emit(end)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(session.closed).toBe(true)
    // The window shows Running until the run has closed, as ever; how it ended is on the line already.
    expect(history(id)[0]).toMatchObject({ outcome: null, endedAt: null })
    expect(notes).toEqual([])
    scheduler?.stop()
    await vi.advanceTimersByTimeAsync(MINUTE)
    startScheduler(storeFor(), restart)
    await vi.advanceTimersByTimeAsync(0)
  }

  it('Done stays Done: nobody is told of a restart, the Session is not continued, the clean worktree goes, and the date keeps one line', async () => {
    const id = scheduleAt(DATE - HOUR)
    const before = scheduledRunsInFlight()
    let asked = 0
    await goneWhileClosing(id, turnEnd(), () => {
      asked += 1
      return Promise.resolve(null)
    })
    expect(history(id)).toEqual([expect.objectContaining({ plannedAt: DATE, startedAt: DATE, endedAt: DATE, outcome: { kind: 'done' }, worktree: null, branch: null })])
    expect(history(id)[0]).not.toHaveProperty('closing')
    expect(asked).toBe(0)
    expect(notes).toEqual([])
    expect(starts).toEqual([[id, 'scheduled', DATE]])
    expect(sessions).toHaveLength(1)
    // Only the run of the worfy that went holds its count still: this process stands for both.
    expect(scheduledRunsInFlight() - before).toBe(1)
  })

  it('a failure is told once, as the failure it was, and the third in a row pauses the Schedule', async () => {
    const id = scheduleAt(DATE - HOUR)
    for (const n of [1, 2]) store.putRun(id, { id: `00000000-0000-4000-8000-00000000000${n}`, plannedAt: DATE - n * 24 * HOUR, kind: 'scheduled', startedAt: DATE - n * 24 * HOUR, endedAt: DATE - n * 24 * HOUR, outcome: { kind: 'timed-out' }, sessionId: null, nodeId: null, worktree: null, branch: null, pr: null })
    await goneWhileClosing(id, turnEnd({ isError: true, error: 'API Error: 500', text: null }))
    expect(history(id)[0]).toMatchObject({ endedAt: DATE, outcome: { kind: 'error', reason: 'API Error: 500' } })
    expect(notes.map(({ body }) => body)).toEqual(['Paused in demo after 3 failed runs', 'Failed in demo: API Error: 500'])
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
  })

  it('a previous process that runs on holds up no other run: the run cut off and the dates due go, and an Update waits', async () => {
    const other = scheduleAt(DATE - HOUR, { name: 'Other' })
    const id = scheduleAt(DATE - HOUR)
    const line = (n: number, more: Partial<ScheduledRun>): ScheduledRun => ({ id: `00000000-0000-4000-8000-00000000000${n}`, plannedAt: DATE - 24 * HOUR, kind: 'scheduled', startedAt: DATE - 24 * HOUR, endedAt: null, outcome: null, sessionId: 's', nodeId: 'n', worktree: '/w', branch: 'schedule/x', base: 'b', pr: null, ...more })
    store.putRun(id, line(1, { closing: { at: DATE - 24 * HOUR, outcome: { kind: 'done' } } }))
    store.putRun(other, line(2, {}))
    let answer: (reason: string | null) => void = () => undefined
    useGate = new Promise((done) => (answer = done))
    vi.setSystemTime(DATE + MINUTE)
    const before = scheduledRunsInFlight()
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    // The closing line is the first Schedule's or the second's: neither the other's line nor any date waits for it.
    expect(history(other).at(-1)?.outcome).toEqual({ kind: 'interrupted' })
    expect(starts.map(([each]) => each).sort()).toEqual([id, other].sort())
    expect(sessions).toHaveLength(2)
    expect(history(id).at(-1)).toMatchObject({ outcome: null })
    expect(scheduledRunsInFlight() - before).toBe(3)
    answer('a Session works in it')
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id).at(-1)).toMatchObject({ outcome: { kind: 'done' }, worktree: '/w' })
    expect(scheduledRunsInFlight() - before).toBe(2)
    for (const session of sessions) session.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    expect(scheduledRunsInFlight()).toBe(before)
  })

  it('the third failure in a row, still closing as worfy went, pauses the Schedule before a date due starts', async () => {
    const id = scheduleAt(DATE - HOUR)
    for (const n of [1, 2, 3]) {
      const at = DATE - (4 - n) * 24 * HOUR
      const end = { kind: 'error', reason: 'x' } as const
      store.putRun(id, { id: `00000000-0000-4000-8000-00000000000${n}`, plannedAt: at, kind: 'scheduled', startedAt: at, ...(n === 3 ? { endedAt: null, outcome: null, closing: { at, outcome: end } } : { endedAt: at, outcome: end }), sessionId: null, nodeId: null, worktree: null, branch: null, pr: null })
    }
    vi.setSystemTime(DATE + MINUTE)
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
    expect(starts).toEqual([])
    expect(notes.map(({ body }) => body).filter((body) => body.startsWith('Paused'))).toHaveLength(1)
  })

  it('a turn that failed with an empty text is an Error with words, and the run ends', async () => {
    const id = scheduleAt(DATE - HOUR)
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    sessions[0]?.emit(turnEnd({ isError: true, error: '', text: null }))
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)[0]?.outcome).toEqual({ kind: 'error', reason: 'The turn ended with an error' })
    expect(notes.map(({ body }) => body)).toEqual(['Failed in demo: The turn ended with an error'])
  })
})

describe('ScheduleScheduler: a date while worfy goes (worfy-polish ticket 403)', () => {
  /** A worfy that began to quit a second before the date of `id`, `ms` after it. */
  async function goingAt(id: string, ms: number): Promise<void> {
    startScheduler()
    await vi.advanceTimersByTimeAsync(DATE - 1_000 - Date.now())
    departing = true
    await vi.advanceTimersByTimeAsync(1_000 + ms)
    expect(starts).toEqual([])
    expect(history(id)).toEqual([])
    expect(store.get(id).handledUntil).toBeLessThan(DATE)
  }

  it('starts no run and stays due: the next start catches it up, once', async () => {
    const id = scheduleAt(DATE - HOUR)
    const before = scheduledRunsInFlight()
    await goingAt(id, 9_000)
    expect(scheduledRunsInFlight()).toBe(before)
    scheduler?.stop()
    expect(history(id)).toEqual([])
    departing = false
    await vi.advanceTimersByTimeAsync(2 * MINUTE)
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(starts).toEqual([[id, 'catch-up', DATE]])
    expect(history(id)).toHaveLength(1)
  })

  it.each([
    [20_000, 'scheduled'],
    [ON_TIME_MS + MINUTE, 'catch-up'],
  ] as const)('a quit called off %i ms after the date: its run starts by the usual rule, once', async (ms, kind) => {
    const id = scheduleAt(DATE - HOUR)
    await goingAt(id, ms)
    departing = false
    await vi.advanceTimersByTimeAsync(QUIT_LOOK_MS)
    expect(starts).toEqual([[id, kind, DATE]])
    sessions[0]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(starts).toHaveLength(1)
    expect(history(id).map((line) => line.outcome)).toEqual([{ kind: 'done' }])
  })

  it('a date that waited its turn as worfy began to go does not start: «Missed» at the quit', async () => {
    const first = scheduleAt(DATE - HOUR)
    const waiting = store.create(fields({ name: 'weekly-deps' }), { kind: 'form' }).id
    let release: () => void = () => undefined
    startGate = new Promise((done) => (release = done))
    const before = scheduledRunsInFlight()
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    departing = true
    release()
    await vi.advanceTimersByTimeAsync(3 * QUIT_LOOK_MS)
    expect(starts).toEqual([[first, 'scheduled', DATE]])
    scheduler?.stop()
    await vi.advanceTimersByTimeAsync(0)
    expect(starts).toHaveLength(1)
    // It waits no more: only the run under way is in flight.
    expect(scheduledRunsInFlight() - before).toBe(1)
    expect(history(waiting).map((line) => line.outcome)).toEqual([{ kind: 'missed', reason: 'worfy closed', count: 1 }])
  })

  it('a date that waited its turn starts once the quit is called off, and those behind it', async () => {
    const first = scheduleAt(DATE - HOUR)
    const others = ['weekly-deps', 'release-notes'].map((name) => store.create(fields({ name }), { kind: 'form' }).id)
    let release: () => void = () => undefined
    startGate = new Promise((done) => (release = done))
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    departing = true
    release()
    await vi.advanceTimersByTimeAsync(3 * QUIT_LOOK_MS)
    expect(starts).toHaveLength(1)
    departing = false
    await vi.advanceTimersByTimeAsync(QUIT_LOOK_MS)
    expect(starts).toEqual([first, ...others].map((id) => [id, 'scheduled', DATE]))
    for (const id of others) expect(history(id).map((line) => line.outcome)).toEqual([null])
  })

  it('so it does when the run before it left no line, on a full disk', async () => {
    const first = scheduleAt(DATE - HOUR)
    const waiting = store.create(fields({ name: 'weekly-deps' }), { kind: 'form' }).id
    let fail: (error: Error) => void = () => undefined
    startGate = new Promise((_done, no) => (fail = no))
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    const write = store.putRun.bind(store)
    const put = vi.spyOn(store, 'putRun').mockImplementation((id, line) => {
      if (id === first) throw new Error('ENOSPC: no space left on device')
      write(id, line)
    })
    departing = true
    fail(new Error('no agent'))
    await vi.advanceTimersByTimeAsync(0)
    startGate = null
    departing = false
    await vi.advanceTimersByTimeAsync(QUIT_LOOK_MS)
    expect(starts).toEqual([first, waiting].map((id) => [id, 'scheduled', DATE]))
    put.mockRestore()
  })

  it('a Run now is refused with the words of a quit, with no line; one that waited its turn too; called off, it goes', async () => {
    const id = scheduleAt(DATE - 5 * HOUR)
    const waiting = store.create(fields({ name: 'weekly-deps' }), { kind: 'form' }).id
    const late = store.create(fields({ name: 'release-notes' }), { kind: 'form' }).id
    let release: () => void = () => undefined
    startGate = new Promise((done) => (release = done))
    startScheduler()
    const before = scheduledRunsInFlight()
    const running = scheduler?.runNow(id)
    const waitingNow = scheduler?.runNow(waiting)
    await vi.advanceTimersByTimeAsync(0)
    departing = true
    await expect(scheduler?.runNow(late)).rejects.toThrow('worfy is quitting: the run did not start')
    release()
    await running
    await expect(waitingNow).rejects.toThrow('worfy is quitting: the run did not start')
    expect([...history(waiting), ...history(late)]).toEqual([])
    expect(scheduledRunsInFlight() - before).toBe(1)
    departing = false
    await scheduler?.runNow(late)
    expect(history(late).map((line) => line.kind)).toEqual(['run now'])
  })

  it('a run past its 2 hours is still interrupted while worfy goes', async () => {
    scheduleAt(DATE - HOUR)
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR + RUN_LIMIT_MS - 1_000)
    departing = true
    await vi.advanceTimersByTimeAsync(1_000 + QUIT_LOOK_MS)
    expect(sessions[0]?.interrupted).toBe(true)
  })
})

describe('ScheduleScheduler: a full disk (worfy-polish ticket 403)', () => {
  const full = (): never => {
    throw new Error('ENOSPC: no space left on device')
  }

  it('the end of a run that could not be written holds neither the next run, nor another Schedule, nor an Update', async () => {
    const id = scheduleAt(DATE - HOUR, { rule: { ...HOURLY, byMinute: 40 } })
    const other = store.create(fields({ name: 'weekly-deps', rule: { ...HOURLY, byMinute: 40 } }), { kind: 'form' }).id
    const before = scheduledRunsInFlight()
    startScheduler()
    await vi.advanceTimersByTimeAsync(10)
    // The first date is DATE - HOUR + 1 hour.
    await vi.advanceTimersByTimeAsync(DATE - Date.now())
    expect(starts.map(([each]) => each)).toEqual([id, other])
    const write = store.putRun.bind(store)
    const put = vi.spyOn(store, 'putRun').mockImplementation((scheduleId, line) => (scheduleId === id ? full() : write(scheduleId, line)))
    sessions[0]?.emit(turnEnd({ isError: true, error: 'API Error: 500', text: null }))
    sessions[1]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    expect(history(other)[0]?.outcome).toEqual({ kind: 'done' })
    expect(scheduledRunsInFlight()).toBe(before)
    expect(awake.held).toBe(0)
    put.mockRestore()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(starts.map(([each]) => each)).toEqual([id, other, id, other])
    expect(history(id).map((line) => line.outcome)).toEqual([null, { kind: 'error', reason: 'API Error: 500' }])
    expect(notes.map(({ body }) => body)).toEqual(['Failed in demo: API Error: 500'])
  })

  it('dates that cannot be dealt with for hours leave one line in the log, and one more when it happens again', async () => {
    const id = scheduleAt(DATE - MINUTE)
    let broken = true
    startScheduler(storeFor({ markHandled: (scheduleId, until) => (broken ? full() : store.markHandled(scheduleId, until)) }))
    const failures = (): number => logged.filter((line) => line.includes('could not be dealt with')).length
    await vi.advanceTimersByTimeAsync(5 * HOUR)
    expect(failures()).toBe(1)
    expect(starts).toEqual([])
    broken = false
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(starts).toEqual([[id, 'catch-up', DATE]])
    broken = true
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    expect(failures()).toBe(2)
  })
})

describe('the log of dates that cannot be dealt with (worfy-polish ticket 403)', () => {
  it('says each new cause once, whatever temporary file its text names', async () => {
    scheduleAt(DATE - MINUTE)
    let code = 'ENOSPC'
    let tries = 0
    startScheduler(
      storeFor({
        markHandled: () => {
          throw Object.assign(new Error(`${code}: open '/data/.schedules.json.${++tries}.tmp'`), { code })
        },
      }),
    )
    const failures = (): number => logged.filter((line) => line.includes('could not be dealt with')).length
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(tries).toBeGreaterThan(10)
    expect(failures()).toBe(1)
    code = 'EACCES'
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(failures()).toBe(2)
  })
})

describe('ScheduleScheduler: what holds a run', () => {
  it('a run still under way: the next date is «Skipped: previous run still in progress», with no catch-up for it', async () => {
    const id = scheduleAt(Date.parse('2026-12-04T06:30:00Z'), { rule: HOURLY })
    startScheduler()
    await vi.advanceTimersByTimeAsync(30 * MINUTE)
    expect(starts).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(starts).toHaveLength(2)
    expect(history(id)[0]).toMatchObject({ plannedAt: Date.parse('2026-12-04T08:00:00Z'), outcome: { kind: 'skipped', reason: 'previous run still in progress' } })
    expect(sessions).toHaveLength(1)
    // The Skipped date let its keep-awake go at once: only the run under way holds one.
    expect(awake).toEqual({ held: 1, started: 2 })
    sessions[0]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    expect(awake).toEqual({ held: 0, started: 2 })
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(starts).toHaveLength(2)
    expect(notes).toEqual([])
  })

  it('a paused Project: «Skipped: Project is paused», no Session, no item, no notification, no keep-awake', async () => {
    const id = scheduleAt(DATE - HOUR, { projectId: PAUSED_PROJECT })
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(starts).toEqual([])
    expect(history(id)[0]).toMatchObject({ kind: 'scheduled', plannedAt: DATE, startedAt: null, outcome: { kind: 'skipped', reason: 'Project is paused' } })
    expect(sessions).toEqual([])
    expect(items).toEqual([])
    expect(notes).toEqual([])
    expect(awake.started).toBe(0)
  })

  it('a run that waits for the one before it does not start once its Schedule is paused or deleted meanwhile', async () => {
    const first = scheduleAt(DATE - HOUR)
    const paused = store.create(fields({ name: 'weekly-deps' }), { kind: 'form' }).id
    const deleted = store.create(fields({ name: 'release-notes' }), { kind: 'form' }).id
    let release: () => void = () => undefined
    startGate = new Promise((done) => (release = done))
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    // The first Session is still starting; the other two wait their turn.
    expect(starts).toEqual([[first, 'scheduled', DATE]])
    store.pause(paused, { kind: 'user' })
    store.remove(deleted)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(starts).toEqual([[first, 'scheduled', DATE]])
    expect(history(paused)).toEqual([])
    expect(sessions).toHaveLength(1)
    expect(awake.held).toBe(1)
  })

  it('a run that waits its turn does not start once the scheduler stopped (worfy quits): its date is «Missed», worfy closed, at once', async () => {
    const first = scheduleAt(DATE - HOUR)
    const waiting = store.create(fields({ name: 'weekly-deps' }), { kind: 'form' }).id
    const paused = store.create(fields({ name: 'release-notes' }), { kind: 'form' }).id
    let release: () => void = () => undefined
    startGate = new Promise((done) => (release = done))
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    store.pause(paused, { kind: 'user' })
    scheduler?.stop()
    // Written by stop() itself: the process may be gone before the turn of the date comes.
    const missed = [expect.objectContaining({ plannedAt: DATE, startedAt: null, endedAt: DATE, outcome: { kind: 'missed', reason: 'worfy closed', count: 1 } })]
    expect(history(waiting)).toEqual(missed)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(starts).toEqual([[first, 'scheduled', DATE]])
    expect(history(waiting)).toEqual(missed)
    // The run that started has its own line, and the one the person paused has none.
    expect(history(first).map((line) => line.outcome)).toEqual([null])
    expect(history(paused)).toEqual([])
  })

  it('worfy quits while a date’s run is still being checked, before its line: «Missed», worfy closed', async () => {
    const id = scheduleAt(DATE - HOUR)
    modelGate = new Promise(() => undefined)
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(starts).toEqual([[id, 'scheduled', DATE]])
    expect(history(id)).toEqual([])
    scheduler?.stop()
    expect(history(id)).toEqual([expect.objectContaining({ plannedAt: DATE, outcome: { kind: 'missed', reason: 'worfy closed', count: 1 } })])
  })

  it('worfy quits while a date’s run is being checked, and its checks end after all: the run’s line takes the place of «Missed», after a restart too (worfy-polish ticket 274)', async () => {
    const id = scheduleAt(DATE - HOUR)
    let release: () => void = () => undefined
    modelGate = new Promise((done) => (release = done))
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    scheduler?.stop()
    expect(history(id).map((line) => line.outcome?.kind)).toEqual(['missed'])
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)).toEqual([expect.objectContaining({ kind: 'scheduled', plannedAt: DATE, startedAt: DATE, outcome: null, sessionId: 'session-1' })])
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)).toEqual([expect.objectContaining({ plannedAt: DATE, startedAt: DATE, outcome: { kind: 'interrupted' } })])
    expect(starts).toHaveLength(1)
  })

  it('worfy quits while the Session of a date’s run is starting, its line written: no «Missed» takes its place', async () => {
    const id = scheduleAt(DATE - HOUR)
    let release: () => void = () => undefined
    startGate = new Promise((done) => (release = done))
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    const [line] = history(id)
    expect(line).toMatchObject({ plannedAt: DATE, startedAt: DATE, outcome: null })
    scheduler?.stop()
    expect(history(id)).toEqual([line])
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)).toEqual([expect.objectContaining({ id: line?.id, outcome: null, sessionId: 'session-1' })])
  })

  it('worfy quits under a check that never ends: the «Missed» line stays the date’s one line after a restart', async () => {
    const id = scheduleAt(DATE - HOUR)
    modelGate = new Promise(() => undefined)
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    scheduler?.stop()
    const missed = history(id)
    startScheduler()
    await vi.advanceTimersByTimeAsync(0)
    expect(missed.map((line) => line.outcome)).toEqual([{ kind: 'missed', reason: 'worfy closed', count: 1 }])
    expect(history(id)).toEqual(missed)
    expect(starts).toHaveLength(1)
  })

  it('each date and each Run now has a line of its own', async () => {
    const id = scheduleAt(DATE - HOUR)
    startScheduler()
    const end = async (run: number): Promise<void> => {
      sessions[run]?.emit(turnEnd())
      await vi.advanceTimersByTimeAsync(0)
    }
    await vi.advanceTimersByTimeAsync(HOUR)
    await end(0)
    await scheduler?.runNow(id)
    await end(1)
    await scheduler?.runNow(id)
    await end(2)
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    await end(3)
    expect(history(id).map((line) => [line.kind, line.outcome?.kind])).toEqual([
      ['scheduled', 'done'],
      ['run now', 'done'],
      ['run now', 'done'],
      ['scheduled', 'done'],
    ])
  })

  it('worfy quits after a run ended: its date gets no second line', async () => {
    const id = scheduleAt(DATE - HOUR)
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    sessions[0]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    scheduler?.stop()
    expect(history(id).map((line) => line.outcome)).toEqual([{ kind: 'done' }])
  })

  it('a Schedule in Needs Accept: one «Skipped: consent lost» with one item and one notification, then silence until Accept', async () => {
    const id = scheduleAt(Date.parse('2026-12-04T06:30:00Z'), { rule: HOURLY })
    store.update(id, { prompt: 'Audit the modules again.' })
    expect(store.stateOf(store.get(id))).toBe('Needs Accept')
    startScheduler()
    await vi.advanceTimersByTimeAsync(30 * MINUTE)
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(history(id)).toHaveLength(1)
    expect(history(id)[0]).toMatchObject({ plannedAt: Date.parse('2026-12-04T07:00:00Z'), outcome: { kind: 'skipped', reason: 'consent lost' } })
    expect(items).toEqual([expect.objectContaining({ scheduleId: id, kind: 'needs-accept' })])
    expect(notes).toHaveLength(1)
    expect(sessions).toEqual([])
    expect(awake.held).toBe(0)
  })

  it('a Schedule the person paused gets no run and no line', async () => {
    const id = scheduleAt(DATE - HOUR)
    store.pause(id, { kind: 'user' })
    startScheduler()
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(starts).toEqual([])
    expect(history(id)).toEqual([])
  })
})

describe('ScheduleScheduler: 2 hours, three failures', () => {
  it('2 hours from the start: the turn is interrupted, a minute later the Session stops; Timed out with a notification', async () => {
    const id = scheduleAt(DATE - HOUR)
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    const session = sessions[0]
    await vi.advanceTimersByTimeAsync(RUN_LIMIT_MS - 1_000)
    expect(session?.interrupted).toBe(false)
    const timers = vi.spyOn(globalThis, 'setTimeout')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(session?.interrupted).toBe(true)
    expect(session?.closed).toBe(false)
    // In the grace minute the scheduler's timer waits for the next date, not for the deadline it already acted on.
    await vi.advanceTimersByTimeAsync(TIMEOUT_GRACE_MS / 2)
    expect(timers.mock.calls.length).toBeLessThan(10)
    await vi.advanceTimersByTimeAsync(TIMEOUT_GRACE_MS / 2)
    expect(session?.closed).toBe(true)
    expect(history(id)[0]?.outcome).toEqual({ kind: 'timed-out' })
    expect(notes).toEqual([{ title: 'nightly-audit', body: 'Timed out after 2 hours in demo', sessionId: 'session-1', root: `/projects/${PROJECT}` }])
    expect(awake.held).toBe(0)
  })

  it('2 hours count by the clock: a run the Mac slept through is timed out on waking', async () => {
    scheduleAt(DATE - HOUR)
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    scheduler?.suspend()
    vi.setSystemTime(DATE + 3 * HOUR)
    scheduler?.resume()
    await vi.advanceTimersByTimeAsync(0)
    expect(sessions[0]?.interrupted).toBe(true)
  })

  it('three runs in a row that end Error or Timed out pause the Schedule «after 3 failed runs», with an item and a notification', async () => {
    const id = scheduleAt(DATE - HOUR)
    startScheduler()
    for (let day = 0; day < 2; day++) {
      await vi.advanceTimersByTimeAsync(day === 0 ? HOUR : 24 * HOUR)
      sessions[day]?.emit(at({ type: 'state', state: 'error', error: 'crashed' }))
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(store.get(id).paused).toBeNull()
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    await vi.advanceTimersByTimeAsync(RUN_LIMIT_MS + TIMEOUT_GRACE_MS)
    expect(history(id)[0]?.outcome).toEqual({ kind: 'timed-out' })
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
    expect(store.stateOf(store.get(id))).toBe('Paused')
    expect(items).toEqual([expect.objectContaining({ scheduleId: id, kind: 'paused-after-failures', text: 'nightly-audit: Paused in demo after 3 failed runs' })])
    expect(notes.at(-1)).toEqual({ title: 'nightly-audit', body: 'Paused in demo after 3 failed runs', sessionId: null })
    await vi.advanceTimersByTimeAsync(48 * HOUR)
    expect(starts).toHaveLength(3)
  })

  it('a Resume starts the count anew: one failure after it does not pause the Schedule again, three do (audit-2026-12-21 ticket 22)', async () => {
    const id = scheduleAt(DATE - HOUR)
    startScheduler()
    const fail = async (day: number): Promise<void> => {
      await vi.advanceTimersByTimeAsync(day === 0 ? HOUR : 24 * HOUR)
      sessions[day]?.emit(at({ type: 'state', state: 'error', error: 'crashed' }))
      await vi.advanceTimersByTimeAsync(0)
    }
    for (let day = 0; day < 3; day++) await fail(day)
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
    store.resume(id)
    await fail(3)
    expect(store.get(id).paused).toBeNull()
    await fail(4)
    expect(store.get(id).paused).toBeNull()
    await fail(5)
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
    expect(sessions).toHaveLength(6)
  })

  describe('an Error of the server of origin (worfy-polish ticket 430)', () => {
    const SERVER = new ServerFailed('main could not be fetched from origin: The requested URL returned error: 503')
    const REFUSED = new Error('main could not be fetched from origin: The requested URL returned error: 403')
    /** The next date of the hourly Schedule: `why` its worktree cannot be made. */
    const date = async (why: Error): Promise<void> => {
      noWorktree = why
      await vi.advanceTimersByTimeAsync(HOUR)
    }
    const hourly = (): string => scheduleAt(Date.parse('2026-12-04T09:30:00Z'), { rule: HOURLY })

    it('stays in the history with its reason and never pauses the Schedule, which runs again once the server is back', async () => {
      const id = hourly()
      startScheduler()
      for (let n = 0; n < 5; n++) await date(SERVER)
      expect(history(id)).toHaveLength(5)
      expect(history(id)[0]?.outcome).toEqual({ kind: 'error', reason: `The worktree could not be made: ${SERVER.message}`, server: true })
      expect(notes.at(-1)?.body).toContain('returned error: 503')
      expect(store.get(id).paused).toBeNull()
      noWorktree = null
      await vi.advanceTimersByTimeAsync(HOUR)
      expect(sessions).toHaveLength(1)
    })

    it('neither counts toward the three nor starts their count anew, over a restart of worfy too', async () => {
      const id = hourly()
      startScheduler()
      for (const why of [REFUSED, SERVER, REFUSED, SERVER, SERVER]) await date(why)
      expect(store.get(id).paused).toBeNull()
      // worfy restarts: the store reads what is on the disk.
      scheduler?.stop()
      store = new ScheduleStore(join(root, 'schedules'), { now: () => Date.now() })
      startScheduler()
      await date(SERVER)
      expect(store.get(id).paused).toBeNull()
      expect(history(id)).toHaveLength(6)
      await date(REFUSED)
      expect(history(id)[0]?.outcome).toEqual({ kind: 'error', reason: `The worktree could not be made: ${REFUSED.message}` })
      expect(store.get(id).paused).toEqual({ kind: 'failures' })
    })
  })

  it('a Done between the failures ends the row: no pause', async () => {
    const id = scheduleAt(DATE - HOUR)
    startScheduler()
    const ends = [at({ type: 'state', state: 'error', error: 'x' }), turnEnd(), at({ type: 'state', state: 'error', error: 'x' }), at({ type: 'state', state: 'error', error: 'x' })]
    for (const [day, end] of ends.entries()) {
      await vi.advanceTimersByTimeAsync(day === 0 ? HOUR : 24 * HOUR)
      sessions[day]?.emit(end)
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(store.get(id).paused).toBeNull()
  })

  it('a run a person interrupted is no failure and ends the row: no pause, and the next date runs (worfy-polish ticket 316)', async () => {
    const id = scheduleAt(DATE - HOUR)
    startScheduler()
    const crash = (): AgentEvent => at({ type: 'state', state: 'error', error: 'x' })
    const ends = [crash(), crash(), turnEnd({ interrupted: true, isError: true, error: 'aborted' }), crash()]
    for (const [day, end] of ends.entries()) {
      await vi.advanceTimersByTimeAsync(day === 0 ? HOUR : 24 * HOUR)
      sessions[day]?.emit(end)
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(history(id).map((line) => line.outcome?.kind)).toEqual(['error', 'needs-you', 'error', 'error'])
    expect(store.get(id).paused).toBeNull()
    expect(awake.held).toBe(0)
  })

  it('a background task that never ends holds the run, and the Machine awake, to the 2 hours: Timed out (worfy-polish ticket 316)', async () => {
    const id = scheduleAt(DATE - HOUR)
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    const session = sessions[0]
    session?.emit(at({ type: 'background_tasks', tasks: [{ taskId: 't1', taskType: 'local_bash', description: null }] }))
    session?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(RUN_LIMIT_MS - 1_000)
    expect(history(id)[0]?.outcome).toBeNull()
    expect(awake.held).toBe(1)
    await vi.advanceTimersByTimeAsync(1_000 + TIMEOUT_GRACE_MS)
    expect(history(id)[0]?.outcome).toEqual({ kind: 'timed-out' })
    expect(session?.closed).toBe(true)
    expect(awake.held).toBe(0)
  })
})

describe('ScheduleScheduler: Run now (worfy-schedules ticket 08)', () => {
  it('starts a run of kind «run now» at the click, past the pause of the Project, with keep-awake; the dates stay as they were', async () => {
    const id = scheduleAt(DATE - 5 * HOUR, { projectId: PAUSED_PROJECT })
    startScheduler()
    const click = Date.now()
    await scheduler?.runNow(id)
    expect(starts).toEqual([[id, 'run now', click]])
    expect(history(id)[0]).toMatchObject({ kind: 'run now', plannedAt: click, outcome: null })
    expect(sessions).toHaveLength(1)
    expect(awake.held).toBe(1)
    sessions[0]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    expect(history(id)[0]?.outcome).toEqual({ kind: 'done' })
    expect(awake.held).toBe(0)
    // The date of the rule is the scheduler's still: the paused Project skips it as before.
    await vi.advanceTimersByTimeAsync(5 * HOUR)
    expect(history(id)[0]).toMatchObject({ kind: 'scheduled', plannedAt: DATE, outcome: { kind: 'skipped', reason: 'Project is paused' } })
  })

  it('has the same 2 hours: the turn is interrupted, a minute later the Session stops; Timed out with a notification', async () => {
    const id = scheduleAt(DATE - 5 * HOUR)
    startScheduler()
    await scheduler?.runNow(id)
    const session = sessions[0]
    await vi.advanceTimersByTimeAsync(RUN_LIMIT_MS - 1_000)
    expect(session?.interrupted).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(session?.interrupted).toBe(true)
    expect(session?.closed).toBe(false)
    await vi.advanceTimersByTimeAsync(TIMEOUT_GRACE_MS)
    expect(session?.closed).toBe(true)
    expect(history(id)[0]).toMatchObject({ kind: 'run now', outcome: { kind: 'timed-out' } })
    expect(notes).toEqual([{ title: 'nightly-audit', body: 'Timed out after 2 hours in demo', sessionId: 'session-1', root: `/projects/${PROJECT}` }])
    expect(awake.held).toBe(0)
  })

  it('is refused while a run of the Schedule is under way or waits its turn, for a Schedule that is not Active, and once the scheduler stopped; no line is written', async () => {
    const id = scheduleAt(DATE - 5 * HOUR)
    const other = store.create(fields({ name: 'weekly-deps' }), { kind: 'form' }).id
    let release: () => void = () => undefined
    startGate = new Promise((done) => (release = done))
    startScheduler()
    const first = scheduler?.runNow(id)
    // Still starting: a second click finds it under way.
    await expect(scheduler?.runNow(id)).rejects.toThrow('A run of this schedule is under way')
    release()
    await first
    await expect(scheduler?.runNow(id)).rejects.toThrow('A run of this schedule is under way')
    expect(history(id)).toHaveLength(1)
    store.pause(other, { kind: 'user' })
    await expect(scheduler?.runNow(other)).rejects.toThrow('Only an Active schedule runs now')
    store.resume(other)
    store.dropConsent(other)
    await expect(scheduler?.runNow(other)).rejects.toThrow('Only an Active schedule runs now')
    expect(history(other)).toEqual([])
    scheduler?.stop()
    store.accept(other, fields({ name: 'weekly-deps' }), { kind: 'form' })
    await expect(scheduler?.runNow(other)).rejects.toThrow('worfy is quitting')
    expect(history(other)).toEqual([])
    expect(sessions).toHaveLength(1)
  })

  it('is refused while a run at the Schedule’s date waits its turn in the queue: no «previous run still in progress» line follows', async () => {
    const first = scheduleAt(DATE - HOUR)
    const waiting = store.create(fields({ name: 'weekly-deps' }), { kind: 'form' }).id
    let release: () => void = () => undefined
    startGate = new Promise((done) => (release = done))
    startScheduler()
    await vi.advanceTimersByTimeAsync(HOUR)
    // The first Session is still starting; the date of the second waits its turn.
    expect(starts).toEqual([[first, 'scheduled', DATE]])
    await expect(scheduler?.runNow(waiting)).rejects.toThrow('A run of this schedule is under way')
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(starts).toEqual([
      [first, 'scheduled', DATE],
      [waiting, 'scheduled', DATE],
    ])
    expect(history(waiting).map((line) => [line.kind, line.outcome])).toEqual([['scheduled', null]])
    expect(notes).toEqual([])
  })

  it('a Run now that waits its turn rejects with the reason once its Schedule is paused or deleted, or worfy quits, meanwhile', async () => {
    const first = scheduleAt(DATE - HOUR)
    const paused = store.create(fields({ name: 'weekly-deps' }), { kind: 'form' }).id
    const deleted = store.create(fields({ name: 'release-notes' }), { kind: 'form' }).id
    let release: () => void = () => undefined
    startGate = new Promise((done) => (release = done))
    startScheduler()
    const running = scheduler?.runNow(first)
    const pausedNow = scheduler?.runNow(paused)
    const deletedNow = scheduler?.runNow(deleted)
    store.pause(paused, { kind: 'user' })
    store.remove(deleted)
    release()
    await running
    await expect(pausedNow).rejects.toThrow('paused or deleted before its run started')
    await expect(deletedNow).rejects.toThrow('paused or deleted before its run started')
    const late = store.create(fields({ name: 'late-audit' }), { kind: 'form' }).id
    startGate = new Promise((done) => (release = done))
    const other = store.create(fields({ name: 'other-audit' }), { kind: 'form' }).id
    const otherNow = scheduler?.runNow(other)
    const lateNow = scheduler?.runNow(late)
    scheduler?.stop()
    release()
    await otherNow?.catch(() => undefined)
    await expect(lateNow).rejects.toThrow('worfy is quitting')
    expect(history(late)).toEqual([])
  })

  it('an Error of a run now counts toward the three failures in a row, like a date’s', async () => {
    const id = scheduleAt(DATE - 5 * HOUR)
    startScheduler()
    for (let n = 0; n < 3; n++) {
      await scheduler?.runNow(id)
      sessions[n]?.emit(at({ type: 'state', state: 'error', error: 'crashed' }))
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(store.get(id).paused).toEqual({ kind: 'failures' })
  })

  it('is in flight like a date’s run until it ends; a Run now that starts nothing gives its count back (worfy-schedules ticket 11)', async () => {
    const id = scheduleAt(DATE - 5 * HOUR)
    const deleted = store.create(fields({ name: 'release-notes' }), { kind: 'form' }).id
    const before = scheduledRunsInFlight()
    startScheduler()
    await scheduler?.runNow(id)
    expect(scheduledRunsInFlight() - before).toBe(1)
    sessions[0]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    expect(scheduledRunsInFlight() - before).toBe(0)
    let release: () => void = () => undefined
    startGate = new Promise((done) => (release = done))
    const running = scheduler?.runNow(id)
    const deletedNow = scheduler?.runNow(deleted)
    store.remove(deleted)
    release()
    await running
    await expect(deletedNow).rejects.toThrow('paused or deleted before its run started')
    expect(scheduledRunsInFlight() - before).toBe(1)
    sessions[1]?.emit(turnEnd())
    await vi.advanceTimersByTimeAsync(0)
    expect(scheduledRunsInFlight() - before).toBe(0)
  })
})
