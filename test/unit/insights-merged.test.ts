// Which merged pull requests are counted, on which day, and once (src/main/insights/usage/merged.ts and sessions.ts), and
// what a file holds (kinds.ts), worfy-insights ticket 03. Git is a stand-in here; the real one is in
// test/contract/insights-merged-git.test.ts.
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ChangesGit } from '../../src/main/changes/git'
import { PrTracker, type TrackedPull } from '../../src/main/github/prs'
import { kindOf, PatchLines } from '../../src/main/insights/usage/kinds'
import { DIFF_TIMEOUT_MS, Merged, PULLS_A_DAY, type MergedOptions } from '../../src/main/insights/usage/merged'
import { branchesOfSessions, gatheringBranches, type SessionSources } from '../../src/main/insights/usage/sessions'
import { EMPTY_AGENT_SIGNALS, type AgentSignals } from '../../src/shared/binding/resolve'
import { removeTestTree } from '../remove'

const DAYS = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28']
const sha = (number: number): string => number.toString(16).padStart(40, '0')
const pull = (number: number, day: string, more: Partial<TrackedPull> = {}): TrackedPull => ({
  number, url: `https://github.com/example/shop/pull/${number}`, baseBranch: 'main', state: 'MERGED', branch: `sale/${number}`, ci: null, verdict: null, headSha: null, reviewDecision: null, mergeCommit: sha(number), mergedAt: `${day}T12:00:${String(number % 60).padStart(2, '0')}Z`, checks: [], markStatuses: [], ...more,
}) as TrackedPull

let folder: string
/** The commits git does not have. */
let missing: Set<string>
let asked: string[][]
let failures: number

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-insights-merged-')))
  missing = new Set()
  asked = []
  failures = 0
})
afterEach(() => removeTestTree(folder))

/** Every commit adds one line of code. */
const git: ChangesGit = (_cwd, args, options) => {
  asked.push([...args])
  const [command] = args
  const known = !args.some((arg) => missing.has(arg))
  if (command === 'diff' && known) options?.onChunk?.(Buffer.from('--- a/x.ts\n+++ b/x.ts\n@@ -0,0 +1 @@\n+one\n'))
  if (command === 'diff') expect(options?.timeoutMs).toBe(DIFF_TIMEOUT_MS)
  return Promise.resolve({ code: command === 'diff' && !known ? 128 : 0, stdout: '', bytes: 0, truncated: false, stderr: '' })
}
/** One Project of one repository, each branch of which a Session worked on. */
function merged(pulls: () => readonly TrackedPull[] | null, more: Partial<MergedOptions> = {}): Merged {
  return new Merged({
    folder,
    projects: () => [{ id: 'shop-1a2b3c4d', path: '/work/shop' }],
    repositories: (root) => Promise.resolve([{ folder: root, pulls: pulls(), main: () => Promise.resolve('main') }]),
    gathering: (_project, bases) => Promise.resolve(new Set(bases.filter((base) => ['main', 'develop', 'release/2.1'].includes(base)))),
    branches: (_project, branches) => Promise.resolve(new Map(branches.map((branch) => [branch, true]))),
    git,
    failed: () => (failures += 1),
    ...more,
  })
}
const pullsOf = (counted: Merged): number[] => DAYS.map((day) => counted.of(day).added.code)

