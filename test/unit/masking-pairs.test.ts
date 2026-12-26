// The pairs "name of a secret: value" of YAML, JSON and code (worfy-polish ticket 475): a value that reads as a path or a
// call but has a digit is a password, and what is code or ordinary text stays readable. The rows are in test/masking-pairs.ts;
// test/contract/masking-send.test.ts gives the same rows to each Vendor.
import { describe, expect, it } from 'vitest'
import { enabledCategories } from '../../src/shared/masking/categories'
import { maskText } from '../../src/shared/masking/engine'
import { findAllValues } from '../../src/shared/masking/pairs'
import { PLACEHOLDER, PlaceholderTable } from '../../src/shared/masking/placeholders'
import { findValues as findFrozen } from '../fixtures/masking-detectors-frozen'
import { DOTTED_PASSWORDS, HIDDEN_LINES, HIDDEN_PAIRS, MARKED_PASSWORDS, notCovered, VISIBLE_PAIRS, withPassword } from '../masking-pairs'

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
    // Words of code, but written as no variable is.
    ['"password": "Tr0u.Password"', '"password": "‹PASSWORD_1›"'],
    ['"password": "db.Password2024"', '"password": "‹PASSWORD_1›"'],
    ['{password: Tr0u.value}', '{password: ‹PASSWORD_1›}'],
    // In an environment file only a path of settings is code (worfy-polish ticket 459).
    ['DB_PASSWORD="form2.password"', 'DB_PASSWORD="‹PASSWORD_1›"'],
    ['docker run -e DB_PASSWORD=db2.password x', 'docker run -e DB_PASSWORD=‹PASSWORD_1› x'],
    ['password := "Tr0u.Kq9"', 'password := "‹PASSWORD_1›"'],
    ['- "export DB_PASSWORD=ab(c1)x"', '- "export DB_PASSWORD=‹PASSWORD_1›"'],
    ['user:              app\npassword          : ab(c1)x', 'user:              app\npassword          : ‹PASSWORD_1›'],
    // A removed line of a diff.
    ['-password: ab(c1)x', '-password: ‹PASSWORD_1›'],
    ['a\r-password: ab(c1)x', 'a\r-password: ‹PASSWORD_1›'],
    // What reads as a type and its `=`.
    ['password: VzQ=ab(c1)x', 'password: ‹PASSWORD_1›'],
    // A line of text before it is no code.
    ['Here is the file;\npassword: ab(c1)x', 'Here is the file;\npassword: ‹PASSWORD_1›'],
    // An address keeps its host: only the password in it is hidden.
    ['api_token: redis://app1:Tr0uKq9x@cache.example.com', 'api_token: redis://app1:‹PASSWORD_1›@cache.example.com'],
  ])('only the value of %j', (text, masked) => {
    expect(mask(text)).toBe(masked)
  })

  it('belongs to Secrets, and is not looked for without it', () => {
    expect(findAllValues('password: Tr0u.Kq9', new Set(['contacts']), [])).toEqual([])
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
  // A type without quotes was hidden in place of the value before ticket 475, and still is, now with the value.
  it.each([
    // An `!!word` that is no type of YAML is the value.
    ['password: !!Summer2024 # staging', 'password: ‹PASSWORD_1› # staging'],
    ['the staging password: !!Summer2024 for bob', 'the staging password: ‹PASSWORD_1› for bob'],
    ['password: !!Summer2024 token: Kq9xWm4z', 'password: ‹PASSWORD_1› token: ‹TOKEN_1›'],
    // An anchor or a type with no value before the next name.
    ['password: &db token: Kq9xWm4z', 'password: &db token: ‹TOKEN_1›'],
    ["password: &db 'API_TOKEN':Kq9xWm4z", "password: &db 'API_TOKEN':‹TOKEN_1›"],
    ['password: &db API_TOKEN=Kq9xWm4z', 'password: &db API_TOKEN=‹TOKEN_1›'],
    ['password: &db *token: Kq9xWm4z', 'password: &db *token: ‹TOKEN_1›'],
    ['password: !!Summer2024 may2025 only', 'password: ‹PASSWORD_1› may2025 only'],
    ['password: !!null\nport: 1', 'password: ‹PASSWORD_1›\nport: 1'],
    ['password: !!int 48213355', 'password: ‹PASSWORD_1› ‹PASSWORD_2›'],
    ['password: !!binary QWxhZGRpbg==', 'password: ‹PASSWORD_1› ‹PASSWORD_2›'],
    ['password: !!str "Tr0u.Kq9"', 'password: ‹PASSWORD_1› "‹PASSWORD_2›"'],
    ['password: !!str hunter22x # staging', 'password: ‹PASSWORD_1› ‹PASSWORD_2› # staging'],
    ['password: &db hunter22x', 'password: &db ‹PASSWORD_1›'],
    ['password: &db "hunter22x"', 'password: &db "‹PASSWORD_1›"'],
    ['password: &card 4111 1111 1111 1111', 'password: &card ‹CARD_1›'],
    // What another detector finds in it stays a value by itself.
    ['password: !!str %4111 1111 1111 1111', 'password: ‹PASSWORD_1› ‹PASSWORD_2›‹CARD_1›'],
  ])('hides no value and is none of its own: %j', (text, masked) => {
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

/** Values that need no mark to be read, in the three forms main did not know (worfy-polish ticket 482). */
describe('a block of YAML, a name of Markdown and YAML in a string of JSON', () => {
  const VALUES = ['Summer2024', 'hunter22', '48213355', 'q7Wx-Lm4z', '!!Summer2024', '@Kq9xWm4z', 'Kq9xWm4z/x+2', 'Tr0u:Kq9x', 'Kq9x=Wm4z', 'QWxhZGRpbg1=', '$ecr3t!x9']
  it.each(['password: |\n  ~', 'db:\n  password: >-\n    ~\n  port: 1', '**password**: ~', '- `password`: ~\n- `port`: 1', '{"body":"password: \\"~\\""}'])('hide each password in %j', (form) => {
    for (const value of VALUES) expect(readable(withPassword(form, value), value), value).toEqual([])
  })

  it.each([
    ['password: |\n  Tr0u.Kq9\nport: 1', 'password: |\n  \u2039PASSWORD_1\u203a\nport: 1'],
    // A line more of the block is not read, nor is one with a space in it.
    ['password: >\n  Tr0u.Kq9\n  and more2', 'password: >\n  \u2039PASSWORD_1\u203a\n  and more2'],
    ['password: |\n  Tr0u.Kq9 and more', 'password: |\n  Tr0u.Kq9 and more'],
    ['password: |\n  -Tr0u.Kq9', 'password: |\n  \u2039PASSWORD_1\u203a'],
    // Under a name in a list the value stands deeper than the name does.
    ['- password: |\n    Tr0u.Kq9', '- password: |\n    \u2039PASSWORD_1\u203a'],
    ['- password: |\n  Tr0u.Kq9', '- password: |\n  Tr0u.Kq9'],
    ['password: |\n\n  Tr0u.Kq9', 'password: |\n\n  Tr0u.Kq9'],
    ['user: app, password: |\n  Tr0u.Kq9', 'user: app, password: |\n  Tr0u.Kq9'],
    ['password: |2 x\n  Tr0u.Kq9', 'password: |2 x\n  Tr0u.Kq9'],
    // Another setting: what of it is a secret its own name says.
    ['secrets: |\n  API_TOKEN=Tr0u.Kq9', 'secrets: |\n  API_TOKEN=\u2039TOKEN_1\u203a'],
    ['**password**: Tr0u.Kq9.', '**password**: \u2039PASSWORD_1\u203a.'],
    ['(`password`: Tr0u.Kq9)', '(`password`: \u2039PASSWORD_1\u203a)'],
    // The bracket at the end is a password's own, or closes the text around it; a type is told by it.
    ['**password**: Tr0u.Kq9)', '**password**: \u2039PASSWORD_1\u203a)'],
    ['**password**: q7W)bZ4s', '**password**: \u2039PASSWORD_1\u203a'],
    ['**password**: Kq9x(1)Wm,', '**password**: \u2039PASSWORD_1\u203a,'],
    // What closes the text around it stays in the text, behind a mark of its own too (worfy-polish ticket 487).
    ['**`password`: Summer2024**', '**`password`: \u2039PASSWORD_1\u203a**'],
    ['**`password`: Tr0u.Kq9.**)', '**`password`: \u2039PASSWORD_1\u203a.**)'],
    ['**`password`: Tr0u.Kq9"].**', '**`password`: \u2039PASSWORD_1\u203a"].**'],
    ["**`password`: Tr0u.Kq9'].**", "**`password`: \u2039PASSWORD_1\u203a'].**"],
    ['password: |\n  Kq9x*"]', 'password: |\n  \u2039PASSWORD_1\u203a"]'],
    ['password: |\n  Tr0u.Kq9*', 'password: |\n  \u2039PASSWORD_1\u203a'],
    // A `*` behind a word is of a password, as after `password: ` on one line.
    ['password: |\n  Summer*', 'password: |\n  \u2039PASSWORD_1\u203a'],
    ['password: |\n  Summer!*', 'password: |\n  \u2039PASSWORD_1\u203a'],
    ['password: >-\n  $ecret*\nport: 1', 'password: >-\n  \u2039PASSWORD_1\u203a\nport: 1'],
    ['password: |\n  $ecr3t*"]', 'password: |\n  \u2039PASSWORD_1\u203a"]'],
    ['password: |\n  $ecret', 'password: |\n  $ecret'],
    ['password: |\n  Tr0u.Kq9)', 'password: |\n  \u2039PASSWORD_1\u203a)'],
    ['password: |\n  q7W)bZ4s', 'password: |\n  \u2039PASSWORD_1\u203a'],
    ['password: |\n  Kq9x(1)Wm', 'password: |\n  \u2039PASSWORD_1\u203a'],
    ["x = ['- **password**: Tr0u.Kq9'],", "x = ['- **password**: \u2039PASSWORD_1\u203a'],"],
    ['password: |\n  Kq9x(1)Wm,', 'password: |\n  \u2039PASSWORD_1\u203a,'],
    ['password: |\n  varchar(255).', 'password: |\n  varchar(255).'],
    ['((**token**: uint256))', '((**token**: uint256))'],
    // The names of types are of Markdown alone, and whole.
    ['password: |\n  sha256', 'password: |\n  \u2039PASSWORD_1\u203a'],
    ['**password**: sha256x9', '**password**: \u2039PASSWORD_1\u203a'],
    ['password**: Tr0u.Kq9', 'password**: Tr0u.Kq9'],
    ['**password**: Tr0u.Kq9 for the staging', '**password**: Tr0u.Kq9 for the staging'],
    ['**`password`: Tr0u.Kq9** and **`token`: 4096**', '**`password`: Tr0u.Kq9** and **`token`: 4096**'],
    ['password: |\n  x1', 'password: |\n  x1'],
    ['pass: |\n  12345', 'pass: |\n  12345'],
    ['db_password1: |\n  db-password1', 'db_password1: |\n  db-password1'],
    ['password: |\n  \u2039PASSWORD_1\u203a-x1', 'password: |\n  \u2039PASSWORD_1\u203a-x1'],
    ['password: |\n  CorrectHorse', 'password: |\n  CorrectHorse'],
    ['**password**: **Tr0u.Kq9**', '**password**: **Tr0u.Kq9**'],
    ['**password**: correct-horse', '**password**: correct-horse'],
    ['"password: \\"Tr0u.Kq9\\", port: 1"', '"password: \\"\u2039PASSWORD_1\u203a\\", port: 1"'],
    ['"password: \\\\"Tr0u.Kq9\\\\""', '"password: \\\\"Tr0u.Kq9\\\\""'],
    ['"password: \\"correct-horse\\""', '"password: \\"\u2039PASSWORD_1\u203a\\""'],
    // An address keeps its host.
    ['api_token: |\n  redis://app1:Tr0uKq9x@cache.example.com', 'api_token: |\n  redis://app1:\u2039PASSWORD_1\u203a@cache.example.com'],
  ])('only the value of %j', (text, masked) => {
    expect(mask(text)).toBe(masked)
  })

  it.each(['Summer2024', 'correct-horse1', 'Tr0u.Kq9'])('hide %s with what closes the text around it after it', (value) => {
    for (const form of ['password: |\n  ', '**password**: ', '`password`: ', "const rows = ['- **password**: "]) {
      for (const end of ['', '.', ').', '**.', '}.', "'],", '"],', '"]']) expect(mask(form + value + end), form + end).not.toContain(value)
    }
    expect(mask('password: |\n  CorrectHorse.')).toBe('password: |\n  CorrectHorse.')
  })

  it.each([
    "const rows = ['- **password**: ~'],",
    '**`password`: ~**',
    "x = ['**`password`: ~**'],",
    '**`password`: ~"**',
    'password: |\n  ~"]',
    "password: |\n  ~').",
    'password: |\n  ~`.',
    '**`password`: ~"]**',
    'password: |\n  ~".',
    "password: |\n  ~']",
    'password: |\n  ~`]',
  ])('give the table the password without what closes the text around it, so a later text hides it too: %j', (form) => {
    // The bracket a password opens is not closed by the one of the text; a quote in the middle ends nothing.
    for (const value of ['Tr0u.Kq9', 'Tr0u[Kq9xWm', 'Tr0u"Kq9xWm']) {
      const table = new PlaceholderTable()
      expect(maskText(withPassword(form, value), { level: 'secrets' }, table).text).toBe(withPassword(form, '\u2039PASSWORD_1\u203a'))
      expect(table.snapshot().values).toEqual({ '\u2039PASSWORD_1\u203a': value })
    }
  })

  it.each([
    ['blocks of YAML', 'password: |\n  Tr0u.Kq9\n'],
    ['names with a comment full of names', `password: | # ${'password: | # '.repeat(64)}\n`],
    ['names of Markdown', '`token`: a1.b2 '],
    ['strings of JSON', 'token: \\"a1.b2\\" '],
    ['a block with one long value', 'token:a1b.'],
    ['a block with one long value of brackets', 'token:a1)]'],
  ])('take a time that grows with the text: %s', (_name, piece) => {
    const text = (size: number): string => (piece.startsWith('token:') && !piece.includes(' ') ? 'password: |\n  ' : '') + piece.repeat(Math.ceil(size / piece.length))
    const [whole, part] = [text(320_000), text(20_000)]
    const time = (run: () => void): number => Math.min(...[1, 2, 3].map(() => {
      const from = performance.now()
      run()
      return performance.now() - from
    }))
    mask(part)
    // Sixteen times the text: sixteen times the time, or 256 were it quadratic.
    expect(time(() => mask(whole))).toBeLessThan(5 * time(() => { for (let i = 0; i < 16; i++) mask(part) }) + 5)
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
  /** What a second pass hides that main would not: main itself hides all that stands beside a placeholder in a bare line `NAME=value`. */
  const more = (once: string, ownWords: string[]): string[] => {
    const categories = enabledCategories('secrets')
    return notCovered(once, findAllValues(once, categories, ownWords), findFrozen(once, categories, ownWords))
  }
  const KNOWN = '‹SECRET_1›'

  it.each([...HIDDEN_PAIRS, ...HIDDEN_LINES])('is as masked once: %s', (_name, form) => {
    for (const value of [...DOTTED_PASSWORDS, ...MARKED_PASSWORDS]) {
      for (const piece of [WORD, KNOWN]) {
        for (const whole of [value, `${piece}.${value}`, `${piece})${value}`, `${value}.${piece}.${value}`, `${value}.${piece}`, `${value})${piece}`, `${piece}.settings`, `${piece}(settings)`, piece]) {
          const [once = ''] = passes(withPassword(form, whole), [WORD], ['Kq9xWm4z'])
          expect(more(once, [WORD]), whole).toEqual([])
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

  it('hides a password whole that has an own word in it', () => {
    expect(passes('{password: Northwind.Kq9x2, port: 1}', [WORD], [])).toEqual(['{password: ‹WORD_1›‹PASSWORD_1›, port: 1}', '{password: ‹WORD_1›‹PASSWORD_1›, port: 1}'])
    // A bracket at the end of the password above opens no block of code.
    expect(passes('db:\n  password: q7W)bZ4s{\n  token: (user1', ['user1'], [])[0]).toBe('db:\n  password: ‹PASSWORD_1›\n  token: ‹TOKEN_1›‹WORD_1›')
    expect(passes('{password: ‹WORD_1›.Kq9x2, port: 1}', [WORD], [])[0]).toBe('{password: ‹WORD_1›‹PASSWORD_1›, port: 1}')
  })

  it('hides nothing beside a placeholder that is no part of a password', () => {
    for (const text of ['secret: ‹WORD_1›.settings', 'secret: ‹WORD_12›(settings)', 'password: &db ‹WORD_1›-settings', 'password: &db ‹WORD_1›-x1', 'token: ‹WORD_1›)x', '- "API_TOKEN=‹WORD_1›.settings"', '     3\u2192API_TOKEN=‹WORD_1›.settings', '     3\u2192API_TOKEN=*‹WORD_1›(null', 'password: ‹WORD_1›-form2']) expect(mask(text)).toBe(text)
    // With a digit of its own it may be one.
    expect(mask('password: ‹WORD_1›)bZ4s')).toBe('password: ‹WORD_1›‹PASSWORD_1›')
    expect(mask('     3\u2192API_TOKEN=Tr0u_‹WORD_1›')).toBe('     3\u2192API_TOKEN=‹TOKEN_1›‹WORD_1›')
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
