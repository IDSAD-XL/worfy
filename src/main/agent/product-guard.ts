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
//   question to the person at the Session (src/main/vendors/claude/options.ts, productGuard). Never asked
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
 * one is there to ask; `cancelled` — the turn was interrupted or the Session closed first.
 */
export type ProductWriteAnswer = 'once' | 'always' | 'deny' | 'unattended' | 'cancelled'

/** The question about one write outside the Product Session folder. */
export interface ProductWriteQuestion {
  toolName: string
  toolUseId: string | null
  input: unknown
  target: ProductWriteTarget
  /** «Always allow in <folder>» is offered: the Session is in a Project, whose settings keep the list. */
  alwaysOffered: boolean
  signal: AbortSignal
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
  'sudo', 'env', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'timeout', 'xargs', 'npx', 'corepack',
  'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}',
])
/** The options of LEADING_WORDS that take the next word as their value, short ones also at the end of a cluster (`xargs -0I {}`). */
const LEADING_VALUE_OPTIONS: Readonly<Record<string, RegExp>> = {
  env: /^(-[0iv]*[uCP]|--unset|--chdir)$/,
  exec: /^-[cl]*a$/,
  time: /^(-[ahlpv]*[of]|--output|--format)$/,
  nice: /^(-n|--adjustment)$/,
  timeout: /^(-[fpv]*[ks]|--kill-after|--signal)$/,
  xargs: /^(-[0oprtx]*[IJLnPsdEaRS]|--(max-args|max-procs|max-chars|delimiter|arg-file))$/,
  npx: /^(-y?p|--package)$/,
}
/** Shells whose `-c` (PowerShell: `-Command`, cmd: `/c`) runs the next word as a command. */
const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell', 'cmd'])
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
  return { allow: false, reason: `${outside}.`, ask: { path: real, folder: parentOf(real, win) } }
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

/** Thrown past MAX_NESTING: the command is refused. */
class TooDeep extends Error {}

/** How a guard names a program with its arguments: the short name of what it refuses or asks about, null for anything else. */
type Naming = (program: string, args: readonly string[], shell: Shell) => string | null

/** The first known write command in `command`, as a short name; null when there is none. */
export function refusedCommand(command: string, shell: Shell = 'bash'): string | null {
  return firstNamed(command, shell, productWrite)
}

/**
 * The first command anywhere in `command` that a scheduled run may not run without the owner (worfy-schedules ticket 06,
 * worfy-polish ticket 369; ADR-0118, how Q1 of the spec holds), read as refusedCommand reads it (`git commit && git push`
 * names the push); null when there is none. A command nested too deep to read counts as one. Lexical: a script that runs
 * git or gh itself goes through.
 */
export function scheduledRunCommand(command: string, shell: Shell = 'bash'): string | null {
  return firstNamed(command, shell, githubWrite)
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
    return refusedIn(command, shell, 0, nameOf)
  } catch (error) {
    if (error instanceof TooDeep) return 'a command nested too deep to read'
    throw error
  }
}

function refusedIn(command: string, shell: Shell, depth: number, nameOf: Naming): string | null {
  if (depth > MAX_NESTING) throw new TooDeep()
  const nested: string[] = []
  for (const words of simpleCommands(command, shell, nested)) {
    const refused = refusedSimple(words, shell, depth, nameOf)
    if (refused !== null) return refused
  }
  for (const inner of nested) {
    const refused = refusedIn(inner, shell, depth + 1, nameOf)
    if (refused !== null) return refused
  }
  return null
}

/** The refusal of one simple command (its words, quotes removed) that `nameOf` names, or null. */
function refusedSimple(words: readonly string[], shell: Shell, depth: number, nameOf: Naming): string | null {
  let at = 0
  /** The last leading word passed: the options that come next are its own. */
  let leading = ''
  for (; at < words.length; at++) {
    const word = words[at] ?? ''
    if (leading === 'env') {
      // `env -S "git push"`: the value is the command itself, which env splits into words.
      const split = /^(?:-[0iv]*S|--split-string=?)(.*)$/s.exec(word)
      if (split !== null) return refusedIn([split[1] ?? '', ...words.slice(at + 1)].join(' '), shell, depth + 1, nameOf)
    }
    if (LEADING_VALUE_OPTIONS[leading]?.test(word) === true) at++
    else if (LEADING_WORDS.has(programOf(word))) leading = programOf(word)
    else if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(word) && !word.startsWith('-') && !/^\d+(\.\d+)?[smhd]?$/.test(word)) break
  }
  if (at >= words.length) return null
  const program = programOf(words[at] ?? '')
  const args = words.slice(at + 1)
  const name = nameOf(program, args, shell)
  if (name !== null) return name
  if (program === 'eval' || program === 'invoke-expression' || program === 'iex') return refusedIn(args.join(' '), shell, depth + 1, nameOf)
  if (SHELLS.has(program)) {
    const flag = args.findIndex((arg) => /^(-c|-command|\/c)$/i.test(arg))
    const script = flag < 0 ? undefined : args[flag + 1]
    if (script !== undefined) return refusedIn(script, program === 'pwsh' || program === 'powershell' ? 'powershell' : 'bash', depth + 1, nameOf)
  }
  return null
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

/**
 * The simple commands of `text` as the shell splits them, each the list of its words with the quotes
 * removed: `;`, `&`, `|`, `(`, `)` and line ends outside quotes end a command; quotes and escapes join a
 * word (Bash: `\` escapes the next character and a backslash-newline is no break; PowerShell: the
 * backtick does, and `\` is a path separator). A `$(…)` (balanced) or backtick substitution is part of
 * the word it stands in, and its text goes into `nested`, to be read as commands of its own. Bash's
 * `$'…'` is read with its escapes. The body of a here-document is no command: it is skipped up to its
 * terminator line (only the substitutions of a body with an unquoted delimiter are read, as Bash runs
 * them). The file of a redirection (`2>/dev/null`, `< list`) and the word of a here-string are left
 * out. A quote left open runs to the end of the text.
 */
