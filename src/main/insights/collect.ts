// The collector of the daily Report (worfy-insights ticket 02): it counts the errors of worfy by their fingerprint through
// the day, and once the day by UTC is over writes one Report of them into `insights/outbox/`. Nothing here sends anything.
//
// It counts too how often a person used each Feature (./usage/count.ts), and has the merged lines of the day from
// ./usage/merged.ts (ticket 03).
//
// What it takes: the records of app.log as they are written, the ends of Autopilot runs, and, when the day closes, the
// lines of that day in process-gone.jsonl and main-thread.log.
//
// - The count of the day lies in memory and in `insights/day.json`, written at most once a minute and at the quit, so
//   neither a restart nor a rotation of app.log changes it. The id of the Report is given with the day: a close that was
//   cut off and is done again writes the same file.
// - A record is cleaned before it is counted, so day.json holds no more of a text than the Report will. Until then it is
//   in memory only, for a minute at most: the cleaning asks git for the names of the branches as they are now. The first
//   round asks for the names even with nothing to clean: a Project may leave the list before its name is in the log.
// - The lines of the log around an error the server asks about are kept as they are cleaned, the last of them in memory and
//   those of the error with its count. app.log itself is never read: a name in a line of an earlier worfy may be known no more.
// - Each case of an error is told to `keep`, cleaned, with the time it came: ./diagnose/packet.ts keeps them for a model on this
//   computer, where the server asked for one (ticket 06).
// - A day that closes is counted into ./fixed/store.ts too: how often each error came here, for the toast «Fixed: …» (ticket 11).
// - What cannot be cleaned is left out: its text goes nowhere, and app.log says so without quoting it. An Autopilot stop,
//   a process that ended and a block of the main thread carry only words of worfy's own and need no cleaning.
import { hash as nodeHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate as turn } from 'node:timers/promises'
import { z } from 'zod'
import { autopilotStop, fingerprintOf, FINGERPRINT_RULES, isErrorStop, logError, mainThreadBlocks, processGone, type ErrorIdentity } from '../../shared/insights/fingerprint'
import { CONTEXT_LINES_MAX, errorGroupSchema, ERRORS_MAX, EXAMPLES_MAX, FEATURE_IDS, fingerprintSchema, LABEL_MAX, outboxReportSchema, TEXT_MAX, type FeatureId, type OutboxReport } from '../../shared/insights/schema'
import type { AppLogRecord } from '../diagnostics/app-log'
import { parseProcessGoneLine } from '../diagnostics/process-gone'
import { blockLogFiles, parseBlockLine, runLabelled, type Block } from '../perf/watchdog'
import { readJsonFile, setAside } from '../storage/json-file'
import { parseJsonText } from '../storage/json-text'
import { moveWhenFree, sharedWait } from '../storage/move'
import { Cleaner, type PrivateNames } from './clean'
import { countCases } from './fixed/store'
import { DAY_MS, dayOf, OUTBOX_DAYS, writePrivate, writeReport } from './outbox'
import type { UseCounter } from './usage/count'

export const DAY_FILE = 'day.json'
/** The least time between two writes of the count, and between two rounds of cleaning. */
export const WRITE_EVERY_MS = 60_000
/** How long the first record after a quiet minute waits for those that come with it. */
const GATHER_MS = 1_000
/** The most different records that wait to be cleaned; more in one minute are left out. */
const WAITING_MAX = 500
/** The most of them with one label: an error with a number in it is another text each time. */
export const WAITING_OF_LABEL_MAX = 100
/** The most different errors of a day that are kept; the Report takes ERRORS_MAX of them. */
const GROUPS_MAX = 500
/** How long the cleaning goes on before other work of main gets its turn, and how long the quit waits for it. */
const TURN_MS = 20
const CLEAN_AT_QUIT_MS = 1_000

/** The most different things of one day that are counted once each. */
export const ONCE_MAX = 1_000
/**
 * How long a day that is over waits for GitHub's first answer, before it closes without the merged lines. By the clock of the
 * computer, over the quits of worfy too: one that never runs so long closes the day at its next start.
 */
