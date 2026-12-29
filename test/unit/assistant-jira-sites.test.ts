// The Jira check of a person with more than one Jira site (worfy-polish ticket 564): each site read by itself, with its
// own switch, its own `since` and its own failure. The scheduler, the run, the sites and the attention core are the app's
// own; the connectors are a stand-in that answers for the one site a call names. No model is called and nothing reaches
// the network.
import { describe, expect, it, vi } from 'vitest'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import type { AttentionFile } from '../../src/main/assistant/core/store'
import { CHECK_RUN_TIMEOUT_MS, CheckScheduler, memoryCheckMarks, type CheckMarks } from '../../src/main/assistant/schedule/scheduler'
import { JIRA_READ_TOOLS, JIRA_SEARCH_OVERLAP_MS, JIRA_SEARCH_TOOL, JIRA_SITES_TOOL, type JiraSiteInfo } from '../../src/main/assistant/sources/jira'
import { JIRA_RUN_MS, jiraCheckRun, type JiraCheckDeps } from '../../src/main/assistant/sources/jira-check'
import { JiraSites, type JiraSitesState } from '../../src/main/assistant/sources/jira-sites'
import type { Connector, ConnectorCallEnd, ConnectorCallSpec } from '../../src/main/vendors/claude/connector-check'
import type { AttentionItem } from '../../src/shared/assistant/attention'
import type { SourceItem } from '../../src/shared/assistant/source-items'
import { ms } from '../time-scale'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const T0 = Date.parse('2026-12-28T10:00:00Z')
const iso = (at: number): string => new Date(at).toISOString()

const A: JiraSiteInfo = { id: 'cloud-a', url: 'https://acme.atlassian.net' }
const B: JiraSiteInfo = { id: 'cloud-b', url: 'https://birch.atlassian.net' }
const FIRST = 'claude.ai Atlassian'
const SECOND = 'claude.ai Jira of Birch'
const CONNECT = 'connect it in claude.ai → Settings → Connectors'

const change = (site: JiraSiteInfo, id: string, at: number, over: Partial<SourceItem> = {}): SourceItem => ({ source: 'jira', id, author: 'Dana', at: iso(at), url: `${site.url}/browse/${id.split('#')[0]}`, text: `${id} of ${new URL(site.url).host}`, concernsUser: true, urgent: false, project: null, ticket: id.split('#')[0] ?? null, ...over })
const connector = (name: string, status = 'connected'): Connector => ({ name, status, url: 'https://mcp.example.com/', tools: JIRA_READ_TOOLS.map((tool) => ({ name: tool, readOnly: true, destructive: false })) })
const answer = (structured: unknown): ConnectorCallEnd => ({ kind: 'answer', structured, usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, costUsd: 0.01, model: 'haiku', toolTokens: 1 })
const listOf = (sites: readonly JiraSiteInfo[]): string => JSON.stringify({ data: { resources: sites.map((site) => ({ cloudId: site.id, url: site.url, products: [{ id: 'jira' }] })) } })

interface World {
  connectors: Connector[]
  /** The sites each connector gives. */
  gives: Record<string, JiraSiteInfo[]>
  /** What is in each site, by its id. */
  changes: Record<string, SourceItem[]>
  /** What a call for a site, or for the list of a connector's, does instead of answering. */
  instead: Record<string, () => Promise<ConnectorCallEnd>>
  /** The sites whose every search fails: the call answers with an empty list all the same. */
  mute: string[]
  /** The sites where the search for the user's own issues fails, and the one for comments answers. */
  half: string[]
}

