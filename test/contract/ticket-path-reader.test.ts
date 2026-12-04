// The reader of a Ticket's life (src/main/flight-recorder/ticket-path-reader.ts; worfy-ticket-path ticket 03, Seam 2 of
// the spec) on a gh stand-in and a git stand-in that count their calls: what one path costs (up to 3 gh and 2 `git log`),
// the cache in memory, the poll of the Tickets in work every 5 minutes, the Tickets not in work read only when asked,
// the state «reading» while a read goes on, and the budget of gh calls in an hour (owner 2026-12-04, question 1 of the
// spec). The last test runs the real git on a repository in a temporary folder and checks that the reader writes
// nothing: neither into the Project's repository, nor into the Harness home, nor into worfy's data folder (ADR-0005,
// ADR-0092). Nothing here reaches GitHub.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RunProfile } from '../../src/main/flight-recorder/service'
import { GH_CALLS_PER_TICKET, POLL_GH_CALLS, POLL_INTERVAL_MS, TicketPathReader, type TicketPathReaderOptions, type TicketPathState } from '../../src/main/flight-recorder/ticket-path-reader'
import type { GitRunner } from '../../src/main/workflow/stages'
import type { Ticket, TicketState } from '../../src/shared/workflow/types'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { removeTestTree } from '../remove'

const ROOT = '/projects/alpha'
const PROJECT = 'alpha'
const EPIC = 'ep'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const START = Date.parse('2026-12-01T09:00:00Z')

const sha = (n: number): string => n.toString(16).padStart(40, '0')
const at = (minutes: number): string => new Date(START + minutes * MINUTE).toISOString()
const pad = (num: number): string => String(num).padStart(2, '0')
const branchOf = (num: number): string => `${EPIC}/${pad(num)}`

const FULL: RunProfile = { name: 'alpha', mode: 'full', finish: 'pr-green-ci', pipeline: DEFAULT_PIPELINE, account: 'owner', accountReason: null, crossMachineGate: null, reason: null }

function ticket(num: number, state: TicketState): Ticket {
  return { epic: EPIC, num, title: `Ticket ${num}`, state, blockedBy: [], branch: null, statusRaw: state } as unknown as Ticket
}

/** The PR of a Ticket: opened at +10 min, red on check/windows, a fix pushed, merged at +120 min when `merged`. */
function prOf(num: number, merged: boolean): Record<string, unknown> {
  return {
    number: 100 + num,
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
    mergeCommit: merged ? { oid: sha(num * 10 + 9) } : null,
  }
}

/** The workflow runs of a branch: one red, then one green on the new head. */
const runsOf = (num: number): Record<string, unknown>[] => [
  { databaseId: num * 1000 + 2, attempt: 1, name: 'ci', event: 'pull_request', headSha: sha(num * 10 + 2), status: 'completed', conclusion: 'success', createdAt: at(61), startedAt: at(61), updatedAt: at(80) },
  { databaseId: num * 1000 + 1, attempt: 1, name: 'ci', event: 'pull_request', headSha: sha(num * 10 + 1), status: 'completed', conclusion: 'failure', createdAt: at(11), startedAt: at(11), updatedAt: at(30) },
]

/** The diff `git log -p` prints for the claim and the done of a Ticket file, newest first. */
function statusLog(num: number, done: boolean): string {
  const file = `.scratch/${EPIC}/issues/${pad(num)}-a-ticket.md`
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
  git: string[][]
  /** The `git log` calls so far. */
  logs: () => number
  later: (ms: number) => void
  /** The poll's step and its interval, while a Project is watched. */
  timer: { tick: (() => Promise<void>) | null; ms: number | null }
  tickets: Ticket[]
}

/**
 * A reader over stand-ins: gh answers each Ticket branch with its PR (merged for a Ticket in Done and for those in
 * `merged`), git answers the history of each Ticket file. `hold` makes gh wait until it is let go.
 */
