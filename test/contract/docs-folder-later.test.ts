// HANDOFF and the ADRs of a Project whose folder is not there when worfy starts, or goes away and comes back while
// worfy runs (worfy-polish ticket 322): their watch starts by itself, with no new Project in the list and no view
// opened again. The `docs` channels of the app (src/main/ipc/docs.ts) over a mocked `electron`, next to the real
// watcher of the Project's workflow, which is what tells of the folder; bin/profile and bin/ticket are canned scripts.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowWatcher, WatchOptions } from '../../src/main/workflow/watch'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { DocsState } from '../../src/shared/ipc/docs'
import type { ProductTopicChange } from '../../src/shared/ipc/product'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree, saveLayoutNow } from '../remove'
import { ms } from '../time-scale'

const PROJECT_ID = 'project-00000001'
/** The canned Harness script: prints <link>.out (test/fixtures/harness-stub/canned). */
const CANNED = join(import.meta.dirname, '..', 'fixtures', 'harness-stub', 'canned')
/** A wait for reads that start several scripts and git. */
const WAIT = { timeout: ms(10_000), interval: 20 }
/** What epic-status prints for a Project with no Tickets. */
const EMPTY = JSON.stringify({ ref: 'main', epics: [], tickets: [] })

const electron = vi.hoisted(() => ({ listeners: new Map<string, (() => void)[]>() }))
vi.mock('electron', () => ({
  app: { on: (name: string, listener: () => void) => void electron.listeners.set(name, [...(electron.listeners.get(name) ?? []), listener]) },
  BrowserWindow: { getAllWindows: () => [] },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

type Mode = 'full' | 'silent'
type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

let scratch: string
/** Where the Project folder is for worfy, and where it lies while it is not there. */
let root: string
let away: string
let workflowFolder: string
let claudeHome: string
let handlers: Map<string, Listener>
let docs: typeof import('../../src/main/ipc/docs')
let layout: typeof import('../../src/main/layout/store')
let projects: typeof import('../../src/main/projects/store')
let workflow: typeof import('../../src/main/workflow/watch')
/** The watches of the documents made so far and those not closed yet, by their root. */
let made: string[]
let live: string[]
let sent: DocsState[]
let topics: ProductTopicChange[]
const watchers: WorkflowWatcher[] = []

const git = (cwd: string, ...args: string[]): string => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'maintenance.auto=false', ...args], { cwd, env, encoding: 'utf8' }).trim()
}

function write(at: string, rel: string, text: string): void {
  mkdirSync(dirname(join(at, rel)), { recursive: true })
  writeFileSync(join(at, rel), text)
}

function documents(at: string, name: string): void {
  write(at, 'HANDOFF.md', `# HANDOFF of ${name}\n`)
  write(at, join('docs', 'adr', '0001-first.md'), `# First of ${name}\n\nStatus: accepted.\n`)
}

/** The stub bin/profile and bin/ticket: the Project in `mode`. */
function harness(mode: Mode): void {
  const folder = mode === 'silent' ? workflowFolder : root
  const json = { mode, _resolved: { mode, workflow_folder: folder, workspace: null, repos: [{ name: 'repo', path: root }] } }
  const bin = join(claudeHome, 'bin')
  mkdirSync(bin, { recursive: true })
  for (const [name, out] of [['profile', JSON.stringify(json)], ['ticket', `${join(folder, '.scratch')}\n`]] as const) {
    symlinkSync(CANNED, join(bin, name))
    writeFileSync(join(bin, `${name}.out`), out)
  }
}

/** The documents of the Project in `mode`: in Silent mode the Workflow folder holds them, and the Project folder others that are not worfy's to show. */
function project(mode: Mode): void {
  harness(mode)
  documents(away, 'the folder')
  if (mode === 'silent') documents(workflowFolder, 'the Workflow folder')
}

/** The folder of the documents in `mode`. */
const docsFolder = (mode: Mode): string => (mode === 'silent' ? workflowFolder : root)

const sender = {
  id: 1,
  send: (channel: string, payload: unknown): void => {
    if (channel === `${IPC_CHANNEL_PREFIX}docs.changed`) sent.push(payload as DocsState)
    if (channel === `${IPC_CHANNEL_PREFIX}product.changed`) topics.push(payload as ProductTopicChange)
  },
  once: () => undefined,
  isDestroyed: () => false,
}

