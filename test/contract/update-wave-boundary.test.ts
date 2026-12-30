// The restart at a Wave boundary (worfy-dev-speed ticket 07) over restart.ts and wave-boundary.ts: a built Update
// with "Install updates at a Wave boundary" on asks for "Restart when idle"; while a Wave is in work (something works)
// nothing restarts, the quiet restarts once and restart.json names the Projects told, and 3 h without a quiet drop the
// wish and mark the wait expired, which the toast reads, without a restart. Then the start after: the Orchestrator of
// each Project told, idle before the restart, gets «worfy updated to <version>; continue <epic>» with the Epic's
// wave-brief and a notice line; a third such restart within the hour continues nothing.
//
// The Update side is a temporary folder with a stand-in spawn, as test/contract/update-restart.test.ts has it: no
// helper runs and no app quits. "Nothing works" is a stand-in signal the test sets. The continuation is Continuity
// over a Project without live-sessions.json (its Orchestrator was idle) and a stand-in Orchestrator Session.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Continuity, type ContinuedSession, type ContinuityDeps } from '../../src/main/agent/continuity'
import { UpdateService } from '../../src/main/ipc/update'
import type { UpdateGitHub } from '../../src/main/update/github'
import type { IdleSignal } from '../../src/main/update/idle'
import { helperScript, restartFile, restartRecordSchema, Restarts, resultFile, type SpawnDetached } from '../../src/main/update/restart'
import { changeUpdateState, readUpdateState } from '../../src/main/update/state'
import { boundaryMessageOver, forgetWaveContinued, heldWaves, holdWave, noteWaveContinued, releaseWave, settleWave, WAVE_BOUNDARY_LIMIT_MS, WaveBoundary, waveContinuedOf, waveRestart, type WaveBoundaryProject } from '../../src/main/update/wave-boundary'
import { waveBoundaryText } from '../../src/shared/agent/continue-plan'
import { maskedSession } from './masked-session'
import { parseLiveSessions } from '../live-sessions'
import { removeTestTree } from '../remove'
import { findScriptNode } from '../script-node'
import { assertTemporaryStableCopy } from '../update-stub'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined, quit: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  shell: { openPath: () => Promise.resolve('') },
}))

const BUILT_SHA = 'b'.repeat(40)
const RUNNING_SHA = 'a'.repeat(40)
const VERSION = '0.6.0+bbbbbbb'
const PROJECT = 'demo-00000007'
const TOLD: WaveBoundaryProject[] = [{ projectId: PROJECT, epic: 'demo-epic' }]
const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** When the clock of the wait begins. */
const START = Date.now()
const NEXT_SHA = 'd'.repeat(40)

let scratch: string

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-wave-restart-')))
})

afterEach(() => removeTestTree(scratch))

/** "Nothing works" as the test sets it, telling its subscribers of each change, as IdleWatch does. */
function quietSignal(initial: boolean): IdleSignal & { set(value: boolean): void } {
  let value = initial
  const listeners = new Set<(idle: boolean) => void>()
  return {
    get idle() {
      return value
    },
    recheck: () => value,
    held: () => null,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(next) {
      value = next
      for (const listener of [...listeners]) listener(next)
    },
  }
}

/** The Update side with a ready build, Restarts over `idle`, the wait for a Wave boundary over them, and the service the buttons call. */
function updateAtBoundary(idle: IdleSignal, github: { offline: boolean; status?: 'behind'; running?: string } = { offline: false }, projects: () => readonly WaveBoundaryProject[] = () => TOLD, mayLose?: () => Promise<boolean>) {
  const dir = join(scratch, 'update')
  const stateFile = join(dir, 'state.json')
  const target = join(scratch, 'Applications', process.platform === 'win32' ? 'worfy-stable' : 'worfy-stable.app')
  assertTemporaryStableCopy(target)
  const appPath = join(dir, 'repo', 'dist', 'built.app')
  mkdirSync(dirname(helperScript(dir)), { recursive: true })
  writeFileSync(helperScript(dir), '// stands in for scripts/install-stable.mjs; never run by this test\n')
  mkdirSync(appPath, { recursive: true })
  changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha: BUILT_SHA, version: VERSION, appPath, log: 'build.log' } }), stateFile)
  const spawned: string[][] = []
  const quits: number[] = []
  /** The pauses of the wish after a refusal of the moment: each runs what comes after it. */
  const pauses: (() => void)[] = []
  const spawn: SpawnDetached = (_file, args) => {
    spawned.push([...args])
    return { pid: 777, on: () => undefined, unref: () => undefined }
  }
  // The system's node the helper would start with, found on the PATH it is given.
  const env = { PATH: dirname(findScriptNode(process.env)), ...(process.platform === 'win32' ? { PATHEXT: '.COM;.EXE;.BAT;.CMD' } : {}) }
  const restarts = new Restarts({
    dir,
    stateFile: () => stateFile,
    target: () => target,
    pid: 4242,
    env: () => Promise.resolve(env),
    running: () => ({ commit: github.running ?? RUNNING_SHA, version: '0.5.0+aaaaaaa' }),
    idle,
    onDiscard: () => void boundary.check(),
    client: { compare: () => Promise.resolve(github.offline ? { ok: false, reason: 'offline' } : { ok: true, value: { status: github.status ?? 'ahead', files: [], commits: [] } }) },
    timer: (run) => {
      pauses.push(run)
      return () => undefined
    },
    quit: () => quits.push(1),
    ...(mayLose === undefined ? {} : { mayLose }),
    spawn,
    platform: process.platform === 'win32' ? 'win32' : 'darwin',
  })
  const timers: { ms: number; run: () => void }[] = []
  const sent: string[] = []
  /** The Projects whose Waves the wait let go, one list per time. */
  const wentOn: (readonly string[])[] = []
  /** The setting "Install updates at a Wave boundary", and how far the clock of the wait is ahead. */
  const world = { on: true, ahead: 0 }
  const boundary = new WaveBoundary({
    stateFile: () => stateFile,
    enabled: () => world.on,
    projects: () => Promise.resolve(projects()),
    send: (_projectId, text) => {
      sent.push(text)
      return Promise.resolve()
    },
    restart: (when) => restarts.restart(when, 'worfy'),
    pending: () => restarts.pending,
    quiet: () => idle.recheck(),
    refusal: () => restarts.intent.refusal,
    tell: (reason) => restarts.tellRefused(reason),
    goOn: (projectIds) => wentOn.push(projectIds),
    leaving: () => restarts.leaving,
    now: () => new Date(START + world.ahead),
    timer: (run, ms) => {
      timers.push({ ms, run })
      return () => undefined
    },
    log: () => undefined,
  })
  const service = new UpdateService({
    enabled: true,
    running: () => ({ commit: RUNNING_SHA, version: '0.5.0+aaaaaaa' }),
    client: {} as UpdateGitHub,
    stateFile: () => stateFile,
    broadcast: () => undefined,
    restarts,
    waveBoundary: boundary,
  })
  /** Another build becomes ready in the place of the one before, and the wait looks. */
  const nextReady = async (sha: string, version: string): Promise<void> => {
    changeUpdateState((state) => ({ ...state, build: { phase: 'building', sha, version } }), stateFile)
    await boundary.check()
    changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha, version, appPath, log: 'build.log' } }), stateFile)
    await boundary.check()
  }
  /** Another build in the place of the one before is at `phase`, and the wait looks. */
  const nextIs = async (phase: 'building' | 'failed' | 'idle'): Promise<void> => {
    changeUpdateState((state) => ({ ...state, build: phase === 'idle' ? { phase } : { phase, sha: NEXT_SHA, version: '0.7.0+ddddddd' } }), stateFile)
    await boundary.check()
  }
  return { dir, stateFile, restarts, boundary, service, spawned, quits, timers, sent, pauses, world, nextReady, nextIs, wentOn }
}

