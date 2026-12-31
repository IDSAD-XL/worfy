// The block «Where the Limits went» under the summary of Run history (Epic worfy-limits-ledger, ticket 08; the spec's
// places the ledger shows, 1, and its screen): where the Run's share of the 7-day window went, from the ledger main
// computes for the Run (`ledger.read`, src/shared/ipc/ledger.ts), which the store reads (store.ts, readLimits).
//
// The total sets the estimate «≈22% of the week by tokens» beside the Journal's actual, and «Not counted» is their
// difference: work this Machine's transcripts do not show. The rules of both are main's (src/main/usage/service.ts):
// a Claude Run has its estimate while it still goes on, a Run of Codex has none (no share, never «Not counted»), and
// «Not counted» comes only with an actual that counted every Wave. Without a calibration the block shows tokens and
// «not enough data yet» with the reason. A row's share is `k` of the calibration times its weight (shareOf); its API
// dollars are only in its tooltip, «API-equivalent» (owner's decision 2026-11-28, Q2), and only on a Claude Run: a
// Codex response weighs nothing (src/shared/usage/ledger.ts), so a Codex Run has tokens and no dollars, no share and
// no word about the window. The tab Roles has a hint about
// Eco mode, only words with a way to Modes (Q6); the tab Rounds leads from a Ticket with rework to its attempts on the
// timeline, and draws the row of Stages with arcs of each Ticket that went back to an earlier Stage (worfy-ticket-path
// ticket 02, StageRow.tsx), from the Stage spans the screen has.
import { useMemo, useState } from 'react'
import { shareText } from '../../shared/autopilot/share-percent'
import type { Span } from '../../shared/flight-recorder/spans'
import { stageRowOfTicket } from '../../shared/flight-recorder/ticket-path'
import { readableReason } from '../../shared/ipc/channels'
import type { LedgerView } from '../../shared/ipc/ledger'
import type { RunView } from '../../shared/ipc/runs'
import type { CacheLossCause } from '../../shared/usage/cache-loss'
import { shareOf } from '../../shared/usage/share-estimate.mjs'
import { openOrchestratorModes } from '../autopilot/start-modal'
import { approxShare, tokensShort } from '../session/format'
import { SpinnerWords } from '../theme/kit/Spinner'
import { Tab, TabList, TabPanel, Tabs } from '../theme/kit/Tabs'
import { displayName } from './span-words'
import { StageRowView } from './StageRow'
import { actualNote, revealSpan, useRunHistory } from './store'

type LimitsTab = 'tickets' | 'roles' | 'rounds' | 'models' | 'losses'
const TABS: readonly (readonly [LimitsTab, string])[] = [
  ['tickets', 'Tickets'],
  ['roles', 'Roles'],
  ['rounds', 'Rounds'],
  ['models', 'Models'],
  ['losses', 'Cache losses'],
]

// Every cause has its words: a new cause in CACHE_LOSS_CAUSES fails typecheck here until it gets them.
const CAUSE_WORDS: Readonly<Record<CacheLossCause, string>> = {
  compaction: 'compaction',
  'model-switch': 'model switch',
  'limits-wait': 'after a Limits wait',
  idle: 'pause > cache life',
  'tools-changed': 'tools changed',
  unknown: 'unknown',
}

const NOT_COUNTED_WHY = 'Work this Machine’s transcripts do not show: other Machines, claude.ai, Live summary, Terminal AI'
const ECO_HINT = 'Eco mode runs every agent role on Sonnet with medium effort, from the next Ticket. It is set in'

/**
 * Whether the Run's responses are Claude Code's, whose weight is in API dollars. The service gives a Claude Run its
 * estimate whenever there is a calibration (src/main/usage/service.ts); without one, a Codex Run has Codex rows.
 */
function claudeRun(ledger: LedgerView): boolean {
  if (ledger.run?.estimate != null) return true
  if (ledger.calibration.estimate) return false
  return !ledger.ledger.vendors.some((row) => row.key === 'codex')
}

/** A row's API dollars for its tooltip; none on a Codex Run, whose responses weigh nothing. */
const dollars = (ledger: LedgerView, weight: number): string | undefined => (claudeRun(ledger) ? `$${weight.toFixed(2)} API-equivalent` : undefined)

/**
 * The share of the week a weight took, by the calibration; null when the Run has no estimate — a Run of Codex, or no
 * calibration — so no row shows a share the total does not.
 */
function shareFor(ledger: LedgerView, weight: number): number | null {
  if (ledger.run?.estimate == null) return null
  return shareOf(ledger.calibration, weight)?.share ?? null
}

/** Why there is no estimate, in words: the share of the week when it is too small to count from. */
function noEstimateWords(calibration: LedgerView['calibration']): string {
  if (calibration.estimate) return ''
  if (calibration.reason === 'below-minimum' && calibration.utilization !== null) return `the week is at ${shareText(calibration.utilization)}`
  return calibration.why
}

