// "Install updates at a Wave boundary" (worfy-dev-speed ticket 07; ADR-0108, Amendment 2026-11-29): an Update built
// while an Orchestrator runs its Waves one after another is installed after the Wave in work, without a press.
//
// 1. The setting (`installAtWaveBoundary` of app-settings.json, off by default) is the owner's consent to the restart.
// 2. Once a build is `ready` and the setting is on, the Orchestrator of each Project with an Epic in work gets one
//    message, waveBoundaryText: finish this Wave, start no new one. Once per Update: the state's `waveBoundary` names
//    the build it was sent for and the Projects told, with their Epics. An Orchestrator a Run holds (Autopilot) gets
//    none: the Run keeps its own way through a restart (ADR-0108), which this ticket does not change.
// 3. Then the wish of "Restart when idle" (restart.ts): the restart comes once nothing works (idle.ts), so a Wave in
//    work holds it. WAVE_BOUNDARY_LIMIT_MS after the message the wish is dropped and `expired` tells the owner (the
//    toast of src/renderer/update/toasts.ts); nothing restarts by itself after that. When the Wave did end and the
//    restart was refused (no network), the end says that reason instead (worfy-polish ticket 335). A refused "Restart
//    now" takes the wish with it, so the wait asks for it again; the owner's cancel is not overruled.
// 4. The restart record (restart.json) of any install of that build while the wait runs ("Restart now" too) carries the
//    Projects told; the start
//    after continues their Orchestrators with "worfy updated to <version>; continue <epic>" and the Epic's
//    wave-brief (src/main/agent/continuity.ts, waveRestart below), even an Orchestrator that was idle. An install that did
//    not take effect leaves them standing as well: they get the same with "worfy was not updated to <version>"
//    (worfy-polish ticket 447). A message that still waited in the queue when worfy went down tells of a restart that is
//    over: the start after drops it (boundaryMessageOver).
// 5. The restart does not come either when a newer commit is built in the place of the build told and that build fails,
//    when the build told is set aside (Restarts, `discarded`), and when the setting is turned off. The Projects told go
//    over to the continuations of their Waves (`waveHeld`) with «worfy was not updated», and go on at once (goOn), or at
//    the next start when worfy goes down first (worfy-polish ticket 447). A message older than the
//    limit of the wait (WAVE_BOUNDARY_LIMIT_MS) starts nothing, at the next start neither (`until`): worfy may have been closed for days since. A next Update that is ready before
//    such a Wave went on, its Project paused, takes the Project into its own wait.
//
// A worfy that starts again before the restart (a crash, a quit) with the same build ready goes on waiting for the
// rest of the limit, without a second message; one whose install of that build failed (the helper started the old
// copy again) ends the wait instead (`failed`), so the helper does not run again at the first quiet. The setting turned
// off (the record of the wait goes too), the build going and the end of the limit drop only a wish the wait armed itself: a "Restart when idle" the owner
// pressed stays (ownerAsked).
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { waveBoundaryText, waveBoundaryVersion } from '../../shared/agent/continue-plan'
import type { HeldWave } from '../agent/continuity'
import type { RestartAnswer, UpdateState } from '../../shared/ipc/update'
import type { WorkflowModel } from '../../shared/workflow/types'
import { inWork } from '../../shared/workflow/waves'
import { readJsonFile } from '../storage/json-file'
import { restartFile, restartRecordSchema, sameCommit, type RestartRecord } from './restart'
import { changeUpdateState, readUpdateState } from './state'

/**
 * How long after the message the restart may wait for the quiet; then the owner is told, and nothing restarts. As long
 * the Orchestrators told go on when that restart does not come (letGo); past it the record only goes.
 */
export const WAVE_BOUNDARY_LIMIT_MS = 3 * 60 * 60_000

/** How long a continuation at a Wave boundary counts against the cap (CONTINUED_WINDOW_MS of live-sessions.ts). */
export const WAVE_CONTINUED_WINDOW_MS = 60 * 60_000

/** A Project whose Orchestrator was told to finish its Wave, and the Epic it runs. */
export interface WaveBoundaryProject {
  projectId: string
  epic: string
}

/**
 * The Epic in work of a Project's workflow model: the one with the most Tickets in work (inWork of waves.ts: claimed,
 * here or on their branch, and not merged with its done mark in the docs queue of `land`), the first of the model's
 * order on a tie; null when no Ticket is in work.
 */
