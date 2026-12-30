// A scheduled run (worfy-schedules ticket 06; ADR-0118, items 7–9 and how Q1 of the spec holds; the spec, the section
// on the Scheduled run and the table of failures and what the user sees): one Session with the accepted text, in a
// worktree of its own.
//
// - Before the start: the Project is in worfy's list, its folder is there and is a git repository — else the line
//   «Skipped: Project not found» and the Schedule pauses; the model is one the Vendor offers (ScheduledRunDeps.model) —
//   else «model not available»; the consent holds for that exact model — else «consent lost», and an alias that leads
//   to another model now drops the consent for good; the Limits are under the threshold (limits.ts) — else «Limits» with
//   the window and the share. A run of the Schedule under way skips the date: «previous run still in progress».
// - The worktree (gitWorktrees; the exception of ADR-0005): `git fetch origin <default branch>`, then
//   `git worktree add --no-track -b schedule/<slug>/<YYYY-MM-DD-HHmm> <Project>/.claude/worktrees/schedule-<slug>-
//   <YYYYMMDD-HHmm> <base>`, the date in the rule's time zone and a `-2`, `-3` for a name already taken. A default branch
//   renamed on the server gives way to the new one (startOf; worfy-polish 398). While the server cannot be reached
//   (reach.ts) the base is the local default branch, and the line says so (`offline`); a server that is there and does
//   not say what it has is an Error, which does not count toward the pause after three failures when the server failed
//   rather than refused, by git's words (ServerFailed). In a Project of one repository whose Profile names `worktree.base`,
//   read at each start, that branch takes the place of the default one everywhere here, and no other takes its own: gone
//   from the server, it is an Error with its name; `upstream/dev` may be one of another remote (basePlaces). All of it:
//   worfy-polish 430. From GitHub git goes under the account the Profile names (src/main/github/account-git.ts), once
//   more by the person's own settings when the server refuses it, and a refusal of both is an Error with that account at
//   once: worfy-polish 578. No upstream, so a plain `git push` leads nowhere by itself. No git command of the run starts a hook of the repository (core.hooksPath points nowhere);
//   the repository's filters still run (ADR-0118, open question 1, decided the hooks only).
// - A Project over several repositories, whose folder is none itself (worfy-polish 342; repositories.ts): the run's folder
//   `schedule-<slug>-<YYYYMMDD-HHmm>` is a plain one with a worktree of each repository in it, all on one branch name, and
//   the Session starts in the folder. All or nothing: one that fails takes the others back, and the run is Error with its
//   name. The line lists them (ScheduledRun.repositories); what follows holds for each, and a restart continues the run
//   only with every worktree in place.
// - The Session: a new Node on the Project's Canvas through the seam of the Vendors (NodeSessions.startScheduled,
//   ADR-0094), in the worktree, unattended, with the run's approval policy (approval.ts, ticket 13) and the run's own
//   mark WORFY_SCHEDULED_RUN, and the text of the Schedule as it is at the start as its first message. On Claude Code it
//   gets the Project's private skills (worfy-polish 369; skills.ts); a read of them that fails goes on the line only.
// - Its review drafts (worfy-polish 372; reviews.ts): a run on Claude Code may start review drafts in Review mode. The line
//   lists them; no draft is started past the end of the run, whatever that end is, and each is ended with it. A Done
//   run that started any is told of, once, with their number.
// - The outcome (RunWatch): the end of the turn is Done; a request in park and a failed sign-in are
//   Needs you — the Attention item and the notification go out at once, and a park without an answer ends the run as
//   Needs you, with its 60 minutes as the reason only when they passed; a turn the Limits refused is Needs you at its end,
//   by the check Autopilot uses (refusalOf, worfy-polish 528): a window used up while extra usage pays refuses nothing; an
//   error of the turn or of the Session is
//   Error. The run's hook on a push and on any other write to GitHub (src/main/vendors/claude/push-guard.ts) waits for the owner through the same park.
// - Background tasks (worfy-polish 316; ADR-0029, as Autopilot counts them: the Session's `background_tasks`): while any
//   lives, the end of a turn is not the end of the run, an error's neither. The turn that the end of a task starts judges
//   the run again; with no task left and no such turn within TASKS_GRACE_MS the last turn's end is the run's. A task that
//   ended inside a turn may start one after it as well: the same wait. A task that never ends runs into the 2 hours. A
//   restart while a task lives is a run cut off, as in a turn; one in the wait after the last task finds the run over, by
//   its last turn (worfy-polish ticket 403). A Vendor that starts no turn with the end of a task (Codex) is not waited for.
// - A person takes the run over (worfy-polish 316): their Interrupt, a message of theirs that waits in the queue at the end
//   of a turn, or one that starts a turn while the run waits for its tasks. Needs you, at once. The run's own message is
//   worfy's (SendOptions.own): an agent that dies before its first turn leaves it out of the queue, and the run is Error.
// - Paths are compared by where they lead (same-folder.ts): git prints the real path of a worktree, and a line keeps the
//   path as the Project spells it. A branch never goes while the folder of its worktree is there, or while git lists any
//   worktree on it.
// - After the run: its policy closes. Needs you gives the Session to a person as it runs, in its worktree, with its
//   tasks and its queue: it is no scheduled run any more. Their first message goes to a process without the variables of
//   the run (Session.renewed, worfy-polish ticket 442). Any other end closes the Session's process — its Node stays, for
//   Resume — and a clean worktree (no change, no new or ignored file, no commit past its base, no commit in its reflog
//   that no branch or tag holds) goes with its branch; any other stays, «worktree kept». A branch with commits is never deleted.
//   How the run ended goes on its line before any of that is waited for (ScheduledRun.closing, worfy-polish ticket 396),
//   and becomes the outcome of the same line at the end. A start of worfy that finds it there puts away what is left and
//   tells of it (afterRestart): a quit, an Update or a crash meanwhile makes no finished run Interrupted, nor continues
//   it. It removes no worktree somebody still works in (worktreeInUse).
// - A last line that cannot be written (a full disk, worfy-polish ticket 403) is tried again until it is, after a pause
//   that grows to WRITE_RETRY_MAX_MS (settle). The tries hold up nothing: the run is over meanwhile, for its next date and
//   for an Update; that date itself waits until it can be marked (scheduler.ts). The person is told once it is written:
//   worfy gone before that, the next start finds the unfinished line and tells of it. As worfy goes, how the run ended is
//   tried once more (recordUnwritten), so that the start does not take it for cut off.
// - The model (vendorModel, worfy-polish 218): a Codex id is checked against the models a live Codex Session lists
//   (`model/list` with the hidden ones); Claude Code's supportedModels() lists aliases, not every id it runs, so its id
//   is taken as recorded.
// - A clean worktree stays while another Session of worfy works in it, one a person forked from the run's (worfy-polish
//   ticket 446; cleanUp).
// - A kept worktree goes only by Remove worktree in the history, after the person confirmed it (removeKeptWorktree;
//   the Amendment of ADR-0005): its folder with its changes; its branch only while it has no commit past its base.
//   Refused for a folder or branch a run does not make, a worktree a live Session works in, and a HEAD no branch holds.
// - The PR of a run's branch comes onto its line once the PR inbox sees one (notePullRequests).
// - Attention items (source `schedule`, src/main/assistant/core/sources.ts) and notifications (src/main/notify.ts) go by
//   the table of failures (noticeOf): name of the Schedule and of the Project, never the text of the prompt.
// - A restart of worfy in the middle of a run (afterRestart): the Session is continued (ADR-0108) only with the run's
//   policy opened again and the run's launch (canvasRunResume), and watched to its end; else the run is Interrupted,
//   with a notification. Timed out (2 hours) is the scheduler's to call (timeOut). The line is the run's record for
//   the start after (worfy-schedules ticket 16): the time of the Session's last event (at most once in TOUCH_MS), the
//   id its Vendor gave it and the continuations within the hour; runRecord gives it to continuity.ts's checks. A
//   Session closed while worfy quits (ScheduledRunDeps.departing) ends nothing: the line stays cut off.
// - What a person wrote in the Session before that restart (worfy-polish ticket 478; run-queue.ts) goes on with the run and
//   ends it as without the restart; where the run does not go on, it waits at the Session's Node, held.
//
// The log names the ids of the Schedule and the run and the outcome; never the text of the prompt.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve as resolvePath } from 'node:path'
import type { AgentEvent, QueueSnapshot } from '../../shared/agent/events'
import type { LiveSession } from '../../shared/agent/live-sessions'
import { TASKS_GRACE_MS } from '../../shared/autopilot/cycle'
import { projectOfRun, SCHEDULE_HISTORY_MAX, scheduledRunSchema, scheduleOfRun, type RunReview, type Schedule, type ScheduledRun } from '../../shared/schedules/schedule'
import { sessionAccountFields, type SessionAccount } from '../../shared/vendors/account'
import { vendorLabel, type VendorId } from '../../shared/vendors/vendor'
import { PARK_LIMIT_MS } from '../agent/auto-approve/park'
import { sessionLimitsStatusOf, type SessionLimitsStatus } from '../agent/limits'
import { refusalOf } from '../agent/limits-refusal'
import { CONTINUED_WINDOW_MS, TOUCH_MS, type MessageWaits } from '../agent/live-sessions'
import type { NodeSessions, ScheduledStart } from '../agent/node-sessions'
import { ScheduledTurnRefused, within } from '../agent/session/process'
import type { SessionLaunch } from '../agent/session-settings'
import type { ScheduleItemKind } from '../assistant/core/sources'
import { parseWorktreeList } from '../git/worktree-list'
import { failedInSubmodule, withAccess, type GitAccountAccess } from '../github/git-access'
import { isOwnFork } from '../github/own-pull'
import type { ScheduleNote } from '../notify'
import { SCHEDULED_RUN_ID_VARIABLE, SCHEDULED_RUN_VARIABLE, type ReviewStarter } from '../vendors/session'
import { basePlaces, gitEnv, type BasePlace } from '../workflow/main-ref'
import type { ScheduleApproval } from './approval'
import type { MayStart } from './limits'
import { reaches, serverFails, ServerFailed } from './reach'
import { namedAfter, removeKeptRepositories, repositoryRoot, type RepositoryGit, type SeveralWorktrees, type WorktreeRemoved } from './repositories'
import type { ReviewingRun, RunReviews } from './reviews'
import type { RunQueues } from './run-queue'
import { giveRunSession, markRunSession, renameRunSession, unmarkRunSession } from './run-sessions'
import { sameFolder, straightBelow } from './same-folder'
import type { ProjectSkills } from './skills'
import { causeOf } from './scheduler'
import type { ScheduleStore } from './store'

/** What a run ended with: the outcome of its line. */
export type RunOutcome = NonNullable<ScheduledRun['outcome']>

/** The note of a scheduled run, as run.ts hands it to notifySchedule. */
export type ScheduleRunNote = ScheduleNote

/** How long one git command of the run may take: a fetch over a slow network too. */
const GIT_TIMEOUT_MS = 120_000
/** How long the server may take to say which branches it has. */
const ASK_TIMEOUT_MS = 30_000
/** How long all the talk of one start with its server may take, and what each command of it gets at least. */
const START_TIMEOUT_MS = 180_000
const START_LEAST_MS = 10_000
/** How much of git's words an error keeps. */
const GIT_WORDS_MAX = 1_000

// --- The worktree ----------------------------------------------------------------------------------------------------

/**
 * Runs git in `cwd` for `limitMs` at most (GIT_TIMEOUT_MS without one); answers its output, rejects with what it says of the
 * error. `network`: the command talks to a server, or may; it then goes under the Project's GitHub account.
 */
export type GitRun = (cwd: string, args: readonly string[], limitMs?: number, network?: GitNetwork) => Promise<string>

/** Whose login opened a remote: `own`, the person's, after the Project's account was refused. */
export interface GitLogin {
  own: boolean
}

/** What a git command that may talk to a server says of itself. */
export interface GitNetwork {
  /** The name of the remote it talks to. */
  remote: string
  /** Its limit, asked for once the account is known: the Profile and gh may take their time first. Without it, `limitMs`. */
  limit?: () => number
  /** Whose login opened the server for the commands that share this one: once it was the person's own, the next ones start with it. */
  login?: GitLogin
  /** Takes away what a refused try of the command left, before it runs again by the person's own settings; false: something stays, and it does not. */
  again?: () => Promise<boolean>
}

/**
 * git's words as an error carries them to the history, a notification and the log: its lines in one, none that is only the
 * frame of ssh's warnings, cut to a length. The user part of an address goes first: a token may stand there, with or
 * without a password, and git names the whole address when it has nobody to ask for the rest.
 */
const gitWords = (text: string): string =>
  text
    .replace(/:\/\/[^/\s]*@/gu, '://')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => !/^@*$/u.test(line))
    .join(' ')
    .slice(0, GIT_WORDS_MAX)

/**
 * A git command that failed. `server`: by what it says, the server's failure; one stopped at its limit is none by that alone.
 * `refused`: the server answered, and did not show the repository of the remote to who asked; the message says who that was
 * and what helps. Not so for a submodule alone.
 */
class GitFailed extends Error {
  constructor(
    message: string,
    readonly server: boolean,
    readonly refused = false,
  ) {
    super(message)
  }
}

/**
 * What a git command that said nothing until its limit leaves of itself: which step it was, by the name of the command
 * alone — its arguments may hold an address with a token — and how long worfy waited (worfy-polish ticket 465).
 */
export function silentGit(args: readonly string[], limitMs: number): string {
  // The options before the command are pairs: `-c <name>=<value>`.
  let at = 0
  while (args[at] === '-c') at += 2
  const step = args.slice(at, args[at] === 'worktree' ? at + 2 : at + 1).join(' ')
  const seconds = Math.max(1, Math.round(limitMs / 1000))
  const limit = seconds >= 120 ? `${Math.round(seconds / 60)} minutes` : `${seconds} second${seconds === 1 ? '' : 's'}`
  return `git ${step} did not answer in ${limit} and was stopped (it may have waited for a credential helper or a key)`
}

