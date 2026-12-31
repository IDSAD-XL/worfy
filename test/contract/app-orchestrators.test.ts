// The app's wiring of the Orchestrators (src/main/agent/app-orchestrators.ts, worfy-multi-vendor ticket
// 37): the Vendor is the `defaultVendor` of the Project's settings.json in worfy's data folder, the
// transcript of a saved Claude Code session is read from the Claude home, a Codex thread's is not, and
// Autopilot's refusal comes from the Vendor's real driver: its capabilities and, for Codex, its check of
// the Harness hooks (ticket 39). Only the Session registry stands in
// (its Sessions on the fakes: Claude Code's fake agent, the fake Codex app-server under scriptNode()),
// so no Codex process starts through the app's own options (MCP servers, gh). An unattended start asks the
// app's Autopilot for the Epic of the Project's run (waveEpic, worfy-continuity ticket 12).
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, STATIC_CLAUDE_PARTS, type QueryRequest } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { projectDirName } from '../../src/main/claude-home/registry'
import { CODEX_HOOKS_REFUSAL } from '../../src/main/vendors/codex/harness-hooks'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import { CODEX_CAPABILITIES } from '../../src/main/vendors/codex/capabilities'
import { codexSessions } from '../../src/main/vendors/codex/session'
import type { OpenRequestEvent } from '../../src/shared/agent/events'
import type { PipelineSnapshot, PipelineTicket } from '../../src/shared/ipc/pipeline'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree, saveLayoutNow } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

// The Harness copy of this build is harness/ itself: the Claude driver's check of its hooks reads it on the fake
// agent (worfy-harness-guarantees ticket 07, fakeHooksListingStarter), so no Claude Code starts.
vi.mock('../../src/main/harness/bundled', () => ({ bundledHarnessDir: () => join(import.meta.dirname, '..', '..', 'harness'), bundledHarnessVersion: () => undefined }))

/** The registry the app's Orchestrators run their Sessions in, made by each test. */
const stand = vi.hoisted(() => ({ registry: null as unknown }))
vi.mock('../../src/main/agent/app-registry', async (original) => ({ ...(await original<object>()), sharedRegistry: () => stand.registry }))

/**
 * The app's Stages (ipc/pipeline.ts, stageHub) as the status block reads them (worfy-adaptive-rules ticket 15): the
 * snapshot a window's computation holds now, and the listeners told when it changes.
 */
const stages = vi.hoisted(() => ({ snapshot: null as unknown, roots: [] as string[], listeners: [] as (() => void)[] }))
vi.mock('../../src/main/ipc/pipeline', () => ({
  stageHub: {
    current: (root: string) => (stages.roots.push(root), stages.snapshot),
    onChange: (listener: () => void) => {
      stages.listeners.push(listener)
      return () => undefined
    },
  },
}))

const REPO = join(import.meta.dirname, '..', '..')
const RUNTIME: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
const PROJECT = 'demo-00000037'
const CLAUDE_SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

