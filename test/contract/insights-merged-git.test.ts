// The merged lines over a real git repository (src/main/insights/usage/, worfy-insights ticket 03): the three ways GitHub
// merges a pull request, which lines count and as what, and the app's own wiring — the PR tracker, the journals of the
// Sessions worfy ran and their transcripts.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changesGitRunner } from '../../src/main/changes/git'
import { projectDirName } from '../../src/main/claude-home/project-dir'
import { PrTracker, type TrackedPull } from '../../src/main/github/prs'
import { appMergedLines, localGit, mainBranchOf } from '../../src/main/insights/usage/app-merged'
import { isRebased, linesOf, Merged } from '../../src/main/insights/usage/merged'
import { ProjectStore, runGit } from '../../src/main/projects/store'
import { removeTestTree } from '../remove'

const heard = vi.hoisted(() => ({ home: '', base: undefined as string | undefined, codex: [] as unknown[], tracker: undefined as unknown, projects: undefined as unknown }))
vi.mock('../../src/main/ipc/checks', () => ({ sharedPrTracker: () => heard.tracker }))
vi.mock('../../src/main/storage/vendor-homes', async (original) => ({ ...(await original<object>()), claudeHomes: () => Promise.resolve([heard.home]), codexHomes: () => Promise.resolve([]) }))
vi.mock('../../src/main/projects/store', async (original) => ({ ...(await original<object>()), projectStore: () => heard.projects }))
// No Codex runs here: its list is the test's, and its threads have no turns.
vi.mock('../../src/main/vendors/codex/sessions-on-canvas', async (original) => ({ ...(await original<object>()), appCodexSessions: () => ({ cached: () => heard.codex }) }))
vi.mock('../../src/main/vendors/codex/history', async (original) => ({ ...(await original<object>()), codexHistory: { read: () => Promise.resolve([]) } }))
// In the app a worker thread reads the transcripts; here this one does.
vi.mock('../../src/main/claude-home/subagents', async (original) => ({ ...(await original<object>()), appAgentIndex: (await import('../../src/main/usage/transcript-index/agents')).localAgentIndex() }))
// The Harness of this computer is not asked where the Project's repositories are.
vi.mock('../../src/main/workflow/folder', async (original) => ({ ...(await original<object>()), projectLayouts: () => ({ get: (root: string) => Promise.resolve({ root, repos: [], mainBranch: heard.base }) }) }))

let root: string
let shop: string
let clock: number

function git(...args: string[]): string {
  const at = `${Math.floor(clock / 1_000)} +0000`
  clock += 60_000
  const own = ['-c', 'user.name=Robin', '-c', 'user.email=robin@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false']
  return execFileSync('git', ['-C', shop, ...own, ...args], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } }).trim()
}
function write(path: string, text: string | Buffer): void {
  mkdirSync(dirname(join(shop, path)), { recursive: true })
  writeFileSync(join(shop, path), text)
}
function commit(message: string): string {
  git('add', '-A')
  git('commit', '-q', '-m', message)
  return git('rev-parse', 'HEAD')
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-insights-merged-')))
  shop = join(root, 'shop')
  heard.home = join(root, 'claude')
  heard.base = undefined
  heard.codex = []
  clock = Date.parse('2026-12-28T10:00:00.000Z')
  mkdirSync(shop)
  mkdirSync(heard.home)
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', shop], { stdio: 'pipe' })
  write('.gitattributes', 'src/api/*.ts linguist-generated\n*.bin binary\n')
  write('src/price.ts', 'one\ntwo\nthree\n')
  write('src/old name.ts', 'a\nb\nc\nd\ne\nf\n')
  commit('first')
})
afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(root)
})

const runner = changesGitRunner()
const lines = (code: number, tests: number, docs: number): object => ({ code, tests, docs })

