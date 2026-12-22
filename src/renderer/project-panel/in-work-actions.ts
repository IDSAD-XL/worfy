// Where a row of In work of the Project panel and its details lead (worfy-project-panel ticket 05, InWork.tsx): the
// Ticket's card on the Canvas, the Subagent of a Ticket of a Wave in the panel's tab Session (Q37), the Session of
// work done in a Session of its own, the Pipeline, and the Orchestrator for the first Epic. Nothing here writes to
// the workflow (ADR-0002): only views open.
import { epicNodeId, ticketNodeId } from '../../shared/layout/derived'
import { currentLayout } from '../canvas/useLayout'
import { focusCanvasNode } from '../find/canvas-requests'
import { openPipelineOf } from '../pipeline/open'
import { projectsNow } from '../projects/useProjects'
import { nodeSession, openOrchestrator, openSession, setView } from '../session/navigation'
import { markSubagent } from '../session/rail/marked-subagent'
import { sessionNodeOf } from './in-work-sources'
import { chooseTab } from './tab'

/** What a row and its details lead to; the section's own by default (inWorkActions), a test's in a test. */
export interface InWorkActions {
  openTicket: (ticket: { epic: string; num: number }) => void
  /** The tab Session of the panel, with the row of Subagent `agentId` marked; none when no Subagent is known. */
  openInOrchestrator: (agentId: string | null) => void
  openSession: (sessionId: string) => void
  openPipeline: () => void
  planFirstEpic: () => void
}

/** The section's own actions in Project `projectId`. */
export function inWorkActions(projectId: string): InWorkActions {
  return {
    // As the Pipeline board's card does: the Ticket's card on the Canvas, its Epic's frame when the card is folded.
    openTicket: (ticket) => {
      setView('canvas')
      focusCanvasNode(projectId, ticketNodeId(ticket.epic, ticket.num), epicNodeId(ticket.epic))
    },
    openInOrchestrator: (agentId) => {
      markSubagent(agentId)
      chooseTab(projectId, 'session')
    },
    openSession: (sessionId) => {
      const nodes = currentLayout(projectId)?.nodes
      const nodeId = sessionNodeOf(projectId, nodes, sessionId)
      const node = nodes?.find((each) => each.id === nodeId)
      // As a double click on its Node: a Session worfy runs opens live (it is live: it is in the registry), one
      // started outside worfy read-only from its transcript; without a Node yet, read-only too.
      openSession((node === undefined ? null : nodeSession(node, projectId, true)) ?? { nodeId, projectId, external: { sessionId } })
    },
    openPipeline: () => {
      void openPipelineOf(projectId, projectsNow()?.activeId ?? undefined).then((refused) => {
        if (refused !== undefined) console.error('The Pipeline could not be opened:', refused)
      })
    },
    // The Orchestrator is the conversation beside the panel: it is opened (started again if it stopped) and sent
    // nothing, as the Canvas's label does (canvas/overlays/FirstEpic.tsx); the person names the first goal.
    planFirstEpic: () => {
      void openOrchestrator(projectId).then((refused) => {
        if (refused !== undefined) console.error('orchestrator.open failed:', refused)
      })
    },
  }
}
