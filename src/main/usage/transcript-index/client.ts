// The main process's side of the transcript index (worfy-polish ticket 193): its questions go to the worker thread
// (worker.ts) as messages, and the answers come back; nothing of a transcript is parsed here. The worker starts at the
// first question; one that stopped (an error, an exit) fails the questions it had, and the next question starts it again.
// A worker that hangs is stopped, and its questions fail: it would otherwise hold every later read of the same scope,
// which waits for the read going on. It hangs when a question waits for QUESTION_DEADLINE_MS and nothing came from it all
// that time, no answer and no word that it works on (worfy-polish ticket 619): a long question alone stops no worker,
// for the next one would load the whole index again. What came while this thread stood still is taken before it is judged.
// A question a working worker does not answer within LONGEST_QUESTION_MS fails alone.
// An answer comes packed (pack.ts, worfy-polish ticket 249) and is taken a piece at a time under the label of its
// question (answerLabel): a clone of it would hold the thread in one piece, before any callback, so the main-thread
// watchdog could only write it as `unknown`.
import type { Worker } from 'node:worker_threads'
import { runLabelled } from '../../perf/watchdog'
import type { ChangeNote } from './changes'
import { unpacking, type Packed } from './pack'
import { answersOf, errorFrom, type IndexAnswers, type IndexMethod, type IndexQuestions, type IndexReply, type IndexRequest, type PortAnswers, type WorkingNote } from './protocol'

/** How long a question waits with nothing heard from its worker before that is stopped: a bound of the app, not of a test. */
export const QUESTION_DEADLINE_MS = 30_000

/**
 * How long a question waits for a worker that works on: past it the question fails, the worker stays. Ten times the
 * deadline: the first read of a history of gigabytes takes a part of it on a busy Machine.
 */
export const LONGEST_QUESTION_MS = 10 * QUESTION_DEADLINE_MS

/**
 * A timer that comes later than this slept, or this thread did: the worker is given as long to be heard before it is judged.
 * After a sleep of the computer both wake together, and the worker says that it works within a second (worker.ts).
 */
export const GRACE_MS = 3_000

/** Marks the error of a question a working worker did not answer within LONGEST_QUESTION_MS. */
const TOO_LONG = Symbol('question took too long')

/** Whether the question failed because it took too long, not on a file: the worker works on, and it may be asked again. */
export const tookTooLong = (error: unknown): boolean => typeof error === 'object' && error !== null && TOO_LONG in error

/** Marks the error of a question whose worker stopped (not one the index answered with). */
const STOPPED = Symbol('worker stopped')

/** Whether the question failed because the worker stopped, not on a file. */
export const workerStopped = (error: unknown): boolean => typeof error === 'object' && error !== null && STOPPED in error

/** Marks, beside STOPPED, the error of a question whose worker could not be loaded (audit-2026-12-21 ticket 06). */
const NOT_LOADED = Symbol('worker not loaded')

/** Whether the question failed because its worker could not be loaded: not made, or gone before its first message. */
const workerNotLoaded = (error: unknown): boolean => workerStopped(error) && NOT_LOADED in (error as object)

/**
 * The label under which the main-thread watchdog (src/main/perf/watchdog.ts) writes the time the main process spends
 * taking an answer to `method` (worfy-polish ticket 249).
 */
export const answerLabel = (method: IndexMethod): string => `transcriptIndex.${method}`

/**
 * Takes a packed answer (pack.ts) a piece at a time, each piece in a task of its own under `label`, the thread given
 * back between them; then gives the answer to `resolve`. An answer of one piece is given at once.
 */
function take(packed: Packed, label: string, resolve: (answer: unknown) => void, reject: (error: Error) => void): void {
  const steps = unpacking(packed)
  const step = (): void =>
    runLabelled(label, () => {
      let next: IteratorResult<void, unknown>
      try {
        next = steps.next()
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
        return
      }
      if (next.done === true) resolve(next.value)
      else setImmediate(step)
    })
  step()
}

/** What the Limits ledger, Work track, the Flight Recorder, the readers of Subagents and Bindings and the Sequence view (an old turn) ask the transcript index. */
export type TranscriptIndexPort = PortAnswers

const METHODS: readonly IndexMethod[] = ['projectTranscripts', 'workTrackTranscripts', 'otherProjects', 'readRun', 'runGrew', 'runTimeline', 'runClose', 'ledgerSessions', 'ledgerView', 'ledgerCache', 'subagents', 'bindingSignals', 'bindingFile', 'sessionBranches', 'agentTurn']

