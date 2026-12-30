// When an Autopilot run continues after its Orchestrator was refused by the Limits (worfy-daily
// ticket 05). Pure: src/main/autopilot/limits-wait.ts gives it the hit, the Limits state of
// limits.json and the clock, and waits for the answer.
//
// How Claude Code reports the hit (2.1.289, Agent SDK 0.3.289; the ticket's result section): a
// `rate_limit_event` with `status: "rejected"`, the window in `rateLimitType` and `resetsAt` in Unix
// seconds; then a synthetic assistant message with `error: "rate_limit"` ("You've hit your limit ·
// resets …") and a `result` with `is_error: true` and the same text. The event may come without
// `resetsAt`, and its shape has changed before (src/shared/agent/limits.ts): the time is then taken
// from limits.json, and when no time is known at all the run tries again after RECHECK_MS.
//
// How Codex reports it (worfy-multi-vendor tickets 03, 21 and 38, decision 09): a turn error with
// `codexErrorInfo: "usageLimitExceeded"`, which the driver turns into `limit_reached`. With a window
// used up and its `resetsAt` (`reason: 'window'`) the run waits for that window as for Claude's; with
// none (`reason: 'quota'`: the plan does not include Codex, or a quota ran out) nothing resets, and
// the run stops with `vendor-quota` instead of waiting (the plan `quota`). When the wait is over, the
// run reads the Vendor's windows again (account/rateLimits/read) and waits once more while one of
// them is still used up (stillUsedUp).
//
// The windows differ by plan (worfy-retry ticket 05): below the top plan Claude Code reports
// `five_hour` and `seven_day`, the top plan has no `five_hour` — only `seven_day`, or no window with a
// reset time at all. Nothing here needs `five_hour`: the run waits for the window of the refusal or of
// limits.json, and with none it tries again every RECHECK_MS. With Auto-continue on for the Project
// (`farReset: 'wait'`, spec Q8 (c)) a reset more than MAX_WAIT_MS away is waited for, not given up;
// with it off the run gives up past MAX_WAIT_MS as before the switch.
//
// A passing 429 (worfy-polish ticket 419): the API limits requests for a moment and says it is no refusal of the
// Limits (isPassingRateLimit). The run waits as for a refusal with no reset time — a try every RECHECK_MS, MAX_WAIT_MS
// at most — but reads no window: one used up earlier, of another model say, has nothing to do with it.
import { limitsOfModel, refusesNow, roomToldSince, usesWindow, type LimitsState, type LimitWindow, type LimitWindowState } from '../agent/limits'

/** Added to a reset time: the reset is the server's, and a message sent on the second may still be refused. */
export const RESUME_MARGIN_MS = 2 * 60_000

/**
 * With no reset time known, the run tries again this often. Each try is one message to the
 * Orchestrator; while the Limits still refuse, it costs nothing but a refused request.
 */
export const RECHECK_MS = 30 * 60_000

/**
 * The longest a run waits for the Limits, counted from the first refusal of a wait. Claude Code
 * itself gives up waiting for a reset more than 24 hours out (a refusal of the 7-day window can be
 * days away): the run stops then, with the reason, rather than keep the Mac awake for days.
 */
export const MAX_WAIT_MS = 24 * 60 * 60_000

/** Times below this are Unix seconds, above it milliseconds (1e11 s is the year 5138; 1e11 ms is 1973). */
const SECONDS_BELOW = 1e11

/** A reset time in milliseconds, from Unix seconds (what Claude Code sends) or milliseconds. */
export function toMs(time: number): number {
  return time < SECONDS_BELOW ? time * 1000 : time
}

/** What the run learnt of a refusal: the window and its reset time as the Session reported them. */
export interface LimitsHit {
  /** `five_hour`, `seven_day`, …; null when not reported. */
  window: string | null
  /** The reset time as reported (Unix seconds or milliseconds); null when not reported. */
  resetsAt: number | null
  /**
   * The Vendor refused without a window that resets (`limit_reached` with `reason: 'quota'`, Codex):
   * waiting does not help. Absent for a window that resets, and for every refusal of Claude.
   */
  quota?: true
  /** No refusal of the Limits: the API limited requests for a moment (a passing 429). No window is read for it. */
  rateLimited?: true
  /**
   * The turn's error text alone told of the refusal: the window and its reset are of a `rejected` the Session was told
   * before that turn, and may be of a window that is over (worfy-polish ticket 583).
   */
  byText?: true
}

/** Whether nothing the Session was told in its turn names the window of the refusal: its error text alone tells of it. */
const byTextAlone = ({ window, resetsAt, byText }: LimitsHit): boolean => byText === true || (window === null && resetsAt === null)

/** A passing 429 in the words of a status line, beside «API error 529 (overloaded)» of the retries. */
export const RATE_LIMITED_WORDS = 'API error (rate limited)'

/** The hit of a passing 429. */
export const RATE_LIMITED: LimitsHit = { window: null, resetsAt: null, rateLimited: true }

