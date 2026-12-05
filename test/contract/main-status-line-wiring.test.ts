// How src/main/index.ts refreshes the status line bridge in the Harness home (worfy-harness-standalone
// ticket 04, review rounds 1 and 2), over a mocked `electron`: the start calls refreshLimitsBridge once,
// after the IPC handlers are registered, and src/main/ipc/first-run.ts — whose top level reads worfy's
// data folder — is evaluated only after the start has set the build kind (setBuildKind), as the lazy
// load of registerIpc did before. refreshLimitsBridge itself is replaced: no run touches a Harness home
// here (test/unit/statusline-harness-home.test.ts checks refreshBridge).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

/** How long a test waits for the start: on a loaded machine it takes longer than the 1 s vi.waitFor waits by default. */
const START_WAIT = { timeout: ms(10_000) }

const electron = vi.hoisted(() => ({
  createMainWindow: vi.fn(),
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  ipcMain: { handle: vi.fn() },
}))

/** What happened during the start, in order. */
const order = vi.hoisted(() => [] as string[])

vi.mock('../../src/main/harness/status-line-app', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/harness/status-line-app')>()
  return { ...actual, refreshLimitsBridge: vi.fn(() => order.push(`refreshLimitsBridge after ${electron.ipcMain.handle.mock.calls.length} handlers`)) }
})

vi.mock('../../src/main/storage/paths', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/storage/paths')>()
  return {
    ...actual,
    setBuildKind: (kind: Parameters<typeof actual.setBuildKind>[0]) => {
      order.push('setBuildKind')
      actual.setBuildKind(kind)
    },
  }
})

vi.mock('../../src/main/ipc/first-run', async (importOriginal) => {
  order.push('ipc/first-run evaluated')
  return importOriginal()
})

vi.mock('../../src/main/link/service', () => ({
  startAppLink: () => Promise.resolve({}),
  appLinkService: () => undefined,
  appLinkProblem: () => 'the link service is replaced in this test',
  onAppLinkStart: () => () => undefined,
  stopLinkOnQuit: vi.fn(),
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    requestSingleInstanceLock: () => true,
    // src/main/quit-listeners.ts raises the limit of the app's listeners first.
    setMaxListeners: () => undefined,
    setPath: vi.fn(),
    setAppUserModelId: vi.fn(),
    whenReady: () => Promise.resolve(),
    on: vi.fn(),
    exit: vi.fn(),
    getVersion: () => '1.2.3',
  },
  Menu: { buildFromTemplate: (template: unknown) => ({ template }), setApplicationMenu: vi.fn(), getApplicationMenu: () => null },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: { showErrorBox: vi.fn() },
  powerMonitor: { on: vi.fn() },
  ipcMain: electron.ipcMain,
  protocol: electron.protocol,
}))

vi.mock('../../src/main/window', () => ({
  createMainWindow: electron.createMainWindow,
  installWebPolicy: vi.fn(),
  rendererEntry: () => ({ indexHtml: '/nowhere/index.html', devServerUrl: undefined }),
}))

// The mocked app is packaged: src/main/harness/bundled.ts looks in <process.resourcesPath>/harness, an empty temporary folder here.
const resources = mkdtempSync(join(tmpdir(), 'worfy-resources-'))
const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')

beforeAll(async () => {
  Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true, writable: true })
  await import('../../src/main/index')
  await vi.waitFor(() => expect(electron.createMainWindow).toHaveBeenCalled(), START_WAIT)
}, ms(20_000))

afterAll(() => {
  if (originalResourcesPath) Object.defineProperty(process, 'resourcesPath', originalResourcesPath)
  else Reflect.deleteProperty(process, 'resourcesPath')
  removeTestTree(resources)
})

describe('the status line bridge at the start of src/main/index.ts', () => {
  // Call counts are cleared before each test (the vitest config), so the order list is what counts.
  it('refreshes the copy in the Harness home once, after the IPC handlers are registered', () => {
    const refreshed = order.filter((entry) => entry.startsWith('refreshLimitsBridge'))
    expect(refreshed).toHaveLength(1)
    expect(refreshed[0]).not.toBe('refreshLimitsBridge after 0 handlers')
  })

  it('evaluates src/main/ipc/first-run.ts only after the build kind is set, so its data folder is that of the build', () => {
    expect(order).toContain('ipc/first-run evaluated')
    expect(order.indexOf('setBuildKind')).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('setBuildKind')).toBeLessThan(order.indexOf('ipc/first-run evaluated'))
  })
})
