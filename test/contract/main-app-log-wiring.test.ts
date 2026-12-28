// How src/main/index.ts opens worfy's own log (worfy-insights ticket 01), over a mocked `electron`: only the process that
// holds the single-instance lock writes <data folder>/diagnostics/app.log, from the first step of its start on, and the
// quit writes the count of the lines without a label.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { parseAppLog } from '../../src/main/diagnostics/app-log'
import { diagnosticsDir } from '../../src/main/storage/paths'
import { ms } from '../time-scale'

const electron = vi.hoisted(() => ({ lock: true, quit: [] as (() => void)[], quits: 0 }))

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
    requestSingleInstanceLock: () => electron.lock,
    setMaxListeners: () => undefined,
    setPath: vi.fn(),
    getPath: () => 'the data folder',
    setAppUserModelId: vi.fn(),
    // Never ready: the log is open before that, and no window is needed here.
    whenReady: () => new Promise(() => undefined),
    on: (event: string, listener: () => void) => {
      if (event === 'will-quit') electron.quit.push(listener)
    },
    quit: () => void (electron.quits += 1),
    exit: vi.fn(),
    getVersion: () => '1.2.3',
  },
  Menu: { buildFromTemplate: (template: unknown) => ({ template }), setApplicationMenu: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: { showErrorBox: vi.fn() },
  powerMonitor: { on: vi.fn() },
  ipcMain: { handle: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
}))

vi.mock('../../src/main/window', () => ({ createMainWindow: vi.fn(), installWebPolicy: vi.fn(), rendererEntry: () => ({ indexHtml: '/nowhere/index.html', devServerUrl: undefined }) }))

const own = { warn: console.warn, error: console.error }
const file = (): string => join(diagnosticsDir(), 'app.log')

beforeEach(() => {
  vi.resetModules()
  // Each test starts main anew: what the one before it left would answer for it.
  electron.quit.length = 0
  electron.quits = 0
  process.removeAllListeners('uncaughtExceptionMonitor')
  rmSync(file(), { force: true })
  console.warn = () => undefined
  console.error = () => undefined
})

afterAll(() => {
  Object.assign(console, own)
})

it('a second worfy over the same data folder writes nothing into the log', { timeout: ms(20_000) }, async () => {
  electron.lock = false
  await import('../../src/main/index')
  expect(electron.quits).toBe(1)
  console.error('[quit] of the second process')
  expect(existsSync(file())).toBe(false)
})

it('the running one takes the labelled lines and the uncaught exceptions of main, and counts the rest at the quit', { timeout: ms(20_000) }, async () => {
  electron.lock = true
  await import('../../src/main/index')
  console.error('[quit] of the running process')
  console.warn('without a label')
  process.emit('uncaughtExceptionMonitor', new Error('nobody caught me'), 'uncaughtException')
  electron.quit[0]!()
  const records = parseAppLog(readFileSync(file(), 'utf8'))
  expect(records.map(({ level, text }) => [level, text.split('\n')[0]])).toEqual([
    ['error', '[quit] of the running process'],
    ['uncaught', '[main-uncaught] uncaughtException: Error: nobody caught me'],
    ['warn', '[app-log] unlabelled: 1'],
  ])
})
