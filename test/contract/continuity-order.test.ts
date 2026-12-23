// The start after a restart that cut off Sessions of several Projects (worfy-polish ticket 332): Continuity over the real
// record of live Sessions (src/main/agent/live-sessions.ts), both on the same files. While the Sessions of the first
// Project go on, a person writes to the Orchestrator of the second, or a real Autopilot Run goes on there, and the watcher
// writes its file: every record of before the restart is still decided on, once, with its queue. A crash in the middle of
// the restore leaves the rest to the next start. The Sessions stand in as what they were given.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Continuity, REPLACED_REASON, RUN_OWNS_REASON, type ContinuityDeps } from '../../src/main/agent/continuity'
import { LiveSessions, type LiveSessionsDeps } from '../../src/main/agent/live-sessions'
import type { EventSink } from '../../src/main/agent/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { LIVE_SESSIONS_FILE, LIVE_SESSIONS_VERSION, type LiveSession } from '../../src/shared/agent/live-sessions'
import { makeRunId } from '../../src/shared/autopilot/journal'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import { removeTestTree } from '../remove'
import { EPIC, faultRun, PROJECT, until, type FaultScript } from './autopilot-faults-setup'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const MINUTE = 60_000
const sessionId = (name: string): string => `f0000000-0000-4000-8000-${name.padStart(12, '0')}`
const ORCH = sessionId('0b')
const message = (text: string) => ({ text, files: [], images: [] })

/** The record of a Session Node with a queue, idle, a minute before the start; `over` changes it. */
const cut = (nodeId: string, texts: readonly string[], over: Partial<LiveSession> = {}): LiveSession => ({
  nodeId,
  kind: 'session-node',
  vendor: 'claude',
  vendorSessionId: sessionId('0a'),
  state: 'idle',
  queue: { items: texts.map(message), held: true },
  runId: null,
  lastEventAt: Date.now() - MINUTE,
  continuedAt: [],
  ...over,
})
const orchestratorOf = (nodeId: string, texts: readonly string[], over: Partial<LiveSession> = {}): LiveSession =>
  cut(nodeId, texts, { kind: 'orchestrator', vendorSessionId: ORCH, ...over })

let dir: string
const watchers: LiveSessions[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-continuity-order-'))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(async () => {
  for (const live of watchers.splice(0)) {
    live.stop()
    await live.settled()
  }
  vi.restoreAllMocks()
  removeTestTree(dir)
})

const file = (projectId: string): string => join(dir, projectId, LIVE_SESSIONS_FILE)
const write = (projectId: string, sessions: readonly LiveSession[]): void => {
  mkdirSync(join(dir, projectId), { recursive: true })
  writeFileSync(file(projectId), JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions }))
}
const onDisk = (projectId: string): LiveSession[] => (JSON.parse(readFileSync(file(projectId), 'utf8')) as { sessions: LiveSession[] }).sessions

const view = (projectId: string, nodeId: string, id: string): OrchestratorView => ({ projectId, nodeId, sessionId: id, state: 'idle', error: null, vendor: 'claude', model: null, costUsd: 0, statusBlock: null, version: 1 })

/** A registry of Sessions that a test drives by their events. */
function registry() {
  const sinks = new Set<EventSink>()
  const sessions = new Map<string, { sdkId: string | null; unattended: boolean }>()
  return {
    sessions,
    emit: (id: string, event: AgentEvent): void => {
      for (const sink of sinks) sink(id, event)
    },
    parts: {
      observe: (sink: EventSink) => {
        sinks.add(sink)
        return () => sinks.delete(sink)
      },
      observeInput: () => () => undefined,
      session: (id: string) => sessions.get(id) ?? null,
    } satisfies Partial<LiveSessionsDeps>,
  }
}

