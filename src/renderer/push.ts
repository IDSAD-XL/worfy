// The renderer's side of main's push scheduler (src/main/push/scheduler.ts, worfy-perf ticket 05): what a view shows is
// subscribed to while it is on screen, not asked for on a timer. A subscription is opened by its `watch…` channel, which
// answers it as it is, and closed by its `unwatch…` one; its changes come on one event for all of them.
//
// - A key is the channel's input: its users share one subscription, and the last one to leave closes it.
// - Updates have versions: one that is older than the one shown is dropped, whichever way it came.
// - The same answer again (a subscription opened anew) is not handed on: what is made of it stays the same objects.
// - A channel with `patched` may be sent only what changed since the answer the key has; a key that has another answer
//   subscribes again and is answered whole (worfy-polish ticket 216).
// - A key main does not push — an older Linked machine has no such channel, the machine cannot be reached, the call
//   failed — is asked for by the channel's plain call, as before the push: at once, when its user says something changed
//   (changed), and, where it was polled then (polled), every UNPUSHED_MS or so (pollEvery) by one timer for every such key of the window. One
//   whose call failed is subscribed to again by that timer, at 5, 10, 20 and 40 s and then every minute.
// - Why a call failed is logged once for all the keys it failed for, until they all work again.
import type { EventName, EventPayload, InvokeInput, InvokeName, InvokeOutput } from '../shared/ipc/channels'
import { invoke, subscribe } from './ipc'

/** How often the keys main does not push are asked for, all of them together. */
export const UNPUSHED_MS = 5_000
/** A key whose calls fail is asked for at every so many ticks of that timer, at most. */
const FAILED_TICKS = 12

export type PushedResult<T> = { ok: true; value: T } | { ok: false; error: string }

/** What a channel of the scheduler is, by the names of its channels. */
interface PushNames {
  watch: InvokeName
  unwatch: InvokeName
  pushed: EventName
  ask: InvokeName
}

/**
 * What the users of a channel do with an answer: `changed` is false for the answer they have already; `asked` is what
 * `stamp` gave before the plain call was made, null for an answer of the subscription.
 */
type OnResult<I, T> = (input: I, result: PushedResult<T>, changed: boolean, asked: number | null) => void

interface PushOptions<I, T> {
  /** Numbers the plain calls, for a user who orders them with other ones. */
  stamp?: () => number
  /** Whether a key main does not push is asked for on the timer; always, by default. */
  polled?: (input: I) => boolean
  /** Whether an older machine is asked by the plain call when the key is opened; it is, by default. */
  askFirst?: boolean
  /** At which tick of the timer a key main does not push is asked for: each, by default. */
  pollEvery?: number
  /**
   * For a channel main sends what changed on (src/shared/push.ts, pushPatchFields): the answer `patch` makes of the one
   * before; null when it does not fit that one. A key that has not the answer the patch is of subscribes again, and is
   * answered whole.
   */
  patched?: (before: T, patch: never) => T | null
}

interface Key<I, T> {
  readonly input: I
  users: number
  version: number
  /** The last answer handed on. */
  value: T | undefined
  /** Whether main pushes it; false also until the first answer. */
  pushed: boolean
  /** Whether the machine has the channel: an older one is not asked to subscribe again. */
  known: boolean
  running: boolean
  again: boolean
  /** The ticks of the timer since it was last asked for. */
  ticks: number
  /** Its calls that failed, in a row. */
  failures: number
}

/** The same JSON data: an answer of main is plain data. */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false
  const one = a as Record<string, unknown>
  const other = b as Record<string, unknown>
  const keys = Object.keys(one)
  return keys.length === Object.keys(other).length && keys.every((key) => key in other && sameData(one[key], other[key]))
}

/** The update in a `watch…` answer; null for anything else. */
function updateOf(value: unknown): { version: number; result: PushedResult<never> } | null {
  const update = value as { version?: unknown; result?: { ok?: unknown } } | null | undefined
  return typeof update?.version === 'number' && typeof update.result?.ok === 'boolean' ? (update as { version: number; result: PushedResult<never> }) : null
}

/** The patch in an event (pushPatchFields of src/shared/push.ts); null for anything else. */
function patchOf(value: unknown): { version: number; since: number; patch: unknown } | null {
  const update = value as { version?: unknown; since?: unknown; patch?: unknown } | null | undefined
  return typeof update?.version === 'number' && typeof update.since === 'number' && update.patch !== undefined ? (update as { version: number; since: number; patch: unknown }) : null
}

const ticks = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined

/** Runs `tick` every UNPUSHED_MS while it has `wanted` keys: one timer for every channel. */
function tickWhile(wanted: boolean, tick: () => void): void {
  if (wanted) ticks.add(tick)
  else ticks.delete(tick)
  if (ticks.size > 0 && timer === undefined) timer = setInterval(() => ticks.forEach((each) => each()), UNPUSHED_MS)
  else if (ticks.size === 0 && timer !== undefined) {
    clearInterval(timer)
    timer = undefined
  }
}

export interface PushedChannel<I> {
  /** Subscribes to `input` while there is a user of it: call it once per user, and `close` as often. */
  open(input: I): void
  close(input: I): void
  /** Something may have changed that main does not hear of: the answer is read again soon. */
  refresh(input: I): void
  /** Something changed that main hears of too: a key it does not push is asked for. */
  changed(input: I): void
  /** Whether main pushes `input`. */
  pushes(input: I): boolean
}

