// The process of a Check copy (worfy-guided-acceptance ticket 06): the same program started once more, over a folder of its
// own (check-copy-folder.ts) and in an environment written from nothing (check-copy-env.ts). Here it is started, talked to,
// and ended with everything it left.
//
// The copy leads a process group of its own outside Windows, so killTree (src/main/workflow/profile.ts) ends it with its
// helpers. Three things end one: this worfy, when it needs it no more; the copy itself, when the person closes its window or
// when it sees that this worfy is gone (check-copy-side.ts); and, after a crash of both, the next start of worfy
// (sweepCheckCopies). A process is taken for a left copy only when its command line is this program with the mark of the
// folder: a pid in a file could belong to another program by then.
import { randomBytes } from 'node:crypto'
import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import { checkAnswerFileSchema, checkAskFileSchema, type CheckAnswer, type CheckAsk } from '../../shared/ipc/check-copy'
import { findOnPath, powershellScriptCommand } from '../agent/env'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { removeFile, removeTree, removeTreeAsync } from '../storage/remove'
import { withoutHome } from '../storage/without-home'
import { killTree, type KilledChild } from '../workflow/profile'
import { checkCopyEnv } from './check-copy-env'
import { CHECK_COPIES, copyFolder, copyGit, layOut, makeRepository, type CopyData, type CopyFolder, type CopyGit, type LaidOut } from './check-copy-folder'

/** The argument that names the folder of a copy in its command line; the program itself reads it nowhere. */
export const copyArgument = (id: string): string => `--worfy-check-copy=${id}`

/**
 * The arguments of a copy of its own. macOS keeps the windows of a program by its name, in the account of the person, and a
 * copy has the name of the real worfy: left to itself it would open that one's windows, and after a kill the real one would ask at its
 * next start whether to open the copy's. The argument is for this process alone.
 */
export const copyArguments = (id: string, platform: NodeJS.Platform): string[] => [copyArgument(id), ...(platform === 'darwin' ? ['-ApplePersistenceIgnoreState', 'YES'] : [])]

/** How long the copy has to show its check, from its start. */
export const SHOWN_WITHIN_MS = 60_000
/** Two looks that far apart: the computer slept between them, and the copy with it. That time does not count. */
const SLEPT_MS = 5_000
/** How often each side looks at the file of the other. */
export const TALK_POLL_MS = 250
/** How long a copy has to leave by itself, and then its killed processes to go. */
const LEAVES_WITHIN_MS = 3_000
const GONE_WITHIN_MS = 5_000

/** What the copy is started with, and what the system says of its processes; tests hand their own. */
export interface CopySystem {
  platform: NodeJS.Platform
  execPath: string
  /** What stands before the mark in the arguments: the app's folder for a worfy that is not packaged. */
  args: readonly string[]
  git: CopyGit
  spawn: (file: string, args: readonly string[], options: SpawnOptions) => ChildProcess
  kill: (child: KilledChild) => void
  /** The command lines of the running processes, `<pid> <command line>` in a line. */
  processes: () => Promise<string>
  /** Whether the process is still there. */
  alive: (pid: number) => boolean
  now: () => number
}

const run = (file: string, args: readonly string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    // The command lines of a whole computer: more than the megabyte execFile takes by itself.
    execFile(file, [...args], { timeout: 30_000, windowsHide: true, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => (error === null ? resolve(stdout) : reject(error)))
  })

export const PROCESS_LINES_SCRIPT = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'

/** Each process with its command line: `ps` on macOS and Linux, Win32_Process through Windows PowerShell on Windows. */
export function processLines(platform: NodeJS.Platform, systemRoot: string | undefined, start = run): Promise<string> {
  // ww: whole command lines, whatever the width of a terminal.
  if (platform !== 'win32') return start('ps', ['-axwwo', 'pid=,command='])
  const { file, args } = powershellScriptCommand(systemRoot, PROCESS_LINES_SCRIPT)
  return start(file, args)
}

/** Whether a process with this number is there, whoever's it is. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it is there, and somebody else's.
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

export const appSystem = (): CopySystem => ({
  platform: process.platform,
  execPath: process.execPath,
  args: app.isPackaged ? [] : [app.getAppPath()],
  git: copyGit,
  spawn: (file, args, options) => spawn(file, args, options),
  kill: (child) => killTree(child),
  processes: () => processLines(process.platform, process.env['SystemRoot']),
  alive: isAlive,
  now: Date.now,
})

const waitFor = async (done: () => boolean, within: number): Promise<boolean> => {
  for (let waited = 0; !done(); waited += 50) {
    if (waited >= within) return false
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return true
}

/** The folder of a copy with everything in it; one the system holds on to stays for the next sweep. */
async function removeFolder(root: string): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    try {
      await removeTreeAsync(root)
      return
    } catch {
      // A helper of the copy writes its last file, or Windows still holds one open.
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }
  console.warn('worfy: the folder of a check copy could not be removed; the next start removes it')
}

