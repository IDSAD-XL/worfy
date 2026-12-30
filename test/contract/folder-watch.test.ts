// How a Project is watched on a Mac (src/main/workflow/folder-watch.ts, worfy-polish ticket 590): by folders alone, with
// as many reads as chokidar's watch, one per file, asked for. Real folders, links and git; `epic-status` is a stand-in that
// lists the Tickets. What an unplugged disk does is in unplugged-disk.test.ts.
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs, { appendFileSync, mkdirSync, mkdtempSync, realpathSync, renameSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fullLayout } from '../../src/main/workflow/folder'
import { FolderWatch, refsFolderWatch, SETTLE_MS, ticketsFolderWatch } from '../../src/main/workflow/folder-watch'
import { RETRY_DELAY_MS } from '../../src/main/link-safe-watch'
import { ticketsIgnored, WorkflowWatcher, type WatchOptions } from '../../src/main/workflow/watch'
import type { NodeWatch } from '../../src/main/watch-gone'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { canLink, countFsCalls } from './counted-fs'

// The Epic view's module opens a PDF on a session of Electron; nothing here does.
vi.mock('electron', () => ({}))

const MAC = process.platform === 'darwin'
/** Whether a link to a file can be made: on Windows not by every user. */
const LINKS = process.platform !== 'win32' || canLink()
const WAIT = { timeout: ms(10_000), interval: 10 }
const pause = (time: number): Promise<void> => new Promise((done) => setTimeout(done, time))

let dir: string
let project: string
let scratch: string
const closers: (() => Promise<void> | void)[] = []

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-folder-watch-')))
  project = join(dir, 'project')
  scratch = join(project, '.scratch')
  mkdirSync(scratch, { recursive: true })
})

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
  vi.restoreAllMocks()
  removeTestTree(dir)
})

function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}
const ticket = (epic: string, num: number): string => join(scratch, epic, 'issues', `${String(num).padStart(2, '0')}-t.md`)

const git = (cwd: string, ...args: string[]): string => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
}

/** Starts a watcher of `project`; answers it, the reads of the Tickets, and the reads of the branches (each lists the worktrees once). */
async function start(options: Partial<WatchOptions> = {}): Promise<{ watcher: WorkflowWatcher; reads: () => number; lists: () => number }> {
  let reads = 0
  let lists = 0
  const watcher = await WorkflowWatcher.start({
    root: project,
    claudeHome: join(dir, 'claude-home'),
    env: () => Promise.resolve({}),
    layout: (root) => Promise.resolve(fullLayout(root)),
    run: () => ((reads += 1), Promise.resolve(JSON.stringify({ ref: 'checkout', epics: [], tickets: [] }))),
    git: (cwd, args) => ((lists += 1), Promise.resolve(git(cwd, ...args))),
    ticketsRootRetryMs: 100,
    onChange: () => undefined,
    ...options,
  })
  closers.push(() => watcher.close())
  return { watcher, reads: () => reads, lists: () => lists }
}

/**
 * A watch of the test's own. The answer resolves once the system has told this process of a file written after the call:
 * all the watches of a process share one stream on a Mac, so what changed before the call has been told too.
 */
function ears(): () => Promise<void> {
  const place = join(dir, 'ears')
  mkdirSync(place)
  const names = new Set<string>()
  const own = fs.watch(place, (_event, name) => void names.add(String(name)))
  closers.push(() => own.close())
  let last = 0
  return async () => {
    const from = last
    // Written until one is heard: what falls between two streams is lost.
    await vi.waitFor(() => {
      writeFileSync(join(place, String((last += 1))), 'x')
      expect([...names].some((name) => Number(name) > from)).toBe(true)
    }, { ...WAIT, interval: 100 })
    // What the watcher asks of a name before it says anything.
    await pause(50)
  }
}

/** Opens the overview of the Epic `demo`, read from the folder; answers how many changes it was told. */
async function openEpic(): Promise<() => number> {
  const { EpicWatches } = await import('../../src/main/ipc/epic')
  const layout = fullLayout(project)
  const model = { root: project, epics: [{ epic: 'demo', title: 'Demo', hasSpec: true, hasMap: false }], tickets: [], error: null, branchErrors: [] } as unknown as WorkflowModel
  const watches = new EpicWatches({ layout: () => Promise.resolve(layout), model: () => Promise.resolve(model), home: join(dir, 'home') }, 20)
  closers.push(() => watches.closeAll())
  let told = 0
  expect(await watches.watch(project, 'p1', 'demo', { id: 1, send: () => (told += 1) })).toBe(true)
  return () => told
}

