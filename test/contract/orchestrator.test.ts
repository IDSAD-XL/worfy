// The Orchestrator of a Project (src/main/agent/orchestrator.ts) over the real Layout store and
// Session registry, on the fake agent: its locked Node, the view main keeps of it while the
// Session runs, what main writes into the Node's data (the session id and the cost, nothing else),
// where the picked model, effort and permission mode are kept instead (session-settings.ts),
// resume after a restart and when the saved session is gone, the `orchestrator.*` channels and
// main's own wiring (src/main/agent/app-orchestrators.ts).
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, FakeReleases, type FakeCall } from '../../src/main/agent/fake-query'
import { CostCounter, ORCHESTRATOR_HAS_QUEUE, Orchestrators, orchestratorPlace } from '../../src/main/agent/orchestrator'
import type { TranscriptFacts } from '../../src/main/agent/orchestrator-transcript'
import { UNATTENDED_DENIED_MESSAGE } from '../../src/main/vendors/claude/session'
import { SessionRegistry, type QueryFactory, type QueryRequest } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { SESSION_SETTINGS_FILE, SessionSettingsStore } from '../../src/main/agent/session-settings'
import { LayoutStore } from '../../src/main/layout/store'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { codexCapabilities } from '../../src/main/vendors/codex/capabilities'
import { codexCommands } from '../../src/main/vendors/codex/commands'
import { codexSessions } from '../../src/main/vendors/codex/session'
import type { ProjectStatusFacts } from '../../src/shared/agent/app-status'
import type { AgentEventEnvelope } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import {
  ORCHESTRATOR_HEIGHT,
  ORCHESTRATOR_WIDTH,
  orchestratorDataSchema,
  readOrchestratorData,
  type OrchestratorView,
} from '../../src/shared/ipc/orchestrator'
import type { LayoutNode } from '../../src/shared/layout/types'
import { APP_URL } from '../app-url'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const electron = vi.hoisted(() => ({
  listeners: new Map<string, (() => void)[]>(),
  sent: [] as { channel: string; payload: unknown }[],
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '/nowhere',
    on: (event: string, listener: () => void) => electron.listeners.set(event, [...(electron.listeners.get(event) ?? []), listener]),
  },
  BrowserWindow: {
    getAllWindows: () => [
      { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: (channel: string, payload: unknown) => electron.sent.push({ channel, payload }) } },
    ],
  },
}))

const scriptsDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'agent-scripts')
const PROJECT = 'demo-0000000d'

const BLOCK_1 = [
  '— Stage: worfy-mvp · /implement · волна 5',
  '— Now: тикет 08 в работе, тесты пишутся',
  '— Next: PR и зелёный CI',
  '— Waiting: ничего',
].join('\n')
const BLOCK_3 = ['- Stage: worfy-mvp · /implement · волна 6', '- Now: PR #21 ждёт ревью', '- Next: мерж волны 5', '- Waiting: решение владельца по ADR'].join('\n')
const BLOCK_TERMINAL = ['— Stage: worfy-mvp · из терминала', '— Now: продолжено через claude --resume', '— Next: вернуться в worfy', '— Waiting: ничего'].join('\n')

