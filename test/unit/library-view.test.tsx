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
import { CLIP_IDLE_DEADLINE_MS, LibraryHost, LibraryView, MOUNT_PER_FRAME } from '../../src/renderer/results/Library'
import { closeLibrary, openLibrary, useLibrary } from '../../src/renderer/results/library-store'
import { nameHoldsVisibleText } from './accessible-name'
import { chooseOption, optionLabels, valueOf } from './own-fields'

// The picture of a tile, counted (worfy-polish ticket 225): a tile draws its picture every time it is drawn itself, so
// the count is the number of times the tiles were drawn.
const pictures = vi.hoisted(() => ({ drawn: 0 }))
vi.mock('../../src/renderer/project-panel/ResultPicture', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/renderer/project-panel/ResultPicture')>()
  return {
    ...real,
    ResultPicture: (props: Parameters<typeof real.ResultPicture>[0]) => {
      pictures.drawn += 1
      return real.ResultPicture(props)
    },
  }
})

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

function clip(name: string, msAgo: number, ticket: number): Result {
  const path = `worfy-results/evidence/${name}.webm`
  return {
    id: `clip:${path}`,
    kind: 'clip',
    title: `Clip ${name}`,
    at: at(msAgo),
    origin: { ...NO_ORIGIN, epic: 'worfy-results', ticket, pr: 2692 },
    image: { status: 'evidence', path, darkPath: null, commit: COMMIT },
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

function prototype(file: string, msAgo: number): Result {
  return {
    id: `prototype:look/${file}`,
    kind: 'prototype',
    title: file.replace(/\.html$/u, ''),
    at: at(msAgo),
    origin: { ...NO_ORIGIN, topic: 'look' },
    image: { status: 'none', reason: 'not-taken' },
    open: { kind: 'file', path: `docs/product/look/${file}` },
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
let observed: { element: Element; callback: IntersectionObserverCallback; observer: IntersectionObserver; options: IntersectionObserverInit | undefined }[] = []
// The window's animation frames and idle time, run by hand (worfy-polish ticket 230: the tiles near the view take turns
// to mount their pictures, a few per frame, and the clips in idle time).
let turns = {
  next: 0,
  frames: new Map<number, () => void>(),
  idles: new Map<number, () => void>(),
  deadlines: new Map<number, ReturnType<typeof setTimeout> | undefined>(),
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  list = []
  asked = []
  observed = []
  turns = { next: 0, frames: new Map(), idles: new Map(), deadlines: new Map() }
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    turns.next += 1
    turns.frames.set(turns.next, () => callback(0))
    return turns.next
  })
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => turns.frames.delete(handle))
  // Idle time comes when a test runs it (runIdle), or, as the window does, once the callback's timeout has passed.
  vi.stubGlobal('requestIdleCallback', (callback: IdleRequestCallback, options?: IdleRequestOptions) => {
    turns.next += 1
    const handle = turns.next
    const deadline = options?.timeout === undefined ? undefined : setTimeout(() => {
      if (!turns.idles.delete(handle)) return
      act(() => callback({ didTimeout: true, timeRemaining: () => 0 }))
    }, options.timeout)
    turns.idles.set(handle, () => {
      clearTimeout(deadline)
      callback({ didTimeout: false, timeRemaining: () => 50 })
    })
    turns.deadlines.set(handle, deadline)
    return handle
  })
  vi.stubGlobal('cancelIdleCallback', (handle: number) => {
    clearTimeout(turns.deadlines.get(handle))
    turns.idles.delete(handle)
  })
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      if (channel === 'results.get') return Promise.resolve({ ok: true, value: { projectId: PROJECT, results: list } })
      if (channel === 'results.close') return Promise.resolve({ ok: true, value: { closed: true } })
      if (channel === 'results.prototype.open') return Promise.resolve({ ok: true, value: { token: 'viewer-1', partition: 'worfy-prototype-viewer', src: 'worfy-prototype://prototypes-0000000a/look/board.html' } })
      if (channel === 'results.prototype.close') return Promise.resolve({ ok: true, value: { closed: true } })
      return Promise.resolve({ ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        private readonly callback: IntersectionObserverCallback,
        private readonly options?: IntersectionObserverInit,
      ) {}
      observe(element: Element) {
        observed.push({ element, callback: this.callback, observer: this as unknown as IntersectionObserver, options: this.options })
      }
      unobserve(element: Element) {
        observed = observed.filter((each) => !(each.element === element && each.observer === (this as unknown as IntersectionObserver)))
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

/** Runs the animation frames asked for so far; answers how many ran. */
function runFrame(): number {
  const due = [...turns.frames.values()]
  turns.frames.clear()
  act(() => {
    for (const each of due) each()
  })
  return due.length
}

/** Runs the idle callbacks asked for so far; answers how many ran. */
function runIdle(): number {
  const due = [...turns.idles.values()]
  turns.idles.clear()
  act(() => {
    for (const each of due) each()
  })
  return due.length
}

/** Runs frames and idle time until nothing waits for either. */
function runTurns() {
  for (let round = 0; round < 100; round += 1) if (runFrame() + runIdle() === 0) return
  throw new Error('the frames never stop asking for more')
}

/** Brings the tile of Result `id` into view, as the observer would on a scroll, and by default lets its turn come. */
function scrollIntoView(id: string, { turns: run = true }: { turns?: boolean } = {}) {
  const tile = screen.getAllByTestId('library-tile').find((each) => each.getAttribute('data-result') === id)!
  act(() => {
    for (const each of observed.filter((entry) => tile.contains(entry.element) || entry.element === tile)) {
      each.callback([{ isIntersecting: true, target: each.element } as unknown as IntersectionObserverEntry], each.observer)
    }
  })
  if (run) runTurns()
}

/** Every tile comes near at once, as both observers report as Library opens: one callback each with every tile. */
function openNearAll() {
  const observers = [...new Set(observed.map((each) => each.observer))]
  act(() => {
    for (const observer of observers) {
      const watched = observed.filter((each) => each.observer === observer)
      watched[0]!.callback(
        watched.map((each) => ({ isIntersecting: true, target: each.element }) as unknown as IntersectionObserverEntry),
        observer,
      )
    }
  })
}

/** Takes the tile of Result `id` far out of view, as every observer of it would see on a long scroll. */
function scrollFarFrom(id: string) {
  const tile = screen.getAllByTestId('library-tile').find((each) => each.getAttribute('data-result') === id)!
  act(() => {
    for (const each of observed.filter((entry) => tile.contains(entry.element) || entry.element === tile)) {
      each.callback([{ isIntersecting: false, target: each.element } as unknown as IntersectionObserverEntry], each.observer)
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
  render(<LibraryView projectId={PROJECT} results={results} initialFilter="all" actions={NO_ACTIONS} elsewhere={HERE} onClose={onClose} {...over} />)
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
    expect(screen.getByRole('button', { name: /^Board c1, Card, 2 h ago, /u })).toBe(board)
    expect(screen.getByRole('button', { name: /^Screen s1, Screenshot, 3 h ago, /u })).toBe(shot)
  })

  it('a tile’s and a Code story row’s name holds the text they show, in that order (axe: label-content-name-mismatch)', () => {
    mountLibrary([card('c1', 2 * HOUR), screenshot('s1', 3 * HOUR, 6), story('a', HOUR, 2692)])
    const rows = [...libraryTiles(), ...storyRows()]
    expect(rows).toHaveLength(3)
    for (const row of rows) expect(nameHoldsVisibleText(row), row.getAttribute('data-result')!).toMatchObject({ holds: true })
  })

  it('a Code story row: a screen reader hears title, where it came from, time and kind', () => {
    mountLibrary([story('a', HOUR, 2692)])
    expect(screen.getByRole('button', { name: 'Story a, demo-cart 04 · #2692, 1 h ago, Code story' })).toBe(storyRows()[0])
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

  // mutation-2026-12-13-r12 ticket 12 (S23-M10): a pressed toggle answers null when pressed again.
  it('pressing the filter that is already pressed keeps it pressed and keeps every tile and row', () => {
    mountLibrary([story('a', HOUR, 2692), card('c1', 2 * HOUR), screenshot('s1', 3 * HOUR, 6)])
    const dialog = library()!
    expect(pressed(dialog)).toEqual(['All'])
    const tiles = libraryTiles().map((tile) => tile.getAttribute('data-result'))
    expect(tiles).toHaveLength(2)
    fireEvent.click(within(dialog).getByRole('button', { name: 'All' }))
    expect(pressed(library()!)).toEqual(['All'])
    expect(libraryTiles().map((tile) => tile.getAttribute('data-result'))).toEqual(tiles)
    expect(storyRows()).toHaveLength(1)
  })

  // worfy-epic-overview ticket 07: «View all in Library» of an Epic overview opens Library on that Epic.
  it('the Epic field keeps the Results of one Epic, with the kind and the search; «All Epics» shows every one again', () => {
    mountLibrary([story('a', HOUR, 2692), card('c1', 2 * HOUR), screenshot('s1', 3 * HOUR, 6)])
    const dialog = library()!
    const epic = within(dialog).getByRole('combobox', { name: 'Epic' })
    expect(valueOf(epic)).toBe('')
    expect(optionLabels(epic)).toEqual(['All Epics', 'demo-cart', 'worfy-memory', 'worfy-results'])
    chooseOption(epic, 'worfy-results')
    expect(libraryTiles().map((tile) => tile.getAttribute('data-result'))).toEqual(['screenshot:worfy-results/evidence/s1.png'])
    expect(storyRows()).toEqual([])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cards' }))
    expect(screen.getByText('Nothing matches.')).not.toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'All' }))
    chooseOption(epic, '')
    expect(libraryTiles()).toHaveLength(2)
    expect(storyRows()).toHaveLength(1)
  })

  it('opened on an Epic, it shows only that Epic’s Results; an Epic with none says nothing matches', async () => {
    list = [story('a', HOUR, 2692), card('c1', 2 * HOUR), screenshot('s1', 3 * HOUR, 6)]
    render(<LibraryHost />)
    act(() => openLibrary(PROJECT, 'all', 'demo-cart'))
    await settle()
    expect(useLibrary.getState().open).toEqual({ projectId: PROJECT, filter: 'all', epic: 'demo-cart' })
    expect(valueOf(within(library()!).getByRole('combobox', { name: 'Epic' }))).toBe('demo-cart')
    expect(storyRows().map((row) => row.getAttribute('data-result'))).toEqual(['story:demo-cart/stories/a.md'])
    expect(libraryTiles()).toEqual([])
    act(() => openLibrary(PROJECT, 'all', 'shop-none'))
    await settle()
    expect(valueOf(within(library()!).getByRole('combobox', { name: 'Epic' }))).toBe('shop-none')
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

  it('a prototype opens in its viewer over Library; «Open in the default program» opens it outside; Esc closes the viewer and Library stays', async () => {
    const openPrototype = vi.fn()
    const onClose = mountLibrary([prototype('board.html', HOUR)], { actions: { ...NO_ACTIONS, openPrototype } })
    fireEvent.click(libraryTiles()[0]!)
    await settle()
    expect(asked.filter((each) => each.channel === 'results.prototype.open').map((each) => each.input)).toEqual([{ projectId: PROJECT, topic: 'look', file: 'board.html' }])
    const viewer = screen.getByRole('dialog', { name: 'board look' })
    expect(within(viewer).getByTestId('prototype-viewer-page').getAttribute('src')).toBe('worfy-prototype://prototypes-0000000a/look/board.html')
    expect(openPrototype).not.toHaveBeenCalled()
    fireEvent.click(within(viewer).getByRole('button', { name: 'Open in the default program' }))
    expect(openPrototype).toHaveBeenCalledWith('docs/product/look/board.html')
    fireEvent.keyDown(viewer, { key: 'Escape' })
    await settle()
    expect(screen.queryByTestId('prototype-viewer')).toBeNull()
    expect(library()).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(asked.filter((each) => each.channel === 'results.prototype.close').map((each) => each.input)).toEqual([{ token: 'viewer-1' }])
  })

  // worfy-polish ticket 621.
  it('until main\'s list is read, Library shows the outlines of its tiles', () => {
    mountLibrary(null)
    const outlines = within(library()!).getByTestId('library-loading')
    expect(outlines.querySelectorAll('.w-library__tiles .w-results__frame').length).toBeGreaterThanOrEqual(4)
    // Over them the room of a day's title, so the tiles do not move down when it comes.
    expect(outlines.querySelector('.w-library__day-title')).not.toBeNull()
    expect(within(library()!).queryByText('No Results yet.')).toBeNull()
    cleanup()
    mountLibrary([])
    expect(within(library()!).queryByTestId('library-loading')).toBeNull()
    expect(within(library()!).getByText('No Results yet.')).not.toBeNull()
  })

  it('a list that was not read says why, and Retry reads it again', async () => {
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const { invoke } = bridge
    bridge.invoke = (channel, input) => (channel === 'results.get' ? Promise.resolve({ ok: false, error: 'the disk is full' }) : invoke(channel, input))
    render(<LibraryHost />)
    act(() => openLibrary(PROJECT))
    await settle()
    expect(within(library()!).getByRole('alert').textContent).toContain('The Results were not read: the disk is full')
    bridge.invoke = invoke
    list = [card('c1', HOUR)]
    const retry = within(library()!).getByRole('button', { name: 'Retry' })
    retry.focus()
    fireEvent.click(retry)
    // The button pressed is gone: the keyboard stays in the window, on its search.
    expect(document.activeElement).toBe(within(library()!).getByRole('searchbox'))
    await settle()
    expect([within(library()!).queryByRole('alert'), libraryTiles().length]).toEqual([null, 1])
  })
})

// ── A long scroll (worfy-polish ticket 225): what a tile holds while it is far from the view, and the minute's redraw ──

describe('Library: a long scroll', () => {
  it('a picture far out of view is unloaded, its tile stays, and the picture loads again when the tile comes back', () => {
    mountLibrary([screenshot('s1', HOUR, 1), screenshot('s2', 2 * HOUR, 2)])
    scrollIntoView('screenshot:worfy-results/evidence/s1.png')
    expect(document.querySelectorAll('img')).toHaveLength(1)
    scrollFarFrom('screenshot:worfy-results/evidence/s1.png')
    expect(document.querySelectorAll('img')).toHaveLength(0)
    expect(libraryTiles()).toHaveLength(2)
    scrollIntoView('screenshot:worfy-results/evidence/s1.png')
    expect(document.querySelectorAll('img')).toHaveLength(1)
  })

  it('two observers watch the whole list, against the list that scrolls, not the window: near within 200 px, far beyond 1500 px', () => {
    mountLibrary([screenshot('s1', HOUR, 1), clip('c1', 2 * HOUR, 2), card('c2', 3 * HOUR), story('a', 4 * HOUR)])
    const list = library()!.querySelector('.w-library__body')
    expect(list).not.toBeNull()
    const observers = [...new Set(observed.map((each) => each.observer))]
    expect(observers).toHaveLength(2)
    expect(observed.every((each) => each.options?.root === list)).toBe(true)
    expect(new Set(observed.map((each) => each.options?.rootMargin))).toEqual(new Set(['200px', '1500px']))
    // Each tile is watched by both, and nothing else is.
    expect(observed.map((each) => each.element).filter((element, index, all) => all.indexOf(element) === index)).toEqual(libraryTiles())
  })

  it('one clock for the whole list: one timer, however many times, rows and days it redraws', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOW)
    list = [screenshot('s1', 5 * MINUTE, 1), card('c1', 10 * MINUTE), story('a', 20 * MINUTE, 2692), story('b', 26 * HOUR, 2600)]
    render(<LibraryHost />)
    act(() => openLibrary(PROJECT))
    await settle()
    expect(screen.getAllByTestId('library-day')).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(1)
    act(() => closeLibrary())
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a picture is decoded off the main thread and loaded lazily', () => {
    mountLibrary([screenshot('s1', HOUR, 1)])
    scrollIntoView('screenshot:worfy-results/evidence/s1.png')
    const image = document.querySelector('img')!
    expect(image.getAttribute('decoding')).toBe('async')
    expect(image.getAttribute('loading')).toBe('lazy')
  })

  it('a clip mounts no <video> until its tile comes near the view, and drops it once the tile is far again', () => {
    mountLibrary([clip('c1', HOUR, 1), screenshot('s1', 2 * HOUR, 2)])
    expect(document.querySelectorAll('video')).toHaveLength(0)
    scrollIntoView('clip:worfy-results/evidence/c1.webm')
    expect(document.querySelectorAll('video')).toHaveLength(1)
    scrollFarFrom('clip:worfy-results/evidence/c1.webm')
    expect(document.querySelectorAll('video')).toHaveLength(0)
  })

  it('a screenshot opened over Library draws no tile again', () => {
    mountLibrary([screenshot('s1', HOUR, 1), screenshot('s2', 2 * HOUR, 2), story('a', 3 * HOUR)])
    for (const tile of libraryTiles()) scrollIntoView(tile.getAttribute('data-result')!)
    const drawn = pictures.drawn
    fireEvent.click(libraryTiles()[0]!)
    expect(screen.getByTestId('image-overlay').getAttribute('aria-label')).toBe('Screen s1')
    expect(pictures.drawn, 'tiles drawn again by the overlay').toBe(drawn)
  })

  it('once a minute only the times are drawn again: no tile is', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOW)
    list = [screenshot('s1', 5 * MINUTE, 1), card('c1', 10 * MINUTE), story('a', 20 * MINUTE, 2692)]
    render(<LibraryHost />)
    act(() => openLibrary(PROJECT))
    await settle()
    for (const tile of libraryTiles()) scrollIntoView(tile.getAttribute('data-result')!)
    expect(screen.getByRole('button', { name: /^Screen s1, Screenshot, 5 min ago/u })).toBe(libraryTiles()[0])
    const drawn = pictures.drawn
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(screen.getByRole('button', { name: /^Screen s1, Screenshot, 6 min ago/u })).toBe(libraryTiles()[0])
    expect(within(libraryTiles()[0]!).getByText('6 min ago').tagName).toBe('TIME')
    expect(screen.getByRole('button', { name: 'Story a, demo-cart 04 · #2692, 21 min ago, Code story' })).toBe(storyRows()[0])
    expect(within(storyRows()[0]!).getByText('21 min ago').tagName).toBe('TIME')
    expect(pictures.drawn, 'tiles drawn again by the minute').toBe(drawn)
  })
})

// ── Opening Library with many tiles near the view (worfy-polish ticket 230): on the CI Mac runner some 44 pictures
// mounted in one frame, and the first frames waited 400–700 ms on their decode and upload. ─────────────────────────

describe('Library: the tiles near the view take turns to mount', () => {
  /** The ids of the tiles that hold an <img>, in the list's order. */
  const withImage = () => libraryTiles().filter((tile) => tile.querySelector('img') !== null).map((tile) => tile.getAttribute('data-result'))

  /**
   * Lays the list out by hand (jsdom lays out nothing): its view is 0–350 px, tile `index` is at 100 px × (count − 1 −
   * index), so the last tiles of the list are the ones in view and the first ones are below it.
   */
  function layOut(count: number) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const index = libraryTiles().indexOf(this)
      const top = index === -1 ? 0 : 100 * (count - 1 - index)
      const bottom = index === -1 ? 350 : top + 90
      return { top, bottom, left: 0, right: 100, width: 100, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }
    })
  }

  it(`as Library opens, a frame mounts ${MOUNT_PER_FRAME} pictures, those in view first; the rest follow in the next frames and none is left out`, () => {
    const shots = Array.from({ length: 10 }, (_, index) => screenshot(`s${index}`, (index + 1) * MINUTE, index + 1))
    mountLibrary(shots)
    layOut(shots.length)
    openNearAll()
    expect(document.querySelectorAll('img'), 'pictures mounted before the first frame').toHaveLength(0)
    runFrame()
    // Tiles 6–9 are at 300, 200, 100 and 0 px: in the view of 0–350 px.
    expect(withImage()).toEqual(shots.slice(6).map((each) => each.id))
    runFrame()
    expect(document.querySelectorAll('img')).toHaveLength(2 * MOUNT_PER_FRAME)
    expect(withImage()).toEqual(shots.slice(2).map((each) => each.id))
    runTurns()
    expect(withImage()).toEqual(shots.map((each) => each.id))
    expect(turns.frames.size + turns.idles.size, 'callbacks left once every tile mounted').toBe(0)
  })

  // mutation-2026-12-13-r12 ticket 12 (S23-M11): one picture more than a frame takes still gets the next frame.
  it(`with ${MOUNT_PER_FRAME + 1} pictures near the view, the first frame mounts ${MOUNT_PER_FRAME} and the next frame the last one`, () => {
    const shots = Array.from({ length: MOUNT_PER_FRAME + 1 }, (_, index) => screenshot(`s${index}`, (index + 1) * MINUTE, index + 1))
    mountLibrary(shots)
    layOut(shots.length)
    openNearAll()
    runFrame()
    expect(document.querySelectorAll('img')).toHaveLength(MOUNT_PER_FRAME)
    runFrame()
    expect(document.querySelectorAll('img')).toHaveLength(MOUNT_PER_FRAME + 1)
    expect(withImage()).toEqual(shots.map((each) => each.id))
  })

  it('a clip mounts no <video> until idle time, after the pictures, one at a time; it keeps preload="metadata" for its first frame', () => {
    const results = [clip('c1', MINUTE, 1), screenshot('s1', 2 * MINUTE, 2), clip('c2', 3 * MINUTE, 3), screenshot('s2', 4 * MINUTE, 4)]
    mountLibrary(results)
    openNearAll()
    runFrame()
    expect(document.querySelectorAll('img')).toHaveLength(2)
    expect(document.querySelectorAll('video'), 'clips mounted with the pictures').toHaveLength(0)
    expect(runFrame(), 'a frame asked for while only clips wait').toBe(0)
    runIdle()
    expect(document.querySelectorAll('video')).toHaveLength(1)
    expect(runIdle(), 'a second clip in the same idle time').toBe(0)
    runFrame()
    runIdle()
    expect(document.querySelectorAll('video')).toHaveLength(2)
    expect(document.querySelector('video')!.getAttribute('preload')).toBe('metadata')
  })

  it('a picture that comes near while a clip waits for idle time mounts on the next frame, without waiting for idle', () => {
    mountLibrary([clip('c1', MINUTE, 1), screenshot('s1', 2 * MINUTE, 2)])
    scrollIntoView('clip:worfy-results/evidence/c1.webm', { turns: false })
    runFrame()
    expect(turns.idles.size, 'the clip waits for idle time').toBe(1)
    scrollIntoView('screenshot:worfy-results/evidence/s1.png', { turns: false })
    expect(runFrame(), 'frames asked for the picture').toBe(1)
    expect(document.querySelectorAll('img')).toHaveLength(1)
    expect(document.querySelectorAll('video')).toHaveLength(0)
    runTurns()
    expect(document.querySelectorAll('video')).toHaveLength(1)
  })

  it('a picture that comes near while the idle callback is due goes first; the clip waits for the frame after it', () => {
    mountLibrary([clip('c1', MINUTE, 1), screenshot('s1', 2 * MINUTE, 2)])
    scrollIntoView('clip:worfy-results/evidence/c1.webm', { turns: false })
    runFrame()
    scrollIntoView('screenshot:worfy-results/evidence/s1.png', { turns: false })
    runIdle()
    expect(document.querySelectorAll('video'), 'the clip let in before the picture').toHaveLength(0)
    runTurns()
    expect(document.querySelectorAll('img')).toHaveLength(1)
    expect(document.querySelectorAll('video')).toHaveLength(1)
  })

  it(`a window that is never idle still mounts the clip, ${CLIP_IDLE_DEADLINE_MS} ms after it asked for idle time`, () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(NOW)
    mountLibrary([clip('c1', MINUTE, 1)])
    scrollIntoView('clip:worfy-results/evidence/c1.webm', { turns: false })
    runFrame()
    act(() => {
      vi.advanceTimersByTime(CLIP_IDLE_DEADLINE_MS - 1)
    })
    expect(document.querySelectorAll('video')).toHaveLength(0)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(document.querySelectorAll('video')).toHaveLength(1)
  })

  it('a tile that goes out of the margin before its turn does not mount; it does once it comes back', () => {
    mountLibrary([screenshot('s1', MINUTE, 1)])
    scrollIntoView('screenshot:worfy-results/evidence/s1.png', { turns: false })
    const tile = libraryTiles()[0]!
    const load = observed.find((each) => each.element === tile && each.options?.rootMargin === '200px')!
    act(() => load.callback([{ isIntersecting: false, target: tile } as unknown as IntersectionObserverEntry], load.observer))
    runTurns()
    expect(document.querySelectorAll('img')).toHaveLength(0)
    scrollIntoView('screenshot:worfy-results/evidence/s1.png')
    expect(document.querySelectorAll('img')).toHaveLength(1)
  })

  it('a tile that still shows its picture takes no turn when it comes back within the margin', () => {
    mountLibrary([screenshot('s1', MINUTE, 1)])
    scrollIntoView('screenshot:worfy-results/evidence/s1.png')
    const tile = libraryTiles()[0]!
    const load = observed.find((each) => each.element === tile && each.options?.rootMargin === '200px')!
    for (const isIntersecting of [false, true]) {
      act(() => load.callback([{ isIntersecting, target: tile } as unknown as IntersectionObserverEntry], load.observer))
    }
    expect(turns.frames.size, 'a frame asked for a picture already shown').toBe(0)
    expect(document.querySelectorAll('img')).toHaveLength(1)
  })

  it('Library closed while tiles wait leaves no frame or idle callback behind', () => {
    mountLibrary([screenshot('s1', MINUTE, 1), clip('c1', 2 * MINUTE, 2)])
    scrollIntoView('clip:worfy-results/evidence/c1.webm', { turns: false })
    runFrame()
    scrollIntoView('screenshot:worfy-results/evidence/s1.png', { turns: false })
    expect([turns.frames.size, turns.idles.size], 'a frame and an idle callback asked for').toEqual([1, 1])
    cleanup()
    expect([turns.frames.size, turns.idles.size], 'left behind').toEqual([0, 0])
  })
})
