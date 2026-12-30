// Auto-continue of a manual turn of the Orchestrator, outside an Autopilot run (worfy-retry ticket 06,
// spec Q5 (a)): at night the Orchestrator often runs Waves by itself, with background agents, and a turn
// that ends with a temporary API error or a refusal by the Limits would otherwise wait for a person.
//
// The module follows the events of each Project's Orchestrator Session (SessionRegistry.observe; which
// Session is whose comes from the Orchestrators' views, `publish`) and, with Auto-continue on for the
// Project, does what an Autopilot run does in run.ts, with the same parts:
// - a temporary API error (turnFailureKind): TurnRetry (src/main/autopilot/turn-retry.ts) decides by the
//   plan of src/shared/agent/continue-plan.ts — 1, 5, 15, 30, 60 minutes, five in a row, no retry while an
//   external call of the turn has no result — and its timer sends retryText into the Session;
// - a refusal by the Limits (LimitsWait.hitOf, checked first): LimitsWait (src/main/autopilot/limits-wait.ts)
//   waits for the reset of the window the Vendor reported, or tries again every RECHECK_MS without one, a
//   reset more than 24 h away included (the switch is on: spec Q8 (c)), and sends continueText.
// The original message is never sent again: the continuation is a new message in the same Session.
//
// It stays silent while a run owns the Session (it runs unattended): the run answers then (spec, risk 6).
// A message of a person during the wait (a `prompt`; worfy's own continuation has ended its wait before it
// goes) takes the continuation's place: the wait ends, and that turn's end decides. A turn under way when
// the timer fires (a background task's task-notification) does the same. The switch turned off, the
// Session closed or the app quit cancel the wait; nothing goes out. Only a restart worfy makes itself, into an Update,
// keeps the waits for the Limits (limitsWaits, src/main/update/limits-waits.ts), and the start after waits on
// (restoreLimitsWait; worfy-polish ticket 447).
//
// A turn starts with the Session going `busy`, or with its `prompt` just before: a turn Claude Code starts
// itself (a task-notification) has no `prompt`. Each start drops the calls and the Limits news of the turn
// before, so a later turn is judged by its own calls and its own Limits status only.
//
// While the Project is paused (src/main/projects/pause.ts, worfy-polish ticket 183) nothing goes either: the pause is
// asked when the continuation would go, not when its timer was set. A wait whose time comes then stays, held, and the
// lift of the pause fires it once more under the same guards; Cancel, a person's message, the switch, a run or the
// close of the Session end it as any wait, and Retry now sends it. A turn under way is not touched.
//
// What it does is told in the Orchestrator's transcript as worfy's own `notice` lines, which the model
// does not get: «worfy: API error 529, retry 2 of 5 at 14:20», «worfy: sent "continue" (retry 2 of 5)»,
// «worfy: not retried: `git push …` may or may not have run», «worfy: waiting for the Limits, resumes
// 14:20». A line goes after the event it tells of has reached the windows (the registry tells its
// observers first, the window's sink after them). A notice lives in the live Session's events only: worfy
// writes nothing into Claude Code's transcript (ADR-0005), so after a restart of the app the lines are gone.
//
// On a Vendor other than Claude (Codex) the windows are read anew before a continuation after the Limits,
// as a run reads them (LimitsWait.stillRefused, spec Q7 (a); worfy-retry ticket 08): the free read of
// account/rateLimits/read, no model tokens. A window still used up waits again, and nothing goes out.
//
// The wait of each Project (wait()) is what the countdown in the Orchestrator's chat shows (ticket 07);
// observeWaits() tells of each change, and its buttons are retryNow() (the continuation at once, as at the
// timer) and cancel() (the wait ends, nothing is sent).
//
// shortcut: no keep-awake during a manual wait, a Mac that sleeps continues at its first wake after the
// time (the wall-clock timer); redo when the owner wants a manual Limits wait to keep the Mac awake.
import { MAX_RETRIES } from '../../shared/agent/continue-plan'
import type { AgentEvent } from '../../shared/agent/events'
import type { LimitsState, LimitWindow } from '../../shared/agent/limits'
import { noticeTime, type NoticeTime } from '../../shared/agent/quoting-notices'
import { turnFailureKind, type TransientError } from '../../shared/agent/turn-failure'
import { listsWindows } from '../../shared/autopilot/budget-window'
import { RATE_LIMITED_WORDS, type LimitsHit } from '../../shared/autopilot/resume-at'
import type { OrchestratorView } from '../../shared/ipc/orchestrator'
import { UNNAMED_VENDOR, type VendorId } from '../../shared/vendors/vendor'
import { LimitsWait, type VendorUsage } from '../autopilot/limits-wait'
import { TurnRetry } from '../autopilot/turn-retry'
import { observeSessionLimits } from './limits'
import type { EventSink, Session } from './session'

