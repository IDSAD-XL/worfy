// Masking of the texts of a Jira epic (worfy-jira tickets 15 and 03; src/main/jira/masking.ts) by itself: a value under a
// name that says it is one, and what a text full of values may ask of main. What reaches a model is tested through the
// IPC handlers in test/contract/jira-context.test.ts and jira-triage.test.ts. Every value is invented.
import { describe, expect, it, vi } from 'vitest'
import { JiraMasker, MAX_VALUES, type TextPath } from '../../src/main/jira/masking'
import type { JiraStore } from '../../src/main/jira/store'
import { DEFAULT_MASKING } from '../../src/shared/projects/action-templates'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { on: () => undefined, getAppPath: () => '' } }))

/** In two parts, as every made-up secret in the tests of Jira. */
const PASSWORD = ['Zx81', 'kQ7mP2vT'].join('-')
/** Like a password a person thinks up: no detector finds it by itself. */
const WORD = ['Kestrel', '81!'].join('')
const masker = new JiraMasker('/projects/shop', () => ({ ...DEFAULT_MASKING, level: 'secretsContacts', mode: 'mask' }))

function kept(table = new PlaceholderTable()): { store: JiraStore; saved: () => number } {
  let saved = 0
  const store = { table: () => table, saveTable: () => void (saved += 1) } as unknown as JiraStore
  return { store, saved: () => saved }
}
const mail = (n: number): string => `Ask person${n}@team${n}.example.com about it.\n`
/** `count` texts with `each` different addresses in every one. */
const texts = (count: number, each: number): string[] => Array.from({ length: count }, (_, at) => Array.from({ length: each }, (_line, n) => mail(at * each + n)).join(''))
/** A name no text had before, in this run or in a repeat of a test. */
let names = 0
const placeOf = (path: TextPath): { what: string; way: string } => ({ what: `the text ${path.join('/')}`, way: 'Shorten it' })
const masked = <T>(value: T, check: () => void = () => undefined, { store } = kept()): Promise<T> => masker.masked(store, '1', value, [], check, placeOf)

describe('two texts of one epic at the same moment', () => {
  /** As the disk: each reads a table of its own. */
  const onDisk = () => {
    let saved = new PlaceholderTable().snapshot()
    const store = { table: () => PlaceholderTable.restore(structuredClone(saved)), saveTable: (_id: string, table: PlaceholderTable) => void (saved = structuredClone(table.snapshot())) } as unknown as JiraStore
    return { store, values: () => saved.values }
  }

  it('give each value a placeholder of its own, and the table keeps both', async () => {
    const disk = onDisk()
    const both = await Promise.all([1, 2].map((n) => masked([mail(n)], undefined, disk as never)))
    expect(both.flat()).toEqual(['Ask ‹EMAIL_1› about it.\n', 'Ask ‹EMAIL_2› about it.\n'])
    expect(disk.values()).toEqual({ '‹EMAIL_1›': 'person1@team1.example.com', '‹EMAIL_2›': 'person2@team2.example.com' })
  })

  it('one that is stopped does not hold the next one', async () => {
    const disk = onDisk()
    const stopped = masked([mail(1)], () => {
      throw new Error('stopped')
    }, disk as never)
    const next = masked([mail(2)], undefined, disk as never)
    await expect(stopped).rejects.toThrow('stopped')
    expect(await next).toEqual(['Ask ‹EMAIL_1› about it.\n'])
  })
})

describe('a field whose name says that its text is a secret', () => {
  it('is hidden whole, and so is the same value where it stands bare', async () => {
    const { fields, comment } = await masked({ comment: `It was ${PASSWORD} before.`, fields: [{ name: 'Test account password', text: PASSWORD }, { name: 'Acceptance criteria', text: 'A header row.' }] })
    expect(fields).toEqual([{ name: 'Test account password', text: '‹PASSWORD_1›' }, { name: 'Acceptance criteria', text: 'A header row.' }])
    expect(comment).toBe('It was ‹PASSWORD_1› before.')
  })
})

