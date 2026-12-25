// What layout.json and viewports.json do after a write that failed (worfy-polish ticket 464): the write is tried again by
// itself after a growing pause, and a person is told why it failed.

/**
 * The pause before a failed write is tried again: doubled each time, up to the longest. The same as for the end of a
 * scheduled run that could not be written (src/main/schedules/run.ts).
 */
export const SAVE_RETRY_MS = 5_000
export const SAVE_RETRY_MAX_MS = 10 * 60_000

/** The next try of one file's failed write. */
export class SaveRetry {
  private timer: ReturnType<typeof setTimeout> | undefined
  private pause = SAVE_RETRY_MS

  constructor(private readonly again: () => void) {}

  /** A write failed. A try that is already set stays: a write in between (an edit) neither moves it nor makes the pause longer. */
  failed(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      this.pause = Math.min(this.pause * 2, SAVE_RETRY_MAX_MS)
      this.again()
    }, this.pause)
  }

  /** The file is written, or nobody needs it any more: no further try, and the next failure starts from the first pause. */
  stop(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.pause = SAVE_RETRY_MS
  }
}

/** Why a write failed, in the words of a person. Never the error's own text: that names the file by its path. */
export function saveFailure(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code
  switch (code) {
    case 'ENOSPC':
      return 'the disk is full'
    case 'EDQUOT':
      return 'the disk quota is used up'
    case 'EROFS':
      return 'the disk is read-only'
    // Windows answers these for a file another program holds open, too.
    case 'EACCES':
    case 'EPERM':
      return 'worfy may not write its file, or another program holds it open'
    case 'EBUSY':
      return 'another program holds its file open'
    default:
      return typeof code === 'string' ? `the system answered ${code}` : 'worfy could not write its file'
  }
}
