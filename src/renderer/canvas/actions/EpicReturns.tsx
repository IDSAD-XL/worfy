import { useCallback, useRef, useState } from 'react'
import { NEW_COMMIT_REASON } from '../../../shared/flight-recorder/ticket-path'
import type { EpicReturnsRead } from '../../../shared/ipc/epic-returns'
import { invoke } from '../../ipc'
import { Popover } from '../../theme/kit/Popover'
import { Spinner } from '../../theme/kit/Spinner'
import type { SlotProps } from '../badges'
import './epic-returns.css'

// «Returns» in an Epic frame's header (worfy-ticket-path ticket 06), right of «N sessions» and «Code story»: the summary
// of the Epic's returns — every move of its Tickets back to an earlier Stage, counted by the pair «from → to», the most
// frequent first, with the reasons and the Tickets of each (variant A of the prototype). Returns seen only as a new
// commit stand on their own line (owner 2026-12-04, question 2 of the spec). The paths are read by main when the
// popover opens (`epicReturns.read`), never polled: «Reading …» shows until they are, over the summary of the read before
// when there is one. No model call, nothing is written.
// The Work tab of the Epic overview shows the same summary from the same read (worfy-epic-overview ticket 09).
export const order = 47

/** The last answer stays while the next one is read, and when that read fails. */
interface View {
  value: EpicReturnsRead | null
  reading: boolean
  /** Why the last read failed. */
  failed: string | null
}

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

/**
 * The read of the Epic's returns, asked by `read` — when «Returns» opens, or «Read returns» on the Work tab of the Epic
 * overview (EpicReturnsPanel) is pressed — and never otherwise: one channel, one budget of calls.
 */
function useEpicReturnsRead(projectId: string, epic: string): { view: View; read: () => void } {
  const [view, setView] = useState<View>({ value: null, reading: true, failed: null })
  // Only the answer of the last read is shown.
  const asked = useRef(0)
  const read = useCallback(() => {
    const call = ++asked.current
    setView((before) => ({ value: before.value, reading: true, failed: null }))
    void invoke('epicReturns.read', { projectId, epic }).then((result) => {
      if (call === asked.current) setView((before) => ({ value: result.ok ? result.value : before.value, reading: false, failed: result.ok ? null : result.error }))
    })
  }, [projectId, epic])
  return { view, read }
}

/** What a read shows: «Reading …» or why it failed, and the summary. `count` — the Tickets whose paths are read. */
function EpicReturnsBody({ view, count }: { view: View; count: number }) {
  const again = view.value === null ? '' : ' again'
  return (
    <>
      {view.reading ? (
        <div role="status" className="w-returns__reading" data-testid="epic-returns-reading">
          <Spinner />
          Reading the paths of {plural(count, 'Ticket')}
          {again}…
        </div>
      ) : null}
      {view.failed !== null ? (
        <p className="w-returns__failed" role="alert" data-testid="epic-returns-failed">
          The paths were not read{again}: {view.failed}
        </p>
      ) : null}
      {view.value !== null ? <Summary value={view.value} /> : null}
    </>
  )
}

/**
 * The same summary in the flow of a page — the Work tab of the Epic overview (epic-overview/WorkTab.tsx): nothing is read
 * until «Read returns» is pressed, and «Read again» reads once more. `className` — the holder's own place on that page.
 */
export function EpicReturnsPanel({ projectId, epic, count, className }: { projectId: string; epic: string; count: number; className?: string }) {
  const { view, read } = useEpicReturnsRead(projectId, epic)
  const [asked, setAsked] = useState(false)
  const ask = () => {
    setAsked(true)
    read()
  }
  return (
    <>
      <button type="button" className="w-link" onClick={ask}>
        {asked ? 'Read again' : 'Read returns'}
      </button>
      {asked ? (
        <div className={`w-returns${className === undefined ? '' : ` ${className}`}`}>
          <EpicReturnsBody view={view} count={count} />
        </div>
      ) : null}
    </>
  )
}

function EpicReturnsButton({ projectId, epic, count }: { projectId: string; epic: string; count: number }) {
  const [open, setOpen] = useState(false)
  const { view, read } = useEpicReturnsRead(projectId, epic)
  const onOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next)
      if (next) read()
    },
    [read],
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
      <EpicReturnsBody view={view} count={count} />
    </Popover>
  )
}

export default function EpicReturns({ subject }: SlotProps) {
  if (subject.kind !== 'epic' || subject.tickets.length === 0) return null
  return <EpicReturnsButton projectId={subject.projectId} epic={subject.epic.epic} count={subject.tickets.length} />
}
