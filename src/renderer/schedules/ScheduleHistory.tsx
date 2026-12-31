// The history under a Schedule's card (worfy-schedules ticket 07): the lines main keeps, newest first — the planned date,
// the kind, the outcome with its reason, how long it took, its Session, branch and PR, that it started offline, and that
// its worktree is kept. Remove worktree asks first (RemoveWorktreeDialog, worfy-polish 218). A run over several
// repositories (worfy-polish 343) has a line of each under it: its PR, that it started offline, and what it left there. A
// run whose Project's private skills could not be read says why (worfy-polish 369). A run that started review drafts says how
// many pull requests it reviewed and leads to each in the Pull requests view (worfy-polish 372).
import { useEffect, useId, useState, type ReactNode } from 'react'
import type { ScheduleView } from '../../shared/ipc/schedules'
import { projectOfRun, type RunRepositoryLine, type RunReview, type ScheduledRun } from '../../shared/schedules/schedule'
import { sessionNodeId } from '../claude-home/session-nodes'
import { runDuration } from '../flight-recorder/stop-toast'
import { invoke } from '../ipc'
import { openPrInboxOf } from '../pr-inbox/open'
import { activeProject, projectsNow, useProjects } from '../projects/useProjects'
import type { OpenedSession } from '../session/navigation'
import { sessionNodeViewOf } from '../session/node-sessions'
import { openSessionInProject } from '../session/open-in-project'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { LoadFailed, SkeletonRows } from '../theme/kit/Skeleton'
import { showToast } from '../toast/toasts'
import { readSchedules, reasonOf } from './useSchedules'
import { dateWords, kindWords, outcomeWords, prWords, repositoryWords, reviewsWords, reviewWords } from './words'

export interface ScheduleHistoryProps {
  /** A new object after each reading of the list: the history is then asked for again. */
  schedule: ScheduleView
  /** The time zone of the Machine it runs on. */
  timeZone: string
  /** Removes the worktree a run left; without it there is no button. */
  onRemoveWorktree?: ((run: ScheduledRun) => void) | undefined
}

