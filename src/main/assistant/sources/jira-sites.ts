// The Jira sites of the Assistant (worfy-polish ticket 564): which sites the claude.ai connectors of the person give, and
// for each whether it is on, how far it was checked and why its last check failed. The person may work for two companies
// with a Jira each, so every site stands for itself: a switch of its own, a mark of its own, and a failure of one holds
// no other. The run that asks them is ./jira-check.ts; Settings → Assistant shows and switches them.
//
// - A site is its cloud id: the same site through two connectors is one, and a renamed one stays itself.
// - A new site is on. Turned off, it is not asked; turned on again, it starts with the last day at the most, so what
//   came while it was off does not come all at once.
// - The file is `assistant/jira-sites.json` of worfy's data folder. Before it there was one mark for the whole check:
//   the sites of the connector that check read go on from that mark (`before`), those of another one are new. The core knows what it was told before by the former id (AttentionEvent.formerId).
import { join } from 'node:path'
import { z } from 'zod'
import type { Connector } from '../../vendors/claude/connector-check'
import type { JiraSitesView } from '../../../shared/assistant/settings-view'
import { CHECK_REASON_MAX } from '../schedule/scheduler'
import { readJsonFile, writeJsonFile } from '../../storage/json-file'
import { FIRST_CHECK_LOOKBACK_MS } from './connector-check'
import { siteName, type JiraSiteInfo } from './jira'

/** How the last tries went: `failures` in a row, the last at `triedAt`; `reason` alone tells of a connector that is not connected. */
const triesShape = {
  triedAt: z.number().optional(),
  failures: z.number().int().min(1).optional(),
  reason: z.string().min(1).max(CHECK_REASON_MAX).optional(),
}
const siteSchema = z.object({
  url: z.url({ protocol: /^https$/u }),
  on: z.boolean(),
  /** The person was told of it, or did not need to be. */
  told: z.boolean(),
  /** How far it is checked. A site worfy never read has the day before it was found here, so a first check that fails loses nothing. */
  succeededAt: z.number(),
  ...triesShape,
})
const connectorSchema = z.object({
  /** The cloud ids of its sites; absent until it named them. */
  sites: z.array(z.string()).min(1).optional(),
  ...triesShape,
})
export const jiraSitesSchema = z.object({
  connectors: z.record(z.string(), connectorSchema),
  sites: z.record(z.string(), siteSchema),
  /** From when the sites of a connector go on that the check may have read before this file, until it named them; `read`: it did. */
  before: z.record(z.string(), z.object({ since: z.number(), read: z.boolean() })).optional(),
})
export type JiraSitesState = z.output<typeof jiraSitesSchema>
/** What of it moves with the Assistant to the other Machine of a pair (worfy-assistant-home ticket 05). */
export const movedJiraSitesSchema = z.object({ sites: z.record(z.string(), siteSchema.pick({ url: true, on: true, told: true, succeededAt: true })), before: jiraSitesSchema.shape.before })
export type MovedJiraSites = z.output<typeof movedJiraSitesSchema>
type SiteState = z.output<typeof siteSchema>
type Tries = Pick<SiteState, 'triedAt' | 'failures' | 'reason'>

export interface JiraSitesStore {
  /** Undefined when there is none yet; throws when it cannot be read. */
  read(): JiraSitesState | undefined
  write(state: JiraSitesState): void
}

export const jiraSitesPath = (root: string): string => join(root, 'assistant', 'jira-sites.json')
export const jiraSitesFile = (file: string): JiraSitesStore => ({ read: () => readJsonFile(file, jiraSitesSchema), write: (state) => writeJsonFile(file, jiraSitesSchema, state) })

/** A site to check, through the connector that gives it. */
export interface JiraTarget extends JiraSiteInfo, Tries {
  connector: string
  succeededAt: number
}

/** Why a site is not asked, though it be on: the last list of every connector lacks it, as after another account signed in. */
export const SITE_NOT_GIVEN = 'no connector gives this site now: check its sign-in in claude.ai → Settings → Connectors'

export class JiraSites {
  private state: JiraSitesState | undefined

  constructor(
    private readonly store: JiraSitesStore,
    private readonly now: () => number,
  ) {}

  private read(): JiraSitesState {
    this.state ??= this.store.read() ?? { connectors: {}, sites: {} }
    return this.state
  }

  /**
   * What is not on the disk is not taken: a switch that could not be kept must not look switched. `anyway`: it is, until
   * worfy ends, though the write throws.
   */
  private edit(change: (state: JiraSitesState) => void, anyway = false): void {
    const next = structuredClone(this.read())
    change(next)
    if (anyway) this.state = next
    this.store.write(next)
    this.state = next
  }

