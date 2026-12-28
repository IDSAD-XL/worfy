// The end of a restart that the start of worfy does not find in result.json (worfy-polish ticket 531): worfy was opened
// by hand while the helper still worked, the helper could not write its result, or it said no though the new copy runs.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '../../src/shared/ipc/update'
import { UpdateService } from '../../src/main/ipc/update'
import type { IdleSignal } from '../../src/main/update/idle'
import { HELPER_LIMIT_MS, helperScript, restartFile, Restarts, resultFile, type RestartsOptions } from '../../src/main/update/restart'
import { changeUpdateState, readUpdateState } from '../../src/main/update/state'
import type { WaveBoundary } from '../../src/main/update/wave-boundary'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { assertTemporaryStableCopy } from '../update-stub'

vi.mock('electron', () => ({ app: {}, shell: {}, dialog: {}, BrowserWindow: { getAllWindows: () => [] } }))

const A = { commit: 'a'.repeat(40), version: '0.5.0+aaaaaaa' }
const B = { commit: 'b'.repeat(40), version: '0.6.0+bbbbbbb' }
const AT = '2026-10-31T10:00:00.000Z'
const HELPER = { pid: 777, at: AT }
const REFUSAL = 'worfy was opened before the restart had ended: press Restart now again. Nothing was changed.'
const quiet: IdleSignal = { idle: true, recheck: () => true, held: () => null, subscribe: () => () => undefined }

let root: string
let dir: string
let target: string
let stateFile: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'worfy update late '))
  dir = join(root, 'data', 'update')
  target = join(root, 'Applications', process.platform === 'win32' ? 'worfy-stable' : 'worfy-stable.app')
  assertTemporaryStableCopy(target)
  stateFile = join(dir, 'state.json')
  mkdirSync(dirname(helperScript(dir)), { recursive: true })
  writeFileSync(helperScript(dir), '// never run\n')
  const appPath = join(dir, 'repo', 'dist', 'worfy.app')
  mkdirSync(appPath, { recursive: true })
  changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha: B.commit, version: B.version, appPath } }), stateFile)
})
afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(root)
})

const state = (): UpdateState => readUpdateState(stateFile)
const record = (extra: Record<string, unknown> = {}): void =>
  writeFileSync(restartFile(dir), JSON.stringify({ action: 'install', version: B.version, sha: B.commit, from: { sha: A.commit, version: A.version }, harness: true, at: AT, ...extra }))
const result = (extra: Record<string, unknown>): void => writeFileSync(resultFile(dir), JSON.stringify({ ok: true, action: 'install', commit: B.commit, previous: null, notes: [], ...extra }))

/** The helper of the last restart, at work until end(). */
function helper(): { runs: () => Promise<boolean>; end: () => void } {
  let ended = false
  return { runs: () => Promise.resolve(!ended), end: () => (ended = true) }
}
function startAs(running: typeof A, extra: Partial<RestartsOptions> = {}): Restarts {
  const restarts = new Restarts({
    dir,
    stateFile: () => stateFile,
    target: () => target,
    pid: 4242,
    env: () => Promise.resolve({}),
    running: () => running,
    idle: quiet,
    client: { compare: () => Promise.reject(new Error('not asked')) },
    quit: () => undefined,
    ...extra,
  })
  restarts.settle()
  return restarts
}

describe('worfy opened while the helper is still at work', () => {
  it('tells the refusal of the helper once it comes; meanwhile no other restart begins, and the build stays ready', async () => {
    record({ helper: HELPER })
    const work = helper()
    const onLateResult = vi.fn()
    const restarts = startAs(A, { helperRuns: work.runs, onLateResult })
    expect(restarts.finishing).toBe(true)
    expect(state().lastRestart).toBeNull()
    expect(await restarts.restart('now')).toEqual({ outcome: 'refused', reason: 'the last restart has not ended yet: try again in a moment', temporary: true })

    result({ ok: false, commit: null, reason: REFUSAL })
    work.end()
    await vi.waitFor(() => expect(onLateResult).toHaveBeenCalledTimes(1), { timeout: ms(10_000) })
    expect(state().lastRestart).toEqual({ ok: false, action: 'install', version: B.version, reason: REFUSAL, at: AT })
    expect(state().build.phase).toBe('ready')
    expect(restarts.finishing).toBe(false)
    expect(existsSync(resultFile(dir))).toBe(false)
  })

  it('its result ends the wait, though something of its process group goes on', async () => {
    record({ helper: HELPER })
    const onLateResult = vi.fn()
    const restarts = startAs(A, { helperRuns: () => Promise.resolve(true), onLateResult })
    expect(restarts.finishing).toBe(true)
    result({ ok: false, commit: null, reason: REFUSAL })
    await vi.waitFor(() => expect(onLateResult).toHaveBeenCalledTimes(1), { timeout: ms(10_000) })
    expect(state().lastRestart).toMatchObject({ ok: false, reason: REFUSAL })
    expect(restarts.finishing).toBe(false)
  })

  it('a helper that neither ends nor leaves a result is waited for 10 minutes, and then another restart may begin', async () => {
    vi.useFakeTimers()
    try {
      record({ helper: HELPER })
      const onLateResult = vi.fn()
      const restarts = startAs(A, { helperRuns: () => Promise.resolve(true), onLateResult })
      await vi.advanceTimersByTimeAsync(HELPER_LIMIT_MS - 5_000)
      expect(restarts.finishing).toBe(true)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(restarts.finishing).toBe(false)
      expect(onLateResult).toHaveBeenCalledTimes(1)
      expect(state().lastRestart).toMatchObject({ ok: false, reason: `the restart left no result, and ${A.version} runs` })
    } finally {
      vi.useRealTimers()
    }
  })

  it('a wait at a Wave boundary is not ended by the start, only by that result; the service does not look at it before', async () => {
    const wave = { sha: B.commit, version: B.version, at: '2026-10-31T09:00:00.000Z', projects: [{ projectId: 'demo', epic: 'demo-epic' }], expired: false }
    changeUpdateState((now) => ({ ...now, waveBoundary: wave }), stateFile)
    record({ helper: HELPER })
    const work = helper()
    const check = vi.fn(() => Promise.resolve())
    const restarts = startAs(A, { helperRuns: work.runs, onLateResult: () => service.checkWaveBoundary() })
    const unused = { headOfMain: vi.fn(), ciOk: vi.fn(), compare: vi.fn(), packageVersion: vi.fn() }
    const service = new UpdateService({ enabled: true, running: () => A, client: unused, stateFile: () => stateFile, broadcast: () => undefined, restarts, waveBoundary: { check } as unknown as WaveBoundary })
    service.checkWaveBoundary()
    expect(check).not.toHaveBeenCalled()
    expect(state().waveBoundary).toEqual(wave)

    result({ ok: false, commit: null, reason: REFUSAL })
    work.end()
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1), { timeout: ms(10_000) })
    expect(state().waveBoundary).toMatchObject({ expired: true, failed: true })
  })

  it('a swap that took place all the same is told by the new copy, not by this one: its result stays', async () => {
    record({ helper: HELPER })
    const work = helper()
    const restarts = startAs(A, { helperRuns: work.runs })
    result({ ok: true })
    work.end()
    await vi.waitFor(() => expect(restarts.finishing).toBe(false), { timeout: ms(10_000) })
    expect(state().lastRestart).toBeNull()
    expect(state().rolledBackFrom).toBeNull()
    startAs(B)
    expect(state().lastRestart).toEqual({ ok: true, action: 'install', version: B.version, at: AT })
  })
})

