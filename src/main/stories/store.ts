// The stories made by the button and their answers (worfy-code-stories ticket 08; spec, owner decisions 9 and 25):
// `<Project data folder>/stories.json`, next to pr-inbox.json (src/main/projects/pr-inbox-state.ts), in worfy's own
// data folder (ADR-0005). By key: `owner/name#N` for a PR, `epic:<name>` for an Epic before its end. The story is
// the agent's text; an answer is the agent's text and links `path:line@commit` (shared/ipc/stories.ts).
//
// A colleague's PR keeps no word of the colleague (ADR-0105: "the words of colleagues stay in main's memory only"):
// not the PR's text, not its comments — nothing but the story is taken from what the caller passes — and not the PR's
// title either, which the header of its story would carry: it becomes `PR #<N>`.
//
// Each entry is read on its own: one that this build cannot read (a newer worfy wrote it, or it was cut) is left out of
// the answer and kept in the file. A file that is no JSON is set aside by readJsonFile, as pr-inbox.json is. Every
// write is atomic (writeJsonFile: a temporary file in the same folder, then a rename).
//
// The answers to questions about lines of a story (ticket 12) are kept here too, in one place for any story the view
// shows — a committed story file as well as one made by the button: by what the story names (`answers`,
// storyAnswersKey below), so an edit of the story or a new build keeps them. Each answer carries the digest of the text
// it was asked about (storyDigest), and the view marks one asked about an earlier text. An answer is the agent's text,
// the user's question, what the answer rests on, the lines asked about and links `path:line@commit` — never the code,
// the PR's text or a verdict it quotes.
//
// The screens of a story read and the person's answers to its "Check yourself" (ticket 13) are kept here as well, under
// the same key as its answers (`read`, `checks`): a step by its Ticket and its number inside it, an answer by the text
// of its question. Nothing of them goes to the repository, and nothing depends on them (owner decision 15).
//
// What Masking hid from the model in the requests about a story (`hidden`, worfy-polish ticket 563): the values with their
// types, by the key of the story, for a window on a Linked machine, which gets placeholders for them (linked.ts). Only
// those that stand in what is kept under the key anyway: no other word of a PR, a colleague's least of all, is written.
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import {
  savedStorySchema,
  storyAnswerSchema,
  storyReadMarkSchema,
  storySelfCheckSchema,
  type SavedStory,
  type StoryAnswer,
  type StoryReadMark,
  type StorySelfCheck,
} from '../../shared/ipc/stories'
import { VALUE_TYPES, type ValueType } from '../../shared/masking/categories'
import type { Story, StoryFile } from '../../shared/stories/schema'
import { mapTexts } from '../jira/masking'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import type { HiddenValue } from './hidden'

export const STORIES_FILE = 'stories.json'

/**
 * The file: the stories made by the button by key, each read against savedStorySchema on its own; the answers to
 * questions by the key of their story (storyAnswersKey), each answer read against storyAnswerSchema on its own; the
 * screens read and the answers to "Check yourself" by the same key, and what Masking hid from the model, each entry read on
 * its own too.
 */
const storiesFileSchema = z.object({
  stories: z.record(z.string(), z.unknown()),
  answers: z.record(z.string(), z.unknown()).optional(),
  read: z.record(z.string(), z.unknown()).optional(),
  checks: z.record(z.string(), z.unknown()).optional(),
  hidden: z.record(z.string(), z.unknown()).optional(),
})
type StoriesFile = z.output<typeof storiesFileSchema>

export function storiesPath(projectDataDir: string): string {
  return join(projectDataDir, STORIES_FILE)
}

const readFile = (projectDataDir: string): StoriesFile => readJsonFile(storiesPath(projectDataDir), storiesFileSchema) ?? { stories: {} }

/** Every story this build can read, by key. */
export function readSavedStories(projectDataDir: string): Record<string, SavedStory> {
  const read: Record<string, SavedStory> = {}
  for (const [key, entry] of Object.entries(readFile(projectDataDir).stories)) {
    const parsed = savedStorySchema.safeParse(entry)
    if (parsed.success) read[key] = parsed.data
  }
  return read
}

/** The story under `key`; null when there is none, or none this build can read. */
export function readSavedStory(projectDataDir: string, key: string): SavedStory | null {
  const parsed = savedStorySchema.safeParse(readFile(projectDataDir).stories[key])
  return parsed.success ? parsed.data : null
}

const hiddenValueSchema = z.object({ type: z.enum(Object.keys(VALUE_TYPES) as [ValueType, ...ValueType[]]), value: z.string().min(1) }).strict()

/** What Masking hid from the model in the requests about the story under `key` and what is kept there has, in the order it was found. */
export function readHiddenValues(projectDataDir: string, key: string): HiddenValue[] {
  return entriesOf(readFile(projectDataDir).hidden, key, hiddenValueSchema)
}

