// The Run history screen (worfy-flight-recorder ticket 18; decision 05): the view `history` of the main
// area, over the whole viewport instead of the Canvas. No tab of the toolbar opens it — the entries of
// ticket 20 call openRunHistory (open.ts) — and Esc goes back to where it was opened (worfy-project-panel
// ticket 10). Top to bottom: the header
// of the Run with the choice of another Run of the Project, «GitHub did not answer» with «Retry» while gh
// fails, the summary, the timeline with its filter, the details of the selected span (ticket 19). Times are local.
// The header also names the Run mode and sets the Epic forecast at the Run's start beside the actual share
// at its stop (worfy-resource-planner ticket 11; `fit` is not shown here), from the Run's list item, in
// whole percents by the rule of the forecast lines (share-percent.ts). A Run over a queue of Epics names them
// in order in its list item and its header, three at most and «+N» (worfy-autopilot-queue ticket 18). After the stop
// reason, «Guard · N refused» when the guard hook refused calls of the Run (worfy-harness-guarantees ticket 10); the
// block «Guard» under the details lists them. Under the summary, «Where the Limits went» (LimitsBlock.tsx; Epic
// worfy-limits-ledger ticket 08): the Run's share of the week by Ticket, role, round, model and cache loss.
import { useEffect, useRef } from 'react'
import { guardCountText } from '../../shared/autopilot/guard-deny'
import { RUN_MODE_LABELS } from '../../shared/autopilot/run-mode'
import { shareRangeText, shareText } from '../../shared/autopilot/share-percent'
import type { Span } from '../../shared/flight-recorder/spans'
import { readableReason } from '../../shared/ipc/channels'
import type { RunListItem, RunView } from '../../shared/ipc/runs'
import { leaveReturnable, setView, useNavigation } from '../session/navigation'
import { LoadFailed, Skeleton, SkeletonBlock, SkeletonLine } from '../theme/kit/Skeleton'
import { layerOf, openLayers } from '../theme/open-layers'
import { Select } from '../theme/Select'
import { actualNote, chooseRun, formatDuration, formatLocal, leaveRunHistory, readRunsAgain, returnToRunHistory, useRunHistory } from './store'
import { DetailPanel, GithubNotice } from './DetailPanel'
import { LimitsBlock } from './LimitsBlock'
import { epicsText, stopReasonText } from './span-words'
import { SummaryStrip } from './SummaryStrip'
import { Timeline } from './Timeline'
import './flight-recorder.css'

const STARTED_BY: Record<string, string> = { button: 'the Autopilot button', command: 'a command in a chat', tool: 'a Session (autopilot_start)' }

function runOption(item: RunListItem): string {
  return `${formatLocal(Date.parse(item.startedAt))} · ${epicsText(item.epics ?? [item.epic])}${item.live ? ' · live' : ''}`
}

/**
 * «Forecast 18–31% · actual 24%»: the Epic forecast at the Run's start beside the share of the week its
 * Waves took. Nothing for a Run without a forecast line (before worfy-resource-planner ticket 07). The
 * actual is unknown without run-stopped.actual and when no Wave gave a sample; a tooltip says how many
 * Waves it counts when some finished Wave is not in it.
 */
function ForecastAndActual({ item }: { item: RunListItem }) {
  const { forecast, actual } = item
  if (forecast === null) return null
  const range = forecast.low === null || forecast.high === null ? 'Forecast: not enough data' : `Forecast ${shareRangeText({ low: forecast.low, high: forecast.high })}`
  const fact = actual === null || actual.counted === 0 ? 'actual: unknown' : `actual ${shareText(actual.share)}`
  const title = actualNote(actual)
  return (
    <span data-testid="run-history-forecast" title={title}>
      {range} · {fact}
    </span>
  )
}

/** The Tickets of the Run by how they ended, as the header counts them. */
function ticketCounts(spans: readonly Span[]): { done: number; blocked: number; cutOff: number; other: number } {
  const counts = { done: 0, blocked: 0, cutOff: 0, other: 0 }
  for (const span of spans) {
    if (span.kind !== 'ticket') continue
    if (span.outcome === 'ok') counts.done += 1
    else if (span.outcome === 'blocked') counts.blocked += 1
    else if (span.outcome === 'cut-off') counts.cutOff += 1
    else counts.other += 1
  }
  return counts
}

/** Retries: the attempts from #2 on of the work of the Run (an implementer sent back, a CI run again). */
const retries = (spans: readonly Span[]): number => spans.filter((span) => span.attempt > 1 && (span.kind === 'agent' || span.kind === 'ci' || span.kind === 'gate' || span.kind === 'script')).length

/**
 * How the Run stopped, from the timeline itself (its Run span): a Run that stops while on screen says so
 * with its next change (`runs.patched`), not with the list read while it went on.
 */