export function epicInWork(model: Pick<WorkflowModel, 'tickets'>): string | null {
  const counts = new Map<string, number>()
  for (const ticket of model.tickets) if (inWork(ticket)) counts.set(ticket.epic, (counts.get(ticket.epic) ?? 0) + 1)
  let best: string | null = null
  for (const [epic, count] of counts) if (best === null || count > (counts.get(best) ?? 0)) best = epic
  return best
}

export interface WaveBoundaryOptions {
  stateFile: () => string
  /** Whether "Install updates at a Wave boundary" is on. */
  enabled: () => boolean
  /** The Projects with an Epic in work whose Orchestrator a person runs (no Run holds it), with that Epic. */
  projects: () => Promise<readonly WaveBoundaryProject[]>
  /** Sends `text`, the word of the Update `version`, to the Project's Orchestrator Session; a busy one queues it. */
  send: (projectId: string, text: string, version: string) => Promise<void>
  /** The wish of "Restart when idle", or its cancel (Restarts.restart); never the owner's press, which goes through ownerAsked. */
  restart: (when: 'idle' | 'cancel') => Promise<RestartAnswer>
  /** Whether a wish of "Restart when idle" waits already (Restarts.pending): one the owner pressed stays the owner's. */
  pending?: () => boolean
  /** Whether nothing works now (IdleSignal.recheck). */
  quiet?: () => boolean
  /** Why the last quiet did not restart worfy (RestartIntent.refusal); null when there was none, or work holds the restart since. */
  refusal?: () => string | null
  /** Why no quiet comes though nothing works (IdleWatch.held): a Canvas that is not saved; null otherwise. */
  held?: () => string | null
  /** Tells the owner that worfy does not restart by itself any more, and why, unless a reason is told already (Restarts.tellRefused). */
  tell?: (reason: string) => void
  /** The Waves of these Projects, kept in the state's `waveHeld`, go on now: no restart comes for them (wavesGoOn of app-orchestrators.ts). */
  goOn?: (projectIds: readonly string[]) => void
  /** Whether a restart has begun and worfy quits for it (Restarts.leaving): restart.json carries the Projects told by then. */
  leaving?: () => boolean
  /** Hears a change of the state's `waveBoundary` (the snapshot goes to the windows). */
  onChange?: () => void
  now?: () => Date
  /** Calls `run` once after `ms`; answers its cancel (setTimeout by default). */
  timer?: (run: () => void, ms: number) => () => void
  log?: (line: string) => void
}

const defaultTimer = (run: () => void, ms: number): (() => void) => {
  const handle = setTimeout(run, ms)
  return () => clearTimeout(handle)
}

/** The wait of one built Update for a Wave boundary; check() after each change of the Update state and of the setting. */
export class WaveBoundary {
  /** The build this run of worfy waits for, with the cancel of its limit. */
  private waiting: { sha: string; cancel: () => void } | null = null
  /**
   * The wish of "Restart when idle" is the wait's own: it armed it, and the owner has not pressed "Restart when idle"
   * or its cancel since. Only such a wish is dropped by the end of the wait, the switch turned off or the build going.
   */
  private ours = false
  /** The owner cancelled the wish of this wait: it is not asked for again. */
  private cancelled = false
  /** A refused "Restart now" dropped the wish: the next look asks for it again. */
  private again = false
  /** Why the owner's last press, "Restart now", was refused in a quiet for good: the wish that went with it is not asked for again. */
  private refused: string | null = null
  private checking: Promise<void> = Promise.resolve()
  private stopped = false

  constructor(private readonly options: WaveBoundaryOptions) {}

  /** Looks at the state and the setting: begins the wait for a newly ready build, goes on with one, or drops it. One look at a time. */
  check(): Promise<void> {
    const next = this.checking.then(() => this.look()).catch((error: unknown) => this.log(`the wait for a Wave boundary failed: ${messageOf(error)}`))
    this.checking = next
    return next
  }

  /** The owner pressed a restart button (UpdateService.restart): a wish of "Restart when idle" is the owner's from now on. */
  ownerAsked(when: 'now' | 'idle' | 'cancel'): void {
    this.refused = null
    if (when === 'now') return
    this.ours = false
    this.cancelled = when === 'cancel'
  }

