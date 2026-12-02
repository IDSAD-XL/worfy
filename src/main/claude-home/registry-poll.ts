// One poll of a folder for all who watch it (worfy-perf ticket 11): the registry of live Sessions was listed every
// 250 ms by each subscription, whatever the number of windows and Projects. The first subscriber starts the timer, the
// last one to leave stops it. With different periods the shortest one is the timer's.
import { labelled } from '../perf/watchdog'

interface Poll {
  stamp: string | undefined
  /** A listing is under way: the next one waits for its turn of the interval. */
  listing: boolean
  timer: NodeJS.Timeout | undefined
  everyMs: number
  subscribers: Map<symbol, { onChange: () => void; everyMs: number }>
}

/** The polls of the folders watched now, by path. */
const polls = new Map<string, Poll>()

/** How many folders are polled now; for tests. */
export const pollCount = (): number => polls.size

function list(dir: string, poll: Poll, stampOf: (dir: string) => Promise<string>): void {
  if (poll.listing) return
  poll.listing = true
  void stampOf(dir)
    .then(
      (now) => {
        const changed = poll.stamp !== undefined && now !== poll.stamp
        poll.stamp = now
        if (!changed) return
        for (const { onChange } of [...poll.subscribers.values()]) {
          try {
            onChange()
          } catch (error) {
            console.error('[claude-home] a subscriber of the registry failed', error)
          }
        }
      },
      () => undefined, // not listed now: the next turn lists it
    )
    .finally(() => {
      poll.listing = false
    })
}

/**
 * Calls `onChange` when `stampOf(dir)` changed, looked at every `everyMs`, or as often as the most frequent subscriber
 * of the folder asks. The folder is first looked at when its first subscriber comes; one that joins later is also told
 * of a change made since the last look. Returns the function that unsubscribes.
 */
export function pollFolder(dir: string, everyMs: number, stampOf: (dir: string) => Promise<string>, onChange: () => void): () => void {
  let poll = polls.get(dir)
  if (poll === undefined) {
    poll = { stamp: undefined, listing: false, timer: undefined, everyMs: Number.POSITIVE_INFINITY, subscribers: new Map() }
    polls.set(dir, poll)
    list(dir, poll, stampOf)
  }
  const shared = poll
  const setPeriod = (): void => {
    const shortest = Math.min(...[...shared.subscribers.values()].map((subscriber) => subscriber.everyMs))
    if (shortest === shared.everyMs) return
    shared.everyMs = shortest
    clearInterval(shared.timer)
    shared.timer = setInterval(
      labelled('timer:registry.poll', () => list(dir, shared, stampOf)),
      shortest,
    )
    shared.timer.unref()
  }
  const id = Symbol(dir)
  shared.subscribers.set(id, { onChange, everyMs })
  setPeriod()
  return () => {
    if (!shared.subscribers.delete(id)) return
    if (shared.subscribers.size > 0) {
      setPeriod()
      return
    }
    clearInterval(shared.timer)
    polls.delete(dir)
  }
}
