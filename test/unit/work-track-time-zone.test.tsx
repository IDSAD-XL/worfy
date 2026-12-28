// The period of Work track across time zones (worfy-polish ticket 534): a window sends its period with its own IANA
// zone, and the Machine that reads the Project counts the end and the days of the period there, not in its own zone.
// The process is put in the zone of the window, then in that of the Machine (test/zone.ts).
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { limitsPeriod } from '../../src/renderer/canvas/badges/limits-share'
import { MonthAxis } from '../../src/renderer/work-track/MonthGrid'
import { periodOf } from '../../src/renderer/work-track/store'
import { ledgerScopeSchema } from '../../src/shared/ipc/ledger'
import { workPeriodSchema, type WorkTrackView } from '../../src/shared/ipc/work-track'
import type { Period, PeriodKind, WorkFact, WorkTrackInput } from '../../src/shared/work-track/facts'
import { buildSpans, periodBounds, periodDays, periodKey } from '../../src/shared/work-track/lanes'
import { summarize } from '../../src/shared/work-track/summary'
import { inZone } from '../zone'

afterEach(cleanup)

const HOUR = 3_600_000
const KYIV = 'Europe/Kyiv'
const LA = 'America/Los_Angeles'

/** The period a window in `zone` sends for the local date of its start, and its midnights as that window's own Date has them. */
const sent = (zone: string, kind: PeriodKind, year: number, month: number, day: number): { period: Period; midnights: number[] } =>
  inZone(zone, () => {
    const end = kind === 'month' ? new Date(year, month, day).getTime() : new Date(year, month - 1, day + (kind === 'day' ? 1 : 7)).getTime()
    const midnights: number[] = []
    for (let next = 0; midnights.length === 0 || midnights.at(-1)! < end; next++) midnights.push(new Date(year, month - 1, day + next).getTime())
    return { period: { kind, start: new Date(midnights[0]!).toISOString(), timeZone: zone }, midnights }
  })

