// The `schedules` domain (worfy-schedules ticket 03): the Schedules of this Machine and the history of their runs.
// Handled in src/main/ipc/schedules.ts over src/main/schedules/store.ts.
//
// A Linked machine reads the list and a history, and with full access pauses (owner's decisions Q17 of the grilling and
// Q3 of the spec; ADR-0066, point 3). Everything else is `local`: a Schedule is made, changed, accepted, resumed,
// deleted and run only on its own Machine.
import { z } from 'zod'
import { SKILL_NAME, SKILLS_MAX } from '../schedules/acceptance'
import { acceptedFromSchema, checkedRuleSchema, pauseReasonSchema, SCHEDULE_STATES, scheduledRunSchema, scheduleFieldsSchema, scheduleIdSchema } from '../schedules/schedule'
import { eventChannel, invokeChannel } from './channels'

/** A Schedule as the interface shows it: a card, and the fields of the editor. */
export const scheduleViewSchema = scheduleFieldsSchema.extend({
  // The store has checked the rule whole.
  rule: checkedRuleSchema,
  id: scheduleIdSchema,
  slug: z.string(),
  state: z.enum(SCHEDULE_STATES),
  /** Why it is paused; null when it is not. Kept while the state is Needs Accept or Finished. */
  paused: pauseReasonSchema.nullable(),
  acceptedAt: z.number().nullable(),
  /** The next date, ms; null when the Schedule is not Active. */
  next: z.number().nullable(),
  /** The newest line of the history. */
  lastRun: scheduledRunSchema.nullable(),
})
export type ScheduleView = z.output<typeof scheduleViewSchema>

const byId = z.object({ id: scheduleIdSchema })
const done = z.object({})

/** Every Schedule of the Machine, and its time zone; a Linked machine gets the Schedules of the Projects it sees. */
export const schedulesList = invokeChannel('schedules.list', z.void(), z.object({ schedules: z.array(scheduleViewSchema), timeZone: z.string().min(1) }), 'project', 'read')

/** The last 50 runs of a Schedule, newest first. */
export const schedulesHistory = invokeChannel('schedules.history', byId, z.object({ runs: z.array(scheduledRunSchema) }), 'project', 'read')

/** Pauses a Schedule: by you, or from the Linked machine that calls. */
export const schedulesPause = invokeChannel('schedules.pause', byId, done, 'project', 'write')

/**
 * Sent to every window after a change of a Schedule or of its history, with its Project: a Linked machine does not hear of
 * a Project kept on this Machine only, and reads the list again as `schedules.list` gives it.
 */
export const schedulesChanged = eventChannel('schedules.changed', z.object({ projectId: z.string().min(1) }), 'project', 'read')

/** Accept of a new Schedule: the fields as the person saw them. */
export const schedulesCreate = invokeChannel('schedules.create', z.object({ fields: scheduleFieldsSchema, from: acceptedFromSchema }), byId, 'local')

/** Save: fields changed without an Accept. Another text, Project, Vendor or model makes the Schedule Needs Accept. */
export const schedulesUpdate = invokeChannel('schedules.update', byId.extend({ fields: scheduleFieldsSchema.partial() }), done, 'local')

/** Accept of a Schedule that is there: the fields as the person saw them, which are what is written and consented to. */
export const schedulesAccept = invokeChannel('schedules.accept', byId.extend({ fields: scheduleFieldsSchema, from: acceptedFromSchema }), done, 'local')

export const schedulesResume = invokeChannel('schedules.resume', byId, done, 'local')

/** Deletes a Schedule and its history; worktrees and branches stay. Only on the person's click on Delete (Q9). */
export const schedulesDelete = invokeChannel('schedules.delete', byId, done, 'local')

/**
 * Starts a run now (worfy-schedules ticket 08): done once its Session started, or its line says why it did not (Limits,
 * consent). Refused for a Schedule that is not Active or whose run is under way.
 */
export const schedulesRunNow = invokeChannel('schedules.runNow', byId, done, 'local')

/**
 * Remove worktree of a history line (worfy-polish 218), after the person confirmed it: the worktree the run left goes
 * with its uncommitted changes, its branch only while it has no commit. Refused while the run goes on.
 */
export const schedulesRemoveWorktree = invokeChannel('schedules.removeWorktree', byId.extend({ run: z.string().min(1).max(100) }), done, 'local')

/** How many dates «Next runs:» of the editor shows. */
export const NEXT_RUNS = 3

/**
 * The next dates of a rule the editor holds, after now by main's clock (worfy-schedules ticket 08): main counts them, the
 * window only shows them. A rule main refuses gets the text the person reads under the field.
 */
export const schedulesNextRuns = invokeChannel(
  'schedules.nextRuns',
  z.object({ rule: z.unknown() }),
  z.union([z.object({ ok: z.literal(true), dates: z.array(z.number()).max(NEXT_RUNS) }), z.object({ ok: z.literal(false), error: z.string().min(1) })]),
  'local',
)

/**
 * Where a run of the Project would work, or why none can (worfy-polish ticket 343; SchedulePlace of
 * src/shared/schedules/acceptance.ts): main looks as a run does at its start, for the line «Runs in:» and the Accept. With
 * the Project's private skills, for the line of a prompt on Codex that calls one (worfy-polish ticket 369).
 */
export const schedulesPlace = invokeChannel(
  'schedules.place',
  z.object({ projectId: z.string().min(1) }),
  z.union([z.object({ ok: z.literal(true), repositories: z.array(z.string().min(1)), skills: z.array(z.string().regex(SKILL_NAME)).max(SKILLS_MAX).optional() }), z.object({ ok: z.literal(false), error: z.string().min(1) })]),
  'local',
)

declare module './channels' {
  interface IpcContract {
    'schedules.list': typeof schedulesList
    'schedules.history': typeof schedulesHistory
    'schedules.pause': typeof schedulesPause
    'schedules.changed': typeof schedulesChanged
    'schedules.create': typeof schedulesCreate
    'schedules.update': typeof schedulesUpdate
    'schedules.accept': typeof schedulesAccept
    'schedules.resume': typeof schedulesResume
    'schedules.delete': typeof schedulesDelete
    'schedules.runNow': typeof schedulesRunNow
    'schedules.removeWorktree': typeof schedulesRemoveWorktree
    'schedules.nextRuns': typeof schedulesNextRuns
    'schedules.place': typeof schedulesPlace
  }
}
