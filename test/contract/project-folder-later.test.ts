// A Project folder that is not there when worfy starts (a disk mounted later), or that goes away and comes back
// while worfy runs (worfy-polish ticket 312): worfy comes to what it shows with the folder there from the start,
// without a restart. The scripts are the real ones of this repository's harness/bin, in a temporary Harness home
// with one registered Project; the repositories are real, in a temporary folder, with a bare `origin` on the disk.
// The folder comes by a rename: a folder that appears whole, as a mounted disk does.
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { docsTreeOf } from '../../src/main/docs/watch'
import { failedLayout, fullLayout, layoutFailure, readProjectLayout, type ProjectLayout } from '../../src/main/workflow/folder'
import { PLACE_TTL_MS } from '../../src/main/workflow/main-ref'
import { harnessScriptRunner, readResolvedProfile } from '../../src/main/workflow/profile'
import { epicStatusRunner, type EpicStatusRunner } from '../../src/main/workflow/reader'
import { PROJECT_FOLDER_LOOK_MS, TICKETS_ROOT_RETRY_MS, WorkflowHub, WorkflowWatcher, type WatchOptions } from '../../src/main/workflow/watch'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

// The real watches; how many of git refs were asked for: of chokidar (a list of paths), or on a Mac of folder-watch.ts.
// `still`: those report nothing and hold nothing, as when the folder went as a whole, and Windows renames the folder then.
const refWatches = vi.hoisted(() => ({ count: 0, still: false }))
vi.mock('chokidar', async (original) => {
  const real = await original<typeof import('chokidar')>()
  return {
    ...real,
    watch: (...args: Parameters<typeof real.watch>) => {
      if (Array.isArray(args[0])) {
        refWatches.count += 1
        if (refWatches.still) return stillWatch()
      }
      return real.watch(...args)
    },
  }
})
vi.mock('../../src/main/workflow/folder-watch', async (original) => {
  const real = await original<typeof import('../../src/main/workflow/folder-watch')>()
  return {
    ...real,
    refsFolderWatch: (...args: Parameters<typeof real.refsFolderWatch>) => {
      refWatches.count += 1
      if (!refWatches.still) return real.refsFolderWatch(...args)
      const still = new real.FolderWatch(() => undefined)
      still.begin(Promise.resolve())
      return still
    },
  }
})

const HARNESS = join(import.meta.dirname, '..', '..', 'harness')
/** The folders of harness/ the scripts need; their tests stay out of the copy. */
const PARTS = ['.claude-plugin', 'bin', 'hooks', 'lib', 'profiles']
/** A wait for a read of the real scripts: several node starts in a row. */
const WAIT = { timeout: ms(10_000), interval: 25 }

let dir: string
let claudeHome: string
let harnessHome: string
/** Where the Project folder is for worfy, and where it lies while it is not there. */
let root: string
let away: string
let workflowFolder: string
let env: NodeJS.ProcessEnv
const watchers: WorkflowWatcher[] = []

beforeEach(() => {
  Object.assign(refWatches, { count: 0, still: false })
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-folder-later-')))
  claudeHome = join(dir, 'claude-home')
  harnessHome = join(claudeHome, 'worfy-harness')
  root = join(dir, 'disk', 'project')
  away = join(dir, 'away')
  workflowFolder = join(dir, 'workflow')
  for (const path of [claudeHome, join(dir, 'home'), join(dir, 'disk')]) mkdirSync(path, { recursive: true })
  writeFileSync(join(dir, 'gitconfig'), '[user]\n\tname = t\n\temail = t@t\n[init]\n\tdefaultBranch = main\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n')
  // Nothing of the run's own homes, Harness or git reaches the scripts.
  const own = /^(?:GIT_|WORFY_|CLAUDE_|HARNESS_HOME$|EVAL_HARNESS_HOME$|ELECTRON_RUN_AS_NODE$)/iu
  env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !own.test(name))),
    HOME: join(dir, 'home'),
    USERPROFILE: join(dir, 'home'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'),
  }
  vi.stubEnv('WORFY_HARNESS_HOME', harnessHome)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
  await Promise.all(watchers.splice(0).map((watcher) => watcher.close()))
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(dir)
})

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env }).trim()