export interface OrchestratorContinueDeps {
  /** Gets every event of every Session (SessionRegistry.observe); answers the unsubscribe. */
  observe(sink: EventSink): () => void
  /** The live Session `sessionId` (SessionRegistry.get); throws when it is gone. */
  session(sessionId: string): Pick<Session, 'send' | 'notice' | 'state' | 'unattended'>
  /** Whether Auto-continue is on for the Project (autoContinueOn of src/main/settings/store.ts). */
  enabled(projectId: string): boolean
  /** Calls `listener` on each change of the settings where the switch lives; answers the unsubscribe. */
  observeSettings?(listener: () => void): () => void
  /** Whether the Project is paused now (ProjectStore.paused): a fired wait is held then (worfy-polish ticket 183). */
  paused?(projectId: string): boolean
  /** Calls `listener` when a Project was paused or resumed; answers the unsubscribe. */
  observePause?(listener: () => void): () => void
  /** The Limits state of the Claude Code account the Project's Orchestrator runs under, whichever the Project names by now (LimitsTracker.snapshot). */
  limits(projectId?: string): LimitsState
  /** The windows of a Vendor other than Claude as last read, of the account the Orchestrator runs under (LimitsTracker.windowsOf); null when unknown. */
  windows?(vendor: string, projectId?: string): readonly LimitWindow[] | null
  /** Reads the Limits anew before a continuation after the Limits (refreshAppUsage); without it the windows known decide. */
  usage?: VendorUsage
  /** The clock, in milliseconds; tests pass a fixed one. */
  now?(): number
  /** Calls `fire` once at the wall time `at`; answers the cancel (default wallTimer). */
  schedule?(at: number, fire: () => void): () => void
  /** A random number in [0, 1) for the spread of a pause (default Math.random). */
  random?(): number
}

/** What a Project's Orchestrator waits for, for the countdown in its chat (worfy-retry ticket 07). */
export type ContinueWait =
  /** A continuation after a temporary API error: retry `attempt` of `of`, sent at `until` (ms). */
  | { kind: 'retry'; attempt: number; of: number; error: TransientError; until: number }
  /**
   * A continuation after a refusal by the Limits: `window` resets (null: none reported), sent at `until` (ms).
   * `rateLimited`: after a passing 429 of the API instead (worfy-polish ticket 419).
   */
  | { kind: 'limits'; window: string | null; until: number; rateLimited?: true }

/** A wait for the Limits as another run of the app goes on with it. */
export interface LimitsWaitRecord {
  projectId: string
  vendor: VendorId
  /** When the continuation goes, and since when the Orchestrator waits (null: not known), in ms. */
  until: number
  since: number | null
  window: string | null
  far: boolean
  rateLimited: boolean
  /** When the first refusal came that got a try (LimitsWait.tried); absent when none did, and in a record of an older worfy. */
  triedAt?: number | undefined
}

/** One Project's Orchestrator: its current Session and what waits on it. */
interface Entry {
  projectId: string
  sessionId: string
  vendor: VendorId
  retry: TurnRetry
  limits: LimitsWait
  unwatch: () => void
  /** A turn of the Session goes on: it started (`prompt` or `busy`) and has not ended. */
  inTurn: boolean
  /**
   * The wait whose time came while the Project was paused, or before its Session was ready after a start of worfy, by its
   * id: the lift of the pause, or the ready Session, fires it once more.
   */
  held: Wait | null
}

/** One wait of an entry: which of its two, and the id that tells it from a later one. */
interface Wait {
  kind: 'retry' | 'limits'
  id: number
}

/** The temporary error in the words of a transcript line. */
const ERROR_WORDS: Record<TransientError, string> = {
  'api-500': 'API error 500',
  'api-502': 'API error 502',
  'api-503': 'API error 503',
  'api-504': 'API error 504',
  overloaded: 'API error 529',
  connection: 'API connection lost',
  timeout: 'API request timed out',
  stream: 'API response stream broke off',
}

