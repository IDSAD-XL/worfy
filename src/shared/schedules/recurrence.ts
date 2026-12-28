// The recurrence rule of a Schedule (worfy-schedules ticket 02; owner's decisions Q12 and Q13 of the spec): the
// presets of the editor, a subset of RRULE (RFC 5545), and the next dates of a rule in the rule's own IANA zone.
// worfy counts the dates, never a model, and the zone of the machine takes no part in it.
//
// The subset is FREQ (HOURLY, DAILY, WEEKLY, MONTHLY), INTERVAL, BYDAY, BYMONTHDAY, BYHOUR, BYMINUTE (one value),
// COUNT and UNTIL; everything else is refused with a text for the person. As in RFC 5545 a part not given is taken
// from the start (DTSTART), INTERVAL is counted from the start, and weeks start on Monday (WKST is not in the subset).
// Unlike RFC 5545, a start the rule does not hold is not a date: "Weekdays" from a Saturday begins on Monday.
//
// A rule lives in wall time. A wall time the clocks skip is read with the offset before the change (RFC 5545), so it
// moves forward by the size of the change, one hour nearly everywhere; of a wall time that comes twice the first one
// counts. Two wall times that meet in one moment this way are one date.
import { z } from 'zod'
import { knownTimeZone } from '../assistant/schedule/work-hours'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const WEEK_MS = 7 * DAY_MS
const MINUTE_MS = 60_000

/** How many of the first dates of a rule are checked for "not more often than once an hour". */
const FREQUENCY_CHECK_DATES = 500
/** How far past `after` and the start a date is looked for: what ends the search of a rule that never comes. */
const HORIZON_DAYS = 100 * 366
/** From here on the search, and the weeks the offsets are read by, would leave what a Date holds (8.64e15). */
const AFTER_END = 8.64e15 - (HORIZON_DAYS + 14) * DAY_MS
/** The longest RRULE text that is read. */
const RRULE_MAX = 500
/** The largest INTERVAL and COUNT: what the nine digits read from a text hold. */
const WHOLE_MAX = 999_999_999

export const FREQUENCIES = ['HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY'] as const
export type Frequency = (typeof FREQUENCIES)[number]

/** The days of the week as RRULE writes them, Monday first. */
export const RULE_DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
export type RuleDay = (typeof RULE_DAYS)[number]
const WEEKDAYS: readonly RuleDay[] = RULE_DAYS.slice(0, 5)

// The refusals: the text the person reads under the field.
const TOO_OFTEN = 'More often than once an hour is not allowed'
const ONE_MINUTE = `${TOO_OFTEN}: BYMINUTE takes exactly one value`
const NO_FREQ = 'The rule needs FREQ: HOURLY, DAILY, WEEKLY or MONTHLY'
const BAD_PART = 'A rule is made of NAME=VALUE parts joined by ";"'
const BAD_INTERVAL = 'INTERVAL takes a whole number from 1'
const BAD_DAY = 'BYDAY takes MO, TU, WE, TH, FR, SA, SU; in a monthly rule also 1MO or -1FR'
const BAD_MONTH_DAY = 'BYMONTHDAY takes 1 to 31, or -1 to -31 from the end of the month'
const BAD_HOUR = 'BYHOUR takes 0 to 23'
const BAD_MINUTE = 'BYMINUTE takes 0 to 59'
const BAD_COUNT = 'COUNT takes a whole number from 1'
const BAD_UNTIL = 'UNTIL takes a real date, for example 20261231 or 20261231T225900Z'
const BAD_START = 'The start needs a real date and time'
const BAD_ZONE = 'The time zone needs an IANA name, for example Europe/Berlin'
const notSupported = (name: string): string => `${name} is not supported in a schedule${name === 'WKST' ? ': weeks start on Monday' : ''}`

function frequencyRefusal(input: unknown): string {
  if (typeof input !== 'string' || input === '') return NO_FREQ
  if (input === 'MINUTELY' || input === 'SECONDLY') return TOO_OFTEN
  return `FREQ=${input} is not supported: use HOURLY, DAILY, WEEKLY or MONTHLY`
}

/** A wall time `YYYY-MM-DDTHH:MM[:SS]` as milliseconds, read as if it were UTC; NaN when it is no real time. */
function wallOfText(text: string): number {
  const wall = Date.parse(`${text}Z`)
  return Number.isFinite(wall) && new Date(wall).toISOString().startsWith(text) ? wall : Number.NaN
}

