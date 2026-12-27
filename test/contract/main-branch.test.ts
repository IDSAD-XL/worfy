// Which branch is the main one of a repository (mainBranch of src/main/workflow/main-ref.ts; worfy-polish ticket 509,
// Amendment of ADR-0107): the one `worktree.base` of the Profile names, by the remotes the repository has; else by what
// the repository itself says. And its readers over it: the workflow (resolveSource) and the changes of Ticket status
// (src/main/work-track/ticket-status.ts). Real git in a temporary folder; every branch gets its name here, and no remote
// is ever asked.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readTicketStatusChanges } from '../../src/main/work-track/ticket-status'
import { mainBranch, resolveSource, runGit, type SourceLayout } from '../../src/main/workflow/main-ref'
import { removeTestTree } from '../remove'

const TICKET = '.scratch/ep/issues/07-one.md'

let dir: string
let repo: string

const gitAt = (at: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'maintenance.auto=false', ...args], {
    cwd: repo,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
const git = (...args: string[]): string => gitAt('2026-11-04T09:00:00Z', ...args)

/** Commits the Ticket with `status` at `at`; answers the commit. */
function status(value: string, at: string): string {
  mkdirSync(dirname(join(repo, TICKET)), { recursive: true })
  writeFileSync(join(repo, TICKET), `# 07 — One\n\nType: task\nStatus: ${value}\n`)
  git('add', '-A')
  gitAt(at, 'commit', '-q', '-m', value)
  return git('rev-parse', 'HEAD')
}

/** The repository with its first branch `first`. */
function init(first: string): string {
  git('init', '-q', '-b', first)
  return status('open', '2026-11-04T09:00:00Z')
}

/** `remote`, which nobody fetches, with its branches at `HEAD` and, when given, the branch its HEAD points to. */
function remote(name: string, branches: readonly string[], head?: string): void {
  git('remote', 'add', name, join(dir, 'nowhere.git'))
  for (const branch of branches) git('update-ref', `refs/remotes/${name}/${branch}`, 'HEAD')
  if (head !== undefined) git('symbolic-ref', `refs/remotes/${name}/HEAD`, `refs/remotes/${name}/${head}`)
}

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-main-branch-')))
  vi.stubEnv('HOME', dir)
  vi.stubEnv('USERPROFILE', dir)
  vi.stubEnv('XDG_CONFIG_HOME', dir)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  repo = join(dir, 'project')
  mkdirSync(repo)
})

afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(dir)
})

/** `<name> of <remote>: <ref>` as mainBranch finds it; the ref is `none` when there is no such branch. */
async function found(base: string | null, where: 'local' | 'origin' | 'remotes'): Promise<string> {
  const main = await mainBranch((args) => runGit(repo, args).catch(() => ''), base, where)
  if (main.commit !== null) expect(main.commit).toEqual({ ref: main.commit.ref, sha: git('rev-parse', main.commit.ref), at: Date.parse('2026-11-04T09:00:00Z') })
  return `${main.name} of ${main.remote}: ${main.commit?.ref ?? 'none'}`
}

describe('mainBranch, the local branch', () => {
  it('with none named: `main`, whatever else there is; else the branch the HEAD of the remote points to; else `master`', async () => {
    init('master')
    expect(await found(null, 'local')).toBe('master of origin: refs/heads/master')
    git('branch', 'trunk')
    remote('origin', ['trunk'], 'trunk')
    expect(await found(null, 'local')).toBe('trunk of origin: refs/heads/trunk')
    expect(await found('  ', 'local')).toBe('trunk of origin: refs/heads/trunk')
    git('branch', 'main')
    expect(await found(null, 'local')).toBe('main of origin: refs/heads/main')
  })

  it('with none named and none there: the name of the HEAD of the remote, else `main`', async () => {
    init('work')
    expect(await found(null, 'local')).toBe('main of origin: none')
    remote('fork', ['trunk'], 'trunk')
    expect(await found(null, 'local')).toBe('trunk of fork: none')
    // Two remotes and no origin: neither is the one.
    remote('mirror', ['other'], 'other')
    expect(await found(null, 'local')).toBe('main of origin: none')
    remote('origin', ['develop'], 'develop')
    expect(await found(null, 'local')).toBe('develop of origin: none')
  })

  it('named: that branch and no other, by its whole name first and by its name on another remote after', async () => {
    init('main')
    git('branch', 'master')
    for (const base of ['master', 'origin/master', 'refs/heads/master', 'refs/remotes/origin/master']) expect(await found(base, 'local')).toBe('master of origin: refs/heads/master')
    remote('origin', ['main'], 'main')
    expect(await found('trunk', 'local')).toBe('trunk of origin: none')
    // Not a remote yet: the name of a branch like any other.
    expect(await found('upstream/main', 'local')).toBe('upstream/main of origin: none')
    remote('upstream', ['main'])
    expect(await found('upstream/main', 'local')).toBe('main of upstream: refs/heads/main')
    expect(await found('upstream/gone', 'local')).toBe('gone of upstream: none')
    git('branch', 'upstream/main')
    expect(await found('upstream/main', 'local')).toBe('upstream/main of origin: refs/heads/upstream/main')
  })

  it('`feature/main` is never `main`', async () => {
    init('main')
    remote('origin', ['main', 'feature/main'], 'main')
    expect(await found('feature/main', 'local')).toBe('feature/main of origin: none')
    expect(await found('feature/main', 'origin')).toBe('feature/main of origin: refs/remotes/origin/feature/main')
    git('branch', 'feature/main')
    expect(await found('origin/feature/main', 'local')).toBe('feature/main of origin: refs/heads/feature/main')
  })
})

