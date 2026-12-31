// The words of a Project on the phone and how the phone reads them (worfy-mobile ticket 17): the state and the line of
// src/shared/home/state.ts, the reading of src/shared/home/read.ts, and the patch of src/shared/ipc/home.ts.
import { describe, expect, it } from 'vitest'
import { homePushedShown, homeWatchShown, type HomeProjectShown } from '../../src/shared/home/read'
import { chatWorks, homeLine, homeState } from '../../src/shared/home/state'
import { homePatchOf, homePushed, homeWatch, patchedHome, type HomeChat, type HomeProject, type HomeRun } from '../../src/shared/ipc/home'

const chat = (over: Partial<HomeChat> = {}): HomeChat => ({ nodeId: 'n1', sessionId: 's1', sdkSessionId: 's1', kind: 'session', title: 'Fix the login', state: 'idle', at: 5, now: null, tasks: 0, ...over })
const run = (over: Partial<HomeRun> = {}): HomeRun => ({ epic: 'returns', status: 'running', stopping: false, stoppedByYou: false, cutOff: false, waitingFor: null, resumesAt: null, wave: 4, waves: 6, done: 3, total: 8, endsBy: null, tickets: [], ...over })
const project = (over: Partial<HomeProject> = {}): HomeProject => ({ id: 'p1', name: 'shop', path: '/home/user/shop', paused: false, at: 5, asks: [], asksMore: 0, asksRead: true, counts: { review: 0, accept: 0, waits: 0 }, run: null, orchestrator: null, live: [], finished: [], results: [], next: [], ...over })
/** As the phone has it. */
const shown = (over: Partial<HomeProject> = {}): HomeProjectShown => {
  const answer = homeWatchShown.output.parse({ version: 1, result: { ok: true, value: { projects: [project(over)] } } })
  if (!answer.result.ok) throw new Error(answer.result.error)
  return answer.result.value.projects[0]!
}
const ASK = { id: 'session:s1:request:r1', verb: 'Answer', kind: 'session-question', title: 'Fix the login', text: 'Which plan?', since: 3, target: { kind: 'session', sessionId: 's1', requestId: 'r1' }, answerHere: true, sent: null } as const
const WAITS = { review: 0, accept: 0, waits: 1 }

describe('the state of a Project', () => {
  it.each([
    ['Waits', { counts: WAITS, run: run({ status: 'stopped' }), live: [chat({ state: 'busy' })] }],
    ['Stopped', { run: run({ status: 'stopped', stoppedByYou: true }), live: [chat({ state: 'busy' })] }],
    ['Works', { run: run() }],
    ['Works', { run: run({ status: 'waiting', waitingFor: 'limits' }) }],
    ['Works', { live: [chat(), chat({ state: 'busy' })] }],
    ['Works', { orchestrator: chat({ kind: 'orchestrator', state: 'busy' }) }],
    ['Quiet', { live: [chat()], orchestrator: chat({ kind: 'orchestrator' }) }],
    ['Quiet', {}],
  ] as const)('%s, by the first rule that holds: %j', (state, facts) => {
    expect(homeState(shown(facts as Partial<HomeProject>))).toBe(state)
  })

  it.each([
    ['busy', 0, true],
    ['starting', 0, true],
    ['idle', 0, false],
    ['idle', 2, true],
    ['needs_permission', 2, false],
    ['closed', 2, false],
    ['error', 0, false],
  ] as const)('a chat that is %s with %d background tasks works: %s', (state, tasks, works) => {
    expect(chatWorks({ state, tasks })).toBe(works)
  })
})

describe('the line about a Project', () => {
  it.each([
    ['Autopilot, Wave 4 of 6 of “returns”', { run: run(), live: [chat({ state: 'busy' })] }],
    ['Autopilot, 3 of 8 ready in “returns”', { run: run({ wave: null, waves: null }) }],
    ['Autopilot in “returns”', { run: run({ wave: null, waves: null, done: 0, total: 0 }) }],
    ['Autopilot', { run: run({ epic: null, wave: null, waves: null, done: 0, total: 0 }) }],
    ['You stopped Autopilot in “returns”', { run: run({ status: 'stopped', stoppedByYou: true }) }],
    ['Autopilot was cut off by a restart in “returns”', { run: run({ status: 'stopped', cutOff: true }) }],
    ['Autopilot stopped in “returns”', { run: run({ status: 'stopped' }) }],
    ['2 chats work', { live: [chat({ state: 'busy' }), chat({ tasks: 1 }), chat()] }],
    ['1 chat works', { orchestrator: chat({ state: 'busy' }), live: [chat()] }],
    ['Last: Release notes 2.4', { finished: [{ epic: 'returns', num: 3, title: 'Refund a card', at: 7, pr: 12 }], results: [{ id: 'card:c1', kind: 'card', title: 'Release notes 2.4', at: 9 }] }],
    ['Last: Refund a card', { finished: [{ epic: 'returns', num: 3, title: 'Refund a card', at: 9, pr: null }], results: [{ id: 'card:c1', kind: 'card', title: 'Release notes 2.4', at: 7 }] }],
    ['', {}],
  ] as const)('%s', (line, facts) => {
    expect(homeLine(shown(facts as unknown as Partial<HomeProject>))).toBe(line)
  })
})

