// The diff of a pull request on the Changes screen (worfy-pr-review ticket 06; ADR-0110 and its Amendment): the
// `changes.*` handlers with the subject `pr`, called as main calls them, with the channel's schemas on both sides.
//
// - Locally, when the PR's repository is the Project's (its `origin`) and both commits are in it: the same reading git
//   as a Ticket's diff, the whole file too. git never fetches, and the index of the repository is not touched.
// - Else from GitHub, over the gh stand-in (test/fixtures/gh/gh-stub.mjs, rest.json): `pulls/{n}/files` page by page,
//   at most 30 pages of 100 (GitHub lists the first 3,000 files), a file without `patch`, the commits of the PR, a
//   commit, Since my review (`compare/{a}...{b}`). The answer is kept in memory by head: a second read asks gh nothing.
//   Every gh call is `gh api <path>` — a GET: no `--method`, no field.
//
// The repositories, the logins and the texts are made up. HOME of every git call is the temporary folder.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { GITHUB_FILES_MAX, ghApiGet } from '../../src/main/changes/github'
import { changesGitRunner, type ChangesGit } from '../../src/main/changes/git'
import { changesHandlers } from '../../src/main/ipc/changes'
import type { InvokeHandler } from '../../src/main/ipc/index'
import { fullLayout, type ProjectLayout } from '../../src/main/workflow/folder'
import { changesCommits, changesFile, changesList, changesScopes } from '../../src/shared/ipc/changes'
import type { InvokeChannel } from '../../src/shared/ipc/channels'
import { NO_GIT_MAINTENANCE } from '../git-env'
import { removeTestTree } from '../remove'
import { ghWorld, type GhWorld } from './gh-world'

let root: string

