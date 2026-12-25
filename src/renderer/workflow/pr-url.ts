// The page on GitHub of a PR a Ticket names, for the views that build it from the number (the Work tab of the Epic
// overview, the Acceptance view).
import type { TicketPr } from '../../shared/workflow/types'

/**
 * The page of a PR: `<repoUrl>/pull/<N>` when the PR is of the Project's repository, whose page `repoUrl` is — a bare
 * `PR: #N`, one whose repository is the last part of that page, or any PR of a Project of one repository (`single`).
 * Null otherwise: the page of another repository is not known here, and none is guessed.
 */
export function prUrl(pr: TicketPr, repoUrl: string | null | undefined, single = false): string | null {
  if (typeof repoUrl !== 'string' || repoUrl === '') return null
  const page = repoUrl.replace(/\/+$/u, '')
  if (!single && pr.repo !== null && pr.repo.toLowerCase() !== page.slice(page.lastIndexOf('/') + 1).toLowerCase()) return null
  return `${page}/pull/${pr.number}`
}