describe('mainBranch, the branch of a remote', () => {
  it('with none named: the one the HEAD of origin points to, else its `main`, else its `master`', async () => {
    init('work')
    expect(await found(null, 'origin')).toBe('main of origin: none')
    remote('origin', ['master'])
    expect(await found(null, 'origin')).toBe('master of origin: refs/remotes/origin/master')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    expect(await found(null, 'origin')).toBe('main of origin: refs/remotes/origin/main')
    git('update-ref', 'refs/remotes/origin/trunk', 'HEAD')
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
    expect(await found(null, 'origin')).toBe('trunk of origin: refs/remotes/origin/trunk')
  })

  it('named: that one before the HEAD of origin, which stands in for one origin does not have', async () => {
    init('work')
    remote('origin', ['main', 'develop'], 'main')
    expect(await found('origin/develop', 'origin')).toBe('develop of origin: refs/remotes/origin/develop')
    expect(await found('gone', 'origin')).toBe('main of origin: refs/remotes/origin/main')
  })

  it('`origin/HEAD` names no branch: what is looked for when none is named', async () => {
    init('work')
    remote('origin', ['master', 'trunk'])
    git('branch', 'master')
    for (const base of ['origin/HEAD', 'HEAD', 'refs/remotes/origin/HEAD', 'upstream/HEAD']) {
      expect(await found(base, 'origin')).toBe('master of origin: refs/remotes/origin/master')
      expect(await found(base, 'local')).toBe('master of origin: refs/heads/master')
    }
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
    for (const where of ['origin', 'remotes'] as const) expect(await found('origin/HEAD', where)).toBe('trunk of origin: refs/remotes/origin/trunk')
  })

  it('`main` of origin before the HEAD of another remote, though origin has no HEAD here', async () => {
    init('work')
    remote('origin', ['main'])
    remote('upstream', ['dev'], 'dev')
    expect(await found(null, 'remotes')).toBe('main of origin: refs/remotes/origin/main')
  })

  it('another remote only where it is asked for: worfy fetches origin alone', async () => {
    init('work')
    remote('origin', ['main'], 'main')
    remote('upstream', ['main', 'dev'], 'dev')
    expect(await found('upstream/dev', 'origin')).toBe('main of origin: refs/remotes/origin/main')
    expect(await found('upstream/dev', 'remotes')).toBe('dev of upstream: refs/remotes/upstream/dev')
    expect(await found(null, 'remotes')).toBe('main of origin: refs/remotes/origin/main')
    git('remote', 'remove', 'origin')
    expect(await found(null, 'origin')).toBe('main of origin: none')
    expect(await found(null, 'remotes')).toBe('dev of upstream: refs/remotes/upstream/dev')
  })
})

describe('the workflow is read from that branch', () => {
  const source = async (layout: Partial<SourceLayout>) => {
    const read = await resolveSource(repo, { mode: 'full', ticketsRoot: join(repo, '.scratch'), ...layout })
    return read.kind === 'ref' ? { ref: read.ref, sha: read.sha, fetchBranch: read.fetchBranch } : { reason: read.reason }
  }

  it('a repository on `master` merged locally: its folder on master as it is, the local master from elsewhere; with and without `worktree.base`', async () => {
    const first = init('master')
    for (const mainBranch of [undefined, 'master', 'origin/master']) {
      git('checkout', '-q', 'master')
      expect(await source({ finish: 'local-green', ...(mainBranch ? { mainBranch } : {}) })).toEqual({ reason: null })
      git('checkout', '-q', '--detach')
      expect(await source({ finish: 'local-green', ...(mainBranch ? { mainBranch } : {}) })).toEqual({ ref: 'refs/heads/master', sha: first, fetchBranch: null })
    }
    expect(await source({ finish: 'local-green', mainBranch: 'main' })).toEqual({ reason: expect.stringContaining('the main branch main does not resolve') as string })
  })

  it('Tickets that end with a PR: `worktree.base` before the HEAD of origin, and the same branch is fetched', async () => {
    init('work')
    remote('origin', ['main'], 'main')
    const develop = status('done 2026-11-05', '2026-11-05T09:00:00Z')
    git('update-ref', 'refs/remotes/origin/develop', 'HEAD')
    expect(await source({ mainBranch: 'origin/develop' })).toEqual({ ref: 'refs/remotes/origin/develop', sha: develop, fetchBranch: 'develop' })
    expect(await source({})).toMatchObject({ ref: 'refs/remotes/origin/main', fetchBranch: 'main' })
    git('symbolic-ref', '-d', 'refs/remotes/origin/HEAD')
    git('update-ref', '-d', 'refs/remotes/origin/main')
    git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    expect(await source({})).toEqual({ ref: 'refs/remotes/origin/master', sha: develop, fetchBranch: 'master' })
  })

  it('`worktree.base: origin/HEAD`: the branch it points to is fetched, not `HEAD`', async () => {
    init('work')
    remote('origin', ['trunk'], 'trunk')
    expect(await source({ mainBranch: 'origin/HEAD' })).toMatchObject({ ref: 'refs/remotes/origin/trunk', fetchBranch: 'trunk' })
  })
})