let scratch: string
let repo: string
/** Registries of the test, closed before its folder goes, so no late write lands in a removed folder. */
let registries: SessionRegistry[] = []
/** The Layout stores of the test, written before its folder goes, for the same reason. */
const layouts: LayoutStore[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-orchestrator-')))
  repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  // The user's model and effort come from <Claude home>/settings.json: an empty home of the test's
  // own, never the real ~/.claude.
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  for (const layout of layouts.splice(0)) layout.flushAll()
  vi.unstubAllEnvs()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

interface HarnessOptions {
  script?: string | ((request: QueryRequest) => string)
  scripts?: string
  /** Wraps the fake agent, e.g. to refuse a resume the way Claude Code does. */
  factory?: (fake: QueryFactory) => QueryFactory
  /** The transcript of a saved session: found with these facts (default), missing (null), unreadable (an Error) or still being read (a Promise). */
  transcript?: (sdkSessionId: string) => TranscriptFacts | null | Error | Promise<TranscriptFacts | null>
  /** Gets what every fake query was asked to do (FakeCall). */
  record?: (call: FakeCall) => void
  /** What lets the `wait_release` lines of the scripts pass. */
  releases?: FakeReleases
  /** The Project's facts of the built status block (OrchestratorDeps.statusFacts). */
  statusFacts?: (projectId: string) => ProjectStatusFacts
  /** Why a session that was not found may still be there (OrchestratorDeps.unsure). */
  unsure?: () => Promise<string | null>
}

const NO_FACTS: TranscriptFacts = { model: null, statusBlock: null }

/** One run of the app: a Layout store over the data folder, a registry on the fake agent, the Orchestrators. */
function harness(options: HarnessOptions = {}) {
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  layouts.push(layout)
  const requests: QueryRequest[] = []
  const fake = fakeQueryFactory({ scriptsDir: options.scripts ?? scriptsDir, script: options.script ?? 'orchestrator', record: options.record, releases: options.releases })
  const factory = options.factory?.(fake) ?? fake
  const registry = new SessionRegistry((request) => {
    requests.push(request)
    return factory(request)
  })
  registries.push(registry)
  const broadcast: AgentEventEnvelope[] = []
  const published: OrchestratorView[] = []
  const transcriptCalls: { projectRoot: string; sdkSessionId: string }[] = []
  const known = new Set([PROJECT])
  const orchestrators = new Orchestrators({
    layout,
    projectPath: (projectId) => {
      if (!known.has(projectId)) throw new Error(`No Project with id ${projectId}`)
      return repo
    },
    registry,
    settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
    transcript: (projectRoot, sdkSessionId) => {
      transcriptCalls.push({ projectRoot, sdkSessionId })
      const answer = options.transcript ? options.transcript(sdkSessionId) : NO_FACTS
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
    },
    broadcast: (sessionId, event) => broadcast.push({ sessionId, event }),
    publish: (view) => published.push(view),
    ...(options.statusFacts === undefined ? {} : { statusFacts: options.statusFacts }),
    ...(options.unsure === undefined ? {} : { unsure: options.unsure }),
  })
  const node = (): LayoutNode => {
    const found = layout.get(PROJECT).layout.nodes.filter((each) => each.kind === 'orchestrator')
    expect(found).toHaveLength(1)
    return found[0] as LayoutNode
  }
  const data = () => node().data
  const view = (): OrchestratorView => {
    const current = orchestrators.view(node().id)
    if (current === null) throw new Error('no view yet')
    return current
  }
  /** The live Session's id, for registry.get(). */
  const sessionId = (): string => view().sessionId ?? ''
  /** Every state the view went through, in order, without repeats. */
  const states = () => published.map((each) => each.state).filter((state, index, all) => index === 0 || all[index - 1] !== state)
  return { layout, registry, requests, broadcast, published, transcriptCalls, orchestrators, node, data, view, sessionId, states, known }
}

/** The Orchestrator's own answer `messageId` has gone through the hub (it applies an event before it broadcasts it). */
const answered = (h: ReturnType<typeof harness>, messageId: string): boolean =>
  h.broadcast.some((each) => each.event.type === 'text' && each.event.messageId === messageId)

/** A layout.json with an Orchestrator Node whose data is `data`. */
function savedNode(data: Record<string, unknown>): void {
  writeFileSync(
    join(scratch, 'data', PROJECT, 'layout.json'),
    JSON.stringify({ nodes: [{ id: 'orch', kind: 'orchestrator', x: 10, y: 20, w: 300, h: 180, locked: true, data }] }),
  )
}

/** The Project's settings file (src/main/agent/session-settings.ts). */
const settingsFile = (): string => join(scratch, 'data', PROJECT, SESSION_SETTINGS_FILE)

function writeSettings(value: unknown): void {
  writeFileSync(settingsFile(), JSON.stringify(value))
}

describe('Orchestrator Node', () => {
  it('is created locked on the first open, once: concurrent and later opens keep the Node and the Session', async () => {
    const h = harness()
    const [first, second] = await Promise.all([h.orchestrators.open(PROJECT), h.orchestrators.open(PROJECT)])
    const node = h.node()
    expect(node).toMatchObject({ id: first.nodeId, kind: 'orchestrator', locked: true, x: 40, y: 40, w: ORCHESTRATOR_WIDTH, h: ORCHESTRATOR_HEIGHT })
    expect(first).toMatchObject({ projectId: PROJECT, sessionId: h.requests[0]?.sessionId ?? 'no session id asked for' })
    expect(second.sessionId).toBe(first.sessionId)
    expect((await h.orchestrators.open(PROJECT)).sessionId).toBe(first.sessionId)
    expect(h.requests).toHaveLength(1)
    expect(h.layout.get(PROJECT).layout.nodes).toHaveLength(1)
    // No session reported yet: nothing to keep, and a new Session reads no transcript.
    expect(h.data()).toStrictEqual({})
    expect(h.transcriptCalls).toEqual([])
  })

  it('cannot be removed, but can be moved and resized', async () => {
    const h = harness()
    const { nodeId } = await h.orchestrators.open(PROJECT)
    expect(() => h.layout.apply(PROJECT, { op: 'remove', id: nodeId })).toThrow(/locked/)
    h.layout.apply(PROJECT, { op: 'move', id: nodeId, x: 400, y: 300 })
    h.layout.apply(PROJECT, { op: 'resize', id: nodeId, w: 500, h: 260 })
    expect(h.node()).toMatchObject({ x: 400, y: 300, w: 500, h: 260, locked: true })
  })

  it('goes under the Nodes already on the Canvas instead of covering them', () => {
    const note = (x: number, y: number, w = 220, h = 120) => ({ id: `${x}-${y}`, kind: 'note', x, y, w, h, hidden: false, locked: false, pinned: false, tags: [], data: {} })
    expect(orchestratorPlace([])).toEqual({ x: 40, y: 40 })
    expect(orchestratorPlace([note(600, 40)])).toEqual({ x: 40, y: 40 })
    expect(orchestratorPlace([note(120, 80), note(500, 300, 100, 50)])).toEqual({ x: 120, y: 390 })
  })

  it('is found again by its kind; the Session resumes the saved session and shows the model and block of its transcript', async () => {
    // A damaged field is dropped and the rest still counts; keys of an older build are not read.
    savedNode({ sessionId: 'sdk-saved', costUsd: 'damaged', statusBlock: 'stale block from layout.json', model: 'stale-model' })
    const h = harness({ transcript: () => ({ model: 'claude-sonnet-5', statusBlock: BLOCK_TERMINAL }) })
    const opened = await h.orchestrators.open(PROJECT)
    expect(opened.nodeId).toBe('orch')
    expect(h.transcriptCalls).toEqual([{ projectRoot: repo, sdkSessionId: 'sdk-saved' }])
    expect(h.requests.map((request) => request.resume)).toEqual(['sdk-saved'])
    expect(opened).toMatchObject({ state: 'starting', model: 'claude-sonnet-5', costUsd: 0 })
    // The first view has the block of the transcript; the Session's first event builds the app's own.
    expect(h.published[0]).toMatchObject({ state: 'starting', statusBlock: BLOCK_TERMINAL })
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
  })

  it('a Project that is not in the list has no Orchestrator', async () => {
    const h = harness()
    await expect(h.orchestrators.open('nope-00000000')).rejects.toThrow(/No Project/)
    expect(h.requests).toEqual([])
  })

  it('has no view for a Node main does not run', () => {
    expect(harness().orchestrators.view('no-such-node')).toBeNull()
  })
})

describe('Orchestrator Session', () => {
  it('shows state, model and cost; keeps only the session id, the cost and the last reported total in the Node data', async () => {
    const h = harness()
    const tempId = (await h.orchestrators.open(PROJECT)).sessionId ?? ''
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    expect(h.view()).toMatchObject({ model: null, costUsd: 0, error: null })

    // Turn 1 of the script holds the turn open after its answer until it is interrupted (a message
    // sent during a turn waits in the queue, ticket 19).
    h.registry.get(tempId).send('прогони волну 5')
    await vi.waitFor(() => expect(answered(h, 'msg_orch_1')).toBe(true))
    expect(h.view().state).toBe('busy')
    const sdkId = h.view().sessionId
    expect(sdkId).toMatch(/^[0-9a-f-]{36}$/)
    expect(h.view().model).toBe('claude-opus-5-5')
    expect(h.data()).toStrictEqual({ sessionId: sdkId })
    void h.registry.get(tempId).interrupt()
    await vi.waitFor(() => expect(h.view().costUsd).toBe(0.0125))
    expect(h.view().state).toBe('idle')

    h.registry.get(tempId).send('статус')
    await vi.waitFor(() => expect(h.view().costUsd).toBe(0.02))
    h.registry.get(tempId).send('статус')
    await vi.waitFor(() => expect(h.view().costUsd).toBe(0.03))
    expect(h.view()).toMatchObject({ state: 'idle', error: null, sessionId: sdkId, model: 'claude-opus-5-5', costUsd: 0.03 })
    expect(h.states()).toEqual(['starting', 'idle', 'busy', 'idle', 'busy', 'idle', 'busy', 'idle'])
    // The Layout keeps nothing that the transcript or the live Session already has.
    expect(h.data()).toStrictEqual({ sessionId: sdkId, costUsd: 0.03, reportedUsd: 0.03 })

    // Views only grow in version; every event also went out under the Session's id.
    const versions = h.published.map((each) => each.version)
    expect(versions).toEqual([...versions].sort((a, b) => a - b))
    expect(new Set(versions).size).toBe(versions.length)
    expect(h.broadcast.filter((e) => e.event.type === 'result')).toHaveLength(3)
    expect(h.broadcast.find((e) => e.event.type === 'renamed')).toBeUndefined()
  })

  it('after a restart resumes the saved session, shows its transcript rather than anything kept, and keeps counting its cost', async () => {
    const first = harness()
    const { sessionId } = await first.orchestrators.open(PROJECT)
    first.registry.get(sessionId ?? '').send('one')
    await vi.waitFor(() => expect(answered(first, 'msg_orch_1')).toBe(true))
    void first.registry.get(sessionId ?? '').interrupt()
    await vi.waitFor(() => expect(first.view().costUsd).toBe(0.0125))
    const sdkId = first.view().sessionId
    first.registry.closeAll()
    first.layout.flushAll()
    const onDisk = JSON.parse(readFileSync(join(scratch, 'data', PROJECT, 'layout.json'), 'utf8')) as { nodes: LayoutNode[] }
    expect(onDisk.nodes[0]?.data).toStrictEqual({ sessionId: sdkId, costUsd: 0.0125, reportedUsd: 0.0125 })

    // Meanwhile the session went on in a terminal: its transcript has a newer block.
    const second = harness({ transcript: () => ({ model: 'claude-sonnet-5', statusBlock: BLOCK_TERMINAL }) })
    const reopened = await second.orchestrators.open(PROJECT)
    expect(second.requests.map((request) => request.resume)).toEqual([sdkId])
    expect(reopened).toMatchObject({ state: 'starting', model: 'claude-sonnet-5', costUsd: 0.0125 })
    expect(second.published[0]).toMatchObject({ state: 'starting', statusBlock: BLOCK_TERMINAL })
    second.registry.get(second.sessionId()).send('one')
    await vi.waitFor(() => expect(second.view().state).toBe('busy'))
    void second.registry.get(second.sessionId()).interrupt()
    // Claude Code restores the conversation's cost when it resumes it (worfy-assistant ticket 27): the resumed process's
    // interrupted turn reports the restored 0.0125, which is the Node's cost still, not 0.0125 counted twice.
    await vi.waitFor(() => expect(second.view().state).toBe('idle'))
    expect(second.view().costUsd).toBe(0.0125)
    expect(second.data()).toStrictEqual({ sessionId: sdkId, costUsd: 0.0125, reportedUsd: 0.0125 })
  })

  it('after a restart keeps the new session id that the resumed session reports, and its cost (mutation-2026-12-13-r3 ticket 04)', async () => {
    savedNode({ sessionId: 'sdk-a', costUsd: 1 })
    // Claude Code resumes the saved conversation under another session id: the fake agent's system/init carries 'sdk-b'.
    const newId = (fake: QueryFactory): QueryFactory => (request) => fake(request.resume === 'sdk-a' ? { ...request, resume: 'sdk-b' } : request)
    const h = harness({ factory: newId })
    await h.orchestrators.open(PROJECT)
    expect(h.requests.map((request) => request.resume)).toEqual(['sdk-a'])
    h.registry.get(h.sessionId()).send('one')
    // Turn 1 of the script answers with its block after system/init and holds the turn open.
    await vi.waitFor(() => expect(answered(h, 'msg_orch_1')).toBe(true))
    // The next restart resumes 'sdk-b', not the older conversation; the cost is the resumed session's, not zero.
    expect(h.view().sessionId).toBe('sdk-b')
    expect(h.data()).toStrictEqual({ sessionId: 'sdk-b', costUsd: 1 })
    expect(h.view().costUsd).toBe(1)
    void h.registry.get(h.sessionId()).interrupt()
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    expect(h.data()).toMatchObject({ sessionId: 'sdk-b' })
  })

  it('reads the Vendor of the saved session; a Vendor this build does not run is dropped, the session id and the cost stay (worfy-multi-vendor ticket 37)', () => {
    expect(readOrchestratorData({ sessionId: 'thr-1', costUsd: 1, vendor: 'codex' })).toStrictEqual({ sessionId: 'thr-1', costUsd: 1, vendor: 'codex' })
    expect(readOrchestratorData({ sessionId: 'sdk-1', costUsd: 1, vendor: 'gemini' })).toStrictEqual({ sessionId: 'sdk-1', costUsd: 1 })
  })

  it('the Node data declares only the session id, its Vendor and account, the cost and the last reported total (ADR-0010; the Vendor: worfy-multi-vendor ticket 37; reportedUsd: worfy-assistant ticket 27; the account: worfy-accounts ticket 06); other keys are not read back', () => {
    expect(Object.keys(orchestratorDataSchema.shape).sort()).toEqual(['account', 'costUsd', 'reportedUsd', 'sessionId', 'signInFingerprint', 'vendor'])
    // Data written before reportedUsd reads as before; a damaged reportedUsd is dropped, not the rest.
    expect(readOrchestratorData({ sessionId: 'sdk-1', costUsd: 1 })).toStrictEqual({ sessionId: 'sdk-1', costUsd: 1 })
    expect(readOrchestratorData({ sessionId: 'sdk-1', costUsd: 1, reportedUsd: -1 })).toStrictEqual({ sessionId: 'sdk-1', costUsd: 1 })
    expect(readOrchestratorData({ sessionId: 'sdk-1', costUsd: 1, reportedUsd: 0.5 })).toStrictEqual({ sessionId: 'sdk-1', costUsd: 1, reportedUsd: 0.5 })
    expect(readOrchestratorData({ sessionId: 'sdk-1', costUsd: 1, settings: { model: 'sonnet', effort: 'low', permissionMode: 'plan' }, extra: true })).toStrictEqual({
      sessionId: 'sdk-1',
      costUsd: 1,
    })
  })

  it('keeps the picked model, effort and permission mode in its own file, not in the Node data, and resumes with them after a restart', async () => {
    const picked = { model: 'sonnet', effort: 'low', permissionMode: 'plan' } as const
    const first = harness()
    const { sessionId } = await first.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(first.view().state).toBe('idle'))
    // The defaults change nothing: no Node data, no settings file.
    expect(first.data()).toStrictEqual({})
    expect(existsSync(settingsFile())).toBe(false)
    await first.registry.get(sessionId ?? '').configure(picked)
    // ADR-0010: the Node data stays the session id and the cost; the picks go to the settings file, under the Node id.
    expect(first.data()).toStrictEqual({})
    expect(JSON.parse(readFileSync(settingsFile(), 'utf8'))).toStrictEqual({ nodes: { [first.node().id]: picked } })
    first.registry.get(sessionId ?? '').send('one')
    await vi.waitFor(() => expect(answered(first, 'msg_orch_1')).toBe(true))
    // Claude Code's next turn runs with the picked model.
    expect(first.view().model).toBe('sonnet')
    void first.registry.get(sessionId ?? '').interrupt()
    await vi.waitFor(() => expect(first.view().costUsd).toBe(0.0125))
    const sdkId = first.view().sessionId
    first.registry.closeAll()
    first.layout.flushAll()
    const onDisk = JSON.parse(readFileSync(join(scratch, 'data', PROJECT, 'layout.json'), 'utf8')) as { nodes: LayoutNode[] }
    expect(onDisk.nodes[0]?.data).toStrictEqual({ sessionId: sdkId, costUsd: 0.0125, reportedUsd: 0.0125 })

    // A new run of the app: new stores over the same data folder.
    const second = harness()
    await second.orchestrators.open(PROJECT)
    expect(second.requests).toMatchObject([{ resume: sdkId, settings: picked }])
    expect(second.registry.get(second.sessionId()).settings).toEqual(picked)
  })

  it('keeps the picks when the saved session cannot be resumed and a new one starts', async () => {
    savedNode({ sessionId: 'sdk-gone' })
    writeSettings({ nodes: { orch: { model: 'opus', effort: 'max', permissionMode: 'acceptEdits' } } })
    const h = harness({ transcript: () => null })
    await h.orchestrators.open(PROJECT)
    expect(h.requests).toMatchObject([{ resume: undefined, settings: { model: 'opus', effort: 'max', permissionMode: 'acceptEdits' } }])
  })

  it('reads damaged settings field by field, falling back to the defaults; another Node\'s picks are not its own', async () => {
    savedNode({ sessionId: null })
    writeSettings({ nodes: { orch: { model: 42, effort: 'ultra', permissionMode: 'acceptEdits', extra: true }, other: { model: 'haiku', effort: null, permissionMode: 'plan' } } })
    const h = harness()
    await h.orchestrators.open(PROJECT)
    expect(h.requests.map((request) => request.settings)).toStrictEqual([{ model: null, effort: null, permissionMode: 'acceptEdits' }])
  })

  it('ignores settings left in the Node data by an older build', async () => {
    savedNode({ sessionId: null, settings: { model: 'sonnet', effort: 'low', permissionMode: 'plan' } })
    const h = harness()
    await h.orchestrators.open(PROJECT)
    expect(h.requests.map((request) => request.settings)).toStrictEqual([DEFAULT_SETTINGS])
  })

  it.each([
    ['is not JSON', () => writeFileSync(settingsFile(), '{"nodes": {')],
    ['does not match its schema', () => writeSettings({ nodes: ['orch'] })],
  ])('a settings file that %s does not stop the start: the defaults are used and the file is set aside', async (_name, damage) => {
    savedNode({ sessionId: null })
    damage()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const h = harness()
    await h.orchestrators.open(PROJECT)
    expect(h.requests.map((request) => request.settings)).toStrictEqual([DEFAULT_SETTINGS])
    expect(readdirSync(join(scratch, 'data', PROJECT)).filter((name) => name.startsWith('session-settings.json.unreadable-'))).toHaveLength(1)
    // The next pick writes a new file.
    await h.registry.get(h.sessionId()).configure({ permissionMode: 'plan' })
    expect(JSON.parse(readFileSync(settingsFile(), 'utf8'))).toStrictEqual({ nodes: { orch: { ...DEFAULT_SETTINGS, permissionMode: 'plan' } } })
    warn.mockRestore()
  })

  it('a settings file that cannot be read or written at all does not stop the Session', async () => {
    savedNode({ sessionId: null })
    // A folder where the file should be: reading and writing both fail with EISDIR.
    mkdirSync(settingsFile())
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const h = harness()
    await h.orchestrators.open(PROJECT)
    expect(h.requests.map((request) => request.settings)).toStrictEqual([DEFAULT_SETTINGS])
    await expect(h.registry.get(h.sessionId()).configure({ model: 'sonnet' })).resolves.toMatchObject({ model: 'sonnet' })
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual(
      expect.arrayContaining([expect.stringContaining('could not read the saved settings'), expect.stringContaining('could not save the settings')]),
    )
    h.registry.get(h.sessionId()).send('one')
    await vi.waitFor(() => expect(answered(h, 'msg_orch_1')).toBe(true))
    warn.mockRestore()
  })

  it('a crashed Session shows error with its reason; the process it is resumed in counts its cost on top', async () => {
    const scripts = join(scratch, 'scripts')
    mkdirSync(scripts)
    const init = (model: string) =>
      JSON.stringify({ type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: [], mcp_servers: [], model, permissionMode: 'default', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: '00000000-0000-4000-8000-0000000000c1' })
    const result = (cost: number) =>
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: cost, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 }, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-0000000000c2' })
    const wait = JSON.stringify({ fake: 'wait_message' })
    writeFileSync(join(scripts, 'crash-after-turn.jsonl'), [wait, init('m'), result(0.5), wait, JSON.stringify({ fake: 'crash', error: 'Claude Code process exited with code 1' })].join('\n'))
    writeFileSync(join(scripts, 'after-crash.jsonl'), [wait, init('m'), result(0.6)].join('\n'))
    const h = harness({ scripts, script: (request) => (request.resume === undefined ? 'crash-after-turn' : 'after-crash') })

    await h.orchestrators.open(PROJECT)
    h.registry.get(h.sessionId()).send('one')
    await vi.waitFor(() => expect(h.view().costUsd).toBe(0.5))
    h.registry.get(h.sessionId()).send('two')
    await vi.waitFor(() => expect(h.view().state).toBe('error'))
    expect(h.view().error).toMatch(/exited with code 1/)

    // The next message starts a new Claude Code process, which resumes the conversation with its 0.5 restored
    // (worfy-assistant ticket 27): its turn brings the conversation's total to 0.6.
    h.registry.get(h.sessionId()).send('three')
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    expect(h.requests.map((request) => request.resume)).toEqual([undefined, h.view().sessionId])
    expect(h.view().costUsd).toBeCloseTo(0.6, 10)
    expect(h.data().costUsd).toBeCloseTo(0.6, 10)
  })

  it('a closed Orchestrator is started again by the next open, resuming its session', async () => {
    const h = harness()
    const first = await h.orchestrators.open(PROJECT)
    h.registry.get(h.sessionId()).send('one')
    await vi.waitFor(() => expect(h.data().sessionId).toBeDefined())
    h.registry.get(h.sessionId()).close()
    expect(h.view().state).toBe('closed')
    const again = await h.orchestrators.open(PROJECT)
    expect(again.sessionId).not.toBe(first.sessionId)
    expect(h.requests.map((request) => request.resume)).toEqual([undefined, h.data().sessionId])
  })

  it('retain stops the Orchestrators of Projects removed from the list', async () => {
    const h = harness()
    const opened = await h.orchestrators.open(PROJECT)
    const { nodeId } = opened
    const sessionId = opened.sessionId ?? ''
    h.orchestrators.retain(new Set([PROJECT]))
    expect(h.registry.get(sessionId).state).not.toBe('closed')
    h.known.delete(PROJECT)
    h.orchestrators.retain(new Set())
    expect(() => h.registry.get(sessionId)).toThrow(/No live Session/)
    expect(h.orchestrators.view(nodeId)).toBeNull()
  })

  it('a Project removed while its transcript is read never starts its Session', async () => {
    savedNode({ sessionId: 'sdk-saved' })
    let release: (facts: TranscriptFacts) => void = () => undefined
    const h = harness({ transcript: () => new Promise<TranscriptFacts>((done) => (release = done)) })
    const opening = h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(h.transcriptCalls).toHaveLength(1))
    h.known.delete(PROJECT)
    h.orchestrators.retain(new Set())
    release(NO_FACTS)
    await expect(opening).rejects.toThrow(/was stopped/)
    expect(h.requests).toEqual([])
    expect(h.published).toEqual([])
  })
})