/**
 * git with `env` but for what points it at another repository (gitEnv), never waiting for a password typed in a terminal: no one is there to type one. The ssh of a fetch is
 * set in gitWorktrees, and only where the Project and the Machine set none (GIT_SSH_COMMAND would win over their own
 * core.sshCommand). `access`: the Project's GitHub account for a command that names its remote (worfy-polish ticket 578);
 * without it git goes by its own configuration.
 */
export function gitRun(env: NodeJS.ProcessEnv, access?: GitAccountAccess): GitRun {
  const environment: NodeJS.ProcessEnv = gitEnv(env)
  const attempt = (cwd: string, args: readonly string[], limitMs: number, each: Readonly<NodeJS.ProcessEnv> = environment): Promise<{ ok: boolean; stopped: boolean; stdout: string; stderr: string; words: (clean?: (text: string) => string) => string }> =>
    new Promise((resolve) => {
      execFile('git', [...args], { cwd, env: each, timeout: limitMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
        const words = (clean = (text: string): string => text): string =>
          error === null ? '' : gitWords(clean(stderr)) || (error.killed === true ? silentGit(args, limitMs) : gitWords(clean(error.message)))
        resolve({ ok: error === null, stopped: error?.killed === true, stdout, stderr, words })
      })
    })
  return async (cwd, args, limitMs = GIT_TIMEOUT_MS, network) => {
    if (access === undefined || network === undefined) {
      const { ok, stdout, stderr, words } = await attempt(cwd, args, limitMs)
      if (ok) return stdout
      throw new GitFailed(words(), serverFails(stderr))
    }
    // The address git goes to, after `url.<base>.insteadOf`.
    const named = await attempt(cwd, ['remote', 'get-url', network.remote], GIT_TIMEOUT_MS)
    const as = await access(cwd, named.ok ? (named.stdout.split(/\r?\n/u)[0] ?? null) : null, environment)
    const { login } = network
    const first = login?.own === true && as.own !== null ? { ...as, env: as.own, own: null } : as
    const { run, refusal, byOwn } = await withAccess(first, network.limit?.() ?? limitMs, (each, left) => attempt(cwd, args, left, each), network.again)
    if (run.ok && byOwn && login !== undefined) login.own = true
    if (run.ok) return run.stdout
    const words = run.words(as.clean)
    const server = serverFails(run.stderr)
    throw server || refusal === null ? new GitFailed(words, server) : new GitFailed(`${refusal}. git said: ${words}`, server, !failedInSubmodule(run.stderr))
  }
}

/** The worktree a run made: its folder, its branch, the commit it started from, and whether the server of origin could not be reached. */
export interface MadeWorktree {
  path: string
  branch: string
  base: string
  /** The branch `worktree.base` stood for; absent when it started from the default branch. */
  baseBranch?: string
  offline: boolean
}

/** What a run does with git in the Project's repository. */
export interface RunWorktrees {
  /** Whether `root` is a folder git takes for a repository. */
  isRepository(root: string): Promise<boolean>
  /**
   * Makes the run's worktree from `profileBase`, the `worktree.base` of the Profile, or from the default branch when it is
   * null; rejects with git's reason, a ServerFailed when the server failed.
   */
  make(root: string, slug: string, plannedAt: number, timeZone: string, profileBase?: string | null): Promise<MadeWorktree>
  /**
   * Removes the worktree and its branch when nothing of the run is in them; answers whether it did, `branch kept` when the
   * worktree is gone and its branch stays. A worktree whose folder is gone and which git lists no more is removed already
   * (worfy went while git removed it): its branch goes while it is at its base. Never rejects.
   */
  removeIfClean(root: string, made: Pick<MadeWorktree, 'path' | 'branch' | 'base'>): Promise<WorktreeRemoved>
}

/** A worktree a run left, as its line names it; no base on a line of a build before worfy-schedules ticket 06. */
export interface KeptWorktree {
  path: string
  branch: string | null
  base: string | null
}

/** What Remove worktree does with git: only after the person confirmed it (removeKeptWorktree). */
export interface KeptWorktrees {
  /**
   * Removes the worktree, its uncommitted changes with it, and its branch while that still points at its base; answers
   * whether the branch went. Rejects with DETACHED_COMMITS when no branch holds the worktree's HEAD, and with git's
   * reason when the worktree stays. Only this worktree: a gone folder is forgotten by `worktree remove --force`, never
   * by `worktree prune`.
   */
  removeKept(root: string, kept: KeptWorktree): Promise<{ branchRemoved: boolean }>
}

/** The date of a run in the rule's zone, as its branch and its folder name it. */
function stampOf(at: number, timeZone: string): { year: string; month: string; day: string; time: string } {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at)
  } catch {
    // A zone this runtime does not know: UTC, so the run still gets a name.
    return stampOf(at, 'UTC')
  }
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((each) => each.type === type)?.value ?? '00'
  return { year: part('year'), month: part('month'), day: part('day'), time: `${part('hour')}${part('minute')}` }
}

/** `schedule/<slug>/<YYYY-MM-DD-HHmm>`: Q15 names the date, and an Hourly rule runs several times a day. */
export function runBranch(slug: string, at: number, timeZone: string): string {
  const { year, month, day, time } = stampOf(at, timeZone)
  return `schedule/${slug}/${year}-${month}-${day}-${time}`
}

/** `<root>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>`: where Claude Code keeps its own, so the Canvas knows the Project by the cwd. */
export function runWorktreePath(root: string, slug: string, at: number, timeZone: string): string {
  const { year, month, day, time } = stampOf(at, timeZone)
  return join(root, '.claude', 'worktrees', `schedule-${slug}-${year}${month}${day}-${time}`)
}

const isFolder = async (path: string): Promise<boolean> => (await stat(path).catch(() => null))?.isDirectory() === true
const exists = async (path: string): Promise<boolean> => (await stat(path).catch(() => null)) !== null
/** Whether nothing is at `path`; one that cannot be looked at is not known to be gone. */
const isGone = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => false,
    (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT',
  )

/** How many names a run tries in one minute: `-2` … `-20`. */
const NAME_TRIES = 20

/** Remove worktree's refusal of a worktree whose HEAD no branch holds (worfy-polish 218, round 2). */
export const DETACHED_COMMITS = 'The worktree has commits no branch holds (a detached HEAD, or a rebase stopped midway): it stays. Put them on a branch in the worktree first.'

/**
 * The branch to start from by the answer of `ls-remote --symref origin HEAD refs/heads/<branch>`, by its full name, which
 * git reads as no option: `branch` while the server has it, else the one its HEAD names; null when it has neither.
 */
function branchNow(answer: string, branch: string): { ref: string; sha: string } | null {
  const lines = answer.split(/\r?\n/u).map((line) => line.split('\t'))
  // Exact names: a pattern of ls-remote matches the end of a name too.
  const shaOf = (name: string): string | undefined => lines.find(([value, of]) => of === name && value?.startsWith('ref: ') === false)?.[0]
  const own = `refs/heads/${branch}`
  const sha = shaOf(own)
  if (sha !== undefined) return { ref: own, sha }
  const head = shaOf('HEAD')
  const ref = lines.find(([value, of]) => of === 'HEAD' && value?.startsWith('ref: refs/heads/'))?.[0]?.slice('ref: '.length)
  return head === undefined || ref === undefined ? null : { ref, sha: head }
}

/** The ssh of a fetch where neither the Project nor the Machine names one: it never asks for a password or a host key. */
const BATCH_SSH = 'ssh -o BatchMode=yes'

/**
 * The worktrees of runs with `git`. `noHooks`: the hooks folder every git command of the run is pointed to — one that
 * does not exist, so no hook of the repository runs (`reference-transaction` at a fetch or an update-ref,
 * `post-checkout` at a worktree add, `post-index-change` at a status or a worktree remove). The agent of a run can write
 * the hooks folder every worktree shares; main runs none of it. Nor does a status start an fsmonitor the repository
 * names. Filters (`.gitattributes` and `filter.*` of the repository's config, Git LFS) still run at a checkout and a
 * status: ADR-0118, open question 1, decided the hooks only. The same accepted class: the agent of a run can write the
 * shared `.git/config` too — a `core.sshCommand`, a filter — and main's next fetch or checkout runs what it names.
 */
