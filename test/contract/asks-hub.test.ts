// The hub of Asks through its channel (worfy-project-panel ticket 04; spec, Seam 2): src/main/ipc/asks.ts registered
// through registerIpc (the wrapper the app uses) over a mocked `electron`, with the hub (src/main/asks/hub.ts) over
// stand-in sources that tell it of their changes, as the app's do (src/main/asks/app.ts, tested at the end over stand-in
// parts of the app). What a window sees: a change of a source changes its list; the same list is never sent twice; a
// Project's list is built at most once a second; a Linked machine's client sees the Asks of the Projects it has access
// to only; «Sent» and Dismiss live through a restart of the hub in the Project's data folder, and nothing is written into
// the Project's repository. The clock is a fake one: the second between builds is the app's own.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { EventEmitter } from 'node:events'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AskList, AskSourceSession } from '../../src/shared/asks/asks'
import type { JournalEvent } from '../../src/shared/autopilot/journal'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { Ticket } from '../../src/shared/workflow/types'
import type { AsksHub, AsksHubSources, ProjectAskSources } from '../../src/main/asks/hub'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { on: () => undefined, getPath: () => tmpdir(), isPackaged: false, getAppPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

interface FakeWindow {
  id: number | string
  sent: AskList[]
  send: (channel: string, payload: unknown) => void
  once: (event: string, listener: () => void) => void
  isDestroyed: () => boolean
  destroy: () => void
}

function makeWindow(id: number | string): FakeWindow {
  const sent: AskList[] = []
  const destroyed: (() => void)[] = []
  let gone = false
  return {
    id,
    sent,
    send: (channel, payload) => {
      if (channel === `${IPC_CHANNEL_PREFIX}asks.changed`) sent.push(payload as AskList)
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

const ALPHA = 'alpha-0000000a'
const BETA = 'beta-0000000b'
const T0 = Date.parse('2026-12-04T12:00:00Z')
const SECOND = 1000
const HOUR = 3600 * SECOND

let scratch: string
let handlers: Map<string, Listener>
let hub: AsksHub
let Hub: typeof import('../../src/main/asks/hub').AsksHub
let projects: { id: string; path: string }[]
/** What each Project's sources answer now. */
let state: Map<string, ProjectAskSources>
/** The hub's listener of changes while it listens. */
let changed: ((projectId: string | null) => void) | null
/** Each read of a Project's sources, with the time of the fake clock. */
let reads: { id: string; at: number }[]
let localOnly = new Set<string>()

const empty = (): ProjectAskSources => ({ sessions: [], autopilot: null, tickets: [], pullRequests: null, readyToCheck: [], schedules: [] })

const asking = (id: string, text: string, at = T0): AskSourceSession => ({
  id,
  title: `Session ${id}`,
  requests: [{ requestId: `r-${id}`, type: 'question', at, text }],
  error: null,
  restart: null,
  product: null,
})

const ticket = (num: number, extra: Partial<Ticket> = {}): Ticket => ({
  epic: 'worfy-memory',
  num,
  slug: `t${num}`,
  title: `ticket ${num}`,
  statusRaw: 'blocked',
  state: 'blocked',
  statusAt: '2026-12-04T09:00Z',
  waits: 'owner',
  blockedReason: 'Which database?',
  pr: null,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
  ...extra,
})

const dataDir = (projectId: string): string => join(scratch, 'data', 'projects', projectId)

function sources(): AsksHubSources {
  return {
    projects: () => projects,
    read: (project) => {
      reads.push({ id: project.id, at: Date.now() })
      return Promise.resolve(structuredClone(state.get(project.id) ?? empty()))
    },
    listen: (listener) => {
      changed = listener
      return () => {
        changed = null
      }
    },
    dataDir,
    log: () => undefined,
  }
}

/** A Project's sources as a test edits them. */
type Editable = Omit<ProjectAskSources, 'sessions' | 'tickets'> & { sessions: AskSourceSession[]; tickets: Ticket[] }

/** Sets what a Project's sources answer and tells the hub, as a source event does. */
function change(projectId: string, edit: (sources: Editable) => void): void {
  const before = state.get(projectId) ?? empty()
  const next: Editable = { ...before, sessions: [...before.sessions], tickets: [...before.tickets] }
  edit(next)
  state.set(projectId, next)
  changed?.(projectId)
}

/** Lets the fake clock run `ms` and every build that comes due finish. */
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

async function call(channel: string, from: FakeWindow, input?: unknown): Promise<IpcResult<unknown>> {
  const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
  if (!listener) throw new Error(`no handler for ${channel}`)
  const event = { senderFrame: { url: APP_URL }, sender: from } as unknown as IpcMainInvokeEvent
  return (await listener(event, input)) as IpcResult<unknown>
}

async function asks(from: FakeWindow, projectId: string): Promise<AskList> {
  const result = await call('asks.get', from, { projectId })
  if (!result.ok) throw new Error(result.error)
  return result.value as AskList
}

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

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: T0 })
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-asks-')))
  projects = [
    { id: ALPHA, path: join(scratch, 'repos', 'alpha') },
    { id: BETA, path: join(scratch, 'repos', 'beta') },
  ]
  for (const project of projects) {
    mkdirSync(join(project.path, '.scratch', 'worfy-memory', 'issues'), { recursive: true })
    writeFileSync(join(project.path, '.scratch', 'worfy-memory', 'issues', '04-ticket.md'), '# 04\n\nStatus: blocked\n')
  }
  state = new Map()
  changed = null
  reads = []
  localOnly = new Set()
  process.env.WORFY_DATA_DIR = join(scratch, 'data')
  vi.resetModules()
  ;({ AsksHub: Hub } = await import('../../src/main/asks/hub'))
  hub = new Hub(sources())
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  const module = await import('../../src/main/ipc/asks')
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    { modules: { './asks.ts': () => Promise.resolve(module.asksHandlers(() => hub, () => localOnly)) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) },
  )
})

