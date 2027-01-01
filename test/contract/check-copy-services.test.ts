// What a Check copy (worfy-guided-acceptance ticket 06) does not start: src/main/index.ts over a mocked `electron` module,
// with the mark and without it. The start without the mark is the control: it calls every one of the same functions, so a
// service that is silent in the copy is silent because of the mark. And the table of src/main/check-copy-mode.ts is whole:
// whatever index.ts uses in its start is a row of it, or one of the helpers named below, which start nothing.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_COPY_SERVICES } from '../../src/main/check-copy-mode'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

/** The services that started, by the name of their function. */
const started = vi.hoisted((): string[] => [])
/** A stand-in that notes its call and answers `stop`. */
const service = vi.hoisted(() => <T>(name: string, answer?: T) => (): T => {
  started.push(name)
  return answer as T
})
const electron = vi.hoisted(() => ({
  on: vi.fn<(event: string, listener: (event?: unknown, window?: unknown) => void) => void>(),
  exit: vi.fn<(code?: number) => void>(),
  quit: vi.fn(),
  setPath: vi.fn(),
  lock: vi.fn(() => true),
  switches: vi.fn<(name: string) => void>(),
  windows: [] as string[],
}))
const stop = vi.hoisted(() => (): void => undefined)

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    requestSingleInstanceLock: electron.lock,
    setMaxListeners: () => undefined,
    setPath: electron.setPath,
    setAppUserModelId: () => undefined,
    whenReady: () => Promise.resolve(),
    isReady: () => false,
    on: electron.on,
    exit: electron.exit,
    quit: electron.quit,
    getVersion: () => '1.2.3',
    getAppPath: () => '/nowhere',
    commandLine: { appendSwitch: electron.switches },
  },
  Menu: { buildFromTemplate: (template: unknown) => ({ template }), setApplicationMenu: vi.fn() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
  dialog: { showErrorBox: vi.fn() },
  powerMonitor: { on: vi.fn() },
  ipcMain: { handle: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
}))

vi.mock('../../src/main/window', () => ({
  createMainWindow: () => electron.windows.push('window'),
  installWebPolicy: vi.fn(),
  rendererEntry: () => ({ indexHtml: join(tmpdir(), 'worfy', 'index.html'), devServerUrl: undefined }),
}))

type Load = () => Promise<object>
const over = vi.hoisted(() => async (load: Load, stand: Record<string, unknown>) => ({ ...(await load()), ...stand }))