/**
 * The text of every user message each Claude Code process got, one list per process in start
 * order. A relaunch closes the old process before it starts the new one, so a `start` opens the
 * next list.
 */
function messagesPerProcess(calls: readonly FakeCall[]): string[][] {
  const processes: string[][] = []
  for (const call of calls) {
    if (call.kind === 'start') processes.push([])
    else if (call.kind === 'message') processes.at(-1)?.push(call.text)
  }
  return processes
}

// The status block worfy builds (worfy-adaptive-rules ticket 14): the hub builds the block from the Project's facts and
// the Session's events, and the model's own block is never shown. The facts are the test's own: main wires the real
// ones (ticket 15).
describe('Orchestrator status block built by the app', () => {
  const FACTS: ProjectStatusFacts = { epicLine: 'demo · 1/3 done · 02 claimed', ask: () => 'Merge PR #7?', ownerTicket: null, next: 'Ticket 03' }
  const BUILT = /^— Stage: demo · 1\/3 done · 02 claimed\n/
  /** Every status block the Node was shown, in order, without repeats. */
  const blocks = (h: ReturnType<typeof harness>) => h.published.map((each) => each.statusBlock).filter((block, index, all) => index === 0 || all[index - 1] !== block)

  it('shows the block built from the facts and the Session; the blocks of the model answers never cover it', async () => {
    let facts = FACTS
    const asked: string[] = []
    const h = harness({
      statusFacts: (projectId) => {
        asked.push(projectId)
        return facts
      },
    })
    const tempId = (await h.orchestrators.open(PROJECT)).sessionId ?? ''
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    expect(h.view().statusBlock).toMatch(/^— Stage: demo · 1\/3 done · 02 claimed\n— Now: idle\n— Next: Ticket 03\n— Waiting: Merge PR #7\?$/)
    expect(new Set(asked)).toEqual(new Set([PROJECT]))

    // Turn 1 answers with BLOCK_1 and holds the turn open until it is interrupted.
    h.registry.get(tempId).send('прогони волну 5')
    await vi.waitFor(() => expect(answered(h, 'msg_orch_1')).toBe(true))
    expect(h.view().state).toBe('busy')
    expect(h.view().statusBlock).toMatch(/^— Stage: demo · 1\/3 done · 02 claimed\n— Now: working since \d\d:\d\d\n— Next: Ticket 03\n— Waiting: Merge PR #7\?$/)

    // The facts change: the end of the turn builds the block again, with no Next and nothing to wait for.
    facts = { ...FACTS, ask: null, next: null }
    void h.registry.get(tempId).interrupt()
    await vi.waitFor(() => expect(h.view().costUsd).toBe(0.0125))
    expect(h.view().statusBlock).toMatch(/^— Stage: demo · 1\/3 done · 02 claimed\n— Now: idle since \d\d:\d\d\n— Waiting: nothing$/)

    // Turns 2 and 3: a subagent's block, Claude Code's own, an answer without one and an answer with two.
    h.registry.get(tempId).send('статус')
    await vi.waitFor(() => expect(h.view().costUsd).toBe(0.02))
    h.registry.get(tempId).send('статус')
    await vi.waitFor(() => expect(h.view().costUsd).toBe(0.03))
    expect(answered(h, 'msg_orch_3')).toBe(true)
    const shown = blocks(h)
    expect(shown[0]).toBeNull()
    for (const block of shown.slice(1)) expect(block).toMatch(BUILT)
    expect(shown).not.toContain(BLOCK_1)
    expect(shown).not.toContain(BLOCK_3)
  })

  it('opens a saved session with the block of its transcript until the first built one', async () => {
    savedNode({ sessionId: 'sdk-saved' })
    const h = harness({ statusFacts: () => FACTS, transcript: () => ({ model: 'claude-sonnet-5', statusBlock: BLOCK_TERMINAL }) })
    await h.orchestrators.open(PROJECT)
    expect(h.published[0]?.statusBlock).toBe(BLOCK_TERMINAL)
    await vi.waitFor(() => expect(h.view().statusBlock).toMatch(BUILT))
  })

  it('gives the block of a transcript as the model wrote it to a reader that masks, though a block was built before', async () => {
    savedNode({ sessionId: 'sdk-saved' })
    const h = harness({ statusFacts: () => FACTS, transcript: () => ({ model: 'claude-sonnet-5', statusBlock: BLOCK_TERMINAL }) })
    await h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(h.view().statusBlock).toMatch(BUILT))
    const mask = (text: string): string => `<${text}>`
    expect(h.orchestrators.statusBlockThrough(h.view(), mask)).toContain('— Next: <Ticket 03>')
    h.registry.closeAll()
    const before = h.published.length
    await h.orchestrators.open(PROJECT)
    const resumed = h.published.slice(before).find((view) => view.statusBlock === BLOCK_TERMINAL)
    expect(resumed).toBeDefined()
    expect(h.orchestrators.statusBlockThrough(resumed!, mask)).toBe(`<${BLOCK_TERMINAL}>`)
  })

  it('names the Subagents at work, and the Session idle once they finished', async () => {
    const scripts = join(scratch, 'status-scripts')
    mkdirSync(scripts)
    const lines = readFileSync(join(scriptsDir, 'orchestrator.jsonl'), 'utf8').split('\n')
    const started = (taskId: string, description: string, subagentType: string, backgrounded: boolean) =>
      JSON.stringify({ type: 'system', subtype: 'task_started', task_id: taskId, tool_use_id: `toolu_${taskId}`, description, subagent_type: subagentType, is_backgrounded: backgrounded, task_type: 'local_agent', session_id: '{{session}}', uuid: `00000000-0000-4000-8014-${taskId.padStart(12, '0')}` })
    const finished = (taskId: string, n: number) =>
      JSON.stringify({ type: 'system', subtype: 'task_notification', task_id: taskId, tool_use_id: `toolu_${taskId}`, status: 'completed', summary: 'done', session_id: '{{session}}', uuid: `00000000-0000-4000-8015-00000000000${String(n)}` })
    // The first turn of orchestrator.jsonl, with two Subagents started before its answer and finished after it.
    const [wait, init, answer, , result] = lines
    writeFileSync(
      join(scripts, 'subagents.jsonl'),
      [wait, init, started('1', 'Review the diff', 'reviewer', true), started('2', 'Map the code', 'scout', false), answer, JSON.stringify({ fake: 'wait_release', name: 'subagents' }), finished('2', 1), finished('1', 2), result, wait].join('\n'),
    )
    const releases = new FakeReleases()
    const h = harness({ scripts, script: 'subagents', releases, statusFacts: () => FACTS })
    const tempId = (await h.orchestrators.open(PROJECT)).sessionId ?? ''
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    h.registry.get(tempId).send('прогони волну 5')
    await vi.waitFor(() => expect(answered(h, 'msg_orch_1')).toBe(true))
    expect(h.view().statusBlock).toMatch(/\n— Now: subagents: Review the diff, Map the code\n/)
    releases.release('subagents')
    await vi.waitFor(() => expect(h.view().costUsd).toBe(0.0125))
    expect(h.view().statusBlock).toMatch(/\n— Now: idle since \d\d:\d\d\n/)
  })

  it('names a background Bash as background, not as a Subagent, and leaves a foreground Bash out', async () => {
    const scripts = join(scratch, 'status-scripts')
    mkdirSync(scripts)
    const [wait, init, answer, interrupt, result] = readFileSync(join(scriptsDir, 'orchestrator.jsonl'), 'utf8').split('\n')
    const started = (taskId: string, description: string, taskType: string, backgrounded: boolean) =>
      JSON.stringify({ type: 'system', subtype: 'task_started', task_id: taskId, tool_use_id: `toolu_${taskId}`, description, subagent_type: taskType === 'local_agent' ? 'scout' : null, is_backgrounded: backgrounded, task_type: taskType, session_id: '{{session}}', uuid: `00000000-0000-4000-8017-${taskId.padStart(12, '0')}` })
    // Claude Code sends task_started for a Bash too (task_type local_bash): a background one and a long foreground step.
    writeFileSync(
      join(scripts, 'bash.jsonl'),
      [wait, init, started('1', 'Map the code', 'local_agent', false), started('2', 'gate fast', 'local_bash', true), started('3', 'pnpm test', 'local_bash', false), answer, interrupt, result, wait].join('\n'),
    )
    const h = harness({ scripts, script: 'bash', statusFacts: () => FACTS })
    const tempId = (await h.orchestrators.open(PROJECT)).sessionId ?? ''
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    h.registry.get(tempId).send('прогони волну 5')
    await vi.waitFor(() => expect(answered(h, 'msg_orch_1')).toBe(true))
    expect(h.view().statusBlock).toMatch(/\n— Now: subagents: Map the code; background: gate fast\n/)
    void h.registry.get(tempId).interrupt()
    await vi.waitFor(() => expect(h.view().costUsd).toBe(0.0125))
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    expect(h.view().statusBlock).toMatch(/\n— Now: background: gate fast\n/)
  })

  it('drops a Subagent of an interrupted turn that never reported its end, and keeps one that runs in the background', async () => {
    const scripts = join(scratch, 'status-scripts')
    mkdirSync(scripts)
    const [wait, init, answer, interrupt, result] = readFileSync(join(scriptsDir, 'orchestrator.jsonl'), 'utf8').split('\n')
    const started = (taskId: string, description: string, backgrounded: boolean) =>
      JSON.stringify({ type: 'system', subtype: 'task_started', task_id: taskId, tool_use_id: `toolu_${taskId}`, description, subagent_type: 'scout', is_backgrounded: backgrounded, task_type: 'local_agent', session_id: '{{session}}', uuid: `00000000-0000-4000-8016-${taskId.padStart(12, '0')}` })
    // The turn is interrupted while both run; no task-notification comes for either.
    writeFileSync(join(scripts, 'interrupted.jsonl'), [wait, init, started('1', 'Map the code', false), started('2', 'Review the diff', true), answer, interrupt, result, wait].join('\n'))
    const h = harness({ scripts, script: 'interrupted', statusFacts: () => FACTS })
    const tempId = (await h.orchestrators.open(PROJECT)).sessionId ?? ''
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    h.registry.get(tempId).send('прогони волну 5')
    await vi.waitFor(() => expect(answered(h, 'msg_orch_1')).toBe(true))
    expect(h.view().statusBlock).toMatch(/\n— Now: subagents: Map the code, Review the diff\n/)
    void h.registry.get(tempId).interrupt()
    await vi.waitFor(() => expect(h.view().costUsd).toBe(0.0125))
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    expect(h.view().statusBlock).toMatch(/\n— Now: subagents: Review the diff\n/)
  })

  it('keeps the last built block when the facts cannot be read, never the block of the answer', async () => {
    let broken = false
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const h = harness({
      statusFacts: () => {
        if (broken) throw new Error('the Stage hub is gone')
        return FACTS
      },
    })
    const tempId = (await h.orchestrators.open(PROJECT)).sessionId ?? ''
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    const built = h.view().statusBlock
    expect(built).toMatch(BUILT)
    broken = true
    h.registry.get(tempId).send('прогони волну 5')
    await vi.waitFor(() => expect(answered(h, 'msg_orch_1')).toBe(true))
    expect(h.view().statusBlock).toBe(built)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not read the status facts'), expect.any(Error))
    warn.mockRestore()
  })

  describe('on Codex', () => {
    const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
    const REPO = join(import.meta.dirname, '..', '..')
    /** How long the fake app-server may take to answer, as the other Codex contract tests wait for it. */
    const CODEX_WAIT = { timeout: ms(10_000) }
    const children: ChildProcess[] = []

    afterEach(async () => {
      for (const child of children.splice(0)) {
        if (child.pid === undefined || hasExited(child)) continue
        const exited = new Promise<void>((done) => child.once('exit', () => done()))
        child.kill('SIGKILL')
        await exited
      }
    })

    it('builds the block after the first event of the Session, and again after a turn whose answer has none', async () => {
      const codexHome = join(scratch, 'codex-home')
      mkdirSync(codexHome)
      const codex = codexSessions(() =>
        Promise.resolve({
          runtime: RUNTIME,
          appPath: REPO,
          clientVersion: '9.9.9',
          env: { ...process.env, CODEX_HOME: codexHome, WORFY_CODEX_SCRIPTS: join(REPO, 'test', 'fixtures', 'codex-scripts'), WORFY_CODEX_SCRIPT: 'turn', WORFY_CODEX_LOG: join(scratch, 'codex.log') },
          spawnProcess: (_file: string, args: readonly string[], spawnOptions: SpawnOptions): ChildProcess => {
            const child = spawn(scriptNode(), [...args], spawnOptions)
            children.push(child)
            return child
          },
          log: () => undefined,
        }),
      )
      const registry = new SessionRegistry({ sessionsOf: () => codex, partsOf: () => ({ capabilities: codexCapabilities, commands: codexCommands }) })
      registries.push(registry)
      const views: OrchestratorView[] = []
      const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
      layouts.push(layout)
      const orchestrators = new Orchestrators({
        layout,
        projectPath: () => repo,
        registry,
        vendor: () => 'codex',
        settings: { read: () => undefined, write: () => undefined },
        transcript: () => Promise.resolve(NO_FACTS),
        broadcast: () => undefined,
        publish: (view) => views.push(view),
        statusFacts: () => FACTS,
      })
      const opened = await orchestrators.open(PROJECT)
      expect(opened.vendor).toBe('codex')
      expect(views[0]?.statusBlock).toBeNull()
      await vi.waitFor(() => expect(views.at(-1)?.statusBlock).toMatch(BUILT), CODEX_WAIT)
      await vi.waitFor(() => expect(views.at(-1)?.state).toBe('idle'), CODEX_WAIT)
      expect(views.at(-1)?.statusBlock).toMatch(/\n— Now: idle\n— Next: Ticket 03\n— Waiting: Merge PR #7\?$/)

      // The fake's answer ("Hello from the fake Codex.") has no block; the built one stays and follows the turn.
      registry.get(views.at(-1)?.sessionId ?? '').send('hello')
      await vi.waitFor(() => expect(views.some((view) => view.state === 'busy')).toBe(true), CODEX_WAIT)
      await vi.waitFor(() => expect(views.at(-1)?.state).toBe('idle'), CODEX_WAIT)
      expect(views.filter((view) => view.state === 'busy').map((view) => view.statusBlock)).toContainEqual(expect.stringMatching(/\n— Now: working since \d\d:\d\d\n/))
      expect(views.at(-1)?.statusBlock).toMatch(BUILT)
      // After a turn of this process the start of idling is known.
      expect(views.at(-1)?.statusBlock).toMatch(/\n— Now: idle since \d\d:\d\d\n/)
    })
  })
})

/**
 * Scripts of the relaunch tests, in a folder of the test: `turn` ends each turn at once; `held`
 * holds its turn until the test releases `turn`; `held-crash` dies there instead.
 */
function relaunchScripts(): string {
  const scripts = join(scratch, 'scripts')
  mkdirSync(scripts)
  const wait = JSON.stringify({ fake: 'wait_message' })
  const init = JSON.stringify({ type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: [], mcp_servers: [], model: 'm', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: '00000000-0000-4000-8000-0000000000d1' })
  const result = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.01, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 }, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-0000000000d2' })
  const hold = JSON.stringify({ fake: 'wait_release', name: 'turn' })
  writeFileSync(join(scripts, 'turn.jsonl'), [wait, init, result].join('\n'))
  writeFileSync(join(scripts, 'held.jsonl'), [wait, init, hold, result].join('\n'))
  writeFileSync(join(scripts, 'held-crash.jsonl'), [wait, init, hold, JSON.stringify({ fake: 'crash', error: 'Claude Code process exited with code 1' })].join('\n'))
  return scripts
}

// A relaunch (Autopilot taking the Orchestrator and giving it back, session.ts handOverQueue and
// adoptQueue) starts a new Claude Code process. A message that reached the old process may already
// have acted outside (a commit, a merge, a Wave): it is never sent again, and each message of the
// queue reaches Claude Code once across both Sessions.
describe('Orchestrator relaunch and the messages it carries over', () => {
  const WAVE = '/epic-wave Ticket-ы 01 эпика demo'

  async function unattendedInTurn(script: string) {
    const calls: FakeCall[] = []
    const releases = new FakeReleases()
    const h = harness({ scripts: relaunchScripts(), script: (request) => (request.unattended === true ? script : 'turn'), record: (call) => calls.push(call), releases })
    await h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    await h.orchestrators.setUnattended(PROJECT, true)
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    const unattended = h.registry.get(h.sessionId())
    expect(unattended.send(WAVE)).toBe('sent')
    expect(unattended.send('merge PR #7')).toBe('queued')
    expect(unattended.send('merge PR #8')).toBe('queued')
    await vi.waitFor(() => expect(messagesPerProcess(calls)).toEqual([[], [WAVE]]))
    return { h, calls, releases, unattended }
  }

  /** The attended Session that replaced `old`, once it is idle; with time for a queue let go by mistake to reach its process. */
  async function attendedAfter(h: ReturnType<typeof harness>, old: unknown) {
    await vi.waitFor(() => expect(h.orchestrators.isUnattended(PROJECT)).toBe(false))
    await vi.waitFor(() => expect(h.registry.get(h.sessionId())).not.toBe(old))
    const attended = h.registry.get(h.sessionId())
    await vi.waitFor(() => expect(attended.state).toBe('idle'))
    await new Promise((done) => setTimeout(done, 50))
    return attended
  }

  it('with a held queue (Stop in Autopilot): the Wave is not sent again, and each queued message goes once, after "Send queued"', async () => {
    const { h, calls, unattended } = await unattendedInTurn('held')
    await unattended.halt(10)
    await h.orchestrators.giveBackNow(PROJECT)
    const attended = await attendedAfter(h, unattended)
    expect(attended.queued()).toMatchObject({ items: [{ text: 'merge PR #7' }, { text: 'merge PR #8' }], paused: true })
    expect(messagesPerProcess(calls)).toEqual([[], [WAVE], []])

    attended.sendQueued()
    await vi.waitFor(() => expect(messagesPerProcess(calls)[2]).toHaveLength(2))
    await vi.waitFor(() => expect(attended.state).toBe('idle'))
    expect(messagesPerProcess(calls)).toEqual([[], [WAVE], ['merge PR #7', 'merge PR #8']])
    expect(attended.queued()).toMatchObject({ items: [], paused: false })
  })

  it('with a queue that is not held: the new Session sends each message once, one per turn, and the Wave not again', async () => {
    const { h, calls, unattended } = await unattendedInTurn('held')
    // Given back without a halt: the queue goes over as it was, not held.
    await h.orchestrators.giveBackNow(PROJECT)
    const attended = await attendedAfter(h, unattended)
    await vi.waitFor(() => expect(messagesPerProcess(calls)[2]).toHaveLength(2))
    await vi.waitFor(() => expect(attended.state).toBe('idle'))
    await new Promise((done) => setTimeout(done, 50))
    expect(messagesPerProcess(calls)).toEqual([[], [WAVE], ['merge PR #7', 'merge PR #8']])
    expect(attended.queued()).toMatchObject({ items: [], paused: false })
  })

  it('after the unattended Session crashed: the relaunch carries the queue held, nothing goes by itself, then each message once', async () => {
    const { h, calls, releases, unattended } = await unattendedInTurn('held-crash')
    // A graceful Stop gives the Orchestrator back once the turn ends (worfy-autopilot-queue ticket 08); the turn ends with a crash.
    await h.orchestrators.setUnattended(PROJECT, false, undefined, { waitForWork: true })
    expect(h.orchestrators.isUnattended(PROJECT)).toBe(true)
    releases.release('turn')
    const attended = await attendedAfter(h, unattended)
    expect(attended.queued()).toMatchObject({ items: [{ text: 'merge PR #7' }, { text: 'merge PR #8' }], paused: true })
    expect(messagesPerProcess(calls)).toEqual([[], [WAVE], []])
    // The new process resumes the SDK session of the one that died.
    expect(h.requests.map((request) => request.unattended)).toEqual([false, true, false])
    expect(h.requests[2]?.resume).toBe(h.requests[1]?.sessionId)

    attended.sendQueued()
    await vi.waitFor(() => expect(messagesPerProcess(calls)[2]).toHaveLength(2))
    await vi.waitFor(() => expect(attended.state).toBe('idle'))
    expect(messagesPerProcess(calls)).toEqual([[], [WAVE], ['merge PR #7', 'merge PR #8']])
  })

  it('keeps the permission mode the user picked for the Node; the unattended Session in between refuses every call at once', async () => {
    const h = harness({ scripts: relaunchScripts(), script: 'turn' })
    await h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    await h.registry.get(h.sessionId()).configure({ permissionMode: 'default' })
    await h.orchestrators.setUnattended(PROJECT, true)
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    await h.orchestrators.setUnattended(PROJECT, false)
    await vi.waitFor(() => expect(h.orchestrators.isUnattended(PROJECT)).toBe(false))
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))

    expect(h.requests.map((request) => [request.unattended, request.settings.permissionMode])).toEqual([
      [false, DEFAULT_SETTINGS.permissionMode],
      [true, 'bypassPermissions'],
      [false, 'default'],
    ])
    // The forced bypassPermissions of the unattended Session was not saved over the user's pick.
    expect(JSON.parse(readFileSync(settingsFile(), 'utf8'))).toMatchObject({ nodes: { [h.node().id]: { permissionMode: 'default' } } })
    expect(h.registry.get(h.sessionId()).settings.permissionMode).toBe('default')

    const unattendedAnswer = await h.requests[1]?.canUseTool('Bash', { command: 'git push' }, { signal: new AbortController().signal })
    expect(unattendedAnswer).toEqual({ behavior: 'deny', message: UNATTENDED_DENIED_MESSAGE })
    // The attended Session's gate waits for the person; the abort ends the request.
    const asking = new AbortController()
    const attendedAnswer = h.requests[2]?.canUseTool('Bash', { command: 'git push' }, { signal: asking.signal })
    await vi.waitFor(() => expect(h.broadcast.filter((each) => each.event.type === 'permission_request')).toHaveLength(1))
    asking.abort()
    expect(await attendedAnswer).toMatchObject({ behavior: 'deny', interrupt: true })
  })
})