describe('a text in such a field', () => {
  const field = async (text: string): Promise<string | undefined> => (await masked([{ name: 'Token', text }]))[0]?.text
  it.each([
    ['Zx81 kQ7m P2vT', true],
    ['correct horse battery staple', true],
    [`${PASSWORD}\n`, true],
    ['The token has to end after an hour.', false],
    ['It ends after an hour, and nobody renews it', false],
    ['One per person\nNo reuse', false],
    ['the export must ask for a new token every hour', false],
    // A word that looks like a password hides all of it, wherever it stands and whatever marks are around it.
    [`Two rules hold here.\nThe first one is “${WORD}”.\nIt ends after a day.`, true],
    ['It ends after 1234567890 seconds, as PROJ-1234 (and SHOP2024-1234) says.', false],
    ['It ends after a day, see https://shop.example.com/rules/2026a and [this](the Jira site/browse/PROJ-1234).', false],
    ['It has 16 bytes, sha256 is not asked for.', false],
  ])('%j is hidden whole: %s', async (text, hidden) => {
    expect(await field(text)).toEqual(hidden ? expect.stringMatching(/^‹\w+›$/u) : text)
  })

  it('100 000 marks inside one word do not hold main', async () => {
    const at = performance.now()
    await field(`a${'.'.repeat(100_000)}x`)
    expect(performance.now() - at).toBeLessThan(ms(200))
  })

  it('a password the detectors find in the prose is hidden there', async () => {
    expect(await field('Two rules hold here.\npassword: Kestrel-Hawk!\nIt ends after a day.')).toMatch(/^Two rules hold here\.\npassword: ‹\w+›\nIt ends after a day\.$/u)
  })
})

describe('a field whose name is in another language or of two words', () => {
  const field = async (name: string, text: string): Promise<string | undefined> => (await masked([{ name, text }]))[0]?.text
  const NAMES = [
    ['Пароль тестовой учётки', 'PASSWORD'],
    ['Тестовый пароль', 'PASSWORD'],
    ['Ключ доступа', 'SECRET'],
    ['Пароль користувача', 'PASSWORD'],
    ['Облікові дані', 'SECRET'],
    ['API key', 'SECRET'],
    ['Staging credentials', 'SECRET'],
    ['Access token (prod)', 'TOKEN'],
    ['Passwort', 'PASSWORD'],
    ['Datenbankpasswort', 'PASSWORD'],
    ['Zugangsdaten', 'SECRET'],
    ['Mot de passe', 'PASSWORD'],
    ["Jeton d'accès", 'TOKEN'],
    ['Contraseña', 'PASSWORD'],
    ['Contraseña'.normalize('NFD'), 'PASSWORD'],
    ['Clave de acceso', 'SECRET'],
    ['Hasło do bazy', 'PASSWORD'],
    ['Klucz API', 'SECRET'],
  ] as const
  it.each(NAMES)('%s: a value is hidden whole, and so is the same one where it stands bare; prose stays', async (name, type) => {
    expect(await field(name, PASSWORD)).toBe(`‹${type}_1›`)
    expect(await field(name, WORD)).toBe(`‹${type}_1›`)
    expect(await field(name, 'correct horse battery staple')).toBe(`‹${type}_1›`)
    expect((await masked([{ name: 'Comment', text: `It was ${PASSWORD} before.` }, { name, text: PASSWORD }]))[0]?.text).toBe(`It was ‹${type}_1› before.`)
    for (const prose of ['It has to end after an hour.', 'One per person\nNo reuse', 'It has 16 bytes, sha256 is not asked for.']) expect(await field(name, prose)).toBe(prose)
  })

  it.each(['Ключ', 'Schlüssel', 'Длина пароля', 'Clave', 'Summary'])('%s is no such name: the text is read as any other', async (name) => {
    expect(await field(name, WORD)).toBe(WORD)
  })

  it('two words joined by a full stop are hidden under the name of a password, a path of code is not', async () => {
    const words = ['horse', 'battery'].join('.')
    expect(await field('Test account password', words)).toBe('‹PASSWORD_1›')
    expect(await field('Пароль', words)).toBe('‹PASSWORD_1›')
    expect(await field('Test account password', 'config.password')).toBe('config.password')
  })
})

