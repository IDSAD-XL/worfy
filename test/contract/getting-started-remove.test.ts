// Removing the Demo project of Getting started (worfy-onboarding ticket 10): `gettingStarted.removeDemo`
// over a demo created for real (ticket 05) — git, harness/bin/project-connect and harness/bin/profile
// of this repository in a temporary Harness home, the real Project list, the Orchestrators and
// Sessions on the fake agent, the Terminals of a real registry over a stand-in pty whose shell is a
// node process waiting in its folder. The
// confirmation is a parameter. A creation and a removal cut short (worfy closed in the middle, worfy-polish
// ticket 454) are a step that never answers in one start of the app, then a second start over the same disk. The guards of the folder are also driven with stand-ins that call
// every folder "ours", so a missing guard shows as a deletion asked for, never as one made.
// Nothing here starts a real agent or writes to ~/.claude.
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import { SessionRegistry } from '../../src/main/agent/session'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { DEMO_PROFILE, DemoCreator, DemoQueue, demoGit, gateRegistryRepos, profileMissing, type DemoDeps, type DemoGit } from '../../src/main/getting-started/demo'
import { demoTemplate } from '../../src/main/getting-started/demo-template'
import { DemoRemover, FOLDER_TRIES, pagesConfirmation, recreateConfirmation, removeConfirmation, removeDemo, removeUnfinished, type RemoveDeps } from '../../src/main/getting-started/remove'
import { GettingStartedState } from '../../src/main/getting-started/state'
import { LayoutStore } from '../../src/main/layout/store'
import { connectScriptRunner, type ConnectScript } from '../../src/main/projects/connect'
import { projectOfFolder } from '../../src/main/projects/project-of-folder'
import { ProjectStore, runGit } from '../../src/main/projects/store'
import { removeTree } from '../../src/main/storage/remove'
import { TerminalRegistry, type PtyProcess, type TerminalSink } from '../../src/main/terminal/pty'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { CreateDemoResult, RemoveDemoResult } from '../../src/shared/ipc/getting-started'
import { APP_URL } from '../app-url'
import { removeTestTree, saveLayoutNow } from '../remove'
import { scriptNode } from '../script-node'

/** The paths whose content (`read`) or size (`sized`) was asked for through node:fs/promises. */
const asked = vi.hoisted(() => ({ read: [] as string[], sized: [] as string[] }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const noted = {
    readFile: ((path: string, ...rest: []) => (asked.read.push(String(path)), actual.readFile(path, ...rest))) as typeof actual.readFile,
    lstat: ((path: string, ...rest: []) => (asked.sized.push(String(path)), actual.lstat(path, ...rest))) as typeof actual.lstat,
  }
  return { ...actual, ...noted, default: { ...actual, ...noted } }
})

const electron = vi.hoisted(() => ({ listeners: new Map<string, (() => void)[]>() }))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '/nowhere',
    on: (event: string, listener: () => void) => electron.listeners.set(event, [...(electron.listeners.get(event) ?? []), listener]),
  },
  BrowserWindow: { getAllWindows: () => [] },
}))

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BIN = join(REPO, 'harness', 'bin')
const AGENT_SCRIPTS = join(REPO, 'test', 'fixtures', 'agent-scripts')

let scratch: string
let home: string
let temp: string
let harnessHome: string
let data: string
let gitConfig: string
let cleanups: (() => Promise<void> | void)[] = []

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-gs-remove-')))
  home = join(scratch, 'home')
  temp = join(scratch, 'tmp')
  harnessHome = join(scratch, 'harness')
  data = join(scratch, 'data')
  gitConfig = join(scratch, 'gitconfig')
  for (const dir of [home, temp, data]) mkdirSync(dir, { recursive: true })
  writeFileSync(gitConfig, '[user]\n\tname = Demo Tester\n\temail = demo@example.com\n')
})

/**
 * Closes every Session of `registry` and waits for each to end (Session.exited). A close returns while
 * the start of a Session's process is still under way, and that start logs on after the close:
 * unawaited, it logged after the file's last test, and vitest failed the CI job with
 * EnvironmentTeardownError ("Closing rpc while onUserConsoleLog was pending").
 */
async function closeSessions(registry: SessionRegistry): Promise<void> {
  const sessions = registry.list().map((session) => registry.get(session.sessionId))
  registry.closeAll()
  await Promise.all(sessions.map((session) => session.exited()))
}

afterEach(async () => {
  const pending = cleanups
  cleanups = []
  for (const cleanup of pending) await cleanup()
  removeTestTree(scratch)
})

/** git and the Harness scripts of the test: its own home, Harness home and git config, no variable of the run. */
function scriptEnvironment(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('GIT_') || key === 'CLAUDE_GATE_CONFIG' || key === 'HARNESS_HOME' || key === 'ELECTRON_RUN_AS_NODE') continue
    env[key] = value
  }
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    HARNESS_HOME: harnessHome,
    GIT_CONFIG_GLOBAL: gitConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    PATH: `${dirname(scriptNode())}${delimiter}${process.env.PATH ?? ''}`,
  }
}

function realConnect(): ConnectScript {
  return connectScriptRunner({
    harness: () => ({
      kind: 'plugin',
      binDir: BIN,
      gateDir: join(harnessHome, 'gate'),
      harnessHome,
      checked: [join(home, '.claude', 'bin', 'epic-status'), join(BIN, 'epic-status')],
    }),
    env: () => Promise.resolve(scriptEnvironment()),
  })
}

function run(file: string, args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(file, args, { env: scriptEnvironment() as NodeJS.ProcessEnv, encoding: 'utf8' }, (error, stdout, stderr) => {
      done({
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      })
    })
  })
}

/** `bin/profile -C <folder> --name` of the temporary Harness home. */
const profileName = (folder: string) => run(scriptNode(), [join(BIN, 'profile'), '-C', folder, '--name'])

/** The `match` of every entry of the temporary gate registry. */
const gateMatches = (): string[] => {
  const file = join(harnessHome, 'gate', 'config.json')
  if (!existsSync(file)) return []
  return (
    JSON.parse(readFileSync(file, 'utf8')) as {
      repos: { profile: string; match: string }[]
    }
  ).repos
    .filter((each) => each.profile === DEMO_PROFILE)
    .map((each) => each.match)
}

/**
 * A pty over a real process that waits in `cwd`, as a shell would: the registry ends it by its pid,
 * and its exit is written to `log` with its folder.
 */
function waitingPty(cwd: string, log: string[]): PtyProcess {
  const child = spawn(scriptNode(), ['-e', 'setInterval(() => undefined, 1000)'], { cwd, stdio: 'ignore', windowsHide: true })
  if (child.pid === undefined) throw new Error('the stand-in shell did not start')
  const exits: ((event: { exitCode: number }) => void)[] = []
  child.once('exit', (code) => {
    log.push(`terminal closed: ${cwd}`)
    for (const exit of exits) exit({ exitCode: code ?? 0 })
  })
  cleanups.push(() => void child.kill('SIGKILL'))
  return {
    pid: child.pid,
    onData: () => undefined,
    onExit: (listener) => void exits.push(listener),
    write: () => undefined,
    resize: () => undefined,
    kill: () => void child.kill(),
  }
}

interface Options {
  /** The answer of the dialog. */
  confirm?: boolean
  /** The answer when the pages of a demo that has to go have unsaved changes. */
  mayClose?: boolean
  /** Wraps the real bin/project-connect. */
  connect?: (real: ConnectScript) => ConnectScript
  /** Wraps the deletion of a folder; the real one by default. */
  removeTree?: (real: (path: string) => void) => (path: string) => void
  /** The roots of Projects outside the list, by id, for the Terminals keyed to them. */
  roots?: Record<string, string>
  /** Wrap what the creation calls: git, the real bin/project-connect, the opening of the Orchestrator. */
  creation?: {
    git?: (real: DemoGit) => DemoGit
    connect?: (real: ConnectScript) => ConnectScript
    open?: (real: DemoDeps['openOrchestrator']) => DemoDeps['openOrchestrator']
  }
  /** The wait between two tries of a deletion; none by default. */
  wait?: () => Promise<void>
}

