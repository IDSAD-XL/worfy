// The state of the Run history screen (worfy-flight-recorder ticket 18): which Project and Run it shows,
// the Runs to choose from, the timeline main computed for the Run (src/shared/ipc/runs.ts), and what the
// user did on it — the span selected, the rows open, the stretch of time on screen. Main keeps sending what
// changed of the open Run while it goes on (`runs.patched`, or the whole view as `runs.changed`; decision 07,
// worfy-perf ticket 10): a change of a view this screen does not have opens the Run again. The screen lets it go
// (`runs.close`) when it shows another one or the window leaves the view, and takes it again when the window comes back
// to the view (returnToRunHistory). The ledger of the Run on screen
// (`ledger.read`, Epic worfy-limits-ledger ticket 08) is read once its timeline is there, and again when the Run
// stops on screen: its Journal's `actual` comes with the stop.
import { create } from 'zustand'
import type { LedgerView } from '../../shared/ipc/ledger'
import { applyRunPatch, type RunListItem, type RunPatch, type RunView } from '../../shared/ipc/runs'
import type { Span } from '../../shared/flight-recorder/spans'
import { invoke, subscribe } from '../ipc'

/** A stretch of the time axis, ms since the epoch. */
export interface TimeWindow {
  from: number
  to: number
}

export interface RunHistoryState {
  projectId: string | null
  /** The Epic the list keeps to (opened from an Epic's menu); null — every Run of the Project. */
  epic: string | null
  /** The Runs of the Project, newest first; undefined until main answers. */
  runs: RunListItem[] | undefined
  /** The Run on screen; null — none chosen yet (the newest is taken once the list comes). */
  run: string | null
  view: RunView | undefined
  /** Why the list or the timeline could not be had. */
  error: string | null
  selected: string | null
  /** The rows shown open; filled with the defaults when a Run's first timeline comes. */
  expanded: ReadonlySet<string>
  /** The stretch on screen; null — the whole Run («Fit»), which follows a live Run's end. */
  window: TimeWindow | null
  /** Bumped by each openRunHistory: the screen moves the focus to the Run picker once the list is there. */
  focusAsked: number
  /** Where the Limits of a Run went (LimitsBlock.tsx): the ledger of `run`, or why it could not be read; undefined until main answers. */
  limits: RunLimits | undefined
}

/** The answer of `ledger.read` for a Run: its ledger, or the error. */
export type RunLimits = { run: string; ledger: LedgerView; error: null } | { run: string; ledger: null; error: string }

const INITIAL: RunHistoryState = { projectId: null, epic: null, runs: undefined, run: null, view: undefined, error: null, selected: null, expanded: new Set(), window: null, focusAsked: 0, limits: undefined }

export const useRunHistory = create<RunHistoryState>(() => INITIAL)

/** The id of the row of each lane, beside the spans' own ids. */
export const WAIT_LANE = 'lane:wait'
export const ORCHESTRATOR_LANE = 'lane:orchestrator'

/**
 * The Run whose `runs.changed` this window takes, as main knows it: opened and not closed yet. Main
 * takes this window's calls in the order they are sent, and an open registers the window before it
 * computes anything (src/main/flight-recorder/service.ts, `open`; test/contract/runs-ipc.test.ts), so
 * what main holds follows the opens and closes sent from here, whatever order their answers come in.
 */
let held: { projectId: string; run: string } | null = null
let subscribed = false
/**
 * Bumped by every showRuns and by leaving the view: a list main answers after either is for a screen
 * that is no longer there, and opens nothing.
 */
let shown = 0
/** The window left the view and nothing was opened on the screen since: coming back takes up what it shows. */
let left = false
/** Bumped by every ledger read and by every change of the Run on screen: an older answer is not taken. */
let limitsAsked = 0

/** The newest change of the Run on screen that could not be applied: main has a view this new. Not yet asked for. */
let missed = -1
/** An open sent to have the whole view of the Run on screen again: one at a time. */
let reopening = false

