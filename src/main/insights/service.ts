// Whether worfy counts and sends its own errors (worfy-insights ticket 05; ADR-0130, points 6 and 7), once it has the address of
// a server. Four things decide it, and all four have to hold:
//
// - the switch «Send daily reports» of Settings → Diagnostics (`insights` of the app settings, on by default);
// - the person was told: the notice stood in a window (src/renderer/insights/) and names every group of fields there is now
//   (src/shared/insights/notice.ts). `insights/notice.json` holds the names of the groups that were told, so a group of a
//   later worfy brings the notice back, and nothing is counted or sent until then;
// - the server did not ask this build to stop (`stop` of its last answer);
// - worfy runs: at the quit a request that is under way is cut off, and the file waits for the next start.
//
// Turning the switch off, and the first time the person is told, delete what was counted: `day.json`, `merged.json` and
// `outbox/`. The id of the installation stays, and so does the last Report that was sent, for the person to look at.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { InsightsState } from '../../shared/ipc/insights'
import { NOTICE_GROUPS } from '../../shared/insights/notice'
import { readJsonFile } from '../storage/json-file'
import { removeFile } from '../storage/remove'
import { DAY_FILE, reasonOf } from './collect'
import { outboxFiles, writePrivate } from './outbox'
import { LAST_FILE, readAnswers, readInstall, Sender, SENT_FOLDER, type Answers, type SenderOptions } from './send'
import { MERGED_FILE } from './usage/merged'

/** The first look for a Report to send, after the start, and the looks after it. */
export const FIRST_SEND_MS = 60_000
export const SEND_EVERY_MS = 60 * 60_000

export const NOTICE_FILE = 'notice.json'
const noticeSchema = z.object({ v: z.literal(1), groups: z.array(z.string()) })

/** Ends the count; `drop`: its files are to go, and it writes none any more. */
export type EndCount = (drop: boolean) => void

export interface InsightsOptions extends Omit<SenderOptions, 'now' | 'warn'> {
  /** The switch of Settings. */
  isOn: () => boolean
  /** Starts the count of the errors. */
  count: () => EndCount
  /** Told when state() may be another one. */
  changed: () => void
  now?: () => number
  warn?: (message: string) => void
}

/** What a window is told while there is no address: no notice, and the switch is off. */
export const NO_INSIGHTS: InsightsState = { available: false, on: false, stopped: false, toTell: false, lastSent: null, install: null }

export class Insights {
  private readonly warn: (message: string) => void
  private readonly sender: Sender
  private told: boolean
  private answers: Answers | undefined
  private endCount: EndCount | null = null
  private sending: { done: Promise<void>; abort: AbortController } | null = null
  private timer: NodeJS.Timeout | undefined
  private ended = false

  constructor(private readonly options: InsightsOptions) {
    this.warn = options.warn ?? ((message) => console.warn(`[insights] ${message}`))
    this.sender = new Sender({ ...options, now: options.now ?? Date.now, warn: this.warn })
    const groups = readJsonFile(join(options.folder, NOTICE_FILE), noticeSchema)?.groups ?? []
    this.told = NOTICE_GROUPS.every((group) => groups.includes(group))
    this.answers = readAnswers(options.folder)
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
    const on = this.options.isOn()
    return { available: true, on, stopped: this.stopped(), toTell: on && !this.told, lastSent: this.answers?.at ?? null, install: readInstall(this.options.folder)?.id ?? null }
  }

  /** The body of the last Report the server took; null when it took none. */
  lastSent(): string | null {
    try {
      return readFileSync(join(this.options.folder, SENT_FOLDER, LAST_FILE), 'utf8')
    } catch {
      return null
    }
  }

  /** The fingerprints the server wants lines of the log for. */
  wantContext(): readonly string[] {
    const answer = this.answers?.answer
    return answer?.diagnosis === 'server' ? answer.groups.flatMap(({ fingerprint, diagnose }) => (diagnose === true ? [fingerprint] : [])) : []
  }

  /** The person has seen the notice, or answered it. */
  tell(): void {
    if (this.told || !this.options.isOn()) return
    // First: what was counted before the notice never goes, however worfy ends here.
    this.forget()
    writePrivate(this.options.folder, NOTICE_FILE, noticeSchema, { v: 1, groups: [...NOTICE_GROUPS] })
    this.told = true
    this.update()
  }

  /** Brings the count and the sending in line with what decides them; called when any of it changed. */
  update(): void {
    const on = this.options.isOn()
    if (this.runs()) {
      this.endCount ??= this.options.count()
    } else {
      this.sending?.abort.abort()
      this.endCount?.(!on)
      this.endCount = null
      if (this.ended) return
      try {
        if (!on) this.forget()
      } catch (error) {
        // They go at the next start: update() deletes them again.
        this.warn(`what was counted could not be deleted: ${reasonOf(error)}`)
      }
    }
    this.options.changed()
  }

  /** Sends what waits, if it may; one attempt at a time. Never rejects. */
  send(): Promise<void> {
    if (this.sending !== null) return this.sending.done
    if (!this.runs()) return Promise.resolve()
    const abort = new AbortController()
    const done = this.sender
      .attempt(abort.signal)
      .catch((error: unknown) => this.warn(`the sending of the reports stopped short: ${reasonOf(error)}`))
      .then(() => {
        this.sending = null
        if (abort.signal.aborted) return
        this.answers = readAnswers(this.options.folder)
        this.update()
      })
    this.sending = { done, abort }
    return done
  }

  private runs(): boolean {
    return !this.ended && this.told && this.options.isOn() && !this.stopped()
  }

  private stopped(): boolean {
    return this.answers?.answer.stop === true && this.answers.build === this.options.build
  }

  /** Deletes what was counted and not sent. */
  private forget(): void {
    const { folder } = this.options
    const outbox = join(folder, 'outbox')
    for (const file of [join(folder, DAY_FILE), join(folder, MERGED_FILE), ...outboxFiles(outbox).map((name) => join(outbox, name))]) removeFile(file)
  }
}
