// What an Autopilot run gives the approval policy (worfy-auto-approve ticket 04; the Epic spec, how it
// works, items 1, 3 and 7; security, items 5 and 9): the context of each request (policy.ts,
// PolicyContext) and the environment of the run's Session.
//
// When the run starts (openRunApproval) it reads git in the Project's root, in the environment of the
// Session's shell: a read of `core.hooksPath` that fails with another exit code than 1 (unset) throws,
// and the run then goes without a policy, since null would say "not set". It makes the run's folder
// for temporary files, `<WORFY_DATA_DIR>/autopilot-tmp/<run>/`. In Shadow and On the Session's agent
// gets that folder as TMPDIR, and git the run's environment (gitEnvironment): GIT_CONFIG_PARAMETERS
// with `safe.bareRepository=explicit` (git opens no bare repository it finds above the command's
// folder), `log.showSignature=false` and `format.pretty=medium` (a plain `git log` of the owner's
// config would run gpg.program), and GIT_NO_LAZY_FETCH=1 while hooksActive is not false (a partial
// clone would fetch a missing object through core.sshCommand). Only through GIT_CONFIG_PARAMETERS:
// under GIT_CONFIG_COUNT the parser of ticket 02 judges no git at all. In Off the agent gets none of it,
// as before the ticket.
//
// Each request is judged in the environment the Session's process started with: the whole one the
// driver tells (ApprovalAt.env), else the shell's with the run's variables over it (ApprovalAt.started),
// since CDPATH, BASH_ENV, IFS or a GIT_ variable change what a command does. The process keeps that
// environment when another run takes the Session over, or the mode changes. At each request git is read
// again — the worktree list (an implementer makes its worktree after the Wave started) and the git facts
// (in bypassPermissions the agent may set a hook or a program in the git config without asking), two
// git calls per checkout, three when the refs are kept in reftable (readGitFacts). Only for a request
// that writes or runs git (gitNeeds): the Project's root, and, when a checkout may have config of its own
// (`git config --worktree`, an `includeIf`), the checkout of each git command (`git -C <checkout>`) and,
// for a write, each worktree of the Wave; each once per request. The config files git reads there, the
// targets of its include.path and includeIf.*.path, and the config files the environment names (an
// empty one too), are guarded as .git/config (policy.ts). A process that started without
// the run's git environment, or without GIT_NO_LAZY_FETCH while hooksActive is not false now, gets no
// git approved: the reads the policy keeps are safe only under them. Nor does one whose commands may
// not get them (a variable outside ApprovalAt.known: Codex, worfy-auto-approve ticket 14). The worktrees of the Wave are
// those on the branch `<epic>/<NN>` of a Ticket of the Wave (setWave); each is recorded the first time
// it is seen, and so is the scratchpad and the TMPDIR of the process. A list that cannot be read
// approves nothing: an empty one would turn off the hard denies of other worktrees. A command whose
// shell folder the Vendor did not tell is not judged in another folder.
//
// The judging of a request (policyJudge) is also that of a scheduled run, with its own roots
// (src/main/schedules/approval.ts, worfy-schedules ticket 13).
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { isRunId, makeRunId, RUN_ID_SUFFIX_LENGTH } from '../../../shared/autopilot/journal'
import type { AutoApprovalMode } from '../../../shared/settings/app-settings'
import { rebasedBranch } from '../../git/rebase'
import { removeTreeAsync } from '../../storage/remove'
import type { SessionInfo } from '../session/types'
import { gitNeeds, HINTS, includeHomes, judge, type ApprovalRequest, type CheckoutGitFacts, type Decision, type PolicyContext } from './policy'
import { keyOf, normalizePath, recordRoots } from './roots'

/** The git config of the run's Session, in the form of GIT_CONFIG_PARAMETERS. */
export const GIT_CONFIG_PARAMETERS = "'safe.bareRepository'='explicit' 'log.showSignature'='false' 'format.pretty'='medium'"

/** The git environment of the run's Session; GIT_NO_LAZY_FETCH unless the repository surely has no hooks or programs. */
export function gitEnvironment(hooksActive: boolean | null): Record<string, string> {
  return hooksActive === false ? { GIT_CONFIG_PARAMETERS } : { GIT_CONFIG_PARAMETERS, GIT_NO_LAZY_FETCH: '1' }
}

/** Keys that run a program on fetch, pull, push or diff without one of the endings (spec, decided without the owner, item 7). */
const PROGRAM_KEYS = new Set(['diff.external', 'core.sshcommand'])
const REMOTE_PROGRAM = /^remote\..+\.(?:uploadpack|receivepack)$/
/** The endings of the keys that name a program; a new key of git with a program is usually named so. */
const PROGRAM_ENDINGS = ['.program', '.command', '.cmd', '.driver', '.textconv', '.clean', '.smudge', '.process', '.defaultkeycommand']

