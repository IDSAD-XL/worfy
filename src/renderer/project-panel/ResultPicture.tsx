// The picture of a Result and the details of a Card (worfy-results ticket 05; ADR-0120, points 2 and 6): what a tile of
// Results, a row of In work and a Card's details in the panel show. An Evidence screenshot shows in the theme of worfy
// (its dark shot when the system is dark), a clip its first frame with ▶. A Card shows its picture of worfy's theme
// (ticket 07): while there is none, a drawn tile — the icon of its kind and its title — under the page the picture is
// taken from (CardSnapshot.tsx); after a change of its data alone, its last picture of the same files under that page;
// after two failures, the drawn tile alone. A prototype's tile does the same (ticket 08), from a page of 1280×800 laid
// out in the tile. A window of a Linked machine gets no pictures: «Preview on the other Machine».
import { useSyncExternalStore, useState } from 'react'
import { CARD_PICTURE_FILE_PATTERN, cardPictureUrl, pictureAtWidth, TILE_PICTURE_WIDTH, type PictureTheme } from '../../shared/images'
import type { Result } from '../../shared/results/result'
import { prototypeOf } from '../../shared/results/rules'
import { evidenceFileAt } from '../../shared/workflow/evidence'
import { CardSnapshot } from './CardSnapshot'
import { DARK_THEME, resultAge } from './results-tiles'
import type { ResultsActions } from './results-actions'