function world(tickets: Ticket[], options: { merged?: readonly number[]; hold?: Promise<void>; profile?: RunProfile } = {}): World {
  let now = START + 3 * HOUR
  const gh: string[][] = []
  const git: string[][] = []
  const timer: World['timer'] = { tick: null, ms: null }
  const merged = new Set(options.merged ?? [])
  const numOfBranch = (branch: string): number => Number(branch.split('/')[1])
  const ghStandIn: TicketPathReaderOptions['gh'] = async (root, args) => {
    expect(root).toBe(ROOT)
    gh.push([...args])
    await options.hold
    if (args[0] === 'pr') {
      const num = numOfBranch(args[args.indexOf('--head') + 1] ?? '')
      const state = tickets.find((item) => item.num === num)?.state
      return JSON.stringify(state === 'open' ? [] : [prOf(num, state === 'done' || merged.has(num))])
    }
    if (args.includes('--branch')) return JSON.stringify(runsOf(numOfBranch(args[args.indexOf('--branch') + 1] ?? '')))
    return '[]'
  }
  const gitStandIn: GitRunner = async (_cwd, args) => {
    git.push([...args])
    if (args.includes('rev-parse')) return { code: 0, stdout: `${sha(1)}\n` }
    if (args.includes('log')) {
      // The history of main names the Ticket file it is asked for; the branches not in main have nothing more.
      if (args.includes('--remotes')) return { code: 0, stdout: '' }
      const spec = args.at(-1) ?? ''
      const num = Number(/issues\/(\d+)/u.exec(spec)?.[1])
      const state = tickets.find((item) => item.num === num)?.state
      return { code: 0, stdout: state === undefined || state === 'open' ? '' : statusLog(num, state === 'done') }
    }
    return { code: 1, stdout: '' }
  }
  const reader = new TicketPathReader({
    projectRoot: (id) => {
      expect(id).toBe(PROJECT)
      return ROOT
    },
    profile: async () => options.profile ?? FULL,
    gh: ghStandIn,
    git: gitStandIn,
    tickets: async () => tickets,
    harnessHome: '/harness',
    now: () => now,
    schedule: (tick, ms) => {
      timer.tick = tick
      timer.ms = ms
      return () => {
        timer.tick = null
        timer.ms = null
      }
    },
  })
  return { reader, gh, git, logs: () => git.filter((args) => args.includes('log')).length, later: (ms) => void (now += ms), timer, tickets }
}

const readPath = (state: TicketPathState) => {
  if (state.state !== 'read') throw new Error(`the path is not read: ${JSON.stringify(state)}`)
  return state.path
}

