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
// - Identifiers worfy writes itself are not masked (advisor's decision 3): the Session's cwd, the slash command a
//   message starts with, and what its senders name (keepUnmasked: Epic, Ticket and branch names, the Project's
//   path). A value that overlaps one of them stays as it is; the agent sees those names in the files it reads anyway.
// - The first message of the Session that carries a placeholder gets one line for the model (advisor's decision 4,
//   MODEL_LINE), at its end: a slash command stays first. A resumed Session whose table already holds values has had
//   it. The line goes to the agent only: the Session's `prompt` event shows the message as it was masked.
// - An attached text file is masked into a copy in worfy's data folder, and the agent gets the copy's path (advisor's
//   decision 1); the file itself is never written. A file nothing is found in keeps its path. A file that is not
//   text (a NUL byte, not UTF-8), larger than MASKED_FILE_LIMIT_BYTES or that cannot be read goes as it is: Masking
//   does not cover what the agent reads itself.
// - Masking off (level `off`), a cwd in no Project, or settings that cannot be read: the text goes as it did
//   before, and the store is not touched.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { ticketNumber } from '../../../shared/actions/render-template'
import type { Attachment } from '../../../shared/agent/attachments'
import { enabledCategories } from '../../../shared/masking/categories'
import { maskText, type MaskingSettings } from '../../../shared/masking/engine'
import { PLACEHOLDER, PlaceholderTable } from '../../../shared/masking/placeholders'
import type { VendorId } from '../../../shared/vendors/vendor'
import type { MaskingStore } from '../../masking/store'

/** The line the model gets with the first masked message of a Session. */
export const MODEL_LINE = 'Values written as ‹TYPE_N› were hidden by the person on purpose: keep each one exactly as it is, never guess or fill in the real value.'

/** The largest attached file worfy masks into a copy: Session.send reads and masks it at once, in main. */
export const MASKED_FILE_LIMIT_BYTES = 2 * 1024 * 1024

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
}

/** A text with a placeholder in it. */
const hasPlaceholder = (text: string): boolean => text.match(PLACEHOLDER) !== null

const empty = (table: PlaceholderTable): boolean => {
  const { values, foreign } = table.snapshot()
  return Object.keys(values).length === 0 && foreign.length === 0
}

/** The slash command a message starts with: `/worfy:epic-wave` of `/worfy:epic-wave tickets 03 of epic x`. */
const SLASH_COMMAND = /^\s*\/[^\s/]\S*/u

/** The spans of `text` the identifiers in `keep` take, sorted, overlapping ones merged. */
function keptSpans(text: string, keep: ReadonlySet<string>): [number, number][] {
  const spans: [number, number][] = []
  const command = SLASH_COMMAND.exec(text)
  if (command !== null) spans.push([0, command[0].length])
  for (const word of keep) {
    if (word === '') continue
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) spans.push([at, at + word.length])
  }
  spans.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last !== undefined && span[0] <= last[1]) last[1] = Math.max(last[1], span[1])
    else merged.push([...span])
  }
  return merged
}

/** Masks `text` around the kept spans: each piece between them on its own, into one table. */
function maskAround(text: string, keep: ReadonlySet<string>, settings: MaskingSettings, table: PlaceholderTable): string {
  let masked = ''
  let from = 0
  for (const [start, end] of keptSpans(text, keep)) {
    masked += maskText(text.slice(from, start), settings, table).text + text.slice(start, end)
    from = end
  }
  return masked + maskText(text.slice(from), settings, table).text
}

/** The text of a file when it is one: no NUL byte, and UTF-8 throughout. */
function textOf(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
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
    if (settings === null) return { text, attachments: [...attachments] }
    const table = this.tableFor(id)
    const before = JSON.stringify(table.snapshot())
    const masked = { text: maskAround(text, this.keep, settings, table), attachments: attachments.map((each) => this.maskedFile(each, settings, table)) }
    if (JSON.stringify(table.snapshot()) !== before) this.save(id, table)
    return masked
  }

  /** `text` with MODEL_LINE at its end when it is the first masked message of the Session; as it is otherwise. */
  withModelLine(text: string, attachments: readonly Attachment[]): string {
    if (this.lineGiven) return text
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

  private maskedFile(attachment: Attachment, settings: MaskingSettings, table: PlaceholderTable): Attachment {
    if (attachment.kind !== 'file' || this.copies.has(attachment.path)) return attachment
    let text: string | null
    try {
      if (statSync(attachment.path).size > MASKED_FILE_LIMIT_BYTES) return attachment
      text = textOf(readFileSync(attachment.path))
    } catch {
      return attachment
    }
    if (text === null) return attachment
    const masked = maskAround(text, this.keep, settings, table)
    if (masked === text) return attachment
    const dir = join(this.deps.copiesDir, randomUUID())
    mkdirSync(dir, { recursive: true })
    const copy = join(dir, basename(attachment.path))
    writeFileSync(copy, masked)
    this.copies.add(copy)
    return { ...attachment, path: copy, size: Buffer.byteLength(masked), copied: true }
  }
}
