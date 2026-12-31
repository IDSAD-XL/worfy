// The PR inbox reader (worfy-pr-inbox ticket 02, src/main/github/inbox.ts) against the gh stand-in
// (test/fixtures/gh/gh-stub.mjs): two GraphQL searches per Project every 5 minutes, details only of the PRs whose
// `updatedAt` moved, pages halved on a 504, the interval doubled on failures, one cache per account, the switch in
// the Project's settings.json, and `pr-inbox.json` with ids, a sha and a time only. Nothing reaches GitHub: owners,
// repositories and logins below are made up. The reader never writes to GitHub, and the stand-in's log shows it.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HealthReports } from '../../src/main/first-run/health-reports'
import { githubHealth, type GithubHealth } from '../../src/main/github/github-health'
import { INBOX_MAX_INTERVAL_MS, INBOX_REREAD_MS, INBOX_REST_PAGES, INBOX_SEARCH_INTERVAL_MS, PrInbox, remoteRepos, rowOf, type PrInboxOptions, type PrInboxProject, type ReadPull } from '../../src/main/github/inbox'
import { reposInProject, ticketsAtRoot } from '../../src/main/github/in-project'
import { PrInboxDigest } from '../../src/main/github/inbox-digest'
import { appUrlMatcher, registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { accountOncePerProject, prInboxHandlers } from '../../src/main/ipc/pr-inbox'
import { PR_INBOX_FILE, prInboxSetting } from '../../src/main/projects/pr-inbox-state'
import type { ProjectLayout } from '../../src/main/workflow/folder'
import { readGithubAccount, type ProfileRun } from '../../src/main/workflow/profile'
import type { GitRunner } from '../../src/main/workflow/stages'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { Check } from '../../src/shared/ipc/first-run'
import { prInboxSnapshotSchema, type PrInboxSnapshot } from '../../src/shared/ipc/pr-inbox'
import { ticketNaming, type PrLines } from '../../src/shared/pr-inbox/rows'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { ghWorld, type GhWorld } from './gh-world'

beforeEach(() => {
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) vi.stubEnv(name, undefined)
})

const temps: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of temps.splice(0)) removeTestTree(dir)
})

function tempDir(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-pr-inbox-')))
  temps.push(dir)
  return dir
}

const ME = 'dev-me'
const ANA = 'dev-ana'
const API = 'demo-org/api'
const WEB = 'demo-org/web'
const OTHER = 'demo-org/other'
const START = Date.parse('2026-11-10T09:00:00Z')
const MINUTE = 60_000
/** Words of a colleague: they may live in memory, never in a file. */
const COLLEAGUE_WORDS = 'please rename this helper before merge'

interface StubPull {
  repo: string
  number: number
  updatedAt: string
  headRefOid: string
  reviewRequested?: boolean
  involves?: boolean
  /** Found by the search, but GitHub cannot resolve its details. */
  missing?: boolean
  /** GitHub fails its details query: only one that asks `requiredReviewers`, or with `always` every one (worfy-polish 235). */
  internalError?: { message?: string; always?: boolean }
  pull?: Record<string, unknown>
}

const comment = (id: string, author: string, createdAt: string, body: string) => ({ id, databaseId: Number(id.replace(/\D/gu, '')) || 1, author: { login: author }, body, createdAt, url: `https://github.com/x/y/pull/1#${id}` })

/** A PR of the stand-in; mine unless `author` says otherwise, with one unresolved thread whose last word is Ana's. */
function stubPull(repo: string, number: number, extra: Partial<StubPull> & { author?: string; requested?: string[] } = {}): StubPull {
  const author = extra.author ?? ME
  return {
    repo,
    number,
    updatedAt: '2026-11-10T08:00:00Z',
    headRefOid: `sha-${number}`,
    involves: true,
    reviewRequested: (extra.requested ?? []).includes(ME),
    ...extra,
    pull: {
      title: `Change ${number}`,
      url: `https://github.com/${repo}/pull/${number}`,
      state: 'OPEN',
      isDraft: false,
      createdAt: '2026-11-09T08:00:00Z',
      author: { login: author },
      headRefName: `feature/${number}`,
      reviewDecision: null,
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN',
      commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
      reviewRequests: { nodes: (extra.requested ?? []).map((login) => ({ requestedReviewer: { __typename: 'User', login } })) },
      latestOpinionatedReviews: { nodes: [] },
      reviewThreads: {
        nodes: [
          {
            id: `T${number}`,
            isResolved: false,
            isOutdated: false,
            path: 'src/a.ts',
            line: 3,
            viewerCanReply: true,
            comments: { nodes: [comment(`C${number}1`, ANA, '2026-11-10T07:00:00Z', COLLEAGUE_WORDS), comment(`C${number}2`, ANA, '2026-11-10T07:30:00Z', `${COLLEAGUE_WORDS} too`)] },
          },
        ],
      },
      comments: { nodes: [] },
      ...extra.pull,
    },
  }
}

interface InboxWorld extends GhWorld {
  set(pulls: StubPull[], extra?: Record<string, unknown>): void
}

function world(pulls: StubPull[], extra: Record<string, unknown> = {}): InboxWorld {
  const gh = ghWorld(join(tempDir(), 'gh'), { accounts: [{ login: ME, token: 'tok-me' }] })
  const set = (next: StubPull[], more: Record<string, unknown> = extra) => writeFileSync(join(gh.dir, 'graphql.json'), JSON.stringify({ viewer: ME, pulls: next, ...more }))
  set(pulls)
  return { ...gh, set }
}

interface TestProject extends PrInboxProject {
  repos: string[]
}

function project(id: string, repos: string[], settings?: Record<string, unknown>): TestProject {
  const base = tempDir()
  const dataDir = join(base, 'data')
  mkdirSync(dataDir, { recursive: true })
  // gh runs in the root: a folder that is not there would not start it.
  mkdirSync(join(base, 'root'))
  if (settings !== undefined) writeFileSync(join(dataDir, 'settings.json'), JSON.stringify(settings))
  return { id, root: join(base, 'root'), dataDir, repos }
}

let clock = START

function reader(gh: GhWorld, projects: TestProject[], over: Partial<PrInboxOptions> = {}): PrInbox {
  return new PrInbox({
    run: gh.run,
    projects: () => projects,
    enabled: (each) => prInboxSetting(each.dataDir),
    account: async () => ME,
    repos: async (root) => projects.find((each) => each.root === root)?.repos ?? [],
    now: () => clock,
    retryWaitMs: 0,
    ...over,
  })
}

beforeEach(() => {
  clock = START
})

const graphqlCalls = (gh: GhWorld): string[][] => gh.calls().filter((args) => args[0] === 'api' && args[1] === 'graphql')

function varsOf(args: readonly string[]): Record<string, string> {
  const vars: Record<string, string> = {}
  for (let i = 2; i < args.length - 1; i++) {
    if (args[i] !== '-f' && args[i] !== '-F') continue
    const pair = args[i + 1]!
    vars[pair.slice(0, pair.indexOf('='))] = pair.slice(pair.indexOf('=') + 1)
  }
  return vars
}

const isSearch = (args: readonly string[]): boolean => (varsOf(args).query ?? '').includes('search(')
const searches = (gh: GhWorld): string[][] => graphqlCalls(gh).filter(isSearch)

/** The PRs each details call asked for, as `owner/name#N`, call by call. */
function detailsAsked(gh: GhWorld): string[][] {
  return graphqlCalls(gh)
    .filter((args) => !isSearch(args))
    .map((args) => {
      const vars = varsOf(args)
      return Object.keys(vars)
        .filter((name) => /^k\d+$/u.test(name))
        .map((name) => `${vars[`o${name.slice(1)}`]}/${vars[`n${name.slice(1)}`]}#${vars[name]}`)
    })
}

/** A PR of mine without a thread: its group follows CI, the review decision and mergeability only. */
const quietPull = (repo: string, number: number, pull: Record<string, unknown> = {}): StubPull => stubPull(repo, number, { pull: { reviewThreads: { nodes: [] }, ...pull } })
const rollup = (state: string) => ({ commits: { nodes: [{ commit: { statusCheckRollup: { state } } }] } })

/** Each details call: `full` when it asks the required reviewers of the rulesets, `light` when not, then its PRs. */
const detailsKinds = (gh: GhWorld): string[][] =>
  graphqlCalls(gh)
    .filter((args) => !isSearch(args))
    .map((args, at) => [(varsOf(args).query ?? '').includes('requiredReviewers') ? 'full' : 'light', ...detailsAsked(gh)[at]!])

/** A quiet PR of mine whose base branch has a ruleset of one approval, with one approval of Ana; GitHub asks for review. */
const rulesetPull = (repo: string, number: number, extra: Partial<StubPull> = {}): StubPull =>
  stubPull(repo, number, {
    ...extra,
    pull: {
      reviewThreads: { nodes: [] },
      reviewDecision: 'REVIEW_REQUIRED',
      baseRef: { rules: { nodes: [{ type: 'PULL_REQUEST', parameters: { requiredApprovingReviewCount: 1, requiredReviewers: [] } }] }, branchProtectionRule: null },
      latestOpinionatedReviews: { nodes: [{ author: { login: ANA }, state: 'APPROVED', submittedAt: '2026-11-10T07:45:00Z', authorCanPushToRepository: true, commit: { oid: `sha-${number}` } }] },
    },
  })

const rowsOf = (snapshot: PrInboxSnapshot): string[] => snapshot.groups.flatMap((group) => group.rows.map((row) => `${row.repo}#${row.number}`)).sort()

