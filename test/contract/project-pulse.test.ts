// The `projectPulse` channels in main (worfy-polish ticket 99): src/main/ipc/project-pulse.ts registered through
// registerIpc (the wrapper the app uses) over a mocked `electron`, with the app's hub (src/main/claude-home/pulse.ts)
// over a real registry of live Sessions in a temporary Claude home. The answer holds every Project of the Machine
// with its live and busy Sessions — each Session in the Project whose root or worktree holds its cwd, the deepest
// one — with the busy Codex Sessions worfy runs, which no registry holds, in `busy` alone, and nothing else: «N need you» on the card is the count of the hub of Asks since worfy-project-panel ticket 09,
// so the pull requests and the Tickets that wait are no longer here. `projectPulse.changed` reaches every
// subscribed window after a change of the registry or of the Project list. One hub
// serves every window and every Project: one read of the registry per change, whatever the number of windows, and
// no watcher at all — the registry folder is polled. Nothing is written into the Claude home. A Linked machine's
// client sees no Project kept on this Machine only, in the answer or in an event.
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionHandle, SessionPart } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { ProjectPulseState } from '../../src/shared/ipc/project-pulse'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { on: () => undefined, getPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

/** A process of an agent that says nothing: a Session with a message sent stays busy. */
function quietHandle(): SessionHandle {
  const nothing = () => Promise.resolve()
  return {
    send: nothing,
    interrupt: nothing,
    close: () => undefined,
    setModel: nothing,
    setEffort: nothing,
    setPermissionPreset: nothing,
    models: () => Promise.resolve([]),
    commands: () => Promise.resolve([]),
    events: { [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<AgentEvent>>(() => undefined) }) },
  }
}

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

interface FakeWindow {
  id: number | string
  sent: ProjectPulseState[]
  send: (channel: string, payload: unknown) => void
  once: (event: string, listener: () => void) => void
  isDestroyed: () => boolean
  destroy: () => void
}

function makeWindow(id: number | string): FakeWindow {
  const sent: ProjectPulseState[] = []
  const destroyed: (() => void)[] = []
  let gone = false
  return {
    id,
    sent,
    send: (channel, payload) => {
      if (channel === `${IPC_CHANNEL_PREFIX}projectPulse.changed`) sent.push(payload as ProjectPulseState)
    },
    once: (event, listener) => {
      if (event === 'destroyed') destroyed.push(listener)
    },
    isDestroyed: () => gone,
    destroy: () => {
      gone = true
      for (const listener of destroyed) listener()
    },
  }
}

/** A pid no process has: its registry file is left behind by a Session that died. */
const DEAD_PID = 999_999

let scratch: string
let home: string
let handlers: Map<string, Listener>
let hub: import('../../src/main/claude-home/pulse').ProjectPulseHub
let registry: import('../../src/main/claude-home/registry').ClaudeHomeRegistry
let projects: { id: string; path: string }[]
const projectListeners = new Set<() => void>()
/** The pids the cheap process check (PulseSources.gone) answers as ended. */
const gonePids = new Set<number>()
/** The busy Sessions of worfy the registry does not hold (PulseSources.busyOwn). */
let busyOwn: { cwd: string }[] = []
/** The Projects kept on this Machine only. */
let localOnly = new Set<string>()

const ALPHA = 'alpha-0000000a'
const BETA = 'beta-0000000b'
const INNER = 'inner-0000000c'

function writeLive(pid: number, sessionId: string, cwd: string, status: 'busy' | 'idle'): void {
  writeFileSync(join(home, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, cwd, status, entrypoint: 'cli' }))
}

async function call(channel: string, from: FakeWindow, input?: unknown): Promise<IpcResult<unknown>> {
  const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
  if (!listener) throw new Error(`no handler for ${channel}`)
  const event = { senderFrame: { url: APP_URL }, sender: from } as unknown as IpcMainInvokeEvent
  return (await listener(event, input)) as IpcResult<unknown>
}

async function pulse(from: FakeWindow): Promise<ProjectPulseState> {
  const result = await call('projectPulse.get', from)
  if (!result.ok) throw new Error(result.error)
  return result.value as ProjectPulseState
}