let scratch: string
let repo: string
let data: string
let log: string
const children: ChildProcess[] = []
/** What each start of a Claude Code Session asked the fake agent for, in order. */
let requests: QueryRequest[] = []

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-app-orchestrators-')))
  repo = join(scratch, 'repo')
  data = join(scratch, 'data')
  log = join(scratch, 'codex.log')
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  // A Claude Code transcript of the session the Node saved: its last answer names the model.
  const home = join(scratch, 'claude-home')
  const dir = join(home, 'projects', projectDirName(repo))
  mkdirSync(dir, { recursive: true })
  const lines = [
    { type: 'user', cwd: repo, sessionId: CLAUDE_SESSION, isSidechain: false, message: { role: 'user', content: 'hello' } },
    { type: 'assistant', cwd: repo, sessionId: CLAUDE_SESSION, isSidechain: false, message: { model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: 'Hello.' }] } },
  ]
  writeFileSync(join(dir, `${CLAUDE_SESSION}.jsonl`), lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', home)
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  // The Claude driver's check of the Harness hooks (ticket 07) on the fake agent: harness/'s hooks.json, no Claude Code.
  vi.stubEnv('WORFY_AGENT', 'fake')
  const codex = codexSessions(() =>
    Promise.resolve({
      runtime: RUNTIME,
      appPath: REPO,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: 'turn', WORFY_CODEX_LOG: log },
      spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), [...args], options)
        children.push(child)
        return child
      },
      log: () => undefined,
    }),
  )
  requests = []
  stages.snapshot = null
  stages.roots = []
  stages.listeners = []
  const fake =fakeQueryFactory({ scriptsDir: join(REPO, 'test', 'fixtures', 'agent-scripts'), script: 'orchestrator' })
  const claude = claudeSessions((request) => (requests.push(request), fake(request)), { model: () => null, effort: () => null })
  stand.registry = new SessionRegistry({ sessionsOf: (vendor) => (vendor === 'codex' ? codex : claude), partsOf: () => STATIC_CLAUDE_PARTS })
})

afterEach(async () => {
  ;(stand.registry as SessionRegistry).closeAll()
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGKILL')
    await exited
  }
  await saveLayoutNow()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/**
 * How long a test waits for the fake Codex app-server to answer: the contract test's own limit, so the
 * wait gives up only with the test. vi.waitFor's default is 1 s, outside the run's multiplier, and the
 * fake app-server is a new node process: under the load of a full run it started later than that.
 */
const UNTIL_CODEX = { timeout: ms(15_000), interval: 20 }

/** The Project's settings.json as worfy writes it, with `defaultVendor` when given. */
function writeSettings(defaultVendor?: string): void {
  writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES, ...(defaultVendor === undefined ? {} : { defaultVendor }) }))
}

const threadStarts = (): number => {
  try {
    return readFileSync(log, 'utf8').split('\n').filter((line) => line.includes('"method":"thread/start"')).length
  } catch {
    return 0
  }
}

describe("the app's Orchestrators run on the Project's defaultVendor (worfy-multi-vendor ticket 37)", () => {
  it("reads the Claude Code transcript of the saved session, then moves to Codex at New Orchestrator Session once settings.json names it; Autopilot's refusal is Codex's own", async () => {
    vi.resetModules()
    const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    const { layoutStore } = await import('../../src/main/layout/store')
    layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, locked: true, data: { sessionId: CLAUDE_SESSION, costUsd: 1 } } })
    writeSettings()

    // No defaultVendor: Claude Code, resuming the saved session with what its transcript tells. Its driver checks
    // that the Harness's hooks run (ticket 07): those of harness/ do.
    const onClaude = await sharedOrchestrators().open(PROJECT)
    expect(onClaude).toMatchObject({ vendor: 'claude', model: 'claude-sonnet-5', costUsd: 1 })
    await expect(sharedOrchestrators().unattendedRefusal(PROJECT)).resolves.toBeNull()
    expect(threadStarts()).toBe(0)

    // "Default vendor: Codex" applies at the next start of the Orchestrator.
    writeSettings('codex')
    const onCodex = await sharedOrchestrators().newConversation(PROJECT)
    expect(onCodex).toMatchObject({ vendor: 'codex', model: null })
    await vi.waitFor(() => expect(threadStarts()).toBe(1), UNTIL_CODEX)
    // Codex has the Harness (ticket 39), and its driver asks whether the hooks are approved: no app-server
    // starts through the app's own options here, so that is unknown, and unknown refuses.
    expect(CODEX_CAPABILITIES.harness).toBe(true)
    await expect(sharedOrchestrators().unattendedRefusal(PROJECT)).resolves.toBe(CODEX_HOOKS_REFUSAL)
  })

  it('opens on Codex when settings.json names it, without reading a transcript for the Codex thread', async () => {
    vi.resetModules()
    const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    const { layoutStore } = await import('../../src/main/layout/store')
    layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, locked: true, data: { sessionId: 'thr_fake_1', costUsd: 0, vendor: 'codex' } } })
    writeSettings('codex')
    // The saved thread is resumed. Claude Code's reader would find no transcript for it, and the
    // Orchestrator would forget the thread and send thread/start instead.
    const view = await sharedOrchestrators().open(PROJECT)
    expect(view).toMatchObject({ vendor: 'codex', model: null })
    // No transcript read: the block is the one the app builds (worfy-adaptive-rules ticket 15), from no facts yet.
    expect(view.statusBlock).toBe(['— Stage: no epic in play', '— Now: starting', '— Waiting: nothing'].join('\n'))
    await vi.waitFor(() => expect(readFileSync(log, 'utf8')).toContain('"method":"thread/resume"'), UNTIL_CODEX)
    expect(threadStarts()).toBe(0)
  })
})

