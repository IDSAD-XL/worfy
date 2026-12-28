// The record of a process that ended (src/main/diagnostics/process-gone.ts): Electron's
// `render-process-gone` and `child-process-gone` events each become one JSON line in
// <data root>/logs/process-gone.jsonl. Before it a crashed renderer left an empty window and nothing
// else. The line holds the time, the build, the kind of process, the reason and the exit code — never a path,
// a URL or any text of a Session.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { ProcessGoneDeps } from '../../src/main/diagnostics/process-gone'
import { dataRoot } from '../../src/main/storage/paths'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

type Listener = (...args: unknown[]) => void

const electron = vi.hoisted(() => {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>()
  return {
    listeners,
    on: (event: string, listener: (...args: unknown[]) => void): void => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener])
    },
    createMainWindow: vi.fn(),
  }
})

// Enough of Electron for src/main/index.ts to run its start (as in test/contract/main-ipc-wiring.test.ts).
vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    requestSingleInstanceLock: () => true,
    // src/main/quit-listeners.ts raises the limit of the app's listeners first.
    setMaxListeners: () => undefined,
    setPath: vi.fn(),
    whenReady: () => Promise.resolve(),
    on: electron.on,
    exit: vi.fn(),
    getVersion: () => '1.2.3',
    // The start names the app to Windows before the first window; the other systems never call it.
    setAppUserModelId: vi.fn(),
  },
  Menu: { buildFromTemplate: (template: unknown) => ({ template }), setApplicationMenu: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: { showErrorBox: vi.fn() },
  // The quit's coordinator follows a shutdown of the system (src/main/quit-grace.ts, worfy-continuity ticket 04).
  powerMonitor: { on: vi.fn() },
  ipcMain: { handle: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
}))

vi.mock('../../src/main/window', () => ({
  createMainWindow: electron.createMainWindow,
  installWebPolicy: vi.fn(),
  rendererEntry: () => ({ indexHtml: '/Applications/worfy.app/Contents/Resources/app/out/renderer/index.html', devServerUrl: undefined }),
}))

vi.mock('../../src/main/link/service', () => ({
  startAppLink: () => Promise.resolve({}),
  appLinkService: () => undefined,
  appLinkProblem: () => 'the link service is replaced in this test',
  onAppLinkStart: () => () => undefined,
  stopLinkOnQuit: vi.fn(),
}))

const { installProcessGone, parseProcessGoneLine, PROCESS_GONE_MAX_BYTES, processGoneLogPath } = await import('../../src/main/diagnostics/process-gone')

const scratch = mkdtempSync(join(tmpdir(), 'worfy-process-gone-'))
afterAll(() => removeTestTree(scratch))

let cases = 0
/** A fake `app` that keeps its listeners, and a log file in a folder that does not exist yet. */
function setup(file?: string) {
  const listeners = new Map<string, Listener>()
  const app = {
    on: (event: string, listener: Listener): void => {
      listeners.set(event, listener)
    },
  } as unknown as ProcessGoneDeps['app']
  cases += 1
  const log = file ?? join(scratch, `case-${cases}`, 'logs', 'process-gone.jsonl')
  let tick = 0
  installProcessGone({ app, file: () => log, now: () => new Date(Date.UTC(2026, 9, 10, 12, 0, tick++)) })
  const emit = (event: string, ...args: unknown[]): void => {
    const listener = listeners.get(event)
    if (!listener) throw new Error(`no listener for ${event}`)
    listener({}, ...args)
  }
  const lines = (): unknown[] =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as unknown)
  return { emit, lines, log }
}

