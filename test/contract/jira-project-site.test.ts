// Which Jira a Project works with (worfy-polish ticket 564; src/main/jira/link.ts): with two Integrations «Jira and
// Confluence» on, or one that reaches several sites, the person says it once. Through the IPC handlers, over the app's own
// proxy, against two fakes of Jira's MCP server on 127.0.0.1 (test/fixtures/jira/server.ts), one per company.
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IntegrationProxy } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { jiraHandlers } from '../../src/main/ipc/jira'
import { JiraLinks } from '../../src/main/jira/link'
import type { JiraTriages } from '../../src/main/jira/triage'
import type { JiraScreen, JiraSitePlace } from '../../src/shared/ipc/jira'
import type { OpenEpics } from '../../src/shared/jira/open-epics'
import { JIRA_TOKEN, OTHER_SITE, SITE, startFakeJira, type FakeJira } from '../fixtures/jira/server'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const ACME = '00000000-0000-4000-8000-0000000000e1'
const BIRCH = '00000000-0000-4000-8000-0000000000e2'
const PROJECT = {}

let root: string
let acme: FakeJira
let birch: FakeJira
let store: IntegrationStore
let proxy: IntegrationProxy
let on: string[]
let changed: number
let call: ReturnType<typeof start>

const dataDir = (): string => join(root, 'data')
const settings = (): unknown => JSON.parse(readFileSync(join(dataDir(), 'jira', 'settings.json'), 'utf8'))

/** The handlers as the app makes them: calling it again is a restart. */
function start() {
  const links = new JiraLinks({
    dataDir,
    project: () => PROJECT,
    integrations: () => store.list(),
    token: (id) => store.secret(id, 'access'),
    entries: () => [ACME, BIRCH].map((id) => ({ id, enabled: on.includes(id), tools: 'all', autopilot: false })),
    request: (...args) => proxy.request(...args),
    changed: () => void changed++,
    now: () => new Date('2026-12-28T10:00:00.000Z'),
  })
  const module = jiraHandlers(links, { start: () => undefined, stop: () => undefined } as unknown as JiraTriages, () => Promise.resolve(null))
  return async <T = JiraScreen>(channel: string, input: Record<string, unknown> = {}): Promise<T> => {
    const handler = module.find((entry) => entry.channel.name === channel)
    if (handler === undefined) throw new Error(`no handler for ${channel}`)
    const answer: unknown = await handler.handle(handler.channel.input.parse({ projectId: 'p1', ...input }), { event: {} as never })
    return (handler.channel as unknown as { output: { parse(value: unknown): T } }).output.parse(answer)
  }
}

const list = (after: OpenEpics['next'] = null): Promise<OpenEpics> => call<OpenEpics>('jira.openEpics', { list: { kind: 'all' }, after })
const choose = (integrationId: string, siteId: string): Promise<JiraScreen> => call('jira.chooseSite', { integrationId, siteId })
const startWork = (url: string): Promise<JiraScreen> => call('jira.startWork', { id: '10056', url })

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-jira-site-')))
  acme = await startFakeJira()
  birch = await startFakeJira()
  // The same number and key at both companies, and another epic.
  birch.sites = [OTHER_SITE]
  Object.assign(birch.issues[0]!, { summary: 'The epic of the other company' })
  mkdirSync(join(root, 'integrations'))
  mkdirSync(dataDir())
  const one = (id: string, label: string, url: string): object => ({ id, service: 'atlassian', label, serverName: label.toLowerCase(), transport: { kind: 'http', url }, auth: 'bearer', headerName: null, signIn: null, onIn: 'all' })
  writeFileSync(join(root, 'integrations', 'integrations.json'), JSON.stringify({ version: 1, integrations: [one(ACME, 'Acme', acme.url), one(BIRCH, 'Birch', birch.url)] }))
  store = new IntegrationStore(join(root, 'integrations'))
  proxy = new IntegrationProxy({ store })
  for (const id of [ACME, BIRCH]) store.setSecret(id, 'access', JIRA_TOKEN)
  on = [ACME, BIRCH]
  changed = 0
  call = start()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await proxy.close()
  await acme.close()
  await birch.close()
  removeTestTree(root)
})

