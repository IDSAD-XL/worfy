// The period's panel of the Limits in Work track (Epic worfy-limits-ledger, ticket 09; spec «Where it shows», 2, and
// «Screen»): a click on the total of «Limits by Epic» (SummaryRow.tsx) opens it under the summary row — «Where the
// Limits went · <period> · estimate from tokens at this window's rate (week at N%)», the tabs Tickets, Roles, Rounds,
// Models, Vendors and Cache losses. A row has its bar, its share of the week, its tokens and the share of its context
// read from the prompt cache; its API dollars only in its tooltip, «API-equivalent» (owner decision Q2). Codex work
// (tokens, no weight: the ledger weighs only Claude responses) has its tokens and no share or dollars. The other
// Projects of this Machine are one row with no name in every tab (Q7): the ledger names them so. Roles has the hint
// about Eco mode, only text with a way to Modes (Q6). Without an estimate the rows have their tokens and the panel says
// «not enough data yet» and why. Esc and ✕ close it.
//
// The share of a row is the renderer's own step (src/shared/ipc/ledger.ts): `k` of the calibration times the row's
// weight (shareOf of share-estimate.mjs). A period before the window is counted at this window's `k`, which the title
// says (the spec's risk «past weeks at the current k»). The helpers that write shares and tokens are in store.ts,
// shared with the summary row and the Span panel.
import { useEffect, useRef, useState } from 'react'
import type { LedgerCalibration, LedgerView } from '../../shared/ipc/ledger'
import type { CacheLossCause } from '../../shared/usage/cache-loss'
import { OTHER_PROJECTS } from '../../shared/usage/ledger'
import { openOrchestratorModes } from '../autopilot/start-modal'
import { Tab, TabList, TabPanel, Tabs } from '../theme/kit/Tabs'
import { isShown, openLayers } from '../theme/open-layers'
import { cachedText, NO_WEIGHT, notEnoughText, percentText, periodLabel, shareOfWeight, spreadText, tokensText, unweighed } from './store'

/**
 * A row's share and its tooltip. Work with tokens and no weight is Codex's: no share and no API dollars (the ledger
 * weighs only Claude responses). Else the share — none without an estimate — and the tooltip with the API dollars,
 * «API-equivalent», and the spread of the share.
 */
function shareCell(calibration: LedgerCalibration, weight: number, tokens: number): { text: string; title: string } {
  if (unweighed({ weight, tokens })) return { text: '—', title: `${NO_WEIGHT}: tokens only` }
  const share = shareOfWeight(calibration, weight)
  const dollars = `$${weight.toFixed(2)} API-equivalent`
  return share === null ? { text: '—', title: dollars } : { text: percentText(share.share), title: `${dollars} · ${spreadText(share)}` }
}

type TabId = 'tickets' | 'roles' | 'rounds' | 'models' | 'vendors' | 'cache'
type SliceTab = Exclude<TabId, 'cache'>

const TABS: readonly { id: TabId; label: string }[] = [
  { id: 'tickets', label: 'Tickets' },
  { id: 'roles', label: 'Roles' },
  { id: 'rounds', label: 'Rounds' },
  { id: 'models', label: 'Models' },
  { id: 'vendors', label: 'Vendors' },
  { id: 'cache', label: 'Cache losses' },
]

/** The causes of a cache loss as the screen names them, in the order cacheLosses tries them. */
const CAUSE_WORDS: Readonly<Record<CacheLossCause, string>> = {
  compaction: 'compaction',
  'model-switch': 'model switch',
  'limits-wait': 'after a Limits wait',
  idle: 'pause > cache life',
  'tools-changed': 'tools changed',
  unknown: 'unknown',
}

const BAR_PX = 80
const TITLE = 'Where the Limits went'
const ECO_HINT = 'Eco mode runs fewer agents per Ticket and gives Subagents Sonnet: the Orchestrator turns it on in'

