// Whether a process worfy started for an Update still runs, asked by a later worfy (worfy-polish ticket 531): a step of
// a build that a crash of worfy left at work, and the helper of a restart. The one that started it wrote its pid down
// and when (`StartedProcess`), and is gone.
//
// A pid alone does not tell: the system gives it out again, on Windows soon. So a process with that pid is the one
// written down only when it did not start after it was written down. Off Windows each of these leads a process group
// (spawned `detached`), and the group is asked for: the leader may be gone while what it started goes on, and a pid is
// not given out again while a group has it.
import { uptime as systemUptime } from 'node:os'
import { z } from 'zod'
import { runFile } from '../agent/env'
import { readWindowsProcessStarts } from '../claude-home/registry'

/** A process worfy started: its pid, and when that was written down, right after its start. */
export const startedProcessSchema = z.object({ pid: z.number().int().positive(), at: z.iso.datetime() })
export type StartedProcess = z.infer<typeof startedProcessSchema>

export const startedNow = (pid: number): StartedProcess => ({ pid, at: new Date().toISOString() })

/** `ps` counts whole seconds, and the clocks of the two readings are not one. */
export const SLACK_MS = 2000
const PS_TIMEOUT_MS = 5000

/** A FILETIME (100 ns since 1601) in decimal, in ms since 1970; null when Windows did not give one. */
export const filetimeMs = (filetime: string): number | null => (/^\d+$/u.test(filetime) ? Number(filetime) / 10_000 - 11_644_473_600_000 : null)

/** `[[dd-]hh:]mm:ss`, the column etime of ps, in ms; null for anything else. */
export function elapsedMs(etime: string): number | null {
  const match = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/u.exec(etime.trim())
  if (match === null) return null
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0)) as [number, number, number, number]
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000
}

/** When the process started (ms), `gone` when there is none with the pid, or null when the system does not say. */
export type StartOf = (pid: number, platform: NodeJS.Platform) => Promise<number | 'gone' | null>

export const startOf: StartOf = async (pid, platform) => {
  if (platform === 'win32') {
    try {
      const start = (await readWindowsProcessStarts()([pid])).get(pid)
      return start === undefined ? 'gone' : filetimeMs(start)
    } catch {
      return null
    }
  }
  return new Promise((resolve) => {
    runFile('ps', ['-o', 'etime=', '-p', String(pid)], { encoding: 'utf8', timeout: PS_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      const elapsed = elapsedMs(stdout)
      if (elapsed !== null) resolve(Date.now() - elapsed)
      // ps ends with 1 when it lists nothing.
      else resolve(stdout.trim() === '' && (error === null || error.code === 1) ? 'gone' : null)
    })
  })
}

/**
 * Whether `started`, or off Windows anything of its group, still runs. Not known counts as running. A group whose leader
 * is gone has no start to compare, but one written down before the system started (`uptime`, in seconds) is over: the
 * number belongs to others now.
 */
export async function stillRuns(started: StartedProcess, platform: NodeJS.Platform = process.platform, start: StartOf = startOf, uptime: () => number = systemUptime): Promise<boolean> {
  const windows = platform === 'win32'
  try {
    process.kill(windows ? started.pid : -started.pid, 0)
  } catch {
    // None there, or another user's (EPERM): not one worfy started.
    return false
  }
  const at = await start(started.pid, platform)
  const until = Date.parse(started.at) + SLACK_MS
  if (at === 'gone') return !windows && until >= Date.now() - uptime() * 1000
  return at === null || at <= until
}
