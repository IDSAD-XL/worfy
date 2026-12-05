// The tab of the Project panel each Project shows (worfy-project-panel ticket 03), held for the run of the window. The
// panel goes away while a Subagent's window takes the Session view, and comes back when the person returns: it comes
// back on the tab it was left on, not on Work. Nothing is written to disk: a new window starts on Work.
import { create } from 'zustand'

/** `pinned` — the tab Pinned Card (worfy-results ticket 09), shown only while the Project pins a Card. */
export type ProjectPanelTab = 'work' | 'context' | 'session' | 'pinned'

/** The tab chosen in each Project's panel, by Project id; a Project not in it shows Work. */
export const shownTabs = create<{ byProject: Readonly<Record<string, ProjectPanelTab>> }>(() => ({ byProject: {} }))

export function chooseTab(projectId: string, tab: ProjectPanelTab): void {
  shownTabs.setState((state) => ({ byProject: { ...state.byProject, [projectId]: tab } }))
}
