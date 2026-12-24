// How fast this machine starts Electron, whatever worfy does: the start of a blank window
// (test/e2e/blank-window.mjs) by the same Electron. The start test of test/e2e/epic-frame.spec.ts takes it
// beside each one-Ticket start, and test/e2e/start-budget.ts holds worfy's starts against it.
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ms } from '../time-scale'

const BLANK_APP = join(import.meta.dirname, 'blank-window.mjs')

/**
 * Milliseconds from the start of the process of a blank Electron window to its exit, right after the
 * window's first paint, in the new app data folder `userData` (cold, as worfy's own starts there are).
 * Null when it did not end with exit code 0 in time: the machine is then not measured.
 */
export function blankStart(userData: string): number | null {
  mkdirSync(userData)
  const electron = createRequire(import.meta.url)('electron') as string
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const from = performance.now()
  const run = spawnSync(electron, [BLANK_APP, userData], { env, stdio: 'ignore', timeout: ms(10_000) })
  return run.status === 0 ? Math.round(performance.now() - from) : null
}
