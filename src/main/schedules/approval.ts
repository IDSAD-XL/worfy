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
// - A run over several repositories (worfy-polish ticket 342; the Amendment of ADR-0098 of 2026-12-23): every worktree of
//   the run is a root, each checked so against the list of its own repository, and a root only as long as that repository
//   lists it. The run's folder above them is none, and it may hold no `.git`: git and the Vendors would take it for the
//   repository there. The repositories are named by their places in the Project folder, walked again here (repositoryRoot).
//   A push is judged by the repository it leaves from (PolicyContext.repositories).
// - The branch a run started from by its Profile (`baseBranch`; worfy-polish ticket 430) is kept from it as the default
//   branch is: a push there is a hard deny, with no question to the owner.
// - The mode is the Project's Auto-approval, as at an Autopilot run: the drivers read it at each request, and in Off the
//   Session starts without TMPDIR and the git environment. One that cannot be read is Off.
// - `git push` and `gh pr create` have no allow rule: at most park. A push the Vendor does not ask about never gets
//   here; the hook of ticket 06 holds it, and asks judgePush first.
// - The run's folder goes with the end of the run (worfy-polish ticket 446). When a person goes on in the Session (Needs
//   you), its process still has the folder for its TMPDIR: it goes once that Session is over. When worfy quits under the
//   run it stays, for the run to go on with. What a quit or a crash left of runs that are over goes at the next start of
//   worfy (sweepScheduleTemps), that of a run which ends there as Interrupted with it (removeScheduleTemp).
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import type { AutoApprovalMode } from '../../shared/settings/app-settings'
import { scheduledRunSchema } from '../../shared/schedules/schedule'
import { approvalMode } from '../agent/auto-approve/mode'
import { HINTS, type ApprovalRequest, type Decision } from '../agent/auto-approve/policy'
import { gitEnvironment, policyJudge, readCheckouts, readGitFacts, readsEnv, samePath, sharesGitDir, type ApprovalAt, type JudgeSource, type LaunchApproval } from '../agent/auto-approve/run-approval'
import { removeTreeAsync } from '../storage/remove'
import { placeIn, repositoryRoot } from './repositories'
import { sameFolder, straightBelow } from './same-folder'
import type { ScheduleStore } from './store'

/** The folder all scheduled runs keep their folders for temporary files in. */
export const scheduleTempsDir = (dataDir: string): string => join(dataDir, 'schedule-tmp')

