import { openSession } from '../session/navigation'
import { useOpenRequests, useWaitingRequests } from '../session/open-requests'
import { StatusChip } from '../theme/primitives'
import './waiting-badge.css'

// The two signs that a Session waits for the person, "Needs permission" and "Waits for answer": on a Session Node
// through the badge slots (badges/NeedsPermission.tsx, badges/WaitsForAnswer.tsx), on the Orchestrator Node under its
// header (nodes/OrchestratorNode.tsx). Both show by the open requests and not by the Session's state alone: a Subagent
// in the background waits while the Session itself is `idle` (worfy-polish ticket 408). A click opens the Session.

/** What the badges need of main's view of a Session: a SessionNodeView or an OrchestratorView. */
export interface WaitingView {
  nodeId: string
  projectId: string
  sessionId: string | null
  state: string
}

function Badge({ view, testId, title, label }: { view: WaitingView; testId: string; title: string; label: string }) {
  return (
    <button
      type="button"
      className="w-badge-button nodrag"
      data-testid={testId}
      title={title}
      onClick={(event) => {
        event.stopPropagation()
        openSession({ nodeId: view.nodeId, projectId: view.projectId })
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <StatusChip status="blocked" label={label} />
    </button>
  )
}

/** "Needs permission"; nothing while every open request of the Session is a question. */
export function PermissionBadge({ view }: { view: WaitingView | undefined }) {
  // A window that reloaded after the request went out asks main for it (worfy-product-session ticket 30).
  const open = useWaitingRequests(view?.sessionId ?? null, view?.state ?? null)
  if (view === undefined) return null
  if (open.permissions === 0 && (view.state !== 'needs_permission' || open.questions.length > 0)) return null
  return <Badge view={view} testId="badge-needs-permission" title="Claude Code waits for your answer: open the Session" label="Needs permission" />
}

/** "Waits for answer", while the Session has an open question. */
export function AnswerBadge({ view }: { view: WaitingView | undefined }) {
  const { questions } = useOpenRequests(view?.sessionId ?? null)
  if (view === undefined || questions.length === 0) return null
  return <Badge view={view} testId="badge-waits-for-answer" title={`Claude Code asks: ${questions[0]?.questions[0]?.question ?? ''} Open the Session to answer`} label="Waits for answer" />
}