function rig({ marks: initial = {}, kept, over = {}, limits, full, random = 0.5, ...given }: Partial<World> & { marks?: CheckMarks; kept?: JiraSitesState; over?: Partial<JiraCheckDeps>; limits?: () => number | null; full?: () => boolean; random?: number } = {}) {
  const world: World = { connectors: [connector(FIRST)], gives: { [FIRST]: [A] }, changes: {}, instead: {}, mute: [], half: [], ...given, ...(given.gives === undefined ? {} : { gives: { ...given.gives } }) }
  const clock = { now: T0 }
  const files = new Map<string | null, AttentionFile>()
  const core = new AttentionCore({ now: () => clock.now, store: { read: (scope) => structuredClone(files.get(scope)), write: (scope, file) => void files.set(scope, structuredClone(file)) }, settings: () => ({ timeZone: 'UTC' }), projects: () => ['p-worfy'] })
  const file = { state: kept }
  const sitesOf = (): JiraSites => new JiraSites({ read: () => structuredClone(file.state), write: (state) => {
    if (full?.() === true) throw new Error('ENOSPC')
    file.state = structuredClone(state)
  } }, () => clock.now)
  const sites = sitesOf()
  const marks = memoryCheckMarks(initial)
  const scheduler = new CheckScheduler({ now: () => clock.now, settings: () => ({ assistantSchedule: { checks: { jira: { enabled: true, sleepOutsideWorkHours: false, intervalMinutes: 60 } } } }), marks, random: () => random, ...(limits === undefined ? {} : { limits }), setTimer: () => undefined, clearTimer: () => undefined })
  /** What each call was for: a site's id, or `list <connector>`, with the time it reads from. */
  const calls: string[] = []
  const since: Record<string, number> = {}
  const told: { names: readonly string[]; first: boolean }[] = []
  const log: string[] = []
  const ask = (spec: ConnectorCallSpec, text: string): Promise<ConnectorCallEnd> => {
    const own = world.gives[spec.connector.name] ?? []
    const site = [A, B].find((each) => text.includes(`whose cloud id is ${each.id}`))
    const what = site?.id ?? `list ${spec.connector.name}`
    calls.push(what)
    const otherwise = world.instead[what]
    if (otherwise !== undefined) return otherwise()
    spec.heard?.(JIRA_SITES_TOOL, listOf(own), {})
    if (site === undefined) return Promise.resolve(answer({ done: true }))
    if (own.includes(site) && !world.mute.includes(site.id)) spec.heard?.(JIRA_SEARCH_TOOL, '{"issues":[]}', { cloudId: site.id, jql: COMMENTS_JQL })
    // As the model answers when the site gave it nothing: no change at all.
    if (world.half.includes(site.id) || world.mute.includes(site.id) || !own.includes(site)) return Promise.resolve(answer({ items: [] }))
    spec.heard?.(JIRA_SEARCH_TOOL, '{"issues":[]}', { cloudId: site.id, jql: MAIN_JQL })
    const from = Date.parse(/made at or after (\S+):/u.exec(text)?.[1] ?? '')
    since[site.id] = from + JIRA_SEARCH_OVERLAP_MS
    return Promise.resolve(answer({ items: (world.changes[site.id] ?? []).filter((each) => Date.parse(each.at) >= from && Date.parse(each.at) <= clock.now) }))
  }
  scheduler.register(
    'jira',
    jiraCheckRun({ listConnectors: () => Promise.resolve(world.connectors), ask, core, ledger: { noteCall: () => undefined }, projects: () => [{ id: 'p-worfy', name: 'worfy' }], log: (line) => void log.push(line), sites, tellSites: (names, first) => void told.push({ names, first }), ...over }),
  )
  const ended = async (): Promise<void> => {
    await vi.waitFor(() => expect(scheduler.running('jira')).toBe(false), { timeout: ms(10_000) })
  }
  /** A run at `at`: by the person's Check now, or by its time. */
  const run = async (at: number, byPerson = true): Promise<void> => {
    clock.now = at
    calls.length = 0
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    if (byPerson) expect(scheduler.runNow('jira')).toBe(true)
    else scheduler.reschedule()
    await ended()
    warn.mockRestore()
  }
  scheduler.start()
  return { world, clock, core, sites, sitesOf, file, marks, scheduler, calls, since, told, log, run, ended, all: (): AttentionItem[] => [...core.items(null), ...core.items('p-worfy')] }
}

/** A rig whose first run, at its start, is over. */
async function started(options: Parameters<typeof rig>[0] = {}) {
  const made = rig(options)
  await made.ended()
  return made
}

