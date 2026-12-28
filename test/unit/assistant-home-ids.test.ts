// How the two Machines of a pair name each other's Projects and items (src/main/assistant/home/ids.ts; worfy-assistant-home
// ticket 02): what one Machine keeps, turned to the other's point of view and back, is as it was, field by field; a Project
// both Machines have under one id stays two; what is kept of an item that is gone goes, and its Snooze is over.
import { describe, expect, it } from 'vitest'
import { assistantMemorySchema, type AssistantMemory } from '../../src/main/assistant/duties/memory'
import { digestOf, idOn, isForeign, turn } from '../../src/main/assistant/home/ids'
import { wakeStateSchema, type WakeState } from '../../src/main/assistant/wake/planner'
import { windowStateSchema, type WindowState } from '../../src/main/assistant/window/store'
import type { OpenTarget } from '../../src/shared/assistant/window'

const MAC = '11111111-1111-4111-8111-111111111111'
const PC = '22222222-2222-4222-8222-222222222222'
/** Both Machines have a Project of this id: the same folder path on each. */
const SAME = 'shop-0a1b2c3d'
const T = 1_700_000_000_000

const macItems = [
  // An own item's id may hold a `/`: its subject is a file, a branch, a source's text.
  { id: `${SAME}|pr|acme/shop#7|review|${T}`, revision: 'r-1' },
  { id: `${SAME}|session|sess-1|question|${T}`, revision: 'r-2' },
]
const pcItems = [
  { id: `${SAME}|session|sess-1|question|${T}`, revision: 'fail\0node is not found' },
  { id: `docs-9a8b7c6d|check|node|check-failed|${T}`, revision: 'p-2' },
]
const [OWN, OWN_2] = [macItems[0]!.id, macItems[1]!.id]
/** The items of the PC as the Mac names them. */
const [FAR, FAR_2] = [idOn(PC, digestOf(pcItems[0]!.id)), idOn(PC, digestOf(pcItems[1]!.id))]

const toPc = turn({ from: MAC, to: PC, items: pcItems })
const toMac = turn({ from: PC, to: MAC, items: macItems })

const counters = { shown: 1, accepted: 0, declined: 0, ignored: 0, liked: 0, disliked: 1 }
const state = (projects?: string[]) => ({ counters, streak: 0, ...(projects === undefined ? {} : { projects }) })
const FAR_PROJECT = idOn(PC, SAME)

/** What the Mac, the home, keeps: of its own items and of the PC's in every field that holds an id. */
const memory: AssistantMemory = {
  pauseAfter: 4,
  duties: { 'waits-for-user': state([SAME, FAR_PROJECT]), [`rule:${SAME}/land`]: state(), [`rule:${FAR_PROJECT}/land`]: state() },
  rules: [
    { id: 'm-1', duty: 'waits-for-user', projectId: SAME, source: 'session', kind: 'question', text: 'own', createdAt: 1, from: OWN_2 },
    { id: 'm-2', duty: `rule:${FAR_PROJECT}/land`, projectId: FAR_PROJECT, source: 'rule', kind: 'rule', text: 'far', createdAt: 2, from: FAR },
    { id: 'm-3', duty: 'work-stalled', projectId: null, source: 'limits', kind: 'limit-reached', text: 'the Machine', createdAt: 3, from: OWN },
  ],
  items: { [OWN]: { duty: 'waits-for-user', shownAt: 1 }, [FAR]: { duty: `rule:${FAR_PROJECT}/land`, shownAt: 2, outcome: 'declined' } },
  proposals: [
    { id: 'p-1', title: 'Own', why: 'w', item: OWN, prepare: { projectId: SAME, text: 'go' }, createdAt: 1, updatedAt: 1 },
    { id: 'p-2', title: 'Far', why: 'w', item: FAR, prepare: { projectId: FAR_PROJECT, text: 'go' }, createdAt: 1, updatedAt: 1 },
    {
      id: 'p-3',
      title: 'A card of the settings',
      why: 'w',
      item: null,
      prepare: null,
      change: { duties: { [`rule:${FAR_PROJECT}/land`]: { enabled: false }, 'work-stalled': { thresholdMinutes: 5 } } },
      applied: { at: 5, rows: [], before: { duties: { [`rule:${FAR_PROJECT}/land`]: { enabled: true }, 'work-stalled': { thresholdMinutes: null } } } },
      createdAt: 1,
      updatedAt: 1,
    },
  ],
  commitments: [{ id: 'c-1', text: 'look again', due: null, at: 1 }],
}