function write(at: string, rel: string, text: string): void {
  mkdirSync(dirname(join(at, rel)), { recursive: true })
  writeFileSync(join(at, rel), text)
}

const ticket = (status: string): string => ['# 01 — First', '', 'Type: task', `Status: ${status}`, 'Blocked by: —', '', '## Где в коде', '', '- `src/x.ts`', ''].join('\n')
const TICKET = join('.scratch', 'demo', 'issues', '01-first.md')

/** The Harness of this repository in the temporary home, with the Project at `root` registered in `mode`. */
function harness(mode: 'full' | 'silent'): void {
  for (const part of PARTS) cpSync(join(HARNESS, part), join(harnessHome, 'plugin', part), { recursive: true, filter: (from) => !/[\\/]tests$/u.test(from) })
  write(harnessHome, join('gate', 'config.json'), JSON.stringify({ repos: [{ key: 'demo', match: root, profile: 'demo' }] }))
  write(harnessHome, join('projects', 'demo', 'profile.json'), JSON.stringify({ schema: 2, name: 'demo', mode, workflow: { finish: 'pr-green-ci', ...(mode === 'silent' ? { folder: workflowFolder } : {}) } }))
}

/**
 * The Project folder at `away`, a clone behind its `origin`: main there says the Ticket is done, the folder still
 * says open. Answers a push to origin/main that sets the Ticket's status, fetched in `folder`.
 */
function repository(): (status: string, folder: string) => void {
  const origin = join(dir, 'origin.git')
  const seed = join(dir, 'seed')
  git(dir, 'init', '-q', '--bare', origin)
  git(dir, 'init', '-q', seed)
  git(seed, 'remote', 'add', 'origin', origin)
  const push = (status: string): void => {
    write(seed, TICKET, ticket(status))
    git(seed, 'add', '-A')
    git(seed, 'commit', '-qm', status)
    git(seed, 'push', '-q', 'origin', 'HEAD:main')
  }
  push('open')
  git(dir, 'clone', '-q', origin, away)
  const land = (status: string, folder: string): void => {
    push(status)
    git(folder, 'fetch', '-q', 'origin')
  }
  land('done 2026-12-01', away)
  return land
}

/** The Workflow folder of the Silent mode, on the Machine's own disk: it is there all the time. */
const silentWorkflow = (): void => write(workflowFolder, TICKET, ticket('claimed 2026-12-01'))

/** The Project folder of the Silent mode at `away`: no trace of the workflow in it. */
function silentRepository(): void {
  repository()
  removeTestTree(join(away, '.scratch'))
}

/** What epic-status prints for a Project with no Tickets. */
const EMPTY = JSON.stringify({ ref: 'main', epics: [], tickets: [] })

const asks: ProjectLayout[] = []
async function start(options: Partial<WatchOptions> = {}): Promise<WorkflowWatcher> {
  asks.length = 0
  const source = (): Promise<NodeJS.ProcessEnv> => Promise.resolve(env)
  const layout = async (at: string): Promise<ProjectLayout> => {
    const read = await readProjectLayout({ root: at, claudeHome, env, log: () => undefined })
    asks.push(read)
    return read
  }
  const watcher = await WorkflowWatcher.start({ root, claudeHome, env: source, layout, layoutRetryMs: 100, ticketsRootRetryMs: 50, debounceMs: 20, onChange: () => undefined, ...options })
  watchers.push(watcher)
  return watcher
}

/** A watch of the Tickets root that reports nothing and has no timer of its own on any system. */
function stillWatch(): FSWatcher {
  const still = Object.assign(new EventEmitter(), { close: () => Promise.resolve() })
  queueMicrotask(() => still.emit('ready'))
  return still as unknown as FSWatcher
}

/** `run`, and how many times it was started: each read of the Project's checkout starts it once. */
function counted(run: EpicStatusRunner): { run: EpicStatusRunner; count: () => number } {
  let count = 0
  return { run: (cwd, ref) => ((count += 1), run(cwd, ref)), count: () => count }
}

/** Time enough for many looks at the test's pace of 50 ms: what must not happen has had its chance. */
const manyLooks = (): Promise<void> => new Promise((done) => setTimeout(done, 800))

