// worfy's own log (worfy-insights ticket 01): what went wrong, when and in which build, in one file a person can send to
// the developer. <data folder>/diagnostics/app.log, which Settings → Diagnostics → «Open log folder» opens. Nothing here
// goes over the network.
//
// The form of a record, which the daily report reads (worfy-insights ticket 02):
//
//   2026-12-28T09:15:02.113Z 3522 error [update] the build of 71e3506 failed Error: spawn ENOENT
//         at ChildProcess._handle.onexit (node:internal/child_process:285:19)
//
//   <ISO time> <build> <level> <text>. The build is its number, `-` without one. The text begins with its label in
//   square brackets; each of its further lines begins with two spaces, so no text can look like another record.
//
// What goes in:
// - `warn` and `error`: a console.warn or console.error of main whose first argument begins with `[label]`. A line
//   without a label may be the text of another program: it is only counted, and the count is written once an hour and at
//   the quit, `[app-log] unlabelled: <n>`.
// - `uncaught`: an uncaught exception and an unhandled rejection of main, label `main-uncaught` (uncaught-log.ts).
// - `window`: an error of a window, label `window` (src/renderer/diagnostics/window-errors.ts), at most 20 a minute from
//   one window; the rest are counted into one line.
//
// What never goes in: a secret redactSecrets knows (src/shared/terminal-ai/redact.ts), and in a `[link]` line what the
// link journal hides; an object printed whole, which may hold an environment or a prompt — an Error gives its stack and
// its causes, nothing of its other fields; the arguments of a command that failed; the piece of a text that JSON.parse
// quotes; the user, the password, the query and the fragment of a URL, where sign-in links and signed links carry their
// key. Paths and names of Projects do go in: the file stays on this Machine.
//
// Size, rights and a file that cannot be written: src/main/storage/rotating-file.ts. A line printed while a record is
// being written, the log's own warning too, goes to the console only: the log never writes about itself in a circle.
import { basename } from 'node:path'
import { format, stripVTControlCharacters, types } from 'node:util'
import { z } from 'zod'
import type { WindowError } from '../../shared/ipc/diagnostics'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { buildLabel } from '../build-number'
import { redactSecrets as redactLinkSecrets } from '../link/log-file'
import { RotatingFile, type RotatingFileOptions } from '../storage/rotating-file'
import { teeConsole } from './console-tee'
import { reportUncaught, type UncaughtEvents } from './uncaught-log'

export const APP_LOG_FILE = 'app.log'
export const APP_LOG_LEVELS = ['warn', 'error', 'uncaught', 'window'] as const

/** The most lines and characters of the text of one record. */
export const APP_LOG_TEXT_LINES = 30
export const APP_LOG_TEXT_CHARS = 8_000

/** How many errors a minute one window may write; the rest are counted. */
export const WINDOW_ERRORS_A_MINUTE = 20

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

const LABEL = String.raw`[A-Za-z][A-Za-z0-9_-]{0,39}`

/** One record of app.log, as the file holds it and as onAppLogRecord gives it: cleaned and cut. */
export const appLogRecordSchema = z.strictObject({
  /** When it was written, ms since the epoch. */
  at: z.number().int().nonnegative(),
  /** The build number, or `-` for a build without one. */
  build: z.string().regex(/^(?:-|\d{1,9})$/),
  level: z.enum(APP_LOG_LEVELS),
  /** The word in the brackets the text begins with. */
  label: z.string().regex(new RegExp(`^${LABEL}$`)),
  /** The text with its label, its lines separated by \n, without the two spaces the file puts before the further ones. */
  text: z.string().min(1).max(APP_LOG_TEXT_CHARS),
})
export type AppLogRecord = z.infer<typeof appLogRecordSchema>
export type AppLogLevel = AppLogRecord['level']

/** The lines of a record in the file, without the last newline. */
export function appLogLines(record: AppLogRecord): string {
  return `${new Date(record.at).toISOString()} ${record.build} ${record.level} ${record.text.replaceAll('\n', '\n  ')}`
}

const HEAD = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) (\S+) (\S+) ([^\n]*)$/

/** The records of a text of app.log, in its order; a line that is none (what a rotation or a crash cut) is left out. */
export function parseAppLog(text: string): AppLogRecord[] {
  const read: (Omit<AppLogRecord, 'text'> & { lines: string[] })[] = []
  let last: string[] | null = null
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('  ')) {
      last?.push(line.slice(2))
      continue
    }
    last = null
    const [, time = '', build = '', level = '', first = ''] = HEAD.exec(line) ?? []
    const label = labelOf(first)
    if (label === null) continue
    last = [first]
    read.push({ at: Date.parse(time), build, level: level as AppLogLevel, label, lines: last })
  }
  return read.flatMap(({ lines, ...head }) => {
    const record = appLogRecordSchema.safeParse({ ...head, text: lines.join('\n') })
    return record.success ? [record.data] : []
  })
}

