// GitHub for Flight Recorder (worfy-flight-recorder ticket 15): gh's answers about the PRs of a Run's
// Tickets, for src/shared/flight-recorder/from-github.ts to turn into facts. Read-only gh, run as the
// Project's GitHub account through the PR tracker (`PrTracker.gh` of src/main/github/prs.ts: GH_TOKEN of
// the Profile's account, WORFY_GH for a stand-in, the Windows rules of `ghRunner`).
//
// - One read per Project and set of branches per interval (60 s, as PrTracker; decision 07): within it
//   the answer kept in memory is given again and gh is not run. Nothing is written to disk.
// - A read: per Ticket branch `gh pr list --state all --head <branch>` (the exact branch), then for a
//   branch with a PR the workflow runs of the branch, and for a merged PR the runs of its merge commit
//   (CI in batch on the main branch). Calls run one after another, so a Run of many Tickets does not
//   burst gh. A read with a branch prefix (the summary of an Epic) takes the PRs of the branches under it
//   from one `gh pr list --search head:<prefix>` instead. A PR from the fork of somebody else is left out with the
//   runs of its commits, though its branch has the name of the Ticket's, unless a `PR:` line of the Ticket names it
//   (src/main/github/own-pull.ts, worfy-polish ticket 593).
// - gh fails (no network, no gh login for the account, an answer that is not JSON): the read is "GitHub
//   did not answer" with the reason, and the timeline is built from the local sources. That answer is
//   kept for the interval too, so a failing gh is not run more than once a minute; `retry` (the «Retry»
//   of ticket 17) reads at once.
// - gh never said which account it runs as, and a branch has only PRs of forks: they are `undecided` in the answer, with
//   gh's reason, and the other branches have their PRs.
import { GH_APP_FIELDS, GH_RUN_FIELDS } from '../../shared/flight-recorder/pr-facts.mjs'
import type { GithubAnswer, GithubPr, GithubRun } from '../../shared/flight-recorder/from-github'
import { repoOfPullUrl, ticketNaming, type PrLines } from '../../shared/pr-inbox/rows'
import type { Ticket } from '../../shared/workflow/types'
import { NO_GITHUB_HEALTH, type GithubHealth } from '../github/github-health'
import { AccountLogins, forkOwnerOf, OWN_PULL_FIELDS, ownPulls } from '../github/own-pull'
import { BASE_INTERVAL_MS } from '../github/prs'
import { branchOfTicket } from '../workflow/stages'

export const GITHUB_READ_INTERVAL_MS = BASE_INTERVAL_MS
/** The PR fields: those of pr-facts.mjs, its page, the head, the base branch, the approval, the closing time and where it comes from. */
export const PR_FIELDS = `${GH_APP_FIELDS},url,headRefOid,baseRefName,reviewDecision,reviews,closedAt,${OWN_PULL_FIELDS}`
/** The run fields: those of pr-facts.mjs, the run's id and attempt, its workflow, head and start. */
export const RUN_FIELDS = `${GH_RUN_FIELDS},databaseId,attempt,name,headSha,startedAt`
/** PRs of one branch: a Ticket's branch is reused by its reopened PRs only. */
export const PRS_PER_BRANCH = 10
// shortcut: only the newest RUNS_PER_BRANCH runs of a branch are read, so the early CI of a Ticket pushed more often than that is missing; page with `--created` when a Ticket's branch runs CI that often.
export const RUNS_PER_BRANCH = 50
export const RUNS_PER_COMMIT = 20
/**
 * The PRs one search by a branch prefix takes (`--search head:<prefix>`, a read with `prefix`): one page of gh's search.
 * A full page may have left PRs out, so then every branch is looked up on its own, as without a prefix.
 */
export const PREFIX_SEARCH_LIMIT = 100

/** A read: gh's answer, or the reason GitHub did not answer; `at` — when gh ran. */
export type GithubRead = { answer: GithubAnswer; error: null; at: number } | { answer: null; error: string; at: number }

