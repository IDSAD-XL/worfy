// live-sessions.json (worfy-continuity ticket 03): the watcher of src/main/agent/live-sessions.ts over a fake
// registry: a file it cannot read — of another version, broken JSON, one bad record, one the system refuses — is never
// written over (worfy-polish ticket 521); a write that crashes halfway leaves the file as it was and no temporary file; changes made while a
// write runs wait for it and end in the latest state; a resumed Session keeps its record through its rename.
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveSessions, TOUCH_MS, withUndecided, YES_PAUSES_MS, type LiveSessionsFs } from '../../src/main/agent/live-sessions'
import type { EventSink, InputListener, Session } from '../../src/main/agent/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { LIVE_SESSIONS_FILE, LIVE_SESSIONS_VERSION, liveSessionsFileSchema, type LiveSession } from '../../src/shared/agent/live-sessions'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import { giveRunSession, markRunSession, unmarkRunSession } from '../../src/main/schedules/run-sessions'
import type { SessionAccount } from '../../src/shared/vendors/account'
import { parseLiveSessions, parseLiveSessionsFile } from '../live-sessions'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const RUN = '2026-11-18T01-02-03-004Z-abc123'

const record: LiveSession = {
  nodeId: 'node-1',
  kind: 'session-node',
  vendor: 'claude',
  vendorSessionId: 'f0000000-0000-4000-8000-0000000000a1',
  state: 'busy',
  queue: { items: [{ text: 'next', files: ['/tmp/notes.md'], images: [] }], held: false },
  runId: null,
  lastEventAt: 1_000,
  continuedAt: [],
}

/** The registry as the watcher sees it: events and inputs a test sends, Sessions a test names. */
class FakeRegistry {
  readonly sinks = new Set<EventSink>()
  readonly inputs = new Set<InputListener>()
  readonly sessions = new Map<string, { sdkId: string | null; unattended: boolean; account?: SessionAccount }>()

  emit(sessionId: string, event: AgentEvent): void {
    for (const sink of this.sinks) sink(sessionId, event)
  }

  state(sessionId: string, state: Extract<AgentEvent, { type: 'state' }>['state']): void {
    this.emit(sessionId, { type: 'state', state, error: null })
  }

  queue(sessionId: string, texts: readonly string[], paused = false, interrupted = false): void {
    this.emit(sessionId, { type: 'queue', items: texts.map((text, index) => ({ id: `q${index}`, text })), paused, ...(interrupted ? { interrupted } : {}) })
  }
}

let dir: string
let now: number

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-live-sessions-'))
  mkdirSync(join(dir, 'p1'))
  now = 1_000
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

/** Every watcher of the test: one whose disk refused goes on trying until it is stopped. */
const watchers: LiveSessions[] = []

afterEach(async () => {
  for (const live of watchers.splice(0)) {
    live.stop()
    await live.settled()
  }
  vi.restoreAllMocks()
  removeTestTree(dir)
})

const realFs: LiveSessionsFs = {
  mkdir: (path) => mkdir(path, { recursive: true }),
  writeFile: (file, text) => writeFile(file, text),
  rename: (from, to) => rename(from, to),
  rm: (file) => rm(file, { force: true }),
}

function watcher(fs: LiveSessionsFs = realFs) {
  const registry = new FakeRegistry()
  const live = new LiveSessions({
    observe: (sink) => {
      registry.sinks.add(sink)
      return () => registry.sinks.delete(sink)
    },
    observeInput: (listener) => {
      registry.inputs.add(listener)
      return () => registry.inputs.delete(listener)
    },
    session: (sessionId) => registry.sessions.get(sessionId) ?? null,
    dirOf: (projectId) => join(dir, projectId),
    now: () => now,
    fs,
  })
  watchers.push(live)
  return { registry, live }
}

const nodeView = (sessionId: string, nodeId = 'node-1'): SessionNodeView => ({
  projectId: 'p1',
  nodeId,
  vendor: 'claude',
  sessionId,
  sdkSessionId: null,
  state: 'idle',
  error: null,
  cwd: '/repo',
  model: null,
  version: 1,
})

const orchestratorView = (sessionId: string): OrchestratorView => ({ projectId: 'p1', nodeId: 'orch', sessionId, state: 'idle', error: null, vendor: 'claude', model: null, costUsd: 0, statusBlock: null, version: 1 })

const fileOf = (projectId = 'p1'): string => join(dir, projectId, LIVE_SESSIONS_FILE)
const recordsOf = (projectId = 'p1'): LiveSession[] => parseLiveSessions(readFileSync(fileOf(projectId), 'utf8'), (line) => expect.fail(line))

describe('a record held for the pause of its Project (worfy-polish ticket 183)', () => {
  it('is written, marked, next to the live ones, and read back so; a write of another Session keeps it; released, it goes', async () => {
    const { registry, live } = watcher()
    live.hold('p1', record)
    await live.settled()
    expect(recordsOf()).toEqual([{ ...record, paused: true }])
    registry.sessions.set('s2', { sdkId: 'sdk-2', unattended: false })
    live.node(nodeView('s2', 'node-2'))
    registry.state('s2', 'busy')
    await live.settled()
    expect(recordsOf().map((each) => [each.nodeId, each.paused])).toEqual([
      ['node-1', true],
      ['node-2', undefined],
    ])
    live.release('p1', 'node-1')
    await live.settled()
    expect(recordsOf().map((each) => each.nodeId)).toEqual(['node-2'])
  })

  it('a Session idle on its Node leaves it; a turn of it, started by hand, takes its place for good', async () => {
    const { registry, live } = watcher()
    live.hold('p1', record)
    registry.sessions.set('s1', { sdkId: 'sdk-1', unattended: false })
    live.node(nodeView('s1'))
    registry.state('s1', 'idle')
    await live.settled()
    expect(recordsOf()).toEqual([{ ...record, paused: true }])
    registry.state('s1', 'busy')
    await live.settled()
    expect(recordsOf()).toMatchObject([{ nodeId: 'node-1', vendorSessionId: 'sdk-1', state: 'busy' }])
    expect(recordsOf()[0]).not.toHaveProperty('paused')
    registry.state('s1', 'idle')
    await live.settled()
    expect(recordsOf()).toEqual([])
  })

  it("an Orchestrator's turn, started by hand, takes the place of the message alone: the queue of before the restart waits on, held, until it is released", async () => {
    const { registry, live } = watcher()
    const held: LiveSession = { ...record, nodeId: 'orch', kind: 'orchestrator' }
    live.hold('p1', held)
    registry.sessions.set('o1', { sdkId: null, unattended: false })
    live.orchestrator(orchestratorView('o1'))
    registry.state('o1', 'busy')
    registry.queue('o1', ['after this'])
    await live.settled()
    // Two records of the Node: its own turn, which no pause held, and the queue.
    expect(recordsOf()).toMatchObject([
      { nodeId: 'orch', state: 'busy', queue: { items: [{ text: 'after this' }], held: false }, runId: null },
      { nodeId: 'orch', vendorSessionId: held.vendorSessionId, state: 'idle', queue: { items: [{ text: 'next', files: ['/tmp/notes.md'] }], held: true }, paused: true },
    ])
    expect(recordsOf()[0]).not.toHaveProperty('paused')
    registry.queue('o1', [])
    registry.state('o1', 'idle')
    await live.settled()
    expect(recordsOf()).toEqual([{ ...held, state: 'idle', queue: { items: held.queue.items, held: true }, paused: true }])
    live.release('p1', 'orch')
    await live.settled()
    expect(recordsOf()).toEqual([])
  })

  it('while a Run owns the Orchestrator its record is the Run\'s, and the queue of before the restart waits apart', async () => {
    const { registry, live } = watcher()
    const held: LiveSession = { ...record, nodeId: 'orch', kind: 'orchestrator' }
    live.hold('p1', held)
    registry.sessions.set('o1', { sdkId: 'sdk-run', unattended: true })
    live.orchestrator(orchestratorView('o1'))
    live.autopilot({ projectId: 'p1', status: 'running', run: RUN })
    registry.state('o1', 'busy')
    await live.settled()
    expect(recordsOf()).toHaveLength(2)
    const run = recordsOf().find((each) => each.runId === RUN)
    expect(run).toMatchObject({ nodeId: 'orch', vendorSessionId: 'sdk-run', queue: { items: [], held: false } })
    expect(run).not.toHaveProperty('paused')
    expect(recordsOf().find((each) => each.runId === null)).toEqual({ ...held, state: 'idle', queue: { items: held.queue.items, held: true }, paused: true })
  })

  it('an Orchestrator that had no queue leaves nothing behind once it works again', async () => {
    const { registry, live } = watcher()
    live.hold('p1', { ...record, nodeId: 'orch', kind: 'orchestrator', queue: { items: [], held: false } })
    registry.sessions.set('o1', { sdkId: 'sdk-o', unattended: false })
    live.orchestrator(orchestratorView('o1'))
    registry.state('o1', 'busy')
    await live.settled()
    expect(recordsOf()[0]).not.toHaveProperty('paused')
    registry.state('o1', 'idle')
    await live.settled()
    expect(recordsOf()).toEqual([])
  })
})

