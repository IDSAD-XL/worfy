// The lists of the group Open epics of the Jira view (worfy-jira tickets 17 and 21): Mine, All, and what a search by words
// found; one part of a list at a time.
//
// - An epic is told by the level of its type, «open» by the category of its status, in the search and once more in the
//   answer: never by a name, which each team chooses.
// - An epic is often nobody's, so Mine goes by the issues too: first the open issues assigned to the person, for what they
//   stand under, then the open epics that are theirs or have one of those keys. A sub-task stands under a story, and its
//   epic is not looked for. A key that is no open epic, or is gone, brings nothing.
// - The newest first, by the time of creation: it never changes, so an epic edited between two pages is on one of them.
// - All the JQL of the group is made here (OPEN_EPICS_JQL). Of an answer only a key of the pattern goes into it, and of
//   what a person typed only words, in quotes.
import { searchWords, type AssignedWork, type OpenEpic, type OpenEpicsList, type OpenEpicsNext } from '../../shared/jira/open-epics'
import { isJiraClosed, JIRA_EPIC_LEVEL, jiraKeySchema } from '../../shared/jira/types'
import { JiraFailed, type JiraClient, type JiraEpicPage, type JiraFailure, type JiraSite } from './client'

const OPEN = `hierarchyLevel = ${JIRA_EPIC_LEVEL} AND statusCategory != Done`
const NEWEST = 'ORDER BY created DESC'
/** `text` as one value of JQL, whatever is in it. */
const quoted = (text: string): string => `"${text.replace(/[\\"]/gu, '\\$&')}"`

export const OPEN_EPICS_JQL = Object.freeze({
  /** The open issues assigned to the person that stand under another one. */
  assigned: `assignee = currentUser() AND statusCategory != Done AND parent IS NOT EMPTY ${NEWEST}`,
  /** The open epics assigned to the person, and those among `keys`. */
  mine: (keys: readonly string[]): string => {
    const among = keys.length === 0 ? '' : ` OR key in (${keys.map((key) => quoted(jiraKeySchema.parse(key))).join(', ')})`
    return `${OPEN} AND (assignee = currentUser()${among}) ${NEWEST}`
  },
  all: `${OPEN} ${NEWEST}`,
  /**
   * The open epics with every one of `words` in the title, each the start of a word there. Tried on a real site on
   * 2026-12-28: Jira does not index small words such as «of». It passes over one beside others, but with a star nothing
   * matches it, nor a word with an apostrophe. So three forms are asked for: every word unfinished, the last one alone,
   * none. In lower case `OR` and `NOT` are words.
   */
  found: (words: readonly string[]): string => {
    const whole = words.join(' ').toLowerCase()
    const forms = new Set([`${whole.replaceAll(' ', '* ')}*`, `${whole}*`, whole])
    return `${OPEN} AND (${[...forms].map((form) => `summary ~ ${quoted(form)}`).join(' OR ')}) ${NEWEST}`
  },
})

/**
 * How long one call for the list may take. It is half of what a call for an epic may: calls go one at a time, and an epic
 * the person asks for by its key waits for the one that is under way.
 */
export const OPEN_EPICS_TIMEOUT_MS = 15_000
/** How many times one press may read the list, each time because the person turned to another place meanwhile (./link.ts). */
export const OPEN_EPICS_READS = 3
/** The most pages of the person's issues Mine looks at, a hundred issues each: the group says so when there are more. */
export const ASSIGNED_PAGES = 5

/** A place in a list. */
export type OpenEpicsAt = Pick<OpenEpicsNext, 'page' | 'work'>

export interface OpenEpicsRead {
  rows: OpenEpic[]
  /** Where the list goes on; null at its end, and after a failure from which it can only start anew. */
  next: OpenEpicsAt | null
  /** Of Mine: how many issues of the person were looked at, when there are more. */
  looked?: number
  /** Why nothing was read. */
  failure?: JiraFailure
}

