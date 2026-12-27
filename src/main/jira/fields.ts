// The team's own fields of an epic and its stories (worfy-jira ticket 03), such as «Acceptance criteria»: a second search in
// the view `evidence`, the one that gives the custom fields by their names. No view gives them together with the level of
// a type (./client.ts), and worfy does not know their ids beforehand.
//
// A text goes to the model unless the person turned its field off; a number, such as story points, only the person sees.
// Anything else — a person, a list, a choice, a date, a rank, the key of another issue — is no text of the team, and is
// left out.
import { z } from 'zod'
import { jiraIdSchema, jiraKeySchema } from '../../shared/jira/types'
import { JIRA_MAX_PAGES, JIRA_PAGE, JiraFailed, type JiraClient, type JiraSite } from './client'

export const teamFieldSchema = z.object({ id: z.string(), name: z.string(), value: z.union([z.string(), z.number()]) })
export type TeamField = z.output<typeof teamFieldSchema>

const entry = z.object({ id: z.string().regex(/^customfield_\d+$/u), value: z.unknown() })
const rows = z.object({
  issues: z.array(z.object({ id: jiraIdSchema, fields: z.object({ customFields: z.record(z.string(), z.unknown()).nullish() }) })),
  isLast: z.boolean(),
  nextPageToken: z.string().min(1).nullish(),
})

/** What Jira's own machinery writes as a text: the rank of an issue, a date, the colour of an epic, the summary of its branches. */
const MACHINE = /^(?:\d\|[0-9a-z]+:[0-9a-z]*|\d{4}-\d\d-\d\d(?:T\S+)?|ghx-label-\d+|\{[\s\S]*\})$/iu
const NUMBER = /^[+-]?\d+(?:[.,]\d+)?$/u

/** `raw`, the field Jira calls `name`; null when it holds neither a text nor a number. */
export function teamField(name: string, raw: unknown): TeamField | null {
  const field = entry.safeParse(raw)
  if (!field.success) return null
  const { id, value } = field.data
  if (typeof value === 'number') return { id, name, value }
  const text = typeof value === 'string' ? value.trim() : ''
  // Only the key of an issue: a company-managed project gives each story its epic so («Epic Link», taken on a real site on
  // 2026-12-27), and worfy has the epic already.
  if (text === '' || MACHINE.test(text) || jiraKeySchema.safeParse(text).success) return null
  // Story points kept as a text are a number all the same.
  return { id, name, value: NUMBER.test(text) ? Number(text.replace(',', '.')) : text }
}

/** The fields of the issue `key` and of those under it, by the id of the issue; or why Jira gave none. */
export async function teamFields(client: JiraClient, site: JiraSite, key: string): Promise<{ fields: Map<string, TeamField[]>; why: string | null }> {
  const fields = new Map<string, TeamField[]>()
  const own = jiraKeySchema.parse(key)
  const jql = `key = "${own}" OR parent = "${own}" ORDER BY created`
  let token: string | undefined
  try {
    for (let read = 0; read < JIRA_MAX_PAGES; read++) {
      const form = rows.refine(({ isLast, nextPageToken }) => isLast || (typeof nextPageToken === 'string' && nextPageToken !== token), { path: ['nextPageToken'] })
      const answer = await client.read('searchJiraIssuesUsingJql', { cloudId: site.id, jql, maxResults: JIRA_PAGE, view: 'evidence', ...(token === undefined ? {} : { nextPageToken: token }) }, form, { form: 'team-fields' })
      for (const issue of answer.issues) fields.set(issue.id, Object.entries(issue.fields.customFields ?? {}).flatMap(([name, raw]) => teamField(name, raw) ?? []))
      if (answer.isLast) return { fields, why: null }
      token = answer.nextPageToken ?? undefined
    }
    return { fields, why: `Jira gave them in more than ${JIRA_MAX_PAGES} parts, and worfy stopped reading.` }
  } catch (error) {
    // The epic is of use without them; anything else that fails here fails every call.
    if (error instanceof JiraFailed && error.failure.kind === 'refused') return { fields, why: error.failure.message }
    if (error instanceof JiraFailed && error.failure.kind === 'unknown-form') return { fields, why: 'Jira answered in a form worfy does not know.' }
    throw error
  }
}
