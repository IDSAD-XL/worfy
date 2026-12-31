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
// - A Session on a Node starts with the table of the Node's last one (worfy-polish ticket 308, takeOver): the draft of
//   the Node's field and a queue handed over hold placeholders of that table, and main does not know what a draft
//   holds. So such a placeholder keeps its value, and a new value takes a number above it. The Node names the last
//   Session with a table (noteNode); a Session of no Node, and the first one of a Node, start with an empty table.
// - Identifiers worfy writes itself are not masked (advisor's decision 3): the Session's cwd, the name of the slash
//   command a message starts with, and what its senders name (keepUnmasked: Epic, Ticket and branch names, the
//   Project's path). The text is masked as a whole first, and a value found entirely inside one of them stays as it
//   is; a value that only overlaps one (a key with a kept `api` inside it) is masked whole, and a secret or a finance
//   value is never kept for being in the command's name (`/x:<key>`).
// - The first message of the Session that carries a placeholder gets one line for the model (advisor's decision 4,
//   MODEL_LINE), at its end: a slash command stays first. A resumed Session with a table has had it, unless the table
//   says it is due (MaskingStore.lineDue): a fork's, or one a paste or a history read filled before any such message.
//   Another conversation (/clear) has not had it: the line is due again, in the table under the new id too.
//   The line counts as given once the turn of its message began: an agent that stopped before, or refused the message, may not have taken it.
//   The line goes to the agent only: the Session's `prompt` event shows the message as it was masked.
// - An attached text file is masked into a copy in worfy's data folder, and the agent gets the copy's path (advisor's
//   decision 1); the file itself is never written. The copy's name is masked as a text is (maskedName, worfy-polish
//   ticket 311); the chat shows the real one. A file nothing is found in keeps its path, but worfy's own copy of a file
//   from outside the Project, which is copied once more when its name holds a value. Text is UTF-16 with its BOM, or a
//   file with no NUL byte, UTF-8 or else read as Latin-1. The content of a file that is not text (a NUL byte, no UTF-16
//   BOM) goes as it is, and so does a file that cannot be read: Masking does not cover what the agent reads itself. A
//   text file is masked up to MASKED_FILE_LIMIT_BYTES, at once in main; a larger one, or one whose copy cannot be
//   written, is left out of the message with a notice, and the message goes without it: its real values never go.
//   The table notes the copies its Session's agent got; they go when it goes (src/main/masking/copies.ts, worfy-polish ticket 571).
// - Masking off (level `off`) or a cwd in no Project: the text goes as it did before, and the store is not written.
//   Settings that cannot be read: the text does not go (MaskingUnreadable, worfy-polish ticket 427), unless the person
//   sends it as it is, which is level `off` for that message. A Project with no settings saved has its default. A live Session whose Project left the list, and a resumed one with a table in
//   a folder of no Project, are masked still: MaskingMemory (worfy-polish ticket 301).
// - The input field (ticket 06) masks a paste into the same table at once (paste), and a selection by hand
//   (maskPiece); a message may carry the person's choices (MessageMasking): the shield's level, categories and mode in
//   place of the Project's — never written to them —, and placeholders to send as is, whose real values the agent
//   gets. The preview is what the driver would get, on a copy of the table. «Always mask» puts a value on the
//   Project's own word list (addOwnWord). A paste gives each spelling of a value a placeholder of its own
//   (PlaceholderTable.spelled), so that Send as is opens the text as it was pasted; message() then puts the value's first
//   placeholder in place of the others that stay closed, and the model knows it as one value (worfy-polish ticket 427).
// - The history a chat reads from the agent's own transcript holds what the model got: a value opened by Send as is,
//   a key in a tool's result. Read by a Linked machine (ticket 10), it goes through a HistoryMasker: each value of the
//   Session's table becomes its placeholder, and the Project's detectors mask the rest into the same table; in a record
//   (an event, a Subagent's signal) only the fields that name its kind or link it stay as they are (HistoryShape). The
//   detectors read the text as it was, and what they find around a value of the table is hidden whole; a text of an
//   object, such as a tool's input, is read with the key it stands under (worfy-polish ticket 437).
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, constants, copyFileSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { ticketNumber } from '../../../shared/actions/render-template'
import type { Attachment } from '../../../shared/agent/attachments'
import { CATEGORIES, enabledCategories, exactlyCategories, type MaskingCategory, VALUE_TYPES, type ValueType } from '../../../shared/masking/categories'
import { DOTTED_IDENTIFIER } from '../../../shared/masking/detectors'
import { maskText, type MaskedValue, type MaskingSettings, replaced } from '../../../shared/masking/engine'
import { MODEL_LINE } from '../../../shared/masking/model-line'
import { decoded } from '../../../shared/masking/encoded'
import { findAllValues, findOfDetectors, isPathUnder } from '../../../shared/masking/pairs'
import { NOT_MASKED, notResumed, type ReadMaskingSettings, storeRefused } from '../../../shared/masking/unreadable'
import { normalized, parsePlaceholder, PLACEHOLDER, placeholderBefore, PlaceholderTable, unfinishedPlaceholder, type PlaceholderTableSnapshot } from '../../../shared/masking/placeholders'
import { isNameOfSecret, isPlainWord, MIN_LETTERS, MIXED_CASE, spellingPattern, withoutClosingMarks } from '../../../shared/masking/words'
import type { VendorId } from '../../../shared/vendors/vendor'
import type { MaskedNode, MaskedSession, MaskingStore } from '../../masking/store'
import { readAgain, refusedBySystem } from '../../storage/json-file'
import type { WorktreeMemory } from '../../projects/project-of-folder'

// MODEL_LINE lives in shared code with its cut (withoutModelLine): the readers of the history cut it in main and in the
// renderer alike (worfy-habits ticket 04).
export { MODEL_LINE }

/**
 * The largest attached text file worfy masks into a copy. Session.send reads, masks and writes it at once, in main, so
 * the limit keeps that under the worfy-perf budget of 200 ms for a block of the main thread: about 40 ms a MB.
 */
export const MASKED_FILE_LIMIT_BYTES = 4 * 2 ** 20