describe('a merged pull request', () => {
  it('counts once, on the day it was merged, over a restart too', async () => {
    const pulls = [pull(1, DAYS[0]!), pull(2, DAYS[1]!), pull(3, DAYS[1]!, { state: 'CLOSED' }), pull(4, DAYS[1]!, { state: 'OPEN', mergedAt: null })]
    const first = merged(() => pulls)
    expect(await first.count(DAYS.slice(0, 1))).toBe(true)
    // The same day once more: its Report could not be written.
    await first.count(DAYS.slice(0, 1))
    const next = merged(() => pulls)
    await next.count(DAYS.slice(1, 2))
    await next.count(DAYS.slice(2, 3))
    expect(pullsOf(next)).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 0])
    expect(next.of(DAYS[0]!)).toEqual({ added: { code: 1, tests: 0, docs: 0 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 1, tickets: 1 })
    expect(asked.filter(([command]) => command === 'diff')).toHaveLength(2)
  })

  it('from before the count began does not count', async () => {
    const counted = merged(() => [pull(1, DAYS[0]!), pull(2, DAYS[1]!)])
    await counted.count(DAYS.slice(1, 2))
    expect(pullsOf(counted)).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 0])
  })

  it('from before the person was told, on the same day, does not count', async () => {
    const counted = merged(() => [pull(1, DAYS[0]!), pull(2, DAYS[0]!, { mergedAt: `${DAYS[0]}T18:00:00Z` })])
    await counted.count(DAYS.slice(0, 1), Date.parse(`${DAYS[0]}T15:00:00Z`))
    expect(pullsOf(counted)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('that comes after a clock was put back counts, though the last one was looked for in the future', async () => {
    const at = (day: string, hour: string) => ({ now: () => Date.parse(`${day}T${hour}:00:00Z`) })
    await merged(() => [], at(DAYS[4]!, '13')).count(DAYS.slice(4, 5), Date.parse(`${DAYS[4]}T12:00:00Z`))
    const early = merged(() => [], at(DAYS[1]!, '09'))
    await early.count(DAYS.slice(0, 1))
    const counted = merged(() => [pull(1, DAYS[1]!)], at(DAYS[2]!, '00'))
    await counted.count(DAYS.slice(1, 2))
    expect(pullsOf(counted)).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 0])
  })

  it('writes nothing once the reports were turned off, though the count still runs', async () => {
    let answer = (): void => undefined
    const counted = merged(() => [pull(1, DAYS[0]!)], { branches: () => new Promise((resolve) => (answer = () => resolve(new Map([['sale/1', true]])))) })
    const count = counted.count(DAYS.slice(0, 1))
    await new Promise((resolve) => setImmediate(resolve))
    counted.drop()
    answer()
    await count
    expect(existsSync(join(folder, 'merged.json'))).toBe(false)
  })

  it('of a branch no Session of worfy worked on does not count, and one without a Ticket is no Ticket', async () => {
    const counted = merged(() => [pull(1, DAYS[0]!), pull(2, DAYS[0]!), pull(3, DAYS[0]!, { branch: 'sale/2' })], { branches: () => Promise.resolve(new Map([['sale/2', false]])) })
    await counted.count(DAYS.slice(0, 1))
    // Two pull requests of one branch.
    expect(counted.of(DAYS[0]!)).toMatchObject({ added: { code: 2 }, branches: 1, tickets: 0 })
  })

  it('that GitHub told late counts on the next day that closes', async () => {
    let pulls: TrackedPull[] | null = null
    const counted = merged(() => pulls)
    expect(await counted.count(DAYS.slice(0, 1))).toBe(false)
    pulls = [pull(1, DAYS[0]!)]
    expect(await counted.count(DAYS.slice(1, 2))).toBe(true)
    expect(pullsOf(counted)).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 0])
  })

  it('whose commit is not here waits, and is forgotten after seven days', async () => {
    missing = new Set([sha(1), sha(2)])
    const pulls = [pull(1, DAYS[0]!), pull(2, DAYS[0]!)]
    await merged(() => pulls).count(DAYS.slice(0, 1))
    const next = merged(() => pulls)
    missing.delete(sha(1))
    await next.count(DAYS.slice(3, 4))
    expect(pullsOf(next)).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0])
    // Tried once for a day, however often the day is looked at.
    const diffs = asked.length
    await next.count(DAYS.slice(3, 4))
    expect(asked).toHaveLength(diffs)
    await next.count(DAYS.slice(7, 8))
    missing.clear()
    await next.count(DAYS.slice(8, 9))
    expect(pullsOf(next)).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0])
  })

  it('past twenty of a day waits for the next one, also when all were merged at one moment', async () => {
    const mergedAt = `${DAYS[0]}T12:00:00Z`
    const counted = merged(() => Array.from({ length: PULLS_A_DAY + 5 }, (_none, index) => pull(index + 1, DAYS[0]!, { mergedAt })))
    await counted.count(DAYS.slice(0, 1))
    expect(pullsOf(counted).slice(0, 2)).toEqual([PULLS_A_DAY, 0])
    await counted.count(DAYS.slice(1, 2))
    expect(pullsOf(counted).slice(0, 2)).toEqual([PULLS_A_DAY, 5])
  })

  it('is kept for ninety days', async () => {
    const counted = merged(() => [pull(1, DAYS[0]!)])
    await counted.count(DAYS.slice(0, 1))
    await counted.count(['2027-03-19'])
    expect(pullsOf(counted)[0]).toBe(1)
    await counted.count(['2027-03-20'])
    expect(pullsOf(counted)[0]).toBe(0)
    expect(JSON.parse(readFileSync(join(folder, 'merged.json'), 'utf8'))).toEqual({ v: 1, repositories: {} })
  })

  it('counts only into a branch where work is gathered: one into a branch of work counts once, with that branch', async () => {
    const into = (baseBranch: string | null, branch: string, main: string | null): Promise<number> => {
      const counted = merged(() => [pull(1, DAYS[0]!, { baseBranch, branch })], { folder: mkdtempSync(join(folder, 'one-')), repositories: (root) => Promise.resolve([{ folder: root, pulls: [pull(1, DAYS[0]!, { baseBranch, branch })], main: () => Promise.resolve(main) }]) })
      return counted.count(DAYS.slice(0, 1)).then(() => counted.of(DAYS[0]!).added.code)
    }
    expect(await into('main', 'feature/a', 'main')).toBe(1)
    expect(await into('feature/a', 'feature/b', 'main')).toBe(0)
    // The repository says which branch that is, whatever its name.
    expect(await into('stable', 'feature/a', 'stable')).toBe(1)
    // Work is gathered in these too, whatever the main branch: a clone may know the name it had before.
    expect(await into('main', 'feature/a', 'stable')).toBe(1)
    expect(await into('develop', 'feature/a', 'main')).toBe(1)
    expect(await into('release/2.1', 'feature/a', 'main')).toBe(1)
    // The main branch of a fork.
    expect(await into('stable', 'stable', 'stable')).toBe(0)
    // Nothing here says it: by the usual names.
    expect(await into('develop', 'feature/a', null)).toBe(1)
    expect(await into('feature/a', 'feature/b', null)).toBe(0)
    expect(await into(null, 'feature/a', null)).toBe(0)
  })

  it('counts once for a branch that went into two such branches as it was, and again when it went on', async () => {
    const fix = (number: number, day: string, baseBranch: string, headSha: string): TrackedPull => pull(number, day, { branch: 'hotfix/a', baseBranch, headSha })
    const counted = merged(() => [fix(3, DAYS[2]!, 'develop', sha(9)), fix(2, DAYS[1]!, 'develop', sha(8)), fix(1, DAYS[0]!, 'main', sha(8)), fix(4, DAYS[0]!, 'feature/a', sha(9))])
    await counted.count(DAYS.slice(0, 1))
    await counted.count(DAYS.slice(1, 3))
    expect(pullsOf(counted).slice(0, 3)).toEqual([1, 0, 1])
  })

  it('counts once in a repository that is open in two Projects, also when it waited in both', async () => {
    missing = new Set([sha(2)])
    const counted = merged(() => [pull(1, DAYS[0]!), pull(2, DAYS[0]!, { branch: 'sale/1' })], {
      projects: () => [{ id: 'shop-1a2b3c4d', path: '/work/shop' }, { id: 'all-0a0a0a0a', path: '/work' }],
      repositories: () => Promise.resolve([{ folder: '/work/shop', pulls: [pull(1, DAYS[0]!), pull(2, DAYS[0]!, { branch: 'sale/1' })], main: () => Promise.resolve('main') }]),
    })
    await counted.count(DAYS.slice(0, 1))
    expect(pullsOf(counted).slice(0, 2)).toEqual([1, 0])
    missing.clear()
    await counted.count(DAYS.slice(1, 2))
    expect(pullsOf(counted).slice(0, 2)).toEqual([1, 1])
    // Not tried again for the second Project on the days that follow.
    const diffs = asked.length
    await counted.count(DAYS.slice(2, 3))
    expect(asked).toHaveLength(diffs)
  })

  it('counts in each of two repositories of one Project that have the same numbers and branches', async () => {
    const till = (day: string): TrackedPull => pull(1, day, { url: 'https://github.com/example/till/pull/1' })
    const counted = merged(() => null, {
      // The second one was merged first.
      repositories: () => Promise.resolve([{ folder: '/work/shop', pulls: [pull(1, DAYS[1]!)], main: () => Promise.resolve('main') }, { folder: '/work/till', pulls: [till(DAYS[0]!)], main: () => Promise.resolve('main') }]),
    })
    await counted.count(DAYS.slice(0, 2))
    expect(pullsOf(counted).slice(0, 2)).toEqual([1, 1])
    const same = merged(() => null, {
      folder: mkdtempSync(join(folder, 'same-')),
      repositories: () => Promise.resolve([{ folder: '/work/shop', pulls: [pull(1, DAYS[0]!)], main: () => Promise.resolve('main') }, { folder: '/work/till', pulls: [till(DAYS[0]!)], main: () => Promise.resolve('main') }]),
    })
    await same.count(DAYS.slice(0, 1))
    expect(same.of(DAYS[0]!)).toMatchObject({ added: { code: 2 }, branches: 2, tickets: 2 })
  })

  it('of one Project counts while another one fails, whose own waits for the next day', async () => {
    let broken = true
    const counted = merged(() => [pull(1, DAYS[0]!)], {
      projects: () => [{ id: 'lost-0a0a0a0a', path: '/work/lost' }, { id: 'shop-1a2b3c4d', path: '/work/shop' }],
      repositories: (root) => Promise.resolve([{ folder: root, pulls: [pull(1, DAYS[0]!, { url: `https://github.com/example${root}/pull/1` })], main: () => Promise.resolve('main') }]),
      branches: (project, branches) => (broken && project.id.startsWith('lost') ? Promise.reject(new Error('no history')) : Promise.resolve(new Map(branches.map((branch) => [branch, true])))),
    })
    expect(await counted.count(DAYS.slice(0, 1))).toBe(true)
    expect(failures).toBe(1)
    expect(pullsOf(counted).slice(0, 2)).toEqual([1, 0])
    broken = false
    await counted.count(DAYS.slice(1, 2))
    expect(pullsOf(counted).slice(0, 2)).toEqual([1, 1])
  })

  it('counts anew over a file nobody can read', async () => {
    writeFileSync(join(folder, 'merged.json'), '{"v":1,"repositories":{"shop":')
    const counted = merged(() => [pull(1, DAYS[0]!)])
    await counted.count(DAYS.slice(0, 1))
    expect(pullsOf(counted)[0]).toBe(1)
  })
})

