// The attention core of the Assistant (worfy-assistant ticket 03; spec, test decisions, seam A): events, a clock
// that is not the machine's, and the settings in; items out. The items are kept in the Project's data folder, so a
// restart is a new core over the same folder.
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { AttentionEvent } from '../../src/shared/assistant/attention'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import { attentionFileStore, attentionPaths, ATTENTION_FILE } from '../../src/main/assistant/core/store'
import { removeTree } from '../../src/main/storage/remove'

const temp = mkdtempSync(join(tmpdir(), 'worfy-attention-'))
afterAll(() => removeTree(temp))

const PROJECT = 'p-alpha'
const MIN = 60_000
const HOUR = 60 * MIN

/** A clock the test moves by hand. */
function clock(start: string): { now: () => number; set: (iso: string) => void; add: (ms: number) => void } {
  let at = Date.parse(start)
  return { now: () => at, set: (iso) => (at = Date.parse(iso)), add: (ms) => (at += ms) }
}

let folders = 0
/** A data root of its own: a Project's data folder under it, as the app's store keeps them. */
function dataRoot(): { root: string; projectDir: (id: string) => string } {
  const root = join(temp, `root-${folders++}`)
  return { root, projectDir: (id) => join(root, 'projects', id) }
}

/** A core over `root`, in Berlin time (DST ends on 2026-10-25 at 03:00 local). */
function coreOver(root: ReturnType<typeof dataRoot>, now: () => number, timeZone = 'Europe/Berlin'): AttentionCore {
  return new AttentionCore({ now, store: attentionFileStore(attentionPaths(root.projectDir, root.root)), settings: () => ({ timeZone }), projects: () => [PROJECT] })
}

/** A blocked Ticket with `Waits: owner` (rule (f) of the events measurement). */
const waits = (num: number, revision: string, at?: number): AttentionEvent => ({
  source: 'ticket-waits',
  id: `worfy-x/${num}`,
  revision,
  projectId: PROJECT,
  subject: { kind: 'ticket', id: `worfy-x/${num}`, label: `worfy-x ${num}` },
  kind: 'waits',
  text: 'acceptance by the owner',
  ...(at === undefined ? {} : { at }),
})

/** A Session's turn that ended with an API error (rule (e)). */
const apiError = (session: string, n: number): AttentionEvent => ({
  source: 'session',
  id: `${session}:error`,
  revision: String(n),
  projectId: PROJECT,
  subject: { kind: 'session', id: session, label: session },
  kind: 'error',
  text: 'rate_limit',
})

describe('dedup and gluing', () => {
  it('two events with one source, id and revision give one item; a new revision of the subject the same day is glued into it', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    expect(core.ingest(waits(1, 'r1'))).not.toBeNull()
    expect(core.ingest(waits(1, 'r1'))).toBeNull()
    time.add(HOUR)
    core.ingest({ ...waits(1, 'r2'), kind: 'blocked', source: 'workflow' })
    expect(core.items(PROJECT)).toEqual([
      expect.objectContaining({ source: 'workflow', projectId: PROJECT, subject: expect.objectContaining({ kind: 'ticket', id: 'worfy-x/1' }), kind: 'blocked', revision: 'r2', state: 'new', duty: null, events: 2, startedAt: Date.parse('2026-11-13T09:00:00Z'), updatedAt: Date.parse('2026-11-13T10:00:00Z') }),
    ])
  })

  it('the 1 188 rate_limit refusals of one Session on 2026-11-13 are one item; another Session is another', () => {
    const time = clock('2026-11-13T01:04:00Z')
    const core = coreOver(dataRoot(), time.now)
    for (let n = 0; n < 1188; n++) {
      core.ingest(apiError('s-orchestrator', n))
      time.add(3_000)
    }
    core.ingest(apiError('s-other', 0))
    expect(core.items(PROJECT).map((item) => [item.subject.id, item.events])).toEqual([
      ['s-orchestrator', 1188],
      ['s-other', 1],
    ])
  })

  it('a seen item asks again when its subject has news; a dismissed one stays dismissed', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    const seen = core.ingest(waits(1, 'r1'))!
    const dismissed = core.ingest(waits(2, 'r1'))!
    core.mark(PROJECT, seen.id, 'seen')
    core.mark(PROJECT, dismissed.id, 'dismissed')
    core.ingest(waits(1, 'r2'))
    core.ingest(waits(2, 'r2'))
    expect(core.items(PROJECT).map((item) => item.state)).toEqual(['new', 'dismissed'])
  })

  it('a snoozed item stays snoozed when its subject has news the same day', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    const snoozed = core.ingest(waits(1, 'r1'))!
    core.mark(PROJECT, snoozed.id, 'snoozed')
    time.add(HOUR)
    core.ingest(waits(1, 'r2'))
    expect(core.items(PROJECT).map((item) => [item.id, item.revision, item.events, item.state])).toEqual([[snoozed.id, 'r2', 2, 'snoozed']])
  })

  it('an open item of yesterday stays open when its subject has news today; the news is an item of its own', () => {
    const time = clock('2026-11-12T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    const yesterday = core.ingest(waits(1, 'r1'))!
    time.set('2026-11-13T09:00:00Z')
    const today = core.ingest(waits(1, 'r2'))!
    expect(today.id).not.toBe(yesterday.id)
    expect(core.items(PROJECT).map((item) => [item.id, item.revision, item.state])).toEqual([
      [yesterday.id, 'r1', 'new'],
      [today.id, 'r2', 'new'],
    ])
  })

  it('resolve closes the open items of the subject; a later event opens it again', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    core.ingest(waits(1, 'r1'))
    core.resolve(PROJECT, waits(1, '').subject)
    expect(core.items(PROJECT)[0]!.state).toBe('closed')
    core.ingest(waits(1, 'r2'))
    expect(core.items(PROJECT)[0]!.state).toBe('new')
  })
})

