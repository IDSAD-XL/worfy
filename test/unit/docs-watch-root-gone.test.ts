// DocsWatcher and a root that is removed (worfy-windows ticket 27). On Windows fs.watch of a folder
// that is removed neither closes nor fails: it sends an endless run of events that name the folder
// itself by its `\\?\` path. Here the watch of the system is a stand-in that the test drives, and
// the rule for a full path is path.win32's, so every case runs on any system; the documents are
// read from a real folder.
import { mkdirSync, mkdtempSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocsWatcher, errorEndsWatch, ROOT_RETRY_MS, SETTLE_READS_MS, SKIPPED_FOLDERS, watchRootFolders, type Docs, type DocsTreeSource, type DocsWatchOptions, type TopEntry, type WatchRoot } from '../../src/main/docs/watch'
import type { NodeWatch, WatchEvent } from '../../src/main/watch-gone'
import type { RepoTree } from '../../src/main/workflow/main-ref'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

/** The time between two looks for the root, in these tests. */
const RETRY = 10
/** The reads after the start of a watch, in the tests that wait past them (pastStartReads): none of them checks those reads (the last describe does). */
const SETTLE: readonly number[] = [10]
/** The name Windows gives in the events of a watched folder that is gone. */
const ITSELF = '\\\\?\\C:\\p\\repo'

let dir: string
let root: string
const watchers: DocsWatcher[] = []

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-docs-root-gone-')))
  root = join(dir, 'repo')
  mkdirSync(root)
  writeFileSync(join(root, 'HANDOFF.md'), '# handoff\n')
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await Promise.all(watchers.splice(0).map((watcher) => watcher.close()))
  removeTestTree(dir)
})

interface Stand {
  watch: WatchRoot
  /** The watches made so far; `closed` once the watcher closed it. */
  made: { closed: boolean; event: (filename: string | null) => void; fail: (error: unknown) => void }[]
  /** Makes the next call of `watch` throw, as fs.watch does for a folder that is not there. */
  refuseNext: () => void
  /** Makes the next `times` calls of `watch` throw with `code` (0: no more refusals); `refused` counts them. */
  refuse: (code: string, times: number) => void
  refused: () => number
}

function stand(): Stand {
  const made: Stand['made'] = []
  let left = 0
  let code = 'ENOENT'
  let refused = 0
  return {
    made,
    refuseNext: () => {
      code = 'ENOENT'
      left = 1
    },
    refuse: (what, times) => {
      code = what
      left = times
    },
    refused: () => refused,
    watch: (_root, onEvent, onError) => {
      if (left > 0) {
        left -= 1
        refused += 1
        throw Object.assign(new Error(`${code}: watch`), { code })
      }
      const one = { closed: false, event: onEvent, fail: onError }
      made.push(one)
      return { close: () => void (one.closed = true) }
    },
  }
}

interface Started {
  watcher: DocsWatcher
  changes: Docs[]
  /** What rootThere answers; the test changes it. */
  there: { now: boolean; asked: number }
}

/** `extra` overrides the options; the stand-in watch dies at an error, as on macOS and Windows. */
async function start(model: Stand, extra: Partial<DocsWatchOptions> = {}): Promise<Started> {
  const changes: Docs[] = []
  const there = { now: true, asked: 0 }
  const watcher = await DocsWatcher.start({
    root,
    debounceMs: 0,
    onChange: (docs) => changes.push(docs),
    watch: model.watch,
    isAbsolute: win32.isAbsolute,
    rootThere: async () => {
      there.asked += 1
      return there.now
    },
    retryMs: RETRY,
    errorEnds: true,
    ...extra,
  })
  watchers.push(watcher)
  return { watcher, changes, there }
}

const gone = (): string => `[docs] the folder ${root} is gone: its documents are not watched until it is back`
const until = (done: () => void): Promise<void> => vi.waitFor(done, { timeout: ms(3000), interval: 5 })
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
/**
 * Past the reads that follow the start of a watch: a read after this comes from an event. The timers of those reads
 * have fired after the pause, but the last read may still run, and a file written under it reads as changed.
 * relabel reads once more and resolves after that read, which comes after the one in progress.
 */
const pastStartReads = async (watcher: DocsWatcher): Promise<void> => {
  await pause(Math.max(...SETTLE))
  await watcher.relabel('past the start reads')
}
/** A wait on the real clock, also while the test has faked it: a look at the folder answers from the thread pool. */
const realTimeout = globalThis.setTimeout
const settled = (ms = 50): Promise<void> => new Promise((resolve) => realTimeout(resolve, ms))

