// The quality bar of the Masking engine (worfy-prompt-privacy ticket 01, owner decision Q4): on the
// made-up developer texts of test/fixtures/masking/, the level Secrets hides every key of a known format
// and hides nothing in code, a diff, or a log of git SHAs, UUIDs and paths; one value of a Session keeps
// one placeholder. The keys are made up and assembled from parts when the test runs: the fixtures hold
// {{NAME}} markers only, so neither scripts/check-personal.mjs nor GitHub push protection sees a token.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LEVELS } from '../../src/shared/masking/categories'
import { maskText, type MaskingSettings } from '../../src/shared/masking/engine'
import { columnType, findDumpValues } from '../../src/shared/masking/dumps'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { ms } from '../time-scale'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'masking')
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8')

/** `seed` repeated to exactly `length` characters. */
const fill = (seed: string, length: number): string => seed.repeat(Math.ceil(length / seed.length)).slice(0, length)

const KEYS: Record<string, string> = {
  GITHUB_CLASSIC: `gh${'p'}_${fill('a1B2c3D4', 36)}`,
  GITHUB_FINE: `github${'_pat'}_${fill('11ABCD', 22)}_${fill('xY9kQ2', 59)}`,
  ANTHROPIC: `sk${'-ant'}-api03-${fill('Zq7_aB3-xY9k', 95)}AA`,
  OPENAI: `sk${'-proj'}-${fill('Ab3dEf6hIj9kLm2n', 64)}`,
  AWS_ID: `AK${'IA'}${'IOSFODNN7EXAMPLE'}`,
  AWS_SECRET: `${'wJalrXUtnFEMI'}/K7MDENG/${'bPxRfiCYEXAMPLEKEY'}`,
  SLACK: `xo${'xb'}-${'1234567890'}-${'1234567890123'}-${fill('AbCdEf123456', 24)}`,
  STRIPE: `sk${'_live'}_${fill('4eC39HqLyjWDarjtT1zdp7dc', 24)}`,
  GOOGLE: `AI${'za'}${'SyD-9tSrke72PouQMnMX-a7eZSW0jkFMBWY'}`,
  JWT: `ey${'J'}${'hbGciOiJIUzI1NiJ9'}.ey${'J'}${'zdWIiOiIxIn0'}.${'sflKxwRJSMeKKF2QT4fwpMeJf36P'}`,
  BEARER: `${'opaque'}${fill('7Fq2Lm9Xr4', 32)}`,
  CURL_PASSWORD: `${'Gr4nite'}-${'Falcon'}`,
  MYSQL_PASSWORD: `${'Qu1et'}${'Meadow'}`,
  DB_PASSWORD: `${'Copper'}#${'Lantern'}88`,
  NPM: `np${'m'}_${fill('a1b2c3d4e5', 36)}`,
  GITLAB: `glp${'at'}-${fill('xYz123AbC_', 20)}`,
  PYPI: `py${'pi'}-AgEIcHlwaS5vcmc${fill('CJGQ2ZjY3NjBi', 70)}`,
  SENDGRID: `S${'G'}.${fill('ngeVfQFYQlKU0ufo8x5d1A', 22)}.${fill('TwL2iGABf9DHoTf-09kqeF8tAmbihYzrnopKc-1s5cr', 43)}`,
  HUGGINGFACE: `h${'f'}_${fill('AbCdEfGhIjKlMnOp', 34)}`,
  SHOPIFY: `shp${'at'}_${fill('0a1b2c3d4e5f', 32)}`,
  DIGITALOCEAN: `do${'p'}_v1_${fill('9f8e7d6c5b4a3210', 64)}`,
  DOCKER: `dckr${'_pat'}_${fill('Ab1Cd2Ef3Gh4', 27)}`,
  VAULT: `hv${'s'}.${fill('CAESIJk2Lm3No4Pq5', 90)}`,
  POSTMAN: `PM${'AK'}-${fill('6a2b4c8d', 24)}-${fill('1f3e5d7c9b', 34)}`,
  GOOGLE_OAUTH: `GOC${'SPX'}-${fill('Ab3De6Gh9Jk2', 28)}`,
  LINEAR: `lin${'_api'}_${fill('k3j4h5g6f7', 40)}`,
  SLACK_WEBHOOK: `hooks.sl${'ack'}.com/services/${'T00000000'}/${'B00000000'}/${fill('XXXXXXXXXXXXXXXXXXXXXXXX', 24)}`,
  AGE: `AGE-SECRET${'-KEY'}-1${'QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L'.repeat(2).slice(0, 58)}`,
  TWILIO: `S${'K'}${fill('0123456789abcdef', 32)}`,
  MAILGUN: `ke${'y'}-${fill('3a6f1b2c4d5e7f90', 32)}`,
  DATABRICKS: `da${'pi'}${fill('a1b2c3d4e5f60789', 32)}`,
  ALIBABA: `LT${'AI'}${fill('5tGh2Jk8LmN4pQ7rS', 20)}`,
  TELEGRAM: `${'123456789'}:AA${fill('Fq2-Lm9_Xr4Bc7', 33)}`,
  CLI_KEY: `${'rel'}${fill('9Kd2Pq7Wm', 30)}`,
  PEM: [`-----BEGIN ${'RSA PRIV'}ATE KEY-----`, fill('MIIEowIBAAKCAQEA1b2C3d4E5f6', 64), fill('Zx9Yw8Vu7Ts6', 64), `-----END ${'RSA PRIV'}ATE KEY-----`].join('\n'),
  LETTER_PASSWORD: `${'Velvet'}7${'Harbor'}!`,
  STRIPE_RESTRICTED: `rk${'_live'}_${fill('51HxYzAbCdEf0123456789', 24)}`,
  SLACK_APP: `xa${'pp'}-1-${'A0123456789'}-${'1234567890123'}-${fill('abcdef0123456789', 64)}`,
  // The emails of the dumps (worfy-prompt-privacy ticket 02), made up and assembled like the keys.
  JANE_EMAIL: `jane.roe@${'example'}.com`,
  JOHN_EMAIL: `j.smith@${'example'}.org`,
  WEI_EMAIL: `wei.chen@${'example'}.org`,
  EMMA_EMAIL: `emma.brown@${'example'}.com`,
  LUCAS_EMAIL: `lucas.martin@${'example'}.org`,
}

/** The fixture with its {{NAME}} markers filled in, and the keys it got, in order of first use. */
function filled(name: string): { text: string; keys: string[] } {
  const keys: string[] = []
  const text = fixture(name).replace(/\{\{([A-Z_]+)\}\}/g, (_marker, key: string) => {
    const value = KEYS[key]
    if (value === undefined) throw new Error(`no key ${key} for ${name}`)
    if (!keys.includes(value)) keys.push(value)
    return value
  })
  return { text, keys }
}

const SECRETS = { level: 'secrets' } as const
const PLACEHOLDER = /‹[A-Z_]+_[0-9]+›/g

describe('Masking engine on the fixture set, level Secrets', () => {
  it('hides every key of a known format in a log with keys', () => {
    const { text, keys } = filled('keys-log.txt')
    expect(keys.length).toBeGreaterThanOrEqual(30)
    const result = maskText(text, SECRETS, new PlaceholderTable())

    for (const key of keys) {
      // The whole key is one masked value of category Secrets, not a part of it.
      const masked = result.found.filter((value) => value.category === 'secrets' && value.value.includes(key))
      expect(masked, key.slice(0, 6)).not.toHaveLength(0)
      expect(result.text.includes(key), key.slice(0, 6)).toBe(false)
    }
    // Nothing but secrets on this level: the worker IP and the hosts stay.
    expect(result.found.every((value) => value.category === 'secrets')).toBe(true)
    expect(result.text).toContain('10.0.4.17')
    expect(result.text).toContain('release v2.14.0 done in 18.4 s')
  })

  it('hides the password, the card and the IBAN of a client letter, and leaves contacts to higher levels', () => {
    const { text, keys } = filled('client-letter.txt')
    const result = maskText(text, SECRETS, new PlaceholderTable())

    expect(result.text).not.toContain(keys[0])
    expect(result.text).not.toContain('4111 1111 1111 1111')
    expect(result.text).not.toContain('GB82 WEST 1234 5698 7654 32')
    expect(result.text).toContain('‹PASSWORD_1›')
    expect(result.text).toContain('‹CARD_1›')
    expect(result.text).toContain('‹IBAN_1›')
    expect(result.text).toContain('mary.major@example.com')
    expect(result.text).toContain('+1 202 555 0143')
    expect(result.text).toContain('Mary Major')
  })

  it.each(['code.txt', 'change.diff', 'ids-log.txt'])('hides nothing in %s', (name) => {
    const text = fixture(name)
    const result = maskText(text, SECRETS, new PlaceholderTable())
    expect(result.found).toEqual([])
    expect(result.text).toBe(text)
  })
})

