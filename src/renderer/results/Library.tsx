// Library (worfy-results ticket 06; ADR-0120, points 2, 4 and 6; the spec's adviser decisions on Library and on Linked
// machine): every Result of a Project, in a layer over the window — a modal Dialog of the kit (theme/kit/Dialog.tsx), so
// Esc closes it, Tab goes round its controls and the focus goes back where it was. It opens from «View all» of Results,
// from the line of Code stories under the tiles (Code stories pressed) and from the Command palette, on the Canvas too
// (library-store.ts); there is no View button of its own.
//
// By day, the newest first: a day's tiles on top — the same tiles as Results, the screenshots of one Ticket in one tile
// with «+N» — its Code stories as rows under them: title, PR, Ticket. A filter by kind — All, Cards, Prototypes,
// Screenshots, Code stories — a field Epic (all Epics, or one: «View all in Library» of an Epic overview opens it on that
// Epic, worfy-epic-overview ticket 07) and a search by title, Ticket, PR, Session and topic (src/shared/results/library.ts). Each Result
// says the Ticket, PR and Session it came from; a screen reader hears its kind, title and time first. The 300 newest
// first, «Show older» adds the next 300. The picture is the one of Results (project-panel/ResultPicture.tsx), so a
// Linked machine's window sees the pictures of that Machine, and «Preview on the other Machine» only where its worfy
// sends no such files or a file does not come (worfy-results ticket 13).
//
// A long scroll stays smooth (worfy-polish ticket 225): a tile mounts its picture — an <img>, a clip's <video> — only
// while it is near the view of the list (useNear; two observers for the whole list, against the list that scrolls) and
// drops it once it is far again, so the pictures in the DOM are the ones around the view, not every one scrolled past.
// The tiles that come near together take turns (worfy-polish ticket 230): a few pictures per frame, those in view
// first, and the clips' <video> one at a time in idle time, so opening Library does not decode them all in one frame; a
// tile and a row are drawn again only when their Result changes (memo, one `open` for all of them), and one clock of the
// minute (useMinute) redraws only the times and the day titles (Age, DayTitle, the names a screen reader hears), not
// the list. The tiles far from the view are not laid out or painted (library.css,
// content-visibility).
//
// Until the list is read, the outlines of tiles stand in its place, or why it was not read with Retry (worfy-polish
// ticket 621).
//
// A Result opens as from Results (project-panel/open-result.tsx): a screenshot, a clip or a prototype's viewer
// (PrototypeViewer.tsx) over Library; a Card's details inside Library, «← Library» back; a Code story in its Story view and a Card's
// Open on Canvas leave Library, so they close it. Read-only: nothing here writes.
import { createContext, memo, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { dayLabel, LIBRARY_FILTER_LABELS, LIBRARY_FILTERS, LIBRARY_PAGE, libraryEpics, libraryView, sessionLabel, ticketLabel, type LibraryFilter } from '../../shared/results/library'
import type { Result } from '../../shared/results/result'
import type { ResultTile } from '../../shared/results/rules'
import { useFileElsewhere } from '../machines/useFileElsewhere'
import { openResult, type OpenResultContext, type ResultOverlay } from '../project-panel/open-result'
import { ResultOverlayView } from '../project-panel/ResultOverlay'
import '../project-panel/project-panel.css'
import { ResultPicture } from '../project-panel/ResultPicture'
import { resultsActions, type ResultsActions } from '../project-panel/results-actions'
import { ResultTilesLoading } from '../project-panel/Results'
import { readResultsAgain, useResults, useResultsFailure } from '../project-panel/results-store'
import { KIND_LABELS, pictureKey, resultAge, tileLabel } from '../project-panel/results-tiles'
import type { WorkDetail } from '../project-panel/work-sections'
import { useKeptFocus } from '../theme/kept-focus'
import { Dialog } from '../theme/kit/Dialog'
import { LoadFailed, SkeletonBlock } from '../theme/kit/Skeleton'
import { ToggleGroup, ToggleGroupItem } from '../theme/kit/ToggleGroup'
import { Select } from '../theme/Select'
import { closeLibrary, useLibrary } from './library-store'
import './library.css'

/** Where a Result came from, in words: its Ticket, its PR, its Session, a prototype's topic. */
function originOf(result: Result): string {
  const { origin } = result
  const ticket = ticketLabel(origin)
  return [ticket, origin.pr === null ? null : `#${origin.pr}`, origin.session === null ? null : `Session ${sessionLabel(origin.session)}`, origin.topic]
    .filter((part) => part !== null)
    .join(' · ')
}

/** The outlines of tiles until the list is read: two rows. */
const LOADING_TILES = 8

/** How near the view a tile mounts its picture: a tile just below the fold starts loading before it is scrolled to. */
const LOAD_MARGIN = '200px'
/**
 * How far from the view a tile keeps its picture before it drops it: a few screens, so a short scroll back finds the
 * pictures still there, and a long one leaves only those around the view in the DOM.
 */
const KEEP_MARGIN = '1500px'

/**
 * How many tiles mount their picture in one animation frame (worfy-polish ticket 230). On the CI Mac runner Library
 * opened with some 44 pictures mounting at once, and its first frames waited 400–700 ms on their decode and upload with
 * no script running: a few per frame spread that work over the frames that follow.
 */
export const MOUNT_PER_FRAME = 4

/** What a tile mounts: a picture (an <img>, a drawn tile, a placeholder) or a clip's <video>. */
type Mount = 'picture' | 'clip'

/** Tells a tile whether it may show its picture, until the returned function stops it. */
type WatchNear = (element: Element, mount: Mount, onNear: (near: boolean) => void) => () => void

/** How far an element is from the view of `root`, in pixels: 0 when any of it is in view. */
function distanceFromView(root: Element, element: Element): number {
  const view = root.getBoundingClientRect()
  const box = element.getBoundingClientRect()
  return box.bottom < view.top ? view.top - box.bottom : box.top > view.bottom ? box.top - view.bottom : 0
}

/**
 * Two observers for the whole list, against the element that scrolls (`root`): an element is near once it comes within
 * LOAD_MARGIN of the list's view, and far again once it is more than KEEP_MARGIN away. The root is the list, not the
 * window: an element scrolled out of the list is clipped by it, so a margin of the window would never reach it.
 *
 * A tile that comes near does not mount its picture at once (worfy-polish ticket 230): it waits its turn. Each animation
 * frame lets MOUNT_PER_FRAME pictures in, those in the list's view first, then the nearest. A clip's <video> starts a
 * media pipeline, so a clip is let in only in idle time (or after CLIP_IDLE_DEADLINE_MS), one per frame, once no
 * picture waits; pictures that come near meanwhile still get their frames. A tile that goes out of
 * LOAD_MARGIN before its turn stops waiting, and waits again when it comes back.
 */
function watchNearIn(root: Element): { watch: WatchNear; stop: () => void } {
  const listeners = new Map<Element, { mount: Mount; onNear: (near: boolean) => void }>()
  const waiting = new Set<Element>()
  // The tiles let in and not yet far: one that comes back within LOAD_MARGIN still shows its picture, so it takes no turn.
  const shown = new Set<Element>()
  let frame: number | undefined
  let idle: number | undefined
  const nearest = (mount: Mount): Element[] =>
    [...waiting]
      .filter((element) => listeners.get(element)?.mount === mount)
      .map((element) => ({ element, distance: distanceFromView(root, element) }))
      .sort((a, b) => a.distance - b.distance)
      .map((each) => each.element)
  const letIn = (element: Element): void => {
    waiting.delete(element)
    shown.add(element)
    listeners.get(element)?.onNear(true)
  }
  const waitingFor = (mount: Mount): boolean => [...waiting].some((element) => listeners.get(element)?.mount === mount)
  // A frame whenever a picture waits, even while a clip waits for idle time; a frame for a clip only while it has no
  // idle callback asked for yet (onFrame asks for it).
  const nextFrame = (): void => {
    if (frame !== undefined) return
    if (waitingFor('picture') || (idle === undefined && waitingFor('clip'))) frame = requestAnimationFrame(onFrame)
  }
  function onFrame(): void {
    frame = undefined
    const pictures = nearest('picture')
    for (const element of pictures.slice(0, MOUNT_PER_FRAME)) letIn(element)
    if (pictures.length > MOUNT_PER_FRAME) nextFrame()
    else if (idle === undefined && waitingFor('clip')) idle = whenIdle(onIdle)
  }
  function onIdle(): void {
    idle = undefined
    // A picture that came near meanwhile goes first; a clip waits for the frame after it.
    if (!waitingFor('picture')) {
      const clip = nearest('clip')[0]
      if (clip !== undefined) letIn(clip)
    }
    nextFrame()
  }
  const load = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!listeners.has(entry.target) || shown.has(entry.target)) continue
        if (entry.isIntersecting) waiting.add(entry.target)
        else waiting.delete(entry.target)
      }
      nextFrame()
    },
    { root, rootMargin: LOAD_MARGIN },
  )
  const keep = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) continue
        waiting.delete(entry.target)
        shown.delete(entry.target)
        listeners.get(entry.target)?.onNear(false)
      }
    },
    { root, rootMargin: KEEP_MARGIN },
  )
  const watch: WatchNear = (element, mount, onNear) => {
    listeners.set(element, { mount, onNear })
    load.observe(element)
    keep.observe(element)
    return () => {
      listeners.delete(element)
      waiting.delete(element)
      shown.delete(element)
      load.unobserve(element)
      keep.unobserve(element)
    }
  }
  return {
    watch,
    stop: () => {
      load.disconnect()
      keep.disconnect()
      waiting.clear()
      shown.clear()
      if (frame !== undefined) cancelAnimationFrame(frame)
      if (idle !== undefined) cancelWhenIdle(idle)
    },
  }
}

