// The PR inbox of a Project (worfy-pr-inbox ticket 02): the open PRs of the user and the review requests to the user in
// the Project's repositories, read in main with gh, grouped by whose move it is. A reader of its own, beside the PR
// tracker of Ticket branches (src/main/github/prs.ts), which stays as it is.
//
// - Repositories: only the Project's — its layout's repositories, or its root for a Project of one — whose `origin`
//   is on github.com. Another repository of the same account is never named in a call.
// - Account: the Project's GitHub account (readGithubAccount → accountAuth): GH_TOKEN only in the environment of
//   the gh child. The global gh account is never switched. Every call goes through a GhRunner, which takes WORFY_GH,
//   so tests run a stand-in. A Profile that could not be read is a failed read (worfy-polish 429): the rows stay, gh is
//   not asked, and the next search comes at the usual interval.
// - Search: one `gh api graphql` call with two `search(type: ISSUE)` fields, `review-requested:@me` and
//   `involves:@me`, over `repo:` of every repository; one page, only number, updatedAt, headRefOid and the
//   repository of each PR; with them the viewer's login and the rate limit. The snapshot names every PR it found and
//   whether it was whole — each search below its one page (`search`, worfy-polish 172): the attention core closes the
//   item of a PR no whole search finds any more, merged or closed.
// - Details: a second query only for the PRs whose `updatedAt` moved past what the cache holds, 10 PRs a call, without
//   `diffHunk` or `files` (large pages timed out with 504 on a big repository). CI finishing or a new conflict does
//   not move `updatedAt`, so a cached PR whose CI runs or whose mergeability GitHub had not computed yet is read again
//   too, and any other PR whose details are 30 minutes old (a conflict a merge of another PR made, a rerun of CI):
//   all in one page per search at most, the unsettled first, then the longest unread. HTTP 502 or 504 — the same PRs again in two halves; HTTP 503 — the
//   same call again, at most twice; as harness/bin/review-history does. A PR GitHub cannot resolve (deleted, or
//   moved) fails the whole page in gh: the page's PRs are then read one by one, and that PR leaves the cache. GitHub's
//   internal error ("Something went wrong while executing your query", worfy-polish 235), which GitHub gives every
//   time for the rulesets' required reviewers of some repositories: each repository of the page again, and one that
//   still fails once more without the required reviewers; its rules then leave the decision to GitHub (`moreRules`).
//   Such a repository is read so at once until worfy restarts.
// - The rest of a long PR (worfy-polish 339): a details query takes 50 review threads and the last 20 comments of the
//   conversation. Only for a PR with more, the rest is read in calls of its own, 100 a call and at most INBOX_REST_PAGES
//   calls for each: every thread, and the older comments while they may hide a mention that waits for the user
//   (mayHideMention), of which only the user's own and the mentions are kept. What stays unread — the limit, a failed
//   call, the rate limit — is counted in the row, and the PR is never in Ready. After a failure the next search reads
//   the PR again; past the limit it is read again as any other.
// - Approvals (worfy-pr-review ticket 02): the same details query reads the review rules of each PR's base branch
//   (rulesets, classic protection) and the push access of each reviewer; src/shared/github/approvals.ts counts them.
// - Pace: a search per Project every 5 minutes, focused or not. A failed read doubles the interval up to 30 minutes;
//   the first success brings back 5. An answer whose rate limit has less than 10 % left stops every call of that
//   account until its `resetAt`. `refresh(repo, number)` reads one PR's details out of turn. Opening the Pull requests
//   view reads its Project out of turn too (`readOnOpen`, worfy-polish 125): at most once per 30 seconds, never during
//   a rate-limit pause or the backoff after a failed read; the next search then comes 5 minutes after it. A read that
//   failed for want of any answer from GitHub (isConnectionFailure, worfy-polish 233: no network, DNS, a connection
//   timeout) keeps the timer's backoff but not the open's: the open reads at once, still once per 30 seconds. Retry of
//   the person (`readAgain`, worfy-polish 622) waits only for a pause GitHub gave.
// - Notifications (ticket 08, src/main/github/inbox-notifications.ts): with the `notifications` option, each tick
//   also asks GitHub's notifications of every account whose Projects were read, and refreshes the PRs they name.
//   Its 403 leaves a notice in the snapshot; the search goes on either way.
// - Cache: per account. Two Projects of one account never read the details of one PR twice. A PR no Project's last
//   search found, and every PR of a Project that left the list, leave it.
// - Off: `"prInbox": false` in the Project's settings.json, or no repository on GitHub — not one gh call.
//
// Read-only: a read runs only `gh auth token -u <account>` and `gh api graphql` with a `query`, never `--method`,
// never a `mutation` (ADR-0105: nothing reaches GitHub without the user's click). Texts of comments stay in this
// memory; `pr-inbox.json` (src/main/projects/pr-inbox-state.ts) gets ids, a sha and a time, and only on a mark.
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { mergeStateUnknown } from '../../shared/actions/pr-follow'
import type { CiState } from '../../shared/ipc/checks'
import { approvalsOf, type ProtectionRule, type PullRequestRule } from '../../shared/github/approvals'
import { PR_INBOX_GROUPS, type PrApprovals, type PrInboxRow, type PrInboxSnapshot } from '../../shared/ipc/pr-inbox'
import type { RepoInProject } from '../../shared/pr-inbox/rows'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { readPrInboxState, writeSeenPull } from '../projects/pr-inbox-state'
import { gitRunner, type GitRunner } from '../workflow/stages'
import { withNames } from './in-project'
import { bearsOnAnswer, commentsOf, decisionOf, groupPulls, lastActivityOf, mayHideMention, same, timeOf, type InboxComment, type InboxMember, type InboxPull, type InboxThread } from './inbox-groups'
import { NO_GITHUB_HEALTH, isConnectionFailure, isSignInFailure, type GithubHealth } from './github-health'
import { NotificationsTrigger, type NotificationsAccount } from './inbox-notifications'
import { RATE_LIMIT } from './own-pull'
import { accountAuth, type GhEnv, type GhRunner } from './prs'
import { remoteOnGithub, type SshHost } from './ssh-host'

export const INBOX_SEARCH_INTERVAL_MS = 5 * 60_000
export const INBOX_MAX_INTERVAL_MS = 30 * 60_000
/** The least time between two reads of a Project for the read on opening the view: tab switches do not spend the rate limit. */
export const INBOX_OPEN_READ_MS = 30_000
/** How often the app's timer looks for a Project whose search is due. */
export const INBOX_TICK_MS = 30_000
export const INBOX_SEARCH_LIMIT = 100
export const INBOX_DETAILS_PAGE = 10
/** The most calls for the rest of one PR's review threads, and as many for its older comments; 100 a call. */
export const INBOX_REST_PAGES = 5
/**
 * The age of a cached PR's details after which a search reads them again though its `updatedAt` stays: a conflict a
 * merge of another PR made, or a rerun of CI, does not move it. Six searches; the room left in the one page of
 * unsettled PRs takes them, so a Project of a few PRs costs one details call per 30 minutes at most.
 */
export const INBOX_REREAD_MS = 30 * 60_000
/** Below this share of the rate limit left, the account's calls wait for `resetAt`. */
export const RATE_LIMIT_FLOOR = 0.1
/** Retries of one call after HTTP 503, or after 502/504 on a page of one PR. */
const RETRIES = 2
const RETRY_WAIT_MS = 5_000

// ── the queries ──────────────────────────────────────────────────────────────

const RATE = 'rateLimit { limit remaining resetAt }'
const FOUND = '... on PullRequest { number updatedAt headRefOid repository { nameWithOwner } }'
export const SEARCH_QUERY = `query($review: String!, $involves: String!) { viewer { login } ${RATE} review: search(query: $review, type: ISSUE, first: ${INBOX_SEARCH_LIMIT}) { nodes { ${FOUND} } } involves: search(query: $involves, type: ISSUE, first: ${INBOX_SEARCH_LIMIT}) { nodes { ${FOUND} } } }`

const COMMENT = 'id databaseId author { login } body createdAt url'
/**
 * The review rules of the base branch (worfy-pr-review ticket 02): its rulesets' rules, the organization's too, which
 * a reader sees, and its classic protection, which GitHub gives an admin only (null to anyone else). Without
 * `reviewers`, the rulesets' required reviewers are not asked (worfy-polish 235).
 */
