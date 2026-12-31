// A long answer masked for a Linked machine in steps (worfy-polish ticket 619, src/main/agent/session/masked-records.ts): it
// is the answer one pass of one masker makes, also when the detectors add to the table in the middle of it and when the
// Session's own masker does; it is given out whole; what was masked is kept by its content, only as long as somebody asks.
// Every value is made up. The keys are put together when the test runs: scripts/check-personal.mjs would see a whole one.
import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MaskedRecords, STEP_MS } from '../../src/main/agent/session/masked-records'
import { HistoryMasker, historyMaskers, type HistoryMasking, type HistoryShape } from '../../src/main/agent/session/masking'
import { MaskingStore, type MaskedSession } from '../../src/main/masking/store'
import type { MaskingSettings } from '../../src/shared/masking/engine'
import { PlaceholderTable, type PlaceholderTableSnapshot } from '../../src/shared/masking/placeholders'
import { removeTestTree } from '../remove'
import { random } from './perf/heavy-user'

const SESSION: MaskedSession = { vendor: 'claude', id: 'session-619' }
const CWD = '/projects/demo'
const SHAPE: HistoryShape = { keep: new Set(['id']), limits: { note: 60 } }
/** A key of a GitHub token's form, made up, by its number. */
const keyOf = (n: number): string => `gh${'p'}_${`q7W8${n.toString(36).padStart(4, '0')}`.repeat(5).slice(0, 36)}`

interface Made {
  id: string
  text: string
  note?: string
}
const recordsOf = (texts: readonly string[]): Made[] => texts.map((text, n) => ({ id: `r${n}`, text }))

/** The Masking of one Project, its tables in memory. */
function bench(settings: () => MaskingSettings | null = () => ({ level: 'secrets' }), start = new PlaceholderTable()) {
  let table = PlaceholderTable.restore(start.snapshot())
  const deps: HistoryMasking = {
    settings,
    store: { table: () => PlaceholderTable.restore(table.snapshot()), saveTable: (_session, next) => void (table = PlaceholderTable.restore(next.snapshot())) },
  }
  return {
    deps,
    maskers: () => historyMaskers(deps, CWD),
    snapshot: () => table.snapshot(),
    /** What another reader or the Session's own masker does: reads the table, adds to it and saves it. */
    add: (change: (table: PlaceholderTable) => void) => {
      const next = PlaceholderTable.restore(table.snapshot())
      change(next)
      table = next
    },
  }
}
type Bench = ReturnType<typeof bench>

const inSteps = async (kept: MaskedRecords, b: Bench, records: readonly Made[]): Promise<Made[]> => (await kept.masked(SESSION, CWD, b.maskers, [{ records, shape: SHAPE }]))[0] as Made[]

/** `records` masked in one go by one masker, over a copy of the table of `b`. */
function onePass(b: Bench, records: readonly Made[], settings = b.deps.settings): { records: Made[]; table: PlaceholderTableSnapshot } {
  const alone = bench(() => settings(CWD) as MaskingSettings, PlaceholderTable.restore(b.snapshot()))
  const masker = alone.maskers()(SESSION)
  const masked = records.map((record) => masker.masked(record, SHAPE))
  masker.save()
  return { records: masked, table: alone.snapshot() }
}

/** Has the event loop take its turn before every record, and counts the turns. */
function turnAtEachRecord(): { turns: () => number; at: (turn: number, run: () => void) => void } {
  let now = 1_000
  vi.spyOn(performance, 'now').mockImplementation(() => (now += STEP_MS))
  let turns = 0
  const runs = new Map<number, () => void>()
  const turn = globalThis.setImmediate
  vi.spyOn(globalThis, 'setImmediate').mockImplementation(((run: () => void) =>
    turn(() => {
      turns += 1
      runs.get(turns)?.()
      run()
    })) as never)
  return { turns: () => turns, at: (each, run) => void runs.set(each, run) }
}

afterEach(() => vi.restoreAllMocks())

