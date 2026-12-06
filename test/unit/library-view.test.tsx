// Library and the two ways into it from Results (worfy-results ticket 06; ADR-0120, points 2, 4 and 6; the spec's
// adviser decisions on Results, Library and Linked machine; Seam 3). Library is a layer over the window: Esc closes it.
// It opens from «View all» of Results (every kind), from the line «N Code stories since yesterday →» under the tiles
// (Code stories only) and from the Command palette, on the Canvas too. By day: tiles on top, Code stories as rows
// under them; a filter by kind and a search; each Result says its Ticket, PR and Session. The 300 newest first, the
// older ones after «Show older»; a picture loads only once its tile is in view. A Linked machine's window sees the list
// with «Preview on the other Machine» in place of every picture.
//
// Against a fake bridge whose `results.get` answers the list a test sets; IntersectionObserver faked so a test says
// which tiles are in view.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { Result } from '../../src/shared/results/result'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { buildCommands, type CommandContext } from '../../src/renderer/palette/commands'
import { ResultsList } from '../../src/renderer/project-panel/Results'
import { useResultLists } from '../../src/renderer/project-panel/results-store'
import { LibraryHost, LibraryView } from '../../src/renderer/results/Library'
import { closeLibrary, useLibrary } from '../../src/renderer/results/library-store'
import { nameHoldsVisibleText } from './accessible-name'

// ── fixtures ────────────────────────────────────────────────────────────────────────────────

const PROJECT = 'alpha-0000000a'
/** Saturday 2026-12-05, 10:00 local: days are the window's local days. */
const NOW = new Date(2026, 11, 5, 10).getTime()
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const COMMIT = 'a'.repeat(40)
const NO_ORIGIN: Result['origin'] = { session: null, epic: null, ticket: null, pr: null, topic: null }
const at = (msAgo: number): string => new Date(NOW - msAgo).toISOString()

function screenshot(name: string, msAgo: number, ticket: number, other = false): Result {
  const path = `worfy-results/evidence/${name}.png`
  return {
    id: `screenshot:${path}`,
    kind: 'screenshot',
    title: `Screen ${name}`,
    at: at(msAgo),
    origin: { ...NO_ORIGIN, epic: 'worfy-results', ticket, pr: 2692 },
    image: other ? { status: 'none', reason: 'other-machine' } : { status: 'evidence', path, darkPath: null, commit: COMMIT },
    open: { kind: 'evidence', path },
  }
}

function card(cardId: string, msAgo: number): Result {
  return {
    id: `card:${cardId}`,
    kind: 'card',
    title: `Board ${cardId}`,
    at: at(msAgo),
    origin: { ...NO_ORIGIN, session: '7f3a9c21-0000-4000-8000-000000000000', epic: 'worfy-memory', ticket: 2 },
    image: { status: 'none', reason: 'not-taken' },
    open: { kind: 'card', cardId },
  }
}

function story(name: string, msAgo: number, pr = 31): Result {
  const path = `demo-cart/stories/${name}.md`
  return {
    id: `story:${path}`,
    kind: 'story',
    title: `Story ${name}`,
    at: at(msAgo),
    origin: { ...NO_ORIGIN, epic: 'demo-cart', ticket: 4, pr },
    image: { status: 'none', reason: 'story' },
    open: { kind: 'story', path },
  }
}

// ── a fake bridge and a fake IntersectionObserver ──────────────────────────────────────────

