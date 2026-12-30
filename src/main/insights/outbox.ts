// The Reports, and the Diagnoses made here (ticket 06), that wait to be sent (worfy-insights ticket 02; ADR-0005, Amendment
// 2026-12-28): <data folder>/insights/outbox/, one file `<day>-<id>.json` a day and one `<day>-<id>.diagnosis.json` for each
// Diagnosis, as it will go to the server but for the id of the installation, which is added when it is sent (./send.ts).
// Nothing here sends anything. At most OUTBOX_FILES files of the last OUTBOX_DAYS days; the oldest go first.
import { chmodSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { z } from 'zod'
import { outboxDiagnosisSchema, outboxReportSchema, REPORT_BYTES_MAX, type OutboxDiagnosis, type OutboxReport } from '../../shared/insights/schema'
import { writeJsonFile } from '../storage/json-file'
import { moveWhenFree } from '../storage/move'
import { removeFile } from '../storage/remove'

export const OUTBOX_FILES = 30
export const OUTBOX_DAYS = 14
/** What the sending adds: `"install":"<uuid>",`. */
const INSTALL_BYTES = 64
export const DAY_MS = 24 * 60 * 60_000

/** The day of a moment by UTC. */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10)

/** Writes a file of the insights folder: whole or not at all, and for the person alone to read (0600 in a 0700 folder). */
export function writePrivate<S extends z.ZodType>(folder: string, name: string, schema: S, value: z.input<S>): string {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const file = join(folder, name)
  writeJsonFile(file, schema, value, {
    compact: true,
    rename: (from, to) => {
      chmodSync(from, 0o600)
      moveWhenFree(from, to)
    },
  })
  return file
}

/** The same for a text that has to stay as it is, byte for byte. */
export function writePrivateText(folder: string, name: string, text: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const temporary = join(folder, `.${name}.${process.pid}.tmp`)
  try {
    writeFileSync(temporary, text, { mode: 0o600 })
    moveWhenFree(temporary, join(folder, name))
  } catch (error) {
    removeFile(temporary)
    throw error
  }
}

const bytesOf = (report: OutboxReport): number => Buffer.byteLength(JSON.stringify(report)) + INSTALL_BYTES

/** `report` within the size the server takes: first the lines of the log go, then the examples, then whole groups, each from the rarest error on. */
export function fitted(report: OutboxReport, max = REPORT_BYTES_MAX): OutboxReport {
  let errors = [...report.errors].sort((a, b) => b.count - a.count)
  const size = (): number => bytesOf({ ...report, errors })
  for (let index = errors.length - 1; index >= 0 && size() > max; index -= 1) {
    const group = { ...errors[index]! }
    delete group.context
    errors[index] = group
  }
  for (let index = errors.length - 1; index >= 0 && size() > max; index -= 1) errors[index] = { ...errors[index]!, examples: [] }
  while (errors.length > 0 && size() > max) errors = errors.slice(0, -1)
  return { ...report, errors }
}

const REPORT_FILE = /^(\d{4}-\d\d-\d\d)-[0-9a-f-]{36}(?:\.diagnosis)?\.json$/
export const isDiagnosis = (file: string): boolean => file.endsWith('.diagnosis.json')

/** The files that wait in `folder`, the newest first; none when the folder is not there. */
export function outboxFiles(folder: string): string[] {
  try {
    return readdirSync(folder).filter((name) => REPORT_FILE.test(name)).sort().reverse()
  } catch {
    return []
  }
}

/** Deletes the files that are too many or too old at `now`; any other file stays. */
export function pruneOutbox(folder: string, now: number): void {
  const oldest = dayOf(now - OUTBOX_DAYS * DAY_MS)
  outboxFiles(folder).forEach((name, index) => {
    if (index >= OUTBOX_FILES || name.slice(0, 10) < oldest) removeFile(join(folder, name))
  })
}

/** Writes a Report, made to fit, over an earlier one with its id. Throws when it does not pass the schema or the disk refuses. */
export function writeReport(folder: string, report: OutboxReport, now: number): string {
  const file = writePrivate(folder, `${report.day}-${report.id}.json`, outboxReportSchema, fitted(report))
  pruneOutbox(folder, now)
  return file
}

/** Writes a Diagnosis. Throws when it does not pass the schema or the disk refuses. */
export function writeDiagnosis(folder: string, diagnosis: OutboxDiagnosis, now: number): string {
  const file = writePrivate(folder, `${dayOf(now)}-${diagnosis.id}.diagnosis.json`, outboxDiagnosisSchema, diagnosis)
  pruneOutbox(folder, now)
  return file
}
