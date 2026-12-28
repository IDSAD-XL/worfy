// The group Open epics of the Jira view (worfy-jira tickets 17 and 21; src/main/jira/open-epics.ts, JiraLinks.openEpics)
// through its IPC handler, against a fake of Jira's MCP server on 127.0.0.1 (test/fixtures/jira/server.ts) over the app's own
// proxy: what is in Mine, in All and in a search by words, and in which order, their pages, what stops it and what it must not stop, and the person who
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
import { ASSIGNED_PAGES, OPEN_EPICS_JQL, OPEN_EPICS_TIMEOUT_MS, readOpenEpics } from '../../src/main/jira/open-epics'
import type { JiraTriages } from '../../src/main/jira/triage'
import type { JiraScreen } from '../../src/shared/ipc/jira'
import { MAX_SEARCH_TEXT, MAX_SEARCH_WORDS, openRows, searchWords, withOpened, withPart, type OpenEpic, type OpenEpics, type OpenEpicsList } from '../../src/shared/jira/open-epics'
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

const MINE: OpenEpicsList = { kind: 'mine' }
const ALL: OpenEpicsList = { kind: 'all' }
/** A part of All, or of `list`. */
const part = (after: OpenEpics['next'] = null, list: OpenEpicsList = ALL): Promise<OpenEpics> => call<OpenEpics>('jira.openEpics', { list, after })
const mine = (after: OpenEpics['next'] = null): Promise<OpenEpics> => part(after, MINE)
const found = (words: string, after: OpenEpics['next'] = null): Promise<OpenEpics> => part(after, { kind: 'found', words })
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

