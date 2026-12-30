// Reads the Project's Profile: the list of MCP servers its agents may use (ADR-0021), the list of
// the user's plugins and skills its Sessions get (ADR-0084, `readSkillsAllowlist`), the Profile
// folder that holds the Project's private skills (ADR-0102, `readProfileFolder`), the GitHub
// account worfy's own gh calls go with (ADR-0020, worfy-week ticket 01) and the Pipeline with what
// the Stage of a Ticket is computed from (ADR-0067, `readPipelineProfile`).
//
// The Profile lives outside the repository — `<claude home>/profiles/<name>/profile.json` with the
// old Harness, `<Harness home>/projects/<name>/` with the plugin — and its only reader is the
// Harness's `bin/profile -C <root> --field <a.b>` (src/main/harness/locate.ts says which; the
// plugin's script gets HARNESS_HOME): exit code 0 prints the
// field (JSON for an array, the bare string for a string, the bare word `null` for a null), 3 means
// the folder is in no registered project, 4 means the field is absent. For a field — the MCP list,
// the GitHub account — every way of not getting a value (those codes, a missing script, a failed
// run, output of the wrong shape) falls back to what worfy did without a Profile (the default MCP
// list; gh with the login shell's own account), and the reason goes to the log. Where the workflow
// lives (`readResolvedProfile`, below) is the exception: a call that failed is told from a folder
// with no Profile, and the workflow readers show its reason instead of guessing (worfy-harness
// ticket 37).
//
// Nothing here writes: the script runs with the Project as cwd and only reads.
import { execFile, spawn, type ChildProcess, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from 'node:child_process'
import { constants, existsSync } from 'node:fs'
import { access, open, stat, type FileHandle } from 'node:fs/promises'
import { basename, delimiter, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { DEFAULT_PIPELINE, pipelineSchema, type PipelineStage } from '../../shared/workflow/pipeline'
import type { DocHeadings } from '../../shared/workflow/doc-headings'
import { DEFAULT_MCP_SERVERS } from '../../shared/workflow/mcp-servers'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { isAbsolutePath, isWindowsAbsolutePath } from '../../shared/paths'
import { harnessHomes, locateHarness, profileRegistryFiles, scriptEnv } from '../harness/locate'
import type { HarnessScriptEnv } from '../harness/script-env'

/** The script's environment, for example the login shell's from src/main/agent/env.ts. */
export type ProfileEnv = HarnessScriptEnv

/** The Profile field with the list of MCP server names. */
export const MCP_ALLOWED_FIELD = 'mcp.allowed'

/** The default list of MCP servers (ADR-0021); it lives in shared, where the screens that show the list read it too. */
export { DEFAULT_MCP_SERVERS }

/** What one run of `bin/profile` ended with. */
export interface ProfileRun {
  /** The exit code; null when the process ended without one: killed at its time limit, or by `signal`. */
  code: number | null
  /**
   * The signal that ended the script when the runner did not send it for its time limit (SIGSEGV,
   * SIGABRT, a SIGKILL from memory pressure); absent or null for a timeout and for an exit code.
   */
  signal?: string | null
  stdout: string
  stderr: string
}

/**
 * Runs `bin/profile` with `args` in `cwd`. Resolves with the exit code whatever it is; rejects when
 * the script cannot be started (ENOENT when there is none).
 */
export type ProfileRunner = (cwd: string, args: readonly string[]) => Promise<ProfileRun>

/**
 * The `profile` script of the Harness found on the machine (src/main/harness/locate.ts): the
 * plugin's in <harnessHome>/plugin/bin, or the old one in <claudeHome>/bin.
 */
export const profilePath = (claudeHome: string): string => join(locateHarness(harnessHomes(claudeHome)).binDir, 'profile')

const MAX_OUTPUT = 1024 * 1024
/** How long a Harness script run by the main process may take before it is killed. */
export const HARNESS_SCRIPT_TIMEOUT_MS = 15_000

/** The most of a script's stderr a reason carries: its first lines, not a whole stack trace. */
const DETAIL_LINES = 3
const DETAIL_CHARS = 400

/** A line of the gate resolver's own reason, with bin/profile's wrapping of it in front or without it. */
const RESOLVER_REASON = /^(?:profile: resolver .+? failed \(exit (?:\d+|null)\) — project not determined: )?gate-resolve: /gm

/**
 * A script's stderr with the gate resolver's own reasons unwrapped: bin/profile reports a resolver
 * failure as `profile: resolver <path> failed (exit N) — project not determined: gate-resolve:
 * registry <path> is broken: …` (`exit null` when the resolver was ended by a signal), and with two long paths the line outgrows scriptFailureDetail's
 * limit before the reason. Such a line, and a bare `gate-resolve: …` line, keep only the reason
 * (`registry <path> is broken: …`). Every other line stays as it is, a crash of the resolver
 * (`… project not determined: TypeError: …`) included: its wrapping says where it crashed.
 */
export const resolverReason = (stderr: string): string => stderr.replace(RESOLVER_REASON, '')

/**
 * A line of node's own crash report that says nothing a user can act on: a frame of the native or
 * JavaScript stack it prints on abort (` 1: 0x104d379f4 node::Abort(…) [/…/node]`), a section
 * header (`----- Native stack trace -----`, `<--- Last few GCs --->`) or a line of the GC block
 * (`[94207:0x79740c000]  9 ms: Mark-Compact …`).
 * shortcut: a line of the script's own that starts with a number, a colon and a space is dropped
 * as a frame too; tell frames by the section they are in if a Harness script prints such lines.
 */
const NODE_REPORT_LINE = /^(?:\d+: \S|-----.*-----$|<---.*--->$|\[\d+:0x[0-9a-f]+\])/

/**
 * What a failed Harness script's stderr says, short enough for a line of the window. A gate
 * resolver reason comes without bin/profile's wrapping (resolverReason). A node crash gives its
 * Error line (`TypeError: …`), not the stack under it nor the `Node.js vNN` line node prints last;
 * node's fatal error gives its `FATAL ERROR: …` line (out of memory), not the GC block or the stack
 * frames around it, and an abort with nothing but frames gives nothing. Other stderr gives its
 * first lines. Empty when stderr says nothing.
 */
export function scriptFailureDetail(stderr: string): string {
  const lines = resolverReason(stderr)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/^at\s/.test(line) && !/^Node\.js v\d/.test(line) && !/^\^+$/.test(line) && !NODE_REPORT_LINE.test(line))
  const thrown = lines.find((line) => /^(?:(?:[A-Z][A-Za-z]*)?Error\b.*:|FATAL ERROR:)/.test(line))
  const text = thrown ?? lines.slice(0, DETAIL_LINES).join(' — ')
  return text.length > DETAIL_CHARS ? `${text.slice(0, DETAIL_CHARS)}…` : text
}

/**
 * Whether a failed run points at the environment the script ran with rather than at the Harness:
 * the interpreter was not found (exit code 127, `env: node: No such file or directory`) or could
 * not be run (126). Such a failure may go away when the login shell is captured again.
 */
export const environmentExit = (code: number | null): boolean => code === 127 || code === 126

// ── starting a Harness script with node ──────────────────────────────────────

/** What worfy says when the scripts' environment has no node on its PATH. */
export const NODE_NOT_FOUND = 'node not found in PATH'

/** What worfy says, with the path after it, when the Project folder is not there. */
export const PROJECT_FOLDER_NOT_FOUND = 'Project folder not found'

/**
 * Why a Harness script was not started; nothing was run. `ENOENT`: there is no file at the script's
 * path. `NODE_NOT_FOUND`: the PATH of the environment it was to run with has no node. `NOT_NODE`:
 * on Windows, a script of an older Harness that is not a Node script (harnessScriptCommand).
 * `NO_FOLDER`: the folder it was to run in, the Project's, is not there (harnessScriptRunner).
 */
export class HarnessScriptStartError extends Error {
  constructor(
    readonly code: 'ENOENT' | 'NODE_NOT_FOUND' | 'NOT_NODE' | 'NO_FOLDER',
    message: string,
  ) {
    super(message)
  }
}

const isFolder = (path: string): Promise<boolean> =>
  stat(path).then(
    (stats) => stats.isDirectory(),
    () => false,
  )

/** The PATH of `env`. On Windows the variable may be spelled in any case: a plain environment has `Path`. */
function searchPath(env: HarnessScriptEnv): string | undefined {
  if (env.PATH !== undefined || process.platform !== 'win32') return env.PATH
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH' && env[name] !== undefined)
  return key === undefined ? undefined : env[key]
}

/**
 * The node on the PATH of `env`, the first one in PATH order, or null. Relative entries of PATH are
 * skipped: they would name a folder of the Project the script runs in. On Windows so is `\tools`
 * (the root of the current drive): the check here would look on worfy's drive, the start in the
 * script's working folder on another (the same rule as findOnPath in src/main/agent/env.ts).
 */
export async function nodeOnPath(env: HarnessScriptEnv): Promise<string | null> {
  const windows = process.platform === 'win32'
  const name = windows ? 'node.exe' : 'node'
  const absolute = windows ? isWindowsAbsolutePath : isAbsolute
  for (const entry of (searchPath(env) ?? '').split(delimiter)) {
    const dir = windows ? entry.trim().replace(/^"(.*)"$/u, '$1') : entry
    if (!absolute(dir)) continue
    const candidate = join(dir, name)
    try {
      if (!(await stat(candidate)).isFile()) continue
      if (!windows) await access(candidate, constants.X_OK)
      return candidate
    } catch {
      // Not there, or not executable: the next entry.
    }
  }
  return null
}

/** How many bytes of a script are read for its `#!` line. */
const FIRST_LINE_BYTES = 256

/** U+FEFF, which an editor may put before the `#!` of a file it saves as UTF-8. */
const BYTE_ORDER_MARK = 0xfeff

/**
 * The first line of the file at `path`, a UTF-8 byte order mark before it dropped, or null when the
 * file cannot be read.
 */
async function firstLine(path: string): Promise<string | null> {
  let file: FileHandle | undefined
  try {
    file = await open(path, 'r')
    const buffer = Buffer.alloc(FIRST_LINE_BYTES)
    const { bytesRead } = await file.read(buffer, 0, FIRST_LINE_BYTES, 0)
    const line = buffer.toString('utf8', 0, bytesRead).split(/\r?\n/u)[0] ?? ''
    return line.charCodeAt(0) === BYTE_ORDER_MARK ? line.slice(1) : line
  } catch {
    return null
  } finally {
    await file?.close().catch(() => undefined)
  }
}

/** The program and arguments that start a Harness script. */
export interface HarnessScriptCommand {
  file: string
  args: string[]
}

/**
 * How the Harness script `script` is started with `args` and `env` (ADR-0055 item 2). A Node script
 * runs as `node <script>`, node from the PATH of `env`, never by its `#!` line, which Windows does
 * not read. A script whose `#!` line names another interpreter is a Harness from before its scripts
 * were Node (the old `<claude home>/bin`, or a plugin not yet updated: epic-status was bash): on
 * macOS and Linux it is started by itself, as before; on Windows it cannot be, and the error says
 * to update the Harness. Checked before anything starts, in this order: a missing script is told
 * from a missing node, and neither is left to node's own exit code 1, which would read as a script
 * that failed. Every runner of a Harness script starts it through this.
 */
export async function harnessScriptCommand(script: string, args: readonly string[], env: HarnessScriptEnv): Promise<HarnessScriptCommand> {
  const isScript = await stat(script).then(
    (stats) => stats.isFile(),
    () => false,
  )
  if (!isScript) throw new HarnessScriptStartError('ENOENT', `no Harness script at ${script}`)
  const shebang = await firstLine(script)
  // Not readable by worfy: on macOS and Linux it is started by itself, as before scripts were Node,
  // and the system says whether it may run; on Windows node is the only way, and says why it fails.
  if (shebang === null && process.platform !== 'win32') return { file: script, args: [...args] }
  if (shebang !== null && shebang.startsWith('#!') && !/\bnode\b/u.test(shebang)) {
    if (process.platform === 'win32') throw new HarnessScriptStartError('NOT_NODE', `this Harness's ${basename(script)} is not a Node script — update the Harness (${script})`)
    return { file: script, args: [...args] }
  }
  const node = await nodeOnPath(env)
  if (node === null) throw new HarnessScriptStartError('NODE_NOT_FOUND', `${NODE_NOT_FOUND}: ${script} is not run`)
  return { file: node, args: [script, ...args] }
}

/**
 * The default runner: the real script as a child process, with a timeout and a size cap. `env` is
 * the user's login shell environment (src/main/agent/env.ts): the script is run by the node on its
 * PATH, and an app started from Finder has only the system PATH, where there is no node.
 */
export function profileRunner(claudeHome: string, env: ProfileEnv): ProfileRunner {
  return harnessScriptRunner(claudeHome, env, 'profile')
}

/**
 * A runner of another read-only script of the same Harness (`ticket root`, src/main/workflow/folder.ts),
 * with the same timeout, size cap and exit-code rules as `profile`. It rejects with a
 * HarnessScriptStartError when the script or node is missing (or, on Windows, the script is not Node),
 * or when `cwd` is no folder, and with the start error otherwise. The system answers a start in a folder
 * that is not there with the same ENOENT as a program that is not there, or with ENOTDIR, which node throws
 * from execFile itself, and names the program: so after a failed start, whatever its code, the folder itself
 * is looked at (worfy-polish ticket 312).
 */
export function harnessScriptRunner(claudeHome: string, env: ProfileEnv, name: 'profile' | 'ticket', timeoutMs = HARNESS_SCRIPT_TIMEOUT_MS): ProfileRunner {
  return async (cwd, args) => {
    // Looked for on every run; the plugin's script gets HARNESS_HOME, where its Profiles are.
    const harness = locateHarness(harnessHomes(claudeHome))
    const script = join(harness.binDir, name)
    const runEnv = scriptEnv(harness, env)
    const command = await harnessScriptCommand(script, args, runEnv)
    return new Promise<ProfileRun>((resolvePromise, reject) => {
      execFile(command.file, command.args, { cwd, env: runEnv, maxBuffer: MAX_OUTPUT, timeout: timeoutMs, encoding: 'utf8' }, (error, stdout, stderr) => {
        if (!error) return resolvePromise({ code: 0, stdout, stderr })
        const code = (error as NodeJS.ErrnoException).code
        // A number is the script's exit code; a string is a failure to start it (ENOENT, EACCES…).
        if (typeof code === 'number') return resolvePromise({ code, stdout, stderr })
        // `killed`: the runner's own kill at `timeout`. A signal without it came from elsewhere: a crash.
        if (error.killed) return resolvePromise({ code: null, stdout, stderr })
        if (error.signal) return resolvePromise({ code: null, signal: error.signal, stdout, stderr })
        reject(error)
      })
    }).catch(async (error: unknown) => {
      throw (await isFolder(cwd)) ? error : new HarnessScriptStartError('NO_FOLDER', `${PROJECT_FOLDER_NOT_FOUND}: ${cwd}`)
    })
  }
}

/** Starts a process as node's `spawn` does; a test hands one that records the call and starts it. */
export type SpawnProcess = (command: string, args: readonly string[], options: SpawnOptionsWithoutStdio) => ChildProcessWithoutNullStreams

export interface HarnessScriptRunOptions {
  /** What the script reads on its stdin; an empty stdin when absent. */
  stdin?: string
  /** When the script is killed (SIGKILL); it then ends with code null. */
  timeoutMs: number
  /** node's spawn when absent. */
  spawn?: SpawnProcess
  /**
   * Kills the script (SIGKILL) when it aborts, as the time limit does: the app aborts it on quit. An
   * aborted signal starts nothing.
   */
  signal?: AbortSignal
}

/**
 * Kills `child` and the processes under it — project-connect runs qmd-collections, which runs
 * `qmd update`; killed alone, the script would leave them writing profile.json with no commit to
 * follow (harness/bin/project-connect, the qmd step). On Windows: `taskkill /T /F` by the full path,
 * without a window; the pid is the runner's own child, still running. Elsewhere: SIGKILL to the
 * process group the child leads (runHarnessScript starts it detached there). When that fails, the
 * child alone.
 */
export function killTree(child: KilledChild, system: KillSystem = KILL_SYSTEM): void {
  const pid = child.pid
  const alone = (): void => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  if (pid === undefined) return alone()
  if (system.platform === 'win32') {
    const taskkill = system.spawn(join(system.systemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true })
    taskkill.on('error', alone)
    taskkill.on('exit', (code) => {
      if (code !== 0) alone()
    })
    return
  }
  try {
    system.kill(-pid, 'SIGKILL')
  } catch {
    alone()
  }
}

/** What killTree needs of a child process. */
export type KilledChild = Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode' | 'kill'>

/** What killTree uses of the system; a test hands its own to reach the Windows branch on any system. */
export interface KillSystem {
  platform: NodeJS.Platform
  /** %SystemRoot%, where taskkill.exe lies; C:\Windows when unset. */
  systemRoot: string | undefined
  spawn: (command: string, args: readonly string[], options: { stdio: 'ignore'; windowsHide: boolean }) => Pick<ChildProcess, 'on'>
  /** process.kill: a negative pid is the process group. */
  kill: (pid: number, signal: NodeJS.Signals) => void
}

const KILL_SYSTEM: KillSystem = {
  get platform() {
    return process.platform
  },
  get systemRoot() {
    return process.env.SystemRoot
  },
  spawn: (command, args, options) => spawn(command, args, options),
  kill: (pid, signal) => {
    process.kill(pid, signal)
  },
}

/**
 * The Harness scripts that have not answered yet. Outside Windows each leads a process group of its
 * own, so the Ctrl+C or SIGHUP of a terminal that started worfy does not reach it: Electron quits on
 * those signals and node emits 'exit', and killRunningHarnessScripts ends them then, the scripts
 * started with no signal of their own (qmd-collections, src/main/harness/qmd.ts) included. A script
 * leaves the list when it has answered (done in runHarnessScript). The commands of
 * src/main/harness/qmd.ts (`qmd pull`, `npm install`) are on the list too (endOnExit). So are the programs worfy runs
 * from its own copy, `codex` and `claude` (worfy-polish ticket 575): their time limits end with worfy, and one that
 * hangs would keep an Update from replacing the copy. They lead no group.
 */
const runningScripts = new Set<ChildProcess>()

/** Told of each program of worfy's own copy that starts; what it answers is called when that has ended. */
export type NoteCopyCommand = (pid: number) => () => void
let copyCommands: NoteCopyCommand | null = null

/** Sets who is told of them: the app, for a worfy that falls over (src/main/update/left-commands.ts). Nobody by default. */
export function noteCopyCommands(note: NoteCopyCommand | null): void {
  copyCommands = note
}

/**
 * Puts `child` on the list killRunningHarnessScripts ends on the exit of worfy: outside Windows with its process group
 * when it was started detached, else alone. The returned function takes it off, and is called when the child has answered.
 * `ofCopy`: its program lies in worfy's own copy (noteCopyCommands).
 */
export function endOnExit(child: ChildProcess, { ofCopy = false }: { ofCopy?: boolean } = {}): () => void {
  runningScripts.add(child)
  const ended = ofCopy && child.pid !== undefined ? copyCommands?.(child.pid) : undefined
  if (!process.listeners('exit').includes(killRunningHarnessScripts)) process.on('exit', killRunningHarnessScripts)
  return () => {
    runningScripts.delete(child)
    ended?.()
  }
}

/**
 * SIGTERM to the process group of every Harness script that has not answered — the script and what
 * it started. Not when the script itself has ended and only what it left holds the pipes: its number may be another
 * process's by then, and the group of that one would get the signal (worfy-polish ticket 575). Run on the 'exit'
 * of the process, Cmd+Q included: SIGTERM, not SIGKILL, so that a script can let go of what it holds
 * (qmd-collections releases refresh.lock on it), and process.kill is synchronous, as 'exit' needs. A
 * script that ignores SIGTERM outlives worfy: 'exit' cannot wait to send SIGKILL after it. On
 * Windows the scripts are not detached and killTree runs taskkill, a process of its own that may not
 * start before the exit.
 */
export function killRunningHarnessScripts(): void {
  for (const child of runningScripts) {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) continue
    if (process.platform === 'win32') killTree(child)
    else if (!signalGroup(child.pid, 'SIGTERM')) child.kill('SIGTERM')
  }
  runningScripts.clear()
}

