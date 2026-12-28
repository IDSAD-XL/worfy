// A Schedule — which Session to start and when (worfy-schedules ticket 03; the spec's data model) — and one line of its
// history, a scheduled run. Stored by src/main/schedules/store.ts in worfy's data folder; the rule is recurrence.ts.
import { z } from 'zod'
import { signInFingerprintSchema } from '../vendors/account'
import { vendorIdSchema } from '../vendors/vendor'
import { recurrenceRuleSchema } from './recurrence'

export const SCHEDULE_NAME_MAX = 60
/** As a prepared Session's text (`assistant.start`, src/shared/ipc/assistant.ts). */
export const SCHEDULE_PROMPT_MAX = 20_000
/** The Active Schedules of a Machine (owner's decision Q12). */
export const ACTIVE_SCHEDULES_MAX = 20
/** The lines of history kept of each Schedule (Q20). */
export const SCHEDULE_HISTORY_MAX = 50
/** The longest name of a Linked machine a pause keeps. */
const MACHINE_NAME_MAX = 100

/**
 * The id of a Schedule, and the name of its history file: a lower-case UUID and nothing else, so no id from a window, a
 * Linked machine or a file edited by hand leads to another file, on a file system without case either.
 */
export const scheduleIdSchema = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, 'not the id of a schedule')

/** A share of a Limits window, percent. */
const shareSchema = z.int().min(1).max(100)

/** The Limits threshold: the one of Settings, or the Schedule's own — the 5-hour window, and the week if it has one (Q18). */
export const scheduleLimitsSchema = z.union([z.literal('global'), z.object({ fiveHour: shareSchema, week: shareSchema.nullable() })])

/** What the person fills in and accepts. */
export const scheduleFieldsSchema = z.object({
  /** One line; taken once in a Project. The branch takes its slug from it. */
  name: z.string().trim().min(1).max(SCHEDULE_NAME_MAX).regex(/^\P{Cc}*$/u, 'a name is one line of text'),
  /** A Project of this Machine. */
  projectId: z.string().min(1),
  vendor: vendorIdSchema,
  /** The exact id of the model, which consent is given to (Q4 of the spec). */
  model: z.string().min(1).max(200),
  /** The alias the person picked, which led to `model` then; null when they picked the model itself. */
  modelAlias: z.string().min(1).max(200).nullable(),
  /** Exactly what the Session gets: not trimmed, not changed. */
  prompt: z
    .string()
    .max(SCHEDULE_PROMPT_MAX)
    .refine((text) => text.trim() !== '', 'the prompt is empty'),
  rule: recurrenceRuleSchema,
  limits: scheduleLimitsSchema,
})
export type ScheduleFields = z.output<typeof scheduleFieldsSchema>

/** Where an Accept came from: the form, or a card of the Assistant's chat. */
export const acceptedFromSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('form') }), z.object({ kind: z.literal('chat'), proposalId: z.string().min(1).max(200) })])
export type AcceptedFrom = z.output<typeof acceptedFromSchema>

const consentSchema = z.object({
  /** SHA-256 of the text, the Project id, the Vendor and the exact model id (fingerprintOf, src/main/schedules/store.ts). */
  fingerprint: z.string().min(1),
  acceptedAt: z.number(),
  from: acceptedFromSchema,
})

export const pauseReasonSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }),
  z.object({ kind: z.literal('linked'), machine: z.string().min(1).max(MACHINE_NAME_MAX) }),
  z.object({ kind: z.literal('failures') }),
  z.object({ kind: z.literal('project') }),
])
export type PauseReason = z.output<typeof pauseReasonSchema>

/** The reason as the spec writes it: "Paused <reason>" on a card, or the reason alone. */
export function pauseReasonText(reason: PauseReason): string {
  switch (reason.kind) {
    case 'user':
      return 'by you'
    case 'linked':
      return `from ${reason.machine}`
    case 'failures':
      return 'after 3 failed runs'
    case 'project':
      return 'Project not found'
  }
}

/** The reason of a pause that came from a Linked machine; its name comes from that machine, so it is cut to one line. */
export function pausedFrom(machineName: string | undefined): PauseReason {
  const machine = (machineName ?? '').replace(/\p{Cc}+/gu, ' ').slice(0, MACHINE_NAME_MAX).trim()
  return { kind: 'linked', machine: machine === '' ? 'a linked machine' : machine }
}

