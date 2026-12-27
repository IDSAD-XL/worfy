// The Jira link and the state of the Jira view (worfy-jira ticket 01): opening an issue, Start work, Unlink. Jira is only
// read (./client.ts), and what worfy keeps goes into the Project's data folder (./store.ts), never into the repository.
//
// A read takes seconds, and meanwhile the Project may be removed, the Integration turned off, or the epic unlinked in
// another window. So each call asks again whether the Project may use the Integration, everything is read before anything
// is written, and the write asks once more, in one step with nothing awaited in between.
//
// The calls of one Integration go one at a time, and a failure starts a pause (./pace.ts). The first Start work of a Project
// turns the Integration to Read only for its Sessions, once per Integration (readOnlyOnce): a person who sets All again keeps it.
import { join } from 'node:path'
import { z } from 'zod'
import { projectEntryOf, type Integration, type IntegrationTools, type ProjectIntegration } from '../../shared/integrations/types'
import type { JiraScreen } from '../../shared/ipc/jira'
import type { OpenEpics, OpenEpicsNext } from '../../shared/jira/open-epics'
import type { JiraAccess, JiraState } from '../../shared/jira/state'
import { parseJiraRef, type JiraEpic } from '../../shared/jira/types'
import type { IntegrationProxy, ServiceTool } from '../integrations/proxy'
import { limitToReading } from '../projects/settings'
import { JIRA_CALL_TIMEOUT_MS, JIRA_READ_TOOLS, JiraClient, JiraFailed, jiraFailureText, jiraFormReport, type JiraFailure, type JiraSite } from './client'
import { FROM_THE_TOP, OPEN_EPICS_READS, OPEN_EPICS_TIMEOUT_MS, readOpenEpics } from './open-epics'
import { JIRA_PACE, JiraPace, pausedFailure, type JiraPlace } from './pace'
import { epicOf, readEpic, rowOf, withComments, type JiraSnapshot } from './snapshot'
import { JIRA_DIR, JiraStore, writeVersioned } from './store'

export interface JiraLinksDeps {
  /** The data folder of a Project of the list; undefined once the Project left it. */
  dataDir: (projectId: string) => string | undefined
  /** The Project of the list, undefined once it left it: another object once it was removed and added again. */
  project: (projectId: string) => object | undefined
  /** The Integrations of the Machine. */
  integrations: () => readonly Integration[]
  /** How the Project of data folder `dataDir` uses them. */
  entries: (dataDir: string) => readonly ProjectIntegration[]
  request: IntegrationProxy['request']
  /** The tools the service of an Integration lists, before the Project's filter; it calls none. Absent — nobody can say. */
  tools?: (integrationId: string) => Promise<readonly Pick<ServiceTool, 'name' | 'annotations'>[]>
  /** Tells the windows that the Jira links of a Project changed. */
  changed: (projectId: string) => void
  now: () => Date
}

