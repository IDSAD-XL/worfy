// The app's wiring of the pause of a Project for the continuation after a restart (continueAfterRestart of
// src/main/agent/app-orchestrators.ts, worfy-polish ticket 183): the pause is pause.json of the Project's data folder,
// the lift comes through the Project store, an Orchestrator a person worked in meanwhile is left alone, and the held
// record stays in live-sessions.json. The Session registry and its watcher stand in, on the fake agent; the rest is the
// app's own, over a data folder and a Claude home of the test.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as AppRegistry from '../../src/main/agent/app-registry'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import type { LiveSessions } from '../../src/main/agent/live-sessions'
import { SessionRegistry, STATIC_CLAUDE_PARTS, type QueryRequest } from '../../src/main/agent/session'
import { projectDirName } from '../../src/main/claude-home/registry'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { LIVE_SESSIONS_FILE, LIVE_SESSIONS_VERSION, type LiveSession } from '../../src/shared/agent/live-sessions'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

/** The registry the app's Sessions run in, and its watcher of live Sessions, made by each test. */
const stand = vi.hoisted(() => ({ registry: null as unknown, live: null as unknown, liveSessionsOf: null as unknown }))
vi.mock('../../src/main/agent/app-registry', async (original) => {
  const real = await original<typeof AppRegistry>()
  stand.liveSessionsOf = real.liveSessionsOf
  return { ...real, sharedRegistry: () => stand.registry, tellLiveSessions: (tell: (live: LiveSessions) => void) => tell(stand.live as LiveSessions) }
})

/** The wait for the fake agent: the test's own limit, so a loaded machine does not end it sooner (vi.waitFor's default is 1 s). */
const UNTIL = { timeout: ms(15_000), interval: 20 }

const PROJECT = 'demo-00000183'
const CLAUDE_SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa183'

let scratch: string
let data: string
let registry: SessionRegistry
/** What each start of a Session asked the fake agent for, in order. */
let requests: QueryRequest[] = []

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-app-orchestrators-pause-')))
  const repo = join(scratch, 'repo')
  data = join(scratch, 'data')
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES }))
  const home = join(scratch, 'claude-home')
  const dir = join(home, 'projects', projectDirName(repo))
  mkdirSync(dir, { recursive: true })
  const lines = [
    { type: 'user', cwd: repo, sessionId: CLAUDE_SESSION, isSidechain: false, message: { role: 'user', content: 'hello' } },
    { type: 'assistant', cwd: repo, sessionId: CLAUDE_SESSION, isSidechain: false, message: { model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: 'Hello.' }] } },
  ]
  writeFileSync(join(dir, `${CLAUDE_SESSION}.jsonl`), lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', home)
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  requests = []
  const fake = fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script: 'orchestrator' })
  const claude = claudeSessions((request) => (requests.push(request), fake(request)), { model: () => null, effort: () => null })
  registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
  stand.registry = registry
})

afterEach(() => {
  registry.closeAll()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The Orchestrator cut off in a turn a minute ago, its Project paused or not, and the continuation of this start run; `prompts` are its messages. */
async function startAfterRestart(paused: boolean) {
  vi.resetModules()
  const { continueAfterRestart, sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
  const { layoutStore } = await import('../../src/main/layout/store')
  const { projectStore } = await import('../../src/main/projects/store')
  const live = (stand.liveSessionsOf as typeof AppRegistry.liveSessionsOf)(registry, (projectId) => join(data, projectId))
  stand.live = live
  layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, locked: true, data: { sessionId: CLAUDE_SESSION, costUsd: 1 } } })
  const nodeId = layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === 'orchestrator')!.id
  const record: LiveSession = {
    nodeId,
    kind: 'orchestrator',
    vendor: 'claude',
    vendorSessionId: CLAUDE_SESSION,
    state: 'busy',
    queue: { items: [], held: false },
    runId: null,
    lastEventAt: Date.now() - 60_000,
    continuedAt: [],
  }
  const file = join(data, PROJECT, LIVE_SESSIONS_FILE)
  writeFileSync(file, JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [record] }))
  const prompts: string[] = []
  registry.observe((_sessionId, event) => {
    if (event.type === 'prompt') prompts.push(event.text)
  })
  if (paused) projectStore().setPaused(PROJECT, true)
  await continueAfterRestart()
  const open = async (): Promise<string> => {
    await sharedOrchestrators().open(PROJECT)
    await vi.waitFor(() => expect(sharedOrchestrators().view(nodeId)?.state).toBe('idle'), UNTIL)
    return sharedOrchestrators().view(nodeId)!.sessionId!
  }
  const kept = async (): Promise<unknown[]> => {
    await live.settled()
    return (JSON.parse(readFileSync(file, 'utf8')) as { sessions: unknown[] }).sessions
  }
  return { prompts, open, kept, record, setPaused: (value: boolean) => projectStore().setPaused(PROJECT, value) }
}

describe('the continuation after a restart in a paused Project (worfy-polish ticket 183)', () => {
  it('not paused, the Orchestrator goes on at once, as before', async () => {
    const h = await startAfterRestart(false)
    await vi.waitFor(() => expect(h.prompts).toEqual([expect.stringMatching(/^worfy restarted at/u)]), UNTIL)
    expect(requests).toHaveLength(1)
  })

  it('nothing starts on the pause, opening its Orchestrator by hand included, and its record stays for the next start; resumed, it gets the message once', async () => {
    const h = await startAfterRestart(true)
    expect(requests).toEqual([])
    expect(await h.kept()).toEqual([{ ...h.record, paused: true }])
    await h.open()
    expect(h.prompts).toEqual([])
    expect(await h.kept()).toEqual([{ ...h.record, paused: true }])

    h.setPaused(false)
    await vi.waitFor(() => expect(h.prompts).toEqual([expect.stringMatching(/^worfy restarted at/u)]), UNTIL)
    expect(requests).toHaveLength(1)
    h.setPaused(true)
    h.setPaused(false)
    await new Promise((done) => setTimeout(done, 50))
    expect(h.prompts).toHaveLength(1)
  })

  it('a message a person sends on the pause goes, and the lift then sends nothing of its own', async () => {
    const h = await startAfterRestart(true)
    registry.get(await h.open()).send('Go on by hand.')
    await vi.waitFor(() => expect(h.prompts).toEqual(['Go on by hand.']), UNTIL)
    h.setPaused(false)
    await new Promise((done) => setTimeout(done, 100))
    expect(h.prompts).toEqual(['Go on by hand.'])
  })
})
