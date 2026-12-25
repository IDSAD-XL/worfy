// The app's wiring of the pause of a Project for the continuation after a restart (continueAfterRestart of
// src/main/agent/app-orchestrators.ts, worfy-polish ticket 183): the pause is pause.json of the Project's data folder,
// the lift comes through the Project store, an Orchestrator a person worked in meanwhile gets no message and its queue
// back, and the held record stays in live-sessions.json. The Session registry and its watcher stand in, on the fake
// agent, which registers its processes in the Claude home as Claude Code does; the rest is the app's own, over a data
// folder and a Claude home of the test.
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as AppRegistry from '../../src/main/agent/app-registry'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import type { LiveSessions } from '../../src/main/agent/live-sessions'
import { Session, SessionRegistry, STATIC_CLAUDE_PARTS, type QueryRequest } from '../../src/main/agent/session'
import { projectDirName } from '../../src/main/claude-home/registry'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { LIVE_SESSIONS_FILE, LIVE_SESSIONS_VERSION, type LiveSession } from '../../src/shared/agent/live-sessions'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

/** The registry the app's Sessions run in, and its watcher of live Sessions, made by each test. */
const stand = vi.hoisted(() => ({ registry: null as unknown, live: null as unknown, liveSessionsOf: null as unknown }))
vi.mock('../../src/main/agent/app-registry', async (original) => {
  const real = await original<typeof AppRegistry>()
  stand.liveSessionsOf = real.liveSessionsOf
  return { ...real, sharedRegistry: () => stand.registry, tellLiveSessions: (tell: (live: LiveSessions) => void) => void (stand.live !== null && tell(stand.live as LiveSessions)) }
})

/** The wait for the fake agent: the test's own limit, so a loaded machine does not end it sooner (vi.waitFor's default is 1 s). */
const UNTIL = { timeout: ms(15_000), interval: 20 }

const PROJECT = 'demo-00000183'
const CLAUDE_SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa183'

let scratch: string
let data: string
let home: string
let registry: SessionRegistry
/** What each start of a Session asked the fake agent for, in order. */
let requests: QueryRequest[] = []
/** The pids of the processes of the Sessions of this worfy: the fake agent registers itself with the test's own. */
let pids: number[]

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
  // Four turns that end by themselves.
  const scripts = join(scratch, 'agent-scripts')
  mkdirSync(scripts)
  writeFileSync(join(scripts, 'turns.jsonl'), readFileSync(join(import.meta.dirname, '..', 'fixtures', 'agent-scripts', 'turn.jsonl'), 'utf8').repeat(4))
  const fake = fakeQueryFactory({ scriptsDir: scripts, script: 'turns', registryHome: home })
  const claude = claudeSessions((request) => (requests.push(request), fake(request)), { model: () => null, effort: () => null })
  registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
  stand.registry = registry
})

