// The recurrence rule of a Schedule (src/shared/schedules/recurrence.ts, worfy-schedules ticket 02): presets and
// fields, the subset of RRULE, the next dates in the rule's own IANA zone with the clock changes, "not more often
// than once an hour", the phrase and the RRULE text. Every expected date is a UTC instant, so the file reads the
// same in any zone of the machine.
import { describe, expect, it, vi } from 'vitest'
import {
  describeRule,
  formatRrule,
  nextOccurrences,
  parseRrule,
  parseRule,
  presetOfRule,
  ruleOfPreset,
  type RecurrencePreset,
  type RecurrenceResult,
  type RecurrenceRule,
} from '../../src/shared/schedules/recurrence'

const BERLIN = 'Europe/Berlin'
const NEW_YORK = 'America/New_York'
const TOO_OFTEN = 'More often than once an hour is not allowed'

function ruleIn(result: RecurrenceResult): RecurrenceRule {
  if (!result.ok) throw new Error(`refused: ${result.error}`)
  return result.rule
}

/** The rule of an RRULE text that starts at `start`, a wall time of `timeZone`. */
const rule = (text: string, start: string, timeZone = BERLIN): RecurrenceRule => ruleIn(parseRrule(text, { start, timeZone }))

/** The refusal of an RRULE text; the empty string when it was accepted. */
function refusal(text: string, start = '2026-11-30T07:40', timeZone = BERLIN): string {
  const result = parseRrule(text, { start, timeZone })
  return result.ok ? '' : result.error
}

/** The first `n` dates after `after` as UTC text without seconds; `after` defaults to long before any start here. */
const dates = (of: RecurrenceRule, n: number, after = '1960-01-01T00:00Z'): string[] => nextOccurrences(of, Date.parse(after), n).map((at) => new Date(at).toISOString().replace(':00.000Z', 'Z'))

