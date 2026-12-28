// Sessions worfy runs on Session Nodes (ticket 18, src/main/agent/node-sessions.ts) over the real
// Layout store and Session registry, on the fake agent: "New session" makes a new live Node, two of
// them run side by side, Resume continues a finished Session on its Node in the cwd its transcript
// records and is refused for a running one or a gone folder, the Node's data keeps identifiers only
// (ADR-0010), a busy Session is not closed, "New Orchestrator Session", and the
// `sessions.*` channels at the IPC boundary.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RestartMark } from '../../src/main/agent/continuity'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { NodeSessions, type NodeSessionsDeps } from '../../src/main/agent/node-sessions'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import { Session, SessionRegistry, type QueryRequest } from '../../src/main/agent/session'
import { PRODUCT_MODEL_MESSAGE, SessionSettingsStore } from '../../src/main/agent/session-settings'
import { BindingStore } from '../../src/main/layout/bindings'
import { LayoutStore, type LayoutChange } from '../../src/main/layout/store'
import { familyLinksOf, familyOf } from '../../src/renderer/canvas/family'
import type { AgentEventEnvelope } from '../../src/shared/agent/events'
import { PLAN_PRESETS } from '../../src/shared/agent/plan-preset'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { LiveSession } from '../../src/shared/ipc/claude-home'
import { LIVE_SESSION_HEIGHT, LIVE_SESSION_WIDTH, worfySessionNodeDataSchema, type SessionNodeView } from '../../src/shared/ipc/sessions'
import { isArchived, type LayoutNode } from '../../src/shared/layout/types'
import { APP_URL } from '../app-url'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const scriptsDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'agent-scripts')
const PROJECT = 'demo-0000000d'
const FINISHED = 'f0000000-0000-4000-8000-0000000000f1'

let scratch: string
let repo: string
let worktree: string
let registries: SessionRegistry[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-node-sessions-')))
  repo = join(scratch, 'repo')
  worktree = join(repo, '.claude', 'worktrees', '07')
  mkdirSync(worktree, { recursive: true })
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  // The user's model and effort come from <Claude home>/settings.json: an empty home of the test's
  // own, never the real ~/.claude.
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  vi.unstubAllEnvs()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

interface Claude {
  live: LiveSession[]
  history: { sessionId: string; cwd?: string }[]
}

/** One run of the app: a Layout store over the data folder, a registry on the fake agent, the Node Sessions. */
function harness(options: { script?: string | ((request: QueryRequest) => string); claude?: Claude; historyRead?: Promise<void>; narrator?: NodeSessionsDeps['narrator']; restartAge?: NodeSessionsDeps['restartAge'] } = {}) {
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  const requests: QueryRequest[] = []
  const fake = fakeQueryFactory({ scriptsDir, script: options.script ?? 'turn' })
  const registry = new SessionRegistry((request) => {
    requests.push(request)
    return fake(request)
  })
  registries.push(registry)
  const claude: Claude = options.claude ?? { live: [], history: [] }
  const broadcast: AgentEventEnvelope[] = []
  const published: SessionNodeView[] = []
  /** Events and views in the order main sent them: `event:<type>` (`event:state:<state>`), `view:<state>`. */
  const order: string[] = []
  /** What restartSettled was told, in order: whether something of the mark waits on, and whether it is a run's. */
  const settled: [boolean, boolean][] = []
  const settings = new SessionSettingsStore((projectId) => join(scratch, 'data', projectId))
  const bindings = new BindingStore((projectId) => join(scratch, 'data', projectId))
  const sessions = new NodeSessions({
    layout,
    bindings,
    projectPath: () => repo,
    registry,
    settings,
    claude: async () => {
      await options.historyRead
      return claude
    },
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
    broadcast: (sessionId, event) => {
      broadcast.push({ sessionId, event })
      order.push(event.type === 'state' ? `event:state:${event.state}` : `event:${event.type}`)
    },
    publish: (view) => {
      published.push(view)
      order.push(`view:${view.state}`)
    },
    restartSettled: (_projectId, _nodeId, rest, run) => settled.push([rest, run]),
    ...(options.restartAge === undefined ? {} : { restartAge: options.restartAge }),
    ...(options.narrator === undefined ? {} : { narrator: options.narrator }),
  })
  const nodes = (): LayoutNode[] => layout.get(PROJECT).layout.nodes
  const node = (id: string): LayoutNode => {
    const found = nodes().find((each) => each.id === id)
    if (!found) throw new Error(`no Node ${id}`)
    return found
  }
  const view = (nodeId: string): SessionNodeView => {
    const found = sessions.list(PROJECT).find((each) => each.nodeId === nodeId)
    if (!found) throw new Error(`no view of ${nodeId}`)
    return found
  }
  const until = (nodeId: string, state: SessionNodeView['state']) => vi.waitFor(() => expect(view(nodeId).state).toBe(state), { timeout: ms(2000) })
  return { layout, bindings, registry, requests, claude, broadcast, published, order, settled, settings, sessions, nodes, node, view, until }
}

/** A promise the test settles when it chooses. */
function held(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => undefined
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve: () => resolve() }
}

/** A read-only Node of ticket 14 for a Session started in a terminal. */
function externalNode(sessionId: string, cwd: string): Record<string, unknown> {
  return { id: `session:${sessionId}`, kind: 'session', x: 700, y: 80, w: 300, h: 120, data: { sessionId, origin: 'external', source: 'terminal', cwd, name: 'From the terminal' } }
}

function savedLayout(nodes: Record<string, unknown>[]): void {
  writeFileSync(join(scratch, 'data', PROJECT, 'layout.json'), JSON.stringify({ nodes }))
}

describe('New session', () => {
  it('makes a live Node in the Project root whose data keeps only identifiers, then the SDK session id', async () => {
    const h = harness()
    const created = h.sessions.create(PROJECT)
    expect(h.node(created.nodeId)).toMatchObject({ kind: 'session', w: LIVE_SESSION_WIDTH, h: LIVE_SESSION_HEIGHT, locked: false })
    expect(h.node(created.nodeId).data).toStrictEqual({ origin: 'worfy', vendor: 'claude' })
    expect(h.requests).toMatchObject([{ cwd: repo, resume: undefined }])
    await h.until(created.nodeId, 'idle')

    h.registry.get(h.view(created.nodeId).sessionId).send('hello')
    await vi.waitFor(() => expect(h.view(created.nodeId).sdkSessionId).not.toBeNull())
    await h.until(created.nodeId, 'idle')
    const sdk = h.view(created.nodeId).sdkSessionId
    // ADR-0010: no model, cwd, state or cost in the Layout — they come from the Session or its transcript.
    expect(h.node(created.nodeId).data).toStrictEqual({ origin: 'worfy', vendor: 'claude', sessionId: sdk })
    expect(h.view(created.nodeId)).toMatchObject({ projectId: PROJECT, sessionId: sdk, cwd: repo, model: 'claude-haiku-4-5-20251001', error: null })
    // The Session's events go to the windows under its id.
    expect(h.broadcast.some(({ sessionId, event }) => sessionId === sdk && event.type === 'result')).toBe(true)
  })

  it('a second New session is a second Node and Session; both answer side by side', async () => {
    const h = harness()
    const a = h.sessions.create(PROJECT)
    const b = h.sessions.create(PROJECT)
    expect(a.nodeId).not.toBe(b.nodeId)
    const [na, nb] = [h.node(a.nodeId), h.node(b.nodeId)]
    // Placed apart: the second does not cover the first.
    expect(na.x !== nb.x || na.y !== nb.y).toBe(true)
    await Promise.all([h.until(a.nodeId, 'idle'), h.until(b.nodeId, 'idle')])
    h.registry.get(h.view(a.nodeId).sessionId).send('one')
    h.registry.get(h.view(b.nodeId).sessionId).send('two')
    await vi.waitFor(() => {
      expect(h.view(a.nodeId).sdkSessionId).not.toBeNull()
      expect(h.view(b.nodeId).sdkSessionId).not.toBeNull()
    })
    await Promise.all([h.until(a.nodeId, 'idle'), h.until(b.nodeId, 'idle')])
    expect(h.view(a.nodeId).sdkSessionId).not.toBe(h.view(b.nodeId).sdkSessionId)
    expect(h.registry.list()).toHaveLength(2)
  })

  it('with a spot ("Ship ticket", worfy-daily ticket 28) goes there, or down from it, rather than to the first clear spot of the Canvas', async () => {
    // The top-left spot is taken and the Nodes go far down; by the spot there is room under one Note.
    savedLayout([
      { id: 'tall', kind: 'note', x: 40, y: 40, w: 400, h: 2400, data: {} },
      { id: 'by-the-spot', kind: 'note', x: 1000, y: 500, w: 200, h: 200, data: {} },
    ])
    const h = harness()
    const near = { x: 1000, y: 600 }
    const created = h.sessions.create(PROJECT, near)
    const placed = h.node(created.nodeId)
    expect(placed).toMatchObject({ kind: 'session', x: 1000, y: 740, w: LIVE_SESSION_WIDTH, h: LIVE_SESSION_HEIGHT })
    for (const other of [h.node('tall'), h.node('by-the-spot')]) {
      expect(placed.x < other.x + other.w && other.x < placed.x + placed.w && placed.y < other.y + other.h && other.y < placed.y + placed.h, other.id).toBe(false)
    }
    // Without a spot the Node goes under everything, as before.
    const plain = h.node(h.sessions.create(PROJECT).nodeId)
    expect(plain.y).toBeGreaterThan(2440)
    await Promise.all([h.until(created.nodeId, 'idle'), h.until(plain.id, 'idle')])
  })
})