export const MERGED_WAIT_MS = 5 * 60_000

const buildNumber = z.int().positive().nullable()
// A field of a later worfy is passed over, and one an earlier worfy did not write has its default: the count goes on.
const countedGroupSchema = z.object(errorGroupSchema.shape)
const countedDaySchema = z.object({
  day: z.iso.date(),
  /** The id of the Report. */
  id: z.uuid(),
  firstBuild: buildNumber,
  lastBuild: buildNumber,
  unlabelled: z.int().nonnegative(),
  groups: z.array(countedGroupSchema),
  usage: z.partialRecord(z.enum(FEATURE_IDS), z.int().nonnegative()).default({}),
  /** What was counted once already, as a hash made with the id of the day: the names of it are nowhere. */
  once: z.array(fingerprintSchema).default([]),
  /** What the logs say of the time before this is left out: the person was not told yet, or had turned the reports off. */
  since: z.number().default(0),
})
const dayFileSchema = z.object({
  v: z.literal(1),
  days: z.array(countedDaySchema),
  /** The last day whose Report was written: it gets no second one when the clock is set back over midnight. */
  closed: z.iso.date().nullable(),
  /** Since when the days that are over wait for GitHub's first answer; null while none does. */
  mergedAsked: z.number().nullable().default(null),
})
type CountedDay = z.infer<typeof countedDaySchema>
type CountedGroup = z.infer<typeof countedGroupSchema>

/**
 * The highest build each error came in, of the days that are not closed yet: as day.json has them, a minute behind at most, and
 * without what is read of the logs as a day closes.
 */
export function openBuilds(folder: string): Map<string, number> {
  const builds = new Map<string, number>()
  for (const { groups } of readJsonFile(join(folder, DAY_FILE), dayFileSchema)?.days ?? []) {
    for (const { fingerprint, firstBuild, lastBuild } of groups) builds.set(fingerprint, Math.max(builds.get(fingerprint) ?? 0, firstBuild ?? 0, lastBuild ?? 0))
  }
  return builds
}

/** The merged lines of the days that are over (./usage/merged.ts). */
export interface MergedLines {
  /** Counts what was merged from `since` on up to the end of the last of `days`, the oldest first. False: GitHub has not answered for some Project yet. */
  count(days: readonly string[], since: number): Promise<boolean>
  of(day: string): OutboxReport['code']
  /** Writes nothing any more, however long a count still runs. */
  drop?(): void
}

export interface CollectorOptions {
  /** <data folder>/insights. */
  folder: string
  /** <data folder>/diagnostics, with app.log and main-thread.log. */
  diagnostics: string
  /** process-gone.jsonl. */
  processGone: string
  /** Where the code of this worfy lies. */
  appFolder: string
  app: () => OutboxReport['app']
  names: () => Promise<PrivateNames>
  /** The same at once, for the quit. */
  namesNow: () => PrivateNames
  /** The fingerprints the server wants lines of the log for (./service.ts). */
  wantContext?: () => readonly string[]
  /** Told of each case of an error (./diagnose/packet.ts). */
  keep?: (kept: KeptCase) => void
  /** Without it a Report has no merged lines. */
  merged?: MergedLines
  now?: () => number
  warn?: (message: string) => void
}

const sha256 = (text: string): string => nodeHash('sha256', text, 'hex')
const numberOfBuild = (build: unknown): number | null => (/^[1-9]\d{0,8}$/.test(String(build)) ? Number(build) : null)
const cut = (text: string): string => text.slice(0, TEXT_MAX)
/** What a record says behind its label, which is worfy's own whatever a Project is called. */
const behindLabel = ({ label, text }: AppLogRecord): string => text.slice(label.length + 2).trimStart()

/** One record that waits to be cleaned, and how often it came. */
interface Waiting {
  record: AppLogRecord
  count: number
  firstBuild: number | null
}

