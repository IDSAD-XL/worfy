// "Restart now", "Restart when idle" and the roll back (worfy-update ticket 04, spec R5–R8, ADR-0089
// points 4 and 5) over a temporary data folder: spawn, app.quit and the dialog are stand-ins, the
// Stable copy is a folder in the temporary folder (assertTemporaryStableCopy), and no test quits an
// app or runs the real helper. One test starts a real detached node with a stand-in helper that only
// writes down what it got, to show the arguments and the folder reach it as given on each system.
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateSnapshot } from '../../src/shared/ipc/update'
import { quitForUpdate, UpdateService } from '../../src/main/ipc/update'
import { QuitGrace, setAppQuitGrace } from '../../src/main/quit-grace'
import type { SuspendCause } from '../../src/shared/autopilot/journal'
import type { UpdateGitHub } from '../../src/main/update/check'
import { IdleWatch, type IdleRun, type IdleSignal } from '../../src/main/update/idle'
import { harnessWork } from '../../src/main/harness/in-flight'
import { HARNESS_LIMIT_MS, helperScript, helperStart, NODE_MISSING, NODE_NOT_EXE, previousPaths, RESTART_RETRY_MAX_MS, RESTART_RETRY_MS, restartFile, Restarts, resultFile, settleLastRestart, type SpawnDetached } from '../../src/main/update/restart'
import { changeUpdateState, readUpdateState } from '../../src/main/update/state'
import * as jsonFile from '../../src/main/storage/json-file'
import { removeTestTree } from '../remove'
import { findScriptNode } from '../script-node'
import { ms } from '../time-scale'
import { assertTemporaryStableCopy } from '../update-stub'

vi.mock('electron', () => ({ app: {}, shell: { openPath: () => Promise.resolve('') }, dialog: {}, BrowserWindow: { getAllWindows: () => [] } }))

const WINDOWS = process.platform === 'win32'
/** The tests' node, asked for on first use: never while the file loads. */
let scriptNode: string | undefined
const node = (): string => (scriptNode ??= findScriptNode(process.env))

const BUILT_SHA = 'b'.repeat(40)
const RUNNING_SHA = 'a'.repeat(40)
const PREVIOUS_SHA = 'c'.repeat(40)
const PID = 4242

/** An idle signal the test sets. */
class FakeIdle implements IdleSignal {
  private listeners = new Set<(idle: boolean) => void>()
  constructor(public idle: boolean) {}
  recheck(): boolean {
    return this.idle
  }
  held(): null {
    return null
  }
  subscribe(listener: (idle: boolean) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  set(idle: boolean): void {
    if (idle === this.idle) return
    this.idle = idle
    for (const listener of [...this.listeners]) listener(idle)
  }
}

interface Spawned {
  file: string
  args: readonly string[]
  options: Parameters<SpawnDetached>[2]
}

let root: string
let dir: string
let target: string
let appPath: string
let stateFile: string
let calls: string[]
let spawned: Spawned[]

/** The environment the helper's node is found in: the folder of the tests' node, and a token that must not reach the helper. */
const shellEnv = (): Record<string, string> => ({
  PATH: dirname(node()),
  GH_TOKEN: 'gh-secret-not-for-the-helper',
  ...(WINDOWS ? { PATHEXT: '.COM;.EXE;.BAT;.CMD', SystemRoot: process.env.SystemRoot ?? 'C:\\Windows' } : {}),
})

/** GitHub's comparison that finds the build ahead of the running commit, and notes what it was asked. */
let compared: string[] = []
const aheadClient: Pick<UpdateGitHub, 'compare'> = {
  compare: (base, head) => {
    compared.push(`${base}...${head}`)
    return Promise.resolve({ ok: true, value: { status: 'ahead', files: ['src/main/x.ts'], commits: [] } })
  },
}

/** A spawn that notes what it was asked and answers a started child. */
const fakeSpawn: SpawnDetached = (file, args, options) => {
  calls.push('spawn')
  spawned.push({ file, args, options })
  return { pid: 777, on: () => undefined, unref: () => undefined }
}

function restarts(idle: IdleSignal, overrides: Partial<ConstructorParameters<typeof Restarts>[0]> = {}): { restarts: Restarts; quit: ReturnType<typeof vi.fn> } {
  const quit = vi.fn(() => calls.push('quit'))
  return {
    quit,
    restarts: new Restarts({
      dir,
      stateFile: () => stateFile,
      target: () => target,
      pid: PID,
      env: () => Promise.resolve(shellEnv()),
      running: () => ({ commit: RUNNING_SHA, version: '0.5.0+aaaaaaa' }),
      idle,
      client: aheadClient,
      quit,
      spawn: fakeSpawn,
      now: () => new Date('2026-10-31T10:00:00.000Z'),
      ...overrides,
    }),
  }
}

/** A build of ticket 03 that is ready. */
function readyBuild(): void {
  mkdirSync(appPath, { recursive: true })
  changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha: BUILT_SHA, version: '0.6.0+bbbbbbb', appPath, log: 'build.log' } }), stateFile)
}

/** A previous copy kept by --keep-previous, with its file. */
function previousCopy(commit = PREVIOUS_SHA): void {
  const paths = previousPaths(process.platform, target)
  mkdirSync(paths.copy, { recursive: true })
  writeFileSync(paths.metadata, JSON.stringify({ commit, dirty: false }))
}