describe('the day of the gluing on a clock that is not the machine’s', () => {
  it('midnight: 23:50 and 00:10 local time are two days, two items', () => {
    const time = clock('2026-11-13T22:50:00Z') // 23:50 in Berlin (UTC+1)
    const core = coreOver(dataRoot(), time.now)
    core.ingest(waits(1, 'r1'))
    time.add(20 * MIN)
    core.ingest(waits(1, 'r2'))
    expect(core.items(PROJECT).map((item) => [item.revision, item.events])).toEqual([
      ['r1', 1],
      ['r2', 1],
    ])
  })

  it('the change of daylight saving time: the 25 hours of 2026-10-25 in Berlin are one day', () => {
    const time = clock('2026-10-24T22:30:00Z') // 00:30 on 10-25, still UTC+2
    const core = coreOver(dataRoot(), time.now)
    core.ingest(waits(1, 'r1'))
    time.set('2026-10-25T22:30:00Z') // 23:30 on 10-25, UTC+1 since 03:00: 24 h later, the same day
    core.ingest(waits(1, 'r2'))
    time.set('2026-10-25T23:30:00Z') // 00:30 on 10-26
    core.ingest(waits(1, 'r3'))
    expect(core.items(PROJECT).map((item) => [item.revision, item.events])).toEqual([
      ['r2', 2],
      ['r3', 1],
    ])
  })

  it('the day is the event’s own: an event that came while worfy was closed glues into the day it happened', () => {
    const time = clock('2026-11-14T08:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    core.ingest(waits(1, 'r1', Date.parse('2026-11-13T20:00:00Z')))
    core.ingest(waits(1, 'r2'))
    expect(core.items(PROJECT).map((item) => item.startedAt)).toEqual([Date.parse('2026-11-13T20:00:00Z'), Date.parse('2026-11-14T08:00:00Z')])
  })
})

describe('«nothing happened»', () => {
  const waiting = (revision: string, from?: number) => ({
    source: 'session' as const,
    id: 's-1:waiting',
    revision,
    projectId: PROJECT,
    subject: { kind: 'session' as const, id: 's-1', label: 's-1' },
    kind: 'waiting',
    text: 'Waits for you since the end of its turn',
    quietMs: 15 * MIN,
    ...(from === undefined ? {} : { from }),
  })

  it('one condition gives one item while it does not change; a changed one gives a new item and the old one is stale', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    core.expect(waiting('turn-1'))
    time.add(14 * MIN)
    core.tick()
    expect(core.items(PROJECT)).toEqual([])
    time.add(MIN)
    core.tick()
    core.tick()
    core.expect(waiting('turn-1'))
    time.add(HOUR)
    core.tick()
    expect(core.items(PROJECT)).toEqual([expect.objectContaining({ kind: 'waiting', condition: 's-1:waiting', state: 'new', startedAt: Date.parse('2026-11-13T09:15:00Z') })])

    core.expect(waiting('turn-2'))
    time.add(15 * MIN)
    core.tick()
    expect(core.items(PROJECT).map((item) => [item.revision, item.state])).toEqual([
      ['turn-1', 'stale'],
      ['turn-2', 'new'],
    ])
  })

  it('something that happens on the subject before it is due ends the condition', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    core.expect(waiting('turn-1'))
    time.add(5 * MIN)
    core.ingest(apiError('s-1', 1))
    time.add(HOUR)
    core.tick()
    expect(core.items(PROJECT).map((item) => item.kind)).toEqual(['error'])
  })

  it('disarm drops only the named condition of the scope: another one there still raises its item', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    core.expect(waiting('turn-1'))
    core.expect({
      source: 'ci',
      id: 'ci:acme/app@main',
      revision: 'c1',
      projectId: PROJECT,
      subject: { kind: 'check', id: 'ci:acme/app@main', label: 'CI of main · acme/app' },
      kind: 'main-red',
      text: 'The CI of main is red',
      quietMs: 30 * MIN,
    })
    core.disarm(PROJECT, 'ci:acme/app@main')
    // Disarming a condition the scope does not hold changes nothing.
    core.disarm(PROJECT, 'ci:acme/other@main')
    time.add(HOUR)
    core.tick()
    expect(core.items(PROJECT).map((item) => item.condition)).toEqual(['s-1:waiting'])
  })

  it('a sleep of the Mac: the first tick after the wake gives the one item, dated when the condition came due', () => {
    const time = clock('2026-11-13T22:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    core.expect(waiting('turn-1'))
    time.add(8 * HOUR) // the Mac slept through the night: no tick ran
    core.tick()
    core.tick()
    expect(core.items(PROJECT).map((item) => [item.kind, item.startedAt])).toEqual([['waiting', Date.parse('2026-11-13T22:15:00Z')]])
  })
})