describe('Resume', () => {
  it('turns the read-only Node of a finished terminal Session live, in the worktree its transcript records', async () => {
    savedLayout([{ ...externalNode(FINISHED, worktree), pinned: true, tags: ['ops', 'night'] }])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: worktree }] } })
    const resumed = await h.sessions.resume(PROJECT, FINISHED)
    expect(resumed.nodeId).toBe(`session:${FINISHED}`)
    expect(h.requests).toMatchObject([{ resume: FINISHED, cwd: worktree }])
    // Same Node, same place, live size, its pin and tags kept, identifiers only.
    expect(h.nodes()).toHaveLength(1)
    expect(h.node(resumed.nodeId)).toMatchObject({ x: 700, y: 80, w: LIVE_SESSION_WIDTH, h: LIVE_SESSION_HEIGHT, pinned: true, tags: ['ops', 'night'] })
    expect(h.node(resumed.nodeId).data).toStrictEqual({ origin: 'worfy', vendor: 'claude', sessionId: FINISHED })
    await h.until(resumed.nodeId, 'idle')
    h.registry.get(h.view(resumed.nodeId).sessionId).send('go on')
    await vi.waitFor(() => expect(h.view(resumed.nodeId).sessionId).toBe(FINISHED))
    // Claude Code reports the resumed session and the worktree as its cwd: the new turn goes into that transcript.
    expect(h.view(resumed.nodeId)).toMatchObject({ sdkSessionId: FINISHED, cwd: worktree })
    expect(h.node(resumed.nodeId).data).toStrictEqual({ origin: 'worfy', vendor: 'claude', sessionId: FINISHED })
  })

  it('a read-only Node turned live keeps the Browsers its Session opened, in its Family: the Session never left the Canvas (worfy-browser ticket 06)', async () => {
    const browser = { id: 'browser-1', kind: 'browser', x: 700, y: 900, w: 640, h: 440, data: { profile: 'admin-aaaaaa', openedBy: FINISHED } }
    savedLayout([externalNode(FINISHED, worktree), browser])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: worktree }] } })
    const changes: LayoutChange[] = []
    h.layout.onChange((change) => changes.push(change))
    const resumed = await h.sessions.resume(PROJECT, FINISHED)
    expect(h.node(resumed.nodeId).data).toStrictEqual({ origin: 'worfy', vendor: 'claude', sessionId: FINISHED })
    expect(h.node('browser-1')).toMatchObject({ x: 700, y: 900, data: { openedBy: FINISHED } })
    // No change of the swap names the Session as one that left: nobody drops its control of the Browser.
    expect(changes.map((change) => change.op.op)).toEqual(expect.arrayContaining(['remove', 'create']))
    expect(changes.flatMap((change) => change.sessionsLeft ?? [])).toEqual([])
    // The Browser is in the Family of the live Session Node, as the Canvas builds it.
    const flow = h.nodes().map((node) => ({ id: node.id, type: node.kind, data: { node } }))
    expect(familyOf('browser-1', familyLinksOf(flow))).toEqual(new Set(['browser-1', resumed.nodeId]))
    await h.until(resumed.nodeId, 'idle')
  })

  it('a read-only Node turned live keeps Keep and when it was last touched (review of PR #654)', async () => {
    savedLayout([{ ...externalNode(FINISHED, worktree), keep: true, touchedAt: 1_000 }])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: worktree }] } })
    const resumed = await h.sessions.resume(PROJECT, FINISHED)
    expect(h.node(resumed.nodeId)).toMatchObject({ keep: true, touchedAt: 1_000 })
  })

  it('an archived Node comes back onto the Canvas on Resume, read-only or worfy\'s own, its Keep kept', async () => {
    const OTHER = 'f0000000-0000-4000-8000-0000000000f2'
    const archived = { at: 1_000, rule: 'idle', batch: 'b-1' }
    savedLayout([
      { ...externalNode(FINISHED, worktree), keep: true, archived },
      { id: 'live-1', kind: 'session', x: 0, y: 400, w: 340, h: 220, data: { origin: 'worfy', sessionId: OTHER }, archived },
    ])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: worktree }, { sessionId: OTHER, cwd: repo }] } })
    const before = Date.now()
    const external = await h.sessions.resume(PROJECT, FINISHED)
    const own = await h.sessions.start(PROJECT, 'live-1')
    expect(h.node(external.nodeId)).toMatchObject({ keep: true, data: { origin: 'worfy', sessionId: FINISHED } })
    expect(isArchived(h.node(external.nodeId))).toBe(false)
    expect(isArchived(h.node(own.nodeId))).toBe(false)
    // Brought back by the user's Resume: the automatic archive does not take it again at once.
    expect(h.node(external.nodeId).touchedAt).toBeGreaterThanOrEqual(before)
    expect(h.node(own.nodeId).touchedAt).toBeGreaterThanOrEqual(before)
  })

  it('a locked read-only Node is refused before anything changes: an archived one stays in the archive', async () => {
    const archived = { at: 1_000, rule: 'idle', batch: 'b-1' }
    savedLayout([{ ...externalNode(FINISHED, worktree), locked: true, archived }])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: worktree }] } })
    const before = h.layout.get(PROJECT).revision
    await expect(h.sessions.resume(PROJECT, FINISHED)).rejects.toThrow(/locked/)
    expect(h.requests).toEqual([])
    expect(h.layout.get(PROJECT).revision).toBe(before)
    expect(h.node(`session:${FINISHED}`)).toMatchObject({ archived, locked: true, data: { origin: 'external' } })
  })

  it('makes a new Node for a Session of the history that has none; a second Resume returns the same run', async () => {
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: repo }] } })
    const first = await h.sessions.resume(PROJECT, FINISHED)
    expect(h.node(first.nodeId).data).toStrictEqual({ origin: 'worfy', vendor: 'claude', sessionId: FINISHED })
    const again = await h.sessions.resume(PROJECT, FINISHED)
    expect(again.nodeId).toBe(first.nodeId)
    expect(h.requests).toHaveLength(1)
  })

  it.each([
    ['a live terminal process', { live: [{ pid: 4242, sessionId: FINISHED, cwd: '', status: 'busy' as const, entrypoint: 'cli' }], history: [{ sessionId: FINISHED }] }, 'Still running in terminal'],
    ['a gone worktree', { live: [], history: [{ sessionId: FINISHED, cwd: '.claude/worktrees/09' }] }, 'Folder no longer exists'],
    ['no transcript', { live: [], history: [] }, 'No transcript of this Session'],
  ])('is refused for %s: no Session starts and the Node stays read-only', async (_label, claude, label) => {
    savedLayout([externalNode(FINISHED, repo)])
    // History cwds are relative to the repository, which exists only once the test runs.
    const history = claude.history.map((each) => ('cwd' in each ? { ...each, cwd: join(repo, each.cwd) } : each))
    const h = harness({ claude: { live: claude.live.map((each) => ({ ...each, cwd: repo })), history } })
    await expect(h.sessions.resume(PROJECT, FINISHED)).rejects.toThrow(label)
    expect(h.requests).toEqual([])
    expect(h.node(`session:${FINISHED}`).data).toMatchObject({ origin: 'external' })
  })

  it('a worfy Node keeps its Session across a restart and resumes it with Start, in the recorded cwd', async () => {
    savedLayout([{ id: 'live-1', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', sessionId: FINISHED } }])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: worktree }] } })
    const started = await h.sessions.start(PROJECT, 'live-1')
    expect(started.nodeId).toBe('live-1')
    expect(h.requests).toMatchObject([{ resume: FINISHED, cwd: worktree }])
    // Starting a running Node changes nothing.
    await h.sessions.start(PROJECT, 'live-1')
    expect(h.requests).toHaveLength(1)
    // While it runs, the rule refuses another Resume of it.
    expect(await h.sessions.resumable(PROJECT, [FINISHED])).toStrictEqual({ [FINISHED]: { resumable: false, reason: 'open', label: 'Already open in worfy' } })
  })

  it('a worfy Node without a session yet starts a new one in the root; a Node of another kind is refused', async () => {
    savedLayout([
      { id: 'fresh', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy' } },
      { id: 'note', kind: 'note', x: 400, y: 0, w: 200, h: 100, data: {} },
    ])
    const h = harness()
    await h.sessions.start(PROJECT, 'fresh')
    expect(h.requests).toMatchObject([{ resume: undefined, cwd: repo }])
    await expect(h.sessions.start(PROJECT, 'note')).rejects.toThrow(/not a Session Node of worfy/)
  })

  it('resumable answers a verdict per Session from one read of the Claude home', async () => {
    const h = harness({
      claude: {
        live: [{ pid: 1, sessionId: 'running-1', cwd: repo, status: 'idle', entrypoint: 'claude-desktop' }],
        history: [{ sessionId: FINISHED, cwd: worktree }, { sessionId: 'running-1', cwd: repo }],
      },
    })
    expect(await h.sessions.resumable(PROJECT, [FINISHED, 'running-1', 'nowhere'])).toStrictEqual({
      [FINISHED]: { resumable: true, cwd: worktree },
      'running-1': { resumable: false, reason: 'desktop', label: 'Still running in Claude desktop' },
      nowhere: { resumable: false, reason: 'unknown', label: 'No transcript of this Session' },
    })
  })
})

describe('the Binding of a Session Node over /clear (worfy-polish ticket 422)', () => {
  const ticket = (num: number) => ({ kind: 'ticket' as const, epic: 'demo', num })
  const of = (sessionId: string) => ({ sessionId, agentId: null })
  type Harness = ReturnType<typeof harness>

  /** The Session of a new Node after its first turn: its conversation has an id. */
  async function begun(script: string) {
    const h = harness({ script })
    const { nodeId } = h.sessions.create(PROJECT)
    await h.until(nodeId, 'idle')
    h.registry.get(h.view(nodeId).sessionId).send('hello')
    await vi.waitFor(() => expect(h.view(nodeId)).toMatchObject({ state: 'idle', sdkSessionId: expect.any(String) }), { timeout: ms(2000) })
    return { h, nodeId, first: h.view(nodeId).sdkSessionId! }
  }

  /** Sends `/clear` and waits for the conversation `next` on the Node. */
  async function clear(h: Harness, nodeId: string, next: string): Promise<void> {
    h.registry.get(h.view(nodeId).sessionId).send('/clear')
    await vi.waitFor(() => expect(h.node(nodeId).data.sessionId).toBe(next), { timeout: ms(2000) })
    await h.until(nodeId, 'idle')
  }

  it('the manual Binding goes to the new conversation and stays with the old one; a Subagent keeps its own', async () => {
    const { h, nodeId, first } = await begun('clear')
    h.bindings.set(PROJECT, of(first), ticket(5))
    h.bindings.set(PROJECT, { sessionId: first, agentId: 'a1' }, ticket(6))
    const before = h.bindings.get(PROJECT).bindings
    // Bound before the Node names the new conversation: no reader of the Layout finds it without its Binding.
    const seen: unknown[] = []
    h.layout.onChange(() => {
      if (h.node(nodeId).data.sessionId === 'cleared-1') seen.push(h.bindings.get(PROJECT).bindings.length)
    })
    await clear(h, nodeId, 'cleared-1')
    expect(h.bindings.get(PROJECT).bindings).toEqual([...before, { ...of('cleared-1'), target: ticket(5) }])
    expect(seen).toEqual([3])
  })

  it('a launch Binding stays with the conversation it started, alone or next to a manual one', async () => {
    const launched = await begun('clear')
    launched.h.bindings.setLaunch(PROJECT, of(launched.first), ticket(5))
    const launch = { ...of(launched.first), target: ticket(5), source: 'launch' }
    await clear(launched.h, launched.nodeId, 'cleared-1')
    expect(launched.h.bindings.get(PROJECT).bindings).toEqual([launch])

    const both = await begun('clear')
    both.h.bindings.setLaunch(PROJECT, of(both.first), ticket(5))
    both.h.bindings.set(PROJECT, of(both.first), ticket(8))
    await clear(both.h, both.nodeId, 'cleared-1')
    expect(both.h.bindings.get(PROJECT).bindings.filter((each) => each.sessionId === 'cleared-1')).toEqual([{ ...of('cleared-1'), target: ticket(8) }])
  })

  it('a second /clear carries what the Node is bound to by then', async () => {
    const { h, nodeId, first } = await begun('clear-twice')
    h.bindings.set(PROJECT, of(first), ticket(5))
    await clear(h, nodeId, 'cleared-1')
    h.bindings.set(PROJECT, of('cleared-1'), ticket(8))
    await clear(h, nodeId, 'cleared-2')
    expect(h.bindings.get(PROJECT).bindings).toEqual([
      { ...of(first), target: ticket(5) },
      { ...of('cleared-1'), target: ticket(8) },
      { ...of('cleared-2'), target: ticket(8) },
    ])
  })

  it('"Remove binding" after /clear is not undone by the next /clear', async () => {
    const { h, nodeId, first } = await begun('clear-twice')
    h.bindings.set(PROJECT, of(first), ticket(5))
    await clear(h, nodeId, 'cleared-1')
    h.bindings.remove(PROJECT, of('cleared-1'))
    await clear(h, nodeId, 'cleared-2')
    expect(h.bindings.get(PROJECT).bindings).toEqual([{ ...of(first), target: ticket(5) }])
  })

  it.each([
    ['a resumed conversation keeps both its Bindings', 'turn', [FINISHED]],
    ['/clear as the first message carries the manual one', 'clear-first', [FINISHED, 'cleared-1']],
  ])('after a restart of worfy %s', async (_name, script, bound) => {
    savedLayout([{ id: 'live-1', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', sessionId: FINISHED } }])
    const h = harness({ script, claude: { live: [], history: [{ sessionId: FINISHED, cwd: worktree }] } })
    h.bindings.setLaunch(PROJECT, of(FINISHED), ticket(7))
    h.bindings.set(PROJECT, of(FINISHED), ticket(5))
    await h.sessions.start(PROJECT, 'live-1')
    h.registry.get(h.view('live-1').sessionId).send('/clear')
    await vi.waitFor(() => expect(h.view('live-1').sessionId).toBe(bound.at(-1)), { timeout: ms(2000) })
    await h.until('live-1', 'idle')
    // Read again from the disk, as the next start of worfy does.
    const stored = harness().bindings.get(PROJECT).bindings
    expect(stored).toEqual([{ ...of(FINISHED), target: ticket(7), source: 'launch' }, ...bound.map((id) => ({ ...of(id), target: ticket(5) }))])
  })

  it('a Binding that cannot be written leaves the Session working, and the log says so without the Ticket', async () => {
    const { h, nodeId, first } = await begun('clear')
    h.bindings.set(PROJECT, of(first), { kind: 'epic', epic: 'secret-epic' })
    const file = h.bindings.file(PROJECT)
    // A folder with a file in it where bindings.json should be: the rename over it fails on every system.
    rmSync(file)
    mkdirSync(file)
    writeFileSync(join(file, 'in-the-way'), '')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await clear(h, nodeId, 'cleared-1')
    expect(h.view(nodeId)).toMatchObject({ state: 'idle', error: null, sdkSessionId: 'cleared-1' })
    const said = warn.mock.calls.filter(([message]) => String(message).includes('could not keep the manual Binding'))
    warn.mockRestore()
    expect(said).toHaveLength(1)
    expect(said[0]!.map(String).join(' ')).not.toContain('secret-epic')
  })
})

describe('Starts that overlap, and a start that fails', () => {
  const liveNode = { id: 'live-1', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', sessionId: FINISHED } }

  it('two Starts of one Node at once (a double click on Resume) start one Session and both get its view', async () => {
    savedLayout([liveNode])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: repo }] } })
    const [a, b] = await Promise.all([h.sessions.start(PROJECT, 'live-1'), h.sessions.start(PROJECT, 'live-1')])
    expect(h.requests).toHaveLength(1)
    expect(h.registry.list()).toHaveLength(1)
    expect(b).toStrictEqual(a)
    await h.until('live-1', 'idle')
    // The Node still owns its Session: Close reaches it.
    h.sessions.close('live-1')
    expect(h.view('live-1').state).toBe('closed')
    expect(h.registry.list()).toEqual([])
    // Once the first Start is over, a later one starts again.
    await h.sessions.start(PROJECT, 'live-1')
    expect(h.requests).toHaveLength(2)
  })

  it('a Start and a Resume of the same Session at once start it once', async () => {
    savedLayout([liveNode])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: repo }] } })
    const [a, b] = await Promise.all([h.sessions.start(PROJECT, 'live-1'), h.sessions.resume(PROJECT, FINISHED)])
    expect(h.requests).toHaveLength(1)
    expect(b.nodeId).toBe(a.nodeId)
  })

  it.each([
    ['Start on the Node', 'live-1', (h: ReturnType<typeof harness>) => h.sessions.start(PROJECT, 'live-1')],
    ['Resume of its Session', 'live-1', (h: ReturnType<typeof harness>) => h.sessions.resume(PROJECT, FINISHED)],
    ['Resume on a read-only Node', `session:${FINISHED}`, (h: ReturnType<typeof harness>) => h.sessions.resume(PROJECT, FINISHED)],
  ])('%s starts no Session when the Node was removed while worfy read the history (worfy-polish ticket 546)', async (_name, id, start) => {
    savedLayout([id === 'live-1' ? liveNode : externalNode(FINISHED, repo)])
    const read = held()
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: repo }] }, historyRead: read.promise })
    const starting = start(h)
    h.layout.apply(PROJECT, { op: 'remove', id })
    read.resolve()
    await expect(starting).rejects.toThrow(`${id} was removed from the Canvas before its Session resumed`)
    expect(h.requests).toEqual([])
    expect(h.registry.list()).toEqual([])
    expect(h.nodes()).toEqual([])
    // Nothing holds the Session: Resume from the history gives it a new Node.
    const again = await h.sessions.resume(PROJECT, FINISHED)
    expect(h.node(again.nodeId).data.sessionId).toBe(FINISHED)
  })

  it('a read-only Node moved while worfy read the history turns live where it is now', async () => {
    savedLayout([externalNode(FINISHED, repo)])
    const read = held()
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: repo }] }, historyRead: read.promise })
    const starting = h.sessions.resume(PROJECT, FINISHED)
    h.layout.apply(PROJECT, { op: 'move', id: `session:${FINISHED}`, x: 40, y: 1200 })
    read.resolve()
    await starting
    expect(h.node(`session:${FINISHED}`)).toMatchObject({ x: 40, y: 1200, data: { origin: 'worfy' } })
  })

  it('two Resumes of a Session with no Node at once make one Node', async () => {
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: repo }] } })
    const [a, b] = await Promise.all([h.sessions.resume(PROJECT, FINISHED), h.sessions.resume(PROJECT, FINISHED)])
    expect(b.nodeId).toBe(a.nodeId)
    expect(h.nodes()).toHaveLength(1)
    expect(h.requests).toHaveLength(1)
  })

  it('a Session resumed elsewhere in worfy that has not reported its id yet is already open', async () => {
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: repo }] } })
    // The Orchestrator after a restart: resumed, waiting for its first turn, listed under a temporary id.
    const other = h.registry.start(repo, FINISHED, () => undefined)
    expect(other.id).not.toBe(FINISHED)
    expect(await h.sessions.resumable(PROJECT, [FINISHED])).toStrictEqual({ [FINISHED]: { resumable: false, reason: 'open', label: 'Already open in worfy' } })
    await expect(h.sessions.resume(PROJECT, FINISHED)).rejects.toThrow('Already open in worfy')
    expect(h.nodes()).toEqual([])
    expect(h.requests).toHaveLength(1)
  })

  it('a Session that fails to start leaves its Node closed, so it can be removed, with the reason', async () => {
    const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
    const published: SessionNodeView[] = []
    const sessions = new NodeSessions({
      layout,
      projectPath: () => repo,
      registry: {
        start: () => {
          throw new Error('Claude Code is not installed')
        },
        list: () => [],
        leavingPids: () => [],
      },
      settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
      claude: () => Promise.resolve({ live: [], history: [] }),
      isDirectory: () => Promise.resolve(true),
      broadcast: () => undefined,
      publish: (view) => published.push(view),
    })
    expect(() => sessions.create(PROJECT)).toThrow('Claude Code is not installed')
    const [view] = sessions.list(PROJECT)
    expect(view).toMatchObject({ state: 'closed', error: 'Claude Code is not installed' })
    expect(published.at(-1)).toStrictEqual(view)
    expect(() => sessions.close(view?.nodeId ?? '')).toThrow(/No live Session/)
  })
})

