// Handlers of the `limits` domain (src/shared/ipc/limits.ts). A client (src/main/clients.ts) that
// opens the Limits gets the whole view again on `limits.changed` after every change, of Claude's state
// or of another Vendor's windows, until it is destroyed. With a Vendor of two accounts or more the view has a row per
// account (LimitsByAccount.view, worfy-accounts ticket 07), and a change of any account's Limits sends it again.
import { appAccountLimits } from '../agent/limits'
import { clientOf, type Client } from '../clients'
import type { LimitsView } from '../../shared/agent/limits'
import { limitsChanged, limitsOpen } from '../../shared/ipc/limits'
import { defineHandler, emit, type HandlerModule } from './index'

/** What the handlers read: a LimitsTracker, or the Limits of every account (LimitsByAccount). */
export interface LimitsViews {
  view(): LimitsView
  subscribe(listener: () => void): () => void
  subscribeWindows(listener: () => void): () => void
}

/** The handlers over the Limits of a tracker or of every account (LimitsByAccount); tests pass their own. */
export function limitsHandlers(tracker: () => LimitsViews): HandlerModule {
  const subscribed = new WeakSet<Client>()
  return [
    defineHandler(limitsOpen, (_input, { event }) => {
      const client = clientOf(event)
      if (client !== undefined && !subscribed.has(client) && !client.isDestroyed()) {
        subscribed.add(client)
        const send = (): void => {
          if (!client.isDestroyed()) emit(client, limitsChanged, tracker().view())
        }
        const unsubscribe = [tracker().subscribe(send), tracker().subscribeWindows(send)]
        client.once('destroyed', () => {
          for (const each of unsubscribe) each()
          subscribed.delete(client)
        })
      }
      return tracker().view()
    }),
  ]
}

export default limitsHandlers(appAccountLimits) satisfies HandlerModule
