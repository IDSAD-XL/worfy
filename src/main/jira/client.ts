// Reading Jira for the Jira view (worfy-jira ticket 01; `.scratch/worfy-jira/spec.md`): worfy main calls the tools of the
// Integration «Jira and Confluence» itself, through IntegrationProxy.request, and no model takes part.
//
// - A closed list of five read tools. Any other name is refused here, before the network, whatever the Project's filter
//   of tools says; nothing in this folder writes into Jira.
// - This file alone knows the form of an answer: zod takes the fields worfy uses, ignores the rest, and refuses a
//   missing or mistyped one. An answer of a form it does not know is a refusal, never a guess. The forms were taken on a
//   real site on 2026-12-27 (test/fixtures/jira/). `view: "full"` with a short list of fields is what gives the level
//   of a type and the category of a status.
// - JQL holds a key of the pattern (src/shared/jira/types.ts) and nothing a person or an answer wrote.
import { z } from 'zod'
import { jiraIdSchema, jiraKeySchema, type JiraRef } from '../../shared/jira/types'
import type { IntegrationAnswer } from '../integrations/proxy'
import type { McpToolResult } from '../vendors/mcp'

/** Every tool worfy may call. `getConfluenceContent` waits for ticket 03. */
export const JIRA_READ_TOOLS = Object.freeze(['getAccessibleAtlassianResources', 'searchJiraIssuesUsingJql', 'getJiraIssue', 'listJiraIssueComments', 'getConfluenceContent'] as const)
export type JiraReadTool = (typeof JIRA_READ_TOOLS)[number]

/** How long one call may take: a person waits for it. */
export const JIRA_CALL_TIMEOUT_MS = 30_000
/**
 * Stories a page of a search holds, the most stories worfy reads, and the most calls it makes for them (a server may give
 * a page fewer than it was asked for): past them it stops and says so.
 *
 * What it costs the main thread (Cyrillic text, 2026-12-27; the budget of ADR-0116 is 50 ms): 500 stories of 8000
 * characters 44 ms to write the snapshot and 20 to read it; of 32 000 characters each, the most Jira takes, 141 and 72.
 * The second is over the budget and accepted: no team writes 500 such stories.
 */
export const JIRA_PAGE = 100
export const JIRA_MAX_STORIES = 500
export const JIRA_MAX_PAGES = 20

/** Why Jira was not read. Ticket 04 tells more of them apart. */
export type JiraFailure =
  /** The Integration is off in the Project, or gone from the Machine; the Project may be gone too. */
  | { kind: 'off' }
  | { kind: 'sign-in' }
  | { kind: 'not-found' }
  | { kind: 'unreachable'; message: string }
  | { kind: 'unknown-form'; tool: string; fields: string[] }
  /** `badRequest`: Jira could not take the request itself (400), for example a field the site does not have. */
  | { kind: 'refused'; message: string; badRequest?: true }

export class JiraFailed extends Error {
  constructor(readonly failure: JiraFailure) {
    super(jiraFailureText(failure))
  }
}

/** One line of a text another program wrote. */
const line = (text: string): string => text.replace(/\s+/gu, ' ').trim().slice(0, 300)

/** The failure in the words of the view. */
export function jiraFailureText(failure: JiraFailure): string {
  switch (failure.kind) {
    case 'off':
      return 'The Integration Jira and Confluence is off in this Project.'
    case 'sign-in':
      return 'The sign-in to Jira has ended. Sign in again in Project settings → Integrations.'
    case 'not-found':
      return 'Jira does not show this issue: it was deleted, or it is hidden from you.'
    case 'unreachable':
      return `Jira is not reachable: ${failure.message}`
    case 'unknown-form':
      return 'Jira answered in a form worfy does not know. Nothing was saved.'
    case 'refused':
      return failure.message
  }
}

// ── the forms ─────────────────────────────────────────────────────────────────

/** `2026-12-24T03:25+0200`, as Jira's tools write a time, in ISO 8601 UTC. */
const time = z.string().transform((text, context): string => {
  const parts = /^(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:?\d\d)$/u.exec(text)
  const zone = parts?.[2] ?? ''
  const at = Date.parse(`${parts?.[1] ?? ''}${/^[+-]\d{4}$/u.test(zone) ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone}`)
  if (parts !== null && !Number.isNaN(at)) return new Date(at).toISOString()
  context.addIssue({ code: 'custom', message: 'not a time' })
  return z.NEVER
})