/** One start of worfy over the Projects' files: the watcher, the continuation, and what each Session was given. */
function start(projectIds: readonly string[], parts: Pick<LiveSessionsDeps, 'observe' | 'observeInput' | 'session'>, deps: Partial<ContinuityDeps> = {}) {
  const live = new LiveSessions({ ...parts, dirOf: (id) => join(dir, id) })
  watchers.push(live)
  /** What each Node was given, in order: its messages, then its queue. */
  const given: string[] = []
  const session = (projectId: string, nodeId: string) => ({
    send: (text: string) => given.push(`${projectId}/${nodeId} ${text.split(' at ')[0] ?? ''}`),
    notice: () => undefined,
    adoptQueue: ({ items, paused }: { items: readonly { text: string }[]; paused: boolean }) => void given.push(`${projectId}/${nodeId} ${paused ? 'held' : 'queue'}: ${items.map(({ text }) => text).join(', ')}`),
  })
  /** The first Session waits for its previous process until `goOn`, as it may for EXIT_WAIT_MS. */
  let goOn: () => void = () => undefined
  const waits = new Promise<void>((done) => (goOn = done))
  let reached: () => void = () => undefined
  const atFirst = new Promise<void>((done) => (reached = done))
  const continuity = new Continuity({
    projects: () => projectIds.map((id) => ({ id, root: join(dir, id), dataDir: join(dir, id) })),
    before: ({ id }) => live.before(id),
    decided: (projectId, nodeId) => live.decided(projectId, nodeId),
    keep: (projectId, nodeId, turnTold) => live.keep(projectId, nodeId, turnTold),
    worked: (_projectId, nodeId) => live.worked(nodeId),
    hold: (projectId, record) => live.hold(projectId, record),
    release: (projectId, nodeId) => live.release(projectId, nodeId),
    transcript: () => Promise.resolve({ entries: [], subagents: [] }),
    previous: async () => {
      reached()
      await waits
      return null
    },
    exited: () => Promise.resolve(true),
    kill: () => undefined,
    orchestrator: (projectId) => Promise.resolve(session(projectId, 'orch')),
    node: (projectId, nodeId) => Promise.resolve(session(projectId, nodeId)),
    keptSession: () => null,
    interrupted: (projectId, nodeId, mark) => void given.push(`${projectId}/${nodeId} chip: ${mark.reason}`),
    noteContinued: (nodeId, at) => live.noteContinued(nodeId, at),
    notContinued: (nodeId, at) => live.notContinued(nodeId, at),
    updatedAt: () => Promise.resolve(null),
    now: () => Date.now(),
    clock: () => '14:05',
    log: () => undefined,
    ...deps,
  })
  return { live, continuity, given, atFirst, goOn: () => goOn() }
}

const CONTINUED = 'worfy restarted'

