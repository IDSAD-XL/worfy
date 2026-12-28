// What of a Jira snapshot goes to the agents (worfy-jira ticket 03): the one place that decides it, for the request of the
// Reader (./reader.ts) and for the block «What the agents will get» (contextOf) alike.
//
// It takes out the fields the person turned off, every number of the team (story points), the pages only such a field or
// a story that was not chosen links to, and all but the last comments of an issue. The snapshot itself keeps them all.
import { MAX_SCOPED_STORIES, READER_COMMENTS, type JiraContext } from '../../shared/jira/context'
import { linksOf, MAX_JIRA_PAGES, type JiraTextLinks, type LinkedText, type SnapshotPage } from './pages'
import { portionsOf } from './portions'
import { readerInput } from './reader'
import type { JiraSnapshot, SnapshotIssue } from './snapshot'

/** What the person chose about an epic. */
export interface JiraChoices {
  /** The ids of the fields that are off for its project in Jira. */
  off: readonly string[]
  /** The ids of the stories chosen for Scoping, of an epic with more than MAX_SCOPED_STORIES. */
  chosen: readonly string[]
}
export const NO_CHOICES: JiraChoices = Object.freeze({ off: [], chosen: [] })

/** What names a project of Jira: the host of its site, since two sites may both have a `PROJ`, and the key in `PROJ-12`. */
export const projectOf = ({ epic: { key }, site }: { epic: { key: string }; site: string }): string => `${new URL(site).host}/${key.slice(0, key.lastIndexOf('-'))}`

export interface Given {
  site: string
  epic: SnapshotIssue
  stories: SnapshotIssue[]
  /** With the keys of the issues that link each. */
  pages: (SnapshotPage & { keys: string[] })[]
  /** Of all the texts above, the comments the Reader does not get too. */
  links: JiraTextLinks
}

const inUse = (issue: SnapshotIssue, off: readonly string[]): SnapshotIssue => ({ ...issue, fields: issue.fields.filter(({ id, value }) => typeof value === 'string' && !off.includes(id)) })

/** The texts of `issues` that may link a page: descriptions, fields in use and comments. */
function textsOf(issues: readonly SnapshotIssue[]): LinkedText[] {
  return issues.flatMap(({ key, description, fields, comments }) =>
    [description, ...fields.map(({ value }) => String(value)), ...comments.items.map(({ body }) => body)].map((text) => ({ key, text })),
  )
}

/** What the texts of `snapshot` link to, but for the fields in `off`. */
export const linksIn = ({ epic, stories, site }: Pick<JiraSnapshot, 'epic' | 'stories' | 'site'>, off: readonly string[]): JiraTextLinks =>
  linksOf(textsOf([epic, ...stories].map((issue) => inUse(issue, off))), site)

/** The stories of the choice; null while the person has to choose first. */
export function storiesFor({ stories }: Pick<JiraSnapshot, 'stories'>, { chosen }: JiraChoices): SnapshotIssue[] | null {
  if (stories.length <= MAX_SCOPED_STORIES) return stories
  const picked = stories.filter(({ id }) => chosen.includes(id))
  return picked.length === 0 ? null : picked
}

const last = (issue: SnapshotIssue): SnapshotIssue => ({ ...issue, comments: { ...issue.comments, items: issue.comments.items.slice(-READER_COMMENTS) } })

/** What the Reader gets of `snapshot`; all stories count while none of too many is chosen. */
export function given(snapshot: JiraSnapshot, choices: JiraChoices): Given {
  const epic = inUse(snapshot.epic, choices.off)
  const stories = (storiesFor(snapshot, choices) ?? snapshot.stories).map((story) => inUse(story, choices.off))
  const links = linksOf(textsOf([epic, ...stories]), snapshot.site)
  const pages = snapshot.pages.flatMap((page) => {
    const keys = [...new Set(page.refs.flatMap((ref) => links.pages.get(ref)?.keys ?? []))]
    return keys.length === 0 ? [] : [{ ...page, keys }]
  })
  return { site: snapshot.site, epic: last(epic), stories: stories.map(last), pages, links }
}

/** An epic nobody can tell anything of: no request to a model would find out what is wanted. */
export const isEmpty = ({ epic, stories, pages }: Given): boolean =>
  epic.description.trim() === '' && epic.fields.length === 0 && stories.length === 0 && pages.length === 0 && epic.comments.items.every(({ body }) => body.trim() === '')

