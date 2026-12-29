// A Code story as a Linked machine gets it (worfy-polish ticket 563), by the rules of the chat there (HistoryMasker,
// src/main/agent/session/masking.ts): a placeholder for each value Masking hid from the model when the story was made
// (store.ts, `hidden`) and for what the detectors find now; the first with Masking off now too. With settings that cannot
// be read no text is shown.
//
// - What tells worfy where a thing belongs stays: the Epic, the Ticket, the heads, the numbers of lines. The result still
//   fits the format of a story, so the view there shows it as any other.
// - The window sends back what it shows: the story, a fragment, the selected lines, a question that repeats a placeholder.
//   worfy goes on with the real ones: the story it keeps when that one looks so there (`realStory`), else the values of the
//   placeholders (`open`). The table of a story therefore lives as long as the app does, so a number keeps its value.
// - The file of a committed story goes as it is, as every file of the Project does; the questions about it do not.
import type { StoryAnswer, StoryMade, StorySelfCheck } from '../../shared/ipc/stories'
import { enabledCategories } from '../../shared/masking/categories'
import { PLACEHOLDER, PlaceholderTable } from '../../shared/masking/placeholders'
import type { ReadMaskingSettings } from '../../shared/masking/unreadable'
import { MARKDOWN_LINK, notRecorded, type Story, type StoryFile, type StoryFragment, type StoryLanguage } from '../../shared/stories/schema'
import { HistoryMasker, settingsForLinked } from '../agent/session/masking'
import { mapTexts } from '../jira/masking'
import { NO_VALUE, type HiddenValue } from './hidden'
import { readHiddenValues, readKeptStories, readSavedStories, readSavedStory, readStoryAnswers, readStoryMarks, storyDigest } from './store'

/** The fields that are worfy's own words, or say where a thing belongs. */
const KEPT: ReadonlySet<string> = new Set(['kind', 'frame', 'epic', 'ticket', 'language', 'commit', 'head', 'from', 'to', 'at', 'source', 'digest'])
/** `path:line`, `path:from-to`, and with `@commit` behind it. */
const PLACE = /^(.+?)(:\d+(?:-\d+)?(?:@[0-9a-f]{40})?)$/u

const tables = new Map<string, PlaceholderTable>()
const tableOf = (id: string): PlaceholderTable => {
  const table = tables.get(id) ?? new PlaceholderTable()
  tables.set(id, table)
  return table
}

export class StoryForLinked {
  private readonly masker: HistoryMasker
  private readonly missing: string

  /** `texts`: what is kept of the story; `hidden`: the values its requests hid; `language`: of the story, when it is known. */
  constructor(
    root: string,
    read: () => ReadMaskingSettings,
    texts: unknown,
    hidden: readonly HiddenValue[],
    language: StoryLanguage = 'en',
    private readonly table = new PlaceholderTable(),
  ) {
    this.missing = notRecorded(language)
    const masker = this.maskerOver(root, read)
    mapTexts(texts, new Set(), (text) => (table.noteForeign(text), text))
    for (const { type, value } of hidden) table.spelled(type, value)
    // Twice, as for the model: a value a later text names is hidden where an earlier one has it bare.
    const first = masker()
    mapTexts(texts, KEPT, (text) => first.text(text))
    this.masker = masker()
  }

  private maskerOver(root: string, read: () => ReadMaskingSettings): () => HistoryMasker {
    const over = (settings: ConstructorParameters<typeof HistoryMasker>[3]) => () =>
      new HistoryMasker({ table: () => this.table, saveTable: () => undefined }, { vendor: 'claude', id: '' }, root, settings, true)
    try {
      const settings = settingsForLinked(root, read)
      return over(settings === null || enabledCategories(settings.level, settings.categories).size === 0 ? null : { ...settings, mode: 'mask' })
    } catch (error) {
      console.warn('[stories] the Masking settings could not be read; a Linked machine is shown no text of the story', error)
      return over('unreadable')
    }
  }

  private masked<T>(value: T): T {
    const requirement = (link: string): string => {
      const at = link.indexOf('](')
      const masked = at < 0 ? '' : `[${this.masker.text(link.trim().slice(1, at))}](${this.masker.text(link.trim().slice(at + 2, -1))})`
      return MARKDOWN_LINK.test(masked) ? masked : this.missing
    }
    const place = (line: string): string => {
      const [, path = '', numbers = ''] = PLACE.exec(line) ?? []
      const masked = this.masker.text(path)
      return (/[\s:@]/u.test(masked) ? NO_VALUE : masked) + numbers
    }
    const walk = (each: unknown, field?: string): unknown => {
      if (typeof each === 'string') return each === this.missing || (field !== undefined && KEPT.has(field)) ? each : field === 'requirement' ? requirement(each) : field === 'lines' ? place(each) : this.masker.text(each)
      if (Array.isArray(each)) return (each as unknown[]).map((one) => walk(one, field))
      if (typeof each !== 'object' || each === null) return each
      return Object.fromEntries(Object.entries(each).map(([name, under]) => [name, walk(under, name)]))
    }
    return walk(value) as T
  }

