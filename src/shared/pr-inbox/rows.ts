// The pure reads of one row of a PR inbox snapshot (src/shared/ipc/pr-inbox.ts) that both sides need: which Ticket a
// PR belongs to, and how many of its threads wait for the user. The renderer's Pull requests view, its review threads
// badge and main's "Fix checks", "Resolve conflicts" and "Address comments" (src/main/actions/launch.ts,
// worfy-pr-follow ticket 01) read them alike; src/shared imports no renderer module, so they live here.
import type { PrInboxRow } from '../ipc/pr-inbox'
import { repoFactsOf, type Ticket } from '../workflow/types'

/** The same GitHub login, without regard to case, as main compares them (src/main/github/inbox-groups.ts, `same`). */
export const sameLogin = (login: string | null, viewer: string): boolean => login !== null && login.toLowerCase() === viewer.toLowerCase()

const nn = (num: number): string => String(num).padStart(2, '0')

/**
 * The threads of a PR that wait for the user's answer, by main's rule for "Needs my answer" (src/main/github/inbox-groups.ts,
 * `owesAnswer`): unresolved, with a last comment that is not the user's, and on someone else's PR only a thread the user
 * wrote in. Without a viewer — before the first search — none: main then knows no user who could owe an answer.
 */
export function waitingThreads(row: Pick<PrInboxRow, 'threads' | 'author'>, viewer: string | null): number {
  if (viewer === null) return 0
  const mine = sameLogin(row.author, viewer)
  return row.threads.filter((thread) => {
    const last = thread.comments.at(-1)
    if (thread.isResolved || last === undefined || sameLogin(last.author, viewer)) return false
    return mine || thread.comments.some((comment) => sameLogin(comment.author, viewer))
  }).length
}

/**
 * Whether a repository as a Ticket's header names it — a `Repo:` name of the layout (`lib`, harness/bin/TICKETS.md) or
 * an `owner/name` — is the PR's `owner/name`. A layout name is compared with the name part: which folder's `origin` it
 * is, only main knows (RepoInProject).
 */
export function sameRepo(named: string, repo: string): boolean {
  const name = named.toLowerCase()
  const full = repo.toLowerCase()
  return name.includes('/') ? name === full : name === full.slice(full.indexOf('/') + 1)
}

/** How the Tickets of a Project may name a repository of it (src/main/github/in-project.ts). */
export interface RepoInProject {
  /** It is the only repository of the Project. */
  only?: boolean | undefined
  /** The names without an owner that mean it: the one of the layout, and the one on GitHub when no other repository here has it. */
  names?: readonly string[] | undefined
}

/** Whether `named` is the repository of a PR, by its names in the Project, or by the one on GitHub when they are not known. */
const isNamed = (named: string, { repo, inProject }: { repo: string; inProject?: RepoInProject | undefined }): boolean =>
  named.includes('/') || inProject?.names === undefined ? sameRepo(named, repo) : inProject.names.some((name) => name.toLowerCase() === named.toLowerCase())

/** The lines of a Ticket that name its PRs and repositories. */
export type PrLines = Parameters<typeof repoFactsOf>[0]

/**
 * The Ticket whose `PR:` line names a PR. A `PR:` line with a repository (`PR: lib#41`) names that repository's PR; a
 * bare `PR: #N` names PR N of the Ticket's `Repo:` repository, or of any repository when it has none (a Project of one
 * repository). Of a Ticket over several repositories a bare one names none: two of them may have a PR N, and `ticket pr`
 * writes no such line (harness/bin/TICKETS.md, "Header"). `wave-brief` and `workflow_read` (src/main/mcp/app-reads.ts)
 * read it by the same rule.
 */
export const ticketNaming = <T extends PrLines>(row: Pick<PrInboxRow, 'repo' | 'number' | 'inProject'>, tickets: readonly T[]): T | undefined =>
  tickets.find((ticket) => {
    const facts = repoFactsOf(ticket)
    return facts.prs.some((pr) => {
      if (pr.number !== row.number) return false
      if (pr.repo !== null) return isNamed(pr.repo, row)
      return facts.repos.length === 0 || row.inProject?.only === true || (facts.repos.length === 1 && isNamed(facts.repos[0]!, row))
    })
  })

/** `owner/name` of the repository a PR is in, from its page `https://<host>/<owner>/<name>/pull/<N>`; '' for any other text. */
export const repoOfPullUrl = (url: unknown): string => (typeof url === 'string' && /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/\d+/u.exec(url)?.[1]) || ''

/**
 * The Ticket a PR belongs to: the one whose `PR:` line names it (ticketNaming), else the one whose branch is the PR's, by
 * its `Branch:` line or `<epic>/<NN>`. The branch of a PR from a fork is the fork's own, whatever its name: only a `PR:`
 * line ties such a PR to a Ticket.
 */
export function ticketOfRow<T extends Ticket>(row: Pick<PrInboxRow, 'repo' | 'number' | 'headRefName' | 'isCrossRepository' | 'inProject'>, tickets: readonly T[]): T | undefined {
  const byPr = ticketNaming(row, tickets)
  if (byPr !== undefined || row.isCrossRepository === true) return byPr
  return tickets.find((ticket) => (ticket.branch ?? `${ticket.epic}/${nn(ticket.num)}`) === row.headRefName)
}