function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd,
    env: { ...process.env, ...NO_GIT_MAINTENANCE, HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function commit(dir: string, message: string, files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  gitIn(dir, 'add', '-A')
  gitIn(dir, 'commit', '-q', '-m', message)
  return gitIn(dir, 'rev-parse', 'HEAD')
}

/** A handler of `handlers` by its channel; called with the channel's schemas on both sides, as main's wrapper does. */
function caller(handlers: readonly InvokeHandler[]) {
  return async <C extends InvokeChannel>(channel: C, input: unknown): Promise<ReturnType<C['output']['parse']>> => {
    const handler = handlers.find((each) => each.channel.name === channel.name)!
    const output = await handler.handle(channel.input.parse(input) as never, {} as never)
    return channel.output.parse(output) as ReturnType<C['output']['parse']>
  }
}

const LINES = (count: number, word = 'line'): string => Array.from({ length: count }, (_, i) => `${word} ${i + 1}`).join('\n') + '\n'
const oid = (char: string): string => char.repeat(40)

/** A file of `GET …/pulls/{n}/files` as GitHub gives it. */
const ghFile = (repo: string, filename: string, fields: Record<string, unknown> = {}) => ({
  sha: oid('e'),
  filename,
  status: 'modified',
  additions: 1,
  deletions: 1,
  changes: 2,
  blob_url: `https://github.com/${repo}/blob/${oid('b')}/${filename}`,
  patch: '@@ -1,2 +1,2 @@\n keep\n-old\n+new',
  ...fields,
})

const API = 'acme/api'
const WEB = 'acme/web'
const BIG = 'acme/big'
const ghPr = { kind: 'pr', repo: API, number: 7, headOid: oid('b'), baseOid: oid('c') } as const
const REVIEWED = oid('a')
const COMMIT = oid('d')

/** What the stand-in answers: the PR of acme/api, its files of `head`, a PR of 3,000 files and more, a commit, Since my review. */
function restAnswers(head = oid('b')): Record<string, unknown> {
  const files = (repo: string, number: number, page: number) => `repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`
  const at = (filename: string, fields: Record<string, unknown> = {}) => ghFile(API, filename, { blob_url: `https://github.com/${API}/blob/${head}/${filename}`, ...fields })
  const answers: Record<string, unknown> = {
    [files(API, 7, 1)]: [at('src/net/retry.ts'), at('data/big.json', { patch: undefined, additions: 30_000, deletions: 0, changes: 30_000 }), at('img/logo.png', { status: 'modified', patch: undefined, additions: 0, deletions: 0, changes: 0 })],
    [`repos/${API}/pulls/7/commits?per_page=100&page=1`]: [
      { sha: oid('1'), commit: { message: 'First step\n\nbody', author: { name: 'Ana', date: '2026-11-19T10:00:00Z' } } },
      { sha: oid('2'), commit: { message: 'Second step', author: { name: 'Bob', date: '2026-11-19T11:00:00Z' } } },
    ],
    [`repos/${API}/commits/${COMMIT}?per_page=100&page=1`]: { sha: COMMIT, files: [ghFile(API, 'src/only-in-commit.ts')] },
    [`repos/${API}/compare/${REVIEWED}...${oid('b')}`]: { merge_base_commit: { sha: REVIEWED }, ahead_by: 12, files: [ghFile(API, 'src/since-review.ts')] },
    [files(WEB, 6, 1)]: [ghFile(WEB, 'not-fetched.ts', { blob_url: `https://github.com/${WEB}/blob/${oid('f')}/not-fetched.ts` })],
    [`repos/${WEB}/commits/${REVIEWED}?per_page=100&page=1`]: { sha: REVIEWED, files: [ghFile(WEB, 'only-in-commit.ts')] },
  }
  for (let page = 1; page <= 31; page++) answers[files(BIG, 9, page)] = Array.from({ length: 100 }, (_, i) => ghFile(BIG, `f/${page}-${i}.ts`))
  return answers
}

/** The bytes and mtime of the index and every ref file: what a write into the repository would change. */
function indexState(repo: string): string {
  const index = join(repo, '.git', 'index')
  return `${createHash('sha256').update(readFileSync(index)).digest('hex')} ${statSync(index).mtimeMs}`
}

describe('the diff of a pull request', () => {
  let repo: string
  let world: GhWorld
  let call: ReturnType<typeof caller>
  let base: string
  let first: string
  let head: string
  let later: string
  /** The head after main was merged into the PR and one commit more. */
  let merged: string
  const gitCalls: string[][] = []
  let indexBefore: string

  beforeAll(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-changes-pr-')))
    for (const name of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME']) vi.stubEnv(name, root)
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) vi.stubEnv(name, undefined)
    repo = join(root, 'web')
    mkdirSync(repo)
    gitIn(repo, 'init', '-q')
    gitIn(repo, 'remote', 'add', 'origin', `https://github.com/${WEB}.git`)
    base = commit(repo, 'start', { 'a.txt': LINES(40), 'keep.txt': 'keep\n' })
    // The PR's head, as `git fetch origin pull/5/head` would have left it before; worfy itself never fetches.
    gitIn(repo, 'checkout', '-q', '-b', 'feature')
    first = commit(repo, 'first', { 'a.txt': LINES(40).replace('line 20\n', 'line twenty\n') })
    head = commit(repo, 'second', { 'b.txt': 'new\n' })
    gitIn(repo, 'checkout', '-q', 'main')
    // main moves on after the PR was opened: its commit is not the PR's.
    later = commit(repo, 'main moves on', { 'main-only.txt': 'main\n' })
    gitIn(repo, 'checkout', '-q', '-b', 'updated', head)
    gitIn(repo, 'merge', '-q', '--no-edit', 'main')
    merged = commit(repo, 'after the merge', { 'c.txt': 'new\n' })
    gitIn(repo, 'checkout', '-q', 'main')

    world = ghWorld(join(root, 'gh'), { accounts: [] })
    writeFileSync(join(world.dir, 'rest.json'), JSON.stringify(restAnswers()))
    const reading = changesGitRunner()
    const git: ChangesGit = (cwd, args, options) => {
      gitCalls.push([...args])
      return reading(cwd, args, options)
    }
    const layout: ProjectLayout = { ...fullLayout(repo), repos: [{ name: 'web', path: repo }], finish: 'pr-green-ci', mainBranch: 'origin/main' }
    call = caller(changesHandlers({ project: async () => ({ root: repo, layout }), git, gh: () => ghApiGet(world.run, async () => ({}), repo) }))
    indexBefore = indexState(repo)
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    removeTestTree(root)
  })

  const localPr = () => ({ kind: 'pr', repo: WEB, number: 5, headOid: head, baseOid: later })

  describe('locally, when the repository is the Project’s and both commits are in it', () => {
    it('names the PR with its base, the merge-base and the scopes of a PR; read from git', async () => {
      const { repos } = await call(changesScopes, { projectId: 'p', subject: localPr() })
      expect(repos).toEqual([
        expect.objectContaining({ repo: WEB, kind: 'pr', headSha: head, base: { ref: later, from: 'pr', mergeBase: base }, scopes: ['all', 'commit', 'compare'], branches: [], error: null, source: 'git' }),
      ])
    })

    it('All changes: the PR’s commits against the merge-base, each file with the blob id of its new side; the whole file too', async () => {
      const [changes] = (await call(changesList, { projectId: 'p', subject: localPr(), scope: { kind: 'all' } })).repos
      expect(changes!.error).toBeNull()
      expect(changes!.files.map((file) => [file.path, file.status])).toEqual([
        ['a.txt', 'M'],
        ['b.txt', 'A'],
      ])
      expect(changes!.files.every((file) => /^[0-9a-f]{40}$/u.test(file.newBlob ?? ''))).toBe(true)
      const whole = (await call(changesFile, { projectId: 'p', subject: localPr(), repo: WEB, scope: { kind: 'all' }, path: 'a.txt', whole: true })).file
      expect(whole.kind === 'hunks' && whole.whole).toBe(true)
      expect(whole.kind === 'hunks' ? whole.hunks[0]!.lines.length : 0).toBe(41)
    })

    it('counts the commits since a commit as git rev-list does: those of main merged into the PR too, which its list leaves out (worfy-polish ticket 605)', async () => {
      const subject = { ...localPr(), headOid: merged }
      const { commits, since } = await call(changesCommits, { projectId: 'p', subject, repo: WEB, since: head })
      expect(commits.findIndex((each) => each.sha === head)).toBe(2)
      expect(since).toBe(3)
      expect(gitIn(repo, 'rev-list', '--count', `${head}..${merged}`)).toBe('3')
      expect((await call(changesCommits, { projectId: 'p', subject, repo: WEB, since: merged })).since).toBe(0)
      // Asked for no count, it makes none.
      expect(await call(changesCommits, { projectId: 'p', subject, repo: WEB })).not.toHaveProperty('since')
    })

    it('Commit and Since my review: one commit, and the head against the commit the review was on', async () => {
      const { commits } = await call(changesCommits, { projectId: 'p', subject: localPr(), repo: WEB })
      expect(commits.map((each) => each.sha)).toEqual([head, first])
      const [committed] = (await call(changesList, { projectId: 'p', subject: localPr(), scope: { kind: 'commit', repo: WEB, sha: first } })).repos
      expect(committed!.files.map((file) => file.path)).toEqual(['a.txt'])
      const [since] = (await call(changesList, { projectId: 'p', subject: localPr(), scope: { kind: 'compare', repo: WEB, ref: first } })).repos
      expect(since!.files.map((file) => file.path)).toEqual(['b.txt'])
    })

    it('asks gh nothing, never fetches, and leaves the index as it was', async () => {
      expect(world.calls()).toEqual([])
      expect(gitCalls.length).toBeGreaterThan(0)
      expect(gitCalls.filter((args) => args.includes('fetch'))).toEqual([])
      expect(indexState(repo)).toBe(indexBefore)
    })

    it('a head that is not in the repository is read from GitHub, never fetched', async () => {
      const subject = { kind: 'pr', repo: WEB, number: 6, headOid: oid('f'), baseOid: later }
      const [changes] = (await call(changesList, { projectId: 'p', subject, scope: { kind: 'all' } })).repos
      expect(changes!.files.map((file) => file.path)).toEqual(['not-fetched.ts'])
      expect(world.calls()).toEqual([['api', `repos/${WEB}/pulls/6/files?per_page=100&page=1`]])
      expect(gitCalls.filter((args) => args.includes('fetch'))).toEqual([])
      expect(indexState(repo)).toBe(indexBefore)
    })
  })

  // After a force-push the head is fetched, while the commit the review was on is in no checkout (worfy-polish 389).
  describe('a scope that names a commit the repository does not have, though it has the head and the base', () => {
    it.each([
      ['Since my review', { kind: 'compare' as const, repo: WEB, ref: REVIEWED }, 'since-review.ts', () => `repos/${WEB}/compare/${REVIEWED}...${head}`],
      ['Commit', { kind: 'commit' as const, repo: WEB, sha: REVIEWED }, 'only-in-commit.ts', () => `repos/${WEB}/commits/${REVIEWED}?per_page=100&page=1`],
    ])('%s is read from GitHub, the list and a file; All changes stays with git', async (_name, scope, path, asked) => {
      // The head is made in beforeAll, so its answer is added here.
      writeFileSync(join(world.dir, 'rest.json'), JSON.stringify({ ...restAnswers(), [`repos/${WEB}/compare/${REVIEWED}...${head}`]: { merge_base_commit: { sha: base }, files: [ghFile(WEB, 'since-review.ts')] } }))
      const before = world.calls().length
      const layout: ProjectLayout = { ...fullLayout(repo), repos: [{ name: 'web', path: repo }], finish: 'pr-green-ci', mainBranch: 'origin/main' }
      // Handlers of its own: the answers of GitHub are kept while they live, and a repeat has to ask again.
      const fresh = caller(changesHandlers({ project: async () => ({ root: repo, layout }), git: changesGitRunner(), gh: () => ghApiGet(world.run, async () => ({}), repo) }))
      const [list] = (await fresh(changesList, { projectId: 'p', subject: localPr(), scope })).repos
      expect(list).toMatchObject({ error: null, source: 'github', files: [{ path }] })
      expect((await fresh(changesFile, { projectId: 'p', subject: localPr(), repo: WEB, scope, path })).file).toMatchObject({ kind: 'hunks', path })
      expect(world.calls().slice(before)).toEqual([['api', asked()]])
      const [all] = (await fresh(changesList, { projectId: 'p', subject: localPr(), scope: { kind: 'all' } })).repos
      expect(all).toMatchObject({ error: null, source: 'git' })
      expect(world.calls().length).toBe(before + 1)
      expect(indexState(repo)).toBe(indexBefore)
    })
  })

  describe('from GitHub', () => {
    const start = () => world.calls().length
    /** GitHub has `head` as the head of the PR of acme/api now. */
    const pushed = (head: string): void => writeFileSync(join(world.dir, 'rest.json'), JSON.stringify(restAnswers(head)))
    beforeEach(() => pushed(oid('b')))
    /** Handlers of its own: the answers of GitHub are kept while they live, and a repeat has to ask again. */
    const freshCall = () => caller(changesHandlers({ project: async () => ({ root: repo, layout: fullLayout(repo) }), git: changesGitRunner(), gh: () => ghApiGet(world.run, async () => ({}), repo) }))

    it('names the PR with its base commit, read from GitHub; asks gh nothing for that', async () => {
      const before = start()
      const { repos } = await call(changesScopes, { projectId: 'p', subject: ghPr })
      expect(repos).toEqual([expect.objectContaining({ repo: API, kind: 'pr', headSha: oid('b'), base: { ref: oid('c'), from: 'pr', mergeBase: '' }, scopes: ['all', 'commit', 'compare'], branches: [], error: null, source: 'github' })])
      expect(world.calls().length).toBe(before)
    })

    it('All changes: the files of `pulls/{n}/files`, then each file from the same answer — the second read asks gh nothing', async () => {
      const before = start()
      const [changes] = (await call(changesList, { projectId: 'p', subject: ghPr, scope: { kind: 'all' } })).repos
      expect(changes!).toMatchObject({ repo: API, kind: 'pr', error: null, truncatedAt: null })
      expect(changes!.files.map((file) => [file.path, file.status, file.binary, file.newBlob, file.url])).toEqual([
        ['data/big.json', 'M', false, oid('e'), `https://github.com/${API}/blob/${oid('b')}/data/big.json`],
        ['img/logo.png', 'M', true, oid('e'), `https://github.com/${API}/blob/${oid('b')}/img/logo.png`],
        ['src/net/retry.ts', 'M', false, oid('e'), `https://github.com/${API}/blob/${oid('b')}/src/net/retry.ts`],
      ])
      expect(world.calls().slice(before)).toEqual([['api', `repos/${API}/pulls/7/files?per_page=100&page=1`]])

      const file = async (path: string, extra: Record<string, unknown> = {}) => (await call(changesFile, { projectId: 'p', subject: ghPr, repo: API, scope: { kind: 'all' }, path, ...extra })).file
      const retry = await file('src/net/retry.ts', { whole: true })
      expect(retry).toMatchObject({ kind: 'hunks', path: 'src/net/retry.ts', whole: false })
      expect(retry.kind === 'hunks' ? retry.hunks[0]!.lines.map((line) => [line.kind, line.text]) : []).toEqual([
        ['context', 'keep'],
        ['del', 'old'],
        ['add', 'new'],
      ])
      expect(await file('data/big.json')).toEqual({ kind: 'no-patch', path: 'data/big.json', url: `https://github.com/${API}/blob/${oid('b')}/data/big.json` })
      expect(await file('img/logo.png')).toMatchObject({ kind: 'no-patch' })
      await expect(file('src/absent.ts')).rejects.toThrow(/has no changes/u)
      await call(changesList, { projectId: 'p', subject: ghPr, scope: { kind: 'all' } })
      expect(world.calls().length).toBe(before + 1)
    })

    it('a new head is read again', async () => {
      const fresh = freshCall()
      await fresh(changesList, { projectId: 'p', subject: ghPr, scope: { kind: 'all' } })
      pushed(oid('9'))
      const before = start()
      const [changes] = (await fresh(changesList, { projectId: 'p', subject: { ...ghPr, headOid: oid('9') }, scope: { kind: 'all' } })).repos
      expect(changes!.files).toHaveLength(3)
      expect(world.calls().length).toBe(before + 1)
    })

    // `pulls/{n}/files` lists the files of the head GitHub has now, whichever head the screen shows (worfy-polish 431).
    it('a push the screen does not know yet: the files of the new head are not given for the old one, in the list or alone; the commit is named', async () => {
      const fresh = freshCall()
      const old = { ...ghPr, headOid: oid('7') }
      const [changes] = (await fresh(changesList, { projectId: 'p', subject: old, scope: { kind: 'all' } })).repos
      expect(changes).toMatchObject({ files: [], additions: 0, headSha: oid('7'), otherHead: oid('b') })
      expect(changes!.error).toBe(`GitHub lists the files of bbbbbbb for ${API}#7, not of 7777777`)
      await expect(fresh(changesFile, { projectId: 'p', subject: old, repo: API, scope: { kind: 'all' }, path: 'src/net/retry.ts' })).rejects.toThrow(/not of 7777777/u)
      // Nothing of it is kept: once GitHub has that head, its files come.
      pushed(oid('7'))
      expect((await fresh(changesList, { projectId: 'p', subject: old, scope: { kind: 'all' } })).repos[0]!.files).toHaveLength(3)
      // And those stay readable after the next push: they were kept while they were the head's.
      pushed(oid('b'))
      const [kept] = (await fresh(changesList, { projectId: 'p', subject: old, scope: { kind: 'all' } })).repos
      expect(kept).toMatchObject({ error: null })
      expect(kept!.files).toHaveLength(3)
    })

    it('a push between two pages is seen; a removed file, which links to the base, and a file without a link say nothing', async () => {
      const fresh = freshCall()
      const page = (n: number) => `repos/${API}/pulls/7/files?per_page=100&page=${n}`
      const linked = (sha: string, name: string, fields: Record<string, unknown> = {}) => ghFile(API, name, { blob_url: `https://github.com/${API}/blob/${sha}/${name}`, ...fields })
      const answer = (pages: unknown[][]): void => writeFileSync(join(world.dir, 'rest.json'), JSON.stringify(Object.fromEntries(pages.map((files, i) => [page(i + 1), files]))))
      const subject = { ...ghPr, headOid: oid('5') }
      const read = async () => (await fresh(changesList, { projectId: 'p', subject, scope: { kind: 'all' } })).repos[0]!
      const first = Array.from({ length: 100 }, (_, i) => linked(oid('5'), `a/${i}.ts`))
      answer([first, [linked(oid('6'), 'z.ts')]])
      expect(await read()).toMatchObject({ files: [], otherHead: oid('6') })
      answer([[linked(oid('c'), 'gone.ts', { status: 'removed' }), linked(oid('5'), 'renamed.ts', { status: 'renamed', previous_filename: 'was.ts' }), ghFile(API, 'module', { blob_url: null, patch: undefined })]])
      const list = await read()
      expect(list.error).toBeNull()
      expect(list.files.map((file) => file.path)).toEqual(['gone.ts', 'module', 'renamed.ts'])
    })

    it('a new base — the PR retargeted without a push — is read again (review round 1)', async () => {
      await call(changesList, { projectId: 'p', subject: ghPr, scope: { kind: 'all' } })
      const before = start()
      const [changes] = (await call(changesList, { projectId: 'p', subject: { ...ghPr, baseOid: oid('8') }, scope: { kind: 'all' } })).repos
      expect(changes!.files).toHaveLength(3)
      expect(world.calls().length).toBe(before + 1)
    })

    it('another Project is read again: its account of GitHub may not see what this one saw (review round 1)', async () => {
      const fresh = freshCall()
      const pr9 = { ...ghPr, headOid: oid('9') }
      pushed(oid('9'))
      await fresh(changesList, { projectId: 'p', subject: pr9, scope: { kind: 'all' } })
      const before = start()
      await fresh(changesList, { projectId: 'q', subject: pr9, scope: { kind: 'all' } })
      await fresh(changesCommits, { projectId: 'q', subject: pr9, repo: API })
      await fresh(changesCommits, { projectId: 'p', subject: pr9, repo: API })
      const after = world.calls().slice(before).map((args) => args[1])
      expect(after.filter((path) => path?.includes('/files'))).toHaveLength(1)
      expect(after.filter((path) => path?.includes('/commits'))).toHaveLength(2)
    })

    it('the commits of the PR, newest first; a commit; Since my review through compare', async () => {
      const before = start()
      const { commits, base } = await call(changesCommits, { projectId: 'p', subject: ghPr, repo: API })
      expect(base).toEqual({ ref: oid('c'), from: 'pr', mergeBase: '' })
      expect(commits).toEqual([
        { sha: oid('2'), short: '2222222', author: 'Bob', date: '2026-11-19T11:00:00Z', subject: 'Second step' },
        { sha: oid('1'), short: '1111111', author: 'Ana', date: '2026-11-19T10:00:00Z', subject: 'First step' },
      ])
      const [committed] = (await call(changesList, { projectId: 'p', subject: ghPr, scope: { kind: 'commit', repo: API, sha: COMMIT } })).repos
      expect(committed!.files.map((file) => file.path)).toEqual(['src/only-in-commit.ts'])
      const [since] = (await call(changesList, { projectId: 'p', subject: ghPr, scope: { kind: 'compare', repo: API, ref: REVIEWED } })).repos
      expect(since!.files.map((file) => file.path)).toEqual(['src/since-review.ts'])
      expect((await call(changesFile, { projectId: 'p', subject: ghPr, repo: API, scope: { kind: 'compare', repo: API, ref: REVIEWED }, path: 'src/since-review.ts' })).file.kind).toBe('hunks')
      expect(world.calls().slice(before)).toEqual([
        ['api', `repos/${API}/pulls/7/commits?per_page=100&page=1`],
        ['api', `repos/${API}/commits/${COMMIT}?per_page=100&page=1`],
        ['api', `repos/${API}/compare/${REVIEWED}...${oid('b')}`],
      ])
      // Since my review takes a commit, never a branch name.
      const [named] = (await call(changesList, { projectId: 'p', subject: ghPr, scope: { kind: 'compare', repo: API, ref: 'main' } })).repos
      expect(named!.error).toMatch(/commit/u)
    })

    it('the commits since a commit are counted by the compare that Since my review reads, and it is asked once; a commit GitHub does not have has no count (worfy-polish ticket 605)', async () => {
      const kept = await call(changesCommits, { projectId: 'p', subject: ghPr, repo: API })
      await call(changesList, { projectId: 'p', subject: ghPr, scope: { kind: 'compare', repo: API, ref: REVIEWED } })
      const before = start()
      expect(await call(changesCommits, { projectId: 'p', subject: ghPr, repo: API, since: REVIEWED })).toEqual({ ...kept, since: 12 })
      expect(world.calls().slice(before)).toEqual([])
      expect(await call(changesCommits, { projectId: 'p', subject: ghPr, repo: API, since: oid('e') })).toEqual({ ...kept, since: null })
    })

    it('a PR of more than 3,000 files: the first 3,000 — 30 pages of 100 — and the answer says so', async () => {
      const before = start()
      const subject = { kind: 'pr', repo: BIG, number: 9, headOid: oid('b'), baseOid: oid('c') }
      const [changes] = (await call(changesList, { projectId: 'p', subject, scope: { kind: 'all' } })).repos
      expect(changes!.files).toHaveLength(GITHUB_FILES_MAX)
      expect(changes!.truncatedAt).toBe(3_000)
      const asked = world.calls().slice(before)
      expect(asked).toHaveLength(30)
      expect(asked.at(-1)).toEqual(['api', `repos/${BIG}/pulls/9/files?per_page=100&page=30`])
    })

    it('a PR GitHub does not know: the reason of gh in the answer, no files', async () => {
      const [changes] = (await call(changesList, { projectId: 'p', subject: { ...ghPr, number: 404 }, scope: { kind: 'all' } })).repos
      expect(changes!.files).toEqual([])
      expect(changes!.error).toMatch(/HTTP 404/u)
    })

    it('every gh call of the screen is `gh api <path>`: a GET, no --method, no field', () => {
      const calls = world.calls()
      expect(calls.length).toBeGreaterThan(30)
      for (const args of calls) {
        expect(args).toHaveLength(2)
        expect(args[0]).toBe('api')
        expect(args.some((arg) => /^(?:--method|-X|-f|-F|--field|--raw-field|--input)/u.test(arg))).toBe(false)
      }
      expect(indexState(repo)).toBe(indexBefore)
    })
  })
})
