// Writing Claude memory (worfy-memory ticket 05): saving an entry's text and deleting an entry with its line of the
// index MEMORY.md. The one place of worfy that writes a memory folder, called only by the handlers of the Claude memory
// section (src/main/ipc/claude-memory.ts) on the user's action there. The reader is memory.ts and writes nothing; which
// folders may be written at all is decided there too (memoryDirOfRepo) and checked by the handlers.
//
// What may be written: a regular `*.md` file directly in the memory folder, by its exact name in the folder's listing,
// and MEMORY.md only to take a deleted entry's line out. A path, a folder, a symbolic link (one that stays inside the
// folder too) and MEMORY.md as an entry are refused.
//
// Claude Code may write the same file at any moment, and no lock is shared with it. So the caller names the modification
// time and the size it has seen, and a file that differs is refused as `changed`, untouched. The state of a file is taken
// before its text is read. The new bytes go to a temporary file of the same folder first (a name the list passes over);
// then, in one synchronous run with no turn of the event loop in between, the folder's real path and the file's inode,
// times and size are compared with those of the first check, and the temporary file is renamed over the file. What
// remains is a write of Claude Code between that last lstat and the rename, two system calls in a row: it would be lost.
//
// The order of a delete: the index without the lines is renamed into place, then the file goes to the Trash. An index
// that cannot be written stops the delete with the file in place. When the Trash then refuses the file, the answer is
// `kept` with the reason, and a second delete finishes it. The other order could leave a line of the index that leads
// to no file. The file is checked in the same synchronous run the Trash is asked in; a write of Claude Code between that
// and the move by the system goes to the Trash with the file, from where it can be put back.
import { randomUUID } from 'node:crypto'
import { constants, lstatSync, realpathSync, renameSync } from 'node:fs'
import { access, open, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { entryNameAllowed, indexTargets, MEMORY_INDEX, MEMORY_READ_CAP } from './memory'

/** The file as the section has shown it. */
export interface MemoryStamp {
  mtimeMs: number
  size: number
}

/** The entry or MEMORY.md is not what the caller has seen, or is gone; nothing was touched. */
export interface MemoryChanged {
  outcome: 'changed'
}

export type SaveMemoryResult = { outcome: 'saved' } | MemoryChanged

/** What a delete of the entry would do, for the user to confirm. */
export interface DeletePlan {
  /** The full path of the file, links of the folder resolved. */
  path: string
  /** The lines of MEMORY.md that would go, without their line ends. */
  lines: string[]
  /** The lines of MEMORY.md that would stay and still mention the entry. */
  mentions: number
  /** MEMORY.md as it was read; null without one. */
  index: MemoryStamp | null
}

export type PreviewDeleteResult = ({ outcome: 'ready' } & DeletePlan) | MemoryChanged

export type DeleteMemoryResult =
  /** `removed` — the lines of MEMORY.md that went; `mentions` — those left that still mention the entry. */
  | { outcome: 'deleted'; removed: number; mentions: number }
  | MemoryChanged
  /** The lines left MEMORY.md, the file did not go. */
  | { outcome: 'kept'; removed: number; reason: string }

interface State extends MemoryStamp {
  ino: number
  ctimeMs: number
  mode: number
}

/** A file of the folder as the first check found it. */
interface Target {
  dir: string
  realDir: string
  path: string
  state: State
}

const CHANGED: MemoryChanged = { outcome: 'changed' }
const BOM = String.fromCharCode(0xfeff)

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const gone = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'
const sameStamp = (a: MemoryStamp | null, b: MemoryStamp | null): boolean => (a === null || b === null ? a === b : a.mtimeMs === b.mtimeMs && a.size === b.size)

/** The state of the regular file at `path`; null for one gone or of another kind. */
function stateOf(path: string): State | null {
  try {
    const info = lstatSync(path)
    if (!info.isFile()) return null
    return { mtimeMs: info.mtimeMs, size: info.size, ino: info.ino, ctimeMs: info.ctimeMs, mode: info.mode & 0o777 }
  } catch (error) {
    if (gone(error)) return null
    throw error
  }
}

/** Whether the file and its folder are still what the first check found. Synchronous: the write follows at once. */
function unchanged({ dir, realDir, path, state }: Target): boolean {
  try {
    if (realpathSync.native(dir) !== realDir) return false
  } catch (error) {
    if (gone(error)) return false
    throw error
  }
  const now = stateOf(path)
  return now !== null && now.ino === state.ino && now.mtimeMs === state.mtimeMs && now.ctimeMs === state.ctimeMs && now.size === state.size
}

async function assertWritable(path: string, file: string): Promise<void> {
  try {
    await access(path, constants.W_OK)
  } catch (error) {
    throw new Error(`${file} cannot be written, nothing was changed: ${reasonOf(error)}`, { cause: error })
  }
}

interface Entry {
  target: Target
  /** The names of the folder, regular files or not. */
  names: ReadonlyMap<string, { isFile(): boolean }>
}

/** The entry `file` of the folder `dir`; null when it is gone or is not what `expected` says. Refuses what is no entry. */
async function entryOf(dir: string, file: string, expected: MemoryStamp): Promise<Entry | null> {
  const refusal = new Error(`not an entry of the memory folder: ${file}`)
  if (!entryNameAllowed(file)) throw refusal
  let realDir: string
  let names: Entry['names']
  try {
    realDir = await realpath(dir)
    names = new Map((await readdir(realDir, { withFileTypes: true })).map((item) => [item.name, item]))
  } catch (error) {
    if (gone(error)) return null
    throw error
  }
  // By the listing, not by a stat of the path: a stat would follow another letter case on macOS and Windows.
  const item = names.get(file)
  if (item === undefined) return null
  if (!item.isFile()) throw refusal
  const path = join(realDir, file)
  const state = stateOf(path)
  if (state === null || !sameStamp(state, expected)) return null
  await assertWritable(path, file)
  return { target: { dir, realDir, path, state }, names }
}

/** Replaces the file of `target` by `bytes`; false, with nothing written, when it or one of `also` changed since its first check. */
async function replace(target: Target, bytes: Buffer, also: readonly Target[] = []): Promise<boolean> {
  const temporary = join(target.realDir, `.worfy-${randomUUID()}.tmp`)
  try {
    const handle = await open(temporary, 'wx', target.state.mode)
    try {
      await handle.writeFile(bytes)
      // The mode of the file as it was: the umask may have narrowed the one given to open.
      await handle.chmod(target.state.mode)
      await handle.sync()
    } finally {
      await handle.close()
    }
    for (const each of [...also, target]) if (!unchanged(each)) return false
    renameSync(temporary, target.path)
    return true
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined)
  }
}