const textsOf = (items: readonly AttentionItem[]): string[] => items.map((item) => item.text).sort()
const TWO_CONNECTORS = { connectors: [connector(FIRST), connector(SECOND)], gives: { [FIRST]: [A], [SECOND]: [B] } }
const TWO_SITES = { gives: { [FIRST]: [A, B] } }
const BOTH = { [A.id]: [change(A, 'ST-1#created', T0 - HOUR)], [B.id]: [change(B, 'OPS-7#created', T0 - HOUR)] }
/** The two searches the task asks for (jiraTask). */
const MAIN_JQL = '(assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser()) AND updated >= -75m ORDER BY updated ASC'
const COMMENTS_JQL = 'comment ~ "accountid:made-up" AND updated >= -75m ORDER BY updated ASC'
const NOT_GIVEN = 'no connector gives this site now: check its sign-in in claude.ai \u2192 Settings \u2192 Connectors'
const NOT_SEARCHED = 'the search for your issues did not succeed'
const refuse = (): Promise<ConnectorCallEnd> => Promise.resolve({ kind: 'refused', reason: 'made up' })

describe('every site is read', () => {
  it.each([
    { title: 'two connectors', given: TWO_CONNECTORS, first: [`list ${FIRST}`, `list ${SECOND}`, A.id, B.id] },
    { title: 'one connector with two sites', given: TWO_SITES, first: [`list ${FIRST}`, A.id, B.id] },
  ])('$title: the changes of both come, each once', async ({ given, first }) => {
    const { all, calls, run, scheduler } = await started({ ...given, changes: BOTH })
    expect(calls).toEqual(first)
    await run(T0 + HOUR)
    // The list of the sites came with the calls of the first run: no call for it alone any more.
    expect(calls).toEqual([A.id, B.id])
    expect(textsOf(all())).toEqual(['OPS-7#created of birch.atlassian.net', 'ST-1#created of acme.atlassian.net'])
    expect(all().every((item) => item.events === 1)).toBe(true)
    expect(scheduler.failures('jira')).toBe(0)
  })

  it('one connector waits for its sign-in: the other is read, and Settings say which one waits', async () => {
    const { all, calls, run, scheduler, sites, world } = await started({ ...TWO_CONNECTORS, connectors: [connector(FIRST, 'needs-auth'), connector(SECOND)], changes: BOTH })
    expect(calls).toEqual([`list ${SECOND}`, B.id])
    expect(scheduler.failures('jira')).toBe(0)
    expect(sites.view()).toEqual({ sites: [{ id: B.id, name: 'birch.atlassian.net', on: true, reason: null }], waiting: [{ name: FIRST, reason: `its connector ${FIRST} is needs-auth: ${CONNECT}` }] })
    world.connectors = [connector(FIRST), connector(SECOND)]
    await run(T0 + HOUR)
    expect(textsOf(all())).toEqual(['OPS-7#created of birch.atlassian.net', 'ST-1#created of acme.atlassian.net'])
    expect(sites.view().waiting).toEqual([])
  })

  it('a site known before whose connector waits is not asked and says why', async () => {
    const { calls, run, sites, world } = await started({ ...TWO_CONNECTORS, changes: BOTH })
    world.connectors = [connector(FIRST), connector(SECOND, 'needs-auth')]
    await run(T0 + HOUR)
    expect(calls).toEqual([A.id])
    expect(sites.view().sites.map((each) => each.reason)).toEqual([null, `its connector ${SECOND} is needs-auth: ${CONNECT}`])
  })

  it.each([
    { title: 'no connector', connectors: [], reason: `Claude Code listed no claude.ai connector for it: check the network, or ${CONNECT}` },
    { title: 'the only one waits', connectors: [connector(FIRST, 'needs-auth')], reason: `its connector is needs-auth: ${CONNECT}` },
    { title: 'the only one is turned off', connectors: [connector(FIRST, 'disabled')], reason: `its connector is disabled: ${CONNECT}` },
    { title: 'one is turned off and the other waits', connectors: [connector(FIRST, 'disabled'), connector(SECOND, 'needs-auth')], reason: `its connector ${SECOND} is needs-auth: ${CONNECT}` },
  ])('$title: the check fails without a call', async ({ connectors, reason }) => {
    const { calls, scheduler } = await started({ connectors })
    expect(calls).toEqual([])
    expect(scheduler.failureReason('jira')).toBe(reason)
  })

  it('one site through two connectors is read once', async () => {
    const { calls } = await started({ ...TWO_CONNECTORS, gives: { [FIRST]: [A], [SECOND]: [A] } })
    expect(calls).toEqual([`list ${FIRST}`, `list ${SECOND}`, A.id])
  })
})

