// The wait of an Autopilot run for the Limits (worfy-daily ticket 05): what happens when the run's
// Orchestrator Session is refused by the Limits.
//
// 1. The turn that ended with the refusal does not end the Wave: the run goes `waiting`, and keeps
//    keep-awake (run.ts holds it until the run stops).
// 2. A timer is set to the time the run continues (src/shared/autopilot/resume-at.ts): the reset of
//    the refused window plus a margin, or a fixed interval when no reset time is known.
// 3. When it fires, the Orchestrator gets CONTINUE_TEXT with the times of the pause, once. The
//    Orchestrator writes the pause into HANDOFF itself: worfy writes nothing into the Project's
//    repository (ADR-0005).
//
// A refusal is told by the Session's Limits status (`rate_limit` events, observeSessionLimits) when
// it came during the turn that ended, and otherwise by the error text of the turn's `result` (refusalOf,
// src/main/agent/limits-refusal.ts, which a scheduled run asks too).
// Claude Code reports the status only when it changes, so a `rejected` left from an earlier turn
// (a window that does not block, such as one with a model fallback or overage) does not turn a later
// error of another kind into a refusal. A passing 429 of the API is none either (worfy-polish ticket 419): it gets
// the same wait with no window read, a try every RECHECK_MS, and `rateLimited` says so to whoever names the wait.
// The timer goes by the wall clock, not by a single setTimeout: a Mac that slept anyway would otherwise continue late by
// the time it slept. At each look at the clock the wait also asks whether it is over before its time (LimitsWait.sooner,
// worfy-polish ticket 528): the Limits were reset early, or the clock was set back.
//
// A run on a Vendor other than Claude (Codex, worfy-multi-vendor ticket 38): a refusal without a
// window that resets (`limit_reached` with `reason: 'quota'`) is a hit with `quota`, and the run
// stops with `vendor-quota` rather than wait (resume-at.ts). When a wait for a window is over, the
// run reads the Vendor's windows again (stillRefused, with run.ts's AutopilotDeps.usage) before it sends the
// Orchestrator on; so does Auto-continue of a manual turn (src/main/agent/orchestrator-continue.ts, spec Q7 (a)).
//
// With Auto-continue on for the Project (worfy-retry ticket 05, spec Q8 (c)) a reset more than
// MAX_WAIT_MS away is waited for (plan with `farReset`), and the Mac may sleep meanwhile: `keepAwake`
// is false while the continuation is more than MAX_WAIT_MS away, and wait() calls its `awake` then,
// for run.ts to take keep-awake again. A Mac that sleeps through the reset continues at its first
// wake after it (the wall-clock timer).
import { emptyLimits, limitsOfModel, refusesNow, type LimitsState, type LimitWindow } from '../../shared/agent/limits'
import { listsWindows, STORED_LIMITS_VENDOR } from '../../shared/autopilot/budget-window'
import { MAX_WAIT_MS, mayRefuse, RECHECK_MS, RESUME_MARGIN_MS, resumeAt, stillUsedUp, type LimitsHit, type ResumePlan } from '../../shared/autopilot/resume-at'
import type { LimitsSource, SessionLimitsStatus } from '../agent/limits'
import { limitsCheck } from '../agent/limits-gate'
import { refusalOf, type TurnEnd } from '../agent/limits-refusal'

export type { TurnEnd } from '../agent/limits-refusal'

/** What the Orchestrator gets when the Limits have reset; continueText() adds the times of the pause. */
export const CONTINUE_TEXT =
  'Continue from where you stopped. Before you continue, add an entry to HANDOFF about the pause for the Limits: from what time until what time.'

/** The same after a passing 429: the pause was not for the Limits. */
export const CONTINUE_RATE_LIMITED_TEXT =
  'Continue from where you stopped. Before you continue, add an entry to HANDOFF about the pause: the API limited requests for a while (this was not the Limits), from what time until what time.'

