// The past changes Research gets (worfy-jira ticket 05, src/main/jira/history.ts) from real repositories in a temporary
// folder: what counts as source code and as a test, a merge as one change, the bounds, and that nothing in the repository
// changes. HOME of every git call of the test is the temporary folder.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SpawnGit } from '../../src/main/changes/git'
import { kindOf, MAX_CHANGES, pastChanges, rowsOf } from '../../src/main/jira/history'
import { NO_GIT_MAINTENANCE } from '../git-env'
import { removeTestTree } from '../remove'

let root: string
let repo: string
let day: number

function git(...args: string[]): string {
  const date = `2026-11-${String(day).padStart(2, '0')}T10:00:00Z`
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd: repo,
    env: { ...process.env, ...NO_GIT_MAINTENANCE, HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}
const lines = (count: number, word = 'a'): string => `${word}\n`.repeat(count)
function commit(title: string, files: Record<string, string | Buffer>): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text)
  }
  day += 1
  git('add', '-A')
  git('commit', '--allow-empty', '-m', title)
  return git('rev-parse', '--short', 'HEAD')
}
const read = (folder = repo, start?: SpawnGit) => pastChanges(folder, new AbortController().signal, start)
const whole = async (folder?: string) => (await read(folder)).map(({ title, source, tests }) => [title, source, tests])

/** Every file under `.git` with its bytes and its time. */
function filesOf(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((file) => `${file} ${statSync(file).mtimeMs} ${createHash('sha256').update(readFileSync(file)).digest('hex')}`)
}

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-jira-history-')))
  repo = join(root, 'shop')
  day = 1
  mkdirSync(repo)
  git('init', '--quiet')
  // The first change of a repository is not counted.
  git('commit', '--quiet', '--allow-empty', '-m', 'Root')
  day = 0
})
afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(root)
})

describe('the past changes of a Project', () => {
  it('each has its title, its day and the changed lines of source code and of tests; the newest first', async () => {
    const first = commit('Export', { 'src/export.ts': lines(30), 'src/export.test.ts': lines(12), 'README.md': lines(50), 'pnpm-lock.yaml': lines(900), 'logo.png': Buffer.from([0, 1, 2]) })
    git('mv', 'src/export.ts', 'src/ä file name.ts')
    const second = commit('Rename, with Ω and “marks”', { 'src/other.ts': lines(3), 'tests/helper.ts': lines(4) })
    const past = await read()
    // A file that only moved has no changed line.
    expect(past).toEqual([
      { commit: second, date: '2026-11-02', source: 3, tests: 4, title: 'Rename, with Ω and “marks”' },
      { commit: first, date: '2026-11-01', source: 30, tests: 12, title: 'Export' },
    ])
  })

  it('what a merge brought is one change, by the title of the merge', async () => {
    commit('Begin', { 'src/a.ts': lines(1) })
    git('checkout', '--quiet', '-b', 'side')
    commit('one', { 'src/b.ts': lines(5) })
    commit('two', { 'src/b.ts': lines(8), 'src/b.spec.ts': lines(2) })
    git('checkout', '--quiet', 'main')
    git('merge', '--quiet', '--no-ff', '-m', 'Merge pull request 7', 'side')
    expect(await whole()).toEqual([['Merge pull request 7', 8, 2], ['Begin', 1, 0]])
  })

  it('a change with none before it is left out: the first one, and where a shallow clone ends', async () => {
    git('checkout', '--quiet', '--orphan', 'other')
    commit('Import of all', { 'src/a.ts': lines(5000) })
    expect(await read()).toEqual([])
    commit('Two', { 'src/a.ts': lines(5001) })
    commit('Three', { 'src/a.ts': lines(5003) })
    expect(await whole()).toEqual([['Three', 2, 0], ['Two', 1, 0]])
    const shallow = join(root, 'shallow')
    git('clone', '--quiet', '--depth', '2', pathToFileURL(repo).href, shallow)
    expect(await whole(shallow)).toEqual([['Three', 2, 0]])
  })

  it('of a Project in a folder of a repository, its folder alone', async () => {
    commit('Shop', { 'shop/a.ts': lines(5), 'other/b.ts': lines(70) })
    commit('Other', { 'other/b.ts': lines(90) })
    expect(await whole(join(repo, 'shop'))).toEqual([['Shop', 5, 0]])
  })

  it('a title that holds the marks of the list, or is very long, breaks no other row', async () => {
    commit('Begin', { 'src/a.ts': lines(1) })
    commit('one\u0001two\u001fthree', { 'src/a.ts': lines(3) })
    commit(`Long ${'x'.repeat(400)}`, { 'src/a.ts': lines(4) })
    commit('End', { 'src/a.ts': lines(6) })
    expect(await whole()).toEqual([['End', 2, 0], ['(a long title)', 1, 0], ['one\u0001two', 2, 0], ['Begin', 1, 0]])
  })
})

