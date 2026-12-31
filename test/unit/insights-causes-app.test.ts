// What the running worfy gives the search for causes (src/main/insights/diagnose/app-causes.ts, worfy-insights ticket 06): what stands
// against a call, and whom it asks. The Limits, Autopilot, the Sessions and the driver of Claude Code are stand-ins.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LimitWindowState } from '../../src/shared/agent/limits'
import type { ErrorGroup, OutboxReport } from '../../src/shared/insights/schema'
import { Cleaner } from '../../src/main/insights/clean'
import type { IdleAutopilot, IdleSession } from '../../src/main/update/idle'
import type { OneShotOptions } from '../../src/main/vendors/one-shot'
import { removeTestTree } from '../remove'

const NOW = Date.parse('2027-02-15T12:00:00.000Z')
const APP: OutboxReport['app'] = { build: 3490, version: '0.4.0+71e3506', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: ['claude'] }

const here = vi.hoisted(() => ({
  root: '',
  windows: {} as Record<string, unknown>,
  runs: [] as string[],
  sessions: [] as unknown[],
  signedIn: [true],
  asked: [] as unknown[],
}))

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/app', getPath: () => '/nowhere', on: () => undefined } }))
vi.mock('../../src/main/storage/paths', async (original) => ({ ...(await original<object>()), dataRoot: () => here.root, diagnosticsDir: () => join(here.root, 'diagnostics') }))
vi.mock('../../src/main/agent/limits', () => ({ appLimits: () => ({ snapshot: () => ({ windows: here.windows }) }) }))
vi.mock('../../src/main/agent/app-registry', () => ({ sharedRegistry: () => 'the registry' }))
vi.mock('../../src/main/ipc/autopilot', () => ({
  sharedAutopilot: (): IdleAutopilot => ({ anyRunning: () => here.runs.length > 0, running: (project) => here.runs.includes(project), state: () => ({ status: 'running', stopping: false }) as ReturnType<IdleAutopilot['state']> }),
}))
vi.mock('../../src/main/ipc/update', () => ({ sessionsOf: () => here.sessions }))
vi.mock('../../src/main/projects/store', () => ({ projectStore: () => ({ list: () => [{ id: 'shop' }] }) }))
vi.mock('../../src/main/vendors/registry', () => ({
  vendorDriver: (vendor: string) => ({
    // It starts Claude Code: the switch and the quit have to end it, and nothing of the person's may start with it.
    account: {
      check: (signal?: AbortSignal, { isolated = false } = {}) =>
        signal === undefined || !isolated ? Promise.reject(new Error('this is no quiet question')) : Promise.resolve(here.signedIn.map((signedIn) => ({ signedIn }))),
    },
    oneShot: (_prompt: string, options: unknown) => {
      here.asked.push({ vendor, options })
      return Promise.reject(new Error('the test has seen enough'))
    },
  }),
}))

const { appCauses, nothingInTheWay } = await import('../../src/main/insights/diagnose/app-causes')

const session = (more: Partial<IdleSession> = {}): IdleSession => ({ state: 'idle', backgroundTasks: 0, openRequests: 0, messageGoes: false, ...more }) as IdleSession
const used = (utilization: number, more: Partial<LimitWindowState> = {}): LimitWindowState => ({ status: 'allowed', utilization, resetsAt: NOW / 1000 + 3_600, receivedAt: NOW, ...more }) as LimitWindowState

beforeEach(() => {
  here.root = mkdtempSync(join(tmpdir(), 'worfy-causes-app-'))
  here.windows = { five_hour: used(0.8) }
  here.runs = []
  here.sessions = [session({ state: 'busy' }), session(), session()]
  here.signedIn = [true]
  here.asked = []
})
afterEach(() => removeTestTree(here.root))

