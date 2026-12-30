// The id an item of the attention core goes by where the model, or the window beside its words, names it.
import { createHash } from 'node:crypto'

export const digest = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)

/**
 * The id the agent knows an item by: worfy's own, made from the core's. The core's id holds its subject's id, and the
 * subject of a message of Slack or Jira is the message's id as the Haiku check wrote it — free text (ticket 11). The
 * server finds the item again by making the id of each one (itemOfPublicId); main keeps the core's id.
 */
export const publicItemId = (id: string): string => `item-${digest(id)}`
