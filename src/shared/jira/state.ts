// The state of the Jira view: what keeps it from reading Jira now, drawn by src/renderer/jira/JiraState.tsx. Every
// answer of the `jira.*` channels carries one, whatever else it shows, so what was read before stays on the screen.
// worfy-jira ticket 04 adds the states of its table (a pause, a limit, a closed tool) here and in JiraState.tsx.
import { z } from 'zod'

export const jiraStateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ready') }),
  /** The Project has no Integration «Jira and Confluence» turned on. */
  z.object({ kind: z.literal('no-integration') }),
  /** The last read or write failed: one line, and «Try again». */
  z.object({ kind: z.literal('failed'), message: z.string().min(1) }),
])
export type JiraState = z.output<typeof jiraStateSchema>
