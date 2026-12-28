// Masking of the Jira view (worfy-jira ticket 15; ADR-0128, item 5). Session.send masks the messages of a Session; a
// one-shot request to a model passes no Session, so the view masks by itself: the text for the Reader, the facts for the
// model that reads the code, and what both answer, before it is written.
//
// - The settings are the Project's, read anew each time: they may change while a request runs. Settings that cannot be
//   read, and own words that are lost while they are to be hidden, throw: then no request goes. Masking that is off, or on
//   «Detect only», is the person's choice: the text goes as it is, and the view says so beside «Start work» (textGoes).
// - The table of placeholders is the Jira link's own (JiraStore.table). It is saved before a masked text leaves this
//   module: a number the model or the person saw is never given to another value.
// - The masker is the one of a Session's history (HistoryMasker): besides what the detectors find it hides each value of
//   the table wherever it stands, so a password named in a description is hidden in a comment that repeats it bare. A
//   plain word (`sunshine`) is not: it is hidden beside its name, and a comment that repeats it bare goes to the model as
//   it is (worfy-polish ticket 512). The texts are read twice: the first time fills the table.
// - A text under a name that says it is a secret, as in the team's field «Test account password», is hidden whole when it
//   may be a value (mayBeValue). A name in another language or of two words, as in the list of
//   src/shared/masking/names.ts, counts as the English one: only in a text does its value have to look like a secret.
//   Prose in such a field is read as any text: the detectors alone say what is hidden in it.
// - The work of the second reading grows with the values times the length of the text, and main does nothing else
//   meanwhile. So other work gets its turn between two texts, and what one text or the whole epic may ask for has a bound
//   (MAX_VALUES, tooMuch): past it nothing goes, and the refusal names the text and a way out. No text is cut for it: a value cut in two would be found in neither half.
import { setImmediate as turn } from 'node:timers/promises'
import type { TextGoes } from '../../shared/jira/triage'
import { jiraKeySchema } from '../../shared/jira/types'
import { enabledCategories } from '../../shared/masking/categories'
import type { MaskingSettings } from '../../shared/masking/engine'
import { secretNameOf } from '../../shared/masking/names'
import { PLACEHOLDER } from '../../shared/masking/placeholders'
import type { ReadMaskingSettings } from '../../shared/masking/unreadable'
import { HistoryMasker, settingsForLinked } from '../agent/session/masking'
import type { JiraStore } from './store'

/** The most values the table of one Jira link takes. */
export const MAX_VALUES = 2000
/** How long the texts go on, one after the other, before other work gets its turn. */
const TURN_MS = 50

/** The values the first reading hid in a text: how many different ones, and how often all of them stand there. */
interface Hits {
  different: number
  times: number
}
const NO_HITS: Hits = { different: 0, times: 0 }

/**
 * Whether one text would hold main for more than about a quarter of a second. The time of the second reading has two
 * parts, measured on a Mac with an M-series chip, and here each is a share of that quarter:
 * - the different values in the text times the places where one stands, once their patterns are made (`ready`): 1 000
 *   addresses once each take 150 ms, 300 three times each 50 ms, 50 in 6 000 lines 100 ms, 1 000 three times each 430 ms;
 * - the length times the values of the table (`values`), which are all looked for: 400 000 characters take 25 ms with none and
 *   150 to 400 ms with 1 700.
 */
function tooMuch(length: number, { different, times }: Hits, values: number): boolean {
  return (different * times) / 1_500_000 + (length * (values + 125)) / 330_000_000 > 1
}

/** A text as the person knows it, for a refusal: what it is, and what can be done about it. */
export interface TextPlace {
  what: string
  way: string
}
/** Where a text stands in the object that is masked: the names of the fields and the numbers in the lists. */
export type TextPath = readonly (string | number)[]

const count = (number: number): string => number.toLocaleString('en-US')
const LEVEL = 'or choose another level of Masking in the settings of the Project.'
/** What one table is for, in the refusals: an epic, or the question of a Code story (src/main/stories/ask-masking.ts). */
export interface MaskedWhole {
  name: string
  /** What can be done when the table is full. */
  full: string
  /** Each spelling of a value has a placeholder of its own, for a text that comes back as it stood (HistoryMasker). */
  spelled?: true
}
const EPIC: MaskedWhole = { name: 'this epic', full: 'Unlink the epic and start work on it again: Masking then begins anew.' }
/** The values of texts that are gone are looked for too, as long as the Jira link stands. */
const fullTable = (values: number, { name, full }: MaskedWhole): Error => new Error(`Masking keeps ${count(values)} values of ${name}, also those of earlier texts, and looks for all of them. ${full}`)
const tooMuchIn = ({ what, way }: TextPlace, length: number, { different, times }: Hits): Error =>
  new Error(
    different === 0
      ? `Masking cannot go over ${what}: it has ${count(length)} characters. ${way}, ${LEVEL}`
      : `Masking cannot go over ${what}: it has ${count(different)} different values to hide${times > different ? ` in ${count(times)} places` : ''}, in ${count(length)} characters. ${way}, ${LEVEL}`,
  )

