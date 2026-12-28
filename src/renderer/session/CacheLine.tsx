import { useState } from 'react'
import { tasksWouldEnd } from '../../shared/agent/background-tasks'
import { failureReason } from '../../shared/ipc/channels'
import { invoke, readableReason } from '../ipc'
import { writeAction } from '../projects/read-only'
import { useReadOnly } from '../projects/useProjects'
import { causeAt, coldAt, idleLine, newSessionLabel, useCacheFacts, useCacheState, useClockPast, useSessionProject } from './cache-lines'

// The line over a Session's input field once its prompt cache is gone (Epic worfy-limits-ledger, ticket 11): after a
// pause longer than the cache lives, or after a model switch, the next message re-reads the whole conversation.
//
//   Not cached any more: the next message re-reads ≈210K tokens (≈1.6% of the week)   [New Orchestrator Session · starts with ≈30K]
//
// The numbers and the rules are cache-lines.ts's. The Orchestrator's line offers a new Orchestrator Session
// (`orchestrator.newConversation`), with what a new Session starts with — but not while background tasks of the
// Orchestrator live, such as the agents of a Wave: the line says instead that a new Session would end them (worfy-polish
// ticket 539). Nothing waits for the line: the message goes
// as typed (the spec's Q4, answer a). No line while a turn runs: the cache is being written then.

export function CacheLine({ sessionId, busy }: { sessionId: string | null; busy: boolean }) {
  const { projectId, orchestrator, tasks } = useSessionProject(sessionId)
  const facts = useCacheFacts(projectId, sessionId)
  const state = useCacheState(sessionId, facts)
  // The line comes by itself the moment the cache runs out.
  const now = useClockPast(coldAt(state))
  const readOnly = useReadOnly()
  const [problem, setProblem] = useState<string | null>(null)
  // The request is on its way: it goes once, or a second one would replace the new Session.
  const [starting, setStarting] = useState(false)
  const cause = busy || sessionId === null ? null : causeAt(state, now)
  const text = cause === null ? null : idleLine(state, facts, cause)
  if (cause === null || text === null) return null

  const newSession = () => {
    if (projectId === null) return
    setProblem(null)
    setStarting(true)
    void invoke('orchestrator.newConversation', { projectId }).then((result) => {
      setStarting(false)
      if (!result.ok) setProblem(readableReason(failureReason('orchestrator.newConversation', result.error)))
    })
  }
  const offer = newSessionLabel(facts)
  return (
    <div className="w-cache-line" role="status" data-testid="cache-line" data-cause={cause}>
      <span className="w-cache-line__text w-mono" data-testid="cache-line-text">
        {text}
      </span>
      {orchestrator && tasks > 0 ? (
        <span className="w-cache-line__held" data-testid="cache-line-held" title={tasksWouldEnd(tasks, 'a new Orchestrator Session')}>
          {tasks === 1 ? '1 background task runs' : `${tasks} background tasks run`}: no new Session now
        </span>
      ) : orchestrator && projectId !== null ? (
        <button type="button" className="w-session__button" data-testid="cache-line-new-session" disabled={starting} {...writeAction(readOnly, newSession, offer.title)}>
          {offer.label}
        </button>
      ) : null}
      {problem !== null ? (
        <span className="w-cache-line__problem" role="alert" title={problem}>
          Not started: {problem}
        </span>
      ) : null}
    </div>
  )
}
