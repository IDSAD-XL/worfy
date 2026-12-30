// The sending of the Reports that wait in `outbox/` (worfy-insights ticket 05; ADR-0130): the only file here that knows the
// network. Whether anything may be sent at all is decided in service.ts, which calls attempt() and ends it by its signal.
//
// - `insights/install.json`: the id and the token the server gave this installation. The id is a random one, not that of Link.
// - `insights/sending.json`: when it was registered, until which day the server wants no more requests, the Report it
//   refused last, and whether the last it took went without its texts.
// - `insights/sent/last.json`: the body of the last Report the server took, byte for byte.
// - `insights/sent/diagnosis.json`: the same of the last Diagnosis made on this computer (./diagnose/, ticket 06).
// - `insights/answers.json`: what it answered. Tickets 06 and 11 read it.
//
// The token goes into one header and one file. No message of an error is logged: it may quote a header or the address.
// Once the signal has ended an attempt, nothing is written any more: the files may have been deleted meanwhile.
//
// A Report was cleaned as it was counted. Before it goes its texts are cleaned once more, for a name may have become known
// since: a Project that was added, a branch that was read later. The file in `outbox/` stays as it is; last.json is what went.
// The names may not be there to read, one Project whose git answers with an error is enough: then a Report with such texts
// waits, TEXTS_WAIT_MS at most, and goes without them. One without them needs no names and does not wait. A Diagnosis is
// cleaned once more in the same way, and waits for the names.
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { answerReadSchema, diagnosisSchema, outboxDiagnosisSchema, outboxReportSchema, registerAnswerReadSchema, reportSchema, TEXT_MAX, type Answer, type ErrorGroup, type OutboxDiagnosis, type OutboxReport, type RegisterAnswer } from '../../shared/insights/schema'
import { readJsonFile } from '../storage/json-file'
import { removeFile } from '../storage/remove'
import type { Cleaner } from './clean'
import { reasonOf } from './collect'
import { causeCleaned } from './diagnose/cause'
import { DAY_MS, dayOf, fitted, isDiagnosis, outboxFiles, writePrivate, writePrivateText } from './outbox'

export const REQUEST_TIMEOUT_MS = 15_000
/** How long after its file was written a Report waits for the names that have to be hidden in its texts. */
export const TEXTS_WAIT_MS = DAY_MS
/** Stands in a Report for the template of an error that went without its texts. */
const NOT_CLEANED = '<not cleaned>'

export const INSTALL_FILE = 'install.json'
export const SENDING_FILE = 'sending.json'
export const ANSWERS_FILE = 'answers.json'
export const SENT_FOLDER = 'sent'
export const LAST_FILE = 'last.json'
export const LAST_DIAGNOSIS_FILE = 'diagnosis.json'

const sendingSchema = z.object({
  v: z.literal(1),
  registeredAt: z.number().nullable(),
  /** The first day by UTC on which the server may be asked again. */
  waitUntil: z.iso.date().nullable(),
  /** The last Report the server refused, until it takes one. */
  refused: z.object({ day: z.iso.date(), status: z.int() }).nullable().default(null),
  /** The last Report the server took went without the texts of its errors. */
  withoutTexts: z.boolean().default(false),
})
type Sending = z.infer<typeof sendingSchema>

export const answersSchema = z.object({
  v: z.literal(1),
  /** When the Report was taken. */
  at: z.iso.datetime(),
  /** The build that sent it: a `stop` holds until another one runs. */
  build: z.string(),
  answer: answerReadSchema,
})
export type Answers = z.infer<typeof answersSchema>

export const readInstall = (folder: string): RegisterAnswer | undefined => readJsonFile(join(folder, INSTALL_FILE), registerAnswerReadSchema)
export const readAnswers = (folder: string): Answers | undefined => readJsonFile(join(folder, ANSWERS_FILE), answersSchema)

export interface SenderOptions {
  /** <data folder>/insights. */
  folder: string
  address: URL
  /** The build version, as the server sees it in `User-Agent`: Cloudflare refuses a request that names nobody. */
  version: string
  platform: OutboxReport['app']['platform']
  build: string
  /** Cleans by the names known now; rejects while they cannot be read. */
  cleaner: () => Promise<Cleaner>
  /** Hides the names of the claude.ai connectors, after that cleaning; throws while they cannot be read. */
  withoutConnectors: (report: OutboxReport) => OutboxReport
  /** Told what the server answered to each Report, with the Report as it went. */
  answered?: (report: OutboxReport, answer: Answer) => void
  now: () => number
  warn: (message: string) => void
  fetch?: typeof fetch
  timeoutMs?: number
}