/** A promise and its resolve, to hold a step of a restart while the test changes the world. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

beforeEach(() => {
  // A space in the path: the arguments must reach the helper whole on either system.
  root = mkdtempSync(join(tmpdir(), 'worfy update restart '))
  dir = join(root, 'data', 'update')
  target = join(root, 'Applications', WINDOWS ? 'worfy-stable' : 'worfy-stable.app')
  assertTemporaryStableCopy(target)
  appPath = join(dir, 'repo', 'dist', WINDOWS ? 'win-unpacked' : join('mac-arm64', 'worfy.app'))
  stateFile = join(dir, 'state.json')
  mkdirSync(dirname(helperScript(dir)), { recursive: true })
  writeFileSync(helperScript(dir), '// stands in for scripts/install-stable.mjs; never run by these tests\n')
  calls = []
  spawned = []
  compared = []
})

afterEach(() => {
  removeTestTree(root)
})

describe('Restart now', () => {
  it('starts the helper with the system node, detached, and only then quits', async () => {
    readyBuild()
    const { restarts: subject, quit } = restarts(new FakeIdle(true))

    expect(await subject.restart('now')).toEqual({ outcome: 'quitting' })

    expect(spawned).toHaveLength(1)
    const [call] = spawned as [Spawned]
    expect(call.file).toBe(WINDOWS ? join(dirname(node()), 'node.exe') : 'node')
    expect(call.args).toEqual([helperScript(dir), target, '--wait-pid', String(PID), '--keep-previous', '--relaunch', '--result', resultFile(dir)])
    expect(call.options).toMatchObject({ detached: true, windowsHide: true, cwd: dir })
    expect(call.options.env.WORFY_STABLE_PREBUILT).toBe(appPath)
    expect(call.options.env.GH_TOKEN).toBeUndefined()
    expect(calls).toEqual(['spawn', 'quit'])
    expect(quit).toHaveBeenCalledTimes(1)
    expect(JSON.parse(readFileSync(restartFile(dir), 'utf8'))).toEqual({
      action: 'install',
      version: '0.6.0+bbbbbbb',
      sha: BUILT_SHA,
      from: { sha: RUNNING_SHA, version: '0.5.0+aaaaaaa' },
      harness: true,
      cause: 'update',
      helper: { pid: 777, at: expect.any(String) as string },
      at: '2026-10-31T10:00:00.000Z',
    })
  })

  it('is refused without a ready build: nothing started, nothing written, no quit', async () => {
    const { restarts: subject, quit } = restarts(new FakeIdle(true))
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: 'no Update is built and ready' })
    changeUpdateState((state) => ({ ...state, build: { phase: 'building', sha: BUILT_SHA } }), stateFile)
    expect(await subject.restart('now')).toMatchObject({ outcome: 'refused' })
    // Ready in the file, but its app is gone.
    changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha: BUILT_SHA, version: '0.6.0+bbbbbbb', appPath } }), stateFile)
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: `the built app is gone: ${appPath}` })
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
    expect(existsSync(restartFile(dir))).toBe(false)
  })

  it('during a turn is no refusal: the press is the consent to the grace, and worfy quits through the coordinator with the cause update (worfy-continuity ticket 08)', async () => {
    readyBuild()
    const causes: SuspendCause[] = []
    const released = vi.fn(() => calls.push('released'))
    const grace = new QuitGrace({
      depart: () => void calls.push('depart'),
      halt: () => Promise.resolve(void calls.push('halt')),
      record: (cause) => Promise.resolve(void causes.push(cause)),
      calls: { open: () => [], observe: () => () => undefined },
      show: () => undefined,
      quit: released,
    })
    // The app's coordinator, as src/main/index.ts sets it; no other test of this file quits through it.
    setAppQuitGrace(grace)
    const { restarts: subject } = restarts(new FakeIdle(false), { quit: () => quitForUpdate() })
    expect(await subject.restart('now')).toEqual({ outcome: 'quitting' })
    // The quit under way: a second leave answers its end, with its own cause.
    await grace.leave('quit')
    expect(spawned).toHaveLength(1)
    expect(calls).toEqual(['spawn', 'depart', 'halt', 'released'])
    expect(causes).toEqual(['update'])
    expect(JSON.parse(readFileSync(restartFile(dir), 'utf8'))).toMatchObject({ action: 'install', cause: 'update' })
  })

  it('is refused when the clone has no helper', async () => {
    readyBuild()
    removeTestTree(join(dir, 'repo', 'scripts'))
    const { restarts: subject } = restarts(new FakeIdle(true))
    expect(await subject.restart('now')).toMatchObject({ outcome: 'refused' })
    expect(spawned).toEqual([])
  })

  it('is refused when node is not on the PATH', async () => {
    readyBuild()
    const empty = mkdtempSync(join(root, 'no-node-'))
    const { restarts: subject, quit } = restarts(new FakeIdle(true), { env: () => Promise.resolve({ PATH: empty, PATHEXT: '.EXE' }) })
    expect(await subject.restart('now')).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('node was not found') })
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
    expect(existsSync(restartFile(dir))).toBe(false)
  })

  it('of "Restart when idle" looks at Autopilot afresh right before the helper starts, not as the last look every 2 s saw it', async () => {
    readyBuild()
    let autopilot: IdleRun[] = []
    const watch = new IdleWatch({ sources: { sessions: () => [], autopilot: () => autopilot }, observe: () => () => undefined })
    const stopWatch = watch.start()
    try {
      const env = deferred<Record<string, string>>()
      const { restarts: subject, quit } = restarts(watch, { env: () => env.promise })
      const answer = subject.restart('idle')
      // An Autopilot run starts a Wave; the next look of the watch would be up to 2 s later.
      autopilot = [{ status: 'running', stopping: false }]
      env.resolve(shellEnv())
      expect(await answer).toEqual({ outcome: 'waiting' })
      expect(spawned).toEqual([])
      expect(quit).not.toHaveBeenCalled()
      expect(watch.idle).toBe(false)
      subject.restart('cancel')
    } finally {
      stopWatch()
    }
  })

  it('"Restart when idle" does not wait for a run in the Wait for the Limits: the restart begins (worfy-continuity ticket 08)', async () => {
    readyBuild()
    const watch = new IdleWatch({ sources: { sessions: () => [], autopilot: () => [{ status: 'waiting', waitingFor: 'limits', stopping: false }] }, observe: () => () => undefined })
    const stopWatch = watch.start()
    try {
      const { restarts: subject, quit } = restarts(watch)
      expect(await subject.restart('idle')).toEqual({ outcome: 'quitting' })
      expect(spawned).toHaveLength(1)
      expect(quit).toHaveBeenCalledTimes(1)
    } finally {
      stopWatch()
    }
  })

  it('a helper that does not start puts back the restart.json of the restart before', async () => {
    readyBuild()
    const earlier = `${JSON.stringify({ action: 'install', version: '0.5.0+aaaaaaa', sha: RUNNING_SHA, from: { sha: PREVIOUS_SHA, version: '0.4.0+ccccccc' }, harness: true, at: '2026-10-30T10:00:00.000Z' })}\n`
    writeFileSync(restartFile(dir), earlier)
    const { restarts: subject, quit } = restarts(new FakeIdle(true), { spawn: () => ({ pid: undefined, on: () => undefined, unref: () => undefined }) })
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: 'node could not be started' })
    expect(readFileSync(restartFile(dir), 'utf8')).toBe(earlier)
    expect(quit).not.toHaveBeenCalled()
  })

  it('removes the result of an earlier restart before the helper starts', async () => {
    readyBuild()
    writeFileSync(resultFile(dir), JSON.stringify({ ok: false, action: 'install', commit: null, previous: null, reason: 'an earlier run', notes: [] }))
    const { restarts: subject } = restarts(new FakeIdle(true))
    expect(await subject.restart('now')).toEqual({ outcome: 'quitting' })
    expect(existsSync(resultFile(dir))).toBe(false)
  })

  it('lets the started helper go (unref) and hears its late error without failing', async () => {
    readyBuild()
    const child = Object.assign(new EventEmitter(), { pid: 778, unref: vi.fn() })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { restarts: subject, quit } = restarts(new FakeIdle(true), { spawn: () => child })
      expect(await subject.restart('now')).toEqual({ outcome: 'quitting' })
      expect(child.unref).toHaveBeenCalledTimes(1)
      expect(quit).toHaveBeenCalledTimes(1)
      // Without a listener an 'error' event would throw here.
      child.emit('error', new Error('spawn node ENOENT'))
      expect(warn).toHaveBeenCalledWith('[update] the restart helper failed', expect.any(Error))
    } finally {
      warn.mockRestore()
    }
  })

  it('starts node.exe of the Path on Windows and refuses a node.cmd', () => {
    const env = { PATH: 'C:\\tools;C:\\node', PATHEXT: '.COM;.EXE;.BAT;.CMD', SystemRoot: 'C:\\Windows' }
    const args = ['C:\\data\\update\\repo\\scripts\\install-stable.mjs', 'C:\\Users\\someone me\\AppData\\Local\\worfy-stable']
    expect(helperStart(args, env, 'win32', (path) => path === 'C:\\node\\node.exe')).toEqual({ file: 'C:\\node\\node.exe', args })
    // A node.cmd earlier on the Path is what a terminal would run: refused, not glued into a cmd.exe line.
    expect(helperStart(args, env, 'win32', (path) => path === 'C:\\tools\\node.cmd' || path === 'C:\\node\\node.exe')).toBe(NODE_NOT_EXE)
    expect(helperStart(args, env, 'win32', () => false)).toBe(NODE_MISSING)
  })

  it.runIf(WINDOWS)('refuses a node.cmd on Windows: no cmd.exe, no command line glued from the paths', async () => {
    readyBuild()
    const bin = mkdtempSync(join(root, 'node-cmd-'))
    writeFileSync(join(bin, 'node.cmd'), '@echo off\r\n')
    const { restarts: subject, quit } = restarts(new FakeIdle(true), {
      platform: 'win32',
      env: () => Promise.resolve({ PATH: bin, PATHEXT: '.COM;.EXE;.BAT;.CMD', SystemRoot: 'C:\\Windows' }),
    })
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: NODE_NOT_EXE })
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
    expect(existsSync(restartFile(dir))).toBe(false)
  })

  it('a helper that does not start leaves no restart.json and does not quit', async () => {
    readyBuild()
    const { restarts: subject, quit } = restarts(new FakeIdle(true), { spawn: () => ({ pid: undefined, on: () => undefined, unref: () => undefined }) })
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: 'node could not be started' })
    expect(quit).not.toHaveBeenCalled()
    expect(existsSync(restartFile(dir))).toBe(false)
    const throwing = restarts(new FakeIdle(true), {
      spawn: () => {
        throw new Error('spawn EACCES')
      },
    })
    expect(await throwing.restarts.restart('now')).toEqual({ outcome: 'refused', reason: 'node could not be started (spawn EACCES)' })
    expect(throwing.quit).not.toHaveBeenCalled()
  })

  it('two presses start one helper and quit once', async () => {
    readyBuild()
    const { restarts: subject, quit } = restarts(new FakeIdle(true))
    const answers = await Promise.all([subject.restart('now'), subject.restart('now'), subject.restart('idle')])
    expect(answers).toEqual([{ outcome: 'quitting' }, { outcome: 'quitting' }, { outcome: 'quitting' }])
    expect(spawned).toHaveLength(1)
    expect(quit).toHaveBeenCalledTimes(1)
    // Once worfy quits, a press is refused.
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: 'worfy is quitting' })
    expect(spawned).toHaveLength(1)
  })

  it('a Session that begins a turn while the restart is asked for does not stop it', async () => {
    readyBuild()
    const idle = new FakeIdle(true)
    const env = deferred<Record<string, string>>()
    const { restarts: subject, quit } = restarts(idle, { env: () => env.promise })
    const answer = subject.restart('now')
    idle.set(false)
    env.resolve(shellEnv())
    expect(await answer).toEqual({ outcome: 'quitting' })
    expect(spawned).toHaveLength(1)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('pressed while "Restart when idle" asks for its restart, goes ahead though a turn begins meanwhile', async () => {
    readyBuild()
    const idle = new FakeIdle(true)
    const env = deferred<Record<string, string>>()
    const { restarts: subject, quit } = restarts(idle, { env: () => env.promise })
    const waiting = subject.restart('idle')
    const now = subject.restart('now')
    idle.set(false)
    env.resolve(shellEnv())
    expect(await now).toEqual({ outcome: 'quitting' })
    expect(await waiting).toEqual({ outcome: 'quitting' })
    expect(spawned).toHaveLength(1)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('a cancel while the restart is asked for stops it', async () => {
    readyBuild()
    const env = deferred<Record<string, string>>()
    const { restarts: subject, quit } = restarts(new FakeIdle(true), { env: () => env.promise })
    const answer = subject.restart('now')
    expect(await subject.restart('cancel')).toEqual({ outcome: 'cancelled' })
    env.resolve(shellEnv())
    expect(await answer).toEqual({ outcome: 'cancelled' })
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
  })

  it('a cancel while GitHub compares the build with the running commit stops it', async () => {
    readyBuild()
    const compare = deferred<Awaited<ReturnType<UpdateGitHub['compare']>>>()
    let asked = false
    const { restarts: subject, quit } = restarts(new FakeIdle(true), {
      client: {
        compare: () => {
          asked = true
          return compare.promise
        },
      },
    })
    const answer = subject.restart('now')
    await vi.waitFor(() => expect(asked).toBe(true))
    expect(await subject.restart('cancel')).toEqual({ outcome: 'cancelled' })
    compare.resolve({ ok: true, value: { status: 'ahead', files: ['src/main/x.ts'], commits: [] } })
    expect(await answer).toEqual({ outcome: 'cancelled' })
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
  })

  /** GitHub's comparison, held for the first restart that asks it, and answered at once for the ones after. */
  function firstComparisonHeld() {
    const held = deferred<Awaited<ReturnType<UpdateGitHub['compare']>>>()
    let asked = 0
    const client: Pick<UpdateGitHub, 'compare'> = { compare: (base, head) => ((asked += 1) === 1 ? held.promise : aheadClient.compare(base, head)) }
    return { client, asked: () => asked, answer: () => held.resolve({ ok: true, value: { status: 'ahead', files: ['src/main/x.ts'], commits: [] } }) }
  }

  it.each(['worfy', 'press'] as const)('pressed after a cancel by %s, while the restart it cancelled has not ended: a restart of its own (worfy-polish ticket 548)', async (by) => {
    readyBuild()
    const github = firstComparisonHeld()
    const { restarts: subject, quit } = restarts(new FakeIdle(true), { client: github.client })
    // The wait at a Wave boundary: its restart is asked for at the quiet, and the wait ends while GitHub is asked.
    const waited = subject.restart('idle', 'worfy')
    await vi.waitFor(() => expect(github.asked()).toBe(1), { timeout: ms(10_000) })
    await subject.restart('cancel', by)
    const pressed = subject.restart('now')
    github.answer()
    expect(await pressed).toEqual({ outcome: 'quitting' })
    expect(await waited).toEqual({ outcome: 'cancelled' })
    expect(spawned).toHaveLength(1)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('worfy quitting while the restart is asked for stops it', async () => {
    readyBuild()
    const env = deferred<Record<string, string>>()
    const { restarts: subject, quit } = restarts(new FakeIdle(true), { env: () => env.promise })
    const answer = subject.restart('now')
    subject.quitting()
    env.resolve(shellEnv())
    expect(await answer).toEqual({ outcome: 'refused', reason: 'worfy is quitting' })
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
  })
})