export function ScheduleHistory({ schedule, timeZone, onRemoveWorktree }: ScheduleHistoryProps) {
  const [runs, setRuns] = useState<readonly ScheduledRun[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Retry asks again.
  const [asked, setAsked] = useState(0)
  const projects = useProjects()
  useEffect(() => {
    let current = true
    void invoke('schedules.history', { id: schedule.id }).then((result) => {
      if (!current) return
      if (result.ok) setRuns(result.value.runs)
      setError(result.ok ? null : reasonOf('schedules.history', result.error))
    })
    return () => {
      current = false
    }
  }, [schedule, asked])
  const retry = (): void => {
    setError(null)
    setAsked((times) => times + 1)
  }
  return (
    <div className="w-sch-history">
      {error !== null && runs !== null ? (
        <p className="w-sch-error" role="alert">
          {error}
        </p>
      ) : null}
      {error !== null && runs === null ? <LoadFailed text="The history was not read" reason={error} onRetry={retry} /> : null}
      {error === null && runs === null ? <SkeletonRows what="the history" testId="schedule-history-reading" count={3} lines={[46, 30]} row="w-sch-run" /> : null}
      {runs?.length === 0 ? <p className="w-sch-muted">No runs yet</p> : null}
      {runs !== null && runs.length > 0 ? (
        <ul className="w-sch-runs" aria-label={`History of ${schedule.name}`}>
          {runs.map((run) => {
            const projectId = projectOfRun(schedule, run)
            return <RunLine key={run.id} run={run} projectId={projectId} projectKnown={projects?.projects.some(({ id }) => id === projectId) === true} schedule={schedule} timeZone={timeZone} onRemoveWorktree={onRemoveWorktree} />
          })}
        </ul>
      ) : null}
    </div>
  )
}

/**
 * The Session of a run: live on its Node while the run goes on, else its transcript. `missing`: the run had one to have,
 * or has one no Project of the list holds; `none`: the run ended before it started one (worfy-polish 578); null: no Session
 * is expected — a date without a run, or a run that starts now.
 */
function sessionOf(run: ScheduledRun, projectId: string, projectKnown: boolean): OpenedSession | 'missing' | 'none' | null {
  if (run.startedAt === null) return null
  const running = run.outcome === null
  if (!running && run.sessionId === null && run.nodeId === null) return 'none'
  if (!projectKnown || (run.sessionId === null && !running)) return 'missing'
  if (running && run.nodeId !== null) return { nodeId: run.nodeId, projectId }
  if (run.sessionId === null) return null
  return { nodeId: run.nodeId ?? sessionNodeId(run.sessionId), projectId, external: { sessionId: run.sessionId } }
}

/** Opens the Session: the live one when worfy still runs it on a Node (the person went on with it), else as given. */
function openRunSession(session: OpenedSession): void {
  const live = session.external === undefined ? undefined : sessionNodeViewOf(session.external.sessionId)
  openSessionInProject(live !== undefined && live.projectId === session.projectId ? { nodeId: live.nodeId, projectId: live.projectId } : session)
}

function openPr(url: string): void {
  void invoke('shell.openExternal', { url }).then((result) => {
    if (!result.ok) showToast({ kind: 'error', text: reasonOf('shell.openExternal', result.error) })
  })
}

function PrLink({ url }: { url: string }) {
  return (
    <Button variant="link" onClick={() => openPr(url)}>
      {prWords(url)}
    </Button>
  )
}

/**
 * Shows the pull request in the Pull requests view of its Project, where its row leads to the draft in Review mode: in the
 * inbox, or in the search for it when the inbox lacks it (a schedule may review more than what the person is asked for).
 */
async function openReview(projectId: string, { repo, pr }: RunReview): Promise<void> {
  const refused = await openPrInboxOf(projectId, activeProject(projectsNow())?.id, { repo, number: pr, search: true })
  if (refused !== undefined) showToast({ kind: 'error', text: reasonOf('projects.open', refused) })
}

/** The review drafts the run started, each a way to its pull request while the Project is in the list. */
function RunReviews({ reviews, running, projectId, projectKnown }: { reviews: readonly RunReview[]; running: boolean; projectId: string; projectKnown: boolean }) {
  const titleId = useId()
  return (
    <div data-testid="run-reviews">
      <p id={titleId} className="w-sch-run__reviewed">
        {reviewsWords(reviews, running)}
      </p>
      <ul className="w-sch-run__reviews" aria-labelledby={titleId}>
        {reviews.map((review) => {
          const name = `${review.repo}#${review.pr}`
          const words = reviewWords(review)
          return (
            <li key={name} className="w-sch-run__review" data-testid="run-review">
              {projectKnown ? (
                <Button variant="link" title="Show it in Pull requests" onClick={() => void openReview(projectId, review)}>
                  {name}
                </Button>
              ) : (
                <span className="w-sch-muted">{name}</span>
              )}
              {words !== null ? <span className="w-sch-muted">{words}</span> : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** `git fetch` failed in the repository of the run, or in this one of several. */
function Offline() {
  return (
    <span className="w-sch-muted" data-testid="run-offline" title="git fetch failed: the run started from the local branch, not from origin">
      offline
    </span>
  )
}

/** What a run over several repositories has in one of them; `ended`: before that every worktree is there, and nothing is kept yet. */
function RepositoryLine({ at, ended }: { at: RunRepositoryLine; ended: boolean }) {
  return (
    <li className="w-sch-run__links" data-testid="run-repository">
      <code className="w-sch-run__branch">{at.repository}</code>
      {at.pr !== null ? <PrLink url={at.pr} /> : null}
      {at.offline === true ? <Offline /> : null}
      {ended ? <span className="w-sch-muted">{repositoryWords(at)}</span> : null}
    </li>
  )
}

interface RunLineProps extends ScheduleHistoryProps {
  run: ScheduledRun
  /** The Project the run went in; its Schedule may have another one now. */
  projectId: string
  /** Whether that Project is in the list of Projects. */
  projectKnown: boolean
}

function RunLine({ run, projectId, projectKnown, schedule, timeZone, onRemoveWorktree }: RunLineProps) {
  const rule = schedule.rule.timeZone
  const session = sessionOf(run, projectId, projectKnown)
  const { pr, repositories } = run
  const kept = run.worktree !== null && run.outcome !== null
  return (
    <li className="w-sch-run">
      <p className="w-sch-run__head">
        <span data-testid="run-planned">{dateWords(run.plannedAt, { rule, machine: timeZone })}</span>
        <span className="w-sch-muted" data-testid="run-kind">
          {kindWords(run, rule)}
        </span>
        {run.startedAt !== null && run.endedAt !== null ? (
          <span className="w-sch-muted" data-testid="run-duration">
            {runDuration(run.endedAt - run.startedAt)}
          </span>
        ) : null}
      </p>
      <p className="w-sch-run__outcome" data-testid="run-outcome">
        {outcomeWords(run.outcome)}
      </p>
      {run.skillsMissing !== undefined ? (
        <p className="w-sch-muted" data-testid="run-skills-missing">
          {`Without the project's skills: ${run.skillsMissing}`}
        </p>
      ) : null}
      {run.reviews !== undefined && run.reviews.length > 0 ? <RunReviews reviews={run.reviews} running={run.outcome === null} projectId={projectId} projectKnown={projectKnown} /> : null}
      <div className="w-sch-run__links">
        {session === 'missing' || session === 'none' ? (
          <span className="w-sch-muted" data-testid="run-no-session">
            {session === 'none' ? 'No Session was started' : 'Session not found'}
          </span>
        ) : session !== null ? (
          <Button variant="link" onClick={() => openRunSession(session)}>
            Open Session
          </Button>
        ) : null}
        {run.branch !== null ? (
          <code className="w-sch-run__branch" data-testid="run-branch">
            {run.branch}
          </code>
        ) : null}
        {/* Of several repositories, the lines below say it of each. */}
        {pr !== null && repositories === undefined ? <PrLink url={pr} /> : null}
        {run.offline === true && repositories === undefined ? <Offline /> : null}
        {kept && repositories === undefined ? (
          <span className="w-sch-muted" data-testid="run-worktree">
            worktree kept
          </span>
        ) : null}
        {kept && repositories?.every((at) => at.worktree === null) === true ? (
          <span className="w-sch-muted" data-testid="run-files">
            files kept in its folder
          </span>
        ) : null}
        {kept && onRemoveWorktree !== undefined ? (
          <Button variant="link" onClick={() => onRemoveWorktree(run)}>
            Remove worktree
          </Button>
        ) : null}
      </div>
      {repositories !== undefined ? (
        <ul className="w-sch-run__repositories" aria-label="Repositories of the run">
          {repositories.map((at) => (
            <RepositoryLine key={at.repository} at={at} ended={run.outcome !== null} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

/**
 * What goes with the folder of a run over several repositories (removeKeptRepositories, src/main/schedules/repositories.ts):
 * each worktree left in it, whatever lies beside them, and what in a worktree only its folder holds.
 */
function SeveralToRemove({ titleId, run, repositories }: { titleId: string; run: ScheduledRun; repositories: readonly RunRepositoryLine[] }): ReactNode {
  const left = repositories.filter(({ worktree }) => worktree !== null)
  return (
    <>
      <p id={titleId} className="w-sch-dialog__text">
        Remove the folder {run.worktree} of this run? All of it goes:
      </p>
      <ul className="w-sch-dialog__text w-sch-dialog__list">
        {left.map(({ repository, worktree }) => (
          <li key={repository}>
            the worktree of {repository}: {worktree}
          </li>
        ))}
        <li>{left.length === 0 ? 'the files the run left in it' : 'any other file the run left in the folder'}</li>
      </ul>
      {left.length === 0 ? null : (
        <p className="w-sch-dialog__text">
          Uncommitted changes in the worktrees are lost, and so are commits that no branch or tag holds
          {run.branch === null ? '.' : `; the branch ${run.branch} stays in a repository where it has commits.`}
        </p>
      )}
    </>
  )
}

/**
 * Asks before the worktree a run left goes (the spec: Remove worktree with a confirmation; the Amendment of ADR-0005): its
 * uncommitted changes go with it, a branch with commits stays. Of a run over several repositories it names everything that
 * goes (SeveralToRemove). Mounted while it is open, so a refusal shown before does not come back; the history reads again
 * on `schedules.changed`.
 */
export function RemoveWorktreeDialog({ schedule, run: asked, onClose }: { schedule: ScheduleView; run: ScheduledRun; onClose: () => void }) {
  const titleId = useId()
  const [run, setRun] = useState(asked)
  const [pending, setPending] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const close = (): void => {
    // Under way: closing would look like a Cancel.
    if (!pending) onClose()
  }
  const remove = async (): Promise<void> => {
    if (pending) return
    setPending(true)
    setRefused(null)
    const result = await invoke('schedules.removeWorktree', { id: schedule.id, run: run.id })
    setPending(false)
    if (!result.ok) {
      setRefused(reasonOf('schedules.removeWorktree', result.error))
      // One of several that refuses does not keep the others: the dialog names what is left.
      const now = run.repositories === undefined ? null : await invoke('schedules.history', { id: schedule.id })
      const after = now?.ok === true ? now.value.runs.find(({ id }) => id === run.id) : undefined
      if (after !== undefined && after.worktree !== null) setRun(after)
      return
    }
    await readSchedules()
    onClose()
  }
  return (
    <Dialog open onClose={close} labelledBy={titleId} className="w-sch-dialog" initialFocus={(dialog) => dialog.querySelector('button')}>
      {run.repositories !== undefined ? (
        <SeveralToRemove titleId={titleId} run={run} repositories={run.repositories} />
      ) : (
        <p id={titleId} className="w-sch-dialog__text">
          Remove the worktree {run.worktree}? Its uncommitted changes are lost{run.branch === null ? '.' : `; the branch ${run.branch} stays if it has commits.`}
        </p>
      )}
      {refused !== null ? (
        <p className="w-sch-error" role="alert">
          {refused}
        </p>
      ) : null}
      <div className="w-sch-dialog__buttons">
        <Button aria-disabled={pending} onClick={close}>
          Cancel
        </Button>
        <Button variant="danger" aria-disabled={pending} onClick={() => void remove()}>
          Remove
        </Button>
      </div>
    </Dialog>
  )
}