/** What Electron calls a kind of process and a reason; process-gone.ts writes no other words. */
const WORD_OF_ELECTRON = /^[\w ?.-]{1,80}$/

/** A file as text; empty when it cannot be read: a log that is not there has no lines. */
const textOf = (file: string): Promise<string> => readFile(file, 'utf8').catch(() => '')

/** What a label of the main thread's log may be, a name of code: a channel, a timer. */
export const BLOCK_LABEL = /^[\w:.-]{1,80}$/

/** A record as a Report may show it: its lines, cleaned. */
interface CleanedRecord {
  at: number
  lines: readonly string[]
}
/** A case of an error, with the lines worfy may tell of it. */
export interface KeptCase extends CleanedRecord {
  fingerprint: string
}

/** At most `max` lines around `records[place]`: what came before it is worth more than what came after. */
export function linesAround(records: readonly CleanedRecord[], place: number, max = CONTEXT_LINES_MAX): string[] {
  const lines = records[place]!.lines.slice(0, max)
  const room = max - lines.length
  const after = records.slice(place + 1).flatMap((record) => record.lines).slice(0, Math.floor(room / 4))
  const before = records.slice(0, place).flatMap((record) => record.lines)
  return [...before.slice(Math.max(0, before.length - (room - after.length))), ...lines, ...after]
}

export class Collector implements UseCounter {
  private readonly now: () => number
  private readonly warn: (message: string) => void
  private readonly days: CountedDay[]
  private closed: string | null
  private readonly waiting = new Map<string, Waiting>()
  /** What the log was told already, by day: each once. */
  private readonly said = new Set<string>()
  private changed = false
  /** Whether the names were read once. */
  private asked = false
  private lastRound = -Infinity
  /** As in day.json. */
  private mergedAsked: number | null
  private timer: NodeJS.Timeout | undefined
  private round: Promise<void> | undefined
  private stopped = false
  /** When a count without a day.json began: `since` of its days. */
  private readonly since: number
  /** The last records of this process and those of the round, cleaned; and the errors of the round. */
  private readonly recent: CleanedRecord[] = []
  private readonly around = new Map<CountedGroup, CleanedRecord>()

  constructor(private readonly options: CollectorOptions) {
    this.now = options.now ?? Date.now
    this.warn = options.warn ?? ((message) => console.warn(`[insights] ${message}`))
    const written = this.read(join(options.folder, DAY_FILE))
    this.days = written?.days ?? []
    this.since = written === undefined ? this.now() : 0
    this.closed = written?.closed ?? null
    this.mergedAsked = written?.mergedAsked ?? null
    this.bringBack()
  }

  /** What day.json says. One the system goes on refusing is set aside like one that does not parse, and the count begins anew. */
  private read(file: string): z.infer<typeof dayFileSchema> | undefined {
    // One for all the moves: main stands still meanwhile.
    const wait = sharedWait()
    let refused: unknown
    try {
      return readJsonFile(file, dayFileSchema, { again: true, wait })
    } catch (error) {
      refused = error
    }
    try {
      const aside = setAside(file, new Date(this.now()), wait)
      // The move may have waited until the other program let go of a whole file.
      const kept = dayFileSchema.parse(parseJsonText(readFileSync(aside, 'utf8')))
      try {
        moveWhenFree(aside, file, { wait })
      } catch {
        // It stays aside, and the next write of the count has all of it.
      }
      return kept
    } catch {
      // Not moved: the next write of the count replaces it, or says that it could not. Moved, and still not to be read: it stays aside.
    }
    this.warn(`${DAY_FILE} could not be read, and the count begins anew: ${reasonOf(refused)}`)
    return undefined
  }

  /** A clock that was ahead and was put right: nothing that comes from now on is of the time before the count. */
  private bringBack(): void {
    const now = this.now()
    for (const day of this.days) {
      if (day.since <= now) continue
      day.since = now
      this.changed = true
    }
  }

  /** The start of worfy and each look at the clock: today has its count, and the days before it are to be closed. */
  look(): void {
    if (this.stopped) return
    this.bringBack()
    this.today(this.now())
    if (this.changed || !this.asked || this.over().length > 0) this.plan()
  }