export function gitWorktrees({ git: plain, noHooks, log = (message, error) => console.warn(message, error) }: { git: GitRun; noHooks: string; log?: (message: string, error: unknown) => void }): RunWorktrees & KeptWorktrees & RepositoryGit {
  const git: GitRun = (cwd, args, limitMs, network) => plain(cwd, ['-c', `core.hooksPath=${noHooks}`, '-c', 'core.fsmonitor=false', ...args], limitMs, network)
  const placeInRepository = (root: string): Promise<string | null> =>
    git(root, ['rev-parse', '--show-prefix']).then(
      (prefix) => prefix.trim(),
      () => null,
    )
  const refExists = (root: string, ref: string): Promise<boolean> =>
    git(root, ['rev-parse', '--verify', '--quiet', ref]).then(
      () => true,
      () => false,
    )

  /** Whether git lists a worktree at `path`, its folder there or not; read by the path, not by git's words in any language. */
  const listed = async (root: string, path: string): Promise<boolean> => {
    const list = await git(root, ['worktree', 'list', '--porcelain']).catch(() => '')
    return (await Promise.all(parseWorktreeList(list).map((each) => sameFolder(each.path, path)))).includes(true)
  }

  /**
   * Takes away the worktree a refused `worktree add` left at `path`, where there was none before it. git takes back its own
   * half-made one as a rule. Whether `path` is free now: a folder git lists no worktree in is nobody's to delete.
   */
  const roomFor = async (root: string, path: string): Promise<boolean> => {
    if (await listed(root, path)) await git(root, ['worktree', 'remove', '--force', path]).catch(() => undefined)
    return !(await listed(root, path)) && (await isGone(path))
  }

  /** Takes away the branch a refused `worktree add -b` made, while it is at `base`; whether the name is free now. */
  const dropMade = async (root: string, branch: string, base: string): Promise<boolean> => {
    await git(root, ['update-ref', '-d', `refs/heads/${branch}`, base]).catch(() => undefined)
    return !(await refExists(root, `refs/heads/${branch}`))
  }

  /** The HEAD git lists for the worktree at `path`, its folder there or not: '' when it names none; null when git lists no worktree there. */
  const headOf = async (root: string, path: string): Promise<string | null> => {
    for (const each of parseWorktreeList(await git(root, ['worktree', 'list', '--porcelain']))) if (await sameFolder(each.path, path)) return each.head ?? ''
    return null
  }

  /** Whether a branch of this clone or of a remote, or a tag, holds the commit `sha`. */
  const held = async (root: string, sha: string): Promise<boolean> =>
    (await git(root, ['for-each-ref', '--contains', sha, '--count=1', '--format=%(refname)', 'refs/heads', 'refs/remotes', 'refs/tags'])).trim() !== ''

  /**
   * Deletes the run's `branch`, while it still points at `base`: one with commits stays, whatever happened meanwhile. Rejects
   * when it stays, as it does while git lists a worktree on it, wherever that is (moved by `git worktree move`, say).
   */
  const dropBranch = async (root: string, branch: string, base: string): Promise<void> => {
    if (parseWorktreeList(await git(root, ['worktree', 'list', '--porcelain'])).some((each) => each.branch === branch)) throw new Error(`a worktree is on ${branch}`)
    await git(root, ['update-ref', '-d', `refs/heads/${branch}`, base])
  }

  /** What removeIfClean answers once the worktree of `made` is gone: its branch goes, or is named as kept. */
  const withoutBranch = async (root: string, { branch, base }: Pick<MadeWorktree, 'branch' | 'base'>): Promise<WorktreeRemoved> => {
    if ((await git(root, ['for-each-ref', '--format=%(refname)', `refs/heads/${branch}`])).trim() === '') return true
    return dropBranch(root, branch, base).then(
      () => true,
      (error: unknown) => {
        log(`[schedules] the branch ${branch} stays`, error)
        return 'branch kept'
      },
    )
  }

  /** The branch origin's HEAD names; else main or master, as origin or this clone has it; else the branch checked out. */
  const defaultBranch = async (root: string): Promise<string> => {
    const head = (await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')).trim()
    if (head.startsWith('origin/') && head.length > 'origin/'.length) return head.slice('origin/'.length)
    for (const name of ['main', 'master']) {
      if ((await refExists(root, `refs/remotes/origin/${name}`)) || (await refExists(root, `refs/heads/${name}`))) return name
    }
    return (await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim()
  }

  /**
   * The server and the branch `named` stands for (basePlaces). Where it reads as two, `upstream/dev`, the branch of origin
   * with that whole name goes first while origin has it; when origin does not say, while this clone has it as one of origin's.
   */
  const placeOf = async (root: string, named: string, ask: (server: string, ref: string) => Promise<string>): Promise<BasePlace> => {
    const remotes = (await git(root, ['remote']).catch(() => '')).split(/\r?\n/u).filter((name) => name !== '')
    const [first, second] = basePlaces(named, remotes)
    if (second === undefined) return first
    const own = `refs/heads/${first.branch}`
    const there = await ask(first.remote, own).then(
      (answer) => branchNow(answer, first.branch)?.ref === own,
      () => refExists(root, `refs/remotes/${first.remote}/${first.branch}`),
    )
    return there ? first : second
  }

  /**
   * The commit a run starts from: the branch `named`, the `worktree.base` of the Profile, or the default branch without it,
   * as its server has it now, or, while that cannot be reached, as this clone has it (`offline`). `branch`: its name on the
   * server. The fetch names the origin/<branch> it writes: a clone of one other branch would leave there what an earlier
   * fetch brought. A fetch that fails, also because another one holds that ref, asks the server, once: a default branch it
   * no longer has gives way to its default branch now, a `named` one to none; one it has is fetched again, into no ref. No
   * answer from a server that is there, asked twice, or a second failure of the fetch rejects with the name of the branch,
   * as a ServerFailed when git's words say that the server failed. The person's origin/HEAD stays as it is. The talk with the
   * server ends within START_TIMEOUT_MS and, when that is used up, one command of START_LEAST_MS more. `login`: whose login
   * opened that remote. The checkout goes by it: a file the other one may not have can come out wrong without an error (a
   * filter that is not `required`).
   */
  const startOf = async (root: string, named: string | null = null): Promise<{ base: string; offline: boolean; branch: string; remote: string; login: GitLogin }> => {
    const until = performance.now() + START_TIMEOUT_MS
    const logins = new Map<string, GitLogin>()
    const loginOf = (server: string): GitLogin => {
      const login = logins.get(server) ?? { own: false }
      logins.set(server, login)
      return login
    }
    const atMost = (most: number): number => Math.min(most, Math.max(START_LEAST_MS, Math.round(until - performance.now())))
    // The Project's (or the Machine's) own ssh command stays: a key named there is the one that reaches the server.
    const sshCommand = (await git(root, ['config', '--get', 'core.sshCommand']).catch(() => '')).trim()
    const ssh = sshCommand === '' ? ['-c', `core.sshCommand=${BATCH_SSH}`] : []
    const askOf = (server: string, ref: string): Promise<string> => git(root, [...ssh, 'ls-remote', '--symref', server, 'HEAD', ref], atMost(ASK_TIMEOUT_MS), { remote: server, login: loginOf(server), limit: () => atMost(ASK_TIMEOUT_MS) })
    const { remote, branch } = named === null ? { remote: 'origin', branch: await defaultBranch(root) } : await placeOf(root, named, askOf)
    const login = loginOf(remote)
    // By its full name: a tag of the same name would win over the short one.
    const fetch = (...what: string[]): Promise<string> => git(root, [...ssh, 'fetch', '--quiet', '--no-tags', ...what], atMost(GIT_TIMEOUT_MS), { remote, login, limit: () => atMost(GIT_TIMEOUT_MS) })
    const commitOf = async (rev: string): Promise<string> => (await git(root, ['rev-parse', '--verify', `${rev}^{commit}`])).trim()
    const tracking = `refs/remotes/${remote}/${branch}`
    const local = `refs/heads/${branch}`
    const firstOf = async (order: readonly string[]): Promise<string> => {
      for (const ref of order) if (await refExists(root, ref)) return commitOf(ref)
      throw new Error(`no branch ${remote === 'origin' ? '' : `${remote}/`}${branch} to start from`)
    }
    let failure: unknown
    try {
      await fetch(remote, `+${local}:${tracking}`)
      return { base: await commitOf(tracking), offline: false, branch, remote, login }
    } catch (error) {
      // Nothing more to ask a server that said no to the account and to the person: the next question gets the same answer.
      if (error instanceof GitFailed && error.refused) throw error
      log(`[schedules] git fetch of ${branch} failed; its server is asked what it has`, error)
      failure = error
    }
    const ask = (): Promise<string> => askOf(remote, local)
    const answer = await ask().catch(async () => {
      // Without the remote there is no server to reach.
      const url = (await git(root, ['remote', 'get-url', remote]).catch(() => '')).trim()
      if (url === '' || !(await reaches(root, url))) return null
      // The network may have come back since the question.
      return ask().catch((refusal: unknown) => {
        const reason = `${branch} could not be fetched, and ${remote} did not say which branches it has: ${messageOf(refusal)}`
        // By git's words alone: one stopped at its limit may as well be a credential helper that waits for a person.
        throw refusal instanceof GitFailed && refusal.server ? new ServerFailed(reason) : new Error(reason)
      })
    })
    // A local branch of the name is taken for the one of origin alone: a fork's own `dev` is not that of `upstream`.
    if (answer === null) return { base: await firstOf(remote === 'origin' ? [local, tracking] : [tracking]), offline: true, branch, remote, login }
    const now = branchNow(answer, branch)
    if (named !== null && now?.ref !== local) throw new Error(`${remote} has no branch ${branch}, which worktree.base of the Profile names`, { cause: failure })
    if (now === null) throw new Error(`${remote} has no branch ${branch}, and names no other default branch`, { cause: failure })
    // Into no origin/<branch>: an old origin/main there leaves no room for origin/main/v2, and another fetch may hold it.
    await fetch('--refmap=', remote, now.ref).catch((again: unknown) => {
      const reason = `${now.ref.slice('refs/heads/'.length)} could not be fetched from ${remote}: ${messageOf(again)}`
      throw again instanceof GitFailed && again.server ? new ServerFailed(reason) : new Error(reason)
    })
    // The commit the server named: that fetch moves no branch of the clone.
    return { base: await commitOf(now.sha), offline: false, branch, remote, login }
  }

  return {
    // The top of it, not a folder inside: a Project folder in a home folder kept in git is no part of that repository.
    isRepository: async (root) => (await isFolder(root)) && (await refExists(root, 'HEAD')) && (await placeInRepository(root)) === '',
    placeInRepository,

    startOf,
    commonDir: async (root) => realpath(resolvePath(root, (await git(root, ['rev-parse', '--git-common-dir'])).trim())),
    taken: async (root, branch, path) => (await refExists(root, `refs/heads/${branch}`)) || (await listed(root, path)),
    claim: async (root, branch, base) => {
      try {
        // The empty old value: git makes the branch only while there is none.
        await git(root, ['update-ref', `refs/heads/${branch}`, base, ''])
        return true
      } catch (error) {
        if (await refExists(root, `refs/heads/${branch}`)) return false
        throw error
      }
    },
    // The branch is the run's own, just claimed: git gives it no upstream. The checkout talks to origin where the clone lacks
    // the files: a partial clone, Git LFS.
    add: async (root, branch, path, login) => void (await git(root, ['worktree', 'add', '--quiet', path, branch], undefined, { remote: 'origin', login, again: () => roomFor(root, path) })),
    undo: async (root, branch, base, path) => {
      if (path !== null && (await listed(root, path))) await git(root, ['worktree', 'remove', '--force', path])
      // A branch never goes before its worktree: what is in the folder may be on it.
      if (path !== null && (await exists(path))) throw new Error(`the worktree ${path} stays`)
      await dropBranch(root, branch, base)
    },

    make: async (root, slug, plannedAt, timeZone, profileBase = null) => {
      const { base, offline, branch: baseBranch, remote, login } = await startOf(root, profileBase)
      const name = runBranch(slug, plannedAt, timeZone)
      const folder = runWorktreePath(root, slug, plannedAt, timeZone)
      let refused: unknown = new Error(`every name of ${name} is taken`)
      for (let n = 1; n <= NAME_TRIES; n++) {
        const suffix = n === 1 ? '' : `-${n}`
        const path = `${folder}${suffix}`
        const named = `${name}${suffix}`
        if ((await refExists(root, `refs/heads/${named}`)) || (await exists(path))) continue
        try {
          await git(root, ['worktree', 'add', '--quiet', '--no-track', '-b', named, path, base], undefined, { remote, login, again: async () => (await roomFor(root, path)) && dropMade(root, named, base) })
          return { path, branch: named, base, offline, ...(profileBase === null ? {} : { baseBranch }) }
        } catch (error) {
          // The branch this call made before git gave up (the name was free above): it goes, while it is at the base.
          await dropMade(root, named, base)
          // A path git still lists for a worktree whose folder is gone: the next name. Any other failure (a checkout
          // filter that fails) would fail at every name: Error now.
          if (!(await listed(root, path))) throw error
          refused = error
        }
      }
      throw refused
    },

    removeIfClean: async (root, made) => {
      try {
        // Listed still, it is not known what the folder held: it stays on the line, for Remove worktree.
        if (await isGone(made.path)) return (await headOf(root, made.path)) === null ? await withoutBranch(root, made) : false
        const [status, head, onBranch, tip] = await Promise.all([
          // Ignored files too: a fresh worktree has none, so any is the run's work, and `worktree remove` would delete it.
          git(made.path, ['status', '--porcelain', '--untracked-files=all', '--ignored']),
          git(made.path, ['rev-parse', 'HEAD']),
          git(made.path, ['symbolic-ref', '--quiet', 'HEAD']),
          git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${made.branch}`]),
        ])
        // A change, a new or ignored file, a commit, another branch: something of the run is there.
        if (status.trim() !== '' || head.trim() !== made.base || onBranch.trim() !== `refs/heads/${made.branch}` || tip.trim() !== made.base) return false
        // Nor a commit the run made on a detached HEAD and left: only the worktree's own reflog, which goes with it, names it.
        // rev-list, not log: no setting of the person's git (log.showSignature) adds a line to it.
        const been = new Set((await git(made.path, ['rev-list', '--walk-reflogs', 'HEAD', '--'])).split(/\r?\n/).filter((sha) => sha !== ''))
        for (const sha of been) if (!(await held(root, sha))) return false
        // Without --force: git itself refuses a worktree that is not clean.
        await git(root, ['worktree', 'remove', made.path])
        // Not to the catch below: the worktree is gone, whatever git says of its branch.
        return await withoutBranch(root, made).catch(() => 'branch kept' as const)
      } catch (error) {
        // Not known to be clean: it stays.
        log(`[schedules] the worktree ${made.path} is kept`, error)
        return false
      }
    },

    removeKept: async (root, kept) => {
      const head = await headOf(root, kept.path)
      // A worktree git does not list (forgotten already) has nothing to remove: a folder there is no worktree of the run.
      if (head !== null) {
        // A commit no branch or tag holds — a detached HEAD, a rebase stopped midway — would go with the worktree (ADR-0005).
        if (head !== '' && !(await held(root, head))) throw new Error(DETACHED_COMMITS)
        // One worktree only, its folder there or gone already (removed by hand): never `worktree prune`, which forgets
        // every gone worktree of the Project.
        await git(root, ['worktree', 'remove', '--force', kept.path])
      }
      // Nor does its branch go while the folder is there.
      if (kept.branch === null || kept.base === null || (await exists(kept.path))) return { branchRemoved: false }
      return dropBranch(root, kept.branch, kept.base).then(
        () => ({ branchRemoved: true }),
        (error: unknown) => {
          log(`[schedules] the branch ${kept.branch} stays`, error)
          return { branchRemoved: false }
        },
      )
    },
  }
}

// --- The outcome -----------------------------------------------------------------------------------------------------

/** What an event of the run's Session means for the run: a person is needed now, a park was answered, the run ended. */
export type RunSignal = { kind: 'needs-you'; reason: string } | { kind: 'answered' } | { kind: 'end'; outcome: RunOutcome }

/** Why a run a person took over needs them: the reasons of its Needs you. */
const INTERRUPTED = 'its turn was interrupted'
const WROTE = 'you wrote in its Session'

/**
 * How long the end of a run waits for its Session to become a person's (RunSession.giveBack): an agent that hangs never
 * answers it. The run is over then all the same: neither the next date nor an Update waits for that agent.
 */
export const GIVE_BACK_WAIT_MS = 60_000

/** The pause before the end of a run that could not be written is tried again: doubled each time, up to the longest. */
export const WRITE_RETRY_MS = 5_000
export const WRITE_RETRY_MAX_MS = 10 * 60_000

/** The words of a failure; `otherwise` for one that gives none, or an empty text, which a line does not take. */
const wordsOf = (error: string | null, otherwise: string): string => (error === null || error.trim() === '' ? otherwise : error)

/** How much early by the Machine's clock the timer of a park may fire and still be its 60 minutes. */
const PARK_SLACK_MS = 1_000

/**
 * The outcome of a run from the events of its Session: the end of the turn is Done; a request in park or a failed
 * sign-in needs a person at once (the signal) and makes the end Needs you, and so does a turn the Limits refused, at its
 * end (refusalOf: a `rejected` of a turn that went through is none); an error is Error. While
 * background tasks live, or once one ended in the turn, its end is kept, not judged: the next turn's end takes its place,
 * or noTurnCame() ends the run by it. A turn that was interrupted, and a message of a person, make the end Needs you: the
 * Session is theirs. worfy's own Interrupt (Timed out) and its quit never come here (ScheduledRuns.event). Nothing counts
 * after the end.
 */
export class RunWatch {
  private ended = false
  /** Why a person is needed, once something needed one: the end is Needs you then. */
  private needs: string | null = null
  /** The requests in park, by id: their tool, and when each was put there. */
  private readonly parked = new Map<string, { tool: string; since: number }>()
  /** The tool whose request was withdrawn before its 60 minutes: an Interrupt or a failure says more, if either follows. */
  private withdrawn: string | null = null
  /** The live background tasks and the messages in the queue, as the Session last listed them. */
  private tasks = 0
  private queued = 0
  /** Whether the Session stands at a request, and whether a background task ended since the turn began. */
  private asking = false
  private taskEnded = false
  /** The Limits status the Session was last told, and whether it came in this turn. */
  private limits: SessionLimitsStatus | null = null
  private limitsFresh = false
  /** How the last turn ended, while its background tasks hold the run; null once another turn starts. */
  private kept: RunOutcome | null = null

  /** `vendor`: the Vendor's name, for a failed sign-in; `now`: the clock a park is measured by. */
  constructor(
    private readonly vendor: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Whether the last turn and the last background task ended, the task last or in that turn: the turn it starts is due. */
  get turnDue(): boolean {
    return !this.ended && this.kept !== null && this.tasks === 0
  }

  /** The turn that was due did not come: the run ends as its last turn did. */
  noTurnCame(): RunSignal[] {
    return this.turnDue && this.kept !== null ? this.end(this.kept) : []
  }

  take(event: AgentEvent): RunSignal[] {
    if (this.ended) return []
    switch (event.type) {
      case 'account':
        return event.loggedIn ? [] : this.need(`${this.vendor} is signed out`)
      case 'limits':
      case 'limit_reached': {
        const status = sessionLimitsStatusOf(event)
        if (status === null) return []
        this.limits = status
        this.limitsFresh = true
        return []
      }
      case 'permission_request':
        if (event.parked === undefined) return []
        this.parked.set(event.requestId, { tool: event.toolName, since: this.now() })
        return [{ kind: 'needs-you', reason: `${event.toolName} waits for your answer` }]
      case 'permission_resolved': {
        const request = this.parked.get(event.requestId)
        if (request === undefined) return []
        this.parked.delete(event.requestId)
        if (event.decision !== 'cancelled') return [{ kind: 'answered' }]
        // The event is the same for the limit of a park and for an Interrupt, the end of the turn or a stopped Subagent.
        if (this.now() - request.since >= PARK_LIMIT_MS - PARK_SLACK_MS) this.needs ??= `${request.tool} got no answer in 60 minutes`
        else this.withdrawn ??= request.tool
        return []
      }
      case 'background_tasks':
        if (event.tasks.length < this.tasks) this.taskEnded = true
        this.tasks = event.tasks.length
        return []
      case 'queue':
        this.queued = event.items.length
        return []
      case 'prompt':
        // The run's own message went before the run observed its Session: this one is a person's.
        this.needs ??= WROTE
        return this.end({ kind: 'done' })
      case 'result': {
        if (event.interrupted) this.needs ??= INTERRUPTED
        this.refused(event.isError, event.interrupted, event.error ?? event.text)
        this.limitsFresh = false
        const outcome: RunOutcome = event.isError ? { kind: 'error', reason: wordsOf(event.error, 'The turn ended with an error') } : { kind: 'done' }
        // A run that needs a person ends now: the Session goes to them with its tasks.
        if ((this.tasks === 0 && !this.taskEnded) || this.needsPerson(outcome) || this.queued > 0) return this.end(outcome)
        this.kept = outcome
        return []
      }
      case 'state':
        // `busy` after a request is no new turn: a turn ends with `idle`, also with a background Subagent's request open.
        if (event.state === 'busy' && !this.asking) {
          this.taskEnded = false
          this.kept = null
          this.limitsFresh = false
        }
        this.asking = event.state === 'needs_permission'
        if (event.state === 'error' || event.state === 'closed') this.refused(true, false, event.error)
        if (event.state === 'error') return this.end({ kind: 'error', reason: wordsOf(event.error, 'The Session stopped with an error') })
        if (event.state !== 'closed') return []
        // Nobody can go on in a closed Session, whatever its queue holds.
        this.queued = 0
        return this.end({ kind: 'error', reason: 'The Session closed before its turn ended' })
      default:
        return []
    }
  }

  /** A turn, or its Session, ended: needs a person when the Limits refused it. */
  private refused(isError: boolean, interrupted: boolean, message: string | null): void {
    const hit = refusalOf({ isError, interrupted, message }, this.limits, this.limitsFresh)
    if (hit !== null && hit.rateLimited !== true) this.needs ??= 'the Limits ran out'
  }

  private need(reason: string): RunSignal[] {
    if (this.needs !== null) return []
    this.needs = reason
    return [{ kind: 'needs-you', reason }]
  }

  /** Whether a run that ends with `outcome` needs a person; a failure is told as it is, not by a request it left or withdrew. */
  private needsPerson(outcome: RunOutcome): boolean {
    if (this.withdrawn !== null && outcome.kind !== 'error') this.needs ??= `${this.withdrawn} stopped waiting before you answered`
    // Still in park as the run ends: the Session withdraws it now, or its Subagent goes on waiting there (worfy-polish
    // ticket 408; Codex lists no tasks, so the run cannot tell which). The words hold for both.
    const [open] = this.parked.values()
    if (this.ended && open !== undefined && outcome.kind !== 'error') this.needs ??= `${open.tool} waited for your answer when the run ended`
    return this.needs !== null
  }

  private end(outcome: RunOutcome): RunSignal[] {
    this.ended = true
    // A message still in the queue would close with the Session; the failure it waits behind stays in the history.
    if (!this.needsPerson(outcome) && this.queued > 0) this.needs = outcome.kind === 'error' ? `${WROTE}, and its turn failed: ${outcome.reason}` : WROTE
    return [{ kind: 'end', outcome: this.needs === null ? outcome : { kind: 'needs-you', reason: this.needs } }]
  }
}

// --- Attention items and notifications -------------------------------------------------------------------------------

/** What a Schedule tells the person of: an outcome of a run, a long Missed, a pause after three failures (the scheduler's). */
export type RunNotice = RunOutcome | { kind: 'missed-long'; count: number } | { kind: 'paused-after-failures' }

/**
 * The spec's table of failures (ADR-0118, item 9; confirmed by the owner 2026-12-03): which notice is an Attention item,
 * and which a notification. No notification on Missed, a Skipped for the Limits or a run under way, and a Done without
 * review drafts: `drafts`, those the run leaves in Review mode, are what a person does next (worfy-polish ticket 372).
 */
export function noticeOf(notice: RunNotice, drafts = 0): { item: ScheduleItemKind | null; notify: boolean } {
  switch (notice.kind) {
    case 'done':
      return { item: null, notify: drafts > 0 }
    case 'missed':
      return { item: null, notify: false }
    case 'needs-you':
      return { item: 'needs-you', notify: true }
    case 'error':
    case 'timed-out':
    case 'interrupted':
      return { item: null, notify: true }
    case 'missed-long':
      return { item: 'missed', notify: false }
    case 'paused-after-failures':
      return { item: 'paused-after-failures', notify: true }
    case 'skipped':
      switch (notice.reason) {
        case 'Project not found':
          return { item: 'project-not-found', notify: true }
        case 'model not available':
          return { item: 'model-not-available', notify: true }
        case 'consent lost':
          return { item: 'needs-accept', notify: true }
        case 'Limits':
        case 'previous run still in progress':
        case 'Project is paused':
          return { item: null, notify: false }
      }
  }
}

/** The words of a notice: the Project by its name, never the prompt. */
function noticeText(notice: RunNotice, project: string): string {
  switch (notice.kind) {
    case 'done':
      return `Done in ${project}`
    case 'needs-you':
      return `Needs you in ${project}: ${notice.reason}`
    case 'error':
      return `Failed in ${project}: ${notice.reason}`
    case 'timed-out':
      return `Timed out after 2 hours in ${project}`
    case 'interrupted':
      return `Interrupted in ${project}: worfy restarted during the run and did not continue it`
    case 'missed':
    case 'missed-long':
      return `Missed ${notice.count} ${notice.count === 1 ? 'run' : 'runs'} in ${project}`
    case 'paused-after-failures':
      return `Paused in ${project} after 3 failed runs`
    case 'skipped':
      switch (notice.reason) {
        case 'Project not found':
          return 'Skipped: Project not found. The schedule is paused.'
        case 'model not available':
          return `Skipped in ${project}: the model is not available`
        case 'consent lost':
          return `Skipped in ${project}: consent lost. The schedule needs a new Accept.`
        case 'Limits':
          return `Skipped in ${project}: Limits`
        case 'previous run still in progress':
          return `Skipped in ${project}: previous run still in progress`
        case 'Project is paused':
          return `Skipped in ${project}: Project is paused`
      }
  }
}

/** The review drafts a run leaves in Review mode: those it finished, then those it did not. */
const draftsLeft = (reviews: readonly RunReview[] | undefined): RunReview[] => (['done', 'stopped'] as const).flatMap((wanted) => (reviews ?? []).filter(({ state }) => state === wanted))

/** The words of them after the notice of the run; nothing without any. */
const draftsText = (drafts: number): string => (drafts === 0 ? '' : `. ${drafts} review ${drafts === 1 ? 'draft waits' : 'drafts wait'} for you in Review mode`)

/** An Attention item a Schedule raises (scheduleAttention). */
export interface ScheduleItem {
  scheduleId: string
  name: string
  /** null: the Machine's, for a Schedule whose Project is gone. */
  projectId: string | null
  kind: ScheduleItemKind
  text: string
  revision: string
  /** The run that needs a person (worfy-polish 344); absent for an item about the Schedule itself. */
  run?: string
}

// --- The run ---------------------------------------------------------------------------------------------------------

/** A Project of this Machine as a run needs it. */
export interface RunProject {
  name: string
  root: string
}

/** What a run starts its Session with (NodeSessions.startScheduled, without the events). */
export type RunSessionStart = Omit<ScheduledStart, 'events'> & { projectId: string }

/** The run's Session, as the run drives it. */
export interface RunSession {
  readonly nodeId: string
  /** The Session's id now: the Vendor may rename it. */
  sessionId(): string
  /** Gets each event of the Session from now on, with the id it comes under; answers the function that stops it. */
  observe(listener: (sessionId: string, event: AgentEvent) => void): () => void
  /** The queue of the Session as it is now; absent: empty. */
  queued?(): QueueSnapshot
  /** Whether a turn may start with the end of a background task (Session.reportTurn); absent: it may. */
  reportTurn?(): boolean
  /**
   * Gives the live Session to a person: attended from now on, in the Node's own picks. What waits in its queue as this is
   * called, or is written meanwhile, goes only after that, so no message of theirs starts an unattended turn: it is held in the queue, where
   * the record of live Sessions keeps it over a quit (live-sessions.ts). An agent that refuses, or does not answer in
   * GIVE_BACK_WAIT_MS, leaves it there, held for "Send queued"; a later answer changes no queue. So does a person's
   * Interrupt meanwhile (worfy-polish ticket 478).
   */
  giveBack(): Promise<void>
  /** The Vendor account the Session runs under (Session.account, worfy-accounts ticket 06); absent or null: none recorded. */
  readonly account?: SessionAccount | null
  /** Ends the Session's process and waits for it to exit; its Node stays, for Resume. */
  close(): Promise<void>
  interrupt(): Promise<void>
}

/** Continues the Session of a run a restart cut off, with the run's launch (canvasRunResume); rejects when it cannot. */
export type RunResume = (launch: SessionLaunch) => Promise<RunSession>

export interface ScheduledRunDeps {
  store: Pick<ScheduleStore, 'get' | 'history' | 'putRun' | 'pause' | 'dropConsent'>
  /** The Project of this Machine; null when it is not in worfy's list. */
  project(projectId: string): RunProject | null
  /** The exact model a run of `schedule` gets now (its alias resolved where the Vendor tells); null: not offered. */
  model(schedule: Schedule): Promise<string | null>
  /** Whether the consent holds for `schedule` run on `model` (store.ts, consentHolds). */
  consentHolds(schedule: Schedule, model: string): boolean
  mayStart(schedule: Schedule): MayStart
  worktrees: RunWorktrees
  /**
   * What `worktree.base` of the Profile says for the Project of one repository at `root` (readBaseBranch); null when it names
   * no branch, or there is no Profile. Rejects when the Profile could not be read. Absent: null.
   */
  baseBranch?(root: string): Promise<string | null>
  /** The worktrees of a run in a Project over several repositories (repositories.ts). Without it such a Project is not found. */
  several?: SeveralWorktrees
  /**
   * Why the worktree of a run that was over as worfy went stays at the start after: the process of its Session runs still
   * (waited for, and stopped, as for a run that goes on), or a Session works in it. Null when nobody is in it (worktreeInUse).
   * `schedule` has the Project and the Vendor of the run (scheduleOfRun).
   */
  worktreeInUse(schedule: Schedule, line: ScheduledRun): Promise<string | null>
  /**
   * Whether a live Session of this worfy works in the folder: one a person forked from the run's has the run's folder, and
   * the worktree stays under it (worfy-polish ticket 446).
   */
  sessionLiveIn(path: string): boolean
  /** Removes the folder for temporary files of a run that ends without a policy of its own (removeScheduleTemp). */
  removeTemp(run: string): Promise<void>
  /**
   * Opens the policy's side of the run (openScheduleApproval); rejects when it cannot. `repositories`: those of a run
   * over several, whose folder `worktree` then is. `baseBranch`: the branch of the Profile the run started from.
   */
  approval(open: { projectId: string; root: string; worktree: string; run: string; baseBranch?: string; repositories?: { repository: string; worktree: string }[] }): Promise<ScheduleApproval>
  /** The private skills of the Project at `root` (projectSkills); asked for a run on Claude Code alone. Never rejects. Absent: none. */
  skills?(root: string): Promise<ProjectSkills>
  startSession(start: RunSessionStart): Promise<RunSession>
  /**
   * The review drafts of a run on Claude Code (RunReviews, worfy-polish ticket 372); `known`: those of the line of a run a
   * restart cut off. Absent: a run starts none.
   */
  reviews?(run: ReviewingRun, known: readonly RunReview[]): RunReviews
  attention: {
    raise(item: ScheduleItem): void
    /** Run `run` waits for a person no more: its own open items close, no other. */
    resolve(scheduleId: string, projectId: string, run: string): void
  }
  notify(note: ScheduleRunNote): void
  /** What persons wrote in the Sessions of runs before this start (run-queue.ts); absent: nothing. */
  queues?: Pick<RunQueues, 'waits' | 'hold'>
  now(): number
  /**
   * Whether worfy quits (SessionRegistry.isDeparting): a Session that closes or fails now is closed by the quit, and
   * its run stays cut off for the start after (ADR-0108). Without it, never.
   */
  departing?(): boolean
  /** How long a run waits, after its last background task ended, for the turn that starts (default TASKS_GRACE_MS). */
  tasksGraceMs?: number
  log?(message: string, error?: unknown): void
}

/** A run that started (or did not): its line now, and the line it ends with. */
export interface RunStarted {
  line: ScheduledRun
  ended: Promise<ScheduledRun>
}

/**
 * The launch of a run's Session: unattended, with the run's policy, its push answer (judgePush, which the Claude
 * driver's hook asks), WORFY_SCHEDULED_RUN in every Auto-approval mode, Off too, and the folder of the Project's private
 * skills, null for none. `reviews`: its way to start review drafts, and its id, which bin/pr-review-draft knows them by.
 */
export function scheduleLaunch(approval: ScheduleApproval, privateSkills: string | null = null, reviews: { run: string; start: ReviewStarter } | null = null): SessionLaunch {
  const { launch } = approval
  return {
    unattended: true,
    ...(privateSkills === null ? {} : { privateSkills }),
    ...(reviews === null ? {} : { startReview: reviews.start }),
    approval: {
      mode: () => launch.mode(),
      environment: () => ({ ...launch.environment(), [SCHEDULED_RUN_VARIABLE]: '1', ...(reviews === null ? {} : { [SCHEDULED_RUN_ID_VARIABLE]: reviews.run }) }),
      judge: (request, at) => launch.judge(request, at),
      parks: () => launch.parks?.() ?? true,
      judgePush: (request, at) => approval.judgePush(request, at),
    },
  }
}

/** The line of a run that is over, while what it leaves is put away. */
type ClosingRun = ScheduledRun & Required<Pick<ScheduledRun, 'closing'>>

/** One run under way. */
interface Running {
  schedule: Schedule
  project: RunProject | null
  line: ScheduledRun
  /** null: a run over several repositories, whose worktrees its line lists. */
  made: Pick<MadeWorktree, 'path' | 'branch' | 'base'> | null
  approval: ScheduleApproval | null
  session: RunSession
  /** The review drafts it starts; null for a run that starts none (Codex). */
  reviews: RunReviews | null
  watch: RunWatch
  /** Every id the Session had: each is unmarked at the end. */
  ids: Set<string>
  /** How many items the run raised since it is watched: with the time, the revision of the next. */
  raised: number
  finishing: boolean
  /** While the run is timed out (timeOut): called when its interrupted turn ends; null before. */
  timingOut: (() => void) | null
  /** While the turn after the last background task is due (RunWatch.turnDue): the end of the wait for it. */
  grace: ReturnType<typeof setTimeout> | null
  /** Whether that turn is due only since the quit ended the last tasks (Session.close does): they were work under way. */
  tasksKilled: boolean
  /** Whether the Session closed: no event of it comes any more. */
  sessionClosed: boolean
  /** When the line was last written with the time of the Session's last event. */
  touchedAt: number
  unobserve: () => void
  done: (line: ScheduledRun) => void
}

/**
 * The worktrees of a run over several repositories for its policy, by its line: null for any other run, and while one of
 * them is not on the line any more.
 */
function severalOf(line: ScheduledRun): { repository: string; worktree: string }[] | null {
  const kept = line.repositories?.flatMap(({ repository, worktree }) => (worktree === null ? [] : [{ repository, worktree }]))
  return kept === undefined || kept.length !== line.repositories?.length ? null : kept
}

/** The ends of runs of one Schedule that wait for the disk, by the run: the line, and the word to the person that follows it. */
interface UnwrittenEnds {
  /** `tell`: null when the person was told already, as no line of the run is on the disk. */
  lines: Map<string, { line: ScheduledRun; tell: (() => void) | null }>
  pause: number
  /** Why the last write failed (causeOf): the log has it. */
  cause: string
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What the launch of a run's Session takes of its review drafts. */
const launchedReviews = ({ id }: ScheduledRun, reviews: RunReviews | null): { run: string; start: ReviewStarter } | null => (reviews === null ? null : { run: id, start: reviews.start })

/** `line` with the review drafts of its run; without the field when it has none. */
function withReviews(line: ScheduledRun, reviews: readonly RunReview[]): ScheduledRun {
  const next = { ...line, reviews: [...reviews] }
  if (reviews.length === 0) delete (next as ScheduledRun).reviews
  return next
}

/** The scheduled runs of this Machine: at most one of each Schedule at a time. */
export class ScheduledRuns {
  /** The Schedules with a run under way, from the first check to the end. */
  private readonly busy = new Set<string>()
  private readonly runs = new Map<string, Running>()
  /** By Schedule: the ends that could not be written yet (settle). */
  private readonly unwritten = new Map<string, UnwrittenEnds>()

  constructor(private readonly deps: ScheduledRunDeps) {}

  /** Whether a run of the Schedule is under way. */
  running(scheduleId: string): boolean {
    return this.busy.has(scheduleId)
  }

  /**
   * Runs the Schedule for the date `plannedAt` (of a Run now: the click): its line is written as it starts, or as the
   * date is skipped. Resolves once the Session started, or the run ended before it could; `ended` with the last line.
   * `lineId`: the id of that line, when the caller may have written one for the date already; the run's takes its place.
   */
  async start(scheduleId: string, kind: ScheduledRun['kind'], plannedAt: number, lineId: string = randomUUID()): Promise<RunStarted> {
    const schedule = this.deps.store.get(scheduleId)
    const line: ScheduledRun = { id: lineId, plannedAt, kind, startedAt: null, endedAt: null, outcome: null, projectId: schedule.projectId, vendor: schedule.vendor, sessionId: null, nodeId: null, worktree: null, branch: null, pr: null }
    if (this.busy.has(scheduleId)) return this.skipped(schedule, null, line, { kind: 'skipped', reason: 'previous run still in progress' })
    this.busy.add(scheduleId)
    try {
      return await this.begin(schedule, line)
    } catch (error) {
      // A failure of worfy's own (the store, the deps): Error, and the Schedule is free again.
      return this.endedBeforeSession(schedule, this.deps.project(schedule.projectId), line, `The run could not start: ${messageOf(error)}`)
    } finally {
      // No Session to watch — skipped, or ended before one: the Schedule is free again.
      if (!this.runs.has(scheduleId)) this.busy.delete(scheduleId)
    }
  }

  /**
   * The run of the Schedule went past its 2 hours (the scheduler's call, ticket 05): its turn is interrupted, and the run
   * ends Timed out once the turn ends or `graceMs` passed, whichever is first — then the Session is stopped. Whatever end
   * the Session reaches meanwhile is Timed out too. The interrupt is not awaited (as Session.interruptTurn): the agent of
   * a run that reaches 2 hours may hang, and its interrupt then never answers.
   */
  async timeOut(scheduleId: string, graceMs = 0): Promise<void> {
    const run = this.runs.get(scheduleId)
    if (run === undefined || run.finishing || run.timingOut !== null) return
    this.stopGrace(run)
    let timer: ReturnType<typeof setTimeout> | undefined
    const turnEnded = new Promise<void>((done) => {
      run.timingOut = done
      timer = setTimeout(done, graceMs)
    })
    void run.session.interrupt().catch((error: unknown) => this.log(`[schedules] ${scheduleId}: the interrupt failed`, error))
    await turnEnded
    clearTimeout(timer)
    await this.finish(run, { kind: 'timed-out' })
  }

  /**
   * A line a restart of worfy cut off (no outcome). One whose run was over already, and only closed (`closing`), gets that
   * outcome: once nobody works in its worktree, what is left is put away; else the worktree stays. Nothing is continued.
   *
   * For any other, `resume` continues the run's Session by ADR-0108 with the launch it is given (canvasRunResume): the run
   * opens its policy again for the same worktree and run, and the Session goes on unattended with it — the push hook and WORFY_SCHEDULED_RUN with it — and is watched to its end. Never continued
   * any other way: without `resume` (the scheduler's checks said no: ADR-0108's, the 2 hours, a paused Project),
   * without the worktree on the line (of several, each) or the Project, with a policy that cannot be opened again or a
   * continuation that fails, the run ends Interrupted, with a notification, and its worktree stays as it is. A continuation is counted on
   * the line, for the cap of ADR-0108. Resolves once the Session goes on, or the run ended; `ended` with the last line.
   */
  async afterRestart(scheduleId: string, line: ScheduledRun, resume: RunResume | null): Promise<RunStarted> {
    const ended = (last: ScheduledRun): RunStarted => ({ line: last, ended: Promise.resolve(last) })
    // The run goes on, or is put away, where it went and on its Vendor, whatever its Schedule has by now.
    const schedule = scheduleOfRun(this.deps.store.get(scheduleId), line)
    const project = this.deps.project(schedule.projectId)
    const made = line.repositories === undefined && line.worktree !== null && line.branch !== null && line.base !== undefined ? { path: line.worktree, branch: line.branch, base: line.base } : null
    if (line.closing !== undefined) {
      // Before the wait: a view that reads one of its drafts meanwhile must not find it left by nobody (PrReviewAgent.settled).
      const reviews = this.leftReviews(schedule, project, line)
      // What a person wrote waits for the Session, which goes on in the worktree.
      const written = line.nodeId !== null && this.deps.queues?.waits(schedule.projectId, line.nodeId) === true
      this.holdQueue(schedule, line)
      const free = line.closing.outcome.kind === 'needs-you' || line.worktree === null || (!written && (await this.nobodyIn(schedule, line)))
      return ended(await this.putAway(schedule, project, { ...line, closing: line.closing }, made, reviews, line.sessionId, { keep: !free }))
    }
    const several = severalOf(line)
    const cwd = several === null ? made?.path : line.worktree
    if (resume === null || project === null || cwd === undefined || cwd === null || this.busy.has(scheduleId)) return ended(await this.interrupted(schedule, project, line))
    this.busy.add(scheduleId)
    let approval: ScheduleApproval
    try {
      approval = await this.deps.approval({ projectId: schedule.projectId, root: project.root, worktree: cwd, run: line.id, ...(line.baseBranch === undefined ? {} : { baseBranch: line.baseBranch }), ...(several === null ? {} : { repositories: several }) })
    } catch (error) {
      this.log(`[schedules] ${schedule.id}: the policy of run ${line.id} could not be opened again`, error)
      this.busy.delete(scheduleId)
      return ended(await this.interrupted(schedule, project, line))
    }
    const skills = await this.skillsOf(schedule, project)
    let session: RunSession | null = null
    const reviews = this.reviewsOf(schedule, project, line, () => session?.sessionId() ?? line.sessionId ?? '')
    // Before the Session's first word: its next command may write a draft it had begun.
    await reviews?.takeUp()
    try {
      session = await resume(scheduleLaunch(approval, skills.folder, launchedReviews(line, reviews)))
    } catch (error) {
      this.log(`[schedules] ${schedule.id}: the Session of run ${line.id} was not continued`, error)
      await approval.close().catch((closing: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${line.id} did not close`, closing))
      this.busy.delete(scheduleId)
      return ended(await this.interrupted(schedule, project, line, reviews))
    }
    const now = this.deps.now()
    const continuedAt = [...(line.continuedAt ?? []).filter((at) => at > now - CONTINUED_WINDOW_MS), now]
    const current: ScheduledRun = { ...line, ...skills.missing, sessionId: session.sessionId(), nodeId: session.nodeId, lastEventAt: now, continuedAt, ...sessionAccountFields(session.account) }
    this.put(schedule, current)
    // The request it waited on went with the process that asked.
    this.closeItem(schedule, line.id)
    this.log(`[schedules] ${schedule.id}: run ${line.id} continued after a restart`)
    return { line: current, ended: this.watch(schedule, project, current, made, approval, session, reviews) }
  }

  /** Whether nobody works in the worktree of a run that was over as worfy went; not known, somebody may. */
  private async nobodyIn(schedule: Schedule, line: ScheduledRun): Promise<boolean> {
    const reason = await this.deps.worktreeInUse(schedule, line).catch((error: unknown) => `it could not be looked at: ${messageOf(error)}`)
    if (reason !== null) this.log(`[schedules] ${schedule.id}: the worktree of run ${line.id} stays: ${reason}`)
    return reason === null
  }

  /** A run a restart cut off and worfy did not continue: Interrupted, with a notification; nobody writes its review drafts any more. */
  private async interrupted(schedule: Schedule, project: RunProject | null, line: ScheduledRun, opened: RunReviews | null = null): Promise<ScheduledRun> {
    const reviews = opened ?? this.leftReviews(schedule, project, line)
    this.holdQueue(schedule, line)
    // The quit left it for the run to go on with.
    await this.deps.removeTemp(line.id).catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the folder for temporary files of run ${line.id} was not removed`, error))
    const ended: ScheduledRun = { ...(await this.endReviews(line, reviews, 'stopped')), endedAt: this.deps.now(), outcome: { kind: 'interrupted' } }
    this.closeItem(schedule, line.id)
    this.settle(schedule, ended, () => this.alert(schedule, project, { kind: 'interrupted' }, line.sessionId, ended.id, undefined, draftsLeft(ended.reviews)))
    return ended
  }

  /** The run of `line` does not go on: what a person wrote in its Session waits at the Session's Node. */
  private holdQueue(schedule: Schedule, { nodeId }: ScheduledRun): void {
    if (nodeId !== null) this.deps.queues?.hold(schedule.projectId, nodeId)
  }

  /**
   * The review drafts on a line a restart left; null when it has none. Without a Project there is no folder to look for them
   * in: a view that reads one marks it (PrReviewAgent.settled).
   */
  private leftReviews(schedule: Schedule, project: RunProject | null, line: ScheduledRun): RunReviews | null {
    return project === null || line.reviews === undefined ? null : this.reviewsOf(schedule, project, line, () => line.sessionId ?? '')
  }

  /** The review drafts of the run of `line`; null on Codex, whose Sessions get no server of a run, and without the part of worfy that keeps them. */
  private reviewsOf(schedule: Schedule, project: RunProject, line: ScheduledRun, sessionId: () => string): RunReviews | null {
    if (schedule.vendor !== 'claude' || this.deps.reviews === undefined) return null
    const changed = (reviews: readonly RunReview[]): void => {
      const run = this.runs.get(schedule.id)
      // Before the run is watched, or after its end: watch() and finish() put them on the line themselves.
      if (run === undefined || run.finishing || run.line.id !== line.id) return
      run.line = withReviews(run.line, reviews)
      this.put(schedule, run.line)
    }
    const earlier = (): RunReview[] => {
      let lines: ScheduledRun[]
      try {
        lines = this.deps.store.history(schedule.id)
      } catch (error) {
        // The Schedule was deleted while its run goes on, and its history with it: no run came before this one.
        this.log(`[schedules] ${schedule.id}: the earlier runs were not read`, error)
        return []
      }
      return lines.flatMap(({ id, reviews }) => (id === line.id ? [] : (reviews ?? [])))
    }
    return this.deps.reviews({ id: line.id, projectId: schedule.projectId, root: project.root, sessionId, earlier, changed }, line.reviews ?? [])
  }

  /** Ends the review drafts of the run of `line`; the line with how each of them ended. */
  private async endReviews(line: ScheduledRun, reviews: RunReviews | null, over: 'done' | 'stopped'): Promise<ScheduledRun> {
    if (reviews === null) return line
    const ended = await reviews.end(over).catch((error: unknown) => {
      this.log(`[schedules] the review drafts of run ${line.id} were not ended`, error)
      return reviews.list()
    })
    return withReviews(line, ended)
  }

  /** Tells the person of a notice the scheduler found (a long Missed, a pause after three failures). */
  tell(scheduleId: string, notice: Extract<RunNotice, { kind: 'missed-long' | 'paused-after-failures' }>, revision: string): void {
    const schedule = this.deps.store.get(scheduleId)
    this.alert(schedule, this.deps.project(schedule.projectId), notice, null, revision)
  }

  /** The checks, the worktree, the policy and the Session; the Schedule is busy. */
  private async begin(schedule: Schedule, line: ScheduledRun): Promise<RunStarted> {
    const project = this.deps.project(schedule.projectId)
    if (project === null) return this.projectGone(schedule, null, line)
    // One repository: the Project folder. Else those in it that its Profile names (worfy-polish 342).
    const one = await this.deps.worktrees.isRepository(project.root)
    const several = one ? null : await this.deps.several?.repositories(project.root)
    if (several === undefined) return this.projectGone(schedule, project, line, `${project.root} is not a git repository`)
    if (several?.ok === false) {
      if (several.gone) return this.projectGone(schedule, project, line, several.reason)
      return this.endedBeforeSession(schedule, project, line, `The repositories of the Project cannot take a run: ${several.reason}`)
    }
    const model = await this.deps.model(schedule).catch((error: unknown) => {
      this.log(`[schedules] ${schedule.id}: the models of ${schedule.vendor} could not be read`, error)
      return null
    })
    if (model === null) return this.skipped(schedule, project, line, { kind: 'skipped', reason: 'model not available' })
    if (!this.deps.consentHolds(schedule, model)) {
      // The alias leads to another model now: the consent is gone for good (Q4 of the spec).
      if (schedule.modelAlias !== null && model !== schedule.model) this.deps.store.dropConsent(schedule.id)
      return this.skipped(schedule, project, line, { kind: 'skipped', reason: 'consent lost' })
    }
    const limits = this.deps.mayStart(schedule)
    if (!limits.ok) return this.skipped(schedule, project, line, { kind: 'skipped', reason: 'Limits', detail: `${limits.window} window ${limits.share} % ≥ ${limits.threshold} %` })

    let current: ScheduledRun = { ...line, startedAt: this.deps.now() }
    this.put(schedule, current)
    let made: MadeWorktree | null = null
    let cwd: string
    try {
      if (several === null) {
        const profileBase = (await this.deps.baseBranch?.(project.root)) ?? null
        made = await this.deps.worktrees.make(project.root, schedule.slug, line.plannedAt, schedule.rule.timeZone, profileBase)
        cwd = made.path
        current = { ...current, worktree: made.path, branch: made.branch, base: made.base, ...(made.baseBranch === undefined ? {} : { baseBranch: made.baseBranch }), ...(made.offline ? { offline: true as const } : {}) }
      } else {
        const places = await this.makeSeveral(schedule, project, several.repositories, line.plannedAt)
        cwd = places.worktree
        current = { ...current, ...places, ...(places.repositories.some((each) => each.offline === true) ? { offline: true as const } : {}) }
      }
    } catch (error) {
      return this.endedBeforeSession(schedule, project, current, `The ${several === null ? 'worktree' : 'worktrees'} could not be made: ${messageOf(error)}`, error instanceof ServerFailed)
    }
    this.put(schedule, current)
    let approval: ScheduleApproval
    try {
      const repositories = severalOf(current)
      approval = await this.deps.approval({ projectId: schedule.projectId, root: project.root, worktree: cwd, run: line.id, ...(current.baseBranch === undefined ? {} : { baseBranch: current.baseBranch }), ...(repositories === null ? {} : { repositories }) })
    } catch (error) {
      const reason = `The approval policy could not be opened: ${messageOf(error)}`
      return this.endedBeforeSession(schedule, project, await this.cleanUp(project, this.closing(schedule, current, { kind: 'error', reason }), made), reason)
    }
    const skills = await this.skillsOf(schedule, project)
    current = { ...current, ...skills.missing }
    let session: RunSession | null = null
    const reviews = this.reviewsOf(schedule, project, line, () => session?.sessionId() ?? '')
    try {
      // The text as the Schedule holds it at the start, which the consent was checked on: never a window's copy.
      session = await this.deps.startSession({ projectId: schedule.projectId, cwd, vendor: schedule.vendor, model, launch: scheduleLaunch(approval, skills.folder, launchedReviews(line, reviews)), text: schedule.prompt })
    } catch (error) {
      const reason = `The Session could not start: ${messageOf(error)}`
      current = this.closing(schedule, current, { kind: 'error', reason })
      await this.endReviews(current, reviews, 'stopped')
      await approval.close().catch((closing: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${line.id} did not close`, closing))
      return this.endedBeforeSession(schedule, project, await this.cleanUp(project, current, made), reason)
    }
    // The account its Session runs under (worfy-accounts ticket 06), beside the Vendor of the Schedule.
    current = { ...current, sessionId: session.sessionId(), nodeId: session.nodeId, lastEventAt: this.deps.now(), ...sessionAccountFields(session.account) }
    this.put(schedule, current)
    this.log(`[schedules] ${schedule.id}: run ${line.id} started (${schedule.vendor})`)
    return { line: current, ended: this.watch(schedule, project, current, made, approval, session, reviews) }
  }

  /** The private skills the run's Session gets, and what its line says when they could not be read; none for Codex, which loads no such folder. */
  private async skillsOf(schedule: Schedule, project: RunProject): Promise<{ folder: string | null; missing: Pick<ScheduledRun, 'skillsMissing'> }> {
    if (schedule.vendor !== 'claude' || this.deps.skills === undefined) return { folder: null, missing: {} }
    const { folder, failed } = await this.deps.skills(project.root)
    if (failed === null) return { folder, missing: {} }
    this.log(`[schedules] ${schedule.id}: the run goes without the Project's private skills: ${failed}`)
    return { folder, missing: { skillsMissing: failed } }
  }

  /** The worktrees of a run over several repositories: under the names a run in one repository gets (repositories.ts). */
  private makeSeveral(schedule: Schedule, project: RunProject, repositories: Parameters<SeveralWorktrees['make']>[1], at: number): ReturnType<SeveralWorktrees['make']> {
    if (this.deps.several === undefined) throw new Error('worfy has no part for several repositories')
    const { timeZone } = schedule.rule
    const name = { path: runWorktreePath(project.root, schedule.slug, at, timeZone), branch: runBranch(schedule.slug, at, timeZone) }
    return this.deps.several.make(project.root, repositories, name, schedule.vendor as VendorId)
  }

  /** Follows the Session to the end of the run. */
  private watch(schedule: Schedule, project: RunProject | null, line: ScheduledRun, made: Running['made'], approval: ScheduleApproval | null, session: RunSession, reviews: RunReviews | null): Promise<ScheduledRun> {
    return new Promise<ScheduledRun>((done) => {
      const id = session.sessionId()
      const run: Running = {
        schedule,
        project,
        line,
        made,
        approval,
        session,
        reviews,
        watch: new RunWatch(vendorLabel(schedule.vendor as VendorId), () => this.deps.now()),
        ids: new Set([id]),
        raised: 0,
        finishing: false,
        timingOut: null,
        grace: null,
        tasksKilled: false,
        sessionClosed: false,
        touchedAt: line.lastEventAt ?? this.deps.now(),
        unobserve: () => undefined,
        done,
      }
      this.runs.set(schedule.id, run)
      markRunSession(id)
      // What changed before the run was watched: a fast agent, while the Session was still being opened, or takeUp.
      if (reviews !== null && (reviews.list().length > 0 || line.reviews !== undefined)) {
        run.line = withReviews(line, reviews.list())
        this.put(schedule, run.line)
      }
      run.unobserve = session.observe((sessionId, event) => this.event(run, sessionId, event))
      // The queue it had before the restart came back as it started, before the run watched it.
      const queue = session.queued?.()
      if (queue !== undefined && queue.items.length > 0) this.event(run, id, { type: 'queue', ...queue })
    })
  }

  private event(run: Running, sessionId: string, event: AgentEvent): void {
    if (event.type === 'state' && (event.state === 'closed' || event.state === 'error') && this.deps.departing?.() === true) {
      void this.cutOff(run)
      return
    }
    // The quit interrupts the turns before it closes the Sessions: no person did, and the close cuts the run off.
    if (event.type === 'result' && event.interrupted && this.deps.departing?.() === true) return
    if (event.type === 'state' && event.state === 'closed') run.sessionClosed = true
    // The record of the start after: the id the Vendor gave at once, the time of the last event at most once in TOUCH_MS.
    const now = this.deps.now()
    run.line = { ...run.line, lastEventAt: now }
    if (event.type === 'renamed') {
      renameRunSession(event.from, sessionId)
      run.ids.add(sessionId)
      run.line = { ...run.line, sessionId }
    }
    if (event.type === 'renamed' || now - run.touchedAt >= TOUCH_MS) {
      run.touchedAt = now
      this.put(run.schedule, run.line)
    }
    if (run.timingOut !== null) {
      // Timed out: the end of the turn, or any other end, only ends the wait; the outcome is Timed out.
      if (event.type === 'result' || run.watch.take(event).some((signal) => signal.kind === 'end')) run.timingOut()
      return
    }
    this.follow(run, sessionId, run.watch.take(event))
    if (!run.watch.turnDue) run.tasksKilled = false
    else if (event.type === 'background_tasks' && this.deps.departing?.() === true) run.tasksKilled = true
    if (!run.watch.turnDue) return this.stopGrace(run)
    // Not at once with no turn to wait for either: the end of a process follows the end of its tasks, and says more of the run.
    const grace = run.session.reportTurn?.() === false ? 0 : (this.deps.tasksGraceMs ?? TASKS_GRACE_MS)
    run.grace ??= setTimeout(() => this.follow(run, run.session.sessionId(), run.watch.noTurnCame()), grace)
  }

  private follow(run: Running, sessionId: string, signals: readonly RunSignal[]): void {
    for (const signal of signals) {
      if (signal.kind === 'needs-you') this.alert(run.schedule, run.project, { kind: 'needs-you', reason: signal.reason }, sessionId, `${run.line.id}:${this.deps.now()}:${++run.raised}`, run.line.id)
      else if (signal.kind === 'answered') this.closeItem(run.schedule, run.line.id)
      else void this.finish(run, signal.outcome)
    }
  }

  private stopGrace(run: Running): void {
    if (run.grace !== null) clearTimeout(run.grace)
    run.grace = null
  }

  /**
   * Ends the run: how it ended goes on its line at once, then the policy closes, the Session goes to a person or closes,
   * and the rest is put away (putAway). The folder for temporary files of a Session that goes to a person stays until that
   * Session is over (worfy-polish ticket 446).
   */
  private async finish(run: Running, outcome: RunOutcome): Promise<void> {
    if (run.finishing) return
    run.finishing = true
    run.unobserve()
    this.stopGrace(run)
    // No review starts past this moment, however long the Session takes to close or a person goes on in it.
    run.reviews?.seal()
    const { schedule, session } = run
    // Before anything is awaited: worfy may be gone before the Session has closed.
    const line = this.closing(schedule, run.line, outcome)
    let given: Promise<void> | null = null
    if (outcome.kind === 'needs-you') {
      // A person goes on in the Session and its worktree: it is no scheduled run any more. Asked for before anything is
      // awaited: at the end of a turn the Session sends the next message of its queue right after this event.
      giveRunSession(...run.ids)
      given = session.giveBack().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the Session of run ${run.line.id} was not given back`, error))
    }
    // A person goes on in the Session: its process has the run's folder for its TMPDIR until it exits (worfy-polish 446).
    const over = outcome.kind === 'needs-you' && !run.sessionClosed ? this.sessionOver(session) : undefined
    const closed = run.approval?.close(over).catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${line.id} did not close`, error))
    if (over === undefined) await closed
    unmarkRunSession(...run.ids)
    if (given === null) await session.close().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the Session of run ${line.id} did not close`, error))
    else if (!(await within(given, GIVE_BACK_WAIT_MS))) this.log(`[schedules] ${schedule.id}: the Session of run ${line.id} did not answer the give-back: the run ends without it`)
    // After the Session closed: the last command of its agent is in the drafts by then.
    const last = await this.putAway(schedule, run.project, line, run.made, run.reviews, session.sessionId(), { asked: run.raised > 0 })
    this.runs.delete(schedule.id)
    this.busy.delete(schedule.id)
    run.done(last)
  }

  /** Resolves once `session`, live now, closed and its process exited. */
  private sessionOver(session: RunSession): Promise<void> {
    return new Promise((over) => {
      const unobserve = session.observe((_id, event) => {
        if (event.type !== 'state' || event.state !== 'closed') return
        unobserve()
        // Closed already: this waits for the exit.
        void session.close().then(over, () => over())
      })
    })
  }

  /** The line of a run that ended with `outcome`, while what it leaves is put away: written at once. */
  private closing(schedule: Schedule, line: ScheduledRun, outcome: RunOutcome): ClosingRun {
    const closing: ClosingRun = { ...line, closing: { at: this.deps.now(), outcome } }
    this.put(schedule, closing)
    return closing
  }

  /**
   * What a run whose Session closed, or is a person's, leaves: a clean worktree goes, its review drafts end, and the same
   * line gets the outcome; then the person is told. `asked`: whether an Attention item of the run may be open; `keep`: the
   * worktree stays, clean or not. Never rejects.
   */
  private async putAway(schedule: Schedule, project: RunProject | null, line: ClosingRun, made: Running['made'], reviews: RunReviews | null, sessionId: string | null, { asked = true, keep = false }: { asked?: boolean; keep?: boolean } = {}): Promise<ScheduledRun> {
    const { at, outcome } = line.closing
    let last: ScheduledRun = line
    if (outcome.kind !== 'needs-you' && project !== null && !keep) {
      last = await this.cleanUp(project, line, made)
      // At once: a crash while the drafts end leaves no line that names a worktree which is gone.
      if (last !== line) this.put(schedule, last)
    }
    last = { ...(await this.endReviews(last, reviews, outcome.kind === 'done' ? 'done' : 'stopped')), endedAt: at, outcome }
    delete last.closing
    // Ended Needs you, it waits for a person still: its item stays, and says so.
    if (asked && outcome.kind !== 'needs-you') this.closeItem(schedule, last.id)
    const { id, reviews: left } = last
    this.settle(schedule, last, () => this.alert(schedule, project, outcome, sessionId, id, id, draftsLeft(left)))
    this.log(`[schedules] ${schedule.id}: run ${last.id} ended: ${outcome.kind}`)
    return last
  }

  /**
   * worfy quits under the run (ADR-0108): no outcome, no notice — the line stays cut off, with the time of the Session's
   * last event, for the start after to decide on (ScheduleScheduler.start). The policy closes; the Session stays a
   * run's, so that the record of live Sessions never takes it for a person's; its worktree and its folder for temporary
   * files stay, for the run to go on with. A run past its 2 hours,
   * whose turn was being interrupted (timeOut), is over: its line says Timed out for the start after to end (closing). So is
   * one whose last turn and last task had ended, and which only waited for a turn that task might start (RunWatch.turnDue).
   */
  private async cutOff(run: Running): Promise<void> {
    if (run.finishing) return
    run.finishing = true
    run.unobserve()
    this.stopGrace(run)
    // Its drafts stay as they are: the start after goes on with them, or ends them (afterRestart).
    run.reviews?.seal()
    const { schedule } = run
    const [end] = run.tasksKilled ? [] : run.watch.noTurnCame()
    const outcome: RunOutcome | null = run.timingOut !== null ? { kind: 'timed-out' } : end?.kind === 'end' ? end.outcome : null
    const line = outcome === null ? run.line : this.closing(schedule, run.line, outcome)
    await run.approval?.close(outcome === null ? 'keep' : undefined).catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${line.id} did not close`, error))
    this.put(schedule, line)
    this.log(`[schedules] ${schedule.id}: run ${line.id} cut off by the quit`)
    this.runs.delete(schedule.id)
    this.busy.delete(schedule.id)
  }

  /**
   * Removes the worktree of `line` when it is clean, of several each that is; the line without it then. A failure keeps it,
   * and so does a live Session in any folder of the run: the person removes it later by Remove worktree of the history.
   */
  private async cleanUp(project: RunProject, line: ScheduledRun, made: Running['made']): Promise<ScheduledRun> {
    const { repositories } = line
    if (foldersOf(line).some((folder) => this.deps.sessionLiveIn(folder))) {
      this.log(`[schedules] the worktree of run ${line.id} stays: a Session works in it`)
      return line
    }
    try {
      if (repositories !== undefined) return { ...line, ...(await this.deps.several?.removeIfClean(project.root, { ...line, repositories })) }
      if (made === null) return line
      const removed = await this.deps.worktrees.removeIfClean(project.root, made)
      return removed === false ? line : { ...line, ...namedAfter(removed) }
    } catch (error) {
      this.log(`[schedules] what run ${line.id} left was not cleaned up`, error)
      return line
    }
  }

  /** The run ended with an Error before any Session: no Session to open, the Schedule is free. `server`: the server of origin failed. */
  private endedBeforeSession(schedule: Schedule, project: RunProject | null, line: ScheduledRun, reason: string, server = false): RunStarted {
    const ended: ScheduledRun = { ...line, startedAt: line.startedAt ?? this.deps.now(), endedAt: line.closing?.at ?? this.deps.now(), outcome: { kind: 'error', reason, ...(server ? { server: true as const } : {}) } }
    delete ended.closing
    this.settle(schedule, ended, () => this.alert(schedule, project, { kind: 'error', reason }, null, ended.id))
    this.log(`[schedules] ${schedule.id}: run ${ended.id} failed to start`)
    this.busy.delete(schedule.id)
    return { line: ended, ended: Promise.resolve(ended) }
  }

  /** The Project is gone, or is no repository: the Schedule pauses until a person resumes it. */
  private projectGone(schedule: Schedule, project: RunProject | null, line: ScheduledRun, detail?: string): RunStarted {
    try {
      this.deps.store.pause(schedule.id, { kind: 'project' })
    } catch (error) {
      this.log(`[schedules] ${schedule.id}: could not pause`, error)
    }
    return this.skipped(schedule, project, line, { kind: 'skipped', reason: 'Project not found', ...(detail === undefined ? {} : { detail }) })
  }

  /** A date without a run: its line, and the notice by the table. */
  private skipped(schedule: Schedule, project: RunProject | null, line: ScheduledRun, outcome: Extract<RunOutcome, { kind: 'skipped' }>): RunStarted {
    const ended: ScheduledRun = { ...line, endedAt: this.deps.now(), outcome }
    this.put(schedule, ended)
    this.alert(schedule, project, outcome, null, ended.id)
    this.log(`[schedules] ${schedule.id}: run ${ended.id} skipped: ${outcome.reason}`)
    return { line: ended, ended: Promise.resolve(ended) }
  }

  /** Run `run` waits for no answer any more: its own Attention item closes, no other run's. */
  private closeItem(schedule: Schedule, run: string): void {
    try {
      this.deps.attention.resolve(schedule.id, schedule.projectId, run)
    } catch (error) {
      this.log(`[schedules] ${schedule.id}: the Attention item of run ${run} was not closed`, error)
    }
  }

  /**
   * Writes the line; a Schedule deleted meanwhile keeps none. Answers null once it is written, else the cause of the
   * failure (causeOf), which is logged unless it is `known`.
   */
  private put(schedule: Pick<Schedule, 'id'>, line: ScheduledRun, known: string | null = null): string | null {
    try {
      this.deps.store.putRun(schedule.id, line)
      return null
    } catch (error) {
      const cause = causeOf(error)
      if (cause !== known) this.log(`[schedules] ${schedule.id}: the line of run ${line.id} was not written`, error)
      return cause
    }
  }

  /**
   * Writes the last line of a run, and tells the person of it (`tell`) once. A write that fails is tried again (writeAgain),
   * and the word waits for it while the disk holds the run unfinished: a start of worfy before that ends the line, and
   * tells of it, itself. Without such a line nobody else would, so the word goes now. Holds up nothing.
   */
  private settle(schedule: Schedule, line: ScheduledRun, tell: () => void): void {
    const cause = this.put(schedule, line)
    if (cause === null) return tell()
    const later = this.unfinishedOnDisk(schedule, line.id)
    const ends = this.unwritten.get(schedule.id) ?? this.waitForDisk(schedule, cause)
    ends.cause = cause
    ends.lines.set(line.id, { line, tell: later ? tell : null })
    // No more than the history holds: the next start ends the ones left out.
    const [oldest] = ends.lines.keys()
    if (ends.lines.size > SCHEDULE_HISTORY_MAX && oldest !== undefined) ends.lines.delete(oldest)
    if (!later) tell()
  }

  private waitForDisk(schedule: Schedule, cause: string): UnwrittenEnds {
    const ends: UnwrittenEnds = { lines: new Map(), pause: WRITE_RETRY_MS, cause }
    this.unwritten.set(schedule.id, ends)
    this.writeLater(schedule, ends)
    return ends
  }

  private writeLater(schedule: Schedule, ends: UnwrittenEnds): void {
    setTimeout(() => this.writeAgain(schedule, ends), ends.pause).unref()
  }

  /** Tries the ends of runs of `schedule` that wait for the disk again; what is left waits twice as long. */
  private writeAgain(schedule: Schedule, ends: UnwrittenEnds): void {
    const deleted = this.deleted(schedule)
    for (const [id, { line, tell }] of ends.lines) {
      const cause = deleted ? null : this.put(schedule, line, ends.cause)
      if (cause !== null) {
        ends.cause = cause
        continue
      }
      ends.lines.delete(id)
      if (!deleted) this.log(`[schedules] ${schedule.id}: the end of run ${id} is written now`)
      tell?.()
    }
    if (ends.lines.size === 0) {
      this.unwritten.delete(schedule.id)
      return
    }
    ends.pause = Math.min(2 * ends.pause, WRITE_RETRY_MAX_MS)
    this.writeLater(schedule, ends)
  }

  /**
   * worfy goes (will-quit): the ends that wait for the disk are tried once more, and no more after that. Nobody can be told
   * any more — the notifications and the attention core stopped before the scheduler — so a run the person was not told of
   * gets how it ended as `closing`: the next start ends it so, and tells of it. Interrupted is the start's to judge again.
   */
  recordUnwritten(): void {
    for (const [scheduleId, ends] of this.unwritten) {
      for (const { line, tell } of ends.lines.values()) {
        const { outcome, endedAt } = line
        if (outcome === null || outcome.kind === 'interrupted') continue
        const last = tell === null ? line : { ...line, endedAt: null, outcome: null, closing: { at: endedAt ?? this.deps.now(), outcome } }
        ends.cause = this.put({ id: scheduleId }, last, ends.cause) ?? ends.cause
      }
      ends.lines.clear()
    }
  }

  /** Whether the store has the Schedule no more; a list that cannot be read (an error of the file system, with its code) does not say so. */
  private deleted({ id }: Schedule): boolean {
    try {
      this.deps.store.get(id)
      return false
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === undefined
    }
  }

  /** Whether the history holds the run `id` without its outcome, as a start of worfy looks for it. */
  private unfinishedOnDisk({ id: scheduleId }: Schedule, id: string): boolean {
    try {
      return this.deps.store.history(scheduleId).some((line) => line.id === id && line.outcome === null)
    } catch {
      return false
    }
  }

  /**
   * The Attention item and the notification of a notice, by the table (noticeOf). `run`: the run whose item it is, the one
   * that closes it. `drafts`: the review drafts it leaves, counted in the one note of the run; a click on the note of a Done
   * leads to the first of them.
   */
  private alert(schedule: Schedule, project: RunProject | null, notice: RunNotice, sessionId: string | null, revision: string, run?: string, drafts: readonly RunReview[] = []): void {
    const { item, notify } = noticeOf(notice, drafts.length)
    const [first] = notice.kind === 'done' ? drafts : []
    const text = noticeText(notice, project?.name ?? 'its Project')
    try {
      if (item !== null) {
        this.deps.attention.raise({
          scheduleId: schedule.id,
          name: schedule.name,
          // Nowhere to keep it in a Project that is gone: the Machine's.
          projectId: item === 'project-not-found' ? null : schedule.projectId,
          kind: item,
          text: notice.kind === 'needs-you' ? `${schedule.name} needs you: ${notice.reason}` : `${schedule.name}: ${text}`,
          revision,
          ...(run === undefined ? {} : { run }),
        })
      }
      if (notify)
        this.deps.notify({
          title: schedule.name,
          body: `${text}${draftsText(drafts.length)}`,
          sessionId,
          ...(sessionId === null || project === null ? {} : { root: project.root }),
          ...(first === undefined ? {} : { review: { projectId: schedule.projectId, repo: first.repo, number: first.pr } }),
        })
    } catch (error) {
      this.log(`[schedules] ${schedule.id}: could not tell of ${notice.kind}`, error)
    }
  }

  private log(message: string, error?: unknown): void {
    if (this.deps.log !== undefined) this.deps.log(message, error)
    else if (error === undefined) console.info(message)
    else console.warn(message, error)
  }
}

