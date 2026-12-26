// The detectors of today against those main had before worfy-polish ticket 475, a frozen copy of which is in
// test/fixtures/masking-detectors-frozen.ts. Two rounds of review found passwords main hid and the new code showed, so two
// rules hold on some thousands of made-up texts, the same ones on every run: a character main hides is hidden, and a masked
// text is masked no further than main itself would mask it.
import { describe, expect, it } from 'vitest'
import { enabledCategories, type MaskingCategory } from '../../src/shared/masking/categories'
import { maskText } from '../../src/shared/masking/engine'
import { findAllValues } from '../../src/shared/masking/pairs'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { findValues as findFrozen } from '../fixtures/masking-detectors-frozen'
import { HIDDEN_LINES, HIDDEN_PAIRS, notCovered, VISIBLE_PAIRS } from '../masking-pairs'

const OWN_WORDS = ['Northwind', 'Acme', 'user1']
const LEVEL = 'secretsContacts'
const CATEGORIES: ReadonlySet<MaskingCategory> = enabledCategories(LEVEL)

/** The values main hides in `text` and the detectors of today do not, whole or in part. */
const lost = (text: string): string[] => notCovered(text, findFrozen(text, CATEGORIES, OWN_WORDS), findAllValues(text, CATEGORIES, OWN_WORDS))

/** `text` masked, what a second pass of main would hide in it and ours would not (`less`), and the other way round (`more`). */
function secondPass(text: string): { masked: string; less: string[]; more: string[] } {
  const masked = maskText(text, { level: LEVEL, ownWords: OWN_WORDS }, new PlaceholderTable()).text
  return { masked, less: lost(masked), more: notCovered(masked, findAllValues(masked, CATEGORIES, OWN_WORDS), findFrozen(masked, CATEGORIES, OWN_WORDS)) }
}

describe('a value main hid', () => {
  it.each([
    'DB_PASSWORD := Acme.Kq9x2',
    'DB_PASSWORD := Kq9x2.Acme',
    'password := "Acme.horsebattery"',
    'password: &db DB2_PASSWORD = Kq9xWm4z',
    'password: &db API_TOKEN= Kq9xWm4z',
    'password: &db *token: Kq9xWm4z',
    "password: &x 'API_TOKEN':Kq9xWm4z",
    'password: &card 4111 1111 1111 1111',
    'password: &phone +1 555 010 0199',
    'a\r-DB_PASSWORD="Tr0u.Kq9"\rb',
    'a\u2028-DB_PASSWORD="Tr0u.Kq9"\u2028b',
    'a\u2029-DB_PASSWORD="Tr0u.Kq9"\u2029b',
    'password: !!Summer2024 # staging',
    'the staging password: !!Summer2024 for bob',
    'password: !!str Kq9xWm4z',
    'DB2_PASSWORD="db2.password"',
    'DB_PASSWORD="Kq9x(‹WORD_1›)"',
  ])('is hidden in %j', (text) => {
    expect(findFrozen(text, CATEGORIES, OWN_WORDS)).not.toEqual([])
    expect(lost(text)).toEqual([])
    expect(secondPass(text)).toMatchObject({ less: [], more: [] })
  })
})

describe('a masked text', () => {
  it.each([
    '- "API_TOKEN=‹WORD_1›.settings"',
    '     3\u2192API_TOKEN=‹WORD_1›.settings',
    '- "API_TOKEN=Acme.settings"',
    '     3\u2192API_TOKEN=Acme(settings)',
    '     3\u2192password: ‹WORD_1›(settings)',
    'docker run -e API_TOKEN=‹WORD_1›.settings x',
    'token: Acme.settings',
    'password: Acme.Kq9x2',
    'password: q7W)bZ4s{\n  token: make(x1)\n  secret: make(x2)',
  ])('gives nothing more to hide in %j', (text) => {
    expect(secondPass(text).more).toEqual([])
  })
})