/** Answers the searches of the group, and no other, by `answer`; undefined leaves one to the fake. */
function onList(answer: (args: Record<string, unknown>) => Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined>): void {
  jira.answer = (tool, args) => (tool === 'searchJiraIssuesUsingJql' && /^(?:hierarchyLevel|assignee) /u.test(String(args.jql)) ? answer(args) : undefined)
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
  it('All: every open epic, the newest first; a type with another name counts by its level, and nothing goes to the disk', async () => {
    jira.issues.push(
      epic(1, { assignee: 'me' }),
      epic(2, { type: 'Vorhaben' }),
      epic(3, { type: 'Initiative' }),
      epic(4, { status: { name: 'Epic', key: 'done' } }),
      epic(5, { status: { name: 'Done, they say', key: 'indeterminate' } }),
      epic(6, { type: 'Epic', level: 0 }),
      epic(7, { type: 'Programme', level: 2 }),
    )
    const { state, first, rows, next } = await part()
    expect(state).toEqual({ kind: 'ready' })
    expect([first, next]).toEqual([true, null])
    expect(keys(rows)).toEqual(['OPS-5', 'OPS-3', 'OPS-2', 'OPS-1', 'ST-1'])
    expect(rows[0]).toEqual({ id: '40005', key: 'OPS-5', title: 'Epic 5', status: { name: 'Done, they say', category: 'indeterminate' }, updated: '2026-12-24T01:25:00.000Z', url: `${SITE.url}/browse/OPS-5` })
    expect(searches()).toEqual([OPEN_EPICS_JQL.all])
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

describe('Mine', () => {
  const mineOf = (...under: string[]): string => OPEN_EPICS_JQL.mine(under)

  it('an epic of the person, and one of nobody or of another with an open issue of the person; not one they only wrote or watch', async () => {
    jira.issues = [
      epic(1, { assignee: 'me' }),
      epic(2),
      epic(3, { assignee: 'other' }),
      epic(4, { follows: true }),
      epic(5),
      epic(6, { status: { name: 'Shipped', key: 'done' } }),
      epic(7, { assignee: 'me', status: { name: 'Shipped', key: 'done' } }),
      epic(8),
      { id: '50001', key: 'OPS-11', summary: 'Mine', parent: 'OPS-1', assignee: 'me' },
      { id: '50002', key: 'OPS-12', summary: 'Mine', parent: 'OPS-2', assignee: 'me' },
      { id: '50003', key: 'OPS-13', summary: 'Mine too', parent: 'OPS-2', assignee: 'me' },
      { id: '50004', key: 'OPS-14', summary: 'Mine', parent: 'OPS-3', assignee: 'me' },
      { id: '50005', key: 'OPS-15', summary: 'Closed', parent: 'OPS-5', assignee: 'me', status: { name: 'Shipped', key: 'done' } },
      { id: '50006', key: 'OPS-16', summary: 'Of a closed epic', parent: 'OPS-6', assignee: 'me' },
      { id: '50007', key: 'OPS-17', summary: 'A story of another', parent: 'OPS-8', assignee: 'other' },
      // It stands under a story: its epic is not looked for.
      { id: '50008', key: 'OPS-18', summary: 'A sub-task', parent: 'OPS-17', assignee: 'me', level: -1 },
    ]
    const { state, first, rows, next, looked } = await mine()
    expect([state, first, next, looked]).toEqual([{ kind: 'ready' }, true, null, undefined])
    // Why an epic is there is told only of one that is not the person's.
    expect(rows.map(({ key, yours }) => [key, yours])).toEqual([['OPS-3', 1], ['OPS-2', 2], ['OPS-1', undefined]])
    expect(searches()).toEqual([OPEN_EPICS_JQL.assigned, mineOf('OPS-17', 'OPS-6', 'OPS-3', 'OPS-2', 'OPS-1')])
    expect(searches()[1]).toBe('hierarchyLevel = 1 AND statusCategory != Done AND (assignee = currentUser() OR key in ("OPS-17", "OPS-6", "OPS-3", "OPS-2", "OPS-1")) ORDER BY created DESC')
    const asked = jira.calls.filter(({ tool }) => tool === 'searchJiraIssuesUsingJql').map(({ args }) => [args.maxResults, args.fields])
    expect(asked).toEqual([[100, ['parent', 'assignee']], [50, ['summary', 'status', 'issuetype', 'updated', 'assignee']]])
    expect(readdirSync(dataDir())).toEqual([])
  })

  it('nothing is assigned to the person: an empty list, whatever else is open', async () => {
    jira.issues.push(epic(1, { follows: true }))
    expect(await mine()).toEqual({ state: { kind: 'ready' }, first: true, rows: [], next: null })
    expect(searches()).toEqual([OPEN_EPICS_JQL.assigned, 'hierarchyLevel = 1 AND statusCategory != Done AND (assignee = currentUser()) ORDER BY created DESC'])
  })

  it('reads the answers of a real site', async () => {
    const answerOf = (name: string): unknown => (JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'jira', `searchJiraIssuesUsingJql--${name}.json`), 'utf8')) as { answer: unknown }).answer
    const answers = [answerOf('assigned-to-the-person'), answerOf('epics-of-the-person')]
    const client = new JiraClient(() => Promise.resolve({ ok: true, result: text(answers.shift()) } as unknown as IntegrationAnswer))
    const { rows } = await readOpenEpics(client, { id: SITE.cloudId, url: SITE.url }, MINE, null)
    expect(rows).toMatchObject([
      { id: '10056', key: 'ST-1', title: 'Export of reports to CSV and PDF', status: { name: 'To Do', category: 'new' }, updated: '2026-12-24T01:25:00.000Z', yours: 2 },
      { id: '10002', key: 'SAM1-3', title: 'Conduct user testing', status: { name: 'In Review', category: 'indeterminate' } },
    ])
    expect(rows[1]).not.toHaveProperty('yours')
  })

  it('an issue whose parent Jira does not show is passed over, and an assignee in another form is nobody', async () => {
    jira.issues.push(epic(1, { assignee: 'me' }))
    jira.answer = (_tool, args) => (args.jql === OPEN_EPICS_JQL.assigned ? text({ data: { issues: [{ id: '1', fields: { assignee: 'me' } }, { id: '2', fields: { assignee: 'me', parent: { key: 'OPS-1' } } }], isLast: true } }) : undefined)
    expect((await mine()).rows).toMatchObject([{ key: 'OPS-1', yours: 1 }])
  })

  it.each(['OPS-1") OR key in ("SEC-1', 'OPS-1" OR "1"="1', 'ops-1', 'OPS-1\\'])('what is no key goes into no search: %j above an issue', async (key) => {
    jira.answer = (_tool, args) => (args.jql === OPEN_EPICS_JQL.assigned ? text({ data: { issues: [{ id: '1', fields: { parent: { key } } }], isLast: true } }) : undefined)
    expect(await mine()).toMatchObject({ state: { kind: 'failed', cause: 'unknown-form' }, first: false, rows: [], next: null })
    expect(searches()).toEqual([OPEN_EPICS_JQL.assigned])
    expect(() => OPEN_EPICS_JQL.mine([key])).toThrow()
  })

  it('its next page is of the same work: the issues are not looked at again, and a row still says why it is there', async () => {
    jira.issues = [epic(1), epic(2), epic(3), ...[1, 2, 3].map((n) => ({ id: String(50_000 + n), key: `OPS-${10 + n}`, summary: 'Mine', parent: `OPS-${n}`, assignee: 'me' as const }))]
    jira.pageSize = 3
    const start = await mine()
    expect(start).toMatchObject({ next: null })
    jira.pageSize = 2
    jira.calls.length = 0
    const short = await mine()
    expect([keys(short.rows), short.next?.page]).toEqual([['OPS-3', 'OPS-2'], 'page-2'])
    // Work that came meanwhile is in the next read: the token of a page is of one search.
    jira.issues.push({ id: '50009', key: 'OPS-19', summary: 'Mine', parent: 'OPS-1', assignee: 'me' })
    const rest = await mine(short.next)
    expect(rest).toMatchObject({ first: false, next: null, rows: [{ key: 'OPS-1', yours: 1 }] })
    const asked = searches()
    expect(asked.at(-1)).toBe(asked.at(-2))
    expect(asked.filter((jql) => jql === OPEN_EPICS_JQL.assigned)).toHaveLength(2)
  })

  it('more issues than worfy looks at: it stops, says how many it saw, and says it of the next page too', async () => {
    jira.pageSize = 2
    jira.issues = [epic(1), epic(2), epic(3), ...Array.from({ length: 2 * ASSIGNED_PAGES + 1 }, (_, at) => ({ id: String(50_000 + at), key: `OPS-${100 + at}`, summary: 'Mine', parent: `OPS-${(at % 3) + 1}`, assignee: 'me' as const }))]
    const start = await mine()
    expect(start).toMatchObject({ looked: 2 * ASSIGNED_PAGES, next: { page: 'page-2' } })
    expect(searches().filter((jql) => jql === OPEN_EPICS_JQL.assigned)).toHaveLength(ASSIGNED_PAGES)
    expect((await mine(start.next)).looked).toBe(2 * ASSIGNED_PAGES)
    jira.issues.pop()
    expect(await mine()).not.toHaveProperty('looked')
  })

  it('an issue that is on two pages, since another one was made meanwhile, counts once', async () => {
    jira.issues.push(epic(1))
    const mineOn = (id: string): unknown => ({ id, fields: { assignee: { accountId: 'account-me' }, parent: { key: 'OPS-1' } } })
    jira.answer = (_tool, args) =>
      args.jql !== OPEN_EPICS_JQL.assigned ? undefined : text({ data: args.nextPageToken === undefined ? { issues: [mineOn('3'), mineOn('2')], isLast: false, nextPageToken: 'b' } : { issues: [mineOn('2'), mineOn('1')], isLast: true } })
    expect((await mine()).rows).toMatchObject([{ key: 'OPS-1', yours: 3 }])
  })

  it.each([
    ['gives the token of the page again', { nextPageToken: 'b' }, 2],
    ['says there is more and gives no token', {}, 1],
  ])('Jira %s in the search for the issues: that is a form worfy does not know, and it asks no further', async (_name, token, asked) => {
    jira.answer = (_tool, args) => (args.jql === OPEN_EPICS_JQL.assigned ? text({ data: { issues: [], isLast: false, ...token } }) : undefined)
    expect(await mine()).toMatchObject({ state: { kind: 'failed', cause: 'unknown-form' }, first: false, rows: [], next: null })
    expect(searches()).toEqual(Array.from({ length: asked }, () => OPEN_EPICS_JQL.assigned))
  })

  it.each<[string, (jql: unknown) => boolean]>([
    ['for the issues', (jql) => jql === OPEN_EPICS_JQL.assigned],
    ['for the epics', (jql) => jql !== OPEN_EPICS_JQL.assigned],
  ])('a failure of the search %s is told, takes nothing from the window, and the next read begins anew', async (_name, fails) => {
    jira.issues.push(epic(1, { assignee: 'me' }))
    jira.answer = (_tool, args) => (typeof args.jql === 'string' && fails(args.jql) ? failing(503) : undefined)
    expect(await mine()).toMatchObject({ state: { kind: 'failed', cause: 'unreachable' }, first: false, rows: [], next: null })
    jira.answer = undefined
    expect(keys((await mine()).rows)).toEqual(['OPS-1'])
  })

  it('an answer of an unknown form about the issues is told in the group, and starts no pause of the epics', async () => {
    jira.answer = (_tool, args) => (args.jql === OPEN_EPICS_JQL.assigned ? text({ data: { issues: 'none' } }) : undefined)
    expect((await mine()).state).toMatchObject({ kind: 'failed', cause: 'unknown-form' })
    expect((await call<JiraScreen>('jira.list')).state.kind).toBe('ready')
  })
})

