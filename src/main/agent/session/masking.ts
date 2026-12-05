// Masking in Session.send (worfy-prompt-privacy ticket 03): the one point every text worfy gives an agent passes —
// the input field, a Card, Autopilot, the Orchestrator, Link, attachments — for Claude Code and Codex alike. The
// text is masked by the Project's settings (ticket 05) with the engine of ticket 01 (src/shared/masking/engine.ts);
// the table of the Session lives in the Masking store of ticket 04 (src/main/masking/store.ts), the app's one
// instance. A text already masked passes as it is: a placeholder is never masked again, and a value keeps its
// placeholder for the whole Session.
//
// - The table is keyed by the Vendor's id of the Session. Until the Session knows it (a resumed Session before its
//   `init`, a Codex thread before Codex names it), the table waits in memory; once the id is known, or changes, the
//   table is saved under it (rekey). A key left behind has no history and is pruned (pruneWithoutHistory).
// - Identifiers worfy writes itself are not masked (advisor's decision 3): the Session's cwd, the name of the slash
//   command a message starts with, and what its senders name (keepUnmasked: Epic, Ticket and branch names, the
//   Project's path). The text is masked as a whole first, and a value found entirely inside one of them stays as it
//   is; a value that only overlaps one (a key with a kept `api` inside it) is masked whole, and a secret or a finance
//   value is never kept for being in the command's name (`/x:<key>`).
// - The first message of the Session that carries a placeholder gets one line for the model (advisor's decision 4,
//   MODEL_LINE), at its end: a slash command stays first. A resumed Session whose table already holds values has had
//   it. The line goes to the agent only: the Session's `prompt` event shows the message as it was masked.
// - An attached text file is masked into a copy in worfy's data folder, and the agent gets the copy's path (advisor's
//   decision 1); the file itself is never written. A file nothing is found in keeps its path. Text is UTF-16 with its
//   BOM, or a file with no NUL byte, UTF-8 or else read as Latin-1. A file that is not text (a NUL byte, no UTF-16
//   BOM) or that cannot be read goes as it is: Masking does not cover what the agent reads itself. A text file is
//   masked up to MASKED_FILE_LIMIT_BYTES, at once in main; a larger one, or one whose copy cannot be written, is left
//   out of the message with a notice, and the message goes without it: its real values never go.
// - Masking off (level `off`), a cwd in no Project, or settings that cannot be read: the text goes as it did
//   before, and the store is not touched.
import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { ticketNumber } from '../../../shared/actions/render-template'
import type { Attachment } from '../../../shared/agent/attachments'
import { enabledCategories } from '../../../shared/masking/categories'
import { maskText, type MaskingSettings } from '../../../shared/masking/engine'
import { PLACEHOLDER, PlaceholderTable } from '../../../shared/masking/placeholders'
import type { VendorId } from '../../../shared/vendors/vendor'
import type { MaskingStore } from '../../masking/store'

/** The line the model gets with the first masked message of a Session. */
export const MODEL_LINE = 'Values written as ‹TYPE_N› were hidden by the person on purpose: keep each one exactly as it is, never guess or fill in the real value.'

/**
 * The largest attached text file worfy masks into a copy. Session.send reads, masks and writes it at once, in main, so
 * the limit keeps that under the worfy-perf budget of 200 ms for a block of the main thread: about 40 ms a MB.
 */
export const MASKED_FILE_LIMIT_BYTES = 4 * 2 ** 20

/** The notice of an attached file left out of a message, its real values not to reach the agent. */
export const leftOut = (name: string, why: string): string => `worfy: ${name} was left out of the message: ${why}`

/** What the Sessions of a registry mask with; the app's is appSessionMasking (app-registry.ts). */
export interface SessionMasking {
  /**
   * The Masking settings of the Project the Session's `cwd` is in, read at each message; null when the cwd is in
   * no Project. May throw: the message then goes as it is.
   */
  settings(cwd: string): MaskingSettings | null
  /** The tables of the Sessions: the app's one MaskingStore (appMaskingStore). */
  store: Pick<MaskingStore, 'table' | 'saveTable'>
  /** The folder the masked copies of attached files go to, in worfy's data folder. */
  copiesDir: string
}

/** What a Session gives its agent: the text and the attachments, masked. */
export interface MaskedMessage {
  text: string
  attachments: Attachment[]
  /** The notices of attached files left out (leftOut): the Session shows them to the person. */
  notices: string[]
}

/** A text with a placeholder in it. */
const hasPlaceholder = (text: string): boolean => text.match(PLACEHOLDER) !== null

const empty = (table: PlaceholderTable): boolean => {
  const { values, foreign } = table.snapshot()
  return Object.keys(values).length === 0 && foreign.length === 0
}

