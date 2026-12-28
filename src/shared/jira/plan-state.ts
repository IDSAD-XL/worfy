// The rules of the Scoping screen (worfy-jira ticket 09; `.scratch/worfy-jira/spec.md`, «Scoping»): what the person's answers
// make of a Research. Pure functions, the same in main, which keeps the answers (src/main/jira/store.ts), and in the window,
// which shows them at once. No model is asked: Research said of each option beforehand what it changes (./scoping.ts).
//
// Where a story stands (planOf):
//   Left out   closed in Jira, taken into another Epic, taken out by an answer, or by the person
//   Waits      a question about it has no answer, or waits for the team; it waits for something outside; Jira says nothing of
//              it and no question holds it; or a story that goes first cannot start itself
//   Can start  every other one: no question is left about it. That is no forecast
//
// The size is the range of the whole epic, never a sum of the stories. An answer moves it by the difference of the classes,
// and only an answer worfy did not propose: with the proposed ones the range was given.
import { z } from 'zod'
import { heldBy, inOrder, linesShown, roundedLines, sameQuestion, sameTexts, STORY_CLASSES, type Research, type ScopingAction, type ScopingQuestion, type StoryClass } from './scoping'
import { jiraKeySchema } from './types'

/** The longest answer a person may write. */
export const MAX_OWN_ANSWER = 2000

const line = z.string().min(1)
/** `own`: the person's own words, which are longer after Masking than they were typed. */
const answerOf = (own: z.ZodString) => z.discriminatedUnion('kind', [
  /** One of the options, by its words: their order may change. */
  z.object({ kind: z.literal('option'), text: line }),
  /** «Ask the team». */
  z.object({ kind: z.literal('team') }),
  /** «Other answer»: it frees the stories, and what it changes only «Research again» can tell. */
  z.object({ kind: z.literal('other'), text: own }),
])
const answerSchema = answerOf(line)
export type PlanAnswer = z.output<typeof answerSchema>

/** An answer, with all of the question that has to be the same for it to count (countsFor). */
const givenSchema = z.object({
  question: line,
  about: z.array(jiraKeySchema),
  options: z.array(z.string()),
  asked: z.string(),
  /** The question was the Reader's own: these are known again by their story alone (earlierAnswers). */
  flagged: z.literal(true).optional(),
  answer: answerSchema,
})
type GivenAnswer = z.output<typeof givenSchema>

/** What the person decided, as `answers.json` keeps it. */
export const decisionsSchema = z.object({
  /** Grows with each write: one made over an older one is refused. */
  revision: z.int().min(0),
  answers: z.array(givenSchema),
  /** The stories the person took out of the plan, by their ids (PlanStory). */
  out: z.array(line),
})
export type Decisions = z.output<typeof decisionsSchema>
export const NO_DECISIONS: Decisions = { revision: 0, answers: [], out: [] }

/** One act of the person. «Take all proposed» gives several answers: all of them are kept, or none. */
export const planChangeSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('answer'), answers: z.array(z.object({ question: line, answer: answerOf(z.string().trim().min(1).max(MAX_OWN_ANSWER)) })).min(1).max(200) }),
  z.object({ do: z.literal('leave'), story: line.max(4000), out: z.boolean() }),
])
export type PlanChange = z.output<typeof planChangeSchema>

/** What the person saw when they decided: the number of the answers, and which Research they were about. */
export const seenSchema = z.object({ revision: z.int().min(0), madeAt: z.iso.datetime() })
export type Seen = z.output<typeof seenSchema>

// ── the answers ──

/** Whether an answer is still of this question: the same id, stories and options, and of one without options the same words. Else the question is open again. */
const countsFor = ({ question, about, options, asked: words }: GivenAnswer, asked: ScopingQuestion): boolean =>
  question === asked.id && sameTexts(about, asked.about) && sameTexts(options, asked.options.map(({ text }) => text)) && (options.length > 0 || words === asked.text)

