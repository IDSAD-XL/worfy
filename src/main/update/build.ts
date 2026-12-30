// The build of an Update in worfy's own clone (worfy-update ticket 03, ADR-0089 points 3 and 6):
// `<dataRoot>/update/repo`, made once with `git clone` and fetched into after that, then the same
// build as `pnpm install:stable`: `pnpm install --frozen-lockfile` and `pnpm package`
// (buildCommand of scripts/install-stable.mjs). Between them it checks the Electron that `pnpm
// package` packs, as that script does, and downloads it again when its download did not finish
// (ticket 15, electron-binary.ts). The app it leaves is where builtApp of that script
// looks for it. The user's checkout and the folders of their Projects are never touched (ADR-0005),
// nor is the Stable copy: a build that fails leaves the copy that runs as it is.
//
// Trust: the clone's remote is the configured one (UPDATE_REPO or WORFY_UPDATE_REPO), set again
// before each fetch, never a value of GitHub's answer; and the SHA is built only when it is a commit
// of `main` of that remote (`git merge-base --is-ancestor`). So an API address that answers what it
// likes (WORFY_UPDATE_API is read in the packaged app too) can name only a commit of the real `main`.
//
// The steps get worfy's environment without GH_TOKEN and GITHUB_TOKEN: the build runs the scripts of
// the packages of `main`, and those need no token of the user. Their output goes to
// `<update>/build.log`, a new one for each build. One build at a time; an Update that comes during
// a build waits for its end (only the last one that waits is built).
//
// While it builds, the state names the step it runs (ticket 16): main writes it before each spawn
// and sends the change (`onChange`), so a window shows "Installing dependencies" without reading
// the log.
//
// A lighter build (worfy-polish ticket 156, issue #2252): every step runs below normal priority
// (spawnBelowNormal), and `pnpm install` is skipped when the files it depends on are those of the
// last build that was ready and node_modules is there (dependencyHash, the state's `dependencies`).
//
// A full disk (worfy-polish ticket 336): a build that failed removes its `dist` before it writes
// `failed`; an end that cannot be written all the same is kept in memory (setUpdateBuild), and one that
// could not begin is `failed` with its `reason`. A line the log has no room for is dropped, not thrown.
//
// A build that failed is one record of worfy's own log too (worfy-insights ticket 01, src/main/diagnostics/app-log.ts):
// the step, its exit code and the last lines of its output. One that worfy's quit stopped is none.
//
// A build that was cut off (worfy-polish ticket 531): worfy quit, it fell over or the power went during a step. A git
// that was killed leaves its lock files, and every git after it refuses to work, so they are removed before the first
// git step. Only when no step of an earlier build is at work: the state names the process of the step that runs
// (`buildProcess`), and one left running by a worfy that is gone fails the build with the reason. A clone cut off before
// it was one is made again.
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { constants, getPriority, setPriority } from 'node:os'
import { join, resolve } from 'node:path'
import type { AvailableUpdate, UpdateBuildStep, UpdateState } from '../../shared/ipc/update'
import { getVar, type CapturedEnv } from '../agent/env'
import { killTool, toolStart } from '../first-run/checks'
import { removeFile, removeTree, removeTreeAsync } from '../storage/remove'
import { gitEnv } from '../workflow/main-ref'
import { electronBinary, ELECTRON_INSTALL_SCRIPT } from './electron-binary'
import { startedNow, stillRuns } from './left-process'
import { changeUpdateState, readUpdateState, setUpdateBuild } from './state'

type Env = Readonly<Record<string, string | undefined>>
type UpdateBuild = UpdateState['build']

/** The repository Update clones: worfy on GitHub. */
export const UPDATE_REPO = 'https://github.com/IDSAD-XL/worfy.git'

/** The tools a build needs (spec, "Tools"; Settings → Health names the missing ones, ticket 08). */
export const BUILD_TOOLS = ['git', 'node', 'pnpm'] as const

/**
 * How long a git step may run: a clone of worfy over a slow line takes minutes, a fetch or a clone
 * that hangs (a network that stopped answering) would keep the build `building` for ever.
 */
export const GIT_STEP_TIMEOUT_MS = 30 * 60 * 1000

