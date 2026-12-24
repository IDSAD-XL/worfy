// Times the probe window (test/e2e/probe-window.mjs): how fast this machine is, whatever worfy does. The start
// test of test/e2e/epic-frame.spec.ts takes it right before each one-Ticket start, and machineOf in
// test/e2e/start-budget.ts compares it with the runner's usual time.
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ms } from '../time-scale'

/**
 * Milliseconds from the start of the probe window's process to its exit, in the new app data folder
 * `userData` (cold, as worfy's own starts in that test are). Null when it did not end with exit code 0 in
 * time: the machine is then not measured.
 */
export function probeStart(userData: string): number | null {
  mkdirSync(userData)
  const electron = createRequire(import.meta.url)('electron') as string
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const from = performance.now()
  const run = spawnSync(electron, [join(import.meta.dirname, 'probe-window.mjs'), userData], { env, stdio: 'ignore', timeout: ms(10_000) })
  return run.status === 0 ? Math.round(performance.now() - from) : null
}
