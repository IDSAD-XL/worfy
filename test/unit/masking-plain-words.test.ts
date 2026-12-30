// An ordinary word taken for a secret (worfy-polish ticket 512). `type IntegrationSecretPart = 'access' | 'refresh'` made
// `access` a secret, and "Full access" became "Full ‹SECRET_16›" in the whole conversation. Now:
// - a member of a union of strings and a word secrets are called by are no value of any detector;
// - a plain word (letters alone) is hidden where it is found and stays in every other text;
// - what a person hid is looked for in every text all the same, a plain word too;
// - every other value is hidden and looked for as before.
// The passwords are made up and put together when the test runs: scripts/check-personal.mjs would see a whole one.
import { describe, expect, it } from 'vitest'
import { HistoryMasker } from '../../src/main/agent/session/masking'
import type { MaskedSession } from '../../src/main/masking/store'
import { maskText, type MaskingSettings } from '../../src/shared/masking/engine'
import { PlaceholderTable, type PlaceholderTableSnapshot } from '../../src/shared/masking/placeholders'

const SECRETS: MaskingSettings = { level: 'secrets' }
/** `password`, `sunshine` and `sparrow` in Russian, as escapes: code is ASCII. */
const RU_PASSWORD = '\u043f\u0430\u0440\u043e\u043b\u044c'
const RU_TOKENS = '\u0442\u043e\u043a\u0435\u043d\u044b'
const RU_SPARROW = '\u0432\u043e\u0440\u043e\u0431\u0435\u0439'
/** Passwords with a digit, a mark or mixed case. */
const DIGIT = ['sun', 'shine', '9'].join('')
const MARK = ['red', '#', 'kestrel'].join('')
const MIXED = ['qWe', 'RtYui'].join('')
const STRONG = ['Tr0u', 'Kq9x'].join('')

const mask = (text: string, settings: MaskingSettings = SECRETS): string => maskText(text, settings, new PlaceholderTable()).text

describe('a word secrets are called by is no value', () => {
  // The eight finds of letters alone in the transcripts of one day; not one was a secret.
  it.each([
    "export type IntegrationSecretPart = 'access' | 'refresh' | 'client'",
    'GH_TOKEN=invalid pnpm test',
    "{ access_token: 'kept' | 'dropped' }",
    'redis://:password@localhost:6379 redis://bob:password@localhost:6379',
    "API_KEY: 'secrets'",
    "FR_GH_TOKEN: 'token'",
    'curl -u bob:word https://example.com',
    `https://bob:${RU_PASSWORD}@example.com`,
  ])('of the measured ones: %s', (text) => {
    expect(mask(text)).toBe(text)
  })

  it('the one measured word that names no secret is hidden where it stands', () => {
    expect(mask("access_token: 'kept'")).toBe("access_token: '\u2039TOKEN_1\u203a'")
  })

  it.each([
    'DB_PASSWORD=password',
    'DB_PASSWORD="Password"',
    'API_KEY=PLACEHOLDER',
    'api_key: "changeme"',
    "const token = 'refresh'",
    'client_secret = "secrets"',
    '{"password":"dummy","token":"Tokens"}',
    '{\\"password\\":\\"example\\"}',
    "define('DB_PASSWORD', 'password');",
    "define( 'AUTH_KEY', 'secret' );",
    'curl -U proxy:secret https://example.com',
    'curl --user bob:tokens https://example.com',
    'curl -u "bob:password" https://example.com',
    'wget --password=password https://example.com',
    'mysql -u root -ppassword shop',
    'deploy --token token --password "secret"',
    'DB_PASSWORD=password; ./deploy',
    '`DB_PASSWORD=password`, then',
    'run it --password password.',
    `DB_PASSWORD=${RU_PASSWORD}`,
    `API_TOKEN="${RU_TOKENS}"`,
    'postgres://app:test@db.example.com/shop',
    'spring.datasource.password=password',
    'user,password\nbob,password\nann,secret',
    '| user | password |\n| --- | --- |\n| bob | password |',
  ])('in %s', (text) => {
    expect(mask(text)).toBe(text)
  })

  it.each([
    [`DB_PASSWORD=${['password', '1'].join('')}`, 'DB_PASSWORD=\u2039PASSWORD_1\u203a'],
    [`DB_PASSWORD=${['test', 'Kq9'].join(',')}`, 'DB_PASSWORD=\u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a'],
    [`X_PASSWORD=${['secret', 'qWeRt'].join('|')}`, 'X_PASSWORD=\u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a'],
    [`password: |\n  ${RU_PASSWORD}*`, 'password: |\n  \u2039PASSWORD_1\u203a'],
    [`API_KEY='${['access', '2024'].join('-')}'`, "API_KEY='\u2039SECRET_1\u203a'"],
    [`DB_PASSWORD="${['pass', 'word!'].join('')}"`, 'DB_PASSWORD="\u2039PASSWORD_1\u203a"'],
    [`mysql -u root -p${['secret', '7'].join('')} shop`, 'mysql -u root -p\u2039PASSWORD_1\u203a shop'],
    [`curl -u bob:${['word', 'press3'].join('')} https://example.com`, 'curl -u bob:\u2039PASSWORD_1\u203a https://example.com'],
    ['DB_PASSWORD=battery', 'DB_PASSWORD=\u2039PASSWORD_1\u203a'],
  ])('but a password that has such a word in it, or another word, is hidden: %s', (text, hidden) => {
    expect(mask(text)).toBe(hidden)
  })

  it('a password after its first `@` in a URL stays hidden, whatever word it begins with', () => {
    const text = `redis://app:${['token', '2024'].join('@')}@localhost:6379`
    expect(mask(text)).not.toContain('app:token')
  })
})

