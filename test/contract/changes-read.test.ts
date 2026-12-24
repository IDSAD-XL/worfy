// The Changes screen reading the diff of a Ticket from git (src/main/ipc/changes.ts over src/main/changes/;
// worfy-changes-view ticket 02, ADR-0110), on real repositories in a temporary folder: the handlers of the
// `changes.*` channels are called as main calls them, with the channel's schemas on both sides.
//
// - A Ticket with a worktree: All changes against the merge-base with origin/main (a later commit of main is not
//   part of it), with the new files git does not track yet; Uncommitted; Commit; Compare against.
// - A Ticket in two repositories of one Project, on a branch checked out nowhere: one answer per repository.
// - Nothing is written: after every read the files of `.git` — the index, its bytes and mtime, the refs, the
//   objects, any lock file — are what they were. The worktree has a tracked file whose stat changed and whose text
//   did not, so a plain `git diff` there writes `.git/worktrees/<name>/index`; the test shows it does, so the check
//   would see such a write.
//
// - A worktree in the middle of a rebase, a repository git refuses or does not answer in, a folder outside git
//   (worfy-polish ticket 389).
//
// HOME of every git call is the temporary folder (the tester's ~/.gitconfig is never read), and the auto
// maintenance of git is off in the test's own calls (NO_GIT_MAINTENANCE): git 2.56 starts it after a commit and its
// lock file comes and goes while the test compares the files. The same tests run on the Windows runner of CI.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { gitProbe } from '../../src/main/changes/base'
import { changesGitRunner, refusal, type ChangesGit } from '../../src/main/changes/git'
import { fileDiff, listChanges, listCommits, type ChangesContext } from '../../src/main/changes/scopes'
import { nativePath, ticketSubjects } from '../../src/main/changes/subjects'
import { changesHandlers, type ChangesDeps } from '../../src/main/ipc/changes'
import type { InvokeHandler } from '../../src/main/ipc/index'
import { fullLayout, type ProjectLayout } from '../../src/main/workflow/folder'
import { changesCommits, changesFile, changesList, changesScopes } from '../../src/shared/ipc/changes'
import type { InvokeChannel } from '../../src/shared/ipc/channels'
import { NO_GIT_MAINTENANCE } from '../git-env'
import { removeTestTree } from '../remove'

/** The end of the path whose opening fails as on Windows while another program holds the file; null — none. */
const held = vi.hoisted(() => ({ path: null as string | null }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  const open: typeof real.open = async (path, ...rest) => {
    if (held.path !== null && String(path).endsWith(held.path)) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
    return real.open(path, ...rest)
  }
  return { ...real, open }
})

let root: string

function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd,
    env: { ...process.env, ...NO_GIT_MAINTENANCE, HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function write(dir: string, files: Record<string, string | Buffer>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

function commit(dir: string, message: string, files: Record<string, string | Buffer>): string {
  write(dir, files)
  gitIn(dir, 'add', '-A')
  gitIn(dir, 'commit', '-q', '-m', message)
  return gitIn(dir, 'rev-parse', 'HEAD')
}

/** Every file under `dir` with its size and mtime, and the bytes of each index: what a write would change. */
function snapshot(dir: string): { files: string[]; indexes: Record<string, string> } {
  const files: string[] = []
  const indexes: Record<string, string> = {}
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) walk(path)
      else {
        const st = statSync(path)
        const rel = relative(dir, path).split('\\').join('/')
        files.push(`${rel} ${st.size} ${st.mtimeMs}`)
        if (entry.name === 'index') indexes[rel] = readFileSync(path).toString('base64')
      }
    }
  }
  walk(dir)
  return { files: files.sort(), indexes }
}

const git = changesGitRunner()

/**
 * The reader's git runs with main's environment: for the test, HOME is the temporary folder and the system
 * configuration is not read (the Windows runner's sets core.autocrlf), as for the test's own git calls.
 */
