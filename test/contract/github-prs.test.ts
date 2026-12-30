import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GateReader, type Worktree } from '../../src/main/gate/state'
import { isSignInFailure } from '../../src/main/github/github-health'
import { accountAuth, checksOf, ciOf, ghRunner, MARK_CONTEXTS, narrowOf, narrowRoundsOf, parsePrList, PrTracker, tokenVariable, type GhRunner } from '../../src/main/github/prs'
import { appPrOptions, appPrTracker, checksHandlers, type ChecksScope } from '../../src/main/ipc/checks'
import { fullLayout, type ProjectLayout } from '../../src/main/workflow/folder'
import { appUrlMatcher, registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { pullOfTicket, worktreeOfTicket, type ChecksSnapshot } from '../../src/shared/ipc/checks'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { APP_URL, INDEX_HTML } from '../app-url'
import { NODE_DIR, scriptsEnv } from '../harness-node'
import { ghWorld, STUB_COMMAND } from './gh-world'
import { scriptNode } from '../script-node'

// Pull requests and CI from `gh` (ticket 17), against the stub of test/fixtures/gh (STUB_COMMAND):
// it records its arguments and answers from a prs.json. Nothing here reaches GitHub.

// A token the developer's shell exports (`export GH_TOKEN=$(gh auth token …)`) must reach no gh stub:
// the account stub records GH_TOKEN, and a failed assertion would print a real token into the log.
// gh also reads the enterprise variables, so they go too.
beforeEach(() => {
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) vi.stubEnv(name, undefined)
})

const temps: string[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'worfy-gh-')))
  temps.push(dir)
  return dir
}

/**
 * The Projects of the tests that are not about which roots `checks.get` takes: every temporary
 * folder, its `project` folder (accountWorld) and `/r`, each a Full-mode Project of one repository.
 */
const anyProject = (): { path: string }[] => [...temps, ...temps.map((dir) => join(dir, 'project')), '/r'].map((path) => ({ path }))
const fullScope: ChecksScope = { layout: async (root) => fullLayout(root), model: async () => null }

interface GhPull {
  number: number
  headRefName: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  url: string
  statusCheckRollup: unknown[]
  comments: { body: string; createdAt?: string; author?: { login: string } }[]
  headRefOid?: string
  reviewDecision?: string
  mergeCommit?: { oid: string }
  mergedAt?: string
  baseRefName?: string
  isCrossRepository?: boolean
  headRepositoryOwner?: { login: string } | null
}

/** The fields every `gh pr list` of worfy asks for: those of the badges, then those of the Stage (ADR-0067). */
const JSON_FIELDS = 'number,headRefName,state,url,statusCheckRollup,comments,headRefOid,reviewDecision,mergeCommit,mergedAt,baseRefName,isCrossRepository,headRepositoryOwner'

/** What the tracker adds for the Stage to a PR whose gh answer has none of those fields. */
const NO_STAGE_FIELDS = { headSha: null, reviewDecision: null, mergeCommit: null, mergedAt: null, baseBranch: null, checks: [], markStatuses: [] }

const pull = (number: number, headRefName: string, extra: Partial<GhPull> = {}): GhPull => ({
  number,
  headRefName,
  state: 'OPEN',
  url: `https://github.com/o/r/pull/${number}`,
  statusCheckRollup: [],
  comments: [],
  ...extra,
})

/** A stub gh over these PRs; `calls()` are the argument lists it was run with. */
async function stubGh(pulls: GhPull[], env: Record<string, string> = {}) {
  const dir = await tempDir()
  const log = join(dir, 'calls.jsonl')
  await writeFile(join(dir, 'prs.json'), JSON.stringify(pulls))
  const run = ghRunner({ command: STUB_COMMAND, env: async () => ({ ...process.env, GH_STUB_DIR: dir, GH_STUB_LOG: log, ...env }) })
  const calls = async (): Promise<string[][]> =>
    (await readFile(log, 'utf8').catch(() => ''))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as string[])
  return { dir, run, calls }
}

const snapshotOf = (pulls: ChecksSnapshot['pulls']): ChecksSnapshot => ({ root: '/r', worktrees: [], pulls, gh: { available: true, error: null, intervalMs: 60_000 } })

