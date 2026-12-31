// The app's wiring of the pause of a Project for the continuation after a restart (continueAfterRestart of
// src/main/agent/app-orchestrators.ts, worfy-polish ticket 183): the pause is pause.json of the Project's data folder,
// the lift comes through the Project store, an Orchestrator a person worked in meanwhile gets no message and its queue
// back, and the held record stays in live-sessions.json. The Session registry and its watcher stand in, on the fake
// agent, which registers its processes in the Claude home as Claude Code does; the rest is the app's own, over a data
// folder and a Claude home of the test.
import { execFileSync, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as AppRegistry from '../../src/main/agent/app-registry'
import type * as ScriptEnvModule from '../../src/main/harness/script-env'
import type * as WaveBoundaryModule from '../../src/main/update/wave-boundary'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { FakeReleases } from '../../src/main/agent/fake-releases'
import type { LiveSessions } from '../../src/main/agent/live-sessions'
import { Session, SessionRegistry, STATIC_CLAUDE_PARTS, type QueryRequest } from '../../src/main/agent/session'
import type { SendOptions } from '../../src/main/agent/session/run'
import { projectDirName } from '../../src/main/claude-home/registry'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { codexSessions } from '../../src/main/vendors/codex/session'
import { LIVE_SESSIONS_FILE, LIVE_SESSIONS_VERSION, type LiveSession } from '../../src/shared/agent/live-sessions'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree, saveLayoutNow } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { ghWorld } from './gh-world'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

/** The registry the app's Sessions run in, and its watcher of live Sessions, made by each test. */
const stand = vi.hoisted(() => ({ registry: null as unknown, live: null as unknown, liveSessionsOf: null as unknown, brief: null as ((...asked: Parameters<typeof WaveBoundaryModule.waveBriefOf>) => Promise<string | null>) | null, scriptEnv: {} as Record<string, string> }))
/** The wave-brief of the Harness, which takes up to a minute: the test's own, when it gives one. */
vi.mock('../../src/main/update/wave-boundary', async (original) => {
  const real = await original<typeof WaveBoundaryModule>()
  return { ...real, waveBriefOf: (...asked: Parameters<typeof real.waveBriefOf>) => stand.brief?.(...asked) ?? real.waveBriefOf(...asked) }
})
/** The environment of the Harness scripts, with what a test adds to it. */
vi.mock('../../src/main/harness/script-env', async (original) => {
  const real = await original<typeof ScriptEnvModule>()
  // With the node of the tests on its PATH: the login shell of a CI runner has none.
  const harnessScriptEnv = async (...asked: Parameters<typeof real.harnessScriptEnv>): Promise<ScriptEnvModule.HarnessScriptEnv> => {
    const env = await real.harnessScriptEnv(...asked)
    const path = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH'
    return { ...env, [path]: `${dirname(scriptNode())}${delimiter}${env[path] ?? ''}`, ...stand.scriptEnv }
  }
  return { ...real, harnessScriptEnv }
})
vi.mock('../../src/main/agent/app-registry', async (original) => {
  const real = await original<typeof AppRegistry>()
  stand.liveSessionsOf = real.liveSessionsOf
  return { ...real, sharedRegistry: () => stand.registry, tellLiveSessions: (tell: (live: LiveSessions) => void) => void (stand.live !== null && tell(stand.live as LiveSessions)) }
})

/** The wait for the fake agent: the test's own limit, so a loaded machine does not end it sooner (vi.waitFor's default is 1 s). */
const UNTIL = { timeout: ms(15_000), interval: 20 }

const PROJECT = 'demo-00000183'
const CLAUDE_SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa183'
/** The session cut off on each Vendor; Codex's is the thread of its script. */
const SESSION_OF = { claude: CLAUDE_SESSION, codex: 'thr_fake_1' } as const
type Agent = keyof typeof SESSION_OF
const FIXTURES = join(import.meta.dirname, '..', 'fixtures')

let scratch: string
let data: string
let home: string
let registry: SessionRegistry
/** What each start of a Session asked the fake agent for, in order. */
let requests: QueryRequest[] = []
/** The pids of the processes of the Sessions of this worfy: the fake agent registers itself with the test's own. */
let pids: number[]
const children: ChildProcess[] = []
/** What the end of a turn waits for, on both Vendors: nothing, unless a test holds it (longTurn). */
let turnEnds: Promise<void>
/** The turn that runs, and those after it, go on until the function it gives is called. */
const longTurn = (): (() => void) => {
  let end = (): void => undefined
  turnEnds = new Promise((done, fail) => {
    end = done
    agentDies = () => {
      turnEnds = Promise.resolve()
      fail(new Error('the agent died'))
    }
  })
  turnEnds.catch(() => undefined)
  return end
}
/** The agent dies in the turn that waits for its end (longTurn); the next process ends its turns by itself. */
let agentDies: () => void
class TurnReleases extends FakeReleases {
  override wait(_name: string, cancel: { onCancel(stop: () => void): void }): Promise<void> {
    return Promise.race([turnEnds, new Promise<void>((done) => cancel.onCancel(done))])
  }
}
/** The output of the fake Codex, the end of a turn when `turnEnds` lets it. */
function heldTurns(child: ChildProcess): PassThrough {
  const held = new PassThrough()
  const lines = createInterface({ input: child.stdout! })
  void (async () => {
    for await (const line of lines) {
      if (line.includes('"turn/completed"')) await turnEnds
      held.write(`${line}\n`)
    }
    held.end()
  })().catch(() => child.kill('SIGKILL'))
  return held
}
/** The agent of each Vendor, on its fake, for a registry; the one of beforeEach runs every Session on Claude's. */
let agents: ConstructorParameters<typeof SessionRegistry>[0]

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-app-orchestrators-pause-')))
  const repo = join(scratch, 'repo')
  data = join(scratch, 'data')
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES }))
  home = join(scratch, 'claude-home')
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
  vi.stubEnv('WORFY_AGENT', 'fake')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  requests = []
  pids = [process.pid]
  vi.spyOn(Session.prototype, 'pids').mockImplementation(() => pids)
  turnEnds = Promise.resolve()
  // Turns that end by themselves, unless a test holds their end.
  const scripts = join(scratch, 'agent-scripts')
  mkdirSync(scripts)
  const claudeTurn = readFileSync(join(import.meta.dirname, '..', 'fixtures', 'agent-scripts', 'turn.jsonl'), 'utf8').replace('{"type": "result"', '{"fake": "wait_release", "name": "turn"}\n{"type": "result"')
  writeFileSync(join(scripts, 'turns.jsonl'), claudeTurn.repeat(4))
  const fake = fakeQueryFactory({ scriptsDir: scripts, script: 'turns', registryHome: home, releases: new TurnReleases() })
  const claude = claudeSessions((request) => (requests.push(request), fake(request)), { model: () => null, effort: () => null })
  // The thread resumed, with four turns too.
  const [initialize, initialized, resume, ...twoTurns] = readFileSync(join(FIXTURES, 'codex-scripts', 'masking-resume.jsonl'), 'utf8').trimEnd().split('\n')
  const turn = twoTurns.slice(0, twoTurns.length / 2).join('\n')
  writeFileSync(join(scripts, 'codex.jsonl'), [initialize, initialized, resume, ...[1, 2, 3, 4].map((n) => turn.replaceAll('turn_1', `turn_${n}`).replaceAll('msg_1', `msg_${n}`)), ''].join('\n'))
  const codex = codexSessions(() =>
    Promise.resolve({
      runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
      appPath: join(import.meta.dirname, '..', '..'),
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPTS: scripts, WORFY_CODEX_SCRIPT: 'codex' },
      spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), args, options)
        children.push(child)
        return Object.defineProperty(child, 'stdout', { value: heldTurns(child) })
      },
      log: () => undefined,
    }),
  )
  agents = { sessionsOf: (vendor) => (vendor === 'claude' ? claude : codex), partsOf: () => STATIC_CLAUDE_PARTS }
  registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
  stand.registry = registry
  stand.brief = null
  stand.scriptEnv = {}
})

