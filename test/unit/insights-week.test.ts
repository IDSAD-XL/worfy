// The numbers of a week (worfy-insights ticket 08) without a database: the names of the weeks, the form of the answer, promises.json and
// what the numbers of a promise speak for. The counting is in test/contract/insights-week.test.ts.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { promisesSchema, proposalOf, type Promised } from '../../insights-server/src/promises'
import { FEATURE_IDS } from '../../src/shared/insights/schema'
import { mondayOf, weekOf, weekSchema } from '../../src/shared/insights/week'

const root = join(import.meta.dirname, '../..')
const json = (path: string): unknown => JSON.parse(readFileSync(join(root, path), 'utf8'))

describe('a week', () => {
  it.each([
    // 2026 has 53 weeks, and the first days of 2027 are in the last of them.
    ['2026-12-27', '2026-W52'],
    ['2026-12-28', '2026-W53'],
    ['2027-01-03', '2026-W53'],
    ['2027-01-04', '2027-W01'],
    ['2027-02-21', '2027-W07'],
    ['2027-02-22', '2027-W08'],
    // The last days of a year can be in the first week of the next.
    ['2024-12-30', '2025-W01'],
    ['2023-01-01', '2022-W52'],
  ])('of %s is %s', (day, week) => {
    expect(weekOf(day)).toBe(week)
  })

  it('starts on its Monday, in each of 60 years', () => {
    for (let time = Date.UTC(2000, 0, 3); time < Date.UTC(2060, 0, 1); time += 7 * 86_400_000) {
      const monday = new Date(time).toISOString().slice(0, 10)
      expect(mondayOf(weekOf(monday))).toBe(monday)
      expect(weekOf(new Date(time + 6 * 86_400_000).toISOString().slice(0, 10))).toBe(weekOf(monday))
    }
  })

  it.each(['2027-W53', '2027-W00', '2027-W54', '2027-W7', '2027-07', '2027-W07 ', '0000-W01', 'W07', ''])('is not "%s"', (name) => {
    expect(mondayOf(name)).toBeUndefined()
  })
})

describe('the answer', () => {
  const sample = json('test/fixtures/insights/week.json') as Record<string, object>

  it('fits the invented week the tests and the variants of the page use', () => {
    const week = weekSchema.parse(sample)
    // The same, so the fixture has no field the schema does not know.
    expect(week).toEqual(sample)
    expect([...week.features.used.map(({ feature }) => feature), ...week.features.nobody].sort()).toEqual([...FEATURE_IDS].sort())
    expect(Math.max(...week.errors.top.map(({ template }) => template.length))).toBe(200)
  })

  it('of a newer server is read: what this worfy does not know is dropped, and a new Feature is a name', () => {
    const newer = { ...sample, spare: 1, server: { ...sample['server'], region: 'x', waits: ['mail'] }, features: { used: [{ feature: 'telepathy', installs: 2, days: 3 }], nobody: [] } }
    const week = weekSchema.parse(newer)
    expect(week).not.toHaveProperty('spare')
    expect(week.server).not.toHaveProperty('region')
    expect(week.server.waits).toEqual(['mail'])
    expect(week.features.used).toEqual([{ feature: 'telepathy', installs: 2 }])
  })
})

const feature: Promised = { id: 'worfy-jira', measure: 'feature', feature: 'jira', target: 6, released: '2027-01-11', build: 3600 }
const error: Promised = { id: 'worfy-sleep', measure: 'error', fingerprint: 'a1b2c3d4e5f60718', atMost: 2, released: '2027-01-11', build: 3600 }

describe('promises.json', () => {
  it('of the repository can be read', () => {
    expect(promisesSchema.parse(json('insights-server/promises.json'))).toEqual(json('insights-server/promises.json'))
  })

  it('takes both measures, and the promise the README shows', () => {
    expect(promisesSchema.parse([feature, error])).toEqual([feature, error])
    const readme = readFileSync(join(root, 'insights-server/README.md'), 'utf8')
    const shown = [...readme.matchAll(/^\{ "id": .*\}$/gm)].map(([line]) => JSON.parse(line) as unknown)
    expect(shown).toHaveLength(2)
    expect(promisesSchema.parse(shown)).toEqual(shown)
  })

  it.each([
    ['a Feature worfy does not count', [{ ...feature, feature: 'telepathy' }]],
    ['a word too many', [{ ...feature, note: 'x' }]],
    ['no target', [{ ...feature, target: 0 }]],
    ['the number of the other measure', [{ ...error, atMost: undefined, target: 2 }]],
    ['a day that is none', [{ ...feature, released: '2027-02-30' }]],
    ['one id twice', [feature, { ...error, id: feature.id }]],
    ['no list', feature],
  ])('is refused with %s', (_, value) => {
    expect(promisesSchema.safeParse(value).success).toBe(false)
  })
})

describe('the proposal', () => {
  it.each([
    [feature, 7, 6, 'NOT ENOUGH DATA'],
    [feature, 8, 6, 'KEEP'],
    [feature, 8, 7, 'KEEP'],
    [feature, 8, 5, 'REWORK'],
    [feature, 8, 3, 'REWORK'],
    [feature, 8, 2, 'REMOVE'],
    [feature, 0, 0, 'NOT ENOUGH DATA'],
    [{ ...feature, target: 5 }, 8, 3, 'REWORK'],
    [{ ...feature, target: 5 }, 8, 2, 'REMOVE'],
    [error, 7, 0, 'NOT ENOUGH DATA'],
    [error, 8, 0, 'KEEP'],
    [error, 8, 2, 'KEEP'],
    [error, 8, 3, 'REWORK'],
    [error, 8, 4, 'REWORK'],
    [error, 8, 5, 'REMOVE'],
    [{ ...error, atMost: 0 }, 8, 0, 'KEEP'],
    [{ ...error, atMost: 0 }, 8, 1, 'REMOVE'],
  ] as const)('for %o with %i active installations and %i is %s', (promise, active, got, proposal) => {
    expect(proposalOf(promise, { active, got })).toBe(proposal)
  })
})
