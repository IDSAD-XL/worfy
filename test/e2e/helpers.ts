import { execFileSync, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, win32 } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { _electron, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import { MIN_SIZE } from '../../src/shared/window/bounds'
import { checkTargets, listProblems, overlaps, passOf, passProblems, translateOf, type BoxPass, type ListRule, type Rect } from './box-checks'
import { artifactsToSave, endApp, exited, hasExited, killThenClean } from './end-app'
import { SHOW_POLL_MS, waitForFirstWindowShown } from './first-window-shown'
import { launchEnv } from './launch-env'
import { installStallProbe, installWatchCounter, reportStalls, STALL_PROBE, startAppTrace, watchCall } from './app-stall'
import { PROCESSES_TIMEOUT_MS, processTreeScript, quitDiagnosisText, quitLogLines, SAMPLE_SECONDS, SAMPLE_TIMEOUT_MS, type QuitFindings } from './quit-diagnosis'
import type { StepResult } from './start-diagnosis'
import { currentTest, recordOutput, startDiagnostics, startTestClock } from './start-diagnostics-run'
import { clickMenuItem } from './menu'
import { exitOnUncaught, UNCAUGHT_EXIT_CODE, uncaughtExitProblem } from './uncaught-exit'
import { ms } from '../time-scale'

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const mainEntry = join(repoRoot, 'out', 'main', 'index.js')
export { GH_STUB } from './launch-env'
export { START_DIAGNOSTICS } from './start-diagnostics-run'

/** A path as it stands inside a JSON string: the backslashes of a Windows path escaped (on macOS it is the same text). */
export const inJson = (path: string): string => JSON.stringify(path).slice(1, -1)

/** The user running the tests as icacls names a user: DOMAIN\name (the computer's name for a local account). */
export const thisUser = (): string => `${process.env.USERDOMAIN ?? ''}\\${process.env.USERNAME ?? ''}`

/** icacls of Windows, by its name: Git Bash on PATH has no program of that name. Throws when it fails. */
export function icacls(...args: string[]): void {
  execFileSync('icacls', args, { stdio: 'ignore' })
}

/** A process as the system lists it: its pid and its whole command line. */
export interface ListedProcess {
  pid: number
  commandLine: string
}

/**
 * Every process of the system whose command line contains `text`: on Windows from CIM
 * (Win32_Process, through Windows PowerShell), elsewhere from `ps -axo pid=,command=`. The match is
 * made here, not in the query, so `text` (a path) needs no quoting for either tool.
 */
export function processesWith(text: string): ListedProcess[] {
  return listProcesses().filter((listed) => listed.pid !== process.pid && listed.commandLine.includes(text))
}

function listProcesses(): ListedProcess[] {
  if (process.platform === 'win32') {
    const powershell = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    // Windows PowerShell prints in the console code page unless told otherwise: a path with letters
    // outside it would not match (as in scripts/install-stable.mjs).
    const script = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process | ForEach-Object { @{ pid = [int]$_.ProcessId; commandLine = [string]$_.CommandLine } })'
    const out = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
    return JSON.parse(out.trim() || '[]') as ListedProcess[]
  }
  const out = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return out
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line))
    .filter((match) => match !== null)
    .map((match) => ({ pid: Number(match[1]), commandLine: match[2] ?? '' }))
}

/** builtApp of scripts/install-stable.mjs: where `pnpm package` leaves the app (test/unit/install-stable-functions.test.ts). */
const { builtApp } = (await import(pathToFileURL(join(repoRoot, 'scripts', 'install-stable.mjs')).href)) as {
  builtApp: (platform: string, dist: string, names: string[], exists: (path: string) => boolean) => string
}

/**
 * The unpacked build `pnpm package` leaves in dist/ for this system, found as install-stable.mjs
 * finds it: the one worfy.app in dist/mac-arm64/ or dist/mac/ on macOS, dist\win-unpacked on Windows.
 */
export function packagedBuild(): string {
  const dist = join(repoRoot, 'dist')
  try {
    return builtApp(process.platform, dist, existsSync(dist) ? readdirSync(dist) : [], existsSync)
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}. Run \`pnpm test:package\`.`, { cause: error })
  }
}

/** The program of a packaged build or a stable copy of one: Contents/MacOS/worfy of a .app, worfy.exe of a Windows folder. */
export function packagedExecutable(app: string): string {
  return process.platform === 'win32' ? join(app, 'worfy.exe') : join(app, 'Contents', 'MacOS', 'worfy')
}

/** The folder process.resourcesPath names in a packaged build: Contents/Resources of a .app, resources on Windows. */
export function packagedResources(app: string): string {
  return process.platform === 'win32' ? join(app, 'resources') : join(app, 'Contents', 'Resources')
}

/**
 * How long the app may take to open its first window and show it, both steps together. A start
 * takes about a second; a start that has not shown a window by then has hung, and waiting out the
 * whole test timeout would only hide where it hung.
 */
const FIRST_WINDOW_TIMEOUT_MS = ms(30_000)
/** How long the app may take to quit. A quit takes well under a second; this bounds a quit that hangs. */
const QUIT_TIMEOUT_MS = ms(20_000)
/**
 * How long a quit may take when the caller says the window is gone (close({ windowGone })): Playwright
 * may still wait on that window, so a quit that is not over by then is ended with a kill at once.
 */
const GONE_QUIT_TIMEOUT_MS = ms(2_000)
/** How long a kill waits for the app to name its PID (launchApp); an app that answers at all does in milliseconds. */
const PID_TIMEOUT_MS = ms(5_000)

/**
 * Arguments every test start of the app passes. macOS remembers when Electron (one bundle id,
 * com.github.Electron, for every dev and test start) was killed while it reopened its windows, and
 * the next start then runs a modal "reopen windows?" alert before `ready`: no window ever appears
 * and every test times out in firstWindow. Tests kill the app on purpose, so this happens. The
 * argument turns window restoration off for that one process and changes nothing on the machine.
 */
export const NO_WINDOW_RESTORE = ['-ApplePersistenceIgnoreState', 'YES']

/**
 * The app's system language for the tests: English. app.getLocale() gives the default reports
 * language of "Add project" (src/main/ipc/projects.ts), and the specs expect `en`; on a machine whose
 * Windows is in Russian it was `ru` (worfy-windows ticket 82). Chromium's --lang sets the locale on
 * Windows and Linux; macOS ignores it and keeps the system's own.
 */
export const ENGLISH_LOCALE = ['--lang=en-US']

/** Names of the attachments a failing test keeps (see FailureArtifactsReporter below). */
export const APP_TRACE = 'app-trace'
export const APP_SCREENSHOT = 'app-screenshot'
/** The text a quit that timed out leaves: the hung app's main thread and its last output (diagnoseQuit). */
export const QUIT_DIAGNOSIS = 'quit-diagnosis'

export interface LaunchedApp {
  app: ElectronApplication
  window: Page
  /** Temporary WORFY_DATA_DIR: the app's own state for this run. */
  dataDir: string
  /** Temporary WORFY_CLAUDE_HOME: stands in for ~/.claude. */
  claudeHome: string
  /**
   * Saves the app's trace and a screenshot of the window as attachments of the test (kept only
   * when the test fails), quits the app, waits for its process to exit and removes both temporary
   * directories. A quit that hangs is ended with SIGKILL and reported as a failure of the test.
   * With `windowGone` (the test destroyed the window, or it stopped answering) no screenshot of it is
   * taken, the quit gets GONE_QUIT_TIMEOUT_MS, and the kill after it is expected, not a failure.
   * An app whose process has already exited (the test killed it) leaves neither a screenshot nor a trace.
   */
  close: (options?: CloseOptions) => Promise<void>
}

export interface CloseOptions {
  windowGone?: boolean
}

export interface LaunchOptions {
  /** Extra environment for the app process. */
  env?: Record<string, string>
  /**
   * Executable of a packaged app (worfy.app/Contents/MacOS/worfy) to launch instead of the
   * built out/ bundle. The isolation below applies to it the same way.
   */
  executablePath?: string
  /**
   * Records a clip (webm, VP8) of every window of the app into `dir` (Playwright's `recordVideo` of
   * `_electron.launch`); a window's clip is complete once the app is closed. Needs Playwright's own
   * ffmpeg (`playwright install ffmpeg`, which `pnpm test:e2e` runs first): without it the launch
   * throws. The clips worth keeping are made by recordClip (evidence-capture.ts).
   */
  recordVideo?: { dir: string; size?: { width: number; height: number } }
}