describe('Restart when idle', () => {
  it('pressed when all is quiet, keeps waiting when a Session begins a turn while the restart is asked for', async () => {
    readyBuild()
    const idle = new FakeIdle(true)
    const env = deferred<Record<string, string>>()
    const { restarts: subject, quit } = restarts(idle, { env: () => env.promise })
    const answer = subject.restart('idle')
    idle.set(false)
    env.resolve(shellEnv())
    expect(await answer).toEqual({ outcome: 'waiting' })
    expect(subject.pending).toBe(true)
    expect(quit).not.toHaveBeenCalled()
    // The turn ends: the restart the wish kept goes now.
    idle.set(true)
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1))
    expect(spawned).toHaveLength(1)
    expect(subject.pending).toBe(false)
  })

  it('pressed when all is quiet, answers the refusal that is not about work, and keeps no wish', async () => {
    const { restarts: subject } = restarts(new FakeIdle(true))
    expect(await subject.restart('idle')).toEqual({ outcome: 'refused', reason: 'no Update is built and ready' })
    expect(subject.pending).toBe(false)
  })

  it('waits while something works, restarts once all is quiet, and a cancel drops the wish', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const changes = vi.fn()
    const { restarts: subject, quit } = restarts(idle, { onChange: changes })

    expect(await subject.restart('idle')).toEqual({ outcome: 'waiting' })
    expect(subject.pending).toBe(true)
    expect(changes).toHaveBeenCalledTimes(1)
    expect(spawned).toEqual([])

    // A cancel drops the wish: the quiet restarts nothing.
    expect(await subject.restart('cancel')).toEqual({ outcome: 'cancelled' })
    expect(subject.pending).toBe(false)
    idle.set(true)
    await vi.waitFor(() => expect(subject.pending).toBe(false))
    expect(spawned).toEqual([])

    // Armed again, it restarts on the next quiet.
    idle.set(false)
    await subject.restart('idle')
    idle.set(true)
    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1))
    expect(spawned).toHaveLength(1)
    expect(subject.pending).toBe(false)
  })

  it('"Restart now" pressed while the wish waits for work to end: the wish goes, and worfy restarts at once', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const { restarts: subject, quit } = restarts(idle)
    expect(await subject.restart('idle')).toEqual({ outcome: 'waiting' })
    expect(await subject.restart('now')).toEqual({ outcome: 'quitting' })
    expect(subject.pending).toBe(false)
    expect(spawned).toHaveLength(1)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('"Restart now" that is refused still drops the wish of "Restart when idle": the quiet after it restarts nothing', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const { restarts: subject, quit } = restarts(idle)
    expect(await subject.restart('idle')).toEqual({ outcome: 'waiting' })
    // The clone has no helper: the press is refused.
    removeTestTree(join(dir, 'repo', 'scripts'))
    expect(await subject.restart('now')).toMatchObject({ outcome: 'refused' })
    expect(subject.pending).toBe(false)
    idle.set(true)
    await vi.waitFor(() => expect(subject.pending).toBe(false))
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
  })

  it('restarts at once when all is quiet already', async () => {
    readyBuild()
    const { restarts: subject, quit } = restarts(new FakeIdle(true))
    expect(await subject.restart('idle')).toEqual({ outcome: 'quitting' })
    expect(quit).toHaveBeenCalledTimes(1)
  })

  describe('while the Harness is read or installed (worfy-polish ticket 575)', () => {
    /** The wish of a quiet worfy, held by the read; `reading` goes false with `over()`. */
    async function heldByRead(overrides: Parameters<typeof restarts>[1] = {}): Promise<{ subject: Restarts; quit: ReturnType<typeof vi.fn>; answer: ReturnType<Restarts['restart']>; over: () => void }> {
      readyBuild()
      let reading = true
      const looks = vi.fn(() => reading)
      const { restarts: subject, quit } = restarts(new FakeIdle(true), { harnessWorks: looks, ...overrides })
      const answer = subject.restart('idle')
      await vi.waitFor(() => expect(looks.mock.calls.length).toBeGreaterThan(1), { timeout: ms(10_000) })
      expect(spawned).toEqual([])
      expect(quit).not.toHaveBeenCalled()
      return { subject, quit, answer, over: () => (reading = false) }
    }

    it('waits for the read to end, then restarts', async () => {
      const { quit, answer, over } = await heldByRead()
      over()
      expect(await answer).toEqual({ outcome: 'quitting' })
      expect(spawned).toHaveLength(1)
      expect(quit).toHaveBeenCalledTimes(1)
    })

    it('the reads and installs of the Harness are what it waits for', async () => {
      readyBuild()
      const read = deferred<string>()
      const counted = harnessWork(read.promise)
      const { restarts: subject, quit } = restarts(new FakeIdle(true))
      const answer = subject.restart('idle')
      await new Promise((done) => setTimeout(done, 600))
      expect(quit).not.toHaveBeenCalled()
      read.resolve('installed')
      expect(await counted).toBe('installed')
      expect(await answer).toEqual({ outcome: 'quitting' })
    })

    it('a read that hangs holds it no longer than one command may take', async () => {
      readyBuild()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      try {
        const { restarts: subject, quit } = restarts(new FakeIdle(true), { harnessWorks: () => true })
        const answer = subject.restart('idle')
        await vi.advanceTimersByTimeAsync(HARNESS_LIMIT_MS - 1_000)
        expect(quit).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(2_000)
        expect(await answer).toEqual({ outcome: 'quitting' })
        expect(spawned).toHaveLength(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('"Restart now" does not wait, also when it is pressed during the wait', async () => {
      readyBuild()
      const first = restarts(new FakeIdle(true), { harnessWorks: () => true })
      expect(await first.restarts.restart('now')).toEqual({ outcome: 'quitting' })

      spawned = []
      const { subject, quit, answer } = await heldByRead()
      expect(await subject.restart('now')).toEqual({ outcome: 'quitting' })
      await answer
      expect(spawned).toHaveLength(1)
      expect(quit).toHaveBeenCalledTimes(1)
    })

    it('"Roll back" does not wait: its dialog comes at once, and worfy rolls back', async () => {
      previousCopy()
      const { subject, quit, answer } = await heldByRead()
      const confirm = vi.fn(() => Promise.resolve(true))
      expect(await subject.rollback(confirm)).toEqual({ outcome: 'quitting' })
      expect(confirm).toHaveBeenCalledTimes(1)
      await answer
      expect(spawned.map((each) => each.args.includes('--rollback'))).toEqual([true])
      expect(quit).toHaveBeenCalledTimes(1)
    })

    it('"Roll back" answered with Cancel: the restart that waited does not begin under the dialog, and comes after its pause', async () => {
      previousCopy()
      const pauses: (() => void)[] = []
      const { subject, quit, answer, over } = await heldByRead({ timer: (run) => (pauses.push(run), () => undefined) })
      const asked = deferred<boolean>()
      const rollback = subject.rollback(() => asked.promise)
      over()
      expect(await answer).toEqual({ outcome: 'waiting' })
      expect(subject.pending).toBe(true)
      expect(spawned).toEqual([])
      asked.resolve(false)
      expect(await rollback).toEqual({ outcome: 'cancelled' })
      expect(pauses).toHaveLength(1)
      pauses[0]?.()
      await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1), { timeout: ms(10_000) })
      expect(spawned.map((each) => each.args.includes('--rollback'))).toEqual([false])
    })

    it('the restart that stepped back leaves the place to the roll back: a "Restart now" under its dialog is refused', async () => {
      previousCopy()
      const { subject, answer, over } = await heldByRead()
      const asked = deferred<boolean>()
      const rollback = subject.rollback(() => asked.promise)
      over()
      await answer
      expect(await subject.restart('now')).toMatchObject({ outcome: 'refused', reason: 'a roll back is under way' })
      asked.resolve(true)
      expect(await rollback).toEqual({ outcome: 'quitting' })
      expect(spawned.map((each) => each.args.includes('--rollback'))).toEqual([true])
    })

    it('"Roll back" does not step in before a "Restart now" that is under way', async () => {
      previousCopy()
      const env = deferred<Record<string, string>>()
      readyBuild()
      const { restarts: subject } = restarts(new FakeIdle(true), { env: () => env.promise })
      const idle = subject.restart('idle')
      const now = subject.restart('now')
      expect(await subject.rollback(() => Promise.resolve(true))).toEqual({ outcome: 'refused', reason: 'a restart is under way' })
      env.resolve(shellEnv())
      expect(await now).toEqual({ outcome: 'quitting' })
      await idle
      expect(spawned.map((each) => each.args.includes('--rollback'))).toEqual([false])
    })

    it('a cancel during the wait: no restart', async () => {
      const { subject, quit, answer } = await heldByRead()
      expect(await subject.restart('cancel')).toEqual({ outcome: 'cancelled' })
      expect(await answer).toEqual({ outcome: 'cancelled' })
      expect(spawned).toEqual([])
      expect(quit).not.toHaveBeenCalled()
    })
  })

  it('a cancel before the quiet: no restart', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const { restarts: subject, quit } = restarts(idle)
    await subject.restart('idle')
    expect(await subject.restart('cancel')).toEqual({ outcome: 'cancelled' })
    idle.set(true)
    await new Promise((done) => setImmediate(done))
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
  })

  it('a cancel that comes while the quiet starts the restart wins', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const env = deferred<Record<string, string>>()
    const { restarts: subject, quit } = restarts(idle, { env: () => env.promise })
    await subject.restart('idle')
    idle.set(true)
    expect(await subject.restart('cancel')).toEqual({ outcome: 'cancelled' })
    env.resolve(shellEnv())
    await new Promise((done) => setImmediate(done))
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
    expect(subject.pending).toBe(false)
  })

  it('a quit of worfy with the wish pending restarts nothing, also when the Sessions then close', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const { restarts: subject, quit } = restarts(idle)
    await subject.restart('idle')
    subject.quitting()
    expect(subject.pending).toBe(false)
    idle.set(true)
    await new Promise((done) => setImmediate(done))
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
    expect(await subject.restart('idle')).toEqual({ outcome: 'refused', reason: 'worfy is quitting' })
  })
})

