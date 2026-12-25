// The page on GitHub of a PR a Ticket names, for the views that build it from the number (the Work tab of the Epic
// overview and its Tickets tab, the Acceptance view), and the page the `PR #N` and the SHAs of a Ticket's Evidence are on.
import { sameFolder, type ProjectRepoView } from '../../shared/ipc/checks'
import { repoFactsOf, type Ticket, type TicketPr } from '../../shared/workflow/types'

/** The Project a Ticket is of: its root and its repositories, as `checks.repos` gives them. */
export interface ProjectRepositories {
  root: string
  repos: readonly ProjectRepoView[]
}

/**
 * Whether the repository a Ticket calls `name` is the one at the Project root, whose page is `page`: when the clone of that
 * name in `project` is the root. The names of the Profile need not be those on GitHub, so the last part of `page` decides
 * only for a name `project` does not have (or without `project`).
 */
function isRoot(name: string, page: string, project?: ProjectRepositories): boolean {
  const wanted = name.toLowerCase()
  const clone = project?.repos.find((each) => each.name.toLowerCase() === wanted)
  return project !== undefined && clone !== undefined ? sameFolder(clone.path, project.root) : wanted === page.slice(page.lastIndexOf('/') + 1).toLowerCase()
}

/**
 * The page of a PR: `<repoUrl>/pull/<N>` when the PR is of the Project root's own repository, whose page `repoUrl` is.
 * A PR without a repository is; a named one is by `isRoot`. Null otherwise: the page of another repository is not known
 * here, and none is guessed.
 */
export function prUrl(pr: TicketPr, repoUrl: string | null | undefined, project?: ProjectRepositories): string | null {
  if (typeof repoUrl !== 'string' || repoUrl === '') return null
  const page = repoUrl.replace(/\/+$/u, '')
  if (pr.repo !== null && !isRoot(pr.repo, page, project)) return null
  return `${page}/pull/${pr.number}`
}

/** The page the Evidence of a Ticket is on, or whose it is in words when that page is not known. */
export interface EvidenceRepo {
  repoUrl: string | null
  /** «repository lib», «one of the repositories shop, lib»; null when the page is the root's, or there is none at all. */
  elsewhere: string | null
}

/**
 * The page `PR #N` and the SHAs in the Evidence of `ticket` are on: that of the Project root (`repoUrl`) when the Ticket
 * is of the root's repository. It is without a `Repo:` line and in a Project of one repository; with one line by `isRoot`;
 * not with several, since a line of Evidence does not say which of them it is of. While main has not said which
 * repositories the Project has (`project` undefined) a Ticket with a `Repo:` line has no page.
 */
export function evidenceRepoOf(ticket: Pick<Ticket, 'repo' | 'repos'>, repoUrl: string | null | undefined, project: ProjectRepositories | undefined): EvidenceRepo {
  const own: EvidenceRepo = { repoUrl: repoUrl ?? null, elsewhere: null }
  const { repos } = repoFactsOf(ticket)
  const [name] = repos
  if (name === undefined || (project !== undefined && project.repos.length < 2)) return own
  if (repos.length > 1) return { repoUrl: null, elsewhere: `one of the repositories ${repos.join(', ')}` }
  return project !== undefined && isRoot(name, (repoUrl ?? '').replace(/\/+$/u, ''), project) ? own : { repoUrl: null, elsewhere: `repository ${name}` }
}

/**
 * The page of a PR of `ticket`. One without a repository is of the repository the Ticket's Evidence is of (evidenceRepoOf),
 * so of none that is known when the Ticket has several. A named one is by `prUrl`, once main has said which repositories
 * the Project has: until then it is not told from the root's.
 */
export function ticketPrUrl(ticket: Pick<Ticket, 'repo' | 'repos'>, pr: TicketPr, repoUrl: string | null | undefined, project: ProjectRepositories | undefined): string | null {
  if (pr.repo === null) return prUrl(pr, evidenceRepoOf(ticket, repoUrl, project).repoUrl)
  return project === undefined ? null : prUrl(pr, repoUrl, project)
}