/** A Schedule as schedules.json keeps it. Its state is not stored: ScheduleStore.stateOf() counts it. */
export const scheduleSchema = scheduleFieldsSchema.extend({
  id: scheduleIdSchema,
  /** The branch of a run is `schedule/<slug>/<date>`; taken once in a Project. */
  slug: z.string().max(SCHEDULE_NAME_MAX).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'not a slug'),
  /** The dates up to this moment are dealt with: by a run, a catch-up, a line of history or the person's own click. */
  handledUntil: z.number(),
  /** Null when it is not paused. A reason this build cannot read is still a pause. */
  paused: pauseReasonSchema.nullable().default(null).catch({ kind: 'user' }),
  /**
   * When the last pause ended, ms: the runs that ended before it no longer count toward the 3 failed ones
   * (audit-2026-12-21 ticket 22). Absent before the first Resume, and in a record of a build before it.
   */
  resumedAt: z.number().optional(),
  /**
   * The person's last click handledUntil starts from (Create, Accept, Resume, another rule), ms, by the clock of that
   * moment (worfy-polish ticket 570). Absent in a record of a build before it.
   */
  clickedAt: z.number().optional(),
  /**
   * handledUntil and resumedAt as they were when a clock that may be wrong took their place (worfy-polish tickets 528, 570):
   * the Machine's clock was found set back or ahead, or worfy started. The newest of them that has passed holds again when
   * the clock jumps ahead, for then it was only behind for a while.
   */
  takenBack: z.array(z.object({ handledUntil: z.number(), resumedAt: z.number().optional() })).optional().catch([]),
  /** Null when there is none, or what is there cannot be read: Needs Accept. */
  consent: consentSchema.nullable().default(null).catch(null),
})
export type Schedule = z.output<typeof scheduleSchema>

/**
 * The parts of a rule without the checks of the rule as a whole, for one that has passed them: they count its first 500
 * dates, which for 20 Schedules held the main thread for 50 ms.
 */
export const checkedRuleSchema = z.strictObject(recurrenceRuleSchema.shape)

/** The states, as the interface names them. */
export const SCHEDULE_STATES = ['Active', 'Paused', 'Needs Accept', 'Finished'] as const
export type ScheduleState = (typeof SCHEDULE_STATES)[number]

/** Why a date had no run. «Project is paused»: the pause of the Project (worfy-polish 183) holds what the scheduler starts. */
export const SKIP_REASONS = ['Limits', 'previous run still in progress', 'Project not found', 'model not available', 'consent lost', 'Project is paused'] as const

/** The most characters the reason of a run's outcome holds. */
export const SCHEDULE_REASON_MAX = 2_000

const reasonText = z.string().min(1).max(SCHEDULE_REASON_MAX)

/** What a run over several repositories made in one of them (worfy-polish ticket 342). */
const runRepositorySchema = z.object({
  /** The repository's place in the Project folder, with `/`: `apps/web`. Checked again at each use (src/main/schedules/repositories.ts). */
  repository: z.string().min(1).max(1_000),
  /** Its worktree in the run's folder, as `worktree` of a line. */
  worktree: z.string().min(1).nullable(),
  branch: z.string().min(1).nullable(),
  base: z.string().min(1).max(100),
  offline: z.literal(true).optional(),
  /** The PR of its branch: the branches of a run share one name. */
  pr: z.url({ protocol: /^https$/ }).nullable(),
})
export type RunRepositoryLine = z.output<typeof runRepositorySchema>

/**
 * A review draft a run started in Review mode (worfy-polish ticket 372). `starting` — on the line before the draft is
 * written, so a crash in between is told from a Discard; `writing`; `done`; `stopped` — not finished; `past` — reviewed,
 * and its draft waits for nobody: the person submitted it, or a later run replaced it; `person` — the person's before the
 * run finished it (discarded, changed, stopped, or given to an Agent review); `empty` — the run ended with nothing in it
 * and without `done`: not reviewed, and the draft is gone.
 */
const runReviewSchema = z.object({
  /** The repository on GitHub, `owner/name`. */
  repo: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/),
  pr: z.int().positive(),
  /** The commit it reviews. */
  head: z.string().regex(/^[0-9a-f]{40,64}$/iu),
  state: z.enum(['starting', 'writing', 'done', 'stopped', 'past', 'person', 'empty']),
})
export type RunReview = z.output<typeof runReviewSchema>

/** What a run ended with. */
const runOutcomeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('done') }),
  z.object({ kind: z.literal('needs-you'), reason: reasonText }),
  /** `server`: the server of `origin` failed, which is none of the three failures that pause a Schedule (worfy-polish ticket 430). */
  z.object({ kind: z.literal('error'), reason: reasonText, server: z.literal(true).optional() }),
  /** The run went past 2 hours. */
  z.object({ kind: z.literal('timed-out') }),
  /**
   * A restart of worfy cut the run off and it did not go on (ADR-0108, worfy-schedules ticket 16): over an hour
   * since its last event, its 2 hours over, its Project paused, or the checks of continuity.ts said no.
   */
  z.object({ kind: z.literal('interrupted') }),
  z.object({ kind: z.literal('skipped'), reason: z.enum(SKIP_REASONS), detail: reasonText.optional() }),
  /** `count` dates passed. */
  z.object({ kind: z.literal('missed'), reason: z.enum(['Mac asleep', 'worfy closed']), count: z.int().min(1) }),
])

