// The handlers of the `terminal` domain as the app wires them (the default export of
// src/main/ipc/terminal.ts), for what worfy-windows ticket 10 added: the shell of a new Terminal
// comes from the settings of its Project, and terminal.shells lists the shells found in the agent
// environment. Run at a code block of a chat (worfy-polish ticket 208) starts in the folder of its Session. The stores,
// the environment, the Sessions and the registry are replaced; the wiring is the real one.
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { TERMINAL_NODE_KIND } from '../../src/shared/ipc/terminal'
import { APP_URL } from '../app-url'

const PROJECT = 'demo-00000001'
const OTHER = 'other-00000002'

const seen = vi.hoisted(() => ({
  /** What each registry.open was given: the key and what its `shell` answers. */
  opens: [] as { key: string; cwd: string; shell: unknown }[],
  settingsRead: [] as string[],
  optionsFor: [] as unknown[],
  /** The folder the Session `recorded` named; undefined: none of the Sessions is recorded. */
  recorded: undefined as string | undefined,
  live: import.meta.dirname,
  orchestrator: process.cwd(),
  codex: `${process.cwd()}/src`,
  /** Which Vendors main asked of its Sessions. */
  asked: [] as string[],
  /** What the windows were sent. */
  sent: [] as [string, unknown][],
  sinks: [] as { output(data: string, end: number): void; exit(code: number, signal: number | null): void }[],
  projects: ['demo-00000001', 'other-00000002'],
  onProjects: [] as (() => void)[],
}))

vi.mock('electron', () => ({ app: { on: vi.fn(), quit: vi.fn() }, BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../../src/main/agent/app-node-sessions', () => ({
  sharedNodeSessions: () => ({
    list: (projectId: string) =>
      projectId === 'demo-00000001'
        ? [
            { state: 'closed', sessionId: 'w1', sdkSessionId: 's1', cwd: '/closed' },
            { state: 'live', sessionId: 'w2', sdkSessionId: 's1', cwd: seen.live },
            // As worfy shows a Codex Session cut off by a restart: the root of the Project, not its folder.
            { state: 'closed', sessionId: 'codex', sdkSessionId: 'codex', cwd: '/projects/demo-00000001' },
          ]
        : [],
  }),
  knownSessions: (vendor: string, { path }: { path: string }) => {
    seen.asked.push(vendor)
    const own = path === '/projects/demo-00000001'
    if (vendor === 'codex') return Promise.resolve({ live: [], history: own ? [{ sessionId: 'codex', cwd: seen.codex }, { sessionId: 'terminal-codex', cwd: seen.codex }, { sessionId: 'no-folder' }] : [] })
    return Promise.resolve({ live: [], history: own && seen.recorded !== undefined ? [{ sessionId: 'recorded', cwd: seen.recorded }] : [] })
  },
}))
vi.mock('../../src/main/agent/app-orchestrators', () => ({
  sharedOrchestrators: () => ({
    liveSession: (projectId: string) => (projectId === 'demo-00000001' ? { id: 'orchestrator', sdkId: 'orchestrator-sdk', cwd: seen.orchestrator } : { id: 'other-orchestrator', sdkId: null, cwd: seen.orchestrator }),
  }),
}))
// The Sessions of every Project are in one registry: what it holds says nothing of whose they are.
vi.mock('../../src/main/agent/app-registry', () => ({ sharedRegistry: () => ({ find: () => ({ cwd: seen.orchestrator }) }) }))
vi.mock('../../src/main/broadcast', () => ({ toEveryWindow: (each: (client: unknown) => void) => each({ isDestroyed: () => false, send: (channel: string, payload: unknown) => seen.sent.push([channel, payload]) }) }))
vi.mock('../../src/main/clients', async (original) => ({ ...(await original<typeof import('../../src/main/clients')>()), clientOf: () => ({ isDestroyed: () => false, once: () => undefined }) }))
vi.mock('../../src/main/agent/env', async (original) => ({
  ...(await original<typeof import('../../src/main/agent/env')>()),
  agentEnv: () => Promise.resolve({ env: { MARK: 'the agent environment' } }),
}))
vi.mock('../../src/main/projects/store', () => ({
  projectStore: () => ({
    get: (id: string) => ({ id, path: `/projects/${id}` }),
    dataDir: (id: string) => `/data/${id}`,
    list: () => seen.projects.map((id) => ({ id })),
    onChange: (listener: () => void) => seen.onProjects.push(listener),
  }),
}))
vi.mock('../../src/main/layout/store', () => ({
  layoutStore: () => ({
    get: () => ({
      layout: {
        nodes: [
          { id: 'node-1', kind: 'terminal', data: {} },
          { id: 'node-2', kind: 'session', data: { origin: 'worfy', vendor: 'codex', sessionId: 'codex' } },
          { id: 'node-3', kind: 'session', data: { origin: 'worfy', vendor: 'codex', sessionId: 'unknown-codex' } },
        ],
      },
    }),
    onChange: () => undefined,
  }),
}))
vi.mock('../../src/main/projects/settings', () => ({
  readProjectSettings: (dataDir: string) => {
    seen.settingsRead.push(dataDir)
    return { actionTemplates: { shipTicket: '', runWave: '' }, ...(dataDir === '/data/demo-00000001' ? { terminalShell: 'git-bash' } : {}) }
  },
}))
vi.mock('../../src/main/terminal/pty', async (original) => ({
  ...(await original<typeof import('../../src/main/terminal/pty')>()),
  terminalShellOptions: (env: unknown) => {
    seen.optionsFor.push(env)
    return [{ id: 'git-bash', label: 'Git Bash', found: false }]
  },
  TerminalRegistry: class {
    size = 0
    closeWhere() {
      return Promise.resolve()
    }
    open(key: string, request: { cwd: string; shell?: () => unknown }, _client: unknown, sink: (typeof seen.sinks)[number]) {
      seen.sinks.push(sink)
      // As the registry of Windows does when it starts the shell.
      seen.opens.push({ key, cwd: request.cwd, shell: request.shell?.() })
      return Promise.resolve({ pid: 4242, shell: 'bash.exe', replay: '', end: 0, started: true, exited: null })
    }
  },
}))