const stateOf = (model: WorkflowModel): string | undefined => model.tickets.find((each) => each.epic === 'demo' && each.num === 1)?.state
const shows = (watcher: WorkflowWatcher, state: string): Promise<void> => vi.waitFor(() => expect([watcher.current.error, stateOf(watcher.current)]).toEqual([null, state]), WAIT)

describe('the Project folder comes after worfy started', () => {
  it('Silent mode: the reason names the folder, then the Workflow folder is read as with the folder there from the start', async () => {
    harness('silent')
    silentWorkflow()
    silentRepository()
    const watcher = await start()
    expect(watcher.current.epics).toEqual([])
    expect.soft(watcher.current.error?.message).toBe(layoutFailure(asks[0]!))
    expect.soft(watcher.current.error?.message).toContain(`Project folder not found: ${root}`)

    renameSync(away, root)
    await shows(watcher, 'work')
    const late = watcher.current
    expect(asks.at(-1)).toMatchObject({ mode: 'silent', workflowFolder: realpathSync.native(workflowFolder), failed: false, reason: null })
    // The Workflow folder is watched from then on.
    write(workflowFolder, TICKET, ticket('done 2026-12-02'))
    await shows(watcher, 'done')
    write(workflowFolder, TICKET, ticket('claimed 2026-12-01'))
    await shows(watcher, 'work')
    expect((await start()).current).toEqual(late)
  })

  it('Full mode: the Tickets come from main, not from the folder, and the refs are watched', async () => {
    harness('full')
    const land = repository()
    const watcher = await start()
    expect.soft(watcher.current.error?.message).toContain(`Project folder not found: ${root}`)
    // The documents of the open Project are read meanwhile: git, not started without a folder, has said nothing of the
    // place of the Project in its repository, and none may be kept.
    expect(await docsTreeOf(root, asks[0]!)).toBeNull()

    renameSync(away, root)
    await shows(watcher, 'done')
    expect(asks.at(-1)).toMatchObject({ mode: 'full', failed: false, reason: null, finish: 'pr-green-ci' })
    const late = watcher.current
    expect(late.source?.ref).toBe('refs/remotes/origin/main')
    expect((await start()).current).toEqual(late)
    // A merge: only the refs move, no file of the checkout does.
    land('open', root)
    await shows(watcher, 'open')
  })
})

