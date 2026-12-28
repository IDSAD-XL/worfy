// What Masking and the redaction of Terminal AI hide since worfy-polish ticket 571: a value written as `%40` or `\u041a`, the
// passwords of sshpass and redis-cli, and what stays readable after `pass=`. The passwords are made up and put together here.
import { describe, expect, it } from 'vitest'
import { HistoryMasker } from '../../src/main/agent/session/masking'
import { decoded } from '../../src/shared/masking/encoded'
import { maskText, replaced } from '../../src/shared/masking/engine'
import { PLACEHOLDER, PlaceholderTable } from '../../src/shared/masking/placeholders'
import type { ValueType } from '../../src/shared/masking/categories'
import { REDACTED, redactSecrets } from '../../src/shared/terminal-ai/redact'

const PASSWORD = `${'Kq9x'}@${'7Wz2'}`
// "Kotyonov Ltd" with its first word in Russian: code is ASCII.
const CLIENT = '\u041a\u043e\u0442\u0451\u043d\u043e\u0432 Ltd'
const json = (text: string): string => text.replace(/[^\x20-\x7e]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`)

const own = (text: string, table = new PlaceholderTable(), word = CLIENT): string => maskText(text, { level: 'secrets', ownWords: [word] }, table).text
/** What a Linked machine reads of `text` in a Session whose table has `value` alone. */
const read = (type: ValueType, value: string, text: string): string => {
  const table = new PlaceholderTable()
  table.placeholderFor(type, value)
  return new HistoryMasker({ table: () => table, saveTable: () => undefined }, { vendor: 'claude', id: 'session-1' }, '/projects/demo', null).text(text)
}

describe('a value written with encoded characters', () => {
  it.each([
    ['of a URL', encodeURIComponent(CLIENT)],
    ['of a URL in small letters', encodeURIComponent(CLIENT).toLowerCase()],
    ['of JSON', json(CLIENT)],
    ['of JSON in JSON', json(CLIENT).replaceAll('\\', '\\\\')],
    ['of JSON in capitals', json(CLIENT.toUpperCase())],
  ])('hides an own word in the form %s, whole and alone', (_name, written) => {
    expect(own(`q=${written}&page=2`)).toBe('q=\u2039WORD_1\u203a&page=2')
    expect(own(`a%20${written}%20b`)).toBe('a%20\u2039WORD_1\u203a%20b')
    expect(own(`${written}s`)).toBe(`${written}s`)
    expect(read('WORD', CLIENT, `q=${written}&page=2`)).toBe('q=\u2039WORD_1\u203a&page=2')
  })

  const inUrl = `https://example.com/?q=${encodeURIComponent(CLIENT)}`
  it.each([
    ['the encoded one first', [inUrl, `for ${json(CLIENT)}, now`, `for ${CLIENT}, now`]],
    ['the plain one first', [`for ${CLIENT}, now`, `for ${json(CLIENT)}, now`, inUrl]],
  ])('gives each text back as it was written, %s, in the next Session of the Node too', (_order, texts) => {
    const opened = (text: string, table: PlaceholderTable): string => text.replace(PLACEHOLDER, (placeholder) => table.valueOf(placeholder)!)
    const table = new PlaceholderTable()
    const sent = texts.map((text) => own(text, table))
    // To the model: a placeholder of its own for the plain spelling, the one in a URL and the one in JSON, the same each time.
    expect(sent.join()).not.toMatch(/Ltd|%D0|u041a/)
    expect(new Set(sent.join().match(PLACEHOLDER))).toEqual(new Set([1, 2, 3].map((number) => `\u2039WORD_${number}\u203a`)))
    expect(texts.map((text) => own(text, table))).toEqual(sent)
    expect(sent.map((text) => opened(text, table))).toEqual(texts)

    const next = new PlaceholderTable()
    next.takeOver(JSON.parse(JSON.stringify(table.snapshot())) as ReturnType<PlaceholderTable['snapshot']>)
    expect(texts.map((text) => own(text, next))).toEqual(sent)
    expect(sent.map((text) => opened(text, next))).toEqual(texts)

    // A field, whose text may still go as it is (PlaceholderTable.spelled).
    const spelled = new PlaceholderTable()
    const pasted = texts.map((text) => replaced(text, maskText(text, { level: 'secrets', mode: 'detect', ownWords: [CLIENT] }, spelled).found, spelled, true))
    expect(pasted.map((text) => opened(text, spelled))).toEqual(texts)
  })

  it.each([
    ['the encoded one first', [encodeURIComponent(CLIENT), CLIENT]],
    ['the plain one first', [CLIENT, encodeURIComponent(CLIENT)]],
  ])('shows a Linked machine the placeholder of each spelling, %s', (_order, values) => {
    const table = new PlaceholderTable()
    const placeholders = values.map((value) => table.placeholderFor('WORD', value))
    const history = new HistoryMasker({ table: () => table, saveTable: () => undefined }, { vendor: 'claude', id: 'session-1' }, '/projects/demo', null)
    expect(values.map((value) => history.text(`q=${value}&page=2`))).toEqual(placeholders.map((placeholder) => `q=${placeholder}&page=2`))
  })

  it('hides a password of the Session with its @ as %40, a key of any other mark, and the other way round', () => {
    const encoded = PASSWORD.replace('@', '%40')
    expect(read('PASSWORD', PASSWORD, `open https://x.dev/?p=${encoded}&x=1`)).toBe('open https://x.dev/?p=\u2039PASSWORD_1\u203a&x=1')
    expect(read('PASSWORD', PASSWORD, `{"p":"${PASSWORD.replace('@', String.raw`\u0040`)}"}`)).toBe('{"p":"\u2039PASSWORD_1\u203a"}')
    expect(read('PASSWORD', encoded, `the login is ${PASSWORD} there`)).toBe('the login is \u2039PASSWORD_1\u203a there')
    expect(read('PASSWORD', `\u041a${PASSWORD}`, `x ${json(`\u041a${PASSWORD}`)} y`)).toBe('x \u2039PASSWORD_1\u203a y')
    expect(read('PASSWORD', PASSWORD, 'open https://x.dev/?p=Kq9x%417Wz2')).toBe('open https://x.dev/?p=Kq9x%417Wz2')
  })

  it('finds where each character stands in the text as it was written', () => {
    const written = String.raw`a%40b\u041ac%D0%9A%FF%zz%F0%9F%98%80\\u0041%`
    const plain = decoded(written)!
    expect(plain.text).toBe('a@b\u041ac\u041a%FF%zz\u{1f600}A%')
    expect(plain.at(plain.text.length)).toBe(written.length)
    const slice = (part: string): string => written.slice(plain.at(plain.text.indexOf(part)), plain.at(plain.text.indexOf(part) + part.length))
    expect(['a@', '@', 'b\u041a', 'c\u041a%FF', '%zz\u{1f600}', 'A%'].map(slice)).toEqual(['a%40', '%40', String.raw`b\u041a`, 'c%D0%9A%FF', '%zz%F0%9F%98%80', String.raw`\\u0041%`])
    expect(decoded('100% of a \\user')).toBeNull()
  })
})

