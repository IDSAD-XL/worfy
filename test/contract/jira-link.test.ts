// The Jira link through its IPC handlers (worfy-jira ticket 01; src/main/ipc/jira.ts, src/main/jira/link.ts and store.ts)
// against a fake of Jira's MCP server on 127.0.0.1 (test/fixtures/jira/server.ts), over the app's own proxy: open an
// issue, Start work, a restart, Unlink, and what must not happen while a read runs. Nothing here asks a model.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IntegrationProxy } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { jiraHandlers } from '../../src/main/ipc/jira'
import { JIRA_READ_TOOLS } from '../../src/main/jira/client'
import { JiraLinks } from '../../src/main/jira/link'
import type { JiraTriages } from '../../src/main/jira/triage'
import { JiraStore } from '../../src/main/jira/store'
import type { JiraScreen } from '../../src/shared/ipc/jira'
import { JIRA_TOKEN, OTHER_SITE, SITE, issueForm, startFakeJira, text, type FakeJira } from '../fixtures/jira/server'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const URL_1 = `${SITE.url}/browse/ST-1`
const INTEGRATION = '00000000-0000-4000-8000-0000000000e1'

let root: string
let jira: FakeJira
let store: IntegrationStore
let proxy: IntegrationProxy
let enabled: boolean
let listed: string[]
/** What the list holds for each Project: another object once it was added again. */
let entry: Record<string, object>
let changed: string[]
let call: ReturnType<typeof start>

const dataDir = (id: string): string => join(root, 'data', id)
const epics = (id = 'p1'): string => join(dataDir(id), 'jira', 'epics')
const file = (id: string, name: string): string => join(epics(), id, name)
const read = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
const toolsCalled = (): string[] => jira.calls.map((each) => each.tool)

/** The handlers as the app makes them, over nothing kept in memory: calling it again is a restart. */
function start() {
  const links = new JiraLinks({
    dataDir: (id) => (listed.includes(id) ? dataDir(id) : undefined),
    project: (id) => (listed.includes(id) ? entry[id] : undefined),
    integrations: () => store.list(),
    entries: () => [{ id: INTEGRATION, enabled, tools: 'all', autopilot: false }],
    request: (...args) => proxy.request(...args),
    changed: (id) => void changed.push(id),
    now: () => new Date('2026-12-27T10:00:00.000Z'),
  })
  // Triage has tests of its own (jira-triage.test.ts): here none begins.
  const module = jiraHandlers(links, { start: () => undefined, stop: () => undefined } as unknown as JiraTriages, () => Promise.resolve(null))
  return async (channel: string, input: Record<string, unknown> = {}): Promise<JiraScreen> => {
    const handler = module.find((entry) => entry.channel.name === channel)
    if (handler === undefined) throw new Error(`no handler for ${channel}`)
    const answer: unknown = await handler.handle(handler.channel.input.parse({ projectId: 'p1', ...input }), { event: {} as never })
    // As the app sends it: by the schema of the channel.
    return (handler.channel as unknown as { output: { parse(value: unknown): JiraScreen } }).output.parse(answer)
  }
}

const startWork = (id = '10056', url = URL_1): Promise<JiraScreen> => call('jira.startWork', { id, url })

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-jira-link-')))
  jira = await startFakeJira()
  store = new IntegrationStore(join(root, 'integrations'))
  proxy = new IntegrationProxy({ store })
  // Written as the file of the Machine: the store adds a service of the catalogue at its own address only.
  mkdirSync(join(root, 'integrations'))
  const one = { id: INTEGRATION, service: 'atlassian', label: 'Jira', serverName: 'jira', transport: { kind: 'http', url: jira.url }, auth: 'bearer', headerName: null, signIn: null, onIn: 'all' }
  writeFileSync(join(root, 'integrations', 'integrations.json'), JSON.stringify({ version: 1, integrations: [one] }))
  store.setSecret(INTEGRATION, 'access', JIRA_TOKEN)
  enabled = true
  listed = ['p1', 'p2']
  entry = { p1: {}, p2: {} }
  changed = []
  for (const id of listed) mkdirSync(dataDir(id), { recursive: true })
  call = start()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await proxy.close()
  await jira.close()
  removeTestTree(root)
})

