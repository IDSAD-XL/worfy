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
//   the table wherever it stands, so a password named in a description is hidden in a comment that repeats it bare. The
//   texts are read twice for that: the first time fills the table.
// - A text under a name that says it is a secret, as in the team's field «Test account password», is hidden whole.
// - The work of the second reading grows with the values times the length of the text, and main does nothing else
//   meanwhile. So other work gets its turn between two texts, and what one text or the whole epic may ask for has a bound
//   (MAX_VALUES, tooMuch): past it nothing goes. No text is cut for it: a value cut in two would be found in neither half.
import { setImmediate as turn } from 'node:timers/promises'
import type { TextGoes } from '../../shared/jira/triage'
import { enabledCategories } from '../../shared/masking/categories'
import type { MaskingSettings } from '../../shared/masking/engine'
import { PLACEHOLDER } from '../../shared/masking/placeholders'
import type { ReadMaskingSettings } from '../../shared/masking/unreadable'
import { HistoryMasker, settingsForLinked } from '../agent/session/masking'
import type { JiraStore } from './store'

/** The most values the table of one Jira link takes. */
export const MAX_VALUES = 2000
/** How long the texts go on, one after the other, before other work gets its turn. */
const TURN_MS = 50

/**
 * Whether one text would hold main for much longer than a quarter of a second, measured on a Mac with an M-series chip:
 * 500 different e-mail addresses in 32 000 characters take 210 ms, and so does a text of 2 600 000 without any; one of
 * 400 000 characters with 500 values in it takes 270 ms. `found`: the placeholders the first reading put into it; `values`: those of the table.
 */
function tooMuch(length: number, found: readonly string[], values: number): boolean {
  return found.length * new Set(found).size > 250_000 || length * (values + 125) > 330_000_000
}

const count = (number: number): string => number.toLocaleString('en-US')
const refusal = (what: string): Error => new Error(`Masking cannot go over ${what}. Take a long list or log out of the texts in Jira, or turn off the field it stands in, and read the epic again.`)

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export class JiraMasker {
  /** `folder`: the Project's, the key its settings are read under; `read` throws when they cannot be read. */
  constructor(
    private readonly folder: string,
    private readonly read: () => ReadMaskingSettings,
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
   */
  async masked<T>(store: JiraStore, id: string, value: T, keep: readonly string[], check: () => void): Promise<T> {
    const settings = this.settings()
    if (settings.mode === 'detect' || enabledCategories(settings.level, settings.categories).size === 0) return value
    const table = store.table(id)
    const before = JSON.stringify(table.snapshot())
    const over = (): HistoryMasker => new HistoryMasker({ table: () => table, saveTable: () => undefined }, { vendor: 'claude', id }, '', { ...settings, mode: 'mask' })
    const kept = new Set(keep)
    const texts: { text: string; name?: string }[] = []
    mapTexts(value, kept, (text, name) => {
      // A placeholder that stands in the text of Jira is nobody's value: no value of the table may get its number.
      table.noteForeign(text)
      texts.push({ text, name })
      return text
    })
    let since = performance.now()
    /** Every text through `change`, with a turn for the others in between. */
    const each = async (change: (text: string, name: string | undefined) => string): Promise<string[]> => {
      const changed: string[] = []
      for (const { text, name } of texts) {
        changed.push(change(text, name))
        if (performance.now() - since < TURN_MS) continue
        await turn()
        check()
        since = performance.now()
      }
      return changed
    }
    const valuesOf = (): number => Object.keys(table.snapshot().values).length
    const bound = (text: string, found: readonly string[], values: number): void => {
      if (tooMuch(text.length, found, values)) throw refusal(`a text of ${count(text.length)} characters${found.length === 0 ? '' : ` with ${count(found.length)} values to hide`}`)
    }
    const known = valuesOf()
    const first = over()
    const found = await each((text, name) => {
      bound(text, [], known)
      return first.text(text, name)
    })
    const values = valuesOf()
    if (values > MAX_VALUES) throw refusal(`${count(values)} different values to hide, and it takes ${count(MAX_VALUES)} of one epic`)
    for (const [at, { text }] of texts.entries()) bound(text, found[at]?.match(PLACEHOLDER) ?? [], values)
    // Made anew: it looks for the values the first reading found.
    const second = over()
    const masked = await each((text, name) => second.text(text, name))
    check()
    if (JSON.stringify(table.snapshot()) !== before) store.saveTable(id, table)
    let at = 0
    return mapTexts(value, kept, (text) => masked[at++] ?? text)
  }
}

/**
 * `value` with `change` over every text in it, at any depth and always in the same order, but for the texts of the fields
 * `keep`. The `text` of an object that has a `name` too, as a field of the team has, comes with that name.
 */
export function mapTexts<T>(value: T, keep: ReadonlySet<string>, change: (text: string, name?: string) => string): T {
  const walk = (each: unknown): unknown => {
    if (typeof each === 'string') return change(each)
    if (Array.isArray(each)) return each.map(walk)
    if (typeof each !== 'object' || each === null) return each
    const named = 'name' in each && typeof each.name === 'string' ? each.name : undefined
    return Object.fromEntries(
      Object.entries(each).map(([name, under]: [string, unknown]) => [name, keep.has(name) ? under : name === 'text' && typeof under === 'string' ? change(under, named) : walk(under)]),
    )
  }
  return walk(value) as T
}
