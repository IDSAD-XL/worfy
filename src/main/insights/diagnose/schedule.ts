// When a model on this computer looks for the cause of an error of worfy (worfy-insights ticket 06; ADR-0132, Amendment
// 2026-12-30). It is asked quietly and on the Limits of the person, so nothing here begins by itself: only an answer of the
// server with `diagnosis: 'local'`, which it gives to the installation of its owner alone, brings work and starts the clock
// (../service.ts).
//
// - The work is an error of a Report the server marked with `diagnose: true`. It is asked about once in a build. When nothing
//   was found and the error comes again, a smaller model is asked, once, and its answer is `weak`.
// - At most CALLS_A_DAY calls in 24 hours, the second ones among them. The place is taken on the disk before the call, so a
//   restart in the middle gives none back.
// - It waits while the Limits are above the threshold of the automatic calls, an Autopilot runs or more than one Session is at
//   work: once more after 30 minutes, then on the next day by UTC. After three days the error is forgotten, and so it is when
//   nobody is signed in to Claude Code.
//
// `insights/diagnose.json` holds the work and the times of the calls. What the packets need lies in `insights/lines.jsonl`
// (./packet.ts), the sources in `insights/source/` (./source.ts), the folder of a call in `insights/run/<id>/`. When the server
// asks no more, or the person turns the reports off, all of it is deleted but the times of the calls: the switch gives no new
// ones.
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { errorGroupSchema, type Answer, type OutboxReport } from '../../../shared/insights/schema'
import type { Block } from '../../perf/watchdog'
import { readJsonFile } from '../../storage/json-file'
import { removeFile, removeTreeAsync } from '../../storage/remove'
import type { OneShot } from '../../vendors/one-shot'
import type { Cleaner } from '../clean'
import { reasonOf, type KeptCase } from '../collect'
import { DAY_MS, dayOf, writeDiagnosis, writePrivate } from '../outbox'
import type { CausesHere } from '../service'
import { KEPT_LINES, KeptLines, packetCleanedAgain, writePacket } from './packet'
import { askForCause } from './run'

export const CALLS_A_DAY = 3
export const AGAIN_MS = 30 * 60_000
export const FORGET_MS = 3 * DAY_MS
/** How often the clock is looked at. */
export const LOOK_MS = 60_000
/** The errors that are remembered, those that were answered too: the server may ask again before it has the answer. */
const JOBS_MAX = 100

export const DIAGNOSE_FILE = 'diagnose.json'
const RUN_FOLDER = 'run'
export const SOURCE_FOLDER = 'source'
const OWN_FILES = /^\.?diagnose\.json(?:\.unreadable-|\.[\d.]+\.tmp$)/

const buildNumber = z.int().positive().nullable()
const jobSchema = z.object({
  /** The error as it stood in the Report. */
  group: errorGroupSchema,
  /** The day of that Report. */
  day: z.iso.date(),
  build: buildNumber,
  /** `ask` and `weak` wait for their call; `watched`: nothing was found, and the error may come again; `ended`: nothing more. */
  step: z.enum(['ask', 'watched', 'weak', 'ended']),
  /** Since when the call is waited for; when it was answered. */
  since: z.number(),
  /** Not before. */
  next: z.number(),
  /** It had to wait once today: the next time it waits for tomorrow. */
  waited: z.boolean(),
})
type Job = z.infer<typeof jobSchema>
const fileSchema = z.object({ v: z.literal(1), calls: z.array(z.number()), jobs: z.array(jobSchema) })
type Kept = z.infer<typeof fileSchema>

export interface CausesOptions {
  /** <data folder>/insights. */
  folder: string
  /** The number of this build. */
  build: number | null
  app: () => OutboxReport['app']
  models: { first: string; weak: string }
  oneShot: OneShot
  /** Whether nothing of the person's work stands against a call now: the Limits, Autopilot, the Sessions. */
  free: () => Promise<boolean>
  /** Whether somebody is signed in to Claude Code, in its first account; rejects when that could not be asked. */
  signedIn: (signal: AbortSignal) => Promise<boolean>
  /** The folder with the sources of this build; rejects when they cannot be had now. */
  sources: (signal: AbortSignal) => Promise<string>
  /** Cleans by the names known now; rejects while they cannot be read. */
  cleaner: () => Promise<Cleaner>
  /** What blocked the main thread on `day`. */
  blocks: (day: string) => Promise<readonly Block[]>
  /** Told that a Diagnosis waits in `outbox/`. */
  written: () => void
  now?: () => number
  warn?: (message: string) => void
}

