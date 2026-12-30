// Whether worfy counts and sends its own errors (worfy-insights ticket 05; ADR-0130, points 6 and 7), once it has the address of
// a server. Four things decide it, and all four have to hold:
//
// - the switch «Send daily reports» of Settings → Diagnostics (`insights` of the app settings, on by default). That it was
//   turned off is kept in `insights/notice.json` too, and holds whatever the settings say later: their file may be lost, and
//   its default is on. Only the switch pressed by the person takes the refusal away;
// - the person was told: the notice stood in a window (src/renderer/insights/) and names every group of fields there is now
//   (src/shared/insights/notice.ts). `insights/notice.json` holds the names of the groups that were told, so a group of a
//   later worfy brings the notice back, and nothing is counted or sent until then;
// - the server did not ask this build to stop (`stop` of its last answer);
// - worfy runs: at the quit a request that is under way is cut off, and the file waits for the next start.
//
// Turning the switch off, and the first time the person is told, delete what was counted: `day.json`, `merged.json` and
// `outbox/`, with what a write left half done and what was set aside as unreadable. The id of the installation stays, and so
// does the last Report that was sent, for the person to look at.
//
// Whether a model may look for the cause of an error on this computer is decided here as well (ticket 06, ./diagnose/): only while
// all four hold and the last answer of the server says `diagnosis: 'local'`. When either ends, what was kept for it is deleted.
// The person is told of that search by itself: the first `local` brings the notice with a paragraph about it, on that computer
// alone, and the search begins after it. Until then the errors of that answer wait, and the count and the Reports go on.
//
// Which errors of this computer are fixed is said here too, for the toast «Fixed: …» (ticket 11): the answer of the server over
// the count in `fixed.json`, which never leaves the computer. So only the switch deletes that file, not the notice of a new group.
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'
import type { InsightsState } from '../../shared/ipc/insights'
import { CAUSES_GROUP, NOTICE_GROUPS } from '../../shared/insights/notice'
import { readAgain, readJsonFile } from '../storage/json-file'
import { removeFile } from '../storage/remove'
import { openBuilds, reasonOf } from './collect'
import { pickFixed, type FixedBatch } from './fixed/pick'
import { markShown, readCases } from './fixed/store'
import { writePrivate } from './outbox'
import { LAST_DIAGNOSIS_FILE, LAST_FILE, readAnswers, readInstall, Sender, SENT_FOLDER, type Answers, type SenderOptions } from './send'

/** The first look for a Report to send, after the start, and the looks after it. */
export const FIRST_SEND_MS = 60_000
export const SEND_EVERY_MS = 60 * 60_000

export const NOTICE_FILE = 'notice.json'
const noticeSchema = z.object({
  v: z.literal(1),
  groups: z.array(z.string()),
  /** The person turned the reports off. A value that cannot be read is a refusal. */
  refused: z.boolean().optional().catch(true),
})
type Notice = z.infer<typeof noticeSchema>

/** Ends the count; `drop`: its files are to go, and it writes none any more. */
export type EndCount = (drop: boolean) => void

/** The search for causes on this computer (./diagnose/schedule.ts). */
export interface CausesHere {
  /** The server answered to `report`: takes the errors it wants a cause of. */
  take: NonNullable<SenderOptions['answered']>
  start(): void
  /** The quit: a call that is under way is cut off, and its error waits for the next start. */
  stop(): void
  /** The same, and all that was kept is deleted but the number of calls. */
  drop(): void
}

export interface InsightsOptions extends Omit<SenderOptions, 'now' | 'warn' | 'answered'> {
  causes?: CausesHere
  /** What the settings say of the switch. */
  isOn: () => boolean
  /** Writes it into the settings; throws when it was not saved. */
  setOn: (on: boolean) => void
  /** Starts the count of the errors. */
  count: () => EndCount
  /** Told when state() may be another one. */
  changed: () => void
  /** The number of this build; null for one without (src/main/build-number.ts). */
  buildNumber: number | null
  /** Told when the server has answered, so fixed() may be another one. */
  fixedChanged: () => void
  now?: () => number
  warn?: (message: string) => void
}

/** What a window is told while there is no address: no notice, and the switch is off. */
export const NO_INSIGHTS: InsightsState = { available: false, on: false, stopped: false, toTell: false, causesHere: false, lastSent: null, withoutTexts: false, refused: null, install: null }

/** What the count of errors and of merged lines leaves in the insights folder, and the Reports in `outbox/`: the file, one half written, one set aside. */
const COUNTED = /^(?:\.?(?:day|merged)\.json)(?:$|\.unreadable-|\.[\d.]+\.tmp$)/
/** The same of the count of ./fixed/store.ts. */
const CASES = /^\.?fixed\.json(?:$|\.unreadable-|\.[\d.]+\.tmp$)/
const REPORTS = /^\.?\d{4}-\d\d-\d\d-[0-9a-f-]{36}(?:\.diagnosis)?\.json(?:$|\.unreadable-|\.[\d.]+\.tmp$)/