describe('DocsWatcher and a root that is removed', () => {
  it('closes its watch at the first event that names the folder itself, says so once, and reports the documents as they are then', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const model = stand()
    const { watcher, changes, there } = await start(model)
    expect(watcher.current.handoff).not.toBeNull()
    expect(model.made).toHaveLength(1)

    // The folder goes, and Windows sends the run of events.
    removeTestTree(root)
    there.now = false
    for (let times = 0; times < 50; times++) model.made[0]!.event(ITSELF)
    expect(model.made[0]!.closed).toBe(true)
    await until(() => expect(changes).toEqual([{ handoff: null, adrs: [] }]))
    expect(warn.mock.calls).toEqual([[gone()]])
    // No second watch while the folder is not there: it is looked for again after the first answer.
    await until(() => expect(there.asked).toBeGreaterThan(1))
    expect(model.made).toHaveLength(1)
  })

  it('watches the root again when it is a folder again, and reads it: the documents come back, a later change is followed, and a second loss is met like the first', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const model = stand()
    const { changes, there } = await start(model)
    removeTestTree(root)
    there.now = false
    model.made[0]!.event(ITSELF)
    await until(() => expect(changes).toHaveLength(1))

    mkdirSync(root)
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, again\n')
    there.now = true
    await until(() => expect(model.made).toHaveLength(2))
    // Read at once: nothing tells of what was written before the watch began.
    await until(() => expect(changes.at(-1)?.handoff).not.toBeNull())
    expect(model.made[1]!.closed).toBe(false)

    const before = changes.length
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, changed\n')
    model.made[1]!.event('HANDOFF.md')
    await until(() => expect(changes).toHaveLength(before + 1))
    // An event of the watch that was closed changes nothing any more.
    const watches = model.made.length
    model.made[0]!.event(ITSELF)
    model.made[0]!.event('HANDOFF.md')
    await pause(RETRY * 5)
    expect(model.made).toHaveLength(watches)
    expect(model.made[1]!.closed).toBe(false)

    // The root goes a second time: the new watch is closed at its first such event, it is said
    // again, and the root is waited for again.
    removeTestTree(root)
    there.now = false
    model.made[1]!.event(ITSELF)
    expect(model.made[1]!.closed).toBe(true)
    await until(() => expect(changes.at(-1)).toEqual({ handoff: null, adrs: [] }))
    expect(warn.mock.calls).toEqual([[gone()], [gone()]])
    mkdirSync(root)
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, a third time\n')
    there.now = true
    await until(() => expect(model.made).toHaveLength(3))
    await until(() => expect(changes.at(-1)?.handoff).not.toBeNull())
    expect(model.made[2]!.closed).toBe(false)
  })

  it('a root that is gone again between the look and the watch is waited for again, and nothing more is said', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const model = stand()
    const { there } = await start(model)
    there.now = false
    model.made[0]!.event(ITSELF)
    await until(() => expect(there.asked).toBeGreaterThan(0))
    model.refuseNext()
    there.now = true
    await until(() => expect(model.made).toHaveLength(2))
    expect(model.made[1]!.closed).toBe(false)
    expect(model.refused()).toBe(1)
    expect(error).not.toHaveBeenCalled()
  })

  it('a root that is a folder but cannot be watched for another reason: the failure is said once, and the documents are read meanwhile', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const model = stand()
    const { changes, there } = await start(model)
    removeTestTree(root)
    there.now = false
    model.made[0]!.event(ITSELF)
    await until(() => expect(changes).toEqual([{ handoff: null, adrs: [] }]))

    mkdirSync(root)
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, again\n')
    model.refuse('EMFILE', 1_000_000)
    there.now = true
    // The folder is there with its HANDOFF.md: it is read while it cannot be watched.
    await until(() => expect(changes.at(-1)?.handoff).not.toBeNull())
    await until(() => expect(model.refused()).toBeGreaterThan(3))
    expect(model.made).toHaveLength(1)
    expect(error.mock.calls).toEqual([[`[docs] cannot watch ${root}: its documents are not followed until it can be`, expect.objectContaining({ code: 'EMFILE' })]])

    // Once it can be watched it is.
    model.refuse('EMFILE', 0)
    await until(() => expect(model.made).toHaveLength(2))
    expect(model.made[1]!.closed).toBe(false)
    expect(error).toHaveBeenCalledTimes(1)

    // That watch works for a while; then the root goes, and cannot be watched again: a new run of
    // failures, said again.
    await pause(RETRY * 5)
    const refusedBefore = model.refused()
    model.refuse('EMFILE', 1_000_000)
    model.made[1]!.event(ITSELF)
    await until(() => expect(error).toHaveBeenCalledTimes(2))
    await until(() => expect(model.refused()).toBeGreaterThan(refusedBefore + 3))
    expect(error).toHaveBeenCalledTimes(2)
    expect(model.made).toHaveLength(2)
  })

  it('a watch that fails again and again is said once; after a watch has worked — an event, or a retry period — a failure is said again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const model = stand()
    await start(model, { retryMs: 200 })
    const failure = Object.assign(new Error('EPERM: operation not permitted, watch'), { code: 'EPERM' })
    model.made[0]!.fail(failure)
    await until(() => expect(model.made).toHaveLength(2))
    // Made anew and failed at once: the same run of failures.
    model.made[1]!.fail(failure)
    await until(() => expect(model.made).toHaveLength(3))
    expect(error).toHaveBeenCalledTimes(1)

    // This one delivers an event before it fails: it worked.
    model.made[2]!.event('HANDOFF.md')
    model.made[2]!.fail(failure)
    expect(error).toHaveBeenCalledTimes(2)
    await until(() => expect(model.made).toHaveLength(4))
    // This one lasts a retry period without an event: it worked too.
    await pause(300)
    model.made[3]!.fail(failure)
    expect(error).toHaveBeenCalledTimes(3)
  })

  it('an event of the watch that failed is no sign that the watch works: the next failure is the same run, not said', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const model = stand()
    await start(model, { retryMs: 200 })
    const failure = Object.assign(new Error('EPERM: operation not permitted, watch'), { code: 'EPERM' })
    model.made[0]!.fail(failure)
    await until(() => expect(model.made).toHaveLength(2))
    // The old watch still has an event on the way; then the new one fails within its retry period.
    model.made[0]!.event('HANDOFF.md')
    model.made[1]!.fail(failure)
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('on Linux an error of the watch is only said: the watch goes on, and is not made anew', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const model = stand()
    const { changes } = await start(model, { errorEnds: false })
    const failure = Object.assign(new Error('ENOSPC: inotify watch limit reached'), { code: 'ENOSPC' })
    model.made[0]!.fail(failure)
    expect(error.mock.calls).toEqual([[`[docs] the watch of ${root} reported an error; it goes on`, failure]])
    expect(model.made[0]!.closed).toBe(false)
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, changed\n')
    model.made[0]!.event('HANDOFF.md')
    await until(() => expect(changes).toHaveLength(1))
    await pause(RETRY * 5)
    expect(model.made).toHaveLength(1)
  })

  it('unless told otherwise, an error ends the watch as this system does', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const model = stand()
    await start(model, { errorEnds: undefined })
    model.made[0]!.fail(new Error('EPERM: operation not permitted, watch'))
    expect(model.made[0]!.closed).toBe(errorEndsWatch(process.platform))
  })

  it('an error ends the watch on macOS and Windows, not on Linux', () => {
    expect(errorEndsWatch('darwin')).toBe(true)
    expect(errorEndsWatch('win32')).toBe(true)
    expect(errorEndsWatch('linux')).toBe(false)
  })

  it('a watch that fails is said with its error and made anew while the root is a folder; the watch that failed is heard no more', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const model = stand()
    const { changes } = await start(model)
    const failure = Object.assign(new Error('EPERM: operation not permitted, watch'), { code: 'EPERM' })
    model.made[0]!.fail(failure)
    expect(model.made[0]!.closed).toBe(true)
    expect(error.mock.calls).toEqual([[`[docs] the watch of ${root} failed: its documents are not followed until it is made anew`, failure]])
    await until(() => expect(model.made).toHaveLength(2))
    expect(model.made[1]!.closed).toBe(false)

    // The new watch is followed; the one that failed is not.
    model.made[0]!.fail(failure)
    model.made[0]!.event(ITSELF)
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, changed\n')
    model.made[1]!.event('HANDOFF.md')
    await until(() => expect(changes).toHaveLength(1))
    await pause(RETRY * 5)
    expect(model.made).toHaveLength(2)
    expect(model.made[1]!.closed).toBe(false)
    expect(error).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
  })

  it('a name under the root, or no name at all, does not close the watch', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const model = stand()
    const { changes } = await start(model)
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, changed\n')
    model.made[0]!.event(null)
    await until(() => expect(changes).toHaveLength(1))
    for (const name of ['HANDOFF.md', 'docs', 'src\\main\\index.ts', 'node_modules']) model.made[0]!.event(name)
    await pause(RETRY * 3)
    expect(model.made[0]!.closed).toBe(false)
    expect(model.made).toHaveLength(1)
    expect(warn).not.toHaveBeenCalled()
  })

  it('close ends the wait for the root: it is not looked for any more', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const model = stand()
    const { watcher, there } = await start(model)
    there.now = false
    model.made[0]!.event(ITSELF)
    await until(() => expect(there.asked).toBeGreaterThan(0))
    await watcher.close()
    const asked = there.asked
    there.now = true
    await pause(RETRY * 6)
    expect(there.asked).toBe(asked)
    expect(model.made).toHaveLength(1)
  })

  it('close while the root is being looked for: it is not watched when the answer comes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const model = stand()
    let answer: (there: boolean) => void = () => undefined
    let asked = 0
    const watcher = await DocsWatcher.start({
      root,
      debounceMs: 0,
      onChange: () => undefined,
      watch: model.watch,
      isAbsolute: win32.isAbsolute,
      rootThere: () => {
        asked += 1
        return new Promise<boolean>((resolve) => (answer = resolve))
      },
      retryMs: RETRY,
    })
    watchers.push(watcher)
    model.made[0]!.event(ITSELF)
    await until(() => expect(asked).toBe(1))
    await watcher.close()
    answer(true)
    await pause(RETRY * 5)
    expect(model.made).toHaveLength(1)
    expect(asked).toBe(1)
  })

  it('unless told otherwise: takes the rule for a full path from the system, looks at the folder itself, and every two seconds', async () => {
    expect(ROOT_RETRY_MS).toBe(2000)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const model = stand()
    const watcher = await DocsWatcher.start({ root, debounceMs: 0, onChange: () => undefined, watch: model.watch })
    watchers.push(watcher)
    model.made[0]!.event('HANDOFF.md')
    expect(model.made[0]!.closed).toBe(false)
    removeTestTree(root)
    // The root by its full path, in the form of this system.
    model.made[0]!.event(root)
    expect(model.made[0]!.closed).toBe(true)

    // Looked at after two seconds; not a folder, so not watched.
    await vi.advanceTimersByTimeAsync(ROOT_RETRY_MS)
    await settled()
    expect(model.made).toHaveLength(1)
    // A folder again: watched at the next look, two seconds after the one before, not earlier.
    mkdirSync(root)
    await vi.advanceTimersByTimeAsync(ROOT_RETRY_MS - 1)
    await settled()
    expect(model.made).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    for (let tries = 0; tries < 200 && model.made.length < 2; tries++) await settled(5)
    expect(model.made).toHaveLength(2)
  })
})