export type ResumePlan =
  /**
   * Continue at `at`: `resetsAt` (ms) of the window, plus RESUME_MARGIN_MS; `window` its name, null when
   * not reported. `far`: the wait passes MAX_WAIT_MS and goes on only because of `farReset` (Auto-continue on).
   */
  | { kind: 'at'; at: number; resetsAt: number; window: string | null; far?: true }
  /** No reset time is known: try again at `at`. */
  | { kind: 'recheck'; at: number }
  /** Waiting would pass MAX_WAIT_MS: stop the run with `reason`. */
  | { kind: 'give-up'; reason: string }
  /** The Vendor refused by a quota, nothing to wait for: stop the run with `vendor-quota` at once. */
  | { kind: 'quota' }

export interface ResumeInput {
  hit: LimitsHit
  /** The Limits state of limits.json (resetsAt in Unix seconds there): of Claude alone, empty for a Session of another Vendor. */
  limits: LimitsState
  /** The model the refused Session runs on: the week of another model is never waited for. Absent, null: not known, every window counts. */
  model?: string | null
  /** Now, in milliseconds. */
  now: number
  /** When the wait began: the first refusal not followed by a turn that went through. */
  since: number
  /** Both the Limits and a passing 429 refused since `since`: the reason of a stop names both (worfy-polish ticket 425). */
  mixed?: true
  /**
   * When the first refusal of the Limits came that this wait answered with a try after RECHECK_MS (ms); the try was refused
   * too. With a refusal by its text alone (byTextAlone), another window may then be the one that refuses. Absent: no try yet.
   */
  triedAt?: number
  /**
   * `wait`: Auto-continue is on for the Project (worfy-retry ticket 05) — a known reset more than
   * MAX_WAIT_MS away is waited for. Absent: past MAX_WAIT_MS the run gives up, as before the switch.
   * A wait with no reset time known keeps its MAX_WAIT_MS either way.
   */
  farReset?: 'wait'
}

/** A reset the run can wait for: its time (ms) and the window's name, null when not reported. */
interface KnownReset {
  resetsAt: number
  window: string | null
}

/** Whether the window is known to have room: by its status, or by its share when no status came. */
const refusesNothing = (window: LimitWindowState): boolean => (window.status === null ? window.utilization !== null && window.utilization < 1 : window.status !== 'rejected')

/**
 * The reset time from limits.json, when the hit had none ahead: the hit's window, or else the latest of
 * the windows that refuse now (refusesNow). Only times still ahead count. `past`: the hit named a reset
 * that has passed, or its text alone told of it. A later one known for its window is then of a window that began since,
 * which mergeLimits keeps (worfy-polish ticket 576), and is never waited for when that window is known to have room. Nor
 * is another window at the first such refusal (worfy-polish ticket 583): it was not of that one, and a try tells more.
 * `retried`: the try was refused too; a window that refuses now is then the one to wait for.
 */
function resetFromLimits(limits: LimitsState, window: string | null, now: number, past: boolean, retried: boolean): KnownReset | null {
  const ahead = (time: number | null | undefined): number | null => (time === null || time === undefined || toMs(time) <= now ? null : toMs(time))
  const own = window === null ? undefined : limits.windows[window]
  if (window !== null && own !== undefined) {
    const known = ahead(own.resetsAt)
    const room = past && refusesNothing(own)
    if (room && !retried && (known !== null || own.resetsAt === null)) return null
    if (known !== null && !room) return { resetsAt: known, window }
  }
  let latest: KnownReset | null = null
  for (const [name, state] of Object.entries(limits.windows)) {
    const time = refusesNow(state) ? ahead(state.resetsAt) : null
    if (time !== null && (latest === null || time > latest.resetsAt)) latest = { resetsAt: time, window: name }
  }
  return latest
}

/**
 * Whether the window may refuse although its share is not known to be full: no status came for it, and the share may be of
 * before the refusal that came at `refusedAt` (worfy-polish ticket 603).
 */
export const mayRefuse = (window: LimitWindowState, refusedAt: number): boolean => window.status === null && !roomToldSince(window, refusedAt)

/** The next reset of the windows that may refuse (mayRefuse). The next one, not the last: a try after it tells more. */
function nextUnsureReset(limits: LimitsState, now: number, refusedAt: number): KnownReset | null {
  let next: KnownReset | null = null
  for (const [window, state] of Object.entries(limits.windows)) {
    const { resetsAt } = state
    if (resetsAt === null || toMs(resetsAt) <= now || !mayRefuse(state, refusedAt)) continue
    if (next === null || toMs(resetsAt) < next.resetsAt) next = { resetsAt: toMs(resetsAt), window }
  }
  return next
}

