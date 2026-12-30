// What a Product Session may do with its tools (worfy-product-session ticket 02; the Epic spec, how it
// works, the limits, and the owner's answers Q3, Q5, Q6). A Product Session is the Product owner's
// advisor: it changes no code, takes no Tickets and never touches git. The PreToolUse hook of its Claude
// Code (src/main/vendors/claude/options.ts, toolUseHooks) asks productToolDecision about each tool call
// and refuses the call when the answer is a refusal; the agent reads the reason.
//
// - Edit, MultiEdit, Write and NotebookEdit may write only below the Product Session folder of the
//   Project (src/shared/product/paths.ts, ADR-0101): `docs/product/` in Full mode, `<Workflow
//   folder>/product/` in Silent mode. The target is judged by both its written and its real form: the
//   written path, `..` folded, lies below the folder's written path in the same case, and the real path
//   (the nearest existing folder resolved by the system, every link and junction followed) lies below
//   the folder's real path. A link that leads out, a `..` after a missing folder, a path in another case
//   (macOS and Windows disks ignore case, a Linux one does not) and, on Windows, a name the system
//   rewrites (`x.`, `x:stream`, `PRODUC~1`) are refused.
// - A write outside that folder (worfy-polish ticket 82, the owner's decision 2026-11-09) is no plain
//   refusal: a person may allow it. Below a folder of the Project's list «Product Session may also write
//   here» (`alsoWritable`, the real path below the folder's real path) it is allowed; elsewhere the
//   refusal carries `ask` — the file's real path and its folder — and the PreToolUse hook puts the
//   question to the person at the Session (src/main/vendors/claude/options.ts, productGuard). For a file
//   right in the Project's folder, in one above it or in the top of a repository only this write may be
//   allowed (`onceOnly`): its folder on the list would open the whole repository. Never asked
//   and never allowed, list or not: a path through a `.git` folder of any repository and a path below a
//   closed folder (`closed`: worfy's data folder, the Claude home with the Harness in it).
// - Bash (and PowerShell, Claude Code's shell tool on Windows, and Monitor with a `command`, read as
//   Bash; a Monitor of a WebSocket runs none) is refused the known commands that write to the repository
//   or to Tickets: the Ticket CLI (`bin/ticket`), the git commands of GIT_WRITES but for their reading
//   forms (GIT_READS: `git stash list`), the `gh pr` commands of GH_PR_WRITES, a `gh api` that writes,
//   `pnpm` and `npm`. The command is read as the shell reads it: words in quotes are one word
//   (`grep "pnpm"` searches, `git -C "a b" commit` commits), a backslash-newline joins lines, `$(…)`,
//   backticks, `bash -c` and `eval` are read as commands too, and a wrapper is passed with its options
//   and their values (`env -u X git push` pushes). This is not a sandbox (spec,
//   risk 2): a command that writes another way goes through, and the Product Session rules (ticket 10)
//   name the limit in words.
// - EnterWorktree, ExitWorktree and an Agent with an `isolation` are refused (audit-2026-12-21 ticket 25):
//   they make or remove a worktree and its branch, or start an agent this guard does not hear. A Subagent
//   whose own definition asks for a worktree goes through: the call does not say so.
// - Every other tool is allowed.
//
// The guard fails closed: input it cannot read, a folder it cannot resolve, or an error of its own is
// a refusal, never an allowance.
import { GH_READ_GROUPS, GH_READ_VERBS, ghApiCall, httpVerdict, READ_METHODS } from '../../shared/agent/continue-plan'
import { AGENT_TOOLS } from '../../shared/transcript/subagents'
import { normalizePath, nodeFileSystem, type FileSystem } from './auto-approve/roots'
import { fileToolField, guardedShell, type Shell } from './tool-targets'

/**
 * A write outside the Product Session folder a person may still allow (worfy-polish ticket 82): the file's
 * real path, and its folder — what «Always allow in <folder>» adds to the Project's list.
 */
export interface ProductWriteTarget {
  path: string
  folder: string
  /** The folder holds the whole Project or is the top of a repository: only this write may be allowed, never the folder. */
  onceOnly?: true
}

/**
 * `ask` on a refusal: a person may allow the call (ProductWriteTarget); without one, the refusal stands.
 * `asked` on an allowance: the person at the Session allowed it, and Claude Code is told so, so it does
 * not ask again (src/main/vendors/claude/options.ts, toolUseHooks).
 */
export type ProductToolDecision = { allow: true; asked?: true } | { allow: false; reason: string; ask?: ProductWriteTarget }

/**
 * What the person at the Session answered to a write outside the Product Session folder: this write
 * (`once`), this one and every later one in its folder (`always`), or no (`deny`); `unattended` — no
 * one is there to ask; `cancelled` — the turn was interrupted, the conversation cleared or the Session closed first.
 */
export type ProductWriteAnswer = 'once' | 'always' | 'deny' | 'unattended' | 'cancelled' | 'not-started'

/** The question about one write outside the Product Session folder. */
export interface ProductWriteQuestion {
  toolName: string
  toolUseId: string | null
  input: unknown
  target: ProductWriteTarget
  /** «Always allow in <folder>» is offered: the Session is in a Project, whose settings keep the list, and the folder is no whole repository (ProductWriteTarget.onceOnly). */
  alwaysOffered: boolean
  signal: AbortSignal
  /** The Subagent that writes (PermissionAsk.agent); absent or null: the main thread. */
  agent?: string | null
}

/** Puts the question to the person at the Session (the Claude driver over the Session's gate, src/main/vendors/claude/session.ts). */
export type ProductWriteAsker = (question: ProductWriteQuestion) => Promise<ProductWriteAnswer>

/**
 * The Project's list «Product Session may also write here» (`productWriteFolders` of its settings,
 * src/main/projects/settings.ts): read at each write, so a folder removed in Project settings is asked
 * about again, and added to by «Always allow in <folder>».
 */
export interface ProductWriteList {
  read(): readonly string[]
  add(folder: string): void
}

/** Where a Product Session's tool call is judged. */
export interface ProductGuardPlace {
  /** The Product Session folder of the Project (productFolder); null when it could not be found, and then every write is refused. */
  productDir: string | null
  /** The folder a relative path is read against: the shell's folder of the call, else the Session's cwd; null when unknown. */
  cwd: string | null
  /** The folder of the Project the Session works in, whatever folder its shell is in. Absent: unknown. */
  projectDir?: string | undefined
  /** The Project's list «Product Session may also write here» (worfy-polish ticket 82): a write below one of them is allowed. Absent: none. */
  alsoWritable?: readonly string[] | undefined
  /** Folders no write reaches, asked or listed: worfy's data folder, the Claude home (the Harness in it). Absent: none. */
  closed?: readonly string[] | undefined
}