let list: Result[] = []
let asked: { channel: string; input: unknown }[] = []
let observed: { element: Element; callback: IntersectionObserverCallback; observer: IntersectionObserver }[] = []

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  list = []
  asked = []
  observed = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      if (channel === 'results.get') return Promise.resolve({ ok: true, value: { projectId: PROJECT, results: list } })
      if (channel === 'results.close') return Promise.resolve({ ok: true, value: { closed: true } })
      return Promise.resolve({ ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly callback: IntersectionObserverCallback) {}
      observe(element: Element) {
        observed.push({ element, callback: this.callback, observer: this as unknown as IntersectionObserver })
      }
      unobserve(element: Element) {
        observed = observed.filter((each) => each.element !== element)
      }
      disconnect() {
        observed = observed.filter((each) => each.observer !== (this as unknown as IntersectionObserver))
      }
    },
  )
  useResultLists.setState({ byProject: {} })
  closeLibrary()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  closeLibrary()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function settle() {
  await act(async () => {
    for (let round = 0; round < 8; round += 1) await Promise.resolve()
  })
}

/** Brings the tile of Result `id` into view, as the observer would on a scroll. */
function scrollIntoView(id: string) {
  const tile = screen.getAllByTestId('library-tile').find((each) => each.getAttribute('data-result') === id)!
  act(() => {
    for (const each of observed.filter((entry) => tile.contains(entry.element) || entry.element === tile)) {
      each.callback([{ isIntersecting: true, target: each.element } as unknown as IntersectionObserverEntry], each.observer)
    }
  })
}

const NO_ACTIONS = { openCardOnCanvas: () => true, openPrototype: () => undefined, openStoryFile: () => undefined, openSavedStory: () => undefined }
const HERE = { elsewhere: false, show: () => undefined }

/** Results of the panel with the list a test set, and the host of Library the shell mounts. */
async function mountResults(results: Result[]) {
  list = results
  render(
    <>
      <ResultsList projectId={PROJECT} results={results} now={NOW} needYou={0} actions={NO_ACTIONS} elsewhere={HERE} openDetail={() => undefined} />
      <LibraryHost />
    </>,
  )
  await settle()
}

const library = () => screen.queryByRole('dialog', { name: 'Library' })
const pressed = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.textContent)
const storyRows = () => screen.queryAllByTestId('library-story')
const libraryTiles = () => screen.queryAllByTestId('library-tile')

