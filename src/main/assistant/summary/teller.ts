// When the text of Summary is written (worfy-polish ticket 370). It is written by one request to a small model
// (src/main/vendors/claude/assistant-summary.ts), and only while a person looks: the tab Summary is open in a window.
//
// - A change of the state (marksChanged, digest.ts) marks the shown text «Updating…» at once, and the request goes
//   SUMMARY_PAUSE_MS after the last change, so several changes give one — at most SUMMARY_WAIT_MS after the first, and not
//   sooner than SUMMARY_EVERY_MS after the start of the request before it.
// - One request at a time. A change while it is out gives one more after it.
// - Nothing changed, or the tab is closed: no request. A request that is out when the tab closes ends, and its text stays.
// - A request that fails, or that the Limits or the daily limit hold (assistantSummaryGate), leaves the text that was, with
//   the reason. The state it failed for is noted: only another change, or the person's button, asks again.
// - The Assistant is off: no requests, and one that is out is stopped.
import type { SummaryProblem, SummaryText } from '../../../shared/assistant/window'
import { cutMasked } from '../../agent/session/masking'
import type { SummaryAsk, SummarySpend } from '../../vendors/claude/assistant-summary'
import type { WakeVerdict } from '../budget/wake-gate'
import { marksChanged, marksOf, type SummaryEntry, type SummaryMark } from './digest'

/** How long after the last change a request goes. */
export const SUMMARY_PAUSE_MS = 3_000
/** The longest a request waits for a row of changes to end. */
export const SUMMARY_WAIT_MS = 15_000
/** The least time between the starts of two requests worfy makes by itself. */
export const SUMMARY_EVERY_MS = 20_000
/** The longest one request may take. */
export const SUMMARY_TIMEOUT_MS = 60_000
/** The most characters of a text shown and kept. */
export const SUMMARY_TEXT_MAX = 4_000

/** The text as the section's file keeps it: with the names of its hidden values, never the values. */
export interface KeptSummary {
  id: string
  at: number
  text: string
  marks: SummaryMark[]
}

/** The digest of the records, and how its hidden values are opened in the answer. */
export interface SummaryDigest {
  text: string
  open(answer: string): string
}

export interface SummaryTellerDeps {
  now(): number
  /** Whether the Assistant runs. */
  on(): boolean
  /** The records of the state now. */
  entries(): SummaryEntry[]
  /** A promise when it reads the files of Tickets first. */
  digest(entries: readonly SummaryEntry[]): SummaryDigest | Promise<SummaryDigest>
  instructions(): string
  ask: SummaryAsk
  gate(byHand: boolean): WakeVerdict
  /** Notes what a request cost. */
  spent(spend: SummarySpend): void
  kept(): KeptSummary | undefined
  /** Keeps the text; undefined: there is nothing to tell any more. */
  keep(text: KeptSummary | undefined): void
  /** The kept text without its hidden values, for one whose values are gone with the process. */
  closed(text: string): string
  newId(): string
  /** Told after each change of view(). */
  changed(): void
  /** Never gets a word of the digest or of the answer. */
  log(message: string, error?: unknown): void
}

/**
 * The text of an answer, cut to SUMMARY_TEXT_MAX: after its last whole line, so no mark of its form is torn (what the marks
 * are: src/shared/assistant/summary-marks.ts). One line longer than that is cut in it, never inside a hidden value's
 * name, and its last `**` without a pair goes.
 */
export function textOf(answer: string): string {
  const text = answer.replace(/\r/gu, '').replace(/[ \t]+\n/gu, '\n').replace(/\n{3,}/gu, '\n\n').trim()
  if (text.length <= SUMMARY_TEXT_MAX) return text
  const lines = text.slice(0, SUMMARY_TEXT_MAX - 2).lastIndexOf('\n')
  if (lines !== -1) return `${text.slice(0, lines).trimEnd()}\n…`
  const cut = cutMasked(text, SUMMARY_TEXT_MAX - 1).replace(/\*+$/u, '')
  const open = cut.lastIndexOf('**')
  return `${cut.split('**').length % 2 === 0 ? cut.slice(0, open) + cut.slice(open + 2) : cut}…`
}

const nameOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown error')