describe('a site that fails', () => {
  it('leaves the other read, and what it missed comes once it answers', async () => {
    const { all, run, scheduler, sites, world } = await started({ ...TWO_SITES, changes: BOTH, instead: { [A.id]: refuse } })
    expect(textsOf(all())).toEqual(['OPS-7#created of birch.atlassian.net'])
    expect(scheduler.failures('jira')).toBe(0)
    expect(sites.view().sites[0]).toMatchObject({ id: A.id, reason: 'the call was refused before the model: made up' })
    world.changes[A.id]!.push(change(A, 'ST-2#created', T0 + 10 * MIN))
    await run(T0 + HOUR)
    world.instead = {}
    await run(T0 + 30 * HOUR)
    expect(textsOf(all())).toEqual(['OPS-7#created of birch.atlassian.net', 'ST-1#created of acme.atlassian.net', 'ST-2#created of acme.atlassian.net'])
    expect(sites.view().sites[0]?.reason).toBeNull()
  })

  it('that was read before goes on from its own mark, however long it failed', async () => {
    const { all, run, since, world } = await started({ ...TWO_SITES })
    world.instead = { [A.id]: refuse }
    world.changes = { [A.id]: [change(A, 'ST-5#created', T0 + HOUR)] }
    for (const day of [1, 2, 3]) await run(T0 + day * DAY)
    world.instead = {}
    await run(T0 + 4 * DAY)
    expect([since[A.id], since[B.id]]).toEqual([T0, T0 + 3 * DAY])
    expect(textsOf(all())).toEqual(['ST-5#created of acme.atlassian.net'])
  })

  it('of every one, the check fails and names each', async () => {
    const { scheduler } = await started({ ...TWO_SITES, instead: { [A.id]: refuse, [B.id]: () => Promise.reject(Object.assign(new Error('a text of the source'), { code: 'EPIPE' })) } })
    expect(scheduler.failureReason('jira')).toBe('acme.atlassian.net: the call was refused before the model: made up; birch.atlassian.net: the call failed (EPIPE)')
  })

  it('that hangs is given up in its part of the time, and the other is read', async () => {
    expect(JIRA_RUN_MS).toBeLessThan(CHECK_RUN_TIMEOUT_MS)
    const { all, sites } = await started({ ...TWO_SITES, changes: BOTH, instead: { [A.id]: () => new Promise(() => undefined) }, over: { runMs: 100 } })
    expect(textsOf(all())).toEqual(['OPS-7#created of birch.atlassian.net'])
    expect(sites.view().sites[0]?.reason).toBe('the call did not end in its time')
  })

  it('again and again is asked less often while the other is read; the person’s Check now asks it all the same', async () => {
    const { calls, run } = await started({ ...TWO_SITES, instead: { [A.id]: refuse } })
    const asked: boolean[] = []
    for (let hour = 1; hour <= 6; hour++) {
      await run(T0 + hour * HOUR, false)
      asked.push(calls.includes(A.id))
      expect(calls).toContain(B.id)
    }
    // Three failures in a row at the usual interval, then two hours, then four.
    expect(asked).toEqual([true, true, false, true, false, false])
    await run(T0 + 6 * HOUR + MIN)
    expect(calls).toContain(A.id)
  })

  it.each([
    { title: 'its sign-in gives no site any more', break: (world: World) => void (world.gives[SECOND] = []), reason: NOT_GIVEN },
    { title: 'its sign-in gives another site alone', break: (world: World) => void (world.gives[SECOND] = [A]), reason: NOT_GIVEN },
    { title: 'none of its searches succeeded', break: (world: World) => void (world.mute = [B.id]), reason: NOT_SEARCHED },
    { title: 'only the search for comments succeeded', break: (world: World) => void (world.half = [B.id]), reason: NOT_SEARCHED },
  ])('$title: an empty answer is no check of it, Settings say why, and what was missed comes later', async ({ break: broken, reason }) => {
    const { all, calls, run, sites, world } = await started({ ...TWO_CONNECTORS })
    broken(world)
    world.changes = { [B.id]: [change(B, 'OPS-8#created', T0 + HOUR)] }
    for (const day of [1, 2, 3]) await run(T0 + day * DAY)
    expect(sites.view().sites).toEqual([{ id: A.id, name: 'acme.atlassian.net', on: true, reason: null }, { id: B.id, name: 'birch.atlassian.net', on: true, reason }])
    Object.assign(world, { mute: [], half: [], gives: { [FIRST]: [A], [SECOND]: [B] } })
    // A site both connectors give is asked through each in turn, so the list of either is read again.
    for (const day of [4, 5]) await run(T0 + day * DAY)
    expect(calls).toContain(B.id)
    expect(textsOf(all())).toEqual(['OPS-8#created of birch.atlassian.net'])
    expect(sites.view().sites[1]?.reason).toBeNull()
  })

  it('one the shared sign-in stopped giving is not asked, and Settings say why until it is back or turned off', async () => {
    const { run, sites, world } = await started({ ...TWO_SITES })
    world.gives = { [FIRST]: [A] }
    await run(T0 + HOUR)
    expect(sites.view().sites).toEqual([{ id: A.id, name: 'acme.atlassian.net', on: true, reason: null }, { id: B.id, name: 'birch.atlassian.net', on: true, reason: NOT_GIVEN }])
    // Off it still holds what the Chat may ask, so its switch stays in sight.
    sites.setOn(B.id, false)
    expect(sites.view().sites[1]).toEqual({ id: B.id, name: 'birch.atlassian.net', on: false, reason: NOT_GIVEN })
  })

  it.each([{ title: 'gives another site alone', lost: [A] }, { title: 'gives none', lost: [] }])('one of two connectors $title: the site is asked through the other one at once, and nothing failed', async ({ lost }) => {
    const { all, calls, run, scheduler, sites, world } = await started({ ...TWO_CONNECTORS, gives: { [FIRST]: [A, B], [SECOND]: [B] } })
    // The first run asked through the first connector, so it is the turn of the second.
    world.gives[SECOND] = lost
    world.changes = { [B.id]: [change(B, 'OPS-8#created', T0 + HOUR)] }
    await run(T0 + DAY)
    expect(calls.filter((each) => each === B.id)).toHaveLength(2)
    expect(textsOf(all())).toEqual(['OPS-8#created of birch.atlassian.net'])
    expect(sites.view().sites.map((each) => each.reason)).toEqual([null, null])
    expect(scheduler.failures('jira')).toBe(0)
  })

  it('what a call answers of a site it did not search is no item', async () => {
    const { all, sites } = await started({ ...TWO_SITES, changes: BOTH, instead: { [A.id]: () => Promise.resolve(answer({ items: BOTH[A.id] })) } })
    expect(textsOf(all())).toEqual(['OPS-7#created of birch.atlassian.net'])
    expect(sites.view().sites[0]?.reason).toBe(NOT_SEARCHED)
  })

  it('on a full disk no failure is kept there: the other site is asked all the same, and each failure counts until worfy ends', async () => {
    let full = false
    const { all, calls, run, sites, world } = await started({ ...TWO_SITES, full: () => full })
    full = true
    world.instead = { [A.id]: refuse }
    world.changes = { [B.id]: [change(B, 'OPS-8#created', T0 + 10 * MIN)] }
    for (const hour of [1, 2]) await run(T0 + hour * HOUR)
    expect([...calls].sort()).toEqual([A.id, B.id])
    expect(textsOf(all())).toEqual(['OPS-8#created of birch.atlassian.net'])
    // Else a site that fails would be paid for at every check.
    expect(sites.targets([FIRST]).find((each) => each.id === A.id)).toMatchObject({ failures: 2, triedAt: T0 + 2 * HOUR })
  })

  it('two connectors that never name their sites: a check without a call is no good check', async () => {
    // Each check comes as early as it may, a little before either connector is to be tried again.
    const { calls, run, scheduler } = await started({ ...TWO_CONNECTORS, random: 0, instead: { [`list ${FIRST}`]: refuse, [`list ${SECOND}`]: refuse } })
    for (let hour = 1; hour <= 3; hour++) await run(T0 + hour * HOUR)
    expect(scheduler.failures('jira')).toBe(4)
    for (let at = T0 + 3 * HOUR + 10 * MIN; scheduler.failures('jira') === 4 && at < T0 + 30 * HOUR; at += 10 * MIN) await run(at, false)
    expect(calls).toEqual([`list ${FIRST}`, `list ${SECOND}`])
    expect(scheduler.failures('jira')).toBe(5)
  })

  it('a connector that does not say its sites holds no other', async () => {
    const { calls, sites, all } = await started({ ...TWO_CONNECTORS, changes: BOTH, instead: { [`list ${FIRST}`]: () => Promise.resolve(answer({ done: true })) } })
    expect(calls).toEqual([`list ${FIRST}`, `list ${SECOND}`, B.id])
    expect(sites.view().waiting).toEqual([{ name: FIRST, reason: 'the call did not read the list of its sites' }])
    expect(all()).toHaveLength(1)
  })

  it('under Limits that ended counts as no failure, and the next site is not asked', async () => {
    let held = false
    const made = rig({ ...TWO_SITES, limits: () => (held ? T0 + DAY : null), instead: { [A.id]: () => ((held = true), refuse()) } })
    await made.ended()
    expect(made.calls).toEqual([`list ${FIRST}`, A.id])
    expect(made.scheduler.failures('jira')).toBe(0)
    expect(made.sites.view().sites.map((each) => each.reason)).toEqual([null, null])
  })
})

