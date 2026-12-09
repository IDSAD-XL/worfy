// What the section Results of the Project panel's tab Work shows (worfy-results ticket 05; ADR-0120, points 1 and 2;
// the spec's adviser decisions on Results): tiles — only Results with a picture, the newest first, the screenshots of
// one Ticket in one tile with «+N» (resultTiles of src/shared/results/rules.ts) — four in a 2×2 grid, or one row of two
// while the owner owes more than one Ask (Q30). When nothing with a picture came in 7 days, no tiles: the heading stays.
// A row of In work shows the picture of its Ticket's newest Result that has one.
//
// Pure: the section (Results.tsx) reads the list main sent (results-store.ts) and draws what this answers. Not named
// results.ts: on a file system that ignores case, `./Results` would find that file before Results.tsx.
import type { Result, ResultKind } from '../../shared/results/result'
import { resultTiles, type ResultTile } from '../../shared/results/rules'

/** The media query of a dark system theme: worfy follows the system's (theme/tokens.css). */
export const DARK_THEME = '(prefers-color-scheme: dark)'

/** How long Results keeps its tiles after the newest Result with a picture came: 7 days. */
export const RESULTS_QUIET_MS = 7 * 24 * 60 * 60 * 1000

/** A 2×2 grid of four tiles, or one row of two. */
export type ResultsLayout = 'grid' | 'row'

/** The layout while the owner owes `needYou` Asks: one row when more than one (Q30), else the grid. */
export const resultsLayoutOf = (needYou: number): ResultsLayout => (needYou > 1 ? 'row' : 'grid')

/** The tiles a layout holds at most. */
export const TILES_OF: Readonly<Record<ResultsLayout, number>> = { grid: 4, row: 2 }

/**
 * The tiles Results shows of the ordered list `results` at `now`: the first ones of resultTiles, as many as the layout
 * holds; none when the newest of them came more than RESULTS_QUIET_MS ago, or there is none.
 */
export function shownTiles(results: readonly Result[], now: number, layout: ResultsLayout): ResultTile[] {
  const tiles = resultTiles(results)
  const newest = tiles[0]
  if (newest === undefined || now - Date.parse(newest.result.at) > RESULTS_QUIET_MS) return []
  return tiles.slice(0, TILES_OF[layout])
}

/** How many tiles the row of an Epic's Results holds in the Materials tab of its overview. */
export const EPIC_TILES = 4

/**
 * The row of tiles of Epic `epic` in the Materials tab of its overview (worfy-epic-overview ticket 07): the same tiles as
 * Results — only Results with a picture, the newest first, the screenshots of one Ticket in one tile with «+N» — of that
 * Epic alone, however old; EPIC_TILES at most. The rest are in Library, opened on the Epic.
 */
export function epicTiles(results: readonly Result[], epic: string): ResultTile[] {
  return resultTiles(results.filter((result) => result.origin.epic === epic)).slice(0, EPIC_TILES)
}

/**
 * The picture of Ticket `num` of Epic `epic` for its row in In work: its newest Result with an Evidence picture (a
 * screenshot or a clip); null when it has none. A Linked machine's window gets it too, its file fetched from that
 * Machine by the Result (worfy-results ticket 13). A Card's picture is not a row's: it is taken only while its own tile is on screen (worfy-results ticket 07).
 */
export function ticketPicture(results: readonly Result[], epic: string, num: number): Result | null {
  return results.find((result) => result.image.status === 'evidence' && result.origin.epic === epic && result.origin.ticket === num) ?? null
}

/**
 * The React key of a Result's picture: its id and the commit of its file — for a Card, the files of its pictures, not
 * its version: a Card whose data changes keeps the page of a picture under way (CardSnapshot.tsx). Another Result, or the
 * same one from a new commit or a new picture, is a new picture, and one that failed to load before is tried again
 * (ResultPicture.tsx).
 */
export const pictureKey = (result: Result): string =>
  `${result.id}@${result.image.status === 'evidence' ? (result.image.commit ?? '') : result.image.status === 'picture' ? `${result.image.light ?? ''}:${result.image.dark ?? ''}` : result.image.reason}`

/** The kind of a Result in words, as a tile and a screen reader say it. */
export const KIND_LABELS: Readonly<Record<ResultKind, string>> = { card: 'Card', prototype: 'Prototype', screenshot: 'Screenshot', clip: 'Clip', story: 'Code story' }

/** How long ago `at` (ISO) was at `now`: «just now», «5 min ago», «3 h ago», «2 d ago». */
export function resultAge(at: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.floor(hours / 24)} d ago`
}

/**
 * What a screen reader hears of a tile: its title, its kind and its time, where it came from (`from`, the Library), then
 * the other screenshots it stands for. It starts with the text the tile shows, in that order, so the name a voice user
 * reads off the screen works (axe: label-content-name-mismatch); the picture and «+N» are hidden from it.
 */
export function tileLabel(tile: ResultTile, now: number, from = ''): string {
  const { result, more } = tile
  const origin = from === '' ? '' : `, ${from}`
  const others = more === 0 ? '' : `, ${more} more ${more === 1 ? 'screenshot' : 'screenshots'}`
  return `${result.title}, ${KIND_LABELS[result.kind]}, ${resultAge(result.at, now)}${origin}${others}`
}
