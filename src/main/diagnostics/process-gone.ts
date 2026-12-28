// The record of a process that ended. Electron sends `render-process-gone` when the process of a
// window ends and `child-process-gone` when a helper process (GPU, utility) does; without a record
// a crashed renderer is just an empty window. Each event becomes one JSON line appended to
// <data root>/logs/process-gone.jsonl:
//
//   {"time":"2026-10-10T12:00:00.000Z","build":"3522","process":"renderer","reason":"crashed","exitCode":11}
//   {"time":"…","build":"3522","process":"Utility","reason":"oom","exitCode":-1,"service":"network.mojom.NetworkService"}
//
// Only the time, the build (its number, `-` without one; lines from before worfy-insights ticket 01 have none), the kind
// of process, the reason and the exit code go in. The window's URL does
// not: in a packaged app it is a file:// path under the user's home folder, and nothing of a
// Session, no path and no token may reach this file. So the record is built field by field, and
// each text field is cut to a short word (plain()).
//
// The window is not reopened: this only records. A file over 256 KB is cut to its last 500 lines when worfy starts,
// through a temporary file and a rename; while worfy runs it only grows, a line of about 120 bytes per event.
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app as electronApp } from 'electron'
import { z } from 'zod'
import { buildLabel } from '../build-number'
import { dataRoot } from '../storage/paths'
import { removeFile } from '../storage/remove'

/** What Electron documents for the details of both events; read as unknown, since it goes to a file. */
type Details = { type?: unknown; reason?: unknown; exitCode?: unknown; serviceName?: unknown } | null | undefined

export interface ProcessGoneDeps {
  app: {
    on(event: 'render-process-gone', listener: (event: unknown, webContents: unknown, details: Details) => void): unknown
    on(event: 'child-process-gone', listener: (event: unknown, details: Details) => void): unknown
  }
  /** The file the lines go to; asked for at the install, to trim it, and on every event. Installing creates nothing. */
  file: () => string
  now: () => Date
}

const defaults = (): ProcessGoneDeps => ({ app: electronApp, file: () => processGoneLogPath(), now: () => new Date() })

/** logs/process-gone.jsonl in worfy's data folder; scripts/hang-sample.mjs writes next to it. */
export function processGoneLogPath(root: string = dataRoot()): string {
  return join(root, 'logs', 'process-gone.jsonl')
}

/** Over this size the file is cut at the start of worfy to its last KEPT_LINES lines. */
export const PROCESS_GONE_MAX_BYTES = 256 * 1024
export const PROCESS_GONE_KEPT_LINES = 500

const processGoneSchema = z.object({
  time: z.string(),
  /** Missing in the lines written before the build was recorded. */
  build: z.string().optional(),
  process: z.string(),
  reason: z.string(),
  exitCode: z.number().int().nullable(),
  service: z.string().optional(),
})
export type ProcessGone = z.infer<typeof processGoneSchema>

/** The record of a line of the file; null for a line that is none (one cut off by a crash). */
export function parseProcessGoneLine(line: string): ProcessGone | null {
  try {
    return processGoneSchema.safeParse(JSON.parse(line)).data ?? null
  } catch {
    return null
  }
}

/** Cuts a file over the limit to its last lines; a file that cannot be cut stays as it is, said on the console. */
function trim(path: string): void {
  const part = `${path}.part`
  try {
    if ((statSync(path, { throwIfNoEntry: false })?.size ?? 0) <= PROCESS_GONE_MAX_BYTES) return
    const lines = readFileSync(path, 'utf8').split('\n').filter((line) => line !== '')
    writeFileSync(part, `${lines.slice(-PROCESS_GONE_KEPT_LINES).join('\n')}\n`)
    renameSync(part, path)
  } catch (error) {
    console.error(`[worfy] the record of ended processes could not be cut to its last lines: ${error instanceof Error ? error.message : String(error)}`)
    try {
      removeFile(part)
    } catch {
      // The next start writes over it.
    }
  }
}

const MAX_WORD = 80

/**
 * A value of Electron's fixed vocabulary (`crashed`, `GPU`, `network.mojom.NetworkService`) as it
 * is; anything else loses what a path, a URL or a line of text needs — separators and line breaks
 * become `?` — and is cut to 80 characters. Not a string at all: `unknown`.
 */
function plain(value: unknown): string {
  if (typeof value !== 'string') return 'unknown'
  return value.replace(/[^A-Za-z0-9 ._-]/g, '?').slice(0, MAX_WORD)
}

function record(time: Date, process: string, details: Details): string {
  const exitCode = details?.exitCode
  return JSON.stringify({
    time: time.toISOString(),
    build: buildLabel(),
    process,
    reason: plain(details?.reason),
    exitCode: Number.isInteger(exitCode) ? exitCode : null,
    ...(typeof details?.serviceName === 'string' ? { service: plain(details.serviceName) } : {}),
  })
}

/** Trims the file, then subscribes to both events. A line that cannot be written goes to console.error; nothing is thrown into Electron. */
export function installProcessGone(deps: ProcessGoneDeps = defaults()): void {
  const { app, file, now } = deps
  trim(file())
  const write = (process: string, details: Details): void => {
    let line = ''
    try {
      line = record(now(), process, details)
      const path = file()
      mkdirSync(dirname(path), { recursive: true })
      appendFileSync(path, `${line}\n`)
    } catch (error) {
      console.error(`[worfy] could not record a process that ended (${line}): ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  app.on('render-process-gone', (_event, _webContents, details) => write('renderer', details))
  app.on('child-process-gone', (_event, details) => write(plain(details?.type), details))
}