function press(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

// ── Results: the line of Code stories and «View all» ──────────────────────────────────────

describe('Results: the line of Code stories and «View all» open Library', () => {
  it('the line counts the Code stories since the start of yesterday and opens Library on Code stories only', async () => {
    const yesterdayEarly = NOW - new Date(2026, 11, 4, 0, 30).getTime()
    await mountResults([story('a', HOUR), story('b', yesterdayEarly),story('old', 2 * 24 * HOUR), card('c1', 2 * HOUR), screenshot('s1', 3 * HOUR, 6)])
    const line = screen.getByTestId('results-stories')
    expect(line.textContent).toBe('2 Code stories since yesterday →')
    fireEvent.click(line)
    await settle()
    const dialog = library()!
    expect(dialog).not.toBeNull()
    expect(useLibrary.getState().open).toEqual({ projectId: PROJECT, filter: 'stories' })
    expect(pressed(dialog)).toEqual(['Code stories'])
    expect(storyRows().map((row) => row.getAttribute('data-result'))).toEqual(['story:demo-cart/stories/a.md', 'story:demo-cart/stories/b.md', 'story:demo-cart/stories/old.md'])
    expect(libraryTiles()).toEqual([])
  })

  it('one Code story says so; none since yesterday — no line', async () => {
    await mountResults([story('a', HOUR), card('c1', 2 * HOUR)])
    expect(screen.getByTestId('results-stories').textContent).toBe('1 Code story since yesterday →')
    cleanup()
    await mountResults([story('old', 3 * 24 * HOUR), card('c1', 2 * HOUR)])
    expect(screen.queryByTestId('results-stories')).toBeNull()
  })

  it('«View all» opens Library on every kind; Esc closes it', async () => {
    await mountResults([story('a', HOUR), card('c1', 2 * HOUR), screenshot('s1', 3 * HOUR, 6)])
    fireEvent.click(screen.getByRole('button', { name: 'View all' }))
    await settle()
    const dialog = library()!
    expect(pressed(dialog)).toEqual(['All'])
    expect(libraryTiles().map((tile) => tile.getAttribute('data-result'))).toEqual(['card:c1', 'screenshot:worfy-results/evidence/s1.png'])
    expect(storyRows()).toHaveLength(1)
    const event = press(document.activeElement ?? dialog, { key: 'Escape' })
    expect(event.defaultPrevented).toBe(true)
    expect(library()).toBeNull()
    expect(useLibrary.getState().open).toBeNull()
  })

  it('«View all» stays after 7 days with nothing that has a picture', async () => {
    await mountResults([card('c1', 9 * 24 * HOUR)])
    expect(screen.queryAllByTestId('result-tile')).toEqual([])
    expect(screen.getByRole('button', { name: 'View all' })).not.toBeNull()
  })
})

// ── the Command palette ───────────────────────────────────────────────────────────────────

describe('Library from the Command palette', () => {
  const project = { id: PROJECT, name: 'alpha', path: '/repo/alpha', branch: 'main' }
  const model: WorkflowModel = { root: '/repo/alpha', epics: [], tickets: [], error: null, branchErrors: [] }
  const context = (over: Partial<CommandContext>): CommandContext => ({
    project,
    projects: [project],
    view: 'canvas',
    model,
    layoutNodes: [],
    history: [],
    adrs: [],
    tagFilter: null,
    createItems: [],
    ...over,
  })

  it('on the Canvas, «Library» opens it over the window with every kind', async () => {
    list = [card('c1', HOUR), story('a', 2 * HOUR)]
    render(<LibraryHost />)
    const command = buildCommands(context({ view: 'canvas' })).find((each) => each.id === 'library')!
    expect(command.title).toBe('Library')
    expect(command.readOnly).toBeUndefined()
    act(() => {
      void command.run()
    })
    await settle()
    expect(pressed(library()!)).toEqual(['All'])
    expect(libraryTiles().map((tile) => tile.getAttribute('data-result'))).toEqual(['card:c1'])
    expect(asked.filter((each) => each.channel === 'results.get')).toEqual([{ channel: 'results.get', input: { projectId: PROJECT } }])
  })

  it('a read-only screen keeps it; without a Project there is none', () => {
    expect(buildCommands(context({ readOnly: 'Read only' })).find((each) => each.id === 'library')?.readOnly).toBeUndefined()
    expect(buildCommands(context({ project: undefined })).find((each) => each.id === 'library')).toBeUndefined()
  })
})

// ── Library itself ───────────────────────────────────────────────────────────────────────────

function mountLibrary(results: Result[] | null, over: Partial<Parameters<typeof LibraryView>[0]> = {}) {
  const onClose = vi.fn()
  render(<LibraryView projectId={PROJECT} results={results} now={NOW} initialFilter="all" actions={NO_ACTIONS} elsewhere={HERE} onClose={onClose} {...over} />)
  return onClose
}

describe('Library: days, filter, search, origin', () => {
  it('by day — Today, Yesterday — tiles on top and Code stories as rows under them, with title, PR and Ticket', () => {
    mountLibrary([story('a', HOUR, 2692), card('c1', 2 * HOUR), story('b', 20 * HOUR, 2600), screenshot('s1', 21 * HOUR, 6)])
    const days = screen.getAllByTestId('library-day')
    expect(days.map((day) => within(day).getByRole('heading').textContent)).toEqual(['Today', 'Yesterday'])
    expect(within(days[0]!).getAllByTestId('library-tile').map((tile) => tile.getAttribute('data-result'))).toEqual(['card:c1'])
    const row = within(days[0]!).getByTestId('library-story')
    expect(row.textContent).toContain('Story a')
    expect(row.textContent).toContain('#2692')
    expect(row.textContent).toContain('demo-cart 04')
    // A day's tiles come before its rows.
    const [tilesList, rowsList] = [within(days[1]!).getByTestId('library-tiles'), within(days[1]!).getByTestId('library-stories')]
    expect(tilesList.compareDocumentPosition(rowsList) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('each Result says the Ticket, PR and Session it came from; a screen reader hears title, kind and time', () => {
    mountLibrary([card('c1', 2 * HOUR), screenshot('s1', 3 * HOUR, 6)])
    const [board, shot] = libraryTiles()
    expect(board!.textContent).toContain('worfy-memory 02')
    expect(board!.textContent).toContain('Session 7f3a9c21')
    expect(shot!.textContent).toContain('worfy-results 06')
    expect(shot!.textContent).toContain('#2692')
    expect(board!.getAttribute('aria-label')).toMatch(/^Board c1, Card, 2 h ago, /u)
    expect(shot!.getAttribute('aria-label')).toMatch(/^Screen s1, Screenshot, 3 h ago, /u)
  })

  it('a tile’s and a Code story row’s name holds the text they show, in that order (axe: label-content-name-mismatch)', () => {
    mountLibrary([card('c1', 2 * HOUR), screenshot('s1', 3 * HOUR, 6), story('a', HOUR, 2692)])
    const rows = [...libraryTiles(), ...storyRows()]
    expect(rows).toHaveLength(3)
    for (const row of rows) expect(nameHoldsVisibleText(row), row.getAttribute('data-result')!).toMatchObject({ holds: true })
  })

  it('a Code story row: a screen reader hears title, where it came from, time and kind', () => {
    mountLibrary([story('a', HOUR, 2692)])
    expect(storyRows()[0]!.getAttribute('aria-label')).toBe('Story a, demo-cart 04 · #2692, 1 h ago, Code story')
  })

  it('the filter shows one kind; the search finds by title, Ticket, PR and Session', () => {
    mountLibrary([story('a', HOUR, 2692), card('c1', 2 * HOUR), screenshot('s1', 3 * HOUR, 6), story('b', 4 * HOUR, 2600)])
    const dialog = library()!
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cards' }))
    expect(libraryTiles().map((tile) => tile.getAttribute('data-result'))).toEqual(['card:c1'])
    expect(storyRows()).toEqual([])
    fireEvent.click(within(dialog).getByRole('button', { name: 'All' }))
    const search = within(dialog).getByRole('searchbox', { name: 'Search Library' })
    fireEvent.change(search, { target: { value: '#2600' } })
    expect(storyRows().map((row) => row.getAttribute('data-result'))).toEqual(['story:demo-cart/stories/b.md'])
    expect(libraryTiles()).toEqual([])
    fireEvent.change(search, { target: { value: '7f3a9c21' } })
    expect(libraryTiles().map((tile) => tile.getAttribute('data-result'))).toEqual(['card:c1'])
    fireEvent.change(search, { target: { value: 'worfy-results 06' } })
    expect(libraryTiles().map((tile) => tile.getAttribute('data-result'))).toEqual(['screenshot:worfy-results/evidence/s1.png'])
    fireEvent.change(search, { target: { value: 'nothing like it' } })
    expect(screen.getByText('Nothing matches.')).not.toBeNull()
  })

  it('the search field takes the focus on opening; the filter, the tiles and the rows are buttons Tab reaches', () => {
    mountLibrary([story('a', HOUR), card('c1', 2 * HOUR)])
    const dialog = library()!
    expect(document.activeElement).toBe(within(dialog).getByRole('searchbox', { name: 'Search Library' }))
    for (const control of [...libraryTiles(), ...storyRows()]) {
      expect(control.tagName).toBe('BUTTON')
      expect(control.tabIndex).toBe(0)
    }
  })

  // worfy-polish ticket 221: a tile hovers as a rounded block that keeps its frame in line (theme/tokens.css).
  it('a tile is a flush hover block, as the tiles of Results', () => {
    mountLibrary([card('c1', HOUR), card('c2', 2 * HOUR)])
    for (const tile of libraryTiles()) expect([...tile.classList]).toEqual(expect.arrayContaining(['w-hover-block', 'w-hover-block--flush']))
  })
})

describe('Library: the 300 newest first, «Show older»; only the pictures in view load', () => {
  it('300 rows, «Show older» adds the next 300, then the rest, and goes', () => {
    mountLibrary(Array.from({ length: 650 }, (_, index) => story(`s${String(index).padStart(3, '0')}`, index * MINUTE)))
    expect(storyRows()).toHaveLength(300)
    expect(storyRows()[0]!.getAttribute('data-result')).toBe('story:demo-cart/stories/s000.md')
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }))
    expect(storyRows()).toHaveLength(600)
    expect(storyRows()[300]!.getAttribute('data-result')).toBe('story:demo-cart/stories/s300.md')
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }))
    expect(storyRows()).toHaveLength(650)
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull()
  })

  it('after «Show older», a new query or a new filter shows the first 300 again', () => {
    mountLibrary(Array.from({ length: 650 }, (_, index) => story(`s${String(index).padStart(3, '0')}`, index * MINUTE)))
    const dialog = library()!
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }))
    expect(storyRows()).toHaveLength(600)
    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search Library' }), { target: { value: 'story' } })
    expect(storyRows()).toHaveLength(300)
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }))
    expect(storyRows()).toHaveLength(600)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Code stories' }))
    expect(storyRows()).toHaveLength(300)
  })

  it('a tile out of view loads no picture; it loads once the tile comes into view, and stays', () => {
    mountLibrary([screenshot('s1', HOUR, 1), screenshot('s2', 2 * HOUR, 2), screenshot('s3', 3 * HOUR, 3)])
    expect(libraryTiles()).toHaveLength(3)
    expect(document.querySelectorAll('img')).toHaveLength(0)
    scrollIntoView('screenshot:worfy-results/evidence/s2.png')
    const images = [...document.querySelectorAll('img')]
    expect(images).toHaveLength(1)
    expect(images[0]!.getAttribute('src')).toContain('s2.png')
    expect(libraryTiles()[1]!.contains(images[0]!)).toBe(true)
  })

  it('a Linked machine window sees the list, with a placeholder in place of every picture', () => {
    mountLibrary([screenshot('s1', HOUR, 1, true), story('a', 2 * HOUR)])
    scrollIntoView('screenshot:worfy-results/evidence/s1.png')
    expect(within(libraryTiles()[0]!).getByTestId('result-elsewhere').textContent).toBe('Preview on the other Machine')
    expect(document.querySelectorAll('img')).toHaveLength(0)
    expect(storyRows()).toHaveLength(1)
  })
})

