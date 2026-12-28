// What Research says of a Jira epic (worfy-jira ticket 05; `.scratch/worfy-jira/spec.md`, «Scoping»): the form the model is
// asked for, what the code makes of its answer (researchOf), and the few numbers that are shown. The model is trusted with
// words alone: a story it was not given and an action worfy does not know are dropped, the lines of a past change come from
// git, and the ranges on the screen are of the whole epic. There is no line count at a story, no sum of the stories, no
// date and no chance of success (docs/research/2026-12-23-jira-sync/, reports 08 and 10).
import { z } from 'zod'
import type { TriageQuestion } from './triage'
import { jiraKeySchema } from './types'

/** The class of one story, by the changed lines of its source code; XL also when nobody can tell. The class of an epic is another one. */
export const STORY_CLASSES = ['S', 'M', 'L', 'XL'] as const
export type StoryClass = (typeof STORY_CLASSES)[number]
export const LINES_OF_CLASS: Readonly<Record<StoryClass, string>> = { S: 'up to 100', M: '100 to 300', L: '300 to 1000', XL: 'more than 1000, or unknown' }
/** What the classes mean, said once: at a story stands its class alone. */
export const CLASSES_TEXT = `The class of a story, by its changed lines of source code: ${STORY_CLASSES.map((size) => `${size} ${LINES_OF_CLASS[size]}`).join('; ')}.`

/** Where a story is lost most often (report 07, «the nine topics»): each gets an answer, a question, or «does not apply». */
export const TOPICS = {
  secondMachine: 'a second machine or server',
  unattended: 'work without a person',
  cost: 'cost, and who agrees to it',
  unknownOutcome: 'a failure whose outcome is unknown',
  oldData: 'data that is there already, or is old',
  whoActs: 'who does the action',
  secrets: 'secrets on the screen or in a log',
  notifications: 'notifications',
  limits: 'limits',
} as const
type Topic = keyof typeof TOPICS
const TOPIC_ENDS = ['answered', 'asked', 'does not apply'] as const

/** The four things an option may do to the plan. None names lines: worfy moves the range by the classes. */
export const ACTIONS = ['set_size', 'add_story', 'leave_out', 'wait_for'] as const

const text = z.string()
const size = z.enum(STORY_CLASSES)
const range = z.object({ low: z.int().min(0), high: z.int().min(0) })
const topics = z.object(Object.fromEntries(Object.keys(TOPICS).map((topic) => [topic, z.object({ how: z.enum(TOPIC_ENDS), text })])) as Record<Topic, z.ZodObject<{ how: z.ZodEnum<{ [each in (typeof TOPIC_ENDS)[number]]: each }>; text: z.ZodString }>>)

/** One form for all four: a union would let a model that errs in one field lose the whole answer. */
const actionAsked = z.object({ do: z.enum(ACTIONS), story: text.nullable(), title: text.nullable(), size: size.nullable(), after: z.array(text), event: text.nullable() })

const answerOf = <Action extends z.ZodType>(action: Action) =>
  z.object({
    stories: z.array(z.object({ key: text, title: text, size, after: z.array(text), where: text, note: text })),
    topics,
    questions: z.array(z.object({ title: text, text, why: text, where: text, about: z.array(text), options: z.array(z.object({ text, consequence: text, basis: text, proposed: z.boolean(), actions: z.array(action) })) })),
    similar: z.array(z.object({ commit: text, why: text })),
    epic: z.object({ tickets: range, lines: range, basis: text }),
    risks: z.array(text),
    contradictions: z.array(text),
    notRead: z.array(text),
    assumptions: z.array(text),
    outcome: text,
  })
/** The form the model is asked for. */
export const researchAnswerSchema = answerOf(actionAsked)
/** The same of a Research made again (worfy-jira ticket 09): a question says which one of the last time it is, null when it is a new one. */
export const researchAgainSchema = researchAnswerSchema.extend({ questions: z.array(researchAnswerSchema.shape.questions.element.extend({ id: text.nullable() })) })
const readAnswer = answerOf(z.unknown())
/** The form it is read by: one action worfy does not know loses itself, not the answer. */
const readSchema = readAnswer.extend({ questions: z.array(readAnswer.shape.questions.element.extend({ id: text.nullish() })) })

