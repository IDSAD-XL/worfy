// The Schedules view (worfy-schedules ticket 07): every Schedule of the window's Machine by Project, the open one first,
// each with its history (ScheduleCard.tsx). What other tickets own comes as a callback and has no button without it: the
// editor of Edit, Review and Accept and New schedule (ticket 08), the removal of a worktree a run left (ticket 06). A window
// on a Linked machine shows that Machine's Schedules and changes none but by Pause (ticket 10, ScheduleCard.tsx).
import { useEffect, useRef } from 'react'
import type { ScheduleView } from '../../shared/ipc/schedules'
import type { ProjectsState } from '../../shared/ipc/projects'
import type { ScheduledRun } from '../../shared/schedules/schedule'
import { windowMachine } from '../ipc'
import { useMachineName } from '../machines/useMachines'
import { readProjectsAgain, useProjects, useProjectsFailure } from '../projects/useProjects'
import { useNavigation } from '../session/navigation'
import { Button } from '../theme/Button'
import { LoadFailed, SkeletonRows } from '../theme/kit/Skeleton'
import { leaveAsked, useAskedSchedule } from './open'
import { ScheduleCard } from './ScheduleCard'
import './schedules.css'
import { readSchedulesAgain, useSchedules } from './useSchedules'

export interface SchedulesViewProps {
  onNew?: (() => void) | undefined
  onEdit?: ((schedule: ScheduleView) => void) | undefined
  onRemoveWorktree?: ((schedule: ScheduleView, run: ScheduledRun) => void) | undefined
}

interface ProjectSchedules {
  key: string
  /** Undefined for the Schedules whose Project is not in the list. */
  name: string | undefined
  schedules: ScheduleView[]
}

/** By Project: the open one, the others in their order, and last those whose Project is gone. */
function byProject(schedules: readonly ScheduleView[], { projects, activeId }: ProjectsState): ProjectSchedules[] {
  const open = projects.filter(({ id }) => id === activeId)
  const groups: ProjectSchedules[] = [...open, ...projects.filter(({ id }) => id !== activeId)].map(({ id, name }) => ({
    key: id,
    name,
    schedules: schedules.filter(({ projectId }) => projectId === id),
  }))
  groups.push({ key: '', name: undefined, schedules: schedules.filter(({ projectId }) => projects.every(({ id }) => id !== projectId)) })
  return groups.filter((group) => group.schedules.length > 0)
}

export function SchedulesView({ onNew, onEdit, onRemoveWorktree }: SchedulesViewProps) {
  const { schedules, timeZone, error } = useSchedules()
  const projects = useProjects()
  const unread = useProjectsFailure()
  const machine = windowMachine()
  const machineName = useMachineName(machine)
  const read = schedules !== null && timeZone !== null && projects !== undefined
  const view = useRef<HTMLDivElement>(null)
  // The card the person deletes, and what stands after it: the focus goes there when the card takes it away.
  const deleted = useRef<{ id: string; next: HTMLElement | null | undefined } | null>(null)
  useEffect(() => {
    if (deleted.current === null || schedules?.some(({ id }) => id === deleted.current?.id) !== false) return
    if (document.activeElement === document.body) deleted.current.next?.focus()
    deleted.current = null
  }, [schedules])
  // The Schedule the view was opened on (open.ts). A view that is not on screen can neither scroll nor take the focus.
  const asked = useAskedSchedule()
  const shown = useNavigation((navigation) => navigation.view === 'schedules')
  useEffect(() => {
    if (!shown) leaveAsked()
    if (!asked.waits || !shown || !read) return
    const card = [...(view.current?.querySelectorAll<HTMLElement>('.w-sch-card') ?? [])].find((each) => each.dataset.schedule === asked.id)
    card?.scrollIntoView?.({ block: 'nearest' })
    card?.focus({ preventScroll: true })
    useAskedSchedule.setState({ waits: false })
  }, [asked, shown, read])
  const onDelete = (id: string): void => {
    const stops = [...(view.current?.querySelectorAll<HTMLElement>('.w-sch-card') ?? [])]
    deleted.current = { id, next: stops[stops.findIndex((card) => card.dataset.schedule === id) + 1] ?? view.current?.querySelector('h1') }
  }
  return (
    <div className="w-sch" ref={view}>
      <header className="w-sch__head">
        <div>
          <h1 className="w-sch__heading" tabIndex={-1}>Schedules</h1>
          <p className="w-sch-muted">
            {machine === null
              ? 'Schedules run only on this machine while worfy is open and the machine is awake.'
              : `Schedules run only on ${machineName ?? 'the Linked machine'} while worfy is open there and that machine is awake.`}
          </p>
        </div>
        {onNew !== undefined && machine === null ? (
          <Button variant="primary" onClick={onNew}>
            New schedule
          </Button>
        ) : null}
      </header>
      {error !== null && schedules !== null ? (
        <p className="w-sch-error" role="alert">
          {error}
        </p>
      ) : null}
      {error !== null && schedules === null ? <LoadFailed text="The Schedules were not read" reason={error} onRetry={readSchedulesAgain} /> : null}
      {/* The Schedules stand under the names of their Projects. */}
      {unread !== undefined ? <LoadFailed text="The Projects could not be read" reason={unread} onRetry={readProjectsAgain} /> : null}
      {!read && unread === undefined && (error === null || schedules !== null) ? <SkeletonRows what="the Schedules" testId="schedules-reading" count={3} lines={[40, 66, 34]} row="w-sch-card" list="w-sch__project" /> : null}
      {read && schedules.length === 0 ? <p className="w-sch-muted">No Schedules yet</p> : null}
      {read
        ? byProject(schedules, projects).map((group) => (
            <section key={group.key} className="w-sch__project">
              <h2 className="w-sch__project-name">{group.name ?? 'Project not found'}</h2>
              {group.schedules.map((schedule) => (
                <ScheduleCard key={schedule.id} schedule={schedule} asked={schedule.id === asked.id} timeZone={timeZone} projectName={group.name} onEdit={onEdit} onRemoveWorktree={onRemoveWorktree} onDelete={onDelete} />
              ))}
            </section>
          ))
        : null}
    </div>
  )
}
