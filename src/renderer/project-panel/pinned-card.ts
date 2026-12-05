// The Pinned Card of each Project as this window has it (worfy-results ticket 09; ADR-0120, points 6 and 7): read with
// `pinnedCard.get` when the panel of a Project first shows, changed only by Pin and Unpin through `pinnedCard.set`, which
// main writes into the Project's data folder (src/main/ipc/pinned-card.ts). Pin opens the tab Pinned Card. A window of a
// Linked machine pins nothing: it offers no Pin, says why (PIN_ON_OWN_MACHINE), and main refuses such a call anyway.
import { useEffect } from 'react'
import { create } from 'zustand'
import { PIN_ON_OWN_MACHINE } from '../../shared/ipc/pinned-card'
import { invoke, windowMachine } from '../ipc'
import { chooseTab } from './tab'

/** The pinned Card of each Project, by Project id: null for none; a Project not in it has not been read yet. */
export const usePinnedCards = create<{ byProject: Readonly<Record<string, string | null>> }>(() => ({ byProject: {} }))

const keep = (projectId: string, cardId: string | null): void => usePinnedCards.setState((held) => ({ byProject: { ...held.byProject, [projectId]: cardId } }))

/** The Card Project `projectId` pins; null for none and until main's answer is read. */
export function usePinnedCard(projectId: string): string | null {
  const read = usePinnedCards((state) => projectId in state.byProject)
  useEffect(() => {
    if (read) return
    let active = true
    void invoke('pinnedCard.get', { projectId }).then((result) => {
      if (!active) return
      if (result.ok) keep(result.value.projectId, result.value.cardId)
      else console.error(`pinnedCard.get ${projectId} failed:`, result.error)
    })
    return () => {
      active = false
    }
  }, [projectId, read])
  return usePinnedCards((state) => state.byProject[projectId] ?? null)
}

/** Why this window pins nothing, or null when it may: a window of a Linked machine may not. */
export function pinRefusal(): string | null {
  return windowMachine() === null ? null : PIN_ON_OWN_MACHINE
}

/**
 * Pins Card `cardId` in Project `projectId` in place of the one pinned before, or unpins with null; a Pin opens the tab
 * Pinned Card. Answers why it did not, or undefined when it did.
 */
export async function setPinnedCard(projectId: string, cardId: string | null): Promise<string | undefined> {
  const refused = pinRefusal()
  if (refused !== null) return refused
  const result = await invoke('pinnedCard.set', { projectId, cardId })
  if (!result.ok) return result.error
  keep(result.value.projectId, result.value.cardId)
  if (result.value.cardId !== null) chooseTab(projectId, 'pinned')
  return undefined
}
