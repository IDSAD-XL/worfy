// The Work track view (worfy-work-track ticket 09; spec «What the owner sees», 1–2, 4–6; the prototype on
// Card card-dcf3918a): the row of controls — the switch of the Runs tab, Period «Day | Week | Month» (Week
// by default) with ‹ › and the words of the period, Lanes «by Session | by Epic», Density «compact |
// comfortable» — then the lanes of the period (Lanes.tsx; the Month as cells of days, MonthGrid.tsx) and
// the legend of the colours. The answer of main comes at once without the slow sources, which a line names
// while they are read; a source that fails is a hatched «no data» on the lanes, not an empty screen.
//
// Ticket 10 adds the summary of the period over the lanes (SummaryRow.tsx) and the Span panel on their right
// (SpanPanel.tsx): a click on a bar or on a merged PR's diamond — anything that carries `data-span-id` —
// selects that Span; another period or Project clears the choice.
//
// Live (worfy-agent-turn ticket 10): a Day or a Week that holds now is followed by main while the view is on screen
// (store.ts: `workTrack.watch`, its pushes, `workTrack.unwatch` when the view goes). A push replaces the view only: the
// unfolded Sessions, the density, the chosen Span and the scroll of the lanes stay, as the lanes keep their elements.
// Between pushes «now» moves on every LIVE_TICK_MS, so the open spans grow to the «now» line; the whole period is always
// in the width of the track (positions are percents, no side scroll), so the line never leaves the frame. The same timer
// has the store read the period again once «today» is another day (catchUpPeriod).
import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { readableReason } from '../../shared/ipc/channels'
import type { WorkTrackSlowSource } from '../../shared/ipc/work-track'
import type { PeriodKind } from '../../shared/work-track/facts'
import { buildSpans } from '../../shared/work-track/lanes'
import { Skeleton, SkeletonBlock, SkeletonLine } from '../theme/kit/Skeleton'
import { SpinnerWords } from '../theme/kit/Spinner'
import { SegmentedControl, type SegmentOption } from '../theme/primitives'
import { Lanes } from './Lanes'
import { SpanPanel } from './SpanPanel'
import { canGoLater, catchUpPeriod, leaveWorkTrack, LIVE_TICK_MS, periodLabel, periodOf, readWorkTrack, setDensity, setLanes, setPeriod, shiftPeriod, showWorkTrack, useWorkTrack, type Density, type LaneMode } from './store'
import { SummaryRow } from './SummaryRow'
import './work-track.css'

const PERIODS: readonly SegmentOption<PeriodKind>[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
]
const LANES: readonly SegmentOption<LaneMode>[] = [
  { value: 'session', label: 'by Session' },
  { value: 'epic', label: 'by Epic' },
]
const DENSITIES: readonly SegmentOption<Density>[] = [
  { value: 'compact', label: 'compact' },
  { value: 'comfortable', label: 'comfortable' },
]

const SLOW_WORDS: Readonly<Record<WorkTrackSlowSource, string>> = { transcripts: 'transcripts', github: 'GitHub' }

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="w-wt-group">
      <span className="w-wt-group__label" aria-hidden="true">
        {label}
      </span>
      {children}
    </div>
  )
}

function Legend() {
  const swatch = (kind: string, words: string) => (
    <span className="w-wt-legend__item">
      <i className={`w-wt-legend__swatch w-wt-bar--${kind}`} aria-hidden="true" />
      {words}
    </span>
  )
  return (
    <footer className="w-wt-legend" data-testid="work-track-legend">
      {swatch('turn', 'Session turn')}
      {swatch('implementer', 'implementer')}
      {swatch('verifier', 'verifier')}
      {swatch('agent', 'other Subagent')}
      {swatch('wave', 'Run / Wave')}
      {swatch('gate', 'gate run')}
      <span className="w-wt-legend__item">
        <i className="w-wt-legend__swatch w-wt-legend__swatch--problem" aria-hidden="true" />
        failed / rejected
      </span>
      <span className="w-wt-legend__item">
        <i className="w-wt-legend__swatch w-wt-legend__swatch--waiting" aria-hidden="true" />
        waits for you
      </span>
      <span className="w-wt-legend__item">
        <i className="w-wt-legend__swatch w-wt-legend__swatch--error" aria-hidden="true" />
        error
      </span>
      <span className="w-wt-legend__item">
        <i className="w-wt-legend__diamond" aria-hidden="true" />
        PR merged
      </span>
      <span className="w-wt-legend__item">
        <i className="w-wt-legend__swatch w-wt-legend__swatch--gap" aria-hidden="true" />
        no data
      </span>
      <span className="w-wt-legend__note">All Sessions of this Machine, hidden and archived too · titles only · times are local</span>
    </footer>
  )
}

/** Where the bar of each lane begins and how long it is, in percent of the track: the outlines of a period. */
const BARS = [
  [6, 22],
  [30, 14],
  [18, 40],
  [52, 26],
  [8, 12],
  [64, 20],
  [38, 34],
  [74, 16],
] as const

