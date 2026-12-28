// A fake of Jira's MCP server for the tests of the Jira view (worfy-jira ticket 01), over the stub of a service
// (test/fixtures/integrations/service-stub.ts). It answers the read tools in the forms taken on a real site on
// 2026-12-27 — the JSON files beside this one, which test/contract/jira-client.test.ts reads as they are — and any other
// tool with a success, so a call outside the list shows in `calls` and is not hidden by a refusal. No JSON is imported
// here: the e2e specs use this file too.
//
// Two forms are no answer of a real site (worfy-jira ticket 03). A page of Confluence that was read: the test site has no
// Confluence, so pageForm follows the description of the tool getConfluenceContent, in the envelope of Jira's tools; the
// refusal of a site without Confluence is a real one. And the list of files of an issue (`attachment`).
import { startServiceStub, type ServiceStub, type StubRefusal, type StubTool } from '../integrations/service-stub'

/** In two parts: the check for personal data takes a whole one for a real token. */
export const JIRA_TOKEN = ['tok-jira', '41c7a2e9'].join('-')
/** Of the same account, signed in once more. */
export const JIRA_TOKEN_AGAIN = ['tok-jira', '7be05d13'].join('-')
export const SITE = { cloudId: '00000000-0000-4000-8000-0000000000c1', url: 'https://example.atlassian.net' }
export const OTHER_SITE = { cloudId: '00000000-0000-4000-8000-0000000000c2', url: 'https://second.atlassian.net' }

export interface FakeIssue {
  id: string
  key: string
  summary: string
  /** The key of the issue above. */
  parent?: string
  type?: string
  /** null: the site gives no level. */
  level?: number | null
  status?: { name: string; key: string }
  description?: string
  updated?: string
  comments?: string[]
  /** The team's own fields by their names: a value, or none. The ids are counted from 10_100 in the order of all names. */
  fields?: Record<string, unknown>
  /** How many files it has. */
  attachments?: number
  /** Who it is assigned to: `me` — the person of the sign-in (worfy-jira ticket 21). */
  assignee?: 'me' | 'other'
  /** The person is its reporter and a watcher: no search of worfy asks for that. */
  follows?: boolean
}

/** A page of Confluence by what a link names it by: its id, or the key of a tiny link. */
export interface FakePage {
  id: string
  tiny?: string
  title: string
  body: string
  version?: number
}

type Answer = Record<string, unknown>

export interface FakeJira extends ServiceStub {
  /** Every `tools/call` that came in, with its arguments. */
  calls: { tool: string; args: Record<string, unknown> }[]
  issues: FakeIssue[]
  sites: { cloudId: string; url: string }[]
  /** Answers `tool` in place of the fake, or leaves it to the fake by returning undefined. */
  answer: ((tool: string, args: Record<string, unknown>) => Answer | undefined | Promise<Answer | undefined>) | undefined
  /** Fails a request before any tool answers it: an HTTP error, an error of the protocol, a cut connection (worfy-jira ticket 04). */
  refuse: ((method: string, tool: string | undefined) => StubRefusal | undefined) | undefined
  /** The answer of a call, without the server between. */
  reply: (tool: string, args: Record<string, unknown>) => Promise<Answer>
  /** How many issues a page of a search holds at most. */
  pageSize: number
  /** How many comments an answer of listJiraIssueComments holds at most. */
  commentPage: number
  pages: FakePage[]
}

export const text = (value: unknown, isError = false): Answer => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], ...(isError ? { isError: true } : {}) })
const refused = (message: string, statusCode?: number): Answer => text({ error: true, message, ...(statusCode === undefined ? {} : { statusCode }) }, true)

const WHEN = '2026-12-24T03:25+0200'

/** A page as getConfluenceContent may give it: no real answer, see above. */
export const pageForm = ({ id, title, body, version }: FakePage): Record<string, unknown> => ({
  id,
  type: 'page',
  title,
  ...(version === undefined ? {} : { version: { number: version } }),
  body: { format: 'markdown', value: body },
  metadata: { titleEmoji: null },
})