describe('a restart that left no result (a full disk, the power went)', () => {
  it('the old copy says so once the helper is gone, and only once', async () => {
    record({ helper: HELPER })
    const onLateResult = vi.fn()
    startAs(A, { helperRuns: () => Promise.resolve(false), onLateResult })
    await vi.waitFor(() => expect(onLateResult).toHaveBeenCalledTimes(1), { timeout: ms(10_000) })
    const told = { ok: false, action: 'install', version: B.version, reason: `the restart left no result, and ${A.version} runs`, at: AT }
    expect(state().lastRestart).toEqual(told)

    const again = startAs(A, { helperRuns: () => Promise.resolve(false), onLateResult })
    expect(again.finishing).toBe(false)
    expect(state().lastRestart).toEqual(told)
  })

  it('the new copy runs: the restart took place, and its build is no Update to restart into', () => {
    record({ helper: HELPER })
    expect(startAs(B).finishing).toBe(false)
    expect(state().lastRestart).toEqual({ ok: true, action: 'install', version: B.version, at: AT })
    expect(state().build).toEqual({ phase: 'idle' })
  })

  it('a record without a helper (of a worfy before the ticket) is not told as a failure', () => {
    record()
    expect(startAs(A).finishing).toBe(false)
    expect(state().lastRestart).toBeNull()
  })
})

describe('the helper said no, and the new copy runs', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  it('worfy-stable.json could not be written after the swap: told as updated, the build idle, known by its short SHA', () => {
    record()
    result({ ok: false, commit: null, reason: 'the copy is installed, but worfy-stable.json could not be written (ENOSPC): no file names the build of this copy' })
    startAs({ commit: 'bbbbbbb', version: B.version })
    expect(state().lastRestart).toEqual({ ok: true, action: 'install', version: B.version, at: AT })
    expect(state().build).toEqual({ phase: 'idle' })
  })

  it('a restart between two copies of one commit is judged by the helper alone', () => {
    record({ action: 'rollback', version: B.version, from: { sha: B.commit, version: B.version } })
    result({ ok: false, action: 'rollback', commit: null, reason: 'Codex is open in a terminal' })
    startAs(B)
    expect(state().lastRestart).toMatchObject({ ok: false, reason: 'Codex is open in a terminal' })
  })
})

describe('Restart now', () => {
  it('names its helper in restart.json, with the rest of the record as it was', async () => {
    // Only the folder of this node: helperStart looks for node on the PATH.
    const bin = join(root, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, process.platform === 'win32' ? 'node.exe' : 'node'), '', { mode: 0o755 })
    const restarts = startAs(A, {
      env: () => Promise.resolve({ PATH: bin, PATHEXT: '.EXE' }),
      client: { compare: () => Promise.resolve({ ok: true, value: { status: 'ahead', files: [], commits: [] } }) },
      spawn: () => ({ pid: 777, on: () => undefined, unref: () => undefined }),
      now: () => new Date(AT),
    })
    expect(await restarts.restart('now')).toEqual({ outcome: 'quitting' })
    const written = JSON.parse(readFileSync(restartFile(dir), 'utf8')) as Record<string, unknown>
    expect(written).toEqual({ action: 'install', version: B.version, sha: B.commit, from: { sha: A.commit, version: A.version }, harness: true, cause: 'update', helper: { pid: 777, at: expect.any(String) as string }, at: AT })
  })
})