const { registerIpc } = await import('../../src/main/ipc/index')
const { default: terminalModule, terminalKey } = await import('../../src/main/ipc/terminal')

type Listener = (event: IpcMainInvokeEvent, input: unknown) => Promise<unknown>

async function wired() {
  const handlers = new Map<string, Listener>()
  await registerIpc({ handle: (channel, listener) => handlers.set(channel, listener as Listener) }, { modules: { './terminal.ts': () => Promise.resolve(terminalModule) }, isTrustedSender: (url) => url === APP_URL })
  return async (channel: string, input?: unknown): Promise<IpcResult<unknown>> => {
    const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
    if (!listener) throw new Error(`no handler for ${channel}`)
    return (await listener({ senderFrame: { url: APP_URL }, sender: {} } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
  }
}

beforeEach(() => {
  // The app's Snippet terminals outlive a test, and its repeat: a Project that leaves the list takes its own.
  seen.projects = []
  for (const listener of seen.onProjects) listener()
  seen.projects = [PROJECT, OTHER]
  seen.opens.length = 0
  seen.settingsRead.length = 0
  seen.optionsFor.length = 0
  seen.recorded = undefined
  seen.asked.length = 0
  seen.sent.length = 0
  seen.sinks.length = 0
})

describe('the terminal handlers as the app wires them', () => {
  it('uses the kind of a Terminal Node the mocked Layout has', () => {
    expect(TERMINAL_NODE_KIND).toBe('terminal')
  })

  it('terminal.open gives the registry the shell of the settings of that Project, read from its data folder', async () => {
    const call = await wired()
    expect((await call('terminal.open', { projectId: PROJECT, nodeId: 'node-1', cols: 80, rows: 24 })).ok).toBe(true)
    expect((await call('terminal.open', { projectId: OTHER, nodeId: 'node-1', cols: 80, rows: 24 })).ok).toBe(true)
    expect(seen.opens).toEqual([
      { key: terminalKey(PROJECT, 'node-1'), cwd: `/projects/${PROJECT}`, shell: 'git-bash' },
      { key: terminalKey(OTHER, 'node-1'), cwd: `/projects/${OTHER}`, shell: undefined },
    ])
    expect(seen.settingsRead).toEqual([`/data/${PROJECT}`, `/data/${OTHER}`])
  })

  it('terminal.snippet.run gives the registry the shell of the Project and the folder of the Session, wherever main knows the Session from', async () => {
    const call = await wired()
    const run = (sessionId: string, projectId = PROJECT) => call('terminal.snippet.run', { projectId, sessionId, snippetId: 'm1@0', command: 'ls', cols: 80, rows: 14 })
    seen.recorded = join(import.meta.dirname, '../contract')
    for (const sessionId of ['s1', 'w2', 'orchestrator', 'orchestrator-sdk', 'recorded', 'codex', 'terminal-codex']) expect(await run(sessionId), sessionId).toMatchObject({ ok: true })
    const key = (sessionId: string) => [PROJECT, sessionId, 'm1@0']
    // The last part of a key is the block's first run: a shell keeps its key over `/clear` (worfy-polish ticket 439).
    expect(seen.opens.map((each) => ({ ...each, key: (JSON.parse(each.key) as unknown[]).slice(0, 3) }))).toEqual([
      { key: key('s1'), cwd: seen.live, shell: 'git-bash' },
      { key: key('w2'), cwd: seen.live, shell: 'git-bash' },
      { key: key('orchestrator'), cwd: seen.orchestrator, shell: 'git-bash' },
      { key: key('orchestrator-sdk'), cwd: seen.orchestrator, shell: 'git-bash' },
      { key: key('recorded'), cwd: seen.recorded, shell: 'git-bash' },
      { key: key('codex'), cwd: seen.codex, shell: 'git-bash' },
      { key: key('terminal-codex'), cwd: seen.codex, shell: 'git-bash' },
    ])
    expect(seen.opens.map(({ key: each }) => each)).not.toContain(terminalKey(PROJECT, 'm1@0'))
    // Another Project's Session, one nobody knows, and the Project's Terminal Node are no Session of it.
    for (const refused of [await run('s1', OTHER), await run('orchestrator', OTHER), await run('other-orchestrator'), await run('nobody'), await run('node-1'), await run('unknown-codex')]) expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('This is no Session of the Project') })
    seen.recorded = join(tmpdir(), 'no such folder of worfy-polish 208')
    expect(await call('terminal.snippet.run', { projectId: PROJECT, sessionId: 'recorded', snippetId: 'm2@0', command: 'ls', cols: 80, rows: 14 })).toMatchObject({ ok: false, error: expect.stringContaining('The folder of the Session is gone') })
    expect(seen.opens).toHaveLength(7)
    // A Session of unknown folder is never run in the main checkout.
    expect(await run('no-folder')).toMatchObject({ ok: false, error: expect.stringContaining('The folder of the Session is not known') })
    expect(seen.opens).toHaveLength(7)
  })

  it("asks a Codex Session of Codex alone, and Codex of none that Claude Code knows", async () => {
    const call = await wired()
    const run = (sessionId: string) => call('terminal.snippet.run', { projectId: PROJECT, sessionId, snippetId: 'm3@0', command: 'ls', cols: 80, rows: 14 })
    seen.recorded = seen.live
    await run('s1')
    expect(seen.asked).toEqual([])
    await run('recorded')
    expect(seen.asked).toEqual(['claude'])
    await run('unknown-codex')
    expect(seen.asked).toEqual(['claude', 'codex'])
    await run('terminal-codex')
    expect(seen.asked).toEqual(['claude', 'codex', 'claude', 'codex'])
  })

  it('every window hears of the terminals and of their output; a Project that leaves the list takes its own', async () => {
    const call = await wired()
    const ref = { projectId: PROJECT, sessionId: 's1', snippetId: 'm4@0' }
    await call('terminal.snippet.run', { ...ref, command: 'ls', cols: 80, rows: 14 })
    const changed = seen.sent.at(-1) as [string, { terminals: { snippetId: string; run: number; exit: unknown }[] }]
    expect(changed).toEqual([`${IPC_CHANNEL_PREFIX}terminal.snippet.changed`, { projectId: PROJECT, sessionId: 's1', terminals: expect.arrayContaining([expect.objectContaining({ snippetId: 'm4@0', exit: null })]) }])
    const { run } = changed[1].terminals.find((each) => each.snippetId === 'm4@0')!
    seen.sinks.at(-1)!.output('out', 3)
    expect(seen.sent.at(-1)).toEqual([`${IPC_CHANNEL_PREFIX}terminal.snippet.output`, { ...ref, run, data: 'out', end: 3 }])
    const list = async () => ((await call('terminal.snippet.list', { projectId: PROJECT, sessionId: 's1' })) as { value: unknown[] }).value.length
    const before = await list()
    expect(before).toBeGreaterThan(0)
    for (const listener of seen.onProjects) listener()
    expect(await list()).toBe(before)
    seen.projects = [OTHER]
    for (const listener of seen.onProjects) listener()
    expect(await list()).toBe(0)
    seen.projects = [PROJECT, OTHER]
  })

  it('terminal.shells lists the shells found in the agent environment', async () => {
    const call = await wired()
    expect(await call('terminal.shells')).toEqual({ ok: true, value: [{ id: 'git-bash', label: 'Git Bash', found: false }] })
    expect(seen.optionsFor).toEqual([{ MARK: 'the agent environment' }])
    // Listing reads no settings and starts nothing.
    expect(seen.settingsRead).toEqual([])
    expect(seen.opens).toEqual([])
  })
})