/** A story made by the button with all that is kept under its key and the person reads. */
export interface KeptStory {
  story: Story
  answers: StoryAnswer[]
  checks: StorySelfCheck[]
  hidden: HiddenValue[]
}

/** The stories kept under `keys`, each this build can read, from one read of the file. */
export function readKeptStories(projectDataDir: string, keys: readonly string[]): Map<string, KeptStory> {
  const file = readFile(projectDataDir)
  return new Map(
    keys.flatMap((key) => {
      const parsed = savedStorySchema.safeParse(file.stories[key])
      if (!parsed.success) return []
      return [[key, { story: parsed.data.story, answers: entriesOf(file.answers, key, storyAnswerSchema), checks: entriesOf(file.checks, key, storySelfCheckSchema), hidden: entriesOf(file.hidden, key, hiddenValueSchema) }]]
    }),
  )
}

/** `file` with `more` among the hidden values under `key`: each once, and only those that stand in what the file keeps there. */
function withHidden(file: StoriesFile, key: string, more: readonly HiddenValue[]): StoriesFile {
  const known = entriesOf(file.hidden, key, hiddenValueSchema)
  if (known.length === 0 && more.length === 0) return file
  const texts: string[] = []
  mapTexts([file.stories[key], file.answers?.[key], file.checks?.[key]], new Set(), (text) => (texts.push(text), text))
  const kept = new Map([...known, ...more].filter(({ value }) => texts.some((text) => text.includes(value))).map((each) => [`${each.type}:${each.value}`, each]))
  const hidden = { ...file.hidden }
  delete hidden[key]
  if (kept.size > 0) hidden[key] = [...kept.values()]
  return { ...file, hidden }
}

/** Writes `entry` under `key`; the other entries stay as they are. Throws, writing nothing, when it does not fit. */
function write(projectDataDir: string, key: string, entry: SavedStory, hidden: readonly HiddenValue[]): SavedStory {
  const checked = savedStorySchema.safeParse(entry)
  if (!checked.success) throw new Error(`refusing to write ${storiesPath(projectDataDir)}: the story does not match its schema\n${z.prettifyError(checked.error)}`)
  const file = readFile(projectDataDir)
  writeJsonFile(storiesPath(projectDataDir), storiesFileSchema, withHidden({ ...file, stories: { ...file.stories, [key]: checked.data } }, key, hidden))
  return checked.data
}

/** Who hears of a story kept (onStorySaved). */
const savedListeners = new Set<(projectDataDir: string) => void>()

/** What a build hands to the store: the story and whether the PR is a colleague's. Nothing else of the PR is kept. */
export interface StoryToSave {
  story: Story
  colleague: boolean
  /** What Masking hid from the model: only what the story has is kept. */
  hidden?: readonly HiddenValue[]
}

/** The story without a colleague's words: the title of their PR is their text. */
function withoutColleague(story: Story): Story {
  if (story.kind !== 'pr') return story
  return { ...story, header: { ...story.header, title: story.header.pr === null ? 'PR' : `PR #${String(story.header.pr)}` } }
}

/**
 * Keeps the story made by the button under `key`, in place of one kept before. Its answers stay: they are kept under
 * the same key (addStoryAnswer), each with the digest of the text it was asked about. Answers what was written.
 */
export function saveStory(projectDataDir: string, key: string, input: StoryToSave, now: Date = new Date()): SavedStory {
  const story = input.colleague ? withoutColleague(input.story) : input.story
  const saved = write(projectDataDir, key, { savedAt: now.toISOString(), colleague: input.colleague, story }, input.hidden ?? [])
  for (const listener of [...savedListeners]) {
    try {
      listener(projectDataDir)
    } catch (error) {
      console.error('[stories] a listener of a saved story failed', error)
    }
  }
  return saved
}

/**
 * Calls `listener` with the Project data folder each time a story made by the button is kept there (the list of Results
 * follows it, worfy-results ticket 03); the answer stops it.
 */
export function onStorySaved(listener: (projectDataDir: string) => void): () => void {
  savedListeners.add(listener)
  return () => savedListeners.delete(listener)
}

/** A JSON text of `value` with the keys of each object in order: the same story gives the same text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined)
    return `{${entries
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

/** The SHA-256 of the canonical JSON of `story`, hex: the same text gives the same digest, an edit another. */
export function storyDigest(story: StoryFile): string {
  return createHash('sha256').update(canonical(story)).digest('hex')
}

/** What main knows of where `story` comes from: its file under the Tickets root, the Project's `owner/name` on GitHub. */
export interface StoryNames {
  file: string | null
  repo: string | null
}

/**
 * The key the answers of `story` are kept under — what the story names, so an edit keeps them. A committed story
 * (no commit in its header): its file. A story made by the button: `owner/name#N` for a PR, as saveStory keeps it. An
 * Epic story: its file, else `epic:<name>`. Nothing named: `story:` and its digest, so a question is still kept.
 */