// macOS (worfy-windows ticket 38): a root that is removed or renamed gives one event, named by the
// root's last name — not a full path, so the watch is kept — and nothing more. The same name comes
// when the root is back at its path, made again or renamed back.
describe('DocsWatcher and an event named by the root\'s last name', () => {
  it('reads the documents: a root that is gone reads as empty; the watch is kept and nothing is said', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const model = stand()
    const { watcher, changes } = await start(model, { settleReadsMs: SETTLE })
    expect(watcher.current.handoff).not.toBeNull()
    await pastStartReads(watcher)
    removeTestTree(root)
    model.made[0]!.event('repo')
    await until(() => expect(changes).toEqual([{ handoff: null, adrs: [] }]))
    expect(model.made[0]!.closed).toBe(false)
    expect(model.made).toHaveLength(1)
    expect(warn).not.toHaveBeenCalled()
  })

  it('a root renamed away and back is read at each event, by the same watch', async () => {
    const model = stand()
    const { watcher, changes } = await start(model, { settleReadsMs: SETTLE })
    await pastStartReads(watcher)
    const moved = join(dir, 'moved')
    renameSync(root, moved)
    model.made[0]!.event('repo')
    await until(() => expect(changes).toEqual([{ handoff: null, adrs: [] }]))
    renameSync(moved, root)
    model.made[0]!.event('repo')
    await until(() => expect(changes.at(-1)?.handoff?.path).toBe('HANDOFF.md'))
    expect(changes).toHaveLength(2)
    expect(model.made).toHaveLength(1)
  })
})