  private over(): CountedDay[] {
    const today = dayOf(this.now())
    return this.days.filter(({ day }) => day < today)
  }

  /** A record of app.log. Its text only waits here. */
  take(record: AppLogRecord): void {
    // Its own lines would come back to it in a circle.
    if (this.stopped || record.label === 'insights') return
    const unlabelled = record.label === 'app-log' ? /^\[app-log\] unlabelled: (\d{1,9})$/.exec(record.text)?.[1] : undefined
    if (unlabelled !== undefined) {
      this.today(record.at).unlabelled += Number(unlabelled)
      this.changed = true
    } else {
      const key = JSON.stringify([dayOf(record.at), record.label, record.text])
      const waits = this.waiting.get(key)
      if (waits !== undefined) this.waiting.set(key, { ...waits, record, count: waits.count + 1 })
      else if (this.waiting.size < WAITING_MAX && this.waitingOf(record.label) < WAITING_OF_LABEL_MAX) this.waiting.set(key, { record, count: 1, firstBuild: numberOfBuild(record.build) })
      else this.sayOnce('too many different errors in a minute: some are not in the report')
    }
    this.plan()
  }

  private waitingOf(label: string): number {
    let count = 0
    for (const { record } of this.waiting.values()) if (record.label === label) count += 1
    return count
  }

  /** The end of an Autopilot run, by the reason of its journal line. */
  takeStop(reason: string, at: number): void {
    if (this.stopped || !isErrorStop(reason)) return
    const { build } = this.options.app()
    this.add(this.today(at), autopilotStop(reason), { count: 1, firstBuild: build, lastBuild: build, example: `stopped: ${reason}` }, at)
    this.plan()
  }

  /** A person used `feature`; `once` as in UseCounter. */
  use(feature: FeatureId, once?: string): void {
    if (this.stopped) return
    const day = this.today(this.now())
    if (once === 'day') {
      if (day.usage[feature] !== undefined) return
    } else if (once !== undefined) {
      const key = sha256(JSON.stringify([day.id, feature, once])).slice(0, 16)
      if (day.once.includes(key) || day.once.length === ONCE_MAX) return
      day.once.push(key)
    }
    day.usage[feature] = (day.usage[feature] ?? 0) + 1
    this.changed = true
    this.plan()
  }

  /** The person turned the reports off: the count goes with its files, which are deleted by the caller, and none is written any more. */
  drop(): void {
    this.stopped = true
    clearTimeout(this.timer)
    this.waiting.clear()
    this.options.merged?.drop?.()
  }

  /** The quit: what waits is counted at once, and the count written. */
  stop(): void {
    if (this.stopped) return
    this.stopped = true
    clearTimeout(this.timer)
    // Its files may be deleted later, while git still answers: what it did not write is counted again at the next start.
    this.options.merged?.drop?.()
    // What is counted already, before git is asked: the system may end worfy while it answers.
    this.save()
    if (this.waiting.size === 0) return
    try {
      const cleaner = this.cleaner(this.options.namesNow())
      const until = performance.now() + CLEAN_AT_QUIT_MS
      for (const waits of this.waiting.values()) {
        if (performance.now() > until) {
          this.sayOnce('some errors of the last minute are not in the report: there was no time to clean them')
          break
        }
        this.count(waits, cleaner)
      }
    } catch (error) {
      this.sayOnce(`errors of the last minute are not in the report: ${reasonOf(error)}`)
    }
    this.keepLines()
    this.save()
  }

  // ---- the count ----

  /** The count of the day of `at`; a new one begins with it. */
  private today(at: number): CountedDay {
    const day = dayOf(at) === this.closed ? dayOf(at + DAY_MS) : dayOf(at)
    const { build } = this.options.app()
    let counted = this.days.find((each) => each.day === day)
    if (counted === undefined) {
      counted = { day, id: randomUUID(), firstBuild: build, lastBuild: build, unlabelled: 0, groups: [], usage: {}, once: [], since: this.since }
      this.days.push(counted)
      this.changed = true
    }
    if (counted.lastBuild !== build) {
      counted.lastBuild = build
      this.changed = true
    }
    return counted
  }

