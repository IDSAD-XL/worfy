// Which messages the checks of Slack and Jira turn into items over many runs (worfy-polish ticket 533): none lost between
// two runs, none shown twice. The scheduler of checks, the run, both recipes and the attention core are the app's own; the
// source is a stand-in that answers by the message of the check alone — the window it names, the 30 oldest — with a clock
// of its own. No model is called and nothing reaches the network.
import { describe, expect, it, vi } from 'vitest'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import type { AttentionFile, AttentionStore } from '../../src/main/assistant/core/store'
import { CheckScheduler, memoryCheckMarks } from '../../src/main/assistant/schedule/scheduler'
import { sourceCheckRun, type ConnectorRecipe, type SourceCheckDeps } from '../../src/main/assistant/sources/connector-check'
import { JIRA_RECIPE } from '../../src/main/assistant/sources/jira'
import { slackRecipe } from '../../src/main/assistant/sources/slack'
import type { Connector } from '../../src/main/vendors/claude/connector-check'
import type { AttentionItem } from '../../src/shared/assistant/attention'
import { SOURCE_ITEMS_MAX, type SourceItem } from '../../src/shared/assistant/source-items'

const MIN = 60_000
const HOUR = 60 * MIN
const T0 = Date.parse('2026-12-28T10:00:00Z')
const PROJECTS = [
  { id: 'p-worfy', name: 'worfy' },
  { id: 'p-other', name: 'Other' },
]
const iso = (at: number): string => new Date(at).toISOString()

const jira = (id: string, at: number, over: Partial<SourceItem> = {}): SourceItem => ({ source: 'jira', id, author: 'Dana', at: iso(at), url: `https://example.atlassian.net/browse/${id.split('#')[0]}`, text: `text of ${id}`, concernsUser: true, urgent: false, project: null, ticket: id.split('#')[0] ?? null, ...over })
const slack = (at: number, over: Partial<SourceItem> = {}): SourceItem => {
  const digits = `${at}000`
  return { source: 'slack', id: `D1/${at / 1000}`, author: 'Dana', at: iso(at), url: `https://example.slack.com/archives/D1/p${digits}`, text: `text of ${at}`, concernsUser: true, urgent: false, project: null, ticket: null, ...over }
}

const connector = (recipe: ConnectorRecipe, name: string, status = 'connected'): Connector => ({ name, status, url: 'https://mcp.example.com/', tools: recipe.readTools.map((tool) => ({ name: tool, readOnly: true, destructive: false })) })
const NAMES = { slack: 'claude.ai Slack', jira: 'claude.ai Atlassian' }

/** The files of the core in memory; while `refuses` says so, the disk takes no write of the scope. */
function disk() {
  const files = new Map<string | null, AttentionFile>()
  const store: AttentionStore & { refuses: (scope: string | null) => boolean } = {
    refuses: () => false,
    read: (scope) => structuredClone(files.get(scope)),
    write: (scope, file) => {
      if (store.refuses(scope)) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
      files.set(scope, structuredClone(file))
    },
  }
  return store
}

