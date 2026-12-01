// The memory guard of a Session without a person (worfy-memory ticket 02; the Epic spec, the advisor's decisions, the
// owner's answers Q9 and Q12). Claude Code's auto memory (the Claude memory folders, one per git repository and
// machine) is written only in a Session a person is at: there someone reads what the agent keeps. A Session that runs
// without a person — Autopilot now — puts the note into its report instead, and the owner says «remember» later.
//
// The PreToolUse hook of such a Session (src/main/vendors/claude/options.ts, memoryGuard) asks memoryToolDecision
// about each tool call, with whether a person is at the Session read at that call (Q12): a stopped run gives its
// Session back to a person in the same process (Session.becomeAttended), and from then on memory is written again.
//
// - Edit, MultiEdit, Write and NotebookEdit are refused a path in a memory folder: by its written form (`..` folded,
//   relative to the shell's folder) and by its real form (links followed). Compared without regard to case: refusing
//   a path in another case is safe, and macOS and Windows disks ignore it. On Windows a device path (`\\?\C:\…`) and
//   a share of this machine (`\\localhost\C$\…`) are read as the drive path they name, and a name Windows rewrites in
//   the place of `projects`, the repository's folder or `memory` (`memory.`, `memory::$INDEX_ALLOCATION`, `MEMORY~1`)
//   is refused. A
//   path the guard cannot place at all (another machine's share) is refused when its names hold a memory folder's tail
//   (`.claude\projects\<x>\memory`, the override folder's last name); any other is let through: a Project may sit on
//   a share (`\\nas\share`, `\\wsl.localhost\…`).
// - Bash (and PowerShell, Claude Code's shell tool on Windows) is refused a command whose text names a memory folder:
//   absolute, or below the home folder through `~`, `$HOME`, `$USERPROFILE`, `$env:USERPROFILE`, `%USERPROFILE%` and
//   their `${…}` forms; quotes may stand around a separator (`"$HOME"/.claude/…`, `~/'.claude/…'`).
// - A path the shell builds — from a variable, relative after a `cd`, with `./`, `..` or a glob in place of a name, or a
//   name cut by quotes — is not in the text, and goes through. This is the known boundary (ADR of worfy-memory ticket
//   06); the Harness rules forbid such a write without a person.
// - Every other tool is allowed, a read of a memory folder included; so is everything in a Session with a person.
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { nodeFileSystem, type FileSystem } from './auto-approve/roots'
import { pathForms, rewrittenWindowsName } from './product-guard'

/** What the agent reads when the guard refuses a write to Claude memory (English: ADR-0074). */
export const MEMORY_REFUSAL = 'Memory is written only in a Session with a person. Put the note into your report.'

export type MemoryToolDecision = { allow: true } | { allow: false; reason: string }

/** Where a tool call is judged. */
export interface MemoryGuardPlace {
  /**
   * The Claude memory folders, absolute. A name `*` stands for any one folder name: `<base>/projects/*\/memory` is the
   * memory folder of every repository under that base (claudeMemoryFolders).
   */
  memoryFolders: readonly string[]
  /** The folder a relative path is read against: the shell's folder of the call, else the Session's cwd; null when unknown. */
  cwd: string | null
  /** A person is at the Session at this call (SessionStart.unattended, read at each call by the caller). */
  attended: boolean
  /** The home folder `~` and `$HOME` stand for in a command. Absent or null: those spellings are not looked for. */
  home?: string | null | undefined
}

/** The tools that write a file, and the field of their input that names it. */
const FILE_TOOLS: Readonly<Record<string, string>> = {
  Edit: 'file_path',
  MultiEdit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
}

/** The tools that run a shell command from the field `command`. */
const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell'])

const ALLOW: MemoryToolDecision = { allow: true }
const REFUSE: MemoryToolDecision = { allow: false, reason: MEMORY_REFUSAL }

/**
 * Whether the tool call `tool` with `input` may run, as far as Claude memory goes. Never throws for input it cannot
 * read: such a call writes no memory file the guard can see, and is allowed.
 */