describe('"Restart when idle" that meets a refusal at the quiet (worfy-polish ticket 335)', () => {
  /** GitHub's comparison as the test sets it, counted. */
  const github = () => {
    const state = { offline: true, asked: 0 }
    const client: Pick<UpdateGitHub, 'compare'> = {
      compare: () => {
        state.asked += 1
        return Promise.resolve(state.offline ? { ok: false, reason: 'offline' } : { ok: true, value: { status: 'ahead', files: ['src/main/x.ts'], commits: [] } })
      },
    }
    return { state, client }
  }
  /** The pauses the wish began; `elapse` ends the last one, unless it was cancelled. */
  const clock = () => {
    const pauses: { ms: number; run: () => void; cancelled: boolean }[] = []
    return {
      pauses,
      timer: (run: () => void, ms: number) => {
        const pause = { ms, run, cancelled: false }
        pauses.push(pause)
        return () => void (pause.cancelled = true)
      },
      elapse: () => {
        const last = pauses.at(-1)
        if (last !== undefined && !last.cancelled) last.run()
      },
    }
  }
  /** Lets the restart's awaits (the environment, the comparison) run. */
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done))
  }
  const REFUSED_OFFLINE = 'whether 0.6.0+bbbbbbb is newer than the copy that runs is not known (offline)'

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('a comparison that failed, then one that is made: one restart, and nothing is told as given up', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const { state, client } = github()
    const { timer, elapse } = clock()
    const { restarts: subject, quit } = restarts(idle, { client, timer })
    expect(await subject.restart('idle')).toEqual({ outcome: 'waiting' })
    idle.set(true)
    await settle()
    expect(subject.pending).toBe(true)
    expect(subject.refused).toBeUndefined()

    state.offline = false
    elapse()
    await settle()
    expect(quit).toHaveBeenCalledTimes(1)
    expect(spawned).toHaveLength(1)
    expect(subject.pending).toBe(false)
  })

  it('does not ask GitHub at each quiet within the pause; the first quiet after it asks again', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const { state, client } = github()
    const { timer, elapse } = clock()
    const { restarts: subject, quit } = restarts(idle, { client, timer })
    await subject.restart('idle')
    for (let i = 0; i < 4; i++) {
      idle.set(true)
      await settle()
      idle.set(false)
    }
    expect(state.asked).toBe(1)
    // The pause ends while something works: nothing is asked until the next quiet.
    elapse()
    await settle()
    expect(state.asked).toBe(1)
    state.offline = false
    idle.set(true)
    await settle()
    expect(state.asked).toBe(2)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('the pause doubles from a minute to a quarter of an hour, and a new wish begins at a minute', async () => {
    readyBuild()
    const { client } = github()
    const { timer, elapse, pauses } = clock()
    const { restarts: subject } = restarts(new FakeIdle(true), { client, timer })
    // Pressed when all is quiet: it waits too.
    expect(await subject.restart('idle')).toEqual({ outcome: 'waiting' })
    for (let i = 0; i < 5; i++) {
      elapse()
      await settle()
    }
    expect(pauses.map((pause) => pause.ms)).toEqual([RESTART_RETRY_MS, 2 * RESTART_RETRY_MS, 4 * RESTART_RETRY_MS, 8 * RESTART_RETRY_MS, RESTART_RETRY_MAX_MS, RESTART_RETRY_MAX_MS])
    await subject.restart('cancel')
    await subject.restart('idle')
    expect(pauses.at(-1)?.ms).toBe(RESTART_RETRY_MS)
  })

  it('the next Update builds at the quiet: worfy restarts into that one once it is ready', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const { timer, elapse } = clock()
    const { restarts: subject, quit } = restarts(idle, { timer })
    await subject.restart('idle')
    changeUpdateState((state) => ({ ...state, build: { phase: 'building', sha: PREVIOUS_SHA, version: '0.7.0+ccccccc' } }), stateFile)
    // The build makes the clone anew: it has no helper meanwhile.
    removeTestTree(join(dir, 'repo', 'scripts'))
    idle.set(true)
    await settle()
    expect(subject.pending).toBe(true)
    expect(quit).not.toHaveBeenCalled()

    mkdirSync(dirname(helperScript(dir)), { recursive: true })
    writeFileSync(helperScript(dir), '// stands in for scripts/install-stable.mjs\n')
    changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha: PREVIOUS_SHA, version: '0.7.0+ccccccc', appPath } }), stateFile)
    elapse()
    await settle()
    expect(quit).toHaveBeenCalledTimes(1)
    expect(JSON.parse(readFileSync(restartFile(dir), 'utf8'))).toMatchObject({ action: 'install', sha: PREVIOUS_SHA })
  })

  it('a refusal that is not of the moment ends the wish, and `refused` tells the windows why with the same change', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const { timer, pauses } = clock()
    const seen: { pending: boolean; refused: string | undefined }[] = []
    const { restarts: subject } = restarts(idle, { timer, env: () => Promise.resolve({ PATH: '' }), onChange: () => seen.push({ pending: subject.pending, refused: subject.refused?.reason }) })
    await subject.restart('idle')
    idle.set(true)
    await settle()
    expect(pauses).toEqual([])
    expect(subject.refused).toEqual({ reason: NODE_MISSING, at: '2026-10-31T10:00:00.000Z' })
    expect(seen).toEqual([
      { pending: true, refused: undefined },
      { pending: false, refused: NODE_MISSING },
    ])
    // The next press takes it away.
    idle.set(false)
    await subject.restart('idle')
    expect(subject.refused).toBeUndefined()
  })

  it('a press that gets the refusal as its answer is not told a second time; a wish of worfy itself is', async () => {
    readyBuild()
    const { restarts: subject } = restarts(new FakeIdle(true), { env: () => Promise.resolve({ PATH: '' }) })
    expect(await subject.restart('idle')).toEqual({ outcome: 'refused', reason: NODE_MISSING })
    expect(subject.refused).toBeUndefined()
    expect(await subject.restart('idle', 'worfy')).toEqual({ outcome: 'refused', reason: NODE_MISSING })
    expect(subject.refused?.reason).toBe(NODE_MISSING)
  })

  it('a press answered `waiting` heard no reason: the refusal its wish ends with later is told', async () => {
    readyBuild()
    const { state, client } = github()
    const { timer, elapse } = clock()
    const { restarts: subject } = restarts(new FakeIdle(true), { client, timer })
    expect(await subject.restart('idle')).toEqual({ outcome: 'waiting' })
    state.offline = false
    removeTestTree(join(dir, 'repo', 'scripts'))
    elapse()
    await settle()
    expect(subject.pending).toBe(false)
    expect(subject.refused?.reason).toContain('the clone of Update has no ')
  })

  it('`refusal` is of this wish and of this moment: a new wish has none, and neither has one that work holds after its pause', async () => {
    readyBuild()
    const idle = new FakeIdle(true)
    const { client } = github()
    const { timer, elapse } = clock()
    const { restarts: subject } = restarts(idle, { client, timer })
    await subject.restart('idle')
    expect(subject.intent.refusal).toBe(REFUSED_OFFLINE)
    idle.set(false)
    expect(subject.intent.refusal).toBe(REFUSED_OFFLINE)
    await subject.restart('cancel')
    await subject.restart('idle')
    expect(subject.intent.refusal).toBeNull()

    idle.set(true)
    await settle()
    expect(subject.intent.refusal).toBe(REFUSED_OFFLINE)
    idle.set(false)
    elapse()
    expect(subject.intent.refusal).toBeNull()
  })

  it('cancelled in the pause: nothing is tried again', async () => {
    readyBuild()
    const idle = new FakeIdle(true)
    const { state, client } = github()
    const { timer, pauses } = clock()
    const { restarts: subject, quit } = restarts(idle, { client, timer })
    await subject.restart('idle')
    expect(await subject.restart('cancel')).toEqual({ outcome: 'cancelled' })
    expect(pauses.map((pause) => pause.cancelled)).toEqual([true])
    state.offline = false
    idle.set(false)
    idle.set(true)
    await settle()
    expect(state.asked).toBe(1)
    expect(quit).not.toHaveBeenCalled()
  })

  it('cancelled while GitHub is asked: the refusal that comes then begins no pause and tells nothing', async () => {
    readyBuild()
    const held = deferred<Awaited<ReturnType<UpdateGitHub['compare']>>>()
    const { timer, pauses } = clock()
    const { restarts: subject } = restarts(new FakeIdle(true), { client: { compare: () => held.promise }, timer })
    const answer = subject.restart('idle')
    await settle()
    await subject.restart('cancel')
    held.resolve({ ok: false, reason: 'offline' })
    expect(await answer).toMatchObject({ outcome: 'refused', reason: REFUSED_OFFLINE })
    expect(pauses).toEqual([])
    expect(subject.pending).toBe(false)
    expect(subject.refused).toBeUndefined()
  })

  it('a wish cancelled and made anew while GitHub is asked is kept, and gets a restart of its own', async () => {
    readyBuild()
    const held = deferred<Awaited<ReturnType<UpdateGitHub['compare']>>>()
    let asked = 0
    const client: Pick<UpdateGitHub, 'compare'> = { compare: (base, head) => ((asked += 1) === 1 ? held.promise : aheadClient.compare(base, head)) }
    const { restarts: subject, quit } = restarts(new FakeIdle(true), { client })
    void subject.restart('idle')
    await settle()
    await subject.restart('cancel')
    const second = subject.restart('idle')
    held.resolve({ ok: true, value: { status: 'ahead', files: [], commits: [] } })
    expect(await second).toEqual({ outcome: 'waiting' })
    await settle()
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('the snapshot of the service carries the reason to the windows', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const { restarts: subject } = restarts(idle, { env: () => Promise.resolve({ PATH: '' }) })
    const service = new UpdateService({ enabled: true, running: () => ({ commit: RUNNING_SHA, version: '0.5.0+aaaaaaa' }), client: {} as UpdateGitHub, stateFile: () => stateFile, broadcast: () => undefined, restarts: subject })
    expect(service.snapshot()).not.toHaveProperty('restartRefused')
    await service.restart('idle')
    idle.set(true)
    await settle()
    expect(service.snapshot()).toMatchObject({ restartWhenIdle: false, restartRefused: { reason: NODE_MISSING } })
  })
})