/** `signal` to the process group `pid` leads; false when there is none: it has ended, or `pid` never led one. */
function signalGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal)
    return true
  } catch {
    return false
  }
}

/** What runHarnessScript rejects with when its signal had aborted before the script started. */
export const HARNESS_SCRIPT_ABORTED = 'not started: the run was stopped'

/**
 * One run of the Harness script `script` with `args` and `env` (`env` already has HARNESS_HOME:
 * scriptEnv), started as harnessScriptCommand says, for the scripts that read stdin or run for
 * minutes: `project-connect` (src/main/projects/connect.ts) and `qmd-collections`
 * (src/main/harness/qmd.ts). Up to 1 MiB of each output is kept. Resolves with the exit code
 * whatever it is (null when it was killed at `timeoutMs`, by `signal`, or by a signal from
 * elsewhere); rejects with a HarnessScriptStartError when the script or node is missing (or, on
 * Windows, the script is not Node), and with the start error otherwise. No console window opens on
 * Windows.
 */
export async function runHarnessScript(script: string, args: readonly string[], env: HarnessScriptEnv, options: HarnessScriptRunOptions): Promise<ProfileRun> {
  const command = await harnessScriptCommand(script, args, env)
  if (options.signal?.aborted) throw new Error(HARNESS_SCRIPT_ABORTED)
  const start = options.spawn ?? spawn
  return new Promise((resolvePromise, reject) => {
    // Outside Windows the script leads a process group of its own, so that a kill reaches what it
    // started (killTree); on Windows `detached` would give it a console of its own.
    const child = start(command.file, command.args, { env: env as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' })
    let stdout = ''
    let stderr = ''
    /** The runner killed the script: at its time limit or on the signal. */
    let killed = false
    let settled = false
    const release = endOnExit(child)
    const exited = (): boolean => child.exitCode !== null || child.signalCode !== null
    /** The script itself has ended, and only a process it left holds the pipes: its own exit code. */
    const settleExited = (): void => {
      child.stdout.destroy()
      child.stderr.destroy()
      settle({ code: child.exitCode, signal: child.signalCode, stdout, stderr })
    }
    const stop = (): void => {
      if (exited()) {
        // The signal (the app quits): what the script left in its process group goes too. On Windows
        // the tree is gone with the script (taskkill /T finds no parent), and its pid may be reused.
        if (process.platform !== 'win32' && child.pid !== undefined) signalGroup(child.pid, 'SIGKILL')
        settleExited()
        return
      }
      killed = true
      killTree(child)
    }
    const done = (): void => {
      settled = true
      release()
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', stop)
    }
    const settle = (run: ProfileRun): void => {
      if (settled) return
      done()
      resolvePromise(run)
    }
    const timer = setTimeout(() => {
      // At the time limit a script that has ended is answered with its own exit code, and what it
      // left runs on: the answer takes the script off the list, so neither the signal nor the exit
      // of worfy reaches that group any more.
      if (exited()) return settleExited()
      stop()
    }, options.timeoutMs)
    options.signal?.addEventListener('abort', stop, { once: true })
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      if (settled) return
      done()
      reject(error)
    })
    // After the runner's own kill the answer is given when the script exits, not on 'close': a
    // process the script started with its stdio inherited (qmd-collections runs `qmd update`) may
    // hold the pipes open long after, and the limit would not hold. The pipes are let go.
    child.on('exit', () => {
      if (!killed) return
      child.stdout.destroy()
      child.stderr.destroy()
      settle({ code: null, signal: null, stdout, stderr })
    })
    child.on('close', (code, signal) => {
      // After the runner's own kill 'exit' has answered already (node emits it before 'close'), so a
      // signal here came from elsewhere (ProfileRun).
      settle({ code, signal, stdout, stderr })
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(options.stdin ?? '')
  })
}

/** The MCP servers a Session in the Project gets, and where the list came from. */
export interface McpAllowlist {
  servers: readonly string[]
  /** `profile`: the Profile's own list; `default`: DEFAULT_MCP_SERVERS, for `reason`. */
  source: 'profile' | 'default'
  /** Why the default list is used; null when the list is the Profile's. */
  reason: string | null
}

const serverNames = z.array(z.string().trim().min(1))

export interface ReadProfileOptions {
  /** The Project's root, or any folder inside it: the script's cwd and its `-C`. */
  root: string
  /** Claude Code's home; the script is that of the Harness found from it (profilePath). */
  claudeHome: string
  /** The environment the script runs with: the login shell's, so PATH finds node. */
  env: ProfileEnv
  /** Replaces the real script in tests. */
  run?: ProfileRunner | undefined
  /** Where the reason for a fallback goes; console.warn by default. */
  log?: ((message: string) => void) | undefined
}

export type ReadMcpAllowlistOptions = ReadProfileOptions

/**
 * Why `profile` gave no answer. `none`: the folder has no Profile — exit code 3, or no script
 * (worfy-harness ticket 37). `failed`: the call itself failed — no node on the PATH, any other exit
 * code (127 from an older bash Harness's `env node`; 1: a broken registry or profile.json), a
 * timeout, a signal, a script that could not be started, a Project folder that is not there (a disk
 * not mounted yet), output over the size cap.
 */
export type ProfileMiss = 'none' | 'failed'

/**
 * No answer: why, of which kind, and — for a failed call — whether it points at the environment
 * the script ran with: no node on its PATH, or exit code 127 or 126 (`environmentExit`). A script
 * that could not be started otherwise (node failed to start, an older Harness's script on Windows),
 * and one that started but printed more than the size cap, are not problems a new login shell can
 * fix.
 */
export type ProfileMissRead = { ok: false; reason: string; miss: 'none' } | { ok: false; reason: string; miss: 'failed'; environment: boolean }

/** One field of the Profile: its printed value, or why there is none. */
type FieldRead = { ok: true; stdout: string } | ProfileMissRead

/** Runs `bin/profile -C <root> --field <field>` and turns every exit but code 0 into a reason. */
function readField(options: ReadProfileOptions, field: string): Promise<FieldRead> {
  return runProfile(options, ['--field', field], `the Profile has no ${field} field (profile exit code 4)`)
}

/** Runs `bin/profile -C <root> <args>`; every exit but code 0 is a reason, `absent` that of code 4. */
async function runProfile(options: ReadProfileOptions, args: readonly string[], absent: string): Promise<FieldRead> {
  const run = options.run ?? profileRunner(options.claudeHome, options.env)
  const none = (reason: string): FieldRead => ({ ok: false, reason, miss: 'none' })
  const failed = (reason: string, environment = false): FieldRead => ({ ok: false, reason, miss: 'failed', environment })

  let result: ProfileRun
  try {
    result = await run(options.root, ['-C', options.root, ...args])
  } catch (error) {
    // Only worfy's own look for the script says there is none: an ENOENT of the system comes after that look found it.
    const code = error instanceof HarnessScriptStartError ? error.code : null
    // With no Harness found this names <claudeHome>/bin/profile, where it was looked for before the plugin.
    if (code === 'ENOENT') return none(`there is no profile script at ${profilePath(options.claudeHome)}`)
    // The script is there, the environment has no node: a login shell captured again may have it.
    if (code === 'NODE_NOT_FOUND') return failed(`the profile script could not be run: ${NODE_NOT_FOUND}`, true)
    if (code === 'NO_FOLDER') return failed((error as Error).message)
    return failed(`the profile script could not be run: ${error instanceof Error ? error.message : String(error)}`)
  }

  const detail = scriptFailureDetail(result.stderr)
  if (result.code === 3) return none(`the folder is in no registered project (profile exit code 3${detail ? `: ${detail}` : ''})`)
  if (result.code === 4) return failed(absent)
  if (result.code === null && result.signal) return failed(`the profile script was ended by the signal ${result.signal}${detail ? `: ${detail}` : ''}`)
  if (result.code === null) return failed(`the profile script did not answer within ${HARNESS_SCRIPT_TIMEOUT_MS / 1000} s`)
  if (result.code !== 0) return failed(`the profile script failed with exit code ${result.code}${detail ? `: ${detail}` : ''}`, environmentExit(result.code))
  return { ok: true, stdout: result.stdout.trim() }
}

/** The Profile's list of MCP servers for the Project at `root`, or the default list with the reason. */
export async function readMcpAllowlist(options: ReadMcpAllowlistOptions): Promise<McpAllowlist> {
  const log = options.log ?? ((message: string) => console.warn(message))
  const fallback = (reason: string): McpAllowlist => {
    log(`[profile] MCP servers for ${options.root}: the default list (${DEFAULT_MCP_SERVERS.join(', ')}), because ${reason}`)
    return { servers: DEFAULT_MCP_SERVERS, source: 'default', reason }
  }

  const field = await readField(options, MCP_ALLOWED_FIELD)
  if (!field.ok) return fallback(field.reason)
  const stdout = field.stdout
  let json: unknown
  try {
    json = JSON.parse(stdout)
  } catch {
    return fallback(`${MCP_ALLOWED_FIELD} is not JSON: ${JSON.stringify(stdout.slice(0, 200))}`)
  }
  if (json === null) return fallback(`${MCP_ALLOWED_FIELD} is null`)
  const parsed = serverNames.safeParse(json)
  if (!parsed.success) return fallback(`${MCP_ALLOWED_FIELD} is not a list of server names: ${JSON.stringify(stdout.slice(0, 200))}`)
  return { servers: [...new Set(parsed.data)], source: 'profile', reason: null }
}

// ── the plugins and skills ───────────────────────────────────────────────────

/** The Profile field with the list of the user's plugins and skills a Session gets (ADR-0084). */
export const SKILLS_ALLOWED_FIELD = 'skills.allowed'

/** The Profile's list of plugins and skills; null — no list, everything as it was — with the reason. */
export interface SkillsAllowlist {
  names: readonly string[] | null
  reason: string | null
}

/**
 * The Profile's `skills.allowed` for the Project at `root`. Unlike the MCP list there is no default:
 * without the field — exit code 4 or 3, `null`, no script, a failed run, a value that is not a list
 * of names — the Session keeps every plugin and skill of the user, as before the field existed.
 */
export async function readSkillsAllowlist(options: ReadProfileOptions): Promise<SkillsAllowlist> {
  const log = options.log ?? ((message: string) => console.warn(message))
  const none = (reason: string): SkillsAllowlist => {
    log(`[profile] plugins and skills for ${options.root}: all of the user's, because ${reason}`)
    return { names: null, reason }
  }
  const field = await readField(options, SKILLS_ALLOWED_FIELD)
  if (!field.ok) return none(field.reason)
  let json: unknown
  try {
    json = JSON.parse(field.stdout)
  } catch {
    return none(`${SKILLS_ALLOWED_FIELD} is not JSON: ${JSON.stringify(field.stdout.slice(0, 200))}`)
  }
  const parsed = serverNames.safeParse(json)
  if (!parsed.success) return none(`${SKILLS_ALLOWED_FIELD} is not a list of names: ${JSON.stringify(field.stdout.slice(0, 200))}`)
  return { names: [...new Set(parsed.data)], reason: null }
}

// ── the Profile folder ───────────────────────────────────────────────────────

/** The field of `bin/profile` that names the Profile folder, the one `bin/profile --dir` prints. */
export const PROFILE_DIR_FIELD = '_resolved.dir'

/** The Profile folder of a Project, or null with the reason there is none; `failed`: there may be one, the read of it failed. */
export interface ProfileFolder {
  dir: string | null
  reason: string | null
  failed?: true
}

/**
 * The Profile folder of the Project at `root` (`_resolved.dir`), where the Project's private skills live
 * (worfy-human-review ticket 05, ADR-0102). Without one — any exit code but 0, no script, a timeout, a
 * value that is not one absolute path — the folder is null and the reason goes to the log in one line.
 * Read at each Session start, like the MCP and skills lists.
 */
export async function readProfileFolder(options: ReadProfileOptions): Promise<ProfileFolder> {
  const log = options.log ?? ((message: string) => console.warn(message))
  const none = (reason: string, failed: boolean): ProfileFolder => {
    log(`[profile] Profile folder of ${options.root}: none, the Session starts without the Project's private skills, because ${reason}`)
    return { dir: null, reason, ...(failed ? { failed: true as const } : {}) }
  }
  const field = await readField(options, PROFILE_DIR_FIELD)
  if (!field.ok) return none(field.reason, field.miss === 'failed')
  const dir = field.stdout
  if (dir.includes('\n') || !isAbsolutePath(dir)) return none(`${PROFILE_DIR_FIELD} is not an absolute path: ${JSON.stringify(dir.slice(0, 200))}`, true)
  return { dir, reason: null }
}

// ── the GitHub account ───────────────────────────────────────────────────────

/** The Profile field with the login of the GitHub account the Project's repository belongs to. */
export const GITHUB_ACCOUNT_FIELD = 'github.account'

/**
 * A GitHub login: letters, digits and single hyphens, at most 39 characters, never starting with a
 * hyphen — so it can never be read by gh as an option.
 */
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/u

/** The Project's GitHub account, or null with the reason there is none. */
export interface GithubAccount {
  account: string | null
  /** Why there is no account; null when there is one. */
  reason: string | null
  /** The Harness has a registry and the Profile could not be read (no answer in time, a script that failed): whether it names an account is not known. */
  unread?: true
}

/**
 * The GitHub account the Profile names for the Project at `root` (`github.account`). Without one —
 * exit code 3 or 4, `null`, no script, a failed run, a value that is not a login — the account is
 * null, and the reason is logged. What null means is the caller's: gh goes with the login shell's own
 * account for most, Send and Submit refuse. After a failed run (`unread`) the Profile may name an
 * account: who reads GitHub takes the account through accountForGh, for which that is a failed read.
 */
export async function readGithubAccount(options: ReadProfileOptions): Promise<GithubAccount> {
  const log = options.log ?? ((message: string) => console.warn(message))
  const none = (reason: string, unread = false): GithubAccount => {
    log(`[profile] GitHub account for ${options.root}: none, gh runs with the login shell's own account, because ${reason}`)
    return { account: null, reason, ...(unread ? { unread: true } : {}) }
  }

  const field = await readField(options, GITHUB_ACCOUNT_FIELD)
  // A Profile without the field was read (exit code 4), though its miss is of the kind `failed`. A Harness without a
  // registry yet has no Profile to name an account, and its bin/profile fails with exit code 1 (as in profileKnows).
  if (!field.ok) return none(field.reason, field.miss === 'failed' && !accountUnset(field.reason) && hasRegistry(options))
  // A string field prints bare; a JSON-quoted one is taken too.
  let value = field.stdout
  if (value.startsWith('"')) {
    try {
      const json: unknown = JSON.parse(value)
      if (typeof json === 'string') value = json.trim()
    } catch {
      // Not JSON: checked as it is below.
    }
  }
  if (value === 'null') return none(`${GITHUB_ACCOUNT_FIELD} is null`)
  if (value === '') return none(`${GITHUB_ACCOUNT_FIELD} is empty`)
  if (!GITHUB_LOGIN.test(value)) return none(`${GITHUB_ACCOUNT_FIELD} is not a GitHub login: ${JSON.stringify(value.slice(0, 200))}`)
  return { account: value, reason: null }
}

/** The reasons above of a Profile that was read and sets no account, from their first word: the reason of a failed run may quote the field too. */
const ACCOUNT_UNSET = /^(?:the Profile has no github\.account field|github\.account is (?:null|empty)$)/u

/** Whether `reason` of readGithubAccount says that the Profile sets no account, and not that it could not be read or used. */
export const accountUnset = (reason: string): boolean => ACCOUNT_UNSET.test(reason)

/** Whether `reason` of readGithubAccount says that the Profile was read, and its `github.account` is no login. */
export const accountNoLogin = (reason: string): boolean => reason.startsWith(`${GITHUB_ACCOUNT_FIELD} is not a GitHub login`)

/**
 * What kept a Profile from being read; `crash`: the script, or the resolver it asks, broke on its own code; `profile`: the
 * script itself refused, a broken registry or profile.json for one.
 */
export type UnreadCause = 'node' | 'timeout' | 'signal' | 'start' | 'crash' | 'folder' | 'profile'

/**
 * A crash of node, by its Error line (scriptFailureDetail), or of the resolver, which keeps bin/profile's wrapping as its
 * own refusals do not (resolverReason); what git did not answer may stand before that.
 */
const CRASHED = /^the profile script failed with exit code \d+: (?:(?:[A-Z][A-Za-z]*)?Error\b.*:|(?:profile: git did not answer .*? — )?profile: resolver .+? failed \(exit )/u

/** The cause of an unread Profile (GithubAccount.unread), by the reasons of runProfile from their first word: what they quote says nothing. */
export function unreadCause(reason: string): UnreadCause {
  if (reason.startsWith(PROJECT_FOLDER_NOT_FOUND)) return 'folder'
  if (reason.startsWith('the profile script did not answer within ')) return 'timeout'
  // 134: an abort where there is no signal for it, as in the Harness scripts row of Health check.
  if (/^the profile script (?:was ended by the signal |failed with exit code 134\b)/u.test(reason)) return 'signal'
  if (reason === `the profile script could not be run: ${NODE_NOT_FOUND}` || /^the profile script failed with exit code 12[67]\b/u.test(reason)) return 'node'
  if (reason.startsWith('the profile script could not be run: ')) return 'start'
  return CRASHED.test(reason) ? 'crash' : 'profile'
}

/** Whether a gate registry `bin/profile` reads is on disk (profileRegistryFiles). */
const hasRegistry = ({ claudeHome, env }: ReadProfileOptions): boolean => profileRegistryFiles(scriptEnv(locateHarness(harnessHomes(claudeHome)), env)).some((file) => existsSync(file))

/**
 * The account a read of GitHub runs gh as; null is gh's own, when the Profile was read and names none, or there is no
 * Profile. Throws when the Profile could not be read: the read of GitHub then failed too, and what gh's own account
 * sees does not take the place of what the Project's account does (worfy-polish 429).
 */
export function accountForGh(read: GithubAccount): string | null {
  const unread = accountUnreadReason(read)
  if (unread !== null) throw new AccountUnreadError(unread, unreadCause(read.reason ?? ''))
  return read.account
}

/** What accountForGh throws: a sign-in of gh does not help; what does goes by the cause (unreadStep of first-run/checks.ts). */
export class AccountUnreadError extends Error {
  constructor(
    message: string,
    readonly unread: UnreadCause,
  ) {
    super(message)
  }
}

/** Why the Project's account could not be read from its Profile, in words for a person; null when the Profile was read, or there is none. */
export const accountUnreadReason = ({ reason, unread }: GithubAccount): string | null =>
  unread === true ? `the Project's GitHub account could not be read from its Profile: ${redactSecrets(reason ?? 'no reason given')}` : null

// ── where the workflow is: mode, Workflow folder, repositories ───────────────

/** One repository of the Project as `_resolved.repos` names it; `name` is what a Ticket's `Repo:` line says. */
export interface ResolvedRepo {
  name: string
  path: string
}

/** What `profile --json` says about where the Project's workflow lives (worfy-harness ticket 22, ADR-0042, ADR-0045). */
export interface ResolvedProfile {
  mode: 'full' | 'silent'
  /** Absolute; in Full mode the root of the checkout `profile` ran in. */
  workflowFolder: string
  /** The folder above the repositories of a Project of several repositories, when `profile` ran in it; else null. */
  workspace: string | null
  repos: readonly ResolvedRepo[]
  /** The Profile folder (`_resolved.dir`), which holds `profile.json`; left out by a Harness that does not name it. */
  dir?: string
  /**
   * The names of the document sections the Profile gives (`tickets.trail_section`, `done_section`,
   * `manual_mark`, `docs.adr_status_label`); left out when it gives none. A Harness from before these
   * fields gives only the trail section, or nothing: the readers take the defaults for the rest.
   */
  headings?: Partial<DocHeadings>
  /** `workflow.finish`: how a Ticket ends; left out when the Profile names neither form. Says which main branch is read (ADR-0107). */
  finish?: 'pr-green-ci' | 'local-green'
  /** `worktree.base` (`origin/main`): the main branch the workflow is read from (ADR-0107); left out when the Profile names none. */
  mainBranch?: string
}

const absolute = z.string().refine(isAbsolutePath, 'not an absolute path')

/** `workflow.finish` and `worktree.base` of a `profile --json` answer; a value of another shape reads as none. */
const mainSchema = z.object({
  workflow: z.object({ finish: z.enum(['pr-green-ci', 'local-green']).optional().catch(undefined) }).loose().nullish().catch(null),
  worktree: z.object({ base: z.string().trim().min(1).optional().catch(undefined) }).loose().nullish().catch(null),
})

/** A name of a document section: a string that is not blank, or nothing; any other value reads as nothing. */
const sectionName = z.string().trim().min(1).optional().catch(undefined)
const headingsSchema = z.object({
  tickets: z.object({ trail_section: sectionName, done_section: sectionName, manual_mark: sectionName }).loose().nullish().catch(null),
  docs: z.object({ adr_status_label: sectionName }).loose().nullish().catch(null),
})

/** The section names of a `profile --json` answer; undefined when it names none. */
export function headingsOf(json: unknown): Partial<DocHeadings> | undefined {
  const parsed = headingsSchema.safeParse(json)
  if (!parsed.success) return undefined
  const { tickets, docs } = parsed.data
  const headings: Partial<DocHeadings> = {}
  if (tickets?.trail_section !== undefined) headings.trailSection = tickets.trail_section
  if (tickets?.done_section !== undefined) headings.doneSection = tickets.done_section
  if (tickets?.manual_mark !== undefined) headings.manualMark = tickets.manual_mark
  if (docs?.adr_status_label !== undefined) headings.adrStatusLabel = docs.adr_status_label
  return Object.keys(headings).length === 0 ? undefined : headings
}

const resolvedSchema = z.object({
  _resolved: z.object({
    mode: z.enum(['full', 'silent']),
    workflow_folder: absolute,
    workspace: absolute.nullable().optional(),
    repos: z.array(z.object({ name: z.string().trim().min(1), path: absolute })),
    dir: absolute.optional().catch(undefined),
  }),
})

/**
 * `_resolved.mode`, `workflow_folder`, `workspace` and `repos` of `bin/profile -C <root> --json`, or
 * why there are none, of two kinds (worfy-harness ticket 37). `none` — the folder has no Profile:
 * exit code 3, a missing script, or a Harness from before Silent mode that has no such fields; the
 * caller reads it in Full mode, as worfy read every Project before. `failed` — the call failed and
 * the mode is unknown: any other exit code (4 included), a timeout, a script that could not be
 * started, output that is not JSON or lacks the fields; the caller shows the reason instead of
 * guessing (src/main/workflow/folder.ts). Nothing is logged here.
 */
export async function readResolvedProfile(options: ReadProfileOptions): Promise<{ ok: true; profile: ResolvedProfile } | ProfileMissRead> {
  const read = await runProfile(options, ['--json'], 'the profile script answered --json with exit code 4')
  if (!read.ok) return read
  const wrong = (reason: string): ProfileMissRead => ({ ok: false, reason, miss: 'failed', environment: false })
  let json: unknown
  try {
    json = JSON.parse(read.stdout)
  } catch {
    return wrong(`profile --json printed something that is not JSON: ${JSON.stringify(read.stdout.slice(0, 200))}`)
  }
  // Every version of the script prints an object; `null`, a list or a string is a call that went wrong.
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return wrong(`profile --json printed no object: ${JSON.stringify(read.stdout.slice(0, 200))}`)
  // Only a Harness older than Silent mode has no `_resolved.mode`: no `_resolved` at all, or one without the field.
  const resolved: unknown = (json as { _resolved?: unknown })._resolved
  if (resolved === undefined || (typeof resolved === 'object' && resolved !== null && !Array.isArray(resolved) && (resolved as { mode?: unknown }).mode === undefined)) {
    return { ok: false, reason: 'the Harness gives no _resolved.mode: it is older than Silent mode', miss: 'none' }
  }
  const parsed = resolvedSchema.safeParse(json)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return wrong(`profile --json does not have the expected _resolved fields: ${issue ? `${issue.path.join('.') || '(the whole answer)'}: ${issue.message}` : ''}`)
  }
  const { mode, workflow_folder, workspace, repos, dir } = parsed.data._resolved
  const headings = headingsOf(json)
  const main = mainSchema.safeParse(json)
  const finish = main.success ? main.data.workflow?.finish : undefined
  const mainBranch = main.success ? main.data.worktree?.base : undefined
  return {
    ok: true,
    profile: {
      mode,
      workflowFolder: workflow_folder,
      workspace: workspace ?? null,
      repos: repos.map(({ name, path }) => ({ name, path })),
      ...(dir === undefined ? {} : { dir }),
      ...(headings ? { headings } : {}),
      ...(finish ? { finish } : {}),
      ...(mainBranch ? { mainBranch } : {}),
    },
  }
}

// ── the Pipeline ─────────────────────────────────────────────────────────────

/** What the Stage of a Ticket needs from the Profile (ADR-0067). */
export interface PipelineProfile {
  /** The Profile's name, `_resolved.name`: the folder of its Silent mode marks. */
  name: string
  mode: 'full' | 'silent'
  /** `workflow.finish`: how a Ticket ends — a PR with green CI, or green local checks; null when the Profile names neither. */
  finish: 'pr-green-ci' | 'local-green' | null
  /** `worktree.base` (`origin/master`): the main branch the Tickets merge into; left out when the Profile names none. */
  mainBranch?: string
  /** `_resolved.pipeline`; the default Pipeline when the Harness gives none or one that does not read. */
  pipeline: readonly PipelineStage[]
  /** Why `pipeline` is the default although the Harness answered; null otherwise. */
  pipelineReason: string | null
  /** `workflow.e2e_lock`: the folder of the e2e lock, whose holder.json names the PRs of the gate full that runs; null without one. */
  e2eLock: string | null
  repos: readonly ResolvedRepo[]
}

const pipelineProfileSchema = z.object({
  _resolved: z.object({
    name: z.string().trim().min(1),
    mode: z.enum(['full', 'silent']),
    repos: z.array(z.object({ name: z.string().trim().min(1), path: absolute })).catch([]),
    pipeline: z.unknown().optional(),
  }),
  workflow: z.object({ e2e_lock: z.string().nullish().catch(null), finish: z.enum(['pr-green-ci', 'local-green']).nullish().catch(null) }).loose().nullish().catch(null),
  worktree: mainSchema.shape.worktree,
})

/**
 * `_resolved.name`, `mode`, `repos` and `pipeline`, `workflow.e2e_lock`, `workflow.finish` and `worktree.base` of
 * `bin/profile -C <root> --json`, or why there are none (any exit code but 0, output that is not the expected JSON). A Harness from
 * before the Pipeline has no `_resolved.pipeline`: the default Pipeline, and `pipelineReason` says so.
 * A relative lock path is not taken: it would depend on worfy's own cwd. Nothing is logged here.
 */
export async function readPipelineProfile(options: ReadProfileOptions): Promise<{ ok: true; profile: PipelineProfile } | ProfileMissRead> {
  const read = await runProfile(options, ['--json'], 'the profile script answered --json with exit code 4')
  if (!read.ok) return read
  const wrong = (reason: string): ProfileMissRead => ({ ok: false, reason, miss: 'failed', environment: false })
  let json: unknown
  try {
    json = JSON.parse(read.stdout)
  } catch {
    return wrong(`profile --json printed something that is not JSON: ${JSON.stringify(read.stdout.slice(0, 200))}`)
  }
  const parsed = pipelineProfileSchema.safeParse(json)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return wrong(`profile --json does not have the expected _resolved fields: ${issue ? `${issue.path.join('.') || '(the whole answer)'}: ${issue.message}` : ''}`)
  }
  const { name, mode, repos, pipeline: given } = parsed.data._resolved
  let pipeline: readonly PipelineStage[] = DEFAULT_PIPELINE
  let pipelineReason: string | null = null
  if (given === undefined) pipelineReason = 'the Harness gives no _resolved.pipeline: it is older than the Pipeline'
  else {
    const stages = pipelineSchema.safeParse(given)
    if (stages.success) pipeline = stages.data
    else pipelineReason = `_resolved.pipeline is not a Pipeline: ${stages.error.issues[0]?.message ?? ''}`
  }
  const lock = parsed.data.workflow?.e2e_lock ?? null
  const mainBranch = parsed.data.worktree?.base
  return {
    ok: true,
    profile: { name, mode, finish: parsed.data.workflow?.finish ?? null, ...(mainBranch ? { mainBranch } : {}), pipeline, pipelineReason, e2eLock: lock !== null && isAbsolutePath(lock) ? lock : null, repos: repos.map(({ name: repo, path }) => ({ name: repo, path })) },
  }
}