/** The Masking settings a text for the agent goes by cannot be read: it does not go. The message is the person's. */
export class MaskingUnreadable extends Error {
  constructor(cause: unknown) {
    super(`${NOT_MASKED}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
    this.name = 'MaskingUnreadable'
  }
}

/** Why `settings`, which hide own words, cannot: they are not known (ReadMaskingSettings); null when they hold. */
const wordsMissing = (settings: ReadMaskingSettings): string | null =>
  settings.ownWordsLost !== undefined && enabledCategories(settings.level, settings.categories).has('ownWords') ? settings.ownWordsLost : null

/** What a Linked machine reads in place of a text that could not be masked. */
export const NOT_SHOWN = 'Not shown here: worfy could not mask this text'

/** The notice of an attached file left out of a message, its real values not to reach the agent. */
export const leftOut = (name: string, why: string): string => `worfy: ${name} was left out of the message: ${why}`

/** A Project as a Session remembers it, listed or not: its data folder goes by the id. */
interface RememberedProject {
  readonly id: string
  readonly path: string
}

/**
 * What a live Session remembers for its Masking settings (worfy-polish ticket 301). It lies in the Session's own masker,
 * so it ends with the Session and never reaches another one, a second Session of the same folder included; a restart of
 * the Session's process keeps it. Whoever reads the settings gives it along when a Session is meant (SessionMasking.settings).
 */
export interface MaskingMemory {
  /** The Project the Session's settings were last found in; null until one is. Written by SessionMasking.settings. */
  project: RememberedProject | null
  /** The Projects around `project` that masked the Session too since that one left the list. Written there as well. */
  around: readonly RememberedProject[]
  /** The Session's folder as a git worktree of `project`, for when the worktree is removed (projectOfFolder). */
  readonly worktrees: WorktreeMemory
  /** Whether the conversation has a table of masked values from before this Session: it was masked once. */
  readonly hadTable: boolean
}

/** The memory of a Session that has asked for no settings yet. */
export const newMaskingMemory = (hadTable: boolean): MaskingMemory => ({ project: null, around: [], worktrees: new Map(), hadTable })

/** What the Sessions of a registry mask with; the app's is appSessionMasking (app-registry.ts). */
export interface SessionMasking {
  /**
   * The Masking settings of the Project the Session's `cwd` is in, read at each message; null when the cwd is in
   * no Project. Throws when they cannot be read: the message then does not go (MaskingUnreadable). With the `memory` of the Session that asks, a Project that
   * left the list does not turn its Masking off; without it the folder alone decides.
   */
  settings(cwd: string, memory?: MaskingMemory): ReadMaskingSettings | null
  /** The tables of the Sessions: the app's one MaskingStore (appMaskingStore). */
  store: Pick<MaskingStore, 'table' | 'saveTable'> & Partial<Pick<MaskingStore, 'values' | 'lineDue' | 'lineGiven' | 'sessionOfNode' | 'noteNode' | 'holdTable' | 'saveHeld' | 'stamp'>>
  /** The folder the masked copies of attached files go to, in worfy's data folder. */
  copiesDir: string
  /**
   * «Always mask» of the input field (ticket 06): puts `word` on the own word list of the Project `cwd` is in, and
   * throws when it is in none. Absent: the Sessions have no own word list to add to.
   */
  addOwnWord?(cwd: string, word: string): void
}

/** The level, categories and mode the shield's menu chose for one message (ticket 06), in place of the Project's. */
export type MaskingOverride = Required<Pick<MaskingSettings, 'level' | 'mode'>> & Pick<MaskingSettings, 'categories'>

/** A value of a long paste the review sheet shows (ticket 07): where it stands in the paste, and its category. */
export interface ReviewedValue {
  start: number
  end: number
  category: MaskingCategory
}

/** What the review sheet of a long paste shows (review). */
export interface PasteReview {
  /** The values of every category, the Project's own words included. */
  found: ReviewedValue[]
  /** The values of the chosen categories, each with the placeholder a paste by them now gives it. */
  planned: (ReviewedValue & { placeholder: string })[]
  /** Why the own words were not looked for (ReadMaskingSettings), in a Project that hides none. */
  ownWordsLost?: string
}

/** The person's choices for one message of the input field (ticket 06). */
export interface MessageMasking {
  /** The shield's level, categories and mode for this message; the Project's when absent. */
  override?: MaskingOverride | undefined
  /** Placeholders of this Session whose real value the agent gets (Send as is); another placeholder stays. */
  reveal?: readonly string[] | undefined
}

/**
 * A message's choice as main carries it with the masked message (the queue, a hand-over to another Session):
 * `maskedIn` is the masker of the Session that masked it and the id its table was under then. Send as is opens only the
 * value of that table: the masker's own (its table follows the Session's ids), the same Vendor conversation's in the
 * store, or one that has the same value under the placeholder, as a Session that took that table over.
 */
export interface CarriedMasking extends MessageMasking {
  maskedIn?: { masker: SessionMasker; id: string | null } | undefined
}

/** The type of a piece the person masked by hand (Mask on a selection): a secret of no known format. */
const MANUAL_TYPE = 'SECRET'

/** Whether Send as is opens a placeholder by `reveal`: every spelling of a value the person chose it for. */
function opens(reveal: readonly string[] | undefined, table: PlaceholderTable): (placeholder: string) => boolean {
  const opened = new Set((reveal ?? []).map((placeholder) => table.first(placeholder)))
  return (placeholder) => opened.has(table.first(placeholder))
}

/** `text` with the first placeholder of its value in place of each one that `reveal` leaves closed: the model knows one value by one. */
function firstOnes(text: string, reveal: readonly string[] | undefined, table: PlaceholderTable): string {
  const open = opens(reveal, table)
  return text.replace(PLACEHOLDER, (placeholder) => (open(placeholder) ? placeholder : table.first(placeholder)))
}

/** `text` with each placeholder `reveal` opens as the value `table` has for it, in its own spelling. */
function revealIn(text: string, reveal: readonly string[] | undefined, table: PlaceholderTable): string {
  const open = opens(reveal, table)
  return text.replace(PLACEHOLDER, (placeholder) => (open(placeholder) ? (table.valueOf(placeholder) ?? placeholder) : placeholder))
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
 * whose leading slash command's name is kept, but never a secret or a finance value in it (`/x:<key>`). `spelled`: each
 * spelling of a value gets a placeholder of its own (PlaceholderTable.spelled).
 */
function maskAround(text: string, keep: ReadonlySet<string>, settings: MaskingSettings, table: PlaceholderTable, command: boolean, spelled = false): string {
  return settings.mode === 'detect' ? text : replaced(text, valuesAround(text, keep, settings, table, command), table, spelled)
}

/** The values of `text` maskAround masks by `settings`, in text order: the found ones a kept span leaves alone left out. */
function valuesAround(text: string, keep: ReadonlySet<string>, settings: MaskingSettings, table: PlaceholderTable, command: boolean): MaskedValue[] {
  const { found } = maskText(text, { ...settings, mode: 'detect' }, table)
  if (found.length === 0) return found
  const spans = keptSpans(text, keep)
  const slash = command ? SLASH_COMMAND.exec(text) : null
  const inCommand = (value: { end: number; category: string }): boolean => slash !== null && value.end <= slash[0].length && !NEVER_A_COMMAND.has(value.category)
  return found.filter((value) => !inCommand(value) && !spans.some(([start, end]) => start <= value.start && value.end <= end))
}

/** The longest file name, in bytes of UTF-8: the limit of Linux; macOS and Windows take as much or more. */
const MAX_NAME_BYTES = 255

/**
 * The name of an attached file for its masked copy: masked as a text is. What stands before the extension goes first, so
 * that the extension stays (`anna@example.com.txt`), then the whole, for a value that ends the name (`for anna@example.com`).
 * A placeholder holds nothing Windows refuses in a name, but is longer than most values: a name too long is cut before its extension.
 */
function maskedName(name: string, keep: ReadonlySet<string>, settings: MaskingSettings, table: PlaceholderTable): string {
  const extension = extname(name)
  const masked = maskAround(maskAround(basename(name, extension), keep, settings, table, false) + extension, keep, settings, table, false)
  const kept = extname(masked)
  let stem = masked.slice(0, masked.length - kept.length)
  while (stem !== '' && Buffer.byteLength(stem + kept) > MAX_NAME_BYTES) stem = cutMasked(stem, stem.length - 1)
  return stem + kept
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

/** What the history of a Session is masked with for a Linked machine (HistoryMasker); the app's is appSessionMasking. */
export type HistoryMasking = Pick<SessionMasking, 'settings' | 'store'>

/**
 * What HistoryMasker.masked leaves as it is in a record worfy made of a transcript (an event, a Subagent's signal):
 * `keep` — the record's own fields that name its kind or link it to another (`type`, `toolUseId`, …), so a value of the
 * table that is a common word (a piece masked by hand) never turns `kind: 'user'` into a placeholder; `nested` — the
 * shape of a field that holds more such records (an attachment, a hook run, a Subagent's children). The keys of the
 * record and of its nested records are worfy's own. Every other field is the agent's text, whatever it is named: its
 * strings and the keys of its objects are masked at any depth (a tool's `input: { id: … }` included), as maskedData does.
 * So a record the answer's schema names must be in `nested`, also with nothing to keep: with settings that cannot be read
 * each key outside it gets a stand-in (HistoryMasker.masked), and the schema would refuse the answer.
 */
export interface HistoryShape {
  readonly keep: ReadonlySet<string>
  readonly nested?: Readonly<Record<string, HistoryShape>>
  /**
   * The most characters a text field of the record may hold in the answer's schema, or the function that makes the text
   * shown of it (a cut, the first line; null: none): the readers keep the agent's text whole, and a placeholder can be
   * longer than the value it stands for (`Vq9` → `‹SECRET_1›`), so a text is cut or reshaped after it is masked
   * (cutMasked), never before — a value a cut or a reshaping would change is masked whole first.
   */
  readonly limits?: Readonly<Record<string, number | ((text: string) => string | null)>>
}

/** What masks a text of a record; `name`: the key it stands under in an object of the agent's, for a text that is a value of one. */
export type MaskText = (text: string, name?: string) => string

/** What a key becomes, by its place in its object. */
type KeyText = (key: string, at: number) => string

/** A made-up value no detector finds by itself: what it is found under is a name of a secret. */
const NO_VALUE = 'Zx81Qm4wTr7b'
const SECRETS: ReadonlySet<MaskingCategory> = new Set(['secrets'])
/** A whole number of fewer digits than this is a line, a size or a count; a card, a phone and a password of digits have more. */
const MIN_DIGITS = 7
/** The name that is a word of a test report as well (isWordPass in src/shared/masking/detectors.ts). */
const WORD_PASS = /^pass$/i

/**
 * The type of `value` as the detectors find it under `name` in a text: a key of JSON, a variable in capitals, a header.
 * Null when they do not. In an object the value is whole, so its quotes, line breaks and spaces do not end it or make
 * a caption of it, and words joined by full stops that are no path of code (isPathUnder), host or file are a password:
 * `horse.battery`. Under the name of a token they are a scope (`keyword.control`), and more than two of them under that of
 * another secret are the key of a caption. But for the word `pass`: `{ pass: 'All the tests are green' }` says what passed. A
 * text of several words is no value after a name of src/shared/masking/names.ts either: `{ 'API key': 'Change it by 2026' }`.
 */
function typeUnder(name: string, value: string): ValueType | null {
  if (WORD_PASS.test(name) && /\s/.test(value)) return null
  const plain = value.replace(/[\s"'`\\]/g, '_')
  const find = /\s/.test(value.trim()) ? findOfDetectors : findAllValues
  for (const before of [`"${name}": "`, ...(name === name.toUpperCase() ? [`${name}="`] : []), `${name}: "`]) {
    const found = find(`${before}${plain}"`, SECRETS, []).find(({ start }) => start >= before.length)
    if (found !== undefined) return found.type
  }
  if (!DOTTED_IDENTIFIER.test(value) || WORD_PASS.test(name) || isPathUnder(name, value) || HOST_OR_FILE.test(value)) return null
  const type = typeUnder(name, NO_VALUE)
  return type === 'PASSWORD' || (type === 'SECRET' && value.split('.').length === 2) ? type : null
}

/** `platform.openai.com`, `login.php`: a host or a file by its last word. */
const HOST_OR_FILE =
  /\.(?:com|org|net|edu|gov|io|dev|app|ai|cloud|info|biz|xyz|tech|online|site|local|localhost|internal|test|example|ru|ua|by|kz|de|at|ch|fr|es|it|pl|nl|eu|uk|us|ca|au|br|in|jp|cn|co|me|tv|php|html?|css|scss|vue|svelte|jsp|aspx?|exe|dll|jar|zip|gz|tar|pdf|docx?|xlsx?|png|jpe?g|svg|gif|ico|sql|db|sqlite|bak|swift|kt|cs|cpp|[ch]|lua|pl|ps1|bat|cmd|ipynb|plist|properties)$/i

/** Whether each name seen says that its value is a secret (saysSecret). */
const secretNames = new Map<string, boolean>()

/** Whether a value under the key `name` is a secret by that name alone: `password`, `clientSecret`, `API_TOKEN`. */
function saysSecret(name: string): boolean {
  let says = secretNames.get(name)
  if (says === undefined) {
    // The agent names the keys: no more of them are kept than a chat has.
    if (secretNames.size >= 1000) secretNames.clear()
    secretNames.set(name, (says = name.length <= 128 && typeUnder(name, NO_VALUE) !== null))
  }
  return says
}

const isLongNumber = (value: number): boolean => Number.isInteger(value) && Math.abs(value) >= 10 ** (MIN_DIGITS - 1)

/**
 * `value`, data of the agent's such as a tool's input, with each string and key in it passed through `mask`, at any depth;
 * a string, or the strings of an array, with the key it stands under. A number stays one unless `mask` hides a part of it
 * as a text, and is asked about only under a name of a secret, when it is no count of what passed (`{ pass: 1024 }`), or
 * when it is whole and long enough for a card number (worfy-polish ticket 482). One of no object and no
 * list stays: it is a field of worfy's own record, whose schema wants a number; none of those records has a list of numbers. Copied.
 * `keyed`: what a key becomes, in place of `mask`.
 */
export function maskedData(value: unknown, mask: MaskText, name?: string, keyed: KeyText = (key) => mask(key)): unknown {
  if (typeof value === 'string') return mask(value, name)
  if (typeof value === 'number' && name !== undefined && (isLongNumber(value) || (saysSecret(name) && !(WORD_PASS.test(name) && value < 100_000)))) {
    const masked = mask(String(value), name)
    return masked === String(value) ? value : masked
  }
  if (Array.isArray(value)) return value.map((item) => maskedData(item, mask, name ?? (typeof item === 'number' ? '' : undefined), keyed))
  if (typeof value === 'object' && value !== null) {
    // Two keys may read alike once masked (`Alice@example.com` and `alice@example.com`): neither may take the other's place.
    const used = new Set<string>()
    const alone = (key: string): string => {
      let name = key
      for (let count = 2; used.has(name); count++) name = `${key} (${count})`
      used.add(name)
      return name
    }
    return Object.fromEntries(Object.entries(value).map(([key, item], at) => [alone(keyed(key, at)), maskedData(item, mask, key, keyed)]))
  }
  return value
}

