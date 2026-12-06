// Handlers of the `schedules` domain (src/shared/ipc/schedules.ts; worfy-schedules ticket 03) over the store of
// src/main/schedules/store.ts. Run now goes to the scheduler of the app, and «Next runs:» of the editor is counted here by
// main's clock (worfy-schedules ticket 08).
//
// A Linked machine (its calls pass only `schedules.list`, `schedules.history` and, with full access, `schedules.pause`:
// src/main/link/ipc-adapter.ts) sees the Schedules of the Projects it sees: those of the list that are not kept on this
// Machine only (`localOnly`, as in `projects.list`). Any other Schedule does not exist for it. The link's own filter
// reads the Project a call names, and these calls name a Schedule, so the filter is here.
import {
  NEXT_RUNS,
  schedulesAccept,
  schedulesChanged,
  schedulesCreate,
  schedulesDelete,
  schedulesHistory,
  schedulesList,
  schedulesNextRuns,
  schedulesPause,
  schedulesRemoveWorktree,
  schedulesResume,
  schedulesRunNow,
  schedulesUpdate,
  type ScheduleView,
} from '../../shared/ipc/schedules'
import { nextOccurrences, parseRule } from '../../shared/schedules/recurrence'
import { pausedFrom, type Schedule, type ScheduledRun } from '../../shared/schedules/schedule'
import { toEveryWindow } from '../broadcast'
import { appNow } from '../clock'
import { isRemoteCall } from '../link/caller'
import { LinkSender } from '../link/ipc-adapter'
import { appLinkService } from '../link/service'
import { projectStore } from '../projects/store'
import { scheduleStore, type ScheduleStore } from '../schedules/store'
import { defineHandler, emit, type HandlerModule } from './index'

export interface SchedulesDeps {
  store: () => ScheduleStore
  /** The Projects of this Machine; `localOnly` — never seen by a Linked machine. */
  projects: () => readonly { readonly id: string; readonly localOnly?: true }[]
  /** The name of the Linked machine with this id. */
  machineName: (machineId: string) => string | undefined
  /** Run now through the scheduler of the app (runScheduleNow, src/main/schedules/app.ts; ticket 08). */
  runNow: (scheduleId: string) => Promise<void>
  /** Remove worktree of a run's line (removeScheduleWorktree, src/main/schedules/app.ts; worfy-polish 218). */
  removeWorktree: (scheduleId: string, runId: string) => Promise<void>
  /** main's clock (appNow), which «Next runs:» counts from. */
  now: () => number
}

/** The handlers over a store; tests pass their own. */
export function schedulesHandlers(deps: SchedulesDeps): HandlerModule {
  const { store } = deps

  /** The Schedules the caller sees. */
  const seenBy = (event: { readonly sender?: unknown }): Schedule[] => {
    const schedules = store().list()
    if (!isRemoteCall(event)) return schedules
    const seen = new Set(deps.projects().flatMap(({ id, localOnly }) => (localOnly === true ? [] : [id])))
    return schedules.filter(({ projectId }) => seen.has(projectId))
  }

  const refuseUnseen = (event: { readonly sender?: unknown }, id: string): void => {
    if (!seenBy(event).some((schedule) => schedule.id === id)) throw new Error(`No schedule with id ${id}`)
  }

  const refuseUnknownProject = (projectId: string | undefined): void => {
    if (projectId !== undefined && !deps.projects().some(({ id }) => id === projectId)) throw new Error('Project not found')
  }

  /** The newest line of the history; a history that cannot be opened does not keep the list from the window. */
  const lastRunOf = ({ id }: Schedule): ScheduledRun | null => {
    try {
      return store().history(id)[0] ?? null
    } catch (error) {
      console.error(`[schedules] the history of ${id} could not be read`, error)
      return null
    }
  }

  const viewOf = (schedule: Schedule): ScheduleView => ({
    ...schedule,
    state: store().stateOf(schedule),
    acceptedAt: schedule.consent?.acceptedAt ?? null,
    next: store().nextOf(schedule),
    lastRun: lastRunOf(schedule),
  })

  return [
    defineHandler(schedulesList, (_input, { event }) => ({ schedules: seenBy(event).map(viewOf), timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone })),

    defineHandler(schedulesHistory, ({ id }, { event }) => {
      refuseUnseen(event, id)
      return { runs: store().history(id) }
    }),

    defineHandler(schedulesPause, ({ id }, { event }) => {
      refuseUnseen(event, id)
      const sender: unknown = event.sender
      store().pause(id, isRemoteCall(event) ? pausedFrom(sender instanceof LinkSender ? deps.machineName(sender.machineId) : undefined) : { kind: 'user' })
      return {}
    }),

    defineHandler(schedulesCreate, ({ fields, from }) => {
      refuseUnknownProject(fields.projectId)
      return { id: store().create(fields, from).id }
    }),

    defineHandler(schedulesUpdate, ({ id, fields }) => {
      refuseUnknownProject(fields.projectId)
      store().update(id, fields)
      return {}
    }),

    defineHandler(schedulesAccept, ({ id, fields, from }) => {
      refuseUnknownProject(fields.projectId)
      store().accept(id, fields, from)
      return {}
    }),

    defineHandler(schedulesResume, ({ id }) => {
      store().resume(id)
      return {}
    }),

    defineHandler(schedulesDelete, ({ id }) => {
      store().remove(id)
      return {}
    }),

    defineHandler(schedulesRunNow, async ({ id }) => {
      store().get(id)
      await deps.runNow(id)
      return {}
    }),

    defineHandler(schedulesRemoveWorktree, async ({ id, run }) => {
      store().get(id)
      await deps.removeWorktree(id, run)
      return {}
    }),

    defineHandler(schedulesNextRuns, ({ rule }) => {
      const parsed = parseRule(rule)
      return parsed.ok ? { ok: true as const, dates: nextOccurrences(parsed.rule, deps.now(), NEXT_RUNS) } : parsed
    }),
  ] satisfies HandlerModule
}

/** Tells every window of a change in `store`; what to show they read again (`schedules.list`). */
export function announceSchedules(store: ScheduleStore): void {
  store.on('changed', (projectId) => toEveryWindow((client) => emit(client, schedulesChanged, { projectId })))
}

// Creating the store reads nothing; its files are read on each call.
announceSchedules(scheduleStore())

/** The handlers over the app's store; loading this module reads nothing. */
export default schedulesHandlers({
  store: scheduleStore,
  projects: () => projectStore().list(),
  machineName: (machineId) => appLinkService()?.linkedMachines().find(({ id }) => id === machineId)?.name,
  // Loaded at the first Run now: the scheduler's module brings the Sessions and the notifications with it.
  runNow: async (scheduleId) => (await import('../schedules/app')).runScheduleNow(scheduleId),
  removeWorktree: async (scheduleId, runId) => (await import('../schedules/app')).removeScheduleWorktree(scheduleId, runId),
  now: appNow,
})