// worfy-assistant-home ticket 05: they are of the Assistant, not of a Machine, and move with it.
describe('the messages of no Project', () => {
  const message = (id: string, projectId: string | null = null): AttentionEvent => ({
    source: 'slack',
    id,
    revision: '1',
    projectId,
    subject: { kind: 'message', id, label: id },
    kind: 'message',
    text: `the message ${id}`,
    message: { source: 'slack', id, author: 'Ada', at: '2026-11-13T09:00:00Z', url: `https://example.com/${id}`, concernsUser: true, urgent: false, project: null, ticket: null },
  })
  const worlds = () => {
    const time = clock('2026-11-13T09:00:00Z')
    const [old, next] = [dataRoot(), dataRoot()]
    return { old, next, now: time.now, from: coreOver(old, time.now), to: coreOver(next, time.now) }
  }

  it('go to another core with what was seen: read once more there, none gives a second item', () => {
    const { from, to, now, next } = worlds()
    from.ingest(message('m1'))
    from.ingest(message('m2', PROJECT))
    from.ingest(waits(1, 'r1'))
    to.ingest(message('own'))
    to.takeMessages(from.messages())
    expect(to.items(null).map((item) => item.subject.id)).toEqual(['m1'])
    // What a Project of the old Machine has stays with it, but is not news on the new one.
    expect(to.ingest(message('m2'))).toBeNull()
    expect(coreOver(next, now).ingest(message('m1'))).toBeNull()
    expect(coreOver(next, now).items(null)).toEqual(from.items(null))
    // Of a Project no Linked machine sees not even a key goes.
    expect(Object.keys(from.messages().seen)).toHaveLength(2)
    expect(Object.keys(from.messages((id) => id === PROJECT).seen)).toHaveLength(1)
  })

  it('leave nothing on the old one that could come back a second time, and the rest as it was', () => {
    const { from, old, now } = worlds()
    from.ingest(message('m1'))
    from.ingest(waits(1, 'r1'))
    from.ingest({ ...waits(2, 'r1'), projectId: null })
    from.dropMessages()
    const again = coreOver(old, now)
    expect(again.items(null).map((item) => item.subject.id)).toEqual(['worfy-x/2'])
    expect(again.items(PROJECT)).toHaveLength(1)
    expect(again.ingest(message('m1'))).toBeNull()
  })

  it('are looked for at each change of the pair: with none there, nothing is written and nobody is told', () => {
    const { from } = worlds()
    from.ingest({ ...waits(2, 'r1'), projectId: null })
    const told: unknown[] = []
    from.subscribe((scope) => told.push(scope))
    from.dropMessages()
    expect(told).toEqual([])
  })
})

