// The title of a Session worfy runs in its Ask (worfy-mobile ticket 02): its Node, made by the real NodeSessions, keeps no
// name, so the title comes from the history of its Vendor — the transcript of Claude Code, read by the real registry of the
// Claude home, and the threads Codex lists, asked by the app's CodexSessionsOnCanvas of a list the test holds. The Sessions
// run on the fake agent and on the fake app-server; the hub of Asks is the app's, over the same Layout and Session registry.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { NodeSessions } from '../../src/main/agent/node-sessions'
import { SessionRegistry } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { appAskNodes, appAskParts } from '../../src/main/asks/app'
import { AsksHub } from '../../src/main/asks/hub'
import { historyTitles } from '../../src/main/asks/session-titles'
import { askSources, type AppAskParts, type AskViewChange } from '../../src/main/asks/sources'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { BindingStore } from '../../src/main/layout/bindings'
import { LayoutStore } from '../../src/main/layout/store'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { codexSessions } from '../../src/main/vendors/codex/session'
import { CodexSessionsOnCanvas } from '../../src/main/vendors/codex/sessions-on-canvas'
import type { HistorySession } from '../../src/main/vendors/history'
import type { AskList } from '../../src/shared/asks/asks'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { projectDir } from './claude-home-fixture'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))
/** The transcripts opened to be read. */
const opened = vi.hoisted((): string[] => [])
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  const open: typeof actual.open = (path, ...rest) => {
    if (String(path).endsWith('.jsonl')) opened.push(String(path))
    return actual.open(path, ...rest)
  }
  return { ...actual, open }
})

const REPO = resolve(import.meta.dirname, '..', '..')
const PROJECT = 'demo-0000000d'
/** The thread every script of the fake app-server starts. */
const THREAD = 'thr_fake_1'
/** How long after a look at a history the next may come, here. */
const AGAIN_MS = 200
const WAIT = { timeout: ms(10_000) }

let scratch: string
let repo: string
let claudeHome: string
let registry: SessionRegistry | null
let hub: AsksHub | null
let children: ChildProcess[]

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-asks-titles-')))
  repo = join(scratch, 'repo')
  claudeHome = join(scratch, 'claude-home')
  mkdirSync(repo)
  mkdirSync(join(claudeHome, 'projects', projectDir(repo)), { recursive: true })
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  registry = null
  hub = null
  children = []
})

