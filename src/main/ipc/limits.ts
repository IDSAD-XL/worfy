// Handlers of the `limits` domain (src/shared/ipc/limits.ts). A client (src/main/clients.ts) that
// opens the Limits gets the whole view again on `limits.changed` after every change, of Claude's state
// or of another Vendor's windows, until it is destroyed. With a Vendor of two accounts or more the view has a row per
// account (LimitsByAccount.view, worfy-accounts ticket 07), and a change of any account's Limits sends it again.
//
// A Linked machine gets the same view with a number in place of an account's id and label (linkedLimitsView,
// worfy-mobile ticket 21), in the answer and in every event.
import { appAccountLimits } from '../agent/limits'
import { clientOf, type Client } from '../clients'
import { isRemoteCall } from '../link/caller'
import { linkedLimitsView, type AccountLimitsEntry, type LimitsView } from '../../shared/agent/limits'
import { limitsChanged, limitsOpen } from '../../shared/ipc/limits'
import { defineHandler, emit, type HandlerModule } from './index'

/** What the handlers read: a LimitsTracker, or the Limits of every account (LimitsByAccount). */
export interface LimitsViews {
  view(): LimitsView
  subscribe(listener: () => void): () => void
  subscribeWindows(listener: () => void): () => void
}

/**
 * The numbers of the accounts of each Vendor, from 1, given in the order a Linked machine is first shown them: at first
 * the order of the Machine's list. An account keeps its number while worfy runs, and the number of one that is gone is
 * never given to another.
 */
function accountNumbers(): (account: AccountLimitsEntry) => number {
  const known = new Map<string, string[]>()
  return ({ vendor, account }) => {
    const ids = known.get(vendor) ?? []
    known.set(vendor, ids)
    if (!ids.includes(account)) ids.push(account)
    return ids.indexOf(account) + 1
  }
}

/** The handlers over the Limits of a tracker or of every account (LimitsByAccount); tests pass their own. */
export function limitsHandlers(tracker: () => LimitsViews): HandlerModule {
  const subscribed = new WeakSet<Client>()
  const numberOf = accountNumbers()
  return [
    defineHandler(limitsOpen, (_input, { event }) => {
      const client = clientOf(event)
      const remote = isRemoteCall(event)
      const view = (): LimitsView => (remote ? linkedLimitsView(tracker().view(), numberOf) : tracker().view())
      if (client !== undefined && !subscribed.has(client) && !client.isDestroyed()) {
        subscribed.add(client)
        const send = (): void => {
          if (!client.isDestroyed()) emit(client, limitsChanged, view())
        }
        const unsubscribe = [tracker().subscribe(send), tracker().subscribeWindows(send)]
        client.once('destroyed', () => {
          for (const each of unsubscribe) each()
          subscribed.delete(client)
        })
      }
      return view()
    }),
  ]
}

export default limitsHandlers(appAccountLimits) satisfies HandlerModule
