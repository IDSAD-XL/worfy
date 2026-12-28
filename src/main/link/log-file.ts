// The link's journal in a file (worfy-link ticket 36): every `[link]` line worfy prints also goes
// to <dataDir>/link/link.log, next to link/machine.json, on every Machine. When the owner's link
// broke after a change of address there was nothing to read afterwards; now there is.
//
// - What goes in: the lines console.log, info, warn and error print whose text starts with `[link]`,
//   each after the time it was written. The link's modules print through console (or a `warn`
//   option that defaults to it), so one place catches them all, src/main/index.ts's included.
// - Size: when the file would grow past `maxBytes` (1 MiB), it becomes link.log.1, the older ones
//   move up to link.log.<files>, and the oldest goes. At most (files + 1) · maxBytes in all, 4 MiB.
// - Secrets: no token and no pairing code is ever printed (ADR-0052, point 10), and the file
//   checks again: what looks like one is replaced before the line is written (redactSecrets).
// - A file that cannot be written, or a rotation that fails, never stops worfy (src/main/storage/rotating-file.ts,
//   which holds the size and the rotation too). Its warnings start with `[worfy]`, not `[link]`: they are not copied
//   back into the file.
import { format } from 'node:util'
import { teeConsole } from '../diagnostics/console-tee'
import { RotatingFile, type RotatingFileOptions } from '../storage/rotating-file'

export const LINK_LOG_FILE = 'link.log'

export interface LinkLogOptions extends Pick<RotatingFileOptions, 'dir' | 'maxBytes' | 'files' | 'rename'> {
  now?: () => number
}

/** A Machine id; left as it is, its digits and letters are no secret. */
const MACHINE_ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i

/**
 * The line with everything that may be a secret replaced, Machine ids left alone: a bearer token, a
 * run of 32 or more base64url characters (a device token is 43), and a standalone run of exactly
 * six digits (a pairing code). shortcut: a six-digit number that is no code (a byte count, a pid)
 * is replaced too; when a `[link]` line needs one, mark codes at their source instead.
 */
export function redactSecrets(line: string): string {
  return line
    .split(MACHINE_ID)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
            .replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g, '[redacted]')
            .replace(/(?<!\d)\d{6}(?!\d)/g, '[code]'),
    )
    .join('')
}

export class LinkLogFile {
  private readonly file: RotatingFile
  private readonly now: () => number

  constructor({ now = Date.now, ...options }: LinkLogOptions) {
    this.file = new RotatingFile({ ...options, file: LINK_LOG_FILE, what: 'the link journal' })
    this.now = now
  }

  get path(): string {
    return this.file.path
  }

  /** Appends one line, with its time, rotating first when it would not fit. */
  write(message: string): void {
    this.file.append(`${new Date(this.now()).toISOString()} ${redactSecrets(message.replace(/\r?\n/g, ' | '))}\n`)
  }
}

/**
 * Copies every `[link]` line printed through console into `log`, the console still printing it.
 * Returns the undo (stopLink calls it, service.ts): the copying stops, and each console method gets its own function
 * back, whichever order the copies of console are undone in (src/main/diagnostics/console-tee.ts).
 */
export function teeLinkConsole(log: Pick<LinkLogFile, 'write'>): () => void {
  return teeConsole(['log', 'info', 'warn', 'error'], (_method, args) => {
    if (typeof args[0] === 'string' && args[0].startsWith('[link]')) log.write(format(...args))
  })
}
