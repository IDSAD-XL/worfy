// The Work tab of the Epic overview (worfy-epic-overview ticket 09; the spec's Decision, 3 and 6): the work of the Epic
// on one screen — its pull requests, its Sessions, the links into Run history and the Code stories, the Evidence of its
// Tickets and the summary of their returns. Each part the Epic does not have is named.
//
// Opening the tab calls no channel but `checks.repos`, the names and folders of the Project's repositories, asked once per
// Project (canvas/badges/use-checks.ts): no GitHub and no model. The PRs are the numbers of the Tickets' `PR:` lines in the
// overview's model (`epic.read`, ticket 02), and their address is built from the number and the page of the Project's
// repository. The Code stories, the Evidence and that page are the workflow model the Canvas already holds
// (workflow/useWorkflow.ts); the Sessions are the Archive list the Canvas publishes, the one the frame's «N sessions»
// shows (canvas/actions/EpicSessionHistory.tsx). The summary of returns is the frame's own (canvas/actions/
// EpicReturns.tsx): the same channel `epicReturns.read`, read only when «Read returns» is pressed, so the tab adds no
// budget of calls of its own. A Ticket's matrix of Evidence reads its file (`tickets.read`) only when it is opened.
import { useId, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import type { EpicRead } from '../../shared/ipc/epic'
import { evidenceSummary } from '../../shared/workflow/evidence'
import type { Ticket, TicketPr } from '../../shared/workflow/types'
import { EpicReturnsPanel } from '../canvas/actions/EpicReturns'
import { epicHistory, useArchive, type ArchivedSession } from '../canvas/archive-list'
import { TicketEvidence } from '../canvas/nodes/EvidenceMatrix'
import { useTicketText } from '../canvas/nodes/ticket-text'
import { useProjectRepos } from '../canvas/badges/use-checks'
import { openRunHistory } from '../flight-recorder/open'
import { invoke } from '../ipc'
import { useProjects } from '../projects/useProjects'
import { openSessionInProject } from '../session/open-in-project'
import { epicStoryPath, openStoryFile, ticketStoryPath } from '../stories/open'
import { SpinnerWords } from '../theme/kit/Spinner'
import { evidenceRepoOf, ticketPrUrl, type ProjectRepositories } from '../workflow/pr-url'
import { useWorkflow } from '../workflow/useWorkflow'
import './work-tab.css'

type OverviewTicket = EpicRead['overview']['tickets'][number]

const nn = (num: number): string => String(num).padStart(2, '0')
const prLabel = (pr: TicketPr): string => `${pr.repo ?? ''}#${pr.number}`

function Section({ id, title, testId, children }: { id: string; title: string; testId: string; children: ReactNode }) {
  return (
    <section className="w-eo__section" aria-labelledby={id} data-testid={testId}>
      <h2 id={id} className="w-eo__h">
        {title}
      </h2>
      {children}
    </section>
  )
}

const Empty = ({ children }: { children: ReactNode }) => <p className="w-eo__muted w-eo-work__empty">{children}</p>

// ── pull requests ───────────────────────────────────────────────────────────

function PullRequests({ id, tickets, repoUrl, project }: { id: string; tickets: readonly OverviewTicket[]; repoUrl: string | null | undefined; project: ProjectRepositories | undefined }) {
  const rows = tickets.flatMap((ticket) => ticket.prs.map((pr) => ({ ticket, pr })))
  const open = (event: MouseEvent, url: string) => {
    // The window itself never navigates: the page opens in the system's browser.
    event.preventDefault()
    void invoke('shell.openExternal', { url }).then((result) => {
      if (!result.ok) console.error('shell.openExternal failed:', result.error)
    })
  }
  return (
    <Section id={id} title="Pull requests" testId="epic-work-prs">
      {rows.length === 0 ? (
        <Empty>No pull requests: no Ticket has a PR: line yet.</Empty>
      ) : (
        <ul className="w-eo__list w-eo-work__rows">
          {rows.map(({ ticket, pr }) => {
            const url = ticketPrUrl(ticket, pr, repoUrl, project)
            const label = prLabel(pr)
            const { elsewhere } = evidenceRepoOf(ticket, repoUrl, project)
            const why =
              pr.repo !== null
                ? `The page of repository ${pr.repo} is not known: only the Project's own repository is linked`
                : elsewhere !== null
                  ? `The page of ${label} is not known: it is of ${elsewhere}`
                  : 'The Project has no GitHub page: its origin is not on github.com'
            return (
              <li key={`${ticket.num}:${label}`} className="w-eo-work__row">
                {url === null ? (
                  <span className="w-mono" title={why}>
                    {label}
                  </span>
                ) : (
                  <a className="w-mono" href={url} title={url} onClick={(event) => open(event, url)}>
                    {label}
                  </a>
                )}{' '}
                <span className="w-mono w-eo__muted">{nn(ticket.num)}</span> {ticket.title}
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

// ── Sessions ────────────────────────────────────────────────────────────────

function Sessions({ id, projectId, epic }: { id: string; projectId: string; epic: string }) {
  const list = useArchive(projectId)
  const sessions = useMemo(() => epicHistory(list, epic), [list, epic])
  const open = (session: ArchivedSession) => openSessionInProject({ nodeId: session.nodeId, projectId, external: { sessionId: session.sessionId } })
  return (
    <Section id={id} title="Sessions" testId="epic-work-sessions">
      {sessions.length === 0 ? (
        <Empty>No archived Sessions of this Epic.</Empty>
      ) : (
        <ul className="w-eo__list w-eo-work__rows">
          {sessions.map((session) => (
            <li key={session.nodeId} className="w-eo-work__row">
              <button type="button" className="w-link" title={`Open ${session.title}, read from its transcript`} onClick={() => open(session)}>
                {session.title}
              </button>
              {session.binding?.kind === 'ticket' ? <span className="w-mono w-eo__muted"> {nn(session.binding.num)}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

// ── Run history and Code story ──────────────────────────────────────────────

function Links({ id, projectId, epic, tickets, stories }: { id: string; projectId: string; epic: string; tickets: readonly OverviewTicket[]; stories: Parameters<typeof epicStoryPath>[0] }) {
  const [failure, setFailure] = useState<string | null>(null)
  const own = epicStoryPath(stories)
  const ofTickets = tickets.flatMap((ticket) => {
    const path = ticketStoryPath(stories, ticket.num)
    return path === null ? [] : [{ num: ticket.num, path }]
  })
  const openStory = (path: string) => {
    setFailure(null)
    void openStoryFile(projectId, path).then((reason) => {
      if (reason !== undefined) setFailure(reason)
    })
  }
  return (
    <Section id={id} title="Run history and Code story" testId="epic-work-links">
      <ul className="w-eo__list w-eo-work__rows">
        <li className="w-eo-work__row">
          <button type="button" className="w-link" onClick={() => void openRunHistory(projectId, undefined, epic)}>
            Run history of {epic}
          </button>
        </li>
        {own === null ? null : (
          <li className="w-eo-work__row">
            <button type="button" className="w-link" onClick={() => openStory(own)}>
              Code story of the Epic
            </button>
          </li>
        )}
        {ofTickets.map((each) => (
          <li key={each.num} className="w-eo-work__row">
            <button type="button" className="w-link" onClick={() => openStory(each.path)}>
              Code story of {nn(each.num)}
            </button>
          </li>
        ))}
      </ul>
      {own === null && ofTickets.length === 0 ? <Empty>No Code story yet.</Empty> : null}
      {failure === null ? null : (
        <p className="w-eo__error w-eo-work__empty" role="alert">
          The Code story did not open: {failure}
        </p>
      )}
    </Section>
  )
}

// ── Evidence ────────────────────────────────────────────────────────────────

/** The matrix of one Ticket, as in its focus mode: its file is read now, for the paths of its refs. */
function Matrix({ projectId, root, ticket }: { projectId: string; root: string; ticket: Ticket }) {
  const read = useTicketText({ projectId, ticket })
  return <TicketEvidence projectId={projectId} root={root} ticket={ticket} read={read} />
}

function TicketEvidenceRow({ projectId, root, ticket, title }: { projectId: string; root: string; ticket: Ticket; title: string }) {
  const [open, setOpen] = useState(false)
  const matrixId = useId()
  const items = ticket.evidence ?? []
  const { verified, total } = evidenceSummary(items)
  const manual = items.filter((item) => item.manual)
  const manualVerified = manual.filter((item) => item.state === 'verified').length
  return (
    <li className="w-eo-work__evidence" data-testid="epic-work-evidence-ticket">
      <div className="w-eo-work__evidence-head">
        <span className="w-mono w-eo__muted">{nn(ticket.num)}</span> <span>{title}</span>{' '}
        <span className="w-eo-work__count">
          {verified} of {total} verified
          {manual.length > 0 ? ` · ${manualVerified} of ${manual.length} manual verified` : ''}
        </span>{' '}
        <button type="button" className="w-link" aria-expanded={open} aria-controls={matrixId} onClick={() => setOpen(!open)}>
          {open ? 'Hide the matrix' : 'Show the matrix'}
        </button>
      </div>
      {manual.length > 0 ? (
        <ul className="w-eo__list w-eo-work__manual" aria-label={`Manual items of ${nn(ticket.num)}`}>
          {manual.map((item) => (
            <li key={item.index} data-state={item.state}>
              {item.text}
            </li>
          ))}
        </ul>
      ) : null}
      <div id={matrixId}>{open ? <Matrix projectId={projectId} root={root} ticket={ticket} /> : null}</div>
    </li>
  )
}

function Evidence({ id, projectId, root, tickets, modelTickets, reading }: { id: string; projectId: string; root: string | undefined; tickets: readonly OverviewTicket[]; modelTickets: readonly Ticket[]; reading: boolean }) {
  const byNum = new Map(modelTickets.map((ticket) => [ticket.num, ticket]))
  const rows = tickets.flatMap((each) => {
    const ticket = byNum.get(each.num)
    return ticket === undefined || (ticket.evidence ?? []).length === 0 ? [] : [{ ticket, title: each.title }]
  })
  return (
    <Section id={id} title="Evidence" testId="epic-work-evidence">
      {reading ? (
        <p className="w-eo__muted w-eo-work__empty" role="status">
          <SpinnerWords>Reading the Evidence…</SpinnerWords>
        </p>
      ) : rows.length === 0 || root === undefined ? (
        <Empty>No Evidence: no Ticket has items in its done section.</Empty>
      ) : (
        <ul className="w-eo__list">
          {rows.map(({ ticket, title }) => (
            <TicketEvidenceRow key={ticket.num} projectId={projectId} root={root} ticket={ticket} title={title} />
          ))}
        </ul>
      )}
    </Section>
  )
}

// ── returns ─────────────────────────────────────────────────────────────────

function Returns({ id, projectId, epic, count }: { id: string; projectId: string; epic: string; count: number }) {
  return (
    <Section id={id} title="Returns" testId="epic-work-returns">
      {count === 0 ? (
        <Empty>No Tickets: no returns to read.</Empty>
      ) : (
        <>
          <p className="w-eo__muted w-eo-work__empty">
            Every move of a Ticket back to an earlier Stage, the same summary as «Returns» on the Epic frame. It is read when you press the button, from GitHub and git,
            never on its own.
          </p>
          <EpicReturnsPanel projectId={projectId} epic={epic} count={count} className="w-eo-work__returns" />
        </>
      )}
    </Section>
  )
}

// ── the tab ─────────────────────────────────────────────────────────────────

export function WorkTab({ projectId, read }: { projectId: string; read: EpicRead }) {
  const epic = read.overview.header.name
  const tickets = read.overview.tickets
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const { model, error } = useWorkflow(root)
  const projectRepos = useProjectRepos(root)
  const prefix = useId()
  const own = model?.epics.find((each) => each.epic === epic)
  const modelTickets = useMemo(() => (model?.tickets ?? []).filter((ticket) => ticket.epic === epic), [model, epic])
  return (
    <div className="w-eo-work" data-testid="epic-overview-work">
      <PullRequests id={`${prefix}-prs`} tickets={tickets} repoUrl={model?.repoUrl} project={root === undefined || projectRepos === undefined ? undefined : { root, repos: projectRepos.repos }} />
      <Sessions id={`${prefix}-sessions`} projectId={projectId} epic={epic} />
      <Links id={`${prefix}-links`} projectId={projectId} epic={epic} tickets={tickets} stories={own} />
      <Evidence id={`${prefix}-evidence`} projectId={projectId} root={root} tickets={tickets} modelTickets={modelTickets} reading={model === undefined && error === undefined && root !== undefined} />
      <Returns id={`${prefix}-returns`} projectId={projectId} epic={epic} count={tickets.length} />
    </div>
  )
}