/** One start of the app over the test's folders: the stores, the Orchestrators, the Terminals, the creator, the remover and their channels. */
async function app(options: Options = {}) {
  const log: string[] = []
  const projects = new ProjectStore(data, runGit, () => Promise.resolve(null))
  const layout = new LayoutStore((projectId) => projects.dataDir(projects.get(projectId).id), { delayMs: 0 })
  const settings = new SessionSettingsStore((projectId) => projects.dataDir(projects.get(projectId).id))
  const registry = new SessionRegistry(fakeQueryFactory({ scriptsDir: AGENT_SCRIPTS, script: 'orchestrator' }))
  const orchestrators = new Orchestrators({
    layout,
    projectPath: (projectId) => projects.get(projectId).path,
    registry,
    settings,
    transcript: () => Promise.resolve(null),
    broadcast: () => undefined,
    publish: () => undefined,
  })
  projects.onChange(() => orchestrators.retain(new Set(projects.list().map((project) => project.id))))
  const terminals = new TerminalRegistry({
    env: () => Promise.resolve({ SHELL: '/bin/sh' }),
    spawn: (_file, _args, spawnOptions) => waitingPty(spawnOptions.cwd, log),
    killGraceMs: 10,
    platform: 'darwin',
  })
  cleanups.push(
    () => closeSessions(registry),
    () => layout.flushAll(),
    () => terminals.closeAll(),
  )
  const state = new GettingStartedState(data)
  const connect = options.connect ? options.connect(realConnect()) : realConnect()
  const same = <T,>(real: T): T => real
  const opened: { projectId: string; firstSettings: unknown }[] = []
  const open: DemoDeps['openOrchestrator'] = (projectId, firstSettings) => {
    opened.push({ projectId, firstSettings })
    return orchestrators.open(projectId, { firstSettings })
  }
  const queue = new DemoQueue()
  const creator = new DemoCreator((confirm, mayClose) => ({
    home,
    tmpdir: temp,
    git: (options.creation?.git ?? same)(demoGit(scriptEnvironment())),
    connect: (options.creation?.connect ?? same)(realConnect()),
    projects,
    leaving: () => Promise.resolve([]),
    mayClose,
    openOrchestrator: (options.creation?.open ?? same)(open),
    state,
    removeUnfinished: (left, untouched) => removeUnfinished(removeDeps(confirm), left, untouched),
    registeredRepos: gateRegistryRepos(() => join(harnessHome, 'gate')),
    profileName,
  }), queue)
  const confirms: string[] = []
  /** The Projects whose pages were asked before they left the list. */
  const pages: string[] = []
  /** The git worktrees each question named. */
  const worktrees: (readonly string[])[] = []
  const realRemove = (path: string): void => {
    log.push(`deleted: ${path}`)
    removeTree(path)
  }
  const { gettingStartedHandlers, sessionPlaces, stopAndHold, terminalPlaces } = await import('../../src/main/ipc/getting-started')
  const removeDeps = (confirm: RemoveDeps['confirm']): RemoveDeps => ({
    home,
    dataRoot: data,
    confirm,
    profileName,
    registeredRepos: gateRegistryRepos(() => join(harnessHome, 'gate')),
    connect,
    projects: {
      find: (id) => projects.find(id),
      remove: (id) => {
        layout.flush(id)
        projects.remove(id)
        layout.forget(id)
      },
      dataDir: (id) => projects.dataDir(id),
    },
    stopOrchestrator: stopAndHold(
      orchestrators,
      () => projects.list().map((project) => project.id),
      () => {
        log.push('orchestrator held closed')
        return () => void log.push('orchestrator let go')
      },
    ),
    sessions: sessionPlaces(registry),
    terminals: terminalPlaces(terminals, (projectId) => projects.find(projectId)?.path ?? options.roots?.[projectId] ?? null),
    state,
    removeTree: options.removeTree ? options.removeTree(realRemove) : realRemove,
    wait: options.wait ?? (() => Promise.resolve()),
  })
  const remover = new DemoRemover(removeDeps, queue)
  const confirm = (folder: string, named: readonly string[]): Promise<boolean> => {
    confirms.push(folder)
    worktrees.push(named)
    log.push('confirmed')
    return Promise.resolve(options.confirm ?? true)
  }

  const { registerIpc } = await import('../../src/main/ipc/index')
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  await registerIpc(
    { handle: (name, listener) => handlers.set(name, listener) },
    {
      modules: {
        './getting-started.ts': () =>
          Promise.resolve(
            gettingStartedHandlers(
              () => creator.create(confirm, (projectId) => (pages.push(projectId), Promise.resolve(options.mayClose ?? true))),
              undefined,
              undefined,
              () => remover.remove(confirm),
            ),
          ),
      },
      isTrustedSender: (url) => url === APP_URL,
    },
  )
  const call = async <T>(channel: string): Promise<T> => {
    const listener = handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)
    if (!listener) throw new Error(`${channel} is not registered`)
    const result = (await listener({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, undefined)) as IpcResult<T>
    if (!result.ok) throw new Error(result.error)
    return result.value
  }
  const sink: TerminalSink = {
    output: () => undefined,
    exit: () => undefined,
    started: () => undefined,
  }
  /** Opens a Terminal keyed to `projectId` in `cwd`, as terminal.open does. */
  const openTerminal = async (projectId: string, nodeId: string, cwd: string): Promise<string> => {
    const key = JSON.stringify([projectId, nodeId])
    await terminals.open(key, { cwd, cols: 80, rows: 24 }, {}, sink)
    return key
  }
  const createDemo = async () => {
    const created = await call<{
      ok: boolean
      projectId?: string
      path?: string
      reason?: string
    }>('gettingStarted.createDemo')
    if (!created.ok || created.projectId === undefined || created.path === undefined) throw new Error(`the demo was not created: ${created.reason ?? ''}`)
    // The Orchestrator's Session has started.
    await vi.waitFor(() => expect(registry.list().some((session) => session.cwd === created.path)).toBe(true))
    return { projectId: created.projectId, path: created.path }
  }
  const projectsFile = () =>
    JSON.parse(readFileSync(join(data, 'projects.json'), 'utf8')) as {
      projects: { id: string; path: string }[]
    }
  return {
    log,
    confirms,
    pages,
    worktrees,
    state,
    projects,
    registry,
    terminals,
    openTerminal,
    createDemo,
    opened,
    /** gettingStarted.createDemo with its answer, a refusal included. */
    create: () => call<CreateDemoResult>('gettingStarted.createDemo'),
    projectsFile,
    removeDemo: () => call<RemoveDemoResult>('gettingStarted.removeDemo'),
  }
}

const STEPS = ['1', '2', '3', '4', '5', '6'] as const

/** Marks all six steps, as a demo merged would have. */
function markAll(state: GettingStartedState): void {
  for (const step of STEPS) state.markStep(step)
}

