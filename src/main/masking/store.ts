// The store of Masking (worfy-prompt-privacy ticket 04): the table "placeholder → value" of each Session and the
// own word list of each Project, in one file of worfy's data folder, masking/store.json. The values are the
// secrets Masking hid from the model, so the file is a FileSecretStore (src/main/link/secrets.ts): 0600 in a 0700
// folder, as ssh keeps its keys, and not Electron's safeStorage, for the reason secrets.ts gives (the epic's spec,
// the table and the settings; ADR-0111). A file that cannot be read is set aside there and the store starts without tables.
// The own words lost with it are noted for each Project (lostWords): an empty list would let them through unmasked, so
// words() throws until the person saves the list again (worfy-polish ticket 437).
//
// - Keys: `table:<vendor>:<id>` — a Session's table, by the Vendor's id of the Session (Claude Code's session id,
//   Codex's thread id); `words:<project id>` — a Project's own word list. The word list lies here and not in the
//   Project's settings.json (advisor's decision 6): in plain text it is seen in the Project's settings view only.
// - Life of a table (advisor's decision 2): a Session is never deleted, a finished one goes to the Archive
//   (ADR-0076), so its table lives as long as its history — until Claude Code deleted its transcript by
//   `cleanupPeriodDays`, or Codex its rollout. pruneWithoutHistory drops the tables whose Session has none left.
//   A table saved within the last FRESH_MS is kept: the agent may not have written the transcript of a new Session
//   yet. A check that fails, or whose folder is on a disk that is not there now, keeps the table too: a table lost is a value the chat can no longer show.
// - «Fork from here» gives the copy a table of its own (copyTable, worfy-polish ticket 304): the source's whole one, also
//   when the copy ends at an earlier message, so no number of the source is given out again. It is saved anew, so
//   FRESH_MS counts from the fork, and from then on neither table changes the other.
// - `node:<project id>/<node id>` — the Session with a table that ran last on a Node (worfy-polish ticket 308). The draft
//   of an input field and a queue belong to the Node and hold placeholders, so the Node's next Session takes that
//   table over (SessionMasker). The pointer also finds the table of a Session that had no turn yet, whose id the Node
//   does not keep. main does not know which Nodes have a draft: the table a Node names is kept without history
//   too, while the Node is on the Canvas; one deleted or archived has lost its drafts (dropGoneDrafts in the renderer).
import { readdirSync } from 'node:fs'
import { lstat, readdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { PlaceholderTable } from '../../shared/masking/placeholders'
import type { MaskedValues } from '../../shared/masking/shown'
import { OwnWordsLost } from '../../shared/masking/unreadable'
import { PROJECT_ID_HASH_SUFFIX } from '../../shared/projects/project-id'
import { vendorIdSchema, type VendorId } from '../../shared/vendors/vendor'
import { FileSecretStore, type ListedSecretStore } from '../link/secrets'
import { dataRoot } from '../storage/paths'
import { claudeTranscriptLeft, linkLeads } from '../work-track/transcripts'

/** A Session whose table the store keeps: its Vendor and the Vendor's id of it. */
export interface MaskedSession {
  vendor: VendorId
  id: string
}

/** A Node of a Project's Layout: what a Session's drafts and queue stay with when another Session comes to it. */
export interface MaskedNode {
  projectId: string
  nodeId: string
}

/** How long a newly saved table is kept whatever its history says. */
export const FRESH_MS = 60 * 60_000

const TABLE = 'table:'
const WORDS = 'words:'
const NODE = 'node:'

const tableSchema = z.object({
  version: z.literal(1),
  values: z.record(z.string(), z.string()),
  foreign: z.array(z.string()).default([]),
  rests: z.record(z.string(), z.array(z.string())).optional(),
  sought: z.array(z.string()).optional(),
  byHand: z.array(z.string()).optional(),
  copies: z.array(z.string()).optional(),
  /** Epoch milliseconds of the last save; 0 when unknown. */
  savedAt: z.number().default(0),
  /** The model of the Session has not had MODEL_LINE from worfy yet: see lineDue. */
  lineDue: z.boolean().optional(),
})
const wordsSchema = z.array(z.string())
/** In place of a list: the name the damaged file with it is kept under. */
const lostWordsSchema = z.object({ lost: z.string() })
const pointerSchema = z.object({ vendor: vendorIdSchema, id: z.string().min(1) })

/** The store file in worfy's data folder `root`: <root>/masking/store.json. */
export function maskingFile(root: string = dataRoot()): string {
  return join(root, 'masking', 'store.json')
}

let shared: MaskingStore | undefined

/**
 * The one MaskingStore of the app, over maskingFile() of the data folder (worfy-prompt-privacy ticket 05): the own word
 * lists of Project settings and, with ticket 03, the tables of Session.send. Every user of the file takes this
 * instance: a second one keeps its own copy of the entries and rewrites the whole file on each set, so it would drop
 * what the other wrote. Made on first use, so the data folder is read then.
 */
export function appMaskingStore(): MaskingStore {
  shared ??= new MaskingStore(maskingFile())
  return shared
}

const tableKey = (session: MaskedSession): string => `${TABLE}${session.vendor}:${session.id}`

const nodeKey = (node: MaskedNode): string => `${NODE}${node.projectId}/${node.nodeId}`

function nodeOf(key: string): MaskedNode {
  const slash = key.indexOf('/')
  return { projectId: key.slice(NODE.length, slash), nodeId: key.slice(slash + 1) }
}

function sessionOf(key: string): MaskedSession | null {
  if (!key.startsWith(TABLE)) return null
  const rest = key.slice(TABLE.length)
  const colon = rest.indexOf(':')
  if (colon <= 0) return null
  const vendor = vendorIdSchema.safeParse(rest.slice(0, colon))
  return vendor.success ? { vendor: vendor.data, id: rest.slice(colon + 1) } : null
}

/** An entry's JSON by `schema`, or undefined when it is none: a broken entry reads as absent. */
function parsed<T extends z.ZodType>(text: string | undefined, schema: T): z.output<T> | undefined {
  if (text === undefined) return undefined
  try {
    const result = schema.safeParse(JSON.parse(text))
    return result.success ? result.data : undefined
  } catch {
    return undefined
  }
}

/**
 * The entries of the store at `file` after it was set aside: the words of each Project of the data folder are lost, but
 * for a Project the text shows to have had none, whole JSON with the entries where a store has them (`secrets`). A Project
 * added later has none to lose.
 */
function lostWords(file: string, damaged: string, setAside: string): Record<string, string> {
  const whole = parsed(damaged, z.object({ secrets: z.record(z.string(), z.unknown()) })) !== undefined
  const projects = readdirSync(dirname(dirname(file))).filter((name) => PROJECT_ID_HASH_SUFFIX.test(name))
  const lost = projects.map((id) => `${WORDS}${id}`).filter((key) => !whole || damaged.includes(JSON.stringify(key)))
  return Object.fromEntries(lost.map((key) => [key, JSON.stringify({ lost: setAside })]))
}

/** The Sessions values() keeps the map of: the texts read with one are kept by it, up to 8 MB (visible-text.ts). */
export const SHOWN_SESSIONS = 4

const sameValues = (one: MaskedValues, other: MaskedValues): boolean => one.size === other.size && [...one].every(([placeholder, value]) => other.get(placeholder) === value)

/** For this long after the disk refused the held tables no read of one tries again. */
const RETRY_MS = 5_000

export interface MaskingStoreOptions {
  /** The store of the entries; a FileSecretStore over the file by default. */
  secrets?: ListedSecretStore
  now?: () => number
}

/**
 * shortcut: the file is read and written whole, and each Session of a Node keeps a whole copy of the Node's table
 * (SessionMasker.takeOver), so it grows with each Wave: 100 Sessions with 2000 values are 9 MB and 80 ms at a start, 300
 * with 20 new values each 42 MB and 280 ms; redo as one table a Node's Sessions share when the store file of a real user passes 20 MB.
 */
export class MaskingStore {
  private readonly secrets: ListedSecretStore
  private readonly now: () => number
  /** The entries of tables the disk refused, by key (holdTable), and the last Sessions of Nodes that wait with one or were refused too (noteNode): they are written after any other write (set). */
  private readonly held = new Map<string, string>()
  /** What values() answered for the Sessions asked last, by key, with the entry each was read from. */
  private readonly shown = new Map<string, { entry: string; values: MaskedValues }>()
  /** performance.now() of the last write of `held` that failed. */
  private refusedAt = 0

  /** Does no I/O: the file is read on first use. */
  constructor(file: string, options: MaskingStoreOptions = {}) {
    this.secrets = options.secrets ?? new FileSecretStore(file, 'masking', (damaged, setAside) => lostWords(file, damaged, setAside))
    this.now = options.now ?? Date.now
  }

  /** The file the store file was set aside as when it could not be read; null otherwise. */
  get setAside(): string | null {
    return this.secrets.setAside ?? null
  }

  /** The entry of the table `key`: the one held in memory, else the saved one. */
  private entry(key: string): string | undefined {
    return this.held.get(key) ?? this.secrets.get(key)
  }

  /**
   * The table of `session` as last saved, or as it is held; an empty one when there is none. A held one is tried on the
   * disk again: a Session reads its table at each use.
   */
  table(session: MaskedSession): PlaceholderTable {
    if (this.held.has(tableKey(session))) this.saveHeld(RETRY_MS)
    const saved = parsed(this.entry(tableKey(session)), tableSchema)
    return saved === undefined ? new PlaceholderTable() : PlaceholderTable.restore(saved)
  }

  /**
   * What tells the table of `session`, as it is now, from any before: another one once anybody saved or held it. Undefined
   * without a table. Costs nothing, unlike table(): a long masking asks at each of its steps (worfy-polish ticket 619).
   */
  stamp(session: MaskedSession): string | undefined {
    return this.entry(tableKey(session))
  }

  /**
   * The real value of each placeholder in the table of `session`, to read alone. The same map while the values are the same,
   * for what is kept by the map: the texts of a transcript read with it, on each letter of a find (worfy-polish ticket 524).
   */
  values(session: MaskedSession): MaskedValues {
    const key = tableKey(session)
    const entry = this.entry(key)
    if (entry === undefined) {
      this.shown.delete(key)
      return new Map()
    }
    const known = this.shown.get(key)
    let values = known?.values
    // An entry is written anew with each message; its values are mostly the ones it had.
    if (known?.entry !== entry) {
      const read = new Map(Object.entries(this.table(session).snapshot().values))
      if (values === undefined || !sameValues(values, read)) values = read
    }
    this.shown.delete(key)
    this.shown.set(key, { entry, values: values as MaskedValues })
    for (const oldest of this.shown.keys()) {
      if (this.shown.size <= SHOWN_SESSIONS) break
      this.shown.delete(oldest)
    }
    return values as MaskedValues
  }

  /**
   * Saves the table. A first one has the line for the model due (lineDue), a later one as it was: another masker of the
   * Session may have given the line meanwhile. `lineGiven`: the caller's model has had it, so it is not due.
   */
  saveTable(session: MaskedSession, table: PlaceholderTable, lineGiven = false): void {
    this.write(session, this.withHeld(session, table), !lineGiven && this.isLineOpen(session))
  }

  /**
   * Keeps in memory a table that could not be saved (worfy-polish ticket 475): whoever reads it, a Linked machine's history
   * too, finds its values. It is written after the next good write of the store, at a read of it (table) or when worfy quits
   * (saveHeld). `lineGiven` as in saveTable. Answers false while the file cannot be read: nothing is held then, it would
   * hide what the file has.
   */
  holdTable(session: MaskedSession, table: PlaceholderTable, lineGiven = false): boolean {
    let lineDue: boolean
    try {
      lineDue = !lineGiven && this.isLineOpen(session)
    } catch {
      return false
    }
    this.held.set(tableKey(session), this.entryOf(this.withHeld(session, table), lineDue))
    this.refusedAt = performance.now()
    return true
  }

  /** `table` with what the held one of `session` has beside it: who saves may have read the table before that was held. */
  private withHeld(session: MaskedSession, table: PlaceholderTable): PlaceholderTable {
    const held = parsed(this.held.get(tableKey(session)), tableSchema)
    if (held === undefined) return table
    const whole = PlaceholderTable.restore(table.snapshot())
    whole.takeOver(held)
    return whole
  }

  /**
   * Writes the held tables, unless a write was refused less than `pause` milliseconds ago: a table is read at each
   * character typed. Answers whether none is held any more; a failure is logged only.
   */
  saveHeld(pause = 0): boolean {
    if (this.held.size === 0) return true
    if (performance.now() - this.refusedAt < pause) return false
    try {
      this.secrets.update(Object.fromEntries(this.held))
      this.held.clear()
      return true
    } catch (error) {
      this.refusedAt = performance.now()
      console.warn('[masking] the tables kept in memory could not be saved yet', error)
      return false
    }
  }

  /** Writes the entry `key`. The disk takes writes then, so the held tables follow. */
  private set(key: string, value: string): void {
    this.secrets.set(key, value)
    this.held.delete(key)
    this.saveHeld()
  }

  /** Removes the entry `key`, a held one too. */
  private remove(key: string): void {
    this.held.delete(key)
    this.shown.delete(key)
    this.secrets.delete(key)
    this.saveHeld(RETRY_MS)
  }

  /** Whether the line is due as the table now stands; so it is for a Session with none. */
  private isLineOpen(session: MaskedSession): boolean {
    const saved = parsed(this.entry(tableKey(session)), tableSchema)
    return saved === undefined || saved.lineDue === true
  }

  /**
   * The table of `from`, read now, for a fork of that Session; the function answered saves it as the copy's own, under
   * the copy's id. A Session without a table gives none. Throws when the store, or the entry of `from`, cannot be read:
   * placeholders of the copy's history would stand for nothing. The message holds no value.
   */
  copyTable(from: MaskedSession): (copyId: string) => void {
    const entry = this.entry(tableKey(from))
    if (entry === undefined) return () => undefined
    const saved = parsed(entry, tableSchema)
    if (saved === undefined) throw new Error(`the Masking table of ${from.id} could not be read`)
    return (copyId) => this.write({ vendor: from.vendor, id: copyId }, PlaceholderTable.restore(saved), true)
  }

  /** The Session with a table that ran last on `node`; null when none has. */
  sessionOfNode(node: MaskedNode): MaskedSession | null {
    return parsed(this.entry(nodeKey(node)), pointerSchema) ?? null
  }

  /**
   * `session`, which has a table, is the last one on `node` now. While the table is only held, or the disk refuses this, it is
   * held too: the held ones are written together (saveHeld), so this never gets into the file before the table.
   */
  noteNode(node: MaskedNode, session: MaskedSession): void {
    const pointer = JSON.stringify({ vendor: session.vendor, id: session.id })
    if (this.entry(nodeKey(node)) === pointer) return
    if (!this.held.has(tableKey(session))) {
      try {
        this.set(nodeKey(node), pointer)
        return
      } catch (error) {
        console.warn('[masking] could not note the Session on its Node; it stays in memory for now', error)
      }
    }
    this.held.set(nodeKey(node), pointer)
  }

  /** Drops the table of a fork that came to nothing. */
  dropTable(session: MaskedSession): void {
    this.remove(tableKey(session))
  }

  /**
   * Whether the model may not know yet what a placeholder is, though the Session has a table: a paste or a history read
   * for a Linked machine filled it before any message with a placeholder (worfy-polish ticket 306), or it is a fork's,
   * whose copy may end before the source's first one, which carried MODEL_LINE. The next such message carries the line;
   * then lineGiven. A table saved by a worfy that did not note this has no field, and its line counts as given.
   */
  lineDue(session: MaskedSession): boolean {
    return parsed(this.entry(tableKey(session)), tableSchema)?.lineDue === true
  }

  /** The model of `session` has had MODEL_LINE. */
  lineGiven(session: MaskedSession): void {
    if (this.lineDue(session)) this.write(session, this.table(session), false)
  }

  private write(session: MaskedSession, table: PlaceholderTable, lineDue: boolean): void {
    this.set(tableKey(session), this.entryOf(table, lineDue))
  }

  private entryOf(table: PlaceholderTable, lineDue: boolean): string {
    return JSON.stringify({ version: 1, ...table.snapshot(), savedAt: this.now(), ...(lineDue ? { lineDue } : {}) })
  }

  /** The own word list of Project `projectId`; empty when it has none. */
  words(projectId: string): string[] {
    const entry = this.secrets.get(`${WORDS}${projectId}`)
    if (entry === undefined) return []
    const words = parsed(entry, wordsSchema)
    if (words === undefined) throw new OwnWordsLost(parsed(entry, lostWordsSchema)?.lost ?? null)
    return words
  }

  /** Saves the list; an empty one removes the Project's entry. */
  setWords(projectId: string, words: readonly string[]): void {
    if (words.length === 0) this.remove(`${WORDS}${projectId}`)
    else this.set(`${WORDS}${projectId}`, JSON.stringify(words))
  }

  /**
   * Drops the table of each Session `hasHistory` answers false for, saved more than FRESH_MS ago, but for the last
   * Session of a Node `stays` answers true for: a draft there may hold its placeholders. A check that rejects or throws
   * keeps the table. Answers the Sessions dropped.
   */
  async pruneWithoutHistory(hasHistory: (session: MaskedSession) => Promise<boolean>, stays: (node: MaskedNode) => boolean = () => true): Promise<MaskedSession[]> {
    const dropped: MaskedSession[] = []
    for (const key of new Set([...this.secrets.keys(), ...this.held.keys()])) {
      const session = sessionOf(key)
      if (session === null) continue
      const savedAt = parsed(this.entry(key), tableSchema)?.savedAt ?? 0
      if (this.now() - savedAt < FRESH_MS) continue
      let left: boolean
      try {
        left = await hasHistory(session)
      } catch {
        continue
      }
      // Asked after the wait: a Session may have come to a Node meanwhile.
      const nodes = this.nodesOf(session)
      if (left || nodes.some((node) => staysOrUnknown(stays, node))) continue
      for (const node of nodes) this.remove(nodeKey(node))
      this.remove(key)
      dropped.push(session)
    }
    return dropped
  }

  /** The folders of the masked copies of attached files the tables note (PlaceholderTableSnapshot.copies). Throws when the file cannot be read. */
  copies(): Set<string> {
    const copies = new Set<string>()
    for (const key of new Set([...this.secrets.keys(), ...this.held.keys()])) {
      const entry = sessionOf(key) === null ? undefined : this.entry(key)
      // Few tables have any, and a table may be long: only those are read.
      if (entry?.includes('"copies":') === true) for (const copy of parsed(entry, tableSchema)?.copies ?? []) copies.add(copy)
    }
    return copies
  }

  /** The Nodes whose last Session with a table is `session`. */
  private nodesOf(session: MaskedSession): MaskedNode[] {
    return [...new Set([...this.secrets.keys(), ...this.held.keys()])].flatMap((key) => {
      if (!key.startsWith(NODE)) return []
      const node = nodeOf(key)
      const last = this.sessionOfNode(node)
      return last?.vendor === session.vendor && last.id === session.id ? [node] : []
    })
  }
}

/** `stays(node)`; true when it cannot tell, as for a Node of a Project out of the list: its drafts are there if it comes back. */
function staysOrUnknown(stays: (node: MaskedNode) => boolean, node: MaskedNode): boolean {
  try {
    return stays(node)
  } catch {
    return true
  }
}

/** The folders the history of a Session is looked for in: each of the list (src/main/storage/vendor-homes.ts). */
export interface HistoryHomes {
  /** Claude Code's folders: transcripts under projects/. */
  claudeHomes: readonly string[]
  /** Codex's folders (CODEX_HOME): rollouts under sessions/<year>/<month>/<day>/ and archived_sessions/. */
  codexHomes: readonly string[]
}

/** What may follow `-<id>` in a rollout's name: the id of a reverted thread's rollout, then `.jsonl` or `.jsonl.zst`. */
const ROLLOUT_END = /^(?:_[A-Za-z0-9-]+)?\.jsonl(?:\.zst)?$/u

/** None for a folder that is not there; throws for a link whose target is not (linkLeads). */
async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes((error as { code?: string }).code ?? '')) throw error
    await linkLeads(dir)
    return []
  }
}