/** The last lines a copy wrote to stderr, without the paths of this computer: what the person reads when it did not start. */
export function lastLines(stderr: string, homes: readonly string[]): string {
  // encodeURI: a path in an address, as the engine of the window writes it.
  const text = homes.flatMap((home) => [home, encodeURI(home.replaceAll('\\', '/'))]).reduce(withoutHome, stderr)
  const lines = text.split(/\r?\n/u).map((line) => line.trimEnd()).filter((line) => line !== '')
  return lines.slice(-20).join('\n').slice(-900)
}

export interface CopyEvents {
  /** The copy said something. Each `seq` comes once. */
  onSaid: (said: { seq: number; answer: CheckAnswer }) => void
  /** The process ended without being asked to. `closed`: the person closed its window. */
  onGone: (how: { closed: boolean; stderr: string }) => void
  /** The check was not shown in time. */
  onLate: (stderr: string) => void
}

export interface StartInput extends CopyEvents {
  /** The data folder of the Project whose check it is. */
  projectDataDir: string
  data: CopyData
}

const STDERR_KEPT = 64 * 1024
/** More than a window of a large screen takes. */
const PICTURE_MAX_BYTES = 50 * 1024 * 1024
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex')

/** One copy that runs, for one check: the next check gets its own, over made-up data nobody has used. */
export class CheckCopy {
  private seq = 0
  private stderr = ''
  private front = 0
  /** How long it has been waited for by the last look, `at`; null once it has said anything. */
  private waited: { at: number; ms: number } | null
  private ending: Promise<void> | null = null
  private gone = false
  private readonly timer: NodeJS.Timeout

  private constructor(
    readonly folder: CopyFolder,
    private ask: CheckAsk,
    private readonly child: ChildProcess,
    private readonly events: CopyEvents,
    private readonly system: CopySystem,
  ) {
    child.stderr?.setEncoding('utf8').on('data', (text: string) => (this.stderr = (this.stderr + text).slice(-STDERR_KEPT)))
    child.on('error', () => this.left(false))
    // `close`, not `exit`: the last lines of stderr are read by then.
    child.on('close', (code) => this.left(code === 0))
    this.waited = { at: system.now(), ms: 0 }
    this.timer = setInterval(() => this.look(), TALK_POLL_MS)
  }

  /** Lays the folder out and starts the copy in it, with `first` to show. A failure leaves no folder. */
  static async start(input: StartInput, first: (laid: LaidOut) => CheckAsk, system: CopySystem = appSystem()): Promise<CheckCopy> {
    const id = randomBytes(6).toString('hex')
    const root = join(input.projectDataDir, CHECK_COPIES, id)
    mkdirSync(root, { recursive: true, mode: 0o700 })
    try {
      const folder = copyFolder(realpathSync(root))
      const laid = await layOut(folder, input.data, system.now())
      const git = findOnPath('git', process.env)
      const env = checkCopyEnv({ platform: system.platform, parent: process.env, user: userInfo().username, tmp: tmpdir(), folder, gitDir: git === null ? null : dirname(git), packaged: app.isPackaged, script: laid.script })
      await makeRepository(folder, env, system.git)
      const ask = first(laid)
      writeAsk(folder, { front: 0, ask })
      const child = system.spawn(system.execPath, [...system.args, ...copyArguments(id, system.platform)], {
        cwd: folder.root,
        env,
        stdio: ['ignore', 'ignore', 'pipe'],
        // The leader of a group killTree ends; on Windows it would open a console, and there killTree walks the tree.
        detached: system.platform !== 'win32',
        // Hidden, Windows would hide the window of the check too.
        windowsHide: false,
      })
      return new CheckCopy(folder, ask, child, input, system)
    } catch (error) {
      await removeFolder(root)
      throw error
    }
  }

  /** Whether it can be asked for anything. */
  get running(): boolean {
    return !this.gone && this.ending === null
  }

  /** Says why its answer was not taken: the check stands, with the words in it. */
  refuse(refused: NonNullable<CheckAsk['refused']>): void {
    this.tell(this.front, { ...this.ask, refused })
  }

  /** Brings its window to the front; nothing in the window changes. */
  toFront(): void {
    this.tell(this.front + 1, this.ask)
  }

