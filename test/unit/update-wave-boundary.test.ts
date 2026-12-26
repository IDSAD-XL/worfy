// "Install updates at a Wave boundary" (worfy-dev-speed ticket 07, src/main/update/wave-boundary.ts): the setting is
// off by default; on, a built Update sends the Orchestrator of each Project with an Epic in work one message «Update
// <version> is ready: finish this Wave, start no new one» per Update, then asks for "Restart when idle"; off, nothing
// is sent and nothing restarts. The Update state lies in a temporary folder; the Orchestrators and the restart are
// stand-ins that record what they get.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeUpdateState, readUpdateState } from '../../src/main/update/state'
import { boundaryWaits, epicInWork, WAVE_BOUNDARY_LIMIT_MS, WaveBoundary, waveBriefOf, type WaveBoundaryOptions, type WaveBoundaryProject } from '../../src/main/update/wave-boundary'
import type { RestartAnswer } from '../../src/shared/ipc/update'
import { DEFAULT_APP_SETTINGS, defaultAppSettings, installAtWaveBoundaryOf } from '../../src/shared/settings/app-settings'
import { removeTestTree } from '../remove'

const SHA = 'b'.repeat(40)
const NEWER = 'c'.repeat(40)
const PROJECTS: WaveBoundaryProject[] = [
  { projectId: 'demo-00000001', epic: 'demo-epic' },
  { projectId: 'other-00000002', epic: 'other-epic' },
]

let scratch: string
let stateFile: string

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-wave-boundary-')))
  stateFile = join(scratch, 'update', 'state.json')
})

afterEach(() => removeTestTree(scratch))

function ready(sha = SHA, version = '0.6.0+bbbbbbb'): void {
  changeUpdateState((state) => ({ ...state, build: { phase: 'ready', sha, version, appPath: join(scratch, 'built.app') } }), stateFile)
}

/** The wait over stand-ins: `on` is the setting; `sent` and `restarts` what the Orchestrators and the restart got. */
function harness(on: { value: boolean }, options: { pending?: () => boolean; send?: (projectId: string) => void } & Pick<WaveBoundaryOptions, 'quiet' | 'held' | 'tell'> = {}) {
  const sent: { projectId: string; text: string }[] = []
  const restarts: string[] = []
  const timers: { ms: number; run: () => void; cancelled: boolean }[] = []
  const boundary = new WaveBoundary({
    stateFile: () => stateFile,
    enabled: () => on.value,
    projects: () => Promise.resolve(PROJECTS),
    send: (projectId, text) => {
      options.send?.(projectId)
      sent.push({ projectId, text })
      return Promise.resolve()
    },
    ...(options.pending === undefined ? {} : { pending: options.pending }),
    ...(options.quiet === undefined ? {} : { quiet: options.quiet }),
    ...(options.held === undefined ? {} : { held: options.held }),
    ...(options.tell === undefined ? {} : { tell: options.tell }),
    restart: (when): Promise<RestartAnswer> => {
      restarts.push(when)
      return Promise.resolve(when === 'cancel' ? { outcome: 'cancelled' } : { outcome: 'waiting' })
    },
    now: () => new Date('2026-11-29T03:00:00.000Z'),
    timer: (run, ms) => {
      const timer = { ms, run, cancelled: false }
      timers.push(timer)
      return () => (timer.cancelled = true)
    },
    log: () => undefined,
  })
  return { boundary, sent, restarts, timers }
}

describe('the setting "Install updates at a Wave boundary"', () => {
  it('is off by default: in the defaults, and absent from a file', () => {
    expect(installAtWaveBoundaryOf(DEFAULT_APP_SETTINGS)).toBe(false)
    expect(installAtWaveBoundaryOf(defaultAppSettings())).toBe(false)
    expect(installAtWaveBoundaryOf({})).toBe(false)
    expect(installAtWaveBoundaryOf({ installAtWaveBoundary: true })).toBe(true)
  })
})