describe('keeping the items', () => {
  it('the items lie in the Project’s data folder and live through a restart; a repeat after it gives nothing', () => {
    const root = dataRoot()
    const time = clock('2026-11-13T09:00:00Z')
    const first = coreOver(root, time.now)
    first.ingest(waits(1, 'r1'))
    expect(existsSync(join(root.projectDir(PROJECT), ATTENTION_FILE))).toBe(true)

    const second = coreOver(root, time.now)
    expect(second.items(PROJECT)).toEqual(first.items(PROJECT))
    expect(second.ingest(waits(1, 'r1'))).toBeNull()
  })

  it('a restart: a condition named before it gives its one item after it, and only once', () => {
    const root = dataRoot()
    const time = clock('2026-11-13T09:00:00Z')
    coreOver(root, time.now).expect({
      source: 'session',
      id: 's-1:waiting',
      revision: 'turn-1',
      projectId: PROJECT,
      subject: { kind: 'session', id: 's-1', label: 's-1' },
      kind: 'waiting',
      text: 'waits',
      quietMs: 15 * MIN,
    })
    time.add(2 * HOUR) // worfy was closed
    const after = coreOver(root, time.now)
    after.tick()
    expect(after.items(PROJECT).map((item) => item.kind)).toEqual(['waiting'])
    const again = coreOver(root, time.now)
    again.tick()
    expect(again.items(PROJECT)).toHaveLength(1)
  })

  it('the Machine’s items lie under worfy’s data root, apart from any Project', () => {
    const root = dataRoot()
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(root, time.now)
    core.ingest({ source: 'limits', id: 'five_hour', revision: 'limit-reached\0', projectId: null, subject: { kind: 'limit', id: 'five_hour', label: 'five_hour' }, kind: 'limit-reached', text: 'reached' })
    expect(existsSync(join(root.root, 'assistant', 'items.json'))).toBe(true)
    expect(core.items(null)).toHaveLength(1)
    expect(core.items(PROJECT)).toEqual([])
  })

  it('the store is bounded: an item, open or not, that took no event for 14 days is dropped, with the keys of that time', () => {
    const time = clock('2026-11-01T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    core.ingest(waits(1, 'r1'))
    core.ingest(waits(2, 'r1'))
    core.ingest(waits(3, 'r1'))
    core.resolve(PROJECT, waits(1, '').subject)
    time.add(10 * 24 * HOUR)
    core.ingest(waits(3, 'r2'))
    time.add(5 * 24 * HOUR)
    core.ingest(waits(4, 'r1'))
    expect(core.items(PROJECT).map((item) => [item.subject.id, item.revision])).toEqual([
      ['worfy-x/3', 'r2'],
      ['worfy-x/4', 'r1'],
    ])
  })

  it('updatedAt is the core’s clock when it took the event, not the event’s own time; startedAt is the event’s', () => {
    const time = clock('2026-11-13T18:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    // An event that happened at 09:00 and was read back at 18:00 (a catch-up), then one more of the subject at 10:00.
    core.ingest(waits(1, 'r1', Date.parse('2026-11-13T09:00:00Z')))
    expect(core.items(PROJECT).map((item) => [item.startedAt, item.updatedAt])).toEqual([[Date.parse('2026-11-13T09:00:00Z'), Date.parse('2026-11-13T18:00:00Z')]])
    time.add(HOUR)
    core.ingest(waits(1, 'r2', Date.parse('2026-11-13T10:00:00Z')))
    expect(core.items(PROJECT).map((item) => [item.startedAt, item.updatedAt, item.events])).toEqual([[Date.parse('2026-11-13T09:00:00Z'), Date.parse('2026-11-13T19:00:00Z'), 2]])
  })

  it('a Project whose file cannot be read or written does not stop the tick of the others', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const root = dataRoot()
    const files = attentionFileStore(attentionPaths(root.projectDir, root.root))
    const logs: string[] = []
    const store = {
      read: (scope: string | null) => {
        if (scope === 'p-broken') throw new Error('EACCES: permission denied')
        return files.read(scope)
      },
      write: files.write,
    }
    const core = new AttentionCore({ now: time.now, store, settings: () => ({ timeZone: 'Europe/Berlin' }), projects: () => ['p-broken', PROJECT], log: (message) => logs.push(message) })
    core.expect({ source: 'session', id: 's-1:waiting', revision: 'turn-1', projectId: PROJECT, subject: { kind: 'session', id: 's-1', label: 's-1' }, kind: 'waiting', text: 'waits', quietMs: 15 * MIN })
    time.add(HOUR)
    expect(() => core.tick()).not.toThrow()
    expect(core.items(PROJECT).map((item) => item.kind)).toEqual(['waiting'])
    // Each minute again, and one line in the log.
    core.tick()
    expect(logs).toEqual([expect.stringContaining('p-broken')])
  })
})

// worfy-polish 151: the first read of a 682-Ticket Project gave 96 items, each written as the whole file — 96 writes,
// 42 ms of the main process on the owner's Mac before the window became interactive. A batch writes each scope once.
describe('a batch of changes', () => {
  /** A core over a store that counts the writes of each scope, and the listener's calls. */
  function counted(now: () => number): { core: AttentionCore; root: ReturnType<typeof dataRoot>; writes: Map<string | null, number>; told: (string | null)[] } {
    const root = dataRoot()
    const files = attentionFileStore(attentionPaths(root.projectDir, root.root))
    const writes = new Map<string | null, number>()
    const store = {
      read: files.read,
      write: (scope: string | null, file: Parameters<typeof files.write>[1]) => {
        writes.set(scope, (writes.get(scope) ?? 0) + 1)
        files.write(scope, file)
      },
    }
    const core = new AttentionCore({ now, store, settings: () => ({ timeZone: 'Europe/Berlin' }), projects: () => [PROJECT] })
    const told: (string | null)[] = []
    core.subscribe((scope) => told.push(scope))
    return { core, root, writes, told }
  }

  it('N changes of one scope in a batch are one write of its file and one call of the listeners, after the last change', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const { core, root, writes, told } = counted(time.now)
    const taken: string[] = []
    core.onItem((item) => taken.push(item.subject.id))
    core.batch(() => {
      for (let num = 1; num <= 40; num++) core.ingest(waits(num, 'r1'))
      core.resolve(PROJECT, waits(3, '').subject)
      core.expect({ source: 'session', id: 's-1:waiting', revision: 'turn-1', projectId: PROJECT, subject: { kind: 'session', id: 's-1', label: 's-1' }, kind: 'waiting', text: 'waits', quietMs: 15 * MIN })
      core.ingest({ source: 'limits', id: 'five_hour', revision: 'limit-reached\0', projectId: null, subject: { kind: 'limit', id: 'five_hour', label: 'five_hour' }, kind: 'limit-reached', text: 'reached' })
      // Nothing is on disk or told until the batch ends; the core itself answers at once.
      expect(writes.size).toBe(0)
      expect(told).toEqual([])
      expect(core.items(PROJECT)).toHaveLength(40)
      // Each item is still handed to the takers one by one, as it is taken, before the batch ends.
      expect(taken).toHaveLength(41)
    })
    expect(Object.fromEntries(writes)).toEqual({ [PROJECT]: 1, null: 1 })
    expect(told.sort()).toEqual([null, PROJECT].sort())
    expect(taken).toHaveLength(41)

    // The same items as without a batch: a restart reads them back, and the condition is pending.
    const after = coreOver(root, time.now)
    expect(after.items(PROJECT)).toEqual(core.items(PROJECT))
    expect(after.items(PROJECT).filter((item) => item.state === 'closed').map((item) => item.subject.id)).toEqual(['worfy-x/3'])
    time.add(HOUR)
    after.tick()
    expect(after.items(PROJECT).map((item) => item.kind)).toContain('waiting')
  })

  it('a batch inside a batch writes once, when the outer one ends', () => {
    const { core, writes } = counted(clock('2026-11-13T09:00:00Z').now)
    core.batch(() => {
      core.ingest(waits(1, 'r1'))
      core.batch(() => core.ingest(waits(2, 'r1')))
      expect(writes.size).toBe(0)
      core.ingest(waits(3, 'r1'))
    })
    expect(Object.fromEntries(writes)).toEqual({ [PROJECT]: 1 })
  })

  it('a batch that throws still writes what it took before the throw, and the error goes on to the caller', () => {
    const { core, root, writes } = counted(clock('2026-11-13T09:00:00Z').now)
    expect(() =>
      core.batch(() => {
        core.ingest(waits(1, 'r1'))
        throw new Error('the source broke')
      }),
    ).toThrow('the source broke')
    expect(Object.fromEntries(writes)).toEqual({ [PROJECT]: 1 })
    expect(coreOver(root, clock('2026-11-13T09:00:00Z').now).items(PROJECT)).toHaveLength(1)
  })

  it('a scope whose write fails at the end of a batch does not keep the other scopes from theirs; the failure goes to the caller', () => {
    const root = dataRoot()
    const files = attentionFileStore(attentionPaths(root.projectDir, root.root))
    const store = {
      read: files.read,
      write: (scope: string | null, file: Parameters<typeof files.write>[1]) => {
        if (scope === PROJECT) throw new Error('ENOSPC: no space left on device')
        files.write(scope, file)
      },
    }
    const core = new AttentionCore({ now: clock('2026-11-13T09:00:00Z').now, store, settings: () => ({ timeZone: 'Europe/Berlin' }), projects: () => [PROJECT] })
    expect(() =>
      core.batch(() => {
        core.ingest(waits(1, 'r1'))
        core.ingest({ source: 'limits', id: 'five_hour', revision: 'limit-reached\0', projectId: null, subject: { kind: 'limit', id: 'five_hour', label: 'five_hour' }, kind: 'limit-reached', text: 'reached' })
      }),
    ).toThrow('ENOSPC')
    expect(existsSync(join(root.root, 'assistant', 'items.json'))).toBe(true)
  })

  it('a batch whose source throws and whose write then fails throws the source’s error; the write failure is logged', () => {
    const root = dataRoot()
    const files = attentionFileStore(attentionPaths(root.projectDir, root.root))
    const store = {
      read: files.read,
      write: () => {
        throw new Error('ENOSPC: no space left on device')
      },
    }
    const logs: [string, unknown][] = []
    const core = new AttentionCore({ now: clock('2026-11-13T09:00:00Z').now, store, settings: () => ({ timeZone: 'Europe/Berlin' }), projects: () => [PROJECT], log: (message, error) => logs.push([message, error]) })
    expect(() =>
      core.batch(() => {
        core.ingest(waits(1, 'r1'))
        throw new Error('the source broke')
      }),
    ).toThrow('the source broke')
    expect(logs).toEqual([[expect.stringContaining('could not write'), expect.objectContaining({ message: expect.stringContaining('ENOSPC') })]])
  })

  it('without a batch each change is written at once, as before', () => {
    const { core, writes } = counted(clock('2026-11-13T09:00:00Z').now)
    core.ingest(waits(1, 'r1'))
    core.ingest(waits(2, 'r1'))
    // The new file when the scope is first kept, then one write per change.
    expect(Object.fromEntries(writes)).toEqual({ [PROJECT]: 3 })
  })
})