describe('git only reads, within bounds', () => {
  it('writes nothing into the repository', async () => {
    commit('Export', { 'src/export.ts': lines(30) })
    // The time of the file changed and its text did not: a git that refreshes the index would write it.
    utimesSync(join(repo, 'src', 'export.ts'), new Date(0), new Date(0))
    const before = filesOf(repo)
    expect(await read()).toHaveLength(1)
    expect(filesOf(repo)).toEqual(before)
  })

  it('one `git log` with a bound on the changes, that takes no lock and fetches nothing', async () => {
    commit('Export', { 'src/export.ts': lines(3) })
    const calls: { args: string[]; env: NodeJS.ProcessEnv | undefined }[] = []
    await read(repo, (command, args, options) => {
      calls.push({ args, env: options.env })
      return spawn(command, args, options)
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.args).toEqual(expect.arrayContaining(['log', '--no-ext-diff', '--no-textconv', `--max-count=${MAX_CHANGES}`]))
    expect(calls[0]?.env).toMatchObject({ GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' })
    expect(MAX_CHANGES).toBeLessThanOrEqual(400)
  })

  /** A git that prints `output` and goes on until it is stopped; `end`: or ends with that code. */
  const printing = (output: string, end?: number): { start: SpawnGit; children: ChildProcess[] } => {
    const children: ChildProcess[] = []
    const file = join(root, 'output')
    writeFileSync(file, output)
    const script = `process.stdout.write(require('fs').readFileSync(${JSON.stringify(file)}), () => { ${end === undefined ? 'setInterval(() => undefined, 1000)' : `process.exit(${end})`} })`
    const start: SpawnGit = (_command, _args, options) => {
      const child = spawn(process.execPath, ['-e', script], { ...options, env: { ...options.env, ELECTRON_RUN_AS_NODE: '1' } })
      children.push(child)
      return child
    }
    return { start, children }
  }
  const row = (n: number): string => `\u0001c${n}\u001f2026-11-01\u001fp\u001fChange ${n}\0\n5\t0\tsrc/a.ts\0${n}\t0\tsrc/b.ts\0`

  it('past the bound on the output git is stopped, and the whole changes before it count', async () => {
    const big = `\u0001big\u001f2026-11-01\u001fp\u001fBig\0\n${'1\t0\tsrc/a-file-with-a-name.ts\0'.repeat(400_000)}`
    const { start, children } = printing(row(1) + row(2) + big)
    expect((await read(repo, start)).map(({ title, source }) => [title, source])).toEqual([['Change 1', 6], ['Change 2', 7]])
    expect(children[0]?.killed).toBe(true)
  })

  it('Stop ends git and gives nothing', async () => {
    const { start, children } = printing(row(1))
    const stop = new AbortController()
    const past = pastChanges(repo, stop.signal, (...call) => {
      // Without it git goes on until its own limit of time.
      expect(call[2].signal).toBe(stop.signal)
      const child = start(...call)
      child.stdout?.once('data', () => stop.abort())
      return child
    })
    expect(await past).toEqual([])
    expect(children[0]?.killed).toBe(true)
  })

  it('no git, no repository, no commit, and a git that fails give an empty table', async () => {
    expect(await read()).toEqual([])
    git('checkout', '--quiet', '--orphan', 'unborn')
    expect(await read()).toEqual([])
    const bare = join(root, 'plain')
    mkdirSync(bare)
    expect(await read(bare)).toEqual([])
    expect(await read(join(root, 'gone'))).toEqual([])
    expect(await read(repo, (_command, args, options) => spawn(join(root, 'no-such-git'), args, options))).toEqual([])
    expect(await read(repo, printing(row(1) + row(2), 128).start)).toEqual([])
  })

  it('a long output is read in turns: other work is not held up', async () => {
    const output = Array.from({ length: 20 }, (_, n) => `\u0001c${n}\u001f2026-11-01\u001fp\u001fChange ${n}\0\n${'1\t0\tsrc/deep/folder/file.ts\0'.repeat(500)}`).join('')
    // Each look at the clock says that the time of a turn is over: the count of turns does not hang on the machine.
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 60))
    let others = 0
    let reading = true
    const other = (): void => {
      others += 1
      if (reading) setImmediate(other)
    }
    setImmediate(other)
    const past = await rowsOf(output, true)
    reading = false
    expect(past.map(({ source }) => source)).toEqual(Array.from({ length: 20 }, () => 500))
    // Between two changes, and inside a change with many files.
    expect(others).toBeGreaterThan(100)
  })
})

describe('what a file counts as', () => {
  it.each([
    ['src/main/a.ts', 'source'],
    ['CMakeLists.txt', 'source'],
    ['docker/Dockerfile.dev', 'source'],
    ['src/latest/contest.ts', 'source'],
    ['app/greatest.java', 'source'],
    ['src/a.test.tsx', 'tests'],
    ['src/__tests__/a.js', 'tests'],
    ['Tests/Helper.swift', 'tests'],
    ['pkg/a_test.go', 'tests'],
    ['test_a.py', 'tests'],
    ['src/kudu/tserver-itest.cc', 'tests'],
    ['core/src/ExportSuite.scala', 'tests'],
    ['core/TestExport.java', 'tests'],
    ['tests/data.json', null],
    ['README.md', null],
    ['docs/conf.py', null],
    ['web/dist/app.js', null],
    ['node_modules/a/index.js', null],
    ['src/app.min.js', null],
    ['go.sum', null],
    ['pnpm-lock.yaml', null],
  ] as const)('%s: %s', (path, kind) => {
    expect(kindOf(path)).toBe(kind)
  })
})
