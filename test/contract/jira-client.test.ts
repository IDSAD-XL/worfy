// Reading Jira (worfy-jira ticket 01; src/main/jira/client.ts, IntegrationProxy.request): the closed list of tools, the
// forms of the answers and the refusals. The JSON files of test/fixtures/jira are the answers of a real site, taken on
// 2026-12-27 and cleaned; no test calls Jira.
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IntegrationProxy, type IntegrationAnswer } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { JIRA_MAX_PAGES, JIRA_READ_TOOLS, JiraClient, JiraFailed, type JiraFailure, type JiraReadTool } from '../../src/main/jira/client'
import { readPage } from '../../src/main/jira/pages'
import { JIRA_TOKEN, SITE, issueForm, startFakeJira, text, type FakeJira } from '../fixtures/jira/server'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const site = { id: SITE.cloudId, url: SITE.url }

interface Shape {
  isError: boolean
  answer: Record<string, unknown>
}
const shape = (name: string): Shape => JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'jira', `${name}.json`), 'utf8')) as Shape

/** A client whose every call answers with `answers` in turn, the last one again and again. */
function clientOf(...answers: Record<string, unknown>[]): { client: JiraClient; calls: { tool: string; args: Record<string, unknown> }[] } {
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  const client = new JiraClient((tool, args) => {
    calls.push({ tool, args })
    return Promise.resolve({ ok: true, result: answers[Math.min(calls.length, answers.length) - 1] } as unknown as IntegrationAnswer)
  })
  return { client, calls }
}
const taken = (name: string): Record<string, unknown> => text(shape(name).answer, shape(name).isError)

