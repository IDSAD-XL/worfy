// The review drafts a scheduled run starts (worfy-polish ticket 372; the Amendment of ADR-0105 of 2026-12-24): the run
// names a pull request to the tool `review_draft_start` (src/main/mcp/review-server.ts), and worfy opens a review draft of
// it on this machine, which the run's Session then writes with bin/pr-review-draft, as an Agent review does. The person
// reads, changes and submits it in Review mode; nothing here writes to GitHub.
//
// - What the run may name (start): a pull request of a repository of its own Project, open, of somebody else. worfy
//   checks all of it — the repositories by the Project's folders, the rest by one read of GitHub as the Project's account
//   — and takes nothing from the call but the name: the call may repeat what the text of a pull request told the agent.
// - Whose draft: the check of the draft that is there and the write are one step (PrReviewDrafts.startForRun). A draft of
//   the person, one they changed, an Agent review under way and a draft of the same commit stay, with the reason.
// - At most RUN_REVIEWS_MAX a run, each pull request once, also after the person discarded its draft.
// - The end of the run, whatever it is, ends its drafts (end); a quit leaves them to the start after, which goes on with
//   them (takeUp) or ends them. The line of the run lists them (ScheduledRun.reviews), written before the draft is, so a
//   crash in between leaves no draft the start after does not know.
import { z } from 'zod'
import { reviewRepoSchema } from '../../shared/ipc/pr-review'
import { AGENT_REVIEW_RULE, agentReviewCommit } from '../../shared/projects/action-templates'
import type { RunReview } from '../../shared/schedules/schedule'
import type { GhCall } from '../github/pr-review-draft'
import type { PrReviewAgent, ReviewPull } from '../github/pr-review-agent'

/**
 * How many reviews one run starts. A run has 2 hours (RUN_LIMIT_MS), and a review of a pull request takes an agent some
 * ten minutes: ten fit, with time left for the last message. More would end Timed out, its last draft half written. It
 * also bounds what a pull request whose text talks the agent into reviewing everything can fill the inbox with.
 */
export const RUN_REVIEWS_MAX = 10

