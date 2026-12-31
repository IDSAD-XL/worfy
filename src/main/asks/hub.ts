// The hub of Asks (worfy-project-panel ticket 04; ADR-0119; spec, implementation decisions, the modules): one for the app,
// whatever the number of windows and Projects. It keeps the list of Asks of every Project of the Machine while anyone
// is subscribed, built with asksOf (src/shared/asks/asks.ts) over a snapshot of the primary sources (AskSources).
//
// - It polls nothing. The sources tell it when a Project's part may have changed (AsksHubSources.listen): a Session's
//   question or permission request, its state, a Ticket file, Acceptance, the PR inbox, an Autopilot journal line, a
//   Schedule. The sources are src/main/asks/sources.ts, over the app's parts of app.ts.
// - A Project's list is built at most once every `gapMs` (a second): the changes that come meanwhile fold into one
//   build at the end of the gap, and a change during a build into one build after it.
// - The same list is never sent twice: a build that gives the list the subscribers have sends nothing and keeps the
//   revision. A new list gets a revision larger than the one before it, and than any of an earlier hub (the time in
//   ms, at least), so a window takes the larger of two.
// - The first list of a Project is not sent: whoever wants it asks for it (list), as the hub of live state does with
//   its first state (src/main/claude-home/pulse.ts). It is sent when one who asked was refused, as the sources could not be
//   read then: nobody asks a second time (worfy-polish ticket 518).
// - A reader may have the texts of the Asks made its own way (AskWords): a Linked machine gets them masked
//   (linked.ts, worfy-polish ticket 272). Its list is the windows' one, made again from the same sources at each send
//   and each call, so it has the revision of theirs.
// - Two records are its own (store.ts): the answers to Tickets the owner sent («Sent»), and the failed Runs dismissed.
//   They are kept in the Project's data folder, so they live through a restart; nothing is written into a repository
//   (ADR-0005).
import { ANSWER_RECORD_MS, answerSent, asksOf, ticketAsked, type Ask, type AskList, type AskSources, type AskWords } from '../../shared/asks/asks'
import { waitsForYou } from '../../shared/acceptance/queue'
import { readAskRecords, writeAskRecords, type AskRecords } from './store'

export interface AsksProject {
  readonly id: string
  readonly path: string
}

/** What one Project's Asks are built from, but for the time and the hub's own records. */
export type ProjectAskSources = Omit<AskSources, 'now' | 'dismissedRuns' | 'ticketAnswers'> & {
  /** One of them could not be read, so an Ask that waits may be missing. */
  unread?: boolean
}

export interface AsksHubSources {
  /** The Projects of this Machine, in the order of its list. */
  projects: () => readonly AsksProject[]
  /** The sources of one Project's Asks now. */
  read: (project: AsksProject) => Promise<ProjectAskSources>
  /**
   * Starts telling the hub of changes: `changed(id)` when the sources of that Project may answer otherwise,
   * `changed(null)` when those of every Project may (the Project list changed). Answers the function that stops it.
   */
  listen: (changed: (projectId: string | null) => void) => () => void
  /** The data folder of a Project (src/main/projects/store.ts, dataDir), where the hub keeps its records. */
  dataDir: (projectId: string) => string
  log?: (message: string, error: unknown) => void
}

export interface AsksTiming {
  /** The shortest time between two builds of one Project's list. */
  gapMs: number
  now: () => number
}

export const ASKS_TIMING: AsksTiming = { gapMs: 1000, now: () => Date.now() }

export type AsksSend = (list: AskList) => void

/** How the texts of the Asks of `project` are made for one reader. */
export type WordsOf = (project: AsksProject) => AskWords

