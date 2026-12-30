// Claude memory (worfy-memory ticket 01): the auto memory files Claude Code keeps per git repository and machine —
// one folder per repository, an index MEMORY.md and one Markdown file per entry. This module finds the folder the
// way the runtime does, reads the entries and measures the index. It only reads; saving and deleting are memory-write.ts
// (ticket 05).
//
// The rules mirror Claude Code 2.1.332, the native binary of @anthropic-ai/claude-agent-sdk 0.3.332 (the runtime the
// pinned SDK ships; the method names below are the binary's own, the rest of it is minified). The binary of 2.1.354
// (SDK 0.3.354) carries no readable source of them, so worfy-polish 255 checked them by behaviour instead: the same 18
// cases (each folder rule and rejected value below, a linked worktree, an NFD folder name, both index limits at the
// limit and one past it, the stamp of a written entry) run on 2.1.332 and on 2.1.354 against the Messages API
// stand-in, and both name the same folder, cut the index at the same place and stamp the same keys as claudeMemoryDir
// and the limits here expect:
//
// - the folder (`resolveEntry`): env CLAUDE_COWORK_MEMORY_PATH_OVERRIDE; else the setting autoMemoryDirectory (`~/`
//   and `~\` expanded there, not in the env value); else <base>/projects/<name>/memory. A value the runtime rejects —
//   relative, shorter than 3 characters, a drive root, a UNC path, a NUL, a `~/` that climbs out of the home — falls
//   through to the default, not to the next setting source.
// - the base: env CLAUDE_CODE_REMOTE_MEMORY_DIR, else the config folder (CLAUDE_CONFIG_DIR, else ~/.claude).
// - the name: env CLAUDE_CODE_PROJECT_DIR_NAME when CLAUDE_CONFIG_DIR is set, the base is the config folder and the
//   name matches ^[A-Za-z0-9_-]{1,64}$ and is no Windows device name; else the canonical git root of the Project
//   (`defaultKey`: a linked worktree stands for its main checkout, a folder outside git for itself) through
//   projectDirName, the rule worfy already names transcript folders by. There is no second encoding here.
// - the index: 200 lines and 25 000 characters after trim; characters are the JS string length (UTF-16 code units),
//   not UTF-8 bytes, and a limit is passed only when exceeded (`lineCount > 200`, `byteCount > 25000`).
// - an entry: frontmatter with name, description and type; the runtime stamps originSessionId and modified, newer
//   versions under `metadata:` (`stampNewMemoryContent`), so both places are read.
//
// test/contract/sdk-compat.test.ts turns red when the pinned Claude Code moves past MEMORY_RULE_CLAUDE_CODE: the rule
// is read again from the new runtime before the constant follows. Without that, a changed rule would leave the
// Claude memory section silently empty.
//
// Memory of another Linked machine is not read: the folder is this machine's.
//
// The list (readClaudeMemory) is what the Claude memory section shows (ticket 04), so it holds against a folder
// Claude Code changes meanwhile and against what an agent may put there: a file is opened once and its time comes from
// the open file, so one deleted between two calls is left out rather than rejecting the whole list; a file is read up
// to MEMORY_READ_CAP and marked truncated past it; only a regular file is read, and a symbolic link only when it leads
// to one inside the folder.
import { open, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { INDEX_CHAR_LIMIT, INDEX_LINE_LIMIT, MEMORY_TYPES, type MemoryType } from '../../shared/claude-memory'
import { claudeConfigDir } from '../storage/paths'
import { claudeConfigKey, type KeyDisk } from '../vendors/claude/project-mcp'
import { projectDirName } from './registry'
import { parseJsonText } from '../storage/json-text'

export { INDEX_CHAR_LIMIT, INDEX_LINE_LIMIT, MEMORY_TYPES, type MemoryType }

type Env = Readonly<Record<string, string | undefined>>

/** The Claude Code version whose memory rules this module mirrors; sdk-compat.test.ts compares it with the pinned one. */
export const MEMORY_RULE_CLAUDE_CODE = '2.1.354'

export const MEMORY_INDEX = 'MEMORY.md'

/** The most of one file the list reads, in bytes: an entry or an index past it is cut there and marked truncated. */
export const MEMORY_READ_CAP = 256 * 1024

/** Where the folder came from: the env override, the setting autoMemoryDirectory, or <base>/projects/<name>/memory. */
export type MemoryDirSource = 'override' | 'setting' | 'default'

export interface ClaudeMemoryDir {
  /** Absolute, without a trailing separator. */
  path: string
  source: MemoryDirSource
}

export interface MemoryDirInput {
  /** The repository's root, or any folder inside it: the canonical git root is found from it. */
  root: string
  /** The environment Claude Code starts with; worfy's own by default. */
  env?: Env
  /** The first autoMemoryDirectory of the setting sources, in the runtime's order (autoMemoryDirectorySetting). */
  autoMemoryDirectory?: string | undefined
  platform?: NodeJS.Platform
  /** The user's home folder, for `~/` and the default config folder. */
  home?: string
  disk?: KeyDisk
}

const PROJECT_DIR_NAME = /^[A-Za-z0-9_-]{1,64}$/
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i

/** The memory folder a value of the env override or the setting names, or undefined when the runtime rejects it. */
function folderOf(value: string | undefined, expandHome: boolean, home: string, path: typeof posix): string | undefined {
  if (!value) return undefined
  let folder = value
  if (expandHome && (folder.startsWith('~/') || folder.startsWith('~\\'))) {
    const rest = folder.slice(2)
    const normal = path.normalize(rest || '.')
    if (normal === '.' || normal === '..' || normal.startsWith('../') || normal.startsWith('..\\')) return undefined
    folder = path.join(home, rest)
  }
  const trimmed = path.normalize(folder).replace(/[/\\]+$/, '')
  const unc = trimmed.startsWith('\\\\') || trimmed.startsWith('//')
  if (!path.isAbsolute(trimmed) || trimmed.length < 3 || /^[A-Za-z]:$/.test(trimmed) || unc || trimmed.includes('\0')) return undefined
  return trimmed.normalize('NFC')
}

/** The canonical git root of `root` in the platform's own spelling (claudeConfigKey gives `/` on Windows). */
function canonicalRoot(root: string, platform: NodeJS.Platform, disk: KeyDisk | undefined): string {
  const key = claudeConfigKey(root, platform, disk)
  return platform === 'win32' ? key.replaceAll('/', '\\') : key
}

/** The folder of the Claude memory of the repository at `root`, as Claude Code started with `env` finds it. */
export function claudeMemoryDir(input: MemoryDirInput): ClaudeMemoryDir {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const home = input.home ?? homedir()
  const path = platform === 'win32' ? win32 : posix
  const override = folderOf(env.CLAUDE_COWORK_MEMORY_PATH_OVERRIDE, false, home, path)
  if (override !== undefined) return { path: override, source: 'override' }
  const setting = folderOf(input.autoMemoryDirectory, true, home, path)
  if (setting !== undefined) return { path: setting, source: 'setting' }
  const config = claudeConfigDir(env, platform, home)
  const base = env.CLAUDE_CODE_REMOTE_MEMORY_DIR ? path.resolve(env.CLAUDE_CODE_REMOTE_MEMORY_DIR) : config
  const named = env.CLAUDE_CONFIG_DIR && base === config ? env.CLAUDE_CODE_PROJECT_DIR_NAME : undefined
  const name = named && PROJECT_DIR_NAME.test(named) && !DEVICE_NAME.test(named) ? named : projectDirName(canonicalRoot(input.root, platform, input.disk))
  return { path: path.join(base, 'projects', name, 'memory').normalize('NFC'), source: 'default' }
}

async function settingValue(file: string): Promise<string | undefined> {
  try {
    const value = (parseJsonText(await readFile(file, 'utf8')) as Record<string, unknown> | null)?.autoMemoryDirectory
    return typeof value === 'string' ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * The first autoMemoryDirectory of the setting files worfy reads, in the runtime's order for a trusted workspace (an
 * SDK Session is one): the repository's .claude/settings.local.json, then its checked-in .claude/settings.json, then
 * the user's settings.json in the config folder. Managed policy and flag settings, read before them, are not read.
 *
 * The repository's files are written by whoever writes the repository. worfy takes nothing else from them: only this
 * one string, used as a folder to read and to show in Finder (never opened as a program, and never written: see
 * memoryDirOfRepo); their `env`, hooks and other keys have no effect here.
 */
async function autoMemoryDirectorySetting(root: string, configDir: string): Promise<{ value: string; from: 'repository' | 'user' } | undefined> {
  const files = [
    { file: join(root, '.claude', 'settings.local.json'), from: 'repository' },
    { file: join(root, '.claude', 'settings.json'), from: 'repository' },
    { file: join(configDir, 'settings.json'), from: 'user' },
  ] as const
  for (const { file, from } of files) {
    const value = await settingValue(file)
    if (value !== undefined) return { value, from }
  }
  return undefined
}

export interface MemoryEntryFields {
  name: string | null
  description: string | null
  type: MemoryType | null
  originSessionId: string | null
  /** The time the runtime stamped on its last write, as written; null when it stamped none. */
  modified: string | null
}

/** A YAML scalar's text: quotes removed, a trailing comment of a plain scalar dropped, `null` and `~` as null. */
function scalar(raw: string): string | null {
  const text = raw.trim()
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) {
    try {
      return JSON.parse(text) as string
    } catch {
      return text.slice(1, -1)
    }
  }
  if (text.startsWith("'") && text.endsWith("'") && text.length >= 2) return text.slice(1, -1).replaceAll("''", "'")
  const plain = text.replace(/\s+#.*$/, '')
  return plain === '' || plain === '~' || plain === 'null' ? null : plain
}

const KEY_LINE = /^(\s*)(["']?)([A-Za-z_][\w-]*)\2\s*:(?:\s+(.*))?\s*$/
const indentOf = (line: string): number => line.length - line.trimStart().length

/** Whether the first non-blank line after `index`, before `end`, is an indented key. */
function opensBlock(lines: readonly string[], index: number, end: number): boolean {
  const next = lines.slice(index + 1, end).find((line) => line.trim() !== '')
  return next !== undefined && indentOf(next) > 0 && KEY_LINE.test(next)
}

/**
 * The keys of a frontmatter block: the top level, and the one nested level under `metadata:` the runtime writes.
 * A block scalar (`|`, `>`) and an indented continuation of a plain scalar are joined, enough for a description.
 */
function frontmatterOf(text: string): { top: Map<string, string | null>; metadata: Map<string, string | null> } | null {
  const lines = text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').split('\n')
  if (lines[0]?.trim() !== '---') return null
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
  if (end === -1) return null
  const top = new Map<string, string | null>()
  const metadata = new Map<string, string | null>()
  let parent: string | null = null
  for (let index = 1; index < end; index += 1) {
    const match = KEY_LINE.exec(lines[index]!)
    if (match === null) continue
    const indent = match[1]!.length
    const key = match[3]!
    const value = match[4] ?? ''
    if (indent > 0 && parent !== 'metadata') continue
    const target = indent > 0 ? metadata : top
    // A top-level key without a value opens a nested block when its next line is an indented key (`metadata:`);
    // otherwise its value sits on the indented lines after it.
    const nested = indent === 0 && value.trim() === '' && opensBlock(lines, index, end)
    if (indent === 0) parent = nested ? key : null
    let next = index + 1
    const more: string[] = []
    while (next < end && (lines[next]!.trim() === '' || indentOf(lines[next]!) > indent) && !nested) {
      more.push(lines[next]!.trim())
      next += 1
    }
    const content = more.filter((line) => line !== '')
    if (/^[|>][+-]?$/.test(value.trim())) target.set(key, content.join(value.trim().startsWith('|') ? '\n' : ' '))
    else target.set(key, content.length > 0 ? [scalar(value) ?? '', ...content].join(' ').trim() : scalar(value))
    index = next - 1
  }
  return { top, metadata }
}

/** The fields of an entry file: top-level keys first, then the runtime's `metadata:` block. */
export function parseMemoryEntry(text: string): MemoryEntryFields {
  const front = frontmatterOf(text)
  const field = (key: string): string | null => front?.top.get(key) ?? front?.metadata.get(key) ?? null
  const type = field('type')
  return {
    name: field('name'),
    description: field('description'),
    type: (MEMORY_TYPES as readonly string[]).includes(type ?? '') ? (type as MemoryType) : null,
    originSessionId: field('originSessionId'),
    modified: field('modified'),
  }
}

export interface MemoryIndexSize {
  /** Lines of the index after trim, counted as the runtime counts them. */
  lines: number
  /** Characters after trim: UTF-16 code units, as the runtime's string length. */
  chars: number
  overLines: boolean
  overChars: boolean
}

/** The size of an index text against the runtime's limits; past a limit the runtime loads only part of it. */
export function indexSize(text: string): MemoryIndexSize {
  const trimmed = text.trim()
  const lines = trimmed.split('\n').length
  return { lines, chars: trimmed.length, overLines: lines > INDEX_LINE_LIMIT, overChars: trimmed.length > INDEX_CHAR_LIMIT }
}

/** The files the Markdown links of an index, or of one line of it, point at, in their order; `./` and an `#anchor` dropped. */
export function indexTargets(index: string): Set<string> {
  const targets = new Set<string>()
  for (const match of index.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    let target = match[1]!.replace(/#.*$/, '').replace(/^\.\//, '')
    try {
      target = decodeURI(target)
    } catch {
      // A malformed escape stays as written.
    }
    targets.add(target)
  }
  return targets
}

export interface ClaudeMemoryEntry extends MemoryEntryFields {
  /** The file name inside the memory folder. */
  file: string
  /** The file's modification time on disk and its size in bytes: a save or a delete names both (memory-write.ts). */
  mtimeMs: number
  size: number
  /** Why the entry is never written: it is a symbolic link, or its name is none worfy writes. Null: it may be. */
  locked: 'link' | 'name' | null
  /** Whether a link of MEMORY.md points at the file. */
  inIndex: boolean
  /** The file's text, up to MEMORY_READ_CAP bytes. */
  text: string
  /** Whether the file is longer than MEMORY_READ_CAP and `text` is its beginning only. */
  truncated: boolean
}

export interface ClaudeMemoryIndex extends MemoryIndexSize {
  /** Whether MEMORY.md is longer than MEMORY_READ_CAP: the size is then of its beginning, already over the limit. */
  truncated: boolean
}

export interface ClaudeMemoryRepo {
  /** The repository root as asked. */
  root: string
  dir: string
  source: MemoryDirSource
  readOnly: MemoryReadOnly
  /** Whether the folder exists; the runtime creates it only when a Session of the repository builds its prompt. */
  exists: boolean
  /** The code of the error when the folder is there and cannot be read (EACCES): index and entries are then not known. */
  unreadable?: string
  /** The index's size; null when MEMORY.md is missing, a link out of the folder, or cannot be read. */
  index: ClaudeMemoryIndex | null
  /** The code of the error when MEMORY.md is there and cannot be read (EACCES): what it lists is then not known. */
  indexUnreadable?: string
  /** The entries, by file name: every `*.md` of the folder but MEMORY.md that can be read. */
  entries: ClaudeMemoryEntry[]
}

export interface ReadMemoryOptions {
  env?: Env
  home?: string
}

interface CappedText {
  text: string
  truncated: boolean
  mtimeMs: number
  size: number
}

/** Whether `real` lies inside the folder `realDir`, both with links resolved; `path` is the platform's path module. */
export function insideFolder(realDir: string, real: string, path: typeof posix = process.platform === 'win32' ? win32 : posix): boolean {
  const rel = path.relative(realDir, real)
  return rel !== '' && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !path.isAbsolute(rel)
}

/**
 * The file `file` of the folder `realDir`, up to MEMORY_READ_CAP bytes, with the time of the open file. Null for a
 * file gone, unreadable, not a regular file, or a link that leads out of the folder. A FIFO, a socket or a device is
 * refused by its stat before it is opened: opening a FIFO waits for a writer and would hold the read, and a thread of
 * the pool, forever. A cut never splits a character: the decoder holds back the bytes of an unfinished one.
 * `failed` hears the code of an error other than that the file is gone.
 */
async function readCapped(realDir: string, file: string, failed: (code: string) => void = () => undefined): Promise<CappedText | null> {
  const failure = (error: unknown): null => {
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown error'
    if (code !== 'ENOENT') failed(code)
    return null
  }
  let real: string
  try {
    real = await realpath(join(realDir, file))
    if (!insideFolder(realDir, real) || !(await stat(real)).isFile()) return null
  } catch (error) {
    return failure(error)
  }
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    // shortcut: a FIFO swapped in for the file between the stat and the open still holds the read, open with
    // O_NONBLOCK once such a swap is seen in a memory folder.
    handle = await open(real, 'r')
    const info = await handle.stat()
    if (!info.isFile()) return null
    const buffer = Buffer.alloc(Math.min(info.size, MEMORY_READ_CAP))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    const truncated = info.size > MEMORY_READ_CAP
    const text = new TextDecoder('utf-8').decode(buffer.subarray(0, bytesRead), { stream: truncated })
    return { text, truncated, mtimeMs: info.mtimeMs, size: info.size }
  } catch (error) {
    return failure(error)
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

/** Why worfy never writes the folder: a setting of the repository names it, or the env override does. Null: it may. */
export type MemoryReadOnly = 'repository' | 'override' | null

/**
 * The memory folder of the repository at `root` on this machine, as the list finds it, and whether worfy may write it.
 * It may write the default folder of the repository and one the user's own settings.json names. A folder a repository
 * names in its settings is whatever its author wrote there — its own docs, another Project's memory, the Claude home.
 */
export async function memoryDirOfRepo(root: string, options: ReadMemoryOptions = {}): Promise<ClaudeMemoryDir & { readOnly: MemoryReadOnly }> {
  const env = options.env ?? process.env
  const home = options.home ?? homedir()
  const setting = await autoMemoryDirectorySetting(root, claudeConfigDir(env, process.platform, home))
  const found = claudeMemoryDir({ root, env, home, autoMemoryDirectory: setting?.value })
  const readOnly = found.source === 'override' ? 'override' : found.source === 'setting' && setting?.from !== 'user' ? 'repository' : null
  return { ...found, readOnly }
}

/**
 * Whether worfy writes a file of this name as an entry: a bare `*.md` name without a separator, a drive or stream `:`
 * or a NUL, and not MEMORY.md in any letter case.
 */
export function entryNameAllowed(file: string): boolean {
  return /^[^/\\:]+\.md$/i.test(file) && !file.includes('\0') && file.toLowerCase() !== MEMORY_INDEX.toLowerCase()
}

async function readRepo(root: string, options: ReadMemoryOptions): Promise<ClaudeMemoryRepo> {
  const { path: dir, source, readOnly } = await memoryDirOfRepo(root, options)
  let names: string[]
  let links: Set<string>
  let realDir: string
  try {
    // A link is listed too: readCapped follows it only into the folder.
    const items = await readdir(dir, { withFileTypes: true })
    links = new Set(items.filter((item) => item.isSymbolicLink()).map((item) => item.name))
    names = items.filter((item) => item.isFile() || item.isSymbolicLink()).map((item) => item.name)
    realDir = await realpath(dir)
  } catch (error) {
    const nothing = { root, dir, source, readOnly, index: null, entries: [] }
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown error'
    return code === 'ENOENT' ? { ...nothing, exists: false } : { ...nothing, exists: true, unreadable: code }
  }
  let indexUnreadable: string | undefined
  const index = names.includes(MEMORY_INDEX) ? await readCapped(realDir, MEMORY_INDEX, (code) => (indexUnreadable = code)) : null
  const targets = indexTargets(index?.text ?? '')
  const files = names.filter((name) => name.toLowerCase().endsWith('.md') && name !== MEMORY_INDEX).sort()
  const entries: ClaudeMemoryEntry[] = []
  for (const file of files) {
    const read = await readCapped(realDir, file)
    if (read === null) continue
    const locked = links.has(file) ? 'link' : entryNameAllowed(file) ? null : 'name'
    entries.push({ file, locked, ...parseMemoryEntry(read.text), mtimeMs: read.mtimeMs, size: read.size, inIndex: targets.has(file), text: read.text, truncated: read.truncated })
  }
  return { root, dir, source, readOnly, exists: true, index: index === null ? null : { ...indexSize(index.text), truncated: index.truncated }, ...(indexUnreadable === undefined ? {} : { indexUnreadable }), entries }
}

/**
 * The Claude memory of each repository of a Project, in the order given: each repository has its own folder. Reads
 * this machine's folders only and writes nothing.
 */
export async function readClaudeMemory(roots: readonly string[], options: ReadMemoryOptions = {}): Promise<ClaudeMemoryRepo[]> {
  return Promise.all(roots.map((root) => readRepo(root, options)))
}
