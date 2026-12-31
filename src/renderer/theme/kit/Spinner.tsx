import type { ReactNode } from 'react'
import { LOADING_SHOWN_MS, useStill } from './loading'
import './spinner.css'

/**
 * The ring that turns beside the words of a short action under way (worfy-polish ticket 621). The words say what goes on:
 * a screen reader does not hear the ring, and with reduced motion it stands still. Where something is read that will fill
 * the place, its outlines show instead (Skeleton.tsx). `inText`: the ring is a letter of its line and takes the size and
 * the colour from there, as beside a state of the chat.
 */
export function Spinner({ size = 10, inText = false, className }: { size?: number; inText?: boolean; className?: string }) {
  const classes = ['w-spinner', inText ? 'w-spinner--in-text' : null, className].filter(Boolean).join(' ')
  return <span className={classes} style={inText ? undefined : { width: size, height: size }} data-still={useStill()} aria-hidden="true" />
}

/**
 * The words of a short read inside a view with the ring before them (worfy-polish ticket 622): a line of Settings, a
 * popover, a button. They are in the page from the start, where the place's own live region has them, and are seen after
 * LOADING_SHOWN_MS, so a quick answer does not blink.
 */
export function SpinnerWords({ children }: { children: ReactNode }) {
  return (
    <span className="w-spinner-words" style={{ animationDelay: `${LOADING_SHOWN_MS}ms` }}>
      <Spinner />
      <span>{children}</span>
    </span>
  )
}