  /**
   * "Restart now" was refused, and the wish went with that press. The Orchestrators told still wait for this restart: it
   * is asked for again, unless all is quiet and the refusal does not pass by itself. That one would only come twice.
   */
  pressRefused({ reason, temporary }: Extract<RestartAnswer, { outcome: 'refused' }>): void {
    if (temporary !== true && this.options.quiet?.() === true) {
      this.refused = reason
      return
    }
    this.again = true
    void this.check()
  }

  /** worfy quits: no wait goes on and no message is sent. */
  stop(): void {
    this.stopped = true
    this.waiting?.cancel()
    this.waiting = null
  }

  private async look(): Promise<void> {
    const { again } = this
    this.again = false
    // While worfy quits for a restart (the grace of the quit) the wait is as the restart found it: the start after decides.
    if (this.stopped || this.options.leaving?.() === true) return
    const state = readUpdateState(this.options.stateFile())
    const told = state.waveBoundary
    if (!this.options.enabled()) {
      this.drop()
      // The consent is gone, and the wait with it: the next one, whenever that is, takes over no Project from it.
      if (told !== null && !told.expired) this.letGo(told)
      return
    }
    const ready = readyBuild(state)
    if (ready === null) {
      // The build went (installed, set aside, replaced by a newer one): its wait ends with it.
      this.drop()
      if (told === null || told.expired) return
      const aside = asideSince(state, told)
      if (state.build.phase === 'failed') this.letGo(told)
      // The build may be the copy that runs by now, installed by hand.
      else if (aside !== null) this.letGo(told, sameCommit(aside.running, told.sha))
      return
    }
    if (failedInstall(state, ready.version)) {
      // The helper refused the swap and started this copy again: a new wish would run it again at the first quiet.
      this.drop()
      if (told !== null && sameCommit(told.sha, ready.sha) && !told.expired) {
        changeUpdateState((now) => (now.waveBoundary === null ? now : { ...now, waveBoundary: { ...now.waveBoundary, expired: true, failed: true } }), this.options.stateFile())
        this.log(`the install of ${ready.version} failed: the wait for a Wave boundary ends, worfy does not restart by itself`)
        this.options.onChange?.()
      }
      return
    }
    if (this.waiting !== null && sameCommit(this.waiting.sha, ready.sha)) {
      if (again) this.arm()
      return
    }
    this.drop()
    if (told !== null && sameCommit(told.sha, ready.sha)) {
      if (told.expired) return
      // Told before this start: the rest of the limit, no second message.
      this.wait(ready.sha, Date.parse(told.at) + WAVE_BOUNDARY_LIMIT_MS - this.now().getTime())
      return
    }
    await this.begin(ready)
  }

  /**
   * The record first, then the message to each Orchestrator with an Epic in work, each Project added once its message
   * went (a crash in between sends no second message), then the wish of "Restart when idle". The Projects told for the
   * Update before this one stay in the record when its wait was still alive, its limit not passed: their Waves may have
   * ended, and they stand still until the continuation after the restart, over a chain of Updates too. So do those an
   * Update let go whose Waves have not gone on yet: told now to wait for no restart, they would start one before it.
   */
  private async begin(ready: { sha: string; version: string }): Promise<void> {
    this.cancelled = false
    this.refused = null
    const at = this.now()
    const file = this.options.stateFile()
    const before = readUpdateState(file).waveBoundary
    const alive = before !== null && !before.expired && Date.parse(before.at) + WAVE_BOUNDARY_LIMIT_MS > at.getTime()
    changeUpdateState((state) => {
      const told = alive ? before.projects : []
      const waits = (each: HeldWave): boolean => each.failed === true && each.settled !== true
      const inTime = (each: HeldWave): boolean => each.until === undefined || each.until > at.getTime()
      const letGo = state.waveHeld.filter((each) => waits(each) && inTime(each) && !told.some(({ projectId }) => projectId === each.projectId)).map(({ projectId, epic }) => ({ projectId, epic }))
      return {
        ...state,
        waveBoundary: { sha: ready.sha, version: ready.version, at: at.toISOString(), projects: [...told, ...letGo], expired: false },
        waveHeld: state.waveHeld.filter((each) => !waits(each)),
      }
    }, file)
    for (const project of await this.options.projects()) {
      if (this.stopped) return
      try {
        await this.options.send(project.projectId, waveBoundaryText(ready.version), ready.version)
      } catch (error) {
        this.log(`the Orchestrator of ${project.projectId} was not told to finish its Wave: ${messageOf(error)}`)
        continue
      }
      changeUpdateState(
        (state) => (state.waveBoundary !== null && sameCommit(state.waveBoundary.sha, ready.sha) ? { ...state, waveBoundary: { ...state.waveBoundary, projects: [...state.waveBoundary.projects.filter((each) => each.projectId !== project.projectId), project] } } : state),
        file,
      )
    }
    this.options.onChange?.()
    this.wait(ready.sha, WAVE_BOUNDARY_LIMIT_MS)
  }