/** What stands for the address of the site in the texts for the Reader (./reader.ts); the path of a link stays behind it. */
export const SITE = 'the Jira site'
/** The addresses in a text: a link has letters and digits too. */
const ADDRESSES = new RegExp(`(?:https?://|${SITE}/)[^\\s<>"'|)\\]]*`, 'giu')
/** Marks around a word that are no part of it. */
const MARKS: ReadonlySet<string> = new Set('"\'`«»“”„‘’()[]{}<>|,.;:*')
/** `word` without the marks around it. By a loop: a pattern for the end starts anew at each mark of a long run inside the word. */
function bare(word: string): string {
  let start = 0
  let end = word.length
  while (start < end && MARKS.has(word.charAt(start))) start++
  while (end > start && MARKS.has(word.charAt(end - 1))) end--
  return word.slice(start, end)
}

/** Whether `text` has a word that looks like a password: 8 characters or more, a letter and a digit among them, and no key of an issue. */
const hasSecretWord = (text: string): boolean =>
  text
    .replace(ADDRESSES, ' ')
    .split(/\s+/u)
    .map(bare)
    .some((word) => word.length >= 8 && /\p{L}/u.test(word) && /\d/u.test(word) && !jiraKeySchema.safeParse(word).success)

/**
 * Whether a text under the name of a secret may be the secret, or have it in it: a word that looks like one, or one line
 * that is no sentence. A phrase of a few words may be one.
 */
function mayBeValue(text: string): boolean {
  if (hasSecretWord(text)) return true
  const line = text.trim()
  if (line.includes('\n')) return false
  const words = line.split(/\s+/u).length
  return words < 3 || (words < 7 && !/[.!?…]$|[.,;:!?]\s/u.test(line))
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The last work over the table of each Jira link, by the folder of its Project and its id. */
const lanes = new Map<string, Promise<void>>()
/**
 * `work` after what was begun for `key` before it. The table is read, filled over many turns and written whole, so of two
 * at once the second would give a number of the first to another value.
 */
function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const before = lanes.get(key)
  const mine = before === undefined ? work() : before.then(work)
  const done = mine.then(
    () => undefined,
    () => undefined,
  )
  lanes.set(key, done)
  void done.then(() => {
    if (lanes.get(key) === done) lanes.delete(key)
  })
  return mine
}

/** Where the table is kept: the store of the Jira links, or the memory of one request. */
export type MaskedStore = Pick<JiraStore, 'table' | 'saveTable'>

export class JiraMasker {
  /** `folder`: the Project's, the key its settings are read under; `read` throws when they cannot be read. */
  constructor(
    private readonly folder: string,
    private readonly read: () => ReadMaskingSettings,
    private readonly whole: MaskedWhole = EPIC,
  ) {}

  /** The settings; throws when they, or the own words they hide, cannot be read. */
  private settings(): MaskingSettings {
    // Never null: that is the answer of a folder in no Project.
    return settingsForLinked(this.folder, this.read) ?? this.read()
  }

  /** What becomes of a text that goes to a model now, for the line beside «Start work». Never throws. */
  textGoes(): TextGoes {
    try {
      const { mode, level, categories } = this.settings()
      if (enabledCategories(level, categories).size === 0) return { kind: 'off' }
      return { kind: mode === 'detect' ? 'detect' : 'masked' }
    } catch (error) {
      return { kind: 'nothing', reason: messageOf(error) }
    }
  }

  /** The settings of now as one text, own words and all: another one means that a text masked before is of other settings. Throws as they do. */
  basis(): string {
    return JSON.stringify(this.settings())
  }

  /**
   * `value`, an object of texts, with every text in it masked into the table of Jira link `id`; the names of its fields
   * stay, and so do the texts of the fields `keep` names. The table is on the disk when this resolves. Other work goes on
   * meanwhile, so `check` is asked after each turn and before the table is written: when it throws, nothing is.
   * `placeOf` says where a text of Jira stands, and then the bounds hold; without it `value` is a short one of the models.
   * Two at once for one link go one after the other.
   */
  masked<T>(store: MaskedStore, id: string, value: T, keep: readonly string[], check: () => void, placeOf?: (path: TextPath) => TextPlace): Promise<T> {
    return inTurn(`${this.folder}\n${id}`, () => this.maskedAlone(store, id, value, keep, check, placeOf))
  }

