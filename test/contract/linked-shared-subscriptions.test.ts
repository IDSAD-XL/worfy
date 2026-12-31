// Two windows of one Machine on the same Project of a Linked machine (worfy-windows ticket 64). The
// windows of Machine A that show Projects of Linked machine B all call B over one connection, and B
// serves that connection with one `project` client (src/main/link/ipc-adapter.ts, LinkPeer). B keys
// the subscriptions of `claudeHome.sessions`, `workflow.open` and `pipeline.get` by client and root,
// and those of `docs.open` by client and Project id (worfy-windows ticket 69), so the close of one
// window ended the subscription of every window of A: the other window got no `claudeHome.changed`,
// `workflow.changed`, `pipeline.changed` or `docs.changed` any more. So are the subscriptions of the push scheduler
// (src/main/push/scheduler.ts), by client and input.
//
// End to end over a real link connection (test/contract/link-bench.ts): the windows call
// `linked.invoke` on A's main (src/main/ipc/linked.ts), A's RemoteCalls passes the call to B, B's
// real handlers answer over stand-in hubs, and what B sends comes back to A's windows as
// `linked.event`. The hubs and the Claude home watcher are stand-ins the test drives by hand: no
// watcher of files, no git.
import { EventEmitter } from 'node:events'
import { mkdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import type { HandlerModule, ModuleLoader } from '../../src/main/ipc/index'
import { IPC_CHANNEL_PREFIX, type InvokeChannel, type IpcResult } from '../../src/shared/ipc/channels'
import { LinkBench, type BenchMachine } from './link-bench'
import { NO_MASKING } from '../no-masking'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const env = await vi.hoisted(async () => {
  // Before any module of main is imported: the workflow hub takes the Claude home at import.
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const real = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worfy-64-')))
  // On Windows the folder is written in upper case, which names the same folder there: the native
  // real path B's handlers watch (WATCHED below) then spells it apart on every machine, not only
  // where %TEMP% has an 8.3 short name, so the reduction of the two spellings to one is checked.
  const scratch = process.platform === 'win32' ? real.toUpperCase() : real
  process.env.WORFY_DATA_DIR = path.join(scratch, 'data')
  process.env.WORFY_CLAUDE_HOME = path.join(scratch, 'claude-home')
  return { scratch }
})

/** The windows of Machine A: linked.ts sends each of them the events of a Linked machine. */
const screens = vi.hoisted(() => ({ windows: [] as { isDestroyed(): boolean; webContents: unknown }[] }))

vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/' },
  BrowserWindow: { getAllWindows: () => screens.windows, fromWebContents: () => null },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

/** B's Project, by id: what B's `docs` handlers (src/main/ipc/docs.ts) find in its Project list. */
const project = vi.hoisted(() => ({ id: 'beta-project', path: '' }))
vi.mock('../../src/main/projects/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/projects/store')>()),
  projectStore: () => ({
    get: (id: string) => {
      if (id !== project.id) throw new Error(`no Project ${id}`)
      return { id, path: project.path }
    },
    active: () => undefined,
    list: () => [],
    onChange: () => () => undefined,
  }),
}))

/**
 * B's docs hub (src/main/docs/watch.ts): a stand-in that keys a Project by its id, as the real one
 * does, and watches no files. Each subscriber is kept by id, open until closed.
 */
const docs = vi.hoisted(() => ({ subscribers: new Map<string, Map<number | string, { id: number | string; send(state: unknown): void }>>() }))
vi.mock('../../src/main/docs/watch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/docs/watch')>()),
  DocsHub: class {
    async open(projectId: string, _root: string, subscriber: { id: number | string; send(state: unknown): void }) {
      docs.subscribers.set(projectId, (docs.subscribers.get(projectId) ?? new Map()).set(subscriber.id, subscriber))
      return { projectId, handoff: null, adrs: [] }
    }
    async close(projectId: string, id: number | string) {
      return docs.subscribers.get(projectId)?.delete(id) ?? false
    }
    async drop(id: number | string) {
      for (const each of docs.subscribers.values()) each.delete(id)
    }
    async closeAll() {
      docs.subscribers.clear()
    }
  },
}))

/** A's RemoteCalls: over the bench service of A, made fresh for each test. */
const app = vi.hoisted(() => ({ calls: undefined as unknown }))
vi.mock('../../src/main/link/remote-calls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/link/remote-calls')>()),
  appRemoteCalls: () => app.calls,
}))

