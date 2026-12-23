// A Project folder that is not there when worfy starts (a disk mounted later), or that goes away and comes back
// while worfy runs (worfy-polish ticket 312): worfy comes to what it shows with the folder there from the start,
// without a restart. The scripts are the real ones of this repository's harness/bin, in a temporary Harness home
// with one registered Project; the repositories are real, in a temporary folder, with a bare `origin` on the disk.
// The folder comes by a rename: a folder that appears whole, as a mounted disk does.
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { FSWatcher } from 'chokidar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { docsTreeOf } from '../../src/main/docs/watch'
import { fullLayout, layoutFailure, readProjectLayout, type ProjectLayout } from '../../src/main/workflow/folder'
import { harnessScriptRunner, readResolvedProfile } from '../../src/main/workflow/profile'
import { TICKETS_ROOT_RETRY_MS, WorkflowWatcher, type WatchOptions } from '../../src/main/workflow/watch'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

// The real chokidar; how many watches of git refs (a list of paths) it was asked for.
const refWatches = vi.hoisted(() => ({ count: 0 }))
vi.mock('chokidar', async (original) => {
  const real = await original<typeof import('chokidar')>()
  return {
    ...real,
    watch: (...args: Parameters<typeof real.watch>) => {
      if (Array.isArray(args[0])) refWatches.count += 1
      return real.watch(...args)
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
  refWatches.count = 0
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

it('the looks for a folder that is gone keep one timer, no faster than those for a Tickets root, and close() leaves none', async () => {
  harness('silent')
  silentWorkflow()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    // The Workflow folder is there, so nothing but the Project folder is looked for.
    const layout: ProjectLayout = { ...fullLayout(root), mode: 'silent', workflowFolder, ticketsRoot: join(workflowFolder, '.scratch') }
    const watcher = await start({ layout: () => Promise.resolve(layout), ticketsRootRetryMs: TICKETS_ROOT_RETRY_MS, ticketsWatch: 'chokidar', watchTicketsRoot: stillWatch })
    expect(watcher.current.error?.message).toBe(`Project folder not found: ${root}`)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(TICKETS_ROOT_RETRY_MS - 1)
    expect(vi.getTimerCount()).toBe(1)
    await watcher.close()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

describe('no Harness', () => {
  /** A stand-in of epic-status with no Tickets, and the commits it was asked for. */
  function recorder(): { run: NonNullable<WatchOptions['run']>; refs: (string | null)[] } {
    const refs: (string | null)[] = []
    return { refs, run: (_cwd, ref) => (refs.push(ref), Promise.resolve(JSON.stringify({ ref: 'main', epics: [], tickets: [] }))) }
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
