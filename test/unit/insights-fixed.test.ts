// Which fixed errors a person is told of (src/main/insights/fixed/, worfy-insights ticket 11): the choice over the answer of
// the server and the cases of this computer, the words, and what the count of the cases keeps.
import { existsSync, mkdtempSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pickFixed, type PickInput } from '../../src/main/insights/fixed/pick'
import { CASES_MAX, countCases, FIXED_FILE, markShown, readCases, type Case } from '../../src/main/insights/fixed/store'
import { answerSchema, type Answer } from '../../src/shared/insights/schema'
import { removeTestTree } from '../remove'

type Group = Answer['groups'][number]
const FINGERPRINT = 'a1b2c3d4e5f60718'
const print = (index: number): string => index.toString(16).padStart(16, '0')
/** As the server sends it (insights-server/src/store.ts, answerTo): without `tellUsers` when nobody wrote any. */
const group = (over: Partial<Group> = {}): Group => ({ fingerprint: FINGERPRINT, state: 'fixed', fixedIn: 3541, tellUsers: 'Autopilot no longer stops after sleep', ...over })
const one = (over: Partial<Case> = {}): Case => ({ fingerprint: FINGERPRINT, count: 3, lastBuild: 3490, lastDay: '2027-02-14', shown: null, ...over })
const pick = (over: Partial<PickInput> = {}) => pickFixed({ groups: [group()], cases: [one()], build: 3541, open: new Map(), ...over })

describe('what is shown', () => {
  it('in the build of the fix: the line of the spec, with the number of times', () => {
    expect(answerSchema.safeParse({ groups: [group()], diagnosis: 'off' }).success).toBe(true)
    expect(pick()?.lines).toEqual(['Fixed: Autopilot no longer stops after sleep. You hit this 3 times.'])
    expect(pick({ build: 4000 })?.lines).toHaveLength(1)
  })

  it('one case is «once»', () => {
    expect(pick({ cases: [one({ count: 1 })] })?.lines).toEqual(['Fixed: Autopilot no longer stops after sleep. You hit this once.'])
  })

  it.each([
    ['It works.', 'Fixed: It works. You hit this 3 times.'],
    ['It works!', 'Fixed: It works! You hit this 3 times.'],
    ['Does it work?', 'Fixed: Does it work? You hit this 3 times.'],
    ['  It works ', 'Fixed: It works. You hit this 3 times.'],
    ['x'.repeat(120), `Fixed: ${'x'.repeat(120)}. You hit this 3 times.`],
  ])('ends the sentence once: %j', (tellUsers, line) => {
    expect(pick({ groups: [group({ tellUsers })] })?.lines).toEqual([line])
  })

  it.each<[string, Partial<PickInput>]>([
    ['an older build than the one of the fix', { build: 3540 }],
    ['a build without a number', { build: null }],
    ['no case of this computer', { cases: [one({ fingerprint: 'c'.repeat(16) })] }],
    ['no words for the person', { groups: [group({ tellUsers: undefined })] }],
    ['empty words', { groups: [group({ tellUsers: '' })] }],
    ['words of spaces', { groups: [group({ tellUsers: '  ' })] }],
    ['a fix that was shown', { cases: [one({ shown: 3541 })] }],
    ['a last case in the build of the fix', { build: 3560, cases: [one({ lastBuild: 3541 })] }],
    ['a last case in a later build', { build: 3560, cases: [one({ lastBuild: 3550 })] }],
    ['a last case in a build without a number', { cases: [one({ lastBuild: null })] }],
    ['a case today in the build of the fix', { open: new Map([[FINGERPRINT, 3541]]) }],
    ['no build of the fix', { groups: [group({ fixedIn: undefined })] }],
    ['an error that is only known', { groups: [group({ state: 'known' })] }],
    ['a link', { groups: [group({ tellUsers: 'See https://example.com/a' })] }],
    ['a link without a scheme', { groups: [group({ tellUsers: 'See www.example.com' })] }],
    ['a link of Markdown', { groups: [group({ tellUsers: 'See [this](example.com)' })] }],
    ['a new line', { groups: [group({ tellUsers: 'It works\nDo this' })] }],
    ['a line separator', { groups: [group({ tellUsers: 'It works\u2028Do this' })] }],
    ['a control character', { groups: [group({ tellUsers: 'It works\u202enow' })] }],
    ['121 characters', { groups: [group({ tellUsers: 'x'.repeat(121) })] }],
  ])('nothing with %s', (_, over) => {
    expect(pick(over)).toBeNull()
  })

  it('a case today in an older build changes nothing, and a later fix of a shown error is told again', () => {
    expect(pick({ open: new Map([[FINGERPRINT, 3490]]) })?.lines).toHaveLength(1)
    expect(pick({ groups: [group({ fixedIn: 3550 })], build: 3550, cases: [one({ shown: 3541 })] })?.lines).toHaveLength(1)
  })

  it('three lines at most, the frequent errors first; the batch names the others too', () => {
    const counts = [2, 9, 1, 7, 5]
    const batch = pick({
      groups: counts.map((_, index) => group({ fingerprint: print(index), tellUsers: `Error ${index}` })),
      cases: counts.map((count, index) => one({ fingerprint: print(index), count })),
    })
    expect(batch?.lines).toEqual(['Fixed: Error 1. You hit this 9 times.', 'Fixed: Error 3. You hit this 7 times.', 'Fixed: Error 4. You hit this 5 times.'])
    expect(batch?.groups.map(({ fingerprint }) => fingerprint).sort()).toEqual(counts.map((_, index) => print(index)))
  })

  it('has an id that is another one for other lines, and the same whatever the order of the answer', () => {
    const groups = [group(), group({ fingerprint: print(1) })]
    const cases = [one(), one({ fingerprint: print(1) })]
    const { id } = pick({ groups, cases })!
    expect(pick({ groups: groups.toReversed(), cases: cases.toReversed() })?.id).toBe(id)
    expect(pick({ groups, cases: [one()] })?.id).not.toBe(id)
    expect(pick({ groups: [group({ fixedIn: 3500 }), groups[1]!], cases })?.id).not.toBe(id)
  })
})

