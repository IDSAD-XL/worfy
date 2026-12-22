// The Project of a folder (src/main/projects/project-of-folder.ts, worfy-polish 292 and 296): by the path, else by the
// git files of a worktree that lies outside the root, else — for a worktree removed since — by what was found before.
// Real repositories in a temporary folder; the places of the app that ask it are project-of-folder-places.test.ts.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTestTree } from '../remove'

let root = ''
let projectOfFolder: typeof import('../../src/main/projects/project-of-folder').projectOfFolder

/** Git with the test's own name, whatever the machine's settings. */
const git = (at: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-C', at, ...args], { stdio: 'pipe' })
}

/** A repository with one commit at `<root>/<name>`; its path. */
function repository(name: string): string {
  const at = join(root, name)
  mkdirSync(at, { recursive: true })
  git(at, 'init', '-q')
  git(at, 'commit', '-q', '--allow-empty', '-m', 'init')
  return at
}

/** A worktree of `repo` at `<root>/<name>`; its path. */
function worktree(repo: string, name: string): string {
  const at = join(root, name)
  git(repo, 'worktree', 'add', '-q', '-b', name, at)
  return at
}

beforeEach(async () => {
  // The memory of removed worktrees is the module's: a new one for each test and each repeat.
  vi.resetModules()
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-project-of-folder-')))
  ;({ projectOfFolder } = await import('../../src/main/projects/project-of-folder'))
})

afterEach(() => removeTestTree(root))

describe('the Project of a folder', () => {
  it('is the one that holds it, else the one whose repository it is a worktree of; none for a folder or a worktree of neither', () => {
    const repo = repository('repo')
    const other = repository('other')
    const project = { id: 'repo', path: repo }
    const beside = worktree(repo, 'beside')
    mkdirSync(join(beside, 'src'))
    mkdirSync(join(root, 'plain'))
    expect(projectOfFolder([project], join(repo, 'src'))).toBe(project)
    expect(projectOfFolder([project], beside)).toBe(project)
    expect(projectOfFolder([project], join(beside, 'src'))).toBe(project)
    expect(projectOfFolder([project], join(root, 'plain'))).toBeUndefined()
    expect(projectOfFolder([project], other)).toBeUndefined()
    // Its git files point to a repository that is no Project.
    expect(projectOfFolder([project], worktree(other, 'other-beside'))).toBeUndefined()
  })

  it('takes no folder whose `.git` only claims to be a worktree of the Project', () => {
    const repo = repository('repo')
    worktree(repo, 'beside')
    const claims = join(root, 'claims')
    mkdirSync(claims)
    writeFileSync(join(claims, '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'beside')}\n`)
    expect(projectOfFolder([{ path: repo }], claims)).toBeUndefined()
  })

  it('of a Project over several repositories (ADR-0018) holds the worktrees of each of them, wherever they lie', () => {
    const app = repository(join('work', 'app'))
    const server = repository(join('work', 'server'))
    const project = { path: join(root, 'work') }
    expect(existsSync(join(project.path, '.git'))).toBe(false)
    expect(projectOfFolder([project], worktree(app, 'app-beside'))).toBe(project)
    expect(projectOfFolder([project], worktree(server, 'server-beside'))).toBe(project)
  })
})

describe('a worktree removed since its Project was found', () => {
  it('keeps the Project while it is listed, also for a folder made there again without git files and one inside another repository', () => {
    const repo = repository('repo')
    const project = { path: repo }
    const outer = repository('outer')
    for (const beside of [worktree(repo, 'beside'), worktree(repo, join('outer', 'inside'))]) {
      expect(projectOfFolder([project], beside)).toBe(project)
      git(repo, 'worktree', 'remove', '--force', beside)
      expect(existsSync(beside)).toBe(false)
      expect(projectOfFolder([project], beside)).toBe(project)
      expect(projectOfFolder([], beside)).toBeUndefined()
      mkdirSync(beside)
      expect(projectOfFolder([project], beside)).toBe(project)
    }
    expect(projectOfFolder([project], outer)).toBeUndefined()
  })

  it('keeps it when the worktree is still there and only its repository is gone', () => {
    const repo = repository('repo')
    const beside = worktree(repo, 'beside')
    expect(projectOfFolder([{ path: repo }], beside)).toBeDefined()
    removeTestTree(join(repo, '.git'))
    expect(projectOfFolder([{ path: repo }], beside)).toEqual({ path: repo })
  })

  it('keeps it for a folder of the worktree that a Session made a repository of', () => {
    const repo = repository('repo')
    const inside = join(worktree(repo, 'beside'), 'sample')
    mkdirSync(inside)
    expect(projectOfFolder([{ path: repo }], inside)).toBeDefined()
    git(inside, 'init', '-q')
    expect(projectOfFolder([{ path: repo }], inside)).toEqual({ path: repo })
    // With the worktree gone the folder is that repository and nothing else.
    removeTestTree(join(root, 'beside', '.git'))
    expect(projectOfFolder([{ path: repo }], inside)).toBeUndefined()
  })

  it.each([
    ['a new repository', () => repository('beside')],
    ['a worktree of another repository', () => worktree(repository('other'), 'beside')],
  ])('does not give it to %s in the same folder, nor once that is gone too', (_what, remake) => {
    const repo = repository('repo')
    const project = { path: repo }
    const beside = worktree(repo, 'beside')
    const inside = join(beside, 'src')
    mkdirSync(inside)
    const link = join(root, 'link')
    symlinkSync(inside, link, 'junction')
    const asked = [beside, inside, link]
    for (const cwd of asked) expect(projectOfFolder([project], cwd)).toBe(project)
    git(repo, 'worktree', 'remove', '--force', beside)
    for (const cwd of asked) expect(projectOfFolder([project], cwd)).toBe(project)

    // `src` is not made again: the repository around the missing folder is another one all the same.
    expect(remake()).toBe(beside)
    for (const cwd of asked) expect(projectOfFolder([project], cwd)).toBeUndefined()
    removeTestTree(beside)
    for (const cwd of asked) expect(projectOfFolder([project], cwd)).toBeUndefined()
  })

  it('gives it again to a worktree of the Project made in the same folder', () => {
    const repo = repository('repo')
    const beside = worktree(repo, 'beside')
    expect(projectOfFolder([{ path: repo }], beside)).toBeDefined()
    git(repo, 'worktree', 'remove', '--force', beside)
    git(repo, 'worktree', 'add', '-q', '-b', 'again', beside)
    expect(projectOfFolder([{ path: repo }], beside)).toEqual({ path: repo })
  })
})