/** What a site without Confluence answers, as taken on 2026-12-27 (getConfluenceContent--site-without-confluence.json). */
export const NO_CONFLUENCE = "getConfluenceContent failed: 404. This site probably doesn't have Confluence, so retrying with the same cloudId is unlikely to help. Use the cloudId of a site that has Confluence, or ask the user which site to use."

/** The level of its type: an issue with none above it is an epic, unless the test says otherwise. */
const levelOf = (issue: FakeIssue): number | null => (issue.level === undefined ? (issue.parent === undefined ? 1 : 0) : issue.level)

/** The searches of the group Open epics, word for word: a text beside a value in quotes is a refusal, as Jira gives one. */
const ASSIGNED = 'assignee = currentUser() AND statusCategory != Done AND parent IS NOT EMPTY ORDER BY created DESC'
const OPEN_EPICS = /^hierarchyLevel = 1 AND statusCategory != Done(?<mine> AND \(assignee = currentUser\(\)(?: OR key in \((?<keys>"[A-Z][A-Z0-9_]*-\d+"(?:, "[A-Z][A-Z0-9_]*-\d+")*)\))?\))?(?: AND \(?(?<words>summary ~ "(?:[^"\\]|\\["\\])+"(?: OR summary ~ "(?:[^"\\]|\\["\\])+")*)\)?)? ORDER BY created DESC$/u

/** Words Jira does not index, of the list of Lucene: tried with «the», «of», «to» and «and». */
const STOP_WORDS = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'if', 'in', 'into', 'is', 'it', 'no', 'not', 'of', 'on', 'or', 'such', 'that', 'the', 'their', 'then', 'there', 'these', 'they', 'this', 'to', 'was', 'will', 'with'])

/**
 * Whether one condition `summary ~ "…"` is true of a title, as tried on a real site on 2026-12-28: a stop word is passed over
 * beside others and never found alone; with a star it is a word like any other, which no title has. A word without a star is
 * found by its stem, `customer's` in «customers» and «custom» too; with one it is the start of a word, and `customer's*` finds
 * nothing. A part of a Japanese title is found from its middle.
 */
function titleHas(summary: string, condition: string): boolean {
  const title = summary.toLowerCase().split(/[^\p{L}\p{M}\p{N}._'’]+/u).filter((word) => !STOP_WORDS.has(word)).map((word) => word.replace(/['’]s$/u, ''))
  const asked = condition.toLowerCase().split(' ').filter((word) => !STOP_WORDS.has(word))
  const begins = (word: string, start: string): boolean => (JAPANESE.test(start) ? word.includes(start) : word.startsWith(start))
  return asked.length > 0 && asked.every((word) => title.some((each) => (word.endsWith('*') ? begins(each, word.slice(0, -1)) : stemOf(each) === stemOf(word))))
}

const JAPANESE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u

