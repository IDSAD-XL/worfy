// When a model on this computer looks for the cause of an error of worfy (worfy-insights ticket 06; ADR-0132, Amendment
// 2026-12-30). It is asked quietly and on the Limits of the person, so nothing here begins by itself: only an answer of the
// server with `diagnosis: 'local'`, which it gives to the installation of its owner alone, brings work and starts the clock
// (../service.ts).
//
// - The work is an error of a Report the server marked with `diagnose: true`, and one that came in the build that runs: the
//   sources a model reads are of that build. It is asked about once in a build. When nothing was found and the error comes
//   again, a smaller model is asked, once, and its answer is `weak`.
// - At most CALLS_A_DAY calls in 24 hours, the second ones among them. The place is taken on the disk before the call, so a
//   restart in the middle gives none back.
// - It waits while the Limits are above the threshold of the automatic calls, an Autopilot runs or more than one Session is at
//   work: once more after 30 minutes, then on the next day by UTC. After three days the error is forgotten, and so it is when
//   nobody is signed in to Claude Code. When the sources do not come, all errors wait for the next day.
//
// `insights/diagnose.json` holds the work and the times of the calls. What the packets need lies in `insights/lines.jsonl`
// (./packet.ts), the sources in `insights/source/` (./source.ts), the files of a call in `insights/run/packet/`. When the server
// asks no more, or the person turns the reports off, all of it is deleted but the times of the calls: the switch gives no new
// ones.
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
/**
 * The folder of a call, always the same one: there is one call at a time, and Claude Code may keep a record of each folder it
 * was started in.
 */
const RUN_FOLDER = 'run'
const PACKET_FOLDER = 'packet'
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
const fileSchema = z.object({
  v: z.literal(1),
  /** The times of the calls of the last 24 hours. */
  calls: z.array(z.number()),
  jobs: z.array(jobSchema),
  /** The sources of `build` did not come: nobody asks for them before `until`. */
  noSources: z.object({ build: z.number().nullable(), until: z.number() }).optional(),
})
type Kept = z.infer<typeof fileSchema>
/** The same as it is read: a job another worfy wrote may have another form, and takes neither the others nor the calls with it. */
const readSchema = fileSchema.extend({ jobs: z.array(jobSchema.nullable().catch(null)).catch([]), noSources: fileSchema.shape.noSources.catch(undefined) })