/**
 * The Session of a run on the Project's Canvas (NodeSessions.startScheduled): its events go to the run's listeners, the
 * give-back is the Node's, and close waits for the agent's process to exit, so the worktree is no process's folder when
 * git removes it.
 */
export function canvasRunSessions(nodes: Pick<NodeSessions, 'startScheduled'>): ScheduledRunDeps['startSession'] {
  return (start) => {
    const { projectId, ...rest } = start
    return runSessionOf((events) => nodes.startScheduled(projectId, { ...rest, events }))
  }
}

/**
 * The Session of a run a restart cut off as continuity.ts's checks read a record (runRestartChecks): a Session Node in
 * a turn, cut off at the time of its last event (the run's start on a line of a build before that time was kept), with
 * the run's continuations within the hour. Null when the line cannot be continued: no Node, no worktree, no start, or a
 * Session its Vendor had not named yet.
 */
export function runRecord(line: ScheduledRun, vendor: VendorId): LiveSession | null {
  const { nodeId, sessionId, worktree, startedAt } = line
  if (nodeId === null || sessionId === null || sessionId.startsWith('pending-') || worktree === null || startedAt === null) return null
  return {
    nodeId,
    kind: 'session-node',
    vendor,
    vendorSessionId: sessionId,
    state: 'busy',
    queue: { items: [], held: false },
    runId: null,
    lastEventAt: line.lastEventAt ?? startedAt,
    continuedAt: line.continuedAt ?? [],
  }
}