describe("the app's Orchestrators take the Epic of a run from the app's Autopilot (worfy-continuity ticket 12)", () => {
  it("an unattended start gets the Epic the Autopilot's run is on; the attended start before it gets none", async () => {
    vi.resetModules()
    const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    const { layoutStore } = await import('../../src/main/layout/store')
    const { sharedAutopilot } = await import('../../src/main/ipc/autopilot')
    vi.spyOn(sharedAutopilot(), 'runningEpic').mockImplementation((projectId) => (projectId === PROJECT ? 'ep' : null))
    writeSettings()
    const state = (): string | undefined => {
      const node = layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === 'orchestrator')
      return node === undefined ? undefined : sharedOrchestrators().view(node.id)?.state
    }

    await sharedOrchestrators().open(PROJECT)
    await vi.waitFor(() => expect(state()).toBe('idle'))
    await sharedOrchestrators().setUnattended(PROJECT, true)
    await vi.waitFor(() => expect(requests).toHaveLength(2))

    expect(requests.map((request) => [request.unattended, request.epic])).toEqual([
      [false, undefined],
      [true, 'ep'],
    ])
  })
})

/** A Ticket of Epic `ep` on the Stage `kind` of the default Pipeline, as the Stages give it. */
function staged(num: number, kind: PipelineTicket['kind'], extra: Partial<PipelineTicket> = {}): PipelineTicket {
  return { epic: 'ep', num, stage: kind, index: 0, kind, passed: [], skipped: [], blocked: null, rework: false, sub: null, waits: kind === 'done' ? null : 'agent', enteredAt: null, ...extra }
}

/** The Stages of the Project's Tickets: `tickets` on a Pipeline whose Stages have their board titles. */
function snapshotOf(tickets: PipelineTicket[]): PipelineSnapshot {
  const column = (kind: PipelineTicket['kind'], title: string) => ({ kind, id: kind, title })
  return { root: '/repo', pipeline: [column('queued', 'Queued'), column('implementing', 'Implementing'), column('ci', 'CI'), column('done', 'Done')], tickets, error: null }
}

/** A Ticket of Epic `ep` as the workflow model gives it: open, no blockers, its own file. */
function modelTicket(num: number, over: Partial<Ticket> = {}): Ticket {
  return {
    epic: 'ep',
    num,
    slug: `t${String(num)}`,
    title: `Ticket ${String(num)}`,
    statusRaw: 'open',
    state: 'open',
    blockedRaw: '—',
    blockedNums: [],
    blockedParsed: true,
    files: [`src/t${String(num)}.ts`],
    filesListed: true,
    fromBranch: null,
    ...over,
  }
}

/** A Ticket blocked by `nums`. */
const blockedBy = (...nums: number[]): Partial<Ticket> => ({ blockedNums: nums, blockedRaw: nums.join(', ') })

