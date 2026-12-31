// `home.watch` over the app's own parts (worfy-mobile ticket 17, src/main/home/app.ts), wired as in main: the Project list,
// Node Sessions with the fake agent, the Layout, the hub of Asks, the Cards and the Schedules of a data folder of the test.
// The rules are in test/unit/home-read.test.ts, over stand-ins; here is that each part is the one main writes to.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as AppRegistry from '../../src/main/agent/app-registry'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { homeSchema, type HomeProject } from '../../src/shared/ipc/home'
import { removeTestTree, saveLayoutNow } from '../remove'
import { ms } from '../time-scale'

const stand = vi.hoisted(() => ({ registry: null as unknown }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
  nativeTheme: { shouldUseDarkColors: false, on: () => undefined },
  session: { fromPartition: () => ({}) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
vi.mock('../../src/main/agent/app-registry', async (original) => ({
  ...(await original<typeof AppRegistry>()),
  sharedRegistry: () => stand.registry,
  tellLiveSessions: () => undefined,
}))

const [SHOP, ALONE] = ['shop-00000017', 'alone-00000017']
let scratch: string
let data: string
let registry: SessionRegistry

beforeEach(() => {
  vi.resetModules()
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-home-app-')))
  data = join(scratch, 'data')
  for (const id of [SHOP, ALONE]) {
    mkdirSync(join(scratch, id))
    mkdirSync(join(data, id, 'cards', 'release-notes'), { recursive: true })
    writeFileSync(join(data, id, 'cards', 'release-notes', 'index.html'), '<!doctype html><title>Release notes 2.4</title>')
  }
  mkdirSync(join(scratch, 'claude-home'))
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: SHOP, name: 'shop', path: join(scratch, SHOP) }, { id: ALONE, name: 'alone', path: join(scratch, ALONE), localOnly: true }], activeId: SHOP }))
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const claude = claudeSessions(fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script: 'chat-links' }), { model: () => null, effort: () => null })
  registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
  stand.registry = registry
})
afterEach(async () => {
  registry.closeAll()
  await saveLayoutNow()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

it('a chat, its step and its name, a Result, a Schedule and a pause of a Project come from the app’s own stores', async () => {
  const { appHomeParts } = await import('../../src/main/home/app')
  const { homeSources } = await import('../../src/main/home/sources')
  const { HomeKeeper } = await import('../../src/main/home/keeper')
  const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
  const { layoutStore } = await import('../../src/main/layout/store')
  const { projectStore } = await import('../../src/main/projects/store')
  const { scheduleStore } = await import('../../src/main/schedules/store')
  const { cardStore } = await import('../../src/main/cards/store')
  let touches = 0
  let clock = 0
  const keeper = new HomeKeeper(homeSources(appHomeParts()), () => registry, () => (touches += 1), () => clock)
  /** Reads until the Project is as `check` wants it, 5 s of the keeper's clock at a time. */
  const until = (check: (project: HomeProject) => void): Promise<void> =>
    vi.waitFor(
      async () => {
        clock += 5_000
        const { projects } = homeSchema.parse(await keeper.read(false))
        expect(projects.map(({ id }) => id)).toEqual([SHOP])
        check(projects[0]!)
      },
      { timeout: ms(10_000), interval: 20 },
    )
  try {
    await until(({ results, live, at }) => expect([results.map(({ kind, title }) => [kind, title]), live, at]).toEqual([[['card', 'Release notes 2.4']], [], expect.any(Number)]))
    // The Results are read for the phone without a watch of the Cards.
    expect(cardStore().watchedProjects()).toEqual([])

    const { nodeId } = sharedNodeSessions().create(SHOP)
    await until(({ live }) => expect(live).toMatchObject([{ nodeId, kind: 'session', state: 'idle' }]))
    const before = touches
    registry.get(sharedNodeSessions().list(SHOP)[0]!.sessionId!).send('hello')
    await until(({ live }) => expect(live).toMatchObject([{ nodeId, sdkSessionId: expect.any(String) as unknown, state: 'idle', now: expect.stringContaining('the dev server is') as unknown, at: expect.any(Number) as unknown }]))
    expect(touches).toBeGreaterThan(before)

    layoutStore().apply(SHOP, { op: 'patchData', id: nodeId, data: { name: 'The returns page' } })
    projectStore().setPaused(SHOP, true)
    scheduleStore().create({ name: 'Nightly check', projectId: SHOP, vendor: 'claude', model: 'claude-opus-5-5', modelAlias: null, prompt: 'Check it.', rule: { freq: 'HOURLY', interval: 1, byMinute: 5, start: '2026-11-01T07:05', timeZone: 'UTC' }, limits: 'global' }, { kind: 'form' })
    await until(({ live, paused, next }) => expect([live[0]!.title, paused, next[0]?.name]).toEqual(['The returns page', true, 'Nightly check']))
  } finally {
    keeper.closed()
  }
  // Nothing of the other Project was made or read into being.
  expect(existsSync(join(data, ALONE, 'layout.json'))).toBe(false)
})
