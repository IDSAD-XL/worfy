// The Jira snapshot (worfy-jira tickets 01 and 03): what worfy read of a Jira epic — the epic, its stories, all their
// comments, the team's own fields and the pages of Confluence they link — as `snapshot.json` keeps it (./store.ts). It
// holds the team's text, so it stays on the Machine of the Project. What ticket 03 added has a default: a snapshot of a
// worfy from before it opens as it did. What of it goes to a model is said in ./context.ts.
import { z } from 'zod'
import type { JiraReading } from '../../shared/jira/context'
import { isJiraEpic, jiraIdSchema, jiraKeySchema, jiraRowSchema, type JiraEpic, type JiraRow } from '../../shared/jira/types'
import type { JiraClient, JiraIssue, JiraSite } from './client'
import { contextOf, linksIn, NO_CHOICES, TOO_MANY_PAGES, type JiraChoices } from './context'
import { teamFields, teamFieldSchema, type OwnFields } from './fields'
import { MAX_JIRA_PAGES, readPage, snapshotPageSchema, type SnapshotPage } from './pages'
import type { Kept } from './reading'

/** An issue as it was read; an accepted plan keeps its stories in the same form (./store.ts). */
export const issueSchema = jiraRowSchema.extend({
  type: z.string(),
  /** The level of the type in Jira's hierarchy; null when the site gave none. */
  level: z.number().int().nullable(),
  description: z.string(),
  reporter: z.string().nullable(),
  /** The team's own fields that hold a text or a number, each of them whether it is on or off. */
  fields: z.array(teamFieldSchema).default([]),
  /** The names of those whose text came in a form worfy does not read. */
  unreadFields: z.array(z.string()).optional(),
  /** How many files it has: worfy reads none. */
  attachments: z.number().int().nonnegative().default(0),
  /** `total` is Jira's count: more than `items` holds in a snapshot from before ticket 03, or when Jira kept some back. */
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
  pages: z.array(snapshotPageSchema).default([]),
  /** The pages that are linked and were not read; `ref` as in `pages`. */
  unread: z.array(z.object({ ref: z.string(), why: z.string() })).default([]),
  /** Why the team's own fields were not read. */
  fieldsUnread: z.string().optional(),
})
export type JiraSnapshot = z.output<typeof jiraSnapshotSchema>

const NO_COMMENTS = { total: 0, items: [] }

const kept = ({ id, key, fields }: JiraIssue, own: OwnFields = { fields: [], unread: [] }): SnapshotIssue => ({
  id: jiraIdSchema.parse(id),
  key: jiraKeySchema.parse(key),
  title: fields.summary,
  type: fields.issuetype.name,
  level: fields.issuetype.hierarchyLevel ?? null,
  status: { name: fields.status.name, category: fields.status.statusCategory.key },
  updated: fields.updated,
  description: fields.description,
  reporter: fields.reporter,
  fields: own.fields,
  ...(own.unread.length === 0 ? {} : { unreadFields: own.unread }),
  attachments: fields.attachment,
  comments: { ...NO_COMMENTS, total: fields.comment.total },
})

/** The issue `idOrKey` and its stories, without the texts of their comments: what opening an epic shows. */
export async function readEpic(client: JiraClient, site: JiraSite, idOrKey: string, now: () => Date): Promise<JiraSnapshot> {
  const epic = await client.issue(site, idOrKey)
  const stories = await client.children(site, epic.key)
  const { fields, why } = await teamFields(client, site, epic.key)
  const whole = (issue: JiraIssue): SnapshotIssue => kept(issue, fields.get(issue.id))
  return { version: 1, readAt: now().toISOString(), site: site.url, epic: whole(epic), stories: stories.map(whole), pages: [], unread: [], ...(why === null ? {} : { fieldsUnread: why }) }
}

/** Told which one is read now, before its call. */
export type Heard = (reading: Pick<JiraReading, 'what' | 'at' | 'total'>) => void

/**
 * `snapshot` with the comments of each issue that has some, one issue after the other: the whole snapshot, or a throw. What
 * `before` holds of an issue that did not change is not asked again, and what is read goes there at once.
 */
export async function withComments(client: JiraClient, site: JiraSite, snapshot: JiraSnapshot, before: Kept, now: () => Date, heard: Heard): Promise<JiraSnapshot> {
  const issues = [snapshot.epic, ...snapshot.stories]
  const whole: SnapshotIssue[] = []
  for (const issue of issues) {
    let comments = issue.comments.total === 0 ? issue.comments : before.commentsOf(issue)
    if (comments === undefined) {
      heard({ what: 'issues', at: whole.length + 1, total: issues.length })
      const at = now().getTime()
      const read = await client.comments(site, issue.id)
      comments = { total: read.total, items: read.comments }
      before.keepComments(issue, at, comments)
    }
    whole.push({ ...issue, comments })
  }
  const [epic = snapshot.epic, ...stories] = whole
  return { ...snapshot, epic, stories }
}

/** `snapshot` with the pages of Confluence its texts link to, but for the fields in `off`: each that was read, and why not of the others. */
export async function withPages(client: JiraClient, site: JiraSite, snapshot: JiraSnapshot, off: readonly string[], before: Kept, heard: Heard): Promise<JiraSnapshot> {
  const pages: SnapshotPage[] = []
  const ids = new Map<string, SnapshotPage>()
  const unread: JiraSnapshot['unread'] = []
  const refs = [...linksIn(snapshot, off).pages.keys()]
  // Why no page of the site can be read: the first refusal says it for the rest.
  let none: string | null = null
  for (const [index, ref] of refs.entries()) {
    if (none !== null || index >= MAX_JIRA_PAGES) {
      unread.push({ ref, why: none ?? TOO_MANY_PAGES })
      continue
    }
    let read = before.page(ref)
    if (read === undefined) {
      heard({ what: 'pages', at: index + 1, total: Math.min(refs.length, MAX_JIRA_PAGES) })
      const answer = await readPage(client, site, ref)
      if ('why' in answer) {
        unread.push({ ref, why: answer.why })
        if (answer.all === true) none = answer.why
        continue
      }
      read = answer
      before.keepPage(ref, answer)
    }
    // A tiny link and an ordinary one may name the same page.
    const same = read.id === null ? undefined : ids.get(read.id)
    if (same !== undefined) {
      same.refs.push(ref)
      continue
    }
    const page = { ...read.page, refs: [ref] }
    pages.push(page)
    ids.set(read.id ?? ref, page)
  }
  return { ...snapshot, pages, unread }
}

export const rowOf = ({ id, key, title, status, updated }: SnapshotIssue): JiraRow => ({ id, key, title, status, updated })

const numbersOf = ({ fields }: SnapshotIssue): { name: string; value: number }[] => fields.flatMap(({ name, value }) => (typeof value === 'number' ? [{ name, value }] : []))

/** What the view shows of `snapshot`. */
export function epicOf(snapshot: JiraSnapshot, choices: JiraChoices = NO_CHOICES): JiraEpic {
  const { epic, stories, site, readAt } = snapshot
  return {
    ...rowOf(epic),
    type: epic.type,
    epic: isJiraEpic(epic.level, stories.length),
    url: `${site}/browse/${epic.key}`,
    readAt,
    stories: stories.map((story) => ({ ...rowOf(story), ...(numbersOf(story).length === 0 ? {} : { numbers: numbersOf(story) }) })),
    context: contextOf(snapshot, choices),
  }
}
