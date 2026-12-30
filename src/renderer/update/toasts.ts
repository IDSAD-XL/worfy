// The sticky toasts of Update (worfy-update ticket 07; the epic's spec, owner's points 5, 7 and 8,
// R11 and R12, texts from "Toasts"). They draw main's Update snapshot (update/store.ts) and the
// Harness status (`harness.state`, `harness.changed`) through the toast store (toast/toasts.ts):
//
// - a built Update: "worfy <version> ready" with "Restart now" while nothing works, else "Restart
//   when idle" and "Restart now" (worfy-continuity ticket 08), and "Later"; the buttons change in
//   place (the same key) when `idle` changes;
// - otherwise, without "Update automatically", an Available update that is not quiet: "New worfy
//   <version> available" · "Update" · "Later" (R11: with it on, the build runs in the background
//   and only "ready" comes);
// - a failed build: "Update failed" · "Show log", which names the missing git, node or pnpm (ticket 16), or the reason
//   when worfy itself has one (a full disk, worfy-polish ticket 336); without a log, no button;
// - a refused "Update": its reason, with "Show log" when a build left a log (ticket 16, store.ts);
// - a Harness behind this copy's: "Harness out of date: <from> → <to>" · "Update" · "Later";
// - the end of the restart that ended the last run (`lastRestart`), and a Harness of the new copy
//   that did not install (`harnessAfterUpdate`);
// - a built Update that waited for a Wave boundary 3 h in vain (`waveBoundary.expired`, worfy-dev-speed ticket 07):
//   "worfy <version> did not restart: the Wave did not end within 3 h" · "Restart now" · "Later", once per build;
// - a restart worfy was to make by itself and gave up (`restartRefused`, worfy-polish ticket 335): "worfy did not
//   restart: <reason>".
//
// Each toast is offered once per window load for the same state: "Later", or any other way the
// user closes it, keeps it closed until the next start (R12). A new state (another build, a new
// failure, another Harness version) is offered again; "available" is not: it comes once per window
// load, whatever the commit. Nothing shows while Update is off for this
// copy (`enabled`: only the Stable copy, or WORFY_UPDATE=1).
//
// Main keeps `lastRestart` in its state until the next restart, so the toast of it is remembered in
// this window's localStorage (worfy's data folder, ADR-0005), not shown at every start. Its `at`
// (when that restart was asked) keeps two equal results of two restarts apart. A failed build stays in
// main's state until the next build in the same way: "Update failed" is remembered there by the
// build's version (worfy-polish ticket 48), one toast per failed build.
import { createStore } from 'zustand/vanilla'
import type { HarnessStatus } from '../../shared/ipc/harness'
import { failureReason } from '../../shared/ipc/channels'
import type { UpdateSnapshot } from '../../shared/ipc/update'
import { autoUpdateOf, type AppSettings } from '../../shared/settings/app-settings'
import { invoke, subscribe } from '../ipc'
import { openSettings } from '../settings/settings-window'
import { dismissToast, isToastShown, showToast } from '../toast/toasts'
import { ERROR_KEY, followUpdate, installUpdate, RESTART_LABEL, restartTelling, tellInstallRefusal, updateVersionLabel, useUpdateStore, WAITING_TEXT } from './store'

export const AVAILABLE_KEY = 'update-available'
export const READY_KEY = 'update-ready'
export const FAILED_KEY = 'update-failed'
export const HARNESS_KEY = 'harness-outdated'
export const RESTART_RESULT_KEY = 'update-restart-result'
export const HARNESS_AFTER_UPDATE_KEY = 'update-harness-failed'
export const WAITING_KEY = 'update-restart-waiting'
export const WAVE_BOUNDARY_KEY = 'update-wave-boundary-expired'
export const RESTART_REFUSED_KEY = 'update-restart-refused'

/** The `lastRestart` already told, in localStorage. */
export const RESTART_SHOWN_ITEM = 'worfy.update.lastRestartShown'
/** The version of the failed build last told, in localStorage (worfy-polish ticket 48). */
export const FAILED_SHOWN_ITEM = 'worfy.update.failedShown'
/** When the restart last told as given up was refused, in localStorage (worfy-polish ticket 335). */
export const REFUSED_SHOWN_ITEM = 'worfy.update.refusedShown'

/** The calls the toasts make; installUpdateToasts gives the app's, a test its fakes. */
export interface UpdateToastActions {
  invoke: typeof invoke
  /** "Open Health": Settings → Health. */
  openHealth: () => void
  /** Where the told `lastRestart` is kept; undefined — nowhere, it is told once per window load. */
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined
}