function ownGitHome(): void {
  for (const name of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME']) vi.stubEnv(name, root)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
}

/** A handler of `handlers` by its channel; called with the channel's schemas on both sides, as main's wrapper does. */
function caller(handlers: readonly InvokeHandler[]) {
  return async <C extends InvokeChannel>(channel: C, input: unknown): Promise<ReturnType<C['output']['parse']>> => {
    const handler = handlers.find((each) => each.channel.name === channel.name)!
    const output = await handler.handle(channel.input.parse(input) as never, {} as never)
    return channel.output.parse(output) as ReturnType<C['output']['parse']>
  }
}

const SPEC = (lines: number): string => Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
const ticket = { kind: 'ticket' as const, epic: 'ep', num: 2 }

describe('a Ticket with a worktree', () => {
  let repo: string
  let tree: string
  let call: ReturnType<typeof caller>
  let deps: ChangesDeps
  let base: string
  let firstOnBranch: string
  let secondOnBranch: string
  let before: ReturnType<typeof snapshot>

  beforeAll(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-changes-read-')))
    ownGitHome()
    repo = join(root, 'repo')
    mkdirSync(repo)
    gitIn(repo, 'init', '-q')
    base = commit(repo, 'start', {
      'a.txt': SPEC(30),
      'crlf.txt': 'one\r\ntwo\r\nthree\r\n',
      'move.txt': SPEC(20),
      'run.sh': 'echo hi\n',
      'logo.bin': Buffer.from([0, 1, 2, 3]),
      'keep.txt': 'unchanged\n',
      'pnpm-lock.yaml': 'lockfileVersion: 9\n',
      '.gitattributes': 'gen/** linguist-generated\n',
      '.gitignore': '*.log\n',
      'gen/api.ts': 'export const a = 1\n',
      '.scratch/ep/issues/02-x.md': '# 02\nStatus: open\n',
    })
    // origin/main as a fetch would leave it, without a remote to fetch from.
    gitIn(repo, 'update-ref', 'refs/remotes/origin/main', base)
    gitIn(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    tree = join(root, 'worktrees', '02')
    gitIn(repo, 'worktree', 'add', '-q', '-b', 'ep/02', tree, base)
    gitIn(repo, 'branch', 'other', base)
    // main moves on after the branch: its commit is not the Ticket's.
    const later = commit(repo, 'main moves on', { 'main-only.txt': 'main\n' })
    gitIn(repo, 'update-ref', 'refs/remotes/origin/main', later)

    // The mode in the index as well: on Windows git does not read it from the file (core.fileMode is false there).
    chmodSync(join(tree, 'run.sh'), 0o755)
    gitIn(tree, 'update-index', '--chmod=+x', 'run.sh')
    gitIn(tree, 'mv', 'move.txt', 'moved ü.txt')
    firstOnBranch = commit(tree, 'first', {
      'a.txt': SPEC(30).replace('line 5\n', 'line five\n'),
      'moved ü.txt': SPEC(21),
      'crlf.txt': 'one\r\nTWO\r\nthree\r\n',
      'logo.bin': Buffer.from([0, 1, 2, 3, 4, 5]),
      'pnpm-lock.yaml': 'lockfileVersion: 9\npackages: {}\n',
      'gen/api.ts': 'export const a = 2\n',
      '.scratch/ep/issues/02-x.md': '# 02\nStatus: claimed\n',
    })
    secondOnBranch = commit(tree, 'second', { 'b c.txt': 'two words\n', 'big.txt': SPEC(2_100) })
    // Not committed: an edit, two new files (a space, Cyrillic), an ignored one.
    write(tree, { 'a.txt': SPEC(30).replace('line 5\n', 'line five\n').replace('line 20\n', 'line twenty\n'), 'new ü file.txt': 'fresh\n', 'notes/с пробелом.md': 'note\nno newline', 'debug.log': 'ignored\n' })
    // A file whose stat changed and whose text did not: git diff would refresh the index and write it back.
    const later5 = new Date(Date.now() + 120_000)
    utimesSync(join(tree, 'keep.txt'), later5, later5)

    const layout: ProjectLayout = { ...fullLayout(repo), repos: [{ name: 'repo', path: repo }], finish: 'pr-green-ci', mainBranch: 'origin/main' }
    deps = { project: async () => ({ root: repo, layout }), git }
    call = caller(changesHandlers(deps))
    before = snapshot(join(repo, '.git'))
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    removeTestTree(root)
  })

  it('names its repository, the worktree, the base and merge-base, the four scopes and the branches to compare', async () => {
    const answer = await call(changesScopes, { projectId: 'p', subject: ticket })
    expect(answer.repos).toHaveLength(1)
    const [entry] = answer.repos
    expect(entry).toMatchObject({ repo: 'repo', kind: 'worktree', branch: 'ep/02', headSha: secondOnBranch, base: { ref: 'origin/main', from: 'worktree.base', mergeBase: base }, scopes: ['all', 'uncommitted', 'commit', 'compare'], error: null })
    expect(entry!.branches).toEqual(expect.arrayContaining(['main', 'ep/02', 'other', 'origin/main']))
    expect(entry!.branches).not.toContain('origin/HEAD')
  })

  it('All changes: the branch and the work tree against the merge-base, with the new files, not main\'s later commit', async () => {
    const { repos } = await call(changesList, { projectId: 'p', subject: ticket, scope: { kind: 'all' } })
    const [changes] = repos
    expect(changes!.error).toBeNull()
    expect(changes!.base).toEqual({ ref: 'origin/main', from: 'worktree.base', mergeBase: base })
    expect(changes!.workTree).toBe(true)
    const byPath = Object.fromEntries(changes!.files.map((file) => [file.path, file]))
    expect(Object.keys(byPath).sort()).toEqual(
      ['.scratch/ep/issues/02-x.md', 'a.txt', 'b c.txt', 'big.txt', 'crlf.txt', 'gen/api.ts', 'logo.bin', 'moved ü.txt', 'new ü file.txt', 'notes/с пробелом.md', 'pnpm-lock.yaml', 'run.sh'].sort(),
    )
    expect(byPath['a.txt']).toMatchObject({ status: 'M', additions: 2, deletions: 2, untracked: false, fold: null })
    expect(byPath['moved ü.txt']).toMatchObject({ status: 'R', oldPath: 'move.txt', additions: 1, deletions: 0 })
    expect(byPath['logo.bin']).toMatchObject({ binary: true, additions: null, deletions: null })
    expect(byPath['new ü file.txt']).toMatchObject({ status: 'A', untracked: true, additions: 1, deletions: 0 })
    expect(byPath['new ü file.txt']!.newBlob).toMatch(/^[0-9a-f]{40}$/u)
    expect(byPath['.scratch/ep/issues/02-x.md']).toMatchObject({ workflow: true })
    expect(byPath['a.txt']!.workflow).toBe(false)
    expect(byPath['pnpm-lock.yaml']!.fold).toBe('lock')
    expect(byPath['gen/api.ts']!.fold).toBe('generated')
    expect(byPath['big.txt']).toMatchObject({ fold: 'large', additions: 2_100 })
    expect(byPath['run.sh']).toMatchObject({ oldMode: '100644', newMode: '100755', additions: 0, deletions: 0 })
    expect(changes!.files.map((file) => file.path)).not.toContain('keep.txt')
  })

  // worfy-changes-view ticket 09 (D3): the text to the agent says «uncommitted» only for a file that has uncommitted edits.
  it('uncommitted: false for a file only the Ticket\'s commits changed; true for one edited in the work tree and a new one; every file of Uncommitted', async () => {
    const [all] = (await call(changesList, { projectId: 'p', subject: ticket, scope: { kind: 'all' } })).repos
    const byPath = Object.fromEntries(all!.files.map((file) => [file.path, file.uncommitted]))
    expect(byPath).toMatchObject({ 'b c.txt': false, 'big.txt': false, 'crlf.txt': false, 'moved ü.txt': false, 'a.txt': true, 'new ü file.txt': true, 'notes/с пробелом.md': true })
    const [compare] = (await call(changesList, { projectId: 'p', subject: ticket, scope: { kind: 'compare', repo: 'repo', ref: 'main' } })).repos
    expect(compare!.files.find((file) => file.path === 'a.txt')!.uncommitted).toBe(true)
    expect(compare!.files.find((file) => file.path === 'b c.txt')!.uncommitted).toBe(false)
    const [uncommitted] = (await call(changesList, { projectId: 'p', subject: ticket, scope: { kind: 'uncommitted' } })).repos
    expect(uncommitted!.files.map((file) => file.uncommitted)).toEqual([true, true, true])
    const [one] = (await call(changesList, { projectId: 'p', subject: ticket, scope: { kind: 'commit', repo: 'repo', sha: firstOnBranch } })).repos
    expect(one!.files.length).toBeGreaterThan(0)
    expect(one!.files.every((file) => file.uncommitted === false)).toBe(true)
    // The read wrote nothing: the index of the worktree is as it was.
    expect(snapshot(join(repo, '.git')).indexes).toEqual(before.indexes)
  })

  // Review round 2: the answer names the head the worktree list read; the files are told against that head, not against
  // a HEAD an agent's commit moved between the two reads.
  it('uncommitted is told against the head the answer names, not against a HEAD that moved after it was read', async () => {
    const [subject] = await ticketSubjects([{ name: 'repo', path: repo }], ticket, git)
    expect(subject!.headSha).toBe(secondOnBranch)
    const asked: string[][] = []
    const watched: ChangesGit = (cwd, args, options) => {
      asked.push([...args])
      return git(cwd, args, options)
    }
    // The worktree list was read at the first commit; HEAD is the second one now.
    const context: ChangesContext = { subject: { ...subject!, headSha: firstOnBranch }, git: watched, facts: { mainBranch: 'origin/main', finish: 'pr-green-ci' }, workflowPrefix: null }
    const changes = await listChanges(context, { kind: 'all' })
    expect(changes.error).toBeNull()
    expect(changes.headSha).toBe(firstOnBranch)
    expect(asked.find((args) => args.includes('--numstat') && args.includes('--no-renames'))).toContain(firstOnBranch)
    // b c.txt came with the second commit: against the first one it is not committed.
    expect(changes.files.find((file) => file.path === 'b c.txt')!.uncommitted).toBe(true)
    expect(changes.files.find((file) => file.path === 'crlf.txt')!.uncommitted).toBe(false)
  })

  it('a file of All changes: its hunks with the numbers of both sides; CRLF, a binary file, a folded one, a new file', async () => {
    const file = async (path: string, extra: Record<string, unknown> = {}) => (await call(changesFile, { projectId: 'p', subject: ticket, repo: 'repo', scope: { kind: 'all' }, path, ...extra })).file
    const a = await file('a.txt')
    expect(a.kind).toBe('hunks')
    if (a.kind !== 'hunks') return
    const lines = a.hunks.flatMap((hunk) => hunk.lines).filter((line) => line.kind !== 'context')
    expect(lines.map((line) => [line.kind, line.oldLine, line.newLine, line.text])).toEqual([
      ['del', 5, null, 'line 5'],
      ['add', null, 5, 'line five'],
      ['del', 20, null, 'line 20'],
      ['add', null, 20, 'line twenty'],
    ])
    const whole = await file('a.txt', { whole: true })
    expect(whole.kind === 'hunks' && whole.whole && whole.hunks.flatMap((hunk) => hunk.lines).length).toBe(32)

    const crlf = await file('crlf.txt')
    expect(crlf.kind === 'hunks' && crlf.hunks[0]!.lines.map((line) => [line.kind, line.text, line.crlf])).toEqual([
      ['context', 'one', true],
      ['del', 'two', true],
      ['add', 'TWO', true],
      ['context', 'three', true],
    ])
    expect(await file('logo.bin')).toEqual({ kind: 'binary', path: 'logo.bin', oldSize: 4, newSize: 6 })
    expect(await file('big.txt')).toEqual({ kind: 'folded', path: 'big.txt', reason: 'large', lines: 2_100 })
    const shown = await file('big.txt', { expand: true })
    expect(shown.kind === 'hunks' && shown.hunks[0]!.lines.length).toBe(2_100)
    expect(await file('pnpm-lock.yaml')).toMatchObject({ kind: 'folded', reason: 'lock' })

    const renamed = await file('moved ü.txt', { oldPath: 'move.txt' })
    expect(renamed).toMatchObject({ kind: 'hunks', oldPath: 'move.txt' })
    const fresh = await file('notes/с пробелом.md', { untracked: true })
    expect(fresh.kind === 'hunks' && fresh.hunks[0]!.lines.map((line) => [line.kind, line.newLine, line.text, line.noNewline])).toEqual([
      ['add', 1, 'note', false],
      ['add', 2, 'no newline', true],
    ])
  })

  it('Uncommitted: only what is not committed, with the new files', async () => {
    const [changes] = (await call(changesList, { projectId: 'p', subject: ticket, scope: { kind: 'uncommitted' } })).repos
    expect(changes!.base).toBeNull()
    expect(changes!.files.map((file) => [file.path, file.untracked])).toEqual([
      ['a.txt', false],
      ['new ü file.txt', true],
      ['notes/с пробелом.md', true],
    ])
    expect(changes!.files[0]).toMatchObject({ additions: 1, deletions: 1 })
  })

  it('Commit: the Ticket\'s commits newest first, and one commit\'s files', async () => {
    const { commits, base: logBase } = await call(changesCommits, { projectId: 'p', subject: ticket, repo: 'repo' })
    expect(logBase.mergeBase).toBe(base)
    expect(commits.map((each) => [each.sha, each.subject])).toEqual([
      [secondOnBranch, 'second'],
      [firstOnBranch, 'first'],
    ])
    const [changes] = (await call(changesList, { projectId: 'p', subject: ticket, scope: { kind: 'commit', repo: 'repo', sha: secondOnBranch } })).repos
    expect(changes!.files.map((file) => file.path)).toEqual(['b c.txt', 'big.txt'])
    const file = (await call(changesFile, { projectId: 'p', subject: ticket, repo: 'repo', scope: { kind: 'commit', repo: 'repo', sha: secondOnBranch }, path: 'b c.txt' })).file
    expect(file.kind === 'hunks' && file.hunks[0]!.lines).toMatchObject([{ kind: 'add', newLine: 1, text: 'two words' }])
  })

  it('Compare against: another branch in place of the base', async () => {
    const [changes] = (await call(changesList, { projectId: 'p', subject: ticket, scope: { kind: 'compare', repo: 'repo', ref: 'main' } })).repos
    expect(changes!.base).toMatchObject({ ref: 'main', from: 'compare', mergeBase: base })
    expect(changes!.files.map((file) => file.path)).toContain('b c.txt')
    const [none] = (await call(changesList, { projectId: 'p', subject: ticket, scope: { kind: 'compare', repo: 'repo', ref: 'no-such-branch' } })).repos
    expect(none!.error).toMatch(/No branch no-such-branch/u)
  })

  it('wrote nothing into the repository: the index, its bytes and mtime, refs, objects and locks are as before', async () => {
    // Every read once more, with Hide whitespace too, then the comparison.
    for (const scope of [{ kind: 'all' }, { kind: 'uncommitted' }, { kind: 'commit', repo: 'repo', sha: firstOnBranch }, { kind: 'compare', repo: 'repo', ref: 'other' }]) {
      await call(changesList, { projectId: 'p', subject: ticket, scope, hideWhitespace: true })
      await call(changesFile, { projectId: 'p', subject: ticket, repo: 'repo', scope, path: 'a.txt', whole: true })
    }
    await call(changesScopes, { projectId: 'p', subject: ticket })
    const after = snapshot(join(repo, '.git'))
    expect(after.indexes).toEqual(before.indexes)
    expect(after.files).toEqual(before.files)
    expect(Object.keys(before.indexes).sort()).toEqual(['index', 'worktrees/02/index'])

    // The check sees a write: a plain git diff in the worktree refreshes the stat data and writes its index.
    execFileSync('git', ['diff'], { cwd: tree, env: { ...process.env, ...NO_GIT_MAINTENANCE, GIT_OPTIONAL_LOCKS: '0', HOME: root, USERPROFILE: root, GIT_CONFIG_NOSYSTEM: '1' }, stdio: 'ignore' })
    expect(snapshot(join(repo, '.git')).indexes['worktrees/02/index']).not.toBe(before.indexes['worktrees/02/index'])
  })

  it('refuses a command that writes before git starts', async () => {
    expect(refusal(['add', '-A'])).toMatch(/not a reading command/u)
    expect(refusal(['fetch'])).not.toBeNull()
    expect(refusal(['stash'])).not.toBeNull()
    expect(refusal(['update-index', '--refresh'])).not.toBeNull()
    expect(refusal(['hash-object', '-w', 'a.txt'])).toMatch(/-w/u)
    expect(refusal(['diff', '--output=x.patch'])).toMatch(/--output/u)
    expect(refusal(['diff', 'HEAD', '--', '--output=x'])).toBeNull()
    const refused = await git(tree, ['stash'])
    expect(refused).toMatchObject({ code: null, stdout: '' })
  })
})

describe('a Ticket in two repositories of one Project, on a branch checked out nowhere', () => {
  let api: string
  let web: string
  let call: ReturnType<typeof caller>
  let before: { api: ReturnType<typeof snapshot>; web: ReturnType<typeof snapshot> }

  beforeAll(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-changes-repos-')))
    ownGitHome()
    const repoWith = (name: string, file: string): string => {
      const dir = join(root, name)
      mkdirSync(dir)
      gitIn(dir, 'init', '-q')
      commit(dir, 'start', { [file]: 'one\n' })
      gitIn(dir, 'checkout', '-q', '-b', 'ep/03')
      commit(dir, 'ticket 03', { [file]: 'one\ntwo\n', [`${name}-new.txt`]: 'new\n' })
      gitIn(dir, 'checkout', '-q', 'main')
      return dir
    }
    api = repoWith('api', 'server.ts')
    web = repoWith('web', 'page.tsx')
    const docs = join(root, 'docs')
    mkdirSync(docs)
    gitIn(docs, 'init', '-q')
    commit(docs, 'start', { 'README.md': 'docs\n' })
    const workspace = root
    const layout: ProjectLayout = {
      ...fullLayout(workspace),
      mode: 'silent',
      workspace,
      repos: [
        { name: 'api', path: api },
        { name: 'web', path: web },
        { name: 'docs', path: docs },
      ],
      finish: 'local-green',
    }
    call = caller(changesHandlers({ project: async () => ({ root: workspace, layout }), git }))
    before = { api: snapshot(join(api, '.git')), web: snapshot(join(web, '.git')) }
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    removeTestTree(root)
  })

  it('reads only the repositories the Ticket names by its Repo: lines, and only the named one for Commit and Compare against', async () => {
    const onlyWeb = await call(changesScopes, { projectId: 'p', subject: { kind: 'ticket', epic: 'ep', num: 3, repos: ['web'] } })
    expect(onlyWeb.repos.map((entry) => entry.repo)).toEqual(['web'])
    const t03 = { kind: 'ticket' as const, epic: 'ep', num: 3 }
    const compared = await call(changesList, { projectId: 'p', subject: t03, scope: { kind: 'compare', repo: 'api', ref: 'main' } })
    expect(compared.repos.map((entry) => [entry.repo, entry.error, entry.files.map((file) => file.path)])).toEqual([['api', null, ['api-new.txt', 'server.ts']]])
    const { commits } = await call(changesCommits, { projectId: 'p', subject: t03, repo: 'web' })
    const committed = await call(changesList, { projectId: 'p', subject: t03, scope: { kind: 'commit', repo: 'web', sha: commits[0]!.sha } })
    expect(committed.repos.map((entry) => [entry.repo, entry.error, entry.files.map((file) => file.path)])).toEqual([['web', null, ['page.tsx', 'web-new.txt']]])
  })

  it('uncommitted is false for every file of a branch checked out nowhere, whatever the checkout holds uncommitted', async () => {
    write(api, { 'server.ts': 'one\nedited in the checkout of main\n' })
    const t03 = { kind: 'ticket' as const, epic: 'ep', num: 3 }
    const { repos } = await call(changesList, { projectId: 'p', subject: t03, scope: { kind: 'all' } })
    expect(repos.map((entry) => [entry.repo, entry.files.map((file) => [file.path, file.uncommitted])])).toEqual([
      ['api', [['api-new.txt', false], ['server.ts', false]]],
      ['web', [['page.tsx', false], ['web-new.txt', false]]],
    ])
    // Back as main has it, by hand: a `git checkout` would write the index the next test compares.
    write(api, { 'server.ts': 'one\n' })
  })

  it('answers per repository: the repository is the top level; one without the branch is left out', async () => {
    const t03 = { kind: 'ticket' as const, epic: 'ep', num: 3 }
    const scopes = await call(changesScopes, { projectId: 'p', subject: t03 })
    expect(scopes.repos.map((entry) => [entry.repo, entry.kind, entry.branch, entry.base?.ref, entry.base?.from, entry.scopes])).toEqual([
      ['api', 'branch', 'ep/03', 'main', 'local', ['all', 'commit', 'compare']],
      ['web', 'branch', 'ep/03', 'main', 'local', ['all', 'commit', 'compare']],
    ])
    const { repos } = await call(changesList, { projectId: 'p', subject: t03, scope: { kind: 'all' } })
    expect(repos.map((entry) => [entry.repo, entry.workTree, entry.files.map((file) => `${file.status} ${file.path} +${String(file.additions)} -${String(file.deletions)}`)])).toEqual([
      ['api', false, ['A api-new.txt +1 -0', 'M server.ts +1 -0']],
      ['web', false, ['M page.tsx +1 -0', 'A web-new.txt +1 -0']],
    ])
    expect(repos.every((entry) => entry.files.every((file) => !file.workflow))).toBe(true)
    const file = (await call(changesFile, { projectId: 'p', subject: t03, repo: 'web', scope: { kind: 'all' }, path: 'page.tsx' })).file
    expect(file.kind === 'hunks' && file.hunks[0]!.lines.map((line) => [line.kind, line.text])).toEqual([
      ['context', 'one'],
      ['add', 'two'],
    ])
    const { commits } = await call(changesCommits, { projectId: 'p', subject: t03, repo: 'api' })
    expect(commits.map((each) => each.subject)).toEqual(['ticket 03'])
    await expect(call(changesCommits, { projectId: 'p', subject: t03, repo: 'docs' })).rejects.toThrow(/no worktree or branch in docs/u)

    expect(snapshot(join(api, '.git'))).toEqual(before.api)
    expect(snapshot(join(web, '.git'))).toEqual(before.web)
  })
})

