// The section In work of the Project panel's tab Work (worfy-project-panel ticket 05; the spec's adviser decisions on
// In work and on the details): what goes on in the Project, as work. A row is a Ticket — its title and the steps Working → PR
// → Landing — grouped by Epic under «worfy-memory · 5 of 7 done» and the chip Autopilot of the Epic a Run drives. A
// Session without a Ticket shows only while its turn goes, under «Without a Ticket». At most five Ticket rows, the
// newest first; «N more in Pipeline» opens the Pipeline. A Project without Epics shows «Plan your first epic →», as
// the Canvas does (canvas/overlays/FirstEpic.tsx). What it shows is in-work.ts; the facts, in-work-sources.ts; where
// a row leads, in-work-actions.ts. The name of a group's Epic opens its Epic overview (worfy-epic-overview ticket 05).
//
// A Ticket row opens its details in place of the sections, «← Work» back (ProjectPanel.tsx): the step, the PR, who
// works, the Stage and for how long, Open Ticket. A Ticket of a Wave has no Session of its own (Q37): «Open in the
// Orchestrator» opens the panel's tab Session with the row of its Subagent marked (rail/marked-subagent.ts). Work in a
// Session of its own: «Open Session». A Session row opens that Session.
//
// A Ticket row shows the picture of its Ticket's newest Result that has one — a screenshot or a clip of its Evidence
// (worfy-results ticket 05; results-tiles.ts, ticketPicture).
import type { ReactNode } from 'react'
import { WORK_STEPS, type WorkStep } from '../../shared/asks/stage-step'
import { onStageFor } from '../../shared/workflow/pipeline'
import { openEpicOverview } from '../epic-overview/open'
import { useNow } from '../limits/useLimits'
import { StatusChip } from '../theme/primitives'
import { FIRST_EPIC_LABEL, inWorkOf, inWorkRows, showsAnything, type InWorkTicketRow, type InWorkView } from './in-work'
import { inWorkActions, type InWorkActions } from './in-work-actions'
import { useInWorkInput } from './in-work-sources'
import { pictureKey, ticketPicture } from './results-tiles'
import { useResults } from './results-store'
import { ResultPicture } from './ResultPicture'
import type { WorkSectionProps } from './work-sections'

const STEP_LABELS: Readonly<Record<WorkStep, string>> = { working: 'Working', pr: 'PR', landing: 'Landing' }

/**
 * The three steps of a row, the one the Ticket is on marked and those before it passed. Spans with list roles, not
 * <ol>: inside a row's button only phrasing content may stand.
 */
function Steps({ step }: { step: WorkStep }) {
  const at = WORK_STEPS.indexOf(step)
  return (
    <span className="w-in-work__steps" role="list" aria-label={`Step: ${STEP_LABELS[step]}`} data-step={step}>
      {WORK_STEPS.map((each, index) => (
        <span key={each} className="w-in-work__step" role="listitem" data-state={index < at ? 'passed' : index === at ? 'current' : 'ahead'} aria-current={index === at ? 'step' : undefined}>
          {STEP_LABELS[each]}
        </span>
      ))}
    </span>
  )
}

const ref = (row: Pick<InWorkTicketRow, 'epic' | 'num'>): string => `${row.epic} ${String(row.num).padStart(2, '0')}`

/** Who works on the Ticket, in words. */
function workerText(row: InWorkTicketRow): string {
  const { worker } = row
  if (worker === null) return 'No agent seen on it'
  if (worker.kind === 'subagent') return `${worker.name}, a Subagent of the Orchestrator${worker.running ? '' : ' (not running)'}`
  return `${worker.title}, its own Session${worker.busy ? ' (in a turn)' : ''}`
}

export interface InWorkDetailProps {
  row: InWorkTicketRow
  now: number
  actions: InWorkActions
}

/** The details of a Ticket row: the step, the PR, who works, the Stage and for how long, and where it leads. */
export function InWorkDetail({ row, now, actions }: InWorkDetailProps) {
  const entered = row.enteredAt === null ? null : Date.parse(row.enteredAt)
  const state = entered === null || Number.isNaN(entered) ? `on ${row.stageTitle}` : onStageFor(row.stageTitle, Math.max(0, now - entered))
  const own = row.worker?.kind === 'session' ? row.worker : null
  return (
    <div className="w-in-work__detail" data-testid="in-work-detail">
      <p className="w-in-work__ref w-mono">{ref(row)}</p>
      <dl className="w-in-work__facts">
        <dt>Step</dt>
        <dd>
          <Steps step={row.step} />
        </dd>
        <dt>PR</dt>
        <dd className="w-mono">{row.pr === null ? 'No PR yet' : `#${row.pr}`}</dd>
        <dt>Who works</dt>
        <dd>{workerText(row)}</dd>
        <dt>State</dt>
        <dd>{state}</dd>
      </dl>
      <div className="w-in-work__actions">
        {own !== null ? (
          <button type="button" className="w-link w-in-work__action" onClick={() => actions.openSession(own.sessionId)}>
            Open Session
          </button>
        ) : (
          <button type="button" className="w-link w-in-work__action" onClick={() => actions.openInOrchestrator(row.worker?.kind === 'subagent' ? row.worker.agentId : null)}>
            Open in the Orchestrator
          </button>
        )}
        <button type="button" className="w-link w-in-work__action" onClick={() => actions.openTicket(row)}>
          Open Ticket
        </button>
      </div>
    </div>
  )
}

