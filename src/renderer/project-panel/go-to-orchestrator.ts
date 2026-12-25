// The ways of the Project panel to the Orchestrator's conversation: «← Orchestrator» of another Session's header
// (ToOrchestrator.tsx), an Ask of the Orchestrator itself in Needs you, and the first Epic in In work. Main starts the
// Orchestrator again if it is down; when it refuses, a toast says why (worfy-polish ticket 448).
import { openOrchestrator } from '../session/navigation'
import { showToast } from '../toast/toasts'

export function goToOrchestrator(projectId: string): void {
  void openOrchestrator(projectId).then((refused) => {
    if (refused !== undefined) showToast({ kind: 'error', key: `open-orchestrator:${projectId}`, text: `Could not open the Orchestrator: ${refused}`, projectId })
  })
}