afterEach(() => {
  hub.close()
  vi.useRealTimers()
  delete process.env.WORFY_DATA_DIR
  removeTestTree(scratch)
})

describe('the Asks of a Project through asks.get and asks.changed', () => {
  it('a change of a source changes the list at the window, with a larger revision', async () => {
    const window = makeWindow(1)
    const first = await asks(window, ALPHA)
    expect(first).toMatchObject({ projectId: ALPHA, asks: [] })
    await pass(2 * SECOND)
    expect(window.sent).toEqual([])

    change(ALPHA, (sources) => sources.sessions.push(asking('s1', 'Which port should the server use?')))
    await pass(0)
    expect(window.sent).toHaveLength(1)
    const next = window.sent[0]!
    expect(next.projectId).toBe(ALPHA)
    expect(next.revision).toBeGreaterThan(first.revision)
    expect(next.asks.map((ask) => [ask.verb, ask.kind, ask.text])).toEqual([['Answer', 'session-question', 'Which port should the server use?']])

    // The question answered elsewhere: the Ask goes.
    await pass(SECOND)
    change(ALPHA, (sources) => (sources.sessions = []))
    await pass(0)
    expect(window.sent.at(-1)?.asks).toEqual([])
    expect(window.sent.at(-1)!.revision).toBeGreaterThan(next.revision)
  })

  it('reaches every subscribed window with one build, and each list goes to them once', async () => {
    const one = makeWindow(1)
    const two = makeWindow(2)
    await asks(one, ALPHA)
    await asks(two, BETA)
    await pass(SECOND)
    const before = reads.length
    change(BETA, (sources) => sources.sessions.push(asking('s2', 'Merge now?')))
    await pass(0)
    expect(reads.length - before).toBe(1)
    for (const window of [one, two]) expect(window.sent.map((list) => [list.projectId, list.asks.length])).toEqual([[BETA, 1]])
  })

  it('sends the same list no second time: a build that gives the list the window has sends nothing', async () => {
    const window = makeWindow(1)
    await asks(window, ALPHA)
    await pass(SECOND)
    change(ALPHA, (sources) => sources.sessions.push(asking('s1', 'Which port?')))
    await pass(0)
    expect(window.sent).toHaveLength(1)
    const builds = hub.builds.get(ALPHA) ?? 0
    // Sources that tell of a change and answer the same: built again, sent no more.
    for (let n = 0; n < 4; n++) {
      await pass(SECOND)
      changed?.(ALPHA)
      await pass(0)
    }
    changed?.(null)
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)! - builds).toBeGreaterThanOrEqual(4)
    expect(window.sent).toHaveLength(1)
    // The answer to the next call is the list the window has, with its revision.
    expect(await asks(window, ALPHA)).toEqual(window.sent[0])
  })

  it('builds a Project at most once a second: changes meanwhile fold into one build at the end of the second, with the last of them', async () => {
    const window = makeWindow(1)
    await asks(window, ALPHA)
    await asks(window, BETA)
    await pass(2 * SECOND)
    reads = []
    // Twenty changes of alpha in 950 ms, one every 50 ms.
    for (let n = 1; n <= 20; n++) {
      change(ALPHA, (sources) => (sources.sessions = [asking('s1', `question ${n}`)]))
      await pass(50)
    }
    // Beta has a gap of its own: its change is built at once.
    change(BETA, (sources) => sources.sessions.push(asking('s2', 'Merge now?')))
    await pass(0)
    expect(reads.filter((read) => read.id === BETA)).toHaveLength(1)
    await pass(2 * SECOND)
    const alpha = reads.filter((read) => read.id === ALPHA).map((read) => read.at)
    expect(alpha).toHaveLength(2)
    expect(alpha[1]! - alpha[0]!).toBeGreaterThanOrEqual(SECOND)
    const lists = window.sent.filter((list) => list.projectId === ALPHA)
    expect(lists.map((list) => list.asks[0]?.text)).toEqual(['question 1', 'question 20'])
    expect(lists[1]!.revision).toBeGreaterThan(lists[0]!.revision)
  })

  it('a change during a build gives one more build after it, not a second one at the same time', async () => {
    // Alpha's reads take what the sources answer at their start, and end when the test lets them.
    const gates: (() => void)[] = []
    const releaseAll = (): void => {
      for (const open of gates.splice(0)) open()
    }
    const slow = sources()
    const read = slow.read
    let running = 0
    let most = 0
    slow.read = async (project) => {
      if (project.id !== ALPHA) return read(project)
      running += 1
      most = Math.max(most, running)
      const answer = await read(project)
      await new Promise<void>((resolve) => gates.push(resolve))
      running -= 1
      return answer
    }
    hub.close()
    hub = new Hub(slow)
    const window = makeWindow(1)
    const first = asks(window, ALPHA)
    await pass(0)
    releaseAll()
    await first
    await pass(2 * SECOND)

    change(ALPHA, (sources) => (sources.sessions = [asking('s1', 'first')]))
    await pass(0)
    // Two changes while the build of the first runs: one more build, after it and after the gap.
    change(ALPHA, (sources) => (sources.sessions = [asking('s1', 'second')]))
    change(ALPHA, (sources) => (sources.sessions = [asking('s1', 'third')]))
    expect(running).toBe(1)
    releaseAll()
    await pass(0)
    expect(running).toBe(0)
    await pass(SECOND)
    releaseAll()
    await pass(0)
    expect(most).toBe(1)
    expect(window.sent.filter((list) => list.projectId === ALPHA).map((list) => list.asks[0]?.text)).toEqual(['first', 'third'])
  })

  it('refuses a Project not in the list, and a call that comes from no window', async () => {
    const result = await call('asks.get', makeWindow(1), { projectId: 'gone-00000000' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('No Project with id gone-00000000')
    const noClient = await handlers.get(`${IPC_CHANNEL_PREFIX}asks.get`)!({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, { projectId: ALPHA })
    expect((noClient as IpcResult<unknown>).ok).toBe(false)
  })

  it('listens to the sources only while a window is subscribed', async () => {
    const window = makeWindow(1)
    expect(hub.listening).toBe(false)
    await asks(window, ALPHA)
    expect(hub.listening).toBe(true)
    expect(changed).not.toBeNull()
    window.destroy()
    expect(hub.listening).toBe(false)
    expect(changed).toBeNull()
    expect(hub.subscriberCount).toBe(0)
  })
})

describe('a Linked machine', () => {
  it('sees the Asks of the Projects it has access to only: a Project kept on this Machine is refused, and none of its lists is sent to it', async () => {
    localOnly = new Set([BETA])
    const own = makeWindow(1)
    const linked = makeWindow('link:machine-b/1')
    await asks(own, BETA)
    expect((await asks(linked, ALPHA)).projectId).toBe(ALPHA)
    const refused = await call('asks.get', linked, { projectId: BETA })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error).toContain(`No Project with id ${BETA}`)

    await pass(SECOND)
    change(BETA, (sources) => sources.sessions.push(asking('s2', 'Deploy the private Project?')))
    change(ALPHA, (sources) => sources.sessions.push(asking('s1', 'Which port?')))
    await pass(0)
    expect(own.sent.map((list) => list.projectId).sort()).toEqual([ALPHA, BETA].sort())
    expect(linked.sent.map((list) => list.projectId)).toEqual([ALPHA])
    expect(JSON.stringify(linked.sent)).not.toContain('private Project')

    // Made local-only while the Linked machine is subscribed: from then on it gets nothing of it.
    localOnly = new Set([BETA, ALPHA])
    await pass(SECOND)
    change(ALPHA, (sources) => (sources.sessions = []))
    await pass(0)
    expect(own.sent.at(-1)).toMatchObject({ projectId: ALPHA, asks: [] })
    expect(linked.sent.map((list) => list.projectId)).toEqual([ALPHA])
  })
})

