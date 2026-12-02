// What changed between two timelines and two views of a Run (src/shared/flight-recorder/patch.ts, diffRunView and
// applyRunPatch of src/shared/ipc/runs.ts; worfy-perf ticket 10): the patch made of two gives the second of the first,
// field for field, through JSON too, and carries only what is new or changed.
import { describe, expect, it } from 'vitest'
import { applyList, applyTimeline, diffList, diffTimeline, sameJson } from '../../src/shared/flight-recorder/patch'
import { buildTimeline, type RunFacts, type Timeline } from '../../src/shared/flight-recorder/spans'
import { summarize } from '../../src/shared/flight-recorder/summary'
import { applyRunPatch, diffRunView, runPatchSchema, type RunView } from '../../src/shared/ipc/runs'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'

const T = (minute: number): string => new Date(Date.UTC(2026, 9, 20, 10, minute)).toISOString()
const RUN = '2026-10-20T10-00-00-000Z-aaaaaa'

/** A live Run with `agents` agents, each over but the last; `now` a minute after it. */
function timelineOf(agents: number, over: Partial<RunFacts> = {}): Timeline {
  return buildTimeline({
    run: { id: RUN, startedAt: T(0), stoppedAt: null, live: true },
    now: T(agents * 2 + 2),
    pipeline: DEFAULT_PIPELINE,
    waves: [{ number: 1, startedAt: T(0), finishedAt: null, tickets: ['e/01'] }],
    ticketEvents: [{ ticket: 'e/01', at: T(1), source: 'journal', event: 'status', state: 'claimed' }],
    work: Array.from({ length: agents }, (_, n) => ({ id: `a-${n}`, kind: 'agent' as const, ticket: 'e/01', name: `impl-${n}`, agentType: 'worfy:implementer', start: T(n * 2 + 1), end: n === agents - 1 ? null : T(n * 2 + 2), startSource: 'transcript' as const })),
    retryCauses: [],
    waits: [],
    turns: [],
    lost: [],
    orchestratorMarks: [],
    ...over,
  })
}
const viewOf = (timeline: Timeline, rev: number, over: Partial<RunView> = {}): RunView & { rev: number } => ({ projectId: 'p-1', run: RUN, epic: 'e', timeline, summary: summarize(timeline), github: { state: 'unused', reason: 'test' }, repoUrl: null, profileReason: null, skippedLines: 0, error: null, rev, ...over })
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

