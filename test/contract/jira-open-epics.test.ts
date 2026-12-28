// The group Open epics of the Jira view (worfy-jira ticket 17; src/main/jira/open-epics.ts, JiraLinks.openEpics) through
// its IPC handler, against a fake of Jira's MCP server on 127.0.0.1 (test/fixtures/jira/server.ts) over the app's own
// proxy: what is in the list and in which order, its pages, what stops it and what it must not stop, and the person who
// turns to something else while it is read. The window's part is played by withPart, openRows and withOpened, the
// functions OpenEpics.tsx puts the list together with.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IntegrationProxy, type IntegrationAnswer } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { jiraHandlers } from '../../src/main/ipc/jira'
import { JIRA_CALL_TIMEOUT_MS, JIRA_READ_TOOLS, JiraClient } from '../../src/main/jira/client'
import { JiraLinks } from '../../src/main/jira/link'
import { FROM_THE_TOP, OPEN_EPICS_JQL, OPEN_EPICS_TIMEOUT_MS, readOpenEpics } from '../../src/main/jira/open-epics'
import type { JiraTriages } from '../../src/main/jira/triage'
import type { JiraScreen } from '../../src/shared/ipc/jira'
import { openRows, withOpened, withPart, type OpenEpic, type OpenEpics } from '../../src/shared/jira/open-epics'
import { issueForm, JIRA_TOKEN, JIRA_TOKEN_AGAIN, OTHER_SITE, SITE, startFakeJira, text, type FakeIssue, type FakeJira } from '../fixtures/jira/server'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const FIRST = '00000000-0000-4000-8000-0000000000e1'
const SECOND = '00000000-0000-4000-8000-0000000000e2'
const NOW = Date.parse('2026-12-27T10:00:00.000Z')

let root: string
let jira: FakeJira
let store: IntegrationStore
let proxy: IntegrationProxy
/** The Integrations that are on in the Project. */
let on: string[]
let listed: string[]
/** The time limit each call was given, by its tool. */
let limits: [string, number][]
let call: ReturnType<typeof start>

const dataDir = (id = 'p1'): string => join(root, 'data', id)
const searches = (): unknown[] => jira.calls.filter(({ tool }) => tool === 'searchJiraIssuesUsingJql').map(({ args }) => args.jql)
const keys = (rows: readonly { key: string }[]): string[] => rows.map(({ key }) => key)
/** The search for the team's own fields of an epic, the last call of opening one that links no page. */
const fieldsOf = (key: string): string => `key = "${key}" OR parent = "${key}" ORDER BY created`

function start() {
  const links = new JiraLinks({
    dataDir: (id) => (listed.includes(id) ? dataDir(id) : undefined),
    project: (id) => (listed.includes(id) ? PROJECT : undefined),
    integrations: () => store.list(),
    entries: () => [FIRST, SECOND].map((id) => ({ id, enabled: on.includes(id), tools: 'all', autopilot: false })),
    request: (id, tool, args, timeoutMs) => {
      limits.push([tool, timeoutMs])
      return proxy.request(id, tool, args, timeoutMs)
    },
    changed: () => undefined,
    now: () => new Date(NOW),
  })
  const module = jiraHandlers(links, { start: () => undefined, stop: () => undefined } as unknown as JiraTriages, () => Promise.resolve(null))
  return async <T>(channel: string, input: Record<string, unknown> = {}): Promise<T> => {
    const handler = module.find((entry) => entry.channel.name === channel)
    if (handler === undefined) throw new Error(`no handler for ${channel}`)
    const answer: unknown = await handler.handle(handler.channel.input.parse({ projectId: 'p1', ...input }), { event: {} as never })
    // As the app sends it: by the schema of the channel.
    return (handler.channel as unknown as { output: { parse(value: unknown): T } }).output.parse(answer)
  }
}
const PROJECT = {}

const part = (after: OpenEpics['next'] = null): Promise<OpenEpics> => call<OpenEpics>('jira.openEpics', { after })
const open = (ref: string): Promise<JiraScreen> => call<JiraScreen>('jira.open', { ref })
const message = ({ state }: { state: OpenEpics['state'] }): string => (state.kind === 'failed' ? state.message : '')