describe('the items of two sites', () => {
  it('one key on both is two items, each its own through its life', async () => {
    const { all, core, run, world } = await started({ ...TWO_SITES, changes: { [A.id]: [change(A, 'ST-1#created', T0 - HOUR)], [B.id]: [change(B, 'ST-1#created', T0 - HOUR)] } })
    expect(textsOf(all())).toEqual(['ST-1#created of acme.atlassian.net', 'ST-1#created of birch.atlassian.net'])
    expect(new Set(all().map((item) => item.id)).size).toBe(2)
    const first = all().find((item) => item.message?.url.startsWith(A.url) === true)!
    core.mark(null, first.id, 'snoozed')
    // News of the other site's issue of that key does not end the snooze.
    world.changes[B.id]!.push(change(B, 'ST-1#comment-3', T0 + 10 * MIN))
    await run(T0 + HOUR)
    expect(all().find((item) => item.id === first.id)).toMatchObject({ state: 'snoozed', revision: first.revision })
    expect(all()).toHaveLength(3)
  })

  it('an item kept before the sites is not told again, and the same key of the other site is news', async () => {
    const at = T0 - 30 * MIN
    const made = rig({ ...TWO_CONNECTORS, marks: { jira: { startedAt: T0 - MIN, succeededAt: T0 - HOUR } }, changes: { [A.id]: [change(A, 'ST-1#created', at)], [B.id]: [change(B, 'ST-1#created', at)] } })
    const id = 'jira:ST-1#created'
    const old = change(A, 'ST-1#created', at)
    made.core.ingest({ source: 'jira', id, revision: iso(at), projectId: 'p-worfy', subject: { kind: 'message', id, label: 'Dana' }, kind: 'message', text: 'told before', at, message: { source: 'jira', id: 'ST-1#created', author: 'Dana', at: iso(at), url: old.url, concernsUser: true, urgent: false, project: 'worfy', ticket: 'ST-1' } })
    made.core.mark('p-worfy', made.core.items('p-worfy')[0]!.id, 'dismissed')
    await made.run(T0)
    expect(made.all().map(({ text, state, events }) => ({ text, state, events }))).toEqual([
      { text: 'ST-1#created of birch.atlassian.net', state: 'new', events: 1 },
      { text: 'told before', state: 'dismissed', events: 1 },
    ])
  })
})