describe('gettingStarted.removeDemo', () => {
  it('after Confirm closes the Sessions and Terminals inside the folder first, then removes the Profile, the list row, the data folder, the record and the folder', async () => {
    const elsewhere = join(scratch, 'elsewhere')
    mkdirSync(elsewhere)
    // A folder next to the demo whose name starts with the demo's: not inside it.
    const nextDoor = join(home, 'worfy-demo-2')
    mkdirSync(nextDoor)
    // Terminals start in the root of their Project: one of a Project inside the demo's folder, two of Projects outside it.
    const h = await app({ roots: { visitor: join(home, 'worfy-demo', 'src'), outsider: elsewhere, neighbour: nextDoor } })
    const demo = await h.createDemo()
    markAll(h.state)
    const sibling = join(home, 'notes.txt')
    writeFileSync(sibling, 'mine\n')
    const inDemo = await h.openTerminal(demo.projectId, 'term-1', demo.path)
    const visiting = await h.openTerminal('visitor', 'term-2', join(demo.path, 'src'))
    const outside = await h.openTerminal('outsider', 'term-3', elsewhere)
    const neighbour = await h.openTerminal('neighbour', 'term-4', nextDoor)
    // Sessions outside the demo's folder, one of them next door.
    const other = h.registry.start(elsewhere, undefined, () => undefined)
    const nextDoorSession = h.registry.start(nextDoor, undefined, () => undefined)

    const result = await h.removeDemo()

    expect(result).toEqual({ removed: true })
    expect(h.confirms).toEqual([demo.path])
    // Closed before anything was deleted; the Terminal outside stays.
    const firstDeletion = h.log.findIndex((line) => line.startsWith('deleted: '))
    expect(h.log.indexOf(`terminal closed: ${demo.path}`)).toBeGreaterThan(h.log.indexOf('confirmed'))
    expect(h.log.indexOf(`terminal closed: ${demo.path}`)).toBeLessThan(firstDeletion)
    expect(h.log.indexOf(`terminal closed: ${join(demo.path, 'src')}`)).toBeLessThan(firstDeletion)
    expect(h.log).not.toContain(`terminal closed: ${elsewhere}`)
    expect(h.terminals.has(inDemo)).toBe(false)
    expect(h.terminals.has(visiting)).toBe(false)
    expect(h.terminals.has(outside)).toBe(true)
    expect(h.terminals.has(neighbour)).toBe(true)
    expect(h.log).not.toContain(`terminal closed: ${nextDoor}`)
    expect(h.registry.list().map((session) => session.cwd).sort()).toEqual([elsewhere, nextDoor].sort())
    expect(other.state).not.toBe('closed')
    expect(nextDoorSession.state).not.toBe('closed')
    expect(existsSync(nextDoor)).toBe(true)
    // main does not open the demo's Orchestrator by itself from before the first close to after the last deletion.
    expect(h.log.indexOf('orchestrator held closed')).toBeLessThan(h.log.indexOf(`terminal closed: ${demo.path}`))
    expect(h.log.filter((line) => line === 'orchestrator let go')).toHaveLength(1)
    expect(h.log.indexOf('orchestrator let go')).toBeGreaterThan(h.log.lastIndexOf(`deleted: ${demo.path}`))

    // The folder is gone; the home folder and what else it holds stay.
    expect(existsSync(demo.path)).toBe(false)
    expect(readFileSync(sibling, 'utf8')).toBe('mine\n')
    // The Harness does not know it: no Profile, no gate registry entry.
    expect((await profileName(demo.path)).code).not.toBe(0)
    expect(existsSync(join(harnessHome, 'projects', DEMO_PROFILE))).toBe(false)
    expect(gateMatches()).toEqual([])
    // Out of the list, its worfy data folder gone, the record and steps 2–6 gone, step 1 kept.
    expect(h.projectsFile().projects).toEqual([])
    expect(existsSync(join(data, demo.projectId))).toBe(false)
    expect(existsSync(data)).toBe(true)
    const snapshot = h.state.read()
    expect(snapshot.demo).toBeNull()
    expect(Object.keys(snapshot.steps)).toEqual(['1'])
    expect(snapshot.section).toBe('shown')
  })

  // worfy-polish ticket 305: found by the repository too, as "Remove project…" does (ticket 301).
  it.each([
    ['in the list', true],
    ['no longer in the list', false],
  ])('closes the Sessions and Terminals in a git worktree outside the folder, the demo %s; those of other repositories live on', async (_name, listed) => {
    const foreign = join(home, 'foreign')
    const besideDemo = join(scratch, 'demo-beside')
    const besideForeign = join(scratch, 'foreign-beside')
    const h = await app({ roots: { worker: besideDemo, neighbour: besideForeign } })
    const demo = await h.createDemo()
    const git = async (at: string, ...args: string[]): Promise<void> => {
      expect(await run('git', ['-C', at, ...args])).toMatchObject({ code: 0 })
    }
    const makeRepo = async (at: string): Promise<string> => {
      mkdirSync(at)
      await git(at, 'init', '-q')
      await git(at, 'commit', '-q', '--allow-empty', '-m', 'first')
      return at
    }
    const beside = async (repo: string, name: string): Promise<string> => {
      await git(repo, 'worktree', 'add', '-q', '-b', name, join(scratch, name))
      return join(scratch, name)
    }
    const inner = await makeRepo(join(demo.path, 'inner'))
    const besideInner = await beside(inner, 'inner-beside')
    await makeRepo(foreign)
    await beside(foreign, 'foreign-beside')
    await beside(demo.path, 'demo-beside')
    await git(demo.path, 'worktree', 'add', '-q', '-b', 'within', join(demo.path, '.claude', 'worktrees', '01'))
    const removed = await beside(demo.path, 'demo-removed')
    // As the app looks a Session's folder up when it starts (sharedRegistry).
    expect(projectOfFolder(h.projects.list(), removed)?.id).toBe(demo.projectId)
    await git(demo.path, 'worktree', 'remove', '--force', removed)
    for (const cwd of [besideDemo, removed, inner, besideInner, foreign, besideForeign]) h.registry.start(cwd, undefined, () => undefined)
    const worker = await h.openTerminal('worker', 'term-1', besideDemo)
    const neighbour = await h.openTerminal('neighbour', 'term-2', besideForeign)
    // The folder of this one is not known: null.
    const unknown = await h.openTerminal('unknown', 'term-3', scratch)
    if (!listed) h.projects.remove(demo.projectId)

    expect(await h.removeDemo()).toEqual({ removed: true })

    // The question named the worktree that loses its repository: not the one in the folder, nor the one removed.
    expect(h.worktrees).toEqual([[besideDemo]])
    expect(h.registry.list().map((session) => session.cwd).sort()).toEqual([besideInner, foreign, besideForeign].sort())
    expect([worker, neighbour, unknown].map((key) => h.terminals.has(key))).toEqual([false, true, true])
    expect(h.log.indexOf(`terminal closed: ${besideDemo}`)).toBeLessThan(h.log.findIndex((line) => line.startsWith('deleted: ')))
    // The worktree's folder holds the person's work: it stays, and so do the other repositories.
    expect([demo.path, besideDemo, join(foreign, '.git'), besideForeign].map((path) => existsSync(path))).toEqual([false, true, true, true])
    // The app does not learn the worktree from the removal: a new demo in the same place is not its Project.
    expect(projectOfFolder([{ path: demo.path }], besideDemo)).toBeUndefined()
  })

  it('touches nothing on Cancel', async () => {
    const h = await app({ confirm: false })
    const demo = await h.createDemo()
    markAll(h.state)
    const terminal = await h.openTerminal(demo.projectId, 'term-1', demo.path)

    const result = await h.removeDemo()

    expect(result).toEqual({ removed: false, reason: null })
    expect(h.confirms).toEqual([demo.path])
    expect(h.log.filter((line) => line !== 'confirmed')).toEqual([])
    expect(h.terminals.has(terminal)).toBe(true)
    expect(h.registry.list().some((session) => session.cwd === demo.path)).toBe(true)
    expect(existsSync(join(demo.path, '.git'))).toBe(true)
    expect(await profileName(demo.path)).toMatchObject({
      code: 0,
      stdout: DEMO_PROFILE,
    })
    expect(gateMatches()).toHaveLength(1)
    expect(h.projectsFile().projects.map((project) => project.id)).toEqual([demo.projectId])
    expect(existsSync(join(data, demo.projectId))).toBe(true)
    expect(h.state.demo()?.path).toBe(demo.path)
    expect(Object.keys(h.state.read().steps).sort()).toEqual([...STEPS])
  })

  it('refuses a record whose folder the Harness does not know as worfy-demo, before asking, and leaves the folder whole', async () => {
    const h = await app()
    const demo = await h.createDemo()
    const theirs = join(home, 'my-app')
    mkdirSync(theirs)
    writeFileSync(join(theirs, 'keep.txt'), 'keep\n')
    h.state.setDemo({
      projectId: demo.projectId,
      path: theirs,
      profile: DEMO_PROFILE,
      cost: 'cheaper',
    })

    const result = await h.removeDemo()

    expect(result).toMatchObject({
      removed: false,
      reason: expect.stringMatching(/^Nothing was removed: the Harness does not know .*my-app as the demo/u) as string,
    })
    expect(h.confirms).toEqual([])
    expect(h.log).toEqual([])
    expect(readFileSync(join(theirs, 'keep.txt'), 'utf8')).toBe('keep\n')
    expect(existsSync(join(demo.path, '.git'))).toBe(true)
    expect(await profileName(demo.path)).toMatchObject({
      code: 0,
      stdout: DEMO_PROFILE,
    })
    expect(h.state.demo()?.path).toBe(theirs)
  })

  it('refuses a folder inside the demo: bin/profile answers worfy-demo there, but the Profile is tied to the demo root', async () => {
    const h = await app()
    const demo = await h.createDemo()
    const inner = join(demo.path, 'src')
    expect(await profileName(inner)).toMatchObject({
      code: 0,
      stdout: DEMO_PROFILE,
    })
    h.state.setDemo({
      projectId: demo.projectId,
      path: inner,
      profile: DEMO_PROFILE,
      cost: 'cheaper',
    })

    const result = await h.removeDemo()

    expect(result).toMatchObject({
      removed: false,
      reason: expect.stringMatching(/is not tied to .*src alone/u) as string,
    })
    expect(h.confirms).toEqual([])
    expect(existsSync(inner)).toBe(true)
    expect(gateMatches()).toHaveLength(1)
  })

  it('removes nothing when project-connect cannot remove the Profile, and says so', async () => {
    const h = await app({
      connect: (real) => (args, stdin) =>
        args[0] === '--remove'
          ? Promise.resolve({
              code: 1,
              stdout: '',
              stderr: 'registry locked\n',
            })
          : real(args, stdin),
    })
    const demo = await h.createDemo()

    const result = await h.removeDemo()

    expect(result).toMatchObject({
      removed: false,
      reason: expect.stringMatching(/could not be removed, so nothing was deleted: registry locked/u) as string,
    })
    expect(h.log.filter((line) => line.startsWith('deleted: '))).toEqual([])
    expect(existsSync(join(demo.path, '.git'))).toBe(true)
    expect(h.projectsFile().projects).toHaveLength(1)
    expect(h.state.demo()?.path).toBe(demo.path)
    // A removal that refused lets the Orchestrator be opened again.
    expect(h.log.filter((line) => line.startsWith('orchestrator '))).toEqual(['orchestrator held closed', 'orchestrator let go'])
  })

  it(`tries a busy folder again after a pause, ${String(FOLDER_TRIES)} times at most, and names what stays and why`, async () => {
    let busyFor = 2
    const tries: string[] = []
    const h = await app({
      removeTree: (real) => (path) => {
        tries.push(path)
        if (dirname(path) === home && busyFor > 0) {
          busyFor -= 1
          throw Object.assign(new Error(`EBUSY: resource busy or locked, rmdir '${path}'`), { code: 'EBUSY', path })
        }
        real(path)
      },
    })
    const demo = await h.createDemo()
    expect(await h.removeDemo()).toEqual({ removed: true })
    expect(tries.filter((path) => path === demo.path)).toHaveLength(3)
    expect(existsSync(demo.path)).toBe(false)

    // A folder that stays busy: everything else goes, and the answer names the folder and the reason.
    const stuck = await app({
      removeTree: (real) => (path) => {
        if (dirname(path) === home)
          throw Object.assign(new Error('EPERM'), {
            code: 'EPERM',
            path: join(path, 'todo.mjs'),
          })
        real(path)
      },
    })
    const again = await stuck.createDemo()
    const result = await stuck.removeDemo()
    expect(result.removed).toBe(false)
    const reason = result.removed ? '' : (result.reason ?? '')
    expect(reason).toContain(`the folder ${again.path} stays (EPERM on ${join(again.path, 'todo.mjs')}`)
    expect(reason).toMatch(/entries left in it/u)
    expect(existsSync(again.path)).toBe(true)
    expect(gateMatches()).toEqual([])
    expect(stuck.state.demo()).toBeNull()
    expect(existsSync(join(data, again.projectId))).toBe(false)
  })

  it('answers that there is no demo when there is no record', async () => {
    const h = await app()
    expect(await h.removeDemo()).toEqual({
      removed: false,
      reason: 'There is no demo project to remove.',
    })
    expect(h.confirms).toEqual([])
  })

  it('asks with the text of the spec and the folder', () => {
    expect(removeConfirmation('/Users/someone/worfy-demo', [])).toEqual({
      message: 'Remove the demo project?',
      detail: "worfy closes the demo's Sessions, then deletes the folder /Users/someone/worfy-demo, and its worfy settings. This cannot be undone.",
    })
  })

  it('names the git worktrees elsewhere in both questions', () => {
    const lose = ' Git worktrees of its repository in other folders stop working, and their files stay: /work/one, /work/two. This cannot be undone.'
    expect(removeConfirmation('/demo', ['/work/one', '/work/two']).detail).toContain(lose)
    expect(recreateConfirmation('/demo', ['/work/one', '/work/two']).detail).toContain(lose)
  })
})