const baseRules = (reviewers: boolean): string =>
  [
    `rules(first: 50) { nodes { type parameters { ... on PullRequestParameters { requiredApprovingReviewCount dismissStaleReviewsOnPush requireCodeOwnerReview requireLastPushApproval requireExtraApprovalForUnattributedChanges${reviewers ? ' requiredReviewers { minimumApprovals }' : ''} } } } }`,
    'branchProtectionRule { requiresApprovingReviews requiredApprovingReviewCount requiresCodeOwnerReviews dismissesStaleReviews requireLastPushApproval }',
  ].join(' ')
/** A connection a details query may cut short: how many it has and where the rest begins, read forward or backward. */
const THREADS = `totalCount pageInfo { hasNextPage endCursor } nodes { id isResolved isOutdated path line diffSide viewerCanReply comments(last: 10) { nodes { ${COMMENT} } } }`
const CONVERSATION = `totalCount pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT} }`
// The price of a query is the calls it takes GitHub to fill the connections, one per parent: only reviewThreads, whose
// nodes have a connection of their own, pays for its `first`. The rest may ask for more at no price.
// shortcut: a thread gives its last 10 comments and a PR its 100 latest reviews; the user's own comment further back in a thread of a colleague's PR does not count as taking part in it; page them as the threads when such a PR appears.
const pullFields = (reviewers: boolean): string =>
  [
    'number title url state isDraft isCrossRepository headRepositoryOwner { login } createdAt updatedAt baseRefName baseRefOid headRefName headRefOid reviewDecision mergeable mergeStateStatus additions deletions',
    'author { login }',
    'commits(last: 1) { nodes { commit { author { user { login } } statusCheckRollup { state } } } }',
    `baseRef { ${baseRules(reviewers)} }`,
    'reviewRequests(first: 100) { nodes { asCodeOwner requestedReviewer { __typename ... on User { login } ... on Team { slug combinedSlug } } } }',
    'latestOpinionatedReviews(first: 100) { nodes { author { login } state submittedAt authorCanPushToRepository commit { oid } } }',
    `reviewThreads(first: 50) { ${THREADS} }`,
    `comments(last: 20) { ${CONVERSATION} }`,
  ].join(' ')
export const PULL_FIELDS = pullFields(true)
/** PULL_FIELDS without the rulesets' required reviewers: the light query of a repository GitHub fails on them. */
export const PULL_FIELDS_LIGHT = pullFields(false)

/**
 * GitHub's internal error of a GraphQL query ("Something went wrong while executing your query on <time>. Please
 * include `<id>` …"). GitHub answers so, every time, for the required reviewers of the rulesets of some repositories
 * (worfy-polish 235): the details of their PRs are then read with PULL_FIELDS_LIGHT. GitHub's timeout starts with the
 * same words ("… This may be the result of a timeout, or it could be a GitHub bug.", with HTTP 502, 504 or 200): it
 * stays a timeout (failureOf), never this error.
 */
export const isGithubInternalError = (reason: string): boolean => /\bSomething went wrong while executing your query\b/u.test(reason) && failureOf(reason) !== 'timeout'

/** The search strings of a Project over `repos` (`owner/name`). */
// shortcut: one search names every repository, so a Project of very many repositories may pass GitHub's 256-character limit of a search; split `repos` into several searches when such a Project appears.
export function searchTerms(repos: readonly string[]): { review: string; involves: string } {
  const scope = `is:pr is:open archived:false ${repos.map((repo) => `repo:${repo}`).join(' ')}`
  return { review: `${scope} review-requested:@me`, involves: `${scope} involves:@me` }
}

export function searchArgs(repos: readonly string[]): string[] {
  const terms = searchTerms(repos)
  return ['api', 'graphql', '-f', `query=${SEARCH_QUERY}`, '-f', `review=${terms.review}`, '-f', `involves=${terms.involves}`]
}

/** A PR by its repository and number; `key` is `owner/name#N` in lower case. */
export interface PullRef {
  owner: string
  name: string
  number: number
}

const keyOf = (repo: string, number: number): string => `${repo.toLowerCase()}#${number}`
/** The repository of a PR, `owner/name` in lower case. */
const repoKeyOf = (ref: PullRef): string => `${ref.owner}/${ref.name}`.toLowerCase()

/** The PRs of `page` by their repository (`repoOf`, in any case), in the order of the page. */
export function byRepository<T>(page: readonly T[], repoOf: (pull: T) => string): T[][] {
  const groups = new Map<string, T[]>()
  for (const pull of page) {
    const repo = repoOf(pull).toLowerCase()
    groups.set(repo, [...(groups.get(repo) ?? []), pull])
  }
  return [...groups.values()]
}

/**
 * The details query of up to INBOX_DETAILS_PAGE PRs: alias `pN` from the variables `oN`, `nN`, `kN`. Without
 * `reviewers`, the light one (PULL_FIELDS_LIGHT).
 */
export function detailsArgs(page: readonly PullRef[], reviewers = true): string[] {
  const declared = page.map((_, n) => `$o${n}: String!, $n${n}: String!, $k${n}: Int!`).join(', ')
  const pull = reviewers ? PULL_FIELDS : PULL_FIELDS_LIGHT
  const fields = page.map((_, n) => `p${n}: repository(owner: $o${n}, name: $n${n}) { nameWithOwner pullRequest(number: $k${n}) { ${pull} } }`).join(' ')
  const vars = page.flatMap((ref, n) => ['-f', `o${n}=${ref.owner}`, '-f', `n${n}=${ref.name}`, '-F', `k${n}=${ref.number}`])
  return ['api', 'graphql', '-f', `query=query(${declared}) { ${RATE} ${fields} }`, ...vars]
}

/** The next page of one PR's review threads, or of the older comments of its conversation, past `cursor`. */
const REST = { reviewThreads: `reviewThreads(first: 100, after: $cursor) { ${THREADS} }`, comments: `comments(last: 100, before: $cursor) { ${CONVERSATION} }` }

function restArgs(ref: PullRef, of: keyof typeof REST, cursor: string): string[] {
  const query = `query($o0: String!, $n0: String!, $k0: Int!, $cursor: String!) { ${RATE} p0: repository(owner: $o0, name: $n0) { pullRequest(number: $k0) { ${REST[of]} } } }`
  return ['api', 'graphql', '-f', `query=${query}`, '-f', `o0=${ref.owner}`, '-f', `n0=${ref.name}`, '-F', `k0=${ref.number}`, '-f', `cursor=${cursor}`]
}

// ── the answers ──────────────────────────────────────────────────────────────

const rateSchema = z.object({ limit: z.number(), remaining: z.number(), resetAt: z.string() }).nullish().catch(null)
const loginSchema = z
  .object({ login: z.string() })
  .nullish()
  .catch(null)
  .transform((actor) => actor?.login ?? null)
const nodes = <T extends z.ZodType>(item: T) =>
  z
    .object({ nodes: z.array(item.nullable().catch(null)).nullish() })
    .nullish()
    .transform((connection) => (connection?.nodes ?? []).filter((node): node is NonNullable<z.output<T>> => node != null))

/** One page of a connection GitHub gives in several. */
interface Page<T> {
  nodes: T[]
  /** The nodes GitHub gave, those worfy could not parse among them. */
  size: number
  /** The nodes of the whole connection. */
  total: number
  /** Where the next page begins; null when this one ends the connection. */
  cursor: string | null
}
const paged = <T extends z.ZodType>(item: T) =>
  z
    .object({
      totalCount: z.number().int().nonnegative().nullish().catch(null),
      pageInfo: z
        .object({ hasNextPage: z.boolean(), endCursor: z.string().nullable(), hasPreviousPage: z.boolean(), startCursor: z.string().nullable() })
        .partial()
        .nullish()
        .catch(null),
      nodes: z.array(item.nullable().catch(null)).nullish(),
    })
    .nullish()
    .transform((connection): Page<NonNullable<z.output<T>>> => {
      const page = connection?.pageInfo
      const size = connection?.nodes?.length ?? 0
      return {
        nodes: (connection?.nodes ?? []).filter((node): node is NonNullable<z.output<T>> => node != null),
        size,
        total: connection?.totalCount ?? size,
        cursor: (page?.hasNextPage === true ? page.endCursor : page?.hasPreviousPage === true ? page.startCursor : null) ?? null,
      }
    })

const commentSchema = z
  .object({ id: z.string(), databaseId: z.number().int().nullish().catch(null), author: loginSchema, body: z.string().catch(''), createdAt: z.string(), url: z.string().catch('') })
  .transform((comment): InboxComment => ({ ...comment, databaseId: comment.databaseId ?? null }))
