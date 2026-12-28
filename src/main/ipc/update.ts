// Handlers of the `update` domain (src/shared/ipc/update.ts, worfy-update tickets 01, 03 and 04) and
// the schedule of the Update checks, which src/main/index.ts starts and stops on `will-quit`; the stop
// ends a build that runs too.
//
// Update is on only in the packaged Stable copy, or with WORFY_UPDATE=1 (spec R1,
// src/main/update/stable-copy.ts). Off, the snapshot says `enabled: false`, no check or build runs
// and the state file is neither read nor written.
//
// After each check "Update automatically" may start a build (src/main/update/auto.ts), once main has
// been quiet for a while (worfy-polish ticket 156); the build itself is src/main/update/build.ts.
//
// "Restart now", "Restart when idle" and the roll back (ticket 04) are src/main/update/restart.ts;
// whether nothing works is src/main/update/idle.ts, followed while Update is on and kept in the
// state's `idle`. At the start the result of the restart that ended the last run is read. A restart
// that began is sent to the windows as `restarting` before worfy quits (ticket 16).
//
// "Install updates at a Wave boundary" (worfy-dev-speed ticket 07) is src/main/update/wave-boundary.ts: looked at
// after each change of the state and of the app settings, while Update is on.
//
// "What's new" (ticket 10) is src/main/update/whats-new.ts: one comparison of the running commit
// with the new version, kept for the run.
import { existsSync } from 'node:fs'
import { app, BrowserWindow, dialog, shell } from 'electron'
import type { AgentEvent } from '../../shared/agent/events'
import {
  updateChanged,
  updateCheck,
  updateInstall,
  updateRestart,
  updateRollback,
  updateShowLog,
  updateStateChannel,
  updateWhatsNew,
  type RestartAnswer,
  type UpdateRunning,
  type UpdateSnapshot,
  type WhatsNew,
} from '../../shared/ipc/update'
import { autoUpdateOf, installAtWaveBoundaryOf } from '../../shared/settings/app-settings'
import { agentEnv, recaptureAgentEnv } from '../agent/env'
import { toEveryWindow } from '../broadcast'
import { appBuildNumber } from '../build-number'
import { bundledHarnessVersion } from '../harness/bundled'
import { appQuitGrace } from '../quit-grace'
import { appSettingsStore } from '../settings/store'
import { autoBuildFor, installTarget, quietWaitMs, UPDATE_QUIET_MS, updateQuietMs } from '../update/auto'
import { UpdateBuilder, updateBuildOverride, updateRepo, type UpdateBuilds } from '../update/build'
import { checkForUpdate, UpdateChecks } from '../update/check'
import { updateGitHub, type UpdateGitHub } from '../update/github'
import { autopilotRuns, IdleWatch, type IdleRun, type IdleSession } from '../update/idle'
import { keepLimitsWaits } from '../update/limits-waits'
import { Restarts } from '../update/restart'
import { epicInWork, WaveBoundary, type WaveBoundaryProject } from '../update/wave-boundary'
import { readStableMetadata, runningOf, runsFromStableCopy, stableCopyPath, updateEnabled } from '../update/stable-copy'
import { changeUpdateState, emptyUpdateState, readUpdateState, updateDir, updateStateFile } from '../update/state'
import { WhatsNewReader, whatsNewTarget } from '../update/whats-new'
import { defineHandler, emit, type HandlerModule } from './index'

export interface UpdateServiceOptions {
  enabled: boolean
  /** The commit and the build version of the copy that runs, and its build number when it has one (ticket 14). */
  running: () => UpdateRunning
  client: UpdateGitHub
  /** The state file; asked for at each use. */
  stateFile: () => string
  /** Sends the snapshot to every window. */
  broadcast: (snapshot: UpdateSnapshot) => void
  /** Builds an Update in worfy's own clone; without one (tests of the check) nothing is built. */
  builder?: UpdateBuilds
  /** Whether "Update automatically" is on; asked for after each check. Without it, off. */
  autoUpdate?: () => boolean
  /** Opens a file with the program of the system; answers an error message, or '' (shell.openPath). */
  openPath?: (path: string) => Promise<string>
  /** Follows whether nothing works (ticket 04); without it, `idle` is left as the file has it. */
  idle?: IdleWatch
  /** "Restart now", "Restart when idle" and the roll back (ticket 04); without them a restart is refused. */
  restarts?: Restarts
  /** "Install updates at a Wave boundary" (worfy-dev-speed ticket 07); without it, none. */
  waveBoundary?: WaveBoundary
  /**
   * How long main must have been quiet before "Update automatically" builds its head (UPDATE_QUIET_MS
   * without it; worfy-polish ticket 156).
   */
  quietMs?: number
  now?: () => Date
}