/** A Ticket as a read needs it: its branch, and the PRs its `PR:` lines name. */
export type NamingTicket = Pick<Ticket, 'epic' | 'num' | 'branch'> & PrLines

export interface GithubReaderOptions {
  /** Runs a read-only gh command in the Project's root as its account (PrTracker.gh). */
  gh: (root: string, args: readonly string[]) => Promise<string>
  now?: () => number
  intervalMs?: number
  /**
   * What a read tells Health check (worfy-auth-check ticket 07): a sign-in GitHub refused puts the Project's GitHub
   * access row out of `ok`, the next read that answers takes it back. Nothing by default.
   */
  health?: GithubHealth
  /**
   * Whether the runs of each merged PR's merge commit are read (one gh call per merged PR); true by default. They are CI
   * work of the timeline and change no Stage, so the path of a Ticket (ticket-path-reader.ts) reads without them: at most
   * 2 calls a branch.
   */
  mergeRuns?: boolean
}

interface Entry {
  read: GithubRead | null
  running: Promise<GithubRead> | null
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
/** A value gh would take for an option, as `--head` or `--branch` of a branch that starts with "-". */
const safeArg = (value: string): boolean => value !== '' && !value.startsWith('-')
const SHA = /^[0-9a-f]{7,64}$/u

function parseArray(text: string, what: string): unknown[] {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error(`gh ${what} gave an answer that is not JSON`)
  }
  if (!Array.isArray(value)) throw new Error(`gh ${what} gave no list`)
  return value
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
// The branch of each PR is left to from-github.ts, which keeps only those of the Run's Tickets.
const prsOf = (text: string): GithubPr[] => parseArray(text, 'pr list').filter((pr): pr is GithubPr => isObject(pr) && Number.isInteger(pr.number))
const runsOf = (text: string): GithubRun[] => parseArray(text, 'run list').filter(isObject) as GithubRun[]
/** The commits of a PR: its head, and each gh gave. */
const commitsOf = (pr: GithubPr): (string | null | undefined)[] => [pr.headRefOid, ...(pr.commits ?? []).map((commit) => commit.oid)]

/** Reads gh for the Runs of a Project, at most once per interval for each set of branches. */
export class GithubReader {
  private readonly entries = new Map<string, Entry>()
  private readonly now: () => number
  private readonly interval: number
  private readonly health: GithubHealth
  private readonly logins: AccountLogins

  constructor(private readonly options: GithubReaderOptions) {
    this.now = options.now ?? Date.now
    this.logins = new AccountLogins(this.now)
    this.interval = options.intervalMs ?? GITHUB_READ_INTERVAL_MS
    this.health = options.health ?? NO_GITHUB_HEALTH
  }

  /**
   * The PRs of these Ticket branches in the Project at `root`, with their runs. Runs gh only when the
   * interval has passed since the last read of the same branches, or with `retry`; one read at a time.
   * With `prefix` (`<epic>/`, the summary of an Epic: worfy-ticket-path ticket 06) the PRs of the branches that start
   * with it come from one search, `gh pr list --search head:<prefix>`, instead of one lookup each. `tickets`: the Tickets
   * of these branches; a PR that a `PR:` line of one of them names is taken from any fork.
   */
  read(root: string, branches: readonly string[], options: { retry?: boolean; prefix?: string; tickets?: readonly NamingTicket[] } = {}): Promise<GithubRead> {
    const wanted = [...new Set(branches)].filter(safeArg).sort()
    const prefix = options.prefix !== undefined && safeArg(options.prefix) ? options.prefix : null
    const key = `${root}\n${prefix === null ? '' : `head:${prefix}\n`}${wanted.join('\n')}`
    const now = this.now()
    // Answers of other branch sets that are out of date go: the next read of them runs gh anyway.
    for (const [other, entry] of this.entries) {
      if (other !== key && entry.running === null && (entry.read === null || now - entry.read.at >= this.interval)) this.entries.delete(other)
    }
    const entry = this.entries.get(key) ?? { read: null, running: null }
    this.entries.set(key, entry)
    if (entry.running !== null) return entry.running
    if (entry.read !== null && !options.retry && now - entry.read.at < this.interval) return Promise.resolve(entry.read)
    entry.running = this.fetch(root, wanted, now, prefix, options.tickets ?? []).then((read) => {
      entry.read = read
      entry.running = null
      return read
    })
    return entry.running
  }

