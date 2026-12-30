// GitHub for Flight Recorder (src/main/flight-recorder/github.ts and src/shared/flight-recorder/from-github.ts;
// worfy-flight-recorder ticket 15) against a gh stand-in named by WORFY_GH (test/fixtures/flight-recorder/gh-night-run.mjs),
// which answers with the gh answers of the night-Run fixture: the PRs and CI runs of the Run's Tickets by their
// branch, at most one gh read a minute, «GitHub did not answer» with the local part of the timeline when gh
// fails, and gh run as the Project's account through the PR tracker. Nothing here reaches GitHub.
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GithubReader, PR_FIELDS, RUN_FIELDS, type GithubRead } from '../../src/main/flight-recorder/github'
import { repoPageUrl } from '../../src/main/github/remote'
import { githubHealth, type GithubHealth } from '../../src/main/github/github-health'
import { accountAuth, ghRunner, PrTracker } from '../../src/main/github/prs'
import { githubFacts, githubNoAnswer, type GithubFacts } from '../../src/shared/flight-recorder/from-github'
import { parseJournal, walkRun } from '../../src/shared/flight-recorder/journal-walk.mjs'
import { buildTimeline, LOST_SOURCE_LABELS, type RunFacts } from '../../src/shared/flight-recorder/spans'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'

const FIXTURES = join(__dirname, '..', 'fixtures', 'flight-recorder')
const NIGHT = join(FIXTURES, 'night-run')
const STAND_IN = join(FIXTURES, 'gh-night-run.mjs')
const NIGHT_RUN = '2026-10-17T22-29-32-707Z-58e783'
const ACCOUNT = 'night-owner'
const TOKEN = 'token-of-night-owner'
const MINUTE = 60_000

// A token the developer's shell exports must reach no stand-in: it logs GH_TOKEN.
beforeEach(() => {
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) vi.stubEnv(name, undefined)
})

const temps: string[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const iso = (ms: number): string => new Date(ms).toISOString()

/** The local part of the night Run's timeline: the Run and its Waves from the Journal. */
async function nightLocal(): Promise<RunFacts> {
  const walked = walkRun(parseJournal(await readFile(join(NIGHT, 'data', 'autopilot', `${NIGHT_RUN}.jsonl`), 'utf8')).events)
  const startedAt = iso(walked.started?.at ?? 0)
  const stoppedAt = iso(walked.stopped?.at ?? 0)
  return {
    run: { id: NIGHT_RUN, startedAt, stoppedAt, live: false, reason: walked.stopped?.reason ?? 'stopped' },
    now: stoppedAt,
    pipeline: DEFAULT_PIPELINE,
    waves: walked.waves.map((wave) => ({ number: wave.wave, startedAt: iso(wave.start), finishedAt: wave.end === null ? null : iso(wave.end), tickets: wave.tickets })),
    ticketEvents: [],
    work: [],
    retryCauses: [],
    waits: [],
    turns: [],
    lost: [],
    orchestratorMarks: [],
  }
}

const TICKETS = ['03', '07', '04', '05'].map((ticket) => ({ ticket, branch: `worfy-pipeline/${ticket}` }))
const BRANCHES = TICKETS.map(({ branch }) => branch)

/**
 * The stand-in behind the PR tracker as the app builds it: `ghRunner` with WORFY_GH, `accountAuth` with the
 * Project's account, and the reader on `PrTracker.gh`. `calls()` — what gh was run with, and the GH_TOKEN it had.
 */
async function nightWorld(account: string = ACCOUNT, health?: GithubHealth) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'worfy-fr-gh-')))
  temps.push(dir)
  const log = join(dir, 'calls.jsonl')
  const failFile = join(dir, 'fail')
  await writeFile(log, '')
  let now = Date.parse('2026-11-01T10:00:00Z')
  const run = ghRunner({ processEnv: { WORFY_GH: STAND_IN }, env: async () => ({ ...process.env, FR_GH_DIR: join(NIGHT, 'gh'), FR_GH_LOG: log, FR_GH_FAIL: failFile, FR_GH_ACCOUNT: ACCOUNT, FR_GH_TOKEN: TOKEN }) })
  const tracker = new PrTracker({ run, auth: accountAuth({ account: () => Promise.resolve(account), run }) })
  const reader = new GithubReader({ gh: (root, args) => tracker.gh(root, args), now: () => now, ...(health === undefined ? {} : { health }) })
  const calls = async (): Promise<{ token: string | null; args: string[] }[]> =>
    (await readFile(log, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { token: string | null; args: string[] })
  return {
    root: dir,
    reader,
    calls,
    later: (ms: number) => void (now += ms),
    fail: (text: string) => writeFile(failFile, text),
    heal: () => rm(failFile, { force: true }),
  }
}