/** The longest delay setTimeout keeps; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1

const nn = (num: number): string => String(num).padStart(2, '0')

interface Kept {
  /** The list the subscribers have; null before the first build. */
  list: AskList | null
  /** The Asks of `list` and `whole` as JSON: what tells a new list from the same one. */
  key: string | null
  /** What the last build was made of, and it gave the Asks of `list`: the texts are made from it again for a reader with words of its own. */
  made: AskSources | null
  /** Whether every source of `list` could be read. */
  whole: boolean
  /** The sources of the last build: an answer sent is taken against the Ticket they hold. */
  sources: ProjectAskSources | null
  /** The hub's records of the Project, read from its file at the first need. */
  records: AskRecords | null
  /** When the last build began. */
  builtAt: number
  /** The build at the end of the gap. */
  timer: ReturnType<typeof setTimeout> | null
  building: Promise<void> | null
  /** A call of list() was refused as there was no list: the first one is sent. */
  refused: boolean
  /** A change came during the build: one more after it. */
  again: boolean
  /** The build when the oldest «Sent» answer turns «Not recorded yet». */
  recheck: ReturnType<typeof setTimeout> | null
}

export class AsksHub {
  private readonly subscribers = new Map<number | string, { send: AsksSend; words: WordsOf | undefined }>()
  private readonly kept = new Map<string, Kept>()
  private stopListening: (() => void) | null = null
  /** Bumped by stop(): a build that began before it keeps nothing. */
  private generation = 0
  /** The builds begun so far, by Project; for tests. */
  readonly builds = new Map<string, number>()

  constructor(
    private readonly sources: AsksHubSources,
    private readonly timing: AsksTiming = ASKS_TIMING,
  ) {}

  /** Subscribes `id` (once; a second call replaces its `send`) to every new list of any Project, its texts made by `words`. */
  subscribe(id: number | string, send: AsksSend, words?: WordsOf): void {
    this.subscribers.set(id, { send, words })
    if (this.stopListening === null) this.start()
  }

  /** Ends `id`'s subscription; the last one to leave stops the hub. False when it was not subscribed. */
  unsubscribe(id: number | string): boolean {
    if (!this.subscribers.delete(id)) return false
    if (this.subscribers.size === 0) this.stop()
    return true
  }

  /** The number of subscribers now; for tests. */
  get subscriberCount(): number {
    return this.subscribers.size
  }

  /** Whether the hub listens to its sources now; for tests. */
  get listening(): boolean {
    return this.stopListening !== null
  }

  close(): void {
    this.subscribers.clear()
    this.stop()
  }

  /** The Asks of a Project now: the list kept, or a build of it when there is none; its texts made by `words`. Throws for a Project not in the list. */
  async list(projectId: string, words?: WordsOf): Promise<AskList> {
    if (this.projectOf(projectId) === undefined) throw new Error(`No Project with id ${projectId}`)
    const kept = this.keep(projectId)
    // Without a subscriber nothing is listened to, so nothing kept is known to be current.
    if (this.stopListening === null) {
      kept.list = null
      kept.key = null
    }
    if (kept.building !== null) await kept.building
    if (kept.list === null) await this.build(projectId)
    if (kept.list === null) {
      kept.refused = true
      throw new Error(`The Asks of ${projectId} could not be read`)
    }
    return this.worded(kept.list, kept.made, words)
  }

  /**
   * Whether the list of a Project has every Ask that waits: false when a source of it could not be read, and before there is one.
   * What is missing in another list may wait all the same. A list is sent anew when this alone changes.
   */
  whole(projectId: string): boolean {
    return this.kept.get(projectId)?.whole === true
  }