describe('a saved session that cannot be resumed', () => {
  it('whose transcript is gone: the Orchestrator starts a new session instead and forgets the old one', async () => {
    savedNode({ sessionId: 'sdk-gone', costUsd: 4.2 })
    const h = harness({ transcript: () => null })
    const opened = await h.orchestrators.open(PROJECT)
    expect(h.requests.map((request) => request.resume)).toEqual([undefined])
    expect(opened).toMatchObject({ costUsd: 0 })
    expect(h.published[0]?.statusBlock).toBeNull()
    expect(h.data()).toStrictEqual({ sessionId: null, costUsd: 0, reportedUsd: 0 })
    h.registry.get(h.sessionId()).send('one')
    await vi.waitFor(() => expect(h.data().sessionId).toMatch(/^[0-9a-f-]{36}$/))
  })

  it('whose transcript cannot be read: the session is kept and resumed', async () => {
    savedNode({ sessionId: 'sdk-saved', costUsd: 1 })
    const h = harness({ transcript: () => new Error('EACCES: permission denied') })
    const opened = await h.orchestrators.open(PROJECT)
    expect(h.requests.map((request) => request.resume)).toEqual(['sdk-saved'])
    expect(opened).toMatchObject({ costUsd: 1, model: null })
    expect(h.published[0]?.statusBlock).toBeNull()
    expect(h.data()).toStrictEqual({ sessionId: 'sdk-saved', costUsd: 1 })
  })

  it('that Claude Code refuses: a new Session starts a new session, and messages go through again', async () => {
    savedNode({ sessionId: 'sdk-expired', costUsd: 2 })
    const refuseResume = (fake: QueryFactory): QueryFactory => (request) =>
      request.resume === undefined ? fake(request) : Promise.reject(new Error(`No conversation found with session ID: ${request.resume}`))
    const h = harness({ factory: refuseResume })
    await h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(h.requests.map((request) => request.resume)).toEqual(['sdk-expired', undefined]))
    // The refused Session is closed, not left in error for every message to fail again.
    const refused = h.published.find((each) => each.sessionId !== null)?.sessionId ?? ''
    expect(refused).toMatch(/^pending-/)
    expect(() => h.registry.get(refused)).toThrow(/No live Session/)
    expect(h.sessionId()).not.toBe(refused)
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    expect(h.view()).toMatchObject({ costUsd: 0, error: null })
    expect(h.data()).toStrictEqual({ sessionId: null, costUsd: 0, reportedUsd: 0 })
    expect(h.states()).not.toContain('error')

    h.registry.get(h.sessionId()).send('one')
    await vi.waitFor(() => expect(answered(h, 'msg_orch_1')).toBe(true))
    expect(h.data().sessionId).toBe(h.view().sessionId)
    expect(h.requests).toHaveLength(2)
  })

  it.each([
    ['Claude Code', 'No conversation found with session ID: sdk-expired'],
    ['Codex', 'no rollout found for thread id sdk-expired'],
  ])('that %s refuses while messages wait: the new Session has them in their order, held, and Autopilot waits for them', async (_vendor, refusal) => {
    savedNode({ sessionId: 'sdk-expired', costUsd: 2 })
    let refuse: (error: Error) => void = () => undefined
    const calls: FakeCall[] = []
    const h = harness({ script: 'turn', record: (call) => calls.push(call), factory: (fake) => (request) => (request.resume === undefined ? fake(request) : new Promise((_, reject) => (refuse = reject))) })
    await h.orchestrators.open(PROJECT)
    const first = h.registry.get(h.sessionId())
    expect(first.send('one')).toBe('sent')
    expect(first.send('two')).toBe('queued')
    await vi.waitFor(() => expect(h.requests).toHaveLength(1))
    refuse(new Error(refusal))
    await vi.waitFor(() => expect(h.requests.map((request) => request.resume)).toEqual(['sdk-expired', undefined]))
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    const next = h.registry.get(h.sessionId())
    expect(next).not.toBe(first)
    expect(next.queued()).toMatchObject({ items: [{ text: 'one' }, { text: 'two' }], paused: true })
    const sent = () => calls.flatMap((call) => (call.kind === 'message' ? [call.text] : []))
    expect(sent()).toEqual([])
    // A run finds the Orchestrator busy with the held queue alone, until the person sends or removes it.
    expect(h.orchestrators.busy(PROJECT)).toEqual({ turn: false, queued: 2, tasks: [] })
    await expect(h.orchestrators.setUnattended(PROJECT, true)).rejects.toThrow(ORCHESTRATOR_HAS_QUEUE)
    next.sendQueued()
    await vi.waitFor(() => expect(sent()).toEqual(['one', 'two']))
    await vi.waitFor(() => expect(h.orchestrators.busy(PROJECT)).toBeNull())
  })

  it('that is not found while the folder is a guess is kept: each message fails with the reason, and once the folder is known the session is gone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    savedNode({ sessionId: 'sdk-saved', costUsd: 2 })
    let reason: string | null = 'The login shell did not answer. Start worfy again'
    const h = harness({
      factory: (fake) => (request) => (request.resume === undefined ? fake(request) : Promise.reject(new Error(`No conversation found with session ID: ${request.resume}`))),
      unsure: () => Promise.resolve(reason),
    })
    await h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(h.view().state).toBe('error'), { timeout: ms(10_000) })
    const error = `The saved conversation (sdk-saved) was not found, and worfy keeps it. ${reason}`
    expect(h.view().error).toBe(error)
    const told = () => h.broadcast.flatMap(({ event }) => (event.type === 'notice' && event.text === error ? [event.text] : []))
    expect(told()).toHaveLength(1)
    expect(h.data()).toStrictEqual({ sessionId: 'sdk-saved', costUsd: 2 })

    h.registry.get(h.sessionId()).send('one')
    await vi.waitFor(() => expect(told()).toHaveLength(2), { timeout: ms(10_000) })
    expect(h.view()).toMatchObject({ state: 'error', error })
    expect(h.requests.map((request) => request.resume)).toEqual(['sdk-saved', 'sdk-saved'])
    expect(h.data()).toStrictEqual({ sessionId: 'sdk-saved', costUsd: 2 })

    reason = null
    h.registry.get(h.sessionId()).send('two')
    await vi.waitFor(() => expect(h.requests.map((request) => request.resume)).toEqual(['sdk-saved', 'sdk-saved', 'sdk-saved', undefined]), { timeout: ms(10_000) })
    expect(h.data()).toStrictEqual({ sessionId: null, costUsd: 0, reportedUsd: 0 })
    warn.mockRestore()
  })

  it('that is not found is kept when the folder was a guess as the agent started, though the login shell has answered since', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    savedNode({ sessionId: 'sdk-saved', costUsd: 2 })
    const guess = 'The login shell did not answer. Start worfy again'
    let reason: string | null = guess
    const refusals: (() => void)[] = []
    const h = harness({
      factory: (fake) => (request) => (request.resume === undefined ? fake(request) : new Promise((_, reject) => refusals.push(() => reject(new Error(`No conversation found with session ID: ${request.resume}`))))),
      unsure: () => Promise.resolve(reason),
    })
    await h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(refusals).toHaveLength(1), { timeout: ms(10_000) })
    reason = null
    refusals[0]!()
    await vi.waitFor(() => expect(h.view()).toMatchObject({ state: 'error', error: expect.stringContaining(guess) as unknown }), { timeout: ms(10_000) })
    expect(h.data()).toStrictEqual({ sessionId: 'sdk-saved', costUsd: 2 })

    // The next message starts the agent in the folder that is known now: what is not there is gone.
    h.registry.get(h.sessionId()).send('one')
    await vi.waitFor(() => expect(refusals).toHaveLength(2), { timeout: ms(10_000) })
    refusals[1]!()
    await vi.waitFor(() => expect(h.requests.map((request) => request.resume)).toEqual(['sdk-saved', 'sdk-saved', undefined]), { timeout: ms(10_000) })
    warn.mockRestore()
  })

  it('that is not found is kept also after an interrupt while the agent was still starting: it is the same process', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    savedNode({ sessionId: 'sdk-saved', costUsd: 2 })
    const guess = 'The login shell did not answer. Start worfy again'
    let reason: string | null = guess
    const refusals: (() => void)[] = []
    const h = harness({
      factory: (fake) => (request) => (request.resume === undefined ? fake(request) : new Promise((_, reject) => refusals.push(() => reject(new Error(`No conversation found with session ID: ${request.resume}`))))),
      unsure: () => Promise.resolve(reason),
    })
    await h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(refusals).toHaveLength(1), { timeout: ms(10_000) })
    const starting = () => h.broadcast.filter(({ event }) => event.type === 'state' && event.state === 'starting').length
    const before = starting()
    const session = h.registry.get(h.sessionId())
    session.send('one')
    reason = null
    await session.interrupt()
    expect(starting()).toBe(before + 1)
    refusals[0]!()
    await vi.waitFor(() => expect(h.view()).toMatchObject({ state: 'error', error: expect.stringContaining(guess) as unknown }), { timeout: ms(10_000) })
    expect(h.data()).toStrictEqual({ sessionId: 'sdk-saved', costUsd: 2 })
    warn.mockRestore()
  })

  it('that a Restart does not find, before the agent named its session, is gone when the login shell has answered by then', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    savedNode({ sessionId: 'sdk-saved', costUsd: 2 })
    let reason: string | null = 'The login shell did not answer. Start worfy again'
    let starts = 0
    const h = harness({
      factory: (fake) => (request) => {
        starts += 1
        return starts === 2 ? Promise.reject(new Error(`No conversation found with session ID: ${request.resume}`)) : fake(request)
      },
      unsure: () => Promise.resolve(reason),
    })
    await h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(h.view().state).toBe('idle'), { timeout: ms(10_000) })
    reason = null
    await h.registry.get(h.sessionId()).restart()
    await vi.waitFor(() => expect(h.requests.map((request) => request.resume)).toEqual(['sdk-saved', 'sdk-saved', undefined]), { timeout: ms(10_000) })
    warn.mockRestore()
  })

  it('a start that fails for another reason keeps the session: the Node shows the error', async () => {
    savedNode({ sessionId: 'sdk-saved', costUsd: 2 })
    const noSpace = (fake: QueryFactory): QueryFactory => (request) =>
      request.resume === undefined ? fake(request) : Promise.reject(new Error('ENOSPC: no space left on device'))
    const h = harness({ factory: noSpace })
    await h.orchestrators.open(PROJECT)
    await vi.waitFor(() => expect(h.view().state).toBe('error'))
    expect(h.view().error).toMatch(/ENOSPC/)
    expect(h.requests.map((request) => request.resume)).toEqual(['sdk-saved'])
    expect(h.data()).toStrictEqual({ sessionId: 'sdk-saved', costUsd: 2 })
  })

  it.each([
    ['after Claude Code reported the session', 'resumed', 'No conversation found with session ID: x'],
    ['of a new session, with nothing to resume', 'new', 'No conversation found with session ID: x'],
  ])('the same refusal %s is an error like any other: nothing starts over', async (_label, start, message) => {
    const scripts = join(scratch, 'scripts')
    mkdirSync(scripts)
    const init = JSON.stringify({ type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: [], mcp_servers: [], model: 'm', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: '00000000-0000-4000-8000-0000000000d1' })
    const wait = JSON.stringify({ fake: 'wait_message' })
    // Resumed: the refusal comes after init. New: it comes before any init, but there was no resume.
    const lines = start === 'resumed' ? [wait, init, JSON.stringify({ fake: 'crash', error: message })] : [JSON.stringify({ fake: 'crash', error: message })]
    writeFileSync(join(scripts, 'refuse.jsonl'), lines.join('\n'))
    if (start === 'resumed') savedNode({ sessionId: 'sdk-saved', costUsd: 2 })
    const h = harness({ scripts, script: 'refuse' })
    await h.orchestrators.open(PROJECT)
    if (start === 'resumed') h.registry.get(h.sessionId()).send('one')
    await vi.waitFor(() => expect(h.view().state).toBe('error'))
    expect(h.requests).toHaveLength(1)
    expect(h.data().sessionId ?? null).toBe(start === 'resumed' ? 'sdk-saved' : null)
  })

  it('a session already live in another Session: the view says so, and the next open tries again', async () => {
    savedNode({ sessionId: 'sdk-saved' })
    const h = harness()
    const other = h.registry.start(repo, 'sdk-saved', () => undefined)
    const refused = await h.orchestrators.open(PROJECT)
    expect(refused).toMatchObject({ state: 'error', error: expect.stringMatching(/already live/) as unknown, sessionId: null })
    other.close()
    const again = await h.orchestrators.open(PROJECT)
    expect(again.state).toBe('starting')
    expect(h.requests.map((request) => request.resume)).toEqual(['sdk-saved', 'sdk-saved'])
  })
})

