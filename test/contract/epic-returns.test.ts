// The summary of an Epic's returns read by the reader of Tickets' lives (readEpic of
// src/main/flight-recorder/ticket-path-reader.ts, GithubReader's prefix search of src/main/flight-recorder/github.ts) and
// answered by `epicReturns.read` (src/main/ipc/epic-returns.ts; worfy-ticket-path ticket 06, Seam 2 of the spec) on a gh
// stand-in and a git stand-in that count their calls. The summary reads only when asked: neither the poll of the
// Tickets in work nor the path of one Ticket runs its search. An Epic of 28 Tickets costs at most 84 gh calls (the
// spec's budget): one search for the PRs of every branch of the Epic, `head:<epic>/`, then the runs of each branch with
// a PR — 25 here (24 Tickets with a PR), where a read of each Ticket would cost 52. Paths kept are not read again. The channel is `project` and
// `read`, so a Linked machine with read-only access asks it as a window does. Nothing here reaches GitHub.
import { afterEach, describe, expect, it } from 'vitest'
import { PREFIX_SEARCH_LIMIT } from '../../src/main/flight-recorder/github'
import type { RunProfile } from '../../src/main/flight-recorder/service'
import { GH_CALLS_PER_TICKET, POLL_INTERVAL_MS, SEVERAL_REPOS, TicketPathReader, type TicketPathReaderOptions, type TicketRef } from '../../src/main/flight-recorder/ticket-path-reader'
import { epicReturnsHandlers } from '../../src/main/ipc/epic-returns'
import { createLinkIpc, LinkPeer } from '../../src/main/link/ipc-adapter'
import type { GitRunner } from '../../src/main/workflow/stages'
import { accessOf, useOf } from '../../src/shared/ipc/channels'
import { epicReturnsRead, epicReturnsReadSchema } from '../../src/shared/ipc/epic-returns'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import type { TicketState } from '../../src/shared/workflow/types'

const ROOT = '/projects/alpha'
const PROJECT = 'alpha'
const EPIC = 'ep'
const MINUTE = 60_000
const START = Date.parse('2026-12-01T09:00:00Z')
/** The spec's budget of one summary: up to 3 gh calls a Ticket, 84 for an Epic of 28 Tickets. */
const BUDGET_28 = 84

const sha = (n: number): string => n.toString(16).padStart(40, '0')
const at = (minutes: number): string => new Date(START + minutes * MINUTE).toISOString()
const pad = (num: number): string => String(num).padStart(2, '0')

const FULL: RunProfile = { name: 'alpha', mode: 'full', finish: 'pr-green-ci', pipeline: DEFAULT_PIPELINE, account: 'owner', accountReason: null, crossMachineGate: null, reason: null }

const ticket = (num: number, state: TicketState, branch: string | null = null): TicketRef => ({ epic: EPIC, num, state, branch, statusAt: null })
/** A Ticket whose Status line says when it was done, after its PR was merged: its path ends. */
const ended = (num: number): TicketRef => ({ ...ticket(num, 'done'), statusAt: '2026-12-01T11:01Z' })
const branchOf = (ref: TicketRef): string => ref.branch ?? `${ref.epic}/${pad(ref.num)}`

/** A Ticket's PR: the Gate rejected its first head, a fix came as a new commit; merged when `merged`. */
function prOf(ref: TicketRef, merged: boolean): Record<string, unknown> {
  const n = ref.num
  return {
    number: 100 + n,
    headRefName: branchOf(ref),
    state: merged ? 'MERGED' : 'OPEN',
    createdAt: at(10),
    mergedAt: merged ? at(120) : null,
    closedAt: merged ? at(120) : null,
    headRefOid: sha(n * 10 + 2),
    commits: [
      { oid: sha(n * 10 + 1), committedDate: at(5) },
      { oid: sha(n * 10 + 2), committedDate: at(60) },
    ],
    statusCheckRollup: [{ __typename: 'StatusContext', context: 'review', state: 'SUCCESS', createdAt: at(90) }],
    comments: [{ author: { login: 'owner' }, body: 'REJECTED: the reader skips the reflog', createdAt: at(40) }],
    mergeCommit: merged ? { oid: sha(n * 100 + 9) } : null,
  }
}

