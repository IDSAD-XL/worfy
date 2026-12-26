// The section Results of the Project panel's tab Work, between Needs you and In work (worfy-results ticket 05; ADR-0120,
// points 1, 2, 4 and 6; the spec's adviser decisions on Results, on opening and on Linked machine). What the work of the
// Project made, as tiles — only Results with a picture, the newest first: four in a 2×2 grid, or one row of two while
// the owner owes more than one Ask (Q30); the screenshots of one Ticket in one tile with «+N». A tile shows the picture
// of its Result, or a drawn tile while there is none (ResultPicture.tsx). When nothing with a picture came in 7 days,
// no tiles show: the heading with «View all» and the line of Code stories stay. A window of a Linked machine shows the
// pictures of that Machine, each file fetched by its Result (ticket 13, result-files.ts); a tile says «Preview on the other
// Machine» only when that Machine's worfy sends no such files; a file that does not come says why. The tiles are buttons, reached with Tab; a screen reader hears the kind, the title and the time of each.
// The heading's «View all» opens Library (ticket 06, results/Library.tsx); under the tiles, the line «N Code stories since
// yesterday →» — counted from the start of yesterday, absent when none came — opens it on Code stories only.
// What it shows is results-tiles.ts; the list, results-store.ts; how a tile opens, open-result.tsx and
// results-actions.ts.
import { useState, type ReactNode } from 'react'
import { needYouCount } from '../../shared/asks/asks'
import { storiesSinceYesterday } from '../../shared/results/library'
import type { ResultTile } from '../../shared/results/rules'
import type { Result } from '../../shared/results/result'
import { useNow } from '../limits/useLimits'
import { useFileElsewhere } from '../machines/useFileElsewhere'
import { openLibrary } from '../results/library-store'
import { useAsks } from './asks-store'
import { openResult, type OpenResultContext, type ResultOverlay } from './open-result'
import { ResultOverlayView } from './ResultOverlay'
import { ResultPicture } from './ResultPicture'
import { resultsActions } from './results-actions'
import { useResults } from './results-store'
import { KIND_LABELS, pictureKey, resultAge, resultsLayoutOf, shownTiles, tileLabel } from './results-tiles'
import type { WorkSectionProps } from './work-sections'

export interface ResultsListProps extends Omit<OpenResultContext, 'showOverlay'> {
  /** The Project's Results, newest first (results-store.ts). */
  results: readonly Result[]
  /** The Asks the owner owes: more than one — one row of tiles (Q30). */
  needYou: number
}

/** One tile of Results; the row of an Epic's Results in its overview draws the same (epic-overview/MaterialsTab.tsx). */
export function ResultTileButton({ projectId, tile, now, onOpen }: { projectId: string; tile: ResultTile; now: number; onOpen: () => void }) {
  const { result, more } = tile
  return (
    <button type="button" className="w-hover-block w-hover-block--flush w-results__tile" aria-label={tileLabel(tile, now)} title={result.title} data-testid="result-tile" data-result={result.id} data-kind={result.kind} onClick={onOpen}>
      {/* The picture, the drawn tile's title and «+N» are in the name already (tileLabel): hidden, so the text a screen
          reader is told the tile shows is the caption alone, which the name starts with. */}
      <span className="w-results__frame" aria-hidden="true">
        <ResultPicture key={pictureKey(result)} projectId={projectId} result={result} />
        {more === 0 ? null : (
          <span className="w-results__more" data-testid="result-more">
            +{more}
          </span>
        )}
      </span>
      <span className="w-results__caption">
        {/* The space is for the tile's text, not its look (a flex box draws none): without it the title and the kind
            run on in the text a screen reader is told the tile shows — «ThemedCard» — and the name does not hold it. */}
        <span className="w-results__title">{result.title}</span>{' '}
        <span className="w-results__meta">
          {KIND_LABELS[result.kind]} <span aria-hidden="true">·</span> <time dateTime={result.at}>{resultAge(result.at, now)}</time>
        </span>
      </span>
    </button>
  )
}

/** The section for a list of the Project; exported for tests, which pass their own. */
export function ResultsList({ results, needYou, ...context }: ResultsListProps) {
  const { projectId, now } = context
  const [overlay, setOverlay] = useState<ResultOverlay | null>(null)
  const layout = resultsLayoutOf(needYou)
  const tiles = shownTiles(results, now, layout)
  const stories = storiesSinceYesterday(results, now)

  return (
    <section className="w-results" aria-labelledby="results-heading" data-testid="results">
      <div className="w-results__head">
        <h2 id="results-heading" className="w-in-work__heading">
          Results
        </h2>
        <button type="button" className="w-link w-results__all" onClick={() => openLibrary(projectId)}>
          View all
        </button>
      </div>
      {tiles.length === 0 ? null : (
        <ul className="w-results__tiles" data-layout={layout} data-testid="results-tiles">
          {tiles.map((tile) => (
            <li key={tile.result.id}>
              <ResultTileButton projectId={projectId} tile={tile} now={now} onOpen={() => openResult(tile.result, { ...context, showOverlay: setOverlay })} />
            </li>
          ))}
        </ul>
      )}
      {stories === 0 ? null : (
        <button type="button" className="w-link w-results__stories" data-testid="results-stories" onClick={() => openLibrary(projectId, 'stories')}>
          {stories} {stories === 1 ? 'Code story' : 'Code stories'} since yesterday →
        </button>
      )}
      {overlay === null ? null : <ResultOverlayView overlay={overlay} projectId={projectId} actions={context.actions} onClose={() => setOverlay(null)} />}
    </section>
  )
}

/** The section Results of the Project the panel stands in; nothing until main's list is read. */
export function Results(props: WorkSectionProps): ReactNode {
  const results = useResults(props.projectId)
  const asks = useAsks(props.projectId)
  const now = useNow()
  const elsewhere = useFileElsewhere()
  if (results === null) return null
  return (
    <ResultsList
      projectId={props.projectId}
      results={results}
      now={now}
      needYou={asks === null ? 0 : needYouCount(asks.asks)}
      actions={resultsActions(props.projectId)}
      elsewhere={elsewhere}
      openDetail={props.openDetail}
    />
  )
}