/** What worktreeInUse asks of the machine. */
export interface WorktreeUse {
  /** Waits for every previous process of the Session of `record` and stops those worfy left (allPreviousGone of continuity.ts); why one runs still, null when none does. */
  previousGone(record: LiveSession): Promise<string | null>
  /** Whether a live Session works in the folder. */
  sessionLiveIn(path: string): boolean
}

/** Why the worktree of `line` stays (ScheduledRunDeps.worktreeInUse); null when nobody is in it. */
export async function worktreeInUse({ previousGone, sessionLiveIn }: WorktreeUse, vendor: VendorId, line: ScheduledRun): Promise<string | null> {
  // No Session: nobody was ever in it.
  if (line.sessionId !== null) {
    const record = runRecord(line, vendor)
    if (record === null) return 'its Session had no id yet, so its process is not known'
    const reason = await previousGone(record)
    if (reason !== null) return reason
  }
  // After the wait: a person may have opened the Session meanwhile.
  return foldersOf(line).some(sessionLiveIn) ? 'a Session works in it' : null
}

/** The folders of the worktrees `line` names. */
const foldersOf = (line: ScheduledRun): string[] => [line.worktree, ...(line.repositories ?? []).map(({ worktree }) => worktree)].flatMap((folder) => folder ?? [])