/** A step at which worfy is closed: `cut` never answers, `reached` resolves once the step was asked for. */
function cutPoint() {
  let hit = (): void => undefined
  const reached = new Promise<void>((resolve) => (hit = resolve))
  const cut = <T,>(): Promise<T> => {
    hit()
    return new Promise<T>(() => undefined)
  }
  return { reached, cut }
}

const demoFolder = () => join(home, 'worfy-demo')

/** The demo of the record is there and whole: its Profile, its one row of the list, its record, nothing unfinished. */
async function expectDemo(h: Awaited<ReturnType<typeof app>>, result: CreateDemoResult, folder = demoFolder()): Promise<void> {
  expect(result).toEqual({ ok: true, projectId: expect.any(String) as string, path: folder })
  if (!result.ok) return
  expect(await profileName(folder)).toMatchObject({ code: 0, stdout: DEMO_PROFILE })
  expect(gateMatches()).toHaveLength(1)
  expect(h.projectsFile().projects.map((project) => project.path)).toEqual([folder])
  expect(h.projects.active()?.id).toBe(result.projectId)
  expect(h.state.demo()).toMatchObject({ projectId: result.projectId, path: folder })
  expect(h.state.creatingDemo()).toBeNull()
}

/** A link to a folder: a junction on Windows, which needs no right to make links there. */
const linkFolder = (target: string, path: string): void => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir')

