// How src/main/ipc/first-run.ts ends the contract set of the Health rows "Harness on Claude Code" when worfy quits
// (worfy-harness-guarantees ticket 09, review round 2), over a mocked `electron` (the pattern of
// test/contract/update-harness-wiring.test.ts): its `will-quit` listener calls stop() of the module's one
// HarnessClaudeCheck. What stop() does to the running processes is test/unit/contract-runner-stop.test.ts and
// test/unit/harness-claude-health.test.ts. Nothing runs `claude` here: the check is recorded, not run.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const seen = vi.hoisted(() => ({ quit: [] as (() => void)[], stops: 0, checks: 0 }))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '/nowhere',
    on: (event: string, listener: () => void) => {
      if (event === 'will-quit') seen.quit.push(listener)
    },
    quit: () => undefined,
  },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
  shell: { openExternal: () => Promise.resolve() },
}))

vi.mock('../../src/main/ipc/workflow', () => ({ workflowHub: { retryFailedLayouts: () => Promise.resolve(0) } }))

vi.mock('../../src/main/first-run/harness-claude', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/first-run/harness-claude')>()
  class RecordedCheck extends actual.HarnessClaudeCheck {
    constructor(...args: ConstructorParameters<typeof actual.HarnessClaudeCheck>) {
      super(...args)
      seen.checks += 1
    }

    override stop(): void {
      seen.stops += 1
      super.stop()
    }
  }
  return { ...actual, HarnessClaudeCheck: RecordedCheck }
})

beforeAll(async () => {
  // The rows exist under the fake agent only with WORFY_HARNESS_CONTRACT; with it the module makes its check whatever
  // agent this run has.
  vi.stubEnv('WORFY_HARNESS_CONTRACT', 'worfy=passed')
  await import('../../src/main/ipc/first-run')
})

afterAll(() => {
  vi.unstubAllEnvs()
})

describe('the contract set of Health ends when worfy quits', () => {
  it('the will-quit listener of src/main/ipc/first-run.ts calls stop() of its Harness on Claude Code check, once', () => {
    expect(seen.checks).toBe(1)
    expect(seen.stops).toBe(0)
    for (const listener of seen.quit) listener()
    expect(seen.stops).toBe(1)
  })
})