/** The message the Orchestrator gets after a pause from `from` until `until` (milliseconds); `rateLimited`: after passing 429s only. */
export function continueText(from: number, until: number, rateLimited = false): string {
  const times = `from ${new Date(from).toISOString()} until ${new Date(until).toISOString()}`
  return rateLimited ? `${CONTINUE_RATE_LIMITED_TEXT}\nPause while the API limited requests: ${times}.` : `${CONTINUE_TEXT}\nPause for the Limits: ${times}.`
}

/** The wall-clock timer checks the time at least this often. */
export const WALL_TICK_MS = 60_000

/** Calls `fire` once, as soon as the wall clock `now` reaches `at`, or `sooner` says so at a look; answers the cancel. */
export function wallTimer(now: () => number = Date.now): (at: number, fire: () => void, sooner?: () => boolean) => () => void {
  return (at, fire, sooner) => {
    let handle: ReturnType<typeof setTimeout> | null = null
    const check = (): void => {
      const left = at - now()
      if (left <= 0 || sooner?.() === true) {
        handle = null
        fire()
        return
      }
      handle = setTimeout(check, Math.min(left, WALL_TICK_MS))
    }
    handle = setTimeout(check, 0)
    return () => {
      if (handle !== null) clearTimeout(handle)
      handle = null
    }
  }
}

/**
 * Reads the Limits anew: the app's LimitsRefresher.refreshIfOlder (refreshAppUsage), of the account of `projectId`
 * (worfy-accounts ticket 07); of the first account when none is named.
 */
export interface VendorUsage {
  refresh(olderThanMs: number, vendor?: string, projectId?: string): Promise<void>
}

/** The Limits of the account the Session that waits runs under. */
export interface WaitingLimits extends LimitsSource {
  /** Reads the windows of `vendor` of that account anew (VendorUsage.refresh). */
  refresh(olderThanMs: number, vendor: string): Promise<void>
}

export interface LimitsWaitDeps {
  /**
   * What the wait itself reads (worfy-polish ticket 583): a Session goes on under the account it was started under, and
   * the Project may name another one while it waits, whose Limits say nothing of the refusal. Absent: `state` and
   * `windows`, of the Project's account.
   */
  waiting?(projectId?: string): WaitingLimits
  /**
   * The Limits state of the Claude Code account of `projectId` (LimitsTracker.snapshot of that account,
   * src/main/agent/project-limits.ts); of the first account when none is named.
   */
  state(projectId?: string): LimitsState
  /**
   * The windows of a Vendor other than Claude as last read, of the account of `projectId` for it
   * (LimitsTracker.windowsOf); null when unknown. Absent: a run on such a Vendor reads no windows, and
   * its budget and lines have none.
   */
  windows?(vendor: string, projectId?: string): readonly LimitWindow[] | null
  /**
   * Reports each change of the Limits status of the Session `isSession` accepts, and the model of each of its turns
   * (observeSessionLimits); answers the unsubscribe.
   */
  observeSession(isSession: (sessionId: string) => boolean, listener: (status: SessionLimitsStatus) => void, onModel?: (model: string) => void): () => void
  /** Sends a message to the Session (Session.send); throws when the Session is gone. `run`: the Autopilot run that sends it (SendOptions.run). */
  send(sessionId: string, text: string, run?: string): void
  /** The clock, in milliseconds; tests pass a fixed one. */
  now?(): number
  /** Calls `fire` once at the wall time `at`, or before it once `sooner` says so; answers the cancel (default wallTimer). */
  schedule?(at: number, fire: () => void, sooner?: () => boolean): () => void
}

