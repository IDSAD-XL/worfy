// The pairs "name of a secret: value" of YAML, JSON and code (worfy-polish ticket 475): a value that reads as a path or a
// call but has a digit is a password, and what is code or ordinary text stays readable. The rows are in test/masking-pairs.ts;
// test/contract/masking-send.test.ts gives the same rows to each Vendor.
import { describe, expect, it } from 'vitest'
import { maskText } from '../../src/shared/masking/engine'
import { PLACEHOLDER, PlaceholderTable } from '../../src/shared/masking/placeholders'
import { DOTTED_PASSWORDS, HIDDEN_LINES, HIDDEN_PAIRS, MARKED_PASSWORDS, VISIBLE_PAIRS, withPassword } from '../masking-pairs'

const mask = (text: string): string => maskText(text, { level: 'secrets' }, new PlaceholderTable()).text

/** The pieces of four characters of `value`: none may stay in a masked text. */
const pieces = (value: string): string[] => Array.from({ length: value.length - 3 }, (_, at) => value.slice(at, at + 4))

/** What of `value` is still readable in `text` once it is masked. */
const readable = (text: string, value: string): string[] => {
  const masked = mask(text)
  return pieces(value).filter((piece) => masked.includes(piece))
}

describe('the table of pairs', () => {
  it('has fifteen rows of each kind at least', () => {
    expect(HIDDEN_PAIRS.length).toBeGreaterThanOrEqual(15)
    expect(VISIBLE_PAIRS.length).toBeGreaterThanOrEqual(15)
  })

  it.each(HIDDEN_PAIRS)('hides a password with a full stop in %s', (_name, text) => {
    for (const value of DOTTED_PASSWORDS) expect(readable(withPassword(text, value), value), value).toEqual([])
  })

  it.each(HIDDEN_LINES)('hides a password with a mark in %s', (_name, text) => {
    for (const value of MARKED_PASSWORDS) expect(readable(withPassword(text, value), value), value).toEqual([])
  })

  it.each(VISIBLE_PAIRS)('leaves %s as it is', (_name, text) => {
    expect(mask(text)).toBe(text)
  })
})

describe('what is hidden of a pair', () => {
  it.each([
    ['password: Tr0u.Kq9', 'password: ‹PASSWORD_1›'],
    ['password: "Tr0u.Kq9"', 'password: "‹PASSWORD_1›"'],
    ["{ password: 'Tr0u.Kq9' }", "{ password: '‹PASSWORD_1›' }"],
    ['db:\n  password: Tr0u.Kq9 # the old one\n  port: 5432', 'db:\n  password: ‹PASSWORD_1› # the old one\n  port: 5432'],
    ['db:\r\n  password: Tr0u.Kq9\r\n  port: 5432', 'db:\r\n  password: ‹PASSWORD_1›\r\n  port: 5432'],
    ['password: &db_password !!str Tr0u.Kq9', 'password: &db_password !!str ‹PASSWORD_1›'],
    ['api_token: Tr0u.Kq9', 'api_token: ‹TOKEN_1›'],
    ['"password": "ab(c1)"', '"password": "‹PASSWORD_1›"'],
    ['{password: &app Tr0u.Kq9}', '{password: &app ‹PASSWORD_1›}'],
    ['password: !!str "Tr0u.Kq9"', 'password: !!str "‹PASSWORD_1›"'],
    // Words of code, but written as no variable is.
    ['"password": "Tr0u.Password"', '"password": "‹PASSWORD_1›"'],
    ['"password": "db.Password2024"', '"password": "‹PASSWORD_1›"'],
    ['{password: Tr0u.value}', '{password: ‹PASSWORD_1›}'],
    // In an environment file only a path of settings is code (worfy-polish ticket 459).
    ['DB_PASSWORD="form2.password"', 'DB_PASSWORD="‹PASSWORD_1›"'],
    // A line of text before it is no code.
    ['Here is the file;\npassword: ab(c1)x', 'Here is the file;\npassword: ‹PASSWORD_1›'],
    // An address keeps its host: only the password in it is hidden.
    ['api_token: redis://app1:Tr0uKq9x@cache.example.com', 'api_token: redis://app1:‹PASSWORD_1›@cache.example.com'],
  ])('only the value of %j', (text, masked) => {
    expect(mask(text)).toBe(masked)
  })

  it('gives one value the same placeholder in YAML, in JSON and in an .env line', () => {
    expect(mask('password: Tr0u.Kq9\n{"password":"Tr0u.Kq9"}\nDB_PASSWORD=Tr0u.Kq9')).toBe(
      'password: ‹PASSWORD_1›\n{"password":"‹PASSWORD_1›"}\nDB_PASSWORD=‹PASSWORD_1›',
    )
  })

  it.each(['password: Tr0u.Kq9', 'password: ab(c1)x', '{"password":"Tr0u.Kq9"}'])('gives back the text of %j', (text) => {
    const table = new PlaceholderTable()
    const masked = maskText(text, { level: 'secrets' }, table).text
    expect(masked).not.toBe(text)
    expect(masked.replace(PLACEHOLDER, (placeholder) => table.valueOf(placeholder) ?? placeholder)).toBe(text)
  })
})

