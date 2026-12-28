// The rules of the Scoping screen (worfy-jira ticket 09, src/shared/jira/plan-state.ts): where a story stands, what moves the
// size of the epic and what does not, which answers still count after another Research, and the words made of all this.
import { describe, expect, it } from 'vitest'
import {
  answerTo,
  askedOnce,
  blockText,
  decided,
  decisionsSchema,
  differences,
  earlierAnswers,
  leftOutText,
  MAX_OWN_ANSWER,
  NO_DECISIONS,
  partsOfStoryId,
  planChangeSchema,
  planOf,
  readyText,
  SHIFT_LINES,
  storyName,
  takeProposed,
  teamCount,
  teamText,
  verdictText,
  withAnswers,
  type Decisions,
  type Plan,
  type PlanAnswer,
  type StoriesNow,
} from '../../src/shared/jira/plan-state'
import type { Research, ScopingAction, ScopingQuestion } from '../../src/shared/jira/scoping'

type Story = Research['stories'][number]
const story = (key: string, more: Partial<Story> = {}): Story => ({ key, title: `Title of ${key}`, size: 'M', after: [], empty: false, where: '', note: '', ...more })
/** A question with a proposed answer that does `counted` and another one that does `actions`. */
const question = (id: string, about: string[], actions: ScopingAction[] = [], counted: ScopingAction[] = []): ScopingQuestion => ({
  id,
  title: `Title ${id}`,
  text: `Text of ${id}?`,
  why: `Why ${id}.`,
  where: '',
  about,
  options: [
    { text: 'Proposed', consequence: '', basis: '', proposed: true, actions: counted },
    { text: 'Another', consequence: '', basis: '', actions },
  ],
})
const researched = (stories: Story[], questions: ScopingQuestion[] = [], more: Partial<Research> = {}): Research => ({
  madeAt: '2026-12-28T10:00:00.000Z',
  outcome: '',
  epic: { tickets: { low: 4, high: 9 }, lines: { low: 1000, high: 2000 }, basis: '' },
  tests: null,
  questions,
  stories,
  similar: [],
  risks: [],
  contradictions: [],
  notRead: [],
  assumptions: [],
  topics: {} as Research['topics'],
  ...more,
})
const option = (text: string): PlanAnswer => ({ kind: 'option', text })
const TEAM: PlanAnswer = { kind: 'team' }
const answer = (research: Research, answers: Record<string, PlanAnswer>, from: Decisions = NO_DECISIONS): Decisions => {
  const next = decided(from, research, { do: 'answer', answers: Object.entries(answers).map(([id, given]) => ({ question: id, answer: given })) })
  if (next === null) throw new Error('refused')
  // What is kept can be read again.
  expect(decisionsSchema.parse(JSON.parse(JSON.stringify(next)))).toEqual(next)
  return next
}
/** The answers beside `asked`, among the `others` of the Research. */
const earlier = (decisions: Decisions, asked: ScopingQuestion, others: ScopingQuestion[] = []) => earlierAnswers(decisions, asked, [asked, ...others]).map((each) => ({ asked: each.asked, answer: each.answer }))
const leave = (research: Research, id: string, out = true, from: Decisions = NO_DECISIONS): Decisions => decided(from, research, { do: 'leave', story: id, out })!
const NOW: StoriesNow = { closed: new Set(), taken: new Map() }
const plan = (research: Research, decisions: Decisions = NO_DECISIONS, now: Partial<StoriesNow> = {}): Plan => planOf(research, decisions, { ...NOW, ...now })
/** Each story with its place and what is in its way, as the screen says it. */
const places = ({ stories }: Plan) => Object.fromEntries(stories.map(({ key, title, state, blocks, left }) => [key ?? title, [state, ...blocks.map(blockText), ...(left === null ? [] : [leftOutText(left)])].join(': ')]))
const range = ({ size: { low, high, rough } }: Plan) => [low, high, rough]

