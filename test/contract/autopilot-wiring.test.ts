// The app's Autopilot (src/main/ipc/autopilot.ts, sharedAutopilot) hands the run what a new SDK
// session per Wave needs (worfy-throughput ticket 52): the Orchestrators' newUnattendedSession, the
// brief of "Run wave" and the kind of the Harness on the machine. The app's Orchestrators, launcher
// and Harness lookup are stand-ins here, so each call is seen as the run's deps make it. The app's
// starts from a chat (sharedChatStarts) run over the same Orchestrators and a stand-in Session
// registry, Project list and workflow read (worfy-polish ticket 50). A run that waits for the busy
// Orchestrator asks the app's Orchestrators what keeps it busy, and Start now takes it through them
// (worfy-autopilot-queue ticket 07). Each state the app's Autopilot publishes reaches the listeners of
// src/main/autopilot/state-listeners.ts, the hub of Asks among them (worfy-project-panel ticket 04).
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openRun } from '../../src/main/autopilot/journal'
import { WAIT_MESSAGE } from '../../src/main/autopilot/chat-start'
import type { AutopilotDeps } from '../../src/main/autopilot/run'
import { onAutopilotState } from '../../src/main/autopilot/state-listeners'
import type { JournalEvent } from '../../src/shared/autopilot/journal'
import { autopilotResume, type AutopilotState } from '../../src/shared/ipc/autopilot'
import type { HarnessKind } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

// node:fs/promises as it is, except that readFile is a spy: a test makes the system refuse one file.
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, readFile: vi.fn(actual.readFile) }
})

const stand = vi.hoisted(() => ({
  harness: 'plugin' as HarnessKind,
  heldMayGo: vi.fn<(projectId: string) => void>(),
  /** Who hears the events of the Sessions. */
  sinks: new Set<(sessionId: string, event: unknown) => void>(),
  projects: { list: [] as { id: string }[], paused: new Set<string>(), listeners: new Set<() => void>() },
  orchestrators: {
    newUnattendedSession: vi.fn((projectId: string) => Promise.resolve({ projectId, sessionId: 'new-session' })),
    setUnattended: vi.fn<(projectId: string, unattended: boolean, approval?: unknown, options?: { waitForWork?: boolean }) => Promise<null>>(() => Promise.resolve(null)),
    giveBackNow: vi.fn(() => Promise.resolve(null)),
    open: vi.fn((projectId: string) => Promise.resolve({ projectId, sessionId: 'orchestrator-session' })),
    /** Session ids whose stopped run waits to be given back (Orchestrators.awaitsGiveBack). */
    waiting: new Set<string>(),
    awaitsGiveBack: vi.fn((sessionId: string): boolean => stand.orchestrators.waiting.has(sessionId)),
    busy: vi.fn((projectId: string) => (projectId === '' ? null : { turn: true, queued: 0, tasks: [] })),
    takeNow: vi.fn((projectId: string) => Promise.resolve({ view: { projectId, sessionId: 'orchestrator-session' }, killed: [] })),
    runsOn: vi.fn(() => 'claude'),
  },
  /** The Orchestrator's Session in the app's registry: in a turn, with one live background task, nothing queued. */
  session: {
    state: 'busy',
    backgroundTasks: () => [{ taskId: 'task_impl_0001' }],
    queued: () => ({ items: [] }),
    send: vi.fn(),
  },
  launcher: {
    autopilotWave: vi.fn((_projectId: string, _epic: string, _resume: readonly number[], brief: boolean) => Promise.resolve({ text: brief ? 'with brief' : 'without' })),
    autopilotRefusal: vi.fn(() => null),
    autopilotGateQueue: vi.fn(() => Promise.resolve(null)),
    attachAutopilot: vi.fn(),
  },
}))

