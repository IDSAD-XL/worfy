// A lane the Claude Codes of the Assistant run in (worfy-assistant ticket 10; worfy-polish tickets 371, 558): one at a
// time. The Assistant has two (runner.ts): one of the automatic wakes, one of the Chat with its compaction (chat.ts), so
// neither waits for the other. What comes during one starts after it. stop() closes the running one and lets nothing
// behind it start (ADR-0114, decision 10).
//
// play() runs one Claude Code to its end and says how it ended; what to note and what to answer is its caller's.
import type { AgentEvent } from '../../../shared/agent/events'
import type { LimitsHit } from '../../../shared/autopilot/resume-at'
import { sdkMessageToEvents } from '../../../shared/vendors/claude/events'
import { EXIT_WAIT_MS, within } from '../../agent/session/process'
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
   * How long Claude Code may take to end by itself before it is closed, for a Session another Claude Code goes on with:
   * until its process is gone, what it writes of the conversation may not be on the disk (leave()). The answer does not
   * wait for it; the next run in the lane does. Absent: closed at once, and nothing waits for its process.
   */
  exitMs?: number
}

export class SessionLane {
  private queue: Promise<unknown> = Promise.resolve()
  private current: AssistantQuery | null = null
  /** The end of a Claude Code whose run is over already (exitMs). */
  private leaving: Promise<void> = Promise.resolve()
  private closed = false
  /** Settles at stop(). */
  private readonly stopping: Promise<void>
  private noteStop: () => void = () => undefined

  constructor(private readonly log: (message: string, error?: unknown) => void) {
    this.stopping = new Promise((done) => (this.noteStop = done))
  }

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
    this.noteStop()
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
    let started: AssistantQuery | null
    let gaveUp = false
    let onGiveUp: () => void = () => undefined
    const giveUp = (): void => {
      gaveUp = true
      onGiveUp()
    }
    // `step`, or null once the Session is given up on. Not a race with one long promise, which would keep each message to the end.
    const unlessLate = <T>(step: Promise<T>): Promise<T | null> =>
      new Promise((resolve, reject) => {
        onGiveUp = () => resolve(null)
        if (gaveUp) resolve(null)
        step.then(resolve, reject)
      })
    const tooLong = (): void => {
      timedOut = true
      this.log(`[assistant] ${options.label} ran past its time limit and is closed`)
      giveUp()
    }
    const timer = options.timeLimitMs === undefined ? undefined : setTimeout(tooLong, options.timeLimitMs)
    signal?.addEventListener('abort', giveUp)
    const release = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', giveUp)
    }
    const { exitMs } = options
    try {
      const starting = start()
      started = await unlessLate(starting)
      // The start counts too: one that never ends would hold everything behind it. A Claude Code that starts after all is closed.
      if (started === null) {
        if (exitMs === undefined) this.closeOnceCome(starting)
        else this.leaving = this.untilStop(this.leaveStart(starting, exitMs))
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
    try {
      // Stopped or dropped while it was starting.
      const early = cut()
      if (early !== null) return ended(early)
      for (;;) {
        const next = await unlessLate(messages.next())
        if (next === null) return ended(cut() ?? 'timed-out')
        const { value: message, done } = next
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
        return event?.type === 'result' ? ended('result', { event, raw: message }) : ended(cut() ?? 'no-result')
      }
    } catch (error) {
      const why = cut()
      if (why === null) this.log(`[assistant] ${options.label} broke`, error)
      return ended(why ?? 'broke')
    } finally {
      release()
      if (exitMs === undefined) {
        this.current = null
        query.close()
      } else this.leaving = this.untilStop(this.leave(query, messages, exitMs, cut() !== null))
    }
  }

  /** `gone`, or stop(): nothing starts after it, so nothing waits for a process any more. */
  private untilStop(gone: Promise<void>): Promise<void> {
    return Promise.race([gone, this.stopping])
  }

  /**
   * The end of a Claude Code another one goes on with. One that was cut in its work is interrupted first: that ends the
   * command that runs in it, which outlives a killed process, and Claude Code notes the cut in its transcript. It then
   * has `exitMs` to end by itself, as one that gave its `result` has, is closed, and its process is waited for to its
   * real exit: 7.5 s, then SIGKILL, then 2 s (exitedOrKilled). A process that outlives all of it is left with a warning in
   * the log, and the next message goes on all the same: held for good, the person would have no chat.
   */
  private async leave(query: AssistantQuery, messages: AsyncIterator<unknown>, exitMs: number, wasCut: boolean): Promise<void> {
    if (!this.closed) {
      this.current = query
      const end = async (): Promise<void> => {
        while ((await messages.next()).done !== true);
      }
      // How it ends changes nothing.
      const ended = end().catch(() => undefined)
      // One that cannot be interrupted is closed at once.
      const interrupted = async (): Promise<unknown> => query.interrupt?.().then(() => ended)
      await within(wasCut ? Promise.race([ended, interrupted().catch(() => undefined)]) : ended, exitMs)
      this.current = null
    }
    query.close()
    await query.exited?.()
  }

  /**
   * The end of a start that was given up on: its Claude Code ends as any other that was cut (leave()). One that did not
   * come within EXIT_WAIT_MS is waited for no longer, only closed when it comes, as a start that never ends would hold the
   * chat for good.
   */
  private async leaveStart(starting: Promise<AssistantQuery>, exitMs: number): Promise<void> {
    const come = starting.catch(() => null)
    if (await within(come, EXIT_WAIT_MS)) {
      const query = await come
      if (query !== null) await this.leave(query, query[Symbol.asyncIterator](), exitMs, true)
      return
    }
    this.log('[assistant] a Claude Code that was closed while it started has not started yet: the next one does not wait for it')
    this.closeOnceCome(starting)
  }

  private closeOnceCome(starting: Promise<AssistantQuery>): void {
    starting.then((query) => query.close()).catch(() => undefined)
  }
}