describe('the views main sends (worfy-polish ticket 217)', () => {
  /** How many events `event` of `order` main sent a view for: the view goes out just before its event. */
  const viewsAt = (order: readonly string[], event: string): number => order.filter((entry, index) => entry === event && order[index - 1]?.startsWith('view:') === true).length
  /** A mark of a restart that cut the Node's Session off, at `at`. */
  const mark = (at: number): RestartMark => ({
    at,
    reason: 'The Session was in a turn',
    sessionId: FINISHED,
    delivery: { text: null, queue: { items: [], paused: false, lostImages: 0 }, before: [], after: [] },
  })

  it('a turn of text deltas sends no view for its deltas, text or result, and one for each change of state', async () => {
    const h = harness()
    const created = h.sessions.create(PROJECT)
    await h.until(created.nodeId, 'idle')
    const from = h.order.length
    const sent = h.published.length
    h.registry.get(h.view(created.nodeId).sessionId).send('hello')
    await vi.waitFor(() => expect(h.order.slice(from)).toContain('event:state:idle'), { timeout: ms(2000) })
    const turn = h.order.slice(from)
    expect(turn.filter((entry) => entry === 'event:delta')).toHaveLength(2)
    for (const quiet of ['event:prompt', 'event:delta', 'event:text', 'event:hook', 'event:result']) expect(viewsAt(turn, quiet), quiet).toBe(0)
    expect(viewsAt(turn, 'event:state:busy')).toBe(1)
    expect(viewsAt(turn, 'event:state:idle')).toBe(1)
    // busy, then the SDK session and model of system/init, then idle.
    const views = h.published.slice(sent)
    expect(views.map((view) => view.state)).toStrictEqual(['busy', 'busy', 'idle'])
    expect(views[1]).toMatchObject({ sdkSessionId: expect.any(String), model: 'claude-haiku-4-5-20251001' })
    // The version grows with each view sent, and `sessions.views` answers the last one sent.
    const versions = h.published.map((view) => view.version)
    expect(versions).toStrictEqual([...versions].sort((a, b) => a - b))
    expect(new Set(versions).size).toBe(versions.length)
    expect(h.view(created.nodeId)).toStrictEqual(h.published.at(-1))
  })

  it('a restart mark goes out at once; the same mark again sends nothing, another one sends its view', async () => {
    const h = harness()
    const created = h.sessions.create(PROJECT)
    await h.until(created.nodeId, 'idle')
    h.sessions.close(created.nodeId)
    await h.until(created.nodeId, 'closed')
    const sent = h.published.length
    h.sessions.interrupted(PROJECT, created.nodeId, mark(1000))
    expect(h.published.slice(sent).map((view) => view.restart)).toStrictEqual([{ at: 1000, reason: 'The Session was in a turn' }])
    h.sessions.interrupted(PROJECT, created.nodeId, mark(1000))
    expect(h.published).toHaveLength(sent + 1)
    // `sessions.views` answers the view the windows have, with its version.
    expect(h.view(created.nodeId)).toStrictEqual(h.published.at(-1))
    h.sessions.interrupted(PROJECT, created.nodeId, mark(2000))
    expect(h.published.slice(sent).map((view) => view.restart?.at)).toStrictEqual([1000, 2000])
    expect(h.view(created.nodeId)).toStrictEqual(h.published.at(-1))
  })

  it.each([true, false])('a Node whose Session got a restart mark already (it runs still: %s) gets no second one, but what a person wrote to its scheduled run (worfy-polish ticket 478)', async (runs) => {
    savedLayout([{ id: 'node-run', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', sessionId: FINISHED } }])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: worktree }] } })
    await h.sessions.start(PROJECT, 'node-run')
    const queued = (text: string): RestartMark => ({ ...mark(1000), delivery: { text: null, queue: { items: [{ id: text, text, attachments: [] }], paused: true, lostImages: 0 }, before: [], after: [] } })
    const texts = (): string[] => h.registry.get(h.view('node-run').sessionId).queued().items.map((item) => item.text)
    h.sessions.interrupted(PROJECT, 'node-run', queued('of continuity'))
    expect(texts()).toStrictEqual(['of continuity'])
    if (!runs) {
      // Its queue is taken: a person's messages in it would refuse the close (worfy-polish ticket 568).
      h.sessions.close('node-run', 0, () => [])
      await h.until('node-run', 'closed')
    }
    h.sessions.interrupted(PROJECT, 'node-run', queued('of continuity once more'))
    h.sessions.interrupted(PROJECT, 'node-run', { ...queued('to the run'), run: true })
    if (runs) return expect(texts()).toStrictEqual(['to the run', 'of continuity'])
    expect(h.view('node-run').restart).toBeDefined()
    await h.sessions.start(PROJECT, 'node-run')
    expect(texts()).toStrictEqual(['to the run'])
  })
})

describe('two restart marks on a Node without a live Session (worfy-polish ticket 480)', () => {
  const marked = (text: string, more: Partial<RestartMark['delivery']> = {}): RestartMark => ({
    at: 1000,
    reason: `reason of ${text}`,
    sessionId: FINISHED,
    delivery: { text: null, queue: { items: [{ id: text, text, attachments: [] }], paused: false, lostImages: 0 }, before: [`worfy: not continued: ${text}`], after: [], ...more },
  })
  const ofRun = (text: string): RestartMark => {
    const mark = marked(text)
    return { ...mark, run: true, delivery: { ...mark.delivery, queue: { ...mark.delivery.queue, paused: true } } }
  }
  /** `ages`: when the Session of the run, and the person's, was last active; none — their records do not say. */
  const cutOff = (ages?: { run: number; session: number }) => {
    savedLayout([{ id: 'node-run', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', sessionId: FINISHED } }])
    const restartAge: NodeSessionsDeps['restartAge'] = (_projectId, _nodeId, run) => (ages === undefined ? null : run ? ages.run : ages.session)
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: worktree }] }, restartAge })
    const queued = () => h.registry.get(h.view('node-run').sessionId).queued()
    return { h, texts: () => queued().items.map((item) => item.text), queued }
  }

  // The order the marks come in is that of the scheduler and continuity.ts at this start, and says nothing of the messages.
  it.each([
    ['the run is older', { run: 1, session: 2 }, true],
    ['the Session is older: its run went on after it, and was cut off again', { run: 2, session: 1 }, false],
    ['no record says', undefined, true],
  ] as const)('Continue gives the queues of both, the older one first whichever mark came first, held; the file lets go of both (%s)', async (_case, ages, runFirst) => {
    for (const runComesFirst of [true, false]) {
      const { h, texts, queued } = cutOff(ages)
      const marks = [ofRun('to the run'), marked('to the Session')]
      if (!runComesFirst) marks.reverse()
      for (const mark of marks) h.sessions.interrupted(PROJECT, 'node-run', mark)
      await h.sessions.start(PROJECT, 'node-run')
      expect(texts()).toStrictEqual(runFirst ? ['to the run', 'to the Session'] : ['to the Session', 'to the run'])
      expect(queued().paused).toBe(true)
      expect(h.settled).toStrictEqual(runFirst ? [[false, true], [false, false]] : [[false, false], [false, true]])
      expect(h.sessions.keepsRestart('node-run')).toBe(false)
    }
  })

  it.each(['to the run', 'to the Session', null])('an Interrupt that held one of the two queues is kept in the one Continue gives (it held: %s; worfy-polish ticket 481)', async (held) => {
    const { h, queued } = cutOff()
    for (const mark of [ofRun('to the run'), marked('to the Session')]) {
      const { queue } = mark.delivery
      h.sessions.interrupted(PROJECT, 'node-run', { ...mark, delivery: { ...mark.delivery, queue: { ...queue, paused: true, ...(queue.items[0]?.text === held ? { interrupted: true } : {}) } } })
    }
    await h.sessions.start(PROJECT, 'node-run')
    expect(queued().items).toHaveLength(2)
    expect(queued().interrupted).toBe(held === null ? undefined : true)
  })

  // A person presses Continue on the chip of the run before continuity.ts got to the record of the Session.
  it.each([true, false])('the mark of the Session that comes once the run`s was given is not lost: its queue, held, without the message of the restart, and once (the Session runs still: %s)', async (runs) => {
    const { h, texts, queued } = cutOff()
    const late = marked('to the Session', { text: 'worfy was restarted: go on.' })
    h.sessions.interrupted(PROJECT, 'node-run', ofRun('to the run'))
    await h.sessions.start(PROJECT, 'node-run')
    expect(texts()).toStrictEqual(['to the run'])
    if (!runs) {
      // Its queue is taken: a person's messages in it would refuse the close (worfy-polish ticket 568).
      h.sessions.close('node-run', 0, () => [])
      await h.until('node-run', 'closed')
    }
    h.sessions.interrupted(PROJECT, 'node-run', late)
    if (!runs) {
      expect(h.view('node-run').restart).toBeDefined()
      expect(h.settled).toStrictEqual([[false, true]])
      await h.sessions.start(PROJECT, 'node-run')
    }
    const given = runs ? ['to the Session', 'to the run'] : ['to the Session']
    expect(texts()).toStrictEqual(given)
    expect(queued().paused).toBe(true)
    expect(h.settled).toStrictEqual([[false, true], [false, false]])
    // Each kind once.
    h.sessions.interrupted(PROJECT, 'node-run', late)
    h.sessions.interrupted(PROJECT, 'node-run', ofRun('to the run'))
    expect(texts()).toStrictEqual(given)
    expect(h.broadcast.some(({ event }) => event.type === 'prompt')).toBe(false)
  })

  it('a mark that comes while the Session refused the other kind waits with it for the next start', async () => {
    const { h, texts, queued } = cutOff()
    h.sessions.interrupted(PROJECT, 'node-run', ofRun('to the run'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const adopt = vi.spyOn(Session.prototype, 'adoptQueue').mockImplementation(() => {
      throw new Error('Not taken')
    })
    try {
      await h.sessions.start(PROJECT, 'node-run')
      h.sessions.interrupted(PROJECT, 'node-run', marked('to the Session', { text: 'worfy was restarted: go on.' }))
    } finally {
      adopt.mockRestore()
      warn.mockRestore()
    }
    expect(h.settled).toStrictEqual([[true, true]])
    h.sessions.close('node-run')
    await h.until('node-run', 'closed')
    await h.sessions.start(PROJECT, 'node-run')
    expect(texts()).toStrictEqual(['to the run', 'to the Session'])
    expect(queued().paused).toBe(true)
    expect(h.settled.slice(1)).toStrictEqual([[false, true], [false, false]])
    expect(h.broadcast.some(({ event }) => event.type === 'prompt')).toBe(false)
  })

  it('a second mark of the same origin still takes the place of the first', async () => {
    const { h, texts } = cutOff()
    h.sessions.interrupted(PROJECT, 'node-run', ofRun('to the run'))
    h.sessions.interrupted(PROJECT, 'node-run', marked('to the Session'))
    h.sessions.interrupted(PROJECT, 'node-run', marked('to the Session'))
    await h.sessions.start(PROJECT, 'node-run')
    expect(texts()).toStrictEqual(['to the run', 'to the Session'])
  })

  it('a Session that refuses them leaves both to the next start, with one line that says why and without the message of the restart', async () => {
    const { h, texts, queued } = cutOff()
    h.sessions.interrupted(PROJECT, 'node-run', ofRun('to the run'))
    h.sessions.interrupted(PROJECT, 'node-run', marked('to the Session', { text: 'worfy was restarted: go on.' }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const adopt = vi.spyOn(Session.prototype, 'adoptQueue').mockImplementation(() => {
      throw new Error('Not taken')
    })
    try {
      await h.sessions.start(PROJECT, 'node-run')
    } finally {
      adopt.mockRestore()
      warn.mockRestore()
    }
    expect(h.settled).toStrictEqual([[true, true], [true, false]])
    // The turn of the message, which the Session took before it refused the queues.
    await h.until('node-run', 'idle')
    h.sessions.close('node-run')
    await h.until('node-run', 'closed')
    expect(h.sessions.keepsRestart('node-run')).toBe(true)
    const said = h.broadcast.length
    await h.sessions.start(PROJECT, 'node-run')
    expect(texts()).toStrictEqual(['to the run', 'to the Session'])
    expect(queued().paused).toBe(true)
    const since = h.broadcast.slice(said).map(({ event }) => event)
    expect(since.flatMap((event) => (event.type === 'notice' ? [event.text] : []))).toStrictEqual(['worfy: not given after the restart: Not taken'])
    expect(since.some((event) => event.type === 'prompt')).toBe(false)
    expect(h.settled.slice(2)).toStrictEqual([[false, true], [false, false]])
  })

  it('Resume from History gives what was written to the run alone, and the file lets go of both', async () => {
    const { h, texts } = cutOff()
    h.sessions.interrupted(PROJECT, 'node-run', ofRun('to the run'))
    h.sessions.interrupted(PROJECT, 'node-run', marked('to the Session'))
    await h.sessions.resume(PROJECT, FINISHED)
    expect(texts()).toStrictEqual(['to the run'])
    expect(h.settled).toStrictEqual([[false, false], [false, true]])
  })
})

describe('the picks of a Session Node (worfy-daily ticket 23)', () => {
  const settingsFile = () => join(scratch, 'data', PROJECT, 'session-settings.json')
  const savedPicks = (): unknown => JSON.parse(readFileSync(settingsFile(), 'utf8'))
  const PICKS = { model: 'sonnet', effort: 'low', permissionMode: 'acceptEdits' } as const

  it('a change of model, effort or mode on a New session Node is saved under the Node id', async () => {
    const h = harness()
    const created = h.sessions.create(PROJECT)
    await h.until(created.nodeId, 'idle')
    // The start's own settings event carries the defaults: nothing to save yet.
    expect(existsSync(settingsFile())).toBe(false)

    const session = h.registry.get(h.view(created.nodeId).sessionId)
    await session.configure({ model: 'sonnet' })
    expect(savedPicks()).toStrictEqual({ nodes: { [created.nodeId]: { model: 'sonnet', effort: null, permissionMode: 'bypassPermissions' } } })
    await session.configure({ effort: 'low', permissionMode: 'acceptEdits' })
    expect(savedPicks()).toStrictEqual({ nodes: { [created.nodeId]: PICKS } })

    // A second Node keeps its own picks beside the first one's.
    const other = h.sessions.create(PROJECT)
    await h.until(other.nodeId, 'idle')
    await h.registry.get(h.view(other.nodeId).sessionId).configure({ model: 'opus' })
    expect(savedPicks()).toStrictEqual({
      nodes: { [created.nodeId]: PICKS, [other.nodeId]: { model: 'opus', effort: null, permissionMode: 'bypassPermissions' } },
    })
  })

  it('Start after Close, and Start after a restart of worfy, run the Session with the saved picks', async () => {
    const h = harness()
    const created = h.sessions.create(PROJECT)
    await h.until(created.nodeId, 'idle')
    const session = h.registry.get(h.view(created.nodeId).sessionId)
    await session.configure(PICKS)
    session.send('hello')
    await vi.waitFor(() => expect(h.view(created.nodeId).sdkSessionId).not.toBeNull())
    await h.until(created.nodeId, 'idle')
    const sdk = h.view(created.nodeId).sdkSessionId ?? ''
    h.claude.history.push({ sessionId: sdk, cwd: repo })
    h.sessions.close(created.nodeId)

    await h.sessions.start(PROJECT, created.nodeId)
    expect(h.requests).toHaveLength(2)
    expect(h.requests[1]).toMatchObject({ resume: sdk, settings: PICKS })
    await h.until(created.nodeId, 'idle')
    expect(h.registry.get(h.view(created.nodeId).sessionId).settings).toStrictEqual(PICKS)

    // A new run of the app: a new Layout store, registry and Node Sessions over the same data folder.
    h.layout.flushAll()
    h.registry.closeAll()
    const next = harness({ claude: { live: [], history: [{ sessionId: sdk, cwd: repo }] } })
    await next.sessions.start(PROJECT, created.nodeId)
    expect(next.requests).toMatchObject([{ resume: sdk, settings: PICKS }])
  })

  it('a saved haiku starts on the default model, and the corrected picks are saved', async () => {
    savedLayout([{ id: 'fresh', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy' } }])
    writeFileSync(settingsFile(), JSON.stringify({ nodes: { fresh: { model: 'haiku', effort: 'high', permissionMode: 'plan' } } }))
    const h = harness()
    await h.sessions.start(PROJECT, 'fresh')
    const corrected = { model: null, effort: null, permissionMode: 'plan' }
    expect(h.requests.map((request) => request.settings)).toStrictEqual([corrected])
    expect(savedPicks()).toStrictEqual({ nodes: { fresh: corrected } })
  })

  it('picks that cannot be read leave the start on the defaults', async () => {
    savedLayout([{ id: 'fresh', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy' } }])
    // A directory where the file should be: reading it fails with something other than "missing".
    mkdirSync(settingsFile())
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const h = harness()
    await h.sessions.start(PROJECT, 'fresh')
    expect(h.requests.map((request) => request.settings)).toStrictEqual([DEFAULT_SETTINGS])
    await h.until('fresh', 'idle')
    // Saving fails the same way: the live Session keeps the pick.
    const session = h.registry.get(h.view('fresh').sessionId)
    await session.configure({ model: 'opus' })
    expect(session.settings.model).toBe('opus')
    expect(warn).toHaveBeenCalled()
  })
})

describe('the kind of a Session (worfy-product-session ticket 01)', () => {
  /** The SessionLaunch of each registry.start, in order. */
  const launches = (start: { mock: { calls: unknown[][] } }): unknown[] => start.mock.calls.map((call) => call[4])

  /** The Node every launch names, for its Masking (worfy-polish ticket 308). */
  const on = (nodeId: string) => ({ node: { projectId: PROJECT, nodeId } })

  it('New session of kind product makes a Node whose data and view carry the kind, and launches the Session with it', async () => {
    const h = harness()
    const start = vi.spyOn(h.registry, 'start')
    const created = await h.sessions.open(PROJECT, undefined, 'product')
    expect(created).toMatchObject({ kind: 'product', vendor: 'claude' })
    expect(h.node(created.nodeId).data).toStrictEqual({ origin: 'worfy', vendor: 'claude', kind: 'product' })
    expect(launches(start)).toStrictEqual([{ unattended: false, kind: 'product', ...on(created.nodeId) }])
    await h.until(created.nodeId, 'idle')
    expect(h.view(created.nodeId).kind).toBe('product')

    // The SDK session id the agent reports joins the data; the kind stays.
    h.registry.get(h.view(created.nodeId).sessionId).send('hello')
    await vi.waitFor(() => expect(h.node(created.nodeId).data).toMatchObject({ kind: 'product', sessionId: expect.any(String) as string }))
    await h.until(created.nodeId, 'idle')
  })

  it('a Node of kind product resumes after a restart with the same kind in its SessionLaunch', async () => {
    savedLayout([{ id: 'product-1', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', kind: 'product', sessionId: FINISHED } }])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: repo }] } })
    const start = vi.spyOn(h.registry, 'start')
    const started = await h.sessions.start(PROJECT, 'product-1')
    expect(started).toMatchObject({ nodeId: 'product-1', kind: 'product', sdkSessionId: FINISHED })
    expect(h.requests).toMatchObject([{ resume: FINISHED, cwd: repo }])
    expect(launches(start)).toStrictEqual([{ unattended: false, kind: 'product', ...on('product-1') }])
    await h.until('product-1', 'idle')
    h.sessions.close('product-1')

    // Resume by the Session's id lands on the same Node, with the same kind.
    await h.until('product-1', 'closed')
    const resumed = await h.sessions.resume(PROJECT, FINISHED)
    expect(resumed).toMatchObject({ nodeId: 'product-1', kind: 'product' })
    expect(launches(start)).toStrictEqual([
      { unattended: false, kind: 'product', ...on('product-1') },
      { unattended: false, kind: 'product', ...on('product-1') },
    ])
    expect(h.node('product-1').data).toStrictEqual({ origin: 'worfy', vendor: 'claude', kind: 'product', sessionId: FINISHED })
  })

  // worfy-product-session ticket 32: the live summary of a Product Session's turn.
  it('a Product Session’s narrator reads its events and its lines reach the windows as `narration` under the Session’s id; a plain Session has none', async () => {
    const made: { events: string[]; closed: boolean; emit: (lines: readonly string[], first: number) => void }[] = []
    const h = harness({
      narrator: (emit) => {
        const feed = { events: [] as string[], closed: false, emit }
        made.push(feed)
        return { event: (event) => feed.events.push(event.type), close: () => (feed.closed = true) }
      },
    })
    const plain = await h.sessions.open(PROJECT)
    await h.until(plain.nodeId, 'idle')
    expect(made).toHaveLength(0)

    const product = await h.sessions.open(PROJECT, undefined, 'product')
    await h.until(product.nodeId, 'idle')
    expect(made).toHaveLength(1)
    const sessionId = h.view(product.nodeId).sessionId
    h.registry.get(sessionId).send('hello')
    await vi.waitFor(() => expect(made[0]!.events).toContain('result'))
    expect(made[0]!.events).toEqual(expect.arrayContaining(['prompt', 'state', 'result']))

    const after = h.view(product.nodeId).sessionId
    made[0]!.emit(['Reads the roadmap'], 4)
    expect(h.broadcast.at(-1)).toStrictEqual({ sessionId: after, event: { type: 'narration', lines: ['Reads the roadmap'], first: 4 } })
    // No event of the Session's own: the narrator's lines go to the windows only.
    expect(h.broadcast.filter((each) => each.event.type === 'narration')).toHaveLength(1)

    h.sessions.close(product.nodeId)
    await h.until(product.nodeId, 'closed')
    expect(made[0]!.events.at(-1)).toBe('state')
    expect(made[0]!.closed).toBe(true)
  })

  it('a Node without a kind is created and resumed as before: no kind in its data, view or launch', async () => {
    savedLayout([{ id: 'old', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', sessionId: FINISHED } }])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: repo }] } })
    const start = vi.spyOn(h.registry, 'start')
    const resumed = await h.sessions.start(PROJECT, 'old')
    expect(resumed).not.toHaveProperty('kind')
    expect(h.node('old').data).toStrictEqual({ origin: 'worfy', sessionId: FINISHED })

    const created = await h.sessions.open(PROJECT)
    expect(created).not.toHaveProperty('kind')
    expect(h.node(created.nodeId).data).toStrictEqual({ origin: 'worfy', vendor: 'claude' })
    expect(launches(start)).toStrictEqual([
      { unattended: false, ...on('old') },
      { unattended: false, ...on(created.nodeId) },
    ])
    // The data of a Node of an older build reads as before.
    expect(worfySessionNodeDataSchema.parse({ origin: 'worfy', sessionId: FINISHED })).toStrictEqual({ origin: 'worfy', sessionId: FINISHED })
  })

  it('a kind this build does not know (a later worfy\'s) is kept in the Node, and main refuses to start it', async () => {
    savedLayout([{ id: 'later', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', kind: 'mentor', sessionId: FINISHED } }])
    const h = harness({ claude: { live: [], history: [{ sessionId: FINISHED, cwd: repo }] } })
    await expect(h.sessions.start(PROJECT, 'later')).rejects.toThrow('The Session of later cannot start: mentor is not a kind of Session this build of worfy runs')
    await expect(h.sessions.resume(PROJECT, FINISHED)).rejects.toThrow('The Session of later cannot start: mentor is not a kind of Session this build of worfy runs')
    expect(h.requests).toEqual([])
    expect(h.node('later').data).toStrictEqual({ origin: 'worfy', vendor: 'claude', kind: 'mentor', sessionId: FINISHED })
    // The renderer still reads it as worfy's own Session Node, the kind as saved.
    expect(worfySessionNodeDataSchema.parse(h.node('later').data)).toMatchObject({ kind: 'mentor' })
  })
})

// worfy-product-session ticket 02: the kind reaches the driver's request, the model is the strongest and
// cannot be changed, whatever the Node saved (Eco mode sets only the Profile's Subagent roles).
describe('the limits of a Product Session on its Node (worfy-product-session ticket 02)', () => {
  it('stays on opus at the highest effort with Eco mode on: the eco set names only Subagent roles, and a Node saved on its model is overridden', async () => {
    const eco = PLAN_PRESETS.pro?.profile
    if (eco === undefined) throw new Error('no Pro preset: no eco set')
    expect(eco['workflow.agents']).toBe('eco')
    // Eco mode writes the Profile's Subagent roles; a Product Session takes nothing from them, even a Node saved on the eco model.
    const { model, effort } = eco.agents.implementer
    savedLayout([{ id: 'product-eco', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', kind: 'product' } }])
    const h = harness()
    h.settings.write(PROJECT, 'product-eco', { model, effort, permissionMode: 'bypassPermissions' })
    await h.sessions.start(PROJECT, 'product-eco')
    await h.until('product-eco', 'idle')
    expect(model).not.toBe('opus')
    expect(h.requests).toMatchObject([{ kind: 'product', settings: { model: 'opus', effort: 'max' } }])
  })

  it('reaches Claude Code with kind product, on opus at the highest effort, over the picks the Node saved', async () => {
    savedLayout([{ id: 'product-1', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', kind: 'product' } }])
    const h = harness()
    h.settings.write(PROJECT, 'product-1', { model: 'sonnet', effort: 'low', permissionMode: 'default' })
    await h.sessions.start(PROJECT, 'product-1')
    await h.until('product-1', 'idle')
    expect(h.requests).toMatchObject([{ kind: 'product', settings: { model: 'opus', effort: 'max', permissionMode: 'default' } }])
    // The corrected picks are what the Node keeps from now on.
    await vi.waitFor(() => expect(h.settings.read(PROJECT, 'product-1')).toStrictEqual({ model: 'opus', effort: 'max', permissionMode: 'default' }))
  })

  it('refuses a change of model with a reason and keeps opus; another setting changes as before', async () => {
    const h = harness()
    const created = await h.sessions.open(PROJECT, undefined, 'product')
    await h.until(created.nodeId, 'idle')
    const session = h.registry.get(h.view(created.nodeId).sessionId)
    await expect(session.configure({ model: 'sonnet' })).rejects.toThrow(PRODUCT_MODEL_MESSAGE)
    await expect(session.configure({ model: null })).rejects.toThrow(PRODUCT_MODEL_MESSAGE)
    expect(session.settings.model).toBe('opus')
    await session.configure({ permissionMode: 'plan' })
    expect(session.settings).toMatchObject({ model: 'opus', permissionMode: 'plan' })
  })

  it('a plain Session has no kind in its request and keeps the model it saved', async () => {
    savedLayout([{ id: 'plain', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude' } }])
    const h = harness()
    h.settings.write(PROJECT, 'plain', { model: 'sonnet', effort: 'low', permissionMode: 'default' })
    await h.sessions.start(PROJECT, 'plain')
    await h.until('plain', 'idle')
    expect(h.requests).toHaveLength(1)
    expect(h.requests[0]).not.toHaveProperty('kind')
    expect(h.requests[0]?.settings).toStrictEqual({ model: 'sonnet', effort: 'low', permissionMode: 'default' })
    await h.registry.get(h.view('plain').sessionId).configure({ model: 'opus' })
  })
})

describe('Close', () => {
  it('is refused during a turn and allowed after Interrupt; the Node stays and shows the Session closed', async () => {
    const h = harness({ script: 'interrupt' })
    const created = h.sessions.create(PROJECT)
    await h.until(created.nodeId, 'idle')
    const session = h.registry.get(h.view(created.nodeId).sessionId)
    session.send('count')
    await h.until(created.nodeId, 'busy')
    expect(() => h.sessions.close(created.nodeId)).toThrow(/Interrupt/)
    expect(session.state).toBe('busy')
    await session.interrupt()
    await h.until(created.nodeId, 'idle')
    h.sessions.close(created.nodeId)
    expect(h.view(created.nodeId).state).toBe('closed')
    expect(h.nodes().map((each) => each.id)).toContain(created.nodeId)
    expect(() => h.sessions.close(created.nodeId)).toThrow(/No live Session/)
  })

  it('agent.close refuses a busy Session too, and closes an idle one', async () => {
    const h = harness({ script: 'interrupt' })
    const { agentHandlers } = await import('../../src/main/ipc/agent')
    const handlers = new Map(agentHandlers(() => h.registry).map((handler) => [handler.channel.name, handler]))
    const close = handlers.get('agent.close')
    if (!close) throw new Error('agent.close has no handler')
    const created = h.sessions.create(PROJECT)
    await h.until(created.nodeId, 'idle')
    const session = h.registry.get(h.view(created.nodeId).sessionId)
    session.send('count')
    await h.until(created.nodeId, 'busy')
    expect(() => close.handle({ sessionId: session.id }, { event: {} as IpcMainInvokeEvent })).toThrow(/Interrupt/)
    await session.interrupt()
    await h.until(created.nodeId, 'idle')
    await close.handle({ sessionId: session.id }, { event: {} as IpcMainInvokeEvent })
    expect(session.state).toBe('closed')
  })
})

describe('New Orchestrator Session', () => {
  it('closes the current Session, forgets its id and cost, and makes a new Session the Orchestrator; refused during a turn', async () => {
    const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
    const requests: QueryRequest[] = []
    const fake = fakeQueryFactory({ scriptsDir, script: 'turn' })
    const registry = new SessionRegistry((request) => {
      requests.push(request)
      return fake(request)
    })
    registries.push(registry)
    const orchestrators = new Orchestrators({
      layout,
      projectPath: () => repo,
      registry,
      settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
      transcript: () => Promise.resolve({ model: null, statusBlock: null }),
      broadcast: () => undefined,
      publish: () => undefined,
    })
    const opened = await orchestrators.open(PROJECT)
    const data = () => layout.get(PROJECT).layout.nodes.find((node) => node.id === opened.nodeId)?.data
    const state = () => orchestrators.view(opened.nodeId)?.state
    await vi.waitFor(() => expect(state()).toBe('idle'))
    const first = registry.get(orchestrators.view(opened.nodeId)?.sessionId ?? '')
    first.send('hello')
    await vi.waitFor(() => expect(data()?.sessionId).toEqual(expect.any(String)))
    await vi.waitFor(() => expect(state()).toBe('idle'))
    const oldId = data()?.sessionId
    expect(data()?.costUsd).toBeGreaterThan(0)

    const next = await orchestrators.newConversation(PROJECT)
    expect(first.state).toBe('closed')
    expect(next.nodeId).toBe(opened.nodeId)
    expect(next.costUsd).toBe(0)
    expect(data()).toStrictEqual({ sessionId: null, costUsd: 0, reportedUsd: 0 })
    expect(requests.at(-1)).toMatchObject({ resume: undefined, cwd: repo })
    await vi.waitFor(() => expect(state()).toBe('idle'))
    registry.get(orchestrators.view(opened.nodeId)?.sessionId ?? '').send('again')
    await vi.waitFor(() => expect(data()?.sessionId).toEqual(expect.any(String)))
    expect(data()?.sessionId).not.toBe(oldId)
    await vi.waitFor(() => expect(state()).toBe('idle'))

    // During a turn: refused, nothing changes.
    const busyRegistry = new SessionRegistry(fakeQueryFactory({ scriptsDir, script: 'interrupt' }))
    registries.push(busyRegistry)
    const busy = new Orchestrators({
      layout,
      projectPath: () => repo,
      registry: busyRegistry,
      settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
      transcript: () => Promise.resolve({ model: null, statusBlock: null }),
      broadcast: () => undefined,
      publish: () => undefined,
    })
    const other = 'other-0000000e'
    mkdirSync(join(scratch, 'data', other), { recursive: true })
    const view = await busy.open(other)
    await vi.waitFor(() => expect(busy.view(view.nodeId)?.state).toBe('idle'))
    busyRegistry.get(busy.view(view.nodeId)?.sessionId ?? '').send('count')
    await vi.waitFor(() => expect(busy.view(view.nodeId)?.state).toBe('busy'))
    await expect(busy.newConversation(other)).rejects.toThrow(/Interrupt/)
    expect(busy.view(view.nodeId)?.state).toBe('busy')
  })
})

describe('sessions.* channels', () => {
  const view: SessionNodeView = {
    projectId: PROJECT,
    nodeId: 'node-1',
    vendor: 'claude',
    sessionId: 'pending-1',
    sdkSessionId: null,
    state: 'idle',
    error: null,
    cwd: '/repo',
    model: null,
    version: 2,
  }

  async function channels(answers: { view?: unknown; verdicts?: unknown } = {}) {
    const { sessionsHandlers } = await import('../../src/main/ipc/sessions')
    const { registerIpc } = await import('../../src/main/ipc/index')
    const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    const answer = answers.view ?? { ...view, internal: 'leak' }
    const spies = {
      open: vi.fn(() => Promise.resolve(answer)),
      start: vi.fn(() => Promise.resolve(answer)),
      resume: vi.fn(() => Promise.resolve(answer)),
      resumable: vi.fn(() => Promise.resolve(answers.verdicts ?? { [FINISHED]: { resumable: true, cwd: '/repo', extra: 1 } })),
      list: vi.fn(() => [answer]),
      close: vi.fn(() => []),
    }
    await registerIpc(
      { handle: (name, listener) => handlers.set(name, listener) },
      { modules: { './sessions.ts': () => Promise.resolve(sessionsHandlers(() => spies as unknown as NodeSessions)) }, isTrustedSender: (url) => url === APP_URL },
    )
    const call = async <T,>(channel: string, input: unknown) => {
      const listener = handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)
      if (!listener) throw new Error(`${channel} is not registered`)
      return (await listener({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<T>
    }
    return { call, spies }
  }

  it.each([
    ['sessions.new', { projectId: 7 }, 'open'],
    ['sessions.new', { projectId: PROJECT, vendor: '' }, 'open'],
    ['sessions.new', { projectId: PROJECT, kind: 'mentor' }, 'open'],
    ['sessions.start', { projectId: PROJECT, nodeId: '' }, 'start'],
    ['sessions.resume', { projectId: PROJECT, sessionId: '../../etc/passwd' }, 'resume'],
    ['sessions.resume', { projectId: PROJECT, sessionId: 42 }, 'resume'],
    ['sessions.resumable', { projectId: PROJECT, sessionIds: ['ok', 'not/ok'] }, 'resumable'],
    ['sessions.resumable', { projectId: PROJECT, sessionIds: 'one' }, 'resumable'],
    ['sessions.views', {}, 'list'],
    ['sessions.close', { nodeId: null }, 'close'],
    ['sessions.close', { nodeId: 'node-1', endTasks: -1 }, 'close'],
    ['sessions.close', { nodeId: 'node-1', endTasks: true }, 'close'],
  ] as const)('%s rejects %j before the handler runs', async (channel, input, spy) => {
    const { call, spies } = await channels()
    const result = await call(channel, input)
    expect(!result.ok && result.error).toMatch(new RegExp(`${channel.replace('.', '\\.')}: invalid input`))
    expect(spies[spy]).not.toHaveBeenCalled()
  })

  it('passes only the declared input and answers only the declared keys', async () => {
    const { call, spies } = await channels()
    expect(await call('sessions.new', { projectId: PROJECT, admin: true })).toStrictEqual({ ok: true, value: view })
    expect(spies.open).toHaveBeenCalledWith(PROJECT, undefined, undefined)
    expect(await call('sessions.new', { projectId: PROJECT, vendor: 'codex' })).toStrictEqual({ ok: true, value: view })
    expect(spies.open).toHaveBeenLastCalledWith(PROJECT, 'codex', undefined)
    // The kind of a Product Session reaches NodeSessions.open (worfy-product-session ticket 01).
    expect(await call('sessions.new', { projectId: PROJECT, kind: 'product' })).toStrictEqual({ ok: true, value: view })
    expect(spies.open).toHaveBeenLastCalledWith(PROJECT, undefined, 'product')
    expect(await call('sessions.start', { projectId: PROJECT, nodeId: 'node-1', resume: 'x' })).toStrictEqual({ ok: true, value: view })
    expect(spies.start).toHaveBeenCalledWith(PROJECT, 'node-1')
    expect(await call('sessions.resume', { projectId: PROJECT, sessionId: FINISHED, cwd: '/elsewhere' })).toStrictEqual({ ok: true, value: view })
    expect(spies.resume).toHaveBeenCalledWith(PROJECT, FINISHED)
    expect(await call('sessions.resumable', { projectId: PROJECT, sessionIds: [FINISHED] })).toStrictEqual({
      ok: true,
      value: { verdicts: { [FINISHED]: { resumable: true, cwd: '/repo' } } },
    })
    expect(await call('sessions.views', { projectId: PROJECT })).toStrictEqual({ ok: true, value: { views: [view] } })
    expect(await call('sessions.close', { nodeId: 'node-1', force: true })).toStrictEqual({ ok: true, value: { messages: [] } })
    expect(spies.close).toHaveBeenCalledWith('node-1', undefined, undefined)
    // How many background tasks the person agreed to end (worfy-polish ticket 539).
    expect(await call('sessions.close', { nodeId: 'node-1', endTasks: 2 })).toStrictEqual({ ok: true, value: { messages: [] } })
    expect(spies.close).toHaveBeenLastCalledWith('node-1', 2, undefined)
  })

  it('answers the kind of a Product Session\'s view, and how many background tasks live', async () => {
    const product = { ...view, kind: 'product', backgroundTasks: 1 }
    const { call } = await channels({ view: product })
    expect(await call('sessions.new', { projectId: PROJECT, kind: 'product' })).toStrictEqual({ ok: true, value: product })
    expect(await call('sessions.views', { projectId: PROJECT })).toStrictEqual({ ok: true, value: { views: [product] } })
  })

  it('refuses an answer outside the contract', async () => {
    const { call } = await channels({ view: { ...view, state: 'sleeping' }, verdicts: { [FINISHED]: { resumable: false, reason: 'tired', label: 'x' } } })
    expect((await call('sessions.new', { projectId: PROJECT })).ok).toBe(false)
    expect((await call('sessions.resumable', { projectId: PROJECT, sessionIds: [FINISHED] })).ok).toBe(false)
  })
})