/** What Electron passes as the window's webContents; the record must take nothing from it. */
const window = (url: string) => ({ getURL: () => url, getTitle: () => `title of ${url}` })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('installProcessGone', () => {
  it('writes one line when the process of a window ends: the time, the kind, the reason and the exit code', () => {
    const { emit, lines } = setup()
    emit('render-process-gone', window('file:///Applications/worfy.app/Contents/Resources/app.asar/out/renderer/index.html'), { reason: 'crashed', exitCode: 11 })
    expect(lines()).toEqual([{ time: '2026-10-10T12:00:00.000Z', build: '-', process: 'renderer', reason: 'crashed', exitCode: 11 }])
  })

  it('writes one line when a child process ends: its type, its service, the reason and the exit code', () => {
    const { emit, lines } = setup()
    emit('child-process-gone', { type: 'GPU', reason: 'killed', exitCode: 9 })
    emit('child-process-gone', { type: 'Utility', reason: 'oom', exitCode: -1, serviceName: 'network.mojom.NetworkService', name: 'Network Service' })
    expect(lines()).toEqual([
      { time: '2026-10-10T12:00:00.000Z', build: '-', process: 'GPU', reason: 'killed', exitCode: 9 },
      { time: '2026-10-10T12:00:01.000Z', build: '-', process: 'Utility', reason: 'oom', exitCode: -1, service: 'network.mojom.NetworkService' },
    ])
  })

  it('appends: a later event adds a line and keeps the earlier ones, each line valid JSON on its own', () => {
    const { emit, lines, log } = setup()
    emit('render-process-gone', window('http://localhost:5173/'), { reason: 'oom', exitCode: 137 })
    emit('child-process-gone', { type: 'GPU', reason: 'crashed', exitCode: 5 })
    emit('render-process-gone', window('http://localhost:5173/'), { reason: 'killed', exitCode: 15 })
    expect(lines()).toEqual([
      { time: '2026-10-10T12:00:00.000Z', build: '-', process: 'renderer', reason: 'oom', exitCode: 137 },
      { time: '2026-10-10T12:00:01.000Z', build: '-', process: 'GPU', reason: 'crashed', exitCode: 5 },
      { time: '2026-10-10T12:00:02.000Z', build: '-', process: 'renderer', reason: 'killed', exitCode: 15 },
    ])
    expect(readFileSync(log, 'utf8').endsWith('\n')).toBe(true)
  })

  it('keeps the URL of the window and anything else Electron sends out of the file', () => {
    const { emit, log } = setup()
    const secret = 'sk-ant-secret-token'
    emit('render-process-gone', window(`file:///Users/someone/Secret%20Project/index.html?token=${secret}#/Users/someone/notes`), {
      reason: 'crashed',
      exitCode: 11,
      // Not fields of Electron's event today; a later version adding one must not put it into the file.
      url: `https://example.com/${secret}`,
      message: `the Session said ${secret}`,
    })
    emit('child-process-gone', { type: 'Utility', reason: 'crashed', exitCode: 1, serviceName: 'node.mojom.NodeService', name: `/Users/someone/${secret}`, args: [secret] })
    const text = readFileSync(log, 'utf8')
    expect(text).not.toContain(secret)
    expect(text).not.toContain('someone')
    expect(text).not.toContain('Secret')
    const keys = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => Object.keys(JSON.parse(line) as object))
    expect(keys).toEqual([
      ['time', 'build', 'process', 'reason', 'exitCode'],
      ['time', 'build', 'process', 'reason', 'exitCode', 'service'],
    ])
  })

  it('writes a value that is not what Electron documents as a short word, never a path or an object', () => {
    const { emit, lines } = setup()
    emit('child-process-gone', { type: { toString: () => 'object' }, reason: undefined, exitCode: 'seven', serviceName: 42 })
    emit('child-process-gone', { type: 'x'.repeat(500), reason: '/Users/someone/Secret Project\nsecond line', exitCode: 1.5, serviceName: 'C:\\Users\\someone' })
    expect(lines()).toEqual([
      { time: '2026-10-10T12:00:00.000Z', build: '-', process: 'unknown', reason: 'unknown', exitCode: null },
      { time: '2026-10-10T12:00:01.000Z', build: '-', process: 'x'.repeat(80), reason: '?Users?someone?Secret Project?second line', exitCode: null, service: 'C??Users?someone' },
    ])
  })

  it('a write that fails goes to console.error with the record, and nothing is thrown', () => {
    // `logs` cannot be created under a regular file.
    const blocker = join(scratch, 'a-file')
    writeFileSync(blocker, '')
    const { emit } = setup(join(blocker, 'logs', 'process-gone.jsonl'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => emit('render-process-gone', window('file:///x/index.html'), { reason: 'crashed', exitCode: 11 })).not.toThrow()
    expect(() => emit('child-process-gone', { type: 'GPU', reason: 'killed', exitCode: 9 })).not.toThrow()
    expect(error).toHaveBeenCalledTimes(2)
    const [first, second] = error.mock.calls.map(([message]) => String(message))
    expect(first).toContain('[worfy] could not record a process that ended')
    expect(first).toContain('"process":"renderer","reason":"crashed","exitCode":11')
    expect(second).toContain('"process":"GPU","reason":"killed","exitCode":9')
  })

  it('an event without details is still one line, and nothing is thrown', () => {
    const { emit, lines } = setup()
    expect(() => emit('render-process-gone', undefined, undefined)).not.toThrow()
    expect(() => emit('child-process-gone', null)).not.toThrow()
    expect(lines()).toEqual([
      { time: '2026-10-10T12:00:00.000Z', build: '-', process: 'renderer', reason: 'unknown', exitCode: null },
      { time: '2026-10-10T12:00:01.000Z', build: '-', process: 'unknown', reason: 'unknown', exitCode: null },
    ])
  })

  it('creates nothing until a process ends: installing it only subscribes', () => {
    const { log } = setup()
    expect(existsSync(join(log, '..'))).toBe(false)
  })
})

