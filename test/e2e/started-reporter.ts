// A Playwright reporter (playwright.config.ts) that names each e2e test in the log of CI as it starts.
// Off a terminal the list reporter prints a test only when it ends, so the log of a run that hung did
// not say which test it hung in (worfy-polish ticket 265, macos-e2e (3/3) of run 50898482567). In a
// log that stops, the last "[e2e] started" line with no line of the list reporter after it is the test
// that was running. Nothing outside CI: a person sees the running test in the terminal.
import { relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import { blankStart } from './blank-start'
import { testName } from './flaky-reporter'
import { directStartEnv } from './launch-env'

// Temporary, for one CI run of worfy-polish ticket 399: the blank window beside the start of
// window.spec.ts:16 (a data folder that is a file), which has recorded times, on every runner of the run.
function calibrate(): void {
  const root = mkdtempSync(join(tmpdir(), 'worfy-calibrate-'))
  writeFileSync(join(root, 'data'), 'not a folder')
  const electron = createRequire(import.meta.url)('electron') as string
  const env = directStartEnv({ dataDir: join(root, 'data'), claudeHome: root, env: { WORFY_STARTUP_DIALOG: 'off' } })
  const failed = (): number => {
    const from = performance.now()
    spawnSync(electron, [process.cwd()], { env, stdio: 'ignore', timeout: 30_000 })
    return Math.round(performance.now() - from)
  }
  mkdirSync(join(root, 'blank'))
  const blanks: (number | null)[] = []
  const fails: number[] = []
  for (let n = 0; n < 6; n += 1) {
    blanks.push(blankStart(join(root, 'blank', String(n))))
    fails.push(failed())
  }
  process.stdout.write(`calibration399 blank ${blanks.join(' ')} failedStart ${fails.join(' ')}\n`)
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
