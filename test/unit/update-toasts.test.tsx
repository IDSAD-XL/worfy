// The sticky toasts of Update (worfy-update ticket 07; spec, owner's points 5, 7 and 8, R11 and R12)
// over the real toast store (src/renderer/toast/toasts.ts) and a fake Update store: the snapshots
// and the Harness status are handed in by the test, the calls to main are recorded.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HarnessStatus } from '../../src/shared/ipc/harness'
import { updateSnapshotSchema, type UpdateSnapshot } from '../../src/shared/ipc/update'
import { dismissToast, pressToastAction, resetToasts, toasts, type Toast } from '../../src/renderer/toast/toasts'
import { INSTALL_REFUSED_KEY, useUpdateStore } from '../../src/renderer/update/store'
import {
  AVAILABLE_KEY,
  createUpdateToasts,
  FAILED_KEY,
  HARNESS_AFTER_UPDATE_KEY,
  HARNESS_KEY,
  READY_KEY,
  RESTART_REFUSED_KEY,
  RESTART_RESULT_KEY,
  WAITING_KEY,
  WAVE_BOUNDARY_KEY,
  type UpdateToastActions,
} from '../../src/renderer/update/toasts'

type Answer = { ok: true; value: unknown } | { ok: false; error: string }

const SHA = 'b'.repeat(40)
const VERSION = `0.6.0+${SHA.slice(0, 7)}`

const snapshot = (change: Partial<UpdateSnapshot> = {}): UpdateSnapshot => updateSnapshotSchema.parse({ enabled: true, checking: false, ...change })
const available = { sha: SHA, version: VERSION, quiet: false }
const ready = (idle: boolean, change: Partial<UpdateSnapshot> = {}): UpdateSnapshot =>
  snapshot({ available, build: { phase: 'ready', sha: SHA, version: VERSION, appPath: '/tmp/worfy.app' }, idle, ...change })

const harness = (state: HarnessStatus['state']): HarnessStatus => ({ state, bundledVersion: '1.4.0', canInstall: true, pluginDir: '/tmp/plugin', dependencies: [] })

let calls: { channel: string; input: unknown }[]
let answers: Record<string, Answer>
let openHealth: ReturnType<typeof vi.fn<() => void>>
let stored: Map<string, string>

function make(autoUpdate = false, storage = true) {
  const actions: UpdateToastActions = {
    invoke: ((channel: string, input?: unknown) => {
      calls.push({ channel, input })
      return Promise.resolve(answers[channel] ?? { ok: false, error: `${channel}: not in this test` })
    }) as UpdateToastActions['invoke'],
    openHealth,
    storage: storage ? { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) } : undefined,
  }
  const made = createUpdateToasts(actions)
  made.autoUpdate(autoUpdate)
  return made
}

const all = (): readonly Toast[] => toasts.getState().toasts
const toast = (key: string): Toast | undefined => all().find((each) => each.id === key)
const labels = (key: string): string[] => toast(key)?.actions?.map((action) => action.label) ?? []
const press = (key: string, label: string): void => pressToastAction(key, labels(key).indexOf(label))
const channels = (): string[] => calls.map((call) => call.channel)
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0))

beforeEach(() => {
  resetToasts()
  calls = []
  answers = {}
  openHealth = vi.fn<() => void>()
  stored = new Map()
})

afterEach(() => {
  resetToasts()
})