/**
 * Whether `name` is a rollout of thread `id`: `rollout-<time>-<id>.jsonl`, compressed `….jsonl.zst` (Codex compresses
 * rollouts older than 7 days, ADR-0094), or a reverted thread's `rollout-<time>-<id>_<rollout id>.jsonl(.zst)`.
 */
function isRolloutOf(name: string, id: string): boolean {
  if (!name.startsWith('rollout-')) return false
  const at = name.lastIndexOf(`-${id}`)
  return at >= 'rollout-'.length && ROLLOUT_END.test(name.slice(at + id.length + 1))
}

/** Whether Codex still keeps a rollout of thread `id`, archived or not. */
async function codexRolloutLeft(home: string, id: string): Promise<boolean> {
  const ours = (name: string): boolean => isRolloutOf(name, id)
  if ((await names(join(home, 'archived_sessions'))).some(ours)) return true
  const sessions = join(home, 'sessions')
  for (const year of await names(sessions)) {
    for (const month of await names(join(sessions, year))) {
      for (const day of await names(join(sessions, year, month))) {
        if ((await names(join(sessions, year, month, day))).some(ours)) return true
      }
    }
  }
  return false
}

/**
 * Whether `left` answers true for one of `homes`, asked in their order; throws when one of them, or one of the `folders` in
 * it that hold the history, cannot tell (tells).
 */
