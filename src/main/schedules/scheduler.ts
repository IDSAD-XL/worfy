// The scheduler of the Schedules of this Machine (worfy-schedules ticket 05; ADR-0118, item 5; the spec's section on the
// scheduler and its table of failures; owner's decisions Q10 and Q12 of the grilling): it starts the scheduled runs
// (run.ts) at their dates.
//
// - One timer for the nearest date of every Schedule that may run, and the nearest end of a run's 2 hours; it waits at
//   most MAX_TIMER_MS and plans again, so a change of the system clock is caught within the hour. Time is main's clock
//   (`now`, mainClock of src/main/clock.ts: an e2e test sets it with WORFY_NOW). No jitter: the person waits for the run
//   at 07:40, and Schedules of one minute start one after the other. A change of the Machine's time zone moves no date:
//   the zone is the rule's (recurrence.ts), and the dates are moments.
// - The dates after the last one dealt with (Schedule.handledUntil) up to now: one that came on time (the timer, at most
//   ON_TIME_MS late) is a run. At the start of main, on the system's `resume` and for a timer that came late: when the
//   latest of them is at most CATCH_UP_MS old, one catch-up run for it and one line «Missed (N)» for the others; older,
//   one line «Missed (N)» and an Attention item, and no run. Each date is dealt with once: the Schedule's handledUntil
//   moves past it before its run starts, and only once nothing can fail between that and its place in the queue, or its
//   «Missed» line is written: a failure before leaves the date due, and it is tried again. On `suspend` the timer stands
//   until `resume`. Dates tried again keep the reason first found for them («worfy closed», «Mac asleep»).
// - The clock of the Machine set anew (worfy-polish ticket 528; settle): each look, and each change of the store before it
//   plans, compares the wall clock with one nobody sets (`steady`). The difference is how far the clock was moved, for
//   every Schedule at once. A handledUntil that lies in the future then goes back to the last look, by the clock as it is
//   now, and the dates from then on go by the rules above; the Schedule keeps the marks from before (Schedule.takenBack). When
//   the clock jumps ahead and has such a mark behind it, the clock was only behind for a while: the mark is given back, so
//   no date runs that the Schedule was made after, was paused at or skipped. So that the mark from before a clock that was
//   ahead is known too, the first date dealt with after a start or a jump ahead keeps the mark it replaces (ticket 570).
//   No date runs that lies before the person's click by the clock as it is now, however often it was moved since
//   (clicks), and none a run by the clock that was behind stood for (wentAhead). A date with a run in the history, or one
//   waiting its turn, gets no second one, whatever clock it ran by. At a start nothing tells how far the clock was moved:
//   a mark in the future goes back to now, and a former one that has passed counts again. The scheduler looks at least
//   once an hour while any Schedule is not paused, a Finished one too: only a look finds its mark in the future.
// - Before a run, read at its turn: a Schedule paused or deleted while its run waited, or a scheduler stopped meanwhile
//   (worfy quits), starts nothing; at the quit such a date gets its line «Missed (1)», worfy closed. A run whose checks
//   go on past the quit writes its own line in the place of that one: a date has one line. A Project that is paused
//   (src/main/projects/pause.ts, worfy-polish 183) gets the line «Skipped: Project is paused» and no notification; a Run now (runNow, ticket 08), which a person clicks, goes. The rest is
//   the run's own (ScheduledRuns.start): a run of the Schedule still under way («Skipped: previous run still in
//   progress»), the Limits threshold (limits.ts, ticket 04), the consent (store.ts, ticket 03).
// - While worfy goes (`departing`: from the start of a quit or an Update to will-quit, seconds, worfy-polish ticket 403) no
//   date is dealt with: it stays due, for the catch-up of the next start. A date whose run waits its turn waits on, and
//   gets its «Missed (1)» at will-quit; a Run now is refused. The scheduler looks again every QUIT_LOOK_MS: once the quit
//   is called off, the dates that came meanwhile go on by the rules above.
// - A run goes at most RUN_LIMIT_MS from its start by the clock: then its turn is interrupted, and a minute later
//   (TIMEOUT_GRACE_MS) it is stopped if the turn has not ended; the outcome is Timed out (ScheduledRuns.timeOut).
// - FAILURES_TO_PAUSE runs in a row that ended Error or Timed out pause the Schedule «after 3 failed runs» with an
//   Attention item and a notification. A Done, a Needs you or an Interrupted ends the row; a Skipped or a Missed line
//   neither counts nor ends it: no run went. Nor does an Error of the server of `origin` that failed (outcome.server;
//   worfy-polish ticket 430): a Schedule an hour apart would stop three hours into it. A Resume starts the count anew (Schedule.resumedAt).
// - keep-awake of the type 'prevent-app-suspension' (as src/main/autopilot/power.ts holds one) for each run, from its
//   start to its end, never between runs.
// - A Schedule whose rule has no date left (Once, COUNT, UNTIL) is Finished once its last date is dealt with: the store
//   counts the state from handledUntil.
// - A line a restart of worfy cut off (no outcome; worfy-schedules ticket 16, ADR-0108): at the start of main, in the
//   queue before any date, its Session goes on (ScheduledRuns.afterRestart with a resume) when the run's 2 hours from
//   its first start are not over, its Project is not paused and the checks of ADR-0108 let it (`restart`: in the app,
//   continuity.ts's — cut off less than an hour before, at most twice within the hour, no previous process still
//   running, no unknown side effects). Then it is a run under way as any other: keep-awake, the rest of its 2 hours,
//   the failures in a row. Otherwise it ends Interrupted, with a notification. A run that was over and only closed as
//   worfy went (ScheduledRun.closing) is neither: it ends as it had, beside the queue. Its date was dealt with before it
//   started, so no second run of it starts; a date that comes while it goes on is «previous run still in progress».
//
// The log names the ids of the Schedule and the run; never the text of the prompt.
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { nextOccurrences, type RecurrenceRule } from '../../shared/schedules/recurrence'
import { scheduleOfRun, type Schedule, type ScheduledRun } from '../../shared/schedules/schedule'
import { CLOCK_SLACK_MS } from '../../shared/agent/limits'
import type { RunNotice, RunResume, RunStarted } from './run'
import type { ScheduleStore } from './store'