describe('Placeholders of one Session', () => {
  it('gives one value one placeholder, also when it comes again', () => {
    const { text } = filled('keys-log.txt')
    const result = maskText(text, SECRETS, new PlaceholderTable())
    const lines = result.text.split('\n')
    const first = lines.find((line) => line.includes('export GH_TOKEN='))
    const again = lines.find((line) => line.includes('retry: export GH_TOKEN='))
    expect(first).toContain('GH_TOKEN=‹API_KEY_1›')
    expect(again).toContain('GH_TOKEN=‹API_KEY_1›')
  })

  it('keeps the placeholder of a value across messages of the Session and numbers new values on', () => {
    const table = new PlaceholderTable()
    const first = maskText(`token ${KEYS.NPM}`, SECRETS, table)
    const second = maskText(`again ${KEYS.NPM}, and a new one ${KEYS.GITLAB}`, SECRETS, table)
    expect(first.text).toBe('token ‹API_KEY_1›')
    expect(second.text).toBe('again ‹API_KEY_1›, and a new one ‹API_KEY_2›')

    // Another Session starts its own numbers.
    expect(maskText(`token ${KEYS.GITLAB}`, SECRETS, new PlaceholderTable()).text).toBe('token ‹API_KEY_1›')
  })

  it('does not mask a placeholder a second time', () => {
    const table = new PlaceholderTable()
    const { text } = filled('keys-log.txt')
    const once = maskText(text, SECRETS, table)
    const twice = maskText(once.text, SECRETS, table)
    expect(once.text.match(PLACEHOLDER)?.length).toBeGreaterThanOrEqual(30)
    expect(twice.found).toEqual([])
    expect(twice.text).toBe(once.text)

    // Not even on the widest settings, with the placeholder's own words in the word list.
    const session = new PlaceholderTable()
    const short = maskText(`deploy with ${KEYS.NPM} and password=${KEYS.DB_PASSWORD}`, SECRETS, session).text
    expect(short).toBe('deploy with \u2039API_KEY_1\u203a and password=\u2039PASSWORD_1\u203a')
    const widest = { level: 'allPersonal', categories: { identifiers: true }, ownWords: ['API_KEY', 'PASSWORD_1', 'API'] } as const
    expect(maskText(short, widest, session)).toEqual({ text: short, found: [] })
  })

  it('takes the backtick that closes inline code for no password, and still takes a password of marks (worfy-polish ticket 361)', () => {
    for (const text of ['run `mysql -u root -p` first', 'run `mysql -p`, then `curl -u bob:`.']) expect(maskText(text, SECRETS, new PlaceholderTable()).text).toBe(text)
    for (const mark of [...'.,:;!?*)]-', '\u2013', '\u2014', '\u2019', '\u201d', '\u00bb', '**,', ').']) {
      const text = `run \`curl -u bob:\`${mark} first`
      expect(maskText(text, SECRETS, new PlaceholderTable()).text).toBe(text)
    }
    expect(maskText('run ``mysql -p``, then', SECRETS, new PlaceholderTable()).text).toBe('run ``mysql -p``, then')
    expect(maskText('curl -u bob:!#`', SECRETS, new PlaceholderTable()).text).toBe('curl -u bob:‹PASSWORD_1›')
    expect(maskText('curl -u bob:`!#', SECRETS, new PlaceholderTable()).text).toBe('curl -u bob:‹PASSWORD_1›')
  })

  it('puts the real value behind each placeholder into the table', () => {
    const table = new PlaceholderTable()
    const result = maskText(`curl -u deploy:${KEYS.CURL_PASSWORD} https://ci.example.com`, SECRETS, table)
    expect(result.text).toBe('curl -u deploy:‹PASSWORD_1› https://ci.example.com')
    expect(table.valueOf('‹PASSWORD_1›')).toBe(KEYS.CURL_PASSWORD)
    expect(table.valueOf('‹PASSWORD_2›')).toBeUndefined()
  })

  it('gives a value one placeholder whichever detector finds it', () => {
    const value = `${'Qu1et'}${'Meadow'}42Zx`
    const result = maskText(`VERCEL_TOKEN=${value}\nvercel deploy --secret ${value}`, SECRETS, new PlaceholderTable())
    expect(result.found.map((found) => found.type)).toEqual(['TOKEN', 'SECRET'])
    expect(result.text).toBe('VERCEL_TOKEN=‹TOKEN_1›\nvercel deploy --secret ‹TOKEN_1›')
  })

  it('gives two spellings of one card, IBAN or phone one placeholder', () => {
    const table = new PlaceholderTable()
    const settings = { level: 'secretsContacts' } as const
    const first = maskText('card 4111 1111 1111 1111, IBAN GB82 WEST 1234 5698 7654 32, phone +1 202 555 0143', settings, table)
    const second = maskText('card 4111111111111111 or 4111-1111-1111-1111, IBAN GB82WEST12345698765432, phone +1-202-555-0143', settings, table)
    expect(first.text).toBe('card ‹CARD_1›, IBAN ‹IBAN_1›, phone ‹PHONE_1›')
    expect(second.text).toBe('card ‹CARD_1› or ‹CARD_1›, IBAN ‹IBAN_1›, phone ‹PHONE_1›')
  })

  it('never hands out a number that already stands in the text', () => {
    const table = new PlaceholderTable()
    // ‹API_KEY_1› here is text of an earlier Session, not a value of this one.
    const result = maskText(`old ‹API_KEY_1› ‹API_KEY_2›, new ${KEYS.NPM}`, SECRETS, table)
    expect(result.text).toBe('old ‹API_KEY_1› ‹API_KEY_2›, new ‹API_KEY_3›')
    expect(table.valueOf('‹API_KEY_1›')).toBeUndefined()
    expect(table.valueOf('‹API_KEY_3›')).toBe(KEYS.NPM)
  })

  it('never hands out a number that stood in an earlier message of the Session', () => {
    const table = new PlaceholderTable()
    expect(maskText('this fixture holds ‹API_KEY_1› from an older Session', SECRETS, table).found).toEqual([])
    // Detect only remembers the foreign placeholder too: that text went to the model as it is.
    maskText('and this one ‹API_KEY_2›', { level: 'secrets', mode: 'detect' }, table)
    expect(maskText(`a new key ${KEYS.NPM}`, SECRETS, table).text).toBe('a new key ‹API_KEY_3›')
    expect(table.valueOf('‹API_KEY_1›')).toBeUndefined()
  })
})

