// The `pinnedCard` domain (worfy-results ticket 09; ADR-0120, points 6 and 7): the one Card a Project keeps pinned as a
// tab of its Project panel (Pinned Card, CONTEXT.md). main keeps it in `<Project data folder>/pinned-card.json`
// (src/main/projects/pinned-card.ts): nothing goes into the Project's repository, and the Card's Nodes on the Canvas do
// not change. Pin is a write that only a window of the Project's own Machine makes: the handler refuses every call that
// came over the Link, at any access, with PIN_ON_OWN_MACHINE. Reading is with the Project's right, so a Linked
// machine's window shows the tab too. The main process side is src/main/ipc/pinned-card.ts.
import { z } from 'zod'
import { CARD_ID_PATTERN } from './cards'
import { invokeChannel } from './channels'

/** Why a window of a Linked machine pins nothing: the answer of the handler, and the line its window shows. */
export const PIN_ON_OWN_MACHINE = 'A Card is pinned only on the Machine of its Project, not from a Linked machine.'

const projectId = z.string().min(1)
const cardId = z.string().regex(CARD_ID_PATTERN)

export const pinnedCardStateSchema = z.object({
  projectId,
  /** The pinned Card; null when the Project pins none. */
  cardId: cardId.nullable(),
})
export type PinnedCardState = z.output<typeof pinnedCardStateSchema>

/** The Card Project `projectId` pins now. */
export const pinnedCardGet = invokeChannel('pinnedCard.get', z.object({ projectId }), pinnedCardStateSchema, 'project', 'read')

/**
 * Pins Card `cardId` in Project `projectId` in place of the one pinned before, or unpins it with null; answers the state
 * as written. Refused, with PIN_ON_OWN_MACHINE, to every call that came over the Link.
 */
export const pinnedCardSet = invokeChannel('pinnedCard.set', z.object({ projectId, cardId: cardId.nullable() }), pinnedCardStateSchema, 'project', 'write')

declare module './channels' {
  interface IpcContract {
    'pinnedCard.get': typeof pinnedCardGet
    'pinnedCard.set': typeof pinnedCardSet
  }
}