describe('the search of a Project', () => {
  it('names every repository of the Project, asks details only of the PRs whose updatedAt moved, and never another repository', async () => {
    const gh = world([stubPull(API, 1), stubPull(WEB, 2, { author: ANA, requested: [ME] }), stubPull(OTHER, 3)])
    const p = project('p1', [API, WEB])
    const inbox = reader(gh, [p])

    await inbox.tick()
    const [first] = searches(gh)
    expect(searches(gh)).toHaveLength(1)
    const terms = Object.entries(varsOf(first!))
      .filter(([name]) => name !== 'query')
      .map(([, text]) => text)
    // Two searches in the one call: review requests and every PR that involves the user.
    expect(terms).toHaveLength(2)
    expect(terms.some((text) => text.includes('review-requested:@me'))).toBe(true)
    expect(terms.some((text) => text.includes('involves:@me'))).toBe(true)
    for (const text of terms) {
      expect(text).toContain(`repo:${API}`)
      expect(text).toContain(`repo:${WEB}`)
      expect(text).toContain('is:pr is:open archived:false')
    }
    expect(detailsAsked(gh)).toEqual([[`${API}#1`, `${WEB}#2`]])
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([`${API}#1`, `${WEB}#2`])

    // Five minutes later only #2 moved: only its details are read again.
    gh.set([stubPull(API, 1), stubPull(WEB, 2, { author: ANA, requested: [ME], updatedAt: '2026-11-10T09:03:00Z' }), stubPull(OTHER, 3)])
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(searches(gh)).toHaveLength(2)
    expect(detailsAsked(gh)).toEqual([[`${API}#1`, `${WEB}#2`], [`${WEB}#2`]])
    // The other repository of the same account is never named in any call.
    expect(gh.calls().flat().join(' ')).not.toContain(OTHER)
  })

  it('searches once per 5 minutes, focused or not, and never asks GET /notifications', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    const at = async (minutes: number) => {
      clock = START + minutes * MINUTE
      await inbox.tick()
      return searches(gh).length
    }
    expect(await at(0)).toBe(1)
    expect(await at(1)).toBe(1)
    expect(await at(4.9)).toBe(1)
    expect(await at(5)).toBe(2)
    expect(await at(9)).toBe(2)
    expect(await at(10)).toBe(3)
    expect(inbox.snapshot('p1').nextSearchAt).toBe(new Date(START + 15 * MINUTE).toISOString())
    expect(gh.calls().flat().some((arg) => arg.includes('notifications'))).toBe(false)
  })

  it('a snapshot taken while the first read runs has no next search time, and does not throw', async () => {
    const gh = world([stubPull(API, 1)])
    let entered!: () => void
    const reading = new Promise<void>((resolve) => (entered = resolve))
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const inbox = reader(gh, [project('p1', [API])], {
      repos: async () => {
        entered()
        await held
        return [API]
      },
    })
    const tick = inbox.tick()
    await reading
    const during = inbox.snapshot('p1')
    expect(prInboxSnapshotSchema.parse(during)).toMatchObject({ enabled: true, readAt: null, nextSearchAt: null })
    release()
    await tick
    expect(inbox.snapshot('p1').nextSearchAt).toBe(new Date(START + INBOX_SEARCH_INTERVAL_MS).toISOString())
  })

  it('a Project whose search answered but whose details are still being read is not read yet: the digest waits for them (worfy-polish 117)', async () => {
    const gh = world([stubPull(WEB, 41, { author: ANA, requested: [ME] }), stubPull(API, 5, { author: ANA, requested: [ME] })])
    let entered!: () => void
    const reading = new Promise<void>((resolve) => (entered = resolve))
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    // The details of API#5, the second Project's, wait until the test lets them through.
    const run: PrInboxOptions['run'] = async (args, cwd, env) => {
      if (!isSearch(args) && varsOf(args).n0 === 'api') {
        entered()
        await held
      }
      return gh.run(args, cwd, env)
    }
    const inbox = reader(gh, [project('web', [WEB]), project('ops', [API])], { run })
    const digest = new PrInboxDigest({ snapshots: () => [inbox.snapshot('web'), inbox.snapshot('ops')], enabled: () => true, now: () => clock })
    const tick = inbox.tick()
    await reading
    // A window's ask now, as one with the focus asks at each change of an inbox: the second Project's rows are not in yet.
    expect(digest.ask()).toEqual({ state: 'pending' })
    expect(inbox.snapshot('ops')).toMatchObject({ readAt: null, error: null })
    release()
    await tick
    expect(inbox.snapshot('ops').readAt).toBe(new Date(START).toISOString())
    expect(digest.ask()).toMatchObject({ state: 'show', text: expect.stringMatching(/^2 reviews wait for you/u) })
  })

  it('refresh(repo, number) reads the details of that PR at once, outside the search queue', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    gh.set([stubPull(API, 1), stubPull(API, 4, { author: ANA, requested: [ME], updatedAt: '2026-11-10T09:01:00Z' })])
    clock += MINUTE

    await inbox.refresh(API, 4)
    expect(searches(gh)).toHaveLength(1)
    expect(detailsAsked(gh).at(-1)).toEqual([`${API}#4`])
    const needsReview = inbox.snapshot('p1').groups.find((group) => group.group === 'needs-review')!
    expect(needsReview.rows.map((row) => row.number)).toEqual([4])
    // A PR of a repository no Project reads is not read.
    await inbox.refresh(OTHER, 3)
    expect(detailsAsked(gh)).toHaveLength(2)
  })

  it('refresh(repo, number) drops a PR that is merged now, before the next search', async () => {
    const gh = world([stubPull(API, 1), stubPull(API, 2)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    expect(inbox.snapshot('p1').search?.found).toEqual([`${API}#1`, `${API}#2`])
    gh.set([stubPull(API, 1, { pull: { state: 'MERGED' } }), stubPull(API, 2)])
    clock += MINUTE

    await inbox.refresh(API, 1)
    expect(searches(gh)).toHaveLength(1)
    expect(detailsAsked(gh).at(-1)).toEqual([`${API}#1`])
    const snapshot = inbox.snapshot('p1')
    expect(rowsOf(snapshot)).toEqual([`${API}#2`])
    expect(snapshot.search?.found).toEqual([`${API}#2`])
  })

  it('refresh(repo, number) of a new PR whose review waits on a colleague puts it in the inbox, not in needs-review', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    gh.set([stubPull(API, 1), stubPull(API, 5, { author: ANA, requested: ['dev-bob'], updatedAt: '2026-11-10T09:01:00Z' })])
    clock += MINUTE

    await inbox.refresh(API, 5)
    expect(detailsAsked(gh).at(-1)).toEqual([`${API}#5`])
    const snapshot = inbox.snapshot('p1')
    expect(snapshot.search?.found).toEqual([`${API}#1`, `${API}#5`])
    const needsReview = snapshot.groups.find((group) => group.group === 'needs-review')!
    expect(needsReview.rows.map((row) => row.number)).not.toContain(5)
  })

  it('refresh(repo, number) matches the repository of the Project in any letter case', async () => {
    // GitHub spells the repository in capitals, as its notification names it; the Project reads it in lower case.
    const spelled = API.toUpperCase()
    const gh = world([stubPull(spelled, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    gh.set([stubPull(spelled, 1), stubPull(spelled, 4, { author: ANA, requested: [ME], updatedAt: '2026-11-10T09:01:00Z' })])
    clock += MINUTE

    await inbox.refresh(spelled, 4)
    expect(detailsAsked(gh).at(-1)).toEqual([`${spelled}#4`])
    const snapshot = inbox.snapshot('p1')
    expect(snapshot.search?.found).toContain(`${API}#4`)
    const needsReview = snapshot.groups.find((group) => group.group === 'needs-review')!
    expect(needsReview.rows.map((row) => row.number)).toEqual([4])
  })
  it('11 PRs: their details in pages of 10 and 1', async () => {
    const gh = world(Array.from({ length: 11 }, (_, index) => stubPull(API, index + 1)))
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    expect(detailsAsked(gh).map((page) => page.length)).toEqual([10, 1])
    expect(rowsOf(inbox.snapshot('p1'))).toHaveLength(11)
  })

  it('re-reads a cached PR whose CI runs or whose mergeability is unknown, though its updatedAt stays', async () => {
    const settled = quietPull(API, 3, { reviewDecision: 'APPROVED' })
    const gh = world([quietPull(API, 1, { reviewDecision: 'APPROVED', ...rollup('PENDING') }), quietPull(API, 2, { reviewDecision: 'APPROVED', mergeStateStatus: 'UNKNOWN' }), settled])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    const rowOf = (number: number) => inbox.snapshot('p1').groups.flatMap((group) => group.rows.map((row) => ({ ...row, group: group.group }))).find((row) => row.number === number)
    expect(rowOf(1)?.group).toBe('waiting')

    // CI finished and GitHub worked out the mergeability: updatedAt did not move.
    gh.set([quietPull(API, 1, { reviewDecision: 'APPROVED' }), quietPull(API, 2, { reviewDecision: 'APPROVED' }), settled])
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(detailsAsked(gh).at(-1)).toEqual([`${API}#1`, `${API}#2`])
    expect(rowOf(1)?.group).toBe('ready')
    expect(rowOf(2)?.mergeStateStatus).toBe('CLEAN')

    // Settled now: the next search reads no details.
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(detailsAsked(gh)).toHaveLength(2)
  })

  // worfy-polish ticket 522: GitHub answers UNKNOWN each time the base branch moves, while it computes the state anew.
  describe('a conflict while GitHub works out the merge state anew', () => {
    const conflict = quietPull(API, 1, { reviewDecision: 'APPROVED', mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })
    const computing = (over: Partial<StubPull> = {}, pull: Record<string, unknown> = {}): StubPull => ({ ...quietPull(API, 1, { reviewDecision: 'APPROVED', mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN', ...pull }), ...over })
    const found = (inbox: PrInbox) => inbox.snapshot('p1').groups.flatMap((group) => group.rows.map((row) => ({ group: group.group, state: row.mergeStateStatus, head: row.headRefOid })))

    it('stands on the same head, and each search reads the PR again until GitHub has answered', async () => {
      const gh = world([conflict])
      const inbox = reader(gh, [project('p1', [API])])
      await inbox.tick()
      const before = found(inbox)
      expect(before).toEqual([{ group: 'needs-fix', state: 'DIRTY', head: 'sha-1' }])

      gh.set([computing()])
      expect(await inbox.refresh(API, 1)).toEqual(new Map())
      expect(found(inbox)).toEqual(before)
      for (let search = 0; search < 2; search++) {
        clock += INBOX_SEARCH_INTERVAL_MS
        await inbox.tick()
        expect(found(inbox)).toEqual(before)
      }
      expect(detailsAsked(gh)).toHaveLength(4)

      gh.set([quietPull(API, 1, { reviewDecision: 'APPROVED' })])
      clock += INBOX_SEARCH_INTERVAL_MS
      await inbox.tick()
      expect(found(inbox)).toEqual([{ group: 'ready', state: 'CLEAN', head: 'sha-1' }])
    })

    it('says nothing of a new head, of another base, nor of a state other than a conflict', async () => {
      const gh = world([conflict])
      const inbox = reader(gh, [project('p1', [API])])
      await inbox.tick()
      gh.set([computing({ headRefOid: 'sha-new' })])
      await inbox.refresh(API, 1)
      expect(found(inbox)).toMatchObject([{ state: 'UNKNOWN', head: 'sha-new' }])

      gh.set([conflict])
      await inbox.refresh(API, 1)
      gh.set([computing({}, { baseRefName: 'release' })])
      await inbox.refresh(API, 1)
      expect(found(inbox)).toMatchObject([{ state: 'UNKNOWN', head: 'sha-1' }])

      gh.set([quietPull(API, 1, { reviewDecision: 'APPROVED' })])
      await inbox.refresh(API, 1)
      gh.set([computing()])
      await inbox.refresh(API, 1)
      expect(found(inbox)).toMatchObject([{ state: 'UNKNOWN', head: 'sha-1' }])
    })
  })

  it('refresh answers why GitHub did not say, for each Project the PR is read for (worfy-polish 522)', async () => {
    const gh = world([stubPull(API, 1)])
    let refused: string | null = null
    const run: PrInboxOptions['run'] = async (args, cwd, env) => {
      if (refused !== null && args[0] === 'api') throw new Error(refused)
      return gh.run(args, cwd, env)
    }
    const inbox = reader(gh, [project('p1', [API]), project('p2', [API]), project('p3', [WEB])], { run })
    await inbox.tick()
    refused = 'HTTP 502: Bad Gateway (https://api.github.com/graphql)'
    expect(await inbox.refresh(API, 1)).toEqual(new Map([['p1', refused], ['p2', refused]]))
    // The row read before stands in the list.
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([`${API}#1`])
    refused = null
    expect(await inbox.refresh(API, 1)).toEqual(new Map())
  })

  it('re-reads at most one page of unsettled PRs per search', async () => {
    const gh = world(Array.from({ length: 12 }, (_, index) => quietPull(API, index + 1, rollup('PENDING'))))
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(detailsAsked(gh).map((page) => page.length)).toEqual([10, 2, 10])
  })

  it('re-reads a settled PR whose updatedAt stays within 30 minutes: a conflict from another merge moves it to needs-fix (audit 159)', async () => {
    const gh = world([quietPull(API, 1, { reviewDecision: 'APPROVED' })])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    const groupOf = () => inbox.snapshot('p1').groups.find((group) => group.rows.some((row) => row.number === 1))?.group
    expect(groupOf()).toBe('ready')

    // Another PR merged into the base: a conflict, and updatedAt did not move.
    gh.set([quietPull(API, 1, { reviewDecision: 'APPROVED', mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })])
    for (let search = 1; search < 6; search++) {
      clock += INBOX_SEARCH_INTERVAL_MS
      await inbox.tick()
    }
    // Not at every search: five searches later, still the one read of the start.
    expect(detailsAsked(gh)).toHaveLength(1)
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(detailsAsked(gh)).toEqual([[`${API}#1`], [`${API}#1`]])
    expect(groupOf()).toBe('needs-fix')
  })

  it('re-reads quiet PRs one page per search at most, the longest unread first, in the page of the unsettled ones (audit 159)', async () => {
    const gh = world([...Array.from({ length: 12 }, (_, index) => quietPull(API, index + 1)), quietPull(API, 13, rollup('PENDING'))])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    expect(detailsAsked(gh).map((page) => page.length)).toEqual([10, 3])
    for (let search = 1; search <= 6; search++) {
      clock += INBOX_SEARCH_INTERVAL_MS
      await inbox.tick()
    }
    // Five searches re-read the running PR alone; the sixth fills its page with the first nine quiet PRs.
    expect(detailsAsked(gh).slice(2).map((page) => page.length)).toEqual([1, 1, 1, 1, 1, 10])
    expect(detailsAsked(gh).at(-1)).toEqual([`${API}#13`, ...Array.from({ length: 9 }, (_, index) => `${API}#${index + 1}`)])
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(detailsAsked(gh).at(-1)).toEqual([`${API}#13`, `${API}#10`, `${API}#11`, `${API}#12`])
  })

  it('a PR no search finds any more leaves the cache: found again, its details are read again', async () => {
    const gh = world([stubPull(API, 1), stubPull(API, 2)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    gh.set([stubPull(API, 1)])
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([`${API}#1`])
    gh.set([stubPull(API, 1), stubPull(API, 2)])
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(detailsAsked(gh)).toEqual([[`${API}#1`, `${API}#2`], [`${API}#2`]])
  })

  it('a PR GitHub cannot resolve: the page is read one PR at a time, the others are in the inbox', async () => {
    const gh = world([stubPull(API, 1), stubPull(API, 2, { missing: true }), stubPull(API, 3)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    expect(detailsAsked(gh)).toEqual([[`${API}#1`, `${API}#2`, `${API}#3`], [`${API}#1`], [`${API}#2`], [`${API}#3`]])
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([`${API}#1`, `${API}#3`])
    expect(inbox.snapshot('p1').error).toBeNull()

    // Asked alone, it is not an error either, and it stays out.
    await expect(inbox.refresh(API, 2)).resolves.toEqual(new Map())
    expect(detailsAsked(gh).at(-1)).toEqual([`${API}#2`])
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([`${API}#1`, `${API}#3`])
    expect(inbox.snapshot('p1').error).toBeNull()
  })

  it('the snapshot names every PR the search found and whether it was whole; a PR whose details did not read is found still (worfy-polish 172)', async () => {
    const gh = world([stubPull(API, 1), stubPull(API, 2, { missing: true }), stubPull(WEB, 3, { author: ANA, requested: [ME], involves: false })])
    const inbox = reader(gh, [project('p1', [API, WEB])])
    expect(inbox.snapshot('p1').search ?? null).toBeNull()
    await inbox.tick()
    const snapshot = inbox.snapshot('p1')
    expect(rowsOf(snapshot)).toEqual([`${API}#1`, `${WEB}#3`])
    expect(snapshot.search).toEqual({ complete: true, found: [`${API}#1`, `${API}#2`, `${WEB}#3`] })
    expect(prInboxSnapshotSchema.parse(snapshot).search).toEqual(snapshot.search)
  })

  it('a search that filled its page (100 PRs) is not whole (worfy-polish 172)', async () => {
    const hundred = Array.from({ length: 100 }, (_, n) => quietPull(API, n + 1))
    const gh = world(hundred)
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    expect(inbox.snapshot('p1').search).toMatchObject({ complete: false })
    gh.set(hundred.slice(0, 99))
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(inbox.snapshot('p1').search).toMatchObject({ complete: true })
    expect(inbox.snapshot('p1').search?.found).toHaveLength(99)
  })

  it('refresh on a Project never read makes no call', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await expect(inbox.refresh(API, 1)).resolves.toEqual(new Map())
    expect(gh.calls()).toEqual([])
  })

  it('a row: the decision of the latest reviews when GitHub gives none, and the time of the last comment or review', async () => {
    const reviews = { latestOpinionatedReviews: { nodes: [{ author: { login: ANA }, state: 'APPROVED', submittedAt: '2026-11-10T07:45:00Z' }] } }
    const gh = world([stubPull(API, 1, { pull: reviews }), stubPull(API, 2)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    const rows = inbox.snapshot('p1').groups.flatMap((group) => group.rows)
    expect(rows.find((row) => row.number === 1)).toMatchObject({ reviewDecision: 'APPROVED', lastActivityAt: '2026-11-10T07:45:00Z' })
    // Ana's last thread comment, not the PR's updatedAt (08:00).
    expect(rows.find((row) => row.number === 2)).toMatchObject({ reviewDecision: null, lastActivityAt: '2026-11-10T07:30:00Z' })
  })

  it('a row: the lines the PR adds and removes, asked in the details query; null when GitHub gives none', async () => {
    const gh = world([stubPull(API, 1, { pull: { additions: 184, deletions: 22 } }), stubPull(API, 2)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    const details = gh.calls().find((args) => args.some((arg) => arg.includes('pullRequest(number: $k0)')))
    expect(details?.join(' ')).toMatch(/\badditions deletions\b/u)
    const rows = inbox.snapshot('p1').groups.flatMap((group) => group.rows)
    expect(rows.find((row) => row.number === 1)).toMatchObject({ additions: 184, deletions: 22 })
    expect(rows.find((row) => row.number === 2)).toMatchObject({ additions: null, deletions: null })
  })

  it('a thread: the side of the diff its line is on, asked in the details query; RIGHT when GitHub gives none (worfy-pr-review ticket 06)', async () => {
    const left = { id: 'TL', isResolved: false, isOutdated: false, path: 'src/a.ts', line: 40, diffSide: 'LEFT', viewerCanReply: true, comments: { nodes: [] } }
    const gh = world([stubPull(API, 1, { pull: { reviewThreads: { nodes: [left] } } }), stubPull(API, 2)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    const details = gh.calls().find((args) => args.some((arg) => arg.includes('pullRequest(number: $k0)')))
    expect(details?.join(' ')).toMatch(/\bline diffSide\b/u)
    const rows = inbox.snapshot('p1').groups.flatMap((group) => group.rows)
    expect(rows.find((row) => row.number === 1)?.threads).toEqual([expect.objectContaining({ id: 'TL', line: 40, side: 'LEFT' })])
    expect(rows.find((row) => row.number === 2)?.threads).toEqual([expect.objectContaining({ id: 'T2', line: 3, side: 'RIGHT' })])
    expect(rows.find((row) => row.number === 1)?.threads[0]).not.toHaveProperty('diffSide')
  })
})

describe('a PR with more threads or comments than one details query takes (worfy-polish 339)', () => {
  /** `count` review threads of Ana, all resolved but those of `open` (from 1). */
  const threads = (count: number, ...open: number[]) => ({
    reviewThreads: {
      nodes: Array.from({ length: count }, (_, n) => ({ id: `T${n + 1}`, isResolved: !open.includes(n + 1), isOutdated: false, path: 'src/a.ts', line: 3, viewerCanReply: true, comments: { nodes: [comment(`C${n + 1}`, ANA, '2026-11-10T07:00:00Z', COLLEAGUE_WORDS)] } })),
    },
  })
  /** `count` comments of Ana in the conversation, a minute apart; `own` — by their place from 1, the user's or a text. */
  const conversation = (count: number, own: Record<number, { author?: string; body?: string }> = {}) => ({
    comments: { nodes: Array.from({ length: count }, (_, n) => comment(`M${n + 1}`, own[n + 1]?.author ?? ANA, new Date(Date.parse('2026-11-01T00:00:00Z') + n * MINUTE).toISOString(), own[n + 1]?.body ?? 'coverage 81 %')) },
  })
  /** A PR of mine, approved and green: in Ready unless someone waits for me. */
  const approved = (number: number, pull: Record<string, unknown>): StubPull => quietPull(API, number, { reviewDecision: 'APPROVED', ...pull })
  const places = (inbox: PrInbox): [number, string][] => inbox.snapshot('p1').groups.flatMap(({ group, rows }) => rows.map((row): [number, string] => [row.number, group]))
  const rowIn = (inbox: PrInbox) => inbox.snapshot('p1').groups.flatMap((group) => group.rows)[0]!
  const read = async (pull: StubPull) => {
    const gh = world([pull])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    return { gh, inbox }
  }

  it('an open thread after 50 resolved ones waits for my answer: the rest of that PR is read in one more call', async () => {
    const { gh, inbox } = await read(approved(1, threads(51, 51)))
    expect(places(inbox)).toEqual([[1, 'needs-answer']])
    expect(rowIn(inbox)).toMatchObject({ unresolvedThreads: 1 })
    expect(rowIn(inbox).unreadThreads).toBeUndefined()
    expect(rowIn(inbox).threads.map((thread) => thread.id)).toEqual(Array.from({ length: 51 }, (_, n) => `T${n + 1}`))
    expect(detailsAsked(gh)).toEqual([[`${API}#1`], [`${API}#1`]])
    expect(prInboxSnapshotSchema.parse(inbox.snapshot('p1'))).toEqual(inbox.snapshot('p1'))
  })

  it('49 or 50 threads: one details call, as before', async () => {
    for (const count of [49, 50]) {
      const { gh, inbox } = await read(approved(1, threads(count, count)))
      expect(places(inbox), String(count)).toEqual([[1, 'needs-answer']])
      expect(detailsAsked(gh), String(count)).toHaveLength(1)
    }
    const { gh, inbox } = await read(approved(1, threads(50)))
    expect(places(inbox)).toEqual([[1, 'ready']])
    expect(detailsAsked(gh)).toHaveLength(1)
  })

  it('threads past the limit of pages: the PR is not in Ready, its row counts what was not read, and only its age brings it back', async () => {
    const most = 50 + INBOX_REST_PAGES * 100
    const whole = await read(approved(1, threads(most)))
    expect(places(whole.inbox)).toEqual([[1, 'ready']])
    expect(detailsAsked(whole.gh)).toHaveLength(1 + INBOX_REST_PAGES)

    const { gh, inbox } = await read(approved(1, threads(most + 3)))
    expect(places(inbox)).toEqual([[1, 'needs-answer']])
    expect(rowIn(inbox)).toMatchObject({ unresolvedThreads: 0, unreadThreads: 3 })
    expect(prInboxSnapshotSchema.parse(inbox.snapshot('p1'))).toEqual(inbox.snapshot('p1'))
    expect(detailsAsked(gh)).toHaveLength(1 + INBOX_REST_PAGES)
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(detailsAsked(gh)).toHaveLength(1 + INBOX_REST_PAGES)
    clock += INBOX_REREAD_MS
    await inbox.tick()
    expect(detailsAsked(gh)).toHaveLength(2 * (1 + INBOX_REST_PAGES))
  })

  it('a failed read of the rest: the PR is not in Ready, the other PRs are read, and the next search reads it again', async () => {
    const gh = world([approved(1, threads(51, 51)), approved(2, threads(0))])
    let broken = true
    const run: PrInboxOptions['run'] = (args, ...rest) => (broken && args.some((arg) => arg.startsWith('cursor=')) ? Promise.reject(new Error('gh: Bad Gateway (HTTP 502)')) : gh.run(args, ...rest))
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const inbox = reader(gh, [project('p1', [API])], { run })
    await inbox.tick()
    expect(places(inbox)).toEqual([
      [1, 'needs-answer'],
      [2, 'ready'],
    ])
    expect(rowIn(inbox)).toMatchObject({ number: 1, unresolvedThreads: 0, unreadThreads: 1 })
    expect(inbox.snapshot('p1').error).toBeNull()
    expect(warned.mock.calls.flat().join(' ')).toContain(`${API}#1 (reviewThreads) was not read`)
    warned.mockRestore()
    broken = false
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(rowIn(inbox)).toMatchObject({ number: 1, unresolvedThreads: 1 })
    expect(rowIn(inbox).unreadThreads).toBeUndefined()
  })

  it('a failed read of the rest keeps the threads the read before had: the next good one brings no old reply back as new', async () => {
    const gh = world([approved(1, threads(52, 51))])
    let broken = false
    const run: PrInboxOptions['run'] = (args, ...rest) => (broken && args.some((arg) => arg.startsWith('cursor=')) ? Promise.reject(new Error('gh: Bad Gateway (HTTP 502)')) : gh.run(args, ...rest))
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const inbox = reader(gh, [project('p1', [API])], { run })
    await inbox.tick()
    const ids = rowIn(inbox).threads.map((thread) => thread.id)
    expect(ids).toHaveLength(52)
    broken = true
    await inbox.refresh(API, 1)
    warned.mockRestore()
    expect(rowIn(inbox).threads.map((thread) => thread.id)).toEqual(ids)
    expect(rowIn(inbox)).toMatchObject({ unresolvedThreads: 1, unreadThreads: 2 })
    // A read that went well is the whole truth: a thread gone from GitHub goes.
    broken = false
    gh.set([approved(1, threads(51, 51))])
    await inbox.refresh(API, 1)
    expect(rowIn(inbox).threads.map((thread) => thread.id)).toEqual(ids.slice(0, 51))
  })

  it('a PR merged meanwhile is not read on', async () => {
    const { gh, inbox } = await read(approved(1, threads(50)))
    gh.set([approved(1, { ...threads(51), state: 'MERGED' })])
    await inbox.refresh(API, 1)
    expect(places(inbox)).toEqual([])
    expect(detailsAsked(gh)).toHaveLength(2)
  })

  it('below 10 % of the rate limit the rest is not asked, and the PR is not in Ready', async () => {
    const gh = world([approved(1, threads(51, 51))])
    const run: PrInboxOptions['run'] = async (args, ...rest) => {
      const answer = await gh.run(args, ...rest)
      return args.some((arg) => arg.startsWith('k0=')) ? JSON.stringify({ data: { ...JSON.parse(answer).data, rateLimit: { limit: 5000, remaining: 10, resetAt: '2026-11-10T10:00:00Z' } } }) : answer
    }
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const inbox = reader(gh, [project('p1', [API])], { run })
    await inbox.tick()
    warned.mockRestore()
    expect(detailsAsked(gh)).toHaveLength(1)
    expect(places(inbox)).toEqual([[1, 'needs-answer']])
    expect(rowIn(inbox).unreadThreads).toBe(1)
  })

  it('a mention older than the last 20 comments of the conversation waits for my answer; of the older ones the row keeps only it', async () => {
    const { gh, inbox } = await read(approved(1, conversation(60, { 30: { body: `@${ME} which one do you mean?` } })))
    expect(places(inbox)).toEqual([[1, 'needs-answer']])
    expect(detailsAsked(gh)).toHaveLength(2)
    expect(rowIn(inbox).comments.map((each) => each.id)).toEqual(['M30', ...Array.from({ length: 20 }, (_, n) => `M${n + 41}`)])
  })

  it('the older comments are asked only while they may hide a mention: not under 21 comments, not when I wrote since, not when I owe an answer already', async () => {
    const mention = { body: `@${ME} which one do you mean?` }
    for (const [name, pull, group] of [
      ['20 comments', conversation(20), 'ready'],
      ['I wrote since', conversation(60, { 30: mention, 41: { author: ME } }), 'ready'],
      ['I owe an answer', conversation(60, { 50: mention }), 'needs-answer'],
    ] as const) {
      const { gh, inbox } = await read(approved(1, pull))
      expect(places(inbox), name).toEqual([[1, group]])
      expect(detailsAsked(gh), name).toHaveLength(1)
    }
    // The pages stop at my own comment: an older mention is answered.
    const { gh, inbox } = await read(approved(1, conversation(400, { 5: mention, 250: { author: ME } })))
    expect(places(inbox)).toEqual([[1, 'ready']])
    expect(detailsAsked(gh)).toHaveLength(3)
  })

  it('comments past the limit of pages: the PR is not in Ready, and its row counts them', async () => {
    const { gh, inbox } = await read(approved(1, conversation(20 + INBOX_REST_PAGES * 100 + 7)))
    expect(places(inbox)).toEqual([[1, 'needs-answer']])
    expect(rowIn(inbox)).toMatchObject({ unreadComments: 7 })
    expect(detailsAsked(gh)).toHaveLength(1 + INBOX_REST_PAGES)
  })

  it('a thread of a colleague\'s PR where my comment has more than three after it still waits for my answer', async () => {
    const talk = [comment('C1', ME, '2026-11-10T06:00:00Z', 'why a new table?'), ...[2, 3, 4, 5].map((n) => comment(`C${n}`, ANA, `2026-11-10T06:0${n}:00Z`, 'see below'))]
    const thread = { id: 'T1', isResolved: false, isOutdated: false, path: 'src/a.ts', line: 3, viewerCanReply: true, comments: { nodes: talk } }
    const { gh, inbox } = await read(stubPull(API, 1, { author: ANA, pull: { reviewThreads: { nodes: [thread] } } }))
    expect(places(inbox)).toEqual([[1, 'needs-answer']])
    const query = varsOf(graphqlCalls(gh).find((args) => !isSearch(args))!).query!
    // The stand-in gives every comment of a thread: what GitHub is asked for is in the query.
    expect(query).toContain('comments(last: 10) { nodes {')
    expect(query).toContain('reviewRequests(first: 100)')
    expect(query).toContain('latestOpinionatedReviews(first: 100)')
  })
})

describe('a PR from a fork (worfy-pr-follow ticket 01)', () => {
  it('asks GitHub for isCrossRepository and carries it into the row; an answer without it reads as false', async () => {
    const gh = world([quietPull(API, 1, { isCrossRepository: true }), quietPull(API, 2, { isCrossRepository: false }), quietPull(API, 3)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    const details = graphqlCalls(gh).filter((args) => !isSearch(args))
    expect(details.length).toBeGreaterThan(0)
    for (const args of details) expect(varsOf(args).query).toMatch(/\bisCrossRepository\b/u)
    const forks = Object.fromEntries(inbox.snapshot('p1').groups.flatMap((group) => group.rows.map((row) => [row.number, row.isCrossRepository])))
    expect(forks).toEqual({ 1: true, 2: false, 3: false })
  })

  it('says whose fork it is: null when the fork is deleted, nothing when GitHub does not say (worfy-polish ticket 593)', async () => {
    const gh = world([quietPull(API, 1, { isCrossRepository: true, headRepositoryOwner: { login: 'stranger' } }), quietPull(API, 2, { isCrossRepository: true, headRepositoryOwner: null }), quietPull(API, 3)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    for (const args of graphqlCalls(gh).filter((each) => !isSearch(each))) expect(varsOf(args).query).toMatch(/\bheadRepositoryOwner \{ login \}/u)
    const rows = prInboxSnapshotSchema.parse(inbox.snapshot('p1')).groups.flatMap((group) => group.rows)
    expect(Object.fromEntries(rows.map((row) => [row.number, row.headOwner]))).toEqual({ 1: 'stranger', 2: null, 3: undefined })
  })
})

describe('the list of Projects', () => {
  it('a Project dropped from the list between two ticks: no search for it, and its PRs leave the cache', async () => {
    const gh = world([stubPull(API, 1), stubPull(WEB, 2)])
    const listed = [project('api', [API]), project('web', [WEB])]
    const projects = [...listed]
    const inbox = reader(gh, projects)
    await inbox.tick()
    expect(searches(gh)).toHaveLength(2)

    projects.splice(1, 1)
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(searches(gh)).toHaveLength(3)
    expect(searches(gh).at(-1)!.join(' ')).not.toContain(WEB)

    // Back in the list it is a new Project: its PR is not in the cache any more, so its details are read again.
    projects.push(listed[1]!)
    await inbox.tick()
    expect(detailsAsked(gh)).toEqual([[`${API}#1`], [`${WEB}#2`], [`${WEB}#2`]])
  })
})

describe('the timer', () => {
  it('start(ms) ticks every ms; its stop halts it', async () => {
    vi.useFakeTimers()
    try {
      const inbox = reader(world([]), [])
      const tick = vi.spyOn(inbox, 'tick').mockResolvedValue()
      const stop = inbox.start(1000)
      expect(tick).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(3000)
      expect(tick).toHaveBeenCalledTimes(3)
      stop()
      await vi.advanceTimersByTimeAsync(5000)
      expect(tick).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('failures and the pace', () => {
  it('a 504 on details asks the same PRs again with half a page; failures in a row double the interval up to 30 minutes', async () => {
    const pulls = Array.from({ length: 10 }, (_, index) => stubPull(API, index + 1))
    const gh = world(pulls, { detailsMax: 4 })
    const inbox = reader(gh, [project('p1', [API])])

    await inbox.tick()
    expect(detailsAsked(gh).map((page) => page.length)).toEqual([10, 5, 3, 2, 5, 3, 2])
    expect(rowsOf(inbox.snapshot('p1'))).toHaveLength(10)
    expect(inbox.snapshot('p1').error).toBeNull()

    writeFileSync(join(gh.dir, 'fail'), 'gh: Bad credentials (HTTP 401)')
    const tries: number[] = []
    for (let minute = 5; minute <= 130; minute += 5) {
      clock = START + minute * MINUTE
      if (minute === 95) rmSync(join(gh.dir, 'fail'))
      // A failing gh fails on `auth token` already: every call counts as a try.
      const before = gh.calls().length
      await inbox.tick()
      if (gh.calls().length > before) tries.push(minute)
    }
    // Fails at 5 (next in 10), 15 (next in 20), 35 (next in 40, kept to 30), 65, 95 — the last one green: back to 5.
    expect(tries).toEqual([5, 15, 35, 65, 95, 100, 105, 110, 115, 120, 125, 130])
    expect(INBOX_MAX_INTERVAL_MS).toBe(30 * MINUTE)
    expect(inbox.snapshot('p1').error).toBeNull()
  })

  it('GitHub fails on the required reviewers of a ruleset: the same PRs are read without them, GitHub decides their approvals, the other repository is read whole, and the next read asks the light query at once (worfy-polish 235)', async () => {
    const gh = world([rulesetPull(API, 1, { internalError: {} }), rulesetPull(API, 2, { internalError: {} }), rulesetPull(WEB, 3)])
    const inbox = reader(gh, [project('p1', [API, WEB])])
    await inbox.tick()
    const first = inbox.snapshot('p1')
    expect(first.error).toBeNull()
    expect(rowsOf(first)).toEqual([`${API}#1`, `${API}#2`, `${WEB}#3`])
    // The page of both repositories fails; each repository again with the whole query; only API's without the reviewers.
    expect(detailsKinds(gh)).toEqual([
      ['full', `${API}#1`, `${API}#2`, `${WEB}#3`],
      ['full', `${API}#1`, `${API}#2`],
      ['light', `${API}#1`, `${API}#2`],
      ['full', `${WEB}#3`],
    ])
    const approvalsOf = (number: number) => first.groups.flatMap((group) => group.rows).find((row) => row.number === number)?.approvals
    // Counted by worfy the one approval meets the rule; with the reviewers unknown GitHub's REVIEW_REQUIRED decides.
    expect(approvalsOf(1)).toMatchObject({ have: 1, need: 1, moreRules: true, decision: 'review-required', decidedBy: 'github' })
    expect(approvalsOf(3)).toMatchObject({ have: 1, need: 1, moreRules: false })

    // Six searches later the quiet PRs are read again: API's go straight to the light query, WEB's whole.
    const before = detailsKinds(gh).length
    clock = START + 30 * MINUTE
    await inbox.tick()
    expect(detailsKinds(gh).slice(before)).toEqual([
      ['full', `${WEB}#3`],
      ['light', `${API}#1`, `${API}#2`],
    ])
    expect(inbox.snapshot('p1').error).toBeNull()

    // refresh of one PR of API: the light query too.
    await inbox.refresh(API, 1)
    expect(detailsKinds(gh).at(-1)).toEqual(['light', `${API}#1`])
  })

  it('the light query fails as well: the read fails with GitHub\'s words as before; another error of GitHub never asks the light query (worfy-polish 235)', async () => {
    const gh = world([rulesetPull(API, 1, { internalError: { always: true } })])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    expect(detailsKinds(gh)).toEqual([
      ['full', `${API}#1`],
      ['light', `${API}#1`],
    ])
    expect(inbox.snapshot('p1').error).toContain('Something went wrong while executing your query')
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([])

    const other = world([rulesetPull(API, 1, { internalError: { message: 'Resource limits for this query exceeded.' } })])
    const second = reader(other, [project('p2', [API])])
    await second.tick()
    expect(detailsKinds(other)).toEqual([['full', `${API}#1`]])
    expect(second.snapshot('p2').error).toContain('Resource limits for this query exceeded')
  })

  it("GitHub's timeout answer, which also starts with «Something went wrong»: the page is halved as a timeout and never read light (worfy-polish 235)", async () => {
    const timeout = { message: 'Something went wrong while executing your query. This may be the result of a timeout, or it could be a GitHub bug.', always: true }
    const gh = world([rulesetPull(API, 1, { internalError: timeout }), rulesetPull(API, 2)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    const kinds = detailsKinds(gh)
    // Halved: the first call asks both PRs, then PR 1 alone (and again, as a timeout of one PR is); never the light query.
    expect(kinds[0]).toEqual(['full', `${API}#1`, `${API}#2`])
    expect(kinds[1]).toEqual(['full', `${API}#1`])
    expect(kinds.filter(([kind]) => kind === 'light')).toEqual([])
    expect(inbox.snapshot('p1').error).toContain('may be the result of a timeout')
  })

  it("the morning digest does not count yesterday's inbox when the read after the night fails", async () => {
    const gh = world([stubPull(API, 1), stubPull(API, 2, { author: ANA, requested: [ME] })])
    const inbox = reader(gh, [project('p1', [API])])
    const digest = new PrInboxDigest({ snapshots: () => [inbox.snapshot('p1')], enabled: () => true, now: () => clock })
    await inbox.tick()
    expect(digest.ask().state).toBe('show')

    // The next morning, before the network is back.
    clock = START + 24 * 60 * MINUTE
    writeFileSync(join(gh.dir, 'fail'), 'error connecting to api.github.com')
    expect(digest.ask()).toEqual({ state: 'pending' })
    await inbox.tick()
    expect(inbox.snapshot('p1')).toMatchObject({ readAt: new Date(START).toISOString(), error: expect.stringContaining('api.github.com') })
    expect(digest.ask()).toEqual({ state: 'pending' })

    // The network is back; the next read is good and finds the review request gone overnight, and the digest counts it.
    rmSync(join(gh.dir, 'fail'))
    gh.set([stubPull(API, 1)])
    clock += 2 * INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(inbox.snapshot('p1').error).toBeNull()
    const answer = digest.ask()
    expect(answer.state).not.toBe('pending')
    expect(JSON.stringify(answer)).not.toContain('review')
    expect(digest.ask()).toEqual({ state: 'none' })
  })

  it('a 503 asks the same call again', async () => {
    const gh = world([stubPull(API, 1)])
    writeFileSync(join(gh.dir, 'graphql-503'), '1')
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    expect(searches(gh)).toHaveLength(2)
    expect(inbox.snapshot('p1').error).toBeNull()
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([`${API}#1`])
  })

  it('below 10 % of the rate limit no call goes out until resetAt', async () => {
    const reset = new Date(START + 22 * MINUTE).toISOString()
    const gh = world([stubPull(API, 1)], { rateLimit: { limit: 5000, remaining: 400, resetAt: reset } })
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    const calls = graphqlCalls(gh).length
    expect(inbox.snapshot('p1').error).toContain(reset)

    clock = START + 5 * MINUTE
    await inbox.tick()
    clock = START + 21 * MINUTE
    await inbox.tick()
    // The wait is no failure of the read: the row stands as last read.
    expect(await inbox.refresh(API, 1)).toEqual(new Map())
    expect(graphqlCalls(gh)).toHaveLength(calls)

    clock = START + 22 * MINUTE
    await inbox.tick()
    expect(searches(gh)).toHaveLength(2)
  })
})

describe('one read at a time', () => {
  it('the first prInbox.get of several Projects and a tick read them one after another, never two gh calls at once', async () => {
    const gh = world([stubPull(API, 1), stubPull(WEB, 2)])
    let running = 0
    let most = 0
    const run: PrInboxOptions['run'] = async (args, cwd) => {
      running += 1
      most = Math.max(most, running)
      try {
        // A gh that takes a while: two reads side by side would overlap here.
        await new Promise((resolve) => setTimeout(resolve, 5))
        return await gh.run(args, cwd)
      } finally {
        running -= 1
      }
    }
    const projects = [project('a', [API]), project('b', [WEB]), project('c', [API, WEB])]
    const inbox = reader(gh, projects, { run })
    await Promise.all([inbox.ensureRead('a'), inbox.ensureRead('b'), inbox.tick(), inbox.ensureRead('c')])
    expect(most).toBe(1)
    // Each Project was searched once: the tick found b and c read, or read them itself, never both.
    expect(searches(gh)).toHaveLength(3)
    for (const id of ['a', 'b', 'c']) expect(inbox.snapshot(id).readAt).not.toBeNull()
  })

  it('a Project whose switch is off answers at once, without waiting behind the read of another', async () => {
    const gh = world([stubPull(API, 1)])
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const run: PrInboxOptions['run'] = async (args, cwd) => {
      await held
      return gh.run(args, cwd)
    }
    const inbox = reader(gh, [project('a', [API]), project('off', [API], { actionTemplates: {}, prInbox: false })], { run })
    await inbox.ensureRead('off')
    const reading = inbox.ensureRead('a')
    const answer = await Promise.race([inbox.ensureRead('off').then(() => 'answered'), new Promise((resolve) => setTimeout(() => resolve('waiting'), 50))])
    expect(answer).toBe('answered')
    release()
    await reading
    expect(inbox.snapshot('a').readAt).not.toBeNull()
  })

  it('a tick waits for the read of a prInbox.get in front of it, even when it starts with another Project', async () => {
    const gh = world([stubPull(API, 1), stubPull(WEB, 2)])
    let running = 0
    let most = 0
    const run: PrInboxOptions['run'] = async (args, cwd) => {
      running += 1
      most = Math.max(most, running)
      try {
        await new Promise((resolve) => setTimeout(resolve, 5))
        return await gh.run(args, cwd)
      } finally {
        running -= 1
      }
    }
    // The tick looks at b first; the prInbox.get reads a.
    const inbox = reader(gh, [project('b', [WEB]), project('a', [API])], { run })
    await Promise.all([inbox.ensureRead('a'), inbox.tick()])
    expect(most).toBe(1)
    expect(searches(gh)).toHaveLength(2)
  })

  it('a tick that failed does not stop the queue: the next prInbox.get reads', async () => {
    const gh = world([stubPull(API, 1)])
    const projects = [project('a', [API])]
    let broken = true
    const inbox = reader(gh, projects, {
      projects: () => {
        if (broken) throw new Error('the Projects cannot be listed')
        return projects
      },
    })
    await expect(inbox.tick()).rejects.toThrow('the Projects cannot be listed')
    broken = false
    await inbox.ensureRead('a')
    expect(inbox.snapshot('a').readAt).not.toBeNull()
  })

  it('a failed read does not stop the queue: the next one runs', async () => {
    const gh = world([stubPull(API, 1)])
    let first = true
    const run: PrInboxOptions['run'] = async (args, cwd) => {
      if (first) {
        first = false
        throw new Error('gh: not logged in to github.com')
      }
      return gh.run(args, cwd)
    }
    const inbox = reader(gh, [project('a', [API]), project('b', [API])], { run, account: async () => null })
    await expect(inbox.ensureRead('a')).resolves.toBeUndefined()
    expect(inbox.snapshot('a').error).toContain('not logged in')
    await inbox.ensureRead('b')
    expect(inbox.snapshot('b').readAt).not.toBeNull()
  })
})

describe('one cache per account', () => {
  it('two Projects of one account ask the details of a PR once', async () => {
    const gh = world([stubPull(API, 1), stubPull(API, 2, { author: ANA, requested: [ME] }), stubPull(WEB, 5)])
    const both = project('both', [API, WEB])
    const apiOnly = project('api', [API])
    const inbox = reader(gh, [both, apiOnly])
    await inbox.tick()

    const asked = detailsAsked(gh).flat()
    expect(asked.filter((pr) => pr === `${API}#1`)).toHaveLength(1)
    expect(asked.filter((pr) => pr === `${API}#2`)).toHaveLength(1)
    expect(asked.sort()).toEqual([`${API}#1`, `${API}#2`, `${WEB}#5`])
    expect(searches(gh)).toHaveLength(2)
    expect(rowsOf(inbox.snapshot('api'))).toEqual([`${API}#1`, `${API}#2`])
    expect(rowsOf(inbox.snapshot('both'))).toEqual([`${API}#1`, `${API}#2`, `${WEB}#5`])
  })
})

describe('the switch in settings.json', () => {
  it('prInbox: false — not one gh call for the Project; without the field the Project is read', async () => {
    const gh = world([stubPull(API, 1)])
    const off = project('off', [API], { actionTemplates: {}, prInbox: false })
    const inbox = reader(gh, [off])
    for (let minute = 0; minute <= 30; minute += 5) {
      clock = START + minute * MINUTE
      await inbox.tick()
    }
    await inbox.refresh(API, 1)
    expect(gh.calls()).toEqual([])
    expect(inbox.snapshot('off')).toMatchObject({ enabled: false, nextSearchAt: null })

    const on = project('on', [API], { actionTemplates: {} })
    await reader(gh, [on]).tick()
    expect(searches(gh)).toHaveLength(1)
  })

  it('prInbox: false written after a read: no new gh call on tick or refresh', async () => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API], { actionTemplates: {} })
    const inbox = reader(gh, [p])
    await inbox.tick()
    const calls = gh.calls().length
    expect(calls).toBeGreaterThan(0)

    writeFileSync(join(p.dataDir, 'settings.json'), JSON.stringify({ actionTemplates: {}, prInbox: false }))
    for (let minute = 5; minute <= 30; minute += 5) {
      clock = START + minute * MINUTE
      await inbox.tick()
      await inbox.refresh(API, 1)
    }
    expect(gh.calls()).toHaveLength(calls)
    expect(inbox.snapshot('p1')).toMatchObject({ enabled: false, nextSearchAt: null })
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([])
  })

  it('switched off: the reader tells of it once, with a snapshot that is off, and not again at the next looks (worfy-pr-inbox ticket 07)', async () => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API])
    const changes: PrInboxSnapshot[] = []
    let inbox: PrInbox | undefined = undefined
    inbox = reader(gh, [p], { onChange: (id) => void changes.push(inbox!.snapshot(id)) })
    await inbox.tick()
    expect(changes.map((each) => each.enabled)).toEqual([true])

    writeFileSync(join(p.dataDir, 'settings.json'), JSON.stringify({ actionTemplates: {}, prInbox: false }))
    for (let minute = 5; minute <= 15; minute += 5) {
      clock = START + minute * MINUTE
      await inbox.tick()
    }
    expect(changes.map((each) => each.enabled)).toEqual([true, false])
    expect(rowsOf(changes[1]!)).toEqual([])

    // On again: the next read tells of the Project as read.
    writeFileSync(join(p.dataDir, 'settings.json'), JSON.stringify({ actionTemplates: {} }))
    await inbox.ensureRead('p1')
    expect(changes.map((each) => each.enabled)).toEqual([true, false, true])
  })

  it('a Project off from its first look is told of once, and its next looks tell nothing', async () => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API], { actionTemplates: {}, prInbox: false })
    const changed: string[] = []
    const inbox = reader(gh, [p], { onChange: (id) => void changed.push(id) })
    await inbox.ensureRead('p1')
    await inbox.tick()
    clock = START + 5 * MINUTE
    await inbox.tick()
    expect(changed).toEqual(['p1'])
    expect(gh.calls()).toEqual([])
  })

  it('switched on again: the next prInbox.get reads the Project at once, without waiting for a tick (worfy-pr-inbox ticket 03)', async () => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API], { actionTemplates: {}, prInbox: false })
    const inbox = reader(gh, [p])
    await inbox.ensureRead('p1')
    await inbox.tick()
    expect(gh.calls()).toEqual([])
    expect(inbox.snapshot('p1').enabled).toBe(false)

    writeFileSync(join(p.dataDir, 'settings.json'), JSON.stringify({ actionTemplates: {} }))
    await inbox.ensureRead('p1')
    expect(searches(gh)).toHaveLength(1)
    expect(inbox.snapshot('p1')).toMatchObject({ enabled: true })
    expect(rowsOf(inbox.snapshot('p1'))).toHaveLength(1)
    // Read and on: the next get waits for the search time as before.
    await inbox.ensureRead('p1')
    expect(searches(gh)).toHaveLength(1)
  })

  it.each(['its switch', 'want of a repository'] as const)('off for %s and on again: not read until its first read ends, never the old read with an empty list (worfy-polish 350)', async (why) => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API])
    const during: PrInboxSnapshot[] = []
    let on = true
    let inbox: PrInbox | undefined = undefined
    const run: PrInboxOptions['run'] = (...args) => {
      during.push(inbox!.snapshot('p1'))
      return gh.run(...args)
    }
    inbox = reader(gh, [p], { run, ...(why === 'its switch' ? { enabled: () => on } : { repos: async () => (on ? [API] : []) }) })
    await inbox.tick()
    expect(inbox.snapshot('p1')).toMatchObject({ enabled: true, readAt: new Date(START).toISOString() })

    on = false
    clock = START + INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(inbox.snapshot('p1')).toMatchObject({ enabled: false, readAt: null, search: null })

    on = true
    // The switch is known at once; a repository only at the next look.
    expect(inbox.snapshot('p1')).toMatchObject({ enabled: why === 'its switch', readAt: null, error: null, search: null })
    during.length = 0
    clock = START + 2 * INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(during.length).toBeGreaterThan(0)
    for (const each of during) expect(each).toMatchObject({ enabled: true, readAt: null })
    expect(inbox.snapshot('p1')).toMatchObject({ enabled: true, readAt: new Date(clock).toISOString(), search: { found: [`${API}#1`] } })
  })

  it('an error from before the switch went off is not told once it is on again (worfy-polish 350)', async () => {
    const gh = world([stubPull(API, 1)])
    let on = true
    const inbox = reader(gh, [project('p1', [API])], { enabled: () => on, run: () => Promise.reject(new Error('gh failed')) })
    await inbox.tick()
    expect(inbox.snapshot('p1').error).toContain('gh failed')
    on = false
    await inbox.tick()
    on = true
    expect(inbox.snapshot('p1')).toMatchObject({ enabled: true, readAt: null, error: null })
  })

  it('a Project off for want of a repository on GitHub is not looked at again by prInbox.get before its time', async () => {
    const gh = world([stubPull(API, 1)])
    let looks = 0
    const local = project('local', [])
    const inbox = reader(gh, [local], { repos: async () => (looks++, []) })
    await inbox.ensureRead('local')
    await inbox.ensureRead('local')
    expect(looks).toBe(1)
    clock = START + INBOX_SEARCH_INTERVAL_MS
    await inbox.ensureRead('local')
    expect(looks).toBe(2)
    expect(gh.calls()).toEqual([])
  })

  it('a Project without a repository on GitHub is off', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('local', [])])
    await inbox.tick()
    expect(gh.calls()).toEqual([])
    expect(inbox.snapshot('local').enabled).toBe(false)
  })
})

describe('only reads', () => {
  it('over many reads, refreshes and marks the stand-in logs no write: no --method but GET, no mutation', async () => {
    const gh = world([stubPull(API, 1), stubPull(WEB, 2, { author: ANA, requested: [ME] })])
    const p = project('p1', [API, WEB])
    const inbox = reader(gh, [p])
    for (let cycle = 0; cycle < 6; cycle++) {
      gh.set([stubPull(API, 1, { updatedAt: new Date(START + cycle * MINUTE).toISOString() }), stubPull(WEB, 2, { author: ANA, requested: [ME] })])
      clock = START + cycle * INBOX_SEARCH_INTERVAL_MS
      await inbox.tick()
      await inbox.refresh(WEB, 2)
      inbox.markSeen('p1', API, 1)
    }
    const calls = gh.calls()
    expect(searches(gh)).toHaveLength(6)
    for (const args of calls) {
      const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : args.includes('-X') ? args[args.indexOf('-X') + 1] : 'GET'
      expect(method?.toUpperCase(), args.join(' ')).toBe('GET')
      expect(args.some((arg) => /\bmutation\b/u.test(arg)), args.join(' ')).toBe(false)
      // Only the token of the account and GraphQL reads.
      expect(args[0] === 'api' ? args[1] : `${args[0]} ${args[1]}`).toMatch(/^(graphql|auth token)$/u)
    }
  })
})

describe('pr-inbox.json', () => {
  it('after a read and a mark holds only ids, a sha and a time — not one body', async () => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API])
    const inbox = reader(gh, [p])
    await inbox.tick()
    const row = () => inbox.snapshot('p1').groups.flatMap((group) => group.rows)[0]!
    expect(row().newSinceSeen).toBe(2)
    // Reading writes nothing: the file appears with the first mark.
    expect(existsSync(join(p.dataDir, PR_INBOX_FILE))).toBe(false)

    clock += MINUTE
    const after = inbox.markSeen('p1', API, 1)
    expect(after.groups.flatMap((group) => group.rows)[0]!.newSinceSeen).toBe(0)
    const text = readFileSync(join(p.dataDir, PR_INBOX_FILE), 'utf8')
    expect(text).not.toContain('body')
    expect(text).not.toContain(COLLEAGUE_WORDS)
    expect(JSON.parse(text)).toEqual({ pulls: { [`${API}#1`]: { seenAt: new Date(START + MINUTE).toISOString(), seenHeadOid: 'sha-1', lastSeenCommentId: 'C12' } } })
    expect(() => inbox.markSeen('p1', API, 99)).toThrow(/not in the PR inbox/u)
  })
})

/** Every file under `dir` with a hash of its content. */
function treeOf(dir: string): Record<string, string> {
  const tree: Record<string, string> = {}
  const walk = (folder: string, prefix: string) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name)
      if (statSync(path).isDirectory()) walk(path, `${prefix}${name}/`)
      else tree[`${prefix}${name}`] = createHash('sha256').update(readFileSync(path)).digest('hex')
    }
  }
  walk(dir, '')
  return tree
}

describe('ADR-0005', () => {
  it('writes nothing into the repositories of the Project or the Claude home; only pr-inbox.json in its data folder', async () => {
    const base = tempDir()
    const claudeHome = join(base, 'home', '.claude')
    mkdirSync(claudeHome, { recursive: true })
    writeFileSync(join(claudeHome, 'settings.json'), '{}')
    vi.stubEnv('HOME', join(base, 'home'))
    const repos = [join(base, 'project', 'api'), join(base, 'project', 'web')]
    for (const [index, repo] of repos.entries()) {
      mkdirSync(repo, { recursive: true })
      execFileSync('git', ['init', '-q'], { cwd: repo })
      execFileSync('git', ['remote', 'add', 'origin', index === 0 ? `https://github.com/${API}.git` : `git@github.com:${WEB}.git`], { cwd: repo })
    }
    // A folder whose remote is not on GitHub is left out.
    const local = join(base, 'project', 'local')
    mkdirSync(local)
    execFileSync('git', ['init', '-q'], { cwd: local })
    expect(await remoteRepos([...repos, local])).toEqual([API, WEB])

    const gh = world([stubPull(API, 1), stubPull(WEB, 2, { author: ANA, requested: [ME] })])
    const dataDir = join(base, 'data')
    mkdirSync(dataDir)
    const p: PrInboxProject = { id: 'p1', root: join(base, 'project'), dataDir }
    const before = { project: treeOf(join(base, 'project')), home: treeOf(claudeHome) }
    const inbox = new PrInbox({ run: gh.run, projects: () => [p], enabled: (each) => prInboxSetting(each.dataDir), account: async () => ME, repos: () => remoteRepos(repos), now: () => clock, retryWaitMs: 0 })
    for (let cycle = 0; cycle < 3; cycle++) {
      clock = START + cycle * INBOX_SEARCH_INTERVAL_MS
      await inbox.tick()
      inbox.markSeen('p1', WEB, 2)
    }
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([`${API}#1`, `${WEB}#2`])
    expect({ project: treeOf(join(base, 'project')), home: treeOf(claudeHome) }).toEqual(before)
    expect(readdirSync(dataDir)).toEqual([PR_INBOX_FILE])
  })
})

// worfy-polish 125: opening the Pull requests view reads the Project at once, not at the timer's next look — at most
// once per 30 seconds, never during a rate-limit pause or the backoff after a failed read, never for a Project that is
// off; the timer's next search then comes 5 minutes after that read.
describe('the read on opening the view (worfy-polish 125)', () => {
  const SECOND = 1_000

  it('an open reads the Project at once: a PR that appeared since the last search is in the snapshot without waiting for the timer', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    expect(searches(gh)).toHaveLength(1)

    clock = START + 2 * MINUTE
    gh.set([stubPull(API, 1), stubPull(API, 2)])
    await inbox.readOnOpen('p1')
    expect(searches(gh)).toHaveLength(2)
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([`${API}#1`, `${API}#2`])
    expect(inbox.snapshot('p1').readAt).toBe(new Date(START + 2 * MINUTE).toISOString())
  })

  it("the timer's next search comes 5 minutes after the read on opening, not at its old time", async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    clock = START + 2 * MINUTE
    await inbox.readOnOpen('p1')
    expect(inbox.snapshot('p1').nextSearchAt).toBe(new Date(START + 2 * MINUTE + INBOX_SEARCH_INTERVAL_MS).toISOString())

    // The old schedule: 5 minutes after the first read. Nothing then.
    clock = START + INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(searches(gh)).toHaveLength(2)
    clock = START + 2 * MINUTE + INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(searches(gh)).toHaveLength(3)
  })

  it('two opens within 30 seconds give one read; an open 30 seconds after the last read reads again', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    // The tick's read is 10 seconds old: no read.
    clock = START + 10 * SECOND
    await inbox.readOnOpen('p1')
    expect(searches(gh)).toHaveLength(1)

    clock = START + MINUTE
    await inbox.readOnOpen('p1')
    expect(searches(gh)).toHaveLength(2)
    clock = START + MINUTE + 29 * SECOND
    await inbox.readOnOpen('p1')
    expect(searches(gh)).toHaveLength(2)
    clock = START + MINUTE + 30 * SECOND
    await inbox.readOnOpen('p1')
    expect(searches(gh)).toHaveLength(3)
  })

  it('two opens at once give one read, and the second answers only once that read has ended', async () => {
    const gh = world([stubPull(API, 1)])
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const run: PrInboxOptions['run'] = async (args, cwd) => {
      await held
      return gh.run(args, cwd)
    }
    const inbox = reader(gh, [project('p1', [API])], { run })
    // The first open's read waits on gh while the second open comes.
    const first = inbox.readOnOpen('p1')
    const second = inbox.readOnOpen('p1').then(() => (inbox.snapshot('p1').readAt === null ? 'before the read ended' : 'after the read'))
    release()
    await first
    expect(await second).toBe('after the read')
    expect(searches(gh)).toHaveLength(1)
    // A third open while that read is under way joins it too.
    clock = START + MINUTE
    const third = inbox.readOnOpen('p1')
    const fourth = inbox.readOnOpen('p1')
    await Promise.all([third, fourth])
    expect(searches(gh)).toHaveLength(2)
  })

  it('an open during a rate-limit pause reads nothing, and the pause still ends at resetAt', async () => {
    const reset = new Date(START + 22 * MINUTE).toISOString()
    const gh = world([stubPull(API, 1)], { rateLimit: { limit: 5000, remaining: 400, resetAt: reset } })
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    const calls = gh.calls().length

    clock = START + 2 * MINUTE
    await inbox.readOnOpen('p1')
    clock = START + 21 * MINUTE
    await inbox.readOnOpen('p1')
    expect(gh.calls()).toHaveLength(calls)
    expect(inbox.snapshot('p1').error).toContain(reset)

    clock = START + 22 * MINUTE
    await inbox.readOnOpen('p1')
    expect(searches(gh)).toHaveLength(2)
  })

  it('after a failed read an open waits for the backoff of the timer, then reads', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    writeFileSync(join(gh.dir, 'fail'), 'gh: Bad credentials (HTTP 401)')
    clock = START + INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(inbox.snapshot('p1').error).toContain('HTTP 401')
    const calls = gh.calls().length

    // The failure doubled the interval to 10 minutes: an open a minute later and one at 9 minutes call nothing.
    clock = START + INBOX_SEARCH_INTERVAL_MS + MINUTE
    await inbox.readOnOpen('p1')
    clock = START + INBOX_SEARCH_INTERVAL_MS + 9 * MINUTE
    await inbox.readOnOpen('p1')
    expect(gh.calls()).toHaveLength(calls)

    rmSync(join(gh.dir, 'fail'))
    clock = START + INBOX_SEARCH_INTERVAL_MS + 2 * INBOX_SEARCH_INTERVAL_MS
    await inbox.readOnOpen('p1')
    expect(gh.calls().length).toBeGreaterThan(calls)
    expect(inbox.snapshot('p1').error).toBeNull()
  })

  // worfy-polish 233: gh got no answer from GitHub (the network after the Mac's sleep, Wi-Fi, VPN). The timer keeps its
  // backoff, but an open reads at once, once per 30 seconds: the network is often back long before the doubled interval.
  it('after a read that could not reach GitHub an open reads at once, not after the backoff; the 30 seconds still hold', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    await inbox.tick()
    writeFileSync(join(gh.dir, 'offline'), '')
    const failedAt = START + INBOX_SEARCH_INTERVAL_MS
    clock = failedAt
    await inbox.tick()
    expect(inbox.snapshot('p1')).toMatchObject({ error: expect.stringContaining('error connecting to api.github.com'), signInFailed: false })
    // The timer's backoff is as before: the interval doubled to 10 minutes.
    expect(inbox.snapshot('p1').nextSearchAt).toBe(new Date(failedAt + 2 * INBOX_SEARCH_INTERVAL_MS).toISOString())
    let calls = gh.calls().length

    // Within 30 seconds of the failed read: nothing.
    clock = failedAt + 29 * SECOND
    await inbox.readOnOpen('p1')
    expect(gh.calls()).toHaveLength(calls)
    // 30 seconds after it, still offline: the open reads, fails again, and the timer backs off further.
    clock = failedAt + 30 * SECOND
    await inbox.readOnOpen('p1')
    expect(gh.calls().length).toBeGreaterThan(calls)
    expect(inbox.snapshot('p1').error).toContain('error connecting to api.github.com')
    calls = gh.calls().length

    // The network is back a minute later: the open reads now, finds the new PR, and the interval is 5 minutes again.
    rmSync(join(gh.dir, 'offline'))
    gh.set([stubPull(API, 1), stubPull(API, 2)])
    clock = failedAt + 90 * SECOND
    await inbox.readOnOpen('p1')
    expect(gh.calls().length).toBeGreaterThan(calls)
    expect(inbox.snapshot('p1')).toMatchObject({ error: null, readAt: new Date(clock).toISOString(), nextSearchAt: new Date(clock + INBOX_SEARCH_INTERVAL_MS).toISOString() })
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([`${API}#1`, `${API}#2`])
  })

  it('a connection error, then an error GitHub answered: the open waits for the backoff again', async () => {
    const gh = world([stubPull(API, 1)])
    let refused: string | null = null
    const run: PrInboxOptions['run'] = async (args, cwd, env) => {
      if (refused !== null && args[0] === 'api') throw new Error(refused)
      return gh.run(args, cwd, env)
    }
    const inbox = reader(gh, [project('p1', [API])], { run })
    await inbox.tick()
    refused = 'error connecting to api.github.com'
    const failedAt = START + INBOX_SEARCH_INTERVAL_MS
    clock = failedAt
    await inbox.tick()
    // GitHub answers now, with an error: the open 30 seconds later reads (no answer before) and fails with it.
    refused = 'HTTP 500: Internal Server Error (https://api.github.com/graphql)'
    clock = failedAt + 30 * SECOND
    await inbox.readOnOpen('p1')
    expect(inbox.snapshot('p1').error).toBe(refused)
    const calls = searches(gh).length

    // That failure was an answer: the next open waits for the backoff, though the one before it was not.
    refused = null
    clock = failedAt + 2 * MINUTE
    await inbox.readOnOpen('p1')
    expect(searches(gh)).toHaveLength(calls)
    expect(inbox.snapshot('p1').error).toBe('HTTP 500: Internal Server Error (https://api.github.com/graphql)')
  })

  it.each([
    ['a refused sign-in', 'HTTP 401: Bad credentials (https://api.github.com/graphql)'],
    ['a rate limit GitHub answered', 'API rate limit exceeded for user ID 1. (HTTP 403)'],
    ['an error GitHub answered', 'HTTP 500: Internal Server Error (https://api.github.com/graphql)'],
  ])('after %s an open still waits for the backoff', async (_, reason) => {
    const gh = world([stubPull(API, 1)])
    let refused: string | null = null
    const run: PrInboxOptions['run'] = async (args, cwd, env) => {
      if (refused !== null && args[0] === 'api') throw new Error(refused)
      return gh.run(args, cwd, env)
    }
    const inbox = reader(gh, [project('p1', [API])], { run })
    await inbox.tick()
    refused = reason
    clock = START + INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(inbox.snapshot('p1').error).toBe(reason)
    const calls = searches(gh).length

    refused = null
    clock = START + INBOX_SEARCH_INTERVAL_MS + MINUTE
    await inbox.readOnOpen('p1')
    expect(searches(gh)).toHaveLength(calls)
    expect(inbox.snapshot('p1').error).toBe(reason)
  })

  it('a Project whose switch is off is not read on opening, from its first look or after a read', async () => {
    const gh = world([stubPull(API, 1)])
    const off = project('off', [API], { actionTemplates: {}, prInbox: false })
    const later = project('later', [API])
    const inbox = reader(gh, [off, later])
    await inbox.readOnOpen('off')
    expect(gh.calls()).toEqual([])
    expect(inbox.snapshot('off').enabled).toBe(false)

    await inbox.readOnOpen('later')
    const calls = gh.calls().length
    expect(calls).toBeGreaterThan(0)
    writeFileSync(join(later.dataDir, 'settings.json'), JSON.stringify({ actionTemplates: {}, prInbox: false }))
    clock = START + MINUTE
    await inbox.readOnOpen('later')
    expect(gh.calls()).toHaveLength(calls)
    expect(inbox.snapshot('later').enabled).toBe(false)
  })
})