vi.mock('../../src/main/notify', () => ({
  installNotifications: service('installNotifications', stop),
  installGateQueueNotifications: service('installGateQueueNotifications', stop),
  installPrInboxNotifications: service('installPrInboxNotifications', stop),
  followAppLinkPauses: service('followAppLinkPauses', stop),
  appWaitsSources: () => ({}),
  electronNotifyDeps: {},
  electronWindowNoteDeps: { focused: () => false, show: () => undefined },
}))
vi.mock('../../src/main/link/service', () => ({
  startAppLink: service('startLink', Promise.resolve({})),
  appLinkService: () => undefined,
  appLinkProblem: () => 'the link service is replaced in this test',
  onAppLinkStart: () => stop,
  stopLinkOnQuit: vi.fn(),
}))
vi.mock('../../src/main/update/left-commands', async (load: Load) => over(load, { followCopyCommands: service('followCopyCommands', Promise.resolve()) }))
vi.mock('../../src/main/ipc/update', async (load: Load) => over(load, { startUpdateChecks: service('startUpdateChecks', stop) }))
vi.mock('../../src/main/update/harness-after-update', async (load: Load) => over(load, { installHarnessAfterUpdate: service('startHarnessAfterUpdate', new Promise(stop)) }))
vi.mock('../../src/main/acceptance/check-copy', async (load: Load) => over(load, { sweepCheckCopies: service('sweepCheckCopies', Promise.resolve()) }))
vi.mock('../../src/main/acceptance/stable-builds', async (load: Load) => over(load, { followUse: service('followUse') }))
vi.mock('../../src/main/harness/status-line-app', async (load: Load) => over(load, { refreshLimitsBridge: service('refreshLimitsBridge') }))
vi.mock('../../src/main/insights', async (load: Load) => over(load, { startInsights: service('startInsights', stop) }))
vi.mock('../../src/main/agent/limits-usage', async (load: Load) => over(load, { installLimitsRefresh: service('installLimitsRefresh', Promise.resolve(stop)) }))
vi.mock('../../src/main/ipc/pr-inbox', async (load: Load) => over(load, { startPrInbox: service('startPrInbox', stop) }))
vi.mock('../../src/main/schedules/tray', async (load: Load) =>
  over(load, { startWindowsBackground: service('startWindowsBackground', { background: { startsHidden: () => false, start: stop, allClosed: stop }, stop }) }),
)
vi.mock('../../src/main/diagnostics/memory-watch-app', () => ({ installMemoryWatch: service('installMemoryWatch', stop) }))
vi.mock('../../src/main/schedules/app', async (load: Load) => over(load, { startSchedules: service('startSchedules', stop) }))
vi.mock('../../src/main/ipc/autopilot', async (load: Load) =>
  over(load, { continueCutOffRuns: service('continueCutOffRuns', Promise.resolve()), sharedAutopilot: () => ({ followLink: stop }) }),
)
vi.mock('../../src/main/ipc/acceptance', async (load: Load) =>
  over(load, { sittingMaySend: () => Promise.resolve(), appStableUse: () => stop, appAcceptance: () => ({ start: service('appAcceptance'), stop }) }),
)
vi.mock('../../src/main/assistant/home/app', async (load: Load) => over(load, { startAssistantHome: service('startAssistantHome', stop) }))
vi.mock('../../src/main/assistant/schedule/app', async (load: Load) => over(load, { startCheckScheduler: service('startCheckScheduler', stop) }))
vi.mock('../../src/main/assistant/sources/slack', async (load: Load) => over(load, { registerSlackCheck: service('registerSlackCheck') }))
vi.mock('../../src/main/assistant/sources/jira', async (load: Load) => over(load, { registerJiraCheck: service('registerJiraCheck', stop) }))
vi.mock('../../src/main/assistant/core/app', async (load: Load) => over(load, { startAttentionCore: service('startAttentionCore', stop) }))
vi.mock('../../src/main/assistant/window/app', async (load: Load) => over(load, { startAssistantWindow: service('startAssistantWindow', stop) }))
vi.mock('../../src/main/assistant/home/serve-app', async (load: Load) => over(load, { startPairServing: service('startPairServing', stop) }))
vi.mock('../../src/main/assistant/home/move-app', async (load: Load) => over(load, { startHomeMove: service('startHomeMove', stop) }))
vi.mock('../../src/main/assistant/session/switch', async (load: Load) => over(load, { startAssistantSwitch: service('startAssistantSwitch', stop) }))

const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-check-copy-')))
let folders = 0

/** The environment of a Check copy over a folder of its own; `without` leaves a variable out. */
function copyEnv(without?: string): Record<string, string> {
  const copy = join(root, `c${++folders}`)
  for (const name of ['data', 'agent']) mkdirSync(join(copy, name), { recursive: true })
  // What it is to show, from the worfy that started it: this process stands in for that one (check-copy-side.ts).
  const ask = { title: 'Check', ref: 'shop 03', at: 1, of: 1, open: { view: 'canvas', node: null }, look: [], notReal: '', refused: null }
  writeFileSync(join(copy, 'ask.json'), JSON.stringify({ version: 1, front: 0, parent: process.platform === 'win32' ? process.pid : process.ppid, ask }))
  const env: Record<string, string> = {
    WORFY_CHECK_COPY: '1',
    WORFY_DATA_DIR: join(copy, 'data'),
    WORFY_CLAUDE_HOME: join(copy, 'claude'),
    CODEX_HOME: join(copy, 'codex'),
    WORFY_AGENT: 'fake',
    WORFY_AGENT_SCRIPTS: join(copy, 'agent'),
    WORFY_CODEX: 'absent',
    WORFY_GH: join(copy, 'no-gh'),
    WORFY_CLAUDE: join(copy, 'no-claude'),
  }
  if (without !== undefined) env[without] = ''
  return env
}