/** Auto-continue of the manual turns of every Project's Orchestrator. */
export class OrchestratorContinue {
  private readonly entries = new Map<string, Entry>()
  private readonly cleanups: (() => void)[] = []
  private readonly now: () => number
  private readonly waitListeners = new Set<(projectId: string) => void>()
  /** The wait of each Project as last told to the listeners of observeWaits, as JSON. */
  private readonly told = new Map<string, string>()

  constructor(private readonly deps: OrchestratorContinueDeps) {
    this.now = deps.now ?? Date.now
    this.cleanups.push(
      deps.observe((sessionId, event) => {
        this.onEvent(sessionId, event)
        this.tell()
      }),
    )
    const unobserve = deps.observeSettings?.(() => {
      this.settingsChanged()
      this.tell()
    })
    if (unobserve !== undefined) this.cleanups.push(unobserve)
    const unpause = deps.observePause?.(() => {
      this.pauseChanged()
      this.tell()
    })
    if (unpause !== undefined) this.cleanups.push(unpause)
  }

  /** A new view of an Orchestrator (Orchestrators' `publish`): which Session is the Project's now. */
  view(view: OrchestratorView): void {
    if (view.sessionId === null) return
    const entry = this.entries.get(view.projectId)
    if (entry !== undefined) {
      entry.sessionId = view.sessionId
      entry.vendor = view.vendor ?? entry.vendor
      return
    }
    this.entries.set(view.projectId, this.entry(view.projectId, view.sessionId, view.vendor ?? UNNAMED_VENDOR))
  }

  /**
   * The Session of the Project's Orchestrator as its views last named it; null before the first. The closed list of
   * the Assistant (worfy-assistant ticket 08) wakes it, and leaves its refused turns to this module.
   */
  sessionOf(projectId: string): string | null {
    return this.entries.get(projectId)?.sessionId ?? null
  }

  /** What the Project's Orchestrator waits for to be continued; null when nothing waits. */
  wait(projectId: string): ContinueWait | null {
    const entry = this.entries.get(projectId)
    if (entry === undefined) return null
    const failed = entry.retry.failed
    const retry = entry.retry.retry
    if (entry.retry.until !== null && failed !== null && retry !== null) return { kind: 'retry', attempt: retry.attempt, of: retry.of, error: failed.error, until: entry.retry.until }
    if (entry.limits.until !== null) return { kind: 'limits', window: entry.limits.window, until: entry.limits.until, ...(entry.limits.rateLimited ? { rateLimited: true as const } : {}) }
    return null
  }

  /** Calls `listener` with a Project's id whenever what its Orchestrator waits for (wait()) changes; answers the unsubscribe. */
  observeWaits(listener: (projectId: string) => void): () => void {
    this.waitListeners.add(listener)
    return () => void this.waitListeners.delete(listener)
  }

  /**
   * Retry now (worfy-retry ticket 07): the continuation the Project waits to send after an API error goes
   * at once, as at its timer — the same attempt, and the timer sends nothing after it. A person asks for
   * it, so a paused Project does not hold it. Answers whether a retry waited.
   */
  retryNow(projectId: string): boolean {
    const entry = this.entries.get(projectId)
    if (entry === undefined || entry.retry.until === null) return false
    this.continueRetry(entry, null)
    this.tell()
    return true
  }

  /**
   * Cancel (worfy-retry ticket 07): the Project's wait — a retry or the Limits — ends and nothing is sent;
   * the next failure is the first of a new count. Answers whether anything waited.
   */
  cancel(projectId: string): boolean {
    const entry = this.entries.get(projectId)
    if (entry === undefined || !this.waiting(entry)) return false
    this.drop(entry)
    this.notice(entry, 'worfy: the wait was cancelled; nothing was sent')
    this.tell()
    return true
  }

  /** The waits for the Limits that go on now, each with the Session of this run that waits (`sessionId`). */
  limitsWaits(): (LimitsWaitRecord & { sessionId: string })[] {
    return [...this.entries.values()].flatMap(({ projectId, sessionId, vendor, limits }) =>
      limits.until === null ? [] : [{ projectId, sessionId, vendor, until: limits.until, since: limits.began, window: limits.window, far: limits.far, rateLimited: limits.rateLimited, ...(limits.tried === null ? {} : { triedAt: limits.tried }) }],
    )
  }