// Retry (worfy-polish 622): a person asks again, so neither the 30 seconds nor worfy's own backoff holds the read; a
// pause GitHub gave does.
describe('the read a person asks for again (worfy-polish 622)', () => {
  /** A reader whose gh refuses with `refused`, and its first read, which failed so. */
  async function failed(reason: string) {
    const gh = world([stubPull(API, 1)])
    const state: { refused: string | null } = { refused: reason }
    const run: PrInboxOptions['run'] = async (args, cwd, env) => {
      if (state.refused !== null && args[0] === 'api') throw new Error(state.refused)
      return gh.run(args, cwd, env)
    }
    const inbox = reader(gh, [project('p1', [API])], { run })
    await inbox.ensureRead('p1')
    expect(inbox.snapshot('p1')).toMatchObject({ readAt: null, error: reason })
    return { gh, inbox, state }
  }

  it.each([
    ['a refused sign-in', 'HTTP 401: Bad credentials (https://api.github.com/graphql)'],
    ['an error GitHub answered', 'HTTP 500: Internal Server Error (https://api.github.com/graphql)'],
    ['no answer at all', 'error connecting to api.github.com'],
  ])('reads GitHub at once after %s, a second after the failed read too', async (_, reason) => {
    const { inbox, state } = await failed(reason)
    state.refused = null
    clock = START + 1000
    await inbox.readAgain('p1')
    expect(inbox.snapshot('p1')).toMatchObject({ error: null, readAt: new Date(clock).toISOString() })
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([`${API}#1`])
  })

  it('waits for the next search when GitHub refused for its rate limit: the reason says so', async () => {
    const reason = 'API rate limit exceeded for user ID 1. (HTTP 403)'
    const { gh, inbox, state } = await failed(reason)
    state.refused = null
    clock = START + MINUTE
    await inbox.readAgain('p1')
    expect(searches(gh)).toEqual([])
    expect(inbox.snapshot('p1').error).toBe(reason)
    clock = Date.parse(inbox.snapshot('p1').nextSearchAt!)
    await inbox.readAgain('p1')
    expect(inbox.snapshot('p1').error).toBeNull()
  })

  it("reads nothing during the account's rate-limit pause, nor for a Project whose switch is off", async () => {
    const reset = new Date(START + 22 * MINUTE).toISOString()
    const gh = world([stubPull(API, 1)], { rateLimit: { limit: 5000, remaining: 400, resetAt: reset } })
    const inbox = reader(gh, [project('p1', [API]), project('off', [API], { actionTemplates: {}, prInbox: false })])
    await inbox.ensureRead('p1')
    const calls = gh.calls().length
    clock = START + 21 * MINUTE
    await inbox.readAgain('p1')
    await inbox.readAgain('off')
    expect(gh.calls()).toHaveLength(calls)
    expect(inbox.snapshot('p1').error).toContain(reset)
  })

  it('presses that fail leave the time of the next search and the backoff of the timer as they were', async () => {
    const { gh, inbox, state } = await failed('HTTP 500: Internal Server Error (https://api.github.com/graphql)')
    const next = inbox.snapshot('p1').nextSearchAt
    for (let press = 1; press <= 5; press += 1) {
      clock = START + press * 1000
      await inbox.readAgain('p1')
      expect(inbox.snapshot('p1').nextSearchAt).toBe(next)
    }
    // The timer's own read fails once more: its pause doubles once, not once for each press.
    const first = Date.parse(next!) - START
    clock = Date.parse(next!)
    await inbox.tick()
    expect(Date.parse(inbox.snapshot('p1').nextSearchAt!) - clock).toBe(Math.min(first * 2, 30 * MINUTE))
    // GitHub's own refusal for the rate limit is a pause it gave: that press puts the next search off.
    const later = Date.parse(inbox.snapshot('p1').nextSearchAt!)
    state.refused = 'API rate limit exceeded for user ID 1. (HTTP 403)'
    clock = later - 1000
    await inbox.readAgain('p1')
    expect(Date.parse(inbox.snapshot('p1').nextSearchAt!)).toBeGreaterThan(later)
    expect(searches(gh)).toEqual([])
  })

  it('two at once give one read', async () => {
    const { gh, inbox, state } = await failed('error connecting to api.github.com')
    state.refused = null
    await Promise.all([inbox.readAgain('p1'), inbox.readAgain('p1')])
    expect(searches(gh)).toHaveLength(1)
  })
})

