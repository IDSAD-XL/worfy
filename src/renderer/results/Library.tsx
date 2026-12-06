// Library (worfy-results ticket 06; ADR-0120, points 2, 4 and 6; the spec's adviser decisions on Library and on Linked
// machine): every Result of a Project, in a layer over the window — a modal Dialog of the kit (theme/kit/Dialog.tsx), so
// Esc closes it, Tab goes round its controls and the focus goes back where it was. It opens from «View all» of Results,
// from the line of Code stories under the tiles (Code stories pressed) and from the Command palette, on the Canvas too
// (library-store.ts); there is no View button of its own.
//
// By day, the newest first: a day's tiles on top — the same tiles as Results, the screenshots of one Ticket in one tile
// with «+N» — its Code stories as rows under them: title, PR, Ticket. A filter by kind — All, Cards, Prototypes,
// Screenshots, Code stories — and a search by title, Ticket, PR, Session and topic (src/shared/results/library.ts). Each Result
// says the Ticket, PR and Session it came from; a screen reader hears its kind, title and time first. The 300 newest
// first, «Show older» adds the next 300. The picture is the one of Results (project-panel/ResultPicture.tsx), so a
// Linked machine's window sees «Preview on the other Machine» in place of each.
//
// A long scroll stays smooth (worfy-polish ticket 225): a tile mounts its picture — an <img>, a clip's <video> — only
// while it is near the view (useNear) and drops it once it is far again, so the pictures in the DOM are the ones around
// the view, not every one scrolled past; a tile and a row are drawn again only when their Result changes (memo, one
// `open` for all of them), and the minute's clock redraws only the times and the day titles (Age, DayTitle, the names a
// screen reader hears), not the list. The tiles far from the view are not laid out or painted (library.css,
// content-visibility).
//
// A Result opens as from Results (project-panel/open-result.tsx): a screenshot or a clip over Library, a prototype in
// the default program; a Card's details inside Library, «← Library» back; a Code story in its Story view and a Card's
// Open on Canvas leave Library, so they close it. Read-only: nothing here writes.
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { dayLabel, LIBRARY_FILTER_LABELS, LIBRARY_FILTERS, LIBRARY_PAGE, libraryView, sessionLabel, ticketLabel, type LibraryFilter } from '../../shared/results/library'
import type { Result } from '../../shared/results/result'
import type { ResultTile } from '../../shared/results/rules'
import { ClipOverlay } from '../canvas/nodes/EvidencePreview'
import { useNow } from '../limits/useLimits'
import { useFileElsewhere } from '../machines/useFileElsewhere'
import { openResult, type OpenResultContext, type ResultOverlay } from '../project-panel/open-result'
import '../project-panel/project-panel.css'
import { ResultPicture } from '../project-panel/ResultPicture'
import { resultsActions, type ResultsActions } from '../project-panel/results-actions'
import { useResults } from '../project-panel/results-store'
import { KIND_LABELS, pictureKey, resultAge, tileLabel } from '../project-panel/results-tiles'
import type { WorkDetail } from '../project-panel/work-sections'
import { ImageOverlay } from '../session/MessageAttachments'
import { Dialog } from '../theme/kit/Dialog'
import { ToggleGroup, ToggleGroupItem } from '../theme/kit/ToggleGroup'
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

/** How near the view a tile mounts its picture: a tile just below the fold starts loading before it is scrolled to. */
const LOAD_MARGIN = '200px'
/**
 * How far from the view a tile keeps its picture before it drops it: a few screens, so a short scroll back finds the
 * pictures still there, and a long one leaves only those around the view in the DOM.
 */
const KEEP_MARGIN = '1500px'

/**
 * Whether the element is near the view: true once it comes within LOAD_MARGIN of it, false again once it is more than
 * KEEP_MARGIN away. Always true where the engine has no IntersectionObserver.
 */
function useNear(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver !== 'function')
  useEffect(() => {
    const element = ref.current
    if (element === null || typeof IntersectionObserver !== 'function') return
    const load = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true)
    }, { rootMargin: LOAD_MARGIN })
    const keep = new IntersectionObserver((entries) => {
      if (entries.at(-1)?.isIntersecting === false) setNear(false)
    }, { rootMargin: KEEP_MARGIN })
    load.observe(element)
    keep.observe(element)
    return () => {
      load.disconnect()
      keep.disconnect()
    }
  }, [ref])
  return near
}

/** How long ago `at` was, redrawn by the minute's clock alone. */
function Age({ at }: { at: string }) {
  return resultAge(at, useNow())
}