/** The answer that counts; null while the question is open. */
export const answerTo = ({ answers }: Decisions, question: ScopingQuestion): PlanAnswer | null => answers.find((each) => countsFor(each, question))?.answer ?? null
/**
 * What the person answered before a Research changed `question`: shown beside it while it has no answer, and it counts for
 * nothing. Of the Reader's own questions about one story nobody can tell which of them became which, so beside one that
 * changed stand the answers to all of them that count for none of `questions`; the words of each say what it was of.
 */
export function earlierAnswers(decisions: Decisions, question: ScopingQuestion, questions: readonly ScopingQuestion[]): GivenAnswer[] {
  if (answerTo(decisions, question) !== null) return []
  return decisions.answers.filter(
    (each) => (each.question === question.id || (question.flagged === true && each.flagged === true && sameTexts(each.about, question.about))) && !questions.some((other) => countsFor(each, other)),
  )
}

/** `questions` with each asked once: of those that ask the same, the one the person answered last, or the first when none has an answer. */
export function askedOnce(questions: readonly ScopingQuestion[], { answers }: Decisions): ScopingQuestion[] {
  const answeredAt = (question: ScopingQuestion): number => answers.findIndex((each) => countsFor(each, question))
  return questions.filter((question) => {
    const alike = questions.filter((other) => sameQuestion(other, question))
    return question === alike.reduce((best, other) => (answeredAt(other) > answeredAt(best) ? other : best))
  })
}

type Option = ScopingQuestion['options'][number]
const newStoriesOf = (question: ScopingQuestion, option: Option): { id: string; action: Extract<ScopingAction, { do: 'add_story' }> }[] =>
  option.actions.flatMap((action) => (action.do === 'add_story' ? [action] : [])).map((action, at) => ({ id: `new ${question.id} ${at} ${action.title}`, action }))
/** The id of a story of the plan as the part worfy made and the title behind it, which is a model's: only that one goes through Masking. */
export function partsOfStoryId(id: string): { id: string; title: string } {
  const [made] = /^new \S+ \d+ /u.exec(id) ?? [id]
  return { id: made, title: id.slice(made.length) }
}
/** What a story of the plan is called: its key, or the title of one an answer added. */
export const storyName = ({ questions }: Pick<Research, 'questions'>, id: string): string =>
  questions.flatMap((question) => question.options.flatMap((option) => newStoriesOf(question, option))).find((each) => each.id === id)?.action.title ?? id

/** `decisions` after `change`; null when it names a question, an option or a story that is not there. */
export function decided(decisions: Decisions, research: Pick<Research, 'questions' | 'stories'>, change: PlanChange): Decisions | null {
  const { questions, stories } = research
  let { answers, out } = decisions
  if (change.do === 'answer') {
    for (const { question: id, answer } of change.answers) {
      const question = questions.find((each) => each.id === id)
      if (question === undefined || (answer.kind === 'option' && !question.options.some(({ text }) => text === answer.text))) return null
      answers = [...answers.filter((each) => each.question !== id), { question: id, about: question.about, options: question.options.map(({ text }) => text), asked: question.text, ...(question.flagged === true ? { flagged: true as const } : {}), answer }]
    }
  } else {
    const known = new Set([...stories.map(({ key }) => key), ...questions.flatMap((question) => question.options.flatMap((option) => newStoriesOf(question, option).map(({ id }) => id)))])
    if (!known.has(change.story)) return null
    out = [...out.filter((each) => each !== change.story && known.has(each)), ...(change.out ? [change.story] : [])]
  }
  const next: Decisions = { revision: decisions.revision + 1, answers, out }
  // The answer to a question that is gone goes, unless it stands beside another one.
  return { ...next, answers: answers.filter((each) => questions.some((question) => question.id === each.question || earlierAnswers(next, question, questions).includes(each))) }
}

