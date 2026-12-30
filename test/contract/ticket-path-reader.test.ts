// The reader of a Ticket's life (src/main/flight-recorder/ticket-path-reader.ts; worfy-ticket-path ticket 03, Seam 2 of
// the spec) on a gh stand-in and a git stand-in that count their calls: what one path costs (at most 2 gh — the runs of
// a merge commit change no Stage and are not read — and 2 `git log`), the cache in memory, the poll of the Tickets in
// work every 5 minutes, the Tickets not in work read only when asked, the state «reading» while a read goes on, and the
// budget of gh calls, shared by every Project the reader polls (owner 2026-12-04, question 1 of the spec). The history of
// the Status line is read where the Tickets live: in Silent mode the Workflow folder, outside the code repository; a
// Tickets root that is no git repository gives the Status line of the workflow model and says so. The last tests run
// the real git in a temporary folder and check that the reader writes nothing: neither into the Project's repository,
// nor into the Workflow folder, the Harness home or worfy's data folder (ADR-0005, ADR-0092). Nothing here reaches GitHub.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RunProfile } from '../../src/main/flight-recorder/service'
import { GH_CALLS_PER_TICKET, GIT_NO_ANSWER, NO_HISTORY, POLL_GH_CALLS, POLL_INTERVAL_MS, SEVERAL_REPOS, TicketPathReader, type TicketPathReaderOptions, type TicketPathState, type TicketRef } from '../../src/main/flight-recorder/ticket-path-reader'
import type { GitRunner } from '../../src/main/workflow/stages'
import type { TicketState } from '../../src/shared/workflow/types'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { removeTestTree } from '../remove'

const ROOT = '/projects/alpha'
const PROJECT = 'alpha'
const OTHER = 'beta'
const EPIC = 'ep'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const START = Date.parse('2026-12-01T09:00:00Z')

const sha = (n: number): string => n.toString(16).padStart(40, '0')
const at = (minutes: number): string => new Date(START + minutes * MINUTE).toISOString()
const pad = (num: number): string => String(num).padStart(2, '0')
const branchOf = (num: number): string => `${EPIC}/${pad(num)}`

const FULL: RunProfile = { name: 'alpha', mode: 'full', finish: 'pr-green-ci', pipeline: DEFAULT_PIPELINE, account: 'owner', accountReason: null, crossMachineGate: null, reason: null }

function ticket(num: number, state: TicketState, statusAt: string | null = null): TicketRef {
  return { epic: EPIC, num, state, branch: null, statusAt }
}

/** The PR of a Ticket: opened at +10 min, rejected by the Gate, a fix pushed, merged at +120 min when `merged`. */
function prOf(num: number, merged: boolean, number = 100 + num): Record<string, unknown> {
  return {
    number,
    headRefName: branchOf(num),
    state: merged ? 'MERGED' : 'OPEN',
    createdAt: at(10),
    mergedAt: merged ? at(120) : null,
    closedAt: merged ? at(120) : null,
    headRefOid: sha(num * 10 + 2),
    commits: [
      { oid: sha(num * 10 + 1), committedDate: at(5) },
      { oid: sha(num * 10 + 2), committedDate: at(60) },
    ],
    statusCheckRollup: [{ __typename: 'StatusContext', context: 'review', state: 'SUCCESS', createdAt: at(90) }],
    // The Gate rejected the first head; the fix came as a new commit.
    comments: [{ author: { login: 'owner' }, body: 'REJECTED: the reader skips the reflog', createdAt: at(40) }],
    mergeCommit: merged ? { oid: sha(number * 10 + 9) } : null,
  }
}

/** The workflow runs of a branch: one red, then one green on the new head. */
const runsOf = (num: number): Record<string, unknown>[] => [
  { databaseId: num * 1000 + 2, attempt: 1, name: 'ci', event: 'pull_request', headSha: sha(num * 10 + 2), status: 'completed', conclusion: 'success', createdAt: at(61), startedAt: at(61), updatedAt: at(80) },
  { databaseId: num * 1000 + 1, attempt: 1, name: 'ci', event: 'pull_request', headSha: sha(num * 10 + 1), status: 'completed', conclusion: 'failure', createdAt: at(11), startedAt: at(11), updatedAt: at(30) },
]

/** The diff `git log -p` prints for the claim and the done of a Ticket file under `prefix`, newest first. */
function statusLog(num: number, done: boolean, prefix = '.scratch/'): string {
  const file = `${prefix}${EPIC}/issues/${pad(num)}-a-ticket.md`
  const change = (commit: string, minutes: number, from: string, to: string): string[] => [
    `\x1e${commit}\t${at(minutes)}\t${at(minutes)}\tTicket ${pad(num)}`,
    '',
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    '@@ -4 +4 @@',
    `-Status: ${from}`,
    `+Status: ${to}`,
  ]
  return [...(done ? change(sha(num * 10 + 8), 121, 'claimed 2026-12-01T09:00Z', 'done 2026-12-01T11:01Z') : []), ...change(sha(num * 10 + 7), 0, 'open', 'claimed 2026-12-01T09:00Z')].join('\n')
}

interface World {
  reader: TicketPathReader
  gh: string[][]
  git: { cwd: string; args: string[] }[]
  /** The `git log` calls so far. */
  logs: () => number
  later: (ms: number) => void
  /** The poll's step and its interval, while a Project is watched. */
  timer: { tick: (() => Promise<void>) | null; ms: number | null; started: number }
  tickets: TicketRef[]
}

interface WorldOptions {
  /** Tickets in work whose PR is merged, waiting for Done. */
  merged?: readonly number[]
  /** Tickets whose branch has two merged PRs: opened again after Done. */
  twice?: readonly number[]
  /** Every PR comes from the fork of this account; gh runs as `octo-user`. */
  fork?: string
  /** With `fork`: the Tickets that have a PR of their own beside it. */
  ownToo?: readonly number[]
  /** null: gh refuses to say which account it runs as. */
  login?: null
  /** What gh waits for before it answers, asked at each call. */
  hold?: () => Promise<void> | undefined
  profile?: RunProfile
  /** The Profile cannot be read the first time it is asked. */
  profileFailsOnce?: boolean
  /** The Tickets of a second Project, polled by the same reader. */
  other?: TicketRef[]
  /** The Project spans several repositories: its root holds them and is none itself. */
  severalRepos?: boolean
}

/**
 * A reader over stand-ins: gh answers each Ticket branch with its PR (merged for a Ticket in Done and for those in
 * `merged`), git answers the history of each Ticket file in the repository the Tickets root is in. `hold` makes gh wait
 * until it is let go.
 */