/**
 * Whether a key of `git config --list` (with its value; null: the key alone) names a program git may
 * run: `core.fsmonitor` with a value other than true or false, `diff.external`, `core.sshCommand`,
 * `remote.*.uploadpack`, `remote.*.receivepack`, or a key with one of PROGRAM_ENDINGS — without case:
 * git prints the section and the last part in lower case, the middle (`trailer.Sign.cmd`) as written.
 * `credential.helper`, `core.askPass` and `core.gitProxy` are left out (spec, decided without the
 * owner, item 9), and so are `core.pager` and `pager.*`: a Session has no tty, git starts no pager.
 */
export function configRunsProgram(key: string, value: string | null): boolean {
  const name = key.toLowerCase()
  if (name === 'core.fsmonitor') {
    const flag = value?.toLowerCase()
    return flag !== 'true' && flag !== 'false'
  }
  return PROGRAM_KEYS.has(name) || REMOTE_PROGRAM.test(name) || PROGRAM_ENDINGS.some((ending) => name.endsWith(ending))
}

/** What hooksActive is made of; null for a part that could not be read. */
export interface HookFacts {
  /** `core.hooksPath` as git prints it; null: not set. */
  hooksPath: string | null
  /** The names in `hooks/` of the common git folder. */
  hookFiles: readonly string[] | null
  /** Every entry of `git config --list`. */
  config: ReadonlyArray<{ key: string; value: string | null }> | null
}

/**
 * Whether the repository has client hooks or programs named in its config: true with a set
 * `core.hooksPath`, a file of `hooks/` not ending in `.sample`, or a key configRunsProgram takes; null
 * when a part could not be read and no other part says true; false otherwise.
 */
export function hooksActiveOf(facts: HookFacts): boolean | null {
  if (facts.hooksPath !== null) return true
  const hooks = facts.hookFiles === null ? null : facts.hookFiles.some((name) => !name.endsWith('.sample'))
  const programs = facts.config === null ? null : facts.config.some(({ key, value }) => configRunsProgram(key, value))
  if (hooks === true || programs === true) return true
  return hooks === null || programs === null ? null : false
}

/** What the run reads of a checkout: when it starts, in the root; at each request, in each folder it judges. */
export interface GitFacts extends CheckoutGitFacts {
  /** null: not read (no repository, or a value git does not read as a boolean). */
  rebaseUpdateRefs: boolean | null
  remotes: string[] | null
  /** The Project's default branch: origin/HEAD, else the checkout's branch, else main; git tells both when the refs are no files (reftable). */
  defaultBranch: string
  /** The config files git reads (configFilesOf): absolute, but a relative one the environment names stays relative. */
  configFiles: string[]
  /**
   * Whether a checkout may see config of its own: `extensions.worktreeConfig` is true (config.worktree), or an
   * `includeIf` names a condition (gitdir, onbranch). Without it every checkout of the repository reads what this one does.
   */
  checkoutConfig: boolean
  /** The repository's common git folder (`git rev-parse --git-common-dir`); null when this is no repository. */
  commonDir: string | null
}

/** How long one git read may take. */
const GIT_TIMEOUT_MS = 10_000

interface GitResult {
  /** The exit code; null when git did not start or was stopped. */
  code: number | null
  stdout: string
}

