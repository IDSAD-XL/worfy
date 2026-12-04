// The quality bar of the Masking engine (worfy-prompt-privacy ticket 01, owner decision Q4): on the
// made-up developer texts of test/fixtures/masking/, the level Secrets hides every key of a known format
// and hides nothing in code, a diff, or a log of git SHAs, UUIDs and paths; one value of a Session keeps
// one placeholder. The keys are made up and assembled from parts when the test runs: the fixtures hold
// {{NAME}} markers only, so neither scripts/check-personal.mjs nor GitHub push protection sees a token.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { maskText } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'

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
})