function world(tickets: TicketRef[], options: WorldOptions = {}): World {
  let now = START + 3 * HOUR
  const gh: string[][] = []
  const git: World['git'] = []
  const timer: World['timer'] = { tick: null, ms: null, started: 0 }
  let failProfile = options.profileFailsOnce === true
  const merged = new Set(options.merged ?? [])
  const twice = new Set(options.twice ?? [])
  const numOfBranch = (branch: string): number => Number(branch.split('/')[1])
  const all = (): TicketRef[] => [...tickets, ...(options.other ?? [])]
  const ghStandIn: TicketPathReaderOptions['gh'] = async (_root, args) => {
    gh.push([...args])
    await options.hold?.()
    if (args[0] === 'api') {
      if (options.login === null) throw new Error('HTTP 403')
      return 'octo-user\n'
    }
    if (args[0] === 'pr') {
      const of = (num: number, state: TicketState | undefined) => {
        const own = prOf(num, state === 'done')
        const fork = { ...own, url: `https://github.com/example/demo/pull/${100 + num}`, isCrossRepository: true, headRepositoryOwner: { login: options.fork } }
        return options.ownToo?.includes(num) ? [{ ...fork, number: 900 + num, headRefOid: sha(9000 + num), commits: [] }, own] : [fork]
      }
      if (args.includes('--search')) return JSON.stringify(all().flatMap((item) => of(item.num, item.state)))
      const num = numOfBranch(args[args.indexOf('--head') + 1] ?? '')
      const state = all().find((item) => item.num === num)?.state
      if (state === 'open') return '[]'
      if (options.fork !== undefined) return JSON.stringify(of(num, state))
      if (twice.has(num)) return JSON.stringify([prOf(num, true, 300 + num), prOf(num, true)])
      return JSON.stringify([prOf(num, state === 'done' || merged.has(num))])
    }
    if (args.includes('--branch')) return JSON.stringify(runsOf(numOfBranch(args[args.indexOf('--branch') + 1] ?? '')))
    return '[]'
  }
  const gitStandIn: GitRunner = async (cwd, args) => {
    git.push({ cwd, args: [...args] })
    // Git prints the top level with forward slashes on every system, Windows too.
    if (args.includes('--show-toplevel')) return { code: 0, stdout: `${dirname(cwd).replaceAll('\\', '/')}\n.scratch/\n` }
    if (args.includes('rev-parse')) return { code: 0, stdout: `${sha(1)}\n` }
    if (args.includes('log')) {
      // The history of main names the Ticket file it is asked for; the branches not in main have nothing more.
      if (args.includes('--remotes')) return { code: 0, stdout: '' }
      const num = Number(/issues\/(\d+)/u.exec(args.at(-1) ?? '')?.[1])
      const state = all().find((item) => item.num === num)?.state
      return { code: 0, stdout: state === undefined || state === 'open' ? '' : statusLog(num, state === 'done') }
    }
    return { code: 1, stdout: '' }
  }
  const reader = new TicketPathReader({
    projectRoot: (id) => (id === PROJECT ? ROOT : `/projects/${id}`),
    profile: async () => {
      if (failProfile) {
        failProfile = false
        throw new Error('bin/profile exited with 1')
      }
      return options.profile ?? FULL
    },
    gh: ghStandIn,
    git: gitStandIn,
    tickets: async (root) => (root === ROOT ? tickets : (options.other ?? [])),
    ...(options.severalRepos === undefined ? {} : { severalRepos: async () => options.severalRepos === true }),
    harnessHome: '/harness',
    now: () => now,
    schedule: (tick, ms) => {
      timer.tick = tick
      timer.ms = ms
      timer.started += 1
      return () => {
        timer.tick = null
        timer.ms = null
      }
    },
  })
  return { reader, gh, git, logs: () => git.filter((call) => call.args.includes('log')).length, later: (ms) => void (now += ms), timer, tickets }
}

const readPath = (state: TicketPathState) => {
  if (state.state !== 'read') throw new Error(`the path is not read: ${JSON.stringify(state)}`)
  return state.path
}

