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

describe('a tag of YAML', () => {
  it.each([
    // An `!!word` that is no type of YAML is the value.
    ['password: !!Summer2024 # staging', 'password: ‹PASSWORD_1› # staging'],
    ['the staging password: !!Summer2024 for bob', 'the staging password: ‹PASSWORD_1› for bob'],
    ['password: !!Summer2024 token: Kq9xWm4z', 'password: ‹PASSWORD_1› token: ‹TOKEN_1›'],
    // An anchor or a type with no value before the next name.
    ['password: &db token: Kq9xWm4z', 'password: &db token: ‹TOKEN_1›'],
    ["password: &db 'API_TOKEN':Kq9xWm4z", "password: &db 'API_TOKEN':‹TOKEN_1›"],
    ['password: &db API_TOKEN=Kq9xWm4z', 'password: &db API_TOKEN=‹TOKEN_1›'],
    ['password: !!null\nport: 1', 'password: ‹PASSWORD_1›\nport: 1'],
    ['password: !!int 48213355', 'password: !!int ‹PASSWORD_1›'],
    ['password: !!binary QWxhZGRpbg==', 'password: !!binary ‹PASSWORD_1›'],
  ])('is no value, and hides none: %j', (text, masked) => {
    expect(mask(text)).toBe(masked)
  })
})

/** Values the code before ticket 475 hid in each of the forms below: none of them may show again. */
describe('what was hidden before ticket 475', () => {
  const VALUES = ['Summer2024', 'hunter22', 'q7Wx-Lm4z', '!!Summer2024', '!Summer2024', '*Summer2024', '@Kq9xWm4z', '48213355', 'Kq9xWm4z/x+2', 'Tr0u:Kq9x', 'Kq9x=Wm4z', '$ecr3t!x9', '%Kq9xWm4z']
  const FORMS = [
    'password: ~',
    'password: ~ # staging',
    'the password: ~ for bob',
    'password: ~ token: ~',
    '{password: ~, port: 1}',
    '"password": "~"',
    "'password': '~'",
    '{\\"password\\": \\"~\\"}',
    'const password = "~"',
    "const password: string = '~'",
    'password := "~"',
    'DB_PASSWORD=~',
    'DB_PASSWORD="~"',
    'export DB_PASSWORD=~ && run',
    '-e DB_PASSWORD=~ x',
    'password=~',
    'db:\n  password: ~\n  port: 1',
    'const x = {\n  password: "~",\n}',
    '- password: ~',
    '+  password: ~',
  ]
  it.each(FORMS)('stays hidden in %j', (form) => {
    for (const value of VALUES) expect(readable(withPassword(form, value), value), value).toEqual([])
  })

  it('stays hidden under the name it is made of', () => {
    expect(mask('DB2_PASSWORD="db2.password"')).toBe('DB2_PASSWORD="‹PASSWORD_1›"')
  })
})

it('leaves the last field of a long type of code as it is', () => {
  const text = `interface Options {\n${'  /** One more. */\n'.repeat(150)}  token: make(x1)\n  port: number\n}`
  expect(mask(text)).toBe(text)
})

describe('a text masked twice', () => {
  const WORD = 'Northwind'
  /** `text` masked by one table over and over, as a paste is masked and then the message with it. */
  const passes = (text: string, ownWords: string[], known: string[]): string[] => {
    const table = new PlaceholderTable()
    for (const value of known) table.placeholderFor('SECRET', value)
    const once = maskText(text, { level: 'secrets', ownWords }, table).text
    const twice = maskText(once, { level: 'secrets', ownWords }, table).text
    return [once, twice]
  }
  const KNOWN = '‹SECRET_1›'

  it.each([...HIDDEN_PAIRS, ...HIDDEN_LINES])('is as masked once: %s', (_name, form) => {
    for (const value of [...DOTTED_PASSWORDS, ...MARKED_PASSWORDS]) {
      for (const piece of [WORD, KNOWN]) {
        for (const whole of [value, `${piece}.${value}`, `${piece})${value}`, `${value}.${piece}.${value}`, `${value}.${piece}`, `${value})${piece}`, `${piece}.settings`, `${piece}(settings)`, piece]) {
          const [once, twice] = passes(withPassword(form, whole), [WORD], ['Kq9xWm4z'])
          // A line \`NAME=value\` is of ticket 459: the text around a placeholder is hidden there whatever it is.
          if (form.includes('=~') && (whole.includes('settings') || whole.startsWith(KNOWN))) continue
          expect(twice, whole).toBe(once)
        }
      }
    }
  })

  it.each(VISIBLE_PAIRS)('stays as it is but for the own words: %s', (_name, text) => {
    for (const word of ['user', 'user1', 'form2', 'auth', 'config', 'tokens', 'step2', 'db1', 'secrets', 'Login', 'hash', 'models', 'Buffer', 'token', 'password']) {
      const [once, twice] = passes(text, [word], [])
      expect(twice, word).toBe(once)
    }
  })

  it('hides a password whole under a name that is only about one, the first time as the second', () => {
    expect(passes('passwordLabel: hunter22)x7Kq', [WORD], [])).toEqual(['passwordLabel: ‹PASSWORD_1›‹PASSWORD_2›', 'passwordLabel: ‹PASSWORD_1›‹PASSWORD_2›'])
  })

  it('hides nothing beside a placeholder that is no part of a password', () => {
    for (const text of ['secret: ‹WORD_1›.settings', 'secret: ‹WORD_12›(settings)', 'token: ‹WORD_1›)x', 'const token: string = "‹WORD_1›.settings"']) expect(mask(text)).toBe(text)
    // With a digit of its own it may be one.
    expect(mask('password: ‹WORD_1›)bZ4s')).toBe('password: ‹WORD_1›‹PASSWORD_1›')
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