async function start(env: Record<string, string>): Promise<void> {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  await import('../../src/main/index')
}

const windowOpened = () => vi.waitFor(() => expect(electron.windows).toEqual(['window']), { timeout: ms(12_000) })
const OFF = Object.entries(CHECK_COPY_SERVICES).flatMap(([name, row]) => (row.copy === 'off' ? [name] : []))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  started.length = 0
  electron.windows.length = 0
  for (const name of Object.keys(copyEnv())) vi.stubEnv(name, '')
  vi.stubEnv('ELECTRON_RENDERER_URL', '')
  // The Update of the Stable copy, on wherever the test runs: its services start in the control, and the mark must win over it.
  vi.stubEnv('WORFY_UPDATE', '1')
  vi.stubEnv('WORFY_STARTUP_DIALOG', 'off')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

afterAll(() => removeTestTree(root))

describe('the start of a Check copy', () => {
  it('starts not one service that the table has off; the same start without the mark starts them all', async () => {
    await start(copyEnv())
    await windowOpened()
    // What comes after the window, too: the mark is read before each, so nothing is waited for but the turn of the loop.
    await vi.waitFor(() => expect(electron.on.mock.calls.map(([event]) => event)).toContain('activate'), { timeout: ms(10_000) })
    expect(started.filter((name) => OFF.includes(name))).toEqual([])
    // And the copy is not an empty one: it follows the Tickets of its Project.
    expect(started).toContain('appAcceptance')
    expect(electron.switches.mock.calls).toEqual([['use-mock-keychain']])
    // Its window is told from the real one by its name, which the page does not change.
    const window = { on: vi.fn<(event: string, listener: (event: { preventDefault: () => void }) => void) => void>(), setTitle: vi.fn() }
    electron.on.mock.calls.filter(([event]) => event === 'browser-window-created').at(-1)![1]({ preventDefault: () => undefined }, window)
    expect(window.setTitle).toHaveBeenCalledWith('worfy \u2014 check copy')
    const preventDefault = vi.fn()
    window.on.mock.calls.find(([event]) => event === 'page-title-updated')![1]({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()

    electron.switches.mockClear()
    vi.resetModules()
    started.length = 0
    electron.windows.length = 0
    await start({ ...copyEnv(), WORFY_CHECK_COPY: '' })
    await windowOpened()
    await vi.waitFor(() => expect([...new Set(started)].filter((name) => OFF.includes(name)).sort()).toEqual([...OFF].sort()), { timeout: ms(10_000) })
    expect(electron.switches).not.toHaveBeenCalled()
  }, ms(60_000))

  it('without WORFY_DATA_DIR it ends before a module makes a store over the data folder', async () => {
    // The real app.exit does not return. Were it called after the stores are made, the guard of dataRoot (setup-contract.ts) would throw first.
    electron.exit.mockImplementationOnce(() => {
      throw new Error('the process has ended')
    })
    await expect(start(copyEnv('WORFY_DATA_DIR'))).rejects.toThrow('the process has ended')
    expect(vi.mocked(console.error).mock.calls.flat().join('\n')).toContain('WORFY_DATA_DIR')
    expect(electron.exit).toHaveBeenCalledWith(1)
    expect(electron.lock).not.toHaveBeenCalled()
    expect(electron.setPath).not.toHaveBeenCalled()
    expect(started).toEqual([])
  }, ms(30_000))

  it('ends at once when its window closes or it is told to quit: nothing in it is worth a question', async () => {
    await start(copyEnv())
    await windowOpened()
    const heard = (event: string) => electron.on.mock.calls.filter(([name]) => name === event).map(([, listener]) => listener)
    heard('window-all-closed')[0]!()
    expect(electron.exit.mock.calls).toEqual([[0]])
    // First of all the listeners of before-quit: those behind it ask, and save.
    heard('before-quit')[0]!({ preventDefault: () => undefined })
    expect(electron.exit.mock.calls).toEqual([[0], [0]])
    expect(electron.quit).not.toHaveBeenCalled()
  }, ms(30_000))
})

/** What the start uses that starts nothing by itself: stores, builders of arguments, and questions. */
const HELPERS = new Set([
  'appCodexBindingSignals', 'appId', 'appImageStore', 'appLinkService', 'appNoteLink', 'appPrInboxSource', 'appSettingsStore', 'appStableUse', 'appUrlMatcher',
  'appUserModelId', 'appWaitsSources', 'appWindows', 'appAssistantUsage', 'appMaskingStore', 'bringWindow', 'browserProfilePartitions', 'buildLabel', 'cardStore',
  'checkDataFolder', 'checkCopyRefused', 'dataFolderUsable', 'dataRoot', 'diagnosticsDir', 'endCheckCopy', 'ignoreStdioErrors', 'inStep', 'integrationStore', 'isCheckCopy', 'ledgerTurnCostSink',
  'linkedPrototypesDir', 'mainClock', 'onQuit', 'OpenCalls', 'projectStore', 'quietWindows', 'rendererEntry', 'reportStartupFailure', 'reportUncaughtToStderr',
  'setAppClock', 'setBuildKind', 'setTurnCostSink', 'sharedRegistry', 'start', 'stopLiveBrowsers', 'unlessCheckCopy', 'updateEnabled', 'updateStateFile', 'useProjectWordStore', 'workflowHub',
])

/** The functions and objects of worfy that the source uses in its start, and those it hands to unlessCheckCopy under a name. */
function usedInStart(source: string): { used: Set<string>; kept: Map<string, Set<string>> } {
  const file = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  const known = new Set<string>()
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement)) known.add(statement.name!.text)
    if (!ts.isImportDeclaration(statement) || !(statement.moduleSpecifier as ts.StringLiteral).text.startsWith('.')) continue
    const names = statement.importClause?.namedBindings
    if (names !== undefined && ts.isNamedImports(names)) for (const each of names.elements) if (!each.isTypeOnly) known.add(each.name.text)
  }
  const used = new Set<string>()
  const kept = new Map<string, Set<string>>()
  const visit = (node: ts.Node, into: Set<string>): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'unlessCheckCopy') {
      used.add('unlessCheckCopy')
      const [name, run] = node.arguments
      const inside = new Set<string>()
      visit(run!, inside)
      kept.set((name as ts.StringLiteral).text, inside)
      return
    }
    if (ts.isIdentifier(node) && known.has(node.text) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) into.add(node.text)
    ts.forEachChild(node, (child) => visit(child, into))
  }
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) continue
    // Of the functions beside it only the start itself: what the others do, they do when the start calls them.
    if (ts.isFunctionDeclaration(statement) && statement.name!.text !== 'start') continue
    ts.forEachChild(statement, (child) => visit(child, used))
  }
  return { used, kept }
}