function onChanged(view: RunView): void {
  const state = useRunHistory.getState()
  if (view.projectId !== state.projectId || view.run !== state.run) return
  // An older one: main's answer to an open overtook it, or came late.
  if (view.rev !== undefined && state.view?.rev !== undefined && view.rev < state.view.rev) return
  const stopped = state.view?.run === view.run && state.view.timeline.live && !view.timeline.live
  useRunHistory.setState({ view })
  // The Run stopped on screen: the list read while it went on still calls it live, and its ledger had no `actual`.
  if (stopped) {
    void relist()
    void readLimits(view.projectId, view.run)
  }
}

function onPatched(patch: RunPatch): void {
  const { projectId, run, view } = useRunHistory.getState()
  if (patch.projectId !== projectId || patch.run !== run) return
  if (view !== undefined && view.rev === patch.from) {
    onChanged(applyRunPatch(view, patch))
    return
  }
  // A change of a view that is not here: of one still on its way (the answer to the open), one that was lost, or an
  // older one than the view on screen, for which reopen() does nothing.
  missed = Math.max(missed, patch.rev)
  if (view !== undefined) void reopen()
}

/** Has main send the whole view of the Run on screen again, once, when what is on screen is older than main's. */
async function reopen(): Promise<void> {
  const mine = held
  if (reopening || mine === null || missed <= (useRunHistory.getState().view?.rev ?? -1)) return
  reopening = true
  missed = -1
  const result = await invoke('runs.open', { ...mine, patches: true })
  reopening = false
  // Let go meanwhile: its close went to main after this open. An open that failed is tried again at the next change.
  if (held === mine && result.ok) onChanged(result.value)
  // A change that came meanwhile, newer than the answer.
  void reopen()
}

/**
 * Reads the ledger of the Run on screen. The ledger is computed from the transcripts each time (ADR-0092), so a live
 * Run is not read again on every `runs.changed`: only on its open and on its stop.
 */
async function readLimits(projectId: string, run: string): Promise<void> {
  limitsAsked += 1
  const asked = limitsAsked
  const result = await invoke('ledger.read', { projectId, scope: { kind: 'run', run } })
  const state = useRunHistory.getState()
  if (asked !== limitsAsked || state.projectId !== projectId || state.run !== run) return
  useRunHistory.setState({ limits: result.ok ? { run, ledger: result.value, error: null } : { run, ledger: null, error: result.error } })
}

/** Reads the list of Runs again for the screen as it is; dropped when the screen changed meanwhile. */
async function relist(): Promise<void> {
  const { projectId, epic } = useRunHistory.getState()
  if (projectId === null) return
  const asked = shown
  const listed = await invoke('runs.list', epic === null ? { projectId } : { projectId, epic })
  if (asked !== shown || !listed.ok) return
  useRunHistory.setState({ runs: listed.value.runs })
}

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  try {
    subscribe('runs.changed', onChanged)
    subscribe('runs.patched', onPatched)
  } catch (error) {
    subscribed = false
    console.error('runs.changed, runs.patched: cannot subscribe', error)
  }
}

function letGo(): void {
  if (held === null) return
  const { projectId, run } = held
  held = null
  void invoke('runs.close', { projectId, run })
}

/** The rows open when a Run is first shown: the Run, its Waves and Tickets, and the Wait lane. */
export function defaultExpanded(view: RunView): Set<string> {
  const open = new Set<string>([WAIT_LANE])
  for (const span of view.timeline.spans) if (span.kind === 'run' || span.kind === 'wave' || span.kind === 'ticket') open.add(span.id)
  return open
}

