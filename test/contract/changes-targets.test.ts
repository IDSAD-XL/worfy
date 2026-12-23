// The list «To» of the comments on lines of the Changes screen (worfy-changes-view ticket 05): the handler of
// `changes.targets` (src/main/ipc/changes.ts over src/main/changes/targets.ts), called as main calls it, with the
// channel's schemas on both sides, over a Layout, stored Bindings and transcript times the test gives.
//
// - A Session Node of worfy bound to the Ticket (a manual Binding or a launch one) is in the list; one bound to another
//   Ticket, an archived one and one with no Binding are not; the Orchestrator is.
// - The default is the bound Session whose transcript's last record is the newest, however old it is (no limit of 24
//   hours, unlike the actions on a PR); without a bound Session, the Orchestrator (spec, Q2).
// - A Session that runs names its comments by its live id; `pending-…` is no id yet.
// - Only the Orchestrator can be in the list with no session id, and its Node's id is made on its own Machine: the
//   comments kept until it reports one (`<Project>/<Node>/not-started`, quoteKey) are never those of another Machine.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import type { Session } from '../../src/main/agent/session'
import { changesHandlers, type ChangesDeps } from '../../src/main/ipc/changes'
import { lastRecords, type RecordSources, type TargetsDeps } from '../../src/main/changes/targets'
import type { InvokeHandler } from '../../src/main/ipc/index'
import { LayoutStore } from '../../src/main/layout/store'
import { changesTargets } from '../../src/shared/ipc/changes'
import type { InvokeChannel } from '../../src/shared/ipc/channels'
import type { ManualBinding } from '../../src/shared/ipc/bindings'
import type { LayoutNode } from '../../src/shared/layout/types'

const PROJECT = 'demo-0000000d'
const DAY = 24 * 60 * 60_000
const NOW = Date.parse('2026-11-20T10:00:00Z')

/** A handler of `handlers` by its channel; called with the channel's schemas on both sides, as main's wrapper does. */
function caller(handlers: readonly InvokeHandler[]) {
  return async <C extends InvokeChannel>(channel: C, input: unknown): Promise<ReturnType<C['output']['parse']>> => {
    const handler = handlers.find((each) => each.channel.name === channel.name)!
    const output = await handler.handle(channel.input.parse(input) as never, {} as never)
    return channel.output.parse(output) as ReturnType<C['output']['parse']>
  }
}

const node = (id: string, kind: string, data: Record<string, unknown>, over: Partial<LayoutNode> = {}): LayoutNode => ({ id, kind, x: 0, y: 0, w: 340, h: 220, data, ...over }) as LayoutNode

const session = (id: string, sessionId: string, over: Partial<LayoutNode> = {}): LayoutNode => node(id, 'session', { origin: 'worfy', vendor: 'claude', sessionId }, over)

const bound = (sessionId: string, epic: string, num: number, source?: 'launch'): ManualBinding => ({ sessionId, agentId: null, target: { kind: 'ticket', epic, num }, ...(source === undefined ? {} : { source }) })

interface World {
  nodes: LayoutNode[]
  stored: ManualBinding[]
  lastAt: Record<string, number>
  live?: Record<string, string>
  autopilot?: boolean
}

function call(world: World) {
  const targets: TargetsDeps = {
    nodes: () => world.nodes,
    stored: () => world.stored,
    lastAt: async (_projectId, ids) => new Map(ids.flatMap((id) => (world.lastAt[id] === undefined ? [] : [[id, world.lastAt[id]!] as const]))),
    live: (_projectId, nodeId) => world.live?.[nodeId] ?? null,
    autopilot: () => world.autopilot === true,
  }
  const deps: ChangesDeps = {
    project: () => Promise.reject(new Error('the list «To» reads no repository')),
    git: () => Promise.reject(new Error('the list «To» runs no git')),
    targets: async () => targets,
  }
  return caller(changesHandlers(deps))(changesTargets, { projectId: PROJECT, ticket: { epic: 'demo', num: 3 } })
}

const ORCHESTRATOR = node('orchestrator', 'orchestrator', { sessionId: 'orch-sdk-1' })

