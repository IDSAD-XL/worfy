// The passwords of URLs up to their last `@` and the usual forms of a phone number (worfy-polish ticket 532): what Masking and
// Terminal AI hide, what stays, and that each text comes back as it was. The values are made up: hosts of example.com, phones
// of the ranges kept for examples where a country has one.
import { describe, expect, it } from 'vitest'
import { HistoryMasker } from '../../src/main/agent/session/masking'
import { maskText, replaced, type MaskingSettings } from '../../src/shared/masking/engine'
import { PLACEHOLDER, PlaceholderTable } from '../../src/shared/masking/placeholders'
import { isLiteral } from '../../src/shared/masking/detectors'
import { journalCommand } from '../../src/shared/autopilot/journal'
import { REDACTED, redactSecrets } from '../../src/shared/terminal-ai/redact'
import { ms } from '../time-scale'

const SECRETS: MaskingSettings = { level: 'secrets' }
const CONTACTS: MaskingSettings = { level: 'secretsContacts' }
const PEOPLE: MaskingSettings = { level: 'allPersonal' }

/** `text` with each run of placeholders as one mark. */
const shown = (text: string, settings: MaskingSettings): string => maskText(text, settings, new PlaceholderTable()).text.replace(/(?:\u2039[A-Z_]+_\d+\u203a)+/g, '\u2039\u203a')

/** What comes back of `texts`, masked one after another into one table, each spelling with a placeholder of its own, as a message is. */
function roundTrip(texts: readonly string[], settings: MaskingSettings): string[] {
  const table = new PlaceholderTable()
  const masked = texts.map((text) => replaced(text, maskText(text, { ...settings, mode: 'detect' }, table).found, table, true))
  return masked.map((text) => text.replace(PLACEHOLDER, (placeholder) => table.valueOf(placeholder) ?? placeholder))
}

/** A made-up password in two parts around `mark`. */
const secret = (mark: string): string => `Kq9x${mark}7Wz2`

/** `word` in every mix of capital and small letters. */
const everyCase = (word: string): string[] =>
  [...word].reduce<string[]>((starts, letter) => starts.flatMap((start) => [...new Set([letter.toLowerCase(), letter.toUpperCase()])].map((each) => start + each)), [''])