describe('a call is in nobody\'s way', () => {
  it('with 80 % of the Limits used, no Autopilot and one Session at work', async () => {
    expect(await nothingInTheWay('claude-sonnet-5-6', NOW)).toBe(true)
  })

  it.each([
    ['claude-sonnet-5-6', { seven_day_opus: used(1, { status: 'rejected' }), seven_day_haiku: used(1, { status: 'rejected' }) }, true],
    ['claude-sonnet-5-6', { seven_day_sonnet: used(1, { status: 'rejected' }) }, false],
    ['claude-haiku-5-5', { seven_day_sonnet: used(1, { status: 'rejected' }) }, true],
    ['claude-haiku-5-5', { seven_day_haiku: used(1, { status: 'rejected' }) }, false],
  ])('a call of %s goes by the week of its own model alone: %j', async (model, windows, free) => {
    here.windows = windows
    expect(await nothingInTheWay(model, NOW)).toBe(free)
  })

  it.each([
    ['the Limits are at 81 %', () => (here.windows = { five_hour: used(0.81) })],
    ['a week is nearly used up', () => (here.windows = { seven_day: used(0.9, { status: 'allowed_warning' }) })],
    ['an Autopilot runs in a Project', () => (here.runs = ['shop'])],
    ['a stopped Autopilot still waits for its tasks', () => (here.runs = ['gone'])],
    ['two Sessions work', () => here.sessions.push(session({ state: 'busy' }))],
    ['one works and one waits for a permission', () => here.sessions.push(session({ state: 'needs_permission' }))],
    ['one works and one has a task in the background', () => here.sessions.push(session({ backgroundTasks: 1 }))],
  ] as [string, () => unknown][])('but not when %s', async (_name, happens) => {
    happens()
    expect(await nothingInTheWay('claude-sonnet-5-6', NOW)).toBe(false)
  })
})

describe('the first call', () => {
  const FINGERPRINT = 'a1b2c3d4e5f60718'
  const group: ErrorGroup = { fingerprint: FINGERPRINT, rules: 1, kind: 'log', label: 'autopilot', template: 'stopped after <n> s', functions: [], count: 3, firstBuild: 3480, lastBuild: 3490, examples: ['[autopilot] stopped after 12 s'] }
  const report: OutboxReport = { v: 1, id: crypto.randomUUID(), day: '2027-02-14', app: APP, errors: [group], unlabelled: 0, usage: {}, code: { added: { code: 0, tests: 0, docs: 0 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 0, tickets: 0 } }

  /** Looks once into an error the server asks about. */
  async function look(): Promise<void> {
    const folder = join(here.root, 'insights')
    // The sources of the build are here already: nothing is fetched.
    mkdirSync(join(folder, 'source', '71e3506', 'src'), { recursive: true })
    writeFileSync(join(folder, 'source', '71e3506', 'src', 'a.ts'), 'a\n')
    const cleaner = new Cleaner({ folders: [], names: { project: [], branch: [], user: [], machine: [] }, ownWords: [] }, '/app')
    vi.spyOn(console, 'warn').mockReturnValue()
    here.windows = {}
    const causes = appCauses({ folder, version: APP.version, app: () => APP, cleaner: () => Promise.resolve(cleaner), written: () => undefined })
    causes.take(report, { diagnosis: 'local', groups: [{ fingerprint: FINGERPRINT, state: 'new', diagnose: true }] })
    causes.start()
    await causes.look()
    causes.stop()
    expect(existsSync(join(folder, 'diagnose.json'))).toBe(true)
  }

  it('goes to Claude Code in its first account, with the sources of the commit in the version', async () => {
    await look()
    expect(here.asked).toEqual([{ vendor: 'claude', options: expect.objectContaining({ model: 'claude-sonnet-5-6', isolated: true, readFolders: [join(here.root, 'insights', 'source', '71e3506')] }) as OneShotOptions }])
    // No account of a Project, and no environment of its own.
    expect(Object.keys((here.asked[0] as { options: object }).options).sort()).toEqual(['cwd', 'ephemeral', 'isolated', 'maxReads', 'model', 'outputSchema', 'readFolders', 'readOnlyTools', 'signal'])
  })

  it('is not made while nobody is signed in there', async () => {
    here.signedIn = [false]
    await look()
    expect(here.asked).toEqual([])
  })
})