function SliceTable({ view, tab }: { view: LedgerView; tab: SliceTab }) {
  const rows = view.ledger[tab]
  if (rows.length === 0) return <p className="w-wt-limits__none">No responses in this period</p>
  const most = Math.max(...rows.map((row) => row.weight), Number.MIN_VALUE)
  return (
    <table className="w-wt-limits__table">
      <tbody>
        {rows.map((row) => {
          const share = shareCell(view.calibration, row.weight, row.tokens)
          return (
            <tr key={row.key} data-testid="work-track-limits-row" data-row-key={row.key} title={share.title} className={row.key === OTHER_PROJECTS.key ? 'w-wt-limits__others' : undefined}>
              <td className="w-wt-limits__name">{row.label}</td>
              <td className="w-wt-limits__share">
                <span className="w-wt-limits__bar" aria-hidden="true" style={{ width: `${Math.max(2, (row.weight / most) * BAR_PX)}px` }} />
                {share.text}
              </td>
              <td className="w-wt-limits__tokens">{tokensText(row.tokens)} tok</td>
              <td className="w-wt-limits__cached">{row.cacheReadShare === null ? '—' : `${cachedText(row.cacheReadShare)} cached`}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function LossTable({ view }: { view: LedgerView }) {
  const lost = view.cacheLosses.byCause.filter((row) => row.losses > 0)
  if (lost.length === 0) return <p className="w-wt-limits__none">No cache losses in this period</p>
  return (
    <table className="w-wt-limits__table">
      <thead>
        <tr>
          <th scope="col">cause</th>
          <th scope="col">losses</th>
          <th scope="col">re-written</th>
          <th scope="col">≈ week</th>
        </tr>
      </thead>
      <tbody>
        {lost.map((row) => {
          const share = shareCell(view.calibration, row.cost, row.tokens)
          return (
            <tr key={row.cause} data-testid="work-track-limits-loss" title={share.title}>
              <td className="w-wt-limits__name">{CAUSE_WORDS[row.cause]}</td>
              <td className="w-wt-limits__count">{row.losses}</td>
              <td className="w-wt-limits__tokens">{tokensText(row.tokens)}</td>
              <td className="w-wt-limits__share">{share.text}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export function LimitsPanel({ view, onClose }: { view: LedgerView; onClose: () => void }) {
  const [tab, setTab] = useState<TabId>('tickets')
  const panel = useRef<HTMLElement>(null)
  const { calibration } = view

  // Esc closes the panel, unless another layer — a dialog, a menu, a Select's list — is open, or the press is in a
  // text field. The Span panel is not in its way: this panel, opened over the lanes, closes first.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // The views of the shell stay mounted and hidden: a panel left open in a hidden one takes no key of the one shown.
      if (panel.current === null || !isShown(panel.current)) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return
      const others = openLayers().filter((layer) => !layer.matches('[data-testid="work-track-limits-panel"], [data-testid="work-track-panel"]'))
      if (others.length > 0) return
      event.preventDefault()
      onClose()
    }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [onClose])

  const period = view.scope.kind === 'period' || view.scope.kind === 'ticket' || view.scope.kind === 'session' ? periodLabel(view.scope.period) : null
  const rate = calibration.estimate ? `estimate from tokens at this window's rate (week at ${Math.round(calibration.utilization * 100)}%)` : 'tokens only'
  return (
    <section ref={panel} className="w-wt-limits" role="dialog" aria-label={TITLE} data-testid="work-track-limits-panel">
      <button type="button" className="w-wt-panel__close" aria-label={`Close ${TITLE}`} title="Close (Esc)" onClick={onClose}>
        ✕
      </button>
      <h2 className="w-wt-limits__title" data-testid="work-track-limits-title">
        {[TITLE, period, rate].filter((part) => part !== null).join(' · ')}
      </h2>
      {calibration.estimate ? null : (
        <p className="w-wt-limits__why" data-testid="work-track-limits-why">
          {notEnoughText(calibration)}
        </p>
      )}
      {calibration.unreadable > 0 ? (
        <p className="w-wt-limits__why" data-testid="work-track-limits-unreadable">
          {calibration.unreadable} file{calibration.unreadable === 1 ? '' : 's'} of other Projects could not be read: the estimate errs high.
        </p>
      ) : null}
      <Tabs value={tab} onValueChange={setTab}>
        <TabList className="w-wt-limits__tabs" aria-label="Cut by">
          {TABS.map((each) => (
            <Tab key={each.id} value={each.id} className="w-wt-limits__tab">
              {each.label}
            </Tab>
          ))}
        </TabList>
        {TABS.map((each) => (
          <TabPanel key={each.id} value={each.id} className="w-wt-limits__body">
            {each.id === 'cache' ? <LossTable view={view} /> : <SliceTable view={view} tab={each.id} />}
            {each.id === 'roles' ? (
              <p className="w-wt-limits__hint" data-testid="work-track-limits-eco">
                {ECO_HINT}{' '}
                <button type="button" className="w-link w-wt-limits__link" title="The Modes menu of the Orchestrator" onClick={() => openOrchestratorModes(view.projectId)}>
                  Modes
                </button>
                .
              </p>
            ) : null}
          </TabPanel>
        ))}
      </Tabs>
      <p className="w-wt-panel__source">Estimate from the tokens of this Machine&apos;s transcripts; work outside this Machine is not counted.</p>
    </section>
  )
}
