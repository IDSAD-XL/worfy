// The search of the Settings window (worfy-polish ticket 555): what it searches and what a section shows of it.
//
// It searches a list, never the screen: a section is not mounted to be searched, since Health and others start checks
// when they are. So each section file exports its rows (`searchRows`), and draws its SettingRows from the same entries:
// the words found and the words shown are one text. test/unit/settings-search-index.test.tsx mounts every section and
// holds the two together.
//
// A query is words. A row is found when each word is in its name, its description, its hidden synonyms or the name of
// its section, whatever the case and the form of a quote or an ellipsis; a mistyped word finds nothing. A section whose
// name has every word shows whole.
import { createContext, use } from 'react'

/** One setting as the search knows it; its SettingRow draws the label and the description from here. */
export interface SettingsRow {
  label: string
  /** The text under the label; left out when it changes with the state of the setting. */
  description?: string
  /** What else a person may call it: the values it takes, other names of the same thing. Never shown. */
  words?: string
  /** Whether this window has the row at all (a row of Windows alone, the rows of Update); without it, always. */
  available?: () => boolean
}

export type SettingsRows = Readonly<Record<string, SettingsRow>>

/** What the search reads of a section. */
export interface SearchedSection {
  title: string
  rows: readonly SettingsRow[]
  /** Synonyms of the section's own name. */
  words: string
  /** The section is not made of rows that can stand alone: found, it shows whole. */
  whole: boolean
}

/** The forms of one mark: the keyboard types the first, the texts of worfy are set in the others. */
const MARKS = [
  ["'", '‘’'],
  ['"', '“”«»'],
  ['...', '…'],
] as const

/** `text` as it is compared: in lower case, each mark in the form the keyboard types. */
const plain = (text: string): string => MARKS.reduce((read, [typed, set]) => read.replace(new RegExp(`[${set}]`, 'g'), typed), text.toLowerCase())

/** The words of a query, as they are compared; none for an empty one. */
export const wordsOf = (query: string): string[] => plain(query).split(/\s+/).filter((word) => word !== '')

const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** What finds one of `words` (from wordsOf) in a text as it stands, each mark in any of its forms. */
export function wordsPattern(words: readonly string[]): RegExp {
  const patternOf = (word: string): string => MARKS.reduce((read, [typed, set]) => read.replaceAll(escaped(typed), `(?:${escaped(typed)}|[${set}])`), escaped(word))
  // The longest first: "interfaces" is one place, not "interface" and a rest.
  return new RegExp([...words].sort((a, b) => b.length - a.length).map(patternOf).join('|'), 'giu')
}

const hasAll = (text: string, words: readonly string[]): boolean => {
  const read = plain(text)
  return words.every((word) => read.includes(word))
}

const nameOf = (section: SearchedSection): string => `${section.title} ${section.words}`

/** Whether the row of `section` is found by `words`. */
export function rowFound(section: SearchedSection, row: SettingsRow, words: readonly string[]): boolean {
  return row.available?.() !== false && hasAll([row.label, row.description, row.words, nameOf(section)].join('\n'), words)
}

export interface SectionFound {
  /** How many of its rows are found; one for a section found by its name alone. */
  count: number
  /** It shows whole: found by its name, or not made of rows. */
  whole: boolean
}

/** What `words` find in the section; null — nothing. */
export function findIn(section: SearchedSection, words: readonly string[]): SectionFound | null {
  const byName = hasAll(nameOf(section), words)
  const count = section.rows.filter((row) => rowFound(section, row, words)).length
  if (count === 0 && !byName) return null
  return { count: Math.max(count, 1), whole: byName || section.whole }
}

/** What the section on screen shows. */
export interface SettingsShown {
  /** Everything: no search, or a section the search shows whole. */
  whole: boolean
  /** Whether at least one of these rows is on screen. */
  shows: (...rows: readonly SettingsRow[]) => boolean
}

export const SHOWN_WHOLE: SettingsShown = { whole: true, shows: () => true }

/** What a section shows while `words` are searched; `kept`: it stays whole whatever they find (unsaved edits). */
export function shownOf(section: SearchedSection, words: readonly string[], kept: boolean): SettingsShown {
  if (words.length === 0 || kept || findIn(section, words)?.whole === true) return SHOWN_WHOLE
  return { whole: false, shows: (...rows) => rows.some((row) => rowFound(section, row, words)) }
}

/** What the Settings window shows of the section around; everything outside the window. */
export const SettingsShownContext = createContext<SettingsShown>(SHOWN_WHOLE)

/** For what a section draws beside its SettingRows: a heading of a group, a note, a card. */
export const useSettingsShown = (): SettingsShown => use(SettingsShownContext)
