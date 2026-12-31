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
import { invoke, readableReason, subscribe } from '../ipc'
import { keepCopies } from '../kept-copies'

interface ResultLists {
  byProject: Readonly<Record<string, readonly Result[]>>
  /** Why the list of a Project was not read, by Project id; none once a read goes on or a list came. */
  failed: Readonly<Record<string, string>>
}

/** The list of each Project, by Project id; a Project not in it has not been read yet. */
export const useResultLists = create<ResultLists>(() => ({ byProject: {}, failed: {} }))

const without = <T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> => Object.fromEntries(Object.entries(record).filter(([each]) => each !== key))

/** The visit in which main last sent the list of a Project: a list of this visit is not what an earlier one left. */
const heard = new Map<string, number>()

/** Takes the list main sent for a Project, unless no part of the window follows that Project any longer. */
export function acceptResults(state: ResultsState): void {
  const visit = copies.visit(state.projectId)
  if (visit === undefined) return
  heard.set(state.projectId, visit)
  useResultLists.setState((held) => ({ byProject: { ...held.byProject, [state.projectId]: state.results }, failed: without(held.failed, state.projectId) }))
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

function read(projectId: string, visiting: () => boolean): void {
  useResultLists.setState((held) => ({ failed: without(held.failed, projectId) }))
  void invoke('results.get', { projectId }).then((result) => {
    if (!visiting()) return
    if (result.ok) acceptResults(result.value)
    else {
      console.error(`results.get ${projectId} failed:`, result.error)
      // What an earlier visit left does not hide the failure; a list main has sent since is current.
      if (heard.get(projectId) === copies.visit(projectId)) return
      forget(projectId)
      useResultLists.setState((held) => ({ failed: { ...held.failed, [projectId]: readableReason(result.error) } }))
    }
  })
}

const copies = keepCopies({
  open(projectId, visiting) {
    follow()
    read(projectId, visiting)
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
  useResultLists.setState((held) => ({ byProject: without(held.byProject, projectId), failed: without(held.failed, projectId) }))
}

/** Reads the list of a Project again after a read that failed; nothing while no part of the window needs it. */
export function readResultsAgain(projectId: string): void {
  const visit = copies.visit(projectId)
  if (visit !== undefined) read(projectId, () => copies.visit(projectId) === visit)
}

/** Why the Results of Project `projectId` could not be read; null while they are read and once they are (useResults). */
export const useResultsFailure = (projectId: string): string | null => useResultLists((state) => state.failed[projectId] ?? null)

/** The Results of Project `projectId`, newest first; null until main's list is read (or while it cannot be). */
export function useResults(projectId: string): readonly Result[] | null {
  useEffect(() => {
    // The function that lets go of the list is the cleanup.
    return copies.hold(projectId)
  }, [projectId])
  return useResultLists((state) => state.byProject[projectId] ?? null)
}