const line = text.min(1)
const key = jiraKeySchema
const actionSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('set_size'), story: key, size }),
  z.object({ do: z.literal('add_story'), title: line, size, after: z.array(key) }),
  z.object({ do: z.literal('leave_out'), story: key }),
  z.object({ do: z.literal('wait_for'), story: key, event: line }),
])
export type ScopingAction = z.output<typeof actionSchema>

const optionSchema = z.object({
  text: line,
  /** What changes when it is taken. */
  consequence: text,
  basis: text,
  /** What the model would take: of the options of a question exactly one. The rest of the answer is of the epic with each of these taken. */
  proposed: z.literal(true).optional(),
  actions: z.array(actionSchema),
})

const questionSchema = z.object({
  /** What an answer is kept under (./plan-state.ts); a Research made again keeps it when the question means the same. Absent in a file from before ticket 09. */
  id: line.optional(),
  title: text,
  text: line,
  why: text,
  where: text,
  /** The stories it is about; empty for the whole epic. Which of them wait for its answer is said by heldBy. */
  about: z.array(key),
  options: z.array(optionSchema),
  /** The Reader's own, from Triage: a wish to loosen rights, checks or tests. It has no options. */
  flagged: z.literal(true).optional(),
  /** The person's own answer this Research was given: it is counted in the stories and in the size. */
  taken: line.optional(),
})
export type ScopingQuestion = z.output<typeof questionSchema> & { id: string }
/** The id of the question that is `number`th, or of a new one: ids only grow, so none is ever given to another question. */
const questionId = (number: number): string => `q${number}`
const NUMBER_OF_ID = /^q(\d{1,9})$/u
/** The highest number among `ids`; 0 when there is none. */
export const lastQuestion = (ids: readonly string[]): number => ids.reduce((last, id) => Math.max(last, Number(NUMBER_OF_ID.exec(id)?.[1] ?? 0)), 0)

const storySchema = z.object({
  key,
  title: text,
  size,
  /** The stories that go before it. */
  after: z.array(key),
  /** Jira has a title of it alone. */
  empty: z.boolean(),
  where: text,
  note: text,
})

/** The same words, or keys, in any order. */
export const sameTexts = (some: readonly string[], others: readonly string[]): boolean => some.length === others.length && some.toSorted().join('\n') === others.toSorted().join('\n')

/** Whether two questions ask the same: the words, the stories and the options, whatever their ids. */
export const sameQuestion = (one: Omit<ScopingQuestion, 'id'>, other: Omit<ScopingQuestion, 'id'>): boolean =>
  one.text === other.text && sameTexts(one.about, other.about) && sameTexts(one.options.map((option) => option.text), other.options.map((option) => option.text))

/** The stories that wait for the answer to `question`: none when it leaves nothing to choose. */
export const heldBy = ({ about, options }: Pick<ScopingQuestion, 'about' | 'options'>): readonly string[] => (options.length === 0 ? [] : about)
/** Those that hold a story stand first: few are in view at once, and the others keep nobody from beginning. */
export const inOrder = (questions: readonly ScopingQuestion[]): ScopingQuestion[] => {
  const holds = (question: ScopingQuestion): boolean => heldBy(question).length > 0
  return [...questions.filter(holds), ...questions.filter((each) => !holds(each))]
}