async function call<T>(channel: string, input: unknown): Promise<T> {
  const event = { senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent
  const result = (await handlers.get(IPC_CHANNEL_PREFIX + channel)!(event, input)) as IpcResult<T>
  if (!result.ok) throw new Error(result.error)
  return result.value
}

/** worfy starts: main keeps the documents of the active Project open, and the workflow of the Project is watched. */
async function startApp(options: Partial<WatchOptions> = {}): Promise<WorkflowWatcher> {
  for (const listener of electron.listeners.get('browser-window-created') ?? []) listener()
  return watchWorkflow(options)
}

async function watchWorkflow(options: Partial<WatchOptions> = {}): Promise<WorkflowWatcher> {
  const watcher = await workflow.WorkflowWatcher.start({
    root,
    claudeHome,
    env: () => Promise.resolve(process.env),
    run: () => Promise.resolve(EMPTY),
    layoutRetryMs: 100,
    ticketsRootRetryMs: 50,
    debounceMs: 20,
    onChange: () => undefined,
    ...options,
  })
  watchers.push(watcher)
  return watcher
}

const handoffNodes = () => layout.layoutStore().get(PROJECT_ID).layout.nodes.filter((node) => node.kind === 'handoff')
const titles = (state: DocsState | undefined): string[] | undefined => state?.adrs.map((adr) => adr.title)
/** Time enough for many looks at the test's pace: what must not happen has had its chance. */
const manyLooks = (): Promise<void> => new Promise((done) => setTimeout(done, 600))

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-docs-later-')))
  root = join(scratch, 'disk', 'project')
  away = join(scratch, 'away')
  workflowFolder = join(scratch, 'workflow')
  claudeHome = join(scratch, 'claude-home')
  mkdirSync(join(scratch, 'disk'))
  const dataDir = join(scratch, 'data')
  mkdirSync(join(dataDir, PROJECT_ID), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT_ID, name: 'project', path: root }], activeId: PROJECT_ID }))
  made = []
  live = []
  sent = []
  topics = []
  electron.listeners.clear()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)

  vi.resetModules()
  vi.stubEnv('WORFY_DATA_DIR', dataDir)
  vi.stubEnv('WORFY_CLAUDE_HOME', claudeHome)
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  docs = await import('../../src/main/ipc/docs')
  layout = await import('../../src/main/layout/store')
  projects = await import('../../src/main/projects/store')
  workflow = await import('../../src/main/workflow/watch')
  const product = await import('../../src/main/ipc/product')
  // The app's own watch of the root, counted.
  const { DocsWatcher, watchRootFolders } = await import('../../src/main/docs/watch')
  const start = DocsWatcher.start.bind(DocsWatcher)
  const watchRoot = watchRootFolders()
  vi.spyOn(DocsWatcher, 'start').mockImplementation((options) =>
    start({
      ...options,
      settleReadsMs: [10],
      watch: (at, ...rest) => {
        const handle = watchRoot(at, ...rest)
        made.push(at)
        live.push(at)
        let open = true
        return {
          close: () => {
            if (open) live.splice(live.indexOf(at), 1)
            open = false
            handle.close()
          },
        }
      },
    }),
  )
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    { modules: { './docs.ts': () => Promise.resolve(docs.default), './product.ts': () => Promise.resolve(product.default) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) },
  )
})