describe('a creation cut short (worfy closed in the middle)', () => {
  type Creation = NonNullable<Options['creation']>
  type Point = ReturnType<typeof cutPoint>

  /** Starts a creation, closes worfy at the point `creation` makes, and leaves the disk as it is then. */
  async function cutCreation(creation: (point: Point) => Creation): Promise<void> {
    const point = cutPoint()
    const h = await app({ creation: creation(point) })
    void h.create()
    await point.reached
    await closeSessions(h.registry)
  }

  const afterProfile = (point: Point): Creation => ({ open: () => () => point.cut() })

  it.each<[string, (point: Point) => Creation]>([
    ['after its Profile was written', (point) => ({ connect: (real) => async (args, stdin) => (await real(args, stdin), point.cut()) })],
    ['before the Orchestrator opened', afterProfile],
    ['after the Orchestrator opened', (point) => ({ open: (real) => async (id, settings) => (await real(id, settings), point.cut()) })],
  ])('%s: the next creation replaces what it left, asking nothing', async (_name, creation) => {
    await cutCreation(creation)
    expect(await profileName(demoFolder())).toMatchObject({ code: 0, stdout: DEMO_PROFILE })

    const h = await app()
    await expectDemo(h, await h.create())

    expect(h.confirms).toEqual([])
    expect(readdirSync(home)).toEqual(['worfy-demo'])
    expect((await run('git', ['-C', demoFolder(), 'rev-list', '--count', '--all'])).stdout).toBe('1')
  })

  it('asks nothing when only git wrote its index again, as a git status of an editor does', async () => {
    await cutCreation(afterProfile)
    const index = join(demoFolder(), '.git', 'index')
    const before = readFileSync(index)
    utimesSync(join(demoFolder(), 'README.md'), new Date('2020-01-01'), new Date('2020-01-01'))
    expect(await run('git', ['-C', demoFolder(), 'status', '--porcelain'])).toMatchObject({ code: 0, stdout: '' })
    expect(readFileSync(index).equals(before)).toBe(false)

    const h = await app()
    await expectDemo(h, await h.create())

    expect(h.confirms).toEqual([])
  })

  it.each<[string, (point: Point) => Creation]>([
    ['before the first commit', (point) => ({ git: (real) => (args, cwd) => (args.includes('commit') ? point.cut() : real(args, cwd)) })],
    ['before its Profile was written', (point) => ({ connect: () => () => point.cut() })],
  ])('%s: no Profile proves the folder, so it stays, and the demo gets the next name', async (_name, creation) => {
    await cutCreation(creation)

    const h = await app()
    await expectDemo(h, await h.create(), join(home, 'worfy-demo-2'))

    expect(h.confirms).toEqual([])
    expect(h.log.filter((line) => line.startsWith('deleted: '))).toEqual([])
    expect(existsSync(join(demoFolder(), 'package.json'))).toBe(true)
  })

  it('never touches a Profile of the same name over another repository, nor the folder: it refuses on the name', async () => {
    await cutCreation(afterProfile)
    expect((await realConnect()(['--remove', DEMO_PROFILE, '--no-qmd'], '')).code).toBe(0)
    const theirs = join(scratch, 'their-repo')
    mkdirSync(theirs)
    await run('git', ['init', '-q', theirs])
    expect((await realConnect()(['--no-qmd'], JSON.stringify(demoTemplate({ root: theirs, profileName: DEMO_PROFILE }).draft))).code).toBe(0)

    const h = await app()
    const result = await h.create()

    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/already has a Profile named worfy-demo/u) as string })
    expect(await profileName(theirs)).toMatchObject({ code: 0, stdout: DEMO_PROFILE })
    expect(existsSync(join(demoFolder(), 'package.json'))).toBe(true)
    expect(h.projectsFile().projects).toHaveLength(1)
    expect(h.log).toEqual([])
    // The record outlives the refusal: it is what tells worfy's own folder later.
    expect(h.state.creatingDemo()).toMatchObject({ path: demoFolder() })
  })

  const git = async (...args: string[]): Promise<void> => {
    expect(await run('git', ['-C', demoFolder(), ...args])).toMatchObject({ code: 0 })
  }
  const theirWork: [string, () => Promise<void> | void][] = [
    ['a file of the user', () => writeFileSync(join(demoFolder(), 'notes.txt'), 'mine\n')],
    ['a file of the user in a folder of the demo', () => writeFileSync(join(demoFolder(), 'src', 'mine.js'), 'mine\n')],
    ['a file git ignores', () => writeFileSync(join(demoFolder(), 'todo.json'), '[]\n')],
    ['a folder of the user', () => mkdirSync(join(demoFolder(), 'mine'))],
    ["a change to the demo's own file", () => writeFileSync(join(demoFolder(), 'README.md'), 'mine\n')],
    ['a commit on another branch', async () => {
      await git('checkout', '-q', '-b', 'mine')
      await git('commit', '-q', '--allow-empty', '-m', 'mine')
      await git('checkout', '-q', 'main')
    }],
    ['a git worktree elsewhere', () => git('worktree', 'add', '-q', '-b', 'mine', join(scratch, 'beside'))],
    ['a commit that a reset took back', async () => {
      await git('commit', '-q', '--allow-empty', '-m', 'mine')
      await git('reset', '-q', '--hard', 'HEAD~1')
    }],
    ['a commit of a deleted branch', async () => {
      await git('checkout', '-q', '-b', 'mine')
      await git('commit', '-q', '--allow-empty', '-m', 'mine')
      await git('checkout', '-q', 'main')
      await git('branch', '-q', '-D', 'mine')
    }],
    ['a file in the index only', async () => {
      writeFileSync(join(demoFolder(), 'mine.txt'), 'mine\n')
      await git('add', 'mine.txt')
      removeTree(join(demoFolder(), 'mine.txt'))
    }],
    ['a file of the demo taken out of the index only', () => git('rm', '-q', '--cached', 'README.md')],
    ['a git hook', () => {
      mkdirSync(join(demoFolder(), '.git', 'hooks'), { recursive: true })
      writeFileSync(join(demoFolder(), '.git', 'hooks', 'pre-push'), '#!/bin/sh\n')
    }],
    ['a remote', () => git('remote', 'add', 'mine', join(scratch, 'mine.git'))],
    // git status says nothing of these two: only the digest tells them.
    ["a link of the user in git's folder", () => linkFolder(scratch, join(demoFolder(), '.git', 'mine'))],
    ["a file of git's folder with other content of the same size", () => {
      const config = join(demoFolder(), '.git', 'config')
      const before = readFileSync(config, 'utf8')
      writeFileSync(config, before.replace('bare = false', 'bare = FALSE'))
      expect(readFileSync(config, 'utf8')).not.toBe(before)
    }],
  ]
  it.each(theirWork)('asks before it deletes a folder with %s; Cancel leaves everything', async (name, work) => {
    await cutCreation(afterProfile)
    await work()

    const h = await app({ confirm: false })
    const result = await h.create()

    expect(h.confirms).toEqual([demoFolder()])
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/that folder changed since.*Nothing was removed/u) as string })
    expect(h.log).toEqual(['confirmed'])
    expect(h.worktrees).toEqual([name === 'a git worktree elsewhere' ? [join(scratch, 'beside')] : []])
    expect(await profileName(demoFolder())).toMatchObject({ code: 0, stdout: DEMO_PROFILE })
    expect(h.projectsFile().projects).toHaveLength(1)
    expect(existsSync(join(demoFolder(), '.git'))).toBe(true)
    expect(readdirSync(home)).toEqual(['worfy-demo'])
  })

  /** What of the demo's folder the question of a creation reads, answered with Cancel. */
  async function askedOfFolder(): Promise<{ read: string[]; sized: string[] }> {
    const h = await app({ confirm: false })
    asked.read.length = 0
    asked.sized.length = 0
    await h.create()
    expect(h.confirms).toEqual([demoFolder()])
    const inside = (path: string): boolean => path.startsWith(demoFolder())
    return { read: asked.read.filter(inside), sized: asked.sized.filter(inside) }
  }

  it('reads no content of a folder that holds more bytes than the creation wrote', async () => {
    await cutCreation(afterProfile)
    writeFileSync(join(demoFolder(), 'README.md'), 'x'.repeat(5_000_000))

    expect((await askedOfFolder()).read).toEqual([])
  })

  it('reads no content of a folder that holds less than the creation wrote', async () => {
    await cutCreation(afterProfile)
    removeTree(join(demoFolder(), 'README.md'))

    expect((await askedOfFolder()).read).toEqual([])
  })

  it('stops at the first entry over the number the creation made, however many there are', async () => {
    await cutCreation(afterProfile)
    const { entries } = (await app()).state.creatingDemo()?.content ?? { entries: 0 }
    mkdirSync(join(demoFolder(), 'mine'))
    for (let n = 0; n < entries * 3; n++) writeFileSync(join(demoFolder(), 'mine', String(n)), '')

    const { read, sized } = await askedOfFolder()

    expect(read).toEqual([])
    expect(sized.length).toBeGreaterThan(0)
    expect(sized.length).toBeLessThanOrEqual(entries + 1)
  })

  it('compares where a link of the git template leads: the same place asks nothing, another one asks', async () => {
    const link = join(demoFolder(), '.git', 'theirs')
    await cutCreation((point) => ({
      ...afterProfile(point),
      git: (real) => async (args, cwd) => {
        const done = await real(args, cwd)
        if (args.includes('init')) linkFolder(home, link)
        return done
      },
    }))
    const state = (await app()).state.creatingDemo()
    removeTree(link)
    linkFolder(data, link)
    expect((await askedOfFolder()).read).not.toEqual([])

    removeTree(link)
    linkFolder(home, link)
    const h = await app()
    expect(h.state.creatingDemo()).toEqual(state)
    await expectDemo(h, await h.create())
    expect(h.confirms).toEqual([])
  })

  it('after Confirm deletes the folder with the file of the user and creates the demo again; the canvas of the Project stays', async () => {
    await cutCreation(afterProfile)
    writeFileSync(join(demoFolder(), 'notes.txt'), 'mine\n')
    const before = await app()
    const projectId = before.projectsFile().projects[0]?.id ?? ''
    writeFileSync(join(data, projectId, 'note.txt'), 'on the canvas\n')

    const h = await app()
    await expectDemo(h, await h.create())

    expect(h.confirms).toEqual([demoFolder()])
    expect(existsSync(join(demoFolder(), 'notes.txt'))).toBe(false)
    // The Orchestrator cannot open while the folder goes, and is let go before the new demo opens it.
    expect(h.log).toEqual(['confirmed', 'orchestrator held closed', `deleted: ${demoFolder()}`, 'orchestrator let go'])
    expect(readFileSync(join(data, projectId, 'note.txt'), 'utf8')).toBe('on the canvas\n')
  })

  it('asks before it closes a Session that works in the folder', async () => {
    await cutCreation(afterProfile)
    const h = await app({ confirm: false })
    h.registry.start(demoFolder(), undefined, () => undefined)

    expect((await h.create()).ok).toBe(false)

    expect(h.confirms).toEqual([demoFolder()])
    expect(h.registry.list().map((session) => session.cwd)).toEqual([demoFolder()])
  })

  it('asks before it closes a Terminal that works in the folder', async () => {
    await cutCreation(afterProfile)
    const h = await app({ confirm: false, roots: { visitor: demoFolder() } })
    const terminal = await h.openTerminal('visitor', 'term-1', demoFolder())

    expect((await h.create()).ok).toBe(false)

    expect(h.confirms).toEqual([demoFolder()])
    expect(h.terminals.has(terminal)).toBe(true)
  })

  it('takes the Project out of the list too: a next creation that fails leaves neither a row nor a folder', async () => {
    await cutCreation(afterProfile)
    const h = await app({ creation: { connect: (real) => (args, stdin) => (args[0] === '--remove' ? real(args, stdin) : Promise.resolve({ code: 1, stdout: '', stderr: 'the disk is full' })) } })

    expect(await h.create()).toMatchObject({ ok: false, reason: expect.stringMatching(/the disk is full/u) as string })

    expect(h.projectsFile().projects).toEqual([])
    expect(gateMatches()).toEqual([])
    expect(readdirSync(home)).toEqual([])
  })

  it('removes the Profile left by a project-connect killed after its write, whose folder was rolled back', async () => {
    const killed = await app({ creation: { connect: (real) => async (args, stdin) => ({ ...(await real(args, stdin)), code: null }) } })
    expect((await killed.create()).ok).toBe(false)
    expect(existsSync(demoFolder())).toBe(false)
    expect(killed.state.creatingDemo()).toMatchObject({ path: demoFolder() })

    const h = await app()
    await expectDemo(h, await h.create())
    expect(h.confirms).toEqual([])
  })

  it('asks the pages of its Project first, and removes nothing when the person stays with them (worfy-polish ticket 574)', async () => {
    await cutCreation(afterProfile)
    const h = await app({ mayClose: false })
    const listed = h.projectsFile().projects.map(({ id }) => id)
    expect(listed).toHaveLength(1)

    expect(await h.create()).toEqual({ ok: false, reason: expect.stringMatching(/Nothing was removed/u) as string })

    expect([h.pages, h.confirms]).toEqual([listed, []])
    expect(h.projectsFile().projects.map(({ id }) => id)).toEqual(listed)
    expect(existsSync(demoFolder())).toBe(true)
  })

  it('the question of the pages names each Browser as the window does', () => {
    const page = { nodeId: 'b1', profile: 'admin', address: 'https://shop.example.com/form', unsaved: true }
    expect(pagesConfirmation([page])).toEqual({
      message: 'Remove with unsaved changes?',
      detail: 'worfy removes the demo project from the list, which closes its pages. What was typed in this Browser may be lost:\nadmin, https://shop.example.com/form',
      buttons: ['Remove and lose the changes', 'Stay'],
    })
    expect(pagesConfirmation([page, { nodeId: 'b2', profile: null, address: null, unsaved: false }]).detail).toMatch(/these Browsers may be lost:\n.*\nBrowser \(the page did not answer, so worfy does not know\)$/u)
  })

  it('asks with the folder and what goes', () => {
    expect(recreateConfirmation('/Users/someone/worfy-demo', [])).toEqual({
      message: 'Create the demo project again?',
      detail:
        'worfy was closed before it finished creating the demo in /Users/someone/worfy-demo. That folder changed since, or a Session or Terminal works in it. worfy closes them, deletes the folder with everything in it, and creates the demo again. This cannot be undone.',
    })
  })
})