describe('a line `name: value` in code', () => {
  /** The same line, which is a password in a file of settings. */
  const LINE = 'token: make(x1)'

  it('is hidden on its own and under a name', () => {
    expect(mask(LINE)).toBe('token: ‹TOKEN_1›)')
    expect(mask(`auth:\n  ${LINE}\n`)).toBe('auth:\n  token: ‹TOKEN_1›)\n')
    expect(mask(`auth:\n  user: app\n\n  ${LINE}\n`)).toBe('auth:\n  user: app\n\n  token: ‹TOKEN_1›)\n')
  })

  it.each([
    ['an object', `const user = {\n  name: 'a'\n\n  ${LINE}\n  id: 1\n}`],
    ['an object with an empty line of spaces', `const user = {\n  \n  ${LINE}\n  id: 1\n}`],
    ['an object with the line ends of Windows', `const user = {\r\n  name\r\n\r\n  ${LINE}\r\n  id: 1\r\n}`],
    ['the arguments of a call', `connect(\n  ${LINE}\n  port: 1\n)`],
    ['a class', `class Login:\n    user: str\n    ${LINE}\n    name: str`],
    ['the last line of a block', `  ${LINE}\n}`],
    ['a line after a comma', `  name,\n  ${LINE}\n  port: 1`],
    ['a line of a diff', `+const user = {\n+  name: 'a'\n+  ${LINE}\n+  id: 1\n+}`],
  ])('stays in %s', (_name, text) => {
    expect(mask(text)).toBe(text)
  })

  it('is not taken for code by a block that is closed', () => {
    const text = `const a = {\n  b: 1\n}\nauth:\n  ${LINE}\n  port: 1`
    expect(mask(text)).toContain('  token: ‹TOKEN_1›)\n')
  })

  it('stays when it ends with a comma or a semicolon', () => {
    expect(mask(`${LINE},`)).toBe(`${LINE},`)
    expect(mask(`${LINE};`)).toBe(`${LINE};`)
  })
})

describe('random passwords', () => {
  /** A generator with a seed: the same values on every run. */
  const random = (seed: number) => (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

  it.each([
    ['YAML', (value: string) => `db:\n  password: ${value}\n  port: 5432`],
    ['YAML in quotes', (value: string) => `db:\n  password: '${value}'\n  port: 5432`],
    ['JSON', (value: string) => `{"user":"app","password":"${value}"}`],
    ['TypeScript', (value: string) => `const db = {\n  password: '${value}',\n}`],
  ])('with full stops are hidden in %s', (_name, wrap) => {
    const next = random(475)
    const left: string[] = []
    for (let i = 0; i < 500; i++) {
      const chars = Array.from({ length: 16 }, (_, at) => (at > 0 && at < 15 && next() < 0.15 ? '.' : LETTERS[Math.floor(next() * LETTERS.length)]))
      const value = chars.join('')
      if (/[0-9]/.test(value) && mask(wrap(value)).includes(value)) left.push(value)
    }
    // One in a hundred may read as a word of code; before ticket 475 every third did.
    expect(left.length).toBeLessThanOrEqual(5)
  })
})
