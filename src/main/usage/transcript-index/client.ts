// The main process's side of the transcript index (worfy-polish ticket 193): its questions go to the worker thread
// (worker.ts) as messages, and the answers come back; nothing of a transcript is parsed here. The worker starts at the
// first question; one that stopped (an error, an exit) fails the questions it had, and the next question starts it again.
// A question not answered within QUESTION_DEADLINE_MS fails, and its worker is stopped: one that hangs would otherwise
// hold every later read of the same scope, which waits for the read going on.
import type { Worker } from 'node:worker_threads'
import { answersOf, errorFrom, type IndexAnswers, type IndexMethod, type IndexQuestions, type IndexReply, type IndexRequest, type PortAnswers } from './protocol'

/** How long a question waits for its answer before its worker is stopped: a bound of the app, not of a test. */
export const QUESTION_DEADLINE_MS = 30_000

/** Marks the error of a question whose worker stopped (not one the index answered with). */
const STOPPED = Symbol('worker stopped')

/** Whether the question failed because the worker stopped, not on a file. */
export const workerStopped = (error: unknown): boolean => typeof error === 'object' && error !== null && STOPPED in error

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
  private readonly waiting = new Map<number, { worker: Worker; resolve: (answer: unknown) => void; reject: (error: Error) => void }>()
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
      return Promise.reject(Object.assign(cause instanceof Error ? cause : new Error(String(cause)), { [STOPPED]: true }))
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
      const done = <T>(settle: (value: T) => void) => (value: T): void => {
        clearTimeout(timer)
        settle(value)
      }
      this.waiting.set(id, { worker, resolve: done(resolve as (answer: unknown) => void), reject: done(reject) })
      worker.postMessage({ id, method, args } as IndexRequest)
    })
  }

  /** Fails every question `worker` had with `error`. */
  private fail(worker: Worker, error: Error): void {
    for (const [id, asked] of this.waiting) {
      if (asked.worker !== worker) continue
      this.waiting.delete(id)
      asked.reject(error)
    }
  }

  private running(): Worker {
    if (this.worker !== null) return this.worker
    const worker = this.start()
    // The worker never keeps the app running: it quits when the app does.
    worker.unref()
    worker.on('message', (reply: IndexReply) => {
      const asked = this.waiting.get(reply.id)
      if (asked === undefined) return
      this.waiting.delete(reply.id)
      if (reply.ok) asked.resolve(reply.answer)
      else asked.reject(errorFrom(reply.error))
    })
    const stopped = (cause: Error): void => {
      if (this.worker === worker) this.worker = null
      this.fail(worker, Object.assign(cause, { [STOPPED]: true }))
    }
    worker.on('error', stopped)
    worker.on('exit', (code) => stopped(new Error(`The transcript index stopped (exit code ${code})`)))
    this.worker = worker
    return worker
  }
}

/** The index answering in this thread: a test's, or the app's when its worker cannot start. */
export function inThread(index: IndexAnswers): TranscriptIndexPort {
  return answersOf(index)
}

/**
 * The worker's index, or `local` (the index in this thread) once the worker failed before it ever answered: a build
 * whose worker file cannot be loaded keeps the ledger and Work track working, as they worked before the worker, and
 * says so once. A worker that answered and stopped later is started again at the next question.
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
      if (answered || !workerStopped(error)) throw error
      warn(`worfy: the transcript index runs in the main process: its worker did not start (${error instanceof Error ? error.message : String(error)})`)
      fallback ??= local()
      return ask(fallback)
    }
  })
}
