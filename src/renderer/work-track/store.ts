// The state of the Work track view (worfy-work-track ticket 09): which half of the Runs tab each Project
// shows («Run history | Work track», kept in the renderer's memory only), the period on screen, the lanes,
// the density, the Sessions whose Subagents are unfolded, and the last answer of `workTrack.read`
// (src/shared/ipc/work-track.ts). Main answers at once without the slow sources and names them in
// `loading`; the view shows that answer and asks again with `wait`.
//
// Live (worfy-agent-turn ticket 10): the period is asked with `workTrack.watch`, which answers as `read` without `wait`
// and, for a Day or a Week that holds now, has main follow it (`live`) and push each recomputed view that changed as
// `workTrack.changed` (ticket 09) — the slow sources too, so no second read. A push replaces the view of the same Project
// and period, nothing else: the unfolded Sessions, the period and the choices stay. A period main does not follow is
// read again with `wait` as before. The view leaving (Run history, another Project, closed) ends the following
// (`workTrack.unwatch`).
//
// Beside it, the ledger of the same period (`ledger.read`, src/shared/ipc/ledger.ts; Epic worfy-limits-ledger,
// ticket 09): «Limits by Epic» of the summary and the period's panel «Where the Limits went» show it. It is read at
// the same time, and its answer comes on its own: the hours never wait for the tokens.
import { create } from 'zustand'
import type { IpcResult } from '../../shared/ipc/channels'
import type { LedgerCalibration, LedgerScope, LedgerView } from '../../shared/ipc/ledger'
import type { WorkTrackView } from '../../shared/ipc/work-track'
import { shareOf } from '../../shared/usage/share-estimate.mjs'
import type { Period, PeriodKind } from '../../shared/work-track/facts'
import { intervalUnionLength } from '../../shared/flight-recorder/summary'
import { periodBounds, type Lane, type WorkSpan } from '../../shared/work-track/lanes'
import { invoke, subscribe } from '../ipc'

export type RunsTab = 'history' | 'track'
export type LaneMode = 'session' | 'epic'
export type Density = 'compact' | 'comfortable'

export interface WorkTrackState {
  /** The half of the Runs tab each Project shows; a Project not in it shows Run history. */
  tabs: Readonly<Record<string, RunsTab>>
  period: PeriodKind
  /**
   * The local midnight of the day the period is anchored to: the Day itself, the last day of the Week,
   * a day of the Month. null — today, whatever day that is when the period is read.
   */
  day: number | null
  lanes: LaneMode
  density: Density
  /** The Sessions whose Subagents are unfolded (▸). */
  expanded: ReadonlySet<string>
  projectId: string | null
  /** The last answer for the period on screen; undefined while the first one is read. */
  view: WorkTrackView | undefined
  /** Main follows the period on screen and pushes its changes: a Day or a Week that holds now. */
  live: boolean
  /** Why the last read failed. */
  error: string | null
  /** The ledger of the period on screen; undefined while it is read. */
  limits: LedgerView | undefined
  /** Why the last read of the ledger failed. */
  limitsError: string | null
}

const INITIAL: WorkTrackState = { tabs: {}, period: 'week', day: null, lanes: 'session', density: 'compact', expanded: new Set(), projectId: null, view: undefined, live: false, error: null, limits: undefined, limitsError: null }

/**
 * How often the view of a followed period moves «now» between main's pushes, so the open spans grow to it: main sends
 * only what changed, and a turn that goes on is the same fact until it ends. A Day of 24 hours on a track ~1400 px wide
 * moves ~0.25 px in this time.
 */
export const LIVE_TICK_MS = 15_000

export const useWorkTrack = create<WorkTrackState>(() => INITIAL)

// ── days and periods ─────────────────────────────────────────────────────────

/** The local midnight `days` after the one of `time`, through daylight saving changes. */
export function addDays(time: number, days: number): number {
  const date = new Date(time)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime()
}

export const startOfDay = (time: number): number => addDays(time, 0)

const anchorOf = (state: Pick<WorkTrackState, 'day'>): number => state.day ?? startOfDay(Date.now())

