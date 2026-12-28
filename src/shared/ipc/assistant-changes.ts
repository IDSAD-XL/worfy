// The `assistantChanges` domain (worfy-polish ticket 557): the cards of the changes the chat of the Assistant proposes
// (src/shared/assistant/change-cards.ts). The window opens them and receives every change; the person's clicks go here.
// Every channel is `local`, and closed to the chat itself (src/main/assistant/calls/closed.ts): the model proposes a
// change, only the person accepts it.
import { z } from 'zod'
import { changeCardViewSchema, CORRECTION_MAX } from '../assistant/change-cards'
import { scheduleFieldsSchema } from '../schedules/schedule'
import { eventChannel, invokeChannel } from './channels'

const cardId = z.string().min(1).max(100)
const cards = z.object({ cards: z.array(changeCardViewSchema) })

/** The cards now, oldest first; every window then receives `assistantChanges.changed`. */
export const assistantChangesOpen = invokeChannel('assistantChanges.open', z.void(), cards, 'local')

export const assistantChangesChanged = eventChannel('assistantChanges.changed', cards, 'local')

/**
 * Accept: runs what the card shows, in its order, by the handlers of the window. `seen` names what the person saw; when
 * the state changed since, nothing runs, the card is read anew and says so. `schedule`: the fields of the one new Schedule
 * of the card, as the person left them.
 */
export const assistantChangesAccept = invokeChannel('assistantChanges.accept', z.object({ cardId, seen: z.string().max(100), schedule: scheduleFieldsSchema.optional() }), z.object({ ran: z.boolean() }), 'local')

/** Dismiss: nothing runs. With `correction`, the person's words go to the chat as their message. */
export const assistantChangesDismiss = invokeChannel('assistantChanges.dismiss', z.object({ cardId, correction: z.string().trim().min(1).max(CORRECTION_MAX).optional() }), z.object({}), 'local')

/** Undo of one change of a card that ran, while what it changed is still as it left it. */
export const assistantChangesUndo = invokeChannel('assistantChanges.undo', z.object({ cardId, changeId: cardId }), z.object({}), 'local')

declare module './channels' {
  interface IpcContract {
    'assistantChanges.open': typeof assistantChangesOpen
    'assistantChanges.changed': typeof assistantChangesChanged
    'assistantChanges.accept': typeof assistantChangesAccept
    'assistantChanges.dismiss': typeof assistantChangesDismiss
    'assistantChanges.undo': typeof assistantChangesUndo
  }
}
