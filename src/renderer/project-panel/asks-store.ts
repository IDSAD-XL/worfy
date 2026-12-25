// The Asks of each Project as this window has them (worfy-project-panel ticket 07): the list of main's hub of Asks
// (src/main/asks/hub.ts), read with `asks.get` when a part of the panel first needs it and kept current by
// `asks.changed`. Needs you (NeedsYou.tsx) draws the list; the tab Work and the strip of the Project panel show its count
// (ProjectPanel.tsx), and so do the Project's card in the sidebar and the badges of the View buttons (ticket 09). Of two lists of one Project the one with the larger revision is kept: an answer to `asks.get` that
// comes after a newer event is late. Read-only: nothing here writes.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { AskList } from '../../shared/asks/asks'
import { invoke, subscribe } from '../ipc'
import { followList } from './ask-drafts'

/** The list of each Project, by Project id; a Project not in it has not been read yet. */
export const useAskLists = create<{ byProject: Readonly<Record<string, AskList>> }>(() => ({ byProject: {} }))

/** Takes a list of a Project unless the window holds a newer one; what was typed into an Ask it has no more goes too. */
export function acceptAskList(list: AskList): void {
  const held = useAskLists.getState().byProject[list.projectId]
  if (held !== undefined && held.revision > list.revision) return
  followList(list, held)
  useAskLists.setState((state) => ({ byProject: { ...state.byProject, [list.projectId]: list } }))
}

let following = false

/** Subscribes the window to `asks.changed` once, for every Project. */
function follow(): void {
  if (following) return
  following = true
  try {
    subscribe('asks.changed', acceptAskList)
  } catch (error) {
    following = false
    console.error('asks.changed: cannot subscribe', error)
  }
}

/** Reads the list of Project `projectId`, and follows `asks.changed`; answers the function that drops a late answer. */
function read(projectId: string): () => void {
  follow()
  let current = true
  void invoke('asks.get', { projectId }).then((result) => {
    if (!current) return
    if (result.ok) acceptAskList(result.value)
    else console.error(`asks.get ${projectId} failed:`, result.error)
  })
  return () => {
    current = false
  }
}

/** The Asks of Project `projectId`; null until main's list is read (or while it cannot be). */
export function useAsks(projectId: string): AskList | null {
  useEffect(() => {
    // The function that drops a late answer is the cleanup.
    return read(projectId)
  }, [projectId])
  return useAskLists((state) => state.byProject[projectId] ?? null)
}

/**
 * The lists of the Projects `projectIds` the window holds, in that order, each read as useAsks reads it; a Project
 * whose list is not read yet is left out. The badges of the View buttons count from them (worfy-project-panel
 * ticket 09, shell/views.tsx).
 */
export function useAsksOf(projectIds: readonly string[]): AskList[] {
  // The ids as one string: a new array of the same Projects reads nothing again.
  const key = projectIds.join('\n')
  useEffect(() => {
    const drops = key === '' ? [] : key.split('\n').map(read)
    return () => {
      for (const drop of drops) drop()
    }
  }, [key])
  const byProject = useAskLists((state) => state.byProject)
  return projectIds.flatMap((id) => byProject[id] ?? [])
}