describe('many values', () => {
  it('other work gets its turn while they are looked for', async () => {
    let turns = 0
    let going = true
    let asked = 0
    const others = (): void => {
      turns += 1
      if (going) setImmediate(others)
    }
    const { store, saved } = kept()
    const work = masked(texts(150, 10), () => void (asked += 1), { store, saved })
    setImmediate(others)
    const answer = await work
    going = false
    expect(turns).toBeGreaterThan(0)
    // Whether to go on is asked at each turn, not at the end alone.
    expect(asked).toBeGreaterThan(1)
    expect(answer.join('')).not.toContain('@')
    expect(new Set(answer.join('').match(/‹EMAIL_\d+›/gu)).size).toBe(1500)
    expect(saved()).toBe(1)
  })

  it('many addresses in one text do not hold main at once: their patterns are made in turns before it is read', async () => {
    let asked = 0
    // Addresses of no other test here: the engine keeps the patterns of those.
    names += 1
    await masked(texts(1, 1000).map((text) => text.replaceAll('person', `someone${names}n`)), () => void (asked += 1))
    // Without that there are two: after the text, and before the table is written.
    expect(asked).toBeGreaterThan(3)
  })

  it('a Triage that was stopped meanwhile ends there, and no table is written', async () => {
    const { store, saved } = kept()
    let asked = 0
    const check = (): void => {
      asked += 1
      throw new Error('stopped')
    }
    await expect(masked(texts(150, 10), check, { store, saved })).rejects.toThrow('stopped')
    expect([asked, saved()]).toEqual([1, 0])
  })

  it.each<[string, string[], string]>([
    [`more than ${MAX_VALUES} in all`, [...texts(200, 10), texts(1, 2020).join('').split('\n').slice(2000, 2020).join('\n')], 'Masking found 2,020 different values to hide in this epic, and takes 2,000. The most of one text, 20, stand in the text 200. Shorten it, or choose another level of Masking'],
    ['too many in one text', ['A line.', ...texts(1, 1300)], 'Masking cannot go over the text 1: it has 1,300 different values to hide, in '],
    ['hundreds, ten times each', [texts(1, 500).join('').repeat(10)], 'it has 500 different values to hide in 5,000 places, in '],
    ['a text too long for so many', [texts(1, 400).join(''), 'The table keeps the widths. '.repeat(30_000)], 'Masking cannot go over the text 1: it has 840,000 characters. Shorten it, or choose another level of Masking'],
  ])('%s: it refuses in words, names the text, and nothing is written', async (_name, value, words) => {
    const { store, saved } = kept()
    await expect(masked(value, undefined, { store, saved })).rejects.toThrow(words)
    expect(saved()).toBe(0)
  })

  it.each<[string, string]>([
    ['300 people in three rows each', texts(1, 300).join('').repeat(3)],
    ['a catalogue of 520', texts(1, 520).join('')],
    ['1 000 in one list', texts(1, 1000).join('')],
    ['a log of 6 000 lines with 50 addresses', texts(1, 50).join('').repeat(120)],
    ['500 in 400 000 characters', texts(1, 500).join('') + 'A plain line of the team.\n'.repeat(15_000)],
    ['two million characters without any', 'A plain line of the team.\n'.repeat(80_000)],
  ])('%s: an ordinary page is masked', async (_name, text) => {
    const answer = await masked(text)
    expect(answer).not.toContain('@')
    expect(answer.split('\n')).toHaveLength(text.split('\n').length)
  })

  it('a table that earlier texts of the epic filled: it says that Unlink begins anew, before a long text is read and after it', async () => {
    const full = new PlaceholderTable()
    for (let n = 0; n < MAX_VALUES; n++) full.placeholderFor('EMAIL', `gone${n}@example.com`)
    const says = 'Unlink the epic and start work on it again: Masking then begins anew.'
    const one = kept(full)
    let asked = 0
    await expect(masked('A plain line of the team.\n'.repeat(8_000), () => void (asked += 1), one)).rejects.toThrow(`Masking keeps 2,000 values of this epic, also those of earlier texts, and looks for all of them. ${says}`)
    expect(asked).toBe(0)
    await expect(masked(texts(1, 5), undefined, one)).rejects.toThrow(`Masking keeps 2,005 values of this epic, also those of earlier texts, and looks for all of them. ${says}`)
    expect(one.saved()).toBe(0)
  })
})
