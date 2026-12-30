// The commands worfy runs from its own copy, `codex` and `claude`, when worfy falls over (worfy-polish ticket 604). Their time
// limits end with worfy, and so does the list the exit of worfy ends (endOnExit, src/main/workflow/profile.ts): one that hangs
// went on, the next worfy knew nothing of it, and an Update waited two minutes for it and refused.
//
// So each is written down while it runs, its pid and when it was started, in `commands` of the state of Update. What stands
// there at a start was left by the worfy before. A pid alone does not tell (./left-process.ts): a process is stopped only when it
// started when the command did. Nothing else is touched, and one whose start the system does not say stays written down.
//
// A write holds main, on Windows up to half a second while another program has the file. So only a start is written at once, for
// worfy may fall over any moment; an end waits for the next write. One that is never written costs a look at the next start.
import { noteCopyCommands } from '../workflow/profile'
import { SLACK_MS, startedNow, startOf, type StartedProcess, type StartOf } from './left-process'
import { changeUpdateState, readUpdateState } from './state'

/** How long a command has to end after SIGTERM before SIGKILL, and how often it is looked at meanwhile. */
const END_WAIT_MS = 5_000
const LOOK_MS = 250
/** How long the end of a command waits for another write to go with. */
const LATER_MS = 2_000

export interface LeftCommandsOptions {
  waitMs?: number
  laterMs?: number
  platform?: NodeJS.Platform
  start?: StartOf
}

/**
 * Stops the commands an earlier worfy left at work by the state of Update in `file`, and writes down those of this one from now
 * on. Settles when the earlier ones are dealt with; never rejects.
 */
export async function followCopyCommands(file: string, { waitMs = END_WAIT_MS, laterMs = LATER_MS, platform = process.platform, start = startOf }: LeftCommandsOptions = {}): Promise<void> {
  const commands = new Set<StartedProcess>()
  let later: NodeJS.Timeout | undefined
  const write = (): void => {
    clearTimeout(later)
    later = undefined
    try {
      changeUpdateState((state) => {
        const next = { ...state }
        delete next.commands
        return commands.size === 0 ? next : { ...next, commands: [...commands] }
      }, file)
    } catch (error) {
      console.warn('[update] the commands that run could not be written down', error)
    }
  }
  let left: readonly StartedProcess[] = []
  try {
    left = readUpdateState(file).commands ?? []
  } catch (error) {
    console.warn('[update] the commands an earlier worfy left could not be read', error)
  }
  for (const each of left) commands.add(each)
  noteCopyCommands((pid) => {
    const started = startedNow(pid)
    commands.add(started)
    write()
    return () => {
      // The quit does not wait for it.
      if (commands.delete(started)) later ??= setTimeout(write, laterMs).unref()
    }
  })

  /** Whether the process with the pid is the one written down; null when the system does not say. */
  const isIt = async ({ pid, at }: StartedProcess): Promise<boolean | null> => {
    const asked = Date.now()
    const began = await start(pid, platform)
    if (began === null || began === 'gone') return began === null ? null : false
    // `ps` says how long ago it was, so a slow answer puts the start later than it was.
    const lag = began - Date.parse(at)
    return lag >= -SLACK_MS && lag <= SLACK_MS + (Date.now() - asked)
  }
  const stop = async (each: StartedProcess): Promise<void> => {
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      // Right before the signal: it may have ended, and its pid be another's.
      const it = await isIt(each)
      if (it === null) return
      if (!it) break
      try {
        process.kill(each.pid, signal)
        console.warn(`[update] a command an earlier worfy left at work (process ${each.pid}) gets ${signal}`)
      } catch {
        // Gone meanwhile.
        break
      }
      const until = Date.now() + waitMs
      while (Date.now() < until && (await isIt(each)) === true) await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
    }
    commands.delete(each)
  }
  await Promise.all(left.map(stop))
  if (left.length > 0) write()
}
