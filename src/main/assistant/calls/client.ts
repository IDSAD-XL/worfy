// Who calls when the chat of the Assistant runs a function of worfy (worfy-polish ticket 557, point 3): neither a window
// nor a Linked machine, but the person's own Assistant on this Machine.
//
// - It is a client without a window (src/main/clients.ts): its id is `assistant:<n>`. The checks for a caller from outside
//   this Machine let it through as they do a window (isRemoteCall, src/main/link/caller.ts): it is the person's own chat,
//   and what it changes waits for their Accept.
// - It lives for one call. A handler that begins sending events to its caller (`*.open`, `*.watch`) answers what it has now;
//   its events go nowhere, and the subscription ends when the client goes, after the call. A function that opens something
//   its caller must keep is called as the window instead (OF_THE_WINDOW, calls.ts).
// - A handler that takes the caller's window — a dialog of the system over it, a viewer in it — gets an open window of
//   worfy: every property this client does not have comes from that window's webContents. With no window open the call is
//   refused in words.
import { EventEmitter } from 'node:events'
import { ASSISTANT_CLIENT_KIND, type Client } from '../../clients'

export const NEEDS_WINDOW = 'this function asks something in a window of worfy, and none is open: ask the user to open worfy'

/** What a client without a window does not have, asked by handlers with `?.`: absent, not a window's. */
const ABSENT: ReadonlySet<string | symbol> = new Set(['on', 'deliver', 'takesPatches', 'then', 'toJSON'])

let next = 1

export interface CallClient {
  client: Client
  /** The call is over: whoever holds the client lets go of it. */
  end(): void
}

/** The caller of one call; `window` answers the webContents of an open window, null when there is none. `heard` gets what is sent to it. */
export function callClient(window: () => object | null, heard: (channel: string, payload: unknown) => void = () => undefined): CallClient {
  const events = new EventEmitter()
  let destroyed = false
  const own: Client = {
    id: `${ASSISTANT_CLIENT_KIND}:${next++}`,
    send: (channel, payload) => (destroyed ? undefined : heard(channel, payload)),
    isDestroyed: () => destroyed,
    once: (event, listener) => events.once(event, listener),
  }
  const client = new Proxy(own, {
    get(target, property) {
      if (Object.hasOwn(target, property)) return Reflect.get(target, property) as unknown
      if (typeof property === 'symbol' || ABSENT.has(property)) return undefined
      const contents = window()
      if (contents === null) throw new Error(NEEDS_WINDOW)
      const value = Reflect.get(contents, property) as unknown
      return typeof value === 'function' ? (value.bind(contents) as unknown) : value
    },
  })
  return {
    client,
    end: () => {
      if (destroyed) return
      destroyed = true
      events.emit('destroyed')
    },
  }
}