const isStart = (text: string): boolean => /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(text) && wallOfText(text) >= 0
const isUntil = (text: string): boolean => /^\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\dZ?)?$/.test(text) && Number.isFinite(wallOfText(text.length === 10 ? `${text}T00:00` : text.slice(0, 19)))
const isZone = (name: string): boolean => /^[A-Za-z][\w+\-/]{0,99}$/.test(name) && knownTimeZone(name)

const wholeIn = (min: number, max: number, error: string): z.ZodNumber => z.int({ error }).min(min, { error }).max(max, { error })
const wholeFromOne = (error: string): z.ZodNumber => wholeIn(1, WHOLE_MAX, error)
const once = (values: readonly unknown[]): boolean => new Set(values).size === values.length
const namedTwice = (part: string): string => `${part} names a value twice`
const DAY_FORM = /^(-?[1-5])?(MO|TU|WE|TH|FR|SA|SU)$/

const rulePartsSchema = z.strictObject(
  {
    freq: z.enum(FREQUENCIES, { error: (issue) => frequencyRefusal(issue.input) }),
    interval: wholeFromOne(BAD_INTERVAL).default(1),
    /** Days of the week: `MO`, and with MONTHLY also `1MO` (the first Monday) or `-1FR` (the last Friday). */
    byDay: z
      .array(z.string({ error: BAD_DAY }).regex(DAY_FORM, { error: BAD_DAY }), { error: BAD_DAY })
      .min(1, { error: 'BYDAY needs at least one day' })
      .refine(once, { error: namedTwice('BYDAY') })
      .optional(),
    /** Days of the month; a negative one is counted from its end. */
    byMonthDay: z
      .array(
        wholeIn(-31, 31, BAD_MONTH_DAY).refine((day) => day !== 0, { error: BAD_MONTH_DAY }),
        { error: BAD_MONTH_DAY },
      )
      .min(1, { error: BAD_MONTH_DAY })
      .refine(once, { error: namedTwice('BYMONTHDAY') })
      .optional(),
    byHour: z
      .array(wholeIn(0, 23, BAD_HOUR), { error: BAD_HOUR })
      .min(1, { error: BAD_HOUR })
      .refine(once, { error: namedTwice('BYHOUR') })
      .optional(),
    byMinute: z
      .int({ error: (issue) => (Array.isArray(issue.input) ? ONE_MINUTE : BAD_MINUTE) })
      .min(0, { error: BAD_MINUTE })
      .max(59, { error: BAD_MINUTE })
      .optional(),
    count: wholeFromOne(BAD_COUNT).optional(),
    /** The last moment, included: `YYYY-MM-DD` (that whole day), a wall time with seconds, or with `Z` an instant. */
    until: z.string({ error: BAD_UNTIL }).refine(isUntil, { error: BAD_UNTIL }).optional(),
    /** DTSTART: the wall time `YYYY-MM-DDTHH:MM` the rule begins at. */
    start: z.string({ error: BAD_START }).refine(isStart, { error: BAD_START }),
    /** The IANA zone the rule lives in. */
    timeZone: z.string({ error: BAD_ZONE }).refine(isZone, { error: BAD_ZONE }),
  },
  { error: (issue) => (issue.code === 'unrecognized_keys' ? notSupported(String(issue.keys[0])) : 'The rule cannot be read') },
)
export type RecurrenceRule = z.output<typeof rulePartsSchema>

/** A recurrence rule with every check: the parts, how they go together, and "not more often than once an hour". */
export const recurrenceRuleSchema = rulePartsSchema
  .refine((rule) => rule.freq !== 'WEEKLY' || rule.byMonthDay === undefined, { error: 'BYMONTHDAY does not work with FREQ=WEEKLY' })
  .refine((rule) => rule.freq === 'MONTHLY' || !(rule.byDay ?? []).some((day) => day.length > 2), { error: 'A numbered day such as 1MO works only with FREQ=MONTHLY' })
  .refine((rule) => rule.count === undefined || rule.until === undefined, { error: 'A rule ends by COUNT or by UNTIL, not by both' })
  // Only for a rule that passed everything above: a bad zone has no dates to count.
  .refine(hoursApart, { error: TOO_OFTEN, when: (payload) => payload.issues.length === 0 })

