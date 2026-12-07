// The page a Card's picture is taken from (worfy-results ticket 07; ADR-0121, the webview way): while the tile of a Card is on
// screen, the window is shown and the picture of the Card's version in worfy's theme is missing, the tile wants one
// (card-snapshots.ts). On its turn it asks main for the page (`results.picture.start`), draws a temporary <webview> of
// it over the drawn tile — laid out at the size of the Card's Node and scaled into the tile — and waits for main to take
// the picture (`results.picture.wait`); then the page goes, and the list main sends next has the picture. A prototype's
// tile does the same (worfy-results ticket 08): its page is 1280×800, on the prototype scheme, scaled into the tile.
//
// The page gets neither the mouse nor the keyboard: its holder is inert and lets no pointer through, the <webview> is
// out of the Tab order, and the page is a web contents of its own, so its focus() never leaves it (ADR-0121, the first
// check). Everything else the page may not do main forbids (src/main/results/card-pictures.ts).
import { createElement, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { PictureTheme } from '../../shared/images'
import { invoke } from '../ipc'
import { forgetSkips, snapshotSlot, turnOver, useSnapshotQueue, versionIs, versionOf, wantPicture } from './card-snapshots'

/** How long a tile whose page main answered `busy` waits before it asks again. */
export const BUSY_RETRY_MS = 1000

/** Whether the element is on screen and the window is shown; true where the engine has no IntersectionObserver. */
function useOnScreen(ref: RefObject<HTMLElement | null>): boolean {
  const [inView, setInView] = useState(() => typeof IntersectionObserver !== 'function')
  const [shown, setShown] = useState(() => document.visibilityState !== 'hidden')
  useEffect(() => {
    const changed = (): void => {
      const visible = document.visibilityState !== 'hidden'
      // A `skip` may have come while the window was not shown: shown again, it is asked again.
      if (visible) forgetSkips()
      setShown(visible)
    }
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

/** What the picture is of: a Card, or a prototype of a Product Session topic (worfy-results ticket 08). */
export type SnapshotSubject = { cardId: string } | { prototype: { topic: string; file: string } }

export interface CardSnapshotProps {
  projectId: string
  subject: SnapshotSubject
  /** The version of the Card or prototype the picture must show (the Result's image). */
  stamp: string
  theme: PictureTheme
}

/**
 * Wants the picture of a Card — or of a prototype, whose page main lays out at 1280×800 — while it is on screen, and on
 * its turn draws the page it is taken from.
 */
export function CardSnapshot({ projectId, subject, stamp, theme }: CardSnapshotProps) {
  // The subject as plain values: the turn's effect runs again only when one of them changes, not on a new object.
  const cardId = 'cardId' in subject ? subject.cardId : null
  const topic = 'prototype' in subject ? subject.prototype.topic : null
  const file = 'prototype' in subject ? subject.prototype.file : null
  const named = cardId ?? `prototype:${topic ?? ''}/${file ?? ''}`
  // The slot holds the Card's files and the theme: a change of its data alone keeps the page of a picture under way.
  const slot = snapshotSlot(projectId, named, stamp, theme)
  const holder = useRef<HTMLSpanElement>(null)
  const onScreen = useOnScreen(holder)
  const round = useSnapshotQueue((state) => (state.turn === slot ? state.round : null))
  const [page, setPage] = useState<SnapshotPage | null>(null)
  const [scale, setScale] = useState(1)

  // Before the want: the queue gives a slot the turn only once it knows the version.
  useEffect(() => {
    versionIs(slot, stamp)
  }, [slot, stamp])

  useEffect(() => {
    if (!onScreen) return
    // The function that takes the want back is the cleanup.
    return wantPicture(slot)
  }, [onScreen, slot])

  useEffect(() => {
    if (round === null) return
    // The version of this turn: the one the slot must show when it starts; later changes are the next turn's.
    const version = versionOf(slot)
    if (version === null) return
    let live = true
    let retry: ReturnType<typeof setTimeout> | undefined
    const asked = cardId !== null ? { cardId } : { prototype: { topic: topic ?? '', file: file ?? '' } }
    const run = async (): Promise<void> => {
      const started = await invoke('results.picture.start', { projectId, ...asked, stamp: version, theme })
      if (!live) return
      if (!started.ok) {
        turnOver(slot, version, { outcome: 'not-taken' })
        return
      }
      const answer = started.value
      if (answer.status === 'busy') {
        retry = setTimeout(() => void run(), BUSY_RETRY_MS)
        return
      }
      if (answer.status === 'skip') {
        turnOver(slot, version, { outcome: 'skip' })
        return
      }
      if (answer.status === 'later') {
        turnOver(slot, version, { outcome: 'later', afterMs: answer.afterMs })
        return
      }
      setPage(answer)
      const waited = await invoke('results.picture.wait', { token: answer.token })
      if (!live) return
      setPage(null)
      turnOver(slot, version, { outcome: waited.ok && waited.value.taken ? 'taken' : 'not-taken' })
    }
    void run()
    return () => {
      live = false
      if (retry !== undefined) clearTimeout(retry)
      // The page goes with the turn: main sees it go and ends the picture.
      setPage(null)
    }
  }, [round, slot, projectId, cardId, topic, file, theme])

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
