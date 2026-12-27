// The Jira link and the state of the Jira view (worfy-jira ticket 01): opening an issue, Start work, Unlink. Jira is only
// read (./client.ts), and what worfy keeps goes into the Project's data folder (./store.ts), never into the repository.
//
// A read takes seconds, and meanwhile the Project may be removed, the Integration turned off, or the epic unlinked in
// another window. So each call asks again whether the Project may use the Integration, everything is read before anything
// is written, and the write asks once more, in one step with nothing awaited in between.
import { projectEntryOf, type Integration, type ProjectIntegration } from '../../shared/integrations/types'
import type { JiraScreen } from '../../shared/ipc/jira'
import type { JiraState } from '../../shared/jira/state'
import { parseJiraRef, type JiraEpic } from '../../shared/jira/types'
import type { IntegrationProxy } from '../integrations/proxy'
import { JIRA_CALL_TIMEOUT_MS, JiraClient, JiraFailed, type JiraSite } from './client'
import { epicOf, readEpic, rowOf, withComments, type JiraSnapshot } from './snapshot'
import { JiraStore } from './store'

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
  /** Tells the windows that the Jira links of a Project changed. */
  changed: (projectId: string) => void
  now: () => Date
}

const refuse = (message: string): JiraFailed => new JiraFailed({ kind: 'refused', message })
const hostOf = (url: string): string => new URL(url).host

export class JiraLinks {
  /** Start work in flight: a second window that presses it waits for the same one. */
  private readonly starting = new Map<string, Promise<JiraScreen>>()
  /** Every Unlink since the start has a number, and here is the last one of each epic: a read that began before it writes nothing after. */
  private readonly unlinked = new Map<string, number>()
  private unlinks = 0

  constructor(private readonly deps: JiraLinksDeps) {}

  /** The group In work, from the disk alone. */
  list(projectId: string): JiraScreen {
    return this.screen(projectId, null)
  }

  /** An epic In work as it was last read, from the disk alone. */
  show(projectId: string, id: string): JiraScreen {
    try {
      const snapshot = this.store(projectId).snapshot(id)
      if (snapshot === undefined) throw refuse('worfy cannot read what it kept of this epic. Open it by its key to read it from Jira again.')
      return this.screen(projectId, epicOf(snapshot))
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
      const site = await this.siteOf(client, store, ref.host)
      const read = await readEpic(client, site, ref.key, this.deps.now)
      if (store.link(read.epic.id) === undefined) return this.screen(projectId, epicOf(read))
      const whole = await withComments(client, site, read)
      this.checkSource(projectId, project, integration)
      const link = store.link(whole.epic.id)
      if (link !== undefined && !this.unlinkedSince(projectId, whole.epic.id, unlinks)) {
        store.save({ ...link, ...rowOf(whole.epic) }, whole)
        this.deps.changed(projectId)
      }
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
      const { client, store, integration } = this.source(projectId)
      const site = await this.siteOf(client, store, parseJiraRef(url)?.host ?? null)
      const whole = await withComments(client, site, await readEpic(client, site, id, this.deps.now))
      if (whole.epic.id !== id) throw new JiraFailed({ kind: 'unknown-form', tool: 'getJiraIssue', fields: ['id'] })
      this.checkSource(projectId, project, integration)
      if (!this.unlinkedSince(projectId, id, unlinks)) {
        // Another epic may have been started meanwhile, on another site: its settings are kept.
        this.checkSite(store, site)
        store.setSource(integration.id, site)
        store.save({ version: 1, startedAt: whole.readAt, ...store.link(id), ...rowOf(whole.epic) }, whole)
        this.deps.changed(projectId)
      }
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

  // ── what the calls share ────────────────────────────────────────────────────

  private store(projectId: string): JiraStore {
    const dataDir = this.deps.dataDir(projectId)
    if (dataDir === undefined) throw new Error('This Project is no longer in the list.')
    return new JiraStore(dataDir)
  }

  /** The Integrations «Jira and Confluence» that are on in the Project. */
  private on(projectId: string): Integration[] {
    const dataDir = this.deps.dataDir(projectId)
    if (dataDir === undefined) return []
    const entries = this.deps.entries(dataDir)
    return this.deps.integrations().filter((each) => each.service === 'atlassian' && projectEntryOf(each, entries)?.enabled === true)
  }

  /** The Integration the view reads through: the one its links came by, else the first that is on. */
  private source(projectId: string): { client: JiraClient; store: JiraStore; integration: Integration } {
    const store = this.store(projectId)
    const on = this.on(projectId)
    const kept = store.settings()?.integrationId
    const integration = on.find((each) => each.id === kept) ?? on[0]
    if (integration === undefined) throw new JiraFailed({ kind: 'off' })
    const client = new JiraClient(async (tool, args) => {
      if (!this.on(projectId).some((each) => each.id === integration.id)) throw new JiraFailed({ kind: 'off' })
      return this.deps.request(integration.id, tool, args, JIRA_CALL_TIMEOUT_MS)
    })
    return { client, store, integration }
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
    return this.screen(projectId, epic, { kind: 'failed', message: error instanceof Error && error.message !== '' ? error.message : String(error) })
  }

  /** The whole screen of the Project; throws once the Project left the list. */
  private screen(projectId: string, epic: JiraEpic | null, state?: JiraState): JiraScreen {
    const { links, newer } = this.store(projectId).links()
    return { state: state ?? { kind: this.on(projectId).length === 0 ? 'no-integration' : 'ready' }, inWork: links.map(({ id, key, title, status, updated }) => ({ id, key, title, status, updated })), newer, epic }
  }
}
