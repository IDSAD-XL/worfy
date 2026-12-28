// The card of a Schedule (worfy-schedules ticket 07): what it starts and when, its state and its last run, the buttons,
// and under them its history. A button asks main and changes nothing by itself: the card follows the list. Delete asks
// the person first (owner's decision Q9). Run now (ticket 08) starts a run at once; it is inactive while a run of the
// Schedule goes on (its newest line has no outcome yet) and for a Schedule that is not Active. In a window on a Linked
// machine the Schedules are that Machine's, and only Pause goes there: the other calls are `local`
// (src/shared/ipc/schedules.ts), so they have no button here.
import { useId, useRef, useState, type FocusEvent } from 'react'
import type { ScheduleView } from '../../shared/ipc/schedules'
import { describeRule } from '../../shared/schedules/recurrence'
import type { ScheduledRun, ScheduleState } from '../../shared/schedules/schedule'
import { vendorLabel } from '../../shared/vendors/vendor'
import { invoke, windowMachine } from '../ipc'
import { useLinked } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { Chip, type Status } from '../theme/Chip'
import { Dialog } from '../theme/kit/Dialog'
import { leaveAsked } from './open'
import { ScheduleHistory } from './ScheduleHistory'
import { readSchedules, reasonOf } from './useSchedules'
import { lastRunWords, nextWords } from './words'

const CHIP: Record<ScheduleState, Status> = { Active: 'ready', Paused: 'stopped', 'Needs Accept': 'blocked', Finished: 'done' }

/**
 * A question to main by a button: one at a time, and its refusal until the next one. Done once a list asked for after the
 * change is there: till then the card still shows the state before it.
 */
function useAsk() {
  const [pending, setPending] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const ask = async (channel: 'schedules.pause' | 'schedules.resume' | 'schedules.delete' | 'schedules.runNow', id: string): Promise<boolean> => {
    setPending(true)
    setRefused(null)
    const result = await invoke(channel, { id })
    if (result.ok) await readSchedules()
    else setRefused(reasonOf(channel, result.error))
    setPending(false)
    return result.ok
  }
  return { pending, refused, ask }
}

/**
 * Whether the window may pause: on this Machine always, on a Linked machine with full access only (owner's decision Q3 of
 * the spec; ADR-0066). Until main has said which access it is, the window may not.
 */
function useMayPause(): boolean {
  const machine = windowMachine()
  const linked = useLinked()
  const access = linked?.machines.find(({ id }) => id === machine)
  return machine === null || (access?.sharing === 'yes' && !access.readOnly)
}

export interface ScheduleCardProps {
  schedule: ScheduleView
  /** The time zone of the Machine it runs on. */
  timeZone: string
  /** The name of its Project; undefined when the Project is not in the list. */
  projectName: string | undefined
  /** Opens the editor; without it there is neither Edit nor Review and Accept. */
  onEdit?: ((schedule: ScheduleView) => void) | undefined
  onRemoveWorktree?: ((schedule: ScheduleView, run: ScheduledRun) => void) | undefined
  /** The view was opened on it (open.ts): the card has an outline while it holds the focus that came with that. */
  asked?: boolean
  /** The person deletes it: called before main is asked. */
  onDelete: (id: string) => void
}

