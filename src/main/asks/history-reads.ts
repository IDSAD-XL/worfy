// Reads of histories that each start a process, as those of Codex do (worfy-live-blocks ticket 07): one at a time for each
// history, and a few at a time for all of them. A Session that asks five rounds in a row, or a window that opens and wants
// the Asks of every live Session, would else start as many app-servers at once.

interface Read<T> {
  begun: boolean
  /** The latest caller's: the Session of an earlier one may have ended meanwhile. */
  start: () => Promise<T>
  result: Promise<T>
}

export class HistoryReads<T> {
  private free: number
  private readonly waiting: (() => void)[] = []
  /** The last read asked of each history, until it ends. */
  private readonly last = new Map<string, Read<T>>()

  constructor(atOnce: number) {
    this.free = atOnce
  }

  /**
   * What `start` gives of the history `key`, from a read that begins after this call: whoever asks while one goes on shares
   * the one after it.
   */
  read(key: string, start: () => Promise<T>): Promise<T> {
    const last = this.last.get(key)
    if (last !== undefined && !last.begun) {
      last.start = start
      return last.result
    }
    const run = async (): Promise<T> => {
      await last?.result.catch(() => undefined)
      if (this.free > 0) this.free -= 1
      else await new Promise<void>((resolve) => this.waiting.push(resolve))
      read.begun = true
      try {
        return await read.start()
      } finally {
        // The place goes to the next in line, if any.
        const next = this.waiting.shift()
        if (next === undefined) this.free += 1
        else next()
        if (this.last.get(key) === read) this.last.delete(key)
      }
    }
    const read: Read<T> = { begun: false, start, result: Promise.resolve().then(run) }
    this.last.set(key, read)
    return read.result
  }
}
