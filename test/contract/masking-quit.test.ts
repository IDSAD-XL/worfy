// A Masking table the disk refused is written when worfy quits (worfy-polish ticket 475): the app's Session registry
// (src/main/agent/app-registry.ts, sharedRegistry) asks the store once its Sessions are closed. What the store does with
// such a table is in test/contract/masking-store.test.ts. The data folder is a temporary one; electron is a stand-in, and
// no Session starts.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { removeTestTree } from '../remove'

const seen = vi.hoisted(() => ({ quit: [] as (() => void)[] }))

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: (event: string, listener: () => void) => void (event === 'will-quit' && seen.quit.push(listener)) },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-masking-quit-')))
vi.stubEnv('WORFY_DATA_DIR', dataDir)

afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(dataDir)
})

it('the quit writes the tables that are only held in memory', async () => {
  const { sharedRegistry } = await import('../../src/main/agent/app-registry')
  const { appMaskingStore, MaskingStore } = await import('../../src/main/masking/store')
  sharedRegistry()
  // The app has one store: a repeat of this test in the same process needs a Session of its own.
  const session = { vendor: 'codex', id: randomUUID() } as const
  const table = new PlaceholderTable()
  table.placeholderFor('EMAIL', 'anna.made-up@example.com')
  appMaskingStore().holdTable(session, table)
  expect(new MaskingStore(join(dataDir, 'masking', 'store.json')).table(session).snapshot().values).toEqual({})
  for (const listener of seen.quit) listener()
  expect(new MaskingStore(join(dataDir, 'masking', 'store.json')).table(session).snapshot().values).toEqual({ '‹EMAIL_1›': 'anna.made-up@example.com' })
})
