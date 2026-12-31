// The password of a line `NAME=value` in the history a Linked machine reads (HistoryMasker in
// src/main/agent/session/masking.ts): what stands after the value in a message must not keep the value out of the
// Session's table, or a later text shows it. The values are made up and put together when the test runs.
import { describe, expect, it } from 'vitest'
import { HistoryMasker, maskedData } from '../../src/main/agent/session/masking'
import type { MaskedSession } from '../../src/main/masking/store'
import { maskText } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { ms } from '../time-scale'

const PASSWORD = ['Tr0uKq', 'N9wXe2'].join('')
const OTHER = ['q7Wb', 'Zp4s'].join('')
const NEW = ['vH3k', 'Ye8m'].join('')
const THIRD = ['m5Rt', 'Ju2x'].join('')
const SETTINGS = { level: 'secrets' } as const
const SESSION: MaskedSession = { vendor: 'claude', id: 'session-1' }

/** `message` as the model gets it, and `later`, a text of the same Session, as the Linked machine reads it. */
function history(message: string, later: string): { message: string; later: string; table: PlaceholderTable } {
  const table = new PlaceholderTable()
  const masked = maskText(message, SETTINGS, table).text
  const masker = new HistoryMasker({ table: () => PlaceholderTable.restore(table.snapshot()), saveTable: () => undefined }, SESSION, '/projects/demo', SETTINGS)
  return { message: masked, later: masker.text(later), table }
}

/** `message` as the model gets it, then each of `texts` as the Linked machine reads it, by a masker of its own as worfy makes one. */
function session(message: string, texts: readonly string[], known = new PlaceholderTable()): { later: string[]; table: PlaceholderTable } {
  let table = PlaceholderTable.restore(known.snapshot())
  maskText(message, SETTINGS, table)
  const later = texts.map((text) => {
    const store = { table: () => PlaceholderTable.restore(table.snapshot()), saveTable: (_session: MaskedSession, next: PlaceholderTable) => void (table = next) }
    const masker = new HistoryMasker(store, SESSION, '/projects/demo', SETTINGS)
    const shown = masker.text(text)
    masker.save()
    return shown
  })
  return { later, table }
}

describe('A password with more text right after it', () => {
  /** What a Linked machine sees of `texts`, one after the other, in a Session of `vendor`. */
  const seen = (vendor: MaskedSession['vendor'], texts: readonly string[]): { shown: string[]; table: PlaceholderTable } => {
    let table = new PlaceholderTable()
    const store = { table: () => PlaceholderTable.restore(table.snapshot()), saveTable: (_session: MaskedSession, next: PlaceholderTable) => void (table = next) }
    const shown = texts.map((text) => {
      const masker = new HistoryMasker(store, { vendor, id: 'session-1' }, '/projects/demo', SETTINGS)
      const masked = masker.text(text)
      masker.save()
      return masked
    })
    return { shown, table }
  }
  const VENDORS = ['claude', 'codex'] as const

  it.each([
    `     3\u2192DB_PASSWORD=${PASSWORD};./deploy2`,
    `access_token: ${PASSWORD}&expires_in=3600`,
    `- "DB_PASSWORD=${PASSWORD};PORT=5432"`,
    `password: ${PASSWORD}|user1`,
    `password: ${PASSWORD},token:${OTHER}`,
  ])('stays hidden alone in a later text: %s', (first) => {
    for (const vendor of VENDORS) {
      const later = `then login with ${PASSWORD} please`
      const { shown, table } = seen(vendor, [first, later])
      expect(shown.join('\n')).not.toContain(PASSWORD)
      expect(shown.join('\n')).not.toContain(OTHER)
      expect(shown[1]).toMatch(/^then login with \u2039[A-Z]+_1\u203a please$/)
      expect(shown.map((text) => restored(text, table))).toEqual([first, later])
      // The message to the agent puts the same into the table.
      expect(history(first, later).later).toBe(shown[1])
    }
  })

  it('stays hidden alone with a full stop in it, as the same password in an .env line does', () => {
    for (const vendor of VENDORS) {
      const { shown } = seen(vendor, [`password: ${PASSWORD}.a1;x7Lm`, `then login with ${PASSWORD}.a1 please`])
      expect(shown).toEqual(['password: \u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a', 'then login with \u2039PASSWORD_1\u203a please'])
    }
  })

  it('hides both of two on one line', () => {
    for (const vendor of VENDORS) expect(seen(vendor, [`password: ${PASSWORD},token:${OTHER}`, `now ${OTHER}`]).shown[1]).toBe('now \u2039TOKEN_1\u203a')
  })

  it('does not hide an ordinary word that stood after one', () => {
    for (const vendor of VENDORS) expect(seen(vendor, [`password: ${PASSWORD};restart`, 'stop;restart']).shown).toEqual(['password: \u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a', 'stop;restart'])
  })
})

