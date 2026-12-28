// How src/main/index.ts starts the automatic archive of finished Sessions (worfy-canvas tickets 07
// and 08, ADR-0076), over a mocked `electron`: the archive registry under the Claude home, the
// Sessions worfy runs as live, the Setting of Settings → Canvas read at every run, the timer started
// once with WORFY_ARCHIVE_TICK_MS, the archiver «Archive finished sessions now» asks, and its stop on
// `will-quit`. The archiver's own start is replaced: no run touches a Layout here
// (test/contract/layout-archive.test.ts runs it).
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { AutoArchiveDeps } from '../../src/main/layout/archive'
import { LIVE_SESSIONS_FILE, LIVE_SESSIONS_VERSION } from '../../src/shared/agent/live-sessions'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

/** How long a test waits for the start: on a loaded machine it takes longer than the 1 s vi.waitFor waits by default. */
const START_WAIT = { timeout: ms(10_000) }

const TICK = '4321'

const electron = vi.hoisted(() => {
  // Read by the start (archiveTickMs): set before src/main/index.ts is imported.
  process.env.WORFY_ARCHIVE_TICK_MS = '4321'
  return {
    quit: [] as (() => void)[],
    createMainWindow: vi.fn(),
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  }
})

/** What the start did with the archive. */
const seen = vi.hoisted(() => ({ homes: [] as unknown[], deps: [] as AutoArchiveDeps[], starts: [] as number[], stops: 0 }))

/** What Codex tells the archive of its threads; null: it is silent. */
const codex = vi.hoisted(() => ({ threads: null as { sessionId: string; lastAt: string }[] | null }))
vi.mock('../../src/main/vendors/codex/thread-times', () => ({ codexThreadTimes: () => async () => codex.threads }))

vi.mock('../../src/main/layout/archive', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/layout/archive')>()
  class StartedArchiver extends actual.AutoArchiver {
    constructor(deps: AutoArchiveDeps) {
      super(deps)
      seen.deps.push(deps)
    }

    override start(everyMs?: number): () => void {
      seen.starts.push(everyMs ?? Number.NaN)
      return () => {
        seen.stops += 1
      }
    }
  }
  return {
    ...actual,
    AutoArchiver: StartedArchiver,
    archiveRegistry: (options: Parameters<typeof actual.archiveRegistry>[0]) => {
      seen.homes.push(options.homes ?? options.home)
      return actual.archiveRegistry(options)
    },
  }
})

vi.mock('../../src/main/link/service', () => ({
  startAppLink: () => Promise.resolve({}),
  appLinkService: () => undefined,
  appLinkProblem: () => 'the link service is replaced in this test',
  onAppLinkStart: () => () => undefined,
  stopLinkOnQuit: vi.fn(),
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    requestSingleInstanceLock: () => true,
    // src/main/quit-listeners.ts raises the limit of the app's listeners first.
    setMaxListeners: () => undefined,
    setPath: vi.fn(),
    setAppUserModelId: vi.fn(),
    whenReady: () => Promise.resolve(),
    on: (event: string, listener: () => void) => {
      if (event === 'will-quit') electron.quit.push(listener)
    },
    exit: vi.fn(),
    getVersion: () => '1.2.3',
  },
  Menu: { buildFromTemplate: (template: unknown) => ({ template }), setApplicationMenu: vi.fn(), getApplicationMenu: () => null },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: { showErrorBox: vi.fn() },
  // The quit's coordinator follows a shutdown of the system (src/main/quit-grace.ts, worfy-continuity ticket 04).
  powerMonitor: { on: vi.fn() },
  ipcMain: { handle: vi.fn() },
  protocol: electron.protocol,
}))

vi.mock('../../src/main/window', () => ({
  createMainWindow: electron.createMainWindow,
  installWebPolicy: vi.fn(),
  rendererEntry: () => ({ indexHtml: '/nowhere/index.html', devServerUrl: undefined }),
}))

// The mocked app is packaged: src/main/harness/bundled.ts looks in <process.resourcesPath>/harness, an empty temporary folder here.
const resources = mkdtempSync(join(tmpdir(), 'worfy-resources-'))
const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')

beforeAll(async () => {
  Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true, writable: true })
  await import('../../src/main/index')
  await vi.waitFor(() => expect(electron.createMainWindow).toHaveBeenCalled(), START_WAIT)
}, ms(20_000))

afterAll(() => {
  delete process.env.WORFY_ARCHIVE_TICK_MS
  if (originalResourcesPath) Object.defineProperty(process, 'resourcesPath', originalResourcesPath)
  else Reflect.deleteProperty(process, 'resourcesPath')
  removeTestTree(resources)
})