function stopWords(view: RunView, run: Span | undefined): string {
  if (view.timeline.live) return 'running'
  // A cut-off Run has no run-stopped line: the Journal just ends.
  if (run === undefined || run.end === null || run.outcome === 'cut-off') return 'no stop in the Journal'
  // Why a start was refused is the Run's note (from-journal.ts); its bar and its details show it there.
  return run.reason === null ? 'stopped' : `stopped: ${stopReasonText(run.reason)}${run.note === null ? '' : `: ${run.note}`}`
}

/**
 * The top of the screen: the Run picker, and the facts of the Run once its timeline is there. One
 * element in every state, so the picker keeps the focus while another Run is computed.
 */
function Header({ view, runs, run: chosen }: { view: RunView | undefined; runs: readonly RunListItem[]; run: string }) {
  const epic = useRunHistory((state) => state.epic)
  const picker = (
    <Select aria-label="Run" value={chosen} options={runs.map((each) => ({ value: each.run, label: runOption(each) }))} onChange={(run) => void chooseRun(run)} data-testid="run-history-choose" />
  )
  if (view === undefined || view.run !== chosen)
    return (
      <header className="w-fr-header" data-testid="run-history-header">
        <h1 className="w-fr-header__title">Run history</h1>
        {picker}
        {epic !== null ? <span className="w-fr-chip">Epic filter: {epic}</span> : null}
      </header>
    )
  const item = runs.find((each) => each.run === view.run)
  const run = view.timeline.spans.find((span) => span.kind === 'run')
  const counts = ticketCounts(view.timeline.spans)
  const waves = view.timeline.spans.filter((span) => span.kind === 'wave').length
  // A Run over a queue names its Epics in order (worfy-autopilot-queue ticket 18); the view follows the queue live.
  const epics = view.epics ?? item?.epics ?? [view.epic]
  // The stop reason in the problem colour when the Run ended on a block or a failure (STOP_OUTCOMES, from-journal.ts).
  const problem = run?.outcome === 'blocked' || run?.outcome === 'failed'
  return (
    <header className="w-fr-header" data-testid="run-history-header">
      <h1 className="w-fr-header__title">Run history</h1>
      {picker}
      {epic !== null ? <span className="w-fr-chip">Epic filter: {epic}</span> : null}
      <span title={epics.length > 3 ? epics.join(' → ') : undefined}>
        {epics.length > 1 ? 'Epics' : 'Epic'} <b data-testid="run-history-epic">{epicsText(epics)}</b>
      </span>
      {run !== undefined ? (
        <>
          <span data-testid="run-history-when">
            {formatLocal(run.start)} → {run.end === null ? 'now' : formatLocal(run.end)}
          </span>
          <b data-testid="run-history-duration">{formatDuration(run.until - run.start)}</b>
        </>
      ) : null}
      <span className={`w-fr-chip${problem ? ' w-fr-chip--problem' : ''}`} data-testid="run-history-reason">
        {stopWords(view, run)}
      </span>
      {view.guard !== undefined && view.guard.length > 0 ? (
        <span className="w-fr-chip w-fr-chip--problem" data-testid="run-history-guard-line" title="The block Guard under the details lists them">
          {guardCountText(view.guard.length)}
        </span>
      ) : null}
      <span>
        Waves <b>{waves}</b>
      </span>
      <span data-testid="run-history-tickets">
        Tickets <b>{counts.done}</b> done · <b>{counts.blocked}</b> blocked · <b>{counts.cutOff}</b> cut-off
        {counts.other > 0 ? (
          <>
            {' '}
            · <b>{counts.other}</b> {view.timeline.live ? 'not done yet' : 'stopped'}
          </>
        ) : null}
      </span>
      <span data-testid="run-history-retries">
        Retries <b>{retries(view.timeline.spans)}</b>
      </span>
      {item?.mode != null ? (
        <span data-testid="run-history-mode">
          Mode <b>{RUN_MODE_LABELS[item.mode]}</b>
        </span>
      ) : null}
      {item !== undefined ? <ForecastAndActual item={item} /> : null}
      {item?.by != null ? <span data-testid="run-history-by">Started by {STARTED_BY[item.by] ?? item.by}</span> : null}
      <span className="w-fr-muted">Times are local</span>
    </header>
  )
}

/** The outlines of a timeline: how deep each row stands, then where its bar begins and how long it is, in percent. */
const ROWS = [
  [0, 2, 92],
  [1, 2, 40],
  [2, 4, 14],
  [2, 12, 28],
  [1, 44, 48],
  [2, 46, 18],
  [2, 58, 30],
  [2, 80, 12],
] as const

