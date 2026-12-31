// The Pipeline view: the board of the active Project (worfy-pipeline ticket 04, ADR-0067). A column
// per Stage of the Project's Pipeline, in its order and with the Profile's names; a card per Ticket
// on the Stage it stands on. The Stages are computed in main and come as a snapshot of the `pipeline`
// domain (usePipeline.ts); the board keeps none of them past the window (ADR-0002). It follows
// `pipeline.changed` by itself, so there is no button to read it again. A Ticket whose path main's reader has read
// with returns reads `Rework ×N` on whatever Stage it stands (worfy-ticket-path ticket 04, useTicketReturns.ts).
import { useMemo, useState, type CSSProperties } from 'react'
import type { PipelineColumn, PipelineSnapshot, PipelineTicket } from '../../shared/ipc/pipeline'
import type { PrApprovals } from '../../shared/ipc/pr-inbox'
import type { ProjectView } from '../../shared/ipc/projects'
import { epicNodeId, ticketNodeId } from '../../shared/layout/derived'
import { focusCanvasNode } from '../find/canvas-requests'
import { ApprovalsChip } from '../pr-inbox/ApprovalsChip'
import { usePrInbox } from '../pr-inbox/usePrInbox'
import { setView } from '../session/navigation'
import { useNow } from '../limits/useLimits'
import { LoadFailed, Skeleton, SkeletonLine } from '../theme/kit/Skeleton'
import { useWorkflow } from '../workflow/useWorkflow'
import { answersOf, answersText, approvalsByTicket, mergedText, pullRowText, releaseLines, stuckLine, ticketKeyOf, ticketRef, titlesOf, waitsText } from './board'
import { readPipelineAgain, usePipeline } from './usePipeline'
import { returnsText, useTicketReturns } from './useTicketReturns'
import './pipeline.css'

/** The Tickets of each column: main computes every Stage from the snapshot's own Pipeline, so `stage` is one of its ids. */
function byColumn(snapshot: PipelineSnapshot): Map<string, PipelineTicket[]> {
  const columns = new Map<string, PipelineTicket[]>(snapshot.pipeline.map((column) => [column.id, []]))
  for (const ticket of snapshot.tickets) columns.get(ticket.stage)?.push(ticket)
  return columns
}

interface TicketCardProps {
  ticket: PipelineTicket
  title: string | undefined
  /** The tooltip line of a stuck Ticket (stuckLine); null while it is not stuck. */
  stuck: string | null
  /** The review threads its PRs hold that wait for the user's answer (the PR inbox); 0 when none or unknown. */
  answers: number
  /** The approvals of its PR while it is short of them (the PR inbox, worfy-pr-review ticket 03); undefined when enough or unknown. */
  approvals: PrApprovals | undefined
  /** The returns of its path once main's reader has read it (worfy-ticket-path ticket 04); undefined until then. */
  returns: number | undefined
  /** The kind and the name of a Stage of the Pipeline by its id. */
  columnOf: (stage: string) => PipelineColumn | undefined
  onOpen: () => void
}

/**
 * The PRs of a Ticket over several repositories (ADR-0104): a row per repository in the order of its `Repo:` lines,
 * «1/2 merged» once one is merged, and the release a repository waits for. A Ticket of one repository has none of
 * these and its card is as it was.
 */
