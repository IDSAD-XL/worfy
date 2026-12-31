// The section Results of the Project panel's tab Work (worfy-results ticket 05; ADR-0120, points 1, 2, 4 and 6; the
// spec's adviser decisions on Results, on opening and on Linked machine; Q28, Q30, Q56). Between Needs you and In work:
// tiles — only Results with a picture, the newest first — four in a 2×2 grid, or one row of two while the owner owes
// more than one Ask; the screenshots of one Ticket in one tile with «+N»; a screenshot in worfy's theme, a clip's first
// frame with ▶; a drawn tile — the icon of the kind and the title — for a Card and a prototype, whose pictures are not
// taken yet. Seven days with nothing that has a picture leave only the heading. A tile opens its Result where it
// belongs: a Card's details in the panel with Open on Canvas, a screenshot over the window, a clip playing over it, a
// prototype in its viewer inside worfy (ticket 12) with «Open in the default program», a Code story in its Story view. A row of In work shows the picture of its Ticket's
// Result. A Linked machine's window shows «Preview on the other Machine» in place of every picture.
//
// Seam 1 — the pure rules of results-tiles.ts; Seam 3 — the section through the panel, against a fake bridge whose
// `results.get` answers the list a test sets.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ask } from '../../src/shared/asks/asks'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { PipelineSnapshot } from '../../src/shared/ipc/pipeline'
import type { Result } from '../../src/shared/results/result'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'
import type { StoryFile } from '../../src/shared/stories/schema'
import { pictureAtWidth, resultFileUrl, TILE_PICTURE_WIDTH } from '../../src/shared/images'
import { evidenceFileAt } from '../../src/shared/workflow/evidence'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import type { InWorkInput } from '../../src/renderer/project-panel/in-work'
import { nameHoldsVisibleText } from './accessible-name'

const state = vi.hoisted(() => ({ input: null as unknown as InWorkInput }))

vi.mock('../../src/renderer/project-panel/in-work-sources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/project-panel/in-work-sources')>()),
  useInWorkInput: () => state.input,
}))
vi.mock('../../src/renderer/settings/useAppSettings', () => ({
  useAppSettings: (select?: (settings: ReturnType<typeof defaultAppSettings>) => unknown) => (select ? select(defaultAppSettings()) : defaultAppSettings()),
  setAppSettings: () => Promise.resolve(undefined),
}))

const { epicTiles, RESULTS_QUIET_MS, resultsLayoutOf, shownTiles, ticketPicture, tileLabel } = await import('../../src/renderer/project-panel/results-tiles')
const { ProjectPanel } = await import('../../src/renderer/project-panel/ProjectPanel')
const { Results, ResultsList } = await import('../../src/renderer/project-panel/Results')
const { openResult } = await import('../../src/renderer/project-panel/open-result')
const { InWork } = await import('../../src/renderer/project-panel/InWork')
const { WORK_SECTIONS } = await import('../../src/renderer/project-panel/work-sections')
const { resultsActions } = await import('../../src/renderer/project-panel/results-actions')
const { acceptResults, useResultLists } = await import('../../src/renderer/project-panel/results-store')
const { useAskLists } = await import('../../src/renderer/project-panel/asks-store')
const { shownTabs } = await import('../../src/renderer/project-panel/tab')
const { useNavigation } = await import('../../src/renderer/session/navigation')
const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
const { useCanvasRequests } = await import('../../src/renderer/find/canvas-requests')
const { useStoryView } = await import('../../src/renderer/stories/open')
const { isToastShown, resetToasts, toasts } = await import('../../src/renderer/toast/toasts')

// ── fixtures ────────────────────────────────────────────────────────────────────────────────