describe('a member of a union of strings is no value', () => {
  it.each([
    "type WebhookSecretKind = 'signing' | 'legacy' | 'none'",
    "  secretKind: 'signing' | 'legacy'",
    "let passwordState: 'unset' | 'weak' = 'unset' | 'weak'",
    'type SecretState = "expired" | "valid"',
    "type SecretState = 'expired'\n  | 'valid'",
    "type SecretState = 'expired'\r\n  | 'valid'",
    "type SecretState =\n  | 'expired'\n  | 'valid'",
    "interface Row { secret_state: 'half-open' | 'shut_down' }",
    '{"code":"type SecretState = \\"expired\\" | \\"valid\\""}',
    '{ "secret_state": "expired" | "valid" }',
    "let appSecret: Kind = 'signing' | 'legacy'",
    // A member of a union that is an object: its line starts with a bar as the row of a table does.
    "type Row =\n  | { secretKind: 'signing' | 'legacy' }\n  | { secretKind: 'expired' }".replace("'expired'", "'none'"),
    `type Row = ${'x'.repeat(600)}; | secretKind: 'signing' | 'legacy'`,
    'appSecret := "signing" | "legacy"',
    // The number of a line and a bar before the code, as eslint and Babel print it (worfy-polish ticket 513).
    "12 | type SecretKind = 'signing' | 'legacy'",
    "> 12 | export type SecretKind = 'signing' | 'legacy'",
    "  11 | interface Row {\n> 12 |   secretKind: 'signing' | 'legacy'\n     |               ^^^\n  13 | }",
    "  12 |   | { secretKind: 'signing' | 'legacy' }",
    "  12 |   secretKind: 'signing' | 'legacy'\n  13 | }",
    "type Row =\n  | (Foo & { secretKind: 'signing' | 'legacy' })",
    "type SecretState = 'expired'\n| 'valid'",
    "(kind: string | null, secretKind: 'signing' | 'legacy')",
    'secret_state: Literal["expired", "valid"]',
    "secret_kinds = ['signing', 'legacy']",
  ])('%s', (text) => {
    expect(mask(text)).toBe(text)
  })

  it.each([
    ["password: 'Tr0u.Kq9' | tee", "password: '\u2039PASSWORD_1\u203a' | tee"],
    [`x_password = '${STRONG}' | '${DIGIT}'`, `x_password = '\u2039PASSWORD_1\u203a' | '${DIGIT}'`],
    ["password: 'word1' | 'x'", "password: '\u2039PASSWORD_1\u203a' | 'x'"],
    [`password: '${MARK}' | 'other'`, "password: '\u2039PASSWORD_1\u203a' | 'other'"],
    // A row of a table on the next line, and rows that start with a bar and end without one.
    ["password: 'qWeRtYuiOp'\n| 'name' | 'value' |", "password: '\u2039PASSWORD_1\u203a'\n| 'name' | 'value' |"],
    ["password: 'qWeRtYuiOp'\r\n| `name` | `value` |\r\n", "password: '\u2039PASSWORD_1\u203a'\r\n| `name` | `value` |\r\n"],
    ["| bob | password: 'qWeRtYuiOp' | 'admin'\n", "| bob | password: '\u2039PASSWORD_1\u203a' | 'admin'\n"],
    ["a\n> | password: 'qWeRtYuiOp' | 'admin'", "a\n> | password: '\u2039PASSWORD_1\u203a' | 'admin'"],
    // Rows of a table without a bar at an edge, and with a bracket in an earlier cell (worfy-polish ticket 513).
    ["db | password: 'battery' | 'note'", "db | password: '\u2039PASSWORD_1\u203a' | 'note'"],
    ['bob | "password": "battery" | "note"', 'bob | "password": "\u2039PASSWORD_1\u203a" | "note"'],
    ["12 | password: 'battery' | 'note'", "12 | password: '\u2039PASSWORD_1\u203a' | 'note'"],
    ["  12 | password: 'battery' | 'note'\n  13 | password: 'battery' | 'x'", "  12 | password: '\u2039PASSWORD_1\u203a' | 'note'\n  13 | password: '\u2039PASSWORD_1\u203a' | 'x'"],
    // A line that declares something and has a second statement, and the number of a line that is not the next one.
    ["12 | type x; | password: 'battery' | 'note'", "12 | type x; | password: '\u2039PASSWORD_1\u203a' | 'note'"],
    ["  12 |   password: 'battery' | 'note'\n  17 | x", "  12 |   password: '\u2039PASSWORD_1\u203a' | 'note'\n  17 | x"],
    ["| db (main) | password: 'battery' | 'note'", "| db (main) | password: '\u2039PASSWORD_1\u203a' | 'note'"],
    ["| db (main) | the password: 'battery' | 'note'", "| db (main) | the password: '\u2039PASSWORD_1\u203a' | 'note'"],
    ["| {a} | password: 'battery' | 'note'", "| {a} | password: '\u2039PASSWORD_1\u203a' | 'note'"],
    ["password: 'battery'\n| 'name' | 'value'", "password: '\u2039PASSWORD_1\u203a'\n| 'name' | 'value'"],
    // A pipe of a shell, an "or" of code and the cell of a table are no union.
    ["password: 'battery' | tee log", "password: '\u2039PASSWORD_1\u203a' | tee log"],
    ["DB_PASSWORD='battery' | 'x'", "DB_PASSWORD='\u2039PASSWORD_1\u203a' | 'x'"],
    ["password: 'battery' || 'horse'", "password: '\u2039PASSWORD_1\u203a' || 'horse'"],
    ["| password: 'battery' | 'horse' |", "| password: '\u2039PASSWORD_1\u203a' | 'horse' |"],
  ])('%s opens no password', (text, hidden) => {
    expect(mask(text)).toBe(hidden)
  })

  it('Detect only finds none of them either, and a password as before', () => {
    const found = (text: string): string[] => maskText(text, { level: 'secrets', mode: 'detect' }, new PlaceholderTable()).found.map(({ value }) => value)
    expect(found("type SecretPart = 'access' | 'refresh'\nGH_TOKEN=invalid\ntype TokenState = 'expired' | 'valid'")).toEqual([])
    expect(found(`API_KEY='meadow' DB_PASSWORD=${DIGIT}`)).toEqual(['meadow', DIGIT])
  })
})