describe('the edge cases of reading: a Ticket on the checkout itself', () => {
  const WINDOWS = process.platform === 'win32'
  let edge: string
  let plain: string
  let call: ReturnType<typeof caller>
  let context: ChangesContext
  let merge: string
  let before: ReturnType<typeof snapshot>
  const t05 = { kind: 'ticket' as const, epic: 'ep', num: 5 }
  // 1 100 lines of 1 000 bytes: past FOLD_BYTES (1 MB) in fewer than FOLD_LINES (2 000) lines.
  const WIDE = Array.from({ length: 1_100 }, (_, i) => `${String(i).padStart(4, '0')} ${'x'.repeat(994)}`).join('\n') + '\n'
  const CRLF_BYTES = Buffer.from('one\r\ntwo\r\n')

  beforeAll(async () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-changes-edge-')))
    ownGitHome()
    edge = join(root, 'edge')
    mkdirSync(edge)
    gitIn(edge, 'init', '-q')
    write(edge, { 'ws.txt': 'a\n  b\n', 'mixed.txt': 'x\n  y\nz\n', 'kind.txt': 'a\nb\n', 'pic.bin': Buffer.from([0, 1, 2, 3]), '.gitignore': '*.log\n', '.gitattributes': '*.attr text\n' })
    // A link in git on Windows needs a privilege the runner does not give: the type changes are read elsewhere.
    if (!WINDOWS) symlinkSync('kind.txt', join(edge, 'link'))
    const start = commit(edge, 'start', {})
    gitIn(edge, 'update-ref', 'refs/remotes/origin/main', start)
    gitIn(edge, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    // `parallel: single`: the Ticket's branch is checked out in the checkout itself, with no worktree of its own.
    gitIn(edge, 'checkout', '-q', '-b', 'ep/05')
    commit(edge, 'wide lines', { 'wide.txt': WIDE })
    gitIn(edge, 'checkout', '-q', '-b', 'side')
    commit(edge, 'side', { 'side.txt': 's\n' })
    gitIn(edge, 'checkout', '-q', 'ep/05')
    commit(edge, 'on the branch', { 'm.txt': 'm\n' })
    gitIn(edge, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
    merge = gitIn(edge, 'rev-parse', 'HEAD')
    // Not committed: whitespace only, whitespace and a real change, a staged new file, an ignored file, a new file
    // whose `text` attribute would turn its CRLF into LF; a file that became a link, a link that became a file, a
    // binary file that became a link.
    write(edge, { 'ws.txt': 'a\n\tb\n', 'mixed.txt': 'x\n\ty\nZ\n', 'staged.txt': 'staged\n', 'debug.log': 'ignored secret\n', 'w.attr': CRLF_BYTES })
    gitIn(edge, 'add', 'staged.txt')
    if (!WINDOWS) {
      unlinkSync(join(edge, 'kind.txt'))
      symlinkSync('ws.txt', join(edge, 'kind.txt'))
      unlinkSync(join(edge, 'link'))
      writeFileSync(join(edge, 'link'), 'now a file\n')
      unlinkSync(join(edge, 'pic.bin'))
      symlinkSync('ws.txt', join(edge, 'pic.bin'))
    }
    writeFileSync(join(root, 'secret.txt'), 'outside the repository\n')

    plain = join(root, 'plain')
    mkdirSync(plain)
    gitIn(plain, 'init', '-q')
    commit(plain, 'start', { 'a.txt': 'a\n' })

    const layout: ProjectLayout = { ...fullLayout(edge), repos: [{ name: 'edge', path: edge }], finish: 'pr-green-ci', mainBranch: 'origin/main' }
    call = caller(changesHandlers({ project: async () => ({ root: edge, layout }), git }))
    const [subject] = await ticketSubjects([{ name: 'edge', path: edge }], t05, git)
    context = { subject: subject!, git, facts: { mainBranch: 'origin/main', finish: 'pr-green-ci' }, workflowPrefix: null }
    before = snapshot(join(edge, '.git'))
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    removeTestTree(root)
  })

  const file = async (scope: Record<string, unknown>, path: string, extra: Record<string, unknown> = {}) => (await call(changesFile, { projectId: 'p', subject: t05, repo: 'edge', scope, path, ...extra })).file
  const list = async (scope: Record<string, unknown>, extra: Record<string, unknown> = {}) => (await call(changesList, { projectId: 'p', subject: t05, scope, ...extra })).repos[0]!
  const lineTexts = (diff: Awaited<ReturnType<typeof file>>, withContext = true): string[] | string =>
    diff.kind === 'hunks' ? diff.hunks.flatMap((hunk) => hunk.lines.filter((line) => withContext || line.kind !== 'context').map((line) => `${line.kind} ${line.text}`)) : diff.kind

  it('takes the checkout on the Ticket\'s branch as its worktree: the work tree and Uncommitted are there', async () => {
    const [entry] = (await call(changesScopes, { projectId: 'p', subject: t05 })).repos
    expect(entry).toMatchObject({ repo: 'edge', kind: 'worktree', branch: 'ep/05', scopes: ['all', 'uncommitted', 'commit', 'compare'], error: null })
    expect(context.subject).toMatchObject({ kind: 'worktree', cwd: edge, head: 'HEAD' })
  })

  it('Uncommitted holds a staged new file as well as the work tree\'s changes', async () => {
    const changes = await list({ kind: 'uncommitted' })
    expect(changes.error).toBeNull()
    expect(changes.files.find((each) => each.path === 'staged.txt')).toMatchObject({ status: 'A', untracked: false, additions: 1, deletions: 0 })
    expect(changes.files.map((each) => each.path)).not.toContain('debug.log')
  })

  it('uncommitted: true for a file edited only in the index (staged) and in the work tree, and for a new one; false for a committed one; nothing written', async () => {
    const changes = await list({ kind: 'all' })
    expect(changes.error).toBeNull()
    const of = (path: string) => changes.files.find((each) => each.path === path)?.uncommitted
    expect([of('staged.txt'), of('ws.txt'), of('w.attr'), of('m.txt'), of('wide.txt')]).toEqual([true, true, true, false, false])
    // Hide whitespace leaves ws.txt out of the list; the others are as they were.
    const quiet = await list({ kind: 'all' }, { hideWhitespace: true })
    expect(quiet.files.find((each) => each.path === 'staged.txt')?.uncommitted).toBe(true)
    expect(quiet.files.find((each) => each.path === 'm.txt')?.uncommitted).toBe(false)
    expect(snapshot(join(edge, '.git'))).toEqual(before)
  })

  it('Hide whitespace: a change of whitespace only leaves the list, the rest of a file keeps only its real change', async () => {
    const shown = await list({ kind: 'uncommitted' })
    expect(shown.files.find((each) => each.path === 'ws.txt')).toMatchObject({ additions: 1, deletions: 1 })
    expect(shown.files.find((each) => each.path === 'mixed.txt')).toMatchObject({ additions: 2, deletions: 2 })
    const hidden = await list({ kind: 'uncommitted' }, { hideWhitespace: true })
    expect(hidden.files.map((each) => each.path)).not.toContain('ws.txt')
    expect(hidden.files.find((each) => each.path === 'mixed.txt')).toMatchObject({ additions: 1, deletions: 1 })
    expect(lineTexts(await file({ kind: 'uncommitted' }, 'mixed.txt'), false)).toEqual(['del   y', 'del z', 'add \ty', 'add Z'])
    expect(lineTexts(await file({ kind: 'uncommitted' }, 'mixed.txt', { hideWhitespace: true }), false)).toEqual(['del z', 'add Z'])
  })

  it.skipIf(WINDOWS)('a type change shows both halves: a file that became a link and a link that became a file', async () => {
    const changes = await list({ kind: 'uncommitted' })
    expect(changes.files.find((each) => each.path === 'kind.txt')).toMatchObject({ status: 'T', additions: 1, deletions: 2 })
    const kind = await file({ kind: 'uncommitted' }, 'kind.txt')
    expect(kind).toMatchObject({ kind: 'hunks', oldMode: '100644', newMode: '120000' })
    expect(lineTexts(kind)).toEqual(['del a', 'del b', 'add ws.txt'])
    const link = await file({ kind: 'uncommitted' }, 'link')
    expect(link).toMatchObject({ kind: 'hunks', oldMode: '120000', newMode: '100644' })
    expect(lineTexts(link)).toEqual(['del kind.txt', 'add now a file'])
    // A binary file that became a link: the link's own size (its target's name), not that of the file it points to.
    expect(await file({ kind: 'uncommitted' }, 'pic.bin')).toEqual({ kind: 'binary', path: 'pic.bin', oldSize: 4, newSize: 'ws.txt'.length })
  })

  it('reads a new file only when git lists it as one: never a path outside the repository or an ignored file', async () => {
    const untracked = { kind: 'uncommitted' } as const
    // `C:\Windows\win.ini` is absolute only on Windows; on macOS and Linux it is a file name, and no new file of edge.
    if (!WINDOWS) await expect(file(untracked, 'C:\\Windows\\win.ini', { untracked: true })).rejects.toThrow(/is not a new file of edge/u)
    for (const path of ['/etc/hosts', '../secret.txt', 'a/../../secret.txt', ...(WINDOWS ? ['C:\\Windows\\win.ini', 'a\\..\\..\\secret.txt'] : [])]) {
      await expect(file(untracked, path, { untracked: true }), path).rejects.toThrow(/a path inside the repository/u)
      await expect(file(untracked, 'staged.txt', { oldPath: path }), path).rejects.toThrow(/a path inside the repository/u)
      // Past the channel's schema too: the reader itself refuses.
      await expect(fileDiff(context, untracked, { path, untracked: true }), path).rejects.toThrow(/is not a path inside edge/u)
      await expect(fileDiff(context, untracked, { path: 'staged.txt', oldPath: path }), path).rejects.toThrow(/is not a path inside edge/u)
    }
    await expect(file(untracked, 'debug.log', { untracked: true })).rejects.toThrow(/debug\.log is not a new file of edge/u)
    await expect(file(untracked, 'mixed.txt', { untracked: true })).rejects.toThrow(/mixed\.txt is not a new file of edge/u)
    await expect(file(untracked, 'gone.txt', { untracked: true })).rejects.toThrow(/gone\.txt is not a new file of edge/u)
    expect(lineTexts(await file(untracked, 'w.attr', { untracked: true }))).toEqual(['add one', 'add two'])
  })

  it('hashes a new file\'s bytes as they are: no clean filter or end-of-line conversion of .gitattributes', async () => {
    const changes = await list({ kind: 'uncommitted' })
    const raw = createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${CRLF_BYTES.length}\0`), CRLF_BYTES])).digest('hex')
    expect(changes.files.find((each) => each.path === 'w.attr')).toMatchObject({ untracked: true, newBlob: raw })
  })

  it('Commit of a merge: its changes against the first parent', async () => {
    const changes = await list({ kind: 'commit', repo: 'edge', sha: merge })
    expect(changes.files.map((each) => [each.path, each.status, each.additions, each.deletions])).toEqual([['side.txt', 'A', 1, 0]])
    expect(lineTexts(await file({ kind: 'commit', repo: 'edge', sha: merge }, 'side.txt'))).toEqual(['add s'])
  })

  it('a patch past 1 MB in fewer than 2 000 lines: folded once read, whole on Show, an error past the limit of Show', async () => {
    const all = { kind: 'all' } as const
    expect((await list(all)).files.find((each) => each.path === 'wide.txt')).toMatchObject({ additions: 1_100, fold: null })
    expect(await file(all, 'wide.txt')).toEqual({ kind: 'folded', path: 'wide.txt', reason: 'large', lines: 1_100 })
    const shown = await file(all, 'wide.txt', { expand: true })
    expect(shown.kind === 'hunks' && shown.hunks.flatMap((hunk) => hunk.lines).length).toBe(1_100)
    await expect(fileDiff({ ...context, patchMaxBytes: 512 * 1024 }, all, { path: 'wide.txt' }, { expand: true })).rejects.toThrow(/wide\.txt is larger than 524288 bytes/u)
  })

  it('the probe of the base asks the real repository: origin/HEAD and whether origin is there at all', async () => {
    const withOrigin = gitProbe(edge, git)
    expect([await withOrigin.originHead(), await withOrigin.hasOrigin(), await withOrigin.exists('origin/main'), await withOrigin.exists('origin/none')]).toEqual(['origin/main', true, true, false])
    const without = gitProbe(plain, git)
    expect([await without.originHead(), await without.hasOrigin(), await without.exists('refs/heads/main')]).toEqual([null, false, true])
  })

  it('wrote nothing into the repository', async () => {
    await list({ kind: 'all' }, { hideWhitespace: true })
    await file({ kind: 'uncommitted' }, 'mixed.txt', { whole: true })
    expect(snapshot(join(edge, '.git'))).toEqual(before)
  })
})

// worfy-polish ticket 390: one file must not speak for the others, and a file only written again is not a change.
describe('files written again, new files git cannot open, new links', () => {
  const WINDOWS = process.platform === 'win32'
  const NUL = Buffer.from([0])
  let repo: string
  let asked: { args: readonly string[]; input: string | undefined }[]
  /** An answer in place of git's for the commands it picks; null — git itself. */
  let instead: ((args: readonly string[]) => Partial<Awaited<ReturnType<ChangesGit>>> | null) | null
  const t09 = { kind: 'ticket' as const, epic: 'ep', num: 9 }

  const watched: ChangesGit = async (cwd, args, options) => {
    asked.push({ args, input: options?.input })
    const own = instead?.(args) ?? null
    return own === null ? git(cwd, args, options) : { code: 0, stdout: '', bytes: 0, truncated: false, stderr: '', ...own }
  }
  const layout = (): ProjectLayout => ({ ...fullLayout(repo), repos: [{ name: 'repo', path: repo }], finish: 'pr-green-ci', mainBranch: 'main' })
  const call: ReturnType<typeof caller> = (channel, input) => caller(changesHandlers({ project: async () => ({ root: repo, layout: layout() }), git: watched }))(channel, input)
  const list = async (kind: 'all' | 'uncommitted') => (await call(changesList, { projectId: 'p', subject: t09, scope: { kind } })).repos[0]!
  const SCOPES = [{ kind: 'all' as const }, { kind: 'uncommitted' as const }, { kind: 'compare' as const, repo: 'repo', ref: 'other' }]
  const open = async (path: string, untracked = true, extra: Record<string, unknown> = {}) => (await call(changesFile, { projectId: 'p', subject: t09, repo: 'repo', scope: { kind: 'uncommitted' }, path, untracked, ...extra })).file
  const make = (...init: string[]): void => {
    mkdirSync(repo)
    gitIn(repo, 'init', '-q', ...init)
    commit(repo, 'start', { 'a.txt': 'one\ntwo\n', 'main.bin': Buffer.concat([NUL, Buffer.from('main')]), 'gone.bin': Buffer.concat([NUL, Buffer.from('gone')]) })
    gitIn(repo, 'checkout', '-q', '-b', 'ep/09')
  }
  /** Writes the file again with its own bytes, two minutes later: only its stat changes. */
  const touch = (path: string): void => {
    const later = new Date(Date.now() + 120_000)
    writeFileSync(join(repo, path), readFileSync(join(repo, path)))
    utimesSync(join(repo, path), later, later)
  }

  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-changes-one-')))
    ownGitHome()
    repo = join(root, 'repo')
    asked = []
    instead = null
    held.path = null
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    removeTestTree(root)
  })

  it('a committed file written again with the same bytes, text or binary, is not uncommitted and no change of its own', async () => {
    make()
    // Past TOUCHED_PATHS (50) binary files, so they are asked for in two goes; names git quotes in a patch header.
    const many = Array.from({ length: 55 }, (_, index) => `img/${index}.bin`)
    const names = ['с пробелом.bin', ...(WINDOWS ? [] : ['q"\n.bin'])]
    commit(repo, 'ticket', { 'a.txt': 'one\nTICKET\n', ...Object.fromEntries([...many, ...names].map((path) => [path, Buffer.concat([NUL, Buffer.from(path)])])) })
    for (const path of ['a.txt', 'main.bin', ...many, ...names]) touch(path)
    unlinkSync(join(repo, 'gone.bin'))
    const before = snapshot(join(repo, '.git'))
    expect((await list('uncommitted')).files.map((file) => [file.path, file.status])).toEqual([['gone.bin', 'D']])
    const all = await list('all')
    expect(all.error).toBeNull()
    // main.bin is main's own: written again, it is not a file of the Ticket.
    expect(all.files.map((file) => file.path).sort()).toEqual(['a.txt', 'gone.bin', ...many, ...names].sort())
    expect(all.files.filter((file) => file.uncommitted).map((file) => file.path)).toEqual(['gone.bin'])
    // A command line holds so many paths: no git gets all the 58 at once.
    expect(asked.map(({ args }) => args.length - args.indexOf('--')).filter((paths) => paths > 51)).toEqual([])
    // The next bytes are a change: of the files asked for together only the ones that differ.
    for (const path of ['img/54.bin', ...names]) writeFileSync(join(repo, path), Buffer.concat([NUL, Buffer.from('other')]))
    const edited = ['gone.bin', 'img/54.bin', ...names].sort()
    expect((await list('uncommitted')).files.map((file) => file.path).sort()).toEqual(edited)
    expect((await list('all')).files.filter((file) => file.uncommitted).map((file) => file.path).sort()).toEqual(edited)
    expect(snapshot(join(repo, '.git'))).toEqual(before)
  })

  // Told against the base of the scope, not against HEAD or the index: there the file is as it was committed.
  it('a new version of a binary file of main, committed and then written again, stays a change of the Ticket and is not uncommitted', async () => {
    make()
    commit(repo, 'ticket', { 'main.bin': Buffer.concat([NUL, Buffer.from('ticket')]) })
    touch('main.bin')
    expect((await list('all')).files.map((file) => [file.path, file.status, file.uncommitted])).toEqual([['main.bin', 'M', false]])
    expect((await list('uncommitted')).files).toEqual([])
  })

  it.each([
    ['fails', { code: null, stderr: 'git diff did not finish' }],
    ['names a file nobody asked for', { stdout: 'diff --git a/other.bin b/other.bin\nBinary files a/other.bin and b/other.bin differ\n' }],
  ])('a binary file stays in the list when the git that compares it %s', async (_, answer) => {
    make()
    touch('main.bin')
    instead = (args) => (args.includes('--patch') ? answer : null)
    expect((await list('uncommitted')).files.map((file) => file.path)).toEqual(['main.bin'])
    instead = null
    expect((await list('uncommitted')).files).toEqual([])
  })

  it('a changed binary file whose name in git is in NFD stays in the list: on macOS git looks for the NFC name it is given', async () => {
    make()
    const name = 'й.bin'.normalize('NFD')
    write(repo, { [name]: Buffer.concat([NUL, Buffer.from('one')]) })
    gitIn(repo, '-c', 'core.precomposeunicode=false', 'add', '--', name)
    gitIn(repo, 'commit', '-q', '-m', 'ticket')
    gitIn(repo, 'config', 'core.precomposeunicode', 'true')
    write(repo, { [name]: Buffer.concat([NUL, Buffer.from('other')]) })
    // git on macOS lists the name in NFC as a new file besides: only the row of the file in git is looked at.
    const tracked = async (kind: 'all' | 'uncommitted') => (await list(kind)).files.filter((file) => !file.untracked)
    expect((await tracked('uncommitted')).map((file) => [file.path, file.status])).toEqual([[name, 'M']])
    expect((await tracked('all')).map((file) => [file.path, file.uncommitted])).toEqual([[name, true]])
  })

  it('a file rewritten in a commit and then moved is uncommitted by both names: its old one is a row of All changes too', async () => {
    make()
    commit(repo, 'ticket', { 'a.txt': SPEC(40) })
    gitIn(repo, 'mv', 'a.txt', 'b.txt')
    expect((await list('all')).files.map((file) => [file.path, file.status, file.uncommitted])).toEqual([
      ['a.txt', 'D', true],
      ['b.txt', 'A', true],
    ])
  })

  it('a change of the mode alone is uncommitted, of a text and of a binary file', async () => {
    make()
    commit(repo, 'ticket', { 'run.sh': 'echo hi\n', 'tool.bin': Buffer.concat([NUL, Buffer.from('tool')]), 'still.sh': 'echo\n' })
    for (const path of ['run.sh', 'tool.bin']) {
      chmodSync(join(repo, path), 0o755)
      // On Windows git reads no mode from the file: there it is the index that has it.
      if (WINDOWS) gitIn(repo, 'update-index', '--chmod=+x', path)
    }
    const all = await list('all')
    expect(all.files.map((file) => [file.path, file.uncommitted])).toEqual([
      ['run.sh', true],
      ['still.sh', false],
      ['tool.bin', true],
    ])
    expect((await list('uncommitted')).files.map((file) => [file.path, file.oldMode, file.newMode])).toEqual([
      ['run.sh', '100644', '100755'],
      ['tool.bin', '100644', '100755'],
    ])
  })

  // git's two answers for a file it cannot open: no permission, and gone since `ls-files` named it.
  it.each([
    [128, 'error: open("yarn.lock"): Permission denied'],
    [1, "error: Could not access 'yarn.lock'"],
  ])('a new file git cannot open (exit code %i) stays on its row without counts, and the others are read', async (code, stderr) => {
    make()
    write(repo, { 'a.txt': 'one\nEDIT\n', 'new.txt': 'new\n', 'yarn.lock': 'x\n' })
    instead = (args) => (args.includes('--no-index') && args.includes('yarn.lock') ? { code, stderr } : null)
    const { error, files } = await list('uncommitted')
    expect(error).toBeNull()
    expect(files.map((file) => [file.path, file.additions, file.deletions, file.binary, file.fold])).toEqual([
      ['a.txt', 1, 1, false, null],
      ['new.txt', 1, 0, false, null],
      // Not folded as a lock file: opened, it says why.
      ['yarn.lock', null, null, false, null],
    ])
    expect(files[1]!.newBlob).toBe(gitIn(repo, 'hash-object', 'new.txt'))
    expect(files[2]!.newBlob).toBeNull()
    await expect(open('yarn.lock')).rejects.toThrow(stderr)
    // Counted, and gone when its patch is read: the reason, not «No lines changed».
    instead = (args) => (args.includes('--no-index') && args.includes('--patch') ? { code, stderr } : null)
    await expect(open('yarn.lock', true, { expand: true })).rejects.toThrow(stderr)
  })

  it.skipIf(WINDOWS || process.getuid?.() === 0)('a new file without the permission to read it hides neither the other files nor their blob ids (not on Windows or as root: chmod 000 does not lock a file there)', async () => {
    make()
    write(repo, { 'a.txt': 'one\nEDIT\n', 'секрет.txt': 'x\n', 'z.txt': 'z\n' })
    chmodSync(join(repo, 'секрет.txt'), 0)
    const before = snapshot(join(repo, '.git'))
    const { error, files } = await list('uncommitted')
    expect(error).toBeNull()
    expect(files.map((file) => [file.path, file.additions, file.binary])).toEqual([
      ['a.txt', 1, false],
      ['z.txt', 1, false],
      ['секрет.txt', null, false],
    ])
    expect(files[1]!.newBlob).toBe(gitIn(repo, 'hash-object', 'z.txt'))
    await expect(open('секрет.txt')).rejects.toThrow(/Permission denied/u)
    expect(snapshot(join(repo, '.git'))).toEqual(before)
  })

  // The same for a file git tracks: there the whole `git diff --numstat` ends with exit code 128.
  describe.skipIf(WINDOWS || process.getuid?.() === 0)('a changed file git tracks without the permission to read it (not on Windows or as root, as above)', () => {
    const lock = (...paths: string[]): void => paths.forEach((path) => chmodSync(join(repo, path), 0))
    const rows = (files: Awaited<ReturnType<typeof list>>['files']) => files.map((file) => [file.path, file.status, file.additions, file.deletions, file.binary])
    const change = (): void => {
      make()
      const many = Array.from({ length: 55 }, (_, index) => `many/${String(index).padStart(2, '0')}.txt`)
      const start = { 'locked.txt': 'x\n', 'b/yarn.lock': 'x\n', 'c.bin': Buffer.concat([NUL, Buffer.from('c')]), 'old name.txt': SPEC(40), 'spaces.txt': 'a b\n', 'touched.txt': 't\n', 'ticket.bin': Buffer.concat([NUL, Buffer.from('main')]), 'я.txt': 'я\n', ...Object.fromEntries(many.map((path) => [path, 'one\n'])) }
      gitIn(repo, 'checkout', '-q', 'main')
      commit(repo, 'files', start)
      gitIn(repo, 'branch', 'other')
      gitIn(repo, 'checkout', '-q', '-B', 'ep/09')
      // Committed by the Ticket and written again: a change against the base, not against HEAD.
      commit(repo, 'ticket', { 'ticket.bin': Buffer.concat([NUL, Buffer.from('ticket')]) })
      write(repo, { 'locked.txt': 'x\ny\n', 'b/yarn.lock': 'x\ny\n', 'c.bin': Buffer.concat([NUL, Buffer.from('cc')]), 'spaces.txt': 'a  b\n', 'я.txt': 'я\nю\n', 'new.txt': 'new\n', ...Object.fromEntries(many.map((path) => [path, 'one\ntwo\n'])) })
      gitIn(repo, 'mv', 'old name.txt', 'new name.txt')
      write(repo, { 'new name.txt': `${SPEC(40)}more\n` })
      unlinkSync(join(repo, 'gone.bin'))
      for (const path of ['touched.txt', 'main.bin', 'ticket.bin']) touch(path)
    }

    it.each([['one', ['locked.txt']], ['several', ['b/yarn.lock', 'locked.txt', 'new name.txt', 'c.bin']]])('%s: stays on its row without counts, the others are as they were, in every scope of a work tree', async (_, locked) => {
      change()
      const scopes = async (extra: Record<string, unknown> = {}) => Promise.all(SCOPES.map(async (scope) => (await call(changesList, { projectId: 'p', subject: t09, scope, ...extra })).repos[0]!))
      const before = await scopes()
      expect(before.map((repo) => repo.files.length)).toEqual([64, 63, 64])
      expect(before.map((repo) => repo.files.filter((file) => file.path === 'ticket.bin').map((file) => file.uncommitted))).toEqual([[false], [], [false]])
      // Usual reading is one `git diff` of the list, and one more of the uncommitted files outside Uncommitted.
      expect(asked.filter(({ args }) => args[0] === 'diff' && args.includes('--raw'))).toHaveLength(5)
      expect(asked.filter(({ args }) => args[0] === 'diff' && args.includes('--raw') && args.at(-1) !== '--')).toEqual([])
      lock(...locked)
      const stored = snapshot(join(repo, '.git'))
      asked = []
      const after = await scopes()
      expect(asked.map(({ args }) => args.length - args.indexOf('--')).filter((paths) => paths > 52)).toEqual([])
      expect(after.map((repo) => repo.error)).toEqual([null, null, null])
      const split = locked.includes('new name.txt')
      for (const [index, repo] of after.entries()) {
        const closed = repo.files.filter((file) => locked.includes(file.path))
        // git cannot tell a file it does not read for the renamed one: it is new, and the old one is deleted.
        expect(rows(closed)).toEqual([...locked].sort().map((path) => [path, path === 'new name.txt' ? 'A' : 'M', null, null, false]))
        expect(closed.map((file) => [file.fold, file.uncommitted, file.untracked])).toEqual(locked.map(() => [null, true, false]))
        expect(repo.files.filter((file) => !locked.includes(file.path) && !(split && file.path === 'old name.txt'))).toEqual(before[index]!.files.filter((file) => !locked.includes(file.path)))
        if (split) expect(rows(repo.files.filter((file) => file.path === 'old name.txt'))).toEqual([['old name.txt', 'D', 0, 40, false]])
      }
      for (const scope of SCOPES) await expect(call(changesFile, { projectId: 'p', subject: t09, repo: 'repo', scope, path: 'locked.txt', untracked: false })).rejects.toThrow(/Permission denied/u)
      // Hide whitespace: a file with nothing else in it leaves the list as it does without such a file.
      for (const repo of await scopes({ hideWhitespace: true })) {
        expect(repo.error).toBeNull()
        expect(repo.files.filter((file) => ['locked.txt', 'spaces.txt', 'я.txt'].includes(file.path)).map((file) => [file.path, file.additions])).toEqual([['locked.txt', null], ['я.txt', 1]])
      }
      expect(snapshot(join(repo, '.git'))).toEqual(stored)
    })

    it('in a folder at the place of a deleted or a renamed file: git is not asked for that name, as it stands for the folder too', async () => {
      make()
      gitIn(repo, 'checkout', '-q', 'main')
      commit(repo, 'files', { place: 'x\n', moved: SPEC(40), 'z.txt': 'z\n' })
      gitIn(repo, 'checkout', '-q', '-B', 'ep/09')
      gitIn(repo, 'mv', 'moved', 'kept')
      unlinkSync(join(repo, 'place'))
      write(repo, { 'place/in.txt': 'in\n', 'place/open.txt': 'open\n', 'moved/in.txt': 'in\n', 'z.txt': 'z\nz\n' })
      gitIn(repo, 'add', '-A')
      lock('place/in.txt', 'moved/in.txt')
      const { error, files } = await list('uncommitted')
      expect(error).toBeNull()
      expect(rows(files)).toEqual([
        ['kept', 'R', null, null, false],
        ['moved/in.txt', 'A', null, null, false],
        ['place', 'D', null, null, false],
        ['place/in.txt', 'A', null, null, false],
        ['place/open.txt', 'A', 1, 0, false],
        ['z.txt', 'M', 1, 0, false],
      ])
    })

    it('a name in git in NFD beside it stays in the list: on macOS git looks for the NFC name it is given', async () => {
      make()
      const name = 'й.txt'.normalize('NFD')
      write(repo, { [name]: 'one\n', 'locked.txt': 'x\n' })
      gitIn(repo, '-c', 'core.precomposeunicode=false', 'add', '-A')
      gitIn(repo, 'commit', '-q', '-m', 'ticket')
      gitIn(repo, 'config', 'core.precomposeunicode', 'true')
      write(repo, { [name]: 'one\ntwo\n', 'locked.txt': 'x\ny\n' })
      lock('locked.txt')
      const { error, files } = await list('uncommitted')
      expect(error).toBeNull()
      expect(files.filter((file) => !file.untracked).map((file) => file.path)).toEqual(['locked.txt', name])
    })

    it('a name in git that is not UTF-8 beside it stays in the list: git does not find it by the name worfy read', async () => {
      make()
      commit(repo, 'ticket', { 'locked.txt': 'x\n' })
      const blob = gitIn(repo, 'rev-parse', 'HEAD:locked.txt')
      // Only into the index and the commit: macOS makes no file of such a name.
      execFileSync('git', ['update-index', '-z', '--index-info'], { cwd: repo, input: Buffer.concat([Buffer.from(`100644 ${blob}\tcaf`), Buffer.from([0xe9]), Buffer.from('.txt\0')]) })
      gitIn(repo, 'commit', '-q', '-m', 'latin1')
      write(repo, { 'locked.txt': 'x\ny\n' })
      lock('locked.txt')
      const { error, files } = await list('uncommitted')
      expect(error).toBeNull()
      expect(rows(files)).toEqual([
        ['caf\uFFFD.txt', 'D', null, null, false],
        ['locked.txt', 'M', null, null, false],
      ])
    })

    /** The whole `git diff` of the list, and the one of the names alone that comes after its failure. */
    const isWhole = (args: readonly string[]): boolean => args.includes('--numstat') && args.at(-1) === '--'
    const isNames = (args: readonly string[]): boolean => args.includes('--raw') && !args.includes('--numstat')
    const twoFiles = (): void => {
      make()
      commit(repo, 'ticket', { 'locked.txt': 'x\n', 'z.txt': 'z\n' })
      write(repo, { 'locked.txt': 'x\ny\n', 'z.txt': 'z\nz\n' })
      lock('locked.txt')
    }

    it('is told by the files, not by the words of git; another failure of git beside it is still an error', async () => {
      twoFiles()
      instead = (args) => (isWhole(args) ? { code: 128, stderr: 'Fehler: open("locked.txt"): Keine Berechtigung' } : null)
      expect(rows((await list('uncommitted')).files)).toEqual([
        ['locked.txt', 'M', null, null, false],
        ['z.txt', 'M', 1, 0, false],
      ])
      // The names alone fail half way: a part of the list is no list.
      const zero = '0'.repeat(40)
      instead = (args) => (isNames(args) ? { code: 128, stdout: `:100644 100644 ${zero} ${zero} M\0locked.txt\0` } : null)
      expect(await list('uncommitted')).toMatchObject({ files: [], error: expect.stringMatching(/locked\.txt/u) })
      instead = null
      const blob = gitIn(repo, 'rev-parse', 'HEAD:z.txt')
      unlinkSync(join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)))
      for (const kind of ['all', 'uncommitted'] as const) expect(await list(kind)).toMatchObject({ files: [], error: expect.stringMatching(/^git diff failed: .*(?:z\.txt|[0-9a-f]{40})/u) })
    })

    it('only a file git has to read counts as one: not a link to it, not one out of the index, not one gone meanwhile', async () => {
      make()
      write(root, { 'outside.txt': 'x\n' })
      symlinkSync('nowhere', join(repo, 'link'))
      commit(repo, 'ticket', { 'gone.txt': 'g\n', 'locked.txt': 'x\n', 'out.txt': 'o\n' })
      unlinkSync(join(repo, 'link'))
      symlinkSync('../outside.txt', join(repo, 'link'))
      write(repo, { 'gone.txt': 'g\ng\n', 'locked.txt': 'x\ny\n' })
      gitIn(repo, 'rm', '-q', '--cached', 'out.txt')
      lock('locked.txt', 'out.txt', '../outside.txt')
      instead = (args) => {
        if (!isNames(args)) return null
        const stdout = gitIn(repo, '-c', 'diff.autoRefreshIndex=false', ...args)
        unlinkSync(join(repo, 'gone.txt'))
        return { stdout }
      }
      const { error, files } = await list('uncommitted')
      expect(error).toBeNull()
      expect(rows(files.filter((file) => !file.untracked))).toEqual([
        ['gone.txt', 'D', 0, 1, false],
        ['link', 'M', 1, 1, false],
        ['locked.txt', 'M', null, null, false],
        ['out.txt', 'D', 0, 1, false],
      ])
    })
  })

  // As on Windows, and runs there too: git's failure and the refusal of the system are put in place of the real ones.
  it('a changed file another program holds (EBUSY) stays on its row without counts, and the others are counted', async () => {
    make()
    commit(repo, 'ticket', { 'dir/held.txt': 'x\n', 'z.txt': 'z\n' })
    write(repo, { 'dir/held.txt': 'x\ny\n', 'z.txt': 'z\nz\n' })
    held.path = join('dir', 'held.txt')
    instead = (args) => (args.includes('--numstat') && (args.at(-1) === '--' || args.includes('dir/held.txt')) ? { code: 128, stderr: 'error: open("dir/held.txt"): Permission denied' } : null)
    const { error, files } = await list('uncommitted')
    expect(error).toBeNull()
    expect(files.map((file) => [file.path, file.status, file.additions, file.deletions, file.binary])).toEqual([
      ['dir/held.txt', 'M', null, null, false],
      ['z.txt', 'M', 1, 0, false],
    ])
  })

  it('a failure of git with every file readable stays an error: a broken object, a time limit, no names', async () => {
    make()
    write(repo, { 'a.txt': 'one\nEDIT\n' })
    const answers: [string, ReturnType<NonNullable<typeof instead>>][] = [
      ['git diff failed: git diff did not finish in 60000 ms', { code: null, stderr: 'git diff did not finish in 60000 ms' }],
      ['git diff failed: fatal: bad object', { code: 128, stderr: 'fatal: bad object' }],
    ]
    for (const [error, answer] of answers) {
      instead = (args) => (args[0] === 'diff' ? answer : null)
      asked = []
      expect(await list('uncommitted')).toMatchObject({ files: [], error })
      // Nothing more is asked of a git that did not finish.
      expect(asked.filter(({ args }) => args[0] === 'diff')).toHaveLength(answer!.code === null ? 1 : 2)
    }
    // The names come, and every file opens: it was not a file that stopped git.
    instead = (args) => (args.includes('--numstat') && args.at(-1) === '--' ? answers[1]![1] : null)
    expect(await list('uncommitted')).toMatchObject({ files: [], error: answers[1]![0] })
    instead = null
    const blob = gitIn(repo, 'rev-parse', 'HEAD:a.txt')
    chmodSync(join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), 0o644)
    unlinkSync(join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)))
    for (const kind of ['all', 'uncommitted'] as const) expect(await list(kind)).toMatchObject({ files: [], error: expect.stringMatching(/^git diff failed: .*[0-9a-f]{40}/u) })
  })

  // Making a link on Windows needs a privilege the runner does not give.
  it.skipIf(WINDOWS).each(['sha1', 'sha256'])('a new link shows its target as git does once it is added, in a repository of %s; nothing is read through it', async (format) => {
    make(`--object-format=${format}`)
    mkdirSync(join(root, 'modules'))
    write(root, { 'secret.txt': 'outside\nthe\nrepository\n' })
    const links = { node_modules: join(root, 'modules'), 'битая ссылка': 'no/such/place', 'to\nfile': '../secret.txt', 'two lines': 'папка\nb', 'ends\\': 'a\n' }
    for (const [name, target] of Object.entries(links)) symlinkSync(target, join(repo, name))
    write(repo, { 'z.txt': 'z\n' })
    const names = Object.keys(links)
    const before = snapshot(join(repo, '.git'))
    const fresh = (await list('uncommitted')).files
    const shown = await Promise.all(names.map((name) => open(name)))
    expect(snapshot(join(repo, '.git'))).toEqual(before)
    expect(fresh.map((file) => file.path).sort()).toEqual([...names, 'z.txt'].sort())
    expect(fresh.find((file) => file.path === 'node_modules')).toMatchObject({ status: 'A', untracked: true, additions: 1, deletions: 0, binary: false })
    expect(shown[0]).toMatchObject({ kind: 'hunks', newMode: '120000', hunks: [{ header: '@@ -0,0 +1 @@', lines: [{ kind: 'add', newLine: 1, text: join(root, 'modules'), noNewline: true }] }] })
    // git gets no link by its name: diff --no-index and hash-object would open what it points to.
    for (const name of names) expect(asked.filter(({ args, input }) => args.includes(name) || (args[0] === 'hash-object' && input?.includes(name.split('\n')[0]!)))).toEqual([])

    gitIn(repo, 'add', '-A')
    const added = (await list('uncommitted')).files
    const facts = (files: typeof fresh) => files.map(({ path, status, additions, deletions, binary, newBlob }) => ({ path, status, additions, deletions, binary, newBlob }))
    expect(facts(fresh)).toEqual(facts(added))
    expect(shown).toEqual(await Promise.all(names.map((name) => open(name, false))))
  })

  it.skipIf(WINDOWS)('a new file whose name git would read otherwise on stdin has its blob id, and so have the others', async () => {
    make()
    const names = ['"quoted.txt', 'Icon\r', 'line\nbreak "\\.txt', 'имя.txt', 'z.txt']
    write(repo, Object.fromEntries(names.map((name) => [name, `text of ${name}\n`])))
    const { files } = await list('uncommitted')
    expect(Object.fromEntries(files.map((file) => [file.path, file.newBlob]))).toEqual(Object.fromEntries(names.map((name) => [name, gitIn(repo, 'hash-object', '--no-filters', '--', name)])))
  })
})

// worfy-polish ticket 340: the reader's git reads the person's own configuration, and some settings change what it prints.
describe('the settings of the person\'s git', () => {
  let repo: string
  let context: ChangesContext
  let shas: string[]
  let plain: Awaited<ReturnType<typeof everything>>
  const setGit = (text: string): void => writeFileSync(join(root, '.gitconfig'), text)

  /** What the screen reads of the Ticket: its commits, the files of each commit and of the work tree, and their patches. */
  async function everything() {
    const scopes = [...shas.map((sha) => ({ kind: 'commit' as const, repo: 'repo', sha })), { kind: 'uncommitted' as const }]
    const read = []
    for (const scope of scopes) {
      const { error, files } = await listChanges(context, scope)
      read.push({ error, files, diffs: await Promise.all(files.map((file) => fileDiff(context, scope, file))) })
    }
    return { commits: (await listCommits(context)).commits, read }
  }

  beforeAll(async () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-changes-settings-')))
    ownGitHome()
    setGit('')
    repo = join(root, 'repo')
    mkdirSync(repo)
    gitIn(repo, 'init', '-q')
    const first = commit(repo, 'первый', { 'a/kind.txt': 'a\nb\n', 'a/x.txt': 'x\n' })
    gitIn(repo, 'update-ref', 'refs/remotes/origin/main', first)
    gitIn(repo, 'checkout', '-q', '-b', 'ep/08')
    // Through the index, so it is the same on Windows: a file that became a link (two patches of one path), a submodule.
    write(root, { 'target.txt': 'x.txt' })
    const link = gitIn(repo, 'hash-object', '-w', '--no-filters', join(root, 'target.txt'))
    gitIn(repo, 'update-index', '--cacheinfo', `120000,${link},a/kind.txt`)
    gitIn(repo, 'update-index', '--add', '--cacheinfo', `160000,${first},sub`)
    gitIn(repo, 'commit', '-q', '-m', 'второй')
    const second = gitIn(repo, 'rev-parse', 'HEAD')
    // A signed commit without a key: the signature is a header of the commit's object. git has no list of allowed signers
    // here, starts no program and prints «No signature» on stdout, where the check of a good signature stands too.
    write(repo, { 'a/x.txt': 'y\n' })
    gitIn(repo, 'add', 'a/x.txt')
    const signature = ['-----BEGIN SSH SIGNATURE-----', 'AAAA', '-----END SSH SIGNATURE-----'].join('\n ')
    write(root, { 'signed.txt': `tree ${gitIn(repo, 'write-tree')}\nparent ${second}\nauthor t <t@t> 1700000000 +0000\ncommitter t <t@t> 1700000000 +0000\ngpgsig ${signature}\n\nsigned\n` })
    const signed = gitIn(repo, 'hash-object', '-t', 'commit', '-w', '--no-filters', join(root, 'signed.txt'))
    gitIn(repo, 'reset', '-q', '--hard', signed)
    // In the work tree the link is a file again.
    unlinkSync(join(repo, 'a', 'kind.txt'))
    write(repo, { 'a/kind.txt': 'now a file\n' })
    shas = [signed, second, first]
    context = { subject: { repo: 'repo', checkout: repo, cwd: repo, kind: 'worktree', branch: 'ep/08', head: 'HEAD', headSha: signed }, git, facts: { mainBranch: 'origin/main', finish: 'pr-green-ci' }, workflowPrefix: null }
    plain = await everything()
  })
  afterAll(() => {
    vi.unstubAllEnvs()
    removeTestTree(root)
  })

  it('without any: the commits by their hashes, the files of each, a patch of every file', () => {
    expect(plain.commits.map((each) => [each.sha, each.subject])).toEqual([
      [shas[0], 'signed'],
      [shas[1], 'второй'],
    ])
    expect(plain.read.map(({ error, files }) => [error, files.map((file) => file.path)])).toEqual([
      [null, ['a/x.txt']],
      [null, ['a/kind.txt', 'sub']],
      [null, ['a/kind.txt', 'a/x.txt']],
      [null, ['a/kind.txt']],
    ])
    for (const { diffs } of plain.read) for (const diff of diffs) expect(diff.kind === 'hunks' && diff.hunks.length, diff.path).toBeGreaterThan(0)
  })

  it.each([
    ['log.showSignature', '[log]\nshowSignature = true\n'],
    ['log.showRoot', '[log]\nshowRoot = false\n'],
    ['i18n.logOutputEncoding', '[i18n]\nlogOutputEncoding = windows-1251\n'],
    ['diff.noprefix', '[diff]\nnoprefix = true\n'],
    // Seen only where the work tree has links: on Windows a link stays a link for git, one patch.
    ['diff.mnemonicPrefix', '[diff]\nmnemonicPrefix = true\n'],
    ['diff.srcPrefix and diff.dstPrefix', '[diff]\nsrcPrefix = old/\ndstPrefix = new/\n'],
    ['diff.submodule', '[diff]\nsubmodule = log\n'],
    ['diff.ignoreSubmodules', '[diff]\nignoreSubmodules = all\n'],
  ])('%s changes nothing the screen reads', async (_name, text) => {
    setGit(text)
    try {
      expect(await everything()).toEqual(plain)
    } finally {
      setGit('')
    }
  })
})

describe('the path of a worktree as git prints it', () => {
  // git for Windows prints `worktree D:/a/b` in `git worktree list --porcelain`; the Profile names the checkout
  // `D:\a\b`. A git stand-in prints the list, so the Windows form is checked on every OS.
  const t05 = { kind: 'ticket' as const, epic: 'ep', num: 5 }
  const listing = (...trees: [path: string, branch: string][]): ChangesGit => async (_cwd, args) =>
    args[0] === 'worktree'
      ? { code: 0, stdout: trees.map(([path, branch], at) => `worktree ${path}\nHEAD ${String(at).repeat(40)}\nbranch refs/heads/${branch}\n`).join('\n'), bytes: 0, truncated: false, stderr: '' }
      : { code: 1, stdout: '', bytes: 0, truncated: false, stderr: 'not asked' }
  // The folders of the stand-in are on no disk.
  const there = async (): Promise<boolean> => true

  it('gives the worktree as its cwd in the form of Windows on Windows, as the Profile names the checkout', async () => {
    const checkout = 'D:\\a\\_temp\\edge'
    const [subject] = await ticketSubjects([{ name: 'edge', path: checkout }], t05, listing(['D:/a/_temp/edge', 'main'], ['D:/a/_temp/edge/.claude/worktrees/05', 'ep/05']), 'win32', there)
    expect(subject).toMatchObject({ kind: 'worktree', checkout, cwd: 'D:\\a\\_temp\\edge\\.claude\\worktrees\\05', headSha: '1'.repeat(40) })
    // The checkout itself on the Ticket's branch (`parallel: single`): its cwd is the checkout, in one spelling.
    const [itself] = await ticketSubjects([{ name: 'edge', path: checkout }], t05, listing(['D:/a/_temp/edge', 'ep/05']), 'win32', there)
    expect(itself).toMatchObject({ kind: 'worktree', checkout, cwd: checkout })
  })

  it('leaves a POSIX path as git prints it, past what normalize folds', async () => {
    const [subject] = await ticketSubjects([{ name: 'edge', path: '/repo' }], t05, listing(['/repo', 'main'], ['/repo/.claude/worktrees/05', 'ep/05']), 'darwin', there)
    expect(subject).toMatchObject({ kind: 'worktree', cwd: '/repo/.claude/worktrees/05' })
    expect([nativePath('/a//b/./c', 'linux'), nativePath('D:/a/b', 'win32'), nativePath('D:\\a\\b', 'win32')]).toEqual(['/a/b/c', 'D:\\a\\b', 'D:\\a\\b'])
  })
})

// worfy-polish ticket 346: in Silent mode only the `Branch:` line names the branch, and it is not `<epic>/<NN>`.
describe('the worktree of a Ticket whose `Branch:` line names the branch, and one whose folder is gone', () => {
  const BRANCH = 'fix/login-timeout'
  const named = { epic: 'ep', num: 7, branch: BRANCH }
  let repo: string
  let tree: string

  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-changes-branch-')))
    ownGitHome()
    repo = join(root, 'repo')
    tree = join(root, 'tree')
    mkdirSync(repo)
    gitIn(repo, 'init', '-q')
    commit(repo, 'start', { 'a.txt': 'one\n' })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    removeTestTree(root)
  })

  /** All changes of the Ticket through the channels, as the screen reads them. */
  async function read(ticket: { epic: string; num: number; branch?: string }) {
    const layout: ProjectLayout = { ...fullLayout(repo), repos: [{ name: 'repo', path: repo }], finish: 'local-green', mainBranch: 'main' }
    const call = caller(changesHandlers({ project: async () => ({ root: repo, layout }), git }))
    const subject = { kind: 'ticket' as const, ...ticket }
    const { repos } = await call(changesScopes, { projectId: 'p', subject })
    const [list] = (await call(changesList, { projectId: 'p', subject, scope: { kind: 'all' } })).repos
    return repos.map((entry) => ({ kind: entry.kind, branch: entry.branch, scopes: entry.scopes, error: entry.error ?? list!.error, files: list!.files.map((file) => [file.path, file.uncommitted]) }))
  }

  const edited = [
    ['a.txt', true],
    ['new.txt', true],
  ]
  const WORKTREE_SCOPES = ['all', 'uncommitted', 'commit', 'compare']

  it('reads the worktree of the branch the line names, with what is not committed and the new files', async () => {
    gitIn(repo, 'worktree', 'add', '-q', '-b', BRANCH, tree)
    write(tree, { 'a.txt': 'one\ntwo\n', 'new.txt': 'new\n' })
    expect(await read(named)).toEqual([{ kind: 'worktree', branch: BRANCH, scopes: WORKTREE_SCOPES, error: null, files: edited }])
  })

  it('reads the checkout itself when that branch is checked out there', async () => {
    gitIn(repo, 'checkout', '-q', '-b', BRANCH)
    write(repo, { 'a.txt': 'one\ntwo\n', 'new.txt': 'new\n' })
    expect(await read(named)).toEqual([{ kind: 'worktree', branch: BRANCH, scopes: WORKTREE_SCOPES, error: null, files: edited }])
  })

  it('takes no worktree of a branch with a like name, nor that branch for a Ticket without the line', async () => {
    gitIn(repo, 'worktree', 'add', '-q', '-b', `${BRANCH}-2`, tree)
    write(tree, { 'a.txt': 'one\ntwo\n' })
    expect(await read(named)).toEqual([])
    expect(await read({ epic: 'ep', num: 7, branch: `${BRANCH}-2` })).toHaveLength(1)
    expect(await read({ epic: 'ep', num: 7 })).toEqual([])
  })

  it('of two worktrees that name the Ticket, reads the one of the `Branch:` line', async () => {
    gitIn(repo, 'worktree', 'add', '-q', '-b', 'ep/07', join(root, 'earlier'))
    gitIn(repo, 'worktree', 'add', '-q', '-b', BRANCH, tree)
    write(tree, { 'new.txt': 'new\n' })
    expect(await read(named)).toMatchObject([{ kind: 'worktree', branch: BRANCH, files: [['new.txt', true]] }])
  })

  // git lists a worktree whose folder was deleted until `git worktree prune`; a locked one without the mark `prunable`.
  it.each([
    ['deleted by hand', false],
    ['deleted by hand while the worktree is locked', true],
  ])('reads the commits of the branch when the folder of its worktree is %s', async (_name, locked) => {
    gitIn(repo, 'worktree', 'add', '-q', '-b', 'ep/07', tree)
    commit(tree, 'work', { 'b.txt': 'work\n' })
    if (locked) gitIn(repo, 'worktree', 'lock', tree)
    removeTestTree(tree)
    expect(gitIn(repo, 'worktree', 'list', '--porcelain')).toContain('refs/heads/ep/07')
    expect(await read({ epic: 'ep', num: 7 })).toEqual([{ kind: 'branch', branch: 'ep/07', scopes: ['all', 'commit', 'compare'], error: null, files: [['b.txt', false]] }])
  })

  // Inside the checkout git would walk up from such a folder and give the checkout's own changes as the Ticket's.
  it('reads the commits of the branch when the folder is there again without its `.git`', async () => {
    const inside = join(repo, '.claude', 'worktrees', '07')
    gitIn(repo, 'worktree', 'add', '-q', '-b', 'ep/07', inside)
    commit(inside, 'work', { 'b.txt': 'work\n' })
    removeTestTree(inside)
    write(inside, { 'left.log': 'left over\n' })
    expect(await read({ epic: 'ep', num: 7 })).toMatchObject([{ kind: 'branch', error: null, files: [['b.txt', false]] }])
  })

  // `git worktree list` names the git directory, not the checkout, as the main worktree of these (worfy-polish 346, review).
  describe('a checkout whose git directory lies elsewhere', () => {
    /** A repository with the submodule `sub`, whose git directory is `.git/modules/sub` of it; the path of the submodule. */
    function submodule(): string {
      const above = join(root, 'super')
      mkdirSync(above)
      gitIn(above, 'init', '-q')
      gitIn(above, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', repo, 'sub')
      return join(above, 'sub')
    }

    it.each([['ep/07'], [BRANCH]])('reads a submodule on %s with what is not committed', async (branch) => {
      repo = submodule()
      gitIn(repo, 'checkout', '-q', '-b', branch)
      write(repo, { 'a.txt': 'one\ntwo\n', 'new.txt': 'new\n' })
      expect(await read(named)).toEqual([{ kind: 'worktree', branch, scopes: WORKTREE_SCOPES, error: null, files: edited }])
      const [subject] = await ticketSubjects([{ name: 'repo', path: repo }], named, git)
      expect(subject!.cwd).toBe(repo)
    })

    it('reads a checkout made with --separate-git-dir with what is not committed', async () => {
      repo = join(root, 'apart')
      gitIn(root, 'init', '-q', '--separate-git-dir', join(root, 'apart.git'), repo)
      commit(repo, 'start', { 'a.txt': 'one\n' })
      gitIn(repo, 'checkout', '-q', '-b', 'ep/07')
      write(repo, { 'a.txt': 'one\ntwo\n', 'new.txt': 'new\n' })
      expect(await read(named)).toEqual([{ kind: 'worktree', branch: 'ep/07', scopes: WORKTREE_SCOPES, error: null, files: edited }])
    })

    it('reads the submodule when the Project is a linked worktree of it on another branch', async () => {
      const sub = submodule()
      gitIn(sub, 'checkout', '-q', '-b', 'ep/07')
      write(sub, { 'a.txt': 'one\ntwo\n', 'new.txt': 'new\n' })
      gitIn(sub, 'worktree', 'add', '-q', '-b', 'other', tree)
      repo = tree
      expect(await read(named)).toEqual([{ kind: 'worktree', branch: 'ep/07', scopes: WORKTREE_SCOPES, error: null, files: edited }])
      expect((await ticketSubjects([{ name: 'repo', path: repo }], named, git))[0]!.cwd).toBe(sub)
    })

    it('reads a Project that is a linked worktree of a bare repository, and a branch checked out in no folder as a branch', async () => {
      const bare = join(root, 'bare.git')
      gitIn(root, 'clone', '-q', '--bare', repo, bare)
      gitIn(bare, 'branch', 'ep/08', 'main')
      gitIn(bare, 'worktree', 'add', '-q', '-b', 'ep/07', tree)
      repo = tree
      write(tree, { 'a.txt': 'one\ntwo\n', 'new.txt': 'new\n' })
      expect(await read(named)).toEqual([{ kind: 'worktree', branch: 'ep/07', scopes: WORKTREE_SCOPES, error: null, files: edited }])
      expect(await read({ epic: 'ep', num: 8 })).toMatchObject([{ kind: 'branch', branch: 'ep/08', error: null, files: [] }])
    })
  })

  // git lists such a worktree `detached`; the branch still points to the commits before the rebase (worfy-polish 389).
  describe('a worktree in the middle of a rebase', () => {
    /** The Ticket's two commits on `branch` in `tree`, then a commit of main the first of them does not conflict with. */
    function diverged(branch: string): { onto: string } {
      gitIn(repo, 'worktree', 'add', '-q', '-b', branch, tree)
      commit(tree, 'work', { 'b.txt': 'work\n' })
      commit(tree, 'edit', { 'a.txt': 'TICKET\n' })
      return { onto: commit(repo, 'main moves on', { 'a.txt': 'MAIN\n' }) }
    }
    const stopped = (dir: string, ...options: string[]): void => expect(() => gitIn(dir, 'rebase', ...options, 'main')).toThrow()

    it.each([
      ['git rebase --merge', '--merge', 'rebase-merge'],
      ['git rebase --apply', '--apply', 'rebase-apply'],
    ])('reads the worktree %s stopped in, from the HEAD the rebase has reached', async (_name, option, state) => {
      const { onto } = diverged('ep/07')
      stopped(tree, option)
      const gitDir = gitIn(tree, 'rev-parse', '--absolute-git-dir')
      expect(readFileSync(join(gitDir, state, 'head-name'), 'utf8').trim()).toBe('refs/heads/ep/07')
      write(tree, { 'a.txt': 'RESOLVED\n', 'new.txt': 'new\n' })
      const before = snapshot(join(repo, '.git'))

      const resolved = [
        ['a.txt', true],
        ['b.txt', false],
        ['new.txt', true],
      ]
      expect(await read({ epic: 'ep', num: 7 })).toEqual([{ kind: 'worktree', branch: 'ep/07', scopes: WORKTREE_SCOPES, error: null, files: resolved }])
      const layout: ProjectLayout = { ...fullLayout(repo), repos: [{ name: 'repo', path: repo }], finish: 'local-green', mainBranch: 'main' }
      const call = caller(changesHandlers({ project: async () => ({ root: repo, layout }), git }))
      const at = { projectId: 'p', subject: { kind: 'ticket' as const, epic: 'ep', num: 7 } }
      const [entry] = (await call(changesScopes, at)).repos
      expect(entry).toMatchObject({ headSha: gitIn(tree, 'rev-parse', 'HEAD'), base: { mergeBase: onto } })
      expect(entry!.headSha).not.toBe(gitIn(repo, 'rev-parse', 'ep/07'))
      expect((await call(changesCommits, { ...at, repo: 'repo' })).commits.map((each) => each.subject)).toEqual(['work'])
      expect((await call(changesList, { ...at, scope: { kind: 'uncommitted' } })).repos[0]!.files.map((file) => file.path)).toEqual(['a.txt', 'new.txt'])
      expect(snapshot(join(repo, '.git'))).toEqual(before)
    })

    it('of a Ticket whose `Branch:` line names the branch, over another worktree on `<epic>/<NN>`', async () => {
      gitIn(repo, 'worktree', 'add', '-q', '-b', 'ep/07', join(root, 'earlier'))
      diverged(BRANCH)
      stopped(tree)
      expect(await read(named)).toMatchObject([{ kind: 'worktree', branch: BRANCH, error: null }])
      // Without the line that branch is nobody's, and the other worktree is the Ticket's.
      expect(await read({ epic: 'ep', num: 7 })).toMatchObject([{ kind: 'worktree', branch: 'ep/07', error: null }])
    })

    it('of the checkout itself, of one whose git directory lies elsewhere, of a submodule, of a worktree of a bare repository', async () => {
      const apart = join(root, 'apart')
      gitIn(root, 'init', '-q', '--separate-git-dir', join(root, 'apart.git'), apart)
      commit(apart, 'start', { 'a.txt': 'one\n' })
      const above = join(root, 'super')
      gitIn(root, 'init', '-q', above)
      gitIn(above, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', repo, 'sub')
      gitIn(root, 'clone', '-q', '--bare', repo, join(root, 'bare.git'))
      gitIn(join(root, 'bare.git'), 'worktree', 'add', '-q', tree, 'main')
      for (const checkout of [repo, apart, join(above, 'sub'), tree]) {
        gitIn(checkout, 'checkout', '-q', '-b', 'ep/07')
        commit(checkout, 'edit', { 'a.txt': 'TICKET\n' })
        gitIn(checkout, 'checkout', '-q', 'main')
        commit(checkout, 'main moves on', { 'a.txt': 'MAIN\n' })
        gitIn(checkout, 'checkout', '-q', 'ep/07')
        stopped(checkout)
        repo = checkout
        expect(await read({ epic: 'ep', num: 7 })).toMatchObject([{ kind: 'worktree', branch: 'ep/07', error: null, files: [['a.txt', true]] }])
        expect((await ticketSubjects([{ name: 'repo', path: checkout }], named, git))[0]!.cwd).toBe(checkout)
      }
    })

    it('a detached HEAD without a rebase of the Ticket is nobody’s worktree: the commits of the branch are read', async () => {
      diverged('ep/07')
      const asBranch = [{ kind: 'branch', branch: 'ep/07', scopes: ['all', 'commit', 'compare'], error: null, files: [['a.txt', false], ['b.txt', false]] }]
      gitIn(tree, 'checkout', '-q', '--detach')
      write(tree, { 'new.txt': 'new\n' })
      expect(await read({ epic: 'ep', num: 7 })).toEqual(asBranch)
      // A rebase of the detached HEAD names no branch (`head-name` is «detached HEAD»).
      stopped(tree)
      expect(await read({ epic: 'ep', num: 7 })).toEqual(asBranch)
    })

    it('found by the relative path of its git directory, past a state no one can read', async () => {
      diverged('ep/07')
      stopped(tree)
      const gitDir = gitIn(tree, 'rev-parse', '--absolute-git-dir')
      // What git 2.48 writes with worktree.useRelativePaths.
      writeFileSync(join(gitDir, 'gitdir'), `${relative(gitDir, join(tree, '.git'))}\n`)
      gitIn(repo, 'worktree', 'add', '-q', '--detach', join(root, 'review'))
      mkdirSync(join(repo, '.git', 'worktrees', 'review', 'rebase-merge', 'head-name'), { recursive: true })
      writeFileSync(join(repo, '.git', 'worktrees', 'stray'), '')
      expect(await ticketSubjects([{ name: 'repo', path: repo }], { epic: 'ep', num: 7 }, git)).toMatchObject([{ kind: 'worktree', cwd: tree, branch: 'ep/07', headSha: gitIn(tree, 'rev-parse', 'HEAD') }])
    })

    it('git refuses its folder: the words of git, not the commits from before the rebase', async () => {
      diverged('ep/07')
      stopped(tree)
      const refusing: ChangesGit = async (cwd, args, options) => (cwd === tree ? { code: 128, stdout: '', bytes: 0, truncated: false, stderr: 'fatal: detected dubious ownership' } : git(cwd, args, options))
      expect(await ticketSubjects([{ name: 'repo', path: repo }], { epic: 'ep', num: 7 }, refusing)).toMatchObject([{ branch: 'ep/07', headSha: '', error: 'git rev-parse failed: fatal: detected dubious ownership' }])
    })

    it('left behind for another branch in the same folder: the commits of the Ticket’s branch are read', async () => {
      diverged('ep/07')
      stopped(tree)
      gitIn(tree, 'reset', '-q', '--hard')
      gitIn(tree, 'checkout', '-q', '-b', 'other')
      expect(readFileSync(join(gitIn(tree, 'rev-parse', '--absolute-git-dir'), 'rebase-merge', 'head-name'), 'utf8')).toContain('ep/07')
      expect(await read({ epic: 'ep', num: 7 })).toMatchObject([{ kind: 'branch', branch: 'ep/07', error: null }])
    })

    it('is nobody’s for another Ticket, and its deleted folder is not taken for the detached checkout', async () => {
      diverged('ep/07')
      stopped(tree)
      expect(await read({ epic: 'ep', num: 8 })).toEqual([])
      removeTestTree(tree)
      gitIn(repo, 'checkout', '-q', '--detach')
      expect(await read({ epic: 'ep', num: 7 })).toMatchObject([{ kind: 'branch', branch: 'ep/07', error: null }])
    })

    it('runs git as many times with twelve detached worktrees as with one', async () => {
      gitIn(repo, 'branch', 'ep/07')
      let runs = 0
      const counting: ChangesGit = (cwd, args, options) => {
        runs += 1
        return git(cwd, args, options)
      }
      const runsOf = async (kind: 'branch' | 'worktree'): Promise<number> => {
        runs = 0
        expect(await ticketSubjects([{ name: 'repo', path: repo }], { epic: 'ep', num: 7 }, counting)).toMatchObject([{ kind }])
        return runs
      }
      const detached = (from: number, to: number): void => {
        for (let at = from; at <= to; at++) gitIn(repo, 'worktree', 'add', '-q', '--detach', join(root, `review-${at}`))
      }
      detached(1, 1)
      const one = await runsOf('branch')
      detached(2, 12)
      expect(await runsOf('branch')).toBe(one)
      // The Ticket's own worktree is in the list: nothing else is asked.
      gitIn(repo, 'worktree', 'add', '-q', tree, 'ep/07')
      expect(await runsOf('worktree')).toBe(1)
    })
  })

  // «No worktree or branch» is said only when git said so (worfy-polish 389).
  describe('a repository git does not read', () => {
    const t07 = { kind: 'ticket' as const, epic: 'ep', num: 7 }
    const DUBIOUS = "fatal: detected dubious ownership in repository at '/x/api'\nTo add an exception for this directory, call:"
    /** What a failed run answers: git's exit code (null when it was stopped) and its words. */
    const answer = (code: number | null, stderr: string) => ({ code, stdout: '', bytes: 0, truncated: false, stderr })

    /** The channels over the repositories `api`, whose git is `broken`, and `web`, which is read. */
    function two(broken: ChangesGit) {
      const web = join(root, 'web')
      const api = join(root, 'api')
      for (const folder of [web, api]) gitIn(root, 'clone', '-q', repo, folder)
      gitIn(web, 'checkout', '-q', '-b', 'ep/07')
      write(web, { 'a.txt': 'one\ntwo\n' })
      const layout: ProjectLayout = { ...fullLayout(root), repos: [{ name: 'api', path: api }, { name: 'web', path: web }], finish: 'local-green', mainBranch: 'main' }
      const stand: ChangesGit = (cwd, args, options) => (cwd === api ? broken(cwd, args, options) : git(cwd, args, options))
      return { api, call: caller(changesHandlers({ project: async () => ({ root, layout }), git: stand })) }
    }

    it.each([
      ['refuses the folder of another owner', answer(128, DUBIOUS), "git worktree failed: fatal: detected dubious ownership in repository at '/x/api'"],
      ['did not finish in time', answer(null, 'git worktree did not finish in 60000 ms'), 'git worktree failed: git worktree did not finish in 60000 ms'],
      ['says nothing', answer(1, ''), 'git worktree failed: exit code 1'],
    ])('git %s: the repository comes with the words of git, the other one is read', async (_name, failed, error) => {
      const asked: string[] = []
      const { api, call } = two(async (_cwd, args) => {
        asked.push(args[0]!)
        return failed
      })
      const scopes = (await call(changesScopes, { projectId: 'p', subject: t07 })).repos
      expect(scopes).toMatchObject([
        { repo: 'api', kind: 'branch', branch: 'ep/07', headSha: '', base: null, scopes: ['all'], branches: [], error, checkout: api, worktree: '' },
        { repo: 'web', kind: 'worktree', branch: 'ep/07', error: null },
      ])
      // A git that was stopped is not asked again: it could hang as long.
      expect(asked).toEqual(failed.code === null ? ['worktree'] : ['worktree', 'rev-parse'])
      for (const kind of ['all', 'uncommitted'] as const) {
        const lists = (await call(changesList, { projectId: 'p', subject: t07, scope: { kind } })).repos
        expect(lists.map((list) => [list.repo, list.error, list.files.map((file) => file.path)])).toEqual([
          ['api', error, []],
          ['web', null, ['a.txt']],
        ])
      }
      await expect(call(changesCommits, { projectId: 'p', subject: t07, repo: 'api' })).rejects.toThrow(error)
      await expect(call(changesFile, { projectId: 'p', subject: t07, repo: 'api', scope: { kind: 'all' }, path: 'a.txt' })).rejects.toThrow(error)
    })

    it('git lists the worktrees but not the branches: the same', async () => {
      const { call } = two(async (cwd, args) => (args[0] === 'for-each-ref' ? answer(128, 'fatal: unexpected line in .git/packed-refs') : git(cwd, args)))
      const [entry] = (await call(changesScopes, { projectId: 'p', subject: t07 })).repos
      expect(entry).toMatchObject({ repo: 'api', error: 'git for-each-ref failed: fatal: unexpected line in .git/packed-refs' })
      // The branch of the `Branch:` line is the name shown.
      const [byLine] = (await call(changesScopes, { projectId: 'p', subject: { ...t07, branch: BRANCH } })).repos
      expect(byLine).toMatchObject({ repo: 'api', branch: BRANCH })
    })

    it('git stops answering after the list of the worktrees, or refuses a folder below the top of a repository', async () => {
      const slow = (option: string) => two(async (cwd, args) => (args[1] === option ? answer(null, 'git rev-parse did not finish in 60000 ms') : git(cwd, args)))
      for (const option of ['--git-common-dir', '--show-toplevel']) {
        const { call } = slow(option)
        expect((await call(changesScopes, { projectId: 'p', subject: t07 })).repos[0]).toMatchObject({ repo: 'api', error: 'git rev-parse failed: git rev-parse did not finish in 60000 ms' })
        for (const folder of ['web', 'api']) removeTestTree(join(root, folder))
      }
      const below = join(repo, 'below')
      mkdirSync(below)
      expect(await ticketSubjects([{ name: 'below', path: below }], t07, async () => answer(128, DUBIOUS))).toMatchObject([{ repo: 'below', error: expect.stringContaining('dubious ownership') }])
    })

    it('a checkout whose folder is gone, and one whose `.git` leads nowhere', async () => {
      // git's words in English, whatever the tester's language.
      vi.stubEnv('LC_ALL', 'C')
      const gone = join(root, 'gone')
      const torn = join(root, 'torn')
      write(torn, { '.git': `gitdir: ${join(root, 'nowhere')}\n` })
      const subjects = await ticketSubjects([{ name: 'gone', path: gone }, { name: 'torn', path: torn }], t07, git)
      expect(subjects.map(({ repo: name, error }) => [name, error])).toEqual([
        ['gone', `Project folder not found: ${gone}`],
        // Which words depends on the version of git: "not a git repository", or "gitfile does not point to a valid repository".
        ['torn', expect.stringMatching(/^git worktree failed: fatal: .*repository/u)],
      ])
    })

    it('a folder outside git, one with no branch of the Ticket and a bare repository beside its worktrees are left out, as before', async () => {
      const plain = join(root, 'plain')
      const beside = join(root, 'beside')
      mkdirSync(plain)
      gitIn(root, 'clone', '-q', '--bare', repo, join(beside, '.bare'))
      write(beside, { '.git': 'gitdir: ./.bare\n' })
      expect(await ticketSubjects([plain, repo, beside].map((path) => ({ name: path, path })), t07, git)).toEqual([])
    })
  })

  it('does not read a repository around the folder left of a worktree, on a branch of the same name', async () => {
    const around = join(root, 'around')
    mkdirSync(around)
    gitIn(around, 'init', '-q')
    commit(around, 'start', { 'theirs.txt': 'one\n' })
    gitIn(around, 'checkout', '-q', '-b', 'ep/07')
    write(around, { 'theirs.txt': 'one\ntwo\n' })
    const left = join(around, 'left')
    gitIn(repo, 'worktree', 'add', '-q', '-b', 'ep/07', left)
    commit(left, 'work', { 'b.txt': 'work\n' })
    removeTestTree(left)
    write(left, { 'left.log': 'left over\n' })
    expect(await read({ epic: 'ep', num: 7 })).toMatchObject([{ kind: 'branch', error: null, files: [['b.txt', false]] }])
  })

  it('reads the commits of the branch when a file lies at the place of its worktree', async () => {
    gitIn(repo, 'worktree', 'add', '-q', '-b', 'ep/07', tree)
    commit(tree, 'work', { 'b.txt': 'work\n' })
    removeTestTree(tree)
    writeFileSync(tree, 'a file\n')
    expect(await read({ epic: 'ep', num: 7 })).toMatchObject([{ kind: 'branch', error: null, files: [['b.txt', false]] }])
  })

  // Windows keeps no such mode, and root reads the folder all the same.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('keeps a worktree whose folder cannot be read, and says the error of git', async () => {
    gitIn(repo, 'worktree', 'add', '-q', '-b', 'ep/07', tree)
    chmodSync(tree, 0o000)
    try {
      const [entry] = await read({ epic: 'ep', num: 7 })
      expect(entry).toMatchObject({ kind: 'worktree', branch: 'ep/07', files: [] })
      expect(entry!.error).not.toBeNull()
    } finally {
      chmodSync(tree, 0o755)
    }
  })
})

// A file name with `:` or `\` is a plain name on macOS and Linux; Windows cannot hold one, so there is nothing to read.
describe.skipIf(process.platform === 'win32')('file names that are absolute or split only on Windows, on macOS and Linux', () => {
  let names: string
  let call: ReturnType<typeof caller>
  const t06 = { kind: 'ticket' as const, epic: 'ep', num: 6 }
  const TRACKED = [':lead.txt', 'back\\..\\slash.txt', 'c:notes.md']

  beforeAll(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-changes-names-')))
    ownGitHome()
    names = join(root, 'names')
    mkdirSync(names)
    gitIn(names, 'init', '-q')
    commit(names, 'start', Object.fromEntries(TRACKED.map((path) => [path, 'one\n'])))
    gitIn(names, 'checkout', '-q', '-b', 'ep/06')
    write(names, { ...Object.fromEntries(TRACKED.map((path) => [path, 'one\ntwo\n'])), 'x:new.txt': 'new\n' })
    const layout: ProjectLayout = { ...fullLayout(names), repos: [{ name: 'names', path: names }], finish: 'local-green' }
    call = caller(changesHandlers({ project: async () => ({ root: names, layout }), git }))
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    removeTestTree(root)
  })

  const lines = (diff: { kind: string; hunks?: { lines: { kind: string; text: string }[] }[] }): string[] =>
    (diff.hunks ?? []).flatMap((hunk) => hunk.lines.filter((line) => line.kind !== 'context').map((line) => `${line.kind} ${line.text}`))

  it('lists them and opens each through changes.file: tracked and changed, and a new file', async () => {
    const [changes] = (await call(changesList, { projectId: 'p', subject: t06, scope: { kind: 'uncommitted' } })).repos
    expect(changes!.error).toBeNull()
    expect(changes!.files.map((each) => each.path)).toEqual([...TRACKED, 'x:new.txt'].sort())
    for (const path of TRACKED) {
      const { file } = await call(changesFile, { projectId: 'p', subject: t06, repo: 'names', scope: { kind: 'uncommitted' }, path })
      expect(file.kind, path).toBe('hunks')
      expect(lines(file), path).toEqual(['add two'])
    }
    const { file } = await call(changesFile, { projectId: 'p', subject: t06, repo: 'names', scope: { kind: 'uncommitted' }, path: 'x:new.txt', untracked: true })
    expect(lines(file)).toEqual(['add new'])
  })
})
