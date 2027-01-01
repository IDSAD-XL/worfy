// The hub of Asks through its channel (worfy-project-panel ticket 04; spec, Seam 2): src/main/ipc/asks.ts registered
// through registerIpc (the wrapper the app uses) over a mocked `electron`, with the hub (src/main/asks/hub.ts) over
// stand-in sources that tell it of their changes, as the app's do (src/main/asks/sources.ts, tested at the end over stand-in
// parts of the app). What a window sees: a change of a source changes its list; the same list is never sent twice; a
// Project's list is built at most once a second; a Linked machine's client sees the Asks of the Projects it has access
// to only; «Sent» and Dismiss live through a restart of the hub in the Project's data folder, and nothing is written into
// the Project's repository. The clock is a fake one: the second between builds is the app's own.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { EventEmitter } from 'node:events'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptanceQueue } from '../../src/shared/acceptance/queue'
import type { AgentEvent } from '../../src/shared/agent/events'
import { askListSchema, type AskList, type AskSourceSession } from '../../src/shared/asks/asks'
import type { JournalEvent } from '../../src/shared/autopilot/journal'
import type { AcceptanceState } from '../../src/shared/ipc/acceptance'
import type { AutopilotState } from '../../src/shared/ipc/autopilot'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { Ticket } from '../../src/shared/workflow/types'
import type { AsksHub, AsksHubSources, ProjectAskSources } from '../../src/main/asks/hub'
import { answerText } from '../../src/shared/polls/answer'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { on: () => undefined, getPath: () => tmpdir(), isPackaged: false, getAppPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

/** How many reads of a transcript go on: they are of the disk, beside the fake clock. */
const disk = vi.hoisted(() => ({ reads: 0 }))
vi.mock('../../src/main/claude-home/tail', async (original) => {
  const tail = await original<typeof import('../../src/main/claude-home/tail')>()
  const counted =
    <A extends unknown[], R>(read: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      disk.reads += 1
      try {
        return await read(...args)
      } finally {
        disk.reads -= 1
      }
    }
  return { ...tail, readNewLines: counted(tail.readNewLines), lastLinesOf: counted(tail.lastLinesOf) }
})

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
  poll: null,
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

  it('a window refused as the sources could not be read gets the first list there is, once (worfy-polish ticket 518)', async () => {
    hub.close()
    let broken = true
    hub = new Hub({ ...sources(), read: () => (broken ? Promise.reject(new Error('EBUSY')) : Promise.resolve(state.get(ALPHA) ?? empty())) })
    const window = makeWindow(1)
    await expect(asks(window, ALPHA)).rejects.toThrow('could not be read')
    broken = false
    change(ALPHA, (each) => each.sessions.push(asking('s1', 'Which way?')))
    await pass(2 * SECOND)
    expect(window.sent.filter((list) => list.projectId === ALPHA).map((list) => list.asks.map((ask) => ask.text))).toEqual([['Which way?']])
    changed!(ALPHA)
    await pass(2 * SECOND)
    expect(window.sent.filter((list) => list.projectId === ALPHA)).toHaveLength(1)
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
      ticketAnswers: [{ epic: 'worfy-memory', num: 4, at: T0, state: 'blocked', statusAt: '2026-12-04T09:00Z', blockedReason: 'Which database?', asked: null }],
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

  it('keeps what the Ticket asked with the answer: the next question is asked, not «Sent»; a record without it reads as before (worfy-polish ticket 495)', async () => {
    state.set(ALPHA, { ...empty(), tickets: [ticket(4, { question: 'Which store?' }), ticket(5, { action: 'Create the key' })] })
    const window = makeWindow(1)
    await asks(window, ALPHA)
    await hub.markSent(ALPHA, { epic: 'worfy-memory', num: 4 })
    await hub.markSent(ALPHA, { epic: 'worfy-memory', num: 5 })
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.sent?.state)).toEqual(['sent', 'sent'])
    const file = join(dataDir(ALPHA), 'asks.json')
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { ticketAnswers: { num: number; asked?: string | null }[]; dismissedRuns: string[] }
    expect(kept.ticketAnswers.map((answer) => [answer.num, answer.asked])).toEqual([[4, 'Which store?'], [5, 'Create the key']])

    change(ALPHA, (sources) => (sources.tickets = [ticket(4, { question: 'Postgres of which version?' }), ticket(5, { action: 'Create the key' })]))
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => [ask.text, ask.sent?.state])).toEqual([['Postgres of which version?', undefined], ['Create the key', 'sent']])
    // The answer whose question is gone leaves the file with the next one sent.
    await hub.markSent(ALPHA, { epic: 'worfy-memory', num: 5 })
    expect((JSON.parse(readFileSync(file, 'utf8')) as typeof kept).ticketAnswers.map((answer) => answer.num)).toEqual([5])

    // The file of an older worfy: no `asked`.
    window.destroy()
    hub.close()
    writeFileSync(file, JSON.stringify({ ...kept, ticketAnswers: kept.ticketAnswers.map((answer) => ({ ...answer, asked: undefined })) }))
    hub = new Hub(sources())
    expect((await asks(makeWindow(2), ALPHA)).asks.map((ask) => ask.sent?.state)).toEqual(['sent', 'sent'])
  })

  it('keeps «Sent» of Ticket 0 through a restart of the hub too (worfy-polish ticket 543)', async () => {
    change(ALPHA, (sources) => {
      sources.tickets = [ticket(0)]
    })
    const window = makeWindow(1)
    expect((await asks(window, ALPHA)).asks.map((ask) => ask.target)).toEqual([{ kind: 'ticket', epic: 'worfy-memory', num: 0 }])
    expect(await call('asks.answerSent', window, { projectId: ALPHA, epic: 'worfy-memory', num: 0 })).toEqual({ ok: true, value: undefined })
    hub.close()
    hub = new Hub(sources())
    expect((await asks(makeWindow(2), ALPHA)).asks.map((ask) => ask.sent?.state)).toEqual(['sent'])
  })

  it('asks.answerSent from a window keeps «Sent» (worfy-project-panel ticket 07); a Project kept on this Machine does not exist for a Linked machine', async () => {
    localOnly = new Set([BETA])
    state.set(ALPHA, { ...empty(), tickets: [ticket(4)] })
    state.set(BETA, { ...empty(), tickets: [ticket(4)] })
    const window = makeWindow(1)
    expect((await asks(window, ALPHA)).asks.map((ask) => [ask.kind, ask.sent])).toEqual([['ticket', null]])

    expect(await call('asks.answerSent', window, { projectId: ALPHA, epic: 'worfy-memory', num: 4 })).toEqual({ ok: true, value: undefined })
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => [ask.kind, ask.sent])).toEqual([['ticket', { at: T0, state: 'sent' }]])

    const linked = makeWindow('link:machine-b/1')
    const refused = await call('asks.answerSent', linked, { projectId: BETA, epic: 'worfy-memory', num: 4 })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error).toContain(`No Project with id ${BETA}`)
    const notWaiting = await call('asks.answerSent', window, { projectId: ALPHA, epic: 'worfy-memory', num: 9 })
    expect(notWaiting.ok).toBe(false)
    expect(JSON.parse(readFileSync(join(dataDir(ALPHA), 'asks.json'), 'utf8')).ticketAnswers).toHaveLength(1)
  })

  it("asks.dismissRun from a window keeps the Dismiss (worfy-project-panel ticket 08): the failed Run's Ask goes, and does not come back after a restart of the hub", async () => {
    localOnly = new Set([BETA])
    const failed = { ...empty(), autopilot: { last: { id: 'run-7', epic: 'worfy-memory', stop: { reason: 'main-red' as const, at: T0 - HOUR, detail: null } }, cutOff: null, unknownSideEffects: [] } }
    state.set(ALPHA, failed)
    state.set(BETA, failed)
    const window = makeWindow(1)
    expect((await asks(window, ALPHA)).asks.map((ask) => [ask.kind, ask.id])).toEqual([['run-failed', 'run:run-7:failed']])

    expect(await call('asks.dismissRun', window, { projectId: ALPHA, runId: 'run-7' })).toEqual({ ok: true, value: undefined })
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks).toEqual([])
    expect(JSON.parse(readFileSync(join(dataDir(ALPHA), 'asks.json'), 'utf8')).dismissedRuns).toEqual(['run-7'])

    window.destroy()
    hub.close()
    hub = new Hub(sources())
    expect((await asks(makeWindow(2), ALPHA)).asks).toEqual([])

    const linked = makeWindow('link:machine-b/1')
    const refused = await call('asks.dismissRun', linked, { projectId: BETA, runId: 'run-7' })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error).toContain(`No Project with id ${BETA}`)
  })

  it('takes the answer to a question of a Ticket with a check that waits, and leaves the check; a Linked machine sees both (worfy-polish ticket 565)', async () => {
    const check = { index: 1, text: 'The list opens', checked: false, manual: true, needs: null, evidence: [], errors: [], line: 9, state: 'not-verified' as const, reason: 'no evidence' }
    const both = ticket(4, { question: 'Which store?', evidence: [check] })
    const readyToCheck = acceptanceQueue([{ projectId: ALPHA, name: 'alpha', model: { tickets: [both] } }], { now: T0 }).find((group) => group.group === 'ready')!.rows
    state.set(ALPHA, { ...empty(), tickets: [both, ticket(5, { action: 'Pass item 1', evidence: [check] })], readyToCheck })
    const window = makeWindow(1)
    const linked = makeWindow('link:machine-b/1')
    const seen = (list: AskList | undefined) => list?.asks.map((ask) => [ask.text, ask.sent?.state ?? null])
    const before = [['Which store?', null], ['1 check is ready', null]]
    expect(seen(await asks(window, ALPHA))).toEqual(before)
    expect(seen(await asks(linked, ALPHA))).toEqual(before)

    expect(await call('asks.answerSent', window, { projectId: ALPHA, epic: 'worfy-memory', num: 4 })).toEqual({ ok: true, value: undefined })
    await pass(SECOND)
    const after = [['Which store?', 'sent'], ['1 check is ready', null]]
    expect(seen(window.sent.at(-1))).toEqual(after)
    expect(seen(linked.sent.at(-1))).toEqual(after)
    // The Ticket whose Action is its check has no Ask of its own to answer.
    await expect(hub.markSent(ALPHA, { epic: 'worfy-memory', num: 5 })).rejects.toThrow('worfy-memory 05 does not wait for your answer')
  })

  it('refuses an answer to a Ticket that does not wait for the owner', async () => {
    state.set(ALPHA, { ...empty(), tickets: [ticket(5, { waits: 'team' })] })
    await expect(hub.markSent(ALPHA, { epic: 'worfy-memory', num: 5 })).rejects.toThrow('worfy-memory 05 does not wait for your answer')
    await expect(hub.markSent(ALPHA, { epic: 'worfy-memory', num: 9 })).rejects.toThrow('does not wait')
  })
})