export type RecurrenceResult = { ok: true; rule: RecurrenceRule } | { ok: false; error: string }

/** The rule in `input` (what a form, a file or an Assistant gave), or the text that says why it is refused. */
export function parseRule(input: unknown): RecurrenceResult {
  const result = recurrenceRuleSchema.safeParse(input)
  return result.success ? { ok: true, rule: result.data } : { ok: false, error: result.error.issues[0]?.message ?? 'The rule cannot be read' }
}

/** A rule with the parts not given taken from its start, as RFC 5545 reads it. */
interface FullRule {
  freq: Frequency
  interval: number
  days: { ordinal: number | undefined; day: RuleDay }[] | undefined
  monthDays: readonly number[] | undefined
  /** Absent only for an hourly rule without BYHOUR. */
  hours: readonly number[] | undefined
  minute: number
  startWall: number
}

function fullRule(rule: RecurrenceRule): FullRule {
  const startWall = wallOfText(rule.start)
  const started = new Date(startWall)
  const byDay = rule.byDay ?? (rule.freq === 'WEEKLY' ? [dayOfWeek(startWall / DAY_MS)] : undefined)
  const days = byDay?.map((text) => ({ ordinal: text.length > 2 ? Number(text.slice(0, -2)) : undefined, day: text.slice(-2) as RuleDay }))
  return {
    freq: rule.freq,
    interval: rule.interval,
    days: days?.sort((a, b) => RULE_DAYS.indexOf(a.day) - RULE_DAYS.indexOf(b.day)),
    monthDays: rule.byMonthDay ?? (rule.freq === 'MONTHLY' && rule.byDay === undefined ? [started.getUTCDate()] : undefined),
    hours: rule.byHour?.toSorted((a, b) => a - b) ?? (rule.freq === 'HOURLY' ? undefined : [started.getUTCHours()]),
    minute: rule.byMinute ?? started.getUTCMinutes(),
    startWall,
  }
}

// Dates. A day is a number of days since 1 January 1970 (a Thursday) on the wall of the zone.

const dayOfWeek = (day: number): RuleDay => RULE_DAYS[(Math.floor(day) + 3) % 7] as RuleDay
/** The number of the week a day is in; a week starts on Monday. */
const weekOf = (day: number): number => Math.floor((day + 3) / 7)

interface MonthDate {
  month: number
  date: number
  daysInMonth: number
}

function monthDateOf(day: number): MonthDate {
  const at = new Date(day * DAY_MS)
  const month = at.getUTCFullYear() * 12 + at.getUTCMonth()
  return { month, date: at.getUTCDate(), daysInMonth: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate() }
}

/** Whether the rule holds dates on `day`, the hours left aside. */
function holdsDay(rule: FullRule, day: number): boolean {
  const first = Math.floor(rule.startWall / DAY_MS)
  if (rule.freq === 'DAILY' && (day - first) % rule.interval !== 0) return false
  if (rule.freq === 'WEEKLY' && (weekOf(day) - weekOf(first)) % rule.interval !== 0) return false
  const days = rule.days?.filter((named) => named.day === dayOfWeek(day))
  if (days?.length === 0) return false
  if (rule.freq !== 'MONTHLY' && rule.monthDays === undefined) return true
  const { month, date, daysInMonth } = monthDateOf(day)
  if (rule.freq === 'MONTHLY' && (month - monthDateOf(first).month) % rule.interval !== 0) return false
  if (rule.monthDays !== undefined && !rule.monthDays.some((named) => date === (named > 0 ? named : daysInMonth + 1 + named))) return false
  const fromStart = Math.ceil(date / 7)
  const fromEnd = -Math.ceil((daysInMonth - date + 1) / 7)
  return days === undefined || days.some(({ ordinal }) => ordinal === undefined || ordinal === fromStart || ordinal === fromEnd)
}

const EVERY_HOUR: readonly number[] = Array.from({ length: 24 }, (_, hour) => hour)