describe('the Project folder goes away and comes back while worfy runs', () => {
  /** Takes the folder away as a whole, a copy of it kept at `away`: Windows renames no folder that is watched. */
  const takeAway = async (watcher: WorkflowWatcher): Promise<void> => {
    await watcher.idle()
    cpSync(root, away, { recursive: true, verbatimSymlinks: true })
    removeTestTree(root)
    await vi.waitFor(() => expect(watcher.current.error?.message).toBe(`Project folder not found: ${root}`), WAIT)
  }

  it.each([
    ['the Tickets root in the folder', true],
    ['the Tickets root only in main', false],
  ])('Full mode, %s: main is read as it is on the return, and the refs are watched again', async (_case, inFolder) => {
    harness('full')
    const land = repository()
    if (!inFolder) removeTestTree(join(away, '.scratch'))
    renameSync(away, root)
    const watcher = await start()
    await shows(watcher, 'done')

    await takeAway(watcher)
    land('open', away)
    renameSync(away, root)
    await shows(watcher, 'open')
    await watcher.idle()
    land('done 2026-12-03', root)
    await shows(watcher, 'done')
    expect(asks).toHaveLength(1)
  })

  it('Full mode, the folder comes back by copying, `.git/refs` last: the refs are followed once git knows the repository, with no read in between', async () => {
    harness('full')
    const land = repository()
    renameSync(away, root)
    const { run, count } = counted(epicStatusRunner(claudeHome, () => Promise.resolve(env)))
    // A pace no other timer has, to tell the pauses between the asks by.
    const watcher = await start({ run, ticketsRootRetryMs: 37 })
    await shows(watcher, 'done')
    await takeAway(watcher)
    const timers = vi.spyOn(globalThis, 'setTimeout')
    // The place of the Project in its repository is no longer kept from before: over a minute has passed.
    const now = Date.now
    vi.spyOn(Date, 'now').mockImplementation(() => now() + 2 * PLACE_TTL_MS)
    const refs = join(dir, 'refs')
    renameSync(join(away, '.git', 'refs'), refs)
    renameSync(away, root)
    // git: not a repository. The folder's own files are read.
    await shows(watcher, 'open')
    await manyLooks()
    await watcher.idle()
    const settled = count()
    await manyLooks()
    await watcher.idle()
    expect(count()).toBe(settled)
    // git is asked again after a pause twice as long each time.
    const pauses = timers.mock.calls.map(([, wait]) => wait)
    expect([74, 148, 296].map((pause) => pauses.filter((wait) => wait === pause).length)).toEqual([1, 1, 1])

    renameSync(refs, join(root, '.git', 'refs'))
    await shows(watcher, 'done')
    await watcher.idle()
    land('open', root)
    await shows(watcher, 'open')
  })

  /** How many waits of each length were set, by the pace no other timer has (37 ms): 74 is the first pause after the look itself. */
  const pausesOf = (timers: { mock: { calls: unknown[][] } }) => (pause: number): number => timers.mock.calls.filter(([, wait]) => wait === pause).length

  it('a repository that came back in pieces goes away once more, and comes back in pieces again: the pauses start from the shortest, and the ask of the first return is dropped', async () => {
    harness('full')
    repository()
    renameSync(away, root)
    const watcher = await start({ ticketsRootRetryMs: 37 })
    await shows(watcher, 'done')
    await takeAway(watcher)
    const pauses = pausesOf(vi.spyOn(globalThis, 'setTimeout'))
    removeTestTree(join(away, '.git', 'refs'))
    renameSync(away, root)
    await vi.waitFor(() => expect(pauses(592)).toBe(1), WAIT)
    // Gone while the ask of 592 ms is still to come.
    await takeAway(watcher)
    renameSync(away, root)
    await vi.waitFor(() => expect(pauses(592)).toBe(2), WAIT)
    expect([74, 148, 296].map(pauses)).toEqual([2, 2, 2])
  })

  it('a repository found after some asks is swapped for one not whole yet, with the folder there all the time: the pauses start from the shortest', async () => {
    harness('full')
    repository()
    renameSync(away, root)
    const watcher = await start({ ticketsRootRetryMs: 37 })
    await shows(watcher, 'done')
    await takeAway(watcher)
    const pauses = pausesOf(vi.spyOn(globalThis, 'setTimeout'))
    const refs = join(dir, 'refs')
    renameSync(join(away, '.git', 'refs'), refs)
    renameSync(away, root)
    await vi.waitFor(() => expect(pauses(592)).toBe(1), WAIT)
    renameSync(refs, join(root, '.git', 'refs'))
    await shows(watcher, 'done')
    await watcher.idle()

    // The git folder is a new one that git does not know as a repository: the folder of the Project never went away.
    cpSync(join(root, '.git'), join(dir, 'other.git'), { recursive: true })
    removeTestTree(join(dir, 'other.git', 'refs'))
    removeTestTree(join(root, '.git'))
    renameSync(join(dir, 'other.git'), join(root, '.git'))
    await vi.waitFor(() => expect(pauses(592)).toBe(2), WAIT)
    expect([74, 148, 296].map(pauses)).toEqual([2, 2, 2])
  })

  it('close() while a repository that came back in pieces is asked for: the next ask is dropped', async () => {
    harness('full')
    repository()
    renameSync(away, root)
    const watcher = await start({ ticketsRootRetryMs: 37 })
    await shows(watcher, 'done')
    await takeAway(watcher)
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const cleared = vi.spyOn(globalThis, 'clearTimeout')
    removeTestTree(join(away, '.git', 'refs'))
    renameSync(away, root)
    const last = (): unknown => timers.mock.results[timers.mock.calls.findIndex(([, wait]) => wait === 592)]?.value
    await vi.waitFor(() => expect(last()).toBeDefined(), WAIT)
    await watcher.close()
    expect(cleared.mock.calls.map(([timer]) => timer)).toContain(last())
  })

  it('Silent mode: the Workflow folder stayed, and the Project is read again on the return with nothing changed in it', async () => {
    harness('silent')
    silentWorkflow()
    silentRepository()
    renameSync(away, root)
    const watcher = await start()
    await shows(watcher, 'work')
    await watcher.idle()
    cpSync(root, away, { recursive: true, verbatimSymlinks: true })
    removeTestTree(root)
    // Nothing of the Project folder is watched: the read of a changed Ticket finds the folder gone.
    write(workflowFolder, TICKET, ticket('done 2026-12-02'))
    await vi.waitFor(() => expect(watcher.current.error?.message).toBe(`Project folder not found: ${root}`), WAIT)
    renameSync(away, root)
    await shows(watcher, 'done')
    expect(asks).toHaveLength(1)
  })

  it('the repository is another one at the same path before any read saw it gone: its refs are watched', async () => {
    harness('full')
    const land = repository()
    cpSync(away, root, { recursive: true, verbatimSymlinks: true })
    // No event of the swap reaches the watcher: the next read, asked for by the change of a Ticket file, finds it.
    const watcher = await start({ debounceMs: 1500, maxWaitMs: 1500 })
    await shows(watcher, 'done')
    const before = refWatches.count
    removeTestTree(join(root, '.git'))
    renameSync(join(away, '.git'), join(root, '.git'))
    write(root, TICKET, ticket('open'))
    // Looked at by itself: on macOS the old watch may go on by the path, elsewhere it holds the removed folder.
    await vi.waitFor(() => expect(refWatches.count).toBeGreaterThan(before), WAIT)
    await watcher.idle()
    expect(watcher.current.error).toBeNull()
    land('open', root)
    await shows(watcher, 'open')
  })
})

