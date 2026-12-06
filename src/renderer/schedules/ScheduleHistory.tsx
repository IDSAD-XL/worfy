// The history under a Schedule's card (worfy-schedules ticket 07): the lines main keeps, newest first — the planned date,
// the kind, the outcome with its reason, how long it took, its Session, branch and PR, that it started offline, and that
// its worktree is kept. Remove worktree asks first (RemoveWorktreeDialog, worfy-polish 218).
import { useEffect, useId, useState } from 'react'
import type { ScheduleView } from '../../shared/ipc/schedules'
import type { ScheduledRun } from '../../shared/schedules/schedule'
import { sessionNodeId } from '../claude-home/session-nodes'
import { runDuration } from '../flight-recorder/stop-toast'
import { invoke } from '../ipc'
import type { OpenedSession } from '../session/navigation'
import { sessionNodeViewOf } from '../session/node-sessions'
import { openSessionInProject } from '../session/open-in-project'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { showToast } from '../toast/toasts'
import { readSchedules, reasonOf } from './useSchedules'
import { dateWords, kindWords, outcomeWords, prWords } from './words'

export interface ScheduleHistoryProps {
  /** A new object after each reading of the list: the history is then asked for again. */
  schedule: ScheduleView
  /** The time zone of the Machine it runs on. */
  timeZone: string
  /** Whether the Project of the Schedule is in the list of Projects. */
  projectKnown: boolean
  /** Removes the worktree a run left; without it there is no button. */
  onRemoveWorktree?: ((run: ScheduledRun) => void) | undefined
}

export function ScheduleHistory({ schedule, timeZone, projectKnown, onRemoveWorktree }: ScheduleHistoryProps) {
  const [runs, setRuns] = useState<readonly ScheduledRun[] | null>(null)
  const [error, setError] = useState<string | null>(null)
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
  }, [schedule])
  return (
    <div className="w-sch-history">
      {error !== null ? (
        <p className="w-sch-error" role="alert">
          {error}
        </p>
      ) : null}
      {runs?.length === 0 ? <p className="w-sch-muted">No runs yet</p> : null}
      {runs !== null && runs.length > 0 ? (
        <ul className="w-sch-runs" aria-label={`History of ${schedule.name}`}>
          {runs.map((run) => (
            <RunLine key={run.id} run={run} schedule={schedule} timeZone={timeZone} projectKnown={projectKnown} onRemoveWorktree={onRemoveWorktree} />
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/**
 * The Session of a run: live on its Node while the run goes on, else its transcript. `missing`: the run had one to have,
 * or has one no Project of the list holds; null: no Session is expected — a date without a run, or a run that starts now.
 */
function sessionOf(run: ScheduledRun, projectId: string, projectKnown: boolean): OpenedSession | 'missing' | null {
  if (run.startedAt === null) return null
  const running = run.outcome === null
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

interface RunLineProps extends ScheduleHistoryProps {
  run: ScheduledRun
}

function RunLine({ run, schedule, timeZone, projectKnown, onRemoveWorktree }: RunLineProps) {
  const rule = schedule.rule.timeZone
  const session = sessionOf(run, schedule.projectId, projectKnown)
  const { pr } = run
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
      <div className="w-sch-run__links">
        {session === 'missing' ? (
          <span className="w-sch-muted" data-testid="run-no-session">
            Session not found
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
        {pr !== null ? (
          <Button variant="link" onClick={() => openPr(pr)}>
            {prWords(pr)}
          </Button>
        ) : null}
        {run.offline === true ? (
          <span className="w-sch-muted" data-testid="run-offline" title="git fetch failed: the run started from the local default branch, not from origin">
            offline
          </span>
        ) : null}
        {kept ? (
          <span className="w-sch-muted" data-testid="run-worktree">
            worktree kept
          </span>
        ) : null}
        {kept && onRemoveWorktree !== undefined ? (
          <Button variant="link" onClick={() => onRemoveWorktree(run)}>
            Remove worktree
          </Button>
        ) : null}
      </div>
    </li>
  )
}

/**
 * Asks before the worktree a run left goes (the spec: Remove worktree with a confirmation; the Amendment of ADR-0005): its
 * uncommitted changes go with it, a branch with commits stays. Mounted while it is open, so a refusal shown before does
 * not come back; the history reads again on `schedules.changed`.
 */
export function RemoveWorktreeDialog({ schedule, run, onClose }: { schedule: ScheduleView; run: ScheduledRun; onClose: () => void }) {
  const titleId = useId()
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
    if (!result.ok) return setRefused(reasonOf('schedules.removeWorktree', result.error))
    await readSchedules()
    onClose()
  }
  return (
    <Dialog open onClose={close} labelledBy={titleId} className="w-sch-dialog" initialFocus={(dialog) => dialog.querySelector('button')}>
      <p id={titleId} className="w-sch-dialog__text">
        Remove the worktree {run.worktree}? Its uncommitted changes are lost{run.branch === null ? '.' : `; the branch ${run.branch} stays if it has commits.`}
      </p>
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