  story<T extends Story | StoryFile | StoryFragment>(story: T): T {
    return this.masked(story)
  }

  answer(answer: StoryAnswer): StoryAnswer {
    return this.masked(answer)
  }

  check(check: StorySelfCheck): StorySelfCheck {
    return this.masked(check)
  }

  /** `text`, which the window there wrote or shows, with the values of its placeholders. */
  open(text: string): string {
    return text.replace(PLACEHOLDER, (placeholder) => this.table.valueOf(placeholder) ?? placeholder)
  }
}

/** What a Linked machine is shown of the story kept under `key`, a committed one's questions included. */
export function linkedStory(root: string, read: () => ReadMaskingSettings, projectDataDir: string, key: string): StoryForLinked {
  const story = readSavedStory(projectDataDir, key)?.story ?? null
  const texts = [story, readStoryAnswers(projectDataDir, key), readStoryMarks(projectDataDir, key).checks]
  return new StoryForLinked(root, read, texts, readHiddenValues(projectDataDir, key), story?.header.language, tableOf(`${projectDataDir}\n${key}`))
}

/** The title of each story as it was last shown there, with what it was worked out from: one that did not change is not masked again. */
const titles = new Map<string, { from: string; title: string }>()

/**
 * The titles of the stories kept under `keys` for the list of Results of a Linked machine (worfy-polish ticket 586): of a PR's
 * story as its view there shows it, so with the same placeholders; of an Epic's its name, which stays. A key with no story
 * this build can read has none here.
 */
export function linkedTitles(root: string, read: () => ReadMaskingSettings, projectDataDir: string, keys: readonly string[]): Map<string, string> {
  // Read once for all of them; why they cannot be read is said again to each story, which is then shown with no text.
  let settings: () => ReadMaskingSettings
  let rules: string
  try {
    const now = settingsForLinked(root, read)
    settings = () => now ?? read()
    rules = JSON.stringify(now)
  } catch (error) {
    settings = () => {
      throw error
    }
    rules = 'unreadable'
  }
  return new Map(
    [...readKeptStories(projectDataDir, keys)].map(([key, { story, answers, checks, hidden }]) => {
      if (story.kind === 'epic') return [key, story.header.epic]
      const id = `${projectDataDir}\n${key}`
      const from = JSON.stringify([rules, story, answers, checks, hidden])
      const known = titles.get(id)
      if (known?.from === from) return [key, known.title]
      const { title } = new StoryForLinked(root, settings, [story, answers, checks], hidden, story.header.language, tableOf(id)).story(story).header
      titles.set(id, { from, title })
      return [key, title]
    }),
  )
}

/**
 * The story the window there shows as `shown`: the one kept under `key` when that one looks so there, else `shown` itself. Both
 * as they look now: a value an answer brought since is still bare in what the window shows.
 */
export function realStory(linked: StoryForLinked, projectDataDir: string, key: string, shown: StoryFile): StoryFile {
  const saved = readSavedStory(projectDataDir, key)?.story
  return saved !== undefined && storyDigest(linked.story(saved)) === storyDigest(linked.story(shown)) ? saved : shown
}

const fragmentsOf = (story: Story): { head: string | null; fragment: StoryFragment }[] =>
  (story.kind === 'pr' ? [{ head: story.header.commit, steps: story.steps }] : story.chapters).flatMap(({ head, steps }) =>
    steps.flatMap((step) => (step.kind === 'code' ? [step.fragment] : step.fragments).map((fragment) => ({ head: head as string | null, fragment }))),
  )

/** The fragment the window there shows as `shown`, of a story kept with the head `commit`; `shown` itself when none looks so there. */
export function realFragment(root: string, read: () => ReadMaskingSettings, projectDataDir: string, commit: string, shown: StoryFragment): StoryFragment {
  const looks = ({ path, startLine, endLine, code }: StoryFragment): string => JSON.stringify([path, startLine, endLine, code])
  for (const [key, { story }] of Object.entries(readSavedStories(projectDataDir))) {
    const real = fragmentsOf(story)
    if (!real.some(({ head }) => head === commit)) continue
    const linked = linkedStory(root, read, projectDataDir, key)
    const wanted = looks(linked.story(shown))
    const at = fragmentsOf(linked.story(story)).findIndex(({ head, fragment }) => head === commit && looks(fragment) === wanted)
    if (at >= 0) return real[at]!.fragment
  }
  return shown
}

/** How a build by the button ended, as a Linked machine hears it; `text` masks a reason. */
export function madeForLinked(linked: () => StoryForLinked, made: StoryMade, text: (text: string) => string): StoryMade {
  const { outcome } = made
  if (outcome.status === 'story') return { ...made, outcome: { ...outcome, story: linked().story(outcome.story) } }
  return outcome.status === 'stopped' ? made : { ...made, outcome: { ...outcome, reason: text(outcome.reason) } }
}