describe('a ready build that is not ahead of the copy that runs now (worfy-polish ticket 53)', () => {
  /** A comparison that answers `status`, or null (GitHub does not know a commit), or a failed read. */
  const answering = (answer: 'ahead' | 'behind' | 'diverged' | 'identical' | null | 'offline'): Pick<UpdateGitHub, 'compare'> => ({
    compare: (base, head) => {
      compared.push(`${base}...${head}`)
      if (answer === 'offline') return Promise.resolve({ ok: false, reason: 'offline' })
      return Promise.resolve({ ok: true, value: answer === null ? null : { status: answer, files: ['src/main/x.ts'], commits: [] } })
    },
  })

  it('asks GitHub whether the build is ahead of the running commit before the helper starts', async () => {
    readyBuild()
    const { restarts: subject } = restarts(new FakeIdle(true))
    expect(await subject.restart('now')).toEqual({ outcome: 'quitting' })
    expect(compared).toEqual([`${RUNNING_SHA}...${BUILT_SHA}`])
  })

  it('a build whose commit is an ancestor of the running one is not installed: set aside, its reason in state.json', async () => {
    readyBuild()
    changeUpdateState((state) => ({ ...state, available: { sha: BUILT_SHA, version: '0.6.0+bbbbbbb', quiet: false } }), stateFile)
    const onChange = vi.fn()
    const { restarts: subject, quit } = restarts(new FakeIdle(true), { client: answering('behind'), onChange })

    const answer = await subject.restart('now')

    const reason = '0.6.0+bbbbbbb was not installed: it is older than the copy that runs'
    expect(answer).toEqual({ outcome: 'refused', reason })
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
    expect(existsSync(restartFile(dir))).toBe(false)
    const state = readUpdateState(stateFile)
    // The build is idle, so the "ready" toast goes (toasts.ts, drawReady); the Available update of that commit goes too.
    expect(state.build).toEqual({ phase: 'idle' })
    expect(state.available).toBeNull()
    expect(state.discarded).toEqual({ sha: BUILT_SHA, version: '0.6.0+bbbbbbb', running: RUNNING_SHA, reason, at: '2026-10-31T10:00:00.000Z' })
    expect(onChange).toHaveBeenCalled()
  })

  it.each([
    ['diverged', 'it has diverged from the copy that runs'],
    ['identical', 'it is the same as the copy that runs'],
    [null, 'GitHub does not know it or the commit that runs'],
  ] as const)('a comparison that answers %s sets the build aside too', async (status, why) => {
    readyBuild()
    const { restarts: subject } = restarts(new FakeIdle(true), { client: answering(status) })
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: `0.6.0+bbbbbbb was not installed: ${why}` })
    expect(spawned).toEqual([])
    expect(readUpdateState(stateFile).build.phase).toBe('idle')
  })

  it('a build of the running commit is set aside without asking GitHub', async () => {
    readyBuild()
    const { restarts: subject } = restarts(new FakeIdle(true), { running: () => ({ commit: BUILT_SHA.slice(0, 7), version: '0.6.0+bbbbbbb' }) })
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: '0.6.0+bbbbbbb was not installed: it is the commit that runs' })
    expect(compared).toEqual([])
    expect(spawned).toEqual([])
  })

  it('a comparison that could not be made refuses and keeps the build for the next press', async () => {
    readyBuild()
    const { restarts: subject } = restarts(new FakeIdle(true), { client: answering('offline') })
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: 'whether 0.6.0+bbbbbbb is newer than the copy that runs is not known (offline)', temporary: true })
    expect(spawned).toEqual([])
    const state = readUpdateState(stateFile)
    expect(state.build.phase).toBe('ready')
    expect(state.discarded).toBeUndefined()
  })

  it('"Restart when idle" asks the same question: an older build is set aside and the wish dropped', async () => {
    readyBuild()
    const idle = new FakeIdle(false)
    const { restarts: subject } = restarts(idle, { client: answering('behind') })
    expect(await subject.restart('idle')).toEqual({ outcome: 'waiting' })
    idle.set(true)
    await vi.waitFor(() => expect(subject.pending).toBe(false))
    expect(spawned).toEqual([])
    expect(readUpdateState(stateFile).discarded?.reason).toBe('0.6.0+bbbbbbb was not installed: it is older than the copy that runs')
  })

  it('another build that becomes ready while the comparison runs is not installed unchecked', async () => {
    readyBuild()
    const held = deferred<Awaited<ReturnType<UpdateGitHub['compare']>>>()
    const { restarts: subject } = restarts(new FakeIdle(true), { client: { compare: () => held.promise } })
    const answer = subject.restart('now')
    changeUpdateState((state) => ({ ...state, build: { ...state.build, sha: PREVIOUS_SHA, version: '0.7.0+ccccccc' } }), stateFile)
    held.resolve({ ok: true, value: { status: 'ahead', files: ['src/main/x.ts'], commits: [] } })
    expect(await answer).toEqual({ outcome: 'refused', reason: 'another Update became ready while this one was checked: press Restart now again', temporary: true })
    expect(spawned).toEqual([])
  })
})