/** A Project id with a project label: the Evidence store is named by it. */
const PROJECT = 'alpha-0000000a'
const NOW = Date.parse('2026-12-05T12:00:00Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const COMMIT = 'a'.repeat(40)
const at = (msAgo: number): string => new Date(NOW - msAgo).toISOString()
const NO_ORIGIN: Result['origin'] = { session: null, epic: null, ticket: null, pr: null, topic: null }

function screenshot(path: string, msAgo: number, over: { epic?: string; ticket?: number; title?: string; darkPath?: string | null; machine?: 'other' } = {}): Result {
  return {
    id: `screenshot:${path}`,
    kind: 'screenshot',
    title: over.title ?? 'The hub of Asks',
    at: at(msAgo),
    origin: { ...NO_ORIGIN, epic: over.epic ?? 'worfy-memory', ticket: over.ticket ?? 4, pr: 2619 },
    image: over.machine === 'other' ? { status: 'none', reason: 'other-machine' } : { status: 'evidence', path, darkPath: over.darkPath ?? null, commit: COMMIT },
    open: { kind: 'evidence', path },
  }
}

function clip(path: string, msAgo: number, machine?: 'other'): Result {
  return {
    ...screenshot(path, msAgo, machine === undefined ? { ticket: 9 } : { ticket: 9, machine }),
    id: `clip:${path}`,
    kind: 'clip',
    title: 'Typing while the picture is taken',
  }
}

function card(cardId: string, msAgo: number, over: { machine?: 'other'; session?: string } = {}): Result {
  return {
    id: `card:${cardId}`,
    kind: 'card',
    title: `Board ${cardId}`,
    at: at(msAgo),
    origin: { ...NO_ORIGIN, session: over.session ?? null, epic: 'worfy-memory', ticket: 2 },
    image: { status: 'none', reason: over.machine === 'other' ? 'other-machine' : 'not-taken' },
    open: { kind: 'card', cardId },
  }
}

function prototype(file: string, msAgo: number, machine?: 'other'): Result {
  return {
    id: `prototype:panel/${file}`,
    kind: 'prototype',
    title: file.replace(/\.html$/u, ''),
    at: at(msAgo),
    origin: { ...NO_ORIGIN, topic: 'panel' },
    image: { status: 'none', reason: machine === 'other' ? 'other-machine' : 'not-taken' },
    open: { kind: 'file', path: `docs/product/panel/${file}` },
  }
}

function story(path: string, msAgo: number): Result {
  return {
    id: `story:${path}`,
    kind: 'story',
    title: 'The cart total',
    at: at(msAgo),
    origin: { ...NO_ORIGIN, epic: 'demo-cart', ticket: 4, pr: 31 },
    image: { status: 'none', reason: 'story' },
    open: { kind: 'story', path },
  }
}

const savedStory = (key: string, msAgo: number): Result => ({ ...story('x', msAgo), id: `saved-story:${key}`, open: { kind: 'saved-story', key } })

const src = (path: string): string => evidenceFileAt(PROJECT, path, COMMIT)!
/** The address a tile asks its picture at: no wider than the tile shows it (worfy-polish ticket 225). */
const tile = (path: string): string => pictureAtWidth(src(path), TILE_PICTURE_WIDTH)

function ask(id: string): Ask {
  return { id, kind: 'question', projectId: PROJECT, title: `Question ${id}`, at: at(HOUR), sent: null } as unknown as Ask
}

// ── a fake bridge ───────────────────────────────────────────────────────────────────────────

let list: Result[] = []
let asks: Ask[] = []
let asked: { channel: string; input: unknown }[] = []
let answers: Record<string, (input: unknown) => unknown> = {}
/** What main says on a channel with no answer. */
let refused: Record<string, string> = {}
/** The listeners of main's events, by the id `on` gave; an `off` one has no channel. */
let events: { channel: string; handler: (payload: unknown) => void }[] = []

/** main sends `payload` on `channel` to the window. */
function send(channel: string, payload: unknown): void {
  for (const each of events.filter((event) => event.channel === channel)) each.handler(payload)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  list = []
  asks = []
  asked = []
  events = []
  refused = {}
  answers = {
    'results.get': () => ({ projectId: PROJECT, results: list }),
    'results.close': () => ({ closed: true }),
    'asks.get': () => ({ projectId: PROJECT, revision: 1, asks }),
    'shell.openInEditor': () => ({}),
    'results.prototype.open': () => ({ token: 'viewer-1', partition: 'worfy-prototype-viewer', src: 'worfy-prototype://prototypes-0000000a/panel/board.html' }),
    'results.prototype.close': () => ({ closed: true }),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: refused[channel] ?? `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      events.push({ channel, handler })
      return events.length
    },
    off: (id: number) => {
      events[id - 1] = { channel: '', handler: () => undefined }
    },
  } as unknown as WorfyBridge
  useResultLists.setState({ byProject: {}, failed: {} })
  useAskLists.setState({ byProject: {} })
  shownTabs.setState({ byProject: {} })
  useNavigation.setState({ view: 'session', opened: {}, offCanvas: {} })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function settle() {
  await act(async () => {
    for (let round = 0; round < 8; round += 1) await Promise.resolve()
  })
}

/** The panel with Results as its one Work section, the list and the Asks a test set. */
async function mount(results: Result[], owed: Ask[] = []) {
  list = results
  asks = owed
  render(<ProjectPanel blocks={[]} projectId={PROJECT} nodeId="orch" sessionId={null} workSections={[{ id: 'results', Component: Results }]} />)
  await settle()
}

const section = () => screen.queryByTestId('results')
const tiles = () => screen.queryAllByTestId('result-tile')

// ── Seam 1: the rules ───────────────────────────────────────────────────────────────────────

describe('Results: which tiles', () => {
  it('only Results with a picture are tiles, the newest first: a Code story never is', () => {
    const results = [story('demo-cart/story.md', HOUR), card('c1', 2 * HOUR), screenshot('m/evidence/a.png', 3 * HOUR), prototype('board.html', 4 * HOUR)]
    expect(shownTiles(results, NOW, 'grid').map((tile) => tile.result.id)).toEqual(['card:c1', 'screenshot:m/evidence/a.png', 'prototype:panel/board.html'])
  })

  it('four in the 2×2 grid, two in one row', () => {
    const results = [1, 2, 3, 4, 5, 6].map((hours) => card(`c${hours}`, hours * HOUR))
    expect(shownTiles(results, NOW, 'grid').map((tile) => tile.result.id)).toEqual(['card:c1', 'card:c2', 'card:c3', 'card:c4'])
    expect(shownTiles(results, NOW, 'row').map((tile) => tile.result.id)).toEqual(['card:c1', 'card:c2'])
  })

  it('one row while the owner owes more than one Ask, else the grid (Q30)', () => {
    expect([0, 1, 2, 5].map(resultsLayoutOf)).toEqual(['grid', 'grid', 'row', 'row'])
  })

  it('the screenshots of one Ticket are one tile with «+N»', () => {
    const results = [screenshot('m/evidence/a.png', HOUR), screenshot('m/evidence/b.png', 2 * HOUR), card('c1', 3 * HOUR), screenshot('m/evidence/c.png', 4 * HOUR), screenshot('m/evidence/d.png', 5 * HOUR, { ticket: 5 })]
    expect(shownTiles(results, NOW, 'grid').map((tile) => [tile.result.id, tile.more])).toEqual([
      ['screenshot:m/evidence/a.png', 2],
      ['card:c1', 0],
      ['screenshot:m/evidence/d.png', 0],
    ])
  })

  it('7 days with nothing that has a picture: no tiles, however many Code stories came', () => {
    const quiet = [story('s/1.md', HOUR), card('c1', RESULTS_QUIET_MS + HOUR), screenshot('m/evidence/a.png', 9 * DAY)]
    expect(shownTiles(quiet, NOW, 'grid')).toEqual([])
    expect(shownTiles([], NOW, 'grid')).toEqual([])
  })

  it('one Result with a picture in 7 days brings the newest tiles back, older ones too', () => {
    const results = [card('c1', 6 * DAY), screenshot('m/evidence/a.png', 20 * DAY)]
    expect(shownTiles(results, NOW, 'grid').map((tile) => tile.result.id)).toEqual(['card:c1', 'screenshot:m/evidence/a.png'])
  })

  it('a screen reader hears the title, the kind and the time, and the screenshots a tile stands for', () => {
    expect(tileLabel({ result: card('c1', 3 * HOUR), more: 0 }, NOW)).toBe('Board c1, Card, 3 h ago')
    expect(tileLabel({ result: screenshot('m/evidence/a.png', 5 * 60_000), more: 5 }, NOW)).toBe('The hub of Asks, Screenshot, 5 min ago, 5 more screenshots')
    expect(tileLabel({ result: clip('m/evidence/v.webm', 2 * DAY), more: 0 }, NOW)).toBe('Typing while the picture is taken, Clip, 2 d ago')
  })

  // worfy-epic-overview ticket 07: the row of tiles in the Materials tab of an Epic overview.
  it('the tiles of one Epic: its Results with a picture, newest first, the screenshots of a Ticket in one tile, however old; four at most', () => {
    const results = [
      story('demo-cart/story.md', HOUR),
      screenshot('m/evidence/a.png', 2 * HOUR),
      screenshot('m/evidence/b.png', 3 * HOUR),
      prototype('board.html', 4 * HOUR),
      card('c1', 30 * DAY),
      screenshot('s/evidence/x.png', 5 * HOUR, { epic: 'shop-search' }),
    ]
    expect(epicTiles(results, 'worfy-memory').map((tile) => [tile.result.id, tile.more])).toEqual([
      ['screenshot:m/evidence/a.png', 1],
      ['card:c1', 0],
    ])
    expect(epicTiles(results, 'demo-cart')).toEqual([])
    const many = [1, 2, 3, 4, 5, 6].map((hours) => card(`c${hours}`, hours * HOUR))
    expect(epicTiles(many, 'worfy-memory').map((tile) => tile.result.id)).toEqual(['card:c1', 'card:c2', 'card:c3', 'card:c4'])
  })

  it('the picture of a Ticket in In work: its newest Result with an Evidence picture, none for a drawn Card or a Linked machine', () => {
    const results = [card('c1', HOUR), screenshot('m/evidence/b.png', 2 * HOUR), screenshot('m/evidence/a.png', 3 * HOUR), screenshot('m/evidence/z.png', 4 * HOUR, { ticket: 7, machine: 'other' })]
    expect(ticketPicture(results, 'worfy-memory', 4)?.id).toBe('screenshot:m/evidence/b.png')
    expect(ticketPicture(results, 'worfy-memory', 2)).toBeNull()
    expect(ticketPicture(results, 'worfy-memory', 7)).toBeNull()
  })
})

// ── Seam 3: the section through the panel ───────────────────────────────────────────────────

describe('Results in the Project panel', () => {
  it('stands between Needs you and In work on the tab Work', () => {
    expect(WORK_SECTIONS.map((each) => each.id)).toEqual(['needs-you', 'results', 'in-work', 'waiting'])
  })

  it('a tile with a picture: the Evidence file of its commit, the dark shot for a dark worfy; a Card is a drawn tile', async () => {
    await mount([screenshot('worfy-memory/evidence/04-hub-light.png', HOUR, { darkPath: 'worfy-memory/evidence/04-hub-dark.png' }), card('c1', 2 * HOUR)])
    expect(asked.filter((each) => each.channel === 'results.get').map((each) => each.input)).toEqual([{ projectId: PROJECT }])
    const [shot, board] = tiles()
    const img = shot!.querySelector('img')!
    expect(img.getAttribute('src')).toBe(tile('worfy-memory/evidence/04-hub-light.png'))
    expect(shot!.querySelector('source')!.getAttribute('media')).toBe('(prefers-color-scheme: dark)')
    expect(shot!.querySelector('source')!.getAttribute('srcset')).toBe(tile('worfy-memory/evidence/04-hub-dark.png'))
    expect(within(board!).getByTestId('result-drawn').textContent).toBe('Board c1')
    expect(within(board!).getByTestId('result-drawn').querySelector('svg')).not.toBeNull()
    expect(board!.querySelector('img')).toBeNull()
  })

  it('a clip shows its first frame with ▶', async () => {
    await mount([clip('worfy-memory/evidence/09-typing.webm', HOUR)])
    const video = within(tiles()[0]!).getByTestId('result-clip').querySelector('video')!
    expect(video.getAttribute('src')).toBe(src('worfy-memory/evidence/09-typing.webm'))
    expect(video.getAttribute('preload')).toBe('metadata')
    // Until its first frame is there, the outline and the words of a long wait have the middle of the tile.
    expect(within(tiles()[0]!).queryByTestId('result-play')).toBeNull()
    fireEvent.loadedMetadata(video)
    expect(within(tiles()[0]!).getByTestId('result-play').textContent).toBe('▶')
  })

  it('a prototype is a drawn tile too', async () => {
    await mount([prototype('board.html', HOUR)])
    expect(within(tiles()[0]!).getByTestId('result-drawn').getAttribute('data-kind')).toBe('prototype')
  })

  it('«+N» on the tile of a Ticket with several screenshots', async () => {
    await mount([screenshot('m/evidence/a.png', HOUR), screenshot('m/evidence/b.png', 2 * HOUR), screenshot('m/evidence/c.png', 3 * HOUR)])
    expect(tiles()).toHaveLength(1)
    expect(within(tiles()[0]!).getByTestId('result-more').textContent).toBe('+2')
  })

  it('the 2×2 grid, and one row of two when more than one Ask waits', async () => {
    const results = [1, 2, 3, 4, 5].map((hours) => card(`c${hours}`, hours * HOUR))
    await mount(results)
    expect(screen.getByTestId('results-tiles').getAttribute('data-layout')).toBe('grid')
    expect(tiles()).toHaveLength(4)
    cleanup()
    await mount(results, [ask('a1'), ask('a2')])
    expect(screen.getByTestId('results-tiles').getAttribute('data-layout')).toBe('row')
    expect(tiles()).toHaveLength(2)
  })

  it('an Ask whose answer is already sent does not count: two Asks, one sent — still the 2×2 grid', async () => {
    const sent = { ...ask('a2'), sent: { at: NOW - HOUR, state: 'sent' } } as Ask
    await mount([1, 2, 3, 4].map((hours) => card(`c${hours}`, hours * HOUR)), [ask('a1'), sent])
    expect(screen.getByTestId('results-tiles').getAttribute('data-layout')).toBe('grid')
    expect(tiles()).toHaveLength(4)
  })

  it('a screenshot that does not load leaves the drawn tile; so does a clip', async () => {
    await mount([screenshot('m/evidence/a.png', HOUR), clip('m/evidence/v.webm', 2 * HOUR)])
    const [shot, video] = tiles()
    fireEvent.error(shot!.querySelector('img')!)
    expect(within(shot!).getByTestId('result-drawn').textContent).toBe('The hub of Asks')
    expect(shot!.querySelector('img')).toBeNull()
    fireEvent.error(video!.querySelector('video')!)
    expect(within(video!).getByTestId('result-drawn').getAttribute('data-kind')).toBe('clip')
    expect(video!.querySelector('video')).toBeNull()
  })

  it('a picture that failed is tried again when its Result comes from a new commit', async () => {
    const old = screenshot('m/evidence/a.png', HOUR)
    await mount([old])
    fireEvent.error(tiles()[0]!.querySelector('img')!)
    expect(within(tiles()[0]!).getByTestId('result-drawn')).toBeTruthy()
    const moved = { ...old, image: { ...old.image, commit: 'b'.repeat(40) } } as Result
    act(() => acceptResults({ projectId: PROJECT, results: [moved] }))
    expect(tiles()[0]!.querySelector('img')!.getAttribute('src')).toBe(pictureAtWidth(evidenceFileAt(PROJECT, 'm/evidence/a.png', 'b'.repeat(40))!, TILE_PICTURE_WIDTH))
  })

  it('a picture of the folder asks at the time of its file, so a file written again is another address; one of a commit asks without it (worfy-polish ticket 229)', async () => {
    const old = screenshot('m/evidence/a.png', HOUR)
    const fromFolder = { ...old, image: { ...old.image, commit: null } } as Result
    await mount([fromFolder])
    const folderTile = (result: Result) => pictureAtWidth(evidenceFileAt(PROJECT, 'm/evidence/a.png', null)!, TILE_PICTURE_WIDTH, Date.parse(result.at))
    expect(tiles()[0]!.querySelector('img')!.getAttribute('src')).toBe(folderTile(fromFolder))
    const written = { ...fromFolder, at: at(0) } as Result
    act(() => acceptResults({ projectId: PROJECT, results: [written] }))
    const again = tiles()[0]!.querySelector('img')!.getAttribute('src')
    expect(again).toBe(folderTile(written))
    expect(again).not.toBe(folderTile(fromFolder))
    act(() => acceptResults({ projectId: PROJECT, results: [old] }))
    expect(tiles()[0]!.querySelector('img')!.getAttribute('src')).toBe(tile('m/evidence/a.png'))
  })

  it('7 days to the millisecond still keep the tiles; a millisecond more does not', () => {
    expect(shownTiles([card('c1', RESULTS_QUIET_MS)], NOW, 'grid')).toHaveLength(1)
    expect(shownTiles([card('c1', RESULTS_QUIET_MS + 1)], NOW, 'grid')).toEqual([])
  })

  it('7 days with nothing that has a picture: the heading, no tiles', async () => {
    await mount([story('demo-cart/story.md', HOUR), card('c1', 8 * DAY)])
    expect(within(section()!).getByRole('heading', { name: 'Results' })).toBeTruthy()
    expect(tiles()).toEqual([])
  })

  it('a Project without Code stories and Evidence: Results with what it has — Cards and prototypes', async () => {
    await mount([card('c1', HOUR), prototype('board.html', 2 * HOUR)])
    expect(tiles().map((tile) => tile.getAttribute('data-kind'))).toEqual(['card', 'prototype'])
    cleanup()
    await mount([])
    expect(within(section()!).getByRole('heading', { name: 'Results' })).toBeTruthy()
    expect(tiles()).toEqual([])
  })

  it('a tile’s name holds the text it shows, in that order — with a picture, drawn, with «+N», from another Machine (axe: label-content-name-mismatch)', async () => {
    const stamp = '0123456789abcdef'
    const pictured: Result = { ...card('c2', 30 * 60_000), image: { status: 'picture', stamp, light: `c2.${stamp}.light.png`, dark: null, gaveUp: false } }
    const several = [screenshot('m/evidence/a.png', HOUR), screenshot('m/evidence/b.png', 2 * HOUR)]
    await mount([pictured, card('c1', 3 * HOUR), ...several, screenshot('m/evidence/z.png', 4 * HOUR, { ticket: 9, machine: 'other' })])
    expect(tiles()).toHaveLength(4)
    for (const tile of tiles()) expect(nameHoldsVisibleText(tile), tile.getAttribute('data-result')!).toMatchObject({ holds: true })
    expect(tiles()[1]!.getAttribute('aria-label')).toBe('Board c1, Card, 3 h ago')
  })

  it('the tiles are buttons in the order of Tab, each named by its title, kind and time', async () => {
    await mount([card('c1', 3 * HOUR), screenshot('m/evidence/a.png', 5 * HOUR)])
    const buttons = within(screen.getByTestId('results-tiles')).getAllByRole('button')
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['Board c1, Card, 3 h ago', 'The hub of Asks, Screenshot, 5 h ago'])
    for (const button of buttons) expect(button.tabIndex).toBe(0)
    expect(buttons[0]!.querySelector('time')!.getAttribute('dateTime')).toBe(at(3 * HOUR))
  })

  // worfy-polish ticket 221: the shapes of hover in theme/tokens.css. A tile, a tab — a block with room and a radius; View
  // all, the line of Code stories, Open on Canvas and «← Work» — text links that underline.
  it('tiles and tabs hover as rounded blocks; View all, Code stories, Open on Canvas and «← Work» are text links', async () => {
    await mount([card('c1', HOUR), story('stories/s.json', 2 * HOUR)])
    for (const tile of tiles()) expect([...tile.classList], tile.getAttribute('aria-label') ?? '').toEqual(expect.arrayContaining(['w-hover-block', 'w-hover-block--flush']))
    for (const tab of screen.getAllByRole('tab')) expect(tab.classList.contains('w-hover-block'), tab.textContent ?? '').toBe(true)
    expect(screen.getByRole('button', { name: 'View all' }).classList.contains('w-link')).toBe(true)
    expect(screen.getByTestId('results-stories').classList.contains('w-link')).toBe(true)
    fireEvent.click(tiles()[0]!)
    const detail = screen.getByTestId('project-panel-detail')
    expect(within(detail).getByRole('button', { name: 'Open on Canvas' }).classList.contains('w-link')).toBe(true)
    expect(within(detail).getByRole('button', { name: 'Back to Work' }).classList.contains('w-link')).toBe(true)
  })

  it('leaves the list with results.close when it goes', async () => {
    await mount([card('c1', HOUR)])
    cleanup()
    await settle()
    expect(asked.filter((each) => each.channel === 'results.close').map((each) => each.input)).toEqual([{ projectId: PROJECT }])
  })
})

// worfy-polish ticket 621.
describe('Results: while the list is read', () => {
  /** The panel while main has not answered `results.get`; `answer` gives each read its answer, the oldest first. */
  async function mountReading(owed: Ask[] = []) {
    const reads: ((reply: unknown) => void)[] = []
    asks = owed
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const { invoke } = bridge
    bridge.invoke = (channel, input) => (channel === 'results.get' ? new Promise((done) => reads.push(done)) : invoke(channel, input))
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    render(<ProjectPanel blocks={[]} projectId={PROJECT} nodeId="orch" sessionId={null} workSections={[{ id: 'results', Component: Results }]} />)
    await settle()
    return async (reply: unknown) => {
      reads.shift()!(reply)
      await settle()
    }
  }
  const outlines = () => screen.queryByTestId('results-loading')
  const shapes = () => outlines()!.querySelector<HTMLElement>('[aria-hidden="true"]')!
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

  it('the heading and the outlines of the tiles, seen after 150 ms, until the list is there', async () => {
    const answer = await mountReading()
    expect(within(section()!).getByRole('heading', { name: 'Results' })).toBeTruthy()
    // Nobody knows yet whether there will be a tile: no room is held before the outlines are seen, then that of one row.
    expect([section()!.querySelector('.w-results__frame'), outlines()!.style.position]).toEqual([null, 'absolute'])
    wait(150)
    expect(shapes().querySelectorAll('.w-results__frame')).toHaveLength(2)
    expect(outlines()!.style.position).toBe('')
    expect(within(outlines()!).getByRole('status').textContent).toBe('Loading the Results\u2026')
    expect(tiles()).toEqual([])
    await answer({ ok: true, value: { projectId: PROJECT, results: [card('c1', HOUR)] } })
    expect([outlines(), tiles().length]).toEqual([null, 1])
  })

  it('a quick answer with nothing to show moves nothing: no outline had a room', async () => {
    const answer = await mountReading()
    const before = section()!.querySelectorAll('.w-results__frame').length
    await answer({ ok: true, value: { projectId: PROJECT, results: [] } })
    expect([before, outlines(), tiles().length]).toEqual([0, null, 0])
  })

  it('a refusal is said with its reason, and Retry reads the list again', async () => {
    const answer = await mountReading()
    await answer({ ok: false, error: 'the disk is full' })
    expect(outlines()).toBeNull()
    expect(within(section()!).getByRole('alert').textContent).toContain('The Results were not read: the disk is full')
    fireEvent.click(within(section()!).getByRole('button', { name: 'Retry' }))
    await settle()
    expect([screen.queryByRole('alert'), outlines() !== null]).toEqual([null, true])
    await answer({ ok: true, value: { projectId: PROJECT, results: [card('c1', HOUR)] } })
    expect(tiles()).toHaveLength(1)
  })

  it('a list main sends by itself after a refusal takes its place', async () => {
    const answer = await mountReading()
    await answer({ ok: false, error: 'the disk is full' })
    // The listener of `results.changed`, which the store sets once for the window: an earlier test may have done so.
    act(() => acceptResults({ projectId: PROJECT, results: [card('c1', HOUR)] }))
    expect([screen.queryByRole('alert'), tiles().length]).toEqual([null, 1])
  })

  it('a refusal that comes after a list main sent by itself does not hide that list', async () => {
    const answer = await mountReading()
    act(() => acceptResults({ projectId: PROJECT, results: [card('c1', HOUR)] }))
    await answer({ ok: false, error: 'the disk is full' })
    expect([screen.queryByRole('alert'), tiles().length]).toEqual([null, 1])
  })

  it('a tile whose picture is on its way shows an outline in its place, after 150 ms; the picture or a failure ends it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    await mount([screenshot('m/evidence/a.png', HOUR), clip('m/evidence/v.webm', 2 * HOUR), screenshot('m/evidence/b.png', 3 * HOUR, { ticket: 5 }), card('c1', 4 * HOUR)])
    const loading = () => tiles().map((each) => within(each).queryByTestId('picture-loading') !== null)
    expect(loading()).toEqual([false, false, false, false])
    wait(150)
    // The Card has no picture yet: its drawn tile waits for nothing.
    expect(loading()).toEqual([true, true, true, false])
    fireEvent.load(tiles()[0]!.querySelector('img')!)
    fireEvent.loadedMetadata(tiles()[1]!.querySelector('video')!)
    fireEvent.error(tiles()[2]!.querySelector('img')!)
    expect(loading()).toEqual([false, false, false, false])
  })
})

describe('Results: opening each kind', () => {
  it('a Card: its details in the panel — the picture, Open on Canvas centers the Canvas on its Node — and «← Work» back', async () => {
    acceptLayoutState({
      projectId: PROJECT,
      layout: { nodes: [{ id: 'node-9', kind: 'card', x: 0, y: 0, w: 300, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: { cardId: 'c1' } }], viewport: { x: 0, y: 0, zoom: 1 } },
      revision: 1,
    } as never)
    await mount([card('c1', HOUR, { session: 'session-1234567890' })])
    fireEvent.click(tiles()[0]!)
    const detail = screen.getByTestId('result-card-detail')
    expect(screen.getByTestId('project-panel-detail').querySelector('h2')!.textContent).toBe('Board c1')
    expect(within(detail).getByTestId('result-drawn')).toBeTruthy()
    expect(within(detail).getByText('worfy-memory 02')).toBeTruthy()
    expect(within(detail).getByText('Session session-')).toBeTruthy()
    fireEvent.click(within(detail).getByRole('button', { name: 'Open on Canvas' }))
    expect(useNavigation.getState().view).toBe('canvas')
    expect(useCanvasRequests.getState().focus).toMatchObject({ projectId: PROJECT, nodeId: 'node-9' })
  })

  it('a Card no Node shows: Open on Canvas says so and the view stays', async () => {
    acceptLayoutState({ projectId: PROJECT, layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 2 } as never)
    await mount([card('c2', HOUR)])
    fireEvent.click(tiles()[0]!)
    fireEvent.click(screen.getByRole('button', { name: 'Open on Canvas' }))
    expect(screen.getByRole('status').textContent).toBe('No Node on the Canvas shows this Card.')
    expect(useNavigation.getState().view).toBe('session')
  })

  it('a screenshot opens over the window, in worfy’s theme', async () => {
    // A whole MediaQueryList as far as the panel reads it: a Card's tile follows the theme's changes too.
    const dark = vi.fn(() => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }))
    vi.stubGlobal('matchMedia', dark)
    await mount([screenshot('m/evidence/a-light.png', HOUR, { darkPath: 'm/evidence/a-dark.png' })])
    fireEvent.click(tiles()[0]!)
    expect(screen.getByTestId('image-overlay-image').getAttribute('src')).toBe(src('m/evidence/a-dark.png'))
    expect(dark).toHaveBeenCalledWith('(prefers-color-scheme: dark)')
    vi.unstubAllGlobals()
  })

  it('a clip plays over the window, muted, with its controls', async () => {
    await mount([clip('m/evidence/v.webm', HOUR)])
    fireEvent.click(tiles()[0]!)
    const video = screen.getByTestId('clip-overlay-video') as HTMLVideoElement
    expect(video.getAttribute('src')).toBe(src('m/evidence/v.webm'))
    expect(video.controls).toBe(true)
    expect(video.muted).toBe(true)
  })

  it('a prototype opens inside worfy, in its viewer: a <webview> of the page main gives, named by the prototype and its topic', async () => {
    await mount([prototype('board.html', HOUR)])
    fireEvent.click(tiles()[0]!)
    await settle()
    expect(asked.filter((each) => each.channel === 'results.prototype.open').map((each) => each.input)).toEqual([{ projectId: PROJECT, topic: 'panel', file: 'board.html' }])
    expect(asked.filter((each) => each.channel === 'shell.openInEditor')).toEqual([])
    const viewer = screen.getByRole('dialog', { name: 'board panel' })
    expect(viewer.getAttribute('data-testid')).toBe('prototype-viewer')
    const page = within(viewer).getByTestId('prototype-viewer-page')
    expect(page.tagName).toBe('WEBVIEW')
    expect(page.getAttribute('partition')).toBe('worfy-prototype-viewer')
    expect(page.getAttribute('src')).toBe('worfy-prototype://prototypes-0000000a/panel/board.html')
    for (const attribute of ['allowpopups', 'nodeintegration', 'preload', 'webpreferences']) expect(page.hasAttribute(attribute), attribute).toBe(false)
  })

  it('«Open in the default program» of the viewer opens it as before: shell.openInEditor, where main asks first', async () => {
    await mount([prototype('board.html', HOUR)])
    fireEvent.click(tiles()[0]!)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Open in the default program' }))
    await settle()
    expect(asked.filter((each) => each.channel === 'shell.openInEditor').map((each) => each.input)).toEqual([{ projectId: PROJECT, path: 'docs/product/panel/board.html' }])
    expect(screen.getByTestId('prototype-viewer')).toBeTruthy()
  })

  it('the viewer closes on Close, on Esc, and on Esc main saw inside its page — not on that of another viewer; main is told each time', async () => {
    await mount([prototype('board.html', HOUR)])
    const closes = () => asked.filter((each) => each.channel === 'results.prototype.close').map((each) => each.input)

    fireEvent.click(tiles()[0]!)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await settle()
    expect(screen.queryByTestId('prototype-viewer')).toBeNull()
    expect(closes()).toEqual([{ token: 'viewer-1' }])

    fireEvent.click(tiles()[0]!)
    await settle()
    fireEvent.keyDown(screen.getByTestId('prototype-viewer'), { key: 'Escape' })
    await settle()
    expect(screen.queryByTestId('prototype-viewer')).toBeNull()
    expect(closes()).toHaveLength(2)

    fireEvent.click(tiles()[0]!)
    await settle()
    act(() => send('results.prototype.escape', { token: 'another viewer' }))
    expect(screen.getByTestId('prototype-viewer')).toBeTruthy()
    act(() => send('results.prototype.escape', { token: 'viewer-1' }))
    await settle()
    expect(screen.queryByTestId('prototype-viewer')).toBeNull()
    expect(closes()).toHaveLength(3)
  })

  it('a prototype main does not open: the viewer says why, and «Open in the default program» still works', async () => {
    delete answers['results.prototype.open']
    await mount([prototype('board.html', HOUR)])
    fireEvent.click(tiles()[0]!)
    await settle()
    expect(screen.getByRole('alert').textContent).toMatch(/could not be shown: no results\.prototype\.open/u)
    expect(screen.queryByTestId('prototype-viewer-page')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open in the default program' }))
    await settle()
    expect(asked.filter((each) => each.channel === 'shell.openInEditor')).toHaveLength(1)
  })

  it('a Code story opens in its Story view: a committed one by its file, one made by the button by its key', async () => {
    const committed = { title: 'committed' } as unknown as StoryFile
    const made = { title: 'made' } as unknown as StoryFile
    answers['stories.read'] = () => ({ ok: true, story: committed, path: 'demo-cart/stories/04-cart-total.md', dir: '.scratch/demo-cart/stories' })
    answers['stories.saved'] = () => ({ story: made })
    const context = { projectId: PROJECT, now: NOW, actions: resultsActions(PROJECT), elsewhere: { elsewhere: false, show: vi.fn() }, openDetail: vi.fn(), showOverlay: vi.fn() }

    openResult(story('demo-cart/stories/04-cart-total.md', HOUR), context)
    await settle()
    expect(asked.filter((each) => each.channel === 'stories.read').map((each) => each.input)).toEqual([{ projectId: PROJECT, path: 'demo-cart/stories/04-cart-total.md' }])
    expect(useStoryView.getState().story).toBe(committed)
    expect(useNavigation.getState().view).toBe('story')

    openResult(savedStory('pr:demo-cart/04', HOUR), context)
    await settle()
    expect(asked.filter((each) => each.channel === 'stories.saved').map((each) => each.input)).toEqual([{ projectId: PROJECT, key: 'pr:demo-cart/04' }])
    expect(useStoryView.getState().story).toBe(made)
  })

  it('what does not open says why in words, until the same thing opens (worfy-polish ticket 605)', async () => {
    resetToasts()
    const disk = "ENOSPC: no space left on device, open '/Users/user/alpha/.lock'"
    const own = resultsActions(PROJECT)
    const said = (): string[] => toasts.getState().toasts.map(({ text }) => text)
    const refuses = (channel: string, words: string): void => {
      delete answers[channel]
      refused[channel] = words
    }
    refuses('shell.openInEditor', `shell.openInEditor failed: ${disk}`)
    own.openPrototype('/repo/a.html')
    await settle()
    expect(said()).toEqual(["The prototype could not be opened: ENOSPC: no space left on device, open '~/alpha/.lock'"])
    refuses('stories.read', 'stories.read: Mini is unreachable')
    own.openStoryFile('demo-cart/story.md')
    await settle()
    expect(said()).toEqual(['The Code story could not be opened: Mini is unreachable'])
    refuses('stories.saved', 'stories.saved failed: Machine 0b0c1d2e-1111-4222-8333-444455556666 is off')
    own.openSavedStory('pr:demo-cart/04')
    await settle()
    expect(said()).toEqual(['The Code story could not be opened: The Machine is off'])

    answers['shell.openInEditor'] = () => ({})
    own.openPrototype('/repo/a.html')
    await settle()
    expect(said()).toHaveLength(1)
    answers['stories.saved'] = () => ({ story: { title: 'made' } })
    own.openSavedStory('pr:demo-cart/04')
    await settle()
    expect(said()).toEqual([])
    resetToasts()
  })
})

describe('Results: a row of In work and a Linked machine', () => {
  function inWorkInput(): InWorkInput {
    const model = {
      root: '/repos/alpha',
      epics: [{ epic: 'worfy-memory', hasSpec: true, hasMap: false, title: 'worfy-memory' }],
      tickets: [4, 6].map((num) => ({ epic: 'worfy-memory', num, slug: `t${num}`, title: `0${num}: Ticket ${num}`, statusRaw: null, state: 'work', statusAt: at(num * HOUR), pr: null, blockedRaw: null, blockedNums: [], blockedParsed: true })),
      error: null,
      branchErrors: [],
    } as unknown as WorkflowModel
    const snapshot = {
      root: '/repos/alpha',
      pipeline: [{ id: 'ci', kind: 'ci', title: 'CI' }],
      tickets: [4, 6].map((num) => ({ epic: 'worfy-memory', num, stage: 'ci', index: 0, kind: 'ci', passed: [], skipped: [], blocked: null, rework: false, sub: null, waits: 'agent', enteredAt: null })),
      error: null,
    } as unknown as PipelineSnapshot
    return { model, snapshot, autopilotEpic: null, subagents: [], sessions: [] }
  }

  it('a row of In work shows the picture of its Ticket’s Result; a Ticket without one shows none', async () => {
    state.input = inWorkInput()
    list = [card('c1', HOUR), screenshot('worfy-memory/evidence/04-a.png', 2 * HOUR)]
    render(<ProjectPanel blocks={[]} projectId={PROJECT} nodeId="orch" sessionId={null} workSections={[{ id: 'in-work', Component: InWork }]} />)
    await settle()
    const rows = screen.getAllByTestId('in-work-row')
    const byTicket = new Map(rows.map((row) => [row.getAttribute('data-ticket'), row]))
    expect(within(byTicket.get('worfy-memory/4')!).getByTestId('in-work-picture').querySelector('img')!.getAttribute('src')).toBe(tile('worfy-memory/evidence/04-a.png'))
    expect(within(byTicket.get('worfy-memory/6')!).queryByTestId('in-work-picture')).toBeNull()
  })

  it('a row whose picture failed shows the new Result of its Ticket when one comes', async () => {
    state.input = inWorkInput()
    list = [screenshot('worfy-memory/evidence/04-a.png', 2 * HOUR)]
    render(<ProjectPanel blocks={[]} projectId={PROJECT} nodeId="orch" sessionId={null} workSections={[{ id: 'in-work', Component: InWork }]} />)
    await settle()
    const picture = () => within(screen.getAllByTestId('in-work-row').find((row) => row.getAttribute('data-ticket') === 'worfy-memory/4')!).getByTestId('in-work-picture')
    fireEvent.error(picture().querySelector('img')!)
    expect(within(picture()).getByTestId('result-drawn')).toBeTruthy()
    act(() => acceptResults({ projectId: PROJECT, results: [screenshot('worfy-memory/evidence/04-b.png', HOUR), screenshot('worfy-memory/evidence/04-a.png', 2 * HOUR)] }))
    expect(picture().querySelector('img')!.getAttribute('src')).toBe(tile('worfy-memory/evidence/04-b.png'))
  })

  // worfy-results ticket 13: the pictures, the screenshot, the clip and the prototype come from the Linked machine.
  describe('a Linked machine whose worfy knows results.file', () => {
    const MACHINE = '7a2d3b4c-5e6f-4a71-8b8c-0d1e2f3a4b5c'
    const LABEL = '7a2d3b4c5e6f4a718b8c0d1e2f3a4b5c'
    beforeEach(() => window.history.replaceState(null, '', `/?machine=${MACHINE}`))
    afterEach(() => window.history.replaceState(null, '', '/'))
    const actions = () => ({ openCardOnCanvas: vi.fn(() => true), openPrototype: vi.fn(), openStoryFile: vi.fn(), openSavedStory: vi.fn() })

    it('its tiles show its files by their Result; a screenshot and a clip open over the window from there', () => {
      const show = vi.fn()
      const shot = screenshot('m/evidence/a.png', HOUR)
      const run = clip('m/evidence/v.webm', 2 * HOUR)
      render(<ResultsList projectId={PROJECT} results={[shot, run]} now={NOW} needYou={0} actions={actions()} elsewhere={{ elsewhere: true, show }} openDetail={vi.fn()} />)
      expect(tiles()[0]!.querySelector('img')!.getAttribute('src')).toBe(resultFileUrl(PROJECT, shot.id, 'light', LABEL, COMMIT))
      expect(tiles()[1]!.querySelector('video')!.getAttribute('src')).toBe(resultFileUrl(PROJECT, run.id, 'light', LABEL, COMMIT))
      fireEvent.click(tiles()[0]!)
      expect(screen.getByTestId('image-overlay-image').getAttribute('src')).toBe(resultFileUrl(PROJECT, shot.id, 'light', LABEL, COMMIT))
      fireEvent.click(screen.getByTestId('image-overlay-close'))
      fireEvent.click(tiles()[1]!)
      expect(screen.getByTestId('clip-overlay-video').getAttribute('src')).toBe(resultFileUrl(PROJECT, run.id, 'light', LABEL, COMMIT))
      expect(show).not.toHaveBeenCalled()
    })

    it('a prototype opens in this Machine’s viewer, fetched from that Machine; «Open in the default program» says the file is there', async () => {
      const show = vi.fn()
      const own = actions()
      render(<ResultsList projectId={PROJECT} results={[prototype('board.html', HOUR)]} now={NOW} needYou={0} actions={own} elsewhere={{ elsewhere: true, show }} openDetail={vi.fn()} />)
      fireEvent.click(tiles()[0]!)
      await settle()
      expect(asked.filter((each) => each.channel === 'results.prototype.open').map((each) => each.input)).toEqual([{ projectId: PROJECT, topic: 'panel', file: 'board.html', machine: MACHINE }])
      expect(screen.getByTestId('prototype-viewer-page')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Open in the default program' }))
      await settle()
      expect(isToastShown('file-elsewhere')).toBe(true)
      expect(own.openPrototype).not.toHaveBeenCalled()
      expect(asked.filter((each) => each.channel === 'shell.openInEditor')).toEqual([])
      expect(show).not.toHaveBeenCalled()
    })
  })

  it('a Linked machine whose worfy sends no pictures: «Preview on the other Machine» in place of every picture; a file says where it is', async () => {
    const show = vi.fn()
    const actions = { openCardOnCanvas: vi.fn(() => true), openPrototype: vi.fn(), openStoryFile: vi.fn(), openSavedStory: vi.fn() }
    const results = [screenshot('m/evidence/a.png', HOUR, { machine: 'other' }), clip('m/evidence/v.webm', 2 * HOUR, 'other'), card('c1', 3 * HOUR, { machine: 'other' }), prototype('board.html', 4 * HOUR, 'other')]
    render(<ResultsList projectId={PROJECT} results={results} now={NOW} needYou={0} actions={actions} elsewhere={{ elsewhere: true, show }} openDetail={vi.fn()} />)
    expect(tiles()).toHaveLength(4)
    for (const tile of tiles()) {
      expect(within(tile).getByTestId('result-elsewhere').textContent).toBe('Preview on the other Machine')
      expect(tile.querySelector('img, video')).toBeNull()
    }
    fireEvent.click(tiles()[0]!)
    fireEvent.click(tiles()[1]!)
    fireEvent.click(tiles()[3]!)
    expect(show).toHaveBeenCalledTimes(3)
    expect(actions.openPrototype).not.toHaveBeenCalled()
    expect(screen.queryByTestId('image-overlay')).toBeNull()
    expect(screen.queryByTestId('clip-overlay')).toBeNull()
  })
})
