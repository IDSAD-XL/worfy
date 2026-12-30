// The Stable copy line of an Acceptance item (worfy-acceptance ticket 02, src/main/acceptance/stable-line.ts): whether the
// change of a Ticket is in the owner's Stable copy, in words with version numbers, for a Project whose repository is
// worfy's own; "merged #N" or "not merged" for any other Project, which has no Stable copy. git and gh are stand-ins
// here: a git that answers from a table of commits, and a gh that answers `pr view` and `pr list` from a table of PRs.
import { describe, expect, it, vi } from 'vitest'
import { isWorfyRepo, RETRY_MS, StableLine, type StableLineSources, type StableProject } from '../../src/main/acceptance/stable-line'
import { ANCESTRY_GIT_LIMIT } from '../../src/main/workflow/git-ancestry'
import type { AcceptanceStable } from '../../src/shared/ipc/acceptance'
import { UPDATE_REPO_PAGE, type AvailableUpdate } from '../../src/shared/ipc/update'
import type { Ticket } from '../../src/shared/workflow/types'

const sha = (digit: string): string => digit.repeat(40)
const MERGE = sha('a')
const BLOCKER_MERGE = sha('b')
const STABLE = sha('c')
const UNKNOWN = sha('d')
/** The commit of an Available update that this checkout has. */
const AVAILABLE = sha('e')
/** Twenty merges of a busy repository (worfy-polish 155): one per Ticket waiting for the owner. */
const MANY = Array.from({ length: 20 }, (_, n) => `${'9'.repeat(38)}${n.toString(16).padStart(2, '0')}`)

/** Each commit of the stand-in repository: its number (`rev-list --count`) and the version of its package.json. */
const COMMITS = new Map([
  [MERGE, { count: 2093, version: '0.4.0' }],
  [BLOCKER_MERGE, { count: 2088, version: '0.4.0' }],
  [STABLE, { count: 2101, version: '0.4.0' }],
  [AVAILABLE, { count: 2110, version: '0.4.0' }],
  ...MANY.map((merge, n) => [merge, { count: 2000 + n, version: '0.4.0' }] as const),
])

interface History {
  /** `merge-base --is-ancestor <a> <b>` answers 0 for these pairs `a b`, 1 for the other pairs of known commits. */
  ancestors: Set<string>
  /** `rev-parse --is-shallow-repository` answers true: a `--depth` clone, whose counts are cut short. */
  shallow: boolean
  /** The commits a checkout lacks (by its path): git answers 128 for them there. */
  lacks?: Record<string, readonly string[]>
}

function git(history: History, calls: string[]): NonNullable<StableLineSources['git']> {
  return async (cwd, args) => {
    calls.push(args.join(' '))
    const commit = (name: string) => (history.lacks?.[cwd]?.includes(name) ? undefined : COMMITS.get(name))
    const [command, ...rest] = args
    if (command === 'merge-base') {
      const [, a, b] = rest
      if (!commit(a!) || !commit(b!)) return { code: 128, stdout: '' }
      return { code: history.ancestors.has(`${a} ${b}`) ? 0 : 1, stdout: '' }
    }
    if (command === 'rev-parse' && rest[0] === '--is-shallow-repository') return { code: 0, stdout: `${history.shallow}\n` }
    if (command === 'rev-list' && history.shallow) {
      // A shallow clone counts only the commits it has: a made-up small number.
      return commit(rest[1]!) ? { code: 0, stdout: '50\n' } : { code: 128, stdout: '' }
    }
    if (command === 'cat-file') return { code: commit(rest[1]!.replace('^{commit}', '')) ? 0 : 128, stdout: '' }
    if (command === 'rev-list') {
      const found = commit(rest[1]!)
      return found ? { code: 0, stdout: `${found.count}\n` } : { code: 128, stdout: '' }
    }
    if (command === 'show') {
      const found = commit(rest[0]!.replace(':package.json', ''))
      return found ? { code: 0, stdout: JSON.stringify({ name: 'worfy', version: found.version }) } : { code: 128, stdout: '' }
    }
    return { code: 1, stdout: '' }
  }
}

