// When a dialog with fields asks before it closes (worfy-polish tickets 374, 397 and 400): Esc or Cancel over unsaved
// edits. The dialog draws DiscardQuestion.tsx in place of its buttons while it asks.
import { useEffect, useRef, useState, type Ref } from 'react'

export interface DiscardQuestionState {
  /** Whether the question stands. */
  asking: boolean
  /** Esc and Cancel: closes a dialog without edits, asks over edits; Esc at the question is `keep`. */
  close: () => void
  /** Another way out that drops the edits as well (Add project's "Choose another folder…"): taken at once without edits, asks over them. */
  leave: (way: () => void) => void
  /** "Discard edits": the way out the question was asked on. */
  discard: () => void
  /** "Keep editing": only takes the question back, also when the edits are gone meanwhile (Edit profile read the Profile again). */
  keep: () => void
  /** An edit: it answers the question, and the focus stays where the person types. */
  answerByEdit: () => void
  /** The dialog's Cancel: it gets the focus back when it was asked from there, or when nothing had the focus. */
  cancelButton: Ref<HTMLButtonElement>
}

export function useDiscardQuestion({ edited, onClose }: { edited: boolean; onClose: () => void }): DiscardQuestionState {
  const [asking, setAsking] = useState(false)
  const cancelButton = useRef<HTMLButtonElement>(null)
  /** What had the focus as the question was asked; Cancel itself is taken off the page while it stands. */
  const askedFrom = useRef<Element | null>(null)
  /** The way out the question was asked on; null — `onClose`. */
  const asked = useRef<(() => void) | null>(null)

  // The question takes the focus (DiscardQuestion.tsx); answered, it gives it back to the field or the Cancel it was asked from.
  useEffect(() => {
    if (asking) return
    const from = askedFrom.current
    askedFrom.current = null
    if (from === null) return
    if (from instanceof HTMLElement && from !== document.body && from.isConnected) from.focus()
    else cancelButton.current?.focus()
  }, [asking])

  const keep = (): void => setAsking(false)
  const ask = (way: (() => void) | null): void => {
    if (!edited) return (way ?? onClose)()
    asked.current = way
    askedFrom.current = document.activeElement
    setAsking(true)
  }
  const close = (): void => {
    if (asking) keep()
    else ask(null)
  }
  const leave = (way: () => void): void => ask(way)
  const answerByEdit = (): void => {
    askedFrom.current = null
    setAsking(false)
  }
  // The question is over whatever the way out leaves on screen: the Settings window stays, on another section.
  const discard = (): void => {
    answerByEdit()
    ;(asked.current ?? onClose)()
  }
  return { asking, close, leave, discard, keep, answerByEdit, cancelButton }
}
