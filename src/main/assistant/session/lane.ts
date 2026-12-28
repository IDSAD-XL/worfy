// A lane the Claude Codes of the Assistant run in (worfy-assistant ticket 10; worfy-polish tickets 371, 558): one at a
// time. The Assistant has two (runner.ts): one of the automatic wakes, one of the Chat with its compaction (chat.ts), so
// neither waits for the other. What comes during one starts after it. stop() closes the running one and lets nothing
// behind it start (ADR-0114, decision 10).
//
// play() runs one Claude Code to its end and says how it ended; what to note and what to answer is its caller's.
import type { AgentEvent } from '../../../shared/agent/events'
import type { LimitsHit } from '../../../shared/autopilot/resume-at'
import { sdkMessageToEvents } from '../../../shared/vendors/claude/events'
import { ASSISTANT_SESSION_MODEL, type AssistantQuery } from '../../vendors/claude/assistant-session'
import { SILENT } from './silence'

/** A message of the SDK, unparsed. */
export type SdkRecord = Record<string, unknown>

export const isRecord = (value: unknown): value is SdkRecord => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * How one Claude Code ended. `result`: it gave one; `no-result`: it ended without; `broke`: it threw; `not-started`: it
 * never ran; `timed-out`, `stopped`, `dropped`: closed by its time limit or its silence, by stop(), by its caller's signal.
 */
export type PlayEnd = 'result' | 'no-result' | 'broke' | 'not-started' | 'timed-out' | 'stopped' | 'dropped'

export interface Played {
  end: PlayEnd
  /** The model Claude Code said it runs on; the alias it was asked for until then. */
  model: string
  /** Its `result`: read, and as it came. */
  result: { event: Extract<AgentEvent, { type: 'result' }>; raw: SdkRecord } | null
  /** The refusal of the Limits it told of last, as it came; null once it went on past it. */
  refusal: LimitsHit | null
  /** The code of the Agent SDK for a last request that failed (SDKAssistantMessageError); null when it did not fail. */
  errorCode: string | null
}

export interface PlayOptions {
  /** For the log: what runs. */
  label: string
  /** How long it may run, its start included. Absent: `signal` alone ends it. */
  timeLimitMs?: number
  /** Told of each message before the `result`'s end is read. A throw is logged and changes nothing. */
  onMessage?: (message: SdkRecord) => void
  /** Aborted: this Claude Code is closed, `timed-out` when the reason is SILENT, else `dropped`. */
  signal?: AbortSignal
  /**
   * How long Claude Code may take to end by itself after its `result` before it is closed, for a Session another
   * Claude Code goes on with: until it ended, what it writes of the conversation may not be on the disk. The answer does
   * not wait for it; the next run in the lane does. Absent: closed at once.
   */
  exitMs?: number
  /** The same for one closed before its `result`: how long its process outlives close(), which tells nothing of its end. */
  cutMs?: number
}

export class SessionLane {
  private queue: Promise<unknown> = Promise.resolve()
  private current: AssistantQuery | null = null
  /** The end of a Claude Code whose run is over already (exitMs, cutMs). */
  private leaving: Promise<void> = Promise.resolve()
  private closed = false

  constructor(private readonly log: (message: string, error?: unknown) => void) {}

  /** Whether stop() was called: nothing starts any more. */
  get stopped(): boolean {
    return this.closed
  }

  /** Runs `work` once everything before it ended. */
  run<T>(work: () => Promise<T>): Promise<T> {
    const done = this.queue.then(work)
    this.queue = done.then(
      () => this.leaving,
      () => this.leaving,
    )
    return done
  }

  /** Resolves once the last Claude Code that ran is gone, its time to end included. */
  gone(): Promise<void> {
    return this.leaving
  }

  stop(): void {
    this.closed = true
    this.current?.close()
  }

