// CODEX_HOME of the login shell (worfy-polish ticket 586; docs/features/vendors.md): an app opened from Finder does not
// have the variable a person sets in .zshrc, and the Terminals and the shells of the Sessions do. Everything worfy does
// with the first Codex account — its Sessions, its sign-in, the folder of its settings, the Harness — is in that folder.
//
// The run is not a test run for the folders: WORFY_CLAUDE_HOME is unset, and HOME (USERPROFILE on Windows) and the data
// folder are of the test. The login shell is a stand-in, and no process starts: what a Codex would be started with is noted.
import type { SpawnOptions } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import type { VendorAccount } from '../../src/shared/vendors/account'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))
const stand = vi.hoisted(() => ({ shell: {} as Record<string, string>, from: 'login-shell', answered: Promise.resolve(), asked: 0, started: [] as (string | undefined)[] }))
vi.mock('../../src/main/agent/env', async (original) => ({
  ...(await original<object>()),
  agentEnv: async () => {
    stand.asked += 1
    await stand.answered
    return { env: stand.shell, from: stand.from, error: null }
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
  stand.from = 'login-shell'
  stand.answered = Promise.resolve()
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

const homes = () => import('../../src/main/storage/vendor-homes')
const codexEnv = async (env?: Record<string, string | undefined>) => (await homes()).codexEnv(env)
/** worfy started again, with this answer of the login shell. */
function restarted(shell: Record<string, string>): void {
  vi.resetModules()
  stand.shell = shell
}
/** The lines of the log about Codex since the last call. */
function warned(): () => string[] {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  onTestFinished(() => warn.mockRestore())
  return () => warn.mock.calls.splice(0).map(([line]) => String(line)).filter((line) => line.startsWith('[codex]'))
}

it("is worfy's own environment with the folder the shell names; without one there, or in a test run, as it is", async () => {
  const own = { PATH: '/bin', CODEX_HOME: '/elsewhere' }
  expect(await codexEnv(own)).toEqual({ PATH: '/bin', CODEX_HOME: shellFolder })
  for (const shell of [{}, { CODEX_HOME: '' }]) {
    restarted(shell as Record<string, string>)
    expect(await codexEnv(own)).toBe(own)
  }
  restarted({ CODEX_HOME: shellFolder })
  stand.asked = 0
  const run = { ...own, WORFY_CLAUDE_HOME: '/test' }
  expect(await codexEnv(run)).toBe(run)
  expect(stand.asked).toBe(0)
})

it('is one folder until worfy starts again, whatever the shell says later', async () => {
  let answer = (): void => undefined
  stand.answered = new Promise((done) => (answer = done))
  stand.shell = {}
  stand.from = 'fallback'
  // Asked by two at once, before the shell answered.
  const both = Promise.all([codexEnv({ PATH: '/bin' }), codexEnv({ PATH: '/bin' })])
  answer()
  expect(await both).toEqual([{ PATH: '/bin' }, { PATH: '/bin' }])
  // The shell that did not answer in time has answered since (recaptureAgentEnv), and names a folder.
  stand.shell = { CODEX_HOME: shellFolder }
  stand.from = 'login-shell'
  expect(await codexEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin' })
  // The folder is still the guess, though the shell has answered since (homesKnown).
  const { codexFolderUnsure, homesKnown, olderCodexThreads } = await homes()
  expect(await homesKnown()).toBe(true)
  const guess = (folder: string): string => `The login shell did not answer when worfy first asked it, so Codex looked in ${folder}, and CODEX_HOME may name another folder. Start worfy again to look there`
  expect(await codexFolderUnsure({ PATH: '/bin' })).toBe(guess(join('~', '.codex')))
  expect(await codexFolderUnsure({ PATH: '/bin', CODEX_HOME: shellFolder })).toBe(guess(shellFolder))
  expect(await olderCodexThreads({ PATH: '/bin' })).toBe(guess(join('~', '.codex')))
  expect(await codexFolderUnsure({ WORFY_CLAUDE_HOME: '/test' })).toBeNull()
  restarted({ CODEX_HOME: shellFolder })
  expect(await (await homes()).codexFolderUnsure()).toBeNull()
  expect(await codexEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin', CODEX_HOME: shellFolder })
  stand.shell = { CODEX_HOME: join(base, 'another') }
  expect(await codexEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin', CODEX_HOME: shellFolder })
})

it('is no relative path, and `~` at its start is the home folder, as a quoted one in .zshrc leaves it', async () => {
  const lines = warned()
  restarted({ CODEX_HOME: 'codex-work' })
  // Each process would read it from its own folder: neither that of the shell nor one of worfy's own counts.
  expect(await codexEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin' })
  expect(await codexEnv({ PATH: '/bin', CODEX_HOME: './codex' })).toEqual({ PATH: '/bin' })
  expect(await codexEnv({ PATH: '/bin', CODEX_HOME: '/elsewhere' })).toEqual({ PATH: '/bin', CODEX_HOME: '/elsewhere' })
  expect(lines()).toEqual(['[codex] CODEX_HOME of the login shell is a relative path, so it does not count'])
  mkdirSync(join(home, 'codex-work'))
  restarted({ CODEX_HOME: '~/codex-work' })
  expect(await codexEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin', CODEX_HOME: join(home, 'codex-work') })
  // `~user` is the home of another, which only a shell can tell.
  restarted({ CODEX_HOME: '~user/codex-work' })
  expect(await codexEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin' })
})

it('that is not there is told once in the log, and to Health check', async () => {
  const lines = warned()
  expect(await (await homes()).missingCodexFolder()).toBeNull()
  expect(lines()).toEqual([])
  const gone = join(base, 'gone')
  restarted({ CODEX_HOME: gone })
  const { missingCodexFolder } = await homes()
  expect(await missingCodexFolder()).toBe(gone)
  expect(await codexEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin', CODEX_HOME: gone })
  expect(lines()).toEqual([`[codex] the folder CODEX_HOME of the login shell names is not there: ${gone}`])
  mkdirSync(gone)
  expect(await missingCodexFolder()).toBeNull()
  expect(await missingCodexFolder({ WORFY_CLAUDE_HOME: '/test', CODEX_HOME: join(base, 'no') })).toBeNull()
})

it('names where the older conversations are, when they are not in the folder Codex looks in', async () => {
  const older = async (env?: Record<string, string | undefined>) => (await homes()).olderCodexThreads(env)
  const own = join('~', '.codex')
  expect(await older()).toBe(`Codex looked in ${shellFolder}; older conversations are in ${own}`)
  expect(await older({ WORFY_CLAUDE_HOME: '/test', CODEX_HOME: shellFolder })).toBeNull()
  mkdirSync(join(home, 'codex-work'))
  restarted({ CODEX_HOME: join(home, 'codex-work') })
  expect(await older()).toBe(`Codex looked in ${join('~', 'codex-work')}; older conversations are in ${own}`)
  // One folder: nothing else to name. Nor when `~/.codex` is not there.
  for (const shell of [{}, { CODEX_HOME: join(home, '.codex') }, { CODEX_HOME: '~/.codex/' }]) {
    restarted(shell as Record<string, string>)
    expect(await older()).toBeNull()
  }
  restarted({ CODEX_HOME: shellFolder })
  rmdirSync(join(home, '.codex'))
  expect(await older()).toBeNull()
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
