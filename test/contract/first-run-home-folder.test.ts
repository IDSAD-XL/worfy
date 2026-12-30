// The Claude Code process that the sign-in check asks starts in the home folder (accountInfo, src/main/ipc/first-run.ts).
// On Windows that is USERPROFILE: a HOME of the person's own, as Git Bash writes one, may name no folder there, and
// the process then did not start (worfy-polish ticket 596). Windows is played by the platform; nothing is started.
import { afterEach, expect, it, vi } from 'vitest'

const world = vi.hoisted(() => ({ env: {} as Record<string, string>, cwds: [] as string[] }))
vi.mock('electron', () => ({ app: { on: () => undefined, getPath: () => '/nowhere' }, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined, on: () => undefined } }))
vi.mock('../../src/main/agent/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/agent/env')>()),
  agentEnv: () => Promise.resolve({ env: world.env }),
}))
vi.mock('../../src/main/vendors/claude/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/vendors/claude/query')>()),
  queryFactoryFromEnv: () => (request: { cwd: string }) => {
    world.cwds.push(request.cwd)
    return Promise.resolve({ accountInfo: () => Promise.resolve({ email: 'user@example.com' }), close: () => undefined })
  },
}))

const { askSignedInAccount } = await import('../../src/main/ipc/first-run')
const real = Object.getOwnPropertyDescriptor(process, 'platform')!

afterEach(() => {
  Object.defineProperty(process, 'platform', real)
  world.cwds = []
})

it.each([
  ['win32', { HOME: '/c/Users/user', USERPROFILE: 'C:\\Users\\user' }, 'C:\\Users\\user'],
  ['win32', { USERPROFILE: 'C:\\Users\\user' }, 'C:\\Users\\user'],
  ['darwin', { HOME: '/Users/user', USERPROFILE: 'C:\\Users\\user' }, '/Users/user'],
] as const)('%s with %j: the process starts in %s', async (platform, env, home) => {
  world.env = env
  Object.defineProperty(process, 'platform', { ...real, value: platform })
  await askSignedInAccount()
  expect(world.cwds).toEqual([home])
})
