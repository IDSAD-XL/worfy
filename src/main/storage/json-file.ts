// Reading and writing worfy's own JSON state files (ADR 0005). The stores added from ticket 04
// onward go through this module, so they share the same three rules:
//
// - what is read is parsed with a zod schema, and the caller gets the parsed value, never the raw
//   JSON. Keys the schema does not declare are dropped, unless the schema is loose: the stores whose
//   files a newer build may have written keep them and write them back (getting-started.json,
//   limits.json, link/settings.json; worfy-polish ticket 63);
// - a write goes to a temporary file in the same directory and is renamed over the target, so a
//   crash mid-write leaves either the old file or the new one, never half of one;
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
import { copyFileSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { removeFile } from './remove'

export interface ReadOptions {
  /** Clock for the set-aside file name; tests pass a fixed one. */
  now?: () => Date
}

export interface WriteOptions {
  /**
   * Writes the JSON on one line. For a value whose limit counts its compact form: indentation grows with depth, and a
   * deeply nested value would take hundreds of times its size on disk. Without it the file is indented by two spaces.
   */
  compact?: boolean
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** `2026-10-05T07:08:09.010Z` → `2026-10-05T07-08-09-010Z`: no colons, sorts by time. */
function fileTime(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-')
}

/** The name of the last file `file` was set aside as, unreadable; null when none lies beside it. */
export function setAsideOf(file: string): string | null {
  let names: string[]
  try {
    names = readdirSync(dirname(file))
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
  const prefix = `${basename(file)}.unreadable-`
  return names.filter((name) => name.startsWith(prefix)).sort().at(-1) ?? null
}

/** A name for `file` set aside as unreadable that is not taken yet. */
function asideName(file: string, now: Date): string {
  const base = `${file}.unreadable-${fileTime(now)}`
  let target = base
  for (let n = 1; existsSync(target); n++) target = `${base}-${n}`
  return target
}

/** Renames an unreadable file next to itself; returns its new name. */
function setAside(file: string, now: Date): string {
  const target = asideName(file, now)
  renameSync(file, target)
  return target
}

/** Keeps a copy of `file` as if it was set aside: a part of it cannot be read, and the next write would lose it. */
export function copyAside(file: string): void {
  copyFileSync(file, asideName(file, new Date()))
}

/**
 * Reads `file` and parses it with `schema`. Returns undefined when the file does not exist, and
 * also when it was unreadable, after setting it aside. Other I/O errors (no permission) throw.
 */
export function readJsonFile<S extends z.ZodType>(file: string, schema: S, options: ReadOptions = {}): z.output<S> | undefined {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }

  // The parse error itself is not logged: it quotes the text around the place, and the file may hold a prompt.
  let problem = 'not valid JSON'
  let value: unknown
  let json = false
  try {
    value = JSON.parse(text)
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

  const movedTo = setAside(file, (options.now ?? (() => new Date()))())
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
    writeFileSync(temporary, `${JSON.stringify(parsed.data, null, options.compact ? undefined : 2)}\n`)
    renameSync(temporary, file)
  } catch (error) {
    removeFile(temporary)
    throw error
  }
}