function runGit(cwd: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<GitResult> {
  return new Promise((done) => {
    execFile('git', [...args], { cwd, env, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
      if (error === null) done({ code: 0, stdout })
      else done({ code: typeof error.code === 'number' && error.killed !== true ? error.code : null, stdout: typeof stdout === 'string' ? stdout : '' })
    })
  })
}

/** The names in the folder; [] when it is not there, null when it cannot be read. */
async function namesIn(folder: string): Promise<string[] | null> {
  try {
    return await readdir(folder)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null
  }
}

/** One entry of `git config --list -z --show-origin`: where it comes from, its key, its value (null: a key without `=`). */
interface ConfigEntry {
  origin: string
  key: string
  value: string | null
}

/** The entries of `git config --list -z --show-origin`: `origin\0key\nvalue\0`, or the key alone for a key without `=`. */
function configEntries(stdout: string): ConfigEntry[] {
  const parts = stdout.split('\0')
  const entries: ConfigEntry[] = []
  for (let n = 0; n + 1 < parts.length; n += 2) {
    const origin = parts[n] ?? ''
    const entry = parts[n + 1] ?? ''
    const cut = entry.indexOf('\n')
    entries.push(cut === -1 ? { origin, key: entry, value: null } : { origin, key: entry.slice(0, cut), value: entry.slice(cut + 1) })
  }
  return entries
}

/** A config value as git's --bool reads it; null when git would refuse it. A key without `=` is true. */
function gitBool(value: string | null): boolean | null {
  if (value === null) return true
  const word = value.trim().toLowerCase()
  if (['true', 'yes', 'on'].includes(word)) return true
  if (['false', 'no', 'off', ''].includes(word)) return false
  return /^-?\d+$/.test(word) ? Number(word) !== 0 : null
}

/** The first line of a file, or null when it cannot be read. */
async function firstLine(path: string): Promise<string | null> {
  try {
    return (await readFile(path, 'utf8')).split(/\r?\n/)[0] ?? ''
  } catch {
    return null
  }
}

/** Whether a config file the environment names is the null device: GIT_CONFIG_GLOBAL=/dev/null turns the global config off. */
const nullDevice = (path: string): boolean => path === '/dev/null' || (process.platform === 'win32' && /^nul$/i.test(path))

/**
 * The config files git reads, or would read, at `folder`: each file an entry comes from, and the target of each
 * `include.path` and `includeIf.<condition>.path` — also one that is not there yet (git skips a missing file, so
 * writing it would add config) — read as git reads it: `~/` from the home (includeHomes), a relative path from the
 * folder of the file that names it. And the files the environment names — GIT_CONFIG_GLOBAL, GIT_CONFIG_SYSTEM,
 * XDG_CONFIG_HOME/git/config — even empty: an empty file has no entry to name it (worfy-auto-approve ticket 13).
 */
function configFilesOf(entries: readonly ConfigEntry[], folder: string, env: NodeJS.ProcessEnv): string[] {
  const files = new Set<string>()
  const fileOf = (origin: string): string | null => (origin.startsWith('file:') ? resolve(folder, origin.slice('file:'.length)) : null)
  for (const entry of entries) {
    const from = fileOf(entry.origin)
    if (from !== null) files.add(from)
    const include = entry.key === 'include.path' || (entry.key.startsWith('includeif.') && entry.key.endsWith('.path'))
    if (!include || entry.value === null || entry.value === '') continue
    const target = entry.value
    if (target.startsWith('~/')) {
      for (const home of includeHomes(env)) files.add(resolve(`${home}/`, target.slice(2)))
    } else if (isAbsolute(target)) files.add(resolve(target))
    else if (from !== null) files.add(resolve(dirname(from), target))
  }
  // A relative one git reads twice (probed on git 2.50.1): its early read (aliases, before git finds the repository)
  // from the folder the command starts in, and the rest, core.hooksPath and the programs among it, from the top of
  // the checkout after git moved there. It stays relative here, and the policy guards it under every worktree and
  // checkout, as a relative core.hooksPath (policy.ts, hooksAreas). The early read is not guarded in a subfolder: a
  // git alias makes a command whose writes are not known (shell.ts), so it gets no allow from such a file anyway.
  const asNamed = (path: string): string => (isAbsolute(path) ? resolve(path) : path)
  for (const named of [env['GIT_CONFIG_GLOBAL'], env['GIT_CONFIG_SYSTEM']]) {
    if (named !== undefined && named !== '' && !nullDevice(named)) files.add(asNamed(named))
  }
  const xdg = env['XDG_CONFIG_HOME']
  if (xdg !== undefined && xdg !== '') files.add(asNamed(join(xdg, 'git', 'config')))
  return [...files]
}

/**
 * The branch origin/HEAD names and the checkout's branch, as git tells them in one call (`git for-each-ref`): for a
 * ref store whose refs are no files (reftable, whose HEAD file names `refs/heads/.invalid`). '' for one git does not tell: no origin/HEAD, a detached HEAD, a
 * branch with no commit yet (for-each-ref lists no such branch, so the default branch is then main, as before).
 */
async function refsFromGit(folder: string, env: NodeJS.ProcessEnv): Promise<{ origin: string; current: string }> {
  const listed = await runGit(folder, ['for-each-ref', '--format=%(HEAD)%00%(refname)%00%(symref)', 'refs/remotes/origin/HEAD', 'refs/heads/'], env)
  // No list, no default branch: a guess (main) would take the hard denies off the real one.
  if (listed.code !== 0) throw new Error(`could not list the refs of the ref store in ${folder} (exit code ${String(listed.code)})`)
  let origin = ''
  let current = ''
  for (const line of listed.stdout.split(/\r?\n/)) {
    const [mark, name, target] = line.split('\0')
    if (name === 'refs/remotes/origin/HEAD') origin = /^refs\/remotes\/origin\/(.+)$/.exec(target ?? '')?.[1] ?? ''
    else if (mark === '*' && name?.startsWith('refs/heads/') === true) current = name.slice('refs/heads/'.length)
  }
  return { origin, current }
}

/**
 * The git folders of the checkout at `folder` read from the files, for a git that lists the config and still refuses
 * `rev-parse` — a key it reads as a path given with no value: core.excludesFile, and core.hooksPath on Git for Windows
 * 2.45 (issue #1481). The nearest `.git` folder or `.git` file at or above `folder`, and the `commondir` of that git
 * folder. Null when there is no `.git` up to the root: no repository. Throws when the folders cannot be told — GIT_DIR,
 * GIT_COMMON_DIR or GIT_WORK_TREE in `env`, a `.git` that cannot be read, or a common folder whose config is not one
 * of `configFiles` (git listed another repository's config, or none): the facts are then unknown, never "no
 * repository".
 */
async function gitDirsFromFiles(folder: string, env: NodeJS.ProcessEnv, configFiles: readonly string[]): Promise<{ gitDir: string; common: string } | null> {
  const unknown = (why: string): Error => new Error(`could not find the git folder of ${folder}: ${why}`)
  if (['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE'].some((name) => env[name] !== undefined)) throw unknown('git rev-parse failed, and the environment names the git folders')
  let gitDir: string | null = null
  for (let dir = resolve(folder); gitDir === null; dir = dirname(dir)) {
    const dotGit = join(dir, '.git')
    const found = await stat(dotGit).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw unknown(`${dotGit} cannot be read`)
    })
    if (found?.isDirectory() === true) gitDir = dotGit
    else if (found !== null) {
      const named = /^gitdir: (.+)$/.exec((await firstLine(dotGit)) ?? '')?.[1]
      if (named === undefined) throw unknown(`${dotGit} names no git folder`)
      gitDir = resolve(dir, named)
    } else if (dirname(dir) === dir) return null
  }
  const commondir = await firstLine(join(gitDir, 'commondir'))
  const common = commondir === null ? gitDir : resolve(gitDir, commondir)
  // Compared as written, not by real path: a mismatch leaves the facts unknown, it never relaxes a rule.
  const config = join(common, 'config')
  if (!configFiles.some((file) => samePath(file, config, process.platform))) throw unknown(`git did not list the config of ${common}`)
  return { gitDir, common }
}

