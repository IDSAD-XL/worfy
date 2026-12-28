import { useEffect, useState } from 'react'
import { failureReason } from '../../../shared/ipc/channels'
import { invoke, readableReason } from '../../ipc'
import { readOnlyNow } from '../../projects/read-only-now'
import { writeAction } from '../../projects/read-only'
import { useReadOnly } from '../../projects/useProjects'
import { showToast } from '../../toast/toasts'
import { NOTHING_TO_INTERRUPT } from '../interrupt'
import { loadControls, useQuietMinutes, useQuietSince, useRestarts, useSessionLogs } from '../store'
import { useInterruptQuestion, type AskToInterrupt } from '../useInterruptQuestion'
import type { ComposerItemProps } from './index'

// The line of a quiet turn over the input field (worfy-stuck-agents ticket 06): once main reports the running turn
// quiet — no event of its agent, no hook running, no output growing for QUIET_MARK_MS (src/shared/agent/quiet.ts,
// ticket 03) — a line says for how long, in whole minutes, with Interrupt and Restart:
//
//   No sign of life for 14 min: no events, no hook, no output.                  Interrupt  Restart
//
// Interrupt is the Session's own (`agent.interrupt`). Restart (`agent.restart`) interrupts the turn, waits for the
// old process to exit and starts a new one on the same conversation. While background tasks of the Session live both ask
// first (useInterruptQuestion.tsx, worfy-polish ticket 561). When more of them live by then than the question named, Restart
// restarts nothing, and the line shows main's reason instead of its text. Nothing here acts by itself (ADR-0050).
// The question outlives the line, which goes at the next sign of life, that of a background agent among them; why the
// action failed is a toast then.
// The line goes with the quiet: at the next sign of life, the end of the turn, or a permission request the turn waits
// for. Restart is not there where main would refuse it (worfy-polish ticket 582): for a Session without a person, and on an
// older worfy, which takes no yes, while background tasks live. Main is asked as the line comes and at each minute of
// it, since a person may take the Session over meanwhile; until it says so, Restart stands.
// The line stays beside a request of a Subagent in the background (worfy-polish ticket 413): the store ends the quiet at
// any state but `busy`, and main says it again after such a state. On a read-only screen the buttons show and do nothing.
//
// An item of the bar (composer/index.ts) on the hint line, drawn over the field as the countdown of Auto-continue
// is (session.css, `.w-continue`): that one shows while the Orchestrator waits between turns, this one only in a turn.

export const order = 6
export const line = 'hint'

/** The line of a turn quiet since `since`, for `minutes`. Keyed by the quiet: a new one starts without a reason. */
function Line({ sessionId: shown, since, minutes, ask }: { sessionId: string; since: number; minutes: number; ask: AskToInterrupt }) {
  const readOnly = useReadOnly()
  const [acting, setActing] = useState(false)
  const [reason, setReason] = useState<string | null>(null)
  const restarts = useRestarts(shown)
  useEffect(() => void loadControls(shown), [shown, minutes])

  const say = (sessionId: string, text: string) => {
    if (useSessionLogs.getState().logs[sessionId]?.quietSince === since) setReason(text)
    else showToast({ kind: text === NOTHING_TO_INTERRUPT ? 'info' : 'error', key: 'interrupt', text, testId: 'interrupt-toast' })
  }

  const act = (channel: 'agent.interrupt' | 'agent.restart') => {
    const name = channel === 'agent.restart' ? 'Restart' : 'Interrupt'
    // readOnlyNow: the level may have gone read-only since the line was drawn.
    if (acting || readOnlyNow() !== null) return
    ask(name, (sessionId, endTasks) => {
      setActing(true)
      setReason(null)
      void invoke(channel, { sessionId, ...(channel === 'agent.restart' && endTasks > 0 ? { endTasks } : {}) }).then((result) => {
        setActing(false)
        if (!result.ok) say(sessionId, `${name} did not go through: ${readableReason(failureReason(channel, result.error))}`)
        else if ('reason' in result.value) {
          if (result.value.reason !== null) say(sessionId, result.value.reason)
        } else if (!result.value.interrupted) say(sessionId, NOTHING_TO_INTERRUPT)
      })
    })
  }

  return (
    <div className="w-continue" role="status" data-testid="quiet-turn">
      {reason === null ? (
        <span className="w-continue__text w-mono" data-testid="quiet-turn-text">
          {`No sign of life for ${minutes} min: no events, no hook, no output.`}
        </span>
      ) : (
        <span className="w-continue__text w-mono" data-testid="quiet-turn-reason" title={reason}>
          {reason}
        </span>
      )}
      <button type="button" className="w-session__button" data-testid="quiet-turn-interrupt" disabled={acting} {...writeAction(readOnly, () => act('agent.interrupt'), 'Stop the turn')}>
        Interrupt
      </button>
      {restarts ? (
        <button
          type="button"
          className="w-session__button"
          data-testid="quiet-turn-restart"
          disabled={acting}
          {...writeAction(readOnly, () => act('agent.restart'), 'Interrupt the turn and restart the agent with the same conversation')}
        >
          Restart
        </button>
      ) : null}
    </div>
  )
}

/** The line of the chat's Session while its turn is quiet; nothing otherwise. */
export default function QuietTurn({ sessionId, busy }: ComposerItemProps) {
  const minutes = useQuietMinutes(sessionId)
  const since = useQuietSince(sessionId)
  const { ask, question } = useInterruptQuestion(sessionId, busy)
  return (
    <>
      {sessionId === null || minutes === null || since === null ? null : <Line key={since} sessionId={sessionId} since={since} minutes={minutes} ask={ask} />}
      {question}
    </>
  )
}
