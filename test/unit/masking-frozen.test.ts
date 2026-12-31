// The detectors of today against those main had before worfy-polish ticket 475, a frozen copy of which is in
// test/fixtures/masking-detectors-frozen.ts. Three rounds of review found passwords main hid and the new code showed, so three
// rules hold on some thousands of made-up texts, the same ones on every run: a character main hides is hidden, a masked text
// is masked no further than main itself would mask it, and a value main finds is hidden in a later text of the Session. What runs
// in a value of a command line is none of it since worfy-polish ticket 618, so it is cut off the finds of main first; which words
// those are is tested in masking-value-end.test.ts.
import { describe, expect, it } from 'vitest'
import { HistoryMasker } from '../../src/main/agent/session/masking'
import { enabledCategories, type MaskingCategory, VALUE_TYPES } from '../../src/shared/masking/categories'
import { type Found, withoutCommands } from '../../src/shared/masking/detectors'
import { maskText, replaced } from '../../src/shared/masking/engine'
import { findAllValues } from '../../src/shared/masking/pairs'
import { PLACEHOLDER, PlaceholderTable } from '../../src/shared/masking/placeholders'
import { isNameOfSecret, withoutClosingMarks } from '../../src/shared/masking/words'
import { findValues as findFrozen } from '../fixtures/masking-detectors-frozen'
import { HIDDEN_LINES, HIDDEN_PAIRS, notCovered, VISIBLE_PAIRS } from '../masking-pairs'

const OWN_WORDS = ['Northwind', 'Acme', 'user1']
const LEVEL = 'secretsContacts'
const CATEGORIES: ReadonlySet<MaskingCategory> = enabledCategories(LEVEL)

/**
 * The values main hides in `text` and the detectors of today do not, whole or in part, but for a word secrets are called by
 * (worfy-polish ticket 512), and the `**` of Markdown, which main took for a value where it stands behind a placeholder.
 */
const lost = (text: string): string[] =>
  notCovered(text, withoutCommands(text, findFrozen(text, CATEGORIES, OWN_WORDS)), findAllValues(text, CATEGORIES, OWN_WORDS)).filter(
    (value) => !isNameOfSecret(withoutClosingMarks(value)) && value !== '**',
  )

/** `text` masked, what a second pass of main would hide in it and ours would not (`less`), and the other way round (`more`). */
function secondPass(text: string): { masked: string; less: string[]; more: string[] } {
  const masked = maskText(text, { level: LEVEL, ownWords: OWN_WORDS }, new PlaceholderTable()).text
  return { masked, less: lost(masked), more: notCovered(masked, findAllValues(masked, CATEGORIES, OWN_WORDS), findFrozen(masked, CATEGORIES, OWN_WORDS)) }
}

/** What a Linked machine sees of `later` when the Session's table has `finds`, the values found in `text`: without the placeholders. */
function shownLater(text: string, finds: readonly Found[], later: readonly string[]): string[] {
  const table = new PlaceholderTable()
  replaced(text, finds.map((find) => ({ ...find, value: text.slice(find.start, find.end), category: VALUE_TYPES[find.type] })), table)
  const masker = new HistoryMasker({ table: () => table, saveTable: () => undefined }, { vendor: 'claude', id: 'session-1' }, '/projects/demo', null)
  return later.map((each) => masker.text(each).replace(PLACEHOLDER, ''))
}

/**
 * Whether `find` is what main took for an email in the password of a URL: `7Wz2@example.com` of `://app:Kq9x@7Wz2@example.com`.
 * The password is hidden whole now (worfy-polish ticket 532), and the half of it with the host behind it is no value.
 */
