// How the Tickets of a Project may name its repositories (worfy-polish ticket 599): a `Repo:` or `PR:` line has the name of
// the layout (harness/bin/TICKETS.md), which need not be the one on GitHub. Only main knows both: the layout names the folder,
// and the folder's `origin` names the repository.
import type { PrLines, RepoInProject } from '../../shared/pr-inbox/rows'
import type { ProjectLayout } from '../workflow/folder'
import { same } from './inbox-groups'

/**
 * What a Ticket may call each repository of the Project, by its `owner/name` in lower case; `remotes`: those of a folder
 * (remoteRepos). A name of the layout goes before one on GitHub: the latter is left out where another repository has it, by
 * either. Empty when the layout was not read.
 */
export async function reposInProject(layout: Pick<ProjectLayout, 'root' | 'repos' | 'failed'>, remotes: (folder: string) => Promise<readonly string[]>): Promise<Map<string, RepoInProject>> {
  const found = new Map<string, RepoInProject>()
  if (layout.failed) return found
  if (layout.repos.length === 0) {
    for (const repo of await remotes(layout.root)) found.set(repo.toLowerCase(), { only: true })
    return found
  }
  const known = (await Promise.all(layout.repos.map(async ({ name, path }) => (await remotes(path)).map((repo) => ({ name, repo }))))).flat()
  for (const { repo } of known) {
    const names = known.filter((each) => same(each.repo, repo)).map(({ name }) => name)
    const onGithub = repo.slice(repo.indexOf('/') + 1)
    // By every folder of the layout: one without a repository on GitHub has its name too.
    const isTaken = layout.repos.some(({ name }) => same(name, onGithub)) || known.some((each) => !same(each.repo, repo) && same(each.repo.slice(each.repo.indexOf('/') + 1), onGithub))
    found.set(repo.toLowerCase(), { ...(layout.repos.length === 1 ? { only: true } : {}), names: isTaken ? names : [...names, onGithub] })
  }
  return found
}

/**
 * The Tickets for a reader that asks GitHub in the root of the Project alone (Run history, the Ticket path, the Work track):
 * in a Project of one repository a `Repo:` line says nothing there, whatever name it has (isSingleRepo of ../stories/code.ts).
 */
export const ticketsAtRoot = <T extends PrLines>(tickets: readonly T[], layout: Pick<ProjectLayout, 'repos' | 'failed'>): readonly T[] =>
  layout.failed || layout.repos.length > 1 ? tickets : tickets.map((ticket) => ({ ...ticket, repo: null, repos: [] }))

/** `rows` with what the Tickets of the Project call their repositories; those of other repositories stay as they are. */
export const withNames = <T extends { repo: string }>(rows: readonly T[], repos: ReadonlyMap<string, RepoInProject>): (T & { inProject?: RepoInProject })[] =>
  rows.map((row) => {
    const inProject = repos.get(row.repo.toLowerCase())
    return inProject === undefined ? row : { ...row, inProject }
  })