/** Holds every call of `tool` (about the issue `id`, when given) until the returned function lets it go; `reached` resolves when the first came in. */
function hold(tool: string, id?: string): { reached: Promise<void>; release: () => void } {
  let release = (): void => undefined
  let reach = (): void => undefined
  const reached = new Promise<void>((resolve) => (reach = resolve))
  const released = new Promise<void>((resolve) => (release = resolve))
  jira.answer = async (name, args) => {
    if (name !== tool || (id !== undefined && args.issueIdOrKey !== id)) return undefined
    reach()
    await released
    return undefined
  }
  return { reached, release: () => release() }
}

/**
 * ST-1 gets six more stories, each with a comment: a read of it has calls left after `hold` let it go. The calls of one
 * Integration take turns, so a shorter read that began later ends first.
 */
function longEpic(): void {
  for (let n = 0; n < 6; n++) jira.issues.push({ id: String(30_000 + n), key: `ST-${30 + n}`, parent: 'ST-1', summary: 'One more story', comments: ['One.'] })
  jira.pageSize = 100
}

describe('key → Start work → restart → Unlink', () => {
  it('calls read tools alone, keeps the epic on this Machine and deletes all of it', async () => {
    const opened = await call('jira.open', { ref: 'st-1' })
    expect(opened).toMatchObject({ state: { kind: 'ready' }, inWork: [], epic: { id: '10056', key: 'ST-1', epic: true, url: URL_1, title: 'Export of reports to CSV and PDF' } })
    // Every page of the stories, in the team's order and words.
    expect(opened.epic?.stories.map((story) => [story.key, story.status.name])).toEqual([['ST-2', 'To Do'], ['ST-3', 'Shipped'], ['ST-4', 'In review']])
    expect(existsSync(join(dataDir('p1'), 'jira'))).toBe(false)

    const started = await startWork()
    expect(started.inWork.map((row) => row.key)).toEqual(['ST-1'])
    expect(changed).toEqual(['p1'])
    expect(read(file('10056', 'link.json'))).toMatchObject({ version: 1, id: '10056', key: 'ST-1', title: 'Export of reports to CSV and PDF', startedAt: '2026-12-27T10:00:00.000Z' })
    const snapshot = read(file('10056', 'snapshot.json')) as { version: number; epic: { comments: unknown }; stories: { key: string; comments: { total: number; items: { body: string }[] } }[] }
    expect(snapshot.version).toBe(1)
    expect(snapshot.epic.comments).toMatchObject({ total: 1, items: [{ author: 'Reporter One', body: 'Decision: the separator stays a comma.' }] })
    expect(snapshot.stories[1]?.comments.items.map((comment) => comment.body)).toEqual(['The font is ready.', 'Checked on a phone.'])
    expect(read(join(dataDir('p1'), 'jira', 'settings.json'))).toEqual({ version: 1, integrationId: INTEGRATION, site: { id: SITE.cloudId, url: SITE.url }, readOnlyFor: [INTEGRATION] })

    // After a restart the row and the epic come from the disk.
    const before = jira.calls.length
    call = start()
    expect((await call('jira.list')).inWork).toMatchObject([{ key: 'ST-1', title: 'Export of reports to CSV and PDF', status: { name: 'To Do' }, updated: '2026-12-24T01:25:00.000Z' }])
    expect((await call('jira.show', { id: '10056' })).epic).toEqual(started.epic)
    expect(jira.calls.length).toBe(before)

    expect(await call('jira.unlink', { id: '10056' })).toMatchObject({ state: { kind: 'ready' }, inWork: [], epic: null })
    expect(readdirSync(epics())).toEqual([])
    expect(toolsCalled().filter((tool) => !(JIRA_READ_TOOLS as readonly string[]).includes(tool))).toEqual([])
    expect(toolsCalled()).not.toContain('getConfluenceContent')
  })

  it('Unlink leaves the other Jira links as they were', async () => {
    jira.issues.push({ id: '20000', key: 'ST-9', summary: 'Another epic' })
    await startWork()
    await startWork('20000')
    const other = readFileSync(file('20000', 'snapshot.json'), 'utf8')
    expect((await call('jira.unlink', { id: '10056' })).inWork.map((row) => row.key)).toEqual(['ST-9'])
    expect(readdirSync(epics())).toEqual(['20000'])
    expect(readFileSync(file('20000', 'snapshot.json'), 'utf8')).toBe(other)
  })

  it('opening an epic In work again keeps what Jira holds now', async () => {
    await startWork()
    const epic = jira.issues[0]
    if (epic !== undefined) Object.assign(epic, { summary: 'Export of reports', key: 'MV-7', status: { name: 'Doing', key: 'indeterminate' } })
    for (const issue of jira.issues) if (issue.parent !== undefined) issue.parent = 'MV-7'
    const again = await call('jira.open', { ref: 'MV-7' })
    // The key moved, the id did not: one link, one folder.
    expect(again.inWork).toMatchObject([{ id: '10056', key: 'MV-7', title: 'Export of reports', status: { name: 'Doing' } }])
    expect(readdirSync(epics())).toEqual(['10056'])
    expect(read(file('10056', 'link.json')).startedAt).toBe('2026-12-27T10:00:00.000Z')
    expect(again.inWork).toMatchObject([{ startedAt: '2026-12-27T10:00:00.000Z' }])
  })
})