/** Where the Session of a run a restart cut off is, and the message it goes on with (continuity.ts, restartText). */
export interface RunResumed {
  projectId: string
  nodeId: string
  sessionId: string
  cwd: string
  vendor: VendorId
  text: string
}

/**
 * The continuation of a run's Session on its Node (NodeSessions.resumeScheduled), with the launch the run gives it, and
 * what a person wrote in it before the restart (`queues`). A Session that refuses that does not go on: the run ends, and
 * the message waits at the Node.
 */
export function canvasRunResume(nodes: Pick<NodeSessions, 'resumeScheduled'>, resumed: RunResumed, queues?: Pick<RunQueues, 'give'>): RunResume {
  const { projectId, ...rest } = resumed
  return (launch) =>
    runSessionOf((events) => {
      const started = nodes.resumeScheduled(projectId, { ...rest, launch, events })
      try {
        // In the step that sent worfy's message, whose turn runs from then on: a queue given to an idle Session would start an
        // unattended turn.
        queues?.give(projectId, rest.nodeId, started.session)
      } catch (error) {
        started.session.close()
        throw error
      }
      return started
    })
}

/**
 * A started Session of a run as the run drives it: its events go to the run's listeners. One that refused its message rejects
 * once its process is gone: the run then removes the worktree, which on Windows a process in it holds (worfy-polish 427).
 */
