// The summary of the period (worfy-work-track ticket 10; spec «What the owner sees», 3; owner decision 10): one
// row over the lanes, as the prototype on Card card-dcf3918a has it — «Hours by Epic», bars with their hours in
// up to three columns, the Epics past six as «+N»; then «of work in total», «PRs merged», «Autopilot Runs» and
// «no-data gaps» with its hint. The numbers are main's summary of the answer (src/shared/work-track/summary.ts):
// hours are the union of the work, so parallel Subagents count once.
//
// Beside the hours, «Limits by Epic · estimate from tokens» (Epic worfy-limits-ledger, ticket 09; spec «Screen»): the
// share of the week each Epic of the Project took in the period, by the ledger of the period (store.ts), the work of
// no Epic «—» last as with the hours, and the period's total «≈41% of the week · cache losses ≈6%». The total is this
// Project's: the other Projects of this Machine are a row of the ledger but no Epic of this one, so they show in the
// total's tooltip and in the panel. Without an estimate the bars carry tokens and the total says «not enough data
// yet», its tooltip why. Codex work has tokens and no weight (the ledger weighs only Claude responses): an Epic worked
// only by Codex carries its tokens, never «≈0%». A click on the total opens the period's panel (LimitsPanel.tsx) under the row, a second click closes it.
import { useCallback, useState, type ReactNode } from 'react'
import { readableReason } from '../../shared/ipc/channels'
import type { LedgerView } from '../../shared/ipc/ledger'
import type { WorkTrackView } from '../../shared/ipc/work-track'
import { NO_EPIC, OTHER_PROJECTS } from '../../shared/usage/ledger'
import { WORK_SOURCE_LABELS } from '../../shared/work-track/facts'
import { NO_EPIC as NO_EPIC_NAME } from '../../shared/work-track/lanes'
import { useKeptFocus } from '../theme/kept-focus'
import { SpinnerWords } from '../theme/kit/Spinner'
import { LimitsPanel } from './LimitsPanel'
import { hoursText, NO_WEIGHT, notEnoughText, percentText, shareOfWeight, spreadText, tokensText, unweighed, useWorkTrack } from './store'

/** The Epics with a bar of their own: three columns of two rows. */
const SHOWN_EPICS = 6
/** The Epics with a bar of their own among the Limits: two columns of two rows. */
const SHOWN_LIMITS = 4
/** The width of the longest Epic's bar, in pixels. */
const BAR_PX = 56

const TOTAL_TIP = 'Turns, Subagents and Waves, each moment once: work done in parallel counts once'
const GAPS_TIP = 'Parts of the period where a source has no data. Hover a hatched area to see the source and why.'
/** What a click on the total does, in every tooltip of it (worfy-polish 194: the owner could not tell it opens anything). */
const OPEN_TIP = 'Click to open Where the Limits went — by Ticket, role, round, model, Vendor and cache losses.'
const LIMITS_TIP = `Estimate from tokens at this window's rate; work outside this Machine is not counted. ${OPEN_TIP}`

function Kpi({ value, words, testId, title }: { value: string; words: string; testId: string; title?: string }) {
  return (
    <div className="w-wt-kpi" title={title}>
      <b className="w-wt-kpi__value" data-testid={testId}>
        {value}
      </b>
      <span className="w-wt-kpi__words">{words}</span>
    </div>
  )
}

interface EpicLimits {
  epic: string
  weight: number
  tokens: number
}

/** The Epics of the Project in the ledger of the period, the heaviest first, the work of no Epic last as «—». */
function limitsByEpic(limits: LedgerView): EpicLimits[] {
  const rows = limits.ledger.epics.filter((row) => row.key !== OTHER_PROJECTS.key)
  const of = (epic: string, row: (typeof rows)[number]): EpicLimits => ({ epic, weight: row.weight, tokens: row.tokens })
  return [...rows.filter((row) => row.key !== NO_EPIC.key).map((row) => of(row.label, row)), ...rows.filter((row) => row.key === NO_EPIC.key).map((row) => of(NO_EPIC_NAME, row))]
}

/** The period's total: this Project's share and its cache losses, or its tokens without an estimate. */
function totalOf(limits: LedgerView): { value: string; words: string; title: string } {
  const { calibration } = limits
  const others = limits.ledger.epics.find((row) => row.key === OTHER_PROJECTS.key)
  const weight = Math.max(0, limits.ledger.total.weight - (others?.weight ?? 0))
  const tokens = Math.max(0, limits.ledger.total.tokens - (others?.tokens ?? 0))
  if (unweighed({ weight, tokens })) return { value: `${tokensText(tokens)} tokens`, words: NO_WEIGHT, title: `${NO_WEIGHT}: tokens only\n${OPEN_TIP}` }
  if (!calibration.estimate) return { value: `${tokensText(tokens)} tokens`, words: 'not enough data yet', title: `${notEnoughText(calibration)}\n${OPEN_TIP}` }
  const share = shareOfWeight(calibration, weight)!
  const losses = shareOfWeight(calibration, limits.cacheLosses.total.cost)!
  const elsewhere = others === undefined ? '' : `\nOther Projects on this Machine ${percentText(shareOfWeight(calibration, others.weight)!.share)} more, in the panel.`
  return {
    value: percentText(share.share),
    words: `of the week · cache losses ${percentText(losses.share)}`,
    title: `This Project's share of the 7-day window in this period, ${spreadText(share)}.${elsewhere}\n${LIMITS_TIP}`,
  }
}