/**
 * A Research made again, with what the person's answers do to the plan: that does not depend on the model. `last`: the
 * questions before; `told`: the answers the model was given; `held`: those of now, for the person goes on meanwhile. All
 * texts are after the same Masking: they are compared.
 *
 * While an answer counts, its option takes stories out, adds them and lets them wait as before, whatever the model says of
 * it now. What it does to a story that left the epic is kept, and does nothing until the story comes back. An option the model was told of is the proposed one, so it moves no range, and
 * the class it gave a story is the story's own by now. Of one chosen meanwhile neither is so. A question with such an
 * answer stays also when the model did not ask it again, and so does one answered in own words, which nothing else holds.
 * Of the Reader's it goes when the text asks about the same story in other words now: the answer stands beside that one.
 *
 * The answers come back too: when a story left the epic, one that counted until now goes on counting for those that stay. An
 * answer that did not, and a question whose stories the model itself changed, are as they were.
 */
export function withAnswers(research: Research, before: readonly ScopingQuestion[], toldThen: Decisions, held: Decisions): { research: Research; decisions: Decisions } {
  const last = askedOnce(before, held)
  const keys = new Set(research.stories.map(({ key }) => key))
  const still = (about: readonly string[]): string[] => about.filter((key) => keys.has(key))
  // One of the Reader's own is about one story, and goes with it.
  const cut = (by: Decisions): Decisions => ({ ...by, answers: by.answers.map((each) => (last.some((question) => question.flagged !== true && countsFor(each, question)) ? { ...each, about: still(each.about) } : each)) })
  const [told, decisions] = [cut(toldThen), cut(held)]
  const chosen = (by: Decisions, question: ScopingQuestion): string | null => {
    const answer = answerTo(by, question)
    return answer?.kind === 'option' ? answer.text : null
  }
  const ownWords = (by: Decisions, question: ScopingQuestion): string | undefined => {
    const answer = answerTo(by, question)
    return answer?.kind === 'other' ? answer.text : undefined
  }
  /** Whether the Reader asks about the stories of `question` in words the person has not answered. */
  const isAskedAnew = (question: ScopingQuestion): boolean => question.flagged === true && research.questions.some((each) => each.flagged === true && sameTexts(each.about, question.about) && answerTo(decisions, each) === null)
  /** A class that is the story's own by now. */
  const isCounted = (action: ScopingAction): boolean => action.do === 'set_size' && keys.has(action.story)
  /** What the option does as the person knew it. */
  const carried = (option: Option, counted: boolean): ScopingAction[] => option.actions.filter((action) => !counted || !isCounted(action))
  const answered = (question: ScopingQuestion): ScopingQuestion => {
    const before = last.find(({ id }) => id === question.id)
    if (before === undefined) return question
    const [was, is] = [chosen(told, question), chosen(decisions, question)]
    const options = question.options.map(({ proposed, ...option }): Option => {
      const known = before.options.find(({ text }) => text === option.text)
      const proposes = was === null ? proposed === true : option.text === was
      const actions = known === undefined || (option.text !== was && option.text !== is) ? option.actions : option.text === was ? [...carried(known, true), ...option.actions.filter(isCounted)] : carried(known, false)
      return { ...option, ...(proposes ? { proposed: true as const } : {}), actions }
    })
    return { ...question, options }
  }
  const asked = new Set(research.questions.map(({ id }) => id))
  const kept = last.flatMap((one): ScopingQuestion[] => {
    const before = { ...one, about: still(one.about) }
    const [was, is] = [chosen(told, before), chosen(decisions, before)]
    const option = before.options.find(({ text }) => text === is)
    const isOwn = ownWords(decisions, before) !== undefined && !isAskedAnew(before)
    if (asked.has(before.id) || (!isOwn && (option === undefined || carried(option, was === is).length === 0))) return []
    return [{ ...before, taken: isOwn ? ownWords(told, before) : undefined, options: before.options.map((each) => ({ ...each, actions: carried(each, each.text === was) })) }]
  })
  return { research: { ...research, questions: inOrder([...research.questions, ...kept].map(answered)) }, decisions }
}

// ── the plan ──

/** What Jira and the plans say of the stories now, by their keys. */
export interface StoriesNow {
  closed: ReadonlySet<string>
  /** The Epic that took the story (ticket 08). */
  taken: ReadonlyMap<string, string>
}