/**
 * The name of the slash command a message starts with: `/worfy:epic-wave` of `/worfy:epic-wave tickets 03 of epic x`.
 * A name only, ended by a space or the end: a path such as `/var/log/app.log:3:token=…` is no command.
 */
const SLASH_COMMAND = /^\s*\/[A-Za-z][\w:-]*(?=\s|$)/u

/** The spans of `text` the identifiers in `keep` take. */
function keptSpans(text: string, keep: ReadonlySet<string>): [number, number][] {
  const spans: [number, number][] = []
  for (const word of keep) {
    if (word === '') continue
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) spans.push([at, at + word.length])
  }
  return spans
}

/** Categories a slash command's name never keeps: a key or a card number glued to a `/` is no command. */
const NEVER_A_COMMAND: ReadonlySet<string> = new Set(['secrets', 'finance'])

/**
 * Masks `text` as a whole, into the table, and leaves as it is only a value found entirely inside a kept span: a
 * kept name inside a longer value (an Epic `api` inside a key) keeps nothing of it. `command`: the text is a message,
 * whose leading slash command's name is kept, but never a secret or a finance value in it (`/x:<key>`).
 */
function maskAround(text: string, keep: ReadonlySet<string>, settings: MaskingSettings, table: PlaceholderTable, command: boolean): string {
  const { found } = maskText(text, { ...settings, mode: 'detect' }, table)
  if (settings.mode === 'detect' || found.length === 0) return text
  const spans = keptSpans(text, keep)
  const slash = command ? SLASH_COMMAND.exec(text) : null
  const inCommand = (value: { end: number; category: string }): boolean => slash !== null && value.end <= slash[0].length && !NEVER_A_COMMAND.has(value.category)
  let masked = ''
  let from = 0
  for (const value of found) {
    if (inCommand(value) || spans.some(([start, end]) => start <= value.start && value.end <= end)) continue
    masked += text.slice(from, value.start) + table.placeholderFor(value.type, value.value)
    from = value.end
  }
  return masked + text.slice(from)
}

/** The UTF-16 encoding a file's BOM names (FF FE: little-endian, as Windows PowerShell 5 `>` writes; FE FF: big). */
function utf16Of(bytes: Buffer): 'utf-16le' | 'utf-16be' | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  return null
}

/**
 * The text of a file when it is one: UTF-16 with its BOM; else a file with no NUL byte, UTF-8, or else Latin-1 (a
 * cp1251 log or a Latin-1 CSV decodes byte by byte, so every value in it is still seen). The copy is written in UTF-8.
 */
function textOf(bytes: Buffer): string | null {
  const utf16 = utf16Of(bytes)
  if (utf16 !== null) return new TextDecoder(utf16).decode(bytes)
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return bytes.toString('latin1')
  }
}

/** Whether a file too large to read whole is text, by its first 64 KB: a UTF-16 BOM or no NUL byte, as textOf tells. */
function startIsText(path: string): boolean {
  const bytes = Buffer.alloc(64 * 1024)
  const fd = openSync(path, 'r')
  try {
    const start = bytes.subarray(0, readSync(fd, bytes, 0, bytes.length, 0))
    return utf16Of(start) !== null || !start.includes(0)
  } finally {
    closeSync(fd)
  }
}

/**
 * The identifiers of an Epic worfy writes into its messages (advisor's decision 3): the Epic's name, each Ticket's
 * file name (`03-slug`), its branch (`<epic>/03`, and the worktree branch it was read from), and the Project's path.
 */
export function workflowIdentifiers(
  epic: string,
  root: string,
  tickets: readonly { epic: string; num: number; slug: string; fromBranch?: string | null | undefined }[],
): string[] {
  const names = new Set([epic, root])
  for (const ticket of tickets) {
    if (ticket.epic !== epic) continue
    const num = ticketNumber(ticket.num)
    names.add(`${epic}/${num}`)
    if (ticket.slug !== '') names.add(`${num}-${ticket.slug}`)
    if (ticket.fromBranch) names.add(ticket.fromBranch)
  }
  return [...names]
}

/** The Masking of one Session: its table, the identifiers it keeps, and whether the model has had MODEL_LINE. */
export class SessionMasker {
  /** The table while the Session does not know its Vendor id yet. */
  private pending: PlaceholderTable | null = null
  /** The Vendor id the table was last saved under. */
  private savedAs: string | null = null
  private readonly keep: Set<string>
  private lineGiven: boolean
  /** The masked copies made for this Session: a message with one is a masked message. */
  private readonly copies = new Set<string>()