/** «≈22% of the week by tokens · actual 24% (journal)», or the tokens and why there is no share. */
function totalWords(ledger: LedgerView): string {
  const { run, calibration } = ledger
  const tokens = `${tokensShort(ledger.ledger.total.tokens)} tokens`
  let estimate: string
  if (run?.estimate != null) estimate = `${approxShare(run.estimate.share, true)} of the week by tokens`
  else if (claudeRun(ledger) && !calibration.estimate) estimate = `${tokens} · not enough data yet: ${noEstimateWords(calibration)}`
  else estimate = `${tokens} · no share of the week: Codex tokens weigh nothing in Claude’s window`
  // The Journal's actual as the Run header says it: unknown when no Wave gave a sample.
  const actual = run?.actual
  if (actual == null) return estimate
  return `${estimate} · ${actual.counted === 0 ? 'actual: unknown' : `actual ${shareText(actual.share)}`} (journal)`
}

function Heading({ ledger }: { ledger: LedgerView | null }) {
  // The share of the window the estimate is counted from: only for a Run that gets a share.
  const calibration = ledger !== null && claudeRun(ledger) ? ledger.calibration : undefined
  const unreadable = calibration?.unreadable ?? 0
  return (
    <h3 className="w-fr-summary__title w-fr-limits__title">
      Where the Limits went
      {calibration?.estimate === true ? (
        <span
          className="w-fr-limits__basis"
          title={unreadable > 0 ? `${unreadable} files of other Projects on this Machine could not be read: the estimate errs high` : undefined}
        >
          {' '}
          · estimate from tokens at this window’s rate (week at {shareText(calibration.utilization)})
        </span>
      ) : null}
    </h3>
  )
}

type Row = LedgerView['ledger']['tickets'][number]