describe('the password of a URL', () => {
  const TEXTS: [string, string][] = [
    [`postgres://app:${secret('@')}@db.example.com/shop`, 'postgres://app:\u2039\u203a@db.example.com/shop'],
    [`https://bob:${secret('@')}@example.com`, 'https://bob:\u2039\u203a@example.com'],
    [`redis://:${secret('@')}@cache.example.com:6379`, 'redis://:\u2039\u203a@cache.example.com:6379'],
    [`DATABASE_URL="postgres://app:${secret('@')}@db.example.com/shop"`, 'DATABASE_URL="postgres://app:\u2039\u203a@db.example.com/shop"'],
    [`x://u:${secret('@a@')}@h.example.com`, 'x://u:\u2039\u203a@h.example.com'],
    [`x://u:@${secret('')}@h.example.com`, 'x://u:\u2039\u203a@h.example.com'],
    [`x://u:$PW@${secret('')}@h.example.com`, 'x://u:\u2039\u203a@h.example.com'],
    [`x://u:token@${secret('')}@h.example.com`, 'x://u:\u2039\u203a@h.example.com'],
    // The user is an email.
    [`smtp://bob@example.com:${secret('')}@smtp.example.com:587`, 'smtp://bob@example.com:\u2039\u203a@smtp.example.com:587'],
    [`x://u:${'Kq9x7Wz2'.repeat(60)}@h.example.com`, 'x://u:\u2039\u203a@h.example.com'],
    // Node refuses these; people paste them.
    [`postgres://app:${secret('/')}@db.example.com/shop`, 'postgres://app:\u2039\u203a@db.example.com/shop'],
    [`postgres://app:${secret("'")}@db.example.com/shop`, 'postgres://app:\u2039\u203a@db.example.com/shop'],
    [`postgres://app:${secret("/a'b@")}@db.example.com/shop`, 'postgres://app:\u2039\u203a@db.example.com/shop'],
    [`postgres://app:${secret('?')}@db.example.com/shop`, 'postgres://app:\u2039\u203a@db.example.com/shop'],
    // Two of them on a line, and what stands behind the host.
    [`a://u:${secret('@')}@h1.example.com,b://v:${secret('@x')}@h2.example.com/x@y`, 'a://u:\u2039\u203a@h1.example.com,b://v:\u2039\u203a@h2.example.com/x@y'],
    [`https://u:${secret('')}@example.com?to=bob@example.org`, 'https://u:\u2039\u203a@example.com?to=bob@example.org'],
  ]

  it.each(TEXTS)('is hidden whole in %s', (text, expected) => {
    expect(shown(text, SECRETS)).toBe(expected)
    if (!text.startsWith('DATABASE')) expect(redactSecrets(text)).toBe(expected.replaceAll('\u2039\u203a', REDACTED))
    expect(redactSecrets(text)).not.toContain('7Wz2')
    for (const settings of [SECRETS, CONTACTS, PEOPLE]) {
      expect(shown(text, settings)).not.toMatch(/Kq9x|7Wz2/)
      expect(roundTrip([text], settings)).toEqual([text])
    }
  })

  it('ends where Node ends it', () => {
    for (const password of [secret('@'), secret('@a@'), `@${secret('')}`, secret('')]) {
      const url = `postgres://app:${password}@db.example.com/shop`
      expect(decodeURIComponent(new URL(url).password)).toBe(password)
      expect(maskText(url, SECRETS, new PlaceholderTable()).found.map(({ value }) => value).join('')).toBe(password)
    }
  })

  it('comes back as it was from two messages, and a longer one is not taken for a shorter one', () => {
    const texts = [secret('@'), secret(''), 'Kq9x', secret('@7Wz2@')].map((password) => `x://u:${password}@h.example.com`)
    for (const settings of [SECRETS, CONTACTS]) expect(roundTrip([...texts, ...texts], settings)).toEqual([...texts, ...texts])
    // The placeholder of the first part and that of the rest may come in two pieces of a stream.
    const table = new PlaceholderTable()
    const masked = maskText(texts[0]!, SECRETS, table).text
    for (let at = 0; at <= masked.length; at++) {
      const joined = [masked.slice(0, at), masked.slice(at)].join('')
      expect(joined.replace(PLACEHOLDER, (placeholder) => table.valueOf(placeholder)!)).toBe(texts[0])
    }
  })

  it.each([SECRETS, CONTACTS])('is hidden in a later text of the Session, whole and its first part alone', (settings) => {
    for (const mark of ['@', '@a@']) {
      const table = new PlaceholderTable()
      maskText(`x://u:${secret(mark)}@h.example.com`, settings, table)
      const history = new HistoryMasker({ table: () => table, saveTable: () => undefined }, { vendor: 'claude', id: 'session-1' }, '/projects/demo', null)
      expect(history.text(`login ${secret(mark)} now`)).not.toMatch(/Kq9x|7Wz2/)
      expect(history.text('login Kq9x now')).not.toContain('Kq9x')
    }
  })

  it('takes a short rest behind a short value of a line NAME=value too', () => {
    const table = new PlaceholderTable()
    maskText(`DB_PASSWORD=${secret(';')}`, SECRETS, table)
    const history = new HistoryMasker({ table: () => table, saveTable: () => undefined }, { vendor: 'claude', id: 'session-1' }, '/projects/demo', null)
    expect(history.text(`login ${secret(';')} now`)).toBe('login \u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a now')
  })

  it.each([
    'http://localhost:8080/@scope/name',
    'http://localhost:8080/a/b@v1',
    "['http://localhost:8080','bob@x']",
    'http://$HOST:$PORT/@scope',
    'http://${host}:${port}/a@b',
    'http://{host}:{port}/a@b',
    'http://host:port/a@b',
    "fetch('http://db:main','a@b')",
    'git+ssh://git@github.com:org/repo@v1',
    'https://bob@example.com/a:b@c',
    'https://example.com/a:b@c',
    'https://bob@example.com',
    'https://u:token@example.com',
    'x://$U:$P@$H/a@b',
    'https://example.com and bob:x@y',
    'http://a.example.com/x http://b.example.com:80/y@z',
  ])('leaves %s as it is', (text) => {
    expect(shown(text, SECRETS)).toBe(text)
  })

  it.each([
    // The addresses of a dev server: a port, a word or a reference in its place, an IPv6 address.
    'http://[::1]:5173/@vite/client',
    'http://[fe80::1%25en0]:5173/@vite/client',
    'http://localhost:PORT/@vite/client',
    'http://localhost:Port/@vite/client',
    'http://localhost:<port>/@vite/client',
    'http://localhost:devPort/node_modules/@scope/pkg/index.js:12:3',
    'http://localhost:PORT_1/@vite/client',
    'http://localhost:__PORT__/@vite/client',
    'http://localhost:XXXX/@vite/client',
    'http://localhost:xxxx/@vite/client',
    'http://localhost:$PORT/@scope',
    'http://localhost:$PORT/(group)/a+b/@scope',
    'http://localhost:${port}${base}/@scope',
    'http://localhost:%d/@scope',
    '[http://localhost:3000](/docs/@scope/pkg)',
    '[http://localhost:PORT](/docs/@scope/pkg)',
    'at load (http://localhost:5173/node_modules/@scope/pkg/index.js:12:3)',
  ])('leaves the address of a dev server %s as it is, as Terminal AI and the journal of a run do', (text) => {
    expect(shown(text, SECRETS)).toBe(text)
    expect(redactSecrets(text)).toBe(text)
    expect(journalCommand(text, '/projects/demo')).toBe(text)
  })

  // The expression has both cases of each letter of its own (worfy-mobile ticket 24). `aB` around the word keeps out the words of
  // capitals or of small letters alone, which are a port whatever they say.
  it('takes a word with port in it for a port in every case of its letters, and no other word', () => {
    for (const port of everyCase('port')) {
      for (const word of [`aB${port}`, `${port}aB`, `aB_-${port}_9z`]) {
        const text = `http://localhost:${word}/@vite/client`
        expect(shown(text, SECRETS)).toBe(text)
      }
    }
    for (const other of [...everyCase('pont'), ...everyCase('por'), 'p0rt', 'po_rt']) {
      expect(shown(`x://u:aB${other}/x@h.example.com`, SECRETS), other).toBe('x://u:\u2039\u203a@h.example.com')
    }
  })

  it.each(['12345a/Kq9', '123456/Kq9', '%40dm1n/Kq9', 'kq!7/x', 'Portal7!/x'])('takes %s for a password with a slash, not for a port', (password) => {
    expect(shown(`x://u:${password}@h.example.com`, SECRETS)).toBe('x://u:\u2039\u203a@h.example.com')
  })
})