describe('a write the disk refused (worfy-polish 533)', () => {
  /** A core whose disk refuses every write while `full`. */
  const over = () => {
    const root = dataRoot()
    const files = attentionFileStore(attentionPaths(root.projectDir, root.root))
    const disk = { full: false }
    const store = {
      read: files.read,
      write: (scope: string | null, file: Parameters<typeof files.write>[1]) => {
        if (disk.full) throw new Error('ENOSPC: no space left on device')
        files.write(scope, file)
      },
    }
    const time = clock('2026-11-13T09:00:00Z')
    const make = (): AttentionCore => new AttentionCore({ now: time.now, store, settings: () => ({ timeZone: 'Europe/Berlin' }), projects: () => [PROJECT], log: () => undefined })
    return { disk, time, make, core: make() }
  }

  it('is tried again at the next tick: the item is there after a restart, and the listeners hear of it', () => {
    const { disk, make, core } = over()
    core.items(null)
    core.items(PROJECT)
    disk.full = true
    expect(() => core.ingest(waits(1, 'r1'))).toThrow('ENOSPC')
    core.tick()
    expect(make().items(PROJECT)).toEqual([])
    const heard: (string | null)[] = []
    core.subscribe((scope) => heard.push(scope))
    disk.full = false
    core.tick()
    expect(make().items(PROJECT)).toHaveLength(1)
    // Written once: the next tick has nothing to write.
    core.tick()
    expect(heard).toEqual([PROJECT])
  })

  it('does not hide the item from the takers: they arm their rules, and a repeat would never reach them', () => {
    const { disk, time, core } = over()
    const taken: string[] = []
    core.onItem((item) => taken.push(item.kind))
    core.expect({ source: 'session', id: 's-1:waiting', revision: 'turn-1', projectId: PROJECT, subject: { kind: 'session', id: 's-1', label: 's-1' }, kind: 'waiting', text: 'waits', quietMs: 15 * MIN })
    disk.full = true
    expect(() => core.ingest(waits(1, 'r1'))).toThrow('ENOSPC')
    time.add(HOUR)
    core.tick()
    expect(taken).toEqual(['waits', 'waiting'])
  })
})

