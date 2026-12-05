import { useCallback, useRef, useState } from 'react'
import { NEW_COMMIT_REASON } from '../../../shared/flight-recorder/ticket-path'
import type { EpicReturnsRead } from '../../../shared/ipc/epic-returns'
import { invoke } from '../../ipc'
import { Popover } from '../../theme/kit/Popover'
import type { SlotProps } from '../badges'
import './epic-returns.css'

// «Returns» in an Epic frame's header (worfy-ticket-path ticket 06), right of «N sessions» and «Code story»: the summary
// of the Epic's returns — every move of its Tickets back to an earlier Stage, counted by the pair «from → to», the most
// frequent first, with the reasons and the Tickets of each (variant A of the prototype). Returns seen only as a new
// commit stand on their own line (owner 2026-12-04, question 2 of the spec). The paths are read by main when the
// popover opens (`epicReturns.read`), never polled: «Reading …» shows until they are. No model call, nothing is written.
export const order = 47

type View = { kind: 'reading' } | { kind: 'read'; value: EpicReturnsRead } | { kind: 'failed'; reason: string }

const UNKNOWN_LABEL = NEW_COMMIT_REASON.charAt(0).toUpperCase() + NEW_COMMIT_REASON.slice(1)
const numOf = (ticket: string): string => ticket.slice(ticket.lastIndexOf('/') + 1)
const ticketsText = (tickets: readonly { ticket: string; count: number }[]): string => `Tickets ${tickets.map(({ ticket, count }) => (count > 1 ? `${numOf(ticket)}×${count}` : numOf(ticket))).join(' ')}`
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

function Summary({ value }: { value: EpicReturnsRead }) {
  const { summary, failed, problems } = value
  const max = Math.max(1, ...summary.pairs.map((pair) => pair.count))
  return (
    <>
      <div className="w-returns__sub w-mono" data-testid="epic-returns-sub">
        {plural(summary.returns, 'return')} over {plural(summary.tickets, 'Ticket')}
      </div>
      {summary.pairs.length > 0 ? (
        <ol className="w-returns__list" aria-label="Returns by Stages, the most frequent first">
          {summary.pairs.map((pair) => (
            <li key={`${pair.from}\n${pair.to}`} className="w-returns__row" data-testid="epic-returns-pair">
              <span className="w-returns__name">
                {pair.fromLabel} → {pair.toLabel}
              </span>
              <span className="w-returns__bar" aria-hidden="true">
                <span className="w-returns__fill" style={{ width: `${(pair.count / max) * 100}%` }} />
              </span>
              <span className="w-returns__count w-mono">×{pair.count}</span>
              <span className="w-returns__why">
                {pair.reasons.map((reason) => `${reason.label} ${reason.count}`).join(' · ')} · <span className="w-mono">{ticketsText(pair.tickets)}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {summary.unknown.count > 0 ? (
        <p className="w-returns__row w-returns__row--unknown" data-testid="epic-returns-unknown">
          <span className="w-returns__name">{UNKNOWN_LABEL}</span>
          <span className="w-returns__count w-mono">×{summary.unknown.count}</span>
          <span className="w-returns__why">
            {summary.unknown.pairs.map((pair) => `${pair.fromLabel} → ${pair.toLabel} ${pair.count}`).join(' · ')} · <span className="w-mono">{ticketsText(summary.unknown.tickets)}</span>
          </span>
        </p>
      ) : null}
      {summary.returns === 0 ? <p className="w-returns__empty">No Ticket of this Epic went back to an earlier Stage.</p> : null}
      {failed.length > 0 || problems.length > 0 ? (
        <ul className="w-returns__problems" aria-label="Not read" data-testid="epic-returns-problems">
          {failed.map((item) => (
            <li key={item.ticket}>
              <span className="w-mono">{numOf(item.ticket)}</span> not read: {item.reason}
            </li>
          ))}
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      <p className="w-returns__foot">Most frequent first. Read when you open Returns, not polled. Red CI is not a return: its runs stay inside CI.</p>
    </>
  )
}

function EpicReturnsButton({ projectId, epic, count }: { projectId: string; epic: string; count: number }) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<View>({ kind: 'reading' })
  // Only the answer of the last opening is shown.
  const asked = useRef(0)
  const onOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next)
      if (!next) return
      const call = ++asked.current
      setView({ kind: 'reading' })
      void invoke('epicReturns.read', { projectId, epic }).then((result) => {
        if (call === asked.current) setView(result.ok ? { kind: 'read', value: result.value } : { kind: 'failed', reason: result.error })
      })
    },
    [projectId, epic],
  )
  const heading = `Returns · ${epic}`
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      label={heading}
      testId="epic-returns"
      className="w-returns"
      side="bottom"
      align="start"
      inNode
      trigger={
        <button
          type="button"
          className="w-action nodrag"
          title={`Returns of the Tickets of ${epic} to earlier Stages, the most frequent first`}
          data-testid="epic-returns-button"
          // The click is the popover's, not the Node's: it must not select or open the Node.
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          Returns
        </button>
      }
    >
      <div className="w-returns__heading">{heading}</div>
      {view.kind === 'reading' ? (
        <div role="status" className="w-returns__reading" data-testid="epic-returns-reading">
          <span className="w-returns__spinner" aria-hidden="true" />
          Reading the paths of {plural(count, 'Ticket')}…
        </div>
      ) : view.kind === 'failed' ? (
        <p className="w-returns__failed" role="alert" data-testid="epic-returns-failed">
          The paths were not read: {view.reason}
        </p>
      ) : (
        <Summary value={view.value} />
      )}
    </Popover>
  )
}

export default function EpicReturns({ subject }: SlotProps) {
  if (subject.kind !== 'epic' || subject.tickets.length === 0) return null
  return <EpicReturnsButton projectId={subject.projectId} epic={subject.epic.epic} count={subject.tickets.length} />
}
