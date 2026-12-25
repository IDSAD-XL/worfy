// What a Session reads to tell a quiet turn (worfy-stuck-agents ticket 03; the rule is quietFor of
// src/shared/agent/quiet.ts): how often it looks, and the signs of life that are no events of its agent.
//
// Those are read only from the file system, and only once the agent's events alone say the turn is quiet:
// - the output files of the Session's live background tasks, named by the tool results that started them
//   (src/main/autopilot/task-output.ts);
// - the output of a gate running in the Session's worktree, or in one of those in the folder of a scheduled run over
//   several repositories (worfy-polish ticket 342): `.run-<tag>-<pid>.out` in the state folder of
//   the Gate (harness/hooks/gate.mjs, captured()), `tag` as src/main/gate/state.ts computes it;
// - the e2e lock of the Project's Profile (`workflow.e2e_lock`), held by a process that runs: its
//   holder.json names the pid, the host and the gate's child (harness/lib/e2e-lock.cjs).
// A read that fails is no sign of life: the turn is then judged by its events, as before.
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { hostname } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { QUIET_MARK_MS, type QuietFacts } from '../../../shared/agent/quiet'
import { outputMarks } from '../../autopilot/task-output'
import { gateTag } from '../../gate/state'
import { currentHarness } from '../../harness/locate'
import { harnessScriptEnv } from '../../harness/script-env'
import { claudeHome } from '../../storage/paths'
import { readPipelineProfile } from '../../workflow/profile'

/** How often a Session in a turn looks whether it went quiet: once a minute, so `quiet` goes out at most that often. */
export const QUIET_LOOK_MS = 60_000

/**
 * A look that comes this long after the one before it, or after the last sign of life, tells that the computer slept
 * between them (worfy-polish ticket 420): one whole look is missing. A main process that was busy for seconds stays
 * far below it. Not powerMonitor's `resume`: on waking, an overdue timer may run before that event comes.
 */
export const SLEEP_GAP_MS = 2 * QUIET_LOOK_MS

/** How long the computer slept between a look at `last` and `now`: all the time between them, once it is over `sleepMs`; else 0. */
export function sleptBetween(last: number, now: number, sleepMs: number): number {
  const gap = now - last
  return gap > sleepMs ? gap : 0
}

/** Where the signs of life outside the agent's events are looked for. */
export interface QuietPlace {
  /** The Session's folder: the worktree whose gate counts, and the root of the Profile. */
  cwd: string
  /** The output file of each live background task of the Session that a tool result named, by task id. */
  taskOutputs: ReadonlyMap<string, string>
}

export type OutsideSigns = Pick<QuietFacts, 'taskOutputAt' | 'gateOutputAt' | 'e2eLockHeld'>

/** No sign of life outside the events. */
export const NO_OUTSIDE_SIGNS: OutsideSigns = { taskOutputAt: null, gateOutputAt: null, e2eLockHeld: false }

/** How a Session watches its turns for quiet; tests give their own threshold, period, clock and signs. */
export interface QuietWatch {
  /** After how long without a sign of life the turn is marked quiet. */
  markMs: number
  /** How often a Session in a turn looks. */
  lookMs: number
  /** After how long without a look the computer slept meanwhile (SLEEP_GAP_MS). */
  sleepMs: number
  now: () => number
  /** The signs of life outside the agent's events; never rejects. */
  outside: (place: QuietPlace) => Promise<OutsideSigns>
}

/** The app's watch, one per Session: the Profile's e2e lock is read once, at the first look that needs it. */
export function defaultQuietWatch(): QuietWatch {
  return { markMs: QUIET_MARK_MS, lookMs: QUIET_LOOK_MS, sleepMs: SLEEP_GAP_MS, now: () => Date.now(), outside: outsideSignsReader() }
}

/**
 * Reads the signs of life of a place; the e2e lock's folder is asked of the Profile until one read answers, then
 * kept (a Session's folder does not change). A read that fails (`lockFolderOf` rejects) counts as no lock this time
 * and is asked again at the next read. `gateDir`: the Gate's folder of the Harness on the machine now, looked for
 * at each read.
 */
