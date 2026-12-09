// src/main/index.ts over a mocked `electron` module: the handlers it registers on ipcMain answer
// only the renderer location the window loads (rendererEntry), not any frame that asks.
import { existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { dropStdioError } from '../../src/main/diagnostics/closed-stdio'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

/** How long a test waits for the start: on a loaded machine it takes longer than the 1 s vi.waitFor waits by default. */
const START_WAIT = { timeout: ms(10_000) }

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

const electron = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()
  return {
    handlers,
    ipcMain: { handle: (channel: string, listener: (event: unknown, input: unknown) => unknown) => handlers.set(channel, listener) },
    createMainWindow: vi.fn(),
    installWebPolicy: vi.fn(),
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  }
})

/**
 * The link service (src/main/link/service.ts) is replaced: the test checks that the start calls it
 * and survives its failure, not the service itself (test/contract/link-*.test.ts do that).
 */
const link = vi.hoisted(() => ({
  startAppLink: vi.fn<(options: unknown) => Promise<unknown>>(() => Promise.resolve({})),
  appLinkService: () => undefined,
  onAppLinkStart: () => () => undefined,
  /** src/main/notify.ts's followAppLinkPauses, recorded: the notification of a paused "Link a machine". */
  followAppLinkPauses: vi.fn<(onStart: unknown, current: unknown) => () => void>(() => () => undefined),
  /** How many IPC channels were registered when the link service was started. */
  handlersAtStart: [] as number[],
}))

vi.mock('../../src/main/link/service', () => ({
  startAppLink: link.startAppLink,
  appLinkService: link.appLinkService,
  appLinkProblem: () => 'the link service is replaced in this test',
  // src/main/ipc/autopilot.ts subscribes when its module loads (worfy-link ticket 15), and
  // src/main/ipc/linked.ts follows the start of the link from its load on (worfy-link ticket 09).
  onAppLinkStart: link.onAppLinkStart,
  stopLinkOnQuit: vi.fn(),
}))

vi.mock('../../src/main/notify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/notify')>()),
  followAppLinkPauses: link.followAppLinkPauses,
}))

/**
 * The word store the start wires for the own word lists of Masking (worfy-prompt-privacy ticket 05), recorded with how
 * many IPC channels were registered then: the handlers of src/main/ipc/projects.ts stay the real ones.
 */
const wordStores = vi.hoisted(() => ({ wired: [] as { store: unknown; handlers: number }[] }))
vi.mock('../../src/main/ipc/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/ipc/projects')>()),
  useProjectWordStore: (store: unknown) => wordStores.wired.push({ store, handlers: electron.handlers.size }),
}))

/** The menus set as the app menu (a plain list: mock call records are cleared between tests). */
const appMenus = vi.hoisted((): unknown[] => [])

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    requestSingleInstanceLock: () => true,
    // src/main/quit-listeners.ts raises the limit of the app's listeners first.
    setMaxListeners: () => undefined,
    setPath: vi.fn(),
    // On Windows the start sets the AppUserModelId (worfy-windows ticket 11).
    setAppUserModelId: vi.fn(),
    whenReady: () => Promise.resolve(),
    on: vi.fn(),
    exit: vi.fn(),
    getVersion: () => '1.2.3',
  },
  Menu: { buildFromTemplate: (template: unknown) => ({ template }), setApplicationMenu: (menu: unknown) => appMenus.push(menu) },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: { showErrorBox: vi.fn() },
  // The quit's coordinator follows a shutdown of the system (src/main/quit-grace.ts, worfy-continuity ticket 04).
  powerMonitor: { on: vi.fn() },
  ipcMain: electron.ipcMain,
  protocol: electron.protocol,
}))

vi.mock('../../src/main/window', () => ({
  createMainWindow: electron.createMainWindow,
  installWebPolicy: electron.installWebPolicy,
  rendererEntry: () => ({ indexHtml: INDEX_HTML, devServerUrl: undefined }),
}))

async function call(frameUrl: string): Promise<IpcResult<unknown>> {
  const listener = electron.handlers.get(`${IPC_CHANNEL_PREFIX}app.version`) as Listener | undefined
  if (!listener) throw new Error('app.version is not registered')
  const event = { senderFrame: { url: frameUrl } } as unknown as IpcMainInvokeEvent
  return (await listener(event, undefined)) as IpcResult<unknown>
}

