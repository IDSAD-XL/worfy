// What a watch of the Claude home costs (worfy-perf ticket 11): one poll of the registry folder for all subscriptions,
// and a `stat` of a transcript only when the watch reported a change of it. chokidar reports only what a test emits,
// so an event that is lost is one nobody emits, on every system alike.
import { EventEmitter } from 'node:events'
import { appendFile, mkdir, mkdtemp, realpath, rm, unlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClaudeHomeRegistry, STAT_KEEP_MS, STAT_QUIET_MS, type ClaudeHomeChange, type ClaudeHomeWatch } from '../../src/main/claude-home/registry'
import { pollCount, pollFolder } from '../../src/main/claude-home/registry-poll'
import { ms } from '../time-scale'
import { projectDir } from './claude-home-fixture'

const seen = vi.hoisted(() => ({
  watchers: [] as EventEmitter[],
  /** Folders listed and paths asked about (stat), in order. */
  listed: [] as string[],
  asked: [] as string[],
  /** Run once after the next stat of this path answered, before its caller goes on. */
  afterStat: undefined as { path: string; run: () => Promise<void> } | undefined,
}))
vi.mock('chokidar', () => ({
  watch: () => {
    const watcher = new EventEmitter() as EventEmitter & { add: () => unknown; close: () => Promise<void> }
    watcher.add = () => watcher
    watcher.close = () => Promise.resolve()
    setTimeout(() => watcher.emit('ready'), 0)
    seen.watchers.push(watcher)
    return watcher
  },
}))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  const readdir = ((path: string, ...rest: unknown[]) => {
    seen.listed.push(String(path))
    return (actual.readdir as (...args: unknown[]) => unknown)(path, ...rest)
  }) as typeof actual.readdir
  const stat = (async (path: string, ...rest: unknown[]) => {
    seen.asked.push(String(path))
    const answer = await (actual.stat as (...args: unknown[]) => Promise<unknown>)(path, ...rest)
    const after = seen.afterStat
    if (after?.path === String(path)) {
      seen.afterStat = undefined
      await after.run()
    }
    return answer
  }) as typeof actual.stat
  return { ...actual, default: { ...actual, readdir, stat }, readdir, stat }
})

const DEMO = '/Users/test/projects/demo'
const noWorktrees = (): Promise<string[]> => Promise.resolve([])
const open: ClaudeHomeWatch[] = []
const homes: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  seen.afterStat = undefined
  for (const each of open.splice(0)) await each.close()
  for (const each of homes.splice(0)) await rm(each, { recursive: true, force: true })
  expect(pollCount()).toBe(0)
})

async function newHome(): Promise<string> {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'worfy-watch-cost-')))
  homes.push(home)
  await mkdir(join(home, 'sessions'))
  return home
}

