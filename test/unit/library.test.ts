// The pure rules of Library and of the line of Code stories under the tiles of Results (worfy-results ticket 06;
// ADR-0120, point 2; the spec's adviser decisions on Results and on Library; Seam 1): the Code stories counted from the
// start of yesterday, the days of Library — tiles on top, Code stories as rows under them — the filter by kind, the
// search by title, Ticket, PR and Session, and the 300 newest first with the older ones after «Show older».
//
// Days are the window's local days: every time below is built with the local Date constructor, so the test holds in
// any time zone.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Result } from '../../src/shared/results/result'
import { dayLabel, LIBRARY_PAGE, libraryDays, libraryEpics, libraryView, matchesEpic, matchesFilter, matchesSearch, startOfYesterday, storiesSinceYesterday } from '../../src/shared/results/library'

const local = (day: number, hour: number, minute = 0): number => new Date(2026, 11, day, hour, minute).getTime()
/** Saturday 2026-12-05, 10:00 local. */
const NOW = local(5, 10)
const NO_ORIGIN: Result['origin'] = { session: null, epic: null, ticket: null, pr: null, topic: null }

function result(kind: Result['kind'], id: string, at: number, origin: Partial<Result['origin']> = {}, title = `Title ${id}`): Result {
  return {
    id: `${kind}:${id}`,
    kind,
    title,
    at: new Date(at).toISOString(),
    origin: { ...NO_ORIGIN, ...origin },
    image: kind === 'story' ? { status: 'none', reason: 'story' } : kind === 'screenshot' || kind === 'clip' ? { status: 'evidence', path: `e/evidence/${id}.png`, darkPath: null, commit: null } : { status: 'none', reason: 'not-taken' },
    open: kind === 'story' ? { kind: 'story', path: `e/stories/${id}.md` } : kind === 'card' ? { kind: 'card', cardId: id } : kind === 'prototype' ? { kind: 'file', path: `p/${id}.html` } : { kind: 'evidence', path: `e/evidence/${id}.png` },
  }
}

const ids = (results: readonly Result[]): string[] => results.map((each) => each.id)

describe('the line of Code stories: counted from the start of yesterday', () => {
  it('yesterday starts at local midnight one day back', () => {
    expect(startOfYesterday(NOW)).toBe(local(4, 0))
    expect(startOfYesterday(local(5, 0, 0))).toBe(local(4, 0))
    expect(startOfYesterday(local(1, 9))).toBe(new Date(2026, 10, 30).getTime())
  })

  it('counts the Code stories from yesterday 00:00 on, and nothing else', () => {
    const results = [
      result('story', 's1', local(5, 9)),
      result('story', 's2', local(4, 0)),
      result('story', 's3', local(4, 23, 59)),
      result('story', 'old', local(3, 23, 59)),
      result('card', 'c1', local(5, 8)),
      result('screenshot', 'a', local(5, 7)),
    ]
    expect(storiesSinceYesterday(results, NOW)).toBe(3)
  })

  describe('in a zone whose summer time starts at midnight (America/Santiago, 2026-09-06 00:00 → 01:00)', () => {
    let zone: string | undefined
    beforeEach(() => {
      zone = process.env.TZ
      process.env.TZ = 'America/Santiago'
    })
    afterEach(() => {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    })

    it('yesterday starts at its own midnight, not at the hour today began', () => {
      const now = new Date(2026, 8, 6, 10).getTime()
      // The zone has the gap: Sunday 2026-09-06 begins at 01:00, Saturday at 00:00.
      expect(new Date(2026, 8, 6).getHours()).toBe(1)
      const early = Date.parse('2026-09-05T00:30:00-04:00')
      expect(startOfYesterday(now)).toBe(Date.parse('2026-09-05T00:00:00-04:00'))
      expect(storiesSinceYesterday([result('story', 's', early)], now)).toBe(1)
      const [day] = libraryDays([result('story', 's', early)])
      expect(dayLabel(day!.start, now)).toBe('Yesterday')
      expect(dayLabel(libraryDays([result('story', 't', now)])[0]!.start, now)).toBe('Today')
    })
  })

  it('none since yesterday — zero, and the line is not drawn', () => {
    expect(storiesSinceYesterday([result('story', 'old', local(2, 12)), result('card', 'c1', local(5, 9))], NOW)).toBe(0)
    expect(storiesSinceYesterday([], NOW)).toBe(0)
  })
})