/**
 * The git facts of the checkout at `folder` (GitFacts), read in the environment `env` with two git calls (three for a
 * ref store that is no files: refsFromGit) — the
 * config with the origin of each entry, and the git folders — and the rest from the files: the hooks folder, HEAD,
 * origin/HEAD, the remotes of the old `remotes/` and `branches/` folders. When `rev-parse` fails, the git folders come
 * from the files (gitDirsFromFiles). Throws when the config cannot be read (the policy needs core.hooksPath), and when
 * the git folders or the refs of a ref store that is no files cannot be told.
 */
export async function readGitFacts(folder: string, env: NodeJS.ProcessEnv): Promise<GitFacts> {
  const [config, dirs] = await Promise.all([runGit(folder, ['config', '--list', '-z', '--show-origin'], env), runGit(folder, ['rev-parse', '--git-dir', '--git-common-dir'], env)])
  if (config.code !== 0) throw new Error(`could not read git's config (core.hooksPath and the rest) in ${folder} (exit code ${String(config.code)})`)
  const entries = configEntries(config.stdout)
  const last = (key: string): ConfigEntry | undefined => entries.findLast((entry) => entry.key === key)
  const configFiles = configFilesOf(entries, folder, env)
  const lines = dirs.code === 0 ? dirs.stdout.split(/\r?\n/).filter((line) => line !== '') : []
  const fromFiles = lines.length === 2 ? null : await gitDirsFromFiles(folder, env, configFiles)
  const repository = lines.length === 2 || fromFiles !== null
  const gitDir = fromFiles?.gitDir ?? resolve(folder, lines[0] ?? '.')
  const common = fromFiles?.common ?? resolve(folder, lines[1] ?? '.')
  const [hookFiles, head, originHead, legacyRemotes, legacyBranches] = repository
    ? await Promise.all([namesIn(join(common, 'hooks')), firstLine(join(gitDir, 'HEAD')), firstLine(join(common, 'refs', 'remotes', 'origin', 'HEAD')), namesIn(join(common, 'remotes')), namesIn(join(common, 'branches'))])
    : [null, null, null, null, null]
  const hooksEntry = last('core.hookspath')
  const hooksPath = hooksEntry === undefined ? null : (hooksEntry.value ?? '')
  const updateRefs = last('rebase.updaterefs')
  const remotes = new Set<string>()
  for (const { key } of entries) {
    const name = /^remote\.(.+)\.[^.]+$/s.exec(key)?.[1]
    if (name !== undefined) remotes.add(name)
  }
  for (const name of [...(legacyRemotes ?? []), ...(legacyBranches ?? [])]) remotes.add(name)
  // A ref store that is no files (reftable) names `.invalid` in HEAD and keeps origin/HEAD in no file: git tells both.
  // Told by the HEAD file alone, not by extensions.refStorage: an include or config.worktree may name another store
  // that git does not use (it reads that key only from the common config).
  const { origin, current } =
    repository && head === 'ref: refs/heads/.invalid'
      ? await refsFromGit(folder, env)
      : { origin: /^ref: refs\/remotes\/origin\/(.+)$/.exec(originHead ?? '')?.[1] ?? '', current: /^ref: refs\/heads\/(.+)$/.exec(head ?? '')?.[1] ?? '' }
  return {
    hooksPath,
    hooksActive: hooksActiveOf({ hooksPath, hookFiles, config: entries }),
    rebaseUpdateRefs: !repository ? null : updateRefs === undefined ? false : gitBool(updateRefs.value),
    remotes: repository ? [...remotes] : null,
    defaultBranch: origin !== '' ? origin : current !== '' && current !== '.invalid' ? current : 'main',
    configFiles,
    checkoutConfig: entries.some((entry) => (entry.key === 'extensions.worktreeconfig' && gitBool(entry.value) === true) || entry.key.startsWith('includeif.')),
    commonDir: repository ? common : null,
  }
}