/** The Limits wait of one run. */
export class LimitsWait {
  private status: SessionLimitsStatus | null = null
  /** Whether `status` came during the current turn (since the last turnStarted). */
  private fresh = false
  /** The model of the Session's last turn, whose windows alone count (limitsOfModel); null until one is known. */
  private model: string | null = null
  /** The id of the last wait (wait()); a timer of an earlier one resumes nothing. */
  private id = 0
  /** When the current wait began: the first refusal not followed by a turn that went through. */
  private since: number | null = null
  private cancelTimer: (() => void) | null = null
  private untilValue: number | null = null
  private windowValue: string | null = null
  private farValue = false
  private rateLimitedValue = false
  /** Whether the last plan is a try again after RECHECK_MS, with no reset time known. */
  private recheck = false
  /** When the first refusal of the Limits came that got a try after RECHECK_MS in the current wait (ResumeInput.triedAt); null when none did. */
  private triedAt: number | null = null
  /** When the refusal of a restored wait came (restore), in ms; null for a wait of this run of the app, or when not known. */
  private restoredRefusal: number | null = null
  /** What refused since `since`: the Limits, a passing 429 of the API, or both; the continuation and the reason of a stop name it. */
  private refusedBy = { limits: false, api: false }
  private readonly now: () => number
  private readonly schedule: (at: number, fire: () => void, sooner?: () => boolean) => () => void

  /**
   * `projectId`: the Project of the run or the Orchestrator, whose account's Limits the wait reads (worfy-accounts ticket 07).
   * `vendor`: the Vendor of the Session that waits, asked at each use (waitingState); Claude by default.
   */
  constructor(
    private readonly deps: LimitsWaitDeps,
    private readonly projectId?: string,
    private readonly vendor: () => string = () => STORED_LIMITS_VENDOR,
  ) {
    this.now = deps.now ?? Date.now
    this.schedule = deps.schedule ?? wallTimer(this.now)
  }

  /** While the run waits: when it continues (milliseconds); otherwise null. */
  get until(): number | null {
    return this.untilValue
  }

  /**
   * The window of the last plan (`at`); null for a plan with no reset time known, the run then tries
   * again every RECHECK_MS (worfy-retry ticket 05). Meaningful while `until` is set.
   */
  get window(): string | null {
    return this.windowValue
  }

  /**
   * Whether the current wait goes past MAX_WAIT_MS only because Auto-continue is on (the plan's `far`):
   * the switch turned off ends it, and so does a Stop (run.ts). Meaningful while `until` is set.
   */
  get far(): boolean {
    return this.farValue
  }

  /** Whether the last plan is for a passing 429 of the API, not for the Limits. Meaningful while `until` is set. */
  get rateLimited(): boolean {
    return this.rateLimitedValue
  }

  /**
   * Whether the run holds keep-awake: always, but during a wait whose continuation is more than
   * MAX_WAIT_MS away (Auto-continue on, a far reset; spec Q8 (c)).
   */
  get keepAwake(): boolean {
    return this.untilValue === null || this.untilValue - this.now() <= MAX_WAIT_MS
  }

  /** Follows the Limits status and the model of the run's Session; answers the unsubscribe. */
  watch(isSession: (sessionId: string) => boolean): () => void {
    return this.deps.observeSession(
      isSession,
      (status) => {
        this.status = status
        this.fresh = true
      },
      (model) => {
        this.model = model
      },
    )
  }

  /** A turn of the Session began (its `prompt` event): a Limits status from before it is no longer news. */
  turnStarted(): void {
    this.fresh = false
  }

  /** The refusal a turn's end means, or null (refusalOf). */
  hitOf(end: TurnEnd): LimitsHit | null {
    return refusalOf(end, this.status, this.fresh)
  }

  /**
   * When the run continues after `hit`; the first refusal of a wait starts its clock. `farReset`:
   * Auto-continue is on for the Project — a known reset more than MAX_WAIT_MS away is waited for.
   */
  plan(hit: LimitsHit, farReset = false): ResumePlan {
    const now = this.now()
    this.rateLimitedValue = hit.rateLimited === true
    if (this.since === null) {
      this.refusedBy = { limits: false, api: false }
      this.triedAt = null
    }
    this.refusedBy[this.rateLimitedValue ? 'api' : 'limits'] = true
    this.since ??= now
    const mixed = this.refusedBy.limits && this.refusedBy.api
    const plan = resumeAt({ hit, limits: this.waitingState(), model: this.model, now, since: this.since, ...(mixed ? { mixed } : {}), ...(this.triedAt === null ? {} : { triedAt: this.triedAt }), ...(farReset ? { farReset: 'wait' as const } : {}) })
    this.windowValue = plan.kind === 'at' ? plan.window : null
    this.farValue = plan.kind === 'at' && plan.far === true
    this.recheck = plan.kind === 'recheck'
    if (this.recheck && !this.rateLimitedValue) this.triedAt ??= now
    this.restoredRefusal = null
    return plan
  }