describe('the days of Library', () => {
  it('one day per local date, the newest first; tiles on top, Code stories as rows under them', () => {
    const results = [
      result('story', 's1', local(5, 9)),
      result('card', 'c1', local(5, 8)),
      result('screenshot', 'a', local(5, 7), { epic: 'e', ticket: 1 }),
      result('screenshot', 'b', local(5, 6), { epic: 'e', ticket: 1 }),
      result('story', 's2', local(4, 23)),
      result('prototype', 'p1', local(4, 1)),
      result('clip', 'k', local(2, 12)),
    ]
    const days = libraryDays(results)
    expect(days.map((day) => day.start)).toEqual([local(5, 0), local(4, 0), local(2, 0)])
    expect(days[0]!.tiles.map((tile) => [tile.result.id, tile.more])).toEqual([
      ['card:c1', 0],
      ['screenshot:a', 1],
    ])
    expect(ids(days[0]!.stories)).toEqual(['story:s1'])
    expect(days[1]!.tiles.map((tile) => tile.result.id)).toEqual(['prototype:p1'])
    expect(ids(days[1]!.stories)).toEqual(['story:s2'])
    expect(days[2]!.tiles.map((tile) => tile.result.id)).toEqual(['clip:k'])
    expect(days[2]!.stories).toEqual([])
  })

  it('a day is named Today, Yesterday, or by its date', () => {
    expect(dayLabel(local(5, 0), NOW)).toBe('Today')
    expect(dayLabel(local(4, 0), NOW)).toBe('Yesterday')
    expect(dayLabel(local(2, 0), NOW)).toBe('Wed, Dec 2')
    expect(dayLabel(new Date(2025, 11, 2).getTime(), NOW)).toBe('Tue, Dec 2, 2025')
  })
})

describe('the filter by kind', () => {
  const all = [result('card', 'c', 1), result('prototype', 'p', 1), result('screenshot', 's', 1), result('clip', 'k', 1), result('story', 't', 1)]
  const kept = (filter: Parameters<typeof matchesFilter>[1]): string[] => ids(all.filter((each) => matchesFilter(each, filter)))

  it('All keeps every kind; Cards, Prototypes and Code stories one kind each', () => {
    expect(kept('all')).toEqual(ids(all))
    expect(kept('cards')).toEqual(['card:c'])
    expect(kept('prototypes')).toEqual(['prototype:p'])
    expect(kept('stories')).toEqual(['story:t'])
  })

  it('Screenshots keeps the screenshots and the clips of Evidence', () => {
    expect(kept('screenshots')).toEqual(['screenshot:s', 'clip:k'])
  })
})

describe('the search: by title, Ticket, PR and Session', () => {
  const shot = result('screenshot', 'a', 1, { epic: 'worfy-results', ticket: 6, pr: 2692 }, 'The Library over the Canvas')
  const board = result('card', 'b', 1, { session: '7f3a9c21-0000-4000-8000-000000000000', epic: 'worfy-memory', ticket: null }, 'Release board')

  it('by title, whatever the case', () => {
    expect(matchesSearch(shot, 'library')).toBe(true)
    expect(matchesSearch(shot, 'OVER THE')).toBe(true)
    expect(matchesSearch(board, 'library')).toBe(false)
  })

  it('by Ticket: its Epic, its number, or both as a Ticket is written', () => {
    expect(matchesSearch(shot, 'worfy-results 06')).toBe(true)
    expect(matchesSearch(shot, 'worfy-results/06')).toBe(true)
    expect(matchesSearch(shot, '06')).toBe(true)
    expect(matchesSearch(shot, 'worfy-results 07')).toBe(false)
    expect(matchesSearch(board, 'worfy-memory')).toBe(true)
  })

  it('by PR, with or without #', () => {
    expect(matchesSearch(shot, '#2692')).toBe(true)
    expect(matchesSearch(shot, '2692')).toBe(true)
    expect(matchesSearch(shot, '#2693')).toBe(false)
  })

  it('by Session id, its start as the window shows it', () => {
    expect(matchesSearch(board, '7f3a9c21')).toBe(true)
    expect(matchesSearch(shot, '7f3a9c21')).toBe(false)
  })

  it('a prototype by its Product Session topic', () => {
    const welcome = result('prototype', 'w', 1, { topic: 'onboarding' }, 'Welcome screen')
    expect(matchesSearch(welcome, 'onboarding')).toBe(true)
    expect(matchesSearch(welcome, 'welcome onboard')).toBe(true)
    expect(matchesSearch(shot, 'onboarding')).toBe(false)
  })

  it('every word of the query must be found; an empty query finds everything', () => {
    expect(matchesSearch(shot, 'library 2692')).toBe(true)
    expect(matchesSearch(shot, 'library 2693')).toBe(false)
    expect(matchesSearch(board, '   ')).toBe(true)
  })
})