describe('the prInbox IPC handlers', () => {
  it('prInbox.get answers the snapshot in the contract and reads a Project never read; markSeen answers the new one', async () => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API])
    const changed: string[] = []
    const inbox = reader(gh, [p], { onChange: (id) => void changed.push(id) })
    const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
    await registerIpc(ipc, { modules: { './pr-inbox.ts': async () => prInboxHandlers(() => inbox) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
    const call = async (channel: string, input: unknown) => (await handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)!({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<PrInboxSnapshot>

    const got = await call('prInbox.get', { projectId: 'p1' })
    expect(got.ok).toBe(true)
    if (!got.ok) return
    expect(prInboxSnapshotSchema.parse(got.value)).toMatchObject({ projectId: 'p1', enabled: true, viewer: ME, notice: null })
    expect(got.value.groups.map((group) => group.group)).toEqual(['needs-review', 'needs-answer', 'needs-fix', 'ready', 'waiting'])
    expect(searches(gh)).toHaveLength(1)
    // A second get answers the snapshot without a new read.
    await call('prInbox.get', { projectId: 'p1' })
    expect(searches(gh)).toHaveLength(1)
    expect(changed).toEqual(['p1'])

    const seen = await call('prInbox.markSeen', { projectId: 'p1', repo: API, number: 1 })
    expect(seen.ok && seen.value.groups.flatMap((group) => group.rows)[0]!.newSinceSeen).toBe(0)
    expect(changed).toEqual(['p1', 'p1'])
    const unknown = await call('prInbox.markSeen', { projectId: 'p1', repo: API, number: 7 })
    expect(unknown.ok).toBe(false)
  })

  it('prInbox.get with `opened` reads a Project read before at once, by the rules of the read on opening (worfy-polish 125)', async () => {
    const gh = world([stubPull(API, 1)])
    const inbox = reader(gh, [project('p1', [API])])
    const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
    await registerIpc(ipc, { modules: { './pr-inbox.ts': async () => prInboxHandlers(() => inbox) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
    const call = async (input: unknown) => (await handlers.get(`${IPC_CHANNEL_PREFIX}prInbox.get`)!({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<PrInboxSnapshot>

    await call({ projectId: 'p1' })
    expect(searches(gh)).toHaveLength(1)
    clock = START + MINUTE
    gh.set([stubPull(API, 1), stubPull(API, 2)])
    // A plain get answers what was read; the view's open reads first.
    const plain = await call({ projectId: 'p1' })
    expect(plain.ok && rowsOf(plain.value)).toEqual([`${API}#1`])
    const opened = await call({ projectId: 'p1', opened: true })
    expect(searches(gh)).toHaveLength(2)
    expect(opened.ok && rowsOf(opened.value)).toEqual([`${API}#1`, `${API}#2`])
    // Again within 30 seconds: the snapshot, no read.
    await call({ projectId: 'p1', opened: true })
    expect(searches(gh)).toHaveLength(2)
    // Retry: a read all the same (worfy-polish 622).
    // `opened` beside `again` is for a Machine that does not know `again`.
    await call({ projectId: 'p1', opened: true, again: true })
    expect(searches(gh)).toHaveLength(3)
  })
})

// worfy-auth-check ticket 07: a sign-in GitHub refused goes to Health check (src/main/github/github-health.ts) — the
// Project's GitHub access row is out of `ok` at once, the snapshot's error is that row's reason and the view links
// Health check; the next read that answers takes the row back. A known token the stand-in prints reaches no row, no
// log and no error.
describe('Health check (worfy-auth-check ticket 07)', () => {
  /** A token in the shape GitHub gives one, which the stand-in prints with its refusal. */
  const KNOWN_TOKEN = `ghp_${'K7'.repeat(18)}`

  function healthOf(reports: HealthReports, p: TestProject): GithubHealth {
    return githubHealth({ feature: 'PR inbox', reports, project: (root) => (root === p.root ? { id: p.id, name: 'Shop' } : undefined) })
  }

  it('a 401 puts the GitHub access row out of ok with the row reason in the snapshot; the next good read reports ok', async () => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API])
    const reports = new HealthReports(() => clock)
    const failure = vi.spyOn(reports, 'reportFailure')
    const ok = vi.spyOn(reports, 'reportOk')
    // The re-check of ticket 05 names whose token gh took: that reason replaces gh's words in the PR inbox.
    let recheck: Check | null = null
    reports.registerRecheck('github-access', async (asked) => {
      recheck = { id: 'github-access', group: 'Projects', title: 'GitHub access', project: asked!, status: 'fail', severity: 'critical', detail: 'GH_TOKEN from the environment does not work (HTTP 401)', hint: 'Remove the variable', command: null, actions: [], opensFirstRun: false }
      return recheck
    })
    const inbox = reader(gh, [p], { health: healthOf(reports, p) })
    await inbox.tick()
    expect(inbox.snapshot('p1')).toMatchObject({ error: null, signInFailed: false })
    expect(failure).not.toHaveBeenCalled()
    // A good read with no failure before it leaves the row alone.
    expect(ok).not.toHaveBeenCalled()

    writeFileSync(join(gh.dir, 'fail'), `gh: Bad credentials (HTTP 401) ${KNOWN_TOKEN}`)
    clock += INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(failure).toHaveBeenCalledTimes(1)
    expect(failure.mock.calls[0]![0]).toBe('github-access')
    expect(failure.mock.calls[0]![1]).toEqual({ id: 'p1', name: 'Shop' })
    expect(failure.mock.calls[0]![2]).toContain('PR inbox')
    expect(failure.mock.calls[0]![2]).toContain('Bad credentials (HTTP 401)')
    await vi.waitFor(() => expect(recheck).not.toBeNull())
    const snapshot = prInboxSnapshotSchema.parse(inbox.snapshot('p1'))
    expect(snapshot).toMatchObject({ signInFailed: true, error: 'GH_TOKEN from the environment does not work (HTTP 401)' })
    expect(reports.current()!.checks.find((check) => check.id === 'github-access')).toMatchObject({ status: 'fail', project: { id: 'p1' } })

    // The same failure again is not reported again: no second re-check for a view that asks every few seconds.
    clock += 2 * INBOX_SEARCH_INTERVAL_MS
    await inbox.tick()
    expect(failure).toHaveBeenCalledTimes(1)

    rmSync(join(gh.dir, 'fail'))
    clock += INBOX_MAX_INTERVAL_MS
    await inbox.tick()
    expect(ok).toHaveBeenCalledTimes(1)
    expect(ok).toHaveBeenCalledWith('github-access', { id: 'p1', name: 'Shop' })
    expect(inbox.snapshot('p1')).toMatchObject({ error: null, signInFailed: false })
    expect(reports.current()!.checks.find((check) => check.id === 'github-access')).toMatchObject({ status: 'ok' })
  })

  it('no network is not the sign-in: no report, no link', async () => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API])
    const reports = new HealthReports(() => clock)
    const failure = vi.spyOn(reports, 'reportFailure')
    const inbox = reader(gh, [p], { health: healthOf(reports, p) })
    // `auth token` is local and still answers: only the call to GitHub fails, as gh does without a network.
    writeFileSync(join(gh.dir, 'offline'), '')
    await inbox.tick()
    expect(inbox.snapshot('p1')).toMatchObject({ signInFailed: false, error: expect.stringContaining('api.github.com') })
    expect(failure).not.toHaveBeenCalled()
  })

  it('no gh login for the account is a sign-in failure too', async () => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API])
    const reports = new HealthReports(() => clock)
    const failure = vi.spyOn(reports, 'reportFailure')
    const inbox = reader(gh, [p], { health: healthOf(reports, p), account: async () => 'dev-nobody' })
    await inbox.tick()
    expect(inbox.snapshot('p1').signInFailed).toBe(true)
    expect(failure).toHaveBeenCalledTimes(1)
    expect(failure.mock.calls[0]![2]).toContain('no gh login for dev-nobody')
  })

  it.each(['gh not found (gh)', 'gh gave no answer in 30 s'])('%s while the account gives its token: the last read failed, not the sign-in (worfy-polish 436)', async (reason) => {
    const gh = world([stubPull(API, 1)])
    const p = project('p1', [API])
    const reports = new HealthReports(() => clock)
    const failure = vi.spyOn(reports, 'reportFailure')
    const inbox = reader(gh, [p], { health: healthOf(reports, p), run: (args, ...rest) => (args[1] === 'token' ? Promise.reject(new Error(reason)) : gh.run(args, ...rest)) })
    await inbox.tick()
    expect(inbox.snapshot('p1')).toMatchObject({ signInFailed: false, error: `gh auth token -u ${ME} failed: ${reason}` })
    expect(failure).not.toHaveBeenCalled()
  })

  it('no row, no log and no error carries the token the stand-in printed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const gh = world([stubPull(API, 1)])
      const p = project('p1', [API])
      const reports = new HealthReports(() => clock)
      const sent: string[] = []
      reports.subscribe((report) => void sent.push(JSON.stringify(report)))
      const inbox = reader(gh, [p], { health: healthOf(reports, p) })
      writeFileSync(join(gh.dir, 'fail'), `gh: Bad credentials (HTTP 401) ${KNOWN_TOKEN}\n${KNOWN_TOKEN}`)
      await inbox.tick()
      const everything = [JSON.stringify(inbox.snapshot('p1')), JSON.stringify(reports.current()), ...sent, ...warn.mock.calls.flat().map(String), ...error.mock.calls.flat().map(String)].join('\n')
      expect(everything).toContain('Bad credentials')
      expect(everything).not.toContain(KNOWN_TOKEN)
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it('a Project without github.account: its reason goes to the log once per Project, until it changes', async () => {
    const lines: string[] = []
    const reasons: Record<string, string | null> = { '/p/a': 'the github.account field is not set', '/p/b': 'the github.account field is not set' }
    const account = accountOncePerProject(async (root) => ({ account: null, reason: reasons[root] ?? null }), (line) => void lines.push(line))
    for (let i = 0; i < 5; i++) {
      expect(await account('/p/a')).toBeNull()
      await account('/p/b')
    }
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('/p/a')
    expect(lines[0]).toContain('github.account field is not set')
    expect(lines[1]).toContain('/p/b')
    reasons['/p/a'] = 'the Profile could not be read'
    await account('/p/a')
    await account('/p/a')
    expect(lines).toHaveLength(3)
  })
})