export interface CausesOptions {
  /** <data folder>/insights. */
  folder: string
  /** The number of this build. */
  build: number | null
  app: () => OutboxReport['app']
  models: { first: string; weak: string }
  oneShot: OneShot
  /** Whether nothing of the person's work stands against a call to `model` now: the Limits, Autopilot, the Sessions. */
  free: (model: string) => Promise<boolean>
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
    this.begin()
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
        const { calls } = this.state()
        if (this.today(calls).length === 0) removeFile(join(folder, DIAGNOSE_FILE))
        // Always: the file may have work that state() leaves out.
        else this.save({ v: 1, calls, jobs: [] })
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
    const kept = this.state()
    const known = new Set(kept.jobs.map(({ group }) => group.fingerprint))
    const wanted = new Set(groups.filter(({ fingerprint, diagnose }) => diagnose === true && !known.has(fingerprint)).map(({ fingerprint }) => fingerprint))
    const now = this.now()
    // The sources are those of this build. An error of another one is asked about when it comes in this one too.
    const made = report.errors.filter(({ fingerprint, lastBuild }) => wanted.has(fingerprint) && lastBuild === build).map((group): Job => ({ group, day: report.day, build, step: 'ask', since: now, next: now, waited: false }))
    if (made.length === 0) return
    this.save({ ...kept, jobs: [...kept.jobs, ...made].slice(-JOBS_MAX) })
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
    // The clock was set back: these were calls of today. Kept as they are, they would count for as long as it was ahead.
    if (this.state().calls.some((at) => at > now)) this.save({ ...this.state(), calls: this.today(this.state().calls) })
    const { calls, noSources } = this.state()
    const waiting = this.waiting()
    const old = waiting.find(({ since }) => Math.abs(now - since) >= FORGET_MS)
    if (old !== undefined) return this.forget([old], 'for three days there was no moment for it')
    // For the same reason never longer than a day.
    const waits = (until: number): boolean => until > now && until <= now + DAY_MS
    if (noSources?.build === this.options.build && waits(noSources.until)) return
    const job = waiting.find(({ next }) => !waits(next))
    if (job === undefined) return
    const today = this.today(calls)
    if (today.length >= CALLS_A_DAY) return this.change(job, { next: Math.min(...today) + DAY_MS })
    try {
      await this.lookInto(job, signal)
    } catch (error) {
      if (signal.aborted) return
      this.warn(`the search for a cause waits: ${reasonOf(error)}`)
      this.wait(job, signal)
    }
  }

  private modelOf({ step }: Job): string {
    const { first, weak } = this.options.models
    return step === 'weak' ? weak : first
  }

  /** Rejects when something that has to be known before the call cannot be read. */
  private async lookInto(job: Job, signal: AbortSignal): Promise<void> {
    if (!(await this.options.free(this.modelOf(job)))) return this.wait(job, signal)
    const signedIn = await this.options.signedIn(signal)
    if (signal.aborted) return
    if (!signedIn) return this.forget(this.waiting(), 'nobody is signed in to Claude Code')
    let sources: string
    try {
      sources = await this.options.sources(signal)
    } catch (error) {
      if (signal.aborted) return
      this.warn(`a cause is looked for tomorrow: the sources of this build did not come: ${reasonOf(error)}`)
      // For every error: each would else ask for the same ones, one a minute.
      return this.save({ ...this.state(), noSources: { build: this.options.build, until: this.nextDay() } })
    }
    await this.ask(job, sources, signal)
  }

  private async ask(job: Job, sources: string, signal: AbortSignal): Promise<void> {
    const { folder, build, oneShot } = this.options
    const { group, day } = job
    const around = new KeptLines(folder).around(group.fingerprint)
    const blocks = await this.options.blocks(around === null ? day : dayOf(around.at))
    const cleaner = await this.options.cleaner()
    if (signal.aborted) return
    // An error of before the server asked: what its Report said of it.
    const log = around?.lines ?? group.context ?? group.examples
    const packet = packetCleanedAgain({ group, log, app: this.options.app(), blocks }, cleaner)
    // The sources may have taken minutes.
    const model = this.modelOf(job)
    if (!(await this.options.free(model))) return this.wait(job, signal)
    if (signal.aborted) return
    const run = join(folder, RUN_FOLDER)
    try {
      const packetFolder = join(run, PACKET_FOLDER)
      writePacket(packetFolder, packet)
      const kept = this.state()
      this.save({ ...kept, calls: [...this.today(kept.calls), this.now()] })
      const weak = job.step === 'weak'
      const diagnosis = await askForCause({ oneShot, model, weak, folder: packetFolder, sources, packet, cleaner, build, signal })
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

  /** What diagnose.json says, without the work of another build. */
  private state(): Kept {
    if (this.kept === undefined) {
      const kept = readJsonFile(join(this.options.folder, DIAGNOSE_FILE), readSchema) ?? { v: 1, calls: [], jobs: [] }
      this.kept = { ...kept, jobs: kept.jobs.flatMap((job) => (job !== null && job.build === this.options.build ? [job] : [])) }
    }
    return this.kept
  }

  /** Throws when the disk refuses it, and nothing has changed then. */
  private save(kept: Kept): void {
    writePrivate(this.options.folder, DIAGNOSE_FILE, fileSchema, kept)
    this.kept = kept
  }

  private waiting(): Job[] {
    return this.state().jobs.filter(({ step }) => step === 'ask' || step === 'weak')
  }

  /** The three days of an error begin here when nobody looked at it yet: the person may have been told of the search days after the server asked. */
  private begin(): void {
    const now = this.now()
    try {
      const kept = this.state()
      const jobs = kept.jobs.map((job) => (job.step === 'ask' && !job.waited && job.next === job.since && job.since !== now ? { ...job, since: now, next: now } : job))
      if (jobs.some((job, index) => job !== kept.jobs[index])) this.save({ ...kept, jobs })
    } catch (error) {
      // They are forgotten sooner.
      this.warn(`that the search for causes began could not be written: ${reasonOf(error)}`)
    }
  }

  /** The calls of the last 24 hours; one of a time to come, before the clock was set back, is of now. */
  private today(calls: readonly number[]): number[] {
    const now = this.now()
    return calls.filter((at) => now - at < DAY_MS).map((at) => Math.min(at, now))
  }

  private change({ group: { fingerprint } }: Job, to: Partial<Job>): void {
    const kept = this.state()
    this.save({ ...kept, jobs: kept.jobs.map((job) => (job.group.fingerprint === fingerprint ? { ...job, ...to } : job)) })
  }

  /** Not now: once more in half an hour, and after that tomorrow. */
  private wait(job: Job, signal: AbortSignal): void {
    if (signal.aborted) return
    if (job.waited) this.tomorrow(job)
    else this.change(job, { next: this.now() + AGAIN_MS, waited: true })
  }

  private tomorrow(job: Job): void {
    this.change(job, { next: this.nextDay(), waited: false })
  }

  private nextDay(): number {
    return Date.parse(dayOf(this.now() + DAY_MS))
  }

  /** The server may ask again, with a later Report. */
  private forget(forgotten: readonly Job[], why: string): void {
    this.warn(`the cause of an error is not looked for: ${why}`)
    const kept = this.state()
    this.save({ ...kept, jobs: kept.jobs.filter((job) => !forgotten.includes(job)) })
  }

  /** Deletes a folder without holding main up. */
  private remove(folder: string): void {
    if (!existsSync(folder)) return
    const after = Promise.all([this.deleting, this.working])
    this.deleting = after.then(() => removeTreeAsync(folder)).catch((error: unknown) => this.warn(`what was kept to look for causes could not be deleted: ${reasonOf(error)}`))
  }
}