  /**
   * No restart comes for the build told: the Orchestrators go on with their Epics, when the message is younger than
   * the limit of the wait, and `until` keeps the end of it for a later start. The record goes in the same write that keeps
   * their Waves, so each is told once, over a crash too. A person who held the Wave before holds this one (`outrun`).
   * `installed`: that build runs already.
   */
  private letGo({ version, projects: told, at: since }: NonNullable<UpdateState['waveBoundary']>, installed = false): void {
    const at = this.now().getTime()
    const until = Date.parse(since) + WAVE_BOUNDARY_LIMIT_MS
    const projects = at < until ? told : []
    const ids = projects.map((project) => project.projectId)
    const byPerson = (state: UpdateState, projectId: string): Pick<HeldWave, 'settled' | 'outrun'> => (state.waveHeld.some((each) => each.projectId === projectId && each.outrun === true) ? { settled: true, outrun: true } : {})
    changeUpdateState(
      (state) => ({
        ...state,
        waveBoundary: null,
        waveHeld: [...state.waveHeld.filter((each) => !ids.includes(each.projectId)), ...projects.map((project) => ({ ...project, version, at, until, ...(installed ? {} : { failed: true as const }), ...byPerson(state, project.projectId) }))],
      }),
      this.options.stateFile(),
    )
    this.log(`no restart at a Wave boundary comes for ${version}: ${ids.length} of ${told.length} Orchestrator(s) told of it go on`)
    this.options.onChange?.()
    if (ids.length > 0) this.options.goOn?.(ids)
  }

  /** Keeps a wish of "Restart when idle" for `sha`, at most `ms`; then expire. One the owner pressed already is left the owner's. */
  private wait(sha: string, ms: number): void {
    if (ms <= 0) {
      this.expire(sha)
      return
    }
    const cancel = (this.options.timer ?? defaultTimer)(() => {
      if (this.waiting?.sha !== sha) return
      this.waiting = null
      this.expire(sha)
    }, ms)
    this.waiting = { sha, cancel }
    this.arm()
  }

  private arm(): void {
    if (this.cancelled || this.options.pending?.() === true) return
    this.ours = true
    void this.options.restart('idle').then(
      (answer) => {
        if (answer.outcome === 'refused') this.log(`"Restart when idle" for the Wave boundary was refused: ${answer.reason}`)
      },
      (error: unknown) => this.log(`"Restart when idle" for the Wave boundary failed: ${messageOf(error)}`),
    )
  }

  /**
   * The limit passed: the wait's own wish goes, and the owner is told (`expired`). A Wave that ended is not blamed
   * (`failed`): nothing works now, a Canvas that is not saved alone held the restart, or the last quiet met a refusal. The reason is told then, unless a "Restart when
   * idle" of the owner still waits: that one restarts, or tells its own end.
   */
  private expire(sha: string): void {
    const met = this.refused ?? this.options.refusal?.() ?? null
    const quiet = met === null && this.options.quiet?.() === true
    const refusal = met ?? (quiet ? null : (this.options.held?.() ?? null))
    const waveEnded = refusal !== null || quiet
    this.cancelOurs()
    const end = waveEnded ? { expired: true, failed: true } : { expired: true }
    changeUpdateState((state) => (state.waveBoundary !== null && sameCommit(state.waveBoundary.sha, sha) ? { ...state, waveBoundary: { ...state.waveBoundary, ...end } } : state), this.options.stateFile())
    const hours = WAVE_BOUNDARY_LIMIT_MS / 3_600_000
    this.log(`${waveEnded ? `worfy could not restart (${refusal ?? 'the quiet came at the end'})` : 'nothing was quiet'} within ${hours} h of the message: worfy does not restart by itself`)
    if (waveEnded && this.options.pending?.() !== true) this.options.tell?.(this.cancelled ? '"Restart when idle" was cancelled' : (refusal ?? `all was quiet only at the end of the ${hours} h`))
    this.options.onChange?.()
  }

