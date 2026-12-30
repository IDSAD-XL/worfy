// Pull requests and CI of a Project's Ticket branches, read with `gh` (ticket 17).
//
// One `gh pr list --state all --limit 100` per interval (60 s) in the Project's root: without
// `--limit`, gh returns only the 30 latest PRs, which is too few for a busy repository. A Ticket
// branch missing from that list is looked up on its own with `--head <branch> --limit 1`, at most
// once per 5 minutes per branch. `--head` matches the branch name exactly; a `--search head:<branch>`
// query would match by prefix (`demo/1` finds `demo/18`), and with `--limit 1` that other branch's PR
// would hide the one sought. A PR from the fork of somebody else is given with the mark `foreignFork`: its branch ties it
// to no Ticket (./own-pull.ts, worfy-polish ticket 593). A lookup that met one asks once more for FORK_LOOKUP_LIMIT PRs of
// that branch, as the own one may be behind it. While gh never said which account it runs as, `branchErrors` names each
// asked branch whose only PRs are of such a fork. When the list fails (gh not installed, not logged in, no network)
// the answer is "gh unavailable" and the interval doubles, up to MAX_INTERVAL_MS; the first
// success brings it back to the base interval. A failing lookup of one branch does not fail the
// Project (worfy-polish ticket 68): the PRs of the list are still given, the branch keeps the PRs of its
// last answer and waits its own interval, doubled after each failure in a row, and the read names it
// in `branchErrors`; no more lookups run in that read. A lookup that meets GitHub's rate limit also
// doubles the Project's interval from that moment: neither the list nor any lookup runs until it
// ends. Failures are not logged one by one.
//
// When the Project's Profile names its GitHub account (ADR-0020, worfy-week ticket 01), every gh
// call of a read goes with GH_TOKEN of that account, taken once per read with
// `gh auth token -u <account>`: the global gh account belongs to the user and other sessions and
// is never switched. The token lives only in the environment of the gh child processes of that
// read; it is not kept between reads, logged or put into an answer.
//
// Read-only: the only gh commands a read runs are `gh pr list`, `gh auth token -u <account>` and, when a PR of a
// fork is met, `gh api user` (at most once a read, and once per 5 minutes while it answers);
// `gh()` lends the same account to the other read-only calls of the Stage (src/main/github/deployments.ts).
// Nothing is written to GitHub, to the Project, to the gh config or to the Claude home.
//
// The reviewer's verdict on the badges is the `review` mark on the PR's head commit (ADR-0067), not
// the text of its comments; the comments are still read for the narrow round's journal of Autopilot.
//
// Besides what the badges show, each PR keeps what its Stage needs (src/shared/workflow/pipeline.ts):
// the head SHA, `reviewDecision`, the merge commit and time, its CI checks one by one, and the
// agents' marks among its commit statuses. An older gh that does not give a field leaves it null.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { z } from 'zod'
import { NARROW_TEXT_MAX, type CiState, type GhStatus, type NarrowState, type PullRequest } from '../../shared/ipc/checks'
import type { CheckFact } from '../../shared/workflow/pipeline'
import { findVerdict } from '../../shared/workflow/verdict.mjs'
import { programStart, windowsProgramPath } from '../program'
import { AccountLogins, forkOwnerOf, isLastingRefusal, isOwnFork, OWN_PULL_FIELDS, pullHeadShape, RATE_LIMIT, type LoginAnswer } from './own-pull'

export const BASE_INTERVAL_MS = 60_000
export const SEARCH_INTERVAL_MS = 5 * 60_000
export const MAX_INTERVAL_MS = 32 * 60_000
export const LIST_LIMIT = 100
/** Branch searches started in one read, so a Project with many branches does not burst gh. */
export const SEARCHES_PER_READ = 10
/** The PRs of one branch asked for when the newest is from the fork of somebody else. */
export const FORK_LOOKUP_LIMIT = 10

export const FIELDS = `number,headRefName,state,url,statusCheckRollup,comments,headRefOid,reviewDecision,mergeCommit,mergedAt,baseRefName,${OWN_PULL_FIELDS}`

/** Variables a gh call gets on top of the runner's environment, e.g. GH_TOKEN of the Project's account. */
export type GhEnv = Readonly<Record<string, string>>

/**
 * What a gh call resolves: `stdout` (the default) — its stdout, and a non-zero exit rejects with a short reason;
 * `all` — stdout and stderr together, for a report meant for people that gh before 2.40 prints to stderr
 * (`gh auth status`, worfy-polish ticket 76); a non-zero exit rejects with a GhExitError that carries them. A gh
 * that does not start or runs out of time rejects either way.
 */