const OFF_REASON = 'Update is off in this copy of worfy'
const OFF: RestartAnswer = { outcome: 'refused', reason: OFF_REASON }

export class UpdateService {
  readonly checks: UpdateChecks
  private readonly whatsNewReader: WhatsNewReader
  /** A restart began (ticket 16): kept for the rest of this run, which ends with it. */
  private restarting = false
  /** The check of its own that ends a wait for a quiet main (worfy-polish ticket 156); one at most. */
  private quietCheck: ReturnType<typeof setTimeout> | undefined
  /** The last answer of the idle watch: on a full disk, which holds a restart, the state file keeps an older one. */
  private idleSeen: boolean | undefined
  /** The schedule was stopped (worfy quits): no wait begins after that. */
  private stopped = false

  constructor(private readonly options: UpdateServiceOptions) {
    this.whatsNewReader = new WhatsNewReader(options.client)
    this.checks = new UpdateChecks(
      (manual) => this.run(manual),
      () => this.options.broadcast(this.snapshot()),
    )
  }

  snapshot(): UpdateSnapshot {
    if (!this.options.enabled) return { ...emptyUpdateState(), enabled: false, checking: false, restartWhenIdle: false, restarting: false }
    const { version, number } = this.options.running()
    return {
      ...readUpdateState(this.options.stateFile()),
      ...(this.idleSeen === undefined ? {} : { idle: this.idleSeen }),
      enabled: true,
      checking: this.checks.checking,
      restartWhenIdle: this.options.restarts?.pending ?? false,
      restarting: this.restarting,
      ...(this.options.restarts?.refused === undefined ? {} : { restartRefused: this.options.restarts.refused }),
      ...(number === undefined || version === '' ? {} : { current: { version, number } }),
    }
  }

  /** "Restart now", "Restart when idle" or the cancel of that wish. */
  async restart(when: 'now' | 'idle' | 'cancel'): Promise<RestartAnswer> {
    const { restarts, waveBoundary } = this.options
    if (!this.options.enabled || restarts === undefined) return OFF
    // The owner's press: a wish of "Restart when idle" is not the Wave boundary's any more (worfy-dev-speed ticket 07).
    waveBoundary?.ownerAsked(when)
    const answer = await restarts.restart(when)
    if (when === 'now' && answer.outcome === 'refused') waveBoundary?.pressRefused(answer)
    // Cancel of the question about a Canvas that is not saved: the wait at a Wave boundary goes on, and asks nobody.
    if (when === 'now' && answer.outcome === 'cancelled') waveBoundary?.pressRefused({ outcome: 'refused', reason: '"Restart now" was cancelled', temporary: true })
    return answer
  }

  /** The roll back to the previous copy, once `confirm` said yes. */
  rollback(confirm: (version: string) => Promise<boolean>): Promise<RestartAnswer> {
    const { restarts } = this.options
    if (!this.options.enabled || restarts === undefined) return Promise.resolve(OFF)
    return restarts.rollback(confirm)
  }

  /**
   * The restart helper started and worfy quits for it (the `quit` of Restarts, for "Restart now",
   * "Restart when idle" once quiet, and the roll back): the windows hear `restarting` first, so the
   * chip says "Restarting…" until the window closes (ticket 16). No build begins any more: it would clean the `dist` the
   * helper takes the new copy from once worfy is gone (worfy-polish ticket 336).
   */
  restartBegan(quit: () => void): void {
    this.restarting = true
    this.options.builder?.stop()
    this.options.broadcast(this.snapshot())
    quit()
  }

  /** worfy quits (before-quit): "Restart when idle" no longer waits, and no restart starts. */
  quitting(): void {
    this.options.waveBoundary?.stop()
    this.options.restarts?.quitting()
  }

  /**
   * Looks again whether a ready build waits for a Wave boundary (worfy-dev-speed ticket 07); off, nothing. Nor before the
   * last restart has ended: its result decides, and is followed by this look (worfy-polish ticket 531).
   */
  checkWaveBoundary(): void {
    if (this.options.enabled && this.options.restarts?.finishing !== true) void this.options.waveBoundary?.check()
  }