const isEndOfUrl = (text: string, { start, type }: Found): boolean => type === 'EMAIL' && /:\/\/[^\s/:]*:\S*[@/']\S*$/.test(text.slice(0, start))

/** The later texts that show more of a value main finds in `text` than after the finds of main. A `rest` is no value by itself: `{`. */
function shownInNext(text: string): string[] {
  const finds = withoutCommands(text, findFrozen(text, CATEGORIES, OWN_WORDS))
  const later = finds.filter((find) => find.rest !== true && !isEndOfUrl(text, find)).map(({ start, end }) => `then login with ${text.slice(start, end)} please`)
  const [before, now] = [shownLater(text, finds, later), shownLater(text, findAllValues(text, CATEGORIES, OWN_WORDS), later)]
  return later.filter((_, index) => (now[index] ?? '').length > (before[index] ?? '').length)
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
    expect(shownInNext(text)).toEqual([])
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
  let seed = 0
  const next = (below: number): number => (seed = (seed * 48271) % 2147483647) % below
  const pick = <T>(list: readonly T[]): T => list[next(list.length)] as T
  const some = (most: number, one: () => string, between: readonly string[]): string =>
    Array.from({ length: 1 + next(most) }, one).reduce((text, each) => text + pick(between) + each)

  const NAMES = ['password', 'token', 'secret', 'db_password', 'DB_PASSWORD', 'API_TOKEN', 'X_KEY', 'DB2_PASSWORD', 'pass', 'DB_PASS', 'privateKey', 'passwordLabel', 'PASSWORD_FILE', 'user', 'Password']
  const WORDS = ['Northwind', 'Acme', 'user1', 'form2', 'config', 'secrets', 'x7Kq', 'Tr0u', 'Kq9', 'hunter22', 'null', 'string', 'process.env', 'bZ4s', 'ab', 'list', 'Summer2024', 'title', 'db2', '4111 1111 1111 1111', 'txt', '‹WORD_1›', '‹PASSWORD_7›']
  const MARKS = ['.', '.', '.', '(', ')', '[', ']', '&', '|', ';', ',', '!', '-', '_', '', '{', '}', '/', '\u203a', '<', '>', ':', '=', '@', '\\']
  const STARTS = ['', '', '', '', '!!', '&', '*', '$', '${', '(', '%', '@']
  const ENDS = ['', '', '', '', ')', ';', ',', '}', '!', ']', '{', '*', '**', '"]']
  const TAGS = ['', '', '', '', '', '!!str ', '&a ', '!!Summer2024 ', '&db !!int ', '!!binary ', '* ']
  const SEPARATORS = [': ', ': ', ':', ' : ', '=', '=', ' = ', '= ', ' := ', ': string = ', '?: str = ', ': |\n    ', ': >-\n      ', ': | # x\n  ', ': |2\n+    ']
  const QUOTES = ['', '', '', '"', "'", '`', '\\"']
  const LINE_STARTS = ['', '', '  ', '    ', '   ', '- ', '+ ', '-', '> ', '  - ', '3\t', '   12\u2192  ', '- "', 'export ', '     3\u2192export ', 'const x = {', '// ', 'class A: ', 'docker run -e ']
  const LINE_ENDS = ['', '', ',', ';', '}', '"', '{', ' # x', ' ']
  const value = (): string => pick(STARTS) + some(4, () => pick(WORDS), MARKS) + pick(ENDS)
  const quoted = (text: string, quotes: readonly string[]): string => {
    const quote = pick(quotes)
    return quote + text + quote
  }
  const pair = (): string => quoted(pick(NAMES), ['', '', '"', "'", '\\"', '**', '`']) + pick(SEPARATORS) + pick(TAGS) + quoted(value(), QUOTES)
  const line = (): string => pick(LINE_STARTS) + some(3, pair, [', ', ' ', '; ', ' # ', '  ', ',']) + pick(LINE_ENDS)
  const FORMS = [...HIDDEN_PAIRS, ...HIDDEN_LINES, ...VISIBLE_PAIRS].map(([, form]) => form)
  /** What the other detectors of main read: a password of a command, an address or a call. */
  const COMMANDS = [
    "define('DB_PASSWORD', '~');",
    'curl -u app:~ https://example.com',
    "curl -u 'app:~' https://example.com",
    'curl --proxy-user app:~ https://example.com',
    'mysql -u root -p~ demo',
    "mysql -u root -p'~' demo",
    'run --password ~ now',
    'run --token ~',
    'run --api-key ~',
    'run --db-password ~',
    'run --access-token ~',
    'run --client-secret "~"',
    'Authorization: ApiKey ~',
    'Authorization: Bearer ~',
    'redis://app:~@example.com',
    'redis://:~@example.com',
    'const password: string = "~"',
    "DB_PASSWORD=$'~\\'x'",
    // Known forms of keys, in two parts: no scanner takes them for real ones.
    `curl -H "X-Auth: ${'Bea'}rer a1B2c3D4e5F6g7H8~"`,
    `use ${'gh'}p_a1B2c3D4e5F6g7H8i9J0k1 ~`,
    `use ${'s'}k-proj-a1B2c3D4e5F6g7H8 ~`,
    `use ${'ey'}JhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl ~`,
    `-----BEGIN ${'PRIV'}ATE KEY-----\n${'MIIEvQ'.repeat(8)}\n-----END ${'PRIV'}ATE KEY-----\n~`,
  ]
  /** Whole lines of random pairs, a command, or a row of the table of pairs, with random values. */
  const text = (): string => {
    const end = pick(['\n', '\n', '\r\n', '\r', '\u2028', '\u2029'])
    const kind = next(6)
    const lines = kind > 2 ? some(4, line, ['\n', '\n', '\n\n']) : kind > 0 ? pick(COMMANDS).replaceAll('~', value) : pick(FORMS).replaceAll('\r\n', '\n').replaceAll('~', value)
    return lines.replaceAll('\n', end)
  }

  it('lose no value main hides, are masked once, and hide it in the next text too', () => {
    // Here, so a repeat of the test reads the same texts.
    seed = 475
    const wrong: unknown[] = []
    for (let i = 0; i < 3_000 && wrong.length < 5; i++) {
      const made = text()
      const shown = lost(made)
      if (shown.length > 0) wrong.push({ made, shown })
      const { masked, less, more } = secondPass(made)
      if (less.length + more.length > 0) wrong.push({ made, masked, less, more })
      const later = shownInNext(made)
      if (later.length > 0) wrong.push({ made, later })
    }
    expect(wrong).toEqual([])
  })
})
