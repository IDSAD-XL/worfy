// A Playwright reporter (playwright.config.ts) that names each e2e test in the log of CI as it starts.
// Off a terminal the list reporter prints a test only when it ends, so the log of a run that hung did
// not say which test it hung in (worfy-polish ticket 265, macos-e2e (3/3) of run 50898482567). In a
// log that stops, the last "[e2e] started" line with no line of the list reporter after it is the test
// that was running. Nothing outside CI: a person sees the running test in the terminal.
import { relative } from 'node:path'
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import { testName } from './flaky-reporter'

export default class StartedReporter implements Reporter {
  onTestBegin(test: TestCase, result: TestResult): void {
    if (!process.env.CI) return
    const file = relative(process.cwd(), test.location.file).replaceAll('\\', '/')
    process.stdout.write(`[e2e] started ${file}:${test.location.line} > ${testName(test)}${result.retry > 0 ? ` (retry #${result.retry})` : ''}\n`)
  }

  printsToStdio(): boolean {
    return false
  }
}