describe('the queue Start now puts aside (worfy-polish ticket 302)', () => {
  const HELD: LiveSession = { ...record, nodeId: 'orch', kind: 'orchestrator' }
  const entry = (text: string, own?: true) => ({ id: text, text, attachments: [], ...(own === undefined ? {} : { own }) })
  const aside = { projectId: 'p1', nodeId: 'orch', vendor: 'claude' as const, account: { account: 'work-0123456789', signInFingerprint: null }, sessionId: 'sdk-saved' }

  it('is a record of its own that waits, held, under the session the Orchestrator runs now; given back, it goes', async () => {
    const { registry, live } = watcher()
    live.setAside({ ...aside, items: [entry('one'), entry('two')] })
    await live.settled()
    const waits = {
      nodeId: 'orch',
      kind: 'orchestrator',
      vendor: 'claude',
      account: 'work-0123456789',
      vendorSessionId: 'sdk-saved',
      state: 'idle',
      queue: { items: [{ text: 'one', files: [], images: [] }, { text: 'two', files: [], images: [] }], held: true },
      runId: null,
      lastEventAt: 1_000,
      continuedAt: [],
      paused: true,
    }
    expect(recordsOf()).toEqual([waits])

    registry.sessions.set('o1', { sdkId: 'sdk-wave-2', unattended: true })
    live.orchestrator(orchestratorView('o1'))
    live.autopilot({ projectId: 'p1', status: 'running', run: RUN })
    registry.state('o1', 'busy')
    await live.settled()
    expect(recordsOf()).toEqual([expect.objectContaining({ runId: RUN, state: 'busy', queue: { items: [], held: false } }), { ...waits, vendorSessionId: 'sdk-wave-2' }])

    registry.state('o1', 'idle')
    live.setAside({ ...aside, items: [] })
    await live.settled()
    expect(recordsOf()).toEqual([])
  })

  it('beside a queue that waits since a restart: one record of the Node, the older queue first', async () => {
    const { live } = watcher()
    live.hold('p1', HELD)
    live.hold('p1', { ...record, nodeId: 'node-2' })
    live.setAside({ ...aside, items: [entry('later')] })
    await live.settled()
    expect(recordsOf()).toEqual([
      { ...record, nodeId: 'node-2', paused: true },
      { ...HELD, paused: true, queue: { items: [...HELD.queue.items, { text: 'later', files: [], images: [] }], held: true } },
    ])
    live.release('p1', 'orch')
    await live.settled()
    expect(recordsOf().map((each) => each.queue.items.map((item) => item.text))).toEqual([record.queue.items.map((item) => item.text), ['later']])
  })

  it('an Interrupt that held it is in its record, also beside a queue of before a restart, and of a Session that works (worfy-polish ticket 481)', async () => {
    const { registry, live } = watcher()
    live.setAside({ ...aside, items: [entry('one')], interrupted: true })
    await live.settled()
    expect(recordsOf()[0]?.queue).toMatchObject({ held: true, interrupted: true })
    const waits = recordsOf()[0]!
    // The records of the run before, not decided on yet.
    const before: LiveSession = { ...HELD, state: 'idle' }
    expect(withUndecided([before], [waits])[0]?.queue).toMatchObject({ held: true, interrupted: true })
    expect(withUndecided([before], [waits, { ...HELD, state: 'busy' }])[0]?.queue).toMatchObject({ held: true, interrupted: true })
    live.hold('p1', HELD)
    await live.settled()
    expect(recordsOf()[0]?.queue).toMatchObject({ items: [...HELD.queue.items, { text: 'one' }], held: true, interrupted: true })
    registry.sessions.set('o1', { sdkId: 'sdk-o', unattended: false })
    live.setAside({ ...aside, items: [entry('one')] })
    await live.settled()
    expect(recordsOf()[0]?.queue).not.toHaveProperty('interrupted')
  })

  it("leaves out worfy's own messages, and writes nothing for a queue of them alone", async () => {
    const { live } = watcher()
    live.setAside({ ...aside, items: [entry('continue demo', true)] })
    await live.settled()
    expect(existsSync(fileOf())).toBe(false)
    live.setAside({ ...aside, items: [entry('continue demo', true), entry('mine')] })
    await live.settled()
    expect(recordsOf()).toMatchObject([{ queue: { items: [{ text: 'mine' }] } }])
  })
})