describe('the check of a reference', () => {
  // Each `%0d` was read in two ways, so 24 of them took 18 seconds (worfy-polish ticket 532, second review).
  it('takes time that grows with the length of the value', () => {
    for (const piece of ['%0d', '%-0d', '%00d', '% 0d', '%5d', '%.1d', '%d%', '%a%', '$a', '$1', '{0}', '${a}', '$(a)', '{{a}}', '<a>', '`a`', '[a]', '(a)', '/a', '%d/', '%d ', '${', '%{a', '<a ']) {
      const time = (length: number): number => {
        const value = `${piece.repeat(Math.floor(length / piece.length))}!`
        const runs = Array.from({ length: 3 }, () => {
          const start = performance.now()
          isLiteral(value)
          return performance.now() - start
        })
        return Math.min(...runs)
      }
      const start = performance.now()
      isLiteral(`${piece.repeat(Math.floor(72 / piece.length))}!`)
      expect(performance.now() - start, piece).toBeLessThan(ms(200))
      const middle = time(4_000)
      expect(time(32_000), piece).toBeLessThan(Math.max(middle, 0.5) * 30)
    }
    for (const reference of ['%0d', '%05d', '%-5d', '%+.2f', '%0d%0d', '%s:%05d']) expect(isLiteral(reference), reference).toBe(false)
  })
})