describe('a long answer masked in steps', () => {
  it('is the one a single pass makes, and leaves the same table, when the detectors find new values in the middle of it', async () => {
    const texts = Array.from({ length: 40 }, (_, n) => (n % 7 === 3 ? `Signed in with ${keyOf(n)} there` : n % 7 === 5 ? `Seen zz${keyOf(n - 2)}zz and ${keyOf(3)}` : `Nothing in ${n}`))
    const b = bench()
    const whole = onePass(b, recordsOf(texts))
    const steps = turnAtEachRecord()
    const masked = await inSteps(new MaskedRecords(), b, recordsOf(texts))
    expect(steps.turns()).toBeGreaterThan(30)
    expect(masked).toEqual(whole.records)
    expect(b.snapshot()).toEqual(whole.table)
    expect(masked[3]?.text).toBe('Signed in with ‹API_KEY_1› there')
  })

  it('masks its earlier parts again when the Session’s own masker adds a value in the middle, gives nothing before, and no placeholder stands for two values', async () => {
    const texts = ['Zorblax signs', `with ${keyOf(1)}`, 'nothing', 'more', `with ${keyOf(2)} for Zorblax`]
    const b = bench()
    const steps = turnAtEachRecord()
    let given = false
    // The first record is masked by now, and the key of the second one is in the table.
    steps.at(3, () => {
      expect(given).toBe(false)
      b.add((table) => {
        table.placeholderFor('API_KEY', keyOf(9))
        table.placeholderFor('NAME', 'Zorblax')
      })
    })
    const masked = await inSteps(new MaskedRecords(), b, recordsOf(texts)).finally(() => (given = true))
    expect(steps.turns()).toBeGreaterThan(5)
    expect(masked.map(({ text }) => text)).toEqual(['‹NAME_1› signs', 'with ‹API_KEY_1›', 'nothing', 'more', 'with ‹API_KEY_3› for ‹NAME_1›'])
    expect(b.snapshot().values).toEqual({ '‹API_KEY_1›': keyOf(1), '‹API_KEY_2›': keyOf(9), '‹NAME_1›': 'Zorblax', '‹API_KEY_3›': keyOf(2) })
    // A single pass over the table as it is now says the same.
    expect(onePass(b, recordsOf(texts)).records).toEqual(masked)
  })

  it('goes by the settings as they are when it is given out: an own word added in the middle is hidden in the part masked before', async () => {
    let ownWords: string[] = []
    const b = bench(() => ({ level: 'secrets', ownWords }))
    const steps = turnAtEachRecord()
    steps.at(3, () => (ownWords = ['Quuxly']))
    const masked = await inSteps(new MaskedRecords(), b, recordsOf(['Quuxly one', 'two', 'three', 'four']))
    expect(masked[0]?.text).toBe('‹WORD_1› one')
  })

  it('shows no text once the table cannot be read, also of the part masked before', async () => {
    const b = bench()
    const steps = turnAtEachRecord()
    const read = b.deps.store.table
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    steps.at(3, () => (b.deps.store.table = () => { throw new Error('made up') }))
    const masked = await inSteps(new MaskedRecords(), b, recordsOf(['one', 'two', 'three', 'four']))
    expect(new Set(masked.map(({ text }) => text)).size).toBe(1)
    expect(masked[0]?.text).toContain('Not shown here')
    b.deps.store.table = read
  })

  it('two answers of one Session asked for at once are made one after the other', async () => {
    const b = bench()
    turnAtEachRecord()
    const kept = new MaskedRecords()
    const texts = Array.from({ length: 12 }, (_, n) => `with ${keyOf(n % 5)}`)
    const [one, two] = await Promise.all([inSteps(kept, b, recordsOf(texts)), inSteps(kept, b, recordsOf(texts))])
    expect(one).toEqual(two)
    expect(Object.keys(b.snapshot().values)).toHaveLength(5)
  })
})