async function openRun(projectId: string, run: string): Promise<void> {
  letGo()
  ensureSubscribed()
  const mine = { projectId, run }
  held = mine
  missed = -1
  const result = await invoke('runs.open', { projectId, run, patches: true })
  // Another Run was chosen, or the window left the view, while main computed this one: its close went
  // to main after this open, and main holds nothing for it. No second close: the same Run may be open
  // again since, and main keeps one subscription per window and Run, which that close would end.
  if (held !== mine) return
  if (!result.ok) {
    held = null
    useRunHistory.setState({ error: result.error })
    return
  }
  // A whole view main sent since may have come first.
  const sent = useRunHistory.getState().view
  const view = sent?.run === run && (sent.rev ?? -1) > (result.value.rev ?? -1) ? sent : result.value
  useRunHistory.setState({ view, error: null, expanded: defaultExpanded(view), window: null, selected: null })
  // Not awaited: the open answers once the timeline is there; the ledger, computed from the transcripts, comes after.
  void readLimits(projectId, run)
  // A change came before this answer, and it is newer.
  void reopen()
}

/**
 * Takes up the Run whose timeline is on screen again: main let it go when the window left. The answer takes the place of
 * the timeline as a change of it does, so the span selected, the rows open and the stretch of time stay.
 */
async function followAgain(view: RunView): Promise<void> {
  ensureSubscribed()
  const mine = { projectId: view.projectId, run: view.run }
  held = mine
  missed = -1
  const result = await invoke('runs.open', { ...mine, patches: true })
  // Left again, or another Run chosen, while main computed this one (openRun).
  if (held !== mine) return
  if (!result.ok) {
    held = null
    useRunHistory.setState((state) => (state.view?.run === view.run ? { view: { ...state.view, error: result.error } } : {}))
    return
  }
  // A change that came before this answer has asked for the whole view already (onPatched): a timeline is on screen.
  onChanged(result.value)
}

/**
 * The window is back on the view with nothing newly opened on it — «← Run history» of a Sequence, Esc out of a story
 * (session/navigation.ts): the Run on screen is followed again, and a list or a timeline that had not come before the
 * window left is asked for again.
 */
export async function returnToRunHistory(): Promise<void> {
  if (!left) return
  left = false
  const { projectId, epic, runs, run, view } = useRunHistory.getState()
  if (projectId === null) return
  if (run === null || runs === undefined || runs.length === 0) await showRuns(projectId, run ?? undefined, epic ?? undefined)
  else if (view?.run === run) await followAgain(view)
  else await openRun(projectId, run)
}

/**
 * Shows the Runs of a Project on the screen: `run` when given, else the newest one; with `epic`, only
 * that Epic's Runs are in the list (decision 06, Q2). Answers once the timeline is there or has failed.
 */
export async function showRuns(projectId: string, run?: string, epic?: string): Promise<void> {
  letGo()
  left = false
  shown += 1
  limitsAsked += 1
  const asked = shown
  const { focusAsked } = useRunHistory.getState()
  useRunHistory.setState({ ...INITIAL, projectId, epic: epic ?? null, run: run ?? null, focusAsked })
  const listed = await invoke('runs.list', epic === undefined ? { projectId } : { projectId, epic })
  // Another showRuns, or the window left the view, while main read the list.
  if (asked !== shown) return
  const state = useRunHistory.getState()
  if (!listed.ok) {
    useRunHistory.setState({ runs: [], error: listed.error })
    return
  }
  const chosen = state.run ?? listed.value.runs[0]?.run ?? null
  useRunHistory.setState({ runs: listed.value.runs, run: chosen })
  if (chosen !== null) await openRun(projectId, chosen)
}

/** The header's choice of another Run of the list. */
export async function chooseRun(run: string): Promise<void> {
  const { projectId } = useRunHistory.getState()
  if (projectId === null) return
  limitsAsked += 1
  useRunHistory.setState({ run, view: undefined, error: null, selected: null, window: null, limits: undefined })
  await openRun(projectId, run)
}