/** Lets the restart's awaits (the environment, the comparison) run. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((done) => setTimeout(done, 0))
}

describe('the restart at a Wave boundary', () => {
  it('a Wave in work holds it; the quiet restarts, and restart.json names the Projects told', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    await settle()
    expect(update.sent.map((text) => text.split('\n')[0])).toEqual([`Update ${VERSION} is ready: finish this Wave, start no new one.`])
    // The Wave is in work: nothing restarts, the wish waits.
    expect(update.spawned).toEqual([])
    expect(update.restarts.pending).toBe(true)

    idle.set(true)
    await settle()
    expect(update.spawned).toHaveLength(1)
    expect(update.quits).toEqual([1])
    const record = restartRecordSchema.parse(JSON.parse(readFileSync(restartFile(update.dir), 'utf8')))
    expect(record).toMatchObject({ action: 'install', sha: BUILT_SHA, version: VERSION, cause: 'update', waveBoundary: TOLD })
  })

  it('3 h without a quiet: the wish goes, the wait is expired for the toast, and no restart comes', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    expect(update.timers.map((timer) => timer.ms)).toEqual([WAVE_BOUNDARY_LIMIT_MS])
    update.timers[0]?.run()
    await settle()
    expect(update.restarts.pending).toBe(false)
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ sha: BUILT_SHA, version: VERSION, expired: true })
    // The Wave does run: its toast says so, and nothing else is told.
    expect(readUpdateState(update.stateFile).waveBoundary?.failed).toBeUndefined()
    expect(update.restarts.refused).toBeUndefined()

    // The quiet that comes after the limit restarts nothing, and the next look sends no second message.
    idle.set(true)
    await update.boundary.check()
    await settle()
    expect(update.spawned).toEqual([])
    expect(update.sent).toHaveLength(1)
  })

  it('the Wave ends while GitHub cannot be asked: the wait tries again, and the restart is the one at the Wave boundary (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const github = { offline: true }
    const update = updateAtBoundary(idle, github)
    await update.boundary.check()
    idle.set(true)
    await settle()
    expect(update.spawned).toEqual([])
    github.offline = false
    update.pauses.at(-1)?.()
    await settle()
    expect(update.quits).toEqual([1])
    expect(restartRecordSchema.parse(JSON.parse(readFileSync(restartFile(update.dir), 'utf8'))).waveBoundary).toEqual(TOLD)
  })

  it.each([
    ['nothing works at the end', true],
    ['a person works again at the end', false],
  ])('the Wave ended and GitHub could not be asked for 3 h: the end names that reason, not the Wave; %s (worfy-polish ticket 335)', async (_, quietAtEnd) => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle, { offline: true })
    await update.boundary.check()
    idle.set(true)
    await settle()
    idle.set(quietAtEnd)
    update.timers[0]?.run()
    await settle()
    // `failed`: the toast "the Wave did not end within 3 h" stays away.
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ expired: true, failed: true })
    expect(update.restarts.refused?.reason).toBe(`whether ${VERSION} is newer than the copy that runs is not known (offline)`)
    expect(update.restarts.pending).toBe(false)
  })

  it('a short quiet without a network, then a Wave that runs for the 3 h: the end names the Wave, not the old refusal (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle, { offline: true })
    await update.boundary.check()
    idle.set(true)
    await settle()
    idle.set(false)
    update.pauses.at(-1)?.()
    update.timers[0]?.run()
    await settle()
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ expired: true })
    expect(readUpdateState(update.stateFile).waveBoundary?.failed).toBeUndefined()
    expect(update.restarts.refused).toBeUndefined()
  })

  it('a refused "Restart now" leaves the wait its wish: the end of the Wave restarts, and the Projects told get their continue (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const github = { offline: true }
    const update = updateAtBoundary(idle, github)
    await update.boundary.check()
    expect(await update.service.restart('now')).toMatchObject({ outcome: 'refused' })
    await settle()
    expect(update.restarts.pending).toBe(true)
    github.offline = false
    idle.set(true)
    await settle()
    expect(update.quits).toEqual([1])
    expect(restartRecordSchema.parse(JSON.parse(readFileSync(restartFile(update.dir), 'utf8'))).waveBoundary).toEqual(TOLD)
    // One message to the Orchestrator, not a second one.
    expect(update.sent).toHaveLength(1)
  })

  it('"Restart now" that the person took back over a Canvas that is not saved: the wait asks for its restart again, and nobody is asked then (worfy-polish ticket 472)', async () => {
    const idle = quietSignal(false)
    let asked = 0
    const update = updateAtBoundary(idle, { offline: false }, () => TOLD, () => {
      asked += 1
      return Promise.resolve(false)
    })
    await update.boundary.check()
    expect(await update.service.restart('now')).toEqual({ outcome: 'cancelled' })
    await settle()
    expect(update.restarts.pending).toBe(true)
    expect(update.spawned).toEqual([])
    idle.set(true)
    await settle()
    expect(update.quits).toEqual([1])
    expect(asked).toBe(1)
  })

  it('the 3 h run out while the wait’s own restart is being asked for: it does not come (worfy-polish ticket 472)', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    idle.set(true)
    update.timers[0]?.run()
    await settle()
    expect(update.spawned).toEqual([])
    expect(update.restarts.pending).toBe(false)
  })

  describe('the question of "Restart now" about a Canvas stands (worfy-polish ticket 472)', () => {
    /** The wait's own wish, then the press, whose question waits for `answer`. */
    async function asked() {
      let answer: (lose: boolean) => void = () => undefined
      const question = new Promise<boolean>((done) => (answer = done))
      let asks = 0
      const update = updateAtBoundary(quietSignal(false), { offline: false }, () => TOLD, () => {
        asks += 1
        return question
      })
      await update.boundary.check()
      const pressed = update.service.restart('now')
      await settle()
      expect(asks).toBe(1)
      expect(update.spawned).toEqual([])
      return { update, answer, pressed }
    }

    it('the 3 h run out: a yes after it still restarts into the same build', async () => {
      const { update, answer, pressed } = await asked()
      update.timers[0]?.run()
      expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ expired: true })
      answer(true)
      expect(await pressed).toEqual({ outcome: 'quitting' })
      expect(update.quits).toEqual([1])
    })

    it('a newer build becomes ready: a yes after it restarts nothing and says why', async () => {
      const { update, answer, pressed } = await asked()
      await update.nextReady(NEXT_SHA, '0.7.0+ddddddd')
      answer(true)
      expect(await pressed).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('another Update became ready') as unknown as string })
      expect(update.spawned).toEqual([])
    })
  })

  it('a refused "Restart now", and GitHub out of reach for the 3 h: the end tells that reason (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle, { offline: true })
    await update.boundary.check()
    await update.service.restart('now')
    await settle()
    idle.set(true)
    await settle()
    update.timers[0]?.run()
    await settle()
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ expired: true, failed: true })
    expect(update.restarts.refused?.reason).toBe(`whether ${VERSION} is newer than the copy that runs is not known (offline)`)
  })

  it('a refusal that ended the wish asked for again is final: no later look asks once more (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const github = { offline: true }
    const update = updateAtBoundary(idle, github)
    await update.boundary.check()
    await update.service.restart('now')
    await settle()
    github.offline = false
    removeTestTree(join(update.dir, 'repo', 'scripts'))
    idle.set(true)
    await settle()
    const told = update.restarts.refused
    expect(told?.reason).toContain('the clone of Update has no ')
    idle.set(false)
    await update.boundary.check()
    expect(update.restarts.pending).toBe(false)
    expect(update.restarts.refused).toEqual(told)
  })

  it('"Restart now" refused in a quiet for the moment alone is asked for again (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const github = { offline: true }
    const update = updateAtBoundary(idle, github)
    await update.boundary.check()
    idle.set(true)
    await settle()
    await update.service.restart('now')
    await settle()
    expect(update.restarts.pending).toBe(true)
    github.offline = false
    update.pauses.at(-1)?.()
    await settle()
    expect(update.quits).toEqual([1])
  })

  it('"Restart now" finally refused in a quiet has its answer: nothing asks again at once, and the end of the 3 h tells that reason (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle, { offline: true })
    await update.boundary.check()
    idle.set(true)
    await settle()
    removeTestTree(join(update.dir, 'repo', 'scripts'))
    expect(await update.service.restart('now')).toMatchObject({ outcome: 'refused' })
    await settle()
    expect(update.restarts.pending).toBe(false)
    expect(update.restarts.refused).toBeUndefined()
    // A person works at the end: the reason still is why worfy did not restart.
    idle.set(false)
    update.timers[0]?.run()
    await settle()
    expect(update.restarts.refused?.reason).toContain('the clone of Update has no ')
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ expired: true, failed: true })
  })

  it('a refused "Restart now" is no reason of what came after it: another press of the owner, or the next Update (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(true)
    const github = { offline: true }
    const update = updateAtBoundary(idle, github)
    await update.boundary.check()
    const scripts = join(update.dir, 'repo', 'scripts')
    const refusedForGood = async (): Promise<void> => {
      removeTestTree(scripts)
      expect(await update.service.restart('now')).toMatchObject({ outcome: 'refused' })
      mkdirSync(scripts, { recursive: true })
      writeFileSync(helperScript(update.dir), '// stands in for scripts/install-stable.mjs\n')
    }
    await refusedForGood()
    idle.set(false)
    await update.nextReady(NEXT_SHA, '0.7.0+ddddddd')
    update.timers.at(-1)?.run()
    // Work held the restart of the next one.
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ sha: NEXT_SHA, expired: true })
    expect(readUpdateState(update.stateFile).waveBoundary?.failed).toBeUndefined()

    await update.nextReady('e'.repeat(40), '0.8.0+eeeeeee')
    idle.set(true)
    await settle()
    await refusedForGood()
    idle.set(false)
    await update.service.restart('idle')
    update.timers.at(-1)?.run()
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ sha: 'e'.repeat(40), expired: true })
    expect(readUpdateState(update.stateFile).waveBoundary?.failed).toBeUndefined()
  })

  it('"Restart now" finally refused while the Wave runs is asked for again at its end, and the reason is told then (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    removeTestTree(join(update.dir, 'repo', 'scripts'))
    await update.service.restart('now')
    await settle()
    expect(update.restarts.pending).toBe(true)
    idle.set(true)
    await settle()
    expect(update.restarts.refused?.reason).toContain('the clone of Update has no ')
  })

  it('a "Restart when idle" of the owner that is refused at once has its answer: the end of the 3 h tells the reason, nothing before it (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    await update.service.restart('cancel')
    removeTestTree(join(update.dir, 'repo', 'scripts'))
    idle.set(true)
    const answer = await update.service.restart('idle')
    expect(answer.outcome).toBe('refused')
    await settle()
    expect(update.restarts.refused).toBeUndefined()
    update.timers[0]?.run()
    await settle()
    expect(update.restarts.refused?.reason).toContain('the clone of Update has no ')
  })

  it('the wish the owner cancelled is not asked for again, by a refused "Restart now" neither, and the end of the 3 h says it was cancelled (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle, { offline: true })
    await update.boundary.check()
    await update.service.restart('cancel')
    await update.service.restart('now')
    await settle()
    expect(update.restarts.pending).toBe(false)
    idle.set(true)
    await update.boundary.check()
    await settle()
    expect(update.spawned).toEqual([])
    update.timers[0]?.run()
    await settle()
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ expired: true, failed: true })
    expect(update.restarts.refused?.reason).toBe('"Restart when idle" was cancelled')
  })

  it("the owner's own wish still waits at the end of the 3 h: nothing is told as given up (worfy-polish ticket 335)", async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle, { offline: true })
    await update.boundary.check()
    await update.service.restart('idle')
    idle.set(true)
    await settle()
    update.timers[0]?.run()
    await settle()
    expect(update.restarts.pending).toBe(true)
    expect(update.restarts.refused).toBeUndefined()
    // A Wave that ended is not blamed all the same.
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ expired: true, failed: true })
  })

  it('the next Update becomes ready after the Wave ended: the Project told for the one before gets its continue after the restart (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    let inWork: WaveBoundaryProject[] = [...TOLD, { projectId: 'demo-00000008', epic: 'old-epic' }]
    const update = updateAtBoundary(idle, { offline: false }, () => inWork)
    await update.boundary.check()
    update.world.ahead = 2 * HOUR
    // Meanwhile the first Project has merged its Wave and has no Ticket in work; the second one has gone on to another Epic.
    inWork = [{ projectId: 'demo-00000008', epic: 'new-epic' }]
    await update.nextReady(NEXT_SHA, '0.7.0+ddddddd')
    // The message goes to the one with an Epic in work alone.
    expect(update.sent).toHaveLength(3)
    // The next Update has 3 h of its own.
    expect(update.timers.at(-1)?.ms).toBe(WAVE_BOUNDARY_LIMIT_MS)
    idle.set(true)
    await settle()
    expect(update.quits).toEqual([1])
    const record = restartRecordSchema.parse(JSON.parse(readFileSync(restartFile(update.dir), 'utf8')))
    expect(record).toMatchObject({ sha: NEXT_SHA, waveBoundary: [...TOLD, { projectId: 'demo-00000008', epic: 'new-epic' }] })
  })

  it('a chain of Updates, each ready while the wait of the one before is alive: each waits its own 3 h, and a Project told for the first gets its continue after the last (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    let inWork: readonly WaveBoundaryProject[] = TOLD
    const update = updateAtBoundary(idle, { offline: false }, () => inWork)
    await update.boundary.check()
    inWork = []
    const LAST_SHA = 'e'.repeat(40)
    update.world.ahead = 2 * HOUR + 50 * MINUTE
    await update.nextReady(NEXT_SHA, '0.7.0+ddddddd')
    update.world.ahead = 5 * HOUR + 40 * MINUTE
    await update.nextReady(LAST_SHA, '0.8.0+eeeeeee')
    // The wait of the last one ends at 8:40.
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ sha: LAST_SHA, projects: TOLD, at: new Date(START + 5 * HOUR + 40 * MINUTE).toISOString() })
    expect(update.timers.map((timer) => timer.ms)).toEqual([WAVE_BOUNDARY_LIMIT_MS, WAVE_BOUNDARY_LIMIT_MS, WAVE_BOUNDARY_LIMIT_MS])
    idle.set(true)
    await settle()
    expect(update.quits).toEqual([1])
    expect(restartRecordSchema.parse(JSON.parse(readFileSync(restartFile(update.dir), 'utf8')))).toMatchObject({ sha: LAST_SHA, waveBoundary: TOLD })
  })

  it('an Update ready after the 3 h of the one before begins without its Projects, though nothing ended that wait (worfy-polish ticket 335)', async () => {
    let inWork: readonly WaveBoundaryProject[] = TOLD
    const update = updateAtBoundary(quietSignal(false), { offline: false }, () => inWork)
    await update.boundary.check()
    inWork = []
    update.world.ahead = 3 * HOUR
    await update.nextReady(NEXT_SHA, '0.7.0+ddddddd')
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ sha: NEXT_SHA, projects: [], expired: false })
  })

  it('a record that is two days old leaves no Project to the next Update (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle, { offline: false }, () => [])
    changeUpdateState((state) => ({ ...state, waveBoundary: { sha: 'c'.repeat(40), version: '0.5.9+ccccccc', at: new Date(START - 48 * HOUR).toISOString(), projects: TOLD, expired: false } }), update.stateFile)
    await update.boundary.check()
    idle.set(true)
    await settle()
    expect(update.quits).toEqual([1])
    expect(restartRecordSchema.parse(JSON.parse(readFileSync(restartFile(update.dir), 'utf8'))).waveBoundary).toEqual([])
  })

  it('the setting turned off ends the record: turned on again, the next Update begins without the Projects told before (worfy-polish ticket 335)', async () => {
    let inWork: readonly WaveBoundaryProject[] = TOLD
    const update = updateAtBoundary(quietSignal(false), { offline: false }, () => inWork)
    await update.boundary.check()
    update.world.on = false
    await update.boundary.check()
    expect(update.restarts.pending).toBe(false)
    expect(readUpdateState(update.stateFile).waveBoundary).toBeNull()
    // The Project told goes on with its Epic now.
    releaseWave(update.stateFile, PROJECT)
    inWork = []
    update.world.on = true
    await update.nextReady(NEXT_SHA, '0.7.0+ddddddd')
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ sha: NEXT_SHA, projects: [] })
  })

  it('the setting turned off leaves the end of a wait that was over: turned on again, the same Update does not wait anew (worfy-polish ticket 335)', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    update.timers[0]?.run()
    update.world.on = false
    await update.boundary.check()
    update.world.on = true
    await update.boundary.check()
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ sha: BUILT_SHA, expired: true })
    expect(update.sent).toHaveLength(1)
    expect(update.restarts.pending).toBe(false)
  })

  it('a cancel pressed while the Orchestrators are told is kept (worfy-polish ticket 335)', async () => {
    let press: () => Promise<unknown> = () => Promise.resolve()
    const update = updateAtBoundary(quietSignal(false), { offline: false }, () => {
      void press()
      return TOLD
    })
    press = () => update.service.restart('cancel')
    await update.boundary.check()
    await settle()
    expect(update.sent).toHaveLength(1)
    expect(update.restarts.pending).toBe(false)
  })

  it('a cancel is for the Update it was pressed at: the next one waits for its Wave boundary again (worfy-polish ticket 335)', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    await update.service.restart('cancel')
    changeUpdateState((state) => ({ ...state, build: { ...state.build, sha: 'd'.repeat(40), version: '0.7.0+ddddddd' } }), update.stateFile)
    await update.boundary.check()
    expect(update.restarts.pending).toBe(true)
  })

  it('a wait that was over leaves no Project to the next Update (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle, { offline: false }, () => [])
    changeUpdateState((state) => ({ ...state, waveBoundary: { sha: 'c'.repeat(40), version: '0.5.9+ccccccc', at: new Date().toISOString(), projects: TOLD, expired: true } }), update.stateFile)
    await update.boundary.check()
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ sha: BUILT_SHA, projects: [], expired: false })
  })

  it('a refusal that ended the wish was told then: the end of the 3 h tells nothing more and does not blame the Wave (worfy-polish ticket 335)', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    removeTestTree(join(update.dir, 'repo', 'scripts'))
    idle.set(true)
    await settle()
    const told = update.restarts.refused
    expect(told?.reason).toContain('the clone of Update has no ')
    idle.set(false)
    update.timers[0]?.run()
    await settle()
    expect(update.restarts.refused).toEqual(told)
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ expired: true, failed: true })
  })

  it('"Restart now" pressed while it waits is the restart at the Wave boundary too: restart.json names the Projects told', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    expect(await update.restarts.restart('now')).toEqual({ outcome: 'quitting' })
    expect(restartRecordSchema.parse(JSON.parse(readFileSync(restartFile(update.dir), 'utf8'))).waveBoundary).toEqual(TOLD)
  })

  it('after the 3 h the wait is over: a later "Restart now" is an ordinary restart and names no Project', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    update.timers[0]?.run()
    await settle()
    expect(await update.restarts.restart('now')).toEqual({ outcome: 'quitting' })
    expect(restartRecordSchema.parse(JSON.parse(readFileSync(restartFile(update.dir), 'utf8'))).waveBoundary).toBeUndefined()
  })

  it('the Projects told for another build are not carried into the restart of this one', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    changeUpdateState((state) => ({ ...state, waveBoundary: { sha: 'c'.repeat(40), version: '0.5.9+ccccccc', at: new Date().toISOString(), projects: TOLD, expired: false } }), update.stateFile)
    expect(await update.restarts.restart('now')).toEqual({ outcome: 'quitting' })
    expect(restartRecordSchema.parse(JSON.parse(readFileSync(restartFile(update.dir), 'utf8'))).waveBoundary).toBeUndefined()
  })

  it('a failed install of the build ends the wait: the start after does not run the helper again, even in a quiet', async () => {
    const idle = quietSignal(true)
    const update = updateAtBoundary(idle)
    const at = new Date(Date.now() - 10 * MINUTE).toISOString()
    // The helper refused the swap and started the old copy; the next start read its result.
    changeUpdateState(
      (state) => ({
        ...state,
        waveBoundary: { sha: BUILT_SHA, version: VERSION, at, projects: TOLD, expired: false },
        lastRestart: { ok: false, action: 'install', version: VERSION, reason: 'a process of the copy still runs', at: new Date(Date.now() - 5 * MINUTE).toISOString() },
      }),
      update.stateFile,
    )
    await update.boundary.check()
    await settle()
    expect(update.spawned).toEqual([])
    expect(update.restarts.pending).toBe(false)
    expect(update.sent).toEqual([])
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ sha: BUILT_SHA, expired: true, failed: true })
  })

  it('a "Restart when idle" the owner pressed before the wait began outlives the 3 h too', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.service.restart('idle')
    await update.boundary.check()
    update.timers[0]?.run()
    await settle()
    expect(update.restarts.pending).toBe(true)
  })

  it('the owner\'s own "Restart when idle" outlives the 3 h of the wait', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    // The owner presses "Restart when idle" while the wait runs, through the service the buttons call: the wish is the
    // owner's from now on.
    expect(await update.service.restart('idle')).toEqual({ outcome: 'waiting' })
    update.timers[0]?.run()
    await settle()
    expect(update.restarts.pending).toBe(true)
    idle.set(true)
    await settle()
    expect(update.spawned).toHaveLength(1)
  })
})

