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

  it('puts the real value behind each placeholder into the table', () => {
    const table = new PlaceholderTable()
    const result = maskText(`curl -u deploy:${KEYS.CURL_PASSWORD} https://ci.example.com`, SECRETS, table)
    expect(result.text).toBe('curl -u deploy:‹PASSWORD_1› https://ci.example.com')
    expect(table.valueOf('‹PASSWORD_1›')).toBe(KEYS.CURL_PASSWORD)
    expect(table.valueOf('‹PASSWORD_2›')).toBeUndefined()
  })

  it('gives a value one placeholder whichever detector finds it', () => {
    const value = `${'Qu1et'}${'Meadow'}42Zx`
    const result = maskText(`VERCEL_TOKEN=${value}\nvercel deploy --token ${value}`, SECRETS, new PlaceholderTable())
    expect(result.found.map((found) => found.type)).toEqual(['TOKEN', 'SECRET'])
    expect(result.text).toBe('VERCEL_TOKEN=‹TOKEN_1›\nvercel deploy --token ‹TOKEN_1›')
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
    ['a flag', `mytool --token "${TOKEN}" --verbose`, 'mytool --token "‹SECRET_1›" --verbose'],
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

describe('Masking time on long lines', () => {
  // A line of 200 000 characters takes milliseconds when every pattern is linear; a pattern that tries every start
  // position and runs to the line's end takes tens of seconds. The bound is generous on purpose.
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
  ]
  const SETTINGS: MaskingSettings[] = [
    ...LEVELS.map((level) => ({ level })),
    { level: 'allPersonal', categories: { identifiers: true }, ownWords: ['Northwind Traders'] },
  ]

  it.each(LINES)('masks a line of %s on every level in linear time', (_name, line) => {
    for (const settings of SETTINGS) {
      const started = performance.now()
      maskText(line, settings, new PlaceholderTable())
      expect(performance.now() - started, settings.level).toBeLessThan(ms(500))
    }
  })

  it('keeps 200 000 finds of one text apart in linear time', () => {
    // Each find is checked against the characters it covers, not against every find kept before it.
    const text = 'x '.repeat(200_000)
    const started = performance.now()
    const result = maskText(text, { level: 'secrets', ownWords: ['x'] }, new PlaceholderTable())
    expect(performance.now() - started).toBeLessThan(ms(500))
    expect(result.found).toHaveLength(200_000)
  })
})