/** Electron helper processes may still hold files in a directory for a moment after the app exits. */
const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

/**
 * Reports a kill that left the app running (endApp rejected; undefined: it did not). Soft inside a
 * test, so the test's own error stays the one shown. Outside a test it is thrown, together with
 * `original`, the error of a start that failed, when there is one.
 */
function reportKillFailure(failure: unknown, original?: unknown): void {
  if (failure === undefined) return
  if (currentTest()) {
    expect.soft(failure, 'the app outlived the kill').toBeUndefined()
    return
  }
  throw original === undefined ? failure : new AggregateError([original, failure], 'the app did not start, and it outlived the kill')
}

const timeout = (ms: number): Promise<'timeout'> => new Promise((done) => setTimeout(() => done('timeout'), ms).unref())

/** Whether `work` settled successfully within `ms`; a step that hangs on a hung app is given up. */
const within = (work: Promise<unknown>, ms: number): Promise<boolean> =>
  Promise.race([work.then(() => true, () => false), timeout(ms).then(() => false)])

/**
 * Keeps the app's trace (DOM snapshots of every step) and a screenshot of the window as
 * attachments of the running test. Playwright's own `trace` and `screenshot` options cover only
 * the pages of its browser fixtures, not an Electron app launched by the test, hence this; the
 * reporter at the end of this file drops both again when the test passes.
 */
async function saveArtifacts(app: ElectronApplication, window: Page | null, tracing: boolean): Promise<void> {
  const info = currentTest()
  if (!info) return
  const screenshot = info.outputPath(`${APP_SCREENSHOT}-${info.retry}-${Date.now()}.png`)
  if (window !== null && (await within(window.screenshot({ path: screenshot, timeout: ms(5_000) }), ms(6_000)))) {
    await info.attach(APP_SCREENSHOT, { path: screenshot, contentType: 'image/png' })
    await removeDir(screenshot)
  }
  if (!tracing) return
  const trace = info.outputPath(`${APP_TRACE}-${info.retry}-${Date.now()}.zip`)
  if (await within(app.context().tracing.stop({ path: trace }), 15_000)) {
    await info.attach(APP_TRACE, { path: trace, contentType: 'application/zip' })
    await removeDir(trace)
  }
}

/**
 * What macOS's `sample` reports of process `pid` over SAMPLE_SECONDS, written to a temporary file
 * (without -file it leaves its report in /tmp) and read back. Undefined off macOS and where
 * `sample` is not installed; bounded by SAMPLE_TIMEOUT_MS, since it runs against a hung app.
 */
function sampleOf(pid: number | undefined): StepResult<string> | undefined {
  if (process.platform !== 'darwin') return undefined
  if (pid === undefined) return { problem: 'the app never named its PID' }
  const file = join(tmpdir(), `worfy-quit-sample-${pid}-${Date.now()}.txt`)
  try {
    const run = spawnSync('sample', [String(pid), String(SAMPLE_SECONDS), '-file', file], { encoding: 'utf8', timeout: SAMPLE_TIMEOUT_MS })
    if (run.error !== undefined) return (run.error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : { problem: run.error.message }
    if (run.status !== 0) return { problem: `exit code ${String(run.status)}: ${run.stderr.trim().split('\n').at(-1) ?? ''}` }
    return { value: readFileSync(file, 'utf8') }
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) }
  } finally {
    rmSync(file, { force: true })
  }
}

/**
 * Process `pid` and its descendants on Windows, one line each (processTreeScript), from one
 * PowerShell run bounded by PROCESSES_TIMEOUT_MS. Undefined off Windows: there `sample` says more.
 */
function processesOf(pid: number | undefined): StepResult<string> | undefined {
  if (process.platform !== 'win32') return undefined
  if (pid === undefined) return { problem: 'the app never named its PID' }
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', processTreeScript(pid)], { encoding: 'utf8', timeout: PROCESSES_TIMEOUT_MS, windowsHide: true })
  if (run.error !== undefined) return { problem: run.error.message }
  if (run.status !== 0) return { problem: `exit code ${String(run.status)}: ${run.stderr.trim().split('\n').at(-1) ?? ''}` }
  return { value: run.stdout.replace(/\r\n/g, '\n') }
}

/**
 * Says why the app did not quit, while it still runs: the innermost frames of its main thread go
 * to the log, and they, the tail of its output and the whole `sample` report are attached to the
 * running test (quit-diagnosis.ts). On Windows the log names the app's processes still running
 * instead; elsewhere only the output is there. Never throws: the kill after it must happen
 * whatever the diagnosis does.
 */
async function diagnoseQuit(pid: number | undefined, output: string): Promise<void> {
  try {
    const findings: QuitFindings = { quitTimeoutMs: QUIT_TIMEOUT_MS, pid, sample: sampleOf(pid), processes: processesOf(pid), output }
    console.log(quitLogLines(findings).join('\n'))
    const info = currentTest()
    if (!info) return
    // A file in the test's output folder, not a body: CI uploads that folder when a run fails.
    const file = info.outputPath(`${QUIT_DIAGNOSIS}-${info.retry}-${Date.now()}.txt`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, quitDiagnosisText(findings))
    await info.attach(QUIT_DIAGNOSIS, { path: file, contentType: 'text/plain' })
    // attach() copied it into the attachments folder.
    rmSync(file, { force: true })
  } catch (error) {
    console.warn('[quit diagnosis] failed', error)
  }
}

/** How long the check of an app that exited with UNCAUGHT_EXIT_CODE waits for the rest of its output. */
const OUTPUT_END_TIMEOUT_MS = ms(2_000)

/**
 * The failure when an uncaught exception of main ended the app (exit code UNCAUGHT_EXIT_CODE,
 * uncaught-exit.ts), or null. Inside a test it fails the test softly, so a test that already failed
 * keeps its own error; outside one the caller throws it. Playwright counts an app that exited as
 * closed, so without this an exception after the test's last call into main would pass unseen.
 */
async function uncaughtExit(child: ChildProcess, output: () => string): Promise<string | null> {
  if (child.exitCode !== UNCAUGHT_EXIT_CODE) return null
  // 'exit' may come before the last of stderr has been read; 'close' comes after both streams end.
  const ended = [child.stdout, child.stderr].every((stream) => stream === null || stream.readableEnded || stream.destroyed)
  if (!ended) await Promise.race([new Promise((done) => child.once('close', done)), timeout(OUTPUT_END_TIMEOUT_MS)])
  const problem = uncaughtExitProblem(child.exitCode, output())
  if (problem !== null && currentTest()) expect.soft(problem, 'an uncaught exception of main ended the app').toBeNull()
  return problem
}

/**
 * Starts the app with isolated data and Claude directories and the fake agent: the built out/
 * bundle by default, or the packaged app when `executablePath` is given. Resolves once the first
 * window is on screen: main reports it visible (isVisible() true) or it has emitted 'show'.
 * Every e2e test launches the app through this helper, so a new isolation variable added to its
 * environment (launchEnv, launch-env.ts) covers the packaged-app tests too. The window starts on the
 * Canvas there (WORFY_OPEN_ON=canvas, «Open worfy on» of a Machine that chose nothing; worfy-project-panel
 * ticket 11); `env: { WORFY_OPEN_ON: 'orchestrator' }` starts it on the Orchestrator's conversation.
 */