/** The check of `recipe` on the scheduler and the core of the app; `answer` gives the entries for the message of a check. */
function rig(recipe: ConnectorRecipe, answer: (text: string) => SourceItem[], over: Partial<SourceCheckDeps> = {}) {
  const clock = { now: T0 }
  const store = disk()
  const coreOf = (): AttentionCore => new AttentionCore({ now: () => clock.now, store, settings: () => ({ timeZone: 'UTC' }), projects: () => PROJECTS.map((each) => each.id), log: () => undefined })
  const core = coreOf()
  const kind = recipe.kind
  const marks = memoryCheckMarks({ [kind]: { startedAt: T0 - HOUR, succeededAt: T0 - HOUR } })
  const checks = new CheckScheduler({ now: () => clock.now, settings: () => ({ assistantSchedule: { checks: { [kind]: { enabled: true, sleepOutsideWorkHours: false, intervalMinutes: 1440 } } } }), marks, random: () => 0.5, setTimer: () => undefined, clearTimer: () => undefined })
  const log: string[] = []
  checks.register(
    kind,
    sourceCheckRun(recipe, {
      listConnectors: () => Promise.resolve([connector(recipe, NAMES[kind])]),
      ask: (_spec, text) => Promise.resolve({ kind: 'answer', structured: { items: answer(text) }, usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, costUsd: 0.01, model: 'haiku', toolTokens: 1 }),
      core,
      ledger: { noteCall: () => undefined },
      projects: () => PROJECTS,
      log: (line) => void log.push(line),
      ...over,
    }),
  )
  checks.start()
  const run = async (at: number): Promise<void> => {
    clock.now = at
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(checks.runNow(kind)).toBe(true)
    // The run awaits only settled promises: a turn of the event loop ends it.
    await new Promise((done) => setImmediate(done))
    warn.mockRestore()
    expect(checks.running(kind)).toBe(false)
  }
  const all = (from: AttentionCore = core): AttentionItem[] => [null, ...PROJECTS.map((each) => each.id)].flatMap((scope) => [...from.items(scope)])
  return { clock, core, coreOf, store, marks, run, checks, log, all }
}

/** When and by which clock the source is searched: `after` the start of the check, its clock `ahead` of this computer's. */
interface Search {
  after?: number
  ahead?: number
}

/**
 * The window the message of a check names. Jira takes two bounds: the JQL's `-Nm`, counted back from the moment of the search
 * by Jira's clock, and the time the call is told to leave older changes out by.
 */
function windowOf(text: string, { after = 30_000, ahead = 0 }: Search = {}): { from: number; to: number } {
  const [, slackFrom, slackTo] = /written since (\S+) and up to (\S+)\.\n/u.exec(text) ?? []
  if (slackFrom !== undefined && slackTo !== undefined) return { from: Date.parse(slackFrom), to: Date.parse(slackTo) }
  const [, jiraFrom] = /made at or after (\S+):/u.exec(text) ?? []
  const [, now] = /\(it is (\S+) now\)/u.exec(text) ?? []
  const [minutes, ...others] = [...text.matchAll(/updated >= -(\d+)m/gu)].map((match) => Number(match[1]))
  // Both searches go back equally far.
  expect(others).toEqual([minutes])
  const searchedAt = Date.parse(now ?? '') + ahead + after
  const from = Math.max(Date.parse(jiraFrom ?? ''), searchedAt - (minutes ?? 0) * MIN)
  expect(from).not.toBeNaN()
  return { from, to: searchedAt }
}

/** The source as the message asks for it: what is in the window, the 30 oldest. */
const inWindow = (messages: readonly SourceItem[], text: string, search?: Search): SourceItem[] => {
  const { from, to } = windowOf(text, search)
  return messages
    .filter((each) => Date.parse(each.at) >= from && Date.parse(each.at) <= to)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(0, SOURCE_ITEMS_MAX)
}

const idsOf = (items: readonly AttentionItem[]): string[] => items.map((item) => item.message?.id ?? '').sort()

