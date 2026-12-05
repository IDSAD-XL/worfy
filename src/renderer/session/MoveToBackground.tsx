import { useContext } from 'react'
import { writeAction } from '../projects/read-only'
import { MoveToBackgroundContext } from './move-to-background'

// The buttons of «Move to background» (move-to-background.ts, worfy-polish ticket 205). Each draws nothing while nothing
// can be moved. On a read-only screen (worfy-link ticket 25) they are inactive and say why, as Interrupt is.

const ROW_HINT = 'Move to background: it goes on, and the turn does not wait for it'
const WAITING_HINT = 'Move the running command to background: the turn does not wait for it, and the message goes when the turn ends'

const ICON = (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M13.5 9V3.5a1 1 0 0 0-1-1h-9a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1H6" />
    <path d="M11 8v5.5M8.5 11l2.5 2.5 2.5-2.5" />
  </svg>
)

const noop = (): void => undefined

/** On the row of the call `id`. Its click is handled by the list, as that of every icon there (Transcript.tsx, onAction). */
export function MoveRowToBackground({ id }: { id: string }) {
  const background = useContext(MoveToBackgroundContext)
  if (background === null || !background.ids.has(id)) return null
  return (
    <button type="button" className="w-tr__move" data-message-action="background" data-tool-use-id={id} data-testid="tool-to-background" aria-label="Move to background" {...writeAction(background.refusal, noop, ROW_HINT)} onClick={undefined}>
      {ICON}
    </button>
  )
}

/** Beside a message that waits for the turn: every foreground call moves. `className`: the button of the place it stands in. */
export function MoveAllToBackground({ className, text = false }: { className: string; text?: boolean }) {
  const background = useContext(MoveToBackgroundContext)
  if (background === null) return null
  return (
    <button type="button" className={className} data-testid="waiting-to-background" {...(text ? {} : { 'aria-label': 'Move to background' })} {...writeAction(background.refusal, () => background.move(null), WAITING_HINT)}>
      {text ? 'Move to background' : ICON}
    </button>
  )
}