/** The git commands that change the repository (Q3, Q5: a Product Session never touches git). */
const GIT_WRITES: ReadonlySet<string> = new Set([
  'add', 'commit', 'push', 'merge', 'rebase', 'reset', 'pull', 'checkout', 'switch', 'restore', 'stash', 'cherry-pick',
  'revert', 'rm', 'mv', 'clean', 'apply', 'am', 'tag', 'branch', 'worktree',
])
/** The commands of GIT_WRITES that only read in some forms: whether `args`, the words after the command, are such a form. */
const GIT_READS: Readonly<Record<string, (args: readonly string[]) => boolean>> = {
  apply: (args) => args.some((arg) => /^--(check|stat|numstat|summary)$/.test(arg)) && !args.includes('--apply'),
  branch: (args) => listsRefs(args, /^-[aiqrv]*l[ailqrv]*$/, /^-[aiqrv]+$/),
  clean: (args) => args.some((arg) => /^(--dry-run|-[dfiqxX]*n[dfinqxX]*)$/.test(arg)),
  stash: ([sub]) => sub === 'list' || sub === 'show',
  tag: (args) => listsRefs(args, /^-([il]*l[il]*|v|[il]*n\d*)$/, /^-i$/),
  worktree: ([sub]) => sub === 'list',
}
/** gh's aliases of its `pr` commands. */
const GH_PR_ALIASES: Readonly<Record<string, string>> = { new: 'create', co: 'checkout' }
/** The `gh pr` commands that change a PR, or switch the branch of the working copy (`checkout`). */
const GH_PR_WRITES: ReadonlySet<string> = new Set(['create', 'checkout', 'merge', 'close', 'reopen', 'edit', 'comment', 'review', 'ready'])
/** git options that take the next word as their value. */
const GIT_VALUE_OPTIONS: ReadonlySet<string> = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'])
/** gh options that take the next word as their value. */
const GH_VALUE_OPTIONS: ReadonlySet<string> = new Set(['-R', '--repo', '--hostname'])
/** Words before the command itself: shell keywords and commands that run the next word. */
const LEADING_WORDS: ReadonlySet<string> = new Set([
  'sudo', 'env', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'timeout', 'gtimeout', 'xargs', 'npx', 'corepack', 'stdbuf', 'caffeinate',
  'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}', 'return', 'coproc', 'function', 'noglob', 'nocorrect', 'repeat', 'start-process', 'saps',
])
/** The options of LEADING_WORDS that take the next word as their value, short ones also at the end of a cluster (`xargs -0I {}`). */
const LEADING_VALUE_OPTIONS: Readonly<Record<string, RegExp>> = {
  sudo: /^-[AbEHKklnPSVv]*[CDghpRrTtUu]$/,
  stdbuf: /^-[ioe]$/,
  env: /^(-[0iv]*[uCP]|--unset|--chdir)$/,
  exec: /^-[cl]*a$/,
  time: /^(-[ahlpv]*[of]|--output|--format)$/,
  nice: /^(-n|--adjustment)$/,
  timeout: /^(-[fpv]*[ks]|--kill-after|--signal)$/,
  gtimeout: /^(-[fpv]*[ks]|--kill-after|--signal)$/,
  xargs: /^(-[0oprtx]*[IJLnPsdEaRS]|--(max-args|max-procs|max-chars|delimiter|arg-file))$/,
  npx: /^(-y?p|--package)$/,
}
/** Shells that run a script given as an argument (`-c`, `-lc`; PowerShell: `-Command`, cmd: `/c`) or on their input. */
const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish', 'pwsh', 'powershell', 'cmd'])
/** Programs that run a script file named by their first word that is not an option. */
const INTERPRETERS: ReadonlySet<string> = new Set(['node', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell'])
/** How deep `bash -c`, `eval`, `$(…)` and backticks are followed; deeper is refused. */
const MAX_NESTING = 8

const FOLDER_REASON = 'A Product Session writes files only below its Product Session folder'
const SHELL_REASON =
  'A Product Session changes no code, takes no Tickets and never touches git, so the command is refused. Read and check freely (git log, gh pr view, epic-status); name the change for the Orchestrator instead of making it.'
const WORKTREE_REASON =
  'A Product Session never touches git, and this call makes, enters or removes a git worktree, so it is refused. Read the files where they are.'
const ISOLATION_REASON =
  'A Product Session never touches git, and an agent with an isolation works in a copy of the repository: in a new git worktree, or in the cloud, where no guard judges its calls. So the call is refused; start the agent without isolation.'

const refuse = (reason: string): ProductToolDecision => ({ allow: false, reason })
const ALLOW: ProductToolDecision = { allow: true }

/**
 * Whether a Product Session may make the tool call `tool` with `input`. Never throws: anything it cannot
 * judge is refused.
 */
export function productToolDecision(
  tool: string,
  input: unknown,
  place: ProductGuardPlace,
  platform: NodeJS.Platform,
  fsys: FileSystem = nodeFileSystem,
): ProductToolDecision {
  try {
    const field = fileToolField(tool)
    if (field !== undefined) return fileDecision(fieldOf(input, field), place, platform, fsys)
    const shell = guardedShell(tool)
    if (shell !== undefined) {
      const command = fieldOf(input, 'command')
      // A Monitor of a WebSocket (`ws`) runs no command.
      return tool === 'Monitor' && command === undefined ? ALLOW : shellDecision(command, shell)
    }
    if (tool === 'EnterWorktree' || tool === 'ExitWorktree') return refuse(`${tool}: ${WORKTREE_REASON}`)
    // Any isolation, one a later Claude Code adds too.
    if (AGENT_TOOLS.has(tool) && (fieldOf(input, 'isolation') ?? '') !== '') return refuse(ISOLATION_REASON)
    return ALLOW
  } catch (error) {
    return refuse(`The Product Session guard could not judge this ${tool} call, so it is refused: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function fieldOf(input: unknown, field: string): unknown {
  return typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[field] : undefined
}

// --- Files ----------------------------------------------------------------------------------

/** How a path is spelled for a comparison: normalized, and on macOS without the Data volume's second spelling. */
interface Spelling {
  win: boolean
  /** The normalized form of an absolute path (normalizePath), in one spelling; null when it is not one. */
  normal(path: string): string | null
  /** The real form (realForm), in the same spelling; null when it cannot be told. */
  real(path: string): string | null
}

/** macOS reaches every folder of the Data volume a second way: `/System/Volumes/Data/Users/owner` is `/Users/owner`. */
const DATA_VOLUME = '/system/volumes/data'

/**
 * `path` (normalized, absolute) without a leading `/System/Volumes/Data` in any case: macOS firmlinks the
 * Data volume to the root, and its disk ignores case, so the two spellings name one file (the system's
 * realpath keeps whichever it was given).
 */
export function oneMacSpelling(path: string): string {
  const head = path.slice(0, DATA_VOLUME.length).toLowerCase()
  if (head !== DATA_VOLUME) return path
  const rest = path.slice(DATA_VOLUME.length)
  return rest === '' ? '/' : rest.startsWith('/') ? rest : path
}

function spelling(platform: NodeJS.Platform, fsys: FileSystem): Spelling {
  const win = platform === 'win32'
  const one = (path: string | null): string | null => (path === null || platform !== 'darwin' ? path : oneMacSpelling(path))
  return { win, normal: (path) => one(normalizePath(path, win)), real: (path) => one(realForm(path, win, fsys)) }
}

/**
 * The forms a tool's `path` is judged by, as this guard judges its own: absolute against `cwd`, normalized in one
 * spelling, and its real form (links followed) when that can be told and differs. Empty when `path` cannot be placed:
 * relative without a `cwd`, a UNC path. The memory guard (src/main/agent/memory-guard.ts) reads paths this way too.
 */
export function pathForms(path: string, cwd: string | null, platform: NodeJS.Platform, fsys: FileSystem = nodeFileSystem): string[] {
  const spell = spelling(platform, fsys)
  const raw = absolute(path, cwd, spell.win)
  const written = raw === null ? null : spell.normal(raw)
  if (raw === null || written === null) return []
  const real = spell.real(raw)
  return real === null || real === written ? [written] : [written, real]
}

function fileDecision(path: unknown, place: ProductGuardPlace, platform: NodeJS.Platform, fsys: FileSystem): ProductToolDecision {
  if (place.productDir === null) return refuse(`${FOLDER_REASON}, and the folder of this Project could not be found, so no file may be written.`)
  const below = `${FOLDER_REASON} ${place.productDir}`
  if (typeof path !== 'string' || path === '') return refuse(`${below}; this call names no file.`)
  const spell = spelling(platform, fsys)
  const { win } = spell
  const raw = absolute(path, place.cwd, win)
  const written = raw === null ? null : spell.normal(raw)
  const folder = spell.normal(place.productDir)
  if (raw === null || written === null || folder === null) return refuse(`${below}; ${path} is not a path it can place.`)
  if (win && rewrittenName(raw, [normalizePath(place.productDir, win), place.cwd === null ? null : systemForm(place.cwd, win)])) return refuse(`${below}; ${path} has a name Windows rewrites before it opens it.`)
  // Written in another case, the path may be another folder on a disk that does not ignore case.
  const writtenBelow = strictlyBelow(written, folder, win)
  const real = spell.real(raw)
  if (real === null) return refuse(writtenBelow ? `${below}; where ${path} really leads cannot be told.` : `${below}; ${path} is not below it.`)
  if (writtenBelow) {
    const realFolder = spell.real(folder)
    if (realFolder === null) return refuse(`${below}; where ${path} really leads cannot be told.`)
    if (strictlyBelow(real, realFolder, win)) return ALLOW
  }
  const outside = writtenBelow ? `${below}; ${path} leads to ${real}, which is not below it` : `${below}; ${path} is not below it`
  // Outside the folder: closed places stay refused without a question, whatever the list says.
  const closed = closedPlace([written, real], place.closed ?? [], spell)
  if (closed !== null) return refuse(`${outside}, and ${closed} is never written by a Product Session, not even with a person's leave.`)
  for (const each of place.alsoWritable ?? []) {
    const listed = spell.normal(each)
    const realListed = listed === null ? null : spell.real(listed)
    if (realListed !== null && strictlyBelow(real, realListed, win)) return ALLOW
  }
  const asked = parentOf(real, win)
  return { allow: false, reason: `${outside}.`, ask: { path: real, folder: asked, ...(holdsRepository(asked, place.projectDir, spell, fsys) ? { onceOnly: true as const } : {}) } }
}

/** Whether `folder` (a real path) is the Project's folder or one above it, or the top of a repository: listed, it would open all of it. */
function holdsRepository(folder: string, projectDir: string | undefined, spell: Spelling, fsys: FileSystem): boolean {
  const project = projectDir === undefined ? null : spell.real(projectDir)
  if (project !== null && (project === folder || strictlyBelow(project, folder, spell.win))) return true
  return fsys.lstat(`${folder.replace(/[\\/]+$/, '')}${spell.win ? '\\' : '/'}.git`) !== null
}

/**
 * The closed place `paths` (normalized, absolute, in one spelling) reach, in words; null when none does: a
 * `.git` folder or file of any repository, or a folder of `closed` and anything below it, by its written
 * and its real form. Compared without regard to case: refusing a path in another case is safe, and macOS
 * and Windows disks ignore it.
 */
function closedPlace(paths: readonly string[], closed: readonly string[], spell: Spelling): string | null {
  const { win } = spell
  const sep = win ? '\\' : '/'
  const key = (path: string): string => path.toLowerCase()
  if (paths.some((path) => path.split(sep).some((name) => key(name) === '.git'))) return 'a .git folder'
  for (const each of closed) {
    const normal = spell.normal(each)
    if (normal === null) continue
    const forms = [normal, spell.real(normal)].filter((form): form is string => form !== null).map(key)
    for (const path of paths.map(key)) {
      if (forms.some((form) => path === form || strictlyBelow(path, form, win))) return normal
    }
  }
  return null
}

/** The folder `path` (normalized, absolute) lies in; a root stays itself. */
function parentOf(path: string, win: boolean): string {
  const at = path.lastIndexOf(win ? '\\' : '/')
  return topOf(at <= 0 ? path.slice(0, at + 1) : path.slice(0, at), win)
}

/**
 * `path` absolute against `cwd`, in the system's own form — on Windows `\\` separators, `C:\\x` for `c:/x`
 * and Git Bash's `/c/x` — with `.` and `..` kept, so the system walks it as the tool would; null when it
 * cannot be (a UNC path, no `cwd` for a relative one).
 */
function absolute(path: string, cwd: string | null, win: boolean): string | null {
  const own = systemForm(path, win)
  if (own !== null) return own
  const base = cwd === null ? null : systemForm(cwd, win)
  if (base === null) return null
  return systemForm(`${base.replace(/[\\/]+$/, '')}${win ? '\\' : '/'}${path}`, win)
}

function systemForm(path: string, win: boolean): string | null {
  if (!win) return path.startsWith('/') ? path : null
  let text = path.replaceAll('/', '\\')
  if (text.startsWith('\\\\')) return null
  const msys = /^\\([A-Za-z])(\\.*)?$/s.exec(text)
  if (msys !== null) text = `${msys[1] ?? ''}:${msys[2] ?? '\\'}`
  const drive = /^([A-Za-z]):(\\.*)$/s.exec(text)
  return drive === null ? null : `${(drive[1] ?? '').toUpperCase()}:${drive[2] ?? '\\'}`
}

/**
 * Whether a name of `path` below the folder it starts with of `known` (the Product Session folder, the
 * cwd) is one Windows changes before it opens it: a stream (`x:y`), a trailing dot or space, an 8.3
 * short name (`PRODUC~1`). The names of `known` itself are left alone: a temporary folder of Windows is
 * often spelled `RUNNER~1`.
 */
function rewrittenName(path: string, known: ReadonlyArray<string | null>): boolean {
  const lead = known.filter((each): each is string => each !== null).map((each) => each.replace(/[\\/]+$/, '')).filter((each) => path.startsWith(`${each}\\`))
  const start = Math.max(0, ...lead.map((each) => each.length + 1))
  const names = path.slice(start === 0 ? 3 : start).split('\\')
  return names.some(rewrittenWindowsName)
}

/**
 * Whether Windows changes the name `name` of a path before it opens it: a stream (`x:y`, `x::$INDEX_ALLOCATION`), a
 * trailing dot or space, an 8.3 short name (`PRODUC~1`). `.` and `..` are not names. The memory guard
 * (src/main/agent/memory-guard.ts) asks it too.
 */
export function rewrittenWindowsName(name: string): boolean {
  return name !== '.' && name !== '..' && (name.includes(':') || /[. ]$/.test(name) || /~\d/.test(name))
}

/** Whether the normalized `path` lies below the normalized `folder` (not the folder itself), case and all. */
function strictlyBelow(path: string, folder: string, win: boolean): boolean {
  const sep = win ? '\\' : '/'
  return path.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`)
}

/**
 * The real form of the absolute `path`, which may not exist yet: the nearest existing entry above it
 * resolved by the system (links and junctions followed, `..` taken as the system takes it), plus the
 * missing names. null when it cannot be told: an entry that cannot be read, a link that leads nowhere
 * (a write would follow it), a `..` after a missing folder.
 */
function realForm(path: string, win: boolean, fsys: FileSystem): string | null {
  const sep = win ? '\\' : '/'
  const missing: string[] = []
  let head = topOf(path, win)
  for (;;) {
    const kind = fsys.lstat(head)
    if (kind === 'error') return null
    if (kind !== null) {
      const real = fsys.realpath(head)
      if (real === null) return null
      return normalizePath([real.replace(/[\\/]+$/, ''), ...missing].join(sep), win)
    }
    const at = head.lastIndexOf(sep)
    if (at < 0) return null
    const name = head.slice(at + 1)
    if (name === '..') return null
    if (name !== '.' && name !== '') missing.unshift(name)
    const parent = topOf(head.slice(0, at), win)
    if (parent === head) return null
    head = parent
  }
}

/** `path` without trailing separators, but a root stays one: `/`, `C:\\` (`C:` alone is the drive's current folder). */
function topOf(path: string, win: boolean): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  if (trimmed === '') return '/'
  return win && /^[A-Za-z]:$/.test(trimmed) ? `${trimmed}\\` : trimmed
}

// --- Shell commands -------------------------------------------------------------------------

function shellDecision(command: unknown, shell: Shell): ProductToolDecision {
  if (typeof command !== 'string') return refuse(`${SHELL_REASON} (This call names no command.)`)
  const refused = refusedCommand(command, shell)
  return refused === null ? ALLOW : refuse(`\`${refused}\`: ${SHELL_REASON}`)
}

/** The program a word names: its last path component, in lower case, without a Windows or script extension. */
function programOf(word: string): string {
  const name = word.split(/[\\/]/).at(-1) ?? word
  return name.toLowerCase().replace(/\.(exe|cmd|bat|ps1|mjs|cjs|js|sh)$/, '')
}

/** Whether a word is the Ticket CLI of the Harness, in any form (`…/bin/ticket`, `bin\ticket.mjs`). */
const isTicketCli = (word: string): boolean => /(^|[\\/])bin[\\/]ticket(\.(mjs|cjs|js|cmd|ps1|sh))?$/i.test(word)

/** Thrown past MAX_NESTING, and past Walk.left: the command is refused. */
class TooDeep extends Error {}

/**
 * Stands in a word where the shell puts in text the guard does not know: right after the `$` of a variable, and in
 * place of a substitution. No word of a command holds the character itself.
 */
const UNKNOWN = '\0'
/** A word without its unknown text. */
const knownText = (word: string): string => word.replaceAll(UNKNOWN, '')
/** What follows the `$` of a variable (`$name`, `${name}`, `$1`, `$@`). */
const VARIABLE = /[A-Za-z0-9_{@*#?!$-]/

/** How a guard names a program with its arguments: the short name of what it refuses or asks about, null for anything else. */
type Naming = (program: string, args: readonly string[], shell: Shell) => string | null

/** One reading of a command, down through the shells and substitutions in it. */
interface Walk {
  nameOf: Naming
  /**
   * The characters it may still read. A text is read again at each level, so a command needs no more than its length
   * for each of the levels; one that does (a here-document piped through a thousand shells) is refused, not read on.
   */
  left: number
}

/** The first known write command in `command`, as a short name; null when there is none. */
export function refusedCommand(command: string, shell: Shell = 'bash'): string | null {
  return firstNamed(command, shell, productWrite)
}

/**
 * The first command anywhere in `command` that a scheduled run may not run without the owner (worfy-schedules ticket 06,
 * worfy-polish ticket 369; ADR-0118, how Q1 of the spec holds), read as refusedCommand reads it (`git commit && git push`
 * names the push); null when there is none. A command the guard cannot read counts as one. Never throws. Lexical: a script
 * that runs git or gh itself goes through.
 *
 * The guard hook of the Harness judges a run on Codex by the same function: harness/lib/scheduled-run-command.mjs is
 * built from this file by scripts/build-scheduled-rule.mjs, and test/unit/scheduled-rule-build.test.ts is red until it
 * is built again.
 */
export function scheduledRunCommand(command: string, shell: Shell = 'bash'): string | null {
  try {
    return firstNamed(command, shell, githubWrite)
  } catch {
    return 'a command that could not be read'
  }
}

/**
 * scheduledRunCommand for a shell command of Codex, whose hook does not say which shell runs it: on Windows that is
 * PowerShell unless the agent asked for another, so there the command is read both ways.
 */
export function scheduledCodexCommand(command: string, platform: string): string | null {
  return (platform === 'win32' ? scheduledRunCommand(command, 'powershell') : null) ?? scheduledRunCommand(command)
}

/** The commands of gh beside GH_READ_GROUPS and GH_READ_VERBS that read, or act on this machine alone. */
const GH_READS: ReadonlySet<string> = new Set([
  'alias ls', 'attestation verify', 'auth token', 'cache ls', 'config get', 'extension search', 'issue ls', 'label ls', 'pr co', 'pr ls', 'project field-list', 'project item-list', 'release ls',
  'repo clone', 'repo ls', 'repo set-default', 'ruleset check', 'run ls', 'variable get', 'workflow ls',
])

/**
 * What writes to GitHub, by its short name: a push of git; a command of gh that is not known to read, one this list does
 * not name too; an HTTP client that writes to github.com, or whose options cannot be read.
 */
function githubWrite(program: string, args: readonly string[], shell: Shell): string | null {
  if (program === 'git') {
    const [sub] = subcommands(args, GIT_VALUE_OPTIONS, 1)
    if (sub?.name === 'push' || sub?.name === 'send-pack') return `git ${sub.name}`
    // `git subtree push`, `git lfs push`.
    return (sub?.name === 'subtree' || sub?.name === 'lfs') && args.slice(sub.at + 1).includes('push') ? `git ${sub.name} push` : null
  }
  if (program === 'gh') {
    const [group, sub] = subcommands(args, GH_VALUE_OPTIONS, 2)
    // `gh`, `gh --version`.
    if (group === undefined || GH_READ_GROUPS.has(group.name)) return null
    if (group.name === 'api') return ghApiWrites(args.slice(group.at + 1)) ? 'gh api' : null
    const known = sub !== undefined && (GH_READ_VERBS.has(sub.name) || GH_READS.has(`${group.name} ${sub.name}`))
    // `gh pr --help` and `gh pr comment --help` print help. After an option, `--help` may be the option's value.
    if (known || /^(-h|--help)$/.test(args[(sub ?? group).at + 1] ?? '')) return null
    return sub === undefined ? `gh ${group.name}` : `gh ${group.name} ${sub.name}`
  }
  if (!args.some((arg) => /\bgithub\.com\b/i.test(arg))) return null
  const http = httpVerdict(program, args, shell === 'powershell')
  return http === null || http.kind === 'local' ? null : `${program} to github.com`
}

function firstNamed(command: string, shell: Shell, nameOf: Naming): string | null {
  try {
    const refused = refusedIn(command, shell, 0, { nameOf, left: (MAX_NESTING + 2) * command.length })
    return refused === null ? null : knownText(refused)
  } catch (error) {
    if (error instanceof TooDeep) return 'a command nested too deep to read'
    throw error
  }
}

function refusedIn(command: string, shell: Shell, depth: number, walk: Walk): string | null {
  walk.left -= command.length
  if (depth > MAX_NESTING || walk.left < 0) throw new TooDeep()
  const nested: string[] = []
  for (const simple of readCommands(command, 0, shell, nested).commands) {
    // `git push$(true)` pushes: the words are read without the unknown text too, and what either reading finds counts.
    const refused = refusedSimple(simple.words, shell, depth, walk, simple.input) ?? (simple.words.some((word) => word.includes(UNKNOWN)) ? refusedSimple(simple.words.map(knownText), shell, depth, walk, simple.input) : null)
    if (refused !== null) return refused
  }
  for (const inner of nested) {
    const refused = refusedIn(inner, shell, depth + 1, walk)
    if (refused !== null) return refused
  }
  return null
}

/** The refusal of one simple command (its words, quotes removed, and the texts given on its input) that `walk` names, or null. */
function refusedSimple(words: readonly string[], shell: Shell, depth: number, walk: Walk, input: readonly string[] = []): string | null {
  if (depth > MAX_NESTING) throw new TooDeep()
  let at = 0
  /** The last leading word passed: the options that come next are its own. */
  let leading = ''
  for (; at < words.length; at++) {
    const word = words[at] ?? ''
    if (leading === 'env') {
      // `env -S "git push"`: the value is the command itself, which env splits into words.
      const split = /^(?:-[0iv]*S|--split-string=?)(.*)$/s.exec(word)
      if (split !== null) return refusedIn([split[1] ?? '', ...words.slice(at + 1)].join(' '), shell, depth + 1, walk)
    }
    if (LEADING_VALUE_OPTIONS[leading]?.test(word) === true) at++
    // `function name {`, `function name()`, `coproc NAME {`: the word is the name.
    else if (leading === 'function' || (leading === 'coproc' && words[at + 1] === '{')) leading = ''
    else if (LEADING_WORDS.has(programOf(word))) leading = programOf(word)
    // env takes any name before the `=` (`env A-B=x git push`), a shell does not.
    else if (!(leading === 'env' ? /^[^-=][^=]*=/ : /^[A-Za-z_][A-Za-z0-9_]*=/).test(word) && !word.startsWith('-') && !/^\d+(\.\d+)?[smhd]?$/.test(word)) break
  }
  if (at >= words.length) return null
  const program = programOf(words[at] ?? '')
  const args = words.slice(at + 1)
  const name = walk.nameOf(program, args, shell)
  if (name !== null) return name
  if (program === 'eval' || program === 'invoke-expression' || program === 'iex') return refusedIn(args.join(' '), shell, depth + 1, walk)
  if (program === 'find' || program === 'gfind') {
    // `find . -exec gh pr comment {} \\;`: the words after the option are a command, up to a `;`, a `{} +` or the end.
    for (let i = 0; i < args.length; i++) {
      if (!/^-(exec|ok)(dir)?$/.test(args[i] ?? '')) continue
      const start = i + 1
      while (i + 1 < args.length && args[i + 1] !== ';' && !(args[i] === '{}' && args[i + 1] === '+')) i++
      const refused = refusedSimple(args.slice(start, i + 1), shell, depth + 1, walk)
      if (refused !== null) return refused
    }
  }
  if (SHELLS.has(program)) {
    const { scripts, language } = scriptsOf(program, args, input)
    for (const script of scripts) {
      const refused = refusedIn(script, language, depth + 1, walk)
      if (refused !== null) return refused
    }
  }
  return null
}

/** The scripts a shell `program` runs with `args` and the texts of its `input`, and how they are read; a script file is not read. */
function scriptsOf(program: string, args: readonly string[], input: readonly string[]): { scripts: readonly string[]; language: Shell } {
  if (program === 'cmd') {
    const flag = args.findIndex((arg) => /^\/(?:\/|[a-z]\/)*[ck]$/i.test(arg))
    // cmd quotes with `"` alone, escapes with `^`, knows no `$`, and its `\` parts a path, as in PowerShell.
    const plain = (text: string): string => text.replace(/['`^]/g, '').replace(/\$/g, '`$')
    if (flag < 0) return { scripts: input.map(plain), language: 'powershell' }
    // A word with a space or an operator in it stood in quotes: `cmd /c git commit -m "a & b"`.
    const [first = '', ...rest] = args.slice(flag + 1)
    const quoted = (word: string): string => (/[\s&|<>()]/.test(word) ? `"${plain(word).replace(/"/g, '`"')}"` : plain(word))
    const after = rest.map((word) => ` ${/^(&&?|\|\|?)$/.test(word) ? word : quoted(word)}`).join('')
    // cmd drops the quotes of the first word (`cmd /c "a & b"`) unless it names a program with a space in its path.
    const scripts = [plain(first) + after]
    if (rest.length > 0 && quoted(first) !== plain(first)) scripts.push(quoted(first) + after)
    return { scripts, language: 'powershell' }
  }
  if (program === 'pwsh' || program === 'powershell') {
    const encoded = args.findIndex((arg) => /^-(ec|e|en[a-z]*)$/i.test(arg) && '-encodedcommand'.startsWith(arg.toLowerCase().replace(/^-ec$/, '-e')))
    // Read next to the rest: an `-e` after the command is an option of that command.
    const decoded = encoded < 0 ? [] : [Buffer.from(args[encoded + 1] ?? '', 'base64').toString('utf16le')]
    // `-Command` or a beginning of it takes all the words after it.
    const flag = args.findIndex((arg) => arg.length > 1 && '-command'.startsWith(arg.toLowerCase()))
    const script = flag < 0 ? wordsWithoutFlag(args) : args.slice(flag + 1).join(' ')
    return { scripts: [...decoded, ...(script === '' || script === '-' ? input : [script])], language: 'powershell' }
  }
  let command = false
  let stdin = false
  let i = 0
  for (; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (!/^[-+]./.test(arg)) break
    if (arg.startsWith('--')) {
      if (/^--(rcfile|init-file)$/.test(arg)) i++
      continue
    }
    if (/^-.*c/.test(arg)) command = true
    if (/^-.*s/.test(arg)) stdin = true
    // `-o pipefail`, `-euo pipefail`, `-O extglob`: the next word is the value.
    if (/[oO]$/.test(arg)) i++
  }
  const operand = args[i]
  if (command) return { scripts: operand === undefined ? [] : [operand], language: 'bash' }
  // A `-c` after the first word is the script's own option; it was read as one of the shell all along.
  const late = args.indexOf('-c')
  if (late >= 0) return { scripts: args.slice(late + 1, late + 2), language: 'bash' }
  return { scripts: stdin || operand === undefined || operand === '-' || operand === '/dev/stdin' ? input : [], language: 'bash' }
}

/** `powershell gh pr comment 5`: the words after the options are the command; '' when there are none, or a file is named. */
function wordsWithoutFlag(args: readonly string[]): string {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (/^-f(i|il|ile)?$/i.test(arg)) return ''
    // `-ExecutionPolicy Bypass` and the like: the next word is the value.
    if (/^-(ex|ep|e$|en|ec|wi|wo|w$|v|o|inp|if$|se|cu|conf)/i.test(arg)) i++
    else if (!arg.startsWith('-') || arg === '-') return args.slice(i).join(' ')
  }
  return ''
}

/** What a Product Session is refused (see above), by its short name. */
function productWrite(program: string, args: readonly string[]): string | null {
  // `…/bin/ticket`, `bin\\ticket.mjs` and the bare name on PATH all name the program `ticket`.
  if (program === 'ticket') return 'bin/ticket'
  if (program === 'pnpm' || program === 'npm') return program
  if (program === 'git') {
    const [sub] = subcommands(args, GIT_VALUE_OPTIONS, 1)
    if (sub !== undefined && GIT_WRITES.has(sub.name) && GIT_READS[sub.name]?.(args.slice(sub.at + 1)) !== true) return `git ${sub.name}`
  }
  if (program === 'gh') {
    const [group, sub] = subcommands(args, GH_VALUE_OPTIONS, 2)
    const pr = group?.name === 'pr' && sub !== undefined ? (GH_PR_ALIASES[sub.name] ?? sub.name) : ''
    if (GH_PR_WRITES.has(pr)) return `gh pr ${pr}`
    if (group?.name === 'api' && ghApiWrites(args.slice(group.at + 1))) return 'gh api'
  }
  return INTERPRETERS.has(program) && isTicketCli(args.find((arg) => !arg.startsWith('-')) ?? '') ? 'bin/ticket' : null
}

/** One simple command: its words, the quotes removed, and the texts on its input (here-documents, here-strings), those of the pipe it reads too. */
interface SimpleCommand {
  words: readonly string[]
  input: readonly string[]
}

/**
 * The simple commands of `text` from `from` on, as the shell splits them, each the list of its words with the quotes
 * removed: `;`, `&`, `|`, `(`, `)` and line ends outside quotes end a command; quotes and escapes join a
 * word (Bash: `\` escapes the next character and a backslash-newline is no break; PowerShell: the
 * backtick does, and `\` is a path separator). A `$(…)` (balanced) or backtick substitution is part of
 * the word it stands in, and its text goes into `nested`, to be read as commands of its own; the text of a
 * `$(cat <<'EOF' …)` is in the word too, and UNKNOWN stands for any other. Bash's `$'…'` is read with its escapes. The body of a here-document is no
 * command: it is skipped up to its terminator line (only the substitutions of a body with an unquoted delimiter are
 * read, as Bash runs them) and kept as the input of its command. The file of a redirection (`2>/dev/null`, `< list`)
 * and the word of a here-string are left out. A quote left open runs to the end of the text.
 *
 * In PowerShell a block's `{` and `}` end a command too, the target of an assignment (`$r = gh …`, the key of a hash
 * table) is dropped, and a here-string (`@'…'@`) and a comment (`<# … #>`) are read whole.
 *
 * With `inside` — how deep the substitution is that starts at `from` — it reads to the `)` that closes it, which is
 * `end`; the end of the text when there is none. So quotes, comments and here-documents in it hide no `)`.
 */
function readCommands(text: string, from: number, shell: Shell, nested: string[], inside = 0, closes: Closes = new Map()): { commands: SimpleCommand[]; end: number } {
  if (inside > MAX_NESTING) throw new TooDeep()
  const escape = shell === 'bash' ? '\\' : '`'
  const commands: SimpleCommand[] = []
  let words: string[] = []
  /** Whether every word of `words` is a leading word, and whether every one is a TARGET. */
  let leading = true
  let target = true
  let input: string[] = []
  let word = ''
  let inWord = false
  /** The next word belongs to a redirection: the file of a `>` or `<`, the word of a `<<<`. */
  let redirected: 'file' | 'input' | null = null
  /** Open `(`, and open `case … in`, whose patterns end with a `)` of their own. */
  let parens = 0
  let cases = 0
  /** Open `{` of PowerShell. */
  let braces = 0
  const addWord = (each: string): void => {
    leading &&= LEADING_WORDS.has(each)
    target &&= TARGET.test(each)
    words.push(each)
  }
  const startWords = (): void => {
    words = []
    leading = true
    target = true
  }
  const endWord = (): void => {
    if (!inWord) return
    if (redirected === null) {
      if (shell === 'bash' && leading && /^(case|esac)$/.test(word)) cases = Math.max(0, cases + (word === 'case' ? 1 : -1))
      addWord(word)
    } else if (redirected === 'input') input.push(word)
    redirected = null
    word = ''
    inWord = false
  }
  /** `piped`: the next command reads what this one gives, a here-document it only passes on too (`cat <<EOF | bash`). */
  const endCommand = (piped = false): void => {
    endWord()
    redirected = null
    if (words.length > 0) commands.push({ words, input })
    startWords()
    if (!piped) input = []
  }
  /** The here-documents of the current line, whose bodies start after its line end. */
  const heredocs: HereDocument[] = []
  /** Reads `$(…)` whose `$` is at `i`; returns the index of its `)`. */
  const substitution = (i: number): number => {
    inWord = true
    const sum = shell === 'bash' && text[i + 2] === '(' ? arithmeticEnd(text, i + 3, inside, closes) : null
    if (sum !== null) {
      nested.push(arithmeticText(text.slice(i + 3, sum - 1)))
      word += UNKNOWN
      return sum
    }
    const { end } = readCommands(text, i + 2, shell, [], inside + 1, closes)
    const inner = text.slice(i + 2, end)
    nested.push(inner)
    word += (inside === 0 && shell === 'bash' ? catText(inner) : null) ?? UNKNOWN
    return end
  }
  /** Reads a backtick substitution (Bash) whose first backtick is at `i`; returns the index of the second. */
  const backtick = (i: number): number => {
    const { inner, end } = backticked(text, i)
    nested.push(inner)
    word += UNKNOWN
    inWord = true
    return end
  }
  for (let i = from; i < text.length; i++) {
    const c = text[i] ?? ''
    let sum: number | null
    if (c === escape) {
      // An escaped line end joins the lines; any other character is taken as it is.
      const next = text[i + 1]
      i++
      if (next === '\r' && text[i + 1] === '\n') i++
      else if (next !== undefined && next !== '\n') {
        word += next
        inWord = true
      }
    } else if (c === '@' && !inWord && shell === 'powershell' && /^['"][ \t]*\r?\n/.test(text.slice(i + 1, i + 80))) {
      const quote = text[i + 1] ?? ''
      const body = text.indexOf('\n', i) + 1
      const found = text.indexOf(`\n${quote}@`, body - 1)
      const end = found < 0 ? text.length : found
      const value = text.slice(body, end)
      if (quote === '"') substitutionsIn(value, nested, shell, inside)
      word += value
      inWord = true
      i = end + 2
    } else if (c === '<' && text[i + 1] === '#' && shell === 'powershell') {
      const found = text.indexOf('#>', i + 2)
      i = found < 0 ? text.length : found + 1
    } else if (c === "'") {
      const found = text.indexOf("'", i + 1)
      const end = found < 0 ? text.length : found
      word += text.slice(i + 1, end)
      inWord = true
      i = end
    } else if (c === '"') {
      inWord = true
      for (i++; i < text.length && text[i] !== '"'; i++) {
        const d = text[i] ?? ''
        if (d === escape && i + 1 < text.length) {
          const next = text[++i] ?? ''
          // Bash keeps the backslash in double quotes before anything but $ ` " \ and a line end.
          if (shell === 'bash' && !'$`"\\\n'.includes(next)) word += d
          if (next !== '\n') word += next
        } else if (d === '$' && text[i + 1] === '(') i = substitution(i)
        else if (d === '`' && shell === 'bash') i = backtick(i)
        else word += d === '$' && VARIABLE.test(text[i + 1] ?? '') ? d + UNKNOWN : d
      }
    } else if (c === '$' && text[i + 1] === '(') {
      // Part of the current word (`git -C $(…) commit`), read as commands of its own.
      i = substitution(i)
    } else if (c === '$' && text[i + 1] === "'" && shell === 'bash') {
      const quoted = ansiCQuoted(text, i + 2)
      word += quoted.value
      inWord = true
      i = quoted.end
    } else if (c === '`' && shell === 'bash') {
      i = backtick(i)
    } else if (c === '#' && !inWord) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++
    } else if (c === '<' && text[i + 1] === '<' && text[i + 2] === '<') {
      // A here-string (`<<< word`), not a here-document: its word is the input.
      endWord()
      redirected = 'input'
      i += 2
    } else if (c === '<' && text[i + 1] === '<' && shell === 'bash') {
      endWord()
      const here = hereDocument(text, i + 2, input)
      heredocs.push(here.doc)
      i = here.end
    } else if (c === '\n' && heredocs.length > 0) {
      endCommand()
      i = skipBodies(text, i + 1, heredocs.splice(0), nested, inside) - 1
    } else if (c === '(' && text[i + 1] === '(' && !inWord && shell === 'bash' && (sum = arithmeticEnd(text, i + 2, inside, closes)) !== null) {
      endCommand()
      nested.push(arithmeticText(text.slice(i + 2, sum - 1)))
      i = sum
    } else if (c === ')' && inside > 0 && parens === 0 && cases === 0) {
      endCommand()
      return { commands, end: i }
    } else if (c === '|') {
      endCommand(text[i + 1] !== '|' && text[i - 1] !== '|')
    } else if (';&()\n\r'.includes(c)) {
      if (c === '(') parens++
      else if (c === ')') parens = Math.max(0, parens - 1)
      endCommand()
    } else if (shell === 'powershell' && c === '{' && text[i - 1] === '$') {
      // `${name}`: a variable, no block.
      const found = text.indexOf('}', i)
      const end = found < 0 ? text.length : found
      word += text.slice(i, end + 1)
      i = end
    } else if (shell === 'powershell' && (c === '{' || c === '}')) {
      braces = Math.max(0, braces + (c === '{' ? 1 : -1))
      endCommand()
    } else if (shell === 'powershell' && c === '=' && isTarget(words.length, target, inWord ? word : null, braces > 0)) {
      // A string or a variable after it is a value, not the name of a program: `$cli = "$bin/ticket"`.
      startWords()
      if (/^\s*(["'@]|\$[^(])/.test(text.slice(i + 1, i + 40))) addWord('=')
      word = ''
      inWord = false
    } else if (c === '>' || c === '<') {
      // Neither the descriptor of a redirection (`2>`, `0<`) nor its file is a word of the command.
      if (/^\d+$/.test(word)) {
        word = ''
        inWord = false
      }
      endWord()
      redirected = 'file'
      // `2>&1`: the descriptor it goes to, no end of the command.
      if (text[i + 1] === '&') i++
    } else if (' \t'.includes(c)) {
      endWord()
    } else {
      word += c === '$' && VARIABLE.test(text[i + 1] ?? '') ? c + UNKNOWN : c
      inWord = true
    }
  }
  endCommand()
  return { commands, end: text.length }
}

/** A word of the target of a PowerShell assignment: `$r`, `[string]`, the `,` of `$a, $b`, the `+` of `+=`. */
const TARGET = /^([$[,]|[-+*/%=]$|\?\?$)/

/** Whether the `count` words before a `=` of PowerShell, each a TARGET (`all`), and the `word` it touches are the target of an assignment, or, `inBraces`, the key of a hash table. */
function isTarget(count: number, all: boolean, word: string | null, inBraces: boolean): boolean {
  const total = count + (word === null ? 0 : 1)
  return (inBraces && total <= 1) || (total > 0 && all && (word === null || TARGET.test(word)))
}

/** The `(` of one text that closeParens has passed, each by its index with the index of its `)`; null for one that nothing closes. */
type Closes = Map<number, number | null>

/**
 * The index of the last `)` of a Bash arithmetic `((…))` whose text starts at `from`; null when it is none (`$((ls); ls)`).
 * Its `<<` is a shift, no here-document. What is found is kept in `closes`, so a text full of `((` that stay open is
 * read here once, not once for each of them.
 */
function arithmeticEnd(text: string, from: number, inside: number, closes: Closes): number | null {
  if (!closes.has(from - 1)) closeParens(text, from - 1, inside, closes)
  const close = closes.get(from - 1) ?? null
  return close !== null && text[close + 1] === ')' ? close + 1 : null
}

/** Notes in `closes` where the `(` at `start` closes, and each `(` inside it. */
function closeParens(text: string, start: number, inside: number, closes: Closes): void {
  const open = [start]
  closes.set(start, null)
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (c === "'" || c === '"') {
      const end = text.indexOf(c, i + 1)
      if (end < 0) return
      i = end
    } else if (c === '$' && text[i + 1] === '(') i = arithmeticOrCommandEnd(text, i, inside, closes)
    else if (c === '(') {
      // Read before and never closed: neither is what is open here.
      if (closes.get(i) === null) return
      open.push(i)
      closes.set(i, null)
    } else if (c === ')') {
      closes.set(open.pop() ?? start, i)
      if (open.length === 0) return
    }
  }
}

/** The index of the `)` that closes the `$(` at `i` inside an arithmetic. */
function arithmeticOrCommandEnd(text: string, i: number, inside: number, closes: Closes): number {
  if (inside >= MAX_NESTING) throw new TooDeep()
  const sum = text[i + 2] === '(' ? arithmeticEnd(text, i + 3, inside + 1, closes) : null
  return sum ?? readCommands(text, i + 2, 'bash', [], inside + 1, closes).end
}

/** The text of an arithmetic to be read for its substitutions: a shift in it starts no here-document. */
const arithmeticText = (text: string): string => text.replaceAll('<<', ' ')

/** What `$(cat <<'EOF' … EOF)` gives, when `inner` is that and nothing in the body runs; else null. */
function catText(inner: string): string | null {
  if (!/^\s*cat\s*<</.test(inner)) return null
  const nested: string[] = []
  const { commands } = readCommands(inner, 0, 'bash', nested)
  const [only] = commands
  const body = commands.length === 1 && only?.words.length === 1 && only.input.length === 1 && nested.length === 0 ? only.input[0] : undefined
  return body?.trimEnd() ?? null
}

/** The text of the backtick substitution whose first backtick is at `i`, its escapes undone, and the index of the second. */
function backticked(text: string, i: number): { inner: string; end: number } {
  let end = i + 1
  while (end < text.length && text[end] !== '`') end += text[end] === '\\' ? 2 : 1
  return { inner: text.slice(i + 1, end).replace(/\\([`\\$])/g, '$1'), end }
}

/** A here-document of Bash (`<<WORD`, `<<-WORD`, `<<'WORD'`, `<<"WORD"`). */
interface HereDocument {
  delimiter: string
  /** `<<-`: leading tabs of the body's lines, the terminator's too, are dropped. */
  tabs: boolean
  /** A quoted delimiter: the body is taken as it is; else `$(…)` and backticks in it run. */
  quoted: boolean
  /** The input of its command, which its body goes into, with UNKNOWN at the variables Bash puts in. */
  input: string[]
}

/** Reads the delimiter of a here-document of a command with `input`, whose `<<` ends just before `from`; `end` is its last character. */
function hereDocument(text: string, from: number, input: string[]): { doc: HereDocument; end: number } {
  let i = from
  const tabs = text[i] === '-'
  if (tabs) i++
  while (text[i] === ' ' || text[i] === '\t') i++
  let delimiter = ''
  let quoted = false
  for (; i < text.length && !' \t\n\r;&|()<>'.includes(text[i] ?? ''); i++) {
    const c = text[i] ?? ''
    if (c === "'" || c === '"') {
      const found = text.indexOf(c, i + 1)
      const end = found < 0 ? text.length : found
      delimiter += text.slice(i + 1, end)
      quoted = true
      i = end
    } else if (c === '\\') {
      delimiter += text[++i] ?? ''
      quoted = true
    } else delimiter += c
  }
  return { doc: { delimiter, tabs, quoted, input }, end: i - 1 }
}

/**
 * Skips the bodies of `docs`, one after another, from `from` (the start of the line after their
 * command); returns the index of the line end after the last terminator, or the text's end. Inside a
 * substitution its `)` may follow the terminator (`EOF)`), as Bash takes it: then that index. A body
 * goes into the input of its command, and the text of each `$(…)` and backtick substitution of a body
 * with an unquoted delimiter into `nested`: Bash runs those.
 */
function skipBodies(text: string, from: number, docs: readonly HereDocument[], nested: string[], inside: number): number {
  let at = from
  for (const doc of docs) {
    const start = at
    for (;;) {
      const found = text.indexOf('\n', at)
      const lineEnd = found < 0 ? text.length : found
      const line = text.slice(at, lineEnd).replace(/\r$/, '')
      const tabs = doc.tabs ? (/^\t*/.exec(line)?.[0].length ?? 0) : 0
      const rest = line.startsWith(doc.delimiter, tabs) ? line.slice(tabs + doc.delimiter.length) : null
      const closed = inside > 0 && rest !== null && /^[ \t]*\)/.test(rest)
      if (at >= text.length || rest === '' || closed) {
        const body = text.slice(start, at)
        if (!doc.quoted) substitutionsIn(body, nested, 'bash', inside)
        doc.input.push(doc.quoted ? body : body.replace(/\\[^]|\$(?=[A-Za-z0-9_{])/g, (each) => (each === '$' ? each + UNKNOWN : each)))
        if (at >= text.length) return text.length
        if (closed) return text.indexOf(')', at + tabs + doc.delimiter.length)
        at = lineEnd + 1
        break
      }
      at = lineEnd + 1
    }
  }
  return Math.min(at - 1, text.length)
}

/** Puts the text of each `$(…)` and (Bash) backtick substitution of `text` into `nested`. */
function substitutionsIn(text: string, nested: string[], shell: Shell, inside: number): void {
  const closes: Closes = new Map()
  for (let i = 0; i < text.length; i++) {
    if (text[i] === (shell === 'bash' ? '\\' : '`')) i++
    else if (text[i] === '$' && text[i + 1] === '(') {
      const { end } = readCommands(text, i + 2, shell, [], inside + 1, closes)
      nested.push(text.slice(i + 2, end))
      i = end
    } else if (text[i] === '`') {
      const { inner, end } = backticked(text, i)
      nested.push(inner)
      i = end
    }
  }
}

/** The one-letter escapes of Bash's `$'…'`. */
const ANSI_C: Readonly<Record<string, string>> = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' }

/** Reads Bash's `$'…'` whose text starts at `from`: its value, the escapes decoded (one it does not know stays as written), and the index of its closing quote. */
function ansiCQuoted(text: string, from: number): { value: string; end: number } {
  let value = ''
  let i = from
  for (; i < text.length && text[i] !== "'"; i++) {
    const c = text[i] ?? ''
    if (c !== '\\' || i + 1 >= text.length) {
      value += c
      continue
    }
    const next = text[++i] ?? ''
    // \xHH, \uHHHH, \UHHHHHHHH and octal \NNN name a character by its code.
    const code = /^(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|[0-7]{1,3})/.exec(text.slice(i, i + 9))?.[0]
    if (code !== undefined) {
      const point = /^[0-7]/.test(code) ? parseInt(code, 8) : parseInt(code.slice(1), 16)
      value += point <= 0x10ffff ? String.fromCodePoint(point) : ''
      i += code.length - 1
    } else value += ANSI_C[next] ?? `\\${next}`
  }
  return { value, end: i }
}

/**
 * Whether `args` of `git branch` or `git tag` only list: every option is one that lists or shows, and a name stands
 * only next to one that lists (`git branch --list x`), where it is a pattern; `git branch -v x` creates x. `lists` and
 * `shows` are the short options of the command.
 */
function listsRefs(args: readonly string[], lists: RegExp, shows: RegExp): boolean {
  let listing = false
  let named = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--sort' || arg === '--format') i++
    else if (!arg.startsWith('-')) named = true
    else if (lists.test(arg) || /^--(list|contains|no-contains|merged|no-merged|points-at|show-current|verify)(=|$)/.test(arg)) listing = true
    else if (!shows.test(arg) && !/^--(sort|format|all|remotes|verbose|quiet|column|no-column|color|no-color|abbrev|no-abbrev|ignore-case|omit-empty)(=|$)/.test(arg)) return false
  }
  return listing || !named
}

/**
 * Whether `gh api` with `args` writes: a method other than GET and HEAD, or none with a field or a body, which gh sends as
 * POST; options it cannot read count as a write. A GraphQL call is always a POST: it only reads when each query of it
 * stands in the command and holds no mutation.
 */
function ghApiWrites(args: readonly string[]): boolean {
  const call = ghApiCall(args)
  if (call === null) return true
  const { method, endpoint, fields, input } = call
  if (endpoint === 'graphql' && !input && (method === null || method.toUpperCase() === 'POST')) {
    const queries = fields.filter((field) => field.startsWith('query='))
    return queries.length === 0 || !queries.every((query) => queryReads(query.slice('query='.length)))
  }
  return method === null ? input || fields.length > 0 : !READ_METHODS.has(method.toUpperCase())
}

/**
 * Whether the GraphQL document `text` only reads: it starts with a query and nowhere says `mutation`; or each of its
 * definitions, its comments and strings left out, is a query or a fragment, one of them a query. Text of the shell the
 * guard does not know (UNKNOWN) may be a value inside the brackets of a definition (`number: $PR`) or in a string;
 * anywhere else it may be a mutation, and then the document does not only read. Nor does one with a string left open.
 */
function queryReads(text: string): boolean {
  if (/^\s*(query\b|\{)/.test(text) && !/\bmutation\b/.test(text) && !text.includes(UNKNOWN)) return true
  let depth = 0
  let head = ''
  let queries = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? ''
    if (c === '"') {
      const end = graphqlStringEnd(text, i)
      if (end === null) return false
      i = end
    } else if (c === '#') {
      for (; i + 1 < text.length && !'\n\r'.includes(text[i + 1] ?? ''); i++) if (text[i + 1] === UNKNOWN) return false
    } else {
      if (depth === 0 && c !== '}') head += c
      if ('{(['.includes(c)) depth++
      else if ('})]'.includes(c) && --depth < 0) return false
      if (c !== '}' || depth > 0) continue
      const [kind] = /^(query\b|fragment\b|\{)/.exec(head.replace(/^[\s,\uFEFF]+/, '')) ?? []
      if (kind === undefined || head.includes(UNKNOWN)) return false
      if (kind !== 'fragment') queries++
      head = ''
    }
  }
  return depth === 0 && head.trim() === '' && queries > 0
}

/** The index of the last `"` of the GraphQL string that starts at `from`; null when it stays open. A block string (`"""…"""`) has one escape, `\"""`. */
function graphqlStringEnd(text: string, from: number): number | null {
  if (text.startsWith('"""', from)) {
    let end = text.indexOf('"""', from + 3)
    while (end >= 0 && text[end - 1] === '\\') end = text.indexOf('"""', end + 3)
    return end < 0 ? null : end + 2
  }
  for (let i = from + 1; i < text.length && !'\n\r'.includes(text[i] ?? ''); i++) {
    if (text[i] === '"') return i
    if (text[i] === '\\') i++
  }
  return null
}

/** The first `count` words of `args` that are not options, in lower case, each with its index; the value of an option in `valued` is skipped. */
function subcommands(args: readonly string[], valued: ReadonlySet<string>, count: number): { name: string; at: number }[] {
  const out: { name: string; at: number }[] = []
  for (let i = 0; i < args.length && out.length < count; i++) {
    const word = args[i] ?? ''
    if (valued.has(word)) i++
    else if (!word.startsWith('-')) out.push({ name: word.toLowerCase(), at: i })
  }
  return out
}