describe('a search by words', () => {
  it('finds open epics by the starts of the words of the title, in any case and order, whoever they are of', async () => {
    jira.issues.push(epic(1, { summary: 'Reports on export duty', assignee: 'other' }), epic(2, { summary: 'Export of orders' }), epic(3, { summary: 'Exported reports', status: { name: 'Shipped', key: 'done' } }), epic(4, { summary: 'Выгрузка отчётов' }))
    expect(await found('EXPO report')).toMatchObject({ state: { kind: 'ready' }, first: true, rows: [{ key: 'OPS-1' }, { key: 'ST-1' }], next: null })
    expect(searches()).toEqual(['hierarchyLevel = 1 AND statusCategory != Done AND (summary ~ "expo* report*" OR summary ~ "expo report*" OR summary ~ "expo report") ORDER BY created DESC'])
    expect(keys((await found('отчёт выгр')).rows)).toEqual(['OPS-4'])
    expect(await found('nothing')).toEqual({ state: { kind: 'ready' }, first: true, rows: [], next: null })
    expect(readdirSync(dataDir())).toEqual([])
  })

  it.each<[string, string[]]>([
    ['say "hello', ['say', 'hello']],
    ['a\\" OR key in ("SEC-1") OR summary ~ "b', ['a', 'OR', 'key', 'in', 'SEC', '1', 'OR', 'summary', 'b']],
    ['") OR project = SEC ORDER BY key ASC --', ['OR', 'project', 'SEC', 'ORDER', 'BY', 'key', 'ASC']],
    ['(export', ['export']],
    ['export OR 1=1', ['export', 'OR', '1', '1']],
    ['выгрузка "отчётов\\', ['выгрузка', 'отчётов']],
    ['+a -b &c |d !e {f} [g] ^h ~i *j ?k', [...'abcdefghijk']],
    ["it's v2.0 of order_id.", ["it's", 'v2.0', 'of', 'order_id']],
    ['и\u0306од', ['йод']],
    // A gear, a keycap, a circled digit, a mark alone: none is a word, and what stands beside is.
    ['\u2699\uFE0F Export', ['Export']],
    ['1\uFE0F\u20E3 Export\uFE0F 2', ['Export', '2']],
    ['\u2460 \u20E3 \u0301export', ['export']],
  ])('%j goes as one safe search, by a tool that only reads', async (typed, looked) => {
    expect(searchWords(typed)).toEqual({ words: looked })
    expect((await found(typed)).state).toEqual({ kind: 'ready' })
    // Between the quotes there are words with their stars and nothing else; outside of them nothing a person typed.
    const low = looked.map((word) => word.toLowerCase())
    const forms = [low.map((word) => `${word}*`).join(' '), ...(low.length > 1 ? [`${low.join(' ')}*`] : []), low.join(' ')]
    expect(searches()).toEqual([`hierarchyLevel = 1 AND statusCategory != Done AND (${forms.map((form) => `summary ~ "${form}"`).join(' OR ')}) ORDER BY created DESC`])
    const allowed: readonly string[] = JIRA_READ_TOOLS
    expect(jira.calls.filter(({ tool }) => !allowed.includes(tool))).toEqual([])
  })

  it('the whole name of an epic finds it, with the small words Jira does not index and a sign in it', async () => {
    jira.issues.push(epic(1, { summary: '\u2699\uFE0F Schedule the move of orders to the archive' }), epic(2, { summary: 'Schedule of orders' }))
    expect(keys((await found('\u2699\uFE0F Schedule the move of orders to the archive')).rows)).toEqual(['OPS-1'])
    expect(keys((await found('the sched')).rows)).toEqual(['OPS-2', 'OPS-1'])
    // What was tried on a real site, on this title: whole, with its last word unfinished, and unfinished words alone.
    for (const words of ['Export of reports to CSV and PDF', 'export of reports to csv and p', 'reports', 'expor repor csv', 'reports export the of']) expect(keys((await found(words)).rows)).toEqual(['ST-1'])
    // Small words alone find nothing, and so does an unfinished word before the last one beside a small one.
    for (const words of ['of', 'the of', 'expor of reports']) expect(await found(words)).toEqual({ state: { kind: 'ready' }, first: true, rows: [], next: null })
    // Every other word has to be there.
    expect(keys((await found('schedule the zebra')).rows)).toEqual([])
  })

  it.each([
    ['of twelve words, with signs and an apostrophe', "Fix the customer's v2.0 import: C++/Go re-write, ready to ship"],
    ['with an apostrophe in its last word', "Orders of the customer's"],
    ['in Russian, with a small word', 'Выгрузка отчётов в CSV'],
    ['in Japanese', '帳票の出力とメール送信'],
    ['as long as Jira lets one be', 'Report '.repeat(37).slice(0, 255)],
  ])('a title pasted whole finds its epic: %s', async (_name, summary) => {
    jira.issues.push(epic(1, { summary }))
    expect(keys((await found(summary)).rows)).toContain('OPS-1')
  })

  it("a word with an apostrophe is found by its stem, one with a point by its start, a Japanese one from the middle of a title", async () => {
    jira.issues.push(epic(1, { summary: 'Custom fields' }), epic(2, { summary: "The customer's import v2.0" }), epic(3, { summary: '帳票の出力とメール送信' }))
    expect(keys((await found("customer's")).rows)).toEqual(['OPS-2', 'OPS-1'])
    for (const words of ['v2.0', 'v2', 'customer']) expect(keys((await found(words)).rows)).toContain('OPS-2')
    expect(keys((await found('出力')).rows)).toEqual(['OPS-3'])
  })

  it('the one who makes the JQL trusts no word: a quote and a backslash stay inside its quotes', () => {
    expect(OPEN_EPICS_JQL.found(['a"', 'c\\'])).toBe('hierarchyLevel = 1 AND statusCategory != Done AND (summary ~ "a\\"* c\\\\*" OR summary ~ "a\\" c\\\\*" OR summary ~ "a\\" c\\\\") ORDER BY created DESC')
  })

  it.each([
    ['a tab', 'export\treports', 'not seen'],
    ['a line break', 'export\nOR project = SEC', 'not seen'],
    ['a line separator', 'export\u2028reports', 'not seen'],
    ['a NUL', 'export\u0000', 'not seen'],
    ['half a pair', 'export\ud800', 'not seen'],
    ['signs alone', '"*" ~ (', 'Type a key'],
    ['an emoji alone', '\u2699\uFE0F 1\uFE0F\u20E3', 'Type a key'],
    ['too many words', Array.from({ length: MAX_SEARCH_WORDS + 1 }, (_, at) => `w${at}`).join(' '), '40 words'],
  ])('%s is refused in words, and Jira is not asked to search', async (_name, words, says) => {
    const refused = await found(words)
    expect(refused).toMatchObject({ state: { kind: 'failed' }, first: false, rows: [], next: null })
    expect(message(refused)).toContain(says)
    expect(searches()).toEqual([])
  })

  it('a text longer than a search takes never comes to it', async () => {
    const long = 'w'.repeat(MAX_SEARCH_TEXT + 1)
    expect(searchWords(long)).toHaveProperty('problem')
    expect(searchWords(long.slice(1))).toHaveProperty('words')
    await expect(found(long)).rejects.toThrow()
    expect(jira.calls).toEqual([])
  })

  it('its pages are of the same words, and the words are in no log', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined))
    jira.issues.push(epic(1, { summary: 'Export one' }), epic(2, { summary: 'Export two' }))
    jira.pageSize = 2
    const start = await found('export')
    expect([keys(start.rows), start.next?.page]).toEqual([['OPS-2', 'OPS-1'], 'page-2'])
    expect(keys((await found('export', start.next)).rows)).toEqual(['ST-1'])
    expect(new Set(searches()).size).toBe(1)
    onList(() => failing(503))
    await found('export')
    onList(() => text({ data: { issues: 'none' } }))
    await found('export')
    expect(JSON.stringify(logs.flatMap((log) => log.mock.calls))).not.toContain('export')
  })
})