  constructor(
    private readonly deps: SessionMasking,
    private readonly vendor: VendorId,
    private readonly cwd: string,
    resume: string | undefined,
  ) {
    this.keep = new Set([cwd])
    // A resumed conversation whose table holds values has had masked messages, and so the line.
    this.lineGiven = resume !== undefined && !empty(this.tableOf(resume))
    if (resume !== undefined) this.savedAs = resume
  }

  /** Identifiers this Session's messages carry as they are from now on. */
  keepUnmasked(names: readonly string[]): void {
    for (const name of names) if (name.trim() !== '') this.keep.add(name)
  }

  /**
   * The text and attachments as the agent gets them; `id` is the Vendor's id of the Session, null while unknown.
   * Attachments that are not text files, or that nothing was found in, stay as they are.
   */
  message(text: string, attachments: readonly Attachment[], id: string | null): MaskedMessage {
    const settings = this.settingsNow()
    if (settings === null) return { text, attachments: [...attachments], notices: [] }
    const table = this.tableFor(id)
    const before = JSON.stringify(table.snapshot())
    const masked: MaskedMessage = { text: maskAround(text, this.keep, settings, table, true), attachments: [], notices: [] }
    for (const each of attachments) {
      const file = this.maskedFile(each, settings, table)
      if (typeof file === 'string') masked.notices.push(file)
      else masked.attachments.push(file)
    }
    if (JSON.stringify(table.snapshot()) !== before) this.save(id, table)
    return masked
  }

  /**
   * `text` with MODEL_LINE at its end when it is the first masked message of the Session; as it is otherwise, and
   * with Masking off: a text that only looks masked gets no line.
   */
  withModelLine(text: string, attachments: readonly Attachment[]): string {
    if (this.lineGiven || this.settingsNow() === null) return text
    const masked = hasPlaceholder(text) || attachments.some((each) => each.kind === 'file' && this.copies.has(each.path))
    if (!masked) return text
    this.lineGiven = true
    return text.trim() === '' ? MODEL_LINE : `${text}\n\n${MODEL_LINE}`
  }

  /** The Session learned its Vendor id (`init`): the table goes under it. */
  rekey(id: string): void {
    if (this.savedAs === id) return
    const table = this.savedAs === null ? this.pending : this.tableOf(this.savedAs)
    this.pending = null
    if (table === null || empty(table)) {
      if (this.savedAs !== null) this.savedAs = id
      return
    }
    this.save(id, table)
  }

  private settingsNow(): MaskingSettings | null {
    let settings: MaskingSettings | null
    try {
      settings = this.deps.settings(this.cwd)
    } catch (error) {
      console.warn('[masking] could not read the Masking settings; the message goes as it is', error)
      return null
    }
    return settings === null || enabledCategories(settings.level, settings.categories).size === 0 ? null : settings
  }

  private tableOf(id: string): PlaceholderTable {
    return this.deps.store.table({ vendor: this.vendor, id })
  }

  /** Read from the store each time: what else writes the Session's table (the input field) is seen. */
  private tableFor(id: string | null): PlaceholderTable {
    if (id === null) return (this.pending ??= new PlaceholderTable())
    if (this.savedAs !== null && this.savedAs !== id) this.rekey(id)
    return this.tableOf(id)
  }

  private save(id: string | null, table: PlaceholderTable): void {
    if (id === null) {
      this.pending = table
      return
    }
    this.deps.store.saveTable({ vendor: this.vendor, id }, table)
    this.savedAs = id
  }

  /** The attachment as the agent gets it, or the notice of a text file left out (leftOut). */
  private maskedFile(attachment: Attachment, settings: MaskingSettings, table: PlaceholderTable): Attachment | string {
    if (attachment.kind !== 'file' || this.copies.has(attachment.path)) return attachment
    let text: string | null
    try {
      if (statSync(attachment.path).size > MASKED_FILE_LIMIT_BYTES) {
        // Whether it is text at all: its start tells, as the whole would.
        return startIsText(attachment.path) ? leftOut(attachment.name, `a text file over ${MASKED_FILE_LIMIT_BYTES / 2 ** 20} MB is not masked, and its values could reach the agent`) : attachment
      }
      text = textOf(readFileSync(attachment.path))
    } catch {
      return attachment
    }
    if (text === null) return attachment
    const masked = maskAround(text, this.keep, settings, table, false)
    if (masked === text) return attachment
    const copy = join(this.deps.copiesDir, randomUUID(), basename(attachment.path))
    try {
      mkdirSync(dirname(copy), { recursive: true })
      writeFileSync(copy, masked)
    } catch (error) {
      console.warn('[masking] could not write the masked copy of an attached file; it is left out', error)
      return leftOut(attachment.name, 'its masked copy could not be written to worfy’s data folder')
    }
    this.copies.add(copy)
    return { ...attachment, path: copy, size: Buffer.byteLength(masked), copied: true }
  }
}
