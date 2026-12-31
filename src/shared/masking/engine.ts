// The Masking engine (worfy-prompt-privacy): the confidential values of a text worfy gives an agent are
// replaced with placeholders ‹TYPE_N›; the real values stay on this computer, in the Session's
// PlaceholderTable. One module without DOM for the renderer (the message box) and main (Session.send).
import { type CategoryOverrides, enabledCategories, type MaskingCategory, type MaskingLevel, type MaskingMode, VALUE_TYPES, type ValueType } from './categories'
import { findAllValues } from './pairs'
import { placeholderBefore, type PlaceholderTable } from './placeholders'

export interface MaskingSettings {
  level: MaskingLevel
  /** Categories turned on or off over the level. */
  categories?: CategoryOverrides
  /** `mask` when absent. */
  mode?: MaskingMode
  /** The Project's own word list: names of clients, companies, projects. */
  ownWords?: readonly string[]
}

/** A value the engine found; `start` and `end` are offsets in the text it was given. */
export interface MaskedValue {
  start: number
  end: number
  value: string
  type: ValueType
  category: MaskingCategory
  /** What a detector read past another find or a placeholder (findValues): `;B=2` of `A_TOKEN=x;B=2`, no secret by itself. */
  rest?: true
  /** The placeholder that replaced the value; absent in Detect only. */
  placeholder?: string
}

export interface MaskingResult {
  /** The text for the model: with placeholders in Mask, the text as it was in Detect only. */
  text: string
  found: MaskedValue[]
}

/**
 * Masks `text` by the settings. Mask writes each new value into `table` and replaces it with its
 * placeholder; Detect only returns what it found, leaves the text as it is and writes no value into the table.
 * Both modes have the table remember the foreign placeholders of the text: the model sees them either way.
 */
export function maskText(text: string, settings: MaskingSettings, table: PlaceholderTable): MaskingResult {
  table.noteForeign(text)
  const categories = enabledCategories(settings.level, settings.categories)
  const found: MaskedValue[] = findAllValues(text, categories, settings.ownWords ?? [], table.knownAt).map(({ start, end, type, rest }) => ({
    start,
    end,
    value: text.slice(start, end),
    type,
    category: VALUE_TYPES[type],
    ...(rest && { rest }),
  }))
  if (settings.mode === 'detect') return { text, found }

  return { text: replaced(text, found, table), found }
}

/**
 * `text` with each value of `found` as its placeholder in `table`, written into it. A `rest` right after another value goes
 * into the table as one that follows that value (PlaceholderTable.placeholderFor). `spelled`: each spelling of a value gets
 * a placeholder of its own.
 */
export function replaced(text: string, found: readonly MaskedValue[], table: PlaceholderTable, spelled = false): string {
  let masked = ''
  let from = 0
  let last: MaskedValue | undefined
  for (const value of found) {
    const after = value.rest !== true ? undefined : last?.end === value.start ? last.placeholder : placeholderBefore(text, value.start)
    value.placeholder = spelled ? table.spelled(value.type, value.value, after) : table.placeholderFor(value.type, value.value, after)
    masked += text.slice(from, value.start) + value.placeholder
    from = value.end
    last = value
  }
  return masked + text.slice(from)
}