describe('what the run before left, until it is decided on (worfy-polish ticket 332)', () => {
  const leave = (sessions: readonly LiveSession[]): void => writeFileSync(fileOf(), JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions }))
  const other: LiveSession = { ...record, nodeId: 'node-2' }
  /** A Session Node of this run in a turn: the watcher writes the file. */
  const works = ({ registry, live }: ReturnType<typeof watcher>, nodeId = 'node-9'): void => {
    registry.sessions.set('s9', { sdkId: 'sdk-9', unattended: false })
    live.node(nodeView('s9', nodeId))
    registry.state('s9', 'busy')
  }
  const nodes = (): string[] => recordsOf().map((each) => each.nodeId)

  it('is read before the first write, stays through the writes, and goes as each record is decided on', async () => {
    leave([record, other])
    const made = watcher()
    works(made)
    await made.live.settled()
    expect(recordsOf().slice(0, 2)).toEqual([record, other])
    expect(nodes()).toEqual(['node-1', 'node-2', 'node-9'])
    expect(made.live.before('p1')).toEqual([record, other])
    // One that went on goes at once; one that did not, with the next write.
    made.live.release('p1', 'node-1')
    await made.live.settled()
    expect(nodes()).toEqual(['node-2', 'node-9'])
    made.live.decided('p1', 'node-2')
    await made.live.settled()
    expect(nodes()).toEqual(['node-2', 'node-9'])
    made.registry.queue('s9', ['next'])
    await made.live.settled()
    expect(nodes()).toEqual(['node-9'])
    expect(made.live.before('p1')).toEqual([])
  })

  it('names the Nodes that wait, for the automatic archive: from the file at the first question, on a pause too, and no longer once decided on', async () => {
    leave([record, other, { ...record, nodeId: 'node-3' }])
    const made = watcher()
    const waiting = (projectId = 'p1'): string[] => [...made.live.waitingNodes(projectId)].sort()
    expect(waiting()).toEqual(['node-1', 'node-2', 'node-3'])
    // A Session of this run has a record too, but it waits for nobody.
    works(made)
    await made.live.settled()
    expect(nodes()).toContain('node-9')
    made.live.hold('p1', record)
    made.live.keep('p1', 'node-2', true)
    made.live.decided('p1', 'node-3')
    expect(waiting()).toEqual(['node-1', 'node-2'])
    made.live.release('p1', 'node-1')
    made.live.release('p1', 'node-2')
    expect(waiting()).toEqual([])
    expect(waiting('unknown')).toEqual([])
    await made.live.settled()
  })

  it('the last one went on and nothing else is recorded: the file is written empty, for the next start not to do it again', async () => {
    leave([record])
    const { live } = watcher()
    expect(live.before('p1')).toEqual([record])
    live.release('p1', 'node-1')
    await live.settled()
    expect(recordsOf()).toEqual([])
  })

  it('counts a continuation before its Session has a record of its own, with those before it', async () => {
    leave([{ ...record, continuedAt: [10] }, other])
    const { live } = watcher()
    live.before('p1')
    live.noteContinued('node-1', 10)
    live.noteContinued('node-1', 900)
    await live.settled()
    expect(recordsOf()).toEqual([{ ...record, continuedAt: [10, 900] }, other])
  })

  it('a start that was refused is not counted; the one before it still is', async () => {
    leave([{ ...record, continuedAt: [10] }])
    const { live } = watcher()
    live.before('p1')
    live.noteContinued('node-1', 10)
    live.noteContinued('node-1', 900)
    live.notContinued('node-1', 900)
    await live.settled()
    expect(recordsOf()).toEqual([{ ...record, continuedAt: [10] }])
  })

  it('its Node worked, told of before the view or after it: the turn cut off is out of the file, the queue held', async () => {
    const queued: LiveSession = { ...record, queue: { items: [{ text: 'next', files: [], images: [] }], held: false } }
    leave([queued, { ...queued, nodeId: 'node-2' }, { ...record, nodeId: 'node-3', queue: { items: [], held: false } }])
    const { registry, live } = watcher()
    expect(live.worked('node-1')).toBe(false)
    live.node(nodeView('s1'))
    for (const id of ['s1', 's2', 's3']) {
      registry.state(id, 'busy')
      registry.state(id, 'idle')
    }
    live.node(nodeView('s2', 'node-2'))
    live.node(nodeView('s3', 'node-3'))
    await live.settled()
    expect(['node-1', 'node-2', 'node-3'].map((nodeId) => live.worked(nodeId))).toEqual([true, true, true])
    const waits = { ...queued, state: 'idle', queue: { ...queued.queue, held: true } }
    expect(recordsOf()).toEqual([waits, { ...waits, nodeId: 'node-2' }])
  })

  it("the record of a Run stays while the Run goes on in the Orchestrator: a next start leaves that to the Run, not to the Wave's restart", async () => {
    const run: LiveSession = { ...record, nodeId: 'orch', kind: 'orchestrator', runId: RUN }
    leave([run])
    const { registry, live } = watcher()
    registry.sessions.set('s1', { sdkId: 'sdk-1', unattended: true })
    live.orchestrator(orchestratorView('s1'))
    registry.state('s1', 'busy')
    registry.state('s1', 'idle')
    await live.settled()
    expect(recordsOf()).toEqual([run])
  })

  it('held for the pause, it stands in the file once', async () => {
    leave([record, other])
    const { live } = watcher()
    live.hold('p1', record)
    await live.settled()
    expect(recordsOf()).toEqual([other, { ...record, paused: true }].sort((a, b) => (a.nodeId < b.nodeId ? -1 : 1)))
    live.release('p1', 'node-1')
    await live.settled()
    expect(recordsOf()).toEqual([other])
  })

  it('a file the system refuses leaves nothing, and a Project that is not in the list is asked for again', () => {
    mkdirSync(fileOf())
    expect(watcher().live.before('p1')).toEqual([])
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('could not be read'), expect.anything())

    let listed = false
    mkdirSync(join(dir, 'p2'))
    writeFileSync(fileOf('p2'), JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [record] }))
    const live = new LiveSessions({
      observe: () => () => undefined,
      observeInput: () => () => undefined,
      session: () => null,
      dirOf: (projectId) => {
        if (!listed) throw new Error('not in the list')
        return join(dir, projectId)
      },
    })
    expect(live.before('p2')).toEqual([])
    listed = true
    expect(live.before('p2')).toEqual([record])
  })

  describe('its Node works again: one record of a turn', () => {
    const texts = (each: LiveSession | undefined): string[] => (each?.queue.items ?? []).map((item) => item.text)
    const queue = (held: boolean, ...items: string[]): LiveSession['queue'] => ({ items: items.map((text) => ({ text, files: [], images: [] })), held })
    const cutOff: LiveSession = { ...record, nodeId: 'orch', kind: 'orchestrator', queue: queue(false, 'old'), continuedAt: [5] }
    const own: LiveSession = { ...cutOff, state: 'idle', queue: queue(false, 'new'), lastEventAt: 9_000, continuedAt: [5, 8] }

    it('the same session: the turn cut off with its age while none of its own runs, the older queue first', () => {
      expect(withUndecided([cutOff], [own])).toEqual([{ ...own, state: 'busy', lastEventAt: 1_000, queue: queue(false, 'old', 'new') }])
      expect(withUndecided([cutOff], [{ ...own, state: 'busy' }])).toEqual([{ ...own, state: 'busy', queue: queue(false, 'old', 'new') }])
      expect(withUndecided([{ ...cutOff, paused: true }], [own])).toMatchObject([{ state: 'busy', paused: true }])
      // Its agent has not named the session yet.
      expect(withUndecided([cutOff], [{ ...own, vendorSessionId: null }])).toMatchObject([{ vendorSessionId: cutOff.vendorSessionId, state: 'busy' }])
    })

    it('a queue held on either side is held, and one that waited since a restart before comes first', () => {
      expect(withUndecided([{ ...cutOff, queue: queue(true, 'old') }], [own])).toMatchObject([{ queue: queue(true, 'old', 'new') }])
      expect(withUndecided([cutOff], [{ ...own, queue: queue(true, 'new') }])).toMatchObject([{ queue: queue(true, 'old', 'new') }])
      expect(withUndecided([cutOff, { ...cutOff, state: 'idle', paused: true, queue: queue(true, 'oldest') }], [own])).toMatchObject([{ state: 'busy', queue: queue(true, 'oldest', 'old', 'new') }])
    })

    it('another session, or the record of a Run: its own state, and the queue of before held', () => {
      expect(withUndecided([cutOff], [{ ...own, vendorSessionId: 'other' }])).toEqual([{ ...own, vendorSessionId: 'other', queue: queue(true, 'old', 'new') }])
      expect(withUndecided([{ ...cutOff, runId: RUN }], [own])).toEqual([{ ...own, queue: queue(true, 'old', 'new') }])
      expect(withUndecided([{ ...cutOff, queue: queue(false) }], [{ ...own, vendorSessionId: 'other' }])).toEqual([{ ...own, vendorSessionId: 'other' }])
    })

    it('a Run has the Orchestrator: its record alone, and the queue of before in one apart, with what Start now put aside behind it', () => {
      const run: LiveSession = { ...own, state: 'busy', runId: RUN, vendorSessionId: 'wave', queue: queue(false) }
      const aside: LiveSession = { ...own, paused: true, queue: queue(true, 'aside') }
      const [first, apart, ...rest] = withUndecided([cutOff], [run, aside])
      expect(first).toEqual(run)
      expect(apart).toMatchObject({ runId: null, state: 'idle', paused: true, queue: { held: true } })
      expect(texts(apart)).toEqual(['old', 'aside'])
      expect(rest).toEqual([])
      expect(withUndecided([cutOff], [aside]).map(texts)).toEqual([['old', 'aside']])
      expect(withUndecided([{ ...cutOff, queue: queue(false) }], [run])).toEqual([run])
    })
  })
})