describe('what the PR tracker knows', () => {
  it('is what its reads found: null before the first answer, and kept when a later one fails', async () => {
    const listed = (number: number, headRefName: string): object => ({ number, headRefName, state: 'MERGED', url: '' })
    let answer: () => Promise<string> = () => Promise.resolve(JSON.stringify([listed(2, 'sale/02')]))
    let now = 0
    const calls: string[][] = []
    const run = (args: readonly string[]): Promise<string> => {
      calls.push([...args])
      return args.includes('--head') ? Promise.resolve(JSON.stringify([listed(1, 'sale/01')])) : answer()
    }
    const tracker = new PrTracker({ run, now: () => now })
    expect(tracker.known('/work/shop')).toBeNull()
    const reading = tracker.read('/work/shop', ['sale/01'])
    expect(tracker.known('/work/shop')).toBeNull()
    await reading
    const numbers = (): number[] | undefined => tracker.known('/work/shop')?.map(({ number }) => number).sort()
    expect(numbers()).toEqual([1, 2])
    answer = () => Promise.reject(new Error('no network'))
    now = 10 * 60_000
    expect((await tracker.read('/work/shop', [])).gh.available).toBe(false)
    const before = calls.length
    expect(numbers()).toEqual([1, 2])
    expect(tracker.known('/work/till')).toBeNull()
    expect(calls).toHaveLength(before)
  })
})

