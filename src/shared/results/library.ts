// The rules of Library and of the line of Code stories under the tiles of Results (worfy-results ticket 06; ADR-0120,
// point 2; the spec's adviser decisions on Results and on Library): the Code stories counted from the start of
// yesterday; Library by day — a day's tiles on top (resultTiles of rules.ts), its Code stories as rows under them; the
// filter by kind; the filter by Epic (worfy-epic-overview ticket 07); the search by title, Ticket, PR, Session and a
// prototype's topic; the 300 newest first, the older ones after «Show older».
// A day is a local day of the window. Pure: no Node, no DOM.
import type { Result, ResultKind, ResultOrigin } from './result'
import { resultTiles, type ResultTile } from './rules'

/** The filters of Library, in the order its row shows them. */
export const LIBRARY_FILTERS = ['all', 'cards', 'prototypes', 'screenshots', 'stories'] as const
export type LibraryFilter = (typeof LIBRARY_FILTERS)[number]

export const LIBRARY_FILTER_LABELS: Readonly<Record<LibraryFilter, string>> = {
  all: 'All',
  cards: 'Cards',
  prototypes: 'Prototypes',
  screenshots: 'Screenshots',
  stories: 'Code stories',
}

/** The kinds each filter keeps; Screenshots keeps the clips of Evidence too. */
const KINDS_OF: Readonly<Record<Exclude<LibraryFilter, 'all'>, readonly ResultKind[]>> = {
  cards: ['card'],
  prototypes: ['prototype'],
  screenshots: ['screenshot', 'clip'],
  stories: ['story'],
}

/** How many Results Library shows first, and how many more each «Show older» adds. */
export const LIBRARY_PAGE = 300

/**
 * The start of the local day of `ms`, `shift` days later: taken from the calendar date each time. A day whose summer
 * time starts at midnight begins at 01:00, and moving that hour a day back would cut the first hour off the day before.
 */
function startOfDay(ms: number, shift = 0): number {
  const day = new Date(ms)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + shift).getTime()
}

/** The start of the local day before the day of `now`. */
export function startOfYesterday(now: number): number {
  return startOfDay(now, -1)
}

/** How many Code stories came from the start of yesterday on: the number of the line under the tiles of Results. */
export function storiesSinceYesterday(results: readonly Result[], now: number): number {
  const since = startOfYesterday(now)
  return results.filter((result) => result.kind === 'story' && Date.parse(result.at) >= since).length
}

export function matchesFilter(result: Result, filter: LibraryFilter): boolean {
  return filter === 'all' || KINDS_OF[filter].includes(result.kind)
}

/**
 * The filter by Epic (worfy-epic-overview ticket 07): only the Results that came from Epic `epic`; null keeps every one.
 * «View all in Library» of an Epic overview's Materials opens Library with it.
 */
export function matchesEpic(result: Result, epic: string | null): boolean {
  return epic === null || result.origin.epic === epic
}

/** The Epics Library's Epic field offers: each Epic a Result came from, by name, and `asked` even when none did. */
export function libraryEpics(results: readonly Result[], asked: string | null = null): string[] {
  const epics = new Set(results.flatMap((result) => (result.origin.epic === null ? [] : [result.origin.epic])))
  if (asked !== null) epics.add(asked)
  return [...epics].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

/** A Ticket as worfy writes it, «worfy-results 06»; the Epic alone when the number is not known; null without an Epic. */
export function ticketLabel(origin: ResultOrigin): string | null {
  if (origin.epic === null) return null
  return origin.ticket === null ? origin.epic : `${origin.epic} ${String(origin.ticket).padStart(2, '0')}`
}

/** The start of a Session id, as the window shows it. */
export const sessionLabel = (session: string): string => session.slice(0, 8)

/**
 * The words a Result is found by: its title and where it came from (ADR-0120, point 4) — its Ticket (both ways it is
 * written), its PR, its Session, a prototype's topic.
 */
function searchFields(result: Result): string[] {
  const { origin } = result
  const fields = [result.title]
  const ticket = ticketLabel(origin)
  if (ticket !== null) fields.push(ticket, ticket.replace(' ', '/'))
  if (origin.pr !== null) fields.push(`#${origin.pr}`)
  if (origin.session !== null) fields.push(origin.session)
  if (origin.topic !== null) fields.push(origin.topic)
  return fields.map((field) => field.toLowerCase())
}

/** Whether every word of `query` is found in the title, the Ticket, the PR, the Session or the topic of `result`. */
export function matchesSearch(result: Result, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/u).filter((word) => word !== '')
  if (words.length === 0) return true
  const fields = searchFields(result)
  return words.every((word) => fields.some((field) => field.includes(word)))
}

/** One day of Library: its tiles on top, its Code stories as rows under them. */
export interface LibraryDay {
  /** Local midnight of the day, ms. */
  start: number
  tiles: ResultTile[]
  stories: Result[]
}

/** The days of an ordered list, the newest first. */
export function libraryDays(results: readonly Result[]): LibraryDay[] {
  const byDay = new Map<number, Result[]>()
  for (const result of results) {
    const start = startOfDay(Date.parse(result.at))
    const day = byDay.get(start)
    if (day === undefined) byDay.set(start, [result])
    else day.push(result)
  }
  return [...byDay].map(([start, ofDay]) => ({ start, tiles: resultTiles(ofDay), stories: ofDay.filter((result) => result.kind === 'story') }))
}

/** How a day is named: Today, Yesterday, else its date — with the year when it is not this year's. */
export function dayLabel(start: number, now: number): string {
  const today = startOfDay(now)
  if (start === today) return 'Today'
  if (start === startOfYesterday(now)) return 'Yesterday'
  const sameYear = new Date(start).getFullYear() === new Date(now).getFullYear()
  return new Date(start).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
}

/** What Library shows of an ordered list: the first `limit` Results the filter, the Epic and the search keep, by day. */
export function libraryView(
  results: readonly Result[],
  { filter, query, limit, epic = null }: { filter: LibraryFilter; query: string; limit: number; epic?: string | null },
): { days: LibraryDay[]; older: number } {
  const kept = results.filter((result) => matchesFilter(result, filter) && matchesEpic(result, epic) && matchesSearch(result, query))
  return { days: libraryDays(kept.slice(0, limit)), older: Math.max(0, kept.length - limit) }
}