describe('ciOf', () => {
  it.each([
    [[], null],
    [null, null],
    [[{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SKIPPED' }], 'passing'],
    [[{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: '' }], 'running'],
    [[{ __typename: 'CheckRun', status: 'QUEUED', conclusion: null }], 'running'],
    [[{ __typename: 'CheckRun', status: 'IN_PROGRESS' }, { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' }], 'failing'],
    [[{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'TIMED_OUT' }], 'failing'],
    [[{ __typename: 'StatusContext', state: 'PENDING' }], 'running'],
    [[{ __typename: 'StatusContext', state: 'ERROR' }], 'failing'],
    [[{ __typename: 'StatusContext', state: 'SUCCESS' }], 'passing'],
    // A required check that has not reported yet is not green, and one that waits for a person is not either.
    [[{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'StatusContext', context: 'ci/required', state: 'EXPECTED' }], 'running'],
    [[{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'ACTION_REQUIRED' }], 'failing'],
  ])('%j → %s', (rollup, expected) => {
    expect(ciOf(rollup as Parameters<typeof ciOf>[0])).toBe(expected)
  })

  // The agents' marks (ADR-0067) are commit statuses too, but they are not CI: review, check/<name>, deploy.
  const green = { __typename: 'CheckRun', name: 'unit', status: 'COMPLETED', conclusion: 'SUCCESS' }
  const status = (context: string, state: string) => ({ __typename: 'StatusContext', context, state })
  it.each([
    [[green, status('review', 'FAILURE')], 'passing'], [[green, status('review', 'PENDING')], 'passing'],
    [[green, status('check/windows', 'FAILURE')], 'passing'], [[green, status('deploy', 'ERROR')], 'passing'],
    [[status('review', 'SUCCESS')], null], [[green, status('ci/lint', 'FAILURE')], 'failing'],
    [[green, status('reviewers', 'PENDING')], 'running'], [[green, status('check', 'FAILURE')], 'failing'],
    [[{ __typename: 'CheckRun', name: 'review', status: 'COMPLETED', conclusion: 'FAILURE' }], 'failing'],
  ])('with marks: %j → %s', (rollup, expected) => expect(ciOf(rollup as Parameters<typeof ciOf>[0])).toBe(expected))

  // Two runs of one workflow on one commit: GitHub lists the checks of both, and a cancelled run that a newer one replaced
  // does not count (worfy-polish 431). A check is `<run> <name>`; its times are minutes after ten.
  const at = (minute: number): string => new Date(Date.UTC(2026, 11, 24, 10) + Math.round(minute * 60) * 1000).toISOString().replace('.000Z', 'Z')
  const job = (run: number | null, name: string, conclusion: string | null, from: number | null, to: number | null = conclusion === null ? null : (from ?? 0) + 1, over: Record<string, unknown> = {}) => ({
    __typename: 'CheckRun',
    workflowName: 'CI',
    name,
    status: conclusion === null ? 'IN_PROGRESS' : 'COMPLETED',
    conclusion: conclusion ?? '',
    startedAt: from === null ? '0001-01-01T00:00:00Z' : at(from),
    completedAt: to === null ? '0001-01-01T00:00:00Z' : at(to),
    detailsUrl: run === null ? 'https://ci.example.com/build/7' : `https://github.com/o/r/actions/runs/${run}/job/${run}${name.length}`,
    ...over,
  })
  const SECOND = 1 / 60
  /** A run whose test hung until its `timeout-minutes`: GitHub gives the job as CANCELLED (run 46869624041, attempt 1). */
  const hung = [job(1, 'changes', 'SUCCESS', 0), job(1, 'macos-tests', 'CANCELLED', 1, 46), job(1, 'linux-tests', 'SUCCESS', 1, 8), job(1, 'windows', 'SKIPPED', 1, 1), job(1, 'ci-ok', 'FAILURE', 47, 48)]
  /** A run cancelled before its matrix unfolded: one name for all its shards, and `ci-ok`, which runs whatever happened, red. */
  const cut = [job(1, 'changes', 'SUCCESS', 0, 1), job(1, 'linux-tests', 'CANCELLED', 1, 1), job(1, 'windows', 'SKIPPED', 1, 1), job(1, 'ci-ok', 'FAILURE', 3, 4)]
  const whole = [job(2, 'changes', 'SUCCESS', 3), job(2, 'linux-tests (1/2)', 'SUCCESS', 4), job(2, 'linux-tests (2/2)', 'SUCCESS', 4), job(2, 'ci-ok', 'SUCCESS', 6)]
  it.each([
    // The shapes of a cancelled run that a newer one replaced.
    ['PR #114: a run cancelled at once, the next green, begun a second after the cancel', [job(1, 'check', 'CANCELLED', 0, 7 * SECOND), job(1, 'full-macos', 'SKIPPED', 7 * SECOND, 7 * SECOND), job(2, 'check', 'SUCCESS', 8 * SECOND), job(2, 'full-macos', 'SKIPPED', 1)], 'passing', ['2 check', '2 full-macos']],
    ['a matrix cancelled before it unfolded, its ci-ok red, the next run green', [...whole, ...cut], 'passing', ['2 changes', '2 linux-tests (1/2)', '2 linux-tests (2/2)', '2 ci-ok']],
    ['the same while the next run goes on, begun before the old ci-ok: running', [...cut, job(2, 'linux-tests (1/2)', null, 2)], 'running', ['2 linux-tests (1/2)']],
    ['cancelled while its ci-ok still runs', [...cut.slice(0, 3), job(1, 'ci-ok', null, 2), ...whole], 'passing', ['2 changes', '2 linux-tests (1/2)', '2 linux-tests (2/2)', '2 ci-ok']],
    ['two cancelled runs, then a green one', [...cut, job(3, 'linux-tests', 'CANCELLED', 3, 3), job(2, 'linux-tests', 'SUCCESS', 5)], 'passing', ['2 linux-tests']],
    ['both began in one second: the run made later is the newer', [job(9, 'check', 'CANCELLED', 0, 0), job(10, 'check', 'SUCCESS', 0)], 'passing', ['10 check']],
    ['two of them in one second, both cancelled: only the first is replaced', [job(9, 'check', 'CANCELLED', 0, 0), job(10, 'check', 'CANCELLED', 0, 0)], 'failing', ['10 check']],
    ['the next run began in the second the cancel ended', [job(1, 'check', 'CANCELLED', 0, 3), job(2, 'check', 'SUCCESS', 3)], 'passing', ['2 check']],
    // The newer run began before the cancelled checks ended: it went beside the run, and did not replace it.
    ['a test hung to its time limit, a push run begun 2 s later passed', [...hung, job(2, 'macos-tests', 'SUCCESS', 2 * SECOND, 40), job(2, 'ci-ok', 'SUCCESS', 49)], 'failing', ['1 changes', '1 macos-tests', '1 linux-tests', '1 windows', '1 ci-ok', '2 macos-tests', '2 ci-ok']],
    ['a second before the cancel ended', [job(1, 'check', 'CANCELLED', 0, 3), job(2, 'check', 'SUCCESS', 3 - SECOND)], 'failing', ['1 check', '2 check']],
    ['between the ends of two cancelled checks', [job(1, 'lint', 'CANCELLED', 0, 1), job(1, 'unit', 'CANCELLED', 0, 9), job(2, 'unit', 'SUCCESS', 5)], 'failing', ['1 lint', '1 unit', '2 unit']],
    ['a cancelled check without an end', [job(1, 'lint', 'CANCELLED', 0, 1), job(1, 'unit', 'CANCELLED', 0, null), job(2, 'unit', 'SUCCESS', 5)], 'failing', ['1 lint', '1 unit', '2 unit']],
    // Cancelled, and nothing replaced it.
    ['the newest run is the cancelled one', [job(1, 'check', 'SUCCESS', 0), job(2, 'check', 'CANCELLED', 4)], 'failing', ['1 check', '2 check']],
    ['the newer run is of another workflow', [...cut, job(2, 'ci-ok', 'SUCCESS', 6, 7, { workflowName: 'Nightly' })], 'failing', ['1 changes', '1 linux-tests', '1 windows', '1 ci-ok', '2 ci-ok']],
    // A failure is never hidden by another run: gh does not say of which event a run is (push beside pull_request).
    ['on: [push, pull_request], the pull_request run failed, the push run passed', [job(1, 'unit', 'FAILURE', 0, 5), job(2, 'unit', 'SUCCESS', 1, 6)], 'failing', ['1 unit', '2 unit']],
    ['the same while the pull_request run goes on', [job(1, 'unit', null, 0), job(2, 'unit', 'SUCCESS', 1, 2)], 'running', ['1 unit', '2 unit']],
    ['failed, and a later run skipped the job', [job(1, 'unit', 'FAILURE', 0), job(2, 'unit', 'SKIPPED', 4)], 'failing', ['1 unit', '2 unit']],
    ['a run cancelled after a test failed in it, beside a green one', [job(1, 'unit', 'FAILURE', 0, 5), job(1, 'lint', 'CANCELLED', 0, 6), job(1, 'ci-ok', 'FAILURE', 7), job(2, 'unit', 'SUCCESS', 1, 6)], 'failing', ['1 unit', '1 lint', '1 ci-ok', '2 unit']],
    ['the same, its ci-ok listed first', [job(1, 'ci-ok', 'FAILURE', 7), job(1, 'unit', 'FAILURE', 0, 5), job(1, 'lint', 'CANCELLED', 0, 6), job(2, 'unit', 'SUCCESS', 1, 6)], 'failing', ['1 unit', '1 lint', '1 ci-ok', '2 unit']],
    ['the same without a ci-ok: the test began before the cancel', [job(1, 'unit', 'TIMED_OUT', 0, 5), job(1, 'lint', 'CANCELLED', 0, 6), job(2, 'unit', 'SUCCESS', 1, 6)], 'failing', ['1 unit', '1 lint', '2 unit']],
    ['the test began in the second of the cancel: not told from a real failure', [job(1, 'lint', 'CANCELLED', 0, 0), job(1, 'unit', 'FAILURE', 0, 5), job(2, 'unit', 'SUCCESS', 1, 6)], 'failing', ['1 lint', '1 unit', '2 unit']],
    // The checks of one run, and what no run holds.
    ['two jobs of one name in one run', [job(1, 'test', 'FAILURE', 0), job(1, 'test', 'SUCCESS', 1)], 'failing', ['1 test', '1 test']],
    ['a cancelled one of them too', [job(1, 'test', 'CANCELLED', 0), job(1, 'test', 'SUCCESS', 1)], 'failing', ['1 test', '1 test']],
    ['no run id: neither hides nor is hidden', [job(null, 'check', 'CANCELLED', 0), job(2, 'check', 'SUCCESS', 4)], 'failing', ['- check', '2 check']],
    ['no workflow name: nothing says the runs are of one', [job(1, 'check', 'CANCELLED', 0, 1, { workflowName: '' }), job(2, 'check', 'SUCCESS', 4, 5, { workflowName: '' })], 'failing', ['1 check', '2 check']],
    ['a newer check without a run id', [job(1, 'check', 'CANCELLED', 0), job(null, 'check', 'SUCCESS', 4)], 'failing', ['1 check', '- check']],
    ['a newer run without a time', [job(1, 'check', 'CANCELLED', 0), job(2, 'check', 'SUCCESS', null)], 'failing', ['1 check', '2 check']],
    ['a check of a replaced run without a time stays', [job(1, 'lint', 'CANCELLED', 0), job(1, 'check', null, null), job(2, 'lint', 'SUCCESS', 4)], 'running', ['1 check', '2 lint']],
  ])('two runs on one commit: %s', (_name, rollup, ci, counted) => {
    const pull = parsePrList(JSON.stringify([{ number: 7, headRefName: 'demo/07', state: 'OPEN', url: 'https://github.com/o/r/pull/7', statusCheckRollup: rollup }]))[0]!
    expect(pull.ci).toBe(ci)
    // The counted checks, in the order gh gave them.
    const left = rollup.filter((each) => counted.includes(`${/runs\/(\d+)\//u.exec(each.detailsUrl as string)?.[1] ?? '-'} ${each.name}`))
    expect(left).toHaveLength(counted.length)
    expect(pull.checks.map((check) => [check.name, check.startedAt])).toEqual(left.map((each) => [each.name, each.startedAt]))
  })

  it('checksOf: a required status that has not reported is pending, a check run that needs a person\'s action failed', () => {
    expect(
      checksOf([
        { __typename: 'StatusContext', context: 'ci/required', state: 'EXPECTED', startedAt: '2026-11-08T10:00:00Z' },
        { __typename: 'CheckRun', name: 'deploy-approval', status: 'COMPLETED', conclusion: 'ACTION_REQUIRED', startedAt: '2026-11-08T10:00:00Z', completedAt: '2026-11-08T10:01:00Z' },
      ] as Parameters<typeof checksOf>[0]),
    ).toEqual([
      { name: 'ci/required', state: 'pending', startedAt: '2026-11-08T10:00:00Z', completedAt: null },
      { name: 'deploy-approval', state: 'failure', startedAt: '2026-11-08T10:00:00Z', completedAt: '2026-11-08T10:01:00Z' },
    ])
  })

  it('leaves out the same contexts `ticket mark --contexts` prints', () => {
    const run = spawnSync(scriptNode(), [join(__dirname, '..', '..', 'harness', 'bin', 'ticket'), 'mark', '--contexts'], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    expect([run.status, run.stdout.trim().split('\n')]).toEqual([0, [...MARK_CONTEXTS]])
  })
})

describe('the verdict: the review mark on the head commit (worfy-pipeline ticket 05, ADR-0067)', () => {
  const status = (context: string, state: string) => ({ __typename: 'StatusContext', context, state, startedAt: '2026-10-17T11:00:00Z' })
  const verdictOn = (extra: Partial<GhPull>) => parsePrList(JSON.stringify([pull(7, 'demo/07', extra)]))[0]!.verdict

  it('review success is VERIFIED, failure or error REJECTED, pending or expected no verdict', () => {
    expect(verdictOn({ statusCheckRollup: [status('review', 'SUCCESS')] })).toBe('VERIFIED')
    expect(verdictOn({ statusCheckRollup: [status('review', 'FAILURE')] })).toBe('REJECTED')
    expect(verdictOn({ statusCheckRollup: [status('review', 'ERROR')] })).toBe('REJECTED')
    expect(verdictOn({ statusCheckRollup: [status('review', 'PENDING')] })).toBeNull()
    expect(verdictOn({ statusCheckRollup: [status('review', 'EXPECTED')] })).toBeNull()
  })

  it('a VERIFIED or REJECTED comment without the mark gives no verdict, and the mark wins over the comments', () => {
    expect(verdictOn({ comments: [{ body: 'VERIFIED\nall lenses clean' }] })).toBeNull()
    expect(verdictOn({ comments: [{ body: 'REJECTED: 2 findings' }, { body: 'NARROW: VERIFIED' }] })).toBeNull()
    expect(verdictOn({ comments: [{ body: 'VERIFIED' }], statusCheckRollup: [status('review', 'FAILURE')] })).toBe('REJECTED')
    expect(verdictOn({ comments: [{ body: 'REJECTED: 1 finding' }], statusCheckRollup: [status('review', 'SUCCESS')] })).toBe('VERIFIED')
  })

  it('no review mark on the head commit — none at all, or stale after a push, so gh does not give it — is no verdict; other marks and CI do not give one', () => {
    expect(verdictOn({})).toBeNull()
    expect(verdictOn({ statusCheckRollup: [status('check/windows', 'SUCCESS'), status('deploy', 'SUCCESS'), status('ci/legacy', 'FAILURE')] })).toBeNull()
    expect(verdictOn({ statusCheckRollup: [{ __typename: 'CheckRun', name: 'review', status: 'COMPLETED', conclusion: 'SUCCESS' }] })).toBeNull()
    // A failed review is a verdict, not red CI.
    expect(parsePrList(JSON.stringify([pull(7, 'demo/07', { statusCheckRollup: [status('review', 'FAILURE')] })]))[0]).toMatchObject({ verdict: 'REJECTED', ci: null })
  })
})

describe('narrowOf (worfy-harness ticket 20)', () => {
  it('is the last state of the narrow round: NARROW: <findings> started, then NARROW: VERIFIED or NARROW: REJECTED', () => {
    const started = { body: 'NARROW: [med] src/a.ts:1 — x; [low] src/b.ts:2 — y\nsceptics: 2 of 3 stood' }
    expect(narrowOf([{ body: 'REJECTED: 3 findings' }, started])).toEqual({ outcome: 'started', text: 'NARROW: [med] src/a.ts:1 — x; [low] src/b.ts:2 — y', at: null })
    expect(narrowOf([started, { body: 'NARROW: VERIFIED' }])).toEqual({ outcome: 'verified', text: 'NARROW: VERIFIED', at: null })
    expect(narrowOf([started, { body: '  NARROW: REJECTED: src/a.ts:1 still open\n- details' }, { body: 'thanks' }])).toEqual({ outcome: 'rejected', text: 'NARROW: REJECTED: src/a.ts:1 still open', at: null })
  })

  // A narrow verdict is read as every verdict is (src/shared/workflow/verdict.mjs, worfy-polish 91): the first line
  // that starts with one, a lead-in before it dropped; an opening (`NARROW: <findings>`) is the first line only.
  it('is null without a NARROW: comment, and takes the prefix only at the start of a line', () => {
    expect(narrowOf([{ body: 'REJECTED: 1 finding' }, { body: 'VERIFIED' }])).toBeNull()
    expect(narrowOf([{ body: 'see NARROW: VERIFIED' }, { body: 'notes\nNARROW: [med] x' }, { body: 'NARROWED: x' }])).toBeNull()
    expect(narrowOf([{ body: 'notes\nNARROW: REJECTED' }])).toEqual({ outcome: 'rejected', text: 'NARROW: REJECTED', at: null })
    expect(narrowOf([{ body: 'NARROW: [med] x\nVERIFIED' }])).toEqual({ outcome: 'started', text: 'NARROW: [med] x', at: null })
    expect(narrowOf([])).toBeNull()
    expect(narrowOf(null)).toBeNull()
  })

  it('keeps the first line as the journal keeps the last answer: at most 1000 characters', () => {
    expect(narrowOf([{ body: `NARROW: ${'x'.repeat(2000)}` }])?.text).toHaveLength(1000)
  })

  it('narrowRoundsOf: every state of the narrow rounds, oldest first; parsePrList keeps them on the PR only when there are any', () => {
    const comments = [
      { body: 'REJECTED: 1', createdAt: '2026-10-08T01:00:00Z' },
      { body: 'NARROW: [med] x', createdAt: '2026-10-08T02:00:00Z' },
      { body: 'NARROW: REJECTED: x', createdAt: '2026-10-08T03:00:00Z' },
    ]
    // Each state carries the comment's createdAt: the run tells its own round from an earlier one by it.
    expect(narrowRoundsOf(comments)).toEqual([
      { outcome: 'started', text: 'NARROW: [med] x', at: '2026-10-08T02:00:00Z' },
      { outcome: 'rejected', text: 'NARROW: REJECTED: x', at: '2026-10-08T03:00:00Z' },
    ])
    const [withNarrow, without] = parsePrList(JSON.stringify([pull(7, 'demo/07', { comments }), pull(8, 'demo/08', { comments: [{ body: 'VERIFIED' }] })]))
    expect(withNarrow).toMatchObject({ number: 7, verdict: null, narrow: narrowRoundsOf(comments) })
    expect(without).not.toHaveProperty('narrow')
  })
})

describe('parsePrList', () => {
  it('keeps only the fields of the contract and drops entries that are not PRs', () => {
    const parsed = parsePrList(JSON.stringify([pull(3, 'demo/03', { extra: 'x' } as Partial<GhPull>), { number: 'four' }, null, pull(5, 'demo/05', { state: 'MERGED' })]))
    expect(parsed).toEqual([
      { number: 3, url: 'https://github.com/o/r/pull/3', state: 'OPEN', branch: 'demo/03', ci: null, verdict: null, ...NO_STAGE_FIELDS },
      { number: 5, url: 'https://github.com/o/r/pull/5', state: 'MERGED', branch: 'demo/05', ci: null, verdict: null, ...NO_STAGE_FIELDS },
    ])
  })

  it('refuses an answer that is not a JSON list', () => {
    expect(() => parsePrList('{"number":1}')).toThrow()
    expect(() => parsePrList('not json')).toThrow()
  })
})

describe('the fields of the Stage (ADR-0067)', () => {
  const HEAD = 'a'.repeat(40)
  const MERGE = 'c'.repeat(40)

  it('reads headRefOid, reviewDecision, mergeCommit, mergedAt and baseRefName, and the checks one by one with their times', () => {
    const [parsed] = parsePrList(
      JSON.stringify([
        pull(9, 'demo/09', {
          state: 'MERGED',
          headRefOid: HEAD,
          reviewDecision: 'APPROVED',
          mergeCommit: { oid: MERGE },
          mergedAt: '2026-10-17T12:00:00Z',
          baseRefName: 'main',
          statusCheckRollup: [
            { __typename: 'CheckRun', name: 'check', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: '2026-10-17T10:00:00Z', completedAt: '2026-10-17T10:04:00Z' },
            { __typename: 'CheckRun', name: 'lint', status: 'IN_PROGRESS', conclusion: '', startedAt: '2026-10-17T10:00:00Z', completedAt: '0001-01-01T00:00:00Z' },
            { __typename: 'StatusContext', context: 'ci/legacy', state: 'SUCCESS', startedAt: '2026-10-17T10:01:00Z' },
            { __typename: 'StatusContext', context: 'review', state: 'FAILURE', startedAt: '2026-10-17T11:00:00Z' },
            { __typename: 'StatusContext', context: 'check/windows', state: 'PENDING', startedAt: '2026-10-17T11:05:00Z' },
          ],
        }),
      ]),
    )
    expect(parsed).toMatchObject({
      headSha: HEAD,
      reviewDecision: 'APPROVED',
      mergeCommit: MERGE,
      mergedAt: '2026-10-17T12:00:00Z',
      baseBranch: 'main',
      checks: [
        { name: 'check', state: 'failure', startedAt: '2026-10-17T10:00:00Z', completedAt: '2026-10-17T10:04:00Z' },
        { name: 'lint', state: 'pending', startedAt: '2026-10-17T10:00:00Z', completedAt: null },
        { name: 'ci/legacy', state: 'success', startedAt: '2026-10-17T10:01:00Z', completedAt: '2026-10-17T10:01:00Z' },
      ],
      markStatuses: [
        { context: 'review', state: 'FAILURE', at: '2026-10-17T11:00:00Z' },
        { context: 'check/windows', state: 'PENDING', at: '2026-10-17T11:05:00Z' },
      ],
    })
  })

  it('an older gh without the fields: null, not a failure; a value of the wrong shape: null too', () => {
    const parsed = parsePrList(
      JSON.stringify([pull(1, 'demo/01'), pull(2, 'demo/02', { headRefOid: 7, reviewDecision: '', mergeCommit: 'not an object', mergedAt: '0001-01-01T00:00:00Z' } as unknown as Partial<GhPull>)]),
    )
    expect(parsed).toHaveLength(2)
    for (const each of parsed) expect(each).toMatchObject({ headSha: null, reviewDecision: null, mergeCommit: null, mergedAt: null })
  })

  it('checks.get still sends only the fields of the badges', async () => {
    const gh = await stubGh([pull(4, 'demo/04', { headRefOid: HEAD, reviewDecision: 'APPROVED' })])
    const call = await ipcOver(gh.run, await tempDir())
    const result = await call({ root: gh.dir, branches: ['demo/04'] })
    expect(result.ok).toBe(true)
    const snapshot = (result as { ok: true; value: ChecksSnapshot }).value
    expect(Object.keys(snapshot.pulls[0]!).sort()).toEqual(['branch', 'ci', 'number', 'state', 'url', 'verdict'])
  })

  it('PrTracker.gh runs another gh command as the Project’s account, without touching the PR interval', async () => {
    const seen: { args: readonly string[]; env: Record<string, string> | undefined }[] = []
    const run: GhRunner = async (args, _cwd, env) => {
      seen.push({ args, env: env as Record<string, string> | undefined })
      return '[]'
    }
    const tracker = new PrTracker({ run, auth: async () => ({ GH_TOKEN: 'token-of-the-account' }) })
    expect(await tracker.gh('/r', ['api', 'repos/o/r/deployments'])).toBe('[]')
    await tracker.read('/r', [])
    expect(seen.map((each) => [each.args[0], each.env?.GH_TOKEN])).toEqual([
      ['api', 'token-of-the-account'],
      ['pr', 'token-of-the-account'],
    ])
  })
})

describe('pullOfTicket', () => {
  const pr = (number: number, branch: string, state: 'OPEN' | 'CLOSED' | 'MERGED') => ({ number, url: `u/${number}`, state, branch, ci: null, verdict: null })

  it('takes an open PR of the Ticket’s branches first, then a merged one, newer before older', () => {
    const pulls = [pr(20, 'demo/07', 'MERGED'), pr(30, 'demo/07', 'CLOSED'), pr(22, 'demo/07-retry', 'MERGED'), pr(25, 'demo/07', 'OPEN'), pr(40, 'demo/08', 'OPEN')]
    expect(pullOfTicket(snapshotOf(pulls), { epic: 'demo', num: 7 })?.number).toBe(25)
    expect(pullOfTicket(snapshotOf(pulls.filter((each) => each.number !== 25)), { epic: 'demo', num: 7 })?.number).toBe(22)
    expect(pullOfTicket(snapshotOf([pr(30, 'demo/07', 'CLOSED'), pr(31, 'other/07', 'OPEN')]), { epic: 'demo', num: 7 })?.number).toBe(30)
  })
})

describe('PrTracker over the gh stub', () => {
  it('a PR on worfy-mvp/08 with CI running and a review success mark gives «PR #N», `running` and VERIFIED on Ticket 08', async () => {
    const gh = await stubGh([
      pull(31, 'worfy-mvp/08', {
        statusCheckRollup: [
          { __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' },
          { __typename: 'CheckRun', name: 'e2e', status: 'IN_PROGRESS', conclusion: '' },
          { __typename: 'StatusContext', context: 'review', state: 'SUCCESS' },
        ],
        // The comments disagree with the mark: the mark decides.
        comments: [{ body: 'REJECTED\n- correctness: x', author: { login: 'r' } }],
      }),
      pull(30, 'worfy-mvp/07', { state: 'MERGED' }),
    ])
    const read = await new PrTracker({ run: gh.run }).read(gh.dir, [])
    expect(read.gh).toEqual({ available: true, error: null, intervalMs: 60_000 })
    expect(pullOfTicket(snapshotOf(read.pulls), { epic: 'worfy-mvp', num: 8 })).toEqual({
      number: 31,
      url: 'https://github.com/o/r/pull/31',
      state: 'OPEN',
      branch: 'worfy-mvp/08',
      ci: 'running',
      verdict: 'VERIFIED',
      ...NO_STAGE_FIELDS,
      checks: [
        { name: 'lint', state: 'success', startedAt: null, completedAt: null },
        { name: 'e2e', state: 'pending', startedAt: null, completedAt: null },
      ],
      markStatuses: [{ context: 'review', state: 'SUCCESS', at: null }],
    })
    expect(await gh.calls()).toEqual([['pr', 'list', '--state', 'all', '--limit', '100', '--json', JSON_FIELDS]])
  })

  it('with 150 PRs, finds the PR of a branch outside the first 100 with --head <branch>, once per 5 minutes', async () => {
    const pulls = Array.from({ length: 150 }, (_, index) => pull(150 - index, `other/${150 - index}`))
    // A newer PR on a branch that only starts like worfy-mvp/08: GitHub's `head:` search matches
    // it by prefix, and with `--limit 1` it would hide the PR of worfy-mvp/08 itself.
    pulls[110] = pull(40, 'worfy-mvp/08-fix')
    pulls[120] = pull(30, 'worfy-mvp/08', { statusCheckRollup: [{ __typename: 'StatusContext', context: 'review', state: 'SUCCESS' }] })
    const gh = await stubGh(pulls)
    let now = 0
    const tracker = new PrTracker({ run: gh.run, now: () => now })

    const first = await tracker.read(gh.dir, ['worfy-mvp/08', 'worfy-mvp/09'])
    expect(first.pulls).toHaveLength(101)
    expect(pullOfTicket(snapshotOf(first.pulls), { epic: 'worfy-mvp', num: 8 })).toMatchObject({ number: 30, verdict: 'VERIFIED' })
    const search = (branch: string) => ['pr', 'list', '--state', 'all', '--head', branch, '--limit', '1', '--json', JSON_FIELDS]
    expect((await gh.calls()).slice(1)).toEqual([search('worfy-mvp/08'), search('worfy-mvp/09')])

    now = 60_000
    await tracker.read(gh.dir, ['worfy-mvp/08', 'worfy-mvp/09'])
    expect(await gh.calls()).toHaveLength(4) // the list again; no search before 5 minutes

    now = 5 * 60_000
    const later = await tracker.read(gh.dir, ['worfy-mvp/08', 'worfy-mvp/09'])
    expect((await gh.calls()).slice(4)).toEqual([(await gh.calls())[0], search('worfy-mvp/08'), search('worfy-mvp/09')])
    expect(pullOfTicket(snapshotOf(later.pulls), { epic: 'worfy-mvp', num: 8 })?.number).toBe(30)

    // A branch the renderer no longer asks about is not shown from an old search.
    const dropped = await tracker.read(gh.dir, [])
    expect(pullOfTicket(snapshotOf(dropped.pulls), { epic: 'worfy-mvp', num: 8 })).toBeNull()
  })

  describe('a branch of the same name in a fork (worfy-polish ticket 593)', () => {
    const fork = (login: string) => ({ isCrossRepository: true, headRepositoryOwner: { login } })
    /** gh over these PRs, newest first; `login`: what `gh api user` answers, null: it fails; `says` changes it. */
    function ghOf(pulls: GhPull[], login: string | null = 'octo-user', refusal = 'HTTP 403: API rate limit exceeded') {
      const calls: string[][] = []
      const says = (next: string | null): void => void (login = next)
      const run: GhRunner = (args) => {
        calls.push([...args])
        if (args[0] === 'api') return args[1] === 'user' && login !== null ? Promise.resolve(`${login}\n`) : Promise.reject(new Error(refusal))
        const head = args.includes('--head') ? args[args.indexOf('--head') + 1] : undefined
        const limit = Number(args[args.indexOf('--limit') + 1])
        // The list does not reach the PRs over 100: only a lookup by the branch finds them.
        return Promise.resolve(JSON.stringify(head === undefined ? pulls.filter((each) => each.number < 100) : pulls.filter((each) => each.headRefName === head).slice(0, limit)))
      }
      return { run, calls, says, logins: () => calls.filter((args) => args[0] === 'api').length }
    }
    type Read = Awaited<ReturnType<PrTracker['read']>>
    /** The PRs of a read that are the Project's own: those not marked as of a foreign fork. */
    const own = ({ pulls }: Read): number[] => pulls.filter((each) => each.foreignFork !== true).map((each) => each.number)
    const ticketPull = ({ pulls }: Read, num: number, lines: Pick<Partial<Ticket>, 'pr' | 'prs' | 'repo' | 'repos'> = {}): number | undefined => pullOfTicket(snapshotOf(pulls), { epic: 'demo', num, ...lines })?.number

    it('the PR of somebody else\'s fork is not the PR of the Ticket, open or not; the own one stays', async () => {
      const gh = ghOf([pull(12, 'demo/01', fork('stranger')), pull(11, 'demo/02', fork('stranger')), pull(10, 'demo/01', { state: 'MERGED', isCrossRepository: false, headRepositoryOwner: { login: 'example' } })])
      const tracker = new PrTracker({ run: gh.run, now: () => 0 })
      const read = await tracker.read('/r', ['demo/01', 'demo/02'])
      expect(own(read)).toEqual([10])
      expect([ticketPull(read, 1), ticketPull(read, 2)]).toEqual([10, undefined])
      expect(tracker.known('/r')?.map((each) => each.number)).toEqual([10])
      expect(read.pulls[0]).not.toHaveProperty('headRepositoryOwner')
      expect(read).not.toHaveProperty('branchErrors')
    })

    it('the count of Insights gets no list while it cannot be told whose a merged PR of a fork is, so that none is skipped for ever', async () => {
      const merged = { state: 'MERGED' as const, mergedAt: '2026-12-30T10:00:00Z' }
      let now = 0
      const counted = async (pulls: GhPull[]) => {
        const gh = ghOf(pulls, null)
        const tracker = new PrTracker({ run: gh.run, now: () => now })
        await tracker.read('/r', ['demo/01'])
        return { gh, tracker, numbers: () => tracker.known('/r')?.map((each) => each.number) ?? null }
      }
      const own = await counted([pull(12, 'demo/01', { ...fork('octo-user'), ...merged }), pull(11, 'demo/02', merged)])
      expect(own.numbers()).toBeNull()
      own.gh.says('octo-user')
      now = 60_000
      await own.tracker.read('/r', ['demo/01'])
      expect(own.numbers()?.sort()).toEqual([11, 12])
      // One that is not merged is not counted: whose it is holds nothing back.
      expect((await counted([pull(12, 'demo/01', fork('stranger')), pull(11, 'demo/02', merged)])).numbers()).toEqual([11])
    })

    // worfy-polish ticket 599: the token of a GitHub App has no user to ask for.
    it('an account that may never ask who it is does not hold back the count of Insights: the own PRs are given, and the log says once what is missing', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const merged = { state: 'MERGED' as const, mergedAt: '2026-12-30T10:00:00Z' }
      let now = 0
      for (const refusal of ['HTTP 403: Resource not accessible by integration (https://api.github.com/user)', 'gh: Resource not accessible by personal access token (HTTP 403)','To get started with GitHub CLI, please run:  gh auth login']) {
        warn.mockClear()
        const gh = ghOf([pull(12, 'demo/01', { ...fork('stranger'), ...merged }), pull(11, 'demo/02', merged)], null, refusal)
        const tracker = new PrTracker({ run: gh.run, now: () => now })
        const read = await tracker.read('/r', ['demo/01'])
        expect(tracker.known('/r')?.map((each) => each.number), refusal).toEqual([11])
        expect(tracker.known('/r')?.map((each) => each.number)).toEqual([11])
        // The board says it by the branch, with gh's own words.
        expect(read.branchErrors).toEqual([{ branch: 'demo/01', error: `gh api user did not say which account gh runs as: ${refusal}` }])
        now += 60_000
        await tracker.read('/r', ['demo/01'])
        expect(tracker.known('/r')).toHaveLength(1)
        expect(warn.mock.calls.map(([text]) => text as string)).toEqual(['[github] the GitHub account of a Project may not ask who it is (gh api user): its merged PRs from a fork are left out of the merged lines of Insights'])
      }
      warn.mockRestore()
    })

    it('a refusal that passes, or may, holds the count back, as before: a limit, no network, an expired token, a sign-in or an address the organization wants, a proxy', async () => {
      const merged = { state: 'MERGED' as const, mergedAt: '2026-12-30T10:00:00Z' }
      for (const refusal of [
        'HTTP 403: You have exceeded a secondary rate limit',
        'HTTP 403: API rate limit exceeded',
        'error connecting to api.github.com',
        'HTTP 502: Bad Gateway',
        'HTTP 401: Bad credentials (https://api.github.com/user)\nTry authenticating with:  gh auth login',
        'gh: Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization. (HTTP 403)',
        'gh: Although you appear to have the correct authorization credentials, the `demo` organization has an IP allow list enabled, and your IP address is not permitted to access this resource. (HTTP 403)',
        'gh: HTTP 403',
        'gh: Not Found (HTTP 404)',
      ]) {
        const gh = ghOf([pull(12, 'demo/01', { ...fork('octo-user'), ...merged }), pull(11, 'demo/02', merged)], null, refusal)
        const tracker = new PrTracker({ run: gh.run, now: () => 0 })
        await tracker.read('/r', ['demo/01'])
        expect(tracker.known('/r'), refusal).toBeNull()
      }
    })

    it('the names of the repository in its Project: a PR: line by the name of the layout, a bare one in a Project of one', async () => {
      const gh = ghOf([pull(12, 'demo/01', fork('stranger'))])
      const { pulls } = await new PrTracker({ run: gh.run, now: () => 0 }).read('/r', ['demo/01'])
      const found = (lines: Pick<Partial<Ticket>, 'pr' | 'prs' | 'repo' | 'repos'>, repo?: string | null, all?: string[]) => pullOfTicket(snapshotOf(pulls), { epic: 'demo', num: 1, ...lines }, repo, all)?.number
      // The PRs here are of o/r, which the layout calls `app`.
      expect(found({ repos: ['app', 'web'], prs: [{ repo: 'app', number: 12 }] }, 'app')).toBe(12)
      expect(found({ repos: ['app', 'web'], prs: [{ repo: 'r', number: 12 }] }, 'app')).toBe(12)
      expect(found({ repos: ['app', 'web'], prs: [{ repo: 'web', number: 12 }] }, 'app')).toBeUndefined()
      expect(found({ repos: ['app', 'web'], prs: [{ repo: null, number: 12 }] }, 'app')).toBeUndefined()
      // Its name on GitHub, unless the layout calls another repository so.
      expect(found({ repos: ['app', 'r'], prs: [{ repo: 'r', number: 12 }] }, 'app', ['app', 'web'])).toBe(12)
      expect(found({ repos: ['app', 'R'], prs: [{ repo: 'R', number: 12 }] }, 'app', ['app', 'R'])).toBeUndefined()
      expect(found({ repos: ['r', 'app'], prs: [{ repo: 'r', number: 12 }] }, 'r', ['r', 'app'])).toBe(12)
      expect(found({ repo: 'app', pr: 12 }, null)).toBe(12)
      expect(found({ repo: 'app', pr: 12 })).toBeUndefined()
    })

    it('a PR of somebody else\'s fork that a `PR:` line of the Ticket names is the Ticket\'s, as in the PR inbox', async () => {
      const gh = ghOf([pull(12, 'demo/01', fork('stranger')), pull(11, 'patch-1', fork('stranger'))])
      const read = await new PrTracker({ run: gh.run, now: () => 0 }).read('/r', ['demo/01'])
      expect(ticketPull(read, 1, { pr: 12 })).toBe(12)
      // Whatever its branch is called, and of the repository the line names (the PRs here are of o/r).
      expect(ticketPull(read, 1, { pr: 11 })).toBe(11)
      expect(ticketPull(read, 1, { pr: 12, repo: 'r' })).toBe(12)
      expect(ticketPull(read, 1, { prs: [{ repo: 'o/r', number: 12 }] })).toBe(12)
      expect(ticketPull(read, 1, { prs: [{ repo: 'other', number: 12 }] })).toBeUndefined()
      expect(ticketPull(read, 1, { pr: 12, repo: 'other' })).toBeUndefined()
      expect(ticketPull(read, 1, { pr: 13 })).toBeUndefined()
    })

    it('a lookup by the branch that meets the PR of a stranger first looks behind it', async () => {
      const gh = ghOf([pull(112, 'demo/01', fork('stranger')), pull(110, 'demo/01')])
      const read = await new PrTracker({ run: gh.run, now: () => 0 }).read('/r', ['demo/01'])
      expect(own(read)).toEqual([110])
      expect(ticketPull(read, 1)).toBe(110)
      const limits = gh.calls.filter((args) => args.includes('--head')).map((args) => args[args.indexOf('--limit') + 1])
      expect(limits).toEqual(['1', '10'])
    })

    it('a refusal of `gh api user` keeps the login known before: the own fork stays, and nothing is reported', async () => {
      let now = 0
      const gh = ghOf([pull(12, 'demo/01', fork('octo-user')), pull(11, 'demo/02', fork('stranger'))])
      const tracker = new PrTracker({ run: gh.run, now: () => now })
      await tracker.read('/r', ['demo/01', 'demo/02'])
      gh.says(null)
      for (now = 5 * 60_000; now <= 7 * 60_000; now += 60_000) {
        const read = await tracker.read('/r', ['demo/01', 'demo/02'])
        expect([own(read), ticketPull(read, 1), read.branchErrors]).toEqual([[12], 12, undefined])
      }
      // Asked again by each read that runs gh, once, till it answers.
      expect(gh.logins()).toBe(4)
      gh.says('another-user')
      expect(own(await tracker.read('/r', ['demo/01', 'demo/02']))).toEqual([])
      expect(gh.logins()).toBe(5)
    })

    it('a login never known is asked once for a read of many branches, and each branch without a PR of its own says why', async () => {
      const branches = Array.from({ length: 10 }, (_, index) => `demo/${String(index + 1).padStart(2, '0')}`)
      const gh = ghOf([pull(130, 'demo/01'), ...branches.map((branch, index) => pull(120 - index, branch, fork('octo-user')))], null)
      let now = 0
      const tracker = new PrTracker({ run: gh.run, now: () => now })
      const read = await tracker.read('/r', branches)
      expect(gh.logins()).toBe(1)
      expect(read.gh.available).toBe(true)
      expect(own(read)).toEqual([130])
      expect(read.branchErrors).toEqual(branches.slice(1).map((branch) => ({ branch, error: 'gh api user did not say which account gh runs as: HTTP 403: API rate limit exceeded' })))
      expect(ticketPull(read, 2)).toBeUndefined()
      // Between the lists gh is not run; the reason stands till gh says who it is.
      now = 30_000
      expect((await tracker.read('/r', branches)).branchErrors).toHaveLength(9)
      expect(gh.logins()).toBe(1)
      now = 5 * 60_000
      gh.says('octo-user')
      const later = await tracker.read('/r', branches)
      expect(later).not.toHaveProperty('branchErrors')
      expect(ticketPull(later, 2)).toBe(119)
    })

    it('the PR of the fork of the account the Project runs gh as stays, its login spelt in any case; the login is asked once in 5 minutes', async () => {
      let now = 0
      const gh = ghOf([pull(12, 'demo/01', fork('Octo-User'))])
      const tracker = new PrTracker({ run: gh.run, now: () => now })
      expect((await tracker.read('/r', ['demo/01'])).pulls.map((each) => each.number)).toEqual([12])
      now = 60_000
      expect((await tracker.read('/r', ['demo/01'])).pulls.map((each) => each.number)).toEqual([12])
      expect(gh.logins()).toBe(1)
      now = 5 * 60_000
      await tracker.read('/r', ['demo/01'])
      expect(gh.logins()).toBe(2)
    })

    it('a gh that gives neither field, or only that it is a fork, keeps the PR and is not asked who it is', async () => {
      const gh = ghOf([pull(12, 'demo/01'), pull(11, 'demo/02', { isCrossRepository: true })])
      expect((await new PrTracker({ run: gh.run, now: () => 0 }).read('/r', ['demo/01', 'demo/02'])).pulls.map((each) => each.number)).toEqual([12, 11])
      expect(gh.logins()).toBe(0)
    })

    it('a fork that is deleted is nobody\'s own, and nobody is asked who gh is', async () => {
      const gh = ghOf([pull(13, 'demo/03', { isCrossRepository: true, headRepositoryOwner: null }), pull(11, 'demo/02')], null)
      const read = await new PrTracker({ run: gh.run, now: () => 0 }).read('/r', ['demo/02', 'demo/03'])
      expect(own(read)).toEqual([11])
      expect(ticketPull(read, 3)).toBeUndefined()
      expect(read).not.toHaveProperty('branchErrors')
      expect(gh.logins()).toBe(0)
    })

    it('a fork while gh does not say who it is takes nothing from the other branches of the read', async () => {
      const gh = ghOf([pull(12, 'demo/01', fork('octo-user')), pull(11, 'demo/02')], null)
      const read = await new PrTracker({ run: gh.run, now: () => 0 }).read('/r', ['demo/02'])
      expect(read.gh.available).toBe(true)
      expect(own(read)).toEqual([11])
      // Nobody asked about demo/01.
      expect(read).not.toHaveProperty('branchErrors')
    })
  })

  it('starts at most 10 branch lookups in one read; the rest wait for the next read', async () => {
    const gh = await stubGh([pull(1, 'demo/01')])
    const tracker = new PrTracker({ run: gh.run, now: () => 0 })
    const branches = Array.from({ length: 12 }, (_, index) => `demo/${String(index + 10)}`)
    await tracker.read(gh.dir, branches)
    const lookups = async () => (await gh.calls()).filter((args) => args.includes('--head')).map((args) => args[args.indexOf('--head') + 1])
    expect(await lookups()).toEqual(branches.slice(0, 10))
    await tracker.read(gh.dir, branches)
    expect(await lookups()).toEqual(branches)
  })

  /**
   * A gh over a list of PRs and a few branch lookups: `--head <branch>` answers from `heads`, or rejects
   * with the reason `fails` gives for that branch. Every call is recorded: the list as `list`, a lookup by its branch.
   */
  const scriptedGh = (listed: GhPull[], heads: Record<string, GhPull[]>, fails: (branch: string) => string | null) => {
    const calls: string[] = []
    const run: GhRunner = (args) => {
      const head = args.indexOf('--head')
      if (head === -1) {
        calls.push('list')
        return Promise.resolve(JSON.stringify(listed))
      }
      const branch = args[head + 1]!
      calls.push(branch)
      const reason = fails(branch)
      return reason === null ? Promise.resolve(JSON.stringify(heads[branch] ?? [])) : Promise.reject(new Error(reason))
    }
    return { run, calls }
  }

  it('a failing lookup of one branch keeps the PRs of the list; that branch waits its own doubled interval, the others are looked up', async () => {
    const gh = scriptedGh([pull(1, 'demo/01')], { 'demo/03': [pull(3, 'demo/03')] }, (branch) => (branch === 'demo/02' ? 'HTTP 502: Bad Gateway (https://api.github.com/graphql)' : null))
    let now = 0
    const tracker = new PrTracker({ run: gh.run, now: () => now })
    const branches = ['demo/01', 'demo/02', 'demo/03']
    const numbers = (read: { pulls: { number: number }[] }) => read.pulls.map((each) => each.number)
    const branchError = [{ branch: 'demo/02', error: 'HTTP 502: Bad Gateway (https://api.github.com/graphql)' }]

    const first = await tracker.read('/r', branches)
    expect(first).toMatchObject({ gh: { available: true, error: null, intervalMs: 60_000 }, branchErrors: branchError })
    expect(numbers(first)).toEqual([1])
    expect(gh.calls).toEqual(['list', 'demo/02']) // no more lookups in a read after a failure

    now = 60_000 // the list again; demo/02 waits its own interval, demo/03 is looked up
    const second = await tracker.read('/r', branches)
    expect(second).toMatchObject({ gh: { available: true, error: null, intervalMs: 60_000 }, branchErrors: branchError })
    expect(numbers(second)).toEqual([1, 3])
    expect(gh.calls).toEqual(['list', 'demo/02', 'list', 'demo/03'])
  })

  it('a failing branch keeps the PRs of its last answer and waits 10, 20, then at most 32 minutes; an answer clears its error', async () => {
    let failing = false
    const reason = 'HTTP 502: Bad Gateway (https://api.github.com/graphql)'
    const gh = scriptedGh([pull(1, 'demo/01')], { 'demo/02': [pull(2, 'demo/02')], 'demo/03': [pull(3, 'demo/03')] }, (branch) => (failing && branch === 'demo/02' ? reason : null))
    let now = 0
    const tracker = new PrTracker({ run: gh.run, now: () => now })
    const branches = ['demo/02', 'demo/03']
    const numbers = (read: { pulls: { number: number }[] }) => read.pulls.map((each) => each.number)
    const lookups = () => gh.calls.filter((call) => call === 'demo/02').length
    const at = async (minutes: number) => {
      now = minutes * 60_000
      return tracker.read('/r', branches)
    }

    expect(await at(0)).toEqual(expect.not.objectContaining({ branchErrors: expect.anything() }))
    failing = true
    const failed = await at(5)
    expect(failed.branchErrors).toEqual([{ branch: 'demo/02', error: reason }])
    expect(numbers(failed)).toEqual([1, 2, 3]) // the PR of demo/02's last answer stays
    expect(lookups()).toBe(2)

    // Each failure in a row doubles the wait from 5 minutes: 10, 20, then 32 — the cap — and 32 again.
    for (const [before, due] of [[15, 3], [35, 4], [67, 5], [99, 6]] as const) {
      now = before * 60_000 - 1
      await tracker.read('/r', branches)
      expect(lookups()).toBe(due - 1)
      expect(numbers(await at(before))).toEqual([1, 2, 3])
      expect(lookups()).toBe(due)
    }

    // The same tracker: demo/02 answers again at its next lookup, its error is gone and its wait is 5 minutes again.
    failing = false
    now = (99 + 32) * 60_000 - 1
    expect((await tracker.read('/r', branches)).branchErrors).toEqual([{ branch: 'demo/02', error: reason }])
    const healed = await at(99 + 32)
    expect(lookups()).toBe(7)
    expect(healed).not.toHaveProperty('branchErrors')
    expect(numbers(healed)).toEqual([1, 2, 3])
    await at(99 + 32 + 5)
    expect(lookups()).toBe(8)
  })

  it('a reason that only contains the letters of «rate limit» inside a word is not a rate limit: the list keeps its interval', async () => {
    const reason = 'HTTP 502: separate limits of the proxy'
    const gh = scriptedGh([pull(1, 'demo/01')], {}, (branch) => (branch === 'demo/02' ? reason : null))
    let now = 0
    const tracker = new PrTracker({ run: gh.run, now: () => now })
    expect((await tracker.read('/r', ['demo/02'])).gh).toEqual({ available: true, error: null, intervalMs: 60_000 })
    now = 60_000
    await tracker.read('/r', ['demo/02'])
    expect(gh.calls).toEqual(['list', 'demo/02', 'list'])
  })

  it('a rate limit on a branch lookup keeps the PRs of the list, and doubles the interval from the failure: no list and no lookup until it ends', async () => {
    const limited = 'GraphQL: API rate limit exceeded for user ID 1.'
    const gh = scriptedGh([pull(1, 'demo/01')], { 'demo/03': [pull(3, 'demo/03')] }, (branch) => (branch === 'demo/02' ? limited : null))
    let now = 0
    const tracker = new PrTracker({ run: gh.run, now: () => now })
    await tracker.read('/r', [])
    expect(gh.calls).toEqual(['list'])

    now = 30_000 // within the list interval: no list, the lookup runs and meets the rate limit
    const limitedRead = await tracker.read('/r', ['demo/02', 'demo/03'])
    expect(limitedRead).toMatchObject({ gh: { available: true, error: null, intervalMs: 120_000 }, branchErrors: [{ branch: 'demo/02', error: limited }] })
    expect(limitedRead.pulls.map((each) => each.number)).toEqual([1])

    now = 30_000 + 119_999 // 120 s after the last list, but not after the rate limit: gh is not run at all
    expect((await tracker.read('/r', ['demo/02', 'demo/03'])).pulls.map((each) => each.number)).toEqual([1])
    expect(gh.calls).toEqual(['list', 'demo/02'])

    now = 30_000 + 120_000 // the list answers: the base interval is back and the lookups go on; demo/02 waits its own
    const after = await tracker.read('/r', ['demo/02', 'demo/03'])
    expect(after.gh).toEqual({ available: true, error: null, intervalMs: 60_000 })
    expect(after.pulls.map((each) => each.number)).toEqual([1, 3])
    expect(gh.calls).toEqual(['list', 'demo/02', 'list', 'demo/03'])
  })

  it('a failing list is still «gh unavailable» with no PRs, though a branch lookup answered before', async () => {
    let listFails = false
    const gh = scriptedGh([pull(1, 'demo/01')], { 'demo/02': [pull(2, 'demo/02')] }, () => null)
    const run: GhRunner = (args, cwd) => (listFails && !args.includes('--head') ? Promise.reject(new Error('no network')) : gh.run(args, cwd))
    let now = 0
    const tracker = new PrTracker({ run, now: () => now })
    expect((await tracker.read('/r', ['demo/02'])).pulls.map((each) => each.number)).toEqual([1, 2])
    listFails = true
    now = 60_000
    const failed = { pulls: [], gh: { available: false, error: 'no network', intervalMs: 120_000 }, failedAt: 60_000 }
    expect(await tracker.read('/r', ['demo/02'])).toEqual(failed)
    // Read again before the next list: the same failure, of the same time.
    now = 90_000
    expect(await tracker.read('/r', ['demo/02'])).toEqual(failed)
  })

  it('runs gh at most once per interval, however often it is asked, and one read at a time', async () => {
    const gh = await stubGh([pull(1, 'demo/01')])
    let now = 0
    const tracker = new PrTracker({ run: gh.run, now: () => now })
    await Promise.all([tracker.read(gh.dir, []), tracker.read(gh.dir, [])])
    now = 59_999
    await tracker.read(gh.dir, [])
    expect(await gh.calls()).toHaveLength(1)
    now = 60_000
    await tracker.read(gh.dir, [])
    expect(await gh.calls()).toHaveLength(2)
  })

  it('gh missing → «gh unavailable», no PRs, the interval doubles and gh is not run in between', async () => {
    const root = await tempDir()
    let count = 0
    const missing = ghRunner({ command: '/nonexistent/worfy/gh' })
    const run: GhRunner = (args, cwd) => {
      count += 1
      return missing(args, cwd)
    }
    let now = 0
    const tracker = new PrTracker({ run, now: () => now })

    const first = await tracker.read(root, ['demo/01'])
    expect(first).toEqual({ pulls: [], gh: { available: false, error: 'gh not found (/nonexistent/worfy/gh)', intervalMs: 120_000 }, failedAt: 0 })
    expect(count).toBe(1) // no branch search while gh fails

    now = 60_000
    expect((await tracker.read(root, ['demo/01'])).gh.intervalMs).toBe(120_000)
    expect(count).toBe(1)

    now = 120_000
    expect((await tracker.read(root, ['demo/01'])).gh.intervalMs).toBe(240_000)
    expect(count).toBe(2)

    now = 360_000
    expect((await tracker.read(root, [])).gh.intervalMs).toBe(480_000)
    expect(count).toBe(3)
  })

  it('a failing gh (not logged in) is one short error, and the first success brings the interval back', async () => {
    const failing = await stubGh([pull(1, 'demo/01')], { GH_STUB_FAIL: 'To get started with GitHub CLI, please run:  gh auth login\nmore text' })
    let now = 0
    let run = failing.run
    const tracker = new PrTracker({ run: (args, cwd) => run(args, cwd), now: () => now })
    expect((await tracker.read(failing.dir, [])).gh).toEqual({ available: false, error: 'To get started with GitHub CLI, please run:  gh auth login', intervalMs: 120_000 })

    run = (await stubGh([pull(1, 'demo/01')])).run
    now = 120_000
    const back = await tracker.read(failing.dir, [])
    expect(back.gh).toEqual({ available: true, error: null, intervalMs: 60_000 })
    expect(back.pulls.map((each) => each.number)).toEqual([1])
  })

  it('caps the interval', async () => {
    let now = 0
    const tracker = new PrTracker({ run: () => Promise.reject(new Error('no network')), now: () => now, maxIntervalMs: 200_000 })
    for (let index = 0; index < 5; index += 1) {
      await tracker.read('/r', [])
      now += 10 * 60_000
    }
    expect((await tracker.read('/r', [])).gh.intervalMs).toBe(200_000)
  })

  it('runs no gh command but `pr list`', async () => {
    const gh = await stubGh([pull(1, 'demo/01')])
    let now = 0
    const tracker = new PrTracker({ run: gh.run, now: () => now })
    for (let index = 0; index < 3; index += 1) {
      await tracker.read(gh.dir, ['demo/02', 'demo/03'])
      now += 6 * 60_000
    }
    const calls = await gh.calls()
    expect(calls.length).toBeGreaterThan(3)
    for (const args of calls) expect(args.slice(0, 2)).toEqual(['pr', 'list'])
  })
})

// ── the IPC boundary ─────────────────────────────────────────────────────────

async function ipcOver(run: GhRunner, home: string, worktrees: (root: string) => Worktree[] = (root) => [{ path: root, branch: 'main' }]) {
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
  const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
  // The roots lie in the system's temporary folder, which is %TEMP% on Windows: no %TEMP% mark in these snapshots.
  const module = checksHandlers({ gate: new GateReader({ home }), prs: new PrTracker({ run }), worktrees: async (root) => worktrees(root), insideTemp: () => false }, anyProject, fullScope)
  await registerIpc(ipc, { modules: { './checks.ts': async () => module }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
  return async (input: unknown): Promise<IpcResult<unknown>> => {
    const listener = handlers.get(`${IPC_CHANNEL_PREFIX}checks.get`)!
    return (await listener({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
  }
}

describe('checks.get', () => {
  // The schema refuses all but one; `main` has the shape of a branch, and the handler refuses it.
  const INVALID = /checks\.get: invalid input/
  it.each([
    [undefined, INVALID],
    [{ root: 'relative', branches: [] }, INVALID],
    [{ root: '/r' }, INVALID],
    [{ root: '/r', branches: 'demo/01' }, INVALID],
    [{ root: '/r', branches: ['main'] }, /main is not the branch of a Ticket of this Project/],
    [{ root: '/r', branches: ['--repo=evil/x'] }, INVALID],
    [{ root: '/r', branches: ['demo/01 --web'] }, INVALID],
    [{ root: '/r', branches: [42] }, INVALID],
  ])('refuses %j without running gh', async (input, reason) => {
    let count = 0
    const call = await ipcOver(() => {
      count += 1
      return Promise.resolve('[]')
    }, await tempDir())
    const result = await call(input)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error).toMatch(reason)
    expect(count).toBe(0)
  })

  it('answers the parsed snapshot: extra keys of the input and of gh’s answer do not get through', async () => {
    const home = await tempDir()
    const root = await tempDir()
    await mkdir(join(home, 'gate', 'state'), { recursive: true })
    const seen: string[][] = []
    const call = await ipcOver((args) => {
      seen.push([...args])
      return Promise.resolve(JSON.stringify([{ ...pull(7, 'demo/07'), secret: 'token', author: { login: 'x' } }]))
    }, home)
    const result = await call({ root, branches: ['demo/07'], extra: 'dropped' })
    expect(result).toEqual({
      ok: true,
      value: {
        root,
        worktrees: [{ path: root, branch: 'main', gate: { outcome: 'none', source: 'none', at: null } }],
        pulls: [{ number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', branch: 'demo/07', ci: null, verdict: null }],
        gh: { available: true, error: null, intervalMs: 60_000 },
      },
    })
    expect(seen).toHaveLength(1)
  })

  it('looks up the PR of a worktree’s Ticket branch itself, though the renderer did not ask for it', async () => {
    const home = await tempDir()
    const root = await tempDir()
    const worktree07 = join(root, '.claude', 'worktrees', '07')
    const seen: string[][] = []
    const call = await ipcOver(
      (args) => {
        seen.push([...args])
        // demo/07 is not among the listed PRs; only a lookup of that branch finds it.
        return Promise.resolve(JSON.stringify(args.includes('--head') && args[args.indexOf('--head') + 1] === 'demo/07' ? [pull(7, 'demo/07')] : [pull(1, 'other/01')]))
      },
      home,
      (each) => [
        { path: each, branch: 'main' },
        { path: worktree07, branch: 'demo/07' },
        { path: join(each, '.claude', 'worktrees', 'scratch'), branch: 'feature-x' },
      ],
    )
    const result = (await call({ root, branches: [] })) as IpcResult<ChecksSnapshot>
    expect(seen.map((args) => (args.includes('--head') ? args[args.indexOf('--head') + 1] : 'list'))).toEqual(['list', 'demo/07'])
    expect(result.ok && pullOfTicket(result.value, { epic: 'demo', num: 7 })?.number).toBe(7)
  })

  it('drops keys a handler adds beyond the contract', async () => {
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
    const leaky = checksHandlers({
      gate: { read: async (_root: string, worktrees: { path: string; branch: string | null }[]) => worktrees.map((each) => ({ ...each, gate: { outcome: 'green', source: 'marker', at: null, file: '/secret' } })) } as unknown as GateReader,
      prs: { read: async () => ({ pulls: [], gh: { available: true, error: null, intervalMs: 60_000, token: 't' } }) } as unknown as PrTracker,
      worktrees: async (root) => [{ path: root, branch: 'main', head: 'abc' } as { path: string; branch: string }],
      // No %TEMP% mark, whatever the user's %TEMP% is: the snapshot is compared whole.
      insideTemp: () => false,
    }, anyProject, fullScope)
    await registerIpc(ipc, { modules: { './checks.ts': async () => leaky }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
    const result = (await handlers.get(`${IPC_CHANNEL_PREFIX}checks.get`)!({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, { root: '/r', branches: [] })) as IpcResult<ChecksSnapshot>
    // The handler resolves the root: `/r` on macOS and Linux, `C:\r` on Windows.
    const root = resolve('/r')
    expect(result).toEqual({
      ok: true,
      value: { root, worktrees: [{ path: root, branch: 'main', gate: { outcome: 'green', source: 'marker', at: null } }], pulls: [], gh: { available: true, error: null, intervalMs: 60_000 } },
    })
  })
})

// ── the Project's GitHub account (worfy-week ticket 01, ADR-0020) ────────────
//
// gh runs with GH_TOKEN of the account the Project's Profile names (`github.account`), taken with
// `gh auth token -u <account>`; the global gh account is never switched. Here `bin/profile` (a link
// to the canned script, with its answer next to it in a temporary folder) and `gh` are shell stubs:
// the gh stub records GH_TOKEN and its arguments, and knows one logged-in account.

const ACCOUNT = 'IDSAD-XL'
const TOKEN = `gho_${'TestToken0123456789abcdef'}`
const LIST = ['pr', 'list', '--state', 'all', '--limit', '100', '--json', JSON_FIELDS]
const lookup = (branch: string) => ['pr', 'list', '--state', 'all', '--head', branch, '--limit', '1', '--json', JSON_FIELDS]

/**
 * A gh that logs `<GH_TOKEN or <unset>>\t<arg>\t<arg>…` and is logged in only as GH_STUB_ACCOUNT,
 * when GH_STUB_TOKEN is set. A file of test/fixtures, like `bin/profile` (CANNED): macOS checks every
 * new executable file on its first run, one at a time for the whole machine, and a new script per
 * test made the tests of a loaded full run time out at 15 s (worfy-polish ticket 30). A `.mjs`
 * script, which worfy starts under its own Node on every system (src/main/program.ts): Windows
 * cannot start a `#!/bin/sh` one (worfy-windows ticket 14).
 */
const GH_ACCOUNT_STUB = join(import.meta.dirname, '..', 'fixtures', 'gh', 'gh-account.mjs')
/** The canned Harness script: answers from the files next to its link (test/fixtures/harness-stub/canned). */
const CANNED = join(import.meta.dirname, '..', 'fixtures', 'harness-stub', 'canned')

interface GhCall {
  /** GH_TOKEN as gh saw it; null when it was not set. */
  token: string | null
  args: string[]
}

type ProfileAnswer = { code: number; stdout?: string; stderr?: string } | 'no script'

/** A Project, a Claude home whose bin/profile gives `profile`, and the gh stub; `gh.shellToken` is a GH_TOKEN of the login shell itself. */
async function accountWorld(profile: ProfileAnswer, gh: { token?: string; shellToken?: string } = {}) {
  const dir = await tempDir()
  const root = join(dir, 'project')
  const home = join(dir, 'claude-home')
  await mkdir(root)
  await mkdir(join(home, 'bin'), { recursive: true })
  const profileLog = join(dir, 'profile-calls.txt')
  if (profile !== 'no script') {
    const script = join(home, 'bin', 'profile')
    await symlink(CANNED, script)
    await writeFile(`${script}.out`, profile.stdout ?? '')
    await writeFile(`${script}.err`, profile.stderr ?? '')
    await writeFile(`${script}.code`, String(profile.code))
    await writeFile(`${script}.log`, profileLog)
  }
  const command = GH_ACCOUNT_STUB
  await writeFile(join(dir, 'prs.json'), JSON.stringify([pull(1, 'demo/01')]))
  const ghLog = join(dir, 'gh-calls.txt')
  // The login shell's PATH as far as the profile script goes: node is on it (worfy runs the script as `node <script>`).
  const env: Record<string, string> = scriptsEnv([NODE_DIR, '/usr/bin', '/bin'], { HOME: dir, USERPROFILE: dir, GH_STUB_LOG: ghLog, GH_STUB_DIR: dir, GH_STUB_ACCOUNT: ACCOUNT })
  if (gh.token !== undefined) env.GH_STUB_TOKEN = gh.token
  if (gh.shellToken !== undefined) env.GH_TOKEN = gh.shellToken
  const logged: string[] = []
  const calls = async (): Promise<GhCall[]> =>
    (await readFile(ghLog, 'utf8').catch(() => ''))
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [token = '', ...args] = line.split('\t')
        return { token: token === '<unset>' ? null : token, args }
      })
  const profileCalls = async (): Promise<string[]> => (await readFile(profileLog, 'utf8').catch(() => '')).split('\n').filter(Boolean)
  const tracker = (now: () => number = () => 0) =>
    appPrTracker({ claudeHome: home, command, env: () => Promise.resolve({ ...env }), profileEnv: () => Promise.resolve({ ...env }), log: (message) => void logged.push(message), now })
  return { dir, root, home, command, env, logged, calls, profileCalls, tracker }
}

describe("gh with the Project's GitHub account", () => {
  it('every gh pr list of a Project whose Profile names an account goes with GH_TOKEN from `gh auth token -u <account>`', async () => {
    const world = await accountWorld({ code: 0, stdout: `${ACCOUNT}\n` }, { token: TOKEN })
    const read = await world.tracker().read(world.root, ['demo/02'])
    expect(read.gh).toEqual({ available: true, error: null, intervalMs: 60_000 })
    expect(read.pulls.map((each) => each.number)).toEqual([1])

    const calls = await world.calls()
    const lists = calls.filter((call) => call.args[0] === 'pr')
    expect(lists.map((call) => call.args)).toEqual([LIST, lookup('demo/02')])
    for (const call of lists) expect(call.token).toBe(TOKEN)
    // The token is asked of gh for the Profile's account, before any pr list, with no token of worfy's own.
    expect(calls[0]).toEqual({ token: null, args: ['auth', 'token', '-u', ACCOUNT] })
    expect(await world.profileCalls()).toEqual([`profile -C ${world.root} --field github.account in ${world.root}`])
    expect(world.logged).toEqual([])
  })

  it('gh sees from worfy only `auth token -u <account>` and `pr list`, read after read', async () => {
    const world = await accountWorld({ code: 0, stdout: `${ACCOUNT}\n` }, { token: TOKEN })
    let now = 0
    const tracker = world.tracker(() => now)
    for (let index = 0; index < 3; index += 1) {
      await tracker.read(world.root, ['demo/02', 'demo/03'])
      now += 6 * 60_000
    }
    const calls = await world.calls()
    expect(calls.filter((call) => call.args[0] === 'pr')).toHaveLength(9)
    for (const call of calls) {
      if (call.args[0] === 'pr') {
        expect(call.args.slice(0, 2)).toEqual(['pr', 'list'])
        expect(call.token).toBe(TOKEN)
      } else {
        expect(call.args).toEqual(['auth', 'token', '-u', ACCOUNT])
      }
    }
    // One token per read that runs gh, not one per gh call.
    expect(calls.filter((call) => call.args[0] === 'auth')).toHaveLength(3)
  })

  it.each<[string, ProfileAnswer, RegExp]>([
    ['exit code 3 (no registered project)', { code: 3, stderr: 'profile: not in a registered project' }, /no registered project.*exit code 3/],
    ['exit code 4 (no such field)', { code: 4, stderr: 'profile: field "github.account" is absent' }, /no github\.account field \(profile exit code 4\)/],
    ['a field that is null', { code: 0, stdout: 'null\n' }, /github\.account is null/],
    ['no script', 'no script', /no profile script at /],
    // No registry in the world's home: a Harness without a Project yet, whose bin/profile exits 1.
    ['a failing script', { code: 1, stderr: 'registry is broken' }, /failed with exit code 1: registry is broken/],
  ])('no account (%s): gh runs as before, without a GH_TOKEN of worfy, and the reason is one log line', async (_case, profile, reason) => {
    const world = await accountWorld(profile, { token: TOKEN })
    let now = 0
    const tracker = world.tracker(() => now)
    const read = await tracker.read(world.root, ['demo/02'])
    expect(read.gh.available).toBe(true)
    expect(await world.calls()).toEqual([
      { token: null, args: LIST },
      { token: null, args: lookup('demo/02') },
    ])
    expect(world.logged).toHaveLength(1)
    // The root as text, not as a pattern: on Windows its backslashes would read as escapes.
    const start = `[profile] GitHub account for ${world.root}: none, gh runs with the login shell's own account, because `
    expect(world.logged[0]?.slice(0, start.length)).toBe(start)
    expect(world.logged[0]).toMatch(reason)

    // The next read logs the same reason again only if it changed.
    now = 60_000
    await tracker.read(world.root, [])
    expect(world.logged).toHaveLength(1)
  })

  it("a Profile that could not be read is a failed read: as of a gh that failed; gh is not run as anyone else, and the log says nothing of gh's own account (worfy-polish 429)", async () => {
    const world = await accountWorld({ code: 0, stdout: `${ACCOUNT}\n` }, { token: TOKEN, shellToken: 'shell-token' })
    let now = 0
    const tracker = world.tracker(() => now)
    const good = await tracker.read(world.root, [])
    expect(good.pulls.map((each) => each.number)).toEqual([1])
    const calls = (await world.calls()).length
    await mkdir(join(world.dir, '.claude', 'gate'), { recursive: true })
    await writeFile(join(world.dir, '.claude', 'gate', 'config.json'), '{"repos":[')
    const script = join(world.home, 'bin', 'profile')
    await writeFile(`${script}.code`, '1')
    await writeFile(`${script}.err`, 'registry is broken')
    now = 60_000
    const failed = await tracker.read(world.root, ['demo/02'])
    expect(failed.gh.available).toBe(false)
    expect(failed.gh.error).toContain('GitHub account could not be read from its Profile: the profile script failed with exit code 1: registry is broken')
    expect(await world.calls()).toHaveLength(calls)
    expect(world.logged).toEqual([])
    await writeFile(`${script}.code`, '0')
    now += failed.gh.intervalMs
    expect(await tracker.read(world.root, [])).toMatchObject({ pulls: good.pulls, gh: { available: true, error: null } })
    expect((await world.calls()).filter((each) => each.args[0] === 'pr').map((each) => each.token)).toEqual([TOKEN, TOKEN])
  })

  it("no account: the login shell's own GH_TOKEN reaches gh untouched", async () => {
    const world = await accountWorld({ code: 4 }, { token: TOKEN, shellToken: 'shell-token' })
    await world.tracker().read(world.root, [])
    expect(await world.calls()).toEqual([{ token: 'shell-token', args: LIST }])
  })

  it("an account replaces the login shell's own GH_TOKEN for pr list", async () => {
    const world = await accountWorld({ code: 0, stdout: `${ACCOUNT}\n` }, { token: TOKEN, shellToken: 'shell-token' })
    await world.tracker().read(world.root, [])
    expect((await world.calls()).filter((call) => call.args[0] === 'pr')).toEqual([{ token: TOKEN, args: LIST }])
  })

  it('an account gh has no login for: «gh unavailable» naming the account and gh auth login, and no pr list from the global account', async () => {
    const world = await accountWorld({ code: 0, stdout: `${ACCOUNT}\n` })
    let now = 0
    const tracker = world.tracker(() => now)
    const read = await tracker.read(world.root, ['demo/02'])
    expect(read.pulls).toEqual([])
    expect(read.gh.available).toBe(false)
    expect(read.gh.intervalMs).toBe(120_000)
    expect(read.gh.error).toContain(ACCOUNT)
    expect(read.gh.error).toContain('gh auth login')
    expect(await world.calls()).toEqual([{ token: null, args: ['auth', 'token', '-u', ACCOUNT] }])

    // The doubled interval holds for the token too: nothing runs before it passes.
    now = 119_999
    await tracker.read(world.root, ['demo/02'])
    expect(await world.calls()).toHaveLength(1)
    now = 120_000
    await tracker.read(world.root, ['demo/02'])
    expect((await world.calls()).map((call) => call.args[0])).toEqual(['auth', 'auth'])
  })

  it.each([
    ['nothing', ''],
    ['two words', `${TOKEN} more`],
  ])('`gh auth token -u` that prints %s: no token, and the output is not quoted in the reason', async (_case, printed) => {
    const asked: string[][] = []
    const auth = accountAuth({ account: () => Promise.resolve(ACCOUNT), run: (args) => (asked.push([...args]), Promise.resolve(`${printed}\n`)) })
    const refusal = await auth('/r').then(
      () => null,
      (error: unknown) => (error as Error).message,
    )
    expect(asked).toEqual([['auth', 'token', '-u', ACCOUNT]])
    expect(refusal).toBe(`gh auth token -u ${ACCOUNT} printed no token; run \`gh auth login\` and sign in as ${ACCOUNT}`)
  })

  // worfy-polish 436: only gh's own answer that it has no such login is a sign-in to repair.
  describe('why the account gives no token', () => {
    const reasonOf = async (run: GhRunner): Promise<string> =>
      accountAuth({ account: () => Promise.resolve(ACCOUNT), run })(await tempDir()).then(
        () => 'a token',
        (error: unknown) => (error as Error).message,
      )

    it('gh is not installed: "gh not found", no refused sign-in', async () => {
      const reason = await reasonOf(ghRunner({ command: join(await tempDir(), 'no-such-gh.mjs') }))
      expect(reason).toContain('gh not found')
      expect(reason).not.toContain('no gh login')
      expect(isSignInFailure(reason)).toBe(false)
    })

    it('gh gives no answer in time: the reason says so, no refused sign-in', async () => {
      const silent = join(await tempDir(), 'silent-gh.mjs')
      await writeFile(silent, 'setInterval(() => undefined, 1_000)\n')
      const reason = await reasonOf(ghRunner({ command: silent, timeoutMs: 500 }))
      expect(reason).toBe(`gh auth token -u ${ACCOUNT} failed: gh gave no answer in 0.5 s`)
      expect(isSignInFailure(reason)).toBe(false)
    })

    it('gh fails for another reason: its own words, no refused sign-in', async () => {
      const reason = await reasonOf(() => Promise.reject(new Error("unknown shorthand flag: 'u' in -u")))
      expect(reason).toBe(`gh auth token -u ${ACCOUNT} failed: unknown shorthand flag: 'u' in -u`)
      expect(isSignInFailure(reason)).toBe(false)
    })

    it('gh has no such login: the refused sign-in, with the way to sign in', async () => {
      const reason = await reasonOf(ghWorld(join(await tempDir(), 'gh'), { accounts: [] }).run)
      expect(reason).toBe(`no gh login for ${ACCOUNT}, the Project's GitHub account: no oauth token found for github.com account ${ACCOUNT}; run \`gh auth login\` and sign in as ${ACCOUNT}`)
      expect(isSignInFailure(reason)).toBe(true)
    })

    it('checks.get says `gh unavailable` without gh, and `GitHub sign-in` for a login that is missing or expired', async () => {
      const read = async (gh: { token?: string }, over: (env: Record<string, string>) => string | undefined) => {
        const world = await accountWorld({ code: 0, stdout: `${ACCOUNT}\n` }, gh)
        const command = over(world.env) ?? world.command
        const prs = appPrTracker({ claudeHome: world.home, command, env: () => Promise.resolve({ ...world.env }), profileEnv: () => Promise.resolve({ ...world.env }), log: () => undefined })
        const [handler] = checksHandlers({ gate: new GateReader({ home: await tempDir() }), prs, worktrees: async (root) => [{ path: root, branch: 'demo/01' }] }, anyProject, fullScope)
        return ((await handler!.handle({ root: world.root, branches: [] } as never, { event: {} } as never)) as ChecksSnapshot).gh
      }
      const missing = await read({ token: TOKEN }, (env) => join(env.HOME!, 'no-such-gh.mjs'))
      expect(missing).toMatchObject({ available: false, error: expect.stringContaining('gh not found') })
      expect(missing.signInFailed).toBeUndefined()
      expect(await read({}, () => undefined)).toMatchObject({ available: false, signInFailed: true, error: expect.stringContaining(`no gh login for ${ACCOUNT}`) })
      // The login is there, GitHub no longer takes its token.
      const expired = await read({ token: TOKEN }, (env) => {
        env.GH_STUB_LIST_EXIT = '1'
        env.GH_STUB_LIST_STDERR = 'HTTP 401: Bad credentials (https://api.github.com/graphql)\n'
        return undefined
      })
      expect(expired).toMatchObject({ available: false, signInFailed: true, error: expect.stringContaining('HTTP 401') })
    })
  })

  it('no account: no gh call for a token and no environment added', async () => {
    let count = 0
    const auth = accountAuth({ account: () => Promise.resolve(null), run: () => ((count += 1), Promise.resolve(TOKEN)) })
    expect(await auth('/r')).toEqual({})
    expect(count).toBe(0)
  })

  it('an account on a GitHub Enterprise Server host: its token is asked of that host and goes in GH_ENTERPRISE_TOKEN; github.com stays GH_TOKEN (worfy-polish 148)', async () => {
    const corp = { login: 'corp', host: 'ghe.example.com', token: 'gho_corp_SECRET_0003' }
    const world = ghWorld(join(await tempDir(), 'gh'), { accounts: [corp, { login: ACCOUNT, token: TOKEN }] })
    const onHost = (host: string | null) => accountAuth({ account: () => Promise.resolve(host === 'ghe.example.com' ? corp.login : ACCOUNT), host: () => Promise.resolve(host), run: world.run })
    expect(await onHost('ghe.example.com')(world.dir)).toEqual({ GH_ENTERPRISE_TOKEN: corp.token })
    expect(await onHost('github.com')(world.dir)).toEqual({ GH_TOKEN: TOKEN })
    expect(await onHost(null)(world.dir)).toEqual({ GH_TOKEN: TOKEN })
    expect(world.calls()).toEqual([
      ['auth', 'token', '-u', 'corp', '--hostname', 'ghe.example.com'],
      ['auth', 'token', '-u', ACCOUNT],
      ['auth', 'token', '-u', ACCOUNT],
    ])
    // A data residency host (`*.ghe.com`) takes GH_TOKEN, as gh reads it there.
    expect(tokenVariable('octo.ghe.com')).toBe('GH_TOKEN')
    // No login for the account on the Enterprise host: the reason says how to sign in there.
    const missing = await accountAuth({ account: () => Promise.resolve(ACCOUNT), host: () => Promise.resolve('ghe.example.com'), run: world.run })(world.dir).then(
      () => null,
      (error: unknown) => (error as Error).message,
    )
    expect(missing).toContain(`no gh login for ${ACCOUNT}`)
    expect(missing).toContain(`gh auth login --hostname ghe.example.com`)
  })

  it('an account name that is not a GitHub login is not passed to gh', async () => {
    const world = await accountWorld({ code: 0, stdout: '--hostname\n' }, { token: TOKEN })
    const read = await world.tracker().read(world.root, [])
    expect(read.gh.available).toBe(true)
    expect(await world.calls()).toEqual([{ token: null, args: LIST }])
    expect(world.logged[0]).toMatch(/github\.account is not a GitHub login: "--hostname"/)
  })

  it('the token is in neither the checks snapshot nor the log, also when pr list fails', async () => {
    const world = await accountWorld({ code: 0, stdout: `${ACCOUNT}\n` }, { token: TOKEN })
    const home = await tempDir()
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
    const module = checksHandlers({ gate: new GateReader({ home }), prs: world.tracker(), worktrees: async (root) => [{ path: root, branch: 'demo/01' }] }, anyProject, fullScope)
    await registerIpc(ipc, { modules: { './checks.ts': async () => module }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
    const call = (input: unknown) => handlers.get(`${IPC_CHANNEL_PREFIX}checks.get`)!({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, input)
    const good = (await call({ root: world.root, branches: ['demo/02'] })) as IpcResult<ChecksSnapshot>
    expect(good.ok && good.value.pulls.map((each) => each.number)).toEqual([1])
    expect(JSON.stringify(good)).not.toContain(TOKEN)

    // pr list fails: its error is in the snapshot, the token is not.
    await writeFile(join(world.dir, 'prs.json'), 'not json')
    const failing = appPrTracker({ claudeHome: world.home, command: world.command, env: () => Promise.resolve({ ...world.env }), profileEnv: () => Promise.resolve({ ...world.env }), log: (message) => void world.logged.push(message) })
    const read = await failing.read(world.root, [])
    expect(read.gh.available).toBe(false)
    expect(JSON.stringify(read)).not.toContain(TOKEN)
    expect(world.logged.join('\n')).not.toContain(TOKEN)
  })

  it.each([
    ['with a reason in stderr', 'HTTP 401: Bad credentials (https://api.github.com/graphql)\nTry authenticating with:  gh auth login\n', /^HTTP 401: Bad credentials \(https:\/\/api\.github\.com\/graphql\)$/],
    ['with an empty stderr', '', /^Command failed: /],
  ])('gh pr list refused by gh %s: the checks snapshot has gh’s reason, not the token', async (_case, stderr, reason) => {
    const world = await accountWorld({ code: 0, stdout: `${ACCOUNT}\n` }, { token: TOKEN })
    world.env.GH_STUB_LIST_EXIT = '1'
    world.env.GH_STUB_LIST_STDERR = stderr
    const home = await tempDir()
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
    const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
    const module = checksHandlers({ gate: new GateReader({ home }), prs: world.tracker(), worktrees: async (root) => [{ path: root, branch: 'demo/01' }] }, anyProject, fullScope)
    await registerIpc(ipc, { modules: { './checks.ts': async () => module }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
    const result = (await handlers.get(`${IPC_CHANNEL_PREFIX}checks.get`)!({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, { root: world.root, branches: [] })) as IpcResult<ChecksSnapshot>
    expect(result.ok).toBe(true)
    const gh = result.ok ? result.value.gh : null
    expect(gh?.available).toBe(false)
    expect(gh?.error).toMatch(reason)
    // The refusal came from pr list itself, run with the account's token.
    expect((await world.calls()).filter((call) => call.args[0] === 'pr')).toEqual([{ token: TOKEN, args: LIST }])
    expect(JSON.stringify(result)).not.toContain(TOKEN)
    expect(world.logged.join('\n')).not.toContain(TOKEN)
  })

  it("the app's own checks handler reads the account with <WORFY_CLAUDE_HOME>/bin/profile and runs WORFY_GH with its token; nothing reaches the console", async () => {
    const world = await accountWorld({ code: 0, stdout: `${ACCOUNT}\n` }, { token: TOKEN })
    for (const [name, value] of Object.entries(world.env)) if (name !== 'PATH' && name !== 'HOME') vi.stubEnv(name, value)
    vi.stubEnv('WORFY_GH', world.command)
    vi.stubEnv('WORFY_CLAUDE_HOME', world.home)
    // The app's handler takes only a Project root or one of its repositories: world.root is the one Project.
    const data = await tempDir()
    await writeFile(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: 'project-00000001', name: 'project', path: world.root }], activeId: null }))
    vi.stubEnv('WORFY_DATA_DIR', data)
    const printed: string[] = []
    const spies = (['log', 'warn', 'error', 'info'] as const).map((method) => vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void printed.push(args.map(String).join(' '))))
    // The Harness scripts' environment of the test, not the real one: that one starts the developer's
    // login shell, whose PATH has no node under a temporary HOME (nvm's rc files are not read there).
    const scriptEnv = vi.fn(() => Promise.resolve(scriptsEnv([NODE_DIR, '/usr/bin', '/bin'], { HOME: world.dir })))
    try {
      vi.resetModules()
      vi.doMock('../../src/main/harness/script-env', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/main/harness/script-env')>()), harnessScriptEnv: scriptEnv }))
      const app = (await import('../../src/main/ipc/checks')).default
      const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
      const ipc: IpcMainLike = { handle: (channel, listener) => void handlers.set(channel, listener) }
      await registerIpc(ipc, { modules: { './checks.ts': async () => app }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
      const result = (await handlers.get(`${IPC_CHANNEL_PREFIX}checks.get`)!({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, { root: world.root, branches: [] })) as IpcResult<ChecksSnapshot>
      expect(result.ok && result.value.gh).toEqual({ available: true, error: null, intervalMs: 60_000 })
      expect(JSON.stringify(result)).not.toContain(TOKEN)
    } finally {
      for (const spy of spies) spy.mockRestore()
      vi.doUnmock('../../src/main/harness/script-env')
    }
    expect(scriptEnv).toHaveBeenCalled()
    // profile ran, with the mocked environment's node, and named the account the pr list went with.
    expect(await world.profileCalls()).toEqual([`profile -C ${world.root} --field github.account in ${world.root}`])
    expect((await world.calls()).filter((call) => call.args[0] === 'pr')).toEqual([{ token: TOKEN, args: LIST }])
    expect(printed.join('\n')).not.toContain(TOKEN)
  })
})

describe('the app PR tracker: WORFY_GH replaces only the gh program (worfy-harness ticket 45)', () => {
  it("with WORFY_GH set, bin/profile runs with the Harness scripts' environment and gh with worfy's own", async () => {
    const world = await accountWorld({ code: 0, stdout: `${ACCOUNT}\n` }, { token: TOKEN })
    // worfy's own environment: the gh stub's settings, and a PATH without node, so `node <profile>`
    // fails with it. The gh stub runs under worfy's own Node (src/main/program.ts), PATH or not.
    const processEnv = { ...world.env, PATH: join(world.dir, 'no-node'), WORFY_GH: world.command }
    // The Harness scripts' environment: node on PATH, none of the gh stub's settings, so a gh run with it fails.
    const scriptEnv = vi.fn(() => Promise.resolve(scriptsEnv([NODE_DIR, '/usr/bin', '/bin'], { HOME: world.dir })))
    const loginEnv = vi.fn(() => Promise.reject(new Error('the login shell environment is not for a gh stub')))
    const options = appPrOptions({ claudeHome: world.home, processEnv, loginEnv, scriptEnv })
    expect(options.command).toBe(world.command)

    const read = await appPrTracker({ ...options, log: (message) => void world.logged.push(message) }).read(world.root, ['demo/02'])
    expect(read.gh).toEqual({ available: true, error: null, intervalMs: 60_000 })
    expect(read.pulls.map((each) => each.number)).toEqual([1])
    // profile ran, so with node on its PATH, and named the account: gh asked its token and listed with it.
    expect(await world.profileCalls()).toEqual([`profile -C ${world.root} --field github.account in ${world.root}`])
    const calls = await world.calls()
    expect(calls[0]).toEqual({ token: null, args: ['auth', 'token', '-u', ACCOUNT] })
    expect(calls.filter((call) => call.args[0] === 'pr')).toEqual([
      { token: TOKEN, args: LIST },
      { token: TOKEN, args: lookup('demo/02') },
    ])
    expect(world.logged).toEqual([])
    expect(scriptEnv).toHaveBeenCalled()
    expect(loginEnv).not.toHaveBeenCalled()
  })

  it("without WORFY_GH, gh is `gh` with the login shell's environment, and bin/profile still runs with the Harness scripts' one", async () => {
    const processEnv = { PATH: '/worfy/own/bin', WHO: 'worfy' }
    const loginEnv = vi.fn(() => Promise.resolve({ PATH: '/login/bin', WHO: 'login shell' }))
    const scriptEnv = vi.fn(() => Promise.resolve({ PATH: '/scripts/bin', WHO: 'scripts' }))
    const options = appPrOptions({ claudeHome: '/claude', processEnv, loginEnv, scriptEnv })
    expect(options.command).toBeUndefined()
    expect(await options.env()).toEqual({ PATH: '/login/bin', WHO: 'login shell' })
    expect(await options.profileEnv()).toEqual({ PATH: '/scripts/bin', WHO: 'scripts' })
  })
})

// ── a Project over several repositories, Silent mode (worfy-harness ticket 23) ──
//
// Project `atalaya` is a folder above repositories `api` and `web` (ADR-0045). Its Tickets name
// their branch (`Branch:`, not `<epic>/<NN>`) and their repository (`Repo:`). gh answers by the
// folder it runs in: each repository has its own PRs.

const silentTicket = (num: number, branch: string | null, repo: string | null): Ticket => ({
  epic: 'atalaya',
  num,
  slug: `t${num}`,
  title: `Ticket ${num}`,
  statusRaw: 'claimed',
  state: 'work',
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
  branch,
  repo,
})

/**
 * A Silent-mode Project over the repositories `api` and `web`. With `apiIsProject`, `api` is also
 * added to worfy as a Project of its own, whose model names its own Ticket branch `own/b`.
 */
async function severalRepos({ apiIsProject = false, both = false }: { apiIsProject?: boolean; both?: boolean } = {}) {
  const workspace = await tempDir()
  const api = join(workspace, 'api')
  const web = join(workspace, 'web')
  const elsewhere = await tempDir()
  await mkdir(api)
  await mkdir(web)
  const tickets = [silentTicket(5, 'fix/x', 'api'), silentTicket(6, 'fix/y', 'web'), silentTicket(7, null, null)]
  // With `both`, Ticket 08 spans both repositories (ADR-0104): epic-status gives `repo` as its last Repo: line.
  if (both) tickets.push({ ...silentTicket(8, 'fix/both', 'web'), repos: ['api', 'web'] })
  const model: WorkflowModel = { root: workspace, epics: [{ epic: 'atalaya', hasSpec: true, hasMap: false, title: 'Atalaya' }], tickets, error: null, branchErrors: [] }
  const layout: ProjectLayout = {
    root: workspace,
    mode: 'silent',
    workflowFolder: workspace,
    ticketsRoot: join(workspace, '.scratch'),
    repos: [
      { name: 'api', path: api },
      { name: 'web', path: web },
    ],
    workspace,
    reason: null,
    failed: false,
  }
  const apiModel: WorkflowModel = { root: api, epics: [{ epic: 'b', hasSpec: true, hasMap: false, title: 'B' }], tickets: [silentTicket(1, 'own/b', null)], error: null, branchErrors: [] }
  const modelsAsked: string[] = []
  const scope: ChecksScope = {
    layout: async (root) => (root === workspace ? layout : fullLayout(root)),
    model: async (root) => {
      modelsAsked.push(root)
      return root === workspace ? model : apiIsProject && root === api ? apiModel : null
    },
  }
  const prsOf: Record<string, GhPull[]> = { [api]: [pull(11, 'fix/x'), pull(12, 'atalaya/07')], [web]: [pull(21, 'fix/y'), pull(22, 'atalaya/05')] }
  const ghCwds: string[] = []
  const run: GhRunner = (args, cwd) => {
    ghCwds.push(cwd)
    const prs = prsOf[cwd] ?? []
    const head = args.includes('--head') ? args[args.indexOf('--head') + 1] : null
    return Promise.resolve(JSON.stringify(head === null ? prs : prs.filter((each) => each.headRefName === head)))
  }
  const home = await tempDir()
  const worktreeX = join(home, 'worfy-harness', 'worktrees', 'atalaya', '05')
  const module = checksHandlers(
    {
      gate: new GateReader({ home }),
      prs: new PrTracker({ run }),
      worktrees: async (root) => (root === api ? [{ path: api, branch: 'main' }, { path: worktreeX, branch: 'fix/x' }] : [{ path: root, branch: 'main' }]),
    },
    () => (apiIsProject ? [{ path: workspace }, { path: api }] : [{ path: workspace }]),
    scope,
  )
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
  await registerIpc({ handle: (channel, listener) => void handlers.set(channel, listener) }, { modules: { './checks.ts': async () => module }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) })
  const callFrom = async (sender: unknown, channel: string, input: unknown): Promise<IpcResult<unknown>> =>
    (await handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)!({ senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
  const call = (channel: string, input: unknown): Promise<IpcResult<unknown>> => callFrom(undefined, channel, input)
  /** A call from a Linked machine: a client without a window has a string id (src/main/link/caller.ts). */
  const callLinked = (channel: string, input: unknown): Promise<IpcResult<unknown>> => callFrom({ id: 'link:machine/1' }, channel, input)
  return { workspace, api, web, elsewhere, tickets, worktreeX, ghCwds, modelsAsked, call, callLinked }
}

describe('checks in a Project over several repositories and in Silent mode (worfy-harness ticket 23)', () => {
  it('a Ticket with branch fix/x finds its PR, CI and worktree by that branch', () => {
    const ticket = { epic: 'atalaya', num: 5, branch: 'fix/x' }
    const snapshot: ChecksSnapshot = {
      root: '/r',
      worktrees: [
        { path: '/r', branch: 'main', gate: { outcome: 'none', source: 'none', at: null } },
        { path: '/h/worktrees/atalaya/09', branch: 'fix/x', gate: { outcome: 'green', source: 'marker', at: null } },
      ],
      pulls: [{ number: 3, url: 'https://github.com/o/r/pull/3', state: 'OPEN', branch: 'fix/x', ci: 'passing', verdict: null }],
      gh: { available: true, error: null, intervalMs: 60_000 },
    }
    expect(pullOfTicket(snapshot, ticket)?.number).toBe(3)
    expect(pullOfTicket(snapshot, { epic: 'atalaya', num: 5 })).toBeNull()
    expect(worktreeOfTicket(snapshot, ticket, [ticket])?.path).toBe('/h/worktrees/atalaya/09')
    // Ticket 09 by the folder number: the folder's branch is Ticket 05's, so it is not 09's tree.
    const nine = { epic: 'atalaya', num: 9, branch: null }
    expect(worktreeOfTicket(snapshot, nine, [ticket, nine])).toBeNull()
    // The tree outside the repository is found by its folder when its branch names no Ticket.
    const unnamed: ChecksSnapshot = { ...snapshot, worktrees: [{ path: '/h/worktrees/atalaya/09', branch: 'wip', gate: { outcome: 'red', source: 'marker', at: null } }] }
    expect(worktreeOfTicket(unnamed, nine, [ticket, nine])?.gate.outcome).toBe('red')
  })

  it('each repository is asked on its own: Tickets of different repositories do not take each other\'s PRs', async () => {
    const world = await severalRepos()
    const [t5, t6] = world.tickets
    const api = (await world.call('checks.get', { root: world.api, branches: ['fix/x'] })) as IpcResult<ChecksSnapshot>
    const web = (await world.call('checks.get', { root: world.web, branches: ['fix/y'] })) as IpcResult<ChecksSnapshot>
    if (!api.ok || !web.ok) throw new Error(`refused: ${JSON.stringify([api, web])}`)
    expect(pullOfTicket(api.value, t5!)?.number).toBe(11)
    expect(pullOfTicket(web.value, t6!)?.number).toBe(21)
    // Ticket 06 is web's: api's snapshot has nothing of it. Ticket 05 is api's: its PR is #11 there,
    // though web has a PR on atalaya/05 (#22) — the renderer never looks for Ticket 05 in web's snapshot.
    expect(pullOfTicket(api.value, t6!)).toBeNull()
    expect(api.value.pulls.map((each) => each.number)).not.toContain(22)
    expect(worktreeOfTicket(api.value, t5!, world.tickets)?.path).toBe(world.worktreeX)
    expect(new Set(world.ghCwds)).toEqual(new Set([world.api, world.web]))
    expect(world.modelsAsked.every((root) => root === world.workspace)).toBe(true)
  })

  it('looks up the PR of a worktree on a branch the model names, though the renderer did not ask for it', async () => {
    const world = await severalRepos()
    const result = (await world.call('checks.get', { root: world.api, branches: [] })) as IpcResult<ChecksSnapshot>
    expect(result.ok && result.value.pulls.map((each) => each.branch).sort()).toEqual(['atalaya/07', 'fix/x'])
  })

  it('refuses a root that is neither the Project root nor one of its repositories, without running gh or git', async () => {
    const world = await severalRepos()
    for (const root of [world.elsewhere, join(world.api, 'src'), '/']) {
      const result = await world.call('checks.get', { root, branches: [] })
      expect(result.ok, root).toBe(false)
      expect(!result.ok && result.error).toMatch(/neither the root of a Project nor one of its repositories/)
    }
    expect(world.ghCwds).toEqual([])
    expect((await world.call('checks.get', { root: world.workspace, branches: [] })).ok).toBe(true)
  })

  it('refuses a branch the model does not name as a Ticket branch of that repository; <epic>/<NN> passes as before', async () => {
    const world = await severalRepos()
    for (const [root, branch] of [
      [world.api, 'fix/z'],
      [world.api, 'fix/y'],
      [world.web, 'fix/x'],
      [world.api, 'main'],
    ] as const) {
      const result = await world.call('checks.get', { root, branches: [branch] })
      expect(result.ok, `${root} ${branch}`).toBe(false)
      expect(!result.ok && result.error).toMatch(/is not the branch of a Ticket of this Project/)
    }
    expect(world.ghCwds).toEqual([])
    expect((await world.call('checks.get', { root: world.web, branches: ['fix/y', 'atalaya/05'] })).ok).toBe(true)
    // Still refused by the schema: a dash first, whitespace, more than 200 characters.
    for (const branch of ['-x', 'fix/x --web', 'a'.repeat(201)]) expect((await world.call('checks.get', { root: world.api, branches: [branch] })).ok, branch).toBe(false)
  })

  it('checks.repos names the mode and the repositories of a Project root, and refuses anything else', async () => {
    const world = await severalRepos()
    expect(await world.call('checks.repos', { root: world.workspace, extra: 1 })).toEqual({
      ok: true,
      value: {
        mode: 'silent',
        repos: [
          { name: 'api', path: world.api },
          { name: 'web', path: world.web },
        ],
      },
    })
    for (const root of [world.api, world.elsewhere]) expect((await world.call('checks.repos', { root })).ok, root).toBe(false)
    expect((await world.call('checks.repos', { root: 'relative' })).ok).toBe(false)
  })
})

describe('checks.get for a Ticket over several repositories (worfy-multi-repo-ticket 06, ADR-0104)', () => {
  it('takes its Branch: in every repository its Repo: lines name, not only in the last one', async () => {
    const world = await severalRepos({ both: true })
    for (const root of [world.api, world.web]) {
      const result = await world.call('checks.get', { root, branches: ['fix/both'] })
      expect(result.ok, root).toBe(true)
    }
    expect(new Set(world.ghCwds)).toEqual(new Set([world.api, world.web]))
    // A Ticket of one repository is still refused in the other.
    const refused = await world.call('checks.get', { root: world.web, branches: ['fix/x'] })
    expect(!refused.ok && refused.error).toMatch(/is not the branch of a Ticket of this Project/)
  })

  it('without the Ticket over both, its branch is refused in api as before', async () => {
    const world = await severalRepos()
    const result = await world.call('checks.get', { root: world.api, branches: ['fix/both'] })
    expect(!result.ok && result.error).toMatch(/is not the branch of a Ticket of this Project/)
  })
})

describe('checks.get knows which Project asks: a repository that is also a Project of its own', () => {
  it('a Project over several repositories asks about its repository B, which is also a Project: the snapshot comes with B\'s PRs by the Branch: of its Ticket', async () => {
    const world = await severalRepos({ apiIsProject: true })
    const [t5] = world.tickets
    const result = (await world.call('checks.get', { project: world.workspace, root: world.api, branches: ['fix/x'] })) as IpcResult<ChecksSnapshot>
    if (!result.ok) throw new Error(`refused: ${result.error}`)
    expect(result.value.root).toBe(world.api)
    expect(pullOfTicket(result.value, t5!)?.number).toBe(11)
    expect(worktreeOfTicket(result.value, t5!, world.tickets)?.path).toBe(world.worktreeX)
    // The branches and the repository of Tickets come from the model of the Project that asks.
    expect(world.modelsAsked).toEqual([world.workspace])
    expect(world.ghCwds).toEqual([world.api])
    // B's own Canvas asks with its own Project: the branches of B's model, not of the one above.
    expect((await world.call('checks.get', { project: world.api, root: world.api, branches: ['own/b'] })).ok).toBe(true)
    expect((await world.call('checks.get', { project: world.api, root: world.api, branches: ['fix/x'] })).ok).toBe(false)
  })

  it('without `project` the call goes as before: the root that is a Project answers for itself, so the branch of the Project above is refused', async () => {
    const world = await severalRepos({ apiIsProject: true })
    const result = await world.call('checks.get', { root: world.api, branches: ['fix/x'] })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error).toMatch(/fix\/x is not the branch of a Ticket of this Project/)
    expect((await world.call('checks.get', { root: world.api, branches: ['own/b'] })).ok).toBe(true)
    expect((await world.call('checks.get', { root: world.web, branches: ['fix/y'] })).ok).toBe(true)
  })

  it('refuses a root that is not a folder of the Project that asks, without running gh or git', async () => {
    const world = await severalRepos({ apiIsProject: true })
    for (const [project, root] of [
      [world.api, world.web],
      [world.api, world.workspace],
      [world.workspace, world.elsewhere],
      [world.workspace, join(world.api, 'src')],
    ] as const) {
      const result = await world.call('checks.get', { project, root, branches: [] })
      expect(result.ok, `${project} ${root}`).toBe(false)
      expect(!result.ok && result.error).toMatch(/is not a folder of the Project/)
    }
    expect(world.ghCwds).toEqual([])
  })

  it('takes as `project` only a Project of this Machine, from a window and from a Linked machine', async () => {
    const world = await severalRepos({ apiIsProject: true })
    // A folder that is not a Project, though it holds the root: refused, gh and git never run.
    for (const [project, root] of [
      [world.elsewhere, world.elsewhere],
      [join(world.workspace, 'web'), world.web],
      ['/', world.api],
    ] as const) {
      for (const call of [world.call, world.callLinked]) {
        const result = await call('checks.get', { project, root, branches: [] })
        expect(result.ok, `${project} ${root}`).toBe(false)
        expect(!result.ok && result.error).toMatch(/is not a Project of this Machine|outside the Projects of this Machine/)
      }
    }
    expect(world.ghCwds).toEqual([])
    // A Linked machine asks with a Project of this Machine as a window does.
    expect((await world.callLinked('checks.get', { project: world.workspace, root: world.api, branches: ['fix/x'] })).ok).toBe(true)
    // Still an absolute path, like `root`.
    expect((await world.call('checks.get', { project: 'relative', root: world.api, branches: [] })).ok).toBe(false)
  })
})
