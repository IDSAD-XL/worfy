// Handlers of the `assistantChanges` domain (src/shared/ipc/assistant-changes.ts; worfy-polish ticket 557) over the cards of
// the chat (src/main/assistant/calls/cards.ts). The windows hear of every change of a card.
import { assistantChangesAccept, assistantChangesChanged, assistantChangesDismiss, assistantChangesOpen, assistantChangesUndo } from '../../shared/ipc/assistant-changes'
import type { ChangeCards } from '../assistant/calls/cards'
import { onAssistantChat } from '../assistant/session/app'
import { toEveryWindow } from '../broadcast'
import { defineHandler, emit, type HandlerModule } from './index'

/** The cards, loaded at the first call: they load the Assistant and the link. */
let shared: Promise<ChangeCards> | null = null
function appCards(): Promise<ChangeCards> {
  shared ??= import('../assistant/calls/app').then(({ appChangeCards }) => {
    const cards = appChangeCards()
    cards.subscribe(() => toEveryWindow((client) => emit(client, assistantChangesChanged, { cards: cards.view() })))
    return cards
  })
  return shared
}

// New chat takes the cards that wait; a start of the Assistant tells it what it was not told while it was off.
onAssistantChat((event) => {
  appCards().then(
    (cards) => (event === 'new-chat' ? cards.newChat() : cards.flush()),
    (error: unknown) => console.warn('[assistant] the cards of the chat did not load', error),
  )
})

/** The handlers over some cards; tests pass their own. */
export function assistantChangesHandlers(cards: () => Promise<ChangeCards>): HandlerModule {
  return [
    defineHandler(assistantChangesOpen, async () => ({ cards: (await cards()).view() })),
    defineHandler(assistantChangesAccept, async ({ cardId, seen, schedule }) => ({ ran: await (await cards()).accept(cardId, seen, schedule) })),
    defineHandler(assistantChangesDismiss, async ({ cardId, correction }) => {
      ;(await cards()).dismiss(cardId, correction)
      return {}
    }),
    defineHandler(assistantChangesUndo, async ({ cardId, changeId }) => {
      await (await cards()).undo(cardId, changeId)
      return {}
    }),
  ]
}

export default assistantChangesHandlers(appCards) satisfies HandlerModule