afterEach(async () => {
  // In the app's order at a quit, and the write under way to its end: it asks for the folder as it writes, and a late
  // one emptied the file of the test after this one, whose record was then never found.
  const live = stand.live as LiveSessions | null
  stand.live = null
  live?.stop()
  registry.closeAll()
  await live?.settled()
  // A child writes its log and holds the folder until it is gone.
  for (const child of children.splice(0)) {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  await saveLayoutNow()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

const NEXT: LiveSession['queue'] = { items: [{ text: 'then the docs', files: [], images: [] }], held: false }
const CUT = /^worfy restarted at/u
const CONTINUE = expect.stringMatching(CUT)

/** The Orchestrator cut off in a turn a minute ago, its Project paused or not, and the continuation of this start run; `prompts` are its messages. */
async function startAfterRestart(paused: boolean, options: { queue?: LiveSession['queue']; kind?: LiveSession['kind']; state?: LiveSession['state']; vendor?: Agent; beforeRun?: () => void | Promise<void> } = {}) {
  // As worfy at its quit. afterEach reaches the store of the last start alone: a change this one still held was written
  // after the folder was gone, and made it again.
  await saveLayoutNow()
  vi.resetModules()
  const { continueAfterRestart, sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
  const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
  const { layoutStore } = await import('../../src/main/layout/store')
  const { projectStore } = await import('../../src/main/projects/store')
  const folder = data
  const live = (stand.liveSessionsOf as typeof AppRegistry.liveSessionsOf)(registry, (projectId) => join(folder, projectId))
  stand.live = live
  const kind = options.kind ?? 'orchestrator'
  const vendor = options.vendor ?? 'claude'
  if (vendor === 'codex') {
    // Its history is read through an app-server of its own, which is not this test's.
    const { vendorDriver } = await import('../../src/main/vendors/registry')
    Object.assign(vendorDriver('codex'), { history: { read: () => Promise.resolve([]) } })
  }
  const node =
    kind === 'orchestrator'
      ? { kind, x: 40, y: 40, w: 360, h: 200, locked: true, data: { sessionId: SESSION_OF[vendor], costUsd: 1, ...(vendor === 'claude' ? {} : { vendor }) } }
      : { kind: 'session', x: 40, y: 40, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', sessionId: CLAUDE_SESSION } }
  // A second start of one test has it already.
  if (!layoutStore().get(PROJECT).layout.nodes.some((each) => each.kind === node.kind)) layoutStore().apply(PROJECT, { op: 'create', node })
  const nodeId = layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === node.kind)!.id
  const record: LiveSession = {
    nodeId,
    kind,
    vendor,
    vendorSessionId: SESSION_OF[vendor],
    state: options.state ?? 'busy',
    queue: options.queue ?? { items: [], held: false },
    runId: null,
    lastEventAt: Date.now() - 60_000,
    continuedAt: [],
  }
  const file = join(data, PROJECT, LIVE_SESSIONS_FILE)
  writeFileSync(file, JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [record] }))
  const prompts: string[] = []
  registry.observe((_sessionId, event) => {
    if (event.type === 'prompt') prompts.push(event.text)
  })
  if (paused !== projectStore().paused(PROJECT)) projectStore().setPaused(PROJECT, paused)
  // Before a part of the app is used: the first use loads this module by itself (app-orchestrators.ts, sharedOrchestrators).
  const autopilot = await import('../../src/main/ipc/autopilot')
  await options.beforeRun?.()
  await autopilot.continueCutOffRuns()
  await continueAfterRestart()
  const orchestrator = () => sharedOrchestrators().liveSession(PROJECT)
  const idle = () => vi.waitFor(() => expect(orchestrator()?.state).toBe('idle'), UNTIL)
  const open = async () => {
    await sharedOrchestrators().open(PROJECT)
    await idle()
    return orchestrator()!
  }
  /** A person's message, or one of worfy's own, its turn to the end. */
  const work = async (text: string, options: SendOptions = {}): Promise<void> => {
    orchestrator()!.send(text, [], options)
    await vi.waitFor(() => expect(prompts).toContain(text), UNTIL)
    await idle()
  }
  const kept = async (): Promise<LiveSession[]> => {
    await live.settled()
    return (JSON.parse(readFileSync(file, 'utf8')) as { sessions: LiveSession[] }).sessions
  }
  /** What the continuation reported of the Node, in order. */
  const reports = (): string[] => vi.mocked(console.warn).mock.calls.flatMap(([line]) => (typeof line === 'string' && line.startsWith(`[continuity] ${PROJECT} `) ? [line.slice(line.indexOf('): ') + 3)] : []))
  const reported = (line: string) => vi.waitFor(() => expect(reports()).toContain(line), UNTIL)
  const setPaused = (value: boolean): unknown => projectStore().setPaused(PROJECT, value)
  return { prompts, nodeId, record, orchestrator, orchestrators: sharedOrchestrators(), nodes: sharedNodeSessions(), open, idle, work, kept, reports, reported, setPaused, autopilot: autopilot.sharedAutopilot() }
}

const HELD = 'interrupted: the Project is paused'
const REPLACED = 'interrupted: the Orchestrator runs another session now'
const SKIPPED = 'skipped: it has worked since, started by hand'
const TOOK = 'an Autopilot run took the Orchestrator over; what the restart cut off is not continued'
const QUEUE_WAITS = 'an Autopilot run owns the Orchestrator; its queue of before the restart waits'
const QUEUE_BACK = 'skipped: its queue of before the restart is back, held'
const CUT_OFF = 'interrupted: an Autopilot run a restart cut off waits for Resume or Discard'

describe('the continuation after a restart in a paused Project (worfy-polish ticket 183)', () => {
  it('not paused, the Orchestrator goes on at once, as before', async () => {
    const h = await startAfterRestart(false)
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE]), UNTIL)
    expect(requests).toHaveLength(1)
  })

  for (const installed of [true, false]) {
    it(`the restart was one into an Update that ${installed ? 'runs now: the message says so' : 'did not take effect: no message says worfy was updated'} (worfy-polish ticket 447)`, async () => {
      const [built, before] = ['b'.repeat(40), 'a'.repeat(40)]
      const copy = join(scratch, 'worfy-stable')
      vi.stubEnv('WORFY_UPDATE_STABLE', copy)
      writeFileSync(`${copy}.json`, JSON.stringify({ commit: installed ? built : before }))
      mkdirSync(join(data, 'update'))
      writeFileSync(join(data, 'update', 'restart.json'), JSON.stringify({ action: 'install', version: '0.6.0+bbbbbbb', sha: built, from: { sha: before, version: '0.5.0+aaaaaaa' }, harness: true, cause: 'update', at: new Date(Date.now() - 30_000).toISOString() }))
      const h = await startAfterRestart(false)
      await vi.waitFor(() => expect(h.prompts).toEqual([expect.stringMatching(installed ? /^worfy was updated and restarted at/u : CUT)]), UNTIL)
    })
  }

  it('a push without a result in the turn cut off, and a person wrote before the record is reached: no word of that turn, the queue back held (worfy-polish ticket 332)', async () => {
    const repo = join(scratch, 'repo')
    const transcript = join(home, 'projects', projectDirName(repo), `${CLAUDE_SESSION}.jsonl`)
    const add = (...lines: object[]): void => appendFileSync(transcript, lines.map((line) => `${JSON.stringify({ cwd: repo, sessionId: CLAUDE_SESSION, isSidechain: false, ...line })}\n`).join(''))
    add(
      { type: 'user', message: { role: 'user', content: 'publish it' } },
      { type: 'assistant', message: { model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'tool_use', id: 't-push', name: 'Bash', input: { command: 'git push origin main' } }] } },
    )
    const SAID = 'Do not push. What is the status?'
    const h = await startAfterRestart(false, {
      queue: NEXT,
      beforeRun: async () => {
        const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
        await sharedOrchestrators().open(PROJECT)
        const state = () => sharedOrchestrators().liveSession(PROJECT)?.state
        await vi.waitFor(() => expect(state()).toBe('idle'), UNTIL)
        const states: string[] = []
        registry.observe((_sessionId, event) => void (event.type === 'state' && states.push(event.state)))
        sharedOrchestrators().liveSession(PROJECT)!.send(SAID)
        await vi.waitFor(() => expect(states.at(-1)).toBe('idle'), UNTIL)
        add({ type: 'user', message: { role: 'user', content: SAID } }, { type: 'assistant', message: { model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: 'Fine, I will not.' }] } })
      },
    })
    await h.reported('interrupted: it has worked since, started by hand')
    expect(h.prompts).toEqual([SAID])
    expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true })
    expect(await h.kept()).toMatchObject([{ state: 'idle', queue: { ...NEXT, held: true } }])
  })

  it('a person wrote in a Session Node before its record is reached: no word of the turn cut off, its queue held in the Session and once in the file (worfy-polish ticket 332)', async () => {
    const h = await startAfterRestart(false, {
      kind: 'session-node',
      queue: NEXT,
      beforeRun: async () => {
        const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
        const { layoutStore } = await import('../../src/main/layout/store')
        const node = layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === 'session')!
        const session = await sharedNodeSessions().started(PROJECT, node.id)
        const states: string[] = []
        registry.observe((_sessionId, event) => void (event.type === 'state' && states.push(event.state)))
        session.send('What is the status?')
        await vi.waitFor(() => expect(states.at(-1)).toBe('idle'), UNTIL)
      },
    })
    await h.reported('interrupted: it has worked since, started by hand')
    expect(h.prompts).toEqual(['What is the status?'])
    expect(await h.kept()).toMatchObject([{ nodeId: h.nodeId, state: 'idle', queue: { ...NEXT, held: true } }])
  })

  it('the start of a Session Node is refused: its record stays whole and uncounted, and Continue, once it starts, leaves its queue once (worfy-polish ticket 332)', async () => {
    const start = vi.spyOn(registry, 'start').mockImplementation(() => {
      throw new Error('spawn claude ENOENT')
    })
    const h = await startAfterRestart(false, { kind: 'session-node', queue: NEXT })
    await h.reported('interrupted: spawn claude ENOENT')
    expect(await h.kept()).toEqual([h.record])
    start.mockRestore()
    await h.nodes.start(PROJECT, h.nodeId)
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE, 'then the docs']), UNTIL)
    await vi.waitFor(async () => expect(await h.kept()).toEqual([]), UNTIL)
  })

  it('"New Orchestrator Session" before the record is reached, and a message in it: no word of the turn cut off in the other one, its queue back held (worfy-polish ticket 332)', async () => {
    const h = await startAfterRestart(false, {
      queue: NEXT,
      beforeRun: async () => {
        const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
        await sharedOrchestrators().open(PROJECT)
        await vi.waitFor(() => expect(sharedOrchestrators().liveSession(PROJECT)?.state).toBe('idle'), UNTIL)
        await sharedOrchestrators().newConversation(PROJECT)
        sharedOrchestrators().liveSession(PROJECT)!.send('Begin anew.')
      },
    })
    await h.reported(REPLACED)
    await vi.waitFor(() => expect(h.prompts).toEqual(['Begin anew.']), UNTIL)
    await h.idle()
    expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true })
    expect(await h.kept()).toMatchObject([{ state: 'idle', queue: { ...NEXT, held: true } }])
  })

  for (const paused of [false, true]) {
    it(`the build that replaced an Update told of fails while worfy runs: the Orchestrator, which has worked, goes on ${paused ? 'at the lift, the end of its Wave does not count as work since' : 'at once'}, with one message (worfy-polish ticket 447)`, async () => {
      const h = await startAfterRestart(false)
      await vi.waitFor(() => expect(h.prompts).toHaveLength(1), UNTIL)
      await h.idle()
      await h.work('Wave 1')
      const { wavesGoOn } = await import('../../src/main/agent/app-orchestrators')
      const { WaveBoundary } = await import('../../src/main/update/wave-boundary')
      const { changeUpdateState, updateStateFile } = await import('../../src/main/update/state')
      const { waveBoundaryText } = await import('../../src/shared/agent/continue-plan')
      const at = new Date().toISOString()
      changeUpdateState((state) => ({
        ...state,
        build: { phase: 'failed', sha: 'c'.repeat(40), version: '0.8.0' },
        waveBoundary: { sha: 'b'.repeat(40), version: '0.7.0', at, projects: [{ projectId: PROJECT, epic: 'demo-epic' }], expired: false },
      }))
      h.setPaused(paused)
      const boundary = new WaveBoundary({ stateFile: updateStateFile, enabled: () => true, projects: () => Promise.resolve([]), send: () => Promise.resolve(), restart: () => Promise.reject(new Error('no restart in this test')), goOn: wavesGoOn })
      await boundary.check()
      await boundary.check()
      if (paused) {
        await h.reported(HELD)
        await h.work(waveBoundaryText('0.7.0'), { own: true, update: '0.7.0' })
        h.setPaused(false)
      }
      await h.reported('continued')
      await vi.waitFor(() => expect(h.prompts.filter((text) => text.startsWith('worfy was not updated to 0.7.0; continue demo-epic.'))).toHaveLength(1), UNTIL)
      await h.idle()
      wavesGoOn([PROJECT])
      await new Promise((done) => setTimeout(done, 100))
      expect(h.prompts.filter((text) => text.startsWith('worfy was not updated'))).toHaveLength(1)
    })
  }

  const [BUILT, BEFORE] = ['b'.repeat(40), 'a'.repeat(40)]
  /** The last restart was one at a Wave boundary into `version`, at `at`; `installed`: that build runs now. */
  const waveRestarted = (installed: boolean, version = '0.6.0', at = Date.now() - 30_000): void => {
    const copy = join(scratch, 'worfy-stable')
    vi.stubEnv('WORFY_UPDATE_STABLE', copy)
    writeFileSync(`${copy}.json`, JSON.stringify({ commit: installed ? BUILT : BEFORE }))
    mkdirSync(join(data, 'update'), { recursive: true })
    const waveBoundary = [{ projectId: PROJECT, epic: 'demo-epic' }]
    writeFileSync(join(data, 'update', 'restart.json'), JSON.stringify({ action: 'install', version, sha: BUILT, from: { sha: BEFORE, version: '0.5.0' }, harness: true, cause: 'update', waveBoundary, at: new Date(at).toISOString() }))
  }
  for (const installed of [true, false]) {
    for (const opened of [true, false]) {
      it(`"Restart now" cut off the turn that finished the Wave, in a paused Project, the Update ${installed ? 'installed' : 'not installed'}, the Orchestrator ${opened ? 'open' : 'closed'}: the lift sends the message of the turn, then the Epic, once (worfy-polish ticket 447)`, async () => {
        waveRestarted(installed)
        // As in the app: the first use of the Orchestrators loads Autopilot's module, which is asked for the claim of a Run.
        const h = await startAfterRestart(true, { beforeRun: async () => void (await import('../../src/main/agent/app-orchestrators')).sharedOrchestrators() })
        if (opened) await h.open()
        h.setPaused(false)
        const texts = [expect.stringMatching(installed ? /^worfy was updated and restarted at/u : CUT), expect.stringMatching(installed ? /^worfy updated to 0\.6\.0; continue demo-epic\./u : /^worfy was not updated to 0\.6\.0; continue demo-epic\./u)]
        await vi.waitFor(() => expect(h.prompts).toEqual(texts), UNTIL)
        await h.idle()
        h.setPaused(true)
        h.setPaused(false)
        await h.work('And now by hand.')
        expect(h.prompts).toEqual([...texts, 'And now by hand.'])
        const { heldWaves } = await import('../../src/main/update/wave-boundary')
        const { updateStateFile } = await import('../../src/main/update/state')
        expect(heldWaves(updateStateFile())).toEqual([])
      })
    }
  }

  /** worfy dies: its Sessions with it, and nothing more is written, the write under way to its end. */
  const crash = async (): Promise<void> => {
    const live = stand.live as LiveSessions
    live.stop()
    registry.closeAll()
    await live.settled()
  }
  const EPIC = expect.stringMatching(/^worfy updated to 0\.6\.0; continue demo-epic\./u)
  /** The message of the turn, whether worfy takes the Update for the cause of this start too or not. */
  const WENT_ON = expect.stringMatching(/^worfy (was updated and )?restarted at/u)
  const UPDATED = expect.stringMatching(/^worfy was updated and restarted at/u)
  const withRunKnown = async (): Promise<void> => void (await import('../../src/main/agent/app-orchestrators')).sharedOrchestrators()
  /** The person presses the pause again as the first message goes. */
  const pauseAtFirstPrompt = (h: { setPaused(value: boolean): unknown }): void => {
    const unobserve = registry.observe((_sessionId, event) => {
      if (event.type !== 'prompt') return
      unobserve()
      h.setPaused(true)
    })
  }
  /** What worfy has written into `file` once every observer of the first message is done, before anything else runs. */
  const stateAtFirstPrompt = (file: string): (() => string) => {
    let text = ''
    const unobserve = registry.observe((_sessionId, event) => {
      if (event.type !== 'prompt') return
      unobserve()
      queueMicrotask(() => (text = readFileSync(file, 'utf8')))
    })
    return () => text
  }
  /** A registry with the Masking of the app, for the next start. */
  let maskedRegistry: () => Promise<void>

  for (const queue of [undefined, NEXT]) {
    const queued = queue === undefined ? [] : ['then the docs']
    it(`the pause pressed again once the message of the turn went${queue === undefined ? '' : ', the queue of before the restart behind it'}: the Wave waits for the next lift, and goes then, once (worfy-polish ticket 447)`, async () => {
      waveRestarted(true)
      const h = await startAfterRestart(true, { beforeRun: withRunKnown, ...(queue === undefined ? {} : { queue }) })
      pauseAtFirstPrompt(h)
      h.setPaused(false)
      await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(3), UNTIL)
      await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, ...queued]), UNTIL)
      await h.idle()
      h.setPaused(false)
      await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, ...queued, EPIC]), UNTIL)
      await h.idle()
      h.setPaused(true)
      h.setPaused(false)
      await h.work('And now by hand.')
      expect(h.prompts).toEqual([UPDATED, ...queued, EPIC, 'And now by hand.'])
    })
  }

  // The same words as the message that stood in the queue are a message of theirs too.
  for (const theirs of ['something else', 'then the docs']) {
    it(`the pause pressed again once the message of the turn and the queue went, and a person writes "${theirs}" then: their message takes the place of the Epic (worfy-polish ticket 447)`, async () => {
      waveRestarted(true)
      const h = await startAfterRestart(true, { beforeRun: withRunKnown, queue: NEXT })
      pauseAtFirstPrompt(h)
      h.setPaused(false)
      await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(3), UNTIL)
      await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, 'then the docs']), UNTIL)
      await h.idle()
      await h.work(theirs)
      h.setPaused(false)
      await h.reported(SKIPPED)
      await h.idle()
      expect(h.prompts).toEqual([UPDATED, 'then the docs', theirs])
    })
  }

  it('worfy dies at a lift between the message of the turn and the Epic: the next start sends both, and the one after no Epic again (worfy-polish ticket 447)', async () => {
    waveRestarted(true)
    const state = join(data, 'update', 'state.json')
    const first = await startAfterRestart(true, { beforeRun: withRunKnown })
    const atDeath = stateAtFirstPrompt(state)
    first.setPaused(false)
    await vi.waitFor(() => expect(first.prompts).toEqual([UPDATED, EPIC]), UNTIL)
    await crash()
    writeFileSync(state, atDeath())

    const next = await startAfterRestart(false, { beforeRun: withRunKnown })
    await vi.waitFor(() => expect(next.prompts).toEqual([WENT_ON, EPIC]), UNTIL)
    await next.idle()
    await crash()
    const last = await startAfterRestart(false, { beforeRun: withRunKnown })
    await vi.waitFor(() => expect(last.prompts).toEqual([WENT_ON]), UNTIL)
    await last.idle()
    expect(last.prompts).toEqual([WENT_ON])
  })

  it('a person led the Orchestrator elsewhere during the pause, and a restart cut that turn off: the turn goes on, the Epic is not forced on it (worfy-polish ticket 447)', async () => {
    waveRestarted(true)
    const first = await startAfterRestart(true, { beforeRun: withRunKnown })
    await first.open()
    await first.work('something else')
    await crash()
    const next = await startAfterRestart(false, { beforeRun: withRunKnown })
    await next.reported('skipped: it was decided already, during the pause or at its lift')
    await next.idle()
    expect(next.prompts).toEqual([WENT_ON])
  })

  /** Both of worfy's messages hold a word of the Project's own list: its Orchestrator gets the first with a placeholder. */
  const masked = async (vendor: Agent, words: string[] = []): Promise<void> => {
    writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES, masking: { level: 'secrets', mode: 'mask' }, ...(vendor === 'claude' ? {} : { defaultVendor: vendor }) }))
    // The store of the test before is of another data folder.
    vi.resetModules()
    const { appMaskingStore } = await import('../../src/main/masking/store')
    appMaskingStore().setWords(PROJECT, ['previous turn', 'demo-epic', ...words])
    maskedRegistry = async () => {
      // Not the one the mock keeps from the first test of the file.
      const { appSessionMasking } = await vi.importActual<typeof AppRegistry>('../../src/main/agent/app-registry')
      registry = new SessionRegistry(agents, undefined, undefined, {}, null, appSessionMasking())
      stand.registry = registry
    }
    await maskedRegistry()
  }

  for (const vendor of ['claude', 'codex'] as const) {
    it(`Masking changes the message of the turn, on ${vendor}, and the pause is pressed again once it went: the Wave waits for the next lift, and goes then, once (worfy-polish ticket 462)`, async () => {
      waveRestarted(true)
      await masked(vendor)
      const h = await startAfterRestart(true, { vendor, beforeRun: withRunKnown, queue: NEXT })
      pauseAtFirstPrompt(h)
      h.setPaused(false)
      await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(3), UNTIL)
      await vi.waitFor(() => expect(h.prompts).toEqual([expect.stringContaining('cut off your ‹WORD_1› before'), 'then the docs']), UNTIL)
      await h.idle()
      h.setPaused(false)
      await vi.waitFor(() => expect(h.prompts.slice(2)).toEqual([EPIC]), UNTIL)
      await h.idle()
      h.setPaused(true)
      h.setPaused(false)
      await h.work('And now by hand.')
      expect(h.prompts.slice(2)).toEqual([EPIC, 'And now by hand.'])
    })

    it(`Masking changes the message of the turn, on ${vendor}, and worfy dies before the Epic: the next start sends both (worfy-polish ticket 462)`, async () => {
      waveRestarted(true)
      await masked(vendor)
      const state = join(data, 'update', 'state.json')
      const first = await startAfterRestart(true, { vendor, beforeRun: withRunKnown })
      const atDeath = stateAtFirstPrompt(state)
      first.setPaused(false)
      await vi.waitFor(() => expect(first.prompts).toEqual([expect.stringContaining('‹WORD_1›'), EPIC]), UNTIL)
      await crash()
      writeFileSync(state, atDeath())
      await maskedRegistry()
      const next = await startAfterRestart(false, { vendor, beforeRun: withRunKnown })
      await vi.waitFor(() => expect(next.prompts).toEqual([expect.stringContaining('‹WORD_1›'), EPIC]), UNTIL)
      await next.idle()
      expect(next.prompts).toHaveLength(2)
    })
  }

  const OUTRUN = 'interrupted: a message that takes its place waits in the queue of the Orchestrator'
  const TURN_RUNS = 'interrupted: the continue waits for the end of the turn that runs'
  const INTERRUPTED = 'interrupted: a person interrupted the turn it waited for, and has not gone on yet'
  const STOP = 'Stop the Epic. Fix the login page instead.'
  /** The Orchestrator of `vendor` in the turn that goes on, the pause pressed again, a message of a person in the queue. */
  const inLongTurn = async (vendor: Agent, wait: LiveSession['queue'] | undefined = undefined) => {
    waveRestarted(true)
    if (vendor === 'codex') writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES, defaultVendor: 'codex' }))
    registry = new SessionRegistry(agents)
    stand.registry = registry
    const end = longTurn()
    const h = await startAfterRestart(true, { vendor, beforeRun: withRunKnown, ...(wait === undefined ? {} : { queue: wait }) })
    pauseAtFirstPrompt(h)
    h.setPaused(false)
    await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(3), UNTIL)
    expect(h.orchestrator()!.state).toBe('busy')
    expect(h.orchestrator()!.send(STOP)).toBe('queued')
    const id = h.orchestrator()!.queued().items.at(-1)!.id
    const { heldWaves } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    return { h, end, id, settled: () => heldWaves(updateStateFile()).map((each) => each.settled === true) }
  }

  for (const vendor of ['claude', 'codex'] as const) {
    it(`a person writes while the turn that went on runs, on ${vendor}, and the pause is lifted before it ends: their message takes the place of the Epic (worfy-polish ticket 462)`, async () => {
      const { h, end, settled } = await inLongTurn(vendor)
      h.setPaused(false)
      await h.reported(OUTRUN)
      expect(settled()).toEqual([true])
      expect(h.prompts).toEqual([UPDATED])
      end()
      await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, STOP]), UNTIL)
      await h.reported(SKIPPED)
      await h.idle()
      expect(h.prompts).toEqual([UPDATED, STOP])
      expect(settled()).toEqual([true])
    })

    it(`a person takes that message out of the queue again, on ${vendor}, after the lift: it was no work, and the Epic goes, once (worfy-polish ticket 462)`, async () => {
      const { h, end, id } = await inLongTurn(vendor)
      h.setPaused(false)
      await h.reported(OUTRUN)
      h.orchestrator()!.removeQueued(id)
      // At the end of the turn, not into the queue: what holds the queue would keep it there (worfy-polish ticket 474).
      await h.reported(TURN_RUNS)
      expect(h.orchestrator()!.queued().items).toEqual([])
      end()
      await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, EPIC]), UNTIL)
      await h.idle()
      expect(h.prompts).toEqual([UPDATED, EPIC])
    })
  }

  it('a person takes that message out of the queue again before the lift: it was no work, and the Epic goes at the lift (worfy-polish ticket 462)', async () => {
    const { h, end, id, settled } = await inLongTurn('claude')
    expect(settled()).toEqual([true])
    h.orchestrator()!.removeQueued(id)
    expect(settled()).toEqual([false])
    h.setPaused(false)
    end()
    await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, EPIC]), UNTIL)
    expect(h.reports()).not.toContain(OUTRUN)
  })

  it('a person writes while the turn that went on runs, and interrupts it: the Epic waits while their message is held, and "Send queued" gives its place away (worfy-polish ticket 462)', async () => {
    const { h, end } = await inLongTurn('claude')
    await h.orchestrator()!.interrupt()
    end()
    await h.idle()
    h.setPaused(false)
    await h.reported(INTERRUPTED)
    expect(h.prompts).toEqual([UPDATED])
    h.orchestrator()!.sendQueued()
    await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, STOP]), UNTIL)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual([UPDATED, STOP])
  })

  it('the queue came back held, and a person lets it go with "Send queued" while the turn that went on runs: that takes the place of the Epic at the lift (worfy-polish ticket 462)', async () => {
    const { h, end, id } = await inLongTurn('claude', { ...NEXT, held: true })
    h.orchestrator()!.removeQueued(id)
    h.setPaused(true)
    h.orchestrator()!.sendQueued()
    h.setPaused(false)
    await h.reported(OUTRUN)
    end()
    await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, 'then the docs']), UNTIL)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual([UPDATED, 'then the docs'])
  })

  it('"New Orchestrator Session" while the message of a person is held in the one before: it goes along and holds the Epic there too, until they take it out (worfy-polish tickets 462 and 568)', async () => {
    const { h, end, settled } = await inLongTurn('claude')
    await h.orchestrator()!.interrupt()
    end()
    await h.idle()
    await h.orchestrators.newConversation(PROJECT)
    await h.idle()
    expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: STOP }], paused: true })
    // Worfy may stop here: the next start does not let the Epic go past the message.
    expect(settled()).toEqual([true])
    h.setPaused(false)
    await h.reported(OUTRUN)
    expect(h.prompts).toEqual([UPDATED])
    h.orchestrator()!.removeQueued(h.orchestrator()!.queued().items[0]!.id)
    await h.reported('continued')
    await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, EPIC]), UNTIL)
    expect(settled()).toEqual([])
  })

  it('worfy dies while the message of a person waits behind the turn that went on: the next start gives it back, and no Epic goes past it (worfy-polish ticket 462)', async () => {
    const { h, end } = await inLongTurn('claude')
    h.setPaused(false)
    await h.reported(OUTRUN)
    const queue = (await h.kept())[0]!.queue
    await crash()
    end()
    const next = await startAfterRestart(false, { beforeRun: withRunKnown, queue })
    await vi.waitFor(() => expect(next.prompts).toEqual([WENT_ON, STOP]), UNTIL)
    await next.reported('skipped: it waited for a person when worfy went down')
    await next.idle()
    expect(next.prompts).toEqual([WENT_ON, STOP])
  })

  it('a person writes at a start, before the Wave kept over it is reached: the Epic waits for their message, and goes once they take it out (worfy-polish ticket 462)', async () => {
    const { updateStateFile } = await import('../../src/main/update/state')
    const { holdWave } = await import('../../src/main/update/wave-boundary')
    const end = longTurn()
    const unobserve = registry.observe((sessionId, event) => {
      if (event.type !== 'prompt') return
      unobserve()
      queueMicrotask(() => registry.get(sessionId).send(STOP))
    })
    const h = await startAfterRestart(false, { beforeRun: () => holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now() - 50_000, until: Date.now() + 60 * 60_000, failed: true }) })
    await h.reported(OUTRUN)
    h.orchestrator()!.removeQueued(h.orchestrator()!.queued().items[0]!.id)
    await h.reported(TURN_RUNS)
    end()
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE, expect.stringMatching(/^worfy was not updated to 0\.7\.0; continue demo-epic\./u)]), UNTIL)
  })

  it('an Update lets the Wave go while a message of a person waits behind the turn that runs: their message takes its place (worfy-polish ticket 462)', async () => {
    const end = longTurn()
    const h = await startAfterRestart(false)
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE]), UNTIL)
    const { wavesGoOn } = await import('../../src/main/agent/app-orchestrators')
    const { heldWaves, holdWave } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    expect(h.orchestrator()!.send(STOP)).toBe('queued')
    holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now(), failed: true })
    wavesGoOn([PROJECT])
    await h.reported(OUTRUN)
    expect(heldWaves(updateStateFile())).toMatchObject([{ version: '0.7.0', settled: true }])
    end()
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE, STOP]), UNTIL)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual([CONTINUE, STOP])
  })

  const NOTE = 'Look at the footer some day'
  const CONTINUE_07 = expect.stringMatching(/^worfy was not updated to 0\.7\.0; continue demo-epic\./u)
  /** An old note stands in the queue an Interrupt held, and the Orchestrator has worked past it; `letGo`: an Update fails, and its Wave is let go. */
  const withOldNote = async () => {
    const h = await startAfterRestart(false)
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE]), UNTIL)
    await h.idle()
    const notices = noticesNow()
    const end = longTurn()
    h.orchestrator()!.send('Wave 1')
    h.orchestrator()!.send(NOTE)
    await h.orchestrator()!.interrupt()
    end()
    await h.idle()
    await h.work('Wave 2')
    const { wavesGoOn } = await import('../../src/main/agent/app-orchestrators')
    const { heldWaves, holdWave } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    const letGo = (version = '0.7.0'): void => {
      holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version, at: Date.now(), failed: true })
      wavesGoOn([PROJECT])
    }
    return { h, letGo, notices, waves: () => heldWaves(updateStateFile()), queued: () => h.orchestrator()!.queued() }
  }
  const noticesNow = (): string[] => {
    const lines: string[] = []
    registry.observe((_sessionId, event) => void (event.type === 'notice' && event.text.includes('waits for the message in the queue') && lines.push(event.text)))
    return lines
  }
  const HELD_LINE = 'worfy: "continue demo-epic" waits for the message in the queue: sending it takes the place of the continue, removing it lets the Epic go on'

  for (const paused of [false, true]) {
    it(`an old note stands in the held queue when an Update lets the Wave go${paused ? ', in a paused Project' : ''}: it is no answer to the Wave, and the Epic goes ${paused ? 'at the lift' : 'at once'}, past it (worfy-polish ticket 462)`, async () => {
      const { h, letGo, notices, waves, queued } = await withOldNote()
      h.setPaused(paused)
      letGo()
      if (paused) {
        await h.reported(HELD)
        expect(waves()).not.toMatchObject([{ settled: true }])
        h.setPaused(false)
      }
      await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE, 'Wave 1', 'Wave 2', CONTINUE_07]), UNTIL)
      expect(queued()).toMatchObject({ items: [{ text: NOTE }], paused: true })
      expect(waves()).toEqual([])
      expect(notices).toEqual([])
    })
  }

  it('an old note stands in the held queue, and a turn runs as an Update lets the Wave go: the Epic waits for the end of that turn instead of lying behind the note (worfy-polish ticket 462)', async () => {
    const { h, letGo, notices, waves, queued } = await withOldNote()
    const end = longTurn()
    h.orchestrator()!.send('Wave 3')
    letGo()
    await h.reported(TURN_RUNS)
    // A restart in between sends it.
    expect(waves()).not.toMatchObject([{ settled: true }])
    expect(queued().items).toMatchObject([{ text: NOTE }])
    end()
    await vi.waitFor(() => expect(h.prompts.slice(3)).toEqual(['Wave 3', CONTINUE_07]), UNTIL)
    expect(queued()).toMatchObject({ items: [{ text: NOTE }], paused: true })
    expect(notices).toEqual([])
  })

  it('an old note stands in the held queue when the Wave is let go, and a person lets it go with "Send queued" while a turn runs: that takes the place of the Epic (worfy-polish ticket 462)', async () => {
    const { h, letGo, notices } = await withOldNote()
    const end = longTurn()
    h.orchestrator()!.send('Wave 3')
    letGo()
    await h.reported(TURN_RUNS)
    h.orchestrator()!.sendQueued()
    await vi.waitFor(() => expect(notices).toEqual([HELD_LINE]), UNTIL)
    end()
    await vi.waitFor(() => expect(h.prompts.slice(3)).toEqual(['Wave 3', NOTE]), UNTIL)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts.slice(3)).toEqual(['Wave 3', NOTE])
  })

  it('a message of a person waits behind the turn that runs as an Update lets the Wave go, and they interrupt that turn: held now, it still holds the Epic (worfy-polish ticket 462)', async () => {
    const { h, letGo, queued } = await withOldNote()
    h.orchestrator()!.removeQueued(queued().items[0]!.id)
    const end = longTurn()
    h.orchestrator()!.send('Wave 3')
    h.orchestrator()!.send(STOP)
    letGo()
    await h.reported(OUTRUN)
    const before = h.reports().length
    await h.orchestrator()!.interrupt()
    end()
    await h.idle()
    // The end of the turn asks again.
    await vi.waitFor(() => expect(h.reports().slice(before)).toContain(INTERRUPTED), UNTIL)
    expect(h.prompts.slice(3)).toEqual(['Wave 3'])
    expect(queued()).toMatchObject({ items: [{ text: STOP }], paused: true })
  })

  it('a message put into the held queue behind an old note after the Wave was let go holds it, and the chat says so once; it holds the Wave of a later Update too, which goes past the old note alone (worfy-polish tickets 462 and 474)', async () => {
    const { h, letGo, notices, waves, queued } = await withOldNote()
    h.setPaused(true)
    letGo()
    await h.reported(HELD)
    const end = longTurn()
    h.orchestrator()!.send('continue', [], { own: true })
    h.orchestrator()!.send(STOP)
    h.orchestrator()!.send('And the header.')
    await vi.waitFor(() => expect(notices).toEqual([HELD_LINE]), UNTIL)
    for (const { id } of queued().items.slice(1)) h.orchestrator()!.removeQueued(id)
    expect(waves()).not.toMatchObject([{ settled: true }])
    h.orchestrator()!.send(STOP)
    h.orchestrator()!.send('And the header.')
    expect(waves()).toMatchObject([{ settled: true }])
    end()
    await vi.waitFor(() => expect(h.prompts).toHaveLength(4), UNTIL)
    await h.idle()
    h.setPaused(false)
    await h.reported(OUTRUN)
    h.orchestrator()!.removeQueued(queued().items.at(-1)!.id)
    expect(waves()).toMatchObject([{ settled: true }])
    expect(notices).toEqual([HELD_LINE])
    expect(h.prompts).toEqual([CONTINUE, 'Wave 1', 'Wave 2', 'continue'])
    letGo('0.8.0')
    await vi.waitFor(() => expect(notices).toEqual([HELD_LINE, HELD_LINE]), UNTIL)
    expect(waves()).toMatchObject([{ version: '0.8.0', settled: true, outrun: true }])
    expect(h.prompts).toHaveLength(4)
    h.orchestrator()!.removeQueued(queued().items.at(-1)!.id)
    await vi.waitFor(() => expect(h.prompts.at(-1)).toMatch(/^worfy was not updated to 0\.8\.0; continue demo-epic\./u), UNTIL)
    expect(queued()).toMatchObject({ items: [{ text: NOTE }], paused: true })
    expect(notices).toEqual([HELD_LINE, HELD_LINE])
  })

  for (const state of ['idle', 'busy'] as const) {
    it(`an old note stood in the held queue before the restart, the Orchestrator ${state}: the start gives it back held, and the Epic goes past it (worfy-polish ticket 462)`, async () => {
      waveRestarted(true)
      const notices = noticesNow()
      const h = await startAfterRestart(false, { state, beforeRun: withRunKnown, queue: { items: [{ text: NOTE, files: [], images: [] }], held: true } })
      await vi.waitFor(() => expect(h.prompts).toEqual(state === 'idle' ? [EPIC] : [UPDATED, EPIC]), UNTIL)
      expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: NOTE }], paused: true })
      expect(notices).toEqual([])
    })
  }

  it('worfy asks the Orchestrator to save docs/product, by the save signal of the app, while the Wave waits for the lift: the Epic goes all the same (worfy-polish ticket 462)', async () => {
    waveRestarted(true)
    const h = await startAfterRestart(true, { beforeRun: withRunKnown })
    pauseAtFirstPrompt(h)
    h.setPaused(false)
    await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(3), UNTIL)
    await h.idle()
    const { appSaveSignal } = await import('../../src/main/product/save-signal')
    const { projectLayouts } = await import('../../src/main/workflow/folder')
    vi.spyOn(projectLayouts(), 'get').mockResolvedValue({ mode: 'full', failed: false } as never)
    const repo = join(scratch, 'repo')
    execFileSync('git', ['init', '-q', repo])
    mkdirSync(join(repo, 'docs', 'product', 'roadmap'), { recursive: true })
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'map.md'), 'a map\n')
    const end = longTurn()
    h.orchestrator()!.send('continue', [], { own: true })
    const sent = vi.spyOn(h.orchestrator()!, 'send')
    expect(await appSaveSignal().signal(PROJECT)).toMatchObject({ kind: 'sent' })
    const save = expect.stringContaining('docs/product/roadmap/map.md')
    // Not `own`: a restart would lose it (agent-queue.test.ts), and nobody asks for it again.
    expect(sent.mock.calls).toEqual([[save, [], { beside: true }]])
    h.setPaused(false)
    end()
    await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, 'continue', save, EPIC]), UNTIL)
    expect(h.reports()).not.toContain(OUTRUN)
  })

  it('a person writes at the lift, before the message of the turn goes: the Epic does not go behind it (worfy-polish ticket 462)', async () => {
    waveRestarted(true)
    const h = await startAfterRestart(true, { beforeRun: withRunKnown })
    const session = await h.open()
    h.setPaused(false)
    session.send(STOP)
    await h.reported(SKIPPED)
    await vi.waitFor(() => expect(h.prompts).toEqual([STOP, UPDATED]), UNTIL)
    await h.idle()
    expect(h.prompts).toEqual([STOP, UPDATED])
  })

  it('a person takes the message given back out of the queue and writes the same words themselves: their message takes the place of the Epic (worfy-polish ticket 462)', async () => {
    waveRestarted(true)
    const h = await startAfterRestart(true, { beforeRun: withRunKnown, queue: NEXT })
    pauseAtFirstPrompt(h)
    const unobserve = registry.observe((sessionId, event) => {
      if (event.type !== 'queue' || event.items.length === 0) return
      unobserve()
      queueMicrotask(() => registry.get(sessionId).removeQueued(event.items[0]!.id))
    })
    h.setPaused(false)
    await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(3), UNTIL)
    await h.idle()
    expect(h.prompts).toEqual([UPDATED])
    await h.work('then the docs')
    h.setPaused(false)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual([UPDATED, 'then the docs'])
  })

  it('the queue came back held, and a person lets it go with "Send queued" while the Wave waits: that takes the place of the Epic (worfy-polish ticket 462)', async () => {
    waveRestarted(true)
    const h = await startAfterRestart(true, { beforeRun: withRunKnown, queue: { ...NEXT, held: true } })
    pauseAtFirstPrompt(h)
    h.setPaused(false)
    await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(3), UNTIL)
    await h.idle()
    h.orchestrator()!.sendQueued()
    await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, 'then the docs']), UNTIL)
    await h.idle()
    h.setPaused(false)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual([UPDATED, 'then the docs'])
  })

  it('a person took the place of a Wave the pause holds, and a later Update lets another one go: that one goes at the lift (worfy-polish ticket 462)', async () => {
    waveRestarted(true)
    const h = await startAfterRestart(true, { beforeRun: withRunKnown })
    const { wavesGoOn } = await import('../../src/main/agent/app-orchestrators')
    await h.open()
    await h.work('something else')
    const { holdWave } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.8.0', at: Date.now(), failed: true })
    wavesGoOn([PROJECT])
    await new Promise((done) => setTimeout(done, 50))
    h.setPaused(false)
    await vi.waitFor(() => expect(h.prompts).toEqual(['something else', expect.stringMatching(/^worfy was not updated to 0\.8\.0; continue demo-epic\./u)]), UNTIL)
  })

  it('the Wave let go waits for the lift, and the Orchestrator begins a turn nobody wrote, for the report of a background task: the Epic goes all the same (worfy-polish ticket 462)', async () => {
    const h = await startAfterRestart(false)
    await vi.waitFor(() => expect(h.prompts).toHaveLength(1), UNTIL)
    await h.idle()
    const { wavesGoOn } = await import('../../src/main/agent/app-orchestrators')
    const { holdWave } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    const observe = registry.observe.bind(registry)
    const sinks: Parameters<typeof observe>[0][] = []
    vi.spyOn(registry, 'observe').mockImplementation((sink) => (sinks.push(sink), observe(sink)))
    h.setPaused(true)
    holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now(), failed: true })
    wavesGoOn([PROJECT])
    await h.reported(HELD)
    expect(sinks).toHaveLength(1)
    for (const state of ['busy', 'idle']) sinks[0]!(h.orchestrator()!.id, { type: 'state', state, error: null } as never)
    h.setPaused(false)
    await vi.waitFor(() => expect(h.prompts.slice(1)).toEqual([expect.stringMatching(/^worfy was not updated to 0\.7\.0; continue demo-epic\./u)]), UNTIL)
  })

  it('the turn cut off goes on, and a newer Update tells the Orchestrator to start no new Wave before the lift: the Epic does not go, that restart tells of it (worfy-polish ticket 462)', async () => {
    const { waveBoundaryText } = await import('../../src/shared/agent/continue-plan')
    waveRestarted(true)
    const h = await startAfterRestart(true, { beforeRun: withRunKnown })
    pauseAtFirstPrompt(h)
    h.setPaused(false)
    await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(3), UNTIL)
    await h.idle()
    await h.work(waveBoundaryText('0.8.0'), { own: true, update: '0.8.0' })
    h.setPaused(false)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual([UPDATED, waveBoundaryText('0.8.0')])
  })

  it('the word of a newer Update still waits in the queue at the lift: the Epic does not go behind it (worfy-polish ticket 462)', async () => {
    const { waveBoundaryText } = await import('../../src/shared/agent/continue-plan')
    const { h, end, id } = await inLongTurn('claude')
    h.orchestrator()!.removeQueued(id)
    expect(h.orchestrator()!.send(waveBoundaryText('0.8.0'), [], { own: true, update: '0.8.0' })).toBe('queued')
    h.setPaused(false)
    await h.reported(OUTRUN)
    end()
    await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, waveBoundaryText('0.8.0')]), UNTIL)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual([UPDATED, waveBoundaryText('0.8.0')])
  })

  it('a word of the Masking list in the word of a newer Update: worfy knows it all the same, and the Epic does not go (worfy-polish ticket 462)', async () => {
    waveRestarted(true)
    await masked('claude', ['Update'])
    const h = await startAfterRestart(true, { beforeRun: withRunKnown })
    pauseAtFirstPrompt(h)
    h.setPaused(false)
    await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(3), UNTIL)
    await h.idle()
    const { WaveBoundary } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile, changeUpdateState } = await import('../../src/main/update/state')
    const { tellOrchestrator } = await import('../../src/main/ipc/update')
    changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha: 'c'.repeat(40), version: '0.8.0' } }) as never)
    const boundary = new WaveBoundary({ stateFile: updateStateFile, enabled: () => true, projects: () => Promise.resolve([{ projectId: PROJECT, epic: 'demo-epic' }]), send: tellOrchestrator, restart: () => new Promise(() => undefined), goOn: () => undefined })
    try {
      await boundary.check()
      await vi.waitFor(() => expect(h.prompts.at(-1)).toMatch(/^‹WORD_\d+› 0\.8\.0 is ready: finish this Wave/u), UNTIL)
      await h.idle()
    } finally {
      boundary.stop()
    }
    h.setPaused(false)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toHaveLength(2)
  })

  it('the turn that went on waits for the Limits while the Wave waits for the lift: its "continue" does not take the place of the Epic (worfy-polish ticket 462)', async () => {
    waveRestarted(true)
    // As in the app: Auto-continue hears of the lift first, made with the Orchestrator's first view.
    const h = await startAfterRestart(true, { beforeRun: async () => (await withRunKnown(), await autoContinue(), void (await import('../../src/main/agent/app-orchestrators')).sharedOrchestratorContinue()) })
    pauseAtFirstPrompt(h)
    h.setPaused(false)
    await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(3), UNTIL)
    await h.idle()
    const { sharedOrchestratorContinue } = await import('../../src/main/agent/app-orchestrators')
    const notices: string[] = []
    registry.observe((_sessionId, event) => void (event.type === 'notice' && notices.push(event.text)))
    expect(sharedOrchestratorContinue().restoreLimitsWait({ projectId: PROJECT, vendor: 'claude', until: Date.now(), since: null, window: 'five_hour', far: false, rateLimited: false })).toBe(true)
    await vi.waitFor(() => expect(notices).toContain('worfy: the Project is paused; the continuation goes when it is resumed'), UNTIL)
    h.setPaused(false)
    await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, expect.stringMatching(/Limits/u), EPIC]), UNTIL)
  })

  const autoContinue = async (): Promise<void> => {
    const { appSettingsStore } = await import('../../src/main/settings/store')
    appSettingsStore().setAutoContinue(PROJECT, true)
  }
  /** worfy restarted itself into an Update half a minute ago while the Orchestrator waited for the Limits, an hour more to go. */
  const waitedForLimits = async (): Promise<number> => {
    const until = Date.now() + 60 * 60_000
    await autoContinue()
    const { changeUpdateState } = await import('../../src/main/update/state')
    const wait = { projectId: PROJECT, vendor: 'claude' as const, sessionId: CLAUDE_SESSION, until, since: Date.now() - 60_000, window: 'five_hour', far: false, rateLimited: false }
    changeUpdateState((state) => ({ ...state, limitsWaits: { at: Date.now() - 30_000, waits: [wait] } }), join(data, 'update', 'state.json'))
    return until
  }
  const waitNow = async () => (await import('../../src/main/agent/app-orchestrators')).sharedOrchestratorContinue().wait(PROJECT)

  for (const paused of [false, true]) {
    it(`the Orchestrator waited for the Limits, its queue held: the start gives the queue back held and waits on${paused ? ', at the lift of the pause' : ''} (worfy-polish ticket 462)`, async () => {
      let until = 0
      const h = await startAfterRestart(paused, { state: 'idle', queue: { ...NEXT, held: true }, beforeRun: async () => (await withRunKnown(), void (until = await waitedForLimits())) })
      if (paused) {
        expect(requests).toEqual([])
        h.setPaused(false)
      }
      await vi.waitFor(async () => expect(await waitNow()).toEqual({ kind: 'limits', window: 'five_hour', until }), UNTIL)
      await vi.waitFor(() => expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true }), UNTIL)
      expect(h.prompts).toEqual([])
    })
  }

  it('the Orchestrator waited for the Limits, its queue not held: that message goes, its turn ends, and nothing waits for the Limits any more (worfy-polish ticket 462)', async () => {
    const h = await startAfterRestart(false, {
      state: 'idle',
      queue: NEXT,
      beforeRun: async () => {
        await withRunKnown()
        await waitedForLimits()
        const orchestrators = (await import('../../src/main/agent/app-orchestrators')).sharedOrchestrators()
        const openSession = orchestrators.openSession.bind(orchestrators)
        let given = false
        registry.observe((_sessionId, event) => void (event.type === 'prompt' && (given = true)))
        // The second time it is opened for the wait: the turn of the message is over by then.
        const opened = vi.spyOn(orchestrators, 'openSession').mockImplementation(async (projectId) => {
          const session = await openSession(projectId)
          if (opened.mock.calls.length > 1) await vi.waitFor(() => expect([given, session.state]).toEqual([true, 'idle']), UNTIL)
          return session
        })
      },
    })
    await vi.waitFor(() => expect(h.prompts).toEqual(['then the docs']), UNTIL)
    await h.idle()
    expect(await waitNow()).toBeNull()
  })

  it('worfy crashed between the end of the wait and its message, the Orchestrator in a turn: the start sends the message of the turn, then the Epic, once (worfy-polish ticket 447)', async () => {
    const { updateStateFile } = await import('../../src/main/update/state')
    const { heldWaves, holdWave } = await import('../../src/main/update/wave-boundary')
    const h = await startAfterRestart(false, { beforeRun: () => holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now() - 50_000, until: Date.now() + 60 * 60_000, failed: true }) })
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE, expect.stringMatching(/^worfy was not updated to 0\.7\.0; continue demo-epic\./u)]), UNTIL)
    expect(heldWaves(updateStateFile())).toEqual([])
  })

  it('held for the pause, and a person writes in the Orchestrator: their message takes the place of the Epic (worfy-polish ticket 447)', async () => {
    const h = await startAfterRestart(false)
    await vi.waitFor(() => expect(h.prompts).toHaveLength(1), UNTIL)
    await h.idle()
    const { wavesGoOn } = await import('../../src/main/agent/app-orchestrators')
    const { holdWave } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    h.setPaused(true)
    holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now(), failed: true })
    wavesGoOn([PROJECT])
    await h.reported(HELD)
    await h.work('something else')
    h.setPaused(false)
    await h.reported(SKIPPED)
    expect(h.prompts.filter((text) => text.startsWith('worfy was not updated'))).toEqual([])

    // That is no reason against the Wave of a later Update.
    h.setPaused(true)
    holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.8.0', at: Date.now(), failed: true })
    wavesGoOn([PROJECT])
    await vi.waitFor(() => expect(h.reports().filter((line) => line === HELD)).toHaveLength(2), UNTIL)
    h.setPaused(false)
    await vi.waitFor(() => expect(h.prompts.at(-1)).toMatch(/^worfy was not updated to 0\.8\.0; continue demo-epic\./u), UNTIL)
  })

  for (const [changed, settings] of [
    ['Vendor', { defaultVendor: 'codex' }],
    ['account', { vendorAccounts: { claude: 'work0123456789ab' } }],
  ] as const) {
    /** The Project's settings.json names another Vendor or account than the session cut off was started under. */
    const change = async (): Promise<void> => {
      // As in the app, where the active Project's is open by now: whether a Run has a claim is asked of Autopilot's module, which the first use loads.
      const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
      sharedOrchestrators()
      const accounts = [
        { id: 'claude-first', vendor: 'claude', label: 'Personal', folder: null, signIn: null, addedAt: null },
        { id: 'work0123456789ab', vendor: 'claude', label: 'Work', folder: join(scratch, 'claude-work'), signIn: null, addedAt: '2026-12-09T08:00:00.000Z' },
      ]
      writeFileSync(join(data, 'vendor-accounts.json'), JSON.stringify({ version: 1, accounts }))
      writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES, ...settings }))
    }

    it(`another ${changed} since: the Orchestrator, closed until now, opens on a new session; no word of the turn cut off goes there, and its queue comes back held (worfy-polish ticket 447)`, async () => {
      const h = await startAfterRestart(false, { queue: NEXT, beforeRun: change })
      await h.reported(REPLACED)
      await h.idle()
      expect(requests.map((request) => request.resume)).toEqual([undefined])
      expect(h.prompts).toEqual([])
      expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true })
      expect(await h.kept()).toMatchObject([{ state: 'idle', queue: { ...NEXT, held: true } }])
    })

    it(`another ${changed} since, and the pause lifted: the same, the queue once (worfy-polish ticket 447)`, async () => {
      const h = await startAfterRestart(true, { queue: NEXT, beforeRun: change })
      await h.reported(HELD)
      h.setPaused(false)
      await h.reported(REPLACED)
      await h.idle()
      expect(h.prompts).toEqual([])
      expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true })
      expect(await h.kept()).toMatchObject([{ state: 'idle', queue: { ...NEXT, held: true } }])
    })
  }

  it('a Run took the Orchestrator before the record is reached: nothing goes into it, and the queue comes back held once it is over (worfy-polish ticket 332)', async () => {
    const h = await startAfterRestart(false, {
      queue: NEXT,
      beforeRun: async () => {
        const { vendorDriver } = await import('../../src/main/vendors/registry')
        Object.assign(vendorDriver('claude'), { harnessHooks: undefined })
        const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
        await sharedOrchestrators().setUnattended(PROJECT, true)
      },
    })
    await h.reported(REPLACED)
    await h.idle()
    expect(h.prompts).toEqual([])
    expect(await h.kept()).toMatchObject([{ state: 'idle', queue: { ...NEXT, held: true }, paused: true }])
    await h.orchestrators.setUnattended(PROJECT, false)
    await h.reported(QUEUE_BACK)
    expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true })
    expect(h.prompts).toEqual([])
  })

  it('nothing starts on the pause, opening its Orchestrator by hand included, and its record stays for the next start; resumed, it gets the message once', async () => {
    const h = await startAfterRestart(true, { queue: NEXT })
    expect(requests).toEqual([])
    expect(await h.kept()).toEqual([{ ...h.record, paused: true }])
    // Its process is registered in the Claude home with the very session the restart cut off, as Claude Code's is.
    const session = await h.open()
    expect(requests.map((request) => request.resume)).toEqual([CLAUDE_SESSION])
    expect(readdirSync(join(home, 'sessions'))).toHaveLength(1)
    expect(h.prompts).toEqual([])
    expect(session.queued().items).toEqual([])
    expect(await h.kept()).toEqual([{ ...h.record, paused: true }])

    h.setPaused(false)
    await h.reported('continued')
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE, 'then the docs']), UNTIL)
    expect(requests).toHaveLength(1)
    await h.idle()
    h.setPaused(true)
    h.setPaused(false)
    await h.work('And now by hand.')
    expect(h.prompts).toEqual([CONTINUE, 'then the docs', 'And now by hand.'])
    expect(session.queued().items).toEqual([])
    expect(h.reports()).toEqual([HELD, 'continued'])
    expect(await h.kept()).toEqual([])
  })

  it('a message a person sends on the pause goes, and the lift then sends nothing of its own and gives the record up', async () => {
    const h = await startAfterRestart(true)
    const session = await h.open()
    await h.work('Go on by hand.')
    h.setPaused(false)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual(['Go on by hand.'])
    expect(session.queued()).toEqual({ items: [], paused: false })
    expect(await h.kept()).toEqual([])
  })

  it('the Orchestrator a person worked in, closed and opened again: the lift sends nothing into its new Session either', async () => {
    const h = await startAfterRestart(true)
    const first = await h.open()
    await h.work('Go on by hand.')
    first.close()
    await vi.waitFor(() => expect(h.orchestrator()).toBeNull(), UNTIL)
    const session = await h.open()
    expect(requests.map((request) => request.resume)).toEqual([CLAUDE_SESSION, CLAUDE_SESSION])
    expect(session.id).not.toBe(first.id)
    h.setPaused(false)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual(['Go on by hand.'])
    expect(session.queued().items).toEqual([])
  })

  it('the queue of before the restart stays in the file while a person works, and the lift brings it back held', async () => {
    const h = await startAfterRestart(true, { queue: NEXT })
    const session = await h.open()
    await h.work('Go on by hand.')
    expect(session.queued().items).toEqual([])
    expect(await h.kept()).toEqual([{ ...h.record, state: 'idle', queue: { ...NEXT, held: true }, paused: true }])

    h.setPaused(false)
    await h.reported(SKIPPED)
    expect(session.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true })
    expect(h.prompts).toEqual(['Go on by hand.'])
    // From here on it is the queue of the live Session.
    await vi.waitFor(async () => expect(await h.kept()).toMatchObject([{ state: 'idle', queue: { items: [{ text: 'then the docs' }], held: true } }]), UNTIL)
    expect((await h.kept())[0]).not.toHaveProperty('paused')
    session.sendQueued()
    await vi.waitFor(() => expect(h.prompts).toEqual(['Go on by hand.', 'then the docs']), UNTIL)
  })

  it('an Autopilot Run owns the Orchestrator at the lift: nothing goes into it, the queue waits in the file and comes back held once the Run is over', async () => {
    const h = await startAfterRestart(true, { queue: NEXT })
    // Whether the Harness's hooks run in Claude Code is not this test's: the Run's own check of them is left out.
    const { vendorDriver } = await import('../../src/main/vendors/registry')
    Object.assign(vendorDriver('claude'), { harnessHooks: undefined })
    await h.open()
    await h.orchestrators.setUnattended(PROJECT, true)
    await h.idle()
    expect(h.orchestrator()!.unattended).toBe(true)
    h.setPaused(false)
    await h.reported(`skipped: ${TOOK}; ${QUEUE_WAITS}`)
    expect(h.prompts).toEqual([])
    expect(h.orchestrator()!.queued()).toEqual({ items: [], paused: false })
    expect(await h.kept()).toMatchObject([{ state: 'idle', queue: { ...NEXT, held: true }, paused: true }])

    await h.orchestrators.setUnattended(PROJECT, false)
    await h.reported(QUEUE_BACK)
    expect(h.orchestrator()!.unattended).toBe(false)
    expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true })
    expect(h.prompts).toEqual([])
  })

  it('a Run waits or starts, its Session not taken yet: the same; the stop of the Run brings the queue back', async () => {
    const h = await startAfterRestart(true, { queue: NEXT })
    const session = await h.open()
    const claim = vi.spyOn(h.autopilot, 'claim').mockReturnValue('owns')
    h.setPaused(false)
    await h.reported(`skipped: ${TOOK}; ${QUEUE_WAITS}`)
    expect(session.queued().items).toEqual([])
    claim.mockReturnValue('none')
    ;(h.autopilot as unknown as { deps: { onChange(state: unknown): void } }).deps.onChange({ ...h.autopilot.state(PROJECT), status: 'stopped' })
    await h.reported(QUEUE_BACK)
    expect(session.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true })
    expect(h.prompts).toEqual([])
  })

  const TURNS: [string, LiveSession['queue']][] = [
    ['a turn', { items: [], held: false }],
    ['a turn with a queue', NEXT],
  ]
  for (const [name, queue] of TURNS) {
    it(`${name}, and a Run cut off that waits for a person: it stays in the file at the lift; Discard, and it goes on`, async () => {
      const h = await startAfterRestart(true, { queue })
      const session = await h.open()
      const claim = vi.spyOn(h.autopilot, 'claim').mockReturnValue('cut-off')
      h.setPaused(false)
      await h.reported(CUT_OFF)
      expect(h.prompts).toEqual([])
      expect(session.queued().items).toEqual([])
      expect(await h.kept()).toEqual([{ ...h.record, paused: true }])
      claim.mockReturnValue('none')
      // As discardCutOff tells it.
      ;(h.autopilot as unknown as { deps: { onChange(state: unknown): void } }).deps.onChange({ ...h.autopilot.state(PROJECT), status: 'stopped' })
      await h.reported('continued')
      await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE, ...queue.items.map(({ text }) => text)]), UNTIL)
      await h.idle()
      expect(await h.kept()).toEqual([])
    })

    it(`${name}, and a Run cut off that a person resumes: the Run takes its place, and that is reported`, async () => {
      const h = await startAfterRestart(true, { queue })
      const session = await h.open()
      const claim = vi.spyOn(h.autopilot, 'claim').mockReturnValue('cut-off')
      h.setPaused(false)
      await h.reported(CUT_OFF)
      vi.spyOn(h.autopilot, 'resumeCutOff').mockImplementation(() => {
        claim.mockReturnValue('owns')
        return Promise.resolve(h.autopilot.state(PROJECT))
      })
      const { autopilotHandlers } = await import('../../src/main/ipc/autopilot')
      const { autopilotResume } = await import('../../src/shared/ipc/autopilot')
      const resume = autopilotHandlers(() => h.autopilot).find((handler) => handler.channel === autopilotResume)!
      await resume.handle({ projectId: PROJECT } as never, { event: {} as never })
      await h.reported(`skipped: ${TOOK}${queue.items.length === 0 ? '' : `; ${QUEUE_WAITS}`}`)
      expect(h.prompts).toEqual([])
      expect(session.queued().items).toEqual([])
      expect(await h.kept()).toMatchObject(queue.items.length === 0 ? [] : [{ state: 'idle', queue: { ...NEXT, held: true }, paused: true }])
    })
  }

  for (const other of ["worfy's Terminal", "a process that is not the open Session's own"]) {
    it(`the Session cut off also runs in ${other}: the lift sends nothing, its queue waits`, async () => {
      const h = await startAfterRestart(true, { queue: NEXT })
      const session = await h.open()
      const [entry] = readdirSync(join(home, 'sessions'))
      if (other === "worfy's Terminal") writeFileSync(join(home, 'sessions', '999999.json'), JSON.stringify({ ...(JSON.parse(readFileSync(join(home, 'sessions', entry!), 'utf8')) as object), entrypoint: 'cli' }))
      else pids = []
      h.setPaused(false)
      await vi.waitFor(() => expect(h.reports().at(-1)).toMatch(/^interrupted: it runs in another program/u), UNTIL)
      expect(session.queued().items).toEqual([])
      expect(h.prompts).toEqual([])
      expect(await h.kept()).toMatchObject([{ state: 'idle', queue: { items: NEXT.items, held: true }, paused: true }])
    })
  }

  it('"New Orchestrator Session" on the pause: the Session cut off is no longer its own, and the new one gets no message', async () => {
    const h = await startAfterRestart(true)
    await h.open()
    await h.orchestrators.newConversation(PROJECT)
    await h.idle()
    h.setPaused(false)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual([])
    expect(h.orchestrator()!.queued().items).toEqual([])
    expect(requests.map((request) => request.resume)).toEqual([CLAUDE_SESSION, undefined])
  })

  it('a Session Node started on the pause by hand, and closed: the lift does not start it again', async () => {
    const h = await startAfterRestart(true, { kind: 'session-node' })
    expect(await h.kept()).toEqual([{ ...h.record, paused: true }])
    await h.nodes.start(PROJECT, h.nodeId)
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE]), UNTIL)
    await vi.waitFor(() => expect(registry.list()).toMatchObject([{ state: 'idle' }]), UNTIL)
    registry.get(registry.list()[0]!.sessionId).close()
    await vi.waitFor(() => expect(registry.list()).toEqual([]), UNTIL)
    h.setPaused(false)
    await h.reported(SKIPPED)
    expect(requests).toHaveLength(1)
    expect(h.prompts).toEqual([CONTINUE])
    expect(await h.kept()).toEqual([])
  })

  it('a Session Node nobody started goes on at the lift', async () => {
    const h = await startAfterRestart(true, { kind: 'session-node' })
    h.setPaused(false)
    await h.reported('continued')
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE]), UNTIL)
    expect(requests.map((request) => request.resume)).toEqual([CLAUDE_SESSION])
  })

  it('a Wave an earlier start held for the pause goes at the lift; once a person works in the Orchestrator it is given up, for a later start too', async () => {
    const { changeUpdateState, readUpdateState } = await import('../../src/main/update/state')
    const state = join(data, 'update', 'state.json')
    const held = [{ projectId: PROJECT, epic: 'demo-epic', version: '0.6.0', at: Date.now() - 2 * 60 * 60_000 }]
    const holdWave = (): void => {
      changeUpdateState((before) => ({ ...before, waveHeld: held }), state)
      writeFileSync(join(data, PROJECT, LIVE_SESSIONS_FILE), JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [] }))
    }
    const h = await startAfterRestart(true, { beforeRun: holdWave })
    expect(h.reports()).toEqual([HELD])
    expect(readUpdateState(state).waveHeld).toEqual(held)
    await h.open()
    await h.work('Go on by hand.')
    expect(readUpdateState(state).waveHeld).toEqual([{ ...held[0], settled: true }])
    h.setPaused(false)
    await h.reported(SKIPPED)
    await h.idle()
    expect(h.prompts).toEqual(['Go on by hand.'])
  })

  it('a person works in the Orchestrator before the Wave is held: it is given up as it is held', async () => {
    const { changeUpdateState, readUpdateState } = await import('../../src/main/update/state')
    const state = join(data, 'update', 'state.json')
    const held = [{ projectId: PROJECT, epic: 'demo-epic', version: '0.6.0', at: Date.now() - 60_000 }]
    const h = await startAfterRestart(true, {
      beforeRun: async () => {
        changeUpdateState((before) => ({ ...before, waveHeld: held }), state)
        writeFileSync(join(data, PROJECT, LIVE_SESSIONS_FILE), JSON.stringify({ version: LIVE_SESSIONS_VERSION, sessions: [] }))
        const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
        const { projectStore } = await import('../../src/main/projects/store')
        await sharedOrchestrators().open(PROJECT)
        const observe = registry.observe.bind(registry)
        const sinks: Parameters<typeof observe>[0][] = []
        vi.spyOn(registry, 'observe').mockImplementation((sink) => {
          sinks.push(sink)
          return observe(sink)
        })
        // The moment the pause is asked of the Wave: the person's turn begins right then.
        const paused = projectStore().paused.bind(projectStore())
        vi.spyOn(projectStore(), 'paused').mockImplementation((id) => {
          for (const sink of sinks) sink(sharedOrchestrators().liveSession(PROJECT)!.id, { type: 'prompt', text: 'Go on by hand.', attachments: [] } as never)
          return paused(id)
        })
      },
    })
    expect(h.reports()).toEqual([HELD])
    expect(readUpdateState(state).waveHeld).toEqual([{ ...held[0], settled: true }])
  })

  // worfy-polish ticket 474: "continue <epic>" goes when the agent gets it at once, and counts as gone from then on.

  /** The lines of the chat about "continue <epic>", from now on, over the starts of the test; `registry` as it is then. */
  const epicLines = (): string[] => {
    const lines: string[] = []
    registry.observe((_sessionId, event) => void (event.type === 'notice' && event.text.includes('"continue demo-epic"') && lines.push(event.text)))
    return lines
  }
  const INTERRUPT_LINE = 'worfy: "continue demo-epic" waits, as you interrupted the turn before it: your next message, or "Send queued", takes its place; write "continue demo-epic" to go on with the Epic'
  const TOOK_LINE = 'worfy: "continue demo-epic" was not sent: your message took its place; write "continue demo-epic" to go on with the Epic'
  const STAYS_LINE = 'worfy: "continue demo-epic" does not go by itself after the restart: it waited for your message in the queue, or after your Interrupt; write "continue demo-epic" to go on with the Epic'
  const SENT_LINE = expect.stringMatching(/, sent "continue demo-epic"$/u)
  const STAYED = 'skipped: it waited for a person when worfy went down'
  /** The time a message sent by mistake would take. */
  const aMoment = () => new Promise((done) => setTimeout(done, 100))
  const givenBack = (text: string) => ({ items: [{ id: `back-${text}`, text, attachments: [], beside: true }], paused: true })
  /** The first turn of the fake Codex ends by an interrupt; on Claude any turn does. */
  const interruptible = (): void => {
    const script = join(scratch, 'agent-scripts', 'codex.jsonl')
    const [initialize, initialized, resume, ...turns] = readFileSync(script, 'utf8').trimEnd().split('\n')
    const interrupted = readFileSync(join(FIXTURES, 'codex-scripts', 'interrupt.jsonl'), 'utf8').trimEnd().split('\n')
    const from = interrupted.findIndex((line) => line.includes('"expect":"turn/start"'))
    // The turns after it: those of the script but the first.
    const next = turns.findIndex((line, index) => index > 0 && line.includes('"expect":"turn/start"'))
    writeFileSync(script, [initialize, initialized, resume, ...interrupted.slice(from), ...turns.slice(next), ''].join('\n'))
  }
  /** The pause is lifted while a turn runs or a process starts: until the Epic waits, or has its wave-brief and a moment to be sent by mistake. */
  const liftedInTurn = async (h: { setPaused(value: boolean): unknown; reports(): string[] }): Promise<void> => {
    let asked = false
    stand.brief = () => ((asked = true), Promise.resolve(null))
    h.setPaused(false)
    await vi.waitFor(() => expect(asked || h.reports().includes(TURN_RUNS)).toBe(true), UNTIL)
    await aMoment()
  }
  /** The turn that went on runs, on `vendor`, the pause is lifted, and the Epic waits for its end. */
  const epicWaits = async (vendor: Agent) => {
    const long = await inLongTurn(vendor)
    const lines = epicLines()
    long.h.orchestrator()!.removeQueued(long.id)
    await liftedInTurn(long.h)
    return { ...long, lines }
  }

  for (const vendor of ['claude', 'codex'] as const) {
    it(`the queue comes back held while the turn runs, on ${vendor}: the Epic goes past it at the end of the turn, and the chat says it was sent only then (worfy-polish ticket 474)`, async () => {
      const { h, end, lines, settled } = await epicWaits(vendor)
      h.orchestrator()!.adoptQueue(givenBack('then the docs'))
      expect(settled()).toEqual([false])
      expect(lines).toEqual([])
      end()
      await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, EPIC]), UNTIL)
      expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true })
      expect(lines).toEqual([SENT_LINE])
      await h.idle()
      expect(h.prompts).toEqual([UPDATED, EPIC])
      expect(settled()).toEqual([])
    })

    it(`the pause is lifted while the Orchestrator starts again on ${vendor} and waits for the exit of the process before, its queue held: the Epic goes past that queue once it is up (worfy-polish ticket 474)`, async () => {
      const { h, end, id } = await inLongTurn(vendor)
      h.orchestrator()!.removeQueued(id)
      end()
      await h.idle()
      // The fakes list no hooks of the Harness.
      vi.spyOn(h.orchestrators, 'unattendedRefusal').mockResolvedValue(null)
      await h.orchestrators.setUnattended(PROJECT, true)
      await h.idle()
      let exit = (): void => undefined
      const exited = new Promise<void>((done) => (exit = done))
      vi.spyOn(Session.prototype, 'exited').mockImplementation(() => exited)
      const back = h.orchestrators.setUnattended(PROJECT, false)
      await vi.waitFor(() => expect(h.orchestrator()).toMatchObject({ state: 'starting', unattended: false }), UNTIL)
      h.orchestrator()!.adoptQueue(givenBack('then the docs'))
      await liftedInTurn(h)
      expect(h.prompts).toEqual([UPDATED])
      exit()
      await back
      await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, EPIC]), UNTIL)
      expect(h.orchestrator()!.queued()).toMatchObject({ items: [{ text: 'then the docs' }], paused: true })
      await h.idle()
      expect(h.prompts).toEqual([UPDATED, EPIC])
    })

    it(`the agent dies in the turn the Epic waits for, on ${vendor}: the Epic goes to its next process, once (worfy-polish ticket 474)`, async () => {
      const { h, lines, settled } = await epicWaits(vendor)
      agentDies()
      await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, EPIC]), UNTIL)
      await h.idle()
      expect(h.prompts).toEqual([UPDATED, EPIC])
      expect(lines).toEqual([SENT_LINE])
      expect(settled()).toEqual([])
    })

    it(`a person interrupts the turn the Epic waits for, on ${vendor}: it waits for them, the chat says so once, and their next message takes its place (worfy-polish ticket 474)`, async () => {
      interruptible()
      const { h, end, lines, settled } = await epicWaits(vendor)
      await h.orchestrator()!.interrupt()
      end()
      await h.idle()
      await h.reported(INTERRUPTED)
      h.setPaused(true)
      h.setPaused(false)
      await aMoment()
      expect(h.prompts).toEqual([UPDATED])
      expect(lines).toEqual([INTERRUPT_LINE])
      expect(settled()).toEqual([true])
      await h.work('Fix the login page instead.')
      await aMoment()
      expect(h.prompts).toEqual([UPDATED, 'Fix the login page instead.'])
      expect(lines).toEqual([INTERRUPT_LINE])
      expect(settled()).toEqual([true])
      // With that message the Interrupt is answered: it does not hold the Epic of a later Update, nor after a restart.
      const { heldWaves } = await import('../../src/main/update/wave-boundary')
      const { updateStateFile } = await import('../../src/main/update/state')
      expect(heldWaves(updateStateFile())).toEqual([expect.not.objectContaining({ outrun: true })])
      await secondUpdateFails()
      await vi.waitFor(() => expect(h.prompts.at(-1)).toMatch(/^worfy was not updated to 0\.8\.0; continue demo-epic\./u), UNTIL)
    })
  }

  it('a person interrupts the turn in a paused Project, no message queued, and worfy dies: the next start sends no Epic and says so once, the one after says nothing (worfy-polish ticket 474)', async () => {
    const { h, end, id } = await inLongTurn('claude')
    h.orchestrator()!.removeQueued(id)
    await h.orchestrator()!.interrupt()
    end()
    await h.idle()
    await crash()
    const lines = epicLines()
    const next = await startAfterRestart(false, { state: 'idle', beforeRun: withRunKnown })
    await next.reported(STAYED)
    await vi.waitFor(() => expect(lines).toEqual([STAYS_LINE]), UNTIL)
    await crash()
    const last = await startAfterRestart(false, { state: 'idle', beforeRun: withRunKnown })
    await last.reported('skipped: it was decided already, during the pause or at its lift')
    await last.open()
    await aMoment()
    expect([...next.prompts, ...last.prompts]).toEqual([])
    expect(lines).toEqual([STAYS_LINE])
  })

  it('a person interrupts the turn, and takes the message they had queued out: the Epic still waits for them, and the chat promises nothing else (worfy-polish ticket 474)', async () => {
    const { h, end, id, settled } = await inLongTurn('claude')
    const lines = epicLines()
    h.setPaused(false)
    await h.reported(OUTRUN)
    await h.orchestrator()!.interrupt()
    end()
    await h.idle()
    await h.reported(INTERRUPTED)
    h.orchestrator()!.removeQueued(id)
    await aMoment()
    expect(h.prompts).toEqual([UPDATED])
    // Nor does a message of worfy's own answer for them.
    await h.work('continue', { own: true })
    await aMoment()
    expect(settled()).toEqual([true])
    expect(h.prompts).toEqual([UPDATED, 'continue'])
    expect(lines).toEqual([INTERRUPT_LINE])
  })

  it('a person interrupted a turn before an Update lets the Wave go: that is no answer to it, and the Epic goes (worfy-polish ticket 474)', async () => {
    const { h, letGo } = await withOldNote()
    const end = longTurn()
    h.orchestrator()!.send('Wave 3')
    await h.orchestrator()!.interrupt()
    end()
    await h.idle()
    letGo()
    await vi.waitFor(() => expect(h.prompts.slice(3)).toEqual(['Wave 3', CONTINUE_07]), UNTIL)
  })

  for (const paused of [false, true]) {
    it(`worfy dies while the message of a person holds the Epic, and they take it out after the start${paused ? ', in a paused Project' : ''}: the Epic does not go, and the chat has said so (worfy-polish ticket 474)`, async () => {
      const { h, end } = await inLongTurn('claude')
      h.setPaused(false)
      await h.reported(OUTRUN)
      const queue = { ...(await h.kept())[0]!.queue, held: true }
      await crash()
      end()
      const lines = epicLines()
      const endNext = longTurn()
      const next = await startAfterRestart(paused, { state: paused ? 'busy' : 'idle', beforeRun: withRunKnown, queue })
      if (paused) {
        await next.reported(HELD)
        expect(next.orchestrator()).toBeNull()
        expect(lines).toEqual([])
        next.setPaused(false)
      }
      // At once, also while the turn cut off goes on: they may take the message out right now.
      await next.reported(STAYED)
      await vi.waitFor(() => expect(lines).toEqual([STAYS_LINE]), UNTIL)
      next.orchestrator()!.removeQueued(next.orchestrator()!.queued().items[0]!.id)
      endNext()
      await next.idle()
      await aMoment()
      expect(next.prompts).toEqual(paused ? [WENT_ON] : [])
      expect(lines).toEqual([STAYS_LINE])
    })
  }

  it('a message of a person holds the Epic, a second Update tells the Orchestrator to finish its Wave, and fails too: the message holds that Epic as well, and taking it out lets it go (worfy-polish ticket 474)', async () => {
    const { waveBoundaryText } = await import('../../src/shared/agent/continue-plan')
    const { h, letGo, queued, waves } = await withOldNote()
    const end = longTurn()
    h.orchestrator()!.send('Wave 3')
    letGo()
    await h.reported(TURN_RUNS)
    h.orchestrator()!.send(STOP)
    end()
    await vi.waitFor(() => expect(h.reports()).toContain(OUTRUN), UNTIL)
    await h.work(waveBoundaryText('0.8.0'), { own: true, update: '0.8.0' })
    await h.reported(SKIPPED)
    // Their message still waits: a restart now would find it in the queue given back.
    expect(waves()).toMatchObject([{ version: '0.7.0', settled: true, outrun: true }])
    const before = h.reports().length
    await secondUpdateFails()
    await vi.waitFor(() => expect(h.reports().slice(before)).toContain(OUTRUN), UNTIL)
    expect(waves()).toMatchObject([{ version: '0.8.0', settled: true, outrun: true }])
    await aMoment()
    expect(h.prompts.slice(3)).toEqual(['Wave 3', waveBoundaryText('0.8.0')])
    h.orchestrator()!.removeQueued(queued().items.at(-1)!.id)
    await vi.waitFor(() => expect(h.prompts.at(-1)).toMatch(/^worfy was not updated to 0\.8\.0; continue demo-epic\./u), UNTIL)
    expect(queued()).toMatchObject({ items: [{ text: NOTE }], paused: true })
  })

  it('a message of a person holds the Epic, a second Update tells the Orchestrator to finish its Wave, and they take the message out: a restart does not take the Epic for held by them (worfy-polish ticket 474)', async () => {
    const { waveBoundaryText } = await import('../../src/shared/agent/continue-plan')
    const { h, letGo, queued, waves } = await withOldNote()
    const end = longTurn()
    h.orchestrator()!.send('Wave 3')
    letGo()
    await h.reported(TURN_RUNS)
    h.orchestrator()!.send(STOP)
    end()
    await vi.waitFor(() => expect(h.reports()).toContain(OUTRUN), UNTIL)
    await h.work(waveBoundaryText('0.8.0'), { own: true, update: '0.8.0' })
    await h.reported(SKIPPED)
    h.orchestrator()!.removeQueued(queued().items.at(-1)!.id)
    // Nobody holds it any more: the restart into 0.8.0 is free to bring the Epic.
    expect(waves()).toEqual([expect.not.objectContaining({ outrun: true })])
  })

  // What bin/profile says of `github.account`, the logins gh has, and whether the wave-brief runs with the token.
  const ACCOUNTS = [
    ['a Profile that names an account: with its token', "console.log('dev-demo')", 'dev-demo', true],
    ['a Profile that could not be read: as gh\'s own account, and the Epic goes', "console.error('registry is broken: gh' + 'p_' + 'a'.repeat(36)); process.exit(1)", 'dev-demo', false],
    ['an account gh has no login for: as gh\'s own, and the Epic goes', "console.log('dev-demo')", 'dev-other', false],
  ] as const
  for (const [title, profile, login, withToken] of ACCOUNTS) {
    it(`the wave-brief after an Update asks gh as the Project's account (worfy-polish ticket 484): ${title}`, async () => {
      const token = ['tok', 'of', login].join('-')
      const gh = ghWorld(join(scratch, 'gh'), { accounts: [{ login, token }] })
      for (const [name, value] of Object.entries(gh.env)) vi.stubEnv(name, value)
      vi.stubEnv('WORFY_GH', gh.command)
      const bin = join(home, 'bin')
      mkdirSync(bin)
      writeFileSync(join(bin, 'epic-status'), '')
      writeFileSync(join(bin, 'profile'), `if (!process.argv.includes('github.account')) process.exit(4)\nif (process.argv[process.argv.indexOf('-C') + 1] !== ${JSON.stringify(join(scratch, 'repo'))}) process.exit(4)\n${profile}\n`)
      const config = join(scratch, 'config.json')
      writeFileSync(config, '{}')
      stand.scriptEnv = { CLAUDE_GATE_CONFIG: config }
      const asked: { root: string; epic: string; token: string | undefined }[] = []
      stand.brief = (_bin, root, epic, env) => {
        asked.push({ root, epic, token: env.GH_TOKEN })
        return Promise.resolve('the brief')
      }
      waveRestarted(true)
      const lines = epicLines()
      const h = await startAfterRestart(false, { state: 'idle', beforeRun: withRunKnown })
      await vi.waitFor(() => expect(h.prompts).toEqual([EPIC]), UNTIL)
      expect(h.prompts[0]).toContain('the brief')
      expect(asked).toMatchObject([{ root: join(scratch, 'repo'), epic: 'demo-epic' }])
      expect(asked[0]!.token === token).toBe(withToken)
      const said = JSON.stringify([h.prompts, lines, vi.mocked(console.warn).mock.calls])
      expect(said).not.toContain(token)
      expect(said).not.toContain('a'.repeat(36))
      expect(said.includes("the wave-brief of demo-epic asks gh as gh's own account")).toBe(!withToken)
    })
  }

  it('the pause is pressed while worfy gets the wave-brief: the Orchestrator is not opened before the lift (worfy-polish ticket 474)', async () => {
    waveRestarted(true)
    stand.brief = async () => {
      stand.brief = null
      const { projectStore } = await import('../../src/main/projects/store')
      projectStore().setPaused(PROJECT, true)
      return null
    }
    const h = await startAfterRestart(false, { state: 'idle', beforeRun: withRunKnown })
    expect(h.reports()).toContain(HELD)
    expect(h.orchestrator()).toBeNull()
    h.setPaused(false)
    await vi.waitFor(() => expect(h.prompts).toEqual([EPIC]), UNTIL)
  })

  it('the pause is pressed while the Orchestrator opens for the Epic: nothing goes before the lift (worfy-polish ticket 474)', async () => {
    waveRestarted(true)
    const lines = epicLines()
    const h = await startAfterRestart(false, {
      state: 'idle',
      beforeRun: async () => {
        await withRunKnown()
        const orchestrators = (await import('../../src/main/agent/app-orchestrators')).sharedOrchestrators()
        const { projectStore } = await import('../../src/main/projects/store')
        const openSession = orchestrators.openSession.bind(orchestrators)
        vi.spyOn(orchestrators, 'openSession').mockImplementationOnce(async (projectId) => {
          const session = await openSession(projectId)
          projectStore().setPaused(PROJECT, true)
          return session
        })
      },
    })
    expect(h.reports()).toContain(HELD)
    await aMoment()
    expect([h.prompts, lines]).toEqual([[], []])
    const { readUpdateState } = await import('../../src/main/update/state')
    // What did not go does not count against the two within the hour.
    expect(readUpdateState(join(data, 'update', 'state.json')).waveContinued).toEqual([])
    h.setPaused(false)
    await vi.waitFor(() => expect(h.prompts).toEqual([EPIC]), UNTIL)
  })

  it('a message of a person holds the Epic, and the restart into a second Update installs nothing: no Epic goes past the message given back, and the chat says so (worfy-polish ticket 474)', async () => {
    waveRestarted(false)
    const { holdWave, heldWaves } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    const lines = epicLines()
    const h = await startAfterRestart(false, {
      state: 'idle',
      queue: { items: [{ text: STOP, files: [], images: [] }], held: true },
      beforeRun: async () => (await withRunKnown(), holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.5.0', at: Date.now() - 20 * 60_000, failed: true, settled: true, outrun: true })),
    })
    await h.reported(STAYED)
    await vi.waitFor(() => expect(lines).toEqual([STAYS_LINE]), UNTIL)
    await aMoment()
    expect(h.prompts).toEqual([])
    expect(heldWaves(updateStateFile())).toMatchObject([{ version: '0.6.0', settled: true }])
  })

  /** The wait for 0.8.0 with this Project told of it in its Wave of `epic`, its build failed by now. */
  const secondUpdateFails = async (epic = 'demo-epic') => {
    const { WaveBoundary } = await import('../../src/main/update/wave-boundary')
    const { changeUpdateState, updateStateFile } = await import('../../src/main/update/state')
    const { wavesGoOn } = await import('../../src/main/agent/app-orchestrators')
    changeUpdateState((state) => ({
      ...state,
      build: { phase: 'failed', sha: 'c'.repeat(40), version: '0.9.0' },
      waveBoundary: { sha: 'b'.repeat(40), version: '0.8.0', at: new Date().toISOString(), projects: [{ projectId: PROJECT, epic }], expired: false },
    }))
    await new WaveBoundary({ stateFile: updateStateFile, enabled: () => true, projects: () => Promise.resolve([]), send: () => Promise.resolve(), restart: () => Promise.reject(new Error('no restart in this test')), goOn: wavesGoOn }).check()
  }

  it('a message of a person holds the Epic, and a second Update has failed by the next start: no Epic goes past the message given back, and the chat says so (worfy-polish ticket 474)', async () => {
    const { holdWave, heldWaves } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    const lines = epicLines()
    const h = await startAfterRestart(false, {
      state: 'idle',
      queue: { items: [{ text: STOP, files: [], images: [] }], held: true },
      beforeRun: async () => {
        await withRunKnown()
        holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now() - 60_000, failed: true, settled: true, outrun: true })
        await secondUpdateFails()
      },
    })
    await h.reported(STAYED)
    await vi.waitFor(() => expect(lines).toEqual([STAYS_LINE]), UNTIL)
    await aMoment()
    expect(h.prompts).toEqual([])
    expect(heldWaves(updateStateFile())).toMatchObject([{ version: '0.8.0', settled: true }])
  })

  for (const sent of [false, true]) {
    it(`a message of a person holds the Epic, a second Update fails, and the message ${sent ? 'went' : 'was taken out'} meanwhile: the Epic of that Update goes (worfy-polish ticket 474)`, async () => {
      const { h, end, id } = await inLongTurn('claude')
      h.setPaused(false)
      await h.reported(OUTRUN)
      if (sent) {
        end()
        await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, STOP]), UNTIL)
        await h.idle()
      } else {
        h.setPaused(true)
        h.orchestrator()!.removeQueued(id)
      }
      await secondUpdateFails()
      h.setPaused(false)
      end()
      await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, ...(sent ? [STOP] : []), expect.stringMatching(/^worfy was not updated to 0\.8\.0; continue demo-epic\./u)]), UNTIL)
      await h.idle()
      expect(h.prompts).toHaveLength(sent ? 3 : 2)
    })
  }

  for (const ended of [false, true]) {
    it(`a person writes while worfy gets the wave-brief, and their turn ${ended ? 'has ended' : 'runs'} when it is there: the Epic does not go, and the chat says so (worfy-polish ticket 474)`, async () => {
      const { h, letGo, waves } = await withOldNote()
      const lines = epicLines()
      let brief = (): void => undefined
      stand.brief = () => new Promise((done) => (brief = () => done('a brief')))
      const asked = vi.spyOn(stand as { brief: NonNullable<typeof stand.brief> }, 'brief')
      letGo()
      await vi.waitFor(() => expect(asked).toHaveBeenCalled(), UNTIL)
      const end = longTurn()
      expect(h.orchestrator()!.send(STOP)).toBe('sent')
      if (ended) {
        end()
        await h.idle()
      }
      brief()
      await h.reported(SKIPPED)
      end()
      await h.idle()
      await aMoment()
      expect(h.prompts.slice(3)).toEqual([STOP])
      expect(lines).toEqual([TOOK_LINE])
      expect(waves()).toMatchObject([{ settled: true }])
    })
  }

  it('worfy dies between the count of the continuation and its message: the next start sends it, once, and the one after does not (worfy-polish ticket 474)', async () => {
    waveRestarted(true)
    const state = join(data, 'update', 'state.json')
    let atDeath = ''
    const first = await startAfterRestart(false, {
      state: 'idle',
      beforeRun: async () => {
        await withRunKnown()
        const orchestrators = (await import('../../src/main/agent/app-orchestrators')).sharedOrchestrators()
        const openSession = orchestrators.openSession.bind(orchestrators)
        vi.spyOn(orchestrators, 'openSession').mockImplementation((projectId) => {
          atDeath = readFileSync(state, 'utf8')
          return openSession(projectId)
        })
      },
    })
    await vi.waitFor(() => expect(first.prompts).toEqual([EPIC]), UNTIL)
    expect(JSON.parse(atDeath)).toMatchObject({ waveContinued: [{ projectId: PROJECT }] })
    await crash()
    writeFileSync(state, atDeath)
    for (const prompts of [[EPIC], []]) {
      const next = await startAfterRestart(false, { state: 'idle', beforeRun: withRunKnown })
      await next.open()
      await aMoment()
      expect(next.prompts).toEqual(prompts)
      await crash()
    }
  })

  it('the turn waits for an answer to a permission request as an Update lets the Wave go: it runs all the same, and the Epic waits for its end (worfy-polish ticket 474)', async () => {
    const script = join(scratch, 'agent-scripts', 'turns.jsonl')
    const ask = '{"fake": "permission", "toolName": "Bash", "toolUseId": "toolu_474", "input": {"command": "mkdir build"}}\n'
    // A checkout on Windows ends its lines with CRLF.
    const [first, ...others] = readFileSync(script, 'utf8').replaceAll('\r\n', '\n').split('{"fake": "wait_message"}\n').slice(1)
    writeFileSync(script, [first!, others[0]!.replace('{"fake": "wait_release"', `${ask}{"fake": "wait_release"`), ...others.slice(1)].map((turn) => `{"fake": "wait_message"}\n${turn}`).join(''))
    const h = await startAfterRestart(false)
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE]), UNTIL)
    await h.idle()
    const { wavesGoOn } = await import('../../src/main/agent/app-orchestrators')
    const { holdWave } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    await h.orchestrator()!.configure({ permissionMode: 'default' })
    h.orchestrator()!.send('Wave 1')
    await vi.waitFor(() => expect(h.orchestrator()!.state).toBe('needs_permission'), UNTIL)
    holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now(), failed: true })
    wavesGoOn([PROJECT])
    await h.reported(TURN_RUNS)
    expect(h.orchestrator()!.queued().items).toEqual([])
    const request = h.orchestrator()!.openRequests()[0]!
    h.orchestrator()!.answerPermission(request.requestId, 'allow')
    await vi.waitFor(() => expect(h.prompts).toEqual([CONTINUE, 'Wave 1', CONTINUE_07]), UNTIL)
  })

  // Only a person holds the Wave over a restart: the word of a newer Update and a message of a Run in the queue do not.

  const continueOf = (version: string, updated: boolean) => expect.stringContaining(`worfy ${updated ? 'updated' : 'was not updated'} to ${version}; continue demo-epic.`)
  const wordOf = async (version: string): Promise<string> => (await import('../../src/shared/agent/continue-plan')).waveBoundaryText(version)
  const wavesKept = async () => {
    const { heldWaves } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    return () => heldWaves(updateStateFile()).map(({ settled, outrun }) => ({ settled: settled === true, outrun: outrun === true }))
  }
  /** The Epic of 0.6.0 waits for the end of the turn that went on, and the word of 0.8.0 waits in the queue. */
  const wordWaits = async () => {
    const long = await epicWaits('claude')
    const word = await wordOf('0.8.0')
    expect(long.h.orchestrator()!.send(word, [], { own: true, update: '0.8.0' })).toBe('queued')
    return { ...long, word, waves: await wavesKept() }
  }

  for (const failed of [false, true]) {
    it(`the word of a newer Update waits in the queue behind the turn, and worfy ${failed ? 'crashes; that build has failed by the next start' : 'restarts into that Update by "Restart now"'}: the Epic goes once, and the chat says nothing of a person (worfy-polish ticket 474)`, async () => {
      const { h, end, lines, waves } = await wordWaits()
      expect(waves()).toEqual([{ settled: true, outrun: false }])
      expect(lines).toEqual([])
      const queue = (await h.kept())[0]!.queue
      expect(queue.items).toHaveLength(1)
      await crash()
      end()
      if (!failed) waveRestarted(true, '0.8.0', Date.now())
      const told = epicLines()
      const next = await startAfterRestart(false, { queue, beforeRun: async () => (await withRunKnown(), failed ? secondUpdateFails() : undefined) })
      await vi.waitFor(() => expect(next.prompts).toEqual([WENT_ON, continueOf('0.8.0', !failed)]), UNTIL)
      await next.idle()
      expect(told).toEqual([SENT_LINE])
      await crash()
      const last = await startAfterRestart(false, { state: 'idle', beforeRun: withRunKnown })
      await last.open()
      await aMoment()
      expect(last.prompts).toEqual([])
      expect(told).toEqual([SENT_LINE])
    })
  }

  it('the word of a newer Update and a message of a person wait in the queue: the person holds the Epic while theirs is there, over a restart too (worfy-polish ticket 474)', async () => {
    const { h, end, waves } = await wordWaits()
    h.orchestrator()!.send(STOP)
    const idOf = (text: string): string => h.orchestrator()!.queued().items.find((item) => item.text === text)!.id
    expect(waves()).toEqual([{ settled: true, outrun: true }])
    h.orchestrator()!.removeQueued(idOf(STOP))
    expect(waves()).toEqual([{ settled: true, outrun: false }])
    h.orchestrator()!.send(STOP)
    expect(waves()).toEqual([{ settled: true, outrun: true }])
    const queue = (await h.kept())[0]!.queue
    await crash()
    end()
    waveRestarted(true, '0.8.0', Date.now())
    const next = await startAfterRestart(false, { state: 'idle', queue: { ...queue, held: true }, beforeRun: withRunKnown })
    await next.reported(STAYED)
    await aMoment()
    expect(next.prompts).toEqual([])
    expect(next.orchestrator()!.queued()).toMatchObject({ items: [{ text: STOP }], paused: true })
  })

  it('the word of a newer Update is taken out of the queue: the Epic goes at the end of the turn (worfy-polish ticket 474)', async () => {
    const { h, end, waves } = await wordWaits()
    h.orchestrator()!.removeQueued(h.orchestrator()!.queued().items[0]!.id)
    expect(waves()).toEqual([{ settled: false, outrun: false }])
    end()
    await vi.waitFor(() => expect(h.prompts).toEqual([UPDATED, EPIC]), UNTIL)
  })

  it('a message of a person holds the Epic past the word of one Update, and they take it out while the word of the next one waits: the restart into that one does not take the Epic for held by them (worfy-polish ticket 474)', async () => {
    const { h, letGo, queued } = await withOldNote()
    const waves = await wavesKept()
    const end = longTurn()
    h.orchestrator()!.send('Wave 3')
    letGo()
    await h.reported(TURN_RUNS)
    h.orchestrator()!.send(STOP)
    end()
    await vi.waitFor(() => expect(h.reports()).toContain(OUTRUN), UNTIL)
    await h.work(await wordOf('0.8.0'), { own: true, update: '0.8.0' })
    await h.reported(SKIPPED)
    const endNext = longTurn()
    h.orchestrator()!.send('continue', [], { own: true })
    h.orchestrator()!.send(await wordOf('0.9.0'), [], { own: true, update: '0.9.0' })
    expect(waves()).toEqual([{ settled: true, outrun: true }])
    h.orchestrator()!.removeQueued(queued().items.find((item) => item.text === STOP)!.id)
    expect(waves()).toEqual([{ settled: true, outrun: false }])
    endNext()
  })

  it('a message of a Run waits in the queue, and worfy crashes: it is not in the queue given back, and the Epic goes at the next start (worfy-polish ticket 474)', async () => {
    const { h, end, lines } = await epicWaits('claude')
    const waves = await wavesKept()
    expect(h.orchestrator()!.send('Wave 2', [], { own: true, run: 'run-1' })).toBe('queued')
    expect(waves()).toEqual([{ settled: false, outrun: false }])
    const queue = (await h.kept())[0]!.queue
    expect(queue.items).toEqual([])
    await crash()
    end()
    const next = await startAfterRestart(false, { queue, beforeRun: withRunKnown })
    await vi.waitFor(() => expect(next.prompts).toEqual([WENT_ON, EPIC]), UNTIL)
    expect(lines).toEqual([SENT_LINE])
  })

  for (const held of [false, true]) {
    it(`the word of an Update waits in the queue${held ? ', held behind an old note' : ''}, and the Wave of a later Update is let go: that word does not hold it (worfy-polish ticket 474)`, async () => {
      const { h, letGo, queued, waves } = await withOldNote()
      if (!held) h.orchestrator()!.removeQueued(queued().items[0]!.id)
      const lines = epicLines()
      const end = longTurn()
      h.orchestrator()!.send('Wave 3')
      letGo()
      await h.reported(TURN_RUNS)
      const word = await wordOf('0.8.0')
      h.orchestrator()!.send(word, [], { own: true, update: '0.8.0' })
      expect(waves()).toMatchObject([{ version: '0.7.0', settled: true }])
      expect(h.orchestrator()!.queuedMarks().at(-1)).toMatchObject({ update: '0.8.0', held })
      letGo('0.9.0')
      end()
      await vi.waitFor(() => expect(h.prompts.slice(3)).toEqual(['Wave 3', ...(held ? [] : [word]), continueOf('0.9.0', false)]), UNTIL)
      expect(lines).toEqual([SENT_LINE])
    })
  }

  it('a message of a Run waits behind an old note while a Wave waits, and the Wave of a later Update is let go: only what a person wrote holds that one too (worfy-polish ticket 481)', async () => {
    const { h, letGo, waves } = await withOldNote()
    const end = longTurn()
    h.orchestrator()!.send('Wave 3')
    letGo()
    await h.reported(TURN_RUNS)
    h.orchestrator()!.send('Wave 4', [], { own: true, run: 'run-1' })
    expect(h.orchestrator()!.queuedMarks()).toMatchObject([{ held: true }, { run: true, held: true }])
    // Asked while that message waits.
    const before = h.reports().length
    h.setPaused(true)
    h.setPaused(false)
    await vi.waitFor(() => expect(h.reports().slice(before)).toContain(OUTRUN), UNTIL)
    letGo('0.9.0')
    end()
    await vi.waitFor(() => expect(h.prompts.slice(3)).toEqual(['Wave 3', continueOf('0.9.0', false)]), UNTIL)
    expect(waves()).toEqual([])
  })

  for (const theirs of [false, true]) {
    it(`a person held the Epic when worfy went down, the Project is paused, and an Update lets a Wave of another Epic go before the lift: ${theirs ? 'they hold that one too, and the chat names it' : 'they had written since, and that one goes'} (worfy-polish ticket 474)`, async () => {
      const { holdWave, heldWaves } = await import('../../src/main/update/wave-boundary')
      const { updateStateFile } = await import('../../src/main/update/state')
      const h = await startAfterRestart(true, {
        state: 'idle',
        beforeRun: async () => (await withRunKnown(), holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now() - 60_000, failed: true, settled: true, outrun: true })),
      })
      await h.reported(HELD)
      if (!theirs) {
        await h.open()
        await h.work('Fix the login page.')
      }
      const notices: string[] = []
      registry.observe((_sessionId, event) => void (event.type === 'notice' && notices.push(event.text)))
      await secondUpdateFails('other-epic')
      expect(heldWaves(updateStateFile())).toMatchObject([{ epic: 'other-epic', version: '0.8.0' }])
      h.setPaused(false)
      if (theirs) {
        await h.reported(STAYED)
        await vi.waitFor(() => expect(notices).toEqual([STAYS_LINE.replaceAll('demo-epic', 'other-epic')]), UNTIL)
        expect(h.prompts).toEqual([])
        expect(heldWaves(updateStateFile())).toMatchObject([{ epic: 'other-epic', version: '0.8.0', settled: true }])
      } else {
        await vi.waitFor(() => expect(h.prompts).toEqual(['Fix the login page.', expect.stringMatching(/^worfy was not updated to 0\.8\.0; continue other-epic\./u)]), UNTIL)
        await vi.waitFor(() => expect(heldWaves(updateStateFile())).toEqual([]), UNTIL)
      }
    })
  }

  for (const by of ['message', 'interrupt'] as const) {
    it(`a person held the Epic when worfy went down and went on in the paused Project, an Update lets a Wave go, and they hold that one by ${by === 'message' ? 'a second message' : 'an Interrupt'}: at the lift the chat promises one thing, and ${by === 'message' ? 'taking the message out lets the Epic go' : 'their next message takes its place'} (worfy-polish ticket 481)`, async () => {
      const { holdWave, heldWaves } = await import('../../src/main/update/wave-boundary')
      const { updateStateFile } = await import('../../src/main/update/state')
      const h = await startAfterRestart(true, {
        state: 'idle',
        beforeRun: async () => (await withRunKnown(), holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now() - 60_000, failed: true, settled: true, outrun: true })),
      })
      await h.reported(HELD)
      await h.open()
      const end = longTurn()
      h.orchestrator()!.send('Fix the login page.')
      await vi.waitFor(() => expect(h.prompts).toEqual(['Fix the login page.']), UNTIL)
      const lines = epicLines()
      await secondUpdateFails()
      if (by === 'message') h.orchestrator()!.send(STOP)
      else {
        await h.orchestrator()!.interrupt()
        end()
      }
      const line = by === 'message' ? HELD_LINE : INTERRUPT_LINE
      await vi.waitFor(() => expect(lines).toEqual([line]), UNTIL)
      const before = h.reports().length
      h.setPaused(false)
      await vi.waitFor(() => expect(h.reports().length).toBeGreaterThan(before), UNTIL)
      await aMoment()
      expect(lines).toEqual([line])
      expect(new Set(h.reports().slice(before))).toEqual(new Set([by === 'message' ? OUTRUN : INTERRUPTED]))
      expect(heldWaves(updateStateFile())).toMatchObject([{ version: '0.8.0', settled: true, outrun: true }])
      if (by === 'message') h.orchestrator()!.removeQueued(h.orchestrator()!.queued().items[0]!.id)
      end()
      await h.idle()
      if (by === 'message') {
        await vi.waitFor(() => expect(h.prompts).toEqual(['Fix the login page.', continueOf('0.8.0', false)]), UNTIL)
        expect(lines).toEqual([line, SENT_LINE])
        return
      }
      await h.work('Now the docs.')
      await aMoment()
      expect(h.prompts).toEqual(['Fix the login page.', 'Now the docs.'])
      expect(lines).toEqual([line])
    })
  }

  for (const then of ['comes', 'fails', 'expired'] as const) {
    const ends = { comes: 'the chat says nothing at the lift, and the Epic goes once, after the restart into that Update', fails: 'the chat says nothing at the lift, and the Epic goes once, as that Update fails', expired: 'its 3 hours are over before the lift, so nothing continues the Epic, and the chat says that it does not go by itself' }
    it(`a person held the Epic when worfy went down, an Update lets a Wave go in the paused Project, they take their message out, and the next Update takes that Wave into its wait: ${ends[then]} (worfy-polish ticket 484)`, async () => {
      const { holdWave, heldWaves, WaveBoundary } = await import('../../src/main/update/wave-boundary')
      const { changeUpdateState, readUpdateState, updateStateFile } = await import('../../src/main/update/state')
      const h = await startAfterRestart(true, {
        state: 'idle',
        beforeRun: async () => (await withRunKnown(), holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now() - 60_000, failed: true, settled: true, outrun: true })),
      })
      await h.reported(HELD)
      await h.open()
      const end = longTurn()
      h.orchestrator()!.send('Fix the login page.')
      await vi.waitFor(() => expect(h.prompts).toEqual(['Fix the login page.']), UNTIL)
      const lines = epicLines()
      await secondUpdateFails()
      h.orchestrator()!.send(STOP)
      await vi.waitFor(() => expect(lines).toEqual([HELD_LINE]), UNTIL)
      h.orchestrator()!.removeQueued(h.orchestrator()!.queued().items[0]!.id)
      const build = (phase: 'ready' | 'failed') => changeUpdateState((state) => ({ ...state, build: { phase, sha: 'd'.repeat(40), version: '0.9.0' } }))
      // Of the start under way: each one loads the module anew.
      const { wavesGoOn } = await import('../../src/main/agent/app-orchestrators')
      let expire = (): void => undefined
      const boundary = new WaveBoundary({ stateFile: updateStateFile, enabled: () => true, projects: () => Promise.resolve([]), send: () => Promise.resolve(), restart: () => new Promise(() => undefined), timer: (due) => ((expire = due), () => undefined), goOn: wavesGoOn })
      build('ready')
      await boundary.check()
      expect(readUpdateState(updateStateFile())).toMatchObject({ waveBoundary: { version: '0.9.0', projects: [{ projectId: PROJECT, epic: 'demo-epic' }] }, waveHeld: [] })
      end()
      await h.idle()
      if (then === 'expired') expire()

      const before = h.reports().length
      h.setPaused(false)
      await vi.waitFor(() => expect(h.reports().length).toBeGreaterThan(before), UNTIL)
      await aMoment()
      if (then === 'expired') {
        expect(readUpdateState(updateStateFile()).waveBoundary).toMatchObject({ expired: true })
        expect(lines).toEqual([HELD_LINE, STAYS_LINE])
        expect(h.prompts).toEqual(['Fix the login page.'])
        return
      }
      expect(lines).toEqual([HELD_LINE])
      expect(h.prompts).toEqual(['Fix the login page.'])
      expect(heldWaves(updateStateFile())).toEqual([])
      if (then === 'comes') {
        await crash()
        waveRestarted(true, '0.9.0', Date.now())
        const next = await startAfterRestart(false, { state: 'idle', beforeRun: withRunKnown })
        await vi.waitFor(() => expect(next.prompts).toEqual([continueOf('0.9.0', true)]), UNTIL)
        await aMoment()
        expect(next.prompts).toHaveLength(1)
      } else {
        build('failed')
        await boundary.check()
        await vi.waitFor(() => expect(h.prompts).toEqual(['Fix the login page.', continueOf('0.9.0', false)]), UNTIL)
        await aMoment()
        expect(h.prompts).toHaveLength(2)
      }
      expect(lines).toEqual([HELD_LINE, SENT_LINE])
    })
  }

  it('a person held the Epic when worfy went down, and the next Update tells the Orchestrator of the paused Project to finish its Wave: the Wave is still kept, so the lift says that the Epic does not go by itself (worfy-polish ticket 493)', async () => {
    const { boundaryWaits, holdWave, heldWaves, WaveBoundary } = await import('../../src/main/update/wave-boundary')
    const { changeUpdateState, updateStateFile } = await import('../../src/main/update/state')
    const lines = epicLines()
    const h = await startAfterRestart(true, {
      state: 'idle',
      beforeRun: async () => (await withRunKnown(), holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now() - 60_000, failed: true, settled: true, outrun: true })),
    })
    await h.reported(HELD)
    changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha: 'd'.repeat(40), version: '0.9.0' } }))
    await new WaveBoundary({ stateFile: updateStateFile, enabled: () => true, projects: () => Promise.resolve([{ projectId: PROJECT, epic: 'demo-epic' }]), send: () => Promise.resolve(), restart: () => new Promise(() => undefined), timer: () => () => undefined }).check()
    expect(boundaryWaits(updateStateFile(), PROJECT)).toBe(true)
    expect(heldWaves(updateStateFile())).toMatchObject([{ version: '0.7.0', outrun: true }])
    h.setPaused(false)
    await h.reported(STAYED)
    await vi.waitFor(() => expect(lines).toEqual([STAYS_LINE]), UNTIL)
    expect(h.prompts).toEqual([])
  })

  for (const paused of [false, true]) {
    for (const state of ['idle', 'busy'] as const) it(`a person held the Epic when worfy went down, and the Orchestrator, ${state === 'busy' ? 'cut off in a turn' : 'idle then'}, does not open at ${paused ? 'the lift' : 'the start'}: the next start says that the Epic does not go by itself, the one after nothing (worfy-polish ticket 474)`, async () => {
      const { holdWave } = await import('../../src/main/update/wave-boundary')
      const { updateStateFile } = await import('../../src/main/update/state')
      const lines = epicLines()
      const refuses = async (): Promise<void> => {
        await withRunKnown()
        const orchestrators = (await import('../../src/main/agent/app-orchestrators')).sharedOrchestrators()
        vi.spyOn(orchestrators, 'openSession').mockRejectedValue(new Error('no agent here'))
        holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now() - 60_000, failed: true, settled: true, outrun: true })
      }
      const h = await startAfterRestart(paused, { state, beforeRun: refuses })
      if (paused) {
        await h.reported(HELD)
        h.setPaused(false)
      }
      // Where the turn cut off did not go on either, nothing is opened for the word of the Epic alone.
      await h.reported(state === 'busy' ? 'skipped: its Orchestrator is not open' : 'skipped: no agent here')
      const waves = await wavesKept()
      expect(waves()).toEqual([{ settled: true, outrun: true }])
      await crash()
      for (const line of [1, 2]) {
        const next = await startAfterRestart(false, { state: 'idle', beforeRun: withRunKnown })
        await next.open()
        await vi.waitFor(() => expect(lines).toEqual([STAYS_LINE]), UNTIL)
        await aMoment()
        expect([line, next.prompts]).toEqual([line, []])
        await crash()
      }
      expect(lines).toEqual([STAYS_LINE])
    })
  }

  it('a person interrupted the turn before worfy went down, and an Update lets a Wave of another Epic go while the Orchestrator opens for the word of it: that one is not lost (worfy-polish ticket 474)', async () => {
    const { holdWave } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    const lines = epicLines()
    const h = await startAfterRestart(false, {
      state: 'idle',
      beforeRun: async () => {
        await withRunKnown()
        const orchestrators = (await import('../../src/main/agent/app-orchestrators')).sharedOrchestrators()
        const openSession = orchestrators.openSession.bind(orchestrators)
        vi.spyOn(orchestrators, 'openSession').mockImplementationOnce(async (projectId) => {
          await secondUpdateFails('other-epic')
          return openSession(projectId)
        })
        holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now() - 60_000, failed: true, settled: true, outrun: true })
      },
    })
    await vi.waitFor(() => expect(h.prompts).toEqual([expect.stringContaining('worfy was not updated to 0.8.0; continue other-epic.')]), UNTIL)
    expect(lines).toEqual([STAYS_LINE])
  })

  it('a Run gave the Orchestrator back in its turn, and a request to save docs/product waits for the report of its background task: the Epic does not lie behind it, and the chat says it was sent only then (worfy-polish ticket 474)', async () => {
    const script = join(scratch, 'agent-scripts', 'turns.jsonl')
    const turns = readFileSync(script, 'utf8')
    const h = await startAfterRestart(false, { state: 'idle', beforeRun: withRunKnown })
    // Whether the Harness's hooks run in Claude Code is not this test's.
    const { vendorDriver } = await import('../../src/main/vendors/registry')
    Object.assign(vendorDriver('claude'), { harnessHooks: undefined })
    await h.open()
    writeFileSync(script, readFileSync(join(FIXTURES, 'agent-scripts', 'given-back-task-ended.jsonl'), 'utf8'))
    await h.orchestrators.setUnattended(PROJECT, true)
    await h.idle()
    const end = longTurn()
    const tasks: number[] = []
    registry.observe((_sessionId, event) => void (event.type === 'background_tasks' && tasks.push(event.tasks.length)))
    h.orchestrator()!.send('Wave 1', [], { own: true, run: 'run-1' })
    // The agent waits for the end of this turn, its background task over; only the report after it waits for `report`.
    await vi.waitFor(() => expect(tasks).toEqual([1, 0]), UNTIL)
    await h.orchestrators.setUnattended(PROJECT, false)
    writeFileSync(script, turns)
    const report = longTurn()
    end()
    await h.idle()
    const lines = epicLines()
    expect(h.orchestrator()!.send('Save docs/product.', [], { beside: true })).toBe('queued')
    const { wavesGoOn } = await import('../../src/main/agent/app-orchestrators')
    const { holdWave, heldWaves } = await import('../../src/main/update/wave-boundary')
    const { updateStateFile } = await import('../../src/main/update/state')
    holdWave(updateStateFile(), { projectId: PROJECT, epic: 'demo-epic', version: '0.7.0', at: Date.now(), failed: true })
    wavesGoOn([PROJECT])
    await vi.waitFor(() => expect(h.reports().includes(TURN_RUNS) || lines.length > 0).toBe(true), UNTIL)
    expect(lines).toEqual([])
    expect(heldWaves(updateStateFile())).toMatchObject([{ version: '0.7.0' }])
    expect(h.orchestrator()!.queued().items.map((item) => item.text)).toEqual(['Save docs/product.'])
    report()
    await vi.waitFor(() => expect(h.prompts).toEqual(['Wave 1', 'Save docs/product.', CONTINUE_07]), UNTIL)
    expect(lines).toEqual([SENT_LINE])
  })
})