/** One Session, whose table is read anew for each text of its history, as worfy reads it for a Linked machine. */
function session(known: PlaceholderTableSnapshot = { values: {}, foreign: [] }, settings: MaskingSettings = SECRETS) {
  let table = PlaceholderTable.restore(known)
  const store = { table: () => PlaceholderTable.restore(table.snapshot()), saveTable: (_session: MaskedSession, next: PlaceholderTable) => void (table = next) }
  const reads = (text: string): string => {
    const masker = new HistoryMasker(store, { vendor: 'claude', id: 'session-1' }, '/projects/demo', settings)
    const shown = masker.text(text)
    masker.save()
    return shown
  }
  return {
    reads,
    /** A text to the agent, masked into the same table. */
    sends: (text: string): string => maskText(text, settings, table).text,
    hides: (value: string): string => table.hide(value),
    table: () => table,
  }
}
const restored = (text: string, table: PlaceholderTable): string => text.replace(/\u2039[A-Z_]+_\d+\u203a/gu, (each) => table.valueOf(each) ?? each)

describe('a plain word is hidden where it is found and stays in the other texts', () => {
  it.each([
    ["API_KEY='meadow'", 'the meadow behind Meadow Street'],
    ["const webhookSecret = 'Welcome'", 'Welcome back, welcome'],
    ['DB_PASSWORD=sunshine', 'sunshine, and SUNSHINE'],
    [`X_KEY=${RU_SPARROW}`, `one ${RU_SPARROW} here`],
    // Names in code of a secret, each word of them one secrets are called by; the finds of this repository had them.
    ["const secret = 'client_secret'", 'the field client_secret is read'],
    ["X_SECRET='ACCESS_TOKEN'", 'set ACCESS_TOKEN first'],
    ["const secret = 'access-token'", 'the header access-token is read'],
    ["const secret = 'clientSecret'", 'the field clientSecret is read'],
  ])('%s, then %s', (first, later) => {
    const s = session()
    const hidden = s.reads(first)
    expect(hidden).toMatch(/\u2039[A-Z]+_1\u203a/u)
    expect(s.reads(later)).toBe(later)
    // With its name beside it, it is hidden again, by the same placeholder.
    expect(s.reads(first)).toBe(hidden)
    expect(restored(hidden, s.table())).toBe(first)
  })

  it.each([
    ['a digit', DIGIT],
    ['a mark', MARK],
    ['mixed case', MIXED],
    ['a hyphen', ['red', 'kestrel'].join('-')],
    ['sixteen letters', 'correcthorsebattery'],
    ['another word before the name of a secret', 'summer_pass'],
    ['another word in capitals before it', 'HUNTER_KEY'],
    ['words joined by _', 'red_kestrel'],
    ['mixed case before the name of a secret', 'qWeRtYuiKey'],
  ])('a value with %s is looked for in every text as before', (_what, value) => {
    const s = session()
    expect(s.reads(`API_KEY='${value}'`)).toBe("API_KEY='\u2039SECRET_1\u203a'")
    expect(s.reads(`log in with ${value} now`)).toBe('log in with \u2039SECRET_1\u203a now')
  })

  // Every one of them reads as a name of code, and base looked for each.
  it.each(['my_staging_db_password', 'correct_horse_battery_staple_key', 'summer_pass', 'HUNTER_KEY', 'client_secret', 'accessToken'])(
    'a password that reads as a name of code is looked for as before: %s',
    (password) => {
      const s = session()
      expect(s.reads(`DB_PASSWORD=${password}`)).toBe('DB_PASSWORD=\u2039PASSWORD_1\u203a')
      expect(s.reads(`log in with ${password} now`)).toBe('log in with \u2039PASSWORD_1\u203a now')
      // Alone or as a SECRET too (`sought`), in a table of this version and in one saved before: that takes nothing away.
      for (const more of [{}, { byHand: [] }, { sought: ['\u2039PASSWORD_1\u203a'] }, { sought: ['\u2039PASSWORD_1\u203a'], byHand: [] }]) {
        const known = session({ values: { '\u2039PASSWORD_1\u203a': password }, foreign: [], ...more })
        expect(known.reads(`log in with ${password} now`)).toBe('log in with \u2039PASSWORD_1\u203a now')
      }
    },
  )

  it('found first as a plain word and later with a digit beside it: the longer one is looked for, the word is not', () => {
    const s = session()
    s.reads("API_KEY='sunshine'")
    s.reads(`API_KEY='${DIGIT}'`)
    expect(s.reads(`${DIGIT} is not sunshine`)).toBe('\u2039SECRET_2\u203a is not sunshine')
    // The other way round too.
    const other = session()
    other.reads(`API_KEY='${DIGIT}'`)
    other.reads("API_KEY='sunshine'")
    expect(other.reads(`${DIGIT} is not sunshine`)).toBe('\u2039SECRET_1\u203a is not sunshine')
  })

  it('a password cut at a mark into a plain word and a rest is hidden whole in a later text', () => {
    const password = ['sunshine', 'Kq9x'].join(';')
    const s = session()
    const first = s.reads(`DB_PASSWORD=${password}`)
    expect(first).not.toContain('sunshine')
    expect(first).not.toContain('Kq9x')
    const later = s.reads(`log in with ${password}, the sunshine is out`)
    expect(later).not.toContain('Kq9x')
    expect(later).not.toContain('with sunshine')
    expect(later).toContain('the sunshine is out')
    expect(restored(later, s.table())).toBe(`log in with ${password}, the sunshine is out`)
  })

  it('such a password of fewer than eight characters is hidden as a whole word only', () => {
    const password = ['abcd', 'K9'].join(';')
    const s = session()
    s.reads(`DB_PASSWORD=${password}`)
    expect(restored(s.reads(`log in with ${password} now`), s.table())).toBe(`log in with ${password} now`)
    expect(s.reads(`log in with ${password} now`)).toBe('log in with \u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a now')
    expect(s.reads(`x${password}x`)).toBe(`x${password}x`)
  })

  it('a placeholder a person sends back stands for its word, and the word itself goes as it is', () => {
    const s = session()
    const hidden = s.sends("API_KEY='meadow'")
    expect(s.sends(`${hidden} is the meadow key`)).toBe(`${hidden} is the meadow key`)
    expect(restored(hidden, s.table())).toBe("API_KEY='meadow'")
  })
})

