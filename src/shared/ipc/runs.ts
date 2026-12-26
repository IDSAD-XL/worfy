// The `runs` domain (worfy-flight-recorder ticket 17): the Autopilot Runs of a Project and the timeline
// of one Run, computed in main from the Journal, the transcripts, GitHub and the gate logs
// (src/main/flight-recorder/service.ts) each time it is opened; nothing is stored (decision 01, Q4).
// Handled in src/main/ipc/runs.ts. Every channel is `project` and `read`: a window on a Linked machine
// reads the Runs on the Machine where they ran (decision 01, Q7); «Retry» only reads gh again.
// A live Run's changes come as `runs.patched` (what changed since the view the window has, worfy-perf ticket 10) to a
// window that asks for it; `runs.changed`, the whole view, is for a window of a worfy older than it, and for a change
// that is told over no earlier view.
import { z } from 'zod'
import { AUTO_APPROVAL_OUTCOMES } from '../agent/auto-approval'
import { epicNameSchema } from '../binding/resolve'
import { isRunId, RUN_STARTED_BY } from '../autopilot/journal'
import { RUN_MODES } from '../autopilot/run-mode'
import { AGENT_SUBKINDS, FACT_SOURCES, LOST_SOURCE_LABELS, ORCHESTRATOR_MARK_KINDS, SPAN_KINDS, SPAN_OUTCOMES, WAIT_CAUSES, WORK_KINDS } from '../flight-recorder/facts'
import { applyTimeline, diffTimeline, sameJson, type TimelinePatch } from '../flight-recorder/patch'
import { WORK_NOTE } from '../flight-recorder/summary'
import { eventChannel, invokeChannel } from './channels'

const projectId = z.string().min(1)
/** A run id of the Journal (`2026-10-17T22-29-32-707Z-58e783`): also the name of its file. */
export const runIdSchema = z.string().refine(isRunId, 'not a run id')

const outcome = z.enum(SPAN_OUTCOMES)
const source = z.enum(FACT_SOURCES)
const lostSource = z.enum(Object.keys(LOST_SOURCE_LABELS) as [keyof typeof LOST_SOURCE_LABELS, ...(keyof typeof LOST_SOURCE_LABELS)[]])
const time = z.number()
/** A share of the week, 0..1 (worfy-resource-planner ticket 07 rounds it to millionths in the Journal). */
const share = z.number().nonnegative()
const count = z.number().int().nonnegative()

/** A Run of the Project in the list: what its Journal says, without the timeline. */
export const runListItemSchema = z.object({
  run: runIdSchema,
  /** The Epic the Run began with. */
  epic: z.string(),
  /**
   * The Epics of a Run over a queue, in order, the first one `epic` (worfy-autopilot-queue ticket 18): the list
   * and its filter by Epic go by them. Absent — the one `epic`, as for every Run of one Epic.
   */
  epics: z.array(z.string()).optional(),
  startedAt: z.string(),
  /** `run-stopped`; null while the Run goes on, or when the Journal ends without it. */
  stoppedAt: z.string().nullable(),
  /** The stop reason of `run-stopped` (`blocked-tickets`, `user-stop`, …); null without one. */
  reason: z.string().nullable(),
  /** Whether Autopilot runs it now. */
  live: z.boolean(),
  /** The Tickets its Waves were sent with, `<epic>/<NN>`. */
  tickets: z.array(z.string()),
  /** Who started the Run (`run-started.by`); null for a Journal written before the field. */
  by: z.enum(RUN_STARTED_BY).nullable(),
  // The Run mode, the Epic forecast and the actual share (worfy-resource-planner ticket 11), for the header
  // of Run history beside `by`; each null for a Journal written before worfy-resource-planner ticket 07.
  /** `run-started.mode`. */
  mode: z.enum(RUN_MODES).nullable(),
  /** The range of the `forecast` line: each edge null under 5 samples ("not enough data"); null without the line. */
  forecast: z.object({ low: share.nullable(), high: share.nullable() }).nullable(),
  /** `run-stopped.actual`: the share of the week the Run's Waves took, `counted` of its `waves` finished Waves; null without it. */
  actual: z.object({ share, waves: count, counted: count }).nullable(),
})
export type RunListItem = z.infer<typeof runListItemSchema>