/** How the functions that start something by themselves are named here. */
const SERVICE_NAME = /^(start|install|follow|continue|refresh|sweep|register|run|watch)[A-Z]/
/** Named so, and nothing a copy may not do: they work over its own Canvas, images, Health, Claude home and Project folder. */
const HARMLESS = new Set(['startAppArchiver', 'sweepImages', 'followHarnessRow', 'followTranscripts', 'followFolder'])

/** The services by name that one of these functions of the source calls, beside the start. */
function servicesBeside(source: string, asked: (name: string) => boolean): string[] {
  const file = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  return file.statements.flatMap((statement) => (ts.isFunctionDeclaration(statement) && asked(statement.name!.text) ? servicesCalled(statement.body!) : []))
}

/** The services by name that a module calls as it is loaded. */
function servicesAtLoad(source: string): string[] {
  const file = ts.createSourceFile('module.ts', source, ts.ScriptTarget.Latest, true)
  return file.statements.flatMap((statement) => (ts.isExpressionStatement(statement) ? servicesCalled(statement) : []))
}

function servicesCalled(node: ts.Node): string[] {
  const own = ts.isCallExpression(node) && ts.isIdentifier(node.expression) && SERVICE_NAME.test(node.expression.text) && !HARMLESS.has(node.expression.text) ? [node.expression.text] : []
  const inside: string[] = []
  ts.forEachChild(node, (child) => void inside.push(...servicesCalled(child)))
  return [...own, ...inside]
}

