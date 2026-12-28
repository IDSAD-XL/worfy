// The limit of silence of one answer of the Chat (worfy-polish ticket 558): the answer is closed once nothing went on in it
// for that long, however long it works. It covers every Claude Code the answer starts, and each start.
//
// The time is counted by looks, not by the clock: a Mac that slept did not keep the answer silent, so the time asleep
// does not count. While a question of Claude Code is open the answer waits for the person, and the count stays at nothing. A
// card with Accept is no such wait: the call that showed it is over at once, and Claude Code goes on.

/** Why a signal closed a Claude Code (lane.ts): it was silent too long. Any other reason: its caller dropped it. */
export const SILENT = 'silent'

/** How many looks make the limit. */
const LOOKS = 15

export class SilenceLimit {
  private readonly late = new AbortController()
  private readonly timer: ReturnType<typeof setInterval>
  private quiet = 0

  constructor(
    limitMs: number,
    /** Whether the answer waits for the person now. */
    private readonly waits: () => boolean,
    onLate: () => void,
  ) {
    this.timer = setInterval(() => {
      this.quiet = this.waits() ? 0 : this.quiet + 1
      if (this.quiet < LOOKS) return
      this.end()
      onLate()
      this.late.abort(SILENT)
    }, limitMs / LOOKS)
  }

  /** Aborted with SILENT once the limit is reached. */
  get signal(): AbortSignal {
    return this.late.signal
  }

  /** Something went on: a message of Claude Code that is more than a sign of life. */
  step(message: Readonly<Record<string, unknown>>): void {
    // A tool that runs on tells so every few seconds.
    if (message.type !== 'tool_progress') this.quiet = 0
  }

  /** The answer ended. */
  end(): void {
    clearInterval(this.timer)
  }
}