/** What Research found out, as `scoping.json` keeps it and the view draws it: after Masking, each text on one line. */
export const researchSchema = z.object({
  madeAt: z.iso.datetime(),
  outcome: text,
  /** As the model gave them. What is shown is said by rangeText. */
  epic: z.object({ tickets: range, lines: range, basis: text }),
  /** Lines of tests to one line of source code, in the history of the Project; null when git says too little of it. 0 to 0: it has no line of a test. */
  tests: z.object({ low: z.number().min(0), high: z.number().min(0) }).nullable(),
  questions: z.array(questionSchema).transform((all): ScopingQuestion[] => inOrder(all.map((each, at) => ({ ...each, id: each.id ?? questionId(at + 1) })))),
  /** The highest number an id was ever given, also of a question that is gone. Absent in a file from before ticket 09. */
  last: z.int().min(0).optional(),
  stories: z.array(storySchema),
  /** Past changes of the Project: title and lines are git's. */
  similar: z.array(z.object({ commit: line, title: text, source: z.int().min(0), why: text })),
  risks: z.array(line),
  contradictions: z.array(line),
  notRead: z.array(line),
  assumptions: z.array(line),
  /** What became of the nine topics; shown nowhere, for the measurement (evals-history/jira-scoping/). */
  topics,
})
export type Research = z.output<typeof researchSchema>

// ── the numbers ──

/** The upper bound of the lines is this many times what the model said: every miss of the trials was below the truth. A first value; the Tickets are not multiplied. */
export const LINES_UPPER_FACTOR = 2

/** The changed lines of source code the whole epic may take. */
export const linesShown = ({ low, high }: { low: number; high: number }): { low: number; high: number } => ({ low, high: high * LINES_UPPER_FACTOR })

const number = (value: number): string => value.toLocaleString('en-US')
/** Lines as they are shown: nobody knows them to the line. */
export const roundedLines = (lines: number): number => (lines < 100 ? Math.round(lines / 5) * 5 : Math.round(lines / 10) * 10)
/** A range of lines in words; both bounds rounded. */
export const linesText = ({ low, high }: { low: number; high: number }): string => span({ low: roundedLines(low), high: roundedLines(high) })
/** Never one number: of two equal bounds the upper one is no bound. */
const span = ({ low, high }: { low: number; high: number }): string => (low === high ? `${number(low)} or more` : `${number(low)} to ${number(high)}`)

export const ticketsText = (tickets: Research['epic']['tickets']): string => `${span(tickets)} Tickets`
/** The two ranges of the epic in words. */
export const rangeText = ({ tickets, lines }: Pick<Research['epic'], 'tickets' | 'lines'>): string => `${ticketsText(tickets)}, ${linesText(linesShown(lines))} changed lines of source code`

/** A past change of the Project, as git tells it: the changed lines of its source code and of its tests. */
export interface PastChange {
  commit: string
  date: string
  source: number
  tests: number
  title: string
}

/** So many changes in a row count as one piece of work: a change alone may be all tests, or have none. */
const CHANGES_OF_GROUP = 10
/** With fewer groups the history says nothing. */
const MIN_GROUPS = 5

/**
 * Lines of tests to a line of source code: the range over groups of changes in a row, without the tenth at either end, but
 * with the mean of all: tests that come seldom and many at once are more than an end that is cut off.
 * Null when there are too few changes with source code. 0 to 0 means that no change has a line of a test.
 */
export function testsOf(changes: readonly PastChange[]): Research['tests'] {
  const ratios: number[] = []
  for (let at = 0; at + CHANGES_OF_GROUP <= changes.length; at += CHANGES_OF_GROUP) {
    const group = changes.slice(at, at + CHANGES_OF_GROUP)
    const source = group.reduce((sum, change) => sum + change.source, 0)
    if (source > 0) ratios.push(group.reduce((sum, change) => sum + change.tests, 0) / source)
  }
  if (ratios.length < MIN_GROUPS) return null
  ratios.sort((a, b) => a - b)
  const cut = Math.floor(ratios.length / 10)
  const mean = (changes.reduce((sum, { tests }) => sum + tests, 0) * 10) / changes.reduce((sum, { source }) => sum + source, 0)
  const low = Math.floor(Math.min((ratios[cut] ?? 0) * 10, mean))
  const high = Math.ceil(Math.max((ratios[ratios.length - 1 - cut] ?? 0) * 10, mean))
  // One number would say more than the history does.
  return { low: low / 10, high: (high === low && high > 0 ? high + 1 : high) / 10 }
}

