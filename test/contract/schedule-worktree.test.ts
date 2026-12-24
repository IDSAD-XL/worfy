// The worktree of a scheduled run (worfy-schedules ticket 06; ADR-0118, item 7; the Amendment of ADR-0005), with real
// git in a temporary repository whose `origin` is a folder next to it, so `git fetch` needs no network:
// - the branch `schedule/<slug>/<YYYY-MM-DD-HHmm>` in the time zone of the rule, the folder
//   `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>`, the base `origin/<default branch>` just fetched, no
//   upstream, and no hook of the repository run;
// - without the network the base is the local default branch, and the run says so;
// - after the run a clean worktree goes with its branch; one with a commit, a change, a new or an ignored file stays,
//   and a branch with commits is never deleted;
// - no git command of the run starts a hook of the repository, and a fetch keeps the Project's own core.sshCommand.
// Paths are joined by the platform's rules: the same test runs on the Windows runner.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { gitRun, gitWorktrees, runBranch, runWorktreePath, type KeptWorktrees, type MadeWorktree, type RunWorktrees } from '../../src/main/schedules/run'
import { removeTestTree } from '../remove'

/** 07:40 in Berlin on 4 December 2026: 06:40 UTC. */
const PLANNED = Date.UTC(2026, 11, 4, 6, 40)
const ZONE = 'Europe/Berlin'

let scratch: string
let origin: string
let project: string
let worktrees: RunWorktrees & KeptWorktrees

const gitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_CONFIG_GLOBAL: join(scratch, 'global-config'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_PARAMETERS: '', XDG_CONFIG_HOME: undefined })
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'maintenance.auto=false', ...args], { cwd, env: gitEnv(), encoding: 'utf8' }).trim()

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-sch06-')))
  origin = join(scratch, 'origin')
  project = join(scratch, 'project')
  writeFileSync(join(scratch, 'global-config'), '[user]\n\tname = demo\n\temail = demo@example.invalid\n')
  mkdirSync(origin)
  git(origin, 'init', '-q')
  writeFileSync(join(origin, 'a.txt'), 'a\n')
  writeFileSync(join(origin, '.gitignore'), '.claude/\n')
  git(origin, 'add', '.')
  git(origin, 'commit', '-q', '-m', 'first')
  git(scratch, 'clone', '-q', origin, project)
  // A commit the Project's checkout has not fetched yet: the run's base must be it.
  writeFileSync(join(origin, 'b.txt'), 'b\n')
  git(origin, 'add', '.')
  git(origin, 'commit', '-q', '-m', 'second')
  worktrees = gitWorktrees({ git: gitRun(gitEnv()), noHooks: join(scratch, 'data', 'schedule-tmp', 'no-hooks') })
})

afterEach(() => {
  removeTestTree(scratch)
})

const make = (): Promise<MadeWorktree> => worktrees.make(project, 'nightly-audit', PLANNED, ZONE)

