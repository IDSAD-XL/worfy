// Placeholders of Masking: ‹TYPE_N›, the type of the value and a number that grows within the Session
// (owner decision Q5). One value keeps one placeholder for the whole Session, as the Vault of LLM Guard
// does. The table is in memory here; worfy-prompt-privacy ticket 04 keeps its snapshot on disk
// (src/main/masking/store.ts) and restores it after a restart.
import { VALUE_TYPES, type ValueType } from './categories'

/** What a table keeps across a restart: its values by placeholder, and the foreign placeholders it saw. */
export interface PlaceholderTableSnapshot {
  values: Record<string, string>
  foreign: string[]
}

const ONE_PLACEHOLDER = /^‹([A-Z][A-Z_]{0,40})_([0-9]{1,9})›$/

/** The type and number of a placeholder of a known type; null for any other string. */
export function parsePlaceholder(placeholder: string): { type: ValueType; number: number } | null {
  const [, type, number] = ONE_PLACEHOLDER.exec(placeholder) ?? []
  if (type === undefined || !Object.hasOwn(VALUE_TYPES, type)) return null
  return { type: type as ValueType, number: Number(number) }
}

const OPEN = '‹'
const CLOSE = '›'

/** A placeholder anywhere in a text: Masking never masks one a second time. */
export const PLACEHOLDER = /‹[A-Z][A-Z_]{0,40}_[0-9]{1,9}›/g

/**
 * The form two spellings of one value share: an email or a name in any case, a card, IBAN or phone with any separators.
 * Of a whole text: the form that holds the form of each value in it (HistoryMasker looks for the values so).
 */
export function normalized(type: ValueType, value: string): string {
  switch (type) {
    case 'EMAIL':
    case 'HOST':
    case 'NAME':
    case 'WORD':
      return value.replace(/\s+/g, ' ').toLowerCase()
    case 'CARD':
    case 'PHONE':
      return value.replace(/\D+/g, '')
    case 'IBAN':
      return value.replace(/\s+/g, '').toUpperCase()
    default:
      return value
  }
}

/** The table "placeholder → value" of one Session. */
export class PlaceholderTable {
  private readonly byValue = new Map<string, string>()
  /**
   * The placeholder of each SECRET, by the form an own word is known by: «Mask» gives a selection that type, and «Always
   * mask» then puts it on the own word list (worfy-polish ticket 311). The table does not tell such a piece from a SECRET
   * a detector found: that one shares its placeholder with an own word too.
   */
  private readonly secretAsWord = new Map<string, string>()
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
   * `TOKEN=x` and `--token x` share it — or the next number of its type that no foreign placeholder took. An own word
   * that has none of its own takes the one of a piece masked by hand (secretAsWord).
   */
  placeholderFor(type: ValueType, value: string): string {
    const key = `${VALUE_TYPES[type]}:${normalized(type, value)}`
    const known = this.byValue.get(key) ?? (type === 'WORD' ? this.secretAsWord.get(normalized(type, value)) : undefined)
    if (known !== undefined) return known
    let number = this.counts.get(type) ?? 0
    let placeholder: string
    do {
      number += 1
      placeholder = `${OPEN}${type}_${number}${CLOSE}`
    } while (this.foreign.has(placeholder))
    this.counts.set(type, number)
    this.byValue.set(key, placeholder)
    this.keep(type, placeholder, value)
    return placeholder
  }

  private keep(type: ValueType, placeholder: string, value: string): void {
    this.values.set(placeholder, value)
    const word = normalized('WORD', value)
    if (type === 'SECRET' && !this.secretAsWord.has(word)) this.secretAsWord.set(word, placeholder)
  }

  /** The placeholder exactly `value` already has, of whatever type; undefined when it has none. */
  placeholderOf(value: string): string | undefined {
    for (const [placeholder, known] of this.values) if (known === value) return placeholder
    return undefined
  }

  /** The real value behind a placeholder of this Session, as it was first seen. */
  valueOf(placeholder: string): string | undefined {
    return this.values.get(placeholder)
  }

  snapshot(): PlaceholderTableSnapshot {
    return { values: Object.fromEntries(this.values), foreign: [...this.foreign] }
  }

  /**
   * The table a snapshot was taken of: each value keeps its placeholder, and a new value takes a number above the
   * highest of its type. A key that is no placeholder of a known type is kept as foreign, so its number stays taken.
   */
  static restore(snapshot: PlaceholderTableSnapshot): PlaceholderTable {
    const table = new PlaceholderTable()
    table.takeOver(snapshot)
    return table
  }

  /**
   * Adds what the table of `snapshot` keeps: its placeholders stand for the same values here, and a new value takes a
   * number above both tables'. What this table has stays: a placeholder of both keeps its value here, and a value of
   * both the placeholder it has here.
   */
  takeOver(snapshot: PlaceholderTableSnapshot): void {
    for (const placeholder of snapshot.foreign) if (!this.values.has(placeholder)) this.foreign.add(placeholder)
    for (const [placeholder, value] of Object.entries(snapshot.values)) {
      if (this.values.has(placeholder)) continue
      const parsed = parsePlaceholder(placeholder)
      if (parsed === null) {
        this.foreign.add(placeholder)
        continue
      }
      this.keep(parsed.type, placeholder, value)
      const key = `${VALUE_TYPES[parsed.type]}:${normalized(parsed.type, value)}`
      if (!this.byValue.has(key)) this.byValue.set(key, placeholder)
      this.counts.set(parsed.type, Math.max(this.counts.get(parsed.type) ?? 0, parsed.number))
    }
  }
}