describe('Long quoted secrets', () => {
  // An AWS session token is some 800 characters long; it is assembled here.
  const TOKEN = `IQoJ${fill('b3JpZ2luX2VjE7j9Kx2', 795)}`

  it.each([
    ['JSON', `{"SessionToken": "${TOKEN}", "Expiration": "2026-12-04"}`, '{"SessionToken": "‹TOKEN_1›", "Expiration": "2026-12-04"}'],
    ['an environment line', `AWS_SESSION_TOKEN="${TOKEN}"`, 'AWS_SESSION_TOKEN="‹TOKEN_1›"'],
    ['single quotes in code', `const sessionToken = '${TOKEN}'`, "const sessionToken = '‹TOKEN_1›'"],
    ['a flag', `mytool --token "${TOKEN}" --verbose`, 'mytool --token "‹TOKEN_1›" --verbose'],
    ['a password flag', `mytool --password '${TOKEN}'`, "mytool --password '‹PASSWORD_1›'"],
  ])('masks an 800-character quoted token in %s whole', (_name, text, masked) => {
    expect(maskText(text, SECRETS, new PlaceholderTable()).text).toBe(masked)
  })
})

describe('Known key formats with no hint around them', () => {
  // One case per format of src/shared/masking/detectors.ts: the key alone in a line, so only its own pattern can find it.
  it.each([
    ['GITHUB_CLASSIC', 'API_KEY'],
    ['GITHUB_FINE', 'API_KEY'],
    ['ANTHROPIC', 'API_KEY'],
    ['OPENAI', 'API_KEY'],
    ['AWS_ID', 'API_KEY'],
    ['STRIPE', 'API_KEY'],
    ['STRIPE_RESTRICTED', 'API_KEY'],
    ['GOOGLE', 'API_KEY'],
    ['SLACK', 'API_KEY'],
    ['SLACK_APP', 'API_KEY'],
    ['GITLAB', 'API_KEY'],
    ['NPM', 'API_KEY'],
    ['PYPI', 'API_KEY'],
    ['SENDGRID', 'API_KEY'],
    ['HUGGINGFACE', 'API_KEY'],
    ['SHOPIFY', 'API_KEY'],
    ['DIGITALOCEAN', 'API_KEY'],
    ['DOCKER', 'API_KEY'],
    ['VAULT', 'API_KEY'],
    ['POSTMAN', 'API_KEY'],
    ['GOOGLE_OAUTH', 'API_KEY'],
    ['LINEAR', 'API_KEY'],
    ['AGE', 'API_KEY'],
    ['TWILIO', 'API_KEY'],
    ['MAILGUN', 'API_KEY'],
    ['DATABRICKS', 'API_KEY'],
    ['ALIBABA', 'API_KEY'],
    ['TELEGRAM', 'API_KEY'],
    ['JWT', 'TOKEN'],
    ['SLACK_WEBHOOK', 'SECRET'],
    ['PEM', 'PRIVATE_KEY'],
  ])('masks a %s key whole as %s', (name, type) => {
    const key = KEYS[name] ?? ''
    const result = maskText(`seen\n${key}\nhere`, SECRETS, new PlaceholderTable())
    expect(result.found.map((found) => [found.type, found.value === key])).toEqual([[type, true]])
    expect(result.text).toBe(`seen\n‹${type}_1›\nhere`)
  })
})

/** `text` with each `[from, to]` replaced everywhere, in order. */
const replaced = (text: string, pairs: Array<[string, string]>): string => pairs.reduce((all, [from, to]) => all.split(from).join(to), text)