const refuse = (message: string): JiraFailed => new JiraFailed({ kind: 'refused', message })
const hostOf = (url: string): string => new URL(url).host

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

  constructor(private readonly deps: JiraLinksDeps) {
    this.pace = new JiraPace(deps.now)
  }

  /** The group In work, from the disk alone. */
  list(projectId: string): JiraScreen {
    // An earlier link whose Integration was off, or away, at the app's start.
    const dataDir = this.deps.dataDir(projectId)
    if (dataDir !== undefined) readOnlyForEarlierLinks([dataDir], this.deps.integrations)
    return this.screen(projectId, null, this.paused(projectId, null))
  }

  /** An epic In work as it was last read, from the disk alone. */
  show(projectId: string, id: string): JiraScreen {
    try {
      const snapshot = this.store(projectId).snapshot(id)
      if (snapshot === undefined) throw refuse('worfy cannot read what it kept of this epic. Open it by its key to read it from Jira again.')
      const epic = epicOf(snapshot)
      return this.screen(projectId, epic, this.paused(projectId, epic))
    } catch (error) {
      return this.failed(projectId, error, null)
    }
  }

  /** The issue `text` names, read from Jira. One that is In work is kept anew; when Jira fails, its last snapshot stays on the screen. */
  async open(projectId: string, text: string): Promise<JiraScreen> {
    const ref = parseJiraRef(text)
    const project = this.deps.project(projectId)
    const { unlinks } = this
    try {
      if (ref === null) throw refuse('Type a key, such as PROJ-123, or paste the address of an issue.')
      const { client, store, integration } = this.source(projectId)
      const { site, read } = await this.pace.ahead(integration.id, async () => {
        const site = await this.siteOf(client, store, ref.host)
        return { site, read: await readEpic(client, site, ref.key, this.deps.now) }
      })
      if (store.link(read.epic.id) === undefined) return this.screen(projectId, epicOf(read))
      const whole = await withComments(client, site, read)
      this.checkSource(projectId, project, integration)
      const link = store.link(whole.epic.id)
      if (link !== undefined && !this.unlinkedSince(projectId, whole.epic.id, unlinks)) {
        store.save({ ...link, ...rowOf(whole.epic) }, whole)
        this.deps.changed(projectId)
      }
      void this.askTools(projectId)
      return this.screen(projectId, epicOf(whole))
    } catch (error) {
      return this.failed(projectId, error, ref === null ? null : this.kept(projectId, ref.key))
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
    try {
      const { client, store, integration, dataDir } = this.source(projectId)
      const site = await this.siteOf(client, store, parseJiraRef(url)?.host ?? null)
      const whole = await withComments(client, site, await readEpic(client, site, id, this.deps.now))
      this.checkSource(projectId, project, integration)
      if (!this.unlinkedSince(projectId, id, unlinks)) {
        // Another epic may have been started meanwhile, on another site: its settings are kept.
        this.checkSite(store, site)
        store.setSource(integration.id, site)
        readOnlyOnce(dataDir, this.deps.integrations())
        store.save({ version: 1, startedAt: whole.readAt, ...store.link(id), ...rowOf(whole.epic) }, whole)
        this.deps.changed(projectId)
      }
      void this.askTools(projectId)
      return this.screen(projectId, epicOf(whole))
    } catch (error) {
      return this.failed(projectId, error, null)
    }
  }

  /** Deletes everything worfy kept of the epic. Jira is not told. */
  unlink(projectId: string, id: string): JiraScreen {
    try {
      const store = this.store(projectId)
      this.unlinks += 1
      this.unlinked.set(`${projectId} ${id}`, this.unlinks)
      store.remove(id)
      this.deps.changed(projectId)
      return this.screen(projectId, null)
    } catch (error) {
      return this.failed(projectId, error, null)
    }
  }

  /**
   * The group Open epics, from the top or from `after` on; nothing of it is kept. Its calls let an epic asked for by its
   * key go first. The person may turn to another Integration, sign-in or site while it is read: what the old one said, a
   * failure too, is then dropped, and the list is read anew from where they are, OPEN_EPICS_READS times in all.
   *
   * What counts is a change during the read. The site kept may differ from the one read for good: nothing is In work, and
   * the sign-in does not reach the site of before.
   */
  async openEpics(projectId: string, after: OpenEpicsNext | null): Promise<OpenEpics> {
    let from = after
    for (let reads = 0; reads < OPEN_EPICS_READS; reads++) {
      const before = this.whereNow(projectId)
      const read = await this.readOpenEpics(projectId, from)
      const now = this.whereNow(projectId)
      const left = now !== null && (now.source !== before?.source || (now.siteId !== before.siteId && now.siteId !== read.siteId))
      if (!left) return read.answer
      from = null
    }
    return { state: { kind: 'failed', message: 'The Integration, its sign-in or its site kept changing while the list was read. Try again.' }, first: false, rows: [], next: null }
  }

  /** `siteId`: the site that was read, undefined when the reading did not come to one. */
  private async readOpenEpics(projectId: string, after: OpenEpicsNext | null): Promise<{ siteId?: string; answer: OpenEpics }> {
    const now = this.deps.now
    try {
      const { client, store, integration } = this.source(projectId, true)
      const site = await this.siteOf(client, store, null)
      const here = after !== null && after.integrationId === integration.id && after.siteId === site.id ? after : null
      const { rows, next, failure } = await readOpenEpics(client, site, here ?? FROM_THE_TOP)
      // Turned off, or removed with the Project, while Jira answered.
      this.source(projectId)
      const answer: OpenEpics = {
        state: failure === undefined ? { kind: 'ready' } : failedState(failure, now(), null),
        // A new list that brought nothing leaves the window what it has.
        first: here === null && (failure === undefined || rows.length > 0),
        rows,
        next: next === null ? null : { ...next, integrationId: integration.id, siteId: site.id },
      }
      return { siteId: site.id, answer }
    } catch (error) {
      const stopped = (state: JiraState): { answer: OpenEpics } => ({ answer: { state, first: false, rows: [], next: after } })
      if (error instanceof JiraFailed) return stopped(error.failure.kind === 'off' ? { kind: 'no-integration' } : failedState(error.failure, now(), null))
      return stopped({ kind: 'failed', message: error instanceof Error && error.message !== '' ? error.message : String(error) })
    }
  }

  /** The Integration with its sign-in, and the site, the view reads now; null when there is none. No site is kept until the first Start work. */
  private whereNow(projectId: string): { source: string; siteId: string | undefined } | null {
    try {
      const { integration, store } = this.source(projectId)
      return { source: `${integration.id} ${integration.signIn?.at ?? ''}`, siteId: store.settings()?.site.id }
    } catch {
      return null
    }
  }

  // ── what the calls share ────────────────────────────────────────────────────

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
   * The Integration the view reads through: the one its links came by, else the first that is on. `aside`: its calls go
   * after an epic asked for by its key, and have a shorter time.
   */
  private source(projectId: string, aside = false): { client: JiraClient; store: JiraStore; integration: Integration; dataDir: string } {
    const dataDir = this.dataDir(projectId)
    const store = new JiraStore(dataDir)
    const on = this.on(projectId)
    const kept = store.settings()?.integrationId
    const integration = on.find((each) => each.id === kept) ?? on[0]
    if (integration === undefined) throw new JiraFailed({ kind: 'off' })
    const place = this.place(projectId, dataDir, integration)
    const client = new JiraClient(
      async (tool, args) => {
        if (!this.on(projectId).some((each) => each.id === integration.id)) throw new JiraFailed({ kind: 'off' })
        return this.deps.request(integration.id, tool, args, aside ? OPEN_EPICS_TIMEOUT_MS : JIRA_CALL_TIMEOUT_MS)
      },
      async (tool, read, form) => {
        if (aside) await this.pace.aside(integration.id)
        return this.orClosed(place, () => this.pace.turn(place, tool, read, 'person', form))
      },
    )
    return { client, store, integration, dataDir }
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

  /** The site to read: the one of the address, else the Project's, else the only one. An address of any other is refused. */
  private async siteOf(client: JiraClient, store: JiraStore, host: string | null): Promise<JiraSite> {
    const sites = await client.sites()
    const hosts = sites.map((each) => hostOf(each.url)).join(', ')
    if (sites.length === 0) throw refuse('This sign-in reaches no Jira site.')
    const kept = store.settings()?.site.id
    const site = host === null ? (sites.find((each) => each.id === kept) ?? (sites.length === 1 ? sites[0] : undefined)) : sites.find((each) => hostOf(each.url) === host)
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
      return snapshot === undefined ? null : epicOf(snapshot)
    } catch {
      return null
    }
  }

  private failed(projectId: string, error: unknown, epic: JiraEpic | null): JiraScreen {
    // The Integration is off: the screen itself says so.
    if (error instanceof JiraFailed && error.failure.kind === 'off') return this.screen(projectId, epic)
    if (error instanceof JiraFailed) return this.screen(projectId, epic, failedState(error.failure, this.deps.now(), epic?.readAt ?? null))
    return this.screen(projectId, epic, { kind: 'failed', message: error instanceof Error && error.message !== '' ? error.message : String(error) })
  }

  /** The whole screen of the Project; throws once the Project left the list. */
  private screen(projectId: string, epic: JiraEpic | null, state?: JiraState): JiraScreen {
    const { links, newer } = this.store(projectId).links()
    const access = this.access(projectId)
    const shown: JiraState = state ?? { kind: this.on(projectId).length === 0 ? 'no-integration' : 'ready' }
    return { state: access === undefined ? shown : { ...shown, access }, inWork: links.map(({ id, key, title, status, updated }) => ({ id, key, title, status, updated })), newer, epic }
  }
}