const window: WindowState = {
  snoozes: [
    { itemId: OWN, scope: SAME, until: T, revision: 'r-1' },
    { itemId: FAR, scope: FAR_PROJECT, until: null, revision: digestOf(pcItems[0]!.revision), unconfirmed: true },
  ],
  ratings: [
    { key: `item:${OWN}`, rating: 'like', at: 1, counted: { duty: 'waits-for-user', item: OWN, run: 0 } },
    { key: `item:${FAR}`, rating: 'dislike', at: 2, rule: 'm-2', counted: { duty: `rule:${FAR_PROJECT}/land`, item: FAR } },
    { key: `journal:${T}|wake-orchestrator|main|${OWN_2}`, rating: 'like', at: 3 },
    { key: `journal:${T}|continue-session|assistant|${FAR_2}`, rating: 'like', at: 4 },
    { key: `journal:${T}|settings-undo|user|proposal:p-3`, rating: 'like', at: 5 },
    { key: 'message:m-1', rating: 'like', at: 6 },
  ],
  conversation: [{ id: 'm-1', at: 1, who: 'assistant', text: 'hello', state: 'done', reason: 'batch', rating: null }],
  card: { told: { [OWN]: { events: 1, urgent: false }, [FAR]: { events: 2, urgent: true } } },
  notices: { told: [OWN_2, FAR_2] },
  starts: [
    { kind: 'proposal', id: 'p-1', version: 'digest', node: { projectId: FAR_PROJECT, nodeId: 'n-1' } },
    { kind: 'item', id: OWN, version: 'r-1', node: { projectId: SAME, nodeId: 'n-2' } },
    { kind: 'item', id: FAR, version: digestOf(pcItems[0]!.revision) },
  ],
}

const wake: WakeState = { since: 1, delivered: { [OWN]: 1, [FAR]: 2 }, escalated: [OWN_2, FAR_2], lastWakeAt: 3, morningDay: '2026-12-28', pendingSince: { [OWN_2]: 4, [FAR_2]: 5 }, underWay: [{ id: 'urgent-3', reason: 'urgent', items: { [OWN]: { events: 2, since: 3 }, [FAR]: { events: 3, since: null } }, escalated: [OWN, FAR], morningDay: null, uncounted: false }], again: { [OWN_2]: { tries: 1, at: 3, most: 1 }, [FAR_2]: { tries: 0, at: null, most: null } }, trouble: { at: 3, until: 6, outside: false, broke: 1, said: false } }

describe('what a Machine keeps, turned to the other one of the pair', () => {
  it('there and back it is as it was, in each file that moves', () => {
    expect(toMac.memory(toPc.memory(memory))).toEqual(memory)
    expect(toMac.window(toPc.window(window))).toEqual(window)
    expect(toMac.wake(toPc.wake(wake))).toEqual(wake)
  })

  it('the files the other Machine writes are of the same form', () => {
    expect(assistantMemorySchema.parse(toPc.memory(memory))).toEqual(toPc.memory(memory))
    expect(windowStateSchema.parse(toPc.window(window))).toEqual(toPc.window(window))
    expect(wakeStateSchema.parse(toPc.wake(wake))).toEqual(toPc.wake(wake))
  })

  it('the memory: the scopes of the duties, the rules, the counted items, the proposals', () => {
    const { duties, rules, items, proposals } = toPc.memory(memory)
    const macProject = idOn(MAC, SAME)
    expect(Object.keys(duties)).toEqual(['waits-for-user', `rule:${macProject}/land`, `rule:${SAME}/land`])
    expect(duties['waits-for-user']?.projects).toEqual([macProject, SAME])
    expect(rules.map(({ duty, projectId, from }) => [duty, projectId, from])).toEqual([
      ['waits-for-user', macProject, idOn(MAC, digestOf(OWN_2))],
      [`rule:${SAME}/land`, SAME, pcItems[0]!.id],
      ['work-stalled', null, idOn(MAC, digestOf(OWN))],
    ])
    expect(items).toEqual({ [idOn(MAC, digestOf(OWN))]: { duty: 'waits-for-user', shownAt: 1 }, [pcItems[0]!.id]: { duty: `rule:${SAME}/land`, shownAt: 2, outcome: 'declined' } })
    expect(proposals?.map(({ item, prepare }) => [item, prepare?.projectId])).toEqual([[idOn(MAC, digestOf(OWN)), macProject], [pcItems[0]!.id, SAME], [null, undefined]])
    expect(Object.keys(proposals?.[2]?.change?.duties ?? {})).toEqual([`rule:${SAME}/land`, 'work-stalled'])
    expect(Object.keys(proposals?.[2]?.applied?.before?.duties ?? {})).toEqual([`rule:${SAME}/land`, 'work-stalled'])
  })

  it('the section and the decision to wake: the Snoozes, the ratings, what the card and the notices told of', () => {
    const [own, far] = [idOn(MAC, digestOf(OWN)), pcItems[0]!.id]
    const turned = toPc.window(window)
    expect(turned.snoozes).toEqual([
      { itemId: own, scope: idOn(MAC, SAME), until: T, revision: digestOf('r-1') },
      { itemId: far, scope: SAME, until: null, revision: pcItems[0]!.revision, unconfirmed: true },
    ])
    expect(turned.ratings.map((rating) => rating.key)).toEqual([
      `item:${own}`,
      `item:${far}`,
      `journal:${T}|wake-orchestrator|main|${idOn(MAC, digestOf(OWN_2))}`,
      `journal:${T}|continue-session|assistant|${pcItems[1]!.id}`,
      `journal:${T}|settings-undo|user|proposal:p-3`,
      'message:m-1',
    ])
    expect(turned.ratings.slice(0, 2).map((rating) => rating.counted?.item)).toEqual([own, far])
    expect(turned.card?.told).toEqual({ [own]: { events: 1, urgent: false }, [far]: { events: 2, urgent: true } })
    expect(turned.starts).toEqual([
      { kind: 'proposal', id: 'p-1', version: 'digest', node: { projectId: SAME, nodeId: 'n-1' } },
      { kind: 'item', id: own, version: digestOf('r-1'), node: { projectId: idOn(MAC, SAME), nodeId: 'n-2' } },
      { kind: 'item', id: far, version: pcItems[0]!.revision },
    ])
    // The item changed since its Session was made: what is prepared for it now is another text.
    expect(toPc.window({ ...window, starts: [{ kind: 'item', id: FAR, version: 'older' }] }).starts).toEqual([])
    expect(turned.notices?.told).toEqual([idOn(MAC, digestOf(OWN_2)), pcItems[1]!.id])
    expect(toPc.wake(wake)).toMatchObject({ delivered: { [own]: 1, [far]: 2 }, escalated: turned.notices?.told, pendingSince: { [idOn(MAC, digestOf(OWN_2))]: 4, [pcItems[1]!.id]: 5 } })
    expect(toPc.wake(wake)).toMatchObject({ underWay: [{ items: { [own]: { events: 2 }, [far]: { events: 3 } }, escalated: [own, far] }], again: { [idOn(MAC, digestOf(OWN_2))]: { tries: 1 }, [pcItems[1]!.id]: { tries: 0 } } })
  })

  it('a screen: a Project, an item named by its digest already, and where Open leads', () => {
    const targets: OpenTarget[] = [
      { kind: 'session', projectId: SAME, nodeId: 'n' },
      { kind: 'pr', projectId: FAR_PROJECT, repo: 'acme/shop', number: 7 },
      { kind: 'url', url: 'https://example.com/a' },
      { kind: 'health' },
    ]
    expect(targets.map(toPc.openTarget)).toEqual([{ kind: 'session', projectId: idOn(MAC, SAME), nodeId: 'n' }, { kind: 'pr', projectId: SAME, repo: 'acme/shop', number: 7 }, targets[2], targets[3]])
    expect(targets.map(toPc.openTarget).map(toMac.openTarget)).toEqual(targets)
    const digested = idOn(MAC, digestOf(OWN))
    expect(toPc.item(digested)).toBe(digested)
    expect(toMac.item(digested)).toBe(OWN)
  })
})

