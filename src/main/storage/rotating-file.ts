// A log file that never grows past its limit (worfy-link ticket 36, shared since worfy-insights ticket 01): the link
// journal (src/main/link/log-file.ts), worfy's own log (src/main/diagnostics/app-log.ts) and the logs of blocks and long
// frames (src/main/perf/watchdog.ts) are written through it.
//
// - Size: when the file would grow past `maxBytes` (1 MiB), it becomes <file>.1, the older ones move up to
//   <file>.<files>, and the oldest goes. At most (files + 1) · maxBytes in all, 4 MiB by default.
// - Nothing is created before the first line. The file is this user's only (0600).
// - A file that cannot be written never stops worfy: it is said once on the console and nothing more is written. A
//   rotation that fails (on Windows a rename meets EBUSY or EPERM while another program holds the file) is said once
//   too, and the lines go on into the same file; the next line that does not fit tries the rotation again. However often
//   it fails, it takes no more than the oldest file: the current one is set aside, as <file>.next, before an old one is
//   touched, and the old ones move only as far as there is no free number.
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { removeFile } from './remove'

export interface RotatingFileOptions {
  dir: string
  /** The name of the file in `dir`. */
  file: string
  /** What the file is, for the two warnings: `the link journal`. */
  what: string
  /** The size at which the file rotates; 1 MiB by default. */
  maxBytes?: number
  /** How many rotated files are kept; 3 by default. */
  files?: number
  /** Renames a file while rotating; fs.renameSync by default (a test makes it fail). */
  rename?: (from: string, to: string) => void
}

export class RotatingFile {
  readonly path: string
  private readonly maxBytes: number
  private readonly files: number
  private readonly rename: (from: string, to: string) => void
  private size: number | undefined
  private broken = false
  private rotationFailed = false

  constructor(private readonly options: RotatingFileOptions) {
    this.path = join(options.dir, options.file)
    this.maxBytes = options.maxBytes ?? 1024 * 1024
    this.files = options.files ?? 3
    this.rename = options.rename ?? renameSync
  }

  /** Appends `text` as it is, its newline included, rotating first when it would not fit. */
  append(text: string): void {
    if (this.broken) return
    const bytes = Buffer.byteLength(text)
    try {
      if (this.size === undefined) {
        mkdirSync(this.options.dir, { recursive: true })
        this.size = sizeOf(this.path) ?? 0
      }
      if (this.size > 0 && this.size + bytes > this.maxBytes) this.tryRotate()
      appendFileSync(this.path, text, { mode: 0o600 })
      this.size += bytes
    } catch (error) {
      // Set first: the warning below goes through the copies of console, which must find the file stopped.
      this.broken = true
      console.warn(`[worfy] ${this.options.what} ${this.path} cannot be written, it stops: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Rotates; when a rename fails, says so once and leaves the line to the current file. */
  private tryRotate(): void {
    try {
      this.rotate()
      this.rotationFailed = false
    } catch (error) {
      this.size = sizeOf(this.path) ?? 0
      if (this.rotationFailed) return
      this.rotationFailed = true
      console.warn(`[worfy] ${this.options.what} ${this.path} could not rotate, it goes on in the same file: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private rotate(): void {
    const aside = `${this.path}.next`
    // A file set aside whose rotation did not end: worfy stopped in the middle, or it could not be put back.
    if (sizeOf(aside) !== undefined) this.keep(aside)
    this.rename(this.path, aside)
    try {
      this.keep(aside)
    } catch (error) {
      try {
        this.rename(aside, this.path)
      } catch {
        // It stays aside, for the next rotation.
      }
      throw error
    }
    this.size = 0
  }

  /** Makes `aside` the newest of the old files. */
  private keep(aside: string): void {
    const old = (index: number): string => `${this.path}.${index}`
    let free = 1
    while (free < this.files && sizeOf(old(free)) !== undefined) free += 1
    removeFile(old(free))
    for (let index = free - 1; index >= 1; index -= 1) this.rename(old(index), old(index + 1))
    this.rename(aside, old(1))
  }
}

/** The size of a file; undefined when it is not there. */
function sizeOf(path: string): number | undefined {
  try {
    return statSync(path).size
  } catch {
    return undefined
  }
}
