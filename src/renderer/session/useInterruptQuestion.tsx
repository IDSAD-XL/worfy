// The question before an Interrupt that would end hours of work (worfy-polish ticket 561, the owner's word of 2026-12-28):
// Claude Code ends the Session's background agents and commands with the turn it interrupts (ADR-0050). Every button that
// interrupts goes through `ask`: the Session view's header and input field, a Session Node, and both buttons of a quiet
// turn. Force stop of Autopilot has a window of its own.
//
// - Nothing works in the background: the action goes at once, as it always did.
// - Something does: a window says how much and names it. "Keep working" has the focus, and Esc is "Keep working".
// - The list is current while the window is open: the store's (store.ts), or the Subagent tree of a Codex Session, which
//   names no background tasks. What Codex does with its Subagents at an Interrupt is not known: "may stop".
// - The window closes when the turn ends by itself: there is nothing left to interrupt.
//
// Main is asked at each press (`agent.controls`), so a window that has just loaded knows the tasks too. An older worfy on a
// Linked machine does not list them there: what its events told counts, and without any the action goes at once.
import { useRef, useState, type ReactNode } from 'react'
import { vendorSubagentsAtWork } from '../claude-home/subagents'
import { workOf } from './background-work'
import { InterruptQuestion, type InterruptAction } from './InterruptQuestion'
import { loadControls, tasksOf } from './store'

/** Does the action on the Session `sessionId`; `endTasks`: how many background tasks the person agreed to end. */
type Act = (sessionId: string, endTasks: number) => void

/** Does `act`, at once or after the person's yes. */
export type AskToInterrupt = (action: InterruptAction, act: Act) => void

interface Asked {
  sessionId: string
  action: InterruptAction
  act: Act
}

/**
 * The question of the Session `sessionId`; `turn`: its turn runs or waits for an answer. `ask` does an action at once or
 * opens the window; `question` is that window, for the caller to draw where it stays mounted while the turn runs.
 */
export function useInterruptQuestion(sessionId: string | null, turn: boolean): { ask: AskToInterrupt; question: ReactNode } {
  const [asked, setAsked] = useState<Asked | null>(null)
  const asking = useRef(false)
  if (asked !== null && (!turn || asked.sessionId !== sessionId)) setAsked(null)

  const ask: AskToInterrupt = (action, act) => {
    if (sessionId === null || asking.current) return
    asking.current = true
    // An ask that failed leaves what the events told; the action itself says what is wrong with the Session.
    void loadControls(sessionId).then(() => {
      asking.current = false
      if (workOf(tasksOf(sessionId), vendorSubagentsAtWork(sessionId)).items.length === 0) act(sessionId, 0)
      else setAsked({ sessionId, action, act })
    })
  }

  const question =
    asked === null ? null : (
      <InterruptQuestion
        sessionId={asked.sessionId}
        action={asked.action}
        onKeep={() => setAsked(null)}
        onConfirm={(endTasks) => {
          setAsked(null)
          asked.act(asked.sessionId, endTasks)
        }}
      />
    )
  return { ask, question }
}
