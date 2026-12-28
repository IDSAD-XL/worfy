// The memory watch of the running app (memory-watch.ts): over Electron's numbers of the system, the processes of the
// computer and the app's own Sessions. Its warning goes to every window, and as a system notification while none has
// focus. "Interrupt" of the toast stops the whole work of the Session, its background tasks too (interruptWork): agents in
// the background are what fills the memory, and an interrupt of the turn alone leaves them.
import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import { INTERRUPT_ENDS, tasksWouldEnd } from '../../shared/agent/background-tasks'
import { memoryUserText, type MemoryWarning } from '../../shared/memory'
import { sharedOrchestrators } from '../agent/app-orchestrators'
import { sharedRegistry } from '../agent/app-registry'
import { powershellScriptCommand } from '../agent/env'
import type { SessionRegistry } from '../agent/session/registry'
import { toEveryWindow } from '../broadcast'
import { electronNotifyDeps, NoteDisplay } from '../notify'
import { projectOfFolder } from '../projects/project-of-folder'
import { projectStore } from '../projects/store'
import { emit } from '../ipc/index'
import { memoryPressureChanged } from '../../shared/ipc/memory'
import { computerMemory, MemoryWatch, processRows, PS_ARGS, WINDOWS_LIST_SCRIPT, type ProcessRow, type SystemMemory, type WorkingSession } from './memory-watch'

/** Longer than a list of thousands of processes with their command lines. */
const MAX_LIST_BYTES = 64 * 1024 * 1024

const run = (file: string, args: readonly string[], timeout: number): Promise<string> =>
  new Promise((done, failed) => {
    execFile(file, args, { encoding: 'utf8', timeout, windowsHide: true, maxBuffer: MAX_LIST_BYTES }, (error, stdout) => {
      // The message of execFile repeats the whole command line; the program is enough.
      if (error) failed(new Error(`${basename(file)} failed (${String(error.code ?? error.signal ?? 'unknown')})`))
      else done(stdout)
    })
  })

/** Every process of this computer, with its command line. */
export async function listProcesses(): Promise<ProcessRow[]> {
  if (process.platform !== 'win32') return processRows(process.platform, await run('ps', PS_ARGS, 10_000))
  const { file, args } = powershellScriptCommand(process.env.SystemRoot, WINDOWS_LIST_SCRIPT)
  return processRows('win32', await run(file, args, 30_000))
}

/** macOS calls its memory normal (1), short (2) or critical (4); no other system has such a word. */
const macSaysNormal = async (): Promise<boolean> =>
  process.platform === 'darwin' && (await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], 2_000).catch(() => '')).trim() === '1'

/** Whether anything of the Session runs: its turn, or a background task. */
const works = (session: { interruptible: boolean; backgroundTasks(): readonly unknown[] }): boolean => session.interruptible || session.backgroundTasks().length > 0

function whoIs(sessionId: string, cwd: string): string {
  const project = projectOfFolder(projectStore().list(), cwd)
  if (project === undefined) return `A Session in ${basename(cwd)}`
  const orchestrator = sharedOrchestrators().liveSession(project.id)
  return orchestrator?.id === sessionId ? `The Orchestrator of ${project.name}` : `A Session of ${project.name}`
}

/** The Sessions of `registry` that work now; `who` is asked for only when a warning names one. */
export function workingSessions(registry: Pick<SessionRegistry, 'list' | 'find'>, who: (sessionId: string, cwd: string) => string = whoIs): WorkingSession[] {
  return registry.list().flatMap(({ sessionId, cwd }) => {
    const session = registry.find(sessionId)
    if (session === undefined || !works(session)) return []
    return [
      {
        id: sessionId,
        get who() {
          return who(sessionId, cwd)
        },
        pids: session.pids(),
      },
    ]
  })
}

let shared: MemoryWatch | undefined

/**
 * Ends the work of a Session, as a person's Interrupt does and its background tasks with it; false: nothing of it ran.
 * Throws while more background tasks live than `endTasks`, the number the person agreed to end (ticket 561): nothing ended.
 * A run that waits for this work hears of its end from the Session (stopWork), also from an agent that does not answer in
 * `timeoutMs`. `watch` hears of it once the work is over: its warning goes (worfy-polish ticket 582).
 */
export async function interruptWork(registry: Pick<SessionRegistry, 'find' | 'noteInput'>, sessionId: string, endTasks = 0, timeoutMs?: number, watch: Pick<MemoryWatch, 'interrupted'> | undefined = shared): Promise<boolean> {
  const session = registry.find(sessionId)
  if (session === undefined || !works(session)) return false
  const tasks = session.backgroundTasks().length
  if (tasks > endTasks) throw new Error(tasksWouldEnd(tasks, INTERRUPT_ENDS))
  registry.noteInput(session.id, session.interruptible ? 'interrupted the turn' : 'ended the background tasks')
  await session.stopWork(timeoutMs)
  watch?.interrupted(sessionId)
  return true
}

/** The warning that stands; null before the watch started, too. */
export const currentMemoryWarning = (): MemoryWarning | null => shared?.warning ?? null

/** Starts the watch of the app's Sessions (src/main/index.ts); answers what stops it. */
export function installMemoryWatch(): () => void {
  const registry = sharedRegistry()
  const display = new NoteDisplay(electronNotifyDeps)
  const watch = new MemoryWatch({
    sessions: () => workingSessions(registry),
    read: () => computerMemory(process.platform, process.getSystemMemoryInfo() as SystemMemory),
    saysNormal: macSaysNormal,
    list: listProcesses,
    changed: (warning) => {
      toEveryWindow((target) => emit(target, memoryPressureChanged, warning))
      if (warning !== null) display.show({ title: 'Memory is running out', body: memoryUserText(warning), sessionId: warning.sessionId, projectRoot: null })
    },
  })
  shared = watch
  const forget = registry.observe(() => watch.wake())
  return () => {
    forget()
    watch.stop()
  }
}