  /** Ends the wait of this run, if any: its limit and its own wish. */
  private drop(): void {
    if (this.waiting === null) return
    this.waiting.cancel()
    this.waiting = null
    this.cancelOurs()
  }

  private cancelOurs(): void {
    if (!this.ours) return
    this.ours = false
    void this.options.restart('cancel').catch((error: unknown) => this.log(`the wish to restart could not be dropped: ${messageOf(error)}`))
  }

  private now(): Date {
    return (this.options.now ?? (() => new Date()))()
  }

  private log(line: string): void {
    ;(this.options.log ?? ((text) => console.warn(`[update] ${text}`)))(line)
  }
}

/** The last restart was an install of `version` that failed (settleLastRestart left the build ready). */
function failedInstall(state: UpdateState, version: string): boolean {
  const last = state.lastRestart
  return last !== null && !last.ok && last.action === 'install' && last.version === version
}

/** The build told, set aside since the message with nothing built after it; else null. */
function asideSince(state: UpdateState, told: NonNullable<UpdateState['waveBoundary']>): NonNullable<UpdateState['discarded']> | null {
  const { build, discarded } = state
  return build.phase === 'idle' && discarded !== undefined && sameCommit(discarded.sha, told.sha) && Date.parse(discarded.at) >= Date.parse(told.at) ? discarded : null
}

/** The ready build with its SHA and version, or null. */
function readyBuild(state: UpdateState): { sha: string; version: string } | null {
  const { build } = state
  return build.phase === 'ready' && build.sha !== undefined && build.version !== undefined ? { sha: build.sha, version: build.version } : null
}

/** The last restart, when it was the one at a Wave boundary. */
export interface WaveRestart {
  /** The Update it was to install. */
  version: string
  /** Another commit than that build runs: the install did not take effect. */
  failed?: true
  /** When the restart was asked (restart.json `at`), in ms. */
  at: number
  projects: readonly WaveBoundaryProject[]
}

/** The last restart of worfy into an Update, as restart.json in `dir` has it; undefined without one, and for a roll back. */
function lastInstall(dir: string): RestartRecord | undefined {
  const file = restartFile(dir)
  const record = existsSync(file) ? readJsonFile(file, restartRecordSchema) : undefined
  return record?.action === 'install' ? record : undefined
}

/**
 * The restart at a Wave boundary that started this copy (restart.json in `dir`): an install that carries the Projects
 * told; `failed` when another commit than the one it installed runs now (`running`). Null for any other restart, a
 * record that does not read, or a running commit that is not known.
 */
export function waveRestart(dir: string, running: string): WaveRestart | null {
  const record = lastInstall(dir)
  if (record?.waveBoundary === undefined || running === '') return null
  const at = Date.parse(record.at)
  if (!Number.isFinite(at)) return null
  return { version: record.version, at, projects: record.waveBoundary, ...(sameCommit(running, record.sha) ? {} : { failed: true as const }) }
}

/**
 * Whether a message of a queue of before the start is the word of an Update at a Wave boundary (waveBoundaryText) whose
 * restart does not come any more: only the Update worfy still waits to restart into has one that holds. Its wait ends
 * with the switch and the 3 hours, and with the install of that build, whatever came of it.
 */
export function boundaryMessageOver(dir: string, stateFile: string): (text: string) => boolean {
  const wait = readUpdateState(stateFile).waveBoundary
  const install = lastInstall(dir)
  const installed = wait !== null && install !== undefined && sameCommit(install.sha, wait.sha) && Date.parse(install.at) >= Date.parse(wait.at)
  const holds = wait === null || wait.expired || installed ? null : wait.version
  return (text) => {
    const version = waveBoundaryVersion(text)
    return version !== null && version !== holds
  }
}

