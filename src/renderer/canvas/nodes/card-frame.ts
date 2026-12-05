// What a Card's frame loads and the Card it shows (ADR-0012; worfy-link ticket 10), shared by the Card Node on the Canvas
// (CardNode.tsx) and the tab Pinned Card of the Project panel (project-panel/PinnedCardTab.tsx, worfy-results ticket 09):
// both show a Card the same way, so it runs with the same bridge and the same rights in either place.
import { useEffect, useState } from 'react'
import { linkedCardUrl, machineLabel } from '../../../shared/cards/bridge'
import { CARD_ID_PATTERN, type CardInfo } from '../../../shared/ipc/cards'
import { invoke, subscribe } from '../../ipc'

/**
 * Scripts run, and the Card keeps its own origin (its storage, its own files). That origin is
 * worfy-card://<card id>.<project label>, never the window's, so allow-same-origin gives no access
 * to the window. No popups, no top navigation, no forms.
 */
export const CARD_SANDBOX = 'allow-scripts allow-same-origin'

/**
 * The address the frame loads: the Card's own on this Machine; in a window on a Linked machine,
 * that Machine's address with its machine label, or null when it is not a Card address of its own.
 */
export function frameUrl(url: string, machine: string | null): string | null {
  return machine === null ? url : linkedCardUrl(url, machineLabel(machine))
}

export interface CardState {
  key: string
  info?: CardInfo
  error?: string
}

/** The Card as main describes it, kept current by `cards.changed`. */
export function useCard(projectId: string | undefined, cardId: string): CardState {
  const key = `${projectId ?? ''}\n${cardId}`
  const [state, setState] = useState<CardState>({ key })

  useEffect(() => {
    if (projectId === undefined || !CARD_ID_PATTERN.test(cardId)) return
    let active = true
    // A later revision always wins: the answer to cards.get and a change event can cross.
    const accept = (info: CardInfo) =>
      setState((current) => (current.key === key && current.info && current.info.revision > info.revision ? current : { key, info }))
    let unsubscribe = (): void => undefined
    try {
      unsubscribe = subscribe('cards.changed', (info) => {
        if (active && info.projectId === projectId && info.cardId === cardId) accept(info)
      })
    } catch (error) {
      console.error('cards.changed: cannot subscribe', error)
    }
    void invoke('cards.get', { projectId, cardId }).then((result) => {
      if (!active) return
      if (result.ok) accept(result.value)
      else setState({ key, error: result.error })
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [key, projectId, cardId])

  if (!CARD_ID_PATTERN.test(cardId)) return { key, error: `"${cardId}" is not a valid Card id` }
  return state.key === key ? state : { key }
}