afterEach(async () => {
  await Promise.all(watchers.splice(0).map((watcher) => watcher.close()))
  await docs.docsHub.closeAll()
  await saveLayoutNow()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The documents of `name` reached the window and the HANDOFF Node, and an edit of either file is followed. */
async function readAndFollowed(mode: Mode, name: string): Promise<void> {
  await vi.waitFor(() => expect(titles(sent.at(-1))).toEqual([`First of ${name}`]), WAIT)
  expect(sent.at(-1)?.handoff?.path).toBe('HANDOFF.md')
  expect(sent.at(-1)?.readError).toBeUndefined()
  expect(handoffNodes().map((node) => node.hidden)).toEqual([false])
  await vi.waitFor(() => expect(live).toEqual([docsFolder(mode)]), WAIT)
  // Past the reads that follow the start of a watch: only an event tells of the edits.
  await new Promise((done) => setTimeout(done, 250))
  const version = sent.at(-1)!.handoff!.version
  write(docsFolder(mode), 'HANDOFF.md', '# HANDOFF, edited\n')
  await vi.waitFor(() => expect(sent.at(-1)?.handoff?.version).not.toBe(version), WAIT)
  write(docsFolder(mode), join('docs', 'adr', '0002-second.md'), '# Second\n')
  await vi.waitFor(() => expect(titles(sent.at(-1))).toEqual([`First of ${name}`, 'Second']), WAIT)
}

const nameOf = (mode: Mode): string => (mode === 'silent' ? 'the Workflow folder' : 'the folder')

describe('the Project folder comes after worfy started', () => {
  it.each(['full', 'silent'] as const)('%s mode: HANDOFF and the ADRs are read once the folder is there, and followed', async (mode) => {
    project(mode)
    await startApp()
    const opened = await call<DocsState>('docs.open', { projectId: PROJECT_ID })
    expect(opened).toMatchObject({ handoff: null, adrs: [], readError: `the folder ${root} is not there` })
    // Not read is not "no HANDOFF.md": the window hears nothing of it, and no Node is made or hidden.
    expect([live, sent, handoffNodes()]).toEqual([[], [], []])

    renameSync(away, root)
    await readAndFollowed(mode, nameOf(mode))
  })

  it('no Harness, and no view: the HANDOFF Node comes by itself', async () => {
    documents(away, 'the folder')
    await startApp()
    expect(handoffNodes()).toEqual([])
    renameSync(away, root)
    await vi.waitFor(() => expect(handoffNodes()).toHaveLength(1), WAIT)
    await vi.waitFor(() => expect(live).toEqual([root]), WAIT)
  })

  it('Full mode, a repository: the documents are those of main, and a merge is followed', async () => {
    harness('full')
    const origin = join(scratch, 'origin.git')
    const seed = join(scratch, 'seed')
    git(scratch, 'init', '-q', '--bare', origin)
    git(scratch, 'init', '-q', seed)
    git(seed, 'remote', 'add', 'origin', origin)
    const land = (name: string): void => {
      documents(seed, name)
      git(seed, 'add', '-A')
      git(seed, 'commit', '-qm', name)
      git(seed, 'push', '-q', 'origin', 'HEAD:main')
    }
    land('main')
    git(scratch, 'clone', '-q', origin, away)
    documents(away, 'the folder')
    await startApp()
    await call('docs.open', { projectId: PROJECT_ID })

    renameSync(away, root)
    await vi.waitFor(() => expect(titles(sent.at(-1))).toEqual(['First of main']), WAIT)
    land('main, merged')
    git(root, 'fetch', '-q', 'origin')
    await vi.waitFor(() => expect(titles(sent.at(-1))).toEqual(['First of main, merged']), WAIT)
  })

  it('Silent mode, only the Workflow folder is missing: its documents are read once it is there', async () => {
    project('silent')
    renameSync(away, root)
    renameSync(workflowFolder, join(scratch, 'later'))
    await startApp()
    expect(await call<DocsState>('docs.open', { projectId: PROJECT_ID })).toMatchObject({ readError: `the folder ${workflowFolder} is not there` })
    renameSync(join(scratch, 'later'), workflowFolder)
    await readAndFollowed('silent', 'the Workflow folder')
  })

  it.each([
    ['Full mode', 'full', true],
    ['Silent mode', 'silent', true],
    ['no Harness', 'full', false],
  ] as const)('%s, the folder comes after the documents were opened and before the workflow is first read: the documents come all the same', async (_case, mode, connected) => {
    if (connected) project(mode)
    else documents(away, 'the folder')
    await call('docs.open', { projectId: PROJECT_ID })
    renameSync(away, root)
    // No window opens anything again here: only the watcher's start tells.
    await watchWorkflow()
    await readAndFollowed(mode, nameOf(mode))
  })

  it('a view opened before the workflow watcher finds the folder tries again at once', async () => {
    project('full')
    expect((await call<DocsState>('docs.open', { projectId: PROJECT_ID })).readError).toBeDefined()
    renameSync(away, root)
    expect(titles(await call<DocsState>('docs.open', { projectId: PROJECT_ID }))).toEqual(['First of the folder'])
    expect(live).toEqual([root])
  })

  it('a Mind map asked for while the folder was gone comes with the documents', async () => {
    project('silent')
    write(workflowFolder, join('product', 't', 'mind-map.json'), JSON.stringify({ version: 1, nodes: [{ id: 'a', kind: 'idea', text: 'an idea', from: null }] }))
    await startApp()
    await call('docs.open', { projectId: PROJECT_ID })
    expect(await call('product.topic', { projectId: PROJECT_ID, name: 't' })).toMatchObject({ topic: null })
    renameSync(away, root)
    await vi.waitFor(() => expect(topics.at(-1)?.topic?.nodes.map((node) => node.text)).toEqual(['an idea']), WAIT)
  })

  it('a folder that is there from the start: the documents are opened once', async () => {
    project('full')
    renameSync(away, root)
    await call('docs.open', { projectId: PROJECT_ID })
    await startApp()
    await manyLooks()
    expect(made).toEqual([root])
  })
})

describe('the Project folder goes away and comes back', () => {
  /** Takes the folder away as a whole, a copy of it kept at `away`: Windows renames no folder that is watched. */
  async function takeAway(watcher: WorkflowWatcher, mode: Mode): Promise<void> {
    await watcher.idle()
    cpSync(root, away, { recursive: true })
    removeTestTree(root)
    // In Silent mode nothing of the Project folder is watched: a change of a Ticket asks for the read that finds it gone.
    if (mode === 'silent') write(workflowFolder, join('.scratch', 'demo', 'issues', '01-a.md'), '# 01 — A\n')
    await vi.waitFor(() => expect(watcher.current.error?.message).toBe(`Project folder not found: ${root}`), WAIT)
  }

  it.each(['full', 'silent'] as const)('%s mode: the documents are read again and followed by a new watch, the previous one closed', async (mode) => {
    project(mode)
    // Tickets on the disk, so the watcher sees the folder go.
    write(mode === 'silent' ? workflowFolder : away, join('.scratch', 'demo', 'spec.md'), '# Demo\n')
    renameSync(away, root)
    let reads = 0
    const watcher = await startApp({ run: () => ((reads += 1), Promise.resolve(EMPTY)) })
    await call('docs.open', { projectId: PROJECT_ID })
    await takeAway(watcher, mode)
    // What changed while the folder was away is read on the return.
    write(mode === 'silent' ? workflowFolder : away, join('docs', 'adr', '0001-first.md'), '# First, changed\n')
    const before = made.length
    renameSync(away, root)
    await vi.waitFor(() => expect(made.length).toBeGreaterThan(before), WAIT)
    await vi.waitFor(() => expect(titles(sent.at(-1))).toEqual(['First, changed']), WAIT)
    await manyLooks()
    expect(live).toEqual([docsFolder(mode)])
    const { version } = sent.at(-1)!.handoff!
    write(docsFolder(mode), 'HANDOFF.md', '# HANDOFF, edited\n')
    await vi.waitFor(() => expect(sent.at(-1)?.handoff?.version).not.toBe(version), WAIT)

    // Told once: the reads of the Tickets that follow open nothing anew.
    const settled = made.length
    reads = 0
    write(mode === 'silent' ? workflowFolder : root, join('.scratch', 'demo', 'spec.md'), '# Demo, edited\n')
    await vi.waitFor(() => expect(reads).toBeGreaterThan(0), WAIT)
    await watcher.idle()
    await manyLooks()
    expect(made).toHaveLength(settled)
  })
})

describe('nothing is left', () => {
  it('documents of a folder that is not there hold no watch and no timer', async () => {
    const { DocsHub, DocsWatcher } = await import('../../src/main/docs/watch')
    const hub = new DocsHub()
    const changes: unknown[] = []
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    try {
      const opened = await hub.open('p', root, { id: 1, send: () => undefined })
      expect(opened.readError).toBe(`the folder ${root} is not there`)
      expect((await hub.open('p', root, { id: 2, send: () => undefined }, 'Statut')).readError).toBe(opened.readError)
      // Another label reads nothing: not read is still not "no documents".
      const watcher = await DocsWatcher.start({ root, onChange: (docs) => changes.push(docs) })
      await watcher.relabel('Statut')
      expect([watcher.current.readError, changes]).toEqual([opened.readError, []])
      expect([live, vi.getTimerCount()]).toEqual([[], 0])
    } finally {
      vi.useRealTimers()
      await hub.closeAll()
    }
  })

  it('the last view closed its documents before the folder came: nothing is watched', async () => {
    project('full')
    const watcher = await watchWorkflow()
    await call('docs.open', { projectId: PROJECT_ID })
    expect(await call('docs.close', { projectId: PROJECT_ID })).toEqual({ closed: true })
    renameSync(away, root)
    await vi.waitFor(() => expect(watcher.current.error).toBeNull(), WAIT)
    await manyLooks()
    expect([made, docs.docsHub.projects]).toEqual([[], []])
  })

  it('the Project was removed before the folder came: nothing is watched', async () => {
    project('full')
    const watcher = await startApp()
    await vi.waitFor(() => expect(docs.docsHub.projects).toEqual([PROJECT_ID]), WAIT)
    projects.projectStore().remove(PROJECT_ID)
    renameSync(away, root)
    await vi.waitFor(() => expect(watcher.current.error).toBeNull(), WAIT)
    await manyLooks()
    expect([made, docs.docsHub.projects]).toEqual([[], []])
  })

  it('the documents are closed while they are being opened again: the new watch does not start', async () => {
    project('full')
    renameSync(away, root)
    await call('docs.open', { projectId: PROJECT_ID })
    const hold = docs.docsHub.hold.bind(docs.docsHub)
    let held = false
    vi.spyOn(docs.docsHub, 'hold').mockImplementation(async (projectId) => {
      const release = await hold(projectId)
      await docs.docsHub.close(PROJECT_ID, sender.id)
      held = true
      return release
    })
    workflow.projectFolderFound(root, 'back')
    await vi.waitFor(() => expect(held).toBe(true), WAIT)
    await manyLooks()
    expect([made, live, docs.docsHub.projects]).toEqual([[root], [], []])
  })
})