/**
 * How long a clip waits for idle time at most: a window busy in every frame (the CI Mac runner) may never be idle, and
 * its clips would never show their first frame.
 */
export const CLIP_IDLE_DEADLINE_MS = 500

/**
 * Calls `callback` once the window is idle, or after CLIP_IDLE_DEADLINE_MS at the latest; where there is no
 * requestIdleCallback, on the next animation frame.
 */
function whenIdle(callback: () => void): number {
  return typeof requestIdleCallback === 'function' ? requestIdleCallback(callback, { timeout: CLIP_IDLE_DEADLINE_MS }) : requestAnimationFrame(callback)
}

function cancelWhenIdle(handle: number): void {
  if (typeof cancelIdleCallback === 'function') cancelIdleCallback(handle)
  else cancelAnimationFrame(handle)
}

/** The watch of the list a tile is in; null until the list is on screen, and where there is no IntersectionObserver. */
const NearContext = createContext<WatchNear | null>(null)

/**
 * Whether the element is near the view of its list and its turn to mount `mount` has come (watchNearIn). Always true
 * where the engine has no IntersectionObserver.
 */
function useNear(ref: RefObject<HTMLElement | null>, mount: Mount): boolean {
  const watch = useContext(NearContext)
  const [near, setNear] = useState(() => typeof IntersectionObserver !== 'function')
  useEffect(() => {
    const element = ref.current
    if (element === null || watch === null) return
    return watch(element, mount, setNear)
  }, [ref, watch, mount])
  return near
}

