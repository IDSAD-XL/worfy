// How a Session's facts read on screen; shared by the Session view and the Orchestrator Node.
import type { SessionState } from '../../shared/agent/events'
import { sharePercent, shareUnits } from '../../shared/autopilot/share-percent'
import type { SubagentStatus } from '../../shared/transcript/subagents'
import type { Status } from '../theme/primitives'

/** The chip of each Session state: a status colour always paired with its label (F-SPEC). */
export const STATE_CHIPS: Record<SessionState, { status: Status; label: string }> = {
  starting: { status: 'working', label: 'starting' },
  busy: { status: 'working', label: 'busy' },
  idle: { status: 'ready', label: 'idle' },
  needs_permission: { status: 'blocked', label: 'needs permission' },
  error: { status: 'blocked', label: 'error' },
  closed: { status: 'done', label: 'closed' },
}

/** The chip of a Subagent by its status in the Session's tree. */
export const SUBAGENT_CHIPS: Record<SubagentStatus, { status: Status; label: string }> = {
  running: { status: 'working', label: 'running' },
  done: { status: 'done', label: 'done' },
  error: { status: 'blocked', label: 'error' },
  // Its Session's process restarted after its last record (ADR-0085).
  interrupted: { status: 'stopped', label: 'Interrupted' },
}

/**
 * The chip of a Session: its state's, and `busy · quiet N min` while main reports its turn quiet for N whole
 * minutes (`quietMinutes`; null: not quiet); `needs permission · quiet N min` when the turn hangs beside a request
 * of a Subagent in the background (worfy-polish ticket 413). Main sends the quiet only past its mark (QUIET_MARK_MS,
 * src/shared/agent/quiet.ts; worfy-stuck-agents ticket 06), so the chip takes it as it comes.
 */
export function stateChip(state: SessionState, quietMinutes: number | null): { status: Status; label: string } {
  const chip = STATE_CHIPS[state]
  return (state === 'busy' || state === 'needs_permission') && quietMinutes !== null ? { ...chip, label: `${chip.label} · quiet ${quietMinutes} min` } : chip
}

/** The whole minutes since `quietSince` at `now`, never below zero. */
export function quietMinutes(quietSince: number, now: number): number {
  return Math.max(0, Math.floor((now - quietSince) / 60_000))
}

/**
 * API dollars as a tooltip writes them: cents, or four decimals below a dollar, where a turn costs fractions of a cent
 * (`$0.0125 API-equivalent`, `$12.50 API-equivalent`). The price of the tokens at the API's rates, never what the
 * subscription charged (worfy-limits-ledger, owner's decision 2026-11-28, Q2).
 */
export function apiDollars(usd: number): string {
  return `$${usd.toFixed(usd !== 0 && usd < 1 ? 4 : 2)} API-equivalent`
}

/**
 * The first line of the tooltip of a Session's share (the Orchestrator Node, the Session view's field «Week»): a Codex
 * Session takes no share of Claude's week, so its tooltip names its tokens instead (worfy-limits-ledger ticket 10).
 */
export const shareHeading = (claude: boolean): string => (claude ? 'This Session’s share of the week' : 'This Session’s tokens')

/**
 * A share of the week as an estimate (worfy-limits-ledger): `≈5.1%` under 10 % and `≈15%` above, `whole` in whole
 * percents (`≈22%`); `≈<0.1%` (`≈<1%`) above nothing, `≈−2%` below nothing. Rounded half up from whole millionths, by
 * the rule of share-percent.ts.
 */
export function approxShare(share: number, whole = false): string {
  const size = Math.abs(share)
  const sign = share < 0 ? '−' : ''
  if (shareUnits(size) === 0) return '≈0%'
  const percent = sharePercent(size)
  if (whole || percent >= 10) return percent === 0 ? `≈${sign}<1%` : `≈${sign}${percent}%`
  // Tenths of a percent: a thousand millionths each, half up.
  const tenths = Math.floor((shareUnits(size) + 500) / 1000)
  return tenths === 0 ? `≈${sign}<0.1%` : `≈${sign}${(tenths / 10).toFixed(1)}%`
}

/** Tokens in short: `850`, `12K`, `4.2M`. */
export { tokensShort } from '../../shared/usage/tokens-text'

/**
 * The time of a step on a status line (worfy-agent-activity ticket 02): `· N s` in whole seconds below a minute, then
 * `· N min` in whole minutes — `Running pnpm test · 6 min`.
 */
export function stepTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return seconds < 60 ? `· ${seconds} s` : `· ${Math.floor(seconds / 60)} min`
}

/** Seconds with one decimal below a minute, then minutes and seconds. */
export function formatDuration(ms: number): string {
  // Rounded first: 59.96 s is a minute, not `60.0 s`.
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`
  const seconds = Math.round(ms / 1000)
  return `${Math.floor(seconds / 60)} m ${seconds % 60} s`
}

/** How long ago `at` was at `now`, in whole units that have passed: `just now`, `5 min ago`, `3 h ago`, `2 d ago`. */
export function timeAgo(at: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.floor(hours / 24)} d ago`
}

/** The date of a moment as `YYYY-MM-DD` in the local time of the window; a text that is no moment stays as it is. */
export function localDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}