describe('ready', () => {
  it('a ready build at the start: one toast "ready" and no "available"; while something works "Restart when idle" and "Restart now", then "Restart now" alone in place', () => {
    const update = make()
    update.update(ready(false))
    expect(all().map((each) => each.id)).toEqual([READY_KEY])
    expect(toast(READY_KEY)).toMatchObject({ kind: 'action', text: `worfy ${VERSION} ready` })
    expect(labels(READY_KEY)).toEqual(['Restart when idle', 'Restart now', 'Later'])

    update.update(ready(true))
    expect(all().map((each) => each.id)).toEqual([READY_KEY])
    expect(labels(READY_KEY)).toEqual(['Restart now', 'Later'])
    expect(toast(READY_KEY)?.version).toBe(2)

    // The same snapshot again changes nothing on screen.
    update.update(ready(true))
    expect(toast(READY_KEY)?.version).toBe(2)
  })

  it('"Restart now" asks main to restart now', async () => {
    answers['update.restart'] = { ok: true, value: { outcome: 'quitting' } }
    const update = make()
    update.update(ready(true))
    press(READY_KEY, 'Restart now')
    await settle()
    expect(calls).toEqual([{ channel: 'update.restart', input: { when: 'now' } }])
    expect(all()).toEqual([])
  })

  it('"Restart now" while something works asks main to restart now (worfy-continuity ticket 08)', async () => {
    answers['update.restart'] = { ok: true, value: { outcome: 'quitting' } }
    const update = make()
    update.update(ready(false))
    press(READY_KEY, 'Restart now')
    await settle()
    expect(calls).toEqual([{ channel: 'update.restart', input: { when: 'now' } }])
  })

  it('"Restart when idle" asks main to wait, and an info toast says so', async () => {
    answers['update.restart'] = { ok: true, value: { outcome: 'waiting' } }
    const update = make()
    update.update(ready(false))
    press(READY_KEY, 'Restart when idle')
    await settle()
    expect(calls).toEqual([{ channel: 'update.restart', input: { when: 'idle' } }])
    expect(toast(WAITING_KEY)).toMatchObject({ kind: 'info', text: 'worfy restarts when no Session and no chat with the Assistant is working, no request waits for you, no Autopilot Wave, scheduled run, move of workflow files, read or install of the Harness is under way, no check window is open, every Canvas is saved and GitHub answers' })
  })

  it('a refused restart shows its reason', async () => {
    answers['update.restart'] = { ok: true, value: { outcome: 'refused', reason: 'a Session is working', busy: true } }
    const update = make()
    update.update(ready(true))
    press(READY_KEY, 'Restart now')
    await settle()
    expect(all().map((each) => ({ kind: each.kind, text: each.text }))).toEqual([{ kind: 'error', text: 'a Session is working' }])
  })

  it('a restart worfy gave up by itself: one error with the reason, until another restart is asked for (worfy-polish ticket 335)', () => {
    const update = make()
    const refused = (at: string) => ready(true, { restartRefused: { reason: 'node was not found', at } })
    update.update(ready(false, { restartWhenIdle: true }))
    expect(toast(RESTART_REFUSED_KEY)).toBeUndefined()
    update.update(refused('2026-12-23T10:00:00.000Z'))
    expect(toast(RESTART_REFUSED_KEY)).toMatchObject({ kind: 'error', text: 'worfy did not restart: node was not found' })
    // Closed, it stays closed for this refusal.
    dismissToast(RESTART_REFUSED_KEY)
    update.update(refused('2026-12-23T10:00:00.000Z'))
    expect(toast(RESTART_REFUSED_KEY)).toBeUndefined()
    update.update(refused('2026-12-23T11:00:00.000Z'))
    expect(toast(RESTART_REFUSED_KEY)).toBeDefined()
    // Nor does it come back when the window loads again in the same run of worfy.
    dismissToast(RESTART_REFUSED_KEY)
    make().update(refused('2026-12-23T11:00:00.000Z'))
    expect(toast(RESTART_REFUSED_KEY)).toBeUndefined()
    update.update(refused('2026-12-23T12:00:00.000Z'))
    expect(toast(RESTART_REFUSED_KEY)).toBeDefined()
    update.update(ready(false, { restartWhenIdle: true }))
    expect(toast(RESTART_REFUSED_KEY)).toBeUndefined()
  })

  it('a restart worfy gave up is told once per window load where nothing can be stored (worfy-polish ticket 335)', () => {
    const update = make(false, false)
    const refused = ready(true, { restartRefused: { reason: 'node was not found', at: '2026-12-23T10:00:00.000Z' } })
    update.update(refused)
    dismissToast(RESTART_REFUSED_KEY)
    update.update(refused)
    expect(toast(RESTART_REFUSED_KEY)).toBeUndefined()
  })

  it('the build becoming ready while worfy runs shows the toast; leaving ready closes it', () => {
    const update = make()
    update.update(snapshot({ available, build: { phase: 'building', sha: SHA, version: VERSION } }))
    expect(all()).toEqual([])
    update.update(ready(true))
    expect(toast(READY_KEY)?.text).toBe(`worfy ${VERSION} ready`)
    update.update(snapshot({ available }))
    expect(toast(READY_KEY)).toBeUndefined()
  })

  it('no toast while "Restart when idle" waits', () => {
    const update = make()
    update.update(ready(false, { restartWhenIdle: true }))
    expect(all()).toEqual([])
  })
})