async function failureOf(run: Promise<unknown>): Promise<JiraFailure> {
  const error: unknown = await run.then(
    () => undefined,
    (thrown: unknown) => thrown,
  )
  if (!(error instanceof JiraFailed)) throw new Error(`not a JiraFailed: ${String(error)}`)
  return error.failure
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('the closed list of tools', () => {
  it('is the five read tools and cannot be changed', () => {
    expect([...JIRA_READ_TOOLS]).toEqual(['getAccessibleAtlassianResources', 'searchJiraIssuesUsingJql', 'getJiraIssue', 'listJiraIssueComments', 'getConfluenceContent'])
    expect(Object.isFrozen(JIRA_READ_TOOLS)).toBe(true)
  })

  it.each(['editJiraIssue', 'createJiraIssue', 'executeWrite', 'getjiraissue', ' getJiraIssue', 'constructor', ''])('refuses «%s» before the call', async (tool) => {
    const { client, calls } = clientOf(taken('getJiraIssue--epic-full'))
    await expect(client.read(tool as JiraReadTool, {}, { safeParse: () => ({ success: true }) } as never)).rejects.toThrow('it only reads Jira')
    expect(calls).toEqual([])
  })
})

describe('the answers of a real site', () => {
  it('reads the sites, an epic, its comments and an empty search', async () => {
    expect(await clientOf(taken('getAccessibleAtlassianResources')).client.sites()).toEqual([site])
    const epic = await clientOf(taken('getJiraIssue--epic-full')).client.issue(site, 'ST-1')
    expect(epic).toMatchObject({ id: '10056', key: 'ST-1', fields: { summary: 'Export of reports to CSV and PDF', issuetype: { name: 'Epic', hierarchyLevel: 1 }, status: { name: 'To Do', statusCategory: { key: 'new' } }, reporter: 'Reporter One', comment: { total: 1 } } })
    // 03:25+0200, minutes only.
    expect(epic.fields.updated).toBe('2026-12-24T01:25:00.000Z')
    expect(await clientOf(taken('listJiraIssueComments--compact')).client.comments(site, '10056')).toMatchObject({ total: 1, comments: [{ author: 'Reporter One', body: 'Decision: the separator stays a comma for every locale.' }] })
    expect(await clientOf(taken('listJiraIssueComments--none')).client.comments(site, '10057')).toMatchObject({ total: 0, comments: [] })
    expect(await clientOf(taken('searchJiraIssuesUsingJql--no-hits')).client.children(site, 'ST-1')).toEqual([])
  })

  it('reads the pages of a search to the last one, each with the token of the one before', async () => {
    const { client, calls } = clientOf(taken('searchJiraIssuesUsingJql--children-full-first-page'), taken('searchJiraIssuesUsingJql--no-hits'))
    expect((await client.children(site, 'ST-1')).map((issue) => issue.key)).toEqual(['ST-2', 'ST-3'])
    const token = (shape('searchJiraIssuesUsingJql--children-full-first-page').answer.data as { nextPageToken: string }).nextPageToken
    expect(calls.map((call) => call.args.nextPageToken)).toEqual([undefined, token])
    expect(calls[0]?.args).toMatchObject({ cloudId: SITE.cloudId, jql: 'parent = "ST-1" ORDER BY rank', view: 'full' })
  })

  it('tells an issue that is not there, a site that is not granted and a refused search', async () => {
    expect(await failureOf(clientOf(taken('getJiraIssue--not-found')).client.issue(site, 'ST-999'))).toEqual({ kind: 'not-found' })
    expect(await failureOf(clientOf(taken('searchJiraIssuesUsingJql--site-not-granted')).client.children(site, 'ST-1'))).toEqual({
      kind: 'refused',
      message: "Jira refused: Cloud id: 00000000-0000-4000-8000-000000000000 isn't explicitly granted by the user.",
      // Without a status it may be a closed tool too: ./link.ts asks which tools the service lists.
      tool: 'searchJiraIssuesUsingJql',
    })
    expect((await failureOf(clientOf(taken('searchJiraIssuesUsingJql--bad-jql')).client.children(site, 'ST-1'))).kind).toBe('refused')
  })
})

describe('the comments of an issue (worfy-jira ticket 03)', () => {
  const comments = (from: number, count: number, total: number, isLast = from + count >= total): Record<string, unknown> =>
    text({ data: { startAt: from, maxResults: count, total, isLast, comments: Array.from({ length: count }, (_, at) => ({ id: String(20_000 + from + at), author: { displayName: 'Reporter One' }, body: `Comment ${from + at + 1}.`, created: '2026-12-24T03:25+0200' })) } })

  it('are read to the last part', async () => {
    const { client, calls } = clientOf(comments(0, 25, 64), comments(25, 25, 64), comments(50, 14, 64))
    expect(await client.comments(site, '10056')).toMatchObject({ total: 64, comments: { length: 64 } })
    expect(calls.map(({ args }) => args.startAt)).toEqual([undefined, 25, 50])
  })

  it('a part that comes again, or an empty one, that says there is more ends the reading: it would never end by itself', async () => {
    const same = clientOf(comments(0, 25, 64))
    expect(await failureOf(same.client.comments(site, '10056'))).toMatchObject({ kind: 'unknown-form', tool: 'listJiraIssueComments' })
    expect(same.calls).toHaveLength(2)
    expect(await failureOf(clientOf(comments(0, 25, 64), comments(25, 0, 64)).client.comments(site, '10056'))).toMatchObject({ kind: 'unknown-form' })
  })

  it('one that came twice, since another was deleted meanwhile, counts once', async () => {
    expect((await clientOf(comments(0, 3, 6), comments(2, 3, 5)).client.comments(site, '10056')).comments.map(({ body }) => body)).toEqual(['Comment 1.', 'Comment 2.', 'Comment 3.', 'Comment 4.', 'Comment 5.'])
  })
})

describe('a page of Confluence (worfy-jira ticket 03)', () => {
  // The fixture is no answer of a real site: it says so itself, in `source`.
  const page = (change: (data: Record<string, unknown>) => void = () => undefined): Record<string, unknown> => {
    const answer = structuredClone(shape('getConfluenceContent--page-by-description').answer) as { data: Record<string, unknown> }
    change(answer.data)
    return text(answer)
  }

  it('is asked for by its id as Markdown, whole, and kept with its version', async () => {
    const { client, calls } = clientOf(page())
    expect(await readPage(client, site, '123456')).toEqual({ id: '123456', page: { refs: ['123456'], title: 'Export rules', version: 7, body: '# Export rules\n\nThe file has a header row.' } })
    expect(calls).toEqual([{ tool: 'getConfluenceContent', args: { cloudId: SITE.cloudId, contentId: '123456', detail: 'full', content_format: 'markdown' } }])
  })

  it('the title and the version may stand in its metadata, the version as a number, or not at all', async () => {
    const elsewhere = page((data) => {
      data.metadata = { title: 'Export rules', version: 8 }
      delete data.title
      delete data.version
    })
    expect(await readPage(clientOf(elsewhere).client, site, '123456')).toMatchObject({ page: { title: 'Export rules', version: 8 } })
    expect(await readPage(clientOf(page((data) => delete data.version)).client, site, '123456')).toMatchObject({ page: { version: null } })
  })

  it.each<[string, Record<string, unknown>]>([
    ['another page than the one asked for', page((data) => (data.id = '999'))],
    ['no body', page((data) => delete data.body)],
    ['no title', page((data) => delete data.title)],
  ])('%s is not taken for it', async (_name, answer) => {
    expect(await readPage(clientOf(answer).client, site, '123456')).toEqual({ why: 'Confluence answered in a form worfy does not know.' })
  })

  it('a site without Confluence, no rights and a refusal have words of their own; what stops every call is a failure', async () => {
    const why = (answer: Record<string, unknown>): Promise<unknown> => readPage(clientOf(answer).client, site, '123456')
    const error = (message: string, statusCode: number): Record<string, unknown> => text({ error: true, message, statusCode }, true)
    expect(await why(taken('getConfluenceContent--site-without-confluence'))).toEqual({ why: 'This site has no Confluence.', all: true })
    expect(await why(error('Not found', 404))).toEqual({ why: 'Deleted, or hidden from you.' })
    expect(await why(error('Forbidden', 403))).toEqual({ why: 'You may not see this page.' })
    expect(await why(error('Bad id', 400))).toEqual({ why: 'Confluence refused: Bad id' })
    expect((await failureOf(why(error('Too many requests', 429)))).kind).toBe('limit')
    expect((await failureOf(why(error('Unauthorized', 401)))).kind).toBe('sign-in')
  })
})

describe('the stories of an epic', () => {
  const stories = (from: number, count: number, next?: string): Record<string, unknown> =>
    text({ data: { issues: Array.from({ length: count }, (_, at) => issueForm({ id: String(20_000 + from + at), key: `ST-${from + at}`, parent: 'ST-1', summary: 'A story' })), isLast: next === undefined, nextPageToken: next ?? null } })

  it('a site without the field «rank» refuses the search: asked once more, the oldest first', async () => {
    const { client, calls } = clientOf(text({ error: true, message: "JQL validation failed: Field 'rank' does not exist or you do not have permission to view it.", field: 'rank', statusCode: 400 }, true), stories(2, 2))
    expect((await client.children(site, 'ST-1')).map((issue) => issue.key)).toEqual(['ST-2', 'ST-3'])
    expect(calls.map((call) => call.args.jql)).toEqual(['parent = "ST-1" ORDER BY rank', 'parent = "ST-1" ORDER BY created'])
  })

  it('is asked once more for a search refused for its order alone, and once', async () => {
    const unnamed = clientOf(text({ error: true, message: 'Error in the JQL Query', statusCode: 400 }, true))
    expect((await failureOf(unnamed.client.children(site, 'ST-1'))).kind).toBe('refused')
    expect(unnamed.calls).toHaveLength(2)
    // Another field is the one the site does not have: a search without the order would be refused as well.
    const named = clientOf(taken('searchJiraIssuesUsingJql--bad-jql'))
    expect(await failureOf(named.client.children(site, 'ST-1'))).toMatchObject({ kind: 'refused', badRequest: { field: 'nosuchfield' } })
    expect(named.calls).toHaveLength(1)
    const other = clientOf(text({ error: true, message: 'Too many requests', statusCode: 429 }, true))
    expect((await failureOf(other.client.children(site, 'ST-1'))).kind).toBe('limit')
    expect(other.calls).toHaveLength(1)
  })

  it('a refusal in the middle, of a page token too old for one, ends the reading: the order of the team is not lost in silence', async () => {
    const { client, calls } = clientOf(stories(2, 2, 'page-1'), text({ error: true, message: 'The page token is invalid.', statusCode: 400 }, true), stories(2, 2))
    expect(await failureOf(client.children(site, 'ST-1'))).toMatchObject({ kind: 'refused', message: 'Jira refused: The page token is invalid.' })
    expect(calls.map((call) => call.args.jql)).toEqual(['parent = "ST-1" ORDER BY rank', 'parent = "ST-1" ORDER BY rank'])
  })

  it('counts stories, not pages: a server that gives 50 a page is read to the end, and 500 is the most', async () => {
    const pages = (last: number): Record<string, unknown>[] => Array.from({ length: 10 }, (_, at) => stories(2 + at * 50, 50, at === 9 ? undefined : `page-${at}`)).with(9, stories(452, 50, last > 0 ? 'more' : undefined))
    expect(await clientOf(...pages(0)).client.children(site, 'ST-1')).toHaveLength(500)
    const more = clientOf(...pages(1), stories(502, 1))
    expect(await failureOf(more.client.children(site, 'ST-1'))).toEqual({ kind: 'refused', message: 'This issue has more than 500 issues under it: worfy does not read that many.' })
    expect(more.calls).toHaveLength(11)
    // Exactly 500, «there is more», and nothing on the last page: that is all of them.
    expect(await clientOf(...pages(1), stories(502, 0)).client.children(site, 'ST-1')).toHaveLength(500)
  })

  it('a search in small parts without an end stops after 20 calls', async () => {
    const { client, calls } = clientOf(...Array.from({ length: 30 }, (_, at) => stories(2 + at, 1, `page-${at}`)))
    expect(await failureOf(client.children(site, 'ST-1'))).toEqual({ kind: 'refused', message: 'Jira gave the issues under this one in more than 20 parts: worfy stopped reading.' })
    expect(calls).toHaveLength(20)
  })
})

describe('an answer of an unknown form is refused, never guessed', () => {
  const epic = (change: (issue: { id: unknown; key: unknown; fields: Record<string, unknown> }) => void): Record<string, unknown> => {
    const answer = structuredClone(shape('getJiraIssue--epic-full').answer) as { data: { id: unknown; key: unknown; fields: Record<string, unknown> } }
    change(answer.data)
    return text(answer)
  }

  it.each<[string, Record<string, unknown>]>([
    ['no content', { content: [] }],
    ['two texts', { content: [{ type: 'text', text: '{}' }, { type: 'text', text: '{}' }] }],
    ['a picture alone', { content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] }],
    ['a text that is no JSON', text('# ST-1')],
    ['no data', text({ issue: {} })],
    ['an issue in an answer marked as an error', { ...epic(() => undefined), isError: true }],
    ['an id that is a path', epic((issue) => (issue.id = '../../10056'))],
    ['an id that is a number', epic((issue) => (issue.id = 10056))],
    ['a key with JQL in it', epic((issue) => (issue.key = 'ST-1 OR project = Y'))],
    ['no title', epic((issue) => delete issue.fields.summary)],
    ['a status without its category', epic((issue) => (issue.fields.status = { name: 'To Do' }))],
    ['a level that is a word', epic((issue) => (issue.fields.issuetype = { name: 'Epic', hierarchyLevel: 'epic' }))],
    ['a time without a zone', epic((issue) => (issue.fields.updated = '2026-12-24T03:25'))],
    ['a time that is no time', epic((issue) => (issue.fields.updated = '2026-13-44T03:25+0200'))],
  ])('%s', async (_name, answer) => {
    expect(await failureOf(clientOf(answer).client.issue(site, 'ST-1'))).toMatchObject({ kind: 'unknown-form', tool: 'getJiraIssue' })
  })

  it('takes a field worfy does not know, an empty description, no reporter and a type without a level', async () => {
    const answer = epic((issue) => {
      issue.fields.novelty = { deep: [1] }
      issue.fields.description = null
      delete issue.fields.reporter
      issue.fields.issuetype = { name: 'Initiative' }
    })
    expect((await clientOf(answer).client.issue(site, 'ST-1')).fields).toMatchObject({ description: '', reporter: null, issuetype: { name: 'Initiative' } })
    // «No value» in Jira's other spelling.
    const empty = epic((issue) => {
      issue.fields.reporter = { accountId: 'account-1' }
      issue.fields.issuetype = { name: 'Initiative', hierarchyLevel: null }
    })
    expect((await clientOf(empty).client.issue(site, 'ST-1')).fields).toMatchObject({ reporter: null, issuetype: { name: 'Initiative' } })
  })

  it('names the field in the log and no value of the answer', async () => {
    await failureOf(clientOf(epic((issue) => (issue.fields.status = { name: 'Secret status' }))).client.issue(site, 'ST-1'))
    const lines = vi.mocked(console.warn).mock.calls.flat().join('\n')
    expect(lines).toContain('fields.status.statusCategory')
    expect(lines).not.toMatch(/Secret status|Export of reports/u)
  })

  it('a page that says there is more and gives no new token, or a search without an end, is refused', async () => {
    const first = shape('searchJiraIssuesUsingJql--children-full-first-page').answer as { data: Record<string, unknown> }
    const without = structuredClone(first)
    delete without.data.nextPageToken
    expect((await failureOf(clientOf(text(without)).client.children(site, 'ST-1'))).kind).toBe('unknown-form')
    expect((await failureOf(clientOf(text(first)).client.children(site, 'ST-1'))).kind).toBe('unknown-form')
    let page = 0
    const endless = new JiraClient(() => Promise.resolve({ ok: true, result: text({ data: { ...first.data, nextPageToken: `t${page++}` } }) } as unknown as IntegrationAnswer))
    expect(await failureOf(endless.children(site, 'ST-1'))).toMatchObject({ kind: 'refused', message: expect.stringContaining('worfy stopped reading') as string })
    expect(page).toBe(JIRA_MAX_PAGES)
  })

  it('no text but a key gets into JQL', async () => {
    const { client, calls } = clientOf(taken('searchJiraIssuesUsingJql--no-hits'))
    for (const key of ['X-1 OR project = Y', 'X-1" OR "1"="1', 'x-1', '10056']) await expect(client.children(site, key)).rejects.toThrow()
    expect(calls).toEqual([])
  })
})