describe('a phone', () => {
  const PHONES = [
    '+79123456789', '+14155550132', '+442079460958', '+4930901820', '+380501234567',
    '+33 6 12 34 56 78', '+49 170 1234567', '+44 7700 900123', '+34 612345678', '+7 9123456789', '+45 12 34 56 78',
    '+44 (0)20 7946 0958', '+49 (0)170 1234567', '+7(912)345-67-89', '+7 (912) 345-67-89', '+1-415-555-0132', '+1.415.555.0132',
    '+1\u00a0415\u00a0555\u00a00132', '+33\u202f6\u202f12\u202f34\u202f56\u202f78', '+4915112345678',
    '+1200 5550142', '+298123456789', '+998901234567', '+85212345678', '+3581234567890', '+12125550132',
    '+7\u2011912\u2011345\u201167\u201189', '8\u00a0912\u00a0345\u00a067\u00a089', '8.912.345.67.89', '8 (495) 123-45-67', '88001234567',
    '89123456789', '79123456789', '8 912 345-67-89', '8(912)345-67-89', '8 (912) 345-67-89', '380501234567', '375291234567',
  ]

  it.each(PHONES)('%s is hidden whole', (phone) => {
    for (const settings of [CONTACTS, PEOPLE]) {
      for (const [before, after] of [['call ', ' today'], ['tel:', ''], ['"', '"'], ['(', ').'], ['', ', Jane'], ['Jane\n', '\nBob'], ['<', '>'], ['| ', ' |'], ['a,', ',5']] as const) {
        expect(shown(before + phone + after, settings)).toBe(`${before}\u2039\u203a${after}`)
      }
      expect(maskText(phone, settings, new PlaceholderTable()).text).toBe('\u2039PHONE_1\u203a')
    }
    // No phone is hidden on the level Secrets, but one with the sum of a card number.
    if (phone !== '+4915112345678') expect(shown(phone, SECRETS)).toBe(phone)
  })

  it('comes back in the spelling it had, in one message and in two', () => {
    const texts = [PHONES.join(', '), ...PHONES, '14155550132 and +1 (415) 555-0132']
    expect(roundTrip([...texts, ...texts], CONTACTS)).toEqual([...texts, ...texts])
  })

  it('ends before another number, a date and a time', () => {
    for (const [text, expected] of [
      ['+14155550132 2026-12-28 05:30', '\u2039\u203a 2026-12-28 05:30'],
      ['+33612345678 05:30', '\u2039\u203a 05:30'],
      ['+79123456789 2026', '\u2039\u203a 2026'],
      ['+14155550132x123', '\u2039\u203ax123'],
      ['+14155550132ext. 5', '\u2039\u203aext. 5'],
      ['+33612345678 1:05', '\u2039\u203a 1:05'],
      // A date after a phone in short groups, whose digits would still make one.
      ['+45 12 34 56 78 2026-12-28', '\u2039\u203a 2026-12-28'],
      ['+49 30901 82012 05:30', '\u2039\u203a 05:30'],
      ['+14155550132,+14155550133', '\u2039\u203a,\u2039\u203a'],
      ['+14155550132 +14155550133', '\u2039\u203a \u2039\u203a'],
    ] as const) expect(shown(text, CONTACTS)).toBe(expected)
  })

  it('takes nothing of a card, an email or an address of the network', () => {
    const card = '4111 1111 1111 1111'
    for (const [text, expected] of [
      [`+34 612 345 678 ${card}`, '\u2039PHONE_1\u203a \u2039CARD_1\u203a'],
      [`+44 7700 900123 ${card}`, '\u2039PHONE_1\u203a \u2039CARD_1\u203a'],
      [`8 912 345-67-89 ${card}`, '\u2039PHONE_1\u203a \u2039CARD_1\u203a'],
      ['+34 612 345 678 3782 822463 10005', '\u2039PHONE_1\u203a \u2039CARD_1\u203a'],
      [`+${card}`, '+\u2039CARD_1\u203a'],
      ['+34 612 345 678 10.20.30.40', '\u2039PHONE_1\u203a \u2039IP_1\u203a'],
      ['+192.168.100.200', '+\u2039IP_1\u203a'],
      ['+34612345678@example.com', '\u2039EMAIL_1\u203a'],
      ['89123456789@example.com', '\u2039EMAIL_1\u203a'],
      ['+34612345678 bob@example.com', '\u2039PHONE_1\u203a \u2039EMAIL_1\u203a'],
      [`89123456789@example.com, +34 612 345 678 ${card} and 89123456789`, '\u2039EMAIL_1\u203a, \u2039PHONE_1\u203a \u2039CARD_1\u203a and \u2039PHONE_2\u203a'],
    ] as const) {
      expect(maskText(text, CONTACTS, new PlaceholderTable()).text).toBe(expected)
      expect(roundTrip([text], CONTACTS)).toEqual([text])
    }
  })

  it('leaves a card number visible that starts inside a row of other numbers, but right behind a phone', () => {
    const card = `4111 ${'1111 1111 1111'}`
    // As before phones were found: a row of numbers has the sum of a card at one of its places too often.
    for (const text of [`2024 ${card}`, `7700 900123 ${card}`, `+1 2024 ${card}`, `+34 612 345 678, 2024 ${card}`]) expect(shown(text, CONTACTS).slice(-19)).toBe(card)
    // The phone ends before the group `1234`.
    expect(shown(`+380 501 234 567 1234 ${card}`, SECRETS).slice(-19)).toBe(card)
    expect(shown(`+44 7700 900123 ${card}`, CONTACTS)).toBe('\u2039\u203a \u2039\u203a')
    expect(shown(`2024 1234 1234 1234 ${card}`, SECRETS)).toBe('2024 1234 1234 1234 \u2039\u203a')
  })

  it('reads a line of 200,000 addresses behind a number with a plus', () => {
    const text = `+34 612 345 678${' 10.20.30.40'.repeat(200_000)}`
    expect(maskText(text, CONTACTS, new PlaceholderTable()).text.startsWith('\u2039PHONE_1\u203a \u2039IP_1\u203a \u2039IP_1\u203a')).toBe(true)
  })

  it('is hidden on an added or a removed line of a diff, and in a list with one on each line', () => {
    expect(shown('@@ -1,2 +1,2 @@\n-+79123456789\n++14155550132\n+tel: +33 6 12 34 56 78', CONTACTS)).toBe('@@ -1,2 +1,2 @@\n-\u2039\u203a\n+\u2039\u203a\n+tel: \u2039\u203a')
    expect(shown('Phones:\n+79123456789\n+33612345678\n', CONTACTS)).toBe('Phones:\n\u2039\u203a\n\u2039\u203a\n')
    expect(shown('@@ -1 +1 @@\n-a\n+b\n\nCall me:\n+33612345678', CONTACTS)).toBe('@@ -1 +1 @@\n-a\n+b\n\nCall me:\n\u2039\u203a')
  })

  it.each([
    // Lines of a diff.
    '@@ -1,2 +1,3 @@\n 1\n+79123456789\n+33612345678,\n+2345678901',
    '@@ -7 +7 @@\r\n-1\r\n+33612345678\r\n',
    '-2345678900\n+2345678901',
    '+  timeout,\n+2345678901,\n+33612345678',
    '+33612345678\n+const x = 1',
    '+1234567890',
    // Times: a zone, seconds and milliseconds; a version, the number of a line, a build.
    '2026-12-28T05:30:00+0300', 'Mon, 28 Dec 2026 05:30:00 +0300', 'GMT+1030', 'author bob 1798435800 +0300',
    'at +1798435800', 'at +1798435800000', 'v1.2.3+20261228053000', '1.0.0-beta+2026122805', 'src/a.ts:+120', 'tail -n +12345', '@@ -12034,17 +12034,18 @@',
    // Sums and code.
    'x+2345678901', 'f(x)+2345678901', 'a[0]+2345678901', 'a + 2345678901', '+23456789012.50', '+23456789012 USD', '+2345678901 ms', '+23456789012%', '$+2345678901',
    '+3.1415926535', '+1.4155550132', 'offset +4294967295', '+2147483648', '+9991234567', '05:30 +1200 1234567', '10:00:00.123 +1030 1234567', 'GMT +1200 1234567',
    '+2345678901_000', '+2345678901n', '+12,345,678,901', '+9007199254740991', '+123456789', '0x+1', 'i++2345678901',
    // Numbers with no `+` and no code of a phone.
    '17179869184', '14155550132', '12345678901', '2345678901', '1798435800000', 'id 89123456', '891234567890', '1.89123456789', '89123456789.5', 'a-89123456789', '380123456789', '375912345678', '81234567890', '+89123456789', '1,89123456789', '89123456789-1',
    // Not as many digits as the country has.
    '+7912345678', '+791234567890', '+1415555013', '+141555501320', '+11234567890', '+1234567890123456', 'x89123456789',
  ])('leaves %j as it is', (text) => {
    expect(shown(text, CONTACTS)).toBe(text)
  })
})