describe('the list «To» of a Ticket', () => {
  it('has the Sessions bound to the Ticket and the Orchestrator, not a Session of another Ticket, an archived one or an unbound one', async () => {
    const answer = await call({
      nodes: [
        session('session:a', 'sdk-a'),
        session('session:b', 'sdk-b'),
        session('session:other', 'sdk-other'),
        session('session:archived', 'sdk-archived', { archived: { at: NOW - DAY, rule: 'idle', batch: 'b1' } }),
        session('session:free', 'sdk-free'),
        ORCHESTRATOR,
      ],
      stored: [bound('sdk-a', 'demo', 3), bound('sdk-b', 'demo', 3, 'launch'), bound('sdk-other', 'demo', 4), bound('sdk-archived', 'demo', 3)],
      lastAt: { 'sdk-a': NOW - 3 * DAY, 'sdk-b': NOW - 2 * DAY, 'sdk-other': NOW },
    })
    expect(answer.targets.map((each) => [each.kind, each.nodeId, each.sessionId])).toEqual([
      ['session', 'session:b', 'sdk-b'],
      ['session', 'session:a', 'sdk-a'],
      ['orchestrator', 'orchestrator', 'orch-sdk-1'],
    ])
    expect(answer.targets.map((each) => each.title)).toEqual(['Session sdk-b', 'Session sdk-a', 'Orchestrator'])
  })

  it('goes by default to the bound Session with the newest record, even one older than 24 hours (Q2)', async () => {
    const answer = await call({
      nodes: [session('session:a', 'sdk-a'), session('session:b', 'sdk-b'), ORCHESTRATOR],
      stored: [bound('sdk-a', 'demo', 3), bound('sdk-b', 'demo', 3)],
      lastAt: { 'sdk-a': NOW - 5 * DAY, 'sdk-b': NOW - 9 * DAY },
    })
    expect(answer.defaultNodeId).toBe('session:a')
    expect(answer.targets.find((each) => each.nodeId === 'session:a')?.lastAt).toBe(NOW - 5 * DAY)
  })

  it('goes by default to the Orchestrator when no Session is bound to the Ticket (Q2)', async () => {
    const answer = await call({ nodes: [session('session:other', 'sdk-other'), ORCHESTRATOR], stored: [bound('sdk-other', 'demo', 4)], lastAt: { 'sdk-other': NOW } })
    expect(answer.targets.map((each) => each.nodeId)).toEqual(['orchestrator'])
    expect(answer.defaultNodeId).toBe('orchestrator')
  })

  it('a manual Binding to another Ticket wins over the launch one to this Ticket', async () => {
    const answer = await call({ nodes: [session('session:a', 'sdk-a'), ORCHESTRATOR], stored: [bound('sdk-a', 'demo', 3, 'launch'), bound('sdk-a', 'demo', 7)], lastAt: {} })
    expect(answer.targets.map((each) => each.nodeId)).toEqual(['orchestrator'])
  })

  it('names a running Session by its live id, and says that Autopilot runs', async () => {
    const answer = await call({
      nodes: [session('session:a', 'sdk-a'), node('orchestrator', 'orchestrator', {})],
      stored: [bound('sdk-a', 'demo', 3)],
      lastAt: {},
      live: { 'session:a': 'sdk-a-live', orchestrator: 'orch-live' },
      autopilot: true,
    })
    expect(answer.targets.map((each) => each.sessionId)).toEqual(['sdk-a-live', 'orch-live'])
    expect(answer.defaultNodeId).toBe('session:a')
    expect(answer.autopilot).toBe(true)
  })

  it('an Orchestrator that never reported its Session has no id yet; a Project without one has an empty list', async () => {
    const fresh = await call({ nodes: [node('orchestrator', 'orchestrator', {})], stored: [], lastAt: {} })
    expect(fresh.targets).toEqual([{ kind: 'orchestrator', nodeId: 'orchestrator', sessionId: null, title: 'Orchestrator', lastAt: null }])
    expect(fresh.autopilot).toBe(false)
    const none = await call({ nodes: [], stored: [], lastAt: {} })
    expect(none).toEqual({ targets: [], defaultNodeId: null, autopilot: false })
  })
})