describe('the records of the hub: «Sent» and Dismiss', () => {
  it('live through a restart of the hub, in the Project\'s data folder; nothing is written into the repository', async () => {
    const repos = snapshot(join(scratch, 'repos'))
    state.set(ALPHA, {
      ...empty(),
      tickets: [ticket(4)],
      autopilot: { last: { id: 'run-7', epic: 'worfy-memory', stop: { reason: 'no-progress', at: T0 - HOUR, detail: null } }, cutOff: null, unknownSideEffects: [] },
    })
    const window = makeWindow(1)
    const first = await asks(window, ALPHA)
    expect(first.asks.map((ask) => [ask.kind, ask.sent])).toEqual([
      ['run-failed', null],
      ['ticket', null],
    ])

    await hub.markSent(ALPHA, { epic: 'worfy-memory', num: 4 })
    hub.dismissRun(ALPHA, 'run-7')
    await pass(SECOND)
    const sent = window.sent.at(-1)!
    expect(sent.asks.map((ask) => [ask.kind, ask.sent])).toEqual([['ticket', { at: T0, state: 'sent' }]])

    const file = join(dataDir(ALPHA), 'asks.json')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      ticketAnswers: [{ epic: 'worfy-memory', num: 4, at: T0, state: 'blocked', statusAt: '2026-12-04T09:00Z', blockedReason: 'Which database?' }],
      dismissedRuns: ['run-7'],
    })

    // A new hub, as after a restart of worfy: the records come back from the file.
    window.destroy()
    hub.close()
    hub = new Hub(sources())
    const again = await asks(makeWindow(2), ALPHA)
    expect(again.asks.map((ask) => [ask.kind, ask.sent])).toEqual([['ticket', { at: T0, state: 'sent' }]])
    expect(again.revision).toBeGreaterThanOrEqual(sent.revision)

    // A day without a change of the Ticket: «Not recorded yet», built at that moment by itself.
    const later = makeWindow(3)
    await asks(later, ALPHA)
    await pass(24 * HOUR)
    expect(later.sent.at(-1)?.asks.map((ask) => ask.sent?.state)).toEqual(['not-recorded'])

    // The Ticket's Status changes (the Orchestrator recorded the answer): the mark goes.
    await pass(SECOND)
    change(ALPHA, (sources) => (sources.tickets = [ticket(4, { statusAt: '2026-12-05T13:00Z', blockedReason: 'Postgres or SQLite?' })]))
    await pass(0)
    expect(later.sent.at(-1)?.asks.map((ask) => [ask.kind, ask.sent])).toEqual([['ticket', null]])

    expect(snapshot(join(scratch, 'repos'))).toEqual(repos)
    expect(readdirSync(dataDir(ALPHA))).toEqual(['asks.json'])
  })

  it('refuses an answer to a Ticket that does not wait for the owner', async () => {
    state.set(ALPHA, { ...empty(), tickets: [ticket(5, { waits: 'team' })] })
    await expect(hub.markSent(ALPHA, { epic: 'worfy-memory', num: 5 })).rejects.toThrow('worfy-memory 05 does not wait for your answer')
    await expect(hub.markSent(ALPHA, { epic: 'worfy-memory', num: 9 })).rejects.toThrow('does not wait')
  })
})