describe('a list', () => {
  const key = (item: { id: string }): string => item.id
  const items = (text: string): { id: string; n: number }[] => text.split(' ').filter(Boolean).map((each) => ({ id: each[0]!, n: each.length }))

  it.each([
    ['nothing changed', 'a b c', 'a b c', undefined],
    ['both empty', '', '', undefined],
    ['one at the end', 'a b', 'a b c', [{ copy: [0, 2] }, { put: items('c') }]],
    ['one in the middle', 'a c', 'a b c', [{ copy: [0, 1] }, { put: items('b') }, { copy: [1, 1] }]],
    ['one changed in place', 'a b c', 'a bb c', [{ copy: [0, 1] }, { put: items('bb') }, { copy: [2, 1] }]],
    ['the end cut', 'a b c', 'a b', [{ copy: [0, 2] }]],
    ['the start cut', 'a b c', 'c', [{ copy: [2, 1] }]],
    ['all gone', 'a b', '', []],
    ['one moved to the start', 'a b c', 'c a b', [{ copy: [2, 1] }, { copy: [0, 2] }]],
  ])('%s', (_name, before, after, pieces) => {
    const patch = diffList(items(before), items(after), key)
    expect(patch).toEqual(pieces)
    if (patch !== undefined) expect(applyList(items(before), patch)).toEqual(items(after))
  })

  it('of any items, with the same id twice too, is the second one after its patch', () => {
    let seed = 7
    const random = (below: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % below
    for (let round = 0; round < 500; round++) {
      const make = (): { id: string; n: number }[] => Array.from({ length: random(8) }, () => ({ id: 'abcde'[random(5)]!, n: random(2) }))
      const [before, after] = [make(), make()]
      const patch = diffList(before, after, key)
      expect(patch === undefined ? before : applyList(before, json(patch)), JSON.stringify({ before, after, patch })).toEqual(after)
      if (sameJson(before, after)) expect(patch).toBeUndefined()
    }
  })

  it('refuses the pieces of another list', () => {
    expect(() => applyList([1, 2], [{ copy: [1, 2] }])).toThrow('not this one')
    expect(() => applyList([1, 2], [{ copy: [-1, 1] }])).toThrow('not this one')
  })
})

describe('a timeline', () => {
  it('grows by its new and changed spans; a span that is over keeps its object', () => {
    const [before, after] = [timelineOf(20), timelineOf(21)]
    const patch = diffTimeline(before, after)
    const put = patch.spans!.flatMap((piece) => ('put' in piece ? piece.put : []))
    // The new agent, the one that ended, and the open spans above them, which stretch to the new now.
    expect(put.map((span) => span.id)).toEqual(expect.arrayContaining(after.spans.filter((span) => span.name === 'impl-20' || span.name === 'impl-19').map((span) => span.id)))
    expect(put.length).toBeLessThan(10)
    const made = applyTimeline(before, json(patch))
    expect(made).toEqual(after)
    expect(made.spans.find((span) => span.name === 'impl-3')).toBe(before.spans.find((span) => span.name === 'impl-3'))
    expect(patch.blocks).toBeUndefined()
  })

  it('takes its blocks and the marks of the Orchestrator', () => {
    const after = timelineOf(3, { orchestratorMarks: [{ kind: 'model-choice', at: T(2), text: 'opus' } as never], ticketEvents: [{ ticket: 'e/01', at: T(1), source: 'journal', event: 'status', state: 'blocked', reason: 'why', waits: 'the owner' }] })
    const before = timelineOf(3)
    expect(after.blocks.length + after.orchestratorMarks.length).toBe(2)
    expect(applyTimeline(before, json(diffTimeline(before, after)))).toEqual(after)
    expect(applyTimeline(after, json(diffTimeline(after, before)))).toEqual(before)
  })
})

describe('a view', () => {
  it('takes the fields that changed, whole, and loses those that are gone', () => {
    const before = viewOf(timelineOf(2), 4, { epics: ['e', 'f'], guard: [], skippedLines: 1 })
    const after = viewOf(timelineOf(2), 6, { autoApproval: { decisions: [], shadowSoFar: null }, guard: [], repoUrl: 'https://github.com/o/r', skippedLines: 1 })
    const patch = diffRunView(before, after)
    expect(Object.keys(patch.set).sort()).toEqual(['autoApproval', 'repoUrl'])
    expect(patch.gone).toEqual(['epics'])
    expect(applyRunPatch(before, runPatchSchema.parse(json(patch)))).toEqual(after)
  })

  it('takes what gh answers now', () => {
    const before = viewOf(timelineOf(2), 4)
    const after: RunView = { ...before, rev: 5, github: { state: 'no-answer', at: 7, reason: 'offline' } }
    const patch = diffRunView(before, { ...after, rev: 5 })
    expect(patch.set).toEqual({ github: { state: 'no-answer', at: 7, reason: 'offline' } })
    expect(applyRunPatch(before, runPatchSchema.parse(json(patch)))).toEqual(after)
  })

  it('refuses a patch of another view, or of another Run', () => {
    const patch = diffRunView(viewOf(timelineOf(2), 4), viewOf(timelineOf(3), 5))
    expect(() => applyRunPatch(viewOf(timelineOf(2), 3), patch)).toThrow('not this one')
    expect(() => applyRunPatch({ ...viewOf(timelineOf(2), 4), run: '2026-10-21T10-00-00-000Z-bbbbbb' }, patch)).toThrow('not this one')
    const unnumbered: RunView = { ...viewOf(timelineOf(2), 4), rev: undefined }
    expect(() => applyRunPatch(unnumbered, patch)).toThrow('not this one')
  })
})

describe('sameJson', () => {
  it.each([
    [{ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 }, true],
    [{ a: 1 }, { a: 1, b: undefined }, true],
    [{ a: undefined }, {}, true],
    [{ a: null }, {}, false],
    [[], {}, false],
    [[1, 2], [1], false],
    [{ a: 1 }, { a: '1' }, false],
    [null, {}, false],
  ])('%j and %j: %s', (one, other, same) => {
    expect(sameJson(one, other)).toBe(same)
    expect(sameJson(other, one)).toBe(same)
  })
})