// worfy-polish ticket 346: the times «To» picks by, of the Sessions of both Vendors.
describe('the times of the last records', () => {
  const at = (ago: number) => new Date(NOW - ago).toISOString()
  /** Sources with one Claude Code Session and one Codex thread; `settled` is Codex's answer to the ask in flight. */
  const sources = (settled: () => Promise<unknown>, asked: string[] = []): RecordSources => ({
    claude: async () => [{ sessionId: 'claude', lastAt: at(2 * DAY) }, { sessionId: 'broken', lastAt: 'not a time' }, { sessionId: 'other', lastAt: at(0) }],
    codex: { settled: (root) => (asked.push(root), settled()), cached: () => [{ id: 'codex', updatedAt: NOW - DAY }, { id: 'untimed', updatedAt: null }, { id: 'stranger', updatedAt: NOW }] },
  })
  const both = [
    ['claude', NOW - 2 * DAY],
    ['codex', NOW - DAY],
  ]

  it('has the asked Sessions of both Vendors, and none for a Session without a time', async () => {
    expect([...(await lastRecords(sources(async () => []), '/repo', ['claude', 'codex', 'broken', 'untimed']))]).toEqual(both)
  })

  it('does not wait past the limit for a Codex that never answers: its last known list counts', async () => {
    expect([...(await lastRecords(sources(() => new Promise(() => undefined)), '/repo', ['claude', 'codex'], 5))]).toEqual(both)
  })

  it('takes a Codex that fails as one with nothing new', async () => {
    expect([...(await lastRecords(sources(() => Promise.reject(new Error('no codex'))), '/repo', ['claude', 'codex']))]).toEqual(both)
  })

  it('asks Codex nothing when Claude Code has every time', async () => {
    const asked: string[] = []
    const read = sources(async () => [], asked)
    await lastRecords(read, '/repo', ['claude'])
    expect(asked).toEqual([])
    await lastRecords(read, '/repo', ['claude', 'codex'])
    expect(asked).toEqual(['/repo'])
  })
})

// worfy-polish ticket 321: one folder at one path on two Machines is one Project id.
describe('one Project on two Machines, before a Session reported its id', () => {
  let scratch: string
  beforeEach(() => {
    scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-targets-')))
  })
  afterEach(() => rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

  /** The Project's Layout on `machine` once its Orchestrator is open there, with a Session that has not reported its id. */
  async function openedOn(machine: string): Promise<LayoutNode[]> {
    const folder = join(scratch, machine)
    mkdirSync(join(folder, PROJECT), { recursive: true })
    const layout = new LayoutStore((projectId) => join(folder, projectId), { delayMs: 0 })
    const started = { id: 'pending-1', state: 'idle', queued: () => ({ items: [], paused: false }), started: () => Promise.resolve(), close: () => undefined }
    const orchestrators = new Orchestrators({
      layout,
      projectPath: () => folder,
      registry: { start: () => started as unknown as Session },
      settings: { read: () => undefined, write: () => undefined },
      transcript: () => Promise.resolve({ model: null, statusBlock: null }),
      broadcast: () => undefined,
      publish: () => undefined,
    })
    await orchestrators.open(PROJECT)
    layout.flush(PROJECT)
    // As a restart of worfy reads it back.
    return new LayoutStore((projectId) => join(folder, projectId), { delayMs: 0 }).get(PROJECT).layout.nodes
  }

  it('the Orchestrator of each has a Node id of its own, so their comments have two keys', async () => {
    const [here, there] = [await openedOn('here'), await openedOn('there')]
    const [mine] = (await call({ nodes: here, stored: [], lastAt: {} })).targets
    const [theirs] = (await call({ nodes: there, stored: [], lastAt: {} })).targets
    expect([mine?.sessionId, theirs?.sessionId]).toEqual([null, null])
    expect(mine?.nodeId).toMatch(/^[0-9a-f-]{36}$/u)
    expect(theirs?.nodeId).toMatch(/^[0-9a-f-]{36}$/u)
    expect(mine?.nodeId).not.toBe(theirs?.nodeId)
  })

  it('a Session Node with no session id is not in the list: the Orchestrator alone keeps comments without one', async () => {
    const answer = await call({ nodes: [node('session:new', 'session', { origin: 'worfy', vendor: 'claude' }), ORCHESTRATOR], stored: [bound('', 'demo', 3)], lastAt: {} })
    expect(answer.targets.map((each) => each.nodeId)).toEqual(['orchestrator'])
  })
})
