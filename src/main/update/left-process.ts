// Whether a process worfy started for an Update still runs, asked by a later worfy (worfy-polish ticket 531): a step of
// a build that a crash of worfy left at work, and the helper of a restart. The one that started it wrote its pid down
// and when (`StartedProcess`), and is gone.
//
// A pid alone does not tell: the system gives it out again, on Windows soon. So a process with that pid is the one
// written down only when it did not start after it was written down. Off Windows each of these leads a process group
// (spawned `detached`), and the group is asked for: the leader may be gone while what it started goes on, and a pid is
// not given out again while a group has it.
import { z } from 'zod'
import { powershellScriptCommand, runFile } from '../agent/env'

/** A process worfy started: its pid, and when that was written down, right after its start. */
export const startedProcessSchema = z.object({ pid: z.number().int().positive(), at: z.iso.datetime() })
export type StartedProcess = z.infer<typeof startedProcessSchema>

export const startedNow = (pid: number): StartedProcess => ({ pid, at: new Date().toISOString() })

/** `ps` counts whole seconds, and the clocks of the two readings are not one. */
const SLACK_MS = 2000
const PS_TIMEOUT_MS = 5000

/** Prints when the process with the pid in WORFY_PID started, or nothing when there is none. */
const START_TIME_SCRIPT = "$p = Get-Process -Id $env:WORFY_PID -ErrorAction SilentlyContinue; if ($p) { $p.StartTime.ToUniversalTime().ToString('o') }"

/** `[[dd-]hh:]mm:ss`, the column etime of ps, in ms; null for anything else. */
export function elapsedMs(etime: string): number | null {
  const match = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/u.exec(etime.trim())
  if (match === null) return null
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0)) as [number, number, number, number]
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000
}

/** When the process started (ms), `gone` when there is none with the pid, or null when the system does not say. */
export type StartOf = (pid: number, platform: NodeJS.Platform) => Promise<number | 'gone' | null>

const startOf: StartOf = (pid, platform) =>
  new Promise((resolve) => {
    if (platform === 'win32') {
      const { file, args, options } = powershellScriptCommand(process.env.SystemRoot, START_TIME_SCRIPT, { WORFY_PID: String(pid) })
      runFile(file, args, options, (error, stdout) => {
        const at = Date.parse(stdout.trim())
        resolve(!Number.isNaN(at) ? at : error === null ? 'gone' : null)
      })
      return
    }
    runFile('ps', ['-o', 'etime=', '-p', String(pid)], { encoding: 'utf8', timeout: PS_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      const elapsed = elapsedMs(stdout)
      if (elapsed !== null) resolve(Date.now() - elapsed)
      // ps ends with 1 when it lists nothing.
      else resolve(stdout.trim() === '' && (error === null || error.code === 1) ? 'gone' : null)
    })
  })

/** Whether `started`, or off Windows anything of its group, still runs. Not known counts as running. */
export async function stillRuns(started: StartedProcess, platform: NodeJS.Platform = process.platform, start: StartOf = startOf): Promise<boolean> {
  const windows = platform === 'win32'
  try {
    process.kill(windows ? started.pid : -started.pid, 0)
  } catch {
    // None there, or another user's (EPERM): not one worfy started.
    return false
  }
  const at = await start(started.pid, platform)
  if (at === 'gone') return !windows
  return at === null || at <= Date.parse(started.at) + SLACK_MS
}
