// The move of the workflow files to Silent mode against the main branch (worfy-polish ticket 416): planMove of
// harness/lib/workflow-move.cjs over real git repositories, `origin` a bare one on this disk. Full mode shows the
// Tickets of the main branch, and the move takes those of the checkout: a checkout behind main is refused, one with work
// of its own is not. planMove writes nothing, so the refusal before any write is of profile-move.test.ts.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTestTree } from '../remove'

interface Planned {
  problems: string[]
  plan: { moves: { files: string[] }[] } | null
}
const { planMove } = createRequire(import.meta.url)('../../harness/lib/workflow-move.cjs') as { planMove: (input: Record<string, unknown>) => Planned }

const ONE = '.scratch/epic-a/issues/01-one.md'
const TWO = '.scratch/epic-a/issues/02-two.md'
const ADR = 'docs/adr/0001-a.md'

let scratch: string
let repo: string
let other: string
let origin: string
let commits = 0
let profile: { tickets: object; docs: object; workflow: { finish?: string }; worktree: { base?: string } }

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, env, encoding: 'utf8' })
}

/** One commit in `side` that gives each file its text; null deletes the file. */
function commit(side: string, files: Record<string, string | null>): void {
  for (const [file, text] of Object.entries(files)) {
    const path = join(side, ...file.split('/'))
    if (text === null) rmSync(path)
    else {
      mkdirSync(join(path, '..'), { recursive: true })
      writeFileSync(path, text)
    }
  }
  git(side, 'add', '-A')
  // Its own message: two like commits of one second on one parent would be one commit in both clones.
  git(side, 'commit', '-q', '-m', `change ${String((commits += 1))}`)
}

/** One commit on origin/main, made in another clone as a merged PR is, and fetched here: the checkout is not pulled. */
function onMain(files: Record<string, string | null>): void {
  commit(other, files)
  git(other, 'push', '-q', 'origin', 'main')
  git(repo, 'fetch', '-q', 'origin')
}

/** Runs in `repo` the git command the refusal names, as a person would. */
function runNamed(refusal: string): void {
  const command = /\(git ([^)]+)\), then move again/u.exec(refusal)?.[1]
  if (command === undefined) throw new Error(`no command in: ${refusal}`)
  git(repo, ...command.split(' '))
}

/** The problems of the move of `repo` to Silent mode. */
function problems(): string[] {
  expect(git(repo, 'status', '--porcelain')).toBe('')
  const planned = planMove({
    profile,
    resolved: { mode: 'full', repos: [{ path: repo }] },
    to: 'silent',
    folder: join(scratch, 'workflow'),
    profileDir: join(scratch, 'profile'),
    gh: join(scratch, 'gh.mjs'),
  })
  expect(planned.plan === null).toBe(planned.problems.length > 0)
  return planned.problems
}

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-move-main-')))
  repo = join(scratch, 'repo')
  other = join(scratch, 'other')
  origin = join(scratch, 'origin.git')
  mkdirSync(join(scratch, 'profile'))
  writeFileSync(join(scratch, 'gh.mjs'), 'process.stdout.write("[]")\n')
  profile = { tickets: { root: '.scratch' }, docs: { adr_dir: 'docs/adr' }, workflow: {}, worktree: {} }
  git(scratch, 'init', '-q', repo)
  // Git for Windows would check files out with CRLF.
  git(repo, 'config', 'core.autocrlf', 'false')
  commit(repo, { [ONE]: 'open\n', [ADR]: 'a\n', 'src/a.txt': 'code\n' })
  git(scratch, 'init', '-q', '--bare', origin)
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'push', '-q', 'origin', 'main')
  git(scratch, 'clone', '-q', origin, other)
  // Settings of a person that change what git log prints.
  for (const [name, value] of [['log.diffMerges', 'off'], ['log.showSignature', 'true']]) git(repo, 'config', name!, value!)
})

afterEach(() => {
  removeTestTree(scratch)
})