describe('Dumps: a column is masked by its name (ticket 02)', () => {
  const PEOPLE = { level: 'allPersonal' } as const
  const email = (name: string): string => KEYS[name] ?? ''

  it('masks the names, emails, phones and cards of a psql dump and keeps ids, cities, dates, totals and NULLs', () => {
    const raw = fixture('customers-psql.txt')
    const { text } = filled('customers-psql.txt')
    const result = maskText(text, PEOPLE, new PlaceholderTable())
    expect(result.text).toBe(
      replaced(raw, [
        ['Jane Roe', '‹NAME_1›'],
        ['{{JANE_EMAIL}}', '‹EMAIL_1›'],
        ['+1 202 555 0143', '‹PHONE_1›'],
        ['4111 1111 1111 1111', '‹CARD_1›'],
        ['John Smith', '‹NAME_2›'],
        ['{{JOHN_EMAIL}}', '‹EMAIL_2›'],
        ['+44 20 7946 0958', '‹PHONE_2›'],
        ['5555 5555 5555 4444', '‹CARD_2›'],
        ['Wei Chen', '‹NAME_3›'],
        ['{{WEI_EMAIL}}', '‹EMAIL_3›'],
      ]),
    )
    expect(new Set(result.found.map((value) => value.category))).toEqual(new Set(['people', 'contacts', 'finance']))
  })

  it('masks the customers, emails and IBANs of a CSV report and keeps order ids, amounts, dates, notes and NULLs', () => {
    const raw = fixture('orders-report.csv')
    const { text } = filled('orders-report.csv')
    const result = maskText(text, PEOPLE, new PlaceholderTable())
    expect(result.text).toBe(
      replaced(raw, [
        ['Emma Brown', '‹NAME_1›'],
        ['{{EMMA_EMAIL}}', '‹EMAIL_1›'],
        ['GB82 WEST 1234 5698 7654 32', '‹IBAN_1›'],
        ['Martin, Lucas', '‹NAME_2›'],
        ['{{LUCAS_EMAIL}}', '‹EMAIL_2›'],
        ['Olga Petrova', '‹NAME_3›'],
        ['DE89 3704 0044 0532 0130 00', '‹IBAN_2›'],
      ]),
    )
  })

  it('masks a TSV dump', () => {
    const rows = [
      ['id', 'name', 'email', 'phone', 'iban', 'amount', 'order_date'],
      ['7', 'Maria Garcia', email('JANE_EMAIL'), '+1 202 555 0171', 'DE89 3704 0044 0532 0130 00', '310.00', '2026-04-11'],
      ['8', 'Kenji Sato', 'NULL', 'NULL', '\\N', '2400.00', '2026-11-20'],
    ]
    const tsv = rows.map((row) => row.join('\t')).join('\n')
    expect(maskText(tsv, PEOPLE, new PlaceholderTable()).text).toBe(
      [
        'id\tname\temail\tphone\tiban\tamount\torder_date',
        '7\t‹NAME_1›\t‹EMAIL_1›\t‹PHONE_1›\t‹IBAN_1›\t310.00\t2026-04-11',
        '8\t‹NAME_2›\tNULL\tNULL\t\\N\t2400.00\t2026-11-20',
      ].join('\n'),
    )
  })

  it('masks a mysql table', () => {
    const table = [
      'mysql> SELECT id, client, email, phone, card_number, amount, order_date FROM orders;',
      '+----+--------------+-------------------------+------------------+---------------------+---------+------------+',
      '| id | client       | email                   | phone            | card_number         | amount  | order_date |',
      '+----+--------------+-------------------------+------------------+---------------------+---------+------------+',
      `|  1 | Olga Petrova | ${email('EMMA_EMAIL')}  | +44 20 7946 0321 | 4012 8888 8888 1881 |   75.00 | 2026-10-12 |`,
      '|  2 | Kenji Sato   | NULL                    | NULL             | NULL                | 2400.00 | 2026-11-20 |',
      '+----+--------------+-------------------------+------------------+---------------------+---------+------------+',
      '2 rows in set (0.00 sec)',
    ]
    const masked = maskText(table.join('\n'), PEOPLE, new PlaceholderTable()).text.split('\n')
    expect(masked.slice(0, 4)).toEqual(table.slice(0, 4))
    expect(masked[4]).toBe('|  1 | ‹NAME_1› | ‹EMAIL_1›  | ‹PHONE_1› | ‹CARD_1› |   75.00 | 2026-10-12 |')
    expect(masked[5]).toBe('|  2 | ‹NAME_2›   | NULL                    | NULL             | NULL                | 2400.00 | 2026-11-20 |')
    expect(masked.slice(6)).toEqual(table.slice(6))
  })

  it('masks an SQL INSERT, quotes doubled inside a value too', () => {
    const sql = [
      'INSERT INTO public.customers (id, fio, email, phone, iban, amount, created_at) VALUES',
      `  (1, 'O''Brien Sean', '${email('JOHN_EMAIL')}', '+44 20 7946 0321', 'GB82 WEST 1234 5698 7654 32', 75.00, '2026-10-12'),`,
      "  (2, 'Sato Kenji', NULL, NULL, NULL, 2400.00, '2026-11-20'),",
      `  (3, 'O''Brien Sean', '${email('JOHN_EMAIL')}', NULL, NULL, 12.50, now());`,
    ].join('\n')
    expect(maskText(sql, PEOPLE, new PlaceholderTable()).text).toBe(
      [
        'INSERT INTO public.customers (id, fio, email, phone, iban, amount, created_at) VALUES',
        "  (1, '‹NAME_1›', '‹EMAIL_1›', '‹PHONE_1›', '‹IBAN_1›', 75.00, '2026-10-12'),",
        "  (2, '‹NAME_2›', NULL, NULL, NULL, 2400.00, '2026-11-20'),",
        "  (3, '‹NAME_1›', '‹EMAIL_1›', NULL, NULL, 12.50, now());",
      ].join('\n'),
    )
  })

  it('masks a JSON array of objects, an escaped quote inside a value and a phone stored as a number too', () => {
    const json = [
      '[',
      `  {"id": 1, "customer": "Emma Brown", "email": "${email('EMMA_EMAIL')}", "phone": "+1 202 555 0199", "card": "5555 5555 5555 4444", "amount": 99.9, "order_date": "2026-10-20", "note": null},`,
      '  {"id": 2, "customer": "Daniel \\"Dan\\" Wright", "email": null, "phone": 12025550110, "card": null, "amount": 640, "order_date": "2026-10-27", "note": "call back"}',
      ']',
    ].join('\n')
    expect(maskText(json, PEOPLE, new PlaceholderTable()).text).toBe(
      [
        '[',
        '  {"id": 1, "customer": "‹NAME_1›", "email": "‹EMAIL_1›", "phone": "‹PHONE_1›", "card": "‹CARD_1›", "amount": 99.9, "order_date": "2026-10-20", "note": null},',
        '  {"id": 2, "customer": "‹NAME_2›", "email": null, "phone": ‹PHONE_2›, "card": null, "amount": 640, "order_date": "2026-10-27", "note": "call back"}',
        ']',
      ].join('\n'),
    )
  })

  it('reads column names in Russian, in camel case and with a table prefix', () => {
    const csv = `id;c.фио;почта;телефон;сумма\n1;Петрова Ольга;${email('WEI_EMAIL')};+7 912 555 01 43;75,00`
    expect(maskText(csv, PEOPLE, new PlaceholderTable()).text).toBe('id;c.фио;почта;телефон;сумма\n1;‹NAME_1›;‹EMAIL_1›;‹PHONE_1›;75,00')
    const sql = "INSERT INTO crm.clients (clientId, fullName, `e-mail`) VALUES (17, 'Wei Chen', 'wei');"
    expect(maskText(sql, PEOPLE, new PlaceholderTable()).text).toBe("INSERT INTO crm.clients (clientId, fullName, `e-mail`) VALUES (17, '‹NAME_1›', '‹EMAIL_1›');")
  })

  it('masks a column value whole where a free-text detector would take a part of it', () => {
    // The assignment detector of ticket 01 ends a JSON value at an escaped quote; the column of a dump reads it whole.
    const json = `[{"id": 3, "password": "${'Qu1et'}\\"${'Meadow'}42"}]`
    expect(maskText(json, SECRETS, new PlaceholderTable()).text).toBe('[{"id": 3, "password": "‹PASSWORD_1›"}]')
  })

  it('gives one value in two rows of a dump one placeholder', () => {
    const table = new PlaceholderTable()
    const result = maskText(filled('customers-psql.txt').text, PEOPLE, table)
    const rows = result.text.split('\n').filter((line) => /^ {2}[14] \|/.test(line))
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row).toContain('| ‹NAME_1›    | ‹EMAIL_1›  | ‹PHONE_1›  | ‹CARD_1› | Boston |')
    expect(table.valueOf('‹NAME_1›')).toBe('Jane Roe')
    expect(table.valueOf('‹EMAIL_1›')).toBe(KEYS.JANE_EMAIL)

    // The same customer in a later CSV report of the Session keeps the placeholder.
    const later = maskText(`id,full_name,email\n9,jane roe,${email('JANE_EMAIL')}`, PEOPLE, table)
    expect(later.text).toBe('id,full_name,email\n9,‹NAME_1›,‹EMAIL_1›')
  })

  it('masks only the columns of the enabled categories', () => {
    const { text } = filled('customers-psql.txt')
    const result = maskText(text, SECRETS, new PlaceholderTable())
    expect(result.found.map((value) => value.placeholder)).toEqual(['‹CARD_1›', '‹CARD_2›', '‹CARD_1›'])
    expect(result.text).toContain('Jane Roe')
    expect(result.text).toContain(KEYS.JANE_EMAIL)
  })

  it('masks a quoted value with no closing quote to the end of its line', () => {
    const csv = `id,name,note\n1,"Brown, Emma\n2,Lee,ok`
    // The table goes on after the row: the next row is masked too.
    expect(maskText(csv, PEOPLE, new PlaceholderTable()).text).toBe('id,name,note\n1,"‹NAME_1›\n2,‹NAME_2›,ok')
    const sql = "INSERT INTO t (id, name) VALUES (1, 'Brown, Emma\n"
    expect(maskText(sql, PEOPLE, new PlaceholderTable()).text).toBe("INSERT INTO t (id, name) VALUES (1, '‹NAME_1›\n")
    const json = '[{"id": 1, "name": "Brown, Emma\n}]'
    expect(maskText(json, PEOPLE, new PlaceholderTable()).text).toBe('[{"id": 1, "name": "‹NAME_1›\n}]')
  })

  it('does not mask a masked dump a second time', () => {
    const table = new PlaceholderTable()
    const once = maskText(filled('orders-report.csv').text, PEOPLE, table)
    expect(maskText(once.text, PEOPLE, table)).toEqual({ text: once.text, found: [] })
  })

  it.each(['code.txt', 'change.diff', 'ids-log.txt', 'keys-log.txt', 'client-letter.txt'])('finds no dump in %s', (name) => {
    expect(findDumpValues(filled(name).text)).toEqual([])
  })

  it.each(['code.txt', 'change.diff'])('leaves %s as it is on level All personal', (name) => {
    const text = fixture(name)
    expect(maskText(text, PEOPLE, new PlaceholderTable())).toEqual({ text, found: [] })
  })
})

