// Reading Jira for the Jira view (worfy-jira ticket 01; `.scratch/worfy-jira/spec.md`): worfy main calls the tools of the
// Integration «Jira and Confluence» itself, through IntegrationProxy.request, and no model takes part.
//
// - A closed list of five read tools. Any other name is refused here, before the network, whatever the Project's filter
//   of tools says; nothing in this folder writes into Jira.
// - This file alone knows the form of an answer: zod takes the fields worfy uses, ignores the rest, and refuses a
//   missing or mistyped one. An answer of a form it does not know is a refusal, never a guess. The forms were taken on a
//   real site on 2026-12-27 (test/fixtures/jira/). `view: "full"` with a short list of fields is what gives the level
//   of a type and the category of a status.
// - JQL holds keys of the pattern (src/shared/jira/types.ts) and nothing else of an answer. The words a person searches for
//   go into it in ./open-epics.ts alone.
import { z } from 'zod'
import { jiraIdSchema, jiraKeySchema, type JiraRef } from '../../shared/jira/types'
import type { IntegrationAnswer } from '../integrations/proxy'
import type { McpToolResult } from '../vendors/mcp'

/** Every tool worfy may call. */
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
/** The most calls for the comments of one issue, a hundred comments each: Jira itself keeps 5000 at most. */
export const JIRA_MAX_COMMENT_PAGES = 100
/** Epics a page of the group Open epics holds: the size the answer was taken with on a real site. */
export const JIRA_EPICS_PAGE = 50
/** Issues of the person a page of the search for them holds: two short fields of each. */
export const JIRA_ASSIGNED_PAGE = 100

/** Why Jira was not read: the table of failures in the spec (worfy-jira ticket 04). */
export type JiraFailure =
  /** The Integration is off in the Project, or gone from the Machine; the Project may be gone too. */
  | { kind: 'off' }
  | { kind: 'sign-in' }
  | { kind: 'not-found' }
  /** No network, no answer, or an error of the server itself. */
  | { kind: 'unreachable' }
  /** An administrator closed Jira, or `tool`, to this sign-in. */
  | { kind: 'closed'; tool: JiraReadTool }
  /** Jira asks to wait: `waitMs` as its answer says, `until` when ./pace.ts worked the time out. */
  | { kind: 'limit'; waitMs?: number; until?: string }
  /** `fields` — the names of worfy's own form that were missing or mistyped, never a value of the answer. */
  | { kind: 'unknown-form'; tool: JiraReadTool; fields: string[] }
  /**
   * `badRequest`: Jira could not take the request itself (400); `field` is the one it names, for example one the site does
   * not have. `tool`: a refusal without a status, which may also mean that the tool is closed (./link.ts asks).
   */
  | { kind: 'refused'; message: string; badRequest?: { field: string | null }; tool?: JiraReadTool }

/** What a refusal inside an answer said itself; there is none when the request failed before the tool answered. */
export interface Said {
  message: string
  statusCode?: number | undefined
}

export class JiraFailed extends Error {
  constructor(
    readonly failure: JiraFailure,
    readonly said?: Said,
  ) {
    super(jiraFailureText(failure))
  }
}

/** One line of a text another program wrote. */
const line = (text: string): string => text.replace(/\s+/gu, ' ').trim().slice(0, 300)

/** `14:32` on this Machine, with the day when it is not the day of `now`. */
function clock(iso: string, now: Date): string {
  const at = new Date(iso)
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return at.toDateString() === now.toDateString() ? time : `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`
}

/**
 * The failure in the words of the view; `readAt` — when the epic still on the screen was read. `kept` — a pause from the
 * disk, which has no «Try again»: the words then name what asks Jira again.
 */
export function jiraFailureText(failure: JiraFailure, now = new Date(), readAt: string | null = null, kept = false): string {
  const again = `open ${readAt === null ? 'an' : 'the'} epic by its key.`
  switch (failure.kind) {
    case 'off':
      return 'The Integration Jira and Confluence is off in this Project.'
    case 'sign-in':
      return 'Jira does not take the sign-in any more. Sign in to Jira in Project settings → Integrations.'
    case 'not-found':
      return 'Deleted, or hidden from you: Jira does not show this issue. worfy deletes nothing of what it keeps.'
    case 'unreachable':
      if (readAt !== null) return `Jira is not reachable. Showing what was read at ${clock(readAt, now)}.${kept ? ` To ask Jira again, ${again}` : ''}`
      return `Jira is not reachable. Check the network, then ${kept ? again : 'try again.'}`
    case 'closed':
      return `Jira does not let worfy use the tool ${failure.tool}. An administrator of your Atlassian organization can open it.${kept ? ` After that, ${again}` : ''}`
    case 'limit':
      return failure.until === undefined ? 'Jira asks to wait.' : `Jira asks to wait until ${clock(failure.until, now)}.`
    case 'unknown-form':
      return `Jira answered in a form worfy does not know. Nothing was saved, and what was read before stays.${kept ? ` To ask Jira again, ${again}` : ''}`
    case 'refused':
      return failure.message
  }
}