describe('a condition whose start its source cannot see (worfy-polish 533)', () => {
  const subject = { kind: 'check', id: 'ci:acme/app@main', label: 'CI' } as const
  const setup = () => {
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    const see = (revision: string, ongoing: boolean): void => {
      core.expect({ source: 'ci', id: subject.id, revision, projectId: PROJECT, subject, kind: 'main-red', text: revision, quietMs: 30 * MIN, ongoing })
      time.add(HOUR)
      core.tick()
    }
    return { core, see, states: () => core.items(PROJECT).map((item) => [item.revision, item.state]) }
  }

  it.each(['new', 'seen', 'snoozed', 'dismissed'] as const)('leaves a %s item of it as it is', (state) => {
    const { core, see, states } = setup()
    see('c1', false)
    core.mark(PROJECT, core.items(PROJECT)[0]!.id, state)
    see('c5', true)
    see('c6', true)
    expect(states()).toEqual([['c1', state]])
  })

  it('that it is over is on the disk: a restart after the end does not forget it', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const root = dataRoot()
    const first = coreOver(root, time.now)
    const see = (core: AttentionCore, revision: string, ongoing: boolean): void => {
      core.expect({ source: 'ci', id: subject.id, revision, projectId: PROJECT, subject, kind: 'main-red', text: revision, quietMs: 30 * MIN, ongoing })
      time.add(HOUR)
      core.tick()
    }
    see(first, 'c1', false)
    first.mark(PROJECT, first.items(PROJECT)[0]!.id, 'dismissed')
    first.resolve(PROJECT, subject)
    const later = coreOver(root, time.now)
    see(later, 'c30', true)
    expect(later.items(PROJECT).map((item) => item.revision)).toEqual(['c1', 'c30'])
  })

  it('raises anew once the condition was over, also when the item was dismissed', () => {
    const { core, see, states } = setup()
    see('c1', false)
    core.mark(PROJECT, core.items(PROJECT)[0]!.id, 'dismissed')
    core.resolve(PROJECT, subject)
    see('c30', true)
    see('c31', true)
    expect(states()).toEqual([
      ['c1', 'dismissed'],
      ['c30', 'new'],
    ])
  })

  it('a condition seen to start anew ends the dismissed one before it, also when it never came due', () => {
    const { core, see, states } = setup()
    see('c1', false)
    core.mark(PROJECT, core.items(PROJECT)[0]!.id, 'dismissed')
    core.expect({ source: 'ci', id: subject.id, revision: 'c10', projectId: PROJECT, subject, kind: 'main-red', text: 'c10', quietMs: 30 * MIN })
    core.disarm(PROJECT, subject.id)
    see('c30', true)
    expect(states()).toEqual([
      ['c1', 'dismissed'],
      ['c30', 'new'],
    ])
  })

  it('leaves a pending condition its own time', () => {
    const time = clock('2026-11-13T09:00:00Z')
    const core = coreOver(dataRoot(), time.now)
    const see = (revision: string, ongoing: boolean): void => core.expect({ source: 'ci', id: subject.id, revision, projectId: PROJECT, subject, kind: 'main-red', text: revision, quietMs: 30 * MIN, ongoing })
    see('c1', false)
    time.add(20 * MIN)
    see('c5', true)
    time.add(10 * MIN)
    core.tick()
    expect(core.items(PROJECT).map((item) => item.revision)).toEqual(['c1'])
  })
})
