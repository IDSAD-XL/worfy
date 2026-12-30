// The `checks` domain: what the gate, GitHub pull requests and CI say about a Project's worktrees
// and Ticket branches, for the badges on Tickets and Sessions (ticket 17). Main reads the gate's
// state files under ~/.claude/gate (markers and the verdict file), the Sessions' transcripts and `gh pr list`; nothing is
// written anywhere (ADR-0002, ADR-0005). The main process side is src/main/gate/state.ts,
// src/main/github/prs.ts and src/main/ipc/checks.ts.
import { z } from 'zod'
import { absolutePathSchema, isWindowsAbsolutePath } from '../paths'
import { repoOfPullUrl, ticketNaming, type PrLines } from '../pr-inbox/rows'
import { pushClosedSchema, pushFields } from '../push'
import { parseTicketBranch, parseWorktreeFolder } from '../workflow/ticket-ref'
import { eventChannel, invokeChannel } from './channels'

/** An absolute path, POSIX or Windows (`C:\…`, `C:/…`, `\\server\share\…`); the main process resolves it again before use. */
const absolutePath = absolutePathSchema

/**
 * A branch name `checks.get` takes: at most 200 characters, no whitespace or control characters,
 * never starting with a dash. Main passes it to `gh` inside a single argument, and takes it only
 * when it is `<epic>/<NN>` or a branch the workflow model names for a Ticket (src/main/ipc/checks.ts).
 */
export const branchNameSchema = z
  .string()
  .min(1)
  .max(200)
  // eslint-disable-next-line no-control-regex
  .refine((branch) => !branch.startsWith('-') && !/[\s\u0000-\u001f\u007f]/u.test(branch), 'not a branch name')

/** A branch that names a Ticket by its form (`<epic>/<NN>`, src/shared/workflow/ticket-ref.ts). */
export const ticketBranchSchema = branchNameSchema.refine((branch) => parseTicketBranch(branch) !== null, 'not a Ticket branch')

/**
 * The gate's verdict on one worktree. `green`, `red` and `unverified` ("not verified") are the
 * gate's own words; `none` is "no data": no marker and no gate line in a transcript, or the last
 * line said "nothing ran", which is not green.
 */
export const gateOutcomeSchema = z.enum(['green', 'red', 'unverified', 'none'])
export type GateOutcome = z.infer<typeof gateOutcomeSchema>

export const gateStateSchema = z.object({
  outcome: gateOutcomeSchema,
  /**
   * Where it came from: a marker file of the Gate, its verdict file (`verdict-<tag>.json`, ticket
   * worfy-harness/09), the last `[gate]` line of a transcript, or nothing.
   */
  source: z.enum(['marker', 'file', 'transcript', 'none']),
  /** ISO time of the run in the verdict file or of the transcript record with the gate line; null for a marker or no data. */
  at: z.string().nullable(),
})
export type GateState = z.infer<typeof gateStateSchema>

/** One worktree of the Project (the checkout itself included) and its gate state. */
export const worktreeChecksSchema = z.object({
  path: z.string(),
  /** Checked-out branch; null for a detached HEAD. */
  branch: z.string().nullable(),
  gate: gateStateSchema,
  /** The worktree lies inside %TEMP% of Windows, where Storage Sense may delete files (worfy-windows ticket 61); set only when true. */
  insideTemp: z.literal(true).optional(),
})
export type WorktreeChecks = z.infer<typeof worktreeChecksSchema>

/** CI of a pull request reduced to three words; null when the PR has no checks at all. */
export const ciStateSchema = z.enum(['passing', 'failing', 'running'])
export type CiState = z.infer<typeof ciStateSchema>

/** How much of the first line a narrow-round state keeps, as the run journal keeps an answer. */
export const NARROW_TEXT_MAX = 1000