/** The Integrations of the Machine, both of the fake server, signed in with `token` at `at`. */
function signedIn(token = JIRA_TOKEN, at = '2026-12-27T09:00:00.000Z'): void {
  const one = (id: string): Record<string, unknown> => ({ id, service: 'atlassian', label: `Jira ${id.slice(-1)}`, serverName: `jira-${id.slice(-1)}`, transport: { kind: 'http', url: jira.url }, auth: 'bearer', headerName: null, signIn: { at, account: 'person', site: SITE.url }, onIn: 'all' })
  writeFileSync(join(root, 'integrations', 'integrations.json'), JSON.stringify({ version: 1, integrations: [one(FIRST), one(SECOND)] }))
  store = new IntegrationStore(join(root, 'integrations'))
  proxy = new IntegrationProxy({ store })
  for (const id of [FIRST, SECOND]) store.setSecret(id, 'access', token)
}

/** An epic without stories; the higher the number, the later it was made. */
const epic = (n: number, over: Partial<FakeIssue> = {}): FakeIssue => ({ id: String(40_000 + n), key: `OPS-${n}`, summary: `Epic ${n}`, ...over })

/** Answers the searches of the list, and no other, by `answer`; undefined leaves one to the fake. */
function onList(answer: (args: Record<string, unknown>) => Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined>): void {
  jira.answer = (tool, args) => (tool === 'searchJiraIssuesUsingJql' && String(args.jql).startsWith('hierarchyLevel') ? answer(args) : undefined)
}
const failing = (statusCode: number, field?: string): Record<string, unknown> => text({ error: true, message: 'Jira says no.', statusCode, ...(field === undefined ? {} : { field }) }, true)
/** Holds the first search of the list until it is let go, and answers it by `first`; the ones after it go to the fake. */
function holdList(first?: Record<string, unknown>): { reached: Promise<void>; release: () => void } {
  let release = (): void => undefined
  let reach = (): void => undefined
  const reached = new Promise<void>((resolve) => (reach = resolve))
  const released = new Promise<void>((resolve) => (release = resolve))
  let held = false
  onList(async () => {
    if (held) return undefined
    held = true
    reach()
    await released
    return first
  })
  return { reached, release: () => release() }
}

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-jira-open-epics-')))
  jira = await startFakeJira()
  jira.pageSize = 50
  mkdirSync(join(root, 'integrations'))
  on = [FIRST]
  listed = ['p1']
  limits = []
  mkdirSync(dataDir(), { recursive: true })
  signedIn()
  call = start()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await proxy.close()
  await jira.close()
  removeTestTree(root)
})