/** What «Copy report» copies: the tool and the names of the fields. No value of the answer, no address, no text of the team. */
export const jiraFormReport = (tool: string, fields: readonly string[]): string =>
  `worfy could not read an answer of Jira.\nTool: ${tool}\nFields: ${fields.filter((field) => field !== '').join(', ') || 'the whole answer'}`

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

/** How many files an issue has. Jira's own list was not seen in an answer yet, so one worfy does not know counts as none. */
const attachment = z
  .union([z.array(z.unknown()).transform((files) => files.length), z.object({ total: z.number().int().nonnegative() }).transform(({ total }) => total)])
  .catch(0)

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
    attachment,
  }),
})
export type JiraIssue = z.output<typeof issue>

/** The fields asked for: those of `issue`, and no more. */
const FIELDS = ['summary', 'status', 'issuetype', 'description', 'updated', 'comment', 'reporter', 'attachment']

const resources = z.object({
  resources: z.array(z.object({ cloudId: z.string().min(1).max(100), url: z.url({ protocol: /^https$/u }), products: z.array(z.object({ id: z.string() })) })),
})
const page = z.object({ issues: z.array(issue), isLast: z.boolean(), nextPageToken: z.string().min(1).nullish() })
/** The account an issue is assigned to; null for none. In a form worfy does not know it counts as none: a row then says more than it has to. */
const assignee = z.object({ accountId: z.string().min(1) }).nullish().catch(null).transform((who) => who?.accountId ?? null)
/** A page of the group Open epics (./open-epics.ts): what a row shows, and no text of the team but the title. */
const epicPage = page.extend({ issues: z.array(issue.extend({ fields: issue.shape.fields.pick({ summary: true, issuetype: true, status: true, updated: true }).extend({ assignee }) })) })
export type JiraEpicPage = z.output<typeof epicPage>
/** The issues of the person by what they stand under; one without it stands under an issue the person may not see. */
const assignedPage = page.extend({ issues: z.array(z.object({ id: jiraIdSchema, fields: z.object({ parent: z.object({ key: jiraKeySchema }).nullish(), assignee }) })) })
export type JiraAssignedPage = z.output<typeof assignedPage>
const comments = z.object({
  total: z.number().int().nonnegative(),
  isLast: z.boolean(),
  comments: z.array(z.object({ id: z.string(), author: person, body: z.string(), created: time })),
})
export type JiraComments = z.output<typeof comments>

const envelope = z.object({ data: z.unknown() })
const refusal = z.object({ error: z.literal(true), message: z.string(), statusCode: z.number().int().optional(), field: z.string().optional().catch(undefined) })

/** What an HTTP status means, whichever way it came: of the request, or inside an answer. Undefined — nothing of its own. */
function failureOfStatus(tool: JiraReadTool, status: number | undefined, waitMs?: number): JiraFailure | undefined {
  if (status === 401) return { kind: 'sign-in' }
  if (status === 403) return { kind: 'closed', tool }
  if (status === 429) return { kind: 'limit', ...(waitMs === undefined ? {} : { waitMs }) }
  return status !== undefined && status >= 500 ? { kind: 'unreachable' } : undefined
}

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
    const { statusCode, message, field } = error.data
    if (statusCode === 404) throw new JiraFailed({ kind: 'not-found' }, error.data)
    throw new JiraFailed(
      failureOfStatus(tool, statusCode) ?? {
        kind: 'refused',
        message: `Jira refused: ${line(message)}`,
        ...(statusCode === 400 ? { badRequest: { field: field ?? null } } : {}),
        ...(statusCode === undefined ? { tool } : {}),
      },
      error.data,
    )
  }
  if (result.isError === true && answer !== undefined && answer.json === undefined) throw new JiraFailed({ kind: 'refused', message: `Jira refused: ${line(answer.text)}`, tool })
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