  /**
   * Waits on for the Limits as before a restart worfy made itself; the Project's Orchestrator is open on the session that
   * was refused. A time that has passed meanwhile fires at once. Answers false, and changes nothing, when Auto-continue
   * is off by now, a run owns the Session, or it works or waits already.
   */
  restoreLimitsWait(record: LimitsWaitRecord): boolean {
    const entry = this.entries.get(record.projectId)
    if (entry === undefined || entry.inTurn || this.waiting(entry) || this.owned(entry) || !this.deps.enabled(record.projectId)) return false
    entry.limits.restore(record.window, record.far, record.rateLimited, record.since, record.since, record.triedAt ?? null)
    this.waitForLimits(entry, record.until, record.window !== null)
    this.tell()
    return true
  }

  /** Cancels every wait and follows nothing more. */
  stop(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup()
    for (const entry of this.entries.values()) {
      this.drop(entry)
      entry.unwatch()
    }
    this.entries.clear()
  }

  private entry(projectId: string, sessionId: string, vendor: VendorId): Entry {
    const send = (id: string, text: string): void => {
      this.deps.session(id).send(text, [], { own: true })
    }
    const timing = {
      ...(this.deps.now === undefined ? {} : { now: this.deps.now }),
      ...(this.deps.schedule === undefined ? {} : { schedule: this.deps.schedule }),
    }
    const retry = new TurnRetry({ enabled: (id) => this.deps.enabled(id), send, ...timing, ...(this.deps.random === undefined ? {} : { random: this.deps.random }) }, projectId)
    const limits = new LimitsWait(
      {
        state: (project) => this.deps.limits(project),
        observeSession: (isSession, listener, onModel) => observeSessionLimits((sink) => this.deps.observe(sink), isSession, listener, onModel),
        send,
        ...(this.deps.windows === undefined ? {} : { windows: this.deps.windows }),
        ...timing,
      },
      projectId,
      () => entry.vendor,
    )
    const entry: Entry = { projectId, sessionId, vendor, retry, limits, unwatch: () => undefined, inTurn: false, held: null }
    entry.unwatch = limits.watch((id) => id === entry.sessionId)
    return entry
  }

  private entryOf(sessionId: string): Entry | null {
    for (const entry of this.entries.values()) if (entry.sessionId === sessionId) return entry
    return null
  }

  private onEvent(sessionId: string, event: AgentEvent): void {
    if (event.type === 'notice') return
    const entry = this.entryOf(sessionId)
    if (entry === null) return
    if (event.type === 'state' && event.state === 'closed') {
      entry.inTurn = false
      this.drop(entry)
      return
    }
    // A run owns the Session: it answers the Session's errors itself, and nothing of this module waits.
    // The turns and their calls are still followed: a run that gives the Session back during a turn
    // leaves that turn's end to this module, with the calls the turn made while the run had it.
    const owned = this.owned(entry)
    if (owned) this.drop(entry)
    switch (event.type) {
      case 'prompt':
        // worfy's own continuation has ended its wait before it went: a prompt that finds one is a
        // person's, whose turn takes the continuation's place, and its end decides.
        this.turnStarted(entry)
        entry.retry.cancel()
        entry.limits.cancel()
        return
      case 'state':
        if (event.state === 'busy' && !entry.inTurn) this.turnStarted(entry)
        else if (event.state === 'idle' || event.state === 'error' || event.state === 'starting') entry.inTurn = false
        // The Session is ready, or did not start: what waited for that is decided on, after this event.
        if ((event.state === 'idle' || event.state === 'error') && entry.held !== null) {
          queueMicrotask(() => {
            this.pauseChanged()
            this.tell()
          })
        }
        return
      case 'result':
        entry.inTurn = false
        if (!owned) this.turnEnded(entry, event)
        return
      case 'tool_use':
      case 'tool_result':
        entry.retry.observe(event)
        return
      default:
        return
    }
  }

  /** A turn of the Session began: the calls and the Limits news of the turn before are no longer its. */
  private turnStarted(entry: Entry): void {
    entry.inTurn = true
    entry.retry.turnStarted()
    entry.limits.turnStarted()
  }