describe('what a person hid is looked for in every text', () => {
  it.each(['sunshine', 'access', RU_SPARROW, 'client_secret'])('a piece hidden by hand: %s', (word) => {
    const s = session()
    const placeholder = s.hides(word)
    expect(s.reads(`Full ${word} here`)).toBe(`Full ${placeholder} here`)
  })

  it('a word a detector found first is looked for once a person hides it too, by the same placeholder', () => {
    const s = session()
    s.reads('DB_PASS=battery')
    s.reads("API_KEY='meadow'")
    expect(s.reads('a battery in the meadow')).toBe('a battery in the meadow')
    expect(s.hides('battery')).toBe('\u2039PASSWORD_1\u203a')
    expect(s.hides('meadow')).toBe('\u2039SECRET_1\u203a')
    expect(s.reads('a battery in the meadow')).toBe('a \u2039PASSWORD_1\u203a in the \u2039SECRET_1\u203a')
  })

  it('a word that is an own word as well is looked for in any case, and after it left the list', () => {
    const s = session(undefined, { ...SECRETS, ownWords: ['Meadow'] })
    s.reads("API_KEY='meadow'")
    expect(s.reads('the Meadow account')).toMatch(/^the \u2039[A-Z]+_1\u203a account$/u)
    expect(s.sends('the Meadow account')).toMatch(/^the \u2039[A-Z]+_\d\u203a account$/u)
    expect(session(s.table().snapshot()).reads('the meadow account')).toMatch(/^the \u2039[A-Z]+_1\u203a account$/u)
  })

  it('goes with the table a new Session takes over, and what a detector found goes as that', () => {
    const last = session()
    last.reads("API_KEY='meadow'")
    last.hides('sunshine')
    const next = new PlaceholderTable()
    next.takeOver(last.table().snapshot())
    expect(session(next.snapshot()).reads('sunshine in the meadow')).toBe('\u2039SECRET_2\u203a in the meadow')
    // Both tables have the word, one of them by hand: it is by hand in the one that takes over.
    const own = new PlaceholderTable()
    maskText("API_KEY='sunshine'", SECRETS, own)
    const byHand = new PlaceholderTable()
    byHand.hide('sunshine')
    own.takeOver(byHand.snapshot())
    expect(session(own.snapshot()).reads('sunshine')).toBe('\u2039SECRET_1\u203a')
    // The number of the one hidden by hand is another value's here: the word has its own, and that one is by hand then.
    const taken = new PlaceholderTable()
    maskText("API_KEY='meadow'\nAPI_KEY='sunshine'", SECRETS, taken)
    taken.takeOver(byHand.snapshot())
    expect(session(taken.snapshot()).reads('sunshine in the meadow')).toBe('\u2039SECRET_2\u203a in the meadow')
  })

  it('is joined with the table of another Session for one answer: what a person hid and what only followed a secret stay that (worfy-assistant-home ticket 06)', () => {
    const [here, other] = [new PlaceholderTable(), new PlaceholderTable()]
    const [nightjar, email] = [here.hide('Nightjar'), here.placeholderFor('EMAIL', 'a@example.com')]
    const both = here.placeholderFor('SECRET', '|staging', nightjar)
    const [sunshine, secret] = [other.hide('sunshine'), other.placeholderFor('SECRET', STRONG)]
    const [own, shared, alone] = [other.placeholderFor('SECRET', '|production', secret), other.placeholderFor('SECRET', '|staging', secret), other.placeholderFor('EMAIL', 'A@Example.com')]
    const again = other.hide('Nightjar')
    const nameOf = here.join(other.snapshot())
    expect([sunshine, secret, own].map((each) => here.valueOf(nameOf(each)))).toEqual(['sunshine', STRONG, '|production'])
    expect([again, alone, shared].map(nameOf)).toEqual([nightjar, email, both])
    expect([here.isByHand(nameOf(sunshine)), here.isByHand(nameOf(secret))]).toEqual([true, false])
    expect([here.followed(nameOf(own)), here.followed(both), here.followed(nameOf(secret))]).toEqual([new Set([nameOf(secret)]), new Set([nightjar, nameOf(secret)]), undefined])
    // One of no value there is no value's here either, and has one name.
    const foreign = nameOf('\u2039SECRET_99\u203a')
    expect([here.valueOf(foreign), nameOf('\u2039SECRET_99\u203a')]).toEqual([undefined, foreign])
  })

  it('goes there also when its number is taken and the table that takes over has no such word (worfy-polish ticket 513)', () => {
    const last = new PlaceholderTable()
    last.hide('sunshine')
    last.hide('meadow')
    const next = new PlaceholderTable()
    maskText(`API_KEY='${STRONG}'`, SECRETS, next)
    next.takeOver(last.snapshot())
    const s = session(next.snapshot())
    expect(s.reads(`sunshine in the meadow ${STRONG}`)).toBe('\u2039SECRET_3\u203a in the \u2039SECRET_2\u203a \u2039SECRET_1\u203a')
    expect(restored('\u2039SECRET_3\u203a', s.table())).toBe('sunshine')
    // Taken over once more, as after a restart, it takes no further number.
    next.takeOver(last.snapshot())
    expect(session(next.snapshot()).reads('sunshine')).toBe('\u2039SECRET_3\u203a')
  })
})