/** The files of `folder` with such a name; none when it is not there. */
function filesOf(folder: string, name: RegExp): string[] {
  try {
    return readdirSync(folder).filter((each) => name.test(each)).map((each) => join(folder, each))
  } catch {
    return []
  }
}

/** Deletes `file`; why it is still there, null when it is not. */
function reasonNotDeleted(file: string): string | null {
  try {
    removeFile(file)
    return null
  } catch (error) {
    return reasonOf(error)
  }
}

/** What `read` gives, or `otherwise` while the system refuses its file: the windows are told the rest all the same. */
function orElse<T>(read: () => T, otherwise: T): T {
  try {
    return read()
  } catch {
    return otherwise
  }
}

export class Insights {
  private readonly warn: (message: string) => void
  private readonly sender: Sender
  private notice: Notice
  /** Whether notice.json says the same. */
  private written = true
  /** What was to go and could not be deleted: it is tried again, and never sent. */
  private undeleted: readonly string[] = []
  private answers: Answers | undefined
  private endCount: EndCount | null = null
  private sending: { done: Promise<void>; abort: AbortController } | null = null
  private timer: NodeJS.Timeout | undefined
  private ended = false

  constructor(private readonly options: InsightsOptions) {
    this.warn = options.warn ?? ((message) => console.warn(`[insights] ${message}`))
    this.sender = new Sender({ ...options, now: options.now ?? Date.now, warn: this.warn, answered: (report, answer) => options.causes?.take(report, answer) })
    try {
      this.notice = readJsonFile(join(options.folder, NOTICE_FILE), noticeSchema) ?? { v: 1, groups: [] }
    } catch (error) {
      // It may hold a refusal. The file stays as it is, for the next start to read.
      this.notice = { v: 1, groups: [], refused: true }
      this.written = false
      this.warn(`the reports are off in this run, for ${NOTICE_FILE} could not be read: ${reasonOf(error)}`)
    }
    this.answers = this.lastAnswer()
  }

  start(): void {
    this.update()
    const next = (ms: number): void => {
      this.timer = setTimeout(() => {
        void this.send()
        next(SEND_EVERY_MS)
      }, ms)
      this.timer.unref()
    }
    next(FIRST_SEND_MS)
  }

  /** The quit. */
  stop(): void {
    this.ended = true
    clearTimeout(this.timer)
    this.update()
  }

  state(): InsightsState {
    return {
      available: true,
      on: this.isOn(),
      stopped: this.stopped(),
      toTell: this.toTell(),
      causesHere: this.causesHere(),
      lastSent: this.answers?.at ?? null,
      withoutTexts: orElse(() => this.sender.withoutTexts(), false),
      refused: orElse(() => this.sender.refused(), null),
      install: orElse(() => readInstall(this.options.folder)?.id ?? null, null),
    }
  }

  /**
   * What answers.json says. While the system refuses the file, what is known already holds. At the start that is nothing, so a
   * `stop` of the server may be asked for once more: the Report that goes then brings an answer, and a new file with it.
   */
  private lastAnswer(): Answers | undefined {
    try {
      return readAgain(() => readAnswers(this.options.folder))
    } catch (error) {
      this.warn(`the last answer of the server could not be read: ${reasonOf(error)}`)
      return this.answers
    }
  }

  /** The person pressed the switch. Throws when it could not be saved: turned on, it is then off as before. */
  turn(on: boolean): void {
    if (!on) {
      this.refuse()
      this.update()
      try {
        this.options.setOn(false)
      } catch (error) {
        // The refusal alone is enough.
        if (!this.written) throw error
        this.warn(`that the reports are off is not in the settings, only beside the reports: ${reasonOf(error)}`)
      }
      return
    }
    this.options.setOn(true)
    const { groups, refused } = this.notice
    if (refused === true) this.write({ v: 1, groups })
    this.update()
  }

  /** The body of the last Report the server took; null when it took none. */
  lastSent(): string | null {
    return this.sentText(LAST_FILE)
  }

  /** The same of the last Diagnosis made on this computer. */
  lastDiagnosis(): string | null {
    return this.sentText(LAST_DIAGNOSIS_FILE)
  }

  private sentText(name: string): string | null {
    try {
      return readFileSync(join(this.options.folder, SENT_FOLDER, name), 'utf8')
    } catch {
      return null
    }
  }

  /** The fingerprints the server wants lines of the log for. */
  wantContext(): readonly string[] {
    const answer = this.answers?.answer
    return answer?.diagnosis === 'server' ? answer.groups.flatMap(({ fingerprint, diagnose }) => (diagnose === true ? [fingerprint] : [])) : []
  }

  /** The person has seen the notice, or answered it. Throws when that could not be written: the person is not told then. */
  tell(): void {
    if (!this.toTell()) return
    // First: what was counted before the notice never goes, however worfy ends here. When only the search was new, the person
    // was told of all that was counted.
    if (!this.told()) this.forget()
    this.write({ v: 1, groups: [...NOTICE_GROUPS, ...(this.causesHere() || this.toldOfCauses() ? [CAUSES_GROUP] : [])] })
    this.update()
  }

