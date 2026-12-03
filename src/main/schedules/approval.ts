// What a scheduled run gives the approval policy (worfy-schedules ticket 13; the Amendment of ADR-0098, item 3, of
// 2026-12-02; ADR-0118), on the model of an Autopilot run (src/main/agent/auto-approve/run-approval.ts).
//
// - The roots are the run's worktree, its folder for temporary files `<WORFY_DATA_DIR>/schedule-tmp/<run>` (the
//   Session's TMPDIR) and the Session's scratchpad. The Project's working copy and its .scratch are none; the rest of
//   worfy's data folder is a hard deny. The real paths of the worktree and the folder are recorded when the run opens
//   its policy, that of the scratchpad the first time a request names it. The worktree is the one git lists, by the path
//   git gives it; the Project's own checkout, and a folder git does not list, is refused.
// - The mode is the Project's Auto-approval, as at an Autopilot run: the drivers read it at each request, and in Off the
//   Session starts without TMPDIR and the git environment. One that cannot be read is Off.
// - `git push` and `gh pr create` have no allow rule: at most park. A push the Vendor does not ask about never gets
//   here; the hook of ticket 06 holds it, and asks judgePush first.
import { mkdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { AutoApprovalMode } from '../../shared/settings/app-settings'
import { scheduledRunSchema } from '../../shared/schedules/schedule'
import { approvalMode } from '../agent/auto-approve/mode'
import { HINTS, type ApprovalRequest, type Decision } from '../agent/auto-approve/policy'
import { gitEnvironment, policyJudge, readCheckouts, readGitFacts, readsEnv, samePath, type ApprovalAt, type JudgeSource, type LaunchApproval } from '../agent/auto-approve/run-approval'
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
   * could not read, or failed on. Never rejects.
   */
  judgePush(request: ApprovalRequest, at: ApprovalAt): Promise<PushAnswer>
  /** Ends the policy — Off from now on, nothing approved or parked — and removes the run's folder. */
  close(): Promise<void>
}

const deny = (rule: string): Decision => ({ outcome: 'deny', rule, hint: HINTS.notJudged, targets: [] })

/** The run's worktree as git lists it; throws when it is the Project's own checkout, or none of the Project's worktrees. */
async function listedWorktree(options: ScheduleApprovalOptions): Promise<string> {
  const platform = options.platform ?? process.platform
  const realOf = (path: string): Promise<string | null> => realpath(path).catch(() => null)
  const [checkouts, root, wanted] = await Promise.all([readCheckouts(options.root, readsEnv(options)), realOf(options.root), realOf(options.worktree)])
  if (checkouts === null || root === null) throw new Error(`could not read the worktrees of ${options.root}`)
  // The first is the main checkout; a Project may be a linked worktree itself.
  for (const { path } of checkouts.slice(1)) {
    const real = await realOf(path)
    if (real !== null && wanted !== null && samePath(real, wanted, platform) && !samePath(real, root, platform)) return path
  }
  throw new Error(`${options.worktree} is not a worktree of ${options.root} besides the Project's own`)
}

/** Starts the policy's side of one scheduled run; throws when it cannot (the run then goes without a policy). */
export async function openScheduleApproval(options: ScheduleApprovalOptions): Promise<ScheduleApproval> {
  // An id is a UUID, so never a path.
  const runTemp = join(scheduleTempsDir(options.dataDir), scheduledRunSchema.shape.id.parse(options.run))
  const worktree = await listedWorktree(options)
  const facts = await readGitFacts(options.root, readsEnv(options))
  await mkdir(runTemp, { recursive: true })
  const environment: Readonly<Record<string, string>> = { TMPDIR: runTemp, ...gitEnvironment(facts.hooksActive) }
  const judge = policyJudge(options, [worktree, runTemp], () => ({ worktrees: [worktree], scratch: null, runTemp }))
  let closed = false
  const mode = (): AutoApprovalMode => (closed ? 'off' : approvalMode(options, 'schedules'))
  return {
    runTemp,
    launch: {
      mode,
      environment: () => (mode() === 'off' ? {} : environment),
      judge: async (request, at) => (closed ? deny('no-run') : judge(request, at)),
      parks: () => !closed,
    },
    judgePush: async (request, at) => {
      const decision = await judge(request, at).catch((error: unknown) => {
        console.warn('[schedules] the approval policy failed on a push, the owner is asked', error)
        return deny('policy-failed')
      })
      return { answer: decision.outcome === 'hard-deny' ? 'refuse' : 'ask', decision }
    },
    close: () => {
      closed = true
      return removeTreeAsync(runTemp)
    },
  }
}
