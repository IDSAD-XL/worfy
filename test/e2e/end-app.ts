import { execFile, type ChildProcess } from 'node:child_process'
import { ms } from '../time-scale'

/**
 * How long the app's own process may outlive the exit of the process Playwright started, once both
 * were sent SIGKILL. A killed process is gone within milliseconds; one still there after this has
 * survived the kill.
 */
const GONE_TIMEOUT_MS = ms(10_000)

/** Whether `child` has exited: its 'exit' has come, as endApp and exited wait for. */
export function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

/** What close() of launchApp (helpers.ts) saves before it quits the app. */
export interface ArtifactsToSave {
  /** A screenshot of the window. */
  screenshot: boolean
  /** The app's trace: tracing.stop with a path. */
  stopTracing: boolean
}

/**
 * What close() saves, from the state of the launch. `windowGone`: the caller says the window is gone. `exited`:
 * hasExited of the process Playwright started. `tracing`: the launch started a trace.
 *
 * An app whose process has exited (the test killed it, or it ended by itself) leaves nothing to save. Playwright
 * removes the launch's artifacts folder, the live trace in it, as that process closes; on macOS and Linux that
 * process is the app, so its window is gone too. Stopping the trace then raced the removal: Playwright's zip of the
 * trace failed on a file the removal had just taken, before anything waited on that zip, and the Playwright worker
 * counts such an unhandled rejection as the test's failure and runs afterEach at once, while the test body still
 * runs. autopilot-faults.spec.ts lost its scratch folder, the run journal in it, that way (worfy-dev-speed 09).
 *
 * The trade-off on Windows: the started process is cmd.exe over the app. If Electron outlives cmd.exe (a kill that
 * missed it), its window may still be live and Playwright's context still open, but no screenshot of it is taken:
 * the exit of the started process decides for both. The trace is gone there as well (the artifacts folder goes with
 * cmd.exe), and such an app is reported by the kill's own check (endApp), not by a screenshot.
 */
export function artifactsToSave(state: { windowGone: boolean; exited: boolean; tracing: boolean }): ArtifactsToSave {
  return { screenshot: !state.windowGone && !state.exited, stopTracing: state.tracing && !state.exited }
}

/** Resolves once `child` has exited; at once when it already has. */
export function exited(child: ChildProcess): Promise<void> {
  if (hasExited(child)) return Promise.resolve()
  return new Promise((done) => child.once('exit', () => done()))
}

/** Whether a process with this PID runs (EPERM: it runs under another user, so it exists). */
export function running(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** `taskkill /T /F`: ends the process and every process it started, as Playwright's own kill does on Windows. */
function taskkillTree(pid: number): Promise<void> {
  return new Promise((done) => execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => done()))
}

export interface EndAppOptions {
  /** The platform whose way of killing applies; the running one by default. */
  platform?: NodeJS.Platform
  /** Ends a process and its descendants; taskkill /T /F by default. Used on Windows only. */
  killTree?: (pid: number) => Promise<void>
  /** How long the app's process may outlive the exit of `child`; GONE_TIMEOUT_MS by default. */
  goneTimeoutMs?: number
}

/**
 * Ends the app with SIGKILL and waits until it is gone.
 *
 * `child` is the process Playwright started, `appPid` the PID the app's main process reported
 * itself (undefined when it never answered). On macOS and Linux they are one process. On Windows
 * Playwright starts Electron through a shell, so `child` is cmd.exe and the app is its child:
 * killing `child` alone left the app running and holding its data directory. So the app's own PID
 * is killed first, then `child`. Without that PID, on Windows the whole tree under `child` is
 * killed instead; elsewhere `child` is the app.
 *
 * Rejects when the app's process still runs after `child` has exited and `goneTimeoutMs` more.
 */
export async function endApp(child: ChildProcess, appPid: number | undefined, options: EndAppOptions = {}): Promise<void> {
  const { platform = process.platform, killTree = taskkillTree, goneTimeoutMs = GONE_TIMEOUT_MS } = options
  const gone = exited(child)
  if (appPid !== undefined) {
    try {
      process.kill(appPid, 'SIGKILL')
    } catch {
      // Gone already.
    }
  } else if (platform === 'win32' && child.pid !== undefined) {
    await killTree(child.pid)
  }
  child.kill('SIGKILL')
  await gone
  if (appPid === undefined || appPid === child.pid) return
  const deadline = Date.now() + goneTimeoutMs
  while (running(appPid)) {
    if (Date.now() > deadline) throw new Error(`the app's process ${appPid} still runs ${goneTimeoutMs / 1000} s after SIGKILL`)
    await new Promise((done) => setTimeout(done, 50))
  }
}

/**
 * Runs `kill`, then `clean` whether or not the kill failed, so a kill that throws does not leave
 * the temporary directories behind. Resolves with the kill's failure (undefined when it succeeded)
 * for the caller to report next to its own error; rejects only when `clean` does.
 */
export async function killThenClean(kill: () => Promise<void>, clean: () => Promise<void>): Promise<unknown> {
  let failure: unknown
  try {
    await kill()
  } catch (error) {
    failure = error ?? new Error('the kill failed')
  }
  await clean()
  return failure
}