/** The line about tests. The spread is of the trials' epics (report 08). */
export function testsText(tests: Research['tests']): string {
  if (tests === null) return 'not estimated: git says too little about the past changes of this Project. In other projects tests took 0.25 to 7 times the lines of source code.'
  if (tests.high === 0) return 'the past changes of this Project have none.'
  return `${tests.low} to ${tests.high} times the lines of source code, by the past changes of this Project.`
}

// ── the answer ──

/** What the answer is read against. */
export interface ResearchGiven {
  /** The stories by the key the model saw: Masking may have changed it. */
  stories: ReadonlyMap<string, { key: string; empty: boolean }>
  /** The past changes the model saw. */
  changes: readonly PastChange[]
  /** What the Reader asks the person: these come first. */
  asked: readonly TriageQuestion[]
  /** Takes the folder of the Project out of a text. */
  plain: (text: string) => string
  madeAt: string
  /** The highest number an id was given so far: a new question gets a higher one. */
  last?: number
  /** Of a Research made again: the questions of the last one, with their texts as the model was given them, and the person's own answers it was given, by the id. */
  before?: { questions: readonly ScopingQuestion[]; own: ReadonlyMap<string, string> }
}

/** What is drawn as nothing or turns the words around (src/shared/visible.ts). It goes without a trace, so what it cut in two is whole again for Masking. */
const HIDDEN = /\p{Cf}+/gu
const BREAKS = /[\s\p{Cc}]+/gu
/** What the code says of a story the model left out. */
const NOT_SAID = 'The model said nothing about this story, so its size is not known.'

