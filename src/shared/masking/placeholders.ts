// Placeholders of Masking: ‹TYPE_N›, the type of the value and a number that grows within the Session
// (owner decision Q5). One value keeps one placeholder for the whole Session, as the Vault of LLM Guard
// does. The table is in memory here; worfy-prompt-privacy ticket 04 keeps it on disk.
import { VALUE_TYPES, type ValueType } from './categories'

const OPEN = '‹'
const CLOSE = '›'

/** A placeholder anywhere in a text: Masking never masks one a second time. */
export const PLACEHOLDER = /‹[A-Z][A-Z_]{0,40}_[0-9]{1,9}›/g

/** The form two spellings of one value share: an email or a name in any case, a card, IBAN or phone with any separators. */
function normalized(type: ValueType, value: string): string {
  switch (type) {
    case 'EMAIL':
    case 'HOST':
    case 'NAME':
    case 'WORD':
      return value.replace(/\s+/g, ' ').toLowerCase()
    case 'CARD':
    case 'PHONE':
      return value.replace(/\D/g, '')
    case 'IBAN':
      return value.replace(/\s/g, '').toUpperCase()
    default:
      return value
  }
}

/** The table "placeholder → value" of one Session. */
export class PlaceholderTable {
  private readonly byValue = new Map<string, string>()
  private readonly values = new Map<string, string>()
  private readonly counts = new Map<ValueType, number>()
  /** Placeholders that stood in a text of this Session but are no value of this table (a fixture, an older Session). */
  private readonly foreign = new Set<string>()

  /**
   * Remembers the placeholders of a text of this Session that are not this table's: no value of the Session gets
   * their number later, or one placeholder would mean two things to the model.
   */
  noteForeign(text: string): void {
    for (const [placeholder] of text.matchAll(PLACEHOLDER)) {
      if (!this.values.has(placeholder)) this.foreign.add(placeholder)
    }
  }

  /**
   * The placeholder of `value`: the one it already has in this Session — whichever detector found it first, so
   * `TOKEN=x` and `--token x` share it — or the next number of its type that no foreign placeholder took.
   */
  placeholderFor(type: ValueType, value: string): string {
    const key = `${VALUE_TYPES[type]}:${normalized(type, value)}`
    const known = this.byValue.get(key)
    if (known !== undefined) return known
    let number = this.counts.get(type) ?? 0
    let placeholder: string
    do {
      number += 1
      placeholder = `${OPEN}${type}_${number}${CLOSE}`
    } while (this.foreign.has(placeholder))
    this.counts.set(type, number)
    this.byValue.set(key, placeholder)
    this.values.set(placeholder, value)
    return placeholder
  }

  /** The real value behind a placeholder of this Session, as it was first seen. */
  valueOf(placeholder: string): string | undefined {
    return this.values.get(placeholder)
  }
}