describe('Dumps as they come: code, odd headers, odd rows, diffs, nesting, line ends, record forms (ticket 02, round 2)', () => {
  const PEOPLE = { level: 'allPersonal' } as const
  const mask = (text: string): string => maskText(text, PEOPLE, new PlaceholderTable()).text

  it.each([
    ['$1 parameters', 'db.query("INSERT INTO users (id, name, email) VALUES ($1, $2, $3)")'],
    ['? parameters', 'conn.execute("INSERT INTO users (name, email) VALUES (?, ?)")'],
    ['%s parameters', 'cursor.execute("INSERT INTO users (name, email) VALUES (%s, %s)")'],
    ['%(name)s parameters', 'cursor.execute("INSERT INTO users (name, email) VALUES (%(name)s, %(email)s)")'],
    [':name parameters', 'session.execute("INSERT INTO users (name, email) VALUES (:name, :email)")'],
    ['quoted parameters', "db.exec(\"INSERT INTO users (name, email) VALUES ('?', '%s')\")"],
    ['string concatenation', `db.exec("INSERT INTO users (id, name) VALUES (1, '" + userName + "')")`],
    ['a template literal', "db.exec(`INSERT INTO users (name, email) VALUES ('${name}', '${email}')`)"],
    ['an f-string', `sql = f"INSERT INTO users (name, email) VALUES ('{name}', '{email}')"`],
    ['a column and a call', 'INSERT INTO users (name, email) SELECT 1; INSERT INTO t (name, email) VALUES (other.name, lower(x));'],
  ])('leaves an INSERT with %s as it is', (_name, code) => {
    expect(maskText(code, PEOPLE, new PlaceholderTable())).toEqual({ text: code, found: [] })
  })

  it('does not take a line with one column name, or one a shorter line follows, for a CSV header', () => {
    const oneName = 'Totals (EUR), customer\n12.50, Ann Lee'
    expect(mask(oneName)).toBe(oneName)
    const prose = 'name,email,phone\nfor each, then call'
    expect(mask(prose)).toBe(prose)
  })

  it('reads a header with a byte order mark, labels that are no column names and an empty cell', () => {
    expect(mask('﻿id,name,city\n1,Ann Lee,Oslo')).toBe('﻿id,name,city\n1,‹NAME_1›,Oslo')
    expect(mask('#,Date/Time,Amount (EUR),customer,,email\n1,2026-10-01 10:00,12.50,Ann Lee,x,ann@example.com')).toBe(
      '#,Date/Time,Amount (EUR),customer,,email\n1,2026-10-01 10:00,12.50,‹NAME_1›,x,‹EMAIL_1›',
    )
    expect(mask(' name    | count(*) | ?column?\n---------+----------+----------\n Ann Lee |        3 | x')).toBe(
      ' name    | count(*) | ?column?\n---------+----------+----------\n ‹NAME_1› |        3 | x',
    )
  })

  it('masks every row of a table, one with an extra cell or one cell short too', () => {
    expect(mask('id,name\n1,Ann Lee\n2,Bo Ek,extra\n3,Cy Do\n4\n\n5,Di Fa')).toBe('id,name\n1,‹NAME_1›\n2,‹NAME_2›,extra\n3,‹NAME_3›\n4\n\n5,Di Fa')
    expect(mask('id\tname\n1\tAnn\tLee\n2\tBo')).toBe('id\tname\n1\t‹NAME_1›\tLee\n2\t‹NAME_2›')
    expect(mask(' id | name\n----+------\n  1 | Ann | x\n  2 | Bo\n(2 rows)')).toBe(' id | name\n----+------\n  1 | ‹NAME_1› | x\n  2 | ‹NAME_2›\n(2 rows)')
  })

  it('reads a CSV inside a diff hunk, keeps its markers and gives one value one placeholder', () => {
    const diff = [
      'diff --git a/customers.csv b/customers.csv',
      '--- a/customers.csv',
      '+++ b/customers.csv',
      '@@ -1,3 +1,3 @@',
      ' name,email',
      `-Jane Roe,${KEYS.JANE_EMAIL}`,
      `+Jane Roe,${KEYS.JOHN_EMAIL}`,
      ' Wei Chen,',
    ].join('\n')
    expect(mask(diff)).toBe(
      [...diff.split('\n').slice(0, 5), '-‹NAME_1›,‹EMAIL_1›', '+‹NAME_1›,‹EMAIL_2›', ' ‹NAME_2›,'].join('\n'),
    )
  })

  it('gives a value nested under a typed JSON key the key type', () => {
    expect(mask('[{"id": 1, "name": {"first": "Jane", "last": "Roe"}}]')).toBe('[{"id": 1, "name": {"first": "‹NAME_1›", "last": "‹NAME_2›"}}]')
    expect(mask('[{"id": 2, "name": ["Ann Lee", "Bo Ek"]}]')).toBe('[{"id": 2, "name": ["‹NAME_1›", "‹NAME_2›"]}]')
    expect(mask('[{"customer": {"id": "c_17", "name": "Ann Lee", "created_at": "2026-10-01", "kind": "vip"}, "client": 1042}]')).toBe(
      '[{"customer": {"id": "c_17", "name": "‹NAME_1›", "created_at": "2026-10-01", "kind": "vip"}, "client": 1042}]',
    )
    expect(mask('[{"address": {"street": "742 Evergreen Street", "city": "Springfield", "zip": "49007"}}]')).toBe(
      '[{"address": {"street": "‹ADDRESS_1›", "city": "‹ADDRESS_2›", "zip": "‹ADDRESS_3›"}}]',
    )
  })

  it('reads a CSV report and a psql dump with CRLF line ends', () => {
    for (const name of ['orders-report.csv', 'customers-psql.txt']) {
      const lf = maskText(filled(name).text, PEOPLE, new PlaceholderTable()).text
      const crlf = maskText(filled(name).text.replaceAll('\n', '\r\n'), PEOPLE, new PlaceholderTable()).text
      expect(crlf, name).toBe(lf.replaceAll('\n', '\r\n'))
      expect(crlf, name).toContain('‹NAME_3›')
    }
  })

  it('reads a CSV report and a psql dump whose CRLF line ends were converted once more (\\r\\r\\n)', () => {
    // A Windows checkout gives the fixtures CRLF (core.autocrlf), and the CRLF test above then makes them \r\r\n.
    for (const name of ['orders-report.csv', 'customers-psql.txt']) {
      const text = filled(name).text.replaceAll('\r\n', '\n')
      const lf = maskText(text, PEOPLE, new PlaceholderTable()).text
      const twice = maskText(text.replaceAll('\n', '\r\r\n'), PEOPLE, new PlaceholderTable()).text
      expect(twice, name).toBe(lf.replaceAll('\n', '\r\r\n'))
      expect(twice, name).toContain('‹NAME_3›')
    }
  })

  it('masks a CSV value with doubled quotes inside whole', () => {
    expect(mask('id,name,note\n1,"Lee ""Al"" Ann",ok')).toBe('id,name,note\n1,"‹NAME_1›",ok')
  })

  it.each([
    ['display_name', 'NAME'],
    ['billing_name', 'NAME'],
    ['recipient_name', 'NAME'],
    ['ownerName', 'NAME'],
    ['customer_full_name', 'NAME'],
    ['user_name', 'NAME'],
    ['phone_no', 'PHONE'],
    ['mobile_number', 'PHONE'],
    ['home_phone', 'PHONE'],
    ['phone_2', 'PHONE'],
    ['file_name', null],
    ['table_name', null],
    ['host_name', null],
    ['productName', null],
    ['company_name', null],
    ['is_mobile', null],
    ['phone_type', null],
    ['customer_id', null],
  ])('reads the column %s as %s', (name, type) => {
    expect(columnType(name)).toBe(type)
  })

  it('masks the records of psql \\x and mysql \\G', () => {
    const psql = ['-[ RECORD 1 ]-+---------------', 'id            | 1', 'full_name     | Jane Roe', 'phone         | ', '-[ RECORD 2 ]-+---------------', 'id            | 2', 'full_name     | Jane Roe', '', 'done'].join('\n')
    expect(mask(psql)).toBe(psql.replaceAll('| Jane Roe', '| ‹NAME_1›'))
    const mysql = ['*************************** 1. row ***************************', '       id: 7', 'full_name: Bo Ek', '    email: NULL', '1 row in set (0.00 sec)'].join('\n')
    expect(mask(mysql)).toBe(mysql.replace('Bo Ek', '‹NAME_1›'))
  })

  it('masks a psql table in linestyle unicode', () => {
    const bar = String.fromCharCode(0x2502)
    const line = String.fromCharCode(0x2500)
    const cross = String.fromCharCode(0x253c)
    const table = [` id ${bar} full_name`, `${line.repeat(4)}${cross}${line.repeat(10)}`, `  1 ${bar} Jane Roe`, '(1 row)'].join('\n')
    expect(mask(table)).toBe(table.replace('Jane Roe', '‹NAME_1›'))
  })
})

