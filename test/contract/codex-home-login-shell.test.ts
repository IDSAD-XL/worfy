// CODEX_HOME of the login shell (worfy-polish ticket 586; docs/features/vendors.md): an app opened from Finder does not
// have the variable a person sets in .zshrc, and the Terminals and the shells of the Sessions do. Everything worfy does
// with the first Codex account — its Sessions, its sign-in, the folder of its settings, the Harness — is in that folder.
//
// The run is not a test run for the folders: WORFY_CLAUDE_HOME is unset, and HOME (USERPROFILE on Windows) and the data
// folder are of the test. The login shell is a stand-in, and no process starts: what a Codex would be started with is noted.
import type { SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VendorAccount } from '../../src/shared/vendors/account'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
const stand = vi.hoisted(() => ({ shell: {} as Record<string, string>, asked: 0, started: [] as (string | undefined)[] }))
vi.mock('../../src/main/agent/env', async (original) => ({
  ...(await original<object>()),
  agentEnv: () => {
    stand.asked += 1
    return Promise.resolve({ env: stand.shell, from: 'login-shell', error: null })
  },
}))
vi.mock('node:child_process', async (original) => ({
  ...(await original<object>()),
  spawn: (_file: string, _args: readonly string[], options: SpawnOptions) => {
    stand.started.push(options.env?.CODEX_HOME)
    throw new Error('no process in this test')
  },
}))

const FIRST = { id: 'codex-1', vendor: 'codex', label: 'Personal', folder: null } as unknown as VendorAccount

let base: string
let home: string
let shellFolder: string

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-codex-home-')))
  home = join(base, 'home')
  shellFolder = join(base, 'codex-of-the-shell')
  for (const folder of [join(home, '.codex'), shellFolder]) mkdirSync(folder, { recursive: true })
  stand.shell = { CODEX_HOME: shellFolder }
  stand.asked = 0
  stand.started = []
  vi.stubEnv('WORFY_CLAUDE_HOME', undefined)
  vi.stubEnv('CODEX_HOME', undefined)
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('WORFY_DATA_DIR', join(base, 'data'))
  vi.resetModules()
})
afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(base)
})

const codexEnv = async (env?: Record<string, string | undefined>) => (await import('../../src/main/storage/vendor-homes')).codexEnv(env)

it("is worfy's own environment with the folder the shell names; without one there, or in a test run, as it is", async () => {
  const own = { PATH: '/bin', CODEX_HOME: '/elsewhere' }
  expect(await codexEnv(own)).toEqual({ PATH: '/bin', CODEX_HOME: shellFolder })
  for (const shell of [{}, { CODEX_HOME: '' }]) {
    stand.shell = shell as Record<string, string>
    expect(await codexEnv(own)).toBe(own)
  }
  stand.shell = { CODEX_HOME: shellFolder }
  stand.asked = 0
  const run = { ...own, WORFY_CLAUDE_HOME: '/test' }
  expect(await codexEnv(run)).toBe(run)
  expect(stand.asked).toBe(0)
})

it('on Windows is the only spelling of the variable, whichever the shell and worfy have', async () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  stand.shell = { Codex_Home: shellFolder }
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
    expect(await codexEnv({ codex_home: '/elsewhere' })).toEqual({ CODEX_HOME: shellFolder })
  } finally {
    Object.defineProperty(process, 'platform', platform)
  }
})

it('a Session, the question who is signed in and that of Settings start Codex in it', async () => {
  const { appServerOptions } = await import('../../src/main/vendors/codex/session')
  expect((await appServerOptions()).env?.CODEX_HOME).toBe(shellFolder)
  const { appCodexStarter } = await import('../../src/main/vendors/codex/account')
  await expect(Promise.resolve(appCodexStarter(() => undefined))).rejects.toThrow()
  const { readAccountSignIn } = await import('../../src/main/vendors/account-sign-in')
  await expect(readAccountSignIn(FIRST)).rejects.toThrow()
  expect(stand.started).toEqual([shellFolder, shellFolder])
})

it('Health check, the settings of the first account and the Harness are of it', async () => {
  const { appAccountDeps } = await import('../../src/main/first-run/vendor-checks')
  expect(await (await appAccountDeps()).firstCodexFolder()).toBe(shellFolder)

  const { vendorsHandlers } = await import('../../src/main/ipc/vendors')
  const store = { list: () => [FIRST], get: () => FIRST } as never
  const write = vendorsHandlers({ accountStore: () => store, confirm: () => Promise.resolve(true) }).find((entry) => entry.channel.name === 'vendors.codexMcpFileStore')!
  expect(await write.handle({ accountId: FIRST.id } as never, { event: {} as never })).toEqual({ written: true })
  expect(readFileSync(join(shellFolder, 'config.toml'), 'utf8')).toContain('mcp_oauth')
  expect(existsSync(join(home, '.codex', 'config.toml'))).toBe(false)

  // Neither program is there: the state is an error, and names the folder the agents go to.
  vi.stubEnv('WORFY_CODEX_CLI', join(base, 'no-codex'))
  vi.stubEnv('WORFY_CLAUDE', join(base, 'no-claude'))
  const { appInstaller } = await import('../../src/main/ipc/harness')
  expect((await appInstaller().status()).codex?.agentsDir).toBe(join(shellFolder, 'agents'))
})