describe('available', () => {
  it('without "Update automatically" an Available update gets the toast; "Update" builds it', async () => {
    answers['update.install'] = { ok: true, value: snapshot({ available, build: { phase: 'building', sha: SHA, version: VERSION } }) }
    const update = make(false)
    update.update(snapshot({ available }))
    expect(toast(AVAILABLE_KEY)).toMatchObject({ kind: 'action', text: `New worfy ${VERSION} available` })
    expect(labels(AVAILABLE_KEY)).toEqual(['Update', 'Later'])
    press(AVAILABLE_KEY, 'Update')
    await settle()
    expect(channels()).toEqual(['update.install'])
  })

  it('with "Update automatically" no toast while it builds (R11); a quiet Update has none either', () => {
    const update = make(true)
    update.update(snapshot({ available }))
    update.update(snapshot({ available, build: { phase: 'building', sha: SHA, version: VERSION } }))
    expect(all()).toEqual([])

    resetToasts()
    const quiet = make(false)
    quiet.update(snapshot({ available: { ...available, quiet: true } }))
    expect(all()).toEqual([])
  })

  it('Update off for this copy: no toast at all', () => {
    const update = make(false)
    update.update(snapshot({ enabled: false, available, lastRestart: { ok: true, action: 'install', version: VERSION }, harnessAfterUpdate: 'failed' }))
    update.harness(harness({ kind: 'outdated', from: '1.3.0', to: '1.4.0', sameVersion: false }))
    update.update(ready(true, { enabled: false }))
    expect(all()).toEqual([])
  })
})

describe('Later (R12)', () => {
  it('closes the toast; a new snapshot of the same state in this run does not bring it back', () => {
    const update = make(false)
    update.update(snapshot({ available }))
    press(AVAILABLE_KEY, 'Later')
    expect(all()).toEqual([])
    update.update(snapshot({ available, checking: true }))
    update.update(snapshot({ available }))
    expect(all()).toEqual([])
    expect(calls).toEqual([])

    update.update(ready(false))
    press(READY_KEY, 'Later')
    update.update(ready(true))
    update.update(ready(false))
    expect(all()).toEqual([])
    expect(calls).toEqual([])
  })
})

describe('available once per window load (R12, ticket item 1.1)', () => {
  it('after "Later" an Available update of a newer commit brings no toast in this window load', () => {
    const update = make(false)
    update.update(snapshot({ available }))
    press(AVAILABLE_KEY, 'Later')
    update.update(snapshot({ available: { sha: 'd'.repeat(40), version: `0.7.0+${'d'.repeat(7)}`, quiet: false } }))
    expect(all()).toEqual([])
  })
})