const startup: {
  pauseFollows: unknown[][]
  linkStarts: unknown[]
  linkAfterWindow: boolean
  schemes: unknown[]
  served: unknown[]
  servedBeforeWindow: boolean
  policies: ((url: string) => boolean)[]
  policyBeforeWindow: boolean
  /** How many dropStdioError listeners process.stdout and process.stderr had gained once index.ts loaded. */
  stdioErrorListeners: number[]
  /** The word stores the first start wired (worfy-prompt-privacy ticket 05). */
  wordStores: { store: unknown; handlers: number }[]
  /** The wired store is the app's one MaskingStore (appMaskingStore), so ticket 03 shares it instead of making another. */
  sharedWordStore: boolean
} = { pauseFollows: [], linkStarts: [], linkAfterWindow: false, schemes: [], served: [], servedBeforeWindow: false, policies: [], policyBeforeWindow: false, stdioErrorListeners: [], wordStores: [], sharedWordStore: false }

const STDIO = [process.stdout, process.stderr]
const dropListeners = (stream: NodeJS.WriteStream): number => stream.listeners('error').filter((listener) => listener === dropStdioError).length

// The mocked app is packaged, so src/main/harness/bundled.ts looks for the Harness copy of the build
// in <process.resourcesPath>/harness: a temporary folder the tests fill or leave empty.
const resources = mkdtempSync(join(tmpdir(), 'worfy-resources-'))
const pluginJson = join(resources, 'harness', '.claude-plugin', 'plugin.json')
const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')

function bundleHarness(manifest: Record<string, unknown>): void {
  mkdirSync(join(resources, 'harness', '.claude-plugin'), { recursive: true })
  writeFileSync(pluginJson, JSON.stringify(manifest))
}

afterAll(() => {
  // The listeners index.ts put on this worker's stdout and stderr, of every load of it (vi.resetModules
  // below makes a new dropStdioError): they would hide a failed write of the worker after this file.
  for (const stream of STDIO) for (const listener of stream.listeners('error')) if ((listener as { name?: string }).name === 'dropStdioError') stream.removeListener('error', listener as () => void)
  if (originalResourcesPath) Object.defineProperty(process, 'resourcesPath', originalResourcesPath)
  else Reflect.deleteProperty(process, 'resourcesPath')
  removeTestTree(resources)
  if (dataBefore === undefined) delete process.env.WORFY_DATA_DIR
  else process.env.WORFY_DATA_DIR = dataBefore
  removeTestTree(startData)
})

// The data folder of the first start: the Masking store it wires keeps its file there (worfy-prompt-privacy ticket 05).
const startData = mkdtempSync(join(tmpdir(), 'worfy-wiring-start-data-'))
const dataBefore = process.env.WORFY_DATA_DIR

beforeAll(async () => {
  Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true, writable: true })
  process.env.WORFY_DATA_DIR = startData
  link.startAppLink.mockImplementation(() => {
    link.handlersAtStart.push(electron.handlers.size)
    return Promise.resolve({})
  })
  const stdioBefore = STDIO.map(dropListeners)
  await import('../../src/main/index')
  startup.stdioErrorListeners = STDIO.map((stream, i) => dropListeners(stream) - stdioBefore[i]!)
  // registerIpc runs inside whenReady().then(...); the window is created right after it.
  await vi.waitFor(() => expect(electron.createMainWindow).toHaveBeenCalled(), START_WAIT)
  // Taken now: mock call records do not outlive this hook.
  startup.schemes = electron.protocol.registerSchemesAsPrivileged.mock.calls.map((args) => args[0])
  startup.served = electron.protocol.handle.mock.calls.map((args) => args[0])
  // Every scheme is served before the first window: the last handle() comes before it.
  startup.servedBeforeWindow =
    (electron.protocol.handle.mock.invocationCallOrder.at(-1) ?? Infinity) < (electron.createMainWindow.mock.invocationCallOrder[0] ?? -Infinity)
  startup.wordStores = [...wordStores.wired]
  // The module index.ts loaded, before any vi.resetModules of this file.
  const { appMaskingStore } = await import('../../src/main/masking/store')
  startup.sharedWordStore = appMaskingStore() === wordStores.wired[0]?.store
  startup.linkStarts = link.startAppLink.mock.calls.map((args) => args[0])
  startup.pauseFollows = link.followAppLinkPauses.mock.calls
  startup.linkAfterWindow =
    (link.startAppLink.mock.invocationCallOrder[0] ?? -Infinity) > (electron.createMainWindow.mock.invocationCallOrder[0] ?? Infinity)
  startup.policies = electron.installWebPolicy.mock.calls.map((args) => args[0] as (url: string) => boolean)
  startup.policyBeforeWindow =
    (electron.installWebPolicy.mock.invocationCallOrder[0] ?? Infinity) < (electron.createMainWindow.mock.invocationCallOrder[0] ?? -Infinity)
  // Above START_WAIT: the default 10 s of a hook would cut that wait short.
}, ms(20_000))