/** What `project-connect --remove` leaves when it is killed between its first two steps: the Profile moved aside, its entry still in the gate registry. */
function profileMovedAside(): void {
  mkdirSync(join(harnessHome, '.remove-cut'))
  renameSync(join(harnessHome, 'projects', DEMO_PROFILE), join(harnessHome, '.remove-cut', 'profile'))
}
const ENTRY_LEFT = /still has the entry of the demo project, but its Profile worfy-demo is gone.*out of gate\/config\.json/u

describe('a removal of the Profile cut short inside project-connect', () => {
  it('"Create demo project" says what to do instead of answering with a demo without its Profile; "Remove the demo project" goes on', async () => {
    const first = await app()
    const demo = await first.createDemo()
    await closeSessions(first.registry)
    profileMovedAside()

    const h = await app()
    expect(await h.create()).toMatchObject({ ok: false, reason: expect.stringMatching(ENTRY_LEFT) as string })
    expect(existsSync(join(demo.path, 'package.json'))).toBe(true)
    expect(h.log).toEqual([])

    expect(await h.removeDemo()).toEqual({ removed: true })
    expect(h.confirms).toEqual([demo.path])
    expect(existsSync(demo.path)).toBe(false)
    expect(h.projectsFile().projects).toEqual([])

    // The entry stays, and says so until the user takes it out.
    expect(await h.create()).toMatchObject({ ok: false, reason: expect.stringMatching(ENTRY_LEFT) as string })
    expect(readdirSync(home)).toEqual([])
    writeFileSync(join(harnessHome, 'gate', 'config.json'), '{"repos":[]}\n')
    await expectDemo(h, await h.create())
  })

  it('killed after the gate registry and before its commit: "Create demo project" connects the folder again', async () => {
    const first = await app()
    await first.createDemo()
    await closeSessions(first.registry)
    profileMovedAside()
    writeFileSync(join(harnessHome, 'gate', 'config.json'), '{"repos":[]}\n')

    const h = await app()
    await expectDemo(h, await h.create())
    expect(h.log).toEqual([])
  })

  it('deletes nothing of an unfinished creation, and says what to do', async () => {
    const point = cutPoint()
    const cut = await app({ creation: { open: () => () => point.cut() } })
    void cut.create()
    await point.reached
    profileMovedAside()

    const h = await app()
    expect(await h.create()).toMatchObject({ ok: false, reason: expect.stringMatching(ENTRY_LEFT) as string })

    expect(h.log).toEqual([])
    expect(existsSync(join(demoFolder(), 'package.json'))).toBe(true)
    expect(h.projectsFile().projects).toHaveLength(1)
  })

  it('a script that cannot be run does not count as a Profile that is gone', async () => {
    const h = await app()
    const demo = await h.createDemo()
    const deps = { profileName: () => Promise.reject(new Error('spawn node ENOENT')) }
    expect(await profileMissing(deps, demo.path)).toBe(false)
  })
})

describe('a creation and a removal at once', () => {
  /** A promise the test lets go. */
  function gate() {
    let open = (): void => undefined
    const opened = new Promise<void>((resolve) => (open = resolve))
    return { opened, open: () => open() }
  }

  it('an error before one begins does not stop the next: Create and Remove go on without a restart', async () => {
    const queue = new DemoQueue()
    const createDeps = vi.fn((): DemoDeps => {
      throw new Error('no home folder')
    })
    const creator = new DemoCreator(createDeps, queue)
    const remover = new DemoRemover(() => ({ state: { demo: () => null } }) as unknown as RemoveDeps, queue)
    const confirm = () => Promise.resolve(false)

    await expect(creator.create(confirm, confirm)).rejects.toThrow('no home folder')
    expect(await remover.remove(confirm)).toEqual({ removed: false, reason: 'There is no demo project to remove.' })
    await expect(creator.create(confirm, confirm)).rejects.toThrow('no home folder')
    await expect(creator.create(confirm, confirm)).rejects.toThrow('no home folder')
    expect(createDeps).toHaveBeenCalledTimes(3)
  })

  it('a creation asked for while the demo is being removed waits for the end, and creates a whole one', async () => {
    const point = cutPoint()
    const busy = gate()
    let failed = false
    const h = await app({
      removeTree: (real) => (path) => {
        if (dirname(path) === data && !failed) {
          failed = true
          throw Object.assign(new Error('EBUSY'), { code: 'EBUSY', path })
        }
        real(path)
      },
      wait: () => {
        void point.cut()
        return busy.opened
      },
    })
    await h.createDemo()
    const removing = h.removeDemo()
    await point.reached
    // A creation begins with the record; the removal, held here, does not read it again.
    const record = vi.spyOn(h.state, 'demo')
    const creating = h.create()
    await new Promise((resolve) => setImmediate(resolve))
    expect(record).not.toHaveBeenCalled()
    expect(gateMatches()).toEqual([])
    busy.open()

    expect(await removing).toEqual({ removed: true })
    await expectDemo(h, await creating)
  })

  it('a removal asked for while the demo is being created waits for it, and removes it', async () => {
    const point = cutPoint()
    const busy = gate()
    const h = await app({
      creation: {
        open: (real) => async (id, settings) => {
          void point.cut()
          await busy.opened
          return real(id, settings)
        },
      },
    })
    const creating = h.create()
    await point.reached
    const removing = h.removeDemo()
    busy.open()

    expect((await creating).ok).toBe(true)
    expect(await removing).toEqual({ removed: true })
    expect(existsSync(demoFolder())).toBe(false)
  })
})