describe('the automatic archive in src/main/index.ts', () => {
  it('reads the registry under every Claude Code folder of the Machine (worfy-polish ticket 234)', async () => {
    const { claudeHomes } = await import('../../src/main/storage/vendor-homes')
    expect(seen.homes).toEqual([claudeHomes])
  })

  it('starts one archiver, once, with the tick of WORFY_ARCHIVE_TICK_MS, and makes it the one «Archive finished sessions now» asks', async () => {
    const { runningArchiver } = await import('../../src/main/layout/archive')
    expect(seen.deps).toHaveLength(1)
    expect(seen.starts).toEqual([Number(TICK)])
    expect(runningArchiver()).not.toBeNull()
  })

  it('archives the Projects of this Machine', async () => {
    const { projectStore } = await import('../../src/main/projects/store')
    expect(seen.deps[0]!.projects()).toEqual(projectStore().list())
  })

  it('counts the Sessions worfy runs as live: both ids of a resumed one, none of a closed one', async () => {
    const { sharedRegistry } = await import('../../src/main/agent/app-registry')
    const list = vi.spyOn(sharedRegistry(), 'list').mockReturnValue([
      { sessionId: 'own-1', sdkSessionId: null, state: 'idle' },
      { sessionId: 'own-2', sdkSessionId: 'sdk-2', state: 'busy' },
      { sessionId: 'own-3', sdkSessionId: 'sdk-3', state: 'closed' },
    ] as unknown as ReturnType<ReturnType<typeof sharedRegistry>['list']>)
    try {
      expect([...seen.deps[0]!.running()].sort()).toEqual(['own-1', 'own-2', 'sdk-2'])
    } finally {
      list.mockRestore()
    }
  })

  it('knows the Nodes a restart left something on from the live-sessions.json of the run before, with nothing asked before it (worfy-polish ticket 332)', async () => {
    const { projectStore } = await import('../../src/main/projects/store')
    const folder = mkdtempSync(join(resources, 'cut-off-'))
    execFileSync('git', ['init', '--quiet', folder])
    const added = await projectStore().add(folder, { keepActive: true })
    if (added.status !== 'added') throw new Error('the Project was not added')
    const { project } = added
    onTestFinished(() => projectStore().remove(project.id))
    const cutOff = { nodeId: 'node-cut', kind: 'session-node', vendor: 'claude', vendorSessionId: 'sdk-cut', state: 'busy', queue: { items: [], held: false }, runId: null, lastEventAt: 1, continuedAt: [] }
    const queued = { ...cutOff, nodeId: 'node-queued', vendorSessionId: 'sdk-queued', queue: { items: [{ text: 'next', files: [], images: [] }], held: false } }
    const dir = projectStore().dataDir(project.id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, LIVE_SESSIONS_FILE), JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [cutOff, queued] }))
    const deps = seen.deps[0]!
    expect([...deps.waiting!(project.id)]).toEqual(['node-cut', 'node-queued'])
    // «Archive all» leaves the one with a message of the person in its queue (worfy-polish ticket 553).
    expect(['node-cut', 'node-queued'].map((nodeId) => deps.messageWaits?.(project.id, nodeId))).toEqual([false, true])
    // Not among the live ones: Archive by hand would refuse it, and bring it back.
    expect([...deps.running()]).not.toContain('sdk-cut')
  })

  it('counts a Codex Session from its thread, as a Claude Code one from its transcript, and brings it back by a list made for a window (worfy-polish ticket 411)', async () => {
    const { projectStore } = await import('../../src/main/projects/store')
    const { layoutStore } = await import('../../src/main/layout/store')
    const { runningArchiver } = await import('../../src/main/layout/archive')
    const { codexSessionsListeners } = await import('../../src/main/vendors/codex/sessions-on-canvas')
    const folder = mkdtempSync(join(resources, 'codex-'))
    execFileSync('git', ['init', '--quiet', folder])
    const added = await projectStore().add(folder, { keepActive: true })
    if (added.status !== 'added') throw new Error('the Project was not added')
    const { project } = added
    onTestFinished(() => projectStore().remove(project.id))
    mkdirSync(projectStore().dataDir(project.id), { recursive: true })
    const id = '0199aaaa-0000-7000-8000-000000000001'
    const thread = (at: number) => ({ sessionId: id, lastAt: new Date(at).toISOString() })
    const store = layoutStore()
    store.apply(project.id, { op: 'create', node: { id: 'codex', kind: 'session', x: 0, y: 0, w: 300, h: 120, touchedAt: Date.now() - 48 * 3_600_000, data: { sessionId: id, origin: 'external', source: 'terminal', cwd: project.path, vendor: 'codex' } } }, null)
    const archived = () => store.get(project.id).layout.nodes[0]!.archived ?? null
    codex.threads = [thread(Date.now() - 60_000)]
    await runningArchiver()!.run(project)
    expect(archived()).toBeNull()
    codex.threads = [thread(Date.now() - 25 * 3_600_000)]
    await runningArchiver()!.run(project)
    const at = archived()!.at
    for (const listener of codexSessionsListeners) listener(project.path, [thread(at + 1000) as never])
    expect(archived()).toBeNull()
  })

  it('reads the Setting of Settings → Canvas at every run: 24 h by default, the person\'s threshold and switch after a change', async () => {
    const { appSettingsStore } = await import('../../src/main/settings/store')
    const deps = seen.deps[0]!
    expect(deps.settings('any')).toEqual({ idleMs: 24 * 3_600_000, ticketDone: true })
    appSettingsStore().set({ sessionArchive: { after: '6h', ticketDone: false } })
    expect(deps.settings('any')).toEqual({ idleMs: 6 * 3_600_000, ticketDone: false })
    appSettingsStore().set({ sessionArchive: { after: 'never' } })
    expect(deps.settings('any')).toEqual({ idleMs: null, ticketDone: false })
  })

  it('gives a tick its stamps: the transcript folders of the Project, and no workflow while main does not watch it', async () => {
    const project = { id: 'stamped', path: join(resources, 'stamped') }
    mkdirSync(project.path)
    const stampOf = await seen.deps[0]!.stamps!()
    const before = await stampOf(project, new Set(['a']), true)
    expect(before).toEqual({ sessions: expect.any(String), bindings: null, live: new Set() })
    expect((await (await seen.deps[0]!.stamps!())(project, new Set(['a']), true)).sessions).toBe(before.sessions)
    const { claudeHome } = await import('../../src/main/storage/paths')
    const { projectDirName } = await import('../../src/main/claude-home/registry')
    mkdirSync(join(claudeHome(), 'projects', projectDirName(project.path)), { recursive: true })
    expect((await (await seen.deps[0]!.stamps!())(project, new Set(['a']), true)).sessions).not.toBe(before.sessions)
  })

  it('its stamp of the Bindings follows the stored ones and the watched workflow; a Session looked for in another Vendor makes it untold', async () => {
    const { bindingStore } = await import('../../src/main/layout/bindings')
    const { workflowHub } = await import('../../src/main/ipc/workflow')
    const project = { id: 'bound', path: join(resources, 'bound') }
    mkdirSync(project.path)
    const deps = seen.deps[0]!
    const target = { kind: 'ticket', epic: 'e', num: 1 } as const
    const model = { error: null, epics: [], tickets: [{ epic: 'e', num: 1, state: 'open' }] }
    const models = vi.spyOn(workflowHub, 'model').mockImplementation(async () => structuredClone(model) as never)
    const stored = vi.spyOn(bindingStore(), 'get').mockReturnValue({ bindings: [] } as never)
    try {
      const stamp = async () => (await (await deps.stamps!())(project, new Set(['a']), true)).bindings
      const before = await stamp()
      expect(before).toEqual(expect.any(String))
      expect(await stamp()).toBe(before)
      stored.mockReturnValue({ bindings: [{ sessionId: 'a', agentId: null, target }] } as never)
      const bound = await stamp()
      expect(bound).not.toBe(before)
      model.tickets[0]!.state = 'done'
      expect(await stamp()).not.toBe(bound)
      // `a` is bound by hand; `b` has no transcript, so its signals are another Vendor's.
      await deps.bindings(project, ['a', 'b'], undefined)
      expect(await stamp()).toBeNull()
      await deps.bindings(project, ['a'], undefined)
      expect(await stamp()).toEqual(expect.any(String))
    } finally {
      models.mockRestore()
      stored.mockRestore()
    }
  })

  it('stops on will-quit, and «Archive finished sessions now» then finds no archiver', async () => {
    const { runningArchiver } = await import('../../src/main/layout/archive')
    // A repeat of this test in one process finds the app stopped already: its stop is counted from here.
    const before = seen.stops
    for (const listener of electron.quit) listener()
    expect(seen.stops).toBe(before + 1)
    expect(runningArchiver()).toBeNull()
    expect((await import('../../src/main/vendors/codex/sessions-on-canvas')).codexSessionsListeners.size).toBe(0)
  })
})
