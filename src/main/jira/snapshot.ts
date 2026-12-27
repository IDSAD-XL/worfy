// The Jira snapshot (worfy-jira ticket 01): what worfy read of a Jira epic — the epic, its stories and their comments —
// as `snapshot.json` keeps it (./store.ts). It holds the team's text, so it stays on the Machine of the Project.
// worfy-jira ticket 03 adds the pages of Confluence, every comment and the team's own fields.
import { z } from 'zod'
import { isJiraEpic, jiraIdSchema, jiraKeySchema, jiraRowSchema, type JiraEpic, type JiraRow } from '../../shared/jira/types'
import type { JiraClient, JiraIssue, JiraSite } from './client'

const issueSchema = jiraRowSchema.extend({
  type: z.string(),
  /** The level of the type in Jira's hierarchy; null when the site gave none. */
  level: z.number().int().nullable(),
  description: z.string(),
  reporter: z.string().nullable(),
  /** `total` is Jira's count: more than `items` holds when the first answer did not carry them all. */
  comments: z.object({ total: z.number().int().nonnegative(), items: z.array(z.object({ id: z.string(), author: z.string().nullable(), body: z.string(), created: z.iso.datetime() })) }),
})
export type SnapshotIssue = z.output<typeof issueSchema>

export const jiraSnapshotSchema = z.looseObject({
  version: z.literal(1),
  readAt: z.iso.datetime(),
  /** The origin of the site, for the address of a page. */
  site: z.url({ protocol: /^https$/u }),
  epic: issueSchema,
  stories: z.array(issueSchema),
})
export type JiraSnapshot = z.output<typeof jiraSnapshotSchema>

const NO_COMMENTS = { total: 0, items: [] }

const kept = ({ id, key, fields }: JiraIssue): SnapshotIssue => ({
  id: jiraIdSchema.parse(id),
  key: jiraKeySchema.parse(key),
  title: fields.summary,
  type: fields.issuetype.name,
  level: fields.issuetype.hierarchyLevel ?? null,
  status: { name: fields.status.name, category: fields.status.statusCategory.key },
  updated: fields.updated,
  description: fields.description,
  reporter: fields.reporter,
  comments: { ...NO_COMMENTS, total: fields.comment.total },
})

/** The issue `idOrKey` and its stories, without the texts of their comments: what opening an epic shows. */
export async function readEpic(client: JiraClient, site: JiraSite, idOrKey: string, now: () => Date): Promise<JiraSnapshot> {
  const epic = await client.issue(site, idOrKey)
  const stories = await client.children(site, epic.key)
  return { version: 1, readAt: now().toISOString(), site: site.url, epic: kept(epic), stories: stories.map(kept) }
}

/** `snapshot` with the comments of each issue that has some, one call at a time: the whole snapshot, or a throw. */
export async function withComments(client: JiraClient, site: JiraSite, snapshot: JiraSnapshot): Promise<JiraSnapshot> {
  const whole: SnapshotIssue[] = []
  for (const issue of [snapshot.epic, ...snapshot.stories]) {
    if (issue.comments.total === 0) {
      whole.push(issue)
      continue
    }
    const { total, comments } = await client.comments(site, issue.id)
    whole.push({ ...issue, comments: { total, items: comments } })
  }
  const [epic = snapshot.epic, ...stories] = whole
  return { ...snapshot, epic, stories }
}

export const rowOf = ({ id, key, title, status, updated }: SnapshotIssue): JiraRow => ({ id, key, title, status, updated })

/** What the view shows of `snapshot`. */
export const epicOf = ({ epic, stories, site, readAt }: JiraSnapshot): JiraEpic => ({
  ...rowOf(epic),
  type: epic.type,
  epic: isJiraEpic(epic.level, stories.length),
  url: `${site}/browse/${epic.key}`,
  readAt,
  stories: stories.map(rowOf),
})