  /** `at`: when the last of these cases came, with the `lines` of it when they are more than the example. */
  private add(
    day: CountedDay,
    identity: ErrorIdentity,
    seen: { count: number; firstBuild: number | null; lastBuild: number | null; example: string },
    at: number,
    lines?: readonly string[],
  ): CountedGroup | undefined {
    this.changed = true
    const fingerprint = fingerprintOf(identity, sha256)
    const example = cut(seen.example)
    this.options.keep?.({ at, fingerprint, lines: lines ?? [`${new Date(at).toISOString()} ${seen.lastBuild ?? '-'} ${identity.kind} ${example}`] })
    const group = day.groups.find((each) => each.fingerprint === fingerprint)
    if (group === undefined) {
      if (day.groups.length === GROUPS_MAX) return undefined
      const { kind, label, template, functions } = identity
      const made: CountedGroup = {
        fingerprint,
        rules: FINGERPRINT_RULES,
        kind,
        label: label.slice(0, LABEL_MAX),
        template,
        functions,
        count: seen.count,
        firstBuild: seen.firstBuild,
        lastBuild: seen.lastBuild,
        examples: [example],
      }
      day.groups.push(made)
      return made
    }
    group.count += seen.count
    group.lastBuild = seen.lastBuild
    if (group.examples.length < EXAMPLES_MAX && !group.examples.includes(example)) group.examples.push(example)
    return group
  }

  private cleaner(names: PrivateNames): Cleaner {
    return new Cleaner(names, this.options.appFolder)
  }

  /** Cleans and counts one record; one that cannot be cleaned is left out. */
  private count({ record, count, firstBuild }: Waiting, cleaner: Cleaner): void {
    let error: ErrorIdentity
    let example: string
    let cleaned: CleanedRecord
    try {
      const { text, key } = cleaner.clean(behindLabel(record))
      error = logError(record.label, text, key)
      // The record was cleaned whole: a key in it may go over several lines.
      const [first = '', ...more] = text.split('\n')
      example = `[${record.label}] ${first}`
      cleaned = { at: record.at, lines: [`${new Date(record.at).toISOString()} ${record.build} ${record.level} ${example}`, ...more.map((line) => `  ${line}`)].slice(0, CONTEXT_LINES_MAX).map(cut) }
    } catch {
      this.sayOnce('an error was left out of the report: its text could not be cleaned')
      return
    }
    const group = this.add(this.today(record.at), error, { count, firstBuild, lastBuild: numberOfBuild(record.build), example }, record.at, cleaned.lines)
    this.recent.push(cleaned)
    if (group !== undefined && (this.around.get(group)?.at ?? -Infinity) <= record.at) this.around.set(group, cleaned)
  }

  /** The end of a round: keeps the lines around the errors of it the server asks about, and of all lines only the last. */
  private keepLines(): void {
    const wanted = this.options.wantContext?.() ?? []
    this.recent.sort((a, b) => a.at - b.at)
    for (const [group, record] of this.around) if (wanted.includes(group.fingerprint)) group.context = linesAround(this.recent, this.recent.indexOf(record))
    this.around.clear()
    this.recent.splice(0, Math.max(0, this.recent.length - CONTEXT_LINES_MAX))
  }

  // ---- the rounds ----

  private plan(): void {
    if (this.timer !== undefined || this.round !== undefined || this.stopped) return
    // The clock may have been set back: never longer than one minute.
    const wait = Math.min(WRITE_EVERY_MS, this.lastRound + WRITE_EVERY_MS - this.now())
    this.timer = setTimeout(() => void this.runRound(), Math.max(GATHER_MS, wait))
    this.timer.unref()
  }