/**
 * A channel of the scheduler by its names. `keyOf` names a key by the fields of the input; `onResult` gets each answer of
 * an open key, and each reason there is none.
 */
export function pushedChannel<N extends PushNames>(
  names: N,
  keyOf: (input: InvokeInput<N['ask']>) => string,
  onResult: OnResult<InvokeInput<N['ask']>, InvokeOutput<N['ask']>>,
  { stamp = () => 0, polled = () => true, askFirst = true, pollEvery = 1, patched }: PushOptions<InvokeInput<N['ask']>, InvokeOutput<N['ask']>> = {},
): PushedChannel<InvokeInput<N['ask']>> {
  type I = InvokeInput<N['ask']>
  type T = InvokeOutput<N['ask']>
  const keys = new Map<string, Key<I, T>>()
  let unsubscribe: (() => void) | undefined
  /** The keys with no answer, and the reasons told of since there are any. */
  const failing = new Set<Key<I, T>>()
  const told = new Set<string>()

  const works = (key: Key<I, T>): void => {
    failing.delete(key)
    if (failing.size === 0) told.clear()
  }
  const take = (key: Key<I, T>, result: PushedResult<T>, asked: number | null): void => {
    if (result.ok) works(key)
    else {
      failing.add(key)
      if (!told.has(result.error)) console.error(`${names.ask} failed:`, result.error)
      told.add(result.error)
    }
    const changed = result.ok && !(key.value !== undefined && sameData(key.value, result.value))
    if (changed) key.value = result.value
    onResult(key.input, result, changed, asked)
  }
  const takeUpdate = (key: Key<I, T>, { version, result }: { version: number; result: PushedResult<T> }): void => {
    if (version <= key.version) return
    key.version = version
    take(key, result, null)
  }
  const tick = (): void => {
    for (const key of keys.values()) {
      if (key.pushed) continue
      key.ticks += 1
      const every = Math.max(pollEvery, key.failures === 0 ? 1 : Math.min(2 ** (key.failures - 1), FAILED_TICKS))
      if (key.ticks >= every && (key.known || polled(key.input))) void read(key)
    }
  }
  const retime = (): void => tickWhile([...keys.values()].some((key) => !key.pushed && !key.running), tick)

  /** Subscribes to the key, or asks for it when main does not push it; one call at a time. */
  async function read(key: Key<I, T>): Promise<void> {
    if (key.running) {
      key.again = true
      return
    }
    key.running = true
    key.ticks = 0
    const open = (): boolean => keys.get(keyOf(key.input)) === key
    try {
      do {
        key.again = false
        let asked = stamp()
        if (key.known) {
          const result = await invoke(names.watch, key.input as never)
          if (!open()) return
          const update = result.ok ? updateOf(result.value) : null
          if (update !== null) {
            key.pushed = true
            key.failures = 0
            takeUpdate(key, update)
            continue
          }
          key.pushed = false
          // No such channel there, or one that answers something else: an older machine.
          const older = result.ok || /not open to Linked machines$|No handler registered/.test(result.error)
          key.known = !older
          if (!result.ok && !older) {
            key.failures += 1
            take(key, result, asked)
          }
          if (!older || !askFirst) continue
        }
        asked = stamp()
        const result = await invoke(names.ask, key.input as never)
        if (!open()) return
        key.failures = result.ok ? 0 : key.failures + 1
        take(key, result as PushedResult<T>, asked)
      } while (key.again)
    } finally {
      key.running = false
      retime()
    }
  }

  const listen = (): void => {
    if (unsubscribe !== undefined) return
    try {
      unsubscribe = subscribe(names.pushed, (payload: EventPayload<EventName>) => {
        const update = updateOf(payload)
        const patch = update === null && patched !== undefined ? patchOf(payload) : null
        const key = update === null && patch === null ? undefined : keys.get(keyOf(payload as unknown as I))
        if (key === undefined) return
        key.pushed = true
        key.failures = 0
        if (update !== null) takeUpdate(key, update)
        else if (patch !== null && patch.version > key.version) {
          // What changed since an answer this key may not have: the one it has, or else the answer whole.
          const value = key.version === patch.since && key.value !== undefined ? patched?.(key.value, patch.patch as never) : null
          if (value === null || value === undefined) void read(key)
          else takeUpdate(key, { version: patch.version, result: { ok: true, value } })
        }
      })
    } catch (error) {
      console.error(`${names.pushed}: cannot subscribe`, error)
    }
  }

  return {
    open(input) {
      const name = keyOf(input)
      const known = keys.get(name)
      if (known !== undefined) {
        known.users += 1
        return
      }
      listen()
      const key: Key<I, T> = { input, users: 1, version: 0, value: undefined, pushed: false, known: unsubscribe !== undefined, running: false, again: false, ticks: 0, failures: 0 }
      keys.set(name, key)
      void read(key)
    },
    close(input) {
      const name = keyOf(input)
      const key = keys.get(name)
      if (key === undefined) return
      key.users -= 1
      if (key.users > 0) return
      keys.delete(name)
      works(key)
      if (key.known) void invoke(names.unwatch, key.input as never)
      if (keys.size === 0) {
        unsubscribe?.()
        unsubscribe = undefined
      }
      retime()
    },
    refresh(input) {
      const key = keys.get(keyOf(input))
      if (key !== undefined) void read(key)
    },
    changed(input) {
      const key = keys.get(keyOf(input))
      if (key !== undefined && !key.pushed) void read(key)
    },
    pushes: (input) => keys.get(keyOf(input))?.pushed ?? false,
  }
}