/** A branch of two commits, and one more commit on main beside it. */
function branch(): string {
  git('switch', '-q', '-c', 'sale/01')
  write('src/price.ts', 'one\n2\n\n   \nthree\nfour\n')
  write('src/api/client.ts', 'generated\n')
  write('pnpm-lock.yaml', 'lock\n')
  write('web/page.min.js', `${'x'.repeat(1_001)}\n${'y'.repeat(1_000)}\n`)
  write('picture.bin', Buffer.from([0, 1, 10, 2, 10, 0]))
  write('test/__snapshots__/price.ts.snap', 'snapshot\n')
  commit('The price')
  write('src/price.test.ts', 'expect\r\n\r\nexpect\r\n')
  write('test/Datei mit Lücke.ts', 'helper')
  write('docs/price.md', '-- a list\n++ of prices\n')
  write('README.md', 'Shop\n')
  git('mv', 'src/old name.ts', 'src/new name.ts')
  const head = commit('Its tests')
  git('switch', '-q', 'main')
  write('LICENSE', 'words\n')
  commit('Beside it')
  return head
}
const WHOLE = { added: lines(3, 3, 3), deleted: lines(1, 0, 0) }

describe('the lines of a merged pull request', () => {
  it('are all of the branch after a squash and after a merge commit', async () => {
    const head = branch()
    git('merge', '-q', '--squash', 'sale/01')
    const squashed = commit('The price (#1)')
    expect(await linesOf(runner, shop, squashed)).toEqual(WHOLE)
    expect(await isRebased(runner, shop, squashed, head)).toBe(false)

    git('reset', '-q', '--hard', 'HEAD^1')
    git('merge', '-q', '--no-ff', '-m', 'Merge pull request #1', 'sale/01')
    const merged = git('rev-parse', 'HEAD')
    expect(await linesOf(runner, shop, merged)).toEqual(WHOLE)
    expect(await isRebased(runner, shop, merged, head)).toBe(false)
  })

  it('are those of the last commit after a rebase, which is told', async () => {
    const head = branch()
    // Each with its author and its time, as GitHub leaves them.
    git('cherry-pick', 'main..sale/01')
    const rebased = git('rev-parse', 'HEAD')
    expect(await linesOf(runner, shop, rebased)).toEqual({ added: lines(0, 3, 3), deleted: lines(0, 0, 0) })
    expect(await isRebased(runner, shop, rebased, head)).toBe(true)
    const pull = { number: 1, state: 'MERGED', branch: 'sale/01', headSha: head, mergeCommit: rebased, mergedAt: '2026-12-28T11:00:00Z', baseBranch: 'main', url: 'https://github.com/example/shop/pull/1' } as TrackedPull
    const merged = new Merged({ folder: join(root, 'insights'), projects: () => [{ id: 'shop-1a2b3c4d', path: shop }], repositories: () => Promise.resolve([{ folder: shop, pulls: [pull], main: () => Promise.resolve('main') }]), gathering: () => Promise.resolve(new Set<string>()), branches: () => Promise.resolve(new Map([['sale/01', true]])), git: runner, failed: () => undefined })
    await merged.count(['2026-12-28'], 0)
    expect(readFileSync(join(root, 'insights', 'merged.json'), 'utf8')).toContain('"rebased":true')
    // The head is not here: nothing says so.
    expect(await isRebased(runner, shop, rebased, 'a'.repeat(40))).toBe(false)
  })

  it('of a branch with one commit are whole after a rebase too', async () => {
    git('switch', '-q', '-c', 'sale/02')
    write('src/price.ts', 'one\n')
    const head = commit('Less')
    git('switch', '-q', 'main')
    write('LICENSE', 'words\n')
    commit('Beside it')
    git('cherry-pick', 'sale/02')
    const rebased = git('rev-parse', 'HEAD')
    expect(await linesOf(runner, shop, rebased)).toEqual({ added: lines(0, 0, 0), deleted: lines(2, 0, 0) })
    expect(await isRebased(runner, shop, rebased, head)).toBe(false)
  })

  it('leave out what was generated by the rules of that commit, not of the files that are checked out', async () => {
    write('src/api/client.ts', 'generated\n')
    write('src/price.ts', 'one\n')
    const merged = commit('The client (#3)')
    write('.gitattributes', 'src/price.ts linguist-generated\n')
    commit('Other rules')
    expect(await linesOf(runner, shop, merged)).toEqual({ added: lines(0, 0, 0), deleted: lines(2, 0, 0) })
  })

  it('are not known when a partial clone has left the files out: git fetches nothing for them', async () => {
    write('src/price.ts', 'one\n')
    const merged = commit('Less (#4)')
    write('src/price.ts', 'none\n')
    commit('Later')
    git('config', 'uploadpack.allowFilter', 'true')
    git('config', 'uploadpack.allowAnySHA1InWant', 'true')
    const partial = join(root, 'partial')
    execFileSync('git', ['clone', '-q', '--filter=blob:none', pathToFileURL(shop).href, partial], { stdio: 'pipe' })
    expect(await linesOf(localGit, partial, merged)).toBeNull()
    // The same without that rule would have them from the server.
    expect(await linesOf(runner, partial, merged)).toEqual({ added: lines(0, 0, 0), deleted: lines(2, 0, 0) })
  })

  it('are not known of a commit that is not here, and of a name that is no commit', async () => {
    expect(await linesOf(runner, shop, 'b'.repeat(40))).toBeNull()
    expect(await linesOf(runner, shop, '--output=/tmp/x')).toBeNull()
  })
})