describe('a built Update at a Wave boundary', () => {
  it('on and ready: one message «finish this Wave» to each Orchestrator per Update, then "Restart when idle"', async () => {
    const { boundary, sent, restarts, timers } = harness({ value: true })
    ready()
    await boundary.check()
    expect(sent).toEqual(PROJECTS.map(({ projectId }) => ({ projectId, text: expect.stringMatching(/^Update 0\.6\.0\+bbbbbbb is ready: finish this Wave, start no new one\.\n/u) as unknown as string })))
    expect(restarts).toEqual(['idle'])
    expect(timers.map((timer) => timer.ms)).toEqual([WAVE_BOUNDARY_LIMIT_MS])
    expect(readUpdateState(stateFile).waveBoundary).toEqual({ sha: SHA, version: '0.6.0+bbbbbbb', at: '2026-11-29T03:00:00.000Z', projects: PROJECTS, expired: false })

    // Each later look of the same Update — a new snapshot, the idle changing — sends nothing more.
    await boundary.check()
    await boundary.check()
    expect(sent).toHaveLength(2)
    expect(restarts).toEqual(['idle'])

    // A newer build: its own message.
    ready(NEWER, '0.6.1+ccccccc')
    await boundary.check()
    expect(sent.slice(2).map((each) => each.text.split('\n')[0])).toEqual(['Update 0.6.1+ccccccc is ready: finish this Wave, start no new one.', 'Update 0.6.1+ccccccc is ready: finish this Wave, start no new one.'])
    expect(timers[0]?.cancelled).toBe(true)
  })

  it('a new run of worfy with the same Update ready waits for the rest of the limit, without a second message', async () => {
    const first = harness({ value: true })
    ready()
    changeUpdateState((state) => ({ ...state, waveBoundary: { sha: SHA, version: '0.6.0+bbbbbbb', at: '2026-11-29T02:00:00.000Z', projects: PROJECTS, expired: false } }), stateFile)
    await first.boundary.check()
    expect(first.sent).toEqual([])
    expect(first.restarts).toEqual(['idle'])
    expect(first.timers.map((timer) => timer.ms)).toEqual([WAVE_BOUNDARY_LIMIT_MS - 60 * 60_000])
  })

  it('off: nothing is sent and nothing restarts', async () => {
    const { boundary, sent, restarts, timers } = harness({ value: false })
    ready()
    await boundary.check()
    expect(sent).toEqual([])
    expect(restarts).toEqual([])
    expect(timers).toEqual([])
    expect(readUpdateState(stateFile).waveBoundary).toBeNull()
  })

  it('turned off while it waits: the wish to restart is dropped', async () => {
    const on = { value: true }
    const { boundary, restarts, timers } = harness(on)
    ready()
    await boundary.check()
    on.value = false
    await boundary.check()
    expect(restarts).toEqual(['idle', 'cancel'])
    expect(timers[0]?.cancelled).toBe(true)
  })

  it('no build ready: nothing is sent', async () => {
    const { boundary, sent, restarts } = harness({ value: true })
    changeUpdateState((state) => ({ ...state, build: { phase: 'building', sha: SHA, version: '0.6.0+bbbbbbb' } }), stateFile)
    await boundary.check()
    expect(sent).toEqual([])
    expect(restarts).toEqual([])
  })
})

