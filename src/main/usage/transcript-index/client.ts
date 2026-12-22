// The main process's side of the transcript index (worfy-polish ticket 193): its questions go to the worker thread
// (worker.ts) as messages, and the answers come back; nothing of a transcript is parsed here. The worker starts at the
// first question; one that stopped (an error, an exit) fails the questions it had, and the next question starts it again.
// A question not answered within QUESTION_DEADLINE_MS fails, and its worker is stopped: one that hangs would otherwise
// hold every later read of the same scope, which waits for the read going on.
// An answer comes packed (pack.ts, worfy-polish ticket 249) and is taken a piece at a time under the label of its
// question (answerLabel): a clone of it would hold the thread in one piece, before any callback, so the main-thread
// watchdog could only write it as `unknown`.
import type { Worker } from 'node:worker_threads'
import { runLabelled } from '../../perf/watchdog'
import { unpacking, type Packed } from './pack'
import { answersOf, errorFrom, type IndexAnswers, type IndexMethod, type IndexQuestions, type IndexReply, type IndexRequest, type PortAnswers } from './protocol'

/** How long a question waits for its answer before its worker is stopped: a bound of the app, not of a test. */
export const QUESTION_DEADLINE_MS = 30_000

/** Marks the error of a question whose worker stopped (not one the index answered with). */
const STOPPED = Symbol('worker stopped')

/** Whether the question failed because the worker stopped, not on a file. */
export const workerStopped = (error: unknown): boolean => typeof error === 'object' && error !== null && STOPPED in error

/** Marks, beside STOPPED, the error of a question whose worker could not be loaded (audit-2026-12-21 ticket 06). */
const NOT_LOADED = Symbol('worker not loaded')

/** Whether the question failed because its worker could not be loaded: not made, or gone before its first message. */
const workerNotLoaded = (error: unknown): boolean => workerStopped(error) && NOT_LOADED in (error as object)

/** Whether a worker gone before its first message had loaded all the same: it ran out of memory on its first question. */
const outOfMemory = (error: Error): boolean => (error as { code?: unknown }).code === 'ERR_WORKER_OUT_OF_MEMORY'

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

const METHODS: readonly IndexMethod[] = ['projectTranscripts', 'workTrackTranscripts', 'otherProjects', 'readRun', 'runGrew', 'runTimeline', 'runClose', 'ledgerSessions', 'ledgerView', 'ledgerCache', 'subagents', 'bindingSignals', 'bindingFile', 'agentTurn']

/** A port whose every question goes through `go`. */
function portOf(go: <M extends IndexMethod>(method: M, args: IndexQuestions[M]['args']) => Promise<IndexQuestions[M]['answer']>): TranscriptIndexPort {
  return Object.fromEntries(METHODS.map((method) => [method, (...args: unknown[]) => go(method, args as never)])) as unknown as TranscriptIndexPort
}

/** The index in a worker thread that `start` makes. */
export class WorkerIndex {
  private worker: Worker | null = null
  private next = 0
  private readonly waiting = new Map<number, { worker: Worker; method: IndexMethod; timer: NodeJS.Timeout; resolve: (answer: unknown) => void; reject: (error: Error) => void }>()
  /** Its questions as a port. */
  readonly port: TranscriptIndexPort = portOf((method, args) => this.ask(method, args))

  /** `deadlineMs`: how long a question waits for its answer (QUESTION_DEADLINE_MS). */
  constructor(
    private readonly start: () => Worker,
    private readonly deadlineMs: number = QUESTION_DEADLINE_MS,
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
    this.worker = null
    if (worker !== null) await worker.terminate()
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
      const timer = setTimeout(() => {
        // No answer in time: the worker hangs. It is stopped, its questions fail, and the next one starts another.
        if (this.worker === worker) this.worker = null
        this.fail(worker, Object.assign(new Error(`The transcript index did not answer ${method} within ${this.deadlineMs} ms`), { [STOPPED]: true }))
        void worker.terminate()
      }, this.deadlineMs)
      timer.unref()
      this.waiting.set(id, { worker, method, timer, resolve: resolve as (answer: unknown) => void, reject })
      worker.postMessage({ id, method, args } as IndexRequest)
    })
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
    const worker = this.start()
    // The worker never keeps the app running: it quits when the app does.
    worker.unref()
    let loaded = false
    worker.on('message', (reply: IndexReply) => {
      loaded = true
      this.settle(reply)
    })
    const stopped = (cause: Error): void => {
      // One this side stopped (close) is no longer `this.worker`: that says nothing of its load.
      const notLoaded = !loaded && this.worker === worker && !outOfMemory(cause)
      if (this.worker === worker) this.worker = null
      this.fail(worker, Object.assign(cause, { [STOPPED]: true }, notLoaded ? { [NOT_LOADED]: true } : {}))
    }
    worker.on('error', stopped)
    worker.on('exit', (code) => stopped(new Error(`The transcript index stopped (exit code ${code})`)))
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