describe('Library: opening a Result', () => {
  it('a Code story opens in its Story view, and Library closes', () => {
    const openStoryFile = vi.fn()
    const onClose = mountLibrary([story('a', HOUR)], { actions: { ...NO_ACTIONS, openStoryFile } })
    fireEvent.click(storyRows()[0]!)
    expect(openStoryFile).toHaveBeenCalledWith('demo-cart/stories/a.md')
    expect(onClose).toHaveBeenCalled()
  })

  it('a Card opens its details inside Library, «← Library» goes back; Open on Canvas closes Library', () => {
    const openCardOnCanvas = vi.fn(() => true)
    const onClose = mountLibrary([card('c1', HOUR)], { actions: { ...NO_ACTIONS, openCardOnCanvas } })
    fireEvent.click(libraryTiles()[0]!)
    expect(screen.getByTestId('result-card-detail')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '← Library' }))
    expect(screen.queryByTestId('result-card-detail')).toBeNull()
    fireEvent.click(libraryTiles()[0]!)
    fireEvent.click(screen.getByRole('button', { name: 'Open on Canvas' }))
    expect(openCardOnCanvas).toHaveBeenCalledWith('c1')
    expect(onClose).toHaveBeenCalled()
  })

  it('until main\'s list is read, Library says so', () => {
    mountLibrary(null)
    expect(within(library()!).getByText('Reading the Results…')).not.toBeNull()
  })
})