  private async fetch(root: string, branches: readonly string[], at: number, prefix: string | null, tickets: readonly NamingTicket[]): Promise<GithubRead> {
    const gh = (args: readonly string[]) => this.options.gh(root, args)
    const login = this.logins.forRead(root, gh)
    try {
      // The PRs of the branches under the prefix, by branch; null — no search, or a full page: each branch is looked up.
      let searched: Map<string, GithubPr[]> | null = null
      if (prefix !== null && branches.some((branch) => branch.startsWith(prefix))) {
        const found = prsOf(await gh(['pr', 'list', '--state', 'all', '--search', `head:${prefix}`, '--limit', String(PREFIX_SEARCH_LIMIT), '--json', PR_FIELDS]))
        if (found.length < PREFIX_SEARCH_LIMIT) {
          searched = new Map()
          // GitHub's search matches more than the prefix (words of a branch name): only the exact branches are kept.
          for (const pr of found) if (typeof pr.headRefName === 'string') searched.set(pr.headRefName, [...(searched.get(pr.headRefName) ?? []), pr])
        }
      }
      const prs: GithubPr[] = []
      let undecided: GithubAnswer['undecided']
      for (const branch of branches) {
        const found =
          searched !== null && prefix !== null && branch.startsWith(prefix)
            ? (searched.get(branch) ?? []).slice(0, PRS_PER_BRANCH)
            : prsOf(await gh(['pr', 'list', '--state', 'all', '--head', branch, '--limit', String(PRS_PER_BRANCH), '--json', PR_FIELDS]))
        const { own, refused } = await ownPulls(found, login, (pr) => {
          const ticket = ticketNaming({ repo: repoOfPullUrl(pr.url), number: pr.number }, tickets)
          return ticket !== undefined && branchOfTicket(ticket) === branch
        })
        if (own.length === 0) {
          // A deleted fork is nobody's whoever gh is: only those that a login would decide.
          if (refused !== null) undecided = { reason: refused, prs: [...(undecided?.prs ?? []), ...found.filter((pr) => typeof forkOwnerOf(pr) === 'string')] }
          continue
        }
        const foreign = new Set(found.filter((pr) => !own.includes(pr)).flatMap(commitsOf))
        // Somebody may have taken our branch into a fork and gone on: our commits are in that PR too.
        for (const oid of own.flatMap(commitsOf)) foreign.delete(oid)
        const ciRuns = runsOf(await gh(['run', 'list', '--branch', branch, '--limit', String(RUNS_PER_BRANCH), '--json', RUN_FIELDS])).filter((run) => run.headSha === undefined || !foreign.has(run.headSha))
        for (const pr of own) {
          const merge = pr.mergeCommit?.oid
          const mergeRuns = this.options.mergeRuns !== false && typeof merge === 'string' && SHA.test(merge) ? runsOf(await gh(['run', 'list', '--commit', merge, '--limit', String(RUNS_PER_COMMIT), '--json', RUN_FIELDS])) : []
          prs.push({ ...pr, ciRuns, mergeRuns })
        }
      }
      // Without a branch gh did not run, so nothing answered (worfy-polish 490).
      if (branches.length > 0) this.health.answered(root)
      return { answer: { prs, ...(undecided === undefined ? {} : { undecided }) }, error: null, at }
    } catch (error) {
      this.health.failed(root, messageOf(error))
      return { answer: null, error: messageOf(error), at }
    }
  }
}