const threadSchema = z
  .object({
    id: z.string(),
    isResolved: z.boolean().catch(false),
    isOutdated: z.boolean().catch(false),
    path: z.string().nullish().catch(null),
    line: z.number().int().nullish().catch(null),
    diffSide: z.enum(['LEFT', 'RIGHT']).nullish().catch(null),
    viewerCanReply: z.boolean().catch(false),
    comments: nodes(commentSchema),
  })
  .transform(({ diffSide, ...thread }): InboxThread & { side: 'LEFT' | 'RIGHT' } => ({ ...thread, path: thread.path ?? null, line: thread.line ?? null, side: diffSide ?? 'RIGHT' }))
const threadsSchema = paged(threadSchema)
const conversationSchema = paged(commentSchema)

/** A rule of the base branch: only a PULL_REQUEST rule asks for reviews; any other reads as null. */
const ruleSchema = z
  .object({
    type: z.string(),
    parameters: z
      .object({
        requiredApprovingReviewCount: z.number().int().nonnegative().catch(0),
        dismissStaleReviewsOnPush: z.boolean().catch(false),
        requireCodeOwnerReview: z.boolean().catch(false),
        requireLastPushApproval: z.boolean().catch(false),
        requireExtraApprovalForUnattributedChanges: z.boolean().catch(false),
        requiredReviewers: z.array(z.unknown()).nullish().catch(null),
      })
      .nullish()
      .catch(null),
  })
  .transform(({ type, parameters }): PullRequestRule | null =>
    type !== 'PULL_REQUEST' || parameters == null
      ? null
      : {
          requiredApprovingReviewCount: parameters.requiredApprovingReviewCount,
          dismissStaleReviewsOnPush: parameters.dismissStaleReviewsOnPush,
          requireCodeOwnerReview: parameters.requireCodeOwnerReview,
          requireLastPushApproval: parameters.requireLastPushApproval,
          moreRules: parameters.requireExtraApprovalForUnattributedChanges || (parameters.requiredReviewers ?? []).length > 0,
        },
  )
const protectionSchema = z
  .object({
    requiresApprovingReviews: z.boolean().catch(false),
    requiredApprovingReviewCount: z.number().int().nonnegative().nullish().catch(null),
    requiresCodeOwnerReviews: z.boolean().catch(false),
    dismissesStaleReviews: z.boolean().catch(false),
    requireLastPushApproval: z.boolean().catch(false),
  })
  .nullish()
  .catch(null)
  .transform((rule): ProtectionRule | null => (rule == null ? null : { ...rule, requiredApprovingReviewCount: rule.requiredApprovingReviewCount ?? null }))

const ROLLUP: Record<string, CiState> ={ SUCCESS: 'passing', FAILURE: 'failing', ERROR: 'failing', PENDING: 'running', EXPECTED: 'running' }

const pullSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  isDraft: z.boolean().catch(false),
  isCrossRepository: z.boolean().catch(false),
  headRepositoryOwner: z.object({ login: z.string() }).nullish().catch(undefined),
  createdAt: z.string(),
  updatedAt: z.string(),
  headRefName: z.string().catch(''),
  headRefOid: z.string().nullish().catch(null),
  baseRefName: z.string().nullish().catch(null),
  baseRefOid: z.string().nullish().catch(null),
  reviewDecision: z.string().nullish().catch(null),
  mergeable: z.string().nullish().catch(null),
  mergeStateStatus: z.string().nullish().catch(null),
  additions: z.number().int().nonnegative().nullish().catch(null),
  deletions: z.number().int().nonnegative().nullish().catch(null),
  author: loginSchema,
  commits: nodes(
    z.object({
      commit: z.object({
        author: z
          .object({ user: loginSchema })
          .nullish()
          .catch(null)
          .transform((author) => author?.user ?? null),
        statusCheckRollup: z.object({ state: z.string() }).nullish().catch(null),
      }),
    }),
  ),
  baseRef: z
    .object({ rules: nodes(ruleSchema), branchProtectionRule: protectionSchema })
    .nullish()
    .catch(null),
  reviewRequests: nodes(
    z.object({
      asCodeOwner: z.boolean().nullish().catch(null),
      requestedReviewer: z.object({ __typename: z.string().optional(), login: z.string().optional(), slug: z.string().optional(), combinedSlug: z.string().optional() }).nullish(),
    }),
  ),
  latestOpinionatedReviews: nodes(
    z.object({
      author: loginSchema,
      state: z.string(),
      submittedAt: z.string().nullish().catch(null),
      authorCanPushToRepository: z.boolean().nullish().catch(null),
      commit: z.object({ oid: z.string() }).nullish().catch(null),
    }),
  ),
  reviewThreads: threadsSchema,
  comments: conversationSchema,
})
type RawPull = z.output<typeof pullSchema>

/**
 * A PR as the reader keeps it: InboxPull, and whether it comes from a fork (worfy-pr-follow ticket 01) and whose, which only the
 * row of the snapshot carries on; the groups do not read it. With them its approvals by the rules of its base branch
 * (worfy-pr-review ticket 02), which the groups do not read either: Ready stays on `decisionOf`.
 */
export type ReadPull = InboxPull & { isCrossRepository?: boolean; headOwner?: string | null; approvals?: PrApprovals; baseRefName?: string | null; baseRefOid?: string | null }

/**
 * `reviewers` false — read with the light query: the required reviewers of each PULL_REQUEST rule are unknown, so the
 * rule has more than worfy counts, and GitHub's `reviewDecision` decides (worfy-polish 235).
 */
function toPull(repo: string, raw: RawPull, reviewers: boolean): ReadPull {
  const head = raw.commits.at(-1)?.commit
  const rollup = head?.statusCheckRollup?.state
  const rules = raw.baseRef?.rules ?? []
  const approvals = approvalsOf({
    author: raw.author,
    headRefOid: raw.headRefOid ?? null,
    lastPusher: head?.author ?? null,
    reviewDecision: raw.reviewDecision ?? null,
    rules: reviewers ? rules : rules.map((rule) => ({ ...rule, moreRules: true })),
    protection: raw.baseRef?.branchProtectionRule ?? null,
    reviews: raw.latestOpinionatedReviews.map((review) => ({ author: review.author, state: review.state, authorCanPush: review.authorCanPushToRepository ?? null, commit: review.commit?.oid ?? null })),
    codeOwnerRequests: raw.reviewRequests.flatMap(({ asCodeOwner, requestedReviewer: who }) => {
      const name = who?.login ?? who?.combinedSlug ?? who?.slug
      return asCodeOwner === true && name !== undefined ? [name] : []
    }),
    // Every open request for the reviewers of the Approvals cell (worfy-pr-review ticket 03); a request without a
    // reviewer is a team the token cannot see.
    requests: raw.reviewRequests.map(({ asCodeOwner, requestedReviewer: who }) => ({
      name: who?.login ?? who?.combinedSlug ?? who?.slug ?? null,
      team: who?.login === undefined,
      codeOwner: asCodeOwner === true,
    })),
  })
  return {
    approvals,
    repo,
    number: raw.number,
    title: raw.title,
    url: raw.url,
    state: raw.state,
    isDraft: raw.isDraft,
    isCrossRepository: raw.isCrossRepository,
    ...(raw.headRepositoryOwner === undefined ? {} : { headOwner: raw.headRepositoryOwner?.login ?? null }),
    baseRefName: raw.baseRefName ?? null,
    baseRefOid: raw.baseRefOid ?? null,
    author: raw.author,
    headRefName: raw.headRefName,
    headRefOid: raw.headRefOid ?? null,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    reviewDecision: raw.reviewDecision ?? null,
    mergeable: raw.mergeable ?? null,
    mergeStateStatus: raw.mergeStateStatus ?? null,
    additions: raw.additions ?? null,
    deletions: raw.deletions ?? null,
    ci: rollup === undefined ? null : (ROLLUP[rollup] ?? null),
    reviewRequests: raw.reviewRequests.map(({ requestedReviewer: who }) => ({ login: who?.login ?? null, team: who?.slug ?? null })),
    reviews: raw.latestOpinionatedReviews.map((review) => ({ author: review.author, state: review.state, submittedAt: review.submittedAt ?? null })),
    threads: raw.reviewThreads.nodes,
    comments: raw.comments.nodes,
  }
}