export interface UpdateToasts {
  /** A snapshot of main's Update state. */
  update: (snapshot: UpdateSnapshot) => void
  /** The Harness status. */
  harness: (status: HarnessStatus) => void
  /** "Update automatically" of the app settings. */
  autoUpdate: (on: boolean) => void
}

type LastRestart = NonNullable<UpdateSnapshot['lastRestart']>

/**
 * The end of the last restart once this window has told it or had nothing to tell; undefined before that. The toast «Fixed: …»
 * waits for it, to stand under that of the Update (fixed-toast.ts).
 */
export const restartTold = createStore<{ last: LastRestart | null | undefined }>(() => ({ last: undefined }))

/** The text of the end of the last restart; `label` numbers a version where its build number is known (ticket 14). */
function restartText(last: LastRestart, label: (version: string) => string): string {
  if (last.ok) {
    return last.action === 'rollback'
      ? `worfy is back to ${label(last.version)}. Automatic updates wait for the next commit on main.`
      : `worfy updated to ${label(last.version)}. The new Harness applies from the next Session.`
  }
  const what = last.action === 'rollback' ? 'rolled back' : 'updated'
  const to = last.version === '' ? '' : ` to ${label(last.version)}`
  return `worfy was not ${what}${to}${last.reason === undefined ? '' : `: ${last.reason}`}`
}

/** The Harness behind this copy's, as "<from> → <to>", or null. */
function harnessBehind(snapshot: UpdateSnapshot, status: HarnessStatus | undefined): { from: string; to: string } | null {
  if (status !== undefined && !status.canInstall) return null
  const state = status?.state
  if (state?.kind === 'outdated' && !state.sameVersion) return { from: state.from ?? 'unknown', to: state.to }
  return snapshot.harnessBehind
}