async function runSessionOf(start: (events: ScheduledStart['events']) => ReturnType<NodeSessions['startScheduled']>): Promise<RunSession> {
  const listeners = new Set<(sessionId: string, event: AgentEvent) => void>()
  let started: ReturnType<typeof start>
  try {
    started = start((sessionId, event) => {
      for (const listener of listeners) listener(sessionId, event)
    })
  } catch (error) {
    if (error instanceof ScheduledTurnRefused) await error.exited
    throw error
  }
  const { session } = started
  return {
    nodeId: started.nodeId,
    account: session.account,
    sessionId: () => session.id,
    queued: () => session.queued(),
    reportTurn: () => session.reportTurn,
    observe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    giveBack: async () => {
      const handedOver = session.startHandOver()
      const answer = (async () => started.giveBack())()
      // Refused, or an agent that hangs: the Session is unattended still, and the messages stay, held for "Send queued".
      handedOver(await within(answer, GIVE_BACK_WAIT_MS).catch(() => false))
      // An answer after the limit gives the Session back all the same; the queue is there already, once.
      await answer
    },
    close: async () => {
      session.close()
      await session.exited()
    },
    interrupt: async () => {
      await session.interrupt()
    },
  }
}

// --- The model, Remove worktree and the PR (worfy-polish 218) -------------------------------------------------------