/**
 * `text` with the line ends of `before`, which a text field gives back as LF. The lines both texts begin with and end
 * with keep their own ends; a line between takes the end of the old line at its place, an added one that of the line
 * before it.
 */
function withLineEnds(before: string, text: string): string {
  // Lines at the even places, their ends at the odd ones.
  const old = before.split(/(\r\n|\r|\n)/)
  const oldLines = old.filter((_part, index) => index % 2 === 0)
  const oldEnds = old.filter((_part, index) => index % 2 === 1)
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const shared = Math.min(oldLines.length, lines.length)
  let head = 0
  while (head < shared && oldLines[head] === lines[head]) head += 1
  let tail = 0
  while (tail < shared - head && oldLines.at(-1 - tail) === lines.at(-1 - tail)) tail += 1
  let end = oldEnds[0] ?? '\n'
  return lines
    .map((line, index) => {
      if (index === lines.length - 1) return line
      const at = index < lines.length - tail ? index : index - lines.length + oldLines.length
      if (index >= lines.length - tail || at < oldLines.length - tail) end = oldEnds[at] ?? end
      return line + end
    })
    .join('')
}

/** Saves `text` as the entry `file` of the memory folder `dir` when the file is still what `expected` says. */
export async function saveMemoryFile(dir: string, file: string, expected: MemoryStamp, text: string): Promise<SaveMemoryResult> {
  const entry = await entryOf(dir, file, expected)
  if (entry === null) return CHANGED
  if (entry.target.state.size > MEMORY_READ_CAP) throw new Error(`${file} is over 256 KB and is shown in part: edit it in an editor`)
  const bytes = await readFile(entry.target.path)
  let before: string
  try {
    before = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch (error) {
    throw new Error(`${file} is not UTF-8 text: edit it in an editor`, { cause: error })
  }
  // The list does not carry the byte order mark: the file keeps its own.
  const mark = before.startsWith(BOM) ? BOM : ''
  const after = Buffer.from(mark + withLineEnds(before.slice(mark.length), text), 'utf8')
  if (after.length > MEMORY_READ_CAP) throw new Error(`the new text of ${file} is over 256 KB (${Math.ceil(after.length / 1024)} KB): shorten it`)
  return (await replace(entry.target, after)) ? { outcome: 'saved' } : CHANGED
}

/** A list item that begins with a link: the marker, the link and the rest of the line. */
const ITEM = /^ {0,3}(?:[-*]|\d{1,9}\.)[ \t]+\[[^[\]\\]*\]\(\s*<?[^)\s>]+>?(?:\s+"[^"]*")?\s*\)(.*)$/
/** Any other link in the rest: inline, reference, wiki, autolink, HTML, a bare address. */
const OTHER_LINK = /\[|<[a-z][a-z0-9+.-]*:|<a\s|:\/\/|\bwww\.|[^\s@]@[^\s@]+\.[a-z]/i
/** A line that begins a block of its own, so it does not continue the item above it. */
const BLOCK = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]|^ {0,3}#{1,6}(?:[ \t]|$)|^ {0,3}(?:`{3}|~{3})/

const indentOf = (line: string): number => line.length - line.trimStart().length

/** Whether the list item at `index` is one line: nothing continues it and nothing is nested in it. */
function oneLine(lines: readonly string[], index: number): boolean {
  const next = lines[index + 1]
  if (next === undefined) return true
  if (next.trim() !== '' && !BLOCK.test(next)) return false
  const after = lines.slice(index + 1).find((line) => line.trim() !== '')
  return after === undefined || indentOf(after) <= indentOf(lines[index]!)
}

const decoded = (line: string): string =>
  line.replace(/(?:%[0-9a-f]{2})+/gi, (escape) => {
    try {
      return decodeURIComponent(escape)
    } catch {
      return escape
    }
  })

/**
 * Whether a line names the file: by its whole name in any letter case, bare or with the path of the folder, or as a
 * wiki link; a longer name and a file of another folder do not count. It only counts: no line goes by it.
 */
function mentionsOf(dir: string, file: string): (line: string) => boolean {
  const quoted = (text: string): string => text.normalize('NFC').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const name = new RegExp(`(?<![\\p{L}\\p{N}_\\-./\\\\])(?:\\./|${quoted(dir)}[/\\\\])?${quoted(file)}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, 'iu')
  const wiki = new RegExp(`\\[\\[\\s*${quoted(file.slice(0, -'.md'.length))}(?:\\.md)?\\s*(?:[|#]|\\]\\])`, 'iu')
  return (line) => {
    const text = decoded(line).normalize('NFC')
    // As written too: the backslash of a Windows path is no Markdown escape.
    return [text, text.replace(/\\([!-/:-@[-`{-~])/g, '$1')].some((each) => name.test(each) || wiki.test(each))
  }
}

/** The lines of `bytes` with their line ends, byte for byte. */
function linesOf(bytes: Buffer): Buffer[] {
  const lines: Buffer[] = []
  for (let start = 0; start < bytes.length; ) {
    const end = bytes.indexOf(0x0a, start)
    const next = end === -1 ? bytes.length : end + 1
    lines.push(bytes.subarray(start, next))
    start = next
  }
  return lines
}

/**
 * The index `bytes` without the lines of the entry `file`. A line is the entry's own when it is a list item of one line
 * that begins with the link to the file and holds no other link of any form, outside a code fence. Everything else
 * stays byte for byte; of that, the lines that mention the entry are counted.
 */
function withoutEntry(bytes: Buffer, dir: string, file: string): { bytes: Buffer; lines: string[]; mentions: number } {
  const raw = linesOf(bytes)
  const lines = raw.map((line) => line.toString('utf8').replace(/\r?\n$/, ''))
  const mentions = mentionsOf(dir, file)
  const own = new Set<number>()
  let fence: string | null = null
  for (const [index, line] of lines.entries()) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (mark !== undefined) {
      if (fence === null) fence = mark
      else if (mark.startsWith(fence)) fence = null
      continue
    }
    const rest = fence === null && !line.includes('\r') ? ITEM.exec(line)?.[1] : undefined
    if (rest === undefined || OTHER_LINK.test(rest)) continue
    const targets = [...indexTargets(line)]
    if (targets.length === 1 && targets[0] === file && oneLine(lines, index)) own.add(index)
  }
  return {
    bytes: Buffer.concat(raw.filter((_line, index) => !own.has(index))),
    lines: lines.filter((_line, index) => own.has(index)),
    mentions: lines.filter((line, index) => !own.has(index) && mentions(line)).length,
  }
}

interface Plan extends DeletePlan {
  entry: Target
  /** MEMORY.md and its bytes without the lines; null without one. */
  rewrite: { target: Target; bytes: Buffer } | null
}

async function planOf(dir: string, file: string, expected: MemoryStamp): Promise<Plan | null> {
  const found = await entryOf(dir, file, expected)
  if (found === null) return null
  const entry = found.target
  const listed = found.names.get(MEMORY_INDEX)
  if (listed === undefined) return { entry, path: entry.path, lines: [], mentions: 0, index: null, rewrite: null }
  if (!listed.isFile()) throw new Error(`${MEMORY_INDEX} is not a regular file, nothing was deleted`)
  const path = join(entry.realDir, MEMORY_INDEX)
  // Before the read: a change while it is read is then a change since this state.
  const state = stateOf(path)
  if (state === null) return null
  let bytes: Buffer
  try {
    bytes = await readFile(path)
  } catch (error) {
    if (gone(error)) return null
    throw error
  }
  const next = withoutEntry(bytes, dir, file)
  if (next.lines.length > 0) await assertWritable(path, MEMORY_INDEX)
  return {
    entry,
    path: entry.path,
    lines: next.lines,
    mentions: next.mentions,
    index: { mtimeMs: state.mtimeMs, size: state.size },
    rewrite: { target: { dir, realDir: entry.realDir, path, state }, bytes: next.bytes },
  }
}

/** What a delete of the entry `file` would do; writes nothing. */
export async function previewDelete(dir: string, file: string, expected: MemoryStamp): Promise<PreviewDeleteResult> {
  const plan = await planOf(dir, file, expected)
  return plan === null ? CHANGED : { outcome: 'ready', path: plan.path, lines: plan.lines, mentions: plan.mentions, index: plan.index }
}

/**
 * Takes the entry's lines out of MEMORY.md and moves the file to the Trash, when both files are still what `expected`
 * and the preview said. `trash` is asked synchronously after the last check, and nothing is unlinked when it refuses.
 */
export async function deleteMemoryFile(
  dir: string,
  file: string,
  expected: MemoryStamp,
  confirmed: Pick<DeletePlan, 'lines' | 'index'>,
  trash: (path: string) => Promise<void>,
): Promise<DeleteMemoryResult> {
  const plan = await planOf(dir, file, expected)
  if (plan === null) return CHANGED
  const { entry, lines, mentions, rewrite } = plan
  if (!sameStamp(plan.index, confirmed.index) || JSON.stringify(lines) !== JSON.stringify(confirmed.lines)) return CHANGED
  const removed = lines.length
  if (rewrite !== null && removed > 0 && !(await replace(rewrite.target, rewrite.bytes, [entry]))) return CHANGED
  try {
    if (!unchanged(entry)) return removed > 0 ? { outcome: 'kept', removed, reason: `${file} changed at that moment` } : CHANGED
    await trash(entry.path)
  } catch (error) {
    if (removed === 0) throw new Error(`${file} could not be moved to the Trash, nothing was deleted: ${reasonOf(error)}`, { cause: error })
    return { outcome: 'kept', removed, reason: reasonOf(error) }
  }
  return { outcome: 'deleted', removed, mentions }
}