describe('DocsWatcher and names at the top of the root', () => {
  it('another name at the top of the root asks for no read; the root\'s own name and HANDOFF.md do', async () => {
    const model = stand()
    const { watcher, changes } = await start(model, { settleReadsMs: SETTLE })
    await pastStartReads(watcher)
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, changed\n')
    for (const name of ['package.json', '.git', 'README.md', 'repository']) model.made[0]!.event(name)
    await pause(100)
    expect(changes).toEqual([])
    model.made[0]!.event('repo')
    await until(() => expect(changes).toHaveLength(1))
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, changed again\n')
    model.made[0]!.event('HANDOFF.md')
    await until(() => expect(changes).toHaveLength(2))
  })

  it('a root that has no real path when its watch starts goes by its name as written', async () => {
    removeTestTree(root)
    const model = stand()
    const { watcher, changes } = await start(model, { settleReadsMs: SETTLE })
    expect(watcher.current).toEqual({ handoff: null, adrs: [] })
    await pastStartReads(watcher)
    mkdirSync(root)
    writeFileSync(join(root, 'HANDOFF.md'), '# handoff, back\n')
    model.made[0]!.event('repo')
    await until(() => expect(changes.at(-1)?.handoff?.path).toBe('HANDOFF.md'))
  })
})

// The reads after the start of a watch (worfy-polish ticket 119): `settleReadsMs` sets when they run, and without it
// they run at SETTLE_READS_MS. The documents come from a main branch held in memory, so every read stays in this
// process and the fake clock times them.
describe('DocsWatcher: the reads after the start of its watch', () => {
  const START = new Date('2026-11-16T00:00:00Z')
  const empty: RepoTree = {
    sha: 'b'.repeat(40),
    committedAt: 0,
    names: () => Promise.resolve([]),
    texts: () => Promise.resolve(new Map()),
    addedAt: () => Promise.resolve(new Map()),
  }

  /** Starts a watcher on a stand-in watch; `at` gets the time of every read, in ms from the start. */
  async function reads(extra: Partial<DocsWatchOptions>): Promise<number[]> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: START })
    const at: number[] = []
    const source: DocsTreeSource = {
      tree: () => {
        at.push(Date.now() - START.getTime())
        return Promise.resolve(empty)
      },
      onMoved: () => () => undefined,
    }
    const watcher = await DocsWatcher.start({ root, debounceMs: 0, onChange: () => undefined, watch: stand().watch, source, ...extra })
    watchers.push(watcher)
    return at
  }

  it('without the option: at 100, 400 and 1000 ms after the start, and no more', async () => {
    expect(SETTLE_READS_MS).toEqual([100, 400, 1000])
    const at = await reads({})
    await vi.advanceTimersByTimeAsync(999)
    expect(at).toEqual([0, 100, 400])
    await vi.advanceTimersByTimeAsync(1)
    expect(at).toEqual([0, 100, 400, 1000])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(at).toEqual([0, 100, 400, 1000])
  })

  it('with settleReadsMs: at those times instead, and no more', async () => {
    const at = await reads({ settleReadsMs: [10, 30] })
    await vi.advanceTimersByTimeAsync(29)
    expect(at).toEqual([0, 10])
    await vi.advanceTimersByTimeAsync(1)
    expect(at).toEqual([0, 10, 30])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(at).toEqual([0, 10, 30])
  })
})

