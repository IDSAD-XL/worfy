// The list of Results in main (worfy-results ticket 03; ADR-0120, point 3): one hub for the app, whatever the number of
// windows. A Project's list is read when a window first asks for it (`results.get`), then again on the events of its
// sources while any window is subscribed — the files of its Cards, the folders of its topics, a move of its main
// branch, a story made by the button kept (src/main/results/sources.ts says how each is followed). A Project is read
// at most once a second (`gapMs`): the events of a burst fold into one read after it. A list equal to the one before
// is not sent again. The last subscriber to leave stops following the Project's sources and drops its list: nothing is
// kept, and nothing is written anywhere (ADR-0120, point 7).
import type { Result } from '../../shared/results/result'

export interface ResultsSources {
  /** Every Result of the Project now, newest first. Rejects for a Project that is not in the list. */
  read(projectId: string): Promise<Result[]>
  /** Follows the sources of the Project: `changed` on each of their events. Answers the function that stops. */
  follow(projectId: string, changed: () => void): () => void
}

export interface ResultsTiming {
  /** The least time between the starts of two reads of one Project. */
  gapMs: number
  now: () => number
}

export const RESULTS_TIMING: ResultsTiming = { gapMs: 1000, now: () => Date.now() }

export type ResultsSend = (results: Result[]) => void

interface Followed {
  subscribers: Map<number | string, ResultsSend>
  /** The list as last read; null before the first read ended well. */
  results: Result[] | null
  /** The list last answered or sent, as JSON. */
  seen: string | null
  stop: () => void
  timer: ReturnType<typeof setTimeout> | null
  running: Promise<void> | null
  /** An event came while a read ran: one more read follows it. */
  dirty: boolean
  /** When the last read began. */
  readAt: number
}

export class ResultsHub {
  private readonly projects = new Map<string, Followed>()
  /** Reads of the sources so far; for tests. */
  reads = 0

  constructor(
    private readonly sources: ResultsSources,
    private readonly timing: ResultsTiming = RESULTS_TIMING,
  ) {}

  /** Subscribes `id` to the list of `projectId` (a second call replaces its `send`) and answers the list now. */
  async subscribe(projectId: string, id: number | string, send: ResultsSend): Promise<Result[]> {
    let project = this.projects.get(projectId)
    if (project === undefined) {
      const fresh: Followed = { subscribers: new Map(), results: null, seen: null, stop: () => undefined, timer: null, running: null, dirty: false, readAt: -Infinity }
      this.projects.set(projectId, fresh)
      fresh.stop = this.sources.follow(projectId, () => this.schedule(projectId, fresh))
      project = fresh
    }
    project.subscribers.set(id, send)
    if (project.results === null) {
      const error = await this.read(projectId, project)
      if (project.results === null) {
        this.unsubscribe(projectId, id)
        throw error ?? new Error(`the Results of ${projectId} could not be read`)
      }
    }
    return project.results
  }

  /**
   * Result `resultId` of Project `projectId`, null when the list has no such Result (worfy-results ticket 13: what
   * `results.file` serves a file of). The list kept while a window is subscribed — a Linked machine's window that
   * shows the Project is — otherwise one read of the sources, not kept. Rejects for a Project that is not in the list.
   */
  async find(projectId: string, resultId: string): Promise<Result | null> {
    const results = this.projects.get(projectId)?.results ?? (await this.sources.read(projectId))
    return results.find((result) => result.id === resultId) ?? null
  }

  /** Ends `id`'s subscription to `projectId`; the last one to leave stops following the Project. False when it had none. */
  unsubscribe(projectId: string, id: number | string): boolean {
    const project = this.projects.get(projectId)
    if (project === undefined || !project.subscribers.delete(id)) return false
    if (project.subscribers.size === 0) this.forget(projectId, project)
    return true
  }

  /** Ends every subscription of `id`, e.g. when its window is gone. */
  drop(id: number | string): void {
    for (const projectId of [...this.projects.keys()]) this.unsubscribe(projectId, id)
  }

  /** The Projects followed now; for tests. */
  get followed(): string[] {
    return [...this.projects.keys()]
  }

  close(): void {
    for (const [projectId, project] of [...this.projects]) this.forget(projectId, project)
  }

  private forget(projectId: string, project: Followed): void {
    if (this.projects.get(projectId) === project) this.projects.delete(projectId)
    if (project.timer !== null) clearTimeout(project.timer)
    project.timer = null
    try {
      project.stop()
    } catch (error) {
      console.error(`[results] could not stop following the sources of ${projectId}`, error)
    }
  }

  /** An event of a source: a read once the gap since the last one is over; one read for any number of events meanwhile. */
  private schedule(projectId: string, project: Followed): void {
    if (this.projects.get(projectId) !== project || project.timer !== null) return
    if (project.running !== null) {
      project.dirty = true
      return
    }
    const wait = Math.max(0, project.readAt + this.timing.gapMs - this.timing.now())
    project.timer = setTimeout(() => {
      project.timer = null
      void this.read(projectId, project)
    }, wait)
    project.timer.unref?.()
  }

  /** Reads the list and sends it to the subscribers when it changed; answers the error of a read that failed. */
  private read(projectId: string, project: Followed): Promise<unknown> {
    if (project.running !== null) return project.running.then(() => null)
    project.readAt = this.timing.now()
    let failure: unknown = null
    project.running = (async () => {
      this.reads += 1
      let results: Result[]
      try {
        results = await this.sources.read(projectId)
      } catch (error) {
        console.error(`[results] the Results of ${projectId} could not be read`, error)
        failure = error
        return
      }
      if (this.projects.get(projectId) !== project) return
      const first = project.results === null
      project.results = results
      const seen = JSON.stringify(results)
      if (seen === project.seen) return
      project.seen = seen
      // The first list is the answer of the subscribe that asked for it.
      if (first) return
      for (const send of [...project.subscribers.values()]) {
        try {
          send(results)
        } catch (error) {
          console.error('[results] a subscriber could not be told', error)
        }
      }
    })().finally(() => {
      project.running = null
      if (project.dirty) {
        project.dirty = false
        this.schedule(projectId, project)
      }
    })
    return project.running.then(() => failure)
  }
}
