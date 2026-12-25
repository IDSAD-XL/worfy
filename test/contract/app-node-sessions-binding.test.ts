// /clear in a Session Node of the app (worfy-polish ticket 422): the app's own Node Sessions, Layout and Bindings, wired
// as in main, over a data folder of the test and the fake agent (script clear.jsonl). What the Node is bound to is asked
// the way the automatic Archive asks it. The cases of the rule itself are in node-sessions.test.ts.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as AppRegistry from '../../src/main/agent/app-registry'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { BindingTarget } from '../../src/shared/binding/resolve'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree, saveLayoutNow } from '../remove'
import { ms } from '../time-scale'

const stand = vi.hoisted(() => ({ registry: null as unknown }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
vi.mock('../../src/main/agent/app-registry', async (original) => ({
  ...(await original<typeof AppRegistry>()),
  sharedRegistry: () => stand.registry,
  tellLiveSessions: () => undefined,
}))

const PROJECT = 'demo-00000012'
const TICKET: BindingTarget = { kind: 'ticket', epic: 'demo', num: 5 }
let scratch: string
let registry: SessionRegistry

beforeEach(() => {
  vi.resetModules()
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-binding-clear-')))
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
  const claude = claudeSessions(fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script: 'clear' }), { model: () => null, effort: () => null })
  registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
  stand.registry = registry
})
afterEach(async () => {
  registry.closeAll()
  await saveLayoutNow()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

it.each([
  ['manual', TICKET],
  ['launch', null],
] as const)('after /clear a Session Node with a %s Binding is bound to %j', async (kind, expected) => {
  const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
  const { bindingStore } = await import('../../src/main/layout/bindings')
  const { layoutStore } = await import('../../src/main/layout/store')
  const { sessionBindings } = await import('../../src/main/layout/archive')
  const nodes = sharedNodeSessions()
  const { nodeId } = nodes.create(PROJECT)
  const view = () => nodes.list(PROJECT).find((each) => each.nodeId === nodeId)!
  const saved = () => layoutStore().get(PROJECT).layout.nodes.find((each) => each.id === nodeId)!.data.sessionId as string
  const target = async () => {
    const deps = { stored: (id: string) => bindingStore().get(id).bindings, transcriptPath: () => Promise.resolve(null), signals: () => Promise.reject(new Error('no transcript')) }
    return (await sessionBindings({ id: PROJECT, path: join(scratch, 'repo') }, [saved()], undefined, deps)).get(saved())
  }

  await vi.waitFor(() => expect(view().state).toBe('idle'), { timeout: ms(2000) })
  registry.get(view().sessionId).send('hello')
  await vi.waitFor(() => expect(view()).toMatchObject({ state: 'idle', sdkSessionId: expect.any(String) }), { timeout: ms(2000) })
  const agent = { sessionId: saved(), agentId: null }
  if (kind === 'manual') bindingStore().set(PROJECT, agent, TICKET)
  else bindingStore().setLaunch(PROJECT, agent, TICKET)
  expect(await target()).toEqual(TICKET)

  registry.get(view().sessionId).send('/clear')
  await vi.waitFor(() => expect(saved()).toBe('cleared-1'), { timeout: ms(2000) })
  await vi.waitFor(() => expect(view().state).toBe('idle'), { timeout: ms(2000) })
  expect(await target()).toEqual(expected)
})