/** How often the times are redrawn. */
const MINUTE_MS = 60_000

/**
 * One clock for every time of Library: one timer while anything shows a time, so the times change together and once
 * (useMinute). While nothing listens it does not tick, and the first reader takes the time now.
 */
const minuteClock = { now: 0, timer: undefined as ReturnType<typeof setInterval> | undefined, listeners: new Set<() => void>() }

function subscribeMinute(listener: () => void): () => void {
  minuteClock.listeners.add(listener)
  minuteClock.timer ??= setInterval(() => {
    minuteClock.now = Date.now()
    for (const each of minuteClock.listeners) each()
  }, MINUTE_MS)
  return () => {
    minuteClock.listeners.delete(listener)
    if (minuteClock.listeners.size > 0) return
    clearInterval(minuteClock.timer)
    minuteClock.timer = undefined
  }
}

function minuteNow(): number {
  // A clock that does not tick is read anew, but the same for a second, so one drawing of the list reads one time.
  if (minuteClock.timer === undefined && Math.abs(Date.now() - minuteClock.now) >= 1000) minuteClock.now = Date.now()
  return minuteClock.now
}

/** The time now, redrawn once a minute by the one clock of Library. */
const useMinute = (): number => useSyncExternalStore(subscribeMinute, minuteNow)