// ── the start after the restart ─────────────────────────────────────────────────────────────────

/** The Orchestrator Session the continuation opens: what it was sent and told. */
function orchestratorSession(): ContinuedSession & { sent: string[]; own: boolean[]; notices: string[]; times: unknown[]; queues: { texts: string[]; paused: boolean }[] } {
  const sent: string[] = []
  const own: boolean[] = []
  const notices: string[] = []
  /** The time each notice names, as the event carries it for a window in another time zone. */
  const times: unknown[] = []
  const queues: { texts: string[]; paused: boolean }[] = []
  return { sent, own, notices, times, queues, send: (text, _attached, options) => own.push(options?.own === true) && sent.push(text), notice: (text, time?: unknown) => void (notices.push(text), times.push(time)), adoptQueue: ({ items, paused }) => queues.push({ texts: items.map((item) => item.text), paused }) }
}

/** One start of worfy at `startedAt` over the Update folder: a Project with no live-sessions.json (its Orchestrator was idle). */
function startAfter(dir: string, stateFile: string, startedAt: number, live: string | null = null, wave: Partial<ContinuityDeps['wave']> = {}, given: Partial<ContinuityDeps> = {}) {
  const session = orchestratorSession()
  const briefs: string[] = []
  /** The pause of the Project (worfy-polish ticket 183): on now; pressed while the wave-brief is read; the Orchestrator worked in since. */
  const pause = { on: false, duringBrief: false, worked: false, claim: 'none' as 'none' | 'owns' | 'cut-off' | 'unknown' }
  const deps: ContinuityDeps = {
    paused: () => pause.on,
    untouched: () => !pause.worked,
    run: () => pause.claim,
    projects: () => [{ id: PROJECT, root: join(scratch, 'repo'), dataDir: join(scratch, 'data', PROJECT) }],
    before: () => parseLiveSessions(live, () => undefined),
    transcript: () => Promise.resolve(null),
    previous: () => Promise.resolve(null),
    exited: () => Promise.resolve(true),
    kill: () => undefined,
    orchestrator: () => Promise.resolve(session),
    node: () => Promise.reject(new Error('no Session Node is continued in this test')),
    keptSession: () => null,
    interrupted: () => undefined,
    noteContinued: () => undefined,
    updatedAt: () => Promise.resolve(null),
    now: () => startedAt,
    clock: () => '04:10',
    log: () => undefined,
    wave: {
      restart: () => Promise.resolve(waveRestart(dir, BUILT_SHA)),
      continued: (projectId, now) => waveContinuedOf(stateFile, projectId, now),
      note: (projectId, at) => noteWaveContinued(stateFile, projectId, at),
      held: () => heldWaves(stateFile),
      hold: (held) => holdWave(stateFile, held),
      release: (projectId) => releaseWave(stateFile, projectId),
      forget: (projectId, at) => forgetWaveContinued(stateFile, projectId, at),
      settle: (projectId) => settleWave(stateFile, projectId),
      brief: (_projectId, epic) => {
        briefs.push(epic)
        pause.on ||= pause.duringBrief
        return Promise.resolve(`Epic      demo-epic: 3/7 done\nNext wave 04, 05`)
      },
      over: () => boundaryMessageOver(dir, stateFile),
      ...wave,
    },
    ...given,
  }
  return { continuity: new Continuity(deps), session, briefs, pause }
}

