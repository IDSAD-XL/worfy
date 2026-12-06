// The section Waiting of the Project panel's tab Work (worfy-polish ticket 220): the Tickets `blocked` without a `Waits:`
// line — they wait for a release, a date or the owner's later word and ask nothing now (src/shared/asks/asks.ts,
// isWaiting). They are no Ask: not in Needs you and not in its count. Folded by default, the heading says how many; open,
// one line each — the Ticket's title and its `Blocked reason:`. No Waiting Ticket — no section.
import { useId, useState } from 'react'
import { waitingTickets } from '../../shared/asks/asks'
import { useProjects } from '../projects/useProjects'
import { useWorkflow } from '../workflow/useWorkflow'
import type { WorkSectionProps } from './work-sections'

/** The section Waiting of the Project the panel stands in; nothing while no Ticket waits that way. */
export function Waiting({ projectId }: WorkSectionProps) {
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const { model } = useWorkflow(root)
  const [open, setOpen] = useState(false)
  const id = useId()
  const tickets = waitingTickets(model?.tickets ?? [])
  if (tickets.length === 0) return null
  return (
    <section className="w-waiting" data-testid="waiting" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="w-waiting__heading">
        <button type="button" className="w-link w-waiting__toggle" aria-expanded={open} aria-controls={open ? `${id}-list` : undefined} onClick={() => setOpen((shown) => !shown)}>
          Waiting <span className="w-waiting__count">{tickets.length}</span>
        </button>
      </h2>
      {open ? (
        <ul id={`${id}-list`} className="w-waiting__tickets">
          {tickets.map((ticket) => (
            <li key={`${ticket.epic}/${ticket.num}`} className="w-waiting__ticket" data-testid="waiting-ticket" title={ticket.title}>
              <span className="w-waiting__name">{ticket.title}</span>
              <span className="w-waiting__reason">{ticket.blockedReason ?? 'No reason given'}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