describe('where a story stands', () => {
  it('waits while a question about it has no answer, and can start with one', () => {
    const research = researched([story('ST-1'), story('ST-2')], [question('q1', ['ST-1']), question('q2', ['ST-1'])])
    expect(places(plan(research))).toEqual({ 'ST-1': 'waits: question 1: question 2', 'ST-2': 'start' })
    const one = answer(research, { q1: option('Proposed') })
    expect(places(plan(research, one))['ST-1']).toBe('waits: question 2')
    expect(places(plan(research, answer(research, { q2: { kind: 'other', text: 'Both of them.' } }, one)))['ST-1']).toBe('start')
  })

  it('waits for the team, for something outside, and when Jira says nothing of it and no question holds it', () => {
    const wait: ScopingAction = { do: 'wait_for', story: 'ST-2', event: 'The release of the library.' }
    const research = researched([story('ST-1'), story('ST-2'), story('ST-3', { empty: true }), story('ST-4', { empty: true })], [question('q1', ['ST-1']), question('q2', ['ST-2'], [wait]), question('q3', ['ST-4'])])
    const decisions = answer(research, { q1: TEAM, q2: option('Another'), q3: option('Proposed') })
    expect(places(plan(research, decisions))).toEqual({ 'ST-1': 'waits: team: Title q1', 'ST-2': 'waits: waits for the release of the library', 'ST-3': 'waits: empty in Jira', 'ST-4': 'start' })
  })

  it('waits when one that goes first cannot start, or is left out; it says so when nothing else stands in the way', () => {
    const research = researched([story('ST-1'), story('ST-2', { after: ['ST-1'] }), story('ST-3', { after: ['ST-2'] }), story('ST-4', { after: ['ST-1'] })], [question('q1', ['ST-1', 'ST-4'])])
    expect(places(plan(research))).toEqual({ 'ST-1': 'waits: question 1', 'ST-2': 'waits: after ST-1', 'ST-3': 'waits: after ST-2', 'ST-4': 'waits: question 1' })
    const decisions = answer(research, { q1: option('Proposed') })
    expect(Object.values(places(plan(research, decisions)))).toEqual(['start', 'start', 'start', 'start'])
    const without = plan(research, leave(research, 'ST-1', true, decisions))
    expect(places(without)).toEqual({ 'ST-1': 'out: by you', 'ST-2': 'waits: after ST-1', 'ST-3': 'waits: after ST-2', 'ST-4': 'waits: after ST-1' })
    expect(without.stories.map(({ blocks: [block] }) => (block?.kind === 'after' ? block.out : null))).toEqual([null, true, false, true])
  })

  it('stories that go after each other all wait, each names the one before it, and none is lost; those behind them wait too', () => {
    const research = researched([story('ST-1', { after: ['ST-3'] }), story('ST-2', { after: ['ST-1'] }), story('ST-3', { after: ['ST-2'] }), story('ST-4', { after: ['ST-3'] }), story('ST-5')])
    const circle = plan(research)
    expect(places(circle)).toEqual({ 'ST-1': 'waits: after ST-3', 'ST-2': 'waits: after ST-1', 'ST-3': 'waits: after ST-2', 'ST-4': 'waits: after ST-3', 'ST-5': 'start' })
    expect(circle.stories.map((each) => each.circle)).toEqual([true, true, true, false, false])
    // Taken out of the plan, one of them stands in Left out, and the circle is no more.
    const cut = plan(research, leave(research, 'ST-2'))
    expect(cut.stories.map(({ state, circle }) => [state, circle])).toEqual([['waits', false], ['out', false], ['waits', false], ['waits', false], ['start', false]])
    // The rule of a pair, on many stories at once.
    const many = Array.from({ length: 200 }, (_, at) => story(`ST-${at + 1}`, { after: Array.from({ length: 200 }, (__, other) => `ST-${other + 1}`).filter((key) => key !== `ST-${at + 1}`) }))
    expect(plan(researched(many)).stories.every(({ state, circle }) => state === 'waits' && circle)).toBe(true)
  })

  it('one that is closed in Jira, or taken into another Epic, is left out, waits for nothing and holds nothing up', () => {
    const research = researched([story('ST-1'), story('ST-2', { after: ['ST-1'] }), story('ST-3', { empty: true }), story('ST-4', { after: ['ST-3'] })], [question('q1', ['ST-1']), question('q2', ['ST-3', 'ST-4'])])
    const now = { closed: new Set(['ST-1']), taken: new Map([['ST-3', 'shop-export']]) }
    const before = plan(research, NO_DECISIONS, now)
    expect(places(before)).toEqual({ 'ST-1': 'out: closed in Jira', 'ST-2': 'start', 'ST-3': 'out: in the Epic shop-export', 'ST-4': 'waits: question 2' })
    expect(before.questions.map(({ holds }) => holds)).toEqual([[], ['ST-4']])
    expect(verdictText(before)).toBe('1 answer away from a plan')
    const after = plan(research, answer(research, { q2: option('Proposed') }), now)
    expect(verdictText(after)).toBe('Ready to plan: 2 stories')
    expect(readyText(after)).toBe('2 stories: 2 M')
  })

  it('an answer takes a story out, and the person does; a closed one stays closed, and an answer comes before the person', () => {
    const research = researched([story('ST-1'), story('ST-2')], [question('q1', ['ST-1'], [{ do: 'leave_out', story: 'ST-1' }])])
    const decisions = answer(research, { q1: option('Another') }, leave(research, 'ST-2'))
    expect(places(plan(research, decisions))).toEqual({ 'ST-1': 'out: by the answer to question 1', 'ST-2': 'out: by you' })
    expect(places(plan(research, leave(research, 'ST-1', true, decisions)))['ST-1']).toBe('out: by the answer to question 1')
    expect(places(plan(research, decisions, { closed: new Set(['ST-1', 'ST-2']) }))).toEqual({ 'ST-1': 'out: closed in Jira', 'ST-2': 'out: closed in Jira' })
    expect(places(plan(research, leave(research, 'ST-2', false, decisions)))['ST-2']).toBe('start')
  })

  it('an answer adds a story that Jira does not have, and gives another one another class', () => {
    const actions: ScopingAction[] = [{ do: 'add_story', title: 'A page for old files', size: 'S', after: ['ST-2'] }, { do: 'set_size', story: 'ST-1', size: 'L' }]
    const research = researched([story('ST-1'), story('ST-2')], [question('q1', ['ST-1'], actions), question('q2', ['ST-2'])])
    const [first, , added] = plan(research, answer(research, { q1: option('Another') })).stories
    expect(first).toMatchObject({ size: 'L', was: 'M' })
    expect(added).toMatchObject({ key: null, title: 'A page for old files', size: 'S', was: null, state: 'waits', blocks: [{ kind: 'after', story: 'ST-2' }] })
    expect(plan(research, answer(research, { q1: option('Proposed') })).stories).toHaveLength(2)
    // It can be left out as any other.
    const without = leave(research, added!.id, true, answer(research, { q1: option('Another') }))
    expect(plan(research, without).stories[2]).toMatchObject({ state: 'out', left: { by: 'person' } })
  })

  it('a question without a story holds nothing, and is no answer the plan waits for', () => {
    const none = question('q1', [])
    const flagged: ScopingQuestion = { ...question('q2', ['ST-1']), options: [], flagged: true }
    const research = researched([story('ST-1')], [none, flagged])
    expect(plan(research)).toMatchObject({ open: 0, questions: [{ holds: [] }, { holds: [] }], stories: [{ state: 'start' }] })
    expect(verdictText(plan(research))).toBe('Ready to plan: 1 story')
    // One whose stories are all left out holds nothing any more.
    const held = researched([story('ST-1'), story('ST-2')], [question('q1', ['ST-1'])])
    expect(plan(held).open).toBe(1)
    expect(plan(held, leave(held, 'ST-1')).open).toBe(0)
  })
})