describe('the main branch of a repository', () => {
  it('is the one the Profile names, else the one the clone has from the server, else not known', async () => {
    expect(await mainBranchOf(shop, undefined)).toBeNull()
    expect(await mainBranchOf(shop, 'origin/main')).toBeNull()
    git('update-ref', 'refs/remotes/origin/stable', 'HEAD')
    git('update-ref', 'refs/remotes/origin/line/next', 'HEAD')
    expect(await mainBranchOf(shop, undefined)).toBeNull()
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/stable')
    expect(await mainBranchOf(shop, undefined)).toBe('stable')
    expect(await mainBranchOf(shop, 'origin/HEAD')).toBe('stable')
    expect(await mainBranchOf(shop, 'origin/line/next')).toBe('line/next')
    // A name that is no branch of this one of several repositories.
    expect(await mainBranchOf(shop, 'origin/develop')).toBe('stable')
  })
})

describe('the merged lines of the app', () => {
  const SESSION = '11111111-1111-4111-8111-111111111111'
  const TERMINAL = '22222222-2222-4222-8222-222222222222'

  /** A transcript of Claude Code, one record on each of `branches`. */
  function transcript(sessionId: string, ...branches: string[]): void {
    const folder = join(heard.home, 'projects', projectDirName(shop))
    mkdirSync(folder, { recursive: true })
    const record = (gitBranch: string): object => ({ type: 'user', uuid: sessionId.replace(/^./, '3'), parentUuid: null, isSidechain: false, sessionId, cwd: shop, gitBranch, timestamp: '2026-12-28T10:00:00.000Z', version: '2.1.0', message: { role: 'user', content: 'Lower the price' } })
    writeFileSync(join(folder, `${sessionId}.jsonl`), branches.map((branch) => `${JSON.stringify(record(branch))}\n`).join(''))
  }

  it('are those of the branches a Session of worfy worked on, and name nobody on disk', async () => {
    vi.stubEnv('WORFY_DATA_DIR', join(root, 'data'))
    const projects = new ProjectStore(join(root, 'data'), runGit, () => Promise.resolve(null))
    heard.projects = projects
    await projects.add(shop, { localOnly: true })
    const head = branch()
    git('merge', '-q', '--squash', 'sale/01')
    const squashed = commit('The price (#1)')
    write('src/other.ts', 'by hand\n')
    const other = commit('By hand (#2)')

    // It went back to the main branch after the merge.
    transcript(SESSION, 'main', 'sale/01', 'main')
    // Its branch was merged as well, but it ran in a terminal: worfy has no journal of it.
    transcript(TERMINAL, 'by-hand')
    mkdirSync(join(root, 'data', 'session-states'), { recursive: true })
    writeFileSync(join(root, 'data', 'session-states', `${SESSION}.jsonl`), '')

    const pull = (number: number, headRefName: string, headRefOid: string, oid: string, baseRefName = 'stable'): object => ({ number, headRefName, state: 'MERGED', url: `https://github.com/example/shop/pull/${number}`, headRefOid, mergeCommit: { oid }, mergedAt: '2026-12-28T11:00:00Z', baseRefName })
    const run = vi.fn(() => Promise.resolve(JSON.stringify([pull(2, 'by-hand', other, other), pull(1, 'sale/01', head, squashed), pull(3, 'sale/01', other, other, 'sale/00')])))
    const tracker = new PrTracker({ run })
    heard.tracker = tracker
    const folder = join(root, 'data', 'insights')
    // The Profile says where the work is gathered.
    git('update-ref', 'refs/remotes/origin/stable', 'HEAD')
    heard.base = 'origin/stable'
    const merged = appMergedLines(folder, () => projects.list())

    // GitHub was not asked yet, and is not asked for this.
    expect(await merged.count(['2026-12-28'], 0)).toBe(false)
    expect(run).not.toHaveBeenCalled()
    const { pulls } = await tracker.read(shop, [])
    expect(pulls.map(({ number }: TrackedPull) => number)).toEqual([2, 1, 3])
    expect(await merged.count(['2026-12-28'], 0)).toBe(true)
    expect(run).toHaveBeenCalledOnce()
    expect(merged.of('2026-12-28')).toEqual({ ...WHOLE, branches: 1, tickets: 1 })
    const written = readFileSync(join(folder, 'merged.json'), 'utf8')
    expect(written).not.toMatch(/shop|sale|by-hand|price|example/)
    expect(JSON.parse(written)).toMatchObject({ v: 1 })
  })

  it('are those of the branch the folder of a Codex Session is on', async () => {
    vi.stubEnv('WORFY_DATA_DIR', join(root, 'data'))
    const projects = new ProjectStore(join(root, 'data'), runGit, () => Promise.resolve(null))
    heard.projects = projects
    await projects.add(shop, { localOnly: true })
    const work = join(root, 'codex-work')
    git('worktree', 'add', '-q', '-b', 'fix-till', work)
    write('src/price.ts', 'one\n')
    const merged = commit('Less (#1)')
    heard.codex = [{ id: SESSION, cwd: work, title: null, updatedAt: 1, origin: 'worfy' }]
    mkdirSync(join(root, 'data', 'session-states'), { recursive: true })
    writeFileSync(join(root, 'data', 'session-states', `${SESSION}.jsonl`), '')

    const pull = (number: number, headRefName: string): object => ({ number, headRefName, state: 'MERGED', url: `https://github.com/example/shop/pull/${number}`, headRefOid: String(number).repeat(40), mergeCommit: { oid: merged }, mergedAt: '2026-12-28T11:00:00Z', baseRefName: 'main' })
    const tracker = new PrTracker({ run: () => Promise.resolve(JSON.stringify([pull(1, 'fix-till'), pull(2, 'fix-shop')])) })
    heard.tracker = tracker
    await tracker.read(shop, [])
    const counted = appMergedLines(join(root, 'data', 'insights'), () => projects.list())
    expect(await counted.count(['2026-12-28'], 0)).toBe(true)
    expect(counted.of('2026-12-28')).toEqual({ added: lines(0, 0, 0), deleted: lines(2, 0, 0), branches: 1, tickets: 0 })
  })
})
