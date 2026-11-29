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
import { epicInWork, WAVE_BOUNDARY_LIMIT_MS, WaveBoundary, type WaveBoundaryProject } from '../../src/main/update/wave-boundary'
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
function harness(on: { value: boolean }) {
  const sent: { projectId: string; text: string }[] = []
  const restarts: string[] = []
  const timers: { ms: number; run: () => void; cancelled: boolean }[] = []
  const boundary = new WaveBoundary({
    stateFile: () => stateFile,
    enabled: () => on.value,
    projects: () => Promise.resolve(PROJECTS),
    send: (projectId, text) => {
      sent.push({ projectId, text })
      return Promise.resolve()
    },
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

describe('the Epic in work of a Project', () => {
  const ticket = (epic: string, state: 'open' | 'work' | 'done') => ({ epic, state }) as never
  it('is the Epic with the most Tickets in work; none without one', () => {
    expect(epicInWork({ tickets: [ticket('a', 'done'), ticket('b', 'open')] })).toBeNull()
    expect(epicInWork({ tickets: [ticket('a', 'work'), ticket('b', 'work'), ticket('b', 'work'), ticket('a', 'done')] })).toBe('b')
    expect(epicInWork({ tickets: [ticket('a', 'work'), ticket('b', 'work')] })).toBe('a')
  })
})