export interface ScheduleApprovalOptions extends JudgeSource {
  /** The run's worktree, made already; of a run over several repositories the folder that holds its worktrees. */
  worktree: string
  /** The worktrees of a run over several repositories, each with its repository's place in the Project folder. */
  repositories?: readonly { repository: string; worktree: string }[]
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
   * could not read, or failed on; at All the gate says yes to that question in the owner's place (worfy-polish ticket 497).
   * After close() every push is refused: there is no run to push for. Never rejects.
   */
  judgePush(request: ApprovalRequest, at: ApprovalAt): Promise<PushAnswer>
  /**
   * Ends the policy at once — Off from now on, nothing approved or parked — and removes the run's folder: given a promise,
   * only after that, however it ends; with 'keep' not at all. Resolves when the folder is gone, or stays.
   */
  close(temp?: 'keep' | Promise<unknown>): Promise<void>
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

/**
 * The repositories of a run over several, each at its place in the Project, with its worktree at the same place in the
 * run's folder. Throws when one is refused (repositoryRoot), when a link lies between the run's folder and a worktree, and
 * when that folder is a link itself or holds a `.git`.
 */
async function severalPlaces(options: ScheduleApprovalOptions, repositories: NonNullable<ScheduleApprovalOptions['repositories']>): Promise<{ root: string; worktree: string }[]> {
  if (repositories.length === 0) throw new Error('the run has no worktree')
  const folder = options.worktree
  if (!(await isFolder(folder))) throw new Error(`the folder of the run's worktrees ${folder} is not there`)
  if ((await lstat(join(folder, '.git')).catch(() => null)) !== null) throw new Error(`the folder of the run's worktrees ${folder} holds a .git`)
  return Promise.all(
    repositories.map(async ({ repository, worktree }) => {
      const root = await repositoryRoot(options.root, repository)
      const place = placeIn(folder, repository)
      if (!(await sameFolder(worktree, place)) || !(await straightBelow(dirname(folder), place))) throw new Error(`${worktree} is not the worktree of ${repository} in ${folder}`)
      return { root, worktree }
    }),
  )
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
  const places = options.repositories === undefined ? [{ root: options.root, worktree: options.worktree }] : await severalPlaces(options, options.repositories)
  const facts = await Promise.all(places.map(({ root }) => readGitFacts(root, readsEnv(options))))
  const worktrees = await Promise.all(places.map((place, n) => listedWorktree({ ...options, ...place }, facts[n]?.commonDir ?? null)))
  const runTemp = await makeRunTemp(options.dataDir, options.run)
  // The environment is one for all: safe without GIT_NO_LAZY_FETCH only when no repository has hooks or programs.
  const environment: Readonly<Record<string, string>> = { TMPDIR: runTemp, ...gitEnvironment(facts.every(({ hooksActive }) => hooksActive === false) ? false : null) }
  const source: JudgeSource = options.repositories === undefined ? options : { ...options, roots: places.map(({ root }) => root), runFolder: options.worktree }
  // A worktree its repository lists no more (removed, moved) is no root: both paths are git's own spelling. Nor is one
  // another repository of the run lists too: one of the two lists is out of date, and nothing here tells which.
  const judge = policyJudge(source, [...worktrees, runTemp], (_checkouts, _at, lists) => ({
    worktrees: worktrees.filter((worktree, n) => lists[n]?.some(({ path }) => path === worktree) && !lists.some((list, other) => other !== n && list.some(({ path }) => samePath(path, worktree, options.platform ?? process.platform)))),
    scratch: null,
    runTemp,
  }))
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
    close: async (temp) => {
      closed = true
      if (temp === 'keep') return
      await temp?.catch(() => undefined)
      await removeTreeAsync(runTemp)
    },
  }
}

/** Whether `name` is the folder of a run in `temps`: named by a run's id, and a folder itself, no link. */
const isRunTemp = (temps: string, name: string): boolean => {
  const isDirectory = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true
  return scheduledRunSchema.shape.id.safeParse(name).success && isDirectory(temps) && isDirectory(join(temps, name))
}

/** Removes the folder for temporary files of a run that is over and has no policy open; nothing when it has none. */
export async function removeScheduleTemp(dataDir: string, run: string): Promise<void> {
  const temps = scheduleTempsDir(dataDir)
  if (isRunTemp(temps, run)) await removeTreeAsync(join(temps, run))
}

/**
 * Removes the folders for temporary files that the runs before this start of worfy left (a quit or a crash while a person
 * went on in the Session of one), each by its literal path. Which go is settled at the call, so a run started right after
 * it keeps its folder: those named by a run's id that are folders themselves, but for a run the restart cut off, which may
 * go on with its own (ScheduledRuns.afterRestart). While a history cannot be read none goes; a folder that cannot be
 * removed stays for the next start. Never rejects.
 */
export async function sweepScheduleTemps(dataDir: string, store: Pick<ScheduleStore, 'list' | 'history'>): Promise<void> {
  const temps = scheduleTempsDir(dataDir)
  let left: string[]
  try {
    if (!existsSync(temps)) return
    const cutOff = new Set(store.list().flatMap(({ id }) => store.history(id).flatMap((line) => (line.outcome === null && line.closing === undefined ? [line.id] : []))))
    left = readdirSync(temps).filter((name) => !cutOff.has(name) && isRunTemp(temps, name))
  } catch (error) {
    console.warn('[schedules] could not tell which folders for temporary files old runs left', error)
    return
  }
  for (const name of left) {
    await removeTreeAsync(join(temps, name)).catch((error: unknown) => console.warn(`[schedules] could not remove the folder for temporary files of the old run ${name}`, error))
  }
}
