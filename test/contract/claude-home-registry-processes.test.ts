import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClaudeHomeRegistry, gitWorktrees, keptProcessState, listGitWorktrees, PROCESS_START_CACHE_MS, processState, projectDirName } from '../../src/main/claude-home/registry'
import { WorktreeLists, WORKTREES_KEEP_MS, worktreesStamp } from '../../src/main/claude-home/worktree-lists'
import { scriptNode } from '../script-node'
import { windowsProcStart } from './claude-home-fixture'

// The processes a list of Sessions starts (worfy-perf ticket 11): git for the worktrees, `ps` (PowerShell on Windows)
// for the start of each live Session's process. Every execFile of the code under test is counted; the ones of the
// test itself go through the real one.
const { started, real } = vi.hoisted(() => ({ started: [] as string[], real: {} as { execFile: typeof import('node:child_process').execFile } }))
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>()
  const { promisify: promised } = await import('node:util')
  real.execFile = actual.execFile
  const note = (file: string, args: unknown): void => {
    const program = file.replaceAll('\\', '/').split('/').at(-1)!.replace(/\.exe$/i, '')
    started.push(program === 'git' && Array.isArray(args) ? `git ${args.slice(2).join(' ')}` : program)
  }
  const counted = ((file: string, args: unknown, ...rest: unknown[]) => {
    note(file, args)
    return (actual.execFile as (...all: unknown[]) => unknown)(file, args, ...rest)
  }) as typeof actual.execFile
  Object.defineProperty(counted, promised.custom, {
    value: (file: string, args: unknown, options: unknown) => {
      note(file, args)
      return (promised(actual.execFile) as (...all: unknown[]) => Promise<unknown>)(file, args, options)
    },
  })
  return { ...actual, default: { ...actual, execFile: counted }, execFile: counted }
})

const LIST = 'git worktree list --porcelain'
const lists = (): number => started.filter((each) => each === LIST).length
const startReads = (): number => started.filter((each) => each === 'ps' || each === 'powershell').length

let base: string
let home: string
const children: (() => Promise<void>)[] = []

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-registry-processes-')))
  home = join(base, 'claude')
  await mkdir(join(home, 'sessions'), { recursive: true })
  started.length = 0
})