export function storyAnswersKey(story: StoryFile, names: StoryNames): string {
  if (story.kind === 'pr') {
    if (story.header.commit === null && names.file !== null) return names.file
    if (story.header.pr !== null && names.repo !== null) return `${names.repo}#${String(story.header.pr)}`
    if (names.file !== null) return names.file
    return `story:${storyDigest(story)}`
  }
  return names.file ?? `epic:${story.header.epic}`
}

/** The answers kept under `key`, oldest first; one this build cannot read is left out, and kept in the file. */
export function readStoryAnswers(projectDataDir: string, key: string): StoryAnswer[] {
  const kept = readFile(projectDataDir).answers?.[key]
  return (Array.isArray(kept) ? (kept as unknown[]) : []).flatMap((entry) => {
    const parsed = storyAnswerSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}

/** Adds `answer` to the answers kept under `key`; the rest of the file stays as it is. Throws, writing nothing, when it does not fit. */
export function addStoryAnswer(projectDataDir: string, key: string, answer: StoryAnswer, hidden: readonly HiddenValue[] = []): void {
  const checked = storyAnswerSchema.safeParse(answer)
  if (!checked.success) throw new Error(`refusing to write ${storiesPath(projectDataDir)}: the answer does not match its schema\n${z.prettifyError(checked.error)}`)
  const file = readFile(projectDataDir)
  const answers = file.answers ?? {}
  const before = answers[key]
  writeJsonFile(storiesPath(projectDataDir), storiesFileSchema, withHidden({ ...file, answers: { ...answers, [key]: [...(Array.isArray(before) ? (before as unknown[]) : []), checked.data] } }, key, hidden))
}

/** The entries kept under `key` in `kept` that `schema` reads; the others are left out, and kept in the file. */
function entriesOf<S extends z.ZodType>(kept: Record<string, unknown> | undefined, key: string, schema: S): z.output<S>[] {
  const list = kept?.[key]
  return (Array.isArray(list) ? (list as unknown[]) : []).flatMap((entry) => {
    const parsed = schema.safeParse(entry)
    return parsed.success ? [parsed.data as z.output<S>] : []
  })
}

/** What is kept of the reading of a story: the screens read and the answers to its "Check yourself". */
export interface StoryMarks {
  read: StoryReadMark[]
  checks: StorySelfCheck[]
}

/** The screens read and the answers to "Check yourself" kept under `key`, oldest first. */
export function readStoryMarks(projectDataDir: string, key: string): StoryMarks {
  const file = readFile(projectDataDir)
  return { read: entriesOf(file.read, key, storyReadMarkSchema), checks: entriesOf(file.checks, key, storySelfCheckSchema) }
}

const sameMark = (a: StoryReadMark, b: StoryReadMark): boolean =>
  'screen' in a ? 'screen' in b && a.screen === b.screen : !('screen' in b) && a.ticket === b.ticket && a.step === b.step

/**
 * Keeps screen `mark` of the story under `key` as read; false, writing nothing, when it is kept already. Throws, writing
 * nothing, when it does not fit.
 */
export function addStoryReadMark(projectDataDir: string, key: string, mark: StoryReadMark): boolean {
  const checked = storyReadMarkSchema.safeParse(mark)
  if (!checked.success) throw new Error(`refusing to write ${storiesPath(projectDataDir)}: the mark does not match its schema\n${z.prettifyError(checked.error)}`)
  const file = readFile(projectDataDir)
  if (entriesOf(file.read, key, storyReadMarkSchema).some((one) => sameMark(one, checked.data))) return false
  const read = file.read ?? {}
  const before = read[key]
  writeJsonFile(storiesPath(projectDataDir), storiesFileSchema, { ...file, read: { ...read, [key]: [...(Array.isArray(before) ? (before as unknown[]) : []), checked.data] } })
  return true
}

/**
 * Keeps the person's answer to a question of "Check yourself" under `key`, in place of an earlier answer to the same
 * question. Throws, writing nothing, when it does not fit.
 */
export function keepSelfCheck(projectDataDir: string, key: string, answer: StorySelfCheck): void {
  const checked = storySelfCheckSchema.safeParse(answer)
  if (!checked.success) throw new Error(`refusing to write ${storiesPath(projectDataDir)}: the answer does not match its schema\n${z.prettifyError(checked.error)}`)
  const file = readFile(projectDataDir)
  const checks = file.checks ?? {}
  const before = checks[key]
  // An earlier answer to the same question goes; an entry this build cannot read stays as it is.
  const others = (Array.isArray(before) ? (before as unknown[]) : []).filter((entry) => {
    const parsed = storySelfCheckSchema.safeParse(entry)
    return !parsed.success || parsed.data.question !== checked.data.question
  })
  writeJsonFile(storiesPath(projectDataDir), storiesFileSchema, { ...file, checks: { ...checks, [key]: [...others, checked.data] } })
}