export class Causes implements CausesHere {
  private readonly now: () => number
  private readonly warn: (message: string) => void
  private kept: Kept | undefined
  private lines: KeptLines | undefined
  private timer: NodeJS.Timeout | undefined
  /** Ends what goes on; undefined while the server does not ask this computer. */
  private abort: AbortController | undefined
  private working: Promise<void> | undefined
  /** The deletion that goes on: nothing begins before its end. */
  private deleting: Promise<void> = Promise.resolve()

  constructor(private readonly options: CausesOptions) {
    this.now = options.now ?? Date.now
    this.warn = options.warn ?? ((message) => console.warn(`[insights] ${message}`))
  }

  start(): void {
    if (this.abort !== undefined) return
    this.abort = new AbortController()
    this.lines = new KeptLines(this.options.folder)
    // Of a worfy that ended in the middle of a call.
    this.remove(join(this.options.folder, RUN_FOLDER))
    this.timer = setInterval(() => void this.look(), LOOK_MS)
    this.timer.unref()
  }

  stop(): void {
    clearInterval(this.timer)
    this.abort?.abort()
    this.abort = undefined
    this.lines = undefined
  }

  drop(): void {
    this.stop()
    const { folder } = this.options
    // On the computers the server never asked nothing is there, and nothing is made.
    if (!existsSync(folder)) return
    try {
      if (this.kept !== undefined || existsSync(join(folder, DIAGNOSE_FILE))) {
        const { calls, jobs } = this.state()
        if (this.today(calls).length === 0) removeFile(join(folder, DIAGNOSE_FILE))
        else if (jobs.length > 0) this.save({ v: 1, calls, jobs: [] })
        this.kept = undefined
      }
      for (const name of readdirSync(folder)) if (KEPT_LINES.test(name) || OWN_FILES.test(name)) removeFile(join(folder, name))
    } catch (error) {
      this.warn(`what was kept to look for causes could not be deleted: ${reasonOf(error)}`)
    }
    for (const name of [RUN_FOLDER, SOURCE_FOLDER]) this.remove(join(folder, name))
  }

  take(report: OutboxReport, { diagnosis, groups }: Answer): void {
    if (diagnosis !== 'local') return
    const { build } = this.options
    const { calls, jobs } = this.state()
    const known = new Set(jobs.map(({ group }) => group.fingerprint))
    const wanted = groups.filter(({ fingerprint, diagnose }) => diagnose === true && !known.has(fingerprint)).map(({ fingerprint }) => fingerprint)
    const now = this.now()
    const made = report.errors.flatMap((group): Job[] => (wanted.includes(group.fingerprint) ? [{ group, day: report.day, build, step: 'ask', since: now, next: now, waited: false }] : []))
    if (made.length === 0) return
    this.save({ v: 1, calls, jobs: [...jobs, ...made].slice(-JOBS_MAX) })
  }

  /** A case of an error, as ../collect.ts cleaned it. */
  keep(kept: KeptCase): void {
    if (this.lines === undefined) return
    this.lines.add(kept)
    try {
      const job = this.state().jobs.find(({ group, step }) => step === 'watched' && group.fingerprint === kept.fingerprint)
      if (job !== undefined && kept.at > job.since) this.change(job, { step: 'weak', since: this.now(), next: this.now(), waited: false })
    } catch (error) {
      // The count of the errors goes on.
      this.warn(`that an error came again could not be written: ${reasonOf(error)}`)
    }
  }

  /** Does one piece of the work, if one may be done now; one at a time. Never rejects. */
  look(): Promise<void> {
    if (this.abort === undefined) return Promise.resolve()
    const { signal } = this.abort
    this.working ??= this.deleting
      .then(() => this.work(signal))
      .catch((error: unknown) => this.warn(`the search for a cause stopped short: ${reasonOf(error)}`))
      .finally(() => (this.working = undefined))
    return this.working
  }

  private async work(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return
    const now = this.now()
    const waiting = this.state().jobs.filter(({ step }) => step === 'ask' || step === 'weak')
    const old = waiting.find(({ since }) => Math.abs(now - since) >= FORGET_MS)
    if (old !== undefined) return this.forget(old, 'for three days there was no moment for it')
    // The clock may have been set back: never longer than a day.
    const job = waiting.find(({ next }) => next <= now || next > now + DAY_MS)
    if (job === undefined) return
    const calls = this.today(this.state().calls)
    if (calls.length >= CALLS_A_DAY) return this.change(job, { next: Math.min(...calls) + DAY_MS })
    if (!(await this.options.free())) return this.wait(job, signal)
    let signedIn: boolean
    try {
      signedIn = await this.options.signedIn(signal)
    } catch {
      return this.wait(job, signal)
    }
    if (signal.aborted) return
    if (!signedIn) return this.forget(job, 'nobody is signed in to Claude Code')
    let sources: string
    try {
      sources = await this.options.sources(signal)
    } catch (error) {
      if (signal.aborted) return
      this.warn(`a cause is looked for tomorrow: the sources of this build did not come: ${reasonOf(error)}`)
      return this.tomorrow(job)
    }
    await this.ask(job, sources, signal)
  }

