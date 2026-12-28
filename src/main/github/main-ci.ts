// The CI of a repository's main branch (worfy-assistant ticket 21): one read-only `gh api graphql` call gives the
// newest commits of the default branch with their checks (`statusCheckRollup`) and the PRs each belongs to
// (`associatedPullRequests`). The reader says whether the branch is red or green and, when red, which commit started the
// red run, when it went red and the PR merged as that commit. The caller runs gh as the Project's account
// (PrTracker.gh); this file runs nothing itself.
//
// - Only a settled commit says something: one whose checks still run, or that has none (a push CI skipped), says nothing,
//   and the ones before it decide. The agents' marks (`review`, `check/*`, `deploy`,
//   MARK_CONTEXTS) are left out, as ciOf leaves them out for a PR, from the state and from the time alike. A commit whose
//   failures are all cancelled runs says nothing either: a run displaced by a newer one is not red (ADR-0068).
// - The checks of a cancelled run that a newer run of its workflow replaced on the same commit are left out, as ciOf leaves
//   them out for a PR (withoutReplacedRuns, worfy-polish 431). Of two checks of one name in two runs the later one counts
//   here, when its run started no earlier than the first check ended: a failure run again and passed is not red. A later
//   one that was skipped or cancelled says nothing, so the one before stands.
// - A failed check breaks the branch until the same check, of the same workflow, gives SUCCESS in a later commit
//   (worfy-polish 338). A commit that skipped it or does not list it (a push of documents) says nothing about it, however
//   green the rest is; `harness/bin/land` holds the merges by the same rule. The branch is red while a check is broken.
// - A check that is no longer in CI, renamed or removed, stops counting at the first commit where the run of its workflow
//   ended without it (goneFrom). Where the workflow itself did not run, nothing tells a removed workflow from one the
//   push did not start: such a check counts until its commit leaves the newest MAIN_CI_HISTORY.
// - A red run starts at the first commit that broke a check while none was broken; it went red when the first of that
//   commit's checks failed (its committer date when no check says).
// - The PR of a commit is the one merged as it (its merge commit); else a merged PR into the branch that holds it (a
//   rebase merge); none for a push without a PR.
import { z } from 'zod'
import { ciOf, isMark, checkTime, withoutReplacedRuns } from './prs'

/** How many of the newest commits of the branch one read looks at. */
export const MAIN_CI_HISTORY = 20

/** How many checks of one commit one read looks at. */
export const MAIN_CI_CHECKS = 100

/** What a read of a main branch says. */
export type MainBranchCi = {
  /** `owner/name`. */
  repo: string
  branch: string
} & (
  | {
      state: 'red'
      /** The first commit of the red run; with `startUnseen`, the first one read that is red. */
      commit: string
      /** When the branch went red, ms since the epoch. */
      redSince: number
      pr: { number: number; title: string } | null
      /**
       * The run may have started before the commits read: there are older ones, and no commit read shows each check that
       * failed in `commit` healthy before it (startSeen). So no commit and no PR is named as its cause (worfy-polish 533).
       */
      startUnseen?: true
    }
  | { state: 'green' }
)

const checkSchema = z
  .object({
    __typename: z.string().optional(),
    name: z.string().nullish(),
    context: z.string().nullish(),
    status: z.string().nullish(),
    conclusion: z.string().nullish(),
    state: z.string().nullish(),
    startedAt: z.string().nullish(),
    completedAt: z.string().nullish(),
    createdAt: z.string().nullish(),
    // The run of GitHub Actions the check is a job of; a check of another App has no `workflowRun`, a commit status no suite.
    checkSuite: z
      .object({ status: z.string().nullish(), workflowRun: z.object({ databaseId: z.number().nullish(), workflow: z.object({ id: z.string() }) }).nullish() })
      .nullish()
      .catch(null),
  })
  .loose()

const pullSchema = z.object({ number: z.number().int().positive(), title: z.string(), state: z.string().nullish(), baseRefName: z.string().nullish(), mergeCommit: z.object({ oid: z.string() }).nullish() }).loose()

const commitSchema = z
  .object({
    oid: z.string(),
    committedDate: z.string().nullish(),
    statusCheckRollup: z.object({ contexts: z.object({ nodes: z.array(checkSchema.nullable()) }) }).nullish(),
    associatedPullRequests: z.object({ nodes: z.array(pullSchema.nullable()) }).nullish(),
  })
  .loose()
type Commit = z.output<typeof commitSchema>

const answerSchema = z.object({
  data: z.object({
    repository: z.object({
      defaultBranchRef: z.object({ name: z.string(), target: z.object({ history: z.object({ nodes: z.array(commitSchema) }) }) }).nullish(),
    }),
  }),
})