// The timeline: Timeline and Summary of src/shared/flight-recorder/spans.ts and summary.ts. Their lists are
// readonly there, so they are here: buildTimeline's answer is a RunView's timeline as it is.

const segmentSchema = z.object({ start: time, end: time, wave: z.number().int().optional() })

const spanLinksSchema = z.object({
  run: z.string(),
  wave: z.number().int().optional(),
  waves: z.array(z.number().int()).readonly().optional(),
  ticket: z.string().optional(),
  tickets: z.array(z.string()).readonly().optional(),
  session: z.string().optional(),
  agent: z.string().optional(),
  pr: z.number().int().optional(),
  sha: z.string().optional(),
  verdict: z.string().optional(),
})

export const spanSchema = z.object({
  id: z.string(),
  kind: z.enum(SPAN_KINDS),
  subkind: z.enum(AGENT_SUBKINDS).nullable(),
  lane: z.enum(['tree', 'wait', 'orchestrator']),
  parent: z.string().nullable(),
  name: z.string(),
  start: time,
  end: time.nullable(),
  until: time,
  segments: z.array(segmentSchema).readonly(),
  outcome: outcome.nullable(),
  reason: z.string().nullable(),
  attempt: z.number().int().positive(),
  retryOf: z.string().nullable(),
  links: spanLinksSchema,
  startSource: source.nullable(),
  endSource: source.nullable(),
  lost: lostSource.nullable(),
  note: z.string().nullable(),
  stages: z.array(z.string()).readonly(),
  waitCause: z.enum(WAIT_CAUSES).nullable(),
})

const blockSchema = z.object({ ticket: z.string(), at: time, until: time, reason: z.string(), waits: z.string().nullable(), cleared: z.boolean(), source })
const orchestratorMarkSchema = z.object({ kind: z.enum(ORCHESTRATOR_MARK_KINDS), at: time, text: z.string() })

export const timelineSchema = z.object({
  runId: z.string(),
  live: z.boolean(),
  now: time,
  spans: z.array(spanSchema).readonly(),
  blocks: z.array(blockSchema).readonly(),
  orchestratorMarks: z.array(orchestratorMarkSchema).readonly(),
})

/** A list as pieces of the list before it (ListPatch of src/shared/flight-recorder/patch.ts). */
const listPatch = <T extends z.ZodType>(item: T) => z.array(z.union([z.object({ copy: z.tuple([count, count]).readonly() }), z.object({ put: z.array(item).readonly() })])).readonly()

/** What changed of a timeline (TimelinePatch of src/shared/flight-recorder/patch.ts). */
export const timelinePatchSchema = z.object({
  live: z.boolean(),
  now: time,
  spans: listPatch(spanSchema).optional(),
  blocks: listPatch(blockSchema).optional(),
  orchestratorMarks: listPatch(orchestratorMarkSchema).optional(),
})

const workSubkind = z.enum([...AGENT_SUBKINDS, ...WORK_KINDS.filter((kind) => kind !== 'agent')] as [string, ...string[]])

export const summarySchema = z.object({
  topStages: z.array(z.object({ spanId: z.string(), ticket: z.string(), name: z.string(), attempt: z.number().int(), selfTime: time, duration: time })),
  waits: z.array(z.object({ cause: z.enum(WAIT_CAUSES), total: time, share: z.number() })),
  work: z.array(z.object({ subkind: workSubkind, total: time, count: z.number().int() })),
  workNote: z.literal(WORK_NOTE),
  runDuration: time,
})

/**
 * How GitHub answered for the timeline. `answered`: gh gave the PRs of the Run's Tickets at `at` (ms);
 * `account` is the Profile's `github.account`, and without one (`accountReason` says why) no comment
 * counts as a verdict or a report of the cross-machine gate. `no-answer`: gh failed with `reason`, the
 * PR and CI spans carry «GitHub did not answer», and «Retry» (`runs.retry`) reads gh at once. `unused`:
 * the Project's Tickets end without a PR (Silent mode, `workflow.finish` `local-green`), gh is not run.
 */