/** `{ [field]: n }`, the nodes past `pages` of one connection; nothing when the last page ended it. */
function unread<F extends 'unreadThreads' | 'unreadComments'>(field: F, pages: readonly Page<unknown>[]): { [K in F]?: number } {
  const last = pages.at(-1)
  if (last === undefined || last.cursor === null) return {}
  const read = pages.reduce((sum, page) => sum + page.size, 0)
  return { [field]: Math.max(1, last.total - read) } as { [K in F]?: number }
}

/**
 * A PR of a details answer (`pN.pullRequest`) as the reader keeps it; null for a PR GitHub gave none of, or one this
 * build cannot parse. The PR search reads the PRs outside the inbox with it (worfy-pr-review ticket 04). `reviewers`
 * false — an answer of the light query (detailsArgs). Its threads past the first page are only counted: the inbox reads
 * them (readRest), the search, whose rows have no group, does not.
 */
export function readPull(repo: string, raw: unknown, reviewers = true): ReadPull | null {
  const parsed = pullSchema.safeParse(raw)
  return parsed.success ? { ...toPull(repo, parsed.data, reviewers), ...unread('unreadThreads', [parsed.data.reviewThreads]) } : null
}

const foundSchema = z.object({ number: z.number().int().positive(), updatedAt: z.string(), repository: z.object({ nameWithOwner: z.string() }) })
const searchSchema = z.object({
  data: z.object({
    viewer: z.object({ login: z.string() }),
    rateLimit: rateSchema,
    review: z.object({ nodes: z.array(z.unknown()).catch([]) }),
    involves: z.object({ nodes: z.array(z.unknown()).catch([]) }),
  }),
})

type Rate = z.output<typeof rateSchema>

/** What a failure of gh says about GitHub's side: a timeout a lighter page may get past, a 503, or neither. */
function failureOf(reason: string): 'timeout' | 'unavailable' | null {
  if (/\bHTTP 50[24]\b|may be the result of a timeout|unexpected end of JSON input/iu.test(reason)) return 'timeout'
  if (/\bHTTP 503\b/u.test(reason)) return 'unavailable'
  return null
}

/** gh's reason, without a token gh may have printed in it: it goes to the view as it is. */
const messageOf = (error: unknown): string => redactSecrets(error instanceof Error ? error.message : String(error))

/** gh's reason for a GraphQL NOT_FOUND: a PR or repository of the page GitHub cannot resolve, which fails the whole call. */
const UNRESOLVED = /\bCould not resolve to a (?:PullRequest|Repository)\b/u

/** What a cached PR's next read depends on while its `updatedAt` stays (rereadDue). */
export type CachedRead = Pick<CachedPull, 'readAt' | 'again'> & { pull: Pick<InboxPull, 'state' | 'ci' | 'mergeStateStatus'> }

/**
 * Whether a cached PR may have changed though its `updatedAt` stays: CI runs, mergeability is not computed yet (GitHub
 * computes none of a PR that is not open), or the rest of it did not read.
 */
const unsettled = ({ pull, again }: CachedRead): boolean => again || pull.ci === 'running' || (pull.state === 'OPEN' && mergeStateUnknown(pull))

/**
 * `read` with the conflict of `before`, the same PR as last read, while GitHub works out the merge state anew (worfy-polish
 * ticket 522): it answers UNKNOWN each time the base branch moves, and that ends no conflict of a head that is the same on the same base.
 */
function keptConflict(read: Omit<CachedPull, 'readAt'>, before: ReadPull | undefined): Omit<CachedPull, 'readAt'> {
  const { pull } = read
  if (pull.state !== 'OPEN' || !mergeStateUnknown(pull) || before?.mergeStateStatus !== 'DIRTY' || pull.headRefOid === null || before.headRefOid !== pull.headRefOid || before.baseRefName !== pull.baseRefName) return read
  return { pull: { ...pull, mergeable: before.mergeable, mergeStateStatus: before.mergeStateStatus }, again: true }
}

/** Whether a cached PR is read again though its `updatedAt` stays: it is unsettled, or was read INBOX_REREAD_MS ago. The PR search has the same rule. */
export const rereadDue = (cached: CachedRead, now: number): boolean => unsettled(cached) || now - cached.readAt >= INBOX_REREAD_MS

// ── the reader ───────────────────────────────────────────────────────────────

/** A Project of this Machine as the reader sees it. */
export interface PrInboxProject {
  id: string
  root: string
  /** The Project's data folder: settings.json and pr-inbox.json. */
  dataDir: string
}

export interface PrInboxOptions {
  run: GhRunner
  /** The Projects of this Machine. */
  projects: () => readonly PrInboxProject[]
  /** Whether the Project's settings let the inbox read (prInboxSetting of src/main/projects/pr-inbox-state.ts). */
  enabled: (project: PrInboxProject) => boolean
  /** The Project's GitHub account (readGithubAccount); null — gh's own account. A rejection is a failed read: the rows and the account of the read before stay. */
  account: (root: string) => Promise<string | null>
  /** The Project's repositories on GitHub, `owner/name` (remoteRepos). */
  repos: (root: string) => Promise<readonly string[]>
  /** What the Tickets of the Project may call each of them, by `owner/name` in lower case (reposInProject): the rows carry it. Nothing by default. */
  inProject?: (root: string) => Promise<ReadonlyMap<string, RepoInProject>>
  /** A Project's inbox changed: a read answered, a PR was refreshed or marked seen. */
  onChange?: (projectId: string) => void
  now?: () => number
  /** The pause before the n-th retry is n times this; 5 s by default. */
  retryWaitMs?: number
  searchIntervalMs?: number
  maxIntervalMs?: number
  /**
   * What the reads tell Health check (worfy-auth-check ticket 07): a sign-in GitHub refused puts the Project's GitHub
   * access row out of `ok`, the next read that answers takes it back, and the snapshot's error is then that row's
   * reason. Nothing by default.
   */
  health?: GithubHealth
  /** The notifications trigger of ticket 08; without it the inbox reads by its search alone. */
  notifications?: {
    /** Whether a window of worfy has the focus: GitHub's poll interval then, every 5 minutes otherwise. */
    focused: () => boolean
  }
}

interface CachedPull {
  pull: ReadPull
  /** When its details were read last. */
  readAt: number
  /** The rest of its threads or comments did not read, short of the limit, or its conflict is the one read before (keptConflict): the next search reads the PR again. */
  again: boolean
}

interface AccountCache {
  viewer: string | null
  pulls: Map<string, CachedPull>
  /** No call of this account before this time: set by a rate limit below RATE_LIMIT_FLOOR. */
  pausedUntil: number
  pauseReason: string | null
  /**
   * The repositories (repoKeyOf) whose details query with the rulesets' required reviewers failed with GitHub's
   * internal error while the light one answered: their PRs are read with the light query at once, until worfy restarts.
   */
  lightRepos: Set<string>
}

interface ProjectState {
  /** The account's cache key: its login, '' for gh's own account. */
  account: string | null
  repos: string[]
  inProject: ReadonlyMap<string, RepoInProject>
  /** The PRs the last search found, by key, with their `updatedAt` then and whether a review is asked. */
  members: Map<string, { updatedAt: string; reviewRequested: boolean }>
  /** Each of the two searches of the last one gave fewer than INBOX_SEARCH_LIMIT PRs: `members` is every open PR. */
  searchComplete: boolean
  enabled: boolean
  /** Off by the Project's switch, seen at a look; the snapshot is then on again, not read yet, as soon as the switch is. */
  switchedOff: boolean
  readAt: number | null
  /** When the last read began, whatever its end: the read on opening waits INBOX_OPEN_READ_MS after it. */
  startedAt: number
  nextAt: number
  intervalMs: number
  error: string | null
  /** The last read failed because GitHub refused the sign-in (isSignInFailure). */
  signIn: boolean
  /** The last read failed because GitHub gave no answer (isConnectionFailure): an open of the view does not wait for the backoff. */
  offline: boolean
  running: Promise<void> | null
}

export class PrInbox {
  private readonly states = new Map<string, ProjectState>()
  private readonly accounts = new Map<string, AccountCache>()
  private readonly now: () => number
  private readonly base: number
  private readonly max: number
  private ticking = false
  /** The reads of Projects, one after another: a tick and the first `prInbox.get` of a Project wait for each other. */
  private queue: Promise<unknown> = Promise.resolve()
  /** The read a Retry asked for, by Project id, until it ends (`readAgain`). */
  private readonly again = new Map<string, Promise<void>>()
  private readonly trigger: NotificationsTrigger | null
  private readonly health: GithubHealth

