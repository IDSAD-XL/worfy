// The Jira link and the state of the Jira view (worfy-jira ticket 01): opening an issue, Start work, Unlink. Jira is only
// read (./client.ts), and what worfy keeps goes into the Project's data folder (./store.ts), never into the repository.
//
// A read takes seconds, and meanwhile the Project may be removed, the Integration turned off, or the epic unlinked in
// another window. So each call asks again whether the Project may use the Integration, everything is read before anything
// is written, and the write asks once more, in one step with nothing awaited in between.
//
// What was read before a failure or a Cancel is kept in memory, and the next read of the epic goes on from there
// (./reading.ts, worfy-jira ticket 03).
//
// The calls of one Integration go one at a time, and a failure starts a pause (./pace.ts). The list of open epics waits
// while an epic is read up to what the view can show: the site, the issue, its stories, the team's fields, and of an epic
// that is only opened its pages, MAX_JIRA_PAGES at most. So the person waits for one call of the list at most. The
// comments, a call per issue, and the pages read after them take minutes: there the list takes turns, a call each.
//
// A Project works with one site (worfy-polish ticket 564). Which one, the person says once when there are several: before
// that nothing is read through an Integration worfy picked by itself.
//
// The first Start work of a Project turns the Integration to Read only for its Sessions, once per Integration
// (readOnlyOnce): a person who sets All again keeps it.
import { createHmac, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { projectEntryOf, type Integration, type IntegrationTools, type ProjectIntegration } from '../../shared/integrations/types'
import type { JiraScreen, JiraSitePlace } from '../../shared/ipc/jira'
import type { JiraReading } from '../../shared/jira/context'
import type { OpenEpics, OpenEpicsList, OpenEpicsNext } from '../../shared/jira/open-epics'
import { samePlace, type JiraAccess, type JiraPlaceNow, type JiraState } from '../../shared/jira/state'
import { parseJiraRef, type JiraEpic } from '../../shared/jira/types'
import type { IntegrationProxy, ServiceTool } from '../integrations/proxy'
import { limitToReading } from '../projects/settings'
import { JIRA_CALL_TIMEOUT_MS, JIRA_READ_TOOLS, JiraClient, JiraFailed, jiraFailureText, jiraFormReport, type JiraFailure, type JiraSite } from './client'
import { OPEN_EPICS_READS, OPEN_EPICS_TIMEOUT_MS, readOpenEpics } from './open-epics'
import { JIRA_PACE, JiraPace, pausedFailure, type JiraPlace } from './pace'
import { Cancelled, JiraReadings, type Kept, type Run } from './reading'
import { epicOf, readEpic, rowOf, withComments, withPages, type JiraSnapshot } from './snapshot'
import { JIRA_DIR, JiraStore, writeVersioned } from './store'

export interface JiraLinksDeps {
  /** The data folder of a Project of the list; undefined once the Project left it. */
  dataDir: (projectId: string) => string | undefined
  /** The Project of the list, undefined once it left it: another object once it was removed and added again. */
  project: (projectId: string) => object | undefined
  /** The Integrations of the Machine. */
  integrations: () => readonly Integration[]
  /** The token an Integration that signs in with one keeps now; absent — nobody can say. It leaves this module as a mark only. */
  token?: (integrationId: string) => string | undefined
  /** How the Project of data folder `dataDir` uses them. */
  entries: (dataDir: string) => readonly ProjectIntegration[]
  request: IntegrationProxy['request']
  /** The tools the service of an Integration lists, before the Project's filter; it calls none. Absent — nobody can say. */
  tools?: (integrationId: string) => Promise<readonly Pick<ServiceTool, 'name' | 'annotations'>[]>
  /** Tells the windows that the Jira links of a Project changed. */
  changed: (projectId: string) => void
  /** Tells the windows that a read of the Project began, came further or ended. */
  reading?: (projectId: string) => void
  /** Calls back after a Project may have left the list, or an Integration been turned off in one. Asked for once. */
  onGone?: (listener: () => void) => void
  now: () => Date
}

/** A key of this run of worfy: a mark made with it tells nothing of the token to whoever sees it. */
const MARK_KEY = randomBytes(32)
/** What stands for `token` in the place a window is told: another token has another one, that of another company too. */
const markOf = (token: string | undefined): string => (token === undefined ? '' : createHmac('sha256', MARK_KEY).update(token).digest('hex').slice(0, 16))

const refuse = (message: string): JiraFailed => new JiraFailed({ kind: 'refused', message })
const hostOf = (url: string): string => new URL(url).host

/** Several sites can be read, and the person has not said which one is the Project's. */
class SiteWanted extends Error {
  constructor() {
    super('This Project reaches several Jira sites. Choose which one is its own.')
    this.name = 'SiteWanted'
  }
}

/** The failure as the view shows it, `readAt` being when the epic still on the screen was read; `kept` — from the disk. */
function failedState(failure: JiraFailure, now: Date, readAt: string | null, kept = false): JiraState {
  const message = jiraFailureText(failure, now, readAt, kept)
  if (failure.kind === 'off' || failure.kind === 'refused') return { kind: 'failed', message }
  return {
    kind: 'failed',
    message,
    cause: failure.kind,
    ...(failure.kind === 'limit' && failure.until !== undefined ? { until: failure.until } : {}),
    ...(failure.kind === 'unknown-form' ? { report: jiraFormReport(failure.tool, failure.fields) } : {}),
  }
}

/** The epic as the view shows it, by what the person chose about it. */
const epicFrom = (store: JiraStore, snapshot: JiraSnapshot): JiraEpic => epicOf(snapshot, store.choices(snapshot))

/** What `work` answers, or the Cancel of `run` at once: a call that is on its way by then comes to its end alone. */
async function cancellable<T>({ stop: { signal } }: Run, work: () => Promise<T>): Promise<T> {
  let end = (): void => undefined
  const cancelled = new Promise<never>((_resolve, reject) => {
    end = () => reject(signal.reason as Error)
    signal.addEventListener('abort', end, { once: true })
  })
  try {
    const answer = await Promise.race([work(), cancelled])
    signal.throwIfAborted()
    return answer
  } finally {
    signal.removeEventListener('abort', end)
  }
}

/** What `ask` answers within `ms`; undefined when it fails, or takes longer. */
async function inTime<T>(ask: () => Promise<T> | undefined, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms)
  })
  try {
    return await Promise.race([(async () => ask())().catch(() => undefined), late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Turns the Integration the Project's Jira links came by to Read only for its Sessions, unless that was done before: what
 * the person sets afterwards is theirs. Each Integration has a mark of its own, since one added in place of another starts
 * with All, which nobody chose. The mark goes last, so a write that failed is tried again.
 */
function readOnlyOnce(dataDir: string, integrations: readonly Integration[]): void {
  const settings = new JiraStore(dataDir).settings()
  if (settings === undefined) return
  const done = settings.readOnlyFor ?? []
  if (done.includes(settings.integrationId)) return
  const integration = integrations.find((each) => each.id === settings.integrationId)
  if (integration === undefined || !limitToReading(dataDir, integration)) return
  writeVersioned(join(dataDir, JIRA_DIR, 'settings.json'), z.looseObject({ version: z.literal(1) }), { ...settings, readOnlyFor: [...done, integration.id] })
}

/**
 * The same for the Jira links of a worfy from before ticket 04, at the app's start: a Session may start before anybody
 * opens the view. `dataDirs` — the data folders of the Projects of the list. Never throws.
 */
export function readOnlyForEarlierLinks(dataDirs: readonly string[], integrations: () => readonly Integration[]): void {
  for (const dataDir of dataDirs) {
    try {
      if (new JiraStore(dataDir).links().links.length > 0) readOnlyOnce(dataDir, integrations())
    } catch (error) {
      console.warn(`[jira] an earlier Jira link was not set to Read only: ${error instanceof Error ? error.name : 'an error'}`)
    }
  }
}

export class JiraLinks {
  /** Start work in flight: a second window that presses it waits for the same one. */
  private readonly starting = new Map<string, Promise<JiraScreen>>()
  /** Every Unlink since the start has a number, and here is the last one of each epic: a read that began before it writes nothing after. */
  private readonly unlinked = new Map<string, number>()
  private unlinks = 0
  private readonly pace: JiraPace
  /** The tools the service of an Integration lists, asked once a run of worfy, and which of them only read by its own mark. */
  private readonly listed = new Map<string, { name: string; reads: boolean }[]>()
  private readonly readings: JiraReadings
  private listening = false
  /** The Integration of a Project whose sign-in reaches several sites, none of them the Project's: known once it was asked. */
  private readonly several = new Map<string, string>()

  constructor(private readonly deps: JiraLinksDeps) {
    this.pace = new JiraPace(deps.now)
    this.readings = new JiraReadings((projectId) => deps.reading?.(projectId), deps.now)
  }

  /** The group In work, from the disk alone. */
  list(projectId: string): JiraScreen {
    // An earlier link whose Integration was off, or away, at the app's start.
    const dataDir = this.deps.dataDir(projectId)
    if (dataDir !== undefined) readOnlyForEarlierLinks([dataDir], this.deps.integrations)
    return this.screen(projectId, null, this.paused(projectId, null))
  }

  /** An epic as it was last read, without a call to Jira: one In work from the disk, or the one opened last. */
  show(projectId: string, id: string): JiraScreen {
    try {
      this.forgetGone()
      const store = this.store(projectId)
      const snapshot = this.snapshotOf(projectId, id, store)
      if (snapshot === undefined) throw refuse('worfy cannot read what it kept of this epic. Open it by its key to read it from Jira again.')
      const epic = epicFrom(store, snapshot)
      return this.screen(projectId, epic, this.paused(projectId, epic))
    } catch (error) {
      return this.failed(projectId, error, null)
    }
  }

  private snapshotOf(projectId: string, id: string, store: JiraStore): JiraSnapshot | undefined {
    return store.link(id) === undefined ? this.readings.keptOf(projectId, id)?.opened?.snapshot : store.snapshot(id)
  }

  /** The issue `text` names, read from Jira. One that is In work is kept anew; when Jira fails, its last snapshot stays on the screen. */
  open(projectId: string, text: string): Promise<JiraScreen> {
    return this.read(projectId, text)
  }

  /**
   * Reads an epic In work from Jira and keeps it, as opening it does; a throw says why not. The windows see how far it is, and
   * `signal` ends it as Cancel does (worfy-jira ticket 09).
   */
  async reread(projectId: string, id: string, signal: AbortSignal): Promise<void> {
    const before = this.store(projectId).snapshot(id)
    if (before === undefined) throw new Error('worfy cannot read what it kept of this epic. Open it by its key to read it from Jira again.')
    const failures: unknown[] = []
    const { state } = await this.read(projectId, `${before.site}/browse/${before.epic.key}`, { id, signal, failed: (error) => void failures.push(error) })
    if (failures.length === 0) return
    const [error] = failures
    if (error instanceof Cancelled) throw error
    if (state.kind === 'failed') throw new Error(state.message, { cause: error })
    throw new Error('Jira cannot be read: the Integration “Jira and Confluence” is off in this Project. Turn it on in the settings of the Project.', { cause: error })
  }

  /**
   * `by`: another part of worfy asked for it: its signal, and who hears of the failure itself. It asks for the epic In work with
   * `id`, whose key and whose site's address may be others by now: `text` is what they were when it was read last.
   */
  private async read(projectId: string, text: string, by?: { id: string; signal: AbortSignal; failed: (error: unknown) => void }): Promise<JiraScreen> {
    const ref = parseJiraRef(text)
    const project = this.deps.project(projectId)
    const { unlinks } = this
    const run = this.readings.begin(projectId)
    const stop = (): void => run.stop.abort(new Cancelled())
    if (by?.signal.aborted === true) stop()
    by?.signal.addEventListener('abort', stop, { once: true })
    let kept: Kept | undefined
    try {
      if (ref === null) throw refuse('Type a key, such as PROJ-123, or paste the address of an issue.')
      const { client, store, integration } = this.source(projectId, { run })
      const { site, read, began, opened } = await this.pace.ahead(integration.id, async () => {
        const site = await this.siteOf(projectId, integration, client, store, ref.host, by !== undefined)
        this.checkSource(projectId, project, integration)
        store.knowSite(site)
        const read = await readEpic(client, site, by?.id ?? ref.key, this.deps.now)
        const { id } = read.epic
        const before = this.openedKey(projectId, id)
        const began = this.readings.keep(projectId, id, project, integration.id, site.id)
        kept = began
        // The person asks for what the site holds now, unless the read before did not come to its end.
        if (!began.unfinished) began.forgetPages()
        // One that is In work gets its comments too, below: the list does not wait for those.
        const opened = store.link(id) === undefined ? await cancellable(run, () => this.whole(run, client, site, read, began, false, store, before)) : undefined
        // It may have gone to another project since the person opened it and turned a field off.
        if (opened !== undefined) store.carryFields(opened, before)
        return { site, read, began, opened }
      })
      const { id } = read.epic
      if (opened !== undefined) {
        began.opened = { snapshot: opened, site }
        // Of the epics that were only opened the last one is remembered.
        this.readings.forgetEach((ofProject, other, each) => ofProject === projectId && other !== id && !each.unfinished && each.issues === 0)
        return this.screen(projectId, epicFrom(store, opened))
      }
      const whole = await cancellable(run, () => this.whole(run, client, site, read, began, true, store))
      this.checkSource(projectId, project, integration)
      const link = store.link(id)
      if (link !== undefined && !this.unlinkedSince(projectId, id, unlinks)) {
        store.save({ ...link, ...rowOf(whole.epic) }, whole)
        this.readings.forget(projectId, id)
        this.deps.changed(projectId)
      }
      void this.askTools(projectId)
      return this.screen(projectId, epicFrom(store, whole))
    } catch (error) {
      by?.failed(error)
      return this.failed(projectId, error, ref === null ? null : this.kept(projectId, ref.key), kept)
    } finally {
      by?.signal.removeEventListener('abort', stop)
      this.readings.end(run)
    }
  }

  /** `read` with its pages, and with `comments` those too: worfy asks for what `kept` does not hold yet. `before`: the key it had when it was opened last. */
  private async whole(run: Run, client: JiraClient, site: JiraSite, read: JiraSnapshot, kept: Kept, comments: boolean, store: JiraStore, before?: string): Promise<JiraSnapshot> {
    const { id, key } = read.epic
    const heard = (now: Pick<JiraReading, 'what' | 'at' | 'total'>): void => this.readings.at(run, { id, key, ...now })
    kept.unfinished = true
    const said = comments ? await withComments(client, site, read, kept, this.deps.now, heard) : read
    const whole = await withPages(client, site, said, store.choices(read, before).off, kept, heard)
    kept.unfinished = false
    return whole
  }

  /** The key the epic had when it was opened last: no file has it before Start work. */
  private openedKey(projectId: string, id: string): string | undefined {
    return this.readings.keptOf(projectId, id)?.opened?.snapshot.epic.key
  }

  /** The reads of the Project that go on. */
  reading(projectId: string): JiraReading[] {
    return this.readings.list(projectId)
  }

  /** Ends the reads of the epic. What was read stays in memory, and nothing gets to the disk. */
  cancel(projectId: string, id: string): void {
    this.readings.cancel(projectId, id)
  }

  /** Turns a field of the team on or off for the Jira project of the epic; the epic is one In work, or the one opened last. */
  setField(projectId: string, id: string, field: string, on: boolean): JiraScreen {
    try {
      this.forgetGone()
      const store = this.store(projectId)
      const opened = this.readings.keptOf(projectId, id)?.opened ?? undefined
      const snapshot = this.snapshotOf(projectId, id, store)
      if (snapshot === undefined) throw refuse('worfy does not have this epic any more. Open it by its key again.')
      if (store.settings() === undefined && opened !== undefined) this.setSource(projectId, store, this.source(projectId).integration.id, opened.site)
      store.setField(snapshot, field, on)
      this.deps.changed(projectId)
      return this.screen(projectId, epicFrom(store, snapshot))
    } catch (error) {
      return this.failed(projectId, error, null)
    }
  }

  /** Reads the issue whole and keeps it: from now on it is In work. `url` is its page, which names the site. */
  startWork(projectId: string, id: string, url: string): Promise<JiraScreen> {
    const key = `${projectId} ${id} ${this.unlinked.get(`${projectId} ${id}`) ?? 0}`
    const running = this.starting.get(key)
    if (running !== undefined) return running
    const started = this.start(projectId, id, url).finally(() => this.starting.delete(key))
    this.starting.set(key, started)
    return started
  }

  private async start(projectId: string, id: string, url: string): Promise<JiraScreen> {
    const project = this.deps.project(projectId)
    const { unlinks } = this
    const run = this.readings.begin(projectId)
    let kept: Kept | undefined
    try {
      const { client, store, integration, dataDir } = this.source(projectId, { run })
      this.readings.at(run, { id, key: parseJiraRef(url)?.key ?? id, what: 'issues', at: 0, total: 0 })
      kept = this.readings.keptOf(projectId, id)
      // Another window may have opened another epic since, and main holds the last one only: the address has the key the person sees.
      const before = this.openedKey(projectId, id) ?? parseJiraRef(url)?.key
      const { site, whole } = await cancellable(run, async () => {
        const { of, read, began } = await this.pace.ahead(integration.id, async () => {
          const of = await this.siteOf(projectId, integration, client, store, parseJiraRef(url)?.host ?? null)
          this.checkSource(projectId, project, integration)
          store.knowSite(of)
          const began = this.readings.keep(projectId, id, project, integration.id, of.id)
          kept = began
          began.unfinished = true
          return { of, began, read: await readEpic(client, of, id, this.deps.now) }
        })
        return { site: of, whole: await this.whole(run, client, of, read, began, true, store, before) }
      })
      this.checkSource(projectId, project, integration)
      if (!this.unlinkedSince(projectId, id, unlinks)) {
        // Another epic may have been started meanwhile, on another site: its settings are kept.
        this.checkSite(store, site)
        this.setSource(projectId, store, integration.id, site)
        readOnlyOnce(dataDir, this.deps.integrations())
        store.save({ version: 1, startedAt: whole.readAt, ...store.link(id), ...rowOf(whole.epic) }, whole, before)
        this.readings.forget(projectId, id)
        this.deps.changed(projectId)
      }
      void this.askTools(projectId)
      return this.screen(projectId, epicFrom(store, whole))
    } catch (error) {
      return this.failed(projectId, error, null, kept)
    } finally {
      this.readings.end(run)
    }
  }

  /** Deletes everything worfy kept of the epic. Jira is not told. */
  unlink(projectId: string, id: string): JiraScreen {
    try {
      const store = this.store(projectId)
      this.unlinks += 1
      this.unlinked.set(`${projectId} ${id}`, this.unlinks)
      this.readings.cancel(projectId, id)
      this.readings.forget(projectId, id)
      store.remove(id)
      this.deps.changed(projectId)
      return this.screen(projectId, null)
    } catch (error) {
      return this.failed(projectId, error, null)
    }
  }

  /** The sites each Integration of the Project reaches, for the person to choose from. One that does not answer hides no other. */
  async sites(projectId: string): Promise<JiraSitePlace[]> {
    return Promise.all(
      this.on(projectId).map(async (integration) => {
        const about = { integrationId: integration.id, label: integration.label }
        try {
          const sites = await this.clientOf(projectId, integration).sites()
          return { ...about, sites: sites.map(({ id, url }) => ({ id, name: hostOf(url) })), reason: sites.length === 0 ? 'This sign-in reaches no Jira site.' : null }
        } catch (error) {
          return { ...about, sites: [], reason: error instanceof JiraFailed ? jiraFailureText(error.failure, this.deps.now()) : 'Jira was not read. Try again.' }
        }
      }),
    )
  }

  /**
   * Makes `siteId`, read through that Integration, the site of the Project; a throw says why not. While an epic is In work only
   * its own site is taken (checkSite). What was read of the site of before is dropped, and its reads end.
   */
  async chooseSite(projectId: string, integrationId: string, siteId: string): Promise<JiraScreen> {
    const project = this.deps.project(projectId)
    const integration = this.on(projectId).find((each) => each.id === integrationId)
    try {
      if (integration === undefined) throw new JiraFailed({ kind: 'off' })
      const site = (await this.clientOf(projectId, integration).sites()).find((each) => each.id === siteId)
      if (site === undefined) throw refuse('This sign-in does not reach that site any more.')
      this.checkSource(projectId, project, integration)
      const store = this.store(projectId)
      this.checkSite(store, site)
      const before = store.settings()
      if (before?.integrationId !== integrationId || before.site.id !== siteId) this.readings.dropAll(projectId)
      this.setSource(projectId, store, integrationId, site)
    } catch (error) {
      throw error instanceof JiraFailed ? new Error(jiraFailureText(error.failure, this.deps.now())) : error
    }
    this.deps.changed(projectId)
    return this.screen(projectId, null)
  }

  private setSource(projectId: string, store: JiraStore, integrationId: string, site: JiraSite): void {
    store.setSource(integrationId, site)
    this.several.delete(projectId)
  }

  /**
   * A list of the group Open epics, from the top or from `after` on; nothing of it is kept. Its calls let an epic asked for
   * by its key go first. The person may turn to another Integration, sign-in or site while it is read: what the old one said, a
   * failure too, is then dropped, and the list is read anew from where they are, OPEN_EPICS_READS times in all.
   *
   * What counts is a change during the read. The site kept may differ from the one read for good: nothing is In work, and
   * the sign-in does not reach the site of before.
   *
   * The words of a search are for the Jira they were typed for: no other one is asked for them, and such a read is not begun anew.
   */
  async openEpics(projectId: string, list: OpenEpicsList, after: OpenEpicsNext | null): Promise<OpenEpics> {
    let from = after
    const another = (now: JiraPlaceNow | null): boolean => list.kind === 'found' && list.place !== undefined && now !== null && !samePlace(list.place, now)
    const refused: OpenEpics = { state: { kind: 'failed', message: 'This Project works with another Jira now, or with another sign-in. Search again.' }, first: false, rows: [], next: null }
    for (let reads = 0; reads < OPEN_EPICS_READS; reads++) {
      const before = this.whereNow(projectId)
      if (another(before)) return refused
      const read = await this.readOpenEpics(projectId, list, from)
      const now = this.whereNow(projectId)
      const left = now !== null && (now.source !== before?.source || (now.siteId !== before.siteId && now.siteId !== read.siteId))
      if (!left) return read.answer
      from = null
    }
    return { state: { kind: 'failed', message: 'The Integration, its sign-in or its site kept changing while the list was read. Try again.' }, first: false, rows: [], next: null }
  }

  /** `siteId`: the site that was read, undefined when the reading did not come to one. */
  private async readOpenEpics(projectId: string, list: OpenEpicsList, after: OpenEpicsNext | null): Promise<{ siteId?: string; answer: OpenEpics }> {
    const now = this.deps.now
    try {
      const { client, store, integration } = this.source(projectId, { aside: true })
      const site = await this.siteOf(projectId, integration, client, store, null)
      const here = after !== null && after.integrationId === integration.id && after.siteId === site.id ? after : null
      const { rows, next, looked, failure } = await readOpenEpics(client, site, list, here)
      // Turned off, or removed with the Project, while Jira answered.
      this.source(projectId)
      const answer: OpenEpics = {
        state: failure === undefined ? { kind: 'ready' } : failedState(failure, now(), null),
        // A new list that was not read leaves the window what it has.
        first: here === null && failure === undefined,
        rows,
        next: next === null ? null : { ...next, integrationId: integration.id, siteId: site.id },
        ...(looked === undefined ? {} : { looked }),
      }
      return { siteId: site.id, answer }
    } catch (error) {
      if (error instanceof SiteWanted) return { answer: { state: { kind: 'choose-site' }, first: false, rows: [], next: null } }
      const stopped = (state: JiraState): { answer: OpenEpics } => ({ answer: { state, first: false, rows: [], next: after } })
      if (error instanceof JiraFailed) return stopped(error.failure.kind === 'off' ? { kind: 'no-integration' } : failedState(error.failure, now(), null))
      return stopped({ kind: 'failed', message: error instanceof Error && error.message !== '' ? error.message : String(error) })
    }
  }

  /** The Integration with its sign-in, and the site, the view reads now; null when there is none. No site is kept until the first Start work, or the first field turned on or off. */
  private whereNow(projectId: string): JiraPlaceNow | null {
    try {
      const { integration, store } = this.source(projectId)
      const siteId = store.settings()?.site.id
      // A new token is another sign-in from the moment it is typed: its check may take long, and may not end in one. Not so for
      // OAuth, whose token is a new one each hour.
      const mark = integration.auth === 'oauth' ? '' : markOf(this.deps.token?.(integration.id))
      return { source: `${integration.id} ${integration.signIn?.at ?? ''} ${mark}`, ...(siteId === undefined ? {} : { siteId }) }
    } catch {
      return null
    }
  }

  /** Tells the windows that something of an epic is another one now: what the view says of it is asked again. */
  changed(projectId: string): void {
    this.deps.changed(projectId)
  }

  // ── what the calls share ────────────────────────────────────────────────────

  /** Forgets what was read for a Project that left the list, or by an Integration that is off in it now. */
  private forgetGone(): void {
    this.readings.forgetEach((projectId, _id, kept) => this.deps.project(projectId) !== kept.project || !this.on(projectId).some((each) => each.id === kept.integrationId))
  }

  private dataDir(projectId: string): string {
    const dataDir = this.deps.dataDir(projectId)
    if (dataDir === undefined) throw new Error('This Project is no longer in the list.')
    return dataDir
  }

  private store(projectId: string): JiraStore {
    return new JiraStore(this.dataDir(projectId))
  }

  /** The Integrations «Jira and Confluence» that are on in the Project. */
  private on(projectId: string): Integration[] {
    const dataDir = this.deps.dataDir(projectId)
    if (dataDir === undefined) return []
    const entries = this.deps.entries(dataDir)
    return this.deps.integrations().filter((each) => each.service === 'atlassian' && projectEntryOf(each, entries)?.enabled === true)
  }

  /**
   * The Integration the view reads through: the one the Project's site is read by, else the only one that is on. Of several
   * none is picked while nothing is In work: the person says whose site it is. `run`: its Cancel ends the calls. `aside`: they
   * go after an epic asked for by its key, and have a shorter time.
   */
  private source(projectId: string, { run, aside = false }: { run?: Run; aside?: boolean } = {}): { client: JiraClient; store: JiraStore; integration: Integration; dataDir: string } {
    if (!this.listening) {
      this.listening = true
      this.deps.onGone?.(() => this.forgetGone())
    }
    this.forgetGone()
    const dataDir = this.dataDir(projectId)
    const store = new JiraStore(dataDir)
    const on = this.on(projectId)
    const kept = store.settings()?.integrationId
    const integration = on.find((each) => each.id === kept) ?? on[0]
    if (integration === undefined) throw new JiraFailed({ kind: 'off' })
    if (this.severalOn(store, on)) throw new SiteWanted()
    return { client: this.clientOf(projectId, integration, { run, aside }), store, integration, dataDir }
  }

  /** Several Integrations are on, and nothing says which one the Project reads through: no choice of before, no epic In work. */
  private severalOn(store: JiraStore, on: readonly Integration[]): boolean {
    if (on.length < 2 || on.some((each) => each.id === store.settings()?.integrationId)) return false
    const { links, newer } = store.links()
    return links.length + newer === 0
  }

  private clientOf(projectId: string, integration: Integration, { run, aside = false }: { run?: Run | undefined; aside?: boolean } = {}): JiraClient {
    const place = this.place(projectId, this.dataDir(projectId), integration)
    return new JiraClient(
      async (tool, args) => {
        run?.stop.signal.throwIfAborted()
        if (!this.on(projectId).some((each) => each.id === integration.id)) throw new JiraFailed({ kind: 'off' })
        return this.deps.request(integration.id, tool, args, aside ? OPEN_EPICS_TIMEOUT_MS : JIRA_CALL_TIMEOUT_MS)
      },
      async (tool, read, form) => {
        if (aside) await this.pace.aside(integration.id)
        return this.orClosed(place, () => this.pace.turn(place, tool, read, 'person', form))
      },
    )
  }

  private place(projectId: string, dataDir: string, integration: Integration): JiraPlace {
    const project = this.deps.project(projectId)
    return { dataDir, integration, listed: () => this.deps.dataDir(projectId) === dataDir && this.deps.project(projectId) === project }
  }

  /**
   * `read`, a refusal without a status told apart: a tool an administrator closed is no longer among those the service
   * lists. No answer of a closed tool was ever seen, so its words are not guessed at. The question goes after the call has
   * left the line, and has a time of its own: a list that hangs holds nobody else up, and the refusal stays a refusal.
   */
  private async orClosed<T>(place: JiraPlace, read: () => Promise<T>): Promise<T> {
    try {
      return await read()
    } catch (error) {
      if (!(error instanceof JiraFailed) || error.failure.kind !== 'refused' || error.failure.tool === undefined) throw error
      const { tool } = error.failure
      const listed = await inTime(() => this.deps.tools?.(place.integration.id), JIRA_PACE.toolsMs)
      throw listed === undefined || listed.some((each) => each.name === tool) ? error : new JiraFailed(this.pace.failed(place, tool, { kind: 'closed', tool }))
    }
  }

  /** The pause that holds for the Project, from the disk, as a state; undefined when there is none. */
  private paused(projectId: string, epic: JiraEpic | null): JiraState | undefined {
    try {
      const { integration, dataDir } = this.source(projectId)
      const pause = this.pace.pause(this.place(projectId, dataDir, integration))
      if (pause === undefined) return undefined
      const state = failedState(pausedFailure(pause), this.deps.now(), epic?.readAt ?? null, true)
      return state.kind === 'failed' ? { ...state, kept: true, ...(pause.until === null ? {} : { until: pause.until }) } : state
    } catch {
      // No Integration, or a file of a newer worfy: the screen says so itself.
      return undefined
    }
  }

  // ── what the agents may do in Jira ──────────────────────────────────────────

  /** What the Sessions get of each Jira Integration that is on; undefined before the first Start work. */
  private access(projectId: string): JiraAccess[] | undefined {
    try {
      const dataDir = this.dataDir(projectId)
      if (new JiraStore(dataDir).settings()?.readOnlyFor === undefined) return undefined
      const entries = this.deps.entries(dataDir)
      const all = this.on(projectId).map((each) => ({ label: each.label, tools: this.toolsOf(each.id, projectEntryOf(each, entries)?.tools ?? 'all') }))
      return all.length === 0 ? undefined : all
    } catch {
      return undefined
    }
  }

  private toolsOf(integrationId: string, tools: IntegrationTools): JiraAccess['tools'] {
    if (!Array.isArray(tools)) return tools
    if (tools.every((name) => (JIRA_READ_TOOLS as readonly string[]).includes(name))) return 'own-reads'
    const listed = this.listed.get(integrationId)
    if (listed === undefined) return 'own-unknown'
    return listed.some((each) => tools.includes(each.name) && !each.reads) ? 'own-writes' : 'own-reads'
  }

  /**
   * Asks the service which tools write, once and only for a person's own list of names, and tells the windows when it knows.
   * No screen waits for it, and it stands in no line; a service that does not answer leaves it unknown. Never throws.
   */
  private async askTools(projectId: string): Promise<void> {
    const { tools } = this.deps
    if (tools === undefined || this.access(projectId)?.some((each) => each.tools === 'own-unknown') !== true) return
    try {
      const dataDir = this.dataDir(projectId)
      const entries = this.deps.entries(dataDir)
      const unknown = this.on(projectId).filter((each) => !this.listed.has(each.id) && Array.isArray(projectEntryOf(each, entries)?.tools))
      await Promise.all(
        unknown.map(async (integration) => {
          if (this.pace.pause(this.place(projectId, dataDir, integration)) !== undefined) return
          const listed = await tools(integration.id)
          this.listed.set(integration.id, listed.map(({ name, annotations }) => ({ name, reads: annotations?.readOnlyHint === true })))
          if (this.deps.dataDir(projectId) === dataDir) this.deps.changed(projectId)
        }),
      )
    } catch {
      // Unknown, as before: the next Open asks again.
    }
  }

  /** The last question before a write: is it still the same Project of the list, and may it still use the Integration. */
  private checkSource(projectId: string, project: object | undefined, integration: Integration): void {
    if (this.deps.project(projectId) !== project) throw refuse('The Project was removed from the list meanwhile.')
    if (!this.on(projectId).some((each) => each.id === integration.id)) throw new JiraFailed({ kind: 'off' })
  }

  private unlinkedSince(projectId: string, id: string, unlinks: number): boolean {
    return (this.unlinked.get(`${projectId} ${id}`) ?? 0) > unlinks
  }

  /**
   * The site to read: the one of the address, else the Project's, else the only one. An address of any other is refused. A
   * site is known by its id: an address it had before it was renamed still names it, unless another site has that one now.
   * `inWork`: `host` is of an epic In work, which is of the Project's site whoever has the address now. Of several sites, with
   * nothing In work and no address, the person says which one.
   */
  private async siteOf(projectId: string, integration: Integration, client: JiraClient, store: JiraStore, host: string | null, inWork = false): Promise<JiraSite> {
    const sites = await client.sites()
    const hosts = sites.map((each) => hostOf(each.url)).join(', ')
    if (sites.length === 0) throw refuse('This sign-in reaches no Jira site.')
    const settings = store.settings()
    const own = settings === undefined ? undefined : sites.find((each) => each.id === settings.site.id)
    const wasOwn = settings !== undefined && host !== null && [hostOf(settings.site.url), ...(settings.formerHosts ?? [])].includes(host)
    const site =
      host === null
        ? (own ?? (sites.length === 1 ? sites[0] : undefined))
        : ((inWork ? own : undefined) ?? sites.find((each) => hostOf(each.url) === host) ?? (wasOwn ? own : undefined))
    if (site === undefined && host === null) {
      const { links, newer } = store.links()
      if (links.length + newer === 0) {
        this.several.set(projectId, integration.id)
        throw new SiteWanted()
      }
    }
    if (site === undefined) throw refuse(host === null ? `This sign-in reaches several Jira sites: ${hosts}. Paste the address of the issue instead of its key.` : `This sign-in does not reach ${host}. It reaches ${hosts}.`)
    this.checkSite(store, site)
    return site
  }

  /** One site per Project while something is In work: ids of two sites may be the same number. */
  private checkSite(store: JiraStore, site: JiraSite): void {
    const kept = store.settings()?.site
    if (kept?.id === site.id) return
    const { links, newer } = store.links()
    if (links.length + newer === 0) return
    // Without settings.json, damaged and set aside, a snapshot still names the site.
    const url = kept?.url ?? links.map((link) => store.snapshot(link.id)?.site).find((each) => each !== undefined)
    if (url === undefined || (kept === undefined && url === site.url)) return
    throw refuse(`The epics In work are of ${hostOf(url)}, and this one is of ${hostOf(site.url)}. Unlink them before you work with another site.`)
  }

  /** The last snapshot of the epic In work whose key is `key`; null when there is none to show. */
  private kept(projectId: string, key: string): JiraEpic | null {
    try {
      const store = this.store(projectId)
      const link = store.links().links.find((each) => each.key === key)
      const snapshot: JiraSnapshot | undefined = link === undefined ? undefined : store.snapshot(link.id)
      return snapshot === undefined ? null : epicFrom(store, snapshot)
    } catch {
      return null
    }
  }

  /** `kept`: what the read that failed has, for the next one to go on from. */
  private failed(projectId: string, error: unknown, epic: JiraEpic | null, kept?: Kept): JiraScreen {
    // The Project may have left the list, or the Integration be off: that may be why.
    this.forgetGone()
    // A Cancel is no failure, and of an Integration that is off the screen itself says so.
    if (error instanceof Cancelled || error instanceof SiteWanted || (error instanceof JiraFailed && error.failure.kind === 'off')) return this.screen(projectId, epic)
    if (error instanceof JiraFailed) {
      const state = failedState(error.failure, this.deps.now(), epic?.readAt ?? null)
      if (state.kind !== 'failed' || kept === undefined || kept.issues === 0 || !this.readings.holds(kept)) return this.screen(projectId, epic, state)
      return this.screen(projectId, epic, { ...state, message: `${state.message} The comments of ${kept.issues === 1 ? '1 issue' : `${kept.issues} issues`} are read: the next try goes on from there.` })
    }
    return this.screen(projectId, epic, { kind: 'failed', message: error instanceof Error && error.message !== '' ? error.message : String(error) })
  }

  /** Whether Jira can be read, and of which site, as far as the disk and the reads before tell; no call to Jira. */
  private siteNow(projectId: string): { kind: 'no-integration' | 'choose-site' | 'ready'; site?: JiraScreen['site'] } {
    const on = this.on(projectId)
    const [first] = on
    if (first === undefined) return { kind: 'no-integration' }
    try {
      const store = this.store(projectId)
      const settings = store.settings()
      const kept = on.find((each) => each.id === settings?.integrationId)
      const { links, newer } = store.links()
      const asked = links.length + newer === 0 && (this.severalOn(store, on) || this.several.get(projectId) === (kept ?? first).id)
      if (asked || settings === undefined || kept === undefined) return { kind: asked ? 'choose-site' : 'ready' }
      return { kind: 'ready', site: { integrationId: kept.id, id: settings.site.id, name: hostOf(settings.site.url) } }
    } catch {
      // A file of a newer worfy: the call that needs it says so.
      return { kind: 'ready' }
    }
  }

  /** The whole screen of the Project; throws once the Project left the list. */
  private screen(projectId: string, epic: JiraEpic | null, state?: JiraState): JiraScreen {
    const { links, newer } = this.store(projectId).links()
    const access = this.access(projectId)
    const { kind, site } = this.siteNow(projectId)
    const shown: JiraState = state ?? { kind }
    const place = kind === 'ready' ? this.whereNow(projectId) : null
    return { ...(site === undefined ? {} : { site }), ...(place === null ? {} : { place }), state: access === undefined ? shown : { ...shown, access }, inWork: links.map(({ id, key, title, status, updated, startedAt, startLost }) => ({ id, key, title, status, updated, ...(startLost === true ? {} : { startedAt }) })), newer, epic }
  }
}