export async function launchApp(options: LaunchOptions = {}): Promise<LaunchedApp> {
  const { executablePath, recordVideo } = options
  if (executablePath === undefined && !existsSync(mainEntry)) {
    throw new Error(`The app is not built: ${mainEntry} is missing. Run \`pnpm test:e2e\`, which builds first.`)
  }
  startTestClock()
  const dataDir = await mkdtemp(join(tmpdir(), 'worfy-data-'))
  const claudeHome = await mkdtemp(join(tmpdir(), 'worfy-claude-'))
  const shellDir = await mkdtemp(join(tmpdir(), 'worfy-shell-'))
  const cleanDirs = async (): Promise<void> => {
    await removeDir(dataDir)
    await removeDir(claudeHome)
    await removeDir(shellDir)
  }

  let app: ElectronApplication
  // The moment the diagnosis counts the app's show from.
  let launchedAtMs: number
  try {
    const env = await launchEnv({ dataDir, claudeHome, shellDir, env: options.env })
    launchedAtMs = Date.now()
    // Unpackaged, the app is started by its directory, as `electron .` and the packaged .app start
    // it: Electron then reads package.json (`main` points at out/main/index.js), and the app's name
    // and version are worfy's own, not Electron's.
    app = await _electron.launch({
      ...(executablePath === undefined
        ? { args: [repoRoot, ...NO_WINDOW_RESTORE, ...ENGLISH_LOCALE], cwd: repoRoot, env }
        : { executablePath, args: [...NO_WINDOW_RESTORE, ...ENGLISH_LOCALE], env }),
      ...(recordVideo === undefined ? {} : { recordVideo }),
    })
  } catch (error) {
    await cleanDirs()
    throw error
  }
  // Taken now: once Playwright has closed its connection to the app, app.process() throws.
  const child = app.process()
  const output = recordOutput(child)
  // The PID of the app's main process, as the app names it. On Windows `child` is the cmd.exe
  // Playwright starts Electron through, and the app is its child (end-app.ts). Asked now, while the
  // app answers; a kill waits for the answer only briefly, since a hung app may never give it.
  const appPid: Promise<number | undefined> = app.evaluate(() => process.pid).catch(() => undefined)
  const kill = async (): Promise<void> => endApp(child, await Promise.race([appPid, timeout(PID_TIMEOUT_MS).then(() => undefined)]))
  // Diagnosis of worfy-polish 47 (app-stall.ts), only with WORFY_E2E_STALL_PROBE=1: main's file
  // watch events and the tasks of the app's threads are recorded from the start.
  if (STALL_PROBE) {
    await installWatchCounter(app).catch(() => undefined)
    await startAppTrace(app).catch(() => undefined)
  }
  const tracing = currentTest() !== undefined && (await app.context().tracing.start({ snapshots: true, screenshots: false }).then(() => true, () => false))
  const windowDeadline = Date.now() + FIRST_WINDOW_TIMEOUT_MS
  const windowLeft = (): number => Math.max(1, windowDeadline - Date.now())
  try {
    // An uncaught exception of main from here on ends the app with exit code 70 and a line on
    // stderr, instead of Electron's modal error box, which held main's thread and left the test to
    // its time limit (uncaught-exit.ts).
    await app.evaluate(exitOnUncaught, { code: UNCAUGHT_EXIT_CODE })
    const window = await app.firstWindow({ timeout: windowLeft() })
    // Returned only once the window is on screen. The app creates it hidden and shows it when the
    // page has painted; macOS then fits it into the display. A size or position a test sets before
    // that is undone on a display smaller than the window (a CI runner's is 1024 × 768).
    // Not on the 'show' event alone: on macOS Electron emits it only when the window's occlusion
    // state changes, not from show() itself, and when that notification did not come the wait hung
    // with the window on screen. So main polls isVisible() (first-window-shown.ts), and 'show'
    // still counts. The app's own line that it called show() does not: it comes before macOS
    // reports the window visible, and tests read isVisible() right after launchApp. That line only
    // tells the diagnosis whether and when the app showed the window.
    const inMain = app.evaluate(waitForFirstWindowShown, { intervalMs: SHOW_POLL_MS, timeoutMs: windowLeft() })
    const shown = await Promise.race([inMain.then((wait) => (wait.how === 'timeout' ? ('timeout' as const) : ('shown' as const))), timeout(windowLeft())])
    if (shown === 'timeout') {
      throw new Error(`the window was not shown within ${FIRST_WINDOW_TIMEOUT_MS / 1000} s`)
    }
    return {
      app,
      window,
      dataDir,
      claudeHome,
      close: async (closeOptions = {}) => {
        const gone = closeOptions.windowGone === true
        // Nothing of an app whose process has exited: its trace is gone with Playwright's artifacts folder (artifactsToSave).
        const save = artifactsToSave({ windowGone: gone, exited: hasExited(child), tracing })
        await saveArtifacts(app, save.screenshot ? window : null, save.stopTracing)
        // Once the window is gone, a quit that fails is ended by the kill too, as one that hangs.
        const quit = app.close().then(() => 'closed' as const, (error: unknown) => (gone ? ('timeout' as const) : Promise.reject(error)))
        const closed = await Promise.race([quit, timeout(gone ? GONE_QUIT_TIMEOUT_MS : QUIT_TIMEOUT_MS)])
        // Before the kill: what the hung app's main thread is doing can only be read while it runs.
        if (closed === 'timeout' && !gone) await diagnoseQuit(await Promise.race([appPid, timeout(PID_TIMEOUT_MS).then(() => undefined)]), output.text())
        const killFailure = await killThenClean(async () => {
          if (closed === 'timeout') await kill()
          await exited(child)
        }, cleanDirs)
        reportKillFailure(killFailure)
        // Checked before the quit's own result: an app that exited with 70 counts as closed.
        const uncaught = await uncaughtExit(child, output.text)
        if (uncaught !== null) {
          if (currentTest()) return
          throw new Error(uncaught)
        }
        if (closed === 'closed' || gone) return
        const problem = `the app did not quit within ${QUIT_TIMEOUT_MS / 1000} s and was killed`
        // Soft inside a test: a test that already failed keeps its own error, which a throw here would replace.
        if (currentTest()) expect.soft(closed, problem).toBe('closed')
        else throw new Error(problem)
      },
    }
  } catch (error) {
    // The window did not show, or firstWindow gave up: say why while the app and its data folder
    // are still there. A diagnosis that fails itself only adds its reason to the message.
    if (error instanceof Error) {
      const diagnosis = await startDiagnostics(app, dataDir, output.text, { launchedAtMs, appShow: output.appShow.shown() }).catch((failure: unknown) => `diagnostics failed: ${String(failure)}`)
      const before = error.message
      error.message = `${before}\n  ${diagnosis}`
      // A function, not a string: a $& or $' in a path or URL of the message must not be read as a pattern.
      if (error.stack?.includes(before)) error.stack = error.stack.replace(before, () => error.message)
    }
    reportKillFailure(await killThenClean(kill, cleanDirs), error)
    // An app that an uncaught exception of main ended: inside a test a soft failure that quotes it,
    // outside one its text joins the message of the error thrown.
    const uncaught = await uncaughtExit(child, output.text)
    if (uncaught !== null && !currentTest() && error instanceof Error) error.message = `${error.message}\n  ${uncaught}`
    throw error
  }
}

// ── A second window ─────────────────────────────────────────────────────────

/** The preload of the built bundle, the one src/main/window.ts gives the app's window. */
const builtPreload = join(repoRoot, 'out', 'preload', 'index.cjs')

/**
 * Opens a second window of the running app on the page of the first one, the way the app opens
 * its own window (src/main/window.ts): the built preload, context isolation and the sandbox. The
 * app has no command for it yet (no "New Window" menu item), so the window is made from main
 * through app.evaluate. Its calls pass the IPC sender check like the first window's: both load
 * the same out/renderer/index.html. Resolves with the new window once its page has loaded; built
 * bundle only (`launchApp` without `executablePath`). `size` is the window's outer size (default
 * 1100×760); set it here, not with canvasReady(), whose `size` resizes the first window.
 *
 * The new window is the page that was not open before the call and shows the app's page. The
 * app's next page alone is not it: a Browser's <webview> page that opens at the same time comes
 * to Playwright as a window too (browser-family.spec.ts once got one).
 */
