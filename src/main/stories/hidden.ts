// What Masking hid from the model in a request of a Code story (worfy-polish ticket 563), and the way back: the values
// with their types, and `opener`, which puts them in place of their placeholders in a text of the model.
//
// The model may damage a placeholder (`<EMAIL_1>`, `‹email 1›`, `EMAIL_1`) or make one up. A damaged one that still names a
// value of the table gets that value. One that names none is `strange`: the text must not reach the person so. What the
// material itself says, a test of Masking with `‹EMAIL_7›` in its code, say, is neither: it stays as it is.
import { VALUE_TYPES, type ValueType } from '../../shared/masking/categories'
import type { PlaceholderTable } from '../../shared/masking/placeholders'

/** A value Masking hid from the model. */
export interface HiddenValue {
  type: ValueType
  value: string
}

/** The values of `table`, each with the type it is looked for by, in the order they were found. */
export const hiddenOf = (table: PlaceholderTable): HiddenValue[] =>
  Object.entries(table.snapshot().values).flatMap(([placeholder, value]) => {
    const type = table.soughtAs(placeholder)
    return type === undefined ? [] : [{ type, value }]
  })

/** What stands in place of a placeholder that names no value, where nothing better is known. */
export const NO_VALUE = '…'

const TYPES = Object.keys(VALUE_TYPES)
  .sort((a, b) => b.length - a.length)
  .map((type) => type.replaceAll('_', String.raw`\\?_`))
  .join('|')
const BETWEEN = String.raw`[\s_\\-]{0,4}`
/** A placeholder and its damaged forms. Without a mark on either side only `TYPE_N` in capitals is one, and in brackets of a link none is. */
const FORMS = new RegExp(
  [
    '‹[A-Z][A-Z_]{0,40}_(?:[0-9]{1,9}|N)›',
    String.raw`(?i:‹\s{0,4}(?:${TYPES})${BETWEEN}[0-9]{1,9}(?:\s{0,4}[›>])?)`,
    String.raw`(?<![\p{L}\p{N}_])(?i:(?:${TYPES})${BETWEEN}[0-9]{1,9}›)`,
    String.raw`<(?:${TYPES})\\?_[0-9]{1,9}>`,
    String.raw`\[(?:${TYPES})\\?_[0-9]{1,9}\](?!\()`,
    String.raw`(?<![\p{L}\p{N}_])(?:${TYPES})\\?_[0-9]{1,9}(?![\p{L}\p{N}_])`,
  ].join('|'),
  'gu',
)
const NAMED = /([a-z][a-z_]*?)[\s_-]*([0-9]{1,9})(?![0-9])/i

/** `text` in the pieces between the placeholders in it, damaged ones too. */
export const aroundPlaceholders = (text: string): string[] => text.split(FORMS)

export interface Opened {
  text: string
  /** Whether the text has a placeholder that names no value. */
  strange: boolean
}

/** Gives a text of the model with its values back; `strangeAs` stands in place of a placeholder that names none, by default itself. */
export type Opener = (text: string, strangeAs?: string) => Opened

/** The Opener of a request whose texts were `originals` before Masking and whose values are in `table`. */
export function opener(table: PlaceholderTable, originals: readonly string[]): Opener {
  const inMaterial = new Map<string, boolean>()
  const isMaterial = (found: string): boolean => {
    let known = inMaterial.get(found)
    if (known === undefined) inMaterial.set(found, (known = originals.some((text) => text.includes(found))))
    return known
  }
  return (text, strangeAs) => {
    let strange = false
    const opened = text.replace(FORMS, (found) => {
      const exact = table.valueOf(found)
      if (exact !== undefined) return exact
      // `<TOKEN_1>` beside a constant TOKEN_1 of the material is that constant.
      if (isMaterial(found) || (!found.startsWith('‹') && isMaterial(found.replace(/^[<[]|[\]>›]$/gu, '')))) return found
      const [, type = '', number = ''] = NAMED.exec(found.replaceAll('\\', '')) ?? []
      const meant = table.valueOf(`‹${type.toUpperCase()}_${String(Number(number))}›`)
      if (meant !== undefined) return meant
      // Without a mark it reads as a name of code.
      if (/^[A-Z]/.test(found) && !found.endsWith('›')) return found
      strange = true
      return strangeAs ?? found
    })
    return { text: opened, strange }
  }
}