  /**
   * Takes over the one mark `since` of the check before this file, which read the first connected one of `connectors`: the
   * others give new sites. While none is connected nobody knows which one it was, so each goes on from the mark. The file
   * decides, not what is in memory: Settings or an item may have asked for the sites before the first check.
   */
  begin(connectors: readonly Pick<Connector, 'name' | 'status'>[], since: number | null): void {
    if (since === null || this.store.read() !== undefined) return
    const read = connectors.find((each) => each.status === 'connected')
    const before = read === undefined ? connectors.map(({ name }) => [name, { since, read: false }] as const) : [[read.name, { since, read: true }] as const]
    this.edit((state) => void (state.before = Object.fromEntries(before)))
  }

  /** The connectors worfy has heard of. */
  connectors(): string[] {
    return Object.keys(this.read().connectors)
  }

  /** `connector` is not there any more. One that named its sites stays, with `reason`: the person may put it back. */
  gone(connector: string, reason: string): void {
    if (this.knows(connector)) return this.noteConnector(connector, reason)
    this.edit((state) => void delete state.connectors[connector])
  }

  /** Whether `connector` named its sites. */
  knows(connector: string): boolean {
    return this.read().connectors[connector]?.sites !== undefined
  }

  /** Whether something of `connector` is to be checked: a site that is on, or sites it has not named yet. */
  wants(connector: string): boolean {
    const { connectors, sites } = this.read()
    return connectors[connector]?.sites?.some((id) => sites[id]?.on === true) ?? true
  }

  /** `connector` is not connected, for `reason`; null: it is. */
  noteConnector(connector: string, reason: string | null): void {
    const kept = this.read().connectors[connector]
    // Connected: what a try to read its sites said stays until the next try.
    if (reason === null ? kept !== undefined && (kept.reason === undefined || kept.failures !== undefined) : kept?.reason === reason) return
    this.edit((state) => {
      const { sites } = state.connectors[connector] ?? {}
      state.connectors[connector] = { ...(sites === undefined ? {} : { sites }), ...(reason === null ? {} : { reason }) }
    })
  }

  /** The sites `connector` has now. One it no longer names keeps its switch and its mark for the day it does. */
  found(connector: string, given: readonly JiraSiteInfo[]): void {
    const { connectors, sites } = this.read()
    const same = connectors[connector]?.reason === undefined && connectors[connector]?.sites?.join(' ') === given.map((each) => each.id).join(' ') && given.every((each) => sites[each.id]?.url === each.url)
    if (given.length === 0 || same) return
    this.edit((state) => {
      const before = state.before?.[connector]
      for (const { id, url } of given) {
        const kept = state.sites[id]
        state.sites[id] = kept === undefined ? { url, on: true, told: before?.read === true, succeededAt: before?.since ?? this.now() - FIRST_CHECK_LOOKBACK_MS } : { ...kept, url }
      }
      state.connectors[connector] = { sites: given.map((each) => each.id) }
      if (state.before === undefined) return
      delete state.before[connector]
      if (Object.keys(state.before).length === 0) delete state.before
    })
  }

  /** The sites that are on and one of `connected` gives, the one checked longest ago first. `lost`: `connector` turned out not to give the site `id`. */
  targets(connected: readonly string[], lost: (connector: string, id: string) => boolean = () => false): JiraTarget[] {
    const { connectors, sites } = this.read()
    const out: JiraTarget[] = []
    for (const connector of connected) {
      for (const id of connectors[connector]?.sites ?? []) {
        const site = sites[id]
        if (site?.on !== true || lost(connector, id) || out.some((each) => each.id === id)) continue
        const { url, succeededAt, triedAt, failures, reason } = site
        out.push({ id, url, connector, succeededAt, triedAt, failures, reason })
      }
    }
    return out.sort((a, b) => a.succeededAt - b.succeededAt)
  }

  isOn(id: string): boolean {
    return this.read().sites[id]?.on === true
  }

  checked(id: string, succeededAt: number): void {
    this.edit((state) => {
      const site = state.sites[id]
      if (site !== undefined) state.sites[id] = { url: site.url, on: site.on, told: site.told, succeededAt }
    })
  }

  /**
   * A paid try failed: of a site by its id, or of a connector that did not name its sites. It counts though the disk refuses
   * it: else each check would pay for the same failure again.
   */
  failed(what: { site: string } | { connector: string }, reason: string, triedAt: number): void {
    this.edit((state) => {
      const of = 'site' in what ? state.sites[what.site] : (state.connectors[what.connector] ??= {})
      if (of !== undefined) Object.assign(of, { triedAt, failures: (of.failures ?? 0) + 1, reason: reason.slice(0, CHECK_REASON_MAX) } satisfies Tries)
    }, true)
  }

  triesOf(connector: string): Tries {
    return this.read().connectors[connector] ?? {}
  }