  /** The fixes to tell the person of now; null when there is none, and while the switch is off. */
  fixed(): FixedBatch | null {
    const { folder, buildNumber } = this.options
    if (!this.isOn() || this.answers === undefined) return null
    return pickFixed({ groups: this.answers.answer.groups, cases: readCases(folder), build: buildNumber, open: openBuilds(folder) })
  }

  /** The person was told of `fixes`. Throws when that could not be written. */
  fixedShown(fixes: FixedBatch['groups']): void {
    if (this.isOn()) markShown(this.options.folder, fixes)
  }

  /** Tells the windows once more what state() says: one that waits for the notice asks again. */
  announce(): void {
    this.options.changed()
  }

  /** Brings the count and the sending in line with what decides them; called when any of it changed. */
  update(): void {
    // However the settings came to say so: the refusal outlives them.
    if (!this.options.isOn() && this.notice.refused !== true) this.refuse()
    const on = this.isOn()
    const { causes } = this.options
    const searches = this.runs() && this.causesHere()
    // Until the person was told of it, what the server asked about waits: it is neither begun nor deleted.
    if (searches && this.toldOfCauses()) causes?.start()
    if (this.runs()) {
      // A count that was to go and is still there would be gone on with: the new one waits until it is deleted.
      if (this.endCount === null && !this.stillUndeleted().some((file) => COUNTED.test(basename(file)) || CASES.test(basename(file)))) this.endCount = this.options.count()
    } else {
      this.sending?.abort.abort()
      this.endCount?.(!on)
      this.endCount = null
    }
    // After the end of the count, which may have an error for it.
    if (this.ended) {
      causes?.stop()
      return
    }
    if (!searches) causes?.drop()
    if (!on) this.forget(filesOf(this.options.folder, CASES))
    this.announce()
  }

  /** Sends what waits, if it may; one attempt at a time. Never rejects. */
  send(): Promise<void> {
    if (this.sending !== null) return this.sending.done
    if (!this.runs()) return Promise.resolve()
    const abort = new AbortController()
    const done = this.sender
      .attempt(abort.signal, this.stillUndeleted())
      .catch((error: unknown) => this.warn(`the sending of the reports stopped short: ${reasonOf(error)}`))
      .then(() => {
        this.sending = null
        if (abort.signal.aborted) return
        const before = this.answers?.at
        this.answers = this.lastAnswer()
        this.update()
        if (this.answers?.at !== before) this.options.fixedChanged()
      })
    this.sending = { done, abort }
    return done
  }

  private runs(): boolean {
    return !this.ended && this.told() && this.isOn() && !this.stopped()
  }

  private isOn(): boolean {
    return this.notice.refused !== true && this.options.isOn()
  }

  /** Whether the person was told of the Reports. */
  private told(): boolean {
    return NOTICE_GROUPS.every((group) => this.notice.groups.includes(group))
  }

  /** The same of the search on this computer. */
  private toldOfCauses(): boolean {
    return this.notice.groups.includes(CAUSES_GROUP)
  }

  private causesHere(): boolean {
    return this.answers?.answer.diagnosis === 'local'
  }

  private toTell(): boolean {
    return this.isOn() && (!this.told() || (this.causesHere() && !this.toldOfCauses()))
  }

  /** Deletes what could not be deleted before; what still cannot be. */
  private stillUndeleted(): readonly string[] {
    this.undeleted = this.undeleted.filter((file) => reasonNotDeleted(file) !== null)
    return this.undeleted
  }

  /** Keeps the refusal of the person; for this run too when the disk refuses it. */
  private refuse(): void {
    if (this.notice.refused === true && this.written) return
    const refusal: Notice = { v: 1, groups: this.notice.groups, refused: true }
    try {
      this.write(refusal)
    } catch (error) {
      this.notice = refusal
      this.written = false
      this.warn(`that the reports are off could not be written beside them: ${reasonOf(error)}`)
    }
  }

  private write(notice: Notice): void {
    writePrivate(this.options.folder, NOTICE_FILE, noticeSchema, notice)
    this.notice = notice
    this.written = true
  }

  private stopped(): boolean {
    return this.answers?.answer.stop === true && this.answers.build === this.options.build
  }

  /** Deletes what was counted and not sent, and the files `more`, each by itself. */
  private forget(more: readonly string[] = []): void {
    const { folder } = this.options
    const left = [...more, ...filesOf(folder, COUNTED), ...filesOf(join(folder, 'outbox'), REPORTS)].flatMap((file) => {
      const reason = reasonNotDeleted(file)
      return reason === null ? [] : [{ file, reason }]
    })
    this.undeleted = left.map(({ file }) => file)
    if (left[0] !== undefined) this.warn(`what was counted could not be deleted: ${left[0].reason}`)
  }
}