export async function openSecondWindow(launched: Pick<LaunchedApp, 'app'>, options: { size?: { width: number; height: number } } = {}): Promise<Page> {
  const before = new Set(launched.app.windows())
  const size = options.size ?? { width: 1100, height: 760 }
  const url = await launched.app.evaluate(
    async ({ BrowserWindow }, { preload, size }) => {
      const first = BrowserWindow.getAllWindows().find((each) => !each.isDestroyed())
      if (!first) throw new Error('no window of the app is open')
      const second = new BrowserWindow({
        ...size,
        show: true,
        // Keeps its size on a display smaller than it, as worfy's own window in e2e starts
        // (largerThanScreen, src/main/quiet-windows.ts): the GitHub macOS runner's is 1024×768.
        enableLargerThanScreen: true,
        // The window's own webPreferences (src/main/window.ts), the <webview> tag of the Browsers too.
        webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: true },
      })
      // The size once more, now that the window is on screen: with the option alone a 1700×900
      // window still came out 1024×642 on the runner, as macOS fits a window it shows into the
      // display; a resize after that keeps the size (canvasReady sizes the first window the same way).
      second.setSize(size.width, size.height)
      const url = first.webContents.getURL()
      await second.loadURL(url)
      return url
    },
    { preload: builtPreload, size },
  )
  let window: Page | undefined
  await expect
    .poll(() => (window = launched.app.windows().find((page) => !before.has(page) && page.url() === url)) !== undefined, { message: `a new window on ${url}`, timeout: ms(10_000) })
    .toBe(true)
  if (window === undefined) throw new Error(`no new window on ${url}`)
  await window.waitForLoadState('domcontentloaded')
  return window
}

// ── The Canvas at rest ──────────────────────────────────────────────────────

/** The page's DOM, typed for this file: the e2e typecheck has no DOM library. */
interface PageDom {
  document: { querySelector(selector: string): PageElement | null; querySelectorAll(selector: string): ArrayLike<PageElement> }
  getComputedStyle(element: PageElement): { transform: string }
  requestAnimationFrame(callback: (now: number) => void): number
  performance: { now(): number }
  innerWidth: number
  innerHeight: number
}
interface PageElement {
  getAttribute(name: string): string | null
  getBoundingClientRect(): { x: number; y: number; width: number; height: number }
}

/**
 * Shrinks the first window to the smallest size worfy allows and waits until the page has the room
 * that size leaves; returns the page's width and height. worfy's minimum (MIN_SIZE, given to the
 * window as minWidth/minHeight without useContentSize in src/main/window.ts) is an outer size, so
 * this sets the outer size, unlike the other e2e steps that size the content: on Windows the
 * system frame takes part of it and the page is narrower and lower than MIN_SIZE (about 786×458);
 * on macOS the window has no frame of its own (titleBarStyle hiddenInset) and the page is MIN_SIZE.
 * At a fractional display scale the sizes Electron reports are rounded, so each may be 1 px off; the
 * minimum itself goes through physical pixels and is rounded up: at 150 % the outer size comes out
 * 800×522 (page 786×458), while a window without a minimum takes 800×520. So the outer size may be up
 * to 2 px larger than MIN_SIZE (and 1 px smaller from the rounding).
 */
export async function smallestWindow({ app, window }: { app: ElectronApplication; window: Page }, timeout?: number): Promise<{ width: number; height: number }> {
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setSize(size.width, size.height), MIN_SIZE)
  const near = (got: number | undefined, wanted: number): boolean => got !== undefined && Math.abs(got - wanted) <= 1
  const atMinimum = (got: number | undefined, wanted: number): boolean => got !== undefined && got >= wanted - 1 && got <= wanted + 2
  let inner = { width: 0, height: 0 }
  await expect
    .poll(
      async () => {
        const [outer, content] = await app.evaluate(({ BrowserWindow }) => {
          const shown = BrowserWindow.getAllWindows()[0]
          return [shown?.getSize(), shown?.getContentSize()]
        })
        inner = await window.evaluate(() => {
          const dom = globalThis as unknown as PageDom
          return { width: dom.innerWidth, height: dom.innerHeight }
        })
        return {
          outerAtMinimum: atMinimum(outer?.[0], MIN_SIZE.width) && atMinimum(outer?.[1], MIN_SIZE.height),
          pageFillsContent: near(content?.[0], inner.width),
          outer,
          content,
          inner,
        }
      },
      { timeout, message: `the window is at its smallest, ${MIN_SIZE.width}×${MIN_SIZE.height} outside` },
    )
    .toMatchObject({ outerAtMinimum: true, pageFillsContent: true })
  return inner
}

export interface CanvasReadyOptions {
  /**
   * Window size to set. It is set only once the window is on screen: macOS fits a window that is
   * shown after its size was set into the display, so on a display narrower than the size asked
   * for (a CI runner's) the window would stay narrower and Nodes the test needs would be off the
   * Canvas, where React Flow does not draw them at all. 'smallest' is the smallest window worfy
   * allows, set by smallestWindow.
   */
  size?: { width: number; height: number } | 'smallest'
  /** Elements that must be visible before the Canvas is waited on. */
  visible?: Locator[]
  /** Animation frames in a row in which nothing on the Canvas may move (default 10). */
  frames?: number
  /** Timeout of the whole wait, in milliseconds (default 10 000). */
  timeout?: number
}


/**
 * Puts the test's pointer on the empty Canvas of `window`, at its bottom-left corner, off every Node.
 * The machine's own cursor may rest over a test's window: macOS then sends the window hover, and a
 * Node that comes to lie under that cursor (a frame that grows, a camera that moves) is hovered for
 * real — its Family lit, its lines drawn, the rest dimmed — without the test doing anything
 * (family.spec.ts, 2026-10-19). A spec that checks what hover shows calls this before the check, in
 * every window it checks, so only the test's own moves hover anything.
 */
export async function parkPointer(window: Page): Promise<void> {
  const pane = await window.locator('.react-flow').boundingBox()
  if (!pane) throw new Error('the Canvas has no box')
  await window.mouse.move(pane.x + 8, pane.y + pane.height - 8)
}

/**
 * Waits until the Canvas is at rest: the window is on screen (when `app` is given; at `size` when
 * given), the `visible` elements are there, and then for `frames` animation frames in a row the
 * viewport transform, the set of Node elements and every Node's box stay the same. A Node element
 * that is replaced by a new one counts as a change too, and a page without a React Flow viewport
 * never counts as at rest. This replaces fixed pauses: it waits as long as the app needs, and no
 * longer. The test "canvasReady waits for the viewport and the Nodes to stop moving" in
 * canvas-layout.spec.ts checks that it does notice movement.
 */
export async function canvasReady(launched: { window: Page; app?: ElectronApplication }, options: CanvasReadyOptions = {}): Promise<void> {
  const { app, window } = launched
  const limit = options.timeout ?? 10_000
  const deadline = Date.now() + limit
  const left = (): number => Math.max(1, deadline - Date.now())

  if (app) {
    await expect
      .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false), { timeout: left(), message: 'the window is on screen' })
      .toBe(true)
  }
  const size = options.size
  if (size !== undefined && !app) throw new Error('canvasReady: setting the window size needs the app')
  if (app && size === 'smallest') {
    await smallestWindow({ app, window }, left())
  } else if (app && size !== undefined && size !== 'smallest') {
    if (STALL_PROBE) await installStallProbe(app)
    // The content size, as innerWidth measures it: on Windows setSize would count the frame too (14 px
    // narrower inside); on macOS the window has no frame of its own (titleBarStyle hiddenInset), so the two agree.
    // Every e2e spec sizes the window this way, except the steps at the smallest window: worfy's
    // minimum is an outer size, so those go through smallestWindow, which sets the outer size.
    // The size is set only after the page has answered: until then the window keeps the size it
    // started with (1280 × 800, 1264 px inside on Windows), whatever the display.
    const page = { slowestMs: 0, askedAt: undefined as number | undefined }
    const innerWidth = async (): Promise<number> => {
      page.askedAt = Date.now()
      const width = await window.evaluate(() => (globalThis as unknown as PageDom).innerWidth)
      page.slowestMs = Math.max(page.slowestMs, Date.now() - page.askedAt)
      page.askedAt = undefined
      return width
    }
    try {
      await expect
        .poll(
          async () => {
            const width = await (STALL_PROBE ? watchCall(app, 'innerWidth', innerWidth) : innerWidth())
            if (width !== size.width) await app.evaluate(({ BrowserWindow }, wanted) => BrowserWindow.getAllWindows()[0]?.setContentSize(wanted.width, wanted.height), size)
            return width
          },
          { timeout: left(), message: `the window is ${size.width} px wide` },
        )
        .toBe(size.width)
    } catch (error) {
      // On the GitHub Windows runner this wait failed because the page of the just-started app did
      // not answer evaluate for 9–20 s, not because the display (1024 × 768 there) held the window
      // back: Windows lets a window be larger than the display (worfy-polish ticket 47).
      const waited = Math.max(page.slowestMs, page.askedAt === undefined ? 0 : Date.now() - page.askedAt)
      if (waited < 2000) throw error
      const stillWaiting = page.askedAt === undefined ? '' : ', and was still not answering when the wait ended'
      throw new Error(`${error instanceof Error ? error.message : String(error)}\n\nThe page answered innerWidth only after up to ${waited} ms${stillWaiting}: the app was not answering, so the window kept its start size (worfy-polish 47).`, { cause: error })
    } finally {
      if (STALL_PROBE) await reportStalls()
    }
  }
  for (const locator of options.visible ?? []) await expect(locator).toBeVisible({ timeout: left() })

  const frames = options.frames ?? 10
  const settled = await window.evaluate(
    ({ frames: wanted, timeout: ms }) =>
      new Promise<{ ok: boolean; last: string }>((done) => {
        const dom = globalThis as unknown as PageDom
        const ids = new WeakMap<PageElement, number>()
        let next = 0
        // Null while there is no viewport: a Canvas that is not there is not at rest, so the wait
        // fails at its timeout instead of passing as a plain pause. The same happens if React Flow
        // ever renames the class.
        const signature = (): string | null => {
          const viewport = dom.document.querySelector('.react-flow__viewport')
          if (!viewport) return null
          const parts = [dom.getComputedStyle(viewport).transform]
          const nodes = Array.from(dom.document.querySelectorAll('.react-flow__node'))
          for (const node of nodes) {
            if (!ids.has(node)) ids.set(node, (next += 1))
            const r = node.getBoundingClientRect()
            parts.push(`${node.getAttribute('data-id')}#${ids.get(node)}:${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`)
          }
          return parts.join(' ')
        }
        const until = dom.performance.now() + ms
        let last = signature()
        let still = 0
        const tick = (now: number): void => {
          const current = signature()
          still = current !== null && current === last ? still + 1 : 0
          last = current
          if (still >= wanted) return done({ ok: true, last: last ?? '' })
          if (now > until) return done({ ok: false, last: last ?? 'no .react-flow__viewport in the page' })
          dom.requestAnimationFrame(tick)
        }
        dom.requestAnimationFrame(tick)
      }),
    { frames, timeout: left() },
  )
  if (!settled.ok) throw new Error(`the Canvas did not come to rest within ${limit} ms; last state: ${settled.last.slice(0, 600)}`)
}