const DESIGNS = /(?:^|\.)(?:figma\.com|miro\.com|zeplin\.io|invisionapp\.com|sketch\.com|framer\.com|whimsical\.com)$/u
const some = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`

/** What the view says of `snapshot` before and after Start work. */
export function contextOf(snapshot: JiraSnapshot, choices: JiraChoices): JiraContext {
  const goes = given(snapshot, choices)
  const { epic, stories, pages, links } = goes
  const issues = [epic, ...stories]
  const parts = portionsOf(readerInput(goes)).length
  // The count of Jira until the comments themselves were read.
  const takes = ({ comments }: SnapshotIssue): number => Math.min(READER_COMMENTS, comments.items.length === 0 ? comments.total : comments.items.length)
  const fields = new Map<string, JiraContext['fields'][number]>()
  for (const { id, name, value } of [snapshot.epic, ...snapshot.stories].flatMap((issue) => issue.fields)) {
    if (typeof value !== 'string') continue
    const field = fields.get(id) ?? { id, name, issues: 0, on: !choices.off.includes(id) }
    field.issues += 1
    fields.set(id, field)
  }
  return {
    descriptions: issues.filter(({ description }) => description.trim() !== '').length,
    comments: { given: issues.reduce((sum, issue) => sum + takes(issue), 0), read: issues.every(({ comments }) => comments.total === 0 || comments.items.length > 0) },
    long: issues.filter(({ comments }) => comments.total > READER_COMMENTS).map((issue) => ({ key: issue.key, given: takes(issue), total: issue.comments.total })),
    pages: pages.map(({ title }) => ({ title })),
    fields: [...fields.values()],
    unread: unreadOf(snapshot, issues, links),
    ...(parts === 1 ? {} : { parts }),
  }
}

function unreadOf(snapshot: JiraSnapshot, issues: readonly SnapshotIssue[], links: JiraTextLinks): JiraContext['unread'] {
  const read = new Set(snapshot.pages.flatMap(({ refs }) => refs))
  const why = new Map(snapshot.unread.map((each) => [each.ref, each.why]))
  const fields = [...new Set(issues.flatMap(({ unreadFields = [] }) => unreadFields))]
  const files = issues.filter(({ attachments }) => attachments > 0)
  return [
    ...(snapshot.fieldsUnread === undefined ? [] : [{ what: "The team's own fields", why: snapshot.fieldsUnread }]),
    ...fields.map((name) => ({ what: `The field «${name}» (${issues.flatMap(({ key, unreadFields }) => (unreadFields?.includes(name) === true ? [key] : [])).join(', ')})`, why: 'Jira gives its text in a form worfy does not know.' })),
    ...[...links.pages].flatMap(([ref, { name, keys }]) =>
      read.has(ref) ? [] : [{ what: `Page ${name === null ? ref : `«${name}»`} (${keys.join(', ')})`, why: why.get(ref) ?? 'Not read yet: Start work reads it, and so does opening the epic by its key.' }],
    ),
    ...[...links.content.values()].map((kind) => ({
      what: kind === 'address' ? 'A link to Confluence' : `A ${kind} of Confluence`,
      why: kind === 'address' ? 'It names no page worfy can read.' : 'worfy reads pages alone.',
    })),
    ...[...links.others].map(([host, { size }]) =>
      DESIGNS.test(host) ? { what: `${some(size, 'design')} on ${host}`, why: 'worfy reads no designs.' } : { what: `${some(size, 'link')} to ${host}`, why: 'worfy opens the pages of this Confluence alone.' },
    ),
    ...(files.length === 0 ? [] : [{ what: `${some(files.reduce((sum, { attachments }) => sum + attachments, 0), 'attachment')} (${files.map(({ key }) => key).join(', ')})`, why: 'worfy reads no files.' }]),
    ...(links.pictures === 0 ? [] : [{ what: `${some(links.pictures, 'picture')} in the texts`, why: 'worfy reads no pictures.' }]),
  ]
}

/** Why the pages past the most are not read. */
export const TOO_MANY_PAGES = `worfy reads ${MAX_JIRA_PAGES} pages of an epic at most.`