describe('IPC wiring in src/main/index.ts', () => {
  it('answers a call from the window the app loads', async () => {
    expect(await call(APP_URL)).toEqual({ ok: true, value: { version: '1.2.3', packaged: true } })
  })

  it('rejects a call from any other frame', async () => {
    for (const frameUrl of ['https://example.com/', 'file:///tmp/other/index.html']) {
      const result = await call(frameUrl)
      expect(result.ok).toBe(false)
      expect(!result.ok && result.error).toMatch(/untrusted/)
    }
  })

  it('sets the app menu (src/main/menu.ts) once the app is ready, View ▸ Show Minimap included', () => {
    expect(appMenus).toHaveLength(1)
    const { template } = appMenus[0] as { template: { label?: string; submenu?: { id?: string }[] }[] }
    expect(template.find((item) => item.label === 'View')?.submenu?.some((item) => item.id === 'view.minimap')).toBe(true)
  })
})

describe('the Masking store in src/main/index.ts (worfy-prompt-privacy ticket 05)', () => {
  it('wires a MaskingStore as the store of the own word lists once, before any IPC handler is registered', async () => {
    expect(startup.wordStores).toHaveLength(1)
    // By name: a later vi.resetModules of this file loads the class again, so identity would not hold.
    expect((startup.wordStores[0]?.store as object | undefined)?.constructor.name).toBe('MaskingStore')
    expect(startup.wordStores[0]?.handlers).toBe(0)
    expect(startup.sharedWordStore).toBe(true)
  })

  it('the wired store writes the list to masking/store.json of the data folder, 0600, and a new store over that file reads it back', async () => {
    const { MaskingStore, maskingFile } = await import('../../src/main/masking/store')
    const store = startup.wordStores[0]?.store as InstanceType<typeof MaskingStore>
    store.setWords('demo-00000001', ['Globex', 'Initech'])
    const file = maskingFile(startData)
    expect(existsSync(file)).toBe(true)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    // A restart: another instance over the file, as the next start makes.
    expect(new MaskingStore(file).words('demo-00000001')).toStrictEqual(['Globex', 'Initech'])
  })
})

describe('stdout and stderr wiring in src/main/index.ts', () => {
  // A failed write to either stream is no reason for Electron's modal error box (worfy-link ticket 38).
  it('puts the listener that drops write errors on process.stdout and process.stderr, once each', () => {
    expect(startup.stdioErrorListeners).toEqual([1, 1])
  })
})

describe('app.version in src/main/index.ts', () => {
  afterEach(() => {
    removeTestTree(join(resources, 'harness'))
  })

  it('answers the version of the Harness copy bundled with the build', async () => {
    bundleHarness({ name: 'worfy', version: '0.2.0+abc1234' })
    expect(await call(APP_URL)).toEqual({ ok: true, value: { version: '0.2.0+abc1234', packaged: true } })
  })

  it('falls back to app.getVersion() when the build has no Harness copy', async () => {
    expect(await call(APP_URL)).toEqual({ ok: true, value: { version: '1.2.3', packaged: true } })
  })

  it('falls back to app.getVersion() when the copy has no version or an unreadable plugin.json', async () => {
    bundleHarness({ name: 'worfy' })
    expect(await call(APP_URL)).toEqual({ ok: true, value: { version: '1.2.3', packaged: true } })
    bundleHarness({ name: 'worfy', version: '' })
    expect(await call(APP_URL)).toEqual({ ok: true, value: { version: '1.2.3', packaged: true } })
    writeFileSync(pluginJson, '{ not json')
    expect(await call(APP_URL)).toEqual({ ok: true, value: { version: '1.2.3', packaged: true } })
  })

  it('says whether the build is packaged: the worfy Guide shows its test Topic only in one that is not (worfy-guide/03)', async () => {
    const { app } = await import('electron')
    const fake = app as unknown as { isPackaged: boolean }
    fake.isPackaged = false
    try {
      expect(await call(APP_URL)).toEqual({ ok: true, value: { version: '1.2.3', packaged: false } })
    } finally {
      fake.isPackaged = true
    }
  })
})