const { addClient } = await import('../../src/main/broadcast')
const { bindingsHandlers } = await import('../../src/main/ipc/bindings')
const { checksHandlers } = await import('../../src/main/ipc/checks')
const { claudeHomeHandlers, ClaudeHomeSubscriptions } = await import('../../src/main/ipc/claude-home')
const { epicHandlers } = await import('../../src/main/ipc/epic')
const { registerIpc } = await import('../../src/main/ipc/index')
const { SUBSCRIBING } = await import('../../src/main/ipc/linked')
const { pipelineHandlers } = await import('../../src/main/ipc/pipeline')
const { resultsHandlers } = await import('../../src/main/ipc/results')
const { runsHandlers } = await import('../../src/main/ipc/runs')
const { ticketPathHandlers } = await import('../../src/main/ipc/ticket-path')
const { workTrackHandlers } = await import('../../src/main/ipc/work-track')
const { workflowHandlers } = await import('../../src/main/ipc/workflow')
const { LinkConnection } = await import('../../src/main/link/connection')
const { RemoteCalls } = await import('../../src/main/link/remote-calls')
const { appPush } = await import('../../src/main/push/scheduler')
const { CHECKS_TOPIC, LIVE_TOPIC, transcriptTopics } = await import('../../src/main/push/transcripts')

/** B's Project. */
const PROJECT = join(env.scratch, 'project')
mkdirSync(PROJECT, { recursive: true })
project.path = PROJECT
const projects = () => [{ path: PROJECT }]

// ---- B's side: the real handlers over stand-ins -----------------------------------------------

/** The Claude home watchers B opened, each with its change callback, open until closed. */
const homeWatchers: { onChange: (change: { sessions: boolean; transcripts: string[] }) => void; open: boolean }[] = []
/** The live Sessions of B's Project. */
const live = { sessions: [] as { pid: number; sessionId: string; cwd: string; status: 'idle' | 'busy' }[], error: null as string | null }
const registry = {
  watch: async (_root: unknown, onChange: (change: { sessions: boolean; transcripts: string[] }) => void) => {
    const watcher = { onChange, open: true }
    homeWatchers.push(watcher)
    return {
      ready: Promise.resolve(),
      close: async () => {
        watcher.open = false
      },
    }
  },
  sessions: async () => ({ live: [], history: [] }),
  transcriptPath: async () => null,
  worktrees: async () => [],
  live: async () => {
    if (live.error !== null) throw new Error(live.error)
    return live.sessions
  },
} as unknown as ClaudeHomeRegistry
const claudeHomeSubscriptions = new ClaudeHomeSubscriptions(registry, new Set())
/** What B's stand-in readers answer, by a number: a Session's branch, a Subagent of it, a PR. */
const counted = { now: 0 }
const codexTree = {
  tree: async (_root: string, sessionId: string) => sessionId !== 's-counted' ? null : [{ id: `t-${counted.now}`, agentId: null, toolUseId: null, parentAgentId: null, name: 't', subagentType: null, model: null, description: null, status: 'done' as const, background: false, startedAt: null, durationMs: null, summary: null, verdict: null, depth: 1, transcript: false, children: [] }],
}
const codexSignals = { session: async () => ({ claim: null, cwd: null, gitBranch: `b-${counted.now}`, skill: null, task: null }) }
const checksModule = checksHandlers(
  {
    gate: { read: async () => [] } as never,
    prs: { read: async () => ({ pulls: [], gh: { available: true, error: null, intervalMs: 60_000 + counted.now } }) } as never,
    worktrees: async () => [],
    insideTemp: () => false,
  },
  projects,
  { layout: async () => ({ mode: 'full', repos: [] }) as never, model: async () => null },
)

interface Subscriber {
  readonly id: number | string
  send(payload: unknown): void
}

/**
 * The root B's handlers give the hub for a Linked machine's call: the native real path that
 * insideProjects (src/main/link/caller.ts) answers. On Windows it spells PROJECT apart:
 * PROJECT is written in upper case (above), and fs.realpathSync keeps an 8.3 short name of %TEMP%
 * (`C:\Users\RUNNER~1\…` on a GitHub runner); the native one gives the long names and the disk's case.
 */
const WATCHED = resolve(realpathSync.native(PROJECT))

/** A hub that keys a Project by path.resolve, as the real ones do (src/main/workflow/watch.ts, stages.ts). */
function standInHub(first: (root: string) => unknown) {
  const subscribers = new Map<string, Map<number | string, Subscriber>>()
  return {
    hub: {
      open: async (asked: string, subscriber: Subscriber) => {
        const key = resolve(asked)
        subscribers.set(key, (subscribers.get(key) ?? new Map()).set(subscriber.id, subscriber))
        return first(key)
      },
      close: async (asked: string, id: number | string) => subscribers.get(resolve(asked))?.delete(id) ?? false,
      drop: async (id: number | string) => {
        for (const each of subscribers.values()) each.delete(id)
      },
    },
    /** How many subscribers the Project has, under the root B's handlers watch. */
    subscribed: () => subscribers.get(WATCHED)?.size ?? 0,
    /** Sends every subscriber of the Project what `make` builds of its root. */
    change(make: (root: string) => unknown): void {
      for (const subscriber of subscribers.get(WATCHED)?.values() ?? []) subscriber.send(make(WATCHED))
    },
  }
}

