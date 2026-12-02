// The handlers of a subscription of the push scheduler (scheduler.ts): its `watch…` channel opens it for the client that
// calls and answers as the key is, its event carries each change, its `unwatch…` channel closes it. A Linked machine's
// subscription is a key of its own: its answer is checked and cut as its calls are (src/main/link/caller.ts).
import { clientOf, type NavigatingClient } from '../clients'
import { isRemoteCall } from '../link/caller'
import type { PushScheduler, PushSource, PushUpdate } from './scheduler'

/** The caller of a scheduled read, as the checks of src/main/link/caller.ts see it: no client, but remote or not. */
export interface PushCaller {
  readonly sender: { readonly id: number | string }
}
const LOCAL: PushCaller = { sender: { id: 0 } }
const REMOTE: PushCaller = { sender: { id: 'link:push' } }

export interface PushChannel<I, T> {
  /** Its `watch…` channel: what its keys and the label of its reads are named by. */
  readonly channel: string
  /** What reads the answer for `input`: the checks of a call run in each read, for `caller`. */
  source(input: I, caller: PushCaller): Omit<PushSource<T>, 'channel'>
  /** Sends an update to the client subscribed. */
  send(target: NavigatingClient, input: I, update: PushUpdate<T>): void
}

/** The two handlers of a subscription, for defineHandler. */
export function pushHandlers<I, T>(push: PushScheduler, { channel, source, send }: PushChannel<I, T>) {
  type Context = { event: { readonly sender?: unknown } }
  const keyOf = (input: I, remote: boolean): string => JSON.stringify([channel, remote, input])
  return {
    // Not async: the subscription is there before anything waits, so calls of one client keep their order.
    watch: (input: I, { event }: Context): Promise<PushUpdate<T>> => {
      const client = clientOf(event) as NavigatingClient | undefined
      if (client === undefined) throw new Error('the call came from no client')
      const remote = isRemoteCall(event)
      return push.open(client, keyOf(input, remote), { channel, ...source(input, remote ? REMOTE : LOCAL) }, (update) => send(client, input, update))
    },
    unwatch: (input: I, { event }: Context): { closed: boolean } => {
      const client = clientOf(event)
      return { closed: client !== undefined && push.close(client.id, keyOf(input, isRemoteCall(event))) }
    },
  }
}