describe('what is in the list', () => {
  it('the person`s own first, then the others, the newest first; a type with another name counts by its level, and nothing goes to the disk', async () => {
    jira.issues.push(
      epic(1, { own: true }),
      epic(2, { type: 'Vorhaben' }),
      epic(3, { own: true, type: 'Initiative' }),
      epic(4, { status: { name: 'Epic', key: 'done' }, own: true }),
      epic(5, { status: { name: 'Done, they say', key: 'indeterminate' } }),
      epic(6, { type: 'Epic', level: 0 }),
      epic(7, { type: 'Programme', level: 2 }),
    )
    const { state, first, rows, next } = await part()
    expect(state).toEqual({ kind: 'ready' })
    expect([first, next]).toEqual([true, null])
    // Jira finds the first two once more among all: the window shows each once, in its first place.
    expect(keys(rows)).toEqual(['OPS-3', 'OPS-1', 'OPS-5', 'OPS-3', 'OPS-2', 'OPS-1', 'ST-1'])
    expect(keys(withPart([], { first, rows }))).toEqual(['OPS-3', 'OPS-1', 'OPS-5', 'OPS-2', 'ST-1'])
    expect(rows[2]).toEqual({ id: '40005', key: 'OPS-5', title: 'Epic 5', status: { name: 'Done, they say', category: 'indeterminate' }, updated: '2026-12-24T01:25:00.000Z', url: `${SITE.url}/browse/OPS-5` })
    expect(searches()).toEqual([OPEN_EPICS_JQL.own, OPEN_EPICS_JQL.all])
    expect(readdirSync(dataDir())).toEqual([])
  })

  it('what Jira gives beside the open epics is left out: a closed one, another level, no level at all', async () => {
    const stray = [epic(1, { status: { name: 'To Do', key: 'done' } }), epic(2, { level: 0 }), epic(3, { level: null }), epic(4)]
    onList(() => text({ data: { issues: stray.map(issueForm), isLast: true } }))
    expect(keys(withPart([], await part()))).toEqual(['OPS-4'])
  })

  it('an epic In work is not there twice, and comes back after Unlink', async () => {
    jira.issues.push(epic(1))
    const { rows } = await part()
    const { inWork } = await call<JiraScreen>('jira.startWork', { id: '10056', url: `${SITE.url}/browse/ST-1` })
    expect(keys(inWork)).toEqual(['ST-1'])
    expect(keys(openRows(rows, inWork))).toEqual(['OPS-1'])
    expect(keys(openRows((await part()).rows, inWork))).toEqual(['OPS-1'])
    expect(keys(openRows(rows, (await call<JiraScreen>('jira.unlink', { id: '10056' })).inWork))).toEqual(['OPS-1', 'ST-1'])
  })

  it('reads the answer of a real site', async () => {
    const { answer } = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'jira', 'searchJiraIssuesUsingJql--epics-of-the-person.json'), 'utf8')) as { answer: unknown }
    const client = new JiraClient(() => Promise.resolve({ ok: true, result: text(answer) } as unknown as IntegrationAnswer))
    const read = await readOpenEpics(client, { id: SITE.cloudId, url: SITE.url }, FROM_THE_TOP)
    expect(withPart([], { first: true, rows: read.rows })).toMatchObject([
      { id: '10056', key: 'ST-1', title: 'Export of reports to CSV and PDF', status: { name: 'To Do', category: 'new' }, updated: '2026-12-24T01:25:00.000Z' },
      { id: '10002', key: 'SAM1-3', title: 'Conduct user testing', status: { name: 'In Review', category: 'indeterminate' } },
    ])
  })

  it('no open epic: an empty list to its end; a site that has no levels says what to do instead', async () => {
    jira.issues = [epic(1, { level: null }), epic(2, { status: { name: 'Shipped', key: 'done' } })]
    expect(await part()).toEqual({ state: { kind: 'ready' }, first: true, rows: [], next: null })
    onList(() => failing(400, 'hierarchyLevel'))
    expect(await part()).toEqual({ state: { kind: 'failed', message: 'This Jira site does not say which issues are epics. Open an issue by its key.' }, first: false, rows: [], next: null })
  })

  it('a project hidden from the person: its epics are not there, the others are, and its key says so', async () => {
    const hidden = epic(9, { key: 'SEC-9' })
    jira.issues.push(epic(1))
    expect(keys((await part()).rows)).toEqual(['OPS-1', 'ST-1'])
    expect(message(await open(hidden.key))).toContain('Deleted, or hidden from you')
    expect((await part()).state).toEqual({ kind: 'ready' })
  })
})

