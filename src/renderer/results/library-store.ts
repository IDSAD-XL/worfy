// Whether Library is open, over which Project and with which filter (worfy-results ticket 06; ADR-0120, point 2), and
// on which Epic (worfy-epic-overview ticket 07). «View all» and the line of Code stories of Results
// (project-panel/Results.tsx), «View all in Library» of an Epic overview (epic-overview/MaterialsTab.tsx) and the
// Command palette open it through openLibrary() without importing the layer; the shell mounts the layer once (Library.tsx, LibraryHost).
// View ▸ Library of the app menu (⇧⌘L, Ctrl+Shift+L; worfy-polish ticket 224) opens it through useLibraryMenu.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { create } from 'zustand'
import type { LibraryFilter } from '../../shared/results/library'
import { hasPreloadBridge, invoke } from '../ipc'
import { followMenuCommand } from '../menu-command'

export interface LibraryState {
  /** `epic`: Library opened on the Results of one Epic (worfy-epic-overview ticket 07); absent — every Epic. */
  open: { projectId: string; filter: LibraryFilter; epic?: string } | null
}

export const useLibrary = create<LibraryState>(() => ({ open: null }))

/**
 * Opens Library over the window on the Results of Project `projectId`, with `filter` pressed, and only those of Epic
 * `epic` when one is given: «View all in Library» of an Epic overview's Materials.
 */
export function openLibrary(projectId: string, filter: LibraryFilter = 'all', epic: string | null = null): void {
  useLibrary.setState({ open: epic === null ? { projectId, filter } : { projectId, filter, epic } })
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
