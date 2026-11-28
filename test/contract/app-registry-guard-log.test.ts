// The app's Session registry (src/main/agent/app-registry.ts, sharedRegistry) gives its Sessions a folder for the
// guard's refusals (worfy-harness-guarantees ticket 10): `<WORFY_DATA_DIR>/guard-log`, made when the registry is, so every
// Session it starts carries WORFY_GUARD_LOG (the Session to the options: test/unit/guard-deny.test.ts; the options to
// Claude Code's environment: test/unit/agent-query-factory.test.ts and test/unit/agent-options.test.ts; Codex's:
// test/contract/codex-session.test.ts). The data folder is a temporary one; electron is a stand-in, and no Session starts.
import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-guard-log-registry-')))
vi.stubEnv('WORFY_DATA_DIR', dataDir)

afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(dataDir)
})

describe("the app's Session registry and the guard's refusals", () => {
  it('has the folder guard-log of the data folder, made when the registry is', async () => {
    const { sharedRegistry } = await import('../../src/main/agent/app-registry')
    const registry = sharedRegistry()
    expect(registry.guardLogFolder).toBe(join(dataDir, 'guard-log'))
    expect(existsSync(join(dataDir, 'guard-log'))).toBe(true)
    registry.closeAll()
  })
})