export const runGithubSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('answered'), at: time, account: z.string().nullable(), accountReason: z.string().nullable() }),
  z.object({ state: z.literal('no-answer'), at: time, reason: z.string() }),
  z.object({ state: z.literal('unused'), reason: z.string() }),
])
export type RunGithub = z.infer<typeof runGithubSchema>

/**
 * The Auto-approval decisions of a Run (worfy-auto-approve ticket 08): its `auto-approval` lines, each as
 * AutoApprovalDecisionFact of src/shared/flight-recorder/facts.ts, the command as the Journal masked it.
 * `shadowSoFar`: the Shadow decisions of every Run of the Project so far (isShadowDecision of
 * src/shared/autopilot/auto-approval-summary.ts), the measure of Q2 for the switch to On; null when this Run
 * has no decision in Shadow.
 */
const runDecisionSchema = z.object({
  at: z.string(),
  mode: z.enum(['shadow', 'on']),
  outcome: z.enum(AUTO_APPROVAL_OUTCOMES),
  rule: z.string(),
  tool: z.string(),
  targets: z.array(z.string()).readonly(),
  command: z.string().optional(),
  agent: z.string().optional(),
})
export const runAutoApprovalSchema = z.object({
  decisions: z.array(runDecisionSchema),
  shadowSoFar: count.nullable(),
  /**
   * What worfy allowed at All (worfy-polish ticket 497), apart from `decisions`: a build before that ticket refuses the
   * whole view for a mode it does not know, but leaves out a field it does not. Absent without one.
   */
  all: z.array(runDecisionSchema.extend({ mode: z.literal('all') })).optional(),
})
export type RunAutoApproval = z.infer<typeof runAutoApprovalSchema>

/** The refusals of the guard in the block «Guard» of Run history (GuardDenialFact, worfy-harness-guarantees ticket 10). */
export const runGuardDenialSchema = z.object({
  at: z.string(),
  rule: z.string(),
  tool: z.string(),
  command: z.string(),
  agent: z.string().optional(),
  ticket: z.string().optional(),
})
export type RunGuardDenial = z.infer<typeof runGuardDenialSchema>

/** One Run's timeline as the screen shows it. */
export const runViewSchema = z.object({
  projectId,
  run: runIdSchema,
  epic: z.string(),
  /** The Epics of a Run over a queue, in order (worfy-autopilot-queue ticket 18); absent — the one `epic`. */
  epics: z.array(z.string()).optional(),
  timeline: timelineSchema,
  summary: summarySchema,
  github: runGithubSchema,
  /**
   * The page of the Project's repository, `https://<host>/<owner>/<repo>`, from remote `origin` of its root:
   * the screen opens `<repoUrl>/pull/<N>` and `<repoUrl>/commit/<sha>` in the browser. Null when the root has
   * no such remote (not a git repository, no `origin`, a folder as `origin`): PR and commit show as text.
   */
  repoUrl: z.string().nullable(),
  /** Why the Profile's values are defaults (the default Pipeline, no account): it could not be read. Null when it was. */
  profileReason: z.string().nullable(),
  /** Journal lines left out: not JSON, an unknown kind, fields that do not match, another Run's. */
  skippedLines: z.number().int().nonnegative(),
  /**
   * Why the live timeline stopped: a recompute failed (the Project left the list, a file could not be
   * read). The timeline is the last one, not live; open the Run again to retry. Null otherwise.
   */
  error: z.string().nullable(),
  /**
   * The block «Auto-approval» of the screen; absent when the Run's Journal has no decision (Off, or none asked),
   * and from a Machine whose build is older than worfy-auto-approve ticket 08.
   */
  autoApproval: runAutoApprovalSchema.optional(),
  /**
   * The block «Guard» of the screen, by the time of the refusal; absent when the Run's Journal has no `guard-deny`
   * line, and from a Machine whose build is older than worfy-harness-guarantees ticket 10.
   */
  guard: z.array(runGuardDenialSchema).optional(),
  /**
   * Which of the views main made of open Runs this is, a number that grows: a `runs.patched` names the one it changes.
   * Absent from a view no patch follows, and from a Machine whose build is older than worfy-perf ticket 10.
   */
  rev: count.optional(),
})
export type RunView = z.infer<typeof runViewSchema>

