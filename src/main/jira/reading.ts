// The reads of Jira epics that go on (worfy-jira ticket 03): how far each is, its Cancel, and what was read before a failure
// or a Cancel, so «Start work» or «Try again» goes on from there. A big epic takes minutes: one call per issue.
//
// What was read lies in the memory of main alone: a restart forgets it, and so do Unlink, the end of the Project in the
// list and the Integration turned off. It belongs to one Project of the list, one Integration and one site (Kept): a read that
// ends after that writes into an object nobody looks at any more. Of a Project, KEPT_EPICS of them are here at most.
import type { JiraReading } from '../../shared/jira/context'
import type { JiraSite } from './client'
import type { SnapshotPage } from './pages'
import type { JiraSnapshot, SnapshotIssue } from './snapshot'

/** The person pressed Cancel, or Unlink. */
export class Cancelled extends Error {
  constructor() {
    super('The reading was cancelled.')
  }
}

type Comments = SnapshotIssue['comments']

/** Of how many epics of a Project what was read is kept: the one that was not read for the longest time goes first. */
export const KEPT_EPICS = 5

/** A page read so long ago is read again. */
const PAGE_KEPT_MS = 15 * 60_000
/** Jira tells the time of a change by the minute: one in the minute of the read cannot be told from the one before it. */
const MINUTE_MS = 60_000

/** What was read of one epic. */
export class Kept {
  /** The epic as it was opened, and the site it is of. */
  opened: { snapshot: JiraSnapshot; site: JiraSite } | null = null
  /** The last read of it did not come to its end. */
  unfinished = false
  private readonly comments = new Map<string, { updated: string; total: number; at: number; comments: Comments }>()
  private readonly pages = new Map<string, { at: number; page: SnapshotPage; id: string | null }>()

  constructor(
    readonly project: object | undefined,
    readonly integrationId: string,
    /** Ids of issues are of one site: another may have the same number. */
    readonly siteId: string,
    private readonly now: () => Date,
  ) {}

  /** The issues whose comments are here. */
  get issues(): number {
    return this.comments.size
  }

  /** The comments of `issue`, unless it changed since they were read. */
  commentsOf({ id, updated, comments: { total } }: SnapshotIssue): Comments | undefined {
    const kept = this.comments.get(id)
    return kept !== undefined && kept.updated === updated && kept.total === total && Date.parse(updated) + MINUTE_MS <= kept.at ? kept.comments : undefined
  }

  keepComments({ id, updated, comments: { total } }: SnapshotIssue, at: number, comments: Comments): void {
    this.comments.set(id, { updated, total, at, comments })
  }

  page(ref: string): { page: SnapshotPage; id: string | null } | undefined {
    const kept = this.pages.get(ref)
    return kept !== undefined && this.now().getTime() - kept.at <= PAGE_KEPT_MS ? kept : undefined
  }

  forgetPages(): void {
    this.pages.clear()
  }

  keepPage(ref: string, read: { page: SnapshotPage; id: string | null }): void {
    this.pages.set(ref, { at: this.now().getTime(), ...read })
  }
}

/** One read that goes on. */
export interface Run {
  readonly projectId: string
  readonly stop: AbortController
  /** Null while worfy does not know yet which issue the key names. */
  reading: JiraReading | null
}

export class JiraReadings {
  private readonly runs = new Set<Run>()
  private readonly kept = new Map<string, Kept>()

  /** `told`: the reads of a Project changed. */
  constructor(
    private readonly told: (projectId: string) => void,
    private readonly now: () => Date,
  ) {}

  begin(projectId: string): Run {
    const run: Run = { projectId, stop: new AbortController(), reading: null }
    this.runs.add(run)
    return run
  }

  /** What `run` reads now. */
  at(run: Run, reading: JiraReading): void {
    if (!this.runs.has(run) || run.stop.signal.aborted) return
    run.reading = reading
    this.told(run.projectId)
  }

  end(run: Run): void {
    if (this.runs.delete(run) && run.reading !== null) this.told(run.projectId)
  }

  list(projectId: string): JiraReading[] {
    return [...this.runs].flatMap((run) => (run.projectId === projectId && run.reading !== null ? [run.reading] : []))
  }

  /** Ends every read of the epic: no call goes after this, and nothing is written. What was read stays for the next one. */
  cancel(projectId: string, id: string): void {
    for (const run of [...this.runs]) {
      if (run.projectId !== projectId || run.reading?.id !== id) continue
      run.stop.abort(new Cancelled())
      this.end(run)
    }
  }

  /** Ends every read of the Project, and forgets what was read: another site may have an epic of the same number. */
  dropAll(projectId: string): void {
    for (const run of [...this.runs]) {
      if (run.projectId !== projectId) continue
      run.stop.abort(new Cancelled())
      this.end(run)
    }
    this.forgetEach((ofProject) => ofProject === projectId)
  }

  /** What was read of the epic; undefined when there is none. */
  keptOf(projectId: string, id: string): Kept | undefined {
    return this.kept.get(keyOf(projectId, id))
  }

  /** The same; a new one when there is none, or it is of another Project, Integration or site. It is the last one to go. */
  keep(projectId: string, id: string, project: object | undefined, integrationId: string, siteId: string): Kept {
    const before = this.keptOf(projectId, id)
    const same = before !== undefined && before.project === project && before.integrationId === integrationId && before.siteId === siteId
    const kept = same ? before : new Kept(project, integrationId, siteId, this.now)
    // The map holds them in the order of their last read.
    this.forget(projectId, id)
    this.kept.set(keyOf(projectId, id), kept)
    const own = [...this.kept.keys()].filter((key) => key.startsWith(keyOf(projectId, '')))
    for (const key of own.slice(0, -KEPT_EPICS)) this.kept.delete(key)
    return kept
  }

  /** Whether the next read of its epic will find `kept`. */
  holds(kept: Kept): boolean {
    return [...this.kept.values()].includes(kept)
  }

  /** Forgets what was read of the epic. */
  forget(projectId: string, id: string): void {
    this.kept.delete(keyOf(projectId, id))
  }

  /** Forgets what was read of each epic `gone` names. */
  forgetEach(gone: (projectId: string, id: string, kept: Kept) => boolean): void {
    for (const [key, kept] of this.kept) {
      const [projectId = '', id = ''] = key.split(' ')
      if (gone(projectId, id, kept)) this.kept.delete(key)
    }
  }
}

const keyOf = (projectId: string, id: string): string => `${projectId} ${id}`