/** What the server answered; null when no answer came. */
type Reply = { status: number; value: unknown } | null

export class Sender {
  private readonly said = new Set<string>()
  /** What sending.json says, or was to say: a full disk does not make worfy forget it. */
  private kept: Sending | undefined
  /** The installation of this run, when install.json could not be written. */
  private install: RegisterAnswer | undefined

  constructor(private readonly options: SenderOptions) {}

  /** The Report the server refused since it took the last one. */
  refused(): Sending['refused'] {
    return this.sending().refused
  }

  /** Whether the last Report the server took went without the texts of its errors. */
  withoutTexts(): boolean {
    return this.sending().withoutTexts
  }

  /** Sends what waits but the files `not`, the oldest first, until the server asks to wait or `signal` ends it. */
  async attempt(signal: AbortSignal, not: readonly string[] = []): Promise<void> {
    const { folder, now } = this.options
    const { waitUntil } = this.sending()
    // The clock may have been set back: never longer than the one day the server asked for.
    if (waitUntil !== null && waitUntil > dayOf(now()) && waitUntil <= dayOf(now() + DAY_MS)) return
    const waits = outboxFiles(join(folder, 'outbox')).reverse().map((name) => ({ file: join(folder, 'outbox', name), day: name.slice(0, 10) })).filter(({ file }) => !not.includes(file))
    // Asked once for all of them, and only when one has a text to clean: it asks git of every Project.
    let asked: Promise<Cleaner> | undefined
    const cleaner = (): Promise<Cleaner> => (asked ??= this.options.cleaner())
    for (const { file, day } of waits) {
      if (signal.aborted || !(await this.sendFile(file, day, cleaner, signal))) return
    }
  }

  /** False when the next file has to wait too. */
  private async sendFile(file: string, day: string, cleaner: () => Promise<Cleaner>, signal: AbortSignal): Promise<boolean> {
    if (isDiagnosis(file)) return this.sendDiagnosis(file, day, cleaner, signal)
    const ready = await this.read(file, day, cleaner)
    if (signal.aborted) return false
    if (ready === null) return true
    const { report, withoutTexts } = ready
    const delivered = await this.deliver('/v1/report', ({ id }) => JSON.stringify(reportSchema.parse({ ...report, install: id })), signal)
    if (delivered === null) return false
    const { sent, body } = delivered
    if (sent?.status === 400 || sent?.status === 413) {
      this.options.warn(`the server refused the report of ${day} with ${sent.status}: it was deleted, for sending it again would not help`)
      removeFile(file)
      this.note({ refused: { day, status: sent.status } })
      return true
    }
    const answer = sent?.status === 200 ? answerReadSchema.safeParse(sent.value) : undefined
    if (answer?.success !== true) {
      this.wait(sent)
      return false
    }
    const { folder, now, build } = this.options
    try {
      writePrivateText(join(folder, SENT_FOLDER), LAST_FILE, body)
      writePrivate(folder, ANSWERS_FILE, answersSchema, { v: 1, at: new Date(now()).toISOString(), build, answer: answer.data })
      if (this.refused() !== null || this.withoutTexts() !== withoutTexts) this.note({ refused: null, withoutTexts })
    } finally {
      // The server has it, whatever the disk says of the two files.
      removeFile(file)
    }
    this.options.answered?.(report, answer.data)
    return answer.data.stop !== true
  }

  /**
   * The same of a Diagnosis. The server has nothing to answer to it. One it does not take now waits by itself: the Reports
   * behind it are of more use. It waits for the names too, and is never sent without its texts, which are all it is.
   */
  private async sendDiagnosis(file: string, day: string, cleaner: () => Promise<Cleaner>, signal: AbortSignal): Promise<boolean> {
    const read = this.readAs(outboxDiagnosisSchema, file, `the cause of ${day}`)
    if (read === null) return true
    let diagnosis = read.value
    if (diagnosis.outcome === 'cause') {
      try {
        diagnosis = diagnosisCleanedAgain(diagnosis, await cleaner())
      } catch (error) {
        this.sayOnce(`the reports wait: ${reasonOf(error)}`)
        return true
      }
      if (signal.aborted) return false
    }
    const delivered = await this.deliver('/v1/diagnosis', ({ id }) => JSON.stringify(diagnosisSchema.parse({ ...diagnosis, install: id })), signal)
    if (delivered === null) return false
    const { sent, body } = delivered
    if (sent?.status === 400 || sent?.status === 413) {
      this.options.warn(`the server refused the cause of ${day} with ${sent.status}: it was deleted, for sending it again would not help`)
      removeFile(file)
      return true
    }
    if (sent === null || sent.status === 401 || sent.status === 429) {
      // These hold for every file.
      this.wait(sent)
      return false
    }
    if (sent.status !== 204) {
      this.sayOnce(`the cause of ${day} waits: the server answered ${sent.status}`)
      return true
    }
    try {
      writePrivateText(join(this.options.folder, SENT_FOLDER), LAST_DIAGNOSIS_FILE, body)
    } finally {
      removeFile(file)
    }
    return true
  }