describe('what Library shows: the 300 newest first, the older ones after «Show older»', () => {
  const many = Array.from({ length: 2 * LIBRARY_PAGE + 5 }, (_, index) => result('story', `s${String(index).padStart(4, '0')}`, NOW - index * 60_000))

  it('the first page holds the 300 newest; how many older ones are left', () => {
    const view = libraryView(many, { filter: 'all', query: '', limit: LIBRARY_PAGE })
    const shown = view.days.flatMap((day) => day.stories)
    expect(LIBRARY_PAGE).toBe(300)
    expect(shown).toHaveLength(300)
    expect(shown[0]!.id).toBe('story:s0000')
    expect(shown.at(-1)!.id).toBe('story:s0299')
    expect(view.older).toBe(305)
  })

  it('a larger limit takes the next ones', () => {
    const view = libraryView(many, { filter: 'all', query: '', limit: 2 * LIBRARY_PAGE })
    expect(view.days.flatMap((day) => day.stories)).toHaveLength(600)
    expect(view.older).toBe(5)
  })

  it('the filter and the search come before the page', () => {
    const mixed = [result('card', 'c1', local(5, 9), {}, 'Board'), result('story', 's1', local(5, 8), { pr: 12 }), result('story', 's2', local(5, 7), { pr: 13 })]
    expect(libraryView(mixed, { filter: 'stories', query: '', limit: 1 }).days.flatMap((day) => ids(day.stories))).toEqual(['story:s1'])
    expect(libraryView(mixed, { filter: 'stories', query: '', limit: 1 }).older).toBe(1)
    expect(libraryView(mixed, { filter: 'all', query: '#13', limit: 300 }).days.flatMap((day) => ids(day.stories))).toEqual(['story:s2'])
    expect(libraryView(mixed, { filter: 'cards', query: 'board', limit: 300 }).days.flatMap((day) => day.tiles.map((tile) => tile.result.id))).toEqual(['card:c1'])
  })
})

// The filter by Epic (worfy-epic-overview ticket 07): «View all in Library» of an Epic overview's Materials opens it.
describe('the filter by Epic', () => {
  const all = [
    result('screenshot', 'a', local(5, 9), { epic: 'shop-checkout', ticket: 1 }),
    result('story', 'b', local(5, 8), { epic: 'shop-search', ticket: 2 }),
    result('card', 'c', local(5, 7), { epic: 'shop-checkout' }),
    result('prototype', 'd', local(5, 6)),
  ]
  const shown = (view: ReturnType<typeof libraryView>): string[] => view.days.flatMap((day) => [...day.tiles.map((tile) => tile.result.id), ...ids(day.stories.filter((story) => !day.tiles.some((tile) => tile.result.id === story.id)))])

  it('keeps only the Results of the Epic; none keeps every one', () => {
    expect(all.filter((each) => matchesEpic(each, 'shop-checkout')).map((each) => each.id)).toEqual(['screenshot:a', 'card:c'])
    expect(all.filter((each) => matchesEpic(each, null))).toHaveLength(4)
    expect(shown(libraryView(all, { filter: 'all', query: '', limit: 300, epic: 'shop-checkout' }))).toEqual(['screenshot:a', 'card:c'])
    expect(shown(libraryView(all, { filter: 'all', query: '', limit: 300 }))).toHaveLength(4)
  })

  it('goes with the filter by kind and the search', () => {
    expect(shown(libraryView(all, { filter: 'cards', query: '', limit: 300, epic: 'shop-checkout' }))).toEqual(['card:c'])
    expect(shown(libraryView(all, { filter: 'all', query: 'title b', limit: 300, epic: 'shop-checkout' }))).toEqual([])
  })

  it('the Epics to choose from: each Epic a Result came from, by name, and the one asked for even without a Result', () => {
    expect(libraryEpics(all)).toEqual(['shop-checkout', 'shop-search'])
    expect(libraryEpics(all, 'shop-admin')).toEqual(['shop-admin', 'shop-checkout', 'shop-search'])
    expect(libraryEpics([], null)).toEqual([])
  })
})