  /** Checks now ("Check now") and answers the snapshot after it; off, only the snapshot. */
  async check(): Promise<UpdateSnapshot> {
    if (this.options.enabled) await this.checks.now(true)
    return this.snapshot()
  }

  /**
   * Builds the Available update ("Update worfy"); answers the snapshot with the build begun, or with
   * the Update built already. Off, only the snapshot. Refuses with the reason, which the window shows
   * (ticket 16), when there is no Available update, the same one builds already, or the build cannot begin and another
   * one stays ready.
   */
  install(): UpdateSnapshot {
    const { builder } = this.options
    if (!this.options.enabled || builder === undefined) return this.snapshot()
    const state = readUpdateState(this.options.stateFile())
    const target = installTarget(state)
    if (target !== null) builder.install(target)
    else if (state.available === null) throw new Error('there is no new version to build')
    else if (state.build.phase === 'building') throw new Error('this update is being built already')
    return this.snapshot()
  }

  /**
   * "What's new": the PRs between the copy that runs and the new version (whatsNewTarget: the build
   * that runs or is ready, else the Update "Update worfy" builds). Fails with the reason.
   */
  async whatsNew(): Promise<WhatsNew> {
    if (!this.options.enabled) throw new Error(OFF_REASON)
    const target = whatsNewTarget(readUpdateState(this.options.stateFile()))
    if (target === null) throw new Error('there is no Available update to compare with')
    return this.whatsNewReader.read(this.options.running().commit, target.sha, target.version)
  }

  /** Opens build.log of the last build with the program of the system. */
  async showLog(): Promise<void> {
    const log = this.options.builder?.logFile
    if (!this.options.enabled || log === undefined || !existsSync(log)) throw new Error('there is no build log yet: no Update was built')
    const failure = await (this.options.openPath ?? shell.openPath)(log)
    if (failure) throw new Error(failure)
  }

  /**
   * The schedule, when Update is on; the function returned stops it and the build that runs. A build
   * the state file says runs, left by a worfy that quit during it, is idle again first.
   */
  start(): () => void {
    if (!this.options.enabled) return () => undefined
    const { builder, idle, restarts } = this.options
    builder?.recover()
    try {
      restarts?.settle()
    } catch (error) {
      console.error('[update] the result of the last restart could not be read', error)
    }
    const stopIdle = idle === undefined ? () => undefined : this.followIdle(idle)
    this.checkWaveBoundary()
    const stopChecks = this.checks.start()
    return () => {
      this.stopped = true
      clearTimeout(this.quietCheck)
      stopChecks()
      stopIdle()
      builder?.stop()
    }
  }

  /** Keeps the state's `idle` as the watch sees it; answers the stop. */
  private followIdle(idle: IdleWatch): () => void {
    const write = (value: boolean): void => {
      this.idleSeen = value
      try {
        if (readUpdateState(this.options.stateFile()).idle !== value) changeUpdateState((state) => ({ ...state, idle: value }), this.options.stateFile())
      } catch (error) {
        console.error('[update] whether anything works could not be written', error)
      }
      this.options.broadcast(this.snapshot())
    }
    const stopWatch = idle.start()
    const unsubscribe = idle.subscribe(write)
    write(idle.idle)
    return () => {
      unsubscribe()
      stopWatch()
    }
  }

  /**
   * After a check: the build "Update automatically" asks for, if any, once main has been quiet
   * (worfy-polish ticket 156). A head committed less than `quietMs` ago is not built now: one check
   * of its own comes when the commit is that old, and builds the head it finds then, or waits again
   * for a newer one. Each check replaces the wait of the one before.
   */
  private autoBuild(): void {
    const { builder, autoUpdate } = this.options
    if (builder === undefined || autoUpdate === undefined) return
    clearTimeout(this.quietCheck)
    this.quietCheck = undefined
    const target = autoBuildFor(readUpdateState(this.options.stateFile()), autoUpdate())
    if (target === null) return
    const quietMs = this.options.quietMs ?? UPDATE_QUIET_MS
    const wait = quietWaitMs(target, this.options.now?.() ?? new Date(), quietMs)
    if (wait === 0) {
      builder.install(target)
      return
    }
    if (this.stopped) return
    console.info(`[update] main moved less than ${quietMs / 60_000} min ago: ${target.version} is built in ${Math.ceil(wait / 1000)} s, unless main moves again`)
    this.quietCheck = setTimeout(() => {
      this.quietCheck = undefined
      void this.checks.now()
    }, wait)
  }