/** A restart at a Wave boundary into the built commit, asked at `at`, as Restarts writes it. */
function waveRecord(dir: string, at: number, projects: readonly WaveBoundaryProject[] = TOLD): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    restartFile(dir),
    JSON.stringify({ action: 'install', version: VERSION, sha: BUILT_SHA, from: { sha: RUNNING_SHA, version: '0.5.0+aaaaaaa' }, harness: true, cause: 'update', waveBoundary: projects, at: new Date(at).toISOString() }),
  )
}

describe('the continuation after the restart at a Wave boundary', () => {
  it('the Orchestrator idle before the restart gets «worfy updated to <version>; continue <epic>» with the wave-brief and a notice line', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    waveRecord(dir, now - MINUTE)
    const start = startAfter(dir, stateFile, now)
    const outcomes = await start.continuity.run()
    expect(outcomes).toEqual([{ projectId: PROJECT, nodeId: '', kind: 'orchestrator', from: 'wave', outcome: 'continued', reason: null }])
    expect(start.briefs).toEqual(['demo-epic'])
    expect(start.session.sent).toHaveLength(1)
    expect(start.session.own).toEqual([true])
    const text = start.session.sent[0] ?? ''
    expect(text.split('\n')[0]).toBe(`worfy updated to ${VERSION}; continue demo-epic.`)
    expect(text).toContain('How to resume a wave')
    expect(text).toContain('Epic      demo-epic: 3/7 done\nNext wave 04, 05')
    expect(start.session.notices).toEqual([`worfy: updated to ${VERSION} at 04:10 (Wave boundary), sent "continue demo-epic"`])
    expect(start.session.times).toEqual([{ at: now, words: '04:10' }])

    // A second start from the same restart (a crash right after) sends nothing again.
    const again = startAfter(dir, stateFile, now + MINUTE)
    expect((await again.continuity.run()).map((outcome) => outcome.outcome)).toEqual(['skipped'])
    expect(again.session.sent).toEqual([])
  })

  it("with Masking on, the Epic's name goes unmasked in «continue <epic>», though a word of the own list is in it (worfy-prompt-privacy 03)", async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    waveRecord(dir, now - MINUTE)
    const start = startAfter(dir, stateFile, now)
    // The Orchestrator masks what it is sent, `demo` on the Project's own word list.
    const mask = maskedSession(join(scratch, 'repo'), ['demo'])
    Object.assign(start.session, { keepUnmasked: mask.keepUnmasked, send: (text: string) => start.session.sent.push(mask.masked(text)) })
    expect((await start.continuity.run()).map((outcome) => outcome.outcome)).toEqual(['continued'])
    const text = start.session.sent[0] ?? ''
    expect(text.split('\n')[0]).toBe(`worfy updated to ${VERSION}; continue demo-epic.`)
    expect(text).toContain('Epic      demo-epic: 3/7 done')
    expect(text).not.toContain('‹WORD_')
  })

  it('a paused Project (worfy-polish ticket 183): no Wave is continued and none counted; resumed, the Orchestrator gets the continue once', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    waveRecord(dir, now - MINUTE)
    const start = startAfter(dir, stateFile, now)
    start.pause.on = true
    expect(await start.continuity.run()).toEqual([{ projectId: PROJECT, nodeId: '', kind: 'orchestrator', from: 'wave', outcome: 'interrupted', reason: 'the Project is paused' }])
    expect(start.briefs).toEqual([])
    expect(start.session.sent).toEqual([])
    expect(waveContinuedOf(stateFile, PROJECT, now)).toEqual([])

    start.pause.on = false
    expect((await start.continuity.resume(PROJECT)).map((outcome) => outcome.outcome)).toEqual(['continued'])
    expect(start.session.sent.map((text) => text.split('\n')[0])).toEqual([`worfy updated to ${VERSION}; continue demo-epic.`])
    expect(await start.continuity.resume(PROJECT)).toEqual([])
    expect(start.session.sent).toHaveLength(1)
  })

  it('the pause pressed while the wave-brief is read holds the Wave; a person who worked in the Orchestrator meanwhile takes its place', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    waveRecord(dir, now - MINUTE)
    const start = startAfter(dir, stateFile, now)
    start.pause.duringBrief = true
    expect((await start.continuity.run()).map((outcome) => outcome.reason)).toEqual(['the Project is paused'])
    expect(start.session.sent).toEqual([])
    start.pause.on = false
    start.pause.worked = true
    expect((await start.continuity.resume(PROJECT)).map((outcome) => outcome.outcome)).toEqual(['skipped'])
    expect(start.session.sent).toEqual([])
  })

  it('the Wave the pause holds is kept over restarts and past the hour: lifted at the second start, it goes once and is held no more', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    waveRecord(dir, now - MINUTE)
    const first = startAfter(dir, stateFile, now)
    first.pause.on = true
    await first.continuity.run()
    expect(heldWaves(stateFile)).toEqual([{ projectId: PROJECT, epic: 'demo-epic', version: VERSION, at: now - MINUTE }])

    // Two hours later, with the record of that restart still there; a third start with another restart's in its place.
    const second = startAfter(dir, stateFile, now + 120 * MINUTE)
    second.pause.on = true
    expect((await second.continuity.run()).map((outcome) => outcome.reason)).toEqual(['the Project is paused'])
    writeFileSync(restartFile(dir), JSON.stringify({ action: 'restart', version: VERSION, sha: BUILT_SHA, from: { sha: BUILT_SHA, version: VERSION }, harness: true, cause: 'user', at: new Date(now + 121 * MINUTE).toISOString() }))
    const third = startAfter(dir, stateFile, now + 180 * MINUTE)
    third.pause.on = true
    expect((await third.continuity.run()).map((outcome) => outcome.reason)).toEqual(['the Project is paused'])
    third.pause.on = false
    expect((await third.continuity.resume(PROJECT)).map((outcome) => outcome.outcome)).toEqual(['continued'])
    expect(third.session.sent.map((text) => text.split('\n')[0])).toEqual([`worfy updated to ${VERSION}; continue demo-epic.`])
    expect(heldWaves(stateFile)).toEqual([])
    const fourth = startAfter(dir, stateFile, now + 181 * MINUTE)
    expect((await fourth.continuity.run()).filter((outcome) => outcome.outcome === 'continued')).toEqual([])
    expect(fourth.session.sent).toEqual([])
  })

  it('a newer restart takes the place of a Wave held before it, and one that worked since is given up', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    holdWave(stateFile, { projectId: PROJECT, epic: 'old-epic', version: '0.5.9', at: now - 300 * MINUTE })
    waveRecord(dir, now - MINUTE)
    const start = startAfter(dir, stateFile, now)
    start.pause.on = true
    await start.continuity.run()
    expect(heldWaves(stateFile)).toEqual([{ projectId: PROJECT, epic: 'demo-epic', version: VERSION, at: now - MINUTE }])
    start.pause.on = false
    start.pause.worked = true
    expect((await start.continuity.resume(PROJECT)).map((outcome) => outcome.outcome)).toEqual(['skipped'])

    // worfy restarts within the hour, the record of that Update still there: nothing goes, and it does not count.
    const again = startAfter(dir, stateFile, now + 10 * MINUTE)
    expect((await again.continuity.run()).map((outcome) => outcome.outcome)).toEqual(['skipped'])
    expect(again.session.sent).toEqual([])
    expect(waveContinuedOf(stateFile, PROJECT, now + 10 * MINUTE)).toEqual([])
    // The next Update is another restart.
    waveRecord(dir, now + 20 * MINUTE)
    const next = startAfter(dir, stateFile, now + 21 * MINUTE)
    expect((await next.continuity.run()).map((outcome) => outcome.outcome)).toEqual(['continued'])
  })

  it('a held Wave refused at the lift, or at a start, by the cap does not come back at the next start either', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    waveRecord(dir, now - 45 * MINUTE)
    const start = startAfter(dir, stateFile, now)
    start.pause.on = true
    await start.continuity.run()
    // Two continuations of the Project, of restarts before this one.
    changeUpdateState((state) => ({ ...state, waveContinued: [{ projectId: PROJECT, at: now - 50 * MINUTE }, { projectId: PROJECT, at: now - 48 * MINUTE }] }), stateFile)
    start.pause.on = false
    expect((await start.continuity.resume(PROJECT)).map((outcome) => outcome.outcome)).toEqual(['interrupted'])
    const later = startAfter(dir, stateFile, now + 13 * MINUTE)
    expect((await later.continuity.run()).map((outcome) => outcome.outcome)).toEqual(['skipped'])
    expect(later.session.sent).toEqual([])
  })

  it('an Autopilot Run with a claim on the Orchestrator at the lift, or at a start after it: no Wave is sent into it; one not known yet is waited for', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    waveRecord(dir, now - MINUTE)
    const start = startAfter(dir, stateFile, now)
    start.pause.on = true
    await start.continuity.run()
    const held = heldWaves(stateFile)[0]!

    // The next start, the pause lifted.
    const next = startAfter(dir, stateFile, now + 5 * MINUTE)
    next.pause.claim = 'unknown'
    expect((await next.continuity.run()).map((outcome) => outcome.reason)).toEqual(['whether an Autopilot run owns the Orchestrator is not known yet'])
    expect(await next.continuity.resume(PROJECT)).toEqual([])
    expect(heldWaves(stateFile)).toEqual([held])
    next.pause.claim = 'none'
    expect((await next.continuity.resume(PROJECT)).map((outcome) => outcome.outcome)).toEqual(['continued'])
    expect(next.session.sent).toHaveLength(1)

    changeUpdateState((state) => ({ ...state, waveContinued: [], waveHeld: [held] }), stateFile)
    const taken = startAfter(dir, stateFile, now + 6 * MINUTE)
    taken.pause.claim = 'owns'
    expect((await taken.continuity.run()).map((outcome) => outcome.outcome)).toEqual(['interrupted'])
    expect(heldWaves(stateFile)).toEqual([{ ...held, settled: true }])

    changeUpdateState((state) => ({ ...state, waveHeld: [] }), stateFile)
    start.pause.on = false
    start.pause.claim = 'owns'
    expect((await start.continuity.resume(PROJECT)).map((outcome) => outcome.outcome)).toEqual(['skipped'])
    expect([...start.session.sent, ...taken.session.sent]).toEqual([])
  })

  for (const decided of ['Discard', 'Resume'] as const) {
    it(`a Wave the pause held, and a Run cut off that waits for a person: held at the lift, and at the start after it, with that reason; ${decided}`, async () => {
      const dir = join(scratch, 'update')
      const stateFile = join(dir, 'state.json')
      const now = Date.now()
      waveRecord(dir, now - MINUTE)
      const start = startAfter(dir, stateFile, now)
      start.pause.on = true
      await start.continuity.run()
      const held = heldWaves(stateFile)
      const next = startAfter(dir, stateFile, now + 90 * MINUTE)
      next.pause.claim = 'cut-off'
      expect(await next.continuity.run()).toMatchObject([{ from: 'wave', outcome: 'interrupted', reason: 'an Autopilot run a restart cut off waits for Resume or Discard' }])
      for (const each of [start, next]) {
        each.pause.on = false
        each.pause.claim = 'cut-off'
        expect(await each.continuity.resume(PROJECT)).toMatchObject([{ outcome: 'interrupted', reason: 'an Autopilot run a restart cut off waits for Resume or Discard' }])
        expect(heldWaves(stateFile)).toEqual(held)
        expect(each.session.sent).toEqual([])
        expect(each.continuity.heldProjects()).toEqual([PROJECT])
      }
      // The same decision in the first start and in the second.
      for (const each of [start, next]) {
        changeUpdateState((state) => ({ ...state, waveContinued: [], waveHeld: [...held] }), stateFile)
        each.pause.claim = decided === 'Discard' ? 'none' : 'owns'
        expect((await each.continuity.resume(PROJECT)).map(({ outcome, reason }) => [outcome, reason])).toEqual([
          decided === 'Discard' ? ['continued', null] : ['skipped', 'an Autopilot run took the Orchestrator over; what the restart cut off is not continued'],
        ])
        expect(each.session.sent).toHaveLength(decided === 'Discard' ? 1 : 0)
        expect(heldWaves(stateFile)).toEqual(decided === 'Discard' ? [] : held.map((wave) => ({ ...wave, settled: true })))
        expect(each.continuity.heldProjects()).toEqual([])
      }
    })
  }

  it('Waves held that cannot be read leave those of this restart to go', async () => {
    const dir = join(scratch, 'update')
    const now = Date.now()
    waveRecord(dir, now - MINUTE)
    const start = startAfter(dir, join(dir, 'state.json'), now, null, {
      held: () => {
        throw new Error('the state does not read')
      },
    })
    expect((await start.continuity.run()).map((outcome) => outcome.outcome)).toEqual(['continued'])
  })

  it('a third restart at a Wave boundary within the hour is not continued', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const t0 = Date.now() - 30 * MINUTE
    const results: string[] = []
    for (const [index, at] of [t0, t0 + 10 * MINUTE, t0 + 20 * MINUTE].entries()) {
      waveRecord(dir, at)
      const start = startAfter(dir, stateFile, at + MINUTE)
      const [outcome] = await start.continuity.run()
      results.push(`${index + 1}: ${outcome?.outcome ?? 'none'}${start.session.sent.length === 0 ? '' : ' (sent)'}`)
    }
    expect(results).toEqual(['1: continued (sent)', '2: continued (sent)', '3: interrupted'])
  })

  it('a restart asked more than an hour before the start continues nothing', async () => {
    const dir = join(scratch, 'update')
    const now = Date.now()
    waveRecord(dir, now - 61 * MINUTE)
    const start = startAfter(dir, join(dir, 'state.json'), now)
    expect((await start.continuity.run()).map((outcome) => outcome.outcome)).toEqual(['interrupted'])
    expect(start.session.sent).toEqual([])
  })

  it('the cap counts each Project apart, and only within the hour', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    waveRecord(dir, now - MINUTE, [...TOLD, { projectId: 'second-00000008', epic: 'second-epic' }])
    // Two continuations of the other Project within the hour, two of this one more than an hour ago.
    changeUpdateState(
      (state) => ({
        ...state,
        waveContinued: [
          { projectId: 'second-00000008', at: now - 20 * MINUTE },
          { projectId: 'second-00000008', at: now - 10 * MINUTE },
          { projectId: PROJECT, at: now - 70 * MINUTE },
          { projectId: PROJECT, at: now - 65 * MINUTE },
        ],
      }),
      stateFile,
    )
    const start = startAfter(dir, stateFile, now)
    expect((await start.continuity.run()).map((outcome) => `${outcome.projectId}: ${outcome.outcome}`)).toEqual([`${PROJECT}: continued`, 'second-00000008: interrupted'])
  })

  it('an Orchestrator cut off in a turn is left to its record; a Session Node of the Project, or an Orchestrator with only a queue, does not stop the continue', async () => {
    const dir = join(scratch, 'update')
    const now = Date.now()
    const record = (kind: 'orchestrator' | 'session-node', state: 'busy' | 'idle', items: number) => ({
      nodeId: `${kind}-node`,
      kind,
      vendor: 'claude',
      vendorSessionId: 'c0000000-0000-4000-8000-0000000000c7',
      state,
      queue: { items: Array.from({ length: items }, () => ({ text: 'later', files: [], images: [] })), held: true },
      runId: null,
      lastEventAt: now - MINUTE,
      continuedAt: [],
    })
    const sentWith = async (records: readonly ReturnType<typeof record>[]): Promise<string[]> => {
      const run = mkdtempSync(join(scratch, 'run-'))
      waveRecord(join(run, 'update'), now - MINUTE)
      const start = startAfter(join(run, 'update'), join(run, 'update', 'state.json'), now, JSON.stringify({ version: 1, sessions: records }))
      await start.continuity.run()
      return start.session.sent.map((text) => text.split('\n')[0] ?? '')
    }
    const wave = `worfy updated to ${VERSION}; continue demo-epic.`
    expect(await sentWith([record('orchestrator', 'busy', 0)])).toEqual([])
    expect(await sentWith([record('session-node', 'busy', 0)])).toEqual([wave])
    expect(await sentWith([record('orchestrator', 'idle', 1)])).toEqual([wave])
    void dir
  })

  it('a restart not at a Wave boundary, or a copy whose commit is not known, continues nothing by it', async () => {
    const dir = join(scratch, 'update')
    waveRecord(dir, Date.now() - MINUTE)
    expect(waveRestart(dir, '')).toBeNull()
    writeFileSync(restartFile(dir), JSON.stringify({ action: 'install', version: VERSION, sha: BUILT_SHA, from: { sha: RUNNING_SHA, version: '0.5.0+aaaaaaa' }, harness: true, cause: 'update', at: new Date().toISOString() }))
    expect(waveRestart(dir, BUILT_SHA)).toBeNull()
  })
})