function RepoPulls({ ticket, columnOf }: Pick<TicketCardProps, 'ticket' | 'columnOf'>) {
  const pulls = ticket.prs ?? []
  const merged = mergedText(ticket.merged)
  const releases = releaseLines(ticket, (stage) => columnOf(stage)?.kind)
  if (pulls.length === 0 && merged === null && releases.length === 0) return null
  return (
    <span className="w-pipeline-card__repos" data-testid="pipeline-repos">
      {pulls.map((pull) => (
        <span
          key={pull.repo}
          className="w-pipeline-card__pr w-mono"
          data-testid="pipeline-pr"
          data-repo={pull.repo}
          data-state={pull.state ?? 'none'}
          data-stage={pull.stage}
          title={`${pull.repo}: ${columnOf(pull.stage)?.title ?? pull.stage}${pull.sub === null ? '' : `, ${pull.sub}`}`}
        >
          {pullRowText(pull)}
          {pull.sub === 'failing' ? (
            <span className="w-pipeline-flag w-pipeline-flag--attention w-pipeline-flag--whole" data-testid="pipeline-pr-sub">
              {pull.sub}
            </span>
          ) : null}
        </span>
      ))}
      {merged !== null || releases.length > 0 ? (
        <span className="w-pipeline-card__flags">
          {merged !== null ? (
            <span className="w-pipeline-flag w-pipeline-flag--working" data-testid="pipeline-merged">
              {merged}
            </span>
          ) : null}
          {releases.map((line) => (
            <span key={line.text} className={`w-pipeline-flag w-pipeline-flag--${line.checked ? 'working' : 'attention'} w-pipeline-flag--wrap`} data-testid="pipeline-release" title={line.text}>
              {line.text}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  )
}

/** One Ticket on the board: what it is, who it waits for, its flags, and its PRs when it spans several repositories. */
function TicketCard({ ticket, title, stuck, answers, approvals, returns = 0, columnOf, onOpen }: TicketCardProps) {
  const blocked = ticket.blocked === null ? null : ticket.blocked.reason ? `Blocked: ${ticket.blocked.reason}` : 'Blocked'
  const waitsAnswers = answersText(ticket.kind, answers)
  // `Waits: team · 1/2 approvals` on Human review while the PR is short of approvals (Q5 (a)).
  const short = ticket.kind === 'human-review' ? approvals : undefined
  const name = title === undefined ? ticketRef(ticket) : `${ticketRef(ticket)} — ${title}`
  return (
    <li>
      <button
        type="button"
        className="w-pipeline-card"
        data-testid="pipeline-card"
        data-epic={ticket.epic}
        data-ticket={ticket.num}
        data-stage={ticket.stage}
        data-blocked={ticket.blocked === null ? undefined : 'true'}
        data-stuck={stuck === null ? undefined : 'true'}
        title={stuck === null ? name : `${name}\n${stuck}`}
        onClick={onOpen}
      >
        <span className="w-pipeline-card__head">
          <span className="w-pipeline-card__ref w-mono" data-testid="pipeline-ref">
            {ticketRef(ticket)}
          </span>
          {ticket.sub !== null ? (
            <span className={`w-pipeline-flag w-pipeline-flag--${ticket.sub === 'failing' ? 'attention' : 'working'}`} data-testid="pipeline-sub">
              {ticket.sub}
            </span>
          ) : null}
        </span>
        {title !== undefined ? (
          <span className="w-pipeline-card__title" data-testid="pipeline-title">
            {title}
          </span>
        ) : null}
        <RepoPulls ticket={ticket} columnOf={columnOf} />
        {blocked !== null || ticket.rework || returns > 0 || ticket.waits !== null || short !== undefined || waitsAnswers !== null ? (
          <span className="w-pipeline-card__flags">
            {blocked !== null ? (
              <span className="w-pipeline-flag w-pipeline-flag--attention" data-testid="pipeline-blocked" title={blocked}>
                {blocked}
              </span>
            ) : null}
            {returns > 0 ? (
              // The count of the path's returns on whatever Stage the Ticket stands; its words for a screen reader.
              <span
                className="w-pipeline-flag w-pipeline-flag--attention"
                data-testid="pipeline-rework"
                data-returns={returns}
                role="img"
                aria-label={`Rework, ${returnsText(returns)} to an earlier Stage`}
                title={`${returnsText(returns)} to an earlier Stage`}
              >
                Rework ×{returns}
              </span>
            ) : ticket.rework ? (
              <span className="w-pipeline-flag w-pipeline-flag--attention" data-testid="pipeline-rework" title="Back in work after a failed review or check">
                Rework
              </span>
            ) : null}
            {ticket.waits !== null || short !== undefined ? (
              <span className="w-pipeline-card__waits" data-testid="pipeline-waits">
                {ticket.waits !== null ? waitsText(ticket.waits) : null}
                {ticket.waits !== null && short !== undefined ? ' · ' : null}
                {short !== undefined ? <ApprovalsChip approvals={short} word compact /> : null}
              </span>
            ) : null}
            {waitsAnswers !== null ? (
              <span className="w-pipeline-card__waits" data-testid="pipeline-answers">
                {waitsAnswers}
              </span>
            ) : null}
          </span>
        ) : null}
      </button>
    </li>
  )
}

interface ColumnProps {
  column: PipelineColumn
  tickets: readonly PipelineTicket[]
  titles: Readonly<Record<string, string>>
  answers: Readonly<Record<string, number>>
  approvals: Readonly<Record<string, PrApprovals>>
  returns: Readonly<Record<string, number>>
  /** The board's clock, for stuckLine. */
  now: number
  columnOf: (stage: string) => PipelineColumn | undefined
  onOpenTicket: (ticket: { epic: string; num: number }) => void
}

function Column({ column, tickets, titles, answers, approvals, returns, now, columnOf, onOpenTicket }: ColumnProps) {
  // Done is folded into its count until a click opens it; the choice lasts as long as the board.
  const [doneOpen, setDoneOpen] = useState(false)
  const folded = column.kind === 'done' && !doneOpen
  return (
    <section className="w-pipeline-column" data-testid="pipeline-column" data-stage={column.id} aria-label={column.title}>
      <header className="w-pipeline-column__header">
        <span className="w-pipeline-column__title" data-testid="pipeline-column-title">
          {column.title}
        </span>
        <span className="w-pipeline-column__count w-mono">{tickets.length}</span>
      </header>
      {column.kind === 'done' ? (
        <button type="button" className="w-pipeline-column__fold" aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}>
          {tickets.length} done
        </button>
      ) : null}
      {folded ? null : (
        <ul className="w-pipeline-column__cards">
          {tickets.map((ticket) => (
            <TicketCard
              key={ticketKeyOf(ticket)}
              ticket={ticket}
              title={titles[ticketKeyOf(ticket)]}
              stuck={stuckLine(column, ticket, now)}
              answers={answers[ticketKeyOf(ticket)] ?? 0}
              approvals={approvals[ticketKeyOf(ticket)]}
              returns={returns[ticketKeyOf(ticket)]}
              columnOf={columnOf}
              onOpen={() => onOpenTicket({ epic: ticket.epic, num: ticket.num })}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

export interface PipelineBoardViewProps {
  /** The Project's name, for the heading. */
  name: string
  snapshot: PipelineSnapshot
  /** The Tickets' titles by ticketKeyOf; a Ticket without one shows its reference only. */
  titles: Readonly<Record<string, string>>
  /** The review threads that wait for the user's answer, by ticketKeyOf (answersOf); a Ticket without any has no line. */
  answers?: Readonly<Record<string, number>>
  /** The approvals of each Ticket's PR short of them, by ticketKeyOf (approvalsByTicket); a Ticket without one has no chip. */
  approvals?: Readonly<Record<string, PrApprovals>>
  /** The returns of each Ticket's path main's reader has read, by ticketKeyOf (useTicketReturns); a Ticket without one has no count. */
  returns?: Readonly<Record<string, number>>
  onOpenTicket: (ticket: { epic: string; num: number }) => void
}

const NO_ANSWERS: Readonly<Record<string, number>> = {}
const NO_APPROVALS: Readonly<Record<string, PrApprovals>> = {}
const NO_RETURNS: Readonly<Record<string, number>> = {}

/** The board of one snapshot, without IPC. */
export function PipelineBoardView({ name, snapshot, titles, answers = NO_ANSWERS, approvals = NO_APPROVALS, returns = NO_RETURNS, onOpenTicket }: PipelineBoardViewProps) {
  const columns = byColumn(snapshot)
  // Stuck is found again on every snapshot, which draws the board anew, and every minute by this
  // clock. shortcut: a snapshot is judged by a clock up to a minute old, so a Ticket may be framed up to a minute late; take the time of the snapshot when that minute matters.
  const now = useNow()
  const columnOf = (stage: string) => snapshot.pipeline.find((column) => column.id === stage)
  return (
    <div className="w-pipeline" data-testid="pipeline-board" data-root={snapshot.root}>
      <h2 className="w-pipeline__heading">{name}</h2>
      {snapshot.error !== null ? (
        <p role="status" className="w-pipeline__notice">
          Some Stages may be short of facts: {snapshot.error}
        </p>
      ) : null}
      <div className="w-pipeline__columns">
        {snapshot.pipeline.map((column) => (
          <Column key={column.id} column={column} tickets={columns.get(column.id) ?? []} titles={titles} answers={answers} approvals={approvals} returns={returns} now={now} columnOf={columnOf} onOpenTicket={onOpenTicket} />
        ))}
      </div>
    </div>
  )
}

/** The cards of each column while the board is read: a board as it usually stands. */
const CARDS = [3, 2, 1, 1, 2]

/** The outlines of the columns and their cards under the Project's name (worfy-polish ticket 622). */
function BoardLoading({ name }: { name: string }) {
  return (
    <div className="w-pipeline">
      <h2 className="w-pipeline__heading">{name}</h2>
      <Skeleton what="the Pipeline" testId="pipeline-reading">
        <div className="w-pipeline__columns">
          {CARDS.map((cards, column) => (
            <div key={column} className="w-pipeline-column">
              <div className="w-pipeline-column__header">
                <SkeletonLine width={52} />
              </div>
              <div className="w-pipeline-column__cards">
                {Array.from({ length: cards }, (_, card) => (
                  <div key={card} className="w-pipeline-card">
                    <span className="w-pipeline-card__ref">
                      <SkeletonLine width={48} />
                    </span>
                    <span className="w-pipeline-card__title">
                      <SkeletonLine width={card % 2 === 0 ? 90 : 72} />
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Skeleton>
    </div>
  )
}

const styles = {
  message: { margin: 0, padding: 'var(--space-4)', fontSize: 'var(--text-13)', color: 'var(--text-muted)' },
} satisfies Record<string, CSSProperties>

/** Shows the Ticket's Card on the Canvas, as "Go to" of the palette does; its Epic's frame when the Card is folded away. */
function openTicketCard(projectId: string, ticket: { epic: string; num: number }): void {
  setView('canvas')
  focusCanvasNode(projectId, ticketNodeId(ticket.epic, ticket.num), epicNodeId(ticket.epic))
}

export interface PipelineBoardProps {
  /** The active Project; undefined while there is none. */
  project: Pick<ProjectView, 'id' | 'name' | 'path'> | undefined
}

/** The Pipeline view of the window: the board of the active Project, kept current by main. */
export function PipelineBoard({ project }: PipelineBoardProps) {
  const { snapshot, error } = usePipeline(project?.path)
  const { model } = useWorkflow(project?.path)
  const { snapshot: inbox } = usePrInbox(project?.id)
  const answers = useMemo(() => answersOf(inbox, model), [inbox, model])
  const approvals = useMemo(() => approvalsByTicket(inbox, model), [inbox, model])
  const returns = useTicketReturns(project?.id)
  if (project === undefined) return <p style={styles.message}>No project</p>
  if (error !== undefined)
    return (
      <div style={styles.message}>
        <LoadFailed text="The Pipeline could not be read" reason={error} onRetry={() => readPipelineAgain(project.path)} />
      </div>
    )
  if (snapshot === undefined) return <BoardLoading name={project.name} />
  // Keyed by the root: another Project starts with its Done folded.
  return <PipelineBoardView key={snapshot.root} name={project.name} snapshot={snapshot} titles={titlesOf(model)} answers={answers} approvals={approvals} returns={returns} onOpenTicket={(ticket) => openTicketCard(project.id, ticket)} />
}