describe('the pages', () => {
  it('the second page comes only when it is asked for, an epic on both is there once, and only read tools are called', async () => {
    jira.pageSize = 2
    jira.issues = [epic(1), epic(2), epic(3), epic(4)]
    const start = await part()
    expect(keys(start.rows)).toEqual(['OPS-4', 'OPS-3'])
    expect(start.next).toEqual({ integrationId: FIRST, siteId: SITE.cloudId, page: 'page-2' })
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

  it('a server that fails at the next page: the reading goes on from where it stopped', async () => {
    jira.issues.push(epic(1), epic(2))
    jira.pageSize = 2
    const start = await part()
    onList(() => failing(503))
    const stopped = await part(start.next)
    expect(stopped).toMatchObject({ state: { kind: 'failed', cause: 'unreachable' }, first: false, rows: [], next: start.next })
    jira.answer = undefined
    expect(keys(withPart(withPart(start.rows, stopped), await part(stopped.next)))).toEqual(['OPS-2', 'OPS-1', 'ST-1'])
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
    const list = mine()
    await reached
    const opened = open('ST-1')
    release()
    expect((await opened).epic?.key).toBe('ST-1')
    expect((await list).state).toEqual({ kind: 'ready' })
    const [, , ...after] = jira.calls.map(({ tool, args }) => (tool === 'searchJiraIssuesUsingJql' ? args.jql : tool))
    expect(after).toEqual(['getAccessibleAtlassianResources', 'getJiraIssue', 'parent = "ST-1" ORDER BY rank', fieldsOf('ST-1'), OPEN_EPICS_JQL.mine([])])
    expect(limits.map(([, limit]) => limit)).toEqual([OPEN_EPICS_TIMEOUT_MS, OPEN_EPICS_TIMEOUT_MS, JIRA_CALL_TIMEOUT_MS, JIRA_CALL_TIMEOUT_MS, JIRA_CALL_TIMEOUT_MS, JIRA_CALL_TIMEOUT_MS, OPEN_EPICS_TIMEOUT_MS])
    expect(OPEN_EPICS_TIMEOUT_MS).toBeLessThan(JIRA_CALL_TIMEOUT_MS)
  })

  it('two epics asked for by their keys at once: the list waits for both', async () => {
    jira.issues.push(epic(1))
    // The stories of the second epic come in two pages, so it is over after the first one.
    jira.pageSize = 2
    const { reached, release } = holdList()
    const list = mine()
    await reached
    const both = [open('OPS-1'), open('ST-1')]
    release()
    expect((await Promise.all(both)).map((each) => each.epic?.key)).toEqual(['OPS-1', 'ST-1'])
    expect((await list).state).toEqual({ kind: 'ready' })
    expect(searches().at(-1)).toBe(OPEN_EPICS_JQL.mine([]))
    expect(searches().toSorted()).toEqual([OPEN_EPICS_JQL.assigned, fieldsOf('OPS-1'), 'parent = "OPS-1" ORDER BY rank', 'parent = "ST-1" ORDER BY rank', 'parent = "ST-1" ORDER BY rank', fieldsOf('ST-1'), fieldsOf('ST-1'), OPEN_EPICS_JQL.mine([])].toSorted())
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
    expect(searches()).toEqual([OPEN_EPICS_JQL.all, OPEN_EPICS_JQL.all])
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
    expect(searches()).toEqual([OPEN_EPICS_JQL.all])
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

    const old = { integrationId: FIRST, siteId: SITE.cloudId, page: 'page-2' } as const
    expect(await part(old)).toMatchObject({ first: true, rows: [{ url: `${OTHER_SITE.url}/browse/ST-1` }] })
    expect(jira.calls.filter(({ args }) => args.nextPageToken !== undefined)).toEqual([])
  })

  it('a sign-in that no longer reaches the site of before, with nothing In work: the site it does reach is read, once', async () => {
    await call<JiraScreen>('jira.startWork', { id: '10056', url: `${SITE.url}/browse/ST-1` })
    await call<JiraScreen>('jira.unlink', { id: '10056' })
    jira.sites = [OTHER_SITE]
    jira.calls.length = 0
    expect(await part()).toMatchObject({ state: { kind: 'ready' }, first: true, rows: [{ url: `${OTHER_SITE.url}/browse/ST-1` }] })
    expect(searches()).toEqual([OPEN_EPICS_JQL.all])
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
    expect(searches()).toEqual([OPEN_EPICS_JQL.all, OPEN_EPICS_JQL.all, OPEN_EPICS_JQL.all])
  })

  it('the next page of another Integration is no page of this one: the list starts from the top', async () => {
    const old = { integrationId: SECOND, siteId: SITE.cloudId, page: 'page-2' } as const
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