describe('the wait and its end (review round 1)', () => {
  const told = (at: string, extra: Record<string, unknown> = {}) =>
    changeUpdateState((state) => ({ ...state, waveBoundary: { sha: SHA, version: '0.6.0+bbbbbbb', at, projects: PROJECTS, expired: false }, ...extra }), stateFile)

  it('a failed install of this build ends the wait: no "Restart when idle", the wait is failed, no message', async () => {
    const { boundary, sent, restarts } = harness({ value: true })
    ready()
    told('2026-11-29T02:30:00.000Z', { lastRestart: { ok: false, action: 'install', version: '0.6.0+bbbbbbb', reason: 'disk full', at: '2026-11-29T02:50:00.000Z' } })
    await boundary.check()
    expect(restarts).toEqual([])
    expect(sent).toEqual([])
    expect(readUpdateState(stateFile).waveBoundary).toMatchObject({ expired: true, failed: true })
  })

  it('a failed install of this build before any message: nothing is sent and nothing restarts', async () => {
    const { boundary, sent, restarts } = harness({ value: true })
    ready()
    changeUpdateState((state) => ({ ...state, lastRestart: { ok: false, action: 'install', version: '0.6.0+bbbbbbb', reason: 'disk full' } }), stateFile)
    await boundary.check()
    expect(sent).toEqual([])
    expect(restarts).toEqual([])
  })

  it('a failed install of an older build does not end the wait of this one', async () => {
    const { boundary, restarts } = harness({ value: true })
    ready()
    told('2026-11-29T02:30:00.000Z', { lastRestart: { ok: false, action: 'install', version: '0.5.9+ccccccc', reason: 'disk full' } })
    await boundary.check()
    expect(restarts).toEqual(['idle'])
  })

  it.each([
    ['a Canvas that is not saved alone held the restart: the end names it, not the Wave', 'the Canvas of demo could not be saved: the disk is full', { expired: true, failed: true }],
    ['work held it: the end names the Wave', null, { expired: true }],
  ])('%s (worfy-polish ticket 472)', async (_, held, end) => {
    const told: string[] = []
    const { boundary, timers } = harness({ value: true }, { quiet: () => false, held: () => held, tell: (reason) => told.push(reason) })
    ready()
    await boundary.check()
    timers[0]?.run()
    expect(readUpdateState(stateFile).waveBoundary).toEqual(expect.objectContaining(end))
    expect(readUpdateState(stateFile).waveBoundary?.failed).toBe(held === null ? undefined : true)
    expect(told).toEqual(held === null ? [] : [held])
  })

  it('told more than 3 h ago: the wait is expired at once, with no "Restart when idle"', async () => {
    const { boundary, restarts, timers } = harness({ value: true })
    ready()
    told('2026-11-28T23:59:00.000Z')
    await boundary.check()
    expect(restarts).toEqual([])
    expect(timers).toEqual([])
    expect(readUpdateState(stateFile).waveBoundary).toMatchObject({ expired: true })
  })

  it('a send that fails: that Project is not recorded, the others are; the record is written before the first send', async () => {
    const seen: (number | undefined)[] = []
    const { boundary } = harness(
      { value: true },
      {
        send: (projectId) => {
          seen.push(readUpdateState(stateFile).waveBoundary?.projects.length)
          if (projectId === PROJECTS[0]?.projectId) throw new Error('its Orchestrator is not open')
        },
      },
    )
    ready()
    await boundary.check()
    expect(seen).toEqual([0, 0])
    expect(readUpdateState(stateFile).waveBoundary?.projects).toEqual([PROJECTS[1]])
  })

  it('the owner\'s "Restart when idle" survives the end of the wait and the switch turned off', async () => {
    // Pressed before the build was ready: the wait does not take it over.
    const before = harness({ value: true }, { pending: () => true })
    ready()
    await before.boundary.check()
    expect(before.restarts).toEqual([])
    before.timers[0]?.run()
    expect(before.restarts).toEqual([])

    // Pressed while the wait runs: from then on it is the owner's.
    const on = { value: true }
    const during = harness(on)
    ready(NEWER, '0.6.1+ccccccc')
    await during.boundary.check()
    during.boundary.ownerAsked('idle')
    on.value = false
    await during.boundary.check()
    expect(during.restarts).toEqual(['idle'])
  })

  it('the build leaves ready: the wait is dropped, and its 3 h do not end anything later', async () => {
    const { boundary, restarts, timers } = harness({ value: true })
    ready()
    await boundary.check()
    changeUpdateState((state) => ({ ...state, build: { phase: 'building', sha: NEWER, version: '0.6.1+ccccccc' } }), stateFile)
    await boundary.check()
    expect(timers[0]?.cancelled).toBe(true)
    timers[0]?.run()
    // Its own wish goes with it; nothing expires.
    expect(restarts).toEqual(['idle', 'cancel'])
    expect(readUpdateState(stateFile).waveBoundary).toMatchObject({ sha: SHA, expired: false })
  })

  it('the 3 h of an older build do not end the wait of a newer one', async () => {
    const { boundary, restarts, timers } = harness({ value: true })
    ready()
    await boundary.check()
    ready(NEWER, '0.6.1+ccccccc')
    await boundary.check()
    timers[0]?.run()
    expect(readUpdateState(stateFile).waveBoundary).toMatchObject({ sha: NEWER, expired: false })
    expect(restarts).toEqual(['idle', 'cancel', 'idle'])
    timers[1]?.run()
    expect(readUpdateState(stateFile).waveBoundary).toMatchObject({ sha: NEWER, expired: true })
  })

  it('stopped (worfy quits): nothing is sent any more', async () => {
    const { boundary, sent, restarts } = harness({ value: true })
    boundary.stop()
    ready()
    await boundary.check()
    expect(sent).toEqual([])
    expect(restarts).toEqual([])
    expect(readUpdateState(stateFile).waveBoundary).toBeNull()
  })
})