const runsOf = (n: number): Record<string, unknown>[] => [
  { databaseId: n * 1000 + 2, attempt: 1, name: 'ci', event: 'pull_request', headSha: sha(n * 10 + 2), status: 'completed', conclusion: 'success', createdAt: at(61), startedAt: at(61), updatedAt: at(80) },
  { databaseId: n * 1000 + 1, attempt: 1, name: 'ci', event: 'pull_request', headSha: sha(n * 10 + 1), status: 'completed', conclusion: 'failure', createdAt: at(11), startedAt: at(11), updatedAt: at(30) },
]

/** 28 Tickets: 20 done, 4 in work, 4 queued (no PR). */
const EPIC_28: TicketRef[] = Array.from({ length: 28 }, (_, index) => ticket(index + 1, index < 20 ? 'done' : index < 24 ? 'work' : 'open'))

interface World {
  reader: TicketPathReader
  gh: string[][]
  searches: () => number
  /** Moves the reader's clock on. */
  later: (ms: number) => void
  /** The step of the poll's timer, while a Project is watched. */
  tick: () => Promise<void>
}

interface WorldOptions {
  /** The search answers a full page. */
  full?: boolean
  /** Runs before gh answers, with its arguments. */
  hook?: (args: readonly string[]) => Promise<void>
  /** The Profile cannot be read the first time it is asked. */
  profileFailsOnce?: boolean
  /** The Project spans several repositories: its root is none. */
  severalRepos?: boolean
}

/** Another Epic of the Project, whose name starts with the Epic's: its Tickets are not the Epic's. */
const EP2: TicketRef = { ...ticket(1, 'done'), epic: 'ep2' }

/**
 * A reader over stand-ins. gh answers a search `head:<prefix>` with the PRs of every branch under it — and one of another
 * Epic whose name GitHub's word match also takes — `--head <branch>` with the PRs of that branch, `run list --branch`
 * with its runs. `full` answers the search with a full page. git knows no history: the Status line is the model's. The
 * Project has the Epic `ep2` too, with one Ticket done.
 */
function world(tickets: TicketRef[], options: WorldOptions = {}): World {
  const gh: string[][] = []
  let now = START + 5 * 60 * MINUTE
  let step: (() => Promise<void>) | null = null
  let failProfile = options.profileFailsOnce === true
  const all = (): TicketRef[] => [...tickets, EP2]
  const hasPr = (ref: TicketRef): boolean => ref.state !== 'open'
  const ghStandIn: TicketPathReaderOptions['gh'] = async (_root, args) => {
    gh.push([...args])
    await options.hook?.(args)
    if (args[0] === 'pr' && args.includes('--search')) {
      const prefix = (args[args.indexOf('--search') + 1] ?? '').replace(/^head:/u, '')
      const prs = all().filter((ref) => hasPr(ref) && branchOf(ref).startsWith(prefix)).map((ref) => prOf(ref, ref.state === 'done'))
      const stray = { ...prOf(ticket(1, 'done'), true), number: 999, headRefName: `${EPIC}-other/01` }
      if (options.full === true) return JSON.stringify(Array.from({ length: PREFIX_SEARCH_LIMIT }, (_, index) => ({ ...stray, number: 1000 + index })))
      return JSON.stringify([...prs, stray])
    }
    if (args[0] === 'pr') {
      const branch = args[args.indexOf('--head') + 1]
      const ref = all().find((item) => branchOf(item) === branch)
      return JSON.stringify(ref !== undefined && hasPr(ref) ? [prOf(ref, ref.state === 'done')] : [])
    }
    if (args.includes('--branch')) {
      const branch = args[args.indexOf('--branch') + 1]
      return JSON.stringify(runsOf(all().find((item) => branchOf(item) === branch)?.num ?? 0))
    }
    return '[]'
  }
  const gitStandIn: GitRunner = async (cwd, args) => {
    if (args.includes('--show-toplevel')) return { code: 0, stdout: `${ROOT}\n.scratch/\n` }
    if (args.includes('log')) return { code: 0, stdout: '' }
    // A repository, with no commit under any name asked for.
    if (args.includes('--git-dir')) return { code: 0, stdout: '.git\n' }
    return { code: 1, stdout: '' }
  }
  const reader = new TicketPathReader({
    projectRoot: () => ROOT,
    profile: async () => {
      if (failProfile) {
        failProfile = false
        throw new Error('bin/profile exited with 1')
      }
      return FULL
    },
    gh: ghStandIn,
    git: gitStandIn,
    tickets: async () => all(),
    severalRepos: async () => options.severalRepos === true,
    harnessHome: '/harness',
    now: () => now,
    schedule: (tick) => {
      step = tick
      return () => {
        step = null
      }
    },
  })
  return {
    reader,
    gh,
    searches: () => gh.filter((args) => args.includes('--search')).length,
    later: (ms) => void (now += ms),
    tick: () => step?.() ?? Promise.resolve(),
  }
}