// shortcut: the newest MAIN_CI_HISTORY commits and MAIN_CI_CHECKS checks of each; a red run longer than that has no start (startUnseen), and one whose red commits are all older reads green; page `history` when that matters.
const MAIN_CI_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef {
      name
      target {
        ... on Commit {
          history(first: ${MAIN_CI_HISTORY}) {
            nodes {
              oid
              committedDate
              statusCheckRollup {
                contexts(first: ${MAIN_CI_CHECKS}) {
                  nodes {
                    __typename
                    ... on CheckRun { name status conclusion startedAt completedAt checkSuite { status workflowRun { databaseId workflow { id } } } }
                    ... on StatusContext { context state createdAt }
                  }
                }
              }
              associatedPullRequests(first: 5) { nodes { number title state baseRefName mergeCommit { oid } } }
            }
          }
        }
      }
    }
  }
}`

const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR'])

type Check = z.output<typeof checkSchema>

const workflowOf = (check: Check): string | null => check.checkSuite?.workflowRun?.workflow.id ?? null

/** A check as commits share it: its name in its workflow. Two workflows may each have a `test`. */
const keyOf = (check: Check): string => JSON.stringify([workflowOf(check), check.name ?? check.context ?? ''])

const runOf = (check: Check): number | null => check.checkSuite?.workflowRun?.databaseId ?? null

/** Every CI check of a commit: the agents' marks (commit statuses of MARK_CONTEXTS) and the replaced runs left out, as ciOf leaves them out. */
const allChecksOf = (commit: Commit): Check[] =>
  withoutReplacedRuns(
    (commit.statusCheckRollup?.contexts.nodes ?? []).filter((check): check is Check => check !== null && !(check.status == null && check.state != null && isMark(check.context))),
    (check) => {
      const id = runOf(check)
      const workflow = workflowOf(check)
      return id === null || workflow === null ? null : { id, workflow }
    },
  )

/**
 * The CI checks of a commit that count: of one check in two runs of its workflow, the later one that says something. The
 * later run started no earlier than the check ended: a run that went beside it (push and a schedule) is no run again.
 */
function checksOf(commit: Commit): Check[] {
  const all = allChecksOf(commit)
  const runStart = (run: number | null, own: Check): number => Math.min(...(run === null ? [own] : all.filter((check) => runOf(check) === run)).map((check) => checkTime(check.startedAt)).filter((time) => !Number.isNaN(time)))
  const later = all
    .filter((check) => workflowOf(check) !== null && check.conclusion !== 'SKIPPED' && check.conclusion !== 'CANCELLED')
    .map((check) => ({ key: keyOf(check), run: runOf(check), start: checkTime(check.startedAt), runStart: runStart(runOf(check), check) }))
  return all.filter((check) => {
    const key = keyOf(check)
    const run = runOf(check)
    const start = checkTime(check.startedAt)
    const end = checkTime(check.completedAt)
    // Two jobs of one run may share a name: neither is a run again of the other.
    return !later.some((other) => other.start > start && other.runStart >= end && other.key === key && (run === null || other.run !== run))
  })
}

/** A check run's conclusion or a commit status's state that fails. */
const failureOf = (check: Check): string | null => {
  const outcome = check.status == null && check.state != null ? check.state : check.conclusion
  return outcome != null && FAILED.has(outcome) ? outcome : null
}

/**
 * A commit's CI: failing, passing, or null while it says nothing yet — checks running, none, or failures that are all
 * cancelled runs: a run displaced by a newer one (`concurrency: cancel-in-progress`) is not red (ADR-0068).
 */
function stateOf(commit: Commit): 'failing' | 'passing' | null {
  const checks = checksOf(commit)
  const state = ciOf(checks)
  if (state === 'failing' && checks.every((check) => (failureOf(check) ?? 'CANCELLED') === 'CANCELLED')) return null
  return state === 'failing' || state === 'passing' ? state : null
}

/** A check that failed and has not passed since: its workflow, and every check of the commit it failed in. */
interface Broken {
  workflow: string | null
  listed: ReadonlySet<string>
}

/**
 * Whether the check `key` is no longer in CI as of `commit`: the run of its workflow ended there without it. Not when
 * that run skipped a check the red commit had not: a matrix, or a called workflow, skipped as a whole is listed under one
 * name of its own, which stands for its jobs. Not when the read may have cut the checks short.
 */
function goneFrom(commit: Commit, key: string, broken: Broken): boolean {
  if (broken.workflow === null || (commit.statusCheckRollup?.contexts.nodes.length ?? 0) >= MAIN_CI_CHECKS) return false
  const run = checksOf(commit).filter((check) => workflowOf(check) === broken.workflow)
  return (
    run.length > 0 &&
    run.every((check) => check.checkSuite?.status === 'COMPLETED' && keyOf(check) !== key && (check.conclusion !== 'SKIPPED' || broken.listed.has(keyOf(check))))
  )
}

const passedIn = (check: Check): boolean => (check.conclusion ?? check.state) === 'SUCCESS'

/** Takes a settled commit into `broken`: what passed in it, or is gone from CI, leaves; what failed in it joins. */
function settle(broken: Map<string, Broken>, commit: Commit): void {
  const checks = checksOf(commit)
  for (const check of checks) if (passedIn(check)) broken.delete(keyOf(check))
  for (const [key, each] of broken) if (goneFrom(commit, key, each)) broken.delete(key)
  const listed = new Set(checks.map(keyOf))
  for (const check of checks) {
    const failure = failureOf(check)
    // A run cancelled beside a real failure broke nothing.
    if (failure !== null && failure !== 'CANCELLED') broken.set(keyOf(check), { workflow: workflowOf(check), listed })
  }
}

/**
 * Whether the commits `before` the first red one show that its red run starts there: each check it broke passed in one of
 * them, or was not in CI yet. A push of documents, which skips the tests and passes the rest, shows nothing.
 */
const startSeen = (before: readonly Commit[], cause: readonly [string, Broken][]): boolean =>
  cause.every(([key, each]) => before.some((commit) => goneFrom(commit, key, each) || checksOf(commit).some((check) => keyOf(check) === key && passedIn(check))))

/**
 * When the first CI check of a red commit failed; its committer date when no failed check gives a time. A check that
 * failed again in a later run failed when its first run did; one that a later run passed does not count.
 */
function failedAt(commit: Commit): number | null {
  // A cancelled run beside a real failure is not when the branch went red.
  const failed = (check: Check): boolean => (failureOf(check) ?? 'CANCELLED') !== 'CANCELLED'
  const red = new Set(checksOf(commit).filter(failed).map(keyOf))
  const times = allChecksOf(commit).flatMap((check) => {
    const at = !failed(check) || !red.has(keyOf(check)) ? Number.NaN : Date.parse(check.completedAt ?? check.createdAt ?? '')
    return Number.isNaN(at) ? [] : [at]
  })
  if (times.length > 0) return Math.min(...times)
  const committed = Date.parse(commit.committedDate ?? '')
  return Number.isNaN(committed) ? null : committed
}

function prOf(commit: Commit, branch: string): { number: number; title: string } | null {
  const pulls = (commit.associatedPullRequests?.nodes ?? []).filter((pull) => pull !== null)
  const pull = pulls.find((each) => each.mergeCommit?.oid === commit.oid) ?? pulls.find((each) => each.state === 'MERGED' && each.baseRefName === branch)
  return pull === undefined ? null : { number: pull.number, title: pull.title }
}

/**
 * The CI of the default branch of `repo` (`owner/name`) by one `gh api graphql` call `gh` runs; null when the branch
 * says nothing yet (no settled commit among the newest, an empty repository). A failed call or an answer that cannot
 * be read rejects.
 */
export async function readMainBranchCi(gh: (args: readonly string[]) => Promise<string>, repo: string, now: () => number = Date.now): Promise<MainBranchCi | null> {
  const [owner = '', name = ''] = repo.split('/')
  const stdout = await gh(['api', 'graphql', '-f', `query=${MAIN_CI_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`])
  const ref = answerSchema.parse(JSON.parse(stdout)).data.repository.defaultBranchRef
  if (ref == null) return null
  const branch = ref.name
  const settled = ref.target.history.nodes.filter((commit) => stateOf(commit) !== null)
  if (settled.length === 0) return null
  const broken = new Map<string, Broken>()
  let first: Commit | null = null
  /** What `first` broke. */
  let cause: [string, Broken][] = []
  // From the oldest: gh gives the newest first.
  for (const commit of settled.reverse()) {
    settle(broken, commit)
    if (broken.size === 0) first = null
    else if (first === null) {
      first = commit
      cause = [...broken]
    }
  }
  if (first === null) return { repo, branch, state: 'green' }
  if (ref.target.history.nodes.length >= MAIN_CI_HISTORY && !startSeen(settled.slice(0, settled.indexOf(first)), cause)) return { repo, branch, state: 'red', commit: first.oid, redSince: failedAt(first) ?? now(), pr: null, startUnseen: true }
  return { repo, branch, state: 'red', commit: first.oid, redSince: failedAt(first) ?? now(), pr: prOf(first, branch) }
}