/** The wall times the rule holds on `day`, in order. */
function wallTimesOn(rule: FullRule, day: number): number[] {
  if (!holdsDay(rule, day)) return []
  const firstHour = Math.floor(rule.startWall / HOUR_MS)
  return (rule.hours ?? EVERY_HOUR)
    .filter((hour) => rule.freq !== 'HOURLY' || (day * 24 + hour - firstHour) % rule.interval === 0)
    .map((hour) => day * DAY_MS + hour * HOUR_MS + rule.minute * MINUTE_MS)
    .filter((wall) => wall >= rule.startWall)
}

/**
 * The first `n` dates of `rule` after the moment `after` (not at it), as moments in order; fewer when the rule ends
 * before. COUNT is counted from the start of the rule. A date more than 100 years past `after` and past the start is
 * not looked for.
 */
export function nextOccurrences(rule: RecurrenceRule, after: number, n: number): number[] {
  const found: number[] = []
  // NaN has no dates after it either.
  if (n <= 0 || !(after < AFTER_END)) return found
  const full = fullRule(rule)
  const firstDay = Math.floor(full.startWall / DAY_MS)
  const afterDay = Math.floor(after / DAY_MS)
  const lastDay = Math.max(firstDay, afterDay) + HORIZON_DAYS
  const until = rule.until
  // An UNTIL in wall time is compared on the wall, an instant as an instant.
  const untilWall = until === undefined || until.endsWith('Z') ? Infinity : until.length === 10 ? wallOfText(`${until}T00:00`) + DAY_MS - 1 : wallOfText(until)
  const untilMoment = until?.endsWith('Z') === true ? wallOfText(until.slice(0, -1)) : Infinity
  let counted = 0
  let last = -Infinity
  // Only COUNT needs the dates before `after`. Two days back are more than any offset or clock change moves a date.
  for (let day = rule.count === undefined ? Math.max(firstDay, afterDay - 2) : firstDay; day <= lastDay; day++) {
    if (day * DAY_MS > untilWall) return found
    const moments = wallTimesOn(full, day)
      .filter((wall) => wall <= untilWall)
      .map((wall) => momentOfWall(wall, rule.timeZone))
    // A clock change of two hours moves 02:30 past 03:30, so the order of the wall is not yet the order of the moments.
    for (const moment of moments.sort((a, b) => a - b)) {
      if (moment <= last) continue
      last = moment
      counted++
      if (moment > untilMoment || (rule.count !== undefined && counted > rule.count)) return found
      if (moment > after) found.push(moment)
      if (found.length === n) return found
    }
  }
  return found
}

/**
 * Whether the first dates of `rule` are at least an hour apart. The parts already see to it on the wall (one minute
 * of the hour, different hours); a clock change that is no whole number of hours (Lord Howe Island) can still bring
 * two dates closer.
 */
function hoursApart(rule: RecurrenceRule): boolean {
  const dates = nextOccurrences(rule, -Infinity, FREQUENCY_CHECK_DATES)
  return dates.every((date, index) => index === 0 || date - (dates[index - 1] as number) >= HOUR_MS)
}

// The offset of a zone. Asking Intl is slow (a rule with COUNT that started years ago needs thousands of answers), so
// the answers are kept by week: the offset at its start, the offset at its end, and the minute it changes.
// shortcut: two changes of one zone within a week read as none or one, when the time zone database gets such a zone.

interface WeekOffset {
  before: number
  /** The moment the offset changes; Infinity when it does not. */
  changesAt: number
  after: number
}

const formats = new Map<string, Intl.DateTimeFormat>()
const weekOffsets = new Map<string, Map<number, WeekOffset>>()

/** What the wall clock of `zone` is ahead of UTC at `moment`, a whole second, by Intl. */
function readOffset(zone: string, moment: number): number {
  let format = formats.get(zone)
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    formats.set(zone, format)
  }
  const part: Record<string, number> = {}
  for (const { type, value } of format.formatToParts(moment)) if (type !== 'literal') part[type] = Number(value)
  return Date.UTC(part.year ?? 0, (part.month ?? 1) - 1, part.day ?? 1, part.hour ?? 0, part.minute ?? 0, part.second ?? 0) - moment
}

function weekOffsetOf(zone: string, week: number): WeekOffset {
  let weeks = weekOffsets.get(zone)
  if (weeks === undefined) weekOffsets.set(zone, (weeks = new Map()))
  let known = weeks.get(week)
  if (known === undefined) {
    const before = readOffset(zone, week * WEEK_MS)
    const after = readOffset(zone, (week + 1) * WEEK_MS)
    known = { before, after, changesAt: before === after ? Infinity : changeIn(zone, week, before) }
    weeks.set(week, known)
  }
  return known
}

