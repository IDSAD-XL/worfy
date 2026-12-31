// Placeholders of Masking: ‹TYPE_N›, the type of the value and a number that grows within the Session
// (owner decision Q5). One value keeps one placeholder for the whole Session, as the Vault of LLM Guard
// does; a text that may go as it is takes one for each spelling (spelled, worfy-polish ticket 427). The table is in memory here; worfy-prompt-privacy ticket 04 keeps its snapshot on disk
// (src/main/masking/store.ts) and restores it after a restart.
import { VALUE_TYPES, type ValueType } from './categories'
import { HAS_MARK } from './value-end'
import { isNameOfSecret, isPlainWord, withoutClosingMarks } from './words'

/** What a table keeps across a restart: its values by placeholder, and the foreign placeholders it saw. */
export interface PlaceholderTableSnapshot {
  values: Record<string, string>
  foreign: string[]
  /**
   * The placeholders of values that only follow another one (`|production` after a password), each with those of the values
   * it followed (worfy-polish ticket 459). Absent when there are none, as in a table saved before: each value is one by itself then.
   */
  rests?: Record<string, string[]>
  /** The placeholders of passwords, keys and tokens found as a SECRET or hidden by hand later: looked for as one. Absent when there are none. */
  sought?: string[]
  /**
   * The placeholders of the secrets a person hid, with «Mask», «Always mask» or as an own word: looked for in every text, a
   * plain word too (worfy-polish ticket 512). Absent in a table saved before (hiddenByHand).
   */
  byHand?: string[]
  /** The folders of the masked copies of attached files the Session's agent was given (worfy-polish ticket 571). Absent when there are none. */
  copies?: string[]
}

/**
 * The placeholders of `snapshot` that count as hidden by hand. A table saved before does not tell them from the finds of the
 * detectors, so each plain word it looked for is one there, but for a word secrets are called by: that one hid the text of
 * whole conversations.
 */