/** How long ago `at` was, redrawn by the minute's clock alone. */
function Age({ at }: { at: string }) {
  return resultAge(at, useMinute())
}

/** What a screen reader hears of a tile, redrawn by the minute's clock alone. */
function TileName({ tile, origin }: { tile: ResultTile; origin: string }) {
  return tileLabel(tile, useMinute(), origin)
}

/** A day's name — Today, Yesterday, a date — redrawn by the minute's clock alone. */
function DayTitle({ start }: { start: number }) {
  return dayLabel(start, useMinute())
}

/** Opens a Result: one function for every tile and row of the list, so a drawn tile is not drawn again for a new one. */
type OpenOne = (result: Result) => void

const LibraryTile = memo(function LibraryTile({ projectId, tile, onOpen }: { projectId: string; tile: ResultTile; onOpen: OpenOne }) {
  const ref = useRef<HTMLButtonElement>(null)
  const { result, more } = tile
  // A clip with its file shows the first frame in a <video>, which waits for idle time; a clip without one shows a
  // drawn tile or a placeholder, as a picture does.
  const near = useNear(ref, result.kind === 'clip' && result.image.status === 'evidence' ? 'clip' : 'picture')
  const nameId = useId()
  const origin = originOf(result)
  return (
    <button
      ref={ref}
      type="button"
      className="w-hover-block w-hover-block--flush w-results__tile"
      aria-labelledby={nameId}
      title={result.title}
      data-testid="library-tile"
      data-result={result.id}
      data-kind={result.kind}
      onClick={() => onOpen(result)}
    >
      <span id={nameId} hidden>
        <TileName tile={tile} origin={origin} />
      </span>
      {/* As on the Project panel's tile (Results.tsx): the name starts with the caption; the rest is hidden. */}
      <span className="w-results__frame" aria-hidden="true">
        {near ? <ResultPicture key={pictureKey(result)} projectId={projectId} result={result} /> : null}
        {more === 0 ? null : <span className="w-results__more">+{more}</span>}
      </span>
      <span className="w-results__caption">
        {/* The spaces keep the parts apart in the tile's text, as on the Project panel's tile (Results.tsx). */}
        <span className="w-results__title">{result.title}</span>{' '}
        <span className="w-results__meta">
          {KIND_LABELS[result.kind]} <span aria-hidden="true">·</span>{' '}
          <time dateTime={result.at}>
            <Age at={result.at} />
          </time>
        </span>{' '}
        {origin === '' ? null : <span className="w-results__meta w-library__origin">{origin}</span>}
      </span>
    </button>
  )
})

/** What a screen reader hears of a Code story row, redrawn by the minute's clock alone. */
function StoryName({ result, origin }: { result: Result; origin: string }) {
  return `${result.title}${origin === '' ? '' : `, ${origin}`}, ${resultAge(result.at, useMinute())}, ${KIND_LABELS.story}`
}

const StoryRow = memo(function StoryRow({ result, onOpen }: { result: Result; onOpen: OpenOne }) {
  const nameId = useId()
  const origin = originOf(result)
  return (
    <button type="button" className="w-library__story" aria-labelledby={nameId} data-testid="library-story" data-result={result.id} onClick={() => onOpen(result)}>
      <span id={nameId} hidden>
        <StoryName result={result} origin={origin} />
      </span>
      {/* The spaces keep the parts apart in the row's text (a flex box draws none), as on the tiles. */}
      <span className="w-library__story-title">{result.title}</span>{' '}
      <span className="w-library__origin">{origin}</span>{' '}
      <time className="w-library__story-time" dateTime={result.at}>
        <Age at={result.at} />
      </time>
    </button>
  )
})