/** The period on screen: the Day, the Week that ends on the anchor day, or the calendar Month of it. */
export function periodOf(state: Pick<WorkTrackState, 'period' | 'day'>): Period {
  const day = anchorOf(state)
  const date = new Date(day)
  const start = state.period === 'day' ? day : state.period === 'week' ? addDays(day, -6) : new Date(date.getFullYear(), date.getMonth(), 1).getTime()
  return { kind: state.period, start: new Date(start).toISOString() }
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** A day as the screen names it: `Thu 5 Nov`. */
export function dayName(time: number): string {
  const date = new Date(time)
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`
}

/** The words of the period: `Thu 5 Nov 2026`, `30 Oct – 5 Nov 2026`, `November 2026`. */
export function periodLabel(period: Period): string {
  const { start, end } = periodBounds(period)
  const first = new Date(start)
  if (period.kind === 'day') return `${dayName(start)} ${first.getFullYear()}`
  if (period.kind === 'month') return `${MONTH_NAMES[first.getMonth()]} ${first.getFullYear()}`
  const last = new Date(addDays(end, -1))
  const short = (date: Date) => `${date.getDate()} ${MONTHS[date.getMonth()]}`
  return first.getFullYear() === last.getFullYear() ? `${short(first)} – ${short(last)} ${last.getFullYear()}` : `${short(first)} ${first.getFullYear()} – ${short(last)} ${last.getFullYear()}`
}

/** Whether › has somewhere to go: the period on screen ends before now. */
export function canGoLater(state: Pick<WorkTrackState, 'period' | 'day'>): boolean {
  return periodBounds(periodOf(state)).end <= Date.now()
}

// ── reading ──────────────────────────────────────────────────────────────────

/** Bumped by every read: an answer to an older one is for a screen that is no longer there. */
let asked = 0
/** The start of the period last read; null before the first read. */
let askedStart: string | null = null

/** Reads the period on screen for the Project on screen, and its ledger: the work at once, then again with `wait` while sources load. */
export async function readWorkTrack(): Promise<void> {
  const state = useWorkTrack.getState()
  if (state.projectId === null) return
  asked += 1
  const mine = asked
  const input = { projectId: state.projectId, period: periodOf(state) }
  askedStart = input.period.start
  await Promise.all([readWork(mine, input), readPeriodLimits(mine, input)])
}

/** The ledger of a Project for a scope: a Span's Ticket, Session or Run (SpanPanel.tsx). */
export function readLimits(projectId: string, scope: LedgerScope): Promise<IpcResult<LedgerView>> {
  return invoke('ledger.read', { projectId, scope })
}

async function readPeriodLimits(mine: number, { projectId, period }: { projectId: string; period: Period }): Promise<void> {
  useWorkTrack.setState({ limitsError: null })
  const answer = await readLimits(projectId, { kind: 'period', period })
  if (mine !== asked) return
  useWorkTrack.setState(answer.ok ? { limits: answer.value } : { limitsError: answer.error })
}

/** The read (`asked`) a push of main came for before that read's own answer: the push is newer. */
let pushedFor = -1
/** Ends the subscription to main's pushes; null while there is none. */
let unsubscribe: (() => void) | null = null

/** A view main pushed: taken when it is of the Project and the period on screen, whatever else is on screen stays. */
function onChanged(view: WorkTrackView): void {
  const state = useWorkTrack.getState()
  const period = periodOf(state)
  if (state.projectId !== view.projectId || view.period.kind !== period.kind || Date.parse(view.period.start) !== Date.parse(period.start)) return
  pushedFor = asked
  useWorkTrack.setState({ view })
}

function ensureSubscribed(): void {
  if (unsubscribe !== null) return
  try {
    unsubscribe = subscribe('workTrack.changed', onChanged)
  } catch (error) {
    console.error('workTrack.changed: cannot subscribe', error)
  }
}

async function readWork(mine: number, input: { projectId: string; period: Period }): Promise<void> {
  ensureSubscribed()
  useWorkTrack.setState({ error: null })
  const first = await invoke('workTrack.watch', input)
  if (mine !== asked) return
  if (!first.ok) {
    useWorkTrack.setState({ error: first.error, live: false })
    return
  }
  const { view, live } = first.value
  useWorkTrack.setState(pushedFor === mine ? { live } : { view, live })
  // A followed period has its slow sources pushed as soon as they are in; if main cannot read them, it pushes them as gaps.
  if (live || view.loading.length === 0) return
  const full = await invoke('workTrack.read', { ...input, wait: true })
  if (mine !== asked) return
  if (full.ok) useWorkTrack.setState({ view: full.value })
  else useWorkTrack.setState({ error: full.error, view: { ...view, loading: [] } })
}

/** Shows the Work track of a Project: read again each time the view opens, the sources move on. */
export function showWorkTrack(projectId: string): Promise<void> {
  const state = useWorkTrack.getState()
  if (state.projectId !== projectId) useWorkTrack.setState({ projectId, view: undefined, limits: undefined, expanded: new Set() })
  // The same Project, and «today» became another day while the view was off the screen: what was shown is of the old one.
  else if (periodOf(state).start !== askedStart) useWorkTrack.setState({ view: undefined, limits: undefined })
  return readWorkTrack()
}

/**
 * The Work track of a Project leaves the screen (Run history, another Project, the window's view moved): main stops
 * following its period for this window, and an answer still on its way is not taken. What was shown stays for the next
 * time, which reads again.
 */
export function leaveWorkTrack(projectId: string): void {
  asked += 1
  useWorkTrack.setState({ live: false })
  void invoke('workTrack.unwatch', { projectId })
}

/** Another period on screen: what was shown is of the old one, so nothing is shown until the answer. */
function movePeriod(change: Pick<WorkTrackState, 'period' | 'day'>): Promise<void> {
  useWorkTrack.setState({ ...change, view: undefined, limits: undefined })
  return readWorkTrack()
}

/**
 * Reads the period on screen anew when it is not the one last read (worfy-polish 456): a view left open on today's Day,
 * Week or Month stands on another one after midnight, after a sleep over it, or in another time zone. The view asks this
 * while it is on screen. A read that failed is not asked again: its period is the one on screen.
 */
export function catchUpPeriod(): void {
  const { projectId, period, day } = useWorkTrack.getState()
  if (projectId === null || askedStart === null || periodOf({ period, day }).start === askedStart) return
  void movePeriod({ period, day })
}

export function setPeriod(period: PeriodKind): Promise<void> {
  return movePeriod({ period, day: useWorkTrack.getState().day })
}

/** ‹ and ›: a Day, a Week or a Month earlier or later, never past today. */
export function shiftPeriod(direction: -1 | 1): Promise<void> {
  const state = useWorkTrack.getState()
  const day = anchorOf(state)
  const today = startOfDay(Date.now())
  let next: number
  if (state.period === 'day') next = addDays(day, direction)
  else if (state.period === 'week') next = addDays(day, 7 * direction)
  else {
    // The last day of the Month before or after.
    const date = new Date(day)
    next = new Date(date.getFullYear(), date.getMonth() + (direction === 1 ? 2 : 0), 0).getTime()
  }
  return movePeriod({ period: state.period, day: next >= today ? null : next })
}

/** A day clicked on the axis or in a Month cell: its Day. */
export function openDay(day: number): Promise<void> {
  const start = startOfDay(day)
  return movePeriod({ period: 'day', day: start >= startOfDay(Date.now()) ? null : start })
}

export function setLanes(lanes: LaneMode): void {
  useWorkTrack.setState({ lanes })
}

export function setDensity(density: Density): void {
  useWorkTrack.setState({ density })
}

/** ▸ / ▾ of a Session: its Subagents on lanes of their own, or folded into a strip. */
export function toggleSession(id: string): void {
  const expanded = new Set(useWorkTrack.getState().expanded)
  if (expanded.has(id)) expanded.delete(id)
  else expanded.add(id)
  useWorkTrack.setState({ expanded })
}

// ── the hours of the Month cells (MonthGrid.tsx) ─────────────────────────────

const HOUR = 3_600_000

/** Hours as the cells write them: `1.9 h`. */
export const hoursText = (ms: number): string => `${(ms / HOUR).toFixed(1)} h`

/** The time `spans` cover inside the day that starts at `day`, each moment once. */
function dayWork(spans: readonly WorkSpan[], day: number): number {
  const end = addDays(day, 1)
  return intervalUnionLength(spans.filter((span) => span.start < end && span.end > day).map((span) => [Math.max(span.start, day), Math.min(span.end, end)] as const))
}

/** The spans a lane's cells count: a Session's folded Subagents too, a Run's Waves rather than the Run. */
const workOf = (lane: Lane): WorkSpan[] => [...lane.spans, ...lane.strip].filter((span) => span.kind !== 'run')

/** What a lane's cell of a day holds: hours of work, or for Gate runs the runs and how many failed. */
export function cellOf(lane: Lane, day: number): { value: number; words: string; text: string } | null {
  if (lane.kind === 'gate') {
    const end = addDays(day, 1)
    // A run counts on the day it started.
    const runs = lane.spans.filter((span) => span.start >= day && span.start < end)
    if (runs.length === 0) return null
    const failed = runs.filter((span) => span.outcome === 'failed').length
    return { value: runs.length, words: `${runs.length} gate run${runs.length === 1 ? '' : 's'}${failed > 0 ? `, ${failed} failed` : ''}`, text: String(runs.length) }
  }
  const work = dayWork(workOf(lane), day)
  if (work === 0) return null
  return { value: work, words: hoursText(work), text: (work / HOUR).toFixed(1) }
}

/** The hours that shade a cell fully: the busiest lane-day, kept between 4 and 14 hours. */
export function monthScale(lanes: readonly Lane[], days: readonly number[]): number {
  let most = 0
  for (const lane of lanes) {
    if (lane.kind === 'gate') continue
    for (const day of days) most = Math.max(most, cellOf(lane, day)?.value ?? 0)
  }
  return Math.min(14 * HOUR, Math.max(4 * HOUR, most))
}

// ── shares of the week and tokens (SummaryRow.tsx, LimitsPanel.tsx, SpanPanel.tsx) ──

/** A share of the 7-day window with its spread from the rounding of the window's share. */
export type Share = { share: number; low: number; high: number }

/** A share of the week as a number of percent: whole from 10 up, one decimal below, `<0.1` for a sliver. */
function percentNumber(share: number): string {
  const percent = share * 100
  if (percent === 0) return '0'
  if (percent < 0.05) return '<0.1'
  return percent >= 9.95 ? String(Math.round(percent)) : percent.toFixed(1)
}

/** A share of the week as the screens write it: `≈18%`, `≈2.4%`, `<0.1%`. */
export function percentText(share: number): string {
  const number = percentNumber(share)
  return number.startsWith('<') ? `${number}%` : `≈${number}%`
}

/** The spread of a share: `≈9.9–10% of the week`. */
export const spreadText = (share: Share): string => `≈${percentNumber(share.low)}–${percentNumber(share.high)}% of the week`

/** Tokens as the screens write them: `4.2M`, `210K`, `900`. */
export function tokensText(tokens: number): string {
  if (tokens >= 999_950) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`
  return String(Math.round(tokens))
}

/** The share of a context read from the prompt cache: `91%`; null without any context. */
export const cachedText = (share: number | null): string | null => (share === null ? null : `${Math.round(share * 100)}%`)

/**
 * The share of the week `weight` API dollars took: `k` of the calibration times the weight (shareOf of
 * share-estimate.mjs, as src/shared/ipc/ledger.ts leaves it to the renderer); null without an estimate.
 */
export const shareOfWeight = (calibration: LedgerCalibration, weight: number): Share | null => shareOf(calibration, weight)

/**
 * Whether totals are Codex work: tokens with no weight. The ledger weighs only Claude responses (countsOf of
 * src/shared/usage/ledger.ts, lossCostOf of cache-loss.ts), so such work has no share of the week and no API dollars:
 * the screens show its tokens only.
 */
export const unweighed = ({ weight, tokens }: { weight: number; tokens: number }): boolean => weight === 0 && tokens > 0

/** What the screens say instead of a share for work with no weight. */
export const NO_WEIGHT = 'no share: Codex responses are not weighed'

/** Why there is no estimate, as a line: `Not enough data yet: <why>`. */
export const notEnoughText = (calibration: Extract<LedgerCalibration, { estimate: false }>): string => `Not enough data yet: ${calibration.why}`

// ── the switch of the Runs tab ───────────────────────────────────────────────

export const runsTabOf = (state: Pick<WorkTrackState, 'tabs'>, projectId: string | undefined): RunsTab => (projectId === undefined ? 'history' : (state.tabs[projectId] ?? 'history'))

export function setRunsTab(projectId: string, tab: RunsTab): void {
  useWorkTrack.setState((state) => ({ tabs: { ...state.tabs, [projectId]: tab } }))
}

/** Back to nothing shown, for the tests. */
export function resetWorkTrack(): void {
  asked += 1
  askedStart = null
  pushedFor = -1
  unsubscribe?.()
  unsubscribe = null
  useWorkTrack.setState(INITIAL)
}