describe('the first check after the one mark of all sites', () => {
  const marks = { jira: { startedAt: T0 - MIN, succeededAt: T0 - 3 * HOUR } }

  it('the connector read before goes on from it, the other from the last day', async () => {
    const { run, since, told, file } = await started({ ...TWO_CONNECTORS, marks })
    await run(T0)
    expect(since).toEqual({ [A.id]: T0 - 3 * HOUR, [B.id]: T0 - DAY })
    expect(told).toEqual([{ names: ['birch.atlassian.net'], first: false }])
    expect(file.state?.before).toBeUndefined()
  })

  it('the sites read by Settings or an item before the first check lose nothing of the mark', async () => {
    const made = rig({ ...TWO_CONNECTORS, marks })
    expect(made.sites.view()).toEqual({ sites: [], waiting: [] })
    await made.ended()
    await made.run(T0)
    expect(made.since[A.id]).toBe(T0 - 3 * HOUR)
  })

  it('the connector read before is the first connected one: another, signed in to a month later, is a new site from its last day', async () => {
    const { run, since, told, world } = await started({ ...TWO_CONNECTORS, connectors: [connector(FIRST, 'needs-auth'), connector(SECOND)], marks })
    await run(T0)
    expect(since).toEqual({ [B.id]: T0 - 3 * HOUR })
    world.connectors = [connector(FIRST), connector(SECOND)]
    await run(T0 + 30 * DAY)
    expect(since[A.id]).toBe(T0 + 29 * DAY)
    expect(told).toEqual([{ names: ['acme.atlassian.net'], first: false }])
  })

  it('while every connector is turned off nothing is written, so the mark waits for the first one that is not', async () => {
    const { file, run, scheduler, since, world } = await started({ connectors: [connector(FIRST, 'disabled')], marks })
    await run(T0)
    expect(file.state).toBeUndefined()
    expect(scheduler.failureReason('jira')).toBe(`its connector is disabled: ${CONNECT}`)
    world.connectors = [connector(FIRST)]
    await run(T0 + 5 * DAY)
    expect(since[A.id]).toBe(T0 - 3 * HOUR)
  })

  it('while none is connected nobody knows which one it was: each goes on from the mark', async () => {
    const { run, since, world } = await started({ ...TWO_CONNECTORS, connectors: [connector(FIRST, 'needs-auth'), connector(SECOND, 'needs-auth')], marks })
    await run(T0)
    world.connectors = [connector(FIRST), connector(SECOND)]
    await run(T0 + 2 * DAY)
    expect(since).toEqual({ [A.id]: T0 - 3 * HOUR, [B.id]: T0 - 3 * HOUR })
  })

  it('a connector that named its sites only later still goes on from there', async () => {
    const { run, since, world } = await started({ ...TWO_CONNECTORS, marks, instead: { [`list ${FIRST}`]: refuse } })
    await run(T0)
    world.instead = {}
    await run(T0 + 2 * DAY)
    expect(since[A.id]).toBe(T0 - 3 * HOUR)
  })
})