async function factsOf(read: GithubRead, local: RunFacts, crossMachineGate = null as Parameters<typeof githubFacts>[1]['crossMachineGate']): Promise<GithubFacts> {
  if (read.answer === null) return githubNoAnswer()
  return githubFacts(read.answer, { tickets: TICKETS, window: { start: local.run.startedAt, end: local.run.stoppedAt }, account: 'owner', crossMachineGate })
}

const withFacts = (local: RunFacts, facts: GithubFacts): RunFacts => ({ ...local, ticketEvents: facts.ticketEvents, work: facts.work, waits: facts.waits, lost: facts.lost })

describe('the night Run from gh', () => {
  it('gives the PRs and the CI runs of the Tickets by their branch; a second read within the minute runs no gh', async () => {
    const world = await nightWorld()
    const local = await nightLocal()
    const read = await world.reader.read(world.root, BRANCHES)
    expect(read.error).toBeNull()
    const facts = await factsOf(read, local)

    const opened = Object.fromEntries(facts.ticketEvents.flatMap((event) => (event.event === 'pr-opened' ? [[event.ticket, event.pr]] : [])))
    expect(opened).toEqual({ '03': 457, '07': 460, '04': 467, '05': 468 })
    const merges = facts.ticketEvents.flatMap((event) => (event.event === 'merge' ? [[event.ticket, event.pr, event.sha?.slice(0, 8)]] : []))
    expect(merges).toEqual([
      ['03', 457, '8f0f945f'],
      ['04', 467, 'e074b41f'],
      ['05', 468, '786aee97'],
      ['07', 460, '62a4c4ab'],
    ])
    // CI ran in batch on main: the runs of the merge commits of #460 and #467 are those Tickets' CI.
    expect(facts.work.map(({ ticket, id, kind, start, end, outcome }) => ({ ticket, id, kind, start, end, outcome }))).toEqual([
      { ticket: '04', id: 'gh-run:39092198641', kind: 'ci', start: '2026-10-18T03:02:21Z', end: '2026-10-18T03:15:26Z', outcome: 'ok' },
      { ticket: '07', id: 'gh-run:39084438682', kind: 'ci', start: '2026-10-18T00:53:30Z', end: '2026-10-18T01:11:29Z', outcome: 'ok' },
    ])
    // #460: REJECTED, then VERIFIED, from the comments. #468: the review and check/windows statuses of its head, and
    // its two REJECTED comments of 02:12 and 02:42, written before its head commit (rebased at 15:42).
    const marks = facts.ticketEvents.flatMap((event) => (event.event === 'mark' ? [[event.ticket, event.mark, event.verdict, event.at]] : []))
    expect(marks).toEqual([
      ['03', 'review', 'success', '2026-10-17T23:29:05Z'],
      ['04', 'review', 'success', '2026-10-18T02:12:44Z'],
      ['04', 'review', 'success', '2026-10-18T02:48:07Z'],
      ['05', 'check/windows', 'success', '2026-10-18T15:58:23Z'],
      ['05', 'review', 'success', '2026-10-18T15:58:22Z'],
      ['05', 'review', 'failure', '2026-10-18T02:12:45Z'],
      ['05', 'review', 'failure', '2026-10-18T02:42:19Z'],
      ['07', 'review', 'failure', '2026-10-18T00:19:24Z'],
      ['07', 'review', 'success', '2026-10-18T00:39:35Z'],
    ])

    const timeline = buildTimeline(withFacts(local, facts))
    expect(timeline.spans.filter((span) => span.kind === 'ci').map((span) => span.links.ticket)).toEqual(['07', '04'])
    expect(timeline.spans.filter((span) => span.kind === 'ticket').map((span) => span.name).sort()).toEqual(['03', '04', '05', '07'])

    const ran = (await world.calls()).length
    // pr list per branch, run list per branch with a PR, run list per merge commit; each with gh auth token first.
    expect(ran).toBe(2 * (4 + 4 + 4))
    world.later(MINUTE - 1)
    expect(await world.reader.read(world.root, [...BRANCHES].reverse())).toBe(read)
    expect((await world.calls()).length).toBe(ran)
    world.later(1)
    expect((await world.reader.read(world.root, BRANCHES)).error).toBeNull()
    expect((await world.calls()).length).toBe(2 * ran)
    // Another Run of the Project, other branches: its own read, not the answer of the first.
    const other = await world.reader.read(world.root, ['worfy-pipeline/07'])
    expect(other.answer?.prs.map((pr) => pr.number)).toEqual([460])
    expect((await world.calls()).length).toBe(2 * ran + 2 * 3)
  })

  it('asks gh for the fields of pr-facts.mjs with labels, and for the exact branch', async () => {
    const world = await nightWorld()
    await world.reader.read(world.root, ['worfy-pipeline/07'])
    const args = (await world.calls()).map((call) => call.args).filter((call) => call[0] !== 'auth')
    expect(args).toEqual([
      ['pr', 'list', '--state', 'all', '--head', 'worfy-pipeline/07', '--limit', '10', '--json', PR_FIELDS],
      ['run', 'list', '--branch', 'worfy-pipeline/07', '--limit', '50', '--json', RUN_FIELDS],
      ['run', 'list', '--commit', '62a4c4ab2456d342a243a33de8ee67ea72a161a6', '--limit', '20', '--json', RUN_FIELDS],
    ])
    expect(PR_FIELDS.split(',')).toEqual(expect.arrayContaining(['number', 'headRefName', 'statusCheckRollup', 'comments', 'commits', 'labels', 'mergeCommit']))
  })

  it('leaves out the PR of a branch of the same name in the fork of somebody else, and its CI (worfy-polish ticket 593)', async () => {
    const pr = (number: number, owner?: string) => ({
      number,
      headRefName: 'demo/01',
      state: 'OPEN',
      ...(owner === undefined ? { isCrossRepository: false } : { isCrossRepository: true, headRepositoryOwner: { login: owner } }),
      commits: [{ oid: `${number}`.repeat(20) }],
    })
    const read = async (prs: unknown[], prefix?: string) => {
      const asked: string[] = []
      const reader = new GithubReader({
        gh: async (_root, args) => {
          asked.push(args.slice(0, 2).join(' '))
          if (args[0] === 'api') return 'octo-user\n'
          return JSON.stringify(args[0] === 'pr' ? prs : [{ databaseId: 1, headSha: '11'.repeat(20) }, { databaseId: 2, headSha: '12'.repeat(20) }, { databaseId: 3 }])
        },
      })
      const { answer } = await reader.read('/r', ['demo/01'], prefix === undefined ? {} : { prefix })
      return { asked, prs: answer?.prs.map((each) => [each.number, each.ciRuns?.map((run) => run.databaseId)]) }
    }
    for (const prefix of [undefined, 'demo/']) {
      expect((await read([pr(12, 'stranger'), pr(11)], prefix)).prs).toEqual([[11, [1, 3]]])
      // Nothing of the Ticket: its runs are not asked for.
      expect(await read([pr(12, 'stranger')], prefix)).toEqual({ asked: ['pr list', 'api user'], prs: [] })
      expect((await read([pr(12, 'Octo-User')], prefix)).prs).toEqual([[12, [1, 2, 3]]])
      expect(await read([pr(11)], prefix)).toEqual({ asked: ['pr list', 'run list'], prs: [[11, [1, 2, 3]]] })
    }
  })

  describe('whose fork a PR is from (worfy-polish ticket 593)', () => {
    const oid = (digits: string) => digits.repeat(20)
    const forkPr = (number: number, owner: string, extra: object = {}) => ({ number, url: `https://github.com/example/demo/pull/${number}`, headRefName: 'demo/01', state: 'OPEN', isCrossRepository: true, headRepositoryOwner: { login: owner }, commits: [{ oid: oid(String(number)) }], ...extra })
    /** A reader over these PRs, whose branch has the CI runs 1 on commit 11.. and 2 on commit 12..; `says` changes who gh is, null: it refuses to say. */
    function forks(prs: unknown[], login: string | null = 'octo-user') {
      let now = 0
      const asked: string[] = []
      const reader = new GithubReader({
        gh: async (_root, args) => {
          asked.push(args.slice(0, 2).join(' '))
          if (args[0] === 'api') {
            if (login === null) throw new Error('HTTP 403: API rate limit exceeded')
            return `${login}\n`
          }
          return JSON.stringify(args[0] === 'pr' ? prs : [{ databaseId: 1, headSha: oid('11') }, { databaseId: 2, headSha: oid('12') }])
        },
        now: () => now,
      })
      const numbers = ({ answer }: GithubRead) => answer?.prs.map((each) => each.number)
      return { reader, numbers, logins: () => asked.filter((call) => call === 'api user').length, says: (next: string | null) => void (login = next), later: (ms: number) => void (now += ms) }
    }

    it('a refusal of `gh api user` keeps the login known before', async () => {
      const { reader, numbers, logins, says, later } = forks([forkPr(12, 'octo-user'), forkPr(13, 'stranger')])
      expect(numbers(await reader.read('/r', ['demo/01']))).toEqual([12])
      later(MINUTE)
      await reader.read('/r', ['demo/01'])
      expect(logins()).toBe(1)
      later(5 * MINUTE)
      says(null)
      expect(numbers(await reader.read('/r', ['demo/01']))).toEqual([12])
      expect(logins()).toBe(2)
    })

    const REFUSED = 'gh api user did not say which account gh runs as: HTTP 403: API rate limit exceeded'

    it('a login never known: a branch with only the PR of a fork is undecided, with the reason; Retry asks again', async () => {
      const { reader, numbers, logins, says } = forks([forkPr(12, 'octo-user')], null)
      const read = await reader.read('/r', ['demo/01', 'demo/02'])
      expect(read.error).toBeNull()
      expect(numbers(read)).toEqual([])
      expect([read.answer?.undecided?.reason, read.answer?.undecided?.prs.map((each) => each.number)]).toEqual([REFUSED, [12, 12]])
      expect(logins()).toBe(1)
      says('octo-user')
      expect(numbers(await reader.read('/r', ['demo/01', 'demo/02'], { retry: true }))).toEqual([12, 12])
    })

    it('a login never known, and the PR of a stranger on one of three branches: the own PRs of all three are given, by branch and by prefix', async () => {
      const own = [11, 12, 13].map((number, index) => ({ number, headRefName: `demo/0${index + 1}`, state: 'OPEN', isCrossRepository: false }))
      const reader = () =>
        new GithubReader({
          gh: async (_root, args) => {
            if (args[0] === 'api') throw new Error('HTTP 403: API rate limit exceeded')
            if (args[0] !== 'pr') return '[]'
            const all = [forkPr(99, 'stranger', { headRefName: 'demo/02' }), ...own]
            return JSON.stringify(args.includes('--search') ? all : all.filter((each) => each.headRefName === args[args.indexOf('--head') + 1]))
          },
        })
      for (const options of [{}, { prefix: 'demo/' }]) {
        const { answer } = await reader().read('/r', ['demo/01', 'demo/02', 'demo/03'], options)
        expect(answer?.prs.map((each) => each.number)).toEqual([11, 12, 13])
        // Its branch has an own PR: nothing is missing there.
        expect(answer?.undecided).toBeUndefined()
      }
    })

    it('a PR that a `PR:` line of the Ticket names is the Ticket\'s from any fork, with its CI, and nobody is asked who gh is', async () => {
      const { reader, logins } = forks([forkPr(12, 'stranger')], null)
      const { answer } = await reader.read('/r', ['demo/01'], { tickets: [{ epic: 'demo', num: 1, prs: [{ repo: 'example/demo', number: 12 }] }] })
      expect(answer?.prs.map((each) => [each.number, each.ciRuns?.map((run) => run.databaseId)])).toEqual([[12, [1, 2]]])
      expect(logins()).toBe(0)
    })

    it('a PR that another Ticket names, or a line of another repository, is not this one\'s', async () => {
      for (const ticket of [{ epic: 'demo', num: 2, pr: 12 }, { epic: 'demo', num: 1, prs: [{ repo: 'other', number: 12 }] }]) {
        const { reader, numbers } = forks([forkPr(12, 'stranger')])
        expect(numbers(await reader.read('/r', ['demo/01'], { tickets: [ticket] }))).toEqual([])
      }
    })

    it('keeps the CI of the own PR when somebody took its commits into a fork and added one', async () => {
      const own = { number: 11, headRefName: 'demo/01', state: 'OPEN', isCrossRepository: false, headRefOid: oid('11'), commits: [{ oid: oid('11') }] }
      const taken = forkPr(12, 'stranger', { headRefOid: oid('12'), commits: [{ oid: oid('11') }, { oid: oid('12') }] })
      const runs = async (prs: unknown[]) => (await forks(prs).reader.read('/r', ['demo/01'])).answer?.prs.map((each) => [each.number, each.ciRuns?.map((run) => run.databaseId)])
      expect(await runs([taken, own])).toEqual([[11, [1]]])
      // gh gave no commits of the own PR: its head tells its runs.
      expect(await runs([taken, { ...own, commits: undefined }])).toEqual([[11, [1]]])
    })
  })

  it('gives the Wait other-machine of #468: from its opening to the Mac checks report', async () => {
    const world = await nightWorld()
    const local = await nightLocal()
    const facts = await factsOf(await world.reader.read(world.root, BRANCHES), local, { label: 'needs-mac-gate', checksSection: 'Mac checks' })
    expect(facts.waits.map(({ cause, start, end, tickets }) => ({ cause, start, end, tickets }))).toEqual([{ cause: 'other-machine', start: '2026-10-18T02:00:50Z', end: '2026-10-18T15:58:37Z', tickets: ['05'] }])
  })
})