/** The stem of an English word, as far as the tests need one. */
const stemOf = (word: string): string => word.replace(/['’]s$/u, '').replace(/s$/u, '').replace(/er$/u, '')

/** The issues a search of the group finds, the newest first: an id stands for the time of creation. Undefined — it is another search. */
function openEpicsFound(issues: readonly FakeIssue[], jql: string): FakeIssue[] | undefined {
  const open = issues.filter((issue) => issue.status?.key !== 'done').toSorted((one, other) => Number(other.id) - Number(one.id))
  if (jql === ASSIGNED) return open.filter((issue) => issue.assignee === 'me' && issue.parent !== undefined)
  const { groups } = OPEN_EPICS.exec(jql) ?? {}
  if (groups === undefined) return undefined
  const keys = [...(groups.keys ?? '').matchAll(/"([^"]+)"/gu)].map((each) => each[1])
  const conditions = [...(groups.words ?? '').matchAll(/summary ~ "(.+?)"/gu)].map((each) => each[1] ?? '')
  return open.filter((issue) => levelOf(issue) === 1 && (groups.mine === undefined || issue.assignee === 'me' || keys.includes(issue.key)) && (groups.words === undefined || conditions.some((each) => titleHas(issue.summary, each))))
}

/** An issue as getJiraIssue and a search give it. */
export function issueForm(issue: FakeIssue): Record<string, unknown> {
  const status = issue.status ?? { name: 'To Do', key: 'new' }
  const level = levelOf(issue)
  return {
    id: issue.id,
    key: issue.key,
    fields: {
      summary: issue.summary,
      issuetype: { id: '10000', name: issue.type ?? (issue.parent === undefined ? 'Epic' : 'Story'), ...(level === null ? {} : { hierarchyLevel: level }) },
      description: issue.description ?? null,
      comment: { total: issue.comments?.length ?? 0 },
      ...(issue.attachments === undefined ? {} : { attachment: Array.from({ length: issue.attachments }, (_, at) => ({ id: String(at + 1), filename: `file-${at + 1}.png` })) }),
      reporter: { accountId: 'account-1', displayName: 'Reporter One' },
      // As a real site gives a reporter; an assignee was seen as null alone.
      assignee: issue.assignee === undefined ? null : { accountId: `account-${issue.assignee}`, displayName: 'Assignee One' },
      // As taken on 2026-12-28: without the level of its type.
      ...(issue.parent === undefined ? {} : { parent: { key: issue.parent, fields: { summary: 'The issue above', status: { name: 'To Do', statusCategory: { key: 'new', name: 'To Do' } }, issuetype: { name: 'Epic' } } } }),
      updated: issue.updated ?? WHEN,
      status: { name: status.name, id: '10033', statusCategory: { key: status.key, name: status.name } },
    },
  }
}

/** The epic ST-1 with three stories, the second one closed. */
export const EPIC: readonly FakeIssue[] = [
  { id: '10056', key: 'ST-1', summary: 'Export of reports to CSV and PDF', description: 'A user downloads any report as a file.', comments: ['Decision: the separator stays a comma.'] },
  { id: '10057', key: 'ST-2', parent: 'ST-1', summary: 'Download the orders report as CSV' },
  { id: '10058', key: 'ST-3', parent: 'ST-1', summary: 'Download the orders report as PDF', status: { name: 'Shipped', key: 'done' }, comments: ['The font is ready.', 'Checked on a phone.'] },
  { id: '10059', key: 'ST-4', parent: 'ST-1', summary: 'Delete a file after 7 days', status: { name: 'In review', key: 'indeterminate' } },
]

const listed = (name: string, reads: boolean): StubTool => ({ name, description: name, inputSchema: { type: 'object' }, annotations: { readOnlyHint: reads } })
/** Some of the tools the service lists, two that write among them. */
export const JIRA_TOOLS: readonly StubTool[] = [
  ...['getAccessibleAtlassianResources', 'searchJiraIssuesUsingJql', 'getJiraIssue', 'listJiraIssueComments', 'getConfluenceContent', 'atlassianUserInfo'].map((name) => listed(name, true)),
  listed('createJiraIssue', false),
  listed('editJiraIssue', false),
]

export async function startFakeJira(tools: readonly StubTool[] = JIRA_TOOLS): Promise<FakeJira> {
  const own = {
    calls: [] as FakeJira['calls'],
    issues: EPIC.map((issue) => ({ ...issue })),
    sites: [SITE],
    answer: undefined as FakeJira['answer'],
    refuse: undefined as FakeJira['refuse'],
    pageSize: 2,
    commentPage: 100,
    pages: [] as FakePage[],
  }
  const names = (): string[] => [...new Set(own.issues.flatMap((issue) => Object.keys(issue.fields ?? {})))]
  /** The own fields as the view `evidence` gives them: an empty one has its id alone. */
  const customFields = (issue: FakeIssue): Record<string, unknown> =>
    Object.fromEntries(Object.entries(issue.fields ?? {}).map(([name, value]) => [name, { id: `customfield_${10_100 + names().indexOf(name)}`, ...(value === null ? {} : { value }) }]))
  const reply = (tool: string, args: Record<string, unknown>): Answer => {
    if (tool === 'getAccessibleAtlassianResources') {
      return text({ data: { resources: own.sites.map((site) => ({ ...site, products: [{ id: 'jira', access: 'read-write' }] })) } })
    }
    if (!own.sites.some((site) => site.cloudId === args.cloudId)) return refused(`Cloud id: ${String(args.cloudId)} isn't explicitly granted by the user.`)
    const found = own.issues.find((issue) => issue.id === args.issueIdOrKey || issue.key === args.issueIdOrKey)
    switch (tool) {
      case 'getJiraIssue':
        return found === undefined ? refused(`Issue "${String(args.issueIdOrKey)}" not found`, 404) : text({ data: issueForm(found) })
      case 'listJiraIssueComments': {
        if (found === undefined) return refused(`Issue "${String(args.issueIdOrKey)}" not found`, 404)
        const comments = (found.comments ?? []).map((body, index) => ({ id: String(20_000 + index), author: { displayName: 'Reporter One' }, body, created: WHEN }))
        const from = Number(args.startAt ?? 0)
        const to = from + own.commentPage
        return text({ data: { startAt: from, maxResults: own.commentPage, total: comments.length, isLast: to >= comments.length, comments: comments.slice(from, to) } })
      }
      case 'getConfluenceContent': {
        const page = own.pages.find(({ id, tiny }) => id === args.contentId || (tiny !== undefined && tiny === args.contentId))
        return page === undefined ? refused('getConfluenceContent failed: 404. The content was not found, or you may not see it.', 404) : text({ data: pageForm(page) })
      }
      case 'searchJiraIssuesUsingJql': {
        const parent = /^parent = "([A-Z0-9_]+-\d+)" ORDER BY rank$/u.exec(String(args.jql))?.[1]
        // The own fields: a search of its own, in pages like the others.
        const whole = args.view === 'evidence' ? /^key = "([A-Z0-9_]+-\d+)" OR parent = "\1" ORDER BY created$/u.exec(String(args.jql))?.[1] : undefined
        const open = openEpicsFound(own.issues, String(args.jql))
        if (parent === undefined && open === undefined && whole === undefined) return refused('Error in the JQL Query', 400)
        const found = open ?? own.issues.filter((issue) => (whole === undefined ? issue.parent === parent : issue.key === whole || issue.parent === whole))
        const from = Number(/^page-(\d+)$/u.exec(String(args.nextPageToken ?? 'page-0'))?.[1])
        const to = from + Math.min(own.pageSize, Number(args.maxResults))
        const isLast = to >= found.length
        const asked = args.fields as string[]
        const rows = found.slice(from, to)
        const issues = whole !== undefined ? rows.map((issue) => ({ id: issue.id, key: issue.key, fields: { summary: issue.summary, customFields: customFields(issue) } })) : rows.map(issueForm).map((issue) => ({ ...issue, fields: Object.fromEntries(Object.entries(issue.fields as object).filter(([name]) => asked.includes(name))) }))
        return text({ data: { issues, isLast, ...(isLast ? {} : { nextPageToken: `page-${to}` }) } })
      }
      default:
        return text({ data: { done: true } })
    }
  }
  const answered = async (tool: string, args: Record<string, unknown>): Promise<Answer> => {
    own.calls.push({ tool, args })
    return (await own.answer?.(tool, args)) ?? reply(tool, args)
  }
  return Object.assign(own, { reply: answered }, await startServiceStub({ bearer: { [JIRA_TOKEN]: 'jira', [JIRA_TOKEN_AGAIN]: 'jira' }, tools, answer: answered, refuse: (method, tool) => own.refuse?.(method, tool) }))
}