/** `text` with the values of `table` back in place of their placeholders. */
const restored = (text: string, table: PlaceholderTable): string => text.replace(/\u2039[A-Z_]+_\d+\u203a/g, (placeholder) => table.valueOf(placeholder) ?? placeholder)

/** Numbers of one seed, so a failure repeats (mulberry32). */
function numbers(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

describe('A password of a line NAME=value in the history of a Linked machine', () => {
  it.each([
    ['a command after ;', `export DB_PASSWORD=${PASSWORD}; ./run`, 'export DB_PASSWORD=\u2039PASSWORD_1\u203a; ./run'],
    ['a comma', `    password=${PASSWORD},`, '    password=\u2039PASSWORD_1\u203a,'],
    ['a bracket', `DB_PASSWORD=${PASSWORD})`, 'DB_PASSWORD=\u2039PASSWORD_1\u203a)'],
    ['the next assignment', `API_TOKEN=${PASSWORD};DB_HOST=db`, 'API_TOKEN=\u2039TOKEN_1\u203a\u2039TOKEN_2\u203a'],
    ['a command right after ;', `DB_PASSWORD=${PASSWORD};./run`, 'DB_PASSWORD=\u2039PASSWORD_1\u203a;./run'],
    ['a command after &&', `DB_PASSWORD=${PASSWORD}&&./run1`, 'DB_PASSWORD=\u2039PASSWORD_1\u203a&&./run1'],
    ['a tag', `DB_PASSWORD=${PASSWORD}>/`, 'DB_PASSWORD=\u2039PASSWORD_1\u203a>/'],
  ])('is hidden alone too after a message where %s follows it', (_what, message, shown) => {
    const type = shown.includes('TOKEN') ? 'TOKEN' : 'PASSWORD'
    const got = history(message, `login with ${PASSWORD} was refused`)
    expect(got.message).toBe(shown)
    expect(got.later).toBe(`login with \u2039${type}_1\u203a was refused`)
    expect(restored(got.message, got.table)).toBe(message)
  })

  it('is hidden with the mark in its middle, whole and by its first part', () => {
    for (const mark of [')', '&', ',', ';', '|', '}']) {
      const value = `${PASSWORD}${mark}${OTHER}`
      const got = history(`DB_PASSWORD=${value}`, `login with ${value} or ${PASSWORD} was refused`)
      expect(got.message).toBe('DB_PASSWORD=\u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a')
      expect(got.later).toBe('login with \u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a or \u2039PASSWORD_1\u203a was refused')
      expect(restored(got.message, got.table)).toBe(`DB_PASSWORD=${value}`)
    }
  })

  it('is hidden to its end where its last part is too short to be looked for', () => {
    const message = `DB_PASSWORD=${PASSWORD})x7`
    expect(history(message, `then ${PASSWORD}\n${message}\n`).later).toBe('then \u2039PASSWORD_1\u203a\nDB_PASSWORD=\u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a\n')
  })

  it('is not hidden twice where another value stands in the rest of the line', () => {
    for (const rest of [`;URL=redis://:${OTHER}@db`, `;define('DB_PASSWORD','${OTHER}')`]) {
      const message = `API_TOKEN=${PASSWORD}${rest}`
      const got = history(message, `login with ${PASSWORD} or ${OTHER} was refused`)
      expect(got.message).not.toContain(OTHER)
      expect(got.later).not.toContain(PASSWORD)
      expect(restored(got.message, got.table)).toBe(message)
    }
  })

  // HistoryMasker reads a text with a known value twice: as it is, and with the placeholders of its known values.
  it('does not keep a new password beside a known value open', () => {
    // As it is: `;DB_PASSWORD=` is a value of the table here, and with its placeholder no name stands before the new one.
    const names = history(`API_TOKEN=${PASSWORD};DB_PASSWORD=${OTHER}`, `x;DB_PASSWORD=${NEW}`)
    expect(Object.values(names.table.snapshot().values)).toContain(';DB_PASSWORD=')
    expect(names.later).not.toContain(NEW)
    // With the placeholders: the `&` of the known password ends the command before `-u`.
    const command = history(`DB_PASSWORD=${PASSWORD}&${OTHER}`, `curl -d x=${PASSWORD}&${OTHER} -u bob:${NEW} https://x.dev`)
    expect(command.later).toBe('curl -d x=\u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a -u bob:\u2039PASSWORD_3\u203a https://x.dev')
    // The rest of a password the agent wrote around a placeholder.
    expect(history('A=1', `DB_PASSWORD=\u2039WORD_1\u203a-${NEW}`).later).toBe('DB_PASSWORD=\u2039WORD_1\u203a\u2039PASSWORD_1\u203a')
    // In the rest of a line whose first part is known.
    expect(history(`DB_PASSWORD=${PASSWORD}`, `DB_PASSWORD=${PASSWORD};API_TOKEN=${NEW}`).later).not.toMatch(new RegExp(`${PASSWORD}|${NEW}`))
    for (const mark of [';', ')', '&']) {
      expect(history(`DB_PASSWORD=${PASSWORD}`, `DB_PASSWORD=${PASSWORD}${mark}${NEW}`).later).toBe('DB_PASSWORD=\u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a')
    }
  })

  // The two readings of a text may find one password in different bounds; the joined value alone must not be all the table gets.
  it.each<[string, (first: string, second: string) => string]>([
    ['between two other assignments', (first, second) => `API_TOKEN=${first};DB_PASSWORD=${second};A=1`],
    ['in a URL', (first, second) => `API_TOKEN=${first};URL=redis://:${second}@db`],
  ])('is hidden alone in the third text after a new one stood %s, as in the message before', (_where, line) => {
    const got = session(line(PASSWORD, OTHER), [line(THIRD, NEW), `login with ${NEW} was refused`, `then ${THIRD}`, line(THIRD, NEW)])
    const values = got.table.snapshot().values
    const place = (value: string): string => Object.keys(values).find((placeholder) => values[placeholder] === value) ?? 'none'
    expect(got.later[1]).toBe(`login with ${place(NEW)} was refused`)
    expect(got.later[2]).toBe(`then ${place(THIRD)}`)
    // One value keeps one placeholder: in the history, in a live event (the same masker) and in the next message.
    expect(got.later.join('\n')).not.toMatch(new RegExp(`${NEW}|${THIRD}`))
    expect(maskText(`DB_PASSWORD=${NEW}`, SETTINGS, got.table).text).toBe(`DB_PASSWORD=${place(NEW)}`)
    for (const [at, text] of [line(THIRD, NEW), `login with ${NEW} was refused`, `then ${THIRD}`, line(THIRD, NEW)].entries()) expect(restored(got.later[at] ?? '', got.table)).toBe(text)
    // The same texts again add nothing.
    const again = session('A=1', [line(THIRD, NEW), `login with ${NEW} was refused`], got.table)
    expect(again.table.snapshot().values).toEqual(values)
  })

  it('adds the finds inside a joined value to the table, and no other piece of it', () => {
    const line = (first: string, second: string): string => `API_TOKEN=${first};DB_PASSWORD=${second};A=1`
    const before = Object.values(session(line(PASSWORD, OTHER), []).table.snapshot().values)
    const after = Object.values(session(line(PASSWORD, OTHER), [line(THIRD, NEW)]).table.snapshot().values)
    expect(before).toEqual([PASSWORD, ';DB_PASSWORD=', OTHER, ';A=1'])
    expect(after.slice(before.length).sort()).toEqual([THIRD, NEW, `${NEW};A=1`].sort())
    // The rest of a password beside a known value is no value by itself.
    const known = new PlaceholderTable()
    known.placeholderFor('WORD', 'Acme')
    expect(Object.values(session('A=1', [`DB_PASSWORD=Acme-${NEW}`], known).table.snapshot().values)).toEqual(['Acme', `Acme-${NEW}`])
  })

  it('gets one placeholder with and without the mark after it', () => {
    for (const after of [';', ',', ')', '&', '|', '}', ']', ');', '\u2026', '>/']) {
      const text = `DB_PASSWORD=${PASSWORD}${after}\nDB_PASSWORD=${PASSWORD}\nA=1`
      expect(maskText(text, SETTINGS, new PlaceholderTable()).text).toBe(`DB_PASSWORD=\u2039PASSWORD_1\u203a${after}\nDB_PASSWORD=\u2039PASSWORD_1\u203a\nA=1`)
      const early = `DB_PASSWORD=T0)${PASSWORD}`
      if (after !== '>/') expect(maskText(`${early}${after}\n${early}`, SETTINGS, new PlaceholderTable()).text).toBe(`DB_PASSWORD=\u2039PASSWORD_1\u203a${after}\nDB_PASSWORD=\u2039PASSWORD_1\u203a`)
    }
  })
})

describe('What stands after a password in a message, in the history of a Linked machine (worfy-polish ticket 459)', () => {
  const RESTS = ['|production', ';restart', ',enabled', ';Uid=sa;Pwd=', ';PORT=5432']

  // What runs behind the password by a sure sign is no rest of it (worfy-polish ticket 618).
  it.each(['&&./run', ';reboot'])('%s, a command, stays in sight right after the password too, and is no value of the table', (command) => {
    const line = `DB_PASSWORD=${PASSWORD}${command}`
    const got = session(line, [line, `then ${PASSWORD}${command}`, `the job ${command} is up`])
    expect(got.later).toEqual([`DB_PASSWORD=\u2039PASSWORD_1\u203a${command}`, `then \u2039PASSWORD_1\u203a${command}`, `the job ${command} is up`])
    expect(Object.values(got.table.snapshot().values)).toEqual([PASSWORD])
  })

  it('a command that an earlier version put into the table stays hidden right behind its password alone', () => {
    const table = new PlaceholderTable()
    const first = table.placeholderFor('PASSWORD', PASSWORD)
    table.placeholderFor('PASSWORD', ';reboot', first)
    expect(session('A=1', [`then ${PASSWORD};reboot`, 'the job ;reboot is up'], table).later).toEqual(['then \u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a', 'the job ;reboot is up'])
  })

  // `rm` alone would be a command. What the table has whole, from a text with quotes, is the password in any text (worfy-polish ticket 618).
  it('a password with a command in it that the table has whole is hidden whole in every form', () => {
    const whole = `${PASSWORD}&rm&${OTHER}`
    const { later, table } = session(`DB_PASSWORD='${whole}'`, [`curl -u bob:${whole} https://x.dev`, `login with ${whole}`])
    expect(later).toEqual(['curl -u bob:\u2039PASSWORD_1\u203a https://x.dev', 'login with \u2039PASSWORD_1\u203a'])
    // In a message to the agent too, with a command behind it in sight.
    expect(maskText(`curl -u bob:${whole};rm -rf x`, SETTINGS, table).text).toBe('curl -u bob:\u2039PASSWORD_1\u203a;rm -rf x')
    expect(maskText(`tool --password ${whole}`, SETTINGS, table).text).toBe('tool --password \u2039PASSWORD_1\u203a')
    expect(maskText(`password: ${whole}`, SETTINGS, table).text).not.toContain('rm')
    // At the end of a sentence too.
    for (const end of ['.', ',', '. Then', ', then', '!', '?', ':', '...', '\u2026', '."', '.)']) expect(maskText(`curl -u bob:${whole}${end}`, SETTINGS, table).text, end).not.toContain('rm')
    // A text that only starts as the known one is another one.
    const short = new PlaceholderTable()
    short.placeholderFor('PASSWORD', `${PASSWORD};rm`)
    expect(maskText(`curl -u bob:${PASSWORD};rmdir x`, SETTINGS, short).text).toBe('curl -u bob:\u2039PASSWORD_2\u203a;rmdir x')
    // What the table has as the rest of a password alone ends no value.
    const rest = new PlaceholderTable()
    rest.placeholderFor('PASSWORD', ';reboot', rest.placeholderFor('PASSWORD', PASSWORD))
    expect(maskText('curl -u bob:;reboot', SETTINGS, rest).text).toBe('curl -u bob:;reboot')
  })

  it('a table of thousands of such passwords is asked in the time of one', () => {
    const text = `DB_PASSWORD=${PASSWORD}&rm&q;rm x\n`.repeat(3000)
    const spent = (count: number): number => {
      const table = new PlaceholderTable()
      for (let i = 0; i < count; i++) table.placeholderFor('PASSWORD', `${PASSWORD}&rm&${10_000 + i}`)
      maskText(text, SETTINGS, table)
      const before = process.threadCpuUsage()
      maskText(text, SETTINGS, table)
      const { user, system } = process.threadCpuUsage(before)
      return (user + system) / 1000
    }
    // About 30 ms on a Mac; asked one by one, 4000 take 330 ms and 30,000 seconds.
    expect(spent(30_000)).toBeLessThan(ms(200))
  })

  it.each(RESTS)('%s stays readable where it is text, and hidden right after the password', (rest) => {
    const line = `DB_PASSWORD=${PASSWORD}${rest}`
    const text = `the job ${rest} is up`
    const got = session(line, [text, `then ${PASSWORD}${rest}`, line, `then ${NEW} ${rest}`])
    expect(got.later).toEqual([text, 'then \u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a', 'DB_PASSWORD=\u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a', `then ${NEW} ${rest}`])
    // The table has it all the same: the message is read back whole.
    expect(restored(got.later[2] ?? '', got.table)).toBe(line)
  })

  it.each([
    ['a digit', '|prod7'],
    ['a number', ';5432'],
    ['capitals and small letters mixed', '|qWeRtYu'],
    ['16 characters', '|correcthorsebattery'],
    ['another mark before it', ')battery'],
    ['a word with a digit under a name', ';A=x7'],
    ['a word under the name of a secret', ';Uid=sa;Pwd=hunter'],
  ])('with %s it may be half a password: it is hidden anywhere, as before', (_what, rest) => {
    const { later } = session(`DB_PASSWORD=${PASSWORD}${rest}`, [`see ${rest} there`])
    expect(later).toEqual(['see \u2039PASSWORD_2\u203a there'])
  })

  it('is hidden behind a password that is a word itself, in another letter case too', () => {
    // `horse` is not looked for (reach), so nothing else says that the two are one password.
    const { later } = session('DB_PASSWORD=horse|battery', ['then horse|battery', 'then HORSE|battery', 'a mule|battery'])
    expect(later).toEqual(['then horse\u2039PASSWORD_2\u203a', 'then HORSE\u2039PASSWORD_2\u203a', 'a mule|battery'])
  })

  it('is hidden behind any secret the text has hidden, and not behind an own word', () => {
    const known = new PlaceholderTable()
    known.placeholderFor('WORD', 'Acme')
    const { later } = session(`DB_PASSWORD=${PASSWORD}|production`, [`curl -u bob:${NEW}|production https://example.com`, 'for Acme|production', 'for \u2039TOKEN_7\u203a|production'], known)
    expect(later[0]).not.toMatch(new RegExp(`${NEW}|production`))
    expect(later[1]).toBe('for \u2039WORD_1\u203a|production')
    expect(later[2]).toBe('for \u2039TOKEN_7\u203a\u2039PASSWORD_2\u203a')
  })

  it('is a value like any other once it is found by itself or hidden by hand', () => {
    const alone = session(`DB_PASSWORD=${PASSWORD}|production`, ['A=1', 'the job |production is up'])
    expect(alone.later[1]).toBe('the job |production is up')
    alone.table.placeholderFor('PASSWORD', '|production')
    expect(session('A=1', ['the job |production is up'], alone.table).later).toEqual(['the job \u2039PASSWORD_2\u203a is up'])

    // Found by itself first, it stays so when a password has it after it.
    const first = new PlaceholderTable()
    first.placeholderFor('PASSWORD', '|production')
    expect(session(`DB_PASSWORD=${PASSWORD}|production`, ['the job |production is up'], first).later).toEqual(['the job \u2039PASSWORD_1\u203a is up'])

    const byHand = session(`DB_PASSWORD=${PASSWORD}|production`, []).table
    expect(byHand.hide('|production')).toBe('\u2039PASSWORD_2\u203a')
    expect(session('A=1', ['the job |production is up'], byHand).later).toEqual(['the job \u2039PASSWORD_2\u203a is up'])
  })

  it('does not open a secret that stands in it', () => {
    // A word hidden by hand is looked for (reach).
    const byHand = new PlaceholderTable()
    byHand.hide('kestrel')
    const { later } = session(`DB_PASSWORD=${PASSWORD}|kestrel`, ['the job |kestrel is up', `then ${PASSWORD}|kestrel`], byHand)
    expect(later).toEqual(['the job |\u2039SECRET_1\u203a is up', 'then \u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a'])
  })

  it('does not come back as a value when a password in the history has it after it', () => {
    const { later, table } = session('A=1', [`API_TOKEN=${PASSWORD};DB_PASSWORD=${NEW}`, `see ;DB_PASSWORD= and ${NEW}`])
    expect(later).toEqual(['API_TOKEN=\u2039TOKEN_1\u203a\u2039TOKEN_2\u203a\u2039PASSWORD_1\u203a', 'see ;DB_PASSWORD= and \u2039PASSWORD_1\u203a'])
    expect(table.valueOf('\u2039TOKEN_2\u203a')).toBe(';DB_PASSWORD=')
  })

  it('goes on hiding a secret that is found only once the rest is out of the way', () => {
    // `Dm-)…;PORT=5432` whole reads as code; the detectors see the password when its rest has a placeholder.
    const odd = ['Dm-)N9;Ep', 'WJ]5'].join('%')
    const { later } = session(`DB_PASSWORD=${PASSWORD};PORT=5432`, [`password=${odd};PORT=5432`])
    expect(later[0]).not.toContain(odd)
  })

  it('leaves no password open that stood alone, whatever stood beside it: generated messages and histories', () => {
    const next = numbers(459)
    const pick = <T,>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
    const letters = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ'
    const password = (): string => Array.from({ length: 10 }, (_, at) => (at % 3 === 2 ? pick([...'23456789']) : pick([...letters]))).join('')
    const names = ['DB_PASSWORD', 'API_TOKEN', 'SQL_SECRET', 'DB_PASS']
    const rests = [...RESTS, '&&./run', ';reboot', '', ';DB_PASSWORD=', ')', '|DB_PASS=']
    for (let count = 0; count < 1500; count += 1) {
      const [first, second, third] = [password(), password(), password()]
      const line = (value: string): string => `${pick(names)}=${value}${pick(rests)}`
      const texts = [`login with ${first}${pick(rests)} or ${second}`, `${line(third)}\n${line(second)}`, `${pick(rests)} and ${third}${pick(rests)} beside x${first}`, `the job |production is up`]
      const got = session(`${line(first)}\n${line(second)}`, texts)
      const shown = got.later.join('\n')
      for (const value of [first, second, third]) expect(shown, `${count}: ${texts.join('\n')}`).not.toContain(value)
      expect(got.later.map((text) => restored(text, got.table))).toEqual(texts)
      expect(got.later[3]).toBe(texts[3])
    }
  })
})

describe('A password that is a word (worfy-polish ticket 459)', () => {
  const text = 'the kestrel is up, kestrels are not'

  it.each(['DB_PASS=kestrel', 'DB_PASSWORD=kestrel'])('of %s alone is hidden where it stands, and the word stays in other texts', (line) => {
    expect(session(line, [line, text]).later).toEqual([line.replace('kestrel', '\u2039PASSWORD_1\u203a'), text])
  })

  it('is not looked for when it was a key as well (worfy-polish ticket 512); a word with a hyphen is, in whatever order, under its one placeholder', () => {
    expect(session('DB_PASS=kestrel\nX_KEY=kestrel', [text]).later).toEqual([text])
    expect(session('DB_PASS=kestrel', ['X_KEY=kestrel', text]).later).toEqual(['X_KEY=\u2039PASSWORD_1\u203a', text])
    expect(session('X_KEY=kestrel\nDB_PASS=kestrel', [text]).later).toEqual([text])
    const hyphen = 'the red-kestrel is up'
    const shown = 'the \u2039PASSWORD_1\u203a is up'
    expect(session('DB_PASS=red-kestrel', [hyphen]).later).toEqual([hyphen])
    expect(session('DB_PASS=red-kestrel\nX_KEY=red-kestrel', [hyphen]).later).toEqual([shown])
    expect(session('DB_PASS=red-kestrel', ['X_KEY=red-kestrel', hyphen]).later).toEqual(['X_KEY=\u2039PASSWORD_1\u203a', shown])
    expect(session('X_KEY=red-kestrel\nDB_PASS=red-kestrel', [hyphen]).later).toEqual([shown.replace('PASSWORD', 'SECRET')])
  })

  it('is looked for once it is hidden by hand (SessionMasker.maskPiece), under its one placeholder', () => {
    const shown = 'the \u2039PASSWORD_1\u203a is up, kestrels are not'
    const byHand = session('DB_PASS=kestrel', []).table
    expect(byHand.hide('kestrel')).toBe('\u2039PASSWORD_1\u203a')
    expect(session('A=1', [text], byHand).later).toEqual([shown])
    // Another Session of the Node takes it over so.
    const next = session('DB_PASS=kestrel', []).table
    next.takeOver(byHand.snapshot())
    expect(session('A=1', [text], next).later).toEqual([shown])
  })
})

describe('A secret a longer value of the table overlaps (worfy-polish ticket 459)', () => {
  /** `line` by the table alone (Masking is off now), which has `values`. */
  const byTable = (line: string, values: readonly string[]): { later: string; table: PlaceholderTable } => {
    let table = new PlaceholderTable()
    for (const value of values) table.hide(value)
    const store = { table: () => PlaceholderTable.restore(table.snapshot()), saveTable: (_session: MaskedSession, next: PlaceholderTable) => void (table = next) }
    const masker = new HistoryMasker(store, SESSION, '/projects/demo', null)
    const later = masker.text(line)
    masker.save()
    return { later, table }
  }

  it.each([
    ['before it', `PASS=kestrel;${OTHER};URL=x`, [`kestrel;${OTHER}`, `;${OTHER};URL=x`]],
    ['after it', `see abcdefghijk;kestrel1 or`, ['abcdefghijk;', 'k;kestrel1']],
    ['on both sides', `see kestrel1;abcdefghijk;kestrel2 or`, ['kestrel1;a', ';abcdefghijk;', 'k;kestrel2']],
  ])('is hidden whole with it: its part %s does not stay open', (_where, line, values) => {
    const { later, table } = byTable(line, values)
    expect(later).toMatch(/^(?:PASS=|see )\u2039SECRET_\d\u203a(?: or)?$/)
    expect(restored(later, table)).toBe(line)
  })

  it('leaves two that only touch each other, and one inside another, with the placeholders they have', () => {
    expect(byTable('see kestrel1;kestrel22 or', ['kestrel1;', 'kestrel22']).later).toBe('see \u2039SECRET_1\u203a\u2039SECRET_2\u203a or')
    const inside = byTable('see kestrel1;kestrel22 or kestrel1', ['kestrel1', 'kestrel1;kestrel22'])
    expect(inside.later).toBe('see \u2039SECRET_2\u203a or \u2039SECRET_1\u203a')
    expect(Object.keys(inside.table.snapshot().values)).toHaveLength(2)
  })
})

describe('A value found inside one the table knows whole (worfy-polish ticket 459)', () => {
  it('goes into the table by itself: a later text has it alone', () => {
    const whole = `${PASSWORD}|DB_PASSWORD=${NEW}`
    let table = new PlaceholderTable()
    const store = { table: () => PlaceholderTable.restore(table.snapshot()), saveTable: (_session: MaskedSession, next: PlaceholderTable) => void (table = next) }
    const input = new HistoryMasker(store, SESSION, '/projects/demo', SETTINGS)
    expect(input.text(whole, 'password')).toBe('\u2039PASSWORD_1\u203a')
    input.save()
    const { later } = session('A=1', [`SQL_SECRET=${whole}`, `then ${PASSWORD}`, `then ${NEW}`], table)
    expect(later[0]).toBe('SQL_SECRET=\u2039PASSWORD_1\u203a')
    expect(later[1]).not.toContain(PASSWORD)
    expect(later[2]).not.toContain(NEW)
  })

  it('gets no second placeholder when the table knows it under another type', () => {
    const known = new PlaceholderTable()
    // The word was a password first, and is on the own word list now.
    known.placeholderFor('PASSWORD', 'Acme4you')
    const settings = { level: 'secrets', ownWords: ['Acme4you'] } as const
    const masker = new HistoryMasker({ table: () => PlaceholderTable.restore(known.snapshot()), saveTable: () => undefined }, SESSION, '/projects/demo', settings)
    expect(masker.text(`DB_PASSWORD=Acme4you-${NEW}`)).toBe('DB_PASSWORD=\u2039PASSWORD_2\u203a')
    expect(masker.text('for Acme4you')).toBe('for \u2039PASSWORD_1\u203a')
    expect(masker.values).toEqual(['Acme4you', `Acme4you-${NEW}`])
  })
})

describe('The key `pass` of an object the agent made (worfy-polish ticket 459)', () => {
  const masker = (): HistoryMasker => new HistoryMasker({ table: () => new PlaceholderTable(), saveTable: () => undefined }, SESSION, '/projects/demo', SETTINGS)
  const input = (value: unknown): unknown => maskedData(value, (text, name) => masker().text(text, name))

  it('hides a password under it, a long number included', () => {
    expect(input({ pass: PASSWORD })).toEqual({ pass: '\u2039PASSWORD_1\u203a' })
    expect(input({ pass: 48_151_623 })).toEqual({ pass: '\u2039PASSWORD_1\u203a' })
    expect(input({ DB_PASS: 4815 })).toEqual({ DB_PASS: '\u2039PASSWORD_1\u203a' })
  })

  it('leaves a count and a sentence', () => {
    const report = { pass: 1024, fail: 0, note: { pass: 'All the 12 tests are green' }, list: { pass: [3, 4] } }
    expect(input(report)).toEqual(report)
  })
})