const kinds = (calls: string[][]): string[] => calls.map((args) => `${args[0]} ${args[1]} ${args.includes('--search') ? 'search' : args.includes('--head') ? 'head' : args.includes('--branch') ? 'branch' : '?'}`)

describe('the summary of an Epic, read by the reader', () => {
  it('reads only when asked: the poll and the path of one Ticket run no search', async () => {
    const w = world(EPIC_28)
    const stop = w.reader.watch(PROJECT)
    await w.reader.read(PROJECT, EPIC_28[0]!)
    // The poll of the Tickets in work ends before the summary is asked.
    while (w.reader.polling()) await new Promise((resolve) => setTimeout(resolve, 0))
    stop()
    expect(w.searches()).toBe(0)
    expect(w.gh.every((args) => args.includes('--head') || args.includes('--branch'))).toBe(true)

    await w.reader.readEpic(PROJECT, EPIC)
    expect(w.searches()).toBe(1)
  })

  it('an Epic of 28 Tickets costs one search and the runs of each branch with a PR: 25 gh calls, within 84', async () => {
    const w = world(EPIC_28)
    const paths = await w.reader.readEpic(PROJECT, EPIC)

    expect(paths.map((item) => item.ticket)).toEqual(EPIC_28.map((ref) => `ep/${pad(ref.num)}`))
    expect(paths.every((item) => item.state.state === 'read')).toBe(true)
    // One search, then `run list` of each of the 24 branches with a PR; the 4 queued Tickets have none.
    expect(kinds(w.gh)).toEqual(['pr list search', ...Array.from({ length: 24 }, () => 'run list branch')])
    expect(w.gh[0]).toEqual(expect.arrayContaining(['--state', 'all', '--search', 'head:ep/', '--limit', String(PREFIX_SEARCH_LIMIT)]))
    expect(w.gh.length).toBeLessThanOrEqual(BUDGET_28)
    // A read of each Ticket would have cost 2 a Ticket with a PR and 1 without.
    expect(w.gh.length).toBeLessThan(24 * GH_CALLS_PER_TICKET + 4)

    // The path of each Ticket comes from its own PR: the Gate's REJECTED is a return of every Ticket with a PR, and the
    // PR of another Epic the search also found is in none.
    for (const item of paths.slice(0, 24)) {
      if (item.state.state !== 'read') throw new Error('read')
      expect(item.state.path.returns.map((back) => back.label)).toEqual(['Gate REJECTED'])
    }
  })

  it('a Project over several repositories: the summary runs no search and no gh in its root, each path says why', async () => {
    const w = world(EPIC_28, { severalRepos: true })
    const paths = await w.reader.readEpic(PROJECT, EPIC)

    expect(w.gh).toEqual([])
    expect(paths.every((item) => item.state.state === 'read' && item.state.problems.includes(SEVERAL_REPOS))).toBe(true)
  })

  // worfy-polish 469.
  it('GitHub did not answer for some Tickets: the next summary reads only them again, once the interval passed', async () => {
    let offline = false
    const w = world(EPIC_28, {
      hook: async () => {
        if (offline) throw new Error('gh: could not resolve host')
      },
    })
    // Tickets 01 to 18 are read well one by one, the rest by a summary with GitHub offline.
    for (const ref of EPIC_28.slice(0, 18)) await w.reader.read(PROJECT, ref)
    offline = true
    const first = await w.reader.readEpic(PROJECT, EPIC)
    const missed = first.filter((item) => item.state.state === 'read' && item.state.problems.length > 0).map((item) => item.ticket)
    expect(missed).toEqual(EPIC_28.slice(18).map((ref) => `ep/${pad(ref.num)}`))

    offline = false
    w.gh.length = 0
    w.later(POLL_INTERVAL_MS - 1)
    await w.reader.readEpic(PROJECT, EPIC)
    expect(w.gh).toEqual([])
    w.later(1)
    const second = await w.reader.readEpic(PROJECT, EPIC)
    // One search and the runs of 19 to 24, the ones of the ten with a PR: within 1 + N.
    expect(kinds(w.gh)).toEqual(['pr list search', ...Array.from({ length: 6 }, () => 'run list branch')])
    expect(second.every((item) => item.state.state === 'read' && item.state.problems.length === 0)).toBe(true)
    expect(second.slice(0, 18).map((item) => item.state)).toEqual(first.slice(0, 18).map((item) => item.state))
  })

  it('a path whose interval ends while the summary is read is taken as it was kept: at most 1 + N calls', async () => {
    let offline = true
    let spend = (): void => undefined
    const w = world([ticket(1, 'done'), ticket(2, 'done')], {
      hook: async () => {
        if (offline) throw new Error('gh: could not resolve host')
        spend()
      },
    })
    await w.reader.read(PROJECT, ticket(1, 'done'))
    w.later(2 * MINUTE)
    const kept = await w.reader.read(PROJECT, ticket(2, 'done'))
    offline = false
    w.gh.length = 0
    w.later(3 * MINUTE)
    spend = () => w.later(2 * MINUTE)
    const paths = await w.reader.readEpic(PROJECT, EPIC)
    expect(kinds(w.gh)).toEqual(['pr list search', 'run list branch'])
    expect(paths[1]?.state).toBe(kept)
  })

  it('keeps the paths it read: the second summary runs no gh', async () => {
    const w = world(EPIC_28)
    await w.reader.readEpic(PROJECT, EPIC)
    const calls = w.gh.length
    await w.reader.readEpic(PROJECT, EPIC)
    expect(w.gh.length).toBe(calls)
  })

  // worfy-polish 456: a path read while its Ticket was Queued said «no returns» until the app was started again.
  it('reads again the Tickets that moved on since, and only them: one search and the runs of their branches', async () => {
    const tickets = [...EPIC_28]
    const w = world(tickets)
    const returnsOf = (paths: Awaited<ReturnType<typeof w.reader.readEpic>>, name: string): number => {
      const state = paths.find((item) => item.ticket === name)?.state
      if (state?.state !== 'read') throw new Error(`${name} is not read: ${JSON.stringify(state)}`)
      return state.path.returnCount
    }
    expect(returnsOf(await w.reader.readEpic(PROJECT, EPIC), 'ep/25')).toBe(0)
    // Two of the Queued Tickets went through work while no window showed the Project.
    tickets[24] = ticket(25, 'done')
    tickets[25] = ticket(26, 'done')
    w.gh.length = 0
    const paths = await w.reader.readEpic(PROJECT, EPIC)
    expect([returnsOf(paths, 'ep/25'), returnsOf(paths, 'ep/26')]).toEqual([1, 1])
    expect(kinds(w.gh)).toEqual(['pr list search', 'run list branch', 'run list branch'])
    expect(w.gh.slice(1).map((args) => args[args.indexOf('--branch') + 1])).toEqual(['ep/25', 'ep/26'])
    w.gh.length = 0
    await w.reader.readEpic(PROJECT, EPIC)
    expect(w.gh).toEqual([])
    // The same two again within the minute an answer of GitHub is kept: it is asked anew, for a read after the move.
    tickets[24] = ticket(25, 'work')
    tickets[25] = ticket(26, 'work')
    await w.reader.readEpic(PROJECT, EPIC)
    expect(kinds(w.gh)).toEqual(['pr list search', 'run list branch', 'run list branch'])
  })

  it('a Ticket that went to Done while the summary read keeps the path of its end, read by its popover meanwhile', async () => {
    const tickets = [ticket(1, 'done'), ticket(2, 'done'), ticket(3, 'work')]
    let once = true
    const w: World = world(tickets, {
      // While the runs of Ticket 01 are read, 03 goes to Done and its popover reads it.
      hook: async (args) => {
        if (!once || !args.includes('--branch')) return
        once = false
        tickets[2] = ended(3)
        await w.reader.read(PROJECT, tickets[2])
      },
    })
    const told: string[] = []
    w.reader.subscribe((_project, name, state) => void (state.state === 'read' && told.push(`${name} ${state.path.done}`)))
    const paths = await w.reader.readEpic(PROJECT, EPIC)
    expect(told.filter((line) => line.startsWith('ep/03'))).toEqual(['ep/03 true'])
    expect(paths[2]!.state).toMatchObject({ state: 'read', path: { done: true } })
  })

  it('a Ticket that moved while the summary read, and was read by nobody, is read by its own branch, not against the search before the move', async () => {
    const tickets = [ticket(1, 'done'), ticket(2, 'open')]
    let once = true
    const w: World = world(tickets, {
      hook: async (args) => {
        if (!once || !args.includes('--branch')) return
        once = false
        tickets[1] = ended(2)
      },
    })
    const two = (await w.reader.readEpic(PROJECT, EPIC))[1]!.state
    expect(two).toMatchObject({ state: 'read', path: { done: true, returnCount: 1 } })
    expect(kinds(w.gh)).toEqual(['pr list search', 'run list branch', 'pr list head', 'run list branch'])
  })

  it('a Ticket that moved again while the summary waited for its read is read by its own branch', async () => {
    const tickets = [ticket(1, 'done'), ticket(2, 'open')]
    let release = (): void => undefined
    const hold = new Promise<void>((resolve) => (release = resolve))
    let held = false
    const w = world(tickets, {
      // Only the first read of Ticket 02 waits.
      hook: async (args) => {
        if (held || !args.includes('--head')) return
        held = true
        await hold
      },
    })
    const told: string[] = []
    w.reader.subscribe((_project, name) => void told.push(name))
    const before = w.reader.read(PROJECT, tickets[1]!)
    while (!held) await new Promise((resolve) => setTimeout(resolve, 0))
    tickets[1] = ticket(2, 'work')
    const summary = w.reader.readEpic(PROJECT, EPIC)
    while (!told.includes('ep/01')) await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The search saw its PR open; it is merged and the Ticket done while the summary waits.
    tickets[1] = ended(2)
    release()
    await before
    expect((await summary)[1]!.state).toMatchObject({ state: 'read', path: { done: true } })
    expect(kinds(w.gh).filter((kind) => kind.startsWith('pr'))).toEqual(['pr list head', 'pr list search', 'pr list head'])
  })

  it('a Ticket being read as it stood before its move is among the branches of the search', async () => {
    const tickets = [ticket(1, 'done'), ticket(2, 'open')]
    let release = (): void => undefined
    let hold: Promise<void> | undefined = new Promise<void>((resolve) => (release = resolve))
    const w = world(tickets, { hook: async () => hold })
    const before = w.reader.read(PROJECT, tickets[1]!)
    while (w.gh.length === 0) await new Promise((resolve) => setTimeout(resolve, 0))
    tickets[1] = ended(2)
    const summary = w.reader.readEpic(PROJECT, EPIC)
    while (w.gh.length === 1) await new Promise((resolve) => setTimeout(resolve, 0))
    release()
    hold = undefined
    await before
    expect((await summary)[1]!.state).toMatchObject({ state: 'read', path: { done: true, returnCount: 1 } })
    // The read before the move, then one search for both: no lookup of the branch of its own.
    expect(kinds(w.gh).filter((kind) => kind.startsWith('pr'))).toEqual(['pr list head', 'pr list search'])
  })

  it('a full page of the search may have left PRs out: each branch is looked up on its own, still within 84', async () => {
    const w = world(EPIC_28, { full: true })
    const paths = await w.reader.readEpic(PROJECT, EPIC)
    expect(w.searches()).toBe(1)
    expect(w.gh.filter((args) => args.includes('--head'))).toHaveLength(28)
    expect(w.gh.length).toBe(1 + 28 + 24)
    expect(w.gh.length).toBeLessThanOrEqual(BUDGET_28)
    expect(paths.every((item) => item.state.state === 'read')).toBe(true)
  })

  it('gives the Tickets of the Epic only, not those of an Epic whose name starts with its name', async () => {
    const w = world(EPIC_28)
    const paths = await w.reader.readEpic(PROJECT, EPIC)
    expect(paths).toHaveLength(28)
    expect(paths.filter((item) => !item.ticket.startsWith(`${EPIC}/`))).toEqual([])
    // The Ticket of ep2 costs no gh call either.
    expect(w.gh.filter((args) => args.includes('ep2/01'))).toEqual([])
  })

  it('a Ticket the poll forgot while the summary read is read by its own branch, not against the Epic\'s search', async () => {
    const tickets = [ticket(1, 'done'), ticket(2, 'work')]
    let once = true
    const w: World = world(tickets, {
      // While the search runs, Ticket 02 goes to Done and the poll forgets the path it kept.
      hook: async (args) => {
        if (!once || !args.includes('--search')) return
        once = false
        tickets[1] = ticket(2, 'done')
        w.later(POLL_INTERVAL_MS)
        await w.tick()
      },
    })
    const stop = w.reader.watch(PROJECT)
    while (w.reader.polling()) await new Promise((resolve) => setTimeout(resolve, 0))
    // Kept from the poll, so not among the branches of the search.
    expect(w.reader.get(PROJECT, tickets[1]!).state).toBe('read')
    const before = w.gh.length

    const paths = await w.reader.readEpic(PROJECT, EPIC)
    stop()
    const two = paths.find((item) => item.ticket === 'ep/02')?.state
    if (two?.state !== 'read') throw new Error(`ep/02 is not read: ${JSON.stringify(two)}`)
    // Its PR is read: the Gate's REJECTED is its return, not an empty path of the local sources.
    expect(two.path.returns.map((back) => back.label)).toEqual(['Gate REJECTED'])
    expect(w.gh.slice(before).filter((args) => args.includes('--head'))).toEqual([expect.arrayContaining(['--head', 'ep/02'])])
  })

  it('a failed path that went stale while the summary read is read by its own branch, not against the Epic\'s search', async () => {
    const tickets = [ticket(1, 'done'), ticket(2, 'done')]
    let once = true
    const w: World = world(tickets, {
      profileFailsOnce: true,
      hook: async (args) => {
        if (!once || !args.includes('--search')) return
        once = false
        w.later(POLL_INTERVAL_MS)
      },
    })
    expect((await w.reader.read(PROJECT, tickets[1]!)).state).toBe('failed')

    const paths = await w.reader.readEpic(PROJECT, EPIC)
    const two = paths.find((item) => item.ticket === 'ep/02')?.state
    if (two?.state !== 'read') throw new Error(`ep/02 is not read: ${JSON.stringify(two)}`)
    expect(two.path.returns.map((back) => back.label)).toEqual(['Gate REJECTED'])
  })

  it('a Ticket whose branch is not under the Epic\'s prefix is looked up by its branch', async () => {
    const tickets = [ticket(1, 'done'), ticket(2, 'done', 'feature/two')]
    const w = world(tickets)
    await w.reader.readEpic(PROJECT, EPIC)
    expect(kinds(w.gh)).toEqual(['pr list search', 'run list branch', 'pr list head', 'run list branch'])
    expect(w.gh[2]).toEqual(expect.arrayContaining(['--head', 'feature/two']))
  })
})