describe('the count of the cases', () => {
  const NOW = Date.parse('2027-02-15T12:00:00.000Z')
  const DAY = 24 * 60 * 60_000
  let folder: string
  beforeEach(() => (folder = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-insights-fixed-')))))
  afterEach(() => removeTestTree(folder))
  const count = (day: string, groups: { fingerprint?: string; count?: number; firstBuild?: number | null; lastBuild?: number | null }[], { id = crypto.randomUUID() as string, now = NOW } = {}): string => {
    countCases(folder, { id, day, groups: groups.map((each) => ({ fingerprint: FINGERPRINT, count: 1, firstBuild: 3490, lastBuild: 3490, ...each })) }, now)
    return id
  }

  it('grows by day, once for each day, and keeps the highest build', () => {
    const id = count('2027-02-13', [{ count: 2, firstBuild: 3510, lastBuild: 3490 }])
    count('2027-02-13', [{ count: 2 }], { id })
    count('2027-02-14', [{ count: 3, firstBuild: null, lastBuild: null }])
    expect(readCases(folder)).toEqual([one({ count: 5, lastBuild: 3510 })])
  })

  it('without a build stays without one until a case has it', () => {
    count('2027-02-13', [{ firstBuild: null, lastBuild: null }])
    expect(readCases(folder)[0]?.lastBuild).toBeNull()
    count('2027-02-14', [{}])
    expect(readCases(folder)[0]?.lastBuild).toBe(3490)
  })

  it('forgets an error 90 days after its last case', () => {
    count('2026-11-16', [{ fingerprint: print(1) }, { fingerprint: print(2) }])
    count('2026-11-17', [{ fingerprint: print(2) }])
    count('2027-02-14', [{}])
    expect(readCases(folder).map(({ fingerprint }) => fingerprint).sort()).toEqual([print(2), FINGERPRINT])
  })

  it('has 500 errors at most: the old ones go first, of one day the rare ones', () => {
    count('2027-02-12', [{ fingerprint: print(9_001), count: 50 }])
    count('2027-02-13', [{ fingerprint: print(9_002), count: 1 }, { fingerprint: print(9_003), count: 2 }])
    count('2027-02-14', Array.from({ length: CASES_MAX - 1 }, (_, index) => ({ fingerprint: print(index) })))
    const kept = new Set(readCases(folder).map(({ fingerprint }) => fingerprint))
    expect([CASES_MAX, kept.size, kept.has(print(9_001)), kept.has(print(9_002)), kept.has(print(9_003))]).toEqual([500, 500, false, false, true])
  })

  it('keeps which fix was shown, also when the error comes again', () => {
    count('2027-02-13', [{}, { fingerprint: print(1) }])
    markShown(folder, [{ fingerprint: FINGERPRINT, fixedIn: 3541 }, { fingerprint: print(7), fixedIn: 3541 }])
    count('2027-02-14', [{}], { now: NOW + DAY })
    expect(readCases(folder).map(({ fingerprint, shown }) => [fingerprint, shown])).toEqual([
      [FINGERPRINT, 3541],
      [print(1), null],
    ])
  })

  it('makes no file for a day without errors, nor for a mark without a count', () => {
    count('2027-02-14', [])
    markShown(folder, [{ fingerprint: FINGERPRINT, fixedIn: 3541 }])
    expect(existsSync(join(folder, FIXED_FILE))).toBe(false)
  })

  it('has no text of an error, and is for the person alone to read', () => {
    count('2027-02-14', [{}])
    expect(Object.keys((JSON.parse(readFileSync(join(folder, FIXED_FILE), 'utf8')) as { errors: object[] }).errors[0]!).sort()).toEqual(['count', 'fingerprint', 'lastBuild', 'lastDay', 'shown'])
    if (process.platform !== 'win32') expect(statSync(join(folder, FIXED_FILE)).mode & 0o777).toBe(0o600)
  })
})
