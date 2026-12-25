// The password of a line `NAME=value` in the history a Linked machine reads (HistoryMasker in
// src/main/agent/session/masking.ts): what stands after the value in a message must not keep the value out of the
// Session's table, or a later text shows it. The values are made up and put together when the test runs.
import { describe, expect, it } from 'vitest'
import { HistoryMasker } from '../../src/main/agent/session/masking'
import type { MaskedSession } from '../../src/main/masking/store'
import { maskText } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'

const PASSWORD = ['Tr0uKq', 'N9wXe2'].join('')
const OTHER = ['q7Wb', 'Zp4s'].join('')
const NEW = ['vH3k', 'Ye8m'].join('')
const SETTINGS = { level: 'secrets' } as const
const SESSION: MaskedSession = { vendor: 'claude', id: 'session-1' }

/** `message` as the model gets it, and `later`, a text of the same Session, as the Linked machine reads it. */
function history(message: string, later: string): { message: string; later: string; table: PlaceholderTable } {
  const table = new PlaceholderTable()
  const masked = maskText(message, SETTINGS, table).text
  const masker = new HistoryMasker({ table: () => PlaceholderTable.restore(table.snapshot()), saveTable: () => undefined }, SESSION, '/projects/demo', SETTINGS)
  return { message: masked, later: masker.text(later), table }
}

/** `text` with the values of `table` back in place of their placeholders. */
const restored = (text: string, table: PlaceholderTable): string => text.replace(/\u2039[A-Z_]+_\d+\u203a/g, (placeholder) => table.valueOf(placeholder) ?? placeholder)

describe('A password of a line NAME=value in the history of a Linked machine', () => {
  it.each([
    ['a command after ;', `export DB_PASSWORD=${PASSWORD}; ./run`, 'export DB_PASSWORD=\u2039PASSWORD_1\u203a; ./run'],
    ['a comma', `    password=${PASSWORD},`, '    password=\u2039PASSWORD_1\u203a,'],
    ['a bracket', `DB_PASSWORD=${PASSWORD})`, 'DB_PASSWORD=\u2039PASSWORD_1\u203a)'],
    ['the next assignment', `API_TOKEN=${PASSWORD};DB_HOST=db`, 'API_TOKEN=\u2039TOKEN_1\u203a\u2039TOKEN_2\u203a'],
    ['a command right after ;', `DB_PASSWORD=${PASSWORD};./run`, 'DB_PASSWORD=\u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a'],
    ['a command after &&', `DB_PASSWORD=${PASSWORD}&&./run1`, 'DB_PASSWORD=\u2039PASSWORD_1\u203a\u2039PASSWORD_2\u203a'],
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

  it('gets one placeholder with and without the mark after it', () => {
    for (const after of [';', ',', ')', '&', '|', '}', ']', ');', '\u2026', '>/']) {
      const text = `DB_PASSWORD=${PASSWORD}${after}\nDB_PASSWORD=${PASSWORD}\nA=1`
      expect(maskText(text, SETTINGS, new PlaceholderTable()).text).toBe(`DB_PASSWORD=\u2039PASSWORD_1\u203a${after}\nDB_PASSWORD=\u2039PASSWORD_1\u203a\nA=1`)
      const early = `DB_PASSWORD=T0)${PASSWORD}`
      if (after !== '>/') expect(maskText(`${early}${after}\n${early}`, SETTINGS, new PlaceholderTable()).text).toBe(`DB_PASSWORD=\u2039PASSWORD_1\u203a${after}\nDB_PASSWORD=\u2039PASSWORD_1\u203a`)
    }
  })
})