/** The longest a timer of the scheduler waits before it plans again: an hour. */
export const MAX_TIMER_MS = 60 * 60_000

/** The oldest a missed date may be and still get a catch-up run (Q10): 6 hours. */
export const CATCH_UP_MS = 6 * 60 * 60_000

/** The longest a run goes from its start (Q12): 2 hours. */
export const RUN_LIMIT_MS = 2 * 60 * 60_000

/** How long an interrupted turn of a run that went past its 2 hours has to end before the Session is stopped. */
export const TIMEOUT_GRACE_MS = 60_000

/** How late the timer may come for its date to be on time, and a run rather than a catch-up. */
export const ON_TIME_MS = 5 * 60_000

/** Runs in a row that end Error or Timed out before the Schedule pauses. */
export const FAILURES_TO_PAUSE = 3

/** How long the scheduler waits before it tries again a date it could not deal with (a write that failed). */
export const RETRY_MS = 60_000

/** How often the scheduler looks whether worfy still goes, while it does (`departing`). */
export const QUIT_LOOK_MS = 1_000

/** Why a Run now did not start while worfy quits. */
const QUITTING = 'worfy is quitting: the run did not start'

/**
 * What a failure is told apart by in the log: its code (ENOSPC, EACCES), since the text of an error of the file system may
 * name a new temporary file each time (writeJsonFile); without one, its text.
 */
export const causeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? String(error)

/** How many dates are counted at once: the rule's own check counts 500. */
const BATCH = 500

/** What the scheduler asks of the scheduled runs (ScheduledRuns, run.ts). */
export interface SchedulerRuns {
  running(scheduleId: string): boolean
  /** `lineId`: the id of the run's line in the history; without it, a new one. */
  start(scheduleId: string, kind: ScheduledRun['kind'], plannedAt: number, lineId?: string): Promise<RunStarted>
  timeOut(scheduleId: string, graceMs?: number): Promise<void>
  afterRestart(scheduleId: string, line: ScheduledRun, resume: RunResume | null): Promise<RunStarted>
  tell(scheduleId: string, notice: Extract<RunNotice, { kind: 'missed-long' | 'paused-after-failures' }>, revision: string): void
}

/** One holder of keep-awake (KeepAwake of src/main/autopilot/power.ts). */
export interface RunKeepAwake {
  start(): void
  stop(): void
}

export interface ScheduleSchedulerDeps {
  store: Pick<ScheduleStore, 'list' | 'stateOf' | 'markHandled' | 'takeBack' | 'moveOn' | 'putRun' | 'pause' | 'history'>
  runs: SchedulerRuns
  /** Whether the Project is paused (readPaused); never throws. */
  projectPaused(projectId: string): boolean
  /** A new keep-awake, for one run. */
  keepAwake(): RunKeepAwake
  /** Whether worfy goes: a quit or an Update has begun (SessionRegistry.isDeparting). Without it, only stop() tells. */
  departing?(): boolean
  /** main's clock, ms. */
  now(): number
  /** A clock nobody sets, ms from any moment (default: performance.now, which goes on while the Mac and Windows sleep). */
  steady?(): number
  /**
   * The checks of ADR-0108 for the Session of a run a restart cut off, at `startedAt` (the start of main): the
   * continuation of its Session when they let it go on, null when not. Without it, no run goes on after a restart.
   * `schedule` has the Project and the Vendor of the run (scheduleOfRun).
   */
  restart?(schedule: Schedule, line: ScheduledRun, startedAt: number): Promise<RunResume | null>
  /** Subscribes to the changes of the store; answers the unsubscribe. */
  onChange?(listener: () => void): () => void
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
  log?(message: string, error?: unknown): void
}

/** Why the dates passed without a run, as the history keeps it on every system; the window says «computer asleep» (outcomeWords). */
type MissedReason = 'Mac asleep' | 'worfy closed'

/** What made the scheduler look at the dates. */
type TickSource = 'start' | 'resume' | 'timer'

/**
 * What a launch came to: a run under way, or none — with the reason when nothing was started and no line written, null
 * when the launch wrote its line (skipped, or a run that ended before it could start).
 */
type Launch = { underWay: true } | { underWay: false; notStarted: string | null }

/** The dates of a rule found due: how many, the first and the latest. */
export interface DueDates {
  count: number
  first: number
  latest: number
}

/**
 * The scheduled runs in flight in this process: from the moment their date is dealt with until the run ends, or until
 * it turns out no run starts. The Windows background (tray.ts, worfy-schedules ticket 11) stays for them: the date of
 * a Once makes it Finished before its run has even started.
 */
let inFlight = 0
const flights = new EventEmitter<{ changed: [] }>()

function flight(delta: 1 | -1): void {
  inFlight += delta
  flights.emit('changed')
}

/** How many scheduled runs are in flight (see `inFlight`). */
export function scheduledRunsInFlight(): number {
  return inFlight
}