describe('a document number and a birth date', () => {
  it.each<string[]>([
    ['passport: AB1234567', 'passport: \u2039\u203a'],
    ['Passport number: C01X00T47.', 'Passport number: \u2039\u203a.'],
    ['passport no. 12AB34567', 'passport no. \u2039\u203a'],
    ['Passport AB 123456, issued', 'Passport \u2039\u203a, issued'],
    ['passport 4510 123456', 'passport \u2039\u203a'],
    ['born on 3 February 1984', 'born on \u2039\u203a'],
    ['Date of birth: February 3rd, 1984', 'Date of birth: \u2039\u203a'],
    ['DOB 3 Feb. 1984', 'DOB \u2039\u203a'],
    ...['Jan', 'March', 'Apr.', 'May', 'June', 'Jul', 'August', 'Sept.', 'Sep', 'October', 'Nov', 'December'].map((month) => [`born on 3rd of ${month} 1984`, 'born on \u2039\u203a']),
    // yanvarya ... dekabrya, each in the genitive.
    ...['\u044f\u043d\u0432\u0430\u0440\u044f', '\u0444\u0435\u0432\u0440\u0430\u043b\u044f', '\u043c\u0430\u0440\u0442\u0430', '\u0430\u043f\u0440\u0435\u043b\u044f', '\u0438\u044e\u043d\u044f', '\u0438\u044e\u043b\u044f', '\u0430\u0432\u0433\u0443\u0441\u0442\u0430', '\u0441\u0435\u043d\u0442\u044f\u0431\u0440\u044f', '\u043e\u043a\u0442\u044f\u0431\u0440\u044f', '\u043d\u043e\u044f\u0431\u0440\u044f', '\u0434\u0435\u043a\u0430\u0431\u0440\u044f'].map((month) => [`DOB 3 ${month} 1984`, 'DOB \u2039\u203a']),
    ['\u0434\u0430\u0442\u0430 \u0440\u043e\u0436\u0434\u0435\u043d\u0438\u044f 3 \u043c\u0430\u044f 1984', '\u0434\u0430\u0442\u0430 \u0440\u043e\u0436\u0434\u0435\u043d\u0438\u044f \u2039\u203a'],
  ])('is hidden whole in %s', (text = '', expected = '') => {
    expect(shown(text, PEOPLE)).toBe(expected)
    expect(roundTrip([text, text], PEOPLE)).toEqual([text, text])
  })

  // The expression has both cases of each letter of its own (worfy-mobile ticket 24).
  it.each([
    'passport',
    'ssn',
    'tax id',
    // pasport, inn, snils.
    '\u043f\u0430\u0441\u043f\u043e\u0440\u0442',
    '\u0438\u043d\u043d',
    '\u0441\u043d\u0438\u043b\u0441',
  ])('is found behind %s in every case of its letters', (keyword) => {
    const words = everyCase(keyword)
    expect(words).toHaveLength(2 ** keyword.replace(' ', '').length)
    for (const word of words) {
      expect(shown(`${word} 4510 123456`, PEOPLE)).toBe(`${word} \u2039\u203a`)
      expect(shown(`${word}: C01X00T47.`, PEOPLE)).toBe(`${word}: \u2039\u203a.`)
    }
  })

  it('is found behind a keyword with the older shapes of o, s and t in Cyrillic, which are the same letters without case', () => {
    for (const word of ['\u043f\u0430\u1c83\u043f\u1c82\u0440\u1c84', '\u041f\u0410\u1c83\u041f\u1c82\u0420\u1c85', '\u1c83\u043d\u0438\u043b\u1c83']) {
      expect(shown(`${word} 4510 123456`, PEOPLE)).toBe(`${word} \u2039\u203a`)
    }
  })

  it.each(['passport.initialize()', 'passport-local v2.1.0', 'PASSPOR 4510 123456', 'tax_id: AB1234567', 'the PASSPORT_SECRET and ABCDEFGH', 'born on a Monday in 1984', 'PASSPORTS: 12345'])('leaves %s as it is', (text) => {
    expect(shown(text, PEOPLE)).toBe(text)
  })
})