/** What a screen reader hears of a tile, redrawn by the minute's clock alone. */
function TileName({ tile, origin }: { tile: ResultTile; origin: string }) {
  const label = tileLabel(tile, useNow())
  return origin === '' ? label : `${label}, ${origin}`
}

/** A day's name — Today, Yesterday, a date — redrawn by the minute's clock alone. */
function DayTitle({ start }: { start: number }) {
  return dayLabel(start, useNow())
}

/** Opens a Result: one function for every tile and row of the list, so a drawn tile is not drawn again for a new one. */
type OpenOne = (result: Result) => void

const LibraryTile = memo(function LibraryTile({ projectId, tile, onOpen }: { projectId: string; tile: ResultTile; onOpen: OpenOne }) {
  const ref = useRef<HTMLButtonElement>(null)
  const near = useNear(ref)
  const nameId = useId()
  const { result, more } = tile
  const origin = originOf(result)
  return (
    <button
      ref={ref}
      type="button"
      className="w-results__tile"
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
      <span className="w-results__frame">
        {near ? <ResultPicture key={pictureKey(result)} projectId={projectId} result={result} /> : null}
        {more === 0 ? null : <span className="w-results__more">+{more}</span>}
      </span>
      <span className="w-results__caption">
        <span className="w-results__title">{result.title}</span>
        <span className="w-results__meta">
          {KIND_LABELS[result.kind]} ·{' '}
          <time dateTime={result.at}>
            <Age at={result.at} />
          </time>
        </span>
        {origin === '' ? null : <span className="w-results__meta w-library__origin">{origin}</span>}
      </span>
    </button>
  )
})

/** What a screen reader hears of a Code story row, redrawn by the minute's clock alone. */
function StoryName({ result, origin }: { result: Result; origin: string }) {
  return `${KIND_LABELS.story}, ${result.title}, ${resultAge(result.at, useNow())}${origin === '' ? '' : `, ${origin}`}`
}

const StoryRow = memo(function StoryRow({ result, onOpen }: { result: Result; onOpen: OpenOne }) {
  const nameId = useId()
  const origin = originOf(result)
  return (
    <button type="button" className="w-library__story" aria-labelledby={nameId} data-testid="library-story" data-result={result.id} onClick={() => onOpen(result)}>
      <span id={nameId} hidden>
        <StoryName result={result} origin={origin} />
      </span>
      <span className="w-library__story-title">{result.title}</span>
      <span className="w-library__origin">{origin}</span>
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
  /** The filter pressed on opening. */
  initialFilter: LibraryFilter
  actions: ResultsActions
  elsewhere: OpenResultContext['elsewhere']
  onClose: () => void
}

/** The layer for a list; exported for tests, which pass their own. */
export function LibraryView({ projectId, results, initialFilter, actions, elsewhere, onClose }: LibraryViewProps) {
  const titleId = useId()
  const dayIds = useId()
  const search = useRef<HTMLInputElement>(null)
  const [filter, setFilter] = useState<LibraryFilter>(initialFilter)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(LIBRARY_PAGE)
  const [detail, setDetail] = useState<WorkDetail | null>(null)
  const [overlay, setOverlay] = useState<ResultOverlay | null>(null)
  const view = useMemo(() => (results === null ? null : libraryView(results, { filter, query, limit })), [results, filter, query, limit])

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
          <button type="button" className="w-library__back" onClick={() => setDetail(null)}>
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
          </div>
          <div className="w-library__body">
            {view === null ? (
              <p className="w-library__empty">Reading the Results…</p>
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
          </div>
        </>
      )}
      {overlay === null ? null : overlay.kind === 'clip' ? (
        <ClipOverlay src={overlay.src} name={overlay.name} onClose={() => setOverlay(null)} />
      ) : (
        <ImageOverlay src={overlay.src} name={overlay.name} onClose={() => setOverlay(null)} />
      )}
    </Dialog>
  )
}

/** Library of the Project it was opened on, with main's list of that Project. */
function LibraryOfProject({ projectId, filter }: { projectId: string; filter: LibraryFilter }) {
  const results = useResults(projectId)
  const elsewhere = useFileElsewhere()
  const actions = useMemo(() => resultsActions(projectId), [projectId])
  return <LibraryView projectId={projectId} results={results} initialFilter={filter} actions={actions} elsewhere={elsewhere} onClose={closeLibrary} />
}

/** The layer of the app: mounted once by the shell (AppShell.tsx), on screen while Library is open. */
export function LibraryHost() {
  const open = useLibrary((state) => state.open)
  if (open === null) return null
  return <LibraryOfProject key={`${open.projectId}:${open.filter}`} projectId={open.projectId} filter={open.filter} />
}