/**
 * Whether the linked worktree at `path` shares the common git folder `common`: the `commondir` of the git folder its
 * `.git` file names resolves to `common`. Read from the files, not by git; false when one of them cannot be read. A
 * worktree that fails it reads another repository's config and hooks. (A `.git` file that names a folder out of
 * `<checkout>/.git/worktrees/` the policy refuses itself: ownRepository.)
 */
export async function sharesGitDir(path: string, common: string, platform: NodeJS.Platform): Promise<boolean> {
  const named = /^gitdir: (.+)$/.exec((await firstLine(join(path, '.git'))) ?? '')?.[1]
  if (named === undefined) return false
  const gitDir = resolve(path, named)
  const commondir = await firstLine(join(gitDir, 'commondir'))
  if (commondir === null) return false
  const realOf = (folder: string): Promise<string | null> => realpath(folder).catch(() => null)
  const [real, namedCommon] = await Promise.all([realOf(common), realOf(resolve(gitDir, commondir))])
  return real !== null && namedCommon !== null && samePath(namedCommon, real, platform)
}

/** One worktree of `git worktree list`; a null branch: detached, without a rebase that holds one (rebasedBranch). */
export interface Checkout {
  path: string
  branch: string | null
}

/** The worktrees of the repository at `root`, the main checkout first; null when git could not list them. */
export async function readCheckouts(root: string, env: NodeJS.ProcessEnv): Promise<Checkout[] | null> {
  const listed = await runGit(root, ['worktree', 'list', '--porcelain', '-z'], env)
  if (listed.code !== 0) return null
  const checkouts: Checkout[] = []
  for (const field of listed.stdout.split('\0')) {
    if (field.startsWith('worktree ')) checkouts.push({ path: resolve(field.slice('worktree '.length)), branch: null })
    const last = checkouts.at(-1)
    if (last !== undefined && field.startsWith('branch ')) last.branch = field.slice('branch '.length).replace(/^refs\/heads\//, '')
  }
  // In the middle of a rebase the branch is that worktree's still: the agent of its Ticket works there, and no other may touch it.
  return Promise.all(checkouts.map(async (each) => (each.branch === null ? { ...each, branch: (await rebasedBranch(each.path))?.branch ?? null } : each)))
}

/** The folder `path` as it is compared (keyOf); without case on macOS and Windows. */
const folderKey = (path: string, platform: NodeJS.Platform): string => keyOf(resolve(path), platform === 'darwin' || platform === 'win32', platform)

/** Whether `a` and `b` name one folder; without case on macOS and Windows. */
export function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  return folderKey(a, platform) === folderKey(b, platform)
}

/** The checkout `folder` lies in (the deepest one), or null when it lies in none. */
function checkoutOf(folder: string, checkouts: readonly Checkout[], platform: NodeJS.Platform): string | null {
  const key = (path: string): string => folderKey(path, platform)
  const at = key(folder)
  const holding = checkouts.map((checkout) => checkout.path).filter((path) => at === key(path) || at.startsWith(key(path).endsWith(sep) ? key(path) : `${key(path)}${sep}`))
  return holding.sort((a, b) => key(b).length - key(a).length)[0] ?? null
}

/** Where a request was made: the Session that asked and where its shell stands (null: not told). */
export interface ApprovalAt {
  cwd: string | null
  scratchpad: string | null
  sessionId: string
  /** The run's variables the Session's process started with (LaunchApproval.environment); {}: none. */
  started: Readonly<Record<string, string>>
  /** The whole environment the process started with, when the driver tells it (ApprovalWhere.env). */
  env?: Readonly<Record<string, string | undefined>> | undefined
  /** The variables of `env` a command surely gets, when the driver tells them (ApprovalWhere.known). */
  known?: readonly string[] | undefined
}

