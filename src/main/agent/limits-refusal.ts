// Whether the end of a turn is a refusal by the Limits: one answer for whoever acts on it — an Autopilot run and
// Auto-continue (LimitsWait.hitOf, src/main/autopilot/limits-wait.ts) and a scheduled run (RunWatch,
// src/main/schedules/run.ts; worfy-polish ticket 528).
//
// A `rejected` by itself is no refusal of the turn: a window that is used up while extra usage pays for the calls
// (`isUsingOverage`), or one with a model to fall back on, is told as `rejected` too, and the turn goes on. The turn was
// refused only when it ended with an error.
import { isLimitsRefusalText, isPassingRateLimit, RATE_LIMITED, saysNotTheLimits, type LimitsHit } from '../../shared/autopilot/resume-at'
import type { SessionLimitsStatus } from './limits'

/** The end of a turn, as far as a refusal shows in it. */
export interface TurnEnd {
  isError: boolean
  interrupted: boolean
  /** The turn's error text, or null. */
  message: string | null
}

/**
 * The refusal a turn's end means, or null. A turn that ended with an error (not interrupted) is refused when the Session
 * was told `rejected` during the turn (`status` with `fresh`), or when its error text is a refusal of the Limits; in the
 * second case a `rejected` known from before still gives the window and time, and the hit says so (`byText`). A refusal by a quota (status `quota`) says
 * so in the hit. A passing 429 of the API is RATE_LIMITED, whatever `rejected` was known before; its text is believed over
 * one of this turn only when it says outright that it is not the Limits.
 */
export function refusalOf(end: TurnEnd, status: SessionLimitsStatus | null, fresh: boolean): LimitsHit | null {
  if (!end.isError || end.interrupted) return null
  if (saysNotTheLimits(end.message)) return RATE_LIMITED
  const rejected = status?.status === 'rejected' ? { window: status.window, resetsAt: status.resetsAt, ...(status.quota === true ? { quota: true as const } : {}) } : null
  if (rejected !== null && fresh) return rejected
  if (isLimitsRefusalText(end.message)) return rejected === null ? { window: null, resetsAt: null } : { ...rejected, byText: true }
  return isPassingRateLimit(end.message) ? RATE_LIMITED : null
}