// The Profile names an account, and bin/profile does not answer once (worfy-polish 429): the read failed. gh signed in
// as another login, which has PRs of its own there, never takes the account's place.
describe('the Profile of the Project could not be read', () => {
  const OWN = 'dev-personal'
  const ANSWER = { me: { code: 0, stdout: `${ME}\n`, stderr: '' }, own: { code: 0, stdout: `${OWN}\n`, stderr: '' }, timeout: { code: null, stdout: '', stderr: '' } } satisfies Record<string, ProfileRun>

  /** bin/profile answers `profile.answer`; gh with the token of ME finds API#7, with any other sign-in API#8. */
  function setup(answer: ProfileRun, registry = true) {
    const config = join(tempDir(), 'config.json')
    if (registry) writeFileSync(config, '{}')
    const mine = world([stubPull(API, 7, { author: ANA, requested: [ME] })])
    const own = ghWorld(join(tempDir(), 'gh-own'), { accounts: [{ login: OWN, token: 'tok-own' }] })
    writeFileSync(join(own.dir, 'graphql.json'), JSON.stringify({ viewer: OWN, pulls: [stubPull(API, 8, { author: ANA, requested: [OWN], reviewRequested: true })] }))
    const profile = { answer }
    const logged: string[] = []
    const account = accountOncePerProject((root) => readGithubAccount({ root, claudeHome: '/nowhere', env: { CLAUDE_GATE_CONFIG: config }, log: () => undefined, run: async () => profile.answer }), (line) => void logged.push(line))
    const run: PrInboxOptions['run'] = (args, cwd, env) => (args.includes(ME) || env?.GH_TOKEN === 'tok-me' ? mine : own).run(args, cwd, env)
    const inbox = reader(mine, [project('p1', [API])], { account, run })
    const tick = async (): Promise<PrInboxSnapshot> => {
      await inbox.tick()
      clock += INBOX_SEARCH_INTERVAL_MS
      return inbox.snapshot('p1')
    }
    return { profile, inbox, tick, mine, own, logged }
  }

  it('keeps the rows and the account and says why, twice in a row too; gh is not asked, and the next search comes in time', async () => {
    const { profile, tick, mine, own, logged } = setup(ANSWER.me)
    const before = await tick()
    expect(before).toMatchObject({ viewer: ME, error: null })
    expect(rowsOf(before)).toEqual([`${API}#7`])
    const calls = mine.calls().length
    profile.answer = ANSWER.timeout
    for (const time of ['first', 'second']) {
      const during = await tick()
      expect(during).toMatchObject({ viewer: ME, readAt: before.readAt, signInFailed: false, error: "the Project's GitHub account could not be read from its Profile: the profile script did not answer within 15 s" })
      expect(rowsOf(during), time).toEqual([`${API}#7`])
      // The clock stands where the next tick looks.
      expect(Date.parse(during.nextSearchAt!)).toBe(clock)
    }
    expect([mine.calls().length, own.calls().length]).toEqual([calls, 0])
    // The log line about gh's own account would be untrue here.
    expect(logged).toEqual([])
    profile.answer = ANSWER.me
    expect(await tick()).toMatchObject({ viewer: ME, error: null })
    expect(own.calls()).toEqual([])
  })

  it.each<[string, ProfileRun, string]>([
    ['a script that failed', { code: 1, stdout: '', stderr: 'registry.json is broken\n' }, 'exit code 1: registry.json is broken'],
    ['a script that crashed', { code: null, signal: 'SIGSEGV', stdout: '', stderr: '' }, 'ended by the signal SIGSEGV'],
  ])('%s is the same failed read', async (_name, answer, why) => {
    const { profile, tick, own } = setup(ANSWER.me)
    await tick()
    profile.answer = answer
    const during = await tick()
    expect(during.error).toContain(why)
    expect(rowsOf(during)).toEqual([`${API}#7`])
    expect(own.calls()).toEqual([])
  })

  it('as the first read: no rows, the reason, and no read of one PR as another account either', async () => {
    const { profile, inbox, tick, own } = setup(ANSWER.timeout)
    const first = await tick()
    expect(first).toMatchObject({ enabled: true, readAt: null })
    expect(first.error).toContain('did not answer within 15 s')
    await inbox.refresh(API, 8)
    expect(rowsOf(inbox.snapshot('p1'))).toEqual([])
    expect(own.calls()).toEqual([])
    profile.answer = ANSWER.me
    expect(rowsOf(await tick())).toEqual([`${API}#7`])
  })

  it.each<[string, ProfileRun, boolean?]>([
    ['a Profile without the field', { code: 4, stdout: '', stderr: 'no such field\n' }],
    ['a field that is null', { code: 0, stdout: 'null\n', stderr: '' }],
    ['an empty field', { code: 0, stdout: '\n', stderr: '' }],
    ['a Project without a Profile', { code: 3, stdout: '', stderr: 'not registered\n' }],
    ['a Harness without a registry yet', { code: 1, stdout: '', stderr: 'gate-resolve: registry cannot be read: ENOENT\n' }, false],
  ])("%s reads with gh's own account, as before, and says so in the log once", async (_name, answer, registry = true) => {
    const { tick, logged } = setup(answer, registry)
    await tick()
    const read = await tick()
    expect(read).toMatchObject({ viewer: OWN, error: null })
    expect(rowsOf(read)).toEqual([`${API}#8`])
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain("reads with gh's own account")
  })

  it('an account the person changed in the Profile takes the place of the old one, after a failed read too', async () => {
    const { profile, tick } = setup(ANSWER.me)
    await tick()
    profile.answer = ANSWER.timeout
    await tick()
    profile.answer = ANSWER.own
    const after = await tick()
    expect(after).toMatchObject({ viewer: OWN, error: null })
    expect(rowsOf(after)).toEqual([`${API}#8`])
  })
})