/** Retry of a read that failed: of the list, or of the timeline of the chosen Run. */
export async function readRunsAgain(): Promise<void> {
  const { projectId, runs, run, epic } = useRunHistory.getState()
  if (projectId === null) return
  if (run === null || runs === undefined || runs.length === 0) await showRuns(projectId, run ?? undefined, epic ?? undefined)
  else await chooseRun(run)
}

/**
 * The window left the view: main stops sending this Run's timeline, and a list or a timeline main
 * answers later opens nothing. What is on screen stays, for returnToRunHistory.
 */
export function leaveRunHistory(): void {
  left = true
  shown += 1
  letGo()
}

/** Asks the screen to put the focus on the Run picker (openRunHistory). */
export function askFocus(): void {
  useRunHistory.setState((state) => ({ focusAsked: state.focusAsked + 1 }))
}

/** Whether the screen holds the Run open in main now (for the tests). */
export const holdsRun = (): boolean => held !== null

export function selectSpan(id: string | null): void {
  useRunHistory.setState({ selected: id })
}

/** Selects a span and opens the rows above it, so its row is on screen (a card of the summary). */
export function revealSpan(id: string): void {
  const { view, expanded } = useRunHistory.getState()
  const spans = new Map((view?.timeline.spans ?? []).map((span) => [span.id, span]))
  const open = new Set(expanded)
  let span: Span | undefined = spans.get(id)
  while (span !== undefined) {
    // A Ticket hangs off the Run but is drawn under the Wave it started in (displayChildren): that row too.
    const wave = span.kind === 'ticket' ? firstWaveOf(span, spans.values()) : undefined
    if (wave !== undefined) open.add(wave.id)
    const parent: string | null = span.parent
    if (parent === null) break
    open.add(parent)
    span = spans.get(parent)
  }
  useRunHistory.setState({ selected: id, expanded: open })
}

export function toggleRow(id: string): void {
  const open = new Set(useRunHistory.getState().expanded)
  if (open.has(id)) open.delete(id)
  else open.add(id)
  useRunHistory.setState({ expanded: open })
}

/** «Expand all»: every row with rows under it. */
export function expandAll(ids: readonly string[]): void {
  useRunHistory.setState({ expanded: new Set(ids) })
}

/** «Collapse»: the Run and its Waves stay open, every Ticket and lane closes. */
export function collapseAll(): void {
  const { view } = useRunHistory.getState()
  const open = new Set<string>()
  for (const span of view?.timeline.spans ?? []) if (span.kind === 'run' || span.kind === 'wave') open.add(span.id)
  useRunHistory.setState({ expanded: open })
}

export function setTimeWindow(window: TimeWindow | null): void {
  useRunHistory.setState({ window })
}

// ── the rows of the tree ─────────────────────────────────────────────────────

/** The Wave a Ticket's row is drawn under: the first of its Waves. */
export function firstWaveOf(ticket: Span, spans: Iterable<Span>): Span | undefined {
  const waves = ticket.links.waves ?? (ticket.links.wave === undefined ? [] : [ticket.links.wave])
  if (waves.length === 0) return undefined
  const first = Math.min(...waves)
  for (const span of spans) if (span.kind === 'wave' && span.links.wave === first) return span
  return undefined
}

/** A row of the timeline: a lane of the Run, or a span of the tree, with the rows drawn under it. */
export interface Row {
  id: string
  /** The span of the row; null for a lane, whose children are its spans. */
  span: Span | null
  lane: 'wait' | 'orchestrator' | null
  depth: number
  children: Span[]
  open: boolean
}

const byStart = (a: Span, b: Span): number => a.start - b.start || a.id.localeCompare(b.id)

/**
 * The spans drawn under a span in the tree: a Run shows its Waves, then what else hangs off it; a Wave
 * shows the Tickets that started in it (a Ticket of several Waves is one row, under its first); the rest
 * show their children. The lanes' spans are not in the tree.
 */
