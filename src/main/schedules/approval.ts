// What a scheduled run gives the approval policy (worfy-schedules ticket 13; the Amendment of ADR-0098, item 3, of
// 2026-12-02; ADR-0118), on the model of an Autopilot run (src/main/agent/auto-approve/run-approval.ts).
//
// - The roots are the run's worktree, its folder for temporary files `<WORFY_DATA_DIR>/schedule-tmp/<run>` (the
//   Session's TMPDIR) and the Session's scratchpad. The Project's working copy and its .scratch are none; the rest of
//   worfy's data folder is a hard deny. The real paths of the worktree and the folder are recorded when the run opens
//   its policy, that of the scratchpad the first time a request names it. The worktree is the one git lists, by the path
//   git gives it, as long as git lists it, on whatever branch; the Project's own checkout, and a folder git does not
//   list, is refused. Each of the two is a folder itself when the run opens its policy, no link: a run opened again
//   after a restart records the paths anew. A link above them (/tmp, /var on macOS) is taken as given.
// - The mode is the Project's Auto-approval, as at an Autopilot run: the drivers read it at each request, and in Off the
//   Session starts without TMPDIR and the git environment. One that cannot be read is Off.
// - `git push` and `gh pr create` have no allow rule: at most park. A push the Vendor does not ask about never gets
//   here; the hook of ticket 06 holds it, and asks judgePush first.
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { AutoApprovalMode } from '../../shared/settings/app-settings'
import { scheduledRunSchema } from '../../shared/schedules/schedule'
import { approvalMode } from '../agent/auto-approve/mode'
import { HINTS, type ApprovalRequest, type Decision } from '../agent/auto-approve/policy'
import { gitEnvironment, policyJudge, readCheckouts, readGitFacts, readsEnv, samePath, sharesGitDir, type ApprovalAt, type JudgeSource, type LaunchApproval } from '../agent/auto-approve/run-approval'
import { removeTreeAsync } from '../storage/remove'

/** The folder all scheduled runs keep their folders for temporary files in. */
export const scheduleTempsDir = (dataDir: string): string => join(dataDir, 'schedule-tmp')

export interface ScheduleApprovalOptions extends JudgeSource {
  /** The run's worktree, made already. */
  worktree: string
  /** The id of the run (ScheduledRun.id). */
  run: string
  /** The Project's Auto-approval mode, read at each request. */
  mode(): AutoApprovalMode
}

/** What the hook on a push does: refuses it without a question, or puts it to the owner. */
export interface PushAnswer {
  answer: 'refuse' | 'ask'
  /** The policy's decision: the hint of a refusal, the rule and the targets of a question. */
  decision: Decision
}

/** One scheduled run's side of the policy (openScheduleApproval). */
export interface ScheduleApproval {
  /** `<dataDir>/schedule-tmp/<run>`, the Session's TMPDIR. */
  readonly runTemp: string
  /** What the run's Session is launched with (SessionLaunch.approval). */
  readonly launch: LaunchApproval
  /**
   * Asked by the hook on `git push` and `gh pr create` (ADR-0118, how Q1 of the spec holds) before the owner is: a
   * hard deny is refused, anything else is the owner's to decide, in every mode — also what the policy would allow,
   * could not read, or failed on. After close() every push is refused: there is no run to push for. Never rejects.
   */
  judgePush(request: ApprovalRequest, at: ApprovalAt): Promise<PushAnswer>
  /** Ends the policy — Off from now on, nothing approved or parked — and removes the run's folder. */
  close(): Promise<void>
}

const deny = (rule: string): Decision => ({ outcome: 'deny', rule, hint: HINTS.notJudged, targets: [] })

const realOf = (path: string): Promise<string | null> => realpath(path).catch(() => null)

/** Whether a folder itself is at `path`: no link to one, and no Windows junction. */
const isFolder = async (path: string): Promise<boolean> => (await lstat(path).catch(() => null))?.isDirectory() === true