  /** One round at a time: cleans what waits, closes the days that are over, writes the count. Never rejects. */
  private runRound(): Promise<void> {
    this.round ??= this.doRound()
      .catch((error: unknown) => this.sayOnce(`the count of errors stopped short: ${reasonOf(error)}`))
      .finally(() => {
        this.round = undefined
        // A day that waits for GitHub is looked at each minute.
        if (this.waiting.size > 0 || this.changed || (this.mergedAsked !== null && this.over().length > 0)) this.plan()
      })
    return this.round
  }

  private async doRound(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    this.lastRound = this.now()
    const over = this.over()
    let names: PrivateNames | null = null
    if (this.waiting.size > 0 || !this.asked) {
      try {
        names = await this.options.names()
        this.asked = true
      } catch (error) {
        this.sayOnce(`errors wait to be counted: ${reasonOf(error)}`)
      }
    }
    if (names !== null && !this.stopped) await this.countWaiting(this.cleaner(names))
    if (this.stopped) return
    this.keepLines()
    if (over.length > 0 && !(await this.countMerged(over)) && !this.stopped) return this.save()
    const yesterday = dayOf(this.now() - DAY_MS)
    for (const day of over) {
      if (this.stopped) return
      // Errors of that day still wait for the names: it stays open for one more day at most.
      const wait = [...this.waiting].filter(([, { record }]) => dayOf(record.at) === day.day)
      if (wait.length > 0 && day.day >= yesterday) continue
      for (const [key] of wait) this.waiting.delete(key)
      await this.close(day)
    }
    if (!this.stopped) this.save()
  }

  /** The merged lines of the days that are over; false while the days are to wait for them. */
  private async countMerged(over: readonly CountedDay[]): Promise<boolean> {
    const { merged } = this.options
    if (merged === undefined) return true
    // Written before git is asked: however worfy ends meanwhile, the wait goes on from here.
    if (this.mergedAsked === null) {
      this.mergedAsked = this.now()
      this.changed = true
      this.save()
    }
    try {
      if (!(await runLabelled('insights.merged', () => merged.count(over.map(({ day }) => day).sort(), Math.min(...over.map(({ since }) => since)))))) {
        // The clock may have been set back.
        if (Math.abs(this.now() - this.mergedAsked) < MERGED_WAIT_MS) return false
      }
    } catch (error) {
      this.sayOnce(`the merged lines were not counted: ${reasonOf(error)}`)
    }
    this.mergedAsked = null
    this.changed = true
    return true
  }

  private async countWaiting(cleaner: Cleaner): Promise<void> {
    let since = performance.now()
    for (const [key, waits] of this.waiting) {
      this.waiting.delete(key)
      this.count(waits, cleaner)
      if (performance.now() - since < TURN_MS) continue
      await turn()
      if (this.stopped) return
      since = performance.now()
    }
  }

  private save(): void {
    if (!this.changed) return
    try {
      writePrivate(this.options.folder, DAY_FILE, dayFileSchema, { v: 1, days: this.days.slice(-OUTBOX_DAYS), closed: this.closed, mergedAsked: this.mergedAsked })
      this.changed = false
    } catch (error) {
      this.sayOnce(`the count of errors could not be written: ${reasonOf(error)}`)
    }
  }

  /** Says `message` once a day; none quotes a text. */
  private sayOnce(message: string): void {
    const key = `${dayOf(this.now())} ${message}`
    if (this.said.has(key)) return
    this.said.add(key)
    this.warn(message)
  }

  // ---- the end of a day ----

  /** Writes the Report of `day` and forgets the day; one the disk refuses is tried again. */
  private async close(day: CountedDay): Promise<void> {
    const { report, groups } = await this.reportOf(day)
    // The quit wrote the count meanwhile: the next start closes the day.
    if (this.stopped) return
    const checked = outboxReportSchema.safeParse(report)
    if (checked.success) {
      try {
        writeReport(join(this.options.folder, 'outbox'), checked.data, this.now())
      } catch (error) {
        this.sayOnce(`the report could not be written: ${reasonOf(error)}`)
        return
      }
    } else {
      this.warn(`the report was not written: ${checked.error.issues[0]?.path.join('.') ?? ''}`)
    }
    try {
      // Whatever becomes of the Report: the person had these errors.
      countCases(this.options.folder, { id: day.id, day: day.day, groups }, this.now())
    } catch (error) {
      this.sayOnce(`the errors of a day were not counted for the person: ${reasonOf(error)}`)
    }
    this.days.splice(this.days.indexOf(day), 1)
    this.closed = day.day
    this.changed = true
  }