// The folder moved as a whole: the system says nothing of it (worfy-polish ticket 580).
describe('the Project folder goes, and no event tells', () => {
  const GONE = (): string => `Project folder not found: ${root}`
  /** Options of a watcher whose watches made before `speak` report nothing; those made after it are the real ones. */
  function silent(): { options: Partial<WatchOptions>; speak: () => void } {
    refWatches.still = true
    return {
      options: {
        folderLookMs: 40,
        ticketsWatch: 'chokidar',
        watchTicketsRoot: (path, ignored) => (refWatches.still ? stillWatch() : watch(path, { ignoreInitial: true, ignored })),
      },
      speak: () => void (refWatches.still = false),
    }
  }
  const saysGone = (watcher: WorkflowWatcher): Promise<void> => vi.waitFor(() => expect(watcher.current.error?.message).toBe(GONE()), WAIT)

  it('Full mode, read from main: the folder is named as gone; back, main is read and its refs are watched again', async () => {
    harness('full')
    const land = repository()
    renameSync(away, root)
    const { options, speak } = silent()
    const changes: (string | null | undefined)[] = []
    const watcher = await start({ ...options, onChange: () => changes.push(watcher.current.error?.message ?? null) })
    await shows(watcher, 'done')
    await watcher.idle()
    renameSync(root, away)
    await saysGone(watcher)
    await vi.waitFor(() => expect(changes).toContain(GONE()), WAIT)

    speak()
    renameSync(away, root)
    await shows(watcher, 'done')
    await watcher.idle()
    land('open', root)
    await shows(watcher, 'open')
    expect(asks).toHaveLength(1)
  })

  it('Full mode, read from the folder: back, its Ticket files are watched again', async () => {
    harness('full')
    write(root, TICKET, ticket('claimed 2026-12-01'))
    const { options, speak } = silent()
    const watcher = await start(options)
    await shows(watcher, 'work')
    renameSync(root, away)
    await saysGone(watcher)

    speak()
    renameSync(away, root)
    await shows(watcher, 'work')
    await watcher.idle()
    write(root, TICKET, ticket('done 2026-12-02'))
    await shows(watcher, 'done')
  })

  it('Silent mode: the Workflow folder stays, the Project folder is named as gone, and the Tickets are back with it', async () => {
    harness('silent')
    silentWorkflow()
    silentRepository()
    renameSync(away, root)
    const watcher = await start({ folderLookMs: 40 })
    await shows(watcher, 'work')
    await watcher.idle()
    renameSync(root, away)
    await saysGone(watcher)
    renameSync(away, root)
    await shows(watcher, 'work')
  })

  it('Silent mode: the Workflow folder goes with the disk it is on, the Project folder stays; back, it is read and watched again', async () => {
    harness('silent')
    silentWorkflow()
    silentRepository()
    renameSync(away, root)
    const { options, speak } = silent()
    const watcher = await start(options)
    await shows(watcher, 'work')
    await watcher.idle()
    const unplugged = join(dir, 'unplugged')
    renameSync(workflowFolder, unplugged)
    await vi.waitFor(() => expect(stateOf(watcher.current)).toBeUndefined(), WAIT)
    // docs/features/workflow.md says so: no Epics, and no reason given.
    expect(watcher.current).toMatchObject({ epics: [], tickets: [], error: null })
    write(unplugged, TICKET, ticket('done 2026-12-02'))
    speak()
    renameSync(unplugged, workflowFolder)
    await shows(watcher, 'done')
    await watcher.idle()
    write(workflowFolder, TICKET, ticket('claimed 2026-12-02'))
    await shows(watcher, 'work')
  })

  it('Silent mode: a Workflow folder that goes before the second look is noticed by it', async () => {
    harness('silent')
    silentWorkflow()
    silentRepository()
    renameSync(away, root)
    // A pace no other timer has, and too long to come by itself: the test makes the look.
    const pace = ms(600_000) + 1
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const looks = () => timers.mock.calls.filter(([, wait]) => wait === pace)
    const watcher = await start({ ...silent().options, folderLookMs: pace })
    await shows(watcher, 'work')
    await vi.waitFor(() => expect(looks()).toHaveLength(1), WAIT)
    await watcher.idle()
    renameSync(workflowFolder, join(dir, 'unplugged'))
    ;(looks()[0]![0] as () => void)()
    await vi.waitFor(() => expect(stateOf(watcher.current)).toBeUndefined(), WAIT)
  })

  it('another folder at the same path between two looks: the refs of the new one are watched', async () => {
    harness('full')
    const land = repository()
    cpSync(away, root, { recursive: true, verbatimSymlinks: true })
    const { options, speak } = silent()
    const watcher = await start(options)
    await shows(watcher, 'done')
    await watcher.idle()
    speak()
    renameSync(root, join(dir, 'old'))
    renameSync(away, root)
    await vi.waitFor(() => expect(refWatches.count).toBeGreaterThan(1), WAIT)
    await watcher.idle()
    land('open', root)
    await shows(watcher, 'open')
  })

  it('no disk at the start: the Project is read at the look that finds the folder, not at the next ask of the Profile minutes later', async () => {
    harness('full')
    repository()
    const watcher = await start({ folderLookMs: 40, layoutRetryMs: ms(600_000) })
    expect(watcher.current.error?.message).toContain(GONE())
    // No ask while the folder is away.
    await manyLooks()
    expect(asks).toHaveLength(1)
    renameSync(away, root)
    await shows(watcher, 'done')
    expect(asks).toHaveLength(2)
  })

  it('a folder that stays costs a look and no read, and close() leaves no timer', async () => {
    harness('full')
    repository()
    renameSync(away, root)
    const { run, count } = counted(epicStatusRunner(claudeHome, () => Promise.resolve(env)))
    // A pace no other timer has.
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const cleared = vi.spyOn(globalThis, 'clearTimeout')
    const looks = (): unknown[] => timers.mock.results.filter((_, at) => timers.mock.calls[at]![1] === 41).map((result) => result.value as unknown)
    const watcher = await start({ ...silent().options, folderLookMs: 41, run })
    await watcher.idle()
    const [reads, before] = [count(), looks().length]
    await vi.waitFor(() => expect(looks().length).toBeGreaterThan(before + 5), WAIT)
    expect(count()).toBe(reads)
    await watcher.close()
    const last = looks().length
    expect(cleared.mock.calls.map(([timer]) => timer as unknown)).toContain(looks().at(-1))
    await manyLooks()
    expect(looks()).toHaveLength(last)
  })

  it('close() while a look is under way: no look comes after it', async () => {
    write(root, TICKET, ticket('open'))
    // A pace no other timer has, and too long to come by itself.
    const pace = ms(600_000) + 1
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const looks = () => timers.mock.calls.filter(([, wait]) => wait === pace)
    const watcher = await start({ ...silent().options, folderLookMs: pace, run: () => Promise.resolve(EMPTY) })
    await vi.waitFor(() => expect(looks()).toHaveLength(1), WAIT)
    // The look asks the system; the close comes before its answer.
    ;(looks()[0]![0] as () => void)()
    await watcher.close()
    await manyLooks()
    expect(looks()).toHaveLength(1)
  })

  it('a layout that failed is not asked again when the folder goes, only when it comes', async () => {
    mkdirSync(root)
    let asked = 0
    const layout = (at: string): Promise<ProjectLayout> => ((asked += 1), Promise.resolve(failedLayout(at, 'no answer')))
    await start({ layout, folderLookMs: 40, layoutRetryMs: ms(600_000) })
    await manyLooks()
    expect(asked).toBe(1)
    renameSync(root, away)
    await manyLooks()
    expect(asked).toBe(1)
    renameSync(away, root)
    await vi.waitFor(() => expect(asked).toBe(2), WAIT)
  })

  it('the hub has the folder of each open Project looked at once a minute', async () => {
    write(root, TICKET, ticket('open'))
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const hub = new WorkflowHub({ claudeHome, env: () => Promise.resolve(env), layout: () => Promise.resolve(fullLayout(root)), run: () => Promise.resolve(EMPTY) })
    try {
      await hub.open(root, { id: 1, send: () => undefined })
      await vi.waitFor(() => expect(timers.mock.calls.filter(([, wait]) => wait === PROJECT_FOLDER_LOOK_MS)).toHaveLength(1), WAIT)
      expect(PROJECT_FOLDER_LOOK_MS).toBe(60_000)
    } finally {
      await hub.closeAll()
    }
  })
})