// The app's one reader (sharedPrInbox of src/main/ipc/pr-inbox.ts, mutation-2026-12-13-r5 ticket 04): the folders of
// a Project's repositories come from its layout, or are its root for a Project of one repository; after each change of
// Health check's report only the Projects whose read failed at the sign-in get `prInbox.changed`. The module is loaded
// afresh for each test, with the Project store, the layouts and the broadcast to windows replaced.
describe('what a Ticket may call a repository of the Project (worfy-polish ticket 599)', () => {
  const remotesOf = (remotes: Record<string, string[]>) => async (folder: string) => remotes[folder] ?? []
  const repo = (name: string) => ({ name, path: `/p/${name}` })
  const layoutOf = (...names: string[]) => ({ root: '/p', repos: names.map(repo), failed: false }) as unknown as ProjectLayout

  it('its name of the layout and its name on GitHub, unless that one is the name of another here', async () => {
    const names = async (layout: ProjectLayout, remotes: Record<string, string[]>) => Object.fromEntries(await reposInProject(layout, remotesOf(remotes)))
    expect(await names(layoutOf('core', 'web'), { '/p/core': ['Demo/Shared-Lib'], '/p/web': ['demo/web'] })).toEqual({ 'demo/shared-lib': { names: ['core', 'Shared-Lib'] }, 'demo/web': { names: ['web'] } })
    // `lib` is the folder of one and the name on GitHub of the other: the layout decides.
    expect(await names(layoutOf('lib', 'core'), { '/p/lib': ['demo/shared'], '/p/core': ['demo/lib'] })).toEqual({ 'demo/shared': { names: ['lib', 'shared'] }, 'demo/lib': { names: ['core'] } })
    // The same with `lib` on another server, or with no remote at all.
    expect(await names(layoutOf('Lib', 'core'), { '/p/core': ['demo/lib'] })).toEqual({ 'demo/lib': { names: ['core'] } })
    // Two repositories of one name on GitHub: it is neither's.
    expect(await names(layoutOf('a', 'b'), { '/p/a': ['one/lib'], '/p/b': ['two/lib'] })).toEqual({ 'one/lib': { names: ['a'] }, 'two/lib': { names: ['b'] } })
    // Two folders of one repository.
    expect(await names(layoutOf('a', 'b'), { '/p/a': ['one/lib'], '/p/b': ['one/lib'] })).toEqual({ 'one/lib': { names: ['a', 'b', 'lib'] } })
  })

  it('a Project of one repository says so; a layout that did not read says nothing', async () => {
    expect([...(await reposInProject(layoutOf(), remotesOf({ '/p': ['demo/web'] })))]).toEqual([['demo/web', { only: true }]])
    expect([...(await reposInProject(layoutOf('app'), remotesOf({ '/p/app': ['demo/web'] })))]).toEqual([['demo/web', { only: true, names: ['app', 'web'] }]])
    expect((await reposInProject({ ...layoutOf(), failed: true }, remotesOf({ '/p': ['demo/web'] }))).size).toBe(0)
  })

  it('for a reader of the root alone the Repo: line of a Project of one repository says nothing; of several it does', () => {
    const tickets = [{ repo: 'app', pr: 41 }, { repos: ['app'], prs: [{ repo: 'other', number: 42 }] }] as PrLines[]
    const named = (layout: ProjectLayout) => [41, 42].map((number) => ticketNaming({ repo: 'demo/web', number }, ticketsAtRoot(tickets, layout)) !== undefined)
    expect(named(layoutOf())).toEqual([true, false])
    expect(named(layoutOf('app'))).toEqual([true, false])
    expect(named(layoutOf('app', 'web'))).toEqual([false, false])
    expect(named({ ...layoutOf(), failed: true })).toEqual([false, false])
  })

  it('a row of the inbox carries it; without it the row is as before', async () => {
    const gh = world([stubPull(API, 41)])
    const rowsOf = async (over: Partial<PrInboxOptions>) => {
      const inbox = reader(gh, [project('p1', [API])], over)
      await inbox.tick()
      return inbox.snapshot('p1').groups.flatMap(({ rows }) => rows)
    }
    expect((await rowsOf({ inProject: async () => new Map([[API.toLowerCase(), { names: ['core'] }]]) })).map((row) => row.inProject)).toEqual([{ names: ['core'] }])
    expect((await rowsOf({}))[0]).not.toHaveProperty('inProject')
    expect((await rowsOf({ inProject: () => Promise.reject(new Error('git failed')) }))[0]).not.toHaveProperty('inProject')
  })
})