describe('a period of a window, counted on a Machine of another time zone', () => {
  const ZONES = [KYIV, LA, 'Asia/Kolkata', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Australia/Lord_Howe', 'America/Havana', 'UTC']
  // Days the clocks change on: in Kyiv, in Los Angeles, at midnight itself in Havana, by half an hour on Lord Howe Island.
  const STARTS: [PeriodKind, number, number, number][] = [
    ['day', 2026, 12, 28],
    ['day', 2026, 3, 29],
    ['day', 2026, 10, 25],
    ['day', 2026, 3, 8],
    ['day', 2026, 11, 1],
    ['day', 2026, 4, 5],
    ['week', 2026, 12, 22],
    ['week', 2026, 3, 23],
    ['week', 2026, 3, 4],
    ['week', 2026, 10, 20],
    ['month', 2026, 12, 1],
    ['month', 2026, 3, 1],
    ['month', 2026, 10, 1],
    ['month', 2026, 11, 1],
  ]

  it.each(ZONES.flatMap((window) => ZONES.filter((machine) => machine !== window).map((machine) => [window, machine] as const)))('a window in %s, a Machine in %s: the end and every day are those of the window', (window, machine) => {
    for (const [kind, year, month, day] of STARTS) {
      const { period, midnights } = sent(window, kind, year, month, day)
      const read = inZone(machine, () => ({ bounds: periodBounds(period), days: periodDays(period) }))
      const what = `${kind} of ${year}-${month}-${day}`
      expect(read.bounds, what).toEqual({ start: midnights[0], end: midnights.at(-1) })
      expect(read.days, what).toEqual(midnights.slice(0, -1))
    }
  })

  it('a Day has 24 hours, 23 when the clocks of the window go forward and 25 when they go back, whatever the Machine’s do', () => {
    const hours = (day: number, month: number): number => {
      const { period } = sent(KYIV, 'day', 2026, month, day)
      return inZone(LA, () => (periodBounds(period).end - periodBounds(period).start) / HOUR)
    }
    // 28 December; 29 March and 25 October in Kyiv; 8 March and 1 November are the changes of Los Angeles.
    expect([hours(28, 12), hours(29, 3), hours(25, 10), hours(8, 3), hours(1, 11)]).toEqual([24, 23, 25, 24, 24])
  })

  it('a turn of the afternoon in Kyiv is in the Day of a window in Kyiv, summed in Los Angeles', () => {
    const { period } = sent(KYIV, 'day', 2026, 12, 28)
    const turn = { id: 't', kind: 'turn', source: 'transcript', start: '2026-12-28T12:00:00.000Z', end: '2026-12-28T13:00:00.000Z', session: 's', title: 'turn', outcome: null } satisfies WorkFact
    const input: WorkTrackInput = { period, now: '2026-12-28T14:00:00.000Z', facts: [turn], sessions: [], gaps: [] }
    expect(inZone(LA, () => buildSpans(input).map((span) => span.id))).toEqual(['t'])
  })

  it('the axis of a Month finds each of its 31 days in the summary made in Los Angeles', () => {
    const { period } = sent(KYIV, 'month', 2026, 12, 1)
    const merged = (day: number): WorkFact => ({ id: `pr-${day}`, kind: 'pr', source: 'github', start: new Date(Date.UTC(2026, 11, day, 9)).toISOString(), end: new Date(Date.UTC(2026, 11, day, 10)).toISOString(), session: null, title: `#${day}`, outcome: 'ok' })
    const input: WorkTrackInput = { period, now: '2027-01-02T12:00:00.000Z', facts: Array.from({ length: 31 }, (_, index) => merged(index + 1)), sessions: [], gaps: [] }
    const summary = inZone(LA, () => summarize(input))
    expect(summary.prsMerged).toBe(31)
    inZone(KYIV, () => {
      render(<MonthAxis view={{ summary } as unknown as WorkTrackView} days={periodDays(period)} />)
      const days = screen.getAllByTestId('work-track-month-day')
      expect(days.map((day) => day.querySelector('b')?.textContent)).toEqual(Array.from({ length: 31 }, (_, index) => String(index + 1)))
      expect(days.every((day) => day.querySelector('i')?.textContent?.endsWith('· 1'))).toBe(true)
    })
  })
})

describe('a build older than the zone of the period, or a zone it does not know', () => {
  const { period } = sent(KYIV, 'day', 2026, 12, 28)
  const old: Period = { kind: period.kind, start: period.start }
  /** What the end of the period was before the zone: the Machine's own next midnight. */
  const own = Date.parse('2026-12-28T08:00:00.000Z')

  it('the Machine counts a period with no zone in its own, as before', () => {
    expect(workPeriodSchema.parse(old)).toEqual(old)
    expect(inZone(LA, () => periodBounds(old).end)).toBe(own)
  })

  it('a window counts the answer of an older Machine, whose period names no zone, in its own', () => {
    expect(inZone(KYIV, () => periodBounds(old))).toEqual(inZone(KYIV, () => periodBounds(period)))
    expect(inZone(KYIV, () => periodDays(old))).toEqual(inZone(KYIV, () => periodDays(period)))
  })

  it.each(['Mars/Olympus_Mons', '', 'not a zone'])('the zone %j breaks neither the channel nor the count: the Machine’s own is taken', (timeZone) => {
    const asked = { ...old, timeZone }
    expect(workPeriodSchema.parse(asked)).toEqual(asked)
    expect(ledgerScopeSchema.parse({ kind: 'period', period: asked })).toEqual({ kind: 'period', period: asked })
    expect(inZone(LA, () => periodBounds(asked).end)).toBe(own)
    expect(inZone(LA, () => periodDays(asked))).toHaveLength(1)
  })
})

describe('what a window sends', () => {
  it.each(['day', 'week', 'month'] as const)('the %s of Work track names the zone of the window', (kind) => {
    for (const zone of [LA, 'Asia/Tokyo']) expect(inZone(zone, () => periodOf({ period: kind, day: null }).timeZone)).toBe(zone)
  })

  it('the period of the chips on the Canvas names it too, so it ends at a midnight of the window', () => {
    const now = Date.parse('2026-12-28T12:00:00Z')
    const period = inZone('Asia/Tokyo', () => limitsPeriod(now))
    expect(period.timeZone).toBe('Asia/Tokyo')
    // From 1 December to 1 January in Tokyo, nine hours ahead of UTC.
    expect(inZone(LA, () => new Date(periodBounds(period).end).toISOString())).toBe('2026-12-31T15:00:00.000Z')
  })

  it('periods of one start in two zones are kept apart: they may end at different moments', () => {
    // Midnight in Kyiv and in Cairo at once, and Cairo's clocks stay where Kyiv's go forward.
    const start = '2026-03-28T22:00:00.000Z'
    const [kyiv, cairo] = [KYIV, 'Africa/Cairo'].map((timeZone): Period => ({ kind: 'day', start, timeZone })) as [Period, Period]
    expect(periodBounds(cairo).end - periodBounds(kyiv).end).toBe(HOUR)
    expect(periodKey(kyiv)).not.toBe(periodKey(cairo))
  })
})