describe('epicReturns.read', () => {
  const peers: LinkPeer[] = []
  afterEach(() => {
    for (const peer of peers.splice(0)) peer.close()
  })

  async function linked(level: AccessLevel, reader: TicketPathReader) {
    const adapter = await createLinkIpc({ modules: { './epic-returns.ts': async () => epicReturnsHandlers(async () => reader) }, isLinked: () => true })
    const peer = new LinkPeer({ machineId: 'mac', describe: () => 'mac', push: () => undefined, local: () => ({ id: 'here', name: 'Studio', protocol: 1, build: 'test' }), warn: () => undefined })
    peer.setAccess(level)
    peers.push(peer)
    return (input: unknown) => adapter.call(peer, 'epicReturns.read', input, 'Studio')
  }

  it('is a `project` channel to read', () => {
    expect(accessOf(epicReturnsRead.name)).toBe('project')
    expect(useOf(epicReturnsRead.name)).toBe('read')
  })

  it('answers the summary of the Epic over its Tickets\' paths, to a Linked machine with read-only access too', async () => {
    const w = world(EPIC_28)
    const call = await linked('read', w.reader)
    const result = (await call({ projectId: PROJECT, epic: EPIC })) as { ok: boolean; value: unknown }
    expect(result.ok).toBe(true)
    const value = epicReturnsReadSchema.parse(result.value)
    expect(value.summary.tickets).toBe(28)
    // The Gate's REJECTED of each of the 24 Tickets with a PR, while its first head stood on CI.
    expect(value.summary.pairs.map((pair) => `${pair.fromLabel} → ${pair.toLabel} ×${pair.count}`)).toEqual(['CI → Implementing ×24'])
    expect(value.summary.pairs[0]?.reasons).toEqual([{ label: 'Gate REJECTED', count: 24 }])
    expect(value.failed).toEqual([])
    expect(w.searches()).toBe(1)
  })
})