  private async run(manual: boolean): Promise<void> {
    const file = this.options.stateFile()
    const running = this.options.running()
    let rolledBackFrom: string | null = null
    try {
      rolledBackFrom = readUpdateState(file).rolledBackFrom
    } catch (error) {
      // A state file that cannot be read at all (no permission, a folder in its place): the check
      // still runs, and its result is logged when it cannot be written either.
      console.error(`[update] ${file} could not be read`, error)
    }
    const outcome = await checkForUpdate({
      client: this.options.client,
      running: running.commit,
      ...(running.number === undefined ? {} : { runningNumber: running.number }),
      rolledBackFrom,
      manual,
      ...(this.options.now === undefined ? {} : { now: this.options.now }),
    })
    // Spec R15: one line in the log of main, nothing on the screen.
    if (outcome.lastCheck.result === 'skipped') console.warn(`[update] the check was skipped: ${outcome.lastCheck.reason ?? 'no reason given'}`)
    try {
      changeUpdateState(
        (state) => ({ ...state, running, lastCheck: outcome.lastCheck, ...(outcome.available === undefined ? {} : { available: outcome.available }) }),
        file,
      )
    } catch (error) {
      throw new Error(`the check ended (${JSON.stringify(outcome)}), but ${file} could not be written`, { cause: error })
    }
    this.autoBuild()
  }
}

/**
 * The copy that runs: the commit of the file next to the Stable copy when this run is that copy (or
 * names one for a test), else the build version's; and the build number of this build (ticket 14).
 */
export function appRunning(): UpdateRunning {
  const version = bundledHarnessVersion() ?? app.getVersion()
  const copy = stableCopyPath()
  const named = runsFromStableCopy({ packaged: app.isPackaged, execPath: process.execPath, env: process.env }) || Boolean(process.env.WORFY_UPDATE_STABLE)
  const number = appBuildNumber()
  return { ...runningOf(named ? readStableMetadata(process.platform, copy) : undefined, version), ...(number === undefined ? {} : { number }) }
}

/** The live Sessions as the rule of spec R6 reads them. */
export function sessionsOf(registry: SessionRegistryView): IdleSession[] {
  return registry.list().map((info) => {
    let backgroundTasks = 0
    let openRequests = 0
    let messageGoes = false
    try {
      const session = registry.get(info.sessionId)
      backgroundTasks = session.backgroundTasks().length
      openRequests = session.openRequests().length
      messageGoes = session.queuedMarks().some((message) => !message.held)
    } catch {
      // Closed since the list was taken.
    }
    return { state: info.state, backgroundTasks, openRequests, messageGoes }
  })
}

type SessionRegistryView = Pick<import('../agent/session/registry').SessionRegistry, 'list' | 'get' | 'observe'>

/** Autopilot before its module is loaded: taken as a run at work. */
const NOT_LOADED: IdleRun = { status: 'running', stopping: false }

/**
 * The watch over the app's Sessions and Autopilot. Their modules are loaded when the watch starts,
 * not with this one (the tests of the check load this module alone); until then Autopilot counts as
 * running, so nothing reads as quiet too early. The look every 2 s takes them in once loaded.
 */
function appIdleWatch(): IdleWatch {
  let registry: SessionRegistryView | undefined
  let runs: (() => IdleRun[]) | undefined
  let canvases: typeof import('../layout/unsaved') | undefined
  const loaded = Promise.all([import('../agent/app-registry'), import('./autopilot'), import('../projects/store'), import('../layout/unsaved')]).then(([sessions, autopilot, projects, unsaved]) => {
    registry = sessions.sharedRegistry()
    canvases = unsaved
    runs = () =>
      autopilotRuns(
        autopilot.sharedAutopilot(),
        projects.projectStore().list().map((project) => project.id),
      )
  })
  loaded.catch((error: unknown) => console.error('[update] the Sessions and Autopilot could not be followed', error))
  return new IdleWatch({
    sources: {
      sessions: () => (registry === undefined ? [] : sessionsOf(registry)),
      autopilot: () => runs?.() ?? [NOT_LOADED],
      unsaved: () => canvases?.unsavedCanvases() ?? [],
      saveCanvases: () => void canvases?.saveCanvases(),
      asking: () => appQuitGrace()?.asking === true,
    },
    observe: (listener: (sessionId: string, event: AgentEvent) => void) => {
      let stopped = false
      let unobserve: (() => void) | undefined
      void loaded.then(() => {
        if (!stopped && registry !== undefined) unobserve = registry.observe(listener)
      })
      return () => {
        stopped = true
        unobserve?.()
      }
    },
  })
}