interface Pr {
  number: number
  head: string
  merge: string | null
  /** gh's `state`; by default MERGED with a merge commit, OPEN without one. */
  state?: string
  /** The owner of the fork the PR comes from; absent - a branch of the repository itself. */
  fork?: string
}

function gh(prs: Pr[], calls: string[], refuse: boolean | 'login' = false): StableLineSources['gh'] {
  return async (_root, args) => {
    calls.push(args.join(' '))
    if (refuse === true || (refuse === 'login' && args[0] === 'api')) throw new Error('HTTP 403: API rate limit exceeded')
    if (args.join(' ') === 'api user --jq .login') return 'octo-user\n'
    const view = (pr: Pr) => ({ number: pr.number, state: pr.state ?? (pr.merge === null ? 'OPEN' : 'MERGED'), mergeCommit: pr.merge === null ? null : { oid: pr.merge }, isCrossRepository: pr.fork !== undefined, headRepositoryOwner: { login: pr.fork ?? 'example' } })
    if (args[0] === 'pr' && args[1] === 'view') {
      const pr = prs.find((each) => each.number === Number(args[2]))
      if (!pr) throw new Error('no pull requests found')
      return JSON.stringify(view(pr))
    }
    if (args[0] === 'pr' && args[1] === 'list') {
      const head = args[args.indexOf('--head') + 1]
      return JSON.stringify(prs.filter((pr) => pr.head === head && pr.merge !== null).slice(0, Number(args[args.indexOf('--limit') + 1])).map(view))
    }
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
}

const ticket = (num: number, extra: Partial<Ticket> = {}): Ticket => ({
  epic: 'demo',
  num,
  slug: `t${num}`,
  title: `ticket ${num}`,
  statusRaw: 'done',
  state: 'done',
  statusAt: '2026-11-22T10:00Z',
  waits: null,
  blockedReason: null,
  pr: null,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
  evidence: [],
  ...extra,
})

const worfy = (tickets: Ticket[], root = '/repo'): StableProject => ({ projectId: `worfy-${root}`, root, repoUrl: UPDATE_REPO_PAGE, tickets })

interface Setup {
  prs?: Pr[]
  ancestors?: string[]
  stable?: string | null
  available?: AvailableUpdate | null
  /** Whether this copy checks for updates (its Update service is on); true by default. */
  checks?: boolean
  shallow?: boolean
  /** gh refuses every call, or only the question which account it runs as. */
  refuse?: boolean | 'login'
  /** Now, in ms; Date.now by default. */
  now?: () => number
  lacks?: History['lacks']
  /** Wraps the stand-in git: a counter of the calls in flight. */
  wrap?: (git: NonNullable<StableLineSources['git']>) => NonNullable<StableLineSources['git']>
}

function setup({ prs = [], ancestors = [], stable = STABLE, available = null, checks = true, shallow = false, refuse = false, now = Date.now, lacks, wrap = (inner) => inner }: Setup = {}) {
  const gitCalls: string[] = []
  const ghCalls: string[] = []
  const changed = vi.fn()
  const line = new StableLine(
    {
      gh: gh(prs, ghCalls, refuse),
      git: wrap(git({ ancestors: new Set(ancestors), shallow, ...(lacks === undefined ? {} : { lacks }) }, gitCalls)),
      stableCommit: () => stable,
      update: () => ({ checks, available }),
      now,
    },
    changed,
  )
  /** The line of `t` once every answer it needs has come. */
  const answer = async (project: StableProject, t: Ticket): Promise<AcceptanceStable> => {
    let got: AcceptanceStable | null = null
    await vi.waitFor(() => {
      got = line.line(project, t)
      expect(got).not.toBeNull()
    })
    return got!
  }
  return { line, answer, gitCalls, ghCalls, changed }
}

describe('the Stable copy line', () => {
  it('names the version of the Stable copy and the first version with the change, numbered by the count of commits', async () => {
    const { answer, changed } = setup({ prs: [{ number: 42, head: 'demo/01', merge: MERGE }], ancestors: [`${MERGE} ${STABLE}`] })
    const t = ticket(1, { pr: 42 })
    expect(await answer(worfy([t]), t)).toEqual({ state: 'in', text: 'In your Stable copy 0.4.2101 — the change is there since 0.4.2093', update: null })
    expect(changed).toHaveBeenCalled()
  })

  it('says the change is not in the Stable copy yet, with Update worfy when an Available update has it', async () => {
    const t = ticket(1, { pr: 42 })
    const prs = [{ number: 42, head: 'demo/01', merge: MERGE }]
    const later: AvailableUpdate = { sha: AVAILABLE, version: '0.4.0+eeeeeee', quiet: false, number: 2110 }
    expect(await setup({ prs, available: later }).answer(worfy([t]), t)).toEqual({
      state: 'out',
      text: 'Not in your Stable copy yet: it runs 0.4.2101, the change is in 0.4.2093',
      update: 'available',
    })
    // No Available update, or one older than the change: `main` waits for a green CI.
    expect((await setup({ prs }).answer(worfy([t]), t)).update).toBe('waits-ci')
    expect((await setup({ prs, available: { ...later, number: 2090 } }).answer(worfy([t]), t)).update).toBe('waits-ci')
    // The build of the merge itself has the change.
    expect((await setup({ prs, available: { ...later, number: 2093 } }).answer(worfy([t]), t)).update).toBe('available')
    // Without a number, git says whether the Available update's commit has the merge.
    const unnumbered: AvailableUpdate = { sha: AVAILABLE, version: later.version, quiet: false }
    expect((await setup({ prs, available: unnumbered, ancestors: [`${MERGE} ${AVAILABLE}`] }).answer(worfy([t]), t)).update).toBe('available')
    expect((await setup({ prs, available: unnumbered }).answer(worfy([t]), t)).update).toBe('waits-ci')
    // An Available update whose commit this checkout does not have: not known, not "waits for a green CI".
    expect((await setup({ prs, available: { ...unnumbered, sha: UNKNOWN } }).answer(worfy([t]), t)).update).toBe('update-not-here')
  })

  it('takes no merged PR of the same branch name from the fork of somebody else (worfy-polish ticket 593)', async () => {
    const t = ticket(1)
    const foreign = { number: 43, head: 'demo/01', merge: UNKNOWN, fork: 'stranger' }
    const own = { number: 42, head: 'demo/01', merge: MERGE }
    const ancestors = [`${MERGE} ${STABLE}`]
    expect((await setup({ prs: [foreign, own], ancestors }).answer(worfy([t]), t)).state).toBe('in')
    expect((await setup({ prs: [foreign] }).answer(worfy([t]), t)).text).toBe('Stable copy not checked: no merged PR found')
    // The fork of the account of the Project is its own.
    expect((await setup({ prs: [{ ...own, fork: 'octo-user' }], ancestors }).answer(worfy([t]), t)).state).toBe('in')
    // Whose fork it is cannot be told: not "no merged PR", GitHub did not answer. A `PR:` line needs no login.
    const refused = setup({ prs: [{ ...own, fork: 'octo-user' }], ancestors, refuse: 'login' })
    expect((await refused.answer(worfy([t]), t)).text).toBe('Stable copy not checked: GitHub did not answer')
    // An own PR beside a stranger's is the merge, whoever gh is; the other may still turn out to be own, so it is asked again.
    let now = Date.parse('2026-12-30T10:00:00Z')
    const beside = setup({ prs: [foreign, own], ancestors, refuse: 'login', now: () => now })
    expect((await beside.answer(worfy([t]), t)).state).toBe('in')
    now += RETRY_MS
    beside.line.line(worfy([t]), t)
    await vi.waitFor(() => expect(beside.ghCalls.filter((call) => call.startsWith('pr list'))).toHaveLength(2))
    const named = ticket(2, { pr: 42 })
    expect((await refused.answer(worfy([named]), named)).state).toBe('in')
  })

  it('in a copy that does not check for updates, does not say `main` waits for a green CI', async () => {
    const t = ticket(1, { pr: 42 })
    const line = await setup({ prs: [{ number: 42, head: 'demo/01', merge: MERGE }], checks: false }).answer(worfy([t]), t)
    expect(line).toEqual({ state: 'out', text: 'Not in your Stable copy yet: it runs 0.4.2101, the change is in 0.4.2093', update: 'no-update-check' })
  })

  it('in a shallow clone gives no build numbers, and asks git whether an Available update has the merge', async () => {
    const t = ticket(1, { pr: 42 })
    const prs = [{ number: 42, head: 'demo/01', merge: MERGE }]
    // GitHub's number of the Available update is above the clone's cut count of the merge (50), yet it lacks the merge.
    const older: AvailableUpdate = { sha: AVAILABLE, version: '0.4.0+eeeeeee', quiet: false, number: 2090 }
    const shallow = await setup({ prs, available: older, shallow: true }).answer(worfy([t]), t)
    expect(shallow).toEqual({ state: 'out', text: `Not in your Stable copy yet: it runs ${STABLE.slice(0, 7)}, the change is in ${MERGE.slice(0, 7)}`, update: 'waits-ci' })
    expect((await setup({ prs, available: older, shallow: true, ancestors: [`${MERGE} ${AVAILABLE}`] }).answer(worfy([t]), t)).update).toBe('available')
  })

  it('says "Stable copy not checked" when a commit is not in the checkout, there is no Stable copy, or GitHub refuses', async () => {
    const t = ticket(1, { pr: 42 })
    const missingStable = await setup({ prs: [{ number: 42, head: 'demo/01', merge: MERGE }], stable: UNKNOWN }).answer(worfy([t]), t)
    expect(missingStable).toEqual({ state: 'not-checked', text: `Stable copy not checked: its commit ${UNKNOWN.slice(0, 7)} is not in this checkout`, update: null })
    const missingMerge = await setup({ prs: [{ number: 42, head: 'demo/01', merge: UNKNOWN }] }).answer(worfy([t]), t)
    expect(missingMerge.text).toBe(`Stable copy not checked: the merge commit ${UNKNOWN.slice(0, 7)} is not in this checkout`)
    const none = setup({ prs: [{ number: 42, head: 'demo/01', merge: MERGE }], stable: null })
    expect(await none.answer(worfy([t]), t)).toEqual({ state: 'not-checked', text: 'Stable copy not checked: no Stable copy found', update: null })
    // Without a Stable copy there is nothing to compare: gh is not asked.
    expect(none.ghCalls).toEqual([])
    expect((await setup({ prs: [{ number: 42, head: 'demo/01', merge: MERGE }], refuse: true }).answer(worfy([t]), t)).text).toBe(
      'Stable copy not checked: GitHub did not answer',
    )
    // A PR that is not merged gives no merge commit, even when gh names one (a PR's test merge).
    expect((await setup({ prs: [{ number: 42, head: 'demo/01', merge: MERGE, state: 'OPEN' }] }).answer(worfy([t]), t)).text).toBe(
      'Stable copy not checked: no merged PR found',
    )
  })

  it('asks gh once per merged PR, and finds the PR of a Ticket without a `PR:` line by its branch', async () => {
    let now = Date.parse('2026-11-24T10:00:00Z')
    const { line, answer, ghCalls } = setup({ prs: [{ number: 7, head: 'demo/01', merge: MERGE }], ancestors: [`${MERGE} ${STABLE}`], now: () => now })
    const t = ticket(1)
    expect((await answer(worfy([t]), t)).state).toBe('in')
    expect(ghCalls).toEqual(['pr list --head demo/01 --state merged --json number,state,mergeCommit,isCrossRepository,headRepositoryOwner --limit 10'])
    line.line(worfy([t]), t)
    // A merged PR's merge commit does not change: it is kept for good, not only for RETRY_MS.
    now += 2 * RETRY_MS
    line.line(worfy([t]), t)
    expect(ghCalls).toHaveLength(1)
  })

  it('finds the PR by a branch git takes, in any alphabet, and never hands gh an option (worfy-polish ticket 522)', async () => {
    for (const branch of ['\u0440\u0435\u043b\u0438\u0437/1.0', 'fix+next', 'fix#12']) {
      const { answer, ghCalls } = setup({ prs: [{ number: 7, head: branch, merge: MERGE }], ancestors: [`${MERGE} ${STABLE}`] })
      const t = ticket(1, { branch })
      expect((await answer(worfy([t]), t)).state, branch).toBe('in')
      expect(ghCalls).toEqual([`pr list --head ${branch} --state merged --json number,state,mergeCommit,isCrossRepository,headRepositoryOwner --limit 10`])
    }
    for (const branch of ['--web', 'a..b', 'a b']) {
      const { answer, ghCalls } = setup({ prs: [{ number: 7, head: branch, merge: MERGE }] })
      const t = ticket(1, { branch })
      expect((await answer(worfy([t]), t)).state, branch).toBe('not-checked')
      expect(ghCalls).toEqual([])
    }
  })

  it('asks again RETRY_MS after GitHub refused, and keeps the old line meanwhile', async () => {
    let now = Date.parse('2026-11-24T10:00:00Z')
    const { line, answer, ghCalls } = setup({ prs: [{ number: 42, head: 'demo/01', merge: MERGE }], refuse: true, now: () => now })
    const t = ticket(1, { pr: 42 })
    expect((await answer(worfy([t]), t)).state).toBe('not-checked')
    line.line(worfy([t]), t)
    expect(ghCalls).toHaveLength(1)
    now += RETRY_MS
    expect(line.line(worfy([t]), t)?.state).toBe('not-checked')
    expect(ghCalls).toHaveLength(2)
  })

  it('takes the merges of the blockers of a Ticket that waits for the owner without a PR of its own', async () => {
    const blocker = ticket(1, { pr: 41 })
    const acceptance = ticket(3, { state: 'blocked', statusRaw: 'blocked', waits: 'owner', blockedNums: [1, 2] })
    const open = ticket(2, { state: 'work', statusRaw: 'claimed' })
    const { answer, ghCalls } = setup({ prs: [{ number: 41, head: 'demo/01', merge: BLOCKER_MERGE }], ancestors: [`${BLOCKER_MERGE} ${STABLE}`] })
    expect(await answer(worfy([blocker, open, acceptance]), acceptance)).toEqual({
      state: 'in',
      text: 'In your Stable copy 0.4.2101 — the change is there since 0.4.2088',
      update: null,
    })
    // A blocker not merged yet has no merge to ask for.
    expect(ghCalls).toEqual(['pr view 41 --json number,state,mergeCommit'])
  })

  it('gives "merged #N" or "not merged" for a Project that is not worfy, with no gh or git', () => {
    const { line, gitCalls, ghCalls } = setup()
    const other: StableProject = { projectId: 'other-1', root: '/other', repoUrl: 'https://github.com/someone/else', tickets: [] }
    expect(line.line(other, ticket(1, { pr: 5 }))).toEqual({ state: 'merged', text: 'merged #5', update: null })
    expect(line.line(other, ticket(2))).toEqual({ state: 'merged', text: 'merged', update: null })
    expect(line.line(other, ticket(3, { state: 'blocked', statusRaw: 'blocked', waits: 'owner' }))).toEqual({ state: 'not-merged', text: 'not merged', update: null })
    expect(line.line({ ...other, repoUrl: null }, ticket(4, { state: 'done', fromBranch: 'demo/04' }))?.text).toBe('not merged')
    expect([...gitCalls, ...ghCalls]).toEqual([])
  })

  it('knows worfy\'s repository by its page, in any case and with a trailing slash', () => {
    expect(isWorfyRepo(UPDATE_REPO_PAGE)).toBe(true)
    expect(isWorfyRepo(`${UPDATE_REPO_PAGE.toUpperCase()}/`)).toBe(true)
    expect(isWorfyRepo('https://github.com/IDSAD-XL/worfy-windows')).toBe(false)
    expect(isWorfyRepo(null)).toBe(false)
    expect(isWorfyRepo(undefined)).toBe(false)
  })
})

// worfy-polish 155 (issue #2252): every 6 minutes the Acceptance queue asked git one `merge-base` per merge in every
// worktree at once, and asked again the pairs git could not answer. A cycle here is what one computation of the queue does:
// the line of every Ticket of every worfy Project, again until none waits for an answer.
describe('the Stable copy line over many merges and worktrees (issue #2252)', () => {
  const tickets = MANY.map((_, n) => ticket(n + 1, { pr: 100 + n }))
  const prs = MANY.map((merge, n) => ({ number: 100 + n, head: `demo/${n + 1}`, merge }))
  // Half of the merges are in the Stable copy.
  const ancestors = MANY.filter((_, n) => n % 2 === 0).map((merge) => `${merge} ${STABLE}`)
  /** Two worktrees of worfy's repository and a checkout that has not pulled the Stable copy's commit yet. */
  const ROOTS = ['/worfy', '/worfy-w16', '/worfy-demo']
  const lacks = { '/worfy-demo': [STABLE] }

  async function cycle(line: StableLine): Promise<void> {
    await vi.waitFor(() => {
      // Every line is asked in each round, as one computation of the queue does.
      const lines = ROOTS.flatMap((root) => tickets.map((t) => line.line(worfy(tickets, root), t)))
      expect(lines.filter((each) => each === null)).toHaveLength(0)
    })
    // The answers asked again come back before the cycle is counted.
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  it('starts no git process in a second cycle with the same commits, but one look in the checkout that lacks the commit', async () => {
    let now = Date.parse('2026-11-26T03:29:20Z')
    const { line, gitCalls } = setup({ prs, ancestors, lacks, now: () => now })
    await cycle(line)
    const first = gitCalls.length
    // The second worktree takes the first one's yes answers (10) and asks its own no (10): a shallow clone may say no
    // where the full history says yes, so a no is not shared.
    expect(gitCalls.filter((call) => call.startsWith('merge-base'))).toHaveLength(MANY.length + MANY.length / 2)
    expect(first).toBe(159)
    // The next look: RETRY_MS after the answers, at the next tick of the queue.
    now += RETRY_MS + 60_000
    await cycle(line)
    const second = gitCalls.slice(first)
    // Measured once on the code of origin/main before worfy-polish 155 (not asserted here): 269 processes in the first
    // cycle (up to 249 at once) and 43 in each one after. Now 159 (at most ANCESTRY_GIT_LIMIT at once), then this one look.
    expect(second).toEqual([`cat-file -e ${STABLE}^{commit}`])
    expect(line.line(worfy(tickets, '/worfy-demo'), tickets[0]!)?.text).toBe(`Stable copy not checked: its commit ${STABLE.slice(0, 7)} is not in this checkout`)
  })

  it('asks again, and answers, once the checkout has the commit it lacked', async () => {
    let now = Date.parse('2026-11-26T03:29:20Z')
    const checkouts: Record<string, string[]> = { '/worfy-demo': [STABLE] }
    const { line } = setup({ prs, ancestors, lacks: checkouts, now: () => now })
    await cycle(line)
    checkouts['/worfy-demo'] = []
    now += RETRY_MS + 60_000
    await vi.waitFor(() => expect(line.line(worfy(tickets, '/worfy-demo'), tickets[0]!)?.state).toBe('in'))
  })

  it('runs at most ANCESTRY_GIT_LIMIT git processes at once', async () => {
    let inFlight = 0
    let peak = 0
    const wrap =
      (inner: NonNullable<StableLineSources['git']>): NonNullable<StableLineSources['git']> =>
      async (cwd, args) => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        try {
          // A git process takes a while: the calls overlap.
          await new Promise((resolve) => setTimeout(resolve, 1))
          return await inner(cwd, args)
        } finally {
          inFlight -= 1
        }
      }
    const { line, gitCalls } = setup({ prs, ancestors, lacks, wrap })
    await cycle(line)
    expect(gitCalls.length).toBeGreaterThan(ANCESTRY_GIT_LIMIT)
    expect(peak).toBeLessThanOrEqual(ANCESTRY_GIT_LIMIT)
  })
})