/**
 * The settings of the clone. The first two are of the checkout: the bytes of `main`, whatever the machine's git asks for
 * (Git for Windows defaults to core.autocrlf=true). The repository's own .gitattributes still
 * applies; with core.eol=lf a `text=auto` file comes out as it is in the repository. The last keeps git from starting its
 * file watcher (core.fsmonitor of the person's own config): it stays in the process group of the step that started it,
 * and that step would seem to run for ever (worfy-polish ticket 531).
 */
const CLONE_CONFIG = [
  ['core.autocrlf', 'false'],
  ['core.eol', 'lf'],
  ['core.fsmonitor', 'false'],
] as const

/**
 * The lock files a killed git leaves in `.git` that stop a later step of a build: of the index (checkout, clean), the
 * config (remote set-url, config), HEAD (checkout) and the one ref a build fetches; of a shallow clone, and of the refs in
 * git's newer format, which take the place of the ref's own.
 */
export const CLONE_LOCKS = ['index.lock', 'config.lock', 'HEAD.lock', 'shallow.lock', 'refs/remotes/origin/main.lock', 'reftable/tables.list.lock'] as const

/** How long a build waits for a step of an earlier one to end: a step killed a moment ago is still on its way out. */
const EARLIER_STEP_WAIT_MS = 10_000
const EARLIER_STEP_LOOK_MS = 500

/**
 * `pnpm install` of a build. Without the setting pnpm asks before it makes node_modules anew (another store, or a major
 * pnpm with another layout), and with no terminal to ask in it fails, at every build (worfy-polish ticket 531).
 */
export const INSTALL_ARGS = ['install', '--frozen-lockfile', '--config.confirmModulesPurge=false'] as const

/** The variables no step of a build gets. */
const TOKEN_VARIABLES = new Set(['GH_TOKEN', 'GITHUB_TOKEN'])

/** The repository to clone: WORFY_UPDATE_REPO (tests: a bare repository in a temporary folder), else UPDATE_REPO. */
export function updateRepo(env: Env): string {
  return env.WORFY_UPDATE_REPO || UPDATE_REPO
}

/** The build in place of `pnpm package`: WORFY_UPDATE_BUILD, a `.mjs` that node runs in the clone (tests), else none. */
export function updateBuildOverride(env: Env): string | undefined {
  return env.WORFY_UPDATE_BUILD ? resolve(env.WORFY_UPDATE_BUILD) : undefined
}

export function buildLogFile(dir: string): string {
  return join(dir, 'build.log')
}

/** `env` without GH_TOKEN and GITHUB_TOKEN, in any case of the letters (Windows reads names so). */
export function withoutTokens(env: Env): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (value !== undefined && !TOKEN_VARIABLES.has(name.toUpperCase())) kept[name] = value
  return kept
}

/** The environment of a build: no token, and no variable that would point `git clean` and `git checkout` at another repository than the clone. */
export const buildEnvironment = (env: Env): Record<string, string> => withoutTokens(gitEnv(env))

/** An executable file `name` in a folder of the PATH of `env` (macOS, Linux). */
function onPosixPath(name: string, env: Env): boolean {
  return (getVar(env, 'PATH') ?? '').split(':').some((folder) => {
    if (folder === '') return false
    try {
      const stat = statSync(join(folder, name))
      return stat.isFile() && (stat.mode & 0o111) !== 0
    } catch {
      return false
    }
  })
}

/** The tools of BUILD_TOOLS the PATH of `env` lacks; on Windows found as First run finds them (toolStart). */
export function missingTools(env: Env, platform: NodeJS.Platform = process.platform): string[] {
  return BUILD_TOOLS.filter((tool) => (platform === 'win32' ? toolStart(tool, [], env, platform) === null : !onPosixPath(tool, env)))
}

/**
 * The app the build left in `dist`, as builtApp of scripts/install-stable.mjs finds it, or null.
 * Windows: dist\win-unpacked. Elsewhere: the one folder of dist whose name starts with `mac` and
 * that holds worfy.app.
 */
