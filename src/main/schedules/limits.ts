// Whether a scheduled run may start by the Limits (worfy-schedules ticket 04; owner's decisions Q14, Q18 and Q2 of the
// spec): asked right before a run starts and never during one. It stands on the Limits check of the calls worfy starts by
// itself (src/main/agent/limits-gate.ts) with the person's threshold in place of that check's fixed 80 %:
//
// - The threshold is the Schedule's own one, else that of Settings → Schedules. It has two parts, percent of a window: the
//   5-hour window and, when it is on, the week. A share at the threshold or above it holds the run.
// - Claude: `five_hour` and `seven_day`; a week of one model (`seven_day_opus`) is under no threshold. Codex: `primary`
//   and `secondary`, told apart by their length — a plan with one weekly window sends it as `primary` — and by their
//   place while the length is unknown.
// - A window the Vendor refuses is used up and holds the run whatever the threshold, as it holds every call there. A
//   warning of the Vendor holds nothing: how far to go is the person's to say here.
// - What is counted is what that check counts: no window whose reset time has passed; one without a reset time for
//   LIMITS_STATUS_TTL_MS after it came. Unknown Limits let the run start.
// - The window is that of the Vendor account of the Schedule's Project (worfy-accounts ticket 07; ADR-0118, item 6,
//   Amendment 2026-12-09): a threshold is a share of the window of the account the run will go through.
import { limitWindows, LIMIT_WINDOWS, type LimitWindow } from '../../shared/agent/limits'
import { listsWindows, STORED_LIMITS_VENDOR } from '../../shared/autopilot/budget-window'
import type { Schedule } from '../../shared/schedules/schedule'
import { scheduleThresholdsOf, type AppSettings, type ScheduleThresholds } from '../../shared/settings/app-settings'
import type { LimitsSource } from '../agent/limits'
import { LIMITS_STATUS_TTL_MS } from '../agent/limits-gate'
import { appProjectLimits } from '../agent/project-limits'
import { appNow } from '../clock'
import { appSettingsStore } from '../settings/store'

const DAY_MINUTES = 24 * 60

/** `window` — its label ("5-hour", "weekly"); `share` and `threshold` — percent of it. */
export type MayStart = { ok: true } | { ok: false; window: string; share: number; threshold: number }

/** What main knows when a run is about to start. */
export interface KnownLimits {
  /** The Limits of the account of the Schedule's Project (appProjectLimits). */
  limits: LimitsSource
  settings: Pick<AppSettings, 'scheduleLimits'>
  /** Milliseconds since the epoch. */
  now: number
}

const appKnownLimits = (projectId: string): KnownLimits => ({ limits: appProjectLimits(projectId), settings: appSettingsStore().get(), now: appNow() })

/** The threshold `window` is under, percent; null when it is under none. */
function thresholdOf(window: LimitWindow, { fiveHour, week }: ScheduleThresholds): number | null {
  if (window.vendor === STORED_LIMITS_VENDOR && !(LIMIT_WINDOWS as readonly string[]).includes(window.id)) return null
  const long = window.windowMinutes === null ? window.id === 'secondary' : window.windowMinutes >= DAY_MINUTES
  return long ? week : fiveHour
}

/** The used share of `window` and the threshold it has reached; null when it holds no run. */
function reached(window: LimitWindow, thresholds: ScheduleThresholds): { share: number; threshold: number } | null {
  const threshold = thresholdOf(window, thresholds)
  if (window.state === 'reached') return { share: Math.max(window.usedPercent ?? 0, 100), threshold: threshold ?? 100 }
  if (threshold === null || window.usedPercent === null || window.usedPercent < threshold) return null
  return { share: window.usedPercent, threshold }
}

/** Until when `window` is counted, milliseconds since the epoch: as limits-gate.ts counts it. */
const countedUntil = (window: LimitWindow): number => (window.resetsAt !== null ? window.resetsAt * 1000 : window.receivedAt + LIMITS_STATUS_TTL_MS)

/** Whether a run of `schedule` may start now; of several windows that hold it, the one that holds it the longest. */
export function mayStart(schedule: Pick<Schedule, 'projectId' | 'vendor' | 'limits'>, known: KnownLimits = appKnownLimits(schedule.projectId)): MayStart {
  const { vendor } = schedule
  const thresholds = schedule.limits === 'global' ? scheduleThresholdsOf(known.settings) : schedule.limits
  const windows = listsWindows(vendor) ? (known.limits.windowsOf(vendor) ?? []) : limitWindows(vendor, known.limits.snapshot())
  let answer: MayStart = { ok: true }
  let longest = known.now
  for (const window of windows) {
    const until = countedUntil(window)
    const held = until > longest ? reached(window, thresholds) : null
    if (held === null) continue
    answer = { ok: false, window: window.label, ...held }
    longest = until
  }
  return answer
}