function simpleCommands(text: string, shell: Shell, nested: string[]): string[][] {
  const escape = shell === 'bash' ? '\\' : '`'
  const out: string[][] = []
  let words: string[] = []
  let word = ''
  let inWord = false
  /** The next word belongs to a redirection: the file of a `>` or `<`, the word of a `<<<`. */
  let redirected = false
  const endWord = (): void => {
    if (inWord && !redirected) words.push(word)
    if (inWord) redirected = false
    word = ''
    inWord = false
  }
  const endCommand = (): void => {
    endWord()
    redirected = false
    if (words.length > 0) out.push(words)
    words = []
  }
  /** The here-documents of the current line, whose bodies start after its line end. */
  const heredocs: HereDocument[] = []
  /** Reads `$(…)` whose `$` is at `i`; returns the index of its `)`. */
  const substitution = (i: number): number => {
    const end = closingParen(text, i + 2)
    nested.push(text.slice(i + 2, end))
    inWord = true
    return end
  }
  /** Reads a backtick substitution (Bash) whose first backtick is at `i`; returns the index of the second. */
  const backtick = (i: number): number => {
    const found = text.indexOf('`', i + 1)
    const end = found < 0 ? text.length : found
    nested.push(text.slice(i + 1, end))
    inWord = true
    return end
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? ''
    if (c === escape) {
      // An escaped line end joins the lines; any other character is taken as it is.
      const next = text[i + 1]
      i++
      if (next === '\r' && text[i + 1] === '\n') i++
      else if (next !== undefined && next !== '\n') {
        word += next
        inWord = true
      }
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
        else word += d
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
      redirected = true
      i += 2
    } else if (c === '<' && text[i + 1] === '<' && shell === 'bash') {
      endWord()
      const here = hereDocument(text, i + 2)
      heredocs.push(here.doc)
      i = here.end
    } else if (c === '\n' && heredocs.length > 0) {
      endCommand()
      i = skipBodies(text, i + 1, heredocs.splice(0), nested) - 1
    } else if (';&|()\n\r'.includes(c)) {
      endCommand()
    } else if (c === '>' || c === '<') {
      // Neither the descriptor of a redirection (`2>`, `0<`) nor its file is a word of the command.
      if (/^\d+$/.test(word)) inWord = false
      endWord()
      redirected = true
    } else if (' \t'.includes(c)) {
      endWord()
    } else {
      word += c
      inWord = true
    }
  }
  endCommand()
  return out
}

/** A here-document of Bash (`<<WORD`, `<<-WORD`, `<<'WORD'`, `<<"WORD"`). */
interface HereDocument {
  delimiter: string
  /** `<<-`: leading tabs of the body's lines, the terminator's too, are dropped. */
  tabs: boolean
  /** A quoted delimiter: the body is taken as it is; else `$(…)` and backticks in it run. */
  quoted: boolean
}

/** Reads the delimiter of a here-document whose `<<` ends just before `from`; `end` is its last character. */
function hereDocument(text: string, from: number): { doc: HereDocument; end: number } {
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
  return { doc: { delimiter, tabs, quoted }, end: i - 1 }
}

/**
 * Skips the bodies of `docs`, one after another, from `from` (the start of the line after their
 * command); returns the index of the line end after the last terminator, or the text's end. The text of
 * each `$(…)` and backtick substitution of a body with an unquoted delimiter goes into `nested`: Bash
 * runs those.
 */
function skipBodies(text: string, from: number, docs: readonly HereDocument[], nested: string[]): number {
  let at = from
  for (const doc of docs) {
    for (;;) {
      if (at >= text.length) return text.length
      const found = text.indexOf('\n', at)
      const lineEnd = found < 0 ? text.length : found
      const line = text.slice(at, lineEnd).replace(/\r$/, '')
      const next = lineEnd + 1
      if ((doc.tabs ? line.replace(/^\t+/, '') : line) === doc.delimiter) {
        at = next
        break
      }
      if (!doc.quoted) substitutionsIn(line, nested)
      at = next
    }
  }
  return Math.min(at - 1, text.length)
}

/** Puts the text of each `$(…)` and backtick substitution of `line` into `nested`. */
function substitutionsIn(line: string, nested: string[]): void {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++
    else if (line[i] === '$' && line[i + 1] === '(') {
      const end = closingParen(line, i + 2)
      nested.push(line.slice(i + 2, end))
      i = end
    } else if (line[i] === '`') {
      const found = line.indexOf('`', i + 1)
      const end = found < 0 ? line.length : found
      nested.push(line.slice(i + 1, end))
      i = end
    }
  }
}

/** Reads Bash's `$'…'` whose text starts at `from`: its value, a character named by its code decoded (other escapes, `\n` or `\'`, stay as written; an escaped quote does not end it), and the index of its closing quote. */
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
    } else value += `\\${next}`
  }
  return { value, end: i }
}

/** The index of the `)` that closes a `$(` whose text starts at `from`, quotes skipped; the text's end when there is none. */
function closingParen(text: string, from: number): number {
  let depth = 1
  for (let i = from; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (c === "'" || c === '"') {
      const end = text.indexOf(c, i + 1)
      if (end < 0) return text.length
      i = end
    } else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return text.length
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
    return queries.length === 0 || !queries.every((query) => /^query=\s*(query\b|\{)/.test(query) && !/\bmutation\b/.test(query))
  }
  return method === null ? input || fields.length > 0 : !READ_METHODS.has(method.toUpperCase())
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
