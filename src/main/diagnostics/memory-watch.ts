// The memory of the computer while agents work (worfy-polish ticket 550). About 50 agents, each with its own type check
// and lint, once took more than the whole memory of a Mac, and macOS stopped every app, worfy too, with no word before.
// This says it earlier: which Session uses the memory and with which programs. The windows show it as a toast with
// "Interrupt" and "Open" (src/renderer/memory/MemoryPressure.tsx), memory-watch-app.ts wires it into the app.
//
// What it costs: while a Session works, a read of the system's own numbers every WATCH_MS, with no process started.
// While no Session works there is no timer. Only when the memory is short is the list of processes read, at most once in
// LIST_MS, and on macOS the system's own word on its memory with each read (`sysctl`, a few ms).
//
// When it warns. `available` is what a new process can get without another one being swapped out (availableKb), not the
// figure "free", which is near zero on any Mac that has run for a day. Low is less than LOW_SHARE of the memory, and on
// macOS only when macOS does not call its memory normal: a small Mac works for days with a tenth available.
//
// No flicker: a warning comes after LOW_TICKS low reads in a row and goes after CALM_TICKS calm ones, and calm begins
// at CALM_SHARE, above LOW_SHARE. Between the two everything stays as it is. The word of macOS may go to and fro: a Session
// a warning has let go is not named again for AGAIN_MS, unless the memory runs out much further. The warning names one Session and stays with
// it while that Session uses SESSION_SHARE of the memory; no Session does — another program took it, and worfy has
// nothing to stop, so it says nothing.
import { randomUUID } from 'node:crypto'
import type { MemoryWarning } from '../../shared/memory'

export const WATCH_MS = 5_000
export const LIST_MS = 30_000
/** The same share as the Harness's (harness/lib/computer-memory.cjs, LOW_SHARE); test/unit/memory-watch.test.ts holds them together. */
export const LOW_SHARE = 0.15
export const CALM_SHARE = 0.2
export const LOW_TICKS = 2
export const CALM_TICKS = 3
/** How long a Session a warning has let go is not named again, unless less than MUCH_LESS is available. */
export const AGAIN_MS = 5 * 60_000
/** Under this share there is no time to wait. */
const MUCH_LESS = LOW_SHARE / 2
/** Below this share of the memory a Session is not the reason it runs out. */
export const SESSION_SHARE = 0.1
/** How many programs a warning names. */
const NAMED_PROGRAMS = 3

/** The computer's memory in KB. */
export interface ComputerMemory {
  totalKb: number
  availableKb: number
}

/** The numbers of Electron's process.getSystemMemoryInfo() used here, in KB; which are there depends on the system. */
export interface SystemMemory {
  total: number
  free: number
  /** Linux. */
  available?: number
  /** macOS. */
  fileBacked?: number
  purgeable?: number
}

/**
 * What a new process can get: Linux says it itself; on macOS the free pages, and those of files and the purgeable ones,
 * which macOS gives up first; on Windows `free` is the available physical memory already, its cache of files in it.
 */
export function computerMemory(platform: NodeJS.Platform, info: SystemMemory): ComputerMemory | null {
  const availableKb = platform === 'darwin' ? info.free + (info.fileBacked ?? 0) + (info.purgeable ?? 0) : platform === 'linux' ? (info.available ?? info.free) : info.free
  return Number.isFinite(availableKb) && info.total > 0 ? { totalKb: info.total, availableKb } : null
}

/** One process of the computer. */
export interface ProcessRow {
  pid: number
  ppid: number
  rssKb: number
  /** Its command line, as the system gives it. */
  command: string
}

/** `ps` on macOS and Linux: the width of the last column is not limited when the output is not a terminal. */
export const PS_ARGS: readonly string[] = ['-axo', 'pid=,ppid=,rss=,args=']

/** The Windows PowerShell script of the same list, as JSON; the start of a command line is enough to name the program. */
export const WINDOWS_LIST_SCRIPT =
  "Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, WorkingSetSize, @{ Name = 'Command'; Expression = { $line = if ($_.CommandLine) { $_.CommandLine } else { $_.Name }; if ($line.Length -gt 400) { $line.Substring(0, 400) } else { $line } } } | ConvertTo-Json -Compress"

const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null)