it('two Integrations: nothing is read until the person chooses, and the choice outlives a restart', async () => {
  expect((await call('jira.list')).state).toEqual({ kind: 'choose-site' })
  expect(await list()).toMatchObject({ state: { kind: 'choose-site' }, rows: [] })
  expect(await call('jira.open', { ref: 'ST-1' })).toMatchObject({ state: { kind: 'choose-site' }, epic: null })
  expect((await startWork(`${SITE.url}/browse/ST-1`)).inWork).toEqual([])
  expect([acme.calls, birch.calls]).toEqual([[], []])

  expect(await call<{ places: JiraSitePlace[] }>('jira.sites')).toEqual({
    places: [
      { integrationId: ACME, label: 'Acme', sites: [{ id: SITE.cloudId, name: 'example.atlassian.net' }], reason: null },
      { integrationId: BIRCH, label: 'Birch', sites: [{ id: OTHER_SITE.cloudId, name: 'second.atlassian.net' }], reason: null },
    ],
  })
  const chosen = { integrationId: BIRCH, id: OTHER_SITE.cloudId, name: 'second.atlassian.net' }
  expect(await choose(BIRCH, OTHER_SITE.cloudId)).toMatchObject({ state: { kind: 'ready' }, site: chosen })
  expect(changed).toBe(1)

  call = start()
  expect(await call('jira.list')).toMatchObject({ state: { kind: 'ready' }, site: chosen })
  const asked = acme.calls.length
  expect((await call('jira.open', { ref: 'ST-1' })).epic).toMatchObject({ title: 'The epic of the other company', url: `${OTHER_SITE.url}/browse/ST-1` })
  expect((await list()).rows.map(({ url }) => url)).toEqual([`${OTHER_SITE.url}/browse/ST-1`])
  expect(acme.calls).toHaveLength(asked)
})

it('one Integration alone is not asked about, and is not held to by a later one', async () => {
  on = [ACME]
  expect((await call('jira.list')).state).toEqual({ kind: 'ready' })
  expect((await call('jira.open', { ref: 'ST-1' })).epic?.url).toBe(`${SITE.url}/browse/ST-1`)
  on = [ACME, BIRCH]
  expect((await call('jira.list')).state).toEqual({ kind: 'choose-site' })
})

it('words typed for one Jira never go to the other one, though the window has not heard of the change', async () => {
  on = [ACME]
  const find = (place: JiraScreen['place'], after: OpenEpics['next'] = null): Promise<OpenEpics> => call<OpenEpics>('jira.openEpics', { list: { kind: 'found', words: 'epic', place }, after })
  const at = (await call('jira.list')).place
  expect(at?.siteId).toBeUndefined()
  expect((await find(at)).state).toEqual({ kind: 'ready' })
  // The site alone became known: it is the same Jira.
  await startWork(`${SITE.url}/browse/ST-1`)
  expect((await call('jira.list')).place).toEqual({ source: at!.source, siteId: SITE.cloudId })
  expect((await find(at)).state).toEqual({ kind: 'ready' })
  await call('jira.unlink', { id: '10056' })

  const changed = { state: { kind: 'failed', message: 'This Project works with another Jira now, or with another sign-in. Search again.' }, first: false, rows: [], next: null }
  on = [BIRCH]
  expect(await find(at)).toEqual(changed)
  expect(await find((await call('jira.list')).place)).toMatchObject({ state: { kind: 'ready' } })
  const asked = birch.calls.length
  // The other way about: turned over while Jira answers, the words are not asked again of the one it is now.
  on = [ACME]
  const back = (await call('jira.list')).place
  acme.answer = (tool) => {
    if (tool === 'searchJiraIssuesUsingJql') on = [BIRCH]
    return undefined
  }
  expect(await find(back)).toEqual(changed)
  expect(birch.calls).toHaveLength(asked)
  on = [ACME, BIRCH]
  expect((await call('jira.list')).place).toBeDefined()
})