describe('SessionSettingsStore', () => {
  it("saves one Node's picks and keeps the other Nodes'; a Project that is not in the list is refused", () => {
    const store = new SessionSettingsStore((projectId) => {
      if (projectId !== PROJECT) throw new Error(`No Project with id ${projectId}`)
      return join(scratch, 'data', projectId)
    })
    const a = { model: 'sonnet', effort: 'low', permissionMode: 'plan' } as const
    const b = { model: null, effort: 'max', permissionMode: 'acceptEdits' } as const
    expect(store.read(PROJECT, 'a')).toBeUndefined()
    store.write(PROJECT, 'a', a)
    store.write(PROJECT, 'b', b)
    expect(store.read(PROJECT, 'a')).toStrictEqual(a)
    expect(store.read(PROJECT, 'b')).toStrictEqual(b)
    expect(store.read(PROJECT, 'c')).toBeUndefined()
    expect(() => store.write(PROJECT, 'a', { ...a, effort: 'ultra' } as never)).toThrow(/does not match its schema/)
    expect(store.read(PROJECT, 'a')).toStrictEqual(a)
    expect(() => store.write('gone-0000000f', 'a', a)).toThrow(/No Project/)
    expect(existsSync(join(scratch, 'data', 'gone-0000000f'))).toBe(false)
  })
})

