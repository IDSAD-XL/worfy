// The `assistantHome` domain (worfy-assistant-home ticket 02; ADR-0129): what the Machine where the Assistant works, the
// home, asks of the other Machine of its pair. The items of that Machine's Projects come as a snapshot
// (`assistantHome.items`), `assistantHome.itemsChanged` says «read again», and `assistantHome.mark` changes the state of
// one item there. Handled in src/main/ipc/assistant-home.ts, which answers the other Machine of the pair alone: any other
// Linked machine is refused, whatever its access.
import { z } from 'zod'
import { actionJournalLineSchema } from '../assistant/actions'
import { attentionItemSchema, attentionStateSchema, ITEM_CLOSE_WHY_MAX } from '../assistant/attention'
import { projectRuleSchema } from '../assistant/duties'
import { eventChannel, invokeChannel } from './channels'

/**
 * A moment another Machine names: within what a Date can hold, for main writes it as ISO 8601 for the model. Before 1970
 * too: a source may name a wrong year, and one item must not cost the whole answer.
 */
const moment = z.number().min(-8.64e15).max(8.64e15)

/**
 * The items of the Projects of a Machine for the other one of its pair. No raw id of an item and no revision, for both may
 * hold a source's text: digests of them (src/main/assistant/home/ids.ts). Every text has its hidden values masked. A Project
 * local to its Machine (the Demo project) and the items of no Project (the Limits) are not there.
 */
export const partnerItemsSchema = z.object({
  /** When it was read, by the clock of the Machine that answers. */
  readAt: moment,
  projects: z.array(z.object({ id: z.string().min(1), name: z.string() })),
  /** In every state the attention core keeps. */
  items: z.array(attentionItemSchema.extend({ startedAt: moment, lastAt: moment.optional(), updatedAt: moment })),
  /** The Projects among `projects` whose items could not be read now, so none of them is in `items`; absent: every one was read, or a worfy before worfy-polish 566. */
  notRead: z.array(z.string()).optional(),
  /** The rules of the Projects' settings (`assistantRules`); a Project whose settings could not be read is not among them. */
  rules: z.array(z.object({ projectId: z.string(), rules: z.array(projectRuleSchema) })),
  /** What was done about these items in the last 14 days, oldest first. */
  journal: z.array(actionJournalLineSchema.extend({ at: moment })),
})
export type PartnerItemsAnswer = z.output<typeof partnerItemsSchema>

/** The items now; the Machine that asked then receives `assistantHome.itemsChanged` until the connection is gone. */
export const assistantHomeItems = invokeChannel('assistantHome.items', z.void(), partnerItemsSchema, 'project', 'read')

/** The items, the Projects or their names changed: read them again. */
export const assistantHomeItemsChanged = eventChannel('assistantHome.itemsChanged', z.object({}), 'project', 'read')

/** The states a person's click or the end of a Snooze gives an item; the others are the attention core's own. */
export const MARK_STATES = ['new', 'seen', 'snoozed', 'dismissed'] as const

/**
 * Changes the state of an item from `from` to `to`, and answers its state after that. An item in another state than `from`
 * stays as it is: so the same mark sent twice, after a lost answer, changes nothing the second time. `closed` is the
 * Assistant's (`item_close` of worfy-app), with its why: only for an item worfy cannot check again itself.
 */
export const assistantHomeMark = invokeChannel(
  'assistantHome.mark',
  z
    .object({ itemId: z.string().min(1).max(100), from: attentionStateSchema, to: z.enum([...MARK_STATES, 'closed']), why: z.string().min(1).max(ITEM_CLOSE_WHY_MAX).optional() })
    .refine(({ to, why }) => (to === 'closed') === (why !== undefined), 'why goes with closed, and with nothing else'),
  z.object({ state: attentionStateSchema }),
  'project',
  'write',
)

declare module './channels' {
  interface IpcContract {
    'assistantHome.items': typeof assistantHomeItems
    'assistantHome.itemsChanged': typeof assistantHomeItemsChanged
    'assistantHome.mark': typeof assistantHomeMark
  }
}