describe('the size', () => {
  const add: ScopingAction = { do: 'add_story', title: 'One more', size: 'M', after: [] }
  const moved = (actions: ScopingAction[], { proposed = false, more = {} }: { proposed?: boolean; more?: Partial<Research> } = {}) => {
    const research = researched([story('ST-1'), story('ST-2', { size: 'XL' })], [question('q1', ['ST-1'], proposed ? [] : actions, proposed ? actions : [])], more)
    return range(plan(research, answer(research, { q1: option(proposed ? 'Proposed' : 'Another') })))
  }
  const BASE = [1000, 4000, false]

  it('is the range of the whole epic, and a proposed answer does not move it: it was counted', () => {
    expect(range(plan(researched([story('ST-1')])))).toEqual(BASE)
    for (const action of [add, { do: 'set_size', story: 'ST-1', size: 'L' }, { do: 'leave_out', story: 'ST-1' }] as const) expect(moved([action], { proposed: true })).toEqual(BASE)
  })

  it('the same three things of another answer move it by the classes', () => {
    expect(moved([add])).toEqual([1100, 4300, true])
    expect(moved([{ do: 'set_size', story: 'ST-1', size: 'L' }])).toEqual([1200, 4700, true])
    expect(moved([{ do: 'leave_out', story: 'ST-1' }])).toEqual([900, 3700, true])
    expect(moved([{ do: 'set_size', story: 'ST-2', size: 'S' }])).toEqual([0, 2100, true])
    expect(SHIFT_LINES.XL).toEqual({ low: 1000, high: 2000 })
    // Taken out, its class does not matter; and to the class it has, nothing changes.
    expect(moved([{ do: 'set_size', story: 'ST-1', size: 'XL' }, { do: 'leave_out', story: 'ST-1' }])).toEqual([900, 3700, true])
    expect(moved([{ do: 'set_size', story: 'ST-1', size: 'M' }])).toEqual(BASE)
  })

  it('to wait for something, an action it does not know, and every other answer do not move it', () => {
    expect(moved([{ do: 'wait_for', story: 'ST-1', event: 'The release.' }])).toEqual(BASE)
    expect(moved([{ do: 'shift_epic', story: 'ST-1', size: 'XL', title: 'x', after: [] } as unknown as ScopingAction])).toEqual(BASE)
    const research = researched([story('ST-1')], [question('q1', ['ST-1'], [add])])
    for (const given of [TEAM, { kind: 'other', text: 'Another' }] as const) expect(range(plan(research, answer(research, { q1: given })))).toEqual(BASE)
  })

  it('a story the person takes out, or in, does not move it, also one that an answer added', () => {
    const research = researched([story('ST-1')], [question('q1', [], [add])])
    expect(range(plan(research, leave(research, 'ST-1')))).toEqual(BASE)
    const added = answer(research, { q1: option('Another') })
    const id = plan(research, added).stories[1]!.id
    expect(range(plan(research, leave(research, id, true, added)))).toEqual([1100, 4300, true])
  })

  it('is rough once the person passes over a proposed answer that does something: it is counted in the range, and nobody knows with how much', () => {
    const size: ScopingAction = { do: 'set_size', story: 'ST-1', size: 'L' }
    const out: ScopingAction = { do: 'leave_out', story: 'ST-1' }
    const passed = (counted: ScopingAction, given: PlanAnswer, closed: string[] = []) => {
      const research = researched([story('ST-1')], [question('q1', ['ST-1'], [], [counted])])
      return range(plan(research, answer(research, { q1: given }), { closed: new Set(closed) }))
    }
    for (const counted of [add, size, out]) expect(passed(counted, option('Another'))).toEqual([1000, 4000, true])
    for (const given of [option('Proposed'), TEAM]) expect(passed(add, given)).toEqual(BASE)
    expect(passed({ do: 'wait_for', story: 'ST-1', event: 'The release.' }, option('Another'))).toEqual(BASE)
    for (const counted of [size, out]) expect(passed(counted, option('Another'), ['ST-1'])).toEqual(BASE)
  })

  it('the lower bound is not below nothing, and what was moved is still no one number', () => {
    expect(moved([{ do: 'leave_out', story: 'ST-1' }, { do: 'leave_out', story: 'ST-2' }], { more: { epic: { tickets: { low: 1, high: 2 }, lines: { low: 200, high: 300 }, basis: '' } } })).toEqual([0, 100, true])
  })

  it('two answers about one story count once, a story that a proposed answer takes out was not in it, and a closed one is done', () => {
    const big: ScopingAction = { do: 'set_size', story: 'ST-1', size: 'L' }
    const twice = researched([story('ST-1')], [question('q1', [], [big]), question('q2', [], [big])])
    expect(range(plan(twice, answer(twice, { q1: option('Another'), q2: option('Another') })))).toEqual([1200, 4700, true])
    const gone = researched([story('ST-1')], [question('q1', [], [big]), question('q2', [], [], [{ do: 'leave_out', story: 'ST-1' }])])
    expect(range(plan(gone, answer(gone, { q1: option('Another'), q2: option('Proposed') })))).toEqual(BASE)
    expect(range(plan(twice, answer(twice, { q1: option('Another') }), { closed: new Set(['ST-1']) }))).toEqual(BASE)
  })

  it('is rounded, and its end is past every answer and every past change, and does not move', () => {
    const more = { epic: { tickets: { low: 1, high: 2 }, lines: { low: 43, high: 612 }, basis: '' }, similar: [{ commit: 'a1b2c3d', title: '', source: 5000, why: '' }] }
    const research = researched([story('ST-1')], [question('q1', [], [add])], more)
    expect(plan(research).size).toEqual({ low: 45, high: 1220, rough: false, end: 5000 })
    const near = { ...research, similar: [] }
    expect(plan(near).size.end).toBe(1524)
    expect(plan(near, answer(near, { q1: option('Another') })).size).toEqual({ low: 140, high: 1520, rough: true, end: 1524 })
  })
})