describe('a Canvas that is not saved (worfy-polish ticket 472)', () => {
  /** The watch over a world where nothing works but a Session while `disk.working`, and one Canvas cannot be written while `disk.full`. */
  function overFullDisk() {
    const disk = { full: true, failed: false, working: false }
    const watch = new IdleWatch({
      sources: { sessions: () => (disk.working ? [{ state: 'busy', backgroundTasks: 0 }] : []), autopilot: () => [], unsaved: () => (disk.failed ? [{ name: 'demo', reason: 'the disk is full' }] : []), saveCanvases: () => void (disk.failed = disk.full) },
      observe: () => () => undefined,
    })
    return { disk, watch }
  }

  it('"Restart when idle" does not restart while the write fails, asks nobody, and goes by itself once it is written', async () => {
    readyBuild()
    const { disk, watch } = overFullDisk()
    const mayLose = vi.fn(() => Promise.resolve(true))
    const { restarts: subject, quit } = restarts(watch, { mayLose })
    const stop = watch.start()
    try {
      // The write is tried right before the helper would start, and fails.
      expect(await subject.restart('idle')).toEqual({ outcome: 'waiting' })
      expect(spawned).toEqual([])
      expect(existsSync(restartFile(dir))).toBe(false)
      expect(subject.pending).toBe(true)

      disk.full = false
      watch.recheck()
      await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1), { timeout: ms(1000) })
      expect(spawned).toHaveLength(1)
      expect(mayLose).not.toHaveBeenCalled()
    } finally {
      stop()
    }
  })

  it('the roll back asks after its dialog when only the Canvas holds it; Cancel starts nothing, a yes rolls back', async () => {
    previousCopy()
    const { watch } = overFullDisk()
    const steps: string[] = []
    const answers = [false, true]
    const { restarts: subject, quit } = restarts(watch, { mayLose: (action) => (steps.push(action), Promise.resolve(answers.shift() ?? false)) })
    const confirm = () => (steps.push('dialog'), Promise.resolve(true))
    expect(await subject.rollback(confirm)).toEqual({ outcome: 'cancelled' })
    expect(existsSync(restartFile(dir))).toBe(false)
    expect(quit).not.toHaveBeenCalled()

    expect(await subject.rollback(confirm)).toEqual({ outcome: 'quitting' })
    expect(steps).toEqual(['dialog', 'rollback', 'dialog', 'rollback'])
    expect(spawned[0]?.args).toContain('--rollback')
    expect(calls).toEqual(['spawn', 'quit'])
  })

  it('the roll back is refused while a Session works too: before the dialog, after it with no question, and after a yes', async () => {
    previousCopy()
    const { disk, watch } = overFullDisk()
    const mayLose = vi.fn(() => {
      disk.working = true
      return Promise.resolve(true)
    })
    const { restarts: subject } = restarts(watch, { mayLose })
    const refused = { outcome: 'refused', busy: true, reason: expect.stringContaining('a Session is working') as unknown as string }
    disk.working = true
    const confirm = vi.fn(() => {
      disk.working = true
      return Promise.resolve(true)
    })
    expect(await subject.rollback(confirm)).toEqual(refused)
    expect(confirm).not.toHaveBeenCalled()

    disk.working = false
    expect(await subject.rollback(confirm)).toEqual(refused)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(mayLose).not.toHaveBeenCalled()

    disk.working = false
    expect(await subject.rollback(() => Promise.resolve(true))).toEqual(refused)
    expect(mayLose).toHaveBeenCalledTimes(1)
    expect(spawned).toEqual([])
  })

  it('a quit during the dialog of the roll back: no question, and no roll back', async () => {
    previousCopy()
    const { watch } = overFullDisk()
    const mayLose = vi.fn(() => Promise.resolve(true))
    const { restarts: subject } = restarts(watch, { mayLose })
    const answer = subject.rollback(() => {
      subject.quitting()
      return Promise.resolve(true)
    })
    expect(await answer).toEqual({ outcome: 'refused', reason: 'worfy is quitting' })
    expect(mayLose).not.toHaveBeenCalled()
    expect(spawned).toEqual([])
  })

  it('"Restart now" asks before anything is started: Cancel leaves worfy as it is, and a yes restarts', async () => {
    readyBuild()
    let asked = deferred<boolean>()
    const { restarts: subject, quit } = restarts(new FakeIdle(false), { mayLose: () => asked.promise })
    const first = subject.restart('now')
    await new Promise((done) => setImmediate(done))
    expect(spawned).toEqual([])
    asked.resolve(false)
    expect(await first).toEqual({ outcome: 'cancelled' })
    expect(existsSync(restartFile(dir))).toBe(false)
    expect(quit).not.toHaveBeenCalled()

    asked = deferred<boolean>()
    const second = subject.restart('now')
    asked.resolve(true)
    expect(await second).toEqual({ outcome: 'quitting' })
    expect(calls).toEqual(['spawn', 'quit'])
  })

  it('a cancel of the restart while the question stands wins over a yes', async () => {
    readyBuild()
    const asked = deferred<boolean>()
    const mayLose = vi.fn(() => asked.promise)
    const { restarts: subject } = restarts(new FakeIdle(true), { mayLose })
    const answer = subject.restart('now')
    await vi.waitFor(() => expect(mayLose).toHaveBeenCalled(), { timeout: ms(1000) })
    await subject.restart('cancel')
    asked.resolve(true)
    expect(await answer).toEqual({ outcome: 'cancelled' })
    expect(spawned).toEqual([])
  })

  it('a build that is refused is refused without a question', async () => {
    const mayLose = vi.fn(() => Promise.resolve(true))
    const { restarts: subject } = restarts(new FakeIdle(true), { mayLose })
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: 'no Update is built and ready' })
    expect(mayLose).not.toHaveBeenCalled()
  })
})

