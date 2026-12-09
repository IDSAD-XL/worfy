// Opening the Epic overview (worfy-epic-overview ticket 05, ADR-0123): one Epic — its spec, its Tickets, its materials
// and its work — over the whole main area, as a Code story is (stories/open.ts). Esc and «Back» go back where it was
// opened from (session/navigation.ts, openReturnable).
//
// The entries: a double click on the Epic's frame on the Canvas (canvas/nodes/EpicFrameNode.tsx; a frame opened from
// the Done shelf is such a frame too), a double click on the Epic's row in the sidebar (shell/sidebar/EpicsSection.tsx),
// the Epic's name in the Project panel's In work (project-panel/InWork.tsx) and the Command palette's «Open epic
// overview», one row per Epic, closed ones too (palette/commands.ts). The view reads the Epic itself, through
// `epic.read` (EpicOverview.tsx): nothing is read here.
import { create } from 'zustand'
import { openReturnable, type OpenedFrom } from '../session/navigation'

interface EpicOverviewState {
  /** The Project of the Epic shown; null before the first opening. */
  projectId: string | null
  epic: string | null
  /** Counts the openings: each one starts the view on its Overview tab and puts the focus on its heading. */
  opened: number
}

export const useEpicOverview = create<EpicOverviewState>(() => ({ projectId: null, epic: null, opened: 0 }))

/**
 * Shows the overview of Epic `epic` of Project `projectId` over the whole main area. Esc goes back to the view it was
 * opened from, or to the Canvas when the palette opened it (`from` 'outside').
 */
export function openEpicOverview(projectId: string, epic: string, from: OpenedFrom = 'view'): void {
  useEpicOverview.setState((state) => ({ projectId, epic, opened: state.opened + 1 }))
  openReturnable('epic-overview', from)
}
