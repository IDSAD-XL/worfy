// A Playwright reporter (playwright.config.ts) that names each e2e test in the log of CI as it starts.
// Off a terminal the list reporter prints a test only when it ends, so the log of a run that hung did
// not say which test it hung in (worfy-polish ticket 265, macos-e2e (3/3) of run 50898482567). In a
// log that stops, the last "[e2e] started" line with no line of the list reporter after it is the test
// that was running. Nothing outside CI: a person sees the running test in the terminal.
import { relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import { testName } from './flaky-reporter'
import { directStartEnv } from './launch-env'

// Temporary, for one CI run of worfy-polish ticket 399: candidates for the measure of a machine's speed beside
// the start of window.spec.ts:16 (a data folder that is a file), which has recorded times, on every runner of the run.
function calibrate(): void {
  const root = mkdtempSync(join(tmpdir(), 'worfy-calibrate-'))
  writeFileSync(join(root, 'data'), 'not a folder')
  const electron = createRequire(import.meta.url)('electron') as string
  const worfy = directStartEnv({ dataDir: join(root, 'data'), claudeHome: root, env: { WORFY_STARTUP_DIALOG: 'off' } })
  const plain = { ...process.env }
  delete plain.ELECTRON_RUN_AS_NODE
  const times: Record<string, (number | string)[]> = {}
  const note = (name: string, took: number | string): void => void (times[name] ??= []).push(took)
  const timed = (name: string, work: () => void): void => {
    const from = performance.now()
    work()
    note(name, Math.round(performance.now() - from))
  }
  let count = 0
  const app = (mode: string): string => {
    count += 1
    const run = spawnSync(electron, [join(import.meta.dirname, 'cal-app.mjs'), join(root, `data-${count}`), mode], { env: plain, encoding: 'utf8', timeout: 30_000 })
    return run.status === 0 ? run.stdout.trim() : `failed-${run.status}`
  }
  const asNode = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15_000)
  for (let n = 0; n < 7; n += 1) {
    timed('failedStart', () => void spawnSync(electron, [process.cwd()], { env: worfy, stdio: 'ignore', timeout: 30_000 }))
    timed('ready', () => void app('ready'))
    timed('typescript', () => void app('typescript'))
    let page = ''
    timed('windowWork', () => (page = app('work')))
    note('page', page.replace(/[^]*page=/, ''))
    timed('node', () => void spawnSync(process.execPath, ['-e', "require('typescript')"], { stdio: 'ignore' }))
    timed('loop', () => {
      let x = 1
      for (let i = 0; i < 1.5e8; i += 1) x = (x * 1103515245 + 12345) | 0
      if (x === 0) process.stdout.write('')
    })
    // One Node process that starts four more at once and waits for them all.
    timed('four', () =>
      void spawnSync(electron, ['-e', "for (let i = 0; i < 4; i++) require('child_process').spawn(process.execPath, ['-e', \"require('typescript')\"], { stdio: 'ignore' })"], { env: asNode, stdio: 'ignore' }),
    )
  }
  process.stdout.write(`calibration399 ${Object.entries(times).map(([name, all]) => `${name} ${all.join(' ')}`).join(' | ')}\n`)
}

export default class StartedReporter implements Reporter {
  onBegin(): void {
    if (process.env.GITHUB_ACTIONS === 'true') calibrate()
  }

  onTestBegin(test: TestCase, result: TestResult): void {
    if (!process.env.CI) return
    const file = relative(process.cwd(), test.location.file).replaceAll('\\', '/')
    process.stdout.write(`[e2e] started ${file}:${test.location.line} > ${testName(test)}${result.retry > 0 ? ` (retry #${result.retry})` : ''}\n`)
  }

  printsToStdio(): boolean {
    return false
  }
}