/** Whether `path` is `folder` or lies below it; both real paths. */
function isWithin(path: string, folder: string): boolean {
  const way = relative(folder, path)
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way))
}

/**
 * The run's worktree as git lists it. Throws when it is the Project's own checkout or holds the Project, when it is none
 * of the Project's worktrees, and when something else stands in its place: a link, a folder whose `.git` does not lead
 * to the Project's common git folder `commonDir`.
 */
async function listedWorktree(options: ScheduleApprovalOptions, commonDir: string | null): Promise<string> {
  const platform = options.platform ?? process.platform
  const [checkouts, root, wanted, real] = await Promise.all([readCheckouts(options.root, readsEnv(options)), realOf(options.root), isFolder(options.worktree), realOf(options.worktree)])
  if (checkouts === null || root === null || commonDir === null) throw new Error(`could not read the worktrees of ${options.root}`)
  if (wanted && real !== null && !isWithin(root, real)) {
    // The main checkout is none: its .git names no worktree of the common folder.
    for (const { path } of checkouts) {
      const listed = await realOf(path)
      if (listed !== null && samePath(listed, real, platform) && (await isFolder(path)) && (await sharesGitDir(path, commonDir, platform))) return path
    }
  }
  throw new Error(`${options.worktree} is not a worktree of ${options.root} besides the Project's own`)
}

/** Makes the run's folder for temporary files; throws when it, or schedule-tmp, is a link or no folder. */
async function makeRunTemp(dataDir: string, run: string): Promise<string> {
  const temps = scheduleTempsDir(dataDir)
  // An id is a UUID, so never a path.
  const runTemp = join(temps, scheduledRunSchema.shape.id.parse(run))
  await mkdir(dataDir, { recursive: true })
  for (const folder of [temps, runTemp]) {
    // One by one, so nothing is made through a link. A run opened again after a restart has its folder already.
    await mkdir(folder).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    })
    if (!(await isFolder(folder))) throw new Error(`${folder} is not a folder`)
  }
  if ((await realpath(runTemp)) !== join(scheduleTempsDir(await realpath(dataDir)), run)) throw new Error(`${runTemp} is not where it is named`)
  return runTemp
}

/** Starts the policy's side of one scheduled run; throws when it cannot (the run then goes without a policy). */
export async function openScheduleApproval(options: ScheduleApprovalOptions): Promise<ScheduleApproval> {
  const facts = await readGitFacts(options.root, readsEnv(options))
  const worktree = await listedWorktree(options, facts.commonDir)
  const runTemp = await makeRunTemp(options.dataDir, options.run)
  const environment: Readonly<Record<string, string>> = { TMPDIR: runTemp, ...gitEnvironment(facts.hooksActive) }
  // A worktree git lists no more (removed, moved) is no root: both paths are git's own spelling.
  const judge = policyJudge(options, [worktree, runTemp], (checkouts) => ({ worktrees: checkouts.some(({ path }) => path === worktree) ? [worktree] : [], scratch: null, runTemp }))
  let closed = false
  const mode = (): AutoApprovalMode => (closed ? 'off' : approvalMode(options, 'schedules'))
  return {
    runTemp,
    launch: {
      mode,
      environment: () => (mode() === 'off' ? {} : environment),
      judge: async (request, at) => {
        const decision = await judge(request, at)
        // Closed before the request, or while it was judged.
        return closed ? deny('no-run') : decision
      },
      parks: () => !closed,
    },
    judgePush: async (request, at) => {
      const decision = await judge(request, at).catch((error: unknown) => {
        console.warn('[schedules] the approval policy failed on a push, the owner is asked', error)
        return deny('policy-failed')
      })
      if (closed) return { answer: 'refuse', decision: deny('no-run') }
      return { answer: decision.outcome === 'hard-deny' ? 'refuse' : 'ask', decision }
    },
    close: () => {
      closed = true
      return removeTreeAsync(runTemp)
    },
  }
}