describe('the branches where work is gathered', () => {
  it('are those by the usual names and the release branches that are no Ticket\'s', async () => {
    const workflow = (): Promise<never> => Promise.resolve({ epics: ['release'], tickets: [{ epic: 'release', num: 3, state: 'done', branch: null }] } as never)
    const of = (...bases: string[]): Promise<string[]> => gatheringBranches({ path: '/work/shop' }, bases, { workflow }).then((found) => [...found])
    expect(await of('main', 'develop', 'release/2.1', 'release/03', 'release-notes', 'feature/a')).toEqual(['main', 'develop', 'release/2.1'])
  })
})

describe('the branches of the Sessions of worfy', () => {
  const signals = (more: Partial<AgentSignals>): AgentSignals => ({ ...EMPTY_AGENT_SIGNALS, ...more })
  const branches = ['sale/01', 'sale/02', 'fix-the-till', 'main', 'dev', 'release/2.1', 'release-notes', 'release/03']
  const of = (own: Record<string, { session: AgentSignals; subagents?: AgentSignals[]; branches?: string[] } | null>, more: Partial<SessionSources> = {}): Promise<Record<string, boolean>> =>
    branchesOfSessions({ id: 'shop-1a2b3c4d', path: '/work/shop' }, branches, {
      stored: () => [],
      workflow: () => Promise.resolve({ epics: ['sale', 'release'], tickets: [['sale', 1], ['sale', 2], ['release', 3]].map(([epic, num]) => ({ epic: epic as string, num: num as number, state: 'done', branch: null })) }),
      own: () => Promise.resolve(Object.keys(own)),
      signals: (_root, id) => {
        const found = own[id]
        return Promise.resolve(found == null ? null : { session: found.session, branches: found.branches ?? [found.session.gitBranch ?? ''], subagents: (found.subagents ?? []).map((each, index) => ({ agentId: `agent-${index}`, signals: each })) })
      },
      ...more,
    }).then((found) => Object.fromEntries(found))

  it('are those a Session is on, or whose Ticket it or its Subagent is bound to', async () => {
    expect(await of({ a: { session: signals({ gitBranch: 'fix-the-till' }) } })).toEqual({ 'fix-the-till': false })
    expect(await of({ a: { session: signals({ gitBranch: 'sale/01' }) } })).toEqual({ 'sale/01': true })
    expect(await of({ a: { session: signals({ claim: { epic: 'sale', num: 2, command: 'ticket claim sale 02' }, gitBranch: 'other' }) } })).toEqual({ 'sale/02': true })
    expect(await of({ a: { session: signals({ skill: { name: 'epic-wave', args: 'sale' } }), subagents: [signals({ task: { epic: 'sale', num: 1 } })] } })).toEqual({ 'sale/01': true })
  })

  it('are all a Session was on, not the last one alone', async () => {
    expect(await of({ a: { session: signals({ gitBranch: 'main' }), branches: ['sale/02', 'fix-the-till', 'main'] } })).toEqual({ 'fix-the-till': false, 'sale/02': true })
  })

  it('are no branch where work is gathered, a release branch among them unless a Ticket has it', async () => {
    expect(await of({ a: { session: signals({ gitBranch: 'main' }), branches: ['main', 'dev', 'release/2.1', 'release-notes', 'release/03'] } })).toEqual({ 'release-notes': false, 'release/03': true })
  })

  it('are none for a Session on the main branch, one with no history, and one worfy did not run', async () => {
    expect(await of({ a: { session: signals({ gitBranch: 'main' }) }, b: null })).toEqual({})
    expect(await of({}, { signals: () => Promise.reject(new Error('it asked for a Session of a terminal')) })).toEqual({})
  })

  it('are known by a stored Binding without a look at the history', async () => {
    const stored: SessionSources['stored'] = () => [1, 2].map((num) => ({ sessionId: num === 1 ? 'a' : 'terminal', agentId: null, target: { kind: 'ticket', epic: 'sale', num } }))
    expect(await of({ a: null }, { stored })).toEqual({ 'sale/01': true })
  })
})