// ── Times measured inside the app ───────────────────────────────────────────

/** What to time: a selector whose first match (or `count` matches) is recorded, or a DOM event. */
export type TimelineMark = { selector: string; count?: number } | { event: string }

interface TimelineGlobals {
  __worfyTimeline?: { marks: Record<string, number>; mark(name: string): void }
  document: {
    querySelectorAll(selector: string): ArrayLike<unknown>
    addEventListener(type: string, listener: () => void, options: { capture: boolean }): void
  }
  performance: { now(): number }
  MutationObserver: new (callback: () => void) => { observe(target: unknown, options: Record<string, boolean>): void }
}

/**
 * Starts recording, inside the renderer, the moment (`performance.now()`) each mark first happens:
 * an element matching a selector is in the page, or an event reaches the document. The page code
 * may add its own marks with `globalThis.__worfyTimeline.mark(name)`, as a test does just before it
 * sends something to main. Times taken this way measure the app, not the round trips of
 * Playwright's polling or the actionability checks of a click, which on a loaded machine take
 * longer than the app itself.
 */
export async function startTimeline(window: Page, marks: Record<string, TimelineMark>): Promise<void> {
  await window.evaluate((wanted) => {
    const page = globalThis as unknown as TimelineGlobals
    const recorded: Record<string, number> = {}
    const mark = (name: string): void => {
      if (recorded[name] === undefined) recorded[name] = page.performance.now()
    }
    page.__worfyTimeline = { marks: recorded, mark }
    const watched = Object.entries(wanted).flatMap(([name, what]) => ('selector' in what ? [{ name, selector: what.selector, count: what.count ?? 1 }] : []))
    const check = (): void => {
      for (const { name, selector, count } of watched) if (recorded[name] === undefined && page.document.querySelectorAll(selector).length >= count) mark(name)
    }
    for (const [name, what] of Object.entries(wanted)) if ('event' in what) page.document.addEventListener(what.event, () => mark(name), { capture: true })
    new page.MutationObserver(check).observe(page.document, { childList: true, subtree: true })
    check()
  }, marks)
}

/** The marks recorded so far, in milliseconds of the renderer's clock. */
export async function timeline(window: Page): Promise<Record<string, number>> {
  return window.evaluate(() => ({ ...((globalThis as unknown as TimelineGlobals).__worfyTimeline?.marks ?? {}) }))
}

/** Waits until every mark in `names` has been recorded, and returns all marks. */
export async function marksOf(window: Page, names: string[], options: { timeout?: number } = {}): Promise<Record<string, number>> {
  await expect
    .poll(
      async () => {
        const marks = await timeline(window)
        return names.filter((name) => marks[name] === undefined)
      },
      { timeout: options.timeout, message: `marks ${names.join(', ')}` },
    )
    .toEqual([])
  return timeline(window)
}

// ── Failure artifacts ───────────────────────────────────────────────────────

/**
 * Reporter (playwright.config.ts) that keeps the app's trace and screenshot only for a test that
 * did not end as expected: for every other test it removes them from the test's output folder.
 * Screenshots a test saves itself for review are not touched.
 */
export default class FailureArtifactsReporter implements Reporter {
  private readonly removals: Promise<void>[] = []

  onTestEnd(_test: TestCase, result: TestResult): void {
    if (result.status !== 'passed' && result.status !== 'skipped') return
    for (const attachment of result.attachments) {
      if ((attachment.name === APP_TRACE || attachment.name === APP_SCREENSHOT) && attachment.path) this.removals.push(removeDir(attachment.path))
    }
  }

  async onEnd(): Promise<void> {
    await Promise.all(this.removals)
  }

  printsToStdio(): boolean {
    return false
  }
}

// ── Two linked worfy ────────────────────────────────────────────────────────