describe('CostCounter', () => {
  // worfy-assistant ticket 27: Claude Code restores a conversation's cost when it resumes it, so a new process goes on
  // from the last figure; only a smaller figure (a process that restored nothing) starts again from zero.
  it('follows the conversation\'s total across processes; a smaller figure starts again from zero', () => {
    const cost = new CostCounter(1, 1)
    // The resumed process restored the saved 1, and its turn cost 0.5.
    expect(cost.result(1.5)).toBe(1.5)
    expect(cost.result(1.75)).toBe(1.75)
    // An interrupted turn repeats the figure.
    expect(cost.result(1.75)).toBe(1.75)
    // The figure went down: a process that restored nothing.
    expect(cost.result(0.25)).toBe(2)
    expect(cost.result(0.5)).toBe(2.25)
  })

  // Round 2 of the review of PR #2284: the Node's saved cost is not the conversation's last reported total once anything
  // went wrong, so the last report is kept in the Node's data on its own (`reportedUsd`), and each restart builds the
  // counter from both.
  it('a Node saved before reportedUsd takes its first result as the restored total, and is not inflated again after a restart', () => {
    // The old code saved 0.025 for a conversation whose real total is 0.0125. Its resumed turn costs 0.0075.
    const first = new CostCounter(0.025)
    expect(first.result(0.02)).toBe(0.025)
    expect(first.reported).toBe(0.02)
    // worfy starts again: the counter is built from the Node's data, the next turn costs 0.01.
    const second = new CostCounter(first.total, first.reported)
    expect(second.result(0.03)).toBeCloseTo(0.035, 10)
  })

  it('a resume that restored nothing counts from zero once; a restart after it goes on from that report', () => {
    const first = new CostCounter(1, 1)
    // The resumed process restored nothing: its first turn reports 0.2.
    expect(first.result(0.2)).toBeCloseTo(1.2, 10)
    const second = new CostCounter(first.total, first.reported)
    expect(second.result(0.3)).toBeCloseTo(1.3, 10)
  })

  // worfy-polish ticket 443: a turn interrupted before its agent started has a `result` of worfy's own, with no cost.
  it('a result that tells no cost keeps the last total, so the next one counts its own turn alone', () => {
    const cost = new CostCounter(1, 1)
    expect(cost.result(0)).toBe(1)
    expect(cost.reported).toBe(1)
    expect(cost.result(1.5)).toBe(1.5)
    // A Node saved before reportedUsd: the restored total is still to come.
    const old = new CostCounter(1)
    expect(old.result(0)).toBe(1)
    expect(old.result(1.25)).toBe(1)
  })

  it('a new conversation counts its first result in full', () => {
    const cost = new CostCounter(0)
    expect(cost.result(0.4)).toBe(0.4)
    expect(cost.reported).toBe(0.4)
  })
})