afterEach(async () => {
  for (const stop of children.splice(0)) await stop()
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const git = async (cwd: string, ...args: string[]): Promise<string> => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  return (await promisify(real.execFile)('git', ['-C', cwd, '-c', 'user.name=worfy-test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { env })).stdout
}

async function repository(name: string): Promise<string> {
  const repo = join(base, name)
  await mkdir(repo)
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, 'README.md'), 'x\n')
  await git(repo, 'add', 'README.md')
  await git(repo, 'commit', '-q', '-m', 'init')
  return repo
}

/** The start of a process, the way Claude Code records it as procStart. */
const procStart = async (pid: number): Promise<string> => {
  if (process.platform === 'win32') return windowsProcStart(pid)
  return (await promisify(real.execFile)('ps', ['-p', String(pid), '-o', 'lstart='], { env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' } })).stdout.trim()
}

const record = async (pid: number, sessionId: string, cwd: string): Promise<void> =>
  writeFile(join(home, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, cwd, procStart: await procStart(pid), status: 'idle' }))

describe('the processes a list of Sessions starts', () => {
  it('ten lists without a change: one `git worktree list`, and the start of a live process read once', async () => {
    const repo = await repository('repo')
    await git(repo, 'worktree', 'add', '-q', '-b', 'feature', join(base, 'feature'))
    await record(process.pid, 'live-1', join(base, 'feature'))
    started.length = 0
    const registry = new ClaudeHomeRegistry({ home })
    for (let n = 0; n < 10; n += 1) expect((await registry.sessions(repo)).live.map((session) => session.sessionId)).toEqual(['live-1'])
    expect(lists()).toBe(1)
    expect(startReads()).toBe(1)
    // Another registry of the app, and the reads that list no history, ask no one either.
    const other = new ClaudeHomeRegistry({ home })
    expect(await other.live(repo)).toHaveLength(1)
    expect(await other.transcriptPath(repo, 'unknown')).toBeNull()
    expect(lists()).toBe(1)
    expect(startReads()).toBe(1)
  })

  it('a new worktree and a process that died are in the next answer', async () => {
    const repo = await repository('repo')
    const registry = new ClaudeHomeRegistry({ home })
    const child = spawn(scriptNode(), ['-e', 'setInterval(() => {}, 1000)'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore' })
    const exited = new Promise<void>((done) => child.on('exit', () => done()))
    children.push(async () => {
      child.kill('SIGKILL')
      await exited
    })
    const worktree = join(base, 'later')
    await record(child.pid!, 'in-worktree', worktree)
    expect((await registry.sessions(repo)).live).toEqual([])
    await git(repo, 'worktree', 'add', '-q', '-b', 'later', worktree)
    expect((await registry.sessions(repo)).live.map((session) => session.sessionId)).toEqual(['in-worktree'])
    expect(lists()).toBe(2)
    // It dies and leaves its registry file behind: gone at once, with no process started to tell.
    started.length = 0
    child.kill('SIGKILL')
    await exited
    expect((await registry.sessions(repo)).live).toEqual([])
    expect(started).toEqual([])
  })
})

describe('the same list as before', () => {
  it('after each change the kept answers give the list that a fresh `git worktree list` and a fresh `ps` give', async () => {
    const repo = await repository('repo')
    const worktree = join(base, 'worktree')
    const kept = new ClaudeHomeRegistry({ home })
    /** The old way: every process started at every list, every transcript read. */
    const fresh = () => new ClaudeHomeRegistry({ home, listWorktrees: gitWorktrees, isAlive: async (pid, start) => (await processState(pid, start)) === 'alive' })
    const transcript = async (cwd: string, sessionId: string, title: string): Promise<void> => {
      const dir = join(home, 'projects', projectDirName(cwd))
      await mkdir(dir, { recursive: true })
      const lines = [{ type: 'user', uuid: 'u', timestamp: '2026-06-01T00:00:00.000Z', cwd, message: { role: 'user', content: 'hi' } }, { type: 'custom-title', customTitle: title }]
      await writeFile(join(dir, `${sessionId}.jsonl`), lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
    }
    const steps: [string, () => Promise<unknown>, number, number][] = [
      ['nothing yet', async () => undefined, 0, 0],
      ['a transcript of the root', () => transcript(repo, 'root-1', 'R'), 1, 0],
      ['a live Session of the root', () => record(process.pid, 'root-1', repo), 1, 1],
      ['a transcript of a worktree git does not know yet', () => transcript(worktree, 'tree-1', 'T'), 1, 1],
      ['the worktree', () => git(repo, 'worktree', 'add', '-q', '-b', 'w', worktree), 2, 1],
      ['a registry file another process left under this number', () => writeFile(join(home, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'root-1', cwd: worktree, procStart: process.platform === 'win32' ? '1' : 'Thu Jan  1 00:00:00 1970' })), 2, 0],
      ['the live Session in the worktree', () => record(process.pid, 'tree-1', worktree), 2, 1],
      ['a title', () => transcript(worktree, 'tree-1', 'a longer title'), 2, 1],
      ['the worktree removed', () => git(repo, 'worktree', 'remove', worktree), 1, 0],
    ]
    for (const [what, change, history, live] of steps) {
      await change()
      const expected = await fresh().sessions({ path: repo, local: true })
      expect(await kept.sessions({ path: repo, local: true }), what).toEqual(expected)
      expect([expected.history.length, expected.live.length], what).toEqual([history, live])
    }
  })
})

describe('the worktrees of a Project, listed again only when they changed', () => {
  /** A lister that counts, over the real git. */
  const counted = () => {
    let asked = 0
    const lists = new WorktreeLists((root) => {
      asked += 1
      return listGitWorktrees(root)
    })
    return { list: lists.list, asked: () => asked }
  }

  it('a worktree added, moved, removed and pruned is seen by the next list, as a fresh `git worktree list` gives it', async () => {
    const repo = await repository('repo')
    const { list, asked } = counted()
    const same = async (count: number): Promise<string[]> => {
      const fresh = await listGitWorktrees(repo)
      expect(await list(repo)).toEqual(fresh)
      expect(await list(repo)).toEqual(fresh)
      expect(asked()).toBe(count)
      return fresh
    }
    expect(await same(1)).toEqual([])
    const [one, two, moved] = [join(base, 'one'), join(base, 'two'), join(base, 'moved')]
    await git(repo, 'worktree', 'add', '-q', '-b', 'one', one)
    expect(await same(2)).toHaveLength(1)
    await git(repo, 'worktree', 'add', '-q', '-b', 'two', two)
    expect(await same(3)).toHaveLength(2)
    // The folder .git/worktrees does not change: only the `gitdir` file of the worktree does.
    await git(repo, 'worktree', 'move', one, moved)
    expect((await same(4)).some((path) => path.endsWith('moved'))).toBe(true)
    await git(repo, 'worktree', 'remove', two)
    expect(await same(5)).toHaveLength(1)
    // Its folder removed by hand: git lists it until it is pruned.
    await rm(moved, { recursive: true })
    expect(await same(5)).toHaveLength(1)
    await git(repo, 'worktree', 'prune')
    expect(await same(6)).toEqual([])
  })

  it('a Project that is a worktree itself (`.git` is a file), a folder inside a repository and a bare one see a new worktree', async () => {
    const repo = await repository('repo')
    const linked = join(base, 'linked')
    await git(repo, 'worktree', 'add', '-q', '-b', 'linked', linked)
    expect(await readFile(join(linked, '.git'), 'utf8')).toMatch(/^gitdir: /)
    const inside = join(repo, 'packages', 'app')
    await mkdir(inside, { recursive: true })
    const bare = join(base, 'bare.git')
    await git(base, 'clone', '-q', '--bare', repo, bare)
    for (const [n, root] of [linked, inside, bare].entries()) {
      const { list, asked } = counted()
      const before = await list(root)
      expect(await list(root)).toEqual(before)
      expect(asked(), root).toBe(1)
      await git(root, 'worktree', 'add', '-q', '-b', `new-${n}`, join(base, `new-${n}`))
      const after = await list(root)
      expect(after, root).toEqual(await listGitWorktrees(root))
      expect(after).toHaveLength(before.length + 1)
      expect(asked()).toBe(2)
    }
  })

  it('a Project without git is asked once; one made a repository later is asked again', async () => {
    const folder = join(base, 'plain')
    await mkdir(folder)
    const { list, asked } = counted()
    expect(await list(folder)).toEqual([])
    expect(await list(folder)).toEqual([])
    expect(asked()).toBe(1)
    await git(folder, 'init', '-q', '-b', 'main')
    expect(await list(folder)).toEqual([])
    expect(asked()).toBe(2)
  })

  it('a list is 30 s old at most, though nothing changed', async () => {
    let clock = 5_000
    let asked = 0
    const lists = new WorktreeLists(
      async () => [`/w/${(asked += 1)}`],
      () => clock,
    )
    expect(WORKTREES_KEEP_MS).toBe(30_000)
    expect(await lists.list(base)).toEqual(['/w/1'])
    clock += 29_999
    expect(await lists.list(base)).toEqual(['/w/1'])
    clock += 1
    expect(await lists.list(base)).toEqual(['/w/2'])
    expect(await lists.list(base)).toEqual(['/w/2'])
  })

  it('a list that failed is not kept, neither it nor the one before it', async () => {
    const repo = await repository('repo')
    const answers: (() => Promise<string[]>)[] = [async () => ['/w/1'], () => Promise.reject(new Error('git timed out')), async () => ['/w/2']]
    const lists = new WorktreeLists(() => answers.shift()!())
    expect(await lists.list(repo)).toEqual(['/w/1'])
    await git(repo, 'worktree', 'add', '-q', '-b', 'one', join(base, 'one'))
    await expect(lists.list(repo)).rejects.toThrow('git timed out')
    expect(await lists.list(repo)).toEqual(['/w/2'])
  })

  it('an empty list of a repository with linked worktrees is not kept; once they are gone it is', async () => {
    const repo = await repository('repo')
    const [one] = [join(base, 'one')]
    await git(repo, 'worktree', 'add', '-q', '-b', 'one', one)
    let fault = true
    let asked = 0
    const lists = new WorktreeLists(async (root) => {
      asked += 1
      return fault ? [] : listGitWorktrees(root)
    })
    expect(await lists.list(repo)).toEqual([])
    fault = false
    expect(await lists.list(repo)).toEqual(await listGitWorktrees(repo))
    expect(await lists.list(repo)).toHaveLength(1)
    expect(asked).toBe(2)
    await git(repo, 'worktree', 'remove', one)
    expect(await lists.list(repo)).toEqual([])
    expect(await lists.list(repo)).toEqual([])
    expect(asked).toBe(3)
  })

  it('a worktree added while git lists is in the next list', async () => {
    const repo = await repository('repo')
    let meanwhile: (() => Promise<unknown>) | undefined = () => git(repo, 'worktree', 'add', '-q', '-b', 'one', join(base, 'one'))
    const lists = new WorktreeLists(async (root) => {
      const found = await listGitWorktrees(root)
      await meanwhile?.()
      meanwhile = undefined
      return found
    })
    expect(await lists.list(repo)).toEqual([])
    expect(await lists.list(repo)).toHaveLength(1)
  })

  it('a submodule, whose `.git` names a folder by a path relative to it, sees a new worktree', async () => {
    const [repo, inner] = [await repository('repo'), await repository('inner')]
    await git(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', inner, 'sub')
    const sub = join(repo, 'sub')
    expect(await readFile(join(sub, '.git'), 'utf8')).toMatch(/^gitdir: \.\.\//)
    const { list, asked } = counted()
    const before = await list(sub)
    await git(sub, 'worktree', 'add', '-q', '-b', 'one', join(base, 'one'))
    expect(await list(sub)).toEqual(await listGitWorktrees(sub))
    expect(await list(sub)).toHaveLength(before.length + 1)
    expect(asked()).toBe(2)
  })

  it('a root nobody asks about any more is dropped once its list is too old', async () => {
    let clock = 0
    const lists = new WorktreeLists(
      async () => [],
      () => clock,
    )
    await lists.list(base)
    clock += WORKTREES_KEEP_MS
    await lists.list(home)
    expect([...(lists as unknown as { kept: Map<string, unknown> }).kept.keys()]).toEqual([home])
  })

  it('what cannot be read is never kept: git is asked each time', async () => {
    const folder = join(base, 'broken')
    await mkdir(folder)
    await writeFile(join(folder, '.git'), 'not a git file\n')
    expect(await worktreesStamp(folder)).toBeNull()
    let asked = 0
    const lists = new WorktreeLists(async () => [`/w/${(asked += 1)}`])
    expect(await lists.list(folder)).toEqual(['/w/1'])
    expect(await lists.list(folder)).toEqual(['/w/2'])
  })

  it('what is asked at the same time is asked once', async () => {
    const repo = await repository('repo')
    const { list, asked } = counted()
    await Promise.all([list(repo), list(repo), list(repo)])
    expect(asked()).toBe(1)
  })
})

describe('the state of a process, kept by its number and start', () => {
  /** A machine of processes: the start of each that runs, by pid. */
  const machine = () => {
    const running = new Map<number, string>()
    const read: string[] = []
    let clock = 0
    const state = keptProcessState(
      async (pid, start) => {
        read.push(`${pid} ${start}`)
        const now = running.get(pid)
        return now === undefined ? 'gone' : now === '?' ? 'unknown' : now === start ? 'alive' : 'gone'
      },
      (pid) => !running.has(pid),
      () => clock,
    )
    return { running, read, state, pass: (ms: number) => (clock += ms) }
  }

  it('is read once for a process', async () => {
    const { running, read, state } = machine()
    running.set(7, 'A')
    for (let n = 0; n < 10; n += 1) expect(await state(7, 'A')).toBe('alive')
    await Promise.all([state(7, 'A'), state(7, 'A')])
    expect(read).toEqual(['7 A'])
  })

  it('the old process died and a new one has its number: the file the old one left is gone, the new one\'s own file is alive at once', async () => {
    const { running, read, state } = machine()
    running.set(7, 'A')
    expect(await state(7, 'A')).toBe('alive')
    running.delete(7)
    expect(await state(7, 'A')).toBe('gone')
    expect(read).toHaveLength(1)
    running.set(7, 'B')
    expect(await state(7, 'A')).toBe('gone')
    expect(await state(7, 'B')).toBe('alive')
    expect(read).toEqual(['7 A', '7 A', '7 B'])
  })

  it('a number taken over between two calls: a file that names the new start is alive at once; one left by the old process is told at the latest 30 s after it was read', async () => {
    const { running, read, state, pass } = machine()
    running.set(7, 'A')
    expect(await state(7, 'A')).toBe('alive')
    running.set(7, 'B') // nobody saw 7 not running
    expect(await state(7, 'B')).toBe('alive')
    expect(await state(7, 'A')).toBe('gone')

    running.set(8, 'A')
    expect(await state(8, 'A')).toBe('alive')
    running.set(8, 'B')
    pass(PROCESS_START_CACHE_MS - 1)
    expect(await state(8, 'A')).toBe('alive')
    pass(1)
    expect(await state(8, 'A')).toBe('gone')
    expect(read.filter((each) => each === '8 A')).toHaveLength(2)
  })

  it('a start that could not be read is asked again', async () => {
    const { running, read, state } = machine()
    running.set(7, '?')
    expect(await state(7, 'A')).toBe('unknown')
    running.set(7, 'A')
    expect(await state(7, 'A')).toBe('alive')
    expect(read).toHaveLength(2)
  })

  it('a record without a start is asked as it is: no start is read for it', async () => {
    const { running, read, state } = machine()
    expect(await state(7, undefined)).toBe('gone')
    running.set(7, 'A')
    expect(await state(7, undefined)).toBe('gone') // what the reader of this test answers
    expect(read).toEqual(['7 undefined', '7 undefined'])
  })
})