/** The app's workflow hub (ipc/workflow.ts) answers `tickets()` as the model of every Project. */
async function workflowModel(tickets: () => Ticket[]): Promise<{ reads: () => number }> {
  const { workflowHub } = await import('../../src/main/ipc/workflow')
  const spy = vi.spyOn(workflowHub, 'model').mockImplementation((root): Promise<WorkflowModel> => Promise.resolve({ root, epics: [], tickets: tickets(), error: null, branchErrors: [] }))
  return { reads: () => spy.mock.calls.length }
}

/** Tells the status block's listeners that the Stages changed, as the app's StageHub does. */
const stagesChanged = (): void => {
  for (const listener of stages.listeners) listener()
}

describe("the app builds the Orchestrator's status block from the Project's facts (worfy-adaptive-rules ticket 15)", () => {
  it("names the Wave's Epic with the Stages of its Tickets, the first ready Ticket as Next, Waiting the open question before the Ticket that waits for the owner, and follows a Stage that moves without an answer of the model", async () => {
    vi.resetModules()
    const { sharedOrchestrators, startOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    const { sharedAutopilot } = await import('../../src/main/ipc/autopilot')
    // The workflow model: 04 is ready (its blocker 01 is done), 05 waits for 02, which is at work.
    let tickets = [
      modelTicket(1, { state: 'done' }),
      modelTicket(2, { state: 'work' }),
      modelTicket(3, { state: 'blocked', waits: 'owner' }),
      modelTicket(4, { title: 'Cache cleanup', ...blockedBy(1) }),
      modelTicket(5, { title: 'Report', ...blockedBy(2) }),
    ]
    await workflowModel(() => tickets)
    vi.spyOn(sharedAutopilot(), 'runningEpic').mockImplementation((projectId) => (projectId === PROJECT ? 'ep' : null))
    // The Orchestrator's Session asks a question in its first turn (AskUserQuestion on the fake agent).
    const fake = fakeQueryFactory({ scriptsDir: join(REPO, 'test', 'fixtures', 'agent-scripts'), script: 'question' })
    const claude = claudeSessions((request) => fake(request), { model: () => null, effort: () => null })
    ;(stand.registry as SessionRegistry).closeAll()
    stand.registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
    writeSettings()
    // Ticket 03 is blocked, its Waits: names the owner; 02 is at work; 01 done; 04 and 05 still queued.
    stages.snapshot = snapshotOf([
      staged(1, 'done'),
      staged(2, 'implementing'),
      staged(3, 'implementing', { blocked: { reason: 'which cache?' }, waits: 'owner' }),
      staged(4, 'queued'),
      staged(5, 'queued'),
    ])
    startOrchestrators()
    await vi.waitFor(() => expect(stages.listeners).toHaveLength(1))

    const { nodeId } = await sharedOrchestrators().open(PROJECT)
    const block = (): string => sharedOrchestrators().view(nodeId)?.statusBlock ?? ''
    await vi.waitFor(() => expect(sharedOrchestrators().view(nodeId)?.state).toBe('idle'))
    // The facts are read for the Project's own repository.
    expect(stages.roots).toContain(repo)
    expect(block()).toContain('— Stage: ep 1/5 · 02 Implementing, 03 Implementing (blocked)')
    expect(block()).toContain('— Waiting: owner: Ticket 03')
    // The workflow model is read after the Stages change, as their first computation tells.
    stagesChanged()
    await vi.waitFor(() => expect(block()).toContain('— Next: ticket 04: Cache cleanup'))

    const session = sharedOrchestrators().liveSession(PROJECT)
    if (session === null) throw new Error('the Orchestrator has no live Session')
    session.send('go on')
    await vi.waitFor(() => expect(block()).toContain('— Waiting: question: Which database should the cache use?'))
    expect(block()).toContain('— Stage: ep 1/5 · 02 Implementing, 03 Implementing (blocked)')
    expect(block()).toContain('— Next: ticket 04: Cache cleanup')

    // The question declined: Waiting goes back to the Ticket that waits for the owner.
    const [open] = session.openRequests()
    if (open === undefined) throw new Error('no open question')
    session.answerQuestion(open.requestId, null)
    await vi.waitFor(() => expect(block()).toContain('— Waiting: owner: Ticket 03'))
    await vi.waitFor(() => expect(sharedOrchestrators().view(nodeId)?.state).toBe('idle'))

    // A Stage moves while the Session says nothing: the block follows the Stages at once, and the next Ticket once the
    // workflow model is read again (04 taken, 05's blocker 02 done).
    const before = sharedOrchestrators().view(nodeId)?.version ?? 0
    stages.snapshot = snapshotOf([staged(1, 'done'), staged(2, 'done'), staged(3, 'done'), staged(4, 'implementing'), staged(5, 'queued')])
    tickets = [
      modelTicket(1, { state: 'done' }),
      modelTicket(2, { state: 'done' }),
      modelTicket(3, { state: 'done' }),
      modelTicket(4, { state: 'work', title: 'Cache cleanup', ...blockedBy(1) }),
      modelTicket(5, { title: 'Report', ...blockedBy(2) }),
    ]
    stagesChanged()
    expect(block()).toContain('— Stage: ep 3/5 · 04 Implementing')
    expect(block()).toContain('— Waiting: nothing')
    expect(sharedOrchestrators().view(nodeId)?.version).toBeGreaterThan(before)
    await vi.waitFor(() => expect(block()).toContain('— Next: ticket 05: Report'))
  })

  it('names the oldest of two open requests in Waiting, and the other once the first is answered', async () => {
    vi.resetModules()
    const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    // A permission request opens first through the driver's canUseTool (as Claude Code asks for a tool), then the fake
    // agent asks its question in the turn and waits for the answer.
    const fake = fakeQueryFactory({ scriptsDir: join(REPO, 'test', 'fixtures', 'agent-scripts'), script: 'question' })
    const asked: QueryRequest[] = []
    const claude = claudeSessions((request) => (asked.push(request), fake(request)), { model: () => null, effort: () => null })
    ;(stand.registry as SessionRegistry).closeAll()
    stand.registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
    writeSettings()
    const { nodeId } = await sharedOrchestrators().open(PROJECT)
    const block = (): string => sharedOrchestrators().view(nodeId)?.statusBlock ?? ''
    await vi.waitFor(() => expect(sharedOrchestrators().view(nodeId)?.state).toBe('idle'))
    const session = sharedOrchestrators().liveSession(PROJECT)
    const request = asked[0]
    if (session === null || request === undefined) throw new Error('the Orchestrator has no live Session')
    void request.canUseTool('Bash', { command: 'ls build' }, { signal: new AbortController().signal, toolUseID: 'toolu_first', suggestions: [] })
    await vi.waitFor(() => expect(session.openRequests()).toHaveLength(1))
    session.send('go on')
    await vi.waitFor(() => expect(session.openRequests()).toHaveLength(2))
    // The oldest is named while the question waits behind it.
    await vi.waitFor(() => expect(block()).toContain('— Waiting: permission: Bash: ls build'))

    // The permission answered: the question still holds the Session in needs_permission, no state event comes, and
    // Waiting names the question.
    const permission = session.openRequests().find((open) => open.type === 'permission_request')
    if (permission?.type !== 'permission_request') throw new Error('no open permission request')
    const option = permission.options[0]
    if (option === undefined) throw new Error('the permission request has no option')
    session.answerPermission(permission.requestId, option.id)
    await vi.waitFor(() => expect(block()).toContain('— Waiting: question: Which database should the cache use?'))
    expect(sharedOrchestrators().view(nodeId)?.state).toBe('needs_permission')
  })

  it('names no Epic while no run holds the Orchestrator and the Tickets in play belong to two Epics, and no Next while none of its Tickets is ready', async () => {
    vi.resetModules()
    const { sharedOrchestrators, startOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    // 03 of `ep` waits for 02 at work; the ready Ticket 06 is of another Epic.
    const model = await workflowModel(() => [modelTicket(2, { state: 'work' }), modelTicket(3, blockedBy(2)), { ...modelTicket(6), epic: 'other' }])
    writeSettings()
    stages.snapshot = snapshotOf([staged(2, 'implementing'), { ...staged(5, 'ci'), epic: 'other' }])
    startOrchestrators()
    await vi.waitFor(() => expect(stages.listeners).toHaveLength(1))
    const { nodeId } = await sharedOrchestrators().open(PROJECT)
    await vi.waitFor(() => expect(sharedOrchestrators().view(nodeId)?.state).toBe('idle'))
    expect(sharedOrchestrators().view(nodeId)?.statusBlock).toContain('— Stage: no epic in play')

    // One Epic in play: that Epic.
    stages.snapshot = snapshotOf([staged(2, 'implementing'), staged(3, 'queued'), { ...staged(5, 'done'), epic: 'other' }])
    stagesChanged()
    expect(sharedOrchestrators().view(nodeId)?.statusBlock).toContain('— Stage: ep 0/2 · 02 Implementing')
    // Once the workflow model is read and the block built again: still no Next.
    await vi.waitFor(() => expect(model.reads()).toBeGreaterThan(0))
    await new Promise((done) => setImmediate(done))
    expect(sharedOrchestrators().view(nodeId)?.statusBlock).not.toContain('— Next:')
  })

  it("takes as Next the lowest of the Epic's ready Tickets, never a ready Ticket of another Epic", async () => {
    const { projectStatusFacts } = await import('../../src/main/agent/app-orchestrators')
    // 03 and 05 of `ep` are ready; 04 waits for 03, 02 is done; 01 of another Epic is ready with a lower number.
    const tickets = [
      { ...modelTicket(1, { title: 'Elsewhere' }), epic: 'other' },
      modelTicket(2, { state: 'done' }),
      modelTicket(3, { title: 'Parser' }),
      modelTicket(4, { title: 'Cache cleanup', ...blockedBy(3) }),
      modelTicket(5, { title: 'Report' }),
    ]
    const facts = projectStatusFacts({ snapshot: snapshotOf([staged(2, 'done'), staged(3, 'queued'), staged(4, 'queued'), staged(5, 'queued')]), waveEpic: 'ep', requests: [], tickets })
    expect(facts.next).toBe('ticket 03: Parser')
  })

  // worfy-polish ticket 295: the words of the request's card and of its Ask.
  it('words an open request of Codex by what it asks for: input to a running command, network access, a command', async () => {
    const { projectStatusFacts } = await import('../../src/main/agent/app-orchestrators')
    const asked = (input: unknown): string | undefined => {
      const request = { type: 'permission_request', requestId: 'r1', subject: 's', toolName: 'commandExecution', toolUseId: null, input, title: 'Codex wants to run a command', description: null, blockedPath: null, suggestions: [], options: [{ id: 'accept', label: 'Accept', kind: 'allow' }] } as OpenRequestEvent
      return projectStatusFacts({ snapshot: null, waveEpic: null, requests: [request], tickets: null }).ask?.((text) => text.replaceAll('demo', '‹WORD_1›'))
    }
    expect(asked({ command: 'demo', cwd: null, stdin: true })).toBe('permission: Input to a running command: ‹WORD_1›')
    expect(asked({ command: null, cwd: null, network: { host: 'one\u202E.demo', protocol: 'https' } })).toBe('permission: Network access to one\\u202E.‹WORD_1› (https)')
    expect(asked({ command: 'ls demo', cwd: null })).toBe('permission: commandExecution: ls ‹WORD_1›')
    expect(asked({ command: null, cwd: null })).toBe('permission: Codex wants to run a command')
  })
})
