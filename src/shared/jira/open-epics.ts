// The group Open epics of the Jira view (worfy-jira tickets 17 and 21): its three lists, what a part of one holds as it
// goes to the window (src/main/jira/open-epics.ts → src/renderer/jira/OpenEpics.tsx), and how the window puts the parts
// together. A list lives in the memory of the window alone: nothing of it is written, and no model gets it.
import { z } from 'zod'
import { jiraPlaceSchema, jiraStateSchema } from './state'
import { isJiraClosed, jiraKeySchema, jiraRowSchema, type JiraRow } from './types'

/** The most characters and words a search takes: a whole title can be pasted, and Jira lets one have 255 characters. */
export const MAX_SEARCH_TEXT = 255
export const MAX_SEARCH_WORDS = 40

/**
 * `mine` — the open epics the person is the assignee of, and those with an open issue assigned to them; `all` — every open
 * one of the site; `found` — those of them with all of `words`, as the person typed them, in their title. The words may name what one
 * company works on: `place` is the Jira they were typed for, and main asks no other one.
 */
export const openEpicsListSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mine') }),
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('found'), words: z.string().min(1).max(MAX_SEARCH_TEXT), place: jiraPlaceSchema.optional() }),
])
export type OpenEpicsList = z.output<typeof openEpicsListSchema>

/**
 * The words of `text` a search looks for, or why there is none, in words for the person. A word begins with a letter or a
 * digit and has those and the signs that stand inside one: `v2.0`, `don't`, `order_id`. Anything else parts two words, as
 * it does in the index of Jira: a quote, a hyphen, every sign of the syntax of its search. An emoji is no word, nor is the
 * digit of a keycap: Jira may have neither in its index. Main asks this again before it asks Jira.
 */
export function searchWords(text: string): { words: string[] } | { problem: string } {
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(text)) return { problem: 'The text has a tab, a line break or another character that is not seen. Type the words again.' }
  const plain = text.normalize('NFC').replace(/[\d#*]\uFE0F?\u20E3/gu, ' ').replace(/[\uFE0E\uFE0F]/gu, '')
  const words = (plain.match(/[\p{L}\p{Nd}\p{Nl}][\p{L}\p{M}\p{Nd}\p{Nl}._'’]*/gu) ?? []).map((word) => word.replace(/[._'’]+$/u, ''))
  if (words.length === 0) return { problem: 'Type a key, such as PROJ-123, or words of the title of an epic, or paste the address of an issue.' }
  if (text.length > MAX_SEARCH_TEXT || words.length > MAX_SEARCH_WORDS) return { problem: `A search takes ${MAX_SEARCH_WORDS} words and ${MAX_SEARCH_TEXT} characters at most.` }
  return { words }
}

/** A row of the group; `url` is the page of the epic, which names its site when the person opens it. */
export const openEpicSchema = jiraRowSchema.extend({
  url: z.url({ protocol: /^https$/u }),
  /** In Mine, of an epic the person is not the assignee of: how many open issues under it are theirs. */
  yours: z.number().int().positive().optional(),
})
export type OpenEpic = z.output<typeof openEpicSchema>

/** What Mine was made of: the first search, about the open issues assigned to the person. The next page of Mine is of the same work. */
export const assignedWorkSchema = z.object({
  /** The account of the person as those issues name it; null when there is none. */
  account: z.string().nullable(),
  /** What the issues stand under, and how many of them. */
  under: z.array(z.object({ key: jiraKeySchema, issues: z.number().int().positive() })),
  /** How many issues were looked at, when there are more: the newest ones. Null — all of them. */
  looked: z.number().int().positive().nullable(),
})
export type AssignedWork = z.output<typeof assignedWorkSchema>

/** Where a list goes on: the place it was read from, and the page of it. */
export const openEpicsNextSchema = z.object({
  integrationId: z.string(),
  siteId: z.string(),
  page: z.string().min(1),
  /** Of Mine alone: a page is of one search, and that names the epics by their keys. */
  work: assignedWorkSchema.optional(),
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
  /** Of Mine: how many of the person's issues worfy looked at, when there are more. */
  looked: z.number().int().positive().optional(),
})
export type OpenEpics = z.output<typeof openEpicsSchema>

/** `before` with `part` after it. An epic on two pages keeps its first place. */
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