describe('a changed file', () => {
  it.each([
    ['src/price.ts', 'code'],
    ['src/latest.ts', 'code'],
    ['src/inspector/view.ts', 'code'],
    ['test/price.ts', 'tests'],
    ['src/__tests__/price.ts', 'tests'],
    ['Tests/Price.cs', 'tests'],
    ['spec/models/price_spec.rb', 'tests'],
    ['src/price.test.tsx', 'tests'],
    ['src/price.spec.ts', 'tests'],
    ['pkg/price_test.go', 'tests'],
    ['test_price.py', 'tests'],
    ['test/README.md', 'tests'],
    ['README.md', 'docs'],
    ['site/page.mdx', 'docs'],
    ['notes.TXT', 'docs'],
    ['docs/diagram.svg', 'docs'],
    ['pnpm-lock.yaml', null],
    ['app/Cargo.lock', null],
    ['src/__snapshots__/price.ts', null],
    ['test/price.test.ts.snap', null],
  ])('%s: %s', (path, kind) => {
    expect(kindOf(path)).toBe(kind)
  })

  it('is read alike however git cuts its output', () => {
    const patch = Buffer.from(
      [
        'diff --git a/naïve.ts b/naïve.ts',
        '--- a/naïve.ts',
        '+++ b/naïve.ts',
        '@@ -1,2 +1,3 @@ function x() {',
        '--- a gone.ts',
        '-  ',
        '+++ b/none.ts',
        `+${'é'.repeat(1_000)}`,
        `+${'é'.repeat(1_001)}`,
        '\\ No newline at end of file',
        'diff --git "a/tab\\there.ts" "b/tab\\there.ts"',
        'deleted file mode 100644',
        '--- "a/tab\\there.ts"',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-gone',
        '',
      ].join('\n'),
    )
    for (const size of [1, 7, 4_096, patch.length]) {
      const read = new PatchLines()
      for (let at = 0; at < patch.length; at += size) read.write(patch.subarray(at, at + size))
      expect(Object.fromEntries(read.files)).toEqual({ 'naïve.ts': { added: 2, deleted: 1 }, 'tab\there.ts': { added: 0, deleted: 1 } })
    }
  })
})