describe('one id on two Machines', () => {
  it('a Project of the same id stays two, and so do its items', () => {
    expect([toPc.project(SAME), toPc.project(FAR_PROJECT)]).toEqual([idOn(MAC, SAME), SAME])
    // The Session of the same id asked in both.
    expect(OWN_2).toBe(pcItems[0]!.id)
    expect([toPc.item(OWN_2), toPc.item(FAR)]).toEqual([idOn(MAC, digestOf(OWN_2)), pcItems[0]!.id])
  })

  it('a `/` in the id of an own item makes it no item of another Machine', () => {
    expect([OWN, OWN_2, SAME, FAR, FAR_PROJECT].map(isForeign)).toEqual([false, false, false, true, true])
  })
})

describe('an item that is there no more', () => {
  const gone = turn({ from: MAC, to: PC, items: [pcItems[1]!] })

  it('takes with it what is kept of it; a rule and a card of the settings stay', () => {
    const turned = gone.memory({ ...memory, proposals: [memory.proposals![1]!, { ...memory.proposals![2]!, item: FAR }] })
    expect(Object.keys(turned.items)).toEqual([idOn(MAC, digestOf(OWN))])
    expect(turned.proposals?.map(({ id, item }) => [id, item])).toEqual([['p-3', null]])
    expect(turned.rules.map(({ id, from }) => [id, from === ''])).toEqual([['m-1', false], ['m-2', true], ['m-3', false]])
    expect(gone.window(window).snoozes.map((snooze) => snooze.itemId)).toEqual([idOn(MAC, digestOf(OWN))])
    expect(gone.wake(wake).delivered).toEqual({ [idOn(MAC, digestOf(OWN))]: 1 })
  })

  it('a Snooze of an item that is not as it was then is over', () => {
    const changed = turn({ from: MAC, to: PC, items: [{ ...pcItems[0]!, revision: 'another' }] })
    const later = { ...window.snoozes[1]!, until: T + 1 }
    expect(changed.window({ ...window, snoozes: [window.snoozes[1]!, later] }).snoozes.map((snooze) => snooze.until)).toEqual([0, 0])
    expect(toPc.window({ ...window, snoozes: [later] }).snoozes[0]?.until).toBe(T + 1)
  })
})