/** Absent and null read the same: Jira leaves an empty field out, or gives null. */
const person = z.object({ displayName: z.string().nullish() }).nullish().transform((who) => who?.displayName ?? null)

const issue = z.object({
  id: jiraIdSchema,
  key: jiraKeySchema,
  fields: z.object({
    summary: z.string(),
    // A site without levels leaves it out; worfy then goes by the children.
    issuetype: z.object({ name: z.string(), hierarchyLevel: z.number().int().nullish() }),
    status: z.object({ name: z.string(), statusCategory: z.object({ key: z.string().min(1) }) }),
    updated: time,
    description: z.string().nullish().transform((text) => text ?? ''),
    reporter: person,
    comment: z.object({ total: z.number().int().nonnegative() }),
  }),
})
export type JiraIssue = z.output<typeof issue>

/** The fields asked for: those of `issue`, and no more. */
const FIELDS = ['summary', 'status', 'issuetype', 'description', 'updated', 'comment', 'reporter']

const resources = z.object({
  resources: z.array(z.object({ cloudId: z.string().min(1).max(100), url: z.url({ protocol: /^https$/u }), products: z.array(z.object({ id: z.string() })) })),
})
const page = z.object({ issues: z.array(issue), isLast: z.boolean(), nextPageToken: z.string().min(1).nullish() })
const comments = z.object({
  total: z.number().int().nonnegative(),
  isLast: z.boolean(),
  comments: z.array(z.object({ id: z.string(), author: person, body: z.string(), created: time })),
})
export type JiraComments = z.output<typeof comments>

const envelope = z.object({ data: z.unknown() })
const refusal = z.object({ error: z.literal(true), message: z.string(), statusCode: z.number().int().optional() })

/** The JSON the text of an answer holds; undefined when the answer has no single text, or the text is no JSON. */
function jsonOf(result: McpToolResult): { text: string; json: unknown } | undefined {
  const texts = result.content.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : []))
  const [text] = texts
  if (text === undefined || texts.length !== 1) return undefined
  try {
    return { text, json: JSON.parse(text) as unknown }
  } catch {
    return { text, json: undefined }
  }
}

/** `result` of `tool` by `schema`; an error of Jira, or a form worfy does not know, throws JiraFailed. */
function parsed<S extends z.ZodType>(tool: JiraReadTool, result: McpToolResult, schema: S): z.output<S> {
  const answer = jsonOf(result)
  const error = refusal.safeParse(answer?.json)
  if (error.success) {
    if (error.data.statusCode === 404) throw new JiraFailed({ kind: 'not-found' })
    if (error.data.statusCode === 401) throw new JiraFailed({ kind: 'sign-in' })
    throw new JiraFailed({ kind: 'refused', message: `Jira refused: ${line(error.data.message)}`, ...(error.data.statusCode === 400 ? { badRequest: true as const } : {}) })
  }
  if (result.isError === true && answer !== undefined && answer.json === undefined) throw new JiraFailed({ kind: 'refused', message: `Jira refused: ${line(answer.text)}` })
  const read = schema.safeParse(result.isError === true ? undefined : envelope.safeParse(answer?.json).data?.data)
  if (read.success) return read.data
  // The names of the fields, never a value of the answer.
  const fields = [...new Set(read.error.issues.map((each) => each.path.filter((part) => typeof part === 'string').join('.')))]
  console.warn(`[jira] ${tool} answered in a form worfy does not know: ${fields.join(', ') || 'the whole answer'}`)
  throw new JiraFailed({ kind: 'unknown-form', tool, fields })
}

// ── the client ────────────────────────────────────────────────────────────────

/** A Jira site the sign-in reaches; `url` is its origin. */
export interface JiraSite {
  id: string
  url: string
}

/** One call to the Integration; it throws JiraFailed `off` when the Project may not use it any more. */
export type JiraCall = (tool: JiraReadTool, args: Record<string, unknown>) => Promise<IntegrationAnswer>

