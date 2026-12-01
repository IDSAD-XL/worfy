import { homedir } from 'node:os'
import { join, posix, resolve, win32 } from 'node:path'
import { isWindowsAbsolutePath } from '../../shared/paths'

type Env = Readonly<Record<string, string | undefined>>

/** A packaged worfy.app, or a dev run of the unpacked bundle (`pnpm dev`, `electron .`). */
export type BuildKind = 'packaged' | 'dev'

// The packaged layout is the default, so code that runs before the entry point reports the
// build kind keeps the folder worfy has always used.
let currentBuildKind: BuildKind = 'packaged'

/**
 * Called once by src/main/index.ts from app.isPackaged, before anything reads dataRoot(). A dev
 * run then keeps its state apart from the stable copy that runs Autopilot over worfy itself.
 */
export function setBuildKind(kind: BuildKind): void {
  currentBuildKind = kind
}

/**
 * Root of worfy's own state (ADR 0005). The packaged app uses worfy, a dev run worfy-dev, so both
 * can run at once without sharing limits.json or bindings.json: on macOS (and any other system but
 * Windows) in ~/Library/Application Support, on Windows in %APPDATA% (<home>\AppData\Roaming when
 * APPDATA is missing or not absolute; worfy-windows ticket 08, ADR-0054) — the folder Electron's
 * app.getPath('appData') gives there. userData is set from this, not read from Electron: both
 * builds share the app name, so their folders would merge (ADR-0023). WORFY_DATA_DIR overrides
 * either, so tests run against a temporary directory.
 * This module is the only place in the app that knows where worfy's data lives. The one copy
 * outside it is scripts/statusline-bridge.mjs, which runs without the app; it writes to both
 * default folders, and test/contract/statusline-bridge.test.ts derives them from dataRoot(), so
 * renaming a folder here fails that test until the script follows.
 */
export function dataRoot(env: Env = process.env, kind: BuildKind = currentBuildKind, platform: NodeJS.Platform = process.platform): string {
  const override = env.WORFY_DATA_DIR
  if (override) return resolve(override)
  const name = kind === 'dev' ? 'worfy-dev' : 'worfy'
  if (platform === 'win32') {
    const appData = env.APPDATA !== undefined && isWindowsAbsolutePath(env.APPDATA) ? env.APPDATA : win32.join(homedir(), 'AppData', 'Roaming')
    return win32.join(appData, name)
  }
  return join(homedir(), 'Library', 'Application Support', name)
}

/**
 * The folder of worfy's diagnostics in its data root: the log of main-thread blocks the watchdog writes
 * (src/main/perf/watchdog.ts, worfy-perf ticket 03).
 */
export function diagnosticsDir(env: Env = process.env): string {
  return join(dataRoot(env), 'diagnostics')
}

/**
 * Root of Claude Code's home directory, read but never written by worfy. WORFY_CLAUDE_HOME
 * overrides it, so tests run against a fixture directory.
 */
export function claudeHome(env: Env = process.env): string {
  const override = env.WORFY_CLAUDE_HOME
  return override ? resolve(override) : join(homedir(), '.claude')
}

/**
 * The folder Claude Code started with `env` keeps its configuration in: CLAUDE_CONFIG_DIR when set, else
 * `<home>/.claude` (the runtime's config home; worfy-memory ticket 01). WORFY_CLAUDE_HOME still wins, so a test or
 * e2e run with a temporary Claude home never reaches a real configuration folder named in the shell's environment.
 * `platform` picks the path rules, so the Windows form is computed on any host.
 */
export function claudeConfigDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, home: string = homedir()): string {
  const path = platform === 'win32' ? win32 : posix
  if (env.WORFY_CLAUDE_HOME) return path.resolve(env.WORFY_CLAUDE_HOME)
  if (env.CLAUDE_CONFIG_DIR) return path.resolve(env.CLAUDE_CONFIG_DIR)
  return path.join(home, '.claude')
}

/**
 * Root of the Harness on the machine (ADR-0040): the plugin in `plugin/`, the Gate registry and
 * state in `gate/`, the Profiles in `projects/`. Read but never written by worfy; the installer
 * (worfy-harness ticket 13) puts it there. WORFY_HARNESS_HOME overrides it; without it the folder
 * sits in the Claude home given (claudeHome() by default), so a test or e2e run with a temporary
 * WORFY_CLAUDE_HOME never sees the real ~/.claude/worfy-harness.
 */
export function harnessHome(env: Env = process.env, home: string = claudeHome(env)): string {
  const override = env.WORFY_HARNESS_HOME
  return override ? resolve(override) : join(home, 'worfy-harness')
}