export class SummaryTeller {
  private readonly watchers = new Set<unknown>()
  /** `lost`: it is of an earlier process, and its hidden values went with that. */
  private text: { kept: KeptSummary; shown: string; lost: boolean } | null = null
  private writing = false
  private problem: SummaryProblem | null = null
  /** The state the last request failed for. */
  private failed: SummaryMark[] | null = null
  /** The request that is planned: when it is due, since when, and the state that made it. */
  private plan: { timer: ReturnType<typeof setTimeout>; since: number; marks: SummaryMark[] } | null = null
  private out: AbortController | null = null
  private lastStart = Number.NEGATIVE_INFINITY
  private soon: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private told: string

  constructor(private readonly deps: SummaryTellerDeps) {
    this.read()
    this.told = JSON.stringify(this.view())
  }

  private read(): void {
    const kept = this.deps.kept()
    const shown = kept === undefined ? '' : this.deps.closed(kept.text)
    this.text = kept === undefined ? null : { kept, shown, lost: shown !== kept.text }
  }

  /** The kept text is another one: the Assistant moved (worfy-assistant-home ticket 05). What a request that is out answers must not be written over it. */
  reload(): void {
    this.out?.abort()
    this.failed = null
    this.problem = null
    this.read()
    this.look()
  }

  view(): Omit<SummaryText, 'rating'> {
    return { shown: this.text === null ? null : { id: this.text.kept.id, at: this.text.kept.at, text: this.text.shown }, writing: this.writing, problem: this.problem }
  }

  /** `watcher` shows the tab Summary from now on. */
  open(watcher: unknown): void {
    this.watchers.add(watcher)
    this.look()
  }

  /** It no longer does. */
  close(watcher: unknown): void {
    if (this.watchers.delete(watcher)) this.look()
  }

  /**
   * Something may have changed: one look after the work of this turn, however many times it is said. With no tab open only
   * while a request is out, the one of the button: turning the Assistant off stops that too.
   */
  signal(): void {
    if (this.soon !== null || this.stopped || (this.watchers.size === 0 && this.out === null)) return
    this.soon = setTimeout(() => {
      this.soon = null
      this.look()
    }, 0)
  }

  /** The person's button: a request now, whatever the last one ended with. */
  again(): void {
    if (this.stopped || this.out !== null) return
    this.request(true)
    this.tell()
  }

  stop(): void {
    this.stopped = true
    this.unplan()
    if (this.soon !== null) clearTimeout(this.soon)
    this.out?.abort()
  }

  private tell(): void {
    const view = JSON.stringify(this.view())
    if (view === this.told) return
    this.told = view
    this.deps.changed()
  }

  private unplan(): void {
    if (this.plan !== null) clearTimeout(this.plan.timer)
    this.plan = null
  }

  /** Looks at the state now: marks the text, plans a request, or lets both be. */
  private look(): void {
    if (this.stopped) return
    try {
      this.decide()
    } catch (error) {
      this.unplan()
      this.writing = this.out !== null
      this.unread(error)
    }
    this.tell()
  }

  private decide(): void {
    this.writing = this.out !== null
    if (this.isOff()) return
    if (this.watchers.size === 0) return this.unplan()
    const now = this.deps.now()
    const entries = this.deps.entries()
    const marks = marksOf(entries)
    // Before the look at the marks: once all it told of left by its age, no change says that the text is old.
    if (marks.length === 0) return this.nothing()
    if (!this.stale(marks, now)) {
      this.unplan()
      this.failed = null
      this.problem = null
      return
    }
    if (this.out !== null) return
    if (this.failed !== null && !marksChanged(this.failed, marks, now)) return this.unplan()
    if (!this.allowed(false, marks)) return this.unplan()
    this.writing = true
    if (this.plan !== null && !marksChanged(this.plan.marks, marks, now)) return
    const since = this.plan?.since ?? now
    this.unplan()
    // A start past `now` (the clock went back) counts as `now`.
    const due = Math.max(Math.min(now + SUMMARY_PAUSE_MS, since + SUMMARY_WAIT_MS), Math.min(now, this.lastStart) + SUMMARY_EVERY_MS)
    const timer = setTimeout(() => {
      this.plan = null
      this.request(false)
      this.tell()
    }, Math.max(0, due - now))
    this.plan = { timer, since, marks }
  }