describe('the path of one Ticket', () => {
  it('costs at most 2 gh calls and 2 `git log`, and gives the path of the Ticket model 01 builds from them', async () => {
    const w = world([ticket(3, 'done')])
    const path = readPath(await w.reader.read(PROJECT, ticket(3, 'done')))

    // The PRs of its branch and the runs of the branch; the runs of the merge commit change no Stage and are not read.
    expect(w.gh.map((args) => args.slice(0, 2).join(' '))).toEqual(['pr list', 'run list'])
    expect(w.gh.some((args) => args.includes('--commit'))).toBe(false)
    expect(GH_CALLS_PER_TICKET).toBe(2)
    expect(w.gh[0]).toEqual(expect.arrayContaining(['--head', 'ep/03']))
    expect(w.logs()).toBe(2)
    // The history of the Ticket's own file only, in the repository the Tickets root is in.
    for (const call of w.git.filter((item) => item.args.includes('log'))) {
      expect(call.cwd).toBe(ROOT)
      expect(call.args.at(-1)).toMatch(/^\.scratch\/ep\/issues\/03/u)
    }
    expect(w.git[0]).toEqual({ cwd: join(ROOT, '.scratch'), args: ['rev-parse', '--show-toplevel', '--show-prefix'] })

    expect(path.ticket).toBe('ep/03')
    expect(path.done).toBe(true)
    expect(path.stages.map((stage) => stage.id)).toEqual(['implementing', 'ci', 'agent-review', 'gate-merge', 'closing'])
    // The red run and the green one are both in CI.
    expect(path.stages.find((stage) => stage.id === 'ci')?.ci).toEqual({ runs: 2, red: 1 })
    // The Gate's REJECTED sent it back to Implementing, with its reason.
    expect(path.returns.map((item) => item.label)).toContain('Gate REJECTED')
  })

  it('a Project over several repositories: no gh and no git in its root, which holds them and is none itself; the Status line still gives the path', async () => {
    const w = world([ticket(7, 'work')], { severalRepos: true })
    const state = await w.reader.read(PROJECT, ticket(7, 'work'))
    expect(w.gh).toEqual([])
    // git reads the history of the Status line where the Tickets live, and neither the reflog nor the origin of the root.
    expect(w.logs()).toBe(2)
    expect(w.git.filter((call) => call.args.includes('-g') || call.args.includes('remote') || call.args.includes('merge-base'))).toEqual([])
    if (state.state !== 'read') throw new Error(`the path is not read: ${JSON.stringify(state)}`)
    expect(state.problems).toContain(SEVERAL_REPOS)
    expect(state.path.stages.map((stage) => stage.id)).toContain('implementing')
    // One repository: gh as before.
    const one = world([ticket(7, 'work')], { severalRepos: false })
    readPath(await one.reader.read(PROJECT, ticket(7, 'work')))
    expect(one.gh.map((args) => args.slice(0, 2).join(' '))).toEqual(['pr list', 'run list'])
  })

  it('a PR from somebody else\'s fork is on the path of the Ticket only when its `PR:` line names it, read alone or with its Epic (worfy-polish ticket 593)', async () => {
    // The Ticket model gives its lines whole: the reader keeps those that name PRs.
    const named: TicketRef = { ...ticket(3, 'done'), pr: 103 }
    const other = ticket(4, 'done')
    const ran = (state: TicketPathState) => readPath(state).stages.some((stage) => stage.ci?.runs === 2)
    const alone = world([named, other], { fork: 'stranger' })
    expect(ran(await alone.reader.read(PROJECT, (await alone.reader.lookup(PROJECT, EPIC, 3))!))).toBe(true)
    expect(ran(await alone.reader.read(PROJECT, other))).toBe(false)
    const together = await world([named, other], { fork: 'stranger' }).reader.readEpic(PROJECT, EPIC)
    expect(together.map((each) => [each.ticket, ran(each.state)])).toEqual([['ep/03', true], ['ep/04', false]])
  })

  it('while gh never said its account, only the path of the Ticket whose one PR is of a fork says GitHub did not answer, read alone or with its Epic (worfy-polish ticket 593)', async () => {
    const tickets = [ticket(3, 'done'), ticket(4, 'done'), ticket(5, 'done')]
    // The stranger has a branch of Ticket 04 too, which has its own PR; Ticket 05 has the PR of a fork alone.
    const options: WorldOptions = { fork: 'stranger', ownToo: [3, 4], login: null }
    const said = (state: TicketPathState) => {
      if (state.state !== 'read') throw new Error(`the path is not read: ${JSON.stringify(state)}`)
      return [state.path.stages.some((stage) => stage.ci?.runs === 2), state.problems, state.retry]
    }
    const expected = [[true, [], undefined], [true, [], undefined], [false, ['GitHub did not answer: gh api user did not say which account gh runs as: HTTP 403'], 'later']]
    const alone = world(tickets, options)
    const paths: TicketPathState[] = []
    for (const each of tickets) paths.push(await alone.reader.read(PROJECT, each))
    expect(paths.map(said)).toEqual(expected)
    expect((await world(tickets, options).reader.readEpic(PROJECT, EPIC)).map((each) => said(each.state))).toEqual(expected)
  })

  it('a branch with two merged PRs (a Ticket opened again after Done) still costs 2 gh calls', async () => {
    const w = world([ticket(7, 'work')], { twice: [7] })
    readPath(await w.reader.read(PROJECT, ticket(7, 'work')))
    expect(w.gh.map((args) => args.slice(0, 2).join(' '))).toEqual(['pr list', 'run list'])
  })

  it('is kept in memory: the second request of the same Ticket runs neither gh nor git', async () => {
    const w = world([ticket(3, 'done')])
    const first = await w.reader.read(PROJECT, ticket(3, 'done'))
    const calls = [w.gh.length, w.git.length]
    w.later(2 * HOUR)
    expect(await w.reader.read(PROJECT, ticket(3, 'done'))).toBe(first)
    expect(w.reader.get(PROJECT, ticket(3, 'done'))).toBe(first)
    expect([w.gh.length, w.git.length]).toEqual(calls)
  })

  it('is «reading» while it is read, not an empty path; then the subscribers get the path', async () => {
    let release = (): void => undefined
    const hold = new Promise<void>((resolve) => (release = resolve))
    const w = world([ticket(3, 'done')], { hold: () => hold })
    const told: { ticket: string; state: TicketPathState['state'] }[] = []
    w.reader.subscribe((projectId, name, state) => {
      expect(projectId).toBe(PROJECT)
      told.push({ ticket: name, state: state.state })
    })

    expect(w.reader.get(PROJECT, ticket(3, 'done'))).toEqual({ state: 'reading' })
    // Asked again meanwhile: still reading, and no second read.
    expect(w.reader.get(PROJECT, ticket(3, 'done'))).toEqual({ state: 'reading' })
    const pending = w.reader.read(PROJECT, ticket(3, 'done'))
    await vi.waitFor(() => expect(w.gh.length).toBe(1))
    release()
    const state = await pending
    expect(state.state).toBe('read')
    expect(w.reader.get(PROJECT, ticket(3, 'done'))).toBe(state)
    expect(w.gh.filter((args) => args[0] === 'pr')).toHaveLength(1)
    expect(told).toEqual([{ ticket: 'ep/03', state: 'read' }])
  })

  it('says why GitHub did not answer and still gives the path of the local sources', async () => {
    const w = world([ticket(4, 'work')])
    const failing = new TicketPathReader({
      projectRoot: () => ROOT,
      profile: async () => FULL,
      gh: async () => {
        throw new Error('gh: could not resolve host')
      },
      git: async (cwd, args) => {
        if (args.includes('--show-toplevel')) return { code: 0, stdout: `${ROOT}\n.scratch/\n` }
        if (args.includes('log')) return { code: 0, stdout: args.includes('--remotes') ? '' : statusLog(4, false) }
        return { code: args.includes('rev-parse') ? 0 : 1, stdout: '' }
      },
      tickets: async () => w.tickets,
      harnessHome: '/harness',
      now: () => START + 3 * HOUR,
    })
    const state = await failing.read(PROJECT, ticket(4, 'work'))
    expect(state.state).toBe('read')
    if (state.state !== 'read') return
    expect(state.problems).toEqual(['GitHub did not answer: gh: could not resolve host'])
    expect(state.path.stages.map((stage) => stage.id)).toContain('implementing')
  })

  // worfy-polish ticket 460: gh's own account does not read in the place of the Project's.
  it("runs no gh when the Project's account could not be read, says why, and does not take the Ticket for one without a PR", async () => {
    const accountUnread = "the Project's GitHub account could not be read from its Profile: registry is broken"
    const w = world([ticket(4, 'work')], { profile: { ...FULL, account: null, accountReason: 'registry is broken', accountUnread } })
    const problems = [`GitHub did not answer: ${accountUnread}`]
    const state = await w.reader.read(PROJECT, ticket(4, 'work'))
    expect(state).toMatchObject({ state: 'read', problems })
    expect(readPath(state).stages.map((stage) => stage.id)).toContain('implementing')
    // The summary of its Epic: no search either.
    const epic = world([ticket(3, 'done'), ticket(4, 'work')], { profile: { ...FULL, account: null, accountReason: 'registry is broken', accountUnread } })
    const paths = await epic.reader.readEpic(PROJECT, EPIC)
    expect(paths.map((item) => item.state)).toEqual([expect.objectContaining({ state: 'read', problems }), expect.objectContaining({ state: 'read', problems })])
    for (const each of [w, epic]) {
      expect(each.gh).toEqual([])
      // Neither the reflog of the branch nor the remote: they are read for a Ticket known to have no PR.
      expect(each.git.filter((call) => call.args.includes('-g') || call.args.includes('remote'))).toEqual([])
    }
  })

  it('finds a Ticket of the workflow model by its Epic and number', async () => {
    const w = world([ticket(2, 'work'), ticket(3, 'done')])
    expect(await w.reader.lookup(PROJECT, EPIC, 3)).toEqual(ticket(3, 'done'))
    expect(await w.reader.lookup(PROJECT, EPIC, 9)).toBeNull()
  })
})