/** The bridge of the page, typed for this file: the e2e typecheck has no DOM library. */
interface PageBridge {
  worfy: { invoke(channel: string, input?: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> }
}

/** The id of the Machine of the worfy whose window this is (link.state). */
export async function machineIdOf(window: Page): Promise<string> {
  let id: string | null = null
  await expect
    .poll(async () => {
      const result = await window.evaluate(() => (globalThis as unknown as PageBridge).worfy.invoke('link.state'))
      id = result.ok ? ((result.value as { machine: { id: string } | null }).machine?.id ?? null) : null
      return id
    })
    .not.toBeNull()
  if (id === null) throw new Error('the link service of this worfy did not start')
  return id
}


/**
 * Opens the popover of the version chip in the footer (worfy-layout ticket 03, src/renderer/shell/footer/VersionChip.tsx)
 * and returns it: the app version and the Update, the Harness line, the Codex line and worfy's memory are its rows,
 * where the Harness column of the toolbar was. A popover already open stays open. It closes on Esc, a press outside,
 * the focus going elsewhere and a blur of its window: a spec that clicks elsewhere opens it again before reading it.
 */
export async function openVersionPopover(window: Page): Promise<Locator> {
  const popover = window.getByRole('dialog', { name: 'worfy version' })
  if (!(await popover.isVisible())) await window.getByTestId('app-version').click()
  await expect(popover).toBeVisible()
  return popover
}
/**
 * The View button of view `id` (`canvas`, `session`, `pipeline`, `history` for Runs, `pull-requests`, `jira`, `acceptance`, `schedules`) in
 * whichever zone the layout puts it — header, rail or footer (src/renderer/shell/ViewZone.tsx, worfy-layout ticket 04).
 * By default Canvas and Session stand in the header, Pull requests, Jira and Acceptance on the rail, Pipeline, Runs and Schedules in the footer.
 */
export const viewButton = (window: Page, id: string): Locator => window.locator(`[data-view-button="${id}"]`)

/**
 * Shows section `title` in the panel of the sidebar (worfy-polish ticket 94): a click on its tab of the
 * rail, which names it as its header does (Projects, Sessions, Pull requests, Pipeline, Epics, ADR,
 * Machines). The panel shows one section at a time; the others stay mounted, hidden. Does nothing when
 * the section is shown already.
 */
export async function showSidebarSection(window: Page, title: string): Promise<void> {
  const tab = window.getByRole('navigation', { name: 'Sidebar' }).getByRole('tablist', { name: 'Sidebar sections' }).getByRole('tab', { name: title, exact: true })
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(window.getByRole('region', { name: title, exact: true })).toBeVisible()
}

/**
 * Shows the Machines section of the sidebar: its list and "Link a machine…". It was a section that
 * collapsed; it is a tab of the rail since worfy-polish ticket 94.
 */
export async function expandMachines(window: Page): Promise<void> {
  await showSidebarSection(window, 'Machines')
  await expect(window.getByTestId('link-machine-button')).toBeVisible()
}

/** Leaves the Machines section for the Projects section, the first of the rail. */
export async function collapseMachines(window: Page): Promise<void> {
  await showSidebarSection(window, 'Projects')
  await expect(window.getByTestId('link-machine-button')).toBeHidden()
}

/** SETTINGS_MENU_ITEM_ID of src/main/menu.ts; that module needs Electron, so it is not imported here. */
const SETTINGS_MENU_ITEM_ID = 'app.settings'

/** The labels of the two switches of Settings → Machines. */
export const PROJECTS_ACCESS_LABEL = 'Linked machines can work with my Projects'
export const KEEP_AWAKE_LABEL = 'Keep this computer awake while linked machines are connected'

/**
 * Opens Settings → Machines of this worfy the way a person does: "Settings…" of the app menu, then
 * the row "Machines" of the section list. Answers the Settings window, on that section.
 */
export async function openMachinesSettings(launched: Pick<LaunchedApp, 'app' | 'window'>): Promise<Locator> {
  await clickMenuItem(launched.app, SETTINGS_MENU_ITEM_ID)
  const dialog = launched.window.getByRole('dialog', { name: 'Settings' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Machines', exact: true }).click()
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('Machines')
  return dialog
}

/** Closes the Settings window with its Close button. */
export async function closeSettings(window: Page): Promise<void> {
  const dialog = window.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
}

/** Sets the switch `label` of Settings → Machines to `on` with a click, and closes Settings. */
async function setMachinesSwitch(launched: Pick<LaunchedApp, 'app' | 'window'>, label: string, on: boolean): Promise<void> {
  const dialog = await openMachinesSettings(launched)
  const toggle = dialog.getByRole('switch', { name: label, exact: true })
  // Disabled until the link service of this worfy has started.
  await expect(toggle).toBeEnabled()
  if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', String(on))
  await closeSettings(launched.window)
}

/**
 * Sets "Linked machines can work with my Projects" of this worfy, in Settings → Machines. On also
 * gives every Machine linked now full access (worfy-link ticket 18: each Linked machine has its own
 * level, and a new one starts at Off), so "on" means what the one switch meant before; off leaves
 * the levels as they are.
 */
export async function setProjectsAccess(launched: Pick<LaunchedApp, 'app' | 'window'>, on: boolean): Promise<void> {
  if (!on) return setMachinesSwitch(launched, PROJECTS_ACCESS_LABEL, false)
  await setMachinesSwitch(launched, PROJECTS_ACCESS_LABEL, true)
  const dialog = await openMachinesSettings(launched)
  const levels = dialog.locator('[data-testid^="link-machine-access-"]')
  for (const level of await levels.all()) await chooseLevel(launched.window, level, 'all')
  await closeSettings(launched.window)
}

/** The labels of the levels of a Linked machine in Settings → Machines, by value. */
export const ACCESS_LEVEL_LABELS = { off: 'Off', read: 'Read only', all: 'Full access' } as const

/** Chooses the option `value` of an own Select (theme/Select.tsx) as a person does: a click opens the list, a click on the option takes it. */
export async function chooseOption(select: Locator, value: string): Promise<void> {
  await select.click()
  await select.page().locator(`[role="option"][data-value="${value}"]`).click()
  await expect(select).toHaveAttribute('data-value', value)
}

/** Chooses `value` in the level field `level` of Settings → Machines, the way a person does. */
export async function chooseLevel(window: Page, level: Locator, value: keyof typeof ACCESS_LEVEL_LABELS): Promise<void> {
  await expect(level).toBeEnabled()
  if ((await level.getAttribute('data-value')) === value) return
  await level.click()
  await window.locator(`[role="option"][data-value="${value}"]`).click()
  // Main answers with the new state: the field shows the level once main has it.
  await expect(level).toHaveAttribute('data-value', value)
  await expect(level).toContainText(ACCESS_LEVEL_LABELS[value])
}

/** Sets "Keep this computer awake while linked machines are connected" of this worfy, in Settings → Machines. */
export const setKeepAwake = (launched: Pick<LaunchedApp, 'app' | 'window'>, on: boolean): Promise<void> => setMachinesSwitch(launched, KEEP_AWAKE_LABEL, on)

/** Opens "Link a machine" from the Machines section of the sidebar, expanding the section first. */
export async function openLinkDialog(window: Page): Promise<Locator> {
  await expandMachines(window)
  await window.getByTestId('link-machine-button').click()
  const dialog = window.getByTestId('link-machine-dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

/** The code "Link a machine" shows on this window now. */
export async function shownCode(window: Page): Promise<string> {
  const code = window.getByTestId('link-code')
  await expect(code).toHaveText(/^\d{6}$/)
  return (await code.textContent())?.trim() ?? ''
}

/** On `a`, with "Link a machine" open on both: types the address `b` shows, then goes to the code field. */
export async function chooseByAddress(a: Page, b: Page): Promise<void> {
  const address = b.getByTestId('link-own-address').first()
  await expect(address).toHaveText(/^127\.0\.0\.1:\d+$/)
  await a.getByTestId('link-address-input').fill((await address.textContent()) ?? '')
  await a.getByRole('button', { name: 'Next' }).click()
  await expect(a.getByTestId('link-code-input')).toBeVisible()
}

/**
 * Links two running worfy through the UI, as a person does: "Link a machine" on both, the address
 * of `b` and the code `b` shows typed on `a`. Waits until both show the success, closes both
 * dialogs and waits until each lists the other as online. The Machines section of both is left
 * expanded, with the row of the other on screen.
 */
export async function linkThroughUi(a: Page, b: Page): Promise<void> {
  await openLinkDialog(a)
  await openLinkDialog(b)
  await chooseByAddress(a, b)
  await a.getByTestId('link-code-input').fill(await shownCode(b))
  await a.getByRole('button', { name: 'Link', exact: true }).click()
  await expect(a.getByTestId('link-success')).toBeVisible()
  await expect(b.getByTestId('link-success')).toBeVisible()
  for (const window of [a, b]) {
    await window.getByTestId('link-machine-dialog').getByRole('button', { name: 'Done' }).click()
    await expect(window.getByTestId('link-machine-dialog')).toHaveCount(0)
  }
  const [aId, bId] = [await machineIdOf(a), await machineIdOf(b)]
  for (const [window, other] of [
    [a, bId],
    [b, aId],
  ] as const) {
    const row = window.locator(`[data-testid="machine-row"][data-machine-id="${other}"]`)
    // On screen: an attribute is there on a row of a collapsed section too.
    await expect(row).toBeVisible()
    await expect(row).toHaveAttribute('data-state', 'online')
  }
}

export interface LinkedPair {
  a: LaunchedApp
  b: LaunchedApp
  /** The Machine id of `a` and of `b`. */
  aId: string
  bId: string
  /** Closes both worfy. */
  close: () => Promise<void>
}

/**
 * Two worfy linked with each other (worfy-link tickets 02, 09, 13, 14, 15): each its own data
 * folder and Machine, linked through "Link a machine" by the address 127.0.0.1:<port> of `b` and
 * the code `b` shows. Bonjour is off (launchApp). Both are online for each other when it resolves.
 */
export async function launchLinkedPair(options: { a?: LaunchOptions; b?: LaunchOptions } = {}): Promise<LinkedPair> {
  const a = await launchApp(options.a)
  let b: LaunchedApp | undefined
  try {
    b = await launchApp(options.b)
    await linkThroughUi(a.window, b.window)
    const second = b
    return {
      a,
      b: second,
      aId: await machineIdOf(a.window),
      bId: await machineIdOf(second.window),
      close: async () => {
        await a.close()
        await second.close()
      },
    }
  } catch (error) {
    await a.close()
    await b?.close()
    throw error
  }
}

/**
 * What is cut inside a Ticket card (worfy-canvas ticket 18: nothing is). For the card and every
 * element in it: content wider or taller than its box, text ending with "…" or clamped lines. And
 * by the drawn boxes, to a fraction of a pixel: an element or a piece of text that reaches past
 * the padding box of an ancestor that clips (the card is one). Empty when everything is whole.
 */
export async function ticketCardCuts(card: Locator): Promise<string[]> {
  return card.evaluate((node) => {
    // The e2e typecheck has no DOM library: the few page types used here.
    type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number }
    type Element = {
      scrollWidth?: number
      clientWidth: number
      scrollHeight: number
      clientHeight: number
      tagName: string
      className: unknown
      textContent: string | null
      parentElement: Element | null
      childNodes: ArrayLike<{ nodeType: number; textContent: string | null }>
      getBoundingClientRect(): Box
      querySelectorAll(selector: string): ArrayLike<Element>
    }
    type Style = {
      display: string
      textOverflow: string
      webkitLineClamp?: string
      overflowX: string
      overflowY: string
      borderLeftWidth: string
      borderTopWidth: string
      borderRightWidth: string
      borderBottomWidth: string
    }
    type Range = { selectNodeContents(element: Element): void; getBoundingClientRect(): Box }
    const page = globalThis as unknown as { getComputedStyle(element: Element): Style; document: { createRange(): Range } }
    const root = node as unknown as Element
    const name = (element: Element) => `<${element.tagName.toLowerCase()} class="${String(element.className)}"> «${(element.textContent ?? '').slice(0, 60)}»`
    // Rounding of the layout itself, far below what shows as a cut glyph.
    const EPSILON = 0.05
    /** The padding box of `element`: what it shows when it clips. */
    const paddingBox = (element: Element): Box => {
      const box = element.getBoundingClientRect()
      const style = page.getComputedStyle(element)
      const left = box.left + parseFloat(style.borderLeftWidth)
      const top = box.top + parseFloat(style.borderTopWidth)
      const right = box.right - parseFloat(style.borderRightWidth)
      const bottom = box.bottom - parseFloat(style.borderBottomWidth)
      return { left, top, right, bottom, width: right - left, height: bottom - top }
    }
    const clips = (element: Element) => {
      const style = page.getComputedStyle(element)
      return style.overflowX !== 'visible' || style.overflowY !== 'visible'
    }
    /** How far `box` reaches past `clip`, side by side; empty when it stays inside. */
    const past = (box: Box, clip: Box): string[] => {
      const sides: string[] = []
      if (box.left < clip.left - EPSILON) sides.push(`left by ${(clip.left - box.left).toFixed(2)} px`)
      if (box.top < clip.top - EPSILON) sides.push(`top by ${(clip.top - box.top).toFixed(2)} px`)
      if (box.right > clip.right + EPSILON) sides.push(`right by ${(box.right - clip.right).toFixed(2)} px`)
      if (box.bottom > clip.bottom + EPSILON) sides.push(`bottom by ${(box.bottom - clip.bottom).toFixed(2)} px`)
      return sides
    }
    /** The clipping ancestors of `element` up to the card, the card included, with `element` itself when it clips. */
    const clippers = (element: Element, self: boolean): Element[] => {
      const found: Element[] = []
      for (let at: Element | null = self ? element : element.parentElement; at; at = at.parentElement) {
        if (at === root || clips(at)) found.push(at)
        if (at === root) break
      }
      return found
    }
    const cuts: string[] = []
    for (const element of [root, ...Array.from(root.querySelectorAll('*'))]) {
      // SVG elements have no scrollWidth; an element not drawn cuts nothing.
      if (typeof element.scrollWidth !== 'number') continue
      const style = page.getComputedStyle(element)
      if (style.display === 'none') continue
      if (element.clientWidth > 0 && element.scrollWidth > element.clientWidth) cuts.push(`${name(element)}: ${element.scrollWidth} px wide in ${element.clientWidth} px`)
      if (element.clientHeight > 0 && element.scrollHeight > element.clientHeight) cuts.push(`${name(element)}: ${element.scrollHeight} px tall in ${element.clientHeight} px`)
      if (style.textOverflow === 'ellipsis') cuts.push(`${name(element)}: text-overflow: ellipsis`)
      if (style.webkitLineClamp !== undefined && style.webkitLineClamp !== 'none' && style.webkitLineClamp !== '') cuts.push(`${name(element)}: -webkit-line-clamp: ${style.webkitLineClamp}`)
      const box = element.getBoundingClientRect()
      if (element !== root && box.width > 0 && box.height > 0) {
        for (const clip of clippers(element, false)) {
          const sides = past(box, paddingBox(clip))
          if (sides.length) cuts.push(`${name(element)}: past ${clip === root ? 'the card' : name(clip)}, ${sides.join(', ')}`)
        }
      }
      // The element's own text, measured as drawn, inside every box that clips it.
      const hasText = Array.from(element.childNodes).some((child) => child.nodeType === 3 && (child.textContent ?? '').trim() !== '')
      if (!hasText) continue
      const range = page.document.createRange()
      range.selectNodeContents(element)
      const text = range.getBoundingClientRect()
      if (text.width === 0 && text.height === 0) continue
      for (const clip of clippers(element, true)) {
        const sides = past(text, paddingBox(clip))
        if (sides.length) cuts.push(`${name(element)}: its text past ${clip === element ? 'its own box' : clip === root ? 'the card' : name(clip)}, ${sides.join(', ')}`)
      }
    }
    return cuts
  })
}

/** One element to measure: a name for the messages and a CSS selector that finds exactly it. */
export interface Measured {
  name: string
  selector: string
}

/**
 * The boxes of several elements read in one pass inside the page, with no await between two reads,
 * so a relayout cannot fall between them. A name whose selector finds nothing comes back as
 * missing, one whose selector finds several elements as ambiguous, and neither has a box.
 */
export async function boxesInOnePass(page: Page, targets: readonly Measured[]): Promise<BoxPass> {
  const reads = await page.evaluate((list) => {
    type Rect = { x: number; y: number; width: number; height: number }
    const doc = (globalThis as unknown as { document: { querySelectorAll(selector: string): ArrayLike<{ getBoundingClientRect(): Rect }> } }).document
    return list.map(({ name, selector }) => {
      const found = doc.querySelectorAll(selector)
      if (found.length !== 1) return { name, count: found.length, box: null }
      const { x, y, width, height } = found[0]!.getBoundingClientRect()
      return { name, count: 1, box: { x, y, width, height } }
    })
  }, targets)
  return passOf(reads)
}

/**
 * Waits until the layout of `targets` settles — two passes in a row read the same boxes — with
 * every element there once, with a box that is not empty, and no two of them overlapping, and
 * fails with the last pass's problems otherwise. Card heights change as data arrives (a card's repository chip, say) and every change
 * places the cards again, so boxes read one by one can mix two layouts; a real overlap stays in
 * every settled pass and fails the test.
 */
export async function expectSettledWithoutOverlaps(page: Page, targets: readonly Measured[], message: string, timeout = 10_000): Promise<void> {
  checkTargets(targets, message)
  let previous: string | null = null
  await expect
    .poll(
      async () => {
        const pass = await boxesInOnePass(page, targets)
        const key = JSON.stringify(pass.boxes)
        const settled = key === previous
        previous = key
        return { settled, problems: passProblems(pass), overlaps: overlaps(pass.boxes) }
      },
      { message, timeout, intervals: [100, 250, 500] },
    )
    .toEqual({ settled: true, problems: [], overlaps: [] })
}

/**
 * Reads `read` until two reads in a row give the same value and `problems` finds nothing in it,
 * and returns that value: a value read while the layout was still moving is not compared.
 */
export async function settledRead<T>(read: () => Promise<T>, message: string, options: { problems?: (value: T) => string[]; timeout?: number } = {}): Promise<T> {
  const seen: { key?: string; value?: T } = {}
  await expect
    .poll(
      async () => {
        const value = await read()
        const key = JSON.stringify(value)
        const settled = key === seen.key
        seen.key = key
        seen.value = value
        return { settled, problems: options.problems?.(value) ?? [] }
      },
      { message, timeout: options.timeout ?? ms(10_000), intervals: [100, 250, 500] },
    )
    .toEqual({ settled: true, problems: [] })
  return seen.value as T
}

/**
 * The boxes of every element each selector finds, in document order, all read in one pass inside
 * the page with no await between two reads, so they all come from one layout.
 */
export async function boxListsInOnePass<N extends string>(page: Page, selectors: Readonly<Record<N, string>>): Promise<Record<N, Rect[]>> {
  const lists = await page.evaluate((entries) => {
    type Read = { x: number; y: number; width: number; height: number }
    const doc = (globalThis as unknown as { document: { querySelectorAll(selector: string): ArrayLike<{ getBoundingClientRect(): Read }> } }).document
    const rectOf = (element: { getBoundingClientRect(): Read }): Read => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return { x, y, width, height }
    }
    return entries.map(([name, selector]) => [name, Array.from(doc.querySelectorAll(selector), rectOf)] as const)
  }, Object.entries<string>(selectors))
  return Object.fromEntries(lists) as Record<N, Rect[]>
}

/**
 * One pass of boxListsInOnePass taken once the layout has settled — two passes in a row read the
 * same boxes — with every selector finding at least one element (`rule` `some`, the default),
 * exactly one (`one`) or any number (`any`). Boxes compared with each other come from that pass.
 */
export async function settledBoxLists<N extends string>(
  page: Page,
  selectors: Readonly<Record<N, string>>,
  message: string,
  options: { rule?: ListRule; timeout?: number } = {},
): Promise<Record<N, Rect[]>> {
  const rule = options.rule ?? 'some'
  return settledRead(() => boxListsInOnePass(page, selectors), message, { problems: (lists) => listProblems(lists, rule), timeout: options.timeout })
}

/** settledBoxLists for selectors that each find exactly one element: the box of each, by name. */
export async function settledBoxes<N extends string>(page: Page, selectors: Readonly<Record<N, string>>, message: string, timeout?: number): Promise<Record<N, Rect>> {
  const lists: Record<string, Rect[]> = await settledBoxLists(page, selectors, message, { rule: 'one', timeout })
  return firstOfEach(lists) as Record<N, Rect>
}

/**
 * The places of React Flow Nodes on the Canvas (their `rf__node-<id>` element's translate), all
 * read in one pass inside the page, once each element is there. Places compared with each other
 * then come from one layout.
 */
export async function flowPositionsInOnePass<N extends string>(page: Page, ids: readonly N[]): Promise<Record<N, { x: number; y: number }>> {
  const selector = (id: string) => `[data-testid="rf__node-${id}"]`
  for (const id of ids) await page.locator(selector(id)).waitFor({ state: 'attached' })
  const reads = await page.evaluate(
    (list) => {
      type Styled = { style: { transform: string } }
      const doc = (globalThis as unknown as { document: { querySelectorAll(selector: string): ArrayLike<Styled> } }).document
      return list.map(([id, css]) => {
        const found = doc.querySelectorAll(css)
        return { id, count: found.length, transform: found.length === 1 ? found[0]!.style.transform : '' }
      })
    },
    ids.map((id) => [id, selector(id)] as const),
  )
  const places: Partial<Record<N, { x: number; y: number }>> = {}
  for (const { id, count, transform } of reads) {
    if (count !== 1) throw new Error(`Node ${id}: ${count} elements in the pass`)
    const place = translateOf(transform)
    if (!place) throw new Error(`Node ${id}: no translate in ${transform}`)
    places[id as N] = place
  }
  return places as Record<N, { x: number; y: number }>
}

/**
 * The box of each selector's one element, all read in one pass (boxListsInOnePass), for a check
 * that polls on its own; null when a selector finds no element or several in this pass.
 */
export async function oneBoxEachInOnePass<N extends string>(page: Page, selectors: Readonly<Record<N, string>>): Promise<Record<N, Rect> | null> {
  const lists: Record<string, Rect[]> = await boxListsInOnePass(page, selectors)
  if (listProblems(lists, 'one').length) return null
  return firstOfEach(lists) as Record<N, Rect>
}

const firstOfEach = (lists: Record<string, Rect[]>): Record<string, Rect> => Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, list[0]!]))