const LABELLED = new RegExp(String.raw`^\[(${LABEL})\]`)

/** The label a text begins with; null for a text without one. */
function labelOf(text: string): string | null {
  return LABELLED.exec(text)?.[1] ?? null
}

const COMMAND_FAILED = 'Command failed: '
/** Follows COMMAND_FAILED where errorText has cut the command itself; a control character, so no record keeps it. */
const COMMAND_CUT = '\0'

/** An error as the log shows it: its stack, or its name and message, then those of its causes; none of its other fields. */
function errorText(error: Error, depth = 0): string {
  // Anything may be assigned to the message of an error.
  const message = String(error.message)
  let text = typeof error.stack === 'string' && error.stack !== '' ? error.stack : `${error.name}: ${message}`
  if (message.startsWith(COMMAND_FAILED)) {
    // node:child_process puts the whole command line, of any number of lines, before what the command said.
    const said = String((error as { stderr?: unknown }).stderr ?? '')
    const command = message.slice(COMMAND_FAILED.length, said !== '' && message.endsWith(said) ? -said.length : undefined)
    text = text.replace(COMMAND_FAILED + command, () => `${COMMAND_FAILED}${COMMAND_CUT}${commandName(command)}\n`)
  }
  if (error.cause === undefined || depth === 3) return text
  return `${text}\nCaused by: ${types.isNativeError(error.cause) ? errorText(error.cause, depth + 1) : String(plain(error.cause))}`
}

/** `git worktree …` of a command line: the program without its folder and its subcommand, none of the other arguments. */
function commandName(command: string): string {
  const [program = '', next = '', more = ''] = command.trim().split(/\s+/, 3)
  const subcommand = /^[a-z][a-z-]{0,19}$/.test(next)
  return [basename(program), ...(subcommand ? [next] : []), ...(more !== '' || (next !== '' && !subcommand) ? ['…'] : [])].join(' ')
}

/** A value of a console call as the log prints it: an object only as its kind, since it may hold anything. */
function plain(value: unknown): unknown {
  if (types.isNativeError(value) || value instanceof Error) return errorText(value)
  if (typeof value === 'function') return '(function)'
  return typeof value === 'object' && value !== null ? (Array.isArray(value) ? '(array)' : '(object)') : value
}

/**
 * How much of a text is searched for secrets: more than a record keeps, so a secret the record's limit cuts is still seen
 * whole. No more: the time redactSecrets takes grows with the square of a text without a space.
 */
const READ_CHARS = APP_LOG_TEXT_CHARS + 2_000

/**
 * The message of a failed command that came without its error (errorText has the error itself): a printed message, a
 * rejection, an error of a window. Nothing says where the command, of any number of lines, ends and what it said begins,
 * so both go, up to the first line of the stack.
 */
const COMMAND_TEXT = new RegExp(String.raw`(\b${COMMAND_FAILED})(?!${COMMAND_CUT})([\s\S]*?)(?=\n {4}at [^\n]*:\d+\)?(?:\n|$)|$)`, 'g')