afterEach(async () => {
  hub?.close()
  registry?.closeAll()
  for (const child of children) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The app's hub over a Project whose Sessions are of the real NodeSessions, and a window that hears its lists. */
function app() {
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  const claude = claudeSessions(fakeQueryFactory({ scriptsDir: join(REPO, 'test', 'fixtures', 'agent-scripts'), script: 'question' }), { model: () => null, effort: () => null })
  const codex = codexSessions(() =>
    Promise.resolve({
      runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
      appPath: REPO,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: 'approval' },
      spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), args, options)
        children.push(child)
        return child
      },
      log: () => undefined,
    }),
  )
  const sessions = (registry = new SessionRegistry({ sessionsOf: (vendor) => (vendor === 'claude' ? claude : codex) }))
  const viewListeners = new Set<(view: AskViewChange) => void>()
  const nodes = new NodeSessions({
    layout,
    bindings: new BindingStore((projectId) => join(scratch, 'data', projectId)),
    projectPath: () => repo,
    registry: sessions,
    settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
    claude: () => Promise.resolve({ live: [], history: [] }),
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
    broadcast: () => undefined,
    publish: (view) => {
      for (const listener of viewListeners) listener(view)
    },
  })
  /** The threads Codex lists now, and how often it was asked; an error it answers with instead. */
  const threads = { list: [] as HistorySession[], asked: 0, error: null as Error | null }
  const codexList = new CodexSessionsOnCanvas({
    history: {
      list: () => {
        threads.asked += 1
        return threads.error === null ? Promise.resolve(threads.list) : Promise.reject(threads.error)
      },
      read: () => Promise.resolve([]),
    },
    roots: (root) => Promise.resolve([root]),
    pollMs: AGAIN_MS,
    log: () => undefined,
  })
  const claudeRegistry = new ClaudeHomeRegistry({ home: claudeHome, listWorktrees: () => Promise.resolve([]) })
  const source = historyTitles(claudeRegistry, codexList)
  /** The reads of a title; what they fail with. */
  const looks = { count: 0, error: null as Error | null }
  const logged: string[] = []
  const parts: AppAskParts = {
    projects: () => [{ id: PROJECT, path: repo }],
    dataDir: () => join(scratch, 'data', PROJECT),
    onProjectsChange: () => () => undefined,
    sessions,
    workflow: { open: () => Promise.resolve({ tickets: [] }), close: () => Promise.resolve(true), model: () => Promise.resolve({ tickets: [], error: null }) } as unknown as AppAskParts['workflow'],
    prInbox: { snapshot: () => ({ projectId: PROJECT, enabled: false, viewer: null, groups: [] }) as never, onChange: () => () => undefined },
    acceptance: () => Promise.resolve({ subscribe: () => Promise.resolve({ groups: [] } as never), unsubscribe: () => true }),
    autopilot: () => Promise.resolve(null),
    onAutopilotChange: () => () => undefined,
    journal: { onLine: () => () => undefined, newest: () => Promise.resolve(null) },
    schedules: Object.assign(new EventEmitter(), { list: () => [], stateOf: () => 'Active', history: () => [] }) as unknown as AppAskParts['schedules'],
    nodes: appAskNodes({
      list: (projectId) => nodes.list(projectId),
      onView: (listener) => {
        viewListeners.add(listener)
        return () => void viewListeners.delete(listener)
      },
      layout: () => layout,
      orchestrator: () => null,
    }),
    titles: {
      read: (root, session) => {
        looks.count += 1
        return looks.error === null ? source(root, session) : Promise.reject(looks.error)
      },
      againMs: () => AGAIN_MS,
    },
    now: () => Date.now(),
    log: (message) => void logged.push(message),
  }
  const lists: AskList[] = []
  const asks = (hub = new AsksHub(askSources(parts), { gapMs: 20, now: () => Date.now() }))
  asks.subscribe('window', (list) => void lists.push(list))

  /** A new Session of `vendor` that waits for an answer, on a question or a permission; its Node's data is what the real NodeSessions wrote. */
  const waiting = async (vendor: VendorId): Promise<{ nodeId: string; saved: string; title: () => string | undefined }> => {
    await asks.list(PROJECT)
    const { nodeId } = await nodes.open(PROJECT, vendor)
    const view = () => nodes.list(PROJECT).find((each) => each.nodeId === nodeId)!
    const data = () => layout.get(PROJECT).layout.nodes.find((node) => node.id === nodeId)!.data
    await vi.waitFor(() => expect(view().state).toBe('idle'), WAIT)
    sessions.get(view().sessionId).send('Clean the build folder')
    await vi.waitFor(() => expect([sessions.find(view().sessionId)?.openRequests().length, typeof data().sessionId]).toEqual([1, 'string']), WAIT)
    expect(data()).not.toHaveProperty('name')
    const ask = () => lists.at(-1)?.asks.find((each) => each.target.kind === 'session' && each.target.sessionId === view().sessionId)
    await vi.waitFor(() => expect(ask()?.kind).toBe(vendor === 'claude' ? 'session-question' : 'permission'), WAIT)
    return { nodeId, saved: data().sessionId as string, title: () => ask()?.title }
  }
  return { asks, layout, nodes, sessions, lists, threads, looks, logged, waiting, claudeRegistry }
}

const transcript = (sessionId: string): string => join(claudeHome, 'projects', projectDir(repo), `${sessionId}.jsonl`)
const line = (value: object): string => `${JSON.stringify(value)}\n`

/** The transcript Claude Code writes of a Session: its first message. */
const begun = (sessionId: string, prompt: string): void =>
  writeFileSync(transcript(sessionId), line({ type: 'user', sessionId, uuid: 'u1', cwd: repo, timestamp: '2026-12-30T10:00:00.000Z', message: { role: 'user', content: prompt } }))

const thread = (title: string): HistorySession => ({ id: THREAD, cwd: repo, title, updatedAt: 1_793_000_000_000, origin: 'worfy' })