/**
 * One state of a narrow fix round (worfy-harness ticket 20, ADR-0046), read from a PR comment whose
 * first line starts with `NARROW:` — `started` for `NARROW: <findings>`, `verified` for
 * `NARROW: VERIFIED`, `rejected` for `NARROW: REJECTED…` — that first line, at most 1000
 * characters, and when the comment was made (gh's `createdAt`), null when gh did not say. The
 * findings are not parsed.
 */
export const narrowStateSchema = z.object({
  outcome: z.enum(['started', 'verified', 'rejected']),
  text: z.string().min(1).max(NARROW_TEXT_MAX),
  at: z.string().nullable(),
})
export type NarrowState = z.infer<typeof narrowStateSchema>

export const pullRequestSchema = z.object({
  number: z.number().int().positive(),
  url: z.string(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  /** Head branch of the PR. */
  branch: z.string(),
  ci: ciStateSchema.nullable(),
  /**
   * The reviewer's verdict: the `review` mark (a commit status, ADR-0067) on the PR's head commit —
   * `success` VERIFIED, `failure` REJECTED; null when it is `pending` or the head commit has none (a
   * mark on an older commit is stale). Comments of the PR do not give it.
   */
  verdict: z.enum(['VERIFIED', 'REJECTED']).nullable(),
  /**
   * The narrow round's comments of the PR, oldest first (worfy-harness ticket 20): its states as the
   * /epic-wave skill writes them; absent when the PR has none. The renderer does not use it; the
   * Autopilot run journals it.
   */
  narrow: z.array(narrowStateSchema).optional(),
  /**
   * It comes from the fork of somebody else, or of nobody known (src/main/github/own-pull.ts, worfy-polish ticket 593):
   * the name of its branch ties it to no Ticket, only a `PR:` line does (pullOfTicket). Set only when true.
   */
  foreignFork: z.literal(true).optional(),
})
export type PullRequest = z.infer<typeof pullRequestSchema>

/** Whether `gh` answered on the last try. When it did not, `pulls` is empty and `error` says why. */
export const ghStatusSchema = z.object({
  available: z.boolean(),
  error: z.string().nullable(),
  /** Current interval between `gh pr list` calls; doubles after each failure. */
  intervalMs: z.number().int().positive(),
  /**
   * gh failed because GitHub refused its sign-in (worfy-auth-check ticket 07): `error` is then the reason of the
   * Project's GitHub access row, and the badge's tooltip links Health check. Absent — false.
   */
  signInFailed: z.boolean().optional(),
})
export type GhStatus = z.infer<typeof ghStatusSchema>

export const checksSnapshotSchema = z.object({
  root: z.string(),
  worktrees: z.array(worktreeChecksSchema),
  pulls: z.array(pullRequestSchema),
  gh: ghStatusSchema,
})
export type ChecksSnapshot = z.infer<typeof checksSnapshotSchema>

/**
 * Gate state of every worktree of a repository and the pull requests of its Ticket branches.
 * `root` is the Project root or one of the Project's repositories (`checks.repos`): main refuses
 * any other folder, so `git` and `gh` never run elsewhere. `branches` are the branches of Tickets in
 * work that the renderer knows of — `<epic>/<NN>`, or the `Branch:` the workflow model names for a
 * Ticket of that repository (a Ticket over several repositories, ADR-0104, is a Ticket of each one
 * its `Repo:` lines name, so its branch is asked in every one of them); main refuses any other and
 * adds the branches of the worktrees itself.
 * `gh` runs at most once per interval whatever the call rate.
 *
 * `project` is the root of the Project whose Canvas asks. With it, `root` must be that Project's
 * root or one of its repositories, and its Tickets name the branches — also when `root` is added to
 * worfy as a Project of its own. Without it (an older caller) main takes the first Project `root`
 * belongs to, a Project root before a repository.
 */
export const checksGet = invokeChannel(
  'checks.get',
  z.object({ root: absolutePath, branches: z.array(branchNameSchema).max(500), project: absolutePath.optional() }),
  checksSnapshotSchema,
  'project',
  'read',
)

/**
 * Subscribes the calling window to the answers of `checks.get`, as `claudeHome.watchLive` does (src/shared/ipc/claude-home.ts).
 * A window subscribes only while it has the focus: the safety tick of a subscription is what asks `gh` again.
 */
export const checksWatch = invokeChannel('checks.watch', checksGet.input, z.object(pushFields(checksSnapshotSchema)), 'project', 'read')
export const checksUnwatch = invokeChannel('checks.unwatch', checksGet.input, pushClosedSchema, 'project', 'read')
export const checksPushed = eventChannel('checks.pushed', checksGet.input.extend(pushFields(checksSnapshotSchema)), 'project', 'read')

/** One repository of a Project: `name` is what a Ticket's `Repo:` line says, `path` its root. */
export const projectRepoSchema = z.object({ name: z.string().min(1), path: z.string().min(1) })
export type ProjectRepoView = z.infer<typeof projectRepoSchema>

export const projectReposSchema = z.object({
  mode: z.enum(['full', 'silent']),
  /** The Project's repositories as the Harness names them (worfy-harness ticket 22); empty when it does not. */
  repos: z.array(projectRepoSchema),
})
export type ProjectRepos = z.infer<typeof projectReposSchema>

/**
 * The mode and the repositories of the Project at `root` (a Project root, nothing else): a
 * Project over several repositories gets its checks one repository at a time (ADR-0045). Open to a
 * Linked machine like `checks.get`: its Canvas shows the same badges.
 */
export const checksRepos = invokeChannel('checks.repos', z.object({ root: absolutePath }), projectReposSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'checks.get': typeof checksGet
    'checks.watch': typeof checksWatch
    'checks.unwatch': typeof checksUnwatch
    'checks.pushed': typeof checksPushed
    'checks.repos': typeof checksRepos
  }
}