  private async ask(job: Job, sources: string, signal: AbortSignal): Promise<void> {
    const { folder, build, models, oneShot } = this.options
    const { group, day } = job
    const around = new KeptLines(folder).around(group.fingerprint)
    const blocks = await this.options.blocks(around === null ? day : dayOf(around.at))
    let cleaner: Cleaner
    try {
      cleaner = await this.options.cleaner()
    } catch (error) {
      this.warn(`the search for a cause waits: ${reasonOf(error)}`)
      return this.wait(job, signal)
    }
    if (signal.aborted) return
    // An error of before the server asked: what its Report said of it.
    const log = around?.lines ?? group.context ?? group.examples
    const packet = packetCleanedAgain({ group, log, app: this.options.app(), blocks }, cleaner)
    const run = join(folder, RUN_FOLDER, randomUUID())
    try {
      const packetFolder = join(run, 'packet')
      writePacket(packetFolder, packet)
      // The sources may have taken minutes.
      if (!(await this.options.free())) return this.wait(job, signal)
      if (signal.aborted) return
      const { calls, jobs } = this.state()
      this.save({ v: 1, calls: [...this.today(calls), this.now()], jobs })
      const weak = job.step === 'weak'
      const diagnosis = await askForCause({ oneShot, model: weak ? models.weak : models.first, weak, folder: packetFolder, sources, packet, cleaner, build, signal })
      if (signal.aborted) return
      writeDiagnosis(join(folder, 'outbox'), diagnosis, this.now())
      this.change(job, { step: weak || diagnosis.outcome === 'cause' ? 'ended' : 'watched', since: this.now() })
      this.options.written()
    } catch (error) {
      if (signal.aborted) return
      // Without the message: it may be of the model, or name a folder.
      this.warn(`a cause is looked for again tomorrow, the call failed: ${reasonOf(error)}`)
      this.tomorrow(job)
    } finally {
      await removeTreeAsync(run).catch((error: unknown) => this.warn(`the folder of a call could not be deleted: ${reasonOf(error)}`))
    }
  }

  // ---- the work and the calls ----

  /** What diagnose.json says, for the build that runs: of another build only what still waits for its first call goes on. */
  private state(): Kept {
    if (this.kept === undefined) {
      const { calls, jobs } = readJsonFile(join(this.options.folder, DIAGNOSE_FILE), fileSchema) ?? { calls: [], jobs: [] }
      const { build } = this.options
      this.kept = { v: 1, calls, jobs: jobs.flatMap((job) => (job.build === build ? [job] : job.step === 'ask' ? [{ ...job, build }] : [])) }
    }
    return this.kept
  }

  /** Throws when the disk refuses it, and nothing has changed then. */
  private save(kept: Kept): void {
    writePrivate(this.options.folder, DIAGNOSE_FILE, fileSchema, kept)
    this.kept = kept
  }

  /** The calls of the last 24 hours; the clock may have been set back. */
  private today(calls: readonly number[]): number[] {
    const now = this.now()
    return calls.filter((at) => Math.abs(now - at) < DAY_MS)
  }

  private change({ group: { fingerprint } }: Job, to: Partial<Job>): void {
    const { calls, jobs } = this.state()
    this.save({ v: 1, calls, jobs: jobs.map((job) => (job.group.fingerprint === fingerprint ? { ...job, ...to } : job)) })
  }

  /** Not now: once more in half an hour, and after that tomorrow. */
  private wait(job: Job, signal: AbortSignal): void {
    if (signal.aborted) return
    if (job.waited) this.tomorrow(job)
    else this.change(job, { next: this.now() + AGAIN_MS, waited: true })
  }

  private tomorrow(job: Job): void {
    this.change(job, { next: Date.parse(dayOf(this.now() + DAY_MS)), waited: false })
  }

  /** The server may ask again, with a later Report. */
  private forget(job: Job, why: string): void {
    this.warn(`the cause of an error is not looked for: ${why}`)
    const { calls, jobs } = this.state()
    this.save({ v: 1, calls, jobs: jobs.filter(({ group }) => group.fingerprint !== job.group.fingerprint) })
  }

  /** Deletes a folder without holding main up. */
  private remove(folder: string): void {
    if (!existsSync(folder)) return
    const after = Promise.all([this.deleting, this.working])
    this.deleting = after.then(() => removeTreeAsync(folder)).catch((error: unknown) => this.warn(`what was kept to look for causes could not be deleted: ${reasonOf(error)}`))
  }
}