const byProject = (state: ProjectPulseState | undefined, id: string) => state?.projects.find((project) => project.projectId === id)
const sessionsOf = (state: ProjectPulseState | undefined, id: string) => byProject(state, id)?.live.map((session) => session.sessionId)

/** Every file under `dir` with its size and modification time. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name)
      const stat = statSync(path)
      out[relative(dir, path)] = `${stat.size}:${stat.mtimeMs}`
      if (stat.isDirectory()) walk(path)
    }
  }
  walk(dir)
  return out
}

type PulseSources = import('../../src/main/claude-home/pulse').PulseSources

/** A hub over the test's registry and stand-ins; `recheckMs` long unless a test needs the recheck itself. */
function makeHub(Hub: typeof import('../../src/main/claude-home/pulse').ProjectPulseHub, recheckMs: number, own: Partial<PulseSources> = {}) {
  return new Hub(
    {
      projects: () => projects,
      live: () => registry.liveAll(),
      busyOwn: () => busyOwn,
      gone: (pid) => gonePids.has(pid),
      stamp: () => registry.registryStamp(),
      roots: (path) => registry.roots({ path, local: true }),
      onProjectsChange: (listener) => (projectListeners.add(listener), () => void projectListeners.delete(listener)),
      ...own,
    },
    { pollMs: 50, recheckMs, rootsMs: 30_000, now: () => Date.now() },
  )
}

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-pulse-')))
  home = join(scratch, 'claude-home')
  mkdirSync(join(home, 'sessions'), { recursive: true })
  const alpha = join(scratch, 'alpha')
  const beta = join(scratch, 'beta')
  // A Project inside another one: its Sessions are its own, not the outer one's.
  const inner = join(alpha, 'inner')
  projects = [
    { id: ALPHA, path: alpha },
    { id: BETA, path: beta },
    { id: INNER, path: inner },
  ]
  projectListeners.clear()
  gonePids.clear()
  busyOwn = []
  localOnly = new Set()
  writeLive(101, 'alpha-root', alpha, 'busy')
  // A worktree of alpha outside its folder, as git lists it.
  writeLive(102, 'alpha-worktree', join(scratch, 'alpha-wt', '07'), 'idle')
  writeLive(103, 'alpha-sub', join(alpha, 'src'), 'busy')
  writeLive(201, 'beta-root', beta, 'idle')
  writeLive(301, 'inner-root', join(inner, 'lib'), 'busy')
  writeLive(401, 'elsewhere', join(scratch, 'elsewhere'), 'busy')
  writeLive(DEAD_PID, 'dead', alpha, 'busy')

  process.env.WORFY_DATA_DIR = join(scratch, 'data')
  process.env.WORFY_CLAUDE_HOME = home
  vi.resetModules()
  const { ClaudeHomeRegistry } = await import('../../src/main/claude-home/registry')
  const { ProjectPulseHub } = await import('../../src/main/claude-home/pulse')
  registry = new ClaudeHomeRegistry({
    home,
    listWorktrees: (root) => Promise.resolve(root === alpha ? [join(scratch, 'alpha-wt', '07')] : []),
    isAlive: (pid) => Promise.resolve(pid !== DEAD_PID),
  })
  hub = makeHub(ProjectPulseHub, 60_000)
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  const module = await import('../../src/main/ipc/project-pulse')
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    { modules: { './project-pulse.ts': () => Promise.resolve(module.projectPulseHandlers(() => hub, () => localOnly)) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) },
  )
})

afterEach(() => {
  hub.close()
  delete process.env.WORFY_DATA_DIR
  delete process.env.WORFY_CLAUDE_HOME
  removeTestTree(scratch)
})

