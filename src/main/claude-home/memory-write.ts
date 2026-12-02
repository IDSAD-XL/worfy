// Writing Claude memory (worfy-memory ticket 05): saving an entry's text and deleting an entry with its line of the
// index MEMORY.md. The one place of worfy that writes a memory folder, called only by the handlers of the Claude memory
// section (src/main/ipc/claude-memory.ts) on the user's action there. The reader is memory.ts and writes nothing.
//
// What may be written: a regular `*.md` file directly in the memory folder, by its exact name in the folder's listing,
// and MEMORY.md only to take a deleted entry's line out. A path, a folder, a symbolic link (one that stays inside the
// folder too) and MEMORY.md as an entry are refused.
//
// Claude Code may write the same file at any moment, and no lock is shared with it. So the caller names the modification
// time and the size it has seen, and a file that differs is refused as `changed`, untouched. The new bytes go to a
// temporary file of the same folder first (a name the list passes over); then, in one synchronous run
// with no turn of the event loop in between, the folder's real path and the file's inode, times and size are compared
// with those of the first check, and the temporary file is renamed over the file. What remains is a write of Claude
// Code between that last lstat and the rename, two system calls in a row: it would be lost.
//
// The order of a delete: the index without the line is renamed into place, then the file is deleted. An index that
// cannot be written stops the delete with the file in place. When the file itself then cannot be deleted, the answer is
// `kept` with the reason, the list shows it as not in the index, and a second delete finishes it. The other order could
// leave a line of the index that leads to no file.
import { randomUUID } from 'node:crypto'
import { constants, lstatSync, realpathSync, renameSync, unlinkSync } from 'node:fs'
import { access, open, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { indexTargets, MEMORY_INDEX, MEMORY_READ_CAP } from './memory'

/** The file as the section has shown it. */
export interface MemoryStamp {
  mtimeMs: number
  size: number
}

export type SaveMemoryResult = { outcome: 'saved' } | { outcome: 'changed' }

export type DeleteMemoryResult =
  /** `mentions` — lines of MEMORY.md left that still link the file: lines of other entries. */
  | { outcome: 'deleted'; mentions: number }
  | { outcome: 'changed' }
  /** MEMORY.md changed while its new text was written; nothing was touched. */
  | { outcome: 'index-changed' }
  /** The line left MEMORY.md, the file did not go. */
  | { outcome: 'kept'; reason: string }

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

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const gone = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'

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
  if (/[/\\:]/.test(file) || file.includes('\0') || !/.\.md$/i.test(file) || file.toLowerCase() === MEMORY_INDEX.toLowerCase()) throw refusal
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
  if (state === null || state.mtimeMs !== expected.mtimeMs || state.size !== expected.size) return null
  await assertWritable(path, file)
  return { target: { dir, realDir, path, state }, names }
}

/**
 * Replaces the file of `target` by `bytes`, unless it or one of `also` changed since its first check: then nothing is
 * written and the changed one is returned.
 */
async function replace(target: Target, bytes: Buffer, also: readonly Target[] = []): Promise<Target | null> {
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
    for (const each of [target, ...also]) if (!unchanged(each)) return each
    renameSync(temporary, target.path)
    return null
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined)
  }
}

/**
 * Saves `text` as the entry `file` of the memory folder `dir` when the file is still what `expected` says. A text field
 * carries neither a byte order mark nor CRLF: the file's own are kept.
 */
export async function saveMemoryFile(dir: string, file: string, expected: MemoryStamp, text: string): Promise<SaveMemoryResult> {
  const entry = await entryOf(dir, file, expected)
  if (entry === null) return { outcome: 'changed' }
  if (entry.target.state.size > MEMORY_READ_CAP) throw new Error(`${file} is over 256 KB and is shown in part: edit it in an editor`)
  const bytes = await readFile(entry.target.path)
  let before: string
  try {
    before = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch (error) {
    throw new Error(`${file} is not UTF-8 text: edit it in an editor`, { cause: error })
  }
  // shortcut: a file of mixed line endings gets those of its first line, keep each line's own once one is seen in a
  // memory folder.
  const lines = text.replaceAll('\r\n', '\n')
  const after = /^[^\n]*\r\n/.test(before) ? lines.replaceAll('\n', '\r\n') : lines
  const mark = before.startsWith('﻿') && !after.startsWith('﻿') ? '﻿' : ''
  return (await replace(entry.target, Buffer.from(mark + after, 'utf8'))) === null ? { outcome: 'saved' } : { outcome: 'changed' }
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
 * The index `bytes` without the lines of the entry `file`, and how many lines left still link it. A line belongs to the
 * entry its first link to a file of the folder names. It stays when it is also the only line of another entry of
 * `names`: taking it out would drop that entry from the index.
 */
function withoutEntry(bytes: Buffer, file: string, names: ReadonlyMap<string, unknown>): { bytes: Buffer; removed: number; mentions: number } {
  const lines = linesOf(bytes).map((line) => ({ line, files: [...indexTargets(line.toString('utf8'))].filter((each) => /^[^/\\:]+\.md$/i.test(each)) }))
  const ownedElsewhere = new Set(lines.map(({ files }) => files[0]))
  const own = ({ files }: { files: string[] }): boolean =>
    files[0] === file && files.slice(1).every((other) => !names.has(other) || other === MEMORY_INDEX || ownedElsewhere.has(other))
  const kept = lines.filter((each) => !own(each))
  return {
    bytes: Buffer.concat(kept.map(({ line }) => line)),
    removed: lines.length - kept.length,
    mentions: kept.filter(({ files }) => files.includes(file)).length,
  }
}

/** Deletes the entry `file` of the memory folder `dir` and its line of MEMORY.md, when the file is still what `expected` says. */
export async function deleteMemoryFile(dir: string, file: string, expected: MemoryStamp): Promise<DeleteMemoryResult> {
  const entry = await entryOf(dir, file, expected)
  if (entry === null) return { outcome: 'changed' }
  const { target, names } = entry
  let removed = 0
  let mentions = 0
  const listed = names.get(MEMORY_INDEX)
  if (listed !== undefined) {
    const path = join(target.realDir, MEMORY_INDEX)
    if (!listed.isFile()) throw new Error(`${MEMORY_INDEX} is not a regular file, nothing was deleted`)
    const state = stateOf(path)
    if (state === null) return { outcome: 'index-changed' }
    const index: Target = { dir, realDir: target.realDir, path, state }
    const next = withoutEntry(await readFile(path), file, names)
    removed = next.removed
    mentions = next.mentions
    if (removed > 0) {
      await assertWritable(path, MEMORY_INDEX)
      const changed = await replace(index, next.bytes, [target])
      if (changed !== null) return { outcome: changed === index ? 'index-changed' : 'changed' }
    }
  }
  try {
    if (!unchanged(target)) return removed > 0 ? { outcome: 'kept', reason: `${file} changed at that moment` } : { outcome: 'changed' }
    unlinkSync(target.path)
  } catch (error) {
    if (removed === 0) throw error
    return { outcome: 'kept', reason: reasonOf(error) }
  }
  return { outcome: 'deleted', mentions }
}