vi.mock('../../src/main/agent/app-orchestrators', async (original) => ({ ...(await original<object>()), sharedOrchestrators: () => stand.orchestrators, heldMayGo: stand.heldMayGo }))
vi.mock('../../src/main/agent/app-registry', async (original) => ({
  ...(await original<object>()),
  sharedRegistry: () => ({
    get: (sessionId: string) => {
      if (sessionId !== 'orchestrator-session') throw new Error(`no Session ${sessionId}`)
      return stand.session
    },
    observe: (sink: (sessionId: string, event: unknown) => void) => {
      stand.sinks.add(sink)
      return () => void stand.sinks.delete(sink)
    },
  }),
}))
vi.mock('../../src/main/projects/store', async (original) => ({
  ...(await original<object>()),
  projectStore: () => ({
    get: (id: string) => ({ id, name: 'Demo', path: '/nowhere/demo' }),
    list: () => stand.projects.list,
    paused: (id: string) => stand.projects.paused.has(id),
    onChange: (listener: () => void) => {
      stand.projects.listeners.add(listener)
      return () => stand.projects.listeners.delete(listener)
    },
  }),
}))
vi.mock('../../src/main/workflow/reader', async (original) => ({
  ...(await original<object>()),
  readWorkflow: () => Promise.resolve({ model: { root: '/nowhere/demo', epics: [{ epic: 'demo', hasSpec: true, hasMap: false }], tickets: [], error: null, branchErrors: [] } }),
}))
vi.mock('../../src/main/ipc/actions', async (original) => ({ ...(await original<object>()), sharedLauncher: () => stand.launcher }))
vi.mock('../../src/main/ipc/checks', async (original) => ({ ...(await original<object>()), sharedPrTracker: () => ({ read: () => Promise.resolve({ pulls: [] }) }) }))
vi.mock('../../src/main/harness/locate', async (original) => ({
  ...(await original<object>()),
  currentHarness: () => ({ kind: stand.harness, binDir: '/nowhere', gateDir: '/nowhere', harnessHome: '/nowhere', checked: ['/nowhere', '/nowhere'] }),
}))

const { autopilotHandlers, continueCutOffRuns, sharedAutopilot, sharedChatStarts } = await import('../../src/main/ipc/autopilot')

/** What the app's Autopilot was built with. */
const deps = (): AutopilotDeps => (sharedAutopilot() as unknown as { deps: AutopilotDeps }).deps

afterEach(() => {
  vi.clearAllMocks()
  stand.harness = 'plugin'
})

describe('the deps of the app\'s Autopilot (worfy-throughput ticket 52)', () => {
  it('newUnattendedSession goes to the app\'s Orchestrators, and its answer back', async () => {
    await expect(deps().orchestrators.newUnattendedSession('demo-00000052')).resolves.toEqual({ projectId: 'demo-00000052', sessionId: 'new-session' })
    expect(stand.orchestrators.newUnattendedSession).toHaveBeenCalledWith('demo-00000052')
  })

  it('"Run wave" goes to the app\'s launcher with the brief, both ways, and with the named Tickets of the run (worfy-flight-recorder ticket 21)', async () => {
    await expect(deps().waves.autopilotWave('demo-00000052', 'demo', [1], true)).resolves.toMatchObject({ text: 'with brief' })
    await expect(deps().waves.autopilotWave('demo-00000052', 'demo', [], false)).resolves.toMatchObject({ text: 'without' })
    await deps().waves.autopilotWave('demo-00000052', 'demo', [], false, [5, 6])
    // The continuation line of a Wave that continues stuck Tickets goes along (worfy-stuck-agents ticket 05).
    await deps().waves.autopilotWave('demo-00000052', 'demo', [3], true, undefined, 'Continuation 1 of 2 for ticket 03: x.', 'run-1')
    expect(stand.launcher.autopilotWave.mock.calls).toEqual([
      ['demo-00000052', 'demo', [1], true, undefined, undefined, undefined],
      ['demo-00000052', 'demo', [], false, undefined, undefined, undefined],
      ['demo-00000052', 'demo', [], false, [5, 6], undefined, undefined],
      ['demo-00000052', 'demo', [3], true, undefined, 'Continuation 1 of 2 for ticket 03: x.', 'run-1'],
    ])
  })

  it("the continuations after a Limits wait and after a retry go to the Session as worfy's own messages, with the id of their run (worfy-polish tickets 279, 298)", () => {
    stand.session.send.mockClear()
    deps().limits!.send('orchestrator-session', 'the Limits are back', 'run-1')
    deps().retry!.send('orchestrator-session', 'try again', 'run-1')
    expect(stand.session.send.mock.calls).toEqual([
      ['the Limits are back', [], { own: true, run: 'run-1' }],
      ['try again', [], { own: true, run: 'run-1' }],
    ])
  })

  it("the Limits wait of a run is told the model of each turn of its Session, by which the week of another model is left out (worfy-polish ticket 603)", () => {
    const models: string[] = []
    const stop = deps().limits!.observeSession((id) => id === 'orchestrator-session', () => undefined, (model) => void models.push(model))
    for (const sink of stand.sinks) {
      sink('another-session', { type: 'init', model: 'claude-haiku-5' })
      sink('orchestrator-session', { type: 'init', model: 'claude-sonnet-5-0' })
    }
    stop()
    expect(models).toEqual(['claude-sonnet-5-0'])
  })

  it('the Harness is the one found on the machine, read on each call', () => {
    expect(deps().harness()).toBe('plugin')
    stand.harness = 'legacy'
    expect(deps().harness()).toBe('legacy')
  })
})

