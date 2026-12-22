// The line the e2e run of CI prints as each test starts (test/e2e/started-reporter.ts): a run stopped
// from outside names the test it was in.
import { join } from 'node:path'
import type { TestCase, TestResult } from '@playwright/test/reporter'
import { afterEach, describe, expect, it, vi } from 'vitest'
import StartedReporter from '../e2e/started-reporter'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

/** A Playwright test in a describe block of this spec file, as a reporter gets it. */
function playwrightTest(file: string, line: number, title: string): TestCase {
  const root = { type: 'project', title: '' }
  const fileSuite = { type: 'file', title: file, parent: root }
  const block = { type: 'describe', title: 'the Canvas', parent: fileSuite }
  return { title, location: { file: join(process.cwd(), ...file.split('/')), line, column: 1 }, parent: block } as unknown as TestCase
}

/** What the reporter prints as this test starts, with CI set to `ci` (undefined: CI unset). */
function printed(ci: string | undefined, retry: number): string {
  vi.stubEnv('CI', ci)
  const out: string[] = []
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => out.push(String(chunk)) > 0)
  new StartedReporter().onTestBegin(playwrightTest('test/e2e/a.spec.ts', 12, 'a card opens'), { retry } as TestResult)
  vi.restoreAllMocks()
  return out.join('')
}

describe('test/e2e/started-reporter.ts', () => {
  it('in CI names the test as it starts, before it can hang: its file, line and full name, one line each', () => {
    expect(printed('true', 0)).toBe('[e2e] started test/e2e/a.spec.ts:12 > the Canvas > a card opens\n')
  })

  it('says which retry it is', () => {
    expect(printed('true', 1)).toBe('[e2e] started test/e2e/a.spec.ts:12 > the Canvas > a card opens (retry #1)\n')
  })

  it('prints nothing outside CI', () => {
    expect(printed(undefined, 0)).toBe('')
  })

  it('leaves the terminal to the list reporter', () => {
    expect(new StartedReporter().printsToStdio()).toBe(false)
  })
})
