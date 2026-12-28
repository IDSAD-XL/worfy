// The state of the Jira view: what keeps it from reading Jira now, and what the agents of the Project may do in Jira;
// drawn by src/renderer/jira/JiraState.tsx. Every answer of the `jira.*` channels carries one, whatever else it shows, so
// what was read before stays on the screen. The words are main's (jiraFailureText, src/main/jira/client.ts).
import { z } from 'zod'

/** What the Sessions of the Project get of an Integration «Jira and Confluence» that is on (worfy-jira ticket 04). */
export const jiraAccessSchema = z.object({
  /** The label of the Integration. */
  label: z.string(),
  /**
   * The Project's Tools filter: Read only, All, or the person's own list of names, `own-writes` when a tool of it writes,
   * `own-reads` when none does, `own-unknown` while worfy has not asked the service.
   */
  tools: z.enum(['read-only', 'all', 'own-reads', 'own-writes', 'own-unknown']),
})
export type JiraAccess = z.output<typeof jiraAccessSchema>

/** Absent until the first Start work of the Project: worfy says nothing of the agents before it. */
const access = z.array(jiraAccessSchema).optional()

export const jiraStateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ready'), access }),
  /** The Project has no Integration «Jira and Confluence» turned on. */
  z.object({ kind: z.literal('no-integration'), access }),
  /** The Project reaches several Jira sites, and nobody said yet which one is its own (worfy-polish ticket 564). */
  z.object({ kind: z.literal('choose-site'), access }),
  /** The last read or write failed, or a pause holds: one line, and what to press. */
  z.object({
    kind: z.literal('failed'),
    message: z.string().min(1),
    /** Absent for a failure with nothing of its own to press. */
    cause: z.enum(['unreachable', 'sign-in', 'closed', 'limit', 'unknown-form', 'not-found']).optional(),
    /** When Jira may be asked again. */
    until: z.iso.datetime().optional(),
    /** An unknown form: what «Copy report» copies. */
    report: z.string().optional(),
    /** A pause from before: this answer came from the disk, and Jira was not asked. */
    kept: z.literal(true).optional(),
    access,
  }),
])
export type JiraState = z.output<typeof jiraStateSchema>

/** The Jira a Project works with now: the Integration with its sign-in, and the site once it is known (worfy-polish ticket 564). */
export const jiraPlaceSchema = z.object({ source: z.string().max(200), siteId: z.string().optional() })
export type JiraPlaceNow = z.output<typeof jiraPlaceSchema>

/** Whether the Jira of `before` is the one of `now`. The first Start work makes the site known, which changes nothing; a site that is gone does. */
export const samePlace = (before: JiraPlaceNow, now: JiraPlaceNow): boolean => before.source === now.source && (before.siteId === undefined || before.siteId === now.siteId)