/** Calls `listener` at each change of scheduledRunsInFlight(); answers the function that stops it. */
export function onScheduledRunsInFlight(listener: () => void): () => void {
  flights.on('changed', listener)
  return () => flights.off('changed', listener)
}

const NO_DATES: ReadonlySet<number> = new Set()

/** The dates of `rule` after `after` up to `now`, but for those in `ran`: how many, the first and the latest; null when none. */
export function datesUpTo(rule: RecurrenceRule, after: number, now: number, ran: ReadonlySet<number> = NO_DATES): DueDates | null {
  let count = 0
  let first = 0
  let latest = 0
  let cursor = after
  for (;;) {
    const batch = nextOccurrences(rule, cursor, BATCH)
    for (const date of batch) {
      if (date > now) return count === 0 ? null : { count, first, latest }
      cursor = date
      if (ran.has(date)) continue
      if (count === 0) first = date
      count += 1
      latest = date
    }
    if (batch.length < BATCH) return count === 0 ? null : { count, first, latest }
  }
}

/**
 * How the run of a line ended and when, also while what it leaves is put away (`closing`); `server-failed` for an Error of
 * the server of origin.
 */
const endOf = ({ outcome, endedAt, closing }: ScheduledRun): { kind: string | null; at: number | null } => {
  const end = outcome ?? closing?.outcome
  return { kind: end?.kind === 'error' && end.server === true ? 'server-failed' : (end?.kind ?? null), at: endedAt ?? closing?.at ?? null }
}
/** Whether a line ended a run that failed: Error or Timed out. */
const failed = (line: ScheduledRun): boolean => ['error', 'timed-out'].includes(endOf(line).kind ?? '')
/** Whether a line is the run of its date: one that went on, ended or tried to. A Run now has no date; a Skipped or a Missed one had no run. */
const ranItsDate = (line: ScheduledRun): boolean => line.kind !== 'run now' && !['skipped', 'missed'].includes((line.outcome ?? line.closing?.outcome)?.kind ?? '')
/** Whether a line is a run that went (or tried to): a Skipped or a Missed one is not, nor one the server failed. */
const ran = (line: ScheduledRun): boolean => ![null, 'skipped', 'missed', 'server-failed'].includes(endOf(line).kind)

/**
 * How many runs in a row ended Error or Timed out, from the newest line of `history` (newest first); those that ended
 * by `resumedAt`, the last Resume, do not count. Nor does one that ended after `now`: the clock was ahead then
 * (worfy-polish ticket 528).
 */
export function failuresInRow(history: readonly ScheduledRun[], resumedAt = -Infinity, now = Infinity): number {
  let count = 0
  for (const line of history) {
    const { at } = endOf(line)
    if (!ran(line) || (at !== null && (at <= resumedAt || at > now))) continue
    if (!failed(line)) return count
    count += 1
  }
  return count
}

/** A run under way: when its 2 hours end, and whether it is being timed out. */
interface Deadline {
  at: number
  timingOut: boolean
}

/** One look at the clocks: the wall clock, the steady one, and since when, by the steady one, the wall clock was not set back (the start of main, or the last time it was). */
interface Look {
  at: number
  steady: number
  since: number
}

/** A click of the person on a Schedule (Schedule.clickedAt), and when it was by the steady clock; null when it was before this start of main. */
interface Click {
  at: number | undefined
  steady: number | null
}

/** Dates no run was started for as the clock jumped ahead, after `from` and up to `to`, by the clock as it is now (wentAhead). */
interface Skipped {
  from: number
  to: number
}

export class ScheduleScheduler {
  private timer: unknown = null
  /** The last look at the clocks; null before the first (settle). */
  private look: Look | null = null
  private settling = false
  /** The Schedules whose mark could not be moved as the clock was, each with the look it is to be moved from: their dates wait for the next try. */
  private unsettled = new Map<string, Look | null>()
  /** The last click on each Schedule. */
  private clicks = new Map<string, Click>()
  /** What each Schedule skipped as the clock jumped ahead: a clock set back after that takes it back too. */
  private readonly skipped = new Map<string, Skipped>()
  /** The Schedules whose mark is of before this start of main, or before the clock last jumped ahead: it stays kept once it is replaced. */
  private readonly earlier = new Set<string>()
  private started = false
  private asleep = false
  /** The runs under way, by Schedule. */
  private readonly deadlines = new Map<string, Deadline>()
  /** The starts one after the other: Schedules of one minute start in a row. */
  private queue: Promise<void> = Promise.resolve()
  /** How many launches of each Schedule wait their turn in the queue or are starting: Run now is refused meanwhile. */
  private readonly waiting = new Map<string, number>()
  /**
   * The dates dealt with whose launch is not over: stop() finds here those that have no line yet. `lineId` is the id of
   * the date's one line, whoever writes it: stop() («Missed») or the run.
   */
  private readonly launching = new Set<{ scheduleId: string; plannedAt: number; lineId: string }>()
  /** Why the dates of a Schedule from `first` on were missed, as first found: kept until they are dealt with. */
  private readonly reasons = new Map<string, { first: number; reason: MissedReason }>()
  /** When a date could not be dealt with: it is tried again after RETRY_MS, not at once. */
  private failedAt: number | null = null
  /** Why the dates of a Schedule could not be dealt with at the last look (causeOf): the log says each cause once, not at every try. */
  private readonly failing = new Map<string, string>()
  /** The dates whose turn came while worfy goes: each waits here for the end of that (letGo). */
  private held: (() => void)[] = []
  private unsubscribe: (() => void) | null = null

