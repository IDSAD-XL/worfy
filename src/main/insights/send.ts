// The sending of the Reports that wait in `outbox/` (worfy-insights ticket 05; ADR-0130): the only file here that knows the
// network. Whether anything may be sent at all is decided in service.ts, which calls attempt() and ends it by its signal.
//
// - `insights/install.json`: the id and the token the server gave this installation. The id is a random one, not that of Link.
// - `insights/sending.json`: when it was registered, until which day the server wants no more requests, and the Report it
//   refused last.
// - `insights/sent/last.json`: the body of the last Report the server took, byte for byte.
// - `insights/answers.json`: what it answered. Tickets 06 and 11 read it.
//
// The token goes into one header and one file. No message of an error is logged: it may quote a header or the address.
// Once the signal has ended an attempt, nothing is written any more: the files may have been deleted meanwhile.
//
// A Report was cleaned as it was counted. Before it goes its texts are cleaned once more, for a name may have become known
// since: a Project that was added, a branch that was read later. The file in `outbox/` stays as it is; last.json is what went.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { answerReadSchema, outboxReportSchema, registerAnswerReadSchema, reportSchema, TEXT_MAX, type OutboxReport, type RegisterAnswer } from '../../shared/insights/schema'
import { readJsonFile } from '../storage/json-file'
import { removeFile } from '../storage/remove'
import type { Cleaner } from './clean'
import { reasonOf } from './collect'
import { DAY_MS, dayOf, fitted, outboxFiles, writePrivate, writePrivateText } from './outbox'

export const REQUEST_TIMEOUT_MS = 15_000

export const INSTALL_FILE = 'install.json'
export const SENDING_FILE = 'sending.json'
export const ANSWERS_FILE = 'answers.json'
export const SENT_FOLDER = 'sent'
export const LAST_FILE = 'last.json'

const sendingSchema = z.object({
  v: z.literal(1),
  registeredAt: z.number().nullable(),
  /** The first day by UTC on which the server may be asked again. */
  waitUntil: z.iso.date().nullable(),
  /** The last Report the server refused, until it takes one. */
  refused: z.object({ day: z.iso.date(), status: z.int() }).nullable().default(null),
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

  /** Sends what waits but the files `not`, the oldest first, until the server asks to wait or `signal` ends it. */
  async attempt(signal: AbortSignal, not: readonly string[] = []): Promise<void> {
    const { folder, now } = this.options
    const { waitUntil } = this.sending()
    // The clock may have been set back: never longer than the one day the server asked for.
    if (waitUntil !== null && waitUntil > dayOf(now()) && waitUntil <= dayOf(now() + DAY_MS)) return
    const waits = outboxFiles(join(folder, 'outbox')).reverse().map((name) => ({ file: join(folder, 'outbox', name), day: name.slice(0, 10) })).filter(({ file }) => !not.includes(file))
    if (waits.length === 0) return
    let cleaner: Cleaner
    try {
      cleaner = await this.options.cleaner()
    } catch (error) {
      this.sayOnce(`the reports wait: ${reasonOf(error)}`)
      return
    }
    for (const { file, day } of waits) {
      if (signal.aborted || !(await this.sendFile(file, day, cleaner, signal))) return
    }
  }

  /** False when the next file has to wait too. */
  private async sendFile(file: string, day: string, cleaner: Cleaner, signal: AbortSignal): Promise<boolean> {
    const report = this.read(file, day, cleaner)
    if (report === null) return true
    let install = readInstall(this.options.folder) ?? this.install ?? (await this.register(signal))
    if (install === null) return false
    let sent = await this.post('/v1/report', bodyOf(report, install), signal, install.token)
    if (sent?.status === 401 && !signal.aborted && !this.registeredToday()) {
      this.install = undefined
      removeFile(join(this.options.folder, INSTALL_FILE))
      install = await this.register(signal)
      if (install === null) return false
      sent = await this.post('/v1/report', bodyOf(report, install), signal, install.token)
    }
    if (signal.aborted) return false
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
      writePrivateText(join(folder, SENT_FOLDER), LAST_FILE, bodyOf(report, install))
      writePrivate(folder, ANSWERS_FILE, answersSchema, { v: 1, at: new Date(now()).toISOString(), build, answer: answer.data })
      if (this.refused() !== null) this.note({ refused: null })
    } finally {
      // The server has it, whatever the disk says of the two files.
      removeFile(file)
    }
    return answer.data.stop !== true
  }

  /** The Report in `file` as it is to go; null when there is none to send, and one that is no Report is deleted. */
  private read(file: string, day: string, cleaner: Cleaner): OutboxReport | null {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      this.sayOnce(`the report of ${day} could not be read: ${reasonOf(error)}`)
      return null
    }
    let report: OutboxReport
    try {
      report = outboxReportSchema.parse(JSON.parse(text))
    } catch {
      this.options.warn(`the report of ${day} was deleted: it does not have the form the server takes`)
      removeFile(file)
      return null
    }
    // Outside of the `try`: a Report that cannot be cleaned now waits. The size comes last, for a tag may be longer than a name.
    return fitted(this.options.withoutConnectors(cleanedAgain(report, cleaner)))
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
    this.kept ??= readJsonFile(join(this.options.folder, SENDING_FILE), sendingSchema) ?? { v: 1, registeredAt: null, waitUntil: null, refused: null }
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

/** What worfy writes before a text: the label of an example, the time and the label of a line of the log, the two spaces of a further line. */
const OWN_START = /^(?:\S+ \S+ \w+ )?\[[^\]\n]{1,80}\] |^ {2}/

/** `report` with its texts cleaned by what `cleaner` knows. The fingerprints stay, and so do the texts that are words of worfy's own. */
export function cleanedAgain(report: OutboxReport, cleaner: Cleaner): OutboxReport {
  const clean = (text: string): string => {
    const start = OWN_START.exec(text)?.[0] ?? ''
    return (start + cleaner.clean(text.slice(start.length)).text).slice(0, TEXT_MAX)
  }
  const errors = report.errors.map((group) => ({
    ...group,
    ...(group.kind === 'log' || group.kind === 'exception' ? { template: cleaner.clean(group.template).key.slice(0, TEXT_MAX), examples: group.examples.map(clean) } : {}),
    ...(group.context === undefined ? {} : { context: group.context.map(clean) }),
  }))
  return { ...report, errors }
}

const bodyOf = (report: OutboxReport, { id }: RegisterAnswer): string => JSON.stringify(reportSchema.parse({ ...report, install: id }))

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
