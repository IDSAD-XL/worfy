// The app's Session registry (src/main/agent/app-registry.ts, sharedRegistry) gives every Session it starts the
// Masking of worfy-prompt-privacy ticket 03 (appSessionMasking): the app's one Masking store keeps the tables, and the
// masked copies of attached files go to `<WORFY_DATA_DIR>/attachments/masked`. What a Session does with it:
// test/contract/masking-send.test.ts. The data folder is a temporary one; electron is a stand-in, and no Session starts.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-masking-registry-')))
vi.stubEnv('WORFY_DATA_DIR', dataDir)
vi.stubEnv('WORFY_CLAUDE_HOME', join(dataDir, 'claude-home'))
vi.stubEnv('CODEX_HOME', join(dataDir, 'codex-home'))

afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(dataDir)
})

describe("the app's Session registry and Masking", () => {
  it("masks with the app's Masking store, copies into the data folder, and reads no settings for a folder in no Project", async () => {
    const { sharedRegistry } = await import('../../src/main/agent/app-registry')
    const { appMaskingStore } = await import('../../src/main/masking/store')
    const registry = sharedRegistry()
    expect(registry.masking).not.toBeNull()
    expect(registry.masking!.store).toBe(appMaskingStore())
    expect(registry.masking!.copiesDir).toBe(join(dataDir, 'attachments', 'masked'))
    expect(registry.masking!.settings(join(dataDir, 'nowhere'))).toBeNull()
    registry.closeAll()
  })
})
