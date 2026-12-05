// The Subagent row the Project panel marked (worfy-project-panel ticket 05, Q37): «Open in the Orchestrator» of a
// Ticket of a Wave opens the panel's tab Session on the row of its Subagent (SubagentsRail.tsx). The row keeps the
// mark until another Ticket marks another row; the mark opens the «Done (N)» group that holds it. Held for the run of
// the window, never on disk. A .ts file: the rail collects only its .tsx files as blocks (index.ts).
import { create } from 'zustand'

/** The agentId of the marked Subagent row; null when none is marked. */
export const markedSubagent = create<{ agentId: string | null }>(() => ({ agentId: null }))

export function markSubagent(agentId: string | null): void {
  markedSubagent.setState({ agentId })
}