describe('an answer at its cap', () => {
  it('40 Jira changes within four minutes do not stop the check: each becomes an item, and so does a later one', async () => {
    const changes = [...Array.from({ length: 40 }, (_, n) => jira(`APP-${n}#change-${n}`, T0 - 30 * MIN + n * 5_000)), jira('APP-99#comment-1', T0 + 90 * MIN)]
    const { all, run, checks } = rig(JIRA_RECIPE, (text) => inWindow(changes, text))
    for (let hour = 0; hour < 4; hour++) await run(T0 + hour * HOUR + 1)
    expect(checks.failures('jira')).toBe(0)
    expect(idsOf(all())).toEqual(changes.map((each) => each.id).sort())
  })

  it.each([
    { after: 5_000, ahead: 0 },
    { after: 60_000, ahead: 0 },
    { after: 5_000, ahead: 2 * MIN },
    { after: 60_000, ahead: 2 * MIN },
  ])('40 Jira changes within 10 seconds all arrive, searched $after ms after the start of the check, this clock $ahead ms behind', async (search) => {
    const changes = Array.from({ length: 40 }, (_, n) => jira(`APP-${n}#change-${n}`, T0 - 30 * MIN + n * 250))
    const { all, run } = rig(JIRA_RECIPE, (text) => inWindow(changes, text, search))
    // 7 seconds past the minute: rounding the JQL up to whole minutes leaves too little to save a change by chance.
    for (let hour = 0; hour < 3; hour++) await run(T0 + hour * HOUR + 7_000)
    expect(idsOf(all())).toEqual(changes.map((each) => each.id).sort())
  })

  it.each([
    { title: 'to the millisecond', told: (at: number) => iso(at) },
    { title: 'to the second', told: (at: number) => `${iso(at).slice(0, 19)}Z` },
  ])('more than 30 changes of one moment do not stop the check for good, and the log says some may be left out; time told $title', async ({ told }) => {
    const moment = T0 - 30 * MIN + 500
    const crowd = Array.from({ length: 35 }, (_, n) => jira(`APP-${n}#change-${n}`, moment))
    const later = jira('APP-99#comment-1', T0 + 30 * MIN)
    const { all, run, log } = rig(JIRA_RECIPE, (text) => inWindow([...crowd, later], text).map((each) => ({ ...each, at: told(Date.parse(each.at)) })))
    for (let hour = 0; hour < 5; hour++) await run(T0 + hour * HOUR + 1)
    expect(all()).toHaveLength(31)
    expect(idsOf(all())).toContain('APP-99#comment-1')
    expect(log.join('\n')).toMatch(/of one moment, 2026-12-28T09:30:00.*may be left out/u)
  })
})

/** A generator of numbers in [0, 1) from a seed (mulberry32): the same rows at every run. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe.each([
  { kind: 'jira' as const, recipe: JIRA_RECIPE, step: HOUR },
  { kind: 'slack' as const, recipe: slackRecipe, step: 10 * MIN },
])('random rows of $kind messages', ({ kind, recipe, step }) => {
  it.each(Array.from({ length: 25 }, (_, n) => n + 1))('seed %i: each message is one item, read once', async (seed) => {
    const random = seeded(seed)
    const between = (low: number, high: number): number => low + Math.floor(random() * (high - low + 1))
    // Up to 5 minutes, less the time a fresh message may stay out of the search: the overlap covers both together.
    const ahead = between(-4 * MIN, 4 * MIN)
    const delay = between(0, MIN - 1)
    const search = { after: between(5_000, 60_000), ahead: -ahead }
    const messages: SourceItem[] = []
    const make = (at: number): void => {
      if (kind === 'jira') messages.push(jira(`APP-${messages.length}#change-${messages.length}`, at))
      else messages.push(slack(at, { id: `D1/${messages.length}` }))
    }
    for (let at = T0; at < T0 + 6 * step; at += between(1, step / 4)) {
      // Now and then a burst: up to 80 within four minutes, a few of them of one time.
      // Not in every row: with a backlog a check starts from its newest entry, without one from the clock.
      const burst = random() < [0, 0.05, 0.2][seed % 3]! ? between(20, 80) : 1
      for (let n = 0; n < burst; n++) make(burst === 1 ? at : at + Math.floor(n / between(1, 3)) * between(1, 4 * MIN / 80))
    }
    let sourceNow = T0
    /** One time as a call may write it: another offset, or without the fraction of a round second. */
    const told = (at: number): string => {
      const form = between(0, 2)
      if (form === 0) return iso(at)
      if (form === 1) return iso(at + 2 * HOUR).replace('Z', '+02:00')
      return at % 1000 === 0 ? `${iso(at).slice(0, 19)}Z` : iso(at)
    }
    const { all, run, checks } = rig(recipe, (text) =>
      inWindow(messages.filter((each) => Date.parse(each.at) + delay <= sourceNow), text, search).map((each) => ({ ...each, at: told(Date.parse(each.at)), project: [null, 'worfy', 'Other'][between(0, 2)] ?? null })),
    )
    for (let n = 1; n <= 60; n++) {
      sourceNow = T0 + n * step + between(0, step / 10)
      await run(sourceNow + ahead)
    }
    expect(checks.failures(kind)).toBe(0)
    expect(idsOf(all())).toEqual(messages.map((each) => each.id).sort())
    expect(all().every((item) => item.events === 1)).toBe(true)
  })
})