const workflow = standInHub((root) => ({ root, epics: [], tickets: [], error: null, branchErrors: [] }))
const pipeline = standInHub((root) => ({ root, pipeline: [], tickets: [], error: null }))

/** What B's stand-in services of the Ticket paths, Results, Runs, Work track and Epic overviews hold, by what was asked: the clients subscribed. */
const held = new Map<string, Set<number | string>>()
const hold = (what: string, id: number | string): void => void held.set(what, (held.get(what) ?? new Set()).add(id))
const letGo = (what: string, id: number | string): boolean => {
  const gone = held.get(what)?.delete(id) ?? false
  if (held.get(what)?.size === 0) held.delete(what)
  return gone
}
const dropAll = (id: number | string): void => {
  for (const what of [...held.keys()]) letGo(what, id)
}

const RUN = '2026-10-17T22-29-32-707Z-58e783'
const runView = (projectId: string, run: string) => ({
  projectId,
  run,
  epic: 'e',
  timeline: { runId: run, live: true, now: 2, spans: [], blocks: [], orchestratorMarks: [] },
  summary: { topStages: [], waits: [], work: [], workNote: 'summed; parallel', runDuration: 0 },
  github: { state: 'no-answer', at: 1, reason: 'gh failed' },
  repoUrl: null,
  profileReason: null,
  skippedLines: 0,
  error: null,
})
const workTrackView = (projectId: string, period: unknown) => ({
  projectId,
  period,
  now: '2026-12-25T10:00:00.000Z',
  facts: [],
  sessions: [],
  gaps: [],
  summary: { workMs: 0, byEpic: [], prsMerged: 0, runs: 0, gaps: [], gapCount: 0, days: [] },
  loading: [],
})
const ticketPaths = {
  subscribe: () => () => undefined,
  watch: (projectId: string) => {
    hold(`paths of ${projectId}`, 'reader')
    return () => void letGo(`paths of ${projectId}`, 'reader')
  },
}
const results = {
  subscribe: async (projectId: string, id: number | string) => {
    hold(`results of ${projectId}`, id)
    return []
  },
  unsubscribe: (projectId: string, id: number | string) => letGo(`results of ${projectId}`, id),
  drop: dropAll,
}
const runs = {
  open: async (projectId: string, run: string, subscriber: Subscriber) => {
    hold(`run ${run} of ${projectId}`, subscriber.id)
    return runView(projectId, run)
  },
  close: (projectId: string, run: string, id: number | string) => letGo(`run ${run} of ${projectId}`, id),
  drop: dropAll,
}
/** One period of a Project for a client, as the real service follows. */
const workTrack = {
  watch: async (projectId: string, period: unknown, subscriber: Subscriber) => {
    hold(`work track of ${projectId}`, subscriber.id)
    return { view: workTrackView(projectId, period), live: true }
  },
  unwatch: (projectId: string, id: number | string) => letGo(`work track of ${projectId}`, id),
  drop: dropAll,
}
const epics = {
  watch: async (_root: string, projectId: string, epic: string, subscriber: Subscriber) => {
    hold(`epic ${epic} of ${projectId}`, subscriber.id)
    return true
  },
  unwatch: async (projectId: string, epic: string, id: number | string) => letGo(`epic ${epic} of ${projectId}`, id),
  drop: async (id: number | string) => dropAll(id),
}

const asLoader =
  (module: HandlerModule): ModuleLoader =>
  async () =>
    module
const modules: Record<string, ModuleLoader> = {
  './link.ts': () => import('../../src/main/ipc/link').then((module) => module.default),
  './claude-home.ts': asLoader(claudeHomeHandlers(registry, claudeHomeSubscriptions, undefined, projects, undefined, undefined, undefined, codexTree as never)),
  './bindings.ts': asLoader(bindingsHandlers(() => ({}) as never, () => registry, undefined, projects, () => [codexSignals as never])),
  './checks.ts': asLoader(checksModule),
  './workflow.ts': asLoader(workflowHandlers({ hub: workflow.hub as never, projects })),
  './pipeline.ts': asLoader(pipelineHandlers({ hub: pipeline.hub as never, projects })),
  './docs.ts': () => import('../../src/main/ipc/docs').then((module) => module.default),
  './ticket-path.ts': asLoader(ticketPathHandlers(async () => ticketPaths as never)),
  './results.ts': asLoader(resultsHandlers(() => results as never)),
  './runs.ts': asLoader(runsHandlers(async () => runs as never, () => [], () => NO_MASKING)),
  './work-track.ts': asLoader(workTrackHandlers(async () => workTrack as never, () => [], () => NO_MASKING)),
  './epic.ts': asLoader(epicHandlers({} as never, epics as never)),
}

// ---- A's side: the `linked` handlers and two windows -------------------------------------------

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown
const linkedHandlers = new Map<string, Listener>()
await registerIpc(
  { handle: (channel, listener) => linkedHandlers.set(channel, listener as Listener) },
  { modules: { './linked.ts': () => import('../../src/main/ipc/linked').then((module) => module.default) }, isTrustedSender: () => true },
)