// ── what a badge shows ──────────────────────────────────────────────────────

/** A Ticket as the selectors need it; `branch` is its `Branch:` line, when it has one. */
export interface TicketLike extends PrLines {
  epic: string
  num: number
  branch?: string | null | undefined
}

/** The branch is the Ticket's: the one its `Branch:` line names, or `<epic>/<NN>` of it. */
const sameTicket = (ticket: TicketLike, branch: string | null): boolean => {
  if (branch === null) return false
  if (ticket.branch && branch === ticket.branch) return true
  const ref = parseTicketBranch(branch)
  return ref !== null && ref.epic === ticket.epic && ref.num === ticket.num
}

/**
 * The worktree of a Ticket: the one whose branch names it, else the one whose folder
 * (`.claude/worktrees/<NN>`, or `<Harness home>/worktrees/<project>/<NN>` outside the repository)
 * carries its number while its branch names no Ticket at all. The folder names no Epic, so it is
 * taken only when no other Epic of the Project (`tickets`, all of its Tickets) has a Ticket with
 * that number.
 */
export function worktreeOfTicket(snapshot: ChecksSnapshot, ticket: TicketLike, tickets: readonly TicketLike[]): WorktreeChecks | null {
  const byBranch = snapshot.worktrees.find((worktree) => sameTicket(ticket, worktree.branch))
  if (byBranch) return byBranch
  if (tickets.some((other) => other.num === ticket.num && other.epic !== ticket.epic)) return null
  const named = new Set(tickets.flatMap((other) => (other.branch ? [other.branch] : [])))
  return (
    snapshot.worktrees.find((worktree) => {
      if (worktree.branch !== null && (parseTicketBranch(worktree.branch) !== null || named.has(worktree.branch))) return false
      return parseWorktreeFolder(worktree.path)?.num === ticket.num
    }) ?? null
  )
}

/**
 * The repositories a Ticket names: each `Repo:` line of a Ticket over several (ADR-0104), in file order, else its one
 * `Repo:` line; [] without one. Names are trimmed, each once.
 */
