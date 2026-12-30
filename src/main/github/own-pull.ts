// Whose pull request it is (worfy-polish ticket 593). worfy ties a PR to a Ticket or to a run by the name of its branch,
// and a branch of that name in the fork of somebody else matches too: `gh pr list --head`, GitHub's search and the lists
// of CI runs all go by the name alone. A PR is the Project's own when it does not come from a fork, or comes from the fork
// of the account the Project runs gh as: a person may work from a fork of their own.
//
// - What GitHub did not say decides nothing: without `isCrossRepository`, or without the owner of the fork, the PR is
//   taken as before this rule. An owner that is null or empty is a deleted fork, and that is nobody's.
// - A PR that a `PR:` line of a Ticket names is that Ticket's from any fork (ticketNaming of src/shared/pr-inbox/rows.ts).
// - The account is who gh says it is (`gh api user`, AccountLogins), asked only when a PR of a fork is met. A refusal
//   keeps the login known before. While none was ever known the PR of a fork is nobody's yet: a branch that has no own PR
//   beside it is given gh's reason, the other branches keep their PRs, and the next read asks again.
//
// shortcut: `gh api user` answers for github.com; on a GitHub Enterprise Server a person's own fork is not told from
// another's and is left out. Ask with `--hostname` of the Project's `origin` when a Project on such a server needs it.
import { z } from 'zod'
import { same } from './inbox-groups'

/** The fields of `gh pr list --json` the rule reads. */
export const OWN_PULL_FIELDS = 'isCrossRepository,headRepositoryOwner'
/** The gh call that says which account gh runs as. */
export const LOGIN_ARGS = ['api', 'user', '--jq', '.login'] as const
/** How long a login gh gave is taken without asking again. */
export const LOGIN_INTERVAL_MS = 5 * 60_000

/** What gh gives of where a PR comes from; a field absent - gh did not give it. */
export interface PullHead {
  isCrossRepository?: boolean | null | undefined
  headRepositoryOwner?: { login?: string | null | undefined } | null | undefined
}

/** The two fields in a schema of gh's answer; a value of another shape is one gh did not give. */
export const pullHeadShape = {
  isCrossRepository: z.boolean().nullish().catch(undefined),
  headRepositoryOwner: z.object({ login: z.string().nullish() }).nullish().catch(undefined),
}

/** The owner of the fork a PR comes from: null - the fork is deleted, undefined - not from a fork, or gh does not say whose. */
export function forkOwnerOf(pull: PullHead): string | null | undefined {
  if (pull.isCrossRepository !== true || pull.headRepositoryOwner === undefined) return undefined
  return pull.headRepositoryOwner?.login || null
}

/** Whether what comes from the fork of `owner` (forkOwnerOf) belongs to the Project whose account is `login`; null - not known. */
export const isOwnFork = (owner: string | null | undefined, login: string | null): boolean => owner === undefined || (login !== null && same(owner, login))

/** Which account gh runs as; without a name - none was ever known, and why gh does not say. */
export type LoginAnswer = { name: string } | { name: null; refused: string }

/** gh's reason when GitHub refused for its rate limit, the primary or the secondary one. */
export const RATE_LIMIT = /\brate limit|\bHTTP 429\b|\babuse detection|\bsubmitted too quickly/iu

/**
 * Whether a refusal of `gh api user` stays as long as the account does: the token of a GitHub App has no user, a token may
 * lack the right to ask, and gh, which has just listed the PRs, may be signed in to another server only. By GitHub's and gh's own
 * words: any other refusal may pass, as a rate limit, an expired token, the sign-in or the address an organization wants, or
 * a 403 of a proxy.
 */
export const isLastingRefusal = (reason: string): boolean => /\bResource not accessible by\b|\bTo get started with GitHub CLI\b/iu.test(reason)

/** The accounts gh runs as, by Project root: each asked again LOGIN_INTERVAL_MS after its last answer. */
export class AccountLogins {
  private readonly known = new Map<string, { name: string; at: number }>()

  constructor(private readonly now: () => number = Date.now) {}

  /** The question for one read of `root`: gh is asked at most once however many forks the read meets, and only when it is called. */
  forRead(root: string, gh: (args: readonly string[]) => Promise<string>): () => Promise<LoginAnswer> {
    let answer: Promise<LoginAnswer> | undefined
    return () => (answer ??= this.ask(root, gh))
  }

  private async ask(root: string, gh: (args: readonly string[]) => Promise<string>): Promise<LoginAnswer> {
    const before = this.known.get(root)
    if (before !== undefined && this.now() - before.at < LOGIN_INTERVAL_MS) return { name: before.name }
    let reason = 'it printed nothing'
    try {
      const name = (await gh(LOGIN_ARGS)).trim()
      if (name !== '') {
        this.known.set(root, { name, at: this.now() })
        return { name }
      }
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error)
    }
    return before === undefined ? { name: null, refused: `gh api user did not say which account gh runs as: ${reason}` } : { name: before.name }
  }
}

export interface OwnPulls<T> {
  /** The Project's own PRs, and those that `named` takes whoever's fork they are from (a `PR:` line). */
  own: T[]
  /** gh's reason when a PR of a fork is left out only because no login was ever known; null - every PR is decided. */
  refused: string | null
}

/** Which of `pulls` are the Project's own. A caller with an own PR has its answer; one without any says `refused`, when there is one. */
export async function ownPulls<T extends PullHead>(pulls: readonly T[], login: () => Promise<LoginAnswer>, named: (pull: T) => boolean = () => false): Promise<OwnPulls<T>> {
  const asked = pulls.some((pull) => typeof forkOwnerOf(pull) === 'string' && !named(pull))
  const who = asked ? await login() : null
  return {
    own: pulls.filter((pull) => isOwnFork(forkOwnerOf(pull), who?.name ?? null) || named(pull)),
    refused: who !== null && who.name === null ? who.refused : null,
  }
}