/** Edits `path` until a change is told: the stream of a new watch starts a moment later. */
async function editIsTold(path: string, told: () => number): Promise<void> {
  // What was done before has been told.
  for (let count = -1; count !== told(); await pause(200)) count = told()
  const before = told()
  await vi.waitFor(() => {
    appendFileSync(path, 'y')
    expect(told(), path).toBeGreaterThan(before)
  }, { ...WAIT, interval: 200 })
}

describe.skipIf(!MAC)('the watch of a Project on a Mac', () => {
  it('holds folders and never a file, and no more of them with many Tickets and branches', async () => {
    git(project, 'init', '-q')
    git(project, 'commit', '-q', '--allow-empty', '-m', 'one')
    git(project, 'worktree', 'add', '-q', '-b', 'side', join(dir, 'side'))
    write(ticket('demo', 1), 'x')
    write(join(dir, 'elsewhere', 'linked.md'), 'x')
    symlinkSync(join(dir, 'elsewhere', 'linked.md'), ticket('demo', 2))
    const held = async (): Promise<string[]> => {
      const counted = countFsCalls()
      try {
        const { watcher } = await start()
        await watcher.idle()
        await watcher.close()
        return counted.calls.filter((call) => /^watch(File)? /u.test(call))
      } finally {
        counted.restore()
      }
    }
    const few = await held()
    expect(few.length).toBeGreaterThan(0)
    for (const call of few) expect(statSync(call.replace(/^watch /u, '')).isDirectory(), call).toBe(true)
    for (let epic = 1; epic <= 5; epic += 1) for (let num = 1; num <= 20; num += 1) write(ticket(`epic-${epic}`, num), 'x')
    for (let n = 1; n <= 20; n += 1) git(project, 'branch', `more/${n}`)
    expect((await held()).sort()).toEqual(few.sort())
  }, ms(30_000))

  // The same table for both: the watch of folders asks for no read chokidar did not ask for.
  it.each(['folders', 'chokidar'] as const)('one change of the Tickets is one read, and what epic-status does not read is none (%s)', async (kind) => {
    write(ticket('demo', 1), 'x')
    write(join(scratch, 'demo', 'spec.md'), 'x')
    write(join(scratch, 'run.log'), 'x')
    write(ticket('plain', 1), 'x')
    const linked = write(join(dir, 'elsewhere', 'linked.md'), 'x')
    symlinkSync(linked, ticket('demo', 2))
    const epic = join(dir, 'elsewhere', 'epic')
    write(join(epic, 'issues', '01-t.md'), 'x')
    symlinkSync(epic, join(scratch, 'linked'))
    const later = write(join(dir, 'elsewhere', 'later.md'), 'x')
    const last = write(join(dir, 'elsewhere', 'last.md'), 'x')
    const moved = join(dir, 'elsewhere', 'moved')
    mkdirSync(join(moved, 'issues'), { recursive: true })
    symlinkSync(last, join(moved, 'issues', '01-t.md'))
    const { watcher, reads } = await start({ ticketsWatch: kind, refsWatch: kind })
    await watcher.idle()
    const heard = ears()
    await heard()

    const steps: [string, number, () => unknown][] = [
      ['a Ticket edited', 1, () => appendFileSync(ticket('demo', 1), 'y')],
      ['a Ticket saved by a rename', 1, () => (writeFileSync(join(dir, 'tmp'), 'z'), renameSync(join(dir, 'tmp'), ticket('demo', 1)))],
      ['a new Ticket', 1, () => write(ticket('demo', 3), 'x')],
      ['a Ticket removed', 1, () => unlinkSync(ticket('demo', 3))],
      ['a spec edited', 1, () => appendFileSync(join(scratch, 'demo', 'spec.md'), 'y')],
      ['a new Epic', 1, () => write(ticket('next', 1), 'x')],
      ['an Epic removed', 1, () => removeTestTree(join(scratch, 'next'))],
      ['the file a Ticket links to', 1, () => appendFileSync(linked, 'y')],
      ['a Ticket in the folder an Epic links to', 1, () => appendFileSync(join(epic, 'issues', '01-t.md'), 'y')],
      ['a link to a file, made later in place of a Ticket', 1, () => symlinkSync(later, ticket('demo', 4))],
      ['the file it links to', 1, () => appendFileSync(later, 'y')],
      ['an Epic with a link in it, moved in whole', 1, () => renameSync(moved, join(scratch, 'moved'))],
      ['the file that one links to', 1, () => appendFileSync(last, 'y')],
      ['an Epic moved away whole, and a file of its name made at once', 1, () => (renameSync(join(scratch, 'plain'), join(dir, 'plain')), write(join(scratch, 'plain'), 'x'))],
      ['that file edited', 0, () => appendFileSync(join(scratch, 'plain'), 'y')],
      ['a log right under the Tickets root', 0, () => appendFileSync(join(scratch, 'run.log'), 'y')],
      ['a file made there', 0, () => write(join(scratch, 'new.log'), 'x')],
      ['and removed', 0, () => unlinkSync(join(scratch, 'new.log'))],
      ['the evidence of an Epic', 0, () => write(join(scratch, 'demo', 'evidence', '01.txt'), 'x')],
      ['a file beside the Tickets', 0, () => write(join(scratch, 'demo', 'issues', 'notes.txt'), 'x')],
      ['a source file of the Project', 0, () => write(join(project, 'src', 'a.ts'), 'x')],
    ]
    const seen: [string, number][] = []
    for (const [what, wanted, act] of steps) {
      const before = reads()
      act()
      await heard()
      if (wanted > 0) await vi.waitFor(() => expect(reads(), what).toBeGreaterThan(before), WAIT)
      await watcher.idle()
      seen.push([what, reads() - before])
    }
    expect(seen).toEqual(steps.map(([what, wanted]) => [what, wanted]))
  }, ms(60_000))

  it.each(['folders', 'chokidar'] as const)('a ref that moves and a worktree that comes, switches or goes are read, and other work of git is not (%s)', async (kind) => {
    git(project, 'init', '-q')
    git(project, 'commit', '-q', '--allow-empty', '-m', 'one')
    const { watcher, lists } = await start({ ticketsWatch: kind, refsWatch: kind })
    await watcher.idle()
    const heard = ears()
    await heard()

    const side = join(dir, 'side')
    const steps: [string, boolean, () => unknown][] = [
      ['a commit', true, () => git(project, 'commit', '-q', '--allow-empty', '-m', 'two')],
      ['a branch in a folder of its own', true, () => git(project, 'branch', 'demo/01')],
      ['a remote branch', true, () => git(project, 'update-ref', 'refs/remotes/origin/main', 'HEAD')],
      ['the first worktree', true, () => git(project, 'worktree', 'add', '-q', '-b', 'side', side)],
      ['another branch in it', true, () => git(side, 'switch', '-q', 'demo/01')],
      ['the refs packed', true, () => git(project, 'pack-refs', '--all')],
      ['a tag', false, () => git(project, 'tag', 'v1')],
      ['the index of the checkout', false, () => (write(join(project, 'a.txt'), 'x'), git(project, 'add', 'a.txt'))],
      ['the index of the worktree', false, () => (write(join(side, 'a.txt'), 'x'), git(side, 'add', 'a.txt'))],
      ['the last worktree removed', true, () => git(project, 'worktree', 'remove', '--force', side)],
      ['a worktree again', true, () => git(project, 'worktree', 'add', '-q', side, 'demo/01')],
      ['a commit after all that', true, () => git(project, 'commit', '-q', '--allow-empty', '-m', 'three')],
    ]
    const seen: [string, number][] = []
    for (const [what, wanted, act] of steps) {
      const before = lists()
      act()
      await heard()
      if (wanted) await vi.waitFor(() => expect(lists(), what).toBeGreaterThan(before), WAIT)
      await watcher.idle()
      seen.push([what, lists() - before])
    }
    expect(seen).toEqual(steps.map(([what, wanted]) => [what, wanted ? 1 : 0]))
  }, ms(60_000))

  it('an open Epic whose spec and material are links to files is watched by folders alone, and a change of those files is told', async () => {
    const [spec, note] = [write(join(project, 'docs', 'design.md'), '# Demo\n\n[note](../../docs/linked/note.md)\n'), write(join(project, 'docs', 'kept', 'note.md'), 'x')]
    mkdirSync(join(project, 'docs', 'linked'))
    symlinkSync(note, join(project, 'docs', 'linked', 'note.md'))
    write(ticket('demo', 1), 'x')
    symlinkSync(spec, join(scratch, 'demo', 'spec.md'))
    const counted = countFsCalls()
    let told: () => number
    try {
      told = await openEpic()
    } finally {
      counted.restore()
    }
    const held = counted.calls.filter((call) => /^watch(File)? /u.test(call)).map((call) => call.replace(/^watch /u, ''))
    expect(held).toContain(dirname(spec))
    expect(held).toContain(dirname(note))
    for (const path of held) expect(statSync(path).isDirectory(), path).toBe(true)
    for (const path of [note, spec]) await editIsTold(path, told)
  }, ms(30_000))

  it('an open Epic follows a linked file again once it is back, or is made after its link, with the next edit in the folder of the Epic', async () => {
    const [design, plan] = [write(join(project, 'docs', 'design.md'), 'x'), join(project, 'docs', 'plan.md')]
    write(ticket('demo', 1), 'x')
    const notes = write(join(scratch, 'demo', 'notes.md'), 'x')
    symlinkSync(design, join(scratch, 'demo', 'design.md'))
    symlinkSync(plan, join(scratch, 'demo', 'plan.md'))
    const told = await openEpic()
    await editIsTold(design, told)
    const before = told()
    unlinkSync(design)
    await vi.waitFor(() => expect(told()).toBeGreaterThan(before), WAIT)
    // The links are looked for again after that, and this one leads nowhere.
    await pause(300)
    writeFileSync(design, 'x')
    writeFileSync(plan, 'x')
    await editIsTold(notes, told)
    await pause(300)
    for (const path of [design, plan]) await editIsTold(path, told)
  }, ms(60_000))

  it('the Tickets root, the folder it is in and the Project folder: each removed is read at once', async () => {
    write(ticket('demo', 1), 'x')
    const { watcher, reads } = await start()
    await watcher.idle()
    const before = reads()
    removeTestTree(scratch)
    await vi.waitFor(() => expect(reads()).toBeGreaterThan(before), WAIT)
    write(ticket('demo', 1), 'x')
    await vi.waitFor(() => expect(reads()).toBeGreaterThan(before + 1), WAIT)
    await watcher.idle()
    // Its parts go with it: the system tells of the topmost folder alone.
    removeTestTree(project)
    await vi.waitFor(() => expect(watcher.current.error?.message).toBe(`Project folder not found: ${project}`), WAIT)
  })
})

