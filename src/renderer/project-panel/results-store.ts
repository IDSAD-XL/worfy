// The Results of each Project as this window has them (worfy-results ticket 05): the list of main's hub of Results
// (src/main/results/hub.ts, ticket 03), read with `results.get` when a part of the panel first needs it — Results and
// In work (the picture of a row) — and kept current by `results.changed`. When the last part that needs a Project's
// list lets go of it, the window leaves it with `results.close`, so main stops reading that Project for this window.
// Read-only: nothing here writes.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { ResultsState } from '../../shared/ipc/results'
import type { Result } from '../../shared/results/result'
import { invoke, subscribe } from '../ipc'

/** The list of each Project, by Project id; a Project not in it has not been read yet. */
export const useResultLists = create<{ byProject: Readonly<Record<string, readonly Result[]>> }>(() => ({ byProject: {} }))

/** How many mounted parts of the window need each Project's list. */
const users = new Map<string, number>()

/** Takes the list main sent for a Project, unless no part of the window follows that Project any longer. */
export function acceptResults(state: ResultsState): void {
  if (!users.has(state.projectId)) return
  useResultLists.setState((held) => ({ byProject: { ...held.byProject, [state.projectId]: state.results } }))
}

let following = false

/** Subscribes the window to `results.changed` once, for every Project. */
function follow(): void {
  if (following) return
  following = true
  try {
    subscribe('results.changed', acceptResults)
  } catch (error) {
    following = false
    console.error('results.changed: cannot subscribe', error)
  }
}

/** Reads the list of Project `projectId` and follows it; answers the function that lets go of it. */
function hold(projectId: string): () => void {
  follow()
  const count = users.get(projectId) ?? 0
  users.set(projectId, count + 1)
  if (count === 0) {
    void invoke('results.get', { projectId }).then((result) => {
      if (result.ok) acceptResults(result.value)
      else console.error(`results.get ${projectId} failed:`, result.error)
    })
  }
  return () => {
    const left = (users.get(projectId) ?? 1) - 1
    if (left > 0) {
      users.set(projectId, left)
      return
    }
    users.delete(projectId)
    // A list nobody follows any longer is not kept: a later reader reads it afresh.
    useResultLists.setState((held) => {
      const byProject = { ...held.byProject }
      delete byProject[projectId]
      return { byProject }
    })
    void invoke('results.close', { projectId }).then((result) => {
      if (!result.ok) console.error(`results.close ${projectId} failed:`, result.error)
    })
  }
}

/** The Results of Project `projectId`, newest first; null until main's list is read (or while it cannot be). */
export function useResults(projectId: string): readonly Result[] | null {
  useEffect(() => {
    // The function that lets go of the list is the cleanup.
    return hold(projectId)
  }, [projectId])
  return useResultLists((state) => state.byProject[projectId] ?? null)
}