// worfy-polish ticket 586: the token of another company typed for the same Integration. Its check runs for a while, and with a
// service that is away it ends in no sign-in, as the one before may have.
it('a new token is another Jira from the moment it is typed; the same one is not, and nothing of it is in the place', async () => {
  on = [ACME]
  const find = (place: JiraScreen['place']): Promise<OpenEpics> => call<OpenEpics>('jira.openEpics', { list: { kind: 'found', words: 'epic', place }, after: null })
  const at = (await call('jira.list')).place!
  expect(at.source).not.toContain(JIRA_TOKEN)
  store.setSecret(ACME, 'access', JIRA_TOKEN)
  expect((await call('jira.list')).place).toEqual(at)
  expect((await find(at)).state).toEqual({ kind: 'ready' })

  const asked = acme.calls.length
  const TOKEN = `other-${randomUUID()}`
  store.setSecret(ACME, 'access', TOKEN)
  expect((await find(at)).state).toMatchObject({ kind: 'failed', message: expect.stringContaining('with another sign-in. Search again.') as string })
  expect(acme.calls).toHaveLength(asked)
  const now = (await call('jira.list')).place!
  expect(now.source).not.toBe(at.source)
  expect(now.source).not.toContain(TOKEN)
  expect(store.get(ACME)?.signIn).toBeNull()
})

it('a token OAuth renewed by itself is the same Jira', async () => {
  const file = join(root, 'integrations', 'integrations.json')
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll('"bearer"', '"oauth"'))
  store = new IntegrationStore(join(root, 'integrations'))
  store.setSecret(ACME, 'access', 'one')
  on = [ACME]
  const at = (await call('jira.list')).place
  expect(at).toBeDefined()
  store.setSecret(ACME, 'access', 'two')
  expect((await call('jira.list')).place).toEqual(at)
})

// The app's own stores: the view gets the token's mark from the one the settings write to.
it('the Jira view of the app tells a new token too', async () => {
  const data = join(root, 'worfy-data')
  vi.stubEnv('WORFY_DATA_DIR', data)
  try {
    mkdirSync(join(data, 'integrations'), { recursive: true })
    mkdirSync(join(data, 'demo-0000000a'))
    mkdirSync(join(root, 'repo'))
    writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: 'demo-0000000a', name: 'demo', path: join(root, 'repo') }], activeId: null }))
    writeFileSync(join(data, 'integrations', 'integrations.json'), readFileSync(join(root, 'integrations', 'integrations.json')))
    vi.resetModules()
    const { default: handlers } = await import('../../src/main/ipc/jira')
    const { integrationStore } = await import('../../src/main/integrations/store')
    const { writeProjectIntegrations } = await import('../../src/main/projects/settings')
    writeProjectIntegrations(join(data, 'demo-0000000a'), [{ id: ACME, enabled: true, tools: 'all', autopilot: false }, { id: BIRCH, enabled: false, tools: 'all', autopilot: false }], 'plugin')
    const place = async (): Promise<unknown> => {
      const handler = handlers.find((entry) => entry.channel.name === 'jira.list')!
      return ((await handler.handle({ projectId: 'demo-0000000a' }, { event: {} as never })) as JiraScreen).place
    }
    integrationStore().setSecret(ACME, 'access', 'one')
    const at = await place()
    expect(at).toBeDefined()
    integrationStore().setSecret(ACME, 'access', 'two')
    expect(await place()).not.toEqual(at)
  } finally {
    vi.unstubAllEnvs()
    vi.resetModules()
  }
})

it('one Integration with several sites: known when Jira is first asked; an address names its site as before', async () => {
  on = [ACME]
  acme.sites = [SITE, OTHER_SITE]
  expect((await call('jira.list')).state).toEqual({ kind: 'ready' })
  expect((await list()).state).toEqual({ kind: 'choose-site' })
  expect((await call('jira.list')).state).toEqual({ kind: 'choose-site' })
  expect((await call('jira.open', { ref: `${OTHER_SITE.url}/browse/ST-1` })).epic?.url).toBe(`${OTHER_SITE.url}/browse/ST-1`)
  expect(await choose(ACME, SITE.cloudId)).toMatchObject({ state: { kind: 'ready' }, site: { name: 'example.atlassian.net' } })
  expect((await call('jira.open', { ref: 'ST-1' })).epic?.url).toBe(`${SITE.url}/browse/ST-1`)
})