describe("the hub's sources (src/main/asks/sources.ts) over stand-in parts of the app", () => {
  type Parts = import('../../src/main/asks/sources').AppAskParts
  type WorkflowSubscriber = import('../../src/main/workflow/watch').WorkflowSubscriber
  type SessionInfo = ReturnType<Parts['sessions']['list']>[number]

  /** Stand-ins for the parts of the app, and the handles a test drives them by. */
  function standIns() {
    const sessionEvents = new Set<(sessionId: string, event: never) => void>()
    const journalLines = new Set<(event: JournalEvent) => void>()
    const prListeners = new Set<(projectId: string) => void>()
    const autopilotListeners = new Set<(projectId: string) => void>()
    const nodeListeners = new Set<(projectId: string) => void>()
    const workflow = new Map<string, WorkflowSubscriber>()
    const tickets = new Map<string, Ticket[]>()
    const modelErrors = new Map<string, { code: string; message: string }>()
    const store = Object.assign(new EventEmitter<{ changed: [projectId: string] }>(), {
      list: () => {
        h.scheduleReads += 1
        return h.schedules
      },
      stateOf: () => h.scheduleState,
      history: () => {
        h.historyReads += 1
        return h.runs
      },
    })
    const h = {
      sessions: [{ sessionId: 's1', sdkSessionId: null, cwd: join(projects[0]!.path, 'src'), state: 'idle' }] as SessionInfo[],
      /** The open requests of Session s1. */
      open: [] as unknown[],
      prGroups: [] as { group: string; rows: unknown[] }[],
      autopilot: null as AutopilotState | null,
      schedules: [] as unknown[],
      /** The history of every Schedule, newest first. */
      runs: [] as unknown[],
      scheduleState: 'Active',
      scheduleReads: 0,
      historyReads: 0,
      acceptance: null as ((state: AcceptanceState) => void) | null,
      acceptanceLeft: 0,
      /** The views of the Session Nodes (src/main/agent/node-sessions.ts), and the Nodes archived. */
      views: [] as Record<string, unknown>[],
      archived: new Set<string>(),
      /** The names of the Nodes, by Session; how often one was asked for; whether the layout can be read. */
      names: new Map<string, string>(),
      nameReads: 0,
      layoutUnread: false,
      /** The live background tasks of each Session. */
      tasks: [] as { taskId: string; taskType: string | null; description: string | null }[],
      /** The messages in the queue of Session s1. */
      queue: [] as { id: string; text: string; own?: true; run?: string }[],
      /** The Sessions that have no history to read. */
      others: new Set<string>(),
      /** The transcript of each Session is `<id>.jsonl` here; how often one was asked for. */
      transcripts: scratch,
      transcriptReads: 0,
      nodesChanged: (projectId: string) => {
        for (const listener of nodeListeners) listener(projectId)
      },
      session: (sessionId: string, event: object) => {
        for (const sink of sessionEvents) sink(sessionId, event as never)
      },
      line: (event: object) => {
        for (const listener of journalLines) listener(event as JournalEvent)
      },
      pr: (projectId: string) => {
        for (const listener of prListeners) listener(projectId)
      },
      autopilotChanged: (projectId: string) => {
        for (const listener of autopilotListeners) listener(projectId)
      },
      /** A Ticket file of the Project changed: the workflow hub tells its subscribers. */
      ticketsChanged: (root: string, next: Ticket[]) => {
        tickets.set(root, next)
        modelErrors.delete(root)
        workflow.get(root)?.send({} as never)
      },
      /** `epic-status` failed on the Project: the model has the reason and no Tickets (src/main/workflow/reader.ts, readCheckout). */
      ticketsUnread: (root: string) => {
        tickets.set(root, [])
        modelErrors.set(root, { code: 'timeout', message: 'epic-status did not answer in time' })
        workflow.get(root)?.send({} as never)
      },
      scheduleChanged: (projectId: string) => store.emit('changed', projectId),
      listeners: () => sessionEvents.size + journalLines.size + prListeners.size + autopilotListeners.size + nodeListeners.size + workflow.size + store.listenerCount('changed'),
      parts: undefined as unknown as Parts,
    }
    const listen =
      <T>(set: Set<T>) =>
      (listener: T) => {
        set.add(listener)
        return () => void set.delete(listener)
      }
    h.parts = {
      projects: () => projects,
      dataDir,
      onProjectsChange: () => () => undefined,
      sessions: {
        list: () => h.sessions,
        find: (id: string) => (id === 's1' ? ({ openRequests: () => h.open, backgroundTasks: () => h.tasks, queued: () => ({ items: h.queue, paused: h.queue.length > 0 }) } as never) : id === 'p1' ? ({ openRequests: () => [], backgroundTasks: () => h.tasks, queued: () => ({ items: [], paused: false }) } as never) : undefined),
        observe: listen(sessionEvents as Set<never>),
      },
      workflow: {
        open: (root: string, subscriber: WorkflowSubscriber) => {
          workflow.set(root, subscriber)
          return Promise.resolve({ tickets: tickets.get(root) ?? [] } as never)
        },
        close: (root: string) => Promise.resolve(workflow.delete(root)),
        model: (root: string) => Promise.resolve({ tickets: tickets.get(root) ?? [], error: modelErrors.get(root) ?? null } as never),
      } as unknown as Parts['workflow'],
      prInbox: { snapshot: (projectId) => ({ projectId, enabled: true, viewer: 'me', groups: h.prGroups }) as never, onChange: listen(prListeners) },
      acceptance: () =>
        Promise.resolve({
          subscribe: (_id: string, send: (state: AcceptanceState) => void) => {
            h.acceptance = send
            return Promise.resolve({ groups: [] } as unknown as AcceptanceState)
          },
          unsubscribe: () => {
            h.acceptanceLeft += 1
            return true
          },
        }),
      autopilot: (projectId) => Promise.resolve(h.autopilot?.projectId === projectId ? h.autopilot : null),
      onAutopilotChange: listen(autopilotListeners),
      journal: { onLine: listen(journalLines), newest: () => Promise.resolve(null) },
      schedules: store as unknown as Parts['schedules'],
      nodes: {
        list: (projectId) => h.views.filter((view) => view.projectId === projectId) as never,
        archived: (_projectId, nodeId) => h.archived.has(nodeId),
        name: (_projectId, sessionId) => {
          h.nameReads += 1
          if (h.layoutUnread) throw new Error('layout.json is not JSON')
          return h.names.get(sessionId) ?? null
        },
        onChange: listen(nodeListeners),
      },
      pollHistory: (sessionId) =>
        h.others.has(sessionId)
          ? null
          : {
              transcript: () => {
                h.transcriptReads += 1
                const path = join(h.transcripts, `${sessionId}.jsonl`)
                return Promise.resolve(existsSync(path) ? path : null)
              },
            },
      now: () => Date.now(),
    }
    return h
  }

  /**
   * A hub over the stand-ins, a window subscribed to alpha's Asks, and two seconds passed: the first models of the
   * workflow hub, which come right after the first builds, are built a second later.
   */
  async function start(h: ReturnType<typeof standIns>): Promise<{ window: FakeWindow; first: AskList }> {
    const { askSources } = await import('../../src/main/asks/sources')
    hub.close()
    hub = new Hub(askSources(h.parts))
    const window = makeWindow(1)
    const first = await asks(window, ALPHA)
    await pass(2 * SECOND)
    return { window, first }
  }

  const PERMISSION = { type: 'permission_request', requestId: 'p1', subject: 's1', toolName: 'Bash', toolUseId: null, input: { command: 'pnpm publish' }, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'Allow' }] }

  it('a Session question, an Autopilot journal line, a Schedule and a PR inbox change each reach the window', async () => {
    const h = standIns()
    const { window, first } = await start(h)
    expect(first.asks).toEqual([])
    expect(window.sent).toEqual([])

    h.open = [PERMISSION]
    h.session('s1', { type: 'permission_request' })
    await pass(0)
    expect(window.sent.at(-1)?.asks.map((ask) => [ask.verb, ask.text])).toEqual([['Allow', 'Bash: pnpm publish']])

    await pass(SECOND)
    h.line({ kind: 'run-started', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: new Date(T0).toISOString() })
    h.line({ kind: 'run-stopped', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: new Date(T0).toISOString(), reason: 'main-red' })
    // The start is built at once; the stop, which came while that build ran, a second later.
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual(['permission', 'run-failed'])

    await pass(SECOND)
    h.prGroups = [
      { group: 'needs-review', rows: [{}, {}] },
      { group: 'ready', rows: [{}] },
    ]
    h.pr(ALPHA)
    await pass(0)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.text)).toContain('2 PRs need you')

    await pass(SECOND)
    h.schedules = [{ id: 'sch-1', name: 'Nightly audit', projectId: ALPHA, paused: null, consent: null }]
    h.scheduleState = 'Needs Accept'
    h.scheduleChanged(ALPHA)
    await pass(0)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual(['permission', 'run-failed', 'pull-requests', 'schedule-accept'])
    // Beta heard none of it.
    expect(window.sent.every((list) => list.projectId === ALPHA)).toBe(true)

    window.destroy()
    expect(h.listeners()).toBe(0)
    expect(h.acceptanceLeft).toBe(1)
  })

  it("a Run continued after a restart takes its stop back: the window's run-failed Ask goes", async () => {
    const h = standIns()
    const { window } = await start(h)

    h.line({ kind: 'run-started', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: new Date(T0).toISOString() })
    h.line({ kind: 'run-stopped', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: new Date(T0).toISOString(), reason: 'main-red' })
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual(['run-failed'])

    // worfy restarted and went on with the same Run: nothing waits for the human any more.
    await pass(SECOND)
    h.line({ kind: 'run-continued', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: new Date().toISOString(), after: 'update' })
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual([])
  })

  it('a request whose event carries no time is dated when first seen: an unrelated event after it sends nothing', async () => {
    const h = standIns()
    const { window } = await start(h)
    // As main sends them: no `at` (only the renderer stamps one).
    h.open = [PERMISSION]
    h.session('s1', { type: 'permission_request' })
    await pass(0)
    expect(window.sent).toHaveLength(1)
    const since = window.sent[0]!.asks[0]!.since
    expect(since).toBe(Date.now())

    // Later: another Session's state, a PR inbox read and a journal line of the Project, none of which changes an Ask.
    await pass(5 * SECOND)
    h.session('s2', { type: 'state', state: 'busy', error: null })
    h.pr(ALPHA)
    h.line({ kind: 'wave-sent', run: 'run-1', project: ALPHA, epic: 'worfy-memory', at: new Date().toISOString() })
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)).toBeGreaterThan(2)
    expect(window.sent).toHaveLength(1)

    // Answered: the request goes, and a new one with the same id is a new Ask with its own time.
    h.open = []
    h.session('s1', { type: 'permission_resolved', requestId: 'p1', decision: 'allow' })
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks).toEqual([])
    await pass(3 * SECOND)
    h.open = [PERMISSION]
    h.session('s1', { type: 'permission_request' })
    await pass(0)
    expect(window.sent.at(-1)?.asks[0]?.since).toBe(Date.now())
    expect(window.sent.at(-1)?.asks[0]?.since).toBeGreaterThan(since!)
  })

  it('a Session in a git worktree outside the root is of its Project; one in another repository made in that folder later is not (worfy-polish 296)', async () => {
    const git = (at: string, ...args: string[]): void => {
      execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-C', at, ...args], { stdio: 'pipe' })
    }
    const root = projects[0]!.path
    const beside = join(scratch, 'beside')
    git(root, 'init', '-q')
    git(root, 'commit', '-q', '--allow-empty', '-m', 'init')
    git(root, 'worktree', 'add', '-q', '-b', 'beside', beside)
    const h = standIns()
    h.sessions[0] = { ...h.sessions[0]!, cwd: beside }
    h.open = [PERMISSION]
    const { window, first } = await start(h)
    expect(first.asks.map((ask) => ask.text)).toEqual(['Bash: pnpm publish'])

    git(root, 'worktree', 'remove', '--force', beside)
    mkdirSync(beside)
    git(beside, 'init', '-q')
    h.session('s1', { type: 'init', sdkSessionId: 's1', cwd: beside })
    await pass(2 * SECOND)
    expect(window.sent.at(-1)?.asks).toEqual([])

    // A worktree of beta in the same folder: the Session's `init` alone brings the Ask to beta.
    const last = (projectId: string) => window.sent.filter((list) => list.projectId === projectId).at(-1)?.asks.map((ask) => ask.text)
    expect((await asks(window, BETA)).asks).toEqual([])
    await pass(2 * SECOND)
    const other = projects[1]!.path
    git(other, 'init', '-q')
    git(other, 'commit', '-q', '--allow-empty', '-m', 'init')
    removeTestTree(beside)
    git(other, 'worktree', 'add', '-q', '-b', 'beside', beside)
    h.session('s1', { type: 'init', sdkSessionId: 's1', cwd: beside })
    await pass(2 * SECOND)
    expect(last(BETA)).toEqual(['Bash: pnpm publish'])
    expect(last(ALPHA)).toEqual([])
  })

  // worfy-polish ticket 518: one unreadable file is no reason to hide a permission request.
  it.each<[string, (parts: Parts, fail: () => never) => Partial<Parts>]>([
    ['the journal of Autopilot', (parts, fail) => ({ journal: { ...parts.journal, newest: async () => fail() } })],
    ['the state of Autopilot', (_parts, fail) => ({ autopilot: async () => fail() })],
    ['the Tickets', (parts, fail) => ({ workflow: { ...parts.workflow, model: async () => fail() } })],
    ['the Schedules', (parts, fail) => ({ schedules: Object.assign(Object.create(parts.schedules) as Parts['schedules'], { list: fail }) })],
    ['the pull requests', (parts, fail) => ({ prInbox: { ...parts.prInbox, snapshot: fail } })],
    ['the layout', (parts, fail) => ({ nodes: { ...parts.nodes!, archived: fail } })],
    ['the Acceptance service', (_parts, fail) => ({ acceptance: async () => ({ subscribe: async () => fail(), unsubscribe: () => true }) })],
  ])('%s cannot be read: the other sources give their Asks, and the log says why', async (_name, broken) => {
    const h = standIns()
    h.open = [PERMISSION]
    h.views = [
      { projectId: ALPHA, nodeId: 'n1', kind: 'product', sessionId: 's1', state: 'idle' },
      { projectId: ALPHA, nodeId: 'n2', sessionId: 's2', state: 'closed', restart: { at: T0, reason: 'worfy was restarted' } },
    ]
    h.sessions[0] = { ...h.sessions[0]!, sessionId: 's1' }
    h.parts.sessions.find = (id: string) => (id === 's1' ? ({ openRequests: () => h.open, backgroundTasks: () => [] } as never) : undefined)
    const told: unknown[] = []
    h.parts = { ...h.parts, ...broken(h.parts, () => { throw new Error('EACCES') }), log: (_message, error) => told.push((error as Error).message) }
    const { first } = await start(h)
    expect(first.asks.map((ask) => ask.kind)).toEqual(['permission', 'session-cut-off'])
    if (_name !== 'the pull requests') expect(told).toContain('EACCES')
    // Of these four an Ask may be missing that a phone would show, so nobody may take it for gone (worfy-mobile ticket 19).
    expect(hub.whole(ALPHA)).toBe(!['the journal of Autopilot', 'the state of Autopilot', 'the Tickets', 'the Schedules'].includes(_name))
  })

  // A Ticket whose branch was not read has the status of the checkout, so its own Ask is missing (worfy-mobile ticket 19).
  it('a Ticket whose branch could not be read: the list does not say that it is whole', async () => {
    const h = standIns()
    const model = h.parts.workflow.model
    const ticket = { epic: 'demo', num: 7, title: 'Seven', state: 'open', unreadBranch: 'demo/7' }
    h.parts.workflow = { ...h.parts.workflow, model: async (root: string) => ({ ...(await model(root)), tickets: [ticket] }) as never }
    await start(h)
    expect(hub.whole(ALPHA)).toBe(false)
  })

  it('a journal the system refuses to read: an older run stands for the newest one, and the list does not say that it is whole', async () => {
    const h = standIns()
    h.parts = { ...h.parts, journal: { ...h.parts.journal, newest: async (_projectId: string, leftOut?: (run: string) => void) => (leftOut?.('run-2'), null) } }
    await start(h)
    expect(hub.whole(ALPHA)).toBe(false)
  })

  it("the journal of Autopilot is read again at the next build after a read that failed (worfy-polish ticket 518)", async () => {
    const h = standIns()
    let broken = true
    const failed = [{ at: new Date(T0).toISOString(), run: 'run-1', project: ALPHA, epic: 'demo', kind: 'run-stopped', reason: 'turn-error' }] as unknown as JournalEvent[]
    h.parts = { ...h.parts, log: () => undefined, journal: { ...h.parts.journal, newest: () => (broken ? Promise.reject(new Error('EBUSY')) : Promise.resolve(failed)) } }
    const { window, first } = await start(h)
    expect(first.asks).toEqual([])
    broken = false
    h.pr(ALPHA)
    await pass(2 * SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual(['run-failed'])
  })

  it("a Session's `state: error` gives its Resume Ask with the event's words; one already in error is dated when first seen", async () => {
    const h = standIns()
    h.sessions.push({ sessionId: 's3', sdkSessionId: null, cwd: projects[0]!.path, state: 'error' })
    const { window, first } = await start(h)
    expect(first.asks.map((ask) => [ask.kind, ask.text, ask.since])).toEqual([['session-error', 'The Session stopped with an error', T0]])

    h.sessions[0] = { ...h.sessions[0]!, state: 'error' }
    h.session('s1', { type: 'state', state: 'error', error: 'The process exited with code 1', at: T0 + 500 })
    await pass(0)
    expect(window.sent.at(-1)?.asks.map((ask) => [ask.kind, ask.text, ask.since])).toEqual([
      ['session-error', 'The Session stopped with an error', T0],
      ['session-error', 'The process exited with code 1', T0 + 500],
    ])

    // Sent once: a later build for nothing else sends nothing.
    const count = window.sent.length
    await pass(3 * SECOND)
    h.pr(ALPHA)
    await pass(SECOND)
    expect(window.sent).toHaveLength(count)
  })

  it('a change of a Ticket file, through the workflow hub, gives the Ticket Ask', async () => {
    const h = standIns()
    const { window } = await start(h)
    h.ticketsChanged(projects[0]!.path, [ticket(4)])
    await pass(0)
    expect(window.sent.at(-1)?.asks.map((ask) => [ask.verb, ask.kind, ask.text])).toEqual([['Answer', 'ticket', 'Which database?']])
  })

  it('while the Tickets cannot be read the Ticket Asks stay as they were, and the first good read replaces them; before any good read there are none (worfy-polish ticket 428)', async () => {
    const h = standIns()
    const root = projects[0]!.path
    const { window } = await start(h)
    h.ticketsUnread(root)
    await pass(SECOND)
    expect((await asks(window, ALPHA)).asks).toEqual([])

    h.ticketsChanged(root, [ticket(4)])
    await pass(SECOND)
    const before = (await asks(window, ALPHA)).asks
    expect(before.map((ask) => ask.id)).toEqual(['ticket:worfy-memory/04:answer'])
    const count = window.sent.length
    h.ticketsUnread(root)
    await pass(SECOND)
    // The same Asks: nothing is sent, and a list for another reason has them too.
    expect(window.sent).toHaveLength(count)
    h.open = [PERMISSION]
    h.session('s1', { type: 'permission_request' })
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual(['permission', 'ticket'])

    h.ticketsChanged(root, [ticket(5)])
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.id)).toEqual(['session:s1:request:p1', 'ticket:worfy-memory/05:answer'])
    h.ticketsChanged(root, [])
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual(['permission'])
  })

  it('a Ticket with a Question, one with an Action and an old one each give their form; a Ticket blocked without Waits: gives no Ask (worfy-polish ticket 220)', async () => {
    const h = standIns()
    const { window } = await start(h)
    h.ticketsChanged(projects[0]!.path, [
      ticket(4, { question: 'Postgres or SQLite?', options: ['Postgres (recommended)', 'SQLite'] }),
      ticket(5, { action: 'Open the Acceptance view and pass item 2' }),
      ticket(6),
      ticket(7, { waits: null, blockedReason: 'waits for the 0.5 release' }),
    ])
    await pass(0)
    const list = askListSchema.parse(window.sent.at(-1))
    expect(list.asks.map((ask) => [ask.target, ask.form, ask.text])).toEqual([
      [{ kind: 'ticket', epic: 'worfy-memory', num: 4 }, 'question', 'Postgres or SQLite?'],
      [{ kind: 'ticket', epic: 'worfy-memory', num: 5 }, 'action', 'Open the Acceptance view and pass item 2'],
      [{ kind: 'ticket', epic: 'worfy-memory', num: 6 }, 'legacy', 'Which database?'],
    ])
  })

  it('a check in Ready to check of Acceptance gives the Accept Ask of its Project only', async () => {
    const h = standIns()
    const { window } = await start(h)
    h.acceptance?.({ groups: [{ group: 'ready', rows: [{ kind: 'ticket', ticket: { projectId: ALPHA } }] }] } as unknown as AcceptanceState)
    await pass(0)
    expect(window.sent.map((list) => [list.projectId, list.asks.map((ask) => [ask.verb, ask.text])])).toEqual([[ALPHA, [['Accept', '1 check is ready']]]])
  })

  it('a Run a restart cut off gives its Resume Ask from the Autopilot state, without a journal line', async () => {
    const h = standIns()
    const { window } = await start(h)
    h.autopilot = { projectId: ALPHA, run: 'run-3', epic: 'worfy-memory', status: 'stopped', cutOff: { at: T0 - HOUR, after: 'quit' } } as unknown as AutopilotState
    h.autopilotChanged(ALPHA)
    await pass(0)
    expect(window.sent.at(-1)?.asks.map((ask) => [ask.kind, ask.text, ask.target])).toEqual([['run-cut-off', 'Cut off when worfy quit', { kind: 'run', runId: 'run-3', epic: 'worfy-memory' }]])
  })

  it('a cut-off Run that goes on by itself asks nobody; once it did not go it asks (worfy-polish ticket 287)', async () => {
    const h = standIns()
    const { window } = await start(h)
    const say = async (goesOn: boolean) => {
      h.autopilot = { projectId: ALPHA, run: 'run-3', epic: 'worfy-memory', status: 'stopped', cutOff: { at: T0 - HOUR, after: 'quit', ...(goesOn ? { goesOn: true } : {}) } } as unknown as AutopilotState
      h.autopilotChanged(ALPHA)
      await pass(SECOND)
    }
    await say(true)
    expect(window.sent.flatMap((list) => list.asks)).toEqual([])
    await say(false)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual(['run-cut-off'])
  })

  it('reads the Schedules and their history once, and again only after the store says they changed', async () => {
    const h = standIns()
    h.schedules = [{ id: 'sch-1', name: 'Nightly audit', projectId: ALPHA, paused: null, consent: null }]
    const { window } = await start(h)
    const reads = h.scheduleReads
    const histories = h.historyReads
    expect(reads).toBeGreaterThan(0)
    expect(histories).toBeGreaterThan(0)
    for (let n = 0; n < 3; n++) {
      h.pr(ALPHA)
      h.pr(BETA)
      await pass(SECOND)
    }
    expect(hub.builds.get(ALPHA)).toBeGreaterThan(3)
    expect([h.scheduleReads, h.historyReads]).toEqual([reads, histories])
    h.schedules = [{ id: 'sch-2', name: 'Weekly report', projectId: ALPHA, paused: null, consent: null }]
    h.scheduleState = 'Needs Accept'
    h.scheduleChanged(ALPHA)
    await pass(0)
    expect([h.scheduleReads, h.historyReads]).toEqual([reads + 1, histories + 1])
    expect(window.sent.at(-1)?.asks.map((ask) => ask.title)).toEqual(['Weekly report'])
  })

  it.each([
    ['another Project than its Schedule has now goes without its reason', { projectId: BETA }, 'Paused after 3 failed runs'],
    ['the Project of its Schedule goes with its reason', { projectId: ALPHA }, 'git fetch failed'],
    ['a Project its old line does not name goes with its reason', {}, 'git fetch failed'],
  ])('the Ask of a Schedule paused after a run in %s (worfy-polish ticket 465)', async (_name, line, text) => {
    const h = standIns()
    h.schedules = [{ id: 'sch-1', name: 'Nightly audit', projectId: ALPHA, paused: { kind: 'failures' }, consent: null }]
    h.runs = [{ id: 'run-1', plannedAt: T0 - SECOND, endedAt: T0, outcome: { kind: 'error', reason: 'git fetch failed' }, ...line }]
    h.scheduleState = 'Paused'
    const { window } = await start(h)
    expect((await asks(window, ALPHA)).asks).toEqual([expect.objectContaining({ kind: 'schedule-paused', title: 'Nightly audit', text, since: T0 })])
  })

  it('a Session Node a restart cut off gives its Resume Ask (Continue) from its view, until its Session starts again (worfy-project-panel ticket 08)', async () => {
    const h = standIns()
    const { window } = await start(h)
    const view = { projectId: ALPHA, nodeId: 'node-r', vendor: 'claude', sessionId: 'r1', sdkSessionId: 'r1', state: 'closed', error: null, cwd: projects[0]!.path, model: null, version: 3 }
    h.views = [{ ...view, restart: { at: T0 - HOUR, reason: 'Cut off more than an hour before the start' } }]
    h.nodesChanged(ALPHA)
    await pass(0)
    expect(window.sent.at(-1)?.asks.map((ask) => [ask.verb, ask.kind, ask.text, ask.since, ask.target, ask.answerHere])).toEqual([
      ['Resume', 'session-cut-off', 'Cut off more than an hour before the start', T0 - HOUR, { kind: 'session', sessionId: 'r1' }, true],
    ])

    // Archived it asks for nothing, brought back it does again (worfy-polish ticket 332).
    for (const archived of [true, false]) {
      await pass(SECOND)
      if (archived) h.archived.add('node-r')
      else h.archived.delete('node-r')
      h.nodesChanged(ALPHA)
      await pass(0)
      expect(window.sent.at(-1)?.asks).toHaveLength(archived ? 0 : 1)
    }

    // Continue: the Session runs again, its view has no `restart`.
    await pass(SECOND)
    h.views = [{ ...view, state: 'busy', version: 4 }]
    h.sessions.push({ sessionId: 'r1', sdkSessionId: 'r1', cwd: projects[0]!.path, state: 'busy' })
    h.nodesChanged(ALPHA)
    await pass(0)
    expect(window.sent.at(-1)?.asks).toEqual([])
  })

  it('a Product Session that ended its turn asks for an answer with its topic and its last message; not while its Subagent works, after the owner wrote, or once archived (ticket 08)', async () => {
    const { mindMapToolUseName } = await import('../../src/shared/product/tools')
    const h = standIns()
    h.views = [{ projectId: ALPHA, nodeId: 'node-p', vendor: 'claude', kind: 'product', sessionId: 'p1', sdkSessionId: 'p1', state: 'busy', error: null, cwd: projects[0]!.path, model: null, version: 1 }]
    h.sessions.push({ sessionId: 'p1', sdkSessionId: 'p1', cwd: projects[0]!.path, state: 'busy' })
    const { window } = await start(h)
    // The hub sends no list that did not change: no list yet is no Ask.
    const answer = () => (window.sent.at(-1)?.asks ?? []).filter((ask) => ask.kind === 'product-session').map((ask) => [ask.verb, ask.text, ask.since, ask.target, ask.answerHere])

    h.session('p1', { type: 'prompt', text: 'Plan the onboarding', at: T0 })
    h.session('p1', { type: 'tool_use', id: 'tu-1', name: mindMapToolUseName('mind_map_add'), input: { topic: 'onboarding', kind: 'question', text: 'Who signs in first?' }, parentToolUseId: null })
    h.session('p1', { type: 'tool_result', toolUseId: 'tu-1', content: '{}', isError: false, parentToolUseId: null })
    // A failed call names no topic; a Subagent's text is not its message.
    h.session('p1', { type: 'tool_use', id: 'tu-2', name: mindMapToolUseName('mind_map_read'), input: { topic: 'pricing' }, parentToolUseId: null })
    h.session('p1', { type: 'tool_result', toolUseId: 'tu-2', content: 'no such topic', isError: true, parentToolUseId: null })
    h.session('p1', { type: 'text', text: 'A Subagent reads the old flow', messageId: 'm-0', parentToolUseId: 'tu-9', synthetic: false })
    h.session('p1', { type: 'text', text: 'Three questions before the map:\n\n1. Who signs in first?\n2. Which plan is the default?\n3. Is a team account a must?\n4. Anything else?', messageId: 'm-1', parentToolUseId: null, synthetic: false })
    // Its Subagent in the background still works when the turn ends: no Ask.
    h.tasks = [{ taskId: 'task-1', taskType: 'local_agent', description: 'Read the old flow' }]
    h.session('p1', { type: 'result', subtype: 'success', isError: false, error: null, text: null, at: T0 + 5 * SECOND })
    await pass(SECOND)
    expect(answer()).toEqual([])

    // Its Subagent done, a background command of its own still runs: no Ask either.
    h.tasks = [{ taskId: 'task-2', taskType: 'local_bash', description: 'pnpm build' }]
    h.session('p1', { type: 'background_tasks_changed', tasks: [] })
    await pass(SECOND)
    expect(answer()).toEqual([])

    // Done: the Answer comes.
    h.tasks = []
    h.sessions.find((each) => each.sessionId === 'p1')!.state = 'idle'
    h.session('p1', { type: 'background_tasks_changed', tasks: [] })
    await pass(SECOND)
    const asking = ['Answer', 'onboarding: Three questions before the map: 1. Who signs in first? 2. Which plan is the default?', T0 + 5 * SECOND, { kind: 'session', sessionId: 'p1' }, false]
    expect(answer()).toEqual([asking])

    // The owner writes: it goes.
    h.session('p1', { type: 'prompt', text: 'The free plan', at: T0 + 60 * SECOND })
    await pass(SECOND)
    expect(answer()).toEqual([])

    // The next turn ends with its own answer; then the Node is archived.
    h.session('p1', { type: 'result', subtype: 'success', isError: false, error: null, text: 'Noted: the free plan.', at: T0 + 90 * SECOND })
    await pass(SECOND)
    expect(answer()).toEqual([['Answer', 'onboarding: Noted: the free plan.', T0 + 90 * SECOND, { kind: 'session', sessionId: 'p1' }, false]])
    h.archived.add('node-p')
    h.nodesChanged(ALPHA)
    await pass(SECOND)
    expect(answer()).toEqual([])
  })

  it('a Product Session that works on the report of its Subagent asks for no answer until that turn ends, though nobody wrote to it (worfy-polish ticket 543)', async () => {
    const h = standIns()
    h.views = [{ projectId: ALPHA, nodeId: 'node-p', vendor: 'claude', kind: 'product', sessionId: 'p1', sdkSessionId: 'p1', state: 'busy', error: null, cwd: projects[0]!.path, model: null, version: 1 }]
    const session: (typeof h.sessions)[number] = { sessionId: 'p1', sdkSessionId: 'p1', cwd: projects[0]!.path, state: 'busy' }
    h.sessions.push(session)
    const { window } = await start(h)
    const answer = () => (window.sent.at(-1)?.asks ?? []).filter((ask) => ask.kind === 'product-session').map((ask) => ask.text)
    const turns = (state: typeof session.state): void => {
      session.state = state
      h.session('p1', { type: 'state', state, error: null })
    }

    h.session('p1', { type: 'prompt', text: 'Plan the onboarding', at: T0 })
    h.tasks = [{ taskId: 'task-1', taskType: 'local_agent', description: 'Read the old flow' }]
    h.session('p1', { type: 'result', subtype: 'success', isError: false, error: null, text: 'A Subagent reads the old flow.', at: T0 + 5 * SECOND })
    turns('idle')
    await pass(SECOND)
    expect(answer()).toEqual([])

    // The Subagent is done, and the turn with its report begins by itself: an `init`, no `prompt`.
    h.tasks = []
    h.session('p1', { type: 'background_tasks_changed', tasks: [] })
    h.session('p1', { type: 'init', sdkSessionId: 'p1', model: 'claude-opus-5-5' })
    turns('busy')
    await pass(2 * SECOND)
    expect(answer()).toEqual([])
    // Nor while a permission request of that turn waits: the request is its own Ask.
    turns('needs_permission')
    await pass(2 * SECOND)
    expect(answer()).toEqual([])

    h.session('p1', { type: 'result', subtype: 'success', isError: false, error: null, text: 'The old flow has four steps. Which one goes?', at: T0 + 60 * SECOND })
    turns('idle')
    await pass(2 * SECOND)
    expect(answer()).toEqual(['No topic yet: The old flow has four steps. Which one goes?'])
  })

  it('the text and the end of a turn of a Session that is no Product Session build nothing (ticket 08)', async () => {
    const h = standIns()
    const { window } = await start(h)
    const builds = hub.builds.get(ALPHA)
    h.session('s1', { type: 'text', text: 'Working on it', messageId: 'm-1', parentToolUseId: null, synthetic: false })
    h.session('s1', { type: 'result', subtype: 'success', isError: false, error: null, text: 'Done', at: T0 })
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)).toBe(builds)
    expect(window.sent).toEqual([])
  })

  // ── a round of questions (worfy-live-blocks ticket 06) ──
  const ROUND = '❓ **Q1** - **Storage**: Where do the photos go?\n\n➡️ S3.\n\n---\n\n❓ **Q2** - **Retries**: How many?\n\n➡️ Three.'
  const NEXT = ROUND.replace('Q1', 'Q3').replace('Q2', 'Q4').replace('Storage', 'Price')
  const text = (words: string, messageId = 'm-1') => ({ type: 'text', text: words, messageId, parentToolUseId: null, synthetic: false })
  const SKILL = { type: 'tool_use', id: 'tu-skill', name: 'Skill', input: { skill: 'worfy:grilling' }, parentToolUseId: null }
  const done = (at: number, extra: object = {}) => ({ type: 'result', subtype: 'success', isError: false, error: null, text: null, at, ...extra })
  const lines = (...messages: { type: 'user' | 'assistant'; content: unknown; id?: string }[]): string =>
    messages.map(({ type, content, id }, at) => `${JSON.stringify({ type, uuid: `u${at}`, isSidechain: false, timestamp: new Date(T0 - HOUR).toISOString(), message: { role: type, content, ...(id === undefined ? {} : { id }) } })}\n`).join('')
  const CALLED = { type: 'assistant' as const, id: 'm-0', content: [{ type: 'tool_use', id: 'tu-skill', name: 'Skill', input: { skill: 'worfy:grilling' } }] }
  /** The Asks of rounds in the last list the window got: none sent yet is none. */
  const rounds = (window: FakeWindow) => (window.sent.at(-1)?.asks ?? []).filter((ask) => ask.id.endsWith(':poll'))
  /** Lets every read of a transcript end, and the builds it asks for. */
  const settle = async (): Promise<void> => {
    const turn = () => new Promise((resolve) => setImmediate(resolve))
    // One read may follow another: ten turns of the event loop without any.
    for (let quiet = 0; quiet < 10; quiet = disk.reads === 0 ? quiet + 1 : 0) await turn()
    await pass(2 * SECOND)
  }
  /** Session s1 asks a round and ends its turn. */
  const askRound = (h: ReturnType<typeof standIns>, at = T0 + 5 * SECOND): void => {
    h.session('s1', SKILL)
    h.session('s1', text(ROUND))
    h.session('s1', done(at))
  }

  it('a Session that asks a round of questions stands in the list once its turn is over, for a window and for a Linked machine', async () => {
    const h = standIns()
    const { window } = await start(h)
    h.sessions[0]!.state = 'busy'
    h.session('s1', { type: 'state', state: 'busy', error: null })
    h.session('s1', SKILL)
    h.session('s1', text(ROUND))
    await settle()
    expect(rounds(window)).toEqual([])
    h.session('s1', done(T0 + 5 * SECOND))
    h.sessions[0]!.state = 'idle'
    h.session('s1', { type: 'state', state: 'idle', error: null })
    await settle()
    expect(rounds(window)).toMatchObject([{ id: 'session:s1:poll', verb: 'Answer', kind: 'session-question', text: '2 questions: Storage, Retries', since: T0 + 5 * SECOND, target: { kind: 'session', sessionId: 's1' }, answerHere: false }])
    expect(askListSchema.safeParse(window.sent.at(-1)).success).toBe(true)
  })

  it.each<[string, (h: ReturnType<typeof standIns>) => void]>([
    ['the answers of the buttons', (h) => h.session('s1', { type: 'prompt', text: answerText([{ n: 1, title: 'Storage', given: { kind: 'yes' } }]) })],
    ['words, of this Machine or of another one', (h) => h.session('s1', { type: 'prompt', text: 'S3, and three times' })],
    ['a message that waited over a restart', (h) => h.session('s1', { type: 'prompt', text: 'S3', own: true, waited: true })],
    [
      'an answer in the queue',
      (h) => {
        h.queue = [{ id: 'q1', text: 'S3' }]
        h.session('s1', { type: 'queue', items: h.queue, paused: true })
      },
    ],
    [
      'the archive of its Node',
      (h) => {
        h.archived.add('node-s')
        h.nodesChanged(ALPHA)
      },
    ],
    [
      'a newer round, whose turn goes on',
      (h) => {
        h.session('s1', { type: 'state', state: 'busy', error: null })
        h.session('s1', text(NEXT, 'm-2'))
      },
    ],
    [
      'the close of the Session',
      (h) => {
        h.sessions = []
        h.session('s1', { type: 'state', state: 'closed', error: null })
      },
    ],
    [
      'a /clear',
      (h) => {
        h.sessions[0]!.sessionId = 's9'
        h.session('s9', { type: 'renamed', from: 's1', newConversation: true })
      },
    ],
  ])('the Ask of a round goes with %s', async (_what, act) => {
    const h = standIns()
    h.views = [{ projectId: ALPHA, nodeId: 'node-s', vendor: 'claude', sessionId: 's1', sdkSessionId: 's1', state: 'idle', error: null, cwd: projects[0]!.path, model: null, version: 1 }]
    const { window } = await start(h)
    askRound(h)
    await settle()
    expect(rounds(window)).toHaveLength(1)
    act(h)
    await settle()
    expect(rounds(window)).toEqual([])
  })

  it.each<[string, (h: ReturnType<typeof standIns>) => void]>([
    [
      'a Subagent and a command in the background work',
      (h) => {
        h.tasks = [{ taskId: 'task-1', taskType: 'local_agent', description: 'Read the old flow' }, { taskId: 'task-2', taskType: 'local_bash', description: 'The tests' }]
        h.session('s1', { type: 'background_tasks_changed', tasks: [] })
      },
    ],
    [
      'a later turn goes on, with a message of the agent in it',
      (h) => {
        h.sessions[0]!.state = 'busy'
        h.session('s1', { type: 'state', state: 'busy', error: null })
        h.session('s1', text('The first agent is done, two more work.', 'm-2'))
      },
    ],
    [
      'a later turn is stopped',
      (h) => {
        h.session('s1', { type: 'state', state: 'busy', error: null })
        h.session('s1', done(T0 + 8 * SECOND, { interrupted: true }))
      },
    ],
    [
      'the Session stops with an error',
      (h) => {
        h.sessions[0]!.state = 'error'
        h.session('s1', { type: 'state', state: 'error', error: 'The process went away' })
      },
    ],
    [
      'the agent shows a round it copied from a file',
      (h) => {
        writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, { type: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-read', content: `# Notes\n\n${NEXT}` }] }))
        h.session('s1', text(NEXT, 'm-2'))
        h.session('s1', done(T0 + 8 * SECOND))
      },
    ],
  ])('the Ask of a round stands while %s, with the time it was asked', async (_what, act) => {
    const h = standIns()
    const { window } = await start(h)
    askRound(h)
    await settle()
    act(h)
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Storage, Retries', since: T0 + 5 * SECOND }])
  })

  it('a round of a turn that was stopped, or ended with an error, is asked: its poll stands open in the chat', async () => {
    const h = standIns()
    const { window } = await start(h)
    h.session('s1', SKILL)
    h.session('s1', text(ROUND))
    h.session('s1', done(T0 + SECOND, { interrupted: true }))
    await settle()
    expect(rounds(window)).toMatchObject([{ since: T0 + SECOND }])
    h.session('s1', { type: 'prompt', text: 'S3' })
    h.session('s1', text(NEXT, 'm-2'))
    // The process went away: no `result` ends that turn.
    h.session('s1', { type: 'state', state: 'error', error: 'gone', at: T0 + 9 * SECOND })
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Price, Retries', since: T0 + 9 * SECOND }])
  })

  it('the answer to a round that a newer one replaced leaves the newer one asked', async () => {
    const h = standIns()
    const { window } = await start(h)
    askRound(h)
    // Given while the agent worked: it waits in the queue, and the agent asks once more before it reads it.
    const late = answerText([{ n: 1, title: 'Storage', given: { kind: 'no' } }, { n: 2, title: 'Retries', given: null }])
    h.queue = [{ id: 'q1', text: late }]
    h.session('s1', { type: 'queue', items: h.queue, paused: false })
    await settle()
    expect(rounds(window)).toEqual([])
    h.session('s1', text(NEXT, 'm-2'))
    h.session('s1', done(T0 + 8 * SECOND))
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Price, Retries' }])
    h.queue = []
    h.session('s1', { type: 'prompt', text: late })
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Price, Retries' }])
    h.session('s1', { type: 'prompt', text: late.replace('Q1. Storage', 'Q3. Price').replace('Q2.', 'Q4.') })
    await settle()
    expect(rounds(window)).toEqual([])
  })

  it('so does the answer to a round the person had answered in words, opened again and sent late', async () => {
    const h = standIns()
    const { window } = await start(h)
    askRound(h)
    h.session('s1', { type: 'prompt', text: 'What do you mean by Q2?' })
    const late = answerText([{ n: 1, title: 'Storage', given: { kind: 'yes' } }, { n: 2, title: 'Retries', given: null }])
    h.queue = [{ id: 'q1', text: late }]
    h.session('s1', { type: 'queue', items: h.queue, paused: false })
    h.session('s1', text(NEXT, 'm-2'))
    h.session('s1', done(T0 + 8 * SECOND))
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Price, Retries' }])
    h.queue = []
    h.session('s1', { type: 'prompt', text: late })
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Price, Retries' }])
  })

  it('and the late answer to a round that only the transcript tells of', async () => {
    const h = standIns()
    writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, { type: 'assistant', id: 'm-1', content: [{ type: 'text', text: ROUND }] }, { type: 'user', content: 'What do you mean by Q2?' }))
    h.sessions[0]!.state = 'starting'
    const { window } = await start(h)
    // Asked before the transcript is looked at, which has it later.
    h.session('s1', text(NEXT, 'm-2'))
    h.sessions[0]!.state = 'idle'
    h.session('s1', done(T0 + 8 * SECOND))
    h.session('s1', { type: 'state', state: 'idle', error: null })
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Price, Retries' }])
    h.session('s1', { type: 'prompt', text: answerText([{ n: 1, title: 'Storage', given: { kind: 'yes' } }, { n: 2, title: 'Retries', given: null }]) })
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Price, Retries' }])
  })

  it('a round is asked again after the answer to the one before, and what worfy sends itself is no answer', async () => {
    const h = standIns()
    const { window } = await start(h)
    askRound(h)
    h.queue = [{ id: 'q1', text: 'worfy goes on', own: true }, { id: 'q2', text: '/compact' }]
    h.session('s1', { type: 'prompt', text: 'worfy goes on', own: true })
    await settle()
    expect(rounds(window)).toHaveLength(1)
    h.session('s1', { type: 'prompt', text: 'S3' })
    h.session('s1', text(NEXT, 'm-3'))
    h.session('s1', done(T0 + HOUR))
    await settle()
    expect(rounds(window).map((ask) => [ask.text, ask.since])).toEqual([['2 questions: Price, Retries', T0 + HOUR]])
  })

  it('no Ask for a round copied from a file, or one of a Session that has no history to read; one asked without a skill gives its Ask', async () => {
    const h = standIns()
    const { window } = await start(h)
    writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, { type: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-read', content: `# Notes\n\n${ROUND}` }] }))
    h.session('s1', text(ROUND, 'm-2'))
    h.session('s1', done(T0 + SECOND))
    await settle()
    expect(rounds(window)).toEqual([])

    h.sessions.push({ sessionId: 'p1', sdkSessionId: 'p1', cwd: projects[0]!.path, state: 'idle' })
    h.session('p1', text(ROUND))
    h.session('p1', done(T0 + SECOND))
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Storage, Retries' }])
    h.sessions.push({ sessionId: 'p2', sdkSessionId: 'p2', cwd: projects[0]!.path, state: 'idle' })
    h.others.add('p2')
    h.session('p2', SKILL)
    h.session('p2', text(ROUND, 'm-2'))
    h.session('p2', done(T0 + SECOND))
    await settle()
    expect(rounds(window)).toHaveLength(1)
  })

  it('a Codex Session with a round gives an Ask, which goes with the answer; not for a round its shell showed (worfy-live-blocks ticket 07)', async () => {
    const h = standIns()
    const history: object[] = []
    let reads = 0
    // What Codex gives of its thread: events, no file.
    h.parts.pollHistory = () => ({
      restMs: 60 * SECOND,
      transcript: () => {
        reads += 1
        return Promise.resolve([...history] as AgentEvent[])
      },
    })
    const tell = (event: object): void => {
      history.push(event)
      h.session('s1', event)
    }
    const shell = (id: string, output: string, more: object = {}): void => {
      tell({ type: 'tool_use', id, name: 'commandExecution', input: { command: 'cat it', cwd: '/repo' }, parentToolUseId: null, ...more })
      tell({ type: 'tool_result', toolUseId: id, content: output, isError: false, parentToolUseId: null })
    }
    const { window } = await start(h)
    shell('exec-1', 'The instructions', { skills: ['grilling'] })
    tell(text(ROUND, 'msg-1'))
    h.session('s1', done(T0 + 5 * SECOND))
    await settle()
    expect(rounds(window)).toMatchObject([{ id: 'session:s1:poll', kind: 'session-question', text: '2 questions: Storage, Retries', since: T0 + 5 * SECOND }])
    const answer = answerText([{ n: 1, title: 'Storage', given: { kind: 'yes' } }, { n: 2, title: 'Retries', given: { kind: 'yes' } }])
    history.push({ type: 'notice', kind: 'user', text: answer })
    h.session('s1', { type: 'prompt', text: answer })
    await settle()
    expect(rounds(window)).toEqual([])
    const before = reads
    shell('exec-2', `# Notes\n\n${NEXT}`)
    tell(text(NEXT, 'msg-2'))
    h.session('s1', done(T0 + 9 * SECOND))
    await settle()
    expect(rounds(window)).toEqual([])
    expect(reads).toBe(before + 1)
  })

  it('a round a Session asked before worfy heard it, as a resumed one, is found in its transcript, once', async () => {
    const h = standIns()
    writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, { type: 'assistant', id: 'm-1', content: [{ type: 'text', text: ROUND }] }))
    const { window } = await start(h)
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Storage, Retries', since: T0 - HOUR }])
    const reads = h.transcriptReads
    for (let n = 0; n < 3; n++) {
      h.pr(ALPHA)
      await settle()
    }
    expect(h.transcriptReads).toBe(reads)
    h.session('s1', { type: 'prompt', text: 'S3' })
    await settle()
    expect(rounds(window)).toEqual([])
  })

  it.each<[string, string]>([
    ['idle', 'after its turn'],
    ['busy', 'in a turn worfy started, as after an Update'],
  ])('a Session found %s, %s: a round far above its last message is asked at once', async (state) => {
    const h = standIns()
    writeFileSync(
      join(scratch, 's1.jsonl'),
      lines(
        CALLED,
        { type: 'assistant', id: 'm-1', content: [{ type: 'text', text: ROUND }] },
        ...Array.from({ length: 40 }, (_, n) => [
          { type: 'user' as const, content: `<task-notification><task-id>t-${n}</task-id><summary>Agent ${n} finished</summary></task-notification>` },
          { type: 'assistant' as const, id: `m-r${n}`, content: [{ type: 'text', text: `Agent ${n} is done. ${'More of it. '.repeat(1000)}` }] },
        ]).flat(),
      ),
    )
    h.sessions[0]!.state = state as never
    const { window } = await start(h)
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Storage, Retries', since: T0 - HOUR }])
  })

  it('what worfy itself writes to a Session after an Update is no answer, though the transcript has it as a message of the person', async () => {
    const h = standIns()
    const word = 'worfy updated to 2.0.0; continue photos.'
    writeFileSync(
      join(scratch, 's1.jsonl'),
      // The same words of long ago are the person's: worfy cannot tell, nor can the chat.
      lines({ type: 'user', content: word }, CALLED, { type: 'assistant', id: 'm-1', content: [{ type: 'text', text: ROUND }] }) + lines({ type: 'user', content: word }, { type: 'assistant', id: 'm-2', content: [{ type: 'text', text: 'On it.' }] }).replaceAll(new Date(T0 - HOUR).toISOString(), new Date(T0).toISOString()),
    )
    h.sessions[0]!.state = 'starting'
    const { window } = await start(h)
    h.session('s1', { type: 'prompt', text: word, own: true, at: T0 })
    h.sessions[0]!.state = 'busy'
    h.session('s1', { type: 'state', state: 'busy', error: null })
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Storage, Retries', since: T0 - HOUR }])
    // Said before worfy heard it: the chat has it as an answer, and so has the list.
    h.session('s1', { type: 'state', state: 'closed', error: null })
    h.sessions[0]!.state = 'idle'
    h.session('s1', { type: 'state', state: 'idle', error: null })
    await settle()
    expect(rounds(window)).toEqual([])
  })

  it('a round found in the transcript while its own turn goes on waits for the end of it', async () => {
    const h = standIns()
    writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, { type: 'assistant', id: 'm-1', content: [{ type: 'text', text: ROUND }] }))
    h.sessions[0]!.state = 'busy'
    const { window } = await start(h)
    await settle()
    expect(rounds(window)).toEqual([])
    h.session('s1', done(T0 + 7 * SECOND))
    await settle()
    expect(rounds(window)).toMatchObject([{ since: T0 + 7 * SECOND }])
  })

  it('a round answered in the terminal while the Session was closed is no Ask once it is resumed', async () => {
    const h = standIns()
    const { window } = await start(h)
    askRound(h)
    await settle()
    expect(rounds(window)).toHaveLength(1)
    const [live] = h.sessions
    h.sessions = []
    h.session('s1', { type: 'state', state: 'closed', error: null })
    await settle()
    writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, { type: 'assistant', id: 'm-1', content: [{ type: 'text', text: ROUND }] }, { type: 'user', content: 'S3, and three times' }))
    h.sessions = [live!]
    h.session('s1', { type: 'state', state: 'idle', error: null })
    await settle()
    expect(rounds(window)).toEqual([])
  })

  it('a Session that starts is looked at once it runs: before, its transcript is not known', async () => {
    const h = standIns()
    h.sessions[0]!.state = 'starting'
    const { window } = await start(h)
    await settle()
    writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, { type: 'assistant', id: 'm-1', content: [{ type: 'text', text: ROUND }] }))
    h.sessions[0]!.state = 'idle'
    h.session('s1', { type: 'state', state: 'idle', error: null })
    await settle()
    expect(rounds(window)).toHaveLength(1)
  })

  it('a round gives no line before the reader of the chat has said that it is a poll', async () => {
    const h = standIns()
    let go: () => void = () => undefined
    const read = new Promise<void>((resolve) => (go = resolve))
    h.parts.pollHistory = () => ({ transcript: async () => (await read, null) })
    const { window } = await start(h)
    askRound(h)
    h.pr(ALPHA)
    await settle()
    expect(rounds(window)).toEqual([])
    go()
    await settle()
    expect(rounds(window)).toHaveLength(1)
  })

  it('a transcript that could not be read is read again at the next event of the Session, for a round of before and for one just asked', async () => {
    const h = standIns()
    const asked = { type: 'assistant' as const, id: 'm-1', content: [{ type: 'text', text: ROUND }] }
    writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, asked))
    const history = h.parts.pollHistory!
    let broken = true
    h.parts.pollHistory = (sessionId) => ({ transcript: () => (broken ? Promise.reject(new Error('EMFILE')) : history(sessionId)!.transcript()) })
    const { window } = await start(h)
    await settle()
    expect(rounds(window)).toEqual([])
    broken = false
    h.session('s1', { type: 'state', state: 'idle', error: null })
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Storage, Retries' }])

    broken = true
    h.session('s1', text(NEXT, 'm-2'))
    h.session('s1', done(T0 + 8 * SECOND))
    await settle()
    writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, asked, { type: 'assistant', id: 'm-2', content: [{ type: 'text', text: NEXT }] }))
    broken = false
    h.session('s1', { type: 'state', state: 'idle', error: null })
    await settle()
    expect(rounds(window)).toMatchObject([{ text: '2 questions: Price, Retries' }])
  })

  it('a Session that gets another id while its transcript is read keeps what is found', async () => {
    const h = standIns()
    writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, { type: 'assistant', id: 'm-1', content: [{ type: 'text', text: ROUND }] }))
    let go: () => void = () => undefined
    const read = new Promise<void>((resolve) => (go = resolve))
    h.parts.pollHistory = () => ({ transcript: async () => (await read, join(scratch, 's1.jsonl')) })
    const { window } = await start(h)
    h.sessions[0]!.sessionId = 's9'
    h.session('s9', { type: 'renamed', from: 's1' })
    go()
    await settle()
    expect(rounds(window)).toMatchObject([{ id: 'session:s9:poll', text: '2 questions: Storage, Retries' }])
  })

  it('what the person writes while the transcript is read counts', async () => {
    const h = standIns()
    writeFileSync(join(scratch, 's1.jsonl'), lines(CALLED, { type: 'assistant', id: 'm-1', content: [{ type: 'text', text: ROUND }] }))
    let go: () => void = () => undefined
    const history = h.parts.pollHistory!
    h.parts.pollHistory = (sessionId) => ({ transcript: async () => (await new Promise<void>((resolve) => (go = resolve)), history(sessionId)!.transcript()) })
    const { window } = await start(h)
    h.session('s1', { type: 'prompt', text: 'S3' })
    go()
    await settle()
    expect(rounds(window)).toEqual([])
  })

  it('a Product Session that asks a round has one Ask, its own', async () => {
    const h = standIns()
    h.views = [{ projectId: ALPHA, nodeId: 'node-p', vendor: 'claude', kind: 'product', sessionId: 'p1', sdkSessionId: 'p1', state: 'idle', error: null, cwd: projects[0]!.path, model: null, version: 1 }]
    h.sessions.push({ sessionId: 'p1', sdkSessionId: 'p1', cwd: projects[0]!.path, state: 'idle' })
    const { window } = await start(h)
    const reads = h.transcriptReads
    h.session('p1', SKILL)
    h.session('p1', text(ROUND))
    h.session('p1', done(T0))
    await settle()
    expect(window.sent.at(-1)?.asks.map((ask) => [ask.kind, ask.text])).toEqual([['product-session', 'No topic yet: 2 questions: Storage, Retries']])
    expect(h.transcriptReads).toBe(reads)
  })

  it("the app's Session Nodes tell the hub only a change of what it reads of a view: a Session's stream of text builds nothing, its state one build; a removed Node tells again (ticket 08)", async () => {
    const { appAskNodes } = await import('../../src/main/asks/app')
    const h = standIns()
    // NodeSessions publishes a view at each event of a Node's Session (src/main/agent/node-sessions.ts setView).
    const viewListeners = new Set<(view: never) => void>()
    const layoutListeners = new Set<(change: never) => void>()
    const listen =
      <T>(set: Set<T>) =>
      (listener: T) => {
        set.add(listener)
        return () => void set.delete(listener)
      }
    h.parts.nodes = appAskNodes({
      list: (projectId) => h.views.filter((view) => view.projectId === projectId) as never,
      onView: listen(viewListeners) as never,
      layout: () => ({ get: () => ({ layout: { nodes: [] } }), onChange: listen(layoutListeners) }) as never,
      orchestrator: () => null,
    })
    const publish = (view: object) => {
      for (const listener of viewListeners) listener(view as never)
    }
    const layoutOp = (op: object) => {
      for (const listener of layoutListeners) listener({ projectId: ALPHA, op } as never)
    }
    const { window } = await start(h)
    expect([viewListeners.size, layoutListeners.size]).toEqual([1, 1])
    const view = { projectId: ALPHA, nodeId: 'node-s', vendor: 'claude', sessionId: 's2', sdkSessionId: 's2', state: 'busy', error: null, cwd: projects[0]!.path, model: null, version: 1 }
    publish(view)
    await pass(2 * SECOND)
    const builds = hub.builds.get(ALPHA)!
    const sent = window.sent.length

    // Its text, calls and their results: a view each, only its version grows.
    for (let version = 2; version <= 30; version += 1) publish({ ...view, version })
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)).toBe(builds)
    expect(window.sent.length).toBe(sent)

    // The turn ends: one build, and the views of the next events build nothing again.
    publish({ ...view, state: 'idle', version: 31 })
    publish({ ...view, state: 'idle', version: 32 })
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)).toBe(builds + 1)

    // The Node is removed: a Node of its id later tells with its first view.
    layoutOp({ op: 'remove', id: 'node-s', keep: false })
    publish({ ...view, state: 'idle', version: 1 })
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)).toBe(builds + 2)

    // An archive or a restore tells; the other ops of the layout do not.
    layoutOp({ op: 'move', id: 'node-s', x: 10, y: 10 })
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)).toBe(builds + 2)
    layoutOp({ op: 'archive', nodes: ['node-s'] })
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)).toBe(builds + 3)

    // A new name of a Node is the title of its Session's Ask: it tells, and so does the Node of a Session that had none.
    layoutOp({ op: 'patchData', id: 'node-s', data: { text: 'a Note' } })
    layoutOp({ op: 'create', node: { id: 'note-1', kind: 'note', data: {} } })
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)).toBe(builds + 3)
    layoutOp({ op: 'patchData', id: 'node-s', data: { name: 'fix login' } })
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)).toBe(builds + 4)
    layoutOp({ op: 'create', node: { id: 'session:s3', kind: 'session', data: { sessionId: 's3', name: 'docs' } } })
    await pass(2 * SECOND)
    expect(hub.builds.get(ALPHA)).toBe(builds + 5)

    hub.close()
    expect([viewListeners.size, layoutListeners.size]).toEqual([0, 0])
  })

  // The Nodes the real NodeSessions makes keep no name: test/contract/asks-session-titles.test.ts.
  it("finds the Node of a Session as the window does — the one that names it, the one its view is of, the one a window made for it — and reads its own name, or what it saves of the Session; the Orchestrator's by its role (worfy-mobile ticket 02)", async () => {
    const { appAskNodes } = await import('../../src/main/asks/app')
    const nodes = [
      { id: 'node-a', kind: 'session', data: { sessionId: 'own', name: 'fix login' } },
      // Cut off before Claude Code gave it an id: its data names no Session.
      { id: 'node-b', kind: 'session', data: { name: 'New session' } },
      { id: 'session:outside', kind: 'session', data: { name: 'in a terminal' } },
      { id: 'node-o', kind: 'orchestrator', data: { sessionId: 'orch-saved', name: 'Orchestrator of demo' } },
      // As worfy makes them: identifiers alone; the older ones name no Vendor.
      { id: 'node-n', kind: 'session', data: { origin: 'worfy', vendor: 'codex', sessionId: 'nameless' } },
      { id: 'node-m', kind: 'session', data: { origin: 'worfy', sessionId: 'older', name: '' } },
    ]
    const app = appAskNodes({
      list: (projectId) => (projectId === ALPHA ? [{ nodeId: 'node-b', sessionId: 'pending-1', sdkSessionId: 'sdk-1', state: 'closed' }] : []) as never,
      onView: () => () => undefined,
      layout: () => ({ get: () => ({ layout: { nodes } }), onChange: () => () => undefined }) as never,
      orchestrator: (projectId) => (projectId === ALPHA ? 'orch-live' : null),
    })
    const names = ['own', 'pending-1', 'sdk-1', 'outside', 'orch-saved', 'orch-live', 'nameless', 'older', 'nowhere'].map((id) => app.name(ALPHA, id))
    expect(names).toEqual(['fix login', 'New session', 'New session', 'in a terminal', 'Orchestrator', 'Orchestrator', null, null, null])
    expect(['nameless', 'older', 'pending-1', 'nowhere'].map((id) => app.saved?.(ALPHA, id))).toEqual([{ vendor: 'codex', id: 'nameless' }, { vendor: 'claude', id: 'older' }, null, null])
  })

  it('the title of an Ask of a Session is its name, else the beginning of its id; a new name is a new list; a Session that asks nothing is not looked up (worfy-mobile ticket 02)', async () => {
    const h = standIns()
    h.sessions[0] = { ...h.sessions[0]!, state: 'error' }
    h.views = [{ projectId: ALPHA, nodeId: 'node-cut', sessionId: '0123456789abcdef', sdkSessionId: null, state: 'closed', restart: { reason: 'Cut off', at: T0 } }]
    h.names.set('s1', 'fix login')
    const { window } = await start(h)
    const titles = (list: AskList | undefined) => list?.asks.map((ask) => [ask.kind, ask.title])
    expect(titles(await asks(window, ALPHA))).toEqual([['session-error', 'fix login'], ['session-cut-off', 'Session 01234567']])

    h.names.set('s1', 'fix the login')
    h.nodesChanged(ALPHA)
    await pass(2 * SECOND)
    expect(titles(window.sent.at(-1))).toEqual([['session-error', 'fix the login'], ['session-cut-off', 'Session 01234567']])

    // A layout that cannot be read hides no Ask.
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    h.layoutUnread = true
    h.nodesChanged(ALPHA)
    await pass(2 * SECOND)
    expect(titles(window.sent.at(-1))).toEqual([['session-error', 'Session s1'], ['session-cut-off', 'Session 01234567']])

    h.sessions[0] = { ...h.sessions[0]!, state: 'idle' }
    h.views = []
    h.nodesChanged(ALPHA)
    const read = h.nameReads
    await pass(2 * SECOND)
    expect(window.sent.at(-1)?.asks).toEqual([])
    expect(h.nameReads).toBe(read)
  })

  it('a read with no listener keeps nothing: the next one reads the Schedules again, dates a Session error anew and has no Tickets it cannot read', async () => {
    const { askSources } = await import('../../src/main/asks/sources')
    const h = standIns()
    h.schedules = [{ id: 'sch-1', name: 'Nightly audit', projectId: ALPHA, paused: null, consent: null }]
    h.sessions[0] = { ...h.sessions[0]!, state: 'error' }
    h.ticketsChanged(projects[0]!.path, [ticket(4)])
    const sources = askSources(h.parts)
    const first = await sources.read(projects[0]!)
    h.ticketsUnread(projects[0]!.path)
    await pass(5 * SECOND)
    const second = await sources.read(projects[0]!)
    expect([first.sessions[0]?.error?.at, second.sessions[0]?.error?.at]).toEqual([T0, T0 + 5 * SECOND])
    expect([h.scheduleReads, h.historyReads]).toEqual([2, 2])
    expect([first.tickets.length, second.tickets.length]).toEqual([1, 0])
  })
})

describe('the listeners of the Autopilot state (src/main/autopilot/state-listeners.ts)', () => {
  it('hear every state told, until they leave; one that throws costs only its own call', async () => {
    const { onAutopilotState, tellAutopilotState } = await import('../../src/main/autopilot/state-listeners')
    const heard: string[] = []
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const stopBad = onAutopilotState(() => {
      throw new Error('broken listener')
    })
    const stop = onAutopilotState((state) => heard.push(state.projectId))
    tellAutopilotState({ projectId: ALPHA } as AutopilotState)
    stop()
    stopBad()
    tellAutopilotState({ projectId: BETA } as AutopilotState)
    expect(heard).toEqual([ALPHA])
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})