describe('GitHub did not answer', () => {
  it('marks the CI of every Ticket «GitHub did not answer», keeps the local part, and reads gh again after the minute or on Retry', async () => {
    const world = await nightWorld()
    const local = await nightLocal()
    await world.fail('error connecting to api.github.com')
    const read = await world.reader.read(world.root, BRANCHES)
    expect(read).toMatchObject({ answer: null, error: 'error connecting to api.github.com' })

    const timeline = buildTimeline(withFacts(local, await factsOf(read, local)))
    expect(timeline.spans.filter((span) => span.kind === 'wave').length).toBe(2)
    expect(timeline.spans.filter((span) => span.kind === 'ticket').map((span) => span.name).sort()).toEqual(['03', '04', '05', '07'])
    const lost = timeline.spans.filter((span) => span.lost !== null)
    expect(lost.map((span) => [span.kind, span.links.ticket, LOST_SOURCE_LABELS[span.lost ?? 'github-no-answer']]).sort()).toEqual(
      ['03', '04', '05', '07'].map((ticket) => ['ci', ticket, 'GitHub did not answer']),
    )

    // A failing gh is not run more than once a minute either; Retry runs it at once.
    const ran = (await world.calls()).length
    expect(ran).toBeGreaterThan(0)
    world.later(1_000)
    expect(await world.reader.read(world.root, BRANCHES)).toBe(read)
    expect((await world.calls()).length).toBe(ran)
    const retried = await world.reader.read(world.root, BRANCHES, { retry: true })
    expect(retried.error).toBe('error connecting to api.github.com')
    expect((await world.calls()).length).toBeGreaterThan(ran)

    // gh answers again: the next read after the minute gives the facts.
    await world.heal()
    world.later(MINUTE)
    const healed = await world.reader.read(world.root, BRANCHES)
    expect(healed.error).toBeNull()
    expect((await factsOf(healed, local)).lost).toEqual([])
  })

  it('a branch gh would read as an option is not asked for, nor a merge commit that is not a sha', async () => {
    const asked: string[][] = []
    const answer = JSON.stringify([{ number: 3, headRefName: 'e/03', state: 'MERGED', mergeCommit: { oid: '--foo' } }])
    const reader = new GithubReader({ gh: async (_root, args) => (asked.push([...args]), args[0] === 'pr' ? answer : '[]') })
    const read = await reader.read('/r', ['-x', 'e/03'])
    expect(read.answer?.prs.map((pr) => [pr.number, pr.mergeRuns])).toEqual([[3, []]])
    expect(asked.map((args) => args.slice(0, 4))).toEqual([
      ['pr', 'list', '--state', 'all'],
      ['run', 'list', '--branch', 'e/03'],
    ])
    expect(asked.flat()).not.toContain('-x')
  })

  it('two reads at once run gh once and share its answer', async () => {
    let calls = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const reader = new GithubReader({ gh: async () => (calls++, await gate, '[]') })
    const first = reader.read('/r', ['e/01'])
    const second = reader.read('/r', ['e/01'], { retry: true })
    release()
    const [a, b] = await Promise.all([first, second])
    expect(a).toBe(b)
    expect(calls).toBe(1)
  })

  it('an answer that is not JSON, or not a list, is no answer either', async () => {
    const world = await nightWorld()
    const reader = new GithubReader({ gh: async () => 'Welcome to GitHub CLI!' })
    expect(await reader.read(world.root, BRANCHES)).toMatchObject({ answer: null, error: 'gh pr list gave an answer that is not JSON' })
    const object = new GithubReader({ gh: async () => '{"message":"Bad credentials"}' })
    expect(await object.read(world.root, BRANCHES)).toMatchObject({ answer: null, error: 'gh pr list gave no list' })
  })
})