describe('the password of sshpass and redis-cli', () => {
  const secret = `${'Tr0u'}b4dor`
  it.each([
    ['sshpass -p # ssh bob@db.example.com'],
    ['sshpass -p# ssh bob@db.example.com'],
    ['sudo sshpass -v -P "pass phrase" -p # ssh bob@db.example.com -p 22'],
    ["rsync -e \"sshpass -p '#' ssh -p 2222\" a b"],
    ['+/usr/bin/sshpass -p "#" scp a b'],
    ['redis-cli -a # ping'],
    ['redis-cli -h cache.example.com -p 6379 -a "#" ping; echo -a b'],
    ['redis-cli --user app --pass # ping'],
    [String.raw`{"command":"sshpass -p \"#\" ssh db"}`],
    ['sshpass -p is insecure: sshpass -p # ssh db'],
  ])('is hidden in %s, by Masking and by Terminal AI', (command) => {
    const text = command.replace('#', secret)
    expect(maskText(text, { level: 'secrets' }, new PlaceholderTable()).text).toBe(command.replace('#', '\u2039PASSWORD_1\u203a'))
    expect(redactSecrets(text)).toBe(command.replace('#', REDACTED))
  })

  it.each([
    'sshpass -e ssh -p 2222 bob@db.example.com',
    'sshpass -f /run/pass ssh -p 2222 bob@db.example.com',
    'redis-cli -h cache.example.com -p 6379 ping',
    'redis-cli ping; ls -a notes',
    'my-redis-cli -a notes',
    'use `sshpass -p` or `redis-cli -a`',
    'sshpass -p is insecure, and redis-cli -a is too',
    'use redis-cli -a to authenticate',
    'sshpass -p and redis-cli -a: both show in ps',
    'redis-cli -a or --pass',
    'use sshpass -p with care, sshpass -p for tests',
    'the options of sshpass -p, -f and -e',
    '(see redis-cli --pass).',
    'run "sshpass -p" or sshpass -p ... ssh db',
  ])('is not seen in %s', (command) => {
    expect(maskText(command, { level: 'secrets' }, new PlaceholderTable()).text).toBe(command)
    expect(redactSecrets(command)).toBe(command)
  })

  it.each(['tomato', 'island', 'or2', 'to-do', 'for!x', ')battery', 'meadow'])('may start as a word of prose does, or be a word: %s', (password) => {
    for (const command of [`sshpass -p ${password} ssh db`, `redis-cli -a ${password} ping`, `sshpass -p${password} ssh db`]) {
      expect(maskText(command, { level: 'secrets' }, new PlaceholderTable()).text).toBe(command.replace(password, '\u2039PASSWORD_1\u203a'))
      expect(redactSecrets(command)).toBe(command.replace(password, REDACTED))
    }
  })

  it('may be such a word itself when it is quoted or glued to the option', () => {
    for (const command of ['sshpass -p "to" ssh db', "redis-cli -a 'with' ping", 'sshpass -pto ssh db', 'sshpass -p ".&!" ssh db']) expect(redactSecrets(command)).toContain(REDACTED)
  })

  it('stays a reference for Masking', () => {
    for (const text of ['sshpass -p "$SSH_PW" ssh db', 'redis-cli -a $REDIS_PW ping']) expect(maskText(text, { level: 'secrets' }, new PlaceholderTable()).text).toBe(text)
  })
})