describe('Roll back', () => {
  it('does nothing when the dialog says Cancel', async () => {
    previousCopy()
    const { restarts: subject, quit } = restarts(new FakeIdle(true))
    const confirm = vi.fn(() => Promise.resolve(false))
    expect(await subject.rollback(confirm)).toEqual({ outcome: 'cancelled' })
    expect(confirm).toHaveBeenCalledWith(PREVIOUS_SHA.slice(0, 7))
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
    expect(existsSync(restartFile(dir))).toBe(false)
  })

  it('runs the helper with --rollback and no build when the dialog says Roll back', async () => {
    previousCopy()
    // The restart that kept this copy named its version.
    writeFileSync(restartFile(dir), JSON.stringify({ action: 'install', version: '0.5.0+aaaaaaa', sha: RUNNING_SHA, from: { sha: PREVIOUS_SHA, version: '0.4.0+ccccccc' }, harness: true, at: '2026-10-30T10:00:00.000Z' }))
    const { restarts: subject, quit } = restarts(new FakeIdle(true), { env: () => Promise.resolve({ ...shellEnv(), WORFY_STABLE_PREBUILT: '/somewhere' }) })
    const confirm = vi.fn(() => Promise.resolve(true))

    expect(await subject.rollback(confirm)).toEqual({ outcome: 'quitting' })

    expect(confirm).toHaveBeenCalledWith('0.4.0+ccccccc')
    const [call] = spawned as [Spawned]
    expect(call.args).toEqual([helperScript(dir), target, '--wait-pid', String(PID), '--rollback', '--relaunch', '--result', resultFile(dir)])
    expect(call.args).not.toContain('--keep-previous')
    expect(call.options.env.WORFY_STABLE_PREBUILT).toBeUndefined()
    expect(calls).toEqual(['spawn', 'quit'])
    expect(quit).toHaveBeenCalledTimes(1)
    expect(JSON.parse(readFileSync(restartFile(dir), 'utf8'))).toMatchObject({
      action: 'rollback',
      version: '0.4.0+ccccccc',
      sha: PREVIOUS_SHA,
      from: { sha: RUNNING_SHA, version: '0.5.0+aaaaaaa' },
      harness: true,
    })
  })

  it('is refused without a previous copy, before any dialog', async () => {
    const { restarts: subject } = restarts(new FakeIdle(true))
    const confirm = vi.fn(() => Promise.resolve(true))
    expect(await subject.rollback(confirm)).toEqual({ outcome: 'refused', reason: 'no previous version is kept' })
    // A file with the name of the copy, next to its metadata, is no copy.
    const paths = previousPaths(process.platform, target)
    mkdirSync(dirname(paths.copy), { recursive: true })
    writeFileSync(paths.copy, 'not a copy')
    writeFileSync(paths.metadata, JSON.stringify({ commit: PREVIOUS_SHA }))
    expect(await subject.rollback(confirm)).toEqual({ outcome: 'refused', reason: 'no previous version is kept' })
    removeTestTree(paths.copy)
    removeTestTree(paths.metadata)
    // A folder without its file is no copy either.
    mkdirSync(paths.copy, { recursive: true })
    expect(await subject.rollback(confirm)).toEqual({ outcome: 'refused', reason: 'no previous version is kept' })
    expect(confirm).not.toHaveBeenCalled()
    expect(spawned).toEqual([])
  })

  it('is refused while something works, before the dialog and after it', async () => {
    previousCopy()
    const idle = new FakeIdle(false)
    const { restarts: subject, quit } = restarts(idle)
    const confirm = vi.fn(() => Promise.resolve(true))
    expect(await subject.rollback(confirm)).toEqual({ outcome: 'refused', reason: 'a Session is working or waits for your answer, or Autopilot, a scheduled run or a move of workflow files is under way', busy: true })
    expect(confirm).not.toHaveBeenCalled()

    idle.set(true)
    const asked = deferred<boolean>()
    const answer = subject.rollback(() => asked.promise)
    // A second press while the dialog is open is refused; so is a restart.
    expect(await subject.rollback(confirm)).toEqual({ outcome: 'refused', reason: 'a restart is under way' })
    expect(await subject.restart('now')).toEqual({ outcome: 'refused', reason: 'a roll back is under way', temporary: true })
    idle.set(false)
    asked.resolve(true)
    expect(await answer).toMatchObject({ outcome: 'refused', busy: true })
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
  })
})

describe('At the start', () => {
  const settle = (): void => settleLastRestart({ dir, stateFile, target, platform: process.platform })

  it('a result file gives lastRestart and is removed; restart.json stays', () => {
    readyBuild()
    const waveBoundary = { sha: BUILT_SHA, version: '0.6.0+bbbbbbb', at: '2026-10-31T09:00:00.000Z', projects: [{ projectId: 'demo-00000007', epic: 'demo-epic' }], expired: false }
    changeUpdateState((state) => ({ ...state, available: { sha: BUILT_SHA, version: '0.6.0+bbbbbbb', quiet: false }, waveBoundary }), stateFile)
    previousCopy(RUNNING_SHA)
    writeFileSync(restartFile(dir), JSON.stringify({ action: 'install', version: '0.6.0+bbbbbbb', sha: BUILT_SHA, from: { sha: RUNNING_SHA, version: '0.5.0+aaaaaaa' }, harness: true, at: '2026-10-31T10:00:00.000Z' }))
    writeFileSync(resultFile(dir), JSON.stringify({ ok: true, action: 'install', commit: BUILT_SHA, previous: previousPaths(process.platform, target).copy, notes: [] }))

    settle()

    const state = readUpdateState(stateFile)
    expect(state.lastRestart).toEqual({ ok: true, action: 'install', version: '0.6.0+bbbbbbb', at: '2026-10-31T10:00:00.000Z' })
    expect(state.previous).toEqual({ version: '0.5.0+aaaaaaa' })
    // The build installed is no Update to restart into any more.
    expect(state.build).toEqual({ phase: 'idle' })
    // Nor does the next Update take over the Projects told of it: restart.json has them.
    expect(state.waveBoundary).toBeNull()
    expect(state.available).toBeNull()
    expect(existsSync(resultFile(dir))).toBe(false)
    expect(existsSync(restartFile(dir))).toBe(true)
  })

  it('a refusal of the helper gives ok: false with its reason, and the build stays ready', () => {
    readyBuild()
    writeFileSync(restartFile(dir), JSON.stringify({ action: 'install', version: '0.6.0+bbbbbbb', sha: BUILT_SHA, from: { sha: RUNNING_SHA, version: '0.5.0+aaaaaaa' }, harness: true, at: '2026-10-31T10:00:00.000Z' }))
    writeFileSync(resultFile(dir), JSON.stringify({ ok: false, action: 'install', commit: null, previous: null, reason: 'process 4242 is still running after 120 s: nothing was changed', notes: [] }))

    settle()

    const state = readUpdateState(stateFile)
    expect(state.lastRestart).toEqual({ ok: false, action: 'install', version: '0.6.0+bbbbbbb', reason: 'process 4242 is still running after 120 s: nothing was changed', at: '2026-10-31T10:00:00.000Z' })
    expect(state.build.phase).toBe('ready')
    expect(state.previous).toBeNull()
    expect(existsSync(resultFile(dir))).toBe(false)
  })

  it('lastRestart carries the time of the restart it ends (restart.json `at`): two equal failures stay two', () => {
    readyBuild()
    const record = (at: string) => ({ action: 'install', version: '0.6.0+bbbbbbb', sha: BUILT_SHA, from: { sha: RUNNING_SHA, version: '0.5.0+aaaaaaa' }, harness: true, at })
    const failure = { ok: false, action: 'install', commit: null, previous: null, reason: 'EBUSY: resource busy or locked', notes: [] }
    writeFileSync(restartFile(dir), JSON.stringify(record('2026-10-31T10:00:00.000Z')))
    writeFileSync(resultFile(dir), JSON.stringify(failure))
    settle()
    const first = readUpdateState(stateFile).lastRestart
    writeFileSync(restartFile(dir), JSON.stringify(record('2026-10-31T11:00:00.000Z')))
    writeFileSync(resultFile(dir), JSON.stringify(failure))
    settle()
    const second = readUpdateState(stateFile).lastRestart
    expect(first).toMatchObject({ ok: false, reason: 'EBUSY: resource busy or locked', at: '2026-10-31T10:00:00.000Z' })
    expect(second).toMatchObject({ ok: false, reason: 'EBUSY: resource busy or locked', at: '2026-10-31T11:00:00.000Z' })
  })

  it('without restart.json, or with one of the other action, lastRestart has no `at`', () => {
    writeFileSync(resultFile(dir), JSON.stringify({ ok: false, action: 'install', commit: null, previous: null, reason: 'no record', notes: [] }))
    settle()
    expect(readUpdateState(stateFile).lastRestart).toEqual({ ok: false, action: 'install', version: '', reason: 'no record' })
    writeFileSync(restartFile(dir), JSON.stringify({ action: 'rollback', version: '0.5.0+aaaaaaa', sha: RUNNING_SHA, from: { sha: BUILT_SHA, version: '0.6.0+bbbbbbb' }, harness: true, at: '2026-10-31T10:00:00.000Z' }))
    writeFileSync(resultFile(dir), JSON.stringify({ ok: false, action: 'install', commit: null, previous: null, reason: 'not ours', notes: [] }))
    settle()
    expect(readUpdateState(stateFile).lastRestart).not.toHaveProperty('at')
  })

  it('a result that does not read is a failed restart', () => {
    writeFileSync(resultFile(dir), '{ half a')
    settle()
    expect(readUpdateState(stateFile).lastRestart).toMatchObject({ ok: false, action: 'install', reason: expect.stringContaining('could not be read') })
    expect(existsSync(resultFile(dir))).toBe(false)
  })

  it('a roll back names the commit it left (rolledBackFrom), which goes quiet; no previous copy is left', () => {
    readyBuild()
    changeUpdateState((state) => ({ ...state, available: { sha: BUILT_SHA, version: '0.6.0+bbbbbbb', quiet: false } }), stateFile)
    writeFileSync(restartFile(dir), JSON.stringify({ action: 'rollback', version: '0.5.0+aaaaaaa', sha: RUNNING_SHA, from: { sha: BUILT_SHA, version: '0.6.0+bbbbbbb' }, harness: true, at: '2026-10-31T10:00:00.000Z' }))
    writeFileSync(resultFile(dir), JSON.stringify({ ok: true, action: 'rollback', commit: RUNNING_SHA, previous: null, notes: [] }))

    settle()

    const state = readUpdateState(stateFile)
    expect(state.lastRestart).toEqual({ ok: true, action: 'rollback', version: '0.5.0+aaaaaaa', at: '2026-10-31T10:00:00.000Z' })
    expect(state.rolledBackFrom).toBe(BUILT_SHA)
    expect(state.available).toEqual({ sha: BUILT_SHA, version: '0.6.0+bbbbbbb', quiet: true })
    expect(state.build).toEqual({ phase: 'idle' })
    expect(state.previous).toBeNull()
  })

  it('without a result file only previous is read', () => {
    previousCopy()
    settle()
    const state = readUpdateState(stateFile)
    expect(state.lastRestart).toBeNull()
    expect(state.previous).toEqual({ version: PREVIOUS_SHA.slice(0, 7) })
  })
})

