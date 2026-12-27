// The Results of each Project as this window has them (worfy-results ticket 05): the list of main's hub of Results
// (src/main/results/hub.ts, ticket 03), read with `results.get` when a part of the panel first needs it — Results and
// In work (the picture of a row) — and kept current by `results.changed`. When the last part that needs a Project's
// list lets go of it, the window leaves it with `results.close`, so main stops reading that Project for this window;
// the list itself stays for the next visit, which reads it again (../kept-copies.ts).
// Read-only: nothing here writes.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { ResultsState } from '../../shared/ipc/results'
import type { Result } from '../../shared/results/result'
import { invoke, subscribe } from '../ipc'
import { keepCopies } from '../kept-copies'

/** The list of each Project, by Project id; a Project not in it has not been read yet. */
export const useResultLists = create<{ byProject: Readonly<Record<string, readonly Result[]>> }>(() => ({ byProject: {} }))

/** The visit in which main last sent the list of a Project: a list of this visit is not what an earlier one left. */
const heard = new Map<string, number>()

/** Takes the list main sent for a Project, unless no part of the window follows that Project any longer. */
export function acceptResults(state: ResultsState): void {
  const visit = copies.visit(state.projectId)
  if (visit === undefined) return
  heard.set(state.projectId, visit)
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

const copies = keepCopies({
  open(projectId, visiting) {
    follow()
    void invoke('results.get', { projectId }).then((result) => {
      if (!visiting()) return
      if (result.ok) acceptResults(result.value)
      else {
        console.error(`results.get ${projectId} failed:`, result.error)
        // What an earlier visit left does not hide the failure; a list main has sent since is current.
        if (heard.get(projectId) !== copies.visit(projectId)) forget(projectId)
      }
    })
  },
  close(projectId) {
    void invoke('results.close', { projectId }).then((result) => {
      if (!result.ok) console.error(`results.close ${projectId} failed:`, result.error)
    })
  },
  keep: (projectId) => useResultLists.getState().byProject[projectId] !== undefined,
  drop: forget,
})

function forget(projectId: string): void {
  heard.delete(projectId)
  useResultLists.setState((held) => {
    const byProject = { ...held.byProject }
    delete byProject[projectId]
    return { byProject }
  })
}

/** The Results of Project `projectId`, newest first; null until main's list is read (or while it cannot be). */
export function useResults(projectId: string): readonly Result[] | null {
  useEffect(() => {
    // The function that lets go of the list is the cleanup.
    return copies.hold(projectId)
  }, [projectId])
  return useResultLists((state) => state.byProject[projectId] ?? null)
}