describe('Dumps: when unsure the table ends, text and code pass unchanged (ticket 02, round 3)', () => {
  const PEOPLE = { level: 'allPersonal' } as const
  const mask = (text: string): string => maskText(text, PEOPLE, new PlaceholderTable()).text

  it.each([
    ['a title-case word of code in the first cell', 'Case ID,Customer Name,Status\n1042,Jane Roe,open', 'Case ID,Customer Name,Status\n1042,‹NAME_1›,open'],
    ['From and To as labels', 'Date,From,To,customer\n2026-01-01,LHR,JFK,Jane Roe', 'Date,From,To,customer\n2026-01-01,LHR,JFK,‹NAME_1›'],
    ['a word of code in a later cell', 'name,In Stock\nJane Roe,yes', 'name,In Stock\n‹NAME_1›,yes'],
    ['Export in the first cell', 'Export Date,Full Name\n2026-01-01,Jane Roe', 'Export Date,Full Name\n2026-01-01,‹NAME_1›'],
    ['an empty last cell in every row', 'id,name,\n1,Jane Roe,', 'id,name,\n1,‹NAME_1›,'],
    ['an indented block', '  id,name\n  1,Jane Roe', '  id,name\n  1,‹NAME_1›'],
    ['a keyword in capitals in a later cell', 'id,customer,ON HOLD\n1,Jane Roe,yes', 'id,customer,ON HOLD\n1,‹NAME_1›,yes'],
    ['a lower-case keyword in a later cell', 'id,name,with tax\n1,Jane Roe,12', 'id,name,with tax\n1,‹NAME_1›,12'],
    ['person roles', 'id,author_name,driver_name,primary_contact_name\n1,Jane Roe,Bob Lee,Ann Kay', 'id,author_name,driver_name,primary_contact_name\n1,‹NAME_1›,‹NAME_2›,‹NAME_3›'],
  ])('masks a CSV with %s', (_name, text, masked) => {
    expect(mask(text)).toBe(masked)
  })

  it.each([
    ['an argument list with names on each line', 'send(\n  name, email,\n  phone, address,\n)'],
    ['an indented header over a line that is not indented', '  name,email\nJane Roe,x'],
    ['a header with an empty last cell over a row without one', 'name,email,\nJane Roe,x,y'],
    ['a lower-case keyword', 'select name, email\nJane Roe, x'],
    ['a keyword in capitals', 'SELECT name, email\nJane Roe, x'],
  ])('leaves %s as it is', (_name, text) => {
    expect(mask(text)).toBe(text)
  })


  it('leaves JSON values under a typed key as they are unless they are a part of the name or the address', () => {
    const login = '[{"event":"login","client":{"platform":"ios","app_version":"1.2.3","locale":"en-US"}}]'
    expect(mask(login)).toBe(login)
    const tier = '[{"customer":{"tier":"gold","country":"US"}}]'
    expect(mask(tier)).toBe(tier)
    const orders = '[{"customer":{"orders":[{"sku":"A-1"}]}}]'
    expect(mask(orders)).toBe(orders)
    expect(mask('[{"host":{"name":"web-1","os":"linux","arch":"arm64"}}]')).toBe('[{"host":{"name":"‹HOST_1›","os":"linux","arch":"arm64"}}]')
    expect(mask('[{"name": {"first": {"x": "Jane"}}}]')).toBe('[{"name": {"first": {"x": "Jane"}}}]')
    expect(mask('[{"name": [{"x": "Jane"}]}]')).toBe('[{"name": [{"x": "Jane"}]}]')
    expect(mask('[{"name": [["Jane"]]}]')).toBe('[{"name": [["Jane"]]}]')
    expect(mask('[{"address": {"state": {"code": "CA", "region": "West"}}}]')).toBe('[{"address": {"state": {"code": "CA", "region": "West"}}}]')
  })

  it('ends a table at a line of SQL or a sentence, and at a row that does not look like the rows around it', () => {
    const sql = 'GROUP BY customer, email\nORDER BY customer, email;'
    expect(mask(sql)).toBe(sql)
    expect(mask(`customer,email\nJane Roe,x\n${sql}`)).toBe(`customer,email\n‹NAME_1›,‹EMAIL_1›\n${sql}`)
    expect(mask('id,name,note\n1,Jane Roe,x\nWhy, in this table, are there duplicates?')).toBe(
      'id,name,note\n1,‹NAME_1›,x\nWhy, in this table, are there duplicates?',
    )
    const prose = 'Name, email and phone are personal data here.\nHowever, ids and totals are fine.'
    expect(mask(prose)).toBe(prose)
    expect(mask('Name, email and phone are personal data here.\nJane Roe, the owner')).toBe('Name, email and phone are personal data here.\nJane Roe, the owner')
    expect(mask('id,name,note\n1,Jane Roe,x\nso, see Bob Lee')).toBe('id,name,note\n1,‹NAME_1›,x\nso, see Bob Lee')
    expect(mask('name,note,id\nJane,x,1\nthanks, Bob')).toBe('name,note,id\n‹NAME_1›,x,1\nthanks, Bob')
    expect(mask('id,name\n1,Jane Roe\n2,Bob Lee, Jr.')).toBe('id,name\n1,‹NAME_1›\n2,‹NAME_2›, Jr.')
    expect(mask('id,name\n1,Jane Roe\nfoo(a, b);')).toBe('id,name\n1,‹NAME_1›\nfoo(a, b);')
    expect(mask('id;name\n1;Jane Roe;\n2;Bob Lee;')).toBe('id;name\n1;‹NAME_1›;\n2;‹NAME_2›;')
  })

  it('keeps rows that all have one more cell than the header when they look alike', () => {
    expect(mask('id,name,city\n9,Jane Roe,Oslo, Norway\n10,Bob Lee,Bergen, Norway')).toBe(
      'id,name,city\n9,‹NAME_1›,Oslo, Norway\n10,‹NAME_2›,Bergen, Norway',
    )
  })

  it('keeps a data row whose last note ends with a dot or a question mark (round 3)', () => {
    const crm = 'id,name,phone,note\n1,Jane Roe,+1 202 555 0110,ok\n2,Bob Lee,+1 202 555 0111,paid in full.\n3,Ann Kay,+1 202 555 0112,ok\n4,Cy Do,+1 202 555 0113,ok'
    expect(mask(crm)).toBe(
      'id,name,phone,note\n1,‹NAME_1›,‹PHONE_1›,ok\n2,‹NAME_2›,‹PHONE_2›,paid in full.\n3,‹NAME_3›,‹PHONE_3›,ok\n4,‹NAME_4›,‹PHONE_4›,ok',
    )
    expect(mask('id\tname\tnote\n1\tJane Roe\tleft a voicemail.\n2\tBob Lee\tcall back?\n3\tAnn Kay\tok')).toBe(
      'id\tname\tnote\n1\t‹NAME_1›\tleft a voicemail.\n2\t‹NAME_2›\tcall back?\n3\t‹NAME_3›\tok',
    )
    expect(mask('id,name\n1,Jane Roe\n2, see notes, then call.')).toBe('id,name\n1,‹NAME_1›\n2, see notes, then call.')
  })

  it('leaves bare From and To columns as they are (round 3)', () => {
    for (const text of [
      'id,from,to,changed_at\n1,pending,paid,2026-01-01T10:00:00Z',
      'from,to,rate\nUSD,EUR,0.92',
      'flight,from,to\nBA117,LHR,JFK',
      'id,customer\n1,2026-01-01',
    ]) {
      expect(mask(text)).toBe(text)
    }
  })

  it('leaves psql and Markdown columns that name a thing as they are', () => {
    const psql = ' table_name | constraint_name | trigger_name   | sequence_name\n------------+-----------------+----------------+---------------\n users      | users_pkey      | users_audit    | users_id_seq'
    expect(mask(psql)).toBe(psql)
    const markdown = '| Option name | Tool name | Description |\n|---|---|---|\n| --verbose | ripgrep | Print more |'
    expect(mask(markdown)).toBe(markdown)
  })

  it.each([
    ['constraint_name', null],
    ['trigger_name', null],
    ['sequence_name', null],
    ['Option name', null],
    ['Tool name', null],
    ['shipping_name', 'NAME'],
    ['contact_full_name', 'NAME'],
    ['From', null],
    ['to', null],
    ['author_name', 'NAME'],
    ['driver_name', 'NAME'],
    ['agent_name', 'NAME'],
    ['manager_name', 'NAME'],
    ['assignee_name', 'NAME'],
    ['primary_contact_name', 'NAME'],
    ['recipient', 'NAME'],
  ])('reads the column %s as %s', (name, type) => {
    expect(columnType(name)).toBe(type)
  })
})

