// The items of the attention core (worfy-assistant ticket 03; spec, implementation decisions, the attention core): what waits for the user
// in the Projects of this Machine, kept as items, not counters. main builds them (src/main/assistant/core/); the
// window and the Assistant read them later (tickets 09 and 14).
import { z } from 'zod'
// Types only: cycle.ts reaches this module back through the action templates and the duties.
import type { AutopilotStopReason } from '../autopilot/cycle'
import { SOURCE_CHECK_KINDS } from './schedule/settings'

/**
 * Where an item came from: the seven sources the core follows in main, the CI of a Project's main branch (`ci`) and a
 * rule of a Project's settings (`rule`) — the last two given by the duties (worfy-assistant ticket 07) — and the outside
 * sources the checks read through claude.ai connectors (ticket 11), one per kind of check of a source
 * (SOURCE_CHECK_KINDS; the check `main-ci` gives `ci` items, ticket 21). A scheduled run gives `schedule` items
 * (worfy-schedules ticket 06, src/main/schedules/run.ts), whether the Assistant is on or not.
 */
export const ATTENTION_SOURCES = ['session', 'ticket-waits', 'pr-inbox', 'workflow', 'autopilot', 'health', 'limits', 'ci', 'rule', 'schedule', ...SOURCE_CHECK_KINDS] as const
export const attentionSourceSchema = z.enum(ATTENTION_SOURCES)
export type AttentionSource = z.infer<typeof attentionSourceSchema>

/**
 * What an item is about. The spec names PR, Ticket, Session, Run and a source's message; a Health check row
 * (`check`), a Limits window (`limit`) and a Schedule (`schedule`, worfy-schedules ticket 06) are subjects of their own.
 */
export const attentionSubjectSchema = z.object({
  kind: z.enum(['pr', 'ticket', 'session', 'run', 'message', 'check', 'limit', 'schedule']),
  id: z.string().min(1),
  /** How the subject is named on screen. */
  label: z.string(),
  /**
   * The scheduled run of the Schedule the item is about (worfy-polish 344): each run that needs a person is a subject of
   * its own, so one run never closes the item of another. Absent for an item about the Schedule itself, and in a file
   * written before the field.
   */
  run: z.string().optional(),
})
export type AttentionSubject = z.infer<typeof attentionSubjectSchema>

/** new, seen, snoozed, dismissed (by the user), closed (the cause went away), stale (a newer word replaced it). */
export const ATTENTION_STATES = ['new', 'seen', 'snoozed', 'dismissed', 'closed', 'stale'] as const
export const attentionStateSchema = z.enum(ATTENTION_STATES)
export type AttentionState = z.infer<typeof attentionStateSchema>

/** The PR an item is about besides its subject: the one after which the CI of the main branch went red (ticket 07). */
export const attentionPrSchema = z.object({ repo: z.string(), number: z.number().int().positive(), title: z.string() })
export type AttentionPr = z.infer<typeof attentionPrSchema>

/** The states in which an item still asks for something. */
export const OPEN_STATES: readonly AttentionState[] = ['new', 'seen', 'snoozed']

/**
 * A message of an outside source as a check reported it (ticket 11, src/shared/assistant/source-items.ts): who wrote
 * it, where it is, whether it concerns the user and is urgent, and which Project and Ticket it is about. Text another
 * person wrote: the Assistant's Session reads it as data.
 */
export const sourceMessageSchema = z.object({
  source: z.string(),
  id: z.string(),
  author: z.string(),
  /** When it was written, ISO 8601, as the source said. */
  at: z.string(),
  url: z.string(),
  concernsUser: z.boolean(),
  urgent: z.boolean(),
  /** The Project's name as the check gave it; null when none. */
  project: z.string().nullable(),
  ticket: z.string().nullable(),
  /**
   * The name of its site, only on an item of the other Machine of a pair whose checks read more than one (worfy-polish 564).
   * An item of this Machine has its site in `url` (siteOf, ./source-items.ts).
   */
  site: z
    .string()
    .regex(/^[A-Za-z0-9.-]{1,253}$/u)
    .optional()
    .catch(undefined),
})
export type SourceMessage = z.infer<typeof sourceMessageSchema>

/** The most characters of an item's one line. */
export const ITEM_LINE_MAX = 160
/** The most characters kept of the text a line was cut from. */
export const ITEM_WHOLE_MAX = 10_000

/** One event a source gives the core. */
export interface AttentionEvent {
  source: AttentionSource
  /** The event's id within its source; with `revision`, the key that drops a repeat. */
  id: string
  /**
   * The id an earlier build gave the same event (worfy-polish 564: a Jira message without its site). When an item of the
   * same site has it, the event goes on under it, so what was told once is not told again.
   */
  formerId?: string
  revision: string
  /** The Project's id; null for the Machine itself (Limits, a Health check row of no Project). */
  projectId: string | null
  subject: AttentionSubject
  /** What happened: `question`, `waits`, `run-stopped`, `limit-reached`… */
  kind: string
  /** One line for the list. */
  text: string
  /** The text `text` was cut from (ITEM_LINE_MAX); absent when it is whole. */
  whole?: string
  /** When it happened, ms since the epoch; the core's clock when the source does not know. */
  at?: number
  /** The duty that raises it, when the source knows (a rule of a Project); else the core asks its `dutyOf`. */
  duty?: string
  pr?: AttentionPr
  /** The message of an outside source the event is (ticket 11); absent for the core's own sources. */
  message?: SourceMessage
  /** Why an Autopilot Run stopped, for its `run-stopped` line (ticket 23); absent for every other event. */
  stopReason?: AutopilotStopReason
}