/** The fields of a view a patch may take away: those that may be absent. */
const GONE = ['epics', 'autoApproval', 'guard'] as const
const runChangesSchema = runViewSchema.omit({ projectId: true, run: true, timeline: true, rev: true }).partial()

/**
 * What changed of the view of an open Run from the view `from` to the view `rev`: of the timeline the spans, blocks and
 * marks that are new or changed (an open span of a live Run stretches to `now`, so it is one), of the rest the fields
 * that changed, whole.
 */
export const runPatchSchema = z.object({
  projectId,
  run: runIdSchema,
  from: count,
  rev: count,
  timeline: timelinePatchSchema,
  set: runChangesSchema,
  gone: z.array(z.enum(GONE)).readonly(),
})
export type RunPatch = z.infer<typeof runPatchSchema>

/** The patch that makes `after` of `before`, views of one Run; `timeline` is the patch of the timeline when it is known. */
export function diffRunView(before: RunView & { rev: number }, after: RunView & { rev: number }, timeline: TimelinePatch = diffTimeline(before.timeline, after.timeline)): RunPatch {
  const set: RunPatch['set'] = {}
  for (const key of Object.keys(runChangesSchema.shape) as (keyof typeof set)[]) {
    if (after[key] !== undefined && !sameJson(before[key], after[key])) Object.assign(set, { [key]: after[key] })
  }
  return { projectId: after.projectId, run: after.run, from: before.rev, rev: after.rev, timeline, set, gone: GONE.filter((key) => before[key] !== undefined && after[key] === undefined) }
}

/** The view a patch makes of the view it names (`from`); throws for another view. */
export function applyRunPatch(view: RunView, patch: RunPatch): RunView {
  if (view.rev !== patch.from || view.projectId !== patch.projectId || view.run !== patch.run) throw new Error('a patch of a view that is not this one')
  const after = { ...view, ...patch.set, timeline: applyTimeline(view.timeline, patch.timeline), rev: patch.rev } as RunView
  for (const key of patch.gone) delete after[key]
  return after
}

const runRef = z.object({ projectId, run: runIdSchema })

/** The Runs of the Project, newest first; with `epic`, those whose queue holds that Epic. */
export const runsList = invokeChannel('runs.list', z.object({ projectId, epic: epicNameSchema.optional() }), z.object({ runs: z.array(runListItemSchema) }), 'project', 'read')

/**
 * The timeline of one Run of the Project, and from now on its changes to the calling window while
 * the Run goes on — recomputed on a new line of its Journal or transcripts, at most once per 5 s; gh at
 * most once a minute — until `runs.close` (or until the window is gone). With `patches` they come as `runs.patched`;
 * without it (a window older than worfy-perf ticket 10) each is the whole view, `runs.changed`.
 */
export const runsOpen = invokeChannel('runs.open', runRef.extend({ patches: z.boolean().optional() }), runViewSchema, 'project', 'read')

/** Stops the changes of this Run in the calling window. `closed` is false if it was not open. */
export const runsClose = invokeChannel('runs.close', runRef, z.object({ closed: z.boolean() }), 'project', 'read')

/** «Retry»: reads gh for the Run at once, outside the minute's step, and answers the new timeline (also sent to the windows that hold the Run). */
export const runsRetry = invokeChannel('runs.retry', runRef, runViewSchema, 'project', 'read')

/** The whole timeline of an open Run again, after it was recomputed. */
export const runsChanged = eventChannel('runs.changed', runViewSchema, 'project', 'read')

/** What changed of an open Run's view, after it was recomputed; only to a window that asked for patches. */
export const runsPatched = eventChannel('runs.patched', runPatchSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'runs.list': typeof runsList
    'runs.open': typeof runsOpen
    'runs.close': typeof runsClose
    'runs.retry': typeof runsRetry
    'runs.changed': typeof runsChanged
    'runs.patched': typeof runsPatched
  }
}
