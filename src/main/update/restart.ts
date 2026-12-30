// "Restart now", "Restart when idle" and the roll back (worfy-update ticket 04; spec R5–R8; ADR-0089
// points 4 and 5).
//
// A restart is the helper of ticket 02: scripts/install-stable.mjs of worfy's own clone, run by the
// system's node (not by Electron of the copy, whose files the swap moves) as a process of its own
// that outlives worfy:
//
//   node <update>/repo/scripts/install-stable.mjs <Stable copy> --wait-pid <pid of worfy>
//        --keep-previous | --rollback  --relaunch  --result <update>/result.json
//
// with WORFY_STABLE_PREBUILT=<the built app> for an install. It waits for worfy to quit, swaps the
// copy, starts it and writes its result. Before it starts, worfy writes `<update>/restart.json`:
// what the restart does and from which copy, read at the next start (settleLastRestart below; ticket
// 05 installs the Harness by it). Then worfy quits.
//
// "Restart now" restarts during work too (worfy-continuity ticket 08, its spec's Q1 (a)): the press is
// the consent to the quit's grace and to the suspension of the Runs (src/main/quit-grace.ts, cause
// `update`). "Restart when idle" keeps the wish (RestartIntent) and restarts once nothing works
// (spec R6, src/main/update/idle.ts); "Restart now", or a cancel, drops it, and so does a quit of
// worfy. A roll back is still refused while something works. A Canvas that could not be written holds the wish and
// refuses the roll back as work does; "Restart now" asks the person before its changes are lost (`mayLose`, worfy-polish
// ticket 472).
//
// A quiet may meet a refusal of the moment (`temporary`: GitHub's comparison failed, the next Update
// builds): the wish stays and tries again after a pause (worfy-polish ticket 335). Any other refusal
// ends it, and `refused` tells the windows why, unless a press waits for that very answer.
//
// worfy opened by hand while the helper is still at work (worfy-polish ticket 531): the helper refuses the swap, and its
// result comes after the start of this copy. restart.json names the helper, so the start waits for its end, tells the
// result then, and begins no other restart meanwhile (Restarts.finishing).
import { spawn as nodeSpawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import { z } from 'zod'
import type { RestartAnswer, UpdateSnapshot, UpdateState } from '../../shared/ipc/update'
import { numberedVersion } from '../../shared/version-number'
import { toolStart } from '../first-run/checks'
import { harnessWorks } from '../harness/in-flight'
import { COMMAND_TIMEOUT_MS } from '../harness/install'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { moveWhenFree } from '../storage/move'
import { removeFile } from '../storage/remove'
import { missingTools, withoutTokens } from './build'
import type { UpdateGitHub } from './github'
import type { IdleSignal } from './idle'
import { startedNow, startedProcessSchema, stillRuns, type StartedProcess } from './left-process'
import { sameCommit } from './same-commit'
import { changeUpdateState, readUpdateState } from './state'

export { sameCommit } from './same-commit'

type Env = Readonly<Record<string, string | undefined>>

const BUSY: RestartAnswer = { outcome: 'refused', reason: 'a Session is working or waits for your answer, or Autopilot, a scheduled run or a move of workflow files is under way', busy: true }
/** Of the moment: the dialog of the roll back may still be answered with Cancel. */
const ROLLING_BACK: RestartAnswer = { outcome: 'refused', reason: 'a roll back is under way', temporary: true }
/** How a build that is not ahead of the running commit stands to it (aheadOfRunning). */
const NOT_AHEAD = { behind: 'it is older than', identical: 'it is the same as', diverged: 'it has diverged from' } as const
const QUITTING: RestartAnswer = { outcome: 'refused', reason: 'worfy is quitting' }

/**
 * `<update>/restart.json`: what the restart does and from which copy. `version` and `sha` name the
 * copy it goes to (for a roll back, the previous one), `from` the copy that ran. `harness`: the
 * press was the consent to the Harness of that copy too (spec R5, R8; ticket 05). `harnessTaken`:
 * the start after the restart has used that consent (src/main/update/harness-after-update.ts); the
 * record stays, so the previous copy keeps the name it gives it (previousCopy). `from.number`: the
 * build number of the copy that ran (worfy-update ticket 14), so the roll back can name it by number;
 * a record of a build without one, or written before the ticket, has none. `cause`: see below.
 */
export const restartRecordSchema = z.object({
  action: z.enum(['install', 'rollback']),
  version: z.string(),
  sha: z.string(),
  from: z.object({ sha: z.string(), version: z.string(), number: z.number().int().positive().optional() }),
  harness: z.literal(true),
  harnessTaken: z.literal(true).optional(),
  /**
   * Why worfy quits (worfy-continuity ticket 08): `update`, the cause the quit's coordinator also writes into the
   * Runs' `run-suspended`. The start after takes a Run's cause from that line (src/shared/autopilot/checkpoint.ts)
   * and a Session's from `at` (src/main/agent/continuity.ts); the record says it too, for whatever reads it after a
   * quit that wrote no line. Records written before the ticket have none.
   */
  cause: z.literal('update').optional(),
  /**
   * An install of the build "Install updates at a Wave boundary" waits for (worfy-dev-speed ticket 07), by the quiet or
   * by "Restart now" while the wait runs: the Projects whose Orchestrator was told to finish its Wave, with the Epic each runs. The start after continues each of those
   * Orchestrators with its Epic, idle or not (src/main/agent/continuity.ts). Absent for every other restart.
   */
  waveBoundary: z.array(z.object({ projectId: z.string().min(1), epic: z.string().min(1) })).optional(),
  /** The helper that does it (worfy-polish ticket 531). Records written before the ticket have none. */
  helper: startedProcessSchema.optional().catch(undefined),
  at: z.iso.datetime(),
})
export type RestartRecord = z.infer<typeof restartRecordSchema>

/** What the helper writes with --result (scripts/install-stable.mjs, installStable). */
const resultSchema = z.object({
  ok: z.boolean(),
  action: z.enum(['install', 'rollback']),
  commit: z.string().nullable(),
  reason: z.string().optional(),
})

export const restartFile = (dir: string): string => join(dir, 'restart.json')
export const resultFile = (dir: string): string => join(dir, 'result.json')
/** What the helper prints, for a restart that went wrong. */
export const restartLogFile = (dir: string): string => join(dir, 'restart.log')
/** The helper in the clone of ticket 03. */
export const helperScript = (dir: string): string => join(dir, 'repo', 'scripts', 'install-stable.mjs')

const rulesOf = (platform: NodeJS.Platform): typeof posix => (platform === 'win32' ? win32 : posix)

/** Where --keep-previous keeps the copy it replaced, and its file (previousPaths of scripts/install-stable.mjs). */
export function previousPaths(platform: NodeJS.Platform, target: string): { copy: string; metadata: string } {
  const rules = rulesOf(platform)
  const stem = rules.join(rules.dirname(target), `${rules.basename(target).replace(/\.app$/u, '')}.previous`)
  return { copy: stem, metadata: `${stem}.json` }
}

/**
 * The previous copy, when there is a whole one with its file; its version as the restart that kept it
 * named it, else its short SHA, and its build number when that restart knew it (ticket 14).
 */
export function previousCopy(platform: NodeJS.Platform, target: string, record: RestartRecord | undefined): { version: string; commit: string; number?: number } | null {
  const paths = previousPaths(platform, target)
  try {
    if (!statSync(paths.copy).isDirectory()) return null
    const parsed = z.object({ commit: z.string().min(1) }).loose().safeParse(JSON.parse(readFileSync(paths.metadata, 'utf8')))
    if (!parsed.success) return null
    const { commit } = parsed.data
    const named = record !== undefined && sameCommit(record.from.sha, commit)
    if (!named) return { version: commit.slice(0, 7), commit }
    return { version: record.from.version, commit, ...(record.from.number === undefined ? {} : { number: record.from.number }) }
  } catch {
    return null
  }
}

/**
 * At the start of worfy: the result of the restart that ended the last run, if any, into the state
 * (`lastRestart`, its toast is ticket 07's), and `previous` as the disk has it. The result file is
 * removed once read; restart.json stays: ticket 05 only marks it `harnessTaken`, and the next restart replaces it.
 *
 * `running` is the copy that starts (RestartsOptions.running). An install the helper calls done while
 * another commit runs did not take effect (ticket 13): the new copy fell over at its start and was
 * rolled back by hand (install-stable.mjs --rollback leaves both files as they are). That is told as
 * a failure, and the commit goes quiet as after a roll back (spec R8), or "Update automatically"
 * would install it again. A running commit that is not known ('', a build without one) changes nothing.
 *
 * The copy that runs has the last word the other way round too (worfy-polish ticket 531): when it is the one the restart
 * went to, the restart took place, though the helper said no afterwards (worfy-stable.json could not be written) or left
 * no result. With no result and the old copy running, that is told as a failure; but while the helper restart.json names
 * may still be at work, nothing is said yet: `helperEnded` says that it is not.
 */
export function settleLastRestart({
  dir,
  stateFile,
  target,
  running,
  helperEnded = false,
  platform = process.platform,
}: {
  dir: string
  stateFile: string
  target: string
  running?: { commit: string; version: string; number?: number | undefined }
  helperEnded?: boolean
  platform?: NodeJS.Platform
}): void {
  const record = readRecord(dir)
  const resultPath = resultFile(dir)
  let lastRestart: NonNullable<UpdateState['lastRestart']> | undefined
  /** The helper said ok to an install, but another commit runs: the install did not take effect. */
  let noEffect = false
  const known = running !== undefined && running.commit !== ''
  /** The copy that runs is the one the restart went to, and not the one it left. */
  const arrived = record !== undefined && known && sameCommit(running.commit, record.sha) && !sameCommit(record.from.sha, record.sha)
  /** The copy that runs by its number where it has one (ticket 14), else its build version or short SHA. */
  const runs = running === undefined ? '' : running.version === '' ? running.commit.slice(0, 7) : numberedVersion(running.version, running.number)
  if (existsSync(resultPath)) {
    let parsed: z.infer<typeof resultSchema> | undefined
    try {
      const read = resultSchema.safeParse(JSON.parse(readFileSync(resultPath, 'utf8')))
      if (read.success) parsed = read.data
    } catch {
      // A file that does not read is a restart that did not report: said below.
    }
    if (parsed === undefined) {
      const at = record === undefined ? {} : { at: record.at }
      lastRestart = arrived ? { ok: true, action: record.action, version: record.version, ...at } : { ok: false, action: record?.action ?? 'install', version: record?.version ?? '', reason: `the result of the restart in ${resultPath} could not be read`, ...at }
    } else {
      const ours = record !== undefined && record.action === parsed.action
      const version = ours ? record.version : (parsed.commit?.slice(0, 7) ?? '')
      lastRestart = { ok: parsed.ok, action: parsed.action, version, ...(parsed.ok || parsed.reason === undefined ? {} : { reason: parsed.reason }), ...(ours ? { at: record.at } : {}) }
      if (ours && !parsed.ok && arrived) {
        console.warn(`[update] ${record.version} runs, though the restart helper said: ${parsed.reason ?? 'no reason given'}`)
        lastRestart = { ok: true, action: record.action, version: record.version, at: record.at }
      }
      if (ours && parsed.ok && record.action === 'install' && known && !sameCommit(running.commit, record.sha)) {
        noEffect = true
        const reason = `${runs} runs instead: the new copy did not start, or was rolled back by hand`
        lastRestart = { ok: false, action: 'install', version: record.version, reason, at: record.at }
      }
    }
  }
  const helperMayRun = record?.helper !== undefined && !helperEnded
  if (lastRestart === undefined && record !== undefined && readUpdateState(stateFile).lastRestart?.at !== record.at) {
    if (arrived) lastRestart = { ok: true, action: record.action, version: record.version, at: record.at }
    else if (known && helperEnded) lastRestart = { ok: false, action: record.action, version: record.version, reason: `the restart left no result, and ${runs} runs`, at: record.at }
  }
  const previous = previousCopy(platform, target, record)
  changeUpdateState((state) => {
    let next: UpdateState = {
      ...state,
      previous: previous === null ? null : { version: previous.version, ...(previous.number === undefined ? {} : { number: previous.number }) },
    }
    const wave = next.waveBoundary
    // The wait of the Orchestrators told of this install ends with it, whatever came of it: restart.json carries their
    // continuation, and neither a quiet nor the end of a later build is to act for this one again (worfy-polish ticket 447).
    if (record?.action === 'install' && wave !== null && sameCommit(wave.sha, record.sha) && Date.parse(wave.at) <= Date.parse(record.at)) {
      if (lastRestart?.ok === true || noEffect || (known && sameCommit(running.commit, record.sha))) next = { ...next, waveBoundary: null }
      else if (!wave.expired && (lastRestart !== undefined || (known && !helperMayRun))) {
        next = { ...next, waveBoundary: { ...wave, expired: true, failed: true } }
        // The power went, or worfy was opened by hand before the helper was done.
        lastRestart ??= { ok: false, action: 'install', version: record.version, reason: `the restart left no result, and ${runs} runs`, at: record.at }
      }
    }
    if (lastRestart === undefined) return next
    next = { ...next, lastRestart }
    if (record === undefined || (!noEffect && (!lastRestart.ok || record.action !== lastRestart.action))) return next
    // The build that was installed, the one rolled back from, or the one that did not take effect, is no Update to restart into any more.
    const done = record.action === 'install' ? record.sha : record.from.sha
    if (next.build.sha !== undefined && sameCommit(next.build.sha, done)) next = { ...next, build: { phase: 'idle' } }
    if (record.action === 'install' && !noEffect) {
      return { ...next, rolledBackFrom: null, available: next.available !== null && sameCommit(next.available.sha, record.sha) ? null : next.available }
    }
    // Spec R8: the commit rolled back from, or the one that did not take effect, is quiet until the next one.
    const available = next.available !== null && sameCommit(next.available.sha, done) ? { ...next.available, quiet: true } : next.available
    return { ...next, rolledBackFrom: done, available }
  }, stateFile)
  if (existsSync(resultPath)) {
    try {
      removeFile(resultPath)
    } catch (error) {
      console.warn(`[update] ${resultPath} could not be removed`, error)
    }
  }
}

export const NODE_MISSING = 'node was not found: a restart into an Update needs it (Settings → Health)'
export const NODE_NOT_EXE = 'the node found is no program worfy can start by itself (node.exe)'

/**
 * How the system's node starts the helper with `args`, or the reason it cannot. Off Windows `node`
 * by name, found on the PATH of `env` when the process starts. On Windows the node.exe the Path
 * names; a node.cmd is refused: it would need cmd.exe and a command line glued from the paths,
 * where node.exe takes its arguments one by one. `exists` is for the tests (toolStart).
 */
export function helperStart(args: readonly string[], env: Env, platform: NodeJS.Platform, exists?: (path: string) => boolean): { file: string; args: string[] } | string {
  if (platform !== 'win32' && missingTools(env, platform).includes('node')) return NODE_MISSING
  const start = toolStart('node', args, env, platform, exists)
  if (start === null) return NODE_MISSING
  if (start.shell !== false) return NODE_NOT_EXE
  return { file: start.file, args: start.args }
}

/** Starts the helper; Node's spawn by default. Answers the child, whose pid is undefined when it did not start. */
export type SpawnDetached = (
  file: string,
  args: readonly string[],
  options: { cwd: string; env: Record<string, string>; detached: true; windowsHide: true; stdio: ['ignore', number, number] },
) => { pid?: number | undefined; on(event: 'error', listener: (error: Error) => void): unknown; unref(): void }

export interface RestartsOptions {
  /** `<dataRoot>/update`. */
  dir: string
  stateFile: () => string
  /** The Stable copy the helper changes (stableCopyPath). */
  target: () => string
  /** worfy's own pid, which the helper waits for. */
  pid: number
  /** The environment the system's node is found and run in (the login shell's); the tokens are dropped. */
  env: () => Promise<Env>
  /**
   * The copy that runs: the roll back names it as the one it leaves, and the start (settle) tells by
   * it whether an install took effect. `number`: its build number (ticket 14), kept in restart.json.
   */
  running: () => { commit: string; version: string; number?: number | undefined }
  idle: IdleSignal
  /**
   * GitHub's comparison, as the check asks it (src/main/update/check.ts): right before an install the
   * ready build must still be ahead of the copy that runs now (worfy-polish ticket 53).
   */
  client: Pick<UpdateGitHub, 'compare'>
  /** Quits worfy (app.quit). */
  quit: () => void
  /**
   * "Restart now" and the roll back, right before the helper starts: asks the person whether the changes of a Canvas that
   * cannot be written may be lost (QuitGrace.mayLeave); true at once when there are none. Without it nothing is asked.
   */
  mayLose?: (action: 'restart' | 'rollback') => Promise<boolean>
  spawn?: SpawnDetached
  platform?: NodeJS.Platform
  /** Hears a change of `pending` and of `refused`. */
  onChange?: () => void
  /** Hears that a ready build was set aside (`discarded` of the state): its restart does not come. */
  onDiscard?: () => void
  now?: () => Date
  /** Calls `run` once after `ms`; answers its cancel (setTimeout by default): the pause of a wish. */
  timer?: RestartTimer
  /** Hears that the result of the last restart came after the start (settleLate). */
  onLateResult?: () => void
  /** Whether a read or an install of the Harness runs (harnessWorks). */
  harnessWorks?: () => boolean
  /** Whether the helper of the last restart still runs (stillRuns). */
  helperRuns?: (helper: StartedProcess) => Promise<boolean>
}

/** How often the start looks whether the helper of the last restart has ended. */
const HELPER_LOOK_MS = 1000
/** And for how long: the helper waits four minutes at most (WAIT_LIMIT_MS of scripts/install-stable.mjs, twice), then copies the app. */
export const HELPER_LIMIT_MS = 10 * 60 * 1000

/** How often a restart worfy makes by itself looks whether the Harness is still read. */
const HARNESS_LOOK_MS = 250
/** And for how long: the limit of one command of that read. */
export const HARNESS_LIMIT_MS = COMMAND_TIMEOUT_MS

/** What a restart that may go ahead does. */
interface Plan {
  record: Omit<RestartRecord, 'at' | 'helper'>
  /** The build number of the copy it goes to, when known (ticket 14): the dialog of a roll back names it. */
  number?: number
  /** The built app; only for an install. */
  appPath?: string
}

/**
 * A restart asked for. `untilIdle`: it waits for nothing to work — a roll back, or the wish of "Restart when idle" —
 * and is refused when something does; a press of "Restart now" while the wish's restart is asked for clears it.
 */
interface Flight {
  kind: 'install' | 'rollback'
  answer: Promise<RestartAnswer>
  untilIdle: boolean
}

/** Whether a plan looks at the work: as last seen, afresh (a roll back always), or not at all ("Restart now"). */
type IdleLook = 'last' | 'fresh' | 'none'

/**
 * The restarts of the app: one at a time, and none once worfy quits. A press while a restart is
 * asked for already gets that one's answer.
 */
export class Restarts {
  readonly intent: RestartIntent
  private inFlight: Flight | null = null
  /** worfy quits: the helper started, or the user quit. */
  private quittingNow = false
  /** Raised by a cancel: an install asked for before it does not start the helper (restart). */
  private generation = 0
  private told: UpdateSnapshot['restartRefused']
  private helperAtWork = false

  constructor(private readonly options: RestartsOptions) {
    this.intent = new RestartIntent({
      idle: options.idle,
      restartNow: () => this.now(true),
      onRefused: (reason) => this.noteRefused(reason),
      ...(options.onChange === undefined ? {} : { onChange: options.onChange }),
      ...(options.timer === undefined ? {} : { timer: options.timer }),
    })
  }

  /** "Restart when idle" waits. */
  get pending(): boolean {
    return this.intent.pending
  }

  /** worfy quits: for a restart that began (its restart.json is written), or by the user. */
  get leaving(): boolean {
    return this.quittingNow
  }

  /** Why worfy gave up a restart it was to make by itself; undefined once another is asked for. For the windows. */
  get refused(): UpdateSnapshot['restartRefused'] {
    return this.told
  }

  /** Tells the windows that worfy does not restart by itself any more, and why; a reason told since the last request stays. */
  tellRefused(reason: string): void {
    if (this.told !== undefined) return
    this.noteRefused(reason)
    this.options.onChange?.()
  }

  private noteRefused(reason: string): void {
    this.told = { reason, at: (this.options.now ?? (() => new Date()))().toISOString() }
  }

  /** At the start: the result of the restart that ended the last run, and `previous` (settleLastRestart). */
  settle(): void {
    this.settleWith(false)
    const helper = this.unsettledHelper()
    if (helper === undefined) return
    this.helperAtWork = true
    void this.settleLate(helper)
  }

  /** The helper of the last restart may still be at work, and its result is not told yet. */
  get finishing(): boolean {
    return this.helperAtWork
  }

  private settleWith(helperEnded: boolean): void {
    settleLastRestart({
      dir: this.options.dir,
      stateFile: this.options.stateFile(),
      target: this.options.target(),
      running: this.options.running(),
      helperEnded,
      platform: this.options.platform ?? process.platform,
    })
  }

  /** The helper restart.json names, when settle() told no end of that restart and a commit is known to run. */
  private unsettledHelper(): StartedProcess | undefined {
    const record = readRecord(this.options.dir)
    if (record?.helper === undefined || this.options.running().commit === '') return undefined
    return readUpdateState(this.options.stateFile()).lastRestart?.at === record.at ? undefined : record.helper
  }

  /**
   * Waits for the end of the helper and tells its result. The result is its last act, so the wait ends with it, whatever
   * goes on in the process group of the helper; and it ends at HELPER_LIMIT_MS. A result that says done is left for
   * the copy the helper put in place: this one, started before the swap, runs on from where it was moved to.
   */
  private async settleLate(helper: StartedProcess): Promise<void> {
    const { helperRuns = stillRuns, onLateResult } = this.options
    const deadline = Date.now() + HELPER_LIMIT_MS
    try {
      while (!existsSync(resultFile(this.options.dir)) && Date.now() < deadline && (await helperRuns(helper))) {
        await new Promise((resolve) => setTimeout(resolve, HELPER_LOOK_MS))
        if (this.quittingNow) return
      }
      if (this.quittingNow || saysDone(resultFile(this.options.dir))) return
      this.settleWith(true)
    } catch (error) {
      console.error('[update] the late result of the last restart could not be read', error)
    } finally {
      this.helperAtWork = false
    }
    onLateResult?.()
  }

  /** `by`: a press, whose window shows the answer, or worfy itself (the Wave boundary), whose refusal goes to `refused`. */
  restart(when: 'now' | 'idle' | 'cancel', by: 'press' | 'worfy' = 'press'): Promise<RestartAnswer> {
    if (when === 'cancel') {
      // The end of the wait at a Wave boundary drops that wait's wish, not the "Restart now" a person pressed, whose
      // question about a Canvas may stand: launch() says why when the build is another one by the answer.
      if (by === 'press' || this.inFlight?.untilIdle !== false) {
        this.generation += 1
        // It ends as cancelled where it stands (installNow): a press that comes before that asks for a restart of its own.
        if (this.inFlight?.kind === 'install') this.inFlight = null
      }
      this.intent.cancel()
      return Promise.resolve(this.quittingNow ? QUITTING : { outcome: 'cancelled' })
    }
    // Always through the wish: a Session that begins a turn while the restart is asked for keeps it waiting.
    if (when === 'idle' && this.quittingNow) return Promise.resolve(QUITTING)
    if (this.told !== undefined) {
      this.told = undefined
      this.options.onChange?.()
    }
    if (when === 'idle') return this.intent.arm(by)
    // A new press of "Restart now" drops the wish of "Restart when idle", whatever it answers.
    this.intent.cancel()
    return this.now(false)
  }

  /** The roll back to the previous copy, after `confirm` (the native dialog of spec R8) said yes, and the question about a Canvas. */
  rollback(confirm: (version: string) => Promise<boolean>): Promise<RestartAnswer> {
    if (this.quittingNow) return Promise.resolve(QUITTING)
    // The restart of a wish waits, for a read of the Harness up to two minutes: it steps back (installNow), and the wish
    // tries again later as after any refusal of the moment, unless worfy has rolled back by then (worfy-polish ticket 575).
    const waits = this.inFlight?.kind === 'install' && this.inFlight.untilIdle
    if (this.inFlight !== null && !waits) return Promise.resolve({ outcome: 'refused', reason: 'a restart is under way' })
    const answer = this.rollbackAfter(confirm).finally(() => (this.inFlight = null))
    this.inFlight = { kind: 'rollback', answer, untilIdle: true }
    return answer
  }

  /** worfy quits (before-quit): the wish is dropped and nothing restarts any more. */
  quitting(): void {
    this.quittingNow = true
    this.intent.quitting()
  }

  /** An install; `untilIdle`: only while nothing works (the wish of "Restart when idle"). */
  private now(untilIdle: boolean): Promise<RestartAnswer> {
    if (this.quittingNow) return Promise.resolve(QUITTING)
    if (this.inFlight?.kind === 'install') {
      if (!untilIdle) this.inFlight.untilIdle = false
      return this.inFlight.answer
    }
    if (this.inFlight !== null) return Promise.resolve(ROLLING_BACK)
    const flight: Flight = { kind: 'install', answer: Promise.resolve(QUITTING), untilIdle }
    this.inFlight = flight
    flight.answer = this.installNow(flight).finally(() => {
      if (this.inFlight === flight) this.inFlight = null
    })
    return flight.answer
  }

  private async installNow(flight: Flight): Promise<RestartAnswer> {
    const generation = this.generation
    const first = this.plan('install', flight.untilIdle ? 'last' : 'none')
    if ('outcome' in first) return first
    const env = await this.options.env()
    if (generation !== this.generation) return { outcome: 'cancelled' }
    const ahead = await this.aheadOfRunning(first.record)
    if (ahead !== null) return ahead
    if (generation !== this.generation) return { outcome: 'cancelled' }
    await this.harnessRead(flight, generation)
    if (generation !== this.generation) return { outcome: 'cancelled' }
    // A roll back asked for meanwhile took the place of this restart.
    if (this.inFlight !== flight) return ROLLING_BACK
    // The restart that waits for nothing to work asks nobody: launch() looks at the Canvases with the work.
    if (!flight.untilIdle && this.options.mayLose !== undefined) {
      if (!(await this.options.mayLose('restart')) || generation !== this.generation) return { outcome: 'cancelled' }
    }
    return this.launch(env, flight, first.record.sha)
  }

  /**
   * Waits while the Harness is read or installed, HARNESS_LIMIT_MS at most (worfy-polish ticket 575): a quit in the middle
   * would cut off the commands of Claude Code and Codex. Only for a restart worfy makes by itself: "Restart now", also
   * pressed during the wait, does not wait, and the quit ends those commands.
   */
  private async harnessRead(flight: Flight, generation: number): Promise<void> {
    const works = this.options.harnessWorks ?? harnessWorks
    const deadline = Date.now() + HARNESS_LIMIT_MS
    while (flight.untilIdle && this.inFlight === flight && !this.quittingNow && generation === this.generation && Date.now() < deadline && works()) {
      await new Promise((resolve) => setTimeout(resolve, HARNESS_LOOK_MS))
    }
  }

  /**
   * Null when the build is ahead of the commit that runs now, else the refusal. The copy that runs may
   * have changed since the build began (the Stable copy replaced from outside, then started), so the
   * question of the check is asked again (worfy-polish ticket 53): a build that is the running commit,
   * behind it, diverged from it or unknown to GitHub is set aside (discardBuild). A comparison that
   * could not be made keeps the build for the next press.
   */
  private async aheadOfRunning(record: Plan['record']): Promise<RestartAnswer | null> {
    const running = record.from.sha.toLowerCase()
    if (!/^[0-9a-f]{7,40}$/u.test(running)) return this.discardBuild(record, 'the commit this copy runs is not known')
    if (sameCommit(running, record.sha)) return this.discardBuild(record, 'it is the commit that runs')
    let comparison: Awaited<ReturnType<UpdateGitHub['compare']>>
    try {
      comparison = await this.options.client.compare(running, record.sha)
    } catch (error) {
      comparison = { ok: false, reason: message(error) }
    }
    if (!comparison.ok) return { outcome: 'refused', reason: `whether ${record.version} is newer than the copy that runs is not known (${comparison.reason})`, temporary: true }
    if (comparison.value === null) return this.discardBuild(record, 'GitHub does not know it or the commit that runs')
    if (comparison.value.status !== 'ahead') return this.discardBuild(record, `${NOT_AHEAD[comparison.value.status]} the copy that runs`)
    return null
  }

  /**
   * Sets the ready build aside (worfy-polish ticket 53): the build goes idle, so its "ready" toast goes,
   * an Available update of the same commit goes too, and `discarded` keeps the reason in state.json.
   */
  private discardBuild(record: Plan['record'], why: string): RestartAnswer {
    const reason = `${record.version} was not installed: ${why}`
    const at = (this.options.now ?? (() => new Date()))().toISOString()
    try {
      changeUpdateState((state) => ({
        ...state,
        build: state.build.sha !== undefined && sameCommit(state.build.sha, record.sha) ? { phase: 'idle' } : state.build,
        available: state.available !== null && sameCommit(state.available.sha, record.sha) ? null : state.available,
        discarded: { sha: record.sha, version: record.version, running: record.from.sha, reason, at },
      }), this.options.stateFile())
    } catch (error) {
      console.warn('[update] the build that is not ahead could not be set aside', error)
    }
    this.options.onChange?.()
    this.options.onDiscard?.()
    return { outcome: 'refused', reason }
  }

  private async rollbackAfter(confirm: (version: string) => Promise<boolean>): Promise<RestartAnswer> {
    const first = this.plan('rollback', 'fresh')
    if ('outcome' in first) return first
    if (!(await confirm(numberedVersion(first.record.version, first.number)))) return { outcome: 'cancelled' }
    const env = await this.options.env()
    // The world may have changed under the dialog: a roll back that is refused by now asks nothing.
    if (this.quittingNow) return QUITTING
    const again = this.plan('rollback', 'fresh')
    if ('outcome' in again) return again
    if (this.options.mayLose !== undefined && !(await this.options.mayLose('rollback'))) return { outcome: 'cancelled' }
    return this.launch(env, { kind: 'rollback', untilIdle: true })
  }

  /**
   * Starts the helper and quits, all in one synchronous run: whatever changed while the caller
   * waited (the build went, worfy began to quit, and for a restart that waits for nothing to work, a
   * Session began a turn) is looked at again first.
   */
  private launch(env: Env, flight: Pick<Flight, 'kind' | 'untilIdle'>, checked?: string): RestartAnswer {
    if (this.quittingNow) return QUITTING
    const action = flight.kind
    const plan = this.plan(action, flight.untilIdle ? 'fresh' : 'none')
    if ('outcome' in plan) return plan
    // Another build became ready while the one checked was compared: that one was not checked.
    if (checked !== undefined && plan.record.sha !== checked) return { outcome: 'refused', reason: 'another Update became ready while this one was checked: press Restart now again', temporary: true }
    const { dir } = this.options
    const platform = this.options.platform ?? process.platform
    const args = [
      helperScript(dir),
      this.options.target(),
      '--wait-pid',
      String(this.options.pid),
      action === 'install' ? '--keep-previous' : '--rollback',
      '--relaunch',
      '--result',
      resultFile(dir),
    ]
    const start = helperStart(args, env, platform)
    if (typeof start === 'string') return { outcome: 'refused', reason: start }
    const childEnv = withoutTokens(env)
    for (const name of Object.keys(childEnv)) if (name.toUpperCase() === 'WORFY_STABLE_PREBUILT') delete childEnv[name]
    if (plan.appPath !== undefined) childEnv.WORFY_STABLE_PREBUILT = plan.appPath

    // The record of the restart before this one (ticket 05 reads it): put back when this one does not start.
    let before: string | null
    let record: RestartRecord
    try {
      removeFile(resultFile(dir))
      before = existsSync(restartFile(dir)) ? readFileSync(restartFile(dir), 'utf8') : null
      const wave = action === 'install' ? this.waveBoundaryOf(plan.record.sha) : undefined
      record = { ...plan.record, cause: 'update', ...(wave === undefined ? {} : { waveBoundary: wave }), at: (this.options.now ?? (() => new Date()))().toISOString() }
      writeJsonFile(restartFile(dir), restartRecordSchema, record)
    } catch (error) {
      return { outcome: 'refused', reason: `${restartFile(dir)} could not be written (${message(error)})` }
    }
    let log: number
    try {
      log = openSync(restartLogFile(dir), 'w')
    } catch (error) {
      this.restoreRecord(before)
      return { outcome: 'refused', reason: `${restartLogFile(dir)} could not be opened (${message(error)})` }
    }
    let started: boolean
    let failure = 'node could not be started'
    try {
      // cwd is the folder of Update: a process whose working folder lies in the Stable copy would
      // keep the swap from moving it on Windows.
      const child = (this.options.spawn ?? (nodeSpawn as unknown as SpawnDetached))(start.file, start.args, {
        cwd: dir,
        env: childEnv,
        detached: true,
        windowsHide: true,
        stdio: ['ignore', log, log],
      })
      // A program that is not there shows as a missing pid; its 'error' comes later, when nobody listens.
      child.on('error', (error) => console.warn('[update] the restart helper failed', error))
      started = child.pid !== undefined
      if (child.pid !== undefined) {
        child.unref()
        this.nameHelper(record, child.pid)
      }
    } catch (error) {
      started = false
      failure = `node could not be started (${message(error)})`
    } finally {
      closeSync(log)
    }
    if (!started) {
      this.restoreRecord(before)
      return { outcome: 'refused', reason: failure }
    }
    this.quittingNow = true
    this.intent.quitting()
    this.options.quit()
    return { outcome: 'quitting' }
  }

  /**
   * What `action` would do now, or the refusal. `look`: whether something at work refuses it — as last
   * seen, or `fresh`: the Sessions, the scheduled runs and Autopilot looked at now (Autopilot is looked at only every 2 s);
   * `none` for "Restart now", which the quit's grace lets the work end for. A Canvas that is not saved, with nothing at
   * work, does not refuse a roll back: a version that cannot write it must be left all the same, and the person is asked.
   */
  private plan(action: 'install' | 'rollback', look: IdleLook): Plan | RestartAnswer {
    const { idle } = this.options
    if (look !== 'none' && !(look === 'fresh' ? idle.recheck() : idle.idle) && (action === 'install' || idle.held() === null)) return BUSY
    // Two helpers would swap the copy twice, and the second keep the new copy as the previous one.
    if (this.helperAtWork) return { outcome: 'refused', reason: 'the last restart has not ended yet: try again in a moment', temporary: true }
    const { dir } = this.options
    const state = readUpdateState(this.options.stateFile())
    // Before the look at the clone, which the build may be making anew.
    if (action === 'install' && state.build.phase === 'building') return { outcome: 'refused', reason: 'no Update is built and ready', temporary: true }
    if (!existsSync(helperScript(dir))) return { outcome: 'refused', reason: `the clone of Update has no ${helperScript(dir)}` }
    const running = this.options.running()
    const from = { sha: running.commit, version: running.version, ...(running.number === undefined ? {} : { number: running.number }) }
    if (action === 'install') {
      const { build } = state
      if (build.phase !== 'ready' || build.sha === undefined || build.version === undefined || build.appPath === undefined) return { outcome: 'refused', reason: 'no Update is built and ready' }
      if (!existsSync(build.appPath)) return { outcome: 'refused', reason: `the built app is gone: ${build.appPath}` }
      return { record: { action, version: build.version, sha: build.sha, from, harness: true }, appPath: build.appPath }
    }
    const previous = previousCopy(this.options.platform ?? process.platform, this.options.target(), readRecord(dir))
    if (previous === null) return { outcome: 'refused', reason: 'no previous version is kept' }
    return { record: { action, version: previous.version, sha: previous.commit, from, harness: true }, ...(previous.number === undefined ? {} : { number: previous.number }) }
  }

  /**
   * The Projects told to finish their Wave for the build `sha` (worfy-dev-speed ticket 07), while the wait for that
   * Update runs; undefined otherwise. After the end of the wait (`expired`) a restart is an ordinary one.
   */
  private waveBoundaryOf(sha: string): RestartRecord['waveBoundary'] {
    const wave = readUpdateState(this.options.stateFile()).waveBoundary
    return wave !== null && !wave.expired && sameCommit(wave.sha, sha) ? wave.projects : undefined
  }

  /** Adds the helper to restart.json; without it the start after only does not wait for the helper's end. */
  private nameHelper(record: RestartRecord, pid: number): void {
    try {
      writeJsonFile(restartFile(this.options.dir), restartRecordSchema, { ...record, helper: startedNow(pid) })
    } catch (error) {
      console.warn('[update] the restart helper could not be named in restart.json', error)
    }
  }

  /** Puts back the restart.json a restart that did not start replaced: removed when there was none. */
  private restoreRecord(before: string | null): void {
    const file = restartFile(this.options.dir)
    try {
      if (before === null) return removeFile(file)
      const writing = `${file}.restoring-${process.pid}`
      writeFileSync(writing, before)
      moveWhenFree(writing, file)
    } catch (error) {
      console.warn(`[update] ${file} of a restart that did not start could not be put back`, error)
    }
  }
}

function readRecord(dir: string): RestartRecord | undefined {
  return existsSync(restartFile(dir)) ? readJsonFile(restartFile(dir), restartRecordSchema) : undefined
}

/** The result file at `path` says that the copy was changed. */
function saysDone(path: string): boolean {
  try {
    return resultSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).ok
  } catch {
    return false
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Calls `run` once after `ms`; answers its cancel. */
export type RestartTimer = (run: () => void, ms: number) => () => void

const defaultTimer: RestartTimer = (run, ms) => {
  const handle = setTimeout(run, ms)
  return () => clearTimeout(handle)
}

/**
 * The pause of a wish after a temporary refusal: a minute, doubled by each one after it, up to a quarter of an hour.
 * Each try asks GitHub once, and without sign-in it answers 60 requests an hour (worfy-polish ticket 335).
 */
export const RESTART_RETRY_MS = 60_000
export const RESTART_RETRY_MAX_MS = 15 * 60_000

export interface RestartIntentOptions {
  idle: IdleSignal
  /** "Restart now"; called once nothing works. */
  restartNow: () => Promise<RestartAnswer>
  /** Hears why a wish ended without a restart, right before it ends; not when a press waits for that answer. */
  onRefused?: (reason: string) => void
  /** Hears a change of `pending`. */
  onChange?: () => void
  timer?: RestartTimer
}

/** One wish of "Restart when idle", from its press to its restart, its refusal or its cancel. */
interface Wish {
  /** The temporary refusals it met. */
  refusals: number
  /** A press waits for the answer of the restart under way, and its window shows it. */
  answered: boolean
}

/**
 * The wish of "Restart when idle": kept until nothing works, then "Restart now", once. A refusal
 * because something works again (the quiet ended while the restart was asked for) keeps it for the
 * next quiet; a temporary one keeps it too, for the first quiet after a pause; any other refusal
 * drops it, and is told (`onRefused`).
 */
export class RestartIntent {
  private wish: Wish | null = null
  private done = false
  private running: Promise<RestartAnswer> | null = null
  private unsubscribe: (() => void) | null = null
  /** The cancel of the pause that runs. */
  private pause: (() => void) | null = null
  private refusedAtQuiet: string | null = null

  constructor(private readonly options: RestartIntentOptions) {}

  get pending(): boolean {
    return this.wish !== null
  }

  /**
   * Why the last quiet the wish met did not restart worfy, temporary or not; null when it met none, or when its pause
   * ended and work holds the restart since. Kept after the end of the wish until the next one: the wait for a Wave
   * boundary knows by it that the Wave did end.
   */
  get refusal(): string | null {
    return this.refusedAtQuiet
  }

  /**
   * Keeps the wish; when all is quiet already, restarts at once and answers how that went. A refusal
   * that keeps the wish answers `waiting`.
   */
  async arm(by: 'press' | 'worfy' = 'press'): Promise<RestartAnswer> {
    if (this.done) return QUITTING
    if (this.wish === null) {
      this.wish = { refusals: 0, answered: false }
      this.refusedAtQuiet = null
      this.unsubscribe = this.options.idle.subscribe((idle) => {
        if (idle) void this.fire()
      })
      this.options.onChange?.()
    }
    const attempt = this.options.idle.idle ? this.fire() : null
    if (attempt === null) return { outcome: 'waiting' }
    if (by === 'press') this.wish.answered = true
    const answer = await attempt
    return this.pending ? { outcome: 'waiting' } : answer
  }

  cancel(): void {
    if (this.wish === null) return
    this.wish = null
    this.unsubscribe?.()
    this.unsubscribe = null
    this.pause?.()
    this.pause = null
    this.options.onChange?.()
  }

  /** worfy quits: the wish goes, and no new one is kept. */
  quitting(): void {
    this.done = true
    this.cancel()
  }

  /** The restart of the wish; the one under way when there is one, null when there is no wish or it pauses. */
  private fire(): Promise<RestartAnswer> | null {
    const { wish } = this
    if (wish === null || this.pause !== null) return null
    if (this.running === null) {
      // Taken before the restart is asked for: a change it causes on the way (the restart looks at
      // the Sessions afresh) must not start a second one.
      let settle: (answer: RestartAnswer) => void = () => undefined
      this.running = new Promise((resolve) => (settle = resolve))
      void this.attempt(wish).then((answer) => {
        this.running = null
        settle(answer)
        if (this.wish !== null) this.wish.answered = false
        // Refused because something worked, or asked for by a wish cancelled since, with a new one in its place: a
        // quiet that came back meanwhile sends no new change, so it is looked at here.
        if (this.options.idle.idle) void this.fire()
      })
    }
    return this.running
  }

  private async attempt(wish: Wish): Promise<RestartAnswer> {
    let answer: RestartAnswer
    try {
      answer = await this.options.restartNow()
    } catch (error) {
      console.warn('[update] "Restart when idle" failed', error)
      answer = { outcome: 'refused', reason: message(error) }
    }
    // Cancelled meanwhile: the answer is not about the wish there may be now.
    if (this.wish !== wish) return answer
    if (answer.outcome === 'refused') {
      if (answer.busy === true) return answer
      this.refusedAtQuiet = answer.reason
      if (answer.temporary === true) {
        this.retryLater(wish, answer.reason)
        return answer
      }
      console.warn(`[update] "Restart when idle" gave up: ${answer.reason}`)
      if (!wish.answered) this.options.onRefused?.(answer.reason)
    }
    this.cancel()
    return answer
  }

  /** Begins the pause after a temporary refusal; the first quiet after it, or the one that lasts, tries again. */
  private retryLater(wish: Wish, reason: string): void {
    const ms = Math.min(RESTART_RETRY_MS * 2 ** wish.refusals, RESTART_RETRY_MAX_MS)
    wish.refusals += 1
    console.warn(`[update] "Restart when idle" tries again in ${ms / 60_000} min: ${reason}`)
    this.pause = (this.options.timer ?? defaultTimer)(() => {
      this.pause = null
      if (this.options.idle.idle) void this.fire()
      else this.refusedAtQuiet = null
    }, ms)
  }
}