describe('a file of the run before this build cannot read (worfy-polish ticket 521)', () => {
  const QUEUED = 'rename the table orders_old'
  const queued: LiveSession = { ...record, queue: { items: [{ text: QUEUED, files: [], images: [] }], held: false } }
  const good = { version: LIVE_SESSIONS_VERSION, sessions: [queued] }
  const names = (): string[] => readdirSync(join(dir, 'p1')).sort()
  const asides = (): string[] => names().filter((name) => name.startsWith(`${LIVE_SESSIONS_FILE}.unreadable-`))
  const textOf = (name: string): string => readFileSync(join(dir, 'p1', name), 'utf8')
  /** Another Node of the Project, node-9, begins a turn: the watcher writes the file. */
  const works = ({ registry, live }: ReturnType<typeof watcher>, state: 'busy' | 'idle' = 'busy'): void => {
    registry.sessions.set('s9', { sdkId: 'sdk-9', unattended: false })
    live.node(nodeView('s9', 'node-9'))
    registry.state('s9', state)
  }
  const nodesIn = (): string[] => recordsOf().map((each) => each.nodeId)

  it.each([
    ['of another version, a newer build after Roll back', JSON.stringify({ ...good, version: LIVE_SESSIONS_VERSION + 1 })],
    ['of no version', JSON.stringify({ sessions: [queued] })],
    ['damaged at its end', JSON.stringify(good, null, 2).slice(0, -3)],
    ['with no list of records', JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: { first: queued } })],
  ])('%s is set aside whole before the next turn writes the file; the log names it, never its text', async (_what, text) => {
    writeFileSync(fileOf(), text)
    const made = watcher()
    expect(made.live.before('p1')).toEqual([])
    works(made)
    await made.live.settled()
    expect(nodesIn()).toEqual(['node-9'])
    expect(asides()).toHaveLength(1)
    expect(textOf(asides()[0]!)).toBe(text)
    const said = vi.mocked(console.warn).mock.calls.flat().map(String).join('\n')
    expect(said).toContain(asides()[0])
    expect(said).not.toContain('orders_old')
  })

  it.each(['sessions', 'runs'] as const)('one record it does not know in `%s` costs none of the others, and stays in a copy of the file, made once', async (list) => {
    const strange = { ...queued, nodeId: 'node-3', state: 'dreaming' }
    const text = JSON.stringify({ ...good, runs: [], [list]: [strange, { ...queued, nodeId: 'node-2' }] })
    writeFileSync(fileOf(), text)
    const first = watcher()
    expect([...first.live.before('p1'), ...first.live.runQueues('p1')].map((each) => each.nodeId)).toEqual(list === 'sessions' ? ['node-2'] : ['node-1', 'node-2'])
    expect(console.warn).toHaveBeenCalledTimes(1)
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`1 of the records .* is kept as ${asides()[0]}`)))
    expect(vi.mocked(console.warn).mock.calls.flat().join()).not.toContain('orders_old')
    works(first)
    await first.live.settled()
    expect(asides().map(textOf)).toEqual([text])
    expect(readFileSync(fileOf(), 'utf8')).toContain('node-2')
    first.live.stop()
    // The file has no such record any more, also when no Session of that start worked.
    const second = watcher()
    second.live.before('p1')
    expect(asides()).toHaveLength(1)
  })

  it('a start that only read a file with such a record leaves the next one nothing to set aside', async () => {
    writeFileSync(fileOf(), JSON.stringify({ ...good, sessions: [queued, { nodeId: 7 }] }))
    const first = watcher()
    expect(first.live.before('p1')).toEqual([queued])
    await first.live.settled()
    first.live.stop()
    expect(watcher().live.before('p1')).toEqual([queued])
    expect(asides()).toHaveLength(1)
  })

  // The system refuses the read itself: a mode keeps nobody out on Windows, nor root anywhere.
  describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('that the system refuses', () => {
    const refuse = (): void => chmodSync(fileOf(), 0o000)
    const allow = (): void => chmodSync(fileOf(), 0o600)

    it('is not written while it is refused, and read with no further change once it is not: its queue stays beside the new record', async () => {
      writeFileSync(fileOf(), JSON.stringify(good))
      refuse()
      const made = watcher()
      expect(made.live.before('p1')).toEqual([])
      works(made)
      await made.live.settled()
      expect(() => made.live.waitingNodes('p1')).toThrow('cannot be read')
      expect(console.warn).toHaveBeenCalledTimes(1)
      allow()
      expect(textOf(LIVE_SESSIONS_FILE)).toBe(JSON.stringify(good))
      await vi.waitFor(() => expect(nodesIn()).toEqual(['node-1', 'node-9']), { timeout: ms(5_000) })
      expect(recordsOf()[0]?.queue.items.map((item) => item.text)).toEqual([QUEUED])
      expect([...made.live.waitingNodes('p1')]).toEqual(['node-1'])
      expect(asides()).toEqual([])
      made.live.stop()
    })

    it('until it is read nothing says that no message waits; read late, one there waits for the next start', async () => {
      const ofRun = { ...queued, nodeId: 'node-run' }
      writeFileSync(fileOf(), JSON.stringify({ ...good, sessions: [queued, { ...queued, nodeId: 'node-2', queue: { items: [], held: false } }], runs: [ofRun] }))
      refuse()
      const { live } = watcher()
      expect(live.notRead('p1')).toBe(true)
      expect(() => live.runQueues('p1')).toThrow('cannot be read')
      expect(() => live.runQueue('p1', 'node-run')).toThrow('cannot be read')
      expect(['node-1', 'node-run', 'node-2'].map((nodeId) => live.messageWaits('p1', nodeId))).toEqual(['not read', 'not read', 'not read'])
      allow()
      await vi.waitFor(() => expect(live.notRead('p1')).toBe(false), { timeout: ms(5_000) })
      expect(live.runQueue('p1', 'node-run')).toEqual(ofRun)
      expect(['node-1', 'node-run', 'node-2'].map((nodeId) => live.messageWaits('p1', nodeId))).toEqual(['next start', 'next start', false])
      // Read at once, it waits for a Continue of this start.
      expect(['node-1', 'node-run', 'node-2'].map((nodeId) => watcher().live.messageWaits('p1', nodeId))).toEqual(['continue', 'continue', false])
    })

    it('a turn made and ended meanwhile takes the old record of its Node away: the next start does not find it cut off', async () => {
      writeFileSync(fileOf(), JSON.stringify({ ...good, sessions: [{ ...record, nodeId: 'node-9', queue: { items: [], held: false } }, queued] }))
      refuse()
      const made = watcher()
      works(made)
      made.registry.state('s9', 'idle')
      await made.live.settled()
      expect(made.live.notRead('p1')).toBe(true)
      allow()
      await vi.waitFor(() => expect(nodesIn()).toEqual(['node-1']), { timeout: ms(5_000) })
    })

    // The first read that goes through may be that of a question, before the watcher's own next try.
    const QUESTIONS: readonly [string, (live: LiveSessions) => unknown][] = [
      ['waitingNodes, of the archive', (live) => live.waitingNodes('p1')],
      ['messageWaits, of Remove worktree', (live) => live.messageWaits('p1', 'node-1')],
      ['notRead, of the start of a run', (live) => live.notRead('p1')],
    ]
    it.each(QUESTIONS)('what was queued meanwhile is in the file once a question reads it, before the quit and after it: %s', async (_what, ask) => {
      writeFileSync(fileOf(), JSON.stringify(good))
      refuse()
      const made = watcher()
      works(made, 'idle')
      made.registry.emit('s9', { type: 'queue', items: [{ id: 'a', text: 'typed meanwhile' }], paused: true })
      allow()
      ask(made.live)
      await made.live.settled()
      const texts = (): string[] => recordsOf().flatMap((each) => each.queue.items.map((item) => item.text))
      expect(texts()).toEqual([QUEUED, 'typed meanwhile'])
      made.live.stop()
      await made.live.settled()
      expect(texts()).toEqual([QUEUED, 'typed meanwhile'])
    })

    it.each(QUESTIONS)('the old record of a turn made and ended meanwhile goes, too, once a question reads the file: %s', async (_what, ask) => {
      writeFileSync(fileOf(), JSON.stringify({ ...good, sessions: [{ ...record, nodeId: 'node-9', queue: { items: [], held: false } }, queued] }))
      refuse()
      const made = watcher()
      works(made)
      made.registry.state('s9', 'idle')
      allow()
      ask(made.live)
      await made.live.settled()
      expect(nodesIn()).toEqual(['node-1'])
      made.live.stop()
    })

    it('readSoon waits some seconds for the file, once a Project; a quit meanwhile ends the wait and is no answer', async () => {
      writeFileSync(fileOf(), JSON.stringify(good))
      expect(await watcher().live.readSoon('p1')).toBe('read')
      refuse()
      const held = watcher().live
      setTimeout(allow, 300)
      expect(await held.readSoon('p1')).toBe('read')
      expect(held.before('p1')).toEqual([queued])

      refuse()
      const { live } = watcher()
      const from = performance.now()
      expect(await live.readSoon('p1')).toBe('not read')
      expect(performance.now() - from).toBeGreaterThan(2_500)
      const again = performance.now()
      expect(await live.readSoon('p1')).toBe('not read')
      expect(performance.now() - again).toBeLessThan(ms(1_000))

      const quits = watcher().live
      const waited = quits.readSoon('p1')
      allow()
      // Its last chance reads the file, which is no reason to begin anything.
      quits.stop()
      expect(await waited).toBe('quit')
    }, ms(20_000))

    it('a refusal of a moment is waited out: the records are there at the first question', () => {
      writeFileSync(fileOf(), JSON.stringify(good))
      refuse()
      // The first pause between two tries is when the other program lets the file go.
      const wait = vi.spyOn(Atomics, 'wait').mockImplementation(() => (allow(), 'timed-out'))
      expect(watcher().live.before('p1')).toEqual([queued])
      expect(wait).toHaveBeenCalledTimes(1)
      expect(console.warn).not.toHaveBeenCalled()
    })

    it('the quit is its last chance: read then, the records of both runs are in the file; refused still, it is as it was', async () => {
      writeFileSync(fileOf(), JSON.stringify(good))
      refuse()
      const made = watcher()
      works(made)
      allow()
      made.live.stop()
      await made.live.settled()
      expect(nodesIn()).toEqual(['node-1', 'node-9'])

      writeFileSync(fileOf(), JSON.stringify(good))
      refuse()
      const again = watcher()
      works(again)
      again.live.stop()
      await again.live.settled()
      allow()
      expect(textOf(LIVE_SESSIONS_FILE)).toBe(JSON.stringify(good))
    })

    it('a damaged file that cannot be put aside is not written over either', async () => {
      writeFileSync(fileOf(), 'half of ' + QUEUED)
      chmodSync(join(dir, 'p1'), 0o500)
      const made = watcher()
      try {
        works(made)
        await made.live.settled()
      } finally {
        chmodSync(join(dir, 'p1'), 0o700)
      }
      expect(names().map(textOf)).toEqual(['half of ' + QUEUED])
      await vi.waitFor(() => expect(nodesIn()).toEqual(['node-9']), { timeout: ms(5_000) })
      expect(asides().map(textOf)).toEqual(['half of ' + QUEUED])
      made.live.stop()
    })
  })
})

