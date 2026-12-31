import type { CSSProperties, ReactNode } from 'react'
import { readableReason } from '../../../shared/ipc/channels'
import { Button } from '../Button'
import { useLongWords, useStill, useWait } from './loading'
import './skeleton.css'

// The outlines of what a view waits for (worfy-polish ticket 621), so that an empty place means one thing: there is
// nothing. They take the room of the rows or tiles to come from the first frame, unless `late`, and are seen after LOADING_SHOWN_MS.
// When and which words: loading.ts. A read that failed is LoadFailed, with the reason and Retry.

export interface SkeletonProps {
  /** What is read, for the one message a screen reader hears: "Loading <what>...". */
  what: string
  /** The outlines: SkeletonBlock in the layout of what comes. */
  children: ReactNode
  className?: string
  /** This Machine itself reads it, whatever Machine the window shows. */
  here?: boolean
  /** Outlines beside others that say it already: no message and no words of their own. */
  silent?: boolean
  /** When the wait began, if another component drew it before (loading.ts, useWaitSince). */
  since?: number | undefined
  /** Takes no room before the outlines are seen: for a place that may turn out to have nothing. */
  late?: boolean
  testId?: string
}

export function Skeleton({ what, children, className, here = false, silent = false, since, late = false, testId = 'skeleton' }: SkeletonProps) {
  const phase = useWait(since)
  const words = useLongWords(here)
  const held = phase === 'held'
  return (
    <div className={className === undefined ? 'w-skeleton' : `w-skeleton ${className}`} style={held && late ? { position: 'absolute' } : undefined} data-still={useStill()} data-testid={testId}>
      {/* Busy is the place of the outlines alone: a message inside a busy place is not announced. */}
      <div aria-busy="true">
        <div className="w-skeleton__shapes" aria-hidden="true" style={held ? { visibility: 'hidden' } : undefined}>
          {held && late ? null : children}
        </div>
      </div>
      {silent ? null : (
        <p className="w-skeleton__said" role="status">
          {held ? '' : `Loading ${what}\u2026`}
        </p>
      )}
      {/* Over the outlines, so nothing moves when the words come. */}
      {phase === 'long' && !silent ? (
        <p className="w-skeleton__long" data-testid="loading-long">
          <span>{words}</span>
        </p>
      ) : null}
    </div>
  )
}

/** One outline. Its size comes from `style` or the place's own class. */
export function SkeletonBlock({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={className === undefined ? 'w-skeleton__block' : `w-skeleton__block ${className}`} style={style} />
}

/** The outline of a line of text, `width` percent of its place: the line keeps the height of the text there. */
export function SkeletonLine({ width }: { width: number }) {
  return (
    <span className="w-skeleton__line">
      <SkeletonBlock className="w-skeleton__block--line" style={{ width: `${width}%` }} />
      {'\u00a0'}
    </span>
  )
}

/** The rows of a list are not of one length. */
const LENGTHS = [1, 0.78, 0.9, 0.66]

export interface SkeletonRowsProps extends Omit<SkeletonProps, 'children'> {
  count: number
  /** The lines of a row, each in percent of the row's width. */
  lines?: readonly number[]
  /** The class of a row of the list to come, for its frame and its height. */
  row?: string
  /** The class of that list, for the room between its rows. */
  list?: string
}

/** The outlines of a list of rows (worfy-polish ticket 622), in the classes of the place: as large as the rows to come. */
export function SkeletonRows({ count, lines = [70], row = 'w-skeleton__row', list, ...props }: SkeletonRowsProps) {
  return (
    <Skeleton {...props}>
      <div className={list}>
        {Array.from({ length: count }, (_, at) => (
          <div key={at} className={row}>
            {lines.map((width, line) => (
              <SkeletonLine key={line} width={Math.round(width * LENGTHS[(at + line) % LENGTHS.length]!)} />
            ))}
          </div>
        ))}
      </div>
    </Skeleton>
  )
}

const MESSAGES: readonly CSSProperties[] = [
  { width: '44%', height: 18 },
  { width: '86%', height: 54 },
  { width: '31%', height: 18 },
  { width: '72%', height: 72 },
]

/** The outlines of the last messages of a chat. */
export function SkeletonMessages(props: Omit<SkeletonProps, 'children'>) {
  return (
    <Skeleton {...props}>
      {MESSAGES.map((style) => (
        <SkeletonBlock key={style.width} className="w-skeleton__message" style={style} />
      ))}
    </Skeleton>
  )
}

/**
 * The outline over the place of one picture on its way. It has no message for a screen reader: the tile of the picture is
 * named already.
 */
export function SkeletonPicture() {
  const phase = useWait()
  const words = useLongWords()
  const still = useStill()
  if (phase === 'held') return null
  return (
    <span className="w-skeleton-picture" data-still={still} aria-hidden="true" data-testid="picture-loading">
      <SkeletonBlock className="w-skeleton__block--fill" />
      {phase === 'long' ? <span className="w-skeleton-picture__long">{words}</span> : null}
    </span>
  )
}

/** A read that failed: what was not read, why, without the name of a channel, and Retry, which reads it again. */
export function LoadFailed({ text, reason, onRetry }: { text: string; reason: string; onRetry: () => void }) {
  return (
    <div className="w-load-failed" role="alert" data-testid="load-failed">
      <p className="w-load-failed__text">
        {text}: {readableReason(reason)}
      </p>
      <Button onClick={onRetry}>Retry</Button>
    </div>
  )
}