export function builtApp(dist: string, platform: NodeJS.Platform = process.platform): string | null {
  if (platform === 'win32') {
    const app = join(dist, 'win-unpacked')
    return existsSync(app) ? app : null
  }
  const names = existsSync(dist) ? readdirSync(dist) : []
  const found = names.filter((name) => name.startsWith('mac') && existsSync(join(dist, name, 'worfy.app')))
  return found.length === 1 ? join(dist, found[0] as string, 'worfy.app') : null
}

/** A folder itself, not a link to one. */
function plainFolder(path: string): boolean {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Whether `.git` of the clone is a repository with its remote. A `git clone` killed at its start leaves less, and git
 * would then look for a repository in the folders above the clone.
 */
function wholeRepository(clone: string): boolean {
  const git = join(clone, '.git')
  if (!existsSync(join(git, 'objects')) || !existsSync(join(git, 'refs'))) return false
  try {
    return readFileSync(join(git, 'HEAD'), 'utf8').trim() !== '' && readFileSync(join(git, 'config'), 'utf8').includes('[remote "origin"]')
  } catch (error) {
    // Only a file that is not there says so: one that cannot be read now is no reason to clone again.
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

/**
 * The files of the clone whose bytes decide what `pnpm install` leaves in node_modules: the manifest
 * and the lockfile, the settings pnpm reads, and the postinstall that rebuilds node-pty.
 */
export const DEPENDENCY_FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', 'scripts/postinstall.mjs'] as const

/** The sha256 of DEPENDENCY_FILES in `clone`; a missing file counts too, and differs from an empty one. */
export function dependencyHash(clone: string): string {
  const hash = createHash('sha256')
  for (const name of DEPENDENCY_FILES) {
    const file = join(clone, name)
    const bytes = existsSync(file) ? readFileSync(file) : null
    hash.update(`${name}\0${bytes === null ? 'missing' : bytes.length}\0`)
    if (bytes !== null) hash.update(bytes)
  }
  return hash.digest('hex')
}

/** The priority of a build step: what `nice -n 10` gives on macOS and Linux, BELOW_NORMAL_PRIORITY_CLASS on Windows. */
export const BUILD_PRIORITY = constants.priority.PRIORITY_BELOW_NORMAL

/** The priority calls of node:os (pid 0 is worfy itself); tests pass fakes. */
export interface BuildPriority {
  get(): number
  set(pid: number, priority: number): void
}

const OS_PRIORITY: BuildPriority = { get: () => getPriority(), set: (pid, priority) => setPriority(pid, priority) }

/** How many of the last lines of a failed step worfy's log gets, and the most characters of each. */
const FAILED_LINES = 20
const FAILED_LINE_CHARS = 300

/** The last lines of `file` from byte `from` on; at most the last 64 KB are read, and a file that cannot be read gives none. */
function lastLines(file: string, from: number): string[] {
  let fd: number | undefined
  try {
    fd = openSync(file, 'r')
    const { size } = statSync(file)
    const start = Math.max(from, size - 64 * 1024)
    const bytes = Buffer.alloc(Math.max(0, size - start))
    const read = readSync(fd, bytes, 0, bytes.length, start)
    return bytes
      .toString('utf8', 0, read)
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .slice(-FAILED_LINES)
      .map((line) => line.slice(0, FAILED_LINE_CHARS))
  } catch {
    return []
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * Starts a build step (`start`, the spawn) below normal priority, so a build of several minutes
 * leaves the machine to the user (issue #2252). `problem` says why the priority could not be
 * lowered; the step runs all the same.
 *
 * - macOS, Linux: the step is lowered right after its spawn returns, which is once its program was
 *   exec'd: node (pnpm) takes tens of milliseconds to start before it can spawn a process of its own,
 *   and that process inherits the nice value.
 * - Windows: worfy lowers its own priority class for the spawn and gives the one it had back right
 *   after, so the step is born BELOW_NORMAL: a `.cmd` (pnpm) runs under cmd.exe, which could start
 *   node before a call on its pid came. A process of a BELOW_NORMAL class gives that class to the
 *   processes it starts.
 */
export function spawnBelowNormal(start: () => ChildProcess, priority: BuildPriority, platform: NodeJS.Platform): { child: ChildProcess; problem: string | null } {
  if (platform === 'win32') {
    let before: number
    try {
      before = priority.get()
      priority.set(0, BUILD_PRIORITY)
    } catch (error) {
      return { child: start(), problem: why(error) }
    }
    try {
      return { child: start(), problem: null }
    } finally {
      try {
        priority.set(0, before)
      } catch (error) {
        console.error('[update] the priority of worfy could not be given back after the spawn of a build step', error)
      }
    }
  }
  const child = start()
  if (child.pid === undefined) return { child, problem: null }
  try {
    priority.set(child.pid, BUILD_PRIORITY)
    return { child, problem: null }
  } catch (error) {
    // ESRCH: the step has ended already (a git step can, before this call), and takes no CPU any more.
    return { child, problem: (error as { info?: { code?: unknown } } | null)?.info?.code === 'ESRCH' ? null : why(error) }
  }
}

export interface UpdateBuilderOptions {
  /** `<dataRoot>/update`: the clone is `repo` in it, the log `build.log`. */
  dir: string
  /** The repository to clone and fetch from (updateRepo). */
  repo: string
  /** A `.mjs` that node runs in the clone in place of `pnpm package` (updateBuildOverride). */
  build?: string | undefined
  /**
   * worfy's environment for the steps, asked for anew before each build (the login shell's in the
   * app: a pnpm installed since the last build is found). The tokens are dropped from it. With
   * `from: 'fallback'`, `error` says why the login shell was not read and a minimal environment
   * came instead; it goes to build.log. Any other `from` is a full environment, whose `error` is
   * only a note (Windows: Git Bash not found) and is not written.
   */
  env: () => Promise<{ env: Env; error: string | null; from: CapturedEnv['from'] }>
  /** How long a git step may run (GIT_STEP_TIMEOUT_MS). */
  gitTimeoutMs?: number
  /** How long a build waits for a step an earlier worfy left at work (EARLIER_STEP_WAIT_MS). */
  earlierStepWaitMs?: number
  stateFile: () => string
  /** Hears each change of the build in the state file: its start, each step (ticket 16) and its end. */
  onChange?: () => void
  platform?: NodeJS.Platform
  /** The clock of the build's times (`startedAt`, `stepStartedAt`); tests give their own. */
  now?: () => Date
  /** The priority calls of the steps (spawnBelowNormal); those of node:os without it. */
  priority?: BuildPriority
}

/** What the service of src/main/ipc/update.ts needs of a builder; tests pass a fake. */
export interface UpdateBuilds {
  /** Throws when the build cannot begin (a full disk) and the one that is ready stays. */
  install(update: AvailableUpdate): void
  readonly building: boolean
  /** A build the state file says runs, while none does (worfy quit during it), is idle again. */
  recover(): void
  /** Ends the step that runs; nothing is built after it. */
  stop(): void
  readonly logFile: string
}

export class UpdateBuilder implements UpdateBuilds {
  private current: { sha: string; done: Promise<void> } | null = null
  private waiting: AvailableUpdate | null = null
  private child: ChildProcess | null = null
  private stopped = false
  /** The state of the build that runs, which each step writes again with its own fields. */
  private progress: UpdateBuild | null = null
  /** Why the last build did not begin, when that left another one ready. */
  private notBegun: Error | null = null
  /** The command that ran last: where its output begins in build.log, and how it ended (`none`: it did not run to an end). */
  private last = { from: 0, exit: 'none' }
  /**
   * No step of an earlier worfy's build is at work in the clone, so far as this build knows: none is written down, or
   * earlierStep() saw it end. Until then nothing in the clone is changed, and what is written down stays for the next build.
   */
  private cloneIsFree = false

  constructor(private readonly options: UpdateBuilderOptions) {}

  get building(): boolean {
    return this.current !== null
  }

  get logFile(): string {
    return buildLogFile(this.options.dir)
  }

  /** Builds `update`, or, while a build runs, after it; the SHA that builds now is not asked again. */
  install(update: AvailableUpdate): void {
    if (this.stopped) return
    if (this.current !== null) {
      if (this.current.sha !== update.sha) this.waiting = update
      return
    }
    this.begin(update)
    if (this.notBegun !== null) throw this.notBegun
  }

  /** Resolves when no build runs and none waits. */
  async settled(): Promise<void> {
    while (this.current !== null) await this.current.done
  }

  recover(): void {
    if (this.current !== null) return
    try {
      if (readUpdateState(this.options.stateFile()).build.phase !== 'building') return
      const unwritten = setUpdateBuild({ phase: 'idle' }, this.options.stateFile())
      if (unwritten !== null) throw unwritten
    } catch (error) {
      console.error('[update] the build state could not be reset in the file', error)
    }
  }

  stop(): void {
    this.stopped = true
    this.waiting = null
    const child = this.child
    if (child !== null) this.kill(child)
  }

  /**
   * Ends a step with everything it started: `pnpm package` runs electron-builder under it, which
   * would go on writing the clone after worfy quit, under the next build. Off Windows the step leads
   * a process group of its own (spawned `detached`), and the whole group gets SIGKILL; on Windows
   * taskkill /T ends the tree (killTool).
   */
  private kill(child: ChildProcess): void {
    if (this.platform === 'win32') return killTool(child, this.platform, process.env)
    try {
      if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
    } catch {
      // The group is gone already, or the step never started.
      child.kill('SIGKILL')
    }
  }

  private get platform(): NodeJS.Platform {
    return this.options.platform ?? process.platform
  }

  private begin(update: AvailableUpdate): void {
    this.current = {
      sha: update.sha,
      done: this.run(update)
        .catch((error: unknown) => console.error(`[update] the build of ${update.sha} failed`, error))
        .finally(() => {
          this.current = null
          this.progress = null
          const next = this.waiting
          this.waiting = null
          if (next !== null && !this.stopped) this.begin(next)
        }),
    }
  }

  /** One build from its first write to its last. It runs up to its first wait at once, so the caller's snapshot says `building`. */
  private async run(update: AvailableUpdate): Promise<void> {
    const { sha, version } = update
    const log = this.logFile
    const startedAt = this.now().toISOString()
    const progress: UpdateBuild = { phase: 'building', sha, version, startedAt }
    this.progress = progress
    this.notBegun = null
    this.last = { from: 0, exit: 'none' }
    this.cloneIsFree = readUpdateState(this.options.stateFile()).buildProcess === undefined
    let begun = false
    let end: UpdateBuild
    try {
      mkdirSync(this.options.dir, { recursive: true })
      writeFileSync(log, `worfy Update ${version} (${sha}), ${startedAt}\n`)
      this.write(progress)
      begun = true
      end = await this.build(update)
      if (end.phase === 'failed' && !this.stopped) this.logFailure()
    } catch (error) {
      // A step that threw (the login shell's environment did not come, the state could not be
      // written) fails the build all the same: the state never stays `building`.
      console.error(`[update] the build of ${sha} failed`, error)
      // The state names another build still, so this one did not begin.
      if (readUpdateState(this.options.stateFile()).build.phase === 'ready') {
        this.notBegun = new Error(why(error), { cause: error })
        return
      }
      end = { phase: 'failed', sha, version, ...(begun ? { log } : {}), reason: why(error) }
      if (!begun) {
        // The windows hear the start too, so that a second press is seen to fail again. The end waits
        // for the answer to that press, which would else come after it and bring `building` back.
        this.finish(progress)
        await new Promise((resolveTurn) => setImmediate(resolveTurn))
      }
    }
    // Stopped at quit: left `building`, and recover() makes it idle at the next start, so the
    // SHA is built again by itself rather than counted as failed.
    if (this.stopped) return
    // Its steps have ended; a build that was stopped leaves the last one's process for the next to look at, and so does one
    // that ended before it knew whether the step of an earlier build had.
    if (this.cloneIsFree) this.keepProcess(null)
    // The room its app took goes first: the state needs some.
    if (end.phase === 'failed' && this.cloneIsFree) {
      await removeTreeAsync(join(this.options.dir, 'repo', 'dist')).catch((error: unknown) => console.error('[update] the dist of the failed build could not be removed', error))
      if (this.stopped) return
    }
    this.finish(end)
  }

  private now(): Date {
    return this.options.now?.() ?? new Date()
  }

  /**
   * Writes the step the build begins and sends the change (ticket 16). Main knows the step by the
   * spawn it is about to make, never by the log. `electron` makes the count 4.
   */
  private stepTo(step: UpdateBuildStep): void {
    const was = this.progress
    if (this.stopped || was === null) return
    const steps = step === 'electron' || was.steps === 4 ? 4 : 3
    this.progress = { ...was, step, stepStartedAt: this.now().toISOString(), steps }
    this.write(this.progress)
  }

  private write(build: UpdateBuild): void {
    changeUpdateState((state) => ({ ...state, build }), this.options.stateFile())
    this.changed()
  }

  /** Writes how the build stands, whatever the disk: a write that fails keeps it in memory, a failure with the reason. */
  private finish(build: UpdateBuild): void {
    const file = this.options.stateFile()
    const unwritten = setUpdateBuild(build, file)
    if (unwritten !== null) {
      console.error(`[update] the build (${build.phase}) could not be written into ${file}`, unwritten)
      if (build.phase === 'failed' && build.reason === undefined) setUpdateBuild({ ...build, reason: why(unwritten) }, file)
    }
    this.changed()
  }

  /** Adds `text` to the log; a line it has no room for is dropped. */
  private note(text: string): void {
    try {
      appendFileSync(this.logFile, `${text}\n`)
    } catch (error) {
      console.error('[update] a line of build.log could not be written', error)
    }
  }

  /** One record of worfy's log for a build that failed: main's name of the step, the exit code of its last command and its last lines. */
  private logFailure(): void {
    const { from, exit } = this.last
    console.error([`[update] build failed: ${this.progress?.step ?? 'start'}, exit ${exit}`, ...lastLines(this.logFile, from)].join('\n'))
  }

  private changed(): void {
    try {
      this.options.onChange?.()
    } catch (error) {
      console.error('[update] the change of the build could not be sent', error)
    }
  }

  /** The steps of one build; answers the build state to write. */
  private async build(update: AvailableUpdate): Promise<UpdateBuild> {
    const { dir, repo, build } = this.options
    const log = this.logFile
    const note = (text: string): void => this.note(text)
    const failed = (extra: Partial<UpdateBuild> = {}): UpdateBuild => ({ phase: 'failed', sha: update.sha, version: update.version, log, ...extra })
    const clone = join(dir, 'repo')
    // Before anything that can fail the build: how it ends depends on the answer (run).
    const earlier = await this.earlierStep()
    if (this.stopped) return failed()
    if (earlier !== null) {
      const reason = `a build that worfy left behind is still at work (process ${earlier}): try again once it has ended`
      note(`${reason}. Nothing was changed in ${clone}.`)
      return failed({ reason })
    }
    this.cloneIsFree = true

    const captured = await this.options.env()
    if (captured.from === 'fallback' && captured.error !== null) note(`The environment of the login shell was not read; the build runs with a minimal one: ${captured.error}`)
    const env = buildEnvironment(captured.env)

    const missing = missingTools(env, this.platform)
    if (missing.length > 0) {
      note(`Updates need git, node and pnpm: ${missing.join(', ')} not found on the PATH. Nothing was run.`)
      return failed({ missing })
    }

    const step = (tool: string, args: readonly string[], cwd = clone): Promise<boolean> => this.step(tool, args, cwd, env, log)
    this.stepTo('fetch')
    this.removeLocks(clone)
    if (existsSync(join(clone, '.git')) && wholeRepository(clone)) {
      // The remote and the settings of the clone are the configured ones, whatever the clone had.
      if (!(await step('git', ['remote', 'set-url', 'origin', repo]))) return failed()
      for (const [key, value] of CLONE_CONFIG) if (!(await step('git', ['config', key, value]))) return failed()
      // No tags: the build reads none, and the lock a killed git left on one would fail every fetch.
      if (!(await step('git', ['fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main']))) return failed()
    } else {
      // A clone that did not finish leaves a folder without a whole .git, and git clone refuses a folder with files.
      if (existsSync(clone)) removeTree(clone)
      // `-c` of git clone is written into the new clone's config and applies to its first checkout too.
      const config = CLONE_CONFIG.flatMap(([key, value]) => ['-c', `${key}=${value}`])
      if (!(await step('git', ['clone', ...config, '--', repo, clone], dir))) return failed()
    }
    if (this.stopped) return failed()
    if (!(await step('git', ['merge-base', '--is-ancestor', update.sha, 'refs/remotes/origin/main']))) {
      note(`Refused: ${update.sha} is not a commit of main of ${repo}. Nothing was built.`)
      return failed()
    }
    const checkout: [string, string[]][] = [
      ['git', ['checkout', '--force', '--detach', update.sha]],
      ['git', ['clean', '-fdx', '-e', 'node_modules']],
    ]
    for (const [tool, args] of checkout) {
      if (this.stopped || !(await step(tool, args))) return failed()
    }
    this.stepTo('install')
    const dependencies = dependencyHash(clone)
    if (readUpdateState(this.options.stateFile()).dependencies?.hash === dependencies && existsSync(join(clone, 'node_modules'))) {
      note('\npnpm install skipped: package.json, pnpm-lock.yaml and the pnpm settings are those of the last build that was ready.')
    } else {
      // node_modules is no longer the one the hash names once the install begins: one that stops
      // half way is installed again by the next build.
      this.keepDependencies(null)
      if (this.stopped || !(await step('pnpm', INSTALL_ARGS))) return failed()
    }
    if (this.stopped || !(await this.electronReady(clone, step, note))) return failed()
    this.stepTo('package')
    if (this.stopped || !(await (build === undefined ? step('pnpm', ['package']) : step('node', [build])))) return failed()
    const appPath = builtApp(join(clone, 'dist'), this.platform)
    if (appPath === null) {
      note(this.platform === 'win32' ? 'Expected dist\\win-unpacked after the build, and it is not there.' : 'Expected exactly one dist/mac*/worfy.app after the build.')
      return failed()
    }
    try {
      this.keepDependencies(dependencies)
    } catch (error) {
      // The build is ready without it; the next one installs the dependencies again.
      console.error('[update] the hash of the dependencies could not be kept', error)
    }
    note('Ready.')
    return { phase: 'ready', sha: update.sha, version: update.version, appPath, log }
  }

  /** The pid of a step that an earlier worfy's build left at work and that does not end in a moment, or null. */
  private async earlierStep(): Promise<number | null> {
    const left = readUpdateState(this.options.stateFile()).buildProcess
    if (left === undefined) return null
    const deadline = Date.now() + (this.options.earlierStepWaitMs ?? EARLIER_STEP_WAIT_MS)
    while (await stillRuns(left, this.platform)) {
      if (this.stopped || Date.now() >= deadline) return left.pid
      await new Promise((resolveWait) => setTimeout(resolveWait, EARLIER_STEP_LOOK_MS))
    }
    return null
  }

  /** Removes the locks a killed git left in the clone (CLONE_LOCKS); no step of any build runs now. */
  private removeLocks(clone: string): void {
    const git = join(clone, '.git')
    // A link in place of either leads out of worfy's own clone.
    if (!plainFolder(clone) || !plainFolder(git)) return
    for (const name of CLONE_LOCKS) {
      const lock = join(git, name)
      if (!existsSync(lock)) continue
      try {
        removeFile(lock)
        this.note(`${lock} was left by a git that was stopped, and is removed`)
      } catch (error) {
        this.note(`${lock} was left by a git that was stopped, and could not be removed: ${why(error)}`)
      }
    }
  }

  /** Writes the process of the step that runs, for the next worfy when this one goes before the step ends; null drops it. */
  private keepProcess(pid: number | null): void {
    try {
      changeUpdateState((state) => {
        const next = { ...state }
        delete next.buildProcess
        return pid === null ? next : { ...next, buildProcess: startedNow(pid) }
      }, this.options.stateFile())
    } catch (error) {
      console.error('[update] the process of a build step could not be written', error)
    }
  }

  /** Writes the hash of the dependencies the clone's node_modules holds, or drops it (null). */
  private keepDependencies(hash: string | null): void {
    changeUpdateState((state) => {
      const next = { ...state }
      delete next.dependencies
      return hash === null ? next : { ...next, dependencies: { hash } }
    }, this.options.stateFile())
  }

  /**
   * Whether the Electron that `pnpm package` packs is in the clone (worfy-update ticket 15). A download
   * that did not finish is not run again by `pnpm install` ("Already up to date"), nor removed by
   * `git clean -e node_modules`: the build runs node_modules/electron/install.js as a step of its
   * own, the command scripts/install-stable.mjs names in its refusal, and looks again.
   */
  private async electronReady(clone: string, step: (tool: string, args: readonly string[]) => Promise<boolean>, note: (text: string) => void): Promise<boolean> {
    const electron = join(clone, 'node_modules', 'electron')
    const found = electronBinary(this.platform, clone)
    if (found === 'ok') return true
    if (found === 'no-package') {
      note(`${electron} is not there after pnpm install: there is no Electron to build with. Nothing was built.`)
      return false
    }
    note(`The Electron that pnpm package packs is not in ${join(electron, 'dist')}: its download after pnpm install did not finish. It is downloaded again.`)
    this.stepTo('electron')
    if (!(await step('node', [ELECTRON_INSTALL_SCRIPT]))) return false
    if (electronBinary(this.platform, clone) === 'ok') return true
    note(`${ELECTRON_INSTALL_SCRIPT} ended, and the Electron is still not in ${join(electron, 'dist')}. Nothing was built.`)
    return false
  }

  /**
   * Runs one step with its output into the log; answers whether it exited 0. None starts after
   * stop(). A git step that runs past its limit is ended and fails.
   */
  private step(tool: string, args: readonly string[], cwd: string, env: Env, log: string): Promise<boolean> {
    if (this.stopped) return Promise.resolve(false)
    const start = toolStart(tool, args, env, this.platform)
    this.last = { from: statSync(log, { throwIfNoEntry: false })?.size ?? 0, exit: 'none' }
    this.note(`\n$ ${[tool, ...args].join(' ')}`)
    if (start === null) {
      this.note(`${tool} not found`)
      return Promise.resolve(false)
    }
    const fd = openSync(log, 'a')
    return new Promise((resolveStep) => {
      let child: ChildProcess
      try {
        // detached off Windows: a process group of its own, for kill(). The step is awaited to its
        // end, so it is not unref'd; at quit stop() ends it.
        const started = spawnBelowNormal(
          () => spawn(start.file, start.args, { cwd, env: env as NodeJS.ProcessEnv, stdio: ['ignore', fd, fd], windowsHide: true, shell: start.shell, detached: this.platform !== 'win32' }),
          this.options.priority ?? OS_PRIORITY,
          this.platform,
        )
        child = started.child
        if (started.problem !== null) this.note(`could not lower the priority of ${tool}: ${started.problem}`)
      } catch (error) {
        closeSync(fd)
        this.note(`could not start ${tool}: ${why(error)}`)
        resolveStep(false)
        return
      }
      this.child = child
      if (child.pid !== undefined) this.keepProcess(child.pid)
      let failure: Error | null = null
      let timedOut = false
      const limit = this.options.gitTimeoutMs ?? GIT_STEP_TIMEOUT_MS
      const timer =
        tool === 'git'
          ? setTimeout(() => {
              timedOut = true
              this.kill(child)
            }, limit)
          : undefined
      child.once('error', (error) => {
        failure = error
      })
      // 'close' comes after 'error' too, when the process did not start.
      child.once('close', (code, signal) => {
        clearTimeout(timer)
        this.child = null
        closeSync(fd)
        if (failure === null) this.last.exit = String(code ?? signal ?? 'none')
        if (timedOut) this.note(`${tool} did not end within ${limit % 60_000 === 0 ? `${limit / 60_000} min` : `${limit / 1000} s`} and was stopped`)
        else if (failure !== null) this.note(`could not start ${tool}: ${failure.message}`)
        else if (code !== 0) this.note(`${tool} exited with ${code ?? signal ?? 'nothing'}`)
        resolveStep(!timedOut && failure === null && code === 0)
      })
    })
  }
}