describe('the size of the file', () => {
  /** A file of `count` lines of the old form, without a build, numbered by their exit code. */
  function filled(count: number, name: string): string {
    const file = join(scratch, name, 'process-gone.jsonl')
    mkdirSync(dirname(file), { recursive: true })
    const line = (n: number): string => JSON.stringify({ time: '2026-10-10T12:00:00.000Z', process: 'renderer', reason: 'crashed', exitCode: n })
    writeFileSync(file, Array.from({ length: count }, (_, n) => `${line(n)}\n`).join(''))
    return file
  }
  const read = (file: string): ReturnType<typeof parseProcessGoneLine>[] => readFileSync(file, 'utf8').split('\n').filter((line) => line !== '').map(parseProcessGoneLine)

  it('over 256 KB it is cut at the start to its last 500 lines, through a file that is gone after; new lines follow with their build', () => {
    const file = filled(4_000, 'over')
    expect(readFileSync(file).length).toBeGreaterThan(PROCESS_GONE_MAX_BYTES)
    const { emit } = setup(file)
    const kept = read(file)
    expect(kept.map((line) => line?.exitCode)).toEqual(Array.from({ length: 500 }, (_, n) => 3_500 + n))
    // The old lines read as before, without a build.
    expect(kept[0]).toEqual({ time: '2026-10-10T12:00:00.000Z', process: 'renderer', reason: 'crashed', exitCode: 3_500 })
    expect(readdirSync(dirname(file))).toEqual(['process-gone.jsonl'])
    emit('child-process-gone', { type: 'GPU', reason: 'killed', exitCode: 9 })
    expect(read(file).at(-1)).toMatchObject({ build: '-', process: 'GPU' })
    expect(read(file)).toHaveLength(501)
  })

  it('a file under the limit stays byte for byte, however many lines it has', () => {
    const file = filled(2_000, 'under')
    const before = readFileSync(file, 'utf8')
    expect(before.length).toBeLessThan(PROCESS_GONE_MAX_BYTES)
    setup(file)
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('a file that cannot be cut stays, said on the console, and the events are still written', () => {
    const file = filled(4_000, 'blocked')
    mkdirSync(`${file}.part`, { recursive: true })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { emit } = setup(file)
    expect(error).toHaveBeenCalledTimes(1)
    emit('child-process-gone', { type: 'GPU', reason: 'killed', exitCode: 9 })
    expect(read(file)).toHaveLength(4_001)
  })

  it('a line a crash cut off is no record', () => {
    expect(parseProcessGoneLine('{"time":"2026-10-10T12:00')).toBeNull()
    expect(parseProcessGoneLine('{"time":"2026-10-10T12:00:00.000Z"}')).toBeNull()
  })
})

describe('processGoneLogPath', () => {
  it("is logs/process-gone.jsonl in worfy's data folder", () => {
    expect(processGoneLogPath('/data/worfy')).toBe(join('/data/worfy', 'logs', 'process-gone.jsonl'))
    expect(processGoneLogPath()).toBe(join(dataRoot(), 'logs', 'process-gone.jsonl'))
  })
})

describe('the start in src/main/index.ts', () => {
  // The import runs the whole start of the main process over mocked Electron, so it gets the time
  // limit of the contract tests that do the same.
  it('subscribes to both events before the first window, and their lines land in the data folder', { timeout: ms(15_000) }, async () => {
    const dataDir = join(scratch, 'start-data')
    const claudeDir = join(scratch, 'start-claude')
    const previous = { data: process.env.WORFY_DATA_DIR, claude: process.env.WORFY_CLAUDE_HOME }
    process.env.WORFY_DATA_DIR = dataDir
    process.env.WORFY_CLAUDE_HOME = claudeDir
    try {
      let listenersAtWindow: string[] = []
      electron.createMainWindow.mockImplementation(() => {
        listenersAtWindow = [...electron.listeners.keys()]
      })
      await import('../../src/main/index')
      await vi.waitFor(() => expect(electron.createMainWindow).toHaveBeenCalled(), { timeout: ms(10_000) })
      expect(listenersAtWindow).toEqual(expect.arrayContaining(['render-process-gone', 'child-process-gone']))
      expect(electron.listeners.get('render-process-gone')).toHaveLength(1)
      expect(electron.listeners.get('child-process-gone')).toHaveLength(1)

      electron.listeners.get('render-process-gone')?.[0]?.({}, window('file:///Applications/worfy.app/index.html'), { reason: 'crashed', exitCode: 11 })
      electron.listeners.get('child-process-gone')?.[0]?.({}, { type: 'GPU', reason: 'killed', exitCode: 9 })
      const written = readFileSync(join(dataDir, 'logs', 'process-gone.jsonl'), 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as Record<string, unknown>)
      expect(written).toMatchObject([
        { process: 'renderer', reason: 'crashed', exitCode: 11 },
        { process: 'GPU', reason: 'killed', exitCode: 9 },
      ])
      expect(Number.isNaN(Date.parse(String(written[0]?.time)))).toBe(false)
    } finally {
      if (previous.data === undefined) delete process.env.WORFY_DATA_DIR
      else process.env.WORFY_DATA_DIR = previous.data
      if (previous.claude === undefined) delete process.env.WORFY_CLAUDE_HOME
      else process.env.WORFY_CLAUDE_HOME = previous.claude
    }
  })
})