  /**
   * Keeps an answer the owner sent to a Ticket that waits for them: its Ask reads «Sent», out of the count, until the
   * Ticket's `Status:`, `Blocked reason:` or question changes, and «Not recorded yet» after ANSWER_RECORD_MS without a change.
   * A second answer replaces the first. Throws when the Ticket does not wait for the owner's answer.
   */
  async markSent(projectId: string, ticket: { epic: string; num: number }): Promise<void> {
    const project = this.projectOf(projectId)
    if (project === undefined) throw new Error(`No Project with id ${projectId}`)
    const kept = this.keep(projectId)
    const sources = kept.sources ?? (await this.sources.read(project))
    const now = this.timing.now()
    const waiting = sources.tickets.find((each) => each.epic === ticket.epic && each.num === ticket.num)
    if (waiting === undefined || !waitsForYou(waiting)) throw new Error(`${ticket.epic} ${nn(ticket.num)} does not wait for your answer`)
    const records = this.recordsOf(projectId, kept)
    // An answer whose Ticket moved on since is recorded or moot: it goes, so the file does not grow.
    const pending = records.ticketAnswers.filter((answer) => {
      if (answer.epic === ticket.epic && answer.num === ticket.num) return false
      const its = sources.tickets.find((each) => each.epic === answer.epic && each.num === answer.num)
      return its === undefined || answerSent(answer, its, now) !== null
    })
    pending.push({ epic: ticket.epic, num: ticket.num, at: now, state: waiting.state, statusAt: waiting.statusAt ?? null, blockedReason: waiting.blockedReason ?? null, asked: ticketAsked(waiting) })
    this.keepRecords(projectId, kept, { ...records, ticketAnswers: pending })
  }

  /** Keeps the owner's Dismiss of a failed Run: its Resume Ask goes, and does not come back after a restart. */
  dismissRun(projectId: string, runId: string): void {
    if (this.projectOf(projectId) === undefined) throw new Error(`No Project with id ${projectId}`)
    const kept = this.keep(projectId)
    const records = this.recordsOf(projectId, kept)
    if (records.dismissedRuns.includes(runId)) return
    this.keepRecords(projectId, kept, { ...records, dismissedRuns: [...records.dismissedRuns, runId] })
  }

  private projectOf(projectId: string): AsksProject | undefined {
    return this.sources.projects().find((project) => project.id === projectId)
  }

  private keep(projectId: string): Kept {
    let kept = this.kept.get(projectId)
    if (kept === undefined) {
      kept = { list: null, key: null, made: null, whole: false, sources: null, records: null, builtAt: Number.NEGATIVE_INFINITY, timer: null, building: null, refused: false, again: false, recheck: null }
      this.kept.set(projectId, kept)
    }
    return kept
  }

  private recordsOf(projectId: string, kept: Kept): AskRecords {
    kept.records ??= readAskRecords(this.sources.dataDir(projectId))
    return kept.records
  }

  private keepRecords(projectId: string, kept: Kept, records: AskRecords): void {
    writeAskRecords(this.sources.dataDir(projectId), records)
    kept.records = records
    this.changed(projectId)
  }

  private start(): void {
    this.stopListening = this.sources.listen((projectId) => this.changed(projectId))
    this.changed(null)
  }

  private stop(): void {
    this.stopListening?.()
    this.stopListening = null
    this.generation += 1
    for (const kept of this.kept.values()) this.drop(kept)
    this.kept.clear()
  }

  private drop(kept: Kept): void {
    if (kept.timer !== null) clearTimeout(kept.timer)
    if (kept.recheck !== null) clearTimeout(kept.recheck)
    kept.timer = null
    kept.recheck = null
  }

  /** A change of one Project's sources, or of every Project's (null). Nothing while nobody is subscribed. */
  private changed(projectId: string | null): void {
    if (this.stopListening === null) return
    const ids = this.sources.projects().map((project) => project.id)
    for (const [id, kept] of this.kept) {
      if (ids.includes(id)) continue
      this.drop(kept)
      this.kept.delete(id)
    }
    if (projectId === null) for (const id of ids) this.schedule(id)
    else if (ids.includes(projectId)) this.schedule(projectId)
  }