export function displayChildren(span: Span, spans: readonly Span[]): Span[] {
  const tree = spans.filter((each) => each.lane === 'tree')
  if (span.kind === 'wave') return tree.filter((each) => each.kind === 'ticket' && firstWaveOf(each, spans)?.id === span.id).sort(byStart)
  const children = tree.filter((each) => each.parent === span.id)
  if (span.kind !== 'run') return children.sort(byStart)
  const waves = children.filter((each) => each.kind === 'wave').sort((a, b) => (a.links.wave ?? 0) - (b.links.wave ?? 0))
  const rest = children.filter((each) => each.kind !== 'wave' && !(each.kind === 'ticket' && firstWaveOf(each, spans) !== undefined)).sort(byStart)
  return [...waves, ...rest]
}

/** The rows on screen, top to bottom: the Wait lane, the Orchestrator lane, then the tree from the Run. */
export function buildRows(spans: readonly Span[], expanded: ReadonlySet<string>): Row[] {
  const rows: Row[] = []
  const lane = (id: string, which: 'wait' | 'orchestrator') => {
    const children = spans.filter((span) => span.lane === which).sort(byStart)
    rows.push({ id, span: null, lane: which, depth: 0, children, open: expanded.has(id) })
    if (expanded.has(id)) for (const span of children) rows.push({ id: span.id, span, lane: null, depth: 1, children: [], open: false })
  }
  lane(WAIT_LANE, 'wait')
  lane(ORCHESTRATOR_LANE, 'orchestrator')
  const walk = (span: Span, depth: number) => {
    const children = displayChildren(span, spans)
    const open = expanded.has(span.id)
    rows.push({ id: span.id, span, lane: null, depth, children, open })
    if (open) for (const child of children) walk(child, depth + 1)
  }
  const run = spans.find((span) => span.kind === 'run')
  if (run !== undefined) walk(run, 0)
  return rows
}

/** Every row that has rows under it: what «Expand all» opens. */
export function expandableIds(spans: readonly Span[]): string[] {
  const ids = [WAIT_LANE, ORCHESTRATOR_LANE].filter((id) => spans.some((span) => span.lane === (id === WAIT_LANE ? 'wait' : 'orchestrator')))
  for (const span of spans) if (span.lane === 'tree' && displayChildren(span, spans).length > 0) ids.push(span.id)
  return ids
}

/** Back to nothing shown, for the tests. */
export function resetRunHistory(): void {
  held = null
  missed = -1
  reopening = false
  left = false
  shown += 1
  limitsAsked += 1
  // A test gives each case a bridge of its own: the next open subscribes to it.
  subscribed = false
  useRunHistory.setState(INITIAL)
}

// ── words and numbers on screen ──────────────────────────────────────────────

const two = (value: number): string => String(value).padStart(2, '0')

/** Why a finished Wave is not in the actual: the rule of the samples (waveGrowth, limits-estimate.ts). */
const UNCOUNTED_WHY = 'a Wave counts only with fresh Limits at both ends and no week reset inside it'

/**
 * The tooltip of a Run's actual share (run-stopped.actual) when some finished Wave is not in it: the Run header and the
 * block «Where the Limits went» say it alike. Undefined when every Wave is counted.
 */
export function actualNote(actual: { waves: number; counted: number } | null | undefined): string | undefined {
  return actual != null && actual.counted < actual.waves ? `Actual counts ${actual.counted} of ${actual.waves} Waves: ${UNCOUNTED_WHY}` : undefined
}

/** A duration as the screen writes it: `40s`, `12m 05s`, `4h 48m`. */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return hours > 0 ? `${hours}h ${two(minutes)}m` : `${minutes}m ${two(seconds % 60)}s`
}

const dateTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** A moment in local time with its date: `Oct 18, 01:29`. */
export const formatLocal = (ms: number): string => dateTime.format(ms)

/** A moment in local time on the axis: `01:30`. */
export function formatClock(ms: number): string {
  const date = new Date(ms)
  return `${two(date.getHours())}:${two(date.getMinutes())}`
}
