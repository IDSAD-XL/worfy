// What an Accept asks of a Project in the running app (acceptProject and placeOfProject of src/main/schedules/app.ts,
// worfy-polish ticket 343): the real wiring over real git. The list of Projects and the login shell's environment are
// stand-ins; the repositories a Profile names are test/contract/schedule-several-repositories.test.ts.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NEEDS_COMMIT } from '../../src/shared/schedules/acceptance'
import { removeTestTree } from '../remove'

const world = vi.hoisted(() => ({ root: '', env: {} as NodeJS.ProcessEnv }))
vi.mock('electron', () => ({ app: { getPath: () => world.root, on: () => undefined, isPackaged: false }, BrowserWindow: {}, Notification: {}, ipcMain: {}, powerSaveBlocker: {}, powerMonitor: {}, shell: {} }))
vi.mock('../../src/main/agent/env', async (original) => ({ ...(await original<object>()), agentEnv: () => Promise.resolve({ env: world.env }) }))
vi.mock('../../src/main/projects/store', async (original) => ({
  ...(await original<object>()),
  projectStore: () => ({ find: (id: string) => (id === 'shop-0001' ? { id, name: 'shop', path: join(world.root, 'shop') } : undefined) }),
}))

const { acceptProject, placeOfProject } = await import('../../src/main/schedules/app')

beforeEach(() => {
  world.root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-343-')))
  world.env = { ...process.env, GIT_CONFIG_GLOBAL: join(world.root, 'global-config'), GIT_CONFIG_NOSYSTEM: '1' }
  mkdirSync(join(world.root, 'shop'))
})

afterEach(() => {
  removeTestTree(world.root)
})

it('an Accept hears what main finds in the folder of the Project: no commit yet, then a repository a run can take', async () => {
  const git = (...args: string[]): void => void execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: join(world.root, 'shop'), env: world.env, stdio: 'ignore' })
  git('init', '-q')
  expect(await acceptProject('shop-0001')).toEqual({ place: { ok: false, error: NEEDS_COMMIT } })
  expect(await placeOfProject('shop-0001')).toEqual({ ok: false, error: NEEDS_COMMIT })
  git('commit', '-q', '--allow-empty', '-m', 'first')
  expect(await acceptProject('shop-0001')).toEqual({ place: { ok: true, repositories: [] } })
})

it('a Project this Machine does not list has no place', async () => {
  expect(await acceptProject('elsewhere-0001')).toBeUndefined()
  await expect(placeOfProject('elsewhere-0001')).rejects.toThrow('Project not found')
})