describe('what the last Run left (worfy-polish ticket 518)', () => {
  it('the journals of all Runs are read, past the 30 of the Wave estimate (worfy-polish ticket 567)', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-autopilot-wiring-')))
    vi.stubEnv('WORFY_DATA_DIR', root)
    try {
      const project = 'demo-00000567'
      const runs: string[] = []
      for (let minute = 0; minute < 33; minute++) runs.unshift((await openRun({ project, epic: 'demo' }, { now: () => new Date(Date.UTC(2026, 11, 1, 0, minute)) })).run)
      expect((await deps().pastRuns!(project)).map((events) => events[0]?.run)).toEqual(runs)
    } finally {
      vi.unstubAllEnvs()
      removeTestTree(root)
    }
  })

  it('a newest journal that cannot be read fails the read: no older Run stands in its place', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-autopilot-wiring-')))
    const { readFile } = await import('node:fs/promises')
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.stubEnv('WORFY_DATA_DIR', root)
    try {
      const project = 'demo-00000518'
      const old = await openRun({ project, epic: 'old-epic' }, { now: () => new Date('2026-12-01T00:00:00Z') })
      const fresh = await openRun({ project, epic: 'new-epic' }, { now: () => new Date('2026-12-02T00:00:00Z') })
      expect((await deps().pastRuns!(project)).map((events) => events[0]?.run)).toEqual([fresh.run, old.run])
      const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
      vi.mocked(readFile).mockImplementation(((file: string, options: BufferEncoding) => (file === fresh.file ? Promise.reject(denied) : actual.readFile(file, options))) as never)
      await expect(deps().pastRuns!(project)).rejects.toThrow('EACCES')
    } finally {
      vi.mocked(readFile).mockImplementation(actual.readFile as never)
      vi.unstubAllEnvs()
      removeTestTree(root)
    }
  })
})