describe('a checkout behind the main branch', () => {
  it('a Ticket changed, one added and an ADR deleted in main are counted and named, with the command that brings main here', () => {
    onMain({ [ONE]: 'done\n', [TWO]: 'open\n', [ADR]: null })
    const [behind, ...rest] = problems()
    expect(rest).toEqual([])
    expect(behind).toContain("the repository's folder is behind origin/main: 3 workflow files have a version there that is not in this folder (")
    for (const file of [ONE, TWO, ADR]) expect(behind).toContain(file)
    expect(behind).toContain('(git pull --no-rebase origin main), then move again')
  })

  it.each([
    ['changed', { [ONE]: 'done\n' }, ONE],
    ['added', { [TWO]: 'open\n' }, TWO],
    ['deleted', { [ONE]: null }, ONE],
  ])('one file %s in main is enough', (_what, change, file) => {
    onMain(change)
    expect(problems()).toEqual([expect.stringContaining(`1 workflow file has a version there that is not in this folder (${file})`)])
    // As the refusal says.
    git(repo, 'pull', '-q', '--ff-only', 'origin', 'main')
    expect(problems()).toEqual([])
  })

  it('a change of main outside the workflow paths stops nothing', () => {
    onMain({ 'src/a.txt': 'newer\n' })
    expect(problems()).toEqual([])
  })

  it('a branch of somebody else is refused once main has a newer Ticket, though the branch changed another file', () => {
    git(repo, 'checkout', '-q', '-b', 'theirs')
    commit(repo, { [ADR]: 'theirs\n' })
    expect(problems()).toEqual([])
    onMain({ [ONE]: 'done\n' })
    expect(problems()).toEqual([expect.stringContaining(`(${ONE})`)])
  })

  it('a file both sides changed is refused', () => {
    commit(repo, { [ONE]: 'mine\n' })
    onMain({ [ONE]: 'theirs\n' })
    expect(problems()).toEqual([expect.stringContaining(`(${ONE})`)])
  })
})

describe('a checkout with work of its own', () => {
  it('commits on top of main, a new and a deleted file among them, stop nothing', () => {
    commit(repo, { [ONE]: 'mine\n', [TWO]: 'open\n', [ADR]: null })
    expect(problems()).toEqual([])
  })

  it('a branch merged by squash is no lag, nor is one continued after the merge', () => {
    git(repo, 'checkout', '-q', '-b', 'epic-a/01')
    commit(repo, { [ONE]: 'claimed\n', [TWO]: 'draft\n' })
    commit(repo, { [ONE]: 'done\n', [TWO]: 'open\n' })
    onMain({ [ONE]: 'done\n', [TWO]: 'open\n' })
    expect(problems()).toEqual([])
    commit(repo, { [ONE]: 'done, and more\n', [TWO]: null })
    expect(problems()).toEqual([])
  })

  it('a file renamed on the branch, merged by squash and changed after it, is no lag', () => {
    git(repo, 'checkout', '-q', '-b', 'epic-a/01')
    commit(repo, { [ADR]: null, 'docs/adr/0002-a.md': 'a\n' })
    onMain({ [ADR]: null, 'docs/adr/0002-a.md': 'a\n' })
    commit(repo, { 'docs/adr/0002-a.md': 'a, and more\n' })
    expect(problems()).toEqual([])
  })

  it('a squash of what a merge commit of this branch made is known here too', () => {
    git(repo, 'checkout', '-q', '-b', 'part')
    commit(repo, { [ONE]: 'part\n' })
    git(repo, 'checkout', '-q', '-b', 'whole', 'main')
    commit(repo, { [ONE]: 'whole\n' })
    expect(() => git(repo, 'merge', '-q', 'part')).toThrow()
    commit(repo, { [ONE]: 'both\n' })
    commit(repo, { [ONE]: 'both, and more\n' })
    onMain({ [ONE]: 'both\n' })
    expect(problems()).toEqual([])
  })

  it('main merged into the branch, and work after it, stop nothing', () => {
    commit(repo, { [ADR]: 'mine\n' })
    onMain({ [ONE]: 'done\n' })
    git(repo, 'merge', '-q', '--no-edit', 'origin/main')
    commit(repo, { [ONE]: 'mine over main\n' })
    expect(problems()).toEqual([])
  })

  it('two merge bases: a version of main known from either one is no lag', () => {
    // Each side merges the other's first commit; the branch changes both files again within its merge commit.
    git(repo, 'checkout', '-q', '-b', 'epic-a/01')
    commit(repo, { [ADR]: 'theirs\n' })
    git(repo, 'push', '-q', 'origin', 'epic-a/01')
    onMain({ [ONE]: 'done\n' })
    git(other, 'fetch', '-q', 'origin')
    git(other, 'merge', '-q', '--no-ff', '--no-edit', 'origin/epic-a/01')
    git(repo, 'merge', '-q', '--no-commit', 'origin/main')
    commit(repo, { [ONE]: 'mine over done\n', [ADR]: 'mine over theirs\n' })
    onMain({ 'src/a.txt': 'after\n' })
    expect(git(repo, 'merge-base', '--all', 'HEAD', 'origin/main').trim().split('\n')).toHaveLength(2)
    expect(problems()).toEqual([])
  })

  it('a version that only a branch merged into main had, never main itself, is work of this branch', () => {
    git(other, 'checkout', '-q', '-b', 'side')
    commit(other, { [ONE]: 'tried\n' })
    commit(other, { [ONE]: 'open\n', 'src/a.txt': 'side\n' })
    git(other, 'checkout', '-q', 'main')
    git(other, 'merge', '-q', '--no-ff', '--no-edit', 'side')
    onMain({ 'src/a.txt': 'after\n' })
    commit(repo, { [ONE]: 'tried\n' })
    expect(problems()).toEqual([])
  })

  it('a merged Ticket main took back is refused: the checkout still has the version main left, though main is as at the merge base', () => {
    git(repo, 'checkout', '-q', '-b', 'epic-a/01')
    commit(repo, { [ONE]: 'done\n', [TWO]: 'open\n', [ADR]: null })
    onMain({ [ONE]: 'done\n', [TWO]: 'open\n', [ADR]: null })
    onMain({ [ONE]: 'open\n', [TWO]: null, [ADR]: 'a\n' })
    expect(problems()).toEqual([expect.stringContaining('3 workflow files have')])
  })
})