/** fs.watch for all of worfy that tells nothing by itself: what happens is lost, unless the test says it of a watched folder. */
function deafWatches(): { open: () => string[]; say: (folder: string, name: string) => void } {
  const real = fs.watch
  const open = new Map<object, { path: string; listener: (event: string, name: string) => void }>()
  const deaf = (path: string, _options: unknown, listener: (event: string, name: string) => void) => {
    const handle = Object.assign(new EventEmitter(), { close: () => void open.delete(handle) })
    open.set(handle, { path, listener })
    return handle
  }
  fs.watch = deaf as unknown as typeof fs.watch
  syncBuiltinESMExports()
  closers.push(() => {
    fs.watch = real
    syncBuiltinESMExports()
  })
  return {
    open: () => [...open.values()].map(({ path }) => path).sort(),
    say: (folder, name) => {
      for (const { path, listener } of [...open.values()]) if (path === folder) listener('change', name)
    },
  }
}

// libuv makes the one event stream of the process anew whenever a watch of a folder starts or stops, and what falls
// between the two streams is told to nobody. So the look once a minute compares; its pace is a test's here.
describe('a change the system did not tell of, on every system', () => {
  const PACE = { ticketsWatch: 'folders', refsWatch: 'folders', folderLookMs: 20, debounceMs: 20 } as const

  type Step = [string, boolean, () => unknown]
  const onlyWithLinks = (steps: Step[]): Step[] => (LINKS ? steps : [])

  /** Runs `steps`: a change that is `wanted` is read, once; another one is not. Both hold for some more looks. */
  async function run(steps: readonly Step[], watcher: WorkflowWatcher, count: () => number): Promise<void> {
    const looks = vi.mocked(FolderWatch.prototype.stamps)
    const moreLooks = async (): Promise<void> => {
      const from = looks.mock.calls.length
      await vi.waitFor(() => expect(looks.mock.calls.length).toBeGreaterThan(from + 6), WAIT)
      await watcher.idle()
    }
    for (const [what, wanted, act] of steps) {
      await moreLooks()
      const before = count()
      act()
      if (wanted) {
        await vi.waitFor(() => expect(count(), what).toBeGreaterThan(before), WAIT)
        await moreLooks()
      }
      const after = count()
      await moreLooks()
      expect(count(), `${what}: read for nothing`).toBe(wanted ? after : before)
    }
  }

  it('a Ticket: the next look reads it, also behind a link; what epic-status does not read is no change', async () => {
    write(ticket('demo', 1), 'x')
    write(join(scratch, 'demo', 'spec.md'), 'x')
    const linked = write(join(dir, 'elsewhere', 'linked.md'), 'x')
    if (LINKS) symlinkSync(linked, ticket('demo', 2))
    const epic = join(dir, 'elsewhere', 'epic')
    write(join(epic, 'issues', '01-t.md'), 'x')
    symlinkSync(epic, join(scratch, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
    const later = write(join(dir, 'elsewhere', 'later.md'), 'x')
    /** Writes a Ticket's text of the same length, with the same time. */
    const sameLook = (path: string, text: string): string => (writeFileSync(path, text), utimesSync(path, 1_700_000_000, 1_700_000_000), path)
    sameLook(ticket('demo', 5), 'x')
    vi.spyOn(FolderWatch.prototype, 'stamps')
    const { say } = deafWatches()
    const { watcher, reads } = await start(PACE)
    await run([
      ['a Ticket edited', true, () => appendFileSync(ticket('demo', 1), 'y')],
      ['a Ticket saved by a rename, as long as before', true, () => (writeFileSync(join(dir, 'tmp'), 'zz'), renameSync(join(dir, 'tmp'), ticket('demo', 1)))],
      ['a new Ticket', true, () => write(ticket('demo', 3), 'x')],
      ['a Ticket removed', true, () => unlinkSync(ticket('demo', 3))],
      ['a Ticket replaced by a file as long and as old', true, () => renameSync(sameLook(join(dir, 'tmp'), 'y'), ticket('demo', 5))],
      ['a Ticket edited in place, as long and as old as before', true, () => sameLook(ticket('demo', 5), 'z')],
      ['a new Epic', true, () => write(ticket('next', 1), 'x')],
      ...onlyWithLinks([['the file a Ticket links to', true, () => appendFileSync(linked, 'y')]]),
      ['a Ticket in the folder an Epic links to', true, () => appendFileSync(join(epic, 'issues', '01-t.md'), 'y')],
      ...onlyWithLinks([
        ['a link to a file, made later', true, () => symlinkSync(later, ticket('demo', 4))],
        ['the file it links to', true, () => appendFileSync(later, 'y')],
      ]),
      ['a log right under the Tickets root', false, () => write(join(scratch, 'run.log'), 'x')],
      ['the evidence of an Epic', false, () => write(join(scratch, 'demo', 'evidence', '01.txt'), 'x')],
      ['a file beside the Tickets', false, () => write(join(scratch, 'demo', 'issues', 'notes.txt'), 'x')],
      ['the evidence of the Epic behind the link', false, () => write(join(epic, 'evidence', '01.txt'), 'x')],
      // One that was told is read for the event, and not once more by the look.
      ['a Ticket edited, and told', true, () => (appendFileSync(ticket('demo', 1), 'y'), say(scratch, join('demo', 'issues', '01-t.md')))],
    ], watcher, reads)
  }, ms(60_000))

  it('a branch and a worktree: the next look reads them, and a folder that came is watched; other work of git is no change', async () => {
    git(project, 'init', '-q')
    git(project, 'commit', '-q', '--allow-empty', '-m', 'one')
    git(project, 'branch', 'old')
    vi.spyOn(FolderWatch.prototype, 'stamps')
    const { open } = deafWatches()
    const { watcher, lists } = await start(PACE)
    const side = join(dir, 'side')
    await run([
      ['a commit', true, () => git(project, 'commit', '-q', '--allow-empty', '-m', 'two')],
      ['a branch in a folder of its own', true, () => git(project, 'branch', 'demo/01')],
      ['a remote branch', true, () => git(project, 'update-ref', 'refs/remotes/origin/main', 'HEAD')],
      ['the first worktree', true, () => git(project, 'worktree', 'add', '-q', '-b', 'side', side)],
      ['another branch in it', true, () => git(side, 'switch', '-q', 'demo/01')],
      ['the refs packed', true, () => git(project, 'pack-refs', '--all')],
      ['a packed branch removed', true, () => git(project, 'branch', '-D', 'old')],
      ['a tag', false, () => git(project, 'tag', 'v1')],
      ['a lock that stays', false, () => write(join(project, '.git', 'refs', 'heads', 'main.lock'), 'x')],
      ['the index of the worktree', false, () => (write(join(side, 'a.txt'), 'x'), git(side, 'add', 'a.txt'))],
    ], watcher, lists)
    expect(open()).toContain(join(project, '.git', 'worktrees'))
  }, ms(60_000))

  it('a Ticket or a branch that changes while a read runs is read at the next look: that read may not have it', async () => {
    write(ticket('demo', 1), 'x')
    deafWatches()
    let reads = 0
    await start({
      ...PACE,
      run: () => {
        if ((reads += 1) === 1) appendFileSync(ticket('demo', 1), 'y')
        return Promise.resolve(JSON.stringify({ ref: 'checkout', epics: [], tickets: [] }))
      },
    })
    await vi.waitFor(() => expect(reads).toBeGreaterThan(1), WAIT)
    git(project, 'init', '-q')
    git(project, 'commit', '-q', '--allow-empty', '-m', 'one')
    let lists = 0
    await start({
      ...PACE,
      git: (cwd, args) => {
        const answer = git(cwd, ...args)
        if ((lists += 1) === 1) git(project, 'branch', 'meanwhile')
        return Promise.resolve(answer)
      },
    })
    await vi.waitFor(() => expect(lists).toBeGreaterThan(1), WAIT)
  }, ms(30_000))
})

/** Watches the test speaks for: `say` is an event of the watch of a folder, `fail` its error. */
function stand(refuse: (path: string) => Error | null = () => null) {
  const open = new Map<string, { onEvent: Parameters<NodeWatch>[2]; onError: Parameters<NodeWatch>[3] }>()
  const watchPath: NodeWatch = (path, _recursive, onEvent, onError) => {
    const error = refuse(path)
    if (error !== null) throw error
    const mine = { onEvent, onError }
    open.set(path, mine)
    return { close: () => void (open.get(path) === mine && open.delete(path)) }
  }
  return { open, watchPath }
}

it('a look leaves file threads of the process to others, whatever it finds', async () => {
  for (let num = 1; num <= 40; num += 1) write(ticket(`epic-${num % 4}`, num), 'x')
  const common = join(project, '.git')
  for (let n = 1; n <= 40; n += 1) write(join(common, 'refs', 'heads', `b${n}`), 'x')
  const { watchPath } = stand()
  const watches = [ticketsFolderWatch(scratch, ticketsIgnored(scratch), watchPath), refsFolderWatch(common, project, watchPath)]
  closers.push(...watches.map((watch) => () => watch.end()))
  await Promise.all(watches.map((watch) => new Promise<void>((done) => watch.once('ready', () => done()))))
  const disk = fs.promises as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  let [now, most] = [0, 0]
  for (const name of ['lstat', 'stat', 'readdir']) {
    const real = disk[name]!
    closers.push(() => {
      disk[name] = real
      syncBuiltinESMExports()
    })
    disk[name] = (...args) => {
      most = Math.max(most, (now += 1))
      return real.apply(disk, args).finally(() => (now -= 1))
    }
  }
  syncBuiltinESMExports()
  for (const watch of watches) {
    most = 0
    expect((await watch.stamps()).split('\n').length).toBeGreaterThan(40)
    expect(most).toBeGreaterThan(0)
    // libuv has four of them.
    expect(most).toBeLessThan(4)
  }
})

describe('the watch of the Tickets root, on every system', () => {
  it('nothing is watched after the end, whenever it comes: not the folder the root is in either', async () => {
    const { open, watchPath } = stand()
    const ignored = ticketsIgnored(scratch)
    const early = ticketsFolderWatch(scratch, ignored, watchPath)
    await early.end()
    // The start that was under way goes on to its end.
    await pause(20)
    expect([...open.keys()]).toEqual([])
    const watch = ticketsFolderWatch(scratch, ignored, watchPath)
    await new Promise<void>((done) => watch.once('ready', () => done()))
    expect([...open.keys()].sort()).toEqual([project, scratch])
    await watch.end()
    expect([...open.keys()]).toEqual([])
  })
})

describe('the watch of the refs, on every system', () => {
  const common = (): string => join(project, '.git')
  const ready = async (watchPath: NodeWatch) => {
    mkdirSync(join(common(), 'refs', 'heads'), { recursive: true })
    const watch = refsFolderWatch(common(), project, watchPath)
    closers.push(() => watch.end())
    const said: string[] = []
    const errors: unknown[] = []
    watch.on('all', (_event, path) => said.push(path))
    watch.on('error', (error) => errors.push(error))
    await new Promise<void>((done) => watch.once('ready', () => done()))
    return { watch, said, errors }
  }

  it('an error of one watch is said once, all are made again after a pause, and what may have changed meanwhile is read', async () => {
    let full = false
    const { open, watchPath } = stand(() => (full ? Object.assign(new Error('EMFILE'), { code: 'EMFILE' }) : null))
    const { said, errors } = await ready(watchPath)
    expect([...open.keys()].sort()).toEqual([project, common(), join(common(), 'refs')])
    vi.useFakeTimers()
    try {
      full = true
      open.get(join(common(), 'refs'))!.onError(new Error('gone wrong'))
      expect([...open.keys()]).toEqual([])
      // Still refused: nothing more in the log.
      vi.advanceTimersByTime(RETRY_DELAY_MS * 3)
      expect(errors.map(String)).toEqual(['Error: gone wrong'])
      expect(said).toEqual([])
      full = false
      vi.advanceTimersByTime(RETRY_DELAY_MS)
      expect([...open.keys()].sort()).toEqual([project, common(), join(common(), 'refs')])
      expect(said).toEqual([common()])
      // It has held since: the next failure is a new one.
      open.get(common())!.onError(new Error('again'))
      expect(errors.map(String)).toEqual(['Error: gone wrong', 'Error: again'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('what the system tells before the watch is ready is of the time before it, and is dropped', async () => {
    const { open, watchPath } = stand()
    mkdirSync(join(common(), 'refs'), { recursive: true })
    const watch = refsFolderWatch(common(), project, watchPath)
    closers.push(() => watch.end())
    const said: string[] = []
    watch.on('all', (_event, path) => said.push(path))
    await pause(0)
    const refs = open.get(join(common(), 'refs'))!
    refs.onEvent(join('heads', 'main'), 'rename')
    await new Promise<void>((done) => watch.once('ready', () => done()))
    expect(said).toEqual([])
    refs.onEvent(join('heads', 'main'), 'rename')
    expect(said).toEqual([join(common(), 'refs', 'heads', 'main')])
  })

  it('a folder of refs that comes is told at once, and once more when its own watch hears', async () => {
    const { open, watchPath } = stand()
    const { said } = await ready(watchPath)
    const worktrees = join(common(), 'worktrees')
    mkdirSync(worktrees)
    vi.useFakeTimers()
    try {
      open.get(common())!.onEvent('worktrees', 'rename')
      expect([...open.keys()]).toContain(worktrees)
      expect(said).toEqual([worktrees])
      vi.advanceTimersByTime(SETTLE_MS)
      expect(said).toEqual([worktrees, worktrees])
    } finally {
      vi.useRealTimers()
    }
  })

  it('nothing is watched after the end, whenever it comes', async () => {
    const { open, watchPath } = stand()
    mkdirSync(join(common(), 'refs'), { recursive: true })
    const early = refsFolderWatch(common(), project, watchPath)
    await early.end()
    await pause(0)
    expect([...open.keys()]).toEqual([])
    const { watch, said } = await ready(watchPath)
    const held = open.get(join(common(), 'refs'))!
    held.onEvent(join('heads', 'main.lock'), 'rename')
    expect(said).toEqual([])
    held.onEvent(join('heads', 'main'), 'rename')
    expect(said).toEqual([join(common(), 'refs', 'heads', 'main')])
    await watch.end()
    expect([...open.keys()]).toEqual([])
    held.onEvent(join('heads', 'main'), 'rename')
    expect(said).toHaveLength(1)
  })
})