afterEach(async () => {
  // In the app's order at a quit, and the write under way to its end: it asks for the folder as it writes, and a late
  // one emptied the file of the test after this one, whose record was then never found.
  const live = stand.live as LiveSessions | null
  stand.live = null
  live?.stop()
  registry.closeAll()
  await live?.settled()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

const NEXT: LiveSession['queue'] = { items: [{ text: 'then the docs', files: [], images: [] }], held: false }
const CUT = /^worfy restarted at/u
const CONTINUE = expect.stringMatching(CUT)

/** The Orchestrator cut off in a turn a minute ago, its Project paused or not, and the continuation of this start run; `prompts` are its messages. */
async function startAfterRestart(paused: boolean, options: { queue?: LiveSession['queue']; kind?: LiveSession['kind']; beforeRun?: () => void | Promise<void> } = {}) {
  vi.resetModules()
  const { continueAfterRestart, sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
  const { sharedNodeSessions } = await import('../../src/main/agent/app-node-sessions')
  const { layoutStore } = await import('../../src/main/layout/store')
  const { projectStore } = await import('../../src/main/projects/store')
  const folder = data
  const live = (stand.liveSessionsOf as typeof AppRegistry.liveSessionsOf)(registry, (projectId) => join(folder, projectId))
  stand.live = live
  const kind = options.kind ?? 'orchestrator'
  const node =
    kind === 'orchestrator'
      ? { kind, x: 40, y: 40, w: 360, h: 200, locked: true, data: { sessionId: CLAUDE_SESSION, costUsd: 1 } }
      : { kind: 'session', x: 40, y: 40, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', sessionId: CLAUDE_SESSION } }
  // A second start of one test has it already.
  if (!layoutStore().get(PROJECT).layout.nodes.some((each) => each.kind === node.kind)) layoutStore().apply(PROJECT, { op: 'create', node })
  const nodeId = layoutStore().get(PROJECT).layout.nodes.find((each) => each.kind === node.kind)!.id
  const record: LiveSession = {
    nodeId,
    kind,
    vendor: 'claude',
    vendorSessionId: CLAUDE_SESSION,
    state: 'busy',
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
  /** A person's message, its turn to the end. */
  const work = async (text: string): Promise<void> => {
    orchestrator()!.send(text)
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
        await h.work(waveBoundaryText('0.7.0'))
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
  /** The last restart was one at a Wave boundary into 0.6.0, half a minute ago; `installed`: that build runs now. */
  const waveRestarted = (installed: boolean): void => {
    const copy = join(scratch, 'worfy-stable')
    vi.stubEnv('WORFY_UPDATE_STABLE', copy)
    writeFileSync(`${copy}.json`, JSON.stringify({ commit: installed ? BUILT : BEFORE }))
    mkdirSync(join(data, 'update'))
    const waveBoundary = [{ projectId: PROJECT, epic: 'demo-epic' }]
    writeFileSync(join(data, 'update', 'restart.json'), JSON.stringify({ action: 'install', version: '0.6.0', sha: BUILT, from: { sha: BEFORE, version: '0.5.0' }, harness: true, cause: 'update', waveBoundary, at: new Date(Date.now() - 30_000).toISOString() }))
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

  /** worfy dies: its Sessions with it, and nothing more is written. */
  const crash = (): void => {
    ;(stand.live as LiveSessions).stop()
    registry.closeAll()
  }
  const EPIC = expect.stringMatching(/^worfy updated to 0\.6\.0; continue demo-epic\./u)
  /** The message of the turn, whether worfy takes the Update for the cause of this start too or not. */
  const WENT_ON = expect.stringMatching(/^worfy (was updated and )?restarted at/u)
  const UPDATED = expect.stringMatching(/^worfy was updated and restarted at/u)
  const withRunKnown = async (): Promise<void> => void (await import('../../src/main/agent/app-orchestrators')).sharedOrchestrators()

  for (const queue of [undefined, NEXT]) {
    const queued = queue === undefined ? [] : ['then the docs']
    it(`the pause pressed again once the message of the turn went${queue === undefined ? '' : ', the queue of before the restart behind it'}: the Wave waits for the next lift, and goes then, once (worfy-polish ticket 447)`, async () => {
      waveRestarted(true)
      const h = await startAfterRestart(true, { beforeRun: withRunKnown, ...(queue === undefined ? {} : { queue }) })
      const unobserve = registry.observe((_sessionId, event) => {
        if (event.type !== 'prompt') return
        unobserve()
        h.setPaused(true)
      })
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
      const unobserve = registry.observe((_sessionId, event) => {
        if (event.type !== 'prompt') return
        unobserve()
        h.setPaused(true)
      })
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
    let atDeath = ''
    const unobserve = registry.observe((_sessionId, event) => {
      if (event.type !== 'prompt') return
      unobserve()
      // What worfy has written once every observer of this message is done, before anything else runs.
      queueMicrotask(() => (atDeath = readFileSync(state, 'utf8')))
    })
    first.setPaused(false)
    await vi.waitFor(() => expect(first.prompts).toEqual([UPDATED, EPIC]), UNTIL)
    crash()
    writeFileSync(state, atDeath)

    const next = await startAfterRestart(false, { beforeRun: withRunKnown })
    await vi.waitFor(() => expect(next.prompts).toEqual([WENT_ON, EPIC]), UNTIL)
    await next.idle()
    crash()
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
    crash()
    const next = await startAfterRestart(false, { beforeRun: withRunKnown })
    await next.reported('skipped: it was decided already, during the pause or at its lift')
    await next.idle()
    expect(next.prompts).toEqual([WENT_ON])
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
          for (const sink of sinks) sink(sharedOrchestrators().liveSession(PROJECT)!.id, { type: 'state', state: 'busy', error: null } as never)
          return paused(id)
        })
      },
    })
    expect(h.reports()).toEqual([HELD])
    expect(readUpdateState(state).waveHeld).toEqual([{ ...held[0], settled: true }])
  })
})