/**
 * `value` — a record of `shape`, or an array of them — with every field but the kept ones and the nested records passed
 * through `text` (maskedData), then cut to its limit (HistoryShape). Arrays and objects are copied. `keyed`: maskedData.
 */
function shaped<T>(value: T, shape: HistoryShape, text: MaskText, keyed?: KeyText): T {
  const free = (each: unknown): unknown => maskedData(each, text, undefined, keyed)
  const record = (each: unknown, of: HistoryShape): unknown => {
    if (Array.isArray(each)) return each.map((item) => record(item, of))
    if (typeof each !== 'object' || each === null) return free(each)
    return Object.fromEntries(
      Object.entries(each).map(([key, item]) => {
        const inner = of.nested?.[key]
        if (inner !== undefined) return [key, record(item, inner)]
        if (of.keep.has(key) && [item].flat().every((one) => typeof one === 'string')) return [key, item]
        const masked = free(item)
        const limit = of.limits?.[key]
        if (limit === undefined || typeof masked !== 'string') return [key, masked]
        return [key, typeof limit === 'number' ? cutMasked(masked, limit) : limit(masked)]
      }),
    )
  }
  return record(value, shape) as T
}

/** `value`, a record of `shape` or an array of them, with its text fields cut to their limits and nothing masked: for a window of this Machine. */
export function cutToLimits<T>(value: T, shape: HistoryShape): T {
  return shaped(value, shape, (text) => text)
}

/**
 * `text` cut to at most `max` characters, never inside a placeholder nor between the halves of a surrogate pair: the
 * cut moves back to before such a piece. A text within `max` stays as it is.
 */