async function inAny(homes: readonly string[], folders: readonly string[], left: (home: string) => Promise<boolean>): Promise<boolean> {
  for (const home of homes) if (await left(home)) return true
  for (const home of homes) if (await tells(home)) for (const folder of folders) await tells(join(home, folder))
  return false
}

/**
 * Whether a folder is there; false for one deleted out of the folder it lay in. Throws for one whose disk is not there: a
 * link to it that leads nowhere, or no folder it lies in either (an unmounted volume). Its history is there when the disk is back.
 */
async function tells(folder: string): Promise<boolean> {
  try {
    await stat(folder)
    return true
  } catch (error) {
    const link = await lstat(folder).catch(() => null)
    if (link !== null || (await stat(dirname(folder)).catch(() => null)) === null) throw error
    return false
  }
}

/** Where each Vendor keeps the history of a Session; a new Vendor fails the typecheck here until it has its own. */
const HISTORY_LEFT: Readonly<Record<VendorId, (homes: HistoryHomes, id: string) => Promise<boolean>>> = {
  claude: (homes, id) => inAny(homes.claudeHomes, ['projects'], (home) => claudeTranscriptLeft(home, id)),
  codex: (homes, id) => inAny(homes.codexHomes, ['sessions', 'archived_sessions'], (home) => codexRolloutLeft(home, id)),
}

/** Whether `session` still has history on this machine: a transcript of Claude Code, a rollout of Codex. */
export function sessionHistoryLeft(session: MaskedSession, homes: HistoryHomes): Promise<boolean> {
  return HISTORY_LEFT[session.vendor](homes, session.id)
}