  /** The end of a manual turn: with the switch on, a temporary error or a refusal waits for its continuation. */
  private turnEnded(entry: Entry, event: Extract<AgentEvent, { type: 'result' }>): void {
    const message = event.error ?? (event.isError ? event.text : null)
    // The refusal is told by the Limits status of this turn, so it is read now; the Limits go first (spec, risk 3).
    const hit = entry.limits.hitOf({ isError: event.isError, interrupted: event.interrupted, message })
    const failure = turnFailureKind({ vendor: entry.vendor, isError: event.isError, interrupted: event.interrupted, error: message, terminalReason: event.terminalReason })
    const actions = failure.kind === 'transient' ? entry.retry.actions() : []
    if (!this.deps.enabled(entry.projectId)) {
      this.drop(entry)
      return
    }
    if (hit !== null) {
      entry.retry.cancel()
      this.limitsHit(entry, hit)
      return
    }
    entry.limits.passed()
    if (failure.kind === 'none') {
      entry.retry.passed()
      return
    }
    const decision = entry.retry.decide(failure, actions)
    if (decision.kind === 'retry' && failure.kind === 'transient') {
      entry.retry.wait(decision, { error: failure.error, actions, message }, (id) => {
        this.retryFired(entry, id)
        this.tell()
      })
      const time = noticeTime(entry.retry.until ?? this.now(), this.now())
      this.notice(entry, `worfy: ${ERROR_WORDS[failure.error]}, retry ${decision.attempt} of ${decision.of} at ${time.words}`, () => this.waiting(entry), time)
      return
    }
    entry.retry.passed()
    if (decision.kind !== 'refused') return
    if (decision.reason === 'in-flight') {
      const list = decision.inFlight.map((action) => `\`${action.description}\``).join(', ')
      this.notice(entry, `worfy: not retried: ${list} may or may not have run`)
    } else if (decision.reason === 'cap') {
      this.notice(entry, `worfy: not retried: gave up after ${MAX_RETRIES} retries`)
    }
  }

  private limitsHit(entry: Entry, hit: LimitsHit): void {
    // The switch is on: a reset more than 24 h away is waited for too (spec Q8 (c)).
    const plan = entry.limits.plan(hit, true)
    if (plan.kind === 'quota') {
      entry.limits.passed()
      this.notice(entry, 'worfy: not continued: the Limits refused the turn by a quota, and nothing resets')
      return
    }
    if (plan.kind === 'give-up') {
      entry.limits.passed()
      this.notice(entry, `worfy: not continued: ${plan.reason}`)
      return
    }
    this.waitForLimits(entry, plan.at, plan.kind === 'at')
  }

  /** Sets the timer of a Limits wait and tells of it; `reset`: `until` goes by a reset the Vendor reported. */
  private waitForLimits(entry: Entry, until: number, reset: boolean): void {
    const id = entry.limits.wait(until, () => {
      this.limitsFired(entry, id)
      this.tell()
    })
    const time = noticeTime(until, this.now())
    const why = entry.limits.rateLimited ? RATE_LIMITED_WORDS : 'waiting for the Limits, no reset time reported'
    this.notice(entry, reset ? `worfy: waiting for the Limits, resumes ${time.words}` : `worfy: ${why}, next try at ${time.words}`, () => this.waiting(entry), time)
  }

  private retryFired(entry: Entry, id: number): void {
    if (entry.retry.isCurrent(id)) this.continueRetry(entry, id)
  }

  /** The retry the entry waits for (by its timer: wait `id`; asked by a person: null) goes now, if its Session is ready for it (ready). */
  private continueRetry(entry: Entry, id: number | null): void {
    const session = this.ready(entry, id === null ? null : { kind: 'retry', id })
    if (session === null) return
    const retry = entry.retry.retry
    const text = entry.retry.resume()
    if (this.send(entry, session, text) && retry !== null) this.notice(entry, `worfy: sent "continue" (retry ${retry.attempt} of ${retry.of})`)
  }

  private limitsFired(entry: Entry, id: number): void {
    if (!entry.limits.isCurrent(id)) return
    // Claude reads nothing: the continuation goes at once, as before worfy-retry ticket 08.
    if (!listsWindows(entry.vendor)) return this.limitsResume(entry, id, null)
    if (this.ready(entry, { kind: 'limits', id }) === null) return
    // A person, the switch, a run, the pause or the quit may end or hold the wait while the windows are read.
    void entry.limits.stillRefused(entry.vendor, this.deps.usage).then((again) => {
      if (entry.limits.isCurrent(id)) this.limitsResume(entry, id, again)
    })
  }

  /** The Limits wait `id` is over: `again` (a window the fresh read still finds used up) waits once more, else the continuation goes. */
  private limitsResume(entry: Entry, id: number, again: LimitsHit | null): void {
    const session = this.ready(entry, { kind: 'limits', id })
    if (session === null) return
    if (again !== null) {
      this.limitsHit(entry, again)
      return
    }
    const text = entry.limits.resume()
    if (this.send(entry, session, text)) this.notice(entry, entry.limits.rateLimited ? `worfy: sent "continue" after the wait: ${RATE_LIMITED_WORDS}` : 'worfy: sent "continue" after the Limits wait')
  }