describe('orchestrator.* channels', () => {
  const view: OrchestratorView = {
    projectId: PROJECT,
    nodeId: 'orch',
    sessionId: 'pending-1',
    state: 'idle',
    error: null,
    model: 'claude-opus-5-5',
    costUsd: 0.5,
    statusBlock: BLOCK_1,
    version: 3,
  }

  async function channels(fake: { open: (projectId: string) => unknown; view: (nodeId: string) => unknown }) {
    const { orchestratorHandlers } = await import('../../src/main/ipc/orchestrator')
    const { registerIpc } = await import('../../src/main/ipc/index')
    const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    const spies = { open: vi.fn(fake.open), view: vi.fn(fake.view) }
    await registerIpc(
      { handle: (name, listener) => handlers.set(name, listener) },
      { modules: { './orchestrator.ts': () => Promise.resolve(orchestratorHandlers(() => spies as unknown as Orchestrators)) }, isTrustedSender: (url) => url === APP_URL },
    )
    const call = async <T,>(channel: string, input: unknown) => {
      const listener = handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)
      if (!listener) throw new Error(`${channel} is not registered`)
      return (await listener({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<T>
    }
    return { call, spies }
  }

  it.each([
    ['no projectId', {}],
    ['a projectId of the wrong type', { projectId: 7 }],
    ['an empty projectId', { projectId: '' }],
  ])('orchestrator.open rejects %s before the handler runs', async (_label, input) => {
    const { call, spies } = await channels({ open: () => view, view: () => view })
    const result = await call('orchestrator.open', input)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error).toMatch(/orchestrator\.open: invalid input/)
    expect(spies.open).not.toHaveBeenCalled()
  })

  it('orchestrator.open passes only the projectId and answers only the declared keys', async () => {
    const { call, spies } = await channels({ open: () => Promise.resolve({ ...view, internal: 'leak' }), view: () => view })
    expect(await call('orchestrator.open', { projectId: PROJECT, admin: true })).toStrictEqual({ ok: true, value: view })
    expect(spies.open).toHaveBeenCalledWith(PROJECT)
  })

  it('orchestrator.open refuses an answer outside the contract', async () => {
    const { call } = await channels({ open: () => ({ ...view, state: 'sleeping' }), view: () => view })
    expect((await call('orchestrator.open', { projectId: PROJECT })).ok).toBe(false)
  })

  it.each([
    ['no nodeId', {}],
    ['a nodeId of the wrong type', { nodeId: 7 }],
    ['an empty nodeId', { nodeId: '' }],
  ])('orchestrator.view rejects %s before the handler runs', async (_label, input) => {
    const { call, spies } = await channels({ open: () => view, view: () => view })
    const result = await call('orchestrator.view', input)
    expect(!result.ok && result.error).toMatch(/orchestrator\.view: invalid input/)
    expect(spies.view).not.toHaveBeenCalled()
  })

  it('orchestrator.view answers the view without extra keys, or null', async () => {
    const { call, spies } = await channels({ open: () => view, view: (nodeId) => (nodeId === 'orch' ? { ...view, internal: 'leak' } : null) })
    expect(await call('orchestrator.view', { nodeId: 'orch', extra: 1 })).toStrictEqual({ ok: true, value: { view } })
    expect(spies.view).toHaveBeenCalledWith('orch')
    expect(await call('orchestrator.view', { nodeId: 'other' })).toStrictEqual({ ok: true, value: { view: null } })
  })

  it('orchestrator.view refuses a view outside the contract', async () => {
    const { call } = await channels({ open: () => view, view: () => ({ ...view, costUsd: -1 }) })
    expect((await call('orchestrator.view', { nodeId: 'orch' })).ok).toBe(false)
  })
})

/** Every file under `dir`, relative, with its size: what a test compares before and after. */
function listing(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name)
      return `${path.slice(dir.length)}:${readFileSync(path).length}`
    })
    .sort()
}

