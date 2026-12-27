// Masking of the texts of a Jira epic (worfy-jira tickets 15 and 03; src/main/jira/masking.ts) by itself: a value under a
// name that says it is one, and what a text full of values may ask of main. What reaches a model is tested through the
// IPC handlers in test/contract/jira-context.test.ts and jira-triage.test.ts. Every value is invented.
import { describe, expect, it, vi } from 'vitest'
import { JiraMasker, MAX_VALUES } from '../../src/main/jira/masking'
import type { JiraStore } from '../../src/main/jira/store'
import { DEFAULT_MASKING } from '../../src/shared/projects/action-templates'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'

vi.mock('electron', () => ({ app: { on: () => undefined, getAppPath: () => '' } }))

/** In two parts, as every made-up secret in the tests of Jira. */
const PASSWORD = ['Zx81', 'kQ7mP2vT'].join('-')
const masker = new JiraMasker('/projects/shop', () => ({ ...DEFAULT_MASKING, level: 'secretsContacts', mode: 'mask' }))

function kept(): { store: JiraStore; saved: () => number } {
  let saved = 0
  const store = { table: () => new PlaceholderTable(), saveTable: () => void (saved += 1) } as unknown as JiraStore
  return { store, saved: () => saved }
}
const mail = (n: number): string => `Ask person${n}@team${n}.example.com about it.\n`
/** `count` texts with `each` different addresses in every one. */
const texts = (count: number, each: number): string[] => Array.from({ length: count }, (_, at) => Array.from({ length: each }, (_line, n) => mail(at * each + n)).join(''))
const masked = <T>(value: T, check: () => void = () => undefined, { store } = kept()): Promise<T> => masker.masked(store, '1', value, [], check)

describe('a field whose name says that its text is a secret', () => {
  it('is hidden whole, and so is the same value where it stands bare', async () => {
    const { fields, comment } = await masked({ comment: `It was ${PASSWORD} before.`, fields: [{ name: 'Test account password', text: PASSWORD }, { name: 'Acceptance criteria', text: 'A header row.' }] })
    expect(fields).toEqual([{ name: 'Test account password', text: '‹PASSWORD_1›' }, { name: 'Acceptance criteria', text: 'A header row.' }])
    expect(comment).toBe('It was ‹PASSWORD_1› before.')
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
    [`more than ${MAX_VALUES} in all`, texts(201, 10), 'Masking cannot go over 2,010 different values to hide, and it takes 2,000 of one epic.'],
    ['too many in one text', texts(1, 501), 'characters with 501 values to hide.'],
    ['a text too long for so many', [texts(1, 400).join(''), 'The table keeps the widths. '.repeat(30_000)], 'Masking cannot go over a text of 840,000 characters.'],
  ])('%s: it refuses in words, and nothing is written', async (_name, value, words) => {
    const { store, saved } = kept()
    await expect(masked(value, undefined, { store, saved })).rejects.toThrow(words)
    expect(saved()).toBe(0)
  })

  it('500 in one text, and a text of two million characters without any, are masked', async () => {
    const [dense, long] = await masked([texts(1, 500).join(''), 'A plain line of the team.\n'.repeat(16_000)])
    expect(dense).not.toContain('@')
    expect(long).toHaveLength(416_000)
    expect(await masked('A plain line of the team.\n'.repeat(80_000))).toHaveLength(2_080_000)
  })
})