describe('the pause of a Project (worfy-polish ticket 183)', () => {
  it("the Autopilot's pause is the Project store's, read on each call", () => {
    expect(deps().paused?.('demo-00000183')).toBe(false)
    stand.projects.paused.add('demo-00000183')
    expect(deps().paused?.('demo-00000183')).toBe(true)
    expect(deps().paused?.('demo-00000050')).toBe(false)
    stand.projects.paused.clear()
  })

  it('a Run that stopped lets what the pause held go on; one that goes on does not', () => {
    const state = { projectId: 'demo-00000183', epic: 'demo', status: 'running', wave: 1 } as never
    deps().onChange?.(state)
    expect(stand.heldMayGo).not.toHaveBeenCalled()
    deps().onChange?.({ ...(state as object), status: 'stopped' } as never)
    expect(stand.heldMayGo.mock.calls).toEqual([['demo-00000183']])
  })

  it('Resume of a Run cut off, gone on or refused: what the pause held beside it is asked of after it', async () => {
    const order: string[] = []
    stand.heldMayGo.mockImplementation((projectId) => void order.push(`asked ${projectId}`))
    const state = { projectId: 'demo-00000183', status: 'running' }
    const resumeCutOff = vi.fn(() => Promise.resolve(state as never))
    const resume = autopilotHandlers(() => ({ resumeCutOff, state: () => state }) as never).find((handler) => handler.channel === autopilotResume)!
    const press = () => resume.handle({ projectId: 'demo-00000183' } as never, { event: {} as never })
    resumeCutOff.mockImplementationOnce(() => (order.push('resumed'), Promise.resolve(state as never)))
    expect(await press()).toEqual(state)
    expect(order).toEqual(['resumed', 'asked demo-00000183'])
    resumeCutOff.mockRejectedValueOnce(new Error('A Run goes on already'))
    await expect(press()).rejects.toThrow('A Run goes on already')
    expect(order).toEqual(['resumed', 'asked demo-00000183', 'asked demo-00000183'])
    stand.heldMayGo.mockReset()
  })

  it('each change of the Projects, a lift among them, asks of each whether its held Run goes on', async () => {
    stand.projects.listeners.clear()
    stand.heldMayGo.mockClear()
    stand.projects.list = [{ id: 'demo-00000183' }, { id: 'demo-00000050' }]
    const continued = vi.spyOn(sharedAutopilot(), 'continueCutOff').mockResolvedValue({} as never)
    const lifted = vi.spyOn(sharedAutopilot(), 'pauseLifted').mockResolvedValue({} as never)
    // The journals of all of them are read before the first one goes on, which may wait (worfy-polish ticket 287).
    const read = vi.spyOn(sharedAutopilot(), 'readCutOffs').mockImplementationOnce(() => {
      expect(continued).not.toHaveBeenCalled()
      return Promise.resolve()
    })
    await continueCutOffRuns()
    expect(read.mock.calls).toEqual([[['demo-00000183', 'demo-00000050']]])
    read.mockRestore()
    expect(continued.mock.calls).toEqual([['demo-00000183'], ['demo-00000050']])
    expect(lifted).not.toHaveBeenCalled()
    // Whether a Run has a claim on the Orchestrator is known of each from here on.
    expect(stand.heldMayGo.mock.calls).toEqual([['demo-00000183'], ['demo-00000050']])
    for (const listener of stand.projects.listeners) listener()
    expect(lifted.mock.calls).toEqual([['demo-00000183'], ['demo-00000050']])
    // A Run that went on there took the Orchestrator of what the pause held beside it; one that could not go is asked of as well.
    await vi.waitFor(() => expect(stand.heldMayGo.mock.calls.slice(2)).toEqual([['demo-00000183'], ['demo-00000050']]))
    stand.heldMayGo.mockClear()
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined).mockImplementationOnce(() => undefined)
    lifted.mockRejectedValue(new Error('the lift failed'))
    for (const listener of stand.projects.listeners) listener()
    await vi.waitFor(() => expect(stand.heldMayGo.mock.calls).toEqual([['demo-00000183'], ['demo-00000050']]))
    stand.projects.list = []
    continued.mockRestore()
    lifted.mockRestore()
  })
})