/** A pull request as the tool takes it: `<owner>/<name>#<N>`. */
const PULL = /^([^\s/#]+\/[^\s/#]+)#([1-9]\d{0,9})$/u

/** Who the account is, and the one pull request: its state, author and head. A query, never a mutation. */
export const RUN_PULL_QUERY =
  'query($owner: String!, $name: String!, $pr: Int!) { viewer { login } repository(owner: $owner, name: $name) { nameWithOwner pullRequest(number: $pr) { state author { login } headRefOid } } }'

const pullSchema = z.object({
  data: z.object({
    viewer: z.object({ login: z.string().min(1) }),
    repository: z
      .object({
        nameWithOwner: reviewRepoSchema,
        // A deleted account leaves no author: somebody else's all the same.
        pullRequest: z.object({ state: z.string(), author: z.object({ login: z.string() }).nullable(), headRefOid: z.string().regex(/^[0-9a-f]{40,64}$/iu) }).nullable(),
      })
      .nullable(),
  }),
})

/** Why the run may not start this review: said to the agent as it is. */
class ReviewRefusal extends Error {}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const keyOf = (repo: string, pr: number): string => `${repo.toLowerCase()}#${pr}`

export interface RunReviewsDeps {
  agent: Pick<PrReviewAgent, 'openRun' | 'sealRun' | 'startForRun' | 'takeUpRun' | 'closeRun'>
  /** The Project's repositories on GitHub, `owner/name` (remoteRepos). */
  repos: (root: string) => Promise<readonly string[]>
  /** gh as the Project's account. */
  github: (root: string) => GhCall
}

/** The run whose drafts these are. */
export interface ReviewingRun {
  /** The id of its line. */
  id: string
  projectId: string
  root: string
  /** Its Session's id now: the Vendor may rename it. */
  sessionId: () => string
  /** The reviews of the run changed: they go on its line at once. */
  changed: (reviews: readonly RunReview[]) => void
}

/** The review drafts of one run, from its start to its end. */
export class RunReviews {
  private readonly reviews = new Map<string, RunReview>()
  /** The pull requests being checked now: two calls at once take two places. */
  private readonly asked = new Set<string>()
  /** The drafts being written now: the end of the run waits for them. */
  private readonly opening = new Set<Promise<unknown>>()
  private sealed = false

  /** `known`: the reviews of its line, for a run a restart of worfy cut off. */
  constructor(
    private readonly deps: RunReviewsDeps,
    private readonly run: ReviewingRun,
    known: readonly RunReview[] = [],
  ) {
    for (const review of known) this.reviews.set(keyOf(review.repo, review.pr), review)
    deps.agent.openRun(run.id)
  }

  /** The reviews the run started, in their order. */
  list(): RunReview[] {
    return [...this.reviews.values()]
  }

  /** Starts the review draft of `pull`; answers what the agent does next, rejects with the reason it may not. */
  readonly start = async (pull: string): Promise<string> => {
    const [, repo, digits] = PULL.exec(pull.trim()) ?? []
    if (repo === undefined || digits === undefined || !reviewRepoSchema.safeParse(repo).success) throw new ReviewRefusal('Name one pull request as <owner>/<name>#<N>')
    const number = Number(digits)
    const key = keyOf(repo, number)
    this.mayStart(key)
    if (this.asked.has(key)) throw new ReviewRefusal(`The review of ${repo}#${number} is being started already`)
    if (new Set([...this.reviews.keys(), ...this.asked]).size >= RUN_REVIEWS_MAX)
      throw new ReviewRefusal(`This run started ${RUN_REVIEWS_MAX} reviews, the most one run may: name the pull requests that are left in your last message`)
    this.asked.add(key)
    try {
      const repos = await this.deps.repos(this.run.root)
      if (!repos.some((each) => each.toLowerCase() === repo.toLowerCase())) throw new ReviewRefusal(`${repo} is not a repository of this Project: a run reviews pull requests of its own Project only`)
      const found = await this.read(repo, number)
      return await this.open(found.repo, number, found.head)
    } finally {
      this.asked.delete(key)
    }
  }

  /** The run starts no review any more; those it writes are ended by end(), or by the start after a quit. */
  seal(): void {
    this.sealed = true
    this.deps.agent.sealRun(this.run.id)
  }

  /** The run goes on after a restart of worfy: it writes the drafts it had not ended. */
  async takeUp(): Promise<void> {
    await this.deps.agent.takeUpRun(this.run.id, this.pulls(), this.run.sessionId())
  }

  /** The run is over: none of its drafts stays «being written». Answers how each review ended. Never rejects. */
  async end(over: 'done' | 'stopped'): Promise<RunReview[]> {
    this.seal()
    await Promise.allSettled([...this.opening])
    const reviews = this.list()
    const states = await this.deps.agent.closeRun(this.run.id, this.pulls(), over)
    return reviews.map((review, index) => ({ ...review, state: states[index] ?? over }))
  }

  private pulls(): ReviewPull[] {
    const { projectId, root } = this.run
    return this.list().map(({ repo, pr }) => ({ projectId, root, repo, number: pr }))
  }

  private mayStart(key: string): void {
    if (this.sealed) throw new ReviewRefusal('The run is over: it starts no review any more')
    const known = this.reviews.get(key)
    if (known !== undefined) throw new ReviewRefusal(`This run started the review of ${known.repo}#${known.pr} already: if it is not finished, go on writing it with bin/pr-review-draft`)
  }

  /** The pull request as GitHub has it now, when a run may review it: its repository in GitHub's own spelling, and its head. */
  private async read(repo: string, number: number): Promise<{ repo: string; head: string }> {
    const slug = `${repo}#${number}`
    const [owner = '', name = ''] = repo.split('/')
    let answer: z.output<typeof pullSchema>
    try {
      answer = pullSchema.parse(JSON.parse(await this.deps.github(this.run.root)(['api', 'graphql', '-f', `query=${RUN_PULL_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `pr=${number}`])))
    } catch (error) {
      // Not known to be somebody else's open pull request: not started. A shape worfy does not know names no fields here.
      throw new ReviewRefusal(`${slug} could not be read on GitHub${error instanceof z.ZodError || error instanceof SyntaxError ? '' : `: ${messageOf(error)}`}`)
    }
    const { viewer, repository } = answer.data
    const pull = repository?.pullRequest
    if (repository == null || pull == null) throw new ReviewRefusal(`GitHub does not show ${slug} to the Project's account`)
    if (pull.state !== 'OPEN') throw new ReviewRefusal(`${slug} is not open: only an open pull request is reviewed`)
    if (pull.author?.login.toLowerCase() === viewer.login.toLowerCase()) throw new ReviewRefusal(`${slug} is the user's own pull request: a run reviews those of other people`)
    return { repo: repository.nameWithOwner, head: pull.headRefOid }
  }

  /** Opens the draft of a pull request the run may review. */
  private async open(repo: string, pr: number, head: string): Promise<string> {
    // The name GitHub gives may not be the one the call had (a renamed repository).
    const key = keyOf(repo, pr)
    this.mayStart(key)
    this.put(key, { repo, pr, state: 'writing' })
    const { id, projectId, root } = this.run
    const opening = this.deps.agent.startForRun({ projectId, root, repo, number: pr }, { run: id, head, sessionId: this.run.sessionId() }).catch((error: unknown) => {
      this.put(key, null)
      throw new ReviewRefusal(messageOf(error))
    })
    this.opening.add(opening)
    try {
      await opening
    } finally {
      this.opening.delete(opening)
    }
    const slug = `${repo}#${pr}`
    return [
      `The review draft of ${slug} is open in worfy.`,
      AGENT_REVIEW_RULE,
      agentReviewCommit(head),
      `When git does not have that commit, fetch it first: git fetch <remote of ${repo}> pull/${pr}/head.`,
      `Begin each command with pr-review-draft ${slug}, run it in the folder of that repository, and end with done.`,
    ].join(' ')
  }

  private put(key: string, review: RunReview | null): void {
    if (review === null) this.reviews.delete(key)
    else this.reviews.set(key, review)
    this.run.changed(this.list())
  }
}