describe('the path of one Ticket', () => {
  it('costs at most 3 gh calls and 2 `git log`, and gives the path of the Ticket model 01 builds from them', async () => {
    const w = world([ticket(3, 'done')])
    const path = readPath(await w.reader.read(PROJECT, ticket(3, 'done')))

    // The PR of its branch, the runs of the branch, the runs of the merge commit.
    expect(w.gh.map((args) => args.slice(0, 2).join(' '))).toEqual(['pr list', 'run list', 'run list'])
    expect(w.gh.length).toBeLessThanOrEqual(GH_CALLS_PER_TICKET)
    expect(w.gh[0]).toEqual(expect.arrayContaining(['--head', 'ep/03']))
    expect(w.logs()).toBe(2)
    // The history of the Ticket's own file only, not of every Ticket of the Project.
    for (const args of w.git.filter((item) => item.includes('log'))) expect(args.at(-1)).toMatch(/^\.scratch\/ep\/issues\/03/u)

    expect(path.ticket).toBe('ep/03')
    expect(path.done).toBe(true)
    expect(path.stages.map((stage) => stage.id)).toEqual(['implementing', 'ci', 'agent-review', 'gate-merge', 'closing'])
    // The red run and the green one are both in CI.
    expect(path.stages.find((stage) => stage.id === 'ci')?.ci).toEqual({ runs: 2, red: 1 })
    // The Gate's REJECTED sent it back to Implementing, with its reason.
    expect(path.returns.map((item) => item.label)).toContain('Gate REJECTED')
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
    const w = world([ticket(3, 'done')], { hold })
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
      git: async (_cwd, args) => {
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
})

describe('the history of the Status line', () => {
  it('is read from a git that ends its lines with \\r\\n, as on Windows', async () => {
    const tickets = [ticket(6, 'done')]
    const reader = new TicketPathReader({
      projectRoot: () => ROOT,
      profile: async () => ({ ...FULL, mode: 'silent' }),
      gh: async () => '[]',
      git: async (_cwd, args) => {
        if (args.includes('log') && !args.includes('-g')) return { code: 0, stdout: args.includes('--remotes') ? '' : `${statusLog(6, true).replaceAll('\n', '\r\n')}\r\n` }
        return { code: args.includes('rev-parse') && args.includes('--quiet') ? 0 : 1, stdout: '' }
      },
      tickets: async () => tickets,
      harnessHome: '/harness',
      now: () => START + 3 * HOUR,
    })
    const path = readPath(await reader.read(PROJECT, ticket(6, 'done')))
    expect(path.done).toBe(true)
    expect(path.attempts[0]?.start).toBe(START)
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

  it('a watch within the interval of the last poll does not poll again at once', async () => {
    const w = world([ticket(2, 'work')])
    const stop = w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.get(PROJECT, ticket(2, 'work')).state).toBe('read'))
    stop()
    w.gh.length = 0
    w.later(MINUTE)
    w.reader.watch(PROJECT)
    expect(w.reader.polling(PROJECT)).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(w.gh).toEqual([])
    // The timer goes on: its next step, five minutes on, polls.
    expect(w.timer.ms).toBe(POLL_INTERVAL_MS)
  })
})

describe('the budget of gh calls', () => {
  /** Watches the Project for an hour: the poll at the watch, then one each 5 minutes, 12 in all. */
  async function anHour(w: World): Promise<number[]> {
    const perPoll: number[] = []
    let before = 0
    w.reader.watch(PROJECT)
    await vi.waitFor(() => expect(w.reader.polling(PROJECT)).toBe(false))
    perPoll.push(w.gh.length - before)
    for (let n = 1; n < HOUR / POLL_INTERVAL_MS; n++) {
      before = w.gh.length
      w.later(POLL_INTERVAL_MS)
      await w.timer.tick?.()
      perPoll.push(w.gh.length - before)
    }
    return perPoll
  }

  it('an Epic with 10 Tickets in work spends at most 360 gh calls an hour, 30 a poll', async () => {
    const tickets = Array.from({ length: 10 }, (_, n) => ticket(n + 1, 'work'))
    // Their PRs are merged and wait for Done: each costs all 3 calls.
    const w = world(tickets, { merged: tickets.map((item) => item.num) })
    const perPoll = await anHour(w)
    expect(perPoll).toHaveLength(12)
    expect(Math.max(...perPoll)).toBeLessThanOrEqual(POLL_GH_CALLS)
    expect(POLL_GH_CALLS).toBe(30)
    expect(w.gh.length).toBeLessThanOrEqual(360)
    // Each Ticket in work was read in each poll.
    expect(perPoll.every((count) => count === 30)).toBe(true)
  })

  it('more Tickets in work than one poll pays for: each poll stays at 30, and the ones left over go first next time', async () => {
    const tickets = Array.from({ length: 15 }, (_, n) => ticket(n + 1, 'work'))
    const w = world(tickets, { merged: tickets.map((item) => item.num) })
    const perPoll = await anHour(w)
    expect(Math.max(...perPoll)).toBeLessThanOrEqual(POLL_GH_CALLS)
    expect(w.gh.length).toBeLessThanOrEqual(360)
    // Every Ticket in work got its path within two polls.
    for (const item of tickets) expect(w.reader.get(PROJECT, item).state).toBe('read')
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

  it('into the Project’s repository, the Harness home or worfy’s data folder: real git, a marks file, a branch without a PR', async () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-ticket-path-')))
    const repo = join(root, 'project')
    const harnessHome = join(root, 'harness')
    const dataDir = join(root, 'data')
    for (const dir of [repo, harnessHome, dataDir]) mkdirSync(dir)
    vi.stubEnv('HOME', root)
    vi.stubEnv('USERPROFILE', root)
    vi.stubEnv('XDG_CONFIG_HOME', root)
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    vi.stubEnv('WORFY_DATA_DIR', dataDir)
    const git = (...args: string[]): string =>
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args], {
        cwd: repo,
        env: { ...process.env, HOME: root ?? '', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_DATE: at(0), GIT_COMMITTER_DATE: at(0) },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim()
    const file = join(repo, '.scratch', EPIC, 'issues', '05-local.md')
    const write = (status: string): void => {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, `# 05 — Local\n\nType: task\nStatus: ${status}\n`)
    }
    git('init', '-q')
    write('open')
    git('add', '-A')
    git('commit', '-q', '-m', 'Tickets')
    write('claimed 2026-12-01T09:05Z')
    git('commit', '-q', '-am', 'Claim 05')
    git('branch', 'ep/05')
    // The marks file of Silent mode, which `bin/ticket mark` writes.
    const marks = join(harnessHome, 'runs', 'alpha', 'marks')
    mkdirSync(marks, { recursive: true })
    writeFileSync(join(marks, 'ep-05.json'), JSON.stringify({ epic: EPIC, num: 5, marks: [{ kind: 'review', verdict: 'failure', sha: sha(5), at: at(30) }] }))
    const before = [snapshot(repo), snapshot(harnessHome), snapshot(dataDir)]

    const gh: string[][] = []
    const reader = new TicketPathReader({
      projectRoot: () => repo,
      profile: async () => ({ ...FULL, mode: 'silent' }),
      gh: async (_root, args) => {
        gh.push([...args])
        return '[]'
      },
      tickets: async () => [ticket(5, 'work')],
      harnessHome,
      now: () => START + 3 * HOUR,
    })
    const state = await reader.read(PROJECT, ticket(5, 'work'))
    const path = readPath(state)
    // Silent mode: no GitHub; the claim from git, the review failure from the marks file.
    expect(gh).toEqual([])
    expect(path.stages.map((stage) => stage.id)).toContain('implementing')
    // The path starts at the claim the history of the Ticket file holds.
    expect(path.attempts[0]?.start).toBe(Date.parse('2026-12-01T09:05:00Z'))
    expect([snapshot(repo), snapshot(harnessHome), snapshot(dataDir)]).toEqual(before)
  })
})