describe('the word of the Update that still waited in the queue when worfy went down (worfy-polish ticket 447)', () => {
  const NOW = Date.now()
  const RESTARTED = 'worfy restarted at 04:10 (it quit or crashed), which cut off your previous turn before it finished.'
  const CONTINUE = `worfy updated to ${VERSION}; continue demo-epic.`
  const firstLines = (session: { sent: string[] }): string[] => session.sent.map((text) => text.split('\n')[0] ?? '')
  /** A transcript that keeps nothing from going on; null: one that cannot be read, so the turn cut off does not go on. */
  const read = (value: { entries: []; subagents: [] } | null): Partial<ContinuityDeps> => ({ transcript: () => Promise.resolve(value) })
  const FINE = read({ entries: [], subagents: [] })
  /** What live-sessions.json holds of the Orchestrator: its state and the texts of its queue. */
  const live = (state: 'busy' | 'idle', texts: readonly string[], held = false): string =>
    JSON.stringify({
      version: 1,
      sessions: [
        { nodeId: 'orchestrator-node', kind: 'orchestrator', vendor: 'claude', vendorSessionId: 'c0000000-0000-4000-8000-0000000000c7', state, queue: { items: texts.map((text) => ({ text, files: [], images: [] })), held }, runId: null, lastEventAt: NOW - MINUTE, continuedAt: [] },
      ],
    })
  /** The state of the wait for `sha`, begun at `at`. */
  const waits = (stateFile: string, at: number, wait: { sha?: string; version?: string; expired?: boolean } = {}): void =>
    void changeUpdateState((state) => ({ ...state, waveBoundary: { sha: BUILT_SHA, version: VERSION, at: new Date(at).toISOString(), projects: TOLD, expired: false, ...wait } }), stateFile)
  const files = () => ({ dir: join(scratch, 'update'), stateFile: join(scratch, 'update', 'state.json') })

  it('"Restart now" installed it: the message is dropped, the person’s stays, and the continue goes behind the message of the turn cut off, once', async () => {
    const { dir, stateFile } = files()
    waveRecord(dir, NOW - MINUTE)
    const queue = live('busy', [waveBoundaryText(VERSION), 'then the docs'])
    const start = startAfter(dir, stateFile, NOW, queue, {}, FINE)
    expect((await start.continuity.run()).map(({ from, outcome }) => [from, outcome])).toEqual([[undefined, 'continued'], ['wave', 'continued']])
    expect(firstLines(start.session)).toEqual([RESTARTED, CONTINUE])
    expect(start.session.queues).toEqual([{ texts: ['then the docs'], paused: false }])

    // worfy crashes, and starts again within the hour: the Wave has its continue already.
    const again = startAfter(dir, stateFile, NOW + MINUTE, live('busy', []), {}, FINE)
    await again.continuity.run()
    expect(firstLines(again.session)).toEqual([RESTARTED])
  })

  it('the turn cut off does not go on: no continue passes it by, and only the person’s message is back, held', async () => {
    const { dir, stateFile } = files()
    waveRecord(dir, NOW - MINUTE)
    const start = startAfter(dir, stateFile, NOW, live('busy', [waveBoundaryText(VERSION), 'then the docs']), {}, read(null))
    expect((await start.continuity.run()).map(({ from, outcome }) => [from, outcome])).toEqual([[undefined, 'interrupted'], ['wave', 'skipped']])
    expect(start.session.sent).toEqual([])
    expect(start.session.queues).toEqual([{ texts: ['then the docs'], paused: true }])
  })

  it('nothing else waited in the queue of an idle Orchestrator: only the continue goes', async () => {
    const { dir, stateFile } = files()
    waveRecord(dir, NOW - MINUTE)
    const start = startAfter(dir, stateFile, NOW, live('idle', [waveBoundaryText(VERSION)], true))
    await start.continuity.run()
    expect(firstLines(start.session)).toEqual([CONTINUE])
    expect(start.session.queues).toEqual([])
  })

  it('a crash while worfy still waits for the Wave: the message stays, and only that one; no wait, nor its end, keeps one', async () => {
    const { dir, stateFile } = files()
    const older = waveBoundaryText('0.5.9+eeeeeee')
    // The Update before was installed hours ago; the one that waits is newer.
    waveRecord(dir, NOW - 5 * HOUR)
    waits(stateFile, NOW - 10 * MINUTE, { sha: NEXT_SHA, version: '0.6.1+ddddddd' })
    const waiting = waveBoundaryText('0.6.1+ddddddd')
    const start = startAfter(dir, stateFile, NOW, live('busy', [older, waiting]), {}, FINE)
    await start.continuity.run()
    expect(start.session.queues).toEqual([{ texts: [waiting], paused: false }])
    expect(firstLines(start.session)).toEqual([RESTARTED])

    waits(stateFile, NOW - 10 * MINUTE, { sha: NEXT_SHA, version: '0.6.1+ddddddd', expired: true })
    expect(boundaryMessageOver(dir, stateFile)(waiting)).toBe(true)
    // The build that waits is the one of the restart: asked after the wait began, its install is behind us, whatever came of it.
    waits(stateFile, NOW - 10 * MINUTE)
    expect(boundaryMessageOver(dir, stateFile)(waveBoundaryText(VERSION))).toBe(false)
    waveRecord(dir, NOW - MINUTE)
    expect(boundaryMessageOver(dir, stateFile)(waveBoundaryText(VERSION))).toBe(true)
    expect(boundaryMessageOver(dir, stateFile)('Update the docs is ready: finish this Wave')).toBe(false)
  })

  it('a paused Project: both wait for the lift, the turn first; a turn refused at the lift takes the continue with it', async () => {
    const { dir, stateFile } = files()
    waveRecord(dir, NOW - MINUTE)
    let entries: { entries: []; subagents: [] } | null = { entries: [], subagents: [] }
    const begin = () => startAfter(dir, stateFile, NOW, live('busy', []), {}, { transcript: () => Promise.resolve(entries) })
    const start = begin()
    start.pause.on = true
    await start.continuity.run()
    expect(start.session.sent).toEqual([])
    expect(heldWaves(stateFile)).toHaveLength(1)
    const second = begin()
    second.pause.on = true
    await second.continuity.run()
    start.pause.on = false
    await start.continuity.resume(PROJECT)
    expect(firstLines(start.session)).toEqual([RESTARTED, CONTINUE])
    expect(heldWaves(stateFile)).toEqual([])

    changeUpdateState((state) => ({ ...state, waveContinued: [] }), stateFile)
    entries = null
    // The Wave is still held as the second start left it: the refused turn alone keeps it back.
    holdWave(stateFile, { ...TOLD[0]!, version: VERSION, at: NOW - MINUTE })
    second.pause.on = false
    expect((await second.continuity.resume(PROJECT)).map(({ outcome }) => outcome)).toEqual(['interrupted', 'skipped'])
    expect(second.session.sent).toEqual([])
  })
})

