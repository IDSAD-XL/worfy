// How appUpdate() of src/main/ipc/update.ts wires Restarts, over a mocked `electron` (worfy-continuity ticket 08):
// the `quit` it gives Restarts goes through the quit's coordinator (src/main/quit-grace.ts) with the cause `update`,
// not through Electron's own quit; and the idle watch it gives Restarts reads the app's Autopilot through the
// Projects, taking Autopilot as at work until its module is loaded. The wait for a Wave boundary it makes tells only
// the open Orchestrators a person runs: not one a Run holds, a starting Run included (mutation-2026-12-13-r7 ticket 03).
//
// Restarts itself is the real class, only its options are noted; nothing here starts the helper or quits. The
// Session registry, Autopilot and the Project store are fakes the tests set (the real ones are tested on their own),
// as are the Orchestrators and the workflow reader; WaveBoundary is the real class with its options noted.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { QuitGrace } from '../../src/main/quit-grace'
import type { IdleAutopilot, IdleRun } from '../../src/main/update/idle'
import type { Restarts, RestartsOptions } from '../../src/main/update/restart'
import type { WaveBoundaryOptions } from '../../src/main/update/wave-boundary'
import type { SuspendCause } from '../../src/shared/autopilot/journal'

const seen = vi.hoisted(() => ({
  quits: 0,
  restarts: [] as unknown[],
  /** The Restarts made, in the order of their options. */
  made: [] as unknown[],
  /** The runs of the fake Autopilot, by Project id; none: Autopilot has stopped. */
  runs: new Map<string, unknown>(),
  projects: ['alpha', 'beta'],
  /** The Canvases that cannot be written, and those a write found so. */
  full: [] as { projectId: string; name: string; reason: string }[],
  unsaved: [] as { projectId: string; name: string; reason: string }[],
  /** The listeners of Electron's `before-quit`. */
  beforeQuit: [] as (() => void)[],
}))

vi.mock('../../src/main/layout/unsaved', () => ({
  unsavedCanvases: () => seen.unsaved,
  saveCanvases: () => (seen.unsaved = seen.full),
}))

vi.mock('electron', () => ({
  app: {
    on: (event: string, listener: () => void) => void (event === 'before-quit' && seen.beforeQuit.push(listener)),
    quit: () => void (seen.quits += 1),
    isPackaged: false,
    getPath: () => '/nowhere',
  },
  shell: { openPath: () => Promise.resolve('') },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
}))

vi.mock('../../src/main/update/restart', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/update/restart')>()
  class NotedRestarts extends actual.Restarts {
    constructor(options: RestartsOptions) {
      super(options)
      seen.restarts.push(options)
      seen.made.push(this)
    }
  }
  return { ...actual, Restarts: NotedRestarts }
})

vi.mock('../../src/main/agent/app-registry', () => ({
  sharedRegistry: () => ({ list: () => [], get: () => ({ backgroundTasks: () => [] }), observe: () => () => undefined }),
}))

vi.mock('../../src/main/ipc/autopilot', () => ({
  sharedAutopilot: (): IdleAutopilot => ({
    anyRunning: () => seen.runs.size > 0,
    running: (projectId) => seen.runs.has(projectId),
    state: (projectId) => seen.runs.get(projectId) as ReturnType<IdleAutopilot['state']>,
  }),
}))

vi.mock('../../src/main/projects/store', () => ({
  projectStore: () => ({ list: () => seen.projects.map((id) => ({ id })) }),
}))

/** The wait for a Wave boundary (mutation-2026-12-13-r7 ticket 03): its options, and the Orchestrators it looks at. */
const waves = vi.hoisted(() => ({
  options: [] as unknown[],
  /** The Projects whose Orchestrator is open; all of them by default. */
  closed: new Set<string>(),
  /** The Projects whose open Orchestrator a Run has made unattended. */
  unattended: new Set<string>(),
  /** The Projects whose Waves went on without the Update (wavesGoOn). */
  wentOn: [] as string[],
}))

vi.mock('../../src/main/update/wave-boundary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/update/wave-boundary')>()
  class NotedWaveBoundary extends actual.WaveBoundary {
    constructor(options: WaveBoundaryOptions) {
      super(options)
      waves.options.push(options)
    }
  }
  return { ...actual, WaveBoundary: NotedWaveBoundary }
})

vi.mock('../../src/main/agent/app-orchestrators', () => ({
  sharedOrchestrators: () => ({
    liveSession: (projectId: string) => (waves.closed.has(projectId) ? null : { send: () => undefined }),
    isUnattended: (projectId: string) => waves.unattended.has(projectId),
  }),
  wavesGoOn: (projectIds: readonly string[]) => waves.wentOn.push(...projectIds),
}))

