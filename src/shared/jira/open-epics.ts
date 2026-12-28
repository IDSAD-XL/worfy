// The group Open epics of the Jira view (worfy-jira ticket 17): what a part of the list holds as it goes to the window
// (src/main/jira/open-epics.ts → src/renderer/jira/OpenEpics.tsx), and how the window puts the parts together. The list
// lives in the memory of the window alone: nothing of it is written, and no model gets it.
import { z } from 'zod'
import { jiraStateSchema } from './state'
import { isJiraClosed, jiraRowSchema, type JiraRow } from './types'

/** A row of the group; `url` is the page of the epic, which names its site when the person opens it. */
export const openEpicSchema = jiraRowSchema.extend({ url: z.url({ protocol: /^https$/u }) })
export type OpenEpic = z.output<typeof openEpicSchema>

/** Where the list goes on: the place it was read from, the search, and the page of it; null — the first page. */
export const openEpicsNextSchema = z.object({
  integrationId: z.string(),
  siteId: z.string(),
  /** `own` — the epics the person is the assignee, the reporter or a watcher of; `all` — every open one, those among them. */
  search: z.enum(['own', 'all']),
  page: z.string().min(1).nullable(),
})
export type OpenEpicsNext = z.output<typeof openEpicsNextSchema>

export const openEpicsSchema = z.object({
  /** `ready`, or why the reading stopped after `rows`; `no-integration` as in the rest of the view. */
  state: jiraStateSchema,
  /** The part starts the list anew: what the window had before it goes. */
  first: z.boolean(),
  rows: z.array(openEpicSchema),
  /** What «Show more» asks for, and «Try again» after a failure; null — the end, or a list to start anew. */
  next: openEpicsNextSchema.nullable(),
})
export type OpenEpics = z.output<typeof openEpicsSchema>

/** `before` with `part` after it. An epic on two pages, or found by both searches, keeps its first place. */
export function withPart(before: readonly OpenEpic[], part: Pick<OpenEpics, 'first' | 'rows'>): OpenEpic[] {
  const rows = new Map((part.first ? [] : before).map((row) => [row.id, row]))
  for (const row of part.rows) rows.set(row.id, row)
  return [...rows.values()]
}

/** The rows the group shows: without the epics In work, which have a row of their own. */
export const openRows = (rows: readonly OpenEpic[], inWork: readonly JiraRow[]): OpenEpic[] => rows.filter((row) => !inWork.some(({ id }) => id === row.id))

/** The site of an epic, by its page. */
export const siteOf = ({ url }: Pick<OpenEpic, 'url'>): string => new URL(url).origin

/** `rows` after the person opened `issue`: an epic closed since the list was read leaves it, any other has its new words. */
export function withOpened(rows: readonly OpenEpic[], issue: OpenEpic): readonly OpenEpic[] {
  // Another site may have an epic of the same number.
  const listed = rows.find((row) => row.id === issue.id && siteOf(row) === siteOf(issue))
  // What is on the screen may come from the disk, and be older than the list.
  if (listed === undefined || listed.updated > issue.updated) return rows
  const { key, title, status, updated, url } = issue
  return isJiraClosed(status.category) ? rows.filter((row) => row !== listed) : rows.map((row) => (row === listed ? { ...row, key, title, status, updated, url } : row))
}
