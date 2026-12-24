import { openSession } from '../../session/navigation'
import { useSessionNodeViewOf } from '../../session/node-sessions'
import { useWaitingRequests } from '../../session/open-requests'
import { StatusChip } from '../../theme/primitives'
import type { SlotProps } from './index'
import './needs-permission.css'

// "Needs permission" on the Node of a Session worfy runs, while Claude Code waits for an answer to
// a permission request (ticket 21; the request itself is a card in the transcript,
// session/PermissionCard.tsx). A click opens the Session, where the card is. While every open
// request is a question (worfy-ui ticket 17), "Waits for answer" (WaitsForAnswer.tsx) stands instead.
// A Subagent in the background waits while the Session itself is `idle` (worfy-polish ticket 408): its open
// request alone shows the badge then.
export const order = 5

export default function NeedsPermission({ subject }: SlotProps) {
  const sessionId = subject.kind === 'session' ? subject.sessionId : ''
  const view = useSessionNodeViewOf(subject.kind === 'session' ? subject.projectId : undefined, sessionId)
  // A window that reloaded after the request went out asks main for it (worfy-product-session ticket 30).
  const open = useWaitingRequests(view?.sessionId ?? null, view?.state ?? null)
  if (subject.kind !== 'session' || view === undefined) return null
  if (open.permissions === 0 && (view.state !== 'needs_permission' || open.questions.length > 0)) return null
  return (
    <button
      type="button"
      className="w-badge-button nodrag"
      data-testid="badge-needs-permission"
      title="Claude Code waits for your answer: open the Session"
      onClick={(event) => {
        event.stopPropagation()
        openSession({ nodeId: view.nodeId, projectId: view.projectId })
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <StatusChip status="blocked" label="Needs permission" />
    </button>
  )
}
