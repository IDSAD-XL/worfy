// The end of the stdio servers of the Integrations: of all of them when worfy quits (worfy-polish ticket 440), and of one
// whose connection closes while worfy goes on — its Integration removed, a new connection in its place, a failed
// `initialize` (ticket 470). The MCP SDK's own close (StdioClientTransport.close: stdin ends, SIGTERM 2 s later, SIGKILL
// 2 s after that) runs on timers of worfy's process, so on a quit that waits for nobody a server that goes on after its
// stdin closed stayed as an orphan, with its port or its browser; and it ends that one process, never those under it.
// Here the servers have END_GRACE_MS to end, and what is left then is killed.
//
// Only worfy's own: the processes the proxy started, and those under them. Off Windows the tree is listed before the
// first server ends — a killed parent's children move to pid 1 — and a process is killed only when its start time is
// still the one of that list, so a pid used again is passed over. On Windows `taskkill /T` takes the tree of a server
// that still runs; it comes before the SDK's SIGTERM, which there ends the cmd.exe of a .cmd shim (npx) alone and
// would leave the server under it.
//
// Not found: what a server that ended before this began had left running, on any system, and on Windows also what
// one that ended by itself during the wait left. When `ps` does not answer, only the servers themselves are killed.
import { execFile, type ChildProcess } from 'node:child_process'
import { killTree } from '../workflow/profile'

/** How long the servers have to end after their stdin closed: past the SDK's SIGTERM at 2 s, and on Windows before it. */
export const END_GRACE_MS = process.platform === 'win32' ? 1500 : 2500
/** How long killed processes may take to be gone. */
const KILLED_MS = 1000
/** How often the processes are looked at. */
const LOOK_MS = 50
/** The time limit of one `ps`. */
const LIST_TIMEOUT_MS = 1000

export interface Listed {
  pid: number
  ppid: number
  /** When it started, as `ps` writes it: with the pid, what tells a process from a later one. */
  started: string
}

/** Every process of the system; none when `ps` fails. */
function listing(): Promise<Listed[]> {
  return new Promise((resolve) => {
    execFile('ps', ['-axo', 'pid=,ppid=,lstart='], { encoding: 'utf8', timeout: LIST_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      if (error !== null) return resolve([])
      resolve(
        stdout.split('\n').flatMap((line) => {
          const [, pid, ppid, started] = /^\s*(\d+)\s+(\d+)\s+(\S.*?)\s*$/u.exec(line) ?? []
          return pid === undefined || ppid === undefined || started === undefined ? [] : [{ pid: Number(pid), ppid: Number(ppid), started }]
        }),
      )
    })
  })
}

/** The processes of `all` with the pids `roots`, and every process under them. */
function treeOf(all: readonly Listed[], roots: readonly number[]): Listed[] {
  const found = new Set(roots)
  for (let before = -1; before !== found.size; ) {
    before = found.size
    for (const each of all) if (found.has(each.ppid)) found.add(each.pid)
  }
  return all.filter((each) => found.has(each.pid))
}

const isRunning = (server: ChildProcess): boolean => server.pid !== undefined && server.exitCode === null && server.signalCode === null

function isThere(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Waits until `done` says so, `limitMs` at most; answers whether it did. */
async function until(done: () => boolean, limitMs: number): Promise<boolean> {
  const last = Date.now() + limitMs
  while (!done()) {
    if (Date.now() >= last) return false
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
  }
  return true
}

/**
 * Ends those of `servers` that still run: `close` closes their stdin, and once `graceMs` is over the ones that go on,
 * and what is found under them, are killed. Settles when they are gone, or a moment after the kill; never rejects.
 * `list` answers every process of the system; tests pass their own.
 */
export async function endServers(servers: readonly ChildProcess[], close: () => void, graceMs = END_GRACE_MS, list = listing): Promise<void> {
  const windows = process.platform === 'win32'
  const running = servers.filter(isRunning)
  const tree = windows || running.length === 0 ? [] : treeOf(await list(), running.flatMap((server) => server.pid ?? []))
  close()
  const gone = (): boolean => !running.some(isRunning) && !tree.some((each) => isThere(each.pid))
  if (await until(gone, graceMs)) return
  if (windows) {
    for (const server of running.filter(isRunning)) killTree(server)
  } else {
    const now = await list()
    const left = tree.filter((each) => now.some((other) => other.pid === each.pid && other.started === each.started))
    for (const { pid } of treeOf(now, left.map((each) => each.pid))) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // It ended meanwhile.
      }
    }
    // Also when `ps` answered nothing: the server itself is known without it.
    for (const server of running.filter(isRunning)) server.kill('SIGKILL')
  }
  if (!(await until(gone, KILLED_MS))) console.warn('[integrations] a stdio server, or a process it started, may be left running')
}