describe('the pages', () => {
  it('the second page comes only when it is asked for, an epic on both is there once, and only read tools are called', async () => {
    jira.pageSize = 2
    jira.issues = [epic(1), epic(2), epic(3), epic(4, { own: true })]
    const start = await part()
    expect(keys(start.rows)).toEqual(['OPS-4', 'OPS-4', 'OPS-3'])
    expect(start.next).toEqual({ integrationId: FIRST, siteId: SITE.cloudId, search: 'all', page: 'page-2' })
    expect(jira.calls.filter(({ args }) => args.nextPageToken !== undefined)).toEqual([])

    // A new epic moved the list by one while the person looked at it: OPS-3 is on the second page as well.
    jira.issues.push(epic(5))
    const second = await part(start.next)
    expect(second).toMatchObject({ first: false, next: { page: 'page-4' } })
    expect(keys(second.rows)).toEqual(['OPS-3', 'OPS-2'])
    const rows = withPart(withPart([], start), second)
    expect(keys(rows)).toEqual(['OPS-4', 'OPS-3', 'OPS-2'])
    const last = await part(second.next)
    expect([last.next, keys(withPart(rows, last))]).toEqual([null, ['OPS-4', 'OPS-3', 'OPS-2', 'OPS-1']])

    const allowed: readonly string[] = JIRA_READ_TOOLS
    expect(jira.calls.filter(({ tool }) => !allowed.includes(tool))).toEqual([])
    expect(new Set(jira.calls.map(({ tool }) => tool))).toEqual(new Set(['getAccessibleAtlassianResources', 'searchJiraIssuesUsingJql']))
    // Of a page, Jira is asked for what a row shows, and for no text but the title.
    expect(jira.calls.at(-1)?.args).toEqual({ cloudId: SITE.cloudId, jql: OPEN_EPICS_JQL.all, maxResults: 50, view: 'full', fields: ['summary', 'status', 'issuetype', 'updated'], nextPageToken: 'page-4' })
  })

  it('more own epics than a page holds: the others come after the last of them', async () => {
    jira.pageSize = 2
    jira.issues = [epic(1, { own: true }), epic(2, { own: true }), epic(3, { own: true }), epic(4)]
    const start = await part()
    expect([keys(start.rows), start.next?.search]).toEqual([['OPS-3', 'OPS-2'], 'own'])
    expect(keys(withPart(start.rows, await part(start.next)))).toEqual(['OPS-3', 'OPS-2', 'OPS-1', 'OPS-4'])
  })

  it.each([
    ['gives the token of the page again', { nextPageToken: 'page-1' }],
    ['says there is more and gives no token', {}],
  ])('Jira %s: the reading stops there, and the next one starts anew', async (_name, token) => {
    onList(({ nextPageToken }) => (nextPageToken === undefined ? text({ data: { issues: [issueForm(epic(1))], isLast: false, nextPageToken: 'page-1' } }) : text({ data: { issues: [issueForm(epic(2))], isLast: false, ...token } })))
    const start = await part()
    const second = await part(start.next)
    expect(second).toMatchObject({ state: { kind: 'failed', cause: 'unknown-form' }, first: false, rows: [], next: null })
    expect(keys(withPart(start.rows, second))).toEqual(['OPS-1'])
  })
})