/** The outlines of the summary and of the rows: the timeline is not here yet (worfy-polish ticket 622). */
function TimelineLoading({ what }: { what: string }) {
  return (
    <Skeleton what={what} testId="run-history-reading">
      <div className="w-fr-summary">
        <SkeletonBlock style={{ width: 320, height: 56 }} />
        <SkeletonBlock style={{ width: 240, height: 56 }} />
      </div>
      {ROWS.map(([depth, left, width]) => (
        <div key={`${depth}-${left}`} className="w-fr-row">
          <div className="w-fr-row__tree" style={{ paddingLeft: 20 + depth * 14 }}>
            <SkeletonLine width={64} />
          </div>
          <div className="w-fr-row__bars">
            <SkeletonBlock style={{ position: 'absolute', top: 5, bottom: 5, left: `${left}%`, width: `${width}%` }} />
          </div>
        </div>
      ))}
    </Skeleton>
  )
}

/**
 * The screen of the view `history`. `activeProjectId` is the Project the window shows: when it changes,
 * the screen of another Project's Runs gives way to the Canvas.
 */
export function RunHistoryView({ activeProjectId }: { activeProjectId?: string }) {
  const active = useNavigation((state) => state.view === 'history')
  const projectId = useRunHistory((state) => state.projectId)
  const runs = useRunHistory((state) => state.runs)
  const view = useRunHistory((state) => state.view)
  const error = useRunHistory((state) => state.error)
  const run = useRunHistory((state) => state.run)
  const focusAsked = useRunHistory((state) => state.focusAsked)
  const root = useRef<HTMLDivElement>(null)
  const focused = useRef(0)
  const lastProject = useRef(activeProjectId)

  // Main stops sending the timeline once the window shows another view, and sends it again once the window is back.
  useEffect(() => {
    if (active) void returnToRunHistory()
    else leaveRunHistory()
  }, [active])

  // Another Project picked in the sidebar: the Runs on screen are not its own.
  useEffect(() => {
    const before = lastProject.current
    lastProject.current = activeProjectId
    if (before === activeProjectId) return
    if (useNavigation.getState().view === 'history') setView('canvas')
  }, [activeProjectId])

  // The focus asked by openRunHistory: on the Run picker once the list is there, else on the screen.
  useEffect(() => {
    if (!active || focusAsked === focused.current || runs === undefined) return
    focused.current = focusAsked
    const target = root.current?.querySelector<HTMLElement>('[data-testid="run-history-choose"]') ?? root.current
    target?.focus()
  }, [active, focusAsked, runs])

  // Esc goes back where the screen was opened (leaveReturnable), unless something else takes it: an open
  // layer — a dialog, a menu, a
  // Select's list (theme/open-layers.ts); each closes on the same press, whether it is still in the
  // document or already gone with the press — or a text field.
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target instanceof Element ? event.target : null
      if (layerOf(target) !== null || target?.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return
      // Only one on screen: the hidden views (AppShell keeps them mounted) may hold a dialog of their own.
      if (openLayers().length > 0) return
      leaveReturnable('history')
    }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [active])

  let body
  if (projectId === null) body = <p className="w-fr-empty">No Run is open. Run history opens from a stopped Run, an Epic or the Command palette.</p>
  else if (runs === undefined) body = <TimelineLoading what="the Runs of the Project" />
  else if (runs.length === 0 && error === null) body = <p className="w-fr-empty">This Project has no Autopilot Runs yet.</p>
  else if (view === undefined || view.run !== run)
    body = (
      <>
        {runs.length > 0 && run !== null ? <Header view={view} runs={runs} run={run} /> : null}
        {error === null ? (
          <TimelineLoading what="the timeline of the Run" />
        ) : (
          <div className="w-fr-empty">
            <LoadFailed text="The Run could not be read" reason={error} onRetry={() => void readRunsAgain()} />
          </div>
        )}
      </>
    )
  else
    body = (
      <>
        <Header view={view} runs={runs} run={run} />
        {view.error !== null ? (
          <div className="w-fr-notice" role="status">
            The timeline stopped following the Run: {readableReason(view.error)}
          </div>
        ) : null}
        <GithubNotice view={view} />
        <SummaryStrip view={view} />
        <LimitsBlock view={view} />
        {/* A Run of its own: the filter of another Run does not carry over. */}
        <Timeline key={view.run} view={view} />
        <DetailPanel view={view} />
        {view.skippedLines > 0 ? <p className="w-fr-footnote">{view.skippedLines} lines of the Journal were left out: not JSON, or of an unknown kind.</p> : null}
      </>
    )

  return (
    <div className="w-fr" data-testid="run-history" aria-label="Run history" ref={root} tabIndex={-1}>
      {body}
    </div>
  )
}