  /** The person's switch. Throws for a site worfy does not know. */
  setOn(id: string, on: boolean): void {
    const site = this.read().sites[id]
    if (site === undefined) throw new Error('worfy does not know this Jira site')
    if (site.on === on) return
    this.edit((state) => {
      const { url, told, succeededAt } = site
      state.sites[id] = { url, told, on, succeededAt: on ? Math.max(succeededAt, this.now() - FIRST_CHECK_LOOKBACK_MS) : succeededAt }
    })
  }

  /** How far each site was checked, for the Machine the Assistant moves to (worfy-assistant-home ticket 05); null while worfy knows of none. */
  moved(): MovedJiraSites | null {
    if (this.store.read() === undefined) return null
    const { sites, before } = this.read()
    return structuredClone({ sites: Object.fromEntries(Object.entries(sites).map(([id, { url, on, told, succeededAt }]) => [id, { url, on, told, succeededAt }])), ...(before === undefined ? {} : { before }) })
  }

  /**
   * Goes on from where the Machine the Assistant comes from left off. The switch of a site is each Machine's own: it stays,
   * but for a site not known here, which must not be on when it was off there. The later mark of the two counts, whatever
   * the switches say: a site turned off on either Machine was read until then. The connectors are of this Machine's sign-in.
   */
  goOn(moved: MovedJiraSites): void {
    this.edit((state) => {
      for (const [id, site] of Object.entries(moved.sites)) {
        const kept = state.sites[id]
        state.sites[id] = kept === undefined ? { ...site } : { url: kept.url, on: kept.on, told: kept.told || site.told, succeededAt: Math.max(kept.succeededAt, site.succeededAt) }
      }
      // One that named its sites here has them above.
      const before = Object.entries({ ...state.before, ...moved.before }).filter(([connector]) => state.connectors[connector]?.sites === undefined)
      if (before.length > 0) state.before = Object.fromEntries(before)
      else delete state.before
    })
  }

  /** The sites the person has to be told of; `first`: there was none before them. The only site there is needs no word. */
  news(): { names: string[]; first: boolean; told(): void } | null {
    const known = Object.entries(this.reachable())
    const fresh = known.filter(([, site]) => !site.told)
    if (fresh.length === 0) return null
    const told = (): void =>
      this.edit((state) => {
        for (const [id] of fresh) if (state.sites[id] !== undefined) state.sites[id].told = true
      })
    if (known.length === 1) {
      told()
      return null
    }
    return { names: fresh.map(([, site]) => siteName(site)), first: fresh.length === known.length, told }
  }

  /** The sites some connector gives. */
  private reachable(): Record<string, SiteState> {
    const { connectors, sites } = this.read()
    const ids = new Set(Object.values(connectors).flatMap((each) => each.sites ?? []))
    return Object.fromEntries(Object.entries(sites).filter(([id]) => ids.has(id)))
  }

  /**
   * Whether an item of the site `name` is shown with that name: unless it is the only site worfy ever knew, and is on. An open
   * item outlives the switch and the sign-in of its site, and a key alone could then be taken for one of the other site.
   */
  names(name: string | null): boolean {
    return Object.values(this.read().sites).some((site) => !site.on || siteName(site) !== name)
  }

  /** The sites the person turned off, whichever connector gives them now, and those that are on. */
  switches(): { on: JiraSiteInfo[]; off: JiraSiteInfo[] } {
    const known = Object.entries(this.read().sites).map(([id, { url, on }]) => ({ id, url, on }))
    return { on: known.filter((site) => site.on), off: known.filter((site) => !site.on) }
  }

  /** Every site with the connectors that give it, for the Chat. */
  list(): { id: string; name: string; on: boolean; connectors: string[] }[] {
    const { connectors } = this.read()
    return Object.entries(this.reachable()).map(([id, site]) => ({ id, name: siteName(site), on: site.on, connectors: Object.entries(connectors).flatMap(([name, each]) => (each.sites?.includes(id) === true ? [name] : [])) }))
  }

  /** What Settings → Assistant shows. */
  view(): JiraSitesView {
    const { connectors } = this.read()
    // A site that no connector gives any more stays with its switch: on, it is not read, and off, the Chat is still held by it.
    const sites = Object.entries(this.read().sites).map(([id, site]) => {
      const own = Object.values(connectors).filter((each) => each.sites?.includes(id) === true)
      if (own.length === 0) return { id, name: siteName(site), on: site.on, reason: SITE_NOT_GIVEN }
      const held = own.every((each) => each.reason !== undefined) ? own[0]?.reason : undefined
      return { id, name: siteName(site), on: site.on, reason: site.on ? (held ?? site.reason ?? null) : null }
    })
    const waiting = Object.entries(connectors).flatMap(([name, each]) => (each.sites === undefined && each.reason !== undefined ? [{ name, reason: each.reason }] : []))
    return { sites: sites.sort((a, b) => a.name.localeCompare(b.name)), waiting }
  }
}