/** What a Session launched by a run reads of the run's policy (SessionLaunch.approval). */
export interface LaunchApproval {
  /** The Auto-approval mode now: read at each request. */
  mode(): AutoApprovalMode
  /** The variables the agent's process starts with over its own environment; {} in Off. */
  environment(): Readonly<Record<string, string>>
  judge(request: ApprovalRequest, at: ApprovalAt): Promise<Decision>
  /** Whether a parked request may wait for the owner now: not while the run stops (worfy-auto-approve ticket 07); absent: it may. */
  parks?(): boolean
  /**
   * A scheduled run's answer about a push (src/main/schedules/approval.ts, judgePush; worfy-schedules ticket 06), which
   * the Claude driver's hook asks before it puts the push to the owner. Absent: any other run; the hook asks nothing.
   */
  judgePush?(request: ApprovalRequest, at: ApprovalAt): Promise<{ answer: 'refuse' | 'ask'; decision: Decision }>
}

/** One run's side of the policy (openRunApproval). */
export interface RunApproval {
  /** The run id this run's folder is named by; the Journal of the run takes it. */
  readonly run: string
  /** `<dataDir>/autopilot-tmp/<run>`, the Session's TMPDIR. */
  readonly runTemp: string
  /** TMPDIR and the git environment (gitEnvironment). */
  readonly environment: Readonly<Record<string, string>>
  /** What the run read of git when it started. */
  readonly facts: GitFacts
  /**
   * The Tickets of the Wave now (`01`): their worktrees are roots. `epic`: theirs, in a run over a queue of Epics
   * (worfy-autopilot-queue ticket 14); the run's first Epic when absent.
   */
  setWave(tickets: readonly string[], epic?: string): void
  judge(request: ApprovalRequest, at: ApprovalAt): Promise<Decision>
  /** Removes the run's folder, by its literal path. */
  close(): Promise<void>
}

/** Where a run's requests are judged (policyJudge): the Project, the app and the environment of the Session's shell. */
export interface JudgeSource {
  /** The Project's root: the repository the run reads, its `.scratch`. */
  root: string
  /**
   * The repositories of a run over several, which lie in the Project folder (worfy-polish ticket 342): the run reads each
   * of them, and `root` is no repository. Absent: `root` is the one.
   */
  roots?: readonly string[]
  /** The folder above the worktrees of such a run, a plain one (PolicyContext.runFolder). */
  runFolder?: string
  /** The branch a scheduled run started from by its Profile (PolicyContext.baseBranch). */
  baseBranch?: string
  /** worfy's data folder (WORFY_DATA_DIR). */
  dataDir: string
  harnessHome: string | null
  /** The environment the Session's agent gets before the run's variables (the login shell's, src/main/agent/env.ts). */
  shellEnv: Readonly<Record<string, string | undefined>>
  /** The environment git runs in for the run's reads; the shell's with the run's GIT_CONFIG_PARAMETERS when absent. */
  gitEnv?: NodeJS.ProcessEnv
  /** The live Sessions (the app's SessionRegistry). */
  sessions: { list(): ReadonlyArray<Pick<SessionInfo, 'sessionId' | 'cwd'>> }
  platform?: NodeJS.Platform
}

export interface RunApprovalOptions extends JudgeSource {
  epic: string
  now?: () => Date
}

/** The roots of one request, besides the scratchpad its Session names (ApprovalAt.scratchpad). */
export interface RequestRoots {
  worktrees: readonly string[]
  scratch: string | null
  /** The run's folder for temporary files. */
  runTemp: string
}

const COMMAND_TOOLS = new Set(['Bash', 'commandExecution'])

const refusal = (rule: string): Decision => ({ outcome: 'deny', rule, hint: HINTS.notJudged, targets: [] })

/** The rule of the policy that approves git (policy.ts); a compound allow joins its rules with `+`. */
const GIT_RULE = 'git-in-wave-worktree'

/** The folder all runs keep their folders for temporary files in. */
export const runTempsDir = (dataDir: string): string => join(dataDir, 'autopilot-tmp')

/**
 * Removes the folders for temporary files that runs started before `before` left behind (a crash, a
 * quit, a Session another run took over), each by its literal path; called when the app's Autopilot is
 * made, before any run of this app's life. A run id begins with its start time, so a run that starts
 * meanwhile keeps its folder. Only folders named by a run id; one that cannot be removed stays for the
 * next time.
 */
