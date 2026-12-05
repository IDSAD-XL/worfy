// Whether Library is open, over which Project and with which filter (worfy-results ticket 06; ADR-0120, point 2).
// «View all» and the line of Code stories of Results (project-panel/Results.tsx) and the Command palette open it
// through openLibrary() without importing the layer; the shell mounts the layer once (Library.tsx, LibraryHost).
import { create } from 'zustand'
import type { LibraryFilter } from '../../shared/results/library'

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
