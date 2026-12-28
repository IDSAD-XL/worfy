// Who may call the channels `assistantHome.*` (worfy-assistant-home ticket 02; ADR-0066, its Amendment of 2026-12-27): only
// the other Machine of the pair. Any other Linked machine is refused with Full access too, for these channels carry what
// the Assistant of the pair reads: texts of the chat, of Slack and of Jira among it. Every handler asks this first.
import { LinkSender } from '../../link/ipc-adapter'
import type { HomeRecord } from './record'

export const NOT_THE_PAIR = 'Only the Linked machine that shares one Assistant with this one may ask this'
/** What the pair's other Machine is told when it asks for what only a working Assistant there may do (HomeAgreement.servesPair). */
export const NOT_SERVED = 'The Assistant of the pair may act here only while it is on, works on the other Machine and has Full access here'

/** The client of the other Machine of the pair that called; throws for any other caller, and while there is no pair. */
export function pairCaller(event: { readonly sender?: unknown }, record: HomeRecord | null): LinkSender {
  const { sender } = event
  if (record === null || !(sender instanceof LinkSender) || sender.machineId !== record.partner) throw new Error(NOT_THE_PAIR)
  return sender
}