/** The answer of the model, or a throw when it is not in the form: then nothing of it is kept. */
export function researchOf(structured: unknown, { stories, changes, asked, plain, madeAt, last: given = 0, before }: ResearchGiven): Research {
  const read = readSchema.safeParse(structured)
  if (!read.success) throw new Error('The model did not answer in the form worfy asked for.')
  const answer = read.data
  const said = (words: string): string => plain(words.replaceAll(HIDDEN, '')).replaceAll(BREAKS, ' ').trim()
  const lines = (all: readonly string[]): string[] => all.map(said).filter((each) => each !== '')
  const known = (named: string): string | null => stories.get(named.trim())?.key ?? null
  const keys = (named: readonly string[], but?: string): string[] => [...new Set(named.flatMap((each) => known(each) ?? []))].filter((each) => each !== but)
  const sorted = ({ low, high }: { low: number; high: number }) => ({ low: Math.min(low, high), high: Math.max(low, high) })

  const actionOf = (given: unknown): ScopingAction[] => {
    const { data } = actionAsked.partial().extend({ do: z.string() }).safeParse(given)
    if (data === undefined) return []
    const story = known(data.story ?? '')
    // The form of what is kept says whether anything lacks.
    const kept = actionSchema.safeParse({ do: data.do, story, size: data.size, title: said(data.title ?? ''), after: keys(data.after ?? []), event: said(data.event ?? '') })
    return kept.success ? [kept.data] : []
  }
  let last = given
  const taken = new Set<string>()
  /** The id `one` had the last time, as long as no other question has it now; else a new one. */
  const idOf = (one: string | undefined): string => {
    const id = one === undefined || taken.has(one) ? questionId(++last) : one
    taken.add(id)
    return id
  }
  const own = (id: string): { taken?: string } => {
    const words = before?.own.get(id)
    return words === undefined ? {} : { taken: words }
  }
  // A question of the Reader is known again by its story: its words follow the text of Jira. Those with the same words first.
  const flaggedBefore = (before?.questions ?? []).filter((each) => each.flagged === true)
  const idBefore = (fits: (each: ScopingQuestion) => boolean): string | undefined => {
    const at = flaggedBefore.findIndex(fits)
    return at === -1 ? undefined : flaggedBefore.splice(at, 1)[0]?.id
  }
  const reader = asked
    .map(({ story, text: words, why }) => ({ text: said(words), why: said(why), about: story === null ? [] : [story] }))
    .filter(({ text, about }, at, all) => all.findIndex((each) => each.text === text && each.about.join() === about.join()) === at)
  const unchanged = reader.map(({ text, about }) => idBefore((each) => each.text === text && each.about.join() === about.join()))
  const flagged = reader.map(({ text, why, about }, at): ScopingQuestion => {
    const same = unchanged[at]
    const id = idOf(same ?? idBefore((each) => each.about.join() === about.join()))
    return { id, title: '', text, why, where: '', about, options: [], flagged: true, ...(same === undefined ? {} : own(id)) }
  })
  const asks = answer.questions.flatMap((question): (Omit<ScopingQuestion, 'id'> & { named: string | undefined })[] => {
    const words = said(question.text)
    const same = before?.questions.find((each) => each.id === question.id?.trim())
    // The Reader's own questions come from the text, as it is now, and not from the model of the code.
    if (words === '' || same?.flagged === true) return []
    const options = question.options.map(({ proposed, ...option }) => ({
      text: said(option.text),
      consequence: said(option.consequence),
      basis: said(option.basis),
      ...(proposed ? { proposed } : {}),
      actions: option.actions.flatMap(actionOf),
    }))
    const proposed = options.filter((option) => option.proposed === true)
    if (options.length > 0 && (proposed.length !== 1 || proposed[0]?.text === ''))
      throw new Error('The model did not answer in the form worfy asked for: each question has exactly one proposed answer.')
    // One answer is no choice.
    const choice = options.filter((option) => option.text !== '')
    return [{ named: same?.id, title: said(question.title), text: words, why: said(question.why), where: said(question.where), about: keys(question.about), options: (choice.length < 2 ? [] : choice) as ScopingQuestion['options'] }]
  })
  // One with the words, the stories and the options of a question of before is that one, whatever id the model gave it, or none.
  const inEpic = new Set([...stories.values()].map((story) => story.key))
  const repeated = asks.map((ask) => before?.questions.find((each) => each.flagged !== true && sameQuestion({ ...each, about: each.about.filter((story) => inEpic.has(story)) }, ask))?.id)
  const questions = asks.flatMap(({ named, ...ask }, at): ScopingQuestion[] => {
    // The model gave it twice.
    if (asks.findIndex((each) => sameQuestion(each, ask)) !== at) return []
    const id = idOf(repeated[at] ?? (repeated.includes(named) ? undefined : named))
    return [{ id, ...ask, ...own(id) }]
  })

  const told = new Map<string, (typeof answer.stories)[number]>()
  for (const story of answer.stories) {
    const name = known(story.key)
    if (name !== null && !told.has(name)) told.set(name, story)
  }
  const past = new Map(changes.map((change) => [change.commit, change]))
  return {
    madeAt,
    outcome: said(answer.outcome),
    epic: { tickets: sorted(answer.epic.tickets), lines: sorted(answer.epic.lines), basis: said(answer.epic.basis) },
    tests: testsOf(changes),
    questions: inOrder([...flagged, ...questions]),
    last,
    // Every story of the epic, in its order: one that is missing would look like one that takes no work.
    stories: [...stories.values()].map(({ key: name, empty }) => {
      const story = told.get(name)
      if (story === undefined) return { key: name, title: '', size: 'XL', after: [], empty, where: '', note: NOT_SAID }
      return { key: name, title: said(story.title), size: story.size, after: keys(story.after, name), empty, where: said(story.where), note: said(story.note) }
    }),
    similar: answer.similar.flatMap(({ commit, why }, at) => {
      const change = past.get(commit.trim())
      const twice = answer.similar.findIndex((each) => each.commit.trim() === commit.trim()) !== at
      return change === undefined || twice ? [] : [{ commit: change.commit, title: said(change.title), source: change.source, why: said(why) }]
    }),
    risks: lines(answer.risks),
    contradictions: lines(answer.contradictions),
    notRead: lines(answer.notRead),
    assumptions: lines(answer.assumptions),
    topics: Object.fromEntries(Object.entries(answer.topics).map(([topic, { how, text: words }]) => [topic, { how, text: said(words) }])) as Research['topics'],
  }
}