  /**
   * The Session a fired wait sends to, or null: the wait ends without a message when the Session is
   * gone, a run owns it, the switch is off, or a turn is under way (that turn's end decides). While the Project
   * is paused, or its Session is still being started, the wait `wait` is held, not ended: the lift of the pause, or the
   * end of the start, fires it once more (pauseChanged). Null for a continuation a person asked for, which nothing holds.
   */
  private ready(entry: Entry, wait: Wait | null): ReturnType<OrchestratorContinueDeps['session']> | null {
    let session: ReturnType<OrchestratorContinueDeps['session']>
    try {
      session = this.deps.session(entry.sessionId)
    } catch {
      this.drop(entry)
      return null
    }
    if (session.unattended) {
      this.drop(entry)
      return null
    }
    if (!this.deps.enabled(entry.projectId)) {
      this.drop(entry)
      this.notice(entry, 'worfy: Auto-continue is off; nothing was sent')
      return null
    }
    if (session.state === 'starting' && wait !== null) {
      entry.held = wait
      return null
    }
    if (session.state !== 'idle') {
      entry.retry.cancel()
      entry.limits.cancel()
      this.notice(entry, 'worfy: a turn is under way; nothing was sent, its end decides')
      return null
    }
    if (wait !== null && this.deps.paused?.(entry.projectId) === true) {
      entry.held = wait
      this.notice(entry, 'worfy: the Project is paused; the continuation goes when it is resumed', () => this.waiting(entry))
      return null
    }
    return session
  }

  /** A Project was paused or resumed, or a Session has started: the wait whose time came meanwhile fires once more, if it still goes on. */
  private pauseChanged(): void {
    for (const entry of this.entries.values()) {
      const held = entry.held
      if (held === null || this.deps.paused?.(entry.projectId) === true) continue
      entry.held = null
      if (held.kind === 'retry') this.retryFired(entry, held.id)
      else this.limitsFired(entry, held.id)
    }
  }

  private send(entry: Entry, session: ReturnType<OrchestratorContinueDeps['session']>, text: string): boolean {
    try {
      session.send(text, [], { own: true })
      return true
    } catch (error) {
      console.warn(`[orchestrator] ${entry.projectId}: could not send the continuation`, error)
      return false
    }
  }

  /** The switch may have changed: a Project whose switch is off now waits no more. */
  private settingsChanged(): void {
    for (const entry of this.entries.values()) {
      if (!this.waiting(entry) || this.deps.enabled(entry.projectId)) continue
      this.drop(entry)
      this.notice(entry, 'worfy: Auto-continue is off; nothing was sent')
    }
  }

  /** Tells the listeners of observeWaits of each Project whose wait is not what they were told last. */
  private tell(): void {
    if (this.waitListeners.size === 0) return
    for (const projectId of this.entries.keys()) {
      const wait = JSON.stringify(this.wait(projectId))
      if ((this.told.get(projectId) ?? 'null') === wait) continue
      this.told.set(projectId, wait)
      for (const listener of this.waitListeners) {
        try {
          listener(projectId)
        } catch (error) {
          console.warn(`[orchestrator] ${projectId}: a listener of the wait failed`, error)
        }
      }
    }
  }

  private waiting(entry: Entry): boolean {
    return entry.retry.until !== null || entry.limits.until !== null
  }

  /** Whether a run owns the Session: it runs unattended (Orchestrators.setUnattended); false when it is gone. */
  private owned(entry: Entry): boolean {
    try {
      return this.deps.session(entry.sessionId).unattended
    } catch {
      return false
    }
  }

  /** No wait goes on, and the next failure is the first of a new count. */
  private drop(entry: Entry): void {
    entry.retry.passed()
    entry.limits.passed()
  }

  /**
   * A line of worfy's in the Orchestrator's transcript; the model does not get it. It goes once the
   * event being handled has reached the windows too: the registry tells the observers before the sink,
   * and a line sent at once would stand above the error row it tells of. A line about a wait goes only
   * if the wait is still there by then: a message the person queued during the turn is sent right after
   * its end, and its `prompt` has cancelled the wait before the line would go. `time`: the time the line names.
   */
  private notice(entry: Entry, text: string, still: () => boolean = () => true, time?: NoticeTime): void {
    const sessionId = entry.sessionId
    queueMicrotask(() => {
      if (!still()) return
      try {
        this.deps.session(sessionId).notice(text, time)
      } catch {
        // The Session is gone: there is no one to tell.
      }
    })
  }
}
