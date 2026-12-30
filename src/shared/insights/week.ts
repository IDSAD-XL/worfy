// The numbers of one week for the developer of worfy, the Digest (worfy-insights ticket 08): what `GET /v1/week` of the server
// (insights-server/) answers, and what the view of the week in worfy (ticket 12) reads.
//
// The server may be newer than the worfy that reads, so no object here is strict: a field worfy does not know is dropped. The names
// of Features and of what waits are plain strings for the same reason. The server keeps the numbers of old weeks as they were counted:
// a field added later has to be optional, or no old week can be read.
//
// "Installation" means a known one: the quarantine is in no number but `installs.quarantined`. Every day is a day by UTC, the
// one a Report is about. No DOM, no Node API: main and a Cloudflare Worker run the same file.
import { z } from 'zod'

const DAY_MS = 86_400_000
const dayAt = (time: number): string => new Date(time).toISOString().slice(0, 10)
/** Monday is 1, Sunday is 7. */
const weekday = (time: number): number => new Date(time).getUTCDay() || 7

/** The week of a day, `2027-W07`: from Monday to Sunday, counted by ISO 8601. The year is that of its Thursday. */
export function weekOf(day: string): string {
  const time = Date.parse(`${day}T00:00:00Z`)
  const thursday = time + (4 - weekday(time)) * DAY_MS
  const year = new Date(thursday).getUTCFullYear()
  const number = 1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * DAY_MS))
  return `${year}-W${String(number).padStart(2, '0')}`
}

/** The first day of a week; undefined when there is no such week: only some years have a W53. */
export function mondayOf(week: string): string | undefined {
  const [, year, number] = /^(\d{4})-W(\d{2})$/.exec(week) ?? []
  // 4 January is in the first week of every year.
  const fourth = Date.UTC(Number(year), 0, 4)
  if (Number.isNaN(fourth)) return undefined
  const monday = dayAt(fourth + (1 - weekday(fourth) + 7 * (Number(number) - 1)) * DAY_MS)
  return weekOf(monday) === week ? monday : undefined
}

/** The week that ended when `week` began; undefined when there is no such week. */
export function precedingWeek(week: string): string | undefined {
  const monday = mondayOf(week)
  return monday === undefined ? undefined : weekOf(dayAt(Date.parse(`${monday}T00:00:00Z`) - DAY_MS))
}

const count = z.int().nonnegative()
const week = z.string().regex(/^\d{4}-W\d{2}$/, 'a week is <year>-W<number>')
const lines = z.object({
  /** Lines that are neither tests nor documents. */
  code: count,
  tests: count,
  docs: count,
})

const errorSchema = z.object({
  fingerprint: z.string(),
  /** The part of worfy it comes from, without brackets. */
  label: z.string(),
  /** The text of the error, at most 200 characters. It comes from the computers of others: show it as plain text. */
  template: z.string(),
  /** Installations that had it in this week. */
  installs: count,
  /** How often it came in this week, on all of them together. */
  times: count,
  /** What a model found when the week was counted. `weak`: only the smaller model found a cause. */
  cause: z.enum(['likely', 'weak', 'not found', 'not looked for']),
  /** Its issue in the private repository; null when there is none, or it was deleted. */
  issue: z.int().positive().nullable(),
})

const promiseSchema = z.object({
  /** The Epic, as `Promise: <id>` of its spec names it. */
  id: z.string(),
  /** `feature`: so many installations use a Feature. `error`: an error comes at most so often. */
  measure: z.enum(['feature', 'error']),
  /** The ID of the Feature, or the fingerprint of the error. */
  subject: z.string(),
  /** The installations that were promised, or the most cases of the error. */
  promised: count,
  /** Installations that had the Feature on two or more days of their 14, or the cases of the error in these days. Until the end of the window: so far. */
  got: count,
  /** Installations that sent a Report on 7 or more of their 14 days. With less than 8 of them there is no proposal but NOT ENOUGH DATA. */
  active: count,
  /** The day of the window, 1 to 14: "day 9 of 14". */
  day: z.int().min(1).max(14),
  /** What the numbers speak for; null until the 14 days are over. The owner decides, the server changes nothing. */
  proposal: z.enum(['KEEP', 'REWORK', 'REMOVE', 'NOT ENOUGH DATA']).nullable(),
})
export type PromiseRow = z.infer<typeof promiseSchema>