export type GhOutput = 'stdout' | 'all'

/** A gh call of output `all` that exited with a code other than 0: `output` is its stdout and stderr together. */
export class GhExitError extends Error {
  readonly output: string
  constructor(message: string, output: string) {
    super(message)
    this.output = output
  }
}

/** Runs `gh <args>` in `cwd`, with `env` added to its environment, and resolves its stdout; rejects with a short reason. */
export type GhRunner = (args: readonly string[], cwd: string, env?: GhEnv, output?: GhOutput) => Promise<string>

export interface GhRunnerOptions {
  /** The gh executable; by default WORFY_GH (appGhOverride), else `gh` from PATH. WORFY_GH points tests at a stub. */
  command?: string
  /** Where the default reads WORFY_GH: worfy's own environment. For tests. */
  processEnv?: Readonly<Record<string, string | undefined>>
  /** For tests: the system and the file check of a full Windows path. */
  platform?: NodeJS.Platform
  exists?: (path: string) => boolean
  /** Environment for gh, e.g. the login shell's (src/main/agent/env.ts) so PATH and auth are found. */
  env?: () => Promise<Record<string, string | undefined>>
  timeoutMs?: number
}

const firstLine = (text: string): string => text.trim().split('\n')[0]?.trim() ?? ''
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * The gh program worfy's own environment names in place of gh: WORFY_GH, unset when empty. A
 * runner or "Sign in with gh" given no program of its own takes it, so a caller that forgets
 * WORFY_GH still runs the stand-in in tests (worfy-windows ticket 80).
 */
export function appGhOverride(processEnv: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
  return processEnv.WORFY_GH || undefined
}

/**
 * On Windows, the override as the first-run checks read it (windowsProgramPath): a full path is that
 * file, `.exe` added when it has no extension. Throws "gh not found" for a path that is not a full
 * one or a missing file, and refuses a `.cmd`/`.bat`, which Node does not start without a shell. A
 * `.mjs` and a bare name pass.
 */
function windowsOverride(override: string | undefined, platform: NodeJS.Platform, exists: (path: string) => boolean): string | undefined {
  if (override === undefined || platform !== 'win32' || override.endsWith('.mjs')) return override
  const path = windowsProgramPath(override, exists)
  if (path.kind === 'name') return override
  // Not a full path, or no such file: by that rule there is no gh to run.
  if (path.kind === 'relative' || path.file === null) throw new Error(`gh not found (${override})`)
  if (/\.(?:cmd|bat)$/i.test(path.file)) throw new Error(`WORFY_GH must name gh.exe or a .mjs stand-in, not ${override}`)
  return path.file
}

/**
 * The default runner: gh as a child process, never through a shell. A `command` that is a `.mjs`
 * script (a stand-in in tests) runs under the Node of scriptRunner (src/main/program.ts).
 */