describe('what stops the list, and what the list must not stop', () => {
  it('a refused search leaves an epic to be opened by its key, and the next read starts from the top', async () => {
    onList(() => failing(400))
    const refused = await part()
    expect(refused).toEqual({ state: { kind: 'failed', message: 'Jira refused: Jira says no.' }, first: false, rows: [], next: null })
    expect(await open('ST-1')).toMatchObject({ state: { kind: 'ready' }, epic: { key: 'ST-1', stories: [{}, {}, {}] } })
    jira.answer = undefined
    expect(keys((await part(refused.next)).rows)).toEqual(['ST-1'])
  })

  it('a server that fails after the own epics: they are there, and the reading goes on from where it stopped', async () => {
    jira.issues.push(epic(1, { own: true }))
    onList(({ jql }) => (jql === OPEN_EPICS_JQL.all ? failing(503) : undefined))
    const stopped = await part()
    expect(stopped).toMatchObject({ state: { kind: 'failed', cause: 'unreachable' }, first: true, next: { search: 'all', page: null } })
    expect(keys(stopped.rows)).toEqual(['OPS-1'])
    jira.answer = undefined
    const rest = await part(stopped.next)
    expect(rest.first).toBe(false)
    expect(keys(withPart(stopped.rows, rest))).toEqual(['OPS-1', 'ST-1'])
    expect(searches()).toEqual([OPEN_EPICS_JQL.own, OPEN_EPICS_JQL.all, OPEN_EPICS_JQL.all])
  })

  it('a server that fails before anything was read: what the window has stays, and the next read is a new one', async () => {
    onList(() => failing(503))
    expect(await part()).toMatchObject({ state: { kind: 'failed', cause: 'unreachable' }, first: false, rows: [], next: null })
  })

  it('Jira asks to wait: its time is told, and nobody asks it before', async () => {
    onList(() => failing(429))
    const until = new Date(NOW + 15 * 60_000).toISOString()
    expect((await part()).state).toMatchObject({ kind: 'failed', cause: 'limit', until })
    const asked = jira.calls.length
    expect((await part()).state).toMatchObject({ kind: 'failed', cause: 'limit', until })
    expect(jira.calls).toHaveLength(asked)
  })

  it('a sign-in that ran out says where to sign in, and after a new one the list is there', async () => {
    jira.issues.push(epic(1))
    jira.pageSize = 1
    const { next } = await part()
    jira.revoke(JIRA_TOKEN)
    const ended = await part(next)
    expect(ended).toMatchObject({ state: { kind: 'failed', cause: 'sign-in' }, first: false, rows: [], next })
    expect(message(ended)).toContain('Sign in to Jira in Project settings')
    await proxy.close()
    signedIn(JIRA_TOKEN_AGAIN, '2026-12-27T10:00:00.000Z')
    expect(await part()).toMatchObject({ state: { kind: 'ready' }, first: true, rows: [{ key: 'OPS-1' }] })
  })

  it('an epic asked for by its key goes before the rest of the list, and a call of the list has half its time', async () => {
    const { reached, release } = holdList()
    const list = part()
    await reached
    const opened = open('ST-1')
    release()
    expect((await opened).epic?.key).toBe('ST-1')
    expect((await list).state).toEqual({ kind: 'ready' })
    const [, , ...after] = jira.calls.map(({ tool, args }) => (tool === 'searchJiraIssuesUsingJql' ? args.jql : tool))
    expect(after).toEqual(['getAccessibleAtlassianResources', 'getJiraIssue', 'parent = "ST-1" ORDER BY rank', fieldsOf('ST-1'), OPEN_EPICS_JQL.all])
    expect(limits.map(([, limit]) => limit)).toEqual([OPEN_EPICS_TIMEOUT_MS, OPEN_EPICS_TIMEOUT_MS, JIRA_CALL_TIMEOUT_MS, JIRA_CALL_TIMEOUT_MS, JIRA_CALL_TIMEOUT_MS, JIRA_CALL_TIMEOUT_MS, OPEN_EPICS_TIMEOUT_MS])
    expect(OPEN_EPICS_TIMEOUT_MS).toBeLessThan(JIRA_CALL_TIMEOUT_MS)
  })

  it('two epics asked for by their keys at once: the list waits for both', async () => {
    jira.issues.push(epic(1))
    // The stories of the second epic come in two pages, so it is over after the first one.
    jira.pageSize = 2
    const { reached, release } = holdList()
    const list = part()
    await reached
    const both = [open('OPS-1'), open('ST-1')]
    release()
    expect((await Promise.all(both)).map((each) => each.epic?.key)).toEqual(['OPS-1', 'ST-1'])
    expect((await list).state).toEqual({ kind: 'ready' })
    expect(searches().at(-1)).toBe(OPEN_EPICS_JQL.all)
    expect(searches().toSorted()).toEqual([OPEN_EPICS_JQL.own, fieldsOf('OPS-1'), 'parent = "OPS-1" ORDER BY rank', 'parent = "ST-1" ORDER BY rank', 'parent = "ST-1" ORDER BY rank', fieldsOf('ST-1'), fieldsOf('ST-1'), OPEN_EPICS_JQL.all].toSorted())
  })

  it('stories of an unknown form: a good list does not end that pause, and the epic read well does', async () => {
    jira.answer = (tool, args) => (tool === 'searchJiraIssuesUsingJql' && String(args.jql).startsWith('parent') ? text({ data: { issues: 'none' } }) : undefined)
    expect(await open('ST-1')).toMatchObject({ state: { kind: 'failed', cause: 'unknown-form' } })
    expect((await part()).state).toEqual({ kind: 'ready' })
    const kept = await call<JiraScreen>('jira.list')
    expect(kept.state).toMatchObject({ kind: 'failed', kept: true, cause: 'unknown-form' })
    expect(JSON.stringify(kept.state)).toContain('Tool: searchJiraIssuesUsingJql')
    jira.answer = undefined
    await open('ST-1')
    expect((await call<JiraScreen>('jira.list')).state.kind).toBe('ready')
  })

  it('the search was closed when an epic was read: a good list ends that pause by itself', async () => {
    jira.answer = (tool, args) => (tool === 'searchJiraIssuesUsingJql' && String(args.jql).startsWith('parent') ? failing(403) : undefined)
    expect(await open('ST-1')).toMatchObject({ state: { kind: 'failed', cause: 'closed' } })
    expect((await call<JiraScreen>('jira.list')).state).toMatchObject({ kind: 'failed', kept: true, cause: 'closed' })
    expect((await part()).state).toEqual({ kind: 'ready' })
    expect((await call<JiraScreen>('jira.list')).state).toEqual({ kind: 'ready' })
  })

  it('a list of an unknown form is told in the group with its report, and starts no pause of the epics', async () => {
    onList(() => text({ data: { issues: 'none' } }))
    const { state } = await part()
    expect(state).toMatchObject({ kind: 'failed', cause: 'unknown-form' })
    expect(JSON.stringify(state)).toContain('Tool: searchJiraIssuesUsingJql')
    expect((await call<JiraScreen>('jira.list')).state.kind).toBe('ready')
  })

  it('an epic by its key that fails lets the list go on', async () => {
    const { reached, release } = holdList()
    const list = part()
    await reached
    const opened = open('ST-999')
    release()
    expect(message(await opened)).toContain('Deleted, or hidden from you')
    expect((await list).state).toEqual({ kind: 'ready' })
  })

  it('several sites and nothing In work: the group says what to do', async () => {
    jira.sites = [SITE, OTHER_SITE]
    expect(message(await part())).toContain('Paste the address of the issue')
    expect(searches()).toEqual([])
  })
})