/** The toasts of Update over `actions`; feed it the snapshots, the Harness status and the setting. */
export function createUpdateToasts(actions: UpdateToastActions): UpdateToasts {
  let snapshot: UpdateSnapshot | undefined
  let status: HarnessStatus | undefined
  let autoUpdate: boolean | undefined
  // What was offered in this window load, by what it was about: offered again only for another.
  let readyFor: string | undefined
  let readyButton: 'now' | 'idle' | undefined
  let availableOffered = false
  let harnessFor: string | undefined
  let lastPhase: UpdateSnapshot['build']['phase'] | undefined
  let restartToldFor: string | undefined
  let harnessAfterTold = false
  let waveFor: string | undefined
  let refusedFor: string | undefined

  /** What `actions.storage` keeps under `item`; null when nothing, or when it cannot be read. */
  const stored = (item: string): string | null => {
    try {
      return actions.storage?.getItem(item) ?? null
    } catch (error) {
      console.error('update toasts: localStorage cannot be used', error)
      return null
    }
  }
  const store = (item: string, value: string): void => {
    try {
      actions.storage?.setItem(item, value)
    } catch (error) {
      console.error('update toasts: localStorage cannot be used', error)
    }
  }

  const fail = (reason: string): void => {
    showToast({ kind: 'error', key: ERROR_KEY, testId: ERROR_KEY, text: reason })
  }

  const restart = (when: 'now' | 'idle'): void => {
    void restartTelling(when, actions.invoke).then((answer) => {
      if (answer?.outcome === 'waiting') showToast({ kind: 'info', key: WAITING_KEY, testId: WAITING_KEY, text: WAITING_TEXT })
    })
  }

  const call = (channel: 'update.showLog' | 'harness.install'): void => {
    void actions.invoke(channel).then((result) => {
      if (!result.ok) fail(failureReason(channel, result.error))
    })
  }

  const later = { label: 'Later', run: () => undefined }

  /** "Update": "Starting update…" until main answers, and a refusal told with its reason (ticket 16). */
  const install = (): void => {
    void installUpdate(actions.invoke).then((reason) => {
      if (reason !== undefined) tellInstallRefusal(reason, useUpdateStore.getState().snapshot ?? snapshot ?? null, actions.invoke)
    })
  }

  function showReady(version: string, idle: boolean): void {
    readyButton = idle ? 'now' : 'idle'
    const button = (when: 'now' | 'idle') => ({ label: RESTART_LABEL[when], run: () => restart(when) })
    const actions = idle ? ([button('now'), later] as const) : ([button('idle'), button('now'), later] as const)
    showToast({ kind: 'action', key: READY_KEY, testId: READY_KEY, text: `worfy ${version} ready`, actions })
  }

  /** Draws "ready"; answers whether a build is ready, "Restart when idle" waiting or not. */
  function drawReady(state: UpdateSnapshot): boolean {
    const { build } = state
    if (build.phase !== 'ready' || state.restartWhenIdle) {
      dismissToast(READY_KEY)
      return build.phase === 'ready'
    }
    const about = build.sha ?? build.version ?? ''
    const version = build.version ?? state.available?.version ?? ''
    if (readyFor !== about) {
      readyFor = about
      showReady(updateVersionLabel(state, version), state.idle)
    } else if (isToastShown(READY_KEY) && readyButton !== (state.idle ? 'now' : 'idle')) showReady(updateVersionLabel(state, version), state.idle)
    return true
  }

  function drawAvailable(state: UpdateSnapshot, built: boolean): void {
    const { available } = state
    const wanted = available !== null && !available.quiet && autoUpdate === false && !built && state.build.phase !== 'building'
    if (!wanted) {
      dismissToast(AVAILABLE_KEY)
      return
    }
    // Once per window load (R12): "Later" holds for a newer commit too, until the next start.
    if (availableOffered) return
    availableOffered = true
    showToast({
      kind: 'action',
      key: AVAILABLE_KEY,
      testId: AVAILABLE_KEY,
      text: `New worfy ${updateVersionLabel(state, available.version)} available`,
      actions: [{ label: 'Update', run: install }, later],
    })
  }

  function drawFailed(state: UpdateSnapshot): void {
    const { phase } = state.build
    const before = lastPhase
    lastPhase = phase
    if (phase !== 'failed') {
      dismissToast(FAILED_KEY)
      return
    }
    if (before === 'failed') return
    // One toast per failed build (worfy-polish ticket 48), by its version: main keeps the failure in its
    // state until the next build, so the first snapshot of a window load after a restart may be the
    // failure told before it. A failure this window saw happen (after another phase) is always new.
    const failed = state.build.version ?? state.build.sha ?? ''
    if (before === undefined && stored(FAILED_SHOWN_ITEM) === failed) return
    store(FAILED_SHOWN_ITEM, failed)
    const missing = state.build.missing ?? []
    const { reason, log } = state.build
    const text = missing.length === 0 ? `Update failed${reason === undefined ? '' : `: ${reason}`}` : `Update failed: git, node and pnpm are needed, and ${missing.join(', ')} ${missing.length === 1 ? 'was' : 'were'} not found`
    if (reason !== undefined && log === undefined) showToast({ kind: 'error', key: FAILED_KEY, testId: FAILED_KEY, text })
    else showToast({ kind: 'action', key: FAILED_KEY, testId: FAILED_KEY, text, actions: [{ label: 'Show log', run: () => call('update.showLog') }] })
  }

  function drawHarness(state: UpdateSnapshot): void {
    const behind = harnessBehind(state, status)
    if (behind === null) {
      dismissToast(HARNESS_KEY)
      return
    }
    const about = `${behind.from} → ${behind.to}`
    if (harnessFor === about) return
    harnessFor = about
    showToast({
      kind: 'action',
      key: HARNESS_KEY,
      testId: HARNESS_KEY,
      text: `Harness out of date: ${about}`,
      actions: [{ label: 'Update', run: () => call('harness.install') }, later],
    })
  }

  function tellRestart(state: UpdateSnapshot): void {
    const last = state.lastRestart
    if (last === null) return
    const told = JSON.stringify(last)
    // Again for another end only: the result of a restart comes after the start when worfy was opened before the
    // restart had ended (worfy-polish ticket 531).
    if (restartToldFor === told) return
    restartToldFor = told
    if (stored(RESTART_SHOWN_ITEM) === told) return
    store(RESTART_SHOWN_ITEM, told)
    showToast({ kind: last.ok ? 'success' : 'error', key: RESTART_RESULT_KEY, testId: RESTART_RESULT_KEY, text: restartText(last, (version) => updateVersionLabel(state, version)) })
  }

  function tellHarnessAfterUpdate(state: UpdateSnapshot): void {
    if (state.harnessAfterUpdate !== 'failed') {
      dismissToast(HARNESS_AFTER_UPDATE_KEY)
      return
    }
    if (harnessAfterTold) return
    harnessAfterTold = true
    showToast({
      kind: 'action',
      key: HARNESS_AFTER_UPDATE_KEY,
      testId: HARNESS_AFTER_UPDATE_KEY,
      text: 'The Harness was not updated',
      actions: [{ label: 'Open Health', run: actions.openHealth }],
    })
  }

  /** The wait for a Wave boundary ran out (worfy-dev-speed ticket 07): told once per build in this window load. */
  function drawWaveBoundary(state: UpdateSnapshot): void {
    // `?? null`: the window takes `update.changed` as it is sent, not through the schema, and a snapshot without
    // the field must not throw here: the throw would stop the Update store's other listeners (the chip, Settings).
    const wave = state.waveBoundary ?? null
    const { build } = state
    if (wave === null || !wave.expired || wave.failed === true || build.phase !== 'ready' || build.sha !== wave.sha) {
      dismissToast(WAVE_BOUNDARY_KEY)
      return
    }
    if (waveFor === wave.sha) return
    waveFor = wave.sha
    showToast({
      kind: 'action',
      key: WAVE_BOUNDARY_KEY,
      testId: WAVE_BOUNDARY_KEY,
      text: `worfy ${updateVersionLabel(state, wave.version)} did not restart: the Wave did not end within 3 h`,
      actions: [{ label: RESTART_LABEL.now, run: () => restart('now') }, later],
    })
  }

  /** A restart worfy gave up by itself: told once, until another is asked for (worfy-polish ticket 335). */
  function drawRestartRefused(state: UpdateSnapshot): void {
    const refused = state.restartRefused
    if (refused === undefined) {
      dismissToast(RESTART_REFUSED_KEY)
      return
    }
    // Main keeps it for its whole run, and a window may load again in it.
    if (refusedFor === refused.at || stored(REFUSED_SHOWN_ITEM) === refused.at) return
    refusedFor = refused.at
    store(REFUSED_SHOWN_ITEM, refused.at)
    showToast({ kind: 'error', key: RESTART_REFUSED_KEY, testId: RESTART_REFUSED_KEY, text: `worfy did not restart: ${refused.reason}` })
  }

  function draw(): void {
    // The available toast waits for the setting: R11 decides it.
    if (snapshot === undefined || autoUpdate === undefined) return
    if (snapshot.enabled) tellRestart(snapshot)
    restartTold.setState({ last: snapshot.lastRestart })
    if (!snapshot.enabled) return
    tellHarnessAfterUpdate(snapshot)
    const built = drawReady(snapshot)
    drawAvailable(snapshot, built)
    drawFailed(snapshot)
    drawHarness(snapshot)
    drawWaveBoundary(snapshot)
    drawRestartRefused(snapshot)
  }

  return {
    update: (next) => {
      snapshot = next
      draw()
    },
    harness: (next) => {
      status = next
      draw()
    },
    autoUpdate: (on) => {
      if (autoUpdate === on) return
      autoUpdate = on
      draw()
    },
  }
}

