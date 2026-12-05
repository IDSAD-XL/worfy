import { openOrchestrator } from '../session/navigation'
import { showToast } from '../toast/toasts'

// «← Orchestrator» in the header of any Session but the Orchestrator and a Product Session (worfy-project-panel ticket
// 03; a Product Session has no icon for it to stand in place of, worfy-polish ticket 211; ADR-0119
// point 2): one press back to the Orchestrator's conversation, where the Project panel stands. It goes the way the
// palette's "Go to Orchestrator" goes (navigation.ts, openOrchestrator): the Session view on the Orchestrator, which
// main starts again if it is down. A refusal says why in a toast.
//
// The header has no room to spare: at the default window of 1280 px the model's name keeps 18 px. So the button is
// the arrow alone, 24 px, standing where a plain Session's icon stood (SessionView.tsx), and the word «Orchestrator»
// shows only in a header 1400 px wide or more (session.css, `w-session-bar`); the name and the tooltip always say it.

export function ToOrchestrator({ projectId }: { projectId: string }) {
  const open = () => {
    void openOrchestrator(projectId).then((refused) => {
      if (refused !== undefined) showToast({ kind: 'error', text: `Could not open the Orchestrator: ${refused}`, projectId })
    })
  }
  return (
    <button type="button" className="w-session__button w-session__to-orchestrator" aria-label="Go to Orchestrator" title="Go to the Orchestrator's conversation" data-testid="session-to-orchestrator" onClick={open}>
      <span aria-hidden="true">←</span>
      <span className="w-session__to-orchestrator-word"> Orchestrator</span>
    </button>
  )
}
