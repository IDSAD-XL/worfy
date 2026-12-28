// harness/lib/tickets-place.cjs: ticketOfBranch, the ticket a branch names by the profile's tickets.branch, which
// `land --check` reads. It lived in harness/lib/ticket-trail.cjs until the reader of a ticket's trail went with the
// verification paths (worfy-polish 231); its tests moved here with it. ticketsPlace is tested by
// harness/bin/tests/land-check.test.sh. baseBranch, the main branch by worktree.base, is held here to the reading worfy
// itself has (mainRefs of harness/lib/workflow-move.cjs, basePlaces of src/main/workflow/main-ref.ts).
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

type Ticket = { epic: string; nn: string }
type Base = { base: string; remote: string | null; branch: string | null; names: string[] }
type TicketsPlace = { ticketOfBranch: (branch: unknown, template: unknown) => Ticket | null; baseBranch: (profile: unknown, git: (args: string[]) => string) => Base }

const tp = createRequire(import.meta.url)('../../harness/lib/tickets-place.cjs') as TicketsPlace

describe('ticketOfBranch', () => {
  it('reads the epic and the number by the template of the profile', () => {
    expect(tp.ticketOfBranch('worfy-harness-guarantees/04', '<epic>/<NN>')).toEqual({ epic: 'worfy-harness-guarantees', nn: '04' })
    expect(tp.ticketOfBranch('pay-flow/07-retry', '<epic>/<NN>-<slug>')).toEqual({ epic: 'pay-flow', nn: '07' })
  })

  it('gives no ticket for a branch off the template, or with no template', () => {
    expect(tp.ticketOfBranch('fix-ci-by-hand', '<epic>/<NN>')).toBeNull()
    expect(tp.ticketOfBranch('worfy-harness-guarantees/04-extra', '<epic>/<NN>')).toBeNull()
    expect(tp.ticketOfBranch('a/b/04', '<epic>/<NN>')).toBeNull()
    expect(tp.ticketOfBranch('e/04', null)).toBeNull()
    expect(tp.ticketOfBranch('e/04', '<epic>/x')).toBeNull()
    expect(tp.ticketOfBranch('', '<epic>/<NN>')).toBeNull()
  })

  it('reads the literal parts of the template as text, not as a pattern', () => {
    expect(tp.ticketOfBranch('t.e/04', 't.<epic>/<NN>')).toEqual({ epic: 'e', nn: '04' })
    expect(tp.ticketOfBranch('txe/04', 't.<epic>/<NN>')).toBeNull()
    expect(tp.ticketOfBranch('t+e/04', 't+<epic>/<NN>')).toEqual({ epic: 'e', nn: '04' })
    expect(tp.ticketOfBranch('tte/04', 't+<epic>/<NN>')).toBeNull()
  })
})

describe('baseBranch', () => {
  /** A repository as its git answers: the remotes, origin/HEAD, and the remote refs there are. */
  const gitOf = (remotes: string[], refs: string[], head = 'origin/main') => (args: string[]): string => {
    if (args[0] === 'remote') return remotes.join('\n')
    if (args[0] === 'symbolic-ref') return head
    return refs.includes((args.at(-1) ?? '').replace(/^refs\/remotes\//, '').replace(/\^\{commit\}$/, '')) ? 'c0ffee' : ''
  }
  const read = (base: unknown, git = gitOf(['origin'], [])): Omit<Base, 'base'> => {
    const { remote, branch, names } = tp.baseBranch({ worktree: { base } }, git)
    return { remote, branch, names }
  }

  it('reads a branch of origin by every spelling worfy takes', () => {
    for (const base of ['develop', 'origin/develop', 'refs/heads/develop', 'refs/remotes/origin/develop', ' develop ']) expect(read(base), base).toEqual({ remote: 'origin', branch: 'develop', names: ['develop'] })
    for (const base of ['feature/main', 'origin/feature/main', 'refs/heads/feature/main']) expect(read(base), base).toEqual({ remote: 'origin', branch: 'feature/main', names: ['feature/main'] })
  })

  it('takes origin/HEAD, or no base at all, for the branch origin/HEAD points to', () => {
    for (const base of ['origin/HEAD', 'refs/remotes/origin/HEAD', 'HEAD', undefined, null, ' ']) {
      expect(read(base, gitOf(['origin'], [], 'origin/trunk')), String(base)).toEqual({ remote: 'origin', branch: 'trunk', names: ['trunk'] })
      expect(read(base, gitOf(['origin'], [], '')), String(base)).toEqual({ remote: null, branch: null, names: [] })
    }
  })

  it('a prefix that is a remote: the branch of origin with the whole name when there is one, else that remote\'s; both are named', () => {
    const remotes = ['origin', 'up', 'up/two']
    expect(read('up/dev', gitOf(remotes, ['up/dev']))).toEqual({ remote: 'up', branch: 'dev', names: ['up/dev', 'dev'] })
    expect(read('up/dev', gitOf(remotes, ['up/dev', 'origin/up/dev']))).toEqual({ remote: 'origin', branch: 'up/dev', names: ['up/dev', 'dev'] })
    expect(read('up/two/dev', gitOf(remotes, []))).toEqual({ remote: 'up/two', branch: 'dev', names: ['up/two/dev', 'dev'] })
    expect(read('refs/remotes/up/dev', gitOf(remotes, []))).toEqual({ remote: 'up', branch: 'dev', names: ['dev'] })
  })

  it('names the branch without its first part too when git tells no remote', () => {
    expect(read('up/dev', gitOf([], []))).toEqual({ remote: 'origin', branch: 'up/dev', names: ['up/dev', 'dev'] })
    expect(read('refs/remotes/up/dev', gitOf([], [])).names).toContain('dev')
    for (const base of ['origin/up/dev', 'refs/heads/up/dev']) expect(read(base, gitOf([], [])).names, base).toEqual(['up/dev'])
  })

  it('cannot tell a base that names no branch', () => {
    for (const base of ['origin/', '/main', 'refs/heads/', 'refs/remotes/origin/']) expect(read(base), base).toEqual({ remote: null, branch: null, names: [] })
  })
})