describe('what stops a read', () => {
  it('a text that is no key, and an address of another site, before a search', async () => {
    for (const ref of ['X-1 OR project = Y', '', 'https://example.atlassian.net/wiki/spaces/ST']) {
      expect((await call('jira.open', { ref })).state).toMatchObject({ kind: 'failed', message: expect.stringContaining('Type a key') as string })
    }
    expect(jira.calls).toEqual([])
    const other = await call('jira.open', { ref: 'https://stranger.atlassian.net/browse/ST-1' })
    expect(other.state).toEqual({ kind: 'failed', message: 'This sign-in does not reach stranger.atlassian.net. It reaches example.atlassian.net.' })
    expect(toolsCalled()).toEqual(['getAccessibleAtlassianResources'])
  })

  it('the channel refuses an id that is not digits', async () => {
    for (const id of ['../../p2', '10056/..', '-1', '']) {
      for (const channel of ['jira.show', 'jira.startWork', 'jira.unlink']) await expect(call(channel, { id, url: URL_1 })).rejects.toThrow()
    }
    expect(jira.calls).toEqual([])
  })

  it('several sites: a key asks which one, and one Project works with one site', async () => {
    jira.sites = [SITE, OTHER_SITE]
    expect((await call('jira.open', { ref: 'ST-1' })).state).toEqual({ kind: 'choose-site' })
    const opened = await call('jira.open', { ref: `${OTHER_SITE.url}/browse/ST-1` })
    expect(opened.epic?.url).toBe(`${OTHER_SITE.url}/browse/ST-1`)
    // Start work reads the site of the page, not a guess.
    await startWork('10056', opened.epic?.url)
    expect(read(join(dataDir('p1'), 'jira', 'settings.json')).site).toEqual({ id: OTHER_SITE.cloudId, url: OTHER_SITE.url })
    expect((await call('jira.open', { ref: 'ST-1' })).epic?.url).toBe(`${OTHER_SITE.url}/browse/ST-1`)
    const refused = await call('jira.open', { ref: URL_1 })
    expect(refused.state).toMatchObject({ kind: 'failed', message: expect.stringContaining('Unlink them') as string })
    // Nothing In work: the Project may take the other site.
    await call('jira.unlink', { id: '10056' })
    expect((await call('jira.open', { ref: URL_1 })).epic?.url).toBe(URL_1)
  })

  it('several sites: the site In work holds without settings.json too, and when another epic was started during the read', async () => {
    jira.sites = [SITE, OTHER_SITE]
    await startWork()
    writeFileSync(join(dataDir('p1'), 'jira', 'settings.json'), '{"version": 1, "integ')
    expect((await call('jira.open', { ref: `${OTHER_SITE.url}/browse/ST-1` })).state).toMatchObject({ kind: 'failed', message: expect.stringContaining('Unlink them') as string })
    expect((await startWork()).state.kind).toBe('ready')
    await call('jira.unlink', { id: '10056' })

    longEpic()
    jira.issues.push({ id: '20000', key: 'ST-9', summary: 'Another epic' })
    const { reached, release } = hold('listJiraIssueComments')
    const slow = startWork()
    await reached
    const quick = startWork('20000', `${OTHER_SITE.url}/browse/ST-9`)
    release()
    expect((await quick).inWork).toHaveLength(1)
    expect((await slow).state).toMatchObject({ kind: 'failed', message: expect.stringContaining('Unlink them') as string })
    expect(readdirSync(epics())).toEqual(['20000'])
  })

  it('the Integration off in the Project: no call, and the rows In work stay', async () => {
    await startWork()
    const before = jira.calls.length
    enabled = false
    expect(await call('jira.open', { ref: 'ST-1' })).toMatchObject({ state: { kind: 'no-integration' }, inWork: [{ key: 'ST-1' }], epic: { key: 'ST-1' } })
    expect(await call('jira.list')).toMatchObject({ state: { kind: 'no-integration' }, inWork: [{ key: 'ST-1' }] })
    expect(jira.calls.length).toBe(before)
  })

  it('a sign-in that ended says where to sign in, and the last snapshot stays on the screen', async () => {
    await startWork()
    const kept = readFileSync(file('10056', 'snapshot.json'), 'utf8')
    jira.revoke(JIRA_TOKEN)
    const failed = await call('jira.open', { ref: 'ST-1' })
    expect(failed).toMatchObject({ state: { kind: 'failed', message: expect.stringContaining('Project settings → Integrations') as string }, epic: { key: 'ST-1' } })
    expect(readFileSync(file('10056', 'snapshot.json'), 'utf8')).toBe(kept)
  })

  it('an answer of an unknown form leaves the old snapshot, and of a new epic nothing', async () => {
    await startWork()
    const kept = readFileSync(file('10056', 'snapshot.json'), 'utf8')
    jira.answer = (tool) => (tool === 'listJiraIssueComments' ? text({ data: { comments: 'none' } }) : undefined)
    expect((await call('jira.open', { ref: 'ST-1' })).state).toMatchObject({ kind: 'failed', message: expect.stringContaining('form worfy does not know') as string })
    expect(readFileSync(file('10056', 'snapshot.json'), 'utf8')).toBe(kept)
    jira.issues.push({ id: '20000', key: 'ST-9', summary: 'Another epic', comments: ['One.'] })
    expect((await startWork('20000')).state.kind).toBe('failed')
    expect(readdirSync(epics())).toEqual(['10056'])
  })

  it('an answer about another issue than the one asked for is not kept', async () => {
    jira.answer = (tool) => (tool === 'getJiraIssue' ? text({ data: issueForm({ id: '777', key: 'ST-1', summary: 'Another issue' }) }) : undefined)
    expect((await startWork()).state).toMatchObject({ kind: 'failed', message: expect.stringContaining('form worfy does not know') as string })
    expect(existsSync(epics())).toBe(false)
  })
})