/**
 * A form of its own that a tool answers in: a search for the group Open epics, or for the team's own fields (./fields.ts),
 * takes other fields than one for stories, and none says anything about the form of another.
 */
export type JiraForm = 'open-epics' | 'team-fields'

/** Runs one call together with the reading of its answer: ./pace.ts lets one go at a time and keeps the pauses. */
export type JiraTurn = <T>(tool: JiraReadTool, read: () => Promise<T>, form?: JiraForm) => Promise<T>

/** Whether Jira refused a search because the site has no field `rank`. */
const withoutRank = (error: unknown): boolean => {
  if (!(error instanceof JiraFailed) || error.failure.kind !== 'refused' || error.failure.badRequest === undefined) return false
  const { field } = error.failure.badRequest
  return field === null || field.toLowerCase() === 'rank'
}

/** Whether a page is the last one, or names the next: neither none nor the one just read, `token`. */
const goesOn = (isLast: boolean, next: string | null | undefined, token: string | null | undefined): boolean => isLast || (typeof next === 'string' && next !== token)

export class JiraClient {
  constructor(
    private readonly call: JiraCall,
    private readonly turn: JiraTurn = (_tool, read) => read(),
  ) {}

  /**
   * The answer of `tool` by `schema`. A name outside the list never reaches `call`. `form` — a form of the tool's own
   * (JiraForm). `instead` may make an answer of a failure, inside the turn: it is one of the call then, and starts no pause.
   */
  async read<S extends z.ZodType>(
    tool: JiraReadTool,
    args: Record<string, unknown>,
    schema: S,
    { form, instead }: { form?: JiraForm; instead?: (failure: JiraFailure, said: Said | undefined) => z.output<S> | undefined } = {},
  ): Promise<z.output<S>> {
    if (!JIRA_READ_TOOLS.includes(tool)) throw new Error(`worfy does not call ${String(tool)}: it only reads Jira`)
    return this.turn(
      tool,
      async () => {
        const answer = await this.call(tool, args)
        try {
          return this.taken(tool, answer, schema)
        } catch (error) {
          const other = error instanceof JiraFailed ? instead?.(error.failure, error.said) : undefined
          if (other === undefined) throw error
          return other
        }
      },
      form,
    )
  }

  private taken<S extends z.ZodType>(tool: JiraReadTool, answer: IntegrationAnswer, schema: S): z.output<S> {
    if (answer.ok) return parsed(tool, answer.result, schema)
    const { failure } = answer
    switch (failure.kind) {
      case 'sign-in':
        throw new JiraFailed({ kind: 'sign-in' })
      case 'gone':
        throw new JiraFailed({ kind: 'off' })
      case 'service':
        throw new JiraFailed({ kind: 'refused', message: `Jira refused: ${line(failure.message)}`, tool })
      case 'connection':
        throw new JiraFailed(failureOfStatus(tool, failure.status, failure.retryAfterMs) ?? { kind: 'unreachable' })
      case 'timeout':
      case 'expired':
      case 'call':
        throw new JiraFailed({ kind: 'unreachable' })
    }
  }

  /** The Jira sites of the sign-in. */
  async sites(): Promise<JiraSite[]> {
    const answer = await this.read('getAccessibleAtlassianResources', {}, resources)
    return answer.resources.filter((each) => each.products.some((product) => product.id === 'jira')).map((each) => ({ id: each.cloudId, url: new URL(each.url).origin }))
  }

  /** One issue; `idOrKey` is of the pattern of an id or a key. A key may have changed since; an id has not. */
  issue(site: JiraSite, idOrKey: string): Promise<JiraIssue> {
    const asked = issue.refine(({ id }) => id === idOrKey || !/^\d+$/u.test(idOrKey), { path: ['id'] })
    return this.read('getJiraIssue', { cloudId: site.id, issueIdOrKey: idOrKey, view: 'full', fields: FIELDS }, asked)
  }

  /**
   * Every issue under `key`, in the team's order, all pages. Too many of them is a refusal: none is dropped in silence.
   * `rank` is a field of Jira Software: a site without it refuses the search, and the oldest issue then goes first.
   */
  async children(site: JiraSite, key: JiraRef['key']): Promise<JiraIssue[]> {
    const under = `parent = "${jiraKeySchema.parse(key)}" ORDER BY`
    return this.search(site, `${under} rank`, `${under} created`)
  }

