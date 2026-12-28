// What runs in a shell of macOS or Linux, read out of the list of processes, for the question before a Terminal closes
// (worfy-polish ticket 562; TerminalRegistry.whatRuns). Windows has a helper of its own (commandUnderWindows in
// windows-pty.ts), and a zsh with worfy's integration says by itself which command runs (osc.ts): here only its jobs
// are looked up.
//
// The kernel knows which process group holds the terminal (`tpgid`). At its prompt a shell holds it itself; while a command
// runs, the group of that command does, also when the command is another shell or a script of the same one. A job in the
// background is a child in a group of its own on the terminal of the shell. What a shell runs without a process (`read`, a
// loop of builtins) is not seen.
import { execFile } from 'node:child_process'
import { posix } from 'node:path'
import type { RunningCommand } from '../../shared/ipc/terminal'

/** How long `ps` may run. The window waits one second for the whole answer. */
const LIST_TIMEOUT_MS = 3000

const COLUMNS = 'pid=,ppid=,pgid=,tpgid=,tty=,stat=,args='

/** Every process of this machine, one a line, in the order of COLUMNS. */
export function listProcesses(): Promise<string> {
  // ps escapes what the locale cannot print, and an app started from Finder has no locale.
  const env = { ...process.env, LC_ALL: process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8' }
  return new Promise((resolve, reject) => {
    execFile('ps', ['-axww', '-o', COLUMNS], { encoding: 'utf8', timeout: LIST_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env }, (error, stdout) => (error === null ? resolve(stdout) : reject(error)))
  })
}

interface Row {
  pid: number
  ppid: number
  pgid: number
  tpgid: number
  tty: string
  args: string
}

/** The processes of a list, without those that ended and wait for their parent to read it. Throws for a list with none. */
function rowsOf(list: string): Row[] {
  const rows: Row[] = []
  for (const line of list.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line)
    if (match === null || match[6]!.startsWith('Z')) continue
    rows.push({ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), tpgid: Number(match[4]), tty: match[5]!, args: match[7]!.trim() })
  }
  if (rows.length === 0) throw new Error('ps named no process')
  return rows
}

const IDLE: RunningCommand = { state: 'idle', command: null }

const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'nu', 'pwsh'])

/** Whether `args` is a shell: `-bash`, `/bin/bash -l`. The shell `name` counts too, whatever it is. */
function isShell(args: string, name: string): boolean {
  const program = posix.basename(args.split(' ', 1)[0] ?? '').replace(/^-/, '')
  return program === name || SHELLS.has(program)
}

/** What runs in the shell `pid`, started as `name`, by the list of processes. */
export function commandInShell(list: string, { pid, name }: { pid: number; name: string }): RunningCommand {
  const rows = rowsOf(list)
  const shell = rows.find((row) => row.pid === pid)
  if (shell === undefined) return IDLE
  if (shell.tpgid > 0 && shell.tpgid !== shell.pgid) {
    const group = rows.filter((row) => row.pgid === shell.tpgid)
    const first = group.find((row) => row.pid === row.pgid) ?? group[0]
    if (first !== undefined) return { state: 'running', command: first.args }
  }
  // `exec ssh host`: the program took the place of the shell.
  if (!isShell(shell.args, name)) return { state: 'running', command: shell.args }
  const job = rows.find((row) => row.ppid === pid && row.pgid !== shell.pgid && row.tty === shell.tty)
  return job === undefined ? IDLE : { state: 'background', command: job.args }
}

/** The first of the jobs `pids` that is still there. */
export function jobAmong(list: string, pids: readonly number[]): RunningCommand {
  const job = rowsOf(list).find((row) => pids.includes(row.pid))
  return job === undefined ? IDLE : { state: 'background', command: job.args }
}