/** Whether the wait for a Wave boundary runs with the Project in it: after its end (`expired`) no restart brings the Project's Wave. */
export function boundaryWaits(stateFile: string, projectId: string): boolean {
  const wait = readUpdateState(stateFile).waveBoundary
  return wait !== null && !wait.expired && wait.projects.some((each) => each.projectId === projectId)
}

/** When worfy continued the Project's Orchestrator after a restart at a Wave boundary, within the last hour before `now`. */
export function waveContinuedOf(stateFile: string, projectId: string, now: number): number[] {
  return readUpdateState(stateFile)
    .waveContinued.filter((entry) => entry.projectId === projectId && entry.at > now - WAVE_CONTINUED_WINDOW_MS)
    .map((entry) => entry.at)
}

/** Counts a continuation of the Project's Orchestrator at `at`; entries older than the hour go. */
export function noteWaveContinued(stateFile: string, projectId: string, at: number): void {
  changeUpdateState(
    (state) => ({ ...state, waveContinued: [...state.waveContinued.filter((entry) => entry.at > at - WAVE_CONTINUED_WINDOW_MS), { projectId, at }] }),
    stateFile,
  )
}

/** Takes back the count of a continuation at `at` that did not go (noteWaveContinued). */
export function forgetWaveContinued(stateFile: string, projectId: string, at: number): void {
  changeUpdateState((state) => ({ ...state, waveContinued: state.waveContinued.filter((entry) => entry.projectId !== projectId || entry.at !== at) }), stateFile)
}

/** The continuations that wait for the lift of their Project's pause (worfy-polish ticket 183). */
export function heldWaves(stateFile: string): readonly HeldWave[] {
  return readUpdateState(stateFile).waveHeld
}

/** Keeps a continuation that waits for the lift of its Project's pause, over a restart too; one per Project. */
export function holdWave(stateFile: string, wave: HeldWave): void {
  changeUpdateState((state) => ({ ...state, waveHeld: [...state.waveHeld.filter((each) => each.projectId !== wave.projectId), wave] }), stateFile)
}

/** The Project's continuation that waits will not go: it stays marked, so that its restart does not bring it back (worfy-polish ticket 183). */
export function settleWave(stateFile: string, projectId: string): void {
  if (!heldWaves(stateFile).some((each) => each.projectId === projectId && (each.settled !== true || each.outrun === true))) return
  changeUpdateState((state) => ({ ...state, waveHeld: state.waveHeld.map((each) => (each.projectId === projectId ? { ...each, settled: true as const, outrun: undefined } : each)) }), stateFile)
}

/** The Project's continuation went. */
export function releaseWave(stateFile: string, projectId: string): void {
  if (!heldWaves(stateFile).some((each) => each.projectId === projectId)) return
  changeUpdateState((state) => ({ ...state, waveHeld: state.waveHeld.filter((each) => each.projectId !== projectId) }), stateFile)
}

/** Runs a program in `cwd` and answers its stdout; rejects when it fails or runs past `timeout`. */
export type RunBrief = (file: string, args: readonly string[], options: { cwd: string; env: Record<string, string | undefined>; timeout: number }) => Promise<string>

/** How long `wave-brief` may run: it reads the Tickets and asks gh for the open PRs. */
export const WAVE_BRIEF_TIMEOUT_MS = 60_000

const runBrief: RunBrief = (file, args, options) =>
  new Promise((done, fail) =>
    execFile(file, [...args], { ...options, encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => (error ? fail(error) : done(stdout))),
  )

/**
 * The text of `<binDir>/wave-brief <epic>` of the Harness on the machine, run in the Project's root; null when it
 * could not be run or failed. `command` says how a Harness script starts (harnessScriptCommand of workflow/profile.ts).
 */
export async function waveBriefOf(
  binDir: string,
  root: string,
  epic: string,
  env: Record<string, string | undefined>,
  command: (script: string, args: readonly string[]) => Promise<{ file: string; args: string[] }>,
  run: RunBrief = runBrief,
): Promise<string | null> {
  try {
    const start = await command(join(binDir, 'wave-brief'), [epic])
    return await run(start.file, start.args, { cwd: root, env, timeout: WAVE_BRIEF_TIMEOUT_MS })
  } catch (error) {
    console.warn(`[update] wave-brief ${epic} could not be read in ${root}: ${messageOf(error)}`)
    return null
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