/**
 * "New session" in the sidebar, then `vendor` in its Vendor picker (worfy-multi-vendor ticket 24):
 * Claude Code by default, which every launch can start (its sign-in is the first-run check's). Leaves the window on the
 * Canvas, at the new Session's Node (toNewSessionNode).
 */
export async function newSessionOn(window: Page, vendor = 'claude'): Promise<void> {
  await showSidebarSection(window, 'Sessions')
  await window.getByTestId('sidebar-new-session').click()
  await window.locator(`[data-testid="new-session-vendor-option"][data-vendor="${vendor}"]`).click()
  await toNewSessionNode(window)
}

/**
 * A new Session a person made opens in the Session view with the focus in its field (worfy-polish ticket 553). Checks that,
 * then goes back to the Canvas, centered on its Node by the palette's row of it: most specs go on with that Node.
 */
export async function toNewSessionNode(window: Page): Promise<void> {
  const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
  await expect(view.getByRole('textbox', { name: 'Message Session' })).toBeFocused()
  const nodeId = await view.getAttribute('data-node-id')
  await window.keyboard.press('ControlOrMeta+k')
  // With an empty field the list ends at 50 rows, and a Project with many Tickets has more before the Nodes. The row of a
  // Session matches this word by its title or by its detail.
  await window.getByTestId('palette-input').fill('session')
  await window.locator(`[data-testid="palette-option"][data-command="node:${nodeId}"]`).click()
  await expect(window.getByTestId('command-palette')).toHaveCount(0)
  await expect(viewButton(window, 'canvas')).toHaveAttribute('aria-pressed', 'true')
}