describe('an epic that changed after the list was read', () => {
  const listOf = async (): Promise<readonly OpenEpic[]> => withPart([], await part())

  it('closed before the click: it opens as closed, and leaves the list', async () => {
    jira.issues.push(epic(1))
    const rows = await listOf()
    jira.issues.at(-1)!.status = { name: 'Shipped', key: 'done' }
    const { epic: opened } = await open(rows[0]!.url)
    expect(opened).toMatchObject({ key: 'OPS-1', status: { category: 'done' } })
    expect(keys(withOpened(rows, opened!))).toEqual(['ST-1'])
  })

  it('moved and renamed: the row has its new words; an older reading from the disk changes nothing', async () => {
    jira.issues.push(epic(1))
    const rows = await listOf()
    Object.assign(jira.issues.at(-1)!, { summary: 'A new title', updated: '2026-12-27T09:59+0000' })
    const { epic: opened } = await open(rows[0]!.url)
    const after = withOpened(rows, opened!)
    expect(after.map(({ title }) => title)).toEqual(['A new title', 'Export of reports to CSV and PDF'])
    expect(withOpened(after, { ...rows[0]!, status: { name: 'Shipped', category: 'done' } })).toBe(after)
  })

  it('an epic of another site with the same number is not that row', async () => {
    const rows = await listOf()
    const other = { ...rows[0]!, title: 'Theirs', url: `${OTHER_SITE.url}/browse/ST-1` }
    expect(withOpened(rows, other)).toBe(rows)
    expect(withOpened(rows, { ...other, status: { name: 'Shipped', category: 'done' } })).toBe(rows)
  })
})

