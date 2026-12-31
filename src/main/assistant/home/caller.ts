// Who may call the channels `assistantHome.*` (worfy-assistant-home ticket 02; ADR-0066, its Amendments of 2026-12-27 and
// 2026-12-31): the other Machine of the pair, and, for the screen alone, a phone with Full access (worfy-mobile ticket 07).
// Any other Linked machine is refused with Full access too, for these channels carry what the Assistant reads: texts of the
// chat, of Slack and of Jira among it. Every handler asks here first: pairCaller() refuses a phone always, so a new channel is
// closed to it unless its handler asks screenCaller().
import { LinkSender } from '../../link/ipc-adapter'
import type { HomeRecord } from './record'

export const NOT_THE_PAIR = 'Only the Linked machine that shares one Assistant with this one may ask this'
/** What the pair's other Machine is told when it asks for what only a working Assistant there may do (HomeAgreement.servesPair). */
export const NOT_SERVED = 'The Assistant of the pair may act here only while it is on, works on the other Machine and has Full access here'
/** What a phone is told that asks to share the Assistant, or for an operation it does not have (SCREEN_OPS). */
export const NOT_ON_A_PHONE = 'An iPhone shows the Assistant of a computer and cannot do this'
/** What a phone without Full access is told; `name`: this Machine. */
export const needsFullAccess = (name: string): string => `An iPhone sees the Assistant only with Full access: Settings → Machines on ${name}`

/** The client of the other Machine of the pair that called; throws for any other caller, a phone always, and while there is no pair. */
export function pairCaller(event: { readonly sender?: unknown }, record: HomeRecord | null): LinkSender {
  const { sender } = event
  if (record === null || !(sender instanceof LinkSender) || sender.isPhone || sender.machineId !== record.partner) throw new Error(NOT_THE_PAIR)
  return sender
}

/**
 * The client that asked for the screen, or did something on it: a phone with Full access, whatever pair there is, else that
 * of the pair. `self`: the name of this Machine.
 */
export function screenCaller(event: { readonly sender?: unknown }, record: HomeRecord | null, self: string): LinkSender {
  const { sender } = event
  if (!(sender instanceof LinkSender) || !sender.isPhone) return pairCaller(event, record)
  if (sender.readOnly) throw new Error(needsFullAccess(self))
  return sender
}