/** Why a story waits. */
export type Block =
  | { kind: 'question'; number: number; id: string }
  | { kind: 'team'; number: number; id: string; name: string }
  | { kind: 'event'; event: string }
  | { kind: 'empty' }
  /** `story`: the name of one that goes first; `out`: it is left out, so it never starts. */
  | { kind: 'after'; story: string; out: boolean }

export type LeftOut = { by: 'closed' } | { by: 'epic'; epic: string } | { by: 'answer'; number: number; id: string } | { by: 'person' }

export interface PlanStory {
  /** Its key; of one an answer added, a name nothing else has. */
  id: string
  /** Null for one an answer added: Jira has none, and worfy writes none there. */
  key: string | null
  title: string
  size: StoryClass
  /** The class before the answers; null when they changed nothing. */
  was: StoryClass | null
  after: readonly string[]
  empty: boolean
  where: string
  note: string
  state: 'start' | 'waits' | 'out'
  /** Of one that waits. */
  blocks: readonly Block[]
  /** It and a story it waits for go after each other: neither can start. */
  circle: boolean
  /** Of one that is left out. */
  left: LeftOut | null
}

export interface PlanQuestion {
  question: ScopingQuestion
  number: number
  answer: PlanAnswer | null
  /** The stories that wait for the answer, or did: those that may still be in the plan. */
  holds: readonly string[]
}

export interface Plan {
  questions: readonly PlanQuestion[]
  stories: readonly PlanStory[]
  /** The questions without an answer that hold a story. */
  open: number
  size: PlanSize
}

const labelOf = ({ key, title }: Pick<PlanStory, 'key' | 'title'>): string => key ?? title
const largest = (sizes: readonly StoryClass[]): StoryClass | undefined => STORY_CLASSES.findLast((size) => sizes.includes(size))

interface Chosen {
  question: ScopingQuestion
  number: number
  option: Option
}