export interface InWorkListProps {
  view: InWorkView
  actions: InWorkActions
  /** Opens a Ticket row's details in place of the sections. */
  onOpenRow: (row: InWorkTicketRow) => void
  /** The picture of a row's Ticket's Result (worfy-results ticket 05); null or absent — the row has none. */
  pictureOf?: ((row: InWorkTicketRow) => ReactNode) | undefined
  /** Opens the Epic overview of a group's Epic from its name (worfy-epic-overview ticket 05); absent — the name is text. */
  onOpenEpic?: ((epic: string) => void) | undefined
}

/** The section for a view of the Project; exported for tests, which pass their own. */
export function InWorkList({ view, actions, onOpenRow, pictureOf, onOpenEpic }: InWorkListProps) {
  return (
    <section className="w-in-work" aria-labelledby="in-work-heading" data-testid="in-work">
      <h2 id="in-work-heading" className="w-in-work__heading">
        In work
      </h2>
      {view.firstEpic ? (
        <button type="button" className="w-link w-in-work__first-epic" onClick={actions.planFirstEpic}>
          {FIRST_EPIC_LABEL}
        </button>
      ) : null}
      {view.groups.map((group) => (
        <div key={group.epic} className="w-in-work__epic" data-testid="in-work-epic" data-epic={group.epic}>
          <div className="w-in-work__epic-head">
            {onOpenEpic === undefined ? (
              <span className="w-in-work__epic-name w-mono" data-testid="in-work-epic-head">
                {group.epic} · {group.done} of {group.total} done
              </span>
            ) : (
              <button
                type="button"
                className="w-link w-in-work__epic-name w-mono"
                data-testid="in-work-epic-head"
                aria-label={`Open the overview of ${group.epic}, ${group.done} of ${group.total} done`}
                title="Open the Epic overview"
                onClick={() => onOpenEpic(group.epic)}
              >
                {group.epic} · {group.done} of {group.total} done
              </button>
            )}
            {group.autopilot ? <StatusChip status="working" label="Autopilot" /> : null}
          </div>
          <ul className="w-in-work__rows">
            {group.rows.map((row) => {
              const picture = pictureOf?.(row) ?? null
              return (
                <li key={`${row.epic}/${row.num}`}>
                  <button
                    type="button"
                    className={picture === null ? 'w-in-work__row' : 'w-in-work__row w-in-work__row--picture'}
                    aria-label={`${row.title}, step ${STEP_LABELS[row.step]}`}
                    data-testid="in-work-row"
                    data-ticket={`${row.epic}/${row.num}`}
                    title={ref(row)}
                    onClick={() => onOpenRow(row)}
                  >
                    {picture === null ? null : (
                      <span className="w-in-work__picture" data-testid="in-work-picture">
                        {picture}
                      </span>
                    )}
                    <span className="w-in-work__text">
                      <span className="w-in-work__title">{row.title}</span>
                      <Steps step={row.step} />
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      {view.more > 0 ? (
        <button type="button" className="w-link w-in-work__more" onClick={actions.openPipeline}>
          {view.more} more in Pipeline
        </button>
      ) : null}
      {view.sessions.length > 0 ? (
        <div className="w-in-work__epic" data-testid="in-work-sessions">
          <div className="w-in-work__epic-head">
            <span className="w-in-work__epic-name">Without a Ticket</span>
          </div>
          <ul className="w-in-work__rows">
            {view.sessions.map((session) => (
              <li key={session.sessionId}>
                <button type="button" className="w-in-work__row" data-testid="in-work-session" onClick={() => actions.openSession(session.sessionId)}>
                  <span className="w-in-work__title">{session.title}</span>
                  <StatusChip status="working" label="in a turn" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

/**
 * The details of one Ticket, kept current: a Ticket that left In work says so. Until the facts are read again (the
 * section that opened them let go of its copies) the row as it was clicked stands.
 */
function LiveDetail({ section, clicked, actions }: { section: WorkSectionProps; clicked: InWorkTicketRow; actions: InWorkActions }) {
  const input = useInWorkInput(section)
  const now = useNow()
  const row = input.model === undefined || input.snapshot === undefined ? clicked : inWorkRows(input).find((each) => each.epic === clicked.epic && each.num === clicked.num)
  if (row === undefined) return <p className="w-in-work__gone">{ref(clicked)} is no longer in work.</p>
  return <InWorkDetail row={row} now={now} actions={actions} />
}

/** The section In work of the Project the panel stands in. */
export function InWork(props: WorkSectionProps) {
  const view = inWorkOf(useInWorkInput(props))
  const results = useResults(props.projectId)
  if (!showsAnything(view)) return null
  const actions = inWorkActions(props.projectId)
  const pictureOf = (row: InWorkTicketRow): ReactNode => {
    const result = results === null ? null : ticketPicture(results, row.epic, row.num)
    return result === null ? null : <ResultPicture key={pictureKey(result)} projectId={props.projectId} result={result} />
  }
  return (
    <InWorkList
      view={view}
      actions={actions}
      pictureOf={pictureOf}
      onOpenEpic={(epic) => openEpicOverview(props.projectId, epic)}
      onOpenRow={(row) => props.openDetail({ title: row.title, body: <LiveDetail section={props} clicked={row} actions={actions} /> })}
    />
  )
}