// Every Project's workflow has one Epic in work: a claimed Ticket of `epic-a`.
vi.mock('../../src/main/workflow/reader', () => ({
  readWorkflow: () => Promise.resolve({ model: { tickets: [{ epic: 'epic-a', state: 'work' }] } }),
}))

const { appUpdate, startUpdateChecks } = await import('../../src/main/ipc/update')
const { setAppQuitGrace } = await import('../../src/main/quit-grace')

const WAVE: IdleRun = { status: 'running', stopping: false }
const LIMITS: IdleRun = { status: 'waiting', waitingFor: 'limits', stopping: false }

/** The options appUpdate() gave Restarts. */
function restartsOptions(): RestartsOptions {
  appUpdate()
  expect(seen.restarts).toHaveLength(1)
  return seen.restarts[0] as RestartsOptions
}

/** The options appUpdate() gave the wait for a Wave boundary. */
function waveBoundaryOptions(): WaveBoundaryOptions {
  appUpdate()
  expect(waves.options).toHaveLength(1)
  return waves.options[0] as WaveBoundaryOptions
}

/** The Projects the wait for a Wave boundary would tell to finish their Wave. */
async function told(): Promise<string[]> {
  return (await waveBoundaryOptions().projects()).map((project) => project.projectId)
}

// The blocks are not shuffled either: the first test of the Restarts block must make the file's first appUpdate().
describe('appUpdate()', { shuffle: false }, () => {
  // Not shuffled: the first look must be taken in the same turn as the file's first appUpdate(), before the modules
  // load, and the modules load once per file.
  describe('appUpdate() wires Restarts', { shuffle: false }, () => {
    it('takes Autopilot as at work until its module is loaded, though nothing runs', async () => {
      const { idle } = restartsOptions()
      expect(idle.recheck()).toBe(false)
      // Once loaded, the same quiet world reads as quiet.
      await vi.waitFor(() => expect(idle.recheck()).toBe(true))
    })

    it('a run in the Wait for the Limits of one Project does not hold the restart; a run with a Wave in work does', async () => {
      const { idle } = restartsOptions()
      // The modules are loaded: the quiet world reads as quiet, also when this test runs alone.
      await vi.waitFor(() => expect(idle.recheck()).toBe(true))
      seen.runs.set('beta', LIMITS)
      expect(idle.recheck()).toBe(true)
      seen.runs.set('alpha', WAVE)
      expect(idle.recheck()).toBe(false)
      seen.runs.clear()
      expect(idle.recheck()).toBe(true)
    })

    it('a Canvas that cannot be written holds the restart, and the wait for a Wave boundary knows it by name (worfy-polish ticket 472)', async () => {
      const { idle } = restartsOptions()
      await vi.waitFor(() => expect(idle.recheck()).toBe(true))
      try {
        seen.full = [{ projectId: 'alpha', name: 'Alpha', reason: 'the disk is full' }]
        expect(idle.recheck()).toBe(false)
        expect(waveBoundaryOptions().held?.()).toBe('the Canvas of Alpha could not be saved: the disk is full')
      } finally {
        seen.full = []
        seen.unsaved = []
      }
      expect(idle.recheck()).toBe(true)
    })

    it('"Restart now" and the roll back ask through the quit coordinator, each as itself (worfy-polish ticket 472)', async () => {
      const { mayLose } = restartsOptions()
      const mayLeave = vi.fn(() => Promise.resolve(false))
      setAppQuitGrace({ mayLeave } as unknown as QuitGrace)
      expect(await mayLose?.('restart')).toBe(false)
      expect(await mayLose?.('rollback')).toBe(false)
      expect(mayLeave.mock.calls).toEqual([['restart'], ['rollback']])
    })

    it('a question of the quit coordinator that stands holds the restart that comes by itself (worfy-polish ticket 472)', async () => {
      const { idle } = restartsOptions()
      const grace = { asking: false }
      setAppQuitGrace(grace as unknown as QuitGrace)
      await vi.waitFor(() => expect(idle.recheck()).toBe(true))
      grace.asking = true
      expect(idle.recheck()).toBe(false)
      grace.asking = false
      expect(idle.recheck()).toBe(true)
    })

    it('a quit that asks about a Canvas first ends no wish: only the quit after the answer does (worfy-polish ticket 472)', () => {
      const quitting = vi.spyOn(appUpdate(), 'quitting').mockImplementation(() => undefined)
      seen.beforeQuit.length = 0
      const stop = startUpdateChecks()
      try {
        const grace = { asking: true }
        setAppQuitGrace(grace as unknown as QuitGrace)
        for (const listener of seen.beforeQuit) listener()
        expect(quitting).not.toHaveBeenCalled()
        grace.asking = false
        for (const listener of seen.beforeQuit) listener()
        expect(quitting).toHaveBeenCalledTimes(1)
      } finally {
        stop()
        quitting.mockRestore()
      }
    })

    it('quits for the restart helper through the quit coordinator with the cause update, not app.quit()', () => {
      const { quit } = restartsOptions()
      const causes: SuspendCause[] = []
      setAppQuitGrace({
        leave: (cause: SuspendCause) => {
          causes.push(cause)
          return Promise.resolve()
        },
      } as unknown as QuitGrace)
      quit()
      expect(causes).toEqual(['update'])
      expect(seen.quits).toBe(0)
    })
  })

  // The wait tells only an Orchestrator a person runs (ADR-0108): one a Run holds keeps the Run's own way through a
  // restart.
  describe('appUpdate() wires the wait for a Wave boundary', { shuffle: false }, () => {
    // The idle watch (src/main/ipc/update.ts:342) and projects() (:382) both import ../projects/store dynamically; a
    // projects() whose import starts while the watch's is still pending is handed the real store by vitest, not its
    // fake. So the block waits for the watch's load first, as the Restarts block does: run alone, it would else
    // read the real, empty store of the data folder of setup-contract.ts.
    beforeAll(async () => {
      await vi.waitFor(() => expect(restartsOptions().idle.recheck()).toBe(true))
    })

    afterEach(() => {
      seen.runs.clear()
      waves.closed.clear()
      waves.unattended.clear()
    })

    it('tells each open Orchestrator a person runs, with the Epic in work', async () => {
      expect(await waveBoundaryOptions().projects()).toEqual([
        { projectId: 'alpha', epic: 'epic-a' },
        { projectId: 'beta', epic: 'epic-a' },
      ])
    })

    it('its wish is worfy\'s own: a refusal nobody pressed for is told, and the end of the wait asks Restarts and the idle watch (worfy-polish ticket 335)', async () => {
      const { restart, refusal, quiet, tell, pending } = waveBoundaryOptions()
      const restarts = seen.made[0] as Restarts
      // The look of the idle watch is taken anew: work keeps the wish, a quiet refuses at once.
      seen.runs.set('alpha', WAVE)
      expect(quiet?.()).toBe(false)
      expect(await restart('idle')).toEqual({ outcome: 'waiting' })
      await restart('cancel')
      tell?.('told by the wait')
      expect(restarts.refused?.reason).toBe('told by the wait')
      seen.runs.clear()
      expect(quiet?.()).toBe(true)
      // No Update was built in the data folder of this test: the clone has no helper.
      const reason = expect.stringContaining('the clone of Update has no ') as unknown as string
      expect(await restart('idle')).toEqual({ outcome: 'refused', reason })
      expect(restarts.refused?.reason).toEqual(reason)
      expect(refusal?.()).toEqual(reason)
      expect(pending?.()).toBe(false)
      // The wait's end does not say it a second time.
      tell?.('told by the wait')
      expect(restarts.refused?.reason).toEqual(reason)
    })

    it('the Waves let go without a restart go on through the Orchestrators (worfy-polish ticket 447)', async () => {
      waves.wentOn.length = 0
      appUpdate()
      ;(waves.options[0] as WaveBoundaryOptions).goOn?.(['alpha', 'beta'])
      await vi.waitFor(() => expect(waves.wentOn).toEqual(['alpha', 'beta']))
    })

    it('the wait hears of the quit for a restart: the switch turned off then lets nobody go (worfy-polish ticket 447)', () => {
      expect(waveBoundaryOptions().leaving?.()).toBe(false)
      const leaving = vi.spyOn(seen.made[0] as Restarts, 'leaving', 'get').mockReturnValue(true)
      expect(waveBoundaryOptions().leaving?.()).toBe(true)
      leaving.mockRestore()
    })

    it('a build set aside makes the wait look: the Orchestrators told of it go on (worfy-polish ticket 447)', () => {
      const look = vi.spyOn(appUpdate(), 'checkWaveBoundary').mockImplementation(() => undefined)
      restartsOptions().onDiscard?.()
      expect(look).toHaveBeenCalledTimes(1)
      look.mockRestore()
    })

    it('leaves out the Orchestrator a starting Autopilot run holds, though the run has not made it unattended yet', async () => {
      // The run is accepted and waits for its Orchestrator: running() is true, isUnattended() still false.
      seen.runs.set('alpha', { status: 'waiting', waitingFor: 'orchestrator', stopping: false })
      expect(await told()).toEqual(['beta'])
    })

    it('leaves out an unattended Orchestrator and a closed one', async () => {
      waves.unattended.add('alpha')
      expect(await told()).toEqual(['beta'])
      waves.unattended.clear()
      waves.closed.add('beta')
      expect(await told()).toEqual(['alpha'])
    })
  })
})