// The watch of the root and of the folders the documents live in only (worfy-perf ticket 08), on a stand-in watch of the
// system and a stand-in list of the top of the root, under Windows paths: every case runs on any system. The same
// watch over real folders is in test/contract/docs-watch-ignored.test.ts.
describe('watchRootFolders: the root and the folders asked for, never node_modules, .git or out', () => {
  const ROOT = 'C:\\p\\repo'

  interface Folders {
    watch: NodeWatch
    /** The watches made so far, by path; `closed` once closed. */
    made: { path: string; recursive: boolean; closed: boolean; event: (name: string | null, kind?: WatchEvent) => void; fail: (error: unknown) => void }[]
    /** What the next look at the top of the root gives, or throws; `lists` counts the looks. */
    top: () => TopEntry[]
    lists: number
    /** Paths whose watch throws with the code given. */
    refuse: Map<string, string>
  }

  const dirs = (...names: string[]): TopEntry[] => names.map((name) => ({ name, folder: true }))
  const failing = (code: string) => (): TopEntry[] => {
    throw Object.assign(new Error(`${code}: scandir`), { code })
  }

  function folders(top: TopEntry[]): Folders {
    const model: Folders = {
      made: [],
      top: () => top,
      lists: 0,
      refuse: new Map(),
      watch: (path, recursive, onEvent, onError) => {
        const code = model.refuse.get(path)
        if (code !== undefined) throw Object.assign(new Error(`${code}: watch ${path}`), { code })
        const one = { path, recursive, closed: false, event: onEvent, fail: onError }
        model.made.push(one)
        return { close: () => void (one.closed = true) }
      },
    }
    return model
  }

  const open = (model: Folders): { path: string; recursive: boolean }[] => model.made.filter((one) => !one.closed).map(({ path, recursive }) => ({ path, recursive }))
  const of = (model: Folders, path: string): Folders['made'][number] => model.made.findLast((one) => one.path === path)!

  function begin(model: Folders, settleMs: readonly number[] = [], folders: readonly string[] = ['docs', 'src']): { names: (string | null)[]; errors: unknown[]; close: () => void } {
    const names: (string | null)[] = []
    const errors: unknown[] = []
    const list = (at: string): TopEntry[] => {
      expect(at).toBe(ROOT)
      model.lists += 1
      return model.top()
    }
    const handle = watchRootFolders({ watch: model.watch, list, paths: win32, settleMs })(ROOT, (name) => names.push(name), (error) => errors.push(error), folders)
    return { names, errors, close: handle.close }
  }

  it('watches the root itself, not recursively, and each folder asked for at its top recursively: no other folder, not a file, not a link, never node_modules, .git or out in any case', () => {
    const model = folders([...dirs('docs', 'src', 'lib', 'node_modules', '.git', 'out', 'Node_Modules', '.GIT', 'OUT'), { name: 'HANDOFF.md', folder: false }, { name: 'product', folder: false }])
    begin(model, [], ['docs', 'product', 'node_modules', '.git', 'Out', 'OUT'])
    expect(SKIPPED_FOLDERS).toEqual(['node_modules', '.git', 'out'])
    expect(open(model)).toEqual([
      { path: ROOT, recursive: false },
      { path: 'C:\\p\\repo\\docs', recursive: true },
    ])
  })

  it('names an event below a folder under the root, with the separator of the system; no name stays no name', () => {
    const model = folders(dirs('docs'))
    const { names } = begin(model)
    of(model, 'C:\\p\\repo\\docs').event('adr\\0001-first.md', 'change')
    of(model, 'C:\\p\\repo\\docs').event(null)
    of(model, ROOT).event('HANDOFF.md', 'change')
    expect(names).toEqual(['docs\\adr\\0001-first.md', null, 'HANDOFF.md'])
  })

  it('an event of the root that names a skipped folder, in any case, is dropped before anything: no report, no look at the top', () => {
    const model = folders(dirs('docs'))
    const { names } = begin(model)
    const looks = model.lists
    for (const name of ['node_modules', '.git', 'out', 'NODE_MODULES', '.Git']) for (const kind of ['change', 'rename'] as const) of(model, ROOT).event(name, kind)
    expect(names).toEqual([])
    expect(model.lists).toBe(looks)
  })

  it('a folder that appears at the top gets its watch, is reported at once and again at each settle time; a mere change looks at nothing', () => {
    vi.useFakeTimers()
    const model = folders(dirs('src'))
    const { names } = begin(model, [100, 400])
    of(model, ROOT).event('src', 'change')
    expect(model.lists).toBe(1)
    model.top = () => dirs('src', 'docs')
    of(model, ROOT).event('docs', 'rename')
    expect(open(model)).toContainEqual({ path: 'C:\\p\\repo\\docs', recursive: true })
    expect(names).toEqual(['src', 'docs'])
    vi.advanceTimersByTime(100)
    expect(names).toEqual(['src', 'docs', 'docs'])
    vi.advanceTimersByTime(300)
    expect(names).toEqual(['src', 'docs', 'docs', 'docs'])
    vi.advanceTimersByTime(10_000)
    expect(names).toHaveLength(4)
    of(model, 'C:\\p\\repo\\docs').event('adr\\0002-second.md')
    expect(names.at(-1)).toBe('docs\\adr\\0002-second.md')
  })

  it('a folder that appears at the top gets a watch only when it was asked for; a change of another folder at the top is dropped, as on Windows its write time comes', () => {
    const model = folders(dirs('docs'))
    const { names } = begin(model, [], ['docs', 'product'])
    model.top = () => dirs('docs', 'node_modules', 'Out', 'lib')
    of(model, ROOT).event('lib', 'rename')
    expect(open(model).map(({ path }) => path)).toEqual([ROOT, 'C:\\p\\repo\\docs'])
    model.top = () => dirs('docs', 'node_modules', 'Out', 'lib', 'product')
    of(model, ROOT).event('product', 'rename')
    expect(open(model).map(({ path }) => path)).toEqual([ROOT, 'C:\\p\\repo\\docs', 'C:\\p\\repo\\product'])
    const looks = model.lists
    of(model, ROOT).event('lib', 'change')
    of(model, ROOT).event('Out', 'change')
    expect(names).toEqual(['lib', 'product'])
    expect(model.lists).toBe(looks)
  })

  it('a folder gone from the top loses its watch; a folder renamed only in case gets a new one under its new name', () => {
    const model = folders(dirs('docs', 'src'))
    const { names } = begin(model, [], ['docs', 'src', 'Src'])
    const old = of(model, 'C:\\p\\repo\\src')
    model.top = () => dirs('docs', 'Src')
    of(model, ROOT).event('src', 'rename')
    of(model, ROOT).event('Src', 'rename')
    expect(open(model).map(({ path }) => path)).toEqual([ROOT, 'C:\\p\\repo\\docs', 'C:\\p\\repo\\Src'])
    // The old watch is heard no more.
    old.event('x.md')
    expect(names).toEqual(['src', 'Src'])
    model.top = () => dirs('docs', 'src')
    of(model, ROOT).event('Src', 'rename')
    expect(open(model).map(({ path }) => path)).toEqual([ROOT, 'C:\\p\\repo\\docs', 'C:\\p\\repo\\src'])
    model.top = () => dirs('src')
    of(model, ROOT).event('docs', 'rename')
    expect(open(model).map(({ path }) => path)).toEqual([ROOT, 'C:\\p\\repo\\src'])
  })

  it('a folder asked for is matched with its case, as resolveDocPath reads a document only from docs spelled so: Docs or Product is not watched', () => {
    const model = folders(dirs('Docs', 'Product'))
    const { names } = begin(model, [], ['docs', 'product'])
    expect(open(model)).toEqual([{ path: ROOT, recursive: false }])
    of(model, ROOT).event('Docs', 'change')
    expect(names).toEqual([])
  })

  it('a folder at the top that is gone on Windows — its watch names it by a full path — is closed at the first such event and reported by its name under the root', () => {
    const model = folders(dirs('docs'))
    const { names } = begin(model)
    const docs = of(model, 'C:\\p\\repo\\docs')
    model.top = () => []
    for (let n = 0; n < 1000; n++) docs.event('\\\\?\\C:\\p\\repo\\docs')
    expect(docs.closed).toBe(true)
    expect(names).toEqual(['docs'])
    expect(open(model)).toEqual([{ path: ROOT, recursive: false }])
  })

  it("a folder at the top that is gone on Linux (no name, '') loses its watch, which Node has closed, and is reported by its name under the root", () => {
    const model = folders(dirs('docs'))
    const { names } = begin(model)
    const docs = of(model, 'C:\\p\\repo\\docs')
    model.top = () => []
    docs.event('')
    expect(docs.closed).toBe(true)
    expect(names).toEqual(['docs'])
    expect(open(model)).toEqual([{ path: ROOT, recursive: false }])
  })

  it('a folder at the top that is gone on macOS (its own last name) is reported by its name under the root; its watch, which follows the path, stays while the folder is there', () => {
    const model = folders(dirs('docs'))
    const { names } = begin(model)
    const docs = of(model, 'C:\\p\\repo\\docs')
    docs.event('docs')
    expect(docs.closed).toBe(false)
    model.top = () => []
    docs.event('docs')
    expect(docs.closed).toBe(true)
    expect(names).toEqual(['docs', 'docs'])
  })

  it("docs removed and made again before the root's events are handled: the old watch's gone event (Windows: a full path; Linux: '') looks at the top again, and the new docs has one watch", () => {
    for (const gone of ['\\\\?\\C:\\p\\repo\\docs', '']) {
      const model = folders(dirs('docs'))
      begin(model)
      const old = of(model, 'C:\\p\\repo\\docs')
      // The root's events of the removal and of the creation are handled with docs there again: the old watch is kept.
      of(model, ROOT).event('docs', 'rename')
      of(model, ROOT).event('docs', 'rename')
      expect(model.made.filter(({ path }) => path === 'C:\\p\\repo\\docs')).toHaveLength(1)
      old.event(gone)
      expect(old.closed).toBe(true)
      expect(open(model).filter(({ path }) => path === 'C:\\p\\repo\\docs')).toEqual([{ path: 'C:\\p\\repo\\docs', recursive: true }])
    }
  })

  it('the root itself gone on Windows is reported by its full path, as one recursive watch reported it', () => {
    const model = folders(dirs('docs'))
    const { names } = begin(model)
    of(model, ROOT).event('\\\\?\\C:\\p\\repo')
    expect(names).toEqual(['\\\\?\\C:\\p\\repo'])
  })

  it('a root that cannot be listed at a later look drops every watch below it and keeps the watch of the root', () => {
    const model = folders(dirs('docs', 'src'))
    const { names } = begin(model)
    model.top = failing('ENOENT')
    of(model, ROOT).event('repo', 'rename')
    expect(open(model)).toEqual([{ path: ROOT, recursive: false }])
    expect(names).toEqual(['repo'])
  })

  it('a folder whose watch cannot be made is left out: not there — nothing said; another reason — said once; the rest are watched', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const model = folders(dirs('gone', 'locked', 'docs'))
    model.refuse.set('C:\\p\\repo\\gone', 'ENOENT')
    model.refuse.set('C:\\p\\repo\\locked', 'EACCES')
    begin(model, [], ['gone', 'locked', 'docs'])
    of(model, ROOT).event('other', 'rename')
    expect(open(model).map(({ path }) => path)).toEqual([ROOT, 'C:\\p\\repo\\docs'])
    expect(error.mock.calls.map(([line]) => line)).toEqual(['[docs] cannot watch C:\\p\\repo\\locked: changes below it are not followed'])
  })

  it('an error of any of its watches is the error of the whole; a root that cannot be listed at the start fails the start and leaves no watch', () => {
    const model = folders(dirs('docs'))
    const { errors } = begin(model)
    const failure = new Error('EPERM')
    of(model, 'C:\\p\\repo\\docs').fail(failure)
    of(model, ROOT).fail(failure)
    expect(errors).toEqual([failure, failure])
    const broken = folders([])
    broken.top = failing('EACCES')
    expect(() => begin(broken)).toThrow('EACCES')
    expect(open(broken)).toEqual([])
  })

  it('close closes every watch and the reports still due; nothing is reported after it', () => {
    vi.useFakeTimers()
    const model = folders(dirs('docs'))
    const { names, close } = begin(model, [100], ['docs', 'product'])
    model.top = () => dirs('docs', 'product')
    of(model, ROOT).event('product', 'rename')
    close()
    expect(open(model)).toEqual([])
    vi.advanceTimersByTime(1000)
    of(model, ROOT).event('HANDOFF.md')
    of(model, 'C:\\p\\repo\\docs').event('adr\\x.md')
    expect(names).toEqual(['product'])
  })
})

describe('DocsWatcher: the folders its watch of the root follows', () => {
  it('docs alone; with the Product Session folder in Silent mode, product too; in Full mode docs/product lies in docs', async () => {
    const asked: (readonly string[])[] = []
    const watch: WatchRoot = (_root, _onEvent, _onError, folders) => {
      asked.push(folders)
      return { close: () => undefined }
    }
    for (const productDir of [undefined, ['product'], ['docs', 'product']]) {
      const watcher = await DocsWatcher.start({ root, debounceMs: 0, onChange: () => undefined, watch, settleReadsMs: [], ...(productDir ? { productDir } : {}) })
      watchers.push(watcher)
    }
    expect(asked).toEqual([['docs'], ['docs', 'product'], ['docs']])
  })
})