export function planOf(research: Pick<Research, 'questions' | 'stories' | 'epic' | 'similar'>, decisions: Decisions, { closed, taken }: StoriesNow): Plan {
  const answered = research.questions.map((question, at) => ({ question, number: at + 1, answer: answerTo(decisions, question) }))
  const chosen = answered.flatMap(({ question, number, answer }): Chosen[] => {
    const option = answer?.kind === 'option' ? question.options.find(({ text }) => text === answer.text) : undefined
    return option === undefined ? [] : [{ question, number, option }]
  })
  const by = <Do extends ScopingAction['do']>(name: Do, story: string) =>
    chosen.flatMap(({ question, number, option }) => option.actions.flatMap((action) => (action.do === name && 'story' in action && action.story === story ? [{ question, number, action: action as Extract<ScopingAction, { do: Do }> }] : [])))

  const leftOf = (id: string, key: string | null): LeftOut | null => {
    if (key !== null && closed.has(key)) return { by: 'closed' }
    const epic = key === null ? undefined : taken.get(key)
    if (epic !== undefined) return { by: 'epic', epic }
    const answer = key === null ? undefined : by('leave_out', key)[0]
    if (answer !== undefined) return { by: 'answer', number: answer.number, id: answer.question.id }
    return decisions.out.includes(id) ? { by: 'person' } : null
  }
  const blocksOf = (key: string, empty: boolean): Block[] => {
    const about = answered.filter(({ question }) => heldBy(question).includes(key))
    const asked = about.flatMap(({ question: { id, title, text }, number, answer }): Block[] => {
      if (answer === null) return [{ kind: 'question', number, id }]
      return answer.kind === 'team' ? [{ kind: 'team', number, id, name: title === '' ? text : title }] : []
    })
    return [...asked, ...by('wait_for', key).map(({ action }): Block => ({ kind: 'event', event: action.event })), ...(empty && about.length === 0 ? [{ kind: 'empty' } as const] : [])]
  }
  const own = research.stories.map(({ key, title, size, after, empty, where, note }) => {
    const now = largest(by('set_size', key).map(({ action }) => action.size)) ?? size
    return { id: key, key, title, size: now, was: now === size ? null : size, after, empty, where, note, left: leftOf(key, key), blocks: blocksOf(key, empty) }
  })
  const inEpic = new Set(own.map(({ key }) => key))
  const added = chosen.flatMap(({ question, option }) =>
    newStoriesOf(question, option).map(({ id, action: { title, size, after } }) => ({ id, key: null, title, size, was: null, after: after.filter((first) => inEpic.has(first)), empty: false, where: '', note: '', left: leftOf(id, null), blocks: [] as Block[] })),
  )
  const all = [...own, ...added]
  const stories = new Map(all.map((story) => [story.id, story]))

  // From the stories nothing stands in the way of to those that go after them, until none is added: a circle is never reached.
  const ready = new Set(all.filter(({ left }) => left?.by === 'closed' || left?.by === 'epic').map(({ id }) => id))
  const mayGo = (first: string): boolean => ready.has(first) || !stories.has(first)
  for (let before = -1; before !== ready.size; ) {
    before = ready.size
    for (const { id, left, blocks, after } of all) if (left === null && blocks.length === 0 && after.every(mayGo)) ready.add(id)
  }
  const stopping = (id: string): string[] => (stories.get(id)?.after ?? []).filter((first) => !mayGo(first))
  /** Whether what stops `id` waits for `id` itself, over any number of stories. */
  const inCircle = (id: string): boolean => {
    const seen = new Set<string>()
    const next = stopping(id)
    for (let first = next.pop(); first !== undefined; first = next.pop()) {
      if (first === id) return true
      if (seen.has(first) || stories.get(first)?.left !== null) continue
      seen.add(first)
      next.push(...stopping(first))
    }
    return false
  }
  const placed = all.map((story): PlanStory => {
    if (story.left !== null) return { ...story, state: 'out', blocks: [], circle: false }
    if (ready.has(story.id)) return { ...story, state: 'start', circle: false }
    // What stands before it is said when nothing else is in its way.
    const after = stopping(story.id).flatMap((first): Block[] => {
      const other = stories.get(first)
      return other === undefined ? [] : [{ kind: 'after', story: labelOf(other), out: other.left !== null }]
    })
    return { ...story, state: 'waits', blocks: story.blocks.length > 0 ? story.blocks : after, circle: inCircle(story.id) }
  })
  const inPlan = new Set(placed.filter(({ state }) => state !== 'out').map(({ id }) => id))
  const questions = answered.map((each): PlanQuestion => ({ ...each, holds: heldBy(each.question).filter((key) => inPlan.has(key)) }))
  return { questions, stories: placed, open: questions.filter(({ answer, holds }) => answer === null && holds.length > 0).length, size: sizeOf(research, chosen, closed) }
}

/** The proposed answer of each question that has none yet and something to choose: what is answered stays. Null when there is no such question. */
export function takeProposed({ questions }: Plan): PlanChange | null {
  const answers = questions.flatMap(({ question: { id, options }, answer }) => {
    const proposed = options.find((option) => option.proposed === true)
    return answer !== null || proposed === undefined ? [] : [{ question: id, answer: { kind: 'option', text: proposed.text } as const }]
  })
  return answers.length === 0 ? null : { do: 'answer', answers }
}

// ── the size ──

/** The lines of a class where it moves the range. XL has no end, so its upper bound is a guess. */
export const SHIFT_LINES: Readonly<Record<StoryClass, { low: number; high: number }>> = { S: { low: 0, high: 100 }, M: { low: 100, high: 300 }, L: { low: 300, high: 1000 }, XL: { low: 1000, high: 2000 } }
/** A range that was moved is at least so wide: one number would say more than anybody knows. */
const NARROWEST = 100

/** The changed lines of source code of the whole epic. */
export interface PlanSize {
  low: number
  high: number
  /** An answer moved it, or took the place of a proposed one that is counted in it. */
  rough: boolean
  /** The end of the scale: no answer moves the range past it, so the scale itself stands still. */
  end: number
}

