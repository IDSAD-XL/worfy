import { useContext, useEffect, useRef, useState } from 'react'
import { oneLine, PROPOSE_CONTEXT_MAX } from '../../shared/habits'
import { invoke, windowMachine } from '../ipc'
import { projectsNow } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { showToast } from '../toast/toasts'
import { dropHabitDraft, habitDraftToast, openHabitDraft, useHabitChipOf } from './habits-asks'
import { setView } from './navigation'
import { ProductSessionContext } from './product-session'
import { unmask, type MaskedValues } from './transcript-view'
import './dont-ask-again.css'

// «Don't ask this again» (worfy-habits ticket 07; the epic's spec, «What we do», 5): on a question of the agent — its
// question card (QuestionCard.tsx), or its last message when the turn ended with a question and the Session waits for
// the owner (Transcript.tsx, askingKey) — the owner turns the stop into a Habit. A press asks main for a draft
// (`habits.propose`, src/main/habits/propose.ts: one phrase of at most 120 characters naming the situation and the
// action, or the question itself), then shows the Session view and opens the chip's popover (HabitsChip.tsx) with the
// draft in its new Habit's field: a Habit of this Project, from a question. Nothing is saved until the owner presses
// Enter there.
//
// It is shown only where that popover is: with a chip of the same Project on the page. So never in a window of a
// Linked machine (the Habit channels are local) nor for a Session without a Project; and never in a Product Session's
// chat, whose field has no chip, even while the Session view shows a chip of its Project. The owner may leave that
// Session while the draft is made: with no chip of the Project left on the page the draft waits for the next one, and a
// toast that stays says so (worfy-polish 292).

/**
 * The end of the agent's message before its question, as habits.propose takes it: at most PROPOSE_CONTEXT_MAX
 * characters (ticket 11). The end, as main keeps the end of it too: the part next to the question says what it is about.
 */
const contextEnd = (context: string): string => (context.length > PROPOSE_CONTEXT_MAX ? context.slice(-PROPOSE_CONTEXT_MAX) : context)

/** The most of a draft its toast shows, in characters: a draft may be the whole question. */
const TOAST_DRAFT_MAX = 160

/** Says that draft `seq` has no chip to open in, and where it will. */
function tellWaiting(projectId: string, text: string, seq: number): void {
  const name = projectsNow()?.projects.find((project) => project.id === projectId)?.name
  const shown = text.length > TOAST_DRAFT_MAX ? `${text.slice(0, TOAST_DRAFT_MAX)}…` : text
  showToast({
    kind: 'action',
    key: habitDraftToast(seq),
    testId: 'habit-draft-waits',
    text: `The draft of your Habit is ready but not saved: “${shown}” It opens when you show a running Session of ${name === undefined ? 'its Project' : `the Project “${name}”`}.`,
    actions: [{ label: 'Discard draft', run: () => dropHabitDraft(seq) }],
  })
}

export interface DontAskAgainProps {
  projectId: string | null | undefined
  /** The agent's question. */
  question: string
  /** The owner's answer, when there is one. */
  answer?: string | null | undefined
  /** What the agent's message said before the question, when it came as a message. */
  context?: string | null | undefined
  /** The real values behind the placeholders in the owner's own words: put back into the draft, never sent to the model that writes it. */
  typed?: MaskedValues | undefined
}

const NONE: MaskedValues = new Map()

export function DontAskAgain({ projectId, question, answer = null, context = null, typed = NONE }: DontAskAgainProps) {
  const product = useContext(ProductSessionContext)
  const chip = useHabitChipOf(projectId)
  const [drafting, setDrafting] = useState(false)
  // As main last answered them: the values may come while the draft is written.
  const words = useRef(typed)
  useEffect(() => {
    words.current = typed
  }, [typed])
  if (product || !chip || projectId == null || windowMachine() !== null || question.trim() === '') return null
  const draft = async (): Promise<void> => {
    if (drafting) return
    setDrafting(true)
    try {
      const result = await invoke('habits.propose', { question, answer: answer !== null && answer.trim() !== '' ? answer : null, ...(context !== null && context.trim() !== '' ? { context: contextEnd(context) } : {}) })
      const text = unmask(result.ok ? result.value.text : oneLine(question), words.current)
      const { opens, seq } = openHabitDraft(projectId, text)
      if (opens) setView('session')
      else tellWaiting(projectId, text, seq)
    } finally {
      setDrafting(false)
    }
  }
  return (
    <Button
      variant="link"
      className="w-dont-ask"
      data-testid="dont-ask-again"
      title="Draft a Habit so the agent goes on without this question next time; you edit and save it"
      disabled={drafting}
      onClick={() => void draft()}
    >
      {drafting ? 'Drafting…' : "Don't ask this again"}
    </Button>
  )
}
