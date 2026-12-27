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
import type { TextGoes } from '../../shared/jira/triage'
import { enabledCategories } from '../../shared/masking/categories'
import type { MaskingSettings } from '../../shared/masking/engine'
import type { ReadMaskingSettings } from '../../shared/masking/unreadable'
import { HistoryMasker, settingsForLinked } from '../agent/session/masking'
import type { JiraStore } from './store'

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

  /**
   * `value`, an object of texts, with every text in it masked into the table of Jira link `id`; the names of its fields
   * stay, and so do the texts of the fields `keep` names. The table is on the disk when this returns.
   */
  masked<T>(store: JiraStore, id: string, value: T, keep: readonly string[] = []): T {
    const settings = this.settings()
    if (settings.mode === 'detect' || enabledCategories(settings.level, settings.categories).size === 0) return value
    const table = store.table(id)
    const before = JSON.stringify(table.snapshot())
    const over = (): HistoryMasker => new HistoryMasker({ table: () => table, saveTable: () => undefined }, { vendor: 'claude', id }, '', { ...settings, mode: 'mask' })
    const kept = new Set(keep)
    // A placeholder that stands in the text of Jira is nobody's value: no value of the table may get its number.
    mapTexts(value, kept, (text) => {
      table.noteForeign(text)
      return text
    })
    const first = over()
    mapTexts(value, kept, (text) => first.text(text))
    // Made anew: it looks for the values the first reading found.
    const second = over()
    const masked = mapTexts(value, kept, (text) => second.text(text))
    if (JSON.stringify(table.snapshot()) !== before) store.saveTable(id, table)
    return masked
  }
}

/** `value` with `change` over every text in it, at any depth, but for the texts of the fields `keep`. */
export function mapTexts<T>(value: T, keep: ReadonlySet<string>, change: (text: string) => string): T {
  const walk = (each: unknown): unknown => {
    if (typeof each === 'string') return change(each)
    if (Array.isArray(each)) return each.map(walk)
    if (typeof each !== 'object' || each === null) return each
    return Object.fromEntries(Object.entries(each).map(([name, under]) => [name, keep.has(name) ? under : walk(under)]))
  }
  return walk(value) as T
}