/** The processes of a listing: PS_ARGS elsewhere, WINDOWS_LIST_SCRIPT on Windows. Throws for JSON that is torn. */
export function processRows(platform: NodeJS.Platform, listing: string): ProcessRow[] {
  if (platform !== 'win32') {
    return listing.split('\n').flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/u.exec(line)
      return match === null ? [] : [{ pid: Number(match[1]), ppid: Number(match[2]), rssKb: Number(match[3]), command: match[4] ?? '' }]
    })
  }
  const text = listing.trim()
  const parsed: unknown = text === '' ? [] : JSON.parse(text)
  return (Array.isArray(parsed) ? parsed : [parsed]).flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return []
    const fields = item as Record<string, unknown>
    const pid = count(fields.ProcessId)
    const ppid = count(fields.ParentProcessId)
    const bytes = count(fields.WorkingSetSize)
    return pid === null || ppid === null || bytes === null ? [] : [{ pid, ppid, rssKb: bytes / 1024, command: typeof fields.Command === 'string' ? fields.Command : '' }]
  })
}

/** Programs that run a script: the script is what a person knows. */
const RUNTIMES: ReadonlySet<string> = new Set(['node', 'bun', 'deno', 'python', 'python3'])
/** File names that say nothing: the package they lie in does. */
const EMPTY_NAMES: ReadonlySet<string> = new Set(['cli', 'index', 'main', 'bin', 'run', 'start'])
/** The options of a runtime with a value in the next word, which is no script. */
const VALUE_OPTIONS: ReadonlySet<string> = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '--env-file-if-exists', '-C', '--conditions', '--title', '-W', '-X'])
/** Its options with no value: any other one may have its value in the next word, or is code. */
const BARE_OPTIONS: ReadonlySet<string> = new Set([
  ...['--enable-source-maps', '--expose-gc', '--inspect', '--inspect-brk', '--test', '--watch', '--trace-warnings', '--trace-deprecation', '--trace-uncaught', '--throw-deprecation'],
  ...['--pending-deprecation', '--preserve-symlinks', '--preserve-symlinks-main', '--experimental-vm-modules', '--experimental-strip-types', '--experimental-transform-types', '--bun'],
  ...['--no-warnings', '--no-deprecation', '-B', '-E', '-I', '-O', '-s', '-u'],
])
/** What a name of a program may hold: anything else may be a piece of somebody's text. */
const PLAIN_NAME = /^[\w.@+-]{1,40}$/u
/** A file in a folder of programs: the path ends there, whatever follows. */
const IN_BIN = /[\\/]s?bin[\\/][^\\/]+$/u
/** A script by its extension: a path cut at a space has none. */
const SCRIPT = /[\\/][^\\/]+\.(?:[cm]?[jt]sx?|py)$/u

/** A path that ends in an agent. */
const AGENT = /[\\/](claude|codex)(?:\.exe)?"?$/iu

/** The name of a program or script at `path`, without its folders and its extension; null for what is no plain name. */
function nameAt(path: string): string | null {
  const name = (path.split(/[\\/]/u).at(-1) ?? '').replace(/\.(?:exe|cmd|[cm]?[jt]sx?|py)$/iu, '')
  return PLAIN_NAME.test(name) ? name : null
}