describe('what is kept of the masked records', () => {
  /** The texts masked by `run`. */
  async function textsOf(run: () => Promise<unknown>): Promise<number> {
    const text = vi.spyOn(HistoryMasker.prototype, 'text')
    await run()
    const { length } = text.mock.calls
    text.mockRestore()
    return length
  }

  it('is found by its content: the same records as new objects are not masked again, and give the same objects', async () => {
    const b = bench()
    const kept = new MaskedRecords()
    const records = recordsOf([`with ${keyOf(1)}`, 'two', 'three'])
    await inSteps(kept, b, records)
    const before = await inSteps(kept, b, records)
    let after: Made[] = []
    expect(await textsOf(async () => (after = await inSteps(kept, b, structuredClone(records))))).toBe(0)
    after.forEach((record, n) => expect(record).toBe(before[n]))
  })

  it('is what the last answer is made of, no more, and goes when nobody asks', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const b = bench()
      const kept = new MaskedRecords(60_000)
      await inSteps(kept, b, recordsOf(Array.from({ length: 50 }, (_, n) => `text ${n}`)))
      expect(kept.size).toBe(50)
      await inSteps(kept, b, recordsOf(Array.from({ length: 50 }, (_, n) => `other ${n}`)))
      expect(kept.size).toBe(50)
      vi.advanceTimersByTime(40_000)
      await inSteps(kept, b, recordsOf(['one']))
      vi.advanceTimersByTime(40_000)
      expect(kept.size).toBe(1)
      vi.advanceTimersByTime(20_000)
      expect(kept.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('goes whole when a value of the table changes how it is looked for: a word a person hides', async () => {
    const b = bench()
    const kept = new MaskedRecords()
    const records = recordsOf(['--password sunshine', 'the sunshine of May'])
    await inSteps(kept, b, records)
    expect((await inSteps(kept, b, records))[1]?.text).toBe('the sunshine of May')
    b.add((table) => void table.hide('sunshine'))
    expect((await inSteps(kept, b, records))[1]?.text).not.toContain('sunshine')
  })

  it('goes whole when what only followed a password is found by itself: it is hidden wherever it stands from then on', async () => {
    const b = bench()
    b.add((table) => void table.placeholderFor('SECRET', '|production', table.placeholderFor('PASSWORD', 'Kq9-xw7Lm')))
    const kept = new MaskedRecords()
    const records = recordsOf(['deploy x|production now'])
    expect((await inSteps(kept, b, records))[0]?.text).toBe('deploy x|production now')
    b.add((table) => void table.placeholderFor('SECRET', '|production'))
    expect((await inSteps(kept, b, records))[0]?.text).toBe('deploy x‹SECRET_1› now')
  })
})

describe('records kept while the table of the Session grows', () => {
  // The rule that spares a record under a grown table (HistoryMasker.meets) against masking all of them anew: values of each
  // type, in each spelling they are looked for in, put into the table by the detectors, by hand and by an own word list.
  const ROUNDS = 150
  const next = random(61_900)
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
  const VALUES: readonly [Parameters<PlaceholderTable['placeholderFor']>[0], readonly string[]][] = [
    ['EMAIL', ['anna.made-up@example.com', 'Anna.Made-Up@Example.com', 'anna.made-up%40example.com']],
    ['EMAIL', ['bob%40example.com', 'bob@example.com', 'BOB@example.com']],
    ['NAME', ['Zorblax Industries', 'zorblax  industries', 'Zorblax\nIndustries', 'ZORBLAX INDUSTRIES']],
    ['NAME', ['Zorblax', 'zorblax', 'ZORBLAX']],
    ['WORD', ['Quuxly', 'quuxly', 'QUUXLY']],
    ['WORD', ['\u039f\u0394\u039f\u03a3 made', '\u03bf\u03b4\u03bf\u03c2 made']],
    ['HOST', ['db-7.example.com', 'DB-7.example.com', 'https://db-7.example.com/x']],
    ['PHONE', ['+15550001234', '+1 555 000 1234', '1-555-000-1234']],
    ['CARD', ['4242424242424242', '4242 4242 4242 4242']],
    ['IBAN', ['GB33BUKB20201555555555', 'gb33 bukb 2020 1555 5555 55']],
    ['API_KEY', [keyOf(7), `zz${keyOf(7)}zz`, `KEY=${keyOf(7)}`]],
    ['PASSWORD', ['Kq9-xw7Lm', 'curl -u bob:Kq9-xw7Lm https://example.com', 'PASSWORD=Kq9-xw7Lm']],
    ['SECRET', ['sunshine', '--password sunshine', 'PASSWORD=sunshine;Kq9x']],
    ['SECRET', ['abcd', 'x abcd y', 'TOKEN=abcd|production']],
  ]
  const filler = ['the review', 'is green', '`src/main.ts:12`', 'PASSWORD=hunter2horse', 'and', '‹API_KEY_9›', 'token: Vq7Zx2Lm9Kp4', 'готово', 'curl -u ann:letmein99 https://example.com']
  const textOf = (): string => Array.from({ length: 1 + Math.floor(next() * 5) }, () => (next() < 0.45 ? pick(pick(VALUES)[1]) : pick(filler))).join(pick([' ', '\n', ', ', ';', '']))

  /** A table with its lists of placeholders in one order: they are sets. */
  const inOrder = ({ foreign, sought = [], byHand = [], ...rest }: PlaceholderTableSnapshot) => ({ ...rest, foreign: [...foreign].sort(), sought: [...sought].sort(), byHand: [...byHand].sort() })

  it('are masked as all of them masked anew, whatever came into the table since (random texts and tables, a fixed seed)', async () => {
    let spared = 0
    for (let round = 0; round < ROUNDS; round++) {
      const settings: MaskingSettings = { level: pick(['secrets', 'secretsContacts', 'allPersonal', 'off'] as const), ownWords: next() < 0.3 ? ['Quuxly'] : [] }
      const b = bench(() => settings)
      const kept = new MaskedRecords()
      let records: Made[] = Array.from({ length: 12 }, (_, n) => ({ id: `r${n}`, text: textOf(), note: textOf() }))
      for (let step = 0; step < 6; step++) {
        const whole = onePass(b, records)
        const masked = vi.spyOn(HistoryMasker.prototype, 'masked')
        const got = await inSteps(kept, b, structuredClone(records))
        spared += records.length - masked.mock.calls.length
        masked.mockRestore()
        expect(got, `round ${round}, step ${step}: ${JSON.stringify(records)} under ${JSON.stringify(b.snapshot())}`).toEqual(whole.records)
        expect(inOrder(b.snapshot())).toEqual(inOrder(whole.table))
        const [type, spellings] = pick(VALUES)
        const change = next()
        if (change < 0.5) b.add((table) => void table.placeholderFor(type, spellings[0]!))
        else if (change < 0.75) b.add((table) => void table.hide(pick(spellings)))
        if (next() < 0.5) records = records.with(Math.floor(next() * records.length), { id: 'new', text: textOf(), note: textOf() })
      }
    }
    // It is worth something: of the records asked for again, many were spared.
    expect(spared).toBeGreaterThan(ROUNDS * 5 * 12 * 0.4)
  })
})

describe('the store of the tables while an answer is masked in steps', () => {
  let base: string
  beforeAll(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-masked-records-')))
  })
  afterAll(() => removeTestTree(base))
  let files = 0
  let store: MaskingStore
  let writes = 0
  beforeEach(() => {
    writes = 0
    const entries = new Map<string, string>()
    store = new MaskingStore(join(base, `store-${(files += 1)}.json`), {
      secrets: {
        get: (key: string) => entries.get(key),
        set: (key: string, value: string) => void (writes++, entries.set(key, value)),
        delete: (key: string) => void entries.delete(key),
        keys: () => [...entries.keys()],
        update: (changes: Readonly<Record<string, string | undefined>>) => {
          writes += 1
          for (const [key, value] of Object.entries(changes)) if (value === undefined) entries.delete(key)
          else entries.set(key, value)
        },
      },
    })
  })

  it('is written once, at the end; whoever reads the table meanwhile finds the values masked so far', async () => {
    const deps: HistoryMasking = { settings: () => ({ level: 'secrets' }), store }
    const steps = turnAtEachRecord()
    let seen: string[] = []
    let writesThen = -1
    steps.at(5, () => {
      writesThen = writes
      seen = Object.values(store.table(SESSION).snapshot().values)
    })
    const records = recordsOf(Array.from({ length: 10 }, (_, n) => `with ${keyOf(n)}`))
    const [masked] = await new MaskedRecords().masked(SESSION, CWD, () => historyMaskers(deps, CWD), [{ records, shape: SHAPE }])
    expect(seen).toContain(keyOf(1))
    expect(writesThen).toBe(0)
    expect(writes).toBe(1)
    expect(Object.values(store.table(SESSION).snapshot().values)).toEqual(records.map((_, n) => keyOf(n)))
    expect(JSON.stringify(masked)).not.toContain('ghp')
  })
})