describe('two Projects, a person writes to the Orchestrator of the second while the first goes on', () => {
  /** `before`: what the restart left in B; the person's turn runs in B's Orchestrator, on session `on`, before B's turn comes. */
  async function personWrites(before: readonly LiveSession[], on = ORCH, deps: Partial<ContinuityDeps> = {}) {
    write('a', [cut('node-a', ['a1'])])
    write('b', before)
    const sessions = registry()
    const h = start(['a', 'b'], sessions.parts, deps)
    const run = h.continuity.run()
    await h.atFirst
    sessions.sessions.set('s-orch', { sdkId: on, unattended: false })
    h.live.orchestrator(view('b', 'orch', 's-orch'))
    sessions.emit('s-orch', { type: 'state', state: 'busy', error: null })
    sessions.emit('s-orch', { type: 'queue', items: [{ id: 'q', text: 'mine' }], paused: false })
    await h.live.settled()
    return { ...h, disk: onDisk('b'), end: async () => (h.goOn(), await run) }
  }

  it('the Session Node of the second keeps its record and gets its queue; the Orchestrator, not cut off, gets no word of the restart', async () => {
    const node = cut('node-b', ['b1', 'b2'], { state: 'busy' })
    const h = await personWrites([node])
    expect(h.disk).toMatchObject([node, { nodeId: 'orch', state: 'busy' }])
    expect(await h.end()).toMatchObject([{ nodeId: 'node-a', outcome: 'continued' }, { nodeId: 'node-b', outcome: 'continued' }])
    expect(h.given).toEqual(['a/node-a held: a1', `b/node-b ${CONTINUED}`, 'b/node-b held: b1, b2'])
    // Decided: the file keeps the Session of now alone.
    await h.live.settled()
    expect(onDisk('b')).toMatchObject([{ nodeId: 'orch', queue: { items: [message('mine')] } }])
  })

  it('the Orchestrator cut off in a turn itself: a person has worked in it since, so its queue alone comes back, held; until then one record holds both queues, the older first', async () => {
    const h = await personWrites([orchestratorOf('orch', ['before'], { state: 'busy' })])
    expect(h.disk).toMatchObject([{ nodeId: 'orch', vendorSessionId: ORCH, state: 'busy', queue: { items: [message('before'), message('mine')], held: true }, runId: null }])
    await h.end()
    expect(h.given).toEqual(['a/node-a held: a1', 'b/orch held: before'])
    await h.live.settled()
    expect(onDisk('b')).toMatchObject([{ nodeId: 'orch', queue: { items: [message('mine')], held: false } }])
  })

  it('the Orchestrator goes on: its queue is in the file once, in the record of its Session of now', async () => {
    write('a', [orchestratorOf('orch', ['before'], { state: 'busy' })])
    const sessions = registry()
    sessions.sessions.set('s-orch', { sdkId: ORCH, unattended: false })
    const h = start(['a'], sessions.parts, {
      orchestrator: () => {
        h.live.orchestrator(view('a', 'orch', 's-orch'))
        return Promise.resolve({
          send: () => sessions.emit('s-orch', { type: 'state', state: 'busy', error: null }),
          notice: () => undefined,
          adoptQueue: ({ items, paused }) => sessions.emit('s-orch', { type: 'queue', items: items.map(({ id, text }) => ({ id, text })), paused }),
        })
      },
    })
    h.goOn()
    expect(await h.continuity.run()).toMatchObject([{ outcome: 'continued' }])
    await h.live.settled()
    expect(onDisk('a')).toMatchObject([{ nodeId: 'orch', state: 'busy', queue: { items: [message('before')] } }])
    expect(onDisk('a')[0]?.queue.items).toHaveLength(1)
  })

  it('a new conversation the person began in it: no word of the turn cut off in the other one, and its queue comes back held', async () => {
    const other = sessionId('0c')
    const h = await personWrites([orchestratorOf('orch', ['before'], { state: 'busy', queue: { items: [message('before')], held: false } })], other, { replaced: (projectId, id) => projectId === 'b' && id !== other })
    expect(h.disk).toMatchObject([{ vendorSessionId: other, state: 'busy', queue: { items: [message('before'), message('mine')], held: true } }])
    expect(await h.end()).toMatchObject([{ projectId: 'a' }, { nodeId: 'orch', outcome: 'interrupted', reason: REPLACED_REASON }])
    expect(h.given).toEqual(['a/node-a held: a1', 'b/orch held: before'])
  })
})