describe('the build that replaced the Update told of has failed (worfy-polish ticket 447)', () => {
  const NOT_UPDATED = `worfy was not updated to ${VERSION}; continue demo-epic.`
  const OTHER: WaveBoundaryProject = { projectId: 'demo-00000008', epic: 'other-epic' }
  const firstLines = (session: { sent: string[] }): string[] => session.sent.map((text) => text.split('\n')[0] ?? '')
  const noRestart = { restart: () => Promise.resolve(null) }

  it('while it builds nothing is sent; once it failed each Project told gets one message that worfy was not updated, and the record is cleared', async () => {
    const update = updateAtBoundary(quietSignal(false), { offline: false }, () => [...TOLD, OTHER])
    await update.boundary.check()
    expect(update.sent).toHaveLength(2)
    await update.nextIs('building')
    expect(heldWaves(update.stateFile)).toEqual([])
    expect(update.wentOn).toEqual([])
    await update.nextIs('failed')
    await update.boundary.check()
    expect(update.wentOn).toEqual([[PROJECT, OTHER.projectId]])
    expect(readUpdateState(update.stateFile).waveBoundary).toBeNull()

    const both = [PROJECT, OTHER.projectId].map((id) => ({ id, root: join(scratch, 'repo'), dataDir: join(scratch, 'data', id) }))
    const app = startAfter(update.dir, update.stateFile, START + MINUTE, null, noRestart, { projects: () => both })
    for (const id of update.wentOn.flat()) expect(await app.continuity.goOn(id)).toMatchObject([{ projectId: id, from: 'wave', outcome: 'continued' }])
    expect(firstLines(app.session)).toEqual([NOT_UPDATED, `worfy was not updated to ${VERSION}; continue other-epic.`])
    expect(app.session.own).toEqual([true, true])
    expect(app.session.notices).toContain(`worfy: not updated to ${VERSION} at 04:10 (Wave boundary), sent "continue demo-epic"`)
    // Neither a second look nor a later start sends it again.
    for (const id of [PROJECT, OTHER.projectId]) expect(await app.continuity.goOn(id)).toEqual([])
    const later = startAfter(update.dir, update.stateFile, START + 2 * MINUTE, null, noRestart, { projects: () => both })
    expect(await later.continuity.run()).toEqual([])
    // The messages of the Update are the two of the beginning.
    expect(update.sent).toHaveLength(2)
  })

  it('worfy starts again while it builds: the failure after that sends the one message; a start after the failure, before the message went, sends it itself', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    await update.nextIs('building')
    update.boundary.stop()
    const again = updateAtBoundary(quietSignal(false))
    // UpdateBuilder.recover: the build cut off is idle, and begins anew.
    await again.nextIs('idle')
    expect(again.wentOn).toEqual([])
    await again.nextIs('building')
    await again.nextIs('failed')
    expect(again.wentOn).toEqual([[PROJECT]])
    expect(again.sent).toEqual([])

    const start = startAfter(again.dir, again.stateFile, START + MINUTE, null, noRestart)
    await start.continuity.run()
    expect(firstLines(start.session)).toEqual([NOT_UPDATED])
    expect(await start.continuity.goOn(PROJECT)).toEqual([])
    expect(start.session.sent).toHaveLength(1)
  })

  it('the build that failed is followed by one that is ready: it goes its usual way, and the restart into it is the only one that continues', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    await update.nextReady(NEXT_SHA, '0.7.0+ddddddd')
    expect(update.wentOn).toEqual([])
    expect(heldWaves(update.stateFile)).toEqual([])
    idle.set(true)
    await settle()
    expect(update.quits).toEqual([1])
  })

  it('a wait that was over, or a build that failed with nobody told, lets nothing go', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    update.timers[0]?.run()
    await update.nextIs('failed')
    expect(update.wentOn).toEqual([])
    expect(readUpdateState(update.stateFile).waveBoundary).toMatchObject({ expired: true })
    expect(heldWaves(update.stateFile)).toEqual([])

    const alone = updateAtBoundary(quietSignal(false), { offline: false }, () => [])
    await alone.nextReady('e'.repeat(40), '0.8.0+eeeeeee')
    await alone.nextIs('failed')
    expect(alone.wentOn).toEqual([])
    expect(readUpdateState(alone.stateFile).waveBoundary).toBeNull()
  })

  it('a paused Project: it waits for the lift, over a start too, though the last restart at a Wave boundary was one before it', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    await update.nextIs('failed')
    // The last restart: 30 min before, continued then.
    waveRecord(update.dir, START - 30 * MINUTE)
    noteWaveContinued(update.stateFile, PROJECT, START - 29 * MINUTE)
    const app = startAfter(update.dir, update.stateFile, START + MINUTE)
    app.pause.on = true
    expect(await app.continuity.goOn(PROJECT)).toMatchObject([{ outcome: 'interrupted' }])
    expect(app.session.sent).toEqual([])
    const next = startAfter(update.dir, update.stateFile, START + 2 * MINUTE)
    next.pause.on = true
    await next.continuity.run()
    expect(await next.continuity.goOn(PROJECT)).toEqual([])
    next.pause.on = false
    await next.continuity.resume(PROJECT)
    expect(firstLines(next.session)).toEqual([NOT_UPDATED])
    expect(heldWaves(update.stateFile)).toEqual([])
  })
})