export async function sweepRunTemps(dataDir: string, before: Date = new Date()): Promise<void> {
  const limit = makeRunId(before, '0'.repeat(RUN_ID_SUFFIX_LENGTH))
  const names = await namesIn(runTempsDir(dataDir))
  for (const name of names ?? []) {
    if (!isRunId(name) || name >= limit) continue
    try {
      await removeTreeAsync(join(runTempsDir(dataDir), name))
    } catch (error) {
      console.warn(`[autopilot] could not remove the folder of an old run ${name}`, error)
    }
  }
}

/** The environment git runs in for the reads of `source`. */
export const readsEnv = (source: JudgeSource): NodeJS.ProcessEnv => source.gitEnv ?? { ...source.shellEnv, GIT_CONFIG_PARAMETERS }

/**
 * Judges the requests of one run by the approval policy, each with the roots `rootsAt` gives it. The real paths of
 * `start` are recorded now; a worktree, the run's folder and the scratchpad not among them, the first time a request has
 * it. A `.scratch` is recorded only here, so one that is not in `start` is no root. Over several repositories
 * (JudgeSource.roots) each is read, `lists` are their worktrees in that order, and a folder is judged by the facts of the
 * repository whose checkout holds it; one that cannot be read approves nothing.
 */
export function policyJudge(source: JudgeSource, start: readonly string[], rootsAt: (checkouts: readonly Checkout[], at: ApprovalAt, lists: ReadonlyArray<readonly Checkout[]>) => RequestRoots): (request: ApprovalRequest, at: ApprovalAt) => Promise<Decision> {
  const platform = source.platform ?? process.platform
  const win = platform === 'win32'
  const gitEnv = readsEnv(source)
  const repositories = source.roots ?? [source.root]
  const recorded: Record<string, string> = recordRoots(start, platform)
  const rootKey = (path: string): string => keyOf(path, win, platform)
  /** Records a root the first time it is seen, in any spelling: its real path then is the one later requests are held to. */
  const record = (path: string | null | undefined): void => {
    const normal = path === null || path === undefined ? null : normalizePath(path, win)
    if (normal !== null && !Object.keys(recorded).some((known) => rootKey(known) === rootKey(normal))) Object.assign(recorded, recordRoots([normal], platform))
  }
  return async (request, at) => {
    if (at.cwd === null && COMMAND_TOOLS.has(request.tool)) return refusal('no-cwd')
    const lists: Checkout[][] = []
    for (const list of await Promise.all(repositories.map((root) => readCheckouts(root, gitEnv)))) {
      if (list === null) return refusal('no-checkouts')
      lists.push(list)
    }
    const checkouts = lists.flat()
    const { worktrees, scratch, runTemp } = rootsAt(checkouts, at, lists)
    for (const path of [...worktrees, at.scratchpad, runTemp]) record(path)
    const env: Readonly<Record<string, string | undefined>> = at.env ?? { ...source.shellEnv, ...at.started }
    const context: PolicyContext = {
      platform,
      cwd: at.cwd ?? source.root,
      env,
      known: at.known === undefined ? undefined : new Set(at.known),
      worktrees,
      scratch,
      runTemp,
      scratchpad: at.scratchpad,
      dataDir: source.dataDir,
      harnessHome: source.harnessHome,
      sessionId: at.sessionId,
      sessions: source.sessions,
      checkouts,
      // Not read: a request that neither writes nor runs git is decided without them.
      defaultBranch: 'main',
      baseBranch: source.baseBranch,
      rebaseUpdateRefs: null,
      remotes: null,
      hooksPath: null,
      hooksActive: null,
      recordedRoots: { ...recorded },
    }
    const needs = gitNeeds(request, context)
    if (!needs.writes && needs.git.length === 0) return judge(request, context)
    const facts: { root: string; checkouts: readonly Checkout[]; now: GitFacts }[] = []
    for (const [n, now] of (await Promise.all(repositories.map((root) => readGitFacts(root, gitEnv).catch(() => null)))).entries()) {
      if (now === null) return refusal('no-git-facts')
      facts.push({ root: repositories[n] ?? source.root, checkouts: lists[n] ?? [], now })
    }
    /** The repository `checkout` is one of. */
    const repositoryOf = (checkout: string): (typeof facts)[number] | undefined => facts.find((each) => each.checkouts.some(({ path }) => path === checkout))
    // Each checkout is read once per request, and only when it may see config of its own.
    const reads = new Map<string, Promise<GitFacts | null>>()
    const read = (folder: string): Promise<GitFacts | null> => {
      const known = reads.get(folder) ?? readGitFacts(folder, gitEnv).catch(() => null)
      reads.set(folder, known)
      return known
    }
    // Whether each worktree keeps its git folder in its repository's, checked once per request from the files.
    const shares = new Map<string, Promise<boolean>>()
    const sharing = (checkout: string, now: GitFacts): Promise<boolean> => {
      const known = shares.get(checkout) ?? (now.commonDir === null ? Promise.resolve(false) : sharesGitDir(checkout, now.commonDir, platform))
      shares.set(checkout, known)
      return known
    }
    const factsOf = async (folder: string): Promise<GitFacts | null> => {
      const checkout = checkoutOf(folder, checkouts, platform)
      // Outside every checkout git is never approved: nothing to read there.
      const repository = checkout === null ? undefined : repositoryOf(checkout)
      if (checkout === null || repository === undefined) return null
      const { root, now } = repository
      if (samePath(checkout, root, platform)) return now
      // A worktree whose git folder is not its repository's reads another config and other hooks: not known, so git there
      // is parked (git-hooks).
      if (!(await sharing(checkout, now))) return null
      return now.checkoutConfig ? read(checkout) : now
    }
    const ownConfig = worktrees.filter((worktree) => repositoryOf(worktree)?.now.checkoutConfig === true)
    const folders = [...new Set([...(needs.writes ? ownConfig : []), ...needs.git])]
    const found = await Promise.all(folders.map(factsOf))
    const gitFacts = new Map(folders.map((folder, n) => [folder, found[n] ?? null]))
    const [first] = facts
    if (first === undefined) return refusal('no-git-facts')
    const decision = judge(
      request,
      source.roots === undefined
        ? {
            ...context,
            defaultBranch: first.now.defaultBranch,
            rebaseUpdateRefs: first.now.rebaseUpdateRefs,
            remotes: first.now.remotes,
            hooksPath: first.now.hooksPath,
            hooksActive: first.now.hooksActive,
            configFiles: first.now.configFiles,
            gitFacts,
          }
        : {
            // No one repository's facts are the Project's: git is judged by those of its folder alone, and the hooks and
            // the config files of each repository are kept from writes (hooksAreas takes them from gitFacts).
            ...context,
            runFolder: source.runFolder,
            repositories: facts.map(({ checkouts: own, now }) => ({ checkouts: own, defaultBranch: now.defaultBranch })),
            gitFacts: new Map([...facts.map(({ root, now }) => [root, now] as const), ...gitFacts]),
          },
    )
    const hooksOff = [...facts.map(({ now }) => now), ...needs.git.map((folder) => gitFacts.get(folder) ?? null)].every((each) => each?.hooksActive === false)
    // A variable of the run's git environment counts only when each command surely gets it (ApprovalAt.known): Codex
    // pins them, but an include_only of the owner's drops them from the command's shell (worfy-auto-approve ticket 14).
    const gets = (name: string): string | undefined => (at.known === undefined || at.known.includes(name) ? at.started[name] : undefined)
    const gitSafe = gets('GIT_CONFIG_PARAMETERS') === GIT_CONFIG_PARAMETERS && (hooksOff || gets('GIT_NO_LAZY_FETCH') === '1')
    if (decision.outcome === 'allow' && !gitSafe && decision.rule.split('+').includes(GIT_RULE)) return { outcome: 'park', rule: 'git-without-run-environment', hint: null, targets: decision.targets }
    return decision
  }
}