describe('one poll of the registry folder for all its subscriptions', () => {
  const subscribe = async (home: string, onChange: (change: ClaudeHomeChange) => void, pollMs?: number): Promise<ClaudeHomeWatch> => {
    const registry = new ClaudeHomeRegistry({ home, listWorktrees: noWorktrees, isAlive: () => Promise.resolve(true) })
    const each = await registry.watch(DEMO, onChange, { debounceMs: 20, ...(pollMs === undefined ? {} : { pollMs }) })
    open.push(each)
    await each.ready
    return each
  }
  const write = (home: string, pid: number) => writeFile(join(home, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: `s-${pid}`, cwd: DEMO }))

  it('several subscriptions, of one registry and of others, make one timer, at the same 250 ms; another home makes its own', async () => {
    const home = await newHome()
    const other = await newHome()
    const intervals = vi.spyOn(globalThis, 'setInterval')
    const registry = new ClaudeHomeRegistry({ home, listWorktrees: noWorktrees, isAlive: () => Promise.resolve(true) })
    for (let n = 0; n < 3; n += 1) open.push(await registry.watch(DEMO, () => undefined))
    await subscribe(home, () => undefined)
    expect(intervals.mock.calls.map(([, everyMs]) => everyMs)).toEqual([250])
    expect(pollCount()).toBe(1)
    const elsewhere = await subscribe(other, () => undefined)
    expect(pollCount()).toBe(2)
    await elsewhere.close()
    expect(pollCount()).toBe(1)
  })

  it('every subscription hears of a change; one that fails does not stop the others, and one that left hears nothing', async () => {
    const home = await newHome()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const heard = { second: 0, third: 0, left: 0 }
    const failing = () => {
      throw new Error('a subscriber that fails')
    }
    await subscribe(home, failing, 50)
    await subscribe(home, () => (heard.second += 1), 50)
    const leaving = await subscribe(home, () => (heard.left += 1), 50)
    await subscribe(home, () => (heard.third += 1), 50)
    await leaving.close()
    const both = (count: number) => vi.waitFor(() => expect(Math.min(heard.second, heard.third)).toBeGreaterThanOrEqual(count), { timeout: ms(3000), interval: 20 })
    await write(home, 41050)
    await both(1)
    await write(home, 41051)
    await both(2)
    expect(heard.left).toBe(0)
    expect(errors).toHaveBeenCalled()
  })

  it('a subscriber of the poll itself that throws does not stop the others, now or at the next change', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let stamp = 0
    let heard = 0
    const failing = (): void => {
      throw new Error('a subscriber that fails')
    }
    const stampOf = async (): Promise<string> => String(stamp)
    const stops = [pollFolder('/polled', 10, stampOf, failing), pollFolder('/polled', 10, stampOf, () => (heard += 1))]
    try {
      for (const count of [1, 2]) {
        await new Promise((done) => setTimeout(done, 30)) // what was there before is looked at
        stamp += 1
        await vi.waitFor(() => expect(heard).toBe(count), { timeout: ms(3000), interval: 10 })
      }
      expect(errors).toHaveBeenCalledTimes(2)
    } finally {
      for (const stop of stops) stop()
    }
  })

  it('a first look that failed is made again at the next turn, and is no change', async () => {
    let looks = 0
    let heard = 0
    let stamp = 'before'
    const stop = pollFolder(
      '/polled-later',
      10,
      async () => {
        looks += 1
        if (looks === 1) throw new Error('not listed now')
        return stamp
      },
      () => (heard += 1),
    )
    try {
      await vi.waitFor(() => expect(looks).toBeGreaterThan(2), { timeout: ms(3000), interval: 10 })
      expect(heard).toBe(0)
      stamp = 'after'
      await vi.waitFor(() => expect(heard).toBe(1), { timeout: ms(3000), interval: 10 })
    } finally {
      stop()
    }
  })

  it('the last one to leave stops the timer; one that comes later starts another', async () => {
    const home = await newHome()
    const first = await subscribe(home, () => undefined, 50)
    const second = await subscribe(home, () => undefined, 50)
    await first.close()
    expect(pollCount()).toBe(1)
    await second.close()
    expect(pollCount()).toBe(0)
    seen.listed.length = 0
    await new Promise((done) => setTimeout(done, 200))
    expect(seen.listed).toEqual([])
    let heard = 0
    await subscribe(home, () => (heard += 1), 50)
    await write(home, 41060)
    await vi.waitFor(() => expect(heard).toBeGreaterThan(0), { timeout: ms(3000), interval: 20 })
  })

  it('with different periods the timer runs at the shortest one, and at the next one when that leaves', async () => {
    const home = await newHome()
    const intervals = vi.spyOn(globalThis, 'setInterval')
    await subscribe(home, () => undefined, 400)
    const often = await subscribe(home, () => undefined, 50)
    await subscribe(home, () => undefined, 100)
    await often.close()
    expect(intervals.mock.calls.map(([, everyMs]) => everyMs)).toEqual([400, 50, 100])
    expect(pollCount()).toBe(1)
  })
})

