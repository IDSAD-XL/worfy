// The base of a Ticket's changes (pickBase of src/main/changes/base.ts; worfy-changes-view ticket 02): the
// Profile's `worktree.base`; without it the Harness preflight's order — `origin/<default_branch>`, the branch
// `origin/HEAD` points to, `origin/main`; a repository without `origin` in a `local-green` Project takes the local
// branch. The repository is a set of refs the probe answers from.
import { describe, expect, it } from 'vitest'
import { gitProbe, localName, mergeBase, pickBase, safeRef, type RefProbe } from '../../src/main/changes/base'
import type { ChangesGit, GitRead } from '../../src/main/changes/git'

/** A probe over `refs`: a ref exists when it is listed; `origin/HEAD` points to `head`. */
function repo(refs: string[], head: string | null = null): RefProbe & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    exists: async (ref) => {
      asked.push(ref)
      return refs.includes(ref)
    },
    originHead: async () => head,
    hasOrigin: async () => refs.some((ref) => ref.startsWith('origin/')),
  }
}

describe('the base of the changes', () => {
  it('is worktree.base of the Profile when it exists', async () => {
    expect(await pickBase({ mainBranch: 'origin/develop', finish: 'pr-green-ci' }, repo(['origin/main', 'origin/develop'], 'origin/main'))).toEqual({ ref: 'origin/develop', from: 'worktree.base' })
    expect(await pickBase({ mainBranch: 'main' }, repo(['origin/main', 'main']))).toEqual({ ref: 'main', from: 'worktree.base' })
  })

  it('without worktree.base: origin/<default_branch>, then origin/HEAD, then origin/main', async () => {
    expect(await pickBase({ mainBranch: null, defaultBranch: 'trunk' }, repo(['origin/trunk', 'origin/main'], 'origin/main'))).toEqual({ ref: 'origin/trunk', from: 'default_branch' })
    expect(await pickBase({ mainBranch: null }, repo(['origin/master', 'origin/main'], 'origin/master'))).toEqual({ ref: 'origin/master', from: 'origin/HEAD' })
    expect(await pickBase({}, repo(['origin/main']))).toEqual({ ref: 'origin/main', from: 'origin/main' })
  })

  it('takes the next step when worktree.base names a branch that is not there', async () => {
    expect(await pickBase({ mainBranch: 'origin/gone' }, repo(['origin/main'], 'origin/main'))).toEqual({ ref: 'origin/main', from: 'origin/HEAD' })
  })

  it('without origin and with local-green: the local branch — worktree.base without origin/, then main, then master', async () => {
    const probe = repo(['refs/heads/develop', 'refs/heads/main'])
    expect(await pickBase({ mainBranch: 'origin/develop', finish: 'local-green' }, probe)).toEqual({ ref: 'develop', from: 'local' })
    // origin/develop itself is never asked: the repository has no origin.
    expect(probe.asked).toEqual(['refs/heads/develop'])
    expect(await pickBase({ mainBranch: null, finish: 'local-green' }, repo(['refs/heads/master']))).toEqual({ ref: 'master', from: 'local' })
    expect(await pickBase({ mainBranch: null, finish: 'local-green', defaultBranch: 'trunk' }, repo(['refs/heads/trunk', 'refs/heads/main']))).toEqual({ ref: 'trunk', from: 'local' })
  })

  it('with origin, local-green takes the origin order like any Project: the local branch only without origin', async () => {
    expect(await pickBase({ mainBranch: 'origin/main', finish: 'local-green' }, repo(['origin/main', 'refs/heads/main']))).toEqual({ ref: 'origin/main', from: 'worktree.base' })
    expect(await pickBase({ mainBranch: null, finish: 'local-green' }, repo(['origin/main', 'refs/heads/main'], 'origin/main'))).toEqual({ ref: 'origin/main', from: 'origin/HEAD' })
  })

  it('falls back to the local main branch when nothing of origin exists; none at all is no base', async () => {
    expect(await pickBase({ mainBranch: 'origin/main', finish: 'pr-green-ci' }, repo(['refs/heads/main']))).toEqual({ ref: 'main', from: 'local' })
    expect(await pickBase({ mainBranch: 'origin/main' }, repo([]))).toBeNull()
  })

  it('reads a branch name without its remote and refuses a ref that would be an option', () => {
    expect(localName('origin/main')).toBe('main')
    expect(localName('refs/remotes/origin/release/1.0')).toBe('release/1.0')
    expect(safeRef('--output=/tmp/x')).toBe(false)
    expect(safeRef('origin/main')).toBe(true)
  })
})

// worfy-polish ticket 522: a git stopped by the time limit was taken for "no such ref" and "no common commit".
describe('git that gives no answer', () => {
  const answer = (read: Partial<GitRead>): ChangesGit => async () => ({ code: 0, stdout: '', bytes: 0, truncated: false, stderr: '', ...read })
  const STOPPED = answer({ code: null, stderr: 'git did not end in 30000 ms' })

  it('is an error with the words of git, not a ref that is not there, for each question of the base', async () => {
    const probe = gitProbe('/repo', STOPPED)
    await expect(probe.exists('origin/main')).rejects.toThrow('git did not end in 30000 ms')
    await expect(probe.originHead()).rejects.toThrow('git did not end in 30000 ms')
    await expect(probe.hasOrigin()).rejects.toThrow('git did not end in 30000 ms')
    await expect(pickBase({ mainBranch: 'origin/develop' }, probe)).rejects.toThrow('git did not end in 30000 ms')
    // Never asked of git: no answer is missing.
    expect(await probe.exists('--output=x')).toBe(false)
  })

  it('is an error of the merge base too; git that answers without a commit says that there is none', async () => {
    const sha = 'a'.repeat(40)
    await expect(mergeBase('/repo', 'main', 'demo/01', STOPPED)).rejects.toThrow('git did not end in 30000 ms')
    expect(await mergeBase('/repo', 'main', 'demo/01', answer({ code: 1 }))).toBeNull()
    expect(await mergeBase('/repo', 'main', 'demo/01', answer({ stdout: `${sha}\n` }))).toBe(sha)
    expect(await gitProbe('/repo', answer({ code: 128 })).exists('origin/main')).toBe(false)
  })
})
