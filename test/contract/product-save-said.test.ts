// The save signal of a Product Session that ended, when nothing was sent (worfy-polish ticket 453): the app's own wiring of
// Close and Archive (src/main/agent/app-node-sessions.ts) tells every window why, and the log. The signal is a real
// SaveSignal over stand-ins of the Project's stores, the Sessions run on the fake agent; a client without a window stands
// for a Linked machine.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as AppRegistry from '../../src/main/agent/app-registry'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import type { Client } from '../../src/main/clients'
import { MaskingStore, maskingFile } from '../../src/main/masking/store'
import type * as Save from '../../src/main/product/save-signal'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { IPC_CHANNEL_PREFIX } from '../../src/shared/ipc/channels'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree, saveLayoutNow } from '../remove'
import { ms } from '../time-scale'

type Heard = { channel: string; payload: unknown }[]
const stand = vi.hoisted(() => ({ registry: null as unknown, save: null as unknown, window: [] as { channel: string; payload: unknown }[] }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: {
    getAllWindows: () => [{ isDestroyed: () => false, webContents: { id: 1, isDestroyed: () => false, getURL: () => 'app://worfy/index.html', send: (channel: string, payload: unknown) => stand.window.push({ channel, payload }) } }],
    fromWebContents: () => null,
  },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
vi.mock('../../src/main/agent/app-registry', async (original) => ({
  ...(await original<typeof AppRegistry>()),
  sharedRegistry: () => stand.registry,
  tellLiveSessions: () => undefined,
}))
vi.mock('../../src/main/product/save-signal', async (original) => ({ ...(await original<typeof Save>()), appSaveSignal: () => stand.save }))

const PROJECT = 'demo-00000453'
const STATUS = '1 .M N... 100644 100644 100644 aaaaaaa aaaaaaa docs/product/roadmap/map.md\0'
let scratch: string
let registry: SessionRegistry
let warn: ReturnType<typeof vi.spyOn>

/** The app's save signal: of a Project in Full mode with one changed file and no main branch to compare it with. */
async function signalOf(overrides: Partial<Save.SaveSignalDeps>): Promise<void> {
  const { SaveSignal } = await vi.importActual<typeof Save>('../../src/main/product/save-signal')
  stand.save = new SaveSignal({
    projectRoot: () => join(scratch, 'repo'),
    layout: async () => ({ mode: 'full', failed: false }),
    git: async (args) => (args.includes('status') ? STATUS : ''),
    unattended: () => false,
    send: async () => undefined,
    ...overrides,
  })
}

beforeEach(() => {
  vi.resetModules()
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-save-said-')))
  const repo = join(scratch, 'repo')
  const data = join(scratch, 'data')
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  mkdirSync(join(scratch, 'claude-home'))
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES }))
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  const claude = claudeSessions(fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script: 'turn' }), { model: () => null, effort: () => null })
  const masking = { settings: () => ({ level: 'secrets' as const }), store: new MaskingStore(maskingFile(data)), copiesDir: join(data, 'masked') }
  registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS }, undefined, undefined, {}, null, masking)
  stand.registry = registry
  stand.window.length = 0
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
  registry.closeAll()
  await saveLayoutNow()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

const said = (heard: Heard): unknown[] => heard.flatMap(({ channel, payload }) => (channel === `${IPC_CHANNEL_PREFIX}product.notSaved` ? [payload] : []))
const logged = (): string[] => warn.mock.calls.map((call: unknown[]) => call.map(String).join(' ')).filter((line: string) => line.startsWith('[product]'))

/** Closes a Product Session of the Project, as its Node's Close does. */
async function closeProduct(): Promise<string> {
  const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
  const nodes = sharedNodeSessions()
  const { nodeId } = await nodes.open(PROJECT, undefined, 'product')
  await vi.waitFor(() => expect(nodes.list(PROJECT).find((each) => each.nodeId === nodeId)?.state).toBe('idle'), { timeout: ms(5000) })
  nodes.close(nodeId)
  return nodeId
}