describe('The service', () => {
  const client: UpdateGitHub = {
    headOfMain: () => Promise.resolve({ ok: false, reason: 'offline' }),
    ciOk: () => Promise.resolve({ ok: false, reason: 'offline' }),
    compare: () => Promise.resolve({ ok: false, reason: 'offline' }),
    packageVersion: () => Promise.resolve({ ok: false, reason: 'offline' }),
  }

  it('off, refuses a restart and a roll back', async () => {
    const service = new UpdateService({ enabled: false, running: () => ({ commit: '', version: '' }), client, stateFile: () => stateFile, broadcast: () => undefined })
    const off = { outcome: 'refused', reason: 'Update is off in this copy of worfy' }
    expect(await service.restart('now')).toEqual(off)
    expect(await service.rollback(() => Promise.resolve(true))).toEqual(off)
    expect(service.snapshot().restartWhenIdle).toBe(false)
  })

  it('off with restarts at hand, still refuses a restart and a roll back and never reaches them', async () => {
    const restarts = { restart: vi.fn(), rollback: vi.fn(), pending: false } as unknown as Restarts
    const service = new UpdateService({ enabled: false, running: () => ({ commit: '', version: '' }), client, stateFile: () => stateFile, broadcast: () => undefined, restarts })
    const off = { outcome: 'refused', reason: 'Update is off in this copy of worfy' }
    expect(await service.restart('now')).toEqual(off)
    expect(await service.rollback(() => Promise.resolve(true))).toEqual(off)
    expect(restarts.restart).not.toHaveBeenCalled()
    expect(restarts.rollback).not.toHaveBeenCalled()
  })

  it('keeps idle in the state, reads the last restart at the start and shows the wish in the snapshot', async () => {
    readyBuild()
    writeFileSync(resultFile(dir), JSON.stringify({ ok: true, action: 'install', commit: BUILT_SHA, previous: null, notes: [] }))
    let busy = true
    const listeners = new Set<() => void>()
    const watch = new IdleWatch({
      sources: { sessions: () => (busy ? [{ state: 'busy', backgroundTasks: 0 }] : []), autopilot: () => [] },
      observe: (listener) => {
        const each = (): void => listener('s1', { type: 'state', state: busy ? 'busy' : 'idle', error: null })
        listeners.add(each)
        return () => listeners.delete(each)
      },
    })
    const sent: UpdateSnapshot[] = []
    const { restarts: subject, quit } = restarts(watch)
    const service = new UpdateService({ enabled: true, running: () => ({ commit: RUNNING_SHA, version: '0.5.0+aaaaaaa' }), client, stateFile: () => stateFile, broadcast: (snapshot) => sent.push(snapshot), idle: watch, restarts: subject })
    const stop = service.start()
    try {
      expect(readUpdateState(stateFile).idle).toBe(false)
      expect(readUpdateState(stateFile).lastRestart).toMatchObject({ ok: true, action: 'install' })
      expect(existsSync(resultFile(dir))).toBe(false)

      expect(await service.restart('idle')).toEqual({ outcome: 'waiting' })
      expect(service.snapshot().restartWhenIdle).toBe(true)

      busy = false
      for (const each of listeners) each()
      await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1))
      expect(readUpdateState(stateFile).idle).toBe(true)
      expect(sent.at(-1)?.idle).toBe(true)
      expect(service.snapshot().restartWhenIdle).toBe(false)
    } finally {
      stop()
    }
    // Stopped, the watch follows nothing.
    expect(listeners.size).toBe(0)
  })

  it('a state file that cannot be written either: the windows still see that worfy waits, with "Restart when idle" (worfy-polish ticket 472)', () => {
    readyBuild()
    changeUpdateState((state) => ({ ...state, idle: true }), stateFile)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const watch = new IdleWatch({ sources: { sessions: () => [], autopilot: () => [], unsaved: () => [{ name: 'demo', reason: 'the disk is full' }] }, observe: () => () => undefined })
    const { restarts: subject } = restarts(watch)
    const service = new UpdateService({ enabled: true, running: () => ({ commit: RUNNING_SHA, version: '0.5.0+aaaaaaa' }), client, stateFile: () => stateFile, broadcast: () => undefined, idle: watch, restarts: subject })
    const write = vi.spyOn(jsonFile, 'writeJsonFile').mockImplementation(() => {
      throw Object.assign(new Error('no space'), { code: 'ENOSPC' })
    })
    const stop = service.start()
    try {
      expect(readUpdateState(stateFile).idle).toBe(true)
      expect(service.snapshot().idle).toBe(false)
    } finally {
      stop()
      write.mockRestore()
      error.mockRestore()
    }
  })
})

describe('The helper process', () => {
  it('gets its arguments whole and runs in the folder of Update, detached, after worfy quits', async () => {
    readyBuild()
    const seen = join(root, 'seen by the helper.json')
    // The stand-in helper writes down what it got, once, and ends.
    writeFileSync(
      helperScript(dir),
      `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), prebuilt: process.env.WORFY_STABLE_PREBUILT ?? null, token: process.env.GH_TOKEN ?? null }))\n`,
    )
    const { restarts: subject, quit } = restarts(new FakeIdle(true), { spawn: undefined })

    expect(await subject.restart('now')).toEqual({ outcome: 'quitting' })
    expect(quit).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(existsSync(seen)).toBe(true), { timeout: ms(10_000), interval: 50 })
    // Written whole under one name: read once it is there.
    await vi.waitFor(() => JSON.parse(readFileSync(seen, 'utf8')) as unknown, { timeout: ms(5_000), interval: 50 })
    const got = JSON.parse(readFileSync(seen, 'utf8')) as { args: string[]; cwd: string; prebuilt: string | null; token: string | null }
    expect(got.args).toEqual([target, '--wait-pid', String(PID), '--keep-previous', '--relaunch', '--result', resultFile(dir)])
    const real = (path: string): string => realpathSync.native(path).toLowerCase()
    expect(real(got.cwd)).toBe(real(dir))
    expect(got.prebuilt).toBe(appPath)
    expect(got.token).toBeNull()
  })
})

// worfy-update ticket 14: the build number of the copy that ran goes into restart.json, so the
// previous copy and the roll back are named by number later; a record without one names the build
// version as before (the tests above).
describe('build numbers (worfy-update ticket 14)', () => {
  const numbered = () => ({ commit: RUNNING_SHA, version: '0.5.0+aaaaaaa', number: 1187 })

  it('an install keeps the number of the copy that ran in restart.json', async () => {
    readyBuild()
    const { restarts: subject } = restarts(new FakeIdle(true), { running: numbered })
    expect(await subject.restart('now')).toEqual({ outcome: 'quitting' })
    expect(JSON.parse(readFileSync(restartFile(dir), 'utf8'))).toMatchObject({ from: { sha: RUNNING_SHA, version: '0.5.0+aaaaaaa', number: 1187 } })
  })

  it('the start gives `previous` that number, and the roll back dialog names the previous copy by it', async () => {
    previousCopy(RUNNING_SHA)
    writeFileSync(restartFile(dir), JSON.stringify({ action: 'install', version: '0.6.0+bbbbbbb', sha: BUILT_SHA, from: { sha: RUNNING_SHA, version: '0.5.0+aaaaaaa', number: 1187 }, harness: true, at: '2026-10-31T10:00:00.000Z' }))
    writeFileSync(resultFile(dir), JSON.stringify({ ok: true, action: 'install', commit: BUILT_SHA, previous: previousPaths(process.platform, target).copy, notes: [] }))
    settleLastRestart({ dir, stateFile, target, platform: process.platform })
    expect(readUpdateState(stateFile).previous).toEqual({ version: '0.5.0+aaaaaaa', number: 1187 })

    const { restarts: subject } = restarts(new FakeIdle(true), { running: () => ({ commit: BUILT_SHA, version: '0.6.0+bbbbbbb', number: 1191 }) })
    const confirm = vi.fn(() => Promise.resolve(false))
    expect(await subject.rollback(confirm)).toEqual({ outcome: 'cancelled' })
    expect(confirm).toHaveBeenCalledWith('0.5.1187')
  })

  it('an install that did not take effect names the copy that runs instead by its number', () => {
    readyBuild()
    writeFileSync(restartFile(dir), JSON.stringify({ action: 'install', version: '0.6.0+bbbbbbb', sha: BUILT_SHA, from: { sha: RUNNING_SHA, version: '0.5.0+aaaaaaa', number: 1187 }, harness: true, at: '2026-10-31T10:00:00.000Z' }))
    writeFileSync(resultFile(dir), JSON.stringify({ ok: true, action: 'install', commit: BUILT_SHA, previous: null, notes: [] }))
    settleLastRestart({ dir, stateFile, target, running: numbered(), platform: process.platform })
    expect(readUpdateState(stateFile).lastRestart).toMatchObject({ ok: false, reason: '0.5.1187 runs instead: the new copy did not start, or was rolled back by hand' })
  })
})