describe('the command the refusal names', () => {
  it('works on a branch with a commit of its own too, and then the move goes', () => {
    git(repo, 'checkout', '-q', '-b', 'epic-a/02')
    commit(repo, { [TWO]: 'mine\n' })
    onMain({ [ONE]: 'done\n' })
    runNamed(problems()[0]!)
    expect(problems()).toEqual([])
    expect(readFileSync(join(repo, ONE), 'utf8')).toBe('done\n')
    expect(readFileSync(join(repo, TWO), 'utf8')).toBe('mine\n')
  })

  it('with local-green it merges the local main into such a branch', () => {
    profile.workflow.finish = 'local-green'
    git(repo, 'checkout', '-q', '-b', 'epic-a/02')
    commit(repo, { [TWO]: 'mine\n' })
    onMain({ [ONE]: 'done\n' })
    git(repo, 'branch', '-f', 'main', 'origin/main')
    runNamed(problems()[0]!)
    expect(problems()).toEqual([])
  })

  it('keeps the version of the branch where main took its squash back: git sees no change of main', () => {
    git(repo, 'checkout', '-q', '-b', 'epic-a/01')
    commit(repo, { [ONE]: 'done\n' })
    onMain({ [ONE]: 'done\n' })
    onMain({ [ONE]: 'open\n' })
    runNamed(problems()[0]!)
    expect(problems()).toEqual([])
    expect(readFileSync(join(repo, ONE), 'utf8')).toBe('done\n')
  })
})