/** When the run continues after `hit`. */
export function resumeAt({ hit: told, limits: all, model = null, now, since, mixed, triedAt, farReset }: ResumeInput): ResumePlan {
  const limits = limitsOfModel(all, model)
  // The week of another model was refused to a Subagent, or before the model was changed: it does not tell what refused this turn.
  const hit: LimitsHit = told.window !== null && !usesWindow(told.window, model) ? { window: null, resetsAt: null } : told
  if (hit.quota === true) return { kind: 'quota' }
  const deadline = since + MAX_WAIT_MS
  const longer = `longer than ${MAX_WAIT_MS / 3_600_000} h`
  const both = mixed === true ? `Waited since ${new Date(since).toISOString()} for the Limits and for the API, which limited requests, ${longer}` : null
  if (hit.rateLimited === true) {
    if (now >= deadline) return { kind: 'give-up', reason: both ?? `The API has limited requests since ${new Date(since).toISOString()}, ${longer}` }
    return { kind: 'recheck', at: Math.min(now + RECHECK_MS, deadline) }
  }
  const reported = hit.resetsAt === null ? null : toMs(hit.resetsAt)
  const own = hit.window === null ? undefined : limits.windows[hit.window]
  // A refusal told before the turn may have been lifted since: with room in its window, its reset is not waited for.
  const lifted = hit.byText === true && own !== undefined && refusesNothing(own)
  const past = reported !== null || hit.byText === true
  const again = triedAt !== undefined && byTextAlone(hit)
  let known = reported !== null && reported > now && !lifted ? { resetsAt: reported, window: hit.window } : resetFromLimits(limits, hit.window, now, past, again)
  if (known === null && again) {
    // Past the deadline only once the tries until then were refused: they may go through, and that reset may be days away.
    const unsure = nextUnsureReset(limits, now, triedAt)
    if (unsure !== null && (now >= deadline || unsure.resetsAt + RESUME_MARGIN_MS <= deadline)) known = unsure
  }
  // Auto-continue on: a known reset is waited for however far it is (spec Q8 (c)).
  if (known !== null && farReset === 'wait') {
    const at = known.resetsAt + RESUME_MARGIN_MS
    return { kind: 'at', at, ...known, ...(now >= deadline || at > deadline ? { far: true as const } : {}) }
  }
  if (now >= deadline) return { kind: 'give-up', reason: both ?? `Waited for the Limits since ${new Date(since).toISOString()}, ${longer}` }
  if (known === null) return { kind: 'recheck', at: Math.min(now + RECHECK_MS, deadline) }
  const at = known.resetsAt + RESUME_MARGIN_MS
  if (at > deadline) return { kind: 'give-up', reason: `The Limits reset at ${new Date(known.resetsAt).toISOString()}, more than ${MAX_WAIT_MS / 3_600_000} h after the wait began` }
  return { kind: 'at', at, ...known }
}

/**
 * The window of a Vendor's fresh read (`windows`, its account/rateLimits/read) that still refuses
 * at `now`: used up (`usedPercent` 100 or more, or the state `reached`) with its reset still ahead;
 * of several, the one that resets last. Null when none does: the run goes on.
 */
export function stillUsedUp(windows: readonly LimitWindow[], now: number): LimitsHit | null {
  let last: LimitWindow | null = null
  for (const window of windows) {
    const usedUp = (window.usedPercent !== null && window.usedPercent >= 100) || window.state === 'reached'
    if (!usedUp || window.resetsAt === null || toMs(window.resetsAt) <= now) continue
    if (last === null || window.resetsAt > (last.resetsAt as number)) last = window
  }
  return last === null ? null : { window: last.id, resetsAt: last.resetsAt }
}

/**
 * Whether the error text of a turn says the Limits refused it ("You've hit your limit · resets
 * 3pm", "usage limit reached"): the fallback for a refusal whose `rate_limit_event` did not parse.
 */
export function isLimitsMessage(text: string | null): boolean {
  if (text === null) return false
  return /hit your [\w' -]*limit|usage limit|limit reached|rate[ _-]?limit/i.test(text)
}

/** The API says outright that its rate limiting is not the Limits (worfy-retry ticket 01 records the text). */
const NOT_THE_LIMITS = /not your usage limit/iu

/** An error of the API: isLimitsMessage would still take the «Rate limited» of its own rate limiting for the Limits. */
const API_ERROR = /^\s*API Error:/iu

/** Whether the text says outright that it is no refusal of the Limits: it is believed over a `rejected` of the same turn. */
export function saysNotTheLimits(text: string | null): boolean {
  return text !== null && NOT_THE_LIMITS.test(text)
}

/** Whether the text is a refusal of the Limits (isLimitsMessage) and no error of the API, which passes by itself. */
export function isLimitsRefusalText(text: string | null): boolean {
  return text !== null && isLimitsMessage(text) && !saysNotTheLimits(text) && !API_ERROR.test(text)
}

/** Whether the text is a passing 429: the API limits requests, and it is no refusal of the Limits (isLimitsRefusalText). */
export function isPassingRateLimit(text: string | null): boolean {
  return isLimitsMessage(text) && !isLimitsRefusalText(text)
}