describe('a message read again', () => {
  it.each([
    { title: 'its time in another offset', times: ['2026-12-28T11:58:00+02:00', '2026-12-28T09:58:00Z'], projects: [null, null] },
    { title: 'its time without the fraction', times: ['2026-12-28T09:58:00.789Z', '2026-12-28T09:58:00Z'], projects: [null, null] },
    { title: 'no Project named this time', times: [iso(T0 - 2 * MIN), iso(T0 - 2 * MIN)], projects: ['worfy', null] },
    { title: 'a Project named only this time', times: [iso(T0 - 2 * MIN), iso(T0 - 2 * MIN)], projects: [null, 'worfy'] },
    { title: 'another Project named', times: [iso(T0 - 2 * MIN), iso(T0 - 2 * MIN)], projects: ['worfy', 'Other'] },
  ])('stays dismissed: $title', async ({ times, projects }) => {
    let read = -1
    const { all, core, run } = rig(JIRA_RECIPE, () => {
      read += 1
      return [jira('APP-1#comment-7', T0 - 2 * MIN, { at: times[read] ?? '', project: projects[read] ?? null })]
    })
    await run(T0)
    const [first] = all()
    core.mark(first!.projectId, first!.id, 'dismissed')
    await run(T0 + HOUR)
    expect(all().map(({ state, events }) => ({ state, events }))).toEqual([{ state: 'dismissed', events: 1 }])
    expect(all()[0]?.revision).toBe(new Date(times[0] ?? '').toISOString())
  })

  it('stays dismissed when a build before this one recorded it with the time as the call wrote it', async () => {
    const at = '2026-12-28T11:58:00+02:00'
    const { all, core, run } = rig(JIRA_RECIPE, () => [jira('APP-1#comment-7', T0 - 2 * MIN)])
    const id = 'jira:APP-1#comment-7'
    // As sourceEventOf gave it before worfy-polish 533: the raw time as the revision.
    core.ingest({ source: 'jira', id, revision: at, projectId: 'p-other', subject: { kind: 'message', id, label: 'Dana' }, kind: 'message', text: 'x', at: Date.parse(at), message: { ...jira('APP-1#comment-7', T0 - 2 * MIN), at } })
    core.mark('p-other', core.items('p-other')[0]!.id, 'dismissed')
    await run(T0)
    expect(all().map((item) => item.state)).toEqual(['dismissed'])
  })

  it('changed since, it stays with the Project it is in, whatever Project the call names now', async () => {
    let read = 0
    const { core, all, run } = rig(JIRA_RECIPE, () => [jira('APP-1#comment-7', read === 0 ? T0 - 2 * MIN : T0 + 30 * MIN, { project: read++ === 0 ? 'worfy' : null })])
    await run(T0)
    core.mark('p-worfy', core.items('p-worfy')[0]!.id, 'dismissed')
    await run(T0 + HOUR)
    expect(all().map(({ projectId, state, events }) => ({ projectId, state, events }))).toEqual([{ projectId: 'p-worfy', state: 'dismissed', events: 2 }])
  })

  it('a Slack message stays dismissed whatever time the call reads for it: its id holds the time', async () => {
    let read = 0
    const { core, all, run } = rig(slackRecipe, () => [slack(T0 - 2 * MIN, { at: iso(T0 - 2 * MIN - HOUR * read++) })])
    await run(T0)
    core.mark(null, all()[0]!.id, 'dismissed')
    await run(T0 + HOUR)
    expect(all().map(({ state, events }) => ({ state, events }))).toEqual([{ state: 'dismissed', events: 1 }])
  })

  it('the same id on another Jira site does not follow the first into its Project', async () => {
    let answer = [jira('OPS-7#created', T0 - 20 * MIN, { project: 'worfy' })]
    const { core, run } = rig(JIRA_RECIPE, () => answer)
    await run(T0)
    answer = [jira('OPS-7#created', T0 + 20 * MIN, { url: 'https://second.atlassian.net/browse/OPS-7' })]
    await run(T0 + HOUR)
    expect([core.items('p-worfy').length, core.items(null).length]).toEqual([1, 1])
  })

  it('the same id on two Jira sites is two messages', async () => {
    const { all, core, run } = rig(JIRA_RECIPE, (text) => (windowOf(text).from < T0 - 30 * MIN ? [jira('OPS-7#created', T0 - 20 * MIN)] : [jira('OPS-7#created', T0 + 20 * MIN, { url: 'https://second.atlassian.net/browse/OPS-7', text: 'the other site' })]))
    await run(T0)
    core.mark(null, all()[0]!.id, 'dismissed')
    await run(T0 + HOUR)
    expect(all().map(({ state, text }) => ({ state, text }))).toEqual([
      { state: 'dismissed', text: 'text of OPS-7#created' },
      { state: 'new', text: 'the other site' },
    ])
  })

  it('an unreadable file of one Project does not keep a message from its own', async () => {
    const { core, store, run, checks } = rig(slackRecipe, () => [slack(T0 - MIN, { project: 'worfy' })])
    const read = store.read
    store.read = (scope) => {
      if (scope === 'p-other') throw new Error('EACCES: permission denied')
      return read(scope)
    }
    await run(T0)
    expect(checks.failures('slack')).toBe(0)
    expect(core.items('p-worfy')).toHaveLength(1)
  })
})

