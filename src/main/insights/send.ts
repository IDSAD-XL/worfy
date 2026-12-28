// The sending of the Reports that wait in `outbox/` (worfy-insights ticket 05; ADR-0130): the only file here that knows the
// network. Whether anything may be sent at all is decided in service.ts, which calls attempt() and ends it by its signal.
//
// - `insights/install.json`: the id and the token the server gave this installation. The id is a random one, not that of Link.
// - `insights/sending.json`: when it was registered, and until which day the server wants no more requests.
// - `insights/sent/last.json`: the body of the last Report the server took, byte for byte.
// - `insights/answers.json`: what it answered. Tickets 06 and 11 read it.
//
// The token goes into one header and one file. No message of an error is logged: it may quote a header or the address.
// Once the signal has ended an attempt, nothing is written any more: the files may have been deleted meanwhile.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { answerSchema, outboxReportSchema, registerAnswerSchema, reportSchema, type OutboxReport, type RegisterAnswer } from '../../shared/insights/schema'
import { readJsonFile } from '../storage/json-file'
import { removeFile } from '../storage/remove'
import { reasonOf } from './collect'
import { DAY_MS, dayOf, outboxFiles, writePrivate, writePrivateText } from './outbox'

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
})
type Sending = z.infer<typeof sendingSchema>

export const answersSchema = z.object({
  v: z.literal(1),
  /** When the Report was taken. */
  at: z.iso.datetime(),
  /** The build that sent it: a `stop` holds until another one runs. */
  build: z.string(),
  answer: answerSchema,
})
export type Answers = z.infer<typeof answersSchema>

export const readInstall = (folder: string): RegisterAnswer | undefined => readJsonFile(join(folder, INSTALL_FILE), registerAnswerSchema)
export const readAnswers = (folder: string): Answers | undefined => readJsonFile(join(folder, ANSWERS_FILE), answersSchema)

export interface SenderOptions {
  /** <data folder>/insights. */
  folder: string
  address: URL
  /** The build version, as the server sees it in `User-Agent`: Cloudflare refuses a request that names nobody. */
  version: string
  platform: OutboxReport['app']['platform']
  build: string
  now: () => number
  warn: (message: string) => void
  fetch?: typeof fetch
  timeoutMs?: number
}

/** What the server answered; null when no answer came. */
type Reply = { status: number; value: unknown } | null

export class Sender {
  private readonly said = new Set<string>()

  constructor(private readonly options: SenderOptions) {}

  /** Sends what waits, the oldest first, until the server asks to wait or `signal` ends it. */
  async attempt(signal: AbortSignal): Promise<void> {
    const { folder, now } = this.options
    const { waitUntil } = this.sending()
    // The clock may have been set back: never longer than the one day the server asked for.
    if (waitUntil !== null && waitUntil > dayOf(now()) && waitUntil <= dayOf(now() + DAY_MS)) return
    for (const name of outboxFiles(join(folder, 'outbox')).reverse()) {
      if (signal.aborted || !(await this.sendFile(join(folder, 'outbox', name), name.slice(0, 10), signal))) return
    }
  }

  /** False when the next file has to wait too. */
  private async sendFile(file: string, day: string, signal: AbortSignal): Promise<boolean> {
    const report = this.read(file, day)
    if (report === null) return true
    let install = readInstall(this.options.folder) ?? (await this.register(signal))
    if (install === null) return false
    let sent = await this.post('/v1/report', bodyOf(report, install), signal, install.token)
    if (sent?.status === 401 && !signal.aborted && !this.registeredToday()) {
      removeFile(join(this.options.folder, INSTALL_FILE))
      install = await this.register(signal)
      if (install === null) return false
      sent = await this.post('/v1/report', bodyOf(report, install), signal, install.token)
    }
    if (signal.aborted) return false
    if (sent?.status === 400 || sent?.status === 413) {
      this.options.warn(`the server refused the report of ${day} with ${sent.status}: it was deleted, for sending it again would not help`)
      removeFile(file)
      return true
    }
    const answer = sent?.status === 200 ? answerSchema.safeParse(sent.value) : undefined
    if (answer?.success !== true) {
      this.wait(sent)
      return false
    }
    const { folder, now, build } = this.options
    try {
      writePrivateText(join(folder, SENT_FOLDER), LAST_FILE, bodyOf(report, install))
      writePrivate(folder, ANSWERS_FILE, answersSchema, { v: 1, at: new Date(now()).toISOString(), build, answer: answer.data })
    } finally {
      // The server has it, whatever the disk says of the two files.
      removeFile(file)
    }
    return answer.data.stop !== true
  }

  /** The Report in `file`; null when there is none to send, and one that is no Report is deleted. */
  private read(file: string, day: string): OutboxReport | null {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      this.sayOnce(`the report of ${day} could not be read: ${reasonOf(error)}`)
      return null
    }
    try {
      return outboxReportSchema.parse(JSON.parse(text))
    } catch {
      this.options.warn(`the report of ${day} was deleted: it does not have the form the server takes`)
      removeFile(file)
      return null
    }
  }

  private async register(signal: AbortSignal): Promise<RegisterAnswer | null> {
    const reply = await this.post('/v1/register', JSON.stringify({ v: 1, platform: this.options.platform }), signal)
    if (signal.aborted) return null
    const install = reply?.status === 200 ? registerAnswerSchema.safeParse(reply.value) : undefined
    if (install?.success !== true) {
      this.wait(reply)
      return null
    }
    writePrivate(this.options.folder, INSTALL_FILE, registerAnswerSchema, install.data)
    this.note({ registeredAt: this.options.now() })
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
    return readJsonFile(join(this.options.folder, SENDING_FILE), sendingSchema) ?? { v: 1, registeredAt: null, waitUntil: null }
  }

  private note(change: Partial<Sending>): void {
    writePrivate(this.options.folder, SENDING_FILE, sendingSchema, { ...this.sending(), ...change })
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

const bodyOf = (report: OutboxReport, { id }: RegisterAnswer): string => JSON.stringify(reportSchema.parse({ ...report, install: id }))

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