  /** Posts what `bodyOf` makes for this installation, which is registered first when there is none; null when nothing more can be sent now. */
  private async deliver(path: string, bodyOf: (install: RegisterAnswer) => string, signal: AbortSignal): Promise<{ sent: Reply; body: string } | null> {
    let install = readInstall(this.options.folder) ?? this.install ?? (await this.register(signal))
    if (install === null) return null
    let body = bodyOf(install)
    let sent = await this.post(path, body, signal, install.token)
    if (sent?.status === 401 && !signal.aborted && !this.registeredToday()) {
      this.install = undefined
      removeFile(join(this.options.folder, INSTALL_FILE))
      install = await this.register(signal)
      if (install === null) return null
      body = bodyOf(install)
      sent = await this.post(path, body, signal, install.token)
    }
    return signal.aborted ? null : { sent, body }
  }

  /** What stands in `file`, and when it was written; null when it cannot be read now, and one without the form of `schema` is deleted. */
  private readAs<S extends z.ZodType>(schema: S, file: string, what: string): { value: z.output<S>; written: number } | null {
    let text: string
    let written: number
    try {
      text = readFileSync(file, 'utf8')
      written = statSync(file).mtimeMs
    } catch (error) {
      this.sayOnce(`${what} could not be read: ${reasonOf(error)}`)
      return null
    }
    try {
      return { value: schema.parse(JSON.parse(text)), written }
    } catch {
      this.options.warn(`${what} was deleted: it does not have the form the server takes`)
      removeFile(file)
      return null
    }
  }

  /** The Report in `file` as it is to go; null when it is not to go now, and one that is no Report is deleted. */
  private async read(file: string, day: string, cleaner: () => Promise<Cleaner>): Promise<{ report: OutboxReport; withoutTexts: boolean } | null> {
    const read = this.readAs(outboxReportSchema, file, `the report of ${day}`)
    if (read === null) return null
    const { value: report, written } = read
    if (!report.errors.some((group) => hasTexts(group))) return { report, withoutTexts: false }
    try {
      const cleaned = cleanedAgain(report, await cleaner())
      // The size comes last, for a tag may be longer than a name.
      return { report: fitted(this.options.withoutConnectors(cleaned)), withoutTexts: false }
    } catch (error) {
      // Either way of the clock: it may have been set back.
      if (Math.abs(this.options.now() - written) < TEXTS_WAIT_MS) {
        this.sayOnce(`the reports wait: ${reasonOf(error)}`)
        return null
      }
      this.sayOnce(`the report of ${day} goes without the texts of its errors: ${reasonOf(error)}`)
      return { report: { ...report, errors: report.errors.map(withoutTexts) }, withoutTexts: true }
    }
  }

  /** Asks for an installation, once a day at most: the server gives a few a day to all computers together. */
  private async register(signal: AbortSignal): Promise<RegisterAnswer | null> {
    if (this.registeredToday()) {
      this.sayOnce('the reports wait: this worfy was registered today already')
      return null
    }
    const before = this.sending()
    try {
      // First: a disk that takes no file would have worfy register each hour anew.
      this.note({ registeredAt: this.options.now() })
    } catch (error) {
      this.kept = before
      throw error
    }
    const reply = await this.post('/v1/register', JSON.stringify({ v: 1, platform: this.options.platform }), signal)
    if (signal.aborted) return null
    const install = reply?.status === 200 ? registerAnswerReadSchema.safeParse(reply.value) : undefined
    if (install?.success !== true) {
      this.note({ registeredAt: before.registeredAt })
      this.wait(reply)
      return null
    }
    this.install = install.data
    try {
      writePrivate(this.options.folder, INSTALL_FILE, registerAnswerReadSchema, install.data)
    } catch (error) {
      // It holds for this run.
      this.sayOnce(`the installation could not be written: ${reasonOf(error)}`)
    }
    return install.data
  }