/**
 * The room a test leaves between a control it clicks and each edge of the page (issue #1153). A
 * control outside the page is clicked only after Playwright scrolls the Canvas, which React Flow
 * undoes at once; whether the click lands first is a race, lost on Windows.
 */
export const EDGE_ROOM = 40

/** The page's own size, as it lays out: on Windows the frame and the menu take part of the window. */
export async function innerSize(window: Page): Promise<{ width: number; height: number }> {
  return window.evaluate(() => {
    const dom = globalThis as unknown as PageDom
    return { width: dom.innerWidth, height: dom.innerHeight }
  })
}

/** The smallest distance in pixels between `locator` and an edge of the page; negative when it sticks out. */
export async function roomToEdges(window: Page, locator: Locator): Promise<number> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('the element has no box')
  const page = await innerSize(window)
  return Math.min(box.x, box.y, page.width - box.x - box.width, page.height - box.y - box.height)
}

/**
 * The text of a number src/renderer/theme/AnimatedNumber.tsx draws inside `value`: the final value
 * (`62%`, `$0.0125`), the one a screen reader gets. Assert on this, not on `value` itself: NumberFlow
 * draws its digits in an open shadow root as columns of every digit, and Playwright's text matching
 * reads shadow roots too, so `value` reads as `62%01234567890123456789%`.
 */
export const animatedText = (value: Locator): Locator => value.locator('.w-animated-number__text')

/**
 * The window's clock from `at` on (Playwright's clock: time still flows by itself from there), and the window
 * reloaded on it, so the renderer's first draw already reads it (as test/e2e/session-view.spec.ts does). main's
 * clock is pinned apart, by WORFY_NOW at launch (src/main/clock.ts). worfy-polish ticket 121: a test whose
 * fixture's times are counted from a fixed date sees the same screen on every day it runs.
 */
export async function pinWindowClock(window: Page, at: number): Promise<void> {
  await window.clock.install({ time: at })
  await window.reload()
  await expect(window.getByTestId('app-shell')).toBeVisible()
}

/**
 * A reset time, in seconds, at least `hours` after `from` and on a Wednesday by the local clock. A 7-day window's
 * reset line names its weekday, and `Wed` is the widest of the seven names in the UI font (21.4 px at 10 px on
 * macOS, `Fri` 12.4 px), so a test of the toolbar's width that resets on it measures the widest case on any day
 * it runs (worfy-polish ticket 121). The digits of the time are tabular (src/renderer/limits/LimitBar.tsx).
 */
export function wednesdayReset(from: number, hours: number): number {
  let at = Math.floor(from / 1000) + hours * 3600
  while (new Date(at * 1000).getDay() !== 3) at += 24 * 3600
  return at
}