describe('failed', () => {
  it('a failed build shows "Update failed"; "Show log" opens the log through main', async () => {
    answers['update.showLog'] = { ok: true, value: undefined }
    const update = make(true)
    update.update(snapshot({ available, build: { phase: 'building', sha: SHA, version: VERSION } }))
    update.update(snapshot({ available, build: { phase: 'failed', sha: SHA, version: VERSION, log: 'exit code 1' } }))
    expect(toast(FAILED_KEY)).toMatchObject({ kind: 'action', text: 'Update failed' })
    expect(labels(FAILED_KEY)).toEqual(['Show log'])
    press(FAILED_KEY, 'Show log')
    await settle()
    expect(channels()).toEqual(['update.showLog'])
  })

  it('the same failure again does not bring the toast back; a new failure after a build does', () => {
    const update = make(true)
    const failed = snapshot({ available, build: { phase: 'failed', sha: SHA, version: VERSION } })
    update.update(failed)
    dismissToast(FAILED_KEY)
    update.update(failed)
    expect(toast(FAILED_KEY)).toBeUndefined()
    update.update(snapshot({ available, build: { phase: 'building', sha: SHA, version: VERSION } }))
    update.update(failed)
    expect(toast(FAILED_KEY)?.text).toBe('Update failed')
  })

  // worfy-polish ticket 48: main keeps a failed build in its state until the next build, so a restart
  // (or a reload) gives the next window load the same failure; it was told twice.
  it('one "Update failed" per failed build: a restart with the same failed build tells nothing, another build that failed is told', () => {
    const failedAt = (version: string) => snapshot({ available, build: { phase: 'failed', sha: SHA, version } })
    make(true).update(failedAt(VERSION))
    expect(all().filter((each) => each.id === FAILED_KEY)).toHaveLength(1)
    resetToasts()
    // The next window load: the same build, failed.
    make(true).update(failedAt(VERSION))
    expect(toast(FAILED_KEY)).toBeUndefined()
    // Another build failed before this start: it is told.
    make(true).update(failedAt('0.6.1+ccccccc'))
    expect(toast(FAILED_KEY)?.text).toBe('Update failed')
  })

  it('a reason of worfy itself is in the text; a build that could not begin has no log to show (worfy-polish ticket 336)', () => {
    const update = make(true)
    const failed = (build: Partial<UpdateSnapshot['build']>) => snapshot({ available, build: { phase: 'failed', sha: SHA, version: VERSION, reason: 'ENOSPC: no space left on device', ...build } })
    const building = snapshot({ available, build: { phase: 'building', sha: SHA, version: VERSION } })
    update.update(building)
    update.update(failed({ log: '/data/update/build.log' }))
    expect(toast(FAILED_KEY)).toMatchObject({ kind: 'action', text: 'Update failed: ENOSPC: no space left on device' })
    expect(labels(FAILED_KEY)).toEqual(['Show log'])
    dismissToast(FAILED_KEY)
    // Pressed again on a disk still full: told again.
    update.update(building)
    update.update(failed({}))
    expect(toast(FAILED_KEY)).toMatchObject({ kind: 'error', text: 'Update failed: ENOSPC: no space left on device' })
  })

  it('the same version built again and failed again in this window is told again', () => {
    const update = make(true)
    const failed = snapshot({ available, build: { phase: 'failed', sha: SHA, version: VERSION } })
    update.update(failed)
    dismissToast(FAILED_KEY)
    resetToasts()
    const next = make(true)
    next.update(failed)
    expect(toast(FAILED_KEY)).toBeUndefined()
    next.update(snapshot({ available, build: { phase: 'building', sha: SHA, version: VERSION } }))
    next.update(failed)
    expect(toast(FAILED_KEY)?.text).toBe('Update failed')
  })

  it('a log that cannot be opened shows the reason', async () => {
    answers['update.showLog'] = { ok: false, error: 'there is no build log yet: no Update was built' }
    const update = make(true)
    update.update(snapshot({ build: { phase: 'failed' } }))
    press(FAILED_KEY, 'Show log')
    await settle()
    expect(all().map((each) => ({ kind: each.kind, text: each.text }))).toEqual([{ kind: 'error', text: 'there is no build log yet: no Update was built' }])
  })
})

describe('Harness out of date', () => {
  it('an outdated Harness gets the toast; "Update" installs it through harness.install', async () => {
    answers['harness.install'] = { ok: true, value: { outcome: 'done', status: harness({ kind: 'installed', version: '1.4.0', enabled: true }) } }
    const update = make()
    update.update(snapshot())
    update.harness(harness({ kind: 'outdated', from: '1.3.0', to: '1.4.0', sameVersion: false }))
    expect(toast(HARNESS_KEY)).toMatchObject({ kind: 'action', text: 'Harness out of date: 1.3.0 → 1.4.0' })
    expect(labels(HARNESS_KEY)).toEqual(['Update', 'Later'])
    press(HARNESS_KEY, 'Update')
    await settle()
    expect(channels()).toEqual(['harness.install'])
  })

  it('harnessBehind of the Update state gets the toast too', () => {
    const update = make()
    update.harness(harness({ kind: 'outdated', from: '1.4.0', to: '1.4.0', sameVersion: true }))
    update.update(snapshot({ harnessBehind: { from: '1.4.0+aaaaaaa', to: '1.4.0+bbbbbbb' } }))
    expect(toast(HARNESS_KEY)?.text).toBe('Harness out of date: 1.4.0+aaaaaaa → 1.4.0+bbbbbbb')
  })

  it('the same semver from another commit without harnessBehind: no toast', () => {
    const update = make()
    update.update(snapshot())
    update.harness(harness({ kind: 'outdated', from: '1.4.0', to: '1.4.0', sameVersion: true }))
    expect(all()).toEqual([])
  })

  it('an install that brings the Harness up to date closes the toast', () => {
    const update = make()
    update.update(snapshot())
    update.harness(harness({ kind: 'outdated', from: '1.3.0', to: '1.4.0', sameVersion: false }))
    update.harness(harness({ kind: 'installed', version: '1.4.0', enabled: true }))
    expect(all()).toEqual([])
  })
})