describe('the phone reads an answer of a newer worfy', () => {
  const answer = (one: object): unknown => ({ version: 1, result: { ok: true, value: { projects: [one, project({ id: 'p2' })] } } })

  it('of a computer that does not say whether the Asks were read nobody knows it', () => {
    const { asksRead: _said, ...older } = project()
    const read = homeWatchShown.output.parse(answer(older))
    expect(read.result).toMatchObject({ ok: true, value: { projects: [{ asksRead: false }, { asksRead: true }] } })
  })

  it('an Ask of a kind it does not know is kept with its words, and the others stay whole', () => {
    const strange = { ...ASK, id: 'budget:1', verb: 'Decide', kind: 'budget', title: 'Budget', text: 'Raise it?', target: { kind: 'budget' } }
    const newer = answer({ ...project(), asks: [strange, ASK, { id: 'x' }] })
    // The channel's own schema, which main sends by, refuses the whole answer for it.
    expect(homeWatch.output.safeParse(newer).success).toBe(false)
    const read = homeWatchShown.output.parse(newer)
    expect(read.result).toMatchObject({
      ok: true,
      value: {
        projects: [
          {
            asks: [
              { known: false, id: 'budget:1', title: 'Budget', text: 'Raise it?', since: 3 },
              { ...ASK, known: true },
              { known: false, id: 'x', title: '', text: '', since: null },
            ],
          },
          { id: 'p2' },
        ],
      },
    })
  })

  it('fields it does not know go, and what does not read of a list or a field costs only itself', () => {
    const newer = answer({
      ...project(),
      mood: 'good',
      counts: 'many',
      run: { ...run(), waitingFor: 'the moon', forecast: 1, tickets: [{ num: 1, title: 'One', state: 'work', by: 'x' }, { num: 2, title: 'Two', state: 'melted' }] },
      orchestrator: { nodeId: 7 },
      live: [{ ...chat(), state: 'dreaming', colour: 'red' }, { title: 'no Node' }, chat({ nodeId: 'n2', state: 'busy' })],
      finished: [{ epic: 'returns' }],
      results: [{ id: 'song:1', kind: 'song', title: 'Anthem', at: 4 }],
      next: 'soon',
    })
    const read = homeWatchShown.output.parse(newer)
    if (!read.result.ok) throw new Error(read.result.error)
    const [first] = read.result.value.projects
    expect(first).toEqual({
      ...project(),
      run: { ...run(), waitingFor: 'the moon', tickets: [{ num: 1, title: 'One', state: 'work' }] },
      live: [chat(), chat({ nodeId: 'n2', state: 'busy' })],
      results: [{ id: 'song:1', kind: 'song', title: 'Anthem', at: 4 }],
    })
  })

  it('an answer whose Project has no id is refused whole: a patch names Projects by their place', () => {
    expect(homeWatchShown.output.safeParse(answer({ name: 'shop' })).success).toBe(false)
  })

  it('an event of only what changed joins the answer before, and one of another answer says so', () => {
    const before = [shown(), { ...shown(), id: 'p2' }]
    const event = homePushedShown.payload.parse({ version: 2, since: 1, patch: { projects: [1, { ...project({ id: 'p3' }), asks: [{ ...ASK, kind: 'budget' }] }] } })
    if (!('patch' in event)) throw new Error('not a patch')
    expect(patchedHome({ projects: before }, event.patch)?.projects.map(({ id, asks }) => [id, asks.length])).toEqual([
      ['p2', 0],
      ['p3', 1],
    ])
    expect(patchedHome({ projects: before }, { projects: [2] })).toBeNull()
  })
})

describe('the patch of an answer', () => {
  it('has the Projects that changed, the others by their place, and makes the new answer of the one before', () => {
    const [a, b, c] = [project({ id: 'a' }), project({ id: 'b' }), project({ id: 'c' })]
    const changed = { ...b, at: 9 }
    const [before, after] = [{ projects: [a, b, c] }, { projects: [c, a, changed] }]
    const patch = homePatchOf(before, after)
    expect(patch).toEqual({ projects: [2, 0, changed] })
    expect(patchedHome(before, patch)).toEqual(after)
    expect(homePushed.payload.safeParse({ version: 2, since: 1, patch }).success).toBe(true)
  })
})