  constructor(private readonly deps: ScheduleSchedulerDeps) {}

  /**
   * At the start of main: the lines a restart cut off go on or end, first in the queue; then the dates missed while
   * worfy was closed are dealt with.
   */
  start(): void {
    if (this.started) return
    this.started = true
    this.unsubscribe = this.deps.onChange?.(() => this.plan()) ?? null
    this.look = null
    this.settle()
    const startedAt = this.deps.now()
    for (const schedule of this.list()) {
      let history: ScheduledRun[]
      try {
        history = this.deps.store.history(schedule.id)
      } catch (error) {
        this.log(`[schedules] ${schedule.id}: the history could not be read`, error)
        continue
      }
      for (const line of history) {
        if (line.outcome !== null) continue
        // In flight until it ends, as a date's run (ticket 11); inTurn, or putAway, gives the count back.
        flight(1)
        if (line.closing !== undefined) {
          this.putAway(schedule, line)
          continue
        }
        this.queue = this.inTurn(schedule, () => this.carryOn(schedule, line, startedAt)).then(
          () => undefined,
          (error: unknown) => this.log(`[schedules] ${schedule.id}: run ${line.id} cut off by the restart was not ended`, error),
        )
      }
    }
    this.tick('start')
  }

  /**
   * A run that was over and only closed as worfy went (ScheduledRun.closing): not continued, its line gets the outcome it
   * had. Not in the queue: the wait for the process of its Session holds up no other run. So a failure counts in the row
   * now, before the dates due are looked at.
   */
  private putAway(schedule: Schedule, line: ScheduledRun): void {
    this.ended(schedule.id, line)
    void this.deps.runs
      .afterRestart(schedule.id, line, null)
      .catch((error: unknown) => this.log(`[schedules] ${schedule.id}: run ${line.id}, over as worfy went, was not ended`, error))
      .finally(() => flight(-1))
  }

  /**
   * A line a restart cut off: its Session goes on, a run under way from then on, or the line ends Interrupted. The 2
   * hours count from the run's first start: once they are over, it does not go on.
   */
  private async carryOn(now: Schedule, line: ScheduledRun, startedAt: number): Promise<Launch> {
    // The run goes on in the Project it went in and on its Vendor, whatever its Schedule has by now.
    const schedule = scheduleOfRun(now, line)
    const resume = await this.resumeOf(schedule, line, startedAt)
    if (resume === null) {
      await this.deps.runs.afterRestart(schedule.id, line, null)
      return { underWay: false, notStarted: null }
    }
    return this.underWay(schedule, () => this.deps.runs.afterRestart(schedule.id, line, resume))
  }

  /** The continuation of a line a restart cut off, when its 2 hours, its Project and the checks of ADR-0108 let it go on. */
  private async resumeOf(schedule: Schedule, line: ScheduledRun, startedAt: number): Promise<RunResume | null> {
    if (this.deps.restart === undefined) return null
    if (line.startedAt === null || startedAt - line.startedAt >= RUN_LIMIT_MS) {
      this.log(`[schedules] ${schedule.id}: run ${line.id} is not continued: its 2 hours are over`)
      return null
    }
    if (this.deps.projectPaused(schedule.projectId)) {
      this.log(`[schedules] ${schedule.id}: run ${line.id} is not continued: the Project is paused`)
      return null
    }
    try {
      return await this.deps.restart(schedule, line, startedAt)
    } catch (error) {
      this.log(`[schedules] ${schedule.id}: run ${line.id} is not continued: its checks failed`, error)
      return null
    }
  }

  /**
   * On will-quit: no timer any more; the runs under way go to their end. A date whose run waits its turn, or is checked
   * before its line is written, gets its «Missed» line now: the process may be gone before its turn comes.
   */
  stop(): void {
    this.started = false
    this.clear()
    this.unsubscribe?.()
    this.unsubscribe = null
    const schedules = this.launching.size === 0 ? [] : this.list()
    for (const { scheduleId, plannedAt, lineId } of this.launching) {
      const schedule = schedules.find(({ id }) => id === scheduleId)
      if (schedule === undefined || schedule.paused !== null) continue
      try {
        if (this.deps.store.history(scheduleId).some((line) => line.kind !== 'run now' && line.plannedAt === plannedAt)) continue
        this.missed(schedule, plannedAt, 1, 'worfy closed', this.deps.now(), lineId)
      } catch (error) {
        this.log(`[schedules] ${scheduleId}: the date missed at the quit could not be written`, error)
      }
    }
    this.launching.clear()
    this.letGo()
  }

  private departing(): boolean {
    return this.deps.departing?.() === true
  }

  /** The dates held while worfy went look again: the quit was called off, or the scheduler stopped. */
  private letGo(): void {
    for (const go of this.held.splice(0)) go()
  }

  /** The Mac goes to sleep: the timer stands. */
  suspend(): void {
    this.asleep = true
    this.clear()
  }

  /** The Mac woke: the dates it slept through, the runs that went past their 2 hours meanwhile. */
  resume(): void {
    this.asleep = false
    if (this.started) this.tick('resume')
  }