describe('the switch of a site', () => {
  it('off, it gets no call; on again, it starts with the last day', async () => {
    const { all, calls, run, since, sites, world } = await started({ ...TWO_SITES })
    sites.setOn(A.id, false)
    world.changes = { [A.id]: [change(A, 'ST-1#created', T0 + DAY), change(A, 'ST-2#created', T0 + 5 * DAY - HOUR)] }
    for (const day of [1, 2, 3, 4, 5]) {
      await run(T0 + day * DAY)
      expect(calls).toEqual([B.id])
    }
    sites.setOn(A.id, true)
    await run(T0 + 5 * DAY)
    expect(since[A.id]).toBe(T0 + 4 * DAY)
    expect(textsOf(all())).toEqual(['ST-2#created of acme.atlassian.net'])
  })

  it('every site off: no call at all, and the check does not fail', async () => {
    const { calls, run, scheduler, sites } = await started({ ...TWO_SITES })
    sites.setOn(A.id, false)
    sites.setOn(B.id, false)
    await run(T0 + HOUR)
    expect(calls).toEqual([])
    expect(scheduler.failures('jira')).toBe(0)
  })

  it('turned off while it is read, its answer makes no item and its mark stays', async () => {
    const made = rig({ ...TWO_SITES, changes: BOTH })
    made.world.instead = { [A.id]: () => (made.sites.setOn(A.id, false), Promise.resolve(answer({ items: BOTH[A.id] }))) }
    await made.ended()
    expect(textsOf(made.all())).toEqual(['OPS-7#created of birch.atlassian.net'])
    expect(made.file.state?.sites[A.id]).toEqual({ url: A.url, on: false, told: true, succeededAt: T0 - DAY })
  })

  it('outlives a restart, and a time the sign-in did not reach the site', async () => {
    const { run, sites, sitesOf, world } = await started({ ...TWO_SITES })
    sites.setOn(B.id, false)
    expect(sitesOf().isOn(B.id)).toBe(false)
    world.gives = { [FIRST]: [A] }
    await run(T0 + HOUR)
    expect(sites.view().sites).toMatchObject([{ id: A.id, on: true }, { id: B.id, on: false, reason: NOT_GIVEN }])
    world.gives = { [FIRST]: [A, B] }
    await run(T0 + 2 * HOUR)
    expect(sites.view().sites).toMatchObject([{ id: A.id, on: true }, { id: B.id, on: false, reason: null }])
  })

  it('that the disk refuses stays as it was', () => {
    const sites = new JiraSites({ read: () => ({ connectors: { [FIRST]: { sites: [A.id] } }, sites: { [A.id]: { url: A.url, on: true, told: true, succeededAt: T0 } } }), write: () => { throw new Error('ENOSPC') } }, () => T0)
    expect(() => sites.setOn(A.id, false)).toThrow('ENOSPC')
    expect(sites.isOn(A.id)).toBe(true)
  })
})