export function memoryToolDecision(
  tool: string,
  input: unknown,
  place: MemoryGuardPlace,
  platform: NodeJS.Platform,
  fsys: FileSystem = nodeFileSystem,
): MemoryToolDecision {
  if (place.attended) return ALLOW
  const field = Object.hasOwn(FILE_TOOLS, tool) ? FILE_TOOLS[tool] : undefined
  if (field !== undefined) {
    const path = fieldOf(input, field)
    if (typeof path !== 'string' || path === '') return ALLOW
    const win = platform === 'win32'
    const own = win ? driveForm(path) : path
    // A share left after driveForm is another machine's (or a `\\?\UNC\` path): not a path below the shell's folder.
    const forms = win && /^[\\/]{2}/.test(own) ? [] : pathForms(own, place.cwd, platform, fsys).map(segments)
    const folders = folderForms(place.memoryFolders, platform, fsys)
    if (forms.length === 0) {
      // A Project may sit on a share (\\nas\share, \\wsl.localhost\…): only a path whose names hold a memory folder's tail is refused.
      const relative = !/^(?:[\\/]|[A-Za-z]:)/.test(own)
      const names = segments(relative && place.cwd !== null ? `${place.cwd}\\${own}` : own)
      if (!folders.some((folder) => holdsTail(names, folder))) return ALLOW
      return { allow: false, reason: `${MEMORY_REFUSAL} The guard cannot place ${path}, so it is refused.` }
    }
    if (forms.some((form) => folders.some((folder) => within(form, folder)))) return REFUSE
    return win && forms.some((form) => folders.some((folder) => rewrittenBelow(form, folder))) ? REFUSE : ALLOW
  }
  if (SHELL_TOOLS.has(tool)) {
    const command = fieldOf(input, 'command')
    if (typeof command !== 'string') return ALLOW
    return commandPatterns(place, platform, fsys).some((pattern) => pattern.test(command)) ? REFUSE : ALLOW
  }
  return ALLOW
}

/**
 * Every place Claude Code may keep auto memory, in `env` — the environment of the Session's Claude Code — as folders
 * memoryToolDecision takes: the override folder (`CLAUDE_COWORK_MEMORY_PATH_OVERRIDE`) itself, and
 * `<base>/projects/*\/memory` for each base Claude Code may use (`CLAUDE_CODE_REMOTE_MEMORY_DIR`, `CLAUDE_CONFIG_DIR`,
 * `.claude` in the home folder of `env` and of this process).
 *
 * The guard takes all of them at once and every repository's folder under each: no Session without a person writes
 * any memory. Which one of them is a given repository's folder is the rule of path of worfy-memory ticket 01; it is a
 * folder inside this set whatever that rule's order, so the guard needs no second copy of it. The setting
 * `autoMemoryDirectory` is not read here.
 */
export function claudeMemoryFolders(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform = process.platform): string[] {
  const path = platform === 'win32' ? win32 : posix
  const given = (name: string): string | null => {
    const value = env[name]
    return value === undefined || value === '' ? null : path.resolve(value)
  }
  const homes = [given('HOME'), platform === 'win32' ? given('USERPROFILE') : null, homedir()]
  const bases = [given('CLAUDE_CODE_REMOTE_MEMORY_DIR'), given('CLAUDE_CONFIG_DIR'), ...homes.map((home) => (home === null ? null : path.join(home, '.claude')))]
  const folders = [given('CLAUDE_COWORK_MEMORY_PATH_OVERRIDE'), ...bases.map((base) => (base === null ? null : path.join(base, 'projects', '*', 'memory')))]
  return [...new Set(folders.filter((folder): folder is string => folder !== null))]
}

/** The home folder `~` stands for in the commands of a Session whose Claude Code has `env`. */
export function commandHome(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform = process.platform): string {
  const home = env.HOME ?? (platform === 'win32' ? env.USERPROFILE : undefined)
  return home === undefined || home === '' ? homedir() : home
}

function fieldOf(input: unknown, field: string): unknown {
  return typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[field] : undefined
}

/** The names of a normalized absolute path, in lower case: `/a/B` → `a`, `b`; `C:\\a` → `c:`, `a`. */
function segments(path: string): string[] {
  return path
    .split(/[\\/]+/)
    .filter((name) => name !== '')
    .map((name) => name.toLowerCase())
}

/**
 * `path` as the drive path a Windows device path or a share of this machine names: `\\?\C:\x`, `\\.\C:\x`,
 * the NT spelling `\??\C:\x`, `\\localhost\C$\x`, `//127.0.0.1/c$/x` → `C:\x`. Any other path stays as it is.
 */
function driveForm(path: string): string {
  const text = path.replaceAll('/', '\\')
  const device = /^(?:\\\\[?.]|\\\?\?)\\([A-Za-z]:(?:\\.*)?)$/s.exec(text)
  if (device !== null) return device[1] ?? path
  const share = /^\\\\(?:localhost|127\.0\.0\.1|\[::1\])\\([A-Za-z])\$(\\.*)?$/is.exec(text)
  return share === null ? path : `${share[1] ?? ''}:${share[2] ?? '\\'}`
}

/**
 * Whether the names `path` of a path that cannot be placed hold the tail of the memory folder `folder`: the two names
 * before its `*` and the rest (`.claude`, `projects`, any, `memory`), or the last name of a folder without one.
 */
function holdsTail(path: readonly string[], folder: readonly string[]): boolean {
  const star = folder.indexOf('*')
  const tail = star < 0 ? folder.slice(-1) : folder.slice(Math.max(0, star - 2))
  for (let at = 0; at + tail.length <= path.length; at += 1) {
    if (tail.every((name, index) => name === '*' || name === path[at + index])) return true
  }
  return false
}

/** `name` as Windows opens it: without a stream (`x:y`, `x::$INDEX_ALLOCATION`) and without trailing dots and spaces. */
const openedAs = (name: string): string => name.replace(/:.*$/s, '').replace(/[. ]+$/, '')