  constructor(private readonly options: PrInboxOptions) {
    // Date.now read at each call, so an e2e test may move main's clock for the reader and the digest alike.
    this.now = options.now ?? (() => Date.now())
    this.base = options.searchIntervalMs ?? INBOX_SEARCH_INTERVAL_MS
    this.max = options.maxIntervalMs ?? INBOX_MAX_INTERVAL_MS
    this.health = options.health ?? NO_GITHUB_HEALTH
    const notifications = options.notifications
    this.trigger =
      notifications === undefined
        ? null
        : new NotificationsTrigger({ run: options.run, accounts: () => this.notificationAccounts(), refresh: async (repo, number) => void (await this.refresh(repo, number)), focused: notifications.focused, now: this.now, onOff: (account) => this.changedAccount(account) })
  }

  /** Reads every Project whose search is due, one after another, so a second Project of an account finds the first one's details. */
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      await this.serial(async () => {
        const projects = this.options.projects()
        this.forget(new Set(projects.map((project) => project.id)))
        for (const project of projects) await this.pollIfDue(project)
        await this.trigger?.tick()
      })
    } finally {
      this.ticking = false
    }
  }

  /**
   * Reads the Project now if it was never read, as the first `prInbox.get` asks, or if it was off and its switch is
   * on again (worfy-pr-inbox ticket 03): the view then fills at once, not at the next tick. In the queue of the
   * ticks, so N Projects opened at start search one after another and the second sees a rate-limit pause of the
   * first. A Project off for want of a repository on GitHub is looked at again only when its time has come
   * (pollIfDue), and a Project whose switch is off answers at once, without waiting behind another's read.
   */
  async ensureRead(projectId: string): Promise<void> {
    const project = this.projectOf(projectId)
    const running = this.states.get(projectId)?.running
    if (running) return running
    const due = (): boolean => {
      const state = this.states.get(projectId)
      return state === undefined || (!state.enabled && this.options.enabled(project))
    }
    if (!due()) return
    // A tick in front of this one may have read the Project already: pollIfDue then finds it not due.
    await this.serial(() => this.pollIfDue(project))
  }

  /**
   * Reads the Project now, out of turn of the timer, as opening the Pull requests view asks (worfy-polish 125); the
   * timer's next search then comes 5 minutes after this read. Nothing within INBOX_OPEN_READ_MS of the Project's last
   * read, during its account's rate-limit pause, before the backoff after a failed read has passed (unless GitHub gave
   * no answer to it: isConnectionFailure), or for a Project
   * whose switch is off. A read already under way is not started again: the open waits for it. In the queue of the
   * ticks, as ensureRead.
   */
  readOnOpen(projectId: string): Promise<void> {
    return this.readOutOfTurn(projectId, (project) => this.openReadDue(project))
  }

  /**
   * Reads the Project now because the person pressed Retry after a failed first read (worfy-polish 622). Neither the 30
   * seconds of the open nor worfy's own backoff holds it: a person presses, not a timer. A pause GitHub gave does, by the
   * rate limit of an answer or by a refusal for it, and so does the Project's switch. In the queue of the ticks, as
   * ensureRead; presses while one waits or reads share its read. One that fails leaves the timer's next search as it was.
   */
  readAgain(projectId: string): Promise<void> {
    const pressed = this.again.get(projectId)
    if (pressed !== undefined) return pressed
    const read = this.readOutOfTurn(projectId, (project) => this.againDue(project), true).finally(() => {
      this.again.delete(projectId)
    })
    this.again.set(projectId, read)
    return read
  }

  /** Whether Retry may read the Project now: the rules of readAgain. */
  private againDue(project: PrInboxProject): boolean {
    if (!this.options.enabled(project)) return false
    const state = this.states.get(project.id)
    if (state === undefined) return true
    if (state.running) return false
    if (state.error !== null && RATE_LIMIT.test(state.error) && this.now() < state.nextAt) return false
    return this.accountPause(state.account) === null
  }

  /** Reads the Project out of turn of the timer while `due` says so; a read already under way is waited for. */
  private async readOutOfTurn(projectId: string, due: (project: PrInboxProject) => boolean, pressed = false): Promise<void> {
    const project = this.projectOf(projectId)
    const running = this.states.get(projectId)?.running
    if (running) return running
    if (!due(project)) return
    // A read queued in front of this one, by a tick or another open, may have read the Project already.
    await this.serial(() => (due(project) ? this.pollIfDue(project, true, pressed) : (this.states.get(projectId)?.running ?? Promise.resolve())))
  }

  /** Whether an open of the view may read the Project now: the rules of readOnOpen. */
  private openReadDue(project: PrInboxProject): boolean {
    if (!this.options.enabled(project)) return false
    const state = this.states.get(project.id)
    if (state === undefined) return true
    if (state.running) return false
    const now = this.now()
    if (now - state.startedAt < INBOX_OPEN_READ_MS) return false
    // The backoff after a failed read: the interval was doubled, and GitHub is not asked again before its time — unless
    // GitHub gave no answer at all (worfy-polish 233): the network is often back long before the doubled interval.
    if (state.intervalMs > this.base && now < state.nextAt && !state.offline) return false
    return this.accountPause(state.account) === null
  }

  /** Runs `work` after every read queued before it; a failed one does not stop the queue. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work)
    this.queue = next.catch(() => undefined)
    return next
  }

  /** The timer of the app: a look every `everyMs`; returns its stop. */
  start(everyMs = INBOX_TICK_MS): () => void {
    const timer = setInterval(() => void this.tick().catch((error: unknown) => console.warn('[pr-inbox] a read failed', error)), everyMs)
    timer.unref?.()
    return () => clearInterval(timer)
  }

  /**
   * Reads the details of one PR now, outside the search queue, for every account whose Projects read `repo`; a PR the
   * last search did not find joins those Projects until the next search. Nothing for a repository no Project reads,
   * a Project that is off or never read, or an account waiting for its rate limit. Answers why the read failed, by the id
   * of each Project whose row is then an older read. The wait for the rate limit is no failure: it begins while a tenth of
   * the limit is left (RATE_LIMIT_FLOOR).
   */
  async refresh(repo: string, number: number): Promise<ReadonlyMap<string, string>> {
    const failures = new Map<string, string>()
    const key = keyOf(repo, number)
    const [owner = '', name = ''] = repo.split('/')
    const byAccount = new Map<string, { project: PrInboxProject; state: ProjectState }[]>()
    for (const project of this.options.projects()) {
      const state = this.states.get(project.id)
      // Not read yet: its account may not be known either, and gh's own must not stand in for it (worfy-polish 429).
      if (state === undefined || !state.enabled || state.readAt === null || !this.options.enabled(project)) continue
      if (!state.repos.some((each) => each.toLowerCase() === repo.toLowerCase())) continue
      const account = state.account ?? ''
      byAccount.set(account, [...(byAccount.get(account) ?? []), { project, state }])
    }
    for (const [account, readers] of byAccount) {
      const cache = this.cacheOf(account)
      if (cache.pausedUntil > this.now()) continue
      const [first] = readers
      try {
        const env = await this.envOf(first!.project.root, first!.state.account)
        await this.readPage([{ owner, name, number }], first!.project.root, env, cache, new Map([[key, repo]]))
      } catch (error) {
        for (const { project, state } of readers) {
          this.failed(project, state, error)
          failures.set(project.id, this.errorOf(project, state) ?? messageOf(error))
        }
      }
      const pull = cache.pulls.get(key)?.pull
      for (const { project, state } of readers) {
        if (pull === undefined || pull.state !== 'OPEN') state.members.delete(key)
        else if (!state.members.has(key)) state.members.set(key, { updatedAt: pull.updatedAt, reviewRequested: cache.viewer !== null && pull.reviewRequests.some((request) => same(request.login, cache.viewer!)) })
        this.options.onChange?.(project.id)
      }
    }
    return failures
  }

  /** The Project's inbox as last read. */
  snapshot(projectId: string): PrInboxSnapshot {
    const project = this.projectOf(projectId)
    const state = this.states.get(projectId)
    const on = this.options.enabled(project) && (state === undefined || state.enabled || state.switchedOff)
    const cache = state ? this.accounts.get(state.account ?? '') : undefined
    const viewer = cache?.viewer ?? null
    const members: InboxMember[] = []
    if (on && state && cache) {
      for (const [key, member] of state.members) {
        const cached = cache.pulls.get(key)
        if (cached) members.push({ pull: cached.pull, reviewRequested: member.reviewRequested })
      }
    }
    const seen = members.length > 0 ? readPrInboxState(project.dataDir).pulls : {}
    const grouped = groupPulls(members, viewer ?? '')
    return {
      projectId,
      enabled: on,
      viewer,
      groups: PR_INBOX_GROUPS.map((group) => ({ group, rows: withNames(grouped.get(group)!.map(({ pull, viaTeam }) => rowOf(pull, viaTeam, viewer, seen[keyOf(pull.repo, pull.number)]?.seenAt ?? null)), state?.inProject ?? new Map()) })),
      readAt: state?.readAt == null ? null : new Date(state.readAt).toISOString(),
      // -Infinity until the first read ends: no time to show yet.
      nextSearchAt: on && state && Number.isFinite(state.nextAt) ? new Date(state.nextAt).toISOString() : null,
      error: on && state ? this.errorOf(project, state) : null,
      signInFailed: on && state !== undefined && state.signIn,
      notice: on && state ? (this.trigger?.notice(state.account ?? '') ?? null) : null,
      // By the search, not by the rows: a PR whose details did not read is out of the cache, and still open.
      search: on && state && state.readAt !== null ? { complete: state.searchComplete, found: [...state.members.keys()].sort() } : null,
    }
  }

  /** The user has seen the PR now: its head commit and newest comment go into pr-inbox.json, with the time. */
  markSeen(projectId: string, repo: string, number: number): PrInboxSnapshot {
    const project = this.projectOf(projectId)
    const key = keyOf(repo, number)
    const state = this.states.get(projectId)
    const pull = state?.members.has(key) ? this.accounts.get(state.account ?? '')?.pulls.get(key)?.pull : undefined
    if (pull === undefined) throw new Error(`${repo}#${number} is not in the PR inbox of this Project`)
    const newest = commentsOf(pull).sort((a, b) => timeOf(a.createdAt) - timeOf(b.createdAt)).at(-1)
    writeSeenPull(project.dataDir, key, { seenAt: new Date(this.now()).toISOString(), seenHeadOid: pull.headRefOid, lastSeenCommentId: newest?.id ?? null })
    this.options.onChange?.(projectId)
    return this.snapshot(projectId)
  }

  /**
   * The rate-limit pause of an account (null — gh's own): set by the inbox's reads and by the PR search's alike
   * (worfy-pr-review ticket 04), so neither spends what the other left; null when its calls may run.
   */
  accountPause(account: string | null): { until: number; reason: string } | null {
    const cache = this.accounts.get(account ?? '')
    return cache !== undefined && cache.pausedUntil > this.now() ? { until: cache.pausedUntil, reason: cache.pauseReason ?? '' } : null
  }

  /** A read of the account outside the inbox (the PR search) saw this `rateLimit`: below RATE_LIMIT_FLOOR the inbox waits too. */
  noteAccountRate(account: string | null, rate: unknown): void {
    this.noteRate(this.cacheOf(account ?? ''), rateSchema.parse(rate))
  }

  /** GitHub refused a read of the account outside the inbox for its rate limit: the inbox waits until `until` too. */
  pauseAccount(account: string | null, until: number, reason: string): void {
    const cache = this.cacheOf(account ?? '')
    if (until <= cache.pausedUntil) return
    cache.pausedUntil = until
    cache.pauseReason = reason
  }

  /** Tells every Project of the account (its cache key) that its snapshot changed. */
  private changedAccount(account: string): void {
    for (const [projectId, state] of this.states) if ((state.account ?? '') === account) this.options.onChange?.(projectId)
  }

  /** The accounts of the Projects read so far, with their repositories, for the notifications trigger. */
  private notificationAccounts(): NotificationsAccount[] {
    const byAccount = new Map<string, NotificationsAccount & { repos: string[]; dataDirs: string[] }>()
    for (const project of this.options.projects()) {
      const state = this.states.get(project.id)
      if (state === undefined || !state.enabled || state.readAt === null || !this.options.enabled(project)) continue
      const key = state.account ?? ''
      const account = byAccount.get(key) ?? { key, root: project.root, repos: [], dataDirs: [], env: () => this.envOf(project.root, state.account) }
      for (const repo of state.repos) if (!account.repos.some((each) => each.toLowerCase() === repo.toLowerCase())) account.repos.push(repo)
      account.dataDirs.push(project.dataDir)
      byAccount.set(key, account)
    }
    return [...byAccount.values()]
  }

  private projectOf(projectId: string): PrInboxProject {
    const project = this.options.projects().find((each) => each.id === projectId)
    if (project === undefined) throw new Error(`${projectId} is not a Project of this Machine`)
    return project
  }

  private stateOf(projectId: string): ProjectState {
    let state = this.states.get(projectId)
    if (state === undefined) {
      state = { account: null, repos: [], inProject: new Map(), members: new Map(), searchComplete: false, enabled: true, switchedOff: false, readAt: null, startedAt: -Infinity, nextAt: -Infinity, intervalMs: this.base, error: null, signIn: false, offline: false, running: null }
      this.states.set(projectId, state)
    }
    return state
  }

  private cacheOf(account: string): AccountCache {
    let cache = this.accounts.get(account)
    if (cache === undefined) {
      cache = { viewer: null, pulls: new Map(), pausedUntil: -Infinity, pauseReason: null, lightRepos: new Set() }
      this.accounts.set(account, cache)
    }
    return cache
  }

  /** Reads the Project when its search is due, or now with `now` (the read on opening); a Project turned off is only marked off. */
  private async pollIfDue(project: PrInboxProject, now = false, pressed = false): Promise<void> {
    const state = this.stateOf(project.id)
    if (!this.options.enabled(project)) {
      const was = state.enabled
      this.turnOff(state)
      state.switchedOff = true
      // Read at once when it is turned on again.
      state.nextAt = -Infinity
      // Told once, when it goes off: the PR inbox notifications (src/main/notify.ts) then forget the Project, and a
      // read after it is on again is a first read (worfy-pr-inbox ticket 07).
      if (was) this.options.onChange?.(project.id)
      return
    }
    if (state.running) return state.running
    if (!now && this.now() < state.nextAt) return
    state.running = this.poll(project, state, pressed).finally(() => {
      state.running = null
    })
    return state.running
  }

  /**
   * The Project goes off: what it read is forgotten, its time and error too. On again it is not read yet, so nothing
   * takes its empty list for the open PRs (worfy-polish ticket 350).
   */
  private turnOff(state: ProjectState): void {
    state.enabled = false
    state.members.clear()
    state.searchComplete = false
    state.readAt = null
    state.error = null
    state.signIn = false
    state.offline = false
  }

  /** A read of the Project failed: its reason in the snapshot, and Health check told when GitHub refused the sign-in. */
  private failed(project: PrInboxProject, state: ProjectState, error: unknown): void {
    state.error = messageOf(error)
    state.signIn = isSignInFailure(state.error)
    state.offline = isConnectionFailure(state.error)
    this.health.failed(project.root, state.error)
  }

  /**
   * The snapshot's error: after a sign-in GitHub refused, the reason of the Project's GitHub access row while it is
   * not `ok` (ticket 05 names whose token gh took there, ticket 06 an organization's SSO), else gh's own words.
   */
  private errorOf(project: PrInboxProject, state: ProjectState): string | null {
    if (!state.signIn) return state.error
    return this.health.reason(project.root) ?? state.error
  }

  private async envOf(root: string, account: string | null): Promise<GhEnv> {
    return accountAuth({ account: () => Promise.resolve(account), run: this.options.run })(root)
  }

  /** `pressed`: Retry asked for the read (readAgain). */
  private async poll(project: PrInboxProject, state: ProjectState, pressed: boolean): Promise<void> {
    const now = this.now()
    const due = state.nextAt
    state.startedAt = now
    try {
      state.repos = [...new Set(await this.options.repos(project.root))]
    } catch {
      state.repos = []
    }
    if (state.repos.length === 0) {
      // No repository on GitHub: off until the next look, without a gh call.
      this.turnOff(state)
      state.switchedOff = false
      state.nextAt = now + this.base
      this.options.onChange?.(project.id)
      return
    }
    // Without the names a row goes by the one on GitHub: no reason to lose the read.
    state.inProject = (await this.options.inProject?.(project.root).catch(() => undefined)) ?? new Map()
    state.enabled = true
    state.switchedOff = false
    let cache: AccountCache | undefined
    let kept = false
    try {
      state.account = await this.options.account(project.root)
      cache = this.cacheOf(state.account ?? '')
      if (cache.pausedUntil > now) {
        state.error = cache.pauseReason
        state.signIn = false
        state.offline = false
      } else {
        const env = await this.envOf(project.root, state.account)
        await this.search(project.root, state, env, cache)
        const moved = [...state.members].filter(([key, member]) => {
          const cached = cache!.pulls.get(key)
          return cached === undefined || timeOf(member.updatedAt) > timeOf(cached.pull.updatedAt)
        })
        // CI finishing or a new conflict does not move updatedAt: such PRs are read again too, one page at most — the
        // unsettled first, then the PRs read INBOX_REREAD_MS ago or earlier, the longest unread first.
        const movedKeys = new Set(moved.map(([key]) => key))
        const unmoved = [...state.members].filter(([key]) => !movedKeys.has(key)).map(([key]) => [key, cache!.pulls.get(key)!] as const)
        const settling = unmoved.filter(([, cached]) => unsettled(cached))
        const quiet = unmoved.filter(([, cached]) => !unsettled(cached) && rereadDue(cached, now)).sort(([, a], [, b]) => a.readAt - b.readAt)
        const stale = [...moved, ...[...settling, ...quiet].slice(0, INBOX_DETAILS_PAGE)]
        const repos = new Map(stale.map(([key]) => [key, this.repoOfKey(key, state)]))
        const refs = stale.map(([key]) => refOf(key, repos.get(key)!))
        for (let at = 0; at < refs.length && cache.pausedUntil <= now; at += INBOX_DETAILS_PAGE) {
          await this.readPage(refs.slice(at, at + INBOX_DETAILS_PAGE), project.root, env, cache, repos)
        }
        // Only now, with the details in: the search alone leaves the snapshot without the rows of the PRs it found, and
        // the morning digest takes a Project with a readAt as read (worfy-polish 117).
        state.readAt = now
        state.intervalMs = this.base
        state.error = cache.pausedUntil > now ? cache.pauseReason : null
        state.signIn = false
        state.offline = false
        // gh answered as the Project's account: a sign-in failure this reader reported is over.
        this.health.answered(project.root)
      }
    } catch (error) {
      this.failed(project, state, error)
      // A press that failed before the timer's time is none of its failures, whatever the number of presses: the timer
      // keeps its time and its interval. A refusal for the rate limit is a pause of GitHub's and puts it off.
      kept = pressed && now < due && !RATE_LIMIT.test(messageOf(error))
      // Without a cache the account did not read, and GitHub was not asked: no backoff towards it.
      if (cache !== undefined && !kept) state.intervalMs = Math.min(state.intervalMs * 2, this.max)
    }
    state.nextAt = Math.max(kept ? due : now + state.intervalMs, cache?.pausedUntil ?? -Infinity)
    this.prune()
    this.options.onChange?.(project.id)
  }

  /** The repository of a found PR as GitHub spelled it. */
  private repoOfKey(key: string, state: ProjectState): string {
    const slug = key.slice(0, key.lastIndexOf('#'))
    return state.repos.find((repo) => repo.toLowerCase() === slug) ?? slug
  }

  /** Runs a call; on HTTP 503 or a timeout, again after a pause, at most RETRIES times. */
  private async withRetries(call: () => Promise<string>, retryOn: (kind: 'timeout' | 'unavailable') => boolean): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await call()
      } catch (error) {
        const kind = failureOf(messageOf(error))
        if (kind === null || !retryOn(kind) || attempt >= RETRIES) throw error
        await sleep((this.options.retryWaitMs ?? RETRY_WAIT_MS) * (attempt + 1))
      }
    }
  }

  private async search(root: string, state: ProjectState, env: GhEnv, cache: AccountCache): Promise<void> {
    const stdout = await this.withRetries(() => this.options.run(searchArgs(state.repos), root, env), () => true)
    const { data } = searchSchema.parse(JSON.parse(stdout))
    cache.viewer = data.viewer.login
    this.noteRate(cache, data.rateLimit)
    const ours = new Set(state.repos.map((repo) => repo.toLowerCase()))
    const members = new Map<string, { updatedAt: string; reviewRequested: boolean }>()
    for (const [nodes, reviewRequested] of [
      [data.involves.nodes, false],
      [data.review.nodes, true],
    ] as const) {
      for (const node of nodes) {
        const found = foundSchema.safeParse(node)
        // An issue of the search, or a repository outside the Project.
        if (!found.success || !ours.has(found.data.repository.nameWithOwner.toLowerCase())) continue
        const key = keyOf(found.data.repository.nameWithOwner, found.data.number)
        members.set(key, { updatedAt: found.data.updatedAt, reviewRequested: reviewRequested || (members.get(key)?.reviewRequested ?? false) })
      }
    }
    state.members = members
    state.searchComplete = data.review.nodes.length < INBOX_SEARCH_LIMIT && data.involves.nodes.length < INBOX_SEARCH_LIMIT
  }

  /**
   * The details of `page` into the cache. A timeout (HTTP 502 or 504) asks the same PRs again in two halves, down to
   * one PR, which is then asked again like a 503: at most RETRIES times. A PR GitHub cannot resolve fails the whole
   * call in gh: the page's PRs are asked one by one, and the one that cannot be resolved leaves the cache.
   *
   * GitHub's internal error (isGithubInternalError, worfy-polish 235) on the whole query: a page of several
   * repositories is asked again repository by repository, and a page of one is asked once with the light query
   * (`light`); if that answers, the repository joins the account's `lightRepos`, whose PRs go straight to the light
   * query, apart from the rest of a page. The light query failing fails the read as any other error does.
   */
  private async readPage(page: readonly PullRef[], root: string, env: GhEnv, cache: AccountCache, repos: ReadonlyMap<string, string>, light = false): Promise<void> {
    const known = light ? [] : page.filter((ref) => cache.lightRepos.has(repoKeyOf(ref)))
    if (known.length > 0) {
      const whole = page.filter((ref) => !known.includes(ref))
      if (whole.length > 0) await this.readPage(whole, root, env, cache, repos)
      await this.readPage(known, root, env, cache, repos, true)
      return
    }
    let stdout: string
    try {
      stdout = await this.withRetries(() => this.options.run(detailsArgs(page, !light), root, env), (kind) => kind === 'unavailable' || page.length === 1)
    } catch (error) {
      const reason = messageOf(error)
      if (!light && isGithubInternalError(reason)) {
        const groups = byRepository(page, repoKeyOf)
        if (groups.length > 1) for (const group of groups) await this.readPage(group, root, env, cache, repos)
        else {
          await this.readPage(page, root, env, cache, repos, true)
          cache.lightRepos.add(repoKeyOf(page[0]!))
        }
        return
      }
      if (UNRESOLVED.test(reason)) {
        if (page.length === 1) cache.pulls.delete(keyOf(`${page[0]!.owner}/${page[0]!.name}`, page[0]!.number))
        else for (const ref of page) await this.readPage([ref], root, env, cache, repos, light)
        return
      }
      if (failureOf(reason) !== 'timeout' || page.length === 1) throw error
      const half = Math.ceil(page.length / 2)
      await this.readPage(page.slice(0, half), root, env, cache, repos, light)
      await this.readPage(page.slice(half), root, env, cache, repos, light)
      return
    }
    const json = z.object({ data: z.record(z.string(), z.unknown()) }).parse(JSON.parse(stdout))
    this.noteRate(cache, rateSchema.parse(json.data.rateLimit))
    for (const [n, ref] of page.entries()) {
      const key = keyOf(`${ref.owner}/${ref.name}`, ref.number)
      const raw = (json.data[`p${n}`] as { pullRequest?: unknown } | null | undefined)?.pullRequest
      const parsed = pullSchema.safeParse(raw)
      if (parsed.success) {
        const read = await this.readRest(toPull(repos.get(key) ?? `${ref.owner}/${ref.name}`, parsed.data, !light), parsed.data, ref, root, env, cache)
        cache.pulls.set(key, { ...keptConflict(read, cache.pulls.get(key)?.pull), readAt: this.now() })
      } else cache.pulls.delete(key)
    }
  }

  /**
   * `pull` with the threads and the comments its details query cut off (worfy-polish 339): no call for a PR whose 50
   * threads and last 20 comments say all. Never rejects: what did not read is counted in the PR, so the rest of the
   * inbox is read and the PR stays out of Ready, and `again` asks the next search for it.
   */
  private async readRest(pull: ReadPull, raw: RawPull, ref: PullRef, root: string, env: GhEnv, cache: AccountCache): Promise<Omit<CachedPull, 'readAt'>> {
    const { viewer } = cache
    if (pull.state !== 'OPEN') return { pull, again: false }
    const page = async (of: keyof typeof REST, cursor: string): Promise<unknown> => {
      if (cache.pausedUntil > this.now()) throw new Error(cache.pauseReason ?? 'the account waits for its rate limit')
      const stdout = await this.withRetries(() => this.options.run(restArgs(ref, of, cursor), root, env), () => true)
      const { data } = z.object({ data: z.object({ rateLimit: rateSchema, p0: z.object({ pullRequest: z.record(z.string(), z.unknown()) }) }) }).parse(JSON.parse(stdout))
      this.noteRate(cache, data.rateLimit)
      return data.p0.pullRequest[of]
    }
    let again = false
    /** The pages after `first`, while there are more, `wanted` asks for them and the limit allows. */
    const follow = async <T>(of: keyof typeof REST, first: Page<T>, parse: (answer: unknown) => Page<T>, wanted: (pages: readonly Page<T>[]) => boolean): Promise<Page<T>[]> => {
      const pages = [first]
      try {
        for (let cursor = first.cursor; cursor !== null && pages.length <= INBOX_REST_PAGES && wanted(pages); cursor = pages.at(-1)!.cursor) pages.push(parse(await page(of, cursor)))
      } catch (error) {
        again = true
        console.warn(`[pr-inbox] the rest of ${pull.repo}#${pull.number} (${of}) was not read: ${messageOf(error)}`)
      }
      return pages
    }
    const threadPages = await follow('reviewThreads', raw.reviewThreads, (answer) => threadsSchema.parse(answer), () => true)
    const threads = threadPages.flatMap((each): InboxThread[] => each.nodes)
    // A failed call: the threads the last read had stay, else the next good one would bring them back as new replies (PrInboxNotices).
    const before = again ? (cache.pulls.get(keyOf(pull.repo, pull.number))?.pull.threads ?? []) : []
    const whole: ReadPull = { ...pull, threads: [...threads, ...before.filter((old) => !threads.some((thread) => thread.id === old.id))], ...unread('unreadThreads', threadPages) }
    if (viewer === null) return { pull: whole, again }
    /** The conversation with its older pages: of those only what has a say in Needs my answer, which ends the reading, so one page has any. */
    const withComments = ([last, ...older]: readonly Page<InboxComment>[]): ReadPull => ({
      ...whole,
      comments: [...older.flatMap((each) => each.nodes.filter((comment) => bearsOnAnswer(comment, viewer))), ...(last?.nodes ?? [])],
    })
    const hides = (pages: readonly Page<InboxComment>[]): boolean => mayHideMention(withComments(pages), viewer, pages.at(-1)!.nodes[0]?.createdAt ?? '')
    const commentPages = await follow('comments', raw.comments, (answer) => conversationSchema.parse(answer), hides)
    return { pull: { ...withComments(commentPages), ...(hides(commentPages) ? unread('unreadComments', commentPages) : {}) }, again }
  }

  private noteRate(cache: AccountCache, rate: Rate): void {
    if (rate == null || rate.limit <= 0 || rate.remaining >= rate.limit * RATE_LIMIT_FLOOR) return
    const reset = timeOf(rate.resetAt)
    if (Number.isNaN(reset)) return
    cache.pausedUntil = reset
    cache.pauseReason = `GitHub rate limit: ${rate.remaining} of ${rate.limit} left; the PR inbox waits until ${rate.resetAt}`
  }

  /** Drops the state of every Project not in `listed` (removed from the list), and with it the details only it kept. */
  private forget(listed: ReadonlySet<string>): void {
    const before = this.states.size
    for (const id of this.states.keys()) if (!listed.has(id)) this.states.delete(id)
    if (this.states.size !== before) this.prune()
  }

  /** Drops the details no Project's last search found, account by account. */
  private prune(): void {
    for (const [account, cache] of this.accounts) {
      const wanted = new Set([...this.states.values()].filter((state) => (state.account ?? '') === account).flatMap((state) => [...state.members.keys()]))
      for (const key of cache.pulls.keys()) if (!wanted.has(key)) cache.pulls.delete(key)
    }
  }
}