  /** The picture of its window the last answer names, once: the file goes. Null when there is none, or it is no PNG. */
  takePicture(): Buffer | null {
    const file = this.folder.picture
    try {
      const found = lstatSync(file)
      const png = found.isFile() && found.size <= PICTURE_MAX_BYTES ? readFileSync(file) : null
      if (!found.isDirectory()) removeFile(file)
      return png?.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) === true ? png : null
    } catch {
      return null
    }
  }

  /** Ends the copy: it leaves by itself, or is killed; then its folder goes. */
  end(): Promise<void> {
    this.ending ??= this.leave()
    return this.ending
  }

  /** For the quit of this worfy, which waits for nothing: what is left then, the next start removes. */
  endNow(): void {
    this.ending ??= Promise.resolve()
    clearInterval(this.timer)
    if (!this.gone) this.system.kill(this.child)
    try {
      removeTree(this.folder.root)
    } catch {
      // The killed process still holds a file of it.
    }
  }

  private tell(front: number, ask: CheckAsk): void {
    if (!this.running) return
    writeAsk(this.folder, { front, ask })
    this.front = front
    this.ask = ask
  }

  private async leave(): Promise<void> {
    if (!this.gone) {
      try {
        writeAsk(this.folder, { front: this.front, ask: null })
        await waitFor(() => this.gone, LEAVES_WITHIN_MS)
      } catch {
        // Without its folder the copy leaves too, and is killed when it does not.
      }
    }
    if (!this.gone) {
      this.system.kill(this.child)
      await waitFor(() => this.gone, GONE_WITHIN_MS)
    }
    clearInterval(this.timer)
    await removeFolder(this.folder.root)
  }

  private left(closed: boolean): void {
    if (this.gone) return
    this.gone = true
    if (this.ending !== null) return
    // The last thing it said may lie in the file still.
    this.look()
    clearInterval(this.timer)
    if (this.ending !== null) return
    this.events.onGone({ closed, stderr: this.lines() })
  }

  private look(): void {
    if (this.ending !== null) return
    // A file the copy could not have written is set aside, and the check then ends by its time.
    let said
    try {
      said = readJsonFile(this.folder.answer, checkAnswerFileSchema)
    } catch {
      // Windows holds it for a moment, as the copy writes it: the next look reads it.
    }
    if (said !== undefined && said.seq > this.seq) {
      this.seq = said.seq
      this.waited = null
      this.events.onSaid(said)
      return
    }
    if (this.waited === null || this.gone) return
    const now = this.system.now()
    const since = now - this.waited.at
    this.waited = { at: now, ms: this.waited.ms + (since < SLEPT_MS ? since : 0) }
    if (this.waited.ms < SHOWN_WITHIN_MS) return
    this.waited = null
    this.events.onLate(this.lines())
  }

  private lines(): string {
    return lastLines(this.stderr, [this.folder.root, homedir()])
  }
}

function writeAsk(folder: CopyFolder, said: { front: number; ask: CheckAsk | null }): void {
  writeJsonFile(folder.ask, checkAskFileSchema, { version: 1, parent: process.pid, ...said })
}

/** The pids in `listing` that are the program `execPath` with the mark of one of `ids`. */
export function leftCopies(listing: string, execPath: string, ids: readonly string[]): number[] {
  return listing.split(/\r?\n/u).flatMap((line) => {
    const [, pid, command = ''] = /^\s*(\d+)\s+(.*)$/u.exec(line) ?? []
    const program = command.replace(/^"/u, '')
    const ours = program.toLowerCase().startsWith(execPath.toLowerCase()) && /^"?(?:\s|$)/u.test(program.slice(execPath.length))
    const words = command.split(/[\s"]+/u)
    return ours && ids.some((id) => words.includes(copyArgument(id))) ? [Number(pid)] : []
  })
}

const childOf = (pid: number): KilledChild => ({
  pid,
  exitCode: null,
  signalCode: null,
  kill: (signal) => {
    try {
      return process.kill(pid, signal)
    } catch {
      return false
    }
  },
})

/**
 * Ends the copies an earlier worfy left in these data folders of Projects, and removes their folders. Called at the start of
 * worfy, before it has a copy of its own: what lies there then is left. Without a listing of the processes the folders stay:
 * one could still be in use.
 */
export async function sweepCheckCopies(projectDataDirs: readonly string[], system: CopySystem = appSystem()): Promise<void> {
  const swept = projectDataDirs.flatMap((dir) => {
    try {
      return readdirSync(join(dir, CHECK_COPIES)).map((id) => ({ id, root: join(dir, CHECK_COPIES, id) }))
    } catch {
      return []
    }
  })
  if (swept.length === 0) return
  let pids: number[]
  try {
    pids = leftCopies(await system.processes(), system.execPath, swept.map(({ id }) => id))
  } catch {
    console.warn('worfy: a check copy of an earlier start is left, and the running processes could not be listed; the next start looks again')
    return
  }
  for (const pid of pids) system.kill(childOf(pid))
  if (!(await waitFor(() => !pids.some((pid) => system.alive(pid)), GONE_WITHIN_MS))) return
  for (const { root } of swept) await removeFolder(root)
}
