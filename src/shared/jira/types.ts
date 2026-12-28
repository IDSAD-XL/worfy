// What the Jira view shows and what the person may type into it (worfy-jira ticket 01; `.scratch/worfy-jira/spec.md`).
// A Jira epic is an epic or any other issue of Jira a person opened; its stories are the issues under it, whatever
// their type is called there. worfy follows no name of a type or a status: an epic is told by the level of its type,
// «closed» by the category of its status, and the screen shows the team's own words.
import { z } from 'zod'
import { jiraContextSchema } from './context'

/** The id of an issue: digits. It names the folder of a Jira link, since a key changes when an issue moves. */
export const jiraIdSchema = z.string().regex(/^[1-9]\d{0,18}$/u, 'an id of a Jira issue is digits')

/** `PROJ-210`. Of an answer of Jira nothing else ever goes into JQL. */
export const jiraKeySchema = z.string().max(100).regex(/^[A-Z][A-Z0-9_]*-[1-9]\d*$/u, 'a Jira key is PROJ-123')

/** What the field «Key, link or words» named: a key, and the site when it was an address. */
export interface JiraRef {
  key: string
  /** The host of the address; null for a key alone. */
  host: string | null
}

/** The issue `text` names: a key in any case, or the address of an issue's page; null for anything else. */
export function parseJiraRef(text: string): JiraRef | null {
  const typed = text.trim()
  const keyOf = (part: string | null | undefined): string | null => {
    const key = jiraKeySchema.safeParse(part?.toUpperCase())
    return key.success ? key.data : null
  }
  const alone = keyOf(typed)
  if (alone !== null) return { key: alone, host: null }
  if (!/^https?:\/\//iu.test(typed) || !URL.canParse(typed)) return null
  const url = new URL(typed)
  // `/browse/PROJ-1`, `/jira/software/projects/PROJ/issues/PROJ-1`, a board with `?selectedIssue=PROJ-1`.
  const key = keyOf(url.searchParams.get('selectedIssue')) ?? keyOf(/\/(?:browse|issues)\/([^/]+)\/?$/u.exec(url.pathname)?.[1])
  return key === null ? null : { key, host: url.host.toLowerCase() }
}

/** The level of an epic in Jira's own hierarchy of types: a story is 0, a sub-task -1. */
export const JIRA_EPIC_LEVEL = 1

/** Whether an issue is an epic: by the level of its type, and where a site has no such level, by having children. */
export const isJiraEpic = (level: number | null, children: number): boolean => level === JIRA_EPIC_LEVEL || children > 0

/** Whether a status means closed: by its category, never by its name. */
export const isJiraClosed = (category: string): boolean => category === 'done'

/** A status in the team's words, and the category Jira gives it: `new`, `indeterminate` or `done`. */
export const jiraStatusSchema = z.object({ name: z.string(), category: z.string() })

/** An issue as a row shows it. */
export const jiraRowSchema = z.object({
  id: jiraIdSchema,
  key: jiraKeySchema,
  title: z.string(),
  status: jiraStatusSchema,
  /** When the issue changed, by Jira; it knows minutes only. */
  updated: z.iso.datetime(),
})
export type JiraRow = z.output<typeof jiraRowSchema>

/** A Jira epic as the right side of the view shows it: no description and no comment. */
export const jiraEpicSchema = jiraRowSchema.extend({
  /** The team's name of its type. */
  type: z.string(),
  epic: z.boolean(),
  /** Its page in Jira. */
  url: z.url({ protocol: /^https$/u }),
  /** When worfy read it. */
  readAt: z.iso.datetime(),
  /** `numbers`: the team's own fields that hold one, such as story points. The person sees them, a model never does. */
  stories: z.array(jiraRowSchema.extend({ numbers: z.array(z.object({ name: z.string(), value: z.number() })).optional() })),
  /** «What the agents will get». */
  context: jiraContextSchema.optional(),
})
export type JiraEpic = z.output<typeof jiraEpicSchema>