describe('a removal cut short (worfy closed in the middle)', () => {
  type Point = ReturnType<typeof cutPoint>

  /** Creates a demo, starts its removal and closes worfy at the point `options` makes. */
  async function cutRemoval(options: (point: Point) => Options): Promise<{ projectId: string; path: string }> {
    const point = cutPoint()
    const h = await app(options(point))
    const demo = await h.createDemo()
    void h.removeDemo()
    await point.reached
    await closeSessions(h.registry)
    return demo
  }

  /** The deletion of the folder `path` picks fails, and worfy is closed in the wait before the next try. */
  const cutDeleting = (point: Point, path: (given: string) => boolean): Options => ({
    removeTree: (real) => (given) => {
      if (path(given)) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY', path: given })
      real(given)
    },
    wait: () => point.cut(),
  })

  const points: [string, (point: Point) => Options][] = [
    ['before its Profile went', (point) => ({ connect: (real) => (args, stdin) => (args[0] === '--remove' ? point.cut() : real(args, stdin)) })],
    ['after its Profile went', (point) => ({ connect: (real) => async (args, stdin) => (await real(args, stdin), point.cut()) })],
    ['while its data folder was deleted', (point) => cutDeleting(point, (given) => dirname(given) === data)],
  ]

  it.each(points)('%s: "Remove the demo project" goes on to the end', async (_name, options) => {
    const demo = await cutRemoval(options)

    const h = await app()
    expect(await h.removeDemo()).toEqual({ removed: true })

    expect(h.confirms).toEqual([demo.path])
    expect(existsSync(demo.path)).toBe(false)
    expect(existsSync(join(data, demo.projectId))).toBe(false)
    expect(h.projectsFile().projects).toEqual([])
    expect(gateMatches()).toEqual([])
    expect(h.state.demo()).toBeNull()
  })

  it.each(points)('%s: "Create demo project" answers with a demo that has its Profile', async (_name, options) => {
    const demo = await cutRemoval(options)
    writeFileSync(join(demo.path, 'notes.txt'), 'mine\n')

    const h = await app()
    await expectDemo(h, await h.create())

    // The same folder, nothing deleted; an Orchestrator without saved settings starts on the cheaper ones.
    expect(readFileSync(join(demo.path, 'notes.txt'), 'utf8')).toBe('mine\n')
    expect(h.log).toEqual([])
    expect(h.opened.map((each) => each.firstSettings)).toEqual(h.opened.map(() => ({ model: 'sonnet', effort: 'medium', permissionMode: 'bypassPermissions' })))
    expect(await h.removeDemo()).toEqual({ removed: true })
  })

  it('after its record went: the folder stays, and the next demo gets the next name', async () => {
    const demo = await cutRemoval((point) => cutDeleting(point, (given) => dirname(given) === home))

    const h = await app()
    expect(await h.removeDemo()).toEqual({ removed: false, reason: 'There is no demo project to remove.' })
    await expectDemo(h, await h.create(), join(home, 'worfy-demo-2'))
    expect(existsSync(demo.path)).toBe(true)
  })

  it('keeps the cost of the demo when its Profile is written again', async () => {
    const demo = await cutRemoval(points[2]?.[1] ?? (() => ({})))
    const h = await app()
    const record = h.state.demo()
    expect(record).not.toBeNull()
    if (record === null) return
    h.state.setDemo({ ...record, cost: 'more-expensive' })

    expect((await h.create()).ok).toBe(true)

    expect(h.opened).toEqual([{ projectId: demo.projectId, firstSettings: { model: 'opus', effort: null, permissionMode: 'bypassPermissions' } }])
    expect(h.state.demo()?.cost).toBe('more-expensive')
  })

  it('without a Profile, never deletes a folder that does not hold the demo, and a creation leaves it alone', async () => {
    const demo = await cutRemoval(points[1]?.[1] ?? (() => ({})))
    // The user deletes the demo by hand and keeps something else under its name.
    removeTree(demo.path)
    mkdirSync(join(demo.path, '.git'), { recursive: true })
    writeFileSync(join(demo.path, 'keep.txt'), 'keep\n')

    const h = await app()
    expect(await h.removeDemo()).toMatchObject({ removed: false, reason: expect.stringMatching(/^Nothing was removed: the Harness does not know/u) as string })
    expect(h.confirms).toEqual([])
    expect(await h.create()).toMatchObject({ ok: true, path: join(home, 'worfy-demo-2') })

    expect(h.log).toEqual([])
    expect(readdirSync(demo.path).sort()).toEqual(['.git', 'keep.txt'])
    expect(h.projectsFile().projects.map((project) => project.path)).toEqual([demo.path, join(home, 'worfy-demo-2')])
  })

  it.each([
    ['a gate registry that cannot be read', () => writeFileSync(join(harnessHome, 'gate', 'config.json'), '{')],
    ['a Profile of that name over another repository', async () => {
      const theirs = join(scratch, 'their-repo')
      mkdirSync(theirs)
      await run('git', ['init', '-q', theirs])
      expect((await realConnect()(['--no-qmd'], JSON.stringify(demoTemplate({ root: theirs, profileName: DEMO_PROFILE }).draft))).code).toBe(0)
    }],
  ] as [string, () => Promise<void> | void][])('does not take %s for a Profile that is gone', async (_name, change) => {
    const demo = await cutRemoval(points[1]?.[1] ?? (() => ({})))
    await change()

    const h = await app()
    expect(await h.removeDemo()).toMatchObject({ removed: false, reason: expect.stringMatching(/^Nothing was removed: /u) as string })
    expect((await h.create()).ok).toBe(false)

    expect(h.confirms).toEqual([])
    expect(h.log).toEqual([])
    expect(existsSync(join(demo.path, 'package.json'))).toBe(true)
    expect(h.state.demo()?.path).toBe(demo.path)
  })
})