export function reposOfTicket(ticket: { repo?: string | null | undefined; repos?: readonly string[] | undefined }): string[] {
  const names = ticket.repos !== undefined && ticket.repos.length > 0 ? ticket.repos : ticket.repo ? [ticket.repo] : []
  return [...new Set(names.map((name) => name.trim()).filter((name) => name !== ''))]
}

/**
 * Every place a Ticket's checks come from: the Project root in a Project of one repository; in a Project over
 * several, each of the Project's repositories the Ticket names, in the order of its `Repo:` lines — the badges ask
 * for the PR of its branch in each one (ADR-0104, item 3); [] when it names none of them.
 */
export function checksSourcesOfTicket(repos: readonly ProjectRepoView[], ticket: { repo?: string | null | undefined; repos?: readonly string[] | undefined }): ProjectRepoView[] | 'project' {
  if (repos.length < 2) return 'project'
  return reposOfTicket(ticket).flatMap((name) => repos.filter((each) => each.name === name).slice(0, 1))
}

const PR_STATE_RANK: Record<PullRequest['state'], number> = { OPEN: 0, MERGED: 1, CLOSED: 2 }

/**
 * The pull request of a Ticket's branch: an open one first, then a merged one, newest first. A PR of somebody else's fork
 * is the Ticket's only when a `PR:` line of it names the PR, as in the PR inbox (ticketOfRow of ../pr-inbox/rows.ts).
 * `layoutName`: what the Project calls the repository of the snapshot; null when it has no other one. `layoutNames`: what it
 * calls all of them: a name of the layout goes before one on GitHub (reposInProject of src/main/github/in-project.ts).
 */
export function pullOfTicket(snapshot: ChecksSnapshot, ticket: TicketLike, layoutName?: string | null, layoutNames: readonly string[] = []): PullRequest | null {
  const isNamed = ({ url, number }: PullRequest): boolean => {
    const repo = repoOfPullUrl(url)
    const onGithub = repo.slice(repo.indexOf('/') + 1)
    const isInLayout = layoutNames.some((name) => name.toLowerCase() === onGithub.toLowerCase())
    const inProject = layoutName === null ? { only: true } : layoutName === undefined ? undefined : { names: isInLayout ? [layoutName] : [layoutName, onGithub] }
    return ticketNaming({ repo, number, inProject }, [ticket]) !== undefined
  }
  const pulls = snapshot.pulls.filter((pull) => (pull.foreignFork ? isNamed(pull) : sameTicket(ticket, pull.branch)))
  pulls.sort((a, b) => PR_STATE_RANK[a.state] - PR_STATE_RANK[b.state] || b.number - a.number)
  return pulls[0] ?? null
}

/**
 * A path in the form two paths are compared in. An absolute path of Windows is folded: `\` as `/`
 * and lower case, because git names a worktree `C:/Users/user/worfy`, Claude Code names the folder of
 * a Session `C:\Users\user\worfy`, and NTFS does not tell letter case apart. Any other path is taken as
 * it is. The path itself says which it is: this file is shared with the renderer, which has no
 * `process.platform`.
 */
const comparable = (path: string): string => (isWindowsAbsolutePath(path) ? path.replaceAll('\\', '/').toLowerCase() : path)

/** Whether two paths are of one folder. */
export const sameFolder = (a: string, b: string): boolean => comparable(a) === comparable(b)

/** Whether `path` is `folder` or lies under it; both are `comparable`. */
const inside = (path: string, folder: string): boolean => path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`)

/** The worktree a Session runs in: the deepest worktree (or the checkout) that contains its cwd. */
export function worktreeOfCwd(snapshot: ChecksSnapshot, cwd: string): WorktreeChecks | null {
  const where = comparable(cwd)
  let best: WorktreeChecks | null = null
  for (const worktree of snapshot.worktrees) {
    if (inside(where, comparable(worktree.path)) && (best === null || worktree.path.length > best.path.length)) best = worktree
  }
  return best
}
