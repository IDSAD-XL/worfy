// Categories and levels of Masking (worfy-prompt-privacy, owner decision Q4): the category is the
// unit, a level is a ready set of categories, and a category can be turned on or off over the level.
// Identifiers (UUIDs, long hex strings such as git SHAs) are off on every level: in code and logs they
// are rarely secret and would bury the real finds.

export const CATEGORIES = ['secrets', 'finance', 'contacts', 'network', 'people', 'identifiers', 'ownWords'] as const
export type MaskingCategory = (typeof CATEGORIES)[number]

export const LEVELS = ['off', 'secrets', 'secretsContacts', 'allPersonal'] as const
/** Off; Secrets; Secrets + contacts; All personal. */
export type MaskingLevel = (typeof LEVELS)[number]

/** Mask replaces what it finds with placeholders; Detect only reports it and leaves the text as it is. */
export type MaskingMode = 'mask' | 'detect'

export type CategoryOverrides = Partial<Record<MaskingCategory, boolean>>

const SECRETS: readonly MaskingCategory[] = ['secrets', 'finance', 'ownWords']
const SECRETS_CONTACTS: readonly MaskingCategory[] = [...SECRETS, 'contacts', 'network']

const LEVEL_CATEGORIES: Record<MaskingLevel, readonly MaskingCategory[]> = {
  off: [],
  secrets: SECRETS,
  secretsContacts: SECRETS_CONTACTS,
  allPersonal: [...SECRETS_CONTACTS, 'people'],
}

/** The categories a level turns on, with the overrides applied over it. */
export function enabledCategories(level: MaskingLevel, overrides: CategoryOverrides = {}): ReadonlySet<MaskingCategory> {
  const enabled = new Set(LEVEL_CATEGORIES[level])
  for (const category of CATEGORIES) {
    const override = overrides[category]
    if (override === true) enabled.add(category)
    if (override === false) enabled.delete(category)
  }
  return enabled
}

/**
 * Masking by exactly `categories`, whatever a level turns on: level `off` with each of them turned on over it. What the
 * review sheet of a long paste (worfy-prompt-privacy ticket 07) masks a paste by.
 */
export function exactlyCategories(categories: Iterable<MaskingCategory>): { level: 'off'; categories: CategoryOverrides; mode: 'mask' } {
  return { level: 'off', categories: Object.fromEntries([...categories].map((category) => [category, true])), mode: 'mask' }
}

/** The type of a masked value, the TYPE of its placeholder ‹TYPE_N›, and the category it belongs to. */
export const VALUE_TYPES = {
  API_KEY: 'secrets',
  TOKEN: 'secrets',
  PRIVATE_KEY: 'secrets',
  PASSWORD: 'secrets',
  SECRET: 'secrets',
  CARD: 'finance',
  IBAN: 'finance',
  EMAIL: 'contacts',
  PHONE: 'contacts',
  IP: 'network',
  HOST: 'network',
  /** A person's name: only in a name column of a dump (ticket 02) or in the own word list, never in free text (Q6). */
  NAME: 'people',
  ADDRESS: 'people',
  DOCUMENT: 'people',
  BIRTH_DATE: 'people',
  UUID: 'identifiers',
  HEX: 'identifiers',
  WORD: 'ownWords',
} as const satisfies Record<string, MaskingCategory>

export type ValueType = keyof typeof VALUE_TYPES