  /**
   * Run now (worfy-schedules ticket 08): a run of kind «run now» for the moment of the click, through the same start as
   * a date's — its turn in the queue, keep-awake, the 2 hours, the failures in a row — but past the pause of the Project:
   * the person clicked (owner's decision 2026-12-03). The run's own checks stay (ScheduledRuns.start: consent, Limits).
   * Refused, with no line written, for a Schedule that is not Active, one whose run is under way or waits its turn (a
   * date's or a Run now's), and once worfy quits. Moves no date of the rule. Resolves once the Session started, or the
   * run ended before it could; rejects with the reason when nothing started at its turn (paused, deleted, worfy quits).
   */
  runNow(scheduleId: string): Promise<void> {
    if (!this.started || this.departing()) return Promise.reject(new Error(QUITTING))
    const schedule = this.list().find(({ id }) => id === scheduleId)
    if (schedule === undefined) return Promise.reject(new Error(`No schedule with id ${scheduleId}`))
    if (this.deps.store.stateOf(schedule) !== 'Active') return Promise.reject(new Error('Only an Active schedule runs now'))
    if (this.waiting.has(scheduleId) || this.deps.runs.running(scheduleId)) return Promise.reject(new Error('A run of this schedule is under way'))
    // In flight like a date's run (ticket 11): the Windows background stays until it ends; inTurn gives the count back.
    flight(1)
    const clicked = this.deps.now()
    const launched = this.inTurn(schedule, () => this.launch(schedule, 'run now', clicked)).then((notStarted) => {
      if (notStarted !== null) throw new Error(notStarted)
    })
    this.queue = launched.catch((error: unknown) => this.log(`[schedules] ${scheduleId}: the run now could not start`, error))
    return launched
  }

  /**
   * A launch after the one before it; the Schedule counts as waiting until its launch is over. It holds the count of
   * flight() its caller took, and gives it back once no run of it is under way (a run under way gives it back at its
   * end). Answers why nothing was started at its turn, with no line written; null when the run went or wrote its line.
   */
  private inTurn(schedule: Schedule, begin: () => Promise<Launch>): Promise<string | null> {
    this.waiting.set(schedule.id, (this.waiting.get(schedule.id) ?? 0) + 1)
    return this.queue
      .then(begin)
      .then(
        (launch) => {
          if (launch.underWay) return null
          flight(-1)
          return launch.notStarted
        },
        (error: unknown) => {
          flight(-1)
          throw error
        },
      )
      .finally(() => {
        const left = (this.waiting.get(schedule.id) ?? 1) - 1
        if (left > 0) this.waiting.set(schedule.id, left)
        else this.waiting.delete(schedule.id)
      })
  }

  /** Plans the timer anew: a Schedule changed, a run ended. */
  plan(): void {
    this.clear()
    if (!this.started || this.asleep) return
    if (this.settling) return
    this.settle()
    if (this.departing()) return this.tickIn(QUIT_LOOK_MS)
    const now = this.deps.now()
    let next = this.unsettled.size > 0 ? now + RETRY_MS : Infinity
    for (const schedule of this.list()) {
      if (schedule.paused === null) next = Math.min(next, now + MAX_TIMER_MS)
      if (!this.mayRun(schedule) || this.unsettled.has(schedule.id)) continue
      const date = nextOccurrences(schedule.rule, schedule.handledUntil, 1)[0]
      if (date !== undefined) next = Math.min(next, date)
    }
    for (const { at, timingOut } of this.deadlines.values()) if (!timingOut) next = Math.min(next, at)
    if (next === Infinity) return
    const retry = this.failedAt !== null && now - this.failedAt < RETRY_MS
    this.tickIn(next <= now ? (retry ? RETRY_MS : 0) : Math.min(next - now, MAX_TIMER_MS))
  }

  private tickIn(wait: number): void {
    this.timer = (this.deps.setTimer ?? ((run, ms) => setTimeout(run, ms)))(() => {
      this.timer = null
      this.tick('timer')
    }, wait)
  }