  private async maskedAlone<T>(store: MaskedStore, id: string, value: T, keep: readonly string[], check: () => void, placeOf?: (path: TextPath) => TextPlace): Promise<T> {
    const settings = this.settings()
    if (settings.mode === 'detect' || enabledCategories(settings.level, settings.categories).size === 0) return value
    const table = store.table(id)
    const before = JSON.stringify(table.snapshot())
    const over = (): HistoryMasker => new HistoryMasker({ table: () => table, saveTable: () => undefined }, { vendor: 'claude', id }, '', { ...settings, mode: 'mask' }, this.whole.spelled)
    const kept = new Set(keep)
    const texts: { text: string; name?: string; path: TextPath }[] = []
    mapTexts(value, kept, (text, path, name) => {
      // A placeholder that stands in the text of Jira is nobody's value: no value of the table may get its number.
      table.noteForeign(text)
      texts.push({ text, path, ...(name !== undefined && mayBeValue(text) ? { name: secretNameOf(name) ?? name } : {}) })
      return text
    })
    let since = performance.now()
    /** Each of `all` through `change`, with a turn for the others in between. */
    const each = async <Each, Changed>(all: Iterable<Each>, change: (one: Each) => Changed): Promise<Changed[]> => {
      const changed: Changed[] = []
      for (const one of all) {
        changed.push(change(one))
        if (performance.now() - since < TURN_MS) continue
        await turn()
        check()
        since = performance.now()
      }
      return changed
    }
    /**
     * A masker over the table of now, for all texts. It makes the pattern of an e-mail address or a name when it first meets one,
     * and that takes longer than the search itself, half a second for 1 000: so it meets those in `placeholders` one by
     * one here, not all of them inside one text. Twice each: the engine compiles a pattern for good at its second use.
     */
    const ready = async (placeholders: Iterable<string>): Promise<HistoryMasker> => {
      const masker = over()
      await each(placeholders, (placeholder) => {
        const value = table.valueOf(placeholder)
        if (value !== undefined) masker.text(`${value}\n${value}`)
      })
      return masker
    }
    const valuesOf = (): number => Object.keys(table.snapshot().values).length
    /** Throws when a text is too much with the `values` of the table; `now`: those of them that the epic has now. */
    const bound = (hits: readonly Hits[], values: number, now: number): void => {
      if (placeOf === undefined) return
      for (const [at, { text, path }] of texts.entries()) {
        const mine = hits[at] ?? NO_HITS
        if (!tooMuch(text.length, mine, values)) continue
        throw tooMuch(text.length, mine, now) ? tooMuchIn(placeOf(path), text.length, mine) : fullTable(values, this.whole)
      }
    }
    const known = valuesOf()
    // The table may be full before this reading. How many of its values the epic still has, nobody knows yet.
    bound([], known, 0)
    const first = await ready(Object.keys(table.snapshot().values))
    const present = new Set<string>()
    const hits = (await each(texts, ({ text, name }) => first.text(text, name))).map((text): Hits => {
      const found = text.match(PLACEHOLDER) ?? []
      for (const each of found) present.add(each)
      return { different: new Set(found).size, times: found.length }
    })
    const values = valuesOf()
    bound(hits, values, present.size)
    if (placeOf !== undefined && values > MAX_VALUES) {
      if (present.size <= MAX_VALUES) throw fullTable(values, this.whole)
      const most = hits.reduce((best, { different }, at) => (different > (hits[best]?.different ?? 0) ? at : best), 0)
      const { what, way } = placeOf(texts[most]?.path ?? [])
      throw new Error(`Masking found ${count(present.size)} different values to hide in ${this.whole.name}, and takes ${count(MAX_VALUES)}. The most of one text, ${count(hits[most]?.different ?? 0)}, stand in ${what}. ${way}, ${LEVEL}`)
    }
    // Made anew: it looks for the values the first reading found.
    const second = await ready(present)
    const masked = await each(texts, ({ text, name }) => second.text(text, name))
    check()
    if (JSON.stringify(table.snapshot()) !== before) store.saveTable(id, table)
    let at = 0
    return mapTexts(value, kept, (text) => masked[at++] ?? text)
  }
}

/**
 * `value` with `change` over every text in it, at any depth and always in the same order, but for the texts of the fields
 * `keep`. `path` says where it stands. The `text` of an object that has a `name` too, as a field of the team has, comes
 * with that name.
 */
export function mapTexts<T>(value: T, keep: ReadonlySet<string>, change: (text: string, path: TextPath, name?: string) => string): T {
  const walk = (each: unknown, path: TextPath, named?: string): unknown => {
    if (typeof each === 'string') return change(each, path, named)
    if (Array.isArray(each)) return each.map((under, at) => walk(under, [...path, at]))
    if (typeof each !== 'object' || each === null) return each
    const name = 'name' in each && typeof each.name === 'string' ? each.name : undefined
    return Object.fromEntries(Object.entries(each).map(([field, under]: [string, unknown]) => [field, keep.has(field) ? under : walk(under, [...path, field], field === 'text' ? name : undefined)]))
  }
  return walk(value, []) as T
}