/** Sends `text`, the word of the Update `version`, to the Project's Orchestrator (WaveBoundaryOptions.send). */
export async function tellOrchestrator(projectId: string, text: string, version: string): Promise<void> {
  const session = (await import('../agent/app-orchestrators')).sharedOrchestrators().liveSession(projectId)
  if (session === null) throw new Error('its Orchestrator is not open')
  session.send(text, [], { own: true, update: version })
}

/**
 * The wait for a Wave boundary over the app's parts (worfy-dev-speed ticket 07): the Projects whose open Orchestrator
 * no Autopilot run holds and whose workflow has an Epic in work, and their Orchestrator Sessions. The modules are
 * loaded when it first looks, as appIdleWatch does.
 */
function appWaveBoundary(restarts: Restarts, idle: IdleWatch): WaveBoundary {
  const orchestrators = async () => (await import('../agent/app-orchestrators')).sharedOrchestrators()
  return new WaveBoundary({
    stateFile: () => updateStateFile(),
    enabled: () => installAtWaveBoundaryOf(appSettingsStore().get()),
    projects: async () => {
      const [{ projectStore }, { readWorkflow }, { harnessScriptEnv }, { claudeHome }, { sharedAutopilot }] = await Promise.all([
        import('../projects/store'),
        import('../workflow/reader'),
        import('../harness/script-env'),
        import('../storage/paths'),
        import('./autopilot'),
      ])
      const open = await orchestrators()
      const found: WaveBoundaryProject[] = []
      for (const project of projectStore().list()) {
        // A Run's Orchestrator goes through the restart the Run's way (ADR-0108): not told.
        if (open.liveSession(project.id) === null || open.isUnattended(project.id) || sharedAutopilot().running(project.id)) continue
        try {
          const epic = epicInWork((await readWorkflow({ root: project.path, claudeHome: claudeHome(), env: harnessScriptEnv })).model)
          if (epic !== null) found.push({ projectId: project.id, epic })
        } catch (error) {
          console.warn(`[update] the Epic in work of ${project.id} could not be read`, error)
        }
      }
      return found
    },
    send: tellOrchestrator,
    // Restarts itself, not UpdateService.restart: that one is the owner's press.
    restart: (when) => restarts.restart(when, 'worfy'),
    pending: () => restarts.pending,
    quiet: () => idle.recheck(),
    refusal: () => restarts.intent.refusal,
    held: () => idle.held(),
    tell: (reason) => restarts.tellRefused(reason),
    goOn: (projectIds) =>
      void import('../agent/app-orchestrators').then(
        ({ wavesGoOn }) => wavesGoOn(projectIds),
        (error: unknown) => console.error('[update] the Orchestrators told of the Update do not go on', error),
      ),
    leaving: () => restarts.leaving,
    onChange: () => broadcast(appUpdate().snapshot()),
  })
}

let shared: UpdateService | undefined