const PRESETS: { preset: RecurrencePreset; rrule: string; phrase: string }[] = [
  { preset: { preset: 'once', date: '2026-11-30', time: '07:40', timeZone: BERLIN }, rrule: 'FREQ=DAILY;BYHOUR=7;BYMINUTE=40;COUNT=1', phrase: 'Once on 30 Nov 2026 at 07:40 (Europe/Berlin)' },
  { preset: { preset: 'hourly', date: '2026-11-30', time: '07:05', timeZone: BERLIN }, rrule: 'FREQ=HOURLY;BYMINUTE=5', phrase: 'Hourly at :05 (Europe/Berlin)' },
  { preset: { preset: 'daily', date: '2026-11-30', time: '00:00', timeZone: 'UTC' }, rrule: 'FREQ=DAILY;BYHOUR=0;BYMINUTE=0', phrase: 'Daily at 00:00 (UTC)' },
  { preset: { preset: 'weekdays', date: '2026-11-30', time: '07:40', timeZone: BERLIN }, rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=7;BYMINUTE=40', phrase: 'Weekdays at 07:40 (Europe/Berlin)' },
  { preset: { preset: 'weekly', days: ['MO', 'SA'], date: '2026-11-30', time: '07:40', timeZone: NEW_YORK }, rrule: 'FREQ=WEEKLY;BYDAY=MO,SA;BYHOUR=7;BYMINUTE=40', phrase: 'Weekly on Mon, Sat at 07:40 (America/New_York)' },
  { preset: { preset: 'monthly', day: 31, date: '2026-11-30', time: '23:59', timeZone: BERLIN }, rrule: 'FREQ=MONTHLY;BYMONTHDAY=31;BYHOUR=23;BYMINUTE=59', phrase: 'Monthly on day 31 at 23:59 (Europe/Berlin)' },
  { preset: { preset: 'custom', rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO', date: '2026-11-30', time: '07:40', timeZone: BERLIN }, rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO', phrase: 'Every 2 weeks on Mon at 07:40 (Europe/Berlin)' },
]

describe('presets', () => {
  for (const { preset, rrule, phrase } of PRESETS) {
    it(`${preset.preset}: fields to rule, rule to RRULE text, both back, and the phrase`, () => {
      const made = ruleIn(ruleOfPreset(preset))
      expect(made.start).toBe(`${preset.date}T${preset.time}`)
      expect(formatRrule(made)).toBe(rrule)
      expect(presetOfRule(made)).toEqual(preset)
      expect(parseRrule(rrule, { start: made.start, timeZone: made.timeZone })).toEqual({ ok: true, rule: made })
      expect(parseRule(JSON.parse(JSON.stringify(made)))).toEqual({ ok: true, rule: made })
      expect(describeRule(made)).toBe(phrase)
    })
  }

  it('Once runs one time, and has no date after it', () => {
    const once = ruleIn(ruleOfPreset({ preset: 'once', date: '2026-11-30', time: '07:40', timeZone: BERLIN }))
    expect(once.count).toBe(1)
    expect(dates(once, 3)).toEqual(['2026-11-30T06:40Z'])
    expect(dates(once, 3, '2026-11-30T06:40Z')).toEqual([])
  })

  it('a rule that leaves the time and the day to its start is the preset it amounts to', () => {
    expect(presetOfRule(rule('FREQ=DAILY', '2026-11-30T07:40'))).toMatchObject({ preset: 'daily', time: '07:40' })
    expect(presetOfRule(rule('FREQ=WEEKLY', '2026-12-01T07:40'))).toMatchObject({ preset: 'weekly', days: ['TU'] })
    expect(presetOfRule(rule('FREQ=MONTHLY', '2026-12-01T07:40'))).toMatchObject({ preset: 'monthly', day: 1 })
    expect(presetOfRule(rule('FREQ=WEEKLY;BYDAY=FR,MO,TU,WE,TH', '2026-12-01T07:40'))).toMatchObject({ preset: 'weekdays' })
  })

  it('a rule no preset gives the same dates of is Custom', () => {
    for (const text of ['FREQ=DAILY;COUNT=2', 'FREQ=DAILY;UNTIL=20261231', 'FREQ=DAILY;INTERVAL=2', 'FREQ=DAILY;BYHOUR=7,19', 'FREQ=DAILY;BYHOUR=6', 'FREQ=DAILY;BYDAY=MO', 'FREQ=HOURLY;BYHOUR=9', 'FREQ=HOURLY;BYMINUTE=5', 'FREQ=MONTHLY;BYDAY=MO', 'FREQ=MONTHLY;BYMONTHDAY=-1', 'FREQ=MONTHLY;BYMONTHDAY=1,15', 'FREQ=WEEKLY;COUNT=1']) {
      expect(presetOfRule(rule(text, '2026-11-30T07:40')), text).toEqual({ preset: 'custom', rrule: text, date: '2026-11-30', time: '07:40', timeZone: BERLIN })
    }
  })

  it('refuses fields of a preset that make no rule', () => {
    expect(ruleOfPreset({ preset: 'weekly', days: [], date: '2026-11-30', time: '07:40', timeZone: BERLIN })).toEqual({ ok: false, error: 'BYDAY needs at least one day' })
    expect(ruleOfPreset({ preset: 'monthly', day: 32, date: '2026-11-30', time: '07:40', timeZone: BERLIN })).toEqual({ ok: false, error: 'BYMONTHDAY takes 1 to 31, or -1 to -31 from the end of the month' })
    expect(ruleOfPreset({ preset: 'daily', date: '2026-02-30', time: '07:40', timeZone: BERLIN })).toEqual({ ok: false, error: 'The start needs a real date and time' })
    expect(ruleOfPreset({ preset: 'daily', date: '2026-11-30', time: '24:00', timeZone: BERLIN })).toEqual({ ok: false, error: 'The start needs a real date and time' })
  })
})

describe('refusals', () => {
  it('a rule that runs more often than once an hour', () => {
    expect(refusal('FREQ=MINUTELY')).toBe(TOO_OFTEN)
    expect(refusal('FREQ=SECONDLY;INTERVAL=7200')).toBe(TOO_OFTEN)
    expect(refusal('FREQ=HOURLY;BYMINUTE=0,30')).toBe(`${TOO_OFTEN}: BYMINUTE takes exactly one value`)
    expect(refusal('FREQ=DAILY;BYHOUR=7;BYMINUTE=40,40')).toBe(`${TOO_OFTEN}: BYMINUTE takes exactly one value`)
    expect(refusal('FREQ=HOURLY;INTERVAL=0')).toBe('INTERVAL takes a whole number from 1')
  })

  it('two dates less than an hour apart, when the half-hour clock change of a zone makes them', () => {
    // Lord Howe Island: 02:00 becomes 02:30 on 4 October 2026, so 02:15 moves to 02:45, 30 minutes before 03:15.
    expect(refusal('FREQ=HOURLY;BYMINUTE=15', '2026-09-25T00:15', 'Australia/Lord_Howe')).toBe(TOO_OFTEN)
    expect(refusal('FREQ=DAILY;BYHOUR=2,3;BYMINUTE=15', '2026-09-25T00:15', 'Australia/Lord_Howe')).toBe(TOO_OFTEN)
    // 01:45 and 02:45 both exist, with half an hour of clock between them.
    expect(refusal('FREQ=HOURLY;BYMINUTE=45', '2026-09-25T00:45', 'Australia/Lord_Howe')).toBe(TOO_OFTEN)
    // The check reads the first 500 dates (about 21 days of an hourly rule), so the change of October is out of sight in May.
    expect(refusal('FREQ=HOURLY;BYMINUTE=45', '2026-05-01T00:45', 'Australia/Lord_Howe')).toBe('')
    expect(refusal('FREQ=DAILY;BYHOUR=2,4;BYMINUTE=15', '2026-09-25T00:15', 'Australia/Lord_Howe')).toBe('')
    // The change is 459 dates after the first start, and 531 after the second.
    expect(refusal('FREQ=HOURLY', '2026-09-15T00:15', 'Australia/Lord_Howe')).toBe(TOO_OFTEN)
    expect(refusal('FREQ=HOURLY', '2026-09-12T00:15', 'Australia/Lord_Howe')).toBe('')
  })

  it('exactly one hour apart is allowed, across the clock changes too', () => {
    for (const zone of [BERLIN, NEW_YORK, 'Asia/Kolkata', 'Antarctica/Troll']) {
      for (const start of ['2026-03-01T00:30', '2026-10-20T00:30']) expect(refusal('FREQ=HOURLY', start, zone), `${zone} ${start}`).toBe('')
    }
    expect(refusal('FREQ=DAILY;BYHOUR=1,2,3,4', '2026-03-01T00:30')).toBe('')
  })

  it('everything outside the subset, by name', () => {
    expect(refusal('FREQ=YEARLY')).toBe('FREQ=YEARLY is not supported: use HOURLY, DAILY, WEEKLY or MONTHLY')
    expect(refusal('FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1')).toBe('BYSETPOS is not supported in a schedule')
    for (const part of ['BYWEEKNO=1', 'BYYEARDAY=1', 'BYMONTH=1', 'BYSECOND=0', 'EXDATE=20261130']) {
      expect(refusal(`FREQ=DAILY;${part}`)).toBe(`${part.split('=')[0]} is not supported in a schedule`)
    }
    expect(refusal('FREQ=WEEKLY;WKST=SU')).toBe('WKST is not supported in a schedule: weeks start on Monday')
  })

  it('a text that is no RRULE', () => {
    expect(refusal('')).toBe('Enter a rule, for example FREQ=WEEKLY;BYDAY=MO')
    expect(refusal('BYDAY=MO')).toBe('The rule needs FREQ: HOURLY, DAILY, WEEKLY or MONTHLY')
    expect(refusal('every monday')).toBe('A rule is made of NAME=VALUE parts joined by ";"')
    expect(refusal('FREQ=DAILY;')).toBe('A rule is made of NAME=VALUE parts joined by ";"')
    expect(refusal('FREQ=DAILY\nFREQ=WEEKLY')).toBe('A rule is made of NAME=VALUE parts joined by ";"')
    expect(refusal('FREQ=DAILY;BYHOUR=1;BYHOUR=2')).toBe('BYHOUR is named twice')
    expect(refusal(`FREQ=DAILY;BYHOUR=${'1,'.repeat(400)}1`)).toBe('The rule is too long')
  })

  it('a value a part does not take', () => {
    expect(refusal('FREQ=WEEKLY;BYDAY=XX')).toBe('BYDAY takes MO, TU, WE, TH, FR, SA, SU; in a monthly rule also 1MO or -1FR')
    expect(refusal('FREQ=MONTHLY;BYDAY=6MO')).toBe('BYDAY takes MO, TU, WE, TH, FR, SA, SU; in a monthly rule also 1MO or -1FR')
    expect(refusal('FREQ=WEEKLY;BYDAY=1MO')).toBe('A numbered day such as 1MO works only with FREQ=MONTHLY')
    expect(refusal('FREQ=WEEKLY;BYMONTHDAY=1')).toBe('BYMONTHDAY does not work with FREQ=WEEKLY')
    for (const value of ['0', '32', '-32', 'x', '']) expect(refusal(`FREQ=MONTHLY;BYMONTHDAY=${value}`)).toBe('BYMONTHDAY takes 1 to 31, or -1 to -31 from the end of the month')
    for (const value of ['24', '-1', '7.5']) expect(refusal(`FREQ=DAILY;BYHOUR=${value}`)).toBe('BYHOUR takes 0 to 23')
    for (const value of ['60', '-1', '']) expect(refusal(`FREQ=DAILY;BYMINUTE=${value}`)).toBe('BYMINUTE takes 0 to 59')
    for (const value of ['0', '-1', '1.5', '1e3', '9999999999999999999']) expect(refusal(`FREQ=DAILY;COUNT=${value}`)).toBe('COUNT takes a whole number from 1')
    expect(refusal('FREQ=DAILY;BYHOUR=7,7')).toBe('BYHOUR names a value twice')
    expect(refusal('FREQ=MONTHLY;BYMONTHDAY=1,01')).toBe('BYMONTHDAY names a value twice')
    expect(refusal('FREQ=WEEKLY;BYDAY=MO,MO')).toBe('BYDAY names a value twice')
  })

  it('UNTIL that is no date, and COUNT with UNTIL', () => {
    for (const value of ['20260230', '20261130T250000', '20261130T0740', '2026-11-30', 'x']) expect(refusal(`FREQ=DAILY;UNTIL=${value}`)).toBe('UNTIL takes a real date, for example 20261231 or 20261231T225900Z')
    expect(refusal('FREQ=DAILY;COUNT=3;UNTIL=20261231')).toBe('A rule ends by COUNT or by UNTIL, not by both')
  })

  it('a zone that is not an IANA zone, and a start that is no wall time', () => {
    for (const zone of ['Europe/Nowhere', '', '+02:00', 'Berlin time']) expect(refusal('FREQ=DAILY', '2026-11-30T07:40', zone)).toBe('The time zone needs an IANA name, for example Europe/Berlin')
    for (const start of ['2026-02-29T07:40', '2026-11-30', '2026-11-30T07:40Z', '2026-11-30T07:60', '1969-12-31T07:40', '2026-11-30 07:40']) expect(refusal('FREQ=DAILY', start)).toBe('The start needs a real date and time')
    expect(refusal('FREQ=DAILY', '2028-02-29T07:40')).toBe('')
  })

  it('fields that did not come from a text, with a text for the person', () => {
    const good = { freq: 'DAILY', byHour: [7], byMinute: 40, start: '2026-11-30T07:40', timeZone: BERLIN }
    const error = (input: unknown): string => {
      const result = parseRule(input)
      return result.ok ? '' : result.error
    }
    expect(parseRule(good)).toEqual({ ok: true, rule: { ...good, interval: 1 } })
    expect(error({ ...good, byMinute: [0, 30] })).toBe(`${TOO_OFTEN}: BYMINUTE takes exactly one value`)
    expect(error({ ...good, bySetPos: 1 })).toBe('bySetPos is not supported in a schedule')
    expect(error({ ...good, freq: 'MINUTELY' })).toBe(TOO_OFTEN)
    expect(error({ ...good, freq: undefined })).toBe('The rule needs FREQ: HOURLY, DAILY, WEEKLY or MONTHLY')
    expect(error({ ...good, freq: 7 })).toBe('The rule needs FREQ: HOURLY, DAILY, WEEKLY or MONTHLY')
    expect(error({ ...good, timeZone: 'Europe/Nowhere' })).toBe('The time zone needs an IANA name, for example Europe/Berlin')
    expect(error({ ...good, timeZone: undefined })).toBe('The time zone needs an IANA name, for example Europe/Berlin')
    expect(error({ ...good, start: undefined })).toBe('The start needs a real date and time')
    expect(error({ ...good, byHour: 7 })).toBe('BYHOUR takes 0 to 23')
    expect(error({ ...good, byHour: [] })).toBe('BYHOUR takes 0 to 23')
    expect(error({ ...good, byMonthDay: [1.5] })).toBe('BYMONTHDAY takes 1 to 31, or -1 to -31 from the end of the month')
    expect(error({ ...good, until: 'soon' })).toBe('UNTIL takes a real date, for example 20261231 or 20261231T225900Z')
    expect(error(null)).toBe('The rule cannot be read')
    expect(error('FREQ=DAILY')).toBe('The rule cannot be read')
  })
})

describe('the next dates', () => {
  it('Weekdays: three dates, over a weekend', () => {
    const weekdays = ruleIn(ruleOfPreset({ preset: 'weekdays', date: '2026-11-01', time: '07:40', timeZone: BERLIN }))
    expect(dates(weekdays, 3, '2026-11-27T06:39Z')).toEqual(['2026-11-27T06:40Z', '2026-11-30T06:40Z', '2026-12-01T06:40Z'])
    expect(dates(weekdays, 1)).toEqual(['2026-11-02T06:40Z'])
  })

  it('are after `after`, not at it, and as many as asked', () => {
    const daily = rule('FREQ=DAILY', '2026-11-30T07:40')
    expect(dates(daily, 2, '2026-11-30T06:40Z')).toEqual(['2026-12-01T06:40Z', '2026-12-02T06:40Z'])
    expect(nextOccurrences(daily, Date.parse('2026-11-30T06:40Z') - 1, 1)).toEqual([Date.parse('2026-11-30T06:40Z')])
    expect(dates(daily, 0)).toEqual([])
  })

  it('`after` at the end of what a Date holds, or no moment at all, has no dates after it', () => {
    const lastDate = 8.64e15
    const horizon = 100 * 366 * 86_400_000
    const friday13 = rule('FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', '2026-11-30T07:40')
    for (const after of [lastDate - horizon - 86_400_000, lastDate - horizon, lastDate - horizon / 2, lastDate - 1, lastDate, 1e300, Infinity, Number.NaN]) {
      for (const of of [rule('FREQ=HOURLY', '2026-11-30T07:40'), friday13]) expect(nextOccurrences(of, after, 2000), String(after)).toEqual([])
    }
    // Just before that the search goes to its end: about 172 Fridays the 13th in a hundred years.
    expect(nextOccurrences(friday13, lastDate - horizon - 15 * 86_400_000, 2000).length).toBeGreaterThan(160)
    expect(nextOccurrences(friday13, -Infinity, 1)).toEqual([Date.parse('2027-08-13T05:40Z')])
    expect(nextOccurrences(friday13, -lastDate, 1)).toEqual([Date.parse('2027-08-13T05:40Z')])
  })

  it('Monthly on the 31st leaves out the months without one', () => {
    const monthly = ruleIn(ruleOfPreset({ preset: 'monthly', day: 31, date: '2026-01-01', time: '09:00', timeZone: BERLIN }))
    expect(dates(monthly, 7)).toEqual(['2026-01-31T08:00Z', '2026-03-31T07:00Z', '2026-05-31T07:00Z', '2026-07-31T07:00Z', '2026-08-31T07:00Z', '2026-10-31T08:00Z', '2026-12-31T08:00Z'])
  })

  it('Monthly on the last day, on the 29th of February, on numbered days and on a Friday the 13th', () => {
    expect(dates(rule('FREQ=MONTHLY;BYMONTHDAY=-1', '2026-01-31T12:00', 'UTC'), 3)).toEqual(['2026-01-31T12:00Z', '2026-02-28T12:00Z', '2026-03-31T12:00Z'])
    expect(dates(rule('FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=29', '2026-02-01T12:00', 'UTC'), 2)).toEqual(['2028-02-29T12:00Z', '2032-02-29T12:00Z'])
    expect(dates(rule('FREQ=MONTHLY;BYDAY=1MO,-1FR', '2026-11-01T12:00', 'UTC'), 4)).toEqual(['2026-11-02T12:00Z', '2026-11-27T12:00Z', '2026-12-07T12:00Z', '2026-12-25T12:00Z'])
    // The last Friday is the last day of July, and the last day but one counts from the end of each month.
    expect(dates(rule('FREQ=MONTHLY;BYDAY=-1FR', '2026-07-01T12:00', 'UTC'), 2)).toEqual(['2026-07-31T12:00Z', '2026-08-28T12:00Z'])
    expect(dates(rule('FREQ=MONTHLY;BYMONTHDAY=-2', '2026-01-01T12:00', 'UTC'), 2)).toEqual(['2026-01-30T12:00Z', '2026-02-27T12:00Z'])
    expect(dates(rule('FREQ=MONTHLY;BYDAY=5SU', '2026-11-01T12:00', 'UTC'), 2)).toEqual(['2026-11-29T12:00Z', '2027-01-31T12:00Z'])
    expect(dates(rule('FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', '2026-01-01T12:00', 'UTC'), 3)).toEqual(['2026-02-13T12:00Z', '2026-03-13T12:00Z', '2026-11-13T12:00Z'])
  })

  it('COUNT counts from the start, not from `after`', () => {
    const five = rule('FREQ=DAILY;COUNT=5', '2026-11-30T07:40', 'UTC')
    expect(dates(five, 9, '2026-12-02T12:00Z')).toEqual(['2026-12-03T07:40Z', '2026-12-04T07:40Z'])
    expect(dates(five, 9, '2026-12-04T07:40Z')).toEqual([])
    expect(dates(five, 9, '2036-01-01T00:00Z')).toEqual([])
  })

  it('a start the rule does not hold is not a date and does not count', () => {
    expect(dates(rule('FREQ=WEEKLY;BYDAY=MO;COUNT=2', '2026-12-01T07:40', 'UTC'), 9)).toEqual(['2026-12-07T07:40Z', '2026-12-14T07:40Z'])
    expect(dates(rule('FREQ=DAILY;BYHOUR=7;BYMINUTE=0', '2026-11-30T07:40', 'UTC'), 1)).toEqual(['2026-12-01T07:00Z'])
  })

  it('UNTIL is included: a whole day of the zone, a wall time, or an instant', () => {
    const until = (value: string): string[] => dates(rule(`FREQ=DAILY;UNTIL=${value}`, '2026-11-29T23:30', BERLIN), 9)
    expect(until('20261130')).toEqual(['2026-11-29T22:30Z', '2026-11-30T22:30Z'])
    expect(until('20261130T233000')).toEqual(['2026-11-29T22:30Z', '2026-11-30T22:30Z'])
    expect(until('20261130T232959')).toEqual(['2026-11-29T22:30Z'])
    expect(until('20261130T223000Z')).toEqual(['2026-11-29T22:30Z', '2026-11-30T22:30Z'])
    expect(until('20261130T222959Z')).toEqual(['2026-11-29T22:30Z'])
    expect(until('20261128')).toEqual([])
  })

  it('INTERVAL is anchored at the start, whatever `after` is', () => {
    expect(dates(rule('FREQ=HOURLY;INTERVAL=7', '2026-11-30T05:00', 'UTC'), 3, '2026-11-30T20:00Z')).toEqual(['2026-12-01T02:00Z', '2026-12-01T09:00Z', '2026-12-01T16:00Z'])
    expect(dates(rule('FREQ=DAILY;INTERVAL=3', '2026-11-30T07:40', 'UTC'), 2, '2026-12-10T00:00Z')).toEqual(['2026-12-12T07:40Z', '2026-12-15T07:40Z'])
    expect(dates(rule('FREQ=MONTHLY;INTERVAL=5;BYMONTHDAY=1', '2026-11-30T07:40', 'UTC'), 2)).toEqual(['2027-04-01T07:40Z', '2027-09-01T07:40Z'])
    const everySecondWeek = rule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU', '2026-12-02T07:40', 'UTC')
    expect(dates(everySecondWeek, 4)).toEqual(['2026-12-06T07:40Z', '2026-12-14T07:40Z', '2026-12-20T07:40Z', '2026-12-28T07:40Z'])
    expect(dates(everySecondWeek, 2, '2027-01-03T00:00Z')).toEqual(['2027-01-03T07:40Z', '2027-01-11T07:40Z'])
  })

  it('weeks start on Monday, as RFC 5545 says without WKST', () => {
    // The example of RFC 5545 for WKST, the Monday half: FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU from 5 August 1997.
    expect(dates(rule('FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU', '1997-08-05T09:00', NEW_YORK), 9)).toEqual(['1997-08-05T13:00Z', '1997-08-10T13:00Z', '1997-08-19T13:00Z', '1997-08-24T13:00Z'])
  })

  it('BYHOUR and BYDAY narrow an hourly rule', () => {
    expect(dates(rule('FREQ=HOURLY;BYHOUR=9,17;BYDAY=MO,FR', '2026-11-30T10:15', 'UTC'), 3)).toEqual(['2026-11-30T17:15Z', '2026-12-04T09:15Z', '2026-12-04T17:15Z'])
  })

  it('a rule that never comes gives no dates and ends', () => {
    const none: [string, string][] = [
      ['FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=31', '2026-04-01T07:40'],
      ['FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=30', '2026-02-01T07:40'],
      ['FREQ=DAILY;INTERVAL=7;BYDAY=TU', '2026-11-30T07:40'],
      ['FREQ=HOURLY;INTERVAL=2;BYHOUR=1,3,5', '2026-11-30T00:40'],
      ['FREQ=HOURLY;INTERVAL=24;BYHOUR=1', '2026-11-30T00:40'],
      ['FREQ=MONTHLY;BYDAY=5MO;BYMONTHDAY=1', '2026-11-30T00:40'],
      ['FREQ=DAILY;UNTIL=20200101', '2026-11-30T07:40'],
      ['FREQ=DAILY;INTERVAL=999999999;BYDAY=TU', '2026-11-30T07:40'],
    ]
    for (const [text, start] of none) {
      expect(dates(rule(text, start), 3), text).toEqual([])
      expect(dates(rule(text, start), 3, '2090-01-01T00:00Z'), text).toEqual([])
    }
    expect(dates(rule('FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=31;COUNT=3', '2026-04-01T07:40'), 3)).toEqual([])
  })

  it('a rule that started years ago asks Intl only a few times', () => {
    const hourly = rule('FREQ=HOURLY', '1990-01-01T00:00', 'Europe/Paris')
    const counted = rule('FREQ=DAILY;COUNT=20000', '1990-01-01T00:00', 'Europe/Madrid')
    const asked = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
    try {
      expect(dates(hourly, 3, '2026-12-01T00:30Z')).toEqual(['2026-12-01T01:00Z', '2026-12-01T02:00Z', '2026-12-01T03:00Z'])
      expect(asked.mock.calls.length).toBeLessThan(20)
      // 37 years are about 1,930 weeks and 74 clock changes: far fewer questions than 13,000 dates.
      expect(dates(counted, 1, '2026-12-01T00:30Z')).toEqual(['2026-12-01T23:00Z'])
      expect(asked.mock.calls.length).toBeLessThan(6000)
    } finally {
      asked.mockRestore()
    }
  })
})

describe('clock changes', () => {
  it('forward: a wall time the clocks skip moves one hour forward', () => {
    expect(dates(rule('FREQ=DAILY', '2026-03-28T02:30', BERLIN), 3)).toEqual(['2026-03-28T01:30Z', '2026-03-29T01:30Z', '2026-03-30T00:30Z'])
    expect(dates(rule('FREQ=DAILY', '2026-03-07T02:30', NEW_YORK), 3)).toEqual(['2026-03-07T07:30Z', '2026-03-08T07:30Z', '2026-03-09T06:30Z'])
  })

  it('back: of a wall time that comes twice the first one counts', () => {
    expect(dates(rule('FREQ=DAILY', '2026-10-24T02:30', BERLIN), 3)).toEqual(['2026-10-24T00:30Z', '2026-10-25T00:30Z', '2026-10-26T01:30Z'])
    expect(dates(rule('FREQ=DAILY', '2026-10-31T01:30', NEW_YORK), 3)).toEqual(['2026-10-31T05:30Z', '2026-11-01T05:30Z', '2026-11-02T06:30Z'])
  })

  it('the minutes at both edges of the change', () => {
    const at = (start: string, zone: string): string[] => dates(rule('FREQ=DAILY;COUNT=1', start, zone), 1)
    expect(at('2026-03-29T01:59', BERLIN)).toEqual(['2026-03-29T00:59Z'])
    expect(at('2026-03-29T02:00', BERLIN)).toEqual(['2026-03-29T01:00Z'])
    expect(at('2026-03-29T03:00', BERLIN)).toEqual(['2026-03-29T01:00Z'])
    expect(at('2026-10-25T01:59', BERLIN)).toEqual(['2026-10-24T23:59Z'])
    expect(at('2026-10-25T02:00', BERLIN)).toEqual(['2026-10-25T00:00Z'])
    expect(at('2026-10-25T02:59', BERLIN)).toEqual(['2026-10-25T00:59Z'])
    expect(at('2026-10-25T03:00', BERLIN)).toEqual(['2026-10-25T02:00Z'])
    expect(at('2026-03-08T01:59', NEW_YORK)).toEqual(['2026-03-08T06:59Z'])
    expect(at('2026-03-08T02:00', NEW_YORK)).toEqual(['2026-03-08T07:00Z'])
    expect(at('2026-03-08T03:00', NEW_YORK)).toEqual(['2026-03-08T07:00Z'])
    expect(at('2026-11-01T00:59', NEW_YORK)).toEqual(['2026-11-01T04:59Z'])
    expect(at('2026-11-01T01:00', NEW_YORK)).toEqual(['2026-11-01T05:00Z'])
    expect(at('2026-11-01T02:00', NEW_YORK)).toEqual(['2026-11-01T07:00Z'])
  })

  it('a moved time that meets another date of the rule is one date, and COUNT counts it once', () => {
    expect(dates(rule('FREQ=HOURLY', '2026-03-29T00:00', BERLIN), 4)).toEqual(['2026-03-28T23:00Z', '2026-03-29T00:00Z', '2026-03-29T01:00Z', '2026-03-29T02:00Z'])
    expect(dates(rule('FREQ=DAILY;BYHOUR=2,3;COUNT=3', '2026-03-29T02:30', BERLIN), 9)).toEqual(['2026-03-29T01:30Z', '2026-03-30T00:30Z', '2026-03-30T01:30Z'])
  })

  it('Hourly on the night the clocks go back follows the wall clock: the second 02:00 is not a date', () => {
    expect(dates(rule('FREQ=HOURLY', '2026-10-25T01:00', BERLIN), 3)).toEqual(['2026-10-24T23:00Z', '2026-10-25T00:00Z', '2026-10-25T02:00Z'])
  })

  it('dates stay in order when the clocks skip two hours', () => {
    // Troll station, 29 March 2026: 01:00 becomes 03:00, so 02:30 moves to 04:30 and comes after 03:30.
    expect(dates(rule('FREQ=DAILY;BYHOUR=2,3', '2026-03-29T00:30', 'Antarctica/Troll'), 3)).toEqual(['2026-03-29T01:30Z', '2026-03-29T02:30Z', '2026-03-30T00:30Z'])
  })

  it('`after` inside the change, and far from UTC on both sides', () => {
    const daily = rule('FREQ=DAILY', '2026-03-28T02:30', BERLIN)
    expect(dates(daily, 1, '2026-03-29T01:29Z')).toEqual(['2026-03-29T01:30Z'])
    expect(dates(daily, 1, '2026-03-29T01:30Z')).toEqual(['2026-03-30T00:30Z'])
    expect(dates(rule('FREQ=DAILY', '2026-01-01T00:10', 'Pacific/Kiritimati'), 1, '2026-11-30T10:09Z')).toEqual(['2026-11-30T10:10Z'])
    expect(dates(rule('FREQ=DAILY', '2026-01-01T23:50', 'Pacific/Pago_Pago'), 1, '2026-11-30T10:49Z')).toEqual(['2026-11-30T10:50Z'])
  })
})

describe('the RRULE text', () => {
  it('reads any case, the order of parts and the RRULE: prefix, and writes one form', () => {
    const start = '2026-11-30T07:40'
    expect(formatRrule(rule(' rrule:byday=fr,+1mo;interval=1;freq=monthly ', start))).toBe('FREQ=MONTHLY;BYDAY=FR,1MO')
    expect(formatRrule(rule('UNTIL=20261231T225900Z;FREQ=HOURLY;BYHOUR=09,10;INTERVAL=3', start))).toBe('FREQ=HOURLY;INTERVAL=3;BYHOUR=9,10;UNTIL=20261231T225900Z')
  })

  it('takes only the start and the zone of the anchor, also when it is a whole rule', () => {
    const whole = rule('FREQ=DAILY;BYHOUR=9;BYMINUTE=0;COUNT=2', '2026-11-30T07:40')
    expect(parseRrule('FREQ=WEEKLY', whole)).toEqual({ ok: true, rule: { freq: 'WEEKLY', interval: 1, start: '2026-11-30T07:40', timeZone: BERLIN } })
  })

  it('reads every INTERVAL and COUNT the fields take, up to one limit', () => {
    const fields = { freq: 'DAILY', start: '2026-11-30T07:40', timeZone: BERLIN }
    const most = ruleIn(parseRule({ ...fields, interval: 999_999_999, count: 999_999_999 }))
    expect(rule(formatRrule(most), most.start)).toEqual(most)
    expect(parseRule({ ...fields, interval: 1_000_000_000 })).toEqual({ ok: false, error: 'INTERVAL takes a whole number from 1' })
    expect(parseRule({ ...fields, count: 1_000_000_000 })).toEqual({ ok: false, error: 'COUNT takes a whole number from 1' })
    expect(refusal('FREQ=DAILY;INTERVAL=1000000000')).toBe('INTERVAL takes a whole number from 1')
    expect(refusal('FREQ=DAILY;COUNT=1000000000')).toBe('COUNT takes a whole number from 1')
  })

  it('every rule comes back from its text', () => {
    const start = '2026-11-30T07:40'
    for (const text of ['FREQ=HOURLY', 'FREQ=DAILY;INTERVAL=2;BYDAY=MO;BYMONTHDAY=1,-1;BYHOUR=0,23;BYMINUTE=0;COUNT=3', 'FREQ=MONTHLY;BYDAY=-1SU', 'FREQ=DAILY;UNTIL=20261231', 'FREQ=DAILY;UNTIL=20261231T235959', 'FREQ=WEEKLY;UNTIL=20261231T000000Z']) {
      const made = rule(text, start)
      expect(formatRrule(made)).toBe(text)
      expect(rule(formatRrule(made), start)).toEqual(made)
    }
  })
})

describe('the phrase of a custom rule', () => {
  it('names only the hours an hourly rule with an interval holds', () => {
    const phrase = (text: string): string => describeRule(rule(text, '2026-11-30T08:40'))
    expect(phrase('FREQ=HOURLY;INTERVAL=2;BYHOUR=9,10')).toBe('Every 2 hours at 10:40 (Europe/Berlin)')
    // 5 hours and 24 have no common factor: every hour of the day comes.
    expect(phrase('FREQ=HOURLY;INTERVAL=5;BYHOUR=9,10')).toBe('Every 5 hours at 09:40, 10:40 (Europe/Berlin)')
    expect(phrase('FREQ=HOURLY;INTERVAL=36;BYHOUR=8,9,20')).toBe('Every 36 hours at 08:40, 20:40 (Europe/Berlin)')
    // 84 hours are half a week: Monday 08:40, Thursday 20:40, and Monday again.
    expect(phrase('FREQ=HOURLY;INTERVAL=84;BYHOUR=8,20;BYDAY=MO')).toBe('Every 84 hours on Mon at 08:40 (Europe/Berlin)')
    expect(phrase('FREQ=HOURLY;INTERVAL=84;BYHOUR=8,20;BYDAY=MO,TH')).toBe('Every 84 hours on Mon, Thu at 08:40, 20:40 (Europe/Berlin)')
    // A rule that never comes says what was written.
    expect(phrase('FREQ=HOURLY;INTERVAL=2;BYHOUR=9,11')).toBe('Every 2 hours at 09:40, 11:40 (Europe/Berlin)')
  })

  it('says the interval, the days, the times and the end', () => {
    const phrase = (text: string): string => describeRule(rule(text, '2026-11-30T07:40'))
    expect(phrase('FREQ=DAILY;BYHOUR=19,7')).toBe('Daily at 07:40, 19:40 (Europe/Berlin)')
    expect(phrase('FREQ=DAILY;INTERVAL=3;COUNT=1')).toBe('Every 3 days at 07:40, once (Europe/Berlin)')
    expect(phrase('FREQ=HOURLY;INTERVAL=4;BYDAY=SA,SU;COUNT=10')).toBe('Every 4 hours on Sat, Sun at :40, 10 times (Europe/Berlin)')
    expect(phrase('FREQ=HOURLY;BYHOUR=17,9')).toBe('Hourly at 09:40, 17:40 (Europe/Berlin)')
    expect(phrase('FREQ=WEEKLY;INTERVAL=2')).toBe('Every 2 weeks on Mon at 07:40 (Europe/Berlin)')
    expect(phrase('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR')).toBe('Every 2 weeks on Mon, Tue, Wed, Thu, Fri at 07:40 (Europe/Berlin)')
    expect(phrase('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=7,12')).toBe('Weekdays at 07:40, 12:40 (Europe/Berlin)')
    expect(phrase('FREQ=MONTHLY;BYDAY=1MO,-1FR,-2SU,TU')).toBe('Monthly on the first Mon, every Tue, the last Fri, the second to last Sun at 07:40 (Europe/Berlin)')
    expect(phrase('FREQ=MONTHLY;BYMONTHDAY=1,-1,-2')).toBe('Monthly on day 1, the last day, day 2 from the end at 07:40 (Europe/Berlin)')
    expect(phrase('FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13')).toBe('Monthly on day 13 if it is Fri at 07:40 (Europe/Berlin)')
    expect(phrase('FREQ=MONTHLY;BYDAY=1MO,2MO;BYMONTHDAY=3')).toBe('Monthly on day 3 if it is the first Mon or the second Mon at 07:40 (Europe/Berlin)')
    expect(phrase('FREQ=DAILY;UNTIL=20261231')).toBe('Daily at 07:40, until 31 Dec 2026 (Europe/Berlin)')
    expect(phrase('FREQ=DAILY;UNTIL=20261231T225900')).toBe('Daily at 07:40, until 31 Dec 2026 22:59 (Europe/Berlin)')
    expect(phrase('FREQ=DAILY;UNTIL=20261231T225900Z')).toBe('Daily at 07:40, until 31 Dec 2026 22:59 UTC (Europe/Berlin)')
  })
})