/** The numbers of one week, as the server keeps them. */
export const digestSchema = z.object({
  /** Which week. */
  week,
  /** When these numbers were counted, a time by UTC. A Report may come days later, so they change for a week after the end of theirs. */
  counted: z.iso.datetime(),
  installs: z.object({
    /** Installations that sent at least one Report about a day of this week. */
    sent: count,
    /** How many more than in the week before; below zero for fewer. */
    change: z.int(),
    /** Installations of the quarantine that sent one. */
    quarantined: count,
    /** The newest build any of `sent` had in this week; null when none has a number. */
    newestBuild: z.int().positive().nullable(),
    /** How many of `sent` had it. */
    onNewest: count,
  }),
  errors: z.object({
    /** Different errors that came in this week. */
    total: count,
    /** Of these, errors no installation had before this week. */
    new: count,
    /** Errors that were fixed and that the server saw again in this week, in the build with the fix or a later one. */
    back: count,
    /** Errors whose `Fixed in` the server read in this week, and that have not come back since. */
    fixed: count,
    /** The ten most installations had, then the most frequent. */
    top: z.array(errorSchema),
  }),
  features: z.object({
    /** Each Feature somebody used in this week, and how many installations did on two or more days of it: 0 when nobody came back to it. The most used first. */
    used: z.array(z.object({ feature: z.string(), installs: count })),
    /** The Features nobody used in this week. */
    nobody: z.array(z.string()),
  }),
  /** What was merged through worfy in this week, by all installations together. */
  code: z.object({
    /** Lines the merged branches added. */
    added: lines,
    /** Lines they deleted. */
    deleted: lines,
    /** Merged branches. */
    branches: count,
    /** Those of them that belong to a ticket. */
    tickets: count,
  }),
  promises: z.object({
    /** Why the server goes by an older promises.json; null when it has the one of today. A sentence for a person. */
    problem: z.string().nullable(),
    /** The promises whose 14 days run or ended in this week. One without enough data comes again, up to 28 days after the release. */
    list: z.array(promiseSchema),
  }),
  diagnoses: z.object({
    /** Answers about errors that came in this week, also those that found nothing. */
    total: count,
    /** Answers to the server that quoted what stands nowhere: they count as "not found". */
    rejected: count,
    /**
     * Causes marked as right, by the label `cause-right` of the issue, in the week the server read it: the night after the owner put it on, at 03:20 UTC.
     * So one of a Sunday evening counts in the next week. `wrong`: the same with `cause-wrong`.
     */
    right: count,
    wrong: count,
  }),
  /** The server itself, when the week was counted. */
  server: z.object({
    /** The month `spent` is about, `2027-02`: the one the week ends in, and for the week that goes on the one of today. */
    month: z.string(),
    /** What the search for causes cost in this month, in microdollars: 1 000 000 are one dollar. */
    spent: count,
    /** The most it may cost in a month, in microdollars. */
    limit: count,
    /** What waits: `issues` while GitHub refuses the token, `causes` while Anthropic refuses the key or has no money. */
    waits: z.array(z.string()),
  }),
})
export type Digest = z.infer<typeof digestSchema>

/** A repository of GitHub, `owner/name`, in the characters GitHub allows. */
const repo = z.string().regex(/^[\w-]{1,39}\/(?!\.\.?$)[\w.-]{1,100}$/)

/** What `GET /v1/week` answers. */
export const weekSchema = digestSchema.extend({
  /** The private repository the issues are in, `owner/name`. Absent when the server has none, and anything that is no such name counts as absent. */
  repo: repo.optional().catch(undefined),
  /** The week that is not over yet. It can be asked for, and is counted anew at most every ten minutes. */
  running: week,
  /** The weeks the schedule has counted, the newest first; the running one is not among them. A week that is missing here means the schedule did not run. */
  weeks: z.array(week),
})
export type Week = z.infer<typeof weekSchema>

/** The page of an issue: worfy makes the address itself, from the name alone. */
export const issueUrl = (name: string, issue: number): string => `https://github.com/${name}/issues/${issue}`
