// Handlers of the `schedules` domain (src/shared/ipc/schedules.ts; worfy-schedules ticket 03) over the store of
// src/main/schedules/store.ts. Run now goes to the scheduler of the app, and «Next runs:» of the editor is counted here by
// main's clock (worfy-schedules ticket 08). Where a run of a Project would work is the runs' own look (worfy-polish ticket 343).
//
// A Linked machine (its calls pass only `schedules.list`, `schedules.history` and, with full access, `schedules.pause`:
// src/main/link/ipc-adapter.ts) sees the Schedules of the Projects it sees: those of the list that are not kept on this
// Machine only (`localOnly`, as in `projects.list`). Any other Schedule does not exist for it. The link's own filter
// reads the Project a call names, and these calls name a Schedule, so the filter is here. What a Schedule or a line of its
// history quotes goes there masked (worfy-polish ticket 290): the prompt, why a run failed, was skipped or waits, and why
// it went without the Project's skills.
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
  schedulesPlace,
  schedulesRemoveWorktree,
  schedulesResume,
  schedulesRunNow,
  schedulesUpdate,
  type ScheduleView,
} from '../../shared/ipc/schedules'
import type { SchedulePlace } from '../../shared/schedules/acceptance'
import { nextOccurrences, parseRule } from '../../shared/schedules/recurrence'
import { pausedFrom, projectOfRun, SCHEDULE_PROMPT_MAX, SCHEDULE_REASON_MAX, type Schedule, type ScheduledRun } from '../../shared/schedules/schedule'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, maskedQuote, type LinkedText, type MaskedSessions, type TextOwner } from '../agent/client-events'
import { cutMasked } from '../agent/session/masking'
import { toEveryWindow } from '../broadcast'
import { appNow } from '../clock'
import { isRemoteCall } from '../link/caller'
import { LinkSender } from '../link/ipc-adapter'
import { appLinkService } from '../link/service'
import { projectStore } from '../projects/store'
import { scheduleStore, type ScheduleStore } from '../schedules/store'
import { defineHandler, emit, type HandlerModule } from './index'

type TextsOf = (owner: TextOwner) => LinkedText

export interface SchedulesDeps {
  store: () => ScheduleStore
  /** The Projects of this Machine; `localOnly` — never seen by a Linked machine. */
  projects: () => readonly { readonly id: string; readonly path: string; readonly localOnly?: true }[]
  /** The live Sessions, whose Masking a Linked machine's answer goes through. */
  sessions: () => MaskedSessions
  /** The name of the Linked machine with this id. */
  machineName: (machineId: string) => string | undefined
  /** Run now through the scheduler of the app (runScheduleNow, src/main/schedules/app.ts; ticket 08). */
  runNow: (scheduleId: string) => Promise<void>
  /** Remove worktree of a run's line (removeScheduleWorktree, src/main/schedules/app.ts; worfy-polish 218). */
  removeWorktree: (scheduleId: string, runId: string) => Promise<void>
  /** Where a run of the Project would work (scheduleProject, src/main/schedules/app.ts; worfy-polish 343). */
  place: (projectId: string) => Promise<SchedulePlace>
  /** main's clock (appNow), which «Next runs:» counts from. */
  now: () => number
}