describe('a Research made again', () => {
  const out: ScopingAction = { do: 'leave_out', story: 'ST-1' }
  const more: ScopingAction = { do: 'add_story', title: 'One more', size: 'M', after: ['ST-2', 'ST-3'] }
  const wait: ScopingAction = { do: 'wait_for', story: 'ST-2', event: 'The release.' }
  const large: ScopingAction = { do: 'set_size', story: 'ST-2', size: 'L' }
  const ALL = [large, out, more, wait]
  const before = researched([story('ST-1'), story('ST-2'), story('ST-3')], [question('q1', ['ST-1'], ALL), question('q2', [])])
  const told = answer(before, { q1: option('Another'), q2: option('Another') })
  /** What the model says now: of the answer nothing, but for the class of the story. */
  const made = (questions: ScopingQuestion[], stories = [story('ST-1'), story('ST-2', { size: 'L' }), story('ST-3')]) => researched(stories, questions)
  const again = (research: Research, { was = told, now = was }: { was?: Decisions; now?: Decisions } = {}) => {
    const { research: next, decisions } = withAnswers(research, before.questions, was, now)
    return { next, decisions, plan: plan(next, decisions) }
  }
  const HELD = { 'ST-1': 'out: by the answer to question 1', 'ST-2': 'waits: waits for the release', 'ST-3': 'start', 'One more': 'waits: after ST-2' }

  it('what a chosen answer does stays, whatever the model says of it now: it is the proposed one, and moves no range', () => {
    expect(places(plan(before, told))).toEqual(HELD)
    for (const says of [[], [{ do: 'leave_out', story: 'ST-3' }], [{ ...more, title: 'Another story' }]] as ScopingAction[][]) {
      const { next, plan: now } = again(made([question('q1', ['ST-1'], says), question('q2', [])]))
      expect(places(now)).toEqual(HELD)
      expect(range(now)).toEqual([1000, 4000, false])
      expect(next.questions[0]!.options.map(({ text, proposed }) => [text, proposed])).toEqual([['Proposed', undefined], ['Another', true]])
      // Once more it is the same.
      expect(places(plan(withAnswers(made([question('q1', ['ST-1'])]), next.questions, told, told).research, told))).toEqual(HELD)
    }
  })

  it('the class is not carried: the story has it, and the model may say another one', () => {
    const [first] = again(made([question('q1', ['ST-1'])], [story('ST-1'), story('ST-2', { size: 'S' }), story('ST-3')])).plan.questions
    expect(first!.question.options[1]!.actions).toEqual([out, more, wait])
    expect(again(made([question('q1', ['ST-1'], [large])], [story('ST-1'), story('ST-2', { size: 'S' }), story('ST-3')])).plan.stories[1]).toMatchObject({ was: 'S', size: 'L' })
  })

  it('a question with such an answer stays when the model does not ask it again; one whose answer does nothing goes', () => {
    const { next, plan: now } = again(made([question('q3', [])]))
    expect(next.questions.map(({ id }) => id)).toEqual(['q1', 'q3'])
    expect(places(now)).toEqual(HELD)
    expect(range(now)).toEqual([1000, 4000, false])
    // Only its class: that is in the story now.
    const sized = researched(before.stories, [question('q1', ['ST-1'], [large])])
    expect(withAnswers(made([]), sized.questions, told, told).research.questions).toEqual([])
    for (const given of [TEAM, option('Proposed')]) expect(again(made([]), { was: answer(before, { q1: given }) }).next.questions).toEqual([])
  })

  const own = (text: string): PlanAnswer => ({ kind: 'other', text })

  it('a question answered in own words stays when the model does not ask it again: the answer counts, and it says whether Research had it', () => {
    const was = answer(before, { q1: own('Both.') })
    const { next, decisions, plan: now } = again(made([question('q3', [])]), { was })
    expect(next.questions.map(({ id, taken }) => [id, taken])).toEqual([['q1', 'Both.'], ['q3', undefined]])
    expect(answerTo(decisions, next.questions[0]!)).toEqual(own('Both.'))
    expect(places(now)).toEqual({ 'ST-1': 'start', 'ST-2': 'start', 'ST-3': 'start' })
    // Each option does what it did: the person may still choose one.
    expect(next.questions[0]!.options).toEqual(before.questions[0]!.options)
    // Other words, or the first ones, were written while it ran.
    expect(again(made([]), { was, now: answer(before, { q1: own('Neither.') }) }).next.questions.map(({ taken }) => taken)).toEqual(['Both.'])
    expect(again(made([]), { was: NO_DECISIONS, now: was }).next.questions.map(({ taken }) => taken)).toEqual([undefined])
    // And again, until the person takes the words back.
    const third = withAnswers(made([]), next.questions, decisions, decisions)
    expect(third.research.questions.map(({ id, taken }) => [id, taken])).toEqual([['q1', 'Both.']])
    const back = answer(third.research, { q1: TEAM }, third.decisions)
    expect(withAnswers(made([]), third.research.questions, back, back).research.questions).toEqual([])
    // A story of it that left takes nothing away.
    const gone = again(made([], [story('ST-2')]), { was })
    expect(answerTo(gone.decisions, gone.next.questions[0]!)).toEqual(own('Both.'))
  })

  it('so does one of the Reader; not when the text asks about the same story in other words now, or the story left', () => {
    const flag = (id: string, about: string[], text: string): ScopingQuestion => ({ ...question(id, about), text, options: [], flagged: true })
    const [checks, review, whole] = [flag('q1', ['ST-1'], 'May the checks go?'), flag('q2', ['ST-1'], 'May the review go?'), flag('q3', [], 'May all of it go?')]
    const read = researched([story('ST-1'), story('ST-2')], [checks, review, whole])
    const given = answer(read, { q1: TEAM, q2: own('It stays.'), q3: own('No.') })
    const now = (questions: ScopingQuestion[], stories = read.stories) => withAnswers(made(questions, stories), read.questions, given, given)
    expect(now([]).research.questions.map(({ id, taken }) => [id, taken])).toEqual([['q2', 'It stays.'], ['q3', 'No.']])
    expect(now([checks]).research.questions.map(({ id }) => id)).toEqual(['q1', 'q2', 'q3'])
    const changed = now([flag('q1', ['ST-1'], 'May the review go for small changes?')])
    expect(changed.research.questions.map(({ id }) => id)).toEqual(['q1', 'q3'])
    expect(earlierAnswers(changed.decisions, changed.research.questions[0]!, changed.research.questions).map((each) => each.answer)).toEqual([TEAM, own('It stays.')])
    expect(now([], [story('ST-2')]).research.questions.map(({ id }) => id)).toEqual(['q3'])
  })

  it('an action whose story is gone does nothing and is kept; the answer about a story that is gone counts for what is left', () => {
    const { next, plan: now } = again(made([question('q1', ['ST-1'])], [story('ST-1'), story('ST-3')]))
    expect(next.questions[0]!.options[1]!.actions).toEqual(ALL)
    expect(now.stories.at(-1)!.after).toEqual(['ST-3'])
    expect(places(now)).toEqual({ 'ST-1': 'out: by the answer to question 1', 'ST-3': 'start', 'One more': 'start' })
    const without = again(made([], [story('ST-2'), story('ST-3')]))
    expect(without.next.questions.map(({ id, about }) => [id, about])).toEqual([['q1', []]])
    expect(answerTo(without.decisions, without.next.questions[0]!)).toEqual(option('Another'))
    expect(places(without.plan)).toEqual({ 'ST-2': 'waits: waits for the release', 'ST-3': 'start', 'One more': 'waits: after ST-2' })
  })

  it('a story left the epic: the answer goes on counting for those that stay, whether the model asks again or not', () => {
    const wide = researched([story('ST-1'), story('ST-2'), story('ST-3')], [question('q1', ['ST-1', 'ST-2', 'ST-3'], [more]), question('q2', ['ST-2'])])
    const stay = [story('ST-1'), story('ST-3')]
    for (const given of [option('Another'), option('Proposed'), TEAM, { kind: 'other', text: 'Both.' }] as const) {
      const decisions = answer(wide, { q1: given })
      const back = withAnswers(made([question('q1', ['ST-3', 'ST-1'])], stay), wide.questions, decisions, decisions)
      expect(answerTo(back.decisions, back.research.questions[0]!)).toEqual(given)
      expect(plan(back.research, back.decisions).open).toBe(0)
    }
    const decisions = answer(wide, { q1: option('Another') })
    const gone = withAnswers(made([], stay), wide.questions, decisions, decisions)
    expect(gone.research.questions.map(({ id, about }) => [id, about])).toEqual([['q1', ['ST-1', 'ST-3']]])
    expect(places(plan(gone.research, gone.decisions))).toEqual({ 'ST-1': 'start', 'ST-3': 'start', 'One more': 'start' })
    // The model was told of the answer: it is the proposed one, and moves no range, whether it was asked again or not.
    const asked = withAnswers(made([question('q1', ['ST-1', 'ST-3'])], stay), wide.questions, decisions, decisions)
    for (const { research: next, decisions: now } of [gone, asked]) {
      expect(next.questions[0]!.options.map(({ proposed }) => proposed)).toEqual([undefined, true])
      expect(range(plan(next, now))).toEqual([1000, 4000, false])
    }
    // Nothing left: the answers are as they were, the number too.
    expect(withAnswers(made([question('q1', ['ST-1', 'ST-2', 'ST-3'])]), wide.questions, decisions, decisions).decisions).toEqual(decisions)
  })

  it('a story that left and came back is left out, waits and has its class as the person decided, though the model repeats the question without a word of it', () => {
    const others: ScopingAction[] = [{ do: 'leave_out', story: 'ST-2' }, { do: 'wait_for', story: 'ST-3', event: 'The release.' }]
    const wide = researched([story('ST-1'), story('ST-2'), story('ST-3')], [question('q1', ['ST-1'], others)])
    const decisions = answer(wide, { q1: option('Another') })
    for (const questions of [[question('q1', ['ST-1'])], []]) {
      const gone = withAnswers(made(questions, [story('ST-1')]), wide.questions, decisions, decisions)
      expect(places(plan(gone.research, gone.decisions))).toEqual({ 'ST-1': 'start' })
      expect(range(plan(gone.research, gone.decisions))).toEqual([1000, 4000, false])
      const back = withAnswers(made(questions, before.stories), gone.research.questions, gone.decisions, gone.decisions)
      expect(places(plan(back.research, back.decisions))).toEqual({ 'ST-1': 'start', 'ST-2': 'out: by the answer to question 1', 'ST-3': 'waits: waits for the release' })
    }
    // One the model was not told of keeps the class too.
    const sized = researched([story('ST-1'), story('ST-2')], [question('q1', ['ST-1'], [large])])
    const chosen = answer(sized, { q1: option('Another') })
    const gone = withAnswers(made([question('q1', ['ST-1'])], [story('ST-1')]), sized.questions, chosen, chosen)
    expect(gone.research.questions[0]!.options[1]!.actions).toEqual([large])
    // What another answer than the proposed one passes over is nothing when its story is gone.
    const passed = researched([story('ST-1')], [question('q1', [], [], [out, large].map((action) => ({ ...action, story: 'ST-2' }) as ScopingAction))])
    expect(range(plan(passed, answer(passed, { q1: option('Another') })))).toEqual([1000, 4000, false])
  })

  it('of two questions that ask the same the one that was answered last stays, else the first; the other does not come back', () => {
    const twin = (id: string): ScopingQuestion => ({ ...question(id, ['ST-1'], [more]), title: 'T', text: 'The same?' })
    const twice = researched(before.stories, [twin('q1'), twin('q5'), question('q7', ['ST-1'])])
    const ids = (decisions: Decisions) => askedOnce(twice.questions, decisions).map(({ id }) => id)
    expect(ids(NO_DECISIONS)).toEqual(['q1', 'q7'])
    const second = answer(twice, { q5: option('Another') })
    expect(ids(second)).toEqual(['q5', 'q7'])
    const both = answer(twice, { q1: option('Another') }, second)
    expect(ids(both)).toEqual(['q1', 'q7'])
    // Both add the story: from now on it stands there once.
    for (const questions of [[], [twin('q1')]]) expect(plan(withAnswers(made(questions), twice.questions, both, both).research, both).stories.map(({ key, title }) => key ?? title)).toEqual(['ST-1', 'ST-2', 'ST-3', 'One more'])
  })

  it('the model itself changed the stories: the question is open again, also when one left the epic at the same time or later', () => {
    const wide = researched([story('ST-1'), story('ST-2'), story('ST-3')], [question('q1', ['ST-1', 'ST-2', 'ST-3'])])
    const decisions = answer(wide, { q1: option('Another') })
    const open = (made_: Research, last = wide.questions, by = decisions) => {
      const back = withAnswers(made_, last, by, by)
      expect(answerTo(back.decisions, back.research.questions[0]!)).toBeNull()
      expect(earlier(back.decisions, back.research.questions[0]!)).toEqual([{ asked: 'Text of q1?', answer: option('Another') }])
      return back
    }
    open(made([question('q1', ['ST-1', 'ST-2'])]))
    open(made([question('q1', ['ST-1'])], [story('ST-1'), story('ST-3')]))
    open(made([question('q1', ['ST-1', 'ST-4'])], [story('ST-1'), story('ST-3'), story('ST-4')]))
    // It is not closed by a story that leaves afterwards: the person did not see it so.
    const narrowed = open(made([question('q1', ['ST-1', 'ST-2'])]))
    open(made([question('q1', ['ST-1', 'ST-2'])], [story('ST-1'), story('ST-2')]), narrowed.research.questions, narrowed.decisions)
  })

  it('a question that changed takes nothing along: its answer does not count', () => {
    const { next, plan: now } = again(made([question('q1', ['ST-1', 'ST-3'])]))
    expect(next.questions[0]!.options.map(({ proposed, actions }) => [proposed, actions])).toEqual([[true, []], [undefined, []]])
    expect(places(now)['ST-1']).toBe('waits: question 1')
  })

  it('an answer given while Research ran was not counted by it: all it does stays, and it moves the range', () => {
    const { next, plan: now } = again(made([question('q1', ['ST-1'])], before.stories), { was: NO_DECISIONS, now: told })
    expect(next.questions[0]!.options.map(({ proposed, actions }) => [proposed, actions])).toEqual([[true, []], [undefined, ALL]])
    expect(places(now)).toEqual(HELD)
    expect(range(now)).toEqual(range(plan(before, told)))
    expect(again(made([]), { was: NO_DECISIONS, now: told }).next.questions[0]!.options[1]!.actions).toEqual(ALL)
    // Another one than Research was told: the first is the counted one, and keeps what it does for a way back.
    const back = again(made([question('q1', ['ST-1'])]), { now: answer(before, { q1: option('Proposed') }, told) })
    expect(back.next.questions[0]!.options.map(({ proposed, actions }) => [proposed, actions])).toEqual([[undefined, []], [true, [out, more, wait]]])
    expect(back.plan.size.rough).toBe(true)
  })

  it('a story it added keeps its name in the plan: one the person left out stays out', () => {
    const { id } = plan(before, told).stories[3]!
    expect(storyName(before, id)).toBe('One more')
    const without = leave(before, id, true, told)
    expect(places(again(made([question('q1', ['ST-1'])]), { was: without }).plan)['One more']).toBe('out: by you')
  })
})

