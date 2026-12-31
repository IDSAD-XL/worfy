// Reading and writing worfy's own JSON state files (ADR 0005). The stores added from ticket 04
// onward go through this module, so they share the same three rules:
//
// - what is read is parsed with a zod schema, and the caller gets the parsed value, never the raw
//   JSON. Keys the schema does not declare are dropped, unless the schema is loose: the stores whose
//   files a newer build may have written keep them and write them back (getting-started.json,
//   limits.json, link/settings.json; worfy-polish ticket 63);
// - a write goes to a temporary file in the same directory and is renamed over the target, so a
//   crash mid-write leaves either the old file or the new one, never half of one. On Windows a
//   target another program holds open is waited for, half a second at most;
// - a file that cannot be parsed or does not match its schema is not overwritten: it is renamed to
//   `<name>.unreadable-<time>` and the caller starts from an empty state. The user keeps the data
//   to inspect or restore by hand, and the app still starts.
//
// One older store has not moved here yet: src/main/window.ts (ticket 03) reads and writes
// window-state.json itself, with no set-aside of an unreadable file.
//
// The calls are synchronous on purpose: the files are small, the main process reads them on
// startup and on user actions, and a window position has to be saved inside a 'close' handler.
// A synchronous read-modify-write also cannot interleave with another one in the same process.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { parseJsonText } from './json-text'
import { moveWhenFree } from './move'
import { removeFile, sleep } from './remove'

export interface ReadOptions {
  /** Clock for the set-aside file name; tests pass a fixed one. */
  now?: () => Date
  /** The text is read again a few times while the system refuses it (readAgain); the set-aside is not repeated with it. */
  again?: boolean
  /** Waits between two tries of the set-aside (moveWhenFree). */
  wait?: (ms: number) => void
}

export interface WriteOptions {
  /**
   * Writes the JSON on one line. For a value whose limit counts its compact form: indentation grows with depth, and a
   * deeply nested value would take hundreds of times its size on disk. Without it the file is indented by two spaces.
   */
  compact?: boolean
  /** The permissions of the file, as 0o600 for one that only its user may read; those of the system by default. Windows has none. */
  mode?: number
  /** Moves the temporary file over the target; by default moveWhenFree (move.ts), which waits out a target busy on Windows. */
  rename?: (from: string, to: string) => void
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** `2026-10-05T07:08:09.010Z` → `2026-10-05T07-08-09-010Z`: no colons, sorts by time. */
function fileTime(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-')
}

/** The names `file` was set aside under, unreadable, the last one first; none lie beside a file that always read. */
export function setAsidesOf(file: string): string[] {
  let names: string[]
  try {
    names = readdirSync(dirname(file))
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
  const prefix = `${basename(file)}.unreadable-`
  return names.filter((name) => name.startsWith(prefix)).sort().reverse()
}

/** When `file` was last set aside, in ms since the epoch: -Infinity when it never was, Infinity for a name that does not tell. */
export function lastSetAside(file: string): number {
  const last = setAsidesOf(file)[0]
  if (last === undefined) return -Infinity
  // As fileTime wrote it, maybe with the number of asideName behind it.
  const [, day, hour, minute, second, milli] = /\.unreadable-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/u.exec(last) ?? []
  const at = Date.parse(`${day}T${hour}:${minute}:${second}.${milli}Z`)
  return Number.isNaN(at) ? Infinity : at
}

/** The pauses before each further try of readAgain, in ms: 150 in all, for main stands still meanwhile. */
const AGAIN_MS = [10, 20, 40, 80]

/**
 * Whether the system refused a file (EBUSY, EPERM, EMFILE), which may pass; an error about what stands in it has no code.
 * Such a refusal may be the `cause` of an error in other words, as of the secrets files (src/main/link/secrets.ts).
 */
export const refusedBySystem = (error: unknown): boolean => error instanceof Error && (('code' in error && typeof error.code === 'string' && !isMissing(error)) || refusedBySystem(error.cause))

/**
 * What `read` gives, tried again a few times with short pauses while the system refuses a file: on Windows an antivirus
 * or the indexer holds one for a moment. For a read whose failure stops work (worfy-polish ticket 427). Any other error,
 * and a refusal that lasts, throws. `wait: false`: tried again as often, with no pause.
 */
export function readAgain<T>(read: () => T, { wait = true }: { wait?: boolean } = {}): T {
  for (const pause of AGAIN_MS) {
    try {
      return read()
    } catch (error) {
      if (!refusedBySystem(error)) throw error
      if (wait) sleep(pause)
    }
  }
  return read()
}

/** A name for `file` set aside as unreadable that is not taken yet. */
function asideName(file: string, now: Date): string {
  const base = `${file}.unreadable-${fileTime(now)}`
  let target = base
  for (let n = 1; existsSync(target); n++) target = `${base}-${n}`
  return target
}

/** Renames an unreadable file next to itself; returns its new name. readJsonFile does it itself, but for a file the system refuses to read. */
export function setAside(file: string, now: Date, wait?: (ms: number) => void): string {
  const target = asideName(file, now)
  moveWhenFree(file, target, wait === undefined ? {} : { wait })
  return target
}

/** Keeps a copy of `file` as if it was set aside: a part of it cannot be read, and the next write would lose it. Answers the copy's name. */
export function copyAside(file: string): string {
  const target = asideName(file, new Date())
  copyFileSync(file, target)
  return basename(target)
}

/**
 * Reads `file` and parses it with `schema`. Returns undefined when the file does not exist, and
 * also when it was unreadable, after setting it aside. Other I/O errors (no permission) throw.
 */
export function readJsonFile<S extends z.ZodType>(file: string, schema: S, options: ReadOptions = {}): z.output<S> | undefined {
  const read = (): string => readFileSync(file, 'utf8')
  let text: string
  try {
    text = options.again === true ? readAgain(read) : read()
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }

  // The parse error itself is not logged: it quotes the text around the place, and the file may hold a prompt.
  let problem = 'not valid JSON'
  let value: unknown
  let json = false
  try {
    value = parseJsonText(text)
    json = true
  } catch {
    // Set aside below.
  }
  if (json) {
    try {
      const parsed = schema.safeParse(value)
      if (parsed.success) return parsed.data
      problem = z.prettifyError(parsed.error)
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error)
    }
  }

  const movedTo = setAside(file, (options.now ?? (() => new Date()))(), options.wait)
  console.warn(`worfy: ${file} could not be read and was moved to ${basename(movedTo)}; starting from an empty state\n${problem}`)
  return undefined
}

let temporaryCounter = 0

/**
 * Parses `value` with `schema` and writes the result to `file` atomically, creating its
 * directory. A value outside the schema throws before anything is written.
 */
export function writeJsonFile<S extends z.ZodType>(file: string, schema: S, value: z.input<S>, options: WriteOptions = {}): void {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new Error(`refusing to write ${file}: the value does not match its schema\n${z.prettifyError(parsed.error)}`)
  }

  const directory = dirname(file)
  mkdirSync(directory, { recursive: true })
  // Same directory as the target, so the rename never crosses a file system.
  const temporary = join(directory, `.${basename(file)}.${process.pid}.${temporaryCounter++}.tmp`)
  try {
    writeFileSync(temporary, `${JSON.stringify(parsed.data, null, options.compact ? undefined : 2)}\n`, options.mode === undefined ? {} : { mode: options.mode })
    const rename = options.rename ?? moveWhenFree
    rename(temporary, file)
  } catch (error) {
    removeFile(temporary)
    throw error
  }
}