export function outsideSignsReader(
  lockFolderOf: (cwd: string) => Promise<string | null> = profileLockFolder,
  gateDir: () => string = () => currentHarness().gateDir,
): (place: QuietPlace) => Promise<OutsideSigns> {
  let folder: Promise<string | null> | null = null
  return async (place) => {
    const asked = (folder ??= Promise.resolve().then(() => lockFolderOf(place.cwd)))
    const lockFolder = asked.catch(() => {
      // Only this read's failure is forgotten: a read started after it is kept.
      if (folder === asked) folder = null
      return null
    })
    const [gateAt, lock] = await Promise.all([gateOutputAt(place.cwd, gateDir), lockFolder])
    return { taskOutputAt: taskOutputAt(place.taskOutputs), gateOutputAt: gateAt, e2eLockHeld: lock !== null && (await lockHeld(lock)) }
  }
}

const latest = (times: readonly number[]): number | null => (times.length === 0 ? null : Math.max(...times))

/** The latest change of the output files of the live background tasks; null when none can be read. */
export function taskOutputAt(files: ReadonlyMap<string, string>): number | null {
  const marks = outputMarks(files, [...files.keys()].map((taskId) => ({ taskId })))
  return latest([...marks.values()].flatMap((mark) => (mark === null ? [] : [mark.mtimeMs])))
}

/**
 * The latest change of an output file of a gate running in the worktree `cwd`, or in one in the folder `cwd`
 * of a run (worktreesAt); null when there is none.
 * shortcut: on Windows the gate runs its commands through cmd.exe and reads their output from a pipe (throughCmd of
 * harness/hooks/gate.mjs); only one started without cmd.exe (an .exe or .com) writes a `.run-*.out`. pnpm is a .cmd,
 * so there this sign almost never fires.
 */
export async function gateOutputAt(cwd: string, gateDir: () => string = () => currentHarness().gateDir): Promise<number | null> {
  try {
    const state = join(gateDir(), 'state')
    // The Gate's tag is of the worktree as git names it: its real path.
    const prefixes = (await worktreesAt(await realpath(cwd))).map((worktree) => `.run-${gateTag(worktree)}-`)
    const names = (await readdir(state)).filter((name) => prefixes.some((prefix) => name.startsWith(prefix)) && name.endsWith('.out'))
    const times = await Promise.all(names.map((name) => stat(join(state, name)).then((info) => info.mtimeMs, () => null)))
    return latest(times.filter((time): time is number => time !== null))
  } catch {
    return null
  }
}

/**
 * The worktree at `folder` itself; for a folder of `.claude/worktrees` that holds no `.git` (a run over several
 * repositories) the worktrees in it. No link is followed.
 * shortcut: three folders deep, as this looks once a minute; a repository deeper in its Project gives no sign.
 */
async function worktreesAt(folder: string, deep = basename(dirname(folder)) === 'worktrees' ? 3 : 0): Promise<string[]> {
  const entries = deep === 0 ? [] : await readdir(folder, { withFileTypes: true })
  if (deep === 0 || entries.some(({ name }) => name === '.git')) return [folder]
  return (await Promise.all(entries.flatMap((entry) => (entry.isDirectory() ? [worktreesAt(join(folder, entry.name), deep - 1)] : [])))).flat()
}

/** Whether a process with this pid runs on this machine. */
function running(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it runs, under another user.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Whether the e2e lock in `folder` is held by a process that runs: its holder.json names this machine (or no
 * machine) and a pid, or the gate's child, that runs. A lock without a holder.json, or of another machine, is not.
 * shortcut: a pid Windows has handed to a new process counts as the holder; e2e-lock.cjs compares start times.
 */
export async function lockHeld(folder: string): Promise<boolean> {
  try {
    const holder: unknown = JSON.parse(await readFile(join(folder, 'holder.json'), 'utf8'))
    if (typeof holder !== 'object' || holder === null) return false
    const { pid, host, child } = holder as { pid?: unknown; host?: unknown; child?: unknown }
    if (host !== undefined && host !== hostname()) return false
    return running(pid) || running(child)
  } catch {
    return false
  }
}

/**
 * The e2e lock of the Profile of `cwd` (`workflow.e2e_lock`); null when the Profile names none or the folder is in
 * no Project (`miss: 'none'`). A read that failed (`miss: 'failed'`: the script did not run or answered wrong)
 * rejects, so that the reader asks again.
 */
export async function profileLockFolder(
  cwd: string,
  read: (cwd: string) => Promise<Awaited<ReturnType<typeof readPipelineProfile>>> = async (root) =>
    readPipelineProfile({ root, claudeHome: claudeHome(), env: await harnessScriptEnv() }),
): Promise<string | null> {
  const answer = await read(cwd)
  if (answer.ok) return answer.profile.e2eLock
  if (answer.miss === 'none') return null
  throw new Error(`could not read the Profile of ${cwd}: ${answer.reason}`)
}