describe("the app's sources (src/main/asks/app.ts) over stand-in parts", () => {
  it('a Session question, an Autopilot journal line, a Schedule and a PR inbox change each reach the window', async () => {
    const { askSources } = await import('../../src/main/asks/app')
    type Parts = import('../../src/main/asks/app').AppAskParts
    const sessionEvents = new Set<(sessionId: string, event: never) => void>()
    const journalLines = new Set<(event: JournalEvent) => void>()
    const prListeners = new Set<(projectId: string) => void>()
    const schedules = Object.assign(new EventEmitter<{ changed: [projectId: string] }>(), {
      list: () => [] as ReturnType<Parts['schedules']['list']>,
      stateOf: () => 'Active' as const,
      history: () => [],
    })
    let open: unknown[] = []
    let prGroups: { group: string; rows: unknown[] }[] = []
    const parts: Parts = {
      projects: () => projects,
      dataDir,
      onProjectsChange: () => () => undefined,
      sessions: {
        list: () => [{ sessionId: 's1', sdkSessionId: null, cwd: join(projects[0]!.path, 'src'), state: 'needs_permission' }],
        find: () => ({ openRequests: () => open }) as never,
        observe: (sink) => (sessionEvents.add(sink as never), () => void sessionEvents.delete(sink as never)),
      },
      workflow: { open: () => new Promise(() => undefined), close: () => Promise.resolve(false), model: () => Promise.resolve(null) } as unknown as Parts['workflow'],
      prInbox: { snapshot: (projectId) => ({ projectId, enabled: true, viewer: 'me', groups: prGroups }) as never, onChange: (listener) => (prListeners.add(listener), () => void prListeners.delete(listener)) },
      acceptance: () => new Promise(() => undefined),
      autopilot: () => Promise.resolve(null),
      journal: { onLine: (listener) => (journalLines.add(listener), () => void journalLines.delete(listener)), newest: () => Promise.resolve(null) },
      schedules: schedules as unknown as Parts['schedules'],
      now: () => Date.now(),
    }
    hub.close()
    hub = new Hub(askSources(parts))
    const window = makeWindow(1)
    expect((await asks(window, ALPHA)).asks).toEqual([])
    await pass(SECOND)

    open = [{ type: 'permission_request', requestId: 'p1', at: T0, subject: 's1', toolName: 'Bash', toolUseId: null, input: { command: 'pnpm publish' }, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'Allow' }] }]
    for (const sink of sessionEvents) sink('s1', { type: 'permission_request' } as never)
    await pass(0)
    expect(window.sent.at(-1)?.asks.map((ask) => [ask.verb, ask.text])).toEqual([['Allow', 'Bash: pnpm publish']])

    await pass(SECOND)
    for (const line of journalLines) {
      line({ kind: 'run-started', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: new Date(T0).toISOString() } as JournalEvent)
      line({ kind: 'run-stopped', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: new Date(T0).toISOString(), reason: 'main-red' } as JournalEvent)
    }
    // The start is built at once; the stop, which came while that build ran, a second later.
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual(['permission', 'run-failed'])

    await pass(SECOND)
    prGroups = [
      { group: 'needs-review', rows: [{}, {}] },
      { group: 'ready', rows: [{}] },
    ]
    for (const listener of prListeners) listener(ALPHA)
    await pass(0)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.text)).toContain('2 PRs need you')

    await pass(SECOND)
    schedules.list = () => [{ id: 'sch-1', name: 'Nightly audit', projectId: ALPHA, paused: null, consent: null }] as never
    ;(schedules as unknown as { stateOf: () => string }).stateOf = () => 'Needs Accept'
    schedules.emit('changed', ALPHA)
    await pass(0)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual(['permission', 'run-failed', 'pull-requests', 'schedule-accept'])
    // Beta heard none of it.
    expect(window.sent.every((list) => list.projectId === ALPHA)).toBe(true)

    window.destroy()
    expect(sessionEvents.size + journalLines.size + prListeners.size + schedules.listenerCount('changed')).toBe(0)
  })
})
