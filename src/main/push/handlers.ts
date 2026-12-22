// The handlers of a subscription of the push scheduler (scheduler.ts): its `watch…` channel opens it for the client that
// calls and answers as the key is, its event carries each change, its `unwatch…` channel closes it. A Linked machine's
// subscription is a key of its own: its answer is checked and cut as its calls are (src/main/link/caller.ts), and the
// error of a read is masked as theirs is.
import { clientOf, type Client, type NavigatingClient } from '../clients'
import { errorForLinked, isRemoteCall } from '../link/caller'
import type { PushPatch } from '../../shared/push'
import type { PushScheduler, PushSend, PushSource, PushUpdate } from './scheduler'

/** The caller of a scheduled read, as the checks of src/main/link/caller.ts see it: no client, but remote or not. */
export interface PushCaller {
  readonly sender: { readonly id: number | string }
}
const LOCAL: PushCaller = { sender: { id: 0 } }
const REMOTE: PushCaller = { sender: { id: 'link:push' } }

export interface PushChannel<I, T, P = never> {
  /** Its `watch…` channel: what its keys and the label of its reads are named by. */
  readonly channel: string
  /**
   * What reads the answer for `input`: the checks of a call run in each read, for `caller`. Its `allowed` is the same
   * check alone, for a Linked machine that is given an answer read before; a window needs none.
   */
  source(input: I, caller: PushCaller): Omit<PushSource<T>, 'channel'>
  /** Sends an update to the client subscribed. */
  send(target: Pick<Client, 'send'>, input: I, update: PushUpdate<T>): void
  /**
   * For a channel whose answers are large: a window of this Machine that was given the answer before is sent only what
   * changed since (worfy-polish ticket 216). `of` is what makes `before` into `after`; `send` sends it. So is a Linked
   * machine whose `hello` names this channel in `patches` (Client.takesPatches, worfy-polish ticket 248); one of a build
   * before is sent each answer whole, and so is one whose connection cannot carry the patch (LINK_MAX_PAYLOAD).
   */
  patches?: PushPatches<I, T, P>
}

/** What a window that has an answer is sent instead of the next one (PushChannel.patches). */
export interface PushPatches<I, T, P> {
  of(before: T, after: T): P
  send(target: Pick<Client, 'send'>, input: I, patch: PushPatch<P>): void
}

/** The two handlers of a subscription, for defineHandler. */
export function pushHandlers<I, T, P = never>(push: PushScheduler, { channel, source, send, patches }: PushChannel<I, T, P>) {
  type Context = { event: { readonly sender?: unknown } }
  const keyOf = (input: I, remote: boolean): string => JSON.stringify([channel, remote, input])
  /** `run`, and what it throws with its words masked for a Linked machine that subscribed to `input`. */
  const maskingErrors = async <R>(input: I, run: () => R | Promise<R>): Promise<R> => {
    try {
      return await run()
    } catch (error) {
      throw new Error(errorForLinked(input, error instanceof Error ? error.message : String(error)), { cause: error })
    }
  }
  return {
    // Not async: the subscription is there before anything waits, so calls of one client keep their order.
    watch: (input: I, { event }: Context): Promise<PushUpdate<T>> => {
      const client = clientOf(event) as NavigatingClient | undefined
      if (client === undefined) throw new Error('the call came from no client')
      const remote = isRemoteCall(event)
      const { allowed, ...asked } = source(input, remote ? REMOTE : LOCAL)
      const read = remote ? { ...asked, read: (fresh: boolean) => maskingErrors(input, () => asked.read(fresh)) } : asked
      const to: PushSend<T> = (update, out, given) => {
        // The subscriber has the answer of `given`, and a newer one is ok too: what changed is enough.
        const patch = (): PushPatch<P> | null =>
          patches === undefined || given?.result.ok !== true || !update.result.ok || given.version >= update.version ? null : { version: update.version, since: given.version, patch: patches.of(given.result.value, update.result.value) }
        if (client.deliver === undefined) {
          const changed = remote ? null : patch()
          return changed === null ? send(client, input, update) : patches?.send(client, input, changed)
        }
        // Over a connection: whether it fits, and when it is out (clients.ts).
        let fits = true
        const over = { send: (name: string, payload: unknown) => (fits = client.deliver?.(name, payload, out) ?? true) }
        // A Linked machine whose `hello` says it takes them (worfy-polish ticket 248); a patch the connection cannot carry goes as the answer whole.
        const changed = client.takesPatches?.(channel) === true ? patch() : null
        if (changed !== null) {
          patches?.send(over, input, changed)
          if (fits) return true
          fits = true
        }
        send(over, input, update)
        return fits
      }
      return push.open(client, keyOf(input, remote), { channel, ...read, ...(remote && allowed !== undefined ? { allowed: () => maskingErrors(input, allowed) } : {}) }, to)
    },
    unwatch: (input: I, { event }: Context): { closed: boolean } => {
      const client = clientOf(event)
      return { closed: client !== undefined && push.close(client.id, keyOf(input, isRemoteCall(event))) }
    },
  }
}