/** By how much the chosen options move the range: only those that were not proposed, and only by the classes. */
function shiftOf(stories: Research['stories'], options: readonly Option[], closed: ReadonlySet<string>): { low: number; high: number } {
  const shift = { low: 0, high: 0 }
  const move = (size: StoryClass, sign: 1 | -1): void => {
    shift.low += sign * SHIFT_LINES[size].low
    shift.high += sign * SHIFT_LINES[size].high
  }
  const actions = (proposed: boolean): ScopingAction[] => options.filter((option) => (option.proposed === true) === proposed).flatMap((option) => option.actions)
  const [own, counted] = [actions(false), actions(true)]
  const sizes = (of: readonly ScopingAction[], key: string): StoryClass[] => of.flatMap((action) => (action.do === 'set_size' && action.story === key ? [action.size] : []))
  const leaves = (of: readonly ScopingAction[], key: string): boolean => of.some((action) => action.do === 'leave_out' && action.story === key)
  for (const { key, size } of stories) {
    // The work of a closed story is done, and the range is without one that a proposed answer takes out.
    if (closed.has(key) || leaves(counted, key)) continue
    const before = largest(sizes(counted, key)) ?? size
    const changed = sizes(own, key)
    const now = changed.length === 0 ? before : (largest([...changed, ...sizes(counted, key)]) ?? before)
    if (leaves(own, key)) move(before, -1)
    else if (now !== before) {
      move(now, 1)
      move(before, -1)
    }
  }
  for (const action of own) if (action.do === 'add_story') move(action.size, 1)
  return shift
}

function sizeOf({ epic, stories, questions, similar }: Pick<Research, 'epic' | 'stories' | 'questions' | 'similar'>, chosen: readonly Chosen[], closed: ReadonlySet<string>): PlanSize {
  const base = linesShown(epic.lines)
  const shift = shiftOf(stories, chosen.map(({ option }) => option), closed)
  // The range was given with the proposed answers. Of one that does something and was not chosen nobody knows its part in it.
  const passedOver = chosen.some(({ question, option }) => option.proposed !== true && question.options.some((other) => other.proposed === true && other.actions.some((action) => action.do === 'add_story' || ((action.do === 'leave_out' || action.do === 'set_size') && stories.some(({ key }) => key === action.story) && !closed.has(action.story)))))
  const rough = shift.low !== 0 || shift.high !== 0 || passedOver
  const low = roundedLines(rough ? Math.max(0, base.low + shift.low) : base.low)
  const high = roundedLines(rough ? Math.max(low + NARROWEST, base.high + shift.high) : base.high)
  const most = questions.reduce((sum, { options }) => sum + Math.max(0, ...options.map((option) => shiftOf(stories, [option], closed).high)), 0)
  return { low, high, rough, end: Math.max(NARROWEST, high, base.high + most, ...similar.map(({ source }) => source)) }
}

// ── the words ──

const count = (number: number, one: string, more = `${one}s`): string => `${number} ${number === 1 ? one : more}`
/** An event of a model in the middle of a sentence. */
const inside = (text: string): string => text.replace(/\.$/u, '').replace(/^(?:The|An?|Another|Somebody|Someone) /u, (first) => first.toLowerCase())

export function blockText(block: Block): string {
  switch (block.kind) {
    case 'question':
      return `question ${block.number}`
    case 'team':
      return `team: ${block.name}`
    case 'event':
      return `waits for ${inside(block.event)}`
    case 'empty':
      return 'empty in Jira'
    case 'after':
      return `after ${block.story}`
  }
}

export function leftOutText(left: LeftOut): string {
  switch (left.by) {
    case 'closed':
      return 'closed in Jira'
    case 'epic':
      return `in the Epic ${left.epic}`
    case 'answer':
      return `by the answer to question ${left.number}`
    case 'person':
      return 'by you'
  }
}

const inState = ({ stories }: Plan, state: PlanStory['state']): PlanStory[] => stories.filter((story) => story.state === state)
const teamQuestions = ({ questions }: Plan): PlanQuestion[] => questions.filter(({ answer }) => answer?.kind === 'team')
const emptyStories = (plan: Plan): PlanStory[] => inState(plan, 'waits').filter(({ blocks }) => blocks.some(({ kind }) => kind === 'empty'))
/** How much the text for the team asks: a question each, and what each empty story is about. */
export const teamCount = (plan: Plan): number => teamQuestions(plan).length + emptyStories(plan).length