/** The outlines of the summary and of the lanes: the period is not read yet (worfy-polish ticket 622). */
function LanesLoading() {
  return (
    <Skeleton what="the Work track" testId="work-track-reading">
      <div className="w-wt-summary">
        <SkeletonBlock style={{ width: 320, height: 32 }} />
        <SkeletonBlock style={{ width: 240, height: 32 }} />
      </div>
      {BARS.map(([left, width]) => (
        <div key={left} className="w-wt-lane">
          {/* Where a lane's title begins: after its toggle and its colour. */}
          <span className="w-wt-name" style={{ paddingLeft: 30 }}>
            <SkeletonLine width={60} />
          </span>
          <span className="w-wt-track">
            <SkeletonBlock className="w-wt-bar" style={{ left: `${left}%`, width: `${width}%` }} />
          </span>
        </div>
      ))}
    </Skeleton>
  )
}

/**
 * The Work track of `projectId`. `active` — the window shows the Runs tab: the view reads the Project's
 * Work track each time it becomes active. `switcher` — the switch of the Runs tab, first in the row.
 */
export function WorkTrackView({ projectId, active, switcher }: { projectId: string; active: boolean; switcher: ReactNode }) {
  const period = useWorkTrack((state) => state.period)
  const day = useWorkTrack((state) => state.day)
  const lanes = useWorkTrack((state) => state.lanes)
  const density = useWorkTrack((state) => state.density)
  const expanded = useWorkTrack((state) => state.expanded)
  const view = useWorkTrack((state) => (state.view?.projectId === projectId ? state.view : undefined))
  const error = useWorkTrack((state) => state.error)

  // The Span chosen, with the Project and the period it was chosen in: another one shows no panel.
  const [selected, setSelected] = useState<{ id: string; on: string } | null>(null)
  const close = useCallback(() => setSelected(null), [])
  const on = `${projectId}\n${period}\n${day ?? 'today'}`

  useEffect(() => {
    if (!active) return
    void showWorkTrack(projectId)
    return () => leaveWorkTrack(projectId)
  }, [active, projectId])

  // While main follows the period, «now» moves on between its pushes and the open spans grow to it (LIVE_TICK_MS).
  const live = useWorkTrack((state) => state.live)
  const ticking = active && live && view !== undefined
  const [tick, setTick] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => {
      // First: past midnight the words of the period and the lanes move on together.
      catchUpPeriod()
      // A tick older than the view's own «now» draws nothing: the view's now stands until the next one.
      if (ticking) setTick(Date.now())
    }, LIVE_TICK_MS)
    return () => clearInterval(timer)
  }, [active, ticking])
  const drawn = useMemo(() => (view === undefined || !ticking || tick <= Date.parse(view.now) ? view : { ...view, now: new Date(tick).toISOString() }), [view, ticking, tick])

  const shown = periodOf({ period, day })
  const later = canGoLater({ period, day })
  const chosen = selected?.on === on ? selected.id : null
  const span = useMemo(() => (view === undefined || chosen === null ? undefined : buildSpans(view).find((each) => each.id === chosen)), [view, chosen])

  const choose = (event: MouseEvent<HTMLElement>) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-span-id]') : null
    if (target?.dataset.spanId !== undefined) setSelected({ id: target.dataset.spanId, on })
  }

  let body: ReactNode
  if (view !== undefined)
    body = (
      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- one listener for the clicks on the bars inside; a mouse shortcut with no keyboard path yet: the ticket result of worfy-ui-kit 18 names it as a finding.
      <div className="w-wt-body" onClick={choose}>
        <Lanes view={drawn ?? view} mode={lanes} expanded={expanded} density={density} />
        {span !== undefined ? <SpanPanel key={span.id} projectId={projectId} span={span} view={view} onClose={close} /> : null}
      </div>
    )
  else if (error === null) body = <LanesLoading />
  else body = null

  return (
    <div className="w-wt" data-testid="work-track" data-density={density} aria-label="Work track">
      <div className="w-wt-controls">
        {switcher}
        <Group label="Period">
          <SegmentedControl label="Period" options={PERIODS} value={period} onChange={(next) => void setPeriod(next)} />
        </Group>
        <div className="w-wt-group">
          <button type="button" className="w-wt-shift" aria-label="Earlier" title={`The ${period} before`} onClick={() => void shiftPeriod(-1)}>
            ‹
          </button>
          <span className="w-wt-period" data-testid="work-track-period">
            {periodLabel(shown)}
          </span>
          <button type="button" className="w-wt-shift" aria-label="Later" title={later ? `The ${period} after` : 'Nothing later: the period ends today'} disabled={!later} onClick={() => void shiftPeriod(1)}>
            ›
          </button>
        </div>
        <Group label="Lanes">
          <SegmentedControl label="Lanes" options={LANES} value={lanes} onChange={setLanes} />
        </Group>
        <Group label="Density">
          <SegmentedControl label="Density" options={DENSITIES} value={density} onChange={setDensity} />
        </Group>
        {view !== undefined && view.loading.length > 0 ? (
          <span className="w-wt-loading" role="status" data-testid="work-track-loading">
            <SpinnerWords>Reading {view.loading.map((source) => SLOW_WORDS[source]).join(', ')}…</SpinnerWords>
          </span>
        ) : null}
      </div>
      {error !== null ? (
        <div className="w-wt-notice" role="alert" data-testid="work-track-error">
          The Work track could not be read: {readableReason(error)}
          <button type="button" className="w-wt-retry" onClick={() => void readWorkTrack()}>
            Retry
          </button>
        </div>
      ) : null}
      {view !== undefined ? <SummaryRow summary={view.summary} /> : null}
      {body}
      <Legend />
    </div>
  )
}
