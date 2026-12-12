// Opening the Epic overview (worfy-epic-overview ticket 05, ADR-0123): one Epic — its spec, its Tickets, its materials
// and its work — over the whole main area, as a Code story is (stories/open.ts). Esc and «Back» go back where it was
// opened from (session/navigation.ts, openReturnable).
//
// The entries: a double click on the Epic's frame on the Canvas (canvas/nodes/EpicFrameNode.tsx; a frame opened from
// the Done shelf is such a frame too), a double click on the Epic's row in the sidebar (shell/sidebar/EpicsSection.tsx),
// the Epic's name in the Project panel's In work (project-panel/InWork.tsx) and the Command palette's «Open epic
// overview», one row per Epic, closed ones too (palette/commands.ts), and the Epic's name in the Orchestrator's
// conversation (markdown/epic-links.ts, ticket 13), where `<epic>/<NN>` opens it on the Tickets tab with Ticket NN open.
// The view reads the Epic itself, through `epic.read` (EpicOverview.tsx): nothing is read here.
import { create } from 'zustand'
import { openReturnable, type OpenedFrom } from '../session/navigation'

interface EpicOverviewState {
  /** The Project of the Epic shown; null before the first opening. */
  projectId: string | null
  epic: string | null
  /** The Ticket this opening shows open on the Tickets tab; null — the view starts on its Overview tab. */
  ticket?: number | null
  /** Counts the openings: each one starts the view on its first tab and puts the focus on its heading. */
  opened: number
}

export const useEpicOverview = create<EpicOverviewState>(() => ({ projectId: null, epic: null, ticket: null, opened: 0 }))

/**
 * Shows the overview of Epic `epic` of Project `projectId` over the whole main area; with `ticket`, on its Tickets tab
 * with that Ticket open. Esc goes back to the view it was opened from, or to the Canvas when the palette opened it
 * (`from` 'outside').
 */
export function openEpicOverview(projectId: string, epic: string, from: OpenedFrom = 'view', ticket: number | null = null): void {
  useEpicOverview.setState((state) => ({ projectId, epic, ticket, opened: state.opened + 1 }))
  openReturnable('epic-overview', from)
}
