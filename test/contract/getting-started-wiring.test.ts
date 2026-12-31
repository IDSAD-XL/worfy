// The Getting started handlers as the app registers them: the default export of src/main/ipc/getting-started.ts
// with everything it is wired to (worfy-polish ticket 454) — the native dialogs, the Project list, the
// Orchestrators and Sessions on the fake agent, the state, the steps sent to the windows, git, and
// harness/bin/project-connect and harness/bin/profile of this repository. The other tests of Getting started
// hand the handlers their own parts, so a part the app forgets to pass on is seen only here.
//
// The home and temporary folders of the system are stand-ins (`node:os`), and so are the login shell's
// environment and `dialog`. The first test proves the stand-in of the home folder without creating
// anything. Nothing here starts a real agent, or writes to the real home folder or the real Harness home.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionRegistry } from '../../src/main/agent/session'
import { recreateConfirmation, removeConfirmation } from '../../src/main/getting-started/remove'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { CreateDemoResult, GettingStartedSnapshot, RemoveDemoResult } from '../../src/shared/ipc/getting-started'
import { APP_URL } from '../app-url'
import { removeTestTree, saveLayoutNow } from '../remove'
import { scriptNode } from '../script-node'

const seen = vi.hoisted(() => ({
  home: '',
  temp: '',
  env: {} as Record<string, string>,
  quit: [] as (() => void)[],
  sent: [] as { channel: string; payload: unknown }[],
  dialogs: [] as { message: string; detail: string }[],
  answer: 1,
}))

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  const standIn = { homedir: () => seen.home || actual.homedir(), tmpdir: () => seen.temp || actual.tmpdir() }
  return { ...actual, ...standIn, default: { ...actual, ...standIn } }
})

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '/nowhere',
    on: (event: string, listener: () => void) => {
      if (event === 'will-quit') seen.quit.push(listener)
    },
  },
  BrowserWindow: {
    getAllWindows: () => [{ isDestroyed: () => false, webContents: { isDestroyed: () => false, send: (channel: string, payload: unknown) => seen.sent.push({ channel, payload }) } }],
    fromWebContents: () => null,
  },
  dialog: {
    showMessageBox: ({ message, detail }: { message: string; detail: string }) => {
      seen.dialogs.push({ message, detail })
      return Promise.resolve({ response: seen.answer })
    },
  },
}))

vi.mock('../../src/main/agent/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/agent/env')>()),
  agentEnv: () => Promise.resolve({ env: seen.env, from: 'login-shell', error: null }),
}))

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const CONFIRM = 0
const CANCEL = 1

let scratch: string
let data: string
let harnessHome: string
let registry: SessionRegistry | undefined

beforeEach(() => {
  seen.home = ''
  seen.temp = ''
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-gs-wiring-')))
  data = join(scratch, 'data')
  harnessHome = join(scratch, 'harness')
  seen.home = join(scratch, 'home')
  seen.temp = join(scratch, 'tmp')
  for (const dir of [data, harnessHome, seen.home, seen.temp, join(scratch, 'claude-home', 'projects')]) mkdirSync(dir, { recursive: true })
  symlinkSync(join(REPO, 'harness'), join(harnessHome, 'plugin'), process.platform === 'win32' ? 'junction' : 'dir')
  writeFileSync(join(scratch, 'gitconfig'), '[user]\n\tname = Demo Tester\n\temail = demo@example.com\n')
  seen.env = {
    HOME: seen.home,
    USERPROFILE: seen.home,
    GIT_CONFIG_NOSYSTEM: '1',
    PATH: `${dirname(scriptNode())}${delimiter}${process.env.PATH ?? ''}`,
    ...(process.env.SystemRoot === undefined ? {} : { SystemRoot: process.env.SystemRoot }),
  }
  // git of the app gets no GIT_* variable: its global config is the one of the home folder.
  writeFileSync(join(seen.home, '.gitconfig'), readFileSync(join(scratch, 'gitconfig')))
  seen.quit.length = 0
  seen.sent.length = 0
  seen.dialogs.length = 0
  seen.answer = CANCEL
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_HARNESS_HOME', harnessHome)
  vi.stubEnv('WORFY_AGENT', 'fake')
  vi.stubEnv('WORFY_AGENT_SCRIPTS', join(REPO, 'test', 'fixtures', 'agent-scripts'))
  vi.stubEnv('WORFY_AGENT_SCRIPT', 'orchestrator')
  vi.resetModules()
})

