// The Jira sites of the Assistant (worfy-polish ticket 564): which sites the claude.ai connectors of the person give, and
// for each whether it is on, how far it was checked and why its last check failed. The person may work for two companies
// with a Jira each, so every site stands for itself: a switch of its own, a mark of its own, and a failure of one holds
// no other. The run that asks them is ./jira-check.ts; Settings → Assistant shows and switches them.
//
// - A site is its cloud id: the same site through two connectors is one, and a renamed one stays itself.
// - A new site is on. Turned off, it is not asked; turned on again, it starts with the last day at the most, so what
//   came while it was off does not come all at once.
// - The file is `assistant/jira-sites.json` of worfy's data folder. Before it there was one mark for the whole check:
//   the sites of the connector that check read go on from that mark (`before`), those of another one from a day back at
//   the least. The core knows what it was told before by the former id (AttentionEvent.formerId).
import { join } from 'node:path'
import { z } from 'zod'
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
  /** From when the sites of a connector there was before this file go on, until it named them; `read`: the check read it. */
  before: z.record(z.string(), z.object({ since: z.number(), read: z.boolean() })).optional(),
})
export type JiraSitesState = z.output<typeof jiraSitesSchema>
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

export class JiraSites {
  private state: JiraSitesState | undefined
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly store: JiraSitesStore,
    private readonly now: () => number,
  ) {}

  private read(): JiraSitesState {
    this.state ??= this.store.read() ?? { connectors: {}, sites: {} }
    return this.state
  }

  /** What is not on the disk is not taken: a switch that could not be kept must not look switched. */
  private edit(change: (state: JiraSitesState) => void): void {
    const next = structuredClone(this.read())
    change(next)
    this.store.write(next)
    this.state = next
    for (const listener of [...this.listeners]) listener()
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Takes over the one mark `since` of the check before this file, for the `connectors` there are, in the order it picked from. */
  begin(connectors: readonly string[], since: number | null): void {
    this.state ??= this.store.read()
    if (this.state !== undefined || since === null) return
    this.edit((state) => {
      state.before = Object.fromEntries(connectors.map((name, index) => [name, index === 0 ? { since, read: true } : { since: Math.min(since, this.now() - FIRST_CHECK_LOOKBACK_MS), read: false }]))
    })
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

  /** The sites that are on and one of `connected` gives, the one checked longest ago first. */
  targets(connected: readonly string[]): JiraTarget[] {
    const { connectors, sites } = this.read()
    const out: JiraTarget[] = []
    for (const connector of connected) {
      for (const id of connectors[connector]?.sites ?? []) {
        const site = sites[id]
        if (site?.on !== true || out.some((each) => each.id === id)) continue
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

  /** A paid try failed: of a site by its id, or of a connector that did not name its sites. */
  failed(what: { site: string } | { connector: string }, reason: string, triedAt: number): void {
    this.edit((state) => {
      const of = 'site' in what ? state.sites[what.site] : (state.connectors[what.connector] ??= {})
      if (of !== undefined) Object.assign(of, { triedAt, failures: (of.failures ?? 0) + 1, reason: reason.slice(0, CHECK_REASON_MAX) } satisfies Tries)
    })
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

  /** Whether more than one site is on: only then an item is shown with the name of its site. */
  several(): boolean {
    return Object.values(this.reachable()).filter((site) => site.on).length > 1
  }

  /** Every site with the connectors that give it, for the Chat. */
  list(): { id: string; name: string; on: boolean; connectors: string[] }[] {
    const { connectors } = this.read()
    return Object.entries(this.reachable()).map(([id, site]) => ({ id, name: siteName(site), on: site.on, connectors: Object.entries(connectors).flatMap(([name, each]) => (each.sites?.includes(id) === true ? [name] : [])) }))
  }

  /** What Settings → Assistant shows. */
  view(): JiraSitesView {
    const { connectors } = this.read()
    const sites = Object.entries(this.reachable()).map(([id, site]) => {
      const own = Object.values(connectors).filter((each) => each.sites?.includes(id) === true)
      const held = own.every((each) => each.reason !== undefined) ? own[0]?.reason : undefined
      return { id, name: siteName(site), on: site.on, reason: site.on ? (held ?? site.reason ?? null) : null }
    })
    const waiting = Object.entries(connectors).flatMap(([name, each]) => (each.sites === undefined && each.reason !== undefined ? [{ name, reason: each.reason }] : []))
    return { sites: sites.sort((a, b) => a.name.localeCompare(b.name)), waiting }
  }
}