describe('worfy crashes in the middle of the restore', () => {
  const three = ['node-1', 'node-2', 'node-3'].map((nodeId) => cut(nodeId, [`${nodeId} next`], { state: 'busy' }))

  it('after the first of three Sessions of a Project: the next start decides on the other two, and the first goes on no second time', async () => {
    write('a', three)
    let second: () => void = () => undefined
    const atSecond = new Promise<void>((done) => (second = done))
    const first = start(['a'], registry().parts, {
      previous: (_project, record) => (record.nodeId === 'node-1' ? Promise.resolve(null) : (second(), new Promise(() => undefined))),
    })
    void first.continuity.run()
    await atSecond
    await first.live.settled()
    first.live.stop()
    expect(first.given).toEqual([`a/node-1 ${CONTINUED}`, 'a/node-1 held: node-1 next'])
    expect(onDisk('a')).toEqual(three.slice(1))

    const next = start(['a'], registry().parts)
    next.goOn()
    expect(await next.continuity.run()).toMatchObject([{ nodeId: 'node-2', outcome: 'continued' }, { nodeId: 'node-3', outcome: 'continued' }])
    expect(next.given.filter((line) => line.startsWith('a/node-1'))).toEqual([])
    await next.live.settled()
    expect(onDisk('a')).toEqual([])
  })

  it('at the start of a Session, each time: the cap of the hour ends it', async () => {
    write('a', [three[0] as LiveSession])
    for (const times of [1, 2]) {
      let opened: () => void = () => undefined
      const opens = new Promise<void>((done) => (opened = done))
      const h = start(['a'], registry().parts, { node: () => (opened(), new Promise(() => undefined)) })
      h.goOn()
      void h.continuity.run()
      await opens
      await h.live.settled()
      h.live.stop()
      expect(onDisk('a')).toMatchObject([{ nodeId: 'node-1', state: 'busy', queue: three[0]?.queue }])
      expect(onDisk('a')[0]?.continuedAt).toHaveLength(times)
    }
    const last = start(['a'], registry().parts)
    last.goOn()
    expect(await last.continuity.run()).toMatchObject([{ outcome: 'interrupted', reason: expect.stringMatching(/2 times within the hour/u) }])
  })

  it('a Session that shows the chip alone: the file stays as it was for the next start', async () => {
    write('a', [cut('node-1', ['next'], { state: 'busy', lastEventAt: Date.now() - 61 * MINUTE })])
    const before = readFileSync(file('a'), 'utf8')
    for (let times = 0; times < 2; times++) {
      const h = start(['a'], registry().parts)
      // The Orchestrator is told of, idle as it is, before the restore and after it.
      h.live.orchestrator(view('a', 'orch', 's-orch'))
      expect(await h.continuity.run()).toMatchObject([{ outcome: 'interrupted' }])
      h.live.orchestrator(view('a', 'orch', 's-orch'))
      await h.live.settled()
      expect(readFileSync(file('a'), 'utf8')).toBe(before)
    }
  })

  it('a Session that showed the chip and works again by Continue: its record holds the queue once', async () => {
    write('a', [cut('node-1', ['next'], { lastEventAt: Date.now() - 61 * MINUTE })])
    const sessions = registry()
    const h = start(['a'], sessions.parts)
    expect(await h.continuity.run()).toMatchObject([{ outcome: 'interrupted' }])
    // As NodeSessions says once the chip gave what it held (restartSettled).
    h.live.release('a', 'node-1')
    sessions.sessions.set('s-1', { sdkId: sessionId('0a'), unattended: false })
    h.live.node({ projectId: 'a', nodeId: 'node-1', vendor: 'claude', sessionId: 's-1', sdkSessionId: null, state: 'idle', error: null, cwd: dir, model: null, version: 1 })
    sessions.emit('s-1', { type: 'queue', items: [{ id: 'q', text: 'next' }], paused: true })
    await h.live.settled()
    expect(onDisk('a')).toMatchObject([{ nodeId: 'node-1', queue: { items: [message('next')], held: true } }])
    expect(onDisk('a')).toHaveLength(1)
  })
})

describe("the Orchestrator's record of a Run, with a person's message in its queue: the two are decided on apart", () => {
  it('worfy goes down between the two, after another Session wrote the file: the message is still there (worfy-polish ticket 332)', async () => {
    const record = orchestratorOf('orch', ['from a person'], { state: 'busy', runId: makeRunId(new Date('2026-12-23T00:00:00Z'), 'abc123') })
    write('a', [record])
    const sessions = registry()
    const h = start(['a'], sessions.parts)
    void h.continuity.run()
    // The Run's part is left to the Run; the queue waits for the previous process, and never gets past it.
    await h.atFirst
    sessions.sessions.set('s-1', { sdkId: sessionId('0a'), unattended: false })
    h.live.node({ projectId: 'a', nodeId: 'node-1', vendor: 'claude', sessionId: 's-1', sdkSessionId: null, state: 'idle', error: null, cwd: dir, model: null, version: 1 })
    sessions.emit('s-1', { type: 'state', state: 'busy', error: null })
    await h.live.settled()
    expect(onDisk('a')).toMatchObject([{ nodeId: 'node-1' }, record])
  })
})