describe('the transcripts a list asks about', () => {
  const line = (title: string): string => `${JSON.stringify({ type: 'custom-title', customTitle: title })}\n`
  const first = (cwd: string): string => `${JSON.stringify({ type: 'user', uuid: 'u', timestamp: '2026-06-01T00:00:00.000Z', cwd, message: { role: 'user', content: 'hi' } })}\n`
  const old = new Date(Date.now() - 3_600_000)

  /** A watched Claude home with the transcripts `a` and `b`, last written an hour ago, and one list of it made. */
  async function listedHome(options: { watched?: boolean } = {}) {
    const home = await newHome()
    const dir = join(home, 'projects', projectDir(DEMO))
    await mkdir(dir, { recursive: true })
    const file = (name: string): string => join(dir, `${name}.jsonl`)
    for (const [name, title] of [['a', 'A'], ['b', 'B']] as const) {
      await writeFile(file(name), `${first(DEMO)}${line(title)}`)
      await utimes(file(name), old, old)
    }
    let clock = 1_000
    let worktrees: string[] = []
    const registry = new ClaudeHomeRegistry({ home, listWorktrees: async () => worktrees, isAlive: () => Promise.resolve(true), now: () => clock })
    const start = async (): Promise<ClaudeHomeWatch> => {
      const started = await registry.watch({ path: DEMO, local: true }, () => undefined)
      open.push(started)
      return started
    }
    const startWatch = async (): Promise<ClaudeHomeWatch> => {
      const started = await start()
      await started.ready
      return started
    }
    const watch = options.watched === false ? undefined : await startWatch()
    const watcher = seen.watchers.at(-1)!
    /** The titles of the next list, and the transcripts of the root's folder it asked about. */
    const list = async () => {
      seen.asked.length = 0
      const titles = Object.fromEntries((await registry.sessions({ path: DEMO, local: true })).history.map((entry) => [entry.sessionId, entry.title]))
      return { titles, asked: seen.asked.filter((path) => path.startsWith(dir) && path.endsWith('.jsonl')).map((path) => path.slice(dir.length + 1)).sort() }
    }
    expect(await list()).toEqual({ titles: { a: 'A', b: 'B' }, asked: ['a.jsonl', 'b.jsonl'] })
    return { registry, home, file, list, watch, start, startWatch, watcher, pass: (time: number) => (clock += time), setWorktrees: (paths: string[]) => (worktrees = paths) }
  }

  /** The transcript gets a new title and the modification time of an hour ago. */
  const retitle = async (path: string, title: string): Promise<void> => {
    await appendFile(path, line(title))
    await utimes(path, old, old)
  }

  it('under a watch: none without a change; only the one a change was reported of, once', async () => {
    const { file, list, watcher } = await listedHome()
    expect(await list()).toEqual({ titles: { a: 'A', b: 'B' }, asked: [] })
    await retitle(file('a'), 'A2')
    watcher.emit('change', file('a'))
    expect(await list()).toEqual({ titles: { a: 'A2', b: 'B' }, asked: ['a.jsonl'] })
    expect(await list()).toEqual({ titles: { a: 'A2', b: 'B' }, asked: [] })
  })

  it('without a watch, after it closed and after it failed: every one, every time', async () => {
    const all = ['a.jsonl', 'b.jsonl']
    const without = await listedHome({ watched: false })
    expect((await without.list()).asked).toEqual(all)
    const closed = await listedHome()
    await closed.watch!.close()
    expect((await closed.list()).asked).toEqual(all)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failed = await listedHome()
    failed.watcher.emit('error', new Error('too many watches'))
    expect((await failed.list()).asked).toEqual(all)
    expect((await failed.list()).asked).toEqual(all)
  })

  it('a watch made again does not vouch for what was read before it', async () => {
    const { file, list, watch, startWatch, pass } = await listedHome()
    await watch!.close()
    await retitle(file('a'), 'A2') // reported to no one
    pass(10)
    await startWatch()
    expect((await list()).titles.a).toBe('A2')
    expect((await list()).asked).toEqual([])
  })

  it('an event that never came: a new and a removed transcript are in the very next list, new text in the first one after 30 s', async () => {
    const { file, list, pass } = await listedHome()
    expect(STAT_KEEP_MS).toBe(30_000)
    await retitle(file('a'), 'A2')
    await writeFile(file('c'), `${first(DEMO)}${line('C')}`)
    await unlink(file('b'))
    expect((await list()).titles).toEqual({ a: 'A', c: 'C' })
    pass(STAT_KEEP_MS - 1)
    expect((await list()).titles).toEqual({ a: 'A', c: 'C' })
    pass(1)
    expect((await list()).titles).toEqual({ a: 'A2', c: 'C' })
  })

  it('a transcript written a moment before its stat is asked about by the next list too: chokidar drops a change right after another', async () => {
    const { file, list, watcher } = await listedHome()
    expect(STAT_QUIET_MS).toBe(2_000)
    // Later than now by far, so the write is a moment ago however long the list takes.
    const just = new Date(Date.now() + 3_600_000)
    const write = async (title: string): Promise<void> => {
      await appendFile(file('a'), line(title))
      await utimes(file('a'), just, just)
    }
    await write('A2')
    watcher.emit('change', file('a'))
    expect((await list()).titles.a).toBe('A2')
    await write('A3') // dropped by chokidar
    expect(await list()).toEqual({ titles: { a: 'A3', b: 'B' }, asked: ['a.jsonl'] })
  })

  it('a change reported while the first list of a transcript reads it is asked about by the next list', async () => {
    const { file, list, watcher } = await listedHome()
    await writeFile(file('c'), `${first(DEMO)}${line('C')}`)
    await utimes(file('c'), old, old)
    seen.afterStat = {
      path: file('c'),
      run: async () => {
        watcher.emit('change', file('c'))
      },
    }
    expect((await list()).asked).toEqual(['c.jsonl'])
    expect((await list()).asked).toEqual(['c.jsonl'])
    expect((await list()).asked).toEqual([])
  })

  it('a transcript made and removed between two lists leaves nothing behind', async () => {
    const { file, list, watcher, registry } = await listedHome()
    watcher.emit('add', file('x'))
    watcher.emit('unlink', file('x'))
    watcher.emit('change', file('a'))
    // The history cache of the registry's one Claude home (ClaudeHomeRegistry reads each folder of its list by a registry of its own).
    const [folder] = (registry as unknown as { folders: Map<string, { historyCache: { changed: Set<string> } }> }).folders.values()
    const { changed } = folder!.historyCache
    expect([...changed]).toEqual([file('a')])
    await list()
    expect(changed.size).toBe(0)
  })

  it('a watch that closed or failed before it was ready vouches for nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const end of [(watch: ClaudeHomeWatch) => watch.close(), async () => void seen.watchers.at(-1)!.emit('error', new Error('too many watches'))]) {
      const { list, start } = await listedHome({ watched: false })
      const watch = await start()
      await end(watch)
      await watch.ready
      await list()
      expect((await list()).asked).toEqual(['a.jsonl', 'b.jsonl'])
    }
  })

  it('a Claude home made after the watch started is asked about every time', async () => {
    const home = join(await newHome(), 'later')
    const registry = new ClaudeHomeRegistry({ home, listWorktrees: noWorktrees, isAlive: () => Promise.resolve(true), now: () => 1_000 })
    const watch = await registry.watch({ path: DEMO, local: true }, () => undefined)
    open.push(watch)
    const dir = join(home, 'projects', projectDir(DEMO))
    await mkdir(dir, { recursive: true })
    const path = join(dir, 'a.jsonl')
    await writeFile(path, `${first(DEMO)}${line('A')}`)
    await utimes(path, old, old)
    await watch.ready
    const title = async (): Promise<string | undefined> => (await registry.sessions({ path: DEMO, local: true })).history[0]?.title
    expect(await title()).toBe('A')
    await retitle(path, 'A2') // reported to no one
    expect(await title()).toBe('A2')
  })

  it('a change reported while a list reads the transcript is asked about by the next list', async () => {
    const { file, list, watcher } = await listedHome()
    watcher.emit('change', file('a'))
    seen.afterStat = {
      path: file('a'),
      run: async () => {
        await retitle(file('a'), 'A2')
        watcher.emit('change', file('a'))
      },
    }
    expect((await list()).titles.a).toBe('A')
    expect(await list()).toEqual({ titles: { a: 'A2', b: 'B' }, asked: ['a.jsonl'] })
  })

  it('a folder the watch does not cover — a worktree outside the root made after it started — is asked about every time', async () => {
    const { home, list, setWorktrees } = await listedHome()
    const outside = '/Users/test/elsewhere/w'
    const dir = join(home, 'projects', projectDir(outside))
    await mkdir(dir)
    const path = join(dir, 'w.jsonl')
    await writeFile(path, `${first(outside)}${line('W')}`)
    await utimes(path, old, old)
    setWorktrees([outside])
    expect((await list()).titles.w).toBe('W')
    await retitle(path, 'W2')
    expect((await list()).titles.w).toBe('W2')
  })
})