describe('the guards of the folder', () => {
  /** Stand-ins that call any folder the demo worfy made; the deletion is recorded, never made. */
  function guarded(folder: string, places: { home: string; dataRoot: string }) {
    const asked: string[] = []
    const deleted: string[] = []
    let forgot = false
    let released = 0
    const deps: RemoveDeps = {
      ...places,
      confirm: (path) => {
        asked.push(path)
        return Promise.resolve(true)
      },
      profileName: () => Promise.resolve({ code: 0, stdout: `${DEMO_PROFILE}\n` }),
      registeredRepos: () => Promise.resolve([folder]),
      connect: () => Promise.resolve({ code: 0, stdout: '{"ok":true}', stderr: '' }),
      projects: {
        find: () => undefined,
        remove: () => undefined,
        dataDir: (id) => join(places.dataRoot, id),
      },
      stopOrchestrator: () => () => void (released += 1),
      sessions: { list: () => [], close: () => Promise.resolve() },
      terminals: { list: () => [], close: () => Promise.resolve() },
      state: {
        demo: () => ({
          projectId: 'demo-id',
          path: folder,
          profile: DEMO_PROFILE,
          cost: 'cheaper',
        }),
        forgetDemo: () => {
          forgot = true
        },
      },
      removeTree: (path) => void deleted.push(path),
      wait: () => Promise.resolve(),
    }
    return { deps, asked, deleted, forgot: () => forgot, released: () => released }
  }

  const cases: [string, () => { folder: string; places: { home: string; dataRoot: string } }, RegExp][] = [
    ['the root of a disk', () => ({ folder: resolve('/'), places: { home, dataRoot: data } }), /is the root of a disk/u],
    ['the home folder', () => ({ folder: home, places: { home, dataRoot: data } }), /is your home folder/u],
    ['the folder that holds the home folder', () => ({ folder: dirname(home), places: { home, dataRoot: data } }), /holds your home folder/u],
    ["worfy's data folder", () => ({ folder: data, places: { home, dataRoot: data } }), /is worfy's data folder or overlaps it/u],
    [
      "a folder inside worfy's data folder",
      () => ({
        folder: join(data, 'some-project'),
        places: { home, dataRoot: data },
      }),
      /is worfy's data folder or overlaps it/u,
    ],
    [
      "a folder above worfy's data folder",
      () => ({
        folder: join(scratch, 'apps'),
        places: { home, dataRoot: join(scratch, 'apps', 'worfy') },
      }),
      /is worfy's data folder or overlaps it/u,
    ],
  ]
  for (const [name, make, reason] of cases) {
    it(`never deletes ${name}, and does not ask`, async () => {
      const { folder, places } = make()
      // The root of a disk is there, and Windows refuses to make it (EPERM): only a missing folder is made.
      if (!existsSync(folder)) mkdirSync(folder, { recursive: true })
      const g = guarded(folder, places)
      const result = await removeDemo(g.deps)
      expect(result).toMatchObject({
        removed: false,
        reason: expect.stringMatching(reason) as string,
      })
      expect(g.asked).toEqual([])
      expect(g.deleted).toEqual([])
      expect(g.forgot()).toBe(false)
      // What an unfinished creation left has the same guards.
      expect(await removeUnfinished(g.deps, { path: folder, projectId: null }, true)).toMatchObject({ removed: false, reason: expect.stringMatching(reason) as string })
      expect(g.asked).toEqual([])
      expect(g.deleted).toEqual([])
    })
  }

  it('removes nothing of an unfinished creation when bin/profile does not answer worfy-demo for its folder', async () => {
    const folder = join(home, 'worfy-demo')
    mkdirSync(folder)
    const g = guarded(folder, { home, dataRoot: data })
    g.deps.profileName = () => Promise.resolve({ code: 0, stdout: 'my-app\n' })

    expect(await removeUnfinished(g.deps, { path: folder, projectId: 'demo-id' }, true)).toMatchObject({
      removed: false,
      reason: expect.stringMatching(/bin\/profile answers "my-app", not worfy-demo/u) as string,
    })

    expect(g.deleted).toEqual([])
    expect(g.released()).toBe(0)
  })

  it('refuses when bin/profile does not answer worfy-demo, even with the registry tied to the folder', async () => {
    const folder = join(home, 'worfy-demo')
    mkdirSync(folder)
    const g = guarded(folder, { home, dataRoot: data })
    g.deps.profileName = () => Promise.resolve({ code: 0, stdout: 'my-app\n' })
    const result = await removeDemo(g.deps)
    expect(result).toMatchObject({
      removed: false,
      reason: expect.stringMatching(/bin\/profile answers "my-app", not worfy-demo/u) as string,
    })
    expect(g.asked).toEqual([])
    expect(g.deleted).toEqual([])
  })

  it('deletes the demo folder itself and the data folder of its Project, nothing above them', async () => {
    const folder = join(home, 'worfy-demo')
    mkdirSync(folder)
    const g = guarded(folder, { home, dataRoot: data })
    const result = await removeDemo(g.deps)
    expect(result).toEqual({
      removed: false,
      reason: expect.stringMatching(/stays \(it is still there/u) as string,
    })
    expect(new Set(g.deleted)).toEqual(new Set([folder, join(data, 'demo-id')]))
    expect(g.asked).toEqual([folder])
    expect(g.forgot()).toBe(true)
  })

  it('lets the Orchestrator be opened again when the removal fails on the way', async () => {
    const folder = join(home, 'worfy-demo')
    mkdirSync(folder)
    const g = guarded(folder, { home, dataRoot: data })
    g.deps.sessions = {
      list: () => {
        throw new Error('the registry is gone')
      },
      close: () => Promise.resolve(),
    }

    const result = await removeDemo(g.deps)

    expect(result).toEqual({ removed: false, reason: 'The demo project was not removed: the registry is gone' })
    expect(g.released()).toBe(1)
    expect(g.deleted).toEqual([])
    expect(existsSync(folder)).toBe(true)
  })

  it('takes no hold when stopping the Orchestrator throws, so none is left behind', async () => {
    const { stopAndHold } = await import('../../src/main/ipc/getting-started')
    const held: string[] = []
    const stop = stopAndHold(
      {
        retain: () => {
          throw new Error('the Layout is gone')
        },
      },
      () => ['demo-id', 'other-id'],
      (projectId) => {
        held.push(projectId)
        return () => undefined
      },
    )
    expect(() => stop('demo-id')).toThrow('the Layout is gone')
    expect(held).toEqual([])
    const kept: string[][] = []
    const ok = stopAndHold({ retain: (ids) => void kept.push([...ids]) }, () => ['demo-id', 'other-id'], (projectId) => {
      held.push(projectId)
      return () => undefined
    })
    ok('demo-id')
    expect(kept).toEqual([['other-id']])
    expect(held).toEqual(['demo-id'])
  })

  it('with the real removal, a link inside the demo is removed as a link: the folder it leads to and the home folder stay whole', async () => {
    const outside = join(scratch, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'keep.txt'), 'keep\n')
    writeFileSync(join(home, 'notes.txt'), 'mine\n')
    const folder = join(home, 'worfy-demo')
    mkdirSync(join(folder, 'sub'), { recursive: true })
    writeFileSync(join(folder, 'todo.mjs'), 'demo\n')
    linkFolder(outside, join(folder, 'outside-link'))
    linkFolder(outside, join(folder, 'sub', 'outside-link'))
    linkFolder(home, join(folder, 'home-link'))
    // A link to a file needs the right to make links on Windows: only elsewhere.
    if (process.platform !== 'win32') symlinkSync(join(outside, 'keep.txt'), join(folder, 'file-link'))
    const g = guarded(folder, { home, dataRoot: data })
    delete g.deps.removeTree

    expect(await removeDemo(g.deps)).toEqual({ removed: true })

    expect(existsSync(folder)).toBe(false)
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('keep\n')
    expect(readFileSync(join(home, 'notes.txt'), 'utf8')).toBe('mine\n')
  })

  it('with the real removal, a demo folder that is itself a link goes as the link; the folder it leads to stays whole', async () => {
    const outside = join(scratch, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'keep.txt'), 'keep\n')
    const folder = join(home, 'worfy-demo')
    linkFolder(outside, folder)
    const g = guarded(folder, { home, dataRoot: data })
    delete g.deps.removeTree

    expect(await removeDemo(g.deps)).toEqual({ removed: true })

    expect(existsSync(folder)).toBe(false)
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('keep\n')
  })
})

describe('a held Orchestrator is not opened', () => {
  const PROJECT = 'demo-0000000d'

  it('neither by main for a new window or the screen of a Linked machine, nor by orchestrator.open of a window, until it is let go', async () => {
    const repo = join(scratch, 'repo')
    mkdirSync(repo)
    mkdirSync(join(data, PROJECT), { recursive: true })
    mkdirSync(join(scratch, 'claude-home', 'projects'), { recursive: true })
    writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
    vi.stubEnv('WORFY_DATA_DIR', data)
    vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
    vi.stubEnv('WORFY_AGENT', 'fake')
    vi.stubEnv('WORFY_AGENT_SCRIPTS', AGENT_SCRIPTS)
    vi.stubEnv('WORFY_AGENT_SCRIPT', 'orchestrator')
    electron.listeners.clear()
    vi.resetModules()
    let registry: SessionRegistry | undefined
    try {
      const { BEING_REMOVED, keepClosed, sharedOrchestrators, startOrchestrators } = await import('../../src/main/agent/app-orchestrators')
      const { sharedRegistry } = await import('../../src/main/agent/app-registry')
      registry = sharedRegistry()
      const { projectHolds } = await import('../../src/main/projects/holds')
      const { orchestratorHandlers } = await import('../../src/main/ipc/orchestrator')
      const { registerIpc } = await import('../../src/main/ipc/index')
      cleanups.push(() => closeSessions(sharedRegistry()), saveLayoutNow)
      const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
      await registerIpc(
        { handle: (name, listener) => handlers.set(name, listener) },
        { modules: { './orchestrator.ts': () => Promise.resolve(orchestratorHandlers(sharedOrchestrators)) }, isTrustedSender: (url) => url === APP_URL },
      )
      /** orchestrator.open as a window calls it (SessionView). */
      const openFromWindow = async (): Promise<IpcResult<unknown>> => {
        const listener = handlers.get(`${IPC_CHANNEL_PREFIX}orchestrator.open`)
        if (!listener) throw new Error('orchestrator.open is not registered')
        return (await listener({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, { projectId: PROJECT })) as IpcResult<unknown>
      }
      startOrchestrators()
      const newWindow = (): void => {
        for (const listener of electron.listeners.get('browser-window-created') ?? []) listener()
      }

      const release = keepClosed(PROJECT)
      newWindow()
      const screen = { id: 7, once: () => undefined, isDestroyed: () => false }
      expect(projectHolds().set(screen, 'screen-1', PROJECT)).toBe(true)
      const refused = await openFromWindow()
      expect(refused.ok).toBe(false)
      expect(!refused.ok && refused.error).toContain(BEING_REMOVED)
      await expect(sharedOrchestrators().newConversation(PROJECT)).rejects.toThrow(BEING_REMOVED)
      // Nothing started: no Session in the Project's folder.
      expect(sharedRegistry().list()).toEqual([])

      release()
      release()
      const opened = await openFromWindow()
      expect(opened.ok).toBe(true)
      expect(sharedRegistry().list().map((session) => session.cwd)).toEqual([repo])
    } finally {
      // Closed and waited for while WORFY_AGENT still says fake: the app's agent reads it when a process
      // starts, and a start that outlived the stub started the real Claude Code in the data folder.
      if (registry !== undefined) await closeSessions(registry)
      // The journal of those Sessions makes its folder again when it is written after the removal.
      await (await import('../../src/main/agent/app-registry')).sessionStatesWritten()
      vi.unstubAllEnvs()
    }
  })
})