describe('while a read runs', () => {
  it('two windows press Start work: one read, one link', async () => {
    const { reached, release } = hold('listJiraIssueComments')
    const first = startWork()
    await reached
    const second = startWork()
    release()
    expect(await first).toEqual(await second)
    expect(toolsCalled().filter((tool) => tool === 'getJiraIssue')).toHaveLength(1)
  })

  it('Unlink during a read: the epic does not come back, and Start work after it is a new one', async () => {
    await startWork()
    const { reached, release } = hold('listJiraIssueComments')
    const refreshing = call('jira.open', { ref: 'ST-1' })
    const starting = startWork()
    await reached
    await call('jira.unlink', { id: '10056' })
    release()
    // Not a refusal of the file's schema: nothing is written at all.
    expect(await refreshing).toMatchObject({ state: { kind: 'ready' }, inWork: [] })
    expect((await starting).inWork).toEqual([])
    expect(readdirSync(epics())).toEqual([])
    expect((await startWork()).inWork).toHaveLength(1)
  })

  it('the Project is removed, or the Integration turned off: nothing is written', async () => {
    const { reached, release } = hold('searchJiraIssuesUsingJql')
    const started = startWork()
    await reached
    listed = ['p2']
    release()
    await expect(started).rejects.toThrow('no longer in the list')
    expect(readdirSync(dataDir('p1'))).toEqual([])

    listed = ['p1', 'p2']
    const second = hold('searchJiraIssuesUsingJql')
    const again = startWork()
    await second.reached
    enabled = false
    second.release()
    expect((await again).state).toEqual({ kind: 'no-integration' })
    expect(toolsCalled()).not.toContain('listJiraIssueComments')
    expect(readdirSync(dataDir('p1'))).toEqual([])

    // Removed during the last call, after which no other call asks whether the Project is listed.
    enabled = true
    const last = hold('listJiraIssueComments', '10058')
    const third = startWork()
    await last.reached
    listed = ['p2']
    last.release()
    await expect(third).rejects.toThrow('no longer in the list')
    expect(readdirSync(dataDir('p1'))).toEqual([])

    // Removed and added again meanwhile: the epic does not come back into the new one.
    listed = ['p1', 'p2']
    const readded = hold('listJiraIssueComments', '10058')
    const fourth = startWork()
    await readded.reached
    entry.p1 = {}
    readded.release()
    expect(await fourth).toMatchObject({ state: { kind: 'failed', message: 'The Project was removed from the list meanwhile.' }, inWork: [] })
    expect(readdirSync(dataDir('p1'))).toEqual([])

    // The Integration turned off during the last call.
    const off = hold('listJiraIssueComments', '10058')
    const fifth = startWork()
    await off.reached
    enabled = false
    off.release()
    expect(await fifth).toMatchObject({ state: { kind: 'no-integration' }, inWork: [] })
    expect(readdirSync(dataDir('p1'))).toEqual([])
  })

  it('Unlink ends an Open at once: it neither waits for its call nor replaces the snapshot of a new Start work', async () => {
    longEpic()
    await startWork()
    const { reached, release } = hold('listJiraIssueComments')
    const opening = call('jira.open', { ref: 'ST-1' })
    await reached
    await call('jira.unlink', { id: '10056' })
    // The call of its comments is still held.
    expect(await opening).toMatchObject({ state: { kind: 'ready' }, inWork: [] })
    jira.issues[0]!.summary = 'A newer title'
    const newer = startWork()
    release()
    expect((await newer).inWork).toMatchObject([{ title: 'A newer title' }])
    expect(read(file('10056', 'snapshot.json'))).toMatchObject({ epic: { title: 'A newer title' } })
  })
})