  /** A build of the Project's list: now when the last began `gapMs` ago or more, else at the end of the gap. */
  private schedule(projectId: string): void {
    const kept = this.keep(projectId)
    if (kept.timer !== null) return
    if (kept.building !== null) {
      kept.again = true
      return
    }
    const wait = kept.builtAt + this.timing.gapMs - this.timing.now()
    if (wait <= 0) {
      void this.build(projectId)
      return
    }
    kept.timer = setTimeout(() => {
      kept.timer = null
      void this.build(projectId)
    }, wait)
    kept.timer.unref?.()
  }

  private build(projectId: string): Promise<void> {
    const kept = this.keep(projectId)
    if (kept.building !== null) return kept.building
    if (kept.timer !== null) clearTimeout(kept.timer)
    kept.timer = null
    kept.again = false
    kept.builtAt = this.timing.now()
    this.builds.set(projectId, (this.builds.get(projectId) ?? 0) + 1)
    const generation = this.generation
    const current = (): boolean => generation === this.generation && this.kept.get(projectId) === kept
    kept.building = (async () => {
      const project = this.projectOf(projectId)
      if (project === undefined) return
      let sources: ProjectAskSources
      try {
        sources = await this.sources.read(project)
      } catch (error) {
        this.log(`[asks] the sources of ${projectId} could not be read`, error)
        return
      }
      if (!current()) return
      kept.sources = sources
      let records: AskRecords
      try {
        records = this.recordsOf(projectId, kept)
      } catch (error) {
        this.log(`[asks] the records of ${projectId} could not be read`, error)
        records = { ticketAnswers: [], dismissedRuns: [] }
      }
      const now = this.timing.now()
      const made: AskSources = { ...sources, now, dismissedRuns: records.dismissedRuns, ticketAnswers: records.ticketAnswers }
      const asks = asksOf(made)
      this.recheckAt(projectId, kept, asks)
      const whole = sources.unread !== true
      const key = JSON.stringify([whole, asks])
      kept.made = made
      kept.whole = whole
      if (key === kept.key) return
      const awaited = kept.list !== null || kept.refused
      kept.refused = false
      kept.key = key
      kept.list = { projectId, revision: Math.max((kept.list?.revision ?? 0) + 1, Math.floor(now)), asks }
      if (awaited) this.send(kept.list, made)
    })().finally(() => {
      kept.building = null
      if (kept.again && current()) {
        kept.again = false
        this.schedule(projectId)
      }
    })
    return kept.building
  }

  /** A build when the oldest «Sent» answer of the list turns «Not recorded yet». */
  private recheckAt(projectId: string, kept: Kept, asks: readonly Ask[]): void {
    if (kept.recheck !== null) clearTimeout(kept.recheck)
    kept.recheck = null
    if (this.stopListening === null) return
    const due = asks.flatMap((ask) => (ask.sent?.state === 'sent' ? [ask.sent.at + ANSWER_RECORD_MS] : []))
    if (due.length === 0) return
    const wait = Math.min(MAX_TIMER_MS, Math.max(0, Math.min(...due) - this.timing.now()))
    kept.recheck = setTimeout(() => {
      kept.recheck = null
      this.changed(projectId)
    }, wait)
    kept.recheck.unref?.()
  }

  /** `list`, built from `made`, with its texts made by `words`; as it is without them. */
  private worded(list: AskList, made: AskSources | null, words: WordsOf | undefined): AskList {
    if (words === undefined) return list
    const project = this.projectOf(list.projectId)
    if (project === undefined || made === null) throw new Error(`No Project with id ${list.projectId}`)
    return { ...list, asks: asksOf(made, words(project)) }
  }

  private send(list: AskList, made: AskSources): void {
    for (const { send, words } of [...this.subscribers.values()]) {
      try {
        send(this.worded(list, made, words))
      } catch (error) {
        this.log('[asks] a subscriber could not be told', error)
      }
    }
  }

  private log(message: string, error: unknown): void {
    ;(this.sources.log ?? ((text: string, cause: unknown) => console.warn(text, cause)))(message, error)
  }
}