  /**
   * The plan of a wait a restart of the app cut off, as the run's journal has it (worfy-polish ticket 315): its window,
   * whether it is far, and whether it is for a passing 429. wait() goes on with it. Its clock goes on from `since`; without
   * it, it starts at the next refusal. `refusedAt`: when the refusal came, so that newer data tell of its end (sooner).
   * `triedAt`: `tried` of the wait that was cut off; with null, for a record without it, any newer data end the wait for a
   * window that only may refuse, a status line's too (worfy-polish ticket 610).
   */
  restore(window: string | null, far: boolean, rateLimited = false, since: number | null = null, refusedAt = since, triedAt: number | null = null): void {
    this.triedAt = triedAt
    this.windowValue = window
    this.farValue = far
    this.rateLimitedValue = rateLimited
    this.recheck = false
    this.restoredRefusal = refusedAt
    if (since === null) return
    this.since = since
    this.refusedBy = { limits: !rateLimited, api: rateLimited }
  }

  /** When the current wait began: its first refusal, in ms; null when none goes on. */
  get began(): number | null {
    return this.since
  }

  /** The first refusal of the Limits in the current wait that got a try after RECHECK_MS, in ms (ResumeInput.triedAt); null when none did. */
  get tried(): number | null {
    return this.triedAt
  }

  /**
   * Waits until `at`, then calls `fire` once; answers the wait's id (isCurrent). With `at` more than
   * MAX_WAIT_MS away, calls `awake` once MAX_WAIT_MS before it (keepAwake turns true then). A wait that is
   * over before `at` (sooner) calls `fire` then, and its `until` is that moment.
   */
  wait(at: number, fire: () => void, awake?: () => void): number {
    this.cancel()
    this.id += 1
    this.untilValue = at
    const over = this.sooner(at)
    const early = (): boolean => {
      if (!over()) return false
      this.untilValue = this.now()
      return true
    }
    const cancels = [this.schedule(at, fire, early)]
    if (awake !== undefined && !this.keepAwake) cancels.push(this.schedule(at - MAX_WAIT_MS, awake))
    this.cancelTimer = () => {
      for (const cancel of cancels) cancel()
    }
    return this.id
  }

  /**
   * What tells, at each look at the clock, that the wait until `at` is over before its time (worfy-polish ticket 528):
   * - the window it waits for was refused when it began, by the store or by the record of a wait a restart cut off, and by
   *   newer data no window refuses now, while its reset is still ahead: the Limits were reset early, or the plan was
   *   raised (mergeLimits lifts a refusal; a plan without the window makes it absent). One known used up, though no
   *   status came, counts as refused. A window the store never knew as such ends no wait of this run of the app early:
   *   nothing there says that the refusal is over;
   * - the window it waits for may refuse (mayRefuse), and the agent or the usage request has told since that it has room;
   * - a try again that is more than RECHECK_MS away: the clock was set back meanwhile.
   */
  private sooner(at: number): () => boolean {
    const { windowValue: window, recheck } = this
    if (recheck) return () => at - this.now() > RECHECK_MS
    if (window === null || this.rateLimitedValue) return () => false
    const known = this.waitingState().windows[window]
    const { triedAt } = this
    const unsureSince = known !== undefined && !refusesNow(known) && triedAt !== null && mayRefuse(known, triedAt) ? triedAt : null
    const refusedAt = known !== undefined && refusesNow(known) ? known.receivedAt : (unsureSince ?? this.restoredRefusal)
    if (refusedAt === null) return () => false
    return () => {
      const now = this.now()
      if (now >= at - RESUME_MARGIN_MS) return false
      const state = this.waitingState()
      const known = state.windows[window]
      // Refused still, though its reset may have passed by newer data, which name it minutes earlier: the margin holds.
      if (known !== undefined && (refusesNow(known) || (unsureSince !== null && mayRefuse(known, unsureSince)))) return false
      const told = known?.receivedAt ?? state.absent?.[window]
      // A refusal stamped after now came by a clock that was ahead: what the store says since it was set right is newer.
      return told !== undefined && (told > refusedAt || refusedAt > now) && limitsCheck(limitsOfModel(state, this.model), 'on-demand', now).ok
    }
  }