describe('the history of the Status line', () => {
  it('is read from a git that ends its lines with \\r\\n, as on Windows', async () => {
    const tickets = [ticket(6, 'done')]
    const reader = new TicketPathReader({
      projectRoot: () => ROOT,
      profile: async () => ({ ...FULL, mode: 'silent' }),
      gh: async () => '[]',
      git: async (_cwd, args) => {
        if (args.includes('--show-toplevel')) return { code: 0, stdout: `${ROOT}\r\n.scratch/\r\n` }
        if (args.includes('log') && !args.includes('-g')) return { code: 0, stdout: args.includes('--remotes') ? '' : `${statusLog(6, true).replaceAll('\n', '\r\n')}\r\n` }
        return { code: args.includes('rev-parse') && args.includes('--quiet') ? 0 : 1, stdout: '' }
      },
      tickets: async () => tickets,
      harnessHome: '/harness',
      now: () => START + 3 * HOUR,
    })
    const state = await reader.read(PROJECT, ticket(6, 'done'))
    const path = readPath(state)
    expect(path.done).toBe(true)
    expect(path.attempts[0]?.start).toBe(START)
    expect(state.state === 'read' && state.problems).toEqual([])
  })

  it('is read under a Tickets root elsewhere in its repository (`tickets.root` of the Profile)', async () => {
    const tickets = [ticket(6, 'done')]
    const git: { cwd: string; args: readonly string[] }[] = []
    const reader = new TicketPathReader({
      projectRoot: () => ROOT,
      ticketsRoot: async () => `${ROOT}/docs/tickets`,
      profile: async () => ({ ...FULL, mode: 'silent' }),
      gh: async () => '[]',
      git: async (cwd, args) => {
        git.push({ cwd, args })
        if (args.includes('--show-toplevel')) return { code: 0, stdout: `${ROOT}\ndocs/tickets/\n` }
        if (args.includes('log') && !args.includes('-g')) return { code: 0, stdout: args.includes('--remotes') ? '' : statusLog(6, true, 'docs/tickets/') }
        return { code: args.includes('rev-parse') && args.includes('--quiet') ? 0 : 1, stdout: '' }
      },
      tickets: async () => tickets,
      harnessHome: '/harness',
      now: () => START + 3 * HOUR,
    })
    const path = readPath(await reader.read(PROJECT, ticket(6, 'done')))
    expect(path.done).toBe(true)
    expect(path.attempts[0]?.start).toBe(START)
    expect(git.find((call) => call.args.includes('log'))?.args.at(-1)).toBe('docs/tickets/ep/issues/06.md')
  })

  it('takes the Status line of the workflow model when the Tickets root is no git repository, and says so', async () => {
    const tickets = [ticket(8, 'done', '2026-12-01T11:30Z')]
    const reader = new TicketPathReader({
      projectRoot: () => ROOT,
      ticketsRoot: async () => '/workflow/.scratch',
      profile: async () => ({ ...FULL, mode: 'silent' }),
      gh: async () => '[]',
      git: async () => ({ code: 128, stdout: '' }),
      tickets: async () => tickets,
      harnessHome: '/harness',
      now: () => START + 3 * HOUR,
    })
    const state = await reader.read(PROJECT, tickets[0] as TicketRef)
    const path = readPath(state)
    // Done at the time of its Status line, not open until now.
    expect(path.done).toBe(true)
    expect(state.state === 'read' && state.problems).toEqual(['the Tickets root is not in a git repository: only the current Status line is known'])
  })

  it('adds the Status line of the workflow model that git does not hold yet: a claim not committed', async () => {
    // git holds only the claim of 09 (the stand-in answers by the state of the Ticket in its list: in work).
    const w = world([ticket(9, 'work')])
    const same = readPath(await w.reader.read(PROJECT, ticket(9, 'work', '2026-12-01T09:00Z')))
    expect(same.done).toBe(false)
    expect(same.attempts[0]?.start).toBe(START)
    const other = world([ticket(9, 'work')])
    const path = readPath(await other.reader.read(PROJECT, ticket(9, 'done', '2026-12-01T12:00Z')))
    expect(path.done).toBe(true)
  })
})

// worfy-polish 456: nobody polls a Project no window shows, so a kept path is held against the workflow model.
describe('a Ticket that moved on since its path was read', () => {
  it('read while Queued, then done with no poll in between: the next request reads its life, once', async () => {
    const tickets = [ticket(4, 'open')]
    const w = world(tickets)
    expect(readPath(await w.reader.read(PROJECT, ticket(4, 'open'))).done).toBe(false)

    tickets[0] = ticket(4, 'done')
    expect(w.reader.get(PROJECT, ticket(4, 'done'))).toEqual({ state: 'reading' })
    const path = readPath(await w.reader.read(PROJECT, ticket(4, 'done')))
    expect(path.done).toBe(true)
    expect(path.returns.map((item) => item.label)).toContain('Gate REJECTED')
    const calls = [w.gh.length, w.git.length]
    expect(w.reader.get(PROJECT, ticket(4, 'done')).state).toBe('read')
    await w.reader.read(PROJECT, ticket(4, 'done'))
    expect([w.gh.length, w.git.length]).toEqual(calls)
  })

  it('claimed again: the same state with a new time of its Status line is another life', async () => {
    const w = world([ticket(4, 'done')])
    await w.reader.read(PROJECT, ticket(4, 'done', '2026-12-01'))
    const calls = w.gh.length
    await w.reader.read(PROJECT, ticket(4, 'done', '2026-12-01'))
    expect(w.gh).toHaveLength(calls)
    await w.reader.read(PROJECT, ticket(4, 'done', '2026-12-02'))
    expect(w.gh).toHaveLength(calls + GH_CALLS_PER_TICKET)
  })

  it('moved while its read goes on: the read of the old state ends first, then one of the new', async () => {
    let release = (): void => undefined
    let hold: Promise<void> | undefined = new Promise<void>((resolve) => (release = resolve))
    const tickets = [ticket(4, 'open')]
    let most = 0
    let now = 0
    const w = world(tickets, {
      hold: async () => {
        now += 1
        most = Math.max(most, now)
        await hold
        now -= 1
      },
    })
    const first = w.reader.read(PROJECT, ticket(4, 'open'))
    await vi.waitFor(() => expect(w.gh).toHaveLength(1))
    // Asked by two at once: one read of the new state for both.
    expect(w.reader.get(PROJECT, ticket(4, 'done'))).toEqual({ state: 'reading' })
    const second = w.reader.read(PROJECT, ticket(4, 'done'))
    release()
    hold = undefined
    tickets[0] = ticket(4, 'done')
    await first
    expect(readPath(await second).done).toBe(true)
    expect(w.reader.get(PROJECT, ticket(4, 'done')).state).toBe('read')
    expect(most).toBe(1)
    expect(w.gh.filter((args) => args[0] === 'pr')).toHaveLength(2)
  })

  it('while a read goes on, `get` gives the kept path to the Ticket it is of, and «reading» to one that moved', async () => {
    let release = (): void => undefined
    let hold: Promise<void> | undefined
    const tickets = [ticket(4, 'work')]
    const w = world(tickets, { hold: () => hold })
    const stop = w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    const kept = w.reader.get(PROJECT, ticket(4, 'work'))
    expect(kept.state).toBe('read')
    // The poll reads it again at the same standing: the path stays on screen.
    hold = new Promise<void>((resolve) => (release = resolve))
    w.later(POLL_INTERVAL_MS)
    const polled = w.timer.tick?.()
    await vi.waitFor(() => expect(w.gh).toHaveLength(3))
    expect(w.reader.get(PROJECT, ticket(4, 'work'))).toBe(kept)
    release()
    await polled
    stop()
    // It moved, and its new life is being read: the old path is not given for it, however often it is asked.
    hold = new Promise<void>((resolve) => (release = resolve))
    tickets[0] = ticket(4, 'done')
    expect(w.reader.get(PROJECT, ticket(4, 'done'))).toEqual({ state: 'reading' })
    await vi.waitFor(() => expect(w.gh).toHaveLength(5))
    expect(w.reader.get(PROJECT, ticket(4, 'done'))).toEqual({ state: 'reading' })
    release()
    await vi.waitFor(() => expect(w.reader.get(PROJECT, ticket(4, 'done')).state).toBe('read'))
  })

  it('a read that waited its turn asks the model where the Ticket stands now, not where it stood before the wait', async () => {
    let release = (): void => undefined
    let hold: Promise<void> | undefined = new Promise<void>((resolve) => (release = resolve))
    const tickets = [ticket(4, 'open')]
    const w = world(tickets, { hold: () => hold })
    const told: boolean[] = []
    w.reader.subscribe((_project, _ticket, state) => void (state.state === 'read' && told.push(state.path.done)))
    const first = w.reader.read(PROJECT, ticket(4, 'open'))
    await vi.waitFor(() => expect(w.gh).toHaveLength(1))
    const claimed = w.reader.read(PROJECT, ticket(4, 'work'))
    tickets[0] = ticket(4, 'done')
    release()
    hold = undefined
    await first
    expect(readPath(await claimed).done).toBe(true)
    expect(told).toEqual([false, true])
    // Kept as the path of a Ticket in Done: the next request finds it.
    expect(w.reader.get(PROJECT, ticket(4, 'done')).state).toBe('read')
  })

  it('the poll does not put the path of a Ticket in work in the place of its end, read while the poll went on', async () => {
    let release = (): void => undefined
    let hold: Promise<void> | undefined = new Promise<void>((resolve) => (release = resolve))
    const tickets = [ticket(2, 'work'), ticket(3, 'work')]
    const w = world(tickets, { hold: () => hold })
    const told: string[] = []
    w.reader.subscribe((_project, name, state) => void (state.state === 'read' && told.push(`${name} ${state.path.done}`)))
    const stop = w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.gh).toHaveLength(1))
    // Ticket 02 is being read, and only it waits; 03 goes to Done, and a popover reads its end.
    hold = undefined
    tickets[1] = ticket(3, 'done')
    await w.reader.read(PROJECT, ticket(3, 'done'))
    release()
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    stop()
    expect(told.filter((line) => line.startsWith('ep/03'))).toEqual(['ep/03 true'])
  })
})