describe('the title of a Session worfy runs, in its Ask (worfy-mobile ticket 02)', () => {
  it('Claude Code: the title of its transcript, and the one Claude Code writes later without another event', async () => {
    const h = app()
    const { saved, title } = await h.waiting('claude')
    expect(title()).toBe(`Session ${saved.slice(0, 8)}`)
    // The transcript has the first message; the title of Claude Code comes after it.
    begun(saved, 'Clean the build folder')
    await vi.waitFor(() => expect(title()).toBe('Clean the build folder'), WAIT)
    appendFileSync(transcript(saved), line({ type: 'ai-title', sessionId: saved, aiTitle: 'Tidy up the build output' }))
    // Another list of the Project is built, as with any event of it.
    await new Promise((done) => setTimeout(done, AGAIN_MS))
    h.layout.apply(PROJECT, { op: 'create', node: { kind: 'session', x: 0, y: 0, w: 10, h: 10, data: { origin: 'external', name: 'other' } } })
    await vi.waitFor(() => expect(title()).toBe('Tidy up the build output'), WAIT)
  })

  it('Codex: the title of its thread in the list Codex gives, also when the thread comes into it later', async () => {
    const h = app()
    const { saved, title } = await h.waiting('codex')
    expect(saved).toBe(THREAD)
    expect(title()).toBe('Session thr_fake')
    h.threads.list = [thread('Run the tests and update the README')]
    await vi.waitFor(() => expect(title()).toBe('Run the tests and update the README'), WAIT)
  })

  it('the name its Node has of its own is the title', async () => {
    const h = app()
    const { nodeId, saved, title } = await h.waiting('claude')
    begun(saved, 'Clean the build folder')
    await vi.waitFor(() => expect(title()).toBe('Clean the build folder'), WAIT)
    h.layout.apply(PROJECT, { op: 'patchData', id: nodeId, data: { name: 'my own name' } })
    await vi.waitFor(() => expect(title()).toBe('my own name'), WAIT)
  })

  it('a Session a restart cut off keeps its title: its Node names the transcript', async () => {
    const h = app()
    const { nodeId, saved, title } = await h.waiting('claude')
    begun(saved, 'Clean the build folder')
    await vi.waitFor(() => expect(title()).toBe('Clean the build folder'), WAIT)
    const { sessionId } = h.nodes.list(PROJECT)[0]!
    h.sessions.get(sessionId).close()
    const delivery = { queue: { items: [], paused: false } } as unknown as Parameters<NodeSessions['interrupted']>[2]['delivery']
    h.nodes.interrupted(PROJECT, nodeId, { at: 1, reason: 'Cut off', sessionId, delivery })
    await vi.waitFor(() => expect(h.lists.at(-1)?.asks.map((ask) => [ask.kind, ask.title])).toEqual([['session-cut-off', 'Clean the build folder']]), WAIT)
  })

  it('looks once more after the first look and then only with a build: an unchanged title tells the hub nothing', async () => {
    const h = app()
    await h.waiting('claude')
    await vi.waitFor(() => expect(h.looks.count).toBe(2), WAIT)
    const builds = h.asks.builds.get(PROJECT)
    await new Promise((done) => setTimeout(done, 4 * AGAIN_MS))
    expect(h.looks.count).toBe(2)
    expect(h.asks.builds.get(PROJECT)).toBe(builds)
  })

  it('a history that cannot be read leaves the title as it was, and the log says so', async () => {
    const h = app()
    const { saved, title } = await h.waiting('claude')
    begun(saved, 'Clean the build folder')
    await vi.waitFor(() => expect(title()).toBe('Clean the build folder'), WAIT)
    h.looks.error = new Error('EACCES')
    const before = h.looks.count
    await new Promise((done) => setTimeout(done, AGAIN_MS))
    h.layout.apply(PROJECT, { op: 'create', node: { kind: 'session', x: 0, y: 0, w: 10, h: 10, data: { origin: 'external', name: 'other' } } })
    await vi.waitFor(() => expect(h.logged).toContain(`[asks] the title of a Session of ${PROJECT} could not be read`), WAIT)
    expect(h.looks.count).toBeGreaterThan(before)
    expect(title()).toBe('Clean the build folder')
  })

  it('Codex that cannot be asked leaves the text of before', async () => {
    const h = app()
    h.threads.error = new Error('no answer')
    const { title } = await h.waiting('codex')
    await vi.waitFor(() => expect(h.threads.asked).toBeGreaterThanOrEqual(2), WAIT)
    expect(title()).toBe('Session thr_fake')
  })

  it("the app's hub reads the titles from the Claude home and the Codex of this Machine", async () => {
    vi.stubEnv('WORFY_CLAUDE_HOME', claudeHome)
    const id = '0f0f0f0f-0000-4000-8000-000000000002'
    begun(id, 'Clean the build folder')
    const { titles } = appAskParts()
    expect(await titles?.read(repo, { vendor: 'claude', id })).toBe('Clean the build folder')
    expect(await titles?.read(repo, { vendor: 'codex', id: THREAD })).toBeNull()
    expect(await titles?.read(repo, { vendor: 'another', id })).toBeNull()
  })

  it('a transcript the lists or an earlier look read is not read again until it changes; an id that names no transcript has no title', async () => {
    const claude = new ClaudeHomeRegistry({ home: claudeHome, listWorktrees: () => Promise.resolve([]) })
    const id = '0f0f0f0f-0000-4000-8000-000000000001'
    const root = { path: repo, local: true } as const
    begun(id, 'Clean the build folder')
    expect((await claude.sessions(root)).history.map((session) => session.title)).toEqual(['Clean the build folder'])
    opened.length = 0
    expect(await claude.title(root, id)).toBe('Clean the build folder')
    expect(await claude.title(root, id)).toBe('Clean the build folder')
    expect(opened).toEqual([])
    appendFileSync(transcript(id), line({ type: 'ai-title', sessionId: id, aiTitle: 'Tidy up' }))
    expect(await claude.title(root, id)).toBe('Tidy up')
    expect(opened).toEqual([transcript(id)])
    expect([await claude.title(root, 'no-such-session'), await claude.title(root, '../secret')]).toEqual([null, null])
  })
})