it('an Integration that cannot be read is named with its reason and hides no other', async () => {
  acme.revoke(JIRA_TOKEN)
  const { places } = await call<{ places: JiraSitePlace[] }>('jira.sites')
  expect(places).toEqual([
    { integrationId: ACME, label: 'Acme', sites: [], reason: expect.stringContaining('Sign in to Jira') as string },
    { integrationId: BIRCH, label: 'Birch', sites: [{ id: OTHER_SITE.cloudId, name: 'second.atlassian.net' }], reason: null },
  ])
  expect((await choose(BIRCH, OTHER_SITE.cloudId)).state).toEqual({ kind: 'ready' })
})

it('a site of the other Integration, of one that is off, and one nobody has are refused, and nothing is kept', async () => {
  await expect(choose(ACME, OTHER_SITE.cloudId)).rejects.toThrow('does not reach that site')
  on = [BIRCH]
  await expect(choose(ACME, SITE.cloudId)).rejects.toThrow('is off in this Project')
  on = [ACME, BIRCH]
  expect((await call('jira.list')).state).toEqual({ kind: 'choose-site' })
})

it('before Start work the site may be changed, and what was read of the site of before is gone', async () => {
  await choose(ACME, SITE.cloudId)
  expect((await call('jira.open', { ref: 'ST-1' })).epic?.title).not.toContain('other company')
  await choose(BIRCH, OTHER_SITE.cloudId)
  // The epic of the other site has the same number.
  expect((await call('jira.show', { id: '10056' })).epic).toBeNull()
  expect((await startWork(`${SITE.url}/browse/ST-1`)).state).toMatchObject({ kind: 'failed', message: expect.stringContaining('does not reach example.atlassian.net') as string })
  expect((await startWork(`${OTHER_SITE.url}/browse/ST-1`)).inWork).toMatchObject([{ title: 'The epic of the other company' }])
  expect(settings()).toMatchObject({ integrationId: BIRCH, site: { id: OTHER_SITE.cloudId } })
})

it('a read that is on its way when the site is changed ends, and its epic is not shown', async () => {
  await choose(ACME, SITE.cloudId)
  let release = (): void => undefined
  let reach = (): void => undefined
  const reached = new Promise<void>((resolve) => (reach = resolve))
  const released = new Promise<void>((resolve) => (release = resolve))
  acme.answer = async (tool) => {
    if (tool !== 'getJiraIssue') return undefined
    reach()
    await released
    return undefined
  }
  const slow = startWork(`${SITE.url}/browse/ST-1`)
  await reached
  await choose(BIRCH, OTHER_SITE.cloudId)
  release()
  expect(await slow).toMatchObject({ epic: null, inWork: [], site: { integrationId: BIRCH } })
  expect(settings()).toMatchObject({ integrationId: BIRCH, site: { id: OTHER_SITE.cloudId } })
  expect((await call('jira.show', { id: '10056' })).epic).toBeNull()
})

it('with an epic In work the site stays: another one is refused, and turning its Integration off asks nothing', async () => {
  await choose(ACME, SITE.cloudId)
  await startWork(`${SITE.url}/browse/ST-1`)
  await expect(choose(BIRCH, OTHER_SITE.cloudId)).rejects.toThrow('Unlink them before you work with another site')
  expect((await choose(ACME, SITE.cloudId)).inWork).toHaveLength(1)
  on = [BIRCH]
  const { state, inWork, site } = await call('jira.list')
  expect([state.kind, inWork.length, site]).toEqual(['ready', 1, undefined])
  // Its epics are not read through the other company's sign-in.
  expect((await call('jira.open', { ref: 'ST-1' })).state).toMatchObject({ kind: 'failed', message: expect.stringContaining('Unlink them') as string })
  on = [ACME, BIRCH]
  await call('jira.unlink', { id: '10056' })
  expect((await choose(BIRCH, OTHER_SITE.cloudId)).site?.name).toBe('second.atlassian.net')
})

it('the Integration of the chosen site is gone, and two others are on: the person is asked again', async () => {
  await choose(ACME, SITE.cloudId)
  const file = join(dataDir(), 'jira', 'settings.json')
  writeFileSync(file, JSON.stringify({ ...(settings() as object), integrationId: '00000000-0000-4000-8000-0000000000e9' }))
  expect(await call('jira.list')).toMatchObject({ state: { kind: 'choose-site' } })
  expect((await call('jira.list')).site).toBeUndefined()
})
