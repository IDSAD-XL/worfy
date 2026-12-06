// Whether Library is open, over which Project and with which filter (worfy-results ticket 06; ADR-0120, point 2).
// «View all» and the line of Code stories of Results (project-panel/Results.tsx) and the Command palette open it
// through openLibrary() without importing the layer; the shell mounts the layer once (Library.tsx, LibraryHost).
// View ▸ Library of the app menu (⇧⌘L, Ctrl+Shift+L; worfy-polish ticket 224) opens it through useLibraryMenu.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { create } from 'zustand'
import type { LibraryFilter } from '../../shared/results/library'
import { hasPreloadBridge, invoke } from '../ipc'
import { followMenuCommand } from '../menu-command'

export interface LibraryState {
  open: { projectId: string; filter: LibraryFilter } | null
}

export const useLibrary = create<LibraryState>(() => ({ open: null }))

/** Opens Library over the window on the Results of Project `projectId`, with `filter` pressed. */
export function openLibrary(projectId: string, filter: LibraryFilter = 'all'): void {
  useLibrary.setState({ open: { projectId, filter } })
}

export function closeLibrary(): void {
  useLibrary.setState({ open: null })
}

/**
 * View ▸ Library of the app menu in the shell of a window that shows Project `projectId` (none — undefined): tells main
 * whether there is a Project, so the item is enabled only then, and opens Library of the Project shown at the moment the
 * menu sends `library`. The key is the menu's accelerator, so it reaches the window from the Canvas, a Session view and
 * a Terminal Node alike; Library only reads, so a read-only screen opens it too.
 */
export function useLibraryMenu(projectId: string | undefined): void {
  const shown = useRef(projectId)
  useLayoutEffect(() => {
    shown.current = projectId
  })
  useEffect(() => {
    return followMenuCommand('library', () => {
      if (shown.current !== undefined) openLibrary(shown.current)
    })
  }, [])
  const hasProject = projectId !== undefined
  useEffect(() => {
    if (!hasPreloadBridge()) return
    void invoke('menu.library', hasProject).then((result) => {
      if (!result.ok) console.error(`menu.library: View ▸ Library stays as it was: ${result.error}`)
    })
  }, [hasProject])
}