/** The first minute of the week whose offset is no longer `before`. */
function changeIn(zone: string, week: number, before: number): number {
  let low = 0
  let high = WEEK_MS / MINUTE_MS
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (readOffset(zone, week * WEEK_MS + middle * MINUTE_MS) === before) low = middle
    else high = middle
  }
  return week * WEEK_MS + high * MINUTE_MS
}

/** What the wall clock of `zone` is ahead of UTC at `moment`. */
export function offsetAt(zone: string, moment: number): number {
  const week = weekOffsetOf(zone, Math.floor(moment / WEEK_MS))
  return moment < week.changesAt ? week.before : week.after
}

/**
 * The moment the wall clock of `zone` reads `wall` (a wall time as if it were UTC): the first of two, and for a wall
 * time the clocks skip, the moment the offset before the change gives.
 */
export function momentOfWall(wall: number, zone: string): number {
  // No offset is more than a day, so these two moments are on both sides of a change next to `wall`.
  const before = wall - offsetAt(zone, wall - DAY_MS)
  const after = wall - offsetAt(zone, wall + DAY_MS)
  const reads = (moment: number): boolean => moment + offsetAt(zone, moment) === wall
  return !reads(before) && reads(after) ? after : before
}

// The RRULE text.

const UNSIGNED = /^\d{1,9}$/
/** The number a part of the text holds; NaN, which every check refuses, when it holds none. */
const wholeOf = (text: string): number => (UNSIGNED.test(text) ? Number(text) : Number.NaN)
const signedOf = (text: string): number => (text.startsWith('-') ? -wholeOf(text.slice(1)) : wholeOf(text.replace(/^\+/, '')))

function untilOfText(text: string): string {
  const match = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(text)
  if (match === null) return ''
  const [, year, month, date, hour, minute, second, utc] = match
  return `${year}-${month}-${date}${hour === undefined ? '' : `T${hour}:${minute}:${second}${utc}`}`
}

/** Each part of the subset: the field it fills, and what its text holds. */
const PARTS: Readonly<Record<string, (value: string) => Partial<Record<keyof RecurrenceRule, unknown>>>> = {
  FREQ: (value) => ({ freq: value }),
  INTERVAL: (value) => ({ interval: wholeOf(value) }),
  BYDAY: (value) => ({ byDay: value.split(',').map((day) => day.replace(/^\+/, '')) }),
  BYMONTHDAY: (value) => ({ byMonthDay: value.split(',').map(signedOf) }),
  BYHOUR: (value) => ({ byHour: value.split(',').map(wholeOf) }),
  BYMINUTE: (value) => ({ byMinute: value.includes(',') ? value.split(',') : wholeOf(value) }),
  COUNT: (value) => ({ count: wholeOf(value) }),
  UNTIL: (value) => ({ until: untilOfText(value) }),
}

/** The rule an RRULE text writes (with or without `RRULE:`), from `start` in `timeZone`; or why it is refused. */
export function parseRrule(text: string, anchor: Pick<RecurrenceRule, 'start' | 'timeZone'>): RecurrenceResult {
  if (text.length > RRULE_MAX) return { ok: false, error: 'The rule is too long' }
  const body = text.trim().toUpperCase().replace(/^RRULE:/, '')
  if (body === '') return { ok: false, error: 'Enter a rule, for example FREQ=WEEKLY;BYDAY=MO' }
  const fields: Partial<Record<keyof RecurrenceRule, unknown>> = { start: anchor.start, timeZone: anchor.timeZone }
  const seen = new Set<string>()
  for (const part of body.split(';')) {
    const match = /^([A-Z][A-Z-]*)=(\S*)$/.exec(part)
    if (match === null) return { ok: false, error: BAD_PART }
    const [, name = '', value = ''] = match
    if (seen.has(name)) return { ok: false, error: `${name} is named twice` }
    seen.add(name)
    const read = Object.hasOwn(PARTS, name) ? PARTS[name] : undefined
    if (read === undefined) return { ok: false, error: notSupported(name) }
    Object.assign(fields, read(value))
  }
  return parseRule(fields)
}