describe('the Project’s account', () => {
  it('every gh call of a read runs with GH_TOKEN of the Profile’s account, as gh() of prs.ts', async () => {
    const world = await nightWorld()
    await world.reader.read(world.root, BRANCHES)
    const calls = await world.calls()
    const reads = calls.filter((call) => call.args[0] !== 'auth')
    expect(reads.length).toBe(12)
    expect(new Set(reads.map((call) => call.token))).toEqual(new Set([TOKEN]))
    expect(calls.filter((call) => call.args[0] === 'auth').map((call) => call.args)).toEqual(Array.from({ length: 12 }, () => ['auth', 'token', '-u', ACCOUNT]))
    expect(calls.every((call) => call.token === null || call.token === TOKEN)).toBe(true)
  })

  it('an account gh has no login for: no read runs, and the reason names the account', async () => {
    const world = await nightWorld('someone-else')
    const read = await world.reader.read(world.root, BRANCHES)
    expect(read.error).toMatch(/^no gh login for someone-else, the Project's GitHub account/u)
    expect((await world.calls()).map((call) => call.args[0])).toEqual(['auth'])
  })

  it('writes nothing next to the Project: the answer lives in memory', async () => {
    const world = await nightWorld()
    await world.reader.read(world.root, BRANCHES)
    expect(existsSync(join(world.root, 'fail'))).toBe(false)
    expect((await readdir(world.root)).sort()).toEqual(['calls.jsonl'])
  })
})

describe('the address of the repository page (repoPageUrl), for the PR and commit links of the Run history screen', () => {
  it('is https://<host>/<owner>/<repo> for every form git takes, without .git or a trailing slash', () => {
    expect(repoPageUrl('git@github.com:IDSAD-XL/worfy.git')).toBe('https://github.com/IDSAD-XL/worfy')
    expect(repoPageUrl('ssh://git@github.com/someone/worfy.git')).toBe('https://github.com/someone/worfy')
    expect(repoPageUrl('ssh://git@ghe.example.com:2222/team/app')).toBe('https://ghe.example.com/team/app')
    expect(repoPageUrl('https://github.com/someone/worfy.git')).toBe('https://github.com/someone/worfy')
    expect(repoPageUrl('https://github.com/someone/worfy/\n')).toBe('https://github.com/someone/worfy')
    expect(repoPageUrl('git@ghe.example.com:team/app.git')).toBe('https://ghe.example.com/team/app')
  })

  it('carries no credential of the remote: a token in an scp remote or in an https one is dropped', () => {
    expect(repoPageUrl(`a@${'tok'}@github.com:o/r`)).toBe('https://github.com/o/r')
    expect(repoPageUrl(`https://user:${'secret'}@github.com/o/r.git`)).toBe('https://github.com/o/r')
  })

  it('is null for a remote that is no repository page: a folder, nothing, a nested group', () => {
    expect(repoPageUrl('/srv/git/worfy.git')).toBeNull()
    expect(repoPageUrl('')).toBeNull()
    expect(repoPageUrl('https://gitlab.example.com/group/sub/app.git')).toBeNull()
  })
})

// worfy-auth-check ticket 07: a sign-in GitHub refused on a Flight recorder read goes to Health check; the next read
// that answers takes the GitHub access row back.
describe('Health check (worfy-auth-check ticket 07)', () => {
  it('a 401 of gh reports the GitHub access row once; the read after it that answers reports ok', async () => {
    const calls: string[] = []
    let root = ''
    const health = githubHealth({
      feature: 'Flight recorder',
      reports: { reportFailure: (id, project, reason) => void calls.push(`fail ${id} ${project?.id ?? '-'} ${reason}`), reportOk: (id, project) => void calls.push(`ok ${id} ${project?.id ?? '-'}`), current: () => null },
      project: (folder) => (folder === root ? { id: 'night', name: 'night' } : undefined),
    })
    const world = await nightWorld(ACCOUNT, health)
    root = world.root
    await world.fail('gh: Bad credentials (HTTP 401)')
    const failed = await world.reader.read(world.root, BRANCHES)
    expect(failed.error).toContain('Bad credentials')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatch(/^fail github-access night Flight recorder: /u)
    expect(calls[0]).toContain('Bad credentials (HTTP 401)')
    // «Retry» while it still fails: the same reason is not reported again.
    await world.reader.read(world.root, BRANCHES, { retry: true })
    expect(calls).toHaveLength(1)

    await world.heal()
    const answered = await world.reader.read(world.root, BRANCHES, { retry: true })
    expect(answered.error).toBeNull()
    expect(calls).toEqual([calls[0], 'ok github-access night'])
  })

  it('no network is not the sign-in: nothing is reported', async () => {
    const calls: string[] = []
    const health = githubHealth({
      feature: 'Flight recorder',
      reports: { reportFailure: () => void calls.push('fail'), reportOk: () => void calls.push('ok'), current: () => null },
      project: () => ({ id: 'night', name: 'night' }),
    })
    const reader = new GithubReader({ gh: async () => Promise.reject(new Error('error connecting to api.github.com')), health })
    expect((await reader.read('/projects/night', BRANCHES)).error).toContain('api.github.com')
    expect(calls).toEqual([])
  })

  it('a Run without Tickets, for which gh never ran, takes no refusal back (worfy-polish 490)', async () => {
    const calls: string[] = []
    const health = githubHealth({
      feature: 'Flight recorder',
      reports: { reportFailure: () => void calls.push('fail'), reportOk: () => void calls.push('ok'), current: () => null },
      project: () => ({ id: 'night', name: 'night' }),
    })
    let refused = true
    let ran = 0
    const reader = new GithubReader({
      gh: async () => {
        ran += 1
        if (refused) throw new Error('gh: Bad credentials (HTTP 401)')
        return '[]'
      },
      health,
    })
    await reader.read('/projects/night', BRANCHES)
    expect(await reader.read('/projects/night', [])).toMatchObject({ answer: { prs: [] }, error: null })
    expect(ran).toBe(1)
    expect(calls).toEqual(['fail'])
    // One answered call is enough, with no PR in it.
    refused = false
    await reader.read('/projects/night', BRANCHES.slice(0, 1))
    expect(calls).toEqual(['fail', 'ok'])
  })
})