// worfy-polish 469: a source that did not answer is asked again; a reason that does not pass by itself is not.
describe('a path a source did not answer for', () => {
  const OFFLINE = 'GitHub did not answer: gh: could not resolve host'
  /** A world whose gh fails while `net.offline`; `net.took` moves the clock on by the time a call takes. */
  function shaky(tickets: TicketRef[], options: WorldOptions = {}) {
    const net: { offline: boolean; took: () => void } = { offline: true, took: () => undefined }
    const w = world(tickets, {
      ...options,
      hold: async () => {
        net.took()
        if (net.offline) throw new Error('gh: could not resolve host')
      },
    })
    return { ...w, net }
  }
  const problemsOf = (state: TicketPathState): string[] => (state.state === 'read' ? state.problems : [state.state])

  it('a Ticket in Done: read again when asked once the interval passed, not before, and kept once GitHub answered', async () => {
    const w = shaky([ticket(3, 'done')])
    const first = await w.reader.read(PROJECT, ticket(3, 'done'))
    expect(first).toMatchObject({ state: 'read', problems: [OFFLINE], retry: 'later' })
    expect(readPath(first).returns).toEqual([])

    w.net.offline = false
    w.later(POLL_INTERVAL_MS - 1)
    expect(w.reader.get(PROJECT, ticket(3, 'done'))).toBe(first)
    expect(await w.reader.read(PROJECT, ticket(3, 'done'))).toBe(first)
    expect(w.gh).toHaveLength(1)

    w.later(1)
    // The old path stays on screen while it is read again.
    expect(w.reader.get(PROJECT, ticket(3, 'done'))).toBe(first)
    const second = await w.reader.read(PROJECT, ticket(3, 'done'))
    expect(problemsOf(second)).toEqual([])
    expect(second).not.toHaveProperty('retry')
    expect(readPath(second).returns.map((item) => item.label)).toContain('Gate REJECTED')
    expect(w.gh).toHaveLength(3)

    w.later(2 * HOUR)
    expect(await w.reader.read(PROJECT, ticket(3, 'done'))).toBe(second)
    expect(w.gh).toHaveLength(3)
  })

  it('a GitHub that goes on failing is asked at most once an interval, by an opening and by Retry alike', async () => {
    const w = shaky([ticket(3, 'done')])
    await w.reader.read(PROJECT, ticket(3, 'done'))
    for (let interval = 1; interval <= 3; interval++) {
      for (const step of [0, POLL_INTERVAL_MS / 2]) {
        w.later(step)
        w.reader.get(PROJECT, ticket(3, 'done'), { retry: true })
        w.reader.get(PROJECT, ticket(3, 'done'))
        await w.reader.read(PROJECT, ticket(3, 'done'))
        expect(w.gh).toHaveLength(interval)
      }
      w.later(POLL_INTERVAL_MS / 2)
    }
  })

  it('Retry: the kept path when it is too soon, «reading» once it is read again', async () => {
    const w = shaky([ticket(3, 'done')])
    const first = await w.reader.read(PROJECT, ticket(3, 'done'))
    expect(w.reader.get(PROJECT, ticket(3, 'done'), { retry: true })).toBe(first)
    w.net.offline = false
    w.later(POLL_INTERVAL_MS)
    expect(w.reader.get(PROJECT, ticket(3, 'done'), { retry: true })).toEqual({ state: 'reading' })
    // Pressed again meanwhile: the same read.
    expect(w.reader.get(PROJECT, ticket(3, 'done'), { retry: true })).toEqual({ state: 'reading' })
    expect(problemsOf(await w.reader.read(PROJECT, ticket(3, 'done')))).toEqual([])
    expect(w.gh).toHaveLength(1 + GH_CALLS_PER_TICKET)
  })

  it('a Ticket in work no window shows: read again when asked', async () => {
    const w = shaky([ticket(4, 'work')])
    const first = await w.reader.read(PROJECT, ticket(4, 'work'))
    expect(problemsOf(first)).toEqual([OFFLINE])
    w.net.offline = false
    w.later(POLL_INTERVAL_MS)
    expect(problemsOf(await w.reader.read(PROJECT, ticket(4, 'work')))).toEqual([])
  })

  it('the poll does not ask a failing GitHub again within the interval of a read a window asked for, and goes on after it', async () => {
    const w = shaky([ticket(4, 'work')])
    const stop = w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    expect(w.gh).toHaveLength(1)
    // A step of the timer that came late: a window asked in between.
    w.later(POLL_INTERVAL_MS + MINUTE)
    await w.reader.read(PROJECT, ticket(4, 'work'))
    expect(w.gh).toHaveLength(2)
    w.later(2 * MINUTE)
    await w.timer.tick?.()
    expect(w.gh).toHaveLength(2)
    w.later(POLL_INTERVAL_MS)
    w.net.took = () => w.later(MINUTE / 2)
    await w.timer.tick?.()
    expect(w.gh).toHaveLength(3)
    // Its own read ended half a minute after that step: the next step reads again all the same.
    w.later(POLL_INTERVAL_MS - MINUTE / 2)
    await w.timer.tick?.()
    expect(w.gh).toHaveLength(4)
    stop()
  })

  it("the Profile's account that could not be read costs no gh: Retry reads at once, an opening after the interval", async () => {
    const options: WorldOptions = { profile: { ...FULL, account: null, accountReason: 'registry is broken', accountUnread: 'registry is broken' } }
    const w = world([ticket(3, 'done')], options)
    const first = await w.reader.read(PROJECT, ticket(3, 'done'))
    expect(first).toMatchObject({ problems: ['GitHub did not answer: registry is broken'], retry: 'now' })
    options.profile = FULL
    expect(w.reader.get(PROJECT, ticket(3, 'done'))).toBe(first)
    expect(w.gh).toEqual([])
    expect(w.reader.get(PROJECT, ticket(3, 'done'), { retry: true })).toEqual({ state: 'reading' })
    expect(problemsOf(await w.reader.read(PROJECT, ticket(3, 'done')))).toEqual([])
    expect(w.gh).toHaveLength(GH_CALLS_PER_TICKET)
  })

  it('a Profile that could not be read: Retry reads at once', async () => {
    const w = world([ticket(3, 'done')], { profileFailsOnce: true })
    expect((await w.reader.read(PROJECT, ticket(3, 'done'))).state).toBe('failed')
    expect(w.reader.get(PROJECT, ticket(3, 'done')).state).toBe('failed')
    expect(w.reader.get(PROJECT, ticket(3, 'done'), { retry: true })).toEqual({ state: 'reading' })
    expect((await w.reader.read(PROJECT, ticket(3, 'done'))).state).toBe('read')
  })

  it('a reason that does not pass by itself is not read again, by Retry neither: several repositories, a Tickets root outside git, a branch that is gone', async () => {
    const several = world([ticket(3, 'done')], { severalRepos: true })
    const calls = { gh: 0, git: 0 }
    const readerOf = (code: number | null, silent: boolean) =>
      new TicketPathReader({
        projectRoot: () => ROOT,
        profile: async () => (silent ? { ...FULL, mode: 'silent' } : FULL),
        gh: async (_root, args) => {
          calls.gh += 1
          return JSON.stringify(args[0] === 'pr' ? [prOf(3, true)] : runsOf(3))
        },
        git: async (_cwd, args) => {
          calls.git += 1
          return { code: args.includes('--git-dir') ? 0 : code, stdout: '' }
        },
        tickets: async () => [ticket(3, 'done')],
        harnessHome: '/harness',
        now: () => now,
      })
    let now = START + 3 * HOUR
    const gone = readerOf(128, true)
    const outside = readerOf(128, false)
    for (const [reader, problems, later] of [
      [several.reader, [SEVERAL_REPOS], several.later],
      [outside, [NO_HISTORY], (ms: number) => void (now += ms)],
      [gone, [NO_HISTORY, 'branch deleted'], (ms: number) => void (now += ms)],
    ] as const) {
      const first = await reader.read(PROJECT, ticket(3, 'done'))
      expect(problemsOf(first)).toEqual(problems)
      expect(first).not.toHaveProperty('retry')
      const spent = [several.gh.length, several.git.length, calls.gh, calls.git]
      later(2 * HOUR)
      expect(reader.get(PROJECT, ticket(3, 'done'), { retry: true })).toBe(first)
      expect(await reader.read(PROJECT, ticket(3, 'done'))).toBe(first)
      expect([several.gh.length, several.git.length, calls.gh, calls.git]).toEqual(spent)
    }
    expect(several.gh).toEqual([])
    expect(calls.gh).toBe(GH_CALLS_PER_TICKET)

    // git that gave no answer at all does not say that the Tickets root is outside git: that passes.
    const silent = await readerOf(null, false).read(PROJECT, ticket(3, 'done'))
    expect(silent).toMatchObject({ problems: [GIT_NO_ANSWER], retry: 'later' })
  })
})