describe('the Orchestrators told of an Update whose restart does not come (worfy-polish ticket 447, review)', () => {
  const NOT_UPDATED = `worfy was not updated to ${VERSION}; continue demo-epic.`
  const firstLines = (session: { sent: string[] }): string[] => session.sent.map((text) => text.split('\n')[0] ?? '')
  const noRestart = { restart: () => Promise.resolve(null) }
  const result = (dir: string, value: object): void => writeFileSync(resultFile(dir), JSON.stringify(value))

  it('the helper installed it and another commit runs: the record of the wait is gone, and a later failed build says nothing again', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    waveRecord(update.dir, START + MINUTE)
    result(update.dir, { ok: true, action: 'install', commit: BUILT_SHA })
    update.restarts.settle()
    expect(readUpdateState(update.stateFile).waveBoundary).toBeNull()
    await update.nextIs('failed')
    expect(update.wentOn).toEqual([])
  })

  it('the helper left no result and the former commit runs: the wait is over with a reason for the owner, and no quiet installs that build', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle)
    await update.boundary.check()
    update.boundary.stop()
    waveRecord(update.dir, START + MINUTE)
    // The next start.
    const next = updateAtBoundary(idle)
    next.restarts.settle()
    expect(readUpdateState(next.stateFile)).toMatchObject({ waveBoundary: { sha: BUILT_SHA, expired: true, failed: true }, lastRestart: { ok: false, action: 'install', version: VERSION, reason: expect.stringContaining('left no result') as string } })
    await next.boundary.check()
    expect(next.restarts.pending).toBe(false)
    idle.set(true)
    await settle()
    expect(next.quits).toEqual([])
    expect(next.wentOn).toEqual([])
  })

  it('no result, and the build of the restart runs, or the restart was one before the wait began: the first ends the record, the second leaves the wait', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    waveRecord(update.dir, START - MINUTE)
    update.restarts.settle()
    expect(readUpdateState(update.stateFile)).toMatchObject({ waveBoundary: { expired: false }, lastRestart: null })
    waveRecord(update.dir, START + MINUTE)
    updateAtBoundary(quietSignal(false), { offline: false, running: BUILT_SHA }).restarts.settle()
    // The build of the restart runs, so the restart took place (worfy-polish ticket 531).
    expect(readUpdateState(update.stateFile)).toMatchObject({ waveBoundary: null, lastRestart: { ok: true, action: 'install' } })
  })

  for (const [minutes, goes] of [
    [179, true],
    [180, false],
  ] as const) {
    it(`the build that replaced it fails ${minutes} min after the message: ${goes ? 'the Orchestrator goes on' : 'nothing is sent, and the record goes'}`, async () => {
      const update = updateAtBoundary(quietSignal(false))
      await update.boundary.check()
      update.world.ahead = minutes * MINUTE
      await update.nextIs('failed')
      expect(update.wentOn).toEqual(goes ? [[PROJECT]] : [])
      expect(heldWaves(update.stateFile)).toHaveLength(goes ? 1 : 0)
      expect(readUpdateState(update.stateFile).waveBoundary).toBeNull()
    })
  }

  it('the setting turned off while it waits: each told goes on, once, within the 3 h of the wait; a record past them only goes', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    update.world.ahead = 2 * HOUR
    update.world.on = false
    await update.boundary.check()
    await update.boundary.check()
    expect(update.wentOn).toEqual([[PROJECT]])
    expect(update.restarts.pending).toBe(false)
    const app = startAfter(update.dir, update.stateFile, START + 2 * HOUR + MINUTE, null, noRestart)
    await app.continuity.goOn(PROJECT)
    expect(firstLines(app.session)).toEqual([NOT_UPDATED])

    changeUpdateState((state) => ({ ...state, waveBoundary: { sha: BUILT_SHA, version: VERSION, at: new Date(START - HOUR).toISOString(), projects: TOLD, expired: false } }), update.stateFile)
    await update.boundary.check()
    expect(update.wentOn).toHaveLength(1)
    expect(readUpdateState(update.stateFile).waveBoundary).toBeNull()
  })

  for (const [name, minutes, goes] of [
    ['a minute before the 3 h are over', 179, true],
    ['at the end of the 3 h', 180, false],
    ['three days later', 3 * 24 * 60, false],
  ] as const) {
    it(`let go in the second hour, and worfy closed before the message went, opened ${name}: ${goes ? 'the message goes' : 'nothing goes, at a later start neither'}`, async () => {
      const update = updateAtBoundary(quietSignal(false))
      await update.boundary.check()
      update.world.ahead = 2 * HOUR
      await update.nextIs('failed')
      const app = startAfter(update.dir, update.stateFile, START + minutes * MINUTE, null, noRestart)
      await app.continuity.run()
      expect(firstLines(app.session)).toEqual(goes ? [NOT_UPDATED] : [])
      const later = startAfter(update.dir, update.stateFile, START + (minutes + 1) * MINUTE, null, noRestart)
      await later.continuity.run()
      expect(later.session.sent).toEqual([])
    })
  }

  it('let go in time and held for the pause: the pause is not its age, over a start three days later too', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    await update.nextIs('failed')
    const app = startAfter(update.dir, update.stateFile, START + MINUTE, null, noRestart)
    app.pause.on = true
    await app.continuity.goOn(PROJECT)
    const later = startAfter(update.dir, update.stateFile, START + 72 * HOUR, null, noRestart)
    later.pause.on = true
    await later.continuity.run()
    later.pause.on = false
    await later.continuity.resume(PROJECT)
    expect(firstLines(later.session)).toEqual([NOT_UPDATED])
  })

  it('let go, the message not sent within the 3 h, and the next Update is ready: its wait begins without that Project', async () => {
    let inWork: readonly WaveBoundaryProject[] = TOLD
    const update = updateAtBoundary(quietSignal(false), { offline: false }, () => inWork)
    await update.boundary.check()
    inWork = []
    await update.nextIs('failed')
    update.world.ahead = 3 * HOUR
    await update.nextReady('e'.repeat(40), '0.8.0+eeeeeee')
    expect(readUpdateState(update.stateFile)).toMatchObject({ waveBoundary: { projects: [] }, waveHeld: [] })
  })

  it('the setting turned off and on while the Orchestrator opens: it hears nothing, and waits for the restart that is waited for again', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    update.world.on = false
    await update.boundary.check()
    const session = orchestratorSession()
    const orchestrator = async (): Promise<ContinuedSession> => {
      update.world.on = true
      await update.boundary.check()
      return session
    }
    const app = startAfter(update.dir, update.stateFile, START + MINUTE, null, noRestart, { orchestrator })
    expect(await app.continuity.goOn(PROJECT)).toMatchObject([{ outcome: 'skipped' }])
    expect(session.sent).toEqual([])
    expect(session.notices).toEqual([])
    expect(waveContinuedOf(update.stateFile, PROJECT, START + MINUTE)).toEqual([])
    expect(readUpdateState(update.stateFile)).toMatchObject({ waveBoundary: { projects: TOLD, expired: false }, waveHeld: [] })
  })

  it('the setting turned off while worfy quits for "Restart now": nobody is let go, the start after says that worfy was updated', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    expect(await update.service.restart('now')).toEqual({ outcome: 'quitting' })
    update.world.on = false
    await update.boundary.check()
    expect(update.wentOn).toEqual([])
    expect(heldWaves(update.stateFile)).toEqual([])
    const app = startAfter(update.dir, update.stateFile, Date.now() + MINUTE)
    await app.continuity.run()
    expect(firstLines(app.session)).toEqual([`worfy updated to ${VERSION}; continue demo-epic.`])
  })

  it('the build is set aside at the quiet: each told goes on, once; one that is the commit that runs by now was installed', async () => {
    const idle = quietSignal(false)
    const update = updateAtBoundary(idle, { offline: false, status: 'behind' })
    await update.boundary.check()
    idle.set(true)
    await settle()
    await update.boundary.check()
    expect(update.wentOn).toEqual([[PROJECT]])
    expect(heldWaves(update.stateFile)).toMatchObject([{ ...TOLD[0], version: VERSION, failed: true }])
    releaseWave(update.stateFile, PROJECT)

    changeUpdateState((state) => ({ ...state, waveBoundary: null }), update.stateFile)
    idle.set(false)
    const byHand = updateAtBoundary(idle, { offline: false, running: BUILT_SHA })
    // A build set aside before the message is not the end of this wait.
    await byHand.boundary.check()
    changeUpdateState((state) => ({ ...state, build: { phase: 'idle' }, discarded: { ...state.discarded!, at: new Date(START - MINUTE).toISOString() } }), byHand.stateFile)
    await byHand.boundary.check()
    expect(byHand.wentOn).toEqual([])
    const again = updateAtBoundary(idle, { offline: false, running: BUILT_SHA })
    await again.boundary.check()
    idle.set(true)
    await settle()
    expect(again.wentOn).toEqual([[PROJECT]])
    const app = startAfter(again.dir, again.stateFile, START + MINUTE, null, noRestart)
    await app.continuity.goOn(PROJECT)
    expect(firstLines(app.session)).toEqual([`worfy updated to ${VERSION}; continue demo-epic.`])
  })

  it('held for the pause, and the next Update is ready: the lift sends nothing, the Project waits for the restart into that one', async () => {
    const idle = quietSignal(false)
    let inWork: readonly WaveBoundaryProject[] = TOLD
    const update = updateAtBoundary(idle, { offline: false }, () => inWork)
    await update.boundary.check()
    inWork = []
    await update.nextIs('failed')
    const app = startAfter(update.dir, update.stateFile, START + MINUTE, null, noRestart)
    app.pause.on = true
    await app.continuity.goOn(PROJECT)
    await update.nextReady('e'.repeat(40), '0.8.0+eeeeeee')
    expect(heldWaves(update.stateFile)).toEqual([])
    app.pause.on = false
    expect(await app.continuity.resume(PROJECT)).toMatchObject([{ outcome: 'skipped' }])
    expect(app.session.sent).toEqual([])
    idle.set(true)
    await settle()
    expect(restartRecordSchema.parse(JSON.parse(readFileSync(restartFile(update.dir), 'utf8')))).toMatchObject({ sha: 'e'.repeat(40), waveBoundary: TOLD })
  })

  it('held for the pause, the next Update is ready and goes too: the lift sends the one message, of that one', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    await update.nextIs('failed')
    const app = startAfter(update.dir, update.stateFile, START + MINUTE, null, noRestart)
    app.pause.on = true
    await app.continuity.goOn(PROJECT)
    await update.nextReady('e'.repeat(40), '0.8.0+eeeeeee')
    await update.nextIs('failed')
    expect(await app.continuity.goOn(PROJECT)).toEqual([])
    app.pause.on = false
    await app.continuity.resume(PROJECT)
    expect(firstLines(app.session)).toEqual(['worfy was not updated to 0.8.0+eeeeeee; continue demo-epic.'])
    expect(heldWaves(update.stateFile)).toEqual([])
  })

  it('the next Update is ready while the wave-brief is read: nothing is sent, and nothing given up', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    await update.nextIs('failed')
    let opened = 0
    const app = startAfter(update.dir, update.stateFile, START + MINUTE, null, { ...noRestart, brief: () => update.nextReady('e'.repeat(40), '0.8.0+eeeeeee').then(() => null) }, { orchestrator: () => Promise.resolve((opened += 1, orchestratorSession())) })
    expect(await app.continuity.goOn(PROJECT)).toMatchObject([{ outcome: 'skipped' }])
    expect(opened).toBe(0)
    expect(readUpdateState(update.stateFile).waveBoundary?.projects).toEqual(TOLD)
  })

  it('the next Update is ready and fails while the wave-brief is read: its message goes, not the one before', async () => {
    const update = updateAtBoundary(quietSignal(false))
    await update.boundary.check()
    await update.nextIs('failed')
    let first = true
    const brief = async (): Promise<null> => {
      if (first) {
        first = false
        update.world.ahead = MINUTE
        await update.nextReady('e'.repeat(40), '0.8.0+eeeeeee')
        await update.nextIs('failed')
      }
      return null
    }
    const app = startAfter(update.dir, update.stateFile, START + 2 * MINUTE, null, { ...noRestart, brief })
    await app.continuity.goOn(PROJECT)
    expect(app.session.sent).toEqual([])
    await app.continuity.goOn(PROJECT)
    expect(firstLines(app.session)).toEqual(['worfy was not updated to 0.8.0+eeeeeee; continue demo-epic.'])
  })

  for (const lifted of [false, true]) {
    it(`the Orchestrator does not open ${lifted ? 'at the lift of the pause' : 'at the start'}: the next start sends the message, once`, async () => {
      const dir = join(scratch, 'update')
      const stateFile = join(dir, 'state.json')
      waveRecord(dir, START - MINUTE)
      const broken = startAfter(dir, stateFile, START, null, {}, { orchestrator: () => Promise.reject(new Error('it does not open')) })
      broken.pause.on = lifted
      await broken.continuity.run()
      broken.pause.on = false
      if (lifted) await broken.continuity.resume(PROJECT)
      expect(waveContinuedOf(stateFile, PROJECT, START)).toEqual([])
      const next = startAfter(dir, stateFile, START + MINUTE)
      await next.continuity.run()
      expect(firstLines(next.session)).toEqual([`worfy updated to ${VERSION}; continue demo-epic.`])
      const later = startAfter(dir, stateFile, START + 2 * MINUTE)
      await later.continuity.run()
      expect(later.session.sent).toEqual([])
    })
  }
})