  /**
   * The issues `jql` finds. `unranked` is asked instead when Jira refuses the first page for its order: a refusal later on,
   * of a page token too old for one, ends the reading, or the team's order would be lost with no word about it.
   */
  private async search(site: JiraSite, jql: string, unranked?: string): Promise<JiraIssue[]> {
    const found = new Map<string, JiraIssue>()
    let token: string | undefined
    for (let read = 0; read < JIRA_MAX_PAGES; read++) {
      const args = { cloudId: site.id, jql, maxResults: JIRA_PAGE, view: 'full', fields: FIELDS, ...(token === undefined ? {} : { nextPageToken: token }) }
      // Checked with the form of the answer, inside the turn: a failure thrown after it starts no pause.
      const next = page.refine(({ isLast, nextPageToken }) => goesOn(isLast, nextPageToken, token), { path: ['nextPageToken'] })
      let answer: z.output<typeof page>
      try {
        answer = await this.read('searchJiraIssuesUsingJql', args, next)
      } catch (error) {
        if (unranked === undefined || read > 0 || !withoutRank(error)) throw error
        return this.search(site, unranked)
      }
      for (const each of answer.issues) found.set(each.id, each)
      // Exactly the most, and «there is more»: the next page tells, since it may be empty.
      if (found.size > JIRA_MAX_STORIES) {
        throw new JiraFailed({ kind: 'refused', message: `This issue has more than ${JIRA_MAX_STORIES} issues under it: worfy does not read that many.` })
      }
      if (answer.isLast) return [...found.values()]
      token = answer.nextPageToken ?? undefined
    }
    throw new JiraFailed({ kind: 'refused', message: `Jira gave the issues under this one in more than ${JIRA_MAX_PAGES} parts: worfy stopped reading.` })
  }

  /** One page of the epics `jql` finds, `token` naming it; null — the first one. `jql` is made in ./open-epics.ts. `whose`: with the assignee of each. */
  epics(site: JiraSite, jql: string, token: string | null, whose = false): Promise<JiraEpicPage> {
    const args = { cloudId: site.id, jql, maxResults: JIRA_EPICS_PAGE, view: 'full', fields: ['summary', 'status', 'issuetype', 'updated', ...(whose ? ['assignee'] : [])], ...(token === null ? {} : { nextPageToken: token }) }
    return this.read('searchJiraIssuesUsingJql', args, epicPage.refine(({ isLast, nextPageToken }) => goesOn(isLast, nextPageToken, token), { path: ['nextPageToken'] }), { form: 'open-epics' })
  }

  /** One page of the issues assigned to the person that `jql` of ./open-epics.ts finds: what each stands under. */
  assigned(site: JiraSite, jql: string, token: string | null): Promise<JiraAssignedPage> {
    const args = { cloudId: site.id, jql, maxResults: JIRA_ASSIGNED_PAGE, view: 'full', fields: ['parent', 'assignee'], ...(token === null ? {} : { nextPageToken: token }) }
    return this.read('searchJiraIssuesUsingJql', args, assignedPage.refine(({ isLast, nextPageToken }) => goesOn(isLast, nextPageToken, token), { path: ['nextPageToken'] }), { form: 'open-epics' })
  }

  /** Every comment of issue `id`, the oldest first, all pages. */
  async comments(site: JiraSite, id: string): Promise<Pick<JiraComments, 'total' | 'comments'>> {
    const found = new Map<string, JiraComments['comments'][number]>()
    let startAt = 0
    for (let read = 0; read < JIRA_MAX_COMMENT_PAGES; read++) {
      // A page with nothing new that is not the last one: asked on and on it would never end.
      const next = comments.refine((page) => page.isLast || page.comments.some((each) => !found.has(each.id)), { path: ['isLast'] })
      const answer = await this.read('listJiraIssueComments', { cloudId: site.id, issueIdOrKey: id, orderBy: 'created', ...(startAt === 0 ? {} : { startAt }) }, next)
      for (const each of answer.comments) found.set(each.id, each)
      if (answer.isLast) return { total: Math.max(answer.total, found.size), comments: [...found.values()].toSorted((a, b) => a.created.localeCompare(b.created)) }
      startAt += answer.comments.length
    }
    throw new JiraFailed({ kind: 'refused', message: `Jira gave the comments of one issue in more than ${JIRA_MAX_COMMENT_PAGES} parts: worfy stopped reading.` })
  }
}