describe('the end of the last restart', () => {
  it('an Update installed: success "worfy updated to …", once, not again in the next window load', () => {
    const state = snapshot({ lastRestart: { ok: true, action: 'install', version: VERSION } })
    const update = make()
    update.update(state)
    expect(toast(RESTART_RESULT_KEY)).toMatchObject({ kind: 'success', text: `worfy updated to ${VERSION}. The new Harness applies from the next Session.` })
    resetToasts()
    update.update(state)
    expect(all()).toEqual([])

    // The next window load (or the next start) with the same lastRestart in main's state.
    make().update(state)
    expect(all()).toEqual([])
  })

  it('two equal failed restarts at different times are told both; the same restart again is not', () => {
    const failure = (at: string) => snapshot({ lastRestart: { ok: false, action: 'install', version: VERSION, reason: 'EBUSY: resource busy or locked', at } })
    make().update(failure('2026-10-31T10:00:00.000Z'))
    expect(toast(RESTART_RESULT_KEY)?.kind).toBe('error')
    resetToasts()
    make().update(failure('2026-10-31T10:00:00.000Z'))
    expect(all()).toEqual([])
    make().update(failure('2026-10-31T11:00:00.000Z'))
    expect(toast(RESTART_RESULT_KEY)?.text).toBe(`worfy was not updated to ${VERSION}: EBUSY: resource busy or locked`)
  })

  it('a result that comes after the start is told in the window that is open, once (worfy-polish ticket 531)', () => {
    const reason = 'worfy was opened before the restart had ended: press Restart now again. Nothing was changed.'
    const update = make()
    update.update(snapshot({ lastRestart: { ok: true, action: 'install', version: '0.5.0+aaaaaaa', at: '2026-10-30T10:00:00.000Z' } }))
    resetToasts()
    const late = snapshot({ lastRestart: { ok: false, action: 'install', version: VERSION, reason, at: '2026-10-31T10:00:00.000Z' } })
    update.update(late)
    expect(toast(RESTART_RESULT_KEY)).toMatchObject({ kind: 'error', text: `worfy was not updated to ${VERSION}: ${reason}` })
    resetToasts()
    update.update(late)
    expect(all()).toEqual([])
  })

  it('an install that did not take effect (ticket 13): an error that names the copy that runs, not "worfy updated to …"', () => {
    // The lastRestart settleLastRestart writes when the previous copy starts after an install the helper called done.
    const reason = '0.5.0+aaaaaaa runs instead: the new copy did not start, or was rolled back by hand'
    make().update(snapshot({ lastRestart: { ok: false, action: 'install', version: VERSION, reason, at: '2026-10-31T10:00:00.000Z' }, rolledBackFrom: SHA }))
    expect(toast(RESTART_RESULT_KEY)).toMatchObject({ kind: 'error', text: `worfy was not updated to ${VERSION}: ${reason}` })
  })

  it('a roll back: success "worfy is back to …"', () => {
    make().update(snapshot({ lastRestart: { ok: true, action: 'rollback', version: '0.5.0+aaaaaaa' } }))
    expect(toast(RESTART_RESULT_KEY)).toMatchObject({ kind: 'success', text: 'worfy is back to 0.5.0+aaaaaaa. Automatic updates wait for the next commit on main.' })
  })

  it('a restart that failed: an error with the reason', () => {
    make().update(snapshot({ lastRestart: { ok: false, action: 'install', version: VERSION, reason: 'process 4242 is still running after 120 s: nothing was changed' } }))
    expect(toast(RESTART_RESULT_KEY)).toMatchObject({ kind: 'error', text: `worfy was not updated to ${VERSION}: process 4242 is still running after 120 s: nothing was changed` })
    resetToasts()
    make().update(snapshot({ lastRestart: { ok: false, action: 'rollback', version: '0.5.0+aaaaaaa', reason: 'the copy is missing' } }))
    expect(toast(RESTART_RESULT_KEY)).toMatchObject({ kind: 'error', text: 'worfy was not rolled back to 0.5.0+aaaaaaa: the copy is missing' })
  })

  it('the Harness of the new copy did not install: "The Harness was not updated" with "Open Health"', () => {
    const update = make()
    update.update(snapshot({ harnessAfterUpdate: 'failed' }))
    expect(toast(HARNESS_AFTER_UPDATE_KEY)).toMatchObject({ kind: 'action', text: 'The Harness was not updated' })
    expect(labels(HARNESS_AFTER_UPDATE_KEY)).toEqual(['Open Health'])
    press(HARNESS_AFTER_UPDATE_KEY, 'Open Health')
    expect(openHealth).toHaveBeenCalledTimes(1)
    update.update(snapshot({ harnessAfterUpdate: 'failed' }))
    expect(all()).toEqual([])
  })
})