function refOf(key: string, repo: string): PullRef {
  const [owner = '', name = ''] = repo.split('/')
  return { owner, name, number: Number(key.slice(key.lastIndexOf('#') + 1)) }
}

/** The row of the view; the PR search makes its rows of the PRs outside the inbox with it too (worfy-pr-review ticket 04). */
export function rowOf(pull: ReadPull, viaTeam: boolean, viewer: string | null, seenAt: string | null): PrInboxRow {
  const since = timeOf(seenAt)
  const fresh = commentsOf(pull).filter((comment) => (viewer === null || !same(comment.author, viewer)) && (Number.isNaN(since) || timeOf(comment.createdAt) > since))
  return {
    repo: pull.repo,
    number: pull.number,
    title: pull.title,
    url: pull.url,
    isDraft: pull.isDraft,
    isCrossRepository: pull.isCrossRepository ?? false,
    ...(pull.headOwner === undefined ? {} : { headOwner: pull.headOwner }),
    author: pull.author,
    headRefName: pull.headRefName,
    headRefOid: pull.headRefOid,
    // The base of the diff of Review mode (worfy-pr-review ticket 09): absent from a pull read before this field.
    ...(pull.baseRefOid == null ? {} : { baseRefOid: pull.baseRefOid }),
    ...(pull.baseRefName == null ? {} : { baseRefName: pull.baseRefName }),
    createdAt: pull.createdAt,
    updatedAt: pull.updatedAt,
    ci: pull.ci,
    reviewDecision: decisionOf(pull),
    ...(pull.approvals === undefined ? {} : { approvals: pull.approvals }),
    mergeStateStatus: pull.mergeStateStatus,
    additions: pull.additions,
    deletions: pull.deletions,
    viaTeam,
    unresolvedThreads: pull.threads.filter((thread) => !thread.isResolved).length,
    ...(pull.unreadThreads === undefined ? {} : { unreadThreads: pull.unreadThreads }),
    ...(pull.unreadComments === undefined ? {} : { unreadComments: pull.unreadComments }),
    newSinceSeen: fresh.length,
    lastActivityAt: lastActivityOf(pull),
    threads: pull.threads,
    comments: pull.comments,
  }
}