/** A window's webContents: what linked.ts sends it is kept by channel. */
class Window extends EventEmitter {
  readonly sent: { channel: string; payload: unknown }[] = []
  constructor(readonly id: number) {
    super()
  }
  send(channel: string, payload: unknown): void {
    this.sent.push({ channel: channel.slice(IPC_CHANNEL_PREFIX.length), payload })
  }
  /** Set when the window is destroyed. */
  gone = false
  isDestroyed(): boolean {
    return this.gone
  }
  /** The `channel` events of the Linked machine this window heard. */
  heard(channel: string): unknown[] {
    return this.sent
      .filter((entry) => entry.channel === 'linked.event' && (entry.payload as { channel: string }).channel === channel)
      .map((entry) => (entry.payload as { payload: unknown }).payload)
  }
}

let bench: LinkBench | undefined
let a: BenchMachine
let b: BenchMachine
let bId: string
let first: Window
let second: Window

/** `window` calls `channel` on B, as a window that shows B's Project does (src/renderer/ipc.ts). */
async function windowCall(window: Window, channel: string, input: unknown): Promise<IpcResult<unknown>> {
  const listener = linkedHandlers.get(`${IPC_CHANNEL_PREFIX}linked.invoke`)
  if (!listener) throw new Error('no handler for linked.invoke')
  const result = (await listener({ senderFrame: { url: 'file:///index.html' }, sender: window } as unknown as IpcMainInvokeEvent, { machine: bId, channel, input })) as IpcResult<IpcResult<unknown>>
  if (!result.ok) throw new Error(result.error)
  return result.value
}

/** Polls until `done` holds or five seconds pass. */
async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + ms(5000)
  while (!done() && Date.now() < deadline) await new Promise((wait) => setTimeout(wait, 20))
}

/** Waits for the frames in flight over the connection: a ping there and back. */
async function settle(): Promise<void> {
  expect(await a.service.call(bId, 'link.ping', undefined)).toMatchObject({ ok: true })
}

beforeEach(async () => {
  bench = new LinkBench({ ipcModules: modules, addClient })
  a = await bench.machine('alpha')
  b = await bench.machine('beta')
  await bench.link(a, b)
  bId = b.service.machine.id
  b.service.settings.set({ projectsAccess: true, machines: { [a.service.machine.id]: 'read' } })
  app.calls = new RemoteCalls(a.service, { warn: () => undefined })
  await a.service.connect(bId)
  homeWatchers.length = 0
  live.sessions = []
  live.error = null
  first = new Window(1)
  second = new Window(2)
  screens.windows = [first, second].map((window) => ({ isDestroyed: () => false, webContents: window }))
})

afterEach(async () => {
  vi.restoreAllMocks()
  const current = bench
  bench = undefined
  screens.windows = []
  await current?.close()
  await claudeHomeSubscriptions.closeAll()
  docs.subscribers.clear()
  held.clear()
})

afterAll(() => {
  removeTestTree(env.scratch)
})

/** Both windows have heard `channel` `times` times after `change`: B's events reach every window of A. */
async function bothHear(channel: string, change: () => void, times: number): Promise<void> {
  change()
  await until(() => first.heard(channel).length >= times && second.heard(channel).length >= times)
  expect([first.heard(channel).length, second.heard(channel).length]).toEqual([times, times])
}