describe('the poll', () => {
  it('reads only the Tickets in work, every 5 minutes; a Ticket in Done or Queued is read only when asked', async () => {
    const tickets = [ticket(1, 'open'), ticket(2, 'work'), ticket(3, 'blocked'), ticket(4, 'done')]
    const w = world(tickets)
    const stop = w.reader.watch(PROJECT)
    expect(w.timer.ms).toBe(POLL_INTERVAL_MS)
    expect(POLL_INTERVAL_MS).toBe(5 * MINUTE)
    await vi.waitFor(() => expect(w.reader.get(PROJECT, ticket(3, 'blocked')).state).toBe('read'))
    const asked = () => [...new Set(w.gh.filter((args) => args[0] === 'pr').map((args) => args[args.indexOf('--head') + 1]))].sort()
    expect(asked()).toEqual(['ep/02', 'ep/03'])

    // Five minutes later the same two again, and only they.
    w.gh.length = 0
    w.later(POLL_INTERVAL_MS)
    await w.timer.tick?.()
    expect(asked()).toEqual(['ep/02', 'ep/03'])

    // The Ticket in Done: only on request, then kept.
    w.gh.length = 0
    readPath(await w.reader.read(PROJECT, ticket(4, 'done')))
    expect(asked()).toEqual(['ep/04'])
    w.gh.length = 0
    w.later(POLL_INTERVAL_MS)
    await w.timer.tick?.()
    expect(asked()).toEqual(['ep/02', 'ep/03'])

    // Watched no more: the timer stops, nothing is read.
    stop()
    expect(w.timer.tick).toBeNull()
  })

  it('forgets the path of a Ticket that left work, so the next request reads it with its end', async () => {
    const tickets = [ticket(2, 'work')]
    const w = world(tickets)
    w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.get(PROJECT, ticket(2, 'work')).state).toBe('read'))
    expect(readPath(w.reader.get(PROJECT, ticket(2, 'work'))).done).toBe(false)

    tickets[0] = ticket(2, 'done')
    w.gh.length = 0
    w.later(POLL_INTERVAL_MS)
    await w.timer.tick?.()
    // Not in work: the poll does not read it.
    expect(w.gh).toEqual([])
    expect(w.reader.get(PROJECT, ticket(2, 'done'))).toEqual({ state: 'reading' })
    await vi.waitFor(() => expect(w.reader.get(PROJECT, ticket(2, 'done')).state).toBe('read'))
    expect(readPath(w.reader.get(PROJECT, ticket(2, 'done'))).done).toBe(true)
  })

  it('forgets a Ticket that left work while it was read, once that read ends', async () => {
    let hold: Promise<void> | undefined
    let release = (): void => undefined
    const tickets = [ticket(2, 'work')]
    // The first read fails (the Profile was not read): the Ticket is asked again by a window once the interval passed.
    const w = world(tickets, { hold: () => hold, profileFailsOnce: true })
    w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    expect(w.reader.get(PROJECT, ticket(2, 'work')).state).toBe('failed')
    w.later(POLL_INTERVAL_MS)
    hold = new Promise<void>((resolve) => (release = resolve))
    // The window's request starts a read that waits for gh; meanwhile the Ticket leaves work and the poll comes.
    expect(w.reader.get(PROJECT, ticket(2, 'work'))).toEqual({ state: 'reading' })
    tickets[0] = ticket(2, 'done')
    await w.timer.tick?.()
    release()
    await w.reader.read(PROJECT, ticket(2, 'work'))
    await new Promise((resolve) => setImmediate(resolve))
    // Its read ended with the Ticket in work: that path is forgotten, and the next request reads the end.
    hold = undefined
    expect(w.reader.get(PROJECT, ticket(2, 'done'))).toEqual({ state: 'reading' })
    await vi.waitFor(() => expect(w.reader.get(PROJECT, ticket(2, 'done')).state).toBe('read'))
    expect(readPath(w.reader.get(PROJECT, ticket(2, 'done'))).done).toBe(true)
  })

  it('a watch within the interval of the last poll does not poll again at once', async () => {
    const w = world([ticket(2, 'work')])
    const stop = w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.get(PROJECT, ticket(2, 'work')).state).toBe('read'))
    stop()
    w.gh.length = 0
    w.later(MINUTE)
    w.reader.watch(PROJECT)
    expect(w.reader.polling()).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(w.gh).toEqual([])
    // The timer goes on: its next step, five minutes on, polls.
    expect(w.timer.ms).toBe(POLL_INTERVAL_MS)
  })

  it('two watches of one Project share one timer; the Project is polled until the last of them stops', async () => {
    const w = world([ticket(2, 'work')])
    const first = w.reader.watch(PROJECT)
    const second = w.reader.watch(PROJECT)
    expect(w.timer.started).toBe(1)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    first()
    first()
    expect(w.timer.tick).not.toBeNull()
    w.gh.length = 0
    w.later(POLL_INTERVAL_MS)
    await w.timer.tick?.()
    expect(w.gh.length).toBe(2)
    second()
    expect(w.timer.tick).toBeNull()
  })
})