describe('Card and image protocol wiring in src/main/index.ts', () => {
  it('registers worfy-card://, worfy-image://, worfy-prototype:// and worfy-pdf:// in one call as standard, secure schemes and serves the first two before the first window', () => {
    expect(startup.schemes).toEqual([
      [
        { scheme: 'worfy-card', privileges: { standard: true, secure: true } },
        { scheme: 'worfy-image', privileges: { standard: true, secure: true, stream: true } },
        // The page a prototype's picture is taken from (worfy-results ticket 08): standard and secure, nothing more —
        // no stream, corsEnabled, bypassCSP or supportFetchAPI.
        { scheme: 'worfy-prototype', privileges: { standard: true, secure: true } },
        // The PDF viewer of the Epic overview (worfy-epic-overview ticket 07): streamed, and no corsEnabled, bypassCSP or
        // supportFetchAPI either.
        { scheme: 'worfy-pdf', privileges: { standard: true, secure: true, stream: true } },
      ],
    ])
    // The default session serves Cards and images only: worfy-prototype is served on the snapshot session alone
    // (src/main/results/card-pictures.ts, guardSession; test/contract/prototype-scheme.test.ts), worfy-pdf on the PDF
    // viewer's (src/main/epic/pdf-viewer.ts; test/contract/epic-pdf-viewer.test.ts).
    expect(startup.served).toEqual(['worfy-card', 'worfy-image'])
    expect(startup.served).not.toContain('worfy-prototype')
    expect(startup.served).not.toContain('worfy-pdf')
    expect(startup.servedBeforeWindow).toBe(true)
  })
})

describe('web policy wiring in src/main/index.ts', () => {
  it('installs the policy once, before the first window, with the same renderer matcher as IPC', () => {
    expect(startup.policies).toHaveLength(1)
    expect(startup.policyBeforeWindow).toBe(true)
    const isAppUrl = startup.policies[0]
    expect(isAppUrl?.(APP_URL)).toBe(true)
    expect(isAppUrl?.('worfy-card://c1.0a1b2c3d/index.html')).toBe(false)
    expect(isAppUrl?.('https://example.com/')).toBe(false)
  })
})

describe('link service wiring in src/main/index.ts', () => {
  it('starts the link service once, after the IPC handlers and the first window, with the build kind and version', () => {
    expect(startup.linkStarts).toEqual([{ buildKind: 'packaged', buildVersion: '1.2.3' }])
    // Only a start that succeeded opens anything to the network.
    expect(startup.linkAfterWindow).toBe(true)
    expect(link.handlersAtStart).toHaveLength(1)
    expect(link.handlersAtStart[0]).toBe(electron.handlers.size)
    expect(electron.handlers.has(`${IPC_CHANNEL_PREFIX}link.ping`)).toBe(true)
  })

  it('follows the app\'s link for the notification of a paused "Link a machine"', () => {
    expect(startup.pauseFollows).toEqual([[link.onAppLinkStart, link.appLinkService]])
  })

  // Runs last: it imports src/main/index.ts a second time, over a temporary data folder.
  it.each([
    ['throws', (): Promise<unknown> => {
      throw new Error('port taken')
    }],
    ['rejects', (): Promise<unknown> => Promise.reject(new Error('key unreadable'))],
  ])('creates the window when the link service %s at start', async (_how, failing) => {
    const dataDir = mkdtempSync(join(tmpdir(), 'worfy-wiring-data-'))
    const previous = process.env.WORFY_DATA_DIR
    process.env.WORFY_DATA_DIR = dataDir
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      electron.createMainWindow.mockClear()
      link.startAppLink.mockReset()
      link.startAppLink.mockImplementation(failing)
      vi.resetModules()
      await import('../../src/main/index')
      await vi.waitFor(() => expect(electron.createMainWindow).toHaveBeenCalled(), START_WAIT)
      expect(link.startAppLink).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(warnings.mock.calls.some(([message]) => String(message).includes('[link] the link service did not start'))).toBe(true), START_WAIT)
    } finally {
      warnings.mockRestore()
      if (previous === undefined) delete process.env.WORFY_DATA_DIR
      else process.env.WORFY_DATA_DIR = previous
      removeTestTree(dataDir)
    }
  })
})