function SliceTable({ ledger, rows }: { ledger: LedgerView; rows: readonly Row[] }) {
  if (rows.length === 0) return <p className="w-fr-muted">No model responses in this Run.</p>
  // The bars by weight; by tokens when nothing weighs (a Run of Codex).
  const byWeight = rows.some((row) => row.weight > 0)
  const max = Math.max(...rows.map((row) => (byWeight ? row.weight : row.tokens)), Number.MIN_VALUE)
  return (
    <table className="w-fr-limits__table">
      <tbody>
        {rows.map((row) => {
          const share = shareFor(ledger, row.weight)
          const size = (byWeight ? row.weight : row.tokens) / max
          return (
            <tr key={row.key} data-testid="run-history-limits-row" data-key={row.key} title={dollars(ledger, row.weight)}>
              <td className="w-fr-limits__name" data-testid="run-history-limits-name">
                {row.label}
              </td>
              {/* The bar only draws the row's weight beside the others: its numbers are the next cells. */}
              <td aria-hidden="true">
                <span className="w-fr-total__bar w-fr-limits__bar" style={{ width: Math.max(3, size * 96) }} />
              </td>
              <td className="w-fr-total__value">{share !== null ? <span data-testid="run-history-limits-share">{approxShare(share)}</span> : null}</td>
              <td data-testid="run-history-limits-tokens">{tokensShort(row.tokens)} tok</td>
              <td className="w-fr-muted" data-testid="run-history-limits-cached">
                {row.cacheReadShare === null ? '' : `${Math.round(row.cacheReadShare * 100)}% cached`}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function EcoHint({ projectId }: { projectId: string }) {
  return (
    <p className="w-fr-limits__hint" data-testid="run-history-limits-eco">
      {ECO_HINT}{' '}
      <button type="button" className="w-link w-fr-limits__link" onClick={() => openOrchestratorModes(projectId)}>
        Modes
      </button>
      .
    </p>
  )
}

/** The work spans of the Run that are attempts #2 and on, by Ticket, in time order. */
function reworkByTicket(spans: readonly Span[]): [string, Span[]][] {
  const tickets = new Map<string, Span[]>()
  for (const span of spans) {
    const ticket = span.links.ticket
    if (span.attempt < 2 || ticket === undefined || !(span.kind === 'agent' || span.kind === 'ci' || span.kind === 'gate' || span.kind === 'script')) continue
    tickets.set(ticket, [...(tickets.get(ticket) ?? []), span])
  }
  return [...tickets.entries()].map(([ticket, list]): [string, Span[]] => [ticket, list.sort((a, b) => a.start - b.start)]).sort(([a], [b]) => a.localeCompare(b))
}

function Rework({ ledger, view }: { ledger: LedgerView; view: RunView }) {
  const tickets = reworkByTicket(view.timeline.spans)
  if (tickets.length === 0) return null
  return (
    <div className="w-fr-limits__rework" data-testid="run-history-limits-rework">
      <span className="w-fr-muted">Tickets with rework — their attempts on the timeline:</span>
      {tickets.map(([ticket, attempts]) => {
        const row = ledger.ledger.tickets.find((each) => each.key === ticket)
        const share = row === undefined ? null : shareFor(ledger, row.weight)
        return (
          <span key={ticket} className="w-fr-limits__ticket" title={row === undefined ? undefined : dollars(ledger, row.weight)}>
            <b>{ticket}</b>
            {share !== null ? ` ${approxShare(share)}` : ''}
            {attempts.map((span) => (
              <button key={span.id} type="button" className="w-link w-fr-limits__link" title={span.name} onClick={() => revealSpan(span.id)}>
                #{span.attempt}
              </button>
            ))}
          </span>
        )
      })}
    </div>
  )
}

/**
 * The Tickets of the Run that went back to an earlier Stage, each with its row of Stages with arcs (worfy-ticket-path
 * ticket 02), from the Stage spans the screen has; nothing when none went back.
 */
function StageReturns({ view }: { view: RunView }) {
  const { spans } = view.timeline
  const rows = useMemo(
    () =>
      spans.flatMap((span) => {
        if (span.kind !== 'ticket') return []
        const row = stageRowOfTicket(span, spans)
        return row.returnCount > 0 ? [{ span, row }] : []
      }),
    [spans],
  )
  if (rows.length === 0) return null
  return (
    <div className="w-fr-limits__stage-rows" data-testid="run-history-limits-stage-rows">
      <span className="w-fr-muted">Tickets that went back to an earlier Stage — their Stages and returns:</span>
      {rows.map(({ span, row }) => (
        <StageRowView key={span.id} row={row} label={`Stages of ${displayName(span, view.epics)}`} live={span.end === null} />
      ))}
    </div>
  )
}

function CacheLosses({ ledger }: { ledger: LedgerView }) {
  const rows = ledger.cacheLosses.byCause.filter((row) => row.losses > 0)
  if (rows.length === 0) return <p className="w-fr-muted">No prompt cache losses in this Run.</p>
  return (
    <table className="w-fr-limits__table">
      <thead>
        <tr>
          <th>cause</th>
          <th>losses</th>
          <th>re-written</th>
          <th>{ledger.run?.estimate == null ? '' : '≈ week'}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const share = shareFor(ledger, row.cost)
          return (
            <tr key={row.cause} data-testid="run-history-limits-loss" data-cause={row.cause} title={dollars(ledger, row.cost)}>
              <td className="w-fr-limits__name">{CAUSE_WORDS[row.cause]}</td>
              <td>{row.losses}</td>
              <td>{tokensShort(row.tokens)}</td>
              <td className="w-fr-total__value">{share === null ? '' : approxShare(share)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Body({ ledger, view }: { ledger: LedgerView; view: RunView }) {
  const [tab, setTab] = useState<LimitsTab>('tickets')
  const notCounted = ledger.run?.notCounted ?? null
  return (
    <>
      <div className="w-fr-limits__totals">
        <span className="w-fr-total__value" data-testid="run-history-limits-total" title={actualNote(ledger.run?.actual)}>
          {totalWords(ledger)}
        </span>
        {notCounted !== null ? (
          <span data-testid="run-history-limits-not-counted" title={NOT_COUNTED_WHY}>
            Not counted (journal − estimate) <b>{approxShare(notCounted, true)}</b>
          </span>
        ) : null}
      </div>
      <Tabs value={tab} onValueChange={(next: LimitsTab) => setTab(next)} className="w-fr-limits__tabs-root">
        <TabList aria-label="Where the Limits went" className="w-fr-detail__tabs">
          {TABS.map(([id, label]) => (
            <Tab key={id} value={id} className="w-fr-detail__tab">
              {label}
            </Tab>
          ))}
        </TabList>
        {TABS.map(([id]) => (
          <TabPanel key={id} value={id} className="w-fr-limits__panel">
            {id === 'tickets' ? <SliceTable ledger={ledger} rows={ledger.ledger.tickets} /> : null}
            {id === 'roles' ? (
              <>
                <SliceTable ledger={ledger} rows={ledger.ledger.roles} />
                <EcoHint projectId={view.projectId} />
              </>
            ) : null}
            {id === 'rounds' ? (
              <>
                <SliceTable ledger={ledger} rows={ledger.ledger.rounds} />
                <Rework ledger={ledger} view={view} />
                <StageReturns view={view} />
              </>
            ) : null}
            {id === 'models' ? <SliceTable ledger={ledger} rows={ledger.ledger.models} /> : null}
            {id === 'losses' ? <CacheLosses ledger={ledger} /> : null}
          </TabPanel>
        ))}
      </Tabs>
    </>
  )
}

export function LimitsBlock({ view }: { view: RunView }) {
  const limits = useRunHistory((state) => state.limits)
  const mine = limits !== undefined && limits.run === view.run ? limits : undefined
  let body
  if (mine === undefined)
    body = (
      <p className="w-fr-muted">
        <SpinnerWords>Counting the tokens of the Run…</SpinnerWords>
      </p>
    )
  else if (mine.ledger === null) body = <p className="w-fr-muted">The Limits of the Run could not be read: {readableReason(mine.error)}</p>
  // A Run of its own: the tab chosen for another Run does not carry over.
  else body = <Body key={view.run} ledger={mine.ledger} view={view} />
  return (
    <section className="w-fr-limits" aria-label="Where the Limits went" data-testid="run-history-limits">
      <Heading ledger={mine?.ledger ?? null} />
      {body}
    </section>
  )
}