describe('timers and reads', () => {
  const SILENT_LAYOUT = (): ProjectLayout => ({ ...fullLayout(root), mode: 'silent', workflowFolder, ticketsRoot: join(workflowFolder, '.scratch') })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('the looks for a folder that is gone keep one timer through more reads, and close() leaves none', async () => {
    silentWorkflow()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    // The Workflow folder is there, so nothing but the Project folder is looked for.
    let tickets: FSWatcher | null = null
    const watcher = await start({ layout: () => Promise.resolve(SILENT_LAYOUT()), ticketsRootRetryMs: TICKETS_ROOT_RETRY_MS, ticketsWatch: 'chokidar', watchTicketsRoot: () => (tickets = stillWatch()) })
    expect(watcher.current.error?.message).toBe(`Project folder not found: ${root}`)
    expect(vi.getTimerCount()).toBe(1)
    for (let read = 0; read < 3; read += 1) {
      const before = watcher.current
      ;(tickets as unknown as EventEmitter).emit('all', 'change', join(workflowFolder, TICKET))
      await vi.advanceTimersByTimeAsync(20)
      await watcher.idle()
      // Another model: the Project was read once more.
      expect(watcher.current).not.toBe(before)
      expect(vi.getTimerCount()).toBe(1)
    }
    await watcher.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a folder that is no repository has no timer', async () => {
    write(root, TICKET, ticket('open'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const run = (): Promise<string> => Promise.resolve(EMPTY)
    const watcher = await start({ run, ticketsWatch: 'chokidar', watchTicketsRoot: stillWatch })
    expect(watcher.current.error).toBeNull()
    expect([refWatches.count, vi.getTimerCount()]).toEqual([0, 0])
  })

  // git is started with worfy's own PATH: with none on it the start fails as it does in a folder that is not there.
  it.each([
    ['the folder there from the start', false],
    ['the folder comes later', true],
  ])('git does not start, %s: the Project is read, and not again and again', async (_case, later) => {
    repository()
    if (!later) renameSync(away, root)
    vi.stubEnv('PATH', join(dir, 'home'))
    const { run, count } = counted(() => Promise.resolve(EMPTY))
    const watcher = await start({ run })
    if (later) renameSync(away, root)
    await vi.waitFor(() => expect([watcher.current.error, count() > 0]).toEqual([null, true]), WAIT)
    // The return of the folder may ask for a read of its own beside that of the Tickets root.
    await manyLooks()
    await watcher.idle()
    const settled = count()
    expect(settled).toBeLessThanOrEqual(later ? 3 : 1)
    await manyLooks()
    await watcher.idle()
    expect(count()).toBe(settled)
    expect(refWatches.count).toBe(0)
  })
})

describe('no Harness', () => {
  /** A stand-in of epic-status with no Tickets, and the commits it was asked for. */
  function recorder(): { run: NonNullable<WatchOptions['run']>; refs: (string | null)[] } {
    const refs: (string | null)[] = []
    return { refs, run: (_cwd, ref) => (refs.push(ref), Promise.resolve(EMPTY)) }
  }

  it('Full mode at once, whether the folder is there or not, and the Harness is not asked again', async () => {
    const land = repository()
    const { refs, run } = recorder()
    const watcher = await start({ run })
    const none = { ok: false, miss: 'none', reason: `there is no profile script at ${join(claudeHome, 'bin', 'profile')}` }
    expect(await readResolvedProfile({ root, claudeHome, env })).toEqual(none)
    expect(asks).toEqual([expect.objectContaining({ mode: 'full', failed: false, reason: none.reason })])
    expect(watcher.current.error?.message).toBe(`Project folder not found: ${root}`)

    renameSync(away, root)
    await vi.waitFor(() => expect([watcher.current.error, refs.at(-1)]).toEqual([null, git(root, 'rev-parse', 'origin/main')]), WAIT)
    await watcher.idle()
    // The refs are watched, though git could not name them at the start.
    land('open', root)
    await vi.waitFor(() => expect(refs.at(-1)).toBe(git(root, 'rev-parse', 'origin/main')), WAIT)
    expect(asks).toHaveLength(1)
    expect(await readResolvedProfile({ root, claudeHome, env })).toEqual(none)
  })

  it('right after git was asked for the refs and before the first read: the refs are watched all the same', async () => {
    const land = repository()
    const { refs, run } = recorder()
    // The watch of the Tickets root is made in the same turn as git is started in the missing folder.
    const watchTicketsRoot = (): FSWatcher => {
      queueMicrotask(() => renameSync(away, root))
      return stillWatch()
    }
    const watcher = await start({ run, ticketsWatch: 'chokidar', watchTicketsRoot })
    expect(watcher.current.error).toBeNull()
    await vi.waitFor(() => expect(refWatches.count).toBe(1), WAIT)
    await watcher.idle()
    land('open', root)
    await vi.waitFor(() => expect(refs.at(-1)).toBe(git(root, 'rev-parse', 'origin/main')), WAIT)
  })
})

describe('a Harness script started in a folder that is not there', () => {
  // The system's code is no answer: ENOENT, as for a missing program, or ENOTDIR (a file in the folder's place), which
  // node throws from execFile itself; Windows may give either.
  it.each([
    ['nothing at the path', () => undefined],
    ['a file at the path', () => writeFileSync(root, '')],
  ])('%s: the runner names the folder, and the Profile read is a failed one, not "no Profile"', async (_case, make) => {
    harness('full')
    make()
    const reason = `Project folder not found: ${root}`
    for (const name of ['profile', 'ticket'] as const) await expect(harnessScriptRunner(claudeHome, env, name)(root, [])).rejects.toMatchObject({ code: 'NO_FOLDER', message: reason })
    expect(await readResolvedProfile({ root, claudeHome, env })).toEqual({ ok: false, miss: 'failed', reason, environment: false })
  })

  it('an ENOENT of the system with the folder there — the interpreter of an older script is not there — is a failed call, not "no script"', async () => {
    harness('full')
    mkdirSync(root)
    const script = join(harnessHome, 'plugin', 'bin', 'profile')
    writeFileSync(script, `#!${join(dir, 'no-such-shell')}\n`)
    chmodSync(script, 0o755)
    const read = await readResolvedProfile({ root, claudeHome, env })
    expect(read).toMatchObject({ ok: false, miss: 'failed', environment: false })
    // Windows starts no such script at all, and worfy says so before it tries.
    expect(read.ok ? '' : read.reason).toMatch(process.platform === 'win32' ? /is not a Node script/u : /could not be run: .*ENOENT/u)
  })

  it('the folder goes away between `profile` and `ticket root`: the layout failed, and no Tickets root is guessed', async () => {
    harness('full')
    repository()
    renameSync(away, root)
    const profile = harnessScriptRunner(claudeHome, env, 'profile')
    const run: typeof profile = async (cwd, args) => {
      const answer = await profile(cwd, args)
      removeTestTree(root)
      return answer
    }
    expect(await readProjectLayout({ root, claudeHome, env, run, log: () => undefined })).toMatchObject({ failed: true, reason: `Project folder not found: ${root}` })
  })
})