  /** Runs the Claude Code `start` answers up to its `result`, inside run(), and closes it. */
  async play(start: () => Promise<AssistantQuery>, options: PlayOptions): Promise<Played> {
    let model: string = ASSISTANT_SESSION_MODEL
    let refusal: Played['refusal'] = null
    let errorCode: Played['errorCode'] = null
    const ended = (end: PlayEnd, result: Played['result'] = null): Played => ({ end, model, result, refusal, errorCode })
    const { signal } = options
    let timedOut = false
    // Closed, not by its result.
    const cut = (): PlayEnd | null => {
      if (this.closed) return 'stopped'
      if (signal?.aborted === true) return signal.reason === SILENT ? 'timed-out' : 'dropped'
      return timedOut ? 'timed-out' : null
    }
    await this.leaving
    // Stopped, or dropped, while the one before it ended: a second try of the Chat waits here, inside its turn in the lane.
    const before = cut()
    if (before !== null) return ended(before)
    let started: AssistantQuery | null = null
    let giveUp: () => void = () => undefined
    const late = new Promise<null>((done) => (giveUp = () => done(null)))
    const drop = (): void => {
      started?.close()
      giveUp()
    }
    const tooLong = (): void => {
      timedOut = true
      this.log(`[assistant] ${options.label} ran past its time limit and is closed`)
      drop()
    }
    const timer = options.timeLimitMs === undefined ? undefined : setTimeout(tooLong, options.timeLimitMs)
    signal?.addEventListener('abort', drop)
    const release = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', drop)
    }
    try {
      const starting = start()
      started = await Promise.race([starting, late])
      // The start counts too: one that never ends would hold everything behind it. A Claude Code that starts after all is closed.
      if (started === null) {
        starting.then((query) => query.close()).catch(() => undefined)
        release()
        return ended(cut() ?? 'timed-out')
      }
    } catch (error) {
      release()
      this.log(`[assistant] ${options.label} did not start`, error)
      return ended('not-started')
    }
    const query = started
    this.current = query
    const messages = query[Symbol.asyncIterator]()
    let left = false
    try {
      // Stopped or dropped while it was starting.
      const early = cut()
      if (early !== null) return ended(early)
      for (;;) {
        const { value: message, done } = await messages.next()
        if (done === true) return ended(cut() ?? 'no-result')
        if (!isRecord(message)) continue
        if (message.type === 'system' && message.subtype === 'init' && typeof message.model === 'string') model = message.model
        if (message.type === 'assistant') {
          errorCode = typeof message.error === 'string' ? message.error : null
          if (errorCode === null) refusal = null
        }
        if (message.type === 'rate_limit_event')
          for (const event of sdkMessageToEvents(message)) {
            // Each status takes the place of the one before; a refusal follows its own.
            if (event.type === 'limits') refusal = null
            if (event.type === 'limit_reached') refusal = { window: event.windowId, resetsAt: event.resetsAt }
          }
        try {
          options.onMessage?.(message)
        } catch (error) {
          this.log(`[assistant] a message of ${options.label} was not taken`, error)
        }
        if (message.type !== 'result') continue
        const [event] = sdkMessageToEvents(message)
        if (options.exitMs !== undefined && cut() === null) {
          left = true
          this.leaving = this.leave(query, messages, options.exitMs)
        }
        return event?.type === 'result' ? ended('result', { event, raw: message }) : ended(cut() ?? 'no-result')
      }
    } catch (error) {
      const why = cut()
      if (why === null) this.log(`[assistant] ${options.label} broke`, error)
      return ended(why ?? 'broke')
    } finally {
      release()
      if (!left) {
        this.current = null
        query.close()
        const { cutMs } = options
        if (cutMs !== undefined && !this.closed && cut() !== null) this.leaving = new Promise((done) => setTimeout(done, cutMs))
      }
    }
  }

  /** Waits for a Claude Code that gave its `result` to end by itself, and closes it after `exitMs` at the latest. */
  private async leave(query: AssistantQuery, messages: AsyncIterator<unknown>, exitMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<void>((done) => (timer = setTimeout(done, exitMs)))
    const end = async (): Promise<void> => {
      while ((await messages.next()).done !== true);
    }
    // It gave its answer: how it ends changes nothing.
    await Promise.race([end().catch(() => undefined), late])
    clearTimeout(timer)
    this.current = null
    query.close()
  }
}