let installed = false

/**
 * Follows main's Update state, the Harness status and "Update automatically" for this window and
 * draws their toasts; once per window load (main.tsx, with the other toasts of the start).
 */
export function installUpdateToasts(): void {
  if (installed) return
  installed = true
  let storage: UpdateToastActions['storage']
  try {
    storage = globalThis.localStorage
  } catch {
    storage = undefined
  }
  const toasts = createUpdateToasts({ invoke, openHealth: () => openSettings('HealthSection'), storage })
  const follow = (what: string, start: () => void): void => {
    try {
      start()
    } catch (error) {
      console.error(`update toasts: cannot follow ${what}`, error)
    }
  }
  // An answer and an event can come in either order: the newer settings, and the event's status, win.
  let revision = -1
  const takeSettings = (settings: AppSettings): void => {
    if (settings.revision < revision) return
    revision = settings.revision
    toasts.autoUpdate(autoUpdateOf(settings))
  }
  follow('appSettings.changed', () => subscribe('appSettings.changed', takeSettings))
  void invoke('appSettings.get').then((result) => {
    if (result.ok) takeSettings(result.value)
    // Unread, the setting counts as its default, on: only "ready" comes, never a wrong "available".
    else {
      console.error('appSettings.get failed:', result.error)
      if (revision === -1) toasts.autoUpdate(true)
    }
  })
  let harnessHeard = false
  follow('harness.changed', () =>
    subscribe('harness.changed', (status) => {
      harnessHeard = true
      toasts.harness(status)
    }),
  )
  void invoke('harness.state').then((result) => {
    if (!result.ok) console.error('harness.state failed:', result.error)
    else if (!harnessHeard) toasts.harness(result.value)
  })
  useUpdateStore.subscribe((state) => {
    if (state.snapshot !== null) toasts.update(state.snapshot)
  })
  const now = useUpdateStore.getState().snapshot
  if (now !== null) toasts.update(now)
  followUpdate()
}