describe('made-up texts', () => {
  /** A generator with a seed: the same texts on every run. */
  let seed = 475
  const next = (below: number): number => (seed = (seed * 48271) % 2147483647) % below
  const pick = <T>(list: readonly T[]): T => list[next(list.length)] as T
  const some = (most: number, one: () => string, between: readonly string[]): string =>
    Array.from({ length: 1 + next(most) }, one).reduce((text, each) => text + pick(between) + each)

  const NAMES = ['password', 'token', 'secret', 'db_password', 'DB_PASSWORD', 'API_TOKEN', 'X_KEY', 'DB2_PASSWORD', 'pass', 'DB_PASS', 'privateKey', 'passwordLabel', 'PASSWORD_FILE', 'user', 'Password']
  const WORDS = ['Northwind', 'Acme', 'user1', 'form2', 'config', 'secrets', 'x7Kq', 'Tr0u', 'Kq9', 'hunter22', 'null', 'string', 'process.env', 'bZ4s', 'ab', 'list', 'Summer2024', 'title', 'db2', '4111 1111 1111 1111', 'txt', '‹WORD_1›', '‹PASSWORD_7›']
  const MARKS = ['.', '.', '.', '(', ')', '[', ']', '&', '|', ';', ',', '!', '-', '_', '', '{', '}', '/', '\u203a', '<', '>', ':', '=', '@', '\\']
  const STARTS = ['', '', '', '', '!!', '&', '*', '$', '${', '(', '%', '@']
  const ENDS = ['', '', '', '', ')', ';', ',', '}', '!', ']', '{']
  const TAGS = ['', '', '', '', '', '!!str ', '&a ', '!!Summer2024 ', '&db !!int ', '!!binary ', '* ']
  const SEPARATORS = [': ', ': ', ':', ' : ', '=', '=', ' = ', '= ', ' := ', ': string = ', '?: str = ']
  const QUOTES = ['', '', '', '"', "'", '`', '\\"']
  const LINE_STARTS = ['', '', '  ', '    ', '   ', '- ', '+ ', '-', '> ', '  - ', '3\t', '   12\u2192  ', '- "', 'export ', '     3\u2192export ', 'const x = {', '// ', 'class A: ', 'docker run -e ']
  const LINE_ENDS = ['', '', ',', ';', '}', '"', '{', ' # x', ' ']
  const value = (): string => pick(STARTS) + some(4, () => pick(WORDS), MARKS) + pick(ENDS)
  const quoted = (text: string, quotes: readonly string[]): string => {
    const quote = pick(quotes)
    return quote + text + quote
  }
  const pair = (): string => quoted(pick(NAMES), ['', '', '"', "'", '\\"']) + pick(SEPARATORS) + pick(TAGS) + quoted(value(), QUOTES)
  const line = (): string => pick(LINE_STARTS) + some(3, pair, [', ', ' ', '; ', ' # ', '  ', ',']) + pick(LINE_ENDS)
  const FORMS = [...HIDDEN_PAIRS, ...HIDDEN_LINES, ...VISIBLE_PAIRS].map(([, form]) => form)
  /** Whole lines of random pairs, or a row of the table of pairs with random values. */
  const text = (): string => {
    const end = pick(['\n', '\n', '\r\n', '\r', '\u2028', '\u2029'])
    const lines = next(3) > 0 ? some(4, line, ['\n', '\n', '\n\n']) : pick(FORMS).replaceAll('\r\n', '\n').replaceAll('~', value)
    return lines.replaceAll('\n', end)
  }

  it('lose no value main hides, and are masked once', () => {
    const wrong: unknown[] = []
    for (let i = 0; i < 30_000 && wrong.length < 5; i++) {
      const made = text()
      const shown = lost(made)
      if (shown.length > 0) wrong.push({ made, shown })
      const { masked, less, more } = secondPass(made)
      if (less.length + more.length > 0) wrong.push({ made, masked, less, more })
    }
    expect(wrong).toEqual([])
  })
})