describe('Masking time on long lines', () => {
  // A line of 200 000 characters takes milliseconds when every pattern is linear; a pattern that tries every start
  // position and runs to the line's end takes tens of seconds. The bound is generous on purpose.
  // Time here is the CPU time of this thread, not the clock on the wall: on a loaded machine a thread waits for a
  // processor several times longer than it computes, and that wait says nothing about the patterns.
  /** The CPU time `run` takes on this thread, in milliseconds. */
  const cpuTime = (run: () => void): number => {
    const before = process.threadCpuUsage()
    run()
    const spent = process.threadCpuUsage(before)
    return (spent.user + spent.system) / 1000
  }
  // Each shape repeats what a pattern starts on and runs over before the literal it waits for.
  const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const line = (unit: string): string => unit.repeat(Math.ceil(200_000 / unit.length))
  const LINES: Array<[string, string]> = [
    ['letters', line('a')],
    ['base64-like text', Array.from({ length: 200_000 }, (_, i) => BASE64[(i * 7919 + (i >> 5)) % 64]).join('')],
    ['assignments', line('a=')],
    ['colons', line('a:')],
    ['dots and digits', line('1.')],
    ['host labels', line('a.')],
    ['email-like text', line('a@')],
    ['URL schemes', line('a://')],
    ['curl commands', line('curl ')],
    ['curl user options', line('curl -u a ')],
    ['mysql commands', line('mysql ')],
    ['mysql options', line('mysql -x ')],
    ['curl passwords in open quotes', line('curl -u "')],
    ['curl user options with no password', line('curl -u a: -u ')],
    ['commands in JSON', line('{"command":"curl -u \\"a:b\\" x"},')],
    ['open mysql passwords', line("mysql -p'")],
    ['assignments with an escaped quote', line('TOKEN="\\"')],
    ['schemes with no key', line('Authorization: ApiKey ')],
    ['quoted assignments', line('TOKEN="')],
    ['an unclosed quoted value', `TOKEN="${line('a')}`],
    ['token flags', line('--token "')],
    ['an unclosed flag value', `--token '${line('a')}`],
    ['spaces after a name', `a${line(' ')}`],
    ['scheme words', line(`Bear${'er'} `)],
    ['authorization headers', line('authorization: ')],
    ['key headers', line('-----BEGIN ')],
    ['placeholder-like text', line('\u2039A_')],
    ['street numbers', line('1 Aa ')],
    ['dashes', line('-')],
    // Thousands of finds in one text: the overlap check of findValues must not compare each with all others.
    ['many emails', line('ab@example.com ')],
    ['many secrets', line('TOKEN=Qu1etMeadow42 ')],
    // The other shapes of the sweep: a run of a pattern that ends in a literal, a lookahead or the text's end.
    ['JWT-like words', line('eyJabcdefgh.')],
    ['key blocks with no end', line(`-----BEGIN RSA ${'PRIV'}ATE KEY-----a\n`)],
    ['Basic headers', line('Basic aGVsbG86d29ybGQ===')],
    ['halves of an own word', line('Northwind ')],
    ['card-like digit groups', line('4111 ')],
    ['phone-like digit groups', line('555 ')],
    ['IBAN-like groups', line('GB82 WEST ')],
    ['one phone of any length', `+${line('33 6 ')}`],
    ['phones with a country code', line('+33 6 12 34 56 78 ')],
    ['passwords of URLs with an @', line('a://b:c@d@')],
    ['one password of a URL with many @', `a://b:${line('c@')}`],
    ['one open password of a URL', `a://b:${line('c')}`],
    ['one open password of a URL with slashes and quotes', `a://b:${line("c/d'e")}`],
    ['one password of a URL made of references', `a://b:${line('$a@%s@')}x@h`],
    ['document numbers', line('passport ABCDEFGHI')],
    // The dump shapes of ticket 02: every reader goes through the text once, a broken table or statement included.
    ['CSV rows of one table', `name,email\n${line('Emma Brown,emma@example.com\n')}`],
    ['CSV headers with no rows', line('name,email\n\n')],
    ['CSV quotes', line('"a,')],
    ['unclosed CSV values', line('name,note\n1,"a\n')],
    ['CSV rows of another width', `id,name\n${line('1,Ann,x\n')}`],
    ['a long first CSV cell', `id,name\n${line('a')},x,y\n1,Ann`],
    ['lower-case words with commas', line('ab cd,')],
    ['indented CSV headers', line('  name,email,\n  a,b,\n')],
    ['SQL lines after a CSV header', `name,email\n${line('ORDER BY name, email\n')}`],
    ['TSV cells', line('name\t')],
    ['psql rows', ` id | name\n----+------\n${line('  1 | Jane Roe\n')}`],
    ['bars', line('|')],
    ['psql rules', line('a | b\n----+----\n')],
    ['mysql borders', line('|--\n')],
    ['INSERT statements', line('INSERT INTO t (a) VALUES (')],
    ['INSERT column lists', line('INSERT INTO t (a,')],
    ['SQL strings', line("INSERT INTO t (name) VALUES ('")],
    ['one setting of dots behind a word secrets are called by', `X_KEY=test;a=${line('.')})x`],
    ['separators behind a word secrets are called by', `X_KEY=test${line(';')}"x`],
    ['escaped SQL quotes on many lines', line("INSERT INTO t (name) VALUES (\\'\n")],
    ['SQL tuples', `INSERT INTO t (name) VALUES ${line("('Emma Brown'), ")}`],
    ['nested SQL parentheses', `INSERT INTO t (name) VALUES (${line('(')}`],
    ['JSON array starts', line('[{')],
    ['JSON keys', line('[{"name":"')],
    ['JSON nesting', `[{"a":${line('[')}`],
    ['escaped JSON quotes', `[{"name":"${line('\\"')}`],
    ['JSON objects of one array', `[${line('{"name": "Emma Brown", "id": 1}, ')}`],
  ]
  const SETTINGS: MaskingSettings[] = [
    ...LEVELS.map((level) => ({ level })),
    { level: 'allPersonal', categories: { identifiers: true }, ownWords: ['Northwind Traders'] },
  ]

  it.each(LINES)('masks a line of %s on every level in linear time', (_name, line) => {
    for (const settings of SETTINGS) {
      expect(cpuTime(() => maskText(line, settings, new PlaceholderTable())), settings.level).toBeLessThan(ms(500))
    }
  })

  // A shape whose quadratic form is cheap per step (a scan of plain characters restarted on each of a few thousand lines)
  // stays under the bound at 200 000 characters. So a text of a million is timed against the same characters given as
  // PARTS texts of a million / PARTS: a linear reader takes as long for the one as for the many (0.9 to 1.2 times,
  // measured), a quadratic one PARTS times longer. The limit is between the two, and no speed of the machine moves it.
  const PARTS = 16
  const LINEAR_AT_MOST = 4
  it.each([
    ['escaped SQL quotes on many lines', "INSERT INTO t (name) VALUES (\\'\n"],
    ['unclosed JSON strings on many lines', '[{"name":"a\n'],
    ['unclosed CSV values on many lines', 'name,note\n1,"a\n'],
    ['CSV first rows of another width on many lines', 'id,name\n1,Ann,x\n'],
    ['INSERT statements', 'INSERT INTO t (a) VALUES ('],
    ['SQL strings', "INSERT INTO t (name) VALUES ('"],
    ['curl passwords in open quotes', 'curl -u "'],
    ['commands in JSON', '{"command":"curl -u \\"a:b\\" x"},'],
    ['mysql commands', 'mysql '],
    ['escaped assignments', 'TOKEN=a\\&b '],
    ['curl proxy passwords in open quotes', 'curl -U "'],
    ['curl commands of a diff', '+curl -u a '],
    ['escaped JSON values', '\\\\\\"token\\\\\\":\\\\\\"a\\\\\\",'],
    ['passwords in inline code', '`curl -u a:hunter2` '],
    ['lines of an .env file with marks', 'A_TOKEN=x9);|\n'],
    ['a value of marks', 'A_TOKEN=);|'],
    ['quotes after a value', 'A_TOKEN=x\'"'],
    ['references after each other', 'A_TOKEN=$a%s;'],
    ['calls cut by a space', 'A_TOKEN=a.b(c '],
    ['names with a type', 'token: String | '],
    ['types with no value', 'token: A<A<A'],
    ['defines', "define('A_TOKEN', '\\'"],
    ['lines of YAML', '  password: ab(c1)x\n'],
    ['lines of YAML, each deeper than the last ten', Array.from({ length: 10 }, (_, i) => `${' '.repeat(i + 1)}password: Tr0u.Kq9\n`).join('')],
    ['lines of YAML with anchors', 'password: &a !!str x9.a\n'],
    ['anchors after each other', 'password: &a &a &a &a '],
    ['pairs of JSON', '"password":"Tr0u.Kq9",'],
    ['pairs glued to a path', `token:${'a1b.'.repeat(63)}a1bc/`],
    ['assignments glued to a path', `A_TOKEN=${'a1b.'.repeat(63)}a1bc/`],
    ['pairs on one line', 'password: Tr0u.Kq9 '],
    ['private key headers', `-----BEGIN ${'PRIV'}ATE KEY-----\\n`],
    ['private key headers with a prefixed body', `-----BEGIN ${'PRIV'}ATE KEY-----\n2-${'MIIEvQ'.repeat(8)}\n`],
    ['unions of strings', "secret: 'a-word' | 'other' | "],
    ['a word secrets are called by with marks behind it', 'A_TOKEN=test,a=b;c&'],
    ['such a word with settings of dots behind it', `X_KEY=test;a=${'.'.repeat(300)})x `],
    ['passwords of a URL that are such a word', 'a://b:token@c'],
    ['lines of a diff with a number each', '+33612345678,\n'],
    ['phones with a country code', '+33 6 12 34 56 78 '],
    ['numbers with a plus that go on', '+3 6 '],
    ['passwords of URLs with an @ and a slash', "a://b:c/d'e@f@g/"],
    ['open passwords of URLs', 'a://b@c:d'],
    ['private key headers with a short body', `-----BEGIN ${'PRIV'}ATE KEY-----\nMIIEow\n`],
    ['sshpass options', 'sshpass -P '],
    ['redis-cli options', 'redis-cli "a" '],
    ['encoded characters', 'north%40wind \\u041a'],
    ['encoded characters after each other', '%D0%9A'],
    ['halves of encoded characters', '%D0'],
    ['backslashes', '\\'],
  ])('masks a text of a million characters of %s in linear time', (_name, unit) => {
    const text = (length: number): string => unit.repeat(Math.ceil(length / unit.length))
    const [whole, part] = [text(1_000_000), text(1_000_000 / PARTS)]
    const mask = (each: string) => maskText(each, { level: 'allPersonal', ownWords: ['north@wind'] }, new PlaceholderTable())
    // The parts first: they warm the code up, at their own cost.
    const parts = cpuTime(() => {
      for (let i = 0; i < PARTS; i++) mask(part)
    })
    expect(cpuTime(() => mask(whole)) / parts).toBeLessThan(LINEAR_AT_MOST)
  })

  // The patterns start a line after any line end of the language, so what looks at the lines above one goes by the same: a
  // text without one \n has a million lines too.
  it.each([
    ['CR', '\r'],
    ['U+2028', '\u2028'],
    ['U+2029', '\u2029'],
    ['CR LF', '\r\n'],
  ])('masks lines of YAML that end with %s in linear time', (_name, end) => {
    const text = (length: number): string => `  password: ab(c1)x${end}  port: 5432${end}`.repeat(Math.ceil(length / 32))
    const mask = (each: string) => maskText(each, { level: 'secrets' }, new PlaceholderTable())
    const time = (length: number, times: number): number =>
      cpuTime(() => {
        for (let i = 0; i < times; i++) mask(text(length))
      })
    time(100_000, 1)
    // The same characters in four texts, in two and in one: a quadratic reader takes four times longer for the last.
    const small = time(100_000, 4)
    expect(time(200_000, 2) / small).toBeLessThan(2.5)
    expect(time(400_000, 1) / small).toBeLessThan(2.5)
  })

  it('looks for the block of a line of YAML once, whatever the indents above it', () => {
    // No line has a parent, and the indent changes at each, so nothing is known from the line before.
    const text = '   password: ab(c1)x\n    password: ab(c1)x\n'.repeat(12_500)
    expect(cpuTime(() => maskText(text, { level: 'secrets' }, new PlaceholderTable()))).toBeLessThan(ms(600))
  })

  // One value, one key or one name goes on over the whole megabyte: the unit follows its start once.
  it.each([
    ['a value of an .env line', 'A_TOKEN=', 'x9);'],
    ['a value that ends in quotes', 'A_TOKEN=x', '\'"'],
    ['a value of marks', 'A_TOKEN=x', ';)'],
    ['a value of references', 'A_TOKEN=', '$a/'],
    ['a value of printf conversions', 'A_TOKEN=', '%s%'],
    ['a value of open braces', 'a_token=', '%{'],
    ['a value of names after commas', 'a_token=x1', ',a.a'],
    ['a dotted value', 'A_TOKEN=a', '.a'],
    ['a dotted value of YAML', 'password: a1', '.a'],
    ['pairs in one value', '', 'password:a1.'],
    ['pairs in one value with marks', 'password: a1(', 'token:a1(b).'],
    ['a value of YAML with marks', 'password: a1', '(x)'],
    ['spaces after a value of YAML', 'password: a1.b', ' '],
    ['empty lines before a value of YAML', 'password: a1.b', '\n\n\n\n  token: a1.b'],
    ['a call', 'A_TOKEN=a(', 'a,'],
    ['zeros of a printf conversion', 'A_TOKEN=%', '0'],
    ['zeros after an option', '--token %', '0'],
    ['a body of a private key', `-----BEGIN ${'PRIV'}ATE KEY-----\n`, `${'MIIEvQ'.repeat(10)}\n`],
    ['pieces of a private key', `-----BEGIN ${'PRIV'}ATE KEY-----`, `\n2-${'MIIEvQ'.repeat(10)}`],
    ['escaped slashes after a private key header', `-----BEGIN ${'PRIV'}ATE KEY-----`, '\\/'],
    ['a body on one line', `-----BEGIN ${'PRIV'}ATE KEY-----\n`, 'MIIEvQ'],
    ['empty lines after a private key header', `-----BEGIN ${'PRIV'}ATE KEY-----`, '\n'],
    ['backslashes after a private key header', `-----BEGIN ${'PRIV'}ATE KEY-----`, '\\'],
    ['words after a private key header', `-----BEGIN ${'PRIV'}ATE KEY-----\n`, 'a/'],
  ])('masks a megabyte of %s in time', (_name, head, unit) => {
    const text = head + unit.repeat(Math.ceil(1_000_000 / unit.length))
    expect(cpuTime(() => maskText(text, { level: 'secrets' }, new PlaceholderTable()))).toBeLessThan(ms(3000))
  })

  it('keeps 200 000 finds of one text apart in linear time', () => {
    // Each find is checked against the characters it covers, not against every find kept before it.
    const text = 'x '.repeat(200_000)
    let found = 0
    const spent = cpuTime(() => {
      found = maskText(text, { level: 'secrets', ownWords: ['x'] }, new PlaceholderTable()).found.length
    })
    expect(spent).toBeLessThan(ms(500))
    expect(found).toBe(200_000)
  })
})