/** A reason of `missed` in the words of the window: the history says «Mac asleep» on every system, as files and Linked machines of other versions hold it. */
export const missedReasonWords = (reason: string): string => (reason === 'Mac asleep' ? 'computer asleep' : reason)

/** A scheduled run: one line of the history of a Schedule. */
export const scheduledRunSchema = z.object({
  id: z.uuid(),
  /** The date of the rule, ms; of a run now, the moment of the click. */
  plannedAt: z.number(),
  kind: z.enum(['scheduled', 'catch-up', 'run now']),
  /** Null when no run started (Skipped, Missed). */
  startedAt: z.number().nullable(),
  endedAt: z.number().nullable(),
  /** Null while the run goes on, and while what it leaves is put away (`closing`). */
  outcome: runOutcomeSchema.nullable(),
  /**
   * The Project the run went in (worfy-polish ticket 465): the person may give its Schedule another one later. Absent on a
   * line of a build before it, and on a date worfy missed. Read it with projectOfRun.
   */
  projectId: z.string().min(1).optional(),
  /**
   * The Vendor the run started on (worfy-polish ticket 480): the person may give its Schedule another one later. Absent
   * where `projectId` is, and on a line of a build before it. A run a restart left reads both with scheduleOfRun.
   */
  vendor: vendorIdSchema.optional(),
  /**
   * How the run ended, and when, while its Session closes and its worktree and review drafts are put away (worfy-polish
   * ticket 396): written before any of that is waited for, gone once `outcome` has it. A start of worfy that finds it
   * puts away what is left and gives the line this outcome: the run was over, no restart cut it off.
   */
  closing: z.object({ at: z.number(), outcome: runOutcomeSchema }).optional(),
  sessionId: z.string().min(1).nullable(),
  /** The Session's Node on the Canvas. */
  nodeId: z.string().min(1).nullable(),
  /** The run's worktree while it is there: null once worfy removed it clean, or when none was made. Kept after the run: «worktree kept». */
  worktree: z.string().min(1).nullable(),
  branch: z.string().min(1).nullable(),
  /** The commit the run's branch started from (worfy-schedules ticket 06): a worktree is clean only on it. */
  base: z.string().min(1).max(100).optional(),
  /** The branch `worktree.base` of the Profile named as the run started (worfy-polish ticket 430); absent when the run started from the default branch. */
  baseBranch: z.string().min(1).optional(),
  /** The server of origin could not be reached: the worktree started from the local branch (the spec's table of failures). */
  offline: z.literal(true).optional(),
  /** Why the run went without the Project's private skills: their folder could not be read (worfy-polish ticket 369). */
  skillsMissing: reasonText.optional(),
  /** The PR of the branch, when the PR inbox sees one. */
  pr: z.url({ protocol: /^https$/ }).nullable(),
  /** The review drafts the run started, in their order (worfy-polish ticket 372); absent when it started none. */
  reviews: z.array(runReviewSchema).optional(),
  /**
   * The repositories of a run over several (worfy-polish ticket 342); absent on a run in the Project's one. `worktree` is
   * then the run's folder above their worktrees while anything is left in it, `branch` the name they share while one of
   * them is left, `offline` whether the server of any could not be reached, `pr` the first one seen. `base` is absent:
   * a build before the ticket, which knows the folder alone, then neither continues the run nor deletes a branch of it.
   */
  repositories: z.array(runRepositorySchema).min(1).optional(),
  /**
   * When main last saw the run's Session do something, ms (worfy-schedules ticket 16): a restart in the middle of the
   * run counts how long ago it was cut off from it (ADR-0108). Absent on a line of a build before it.
   */
  lastEventAt: z.number().optional(),
  /** When worfy continued the run's Session by itself after a restart, within the last hour, ms: ADR-0108's cap. */
  continuedAt: z.array(z.number()).optional(),
  /**
   * The Vendor account the run's Session runs under, and the fingerprint of its sign-in when known (worfy-accounts
   * ticket 06, sessionAccountFields). Absent on a line of a build before it, or of an app that records none.
   */
  account: z.string().min(1).max(64).optional(),
  signInFingerprint: signInFingerprintSchema.optional(),
})
export type ScheduledRun = z.output<typeof scheduledRunSchema>

/** The Project whose Canvas, repository and PRs the run of a line belongs to: its own, or that of its Schedule when the line names none. */
export const projectOfRun = (schedule: Pick<Schedule, 'projectId'>, line: Pick<ScheduledRun, 'projectId'>): string => line.projectId ?? schedule.projectId

/** The Schedule as the run of `line` started: in its Project and on its Vendor, whatever the person gave the Schedule since. */
export const scheduleOfRun = (schedule: Schedule, line: Pick<ScheduledRun, 'projectId' | 'vendor'>): Schedule => ({ ...schedule, projectId: projectOfRun(schedule, line), vendor: line.vendor ?? schedule.vendor })