export class JiraClient {
  constructor(private readonly call: JiraCall) {}

  /** The answer of `tool` by `schema`. A name outside the list never reaches `call`. */
  async read<S extends z.ZodType>(tool: JiraReadTool, args: Record<string, unknown>, schema: S): Promise<z.output<S>> {
    if (!JIRA_READ_TOOLS.includes(tool)) throw new Error(`worfy does not call ${String(tool)}: it only reads Jira`)
    const answer = await this.call(tool, args)
    if (answer.ok) return parsed(tool, answer.result, schema)
    const { failure } = answer
    switch (failure.kind) {
      case 'sign-in':
        throw new JiraFailed({ kind: 'sign-in' })
      case 'gone':
        throw new JiraFailed({ kind: 'off' })
      case 'service':
        throw new JiraFailed({ kind: 'refused', message: `Jira refused: ${line(failure.message)}` })
      case 'timeout':
        throw new JiraFailed({ kind: 'unreachable', message: 'it did not answer in time.' })
      case 'expired':
        throw new JiraFailed({ kind: 'unreachable', message: 'it ended the connection twice in a row.' })
      case 'call':
      case 'connection':
        throw new JiraFailed({ kind: 'unreachable', message: line(failure.message) })
    }
  }

  /** The Jira sites of the sign-in. */
  async sites(): Promise<JiraSite[]> {
    const answer = await this.read('getAccessibleAtlassianResources', {}, resources)
    return answer.resources.filter((each) => each.products.some((product) => product.id === 'jira')).map((each) => ({ id: each.cloudId, url: new URL(each.url).origin }))
  }

  /** One issue; `idOrKey` is of the pattern of an id or a key. */
  issue(site: JiraSite, idOrKey: string): Promise<JiraIssue> {
    return this.read('getJiraIssue', { cloudId: site.id, issueIdOrKey: idOrKey, view: 'full', fields: FIELDS }, issue)
  }

  /**
   * Every issue under `key`, in the team's order, all pages. Too many of them is a refusal: none is dropped in silence.
   * `rank` is a field of Jira Software: a site without it refuses the search, and the oldest issue then goes first.
   */
  async children(site: JiraSite, key: JiraRef['key']): Promise<JiraIssue[]> {
    const under = `parent = "${jiraKeySchema.parse(key)}" ORDER BY`
    try {
      return await this.search(site, `${under} rank`)
    } catch (error) {
      if (!(error instanceof JiraFailed && error.failure.kind === 'refused' && error.failure.badRequest === true)) throw error
      return this.search(site, `${under} created`)
    }
  }

  private async search(site: JiraSite, jql: string): Promise<JiraIssue[]> {
    const found = new Map<string, JiraIssue>()
    let token: string | undefined
    for (let read = 0; read < JIRA_MAX_PAGES; read++) {
      const answer = await this.read('searchJiraIssuesUsingJql', { cloudId: site.id, jql, maxResults: JIRA_PAGE, view: 'full', fields: FIELDS, ...(token === undefined ? {} : { nextPageToken: token }) }, page)
      for (const each of answer.issues) found.set(each.id, each)
      if (found.size > JIRA_MAX_STORIES || (found.size === JIRA_MAX_STORIES && !answer.isLast)) {
        throw new JiraFailed({ kind: 'refused', message: `This issue has more than ${JIRA_MAX_STORIES} issues under it: worfy does not read that many.` })
      }
      if (answer.isLast) return [...found.values()]
      if (typeof answer.nextPageToken !== 'string' || answer.nextPageToken === token) throw new JiraFailed({ kind: 'unknown-form', tool: 'searchJiraIssuesUsingJql', fields: ['nextPageToken'] })
      token = answer.nextPageToken
    }
    throw new JiraFailed({ kind: 'refused', message: `Jira gave the issues under this one in more than ${JIRA_MAX_PAGES} parts: worfy stopped reading.` })
  }

  /** The first answer of comments of issue `id`; the rest of its pages are ticket 03's. */
  comments(site: JiraSite, id: string): Promise<JiraComments> {
    return this.read('listJiraIssueComments', { cloudId: site.id, issueIdOrKey: id }, comments)
  }
}
