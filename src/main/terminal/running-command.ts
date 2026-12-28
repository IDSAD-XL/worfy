// What runs in a shell of macOS or Linux, read out of the list of processes, for the question before a Terminal closes
// (worfy-polish ticket 562; TerminalRegistry.whatRuns). Windows has a helper of its own (commandUnderWindows in
// windows-pty.ts), and a zsh with worfy's integration says by itself which command runs (osc.ts): at its prompt only its
// jobs and the holder of the terminal are looked up.
//
// The kernel knows which process group holds the terminal (`tpgid`). At its prompt a shell holds it itself; while a command
// runs, the group of that command does, also in a function, a loop, `eval` and a pipeline, and also when the command is
// another shell or a script of the same one. Two cases need more:
// - The command inside `$(...)` stays in the group of the shell, and so do the helpers bash starts from its profile and its
//   PROMPT_COMMAND. The mode of the terminal tells them apart: a shell at its prompt reads the keys itself (readsKeys).
// - A child in a group of its own on the terminal of the shell is a job in the background. One older than the first line the
//   person ran is a helper of the startup files. After a line that was only `exec zsh` the first line counts anew
//   (ShellTracker.running): the new shell read startup files of its own. Where that cannot be told, the job is the person's.
// What a shell runs without a process (`read`, a loop of builtins) is not seen. The `ps` and `stty` started here are
// children of worfy, not of the shell.
import { execFile } from 'node:child_process'
import { posix } from 'node:path'
import type { RunningCommand } from '../../shared/ipc/terminal'
import type { ShellJob } from './osc'

/** How long `ps` may run. The window waits one second for the whole answer. */
const LIST_TIMEOUT_MS = 3000

const COLUMNS = 'pid=,ppid=,pgid=,tpgid=,tty=,stat=,etime=,args='

/** Every process of this machine, one a line, in the order of COLUMNS. */
export function listProcesses(): Promise<string> {
  // ps escapes what the locale cannot print, and an app started from Finder has no locale.
  const env = { ...process.env, LC_ALL: process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8' }
  return new Promise((resolve, reject) => {
    execFile('ps', ['-axww', '-o', COLUMNS], { encoding: 'utf8', timeout: LIST_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, env }, (error, stdout) => (error === null ? resolve(stdout) : reject(error)))
  })
}

/**
 * Whether the program on terminal `tty` (as ps names it) reads the keys itself, as the line editor of a shell does at its
 * prompt: while a command runs, the shell leaves the terminal in lines (icanon). False for one that cannot be read.
 */
export function readsKeys(tty: string): Promise<boolean> {
  const mac = process.platform === 'darwin'
  return new Promise((resolve) => {
    // The path on macOS: a stty of GNU earlier on the PATH takes -F.
    execFile(mac ? '/bin/stty' : 'stty', [mac ? '-f' : '-F', `/dev/${tty}`, '-a'], { encoding: 'utf8', timeout: LIST_TIMEOUT_MS }, (error, stdout) => resolve(error === null && /(?:^|\s)-icanon\b/.test(stdout)))
  })
}

interface Row {
  pid: number
  ppid: number
  pgid: number
  tpgid: number
  tty: string
  /** How long it runs, in milliseconds; ps counts whole seconds. */
  age: number
  args: string
}

/** `[[dd-]hh:]mm:ss` in milliseconds. */
function ageOf(etime: string): number {
  const [days, time] = etime.includes('-') ? (etime.split('-') as [string, string]) : ['0', etime]
  return (time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) + Number(days) * 86_400) * 1000
}

/** The processes of a list, without those that ended and wait for their parent to read it. Throws for a list with none. */
function rowsOf(list: string): Row[] {
  const rows: Row[] = []
  for (const line of list.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(\S+)\s+([\d:-]+)\s+(.*)$/.exec(line)
    if (match === null || match[6]!.startsWith('Z')) continue
    rows.push({ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), tpgid: Number(match[4]), tty: match[5]!, age: ageOf(match[7]!), args: match[8]!.trim() })
  }
  if (rows.length === 0) throw new Error('ps named no process')
  return rows
}

const IDLE: RunningCommand = { state: 'idle', command: null }

const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'nu', 'pwsh'])

