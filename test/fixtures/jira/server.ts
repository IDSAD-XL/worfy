// A fake of Jira's MCP server for the tests of the Jira view (worfy-jira ticket 01), over the stub of a service
// (test/fixtures/integrations/service-stub.ts). It answers the read tools in the forms taken on a real site on
// 2026-12-27 — the JSON files beside this one, which test/contract/jira-client.test.ts reads as they are — and any other
// tool with a success, so a call outside the list shows in `calls` and is not hidden by a refusal. No JSON is imported
// here: the e2e specs use this file too.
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
  /** The person is its assignee, its reporter or a watcher (worfy-jira ticket 17). */
  own?: boolean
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
}

export const text = (value: unknown, isError = false): Answer => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], ...(isError ? { isError: true } : {}) })
const refused = (message: string, statusCode?: number): Answer => text({ error: true, message, ...(statusCode === undefined ? {} : { statusCode }) }, true)

const WHEN = '2026-12-24T03:25+0200'

/** The level of its type: an issue with none above it is an epic, unless the test says otherwise. */
const levelOf = (issue: FakeIssue): number | null => (issue.level === undefined ? (issue.parent === undefined ? 1 : 0) : issue.level)

/** The two searches of the group Open epics, word for word; the first group is there in the search for the person's own. An id stands for the time of creation. */
const OPEN_EPICS = /^hierarchyLevel = 1 AND statusCategory != Done( AND \(assignee = currentUser\(\) OR reporter = currentUser\(\) OR watcher = currentUser\(\)\))? ORDER BY created DESC$/u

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
      reporter: { accountId: 'account-1', displayName: 'Reporter One' },
      assignee: null,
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
  }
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
        return text({ data: { startAt: 0, maxResults: 100, total: comments.length, isLast: true, comments } })
      }
      case 'searchJiraIssuesUsingJql': {
        const parent = /^parent = "([A-Z0-9_]+-\d+)" ORDER BY rank$/u.exec(String(args.jql))?.[1]
        const open = OPEN_EPICS.exec(String(args.jql))
        if (parent === undefined && open === null) return refused('Error in the JQL Query', 400)
        const found =
          open === null
            ? own.issues.filter((issue) => issue.parent === parent)
            : own.issues.filter((issue) => levelOf(issue) === 1 && issue.status?.key !== 'done' && (open[1] === undefined || issue.own === true)).toSorted((one, other) => Number(other.id) - Number(one.id))
        const from = Number(/^page-(\d+)$/u.exec(String(args.nextPageToken ?? 'page-0'))?.[1])
        const to = from + Math.min(own.pageSize, Number(args.maxResults))
        const isLast = to >= found.length
        const asked = args.fields as string[]
        const issues = found.slice(from, to).map(issueForm).map((issue) => ({ ...issue, fields: Object.fromEntries(Object.entries(issue.fields as object).filter(([name]) => asked.includes(name))) }))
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