describe('the install at a Wave boundary did not take effect (worfy-polish ticket 447)', () => {
  const failed = (dir: string): Partial<ContinuityDeps['wave']> => ({ restart: () => Promise.resolve(waveRestart(dir, RUNNING_SHA)) })

  it('the Orchestrator told of it hears that worfy was not updated and goes on with its Epic, once; worfy does not try again', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    waveRecord(dir, now - MINUTE)
    const start = startAfter(dir, stateFile, now, null, failed(dir))
    expect((await start.continuity.run()).map((outcome) => outcome.outcome)).toEqual(['continued'])
    expect(start.session.sent).toHaveLength(1)
    const text = start.session.sent[0] ?? ''
    expect(text.split('\n')[0]).toBe(`worfy was not updated to ${VERSION}; continue demo-epic.`)
    expect(text).toContain('Next wave 04, 05')
    expect(text).not.toContain('new copy')
    expect(start.session.notices).toEqual([`worfy: not updated to ${VERSION} at 04:10 (Wave boundary), sent "continue demo-epic"`])

    const again = startAfter(dir, stateFile, now + MINUTE, null, failed(dir))
    expect((await again.continuity.run()).map((outcome) => outcome.outcome)).toEqual(['skipped'])
    expect(again.session.sent).toEqual([])
  })

  it('held for the pause over another start, it still says so', async () => {
    const dir = join(scratch, 'update')
    const stateFile = join(dir, 'state.json')
    const now = Date.now()
    waveRecord(dir, now - MINUTE)
    const start = startAfter(dir, stateFile, now, null, failed(dir))
    start.pause.on = true
    await start.continuity.run()
    const next = startAfter(dir, stateFile, now + MINUTE, null, { restart: () => Promise.resolve(null) })
    await next.continuity.run()
    expect(next.session.sent.map((text) => text.split('\n')[0])).toEqual([`worfy was not updated to ${VERSION}; continue demo-epic.`])
  })
})
