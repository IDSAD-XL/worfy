// The cards of the changes the chat proposes (worfy-polish ticket 557), as main has them: read once and kept current
// through `assistantChanges.changed`. Every click goes to main; why one did not go stands on the card itself.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { ChangeCardView } from '../../shared/assistant/change-cards'
import type { ConversationMessage } from '../../shared/assistant/window'
import type { ScheduleFields } from '../../shared/schedules/schedule'
import { hasPreloadBridge, invoke, subscribe } from '../ipc'
import { reasonOf } from '../schedules/useSchedules'
import type { useAssistant } from './useAssistant'

type Filled = ReturnType<typeof useAssistant.getState>['filled'][string]

interface ChangeCardsState {
  cards: readonly ChangeCardView[]
  /** What the person filled in on the card of a new Schedule, by its card: the tabs of the panel draw it anew. */
  filled: Readonly<Record<string, Filled>>
}

export const useChangeCards = create<ChangeCardsState>(() => ({ cards: [], filled: {} }))

let following = false

/** Reads the cards and follows them; once per window. */
function followChangeCards(): void {
  if (following || !hasPreloadBridge()) return
  following = true
  let heard = false
  subscribe('assistantChanges.changed', ({ cards }) => {
    heard = true
    useChangeCards.setState({ cards })
  })
  void invoke('assistantChanges.open').then((result) => {
    // A change that came while main read the cards is newer than its answer.
    if (result.ok && !heard) useChangeCards.setState({ cards: result.value.cards })
    if (!result.ok) following = false
  })
}

/** The cards now, followed from the first use on. */
export function useCardsOfChat(): readonly ChangeCardView[] {
  useEffect(followChangeCards, [])
  return useChangeCards((state) => state.cards)
}

export const keepFilledCard = (cardId: string, filled: Filled): void => useChangeCards.setState((state) => ({ filled: { ...state.filled, [cardId]: filled } }))

/** Accept, or Try again; answers why it did not go, null when it did (what became of each change main says on the card). */
export async function acceptCard(card: ChangeCardView, schedule?: ScheduleFields): Promise<string | null> {
  const result = await invoke('assistantChanges.accept', { cardId: card.id, seen: card.seen, ...(schedule === undefined ? {} : { schedule }) })
  return result.ok ? null : reasonOf('assistantChanges.accept', result.error)
}

/** Dismiss; `correction`: what the person wants instead, sent to the chat as their message. */
export async function dismissCard(cardId: string, correction?: string): Promise<string | null> {
  const result = await invoke('assistantChanges.dismiss', { cardId, ...(correction === undefined ? {} : { correction }) })
  return result.ok ? null : reasonOf('assistantChanges.dismiss', result.error)
}

export async function undoCardChange(cardId: string, changeId: string): Promise<string | null> {
  const result = await invoke('assistantChanges.undo', { cardId, changeId })
  return result.ok ? null : reasonOf('assistantChanges.undo', result.error)
}

/**
 * Where each card stands in the conversation: under the answer it was made in — the first of the Assistant's answers that
 * was still written, or came, after the card was made. `null` holds those with no such answer: they end the conversation.
 */
export function cardsByMessage(conversation: readonly Pick<ConversationMessage, 'id' | 'at' | 'who' | 'state' | 'reason'>[], cards: readonly ChangeCardView[]): ReadonlyMap<string | null, readonly ChangeCardView[]> {
  const placed = new Map<string | null, ChangeCardView[]>()
  for (const card of cards) {
    const answer = conversation.find((message) => message.who === 'assistant' && message.reason === 'user' && (message.state === 'pending' || message.at >= card.at))
    const id = answer?.id ?? null
    placed.set(id, [...(placed.get(id) ?? []), card])
  }
  return placed
}