describe("the app's reader (mutation-2026-12-13-r5 ticket 04)", () => {
  interface AppProject {
    id: string
    path: string
    dataDir: string
    /** The layout's repositories; empty: the Harness names none, a Project of one repository. */
    repos: string[]
  }

  const sent: { channel: string; payload: unknown }[] = []

  afterEach(() => {
    sent.length = 0
    vi.doUnmock('../../src/main/projects/store')
    vi.doUnmock('../../src/main/workflow/folder')
    vi.doUnmock('../../src/main/broadcast')
    vi.resetModules()
  })

  /** A folder with a git repository whose origin is `slug` on GitHub; nothing is fetched. */
  function gitFolder(path: string, slug: string): string {
    mkdirSync(path, { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: path })
    execFileSync('git', ['remote', 'add', 'origin', `https://github.com/${slug}.git`], { cwd: path })
    return path
  }

  async function appModule(projects: AppProject[]) {
    vi.resetModules()
    vi.doMock('../../src/main/projects/store', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/projects/store')>()),
      projectStore: () => ({
        list: () => projects.map(({ id, path }) => ({ id, path })),
        dataDir: (id: string) => projects.find((each) => each.id === id)!.dataDir,
        get: (id: string) => projects.find((each) => each.id === id)!,
      }),
    }))
    vi.doMock('../../src/main/workflow/folder', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/workflow/folder')>()),
      projectLayouts: () => ({
        get: async (root: string) => ({ root, repos: projects.find((each) => each.path === root)!.repos.map((path) => ({ name: path, path })) }),
      }),
    }))
    vi.doMock('../../src/main/broadcast', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/main/broadcast')>()),
      toEveryWindow: (send: (client: { send: (channel: string, payload: unknown) => void }) => void) => send({ send: (channel, payload) => void sent.push({ channel, payload }) }),
    }))
    const inbox = await import('../../src/main/ipc/pr-inbox')
    const health = await import('../../src/main/first-run/health-reports')
    return { sharedPrInbox: inbox.sharedPrInbox, healthReports: health.healthReports }
  }

  /** What the reader reads as the Project's repositories: the `repos` it was built with, called as each read calls it. */
  function reposOf(reader: PrInbox, root: string): Promise<readonly string[]> {
    return (reader as unknown as { options: PrInboxOptions }).options.repos(root)
  }

  it('a Project of one repository reads its root; a Project over several reads the repositories of its layout', async () => {
    const base = tempDir()
    const single: AppProject = { id: 'p1', path: gitFolder(join(base, 'single'), API), dataDir: tempDir(), repos: [] }
    const several: AppProject = {
      id: 'p2',
      // The root of a Project over several repositories is a repository too here: only the layout's are read.
      path: gitFolder(join(base, 'several'), OTHER),
      dataDir: tempDir(),
      repos: [gitFolder(join(base, 'several', 'api'), API), gitFolder(join(base, 'several', 'web'), WEB)],
    }
    const app = await appModule([single, several])
    const reader = app.sharedPrInbox()
    expect(await reposOf(reader, single.path)).toEqual([API])
    expect(await reposOf(reader, several.path)).toEqual([API, WEB])
  })

  // worfy-polish ticket 599: a `Repo:` line has the name of the layout, which need not be the one on GitHub.
  it('knows what a Ticket calls each repository of the Project', async () => {
    const base = tempDir()
    const single: AppProject = { id: 'p1', path: gitFolder(join(base, 'single'), API), dataDir: tempDir(), repos: [] }
    const several: AppProject = { id: 'p2', path: join(base, 'several'), dataDir: tempDir(), repos: [gitFolder(join(base, 'several', 'one'), API), gitFolder(join(base, 'several', 'two'), WEB)] }
    const app = await appModule([single, several])
    const { inProject } = (app.sharedPrInbox() as unknown as { options: PrInboxOptions }).options
    expect([...(await inProject!(single.path))]).toEqual([[API, { only: true }]])
    expect([...(await inProject!(several.path))]).toEqual([
      [API, { names: [several.repos[0], 'api'] }],
      [WEB, { names: [several.repos[1], 'web'] }],
    ])
  })

  it("a change of Health check's report reaches only the Projects whose read failed at the sign-in", async () => {
    const failed: AppProject = { id: 'p1', path: tempDir(), dataDir: tempDir(), repos: [] }
    const fine: AppProject = { id: 'p2', path: tempDir(), dataDir: tempDir(), repos: [] }
    const app = await appModule([failed, fine])
    const reader = app.sharedPrInbox()
    const snapshot = reader.snapshot.bind(reader)
    vi.spyOn(reader, 'snapshot').mockImplementation((projectId) => ({ ...snapshot(projectId), signInFailed: projectId === failed.id }))
    expect(sent).toEqual([])

    app.healthReports().setChecks({ checks: [], checkedAt: new Date(START).toISOString() }, app.healthReports().begin())
    expect(sent).toEqual([{ channel: `${IPC_CHANNEL_PREFIX}prInbox.changed`, payload: { projectId: 'p1' } }])
  })
})