/** A port whose every question goes through `go`. */
function portOf(go: <M extends IndexMethod>(method: M, args: IndexQuestions[M]['args']) => Promise<IndexQuestions[M]['answer']>): TranscriptIndexPort {
  return Object.fromEntries(METHODS.map((method) => [method, (...args: unknown[]) => go(method, args as never)])) as unknown as TranscriptIndexPort
}

/** A question on its way: when it was asked, a sleep since left out, and the timer that looks after it (WorkerIndex.look). */
interface Asked {
  worker: Worker
  method: IndexMethod
  at: number
  timer: NodeJS.Timeout
  resolve: (answer: unknown) => void
  reject: (error: Error) => void
}

/**
 * The index in a worker thread that `start` makes; `stopped` says that this side stopped the one before, so what that
 * one was loading is no broken file (store.ts).
 */
export class WorkerIndex {
  private worker: Worker | null = null
  private stopped = false
  private next = 0
  private readonly waiting = new Map<number, Asked>()
  /** When each worker was heard last: an answer, or a word that it works on (worker.ts). A note of changed Sessions is neither: its watch goes on while a read hangs. */
  private readonly heardAt = new WeakMap<Worker, number>()
  /** Its questions as a port. */
  readonly port: TranscriptIndexPort = portOf((method, args) => this.ask(method, args))

  /** `deadlineMs`: QUESTION_DEADLINE_MS; `longestMs`: LONGEST_QUESTION_MS; `graceMs`: GRACE_MS. */
  constructor(
    private readonly start: (stopped: boolean) => Worker,
    private readonly deadlineMs: number = QUESTION_DEADLINE_MS,
    private readonly longestMs: number = LONGEST_QUESTION_MS,
    private readonly graceMs: number = GRACE_MS,
  ) {}

  /**
   * Has the worker save what changed, and waits for it at most `ms` — synchronously: the app calls it while it quits,
   * when no later turn of the event loop is sure to come. No worker — nothing to save.
   */
  flushSync(ms: number): boolean {
    if (this.worker === null) return true
    const done = new SharedArrayBuffer(4)
    this.worker.postMessage({ id: this.next++, method: 'flush', done } satisfies IndexRequest)
    return Atomics.wait(new Int32Array(done), 0, 0, ms) !== 'timed-out'
  }

  /** Stops the worker; the questions it had fail. */
  async close(): Promise<void> {
    const worker = this.worker
    if (worker !== null) await this.stop(worker)
  }

  private stop(worker: Worker): Promise<number> {
    if (this.worker === worker) {
      this.worker = null
      this.stopped = true
    }
    return worker.terminate()
  }