/** A shell of a Terminal, as its registry started it. */
export interface ShellOfTerminal {
  pid: number
  /** Its name; it counts as a shell, whatever it is. */
  name: string
  /** When the person first ran something in it, by Date.now(); Infinity when they have not. */
  typedAt: number
  /** Jobs known to be the person's, however old: those of the shell that stood here before an `exec`. */
  jobs?: readonly ShellJob[]
}

/** Whether `args` is a shell: `-bash`, `/bin/bash -l`. The shell `name` counts too. */
function isShell(args: string, name: string): boolean {
  const program = posix.basename(args.split(' ', 1)[0] ?? '').replace(/^-/, '')
  return program === name || SHELLS.has(program)
}

/** The line of `row`. A copy the shell made of itself for `$(...)` or a loop has the shell's: then of the program under it. */
function lineOf(rows: readonly Row[], row: Row, shell: Row): string | null {
  let at: Row | undefined = row
  while (at !== undefined && at.args === shell.args) at = rows.find(({ ppid }) => ppid === at?.pid)
  return at?.args ?? null
}

/** The command whose group holds the terminal instead of the shell's; null when the shell holds it. */
function inForeground(rows: readonly Row[], shell: Row): RunningCommand | null {
  if (shell.tpgid <= 0 || shell.tpgid === shell.pgid) return null
  const group = rows.filter((row) => row.pgid === shell.tpgid)
  const first = group.find((row) => row.pid === row.pgid) ?? group[0]
  return first === undefined ? null : { state: 'running', command: lineOf(rows, first, shell) }
}

/** Whether `row` started after the person first ran something, give or take the second ps counts in: when in doubt it is theirs. */
const ofThePerson = (row: Row, { typedAt }: ShellOfTerminal, now: number): boolean => now - row.age + 1000 >= typedAt

/** Whether another program or shell stands where the shell was started as `line`: `exec zsh`, also out of an alias. */
export function isReplaced(list: string, pid: number, line: string): boolean {
  const shell = rowsOf(list).find((row) => row.pid === pid)
  return shell !== undefined && shell.args !== line
}

/** What runs in a shell that says nothing of itself, by the list of processes read at `now`. */
export async function commandInShell(list: string, of: ShellOfTerminal, reads: (tty: string) => Promise<boolean> = readsKeys, now = Date.now()): Promise<RunningCommand> {
  const rows = rowsOf(list)
  const shell = rows.find((row) => row.pid === of.pid)
  if (shell === undefined) return IDLE
  const holder = inForeground(rows, shell)
  if (holder !== null) return holder
  // `exec ssh host`: the program took the place of the shell.
  if (!isShell(shell.args, of.name)) return { state: 'running', command: shell.args }
  const children = rows.filter((row) => row.ppid === shell.pid && row.tty === shell.tty)
  const inside = children.find((row) => row.pgid === shell.pgid)
  if (inside !== undefined && !(await reads(shell.tty))) return { state: 'running', command: lineOf(rows, inside, shell) }
  const known = (row: Row): ShellJob | undefined => of.jobs?.find(({ pid }) => pid === row.pid)
  const job = children.find((row) => row.pgid !== shell.pgid && (known(row) !== undefined || ofThePerson(row, of, now)))
  return job === undefined ? IDLE : { state: 'background', command: known(job)?.hidden === true ? null : lineOf(rows, job, shell) }
}

/**
 * What runs in a zsh at its prompt that says which jobs it has: a program a key opened there (an editor for the line), or
 * the first of its jobs that is still there. The pid of a job that ended may be another program's by now: it is not under
 * the shell.
 */
export function commandAtPrompt(list: string, of: ShellOfTerminal, jobs: readonly ShellJob[], now = Date.now()): RunningCommand {
  const rows = rowsOf(list)
  const shell = rows.find((row) => row.pid === of.pid)
  if (shell === undefined) return IDLE
  const holder = inForeground(rows, shell)
  if (holder !== null) return holder
  for (const row of rows) {
    const job = row.ppid === shell.pid && ofThePerson(row, of, now) ? jobs.find(({ pid }) => pid === row.pid) : undefined
    if (job !== undefined) return { state: 'background', command: job.hidden ? null : lineOf(rows, row, shell) }
  }
  return IDLE
}