describe('the clock of this computer', () => {
  it('3 minutes ahead of Slack: a message written right after a check is not lost', async () => {
    let slackNow = T0
    const message = slack(T0 + MIN)
    const { all, run } = rig(slackRecipe, (text) => inWindow([message].filter((each) => Date.parse(each.at) <= slackNow), text))
    for (slackNow = T0; slackNow <= T0 + HOUR; slackNow += 10 * MIN) await run(slackNow + 3 * MIN)
    expect(idsOf(all())).toEqual([message.id])
  })

  it('set back by two hours: the last success is in its future, and what came meanwhile is read all the same', async () => {
    let slackNow = T0
    const message = slack(T0 + 12 * MIN)
    const { all, run, marks } = rig(slackRecipe, (text) => inWindow([message].filter((each) => Date.parse(each.at) <= slackNow), text))
    await run(T0 + 2 * HOUR)
    expect(all()).toEqual([])
    slackNow = T0 + 30 * MIN
    await run(slackNow)
    expect(idsOf(all())).toEqual([message.id])
    expect(marks.read().slack?.succeededAt).toBe(slackNow)
  })
})

describe('a disk that refuses a write', () => {
  const message = slack(T0 - MIN)

  it('fails the check, and the message is on the disk once a later check gives it again', async () => {
    const { coreOf, store, run, checks, all, marks } = rig(slackRecipe, () => [message])
    all()
    store.refuses = () => true
    await run(T0)
    expect(checks.failureReason('slack')).toBe('recording the items failed (ENOSPC)')
    expect(marks.read().slack?.succeededAt).toBe(T0 - HOUR)
    store.refuses = () => false
    await run(T0 + 10 * MIN)
    expect(checks.failures('slack')).toBe(0)
    expect(idsOf(all(coreOf()))).toEqual([message.id])
  })

  it('`since` does not pass a message that is not on the disk, also when the next answer lacks it', async () => {
    let answer = [message]
    const { coreOf, store, run, checks, all, marks } = rig(slackRecipe, () => answer)
    all()
    store.refuses = (scope) => scope === null
    await run(T0)
    answer = []
    await run(T0 + 10 * MIN)
    expect(checks.failures('slack')).toBe(2)
    expect(marks.read().slack?.succeededAt).toBe(T0 - HOUR)
    store.refuses = () => false
    await run(T0 + 20 * MIN)
    expect(checks.failures('slack')).toBe(0)
    expect(idsOf(all(coreOf()))).toEqual([message.id])
  })

  it('costs only its own messages: the others of the same answer are recorded', async () => {
    const { store, run, all, coreOf } = rig(slackRecipe, () => [slack(T0 - 3 * MIN, { project: 'worfy' }), slack(T0 - 2 * MIN), slack(T0 - MIN, { project: 'Other' })])
    all()
    store.refuses = (scope) => scope === 'p-worfy'
    await run(T0)
    expect(all(coreOf())).toHaveLength(2)
  })

  it('a refused write of another source in another scope does not hold the check', async () => {
    const { core, store, run, checks, all } = rig(slackRecipe, () => [message])
    all()
    store.refuses = (scope) => scope === 'p-other'
    expect(() => core.ingest({ source: 'health', id: 'h', revision: 'r1', projectId: 'p-other', subject: { kind: 'check', id: 'h', label: 'h' }, kind: 'check-failed', text: 'h' })).toThrow('ENOSPC')
    await run(T0)
    expect(checks.failures('slack')).toBe(0)
  })
})