describe('whether an Update waits with the Wave of a Project (boundaryWaits, worfy-polish ticket 493)', () => {
  const told = (expired: boolean) => changeUpdateState((state) => ({ ...state, waveBoundary: { sha: SHA, version: '0.6.0+bbbbbbb', at: '2026-11-29T02:30:00.000Z', projects: [PROJECTS[0]!], expired } }), stateFile)

  it('only of a Project told, and only until the end of the wait', () => {
    expect(boundaryWaits(stateFile, PROJECTS[0]!.projectId)).toBe(false)
    told(false)
    expect(boundaryWaits(stateFile, PROJECTS[0]!.projectId)).toBe(true)
    expect(boundaryWaits(stateFile, PROJECTS[1]!.projectId)).toBe(false)
    told(true)
    expect(boundaryWaits(stateFile, PROJECTS[0]!.projectId)).toBe(false)
  })
})

describe('wave-brief', () => {
  it('is run by the command of a Harness script in the Project root, and its stdout answered; a failure answers null', async () => {
    const runs: unknown[] = []
    const command = (script: string, args: readonly string[]) => Promise.resolve({ file: 'node', args: [script, ...args] })
    const brief = await waveBriefOf(join('bin'), join('repo'), 'demo-epic', { PATH: 'p' }, command, (file, args, options) => {
      runs.push({ file, args, cwd: options.cwd, timeout: options.timeout })
      return Promise.resolve('Epic demo-epic\n')
    })
    expect(brief).toBe('Epic demo-epic\n')
    expect(runs).toEqual([{ file: 'node', args: [join('bin', 'wave-brief'), 'demo-epic'], cwd: join('repo'), timeout: 60_000 }])
    const failed = await waveBriefOf(join('bin'), join('repo'), 'demo-epic', {}, command, () => Promise.reject(new Error('exit 1')))
    expect(failed).toBeNull()
    const missing = await waveBriefOf(join('bin'), join('repo'), 'demo-epic', {}, () => Promise.reject(new Error('no Harness script')))
    expect(missing).toBeNull()
  })
})

describe('the Epic in work of a Project', () => {
  const ticket = (epic: string, state: 'open' | 'work' | 'done') => ({ epic, state }) as never
  it('is the Epic with the most Tickets in work; none without one', () => {
    expect(epicInWork({ tickets: [ticket('a', 'done'), ticket('b', 'open')] })).toBeNull()
    expect(epicInWork({ tickets: [ticket('a', 'work'), ticket('b', 'work'), ticket('b', 'work'), ticket('a', 'done')] })).toBe('b')
    expect(epicInWork({ tickets: [ticket('a', 'work'), ticket('b', 'work')] })).toBe('a')
  })

  // worfy-dev-speed 04: a claimed Ticket whose PR land merged waits only for its done mark in the docs queue
  it('does not count a Ticket merged with its done mark in the docs queue (donePending): the Wave boundary does not wait for it', () => {
    const pending = { epic: 'a', state: 'work', donePending: 41 } as never
    expect(epicInWork({ tickets: [pending] })).toBeNull()
    expect(epicInWork({ tickets: [pending, pending, ticket('b', 'work')] })).toBe('b')
  })
})