/** Starts the policy's side of one run; throws when it cannot (the run then goes without a policy). */
export async function openRunApproval(options: RunApprovalOptions): Promise<RunApproval> {
  const facts = await readGitFacts(options.root, readsEnv(options))
  const run = makeRunId((options.now ?? (() => new Date()))(), randomBytes(RUN_ID_SUFFIX_LENGTH / 2).toString('hex'))
  const runTemp = join(runTempsDir(options.dataDir), run)
  await mkdir(runTemp, { recursive: true })
  const environment: Readonly<Record<string, string>> = { TMPDIR: runTemp, ...gitEnvironment(facts.hooksActive) }
  const scratch = join(options.root, '.scratch')
  let wave: string[] = []
  let waveEpic = options.epic
  return {
    run,
    runTemp,
    environment,
    facts,
    setWave: (tickets, epic) => {
      wave = [...tickets]
      waveEpic = epic ?? options.epic
    },
    judge: policyJudge(options, [scratch, runTemp], (checkouts, at) => {
      // shortcut: the Wave's worktrees are found by the branch `<epic>/<NN>`, the default of the Profile's
      // tickets.branch; redo when a Project with another template runs Autopilot with Auto-approval.
      const branches = new Set(wave.map((ticket) => `${waveEpic}/${ticket}`))
      const worktrees = checkouts.filter((checkout) => checkout.branch !== null && branches.has(checkout.branch)).map((checkout) => checkout.path)
      // The folder for temporary files of this process: the one it started with, also another run's.
      return { worktrees, scratch, runTemp: at.started['TMPDIR'] ?? runTemp }
    }),
    close: () => removeTreeAsync(runTemp),
  }
}