describe('two connectors of one source', () => {
  const two = (first: string, second: string): Partial<SourceCheckDeps> => ({ listConnectors: () => Promise.resolve([connector(JIRA_RECIPE, 'claude.ai Atlassian', first), connector(JIRA_RECIPE, 'claude.ai Jira client B', second)]) })

  it.each([
    { first: 'needs-auth', second: 'connected', reason: 'its connector claude.ai Atlassian is needs-auth: connect it in claude.ai → Settings → Connectors, or remove it there' },
    { first: 'connected', second: 'needs-auth', reason: 'its connector claude.ai Jira client B is needs-auth: connect it in claude.ai → Settings → Connectors, or remove it there' },
    { first: 'connected', second: 'failed', reason: 'its connector claude.ai Jira client B is failed: connect it in claude.ai → Settings → Connectors, or remove it there' },
    { first: 'needs-auth', second: 'needs-auth', reason: 'its connector claude.ai Atlassian is needs-auth: connect it in claude.ai → Settings → Connectors' },
  ])('$first and $second: the check fails with the name of the one that is not connected', async ({ first, second, reason }) => {
    const { run, checks, marks } = rig(JIRA_RECIPE, () => [], two(first, second))
    await run(T0)
    expect(checks.failureReason('jira')).toBe(reason)
    expect(marks.read().jira?.succeededAt).toBe(T0 - HOUR)
  })

  it('one the person turned off is not the one named, though it is the first', async () => {
    const { run, checks } = rig(JIRA_RECIPE, () => [], two('disabled', 'needs-auth'))
    await run(T0)
    expect(checks.failureReason('jira')).toMatch(/^its connector claude\.ai Jira client B is needs-auth:/u)
  })

  it('one the person turned off is not missed', async () => {
    const { run, checks } = rig(JIRA_RECIPE, () => [], two('connected', 'disabled'))
    await run(T0)
    expect(checks.failures('jira')).toBe(0)
  })
})

