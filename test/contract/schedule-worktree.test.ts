// The worktree of a scheduled run (worfy-schedules ticket 06; ADR-0118, item 7; the Amendment of ADR-0005), with real
// git in a temporary repository whose `origin` is a folder next to it, so `git fetch` needs no network:
// - the branch `schedule/<slug>/<YYYY-MM-DD-HHmm>` in the time zone of the rule, the folder
//   `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>`, the base `origin/<default branch>` just fetched, no
//   upstream, and no hook of the repository run;
// - without the network the base is the local default branch, and the run says so;
// - after the run a clean worktree goes with its branch; one with a commit, a change or a new file stays, and a branch
//   with commits is never deleted.
// Paths are joined by the platform's rules: the same test runs on the Windows runner.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { gitRun, gitWorktrees, runBranch, runWorktreePath, type MadeWorktree, type RunWorktrees } from '../../src/main/schedules/run'
import { removeTestTree } from '../remove'

/** 07:40 in Berlin on 4 December 2026: 06:40 UTC. */
const PLANNED = Date.UTC(2026, 11, 4, 6, 40)
const ZONE = 'Europe/Berlin'

let scratch: string
let origin: string
let project: string
let worktrees: RunWorktrees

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

  it('runs no hook of the repository', async () => {
    const hooks = join(project, '.git', 'hooks')
    writeFileSync(join(hooks, 'post-checkout'), `#!/bin/sh\necho ran > "${join(scratch, 'hook-ran').replaceAll('\\', '/')}"\n`, { mode: 0o755 })
    await make()
    expect(existsSync(join(scratch, 'hook-ran'))).toBe(false)
  })

  it('without the network starts from the local default branch, and says so', async () => {
    git(project, 'remote', 'set-url', 'origin', join(scratch, 'gone'))
    const made = await make()
    expect(made.offline).toBe(true)
    expect(made.base).toBe(git(project, 'rev-parse', 'main'))
  })

  it('a second run in the same minute gets a name of its own', async () => {
    const first = await make()
    const second = await make()
    expect(second.branch).toBe(`${first.branch}-2`)
    expect(second.path).toBe(`${first.path}-2`)
  })

  it('refuses a folder that is no git repository', async () => {
    expect(await worktrees.isRepository(project)).toBe(true)
    mkdirSync(join(scratch, 'plain'))
    expect(await worktrees.isRepository(join(scratch, 'plain'))).toBe(false)
    expect(await worktrees.isRepository(join(scratch, 'missing'))).toBe(false)
  })
})

describe('after the run', () => {
  it('a clean worktree is removed together with its branch', async () => {
    const made = await make()
    expect(await worktrees.removeIfClean(project, made)).toBe(true)
    expect(existsSync(made.path)).toBe(false)
    expect(() => git(project, 'rev-parse', '--verify', `refs/heads/${made.branch}`)).toThrow()
    expect(git(project, 'worktree', 'list', '--porcelain')).not.toContain('schedule-nightly-audit')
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