describe('a state the app\'s Autopilot publishes reaches the hub of Asks (worfy-project-panel ticket 04)', () => {
  let cutOffProjects = 0

  it('a Run a restart cut off, left so at the start without a journal line, is told to an onAutopilotState listener with its Project', async () => {
    // The app's Autopilot takes a Project's cut-off Run up once per launch: a repeat of the test needs a Project of its own.
    const projectId = `demo-0004${String(++cutOffProjects).padStart(4, '0')}`
    const run = '2026-12-04T08-00-00-000Z-0c0ffe'
    const at = new Date(Date.now() - 60_000).toISOString()
    // The newest Run of the journal was cut off by a quit; the Project is paused, so the start leaves it cut off.
    const cut = [
      { kind: 'run-started', at, run, project: projectId, epic: 'demo' },
      { kind: 'run-suspended', at, run, project: projectId, epic: 'demo', cause: 'quit', wave: 0, tickets: [], wait: null },
    ] as unknown as JournalEvent[]
    const pastRuns = vi.spyOn(deps(), 'pastRuns').mockResolvedValue([cut])
    stand.projects.paused.add(projectId)
    vi.spyOn(console, 'warn').mockImplementationOnce(() => undefined)
    const heard: AutopilotState[] = []
    const stop = onAutopilotState((state) => void heard.push(state))
    try {
      const state = await sharedAutopilot().continueCutOff(projectId)
      expect(state).toMatchObject({ projectId, cutOff: { after: 'quit' } })
      expect(heard.map((told) => [told.projectId, told.cutOff?.after])).toEqual([[projectId, 'quit']])
    } finally {
      stop()
      stand.projects.paused.clear()
      pastRuns.mockRestore()
    }
  })
})

describe("a run that waits for the busy Orchestrator, over the app's Orchestrators (worfy-autopilot-queue ticket 07)", () => {
  it("busy, Start now and the machine of the Orchestrator go to the app's Orchestrators, and their answers back", async () => {
    expect(deps().orchestrators.busy?.('demo-00000007')).toEqual({ turn: true, queued: 0, tasks: [] })
    expect(stand.orchestrators.busy).toHaveBeenCalledWith('demo-00000007')
    const goOn = () => true
    await expect(deps().orchestrators.takeNow?.('demo-00000007', undefined, 100, goOn)).resolves.toEqual({ view: { projectId: 'demo-00000007', sessionId: 'orchestrator-session' }, killed: [] })
    expect(stand.orchestrators.takeNow).toHaveBeenCalledWith('demo-00000007', undefined, 100, goOn)
    expect(deps().orchestrators.runsOn?.('demo-00000007')).toBe('claude')
  })
})

describe("a stop gives the Orchestrator back over the app's Orchestrators (worfy-autopilot-queue ticket 08)", () => {
  it('waitForWork of a graceful Stop reaches them as the run passed it, and its absence too', async () => {
    await deps().orchestrators.setUnattended('demo-00000008', false, undefined, { waitForWork: true })
    await deps().orchestrators.setUnattended('demo-00000008', false, undefined, {})
    expect(stand.orchestrators.setUnattended.mock.calls).toEqual([
      ['demo-00000008', false, undefined, { waitForWork: true }],
      ['demo-00000008', false, undefined, {}],
    ])
  })
})

describe("the app's starts from a chat (worfy-polish ticket 50)", () => {
  /** autopilot_start confirmed in a turn of the Project's Orchestrator. */
  const fromTurn = () => sharedChatStarts().startFromChat({ projectId: 'demo-00000050', epic: 'demo', by: 'tool', session: 'orchestrator-session', mode: 'fastest' })

  // The run itself is Autopilot's (autopilot-wait.test.ts); here the app's Autopilot answers with a
  // run that waits for the Orchestrator, and the chat is told so instead of a refusal.
  it('a busy Orchestrator, also the one whose turn asked, does not refuse: the run waits and the chat is told so', async () => {
    vi.spyOn(sharedAutopilot(), 'runningEpic').mockReturnValue(null)
    const start = vi.spyOn(sharedAutopilot(), 'start').mockResolvedValue({ projectId: 'demo-00000050', epic: 'demo', status: 'waiting', waitingFor: 'orchestrator' } as never)
    await expect(fromTurn()).resolves.toEqual({ kind: 'after-turn', message: WAIT_MESSAGE })
    expect(start).toHaveBeenCalledWith('demo-00000050', 'demo', expect.objectContaining({ by: 'tool', mode: 'fastest', override: false }))
  })
})
