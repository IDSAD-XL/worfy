// When a dialog with fields asks before it closes (worfy-polish tickets 374 and 397): Esc or Cancel over unsaved edits.
// Edit profile and the editor of a Schedule draw DiscardQuestion.tsx in place of their buttons while it asks.
import { useEffect, useRef, useState, type Ref } from 'react'

export interface DiscardQuestionState {
  /** Whether the question stands. */
  asking: boolean
  /** Esc, Cancel and "Keep editing": closes a dialog without edits, asks over edits, takes a question that stands back. */
  close: () => void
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

  // The question takes the focus (DiscardQuestion.tsx); answered, it gives it back to the field or the Cancel it was asked from.
  useEffect(() => {
    if (asking) return
    const from = askedFrom.current
    askedFrom.current = null
    if (from === null) return
    if (from instanceof HTMLElement && from !== document.body && from.isConnected) from.focus()
    else cancelButton.current?.focus()
  }, [asking])

  const close = (): void => {
    if (!edited) return onClose()
    if (!asking) askedFrom.current = document.activeElement
    setAsking(!asking)
  }
  const answerByEdit = (): void => {
    askedFrom.current = null
    setAsking(false)
  }
  return { asking, close, answerByEdit, cancelButton }
}