describe('two windows of A on one Project of B', () => {
  it('claudeHome: one window closes, the other still gets claudeHome.changed; the last close ends the watcher', async () => {
    expect(await windowCall(first, 'claudeHome.sessions', { projectRoot: PROJECT })).toMatchObject({ ok: true })
    expect(await windowCall(second, 'claudeHome.sessions', { projectRoot: PROJECT })).toMatchObject({ ok: true })
    // Both windows share one client on B, so B opened one watcher, and its events reach both.
    expect(homeWatchers).toHaveLength(1)
    const fire = () => homeWatchers.filter((watcher) => watcher.open).forEach((watcher) => watcher.onChange({ sessions: true, transcripts: [] }))
    await bothHear('claudeHome.changed', fire, 1)

    expect(await windowCall(first, 'claudeHome.close', { projectRoot: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(homeWatchers.filter((watcher) => watcher.open)).toHaveLength(1)
    await bothHear('claudeHome.changed', fire, 2)
    expect(second.heard('claudeHome.changed').at(-1)).toEqual({ projectRoot: PROJECT, sessions: true, transcripts: [] })

    // The last window's close ends the watcher on B.
    expect(await windowCall(second, 'claudeHome.close', { projectRoot: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(homeWatchers.filter((watcher) => watcher.open)).toEqual([])
  })

  it('workflow: one window closes, the other still gets workflow.changed; the last close lets go on B', async () => {
    const fire = () => workflow.change((root) => ({ root, epics: [], tickets: [], removedEpics: [], removedTickets: [], error: null, branchErrors: [] }))
    expect(await windowCall(first, 'workflow.open', { root: PROJECT })).toMatchObject({ ok: true })
    expect(await windowCall(second, 'workflow.open', { root: PROJECT })).toMatchObject({ ok: true })
    await bothHear('workflow.changed', fire, 1)

    expect(await windowCall(first, 'workflow.close', { root: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    await bothHear('workflow.changed', fire, 2)

    expect(await windowCall(second, 'workflow.close', { root: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(workflow.subscribed()).toBe(0)
  })

  it('pipeline: one window closes, the other still gets pipeline.changed; the last close lets go on B', async () => {
    const fire = () => pipeline.change((root) => ({ root, pipeline: [], tickets: [], error: 'changed' }))
    expect(await windowCall(first, 'pipeline.get', { root: PROJECT })).toMatchObject({ ok: true })
    expect(await windowCall(second, 'pipeline.get', { root: PROJECT })).toMatchObject({ ok: true })
    await bothHear('pipeline.changed', fire, 1)

    expect(await windowCall(first, 'pipeline.close', { root: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    await bothHear('pipeline.changed', fire, 2)

    expect(await windowCall(second, 'pipeline.close', { root: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(pipeline.subscribed()).toBe(0)
  })

  it('docs: one window closes, the other still gets docs.changed; the last close lets go on B', async () => {
    let version = 0
    const subscribed = () => docs.subscribers.get(project.id)?.size ?? 0
    const fire = () => {
      version += 1
      for (const subscriber of docs.subscribers.get(project.id)?.values() ?? []) subscriber.send({ projectId: project.id, handoff: { path: 'HANDOFF.md', version: `v${String(version)}` }, adrs: [] })
    }
    expect(await windowCall(first, 'docs.open', { projectId: project.id })).toEqual({ ok: true, value: { projectId: project.id, handoff: null, adrs: [] } })
    expect(await windowCall(second, 'docs.open', { projectId: project.id })).toMatchObject({ ok: true })
    // Both windows share one client on B, so B has one subscriber, and its events reach both.
    expect(subscribed()).toBe(1)
    await bothHear('docs.changed', fire, 1)

    expect(await windowCall(first, 'docs.close', { projectId: project.id })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(subscribed()).toBe(1)
    await bothHear('docs.changed', fire, 2)
    expect(second.heard('docs.changed').at(-1)).toEqual({ projectId: project.id, handoff: { path: 'HANDOFF.md', version: 'v2' }, adrs: [] })

    // The last window's close ends the subscription on B.
    expect(await windowCall(second, 'docs.close', { projectId: project.id })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(subscribed()).toBe(0)
  })

  it('a push: one window closes or goes, the other still gets it; the last to leave ends it on B', async () => {
    const before = appPush.size
    const input = { projectRoot: PROJECT }
    const fire = (sessionId: string) => () => {
      // This process runs: the check of the live Sessions' processes finds nothing gone.
      live.sessions = [{ pid: process.pid, sessionId, cwd: PROJECT, status: 'idle' }]
      appPush.touch(LIVE_TOPIC)
    }
    const opened = { ok: true, value: { version: expect.any(Number), result: { ok: true, value: { live: [] } } } }
    expect(await windowCall(first, 'claudeHome.watchLive', input)).toEqual(opened)
    expect(await windowCall(second, 'claudeHome.watchLive', input)).toEqual(opened)
    expect(appPush.size).toBe(before + 1)
    await bothHear('claudeHome.livePushed', fire('one'), 1)
    expect(first.heard('claudeHome.livePushed').at(-1)).toMatchObject({ projectRoot: PROJECT, result: { ok: true, value: { live: [{ sessionId: 'one' }] } } })

    expect(await windowCall(first, 'claudeHome.unwatchLive', input)).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(appPush.size).toBe(before + 1)
    await bothHear('claudeHome.livePushed', fire('two'), 2)

    // The first one again, with what there is now; then both go without a close.
    expect(await windowCall(first, 'claudeHome.watchLive', input)).toMatchObject({ ok: true, value: { result: { value: { live: [{ sessionId: 'two' }] } } } })
    first.emit('destroyed')
    await settle()
    expect(appPush.size).toBe(before + 1)
    await bothHear('claudeHome.livePushed', fire('three'), 3)
    second.emit('did-navigate')
    await until(() => appPush.size === before)
    expect(appPush.size).toBe(before)
  })

  it.each([
    { open: 'claudeHome.watchLive', close: 'claudeHome.unwatchLive', event: 'claudeHome.livePushed', topic: LIVE_TOPIC, input: { projectRoot: PROJECT } },
    { open: 'claudeHome.watchSubagents', close: 'claudeHome.unwatchSubagents', event: 'claudeHome.subagentsPushed', topic: transcriptTopics('s-counted')[1]!, input: { projectRoot: PROJECT, sessionId: 's-counted' } },
    { open: 'bindings.watchSignals', close: 'bindings.unwatchSignals', event: 'bindings.signalsPushed', topic: transcriptTopics('s-counted')[1]!, input: { projectRoot: PROJECT, sessionId: 's-counted' } },
    { open: 'checks.watch', close: 'checks.unwatch', event: 'checks.pushed', topic: CHECKS_TOPIC, input: { root: PROJECT, branches: [] } },
  ])('$open: one window closes, the other still gets the push; the last close ends it on B', async ({ open, close, event, topic, input }) => {
    const before = appPush.size
    const fire = () => {
      counted.now += 1
      live.sessions = [{ pid: process.pid, sessionId: `n-${counted.now}`, cwd: PROJECT, status: 'idle' }]
      appPush.touch(topic)
    }
    expect(await windowCall(first, open, input)).toMatchObject({ ok: true, value: { result: { ok: true } } })
    expect(await windowCall(second, open, input)).toMatchObject({ ok: true, value: { result: { ok: true } } })
    expect(appPush.size).toBe(before + 1)
    await bothHear(event, fire, 1)
    expect(await windowCall(first, close, input)).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(appPush.size).toBe(before + 1)
    await bothHear(event, fire, 2)
    // A window that let go already lets nobody else go.
    expect(await windowCall(first, close, input)).toEqual({ ok: true, value: { closed: false } })
    expect(appPush.size).toBe(before + 1)
    expect(await windowCall(second, close, input)).toEqual({ ok: true, value: { closed: true } })
    await until(() => appPush.size === before)
    expect(appPush.size).toBe(before)
  })

  it.each([
    { then: 'stays', error: null },
    { then: 'closes', error: null },
    { then: 'hears of a failure', error: 'cannot read' },
  ])('a slow link: the second window opens a key whose update waits, and $then; the first ends on the latest', async ({ then, error }) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const deliver = LinkConnection.prototype.deliver
    const outs: (() => void)[] = []
    vi.spyOn(LinkConnection.prototype, 'deliver').mockImplementation(function (this: InstanceType<typeof LinkConnection>, channel, payload, out) {
      return deliver.call(this, channel, payload, () => outs.push(out))
    })
    const input = { projectRoot: PROJECT }
    const event = 'claudeHome.livePushed'
    const fire = (sessionId: string): void => {
      live.sessions = [{ pid: process.pid, sessionId, cwd: PROJECT, status: 'idle' }]
      appPush.touch(LIVE_TOPIC)
    }
    const latest = error === null ? { ok: true, value: { live: [{ sessionId: 'two' }] } } : { ok: false, error }
    const isLatest = (answer: unknown): boolean => answer !== undefined && JSON.stringify(answer).includes(error ?? '"sessionId":"two"')
    expect(await windowCall(first, 'claudeHome.watchLive', input)).toMatchObject({ ok: true })
    fire('one')
    await until(() => outs.length === 1 && first.heard(event).length === 1)
    expect([outs.length, first.heard(event).length]).toEqual([1, 1])
    // The next change is read, and waits for the update on its way: the second window is answered with it.
    live.error = error
    fire('two')
    let answer: IpcResult<unknown> | undefined
    const deadline = Date.now() + ms(5000)
    while (!isLatest(answer) && Date.now() < deadline) {
      await new Promise((wait) => setTimeout(wait, 50))
      answer = await windowCall(second, 'claudeHome.watchLive', input)
    }
    expect(answer).toMatchObject({ ok: true, value: { result: latest } })
    if (then === 'closes') expect(await windowCall(second, 'claudeHome.unwatchLive', input)).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(first.heard(event)).toHaveLength(1)

    outs.shift()!()
    await until(() => first.heard(event).length === 2)
    expect(first.heard(event).slice(1)).toMatchObject([{ result: latest }])
    // The window that asked has that version already, and drops it.
    expect(first.heard(event)[1]).toMatchObject({ version: (answer as unknown as { value: { version: number } }).value.version })
    first.emit('destroyed')
    second.emit('destroyed')
    await settle()
  })

  it('a push goes out by the way that says when it is out, any other event by the one that says when it is too large', async () => {
    const delivered = vi.spyOn(LinkConnection.prototype, 'deliver')
    const sent = vi.spyOn(LinkConnection.prototype, 'event')
    expect(await windowCall(first, 'claudeHome.sessions', { projectRoot: PROJECT })).toMatchObject({ ok: true })
    expect(await windowCall(first, 'claudeHome.watchLive', { projectRoot: PROJECT })).toMatchObject({ ok: true })
    live.sessions = [{ pid: process.pid, sessionId: 'one', cwd: PROJECT, status: 'idle' }]
    appPush.touch(LIVE_TOPIC)
    homeWatchers.at(-1)!.onChange({ sessions: true, transcripts: [] })
    await until(() => first.heard('claudeHome.livePushed').length > 0 && first.heard('claudeHome.changed').length > 0)
    expect(delivered.mock.calls.map(([channel]) => channel)).toEqual(['claudeHome.livePushed'])
    expect(sent.mock.calls.map(([channel]) => channel)).toContain('claudeHome.changed')
    expect(sent.mock.calls.map(([channel]) => channel)).not.toContain('claudeHome.livePushed')
    first.emit('destroyed')
    await settle()
    delivered.mockRestore()
    sent.mockRestore()
  })

  it('a subscription B refuses is not counted, and nothing is closed on B for it', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const calls = vi.spyOn(RemoteCalls.prototype, 'call')
    const closes = () => calls.mock.calls.filter(([, channel]) => channel === 'claudeHome.unwatchLive').length
    const input = { projectRoot: PROJECT }
    b.service.settings.set({ projectsAccess: false })
    expect(await windowCall(first, 'claudeHome.watchLive', input)).toMatchObject({ ok: false, error: expect.stringContaining('access is off') })
    b.service.settings.set({ projectsAccess: true, machines: { [a.service.machine.id]: 'read' } })
    // An older worfy there has no such channel.
    calls.mockResolvedValueOnce({ ok: false, error: 'claudeHome.watchLive: not open to Linked machines' })
    expect(await windowCall(first, 'claudeHome.watchLive', input)).toMatchObject({ ok: false })
    first.emit('destroyed')
    await settle()
    expect(closes()).toBe(0)
    expect(warned.mock.calls.filter(([message]) => String(message).startsWith('[linked]'))).toEqual([])

    // One that is counted stays, also when a second open of it is refused; a call with no answer may have subscribed.
    expect(await windowCall(second, 'claudeHome.watchLive', input)).toMatchObject({ ok: true })
    calls.mockResolvedValueOnce({ ok: false, error: 'claudeHome.watchLive: not open to Linked machines' })
    expect(await windowCall(second, 'claudeHome.watchLive', input)).toMatchObject({ ok: false })
    calls.mockResolvedValueOnce({ ok: false, error: 'claudeHome.watchSubagents: the Linked machine did not answer in time' })
    expect(await windowCall(second, 'claudeHome.watchSubagents', { ...input, sessionId: 's-1' })).toMatchObject({ ok: false })
    second.emit('destroyed')
    await settle()
    expect(closes()).toBe(1)
    expect(calls.mock.calls.filter(([, channel]) => channel === 'claudeHome.unwatchSubagents')).toHaveLength(1)
    calls.mockRestore()
    warned.mockRestore()
  })

  it('a push with several fields: each Session is a subscription of its own', async () => {
    const before = appPush.size
    const one = { projectRoot: PROJECT, sessionId: 's-one' }
    const two = { projectRoot: PROJECT, sessionId: 's-two' }
    expect(await windowCall(first, 'claudeHome.watchSubagents', one)).toMatchObject({ ok: true, value: { result: { ok: true, value: { found: false } } } })
    expect(await windowCall(second, 'claudeHome.watchSubagents', two)).toMatchObject({ ok: true })
    expect(appPush.size).toBe(before + 2)
    expect(await windowCall(first, 'claudeHome.unwatchSubagents', one)).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(appPush.size).toBe(before + 1)
    second.emit('destroyed')
    await until(() => appPush.size === before)
    expect(appPush.size).toBe(before)
  })

  it('workflow: windows that spell the root apart (`P` and `P/`) share one subscription on B; the last close ends it', async () => {
    const fire = () => workflow.change((root) => ({ root, epics: [], tickets: [], removedEpics: [], removedTickets: [], error: null, branchErrors: [] }))
    expect(await windowCall(first, 'workflow.open', { root: PROJECT })).toMatchObject({ ok: true })
    expect(await windowCall(second, 'workflow.open', { root: `${PROJECT}/` })).toMatchObject({ ok: true })
    expect(workflow.subscribed()).toBe(1)

    expect(await windowCall(first, 'workflow.close', { root: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(workflow.subscribed()).toBe(1)
    await bothHear('workflow.changed', fire, 1)

    expect(await windowCall(second, 'workflow.close', { root: `${PROJECT}/` })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(workflow.subscribed()).toBe(0)
  })

  it('pipeline: a window destroyed while its open is on the way is not counted; the other window\'s close ends the subscription on B', async () => {
    // The handler runs after the input is parsed (src/main/ipc/index.ts): the window goes in between.
    const opening = windowCall(first, 'pipeline.get', { root: PROJECT })
    first.gone = true
    first.emit('destroyed')
    expect(await opening).toEqual({ ok: false, error: 'pipeline.get: the window is gone' })

    expect(await windowCall(second, 'pipeline.get', { root: PROJECT })).toMatchObject({ ok: true })
    expect(await windowCall(second, 'pipeline.close', { root: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect(pipeline.subscribed()).toBe(0)
  })
})

const day = (start: string) => ({ kind: 'day', start })

describe('a window of A that left without a close (worfy-polish ticket 438)', () => {
  /** `other`: what a second window sends to open the same subscription; `apart`: the input of a subscription of its own. */
  const cases = [
    { open: 'ticketPath.open', close: 'ticketPath.close', input: { projectId: project.id }, other: { projectId: project.id }, what: `paths of ${project.id}` },
    { open: 'results.get', close: 'results.close', input: { projectId: project.id }, other: { projectId: project.id }, what: `results of ${project.id}` },
    { open: 'runs.open', close: 'runs.close', input: { projectId: project.id, run: RUN, patches: true }, other: { run: RUN, projectId: project.id }, closing: { projectId: project.id, run: RUN }, what: `run ${RUN} of ${project.id}` },
    { open: 'workTrack.watch', close: 'workTrack.unwatch', input: { projectId: project.id, period: day('2026-12-25T00:00:00.000Z') }, other: { projectId: project.id, period: day('2026-12-24T00:00:00.000Z') }, closing: { projectId: project.id }, what: `work track of ${project.id}` },
    { open: 'epic.watch', close: 'epic.unwatch', input: { projectId: project.id, epic: 'alpha' }, other: { epic: 'alpha', projectId: project.id }, what: `epic alpha of ${project.id}` },
  ]

  it.each(cases)('$open: the page loads anew, and B lets go', async ({ open, input, what }) => {
    expect(await windowCall(first, open, input)).toMatchObject({ ok: true })
    expect([...held.keys()]).toEqual([what])
    first.emit('did-navigate')
    await until(() => held.size === 0)
    expect([...held.keys()]).toEqual([])
  })

  it.each(cases)('$open: one window closes, B keeps it for the other; the last to leave ends it', async ({ open, close, input, other, closing, what }) => {
    expect(await windowCall(first, open, input)).toMatchObject({ ok: true })
    expect(await windowCall(second, open, other)).toMatchObject({ ok: true })
    expect(await windowCall(first, close, closing ?? input)).toEqual({ ok: true, value: { closed: true } })
    await settle()
    expect([...held.keys()]).toEqual([what])
    second.emit('destroyed')
    await until(() => held.size === 0)
    expect([...held.keys()]).toEqual([])
  })

  it('two Runs and two Epics of one Project are subscriptions of their own', async () => {
    const later = '2026-10-18T22-29-32-707Z-58e783'
    for (const run of [RUN, later]) expect(await windowCall(first, 'runs.open', { projectId: project.id, run, patches: true })).toMatchObject({ ok: true })
    for (const epic of ['alpha', 'beta']) expect(await windowCall(first, 'epic.watch', { projectId: project.id, epic })).toMatchObject({ ok: true })
    expect(await windowCall(first, 'runs.close', { projectId: project.id, run: RUN })).toEqual({ ok: true, value: { closed: true } })
    expect(await windowCall(first, 'epic.unwatch', { projectId: project.id, epic: 'alpha' })).toEqual({ ok: true, value: { closed: true } })
    expect([...held.keys()].sort()).toEqual([`epic beta of ${project.id}`, `run ${later} of ${project.id}`])
    first.emit('did-navigate')
    await until(() => held.size === 0)
    expect([...held.keys()]).toEqual([])
  })
})

describe('the list of subscribing calls (SUBSCRIBING, src/main/ipc/linked.ts)', () => {
  const domains = import.meta.glob<Record<string, unknown>>('../../src/shared/ipc/*.ts', { eager: true })
  const isInvoke = (value: unknown): value is InvokeChannel => typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'invoke'
  const channels = [...new Map(Object.values(domains).flatMap((module) => Object.values(module).filter(isInvoke)).map((channel) => [channel.name, channel])).values()]
  /**
   * A call a Linked machine may make that ends a subscription answers `{ closed }`: whether there was one. One that answers
   * otherwise is known by its name; `terminal.close` and the like end the thing itself, not a subscription: they are `write`.
   */
  const closing = channels
    .filter(({ name, access, use, output }) => access === 'project' && ('closed' in ((output as { shape?: object }).shape ?? {}) || (use === 'read' && /\.(close|un(watch|follow|subscribe)\w*)$/.test(name))))
    .map(({ name }) => name)

  it('names every call open to a Linked machine that ends a subscription, so a window that goes ends each', () => {
    expect(channels.length).toBeGreaterThanOrEqual(100)
    expect(closing.length).toBeGreaterThanOrEqual(13)
    // Only a phone may call it (src/main/ipc/home.ts, worfy-mobile ticket 17): no window subscribes through it.
    const phoneOnly = ['home.unwatch']
    expect([...Object.values(SUBSCRIBING).map(({ close }) => close), ...phoneOnly].sort()).toEqual(closing.sort())
  })
})