function LimitsByEpic({ limits, open, toggle }: { limits: LedgerView; open: boolean; toggle: () => void }) {
  const epics = limitsByEpic(limits)
  const shown = epics.slice(0, SHOWN_LIMITS)
  const rest = epics.slice(SHOWN_LIMITS)
  const most = Math.max(Number.MIN_VALUE, ...shown.map((epic) => epic.weight))
  // An Epic worked only by Codex has tokens and no weight: its tokens, never «≈0%».
  const valueOf = (epic: EpicLimits): string => {
    const share = unweighed(epic) ? null : shareOfWeight(limits.calibration, epic.weight)
    return share === null ? `${tokensText(epic.tokens)} tok` : percentText(share.share)
  }
  const total = totalOf(limits)
  return (
    <>
      <div className="w-wt-summary__epics">
        <h3 className="w-wt-summary__title">
          Limits by Epic · estimate from tokens
          {rest.length > 0 ? (
            <span className="w-wt-summary__more" title={rest.map((epic) => `${epic.epic} ${valueOf(epic)}`).join('\n')}>
              +{rest.length}
            </span>
          ) : null}
        </h3>
        {shown.length === 0 ? (
          <span className="w-wt-summary__none">No tokens in this period</span>
        ) : (
          <div className="w-wt-summary__grid w-wt-summary__grid--limits">
            {shown.map((epic) => (
              <div key={epic.epic} className="w-wt-epic" data-testid="work-track-epic-limits">
                <span className="w-wt-epic__name" title={epic.epic}>
                  {epic.epic}
                </span>
                <span className="w-wt-epic__bar w-wt-epic__bar--limits" aria-hidden="true" style={{ width: `${Math.max(3, (epic.weight / most) * BAR_PX)}px` }} />
                <span className="w-wt-epic__hours">{valueOf(epic)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {/* Unlike the hour KPIs, the total opens something: a frame, a pointer and a disclosure sign that turns while
          its panel is open, so it reads as a button before the pointer is on it (worfy-polish 194). */}
      <button
        type="button"
        className="w-wt-kpi w-wt-kpi--button"
        data-testid="work-track-limits-total"
        title={total.title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        <b className="w-wt-kpi__value">{total.value}</b>
        <span className="w-wt-kpi__words">{total.words}</span>
        <span className="w-wt-kpi__disclosure" data-testid="work-track-limits-disclosure" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
    </>
  )
}

export function SummaryRow({ summary }: { summary: WorkTrackView['summary'] }) {
  const limits = useWorkTrack((state) => (state.limits?.projectId === state.projectId ? state.limits : undefined))
  const limitsError = useWorkTrack((state) => state.limitsError)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  // The panel goes with its ✕: the focus goes back to the total that opened it.
  useKeptFocus({ in: '[data-testid="work-track-limits-panel"]', or: () => document.querySelector<HTMLElement>('[data-testid="work-track-limits-total"]') })
  const toggle = useCallback(() => setOpen((was) => !was), [])
  const shown = summary.byEpic.slice(0, SHOWN_EPICS)
  const rest = summary.byEpic.slice(SHOWN_EPICS)
  const most = Math.max(1, ...shown.map((epic) => epic.ms))
  const gapsTip = [GAPS_TIP, ...summary.gaps.map((gap) => `${WORK_SOURCE_LABELS[gap.source]}: ${gap.why.join(' ')}`)].join('\n')

  let limitsPart: ReactNode
  if (limits !== undefined) limitsPart = <LimitsByEpic limits={limits} open={open} toggle={toggle} />
  else if (limitsError !== null) limitsPart = <span className="w-wt-summary__none">The Limits could not be read: {readableReason(limitsError)}</span>
  else
    limitsPart = (
      <span className="w-wt-summary__none">
        <SpinnerWords>Reading the Limits…</SpinnerWords>
      </span>
    )

  return (
    <>
      <section className="w-wt-summary" data-testid="work-track-summary" aria-label="Summary of the period">
        <div className="w-wt-summary__epics">
          <h3 className="w-wt-summary__title">
            Hours by Epic
            {rest.length > 0 ? (
              <span className="w-wt-summary__more" data-testid="work-track-epic-more" title={rest.map((epic) => `${epic.epic} ${hoursText(epic.ms)}`).join('\n')}>
                +{rest.length}
              </span>
            ) : null}
          </h3>
          {shown.length === 0 ? (
            <span className="w-wt-summary__none">No work in this period</span>
          ) : (
            <div className="w-wt-summary__grid">
              {shown.map((epic) => (
                <div key={epic.epic} className="w-wt-epic" data-testid="work-track-epic-hours">
                  <span className="w-wt-epic__name" title={epic.epic}>
                    {epic.epic}
                  </span>
                  <span className="w-wt-epic__bar" aria-hidden="true" style={{ width: `${Math.max(3, (epic.ms / most) * BAR_PX)}px` }} />
                  <span className="w-wt-epic__hours">{hoursText(epic.ms)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="w-wt-summary__limits" data-testid="work-track-limits">
          {limitsPart}
        </div>
        <Kpi value={hoursText(summary.workMs)} words="of work in total" testId="work-track-total" title={TOTAL_TIP} />
        <Kpi value={String(summary.prsMerged)} words="PRs merged" testId="work-track-prs" />
        <Kpi value={String(summary.runs)} words="Autopilot Runs" testId="work-track-runs" />
        <Kpi value={String(summary.gapCount)} words="no-data gaps" testId="work-track-gaps" title={gapsTip} />
      </section>
      {open && limits !== undefined ? <LimitsPanel view={limits} onClose={close} /> : null}
    </>
  )
}
