// Whose pull request it is (worfy-polish ticket 593). worfy ties a PR to a Ticket or to a run by the name of its branch,
// and a branch of that name in the fork of somebody else matches too: `gh pr list --head`, GitHub's search and the lists
// of CI runs all go by the name alone. A PR is the Project's own when it does not come from a fork, or comes from the fork
// of the account the Project runs gh as: a person may work from a fork of their own.
//
// - What GitHub did not say decides nothing: without `isCrossRepository`, or without the owner of the fork, the PR is
//   taken as before this rule. An owner that is null or empty is a deleted fork, and that is nobody's.
// - The account is who gh says it is (`gh api user`), asked only when a PR of a fork is met. Not answered, the PR of a
//   fork is not taken: the read goes on without it, and the next one asks again.
//
// shortcut: `gh api user` answers for github.com; on a GitHub Enterprise Server a person's own fork is not told from
// another's and is left out. Ask with `--hostname` of the Project's `origin` when a Project on such a server needs it.
import { z } from 'zod'
import { same } from './inbox-groups'

/** The fields of `gh pr list --json` the rule reads. */
export const OWN_PULL_FIELDS = 'isCrossRepository,headRepositoryOwner'
/** The gh call that says which account gh runs as. */
export const LOGIN_ARGS = ['api', 'user', '--jq', '.login'] as const

/** What gh gives of where a PR comes from; a field absent — gh did not give it. */
export interface PullHead {
  isCrossRepository?: boolean | null | undefined
  headRepositoryOwner?: { login?: string | null | undefined } | null | undefined
}

/** The two fields in a schema of gh's answer; a value of another shape is one gh did not give. */
export const pullHeadShape = {
  isCrossRepository: z.boolean().nullish().catch(undefined),
  headRepositoryOwner: z.object({ login: z.string().nullish() }).nullish().catch(undefined),
}

/** The owner of the fork a PR comes from: null — the fork is deleted, undefined — not from a fork, or gh does not say whose. */
export function forkOwnerOf(pull: PullHead): string | null | undefined {
  if (pull.isCrossRepository !== true || pull.headRepositoryOwner === undefined) return undefined
  return pull.headRepositoryOwner?.login || null
}

/** Whether what comes from the fork of `owner` (forkOwnerOf) belongs to the Project whose account is `login`; null — not known. */
export const isOwnFork = (owner: string | null | undefined, login: string | null): boolean => owner === undefined || (login !== null && same(owner, login))

/** Asks gh which account it runs as; null when it does not say. */
export async function loginOf(gh: (args: readonly string[]) => Promise<string>): Promise<string | null> {
  try {
    return (await gh(LOGIN_ARGS)).trim() || null
  } catch {
    return null
  }
}

/** The login for `owners` (forkOwnerOf): asked only when one of them is a fork that somebody has. */
export const loginFor = async (owners: Iterable<string | null | undefined>, login: () => Promise<string | null>): Promise<string | null> => ([...owners].some((owner) => typeof owner === 'string') ? login() : null)

/** The PRs of `pulls` that are the Project's own. */
export async function ownPulls<T extends PullHead>(pulls: readonly T[], login: () => Promise<string | null>): Promise<T[]> {
  const who = await loginFor(pulls.map(forkOwnerOf), login)
  return pulls.filter((pull) => isOwnFork(forkOwnerOf(pull), who))
}
