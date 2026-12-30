// What Settings → Assistant shows besides the app settings (worfy-assistant tickets 15 and 25; stories 14, 15 and 17–20,
// 34, 35): whether the Assistant runs now; each duty with the mode of each action, its Projects, its counters and its
// pause; the rules its dislikes wrote; each check of a source with its failures in a row (ticket 22) and its next time;
// the automatic wakes of today; and the details of its usage — tokens by source, by wake and for the conversation, for
// the day and the week, and its share of each Limits window, always an estimate. main builds it
// (src/main/assistant/settings/panel.ts) from the duties, the scheduler of checks and the usage ledger; the section draws
// it (src/renderer/settings/AssistantSection.tsx). The work hours, the checks' own switches and intervals, the switch of
// the Assistant and the daily limit are app settings: the section reads them there.
import { z } from 'zod'
import { LIMITS_SHARE_METHODS } from './budget'
import { DUTY_ACTIONS, dutyActionModeSchema, dutyCountersSchema } from './duties'
import { assistantScheduleChoiceSchema, checkKindSchema } from './schedule/settings'
import { assistantStateSchema } from './settings'

export const settingsActionSchema = z.object({
  action: z.enum(DUTY_ACTIONS),
  mode: dutyActionModeSchema,
  /** The modes this action may have (DUTY_ACTION_ALLOWED_MODES): the others are not offered. */
  allowed: z.array(dutyActionModeSchema),
})

export const settingsDutySchema = z.object({
  id: z.string(),
  title: z.string(),
  /** The Project of a rule of a Project; null for a built-in duty. */
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  /** The sources its trigger covers, in words. */
  sources: z.array(z.string()),
  /**
   * The Projects of this Machine whose items it shows (ticket 25): `all`, or their ids. Null when its scope is not by
   * Project — a rule of a Project, a check of an outside source — and the section offers no choice.
   */
  projects: z.union([z.literal('all'), z.array(z.string())]).nullable(),
  enabled: z.boolean(),
  thresholdMinutes: z.number().nullable(),
  actions: z.array(settingsActionSchema),
  counters: dutyCountersSchema,
  paused: z.object({ at: z.number(), by: z.enum(['ignored', 'disliked']) }).nullable(),
})
export type SettingsDuty = z.output<typeof settingsDutySchema>

export const settingsCheckSchema = z.object({
  kind: checkKindSchema,
  /** Runs that failed in a row (ticket 22); 0 when the last one succeeded or none ran. */
  failures: z.number().int().nonnegative(),
  /** Why the last of those failures came (worfy-polish ticket 189); null without failures, or when it is not known. */
  reason: z.string().nullable(),
  /** When it goes next, in ms; null while it is off, or the Assistant is. */
  nextAt: z.number().nullable(),
  running: z.boolean(),
  /** Whether the next time is that late because the Limits hold a paid check (worfy-polish ticket 446). */
  waitsForLimits: z.boolean(),
})
export type SettingsCheck = z.output<typeof settingsCheckSchema>

/** The Jira sites of the person's claude.ai connectors (worfy-polish ticket 564): each checked, or not, by its own switch. */
export const jiraSitesViewSchema = z.object({
  sites: z.array(
    z.object({
      id: z.string(),
      /** The host of its address. */
      name: z.string(),
      on: z.boolean(),
      /** Why it is not read now: its last check failed, or its connector is not connected; null when it is, and for one that is off. */
      reason: z.string().nullable(),
    }),
  ),
  /** The connectors whose sites worfy could not learn, by their names in claude.ai, with why. */
  waiting: z.array(z.object({ name: z.string(), reason: z.string() })),
})
export type JiraSitesView = z.output<typeof jiraSitesViewSchema>

/**
 * Why a Check now started nothing (CheckScheduler.whyNotNow): the check does not run on this Mac (its duty or source is
 * not there), the checks are stopped or the Mac sleeps, the Assistant or the check is turned off, it runs already, or the
 * Limits refuse the paid call of a check of Slack or Jira.
 */
export const CHECK_NOW_REFUSALS = ['not-registered', 'stopped', 'asleep', 'assistant-off', 'check-off', 'running', 'limits'] as const
export const checkNowRefusalSchema = z.enum(CHECK_NOW_REFUSALS)
export type CheckNowRefusal = z.output<typeof checkNowRefusalSchema>

export const tokenCountSchema = z.object({ tokens: z.number().nonnegative(), calls: z.number().int().nonnegative() })
export type TokenCount = z.output<typeof tokenCountSchema>

export const usagePeriodViewSchema = z.object({
  from: z.number(),
  total: tokenCountSchema,
  /** The checks of sources, by source. */
  sources: z.array(tokenCountSchema.extend({ source: z.string() })),
  wakes: z.object({
    count: z.number().int().nonnegative(),
    total: tokenCountSchema,
    /** Each automatic wake of the period, newest first. */
    byWake: z.array(z.object({ id: z.string(), at: z.number(), urgent: z.boolean(), tokens: z.number().nonnegative() })),
  }),
  conversation: tokenCountSchema,
  /** The requests for the text of Summary. */
  summary: tokenCountSchema,
})
export type UsagePeriodView = z.output<typeof usagePeriodViewSchema>

/** The app settings of the Assistant where it works, each in force (worfy-assistant-home ticket 05): the section of the other Machine of the pair shows them. */
export const homeChoiceSchema = z.object({
  assistant: assistantStateSchema.pick({ on: true, onSince: true, dailyWakeLimit: true, chat: true }),
  assistantSchedule: assistantScheduleChoiceSchema,
})
export type HomeChoice = z.output<typeof homeChoiceSchema>

export const assistantSettingsViewSchema = z.object({
  /**
   * Only where the Assistant of a pair does not work: the Machine where it does, whose settings the rest of the view and
   * `choice` are; without `choice`, why they could not be read, and the rest is this Machine's own.
   */
  home: z.object({ machine: z.string(), choice: homeChoiceSchema.optional(), reason: z.string().optional() }).optional(),
  /** Whether the Assistant runs now: the switch may be on while its start did not take. */
  running: z.boolean(),
  duties: z.array(settingsDutySchema),
  /** The Projects of this Machine a duty may cover (ticket 25); a Linked machine's are not among them. */
  projects: z.array(z.object({ id: z.string(), name: z.string() })),
  /** How many ignored proposals or dislikes in a row pause a duty. */
  pauseAfter: z.number().int().positive(),
  /** The rules the user's dislikes wrote, oldest first. */
  rules: z.array(z.object({ id: z.string(), text: z.string(), duty: z.string(), createdAt: z.number() })),
  checks: z.array(settingsCheckSchema),
  /** Absent in a view of a build before worfy-polish ticket 564. */
  jira: jiraSitesViewSchema.optional(),
  /** The automatic wakes since the local midnight. */
  wakesToday: z.number().int().nonnegative(),
  usage: z.object({
    day: usagePeriodViewSchema,
    week: usagePeriodViewSchema,
    /** The Assistant's share of each Limits window in force, in percent: an estimate, never a measure. */
    // `method`: by the Limits ledger, or from the Assistant's own cost (worfy-limits-ledger ticket 10, Q8 (a)); absent
    // in a view of a build before that ticket.
    shares: z.array(z.object({ window: z.string(), utilization: z.number().nonnegative(), share: z.number().nonnegative(), method: z.enum(LIMITS_SHARE_METHODS).optional() })),
    estimate: z.literal(true),
  }),
})
export type AssistantSettingsView = z.output<typeof assistantSettingsViewSchema>