  /** Whether the server registered this installation less than a day ago: it is not asked for another one so soon. */
  private registeredToday(): boolean {
    const { registeredAt } = this.sending()
    return registeredAt !== null && Math.abs(this.options.now() - registeredAt) < DAY_MS
  }

  private wait(reply: Reply): void {
    if (reply?.status === 429) this.note({ waitUntil: dayOf(this.options.now() + DAY_MS) })
    this.sayOnce(reply === null ? 'the reports wait: the server cannot be reached' : `the reports wait: the server answered ${reply.status}`)
  }

  private sending(): Sending {
    this.kept ??= readJsonFile(join(this.options.folder, SENDING_FILE), sendingSchema) ?? { v: 1, registeredAt: null, waitUntil: null, refused: null, withoutTexts: false }
    return this.kept
  }

  /** Throws when the disk refuses it; it holds for this run all the same. */
  private note(change: Partial<Sending>): void {
    this.kept = { ...this.sending(), ...change }
    writePrivate(this.options.folder, SENDING_FILE, sendingSchema, this.kept)
  }

  private async post(path: string, body: string, signal: AbortSignal, token?: string): Promise<Reply> {
    const { address, version, timeoutMs = REQUEST_TIMEOUT_MS } = this.options
    const doFetch = this.options.fetch ?? fetch
    try {
      const response = await doFetch(`${address.origin}${address.pathname.replace(/\/+$/u, '')}${path}`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json', 'user-agent': `worfy/${version}`, ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      })
      const text = await response.text()
      return { status: response.status, value: response.status === 200 ? parsed(text) : undefined }
    } catch {
      return null
    }
  }

  /** Says `message` once a day. */
  private sayOnce(message: string): void {
    const key = `${dayOf(this.options.now())} ${message}`
    if (this.said.has(key)) return
    this.said.add(key)
    this.options.warn(message)
  }
}

/** An error the log told of: its template and its examples are of a line there. Those of the other kinds are words of worfy's own. */
const isOfLog = ({ kind }: ErrorGroup): boolean => kind === 'log' || kind === 'exception'
/** Whether `group` has texts in which a name may stand. */
const hasTexts = (group: ErrorGroup): boolean => isOfLog(group) || group.context !== undefined

/** `group` with none of them: what is left is the fingerprint, the label, the functions of worfy and the numbers. */
function withoutTexts(group: ErrorGroup): ErrorGroup {
  const left = isOfLog(group) ? { ...group, template: NOT_CLEANED, examples: [] } : { ...group }
  delete left.context
  return left
}

/** What worfy writes before a text: the label of an example, the time and the label of a line of the log, the two spaces of a further line. */
const OWN_START = /^(?:\S+ \S+ \w+ )?\[[^\]\n]{1,80}\] |^ {2}/

/** A line of the log that was cleaned before, by what `cleaner` knows now; `start` is of worfy and stays. */
export function lineCleanedAgain(text: string, cleaner: Cleaner, start = OWN_START.exec(text)?.[0] ?? ''): string {
  // As long as a text may be: it was cut.
  const said = (text.length < TEXT_MAX ? text : cleaner.withoutCutName(text)).slice(start.length)
  return (start + cleaner.clean(said, true).text).slice(0, TEXT_MAX)
}

export function groupCleanedAgain(group: ErrorGroup, cleaner: Cleaner): ErrorGroup {
  const clean = (text: string): string => lineCleanedAgain(text, cleaner)
  return {
    ...group,
    // Before a template stands nothing of worfy's.
    ...(isOfLog(group) ? { template: lineCleanedAgain(group.template, cleaner, ''), examples: group.examples.map(clean) } : {}),
    ...(group.context === undefined ? {} : { context: group.context.map(clean) }),
  }
}

/** `report` with its texts cleaned by what `cleaner` knows. The fingerprints stay, and so do the texts that are words of worfy's own. */
export const cleanedAgain = (report: OutboxReport, cleaner: Cleaner): OutboxReport => ({ ...report, errors: report.errors.map((group) => groupCleanedAgain(group, cleaner)) })

/** The same of a Diagnosis. The quotes of the source stand in a public file word for word. */
const diagnosisCleanedAgain = (diagnosis: OutboxDiagnosis, cleaner: Cleaner): OutboxDiagnosis => ({
  ...diagnosis,
  cause: causeCleaned(diagnosis.cause, cleaner),
  log: diagnosis.log.map((line) => lineCleanedAgain(line, cleaner)),
})

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