afterEach(async () => {
  // Closed and waited for while WORFY_AGENT still says fake.
  const sessions = registry?.list().map((session) => registry?.get(session.sessionId)) ?? []
  registry?.closeAll()
  await Promise.all(sessions.map((session) => session?.exited()))
  registry = undefined
  await saveLayoutNow()
  // The journal of the Sessions closed above makes its folder again when it is written after the removal.
  await (await import('../../src/main/agent/app-registry')).sessionStatesWritten()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** One start of the app: the handlers of the default export, called as a window calls them. */
async function app() {
  const { default: handlers } = await import('../../src/main/ipc/getting-started')
  const { registerIpc } = await import('../../src/main/ipc/index')
  const { sharedRegistry } = await import('../../src/main/agent/app-registry')
  const { projectStore } = await import('../../src/main/projects/store')
  registry = sharedRegistry()
  const registered = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  await registerIpc(
    { handle: (name, listener) => registered.set(name, listener) },
    { modules: { './getting-started.ts': () => Promise.resolve(handlers) }, isTrustedSender: (url) => url === APP_URL },
  )
  const call = async <T,>(name: string, input?: unknown): Promise<T> => {
    const listener = registered.get(`${IPC_CHANNEL_PREFIX}gettingStarted.${name}`)
    if (!listener) throw new Error(`${name} is not registered`)
    const result = (await listener({ senderFrame: { url: APP_URL }, sender: {} } as unknown as IpcMainInvokeEvent, input)) as IpcResult<T>
    if (!result.ok) throw new Error(result.error)
    return result.value
  }
  return { call, create: () => call<CreateDemoResult>('createDemo'), remove: () => call<RemoveDemoResult>('removeDemo'), registry, projects: projectStore() }
}

const demoFolder = () => join(seen.home, 'worfy-demo')
const stateFile = () => join(data, 'getting-started.json')

/** The state as a creation cut before its last step leaves it: `creatingDemo` in place of `demo`. */
function asCutCreation(): void {
  const state = JSON.parse(readFileSync(stateFile(), 'utf8')) as Record<string, unknown>
  delete state.demo
  writeFileSync(stateFile(), JSON.stringify({ ...state, creatingDemo: { path: demoFolder(), content: { entries: 1, bytes: 1, digest: 'of the creation' } } }))
}

describe('the default export of src/main/ipc/getting-started.ts', () => {
  it('works in the home folder of the system, here a stand-in: refused in the temporary folder, nothing written', async () => {
    seen.temp = scratch
    expect(homedir()).toBe(seen.home)
    const h = await app()

    expect(await h.create()).toEqual({ ok: false, reason: `The home folder ${seen.home} is inside the temporary folder ${scratch}, which the system cleans: worfy does not put the demo project there.` })

    expect(readdirSync(seen.home)).toEqual(['.gitconfig'])
  })

  it('creates the demo with its Orchestrator on the cheaper settings, and sends the steps to the windows', async () => {
    const h = await app()

    const created = await h.create()

    expect(created).toEqual({ ok: true, projectId: expect.any(String) as string, path: demoFolder() })
    expect(existsSync(join(harnessHome, 'projects', 'worfy-demo', 'profile.json'))).toBe(true)
    expect(h.registry.list().map((session) => session.cwd)).toEqual([demoFolder()])
    const steps = seen.sent.filter((each) => each.channel === `${IPC_CHANNEL_PREFIX}gettingStarted.createProgress`).map((each) => (each.payload as { step: string }).step)
    expect(steps[0]).toBe('Creating the folder')
    expect(steps).toContain('Connecting the project to the Harness')
    expect((await h.call<GettingStartedSnapshot>('state')).demo).toMatchObject({ path: demoFolder(), cost: 'cheaper' })
    expect(seen.dialogs).toEqual([])
  })

  it('asks in the native dialog before the folder of a cut creation goes: Cancel keeps it, Confirm creates the demo again', async () => {
    const h = await app()
    expect((await h.create()).ok).toBe(true)
    asCutCreation()
    writeFileSync(join(demoFolder(), 'notes.txt'), 'mine\n')

    const kept = await h.create()

    expect(seen.dialogs).toEqual([recreateConfirmation(demoFolder(), [])])
    expect(kept).toMatchObject({ ok: false, reason: expect.stringMatching(/Nothing was removed/u) as string })
    expect(existsSync(join(demoFolder(), 'notes.txt'))).toBe(true)

    seen.answer = CONFIRM
    expect(await h.create()).toMatchObject({ ok: true, path: demoFolder() })

    expect(seen.dialogs).toHaveLength(2)
    expect(existsSync(join(demoFolder(), 'notes.txt'))).toBe(false)
    expect(h.projects.list().map((project) => project.path)).toEqual([demoFolder()])
  })

  it('asks in the native dialog before the demo is removed: Cancel keeps it, Confirm closes its Session and removes it', async () => {
    const h = await app()
    const created = await h.create()

    expect(await h.remove()).toEqual({ removed: false, reason: null })
    expect(seen.dialogs).toEqual([removeConfirmation(demoFolder(), [])])
    expect(h.registry.list()).toHaveLength(1)

    seen.answer = CONFIRM
    expect(await h.remove()).toEqual({ removed: true })

    expect(h.registry.list()).toEqual([])
    expect(existsSync(demoFolder())).toBe(false)
    expect(existsSync(join(data, created.ok ? created.projectId : ''))).toBe(false)
    expect(existsSync(join(harnessHome, 'projects', 'worfy-demo'))).toBe(false)
    expect(h.projects.list()).toEqual([])
    expect((await h.call<GettingStartedSnapshot>('state')).demo).toBeNull()
  })

  it('a creation asked for while the demo is being removed waits for the removal', async () => {
    const h = await app()
    expect((await h.create()).ok).toBe(true)
    seen.answer = CONFIRM

    const [removed, created] = await Promise.all([h.remove(), h.create()])

    expect(removed).toEqual({ removed: true })
    expect(created).toMatchObject({ ok: true, path: demoFolder() })
    expect(existsSync(join(harnessHome, 'projects', 'worfy-demo', 'profile.json'))).toBe(true)
  })

  it('keeps the section, the notice, the hints and the cost, and gives the cost to the running Session', async () => {
    const h = await app()
    expect((await h.create()).ok).toBe(true)

    await h.call('setSection', { section: 'hidden' })
    await h.call('noticeSeen')
    const hint = { id: 'implementing' }
    expect([await h.call('hintSeen', hint), await h.call('hintSeen', hint)]).toEqual([{ first: true }, { first: false }])
    await h.call('setCost', { cost: 'more-expensive' })

    expect(await h.call('state')).toMatchObject({ section: 'hidden', noticeShown: true, demo: { cost: 'more-expensive' } })
    const session = h.registry.get(h.registry.list()[0]?.sessionId ?? '')
    expect(session.settings).toMatchObject({ model: 'opus', effort: null })
  })

  it('starts no project-connect once worfy quits: neither a creation nor a removal gets past it', async () => {
    const h = await app()
    expect((await h.create()).ok).toBe(true)
    for (const listener of seen.quit) listener()
    seen.answer = CONFIRM

    expect(await h.remove()).toMatchObject({ removed: false, reason: expect.stringMatching(/not started: the run was stopped/u) as string })
    expect(existsSync(join(harnessHome, 'projects', 'worfy-demo', 'profile.json'))).toBe(true)

    asCutCreation()
    expect(await h.create()).toMatchObject({ ok: false, reason: expect.stringMatching(/not started: the run was stopped/u) as string })
    expect(existsSync(join(demoFolder(), 'package.json'))).toBe(true)
  })
})