  private clear(): void {
    if (this.timer === null) return
    ;(this.deps.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)))(this.timer)
    this.timer = null
  }

  private list(): Schedule[] {
    try {
      return this.deps.store.list()
    } catch (error) {
      this.log('[schedules] the Schedules could not be read', error)
      return []
    }
  }

  /** Not paused and with a date left. Needs Accept may run: the run itself writes «Skipped: consent lost». */
  private mayRun(schedule: Schedule): boolean {
    return schedule.paused === null && this.deps.store.stateOf(schedule) !== 'Finished'
  }

  /**
   * The dates due now and the runs past their 2 hours. `from`: the start of main (the dates passed while worfy was
   * closed), the system's resume (while the Mac slept), or the timer — a date it comes for on time is a run, and one it
   * comes late for was slept through.
   */
  private tick(from: TickSource): void {
    if (!this.started || this.asleep) return
    this.settle(from === 'resume')
    const now = this.deps.now()
    for (const [scheduleId, deadline] of this.deadlines) {
      // Its 2 hours were counted by a clock that was ahead: they count from now at the latest.
      deadline.at = Math.min(deadline.at, now + RUN_LIMIT_MS)
      if (deadline.timingOut || deadline.at > now) continue
      deadline.timingOut = true
      this.log(`[schedules] ${scheduleId}: the run went past 2 hours`)
      void this.deps.runs.timeOut(scheduleId, TIMEOUT_GRACE_MS).catch((error: unknown) => this.log(`[schedules] ${scheduleId}: the run could not be timed out`, error))
    }
    // Every date stays due: for the next start, or for the look after the quit was called off.
    if (this.departing()) return this.plan()
    this.letGo()
    this.failedAt = null
    for (const schedule of this.list()) {
      if (this.unsettled.has(schedule.id)) continue
      try {
        this.due(schedule, now, from)
        this.failing.delete(schedule.id)
      } catch (error) {
        this.failedAt = now
        const cause = causeOf(error)
        if (this.failing.get(schedule.id) === cause) continue
        this.failing.set(schedule.id, cause)
        this.log(`[schedules] ${schedule.id}: the dates due could not be dealt with`, error)
      }
    }
    this.plan()
  }

  /**
   * Learns how far the wall clock was moved since the last look, and moves the marks of the Schedules with it, before
   * anything is planned or run by them. A jump is one of more than CLOCK_SLACK_MS. `woke`: the system slept meanwhile, and a
   * steady clock that stood in the sleep would show it as a jump ahead.
   */
  private settle(woke = false): void {
    if (this.settling) return
    this.settling = true
    try {
      const now = this.deps.now()
      const steady = (this.deps.steady ?? (() => performance.now()))()
      const movedSince = (look: Look): number => now - look.at - (steady - look.steady)
      const before = this.look
      const jump = before === null ? null : movedSince(before)
      // What the steady clock said before a sleep it may have stood in tells nothing any more.
      const lost = before === null || (woke && Math.abs(jump!) > CLOCK_SLACK_MS)
      this.look = { at: now, steady, since: lost || jump! < -CLOCK_SLACK_MS ? steady : before.since }
      const left = new Map<string, Look | null>()
      const clicks = new Map<string, Click>()
      for (const schedule of this.list()) {
        const known = this.clicks.get(schedule.id)
        // Every click is followed by a look at once: a new one was made by the clock as it is now.
        const click: Click = lost ? { at: schedule.clickedAt, steady: null } : known !== undefined && known.at === schedule.clickedAt ? known : { at: schedule.clickedAt, steady: schedule.clickedAt === undefined ? null : steady - (now - schedule.clickedAt) }
        clicks.set(schedule.id, click)
        if (known?.at !== click.at) this.skipped.delete(schedule.id)
        if (lost || jump! > CLOCK_SLACK_MS) this.earlier.add(schedule.id)
        // At the first look nothing is known: a mark in the future goes back to now, one of before may have passed again.
        const look = this.unsettled.has(schedule.id) ? (this.unsettled.get(schedule.id) ?? null) : before
        const moved = look === null ? null : movedSince(look)
        const clicked = click.steady === null ? null : { steady: click.steady, now: Math.round(now - (steady - click.steady)) }
        try {
          if (moved !== null && moved < -CLOCK_SLACK_MS) this.setBack(schedule, Math.max(look!.at + moved, clicked?.now ?? 0), moved)
          else if (schedule.handledUntil > now + CLOCK_SLACK_MS) this.setBack(schedule, now, 0)
          else if (moved === null || moved > CLOCK_SLACK_MS) this.wentAhead(schedule, now, woke ? null : look, moved ?? 0, clicked)
        } catch (error) {
          left.set(schedule.id, woke ? null : look)
          this.log(`[schedules] ${schedule.id}: its mark could not be moved with the clock`, error)
        }
      }
      this.unsettled = left
      this.clicks = clicks
    } finally {
      this.settling = false
    }
  }

  /**
   * The clock was set back by `moved` (negative), or was ahead when worfy ran last (0: by how much is not known): the dates
   * after `looked`, the last look or a click since by the clock as it is now, are still to come, but for those that had
   * their run. So are those the Schedule skipped as the clock jumped ahead (wentAhead), as far as the clock went back again,
   * but for those that passed while it ran by the clock ahead: each of its runs stands for the time it ran in.
   */
  private setBack(schedule: Schedule, looked: number, moved: number): void {
    const { id, rule, handledUntil } = schedule
    const ran = this.ranDates(id)
    let back = Math.min(handledUntil, looked)
    const skipped = this.skipped.get(id)
    const to = skipped === undefined ? 0 : Math.max(skipped.from, Math.max(skipped.to, this.ranUntil(schedule, ran)) + moved)
    if (skipped !== undefined && datesUpTo(rule, to, Math.min(skipped.to, back), ran) !== null) back = to
    const until = this.pastRuns(schedule, back, ran)
    if (until < handledUntil) {
      this.log(`[schedules] ${id}: the clock was set back: its dates count from ${new Date(until).toISOString()} again`)
      this.deps.store.takeBack(id, until)
    }
    if (skipped !== undefined) this.skipped.set(id, { from: skipped.from, to })
  }

  /**
   * The clock jumped ahead by `moved` since `look` (null: not known). It was behind for a while, so these dates get no run:
   * - up to a mark the Schedule keeps that has passed by the new clock: it was the mark before the clock went back;
   * - before the person's last click, `clicked.now` by the new clock (null: not known);
   * - of a Schedule clicked by the clock that was behind (not set back since), those that passed until its last date dealt
   *   with, though it names an earlier one: a run by that clock stands for them (worfy-polish ticket 570), or the Schedule
   *   would run once more for time it has had its runs for.
   * What the last two skip is taken back when the clock is (setBack): it was right before, and jumped ahead by mistake.
   */
  private wentAhead(schedule: Schedule, now: number, look: Look | null, moved: number, clicked: { steady: number; now: number } | null): void {
    const { id, takenBack = [], handledUntil, clickedAt, resumedAt } = schedule
    const former = Math.max(handledUntil, ...takenBack.map((mark) => mark.handledUntil).filter((at) => at <= now + CLOCK_SLACK_MS))
    const behind = look !== null && clicked !== null && clicked.steady >= look.since && clicked.steady <= look.steady
    const until = Math.max(former, clicked?.now ?? 0, behind ? handledUntil + moved : 0)
    if (until <= handledUntil) return
    this.deps.store.moveOn(id, until, resumedAt === clickedAt ? clicked?.now : undefined)
    if (until > former) this.skipped.set(id, { from: Math.min(former, this.skipped.get(id)?.from ?? former), to: until })
  }

  /** The dates of the Schedule up to `until` are dealt with; the first time after a start or a jump of the clock ahead the mark before stays kept. */
  private markHandled(id: string, until: number): void {
    this.deps.store.markHandled(id, until, this.earlier.has(id))
    this.earlier.delete(id)
  }

  /** The dates of the Schedule that had their run, or wait for its turn. */
  private ranDates(scheduleId: string): ReadonlySet<number> {
    const waiting = [...this.launching].flatMap((each) => (each.scheduleId === scheduleId ? [each.plannedAt] : []))
    return new Set([...waiting, ...this.deps.store.history(scheduleId).filter(ranItsDate).map(({ plannedAt }) => plannedAt)])
  }

  /** The time the runs of the dates dealt with stand up to, by the clock they went by: the last date, or its later start. 0 without one. */
  private ranUntil({ id, handledUntil }: Schedule, ran: ReadonlySet<number>): number {
    const starts = this.deps.store.history(id).flatMap((line) => (ran.has(line.plannedAt) && line.plannedAt <= handledUntil && line.startedAt !== null ? [line.startedAt] : []))
    return Math.max(0, ...[...ran].filter((date) => date <= handledUntil), ...starts)
  }

  /** `until`, moved past the dates right after it that had their run: the next date is one still to run. */
  private pastRuns({ rule }: Schedule, until: number, ran: ReadonlySet<number>): number {
    let past = until
    for (;;) {
      const next = nextOccurrences(rule, past, 1)[0]
      if (next === undefined || !ran.has(next)) return past
      past = next
    }
  }

  /** The dates of one Schedule up to now. */
  private due(schedule: Schedule, now: number, from: TickSource): void {
    if (!this.mayRun(schedule)) return
    const passed = datesUpTo(schedule.rule, schedule.handledUntil, now)
    if (passed === null) return
    // Only a clock that was ahead leaves a run of a date that is still to come.
    const ran = this.ranDates(schedule.id)
    const until = this.pastRuns(schedule, passed.latest, ran)
    const dates = datesUpTo(schedule.rule, schedule.handledUntil, now, ran)
    if (dates === null) {
      this.markHandled(schedule.id, until)
      return
    }
    // In flight before the date is marked dealt with: a Once is Finished from then on, while its run is still to come
    // (worfy-schedules ticket 11). A run queued keeps the count until it ends (enqueue); anything else gives it back here.
    flight(1)
    let queued = false
    try {
      queued = this.dealWith(schedule, dates, until, now, from)
    } finally {
      if (!queued) flight(-1)
    }
  }

  /** The dates of one Schedule found due, dealt with up to `until`; answers whether a run was queued. */
  private dealWith(schedule: Schedule, { count, first, latest }: DueDates, until: number, now: number, from: TickSource): boolean {
    // Dealt with only after what may fail (the history, the «Missed» line), or the date would be lost; and right before
    // its run is queued, which cannot fail: a mark that fails queues nothing, so a date never gets a second run.
    const handled = (): void => {
      this.markHandled(schedule.id, until)
      this.reasons.delete(schedule.id)
    }
    // A try after a failed one comes from the timer: the reason is the one its first try found.
    const kept = this.reasons.get(schedule.id)
    const reason: MissedReason = kept?.first === first ? kept.reason : from === 'start' ? 'worfy closed' : 'Mac asleep'
    this.reasons.set(schedule.id, { first, reason })
    if (this.deps.store.stateOf(schedule) === 'Needs Accept') {
      // Its consent is gone, and the newest line says so already: one «consent lost» is enough until the next Accept.
      const [newest] = this.deps.store.history(schedule.id)
      if (newest?.outcome?.kind === 'skipped' && newest.outcome.reason === 'consent lost') {
        handled()
        return false
      }
    }
    if (from === 'timer' && count === 1 && now - latest <= ON_TIME_MS) {
      handled()
      this.enqueue(schedule, 'scheduled', latest)
      return true
    }
    if (now - latest <= CATCH_UP_MS) {
      if (count > 1) this.missed(schedule, first, count - 1, reason, now)
      handled()
      this.enqueue(schedule, 'catch-up', latest)
      return true
    }
    const line = this.missed(schedule, first, count, reason, now)
    handled()
    this.deps.runs.tell(schedule.id, { kind: 'missed-long', count }, line.id)
    return false
  }

  /** A line «Missed (N)»; dates tried again after a failed mark keep the one line they have, and its reason. */
  private missed(schedule: Schedule, first: number, count: number, found: MissedReason, now: number, lineId?: string): ScheduledRun {
    const written = this.deps.store.history(schedule.id).find((each) => each.outcome?.kind === 'missed' && each.plannedAt === first)
    const reason = written?.outcome?.kind === 'missed' ? written.outcome.reason : found
    const line: ScheduledRun = { ...emptyLine(first, 'scheduled', written?.id ?? lineId), endedAt: now, outcome: { kind: 'missed', reason, count } }
    this.deps.store.putRun(schedule.id, line)
    this.log(`[schedules] ${schedule.id}: missed ${count} (${reason})`)
    return line
  }

  /** Queues the run; it holds the count of flight() due() took, and gives it back once no run of it is under way. */
  private enqueue(schedule: Schedule, kind: ScheduledRun['kind'], plannedAt: number): void {
    const date = { scheduleId: schedule.id, plannedAt, lineId: randomUUID() }
    this.launching.add(date)
    this.queue = this.inTurn(schedule, () => this.launch(schedule, kind, plannedAt, date.lineId))
      .then(
        () => undefined,
        (error: unknown) => this.log(`[schedules] ${schedule.id}: the run could not start`, error),
      )
      .finally(() => this.launching.delete(date))
  }

  /**
   * One run: the pause of the Project (not for a Run now), keep-awake, the run, its 2 hours, the failures in a row at its
   * end. Answers whether the run is under way (then its end gives back the count of flight()); when it is not, why
   * nothing was started at its turn, with no line written, or null when it wrote its line. `lineId`: the id of the
   * date's line (`launching`); a Run now has none.
   */
  private async launch(due: Schedule, kind: ScheduledRun['kind'], plannedAt: number, lineId?: string): Promise<Launch> {
    // Read again at its turn: the run before it may have taken a while (a slow fetch), and meanwhile worfy may quit, or
    // the person pause or delete the Schedule. The date stays dealt with (at a quit stop() wrote its line); nothing starts.
    while (this.started && this.departing()) {
      if (kind === 'run now') return { underWay: false, notStarted: QUITTING }
      // Not given up yet: the quit may be called off. stop() writes its line.
      this.plan()
      await new Promise<void>((go) => this.held.push(go))
    }
    if (!this.started) return { underWay: false, notStarted: QUITTING }
    const schedule = this.list().find((each) => each.id === due.id)
    if (schedule === undefined || schedule.paused !== null) {
      this.log(`[schedules] ${due.id}: paused or deleted before its run started`)
      return { underWay: false, notStarted: 'The schedule was paused or deleted before its run started' }
    }
    if (kind !== 'run now' && this.deps.projectPaused(schedule.projectId)) {
      this.deps.store.putRun(schedule.id, { ...emptyLine(plannedAt, kind, lineId), endedAt: this.deps.now(), outcome: { kind: 'skipped', reason: 'Project is paused' } })
      this.log(`[schedules] ${schedule.id}: skipped, the Project is paused`)
      return { underWay: false, notStarted: null }
    }
    return this.underWay(schedule, () => this.deps.runs.start(schedule.id, kind, plannedAt, lineId))
  }

  /**
   * A run that `begin` starts or continues, from then on: keep-awake, its 2 hours from its first start, the failures in a
   * row at its end. Answers whether it is under way (then its end gives back the count of flight()).
   */
  private async underWay(schedule: Schedule, begin: () => Promise<RunStarted>): Promise<Launch> {
    const awake = this.deps.keepAwake()
    awake.start()
    let started: RunStarted
    try {
      started = await begin()
    } catch (error) {
      awake.stop()
      throw error
    }
    if (started.line.outcome !== null) {
      awake.stop()
      this.ended(schedule.id, started.line)
      return { underWay: false, notStarted: null }
    }
    // A run under way is the only one of its Schedule (ScheduledRuns.start refuses a second): one deadline each.
    this.deadlines.set(schedule.id, { at: (started.line.startedAt ?? this.deps.now()) + RUN_LIMIT_MS, timingOut: false })
    this.plan()
    void started.ended
      .then((line) => this.ended(schedule.id, line))
      .catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the end of run ${started.line.id} was not seen`, error))
      .finally(() => {
        awake.stop()
        this.deadlines.delete(schedule.id)
        this.plan()
      })
      .finally(() => flight(-1))
    return { underWay: true }
  }

  /** A run ended: the third failure in a row pauses the Schedule. */
  private ended(scheduleId: string, line: ScheduledRun): void {
    if (!failed(line)) return
    try {
      const before = this.deps.store.list().find((each) => each.id === scheduleId)
      if (before === undefined || before.paused !== null) return
      if (failuresInRow(this.deps.store.history(scheduleId), before.resumedAt, this.deps.now()) < FAILURES_TO_PAUSE) return
      this.deps.store.pause(scheduleId, { kind: 'failures' })
      this.log(`[schedules] ${scheduleId}: paused after ${FAILURES_TO_PAUSE} failed runs`)
      this.deps.runs.tell(scheduleId, { kind: 'paused-after-failures' }, line.id)
    } catch (error) {
      this.log(`[schedules] ${scheduleId}: the failures in a row could not be counted`, error)
    }
  }

  private log(message: string, error?: unknown): void {
    if (this.deps.log !== undefined) this.deps.log(message, error)
    else if (error === undefined) console.info(message)
    else console.warn(message, error)
  }
}

/** A line of history before anything happened to it. */
function emptyLine(plannedAt: number, kind: ScheduledRun['kind'], id: string = randomUUID()): ScheduledRun {
  return { id, plannedAt, kind, startedAt: null, endedAt: null, outcome: null, sessionId: null, nodeId: null, worktree: null, branch: null, pr: null }
}

/** The system's sleep, as Electron's powerMonitor tells it. */
export interface PowerEvents {
  on(event: 'suspend' | 'resume', listener: () => void): unknown
  removeListener?(event: 'suspend' | 'resume', listener: () => void): unknown
}

/** Passes the system's `suspend` and `resume` to `scheduler`; answers a function that stops it. */
export function followPower(scheduler: Pick<ScheduleScheduler, 'suspend' | 'resume'>, power: PowerEvents): () => void {
  const suspend = (): void => scheduler.suspend()
  const resume = (): void => scheduler.resume()
  power.on('suspend', suspend)
  power.on('resume', resume)
  return () => {
    power.removeListener?.('suspend', suspend)
    power.removeListener?.('resume', resume)
  }
}
