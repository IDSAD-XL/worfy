import { openOrchestrator } from '../session/navigation'
import { showToast } from '../toast/toasts'

// «← Orchestrator» in the header of any Session but the Orchestrator (worfy-project-panel ticket 03, ADR-0119
// point 2): one press back to the Orchestrator's conversation, where the Project panel stands. It goes the way the
// palette's "Go to Orchestrator" goes (navigation.ts, openOrchestrator): the Session view on the Orchestrator, which
// main starts again if it is down. A refusal says why in a toast.

export function ToOrchestrator({ projectId }: { projectId: string }) {
  const open = () => {
    void openOrchestrator(projectId).then((refused) => {
      if (refused !== undefined) showToast({ kind: 'error', text: `Could not open the Orchestrator: ${refused}`, projectId })
    })
  }
  return (
    <button type="button" className="w-session__button w-session__to-orchestrator" aria-label="Go to Orchestrator" title="Go to the Orchestrator's conversation" data-testid="session-to-orchestrator" onClick={open}>
      <span aria-hidden="true">←</span> Orchestrator
    </button>
  )
}