describe('a write the disk refuses with no "yes" waiting for it (worfy-polish ticket 521)', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => void vi.useRealTimers())
  const full = () => {
    const disk = { full: true, tries: 0 }
    const fs: LiveSessionsFs = {
      ...realFs,
      writeFile: async (file, text) => {
        disk.tries += 1
        if (disk.full) throw Object.assign(new Error(`ENOSPC: no space left on device, open '${file}'`), { code: 'ENOSPC' })
        await realFs.writeFile(file, text)
      },
    }
    return { disk, made: watcher(fs) }
  }
  const queueOne = ({ registry, live }: ReturnType<typeof watcher>): void => {
    live.node(nodeView('s1'))
    registry.queue('s1', ['the only copy'])
  }
  const pass = async (live: LiveSessions, ms: number): Promise<void> => {
    await live.settled()
    await vi.advanceTimersByTimeAsync(ms)
    await live.settled()
    await vi.advanceTimersByTimeAsync(0)
  }

  it('is tried again by itself, also long after, until the disk takes it; the log says it once', async () => {
    const { disk, made } = full()
    queueOne(made)
    for (const ms of [...YES_PAUSES_MS, 4_000, 4_000]) await pass(made.live, ms)
    expect(disk.tries).toBe(1 + YES_PAUSES_MS.length + 2)
    expect(console.warn).toHaveBeenCalledTimes(1)
    disk.full = false
    await pass(made.live, 4_000)
    expect(recordsOf()[0]?.queue.items.map((item) => item.text)).toEqual(['the only copy'])
    const { tries } = disk
    await pass(made.live, 60_000)
    expect(disk.tries).toBe(tries)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('no try goes on after the quit, nor for a Project taken out of the list', async () => {
    const quit = full()
    queueOne(quit.made)
    await quit.made.live.settled()
    quit.made.live.stop()
    await pass(quit.made.live, 0)
    expect(vi.getTimerCount()).toBe(0)

    let listed = true
    let sink: EventSink = () => undefined
    const live = new LiveSessions({
      observe: (given) => ((sink = given), () => undefined),
      observeInput: () => () => undefined,
      session: () => null,
      dirOf: (projectId) => {
        if (!listed) throw new Error('not in the list')
        return join(dir, projectId)
      },
      fs: { ...realFs, writeFile: () => Promise.reject(new Error('refused')) },
    })
    live.node(nodeView('s1'))
    sink('s1', { type: 'queue', items: [{ id: 'q', text: 'x' }], paused: false })
    await live.settled()
    expect(vi.getTimerCount()).toBe(1)
    listed = false
    await pass(live, YES_PAUSES_MS[0])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('LiveSessions', () => {
  it('a Session Node in a turn with a queue gets a record; idle with an empty queue, it goes', async () => {
    const { registry, live } = watcher()
    registry.sessions.set('s1', { sdkId: 'sdk-1', unattended: false })
    live.node(nodeView('s1'))
    registry.state('s1', 'busy')
    registry.queue('s1', ['a', 'b\n\nAttached files: /tmp/notes.md'])
    await live.settled()
    expect(recordsOf()).toEqual([
      {
        nodeId: 'node-1',
        kind: 'session-node',
        vendor: 'claude',
        vendorSessionId: 'sdk-1',
        state: 'busy',
        queue: { items: [{ text: 'a', files: [], images: [] }, { text: 'b', files: ['/tmp/notes.md'], images: [] }], held: false },
        runId: null,
        lastEventAt: 1_000,
        continuedAt: [],
      },
    ])
    registry.queue('s1', ['a', 'b'], true)
    registry.state('s1', 'idle')
    await live.settled()
    expect(recordsOf()).toMatchObject([{ state: 'idle', queue: { held: true } }])
    registry.queue('s1', [])
    await live.settled()
    expect(recordsOf()).toEqual([])
  })

  it('leaves the file of the run before alone until a Session of this run has a record', async () => {
    const { registry, live } = watcher()
    writeFileSync(fileOf(), JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [record] }))
    live.node(nodeView('s1'))
    registry.state('s1', 'idle')
    registry.queue('s1', [])
    await live.settled()
    expect(recordsOf()).toEqual([record])
  })

  it('a write that crashes halfway leaves the file as it was, and no temporary file', async () => {
    let crash = false
    const fs: LiveSessionsFs = {
      ...realFs,
      writeFile: async (file, text) => {
        if (!crash) return realFs.writeFile(file, text)
        // Half of the text reaches the disk, then the process "dies" in the middle of the write.
        await realFs.writeFile(file, text.slice(0, text.length / 2))
        throw new Error('crashed mid-write')
      },
    }
    const { registry, live } = watcher(fs)
    registry.sessions.set('s1', { sdkId: 'sdk-1', unattended: false })
    live.node(nodeView('s1'))
    registry.state('s1', 'busy')
    await live.settled()
    const before = readFileSync(fileOf(), 'utf8')
    crash = true
    registry.queue('s1', ['queued while the write crashed'])
    await live.settled()
    expect(readFileSync(fileOf(), 'utf8')).toBe(before)
    expect(recordsOf()).toMatchObject([{ nodeId: 'node-1', queue: { items: [] } }])
    expect(readdirSync(join(dir, 'p1'))).toEqual([LIVE_SESSIONS_FILE])
    // The next change writes again.
    crash = false
    registry.queue('s1', ['queued while the write crashed', 'and one more'])
    await live.settled()
    expect(recordsOf()[0]?.queue.items.map((item) => item.text)).toEqual(['queued while the write crashed', 'and one more'])
  })

  it('changes made while a write runs wait for it: one write at a time, the latest state last', async () => {
    let running = 0
    let most = 0
    let writes = 0
    const gates: (() => void)[] = []
    const fs: LiveSessionsFs = {
      ...realFs,
      writeFile: async (file, text) => {
        running += 1
        writes += 1
        most = Math.max(most, running)
        // Every write but the last waits for the test; the first is held while the changes come.
        await new Promise<void>((done) => gates.push(done))
        await realFs.writeFile(file, text)
        running -= 1
      },
    }
    const { registry, live } = watcher(fs)
    live.node(nodeView('s1'))
    registry.state('s1', 'busy')
    await vi.waitFor(() => expect(gates).toHaveLength(1))
    const texts: string[] = []
    for (let n = 1; n <= 10; n += 1) {
      texts.push(`message ${n}`)
      registry.queue('s1', texts)
    }
    // Let every write that starts go, in the order they started.
    const releasing = setInterval(() => gates.shift()?.(), 1)
    try {
      await live.settled()
    } finally {
      clearInterval(releasing)
    }
    expect(most).toBe(1)
    // The ten changes made during the first write go out together in one more write.
    expect(writes).toBe(2)
    expect(recordsOf()[0]?.queue.items.map((item) => item.text)).toEqual(texts)
  })

  it("a scheduled run's Session gets no record, so a restart never continues it as a person's; given back, it does (worfy-schedules ticket 06)", async () => {
    const { registry, live } = watcher()
    registry.sessions.set('s1', { sdkId: 'sdk-1', unattended: false })
    registry.sessions.set('run-1', { sdkId: 'sdk-run', unattended: true })
    live.node(nodeView('s1'))
    live.node(nodeView('run-1', 'node-run'))
    markRunSession('run-1')
    try {
      registry.state('s1', 'busy')
      registry.state('run-1', 'busy')
      await live.settled()
      expect(recordsOf().map((each) => each.nodeId)).toEqual(['node-1'])
    } finally {
      unmarkRunSession('run-1')
    }
    // Given back (Session.becomeAttended): attended from now on, a person's.
    registry.sessions.set('run-1', { sdkId: 'sdk-run', unattended: false })
    registry.queue('run-1', ['next'])
    await live.settled()
    expect(recordsOf().map((each) => each.nodeId)).toEqual(['node-1', 'node-run'])
  })

  describe('what a person wrote in the Session of a scheduled run (worfy-polish ticket 478)', () => {
    // The list of the runs' Sessions outlives a test: an id of its own each time.
    let run: string
    beforeEach(() => {
      run = `run-${randomUUID()}`
    })
    const readFile = () => parseLiveSessionsFile(readFileSync(fileOf(), 'utf8'), (line) => expect.fail(line))
    const ofRun: LiveSession = { ...record, nodeId: 'node-run', vendorSessionId: 'sdk-run' }
    const left = (runs: LiveSession[], sessions: LiveSession[] = []) => writeFileSync(fileOf(), JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions, runs }))

    it('stands apart from the records of persons, marked by the run or not yet; given to the person, it is one of them; the file never has it twice', async () => {
      const { registry, live } = watcher()
      registry.sessions.set(run, { sdkId: 'sdk-run', unattended: true })
      live.node(nodeView(run, 'node-run'))
      registry.state(run, 'busy')
      await live.settled()
      expect(existsSync(fileOf())).toBe(false)
      registry.queue(run, ['next'])
      await live.settled()
      expect(readFile()).toMatchObject({ sessions: [], runs: [{ nodeId: 'node-run', vendorSessionId: 'sdk-run', state: 'busy', queue: { items: [{ text: 'next' }], held: false }, runId: null }] })
      const once = readFileSync(fileOf(), 'utf8')
      markRunSession(run)
      registry.state(run, 'busy')
      await live.settled()
      expect(readFileSync(fileOf(), 'utf8')).toBe(once)
      giveRunSession(run)
      registry.queue(run, ['next'], true)
      await live.settled()
      expect(JSON.parse(readFileSync(fileOf(), 'utf8'))).toMatchObject({ sessions: [{ nodeId: 'node-run', queue: { held: true } }] })
      expect(JSON.parse(readFileSync(fileOf(), 'utf8'))).not.toHaveProperty('runs')
    })

    it('taken out of the queue by the person, it is gone from the file', async () => {
      const { registry, live } = watcher()
      registry.sessions.set(run, { sdkId: 'sdk-run', unattended: true })
      live.node(nodeView(run, 'node-run'))
      registry.state(run, 'busy')
      registry.queue(run, ['next'])
      await live.settled()
      registry.queue(run, [])
      await live.settled()
      expect(readFile()).toEqual({ sessions: [], runs: [] })
    })

    it('of the run before is no record of continuity, waits at its Node through the writes of others, and goes once it was taken', async () => {
      left([ofRun])
      const { registry, live } = watcher()
      expect(live.before('p1')).toEqual([])
      expect(live.runQueues('p1')).toEqual([ofRun])
      expect(live.runQueue('p1', 'node-run')).toEqual(ofRun)
      expect(live.runQueue('p1', 'node-1')).toBeNull()
      expect(live.waitingNodes('p1')).toEqual(new Set(['node-run']))
      registry.sessions.set('s2', { sdkId: 'sdk-2', unattended: false })
      live.node(nodeView('s2', 'node-2'))
      registry.state('s2', 'busy')
      await live.settled()
      expect(readFile()).toMatchObject({ sessions: [{ nodeId: 'node-2' }], runs: [ofRun] })
      live.releaseRun('p1', 'node-1')
      live.releaseRun('p1', 'node-run')
      await live.settled()
      expect(readFile()).toMatchObject({ sessions: [{ nodeId: 'node-2' }], runs: [] })
      expect(live.waitingNodes('p1')).toEqual(new Set())
    })

    it('a build that does not know the field reads the records of persons as before', () => {
      left([ofRun], [record])
      const older = liveSessionsFileSchema.omit({ runs: true })
      expect(older.parse(JSON.parse(readFileSync(fileOf(), 'utf8')))).toEqual({ version: LIVE_SESSIONS_VERSION, sessions: [record] })
      // And its own file has no runs.
      expect(parseLiveSessionsFile(JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [record] }), (line) => expect.fail(line))).toEqual({ sessions: [record], runs: [] })
    })
  })

  it('an Interrupt that held the queue is in its record; a queue held for another reason has no word of one (worfy-polish ticket 478)', async () => {
    const { registry, live } = watcher()
    registry.sessions.set('s1', { sdkId: 'sdk-1', unattended: false })
    live.node(nodeView('s1'))
    registry.queue('s1', ['next'], true)
    await live.settled()
    expect(recordsOf()[0]?.queue).toEqual({ items: [{ text: 'next', files: [], images: [] }], held: true })
    registry.queue('s1', ['next'], true, true)
    await live.settled()
    expect(recordsOf()[0]?.queue).toMatchObject({ held: true, interrupted: true })
    // And survives the queue of before the restart that goes before it.
    const own = recordsOf()[0]!
    const before: LiveSession = { ...record, state: 'idle' }
    expect(withUndecided([before], [own])[0]?.queue).toMatchObject({ held: true, interrupted: true })
    expect(withUndecided([{ ...before, queue: { ...before.queue, held: true } }], [{ ...own, queue: { ...own.queue, held: false, interrupted: undefined } }])[0]?.queue).not.toHaveProperty('interrupted')
  })

  it('a Session its run gave to a person has a record, also while its agent has not answered that and it is unattended still (worfy-polish ticket 476)', async () => {
    const { registry, live } = watcher()
    registry.sessions.set('run-given', { sdkId: 'sdk-run', unattended: true })
    live.node(nodeView('run-given', 'node-run'))
    markRunSession('run-given')
    registry.state('run-given', 'idle')
    giveRunSession('run-given')
    registry.queue('run-given', ['next'], true)
    await live.settled()
    expect(recordsOf()).toMatchObject([{ nodeId: 'node-run', vendorSessionId: 'sdk-run', state: 'idle', queue: { items: [{ text: 'next' }], held: true } }])
  })

  it("a run's Session resumed after a restart gets no record before the run marks it, and the file of the launch before survives (worfy-schedules ticket 16)", async () => {
    const before = `${JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [record] }, null, 2)}\n`
    writeFileSync(fileOf(), before)
    const { registry, live } = watcher()
    // NodeSessions.resumeScheduled: the Node's view, then the run's unattended Session in a turn — all before watch() marks it.
    registry.sessions.set('pending-run', { sdkId: 'sdk-run', unattended: true })
    live.node(nodeView('pending-run', 'node-run'))
    registry.state('pending-run', 'starting')
    registry.state('pending-run', 'busy')
    registry.queue('pending-run', [])
    await live.settled()
    expect(readFileSync(fileOf(), 'utf8')).toBe(before)
    // A person's Session of this launch writes the file: the run's Session is not among its records either. The one of the
    // launch before is, until continuity.ts decides on it (worfy-polish ticket 332).
    registry.sessions.set('s2', { sdkId: 'sdk-2', unattended: false })
    live.node(nodeView('s2', 'node-2'))
    registry.state('s2', 'busy')
    await live.settled()
    expect(recordsOf().map((each) => each.nodeId)).toEqual(['node-1', 'node-2'])
  })

  it('a resumed Session keeps its record through its rename, and a late view with its old id', async () => {
    const { registry, live } = watcher()
    live.node(nodeView('pending-1'))
    registry.state('pending-1', 'busy')
    registry.sessions.set('sdk-1', { sdkId: 'sdk-1', unattended: false })
    registry.emit('sdk-1', { type: 'renamed', from: 'pending-1' })
    // The view the Node published before the rename arrives after it.
    live.node(nodeView('pending-1'))
    await live.settled()
    expect(recordsOf()).toMatchObject([{ nodeId: 'node-1', vendorSessionId: 'sdk-1', state: 'busy' }])
    registry.state('sdk-1', 'idle')
    await live.settled()
    expect(recordsOf()).toEqual([])
  })

  it('an Orchestrator owned by a running Run names it; one a person runs does not', async () => {
    const { registry, live } = watcher()
    registry.sessions.set('o1', { sdkId: 'sdk-o', unattended: true })
    live.orchestrator({ projectId: 'p1', nodeId: 'orch', sessionId: 'o1', state: 'idle', error: null, vendor: 'codex', model: null, costUsd: 0, statusBlock: null, version: 1 })
    live.autopilot({ projectId: 'p1', status: 'running', run: RUN })
    registry.state('o1', 'busy')
    await live.settled()
    expect(recordsOf()).toMatchObject([{ nodeId: 'orch', kind: 'orchestrator', vendor: 'codex', runId: RUN }])
    live.autopilot({ projectId: 'p1', status: 'stopped', run: RUN })
    await live.settled()
    expect(recordsOf()).toMatchObject([{ nodeId: 'orch', runId: null }])
    // A run accepted while a person's turn runs does not own that turn.
    registry.sessions.set('o1', { sdkId: 'sdk-o', unattended: false })
    live.autopilot({ projectId: 'p1', status: 'waiting', run: RUN })
    await live.settled()
    expect(recordsOf()).toMatchObject([{ nodeId: 'orch', runId: null }])
  })

  it('the time of the last event alone rewrites a record once in TOUCH_MS', async () => {
    const { registry, live } = watcher()
    live.node(nodeView('s1'))
    registry.state('s1', 'busy')
    await live.settled()
    now += TOUCH_MS - 1
    registry.emit('s1', { type: 'text', text: 'streaming' } as AgentEvent)
    await live.settled()
    expect(recordsOf()[0]?.lastEventAt).toBe(1_000)
    now += 1
    registry.emit('s1', { type: 'text', text: 'streaming' } as AgentEvent)
    await live.settled()
    expect(recordsOf()[0]?.lastEventAt).toBe(1_000 + TOUCH_MS)
  })

  it('an action of a person counts as the last event', async () => {
    const { registry, live } = watcher()
    live.node(nodeView('s1'))
    registry.state('s1', 'busy')
    await live.settled()
    now += 5
    for (const listener of registry.inputs) listener({ id: 's1' } as Session, 'interrupt')
    await live.settled()
    expect(recordsOf()[0]?.lastEventAt).toBe(1_005)
  })

  it('counts the automatic continuations of the last hour', async () => {
    const { registry, live } = watcher()
    live.node(nodeView('s1'))
    registry.state('s1', 'busy')
    live.noteContinued('node-1', 0)
    now = 2 * 60 * 60_000
    live.noteContinued('node-1')
    await live.settled()
    expect(recordsOf()[0]?.continuedAt).toEqual([2 * 60 * 60_000])
  })

  it('after stop, the closing of the Sessions leaves the file as it was', async () => {
    const { registry, live } = watcher()
    live.node(nodeView('s1'))
    registry.state('s1', 'busy')
    await live.settled()
    live.stop()
    registry.state('s1', 'closed')
    await live.settled()
    expect(recordsOf()).toMatchObject([{ nodeId: 'node-1', state: 'busy' }])
  })

  it('a Session that closes loses its record, its queue with it', async () => {
    const { registry, live } = watcher()
    live.node(nodeView('s1'))
    registry.state('s1', 'busy')
    registry.queue('s1', ['never sent'], true)
    await live.settled()
    expect(recordsOf()).toHaveLength(1)
    registry.state('s1', 'closed')
    await live.settled()
    expect(recordsOf()).toEqual([])
  })
})