describe('a message snoozed «until something changes»', () => {
  const reply = (at: number, thread: number, over: Partial<SourceItem> = {}): SourceItem => slack(at, { url: `https://example.slack.com/archives/D1/p${at}000?thread_ts=${thread / 1000}.000000&cid=D1`, ...over })
  const root = T0 - 10 * MIN
  it.each([
    { title: 'the first message of a Slack thread, by a reply', recipe: slackRecipe, first: slack(root), next: reply(T0 + 10 * MIN, root), changes: true },
    { title: 'a Slack reply, by the next one of its thread', recipe: slackRecipe, first: reply(T0 - 5 * MIN, root), next: reply(T0 + 10 * MIN, root, { project: 'worfy' }), changes: true },
    { title: 'a Jira change, by the next one of its issue', recipe: JIRA_RECIPE, first: jira('APP-1#created', root), next: jira('APP-1#comment-7', T0 + 10 * MIN, { project: 'worfy' }), changes: true },
    { title: 'not by another Slack thread', recipe: slackRecipe, first: slack(root), next: reply(T0 + 10 * MIN, T0 - 40 * MIN), changes: false },
    { title: 'not by another Jira issue', recipe: JIRA_RECIPE, first: jira('APP-1#created', root), next: jira('APP-11#created', T0 + 10 * MIN), changes: false },
    { title: 'not by the same key on another Jira site', recipe: JIRA_RECIPE, first: jira('APP-1#created', root), next: jira('APP-1#comment-7', T0 + 10 * MIN, { url: 'https://second.atlassian.net/browse/APP-1' }), changes: false },
  ])('its revision, which ends the snooze, changes: $title', async ({ recipe, first, next, changes }) => {
    let answer = [first]
    const { core, all, run } = rig(recipe, () => answer)
    await run(T0)
    const [item] = all()
    const { revision } = item!
    core.mark(null, item!.id, 'snoozed')
    answer = [next]
    await run(T0 + HOUR)
    const now = core.items(null).find((each) => each.id === item!.id)
    expect(now?.state).toBe('snoozed')
    expect(now?.revision !== revision).toBe(changes)
    expect(all()).toHaveLength(2)
  })

  /** A snoozed change in p-worfy and the next one of its issue, which names no Project; the disk under the core. */
  const other = async () => {
    let answer = [jira('APP-1#created', root, { project: 'worfy' })]
    const made = rig(JIRA_RECIPE, () => answer)
    await made.run(T0)
    const [item] = made.all()
    made.core.mark('p-worfy', item!.id, 'snoozed')
    answer = [jira('APP-1#comment-7', T0 + 10 * MIN)]
    return { ...made, answer, revision: item!.revision }
  }

  it('in another Project, the change of its revision is on the disk too', async () => {
    const { run, coreOf, revision } = await other()
    await run(T0 + HOUR)
    expect(coreOf().items('p-worfy')[0]?.revision).not.toBe(revision)
  })

  it.each(['p-worfy', null])('a refused write of %s and a restart leave the message to the next check, which ends the snooze', async (scope) => {
    const { run, coreOf, store, core, answer, revision } = await other()
    const comment = answer[0]!
    store.refuses = (each) => each === scope
    await run(T0 + HOUR)
    // Another message of the same check writes the Machine's file.
    try {
      core.ingest({ source: 'slack', id: 'slack:x', revision: iso(T0), projectId: null, subject: { kind: 'message', id: 'slack:x', label: 'x' }, kind: 'message', text: 'x', message: slack(T0) })
    } catch {
      // The Machine's own file is the refused one.
    }
    store.refuses = () => false
    const later = coreOf()
    const id = `jira:${comment.id}`
    expect(later.ingest({ source: 'jira', id, revision: comment.at, projectId: null, subject: { kind: 'message', id, label: 'Dana' }, kind: 'message', text: comment.text, message: comment })).not.toBeNull()
    expect(coreOf().items('p-worfy')[0]?.revision).not.toBe(revision)
  })
})