/** worfy's theme now, and again when it changes: the theme of the picture a Card's tile shows. */
function usePictureTheme(): PictureTheme {
  const dark = useSyncExternalStore(
    (changed) => {
      if (typeof window.matchMedia !== 'function') return () => undefined
      const query = window.matchMedia(DARK_THEME)
      query.addEventListener('change', changed)
      return () => query.removeEventListener('change', changed)
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(DARK_THEME).matches,
  )
  return dark ? 'dark' : 'light'
}

/** The icon of a kind on a drawn tile. */
function KindIcon({ kind }: { kind: Result['kind'] }) {
  const path =
    kind === 'card'
      ? 'M3 3.5h10v9H3zM3 6.5h10'
      : kind === 'prototype'
        ? 'M2.5 3.5h11v9h-11zM5.5 8l-1.5 1.5L5.5 11M10.5 8l1.5 1.5-1.5 1.5'
        : kind === 'clip'
          ? 'M2.5 4h11v8h-11zM7 6.2v3.6L10 8z'
          : kind === 'screenshot'
            ? 'M2.5 4h11v8h-11zM4.5 10.5l2.5-3 2 2 1.5-1.5 1.5 2.5'
            : 'M4 2.5h6l2 2v9H4zM6 7h4M6 9.5h4'
  return (
    <svg className="w-results__icon" width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

/** The drawn tile of a Result without a picture: the icon of its kind and its title. */
function Drawn({ result }: { result: Result }) {
  return (
    <span className="w-results__drawn" data-testid="result-drawn" data-kind={result.kind}>
      <KindIcon kind={result.kind} />
      <span className="w-results__drawn-title">{result.title}</span>
    </span>
  )
}

/**
 * The picture of a Result: its Evidence file — the screenshot of worfy's theme, the first frame of a clip with ▶ — the
 * placeholder of a Linked machine's window, or the drawn tile. A file that does not load leaves the drawn tile.
 */
export function ResultPicture({ projectId, result }: { projectId: string; result: Result }) {
  const [broken, setBroken] = useState(false)
  const theme = usePictureTheme()
  const { image } = result
  if (image.status === 'picture') {
    const name = theme === 'dark' ? image.dark : image.light
    // The whole picture, no `?width=` copy: it is taken at the size of the Node, and its name holds the version of the
    // Card (its stamp), so it needs no `?v=`; the answer is no-store, so a picture taken again at that name is read anew.
    const src = name === null || broken ? null : cardPictureUrl(projectId, name)
    // The picture kept may be of older data of the same files (main shows it until the new one is taken).
    const current = name !== null && CARD_PICTURE_FILE_PATTERN.exec(name)?.[2] === image.stamp
    // No picture of this version in this theme yet: the page it is taken from, over the drawn tile or the older picture.
    const prototype = prototypeOf(result)
    const subject = result.open.kind === 'card' ? { cardId: result.open.cardId } : prototype === null ? null : { prototype }
    const snapshot = image.gaveUp || current || subject === null ? null : <CardSnapshot projectId={projectId} subject={subject} stamp={image.stamp} theme={theme} />
    if (src !== null) {
      return (
        <>
          <picture className="w-results__picture" data-testid="result-picture">
            <img className="w-results__image" src={src} alt="" onError={() => setBroken(true)} />
          </picture>
          {snapshot}
        </>
      )
    }
    return (
      <>
        <Drawn result={result} />
        {snapshot}
      </>
    )
  }
  if (image.status === 'none' && image.reason === 'other-machine') {
    return (
      <span className="w-results__elsewhere" data-testid="result-elsewhere">
        Preview on the other Machine
      </span>
    )
  }
  const src = image.status === 'evidence' && !broken ? evidenceFileAt(projectId, image.path, image.commit) : null
  if (image.status !== 'evidence' || src === null) return <Drawn result={result} />
  if (result.kind === 'clip') {
    return (
      <span className="w-results__clip" data-testid="result-clip">
        <video className="w-results__image" src={src} muted preload="metadata" aria-hidden="true" tabIndex={-1} onError={() => setBroken(true)} />
        <span className="w-results__play" data-testid="result-play" aria-hidden="true">
          ▶
        </span>
      </span>
    )
  }
  const dark = image.darkPath === null ? null : evidenceFileAt(projectId, image.darkPath, image.commit)
  // A tile asks for a copy no wider than it shows (pictureAtWidth, worfy-polish ticket 225): main makes it once per
  // file, and the window decodes some 500 × 300 pixels, not a whole screenshot of up to 8 MB. The address pins the
  // bytes, so the window keeps the copy and a tile shown again decodes and fetches nothing (worfy-polish ticket 229): a
  // file of a commit by its commit; a file of the folder by its time (the newest of both themes' files, rules.ts), so
  // a file written again is another address and an old copy is never shown.
  const version = image.commit === null ? Date.parse(result.at) : null
  return (
    <picture className="w-results__picture" data-testid="result-picture">
      {dark === null ? null : <source media={DARK_THEME} srcSet={pictureAtWidth(dark, TILE_PICTURE_WIDTH, version)} />}
      {/* Decoded off the main thread, so a scroll past large screenshots does not wait for them (worfy-polish ticket 225). */}
      <img className="w-results__image" src={pictureAtWidth(src, TILE_PICTURE_WIDTH, version)} alt="" decoding="async" loading="lazy" onError={() => setBroken(true)} />
    </picture>
  )
}

export interface CardDetailProps {
  projectId: string
  result: Result
  now: number
  actions: Pick<ResultsActions, 'openCardOnCanvas'>
}

/** The details of a Card, in place of the sections: its picture, when it changed, where it comes from, Open on Canvas. */
export function CardDetail({ projectId, result, now, actions }: CardDetailProps) {
  const [missing, setMissing] = useState(false)
  const { origin, open } = result
  if (open.kind !== 'card') return null
  const ticket = origin.epic === null ? null : origin.ticket === null ? origin.epic : `${origin.epic} ${String(origin.ticket).padStart(2, '0')}`
  return (
    <div className="w-results__detail" data-testid="result-card-detail">
      <div className="w-results__detail-picture">
        <ResultPicture projectId={projectId} result={result} />
      </div>
      <dl className="w-in-work__facts">
        <dt>Changed</dt>
        <dd>
          <time dateTime={result.at}>{resultAge(result.at, now)}</time>
        </dd>
        {ticket === null ? null : (
          <>
            <dt>Linked to</dt>
            <dd className="w-mono">{ticket}</dd>
          </>
        )}
        {origin.session === null ? null : (
          <>
            <dt>Last changed by</dt>
            <dd className="w-mono">Session {origin.session.slice(0, 8)}</dd>
          </>
        )}
      </dl>
      <div className="w-in-work__actions">
        <button type="button" className="w-link w-in-work__action" onClick={() => setMissing(!actions.openCardOnCanvas(open.cardId))}>
          Open on Canvas
        </button>
      </div>
      {missing ? (
        <p className="w-in-work__gone" role="status">
          No Node on the Canvas shows this Card.
        </p>
      ) : null}
    </div>
  )
}