describe('the worktree of a scheduled run', () => {
  it('names the branch and the folder by the date in the rule\'s zone', () => {
    expect(runBranch('nightly-audit', PLANNED, ZONE)).toBe('schedule/nightly-audit/2026-12-04-0740')
    expect(runWorktreePath(project, 'nightly-audit', PLANNED, ZONE)).toBe(join(project, '.claude', 'worktrees', 'schedule-nightly-audit-20261204-0740'))
    expect(runBranch('nightly-audit', PLANNED, 'America/New_York')).toBe('schedule/nightly-audit/2026-12-04-0140')
  })

  it('is made on the branch from origin/<default> just fetched, without an upstream', async () => {
    const made = await make()
    expect(made).toEqual({
      path: join(project, '.claude', 'worktrees', 'schedule-nightly-audit-20261204-0740'),
      branch: 'schedule/nightly-audit/2026-12-04-0740',
      base: git(origin, 'rev-parse', 'HEAD'),
      offline: false,
    })
    expect(git(made.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(made.branch)
    expect(git(made.path, 'rev-parse', 'HEAD')).toBe(made.base)
    expect(existsSync(join(made.path, 'b.txt'))).toBe(true)
    // No upstream: a plain `git push` leads nowhere by itself.
    expect(() => git(made.path, 'rev-parse', '--abbrev-ref', '@{upstream}')).toThrow()
    // The Project's own checkout stays where it was.
    expect(git(project, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(existsSync(join(project, 'b.txt'))).toBe(false)
  })

  it('runs no hook of the repository: not at fetch, worktree add, status, worktree remove or update-ref', async () => {
    // Each hook writes its name to the file $WORFY_HOOK_LOG names; the hooks folder is shared by every worktree.
    const hooks = join(project, '.git', 'hooks')
    for (const name of ['post-checkout', 'reference-transaction', 'post-index-change']) {
      writeFileSync(join(hooks, name), `#!/bin/sh\necho ${name} >> "$WORFY_HOOK_LOG"\n`, { mode: 0o755 })
    }
    const slashes = (path: string): string => path.replaceAll('\\', '/')
    // The control: without the run's guard git does run them.
    const control = join(scratch, 'control.log')
    execFileSync('git', ['update-ref', 'refs/heads/probe', 'HEAD'], { cwd: project, env: { ...gitEnv(), WORFY_HOOK_LOG: slashes(control) } })
    expect(readFileSync(control, 'utf8')).toContain('reference-transaction')

    const log = join(scratch, 'run.log')
    const guarded = gitWorktrees({ git: gitRun({ ...gitEnv(), WORFY_HOOK_LOG: slashes(log) }), noHooks: join(scratch, 'data', 'schedule-tmp', 'no-hooks') })
    const made = await guarded.make(project, 'nightly-audit', PLANNED, ZONE)
    // A file the run touched and put back as it was: status has the index to refresh.
    writeFileSync(join(made.path, 'a.txt'), 'a\n')
    expect(await guarded.removeIfClean(project, made)).toBe(true)
    expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toBe('')
  })

  it('without the network starts from the local default branch, and says so', async () => {
    // A commit of the local branch origin never got: the base is it, not the last fetched origin/main.
    writeFileSync(join(project, 'local.txt'), 'local\n')
    git(project, 'add', 'local.txt')
    git(project, 'commit', '-q', '-m', 'local')
    git(project, 'remote', 'set-url', 'origin', join(scratch, 'gone'))
    const made = await make()
    expect(made.offline).toBe(true)
    expect(made.base).toBe(git(project, 'rev-parse', 'main'))
    expect(made.base).not.toBe(git(project, 'rev-parse', 'origin/main'))
  })

  it("fetches with the Project's own core.sshCommand", async () => {
    // An ssh remote and the Project's own ssh command, which notes that it ran and fails: no network in a test.
    const sshLog = join(scratch, 'ssh.log')
    writeFileSync(join(scratch, 'fake-ssh.sh'), `echo used >> "${sshLog.replaceAll('\\', '/')}"\nexit 1\n`)
    git(project, 'config', 'core.sshCommand', `sh "${join(scratch, 'fake-ssh.sh').replaceAll('\\', '/')}"`)
    git(project, 'remote', 'set-url', 'origin', 'ssh://git@example.invalid/demo.git')
    const calls: string[][] = []
    const real = gitRun(gitEnv())
    const watched = gitWorktrees({ git: (cwd, args) => (calls.push([...args]), real(cwd, args)), noHooks: join(scratch, 'no-hooks') })
    const made = await watched.make(project, 'nightly-audit', PLANNED, ZONE)
    expect(made.offline).toBe(true)
    expect(readFileSync(sshLog, 'utf8')).toContain('used')
    expect(calls.find((args) => args.includes('fetch'))?.some((arg) => arg.startsWith('core.sshCommand='))).toBe(false)
  })

  it('fetches with an ssh that never asks, where neither the Project nor the Machine names one', async () => {
    const calls: string[][] = []
    const real = gitRun(gitEnv())
    const watched = gitWorktrees({ git: (cwd, args) => (calls.push([...args]), real(cwd, args)), noHooks: join(scratch, 'no-hooks') })
    await watched.make(project, 'nightly-audit', PLANNED, ZONE)
    expect(calls.find((args) => args.includes('fetch'))).toContain('core.sshCommand=ssh -o BatchMode=yes')
  })

  const branches = (): string => git(project, 'for-each-ref', '--format=%(refname)', 'refs/heads/schedule/')

  it('a path git still lists for a worktree whose folder is gone takes the next name, and leaves no branch behind', async () => {
    const taken = runWorktreePath(project, 'nightly-audit', PLANNED, ZONE)
    git(project, 'worktree', 'add', '-q', '-b', 'other', taken)
    removeTestTree(taken)
    const made = await make()
    expect(made.path).toBe(`${taken}-2`)
    expect(made.branch).toBe('schedule/nightly-audit/2026-12-04-0740-2')
    expect(branches()).toBe('refs/heads/schedule/nightly-audit/2026-12-04-0740-2')
  })

  it('a checkout that fails is Error at once, and leaves no branch behind', async () => {
    // A filter the checkout must run, and which fails: as a Git LFS whose program is missing.
    writeFileSync(join(origin, '.gitattributes'), 'a.txt filter=broken\n')
    git(origin, 'add', '.gitattributes')
    git(origin, 'commit', '-q', '-m', 'attributes')
    git(project, 'config', 'filter.broken.smudge', 'false')
    git(project, 'config', 'filter.broken.required', 'true')
    const calls: string[][] = []
    const real = gitRun(gitEnv())
    const watched = gitWorktrees({ git: (cwd, args) => (calls.push([...args]), real(cwd, args)), noHooks: join(scratch, 'no-hooks') })
    await expect(watched.make(project, 'nightly-audit', PLANNED, ZONE)).rejects.toThrow()
    // One try: the next name would fail the same way.
    expect(calls.filter((args) => args.includes('worktree') && args.includes('add'))).toHaveLength(1)
    expect(branches()).toBe('')
    expect(existsSync(`${runWorktreePath(project, 'nightly-audit', PLANNED, ZONE)}-2`)).toBe(false)
  })

  it('a second run in the same minute gets a name of its own', async () => {
    const first = await make()
    const second = await make()
    expect(second.branch).toBe(`${first.branch}-2`)
    expect(second.path).toBe(`${first.path}-2`)
  })

  it('a folder inside a repository is none: only its top is', async () => {
    mkdirSync(join(project, 'pkg'))
    expect(await worktrees.isRepository(join(project, 'pkg'))).toBe(false)
    const made = await make()
    expect(await worktrees.isRepository(made.path)).toBe(true)
  })

  it('refuses a folder that is no git repository', async () => {
    expect(await worktrees.isRepository(project)).toBe(true)
    mkdirSync(join(scratch, 'plain'))
    expect(await worktrees.isRepository(join(scratch, 'plain'))).toBe(false)
    expect(await worktrees.isRepository(join(scratch, 'missing'))).toBe(false)
  })
})

describe('after the run', () => {
  const branchesLeft = (): string => git(project, 'for-each-ref', '--format=%(refname)', 'refs/heads/schedule/')

  it('a clean worktree is removed together with its branch', async () => {
    const made = await make()
    expect(await worktrees.removeIfClean(project, made)).toBe(true)
    expect(existsSync(made.path)).toBe(false)
    expect(() => git(project, 'rev-parse', '--verify', `refs/heads/${made.branch}`)).toThrow()
    expect(git(project, 'worktree', 'list', '--porcelain')).not.toContain('schedule-nightly-audit')
  })

  // worfy-polish 396: worfy went while git removed the worktree, and git ended alone.
  it('a worktree that is gone already takes its branch with it, while that is at the base; a branch with commits stays and is named', async () => {
    const made = await make()
    git(project, 'worktree', 'remove', made.path)
    expect(await worktrees.removeIfClean(project, made)).toBe(true)
    expect(branchesLeft()).toBe('')
    // Once more, with nothing left at all.
    expect(await worktrees.removeIfClean(project, made)).toBe(true)
    const worked = await make()
    writeFileSync(join(worked.path, 'c.txt'), 'c\n')
    git(worked.path, 'add', 'c.txt')
    git(worked.path, 'commit', '-q', '-m', 'found')
    const tip = git(worked.path, 'rev-parse', 'HEAD')
    git(project, 'worktree', 'remove', worked.path)
    expect(await worktrees.removeIfClean(project, worked)).toBe('branch kept')
    expect(git(project, 'rev-parse', '--verify', `refs/heads/${worked.branch}`)).toBe(tip)
  })

  // Windows says ENOENT here too.
  it.skipIf(process.platform === 'win32')('a worktree that cannot be looked at is not taken for gone: its branch stays', async () => {
    const made = await make()
    git(project, 'worktree', 'remove', made.path)
    // ENOTDIR: a file on the way.
    expect(await worktrees.removeIfClean(project, { ...made, path: join(project, 'a.txt', 'gone') })).toBe(false)
    expect(branchesLeft()).toBe(`refs/heads/${made.branch}`)
  })

  it('a worktree whose folder is gone and which git still lists stays on the line; one moved away keeps its branch', async () => {
    const made = await make()
    removeTestTree(made.path)
    expect(await worktrees.removeIfClean(project, made)).toBe(false)
    expect(branchesLeft()).toBe(`refs/heads/${made.branch}`)
    const moved = await make()
    git(project, 'worktree', 'move', moved.path, join(scratch, 'moved'))
    expect(await worktrees.removeIfClean(project, moved)).toBe('branch kept')
    expect(git(join(scratch, 'moved'), 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(moved.branch)
  })

  it('a worktree with a commit stays, and so does its branch', async () => {
    const made = await make()
    writeFileSync(join(made.path, 'c.txt'), 'c\n')
    git(made.path, 'add', 'c.txt')
    git(made.path, 'commit', '-q', '-m', 'found')
    expect(await worktrees.removeIfClean(project, made)).toBe(false)
    expect(existsSync(join(made.path, 'c.txt'))).toBe(true)
    expect(git(project, 'rev-parse', '--verify', `refs/heads/${made.branch}`)).not.toBe(made.base)
  })

  it('a worktree with a change or a new file stays', async () => {
    const changed = await make()
    writeFileSync(join(changed.path, 'a.txt'), 'changed\n')
    expect(await worktrees.removeIfClean(project, changed)).toBe(false)
    const added = await make()
    writeFileSync(join(added.path, 'new.txt'), 'new\n')
    expect(await worktrees.removeIfClean(project, added)).toBe(false)
    expect(existsSync(join(added.path, 'new.txt'))).toBe(true)
  })

  it('a worktree with an ignored file stays with it: a fresh worktree has none, so it is the run\'s work', async () => {
    const made = await make()
    mkdirSync(join(made.path, '.claude'))
    writeFileSync(join(made.path, '.claude', 'report.md'), 'found\n')
    expect(await worktrees.removeIfClean(project, made)).toBe(false)
    expect(readFileSync(join(made.path, '.claude', 'report.md'), 'utf8')).toBe('found\n')
  })

  // worfy-polish 342, round 2: its own reflog names the commit, and goes with the worktree.
  it('a worktree where a commit was made on a detached HEAD and left stays, until a branch holds the commit', async () => {
    const made = await make()
    git(made.path, 'checkout', '-q', '--detach')
    writeFileSync(join(made.path, 'c.txt'), 'c\n')
    git(made.path, 'add', 'c.txt')
    git(made.path, 'commit', '-q', '-m', 'found on a detached HEAD')
    const lost = git(made.path, 'rev-parse', 'HEAD')
    git(made.path, 'checkout', '-q', made.branch)
    expect(await worktrees.removeIfClean(project, made)).toBe(false)
    expect(git(made.path, 'rev-parse', 'HEAD@{1}')).toBe(lost)
    git(project, 'branch', 'kept', lost)
    expect(await worktrees.removeIfClean(project, made)).toBe(true)
    expect(existsSync(made.path)).toBe(false)
  })

  // git says `log.showSignature` for a commit with any signature, a false one too: the base gets one no key made.
  it('a clean worktree goes whatever the person\'s git prints with a commit: its base is signed, and log.showSignature is on', async () => {
    const signature = ['-----BEGIN SSH SIGNATURE-----', 'U1NIU0lH', '-----END SSH SIGNATURE-----'].map((line, n) => (n === 0 ? `gpgsig ${line}` : ` ${line}`)).join('\n')
    const unsigned = git(origin, 'cat-file', 'commit', 'HEAD')
    writeFileSync(join(scratch, 'signed'), `${unsigned.replace('\n\n', `\n${signature}\n\n`)}\n`)
    git(origin, 'update-ref', 'HEAD', git(origin, 'hash-object', '-t', 'commit', '-w', join(scratch, 'signed')))
    git(project, 'config', 'log.showSignature', 'true')
    const made = await make()
    expect(git(made.path, 'cat-file', 'commit', made.base)).toContain('BEGIN SSH SIGNATURE')
    expect(await worktrees.removeIfClean(project, made)).toBe(true)
    expect(existsSync(made.path)).toBe(false)
  })

  it('a clean worktree that was at a tag and came back goes: the tag holds its commit', async () => {
    writeFileSync(join(origin, 'v1.txt'), 'v1\n')
    git(origin, 'checkout', '-q', '--detach')
    git(origin, 'add', '.')
    git(origin, 'commit', '-q', '-m', 'release')
    git(origin, 'tag', 'v1')
    git(origin, 'checkout', '-q', 'main')
    git(project, 'fetch', '-q', 'origin', 'refs/tags/v1:refs/tags/v1')
    const made = await make()
    git(made.path, 'checkout', '-q', 'v1')
    git(made.path, 'checkout', '-q', made.branch)
    expect(await worktrees.removeIfClean(project, made)).toBe(true)
    expect(existsSync(made.path)).toBe(false)
  })

  it('a clean worktree of a repository that keeps no reflog goes too', async () => {
    git(project, 'config', 'core.logAllRefUpdates', 'false')
    const made = await make()
    expect(await worktrees.removeIfClean(project, made)).toBe(true)
    expect(existsSync(made.path)).toBe(false)
  })

  it('a branch the agent moved elsewhere in the worktree is kept with its commits', async () => {
    const made = await make()
    git(made.path, 'checkout', '-q', '-b', 'fix/found')
    writeFileSync(join(made.path, 'c.txt'), 'c\n')
    git(made.path, 'add', 'c.txt')
    git(made.path, 'commit', '-q', '-m', 'found')
    expect(await worktrees.removeIfClean(project, made)).toBe(false)
    expect(git(project, 'rev-parse', '--verify', 'refs/heads/fix/found')).not.toBe(made.base)
  })
})

describe('Remove worktree of a kept one (worfy-polish 218: after the person confirmed it)', () => {
  it('removes the folder with its changes; a branch with commits stays, with them', async () => {
    const made = await make()
    writeFileSync(join(made.path, 'c.txt'), 'c\n')
    git(made.path, 'add', 'c.txt')
    git(made.path, 'commit', '-q', '-m', 'found')
    const tip = git(made.path, 'rev-parse', 'HEAD')
    writeFileSync(join(made.path, 'a.txt'), 'changed, not committed\n')
    expect(await worktrees.removeKept(project, made)).toEqual({ branchRemoved: false })
    expect(existsSync(made.path)).toBe(false)
    expect(git(project, 'worktree', 'list', '--porcelain')).not.toContain('schedule-nightly-audit')
    expect(git(project, 'rev-parse', '--verify', `refs/heads/${made.branch}`)).toBe(tip)
  })

  it('a branch still at its base goes with the folder: changes only, no commit', async () => {
    const made = await make()
    writeFileSync(join(made.path, 'new.txt'), 'new\n')
    expect(await worktrees.removeKept(project, made)).toEqual({ branchRemoved: true })
    expect(existsSync(made.path)).toBe(false)
    expect(() => git(project, 'rev-parse', '--verify', `refs/heads/${made.branch}`)).toThrow()
  })

  it('a folder already gone: git forgets the worktree, and the branch with commits stays', async () => {
    const made = await make()
    writeFileSync(join(made.path, 'c.txt'), 'c\n')
    git(made.path, 'add', 'c.txt')
    git(made.path, 'commit', '-q', '-m', 'found')
    removeTestTree(made.path)
    expect(await worktrees.removeKept(project, made)).toEqual({ branchRemoved: false })
    expect(git(project, 'worktree', 'list', '--porcelain')).not.toContain('schedule-nightly-audit')
    expect(git(project, 'rev-parse', '--verify', `refs/heads/${made.branch}`)).not.toBe(made.base)
  })

  it('a commit on a detached HEAD that no branch holds: Remove refuses, the worktree and the commit stay (round 2)', async () => {
    const made = await make()
    git(made.path, 'checkout', '-q', '--detach')
    writeFileSync(join(made.path, 'c.txt'), 'c\n')
    git(made.path, 'add', 'c.txt')
    git(made.path, 'commit', '-q', '-m', 'found on a detached HEAD')
    const tip = git(made.path, 'rev-parse', 'HEAD')
    await expect(worktrees.removeKept(project, made)).rejects.toThrow('no branch holds')
    expect(existsSync(join(made.path, 'c.txt'))).toBe(true)
    expect(git(made.path, 'rev-parse', 'HEAD')).toBe(tip)
    expect(git(project, 'rev-parse', '--verify', `refs/heads/${made.branch}`)).toBe(made.base)
  })

  it('a detached HEAD a branch holds goes: the branch keeps the commit', async () => {
    const made = await make()
    writeFileSync(join(made.path, 'c.txt'), 'c\n')
    git(made.path, 'add', 'c.txt')
    git(made.path, 'commit', '-q', '-m', 'found')
    const tip = git(made.path, 'rev-parse', 'HEAD')
    git(made.path, 'checkout', '-q', '--detach')
    expect(await worktrees.removeKept(project, made)).toEqual({ branchRemoved: false })
    expect(existsSync(made.path)).toBe(false)
    expect(git(project, 'rev-parse', '--verify', `refs/heads/${made.branch}`)).toBe(tip)
  })

  it('forgets only its own worktree when the folders are gone: another gone worktree stays listed (round 2)', async () => {
    const first = await make()
    const second = await worktrees.make(project, 'other-audit', PLANNED, ZONE)
    removeTestTree(first.path)
    removeTestTree(second.path)
    expect(await worktrees.removeKept(project, first)).toEqual({ branchRemoved: true })
    const list = git(project, 'worktree', 'list', '--porcelain')
    expect(list).not.toContain('schedule-nightly-audit')
    expect(list).toContain('schedule-other-audit')
  })

  it('a branch checked out in a worktree at another path stays, and so does that worktree', async () => {
    const made = await make()
    const moved = join(scratch, 'moved')
    git(project, 'worktree', 'move', made.path, moved)
    expect(await worktrees.removeKept(project, made)).toEqual({ branchRemoved: false })
    expect(git(moved, 'rev-parse', 'HEAD')).toBe(made.base)
    expect(git(moved, 'symbolic-ref', 'HEAD')).toBe(`refs/heads/${made.branch}`)
    // Gone there, the branch goes.
    git(project, 'worktree', 'remove', moved)
    expect(await worktrees.removeKept(project, made)).toEqual({ branchRemoved: true })
  })

  it('a line without a base keeps its branch, whatever it holds', async () => {
    const made = await make()
    expect(await worktrees.removeKept(project, { ...made, base: null })).toEqual({ branchRemoved: false })
    expect(existsSync(made.path)).toBe(false)
    expect(git(project, 'rev-parse', '--verify', `refs/heads/${made.branch}`)).toBe(made.base)
  })
})
