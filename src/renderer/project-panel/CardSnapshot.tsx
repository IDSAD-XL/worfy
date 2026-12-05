// The page a Card's picture is taken from (worfy-results ticket 07; ADR-0121, the webview way): while the tile of a Card is on
// screen, the window is shown and the picture of the Card's version in worfy's theme is missing, the tile wants one
// (card-snapshots.ts). On its turn it asks main for the page (`results.picture.start`), draws a temporary <webview> of
// it over the drawn tile — laid out at the size of the Card's Node and scaled into the tile — and waits for main to take
// the picture (`results.picture.wait`); then the page goes, and the list main sends next has the picture.
//
// The page gets neither the mouse nor the keyboard: its holder is inert and lets no pointer through, the <webview> is
// out of the Tab order, and the page is a web contents of its own, so its focus() never leaves it (ADR-0121, the first
// check). Everything else the page may not do main forbids (src/main/results/card-pictures.ts).
import { createElement, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { PictureTheme } from '../../shared/images'
import { invoke } from '../ipc'
import { snapshotKey, turnOver, useSnapshotQueue, wantPicture } from './card-snapshots'

/** How long a tile whose page main answered `busy` waits before it asks again. */
export const BUSY_RETRY_MS = 1000

/** Whether the element is on screen and the window is shown; true where the engine has no IntersectionObserver. */
function useOnScreen(ref: RefObject<HTMLElement | null>): boolean {
  const [inView, setInView] = useState(() => typeof IntersectionObserver !== 'function')
  const [shown, setShown] = useState(() => document.visibilityState !== 'hidden')
  useEffect(() => {
    const changed = (): void => setShown(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', changed)
    return () => document.removeEventListener('visibilitychange', changed)
  }, [])
  useEffect(() => {
    const element = ref.current
    if (element === null || typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver((entries) => setInView(entries.some((entry) => entry.isIntersecting)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return inView && shown
}

interface SnapshotPage {
  token: string
  partition: string
  src: string
  width: number
  height: number
}

export interface CardSnapshotProps {
  projectId: string
  cardId: string
  /** The version of the Card the picture must show (the Result's image). */
  stamp: string
  theme: PictureTheme
}

/** Wants the picture of a Card while it is on screen, and on its turn draws the page it is taken from. */
export function CardSnapshot({ projectId, cardId, stamp, theme }: CardSnapshotProps) {
  const key = snapshotKey(projectId, cardId, stamp, theme)
  const holder = useRef<HTMLSpanElement>(null)
  const onScreen = useOnScreen(holder)
  const turn = useSnapshotQueue((state) => state.turn === key)
  const [page, setPage] = useState<SnapshotPage | null>(null)
  const [scale, setScale] = useState(1)

  useEffect(() => {
    if (!onScreen) return
    // The function that takes the want back is the cleanup.
    return wantPicture(key)
  }, [onScreen, key])

  useEffect(() => {
    if (!turn) return
    let live = true
    let retry: ReturnType<typeof setTimeout> | undefined
    const run = async (): Promise<void> => {
      const started = await invoke('results.picture.start', { projectId, cardId, stamp, theme })
      if (!live) return
      if (!started.ok) {
        turnOver(key, 'not-taken')
        return
      }
      const answer = started.value
      if (answer.status === 'busy') {
        retry = setTimeout(() => void run(), BUSY_RETRY_MS)
        return
      }
      if (answer.status === 'skip') {
        turnOver(key, 'skip')
        return
      }
      setPage(answer)
      const waited = await invoke('results.picture.wait', { token: answer.token })
      if (!live) return
      setPage(null)
      turnOver(key, waited.ok && waited.value.taken ? 'taken' : 'not-taken')
    }
    void run()
    return () => {
      live = false
      if (retry !== undefined) clearTimeout(retry)
      // The page goes with the turn: main sees it go and ends the picture.
      setPage(null)
    }
  }, [turn, key, projectId, cardId, stamp, theme])

  useLayoutEffect(() => {
    const box = holder.current
    if (page === null || box === null) return
    const { width, height } = box.getBoundingClientRect()
    if (width > 0 && height > 0) setScale(Math.min(width / page.width, height / page.height))
  }, [page])

  return (
    <span ref={holder} className="w-results__snapshot" data-testid="card-snapshot" inert aria-hidden="true">
      {page === null
        ? null
        : createElement('webview', {
            key: page.token,
            partition: page.partition,
            src: page.src,
            tabIndex: -1,
            'data-testid': 'card-snapshot-page',
            style: { display: 'inline-flex', width: `${page.width}px`, height: `${page.height}px`, border: 0, pointerEvents: 'none', transformOrigin: '0 0', transform: `scale(${scale})` },
          })}
    </span>
  )
}