export interface LibraryViewProps {
  projectId: string
  /** The Project's Results, newest first; null until main's list is read. */
  results: readonly Result[] | null
  /** Why the list was not read (useResultsFailure); absent or null while it is read. */
  failure?: string | null
  /** The filter pressed on opening. */
  initialFilter: LibraryFilter
  /** The Epic chosen on opening; null or absent — every Epic. */
  initialEpic?: string | null
  actions: ResultsActions
  elsewhere: OpenResultContext['elsewhere']
  onClose: () => void
}

/** The layer for a list; exported for tests, which pass their own. */
export function LibraryView({ projectId, results, failure = null, initialFilter, initialEpic = null, actions, elsewhere, onClose }: LibraryViewProps) {
  const titleId = useId()
  const dayIds = useId()
  const search = useRef<HTMLInputElement>(null)
  const [filter, setFilter] = useState<LibraryFilter>(initialFilter)
  const [epic, setEpic] = useState<string | null>(initialEpic)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(LIBRARY_PAGE)
  const [detail, setDetail] = useState<WorkDetail | null>(null)
  const [overlay, setOverlay] = useState<ResultOverlay | null>(null)
  const view = useMemo(() => (results === null ? null : libraryView(results, { filter, query, limit, epic })), [results, filter, query, limit, epic])
  const epics = useMemo(() => libraryEpics(results ?? [], epic), [results, epic])

  // Retry goes away with its press.
  useKeptFocus({ in: '.w-library .w-load-failed', or: () => search.current, afterClick: true })

  // A Code story and a Card's Open on Canvas leave Library for another view: it closes behind them.
  const leaving: ResultsActions = useMemo(
    () => ({
      ...actions,
      openCardOnCanvas: (cardId) => {
        const shown = actions.openCardOnCanvas(cardId)
        if (shown) onClose()
        return shown
      },
      openStoryFile: (path) => {
        onClose()
        actions.openStoryFile(path)
      },
      openSavedStory: (key) => {
        onClose()
        actions.openSavedStory(key)
      },
    }),
    [actions, onClose],
  )
  const open = useCallback(
    (result: Result) => openResult(result, { projectId, now: Date.now(), actions: leaving, elsewhere, openDetail: setDetail, showOverlay: setOverlay }),
    [projectId, leaving, elsewhere],
  )
  const choose = (next: LibraryFilter | null) => {
    if (next === null) return
    setFilter(next)
    setLimit(LIBRARY_PAGE)
  }
  // The element that scrolls, and the one watch of its tiles against it (watchNearIn): a new list after a Card's
  // details gets a watch of its own.
  const [watch, setWatch] = useState<WatchNear | null>(null)
  const watchList = useCallback((list: HTMLDivElement) => {
    if (typeof IntersectionObserver !== 'function') return
    const near = watchNearIn(list)
    setWatch(() => near.watch)
    return () => {
      near.stop()
      setWatch(null)
    }
  }, [])

  return (
    <Dialog open onClose={onClose} labelledBy={titleId} className="w-library" backdropClassName="w-library__backdrop" initialFocus={() => search.current} data-testid="library">
      <div className="w-library__head">
        <h2 id={titleId} className="w-library__title">
          Library
        </h2>
        <button type="button" className="w-action" onClick={onClose}>
          Close
        </button>
      </div>
      {detail !== null ? (
        <div className="w-library__body">
          <button type="button" className="w-link w-library__back" onClick={() => setDetail(null)}>
            ← Library
          </button>
          <h3 className="w-library__day-title">{detail.title}</h3>
          {detail.body}
        </div>
      ) : (
        <>
          <div className="w-library__tools">
            <input
              ref={search}
              type="search"
              className="w-library__search"
              aria-label="Search Library"
              placeholder="Search by title, Ticket, PR, Session"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setLimit(LIBRARY_PAGE)
              }}
            />
            <ToggleGroup value={filter} onValueChange={choose} className="w-library__filters" aria-label="Kind">
              {LIBRARY_FILTERS.map((each) => (
                <ToggleGroupItem key={each} value={each} className="w-library__filter">
                  {LIBRARY_FILTER_LABELS[each]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Select
              className="w-library__epic"
              aria-label="Epic"
              value={epic ?? ''}
              options={[{ value: '', label: 'All Epics' }, ...epics.map((each) => ({ value: each, label: each }))]}
              onChange={(value) => {
                setEpic(value === '' ? null : value)
                setLimit(LIBRARY_PAGE)
              }}
            />
          </div>
          <div ref={watchList} className="w-library__body">
            <NearContext.Provider value={watch}>
              {view === null ? (
                failure === null ? (
                  <ResultTilesLoading
                    count={LOADING_TILES}
                    className="w-library__tiles"
                    testId="library-loading"
                    head={
                      <p className="w-library__day-title w-library__day-title--loading">
                        <SkeletonBlock className="w-skeleton__block--line" style={{ width: 48 }} />
                        {'\u00a0'}
                      </p>
                    }
                  />
                ) : (
                  <LoadFailed text="The Results were not read" reason={failure} onRetry={() => readResultsAgain(projectId)} />
                )
              ) : view.days.length === 0 ? (
                <p className="w-library__empty">{results?.length === 0 ? 'No Results yet.' : 'Nothing matches.'}</p>
              ) : (
                view.days.map((day) => (
                  <section key={day.start} className="w-library__day" aria-labelledby={`${dayIds}-${day.start}`} data-testid="library-day">
                    <h3 id={`${dayIds}-${day.start}`} className="w-library__day-title">
                      <DayTitle start={day.start} />
                    </h3>
                    {day.tiles.length === 0 ? null : (
                      <ul className="w-library__tiles" data-testid="library-tiles">
                        {day.tiles.map((tile) => (
                          <li key={tile.result.id}>
                            <LibraryTile projectId={projectId} tile={tile} onOpen={open} />
                          </li>
                        ))}
                      </ul>
                    )}
                    {day.stories.length === 0 ? null : (
                      <ul className="w-library__stories" data-testid="library-stories">
                        {day.stories.map((result) => (
                          <li key={result.id}>
                            <StoryRow result={result} onOpen={open} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ))
              )}
              {view === null || view.older === 0 ? null : (
                <button type="button" className="w-action w-library__older" onClick={() => setLimit(limit + LIBRARY_PAGE)}>
                  Show older
                </button>
              )}
            </NearContext.Provider>
          </div>
        </>
      )}
      {overlay === null ? null : <ResultOverlayView overlay={overlay} projectId={projectId} actions={actions} onClose={() => setOverlay(null)} />}
    </Dialog>
  )
}

/** Library of the Project it was opened on, with main's list of that Project. */
function LibraryOfProject({ projectId, filter, epic }: { projectId: string; filter: LibraryFilter; epic: string | null }) {
  const results = useResults(projectId)
  const failure = useResultsFailure(projectId)
  const elsewhere = useFileElsewhere()
  const actions = useMemo(() => resultsActions(projectId), [projectId])
  return <LibraryView projectId={projectId} results={results} failure={failure} initialFilter={filter} initialEpic={epic} actions={actions} elsewhere={elsewhere} onClose={closeLibrary} />
}

/** The layer of the app: mounted once by the shell (AppShell.tsx), on screen while Library is open. */
export function LibraryHost() {
  const open = useLibrary((state) => state.open)
  if (open === null) return null
  const epic = open.epic ?? null
  return <LibraryOfProject key={`${open.projectId}:${open.filter}:${epic ?? ''}`} projectId={open.projectId} filter={open.filter} epic={epic} />
}
