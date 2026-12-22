// Every sender of `agent.event` goes through one sink (src/main/agent/client-events.ts, audit-2026-12-21 ticket 11): the
// Sessions of `agent.start`, of Session Nodes and of the Orchestrator. The app's own wiring runs over a data folder of
// the test and the fake agent; a client without a window stands for the Linked machine, beside one window.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as AppRegistry from '../../src/main/agent/app-registry'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS, type EventSink } from '../../src/main/agent/session'
import type { Client } from '../../src/main/clients'
import type { IpcMainLike } from '../../src/main/ipc/index'
import { MaskingStore, maskingFile } from '../../src/main/masking/store'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'

const stand = vi.hoisted(() => ({ registry: null as unknown, windowEvents: [] as { channel: string; payload: unknown }[] }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: {
    getAllWindows: () => [{ isDestroyed: () => false, webContents: { id: 1, isDestroyed: () => false, getURL: () => 'app://worfy/index.html', send: (channel: string, payload: unknown) => stand.windowEvents.push({ channel, payload }) } }],
    fromWebContents: () => null,
  },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
vi.mock('../../src/main/agent/app-registry', async (original) => ({
  ...(await original<typeof AppRegistry>()),
  sharedRegistry: () => stand.registry,
  tellLiveSessions: () => undefined,
}))

const PROJECT = 'demo-00000011'
/** Put together at run time, so no file of the repository holds a key-shaped string. */
const TOKEN = ['ghp', 'R8kT'.repeat(9)].join('_')
const EVENT: AgentEvent = { type: 'tool_result', toolUseId: 't1', content: `read ${TOKEN}`, isError: false, parentToolUseId: null }

let scratch: string
let repo: string
let registry: SessionRegistry
let store: MaskingStore
/** The sink each Session was started with. */
let sinks: Map<string, EventSink>

beforeEach(() => {
  vi.resetModules()
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-client-events-')))
  repo = join(scratch, 'repo')
  const data = join(scratch, 'data')
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES }))
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  const claude = claudeSessions(fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'), script: 'turn' }), { model: () => null, effort: () => null })
  store = new MaskingStore(maskingFile(data))
  const masking = { settings: () => ({ level: 'secrets' as const }), store, copiesDir: join(data, 'masked') }
  registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS }, undefined, undefined, {}, null, masking)
  sinks = new Map()
  const start = registry.start.bind(registry)
  vi.spyOn(registry, 'start').mockImplementation((cwd, resume, sink, ...rest) => {
    const session = start(cwd, resume, sink, ...rest)
    sinks.set(session.id, sink)
    return session
  })
  stand.registry = registry
  stand.windowEvents.length = 0
})

afterEach(() => {
  registry.closeAll()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** Starts a Session as each sender does; its id. */
const SENDERS: Record<string, () => Promise<string>> = {
  'agent.start': async () => {
    const { registerIpc } = await import('../../src/main/ipc/index')
    const { default: handlers } = await import('../../src/main/ipc/agent')
    const listeners = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void listeners.set(channel, listener) }
    await registerIpc(ipc, { modules: { './agent.ts': async () => handlers }, isTrustedSender: () => true })
    const event = { senderFrame: { url: 'app://worfy/index.html' }, sender: { id: 1 } } as unknown as IpcMainInvokeEvent
    const answer = (await listeners.get(`${IPC_CHANNEL_PREFIX}agent.start`)!(event, { cwd: repo })) as IpcResult<{ sessionId: string }>
    if (!answer.ok) throw new Error(answer.error)
    return answer.value.sessionId
  },
  'a Session Node': async () => {
    const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
    const { nodeId } = sharedNodeSessions().create(PROJECT)
    return sharedNodeSessions().list(PROJECT).find((view) => view.nodeId === nodeId)!.sessionId
  },
  'the Orchestrator': async () => {
    const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    await sharedOrchestrators().open(PROJECT)
    return sharedOrchestrators().liveSession(PROJECT)!.id
  },
}

type Heard = { channel: string; payload: unknown }[]

/** A Linked machine's client among the app's; what it hears. */
async function linkedClient(id: string): Promise<Heard> {
  const { addClient } = await import('../../src/main/broadcast')
  const heard: Heard = []
  addClient({ id, send: (channel: string, payload: unknown) => void heard.push({ channel, payload }), isDestroyed: () => false, once: () => undefined } satisfies Client)
  return heard
}

const eventsOf = (heard: Heard, type: AgentEvent['type']): AgentEvent[] =>
  heard.flatMap(({ channel, payload }) => (channel === `${IPC_CHANNEL_PREFIX}agent.event` && (payload as { event: AgentEvent }).event.type === type ? [(payload as { event: AgentEvent }).event] : []))

describe('the live events of a Session', () => {
  it.each(Object.keys(SENDERS))('of %s reach a Linked machine masked, and a window as they are', async (sender) => {
    const linkedEvents = await linkedClient('link:alpha/1')
    const sessionId = await SENDERS[sender]!()
    const sink = sinks.get(sessionId)
    expect(sink).toBeDefined()
    sink!(sessionId, EVENT)
    expect(eventsOf(stand.windowEvents, 'tool_result')).toEqual([EVENT])
    expect(eventsOf(linkedEvents, 'tool_result')).toEqual([{ ...EVENT, content: 'read ‹API_KEY_1›' }])
    expect(JSON.stringify(linkedEvents)).not.toContain(TOKEN)
  })

  it('reach two Linked machines alike, the text still being written too', async () => {
    const both = [await linkedClient('link:alpha/1'), await linkedClient('link:gamma/2')]
    const sessionId = await SENDERS['agent.start']!()
    const sink = sinks.get(sessionId)!
    sink(sessionId, { type: 'delta', kind: 'text', text: `read ${TOKEN}\nthen more\n`, parentToolUseId: null })
    sink(sessionId, EVENT)
    for (const heard of both) {
      expect(eventsOf(heard, 'delta')).toEqual([{ type: 'delta', kind: 'text', text: 'read ‹API_KEY_1›\n', parentToolUseId: null }])
      expect(eventsOf(heard, 'tool_result')).toEqual([{ ...EVENT, content: 'read ‹API_KEY_1›' }])
    }
  })

  it.each(['claude', 'codex'] as const)('of a Session of %s are masked by the table of that Vendor', async (vendor) => {
    const { everyClientSink } = await import('../../src/main/agent/client-events')
    const { toEveryWindow } = await import('../../src/main/broadcast')
    const linkedEvents = await linkedClient('link:alpha/1')
    const session = registry.start(repo, undefined, everyClientSink(toEveryWindow), undefined, undefined, undefined, vendor)
    sinks.get(session.id)!(session.id, EVENT)
    expect(eventsOf(linkedEvents, 'tool_result')).toHaveLength(1)
    for (const each of ['claude', 'codex'] as const) expect(Object.values(store.table({ vendor: each, id: session.id }).snapshot().values)).toEqual(each === vendor ? [TOKEN] : [])
  })
})