// worfy-update ticket 16: a refusal of "Update" is told with its reason, and a build that found no
// git, node or pnpm says which.
describe('refusals (ticket 16)', () => {
  afterEach(() => useUpdateStore.setState({ snapshot: null, starting: false }))

  it('"Update" refused by main: a toast with the reason and "Show log" when there is a log', async () => {
    answers['update.install'] = { ok: false, error: 'update.install failed: this update is being built already' }
    answers['update.showLog'] = { ok: true, value: undefined }
    const update = make(false)
    const failedBefore = snapshot({ available, build: { phase: 'failed', sha: 'c'.repeat(40), version: '0.5.0+ccccccc', log: '/data/update/build.log' } })
    useUpdateStore.setState({ snapshot: failedBefore })
    update.update(snapshot({ available }))
    press(AVAILABLE_KEY, 'Update')
    // "Starting update…" until main answers.
    expect(useUpdateStore.getState().starting).toBe(true)
    await settle()
    expect(useUpdateStore.getState().starting).toBe(false)
    expect(toast(INSTALL_REFUSED_KEY)).toMatchObject({ kind: 'action', text: 'The update did not start: this update is being built already' })
    press(INSTALL_REFUSED_KEY, 'Show log')
    await settle()
    expect(channels()).toEqual(['update.install', 'update.showLog'])
  })

  it('a build that found no pnpm says so in "Update failed", with "Show log"', () => {
    const update = make(true)
    update.update(snapshot({ available, build: { phase: 'building', sha: SHA, version: VERSION } }))
    update.update(snapshot({ available, build: { phase: 'failed', sha: SHA, version: VERSION, log: '/data/update/build.log', missing: ['pnpm'] } }))
    expect(toast(FAILED_KEY)).toMatchObject({ kind: 'action', text: 'Update failed: git, node and pnpm are needed, and pnpm was not found' })
    expect(labels(FAILED_KEY)).toEqual(['Show log'])
  })
})

describe('the wait for a Wave boundary (worfy-dev-speed ticket 07)', () => {
  const wave = (expired: boolean) => ({ sha: SHA, version: VERSION, at: '2026-11-29T03:00:00.000Z', projects: [{ projectId: 'demo-00000007', epic: 'demo-epic' }], expired })

  it('3 h without a quiet: one toast that the Wave did not end, with "Restart now"; none while it waits', async () => {
    answers['update.restart'] = { ok: true, value: { outcome: 'quitting' } }
    const update = make(true)
    update.update(ready(false, { waveBoundary: wave(false), restartWhenIdle: true }))
    expect(toast(WAVE_BOUNDARY_KEY)).toBeUndefined()
    update.update(ready(false, { waveBoundary: wave(true) }))
    expect(toast(WAVE_BOUNDARY_KEY)).toMatchObject({ kind: 'action', text: `worfy ${VERSION} did not restart: the Wave did not end within 3 h` })
    expect(labels(WAVE_BOUNDARY_KEY)).toEqual(['Restart now', 'Later'])
    press(WAVE_BOUNDARY_KEY, 'Restart now')
    await settle()
    expect(calls).toContainEqual({ channel: 'update.restart', input: { when: 'now' } })
    // Closed, it stays closed for this build in this window load.
    dismissToast(WAVE_BOUNDARY_KEY)
    update.update(ready(true, { waveBoundary: wave(true) }))
    expect(toast(WAVE_BOUNDARY_KEY)).toBeUndefined()
  })

  it('a snapshot without the field (one sent as it is, not through the schema) draws the other toasts and throws nothing', () => {
    // The window takes `update.changed` unparsed; a throw here would stop the Update store's other
    // listeners, and the chip and Settings would keep the last snapshot (PR #2402, three e2e specs).
    const sent: Partial<UpdateSnapshot> = { ...ready(true) }
    delete sent.waveBoundary
    const update = make(true)
    expect(() => update.update(sent as UpdateSnapshot)).not.toThrow()
    expect(toast(READY_KEY)).toBeDefined()
    expect(toast(WAVE_BOUNDARY_KEY)).toBeUndefined()
  })

  it('a failed install ends the wait without this toast: the toast of the restart tells it', () => {
    const update = make(true)
    update.update(ready(false, { waveBoundary: { ...wave(true), failed: true } }))
    expect(toast(WAVE_BOUNDARY_KEY)).toBeUndefined()
  })
})