describe('which main branch', () => {
  it('no origin, or an origin nothing was fetched from: nothing to compare with', () => {
    git(repo, 'remote', 'remove', 'origin')
    expect(problems()).toEqual([])
    git(repo, 'remote', 'add', 'origin', origin)
    expect(problems()).toEqual([])
  })

  it('the branch worktree.base names comes before the one origin/HEAD points to, which stands in for one origin does not have', () => {
    git(other, 'checkout', '-q', '-b', 'trunk')
    commit(other, { [ONE]: 'done\n' })
    git(other, 'push', '-q', 'origin', 'trunk')
    git(repo, 'fetch', '-q', 'origin')
    // A newer git makes it on a fetch, an older one does not.
    if (git(repo, 'for-each-ref', 'refs/remotes/origin/HEAD') !== '') git(repo, 'symbolic-ref', '-d', 'refs/remotes/origin/HEAD')
    expect(problems()).toEqual([])
    profile.worktree.base = 'origin/trunk'
    expect(problems()).toEqual([expect.stringContaining('behind origin/trunk')])
    git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    expect(problems()).toEqual([expect.stringMatching(/behind origin\/trunk.*git pull --no-rebase origin trunk/u)])
    profile.worktree.base = 'origin/main'
    git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
    expect(problems()).toEqual([])
    for (const base of ['origin/gone', undefined]) {
      profile.worktree = base === undefined ? {} : { base }
      expect(problems()).toEqual([expect.stringMatching(/behind origin\/trunk.*git pull --no-rebase origin trunk/u)])
    }
  })

  it('an origin with a `master` alone, and no HEAD of it here', () => {
    git(other, 'checkout', '-q', '-b', 'master')
    commit(other, { [ONE]: 'done\n' })
    git(other, 'push', '-q', 'origin', 'master')
    git(repo, 'fetch', '-q', 'origin')
    if (git(repo, 'for-each-ref', 'refs/remotes/origin/HEAD') !== '') git(repo, 'symbolic-ref', '-d', 'refs/remotes/origin/HEAD')
    expect(problems()).toEqual([])
    git(repo, 'update-ref', '-d', 'refs/remotes/origin/main')
    // `origin/HEAD` names no branch.
    for (const base of [undefined, 'origin/HEAD', 'HEAD']) {
      profile.worktree = base === undefined ? {} : { base }
      expect(problems()).toEqual([expect.stringMatching(/behind origin\/master.*git pull --no-rebase origin master/u)])
    }
  })

  it('the local one by its name on another remote, unless a branch has the whole name; never `main` for `feature/main`', () => {
    profile.workflow.finish = 'local-green'
    onMain({ [ONE]: 'done\n' })
    git(repo, 'checkout', '-q', '-b', 'epic-a/01')
    git(repo, 'branch', '-f', 'main', 'origin/main')
    const behind = (name: string) => [expect.stringContaining(`(git merge ${name})`)]
    profile.worktree.base = 'upstream/main'
    expect(problems()).toEqual([])
    git(repo, 'remote', 'add', 'upstream', origin)
    expect(problems()).toEqual(behind('main'))
    profile.worktree.base = 'refs/remotes/upstream/main'
    expect(problems()).toEqual(behind('main'))
    git(repo, 'branch', 'feature/main', 'main')
    profile.worktree.base = 'feature/main'
    expect(problems()).toEqual(behind('feature/main'))
    git(repo, 'branch', 'upstream/main', 'HEAD')
    profile.worktree.base = 'upstream/main'
    expect(problems()).toEqual([])
  })

  it('the local one where the profile names none: `main`, the branch the HEAD of origin points to, `master`', () => {
    profile.workflow.finish = 'local-green'
    onMain({ [ONE]: 'done\n' })
    git(repo, 'checkout', '-q', '-b', 'epic-a/01')
    const behind = (name: string) => [expect.stringContaining(`(git merge ${name})`)]
    git(repo, 'branch', '-f', 'main', 'HEAD')
    for (const name of ['trunk', 'master']) git(repo, 'branch', name, 'origin/main')
    git(repo, 'update-ref', 'refs/remotes/origin/trunk', 'origin/main')
    git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
    expect(problems()).toEqual([])
    git(repo, 'branch', '-D', 'main')
    expect(problems()).toEqual(behind('trunk'))
    git(repo, 'branch', '-D', 'trunk')
    expect(problems()).toEqual(behind('master'))
    profile.worktree.base = 'origin/HEAD'
    expect(problems()).toEqual(behind('master'))
  })

  it('the local one where the profile names none and there is no origin: the branch the HEAD of the only remote points to', () => {
    profile.workflow.finish = 'local-green'
    onMain({ [ONE]: 'done\n' })
    git(repo, 'checkout', '-q', '-b', 'epic-a/01')
    git(repo, 'branch', 'trunk', 'origin/main')
    git(repo, 'branch', '-D', 'main')
    git(repo, 'branch', 'master', 'HEAD')
    git(repo, 'remote', 'rename', 'origin', 'upstream')
    git(repo, 'update-ref', 'refs/remotes/upstream/trunk', 'trunk')
    git(repo, 'symbolic-ref', 'refs/remotes/upstream/HEAD', 'refs/remotes/upstream/trunk')
    expect(problems()).toEqual([expect.stringContaining('(git merge trunk)')])
    // Two remotes and no origin: neither is the one.
    git(repo, 'remote', 'add', 'mirror', origin)
    git(repo, 'symbolic-ref', 'refs/remotes/mirror/HEAD', 'refs/remotes/mirror/trunk')
    git(repo, 'update-ref', 'refs/remotes/mirror/trunk', 'trunk')
    expect(problems()).toEqual([])
  })

  it('local-green compares with the local main, not with origin', () => {
    profile.workflow.finish = 'local-green'
    onMain({ [ONE]: 'done\n' })
    expect(problems()).toEqual([])
    git(repo, 'checkout', '-q', '-b', 'epic-a/01')
    git(repo, 'branch', '-f', 'main', 'origin/main')
    expect(problems()).toEqual([expect.stringMatching(/behind main: .*\(git merge main\)/u)])
  })

  it('no commit in common: every difference is refused, and none stops nothing', () => {
    git(repo, 'checkout', '-q', '--orphan', 'fresh')
    git(repo, 'commit', '-q', '-m', 'the same files')
    expect(problems()).toEqual([])
    commit(repo, { [ONE]: 'mine\n' })
    expect(problems()).toEqual([expect.stringContaining(`(${ONE})`)])
  })
})

describe('a workflow path under two names in git', () => {
  it('files under docs/adr and under docs/ADR are refused by both names', () => {
    // The second one in the index alone: the disk may take the two folders for one.
    const blob = git(repo, 'rev-parse', `HEAD:${ADR}`).trim()
    git(repo, 'update-index', '--add', '--cacheinfo', `100644,${blob},docs/ADR/0002-b.md`)
    git(repo, 'commit', '-q', '-m', 'the other case')
    git(repo, 'update-index', '--skip-worktree', 'docs/ADR/0002-b.md')
    expect(problems()).toEqual([expect.stringContaining('git lists files under docs/adr and under docs/ADR in the repository')])
  })

  it('a folder whose name only starts the same is another folder', () => {
    commit(repo, { 'docs/adr-old/0001-a.md': 'old\n' })
    expect(problems()).toEqual([])
  })
})