/** The rows of a page; `work` is what Mine was made of. */
const rowsOf = ({ issues }: JiraEpicPage, site: JiraSite, work?: AssignedWork): OpenEpic[] =>
  issues
    .filter(({ fields }) => fields.issuetype.hierarchyLevel === JIRA_EPIC_LEVEL && !isJiraClosed(fields.status.statusCategory.key))
    .map(({ id, key, fields }) => {
      const yours = fields.assignee !== null && fields.assignee === work?.account ? undefined : work?.under.find((each) => each.key === key)?.issues
      return {
        id,
        key,
        title: fields.summary,
        status: { name: fields.status.name, category: fields.status.statusCategory.key },
        updated: fields.updated,
        url: `${site.url}/browse/${key}`,
        ...(yours === undefined ? {} : { yours }),
      }
    })

/** Why the search failed. A site without the hierarchy of types refuses its field, and Jira's words for it help nobody. */
function reasonOf(error: unknown): JiraFailure {
  if (!(error instanceof JiraFailed)) throw error
  const { failure } = error
  if (failure.kind !== 'refused' || failure.badRequest?.field?.toLowerCase() !== 'hierarchylevel') return failure
  return { kind: 'refused', message: 'This Jira site does not say which issues are epics. Open an issue by its key.' }
}

/** What the open issues assigned to the person stand under, the newest of them first. */
async function assignedWork(client: JiraClient, site: JiraSite): Promise<AssignedWork> {
  // By its id: an issue moves to the next page when another one is made meanwhile.
  const parents = new Map<string, string | undefined>()
  let account: string | null = null
  let token: string | null = null
  for (let read = 0; read < ASSIGNED_PAGES; read++) {
    const page = await client.assigned(site, OPEN_EPICS_JQL.assigned, token)
    for (const { id, fields } of page.issues) {
      parents.set(id, fields.parent?.key)
      account ??= fields.assignee
    }
    token = page.isLast ? null : (page.nextPageToken ?? null)
    if (token === null) break
  }
  const under = new Map<string, number>()
  for (const key of parents.values()) if (key !== undefined) under.set(key, (under.get(key) ?? 0) + 1)
  return { account, under: [...under].map(([key, issues]) => ({ key, issues })), looked: token === null || parents.size === 0 ? null : parents.size }
}

/** The JQL of a list; words that cannot be searched for are a refusal. */
function jqlOf(list: OpenEpicsList, work: AssignedWork | undefined): string {
  switch (list.kind) {
    case 'mine':
      return OPEN_EPICS_JQL.mine(work?.under.map(({ key }) => key) ?? [])
    case 'all':
      return OPEN_EPICS_JQL.all
    case 'found': {
      const search = searchWords(list.words)
      if ('problem' in search) throw new JiraFailed({ kind: 'refused', message: search.problem })
      return OPEN_EPICS_JQL.found(search.words)
    }
  }
}

/** One page of `list`: the one at `from`, or the first. */
export async function readOpenEpics(client: JiraClient, site: JiraSite, list: OpenEpicsList, from: OpenEpicsAt | null): Promise<OpenEpicsRead> {
  try {
    const work = list.kind === 'mine' ? (from?.work ?? (await assignedWork(client, site))) : undefined
    const page = await client.epics(site, jqlOf(list, work), from?.page ?? null, list.kind === 'mine')
    const token = page.isLast ? null : page.nextPageToken
    return {
      rows: rowsOf(page, site, work),
      next: typeof token === 'string' ? { page: token, ...(work === undefined ? {} : { work }) } : null,
      ...(typeof work?.looked === 'number' ? { looked: work.looked } : {}),
    }
  } catch (error) {
    const failure = reasonOf(error)
    // Jira does not take the page token, and never will.
    const anew = failure.kind === 'refused' || failure.kind === 'unknown-form'
    return { rows: [], next: anew ? null : from, failure }
  }
}