describe('the changes of Ticket status are read from that branch', () => {
  const changes = async (base?: string, finish?: SourceLayout['finish']): Promise<string[]> =>
    (await readTicketStatusChanges({ repo, since: '2026-11-05T00:00:00Z', finish, ...(base === undefined ? {} : { base }) })).map((change) => `${change.to} by ${change.timeFrom}`)

  it('of a repository whose origin has `master` only, not from the HEAD of the folder', async () => {
    const first = init('master')
    status('done 2026-11-05', '2026-11-05T09:00:00Z')
    remote('origin', ['master'])
    git('checkout', '-q', '--detach', first)
    expect(await changes()).toEqual(['done by main-commit'])
  })

  it('of the branch the Profile names, on another remote too', async () => {
    init('main')
    remote('origin', ['main'], 'main')
    git('remote', 'add', 'upstream', join(dir, 'nowhere.git'))
    status('done 2026-11-05', '2026-11-05T09:00:00Z')
    git('update-ref', 'refs/remotes/upstream/dev', 'HEAD')
    expect(await changes('upstream/dev')).toEqual(['done by main-commit'])
    // Of the main branch of origin that commit is one of a branch.
    expect(await changes()).toEqual(['done by branch-commit'])
  })

  it('without a remote: from the local main branch, and from the branch the folder is on as a branch', async () => {
    init('master')
    git('checkout', '-q', '-b', 'ep/07')
    status('claimed 2026-11-05', '2026-11-05T08:00:00Z')
    git('checkout', '-q', 'master')
    expect(await changes()).toEqual([])
    git('checkout', '-q', 'ep/07')
    expect(await changes()).toEqual(['claimed by branch-commit'])
    git('checkout', '-q', '-b', 'other', 'master')
    git('branch', '-f', 'master', 'ep/07')
    expect(await changes()).toEqual(['claimed by main-commit'])
    expect(await changes('master')).toEqual(['claimed by main-commit'])
  })

  it.each([
    ['master', 'origin'],
    ['main', 'upstream'],
  ])('merged locally, on `%s` with a remote `%s`: what nobody has pushed is seen, each change once', async (branch, name) => {
    init(branch)
    remote(name, [branch], branch)
    status('claimed 2026-11-05', '2026-11-05T08:00:00Z')
    status('done 2026-11-05', '2026-11-05T09:00:00Z')
    const both = ['claimed by main-commit', 'done by main-commit']
    for (const base of [undefined, branch, `${name}/${branch}`]) expect(await changes(base, 'local-green')).toEqual(both)
    // Tickets that end with a PR, and a Profile that names no finish: from the remote, as before.
    expect(await changes(undefined, 'pr-green-ci')).toEqual([])
    expect(await changes()).toEqual([])
    git('update-ref', `refs/remotes/${name}/${branch}`, 'HEAD')
    expect(await changes(undefined, 'local-green')).toEqual(both)
    // The remote is ahead of the folder: its commit is one of a branch.
    git('reset', '-q', '--hard', 'HEAD~1')
    expect(await changes(undefined, 'local-green')).toEqual(['claimed by main-commit', 'done by branch-commit'])
  })

  it('merged locally in a repository with no local main branch here: from that of the remote', async () => {
    init('work')
    status('done 2026-11-05', '2026-11-05T09:00:00Z')
    remote('origin', ['main'], 'main')
    expect(await changes(undefined, 'local-green')).toEqual(['done by main-commit'])
  })

  it('a repository with no main branch: from HEAD; one with no commit: nothing', async () => {
    git('init', '-q', '-b', 'work')
    expect(await changes()).toEqual([])
    status('open', '2026-11-04T09:00:00Z')
    status('done 2026-11-05', '2026-11-05T09:00:00Z')
    expect(await changes()).toEqual(['done by main-commit'])
  })
})
