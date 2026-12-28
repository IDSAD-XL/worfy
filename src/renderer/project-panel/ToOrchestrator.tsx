import { goToOrchestrator } from './go-to-orchestrator'

// «← Orchestrator» in the header of any Session but the Orchestrator and a Product Session (worfy-project-panel ticket
// 03; a Product Session has no icon for it to stand in place of, worfy-polish ticket 211; ADR-0119
// point 2): one press back to the Orchestrator's conversation, where the Project panel stands. It goes the way the
// palette's "Go to Orchestrator" goes (navigation.ts, openOrchestrator): the Session view on the Orchestrator, which
// main starts again if it is down. A refusal says why in a toast (go-to-orchestrator.ts).
//
// In the default window of 1280 px the header has little room to spare, and the Session's name needs it. So the button is
// the arrow alone, 24 px, standing where a plain Session's icon stood (SessionView.tsx), and the word «Orchestrator»
// shows only in a header 1300 px wide or more (session.css, `w-session-bar`); the name and the tooltip always say it.

export function ToOrchestrator({ projectId }: { projectId: string }) {
  return (
    <button type="button" className="w-session__button w-session__to-orchestrator" aria-label="Go to Orchestrator" title="Go to the Orchestrator's conversation" data-testid="session-to-orchestrator" onClick={() => goToOrchestrator(projectId)}>
      <span aria-hidden="true">←</span>
      <span className="w-session__to-orchestrator-word"> Orchestrator</span>
    </button>
  )
}