/**
 * The model of a run (ScheduledRunDeps.model) over `listed`, the ids a live Session of a Vendor lists
 * (SessionRegistry.modelsOf): a Codex id `model/list` does not name, its hidden models counted, is null, «model not
 * available». Claude Code's
 * supportedModels() lists its aliases (opus, sonnet), not every id it runs, so a Claude Code id is taken as recorded
 * (worfy-schedules ticket 06), and so is an alias: no Vendor list names the id it leads to.
 */
export function vendorModel(listed: (vendor: VendorId) => Promise<readonly string[]>): ScheduledRunDeps['model'] {
  return async (schedule) => {
    if (schedule.vendor !== 'codex') return schedule.model
    const ids = await listed('codex')
    // shortcut: without a live Codex Session there is no list and the id runs as recorded, failing in its Session if
    // Codex dropped it; redo when worfy can read `model/list` without starting a Session.
    return ids.length === 0 || ids.includes(schedule.model) ? schedule.model : null
  }
}

/** What Remove worktree reads and writes. */
export interface KeptRunDeps {
  store: Pick<ScheduleStore, 'get' | 'history' | 'putRun'>
  project(projectId: string): RunProject | null
  worktrees: KeptWorktrees
  /** Whether a live Session works in the folder: a Needs you run a person goes on with. */
  sessionLiveIn(path: string): boolean
  /** Whether a message a person wrote to the run, or to its Session once it was theirs, waits at its Node since a restart (LiveSessions.messageWaits): Continue needs the folder. */
  messageWaits(projectId: string, nodeId: string): MessageWaits
  /** The file that says so, for the refusal while the system keeps worfy out of it. */
  waitsFile(projectId: string): string
}

/** Whether `path` is a folder a run makes: `<root>/.claude/worktrees/schedule-…`, directly in it. */
function isRunWorktree(root: string, path: string): boolean {
  const same = (each: string): string => (process.platform === 'win32' ? each.toLowerCase() : each)
  const folder = resolvePath(path)
  return same(dirname(folder)) === same(resolvePath(root, '.claude', 'worktrees')) && basename(folder).startsWith('schedule-')
}

/**
 * Remove worktree of a history line, after the person confirmed it (the spec's history line «worktree kept»; the
 * Amendment of ADR-0005): the worktree goes with its uncommitted changes, the branch only while it has no commit past
 * its base. Refused for a run under way, a line with no worktree kept, a folder outside `<root>/.claude/worktrees/
 * schedule-…` or a branch outside `schedule/`, a worktree a live Session still works in, and one whose Session a
 * message of the person waits for since a restart; a HEAD no branch holds is refused by KeptWorktrees.removeKept. Answers the line as written: without the
 * worktree, and without the branch when it went too. Of a run over several repositories each worktree left goes, and
 * then the run's folder; those that refuse stay on the line, and the call rejects with all their reasons.
 */
export function removeKeptWorktree(deps: KeptRunDeps, scheduleId: string, runId: string): Promise<ScheduledRun> {
  // A second press while the first goes on gets its answer: on its own it would find the branch gone and keep its name.
  const going = removing.get(runId)
  if (going !== undefined) return going
  const done = removeKeptOnce(deps, scheduleId, runId).finally(() => removing.delete(runId))
  removing.set(runId, done)
  return done
}

/** Why the worktree stays while a message waits for the Session of the run, or may wait, and what to do. */
const WAITS_REFUSAL: Readonly<Record<Exclude<MessageWaits, false>, (file: string) => string>> = {
  continue: () => 'A message you wrote still waits for the Session of this run: open it with Continue on its Node first',
  'next start': () => 'A message you wrote still waits for the Session of this run, and its Node has no Continue yet: restart worfy, then open it with Continue on its Node first',
  'not read': (file) =>
    `worfy cannot read now whether a message you wrote waits for the Session of this run: the system refuses it the file ${file}. Try again later; if it stays so, look whether another program holds the file or its permissions keep worfy out`,
}

/** The removals under way, by the run (removeKeptWorktree). */
const removing = new Map<string, Promise<ScheduledRun>>()

async function removeKeptOnce(deps: KeptRunDeps, scheduleId: string, runId: string): Promise<ScheduledRun> {
  const schedule = deps.store.get(scheduleId)
  const line = deps.store.history(schedule.id).find((each) => each.id === runId)
  if (line === undefined) throw new Error(`No run ${runId} in the history of this schedule`)
  if (line.outcome === null) throw new Error('The run is still going: its worktree stays until it ends')
  if (line.worktree === null) throw new Error('The run left no worktree')
  // Where the run went: its Schedule may have another Project by now.
  const project = deps.project(projectOfRun(schedule, line))
  if (project === null) throw new Error('Project not found: worfy does not know the repository of this worktree')
  // Only what a run makes (runWorktreePath, runBranch): ADR-0005 lets worfy touch no other worktree or branch.
  if (!isRunWorktree(project.root, line.worktree)) throw new Error(`${line.worktree} is not a worktree of a scheduled run: it stays`)
  // The run could put a link to another worktree in the place of its own.
  if (!(await straightBelow(dirname(line.worktree), line.worktree))) throw new Error(`${line.worktree} is a link, not the worktree of the run: it stays`)
  if (line.branch !== null && !line.branch.startsWith('schedule/')) throw new Error(`${line.branch} is not a branch of a scheduled run: it stays`)
  const { repositories } = line
  if (foldersOf(line).some((folder) => deps.sessionLiveIn(folder))) throw new Error('A Session still works in this worktree: close it first')
  // The Session is resumed in this folder; without it nobody could read the message any more.
  const waits = line.nodeId !== null && deps.messageWaits(projectOfRun(schedule, line), line.nodeId)
  if (waits !== false) throw new Error(WAITS_REFUSAL[waits](deps.waitsFile(projectOfRun(schedule, line))))
  if (repositories !== undefined) {
    const { places, refused } = await removeKeptRepositories(deps.worktrees, project.root, line.worktree, { ...line, repositories })
    const kept: ScheduledRun = { ...line, ...places }
    deps.store.putRun(schedule.id, kept)
    if (refused.length > 0) throw new Error(`Not everything was removed. ${refused.join('. ')}`)
    return kept
  }
  const { branchRemoved } = await deps.worktrees.removeKept(project.root, { path: line.worktree, branch: line.branch, base: line.base ?? null })
  const after: ScheduledRun = { ...line, worktree: null, branch: branchRemoved ? null : line.branch }
  deps.store.putRun(schedule.id, after)
  return after
}

/** The lines of the runs that went in the Project, each with the Schedule whose history has it. One history that cannot be read keeps no other back. */
function runsIn(store: Pick<ScheduleStore, 'list' | 'history'>, projectId: string): { scheduleId: string; line: ScheduledRun }[] {
  return store.list().flatMap((schedule) => {
    try {
      return store.history(schedule.id).flatMap((line) => (projectOfRun(schedule, line) === projectId ? [{ scheduleId: schedule.id, line }] : []))
    } catch (error) {
      console.warn(`[schedules] the history of ${schedule.id} could not be read`, error)
      return []
    }
  })
}

/** The repositories of the Project's lines that wait for a PR (notePullRequests), by their places; [] without a run over several. */
function repositoriesWithoutPull(store: Pick<ScheduleStore, 'list' | 'history'>, projectId: string): string[] {
  return [...new Set(runsIn(store, projectId).flatMap(({ line }) => (line.repositories ?? []).filter((each) => each.branch !== null && each.pr === null).map((each) => each.repository)))]
}

/**
 * `owner/name` on GitHub of the Project's repositories whose runs wait for a PR, by their places; null for any other.
 * `remotes` names those of a folder (remoteRepos); it is asked for these repositories only.
 */
export async function githubOfRuns(store: Pick<ScheduleStore, 'list' | 'history'>, project: { id: string; root: string }, remotes: (folders: readonly string[]) => Promise<readonly string[]>): Promise<(repository: string) => string | null> {
  const found = new Map<string, string>()
  for (const repository of repositoriesWithoutPull(store, project.id)) {
    const folder = await repositoryRoot(project.root, repository).catch(() => null)
    const [name] = folder === null ? [] : await remotes([folder])
    if (name !== undefined) found.set(repository, name)
  }
  return (repository) => found.get(repository) ?? null
}

/** An open PR the PR inbox of a Project sees, by its branch. */
export interface SeenPull {
  headRefName: string
  url: string
  /** Its repository on GitHub, `owner/name`. */
  repo?: string
  /** It comes from a fork, and the fork's owner (PrInboxRow). */
  isCrossRepository?: boolean | undefined
  headOwner?: string | null | undefined
}

/**
 * Puts on each line of a run in the Project the PR `pulls` names for its branch: a line that has no PR yet and still
 * names its branch. The PR stays on the line after the inbox no longer lists it (merged or closed). A URL the line does
 * not take (not https) is left out. The branches of a run over several repositories share one name: a PR goes to the
 * repository `github` names as its own (`owner/name` of its place in the Project; null or absent: not known, no PR), and
 * the line itself keeps the first. A PR from a fork counts only when the fork is the one of `viewer`, the account the
 * inbox reads as: somebody else may name a branch as the run did (src/main/github/own-pull.ts, worfy-polish ticket 593).
 */
export function notePullRequests(store: Pick<ScheduleStore, 'list' | 'history' | 'putRun'>, projectId: string, seen: readonly SeenPull[], github: (repository: string) => string | null = () => null, viewer: string | null = null): void {
  const pulls = seen.filter((pull) => isOwnFork(pull.isCrossRepository === true ? pull.headOwner : undefined, viewer))
  if (pulls.length === 0) return
  for (const { scheduleId, line } of runsIn(store, projectId)) {
    if (line.repositories !== undefined) {
      const repositories = line.repositories.map((at) => {
        const repo = at.pr !== null ? undefined : github(at.repository)?.toLowerCase()
        const pull = repo === undefined ? undefined : pulls.find((each) => each.headRefName === at.branch && each.repo?.toLowerCase() === repo && scheduledRunSchema.shape.pr.safeParse(each.url).success)
        return pull === undefined ? at : { ...at, pr: pull.url }
      })
      const first = repositories.find((at, n) => at !== line.repositories?.[n])
      if (first !== undefined) store.putRun(scheduleId, { ...line, pr: line.pr ?? first.pr, repositories })
      continue
    }
    if (line.branch === null || line.pr !== null) continue
    const pull = pulls.find((each) => each.headRefName === line.branch && scheduledRunSchema.shape.pr.safeParse(each.url).success)
    if (pull !== undefined) store.putRun(scheduleId, { ...line, pr: pull.url })
  }
}