// The record names the calls that wait for a permission as not started, so no "yes" may reach an agent while the file on
// the disk still says it: a crash right after the answer would call a command that runs one that never began.
describe('the calls that wait for a permission (worfy-polish ticket 504)', () => {
  const asks = (requestId: string, toolUseId: string): AgentEvent => ({
    type: 'permission_request',
    requestId,
    subject: 'Bash',
    toolName: 'Bash',
    toolUseId,
    input: {},
    title: null,
    description: null,
    blockedPath: null,
    suggestions: [],
    options: [{ id: 'allow', label: 'Allow', kind: 'allow' }],
  })
  const allowed = (requestId: string): AgentEvent => ({ type: 'permission_resolved', requestId, decision: 'allow' })
  /** A Session in a turn whose call `t1` waits, as the file says. */
  const waiting = async (fs?: LiveSessionsFs) => {
    const made = watcher(fs)
    made.live.node(nodeView('s1'))
    made.registry.state('s1', 'needs_permission')
    made.registry.emit('s1', asks('r1', 't1'))
    await made.live.settled()
    return made
  }
  /** Which calls the file names now; null: there is no file. */
  const named = (): string[] | null => (existsSync(fileOf()) ? recordsOf().flatMap((each) => each.waitingCalls ?? []) : null)

  it('are in the record while their request is open, and out of it once it is answered; a record without any has no field', async () => {
    const { registry, live } = await waiting()
    expect(recordsOf()).toMatchObject([{ state: 'needs_permission', waitingCalls: ['t1'] }])
    registry.emit('s1', asks('r2', 't2'))
    await live.settled()
    expect(named()).toEqual(['t1', 't2'])
    registry.emit('s1', allowed('r1'))
    await live.settled()
    expect(named()).toEqual(['t2'])
    registry.emit('s1', { type: 'permission_resolved', requestId: 'r2', decision: 'deny' })
    await live.settled()
    expect(recordsOf()[0]).not.toHaveProperty('waitingCalls')
  })

  it('a file of a build without the field reads as before, and one with it reads back as written', () => {
    const fail = (line: string): never => expect.fail(line)
    expect(parseLiveSessions(JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [record] }), fail)).toEqual([record])
    const asked: LiveSession = { ...record, state: 'needs_permission', waitingCalls: ['t1'] }
    expect(parseLiveSessions(JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [asked] }), fail)).toEqual([asked])
  })

  it('stay with the turn the run before left until it is decided on', () => {
    const left: LiveSession = { ...record, waitingCalls: ['t1'] }
    expect(withUndecided([left], [{ ...record, state: 'idle', queue: { items: [], held: false } }])).toMatchObject([{ state: 'busy', waitingCalls: ['t1'] }])
  })

  /** What waits for a "yes" nobody withdraws. */
  const beforeYes = (live: LiveSessions, toolUseId: string | null) => live.beforeYes(toolUseId, new AbortController().signal)

  it('no "yes" waits for a call no file names: one of no call, one never recorded, one written out already', async () => {
    const { registry, live } = await waiting()
    expect(beforeYes(live, null)).toBeNull()
    expect(beforeYes(live, 't9')).toBeNull()
    registry.emit('s1', allowed('r1'))
    await live.settled()
    expect(beforeYes(live, 't1')).toBeNull()
  })

  it('the "yes" waits until the file on the disk does not name the call', async () => {
    const { registry, live } = await waiting()
    registry.emit('s1', allowed('r1'))
    expect(named()).toEqual(['t1'])
    const yes = beforeYes(live, 't1')
    expect(yes).not.toBeNull()
    expect(await yes?.then((may) => ({ may, named: named() }))).toEqual({ may: 'go', named: [] })
  })

  it('also when the write that names the call is still under way at the answer', async () => {
    const gates: (() => void)[] = []
    const fs: LiveSessionsFs = {
      ...realFs,
      rename: async (from, to) => {
        await new Promise<void>((done) => gates.push(done))
        await realFs.rename(from, to)
      },
    }
    const { registry, live } = watcher(fs)
    live.node(nodeView('s1'))
    registry.state('s1', 'needs_permission')
    registry.emit('s1', asks('r1', 't1'))
    await vi.waitFor(() => expect(gates).toHaveLength(1))
    registry.emit('s1', allowed('r1'))
    let may: string | null = null
    const yes = beforeYes(live, 't1')
    expect(yes).not.toBeNull()
    void yes?.then((answer) => (may = answer))
    gates.shift()?.()
    await vi.waitFor(() => expect(gates).toHaveLength(1))
    // The first write named the call; the second, without it, is not on the disk yet.
    expect(named()).toEqual(['t1'])
    expect(may).toBeNull()
    gates.shift()?.()
    await vi.waitFor(() => expect(may).toBe('go'))
    expect(named()).toEqual([])
  })

  describe('a disk that refuses', () => {
    // Only the pauses are on the test's clock: the files are real.
    beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
    afterEach(() => void vi.useRealTimers())

    /** The disk as a test breaks it: how many more writes fail, and whether the file can be replaced or removed. */
    const breaking = () => {
      const disk = { failing: 0, locked: false, tries: 0 }
      const fs: LiveSessionsFs = {
        ...realFs,
        writeFile: async (file, text) => {
          if (disk.failing === 0) return realFs.writeFile(file, text)
          disk.failing -= 1
          throw new Error('no space left')
        },
        rename: async (from, to) => {
          disk.tries += 1
          if (disk.locked) throw new Error('EPERM: the file is held')
          await realFs.rename(from, to)
        },
        rm: async (file) => {
          if (disk.locked && file === fileOf()) throw new Error('EBUSY: the file is held')
          await realFs.rm(file)
        },
      }
      return { disk, fs }
    }
    /** Lets `ms` pass, with the writes before and after it done. */
    const pass = async (live: LiveSessions, ms: number): Promise<void> => {
      await live.settled()
      await vi.advanceTimersByTimeAsync(ms)
      await live.settled()
      await vi.advanceTimersByTimeAsync(0)
    }
    /** The call `t1` allowed on a disk that refuses now, and what its "yes" got so far. */
    const allowing = async (refuse: (disk: ReturnType<typeof breaking>['disk']) => void) => {
      const { disk, fs } = breaking()
      const made = await waiting(fs)
      refuse(disk)
      made.registry.emit('s1', allowed('r1'))
      const at: { may: string | null; over: AbortController } = { may: null, over: new AbortController() }
      void made.live.beforeYes('t1', at.over.signal)?.then((may) => (at.may = may))
      return { ...made, disk, at }
    }

    it('a write that fails once is tried again before the "yes"', async () => {
      const { live, at } = await allowing((disk) => (disk.failing = 1))
      await pass(live, 0)
      expect(at.may).toBeNull()
      await pass(live, YES_PAUSES_MS[0])
      expect(at.may).toBe('go')
      expect(named()).toEqual([])
    })

    it('a file another program holds is waited for, some ten seconds: let go within them, the "yes" goes', async () => {
      expect(YES_PAUSES_MS.reduce<number>((sum, ms) => sum + ms, 0)).toBe(10_000)
      const { live, disk, at } = await allowing((held) => (held.locked = true))
      for (const ms of YES_PAUSES_MS.slice(0, -1)) await pass(live, ms)
      expect(at.may).toBeNull()
      expect(named()).toEqual(['t1'])
      disk.locked = false
      await pass(live, YES_PAUSES_MS.at(-1) ?? 0)
      expect(at.may).toBe('go')
      expect(named()).toEqual([])
    })

    it('a file that can be neither written nor removed in that time: the call must not start', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const { live, at } = await allowing((disk) => (disk.locked = true))
      for (const ms of YES_PAUSES_MS) {
        expect(at.may).toBeNull()
        await pass(live, ms)
      }
      expect(at.may).toBe('failed')
      expect(named()).toEqual(['t1'])
      expect(error).toHaveBeenCalledTimes(1)
    })

    it('writes that go on failing: the file is removed before the "yes", and its records are written again with no further change', async () => {
      const { live, disk, at } = await allowing((full) => (full.failing = Number.POSITIVE_INFINITY))
      await pass(live, YES_PAUSES_MS[0])
      expect(at.may).toBeNull()
      expect(named()).toEqual(['t1'])
      await pass(live, YES_PAUSES_MS[1])
      expect(at.may).toBe('go')
      expect(named()).toBeNull()
      // No file, so nothing to wait for any more.
      expect(beforeYes(live, 't1')).toBeNull()
      disk.failing = 0
      await pass(live, YES_PAUSES_MS[0])
      expect(recordsOf()).toMatchObject([{ nodeId: 'node-1', state: 'needs_permission' }])
      expect(named()).toEqual([])
    })

    it('the tries of an earlier write stand back for a "yes": the removal comes when it is due', async () => {
      const { disk, fs } = breaking()
      const { registry, live } = await waiting(fs)
      disk.failing = Number.POSITIVE_INFINITY
      registry.emit('s1', asks('r2', 't2'))
      // Two tries of its own are over; the third is due at the very moment of the second one of the "yes", the one that removes.
      for (const ms of YES_PAUSES_MS.slice(0, 2)) await pass(live, ms)
      await pass(live, YES_PAUSES_MS[2] - YES_PAUSES_MS[0] - YES_PAUSES_MS[1])
      expect(vi.getTimerCount()).toBe(1)
      registry.emit('s1', allowed('r1'))
      let may: string | null = null
      void live.beforeYes('t1', new AbortController().signal)?.then((end) => (may = end))
      for (const ms of YES_PAUSES_MS.slice(0, 2)) await pass(live, ms)
      expect(may).toBe('go')
      expect(named()).toBeNull()
    })

    it('a file that is removed because it could not be replaced is written again at once, before the "yes"', async () => {
      const { disk, fs } = breaking()
      const { registry, live } = await waiting({
        ...fs,
        rename: async (from, to) => {
          if (disk.locked && existsSync(to)) throw new Error('EPERM: the file cannot be replaced')
          await realFs.rename(from, to)
        },
        rm: realFs.rm,
      })
      disk.locked = true
      registry.emit('s1', allowed('r1'))
      let atYes: (string[] | null)[] = []
      void beforeYes(live, 't1')?.then((may) => (atYes = [[may], named()]))
      for (const ms of YES_PAUSES_MS.slice(0, 2)) await pass(live, ms)
      expect(atYes).toEqual([['go'], []])
    })

    it('a quit right after the removal still leaves the records on the disk', async () => {
      const { live, disk, at } = await allowing((full) => (full.failing = Number.POSITIVE_INFINITY))
      for (const ms of YES_PAUSES_MS.slice(0, 2)) await pass(live, ms)
      expect(at.may).toBe('go')
      expect(named()).toBeNull()
      disk.failing = 0
      live.stop()
      await live.settled()
      expect(recordsOf()).toMatchObject([{ nodeId: 'node-1', state: 'needs_permission' }])
    })

    it('no write runs beside the removal: a call that asks meanwhile is named by the file, and its "yes" waits for the disk too', async () => {
      const { disk, fs } = breaking()
      const log: string[] = []
      let removed = (): void => undefined
      const gated: LiveSessionsFs = {
        ...fs,
        writeFile: async (file, text) => {
          log.push('write')
          await fs.writeFile(file, text)
        },
        rm: async (file) => {
          if (file !== fileOf()) return fs.rm(file)
          log.push('remove')
          await new Promise<void>((done) => (removed = done))
          await fs.rm(file)
          log.push('removed')
        },
      }
      const { registry, live } = await waiting(gated)
      // The first write after the answer and the two tries after it.
      disk.failing = 3
      registry.emit('s1', allowed('r1'))
      void beforeYes(live, 't1')
      await pass(live, YES_PAUSES_MS[0])
      log.length = 0
      await vi.advanceTimersByTimeAsync(YES_PAUSES_MS[1])
      await vi.waitFor(() => expect(log).toEqual(['write', 'remove']))
      registry.emit('s1', asks('r2', 't2'))
      // Time enough for a write that did not wait.
      await new Promise((done) => setImmediate(done))
      expect(log).toEqual(['write', 'remove'])
      removed()
      await live.settled()
      expect(log.slice(0, 4)).toEqual(['write', 'remove', 'removed', 'write'])
      expect(named()).toEqual(['t2'])
      registry.emit('s1', allowed('r2'))
      expect(beforeYes(live, 't2')).not.toBeNull()
    })

    it('a "yes" nobody waits for any more, or a stop for the quit, ends the wait at once', async () => {
      const withdrawn = await allowing((disk) => (disk.locked = true))
      await pass(withdrawn.live, YES_PAUSES_MS[0])
      const { tries } = withdrawn.disk
      withdrawn.at.over.abort()
      await vi.advanceTimersByTimeAsync(0)
      expect(withdrawn.at.may).toBe('cancel')
      await withdrawn.live.settled()
      expect(withdrawn.disk.tries).toBe(tries)
      // No try goes on for it but those of the write itself, in one row.
      expect(vi.getTimerCount()).toBe(1)
      withdrawn.live.stop()
      await vi.advanceTimersByTimeAsync(0)

      const stopped = await allowing((disk) => (disk.locked = true))
      await pass(stopped.live, YES_PAUSES_MS[0])
      stopped.live.stop()
      await vi.advanceTimersByTimeAsync(0)
      expect(stopped.at.may).toBe('cancel')
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it('once stopped for the quit there is no "yes", to one that waits for the write either', async () => {
    const { registry, live } = await waiting()
    registry.emit('s1', allowed('r1'))
    const yes = beforeYes(live, 't1')
    live.stop()
    expect(await yes).toBe('cancel')
    expect(await beforeYes(live, 't1')).toBe('cancel')
    expect(await beforeYes(live, null)).toBe('cancel')
  })
})

// worfy-accounts ticket 06 (ADR-0125): the record names the Vendor account of the Session beside its Vendor, as the live
// Session runs under it; a Session that records none (an app of before the ticket) gets none, and such a file still reads.
describe('the Vendor account of a record', () => {
  const WORK = { account: 'work-0123456789', signInFingerprint: `sha256:${'a'.repeat(64)}` }

  it('a Session under account Work is recorded with its account and fingerprint; one under the first account, without a fingerprint while it has none', async () => {
    const { registry, live } = watcher()
    registry.sessions.set('s1', { sdkId: 'sdk-1', unattended: false, account: WORK })
    registry.sessions.set('o1', { sdkId: 'sdk-o', unattended: false, account: { account: 'claude-first', signInFingerprint: null } })
    live.node(nodeView('s1'))
    live.orchestrator(orchestratorView('o1'))
    registry.state('s1', 'busy')
    registry.state('o1', 'busy')
    await live.settled()
    expect(recordsOf().map((each) => [each.nodeId, each.account, each.signInFingerprint])).toEqual([
      ['node-1', WORK.account, WORK.signInFingerprint],
      ['orch', 'claude-first', undefined],
    ])
  })

  it('a Session that records no account gives a record without one, and a record with one reads back as written', async () => {
    const { registry, live } = watcher()
    registry.sessions.set('s1', { sdkId: 'sdk-1', unattended: false })
    live.node(nodeView('s1'))
    registry.state('s1', 'busy')
    await live.settled()
    expect(recordsOf()[0]).not.toHaveProperty('account')
    const text = JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [{ ...record, account: WORK.account, signInFingerprint: WORK.signInFingerprint }] })
    expect(parseLiveSessions(text, (line) => expect.fail(line))).toEqual([{ ...record, account: WORK.account, signInFingerprint: WORK.signInFingerprint }])
  })
})