export function cutMasked(text: string, max: number): string {
  if (text.length <= max) return text
  let cut = text.slice(0, max)
  const open = unfinishedPlaceholder(cut)
  if (open !== -1) cut = cut.slice(0, open)
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

/** The end of `text`, at most `max` characters of it, begun as cutMasked ends: after a placeholder or a surrogate pair, never inside. */
export function endMasked(text: string, max: number): string {
  if (text.length <= max) return text
  let from = text.length - max
  for (const { index, 0: placeholder } of text.matchAll(PLACEHOLDER)) {
    if (index < from && from < index + placeholder.length) from = index + placeholder.length
  }
  const first = text.charCodeAt(from)
  return text.slice(first >= 0xdc00 && first <= 0xdfff ? from + 1 : from)
}

const NONE: ReadonlySet<string> = new Set()

/**
 * The shape of an AgentEvent (src/shared/agent/events.ts). `status` is not kept: a task-notification's status is the
 * agent's own text.
 */
export const EVENT_SHAPE: HistoryShape = {
  keep: new Set(['type', 'kind', 'phase', 'source', 'subtype', 'action', 'state', 'id', 'messageId', 'toolUseId', 'parentToolUseId', 'recordUuid', 'taskId', 'taskType', 'requestId', 'sdkType', 'vendor', 'permissionMode']),
  nested: {
    attachments: { keep: new Set(['kind', 'mediaType', 'ref', 'ext']) },
    hook: { keep: new Set(['id', 'phase']) },
    tasks: { keep: new Set(['taskId', 'taskType']) },
    time: { keep: NONE },
    usage: { keep: NONE },
  },
}

const collapsed = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** A placeholder as a group: split keeps it. */
const PLACEHOLDER_PART = new RegExp(`(${PLACEHOLDER.source})`)

/** `text` as a pattern of itself. */
const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Fewer letters and digits than these, and another letter case of a value may be any word (`US` and `us`). */
const MIN_WORD = 4
/** Fewer digits or characters than these, and other separators may make any numbers a value (`12 34` and `1234`). */
const MIN_NUMBER = 7
/** A value longer than this is looked for as it is: a pattern of tens of thousands of characters is refused by RegExp. */
const MAX_SPELLED = 1000

/** `pattern` as a whole word (flag `u`): no letter, digit or `_` beside it, whatever its own ends are. */
const wholeWord = (pattern: string): string => `(?<![\\p{L}\\p{N}_])${pattern}(?![\\p{L}\\p{N}_])`

/** A secret shorter than this is not looked for: a password `b` stands in every other word. */
const MIN_SECRET = 4
/** A value shorter than this is looked for as a whole word: `ab12`, not `ab123`. */
const MIN_ANYWHERE = 8
/** Letters of any alphabet, hyphens and apostrophes: a value that reads as a word, unless capitals and small letters mix in it. */
const LETTERS = /^[\p{L}\p{M}'\u2019-]+$/u

/**
 * Where a text is searched for `spelling`, a value of the table (worfy-polish ticket 361). A secret that is short or
 * reads as a word came from an example (`curl -u a:b`, `--password password`): looked for, it would hide letters and
 * words all over the chat, so only the detectors hide it, where it stands as a secret. Of a SECRET, what a detector finds
 * after `API_KEY=` or a name of code, this holds for a plain word (isPlainWord, worfy-polish ticket 512), and of a value of
 * any type for a word secrets are called by, which only a table saved before has. What a person hid
 * (`byHand`) is looked for whatever it is. Any other short value is looked for as a whole word. A secret is judged
 * without its closing marks: the password of `curl -u bob:word` in inline code is in the table with the backtick.
 */
function reach(type: ValueType | undefined, spelling: string, byHand: boolean): 'nowhere' | 'whole word' | 'anywhere' {
  if (type !== undefined && !byHand && VALUE_TYPES[type] === 'secrets') {
    const bare = withoutClosingMarks(spelling)
    if (type === MANUAL_TYPE ? isPlainWord(bare) : isNameOfSecret(bare)) return 'nowhere'
    if (type !== MANUAL_TYPE) {
      const readsAsWord = bare.length < MIN_LETTERS && LETTERS.test(bare) && !MIXED_CASE.test(bare)
      if (bare.length < MIN_SECRET || readsAsWord) return 'nowhere'
      return bare.length < MIN_ANYWHERE ? 'whole word' : 'anywhere'
    }
  }
  return spelling.length < MIN_ANYWHERE ? 'whole word' : 'anywhere'
}

/** `reach` of `spelling`, a value of `table` under `placeholder`. One that was a SECRET as well is looked for wherever either type is. */
function reachOf(table: PlaceholderTable, placeholder: string, spelling: string): ReturnType<typeof reach> {
  const [own, sought] = [parsePlaceholder(placeholder)?.type, table.soughtAs(placeholder)]
  const where = reach(sought, spelling, table.isByHand(placeholder))
  return where === 'nowhere' && own !== sought ? reach(own, spelling, false) : where
}

/** What stands between the words of a rest. */
const BETWEEN_WORDS = /[,;&|()[\]{}<>]+/
/** What starts the next command or the next setting after a value. Another mark (`)battery`) is as likely one of a password. */
const NEXT_ONE = /^(?:[|;,]|&&)/

/**
 * Whether `rest`, what a detector read after a value, reads as the text of a shell line or of a list of settings:
 * `|production`, `;restart`, `;Uid=sa;Pwd=`, `;PORT=5432` (worfy-polish ticket 459). One with a digit elsewhere, with capitals
 * and small letters mixed, 16 characters long without a mark or with another start than NEXT_ONE may be the second half
 * of a password, and one with a value under the name of a secret (`;Pwd=hunter`) has a password in it.
 */
function readsAsText(rest: string): boolean {
  const plain = (letters: string, isName: boolean): boolean =>
    !MIXED_CASE.test(letters) || (isName && (letters.match(/\p{Lu}?\p{Ll}+|\p{Lu}+/gu)?.length ?? 0) * 3 <= letters.length)
  const words = (text: string, isName: boolean): boolean =>
    text.length < MIN_LETTERS && /^[\p{L}_.:/'-]*$/u.test(text) && (text.match(/\p{L}+/gu) ?? []).every((letters) => plain(letters, isName))
  return NEXT_ONE.test(rest) && rest.split(BETWEEN_WORDS).every((piece) => {
    const at = piece.indexOf('=')
    const name = piece.slice(0, Math.max(at, 0))
    const value = piece.slice(at + 1)
    if (value !== '' && saysSecret(name)) return false
    return words(name, true) && (/^\d{1,5}$/.test(value) ? at > 0 : words(value, false))
  })
}

/** The other spellings of a value of the table: those `normalized` makes one with it. */
interface Spellings {
  /** The type whose normalized form of a text to look in: the types normalized alike share one. */
  as: ValueType
  /** The value in that form: a text whose form does not hold it has no spelling of the value. */
  form: string
  /** The pattern (flag `u`) of the spellings in a text. */
  pattern: string
}

/**
 * The other spellings of `value`, each a whole word or number as the detectors find it; null when it has none: a secret
 * is looked for as it is. No looser than that, so that ordinary text stays readable: a short value, and a single word
 * that is a host's name, are looked for as they are too, and a person's name of one word is not taken in lower case
 * (`Mark` and `mark it`). A very long value has none either. An own word is taken in any case, as the detector of the own
 * words takes it.
 */
function otherSpellings(type: ValueType, value: string): Spellings | null {
  if (value.length > MAX_SPELLED) return null
  const form = normalized(type, value)
  switch (type) {
    case 'EMAIL':
    case 'HOST':
    case 'NAME':
    case 'WORD': {
      const composed = value.normalize('NFC')
      const oneWord = /^[\p{L}\p{N}_]+$/u.test(composed)
      if ((composed.match(/[\p{L}\p{N}]/gu) ?? []).length < MIN_WORD || (oneWord && type !== 'WORD' && type !== 'NAME')) return null
      const capital = oneWord && type === 'NAME' ? '(?=[\\p{L}\\p{M}\\p{N}_]*\\p{Lu})' : ''
      return { as: 'WORD', form, pattern: wholeWord(`${capital}(?i:${spellingPattern(value).join('')})`) }
    }
    case 'CARD':
    case 'PHONE':
      if (form.length < MIN_NUMBER) return null
      return { as: 'CARD', form, pattern: `(?<!\\d)${value.startsWith('+') ? '\\+?' : ''}${[...form].join('[\\s().\\-\\/_\u2010-\u2015]{0,3}')}(?!\\d)` }
    case 'IBAN':
      if (form.length < MIN_NUMBER) return null
      return { as: 'IBAN', form, pattern: `(?<![\\p{L}\\p{N}])(?i:${[...form].map(literal).join('\\s*')})(?![\\p{L}\\p{N}])` }
    default:
      return null
  }
}

/**
 * Of a rest that reads as text (readsAsText): the values it followed, in lower case, and their placeholders. It stays hidden
 * right after one of them, for the two may be one password, or right after another hidden secret.
 */
interface Followed {
  values: ReadonlySet<string>
  /** The lengths of `values`, each once: many passwords may have the same rest. */
  lengths: readonly number[]
  placeholders: ReadonlySet<string>
}

/**
 * A table by its first `count` values, and the settings it is masked with: a SHA-256 of them, for the table itself, with
 * its real values, would be long to keep (worfy-polish ticket 262).
 */
export interface TableMark {
  count: number
  basis: string
}

/** A value of the table as HistoryMasker looks for it. */
interface KnownValue {
  /** The value as the table has it, or with its whitespace collapsed. */
  spelling: string
  placeholder: string
  others: Spellings | null
  /**
   * Whether the text is searched for the spelling too. Not when it has other spellings: a text with it has their form.
   * But for a capital sigma: its lower case depends on the letter after it, so the forms may differ.
   */
  asItIs: boolean
  /** Whether the spelling is looked for as a whole word only (reach). */
  whole: boolean
  after?: Followed
  /** The spelling is a password in two values of the table: a plain word, looked for nowhere alone, and the rest behind it. */
  head?: { length: number; placeholder: string }
  /** The place in the table, by when it came there, of its value, or of the latest one it is looked for with (after, head). */
  at: number
  /** With other spellings or as a whole word: the spelling, or another one; made when a text first has the value. */
  pattern?: RegExp
}

/**
 * A stretch of a text that is hidden, `[start, end)`: a value of the table with its placeholder, or a find of the detectors
 * with its type (`rest`: MaskedValue).
 */
type Hidden = { start: number; end: number } & ({ placeholder: string; after?: Followed } | { type: ValueType; rest?: true })

/** A piece of a text being masked: `text` stands for `[start, end)` of it. */
interface Piece {
  text: string
  start: number
  end: number
  /** `open`: the text as it is, still searched; `placeholder`: one the text had; `value`: the placeholder of a value found there. */
  is: 'open' | 'placeholder' | 'value'
  /** Of a value that is a rest: what it followed. */
  after?: Followed
}

/** Asks whether a value of the table may stand in `text`, in any spelling it is looked for in; false: it does not. */
function lookingIn(text: string): (value: KnownValue) => boolean {
  // The normalized forms of the text, each made once.
  const forms = new Map<ValueType, string>()
  const has = ({ as, form }: Spellings): boolean => {
    let whole = forms.get(as)
    if (whole === undefined) forms.set(as, (whole = normalized(as, text)))
    return whole.includes(form)
  }
  return ({ others, asItIs, spelling }) => (others !== null && has(others)) || (asItIs && text.includes(spelling))
}

/** Whether a rest at `start` of `text` stands behind a secret: one it followed before (`after`), or `before`, the placeholder right there. */
function follows(after: Followed, before: string | undefined, text: string, start: number): boolean {
  const type = before === undefined ? undefined : parsePlaceholder(before)?.type
  if (before !== undefined && (after.placeholders.has(before) || (type !== undefined && VALUE_TYPES[type] === 'secrets'))) return true
  return after.lengths.some((length) => after.values.has(text.slice(Math.max(0, start - length), start).toLowerCase()))
}

/** `text` in pieces, each placeholder in it one of its own. */
function piecesOf(text: string): Piece[] {
  let start = 0
  // The odd parts are the placeholders.
  return text.split(PLACEHOLDER_PART).map((part, at) => ({ text: part, start, end: (start += part.length), is: at % 2 === 1 ? 'placeholder' : 'open' }))
}

/** `finds` in the text the pieces make, where each stands in the text they were cut from. None overlaps a placeholder, so each is in one piece. */
function inPieces(finds: readonly Hidden[], pieces: readonly Piece[]): Hidden[] {
  const moved: Hidden[] = []
  let next = 0
  let at = 0
  for (const piece of pieces) {
    const by = piece.start - at
    at += piece.text.length
    for (let find = finds[next]; find !== undefined && find.start < at; find = finds[++next]) moved.push({ ...find, start: find.start + by, end: find.end + by })
  }
  return moved
}

/**
 * The history of one Session as a Linked machine reads it (ticket 10): the agent's transcript holds what the model got —
 * a value opened by Send as is, a key in a tool's result, a message of Detect only or from before Masking was on. Each
 * value of the Session's table becomes its placeholder, as the events show it; what the detectors of the Project find is
 * masked into the same table, so the window's chat shows the real value behind the new placeholder.
 *
 * - A value is found as the table has it, anywhere or as a whole word, and in another letter case or with other separators where its type
 *   allows it (otherSpellings): `Alice@Example.com` gets the placeholder of `alice@example.com`. A secret that is short
 *   or reads as a word is left to the detectors (reach). Each is found with characters written as `%40` or `\u041a` too (encoded.ts), and what a detector read after a value is hidden behind a secret
 *   only when it reads as text (Followed).
 * - The detectors are the Project's level and categories, always in Mask: Detect only chooses what the model gets, and a
 *   Linked machine gets placeholders whatever the model got. A Project with Masking off masks by the table alone.
 *   With settings that cannot be read no text is shown (NOT_SHOWN): nothing says what to hide, the own words among it.
 * - The Project's path is kept, as Session.send keeps the Session's cwd: from the detectors and from another spelling of
 *   a value. A value of the table as it stands is masked there too.
 * - The table is read once, when the masker is made, and saved by save(): make it, mask and save with no await between,
 *   so a value the Session's own masker writes meanwhile is not lost. One whose work is too long for that goes on only
 *   while the table is its own (hold, outdated; worfy-polish ticket 619, masked-records.ts).
 *
 * Made by historyMaskers, which reads the Project's settings once for all the Sessions of one answer.
 */
export class HistoryMasker {
  private readonly table: PlaceholderTable
  /** The table's values and their placeholders, a longer value first: a value inside another keeps the longer one whole. */
  private readonly known: KnownValue[]
  /** Those of `known` that are no rests. */
  private readonly knownAlone: KnownValue[]
  /** The placeholder of each spelling of `known`. */
  private readonly exact = new Map<string, string>()
  private readonly keep: ReadonlySet<string>
  /** The table as the masker was made with it, and its JSON. */
  private readonly had: PlaceholderTableSnapshot
  private readonly before: string
  /** The JSON of the table as the store last had it from this masker (hold). */
  private held: string
  /** The store's table as this masker knows it (outdated). */
  private stamp: string | undefined
  /** The last markNow, with the JSON it is of. */
  private marked: { held: string; mark: TableMark } | null = null
  /** How many values the table had when the masker was made: the ones looked for in each text. */
  readonly count: number
  /** The values of `known` from a place in the table on, by the place (meets). */
  private readonly later = new Map<number, KnownValue[]>()

  constructor(
    private readonly store: HistoryMasking['store'],
    private readonly session: MaskedSession,
    cwd: string,
    /** The detectors' settings, in Mask; null: the table alone; `unreadable`: no text is shown. */
    private readonly settings: MaskingSettings | null | 'unreadable',
    /** Each spelling of a value gets a placeholder of its own (PlaceholderTable.spelled): what the reader answers is opened. */
    private readonly spelled = false,
  ) {
    this.table = store.table(session)
    this.had = this.table.snapshot()
    this.before = this.held = JSON.stringify(this.had)
    this.stamp = store.stamp?.(session)
    const known: KnownValue[] = []
    const values = Object.entries(this.had.values)
    this.count = values.length
    const places = new Map(values.map(([own], at) => [own, at]))
    // One the table has as `%40` may stand with the `@` elsewhere: after all the others, for the table may have that one too.
    const plain = values.map(([own, value], at) => ({ own, value, at, spellings: [decoded(value)?.text ?? ''] }))
    // The patterns each spelling is looked for by. The same value may be one of several types, each with other spellings: a
    // piece hidden by hand that is an email, or an own word that is a phone in another Session (PlaceholderTable.alsoAs).
    const patterns = new Map<string, Set<string>>()
    const alsoBy = (types: readonly (ValueType | undefined)[], own: string, spelling: string, at: number): void => {
      const had = patterns.get(spelling)!
      for (const each of types) {
        const others = each === undefined ? null : otherSpellings(each, spelling)
        if (others === null || had.has(others.pattern)) continue
        had.add(others.pattern)
        known.push({ spelling, placeholder: this.exact.get(spelling)!, others, asItIs: false, whole: reachOf(this.table, own, spelling) === 'whole word', at })
      }
    }
    for (const { own, value, at: place, spellings } of [...values.map(([own, value], at) => ({ own, value, at, spellings: [value, collapsed(value)] })), ...plain]) {
      const type = this.table.soughtAs(own)
      const placeholder = this.table.first(own)
      const followed = this.table.followed(own)
      // What a rest follows may come into the table after it: a placeholder that stood in the text and was no value then.
      const at = Math.max(place, ...[...(followed ?? [])].map((each) => places.get(each) ?? 0))
      // The search keeps a message with its whitespace collapsed: a value over two lines is found that way there.
      for (const spelling of new Set(spellings)) {
        if (spelling === '') continue
        if (this.exact.has(spelling)) {
          alsoBy([type, ...this.table.alsoAs(own)], own, spelling, at)
          continue
        }
        const where = reachOf(this.table, own, spelling)
        const isText = followed !== undefined && readsAsText(value)
        if (followed !== undefined && !isText) known.push(...this.withHeads(followed, spelling, placeholder, at))
        // Before `exact` takes it: the same word may be a value of another type, which is looked for.
        if (where === 'nowhere') continue
        if (isText) {
          const before = [...followed].flatMap((each) => this.table.valueOf(each) ?? [])
          const values = new Set(before.map((each) => each.toLowerCase()))
          const after = { values, lengths: [...new Set(before.map(({ length }) => length))], placeholders: new Set([...followed].flatMap((each) => [each, this.table.first(each)])) }
          known.push({ spelling, placeholder, others: null, asItIs: true, whole: where === 'whole word', after, at })
          continue
        }
        this.exact.set(spelling, placeholder)
        const others = type === undefined ? null : otherSpellings(type, spelling)
        known.push({ spelling, placeholder, others, asItIs: others === null || spelling.includes('\u03a3'), whole: where === 'whole word', at })
        patterns.set(spelling, new Set(others === null ? [] : [others.pattern]))
        alsoBy(this.table.alsoAs(own), own, spelling, at)
      }
    }
    this.known = known.sort((a, b) => b.spelling.length - a.spelling.length)
    this.knownAlone = this.known.filter(({ after }) => after === undefined)
    this.keep = new Set([cwd])
  }

  /**
   * `rest`, which stands behind the values of `followed` and may be the second half of a password, with each of those that
   * is looked for nowhere alone: `sunshine;Kq9` is hidden in a later text whole, though `sunshine` stays (worfy-polish ticket 512).
   * Behind any of them when `rest` is short: such a one is looked for as a whole word, and glued to `Kq9x` it is none.
   */
  private withHeads(followed: ReadonlySet<string>, rest: string, placeholder: string, at: number): KnownValue[] {
    return [...followed].flatMap((each) => {
      const value = this.table.valueOf(each)
      if (value === undefined || (rest.length >= MIN_ANYWHERE && reachOf(this.table, each, value) !== 'nowhere')) return []
      const spelling = value + rest
      return [{ spelling, placeholder, others: null, asItIs: true, whole: spelling.length < MIN_ANYWHERE, head: { length: value.length, placeholder: this.table.first(each) }, at }]
    })
  }

  /**
   * `text` with each value of the table as its placeholder, and what the detectors find masked. They read the text as it
   * is: a value they find around one of the table (`DB_PASSWORD=Acme-2024` and the word `Acme`) is hidden whole, and one
   * that only overlaps it together with it. A text with a value of the table they read once more with its placeholder in
   * place: any character of a value may hide another find from them, as the `&` of `Smith & Co` ends a command. A rest has
   * its placeholder there too, though it stays open at the end (joined): it may keep a secret from them all the same.
   * `name`: the key the text stands under in an object (typeUnder).
   */
  text(text: string, name?: string): string {
    if (this.settings === 'unreadable') return text.trim() === '' ? text : NOT_SHOWN
    const pieces = this.knownIn(text)
    const hidden: Hidden[] = this.found(text)
    if (name !== undefined) hidden.push(...this.foundUnder(name, text))
    if (pieces.some(({ is }) => is === 'value')) {
      if (this.settings !== null) hidden.push(...inPieces(this.found(pieces.map((piece) => piece.text).join('')), pieces))
      for (const { is, start, end, text: placeholder, after } of pieces) if (is === 'value') hidden.push({ start, end, placeholder, after })
      hidden.push(...this.broken(text, pieces))
    }
    // The values of the table written with `%40` or `\u041a` in them, after those the table has written so.
    const plain = decoded(text)
    if (plain !== null) {
      for (const { is, start, end, text: placeholder, after } of this.knownIn(plain.text)) if (is === 'value') hidden.push({ start: plain.at(start), end: plain.at(end), placeholder, after })
    }
    let out = ''
    let from = 0
    for (const { start, end, placeholder } of this.joined(text, hidden)) {
      out += text.slice(from, start) + placeholder
      from = end
    }
    return out + text.slice(from)
  }

  /** What the Project's detectors find in `text`, but for what stands in the kept path. */
  private found(text: string): Hidden[] {
    return this.settings === null || this.settings === 'unreadable' ? [] : valuesAround(text, this.keep, this.settings, this.table, false).map(({ start, end, type, rest }) => ({ start, end, type, rest }))
  }

  /** All of `text` when it is a secret by the key `name` it stands under, on a level that hides secrets; the kept path is none. */
  private foundUnder(name: string, text: string): Hidden[] {
    if (this.settings === null || this.settings === 'unreadable' || !enabledCategories(this.settings.level, this.settings.categories).has('secrets')) return []
    if (!saysSecret(name) || keptSpans(text, this.keep).some(([start, end]) => start === 0 && end === text.length)) return []
    const type = typeUnder(name, text)
    return type === null ? [] : [{ start: 0, end: text.length, type }]
  }

  /**
   * `hidden` in the order of `text`, those that overlap as one, each with its placeholder: that of the value of the table
   * which holds it all, else of a value of its own, with the type of the find that holds it all. One no find holds is a
   * SECRET, the type of a piece hidden by hand: the table knows a card and a phone by their digits alone, and would give a
   * card with an email glued to it the placeholder of the card.
   *
   * A find that is only a part of the value goes into the table as well: one reading of a text finds a password alone,
   * the other one with what stands after it, and a later text may repeat the password alone. The rest of a value does not;
   * where it stands alone, it goes in as what follows the value before it. A rest of the table that stands behind no secret
   * is text there, and only the values inside it are hidden.
   */
  private joined(text: string, hidden: readonly Hidden[]): { start: number; end: number; placeholder: string }[] {
    const groups: { start: number; end: number; parts: Hidden[] }[] = []
    for (const each of [...hidden].sort((a, b) => a.start - b.start || b.end - a.end)) {
      const last = groups.at(-1)
      if (last === undefined || each.start >= last.end) groups.push({ start: each.start, end: each.end, parts: [each] })
      else {
        last.end = Math.max(last.end, each.end)
        last.parts.push(each)
      }
    }
    const insides = new Map<string, Piece[]>()
    let last: { end: number; placeholder: string } | undefined
    return groups.flatMap(({ start, end, parts }) => {
      const value = text.slice(start, end)
      const before = last?.end === start ? last.placeholder : placeholderBefore(text, start)
      if (parts.every((part) => 'after' in part && part.after !== undefined && !follows(part.after, before, text, start))) {
        // A rest stands in a text many times: each is searched once.
        const inside = insides.get(value) ?? this.knownIn(value, this.knownAlone)
        insides.set(value, inside)
        return inside.flatMap((piece) => (piece.is === 'value' ? [{ start: start + piece.start, end: start + piece.end, placeholder: piece.text }] : []))
      }
      const whole = parts.filter((part) => part.start === start && part.end === end)
      let placeholder = whole.find((part) => 'placeholder' in part)?.placeholder ?? this.exact.get(value)
      if (placeholder === undefined) {
        const alone = parts.every((part) => 'type' in part && part.rest)
        placeholder = this.table.placeholderFor(whole.find((part) => 'type' in part)?.type ?? MANUAL_TYPE, value, alone ? before : undefined)
      }
      for (const part of parts) {
        if (!('type' in part) || part.rest) continue
        const found = text.slice(part.start, part.end)
        if (!this.exact.has(found)) this.table.placeholderFor(part.type, found)
      }
      const type = this.spelled && this.table.valueOf(placeholder) !== value ? parsePlaceholder(placeholder)?.type : undefined
      if (type !== undefined) placeholder = this.table.spelled(type, value)
      last = { end, placeholder }
      return [{ start, end, placeholder }]
    })
  }

  /**
   * The secrets of the table in `text` that a longer value of `pieces` broke: it overlaps a part of each and was taken
   * first. joined() hides both as one; without this the other part of the secret would stay open.
   */
  private broken(text: string, pieces: readonly Piece[]): Hidden[] {
    const taken = pieces.filter(({ is }) => is === 'value')
    const open = piecesOf(text).filter(({ is }) => is === 'open')
    return this.knownAlone.flatMap((value) => {
      if (value.others !== null || !text.includes(value.spelling)) return []
      let next = 0
      return open.flatMap((piece) => this.cut(piece, value)).flatMap(({ is, start, end, text: placeholder }) => {
        if (is !== 'value') return []
        while (next < taken.length && taken[next]!.end <= start) next++
        for (let at = next; at < taken.length && taken[at]!.start < end; at++) {
          if (taken[at]!.start > start || taken[at]!.end < end) return [{ start, end, placeholder }]
        }
        return []
      })
    })
  }

  /** `text` in pieces, each value of `known`, the table's, in it a piece of its own, a longer value first. */
  private knownIn(text: string, known: readonly KnownValue[] = this.known): Piece[] {
    const mayHold = lookingIn(text)
    let pieces: Piece[] | null = null
    for (const value of known) {
      // A value masked since still stands in the text looked in: its pattern finds nothing.
      if (mayHold(value)) pieces = (pieces ?? piecesOf(text)).flatMap((piece) => (piece.is === 'open' ? this.cut(piece, value) : [piece]))
    }
    return pieces ?? [{ text, start: 0, end: text.length, is: 'open' }]
  }

  /**
   * `piece` with `value` in it, in each spelling, as pieces of their own: its placeholder. Another spelling stays inside a
   * kept identifier, and one that is itself a value of the table gets its own.
   */
  private cut(piece: Piece, value: KnownValue): Piece[] {
    const { text } = piece
    const pieces: Piece[] = []
    let from = 0
    const open = (to: number): void => {
      if (to > from) pieces.push({ text: text.slice(from, to), start: piece.start + from, end: piece.start + to, is: 'open' })
    }
    const take = (at: number, end: number, placeholder: string): void => {
      open(at)
      const start = at + (value.head?.length ?? 0)
      if (value.head !== undefined) pieces.push({ text: value.head.placeholder, start: piece.start + at, end: piece.start + start, is: 'value' })
      pieces.push({ text: placeholder, start: piece.start + start, end: piece.start + end, is: 'value', after: value.after })
      from = end
    }
    const { spelling, placeholder, others, whole } = value
    if (others === null && !whole) {
      // By the string itself: a piece masked by hand may be too long for a pattern.
      for (let at = text.indexOf(spelling); at !== -1; at = text.indexOf(spelling, from)) take(at, at + spelling.length, placeholder)
    } else {
      const itself = whole ? wholeWord(literal(spelling)) : literal(spelling)
      value.pattern ??= new RegExp([itself, ...(others === null ? [] : [others.pattern])].join('|'), 'gu')
      let kept: [number, number][] | undefined
      for (const { 0: found, index: start } of text.matchAll(value.pattern)) {
        const end = start + found.length
        if (found !== spelling) {
          kept ??= keptSpans(text, this.keep)
          if (kept.some(([low, high]) => low <= start && end <= high)) continue
        }
        take(start, end, found === spelling ? placeholder : (this.exact.get(found) ?? placeholder))
      }
    }
    if (pieces.length === 0) return [piece]
    open(text.length)
    return pieces
  }

  /**
   * `value` — a record of `shape`, or an array of them — with the agent's text masked by text(): every field but the
   * kept ones and the nested records, at any depth, its keys included (HistoryShape). Arrays and objects are copied.
   * With settings that cannot be read such a key, a path or a name the agent or a person wrote, is `Not shown <n>`: one
   * line for all of them would leave one key of the object.
   */
  masked<T>(value: T, shape: HistoryShape): T {
    const text: MaskText = (each, name) => this.text(each, name)
    return this.settings === 'unreadable' ? shaped(value, shape, text, (_key, at) => `Not shown ${at + 1}`) : shaped(value, shape, text)
  }

  /** Whether each text is NOT_SHOWN: the settings or the table could not be read. */
  get showsNothing(): boolean {
    return this.settings === 'unreadable'
  }

  /** The values of the Session's table, those this masker found included. */
  get values(): string[] {
    return Object.values(this.table.snapshot().values)
  }

  /** The Session's table as it is now, the values this masker found included. */
  snapshot(): PlaceholderTableSnapshot {
    return this.table.snapshot()
  }

  /** The real value behind `placeholder` in the Session's table, the values this masker found included; undefined for another's. */
  valueOf(placeholder: string): string | undefined {
    return this.table.valueOf(placeholder)
  }

  /**
   * What its masking depends on besides the text: the table as the masker was made with it, the detectors' settings and the
   * kept path. Two maskers of one mark mask a text alike: a caller may keep what one masked for the other (worfy-polish
   * ticket 247).
   */
  get mark(): TableMark {
    return { count: this.count, basis: this.basisOf(this.had, this.count) }
  }

  /** The table with what this masker found, as the store last had it from this masker (hold, save). */
  get markNow(): TableMark {
    if (this.marked?.held !== this.held) {
      const now = JSON.parse(this.held) as PlaceholderTableSnapshot
      const count = Object.keys(now.values).length
      this.marked = { held: this.held, mark: { count, basis: this.basisOf(now, count) } }
    }
    return this.marked.mark
  }

  /**
   * Whether this masker's table is the one of `mark` with new values behind it, under the same settings: what a masker
   * masked by that one holds here for each text that has none of the new ones (meets, worfy-polish ticket 619).
   */
  goesOnFrom({ count, basis }: TableMark): boolean {
    return count <= this.count && this.basisOf(this.had, count) === basis
  }

  /** The basis of a masker made of the first `count` values of `table`. The foreign placeholders are left out: they are no values, and only the number of a new one depends on them. */
  private basisOf({ values, rests = {}, sought = [], byHand = [] }: PlaceholderTableSnapshot, count: number): string {
    const first = Object.entries(values).slice(0, count)
    const known = new Set(first.map(([placeholder]) => placeholder))
    // Their order is when each was noted, and says nothing.
    const of = (placeholders: readonly string[]): string[] => placeholders.filter((each) => known.has(each)).sort()
    const followed = of(Object.keys(rests)).map((placeholder) => [placeholder, [...rests[placeholder]!].sort()])
    return createHash('sha256').update(JSON.stringify([first, followed, of(sought), of(byHand), this.settings, [...this.keep]])).digest('hex')
  }

  /**
   * Whether a text of `value`, which masked() would mask by `shape`, may hold a value the table got after its first `count`.
   * When none does, a masker of basisOf(count) masks `value` as this one does: a value of the table changes only a text it
   * stands in, in a spelling it is looked for in, and so does its placeholder.
   */
  meets(value: unknown, shape: HistoryShape, count: number): boolean {
    let values = this.later.get(count)
    if (values === undefined) this.later.set(count, (values = this.known.filter(({ at }) => at >= count)))
    const looked = values
    if (looked.length === 0) return false
    let met = false
    shaped(value, shape, (text) => {
      met ||= looked.some(lookingIn(text))
      if (!met) {
        const plain = decoded(text)
        met = plain !== null && looked.some(lookingIn(plain.text))
      }
      return text
    })
    return met
  }

  /** Whether the detectors added to the table since the masker was made: a text masked now may differ from before. */
  grew(): boolean {
    return JSON.stringify(this.table.snapshot()) !== this.before
  }

  /**
   * Whether the store's table is no longer the one this masker knows: the Session's own masker, or another reader, wrote
   * to it, or it cannot be read now. What is masked from here on would miss their values, and a new placeholder could be
   * one they gave: a new masker is made. One that shows nothing stays so.
   */
  outdated(): boolean {
    if (this.showsNothing) return false
    try {
      return this.store.stamp?.(this.session) !== this.stamp
    } catch {
      return true
    }
  }

  /**
   * Has the store keep the values found so far, before a turn of the event loop: whoever masks for the Session meanwhile finds
   * them. In memory where the store can (holdTable): the disk gets them once, by save(). Answers whether it holds some there
   * now that the disk does not have.
   */
  hold(): boolean {
    const now = JSON.stringify(this.table.snapshot())
    if (now === this.held) return false
    if (this.store.holdTable?.(this.session, this.table) !== true) {
      this.save()
      return false
    }
    this.held = now
    this.stamp = this.store.stamp?.(this.session)
    return true
  }

  /**
   * Saves the table when the detectors added to it, or (`held`) when a masker before this one of the same answer left finds in
   * the store's memory (hold). When that fails the masked text goes to the Linked machine all the same
   * (worfy-polish ticket 475), and the table is held in memory: the next read gives each value the same placeholder.
   */
  save(held = false): void {
    if (!held && !this.grew()) return
    this.held = JSON.stringify(this.table.snapshot())
    try {
      this.store.saveTable(this.session, this.table)
    } catch (error) {
      console.warn('[masking] the values found in a text for a Linked machine were not saved', error)
      this.store.holdTable?.(this.session, this.table)
    }
    try {
      this.stamp = this.store.stamp?.(this.session)
    } catch {
      // It cannot be read now: outdated() says so.
    }
  }
}

/** For this long after the system refused a file for good no other read of readToShow under that key waits. */
const NO_WAIT_MS = 5_000
/** The key of the tables: they lie in one file, whatever the Project. */
const TABLES = 'the tables'
/** When the system last refused readToShow for good, by its key and performance.now(). */
const gaveUpAt = new Map<string, number>()

/**
 * What `read` gives, the settings or a table, for a text that is only shown: on a Linked machine, or in the preview of the
 * input field. Tried again while the system refuses the file (readAgain), but not waited for over and over: each event and
 * each character typed asks for it. `key`: the folder of the settings, so a file of one Project does not hurry the read of
 * another's, or TABLES.
 */
function readToShow<T>(key: string, read: () => T): T {
  try {
    const got = readAgain(read, { wait: performance.now() - (gaveUpAt.get(key) ?? -Infinity) >= NO_WAIT_MS })
    gaveUpAt.delete(key)
    return got
  } catch (error) {
    if (refusedBySystem(error)) gaveUpAt.set(key, performance.now())
    throw error
  }
}

/**
 * The settings `read` gives for a text of a Linked machine from the folder `cwd` (readToShow). Throws when they hide
 * own words that are lost, too: such a text is hidden in Mask whatever the mode. No wait passes that by, so none is noted.
 */
export function settingsForLinked(cwd: string, read: () => ReadMaskingSettings | null): MaskingSettings | null {
  const settings = readToShow(cwd, read)
  const missing = settings === null ? null : wordsMissing(settings)
  if (missing !== null) throw new Error(missing)
  return settings
}

/** The store in place of one that cannot be read: no value is known, and nothing is saved. */
const NO_TABLES: HistoryMasking['store'] = { table: () => new PlaceholderTable(), saveTable: () => undefined }

/**
 * The HistoryMasker of each Session of the Project at `cwd`, by its settings read once now (see HistoryMasker). One whose
 * table cannot be read shows no text, on every level: nothing says what was hidden.
 */
export function historyMaskers(deps: HistoryMasking, cwd: string): (session: MaskedSession) => HistoryMasker {
  const unreadable = (session: MaskedSession): HistoryMasker => new HistoryMasker(NO_TABLES, session, cwd, 'unreadable')
  let settings: MaskingSettings | null
  try {
    settings = settingsForLinked(cwd, () => deps.settings(cwd))
  } catch (error) {
    console.warn('[masking] could not read the Masking settings; a Linked machine is shown no text', error)
    return unreadable
  }
  const detect = settings === null || enabledCategories(settings.level, settings.categories).size === 0 ? null : { ...settings, mode: 'mask' as const }
  return (session) => {
    try {
      const table = readToShow(TABLES, () => deps.store.table(session))
      const store: HistoryMasking['store'] = {
        table: () => table,
        saveTable: (of, next) => deps.store.saveTable(of, next),
        holdTable: (of, next) => deps.store.holdTable?.(of, next) ?? false,
        // A store that has none is asked for the table itself.
        stamp: (of) => (deps.store.stamp === undefined ? JSON.stringify(deps.store.table(of).snapshot()) : deps.store.stamp(of)),
      }
      return new HistoryMasker(store, session, cwd, detect)
    } catch (error) {
      console.warn('[masking] could not read the table of a Session; a Linked machine is shown no text of it', error)
      return unreadable(session)
    }
  }
}

/** The Masking of one Session: its table, the identifiers it keeps, and whether the model has had MODEL_LINE. */
export class SessionMasker {
  /** The table while the store has none: the Session does not know its Vendor id yet, or the file cannot be read (saveOrHold). */
  private pending: PlaceholderTable | null = null
  /** The Vendor id the table is under in the store, though it may have none there yet; null before the first id and while `pending` waits to be saved. */
  private savedAs: string | null = null
  /** The table of the Node's last Session is in this one's (takeOver); true from the start for a Session of no Node. */
  private tookOver: boolean
  /** The Vendor id the Node names this Session by (noteNode). */
  private notedAs: string | null = null
  private readonly keep: Set<string>
  /** MODEL_LINE for the model: `sent` — with a message whose turn has not begun, so the model may never see it. */
  private line: 'due' | 'sent' | 'given'
  /** The masked copies this masker made: they are not masked again (maskedFile). */
  private readonly copies = new Set<string>()
  /** What this Session's settings are read with, for each reader of them (MaskingMemory). */
  readonly memory: MaskingMemory

  constructor(
    private readonly deps: SessionMasking,
    private readonly vendor: VendorId,
    private readonly cwd: string,
    resume: string | undefined,
    /** The Node the Session runs on; absent: none, and it takes over no table. */
    private readonly node?: MaskedNode,
  ) {
    this.tookOver = node === undefined
    this.keep = new Set([cwd])
    const hadTable = resume !== undefined && this.hasTable(resume)
    this.memory = newMaskingMemory(hadTable)
    // A resumed conversation with a table has had the line, unless the table was filled by something else (lineDue).
    this.line = hadTable && deps.store.lineDue?.({ vendor, id: resume }) !== true ? 'given' : 'due'
    if (resume !== undefined) this.savedAs = resume
  }

  /** Whether the conversation `resume` has a table. Throws in Masking's words when the store cannot be read: without it nothing says what was masked. */
  private hasTable(resume: string): boolean {
    try {
      return readAgain(() => !empty(this.tableOf(resume)))
    } catch (error) {
      throw notResumed(error)
    }
  }

  /**
   * The Session starts under `id`: a table that a read for a Linked machine fills there moves with it to the id of its Codex
   * thread. It takes over the one of the Node's last Session now, so whoever reads it from the store finds it whole. A failure is logged only: the next use of the table tries again (tableFor).
   */
  started(id: string): void {
    try {
      if (this.node === undefined) this.moveTo(id)
      else this.tableFor(id)
    } catch (error) {
      console.warn('[masking] could not read the table of the Node’s last Session', error)
    }
  }

  /** Identifiers this Session's messages carry as they are from now on. */
  keepUnmasked(names: readonly string[]): void {
    for (const name of names) if (name.trim() !== '') this.keep.add(name)
  }

  /**
   * The text and attachments masked, as worfy's queue, `prompt` event and draft keep them; `id` is the
   * Vendor's id of the Session, null while unknown. `choice.override` masks by the shield's level instead of the
   * Project's; Send as is stays closed here: only the driver gets its values (forDriver).
   * Attachments that are not text files, or that nothing was found in, stay as they are. Throws MaskingUnreadable.
   */
  message(text: string, attachments: readonly Attachment[], id: string | null, choice: MessageMasking = {}): MaskedMessage {
    const settings = this.settingsNow(choice.override)
    if (settings === null) return { text: this.firstOnesOf(text, choice.reveal, id), attachments: [...attachments], notices: [] }
    // Its placeholders are about to be with the agent for good: no pause before the next try.
    this.deps.store.saveHeld?.()
    const table = this.readTable(id)
    const before = JSON.stringify(table.snapshot())
    // A value typed beside one sent as is goes as it was typed too: it needs a placeholder of its own spelling.
    const spelled = (choice.reveal ?? []).length > 0
    const masked: MaskedMessage = { text: firstOnes(maskAround(text, this.keep, settings, table, true, spelled), choice.reveal, table), attachments: [], notices: [] }
    for (const each of attachments) {
      const file = this.maskedFile(each, settings, table)
      if (typeof file === 'string') masked.notices.push(file)
      else masked.attachments.push(file)
    }
    if (JSON.stringify(table.snapshot()) !== before) this.saveNow(id, table)
    return masked
  }

  /**
   * The text of a masked message (message()) as the driver gives it to the agent: the placeholders of Send as is
   * opened to their values in the Session's table, then MODEL_LINE when it goes with it (withModelLine). worfy's
   * `prompt` event, queue and draft keep the placeholders; the agent's own transcript holds this text. Of a message
   * masked by another table (`choice.maskedIn`: a fresh Session took the queue over) only a placeholder that stands for
   * the same value here is opened; none is while the table cannot be read, and the message goes: `tell` gets the notice.
   */
  forDriver(text: string, attachments: readonly Attachment[], id: string | null, choice: CarriedMasking = {}, tell: (notice: string) => void = () => undefined): string {
    this.noteCopies(attachments, id)
    return this.withModelLine(this.opened(text, id, choice, tell), attachments, choice.override)
  }

  /**
   * The masked copies among `attachments` are this Session's now, one of a queue of another Session too: they stay as long as
   * its table (src/main/masking/copies.ts). A failure costs no message: such a copy stays its month.
   */
  private noteCopies(attachments: readonly Attachment[], id: string | null): void {
    const copies = attachments.flatMap((each) => (each.kind === 'file' && this.isMaskedCopy(each.path) ? [basename(dirname(each.path))] : []))
    if (copies.length === 0) return
    try {
      readAgain(() => {
        const table = this.tableFor(id)
        if (copies.every((each) => table.copies.has(each))) return
        for (const each of copies) table.copies.add(each)
        this.save(id, table)
      })
    } catch (error) {
      console.warn('[masking] could not note the masked copies of attached files in the table of the Session', error)
    }
  }

  private opened(text: string, id: string | null, { maskedIn, reveal = [] }: CarriedMasking, tell: (notice: string) => void): string {
    // The table is read only when there is something to open.
    if (maskedIn === undefined || reveal.length === 0) return text
    try {
      return readAgain(() => {
        const same = reveal.filter((placeholder) => this.sameValue(placeholder, id, maskedIn))
        return same.length === 0 ? text : revealIn(text, same, this.tableFor(id))
      })
    } catch (error) {
      console.warn('[masking] could not read the table of the Session; the values sent as is go as their placeholders', error)
      if (reveal.some((placeholder) => text.includes(placeholder))) tell('worfy: the values opened in this message could not be read, so the agent gets their placeholders')
      return text
    }
  }

  /**
   * A turn of the messages given to the driver has begun: a line sent with one is given, in the store too. `another`: in
   * another conversation than the one before it (/clear), whose model has had no line but that one. rekey then keeps so.
   */
  turnBegan(id: string | null, another = false): void {
    if (this.line === 'sent') {
      this.line = 'given'
      if (id !== null && !another) this.noteLineGiven(id)
    } else if (another) this.line = 'due'
  }

  /** The process went, or gave a result, and no turn of the messages it was given began: a line sent with one is due again. */
  turnNeverBegan(): void {
    if (this.line === 'sent') this.line = 'due'
  }

  /**
   * `text` with MODEL_LINE at its end when it is the first masked message of the Session; as it is otherwise, and
   * with Masking off (the Project's, or `override`'s, the shield's for this message): a text that only looks masked
   * gets no line.
   */
  withModelLine(text: string, attachments: readonly Attachment[], override?: MaskingOverride): string {
    const line = this.modelLineFor(text, attachments, override)
    if (line === text) return text
    this.line = 'sent'
    return line
  }

  /**
   * A paste into the input field (ticket 06), masked into the Session's table at once: by the Project's settings, or
   * by `override`, the level, categories and mode the shield's menu chose for this message, which the Project's
   * settings never take. Detect only and Masking off give the text as it is, and so do settings that cannot be read and a
   * table that cannot be read or written: the text stays in the field then, and its send is refused. Each spelling of a value has a placeholder of its own.
   */
  paste(text: string, id: string | null, override?: MaskingOverride): string {
    try {
      const settings = this.settingsNow(override, { pasted: true })
      return settings === null ? text : this.maskedPiece(text, id, settings, true, this.readTable(id))
    } catch (error) {
      if (error instanceof MaskingUnreadable) return text
      throw error
    }
  }

  /** What is typed into "Other" of a question, masked for the agent, which gets it at once. Throws MaskingUnreadable. */
  answer(text: string, id: string | null): string {
    const settings = this.settingsNow()
    if (settings === null) return text
    // As in message().
    this.deps.store.saveHeld?.()
    return this.maskedPiece(text, id, settings, false, this.readTable(id))
  }

  private maskedPiece(text: string, id: string | null, settings: MaskingSettings, spelled: boolean, table: PlaceholderTable): string {
    const before = JSON.stringify(table.snapshot())
    const masked = maskAround(text, this.keep, settings, table, false, spelled)
    if (JSON.stringify(table.snapshot()) !== before) this.saveNow(id, table)
    return masked
  }

  /** «Mask» on a selection of the input field: the piece's placeholder in this Session, whatever the level; the one it has already, of any type. */
  maskPiece(value: string, id: string | null): string {
    const table = this.tableFor(id)
    const before = JSON.stringify(table.snapshot())
    const placeholder = table.hide(value)
    if (JSON.stringify(table.snapshot()) !== before) this.save(id, table)
    return placeholder
  }

  /**
   * What the driver gets for `text` sent now with `choice` (Preview for the model): masked, with the placeholders of
   * Send as is opened and MODEL_LINE when it would go with it. A copy of the table takes the values found: nothing is
   * written. The text only: an attachment's masked copy is made at the send.
   */
  preview(text: string, id: string | null, choice: MessageMasking = {}): string {
    const settings = this.settingsNow(choice.override, { shown: true })
    if (settings === null && !hasPlaceholder(text)) return text
    let table: PlaceholderTable
    try {
      // Asked at each character typed: read again with no pause.
      table = PlaceholderTable.restore(this.readTable(id, false).snapshot())
    } catch (error) {
      // A message at Off goes without the table, its placeholders as they stand (firstOnesOf, opened).
      if (settings === null) return text
      throw error
    }
    const found = settings === null ? text : maskAround(text, this.keep, settings, table, true, (choice.reveal ?? []).length > 0)
    const masked = revealIn(firstOnes(found, choice.reveal, table), choice.reveal, table)
    return this.modelLineFor(masked, [], choice.override, true)
  }

  /**
   * The review sheet of a long paste (ticket 07): the values of `text` of every category, where each stands, and those
   * of `categories` with the placeholder the model gets for it once paste(text, id, exactlyCategories(categories)) put it
   * into the field and it is sent. As the paste,
   * the Project's own words count and its kept names stay; a copy of the table takes the values: nothing is written.
   */
  review(text: string, id: string | null, categories: readonly MaskingCategory[]): PasteReview {
    const table = PlaceholderTable.restore(this.readTable(id).snapshot())
    const all = this.settingsNow(exactlyCategories(CATEGORIES), { pasted: true })
    const chosen = this.settingsNow(exactlyCategories(categories), { pasted: true })
    const place = ({ start, end, category }: MaskedValue): ReviewedValue => ({ start, end, category })
    return {
      ...(all?.ownWordsLost === undefined ? {} : { ownWordsLost: all.ownWordsLost }),
      found: all === null ? [] : valuesAround(text, this.keep, all, table, false).map(place),
      // Numbered as the paste numbers them, each spelling, and shown by the first one of the value.
      planned: chosen === null ? [] : valuesAround(text, this.keep, chosen, table, false).map((value) => ({ ...place(value), placeholder: table.first(table.spelled(value.type, value.value)) })),
    }
  }

  /** The real values of the Session's table, by placeholder: what the input field shows of a masked piece. */
  values(id: string | null): Record<string, string> {
    return this.snapshot(id).values
  }

  /** The Session's table as it is now. */
  snapshot(id: string | null): PlaceholderTableSnapshot {
    return this.tableFor(id).snapshot()
  }

  /** The level, categories and mode of the Project the Session is in; null outside a Project. May throw. */
  projectSettings(): MaskingOverride | null {
    const settings = readAgain(() => this.deps.settings(this.cwd, this.memory))
    if (settings === null) return null
    return { level: settings.level, ...(settings.categories === undefined ? {} : { categories: settings.categories }), mode: settings.mode ?? 'mask' }
  }

  /**
   * «Always mask»: the real value of `placeholder` goes on the own word list of the Project the Session is in, and counts as
   * hidden by hand in this Session. When the table cannot be saved, the next text that has the word notes it again.
   */
  alwaysMask(placeholder: string, id: string | null): void {
    const table = this.tableFor(id)
    const value = table.valueOf(placeholder)
    if (value === undefined) throw new Error(`${placeholder} is not a masked value of this Session`)
    if (this.deps.addOwnWord === undefined) throw new Error('this Session has no own word list to add to')
    this.deps.addOwnWord(this.cwd, value)
    const before = JSON.stringify(table.snapshot())
    table.noteByHand(placeholder)
    if (JSON.stringify(table.snapshot()) === before) return
    try {
      this.save(id, table)
    } catch (error) {
      console.warn('[masking] could not note a value of «Always mask» in the table of the Session', error)
    }
  }

  /** `text` as withModelLine would give it, the line not counted as sent. */
  private modelLineFor(text: string, attachments: readonly Attachment[], override?: MaskingOverride, shown = false): string {
    if (this.line !== 'due' || this.maskingOff(override, shown)) return text
    const masked = hasPlaceholder(text) || attachments.some((each) => each.kind === 'file' && this.isMaskedCopy(each.path))
    if (!masked) return text
    return text.trim() === '' ? MODEL_LINE : `${text}\n\n${MODEL_LINE}`
  }

  /**
   * Whether `path` is a masked copy (maskedFile), this masker's or not: a queue handed over, or kept by a restart, brings
   * the copies of the Session before, and this model has not had the line for them. Nothing else lies in copiesDir.
   */
  private isMaskedCopy(path: string): boolean {
    return dirname(dirname(path)) === this.deps.copiesDir
  }

  /**
   * firstOnes by the Session's table, read only for a text with a placeholder; one that cannot be read leaves the text as
   * it is. What the person opened is read again at the delivery, which tells of a failure (opened).
   */
  private firstOnesOf(text: string, reveal: readonly string[] = [], id: string | null): string {
    if (!hasPlaceholder(text)) return text
    try {
      return firstOnes(text, reveal, readAgain(() => this.tableFor(id)))
    } catch (error) {
      console.warn('[masking] could not read the table of the Session; the placeholders of the message stay', error)
      return text
    }
  }

  /** Whether `placeholder` of a message masked in another Session, or in this one, stands for the same value here. */
  private sameValue(placeholder: string, id: string | null, { masker, id: other }: NonNullable<CarriedMasking['maskedIn']>): boolean {
    if (masker === this || (other !== null && other === id)) return true
    const value = other === null ? undefined : masker.tableOf(other).valueOf(placeholder)
    return value !== undefined && value === this.tableFor(id).valueOf(placeholder)
  }

  /** Tells the store that the model has had the line; a failure costs the line once more after a restart, not the message. */
  private noteLineGiven(id: string): void {
    try {
      this.deps.store.lineGiven?.({ vendor: this.vendor, id })
    } catch (error) {
      console.warn('[masking] could not note that the line for the model was given', error)
    }
  }

  /**
   * The Session learned its Vendor id (`init`): the table goes under it. A failure is logged only, and the Session goes on:
   * the next use of the table tries again (tableFor).
   */
  rekey(id: string): void {
    try {
      this.moveTo(id)
    } catch (error) {
      console.warn('[masking] could not read the table of the Session for its new id', error)
    }
  }

  /** The table goes under `id` (saveOrHold). Throws when the one to move cannot be read. */
  private moveTo(id: string): void {
    if (this.savedAs === id) return
    const table = this.savedAs === null ? this.pending : this.tableOf(this.savedAs)
    if (table === null || (empty(table) && table.copies.size === 0)) {
      // A read for a Linked machine may fill the table under this id: after /clear it moves from here (worfy-polish ticket 482).
      this.pending = null
      this.savedAs = id
    } else this.saveOrHold(id, table)
  }

  /**
   * Saves `table` under `id`. When that fails the table is not lost (worfy-polish ticket 475): a placeholder it gave would
   * stand for another value next. The store holds it and writes it later; while the file cannot even be read it waits here
   * for the next use, and false is answered.
   */
  private saveOrHold(id: string, table: PlaceholderTable): boolean {
    const whole = PlaceholderTable.restore(table.snapshot())
    try {
      // While it waited, a read for a Linked machine may have added to the one in the store.
      whole.takeOver(this.tableOf(id).snapshot())
      this.save(id, whole)
      return true
    } catch (error) {
      console.warn('[masking] could not save the table of the Session; it stays in memory for now', error)
      const held = this.deps.store.holdTable?.({ vendor: this.vendor, id }, whole, this.line === 'given') === true
      this.pending = held ? null : whole
      this.savedAs = held ? id : null
      return held
    }
  }

  /**
   * The settings a text is masked by: the Project's, or `override` in place of their level, categories and mode, the
   * own word list kept. Null when they turn no category on. Throws MaskingUnreadable when they cannot be read, but for an
   * `override` that hides no own words, as Send as is of the whole message does: the Project says nothing it lacks. So
   * they are when they hide own words and those were lost (wordsMissing).
   * `shown`: for a text that goes nowhere (readToShow). `pasted`: for a paste on its way into the input field, whose
   * `override` leaves lost own words out in a Project that hides none; the message is asked for them at its send.
   */
  private settingsNow(override?: MaskingOverride, { shown = false, pasted = false } = {}): ReadMaskingSettings | null {
    const read = (): ReadMaskingSettings | null => this.deps.settings(this.cwd, this.memory)
    let settings: ReadMaskingSettings | null
    try {
      settings = shown ? readToShow(this.cwd, read) : readAgain(read)
    } catch (error) {
      if (override === undefined || (override.mode !== 'detect' && enabledCategories(override.level, override.categories).has('ownWords'))) throw new MaskingUnreadable(error)
      settings = null
    }
    if (override !== undefined) {
      const { level, mode } = override
      const hidesNone = settings !== null && settings.ownWordsLost !== undefined && (settings.mode === 'detect' || wordsMissing(settings) === null)
      const categories = pasted && hidesNone ? { ...override.categories, ownWords: false } : override.categories
      settings = { level, mode, ...(categories === undefined ? {} : { categories }), ...(settings?.ownWords === undefined ? {} : { ownWords: settings.ownWords }), ...(settings?.ownWordsLost === undefined ? {} : { ownWordsLost: settings.ownWordsLost }) }
    }
    const missing = settings === null || settings.mode === 'detect' ? null : wordsMissing(settings)
    if (missing !== null) throw new MaskingUnreadable(missing)
    return settings === null || enabledCategories(settings.level, settings.categories).size === 0 ? null : settings
  }

  /** Why a message with `override`, masked before, does not go now: the settings cannot be read any more; null when it may. */
  unreadable(override?: MaskingOverride): string | null {
    try {
      this.settingsNow(override)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }

  /** Whether Masking is off for a message with `override`; settings that cannot be read do not say so. */
  private maskingOff(override?: MaskingOverride, shown = false): boolean {
    try {
      return this.settingsNow(override, { shown }) === null
    } catch {
      return false
    }
  }

  private tableOf(id: string): PlaceholderTable {
    return this.deps.store.table({ vendor: this.vendor, id })
  }

  /**
   * tableFor for a text on its way to the agent, or its preview: read again while the system refuses the file (readAgain;
   * `wait` as there). Throws MaskingUnreadable, as settings that cannot be read do: the person has the same way out.
   */
  private readTable(id: string | null, wait = true): PlaceholderTable {
    try {
      return readAgain(() => this.tableFor(id), { wait })
    } catch (error) {
      throw new MaskingUnreadable(storeRefused(error))
    }
  }

  /** Read from the store each time: what else writes the Session's table (the input field) is seen. */
  private tableFor(id: string | null): PlaceholderTable {
    if (id === null) return (this.pending ??= new PlaceholderTable())
    this.moveTo(id)
    // A copy: what a refused message adds to it is not kept.
    const table = this.pending === null ? this.tableOf(id) : PlaceholderTable.restore(this.pending.snapshot())
    if (!this.tookOver) this.takeOver(id, table)
    this.noteNode(id, table)
    return table
  }

  /**
   * Adds the table of the Node's last Session to `table`, this Session's under `id`, and saves it. When it cannot be
   * saved, `table` is right all the same, and the next use adds it again. What a copy each costs: MaskingStore.
   */
  private takeOver(id: string, table: PlaceholderTable): void {
    const last = this.node === undefined ? null : (this.deps.store.sessionOfNode?.(this.node) ?? null)
    if (last !== null && (last.vendor !== this.vendor || last.id !== id)) {
      const before = JSON.stringify(table.snapshot())
      // The copies of its files stay its own: of a queue that comes from it, each is noted as this agent gets it (noteCopies).
      table.takeOver({ ...this.deps.store.table(last).snapshot(), copies: [] })
      if (JSON.stringify(table.snapshot()) !== before && !this.saveOrHold(id, table)) return
    }
    this.tookOver = true
  }

  /** The Node names this Session as its last one with a table. The store keeps what the disk refused; a file that cannot be read is logged, and the next use tries again. */
  private noteNode(id: string, table: PlaceholderTable): void {
    if (this.node === undefined || !this.tookOver || this.notedAs === id || empty(table)) return
    try {
      this.deps.store.noteNode?.(this.node, { vendor: this.vendor, id })
      this.notedAs = id
    } catch (error) {
      console.warn('[masking] could not note the Session on its Node', error)
    }
  }

  /** save for a text on its way to the agent: throws MaskingUnreadable, as readTable does. */
  private saveNow(id: string | null, table: PlaceholderTable): void {
    try {
      readAgain(() => this.save(id, table))
    } catch (error) {
      throw new MaskingUnreadable(storeRefused(error))
    }
  }

  private save(id: string | null, table: PlaceholderTable): void {
    if (id === null) {
      this.pending = table
      return
    }
    this.deps.store.saveTable({ vendor: this.vendor, id }, table, this.line === 'given')
    this.savedAs = id
    this.pending = null
    this.noteNode(id, table)
  }

  /** The attachment as the agent gets it, or the notice of a text file left out (leftOut). */
  private maskedFile(attachment: Attachment, settings: MaskingSettings, table: PlaceholderTable): Attachment | string {
    if (attachment.kind !== 'file' || this.copies.has(attachment.path)) return attachment
    let text: string | null = null
    try {
      if (statSync(attachment.path).size <= MASKED_FILE_LIMIT_BYTES) text = textOf(readFileSync(attachment.path))
      // Whether it is text at all: its start tells, as the whole would.
      else if (startIsText(attachment.path)) return leftOut(attachment.name, `a text file over ${MASKED_FILE_LIMIT_BYTES / 2 ** 20} MB is not masked, and its values could reach the agent`)
    } catch {
      return attachment
    }
    // null: the content goes as it is.
    let masked = text === null ? null : maskAround(text, this.keep, settings, table, false)
    if (masked === text) masked = null
    // A file of the Project goes by its own path then: the agent may edit it there.
    if (masked === null && !attachment.copied) return attachment
    const name = basename(attachment.path)
    const nameNow = maskedName(name, this.keep, settings, table)
    if (masked === null && nameNow === name) return attachment
    const copy = join(this.deps.copiesDir, randomUUID(), nameNow)
    try {
      mkdirSync(dirname(copy), { recursive: true })
      if (masked === null) copyFileSync(attachment.path, copy, constants.COPYFILE_FICLONE)
      else writeFileSync(copy, masked)
    } catch (error) {
      console.warn('[masking] could not write the masked copy of an attached file; it is left out', error)
      return leftOut(attachment.name, 'its masked copy could not be written to worfy’s data folder')
    }
    this.copies.add(copy)
    return { ...attachment, path: copy, size: masked === null ? attachment.size : Buffer.byteLength(masked), copied: true }
  }
}
