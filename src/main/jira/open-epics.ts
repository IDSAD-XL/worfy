// The group Open epics of the Jira view (worfy-jira ticket 17): the open epics of the site, one part at a time.
//
// - An epic is told by the level of its type, «open» by the category of its status, in the search and once more in the
//   answer: never by a name, which each team chooses.
// - Two searches, one after the other: the epics the person is the assignee, the reporter or a watcher of, then every open
//   one. The second gives the first ones again, and the window drops them (withPart): «not mine» in JQL leaves out the
//   epics without an assignee, and nobody would see that they are missing.
// - The newest first, by the time of creation: it never changes, so an epic edited between two pages is on one of them.
// - The JQL is these constants. Nothing a person typed or Jira answered goes into it.
import { isJiraClosed, JIRA_EPIC_LEVEL } from '../../shared/jira/types'
import type { OpenEpic, OpenEpicsNext } from '../../shared/jira/open-epics'
import { JiraFailed, type JiraClient, type JiraEpicPage, type JiraFailure, type JiraSite } from './client'

const OPEN = `hierarchyLevel = ${JIRA_EPIC_LEVEL} AND statusCategory != Done`
const NEWEST = 'ORDER BY created DESC'
export const OPEN_EPICS_JQL = Object.freeze({
  own: `${OPEN} AND (assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser()) ${NEWEST}`,
  all: `${OPEN} ${NEWEST}`,
})

/**
 * How long one call for the list may take. It is half of what a call for an epic may: calls go one at a time, and an epic
 * the person asks for by its key waits for the one that is under way.
 */
export const OPEN_EPICS_TIMEOUT_MS = 15_000
/** How many times one press may read the list, each time because the person turned to another place meanwhile (./link.ts). */
export const OPEN_EPICS_READS = 3

/** A place in the list: a search and a page of it. */
export type OpenEpicsAt = Pick<OpenEpicsNext, 'search' | 'page'>
export const FROM_THE_TOP: OpenEpicsAt = Object.freeze({ search: 'own', page: null })

export interface OpenEpicsRead {
  rows: OpenEpic[]
  /** Where the list goes on; null at its end, and after a failure from which it can only start anew. */
  next: OpenEpicsAt | null
  /** What stopped the reading after `rows`. */
  failure?: JiraFailure
}

const rowsOf = ({ issues }: JiraEpicPage, site: JiraSite): OpenEpic[] =>
  issues
    .filter(({ fields }) => fields.issuetype.hierarchyLevel === JIRA_EPIC_LEVEL && !isJiraClosed(fields.status.statusCategory.key))
    .map(({ id, key, fields }) => ({
      id,
      key,
      title: fields.summary,
      status: { name: fields.status.name, category: fields.status.statusCategory.key },
      updated: fields.updated,
      url: `${site.url}/browse/${key}`,
    }))

/** Why the search failed. A site without the hierarchy of types refuses its field, and Jira's words for it help nobody. */
function reasonOf(error: unknown): JiraFailure {
  if (!(error instanceof JiraFailed)) throw error
  const { failure } = error
  if (failure.kind !== 'refused' || failure.badRequest?.field?.toLowerCase() !== 'hierarchylevel') return failure
  return { kind: 'refused', message: 'This Jira site does not say which issues are epics. Open an issue by its key.' }
}

/** The part of the list at `from`: one page, and with the last page of the person's own epics the first page of all. */
export async function readOpenEpics(client: JiraClient, site: JiraSite, from: OpenEpicsAt): Promise<OpenEpicsRead> {
  const rows: OpenEpic[] = []
  let at = from
  for (;;) {
    let page: JiraEpicPage
    try {
      page = await client.epics(site, OPEN_EPICS_JQL[at.search], at.page)
    } catch (error) {
      const failure = reasonOf(error)
      // Nothing was read yet, or Jira does not take the page token and never will.
      const anew = (at.search === 'own' && at.page === null) || failure.kind === 'refused' || failure.kind === 'unknown-form'
      return { rows, next: anew ? null : at, failure }
    }
    rows.push(...rowsOf(page, site))
    if (!page.isLast) return { rows, next: { ...at, page: page.nextPageToken ?? null } }
    if (at.search === 'all') return { rows, next: null }
    at = { search: 'all', page: null }
  }
}