describe('IntegrationProxy.request', () => {
  let root: string
  let jira: FakeJira
  let store: IntegrationStore
  let proxy: IntegrationProxy
  let id: string

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-jira-client-')))
    jira = await startFakeJira()
    store = new IntegrationStore(join(root, 'integrations'))
    proxy = new IntegrationProxy({ store })
    id = store.add({ service: 'custom', label: 'Jira', auth: 'bearer', transport: { kind: 'http', url: jira.url } }).id
    store.setSecret(id, 'access', JIRA_TOKEN)
  })
  afterEach(async () => {
    await proxy.close()
    await jira.close()
    removeTestTree(root)
  })

  it('gives the answer as it came, an error of the tool too, with the secret hidden', async () => {
    jira.answer = () => text(`you sent ${JIRA_TOKEN}`, true)
    const answer = await proxy.request(id, 'getJiraIssue', { issueIdOrKey: 'ST-1' }, ms(5000))
    expect(answer).toMatchObject({ ok: true, result: { isError: true } })
    expect(JSON.stringify(answer)).not.toContain(JIRA_TOKEN)
    expect(jira.calls).toEqual([{ tool: 'getJiraIssue', args: { issueIdOrKey: 'ST-1' } }])
  })

  it('gives the kind of a failure: an ended sign-in, an Integration that is gone', async () => {
    expect((await proxy.request(id, 'getJiraIssue', {}, ms(5000))).ok).toBe(true)
    jira.revoke(JIRA_TOKEN)
    expect(await proxy.request(id, 'getJiraIssue', {}, ms(5000))).toMatchObject({ ok: false, failure: { kind: 'sign-in' } })
    expect(await proxy.request('00000000-0000-4000-8000-00000000ffff', 'getJiraIssue', {}, ms(5000))).toMatchObject({ ok: false, failure: { kind: 'gone' } })
  })

  it('stops waiting at its own limit', async () => {
    let release = (): void => undefined
    const held = new Promise<undefined>((resolve) => {
      release = () => resolve(undefined)
    })
    jira.answer = () => held
    expect(await proxy.request(id, 'getJiraIssue', {}, 50)).toEqual({ ok: false, failure: { kind: 'timeout' } })
    release()
    jira.answer = undefined
    expect((await proxy.request(id, 'getAccessibleAtlassianResources', {}, ms(5000))).ok).toBe(true)
  })
})