describe('the files', () => {
  it('a file of a newer worfy is neither read nor written, and the view counts it', async () => {
    await startWork()
    const files = new JiraStore(dataDir('p1'))
    const link = files.link('10056')!
    const snapshot = files.snapshot('10056')!
    const newer = `${JSON.stringify({ version: 2, id: '10056', plan: 'x' })}\n`
    writeFileSync(file('10056', 'link.json'), newer)
    expect(await call('jira.list')).toMatchObject({ inWork: [], newer: 1 })
    for (const answer of [await startWork(), await call('jira.open', { ref: 'ST-1' }), await call('jira.unlink', { id: '10056' })]) {
      expect(answer.state).toMatchObject({ kind: 'failed', message: expect.stringContaining('newer worfy') as string })
    }
    expect(() => files.save(link, snapshot)).toThrow('newer worfy')
    expect(readFileSync(file('10056', 'link.json'), 'utf8')).toBe(newer)
    expect(readdirSync(join(epics(), '10056')).sort()).toEqual(['link.json', 'snapshot.json'])
  })

  it('a newer snapshot or settings.json is not overwritten either', async () => {
    await startWork()
    const newer = `${JSON.stringify({ version: 2 })}\n`
    writeFileSync(file('10056', 'snapshot.json'), newer)
    const link = readFileSync(file('10056', 'link.json'), 'utf8')
    // With a title that changed: the row is not written either.
    jira.issues[0]!.summary = 'A newer title'
    expect((await startWork()).state.kind).toBe('failed')
    expect(readFileSync(file('10056', 'snapshot.json'), 'utf8')).toBe(newer)
    expect(readFileSync(file('10056', 'link.json'), 'utf8')).toBe(link)
    const settings = join(dataDir('p2'), 'jira', 'settings.json')
    mkdirSync(join(dataDir('p2'), 'jira'))
    writeFileSync(settings, newer)
    expect((await call('jira.startWork', { projectId: 'p2', id: '10056', url: URL_1 })).state.kind).toBe('failed')
    expect(readFileSync(settings, 'utf8')).toBe(newer)
  })

  it('a link.json written by half: the row is made again from the snapshot, so Unlink still deletes the texts', async () => {
    await startWork()
    writeFileSync(file('10056', 'link.json'), '{"version": 1, "id": "100')
    expect((await call('jira.list')).inWork).toMatchObject([{ id: '10056', key: 'ST-1' }])
    await call('jira.unlink', { id: '10056' })
    expect(readdirSync(epics())).toEqual([])
  })

  it('a row made again from the snapshot does not say when the work began: worfy does not know, also after the next read and a restart', async () => {
    expect((await startWork()).inWork[0]).toHaveProperty('startedAt')
    writeFileSync(file('10056', 'link.json'), '{"version": 1, "id": "100')
    expect((await call('jira.list')).inWork[0]).not.toHaveProperty('startedAt')
    // This read writes the file anew.
    expect((await call('jira.open', { ref: 'ST-1' })).inWork[0]).not.toHaveProperty('startedAt')
    expect(read(file('10056', 'link.json'))).toMatchObject({ id: '10056', key: 'ST-1' })
    call = start()
    expect((await call('jira.list')).inWork[0]).not.toHaveProperty('startedAt')
    await call('jira.unlink', { id: '10056' })
    expect((await startWork()).inWork[0]).toMatchObject({ startedAt: '2026-12-27T10:00:00.000Z' })
  })

  it('a folder in the place of link.json, or a file the system does not let worfy read: that row comes from the snapshot, the others stay, and Unlink deletes it', async () => {
    jira.issues.push({ id: '10070', key: 'ST-20', summary: 'Another epic' }, { id: '10071', key: 'ST-21', summary: 'A third epic' })
    await startWork()
    await startWork('10070', `${SITE.url}/browse/ST-20`)
    await startWork('10071', `${SITE.url}/browse/ST-21`)
    removeTestTree(file('10056', 'link.json'))
    mkdirSync(file('10056', 'link.json'))
    // Windows has no such mode, and root reads all the same.
    const refused = process.platform !== 'win32' && process.getuid?.() !== 0
    if (refused) chmodSync(file('10070', 'link.json'), 0o000)
    expect((await call('jira.list')).inWork.map((row) => row.key).sort()).toEqual(['ST-1', 'ST-20', 'ST-21'])
    // Neither can be read: that one row goes, and the others stay all the same.
    if (refused) {
      chmodSync(file('10070', 'snapshot.json'), 0o000)
      expect((await call('jira.list')).inWork.map((row) => row.key).sort()).toEqual(['ST-1', 'ST-21'])
    }
    expect((await call('jira.unlink', { id: '10056' })).state).toMatchObject({ kind: 'ready' })
    expect(existsSync(join(epics(), '10056'))).toBe(false)
  })

  it('both files damaged: no row, and Start work with Unlink deletes what was set aside too', async () => {
    await startWork()
    for (const name of ['link.json', 'snapshot.json']) writeFileSync(file('10056', name), '{"version": 1, "id": "100')
    expect((await call('jira.list')).inWork).toEqual([])
    expect(readdirSync(join(epics(), '10056')).every((name) => name.includes('.unreadable-'))).toBe(true)
    expect((await startWork()).inWork).toHaveLength(1)
    await call('jira.unlink', { id: '10056' })
    expect(readdirSync(epics())).toEqual([])
  })

  it('a folder that is a link to another place is neither a row nor deleted through', async () => {
    await startWork()
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'mine.txt'), 'mine')
    symlinkSync(elsewhere, join(epics(), '10099'), 'junction')
    expect((await call('jira.list')).inWork).toHaveLength(1)
    expect((await call('jira.unlink', { id: '10099' })).state).toMatchObject({ kind: 'failed', message: expect.stringContaining('is a link to another place') as string })
    expect(readdirSync(elsewhere)).toEqual(['mine.txt'])
  })

  it('what a later ticket keeps in the files stays', async () => {
    await startWork()
    writeFileSync(file('10056', 'link.json'), JSON.stringify({ ...read(file('10056', 'link.json')), epics: ['export'] }))
    const settings = join(dataDir('p1'), 'jira', 'settings.json')
    writeFileSync(settings, JSON.stringify({ ...read(settings), readOnlyFor: ['another'], later: 1 }))
    await call('jira.open', { ref: 'ST-1' })
    await startWork()
    expect(read(file('10056', 'link.json')).epics).toEqual(['export'])
    expect(read(settings)).toMatchObject({ readOnlyFor: ['another', INTEGRATION], later: 1 })
  })

  it('a snapshot that cannot be written leaves nothing of a new epic', async () => {
    await startWork()
    const files = new JiraStore(dataDir('p1'))
    const link = files.link('10056')
    const snapshot = files.snapshot('10056')
    if (link === undefined || snapshot === undefined) throw new Error('not kept')
    // The schema of the file refuses it, after link.json was written.
    expect(() => files.save({ ...link, id: '20000' }, { ...snapshot, readAt: 'never' })).toThrow()
    expect(readdirSync(epics())).toEqual(['10056'])
    // Of an epic In work the old snapshot stays; the row was written before it.
    expect(() => files.save({ ...link, title: 'A newer title' }, { ...snapshot, readAt: 'never' })).toThrow()
    expect(files.snapshot('10056')).toEqual(snapshot)
    expect(files.link('10056')?.title).toBe('A newer title')
  })

  it('folders that are no Jira link are passed by', async () => {
    await startWork()
    for (const name of ['notes', '00012', '10057']) mkdirSync(join(epics(), name))
    expect((await call('jira.list')).inWork).toHaveLength(1)
  })
})
