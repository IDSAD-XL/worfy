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
// first, «Show older» adds the next 300. A tile loads its picture only once it comes into view, and keeps it; the
// picture is the one of Results (project-panel/ResultPicture.tsx), so a Linked machine's window sees «Preview on the
// other Machine» in place of each.
//
// A Result opens as from Results (project-panel/open-result.tsx): a screenshot or a clip over Library, a prototype in
// the default program; a Card's details inside Library, «← Library» back; a Code story in its Story view and a Card's
// Open on Canvas leave Library, so they close it. Read-only: nothing here writes.
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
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

/** Whether the element came into view once; true at once where the engine has no IntersectionObserver. */
function useSeen(ref: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver !== 'function')
  useEffect(() => {
    const element = ref.current
    if (seen || element === null) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        setSeen(true)
      },
      // A tile just below the fold starts loading before it is scrolled to.
      { rootMargin: '200px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, seen])
  return seen
}

function LibraryTile({ projectId, tile, now, onOpen }: { projectId: string; tile: ResultTile; now: number; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  const seen = useSeen(ref)
  const { result, more } = tile
  const origin = originOf(result)
  return (
    <button
      ref={ref}
      type="button"
      className="w-hover-block w-hover-block--flush w-results__tile"
      aria-label={tileLabel(tile, now, origin)}
      title={result.title}
      data-testid="library-tile"
      data-result={result.id}
      data-kind={result.kind}
      onClick={onOpen}
    >
      {/* As on the Project panel's tile (Results.tsx): the name starts with the caption; the rest is hidden. */}
      <span className="w-results__frame" aria-hidden="true">
        {seen ? <ResultPicture key={pictureKey(result)} projectId={projectId} result={result} /> : null}
        {more === 0 ? null : <span className="w-results__more">+{more}</span>}
      </span>
      <span className="w-results__caption">
        {/* The spaces keep the parts apart in the tile's text, as on the Project panel's tile (Results.tsx). */}
        <span className="w-results__title">{result.title}</span>{' '}
        <span className="w-results__meta">
          {KIND_LABELS[result.kind]} <span aria-hidden="true">·</span> <time dateTime={result.at}>{resultAge(result.at, now)}</time>
        </span>{' '}
        {origin === '' ? null : <span className="w-results__meta w-library__origin">{origin}</span>}
      </span>
    </button>
  )
}

function StoryRow({ result, now, onOpen }: { result: Result; now: number; onOpen: () => void }) {
  const origin = originOf(result)
  const age = resultAge(result.at, now)
  return (
    <button
      type="button"
      className="w-library__story"
      aria-label={`${result.title}${origin === '' ? '' : `, ${origin}`}, ${age}, ${KIND_LABELS.story}`}
      data-testid="library-story"
      data-result={result.id}
      onClick={onOpen}
    >
      {/* The spaces keep the parts apart in the row's text (a flex box draws none), as on the tiles. */}
      <span className="w-library__story-title">{result.title}</span>{' '}
      <span className="w-library__origin">{origin}</span>{' '}
      <time className="w-library__story-time" dateTime={result.at}>
        {age}
      </time>
    </button>
  )
}

export interface LibraryViewProps {
  projectId: string
  /** The Project's Results, newest first; null until main's list is read. */
  results: readonly Result[] | null
  now: number
  /** The filter pressed on opening. */
  initialFilter: LibraryFilter
  actions: ResultsActions
  elsewhere: OpenResultContext['elsewhere']
  onClose: () => void
}

/** The layer for a list; exported for tests, which pass their own. */
export function LibraryView({ projectId, results, now, initialFilter, actions, elsewhere, onClose }: LibraryViewProps) {
  const titleId = useId()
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
  const open = (result: Result) => openResult(result, { projectId, now, actions: leaving, elsewhere, openDetail: setDetail, showOverlay: setOverlay })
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
          </div>
          <div className="w-library__body">
            {view === null ? (
              <p className="w-library__empty">Reading the Results…</p>
            ) : view.days.length === 0 ? (
              <p className="w-library__empty">{results?.length === 0 ? 'No Results yet.' : 'Nothing matches.'}</p>
            ) : (
              view.days.map((day) => (
                <section key={day.start} className="w-library__day" aria-label={dayLabel(day.start, now)} data-testid="library-day">
                  <h3 className="w-library__day-title">{dayLabel(day.start, now)}</h3>
                  {day.tiles.length === 0 ? null : (
                    <ul className="w-library__tiles" data-testid="library-tiles">
                      {day.tiles.map((tile) => (
                        <li key={tile.result.id}>
                          <LibraryTile projectId={projectId} tile={tile} now={now} onOpen={() => open(tile.result)} />
                        </li>
                      ))}
                    </ul>
                  )}
                  {day.stories.length === 0 ? null : (
                    <ul className="w-library__stories" data-testid="library-stories">
                      {day.stories.map((result) => (
                        <li key={result.id}>
                          <StoryRow result={result} now={now} onOpen={() => open(result)} />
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
  const now = useNow()
  const elsewhere = useFileElsewhere()
  const actions = useMemo(() => resultsActions(projectId), [projectId])
  return <LibraryView projectId={projectId} results={results} now={now} initialFilter={filter} actions={actions} elsewhere={elsewhere} onClose={closeLibrary} />
}

/** The layer of the app: mounted once by the shell (AppShell.tsx), on screen while Library is open. */
export function LibraryHost() {
  const open = useLibrary((state) => state.open)
  if (open === null) return null
  return <LibraryOfProject key={`${open.projectId}:${open.filter}`} projectId={open.projectId} filter={open.filter} />
}