describe('a table saved before (it does not say what a person hid)', () => {
  const OLD: PlaceholderTableSnapshot = {
    values: { '\u2039SECRET_1\u203a': 'access', '\u2039SECRET_2\u203a': 'sunshine', '\u2039PASSWORD_1\u203a': 'battery', '\u2039PASSWORD_2\u203a': 'kestrel', '\u2039SECRET_3\u203a': DIGIT },
    foreign: [],
    // Found as a SECRET as well, or hidden by hand.
    sought: ['\u2039PASSWORD_2\u203a'],
  }

  it('looks for the plain words it looked for, but not for a word secrets are called by', () => {
    const s = session(OLD)
    const text = `Full access, sunshine, battery, kestrel, ${DIGIT}`
    expect(s.reads(text)).toBe('Full access, \u2039SECRET_2\u203a, battery, \u2039PASSWORD_2\u203a, \u2039SECRET_3\u203a')
    expect(restored('\u2039SECRET_1\u203a \u2039SECRET_2\u203a', s.table())).toBe('access sunshine')
  })

  it('is one of this version after its first save, and stays so: a new find is no word hidden by hand', () => {
    const s = session(OLD)
    s.reads("API_KEY='meadow'")
    const saved = JSON.parse(JSON.stringify(s.table().snapshot())) as PlaceholderTableSnapshot
    expect(saved.byHand).toEqual(['\u2039SECRET_2\u203a', '\u2039PASSWORD_2\u203a'])
    expect(session(saved).reads('sunshine in the meadow, full access')).toBe('\u2039SECRET_2\u203a in the meadow, full access')
  })

  it('looks for no word secrets are called by that it has as a password either', () => {
    const s = session({ values: { '\u2039PASSWORD_1\u203a': 'api_key', '\u2039TOKEN_1\u203a': 'change_me' }, foreign: [] })
    expect(s.reads('the api_key field: change_me')).toBe('the api_key field: change_me')
    expect(restored('\u2039PASSWORD_1\u203a \u2039TOKEN_1\u203a', s.table())).toBe('api_key change_me')
  })

  it('an empty list of this version is no table saved before', () => {
    expect(session({ ...OLD, byHand: [] }).reads('sunshine')).toBe('sunshine')
  })

  it('written by an older worfy after a rollback hides more, never less', () => {
    const s = session()
    s.reads("API_KEY='meadow'")
    s.hides('sunshine')
    s.reads('DB_PASS=battery')
    s.hides('battery')
    // An older worfy drops the field it does not know, and looks for a password of letters only when `sought` names it.
    const { values, foreign, sought } = s.table().snapshot()
    expect(sought).toEqual(['\u2039PASSWORD_1\u203a'])
    expect(session({ values, foreign, ...(sought && { sought }) }).reads('sunshine in the meadow, a battery')).toBe('\u2039SECRET_2\u203a in the \u2039SECRET_1\u203a, a \u2039PASSWORD_1\u203a')
  })
})