describe('the budget of gh calls', () => {
  /** Watches the Projects for an hour: the poll at the watch, then one each 5 minutes, 12 in all. */
  async function anHour(w: World, projects: readonly string[] = [PROJECT]): Promise<number[]> {
    const perPoll: number[] = []
    let before = 0
    for (const project of projects) w.reader.watch(project)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    perPoll.push(w.gh.length - before)
    for (let n = 1; n < HOUR / POLL_INTERVAL_MS; n++) {
      before = w.gh.length
      w.later(POLL_INTERVAL_MS)
      await w.timer.tick?.()
      perPoll.push(w.gh.length - before)
    }
    return perPoll
  }

  it('an Epic with 10 Tickets in work spends at most 360 gh calls an hour, at most 30 a poll', async () => {
    const tickets = Array.from({ length: 10 }, (_, n) => ticket(n + 1, 'work'))
    // Their PRs are merged and wait for Done; two of them were opened again and have two merged PRs.
    const w = world(tickets, { merged: tickets.map((item) => item.num), twice: [1, 2] })
    const perPoll = await anHour(w)
    expect(perPoll).toHaveLength(12)
    expect(POLL_GH_CALLS).toBe(30)
    expect(Math.max(...perPoll)).toBeLessThanOrEqual(POLL_GH_CALLS)
    expect(w.gh.length).toBeLessThanOrEqual(360)
    // Each Ticket in work was read in each poll.
    expect(perPoll.every((count) => count === 20)).toBe(true)
  })

  it('more Tickets in work than one poll pays for: each poll stays at 30, and the ones left over go first next time', async () => {
    const tickets = Array.from({ length: 20 }, (_, n) => ticket(n + 1, 'work'))
    const w = world(tickets, { merged: tickets.map((item) => item.num), twice: tickets.map((item) => item.num) })
    const perPoll = await anHour(w)
    expect(Math.max(...perPoll)).toBeLessThanOrEqual(POLL_GH_CALLS)
    expect(w.gh.length).toBeLessThanOrEqual(360)
    // Every Ticket in work got its path within two polls.
    for (const item of tickets) expect(w.reader.get(PROJECT, item).state).toBe('read')
  })

  it('is one for every Project the reader polls: two Projects with 12 Tickets in work each spend at most 30 a poll together', async () => {
    const tickets = Array.from({ length: 12 }, (_, n) => ticket(n + 1, 'work'))
    const other = Array.from({ length: 12 }, (_, n) => ticket(n + 41, 'work'))
    const w = world(tickets, { other })
    const perPoll = await anHour(w, [PROJECT, OTHER])
    expect(Math.max(...perPoll)).toBeLessThanOrEqual(POLL_GH_CALLS)
    expect(w.gh.length).toBeLessThanOrEqual(360)
    for (const item of tickets) expect(w.reader.get(PROJECT, item).state).toBe('read')
    for (const item of other) expect(w.reader.get(OTHER, item).state).toBe('read')
  })

  it('a new interval does not start with the timer: closing one Project and opening another a minute later spends at most 30 in those 5 minutes', async () => {
    const tickets = Array.from({ length: 12 }, (_, n) => ticket(n + 1, 'work'))
    const other = Array.from({ length: 12 }, (_, n) => ticket(n + 41, 'work'))
    const w = world(tickets, { other })
    const stop = w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    expect(w.gh.length).toBe(24)
    stop()
    expect(w.timer.tick).toBeNull()
    w.later(MINUTE)
    w.reader.watch(OTHER)
    expect(w.timer.started).toBe(2)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    expect(w.gh.length).toBe(POLL_GH_CALLS)
    // The interval that began with the first watch is over at the timer's step: a new 30, of which the 12 Tickets of the
    // Project watched now take 24.
    w.later(POLL_INTERVAL_MS)
    await w.timer.tick?.()
    expect(w.gh.length).toBe(POLL_GH_CALLS + 24)
  })

  it('a timer step a moment before the interval is over waits for its end, then polls with a new 30', async () => {
    const tickets = Array.from({ length: 15 }, (_, n) => ticket(n + 1, 'work'))
    const w = world(tickets)
    w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    expect(w.gh.length).toBe(POLL_GH_CALLS)
    w.later(POLL_INTERVAL_MS - 50)
    const started = performance.now()
    await w.timer.tick?.()
    expect(performance.now() - started).toBeGreaterThanOrEqual(40)
    expect(w.gh.length).toBe(2 * POLL_GH_CALLS)
  })

  it('a timer step well before the interval is over (the timer started again) polls with what is left', async () => {
    const tickets = Array.from({ length: 12 }, (_, n) => ticket(n + 1, 'work'))
    const other = Array.from({ length: 12 }, (_, n) => ticket(n + 41, 'work'))
    const w = world(tickets, { other })
    const stop = w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    stop()
    w.later(3 * MINUTE)
    w.reader.watch(OTHER)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    expect(w.gh.length).toBe(POLL_GH_CALLS)
    w.later(MINUTE)
    await w.timer.tick?.()
    expect(w.gh.length).toBe(POLL_GH_CALLS)
  })

  it('a window switching between two Projects every minute for an hour spends at most 360, at most 30 in each five minutes from the first watch', async () => {
    const tickets = Array.from({ length: 12 }, (_, n) => ticket(n + 1, 'work'))
    const other = Array.from({ length: 12 }, (_, n) => ticket(n + 41, 'work'))
    const w = world(tickets, { other })
    const spent: number[] = []
    let stop = w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
    spent.push(w.gh.length)
    for (let minute = 1; minute < HOUR / MINUTE; minute++) {
      stop()
      w.later(MINUTE)
      stop = w.reader.watch(minute % 2 === 0 ? PROJECT : OTHER)
      await vi.waitFor(() => expect(w.reader.polling()).toBe(false))
      spent.push(w.gh.length)
    }
    stop()
    expect(w.gh.length).toBeLessThanOrEqual(360)
    // Each five minutes from the first watch spend at most 30.
    for (let start = 0; start + 5 <= spent.length; start += 5) expect(spent[start + 4]! - (start === 0 ? 0 : spent[start - 1]!)).toBeLessThanOrEqual(POLL_GH_CALLS)
  })
})