describe('the answers', () => {
  const research = researched([story('ST-1'), story('ST-2')], [question('q1', ['ST-1']), question('q2', ['ST-2'])])

  it('one counts as long as the question has its id, its stories and its options; else the question is open, and the answer stands beside it', () => {
    const decisions = answer(research, { q1: option('Another') })
    const asked = research.questions[0]!
    const [first, second] = asked.options
    expect(answerTo(decisions, { ...asked, text: 'In other words?', why: '', title: '', options: [second!, { ...first!, consequence: 'Other.' }] })).toEqual(option('Another'))
    for (const other of [{ ...asked, id: 'q9' }, { ...asked, about: ['ST-1', 'ST-2'] }, { ...asked, options: [first!, { ...second!, text: 'Another one' }] }, { ...asked, options: [first!, second!, { ...second!, text: 'A third' }] }]) {
      expect(answerTo(decisions, other)).toBeNull()
      expect(earlier(decisions, other)).toEqual(other.id === 'q9' ? [] : [{ asked: 'Text of q1?', answer: option('Another') }])
    }
    expect(earlier(decisions, asked)).toEqual([])
    // Without options its words are all there is of it.
    const flagged: ScopingQuestion = { ...asked, options: [], flagged: true }
    const own = answer({ ...research, questions: [flagged] }, { q1: TEAM })
    expect(answerTo(own, flagged)).toEqual(TEAM)
    expect(answerTo(own, { ...flagged, text: 'Another text?' })).toBeNull()
    expect(earlier(own, { ...flagged, text: 'Another text?' })).toEqual([{ asked: 'Text of q1?', answer: TEAM }])
  })

  it('beside a question of the Reader that changed stand the answers to all it asked about the story, but for those that still count', () => {
    const flag = (id: string, about: string[], text: string): ScopingQuestion => ({ ...question(id, about), text, options: [], flagged: true })
    const [checks, review] = [flag('q1', ['ST-1'], 'May the checks go?'), flag('q2', ['ST-1'], 'May the review go?')]
    // One without options that is not the Reader's is another matter, and so are one of another story and one of the whole epic.
    const others = [{ ...question('q3', ['ST-1']), options: [] }, flag('q4', ['ST-2'], 'May the log go?'), flag('q5', [], 'May all of it go?')]
    const before = { ...research, questions: [checks, review, ...others] }
    const given = answer(before, { q1: TEAM, q2: { kind: 'other', text: 'No, it stays.' }, q3: TEAM, q4: TEAM, q5: TEAM })
    // The first is gone and the second is in other words: it took the id of the first.
    const changed = flag('q1', ['ST-1'], 'May the review go for small changes?')
    const both = [{ asked: 'May the checks go?', answer: TEAM }, { asked: 'May the review go?', answer: { kind: 'other', text: 'No, it stays.' } }]
    expect(earlier(given, changed)).toEqual(both)
    // One that is still asked has its own answer, and that is not shown at another one.
    expect(earlier(given, flag('q2', ['ST-1'], 'May the review go for small changes?'), [checks])).toEqual(both.slice(1))
    expect(earlier(given, checks, [flag('q2', ['ST-1'], 'Other words?')])).toEqual([])
    // Another answer takes neither away; one to the question itself takes both.
    const after = { ...research, questions: [changed, question('q6', ['ST-2'])] }
    const next = answer(after, { q6: option('Proposed') }, given)
    expect(earlier(next, changed)).toEqual(both)
    expect(next.answers.map(({ question: id }) => id)).toEqual(['q1', 'q2', 'q6'])
    expect(answer(after, { q1: TEAM }, next).answers.map(({ question: id }) => id)).toEqual(['q6', 'q1'])
  })

  it('the answer to the Reader about a story that left the epic does not turn up at its question about the whole epic', () => {
    const flag = (id: string, about: string[], text: string): ScopingQuestion => ({ ...question(id, about), text, options: [], flagged: true })
    const before = { ...research, questions: [flag('q1', ['ST-1'], 'May the checks go?'), flag('q2', [], 'May all of it go?')] }
    const given = answer(before, { q1: TEAM, q2: { kind: 'other', text: 'No.' } })
    const { research: next, decisions } = withAnswers({ ...research, stories: [story('ST-2')], questions: [flag('q2', [], 'May most of it go?')] }, before.questions, given, given)
    expect(earlier(decisions, next.questions[0]!)).toEqual([{ asked: 'May all of it go?', answer: { kind: 'other', text: 'No.' } }])
  })

  it('the id of a story is what worfy made and a title behind it; a key has none', () => {
    const more = researched([story('ST-1')], [question('q1', [], [{ do: 'add_story', title: 'new q2 1 of them', size: 'S', after: [] }])])
    const { id } = plan(more, answer(more, { q1: option('Another') })).stories[1]!
    expect(partsOfStoryId(id)).toEqual({ id: 'new q1 0 ', title: 'new q2 1 of them' })
    expect(partsOfStoryId('ST-1')).toEqual({ id: 'ST-1', title: '' })
  })

  it('what names nothing on the screen is refused, and each change has the next number', () => {
    const refused = (change: Parameters<typeof decided>[2]) => expect(decided(NO_DECISIONS, research, change)).toBeNull()
    refused({ do: 'answer', answers: [{ question: 'q1', answer: option('Proposed') }, { question: 'q9', answer: TEAM }] })
    refused({ do: 'answer', answers: [{ question: 'q1', answer: option('Not an option') }] })
    refused({ do: 'leave', story: 'ST-9', out: true })
    const one = answer(research, { q1: TEAM })
    const two = answer(research, { q1: option('Another') }, one)
    expect([one.revision, two.revision, two.answers.length]).toEqual([1, 2, 1])
    // The answer to a question that is gone goes with the next write, one to a question that changed stays.
    const changed = { ...research, questions: [{ ...research.questions[0]!, about: [] }] }
    expect(answer(changed, { q1: TEAM }, answer(research, { q2: TEAM }, two)).answers.map(({ question: id }) => id)).toEqual(['q1'])
    expect(leave({ ...research, questions: [{ ...research.questions[0]!, about: [] }, research.questions[1]!] }, 'ST-1', true, two).answers).toEqual(two.answers)
  })

  it('own words have a bound as they are typed, and none after Masking, which makes them longer', () => {
    const given = (text: string) => ({ do: 'answer', answers: [{ question: 'q1', answer: { kind: 'other', text } }] })
    expect(planChangeSchema.safeParse(given('a'.repeat(MAX_OWN_ANSWER))).success).toBe(true)
    for (const text of ['a'.repeat(MAX_OWN_ANSWER + 1), ' \n ']) expect(planChangeSchema.safeParse(given(text)).success).toBe(false)
    answer(research, { q1: { kind: 'other', text: 'a'.repeat(MAX_OWN_ANSWER * 2) } })
  })

  it('«Take all proposed» leaves the answers that are there, and what has nothing to choose', () => {
    const more = { ...research, questions: [...research.questions, { ...question('q3', []), options: [] }, question('q4', [])] }
    const decisions = answer(more, { q1: option('Another') })
    expect(takeProposed(plan(more, decisions))).toEqual({ do: 'answer', answers: [{ question: 'q2', answer: option('Proposed') }, { question: 'q4', answer: option('Proposed') }] })
    expect(takeProposed(plan(more, answer(more, { q2: TEAM, q4: TEAM }, decisions)))).toBeNull()
  })

  it('tells what another window changed', () => {
    const mine = answer(research, { q1: option('Another') })
    const theirs = leave(research, 'ST-2', true, answer(research, { q1: TEAM }))
    expect(differences({ research, decisions: mine }, { research, decisions: theirs })).toEqual(['Question 1, Title q1: Ask the team.', 'ST-2: left out of the plan.'])
    expect(differences({ research, decisions: theirs }, { research: { ...research, madeAt: '2026-12-28T11:00:00.000Z' }, decisions: theirs })).toEqual(['Research was made again: the questions and the stories may be others now.'])
    expect(differences({ research, decisions: theirs }, { research, decisions: mine })).toEqual(['Question 1, Title q1: «Another».', 'ST-2: back in the plan.'])
  })
})