describe('a value of Terminal AI after a name that says less', () => {
  it.each([
    'pass=test2.spec.ts',
    'pass=test/login2.spec.ts fail=0',
    'PASS=test2.spec.ts',
    '{"pass":"test2.spec.ts"}',
    'pass=result.count2 fail=result.count3',
    'pass=stats.p95',
    // The price of the file names: a password like this one stays too (docs/features/terminal.md).
    `pass=${'Kq9x'}7Wz2.sh`,
    'pass=result.count2+1',
    'pass=(result.count2)',
    'pass=run.oauth2Token',
    'pass={count1}',
    'pass={count1 + 1}',
    'DB_PASS={PW1}',
    'DB_PASS={{secrets.x1}}',
    'PASS={passed:12}',
    '--access-token {token1}',
  ])('stays in %s', (text) => {
    expect(redactSecrets(text)).toBe(text)
  })

  it.each([
    `DB_PASS={${'Kq9x'}7Wz2 ./run.sh`,
    `DB_PASS={${'Kq9x'}!7Wz2} ./run.sh`,
    `X-Api-Key: {${'Kq9x'}7Wz2`,
    `tool --access-token {${'Kq9x'}7Wz2 list`,
    `DB_PASS=${'horse2'}.battery ./run.sh`,
    `pass=${'Kq9x'}7Wz2.tail`,
    `db_pass=${'Kq9x'}7Wz2.sh`,
    `db_pass=hvs.${'CAESIJK2LM'}`,
    `db_pass=${'horse2'}.battery`,
    `mysql_pwd=${'horse2'}.x`,
    `passphrase=${'horse2'}.horse2`,
    `{"db_pass":"${'horse2'}.battery"}`,
  ])('is hidden in %s', (text) => {
    expect(redactSecrets(text)).toContain(REDACTED)
    expect(redactSecrets(text)).not.toMatch(/Kq9x|horse2|CAES/)
  })

  it('is compared with a name of any length', () => {
    const name = `${'a'.repeat(100_000)}_pass`
    for (const text of [`${name}=${name}+1`, `${name}=$${name}+12`]) expect(redactSecrets(text)).toBe(text)
    expect(redactSecrets(`${name}=${'Kq9x'}7Wz2`)).toBe(`${name}=${REDACTED}`)
  })
})