export function ScheduleCard({ schedule, asked = false, timeZone, projectName, onEdit, onRemoveWorktree, onDelete }: ScheduleCardProps) {
  const { id, name, state, paused } = schedule
  const here = windowMachine() === null
  const mayPause = useMayPause()
  const { pending, refused, ask } = useAsk()
  const runNow = useAsk()
  const mayRunNow = state === 'Active' && schedule.lastRun?.outcome !== null && !runNow.pending
  const [historyOpen, setHistoryOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const historyId = useId()
  const card = useRef<HTMLElement>(null)
  // One element that is Pause or Resume: the focus stays on it when the state changes.
  const toggle = state === 'Active' ? (mayPause ? 'Pause' : null) : here && paused !== null && state !== 'Finished' ? 'Resume' : null
  const press = async (button: HTMLElement): Promise<void> => {
    const done = await ask(toggle === 'Pause' ? 'schedules.pause' : 'schedules.resume', id)
    // On a Linked machine the paused card has no Resume: the focus goes from the button to the card.
    if (done && !here && [button, document.body].includes(document.activeElement as HTMLElement)) card.current?.focus()
  }
  const onBlur = (event: FocusEvent): void => {
    // When the whole window loses the focus, the card stays the focused element of the page and gets the focus back with it.
    if (event.target === card.current && document.activeElement !== card.current) leaveAsked(id)
  }
  return (
    <article ref={card} className="w-sch-card" aria-label={name} data-schedule={id} data-asked={asked ? 'true' : undefined} tabIndex={-1} onBlur={onBlur}>
      <div className="w-sch-card__head">
        <h3 className="w-sch-card__name">{name}</h3>
        <Chip variant={CHIP[state]} label={state} data-testid="schedule-state" />
      </div>
      <p className="w-sch-muted">
        <span data-testid="schedule-project">{projectName ?? 'Project not found'}</span>
        {' · '}
        <span data-testid="schedule-model">
          {vendorLabel(schedule.vendor)} · {schedule.model}
        </span>
      </p>
      <p className="w-sch-card__line" data-testid="schedule-rule">
        {describeRule(schedule.rule)}
      </p>
      <p className="w-sch-card__line" data-testid="schedule-next">
        {nextWords(schedule, timeZone)}
      </p>
      <p className="w-sch-muted" data-testid="schedule-last">
        {lastRunWords(schedule, timeZone)}
      </p>
      {(refused ?? runNow.refused) !== null ? (
        <p className="w-sch-error" role="alert">
          {refused ?? runNow.refused}
        </p>
      ) : null}
      <div className="w-sch-card__buttons">
        {here ? (
          <Button aria-disabled={!mayRunNow} onClick={() => void runNow.ask('schedules.runNow', id)}>
            Run now
          </Button>
        ) : null}
        {toggle !== null ? (
          <Button
            aria-disabled={pending}
            onClick={({ detail, currentTarget }) => {
              // The second click of a double click may find the button renamed: it is meant for neither.
              if (detail < 2) void press(currentTarget)
            }}
          >
            {toggle}
          </Button>
        ) : null}
        {here && onEdit !== undefined ? <Button onClick={() => onEdit(schedule)}>{state === 'Needs Accept' ? 'Review and Accept' : 'Edit'}</Button> : null}
        <Button aria-expanded={historyOpen} aria-controls={historyOpen ? historyId : undefined} onClick={() => setHistoryOpen(!historyOpen)}>
          History
        </Button>
        {here ? (
          <Button variant="danger" quiet onClick={() => setDeleting(true)}>
            Delete
          </Button>
        ) : null}
      </div>
      {historyOpen ? (
        <div id={historyId}>
          <ScheduleHistory
            schedule={schedule}
            timeZone={timeZone}
            onRemoveWorktree={here && onRemoveWorktree !== undefined ? (run) => onRemoveWorktree(schedule, run) : undefined}
          />
        </div>
      ) : null}
      {deleting ? <DeleteDialog schedule={schedule} onDelete={onDelete} onClose={() => setDeleting(false)} /> : null}
    </article>
  )
}

/**
 * Asks before a Schedule goes; mounted while it is open, so a refusal shown before does not come back. The card of a
 * deletion the Assistant proposed asks the same (worfy-schedules ticket 09; Q9): `onDeleted` after main deleted it.
 */
export function DeleteDialog({ schedule, onDelete, onClose, onDeleted }: { schedule: ScheduleView; onDelete: ScheduleCardProps['onDelete']; onClose: () => void; onDeleted?: () => void }) {
  const titleId = useId()
  const { pending, refused, ask } = useAsk()
  const close = (): void => {
    // Under way: closing would look like a Cancel.
    if (!pending) onClose()
  }
  const remove = async (): Promise<void> => {
    onDelete(schedule.id)
    if (!(await ask('schedules.delete', schedule.id))) return
    onDeleted?.()
    onClose()
  }
  return (
    <Dialog open onClose={close} labelledBy={titleId} className="w-sch-dialog" initialFocus={(dialog) => dialog.querySelector('button')}>
      <p id={titleId} className="w-sch-dialog__text">
        Delete schedule "{schedule.name}"? Its history goes too; worktrees and branches stay.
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
          Delete
        </Button>
      </div>
    </Dialog>
  )
}