describe('the words', () => {
  it('the line at the top: answers first, then the team, then the plan', () => {
    const research = researched([story('ST-1'), story('ST-2', { size: 'S' }), story('ST-3'), story('ST-4', { empty: true })], [question('q1', ['ST-1']), question('q2', ['ST-2']), question('q3', ['ST-3'])])
    const said = (answers: Record<string, PlanAnswer>, now: Partial<StoriesNow> = {}) => {
      const made = plan(research, Object.keys(answers).length === 0 ? NO_DECISIONS : answer(research, answers), now)
      return [verdictText(made), readyText(made), teamCount(made)]
    }
    expect(said({})).toEqual(['3 answers away from a plan', 'No story can start yet', 1])
    expect(said({ q1: option('Proposed'), q2: option('Proposed') })).toEqual(['1 answer away from a plan', '2 stories: 1 S, 1 M. 2 more can join later', 1])
    expect(said({ q1: option('Proposed'), q2: option('Proposed'), q3: TEAM })).toEqual(['2 stories can start, 1 question waits for the team, 1 empty story waits for the team', '2 stories: 1 S, 1 M. 2 more can join later', 2])
    expect(said({ q1: TEAM, q2: TEAM, q3: TEAM })).toEqual(['No story can start yet, 3 questions wait for the team, 1 empty story waits for the team', 'No story can start yet', 4])
    expect(said({ q1: option('Proposed'), q2: option('Proposed'), q3: option('Proposed') }, { closed: new Set(['ST-4']) })).toEqual(['Ready to plan: 3 stories', '3 stories: 1 S, 2 M', 0])
  })

  it('the text for the team has each question it is asked, why, what worfy would take, and the empty stories; no line count', () => {
    const research = researched([story('ST-1'), story('ST-2', { empty: true, title: '' })], [question('q1', ['ST-1']), question('q2', [])])
    const made = plan(research, answer(research, { q1: TEAM, q2: option('Proposed') }))
    expect(teamText(made, { key: 'ST-9', title: 'Exports' }, new Map([['ST-2', 'A page']]))).toBe(
      ['Questions about ST-9, Exports', '1. Text of q1?\n   Why we ask: Why q1.\n   It holds: ST-1\n   Without an answer we would take: Proposed', '2. ST-2, A page: it has no description. What must it do?'].join('\n\n'),
    )
  })
})