  /** Off: nothing goes, and what is out stops. */
  private isOff(): boolean {
    if (this.deps.on()) {
      if (this.problem?.kind === 'off') this.problem = null
      return false
    }
    this.unplan()
    this.out?.abort()
    this.writing = false
    this.problem = { kind: 'off', until: null }
    return true
  }

  private stale(marks: readonly SummaryMark[], now: number): boolean {
    return this.text === null || this.text.lost || marksChanged(this.text.kept.marks, marks, now)
  }

  /** Nothing goes on: no request, and no text about what is gone. */
  private nothing(): void {
    this.unplan()
    this.failed = null
    this.problem = null
    if (this.text === null) return
    this.text = null
    this.keep(undefined)
  }

  /** Whether the Limits and the daily limit let a request go; if not, the reason stands until something changes. */
  private allowed(byHand: boolean, marks: SummaryMark[]): boolean {
    const verdict = this.deps.gate(byHand)
    if (verdict.ok) return true
    this.failed = marks
    this.problem = { kind: verdict.reason, until: verdict.until }
    return false
  }

  private request(byHand: boolean): void {
    this.unplan()
    this.writing = this.out !== null
    if (this.isOff() || this.out !== null || (!byHand && this.watchers.size === 0)) return
    const at = this.deps.now()
    let marks: SummaryMark[]
    let digest: SummaryDigest | Promise<SummaryDigest>
    let instructions: string
    try {
      const entries = this.deps.entries()
      marks = marksOf(entries)
      if (marks.length === 0) return this.nothing()
      if (!this.allowed(byHand, marks)) return
      digest = this.deps.digest(entries)
      instructions = this.deps.instructions()
    } catch (error) {
      this.problem = { kind: 'failed', until: null }
      this.unread(error)
      return
    }
    const abort = new AbortController()
    this.out = abort
    this.writing = true
    this.lastStart = at
    let late = false
    const timer = setTimeout(() => {
      late = true
      abort.abort()
    }, SUMMARY_TIMEOUT_MS)
    const send = async ({ text, open }: SummaryDigest): Promise<{ answer: string; open: SummaryDigest['open'] }> =>
      ({ answer: textOf(await this.deps.ask({ instructions, digest: text }, abort.signal, (spend) => this.spent(spend))), open })
    const sent = digest instanceof Promise
      ? digest.then((read) => {
          // Off, or the tab closed, while the Tickets were read: nothing went out, and nothing goes.
          if (!this.deps.on() || (!byHand && this.watchers.size === 0)) abort.abort()
          abort.signal.throwIfAborted()
          return send(read)
        })
      : send(digest)
    sent
      .then(({ answer, open }) => {
        // It may have come in the same moment as the stop.
        abort.signal.throwIfAborted()
        if (answer === '') throw new Error('the answer was empty')
        this.text = { kept: { id: this.deps.newId(), at, text: answer, marks }, shown: open(answer), lost: false }
        this.failed = null
        this.problem = null
        this.keep(this.text.kept)
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted && !late) return
        this.failed = marks
        this.problem = { kind: late ? 'timed-out' : 'failed', until: null }
        // The kind of the error alone: its text may quote what was sent.
        this.deps.log(`[assistant] the text of the Summary was not written (${late ? 'no answer in time' : nameOf(error)})`)
      })
      .finally(() => {
        clearTimeout(timer)
        this.out = null
        this.look()
      })
      .catch((error: unknown) => this.deps.log('[assistant] the Summary could not go on', error))
  }

  /** The kind of the error alone, as below: its text may quote what was read. */
  private unread(error: unknown): void {
    this.deps.log(`[assistant] the state of worfy could not be read for the Summary (${nameOf(error)})`)
  }

  private spent(spend: SummarySpend): void {
    try {
      this.deps.spent(spend)
    } catch (error) {
      this.deps.log('[assistant] the usage ledger could not note a request for the Summary', error)
    }
  }

  private keep(text: KeptSummary | undefined): void {
    try {
      this.deps.keep(text)
    } catch (error) {
      this.deps.log('[assistant] the text of the Summary could not be kept', error)
    }
  }
}