/** Whether `name` has the form of an 8.3 short name (`MEMORY~1`, `PROJEC~1`): at most 8 characters, `~` and a digit, an extension of at most 3. */
const shortName = (name: string): boolean => /^[^.~]{1,6}~\d{1,6}(?:\.[^.]{1,3})?$/.test(name) && (name.split('.')[0] ?? '').length <= 8

/**
 * Whether `path` reaches into the memory folder `folder` through names Windows rewrites before it opens it
 * (rewrittenWindowsName): only where `projects`, the repository's folder and `memory` stand (the last name of a folder
 * without `*`), and only with a name below them. Each such name is the folder's own, opens as it (`memory.`,
 * `memory::$INDEX_ALLOCATION`) or may be its 8.3 name (`MEMORY~1`); one of them at least is rewritten. A file of the
 * repository's folder (`projects\\r\\session~1.jsonl`) is not looked at.
 */
function rewrittenBelow(path: readonly string[], folder: readonly string[]): boolean {
  const star = folder.indexOf('*')
  const first = (star < 0 ? folder.length : star) - 1
  if (first < 0 || path.length <= folder.length || !within(path, folder.slice(0, first))) return false
  let rewritten = false
  for (let index = first; index < folder.length; index += 1) {
    const name = path[index] ?? ''
    const own = folder[index] ?? ''
    if (own === '*' || name === own) continue
    if (!rewrittenWindowsName(name) || !(openedAs(name) === own || shortName(name))) return false
    rewritten = true
  }
  return rewritten
}

/** Whether `path` is the folder `folder` (names, `*` for any one) or lies below it. */
function within(path: readonly string[], folder: readonly string[]): boolean {
  return path.length >= folder.length && folder.every((name, index) => name === '*' || name === path[index])
}

/**
 * Each memory folder by its names, in its written form and in its real form: the part before the first `*` resolved
 * as a tool's path is (pathForms), the rest kept.
 */
function folderForms(folders: readonly string[], platform: NodeJS.Platform, fsys: FileSystem): string[][] {
  const out: string[][] = []
  for (const folder of folders) {
    const names = folder.split(/[\\/]+/)
    const star = names.indexOf('*')
    const head = star < 0 ? folder : names.slice(0, star).join(platform === 'win32' ? '\\' : '/')
    const rest = star < 0 ? [] : names.slice(star).filter((name) => name !== '')
    const forms = pathForms(head === '' ? '/' : head, null, platform, fsys)
    for (const form of forms.length === 0 ? [head] : forms) out.push([...segments(form), ...rest.map((name) => name.toLowerCase())])
  }
  return out
}

/** Between two names: a separator, with quotes around it (`"$HOME"/.claude`, `~/'.claude/…'`). */
const SEP = '[\'"]*[\\\\/]+[\'"]*'
/** One name of a path in a command: what a word may hold up to the next separator, quote or shell operator. */
const ANY_NAME = '[^\\\\/\\s\'"`;|&<>(){}]+'
/** After a folder's last name: the end, a separator, a space, a quote or a shell operator. */
const END = '(?=$|[\\\\/\\s\'"`;|&<>)}])'
/** How a command names the home folder. */
const HOME_SPELLINGS = ['~', '$HOME', '${HOME}', '$USERPROFILE', '${USERPROFILE}', '$env:USERPROFILE', '${env:USERPROFILE}', '$env:HOME', '${env:HOME}', '%USERPROFILE%']

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A name as a command spells it: a space may come escaped (`a\ b`). */
const nameSource = (name: string): string => (name === '*' ? ANY_NAME : escape(name).replaceAll(' ', '\\\\? '))

/** The patterns of every spelling of every memory folder in a command's text. */
function commandPatterns(place: MemoryGuardPlace, platform: NodeJS.Platform, fsys: FileSystem): RegExp[] {
  const win = platform === 'win32'
  const homeForms = place.home == null ? [] : pathForms(place.home, null, platform, fsys).map(segments)
  const sources = new Set<string>()
  for (const folder of folderForms(place.memoryFolders, platform, fsys)) {
    const [first, ...rest] = folder
    if (first === undefined) continue
    const drive = win ? /^([a-z]):$/.exec(first) : null
    // Absolute: `/a/b`; on Windows `C:\\a`, `C:/a` and Git Bash's `/c/a`.
    const head = drive === null ? `${SEP}${nameSource(first)}` : `(?:${drive[1] ?? ''}:|${SEP}${drive[1] ?? ''})`
    sources.add(`${head}${rest.map((name) => `${SEP}${nameSource(name)}`).join('')}${END}`)
    for (const home of homeForms) {
      // The folder lies below the home folder: spelled from `~` on.
      if (!within(folder, home)) continue
      const below = folder.slice(home.length).map((name) => `${SEP}${nameSource(name)}`).join('')
      sources.add(`(?:${HOME_SPELLINGS.map(escape).join('|')})${below}${END}`)
    }
  }
  return [...sources].map((source) => new RegExp(source, 'i'))
}
