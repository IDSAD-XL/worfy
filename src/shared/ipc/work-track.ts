// The `workTrack` domain (worfy-work-track ticket 08): the Work track of a Project over a period — every
// fact of the Run journals, the Wave markers, the transcripts, GitHub, the gate logs and the git log of the
// Ticket files, with the Sessions, the no-data gaps and the summary — computed in main each time it is read
// (src/main/work-track/service.ts); nothing is stored (ADR-0092). Handled in src/main/ipc/work-track.ts.
// `project` and `read`: a window on a Linked machine reads the Work track of the Machine the Project is on.
//
// The answer is the model's input (src/shared/work-track/facts.ts) and its summary; the lanes are the
// model's pure step over that input (lanesBySession, lanesByEpic, offLaneSpans of
// src/shared/work-track/lanes.ts), which the screen runs itself: which Sessions have their Subagents
// unfolded is the screen's state.
//
// The slow sources — the transcripts (a month is ~12 s on a first read) and GitHub — are read in the
// background: `read` answers with what the other sources gave and names the ones still being read in
// `loading`; `read` with `wait` answers once every source is in. The screen shows the first answer at
// once, then asks again with `wait`.
//
// Live (worfy-agent-turn ticket 09): `watch` answers like `read` and, for a Day or a Week that holds now, has main
// follow the period for the calling window and push each recomputed view that changed as `workTrack.changed` — at most
// once in 5 s, on a signal of the transcript index, of a Run journal or of a journal of Session states (ticket 10: the
// waits for a person and the errors on the Sessions' lanes), GitHub once a minute, the Ticket status on a
// change of a Ticket file at most once a minute. A Month and a past period are not followed (`live: false`). A window
// follows one period of a Project: `watch` of another period ends the one before; `unwatch` (the view closed) and the
// window going end it too.
import { z } from 'zod'
import { SPAN_OUTCOMES } from '../flight-recorder/facts'
import { pushClosedSchema } from '../push'
import { VENDOR_IDS } from '../vendors/vendor'
import { PERIOD_KINDS, WORK_FACT_KINDS, WORK_SOURCES } from '../work-track/facts'
import { eventChannel, invokeChannel } from './channels'

const projectId = z.string().min(1)
const iso = z.string().refine((text) => !Number.isNaN(Date.parse(text)), 'not a time')
const ms = z.number()
const count = z.number().int().nonnegative()
const source = z.enum(WORK_SOURCES)

/** The sources read in the background, as `loading` names them. */
export const WORK_TRACK_SLOW_SOURCES = ['transcripts', 'github'] as const
export type WorkTrackSlowSource = (typeof WORK_TRACK_SLOW_SOURCES)[number]

/**
 * Period of src/shared/work-track/facts.ts. `timeZone` is any string: one this build does not know is read as none, and
 * a build older than the field leaves it out of what it reads and answers.
 */
export const workPeriodSchema = z.object({ kind: z.enum(PERIOD_KINDS), start: iso, timeZone: z.string().optional() })

/** WorkFact of src/shared/work-track/facts.ts. */
export const workFactSchema = z.object({
  id: z.string(),
  kind: z.enum(WORK_FACT_KINDS),
  start: iso,
  end: iso.nullable(),
  outcome: z.enum(SPAN_OUTCOMES).nullable(),
  session: z.string().nullable(),
  parent: z.string().optional(),
  epic: z.string().optional(),
  ticket: z.string().optional(),
  pr: z.number().int().optional(),
  source,
  title: z.string(),
})

/** SessionInfo of src/shared/work-track/facts.ts. */
export const workSessionSchema = z.object({
  id: z.string(),
  name: z.string(),
  vendor: z.enum(VENDOR_IDS),
  hidden: z.boolean(),
  archived: z.boolean(),
})

/** SourceGap of src/shared/work-track/facts.ts. */
export const sourceGapSchema = z.object({
  source,
  start: iso,
  end: iso,
  why: z.string(),
  session: z.string().optional(),
})

/** WorkSummary of src/shared/work-track/summary.ts. */
export const workSummarySchema = z.object({
  workMs: ms,
  byEpic: z.array(z.object({ epic: z.string(), ms })),
  prsMerged: count,
  runs: count,
  // `why` is readonly in GapSummary.
  gaps: z.array(z.object({ source, start: ms, end: ms, why: z.array(z.string()).readonly() })),
  gapCount: count,
  days: z.array(z.object({ start: ms, workMs: ms, prsMerged: count })),
})

export const workTrackViewSchema = z.object({
  projectId,
  // The model's input (WorkTrackInput): the screen hands these five to lanes.ts and summary.ts as they are.
  period: workPeriodSchema,
  now: iso,
  facts: z.array(workFactSchema),
  sessions: z.array(workSessionSchema),
  gaps: z.array(sourceGapSchema),
  summary: workSummarySchema,
  /** The sources still being read: their facts and gaps are not in this answer yet. */
  loading: z.array(z.enum(WORK_TRACK_SLOW_SOURCES)),
})
export type WorkTrackView = z.infer<typeof workTrackViewSchema>

/**
 * The Work track of the Project over the period, computed now. Without `wait` it answers without the
 * sources still being read (`loading`); with `wait`, once they are in.
 */
export const workTrackRead = invokeChannel('workTrack.read', z.object({ projectId, period: workPeriodSchema, wait: z.boolean().optional() }), workTrackViewSchema, 'project', 'read')

/** What `watch` answers: the view as `read` without `wait` gives it, and whether main follows its period now. */
export const workTrackWatchSchema = z.object({ view: workTrackViewSchema, live: z.boolean() })
export type WorkTrackWatch = z.infer<typeof workTrackWatchSchema>

/**
 * The Work track of the Project over the period, and from now on its recomputed view as `workTrack.changed` while the
 * period holds now and is a Day or a Week, until `unwatch`, a `watch` of another period or the window going.
 */
export const workTrackWatch = invokeChannel('workTrack.watch', z.object({ projectId, period: workPeriodSchema }), workTrackWatchSchema, 'project', 'read')

/** Ends the following of the Project's period for the calling window; `closed` is false when it followed none. */
export const workTrackUnwatch = invokeChannel('workTrack.unwatch', z.object({ projectId }), pushClosedSchema, 'project', 'read')

/** A recomputed view of a followed period that differs from the one sent before; `projectId` and `period` name it. */
export const workTrackChanged = eventChannel('workTrack.changed', workTrackViewSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'workTrack.read': typeof workTrackRead
    'workTrack.watch': typeof workTrackWatch
    'workTrack.unwatch': typeof workTrackUnwatch
    'workTrack.changed': typeof workTrackChanged
  }
}