  private ask<M extends IndexMethod>(method: M, args: IndexQuestions[M]['args']): Promise<IndexQuestions[M]['answer']> {
    let worker: Worker
    try {
      worker = this.running()
    } catch (cause) {
      return Promise.reject(Object.assign(cause instanceof Error ? cause : new Error(String(cause)), { [STOPPED]: true, [NOT_LOADED]: true }))
    }
    const id = this.next++
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { worker, method, at: performance.now(), timer: this.look(id, Math.min(this.deadlineMs, this.longestMs)), resolve: resolve as (answer: unknown) => void, reject })
      worker.postMessage({ id, method, args } as IndexRequest)
    })
  }

  /**
   * Looks after question `id` in `ms`. A timer that comes late, as this thread stood still, comes before the messages
   * that waited meanwhile: they are taken first (setImmediate runs after them in the same turn of the event loop).
   */
  private look(id: number, ms: number): NodeJS.Timeout {
    const due = performance.now() + ms
    return setTimeout(() => setImmediate(() => this.judge(id, performance.now() - due)), Math.max(1, Math.ceil(ms))).unref()
  }

  /**
   * Whether the worker of a question that still waits hangs, or the question alone takes too long; else it waits on. `late`:
   * how much later than asked the look comes. Past graceMs the computer slept, and the worker with it: the sleep is no
   * wait of the question, and the worker has graceMs to be heard.
   */
  private judge(id: number, late: number): void {
    const asked = this.waiting.get(id)
    if (asked === undefined) return
    if (late > this.graceMs) {
      asked.at += late
      asked.timer = this.look(id, this.graceMs)
      return
    }
    const { worker, method, at, reject } = asked
    const now = performance.now()
    const silence = this.deadlineMs - (now - Math.max(at, this.heardAt.get(worker) ?? -Infinity))
    if (silence <= 0) {
      // It is stopped, its questions fail, and the next one starts another.
      this.fail(worker, Object.assign(new Error(`The transcript index did not answer ${method} within ${this.deadlineMs} ms`), { [STOPPED]: true }))
      void this.stop(worker)
      return
    }
    const left = this.longestMs - (now - at)
    if (left <= 0) {
      this.waiting.delete(id)
      reject(Object.assign(new Error(`The transcript index did not answer ${method} within ${this.longestMs} ms, though it works on`), { [TOO_LONG]: true }))
      return
    }
    asked.timer = this.look(id, Math.min(silence, left))
  }

  /** Fails every question `worker` had with `error`. */
  private fail(worker: Worker, error: Error): void {
    for (const [id, asked] of this.waiting) {
      if (asked.worker !== worker) continue
      this.waiting.delete(id)
      clearTimeout(asked.timer)
      asked.reject(error)
    }
  }

  /**
   * The reply to a question: the question is answered, so its deadline ends here, and a worker that stops while its
   * answer is still being taken fails it no more. A packed answer is taken a piece at a time (take).
   */
  private settle(reply: IndexReply): void {
    const asked = this.waiting.get(reply.id)
    if (asked === undefined) return
    this.waiting.delete(reply.id)
    clearTimeout(asked.timer)
    if (!reply.ok) asked.reject(errorFrom(reply.error))
    else if ('packed' in reply) take(reply.packed, answerLabel(asked.method), asked.resolve, asked.reject)
    else asked.resolve(reply.answer)
  }

  private running(): Worker {
    if (this.worker !== null) return this.worker
    const worker = this.start(this.stopped)
    this.stopped = false
    // The worker never keeps the app running: it quits when the app does.
    worker.unref()
    // Its first message says that it loaded (worker.ts); any message does.
    let loaded = false
    worker.on('message', (message: IndexReply | WorkingNote | ChangeNote) => {
      loaded = true
      if ('id' in message || 'working' in message) this.heardAt.set(worker, performance.now())
      if ('id' in message) this.settle(message)
    })
    let cause: Error | null = null
    worker.on('error', (error: Error) => {
      cause = error
    })
    // Judged at the exit, which follows an error too: every message of the worker has come by then.
    worker.on('exit', (code) => {
      // One this side stopped (close) is no longer `this.worker`: that says nothing of its load.
      const notLoaded = !loaded && this.worker === worker
      if (this.worker === worker) this.worker = null
      this.fail(worker, Object.assign(cause ?? new Error(`The transcript index stopped (exit code ${code})`), { [STOPPED]: true }, notLoaded ? { [NOT_LOADED]: true } : {}))
    })
    this.worker = worker
    return worker
  }
}

/** The index answering in this thread: a test's, or the app's when its worker cannot be loaded. */
export function inThread(index: IndexAnswers): TranscriptIndexPort {
  return answersOf(index)
}

/**
 * The worker's index, or `local` (the index in this thread) once the worker could not be loaded: a build whose worker
 * file cannot be loaded keeps the ledger and Work track working, as they worked before the worker, and says so once. A
 * worker that loaded and then hung or stopped, even at its first question, fails that question only: the next one starts
 * another, as the parse of the transcripts stays off this thread (ADR-0116).
 */
export function withFallback(worker: TranscriptIndexPort, local: () => TranscriptIndexPort, warn: (message: string) => void = console.warn): TranscriptIndexPort {
  let fallback: TranscriptIndexPort | null = null
  let answered = false
  return portOf(async (method, args) => {
    const ask = (port: TranscriptIndexPort) => (port[method] as (...each: typeof args) => Promise<IndexQuestions[typeof method]['answer']>)(...args)
    if (fallback !== null) return ask(fallback)
    try {
      const answer = await ask(worker)
      answered = true
      return answer
    } catch (error) {
      if (answered || !workerNotLoaded(error)) throw error
      warn(`worfy: the transcript index runs in the main process: its worker did not start (${error instanceof Error ? error.message : String(error)})`)
      fallback ??= local()
      return ask(fallback)
    }
  })
}