  /** The Report of a day, and all its errors: the Report has the most frequent ones. */
  private async reportOf(counted: CountedDay): Promise<{ report: OutboxReport; groups: readonly CountedGroup[] }> {
    // A copy: a Report that could not be written is made anew, and nothing is counted twice.
    const day = structuredClone(counted)
    this.addProcessGone(day, await textOf(this.options.processGone))
    this.addBlocks(day, await Promise.all(blockLogFiles(this.options.diagnostics).map(textOf)))
    const wanted = this.options.wantContext?.() ?? []
    const errors = day.groups.sort((a, b) => b.count - a.count).slice(0, ERRORS_MAX)
    for (const group of errors) if (!wanted.includes(group.fingerprint)) delete group.context
    const none = { code: 0, tests: 0, docs: 0 }
    const code = this.options.merged?.of(day.day) ?? { added: { ...none }, deleted: { ...none }, branches: 0, tickets: 0 }
    const report: OutboxReport = {
      v: 1,
      id: day.id,
      day: day.day,
      app: this.options.app(),
      errors,
      unlabelled: day.unlabelled,
      usage: day.usage,
      code,
    }
    return { report, groups: day.groups }
  }

  private addProcessGone(day: CountedDay, log: string): void {
    for (const line of log.split(/\r?\n/)) {
      const gone = parseProcessGoneLine(line)
      const at = gone === null ? NaN : Date.parse(gone.time)
      if (gone === null || Number.isNaN(at) || at < day.since || dayOf(at) !== day.day || !WORD_OF_ELECTRON.test(gone.process) || !WORD_OF_ELECTRON.test(gone.reason)) continue
      const identity = processGone(gone.process, gone.reason)
      const build = gone.build === undefined ? day.lastBuild : numberOfBuild(gone.build)
      const example = `${gone.process}: ${gone.reason}, exit code ${gone.exitCode ?? 'unknown'}`
      if (identity !== null) this.add(day, identity, { count: 1, firstBuild: build, lastBuild: build, example }, at)
    }
  }

  private addBlocks(day: CountedDay, logs: readonly string[]): void {
    const byLabel = new Map<string, Block[]>()
    for (const line of logs.flatMap((log) => log.split(/\r?\n/))) {
      const block = line.startsWith(day.day) ? parseBlockLine(line) : null
      // Anything else is no block of worfy's.
      if (block === null || block.at < day.since || !BLOCK_LABEL.test(block.label)) continue
      byLabel.set(block.label, [...(byLabel.get(block.label) ?? []), block])
    }
    for (const [label, blocks] of byLabel) {
      const lengths = blocks.map(({ ms }) => ms)
      const identity = mainThreadBlocks(label, lengths)
      if (identity === null) continue
      const [first, last] = [blocks.reduce((a, b) => (b.at < a.at ? b : a)), blocks.reduce((a, b) => (b.at > a.at ? b : a))]
      const firstBuild = first.build === undefined ? day.firstBuild : numberOfBuild(first.build)
      const lastBuild = last.build === undefined ? day.lastBuild : numberOfBuild(last.build)
      this.add(day, identity, { count: lengths.length, firstBuild, lastBuild, example: `the longest took ${Math.max(...lengths)} ms` }, last.at)
    }
  }
}

/** Why something failed, in words of worfy or a code of the system: a message may quote a path or a text. */
export function reasonOf(error: unknown): string {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') return error.code
  return error instanceof Error && /^git did not name /.test(error.message) ? error.message : error instanceof Error ? error.name : 'an error'
}