/** The app's service, made on first use: after src/main/index.ts has set the build kind of the data folder. */
export function appUpdate(): UpdateService {
  if (shared === undefined) {
    let running: UpdateRunning | undefined
    const idle = appIdleWatch()
    // Only WORFY_UPDATE_API is passed: the client never sees GH_TOKEN or GITHUB_TOKEN.
    const client = updateGitHub({ env: { WORFY_UPDATE_API: process.env.WORFY_UPDATE_API } })
    const restarts = new Restarts({
      dir: updateDir(),
      stateFile: () => updateStateFile(),
      target: () => stableCopyPath(),
      pid: process.pid,
      // The login shell's environment, as the build had it: the system's node is found on its PATH.
      env: async () => (await agentEnv()).env,
      running: () => (running ??= appRunning()),
      idle,
      client,
      // Through the quit's coordinator, as an Update (worfy-continuity ticket 04): the Runs are suspended with
      // `update`, after the grace for the external calls; the restart helper waits for worfy's exit meanwhile.
      quit: () => appUpdate().restartBegan(() => quitForUpdate()),
      mayLose: (action) => appQuitGrace()?.mayLeave(action) ?? Promise.resolve(true),
      onChange: () => broadcast(appUpdate().snapshot()),
      onDiscard: () => appUpdate().checkWaveBoundary(),
      onLateResult: () => tell(appUpdate().snapshot()),
    })
    const waveBoundary = appWaveBoundary(restarts, idle)
    /** The snapshot to the windows, then the look of the wait for a Wave boundary: a build may have become ready. */
    const tell = (snapshot: UpdateSnapshot): void => {
      broadcast(snapshot)
      appUpdate().checkWaveBoundary()
    }
    shared = new UpdateService({
      enabled: updateEnabled({ packaged: app.isPackaged, execPath: process.execPath, env: process.env }),
      running: () => (running ??= appRunning()),
      client,
      stateFile: () => updateStateFile(),
      broadcast: tell,
      // The configured repository and build only: never a value of GitHub's answer.
      builder: new UpdateBuilder({
        dir: updateDir(),
        repo: updateRepo(process.env),
        build: updateBuildOverride(process.env),
        // The login shell's environment, captured anew for each build: a packaged app started from
        // the Dock has only the system PATH, and a pnpm installed since the last build is found
        // (spec item 8: install the tool, then "Check now" and "Update worfy").
        env: () => recaptureAgentEnv(),
        stateFile: () => updateStateFile(),
        onChange: () => tell(appUpdate().snapshot()),
      }),
      autoUpdate: () => autoUpdateOf(appSettingsStore().get()),
      quietMs: updateQuietMs(process.env),
      openPath: (path) => shell.openPath(path),
      idle,
      waveBoundary,
      restarts,
    })
  }
  return shared
}

/**
 * Quits for the restart helper through the quit's coordinator, with the cause `update`; app.quit() without one (tests).
 * The waits for the Limits are kept first: the quit ends them, and the start after goes on with them (worfy-polish ticket 447).
 */
export function quitForUpdate(): void {
  keepLimitsWaits(updateStateFile())
  const grace = appQuitGrace()
  if (grace === null) app.quit()
  else void grace.leave('update')
}

/** Sends the snapshot to every window. */
function broadcast(snapshot: UpdateSnapshot): void {
  toEveryWindow((client) => emit(client, updateChanged, snapshot))
}

/** Starts the checks (10 s after the start, then every hour) when Update is on; the function returned stops them. */
export function startUpdateChecks(): () => void {
  const service = appUpdate()
  // Kept for the whole run: the stop comes on will-quit, after before-quit.
  app.on('before-quit', () => {
    // The quit asks about a Canvas that is not saved, and Cancel keeps worfy open: agreed to, the quit comes here again.
    if (appQuitGrace()?.asking !== true) service.quitting()
  })
  // The switch "Install updates at a Wave boundary" turned on or off.
  appSettingsStore().on('changed', () => service.checkWaveBoundary())
  return service.start()
}

/** The native dialog of the roll back (spec, "Texts"), on the window that asked; button 0 rolls back. */
async function confirmRollback(owner: BrowserWindow | null, version: string): Promise<boolean> {
  const options = {
    type: 'question' as const,
    buttons: ['Roll back', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    title: 'worfy',
    message: `Roll back to worfy ${version}?`,
    detail: 'worfy quits, puts the previous copy back and starts it. Its Harness is installed too, unless the one installed is newer.',
    noLink: true,
  }
  const { response } = owner ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options)
  return response === 0
}

export function updateHandlers(service: () => UpdateService = appUpdate): HandlerModule {
  return [
    defineHandler(updateStateChannel, () => service().snapshot()),
    defineHandler(updateCheck, () => service().check()),
    defineHandler(updateInstall, () => service().install()),
    defineHandler(updateShowLog, () => service().showLog()),
    defineHandler(updateWhatsNew, () => service().whatsNew()),
    defineHandler(updateRestart, ({ when }) => service().restart(when)),
    defineHandler(updateRollback, (_input, { event }) => service().rollback((version) => confirmRollback(BrowserWindow.fromWebContents(event.sender), version))),
  ]
}

export default updateHandlers()
