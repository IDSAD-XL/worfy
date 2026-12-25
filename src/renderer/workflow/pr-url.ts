// The page on GitHub of a PR a Ticket names, for the views that build it from the number (the Work tab of the Epic
// overview, the Acceptance view).
import { sameFolder, type ProjectRepoView } from '../../shared/ipc/checks'
import type { TicketPr } from '../../shared/workflow/types'

/**
 * The page of a PR: `<repoUrl>/pull/<N>` when the PR is of the Project root's own repository, whose page `repoUrl` is.
 * A PR without a repository is; a named one is when the clone of that name in `project` is the root. The names of the
 * Profile need not be those on GitHub, so the last part of `repoUrl` decides only for a name `project` does not have
 * (or without `project`). Null otherwise: the page of another repository is not known here, and none is guessed.
 */
export function prUrl(pr: TicketPr, repoUrl: string | null | undefined, project?: { root: string; repos: readonly ProjectRepoView[] }): string | null {
  if (typeof repoUrl !== 'string' || repoUrl === '') return null
  const page = repoUrl.replace(/\/+$/u, '')
  if (pr.repo !== null) {
    const name = pr.repo.toLowerCase()
    const clone = project?.repos.find((each) => each.name.toLowerCase() === name)
    const own = project !== undefined && clone !== undefined ? sameFolder(clone.path, project.root) : name === page.slice(page.lastIndexOf('/') + 1).toLowerCase()
    if (!own) return null
  }
  return `${page}/pull/${pr.number}`
}