describe('the marks of the sites when the Assistant moves here (worfy-assistant-home 05)', () => {
  const site = (over: object = {}) => ({ url: A.url, on: true, told: true, succeededAt: T0, ...over })
  it.each([
    ['later there: that one', { succeededAt: T0 + HOUR }, T0 + HOUR],
    ['earlier there: the one here', { succeededAt: T0 - HOUR }, T0],
    // Turned off there an hour ago, it was read until then: not read once more here.
    ['off there and later: that one too', { on: false, succeededAt: T0 + HOUR }, T0 + HOUR],
    ['off there and earlier: the one here', { on: false, succeededAt: T0 - HOUR }, T0],
  ])('%s', (_what, there, mark) => {
    let state: JiraSitesState = { connectors: {}, sites: { [A.id]: site() } }
    new JiraSites({ read: () => structuredClone(state), write: (next) => void (state = next) }, () => T0).goOn({ sites: { [A.id]: site(there), [B.id]: { ...site(there), url: B.url } } })
    expect(state.sites[A.id]).toEqual(site({ succeededAt: mark }))
    // One not known here has none of its own to keep.
    expect(state.sites[B.id]).toMatchObject({ succeededAt: there.succeededAt })
  })
})

describe('what the Assistant says of a new site', () => {
  it('nothing of the only one; of a later one once, and it is checked at once', async () => {
    const { calls, run, told, world } = await started()
    expect(told).toEqual([])
    world.gives = { [FIRST]: [A, B] }
    await run(T0 + HOUR)
    expect(calls).toEqual([A.id, B.id])
    await run(T0 + 2 * HOUR)
    expect(told).toEqual([{ names: ['birch.atlassian.net'], first: false }])
  })

  it('of several at the start: all of them, once', async () => {
    const { run, told } = await started({ ...TWO_SITES })
    await run(T0 + HOUR)
    expect(told).toEqual([{ names: ['acme.atlassian.net', 'birch.atlassian.net'], first: true }])
  })

  it('again when it could not be said', async () => {
    let refuses = true
    const said: string[] = []
    const { run, scheduler } = await started({ ...TWO_SITES, over: { tellSites: (names) => {
      if (refuses) throw new Error('ENOSPC')
      said.push(...names)
    } } })
    refuses = false
    await run(T0 + HOUR)
    expect(said).toEqual(['acme.atlassian.net', 'birch.atlassian.net'])
    expect(scheduler.failures('jira')).toBe(0)
  })
})