  /**
   * Whether the wait `id` still goes on: not cancelled, resumed or replaced by a later one. A timer
   * that fired before its wait was cancelled has its step queued in the run's order; the step asks
   * this, so it never resumes a wait that is not its own.
   */
  isCurrent(id: number): boolean {
    return this.untilValue !== null && this.id === id
  }

  /**
   * The wait is over: answers the message for the Orchestrator, with the pause from its first refusal
   * until now. After a far wait the next refusal starts a new wait: the MAX_WAIT_MS of its tries
   * without a reset time count from it, not from a refusal days ago.
   */
  resume(): string {
    const now = this.now()
    const text = continueText(this.since ?? now, now, this.refusedBy.api && !this.refusedBy.limits)
    if (this.farValue) this.since = null
    this.cancel()
    return text
  }

  /** A turn of the Wave ended without a refusal: no wait goes on, and the next refusal starts a new one. */
  passed(): void {
    this.since = null
    this.cancel()
  }

  /** Cancels the timer; no message goes out. */
  cancel(): void {
    this.cancelTimer?.()
    this.cancelTimer = null
    this.untilValue = null
  }

  /** The windows of `vendor` as last read; [] when unknown or without the dep (LimitsWaitDeps.windows). */
  windowsOf(vendor: string): readonly LimitWindow[] {
    return this.deps.windows?.(vendor, this.projectId) ?? []
  }

  /**
   * The Limits state the wait goes by (LimitsWaitDeps.waiting). It holds the windows of Claude alone, which say nothing of a
   * refusal of another Vendor (worfy-polish ticket 603): such a wait goes by what the refusal names, and with nothing named
   * it is a try every RECHECK_MS.
   */
  private waitingState(): LimitsState {
    if (listsWindows(this.vendor())) return emptyLimits()
    return this.deps.waiting?.(this.projectId).snapshot() ?? this.deps.state(this.projectId)
  }

  /** The clock of the wait, in milliseconds. */
  clock(): number {
    return this.now()
  }

  /**
   * After a wait on a Vendor other than Claude: its windows read anew (`usage.refresh` with the Vendor and
   * age 0, a poll whatever is known — free, no model tokens), then judged as known. A window still used up
   * with its reset ahead is the hit to wait for once more; null goes on — no window used up, or a read
   * that failed and left windows whose resets have passed (the turn then shows whether it is refused).
   * Claude reads nothing here: null; nor does a wait for a passing 429, which no window ends. Without `usage` the windows known decide. `cutShort` ends the wait
   * for the read at once (a run's Force stop or the quit).
   */
  async stillRefused(vendor: string, usage: VendorUsage | undefined, cutShort?: Promise<unknown>): Promise<LimitsHit | null> {
    if (!listsWindows(vendor) || this.rateLimitedValue) return null
    const waiting = this.deps.waiting?.(this.projectId)
    if (usage !== undefined) {
      const read = (): Promise<void> => waiting?.refresh(0, vendor) ?? usage.refresh(0, vendor, this.projectId)
      try {
        await (cutShort === undefined ? read() : Promise.race([read(), cutShort]))
      } catch (error) {
        console.warn(`[limits] could not read the Limits of ${vendor} after the wait; the windows known decide`, error)
      }
    }
    return stillUsedUp(waiting === undefined ? this.windowsOf(vendor) : (waiting.windowsOf(vendor) ?? []), this.clock())
  }

  /** Sends the message to the Session. */
  send(sessionId: string, text: string, run?: string): void {
    this.deps.send(sessionId, text, run)
  }
}