it('Close whose message did not reach the Orchestrator tells the window and the log why', async () => {
  await signalOf({ send: () => Promise.reject(new Error('the Orchestrator has no Session')) })
  await closeProduct()
  const answer = 'Could not check docs/product for changes: the Orchestrator has no Session. Nothing was sent.'
  await vi.waitFor(() => expect(said(stand.window)).toEqual([{ projectId: PROJECT, answer }]), { timeout: ms(5000) })
  expect(logged()).toEqual([expect.stringContaining(answer)])
})

it('Archive of the Node while Autopilot runs the Orchestrator tells it too', async () => {
  await signalOf({ unattended: () => true })
  const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
  const { layoutStore } = await import('../../src/main/layout/store')
  sharedNodeSessions()
  layoutStore().apply(PROJECT, { op: 'create', node: { id: 'product-1', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', kind: 'product', sessionId: 'f0000000-0000-4000-8000-0000000000f1' } } })
  layoutStore().apply(PROJECT, { op: 'archive', batch: 'batch-1', nodes: [{ id: 'product-1', rule: 'idle' }] }, 'screen-1')
  await vi.waitFor(() => expect(said(stand.window)).toEqual([{ projectId: PROJECT, answer: expect.stringContaining('Autopilot runs the Orchestrator now') }]), { timeout: ms(5000) })
  expect(logged()).toHaveLength(1)
})

it.each([
  ['the message was sent', {}],
  ['nothing changed', { git: async () => '' }],
  ['Silent mode', { layout: async () => ({ mode: 'silent' as const, failed: false }) }],
])('Close says nothing when %s', async (_when, deps) => {
  await signalOf(deps)
  const outcomes = vi.spyOn(stand.save as Save.SaveSignal, 'signal')
  await closeProduct()
  await vi.waitFor(() => expect(outcomes).toHaveBeenCalledTimes(1), { timeout: ms(5000) })
  expect(['sent', 'nothing', 'silent']).toContain((await outcomes.mock.results[0]!.value).kind)
  // The same changes asked for once more: `already` when they were sent.
  const { layoutStore } = await import('../../src/main/layout/store')
  const node = layoutStore().get(PROJECT).layout.nodes.find((each) => each.data.kind === 'product')!
  layoutStore().apply(PROJECT, { op: 'archive', batch: 'batch-1', nodes: [{ id: node.id, rule: 'idle' }] }, 'screen-1')
  await vi.waitFor(() => expect(outcomes).toHaveBeenCalledTimes(2), { timeout: ms(5000) })
  expect(['already', 'nothing', 'silent']).toContain((await outcomes.mock.results[1]!.value).kind)
  await new Promise((done) => setImmediate(done))
  expect(said(stand.window)).toEqual([])
  expect(logged()).toEqual([])
})

it('a Linked machine gets the reason masked', async () => {
  // Put together at run time, so no file of the repository holds a key-shaped string.
  const token = ['ghp', 'R8kT'.repeat(9)].join('_')
  await signalOf({ git: () => Promise.reject(new Error(`fatal: could not read ${token}`)) })
  const { addClient } = await import('../../src/main/broadcast')
  const linked: Heard = []
  addClient({ id: 'link:alpha/1', send: (channel: string, payload: unknown) => void linked.push({ channel, payload }), isDestroyed: () => false, once: () => undefined } satisfies Client)
  await closeProduct()
  await vi.waitFor(() => expect(said(linked)).toHaveLength(1), { timeout: ms(5000) })
  expect(said(linked)).toEqual([{ projectId: PROJECT, answer: expect.stringMatching(/fatal: could not read ‹API_KEY_1›\. Nothing was sent\.$/) }])
  expect(said(stand.window)).toEqual([{ projectId: PROJECT, answer: expect.stringContaining(token) }])
})