const URLS = /([a-z][a-z0-9+.-]{0,19}:\/\/)([^\s"<>]+)/gi

/**
 * What follows `scheme://` without the user, the password, the query and the fragment. The line and the column a stack
 * puts after a URL stay, with the bracket or the full stop behind it.
 */
function address(rest: string): string {
  const place = rest.replace(/^(?:[^/?#:@]*:[^/]*@|[^/?#]*@)/, '')
  const cut = place.search(/[?#]/)
  return cut === -1 ? place : `${place.slice(0, cut)}?…${/(?::\d{1,7}:\d{1,7})?[)\]'`,.;:]{0,3}$/.exec(place.slice(cut))![0]}`
}

/** `text` as a record holds it: no control characters, no secret, no text of others the known messages quote, cut to size. */
function cleaned(text: string, label: string): string {
  let clean = stripVTControlCharacters(text.slice(0, READ_CHARS))
    .replace(/\r\n?/g, '\n')
    .replace(COMMAND_TEXT, (_match, head: string, command: string) => head + commandName(command))
    .replace(/[^\P{Cc}\t\n]/gu, '')
    // `Unexpected token 'W', "Write the "... is not valid JSON`: V8 quotes the text it could not read.
    .replace(/(?:\.\.\.)?"[\s\S]{0,80}?"(?:\.\.\.)? is not valid JSON/g, 'the text is not valid JSON')
    .replace(URLS, (_match, scheme: string, rest: string) => scheme + address(rest))
  clean = redactSecrets(clean)
  if (label === 'link') clean = redactLinkSecrets(clean)
  return clean.split('\n', APP_LOG_TEXT_LINES).join('\n').slice(0, APP_LOG_TEXT_CHARS).trimEnd()
}

const listeners = new Set<(record: AppLogRecord) => void>()

/** Calls `listener` with each record right after it is written, also when the file cannot be written. Answers the undo. */
export function onAppLogRecord(listener: (record: AppLogRecord) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export interface AppLogOptions extends Pick<RotatingFileOptions, 'dir' | 'maxBytes' | 'files' | 'rename'> {
  now?: () => number
  /** The build of each record; buildLabel() by default. */
  build?: string
}

export class AppLog {
  private readonly file: RotatingFile
  private readonly now: () => number
  private readonly build: string
  private readonly windows = new Map<number, { errors: number; timer: NodeJS.Timeout }>()
  private unlabelled = 0
  private writing = false

  constructor({ now = Date.now, build = buildLabel(), ...options }: AppLogOptions) {
    this.file = new RotatingFile({ ...options, file: APP_LOG_FILE, what: "worfy's log" })
    this.now = now
    this.build = build
  }

  get path(): string {
    return this.file.path
  }

  /** A call of console.warn or console.error: a labelled one is written, any other counted. */
  print(level: 'warn' | 'error', args: unknown[]): void {
    const label = typeof args[0] === 'string' ? labelOf(args[0]) : null
    if (label === null) this.unlabelled += 1
    else this.write(level, label, () => format(...args.map(plain)))
  }

  /** What main did not catch: an exception, or the text of a rejection. */
  uncaught(origin: string, what: unknown): void {
    this.write('uncaught', 'main-uncaught', () => `[main-uncaught] ${origin}: ${String(plain(what))}`)
  }

  /** An error of the window `from` (the id of its webContents). */
  windowError({ kind, message, stack, component }: WindowError, from: number): void {
    let seen = this.windows.get(from)
    if (seen === undefined) {
      seen = { errors: 0, timer: setTimeout(() => this.endMinute(from), MINUTE_MS) }
      seen.timer.unref()
      this.windows.set(from, seen)
    }
    seen.errors += 1
    if (seen.errors > WINDOW_ERRORS_A_MINUTE) return
    const where = component === undefined ? '' : ` in ${component}`
    // The stack of Chromium begins with the name and the message.
    const what = stack === '' ? message : stack.startsWith(message) ? stack : `${message}\n${stack}`
    this.write('window', 'window', () => `[window] ${kind}${where}: ${what}`)
  }

  /** Writes what is only counted so far: the lines without a label, and the errors of windows over their limit. */
  flush(): void {
    for (const from of [...this.windows.keys()]) this.endMinute(from)
    if (this.unlabelled === 0) return
    const count = this.unlabelled
    this.unlabelled = 0
    this.write('warn', 'app-log', () => `[app-log] unlabelled: ${count}`)
  }

  private endMinute(from: number): void {
    const seen = this.windows.get(from)
    if (seen === undefined) return
    clearTimeout(seen.timer)
    this.windows.delete(from)
    const more = seen.errors - WINDOW_ERRORS_A_MINUTE
    if (more > 0) this.write('window', 'window', () => `[window] ${more} more errors`)
  }

  /** Writes one record at once and tells the listeners. Never throws: its callers print, or are at the end of main. */
  private write(level: AppLogLevel, label: string, text: () => string): void {
    if (this.writing) return
    this.writing = true
    try {
      const record: AppLogRecord = { at: this.now(), build: this.build, level, label, text: cleaned(text(), label) }
      this.file.append(`${appLogLines(record)}\n`)
      for (const listener of listeners) {
        try {
          listener(record)
        } catch (error) {
          console.error('[app-log] a listener of the log failed', error)
        }
      }
    } catch (error) {
      console.error(`[app-log] a [${label}] record could not be written`, error)
    } finally {
      this.writing = false
    }
  }
}

let opened: AppLog | undefined

export interface OpenAppLogOptions extends AppLogOptions {
  /** Where uncaught exceptions and rejections come from; `process` by default. */
  source?: UncaughtEvents
}

/**
 * Starts the log: from here on it takes the lines of console and what main does not catch. Reads and creates nothing
 * until the first record. `flush` belongs to the quit (src/main/index.ts), and the log goes on after it; `close` ends it.
 */
export function openAppLog({ source = process, ...options }: OpenAppLogOptions): { log: AppLog; close: () => void } {
  const log = new AppLog(options)
  const stops = [
    teeConsole(['warn', 'error'], (method, args) => log.print(method === 'warn' ? 'warn' : 'error', args)),
    reportUncaught(source, (origin, what) => log.uncaught(origin, what)),
  ]
  const hourly = setInterval(() => log.flush(), HOUR_MS)
  hourly.unref()
  opened = log
  return {
    log,
    close: () => {
      clearInterval(hourly)
      log.flush()
      for (const stop of stops) stop()
      if (opened === log) opened = undefined
    },
  }
}

/** Writes an error of a window into the log that is open; nothing where none is (tests of the channels). */
export function logWindowError(error: WindowError, from: number): void {
  opened?.windowError(error, from)
}