describe('projectPulse.get', () => {
  it('answers every Project in the order of the list, each with its live Sessions and how many are busy, and nothing more', async () => {
    const state = await pulse(makeWindow(1))
    expect(state.projects.map((project) => project.projectId)).toEqual([ALPHA, BETA, INNER])
    // The root, a folder inside it and a worktree listed by git; not the dead process, not the inner Project's.
    expect(sessionsOf(state, ALPHA)).toEqual(['alpha-root', 'alpha-worktree', 'alpha-sub'])
    expect(sessionsOf(state, BETA)).toEqual(['beta-root'])
    expect(sessionsOf(state, INNER)).toEqual(['inner-root'])
    expect(state.projects.flatMap((project) => project.live.map((session) => session.sessionId))).not.toContain('elsewhere')
    expect(state.projects.map(({ projectId, busy }) => ({ projectId, busy }))).toEqual([
      { projectId: ALPHA, busy: 2 },
      { projectId: BETA, busy: 0 },
      { projectId: INNER, busy: 1 },
    ])
    // The pull requests and the Tickets that wait are counted by the hub of Asks now (worfy-project-panel ticket 09).
    for (const project of state.projects) expect(Object.keys(project).sort()).toEqual(['busy', 'live', 'projectId'])
    expect(byProject(state, BETA)?.live[0]).toEqual({ pid: 201, sessionId: 'beta-root', cwd: join(scratch, 'beta'), status: 'idle', entrypoint: 'cli' })
  })

  it('answers a Linked machine no Project kept on this Machine only, and sends it none in any event after', async () => {
    localOnly = new Set([BETA])
    const linked = makeWindow('link:machine-b/1')
    const window = makeWindow(1)
    const remote = await pulse(linked)
    expect(remote.projects.map((project) => project.projectId)).toEqual([ALPHA, INNER])
    expect(JSON.stringify(remote)).not.toContain('beta-root')
    // A window of this Machine sees it.
    expect((await pulse(window)).projects.map((project) => project.projectId)).toEqual([ALPHA, BETA, INNER])

    writeLive(202, 'beta-new', join(scratch, 'beta'), 'busy')
    await vi.waitFor(() => expect(sessionsOf(window.sent.at(-1), BETA)).toEqual(['beta-root', 'beta-new']), { timeout: ms(2000), interval: 20 })
    writeLive(104, 'alpha-new', join(scratch, 'alpha'), 'idle')
    await vi.waitFor(() => expect(sessionsOf(linked.sent.at(-1), ALPHA)).toContain('alpha-new'), { timeout: ms(2000), interval: 20 })
    expect(linked.sent.length).toBeGreaterThan(0)
    for (const state of linked.sent) {
      expect(state.projects.map((project) => project.projectId)).toEqual([ALPHA, INNER])
      expect(JSON.stringify(state)).not.toMatch(/beta-/)
    }

    // Made local-only while subscribed: gone from the next event.
    localOnly = new Set([BETA, INNER])
    writeLive(105, 'alpha-newer', join(scratch, 'alpha'), 'idle')
    await vi.waitFor(() => expect(sessionsOf(linked.sent.at(-1), ALPHA)).toContain('alpha-newer'), { timeout: ms(2000), interval: 20 })
    expect(linked.sent.at(-1)?.projects.map((project) => project.projectId)).toEqual([ALPHA])
  })

  it('refuses a call that comes from no window', async () => {
    const listener = handlers.get(`${IPC_CHANNEL_PREFIX}projectPulse.get`)
    const result = (await listener?.({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, undefined)) as IpcResult<unknown>
    expect(result.ok).toBe(false)
  })
})

describe('projectPulse.changed', () => {
  it('reaches every subscribed window once a Session starts, turns busy or ends, from one read of the registry per change', async () => {
    const first = makeWindow(1)
    const second = makeWindow(2)
    await pulse(first)
    await pulse(second)
    const reads = hub.reads
    writeLive(202, 'beta-new', join(scratch, 'beta'), 'busy')
    await vi.waitFor(() => expect(sessionsOf(first.sent.at(-1), BETA)).toEqual(['beta-root', 'beta-new']), { timeout: ms(2000), interval: 20 })
    await vi.waitFor(() => expect(sessionsOf(second.sent.at(-1), BETA)).toEqual(['beta-root', 'beta-new']), { timeout: ms(2000), interval: 20 })
    expect(byProject(first.sent.at(-1), BETA)?.busy).toBe(1)
    // One read for both windows and every Project.
    expect(hub.reads - reads).toBe(1)

    rmSync(join(home, 'sessions', '202.json'))
    await vi.waitFor(() => expect(sessionsOf(first.sent.at(-1), BETA)).toEqual(['beta-root']), { timeout: ms(2000), interval: 20 })
    expect(second.sent.length).toBe(first.sent.length)
  })

  it('on a loaded machine, where a read of the registry outlasts two polls, still reads it once per change', async () => {
    // Load slows the listing and the reads of the registry files past `pollMs`; here every read of the Sessions takes
    // three polls. A poll that came while the read of the change ran saw the new stamp before the read had kept it, and
    // folded one more read behind it: two reads of one change, the gate's «expected 2 to be 1».
    const { ProjectPulseHub } = await import('../../src/main/claude-home/pulse')
    hub.close()
    hub = makeHub(ProjectPulseHub, 60_000, { live: async () => (await new Promise((resolve) => setTimeout(resolve, 150)), registry.liveAll()) })
    const first = makeWindow(1)
    const second = makeWindow(2)
    await pulse(first)
    await pulse(second)
    const reads = hub.reads
    writeLive(202, 'beta-new', join(scratch, 'beta'), 'busy')
    await vi.waitFor(() => expect(sessionsOf(first.sent.at(-1), BETA)).toEqual(['beta-root', 'beta-new']), { timeout: ms(2000), interval: 20 })
    await vi.waitFor(() => expect(sessionsOf(second.sent.at(-1), BETA)).toEqual(['beta-root', 'beta-new']), { timeout: ms(2000), interval: 20 })
    // Polls that came during the read are over before the next change could be seen.
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(hub.reads - reads).toBe(1)
  })

  it('reaches the windows after a change of the Project list; nothing while nothing changed', async () => {
    const window = makeWindow(1)
    await pulse(window)
    // A pause in which nothing may happen: the run's multiplier is for waits on what must come, it only lengthens this one.
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(window.sent).toEqual([])

    projects = projects.filter((project) => project.id !== INNER)
    for (const listener of projectListeners) listener()
    await vi.waitFor(() => expect(window.sent.at(-1)?.projects.map((project) => project.projectId)).toEqual([ALPHA, BETA]), { timeout: ms(2000), interval: 20 })
    // The inner Project gone, its Session belongs to the Project that holds its folder.
    expect(sessionsOf(window.sent.at(-1), ALPHA)).toContain('inner-root')
  })

  it('drops a Session whose process died without removing its file at the next poll, by the cheap check of its pid', async () => {
    let alive = true
    const { ClaudeHomeRegistry } = await import('../../src/main/claude-home/registry')
    const checking = new ClaudeHomeRegistry({ home, listWorktrees: () => Promise.resolve([]), isAlive: (pid) => Promise.resolve(pid !== DEAD_PID && (pid !== 201 || alive)) })
    registry.liveAll = () => checking.liveAll()
    const window = makeWindow(1)
    expect(sessionsOf(await pulse(window), BETA)).toEqual(['beta-root'])
    alive = false
    gonePids.add(201)
    // The whole recheck is a minute away: the cheap check alone finds it.
    await vi.waitFor(() => expect(sessionsOf(window.sent.at(-1), BETA)).toEqual([]), { timeout: ms(2000), interval: 20 })
  })

  it('reads the registry no more while it is unchanged and every live pid runs, until the whole recheck is due', async () => {
    const window = makeWindow(1)
    await pulse(window)
    const reads = hub.reads
    // Twelve polls with live Sessions, no file changed, no pid ended: no read, so no start-time check of any process.
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(hub.reads).toBe(reads)
    expect(window.sent).toEqual([])
  })

  it('drops a Session whose pid was taken by another process at the whole recheck, which checks the start time', async () => {
    let alive = true
    const { ClaudeHomeRegistry } = await import('../../src/main/claude-home/registry')
    const { ProjectPulseHub } = await import('../../src/main/claude-home/pulse')
    const checking = new ClaudeHomeRegistry({ home, listWorktrees: () => Promise.resolve([]), isAlive: (pid) => Promise.resolve(pid !== DEAD_PID && (pid !== 201 || alive)) })
    registry.liveAll = () => checking.liveAll()
    hub.close()
    hub = makeHub(ProjectPulseHub, 300)
    const window = makeWindow(1)
    expect(sessionsOf(await pulse(window), BETA)).toEqual(['beta-root'])
    // The pid runs (another process), so the cheap check says nothing.
    alive = false
    await vi.waitFor(() => expect(sessionsOf(window.sent.at(-1), BETA)).toEqual([]), { timeout: ms(2000), interval: 20 })
  })
})

// worfy-polish ticket 449: Codex writes no registry of live Sessions; those worfy runs are known to worfy itself.
describe('the busy Codex Sessions of worfy', () => {
  it('count in `busy` of the Project whose root or worktree holds them, each once, and are not in `live`', async () => {
    busyOwn = [{ cwd: join(scratch, 'beta') }, { cwd: join(scratch, 'alpha-wt', '07') }, { cwd: join(scratch, 'alpha', 'inner', 'lib') }, { cwd: join(scratch, 'elsewhere') }]
    const state = await pulse(makeWindow(1))
    expect(state.projects.map(({ projectId, busy }) => ({ projectId, busy }))).toEqual([
      { projectId: ALPHA, busy: 3 },
      { projectId: BETA, busy: 1 },
      { projectId: INNER, busy: 2 },
    ])
    expect(sessionsOf(state, BETA)).toEqual(['beta-root'])
  })

  it('reach the windows as a turn begins and ends, though no file of the registry changed', async () => {
    const window = makeWindow(1)
    expect(byProject(await pulse(window), BETA)?.busy).toBe(0)
    busyOwn = [{ cwd: join(scratch, 'beta') }]
    await vi.waitFor(() => expect(byProject(window.sent.at(-1), BETA)?.busy).toBe(1), { timeout: ms(2000), interval: 20 })
    busyOwn = []
    await vi.waitFor(() => expect(byProject(window.sent.at(-1), BETA)?.busy).toBe(0), { timeout: ms(2000), interval: 20 })
    expect(window.sent).toHaveLength(2)
    // One read of the registry per change, as for a change of its files.
    expect(hub.reads).toBe(3)
  })

  it('are looked at again at the whole recheck, though no Session is in the registry: a worktree may be listed only then', async () => {
    const { ProjectPulseHub } = await import('../../src/main/claude-home/pulse')
    hub.close()
    let roots = [join(scratch, 'beta')]
    const own = { live: () => Promise.resolve([]), stamp: () => Promise.resolve('same'), roots: () => Promise.resolve(roots) }
    let now = 0
    hub = new ProjectPulseHub({ ...own, projects: () => [{ id: BETA, path: join(scratch, 'beta') }], busyOwn: () => busyOwn, gone: () => false, onProjectsChange: () => () => undefined }, { pollMs: 20, recheckMs: 60_000, rootsMs: 30_000, now: () => now })
    busyOwn = [{ cwd: join(scratch, 'beta-wt', '01') }]
    const window = makeWindow(1)
    expect(byProject(await pulse(window), BETA)?.busy).toBe(0)
    roots = [...roots, join(scratch, 'beta-wt', '01')]
    now = 60_000
    await vi.waitFor(() => expect(byProject(window.sent.at(-1), BETA)?.busy).toBe(1), { timeout: ms(2000), interval: 20 })
  })
})

describe('one hub for every window and every Project', () => {
  it('opens no watcher: the registry folder is polled while a window is subscribed, and no longer once the last window is gone', async () => {
    const watch = vi.spyOn(registry, 'watch')
    const windows = [makeWindow(1), makeWindow(2), makeWindow(3)]
    for (const window of windows) await pulse(window)
    // A second call of one window does not subscribe it twice.
    await pulse(windows[0]!)
    expect(hub.subscriberCount).toBe(3)
    expect(hub.polling).toBe(true)
    windows[0]!.destroy()
    windows[1]!.destroy()
    expect(hub.subscriberCount).toBe(1)
    expect(hub.polling).toBe(true)
    windows[2]!.destroy()
    expect(hub.subscriberCount).toBe(0)
    expect(hub.polling).toBe(false)
    expect(watch).not.toHaveBeenCalled()
  })

  it('keeps nothing of a read that was running when the last window left: the next window gets the state of now', async () => {
    const { ProjectPulseHub } = await import('../../src/main/claude-home/pulse')
    let hold: (() => void) | null = null
    let blocked = false
    hub.close()
    hub = makeHub(ProjectPulseHub, 60_000, {
      live: async () => {
        if (blocked) await new Promise<void>((resolve) => (hold = resolve))
        return registry.liveAll()
      },
    })
    const first = makeWindow(1)
    expect(sessionsOf(await pulse(first), BETA)).toEqual(['beta-root'])
    blocked = true
    for (const listener of projectListeners) listener()
    await vi.waitFor(() => expect(hold).not.toBeNull(), { timeout: ms(2000), interval: 5 })
    first.destroy()
    expect(hub.polling).toBe(false)
    blocked = false
    ;(hold as (() => void) | null)?.()
    // The read that was running ends with the Sessions of before.
    await new Promise((resolve) => setTimeout(resolve, 100))
    // Nobody listens now, so no change reaches the hub.
    writeLive(202, 'beta-new', join(scratch, 'beta'), 'busy')
    const second = makeWindow(2)
    expect(sessionsOf(await pulse(second), BETA)).toEqual(['beta-root', 'beta-new'])
  })

  it('writes nothing into the Claude home', async () => {
    const before = snapshot(home)
    const window = makeWindow(1)
    await pulse(window)
    await new Promise((resolve) => setTimeout(resolve, 400))
    window.destroy()
    expect(snapshot(home)).toStrictEqual(before)
  })
})

describe('what counts in `waits`', () => {
  it('a Ticket in work that is blocked or waits for a person; not one that waits for an agent, nor a queued or a done one', async () => {
    const { waitsForPerson } = await import('../../src/shared/ipc/project-pulse')
    expect(waitsForPerson({ kind: 'agent-review', blocked: null, waits: 'owner' })).toBe(true)
    expect(waitsForPerson({ kind: 'gate-merge', blocked: null, waits: 'team' })).toBe(true)
    expect(waitsForPerson({ kind: 'implementing', blocked: { reason: 'needs a decision' }, waits: 'agent' })).toBe(true)
    expect(waitsForPerson({ kind: 'implementing', blocked: null, waits: 'agent' })).toBe(false)
    expect(waitsForPerson({ kind: 'queued', blocked: { reason: null }, waits: 'owner' })).toBe(false)
    expect(waitsForPerson({ kind: 'done', blocked: null, waits: null })).toBe(false)
  })
})

describe('the sources of the app (appPulseSources)', () => {
  it('are the registry of live Sessions, the Sessions worfy runs and the Project list alone: no PR inbox and no Stages, the hub of Asks counts those', async () => {
    const { appPulseSources } = await import('../../src/main/ipc/project-pulse')
    expect(Object.keys(appPulseSources({ registry })).sort()).toEqual(['busyOwn', 'gone', 'live', 'onProjectsChange', 'projects', 'roots', 'stamp'])
  })

  it('give the busy Codex Sessions worfy runs, not its idle ones nor its Claude Code ones, whose files the registry has', async () => {
    const { appPulseSources } = await import('../../src/main/ipc/project-pulse')
    const { SessionRegistry } = await import('../../src/main/agent/session/registry')
    const part: SessionPart = { start: () => Promise.resolve(quietHandle()), resume: () => Promise.resolve(quietHandle()) }
    const sessions = new SessionRegistry({ sessionsOf: () => part })
    const start = (folder: string, vendor: VendorId) => sessions.start(join(scratch, folder), undefined, () => undefined, undefined, undefined, undefined, vendor)
    try {
      const codex = start('beta', 'codex')
      const claude = start('alpha', 'claude')
      start('alpha', 'codex')
      for (const session of [codex, claude]) session.send('Do it')
      await vi.waitFor(() => expect([codex.state, claude.state]).toEqual(['busy', 'busy']), { timeout: ms(2000), interval: 20 })
      const sources = appPulseSources({ registry, sessions: () => sessions })
      expect(sources.busyOwn()).toEqual([{ cwd: join(scratch, 'beta') }])
      expect(appPulseSources({ registry, sessions: () => null }).busyOwn()).toEqual([])
    } finally {
      sessions.closeAll()
    }
  })
})