describe('an Autopilot Run of the second Project goes on while the first Project is restored', () => {
  const init = { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: ['Bash'], mcp_servers: [], model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', slash_commands: ['epic-wave'], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: '00000000-0000-4000-8000-000000000d01' }
  const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
  const interrupted = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, parent_tool_use_id: null, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000d02' }
  const result = { type: 'result', subtype: 'error_during_execution', is_error: true, errors: [], total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage, modelUsage: {}, permission_denials: [], session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000000d03' }
  const UNTIL_INTERRUPT: FaultScript = [{ fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, result, { fake: 'wait_message' }, init, { fake: 'wait_interrupt' }, interrupted, result]

  it("the Session Node of its Project gets its queue, the Run's Orchestrator nothing: a person's message of before waits there, held", async () => {
    let live: LiveSessions | null = null
    let orchNode = ''
    const h = faultRun({ scripts: [UNTIL_INTERRUPT], marks: 'claimed', processes: 'exit-at-once', publish: (each) => ((orchNode = each.nodeId), live?.orchestrator(each)) })
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.messages().length === 1 && h.journal(1).filter((event) => event.kind === 'ticket-status' && event.state === 'claimed').length === 2, 'Wave 1 to claim its Tickets')
    h.autopilot.suspendAll()
    await h.autopilot.recordKilled()
    await h.registry.haltAll(100)
    await h.autopilot.recordQuit('quit')
    const runId = h.journal(1)[0]!.run
    const node = cut('zz-node-b', ['b1', 'b2'])
    write('a', [cut('node-a', ['a1'])])
    write(PROJECT, [orchestratorOf(orchNode, ['from a person'], { state: 'busy', runId }), node])

    const autopilot = h.restartApp()
    h.setMarks('none')
    const made = start(['a', PROJECT], {
      observe: (sink) => h.registry.observe(sink),
      observeInput: (listener) => h.registry.observeInput(listener),
      session: (id) => h.registry.find(id) ?? null,
    }, { run: (projectId) => (projectId === PROJECT ? autopilot.claim(projectId) : 'none') })
    live = made.live
    const run = made.continuity.run()
    await made.atFirst
    expect(await autopilot.continueCutOff(PROJECT)).toMatchObject({ status: 'running', epic: EPIC, run: runId })
    live.autopilot(autopilot.state(PROJECT))
    await until(() => h.kinds(1).at(-1) === 'wave-started' && h.messages().length === 2, 'the Wave of the continued Run')
    await live.settled()
    // The Run writes the file of its Project now, and nothing of before is lost with it.
    expect(onDisk(PROJECT)).toMatchObject([
      { nodeId: orchNode, runId, state: 'busy', queue: { items: [] } },
      { nodeId: orchNode, runId: null, state: 'idle', paused: true, queue: { items: [message('from a person')], held: true } },
      node,
    ])

    made.goOn()
    expect(await run).toMatchObject([
      { nodeId: 'node-a', outcome: 'continued' },
      { nodeId: orchNode, outcome: 'skipped', reason: `the Run ${runId} owns it` },
      { nodeId: orchNode, outcome: 'interrupted', reason: RUN_OWNS_REASON },
      { nodeId: 'zz-node-b', outcome: 'continued' },
    ])
    expect(made.given).toEqual(['a/node-a held: a1', `${PROJECT}/zz-node-b held: b1, b2`])
    await live.settled()
    expect(onDisk(PROJECT)).toMatchObject([
      { nodeId: orchNode, runId },
      { nodeId: orchNode, runId: null, paused: true, queue: { items: [message('from a person')], held: true } },
    ])
    await autopilot.forceStop(PROJECT)
  })
})