describe('writes nothing', () => {
  let root: string | null = null
  afterEach(() => {
    vi.unstubAllEnvs()
    if (root !== null) removeTestTree(root)
    root = null
  })

  /** Every file under `dir`, with its size and modification time: what a write would change. */
  function snapshot(dir: string): string[] {
    const out: string[] = []
    const walk = (d: string): void => {
      for (const entry of readdirSync(d, { withFileTypes: true })) {
        const path = join(d, entry.name)
        if (entry.isDirectory()) walk(path)
        else {
          const st = statSync(path)
          out.push(`${relative(dir, path)} ${st.size} ${st.mtimeMs}`)
        }
      }
    }
    walk(dir)
    return out.sort()
  }

  /** The folders of a Silent mode Project: the code repository, the Workflow folder beside it, the Harness home and the data folder. */
  function folders() {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-ticket-path-')))
    const top = root
    const dirs = { repo: join(top, 'project'), workflow: join(top, 'workflow'), harnessHome: join(top, 'harness'), dataDir: join(top, 'data') }
    for (const dir of Object.values(dirs)) mkdirSync(dir)
    vi.stubEnv('HOME', top)
    vi.stubEnv('USERPROFILE', top)
    vi.stubEnv('XDG_CONFIG_HOME', top)
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    vi.stubEnv('WORFY_DATA_DIR', dirs.dataDir)
    const git = (cwd: string, ...args: string[]): string =>
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args], {
        cwd,
        env: { ...process.env, HOME: top, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_DATE: at(0), GIT_COMMITTER_DATE: at(0) },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim()
    // The code repository: the Ticket's branch, made from main, with no commit of its own.
    writeFileSync(join(dirs.repo, 'README.md'), 'code\n')
    git(dirs.repo, 'init', '-q')
    git(dirs.repo, 'add', '-A')
    git(dirs.repo, 'commit', '-q', '-m', 'Code')
    git(dirs.repo, 'branch', 'ep/05')
    // The marks file of Silent mode, which `bin/ticket mark` writes.
    const marks = join(dirs.harnessHome, 'runs', 'alpha', 'marks')
    mkdirSync(marks, { recursive: true })
    writeFileSync(join(marks, 'ep-05.json'), JSON.stringify({ epic: EPIC, num: 5, marks: [{ kind: 'review', verdict: 'failure', sha: sha(5), at: at(30) }] }))
    const ticketFile = (status: string): void => {
      const file = join(dirs.workflow, '.scratch', EPIC, 'issues', '05-local.md')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, `# 05 — Local\n\nType: task\nStatus: ${status}\n`)
    }
    return { ...dirs, git, ticketFile, snapshots: () => [snapshot(dirs.repo), snapshot(dirs.workflow), snapshot(dirs.harnessHome), snapshot(dirs.dataDir)] }
  }

  const silentReader = (dirs: ReturnType<typeof folders>, tickets: TicketRef[], gh: string[][]) =>
    new TicketPathReader({
      projectRoot: () => dirs.repo,
      ticketsRoot: async () => join(dirs.workflow, '.scratch'),
      profile: async () => ({ ...FULL, mode: 'silent' }),
      gh: async (_root, args) => {
        gh.push([...args])
        return '[]'
      },
      tickets: async () => tickets,
      harnessHome: dirs.harnessHome,
      now: () => START + 3 * HOUR,
    })

  it('Silent mode with the Workflow folder a git repository of its own: the history of the Ticket file from there', async () => {
    const dirs = folders()
    dirs.ticketFile('open')
    dirs.git(dirs.workflow, 'init', '-q')
    dirs.git(dirs.workflow, 'add', '-A')
    dirs.git(dirs.workflow, 'commit', '-q', '-m', 'Tickets')
    dirs.ticketFile('claimed 2026-12-01T09:05Z')
    dirs.git(dirs.workflow, 'commit', '-q', '-am', 'Claim 05')
    const before = dirs.snapshots()

    const gh: string[][] = []
    const state = await silentReader(dirs, [ticket(5, 'work')], gh).read(PROJECT, ticket(5, 'work'))
    const path = readPath(state)
    // Silent mode: no GitHub; the claim from the Workflow folder's git, the review failure from the marks file.
    expect(gh).toEqual([])
    expect(state.state === 'read' && state.problems).toEqual([])
    expect(path.attempts[0]?.start).toBe(Date.parse('2026-12-01T09:05:00Z'))
    expect(path.stages.map((stage) => stage.id)).toContain('implementing')
    expect(dirs.snapshots()).toEqual(before)
  })

  it('Silent mode with the Ticket file outside every repository: the Status line of the workflow model, and the reason', async () => {
    const dirs = folders()
    dirs.ticketFile('done 2026-12-01T11:00Z')
    const before = dirs.snapshots()

    const done = ticket(5, 'done', '2026-12-01T11:00Z')
    const state = await silentReader(dirs, [done], []).read(PROJECT, done)
    const path = readPath(state)
    expect(path.done).toBe(true)
    expect(state.state === 'read' && state.problems).toEqual(['the Tickets root is not in a git repository: only the current Status line is known'])
    expect(dirs.snapshots()).toEqual(before)
  })
})
