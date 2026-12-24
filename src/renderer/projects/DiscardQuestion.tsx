// "Close without saving your edits?": what a dialog with fields asks in its footer when Esc or Cancel comes over
// unsaved edits (worfy-polish tickets 374 and 397); useDiscardQuestion.ts says when. Only "Discard edits" closes the
// dialog: "Keep editing", Esc at the question and a further edit go back to the fields. Over the draft of a Profile
// nobody edited, which a Session wrote (Add project, worfy-polish ticket 402), the words name the draft.
import { useEffect, useId, useRef, type ComponentType, type CSSProperties, type ReactNode, type Ref } from 'react'
import '../canvas/actions/actions.css'

interface AnswerProps {
  ref?: Ref<HTMLButtonElement>
  onClick: () => void
  children: ReactNode
}

/** The small button, of a footer whose other buttons are `.w-action`. */
function SmallAnswer(props: AnswerProps) {
  return <button {...props} type="button" className="w-action" />
}

const styles = {
  question: { flex: 1, display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0 },
  text: { flex: 1, minWidth: 0, fontSize: 'var(--text-12)', color: 'var(--text-secondary)', overflowWrap: 'anywhere' },
} satisfies Record<string, CSSProperties>

const WORDS = {
  edits: { question: 'Close without saving your edits?', keep: 'Keep editing', discard: 'Discard edits' },
  draft: { question: 'Close without connecting? The draft Claude wrote will be lost.', keep: 'Keep draft', discard: 'Discard draft' },
}

export interface DiscardQuestionProps {
  /** What would be lost. */
  about?: keyof typeof WORDS
  onKeep: () => void
  onDiscard: () => void
  /** The button of the dialog's own footer: the answers look like the buttons they stand in place of. */
  Answer?: ComponentType<AnswerProps>
}

export function DiscardQuestion({ about = 'edits', onKeep, onDiscard, Answer = SmallAnswer }: DiscardQuestionProps) {
  const id = useId()
  const words = WORDS[about]
  const keepButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    keepButton.current?.focus()
  }, [])
  return (
    <div role="alertdialog" aria-labelledby={id} style={styles.question}>
      <span id={id} style={styles.text}>
        {words.question}
      </span>
      <Answer ref={keepButton} onClick={onKeep}>
        {words.keep}
      </Answer>
      <Answer onClick={onDiscard}>{words.discard}</Answer>
    </div>
  )
}