/** The longest why of a close by the Assistant (`item_close`, worfy-polish 172). */
export const ITEM_CLOSE_WHY_MAX = 200

export const attentionItemSchema = z.object({
  id: z.string().min(1),
  source: attentionSourceSchema,
  projectId: z.string().nullable(),
  subject: attentionSubjectSchema,
  /** The kind of the latest event glued into the item. */
  kind: z.string(),
  text: z.string(),
  /**
   * The text `text` was cut from; absent when it is whole, and in a file written before the field. A Linked machine's
   * line is masked from it: a value the cut splits is not known by its piece (worfy-polish ticket 290).
   */
  whole: z.string().optional(),
  /** When its first event happened (the event's own time). */
  startedAt: z.number(),
  /**
   * When its latest event happened (the event's own time; ticket 07): a duty counts how long a Session waits from it.
   * Absent in a file written before the field, which reads as `startedAt`.
   */
  lastAt: z.number().optional(),
  /** When the core last took an event into it, by the core's clock: an item that takes none for 14 days is dropped. */
  updatedAt: z.number(),
  /** The revision of the latest event glued into the item. */
  revision: z.string(),
  state: attentionStateSchema,
  /** The duty that raised the item (ticket 07); null when no duty takes its kind (a Session that ended its turn). */
  duty: z.string().nullable(),
  pr: attentionPrSchema.optional(),
  /** How many events are glued into it. */
  events: z.number().int().positive(),
  /** Set on an item that says «nothing happened»: the id of its condition. */
  condition: z.string().optional(),
  /**
   * Set on a dismissed item of a condition once what it told of is over (worfy-polish 533): it no longer stands for the
   * condition when a source that cannot see how long it has held names it again. Absent in a file written before the field.
   */
  over: z.literal(true).optional(),
  /** The message of an outside source of the latest event glued into it (ticket 11). */
  message: sourceMessageSchema.optional(),
  /**
   * Why the Autopilot Run stopped, one of AUTOPILOT_STOP_REASONS, when the latest event glued into the item is its
   * `run-stopped` line (ticket 23). Absent in a file written before the field. Any text reads, so a reason a later
   * build added does not make the file unreadable; the wake treats a reason it does not know as urgent.
   */
  stopReason: z.string().optional(),
  /**
   * Who closed it when not the cause going away (worfy-polish 172): the Assistant, which read it was done
   * (`item_close`), with its one line why. Absent on every other item; a new event that opens it again drops both.
   */
  closedBy: z.literal('assistant').optional(),
  closedWhy: z.string().max(ITEM_CLOSE_WHY_MAX).optional(),
})
export type AttentionItem = z.infer<typeof attentionItemSchema>

/**
 * The sources whose items worfy cannot check again itself (worfy-polish 172): only a call of a connector (Slack,
 * Jira) or a read of the model (an Autopilot Run) tells whether the thing is done. The Assistant gets them on its
 * automatic wakes and may close one with `item_close`; every other source's items worfy closes when their cause goes.
 */
export const ASSISTANT_RECHECKED_SOURCES: readonly AttentionSource[] = ['slack', 'jira', 'autopilot']

/** The kinds of item that are urgent by themselves. `run-finished` (a Run that did its Tickets) is not one. */
export const URGENT_ITEM_KINDS: ReadonlySet<string> = new Set(['run-stopped'])

/**
 * The stops a person made (worfy-assistant ticket 23, owner's decision 2026-11-26): Stop, Force stop, Cancel while the
 * Run waited for its Orchestrator, and a Run a restart cut off that a person discarded. The user knows of them
 * already, so they are not urgent. Decided without the owner (ticket 23, result section).
 */
export const USER_STOP_REASONS: ReadonlySet<string> = new Set<AutopilotStopReason>(['user-stop', 'user-force-stop', 'start-cancelled', 'discarded'])

/**
 * Whether an item is urgent by its kind: a stopped Run, unless the user stopped it. An item without a reason (a file
 * before ticket 23) or with a reason this build does not know stays urgent. One rule for the decision to wake
 * (src/main/assistant/wake/planner.ts) and the window (isUrgentItem, ./window.ts).
 */
export function isUrgentStop(item: Pick<AttentionItem, 'kind' | 'stopReason'>): boolean {
  return URGENT_ITEM_KINDS.has(item.kind) && !USER_STOP_REASONS.has(item.stopReason ?? '')
}

/**
 * Whether an open item asks nothing of the person (worfy-polish 589): a Run that did its Tickets or that the person
 * stopped, and a blocked Ticket whose `Waits:` names neither the owner nor a Machine (one it names is of `ticket-waits`),
 * a declined one among them; and a window of the Limits, which resets by itself. Waits still lists it; the counts of Summary and its text do not say that it waits.
 */
export function asksNothing(item: Pick<AttentionItem, 'source' | 'kind' | 'stopReason'>): boolean {
  if (item.source === 'limits') return true
  if (item.source === 'workflow') return item.kind === 'blocked'
  return item.source === 'autopilot' && (item.kind === 'run-finished' || USER_STOP_REASONS.has(item.stopReason ?? ''))
}
