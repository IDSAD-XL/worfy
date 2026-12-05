// The Project whose Project panel shows its tab Work in this window now (worfy-project-panel ticket 07): the panel
// (ProjectPanel.tsx) writes it while it stands open on Work in the Session view shown, and clears it otherwise. The toast
// of a Session's question (session/question-toast.ts) reads it: a question of that Project is already in Needs you, so
// no toast says it a second time. The notifications of macOS do not read it.
import { useEffect } from 'react'
import { create } from 'zustand'

export const useWorkShown = create<{ projectId: string | null }>(() => ({ projectId: null }))

/** The Project whose panel shows Work now; null when no panel does. */
export const workShownProject = (): string | null => useWorkShown.getState().projectId

/** Records Project `projectId` (null: none) as the one whose panel shows Work, while the calling component is mounted. */
export function useShowWork(projectId: string | null): void {
  useEffect(() => {
    useWorkShown.setState({ projectId })
    return () => {
      // A panel that mounted after this one owns the store now; leave its Project in place.
      if (useWorkShown.getState().projectId === projectId) useWorkShown.setState({ projectId: null })
    }
  }, [projectId])
}