/** The RRULE text of a rule, without its start and zone: what the Custom field shows. */
export function formatRrule(rule: RecurrenceRule): string {
  const parts: [string, string | number | undefined][] = [
    ['FREQ', rule.freq],
    ['INTERVAL', rule.interval === 1 ? undefined : rule.interval],
    ['BYDAY', rule.byDay?.join(',')],
    ['BYMONTHDAY', rule.byMonthDay?.join(',')],
    ['BYHOUR', rule.byHour?.join(',')],
    ['BYMINUTE', rule.byMinute],
    ['COUNT', rule.count],
    ['UNTIL', rule.until?.replace(/[-:]/g, '')],
  ]
  return parts
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}=${value}`)
    .join(';')
}

// The presets of the editor.

/** When a preset begins: a date, the time of every run (for Hourly its minute, and the first hour), and the zone. */
interface PresetStart {
  /** `YYYY-MM-DD` */
  date: string
  /** `HH:MM` */
  time: string
  timeZone: string
}

export type RecurrencePreset = PresetStart &
  ({ preset: 'once' | 'hourly' | 'daily' | 'weekdays' } | { preset: 'weekly'; days: RuleDay[] } | { preset: 'monthly'; day: number } | { preset: 'custom'; rrule: string })
type FieldsPreset = Exclude<RecurrencePreset, { preset: 'custom' }>

/** The fields of a preset, not yet checked. */
function fieldsOfPreset(preset: FieldsPreset): RecurrenceRule {
  const [hour, byMinute] = preset.time.split(':').map(Number) as [number, number]
  const start = { start: `${preset.date}T${preset.time}`, timeZone: preset.timeZone }
  const at = { interval: 1, byHour: [hour], byMinute, ...start }
  switch (preset.preset) {
    case 'once':
      return { freq: 'DAILY', ...at, count: 1 }
    case 'hourly':
      return { freq: 'HOURLY', interval: 1, byMinute, ...start }
    case 'daily':
      return { freq: 'DAILY', ...at }
    case 'weekdays':
      return { freq: 'WEEKLY', byDay: [...WEEKDAYS], ...at }
    case 'weekly':
      return { freq: 'WEEKLY', byDay: [...preset.days], ...at }
    case 'monthly':
      return { freq: 'MONTHLY', byMonthDay: [preset.day], ...at }
  }
}

/** The rule of a preset, or why its fields make none. */
export function ruleOfPreset(preset: RecurrencePreset): RecurrenceResult {
  const start = `${preset.date}T${preset.time}`
  // The start first: a bad time would be named by the BYHOUR it fills, a part the person did not write.
  if (!isStart(start)) return { ok: false, error: BAD_START }
  return preset.preset === 'custom' ? parseRrule(preset.rrule, { start, timeZone: preset.timeZone }) : parseRule(fieldsOfPreset(preset))
}

/** Whether two rules are the same rule, a part left to the start or written out. */
function sameRule(a: RecurrenceRule, b: RecurrenceRule): boolean {
  const whole = (rule: RecurrenceRule): string => JSON.stringify([fullRule(rule), rule.count, rule.until, rule.timeZone])
  return whole(a) === whole(b)
}

/**
 * The preset whose rule `rule` is, else Custom with its RRULE text. A preset takes its time from the start, so a rule
 * whose hour or minute differs from its start is Custom; Weekly on Monday to Friday is Weekdays.
 */
export function presetOfRule(rule: RecurrenceRule): RecurrencePreset {
  const [date, time] = rule.start.split('T') as [string, string]
  const start: PresetStart = { date, time, timeZone: rule.timeZone }
  const { days, monthDays } = fullRule(rule)
  const presets: FieldsPreset[] = [
    { preset: 'once', ...start },
    { preset: 'hourly', ...start },
    { preset: 'daily', ...start },
    { preset: 'weekdays', ...start },
    { preset: 'weekly', days: days?.map(({ day }) => day) ?? [], ...start },
    { preset: 'monthly', day: monthDays?.[0] ?? 0, ...start },
  ]
  // A day from the end of the month is no day of the Monthly preset.
  const same = presets.find((preset) => !(preset.preset === 'monthly' && preset.day < 1) && sameRule(fieldsOfPreset(preset), rule))
  return same ?? { preset: 'custom', rrule: formatRrule(rule), ...start }
}

// The phrase.

const DAY_NAMES: Readonly<Record<RuleDay, string>> = { MO: 'Mon', TU: 'Tue', WE: 'Wed', TH: 'Thu', FR: 'Fri', SA: 'Sat', SU: 'Sun' }
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth']
const PERIODS: Readonly<Record<Frequency, [every: string, unit: string]>> = { HOURLY: ['Hourly', 'hours'], DAILY: ['Daily', 'days'], WEEKLY: ['Weekly', 'weeks'], MONTHLY: ['Monthly', 'months'] }

const two = (value: number): string => String(value).padStart(2, '0')

/** `30 Nov 2026` of a text that begins `YYYY-MM-DD`. */
function dateWords(text: string): string {
  return `${Number(text.slice(8, 10))} ${MONTH_NAMES[Number(text.slice(5, 7)) - 1]} ${text.slice(0, 4)}`
}

function untilWords(until: string): string {
  if (until.length === 10) return dateWords(until)
  return `${dateWords(until)} ${until.slice(11, until.slice(17, 19) === '00' ? 16 : 19)}${until.endsWith('Z') ? ' UTC' : ''}`
}

function monthDayWords(day: number): string {
  return day === -1 ? 'the last day' : day > 0 ? `day ${day}` : `day ${-day} from the end`
}

function numberedDayWords(ordinal: number, day: RuleDay): string {
  const word = ordinal > 0 ? ORDINALS[ordinal] : ordinal === -1 ? 'last' : `${ORDINALS[-ordinal]} to last`
  return `the ${word} ${DAY_NAMES[day]}`
}

/** ` on …` for the days of a rule; empty when it has none. */
function daysWords({ freq, days, monthDays }: FullRule): string {
  const named = days?.map(({ ordinal, day }) => (ordinal !== undefined ? numberedDayWords(ordinal, day) : freq === 'MONTHLY' && monthDays === undefined ? `every ${DAY_NAMES[day]}` : DAY_NAMES[day]))
  if (monthDays === undefined) return named === undefined ? '' : ` on ${named.join(', ')}`
  return ` on ${monthDays.map(monthDayWords).join(', ')}${named === undefined ? '' : ` if it is ${named.join(' or ')}`}`
}

const commonFactor = (a: number, b: number): number => (b === 0 ? a : commonFactor(b, a % b))

/**
 * The hours of BYHOUR that come: an hourly rule with an interval leaves some out. Its hours of the week repeat with
 * the common factor of the interval and the 168 hours of a week. Of a rule that never comes, the hours as written.
 */
function hoursHeld({ freq, interval, hours, days, startWall }: FullRule): readonly number[] | undefined {
  if (freq !== 'HOURLY' || hours === undefined) return hours
  const firstHour = Math.floor(startWall / HOUR_MS)
  const firstDay = Math.floor(startWall / DAY_MS)
  const step = commonFactor(interval, 7 * 24)
  const week = [0, 1, 2, 3, 4, 5, 6].map((ahead) => firstDay + ahead).filter((day) => days?.some((named) => named.day === dayOfWeek(day)) ?? true)
  const held = hours.filter((hour) => week.some((day) => (day * 24 + hour - firstHour) % step === 0))
  return held.length > 0 ? held : hours
}

/** The rule in words: "Weekdays at 07:40 (Europe/Berlin)". */
export function describeRule(rule: RecurrenceRule): string {
  const full = fullRule(rule)
  const zone = `(${rule.timeZone})`
  const times = hoursHeld(full)?.map((hour) => `${two(hour)}:${two(full.minute)}`).join(', ') ?? `:${two(full.minute)}`
  if (presetOfRule(rule).preset === 'once') return `Once on ${dateWords(rule.start)} at ${times} ${zone}`
  const [every, unit] = PERIODS[rule.freq]
  const weekdays = rule.freq === 'WEEKLY' && rule.interval === 1 && full.days?.map(({ day }) => day).join() === WEEKDAYS.join()
  const when = weekdays ? 'Weekdays' : `${rule.interval === 1 ? every : `Every ${rule.interval} ${unit}`}${daysWords(full)}`
  const end = rule.count !== undefined ? (rule.count === 1 ? ', once' : `, ${rule.count} times`) : rule.until !== undefined ? `, until ${untilWords(rule.until)}` : ''
  return `${when} at ${times}${end} ${zone}`
}