export function ghRunner(options: GhRunnerOptions = {}): GhRunner {
  const override = options.command ?? appGhOverride(options.processEnv)
  const command = override ?? 'gh'
  const platform = options.platform ?? process.platform
  return async (args, cwd, extra = {}, output = 'stdout') => {
    const program = windowsOverride(override, platform, options.exists ?? existsSync)
    const start = programStart(program, 'gh')
    const env = options.env ? await options.env() : process.env
    const timeout = options.timeoutMs ?? 30_000
    // A script started under the Node of scriptRunner: the system cannot say it is missing, Node would.
    const [script] = start.args
    if (script !== undefined && !existsSync(script)) throw new Error(`gh not found (${command})`)
    return new Promise((resolve, reject) => {
      execFile(
        start.file,
        [...start.args, ...args],
        { cwd, env: { ...env, ...extra, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', ...start.env }, encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (!error) return resolve(output === 'all' ? `${stdout}\n${stderr}` : stdout)
          const code = (error as NodeJS.ErrnoException).code
          // The system says ENOENT of a program that is not there and of a folder that is not there alike.
          if (code === 'ENOENT') return reject(new Error(existsSync(cwd) ? `gh not found (${command})` : `the folder ${cwd} does not exist: gh cannot run there`))
          // Ended by the time limit: Node's own message names only the command.
          const reason = firstLine(stderr) || (error.killed === true && code == null ? `gh gave no answer in ${timeout / 1000} s` : error.message)
          // An exit code is a number; a timeout, a signal or a too long output leave none.
          if (output === 'all' && typeof code === 'number') return reject(new GhExitError(reason, `${stdout}\n${stderr}`))
          reject(new Error(reason))
        },
      )
    })
  }
}

// ── the Project's account ────────────────────────────────────────────────────

/**
 * The extra environment gh gets for the Project at `root`; rejects when gh cannot be run as the
 * Project's account, and then no gh command of that read runs.
 */
export type GhAuth = (root: string) => Promise<GhEnv>

export interface AccountAuthOptions {
  /** The Project's GitHub account, or null when it has none (src/main/workflow/profile.ts). */
  account: (root: string) => Promise<string | null>
  /**
   * The host of the Project's repository, or null for github.com; github.com without it. A GitHub Enterprise
   * Server host keeps its logins apart from github.com's, so the token is asked of that host.
   */
  host?: (root: string) => Promise<string | null>
  /** The runner `gh auth token -u <account>` goes through: the same gh and environment as pr list. */
  run: GhRunner
}

/** gh's own words when it has no login for the account asked (`gh auth token -u`, exit 1). */
const NO_LOGIN = /\bno oauth token found\b/u

/** A token as gh prints it: one word, no whitespace. */
const TOKEN_SHAPE = /^\S+$/u

/**
 * The variable gh reads a token for `host` from: GH_TOKEN for github.com and its data residency hosts
 * (`*.ghe.com`), GH_ENTERPRISE_TOKEN for a GitHub Enterprise Server host, where gh does not look at GH_TOKEN.
 */
export function tokenVariable(host: string): 'GH_TOKEN' | 'GH_ENTERPRISE_TOKEN' {
  const name = host.toLowerCase()
  return name === 'github.com' || name.endsWith('.ghe.com') ? 'GH_TOKEN' : 'GH_ENTERPRISE_TOKEN'
}

/**
 * The token of the Project's account, from `gh auth token -u <account>` (with `--hostname` for a host other than
 * github.com), in the variable gh reads for that host (tokenVariable). Without an account, no
 * extra environment: gh runs as before, with the login shell's own account. With an account gh has
 * no login for, the read fails with a reason naming the account — falling back to the global
 * account would show another account's answer or the same refusal. Only gh's own answer that it has no
 * such login is "no gh login for …", which Health check takes as a refused sign-in (isSignInFailure): a gh
 * that is not installed or gave no answer in time said nothing about the login.
 */
export function accountAuth(options: AccountAuthOptions): GhAuth {
  return async (root): Promise<GhEnv> => {
    const account = await options.account(root)
    if (account === null) return {}
    const host = ((await options.host?.(root)) ?? 'github.com').toLowerCase()
    const onHost = host === 'github.com' ? [] : ['--hostname', host]
    const how = `run \`gh auth login${host === 'github.com' ? '' : ` --hostname ${host}`}\` and sign in as ${account}`
    let printed: string
    try {
      printed = await options.run(['auth', 'token', '-u', account, ...onHost], root)
    } catch (error) {
      // gh's own reason (no login, gh not found); it never contains a token.
      const reason = messageOf(error)
      if (!NO_LOGIN.test(reason)) throw new Error(`gh auth token -u ${account} failed: ${reason}`, { cause: error })
      throw new Error(`no gh login for ${account}, the Project's GitHub account: ${reason}; ${how}`, { cause: error })
    }
    const token = printed.trim()
    // The output is not quoted in the reason: it may be a token in an unexpected shape.
    if (!TOKEN_SHAPE.test(token)) throw new Error(`gh auth token -u ${account} printed no token; ${how}`)
    return { [tokenVariable(host)]: token }
  }
}

// ── the answer of gh ─────────────────────────────────────────────────────────

const checkSchema = z
  .object({
    __typename: z.string().optional(),
    context: z.string().nullish(),
    name: z.string().nullish(),
    workflowName: z.string().nullish().catch(null),
    status: z.string().nullish(),
    conclusion: z.string().nullish(),
    state: z.string().nullish(),
    startedAt: z.string().nullish().catch(null),
    completedAt: z.string().nullish().catch(null),
    detailsUrl: z.string().nullish().catch(null),
  })
  .loose()

const commentSchema = z.object({ body: z.string().catch(''), createdAt: z.string().optional().catch(undefined) }).loose()

const ghPullSchema = z
  .object({
    number: z.number().int().positive(),
    headRefName: z.string(),
    state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
    url: z.string(),
    statusCheckRollup: z.array(checkSchema).nullish().catch(null),
    comments: z.array(commentSchema).nullish().catch(null),
    headRefOid: z.string().nullish().catch(null),
    reviewDecision: z.string().nullish().catch(null),
    mergeCommit: z.object({ oid: z.string() }).loose().nullish().catch(null),
    mergedAt: z.string().nullish().catch(null),
    baseRefName: z.string().nullish().catch(null),
    ...pullHeadShape,
  })
  .loose()

const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR'])
const PENDING_STATES = new Set(['PENDING', 'EXPECTED'])

/**
 * The contexts of the agents' marks (ADR-0067): commit statuses that are not CI. `check/*` is every
 * `check/<name>`. The same list `harness/bin/ticket mark --contexts` prints; a contract test holds the two together.
 */
export const MARK_CONTEXTS = ['review', 'check/*', 'deploy'] as const

/** Whether a commit status context is one of the agents' marks (MARK_CONTEXTS): `review`, `check/<name>`, `deploy`. */
export const isMark = (context: string | null | undefined): boolean =>
  context != null && MARK_CONTEXTS.some((mark) => (mark.endsWith('/*') ? context.startsWith(mark.slice(0, -1)) && context.length > mark.length - 1 : context === mark))

/** A time of gh, ms since the epoch; NaN when gh gives none. */
export const checkTime = (time: string | null | undefined): number => Date.parse(realTime(time) ?? '')

/** What withoutReplacedRuns reads of a check. */
interface RunCheck {
  conclusion?: string | null | undefined
  startedAt?: string | null | undefined
  completedAt?: string | null | undefined
}

/**
 * Whether a run ended because it was cancelled: a check of it is CANCELLED, and none failed by itself. A job that sums up
 * the others (worfy's `ci-ok`) runs after a cancel and fails because of it; it is told by being the only failure and by
 * starting after every other check of the run ended. Any other failure is a real one, and so is one that cannot be told.
 */
function cancelledOnly(checks: readonly RunCheck[]): boolean {
  if (!checks.some((check) => check.conclusion === 'CANCELLED')) return false
  const [failed, ...more] = checks.filter((check) => check.conclusion != null && check.conclusion !== 'CANCELLED' && FAILED.has(check.conclusion))
  return more.length === 0 && (failed === undefined || checks.every((check) => check === failed || checkTime(check.completedAt) < checkTime(failed.startedAt)))
}

/**
 * The checks without those of a cancelled run that a newer run of its workflow replaced (worfy-polish ticket 431): one
 * commit may have two runs, the first cancelled by the second, and GitHub lists the checks of both. The whole run goes, not
 * check by check: a matrix cancelled before it unfolded has one name that no shard of the next run has, and `ci-ok` of the
 * cancelled run is red. A run in which a check failed by itself stays, whatever ran after it: gh does not say of which event
 * a run is, and a push run beside a pull_request run says nothing about it. For the same reason the newer run has to start no
 * earlier than the cancelled checks ended: GitHub gives a job stopped by its `timeout-minutes` as CANCELLED too, and a run
 * that went beside it did not replace it. `runOf` names the run and its workflow; null, or no start time, and the check
 * neither replaces nor goes.
 */
export function withoutReplacedRuns<T extends RunCheck>(checks: readonly T[], runOf: (check: T) => { id: number; workflow: string } | null): T[] {
  const runs = new Map<number, { id: number; workflow: string; start: number; checks: T[] }>()
  for (const check of checks) {
    const of = runOf(check)
    const start = checkTime(check.startedAt)
    if (of === null || Number.isNaN(start)) continue
    const run = runs.get(of.id) ?? { ...of, start, checks: [] }
    run.start = Math.min(run.start, start)
    run.checks.push(check)
    runs.set(of.id, run)
  }
  const all = [...runs.values()]
  const replaced = all.filter((run) => {
    if (!cancelledOnly(run.checks)) return false
    // NaN when one of them has no end, and then no run is late enough.
    const cancelEnd = Math.max(...run.checks.filter((check) => check.conclusion === 'CANCELLED').map((check) => checkTime(check.completedAt)))
    // GitHub gives whole seconds: of two that began in one, the run made later has the larger id.
    return all.some((other) => other.workflow === run.workflow && other.start >= cancelEnd && (other.start > run.start || (other.start === run.start && other.id > run.id)))
  })
  const gone = new Set(replaced.flatMap((run) => run.checks))
  return checks.filter((check) => !gone.has(check))
}

/** The run of GitHub Actions in a check's link, `https://<host>/<owner>/<name>/actions/runs/<id>/job/<id>`. */
const LINKED_RUN = /\/actions\/runs\/(\d+)(?:\/|$)/u

/**
 * The CI checks of a PR's rollup that count: the agents' marks and the cancelled runs replaced by a newer one left out.
 * gh gives only the name of a workflow here: two workflow files with one `name` are one workflow to it.
 */
const countedChecks = (rollup: readonly GhCheck[] | null | undefined): GhCheck[] =>
  withoutReplacedRuns(
    (rollup ?? []).filter((check) => !isMarkStatus(check)),
    (check) => {
      const id = LINKED_RUN.exec(check.detailsUrl ?? '')?.[1]
      return id === undefined || !check.workflowName ? null : { id: Number(id), workflow: check.workflowName }
    },
  )

/**
 * CI of a PR in three words: failing if any check failed, else running if any is not done, else passing.
 * The agents' marks are left out: a `review` failure is a verdict, not red CI. So are the checks of a cancelled run
 * that a newer one replaced (withoutReplacedRuns).
 */
export function ciOf(rollup: readonly GhCheck[] | null | undefined): CiState | null {
  const checks = countedChecks(rollup)
  if (checks.length === 0) return null
  let running = false
  for (const check of checks) {
    if (check.state != null && check.status == null) {
      // A commit status (StatusContext): SUCCESS | PENDING | EXPECTED | FAILURE | ERROR.
      if (FAILED.has(check.state)) return 'failing'
      if (PENDING_STATES.has(check.state)) running = true
      continue
    }
    // A check run: status QUEUED | IN_PROGRESS | COMPLETED | …, conclusion when completed.
    if (check.status !== 'COMPLETED') {
      running = true
      continue
    }
    if (check.conclusion != null && FAILED.has(check.conclusion)) return 'failing'
  }
  return running ? 'running' : 'passing'
}

const NARROW = /^NARROW:/u

/** The first line kept to NARROW_TEXT_MAX UTF-16 units, without half of a surrogate pair at the cut. */
function clipLine(line: string): string {
  if (line.length <= NARROW_TEXT_MAX) return line
  const cut = line.slice(0, NARROW_TEXT_MAX)
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

/**
 * Every state of the narrow fix rounds of a PR, oldest first (worfy-harness ticket 20, ADR-0046):
 * a comment whose first line starts with `NARROW:` and no verdict word (`NARROW: <findings>`) is
 * `started`; any other comment whose verdict line (findVerdict, src/shared/workflow/verdict.mjs: its
 * first line that starts with a verdict word, a lead-in before it dropped) is the narrow round's —
 * `NARROW: VERIFIED` is `verified`, `NARROW: REJECTED…` is `rejected` — with that line and the
 * comment's `createdAt`. worfy reads only the prefix the /epic-wave skill writes its verdicts with;
 * the findings are not parsed.
 */
export function narrowRoundsOf(comments: readonly { body: string; createdAt?: string | undefined }[] | null | undefined): NarrowState[] {
  const states: NarrowState[] = []
  for (const comment of comments ?? []) {
    const line = firstLine(comment.body)
    const verdict = findVerdict(comment.body)
    if (NARROW.test(line) && findVerdict(line) === null) states.push({ outcome: 'started', text: clipLine(line), at: comment.createdAt ?? null })
    else if (verdict?.narrow === true) states.push({ outcome: verdict.verdict === 'VERIFIED' ? 'verified' : 'rejected', text: clipLine(verdict.line.trim()), at: comment.createdAt ?? null })
  }
  return states
}

/** The last state of the narrow round of a PR, or null when it has had none. */
export function narrowOf(comments: readonly { body: string; createdAt?: string | undefined }[] | null | undefined): NarrowState | null {
  return narrowRoundsOf(comments).at(-1) ?? null
}

/** A commit status of the head commit whose context is an agent's mark (`review`, `check/<name>`, `deploy`). */
export interface MarkStatus {
  context: string
  /** GitHub's state: SUCCESS, FAILURE, ERROR, PENDING, EXPECTED. */
  state: string
  /** When it was set: gh gives the status's createdAt as `startedAt`. */
  at: string | null
}

/**
 * A PR as the tracker keeps it: what the badges show (PullRequest, src/shared/ipc/checks.ts) and
 * what the Stage needs. `checks.get` sends only the PullRequest fields: its output schema drops the rest.
 */
export interface TrackedPull extends PullRequest {
  /** `headRefOid`. */
  headSha: string | null
  /** APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED; null when the PR has none or gh did not say. */
  reviewDecision: string | null
  /** The oid of `mergeCommit`. */
  mergeCommit: string | null
  mergedAt: string | null
  /** `baseRefName`: the branch it goes into. */
  baseBranch: string | null
  /** The CI checks, the agents' marks left out. */
  checks: CheckFact[]
  /** The agents' marks among the commit statuses of the head commit. */
  markStatuses: MarkStatus[]
}

type GhCheck = z.infer<typeof checkSchema>

/**
 * The reviewer's verdict on a PR: its `review` mark among the commit statuses of the head commit
 * (ADR-0067) — `success` is VERIFIED, `failure` (GitHub's FAILURE or ERROR) is REJECTED; `pending`,
 * or no `review` mark on the head commit, is no verdict. The rollup gh gives is of the head commit
 * only, so a mark on an older commit — stale after a push — is not in it. Comments of the PR are not
 * read for it: they stay for people and for the narrow round's journal (narrowRoundsOf).
 */
export function reviewMarkVerdict(marks: readonly MarkStatus[]): 'VERIFIED' | 'REJECTED' | null {
  const state = marks.findLast((mark) => mark.context === 'review')?.state
  if (state === 'SUCCESS') return 'VERIFIED'
  if (state === 'FAILURE' || state === 'ERROR') return 'REJECTED'
  return null
}

/** A commit status of a mark context: a status with a state and no check run status. */
const isMarkStatus = (check: GhCheck): boolean => check.state != null && check.status == null && isMark(check.context)

/** Each CI check of a rollup in three states; the agents' marks and the replaced runs are left out, as in ciOf. */
export function checksOf(rollup: readonly GhCheck[] | null | undefined): CheckFact[] {
  return countedChecks(rollup)
    .map((check): CheckFact => {
      const isStatus = check.state != null && check.status == null
      const name = check.name ?? check.context ?? ''
      const startedAt = check.startedAt ?? null
      if (isStatus) {
        const state = FAILED.has(check.state!) ? 'failure' : PENDING_STATES.has(check.state!) ? 'pending' : 'success'
        return { name, state, startedAt, completedAt: state === 'pending' ? null : startedAt }
      }
      if (check.status !== 'COMPLETED') return { name, state: 'pending', startedAt, completedAt: null }
      return { name, state: check.conclusion != null && FAILED.has(check.conclusion) ? 'failure' : 'success', startedAt, completedAt: check.completedAt ?? null }
    })
}

/** gh prints a time the PR has not got as null, or as the zero time of Go. */
const realTime = (time: string | null | undefined): string | null => (time == null || time === '' || time.startsWith('0001-') ? null : time)

/** Parses the JSON of `gh pr list --json …`; entries that are not PRs are dropped one by one. */
export const parsePrList = (stdout: string): TrackedPull[] => parsePulls(stdout).map(({ pull }) => pull)

/** A PR and the owner of the fork it comes from (forkOwnerOf). */
interface FoundPull {
  pull: TrackedPull
  owner: string | null | undefined
}

/** The PRs of `gh pr list --json ...`, each with where it comes from. */
function parsePulls(stdout: string): FoundPull[] {
  const raw: unknown = JSON.parse(stdout)
  if (!Array.isArray(raw)) throw new Error('gh pr list did not print a list')
  const result: FoundPull[] = []
  for (const item of raw) {
    const parsed = ghPullSchema.safeParse(item)
    if (!parsed.success) continue
    const pull = parsed.data
    const narrow = narrowRoundsOf(pull.comments)
    const markStatuses = (pull.statusCheckRollup ?? []).filter(isMarkStatus).map((check) => ({ context: check.context!, state: check.state!, at: check.startedAt ?? null }))
    const tracked: TrackedPull = {
      number: pull.number,
      url: pull.url,
      state: pull.state,
      branch: pull.headRefName,
      ci: ciOf(pull.statusCheckRollup),
      verdict: reviewMarkVerdict(markStatuses),
      ...(narrow.length > 0 ? { narrow } : {}),
      headSha: pull.headRefOid || null,
      reviewDecision: pull.reviewDecision || null,
      mergeCommit: pull.mergeCommit?.oid || null,
      mergedAt: realTime(pull.mergedAt),
      baseBranch: pull.baseRefName || null,
      checks: checksOf(pull.statusCheckRollup),
      markStatuses,
    }
    result.push({ pull: tracked, owner: forkOwnerOf(pull) })
  }
  return result
}

// ── the tracker ──────────────────────────────────────────────────────────────

export interface PrTrackerOptions {
  run: GhRunner
  /** The environment gh needs for the Project (accountAuth); asked once per read that runs gh. None by default. */
  auth?: GhAuth
  now?: () => number
  baseIntervalMs?: number
  searchIntervalMs?: number
  maxIntervalMs?: number
}

/** A branch whose last `--head <branch>` lookup failed, or whose PRs of a fork cannot be told own from foreign, and gh's reason. */
export interface BranchError {
  branch: string
  error: string
}

export interface PrRead {
  pulls: TrackedPull[]
  gh: GhStatus
  /** When the list failed; every read until the next list gives the same failure again. Absent when it answered. */
  failedAt?: number
  /** The asked branches with a BranchError; absent when there are none or the list itself failed. */
  branchErrors?: BranchError[]
}

interface BranchSearch {
  /** When the branch was last looked up, answered or not. */
  at: number
  /** The PRs of the last lookup that answered; a failure keeps them. */
  pulls: FoundPull[]
  /** How long after `at` the next lookup waits: the search interval after an answer, doubled after each failure in a row. */
  waitMs: number
  /** gh's reason when the last lookup failed; null when it answered. */
  error: string | null
}

interface ProjectState {
  /** When `gh pr list` last ran; -Infinity before the first time. */
  listedAt: number
  intervalMs: number
  error: string | null
  listed: FoundPull[]
  /** Results of `--head <branch>` by branch. */
  searched: Map<string, BranchSearch>
  /** The account gh runs as, as the last read that met a fork had it; null before one did. */
  login: LoginAnswer | null
  /** The log has the line of a lasting refusal (known). */
  saidRefused: boolean
  /** No branch lookup runs before this time: set by a rate limit met on a lookup. */
  searchesFrom: number
  running: Promise<PrRead> | null
}

const isOwn = (state: ProjectState, { owner }: FoundPull): boolean => isOwnFork(owner, state.login?.name ?? null)
/** A PR as a read gives it: one that is not the Project's own is marked. */
const given = (state: ProjectState, found: FoundPull): TrackedPull => (isOwn(state, found) ? found.pull : { ...found.pull, foreignFork: true })

/** Keeps the pull requests of each Project and decides when gh may run again. */
export class PrTracker {
  private readonly projects = new Map<string, ProjectState>()
  private readonly now: () => number
  private readonly base: number
  private readonly searchEvery: number
  private readonly max: number
  private readonly logins: AccountLogins

  constructor(private readonly options: PrTrackerOptions) {
    this.now = options.now ?? Date.now
    this.logins = new AccountLogins(this.now)
    this.base = options.baseIntervalMs ?? BASE_INTERVAL_MS
    this.searchEvery = options.searchIntervalMs ?? SEARCH_INTERVAL_MS
    this.max = options.maxIntervalMs ?? MAX_INTERVAL_MS
  }

  /** The PRs of `root` for these Ticket branches; runs gh only when an interval has passed. One read at a time per Project. */
  read(root: string, branches: readonly string[]): Promise<PrRead> {
    let state = this.projects.get(root)
    if (!state) {
      state = { listedAt: -Infinity, intervalMs: this.base, error: null, listed: [], searched: new Map(), login: null, saidRefused: false, searchesFrom: -Infinity, running: null }
      this.projects.set(root, state)
    }
    const current = state
    current.running ??= this.refresh(root, current, branches).finally(() => {
      current.running = null
    })
    return current.running
  }

  /**
   * The Project's own PRs the reads of `root` found so far, without a read: gh never runs for it. Null before the first
   * answer, and while a merged PR of a fork cannot be told own from foreign: the count of Insights would pass it by for good.
   * An account that may never ask who it is (isLastingRefusal) would hold back every other PR with it: those are given
   * without the PRs of forks, and the log says so once.
   */
  known(root: string): readonly TrackedPull[] | null {
    const state = this.projects.get(root)
    if (state === undefined || (state.running !== null && state.error === null && state.listed.length === 0)) return null
    const all = [...state.listed, ...[...state.searched.values()].flatMap((search) => search.pulls)]
    if ((state.login?.name ?? null) === null && all.some(({ pull, owner }) => pull.state === 'MERGED' && typeof owner === 'string')) {
      if (state.login === null || state.login.name !== null || !isLastingRefusal(state.login.refused)) return null
      // Without gh's words: they may name the account, and Insights sends lines of the log.
      if (!state.saidRefused) console.warn('[github] the GitHub account of a Project may not ask who it is (gh api user): its merged PRs from a fork are left out of the merged lines of Insights')
      state.saidRefused = true
    }
    const pulls = all.filter((found) => isOwn(state, found)).map(({ pull }) => pull)
    return [...new Map(pulls.reverse().map((pull) => [pull.number, pull])).values()]
  }

  /**
   * Runs another read-only gh command in `root` as the Project's account, as a read does (accountAuth):
   * the Deployments and deploy marks of the Stage (src/main/github/deployments.ts). It does not touch
   * the interval of the PR reads.
   */
  async gh(root: string, args: readonly string[]): Promise<string> {
    const env = this.options.auth ? await this.options.auth(root) : {}
    return this.options.run(args, root, env)
  }

  private fail(state: ProjectState, error: unknown): void {
    state.error = messageOf(error)
    state.intervalMs = Math.min(state.intervalMs * 2, this.max)
  }

  /** A rate limit met on a branch lookup: the doubled interval starts now, for the list and the lookups alike. */
  private throttle(state: ProjectState, now: number): void {
    state.intervalMs = Math.min(state.intervalMs * 2, this.max)
    state.listedAt = now
    state.searchesFrom = now + state.intervalMs
  }

  private async refresh(root: string, state: ProjectState, branches: readonly string[]): Promise<PrRead> {
    const now = this.now()
    // The Project's environment for gh, asked for only when this read runs gh, and once: a refused
    // token fails the first gh call of the read like a refused gh would, and no pr list runs.
    let access: Promise<GhEnv> | undefined
    const runGh = async (args: readonly string[]): Promise<string> => {
      access ??= this.options.auth ? this.options.auth(root) : Promise.resolve({})
      return this.options.run(args, root, await access)
    }
    const login = this.logins.forRead(root, runGh)
    /** The PRs of one `gh pr list`; one of a fork that somebody has asks gh who it is. */
    const list = async (args: readonly string[], limit: number): Promise<FoundPull[]> => {
      const found = parsePulls(await runGh(['pr', 'list', '--state', 'all', ...args, '--limit', String(limit), '--json', FIELDS]))
      if (found.some(({ owner }) => typeof owner === 'string')) state.login = await login()
      return found
    }
    if (now - state.listedAt >= state.intervalMs) {
      state.listedAt = now
      try {
        state.listed = await list([], LIST_LIMIT)
        state.error = null
        state.intervalMs = this.base
      } catch (error) {
        this.fail(state, error)
      }
    }

    const listedBranches = new Set(state.listed.filter((found) => isOwn(state, found)).map(({ pull }) => pull.branch))
    const missing = [...new Set(branches)].filter((branch) => !listedBranches.has(branch))
    if (state.error === null && now >= state.searchesFrom) {
      let started = 0
      for (const branch of missing) {
        const known = state.searched.get(branch)
        if (known && now - known.at < known.waitMs) continue
        if (started >= SEARCHES_PER_READ) break
        started += 1
        try {
          let found = await list(['--head', branch], 1)
          if (found.some((each) => !isOwn(state, each))) found = await list(['--head', branch], FORK_LOOKUP_LIMIT)
          state.searched.set(branch, { at: now, pulls: found.filter(({ pull }) => pull.branch === branch), waitMs: this.searchEvery, error: null })
        } catch (error) {
          // This branch only: the list answered, so its PRs stay. A failure of gh as a whole fails the next list.
          const reason = messageOf(error)
          const waitMs = Math.min((known?.waitMs ?? this.searchEvery) * 2, Math.max(this.max, this.searchEvery))
          state.searched.set(branch, { at: now, pulls: known?.pulls ?? [], waitMs, error: reason })
          if (RATE_LIMIT.test(reason)) this.throttle(state, now)
          break
        }
      }
    }

    const gh: GhStatus = { available: state.error === null, error: state.error, intervalMs: state.intervalMs }
    if (!gh.available) return { pulls: [], gh, failedAt: state.listedAt }
    /** Why the PRs of a branch cannot be told own from foreign: gh never said who it is, and all of them are of forks. */
    const undecided = (branch: string): string | null => {
      if (state.login === null || state.login.name !== null) return null
      const all = [...state.listed.filter(({ pull }) => pull.branch === branch), ...(state.searched.get(branch)?.pulls ?? [])]
      return all.some(({ owner }) => typeof owner === 'string') && !all.some((found) => isOwn(state, found)) ? state.login.refused : null
    }
    const branchErrors = missing.flatMap((branch): BranchError[] => {
      const error = state.searched.get(branch)?.error ?? undecided(branch)
      return error === null ? [] : [{ branch, error }]
    })
    const pulls = state.listed.map((found) => given(state, found))
    const seen = new Set(pulls.map((pull) => pull.number))
    for (const branch of new Set(branches)) {
      for (const found of state.searched.get(branch)?.pulls ?? []) {
        if (seen.has(found.pull.number)) continue
        seen.add(found.pull.number)
        pulls.push(given(state, found))
      }
    }
    return branchErrors.length > 0 ? { pulls, gh, branchErrors } : { pulls, gh }
  }
}