describe('the person turns to something else while the list is read', () => {
  it.each<[string, () => void]>([
    ['another Integration', () => (on = [SECOND])],
    ['another sign-in', () => signedIn(JIRA_TOKEN, '2026-12-27T09:59:00.000Z')],
  ])('%s: the late answer is dropped, a failure too, and the list is read anew through the new one', async (_name, turn) => {
    const { reached, release } = holdList(failing(400))
    const list = part()
    await reached
    const old = proxy
    turn()
    release()
    expect(await list).toMatchObject({ state: { kind: 'ready' }, first: true, rows: [{ key: 'ST-1' }] })
    expect(searches()).toEqual([OPEN_EPICS_JQL.own, OPEN_EPICS_JQL.own, OPEN_EPICS_JQL.all])
    if (old !== proxy) await old.close()
  })

  it('the first Start work on the site that is being read: that is no change, and the list is read once', async () => {
    const { reached, release } = holdList()
    const list = part()
    await reached
    mkdirSync(join(dataDir(), 'jira'))
    writeFileSync(join(dataDir(), 'jira', 'settings.json'), JSON.stringify({ version: 1, integrationId: FIRST, site: { id: SITE.cloudId, url: SITE.url } }))
    release()
    expect(await list).toMatchObject({ state: { kind: 'ready' }, first: true, rows: [{ key: 'ST-1' }] })
    expect(searches()).toEqual([OPEN_EPICS_JQL.own, OPEN_EPICS_JQL.all])
  })

  it('another site: the late answer is dropped, and the next page of the old site is no page of the new one', async () => {
    const { reached, release } = holdList()
    const list = part()
    await reached
    // The first Start work of the Project, on the second site of the sign-in.
    jira.sites = [SITE, OTHER_SITE]
    mkdirSync(join(dataDir(), 'jira'))
    writeFileSync(join(dataDir(), 'jira', 'settings.json'), JSON.stringify({ version: 1, integrationId: FIRST, site: { id: OTHER_SITE.cloudId, url: OTHER_SITE.url } }))
    release()
    expect((await list).rows.map(({ url }) => url)).toEqual([`${OTHER_SITE.url}/browse/ST-1`])
    expect(jira.calls.at(-1)?.args.cloudId).toBe(OTHER_SITE.cloudId)

    const old = { integrationId: FIRST, siteId: SITE.cloudId, search: 'all', page: 'page-2' } as const
    expect(await part(old)).toMatchObject({ first: true, rows: [{ url: `${OTHER_SITE.url}/browse/ST-1` }] })
    expect(jira.calls.filter(({ args }) => args.nextPageToken !== undefined)).toEqual([])
  })

  it('a sign-in that no longer reaches the site of before, with nothing In work: the site it does reach is read, once', async () => {
    await call<JiraScreen>('jira.startWork', { id: '10056', url: `${SITE.url}/browse/ST-1` })
    await call<JiraScreen>('jira.unlink', { id: '10056' })
    jira.sites = [OTHER_SITE]
    jira.calls.length = 0
    expect(await part()).toMatchObject({ state: { kind: 'ready' }, first: true, rows: [{ url: `${OTHER_SITE.url}/browse/ST-1` }] })
    expect(searches()).toEqual([OPEN_EPICS_JQL.own, OPEN_EPICS_JQL.all])
  })

  it('another sign-in while the second page is read: the list of the new one starts from the top', async () => {
    jira.issues.push(epic(1), epic(2))
    jira.pageSize = 1
    const { next } = await part()
    const { reached, release } = holdList()
    const second = part(next)
    await reached
    const old = proxy
    signedIn(JIRA_TOKEN, '2026-12-27T09:59:00.000Z')
    release()
    expect(await second).toMatchObject({ state: { kind: 'ready' }, first: true, rows: [{ key: 'OPS-2' }] })
    await old.close()
  })

  it('a place that changes in every read ends the reading after the third, and says so', async () => {
    onList(() => {
      on = on[0] === FIRST ? [SECOND] : [FIRST]
      return undefined
    })
    expect(await part()).toEqual({ state: { kind: 'failed', message: 'The Integration, its sign-in or its site kept changing while the list was read. Try again.' }, first: false, rows: [], next: null })
    expect(searches()).toEqual([OPEN_EPICS_JQL.own, OPEN_EPICS_JQL.own, OPEN_EPICS_JQL.own])
  })

  it('the next page of another Integration is no page of this one: the list starts from the top', async () => {
    const old = { integrationId: SECOND, siteId: SITE.cloudId, search: 'all', page: 'page-2' } as const
    expect(await part(old)).toMatchObject({ state: { kind: 'ready' }, first: true, rows: [{ key: 'ST-1' }] })
    expect(jira.calls.filter(({ args }) => args.nextPageToken !== undefined)).toEqual([])
  })

  it('the Integration turned off, or the Project removed: no row comes, and nothing is written', async () => {
    const off = holdList()
    const list = part()
    await off.reached
    on = []
    off.release()
    expect(await list).toEqual({ state: { kind: 'no-integration' }, first: false, rows: [], next: null })

    on = [FIRST]
    const removed = holdList()
    const second = part()
    await removed.reached
    listed = []
    removed.release()
    expect(await second).toEqual({ state: { kind: 'failed', message: 'This Project is no longer in the list.' }, first: false, rows: [], next: null })
    expect(readdirSync(dataDir())).toEqual([])
  })
})