/** The handlers over a store; tests pass their own. */
export function schedulesHandlers(deps: SchedulesDeps): HandlerModule {
  const { store } = deps

  /** Whether the caller sees a Project: a Linked machine sees none that is kept on this Machine only or that worfy no longer has. */
  const projectsSeenBy = (event: { readonly sender?: unknown }): ((projectId: string) => boolean) => {
    if (!isRemoteCall(event)) return () => true
    const seen = new Set(deps.projects().flatMap(({ id, localOnly }) => (localOnly === true ? [] : [id])))
    return (projectId) => seen.has(projectId)
  }

  /** The Schedules the caller sees. */
  const seenBy = (event: { readonly sender?: unknown }): Schedule[] => {
    const sees = projectsSeenBy(event)
    return store().list().filter(({ projectId }) => sees(projectId))
  }

  /** The runs of a Schedule in the Projects the caller sees, newest first: a run may have gone in another than its Schedule has now. */
  const runsSeenBy = (event: { readonly sender?: unknown }, schedule: Schedule): ScheduledRun[] => {
    const sees = projectsSeenBy(event)
    return store().history(schedule.id).filter((run) => sees(projectOfRun(schedule, run)))
  }

  const refuseUnseen = (event: { readonly sender?: unknown }, id: string): void => {
    if (!seenBy(event).some((schedule) => schedule.id === id)) throw new Error(`No schedule with id ${id}`)
  }

  const refuseUnknownProject = (projectId: string | undefined): void => {
    if (projectId !== undefined && !deps.projects().some(({ id }) => id === projectId)) throw new Error('Project not found')
  }

  /** The newest line of the history; a history that cannot be opened does not keep the list from the window. */
  const lastRunOf = (event: { readonly sender?: unknown }, schedule: Schedule): ScheduledRun | null => {
    try {
      return runsSeenBy(event, schedule)[0] ?? null
    } catch (error) {
      console.error(`[schedules] the history of ${schedule.id} could not be read`, error)
      return null
    }
  }

  /** `text` masked, then cut again to the `max` its schema takes: a name may be longer than the value it hides. */
  const masked = (textsOf: TextsOf, owner: TextOwner, text: string, max: number): string => cutMasked(textsOf(owner)((mask) => maskedQuote(mask, text)), max)

  /** `run` with its texts masked: by the table of its Session, else by the detectors of the Project at `cwd`. */
  const runForLinked = (textsOf: TextsOf, cwd: string | null, run: ScheduledRun): ScheduledRun => {
    if (run.closing !== undefined) {
      // How a run that still closes ended is main's own record: the Linked machine reads it, masked, as the outcome.
      const shown = { ...run }
      delete shown.closing
      return runForLinked(textsOf, cwd, shown)
    }
    const text = (words: string): string => masked(textsOf, { id: run.sessionId, cwd }, words, SCHEDULE_REASON_MAX)
    const shown = { ...run, ...(run.skillsMissing === undefined ? {} : { skillsMissing: text(run.skillsMissing) }) }
    const { outcome } = run
    if (outcome?.kind === 'needs-you' || outcome?.kind === 'error') return { ...shown, outcome: { ...outcome, reason: text(outcome.reason) } }
    if (outcome?.kind === 'skipped' && outcome.detail !== undefined) return { ...shown, outcome: { ...outcome, detail: text(outcome.detail) } }
    return shown
  }

  const pathOf = (projectId: string): string | null => deps.projects().find(({ id }) => id === projectId)?.path ?? null

  const viewForLinked = (textsOf: TextsOf, view: ScheduleView): ScheduleView => {
    const cwd = pathOf(view.projectId)
    return { ...view, prompt: masked(textsOf, { id: null, cwd }, view.prompt, SCHEDULE_PROMPT_MAX), lastRun: view.lastRun === null ? null : runForLinked(textsOf, pathOf(projectOfRun(view, view.lastRun)), view.lastRun) }
  }

  const viewOf = (event: { readonly sender?: unknown }, schedule: Schedule): ScheduleView => ({
    ...schedule,
    state: store().stateOf(schedule),
    acceptedAt: schedule.consent?.acceptedAt ?? null,
    next: store().nextOf(schedule),
    lastRun: lastRunOf(event, schedule),
  })

  return [
    defineHandler(schedulesList, (_input, { event }) => {
      const views = seenBy(event).map((schedule) => viewOf(event, schedule))
      const schedules = isRemoteCall(event) ? linkedAnswer(deps.sessions(), (textsOf) => views.map((view) => viewForLinked(textsOf, view))) : views
      return { schedules, timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone }
    }),

    defineHandler(schedulesHistory, ({ id }, { event }) => {
      refuseUnseen(event, id)
      const schedule = store().get(id)
      const runs = runsSeenBy(event, schedule)
      if (!isRemoteCall(event)) return { runs }
      return { runs: linkedAnswer(deps.sessions(), (textsOf) => runs.map((run) => runForLinked(textsOf, pathOf(projectOfRun(schedule, run)), run))) }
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

    defineHandler(schedulesPlace, async ({ projectId }) => {
      refuseUnknownProject(projectId)
      const place = await deps.place(projectId)
      return place.ok ? { ok: true as const, repositories: [...place.repositories], ...(place.skills === undefined ? {} : { skills: [...place.skills] }) } : place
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
  sessions: sharedRegistry,
  machineName: (machineId) => appLinkService()?.linkedMachines().find(({ id }) => id === machineId)?.name,
  // Loaded at the first Run now: the scheduler's module brings the Sessions and the notifications with it.
  runNow: async (scheduleId) => (await import('../schedules/app')).runScheduleNow(scheduleId),
  removeWorktree: async (scheduleId, runId) => (await import('../schedules/app')).removeScheduleWorktree(scheduleId, runId),
  place: async (projectId) => (await import('../schedules/app')).placeOfProject(projectId),
  now: appNow,
})