describe("main's own wiring", () => {
  it('opens the active Project on the first window, a Project that becomes active, and stops a removed one; writes nothing into the Projects or the Claude home', async () => {
    const other = join(scratch, 'other')
    mkdirSync(other)
    mkdirSync(join(scratch, 'data', 'other-0000000e'))
    const home = join(scratch, 'claude-home')
    mkdirSync(join(home, 'projects'), { recursive: true })
    writeFileSync(
      join(scratch, 'data', 'projects.json'),
      JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }, { id: 'other-0000000e', name: 'other', path: other }], activeId: PROJECT }),
    )
    vi.stubEnv('WORFY_DATA_DIR', join(scratch, 'data'))
    vi.stubEnv('WORFY_CLAUDE_HOME', home)
    vi.stubEnv('WORFY_AGENT', 'fake')
    vi.stubEnv('WORFY_AGENT_SCRIPTS', scriptsDir)
    vi.stubEnv('WORFY_AGENT_SCRIPT', 'orchestrator')
    // Only this module instance may answer the window event: an earlier import of the module
    // (the channel tests) runs over the real data folder.
    electron.listeners.clear()
    electron.sent.length = 0
    vi.resetModules()
    try {
      const { startOrchestrators, sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
      const { layoutStore } = await import('../../src/main/layout/store')
      const { projectStore } = await import('../../src/main/projects/store')
      const { sharedRegistry } = await import('../../src/main/agent/app-registry')
      // Loading the IPC handlers subscribes nothing.
      await import('../../src/main/ipc/orchestrator')
      expect(electron.listeners.size).toBe(0)
      const orchestratorOf = (projectId: string) => layoutStore().get(projectId).layout.nodes.filter((node) => node.kind === 'orchestrator')

      startOrchestrators()
      startOrchestrators()
      expect(electron.listeners.get('browser-window-created')).toHaveLength(1)
      // Nothing is opened before there is a window.
      expect(sharedRegistry().list()).toEqual([])
      for (const listener of electron.listeners.get('browser-window-created') ?? []) listener()
      await vi.waitFor(() => expect(sharedRegistry().list()).toMatchObject([{ cwd: repo }]))
      expect(orchestratorOf(PROJECT)).toHaveLength(1)
      await vi.waitFor(() => expect(electron.sent.some(({ channel }) => channel === `${IPC_CHANNEL_PREFIX}agent.event`)).toBe(true))
      const views = electron.sent.filter(({ channel }) => channel === `${IPC_CHANNEL_PREFIX}orchestrator.changed`)
      expect(views.at(-1)?.payload).toMatchObject({ projectId: PROJECT, nodeId: orchestratorOf(PROJECT)[0]?.id })

      projectStore().select('other-0000000e')
      await vi.waitFor(() => expect(sharedRegistry().list().map((session) => session.cwd)).toEqual([repo, other]))
      expect(orchestratorOf('other-0000000e')).toHaveLength(1)
      expect(sharedOrchestrators().view(orchestratorOf('other-0000000e')[0]?.id ?? '')).toMatchObject({ projectId: 'other-0000000e' })
      // A pick goes to the Project's own data folder, under the Node id.
      const otherSession = sharedRegistry().list().find((session) => session.cwd === other)
      await sharedRegistry().get(otherSession?.sessionId ?? '').configure({ permissionMode: 'plan' })
      expect(JSON.parse(readFileSync(join(scratch, 'data', 'other-0000000e', SESSION_SETTINGS_FILE), 'utf8'))).toStrictEqual({
        nodes: { [orchestratorOf('other-0000000e')[0]?.id ?? '']: { ...DEFAULT_SETTINGS, permissionMode: 'plan' } },
      })
      expect(orchestratorOf('other-0000000e')[0]?.data).not.toHaveProperty('settings')

      // Both Sessions, taken before the removal closes the first: a close returns while the start of
      // its process is still under way, and that start logs on after the close. Unawaited, it logged
      // after the file's last test, and vitest failed the CI job with EnvironmentTeardownError.
      const sessions = sharedRegistry()
        .list()
        .map((session) => sharedRegistry().get(session.sessionId))
      projectStore().remove(PROJECT)
      expect(sharedRegistry().list().map((session) => session.cwd)).toEqual([other])
      sharedRegistry().closeAll()
      await Promise.all(sessions.map((session) => session.exited()))
      layoutStore().flushAll()
      // ADR 0005: the Projects' repositories and the Claude home stay as they were.
      expect(readdirSync(repo)).toEqual([])
      expect(readdirSync(other)).toEqual([])
      expect(listing(home)).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