/**
 * The repositories on github.com among `folders`, as `owner/name` of their `origin`, each once. A folder without
 * `origin`, or with one elsewhere, is left out.
 */
// shortcut: github.com only; a GitHub Enterprise remote is left out, since its gh calls would need `--hostname`; add it when a Project on such a server asks for the inbox.
export async function remoteRepos(folders: readonly string[], git: GitRunner = gitRunner, sshHost?: SshHost): Promise<string[]> {
  const repos: string[] = []
  for (const { host, repo: slug } of await remoteHosts(folders, git, sshHost)) {
    if (host === GITHUB_HOST && !repos.some((repo) => repo.toLowerCase() === slug.toLowerCase())) repos.push(slug)
  }
  return repos
}

/**
 * The folder of `folders` whose repository on github.com is `repo`. For a repository of none of them (a PR the search found
 * elsewhere) a path under `root` the Project has no repository at, so that Health check takes it for none of its own.
 */
export async function repoFolder(root: string, folders: readonly string[], repo: string, git: GitRunner = gitRunner, sshHost?: SshHost): Promise<string> {
  for (const folder of folders) if ((await remoteRepos([folder], git, sshHost)).some((each) => each.toLowerCase() === repo.toLowerCase())) return folder
  return join(root, ...repo.toLowerCase().split('/'))
}

export const GITHUB_HOST = 'github.com'

/**
 * The `origin` of each of `folders` that has one, whatever its server: its host and `owner/name`. A name of the ssh config
 * that stands for github.com is github.com (worfy-polish 490).
 */
export async function remoteHosts(folders: readonly string[], git: GitRunner = gitRunner, sshHost?: SshHost): Promise<{ host: string; repo: string }[]> {
  const hosts: { host: string; repo: string }[] = []
  for (const folder of folders) {
    const origin = await git(folder, ['remote', 'get-url', 'origin']).catch(() => null)
    const remote = origin?.code === 0 ? await remoteOnGithub(origin.stdout, (host) => host === GITHUB_HOST, sshHost) : null
    if (remote !== null) hosts.push({ host: remote.host, repo: `${remote.owner}/${remote.repo}` })
  }
  return hosts
}