/** The program of a package in a `node_modules` folder of the script at `path`, which may hold a space. */
function packageIn(path: string): string | null {
  const tail = /node_modules[\\/]((?!\.pnpm)[^\s"']+)/u.exec(path)?.[1]
  if (tail === undefined) return null
  // `.bin/eslint` and `typescript/bin/tsc` are programs; any other file of a package is a piece of it.
  const program = /(?:^|[\\/])\.?bin[\\/]([^\\/]+)$/u.exec(tail)?.[1]
  const name = program === undefined ? null : nameAt(program)
  if (name !== null && !EMPTY_NAMES.has(name)) return name
  const [scope = '', inScope = ''] = tail.split(/[\\/]/u)
  return nameAt(scope.startsWith('@') ? inScope : scope)
}

/** How many words the path at the start of `words` takes: `ps` does not quote one with a space in it. */
function pathWords(words: readonly string[]): number {
  const first = words[0] ?? ''
  if (!/[\\/]/u.test(first) || IN_BIN.test(first)) return 1
  let taken = 1
  for (let at = 1; at < Math.min(words.length, 8); at += 1) {
    const word = words[at] ?? ''
    // An option or another whole path: the arguments have begun.
    if (/^(?:[-/\\"(]|[A-Za-z]:[\\/])/u.test(word)) break
    if (/[\\/]/u.test(word)) taken = at + 1
  }
  return taken
}

/** The script at the start of `words`, by its package or its file. */
function scriptAt(words: readonly string[]): string | null {
  const word = words[0] ?? ''
  if (SCRIPT.test(word)) return packageIn(word) ?? nameAt(word)
  // An agent's script has no extension. With a word after it that is no option it may be a folder cut at a space.
  if (IN_BIN.test(word) && AGENT.test(word) && /^(?:-|$)/u.test(words[1] ?? '')) return nameAt(word)
  // The rest of a path cut at a space, up to the arguments that can be told from it.
  return packageIn(words.slice(0, pathWords(words)).join(' '))
}

/** The script a runtime runs by its arguments; null when that is not sure. */
function scriptOf(args: readonly string[]): string | null {
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at] ?? ''
    if (!word.startsWith('-')) return scriptAt(args.slice(at))
    if (word === '-m') return nameAt((args[at + 1] ?? '').split('.')[0] ?? '')
    if (VALUE_OPTIONS.has(word)) at += 1
    // `--name=value` holds its value, unless that value is the code; an option not known here may take the next word.
    else if (!BARE_OPTIONS.has(word) && (!/^--[\w-]+=/u.test(word) || /^--(?:eval|print)=/u.test(word))) return null
  }
  return null
}

/**
 * The program of a command line in one word: `tsc` for `node /repo/node_modules/typescript/bin/tsc --noEmit`. Never an
 * argument, which can hold a token or a person's text, nor a piece of a path with a space: where the line does not say
 * for sure, the runtime, or "another program".
 */
export function programOf(command: string): string {
  const words = [...command.matchAll(/"([^"]*)"|(\S+)/gu)].map((match) => match[1] ?? match[2] ?? '')
  const taken = command.startsWith('"') ? 1 : pathWords(words)
  const path = words.slice(0, taken).join(' ')
  const name = nameAt(path)
  const runtime = name !== null && RUNTIMES.has(name.toLowerCase())
  // `/opt/tools/git clone work/bin/claude` reads as a path with spaces too.
  if (name === null || (taken > 1 && !runtime && (!IN_BIN.test(path) || AGENT.test(path)))) return 'another program'
  if (!runtime) return name
  // A worker of vitest names itself: `node (vitest 3)`.
  const titled = /^\((\w+)/u.exec(words[taken] ?? '')?.[1]
  return titled ?? scriptOf(words.slice(taken)) ?? name
}

/**
 * How the line of an agent worfy started begins, its folders with a space too: all before the first option, or before the
 * subcommand worfy starts Codex with (src/main/vendors/codex/launch.ts). Null for another line.
 */
function agentStart(command: string): string | null {
  const start = command.split(/\s(?:-|app-server(?:\s|$))/u, 1)[0] ?? ''
  return AGENT.test(start) ? start : null
}

/** A Session whose agent works: what it is called, and the processes worfy started for it. */
export interface WorkingSession {
  id: string
  who: string
  pids: readonly number[]
}

/** What the processes of a Session use: `pids` and everything started under them. */
export function usageUnder(rows: readonly ProcessRow[], pids: readonly number[]): { usedKb: number; programs: MemoryWarning['programs'] } {
  const byPid = new Map(rows.map((row) => [row.pid, row]))
  const children = new Map<number, ProcessRow[]>()
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row])
  // A Set grows while it is walked, and holds each process once: a pid given out again can close a circle on Windows.
  const under = new Set(pids.flatMap((pid) => byPid.get(pid) ?? []))
  for (const row of under) for (const child of children.get(row.pid) ?? []) under.add(child)
  // `pids` are the agents themselves: their path is known whole, also where one of them starts itself again.
  const agents = pids.flatMap((pid) => agentStart(byPid.get(pid)?.command ?? '') ?? [])
  const programs = new Map<string, { count: number; usedKb: number }>()
  let usedKb = 0
  for (const row of under) {
    usedKb += row.rssKb
    const agent = agents.find((start) => row.command === start || row.command.startsWith(`${start} `))
    const name = (agent === undefined ? undefined : AGENT.exec(agent)?.[1]?.toLowerCase()) ?? programOf(row.command)
    const known = programs.get(name) ?? { count: 0, usedKb: 0 }
    programs.set(name, { count: known.count + 1, usedKb: known.usedKb + row.rssKb })
  }
  const largest = [...programs].sort(([, a], [, b]) => b.usedKb - a.usedKb).slice(0, NAMED_PROGRAMS)
  return { usedKb, programs: largest.map(([name, each]) => ({ name, count: each.count })) }
}

export interface MemoryWatchDeps {
  /** The Sessions that work now: a turn runs, or background tasks do. */
  sessions(): readonly WorkingSession[]
  /** The computer's memory; null when it cannot be told. */
  read(): ComputerMemory | null
  /** Whether the system itself calls its memory normal, though little is available: macOS alone says so. */
  saysNormal(): Promise<boolean>
  /** Every process of the computer. */
  list(): Promise<readonly ProcessRow[]>
  /** A warning came, took another's place, or went (null). */
  changed(warning: MemoryWarning | null): void
  now?: () => number
  warn?: (message: string) => void
}

export class MemoryWatch {
  private timer: ReturnType<typeof setInterval> | undefined
  private warningValue: MemoryWarning | null = null
  private lowTicks = 0
  private calmTicks = 0
  /** Reads in a row in which the Session of the warning did not work: between two turns it does not for a moment. */
  private idleTicks = 0
  private listedAt = Number.NEGATIVE_INFINITY
  /** The Session a warning named last, and when it let it go; see AGAIN_MS. */
  private letGo: { sessionId: string; at: number } | null = null
  /** The read under way: one that takes longer than WATCH_MS is not started twice. */
  private ticking: Promise<void> | null = null
  /** What failed last, so that a read that keeps failing is logged once. */
  private failed: string | null = null

  constructor(private readonly deps: MemoryWatchDeps) {}

  /** Whether the timer runs. */
  get running(): boolean {
    return this.timer !== undefined
  }

  /** The warning that stands, for a window that has just opened. */
  get warning(): MemoryWarning | null {
    return this.warningValue
  }

  /**
   * A person's Interrupt ended the work of the Session: a warning that names it goes at once, whatever the memory. A Session
   * that goes on straight after would hold it for good otherwise, in windows that closed its toast with the Interrupt. Is
   * the memory short for longer than AGAIN_MS, the next warning comes (worfy-polish ticket 582).
   */
  interrupted(sessionId: string): void {
    if (this.warningValue?.sessionId === sessionId) this.tell(null)
  }

  /** A Session may have begun to work: starts the timer when one does. Cheap, for every event of a Session. */
  wake(): void {
    if (this.timer !== undefined || this.deps.sessions().length === 0) return
    this.timer = setInterval(() => void this.tick(), WATCH_MS)
    // Never what keeps a process alive.
    this.timer.unref?.()
  }

  stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
  }

  /** One read; the timer's, and a test's. */
  tick(): Promise<void> {
    this.ticking ??= this.look()
      .catch((error: unknown) => this.fail(error))
      .finally(() => (this.ticking = null))
    return this.ticking
  }

  private fail(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    if (message !== this.failed) (this.deps.warn ?? console.warn)(`[memory] the memory of the computer could not be read: ${message}`)
    this.failed = message
  }

  private async look(): Promise<void> {
    const sessions = this.deps.sessions()
    if (sessions.length === 0 && this.warningValue === null) {
      this.lowTicks = 0
      this.stop()
      return
    }
    const memory = this.deps.read()
    if (memory === null) return
    const share = memory.availableKb / memory.totalKb
    const calm = sessions.length === 0 || share >= CALM_SHARE || (await this.deps.saysNormal())
    this.calmTicks = calm ? this.calmTicks + 1 : 0
    this.lowTicks = !calm && share < LOW_SHARE ? this.lowTicks + 1 : 0
    const warning = this.warningValue
    if (warning === null) {
      if (this.lowTicks >= LOW_TICKS && this.mayList()) await this.name(memory, sessions)
      return
    }
    if (this.calmTicks >= CALM_TICKS) {
      this.tell(null)
      return
    }
    this.idleTicks = sessions.some((session) => session.id === warning.sessionId) ? 0 : this.idleTicks + 1
    if (!calm && (this.idleTicks >= CALM_TICKS || this.mayList())) await this.name(memory, sessions)
  }

  private mayList(): boolean {
    return (this.deps.now ?? Date.now)() - this.listedAt >= LIST_MS
  }

  /** Reads the processes and names the Session that uses the most: the one named already, while it still uses enough. */
  private async name(memory: ComputerMemory, sessions: readonly WorkingSession[]): Promise<void> {
    this.listedAt = (this.deps.now ?? Date.now)()
    const rows = await this.deps.list()
    this.failed = null
    const users = sessions
      .map((session) => ({ session, ...usageUnder(rows, session.pids) }))
      .filter((user) => user.usedKb >= memory.totalKb * SESSION_SHARE)
      .sort((a, b) => b.usedKb - a.usedKb)
    if (users.some((user) => user.session.id === this.warningValue?.sessionId)) return
    const [top] = users
    const rests = top !== undefined && this.letGo?.sessionId === top.session.id && this.listedAt - this.letGo.at < AGAIN_MS && memory.availableKb >= memory.totalKb * MUCH_LESS
    if (top !== undefined && !rests) {
      this.tell({ id: randomUUID(), sessionId: top.session.id, who: top.session.who, ...memory, usedKb: top.usedKb, programs: top.programs })
    } else if (this.warningValue !== null) this.tell(null)
  }

  private tell(warning: MemoryWarning | null): void {
    if (this.warningValue !== null) this.letGo = { sessionId: this.warningValue.sessionId, at: (this.deps.now ?? Date.now)() }
    this.warningValue = warning
    this.calmTicks = 0
    this.idleTicks = 0
    this.deps.changed(warning)
  }
}