/** The one line at the top: what is missing before the work can begin. */
export function verdictText(plan: Plan): string {
  if (plan.open > 0) return `${count(plan.open, 'answer')} away from a plan`
  const ready = inState(plan, 'start').length
  const [questions, empty] = [teamQuestions(plan).length, emptyStories(plan).length]
  const waiting = [
    ...(questions === 0 ? [] : [`${count(questions, 'question')} ${questions === 1 ? 'waits' : 'wait'} for the team`]),
    ...(empty === 0 ? [] : [`${count(empty, 'empty story', 'empty stories')} ${empty === 1 ? 'waits' : 'wait'} for the team`]),
  ]
  if (ready === 0) return ['No story can start yet', ...waiting].join(', ')
  return waiting.length === 0 ? `Ready to plan: ${count(ready, 'story', 'stories')}` : [`${count(ready, 'story', 'stories')} can start`, ...waiting].join(', ')
}

/** The line at the foot: what a plan would take now, by class. */
export function readyText(plan: Plan): string {
  const ready = inState(plan, 'start')
  const later = inState(plan, 'waits').length
  if (ready.length === 0) return 'No story can start yet'
  const classes = STORY_CLASSES.flatMap((size) => {
    const of = ready.filter((story) => story.size === size).length
    return of === 0 ? [] : [`${of} ${size}`]
  })
  return `${count(ready.length, 'story', 'stories')}: ${classes.join(', ')}${later === 0 ? '' : `. ${later} more can join later`}`
}

/** What the person takes to the team, by hand: worfy writes nothing into Jira. `titles`: Jira's own, by key. */
export function teamText(plan: Plan, epic: { key: string; title: string }, titles: ReadonlyMap<string, string>): string {
  const questions = teamQuestions(plan).map(({ question: { text, why, options }, holds }) => {
    const proposed = options.find((option) => option.proposed === true)?.text
    return [text, ...(why === '' ? [] : [`Why we ask: ${why}`]), ...(holds.length === 0 ? [] : [`It holds: ${holds.join(', ')}`]), ...(proposed === undefined ? [] : [`Without an answer we would take: ${proposed}`])].join('\n   ')
  })
  const empty = emptyStories(plan).map(({ id, title }) => `${[id, titles.get(id) ?? title].filter((each) => each !== '').join(', ')}: it has no description. What must it do?`)
  return [`Questions about ${[epic.key, epic.title].filter((each) => each !== '').join(', ')}`, ...[...questions, ...empty].map((each, at) => `${at + 1}. ${each}`)].join('\n\n')
}

export const answerText = (answer: PlanAnswer | null): string => {
  if (answer === null) return 'no answer'
  return answer.kind === 'team' ? 'Ask the team' : `«${answer.text}»`
}

/** What became another one between two states of the screen, a line each: said when an answer was refused because of it. */
export function differences(was: { research: Research; decisions: Decisions }, now: { research: Research; decisions: Decisions }): string[] {
  const said = was.research.madeAt === now.research.madeAt ? [] : ['Research was made again: the questions and the stories may be others now.']
  for (const [at, question] of now.research.questions.entries()) {
    const before = was.research.questions.find(({ id }) => id === question.id)
    const [then, current] = [before === undefined ? null : answerTo(was.decisions, before), answerTo(now.decisions, question)]
    if (JSON.stringify(then) !== JSON.stringify(current)) said.push(`Question ${at + 1}${question.title === '' ? '' : `, ${question.title}`}: ${answerText(current)}.`)
  }
  const name = (id: string): string => storyName(now.research, id)
  for (const id of now.decisions.out) if (!was.decisions.out.includes(id)) said.push(`${name(id)}: left out of the plan.`)
  for (const id of was.decisions.out) if (!now.decisions.out.includes(id)) said.push(`${name(id)}: back in the plan.`)
  return said
}