// mutation-2026-12-13-r10 ticket 06: the row of a PR counts only the others' new comments and only the open threads,
// and the inbox reads only repositories whose origin is on github.com.
describe('row counts and the repositories read', () => {
  const SEEN_AT = '2026-11-10T08:00:00Z'
  const note = (id: string, author: string, createdAt: string) => ({ id, databaseId: null, author, body: 'looks fine', createdAt, url: `https://github.com/${API}/pull/7#${id}` })
  const thread = (id: string, isResolved: boolean) => ({ id, isResolved, isOutdated: false, path: 'src/a.ts', line: 3, viewerCanReply: true, comments: [] })

  function readPull(extra: Partial<ReadPull> = {}): ReadPull {
    return {
      repo: API,
      number: 7,
      title: 'Change 7',
      url: `https://github.com/${API}/pull/7`,
      state: 'OPEN',
      isDraft: false,
      author: ANA,
      headRefName: 'feature/7',
      headRefOid: 'sha-7',
      createdAt: '2026-11-09T08:00:00Z',
      updatedAt: '2026-11-10T09:00:00Z',
      reviewDecision: null,
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN',
      additions: 1,
      deletions: 0,
      ci: null,
      reviewRequests: [],
      reviews: [],
      threads: [],
      comments: [],
      ...extra,
    }
  }

  it("does not count the viewer's own comment after the last look as new; a colleague's one counts", () => {
    const mine = readPull({ comments: [note('C1', ME, '2026-11-10T08:30:00Z')] })
    const theirs = readPull({ comments: [note('C1', ANA, '2026-11-10T08:30:00Z')] })
    expect(rowOf(mine, false, ME, SEEN_AT).newSinceSeen).toBe(0)
    expect(rowOf(theirs, false, ME, SEEN_AT).newSinceSeen).toBe(1)
  })

  it('counts only the open threads as unresolved', () => {
    const pull = readPull({ threads: [thread('T1', true), thread('T2', false)] })
    expect(rowOf(pull, false, null, null).unresolvedThreads).toBe(1)
  })

  it('leaves out a folder whose origin is on another host than github.com', async () => {
    const gitWith =
      (url: string): GitRunner =>
      async (_cwd, args) =>
        args.join(' ') === 'remote get-url origin' ? { code: 0, stdout: `${url}\n` } : { code: 1, stdout: '' }
    expect(await remoteRepos(['/a'], gitWith('https://gitlab.com/o/r.git'))).toEqual([])
    expect(await remoteRepos(['/a'], gitWith('https://github.com/o/r.git'))).toEqual(['o/r'])
  })
})