describe('the table of the services of a Check copy', () => {
  // Git for Windows checks the file out with CRLF.
  const source = readFileSync(join(__dirname, '..', '..', 'src', 'main', 'index.ts'), 'utf8').replaceAll('\r\n', '\n')
  const rows: Readonly<Record<string, { copy: string }>> = CHECK_COPY_SERVICES

  /** What is wrong between the source and the table, in words. */
  function gaps(text: string): string[] {
    const { used, kept } = usedInStart(text)
    return [
      ...[...used].filter((name) => !HELPERS.has(name) && rows[name]?.copy !== 'runs').map((name) => (rows[name] === undefined ? `${name}: no row in the table` : `${name}: off, and started past unlessCheckCopy`)),
      ...[...kept].filter(([name, inside]) => !inside.has(name)).map(([name]) => `${name}: named to unlessCheckCopy, and not what it starts`),
      ...Object.keys(rows).filter((name) => !used.has(name) && !kept.has(name)).map((name) => `${name}: a row, and nothing starts it`),
    ]
  }

  it('has a row for everything the start uses, and every service it has off is started through unlessCheckCopy', () => {
    expect(gaps(source)).toEqual([])
  })

  it('misses a new service, one passed by its name too, and an off one started past the mark', () => {
    const imported = "import { startRadio } from './radio'\n"
    const inStart = (line: string) => `${imported}${source.replace('  let started = false\n', `  let started = false\n  ${line}\n`)}`
    expect(gaps(inStart('startRadio()'))).toEqual(['startRadio: no row in the table'])
    expect(gaps(inStart("app.on('ready', startRadio)"))).toEqual(['startRadio: no row in the table'])
    expect(gaps(inStart('startLink()'))).toEqual(['startLink: off, and started past unlessCheckCopy'])
  })

  // A copy calls the functions of index.ts that the table does not have off, and loads every module of src/main/ipc.
  const runs = (name: string): boolean => name !== 'start' && rows[name]?.copy !== 'off'

  it('knows no service that starts in a function beside the start, or as a module of src/main/ipc is loaded', () => {
    expect(servicesBeside(source, runs)).toEqual([])
    const ipc = join(__dirname, '..', '..', 'src', 'main', 'ipc')
    const atLoad = readdirSync(ipc).filter((name) => name.endsWith('.ts')).flatMap((name) => servicesAtLoad(readFileSync(join(ipc, name), 'utf8')).map((service) => `${name}: ${service}`))
    expect(atLoad).toEqual([])
  })

  it('misses one put there', () => {
    const beside = source.replace('function bringWindow(): void {\n', 'function bringWindow(): void {\n  startRadio()\n')
    expect(servicesBeside(beside, runs)).toEqual(['startRadio'])
    expect(servicesAtLoad("import { startRadio } from './radio'\nvoid startRadio().then(() => watchWaves())\nconst later = () => startRadio()\n")).toEqual(['startRadio', 'watchWaves'])
  })
})