function hiddenByHand({ values, sought = [], byHand }: PlaceholderTableSnapshot): readonly string[] {
  if (byHand !== undefined) return byHand
  return Object.entries(values).flatMap(([placeholder, value]) => {
    if (parsePlaceholder(placeholder)?.type !== 'SECRET' && !sought.includes(placeholder)) return []
    const word = withoutClosingMarks(value)
    return isPlainWord(word) && !isNameOfSecret(word) ? [placeholder] : []
  })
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
/** The longest PLACEHOLDER: the brackets, a type of 41 characters, `_` and 9 digits. */
const LONGEST = 53
const AT_END = new RegExp(`${PLACEHOLDER.source}$`)

/** Where the unfinished PLACEHOLDER at the end of `text` begins; -1 when it ends in none. A bracket with other words after it begins none. */
export const unfinishedPlaceholder = (text: string): number => text.search(/‹(?:[A-Z][A-Z_]{0,40}(?:_[0-9]{0,9})?)?$/)

/** The placeholder `text` has right before `end`, if any. */
export const placeholderBefore = (text: string, end: number): string | undefined => AT_END.exec(text.slice(Math.max(0, end - LONGEST), end))?.[0]

/**
 * The form two spellings of one value share: an email or a name in any case and any Unicode form, a card, IBAN or phone with any separators.
 * Of a whole text: the form that holds the form of each value in it (HistoryMasker looks for the values so).
 */
export function normalized(type: ValueType, value: string): string {
  switch (type) {
    case 'EMAIL':
    case 'HOST':
    case 'NAME':
    case 'WORD':
      return value.normalize('NFC').replace(/\s+/g, ' ').toLowerCase()
    case 'CARD':
    case 'PHONE':
      return value.replace(/\D+/g, '')
    case 'IBAN':
      return value.replace(/\s+/g, '').toUpperCase()
    default:
      return value
  }
}

/**
 * A value, whatever its spelling: detectors of one category share it. One written as `%40` or `\u041a` is another value: the chat
 * shows the one value of a placeholder, and would show the encoded one in place of the plain (worfy-polish ticket 571).
 */
const valueKey = (type: ValueType, value: string): string => `${VALUE_TYPES[type]}:${normalized(type, value)}`
/** A value as it is written. */
const spellingKey = (type: ValueType, value: string): string => `${VALUE_TYPES[type]}:${value}`

/** The table "placeholder → value" of one Session. */
export class PlaceholderTable {
  private readonly byValue = new Map<string, string>()
  /**
   * The placeholder of each SECRET, by the form an own word is known by: «Mask» gives a selection that type, and «Always
   * mask» then puts it on the own word list (worfy-polish ticket 311). A SECRET a detector found shares its placeholder with
   * an own word too, and is one hidden by hand from then on.
   */
  private readonly secretAsWord = new Map<string, string>()
  /** The first placeholder of each value exactly as written, by category: two spellings of one value have one each (spelled). */
  private readonly bySpelling = new Map<string, string>()
  private readonly values = new Map<string, string>()
  private readonly counts = new Map<ValueType, number>()
  /** Placeholders that stood in a text of this Session but are no value of this table (a fixture, an older Session). */
  private readonly foreign = new Set<string>()
  /** The values that only follow another one, and the placeholders of those (PlaceholderTableSnapshot.rests). */
  private readonly rests = new Map<string, Set<string>>()
  /** PlaceholderTableSnapshot.sought. */
  private readonly sought = new Set<string>()
  /** PlaceholderTableSnapshot.byHand. */
  private readonly byHand = new Set<string>()
  /** The types a value has in a table that was joined to this one, where it has another one here (alsoAs). Not in the snapshot. */
  private readonly others = new Map<string, Set<ValueType>>()
  /** The placeholders of the secrets with a mark of the shell in them, by length and value (knownAt). */
  private readonly withMarks = new Map<number, Map<string, string[]>>()
  /** PlaceholderTableSnapshot.copies. */
  readonly copies = new Set<string>()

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
   * `after`: the value is the rest of what a detector read, right after the value of that placeholder. It stays one until
   * it is found by itself.
   */
  placeholderFor(type: ValueType, value: string, after?: string): string {
    const known = this.known(type, value)
    if (known !== undefined && type === 'SECRET' && after === undefined) this.seek(known)
    if (known !== undefined && type === 'WORD') this.noteByHand(known)
    if (known !== undefined) return this.noteRest(known, after, false)
    const placeholder = this.next(type)
    this.byValue.set(valueKey(type, value), placeholder)
    this.keep(type, placeholder, value)
    return this.noteRest(placeholder, after, true)
  }

  /** `placeholder`, noted as one of a rest that follows `after`, or, without it, of a value by itself. */
  private noteRest(placeholder: string, after: string | undefined, isNew: boolean): string {
    if (after === undefined) this.rests.delete(placeholder)
    else if (isNew) this.rests.set(placeholder, new Set([after]))
    else this.rests.get(placeholder)?.add(after)
    return placeholder
  }

  /** `placeholder` stands for a value that is a SECRET too, whatever detector found it first. */
  private seek(placeholder: string): void {
    const type = parsePlaceholder(placeholder)?.type
    if (type !== undefined && type !== 'SECRET' && VALUE_TYPES[type] === 'secrets') this.sought.add(placeholder)
  }

  /** `placeholder` stands for a value a person hid. Only a secret needs the note: any other value is looked for all the same. */
  noteByHand(placeholder: string): void {
    const type = this.values.has(placeholder) ? parsePlaceholder(placeholder)?.type : undefined
    if (type === undefined || VALUE_TYPES[type] !== 'secrets') return
    this.byHand.add(placeholder)
    this.seek(placeholder)
  }

  /** Whether a person hid the value of `placeholder`, or may have (PlaceholderTableSnapshot.byHand). */
  isByHand(placeholder: string): boolean {
    return this.byHand.has(placeholder)
  }

  /** The type the value of `placeholder` is looked for by in a later text: a word that was a SECRET as well is looked for as one. */
  soughtAs(placeholder: string): ValueType | undefined {
    return this.sought.has(placeholder) ? 'SECRET' : parsePlaceholder(placeholder)?.type
  }

  /** The other types the value of `placeholder` is looked for by, for an answer that quotes another Session too (join): its own word may be a SECRET here. */
  alsoAs(placeholder: string): readonly ValueType[] {
    return [...(this.others.get(placeholder) ?? [])]
  }

  /** The placeholders of the values that `placeholder`, one of a rest, followed; undefined for a value by itself. */
  followed(placeholder: string): ReadonlySet<string> | undefined {
    return this.rests.get(placeholder)
  }

  /**
   * The placeholder of `value` in this very spelling (worfy-polish ticket 427): the one placeholderFor gives when it was
   * first seen so, else one of its own, for a text the person may still send as is: `Zorblax` must not come out as
   * `zorblax`. The model never sees two for one value: what is not sent as is goes under first().
   */
  spelled(type: ValueType, value: string, after?: string): string {
    const first = this.placeholderFor(type, value, after)
    if (this.values.get(first) === value) return first
    const known = this.bySpelling.get(spellingKey(type, value))
    if (known !== undefined) return this.noteRest(known, after, false)
    const placeholder = this.next(type)
    this.keep(type, placeholder, value)
    return this.noteRest(placeholder, after, true)
  }

  /** The one placeholder the model knows the value behind `placeholder` by, whatever its spelling; one of no value here stays. */
  first(placeholder: string): string {
    const value = this.values.get(placeholder)
    const type = parsePlaceholder(placeholder)?.type
    return value === undefined || type === undefined ? placeholder : (this.known(type, value) ?? placeholder)
  }

  private known(type: ValueType, value: string): string | undefined {
    return this.byValue.get(valueKey(type, value)) ?? (type === 'WORD' ? this.secretAsWord.get(normalized(type, value)) : undefined)
  }

  /** The next number of `type` that no foreign placeholder took. */
  private next(type: ValueType): string {
    let number = this.counts.get(type) ?? 0
    let placeholder: string
    do {
      number += 1
      placeholder = `${OPEN}${type}_${number}${CLOSE}`
    } while (this.foreign.has(placeholder))
    this.counts.set(type, number)
    return placeholder
  }

  private keep(type: ValueType, placeholder: string, value: string): void {
    this.values.set(placeholder, value)
    const spelling = spellingKey(type, value)
    if (!this.bySpelling.has(spelling)) this.bySpelling.set(spelling, placeholder)
    const word = normalized('WORD', value)
    if (type === 'SECRET' && !this.secretAsWord.has(word)) this.secretAsWord.set(word, placeholder)
    if (VALUE_TYPES[type] !== 'secrets' || !HAS_MARK.test(value)) return
    const ofLength = this.withMarks.get(value.length) ?? new Map<string, string[]>()
    this.withMarks.set(value.length, ofLength.set(value, [...(ofLength.get(value) ?? []), placeholder]))
  }

  /**
   * The length of the secret of this table that stands at `at` of `text` as a whole word; 0 for none. Only of one with a mark of
   * the shell in it, `x1y2&rm`: the table had it in quotes, say, and nothing in it is a command (worfy-polish ticket 618). Looked up
   * by its length, for a table may have thousands. The end of a sentence may stand behind it: `x1y2&rm. Then`.
   */
  readonly knownAt = (text: string, at: number): number => {
    let known = 0
    for (const [length, values] of this.withMarks) {
      if (length > known && values.get(text.slice(at, at + length))?.some((placeholder) => !this.rests.has(placeholder)) && /^[.,:!?\u2026]{0,8}(?:$|[\s;&|<>()`'"$\\,}\]])/.test(text.slice(at + length, at + length + 9))) known = length
    }
    return known
  }

  /** The placeholder of a piece a person hides: the one exactly `value` already has, of whatever type, else a new SECRET. It is a value by itself from now on. */
  hide(value: string): string {
    const known = [...this.values].find(([, each]) => each === value)?.[0]
    const placeholder = known === undefined ? this.placeholderFor('SECRET', value) : this.noteRest(known, undefined, false)
    this.noteByHand(placeholder)
    return placeholder
  }

  /** The real value behind a placeholder of this Session, as it was first seen. */
  valueOf(placeholder: string): string | undefined {
    return this.values.get(placeholder)
  }

  snapshot(): PlaceholderTableSnapshot {
    const rests = Object.fromEntries([...this.rests].map(([placeholder, after]) => [placeholder, [...after]]))
    return { values: Object.fromEntries(this.values), foreign: [...this.foreign], ...(this.rests.size > 0 && { rests }), ...(this.sought.size > 0 && { sought: [...this.sought] }), byHand: [...this.byHand], ...(this.copies.size > 0 && { copies: [...this.copies] }) }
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
   * Adds the values of `snapshot`, the table of another Session, for an answer that quotes both: a value both have keeps
   * the placeholder it has here, any other gets the next number here. Answers how a placeholder that stands in a text of
   * that Session is called here; one that stands for no value there gets a number of its own.
   * `kept`: the names given to the placeholders of that Session before, for an answer that goes on while its table grows
   * (worfy-polish ticket 599): they stay, and a new placeholder keeps its own name while nothing else has it here.
   */
  join(snapshot: PlaceholderTableSnapshot, kept?: Map<string, string>): (placeholder: string) => string {
    const [had, rests] = [new Set(this.values.keys()), new Map(this.rests)]
    const names = kept ?? new Map<string, string>()
    // The table of a closed Session is read anew for each answer: what was found in its texts for the last one is no value of it now.
    for (const [placeholder, name] of names) if (this.values.has(name) && !Object.hasOwn(snapshot.values, placeholder)) names.delete(placeholder)
    const nameOf = (placeholder: string): string => {
      const type = parsePlaceholder(placeholder)?.type
      if (type === undefined) return placeholder
      const name = names.get(placeholder) ?? (kept !== undefined && !this.values.has(placeholder) ? placeholder : this.next(type))
      names.set(placeholder, name)
      // No value of a later table takes it.
      if (!this.values.has(name)) this.foreign.add(name)
      return name
    }
    for (const [placeholder, value] of Object.entries(snapshot.values)) {
      const parsed = parsePlaceholder(placeholder)
      if (parsed === null) continue
      const { type } = parsed
      if (kept !== undefined && this.known(type, value) === undefined && !this.values.has(placeholder) && !this.foreign.has(placeholder)) {
        this.byValue.set(valueKey(type, value), placeholder)
        this.keep(type, placeholder, value)
        this.counts.set(type, Math.max(this.counts.get(type) ?? 0, parsed.number))
      }
      const name = this.spelled(type, value)
      names.set(placeholder, name)
      if (parsePlaceholder(name)?.type !== type) this.others.set(name, new Set([...this.alsoAs(name), type]))
    }
    // A rest that is a value by itself in the other table is one here.
    for (const [placeholder, after] of Object.entries(snapshot.rests ?? {})) {
      const name = nameOf(placeholder)
      if (!had.has(name) || rests.has(name)) this.rests.set(name, new Set([...(rests.get(name) ?? []), ...after.map(nameOf)]))
    }
    for (const placeholder of snapshot.sought ?? []) this.seek(nameOf(placeholder))
    for (const placeholder of hiddenByHand(snapshot)) this.noteByHand(nameOf(placeholder))
    return (placeholder) => this.first(nameOf(placeholder))
  }

  /**
   * Adds what the table of `snapshot` keeps: its placeholders stand for the same values here, and a new value takes a
   * number above both tables'. What this table has stays: a placeholder of both keeps its value here, and a value of
   * both the placeholder it has here; one that a person hid is kept in any case. A rest is one here only while both tables
   * mean the same by what it followed.
   */
  takeOver(snapshot: PlaceholderTableSnapshot): void {
    const restOf = (placeholder: string): string[] | undefined => {
      const after = snapshot.rests?.[placeholder]
      return after?.every((each) => !this.values.has(each) || this.values.get(each) === snapshot.values[each]) ? after : undefined
    }
    for (const copy of snapshot.copies ?? []) this.copies.add(copy)
    for (const placeholder of snapshot.foreign) if (!this.values.has(placeholder)) this.foreign.add(placeholder)
    const sought = new Set(snapshot.sought)
    const byHand = new Set(hiddenByHand(snapshot))
    for (const [placeholder, value] of Object.entries(snapshot.values)) {
      const after = restOf(placeholder)
      if (this.values.has(placeholder)) {
        if (this.values.get(placeholder) === value) {
          if (after === undefined) this.rests.delete(placeholder)
          else for (const each of after) this.rests.get(placeholder)?.add(each)
          if (sought.has(placeholder)) this.seek(placeholder)
          if (byHand.has(placeholder)) this.noteByHand(placeholder)
        }
        continue
      }
      const parsed = parsePlaceholder(placeholder)
      if (parsed === null) {
        this.foreign.add(placeholder)
        continue
      }
      this.keep(parsed.type, placeholder, value)
      if (after !== undefined) this.rests.set(placeholder, new Set(after))
      if (sought.has(placeholder)) this.seek(placeholder)
      if (byHand.has(placeholder)) this.noteByHand(placeholder)
      // One known already is another spelling of a value (spelled), or a value both tables have.
      if (this.known(parsed.type, value) === undefined) this.byValue.set(valueKey(parsed.type, value), placeholder)
      this.counts.set(parsed.type, Math.max(this.counts.get(parsed.type) ?? 0, parsed.number))
    }
    // The number of a value a person hid may be taken here by another value: the note goes to what the value has here, a new
    // number when it has none, or it would be looked for in no text of this Session (worfy-polish ticket 513).
    for (const placeholder of byHand) {
      const value = snapshot.values[placeholder]
      const type = parsePlaceholder(placeholder)?.type
      if (value === undefined || type === undefined || this.values.get(placeholder) === value) continue
      const own = [...this.values].filter(([, each]) => each === value).map(([each]) => each)
      for (const each of own.length > 0 ? own : [this.placeholderFor(type, value)]) this.noteByHand(each)
    }
  }
}
