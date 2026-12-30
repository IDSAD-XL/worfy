// The Schedules in the running app (worfy-schedules ticket 05): the scheduled runs (run.ts, ticket 06) over the app's
// store, Projects, Limits, git, approval policy, Sessions on the Canvas, attention core and notifications, and the
// scheduler (scheduler.ts) over main's clock and the system's sleep. src/main/index.ts starts it after the attention
// core, whose items it raises, and stops it on will-quit. A run a restart cut off goes on after the checks of
// continuity.ts, over the same parts of the machine as a person's Session (restartCheckParts; ticket 16, ADR-0108), and
// a Session the quit closes leaves its run cut off (the registry's isDeparting; by it the scheduler takes no date then,
// worfy-polish 403). worfy-polish 218: the model of a Codex
// run is checked against the models a live Codex Session lists, Remove worktree of the history comes here, and each
// change of a Project's PR inbox puts the PR of a run's branch on its line. worfy-polish 342: the repositories of a
// Project over several are those its Profile names at the start of the run (projectRepositories), and a PR of such a run
// goes on the repository whose `origin` it was opened in. worfy-polish 343: an Accept asks where a run would work
// (placeOfProject) of the same parts. worfy-polish 369: a run on Claude Code gets the Project's private skills
// (skills.ts), and an Accept is told their names. worfy-polish 372: and starts review drafts in Review mode (reviews.ts), over
// the drafts of the app and the repositories the PR inbox reads. worfy-polish 430: a run in a Project of one repository starts
// from the branch its Profile names (projectBaseBranch). worfy-polish 446: the start removes the folders for temporary files old runs left
// (sweepScheduleTemps). worfy-polish 478: what a person wrote in the Session of a run before a restart goes on with the run, or waits at its Node (run-queue.ts).
import { join, resolve } from 'node:path'
import type { AcceptProject, SchedulePlace } from '../../shared/schedules/acceptance'
import type { Schedule, ScheduledRun } from '../../shared/schedules/schedule'
import { restartCheckParts } from '../agent/app-orchestrators'
import { sharedLiveSessions, sharedRegistry } from '../agent/app-registry'
import { sharedNodeSessions } from '../agent/app-node-sessions'
import { allPreviousGone, runRestartChecks } from '../agent/continuity'
import { agentEnv } from '../agent/env'
import type { MessageWaits } from '../agent/live-sessions'
import { clockText } from '../agent/orchestrator-continue'
import { LIVE_SESSIONS_FILE } from '../../shared/agent/live-sessions'
import { appAttentionCore } from '../assistant/core/app'
import { scheduleAttention, scheduleAttentionResolved } from '../assistant/core/sources'
import { KeepAwake, electronPowerDeps } from '../autopilot/power'
import { appNow } from '../clock'
import { projectGitAccess } from '../github/account-git-app'
import { appPrInboxSource, projectRemotes } from '../ipc/pr-inbox'
import { projectGithub, sharedPrReviewAgent } from '../ipc/pr-review'
import { remoteRepos } from '../github/inbox'
import { harnessScriptEnv } from '../harness/script-env'
import { layoutStore } from '../layout/store'
import { notifySchedule } from '../notify'
import { readPaused } from '../projects/pause'
import { projectStore } from '../projects/store'
import { autoApprovalMode } from '../settings/store'
import { claudeHome, dataRoot, harnessHome } from '../storage/paths'
import { readProfileFolder } from '../workflow/profile'
import { openScheduleApproval, removeScheduleTemp, scheduleTempsDir, sweepScheduleTemps } from './approval'
import { mayStart } from './limits'
import { readBaseBranch, readProfileRepositories, schedulePlace, severalWorktrees, type ListedRepositories } from './repositories'
import {
  canvasRunResume,
  canvasRunSessions,
  githubOfRuns,
  gitRun,
  gitWorktrees,
  notePullRequests,
  removeKeptWorktree,
  runRecord,
  ScheduledRuns,
  vendorModel,
  worktreeInUse,
  type GitRun,
  type RunProject,
  type RunResume,
} from './run'
import { holdOverRuns, runQueues, type RunQueues } from './run-queue'
import { followPower, ScheduleScheduler, type PowerEvents } from './scheduler'
import { RunReviews } from './reviews'
import { projectSkills, type ProjectSkills } from './skills'
import { consentHolds, scheduleStore } from './store'

/** git in the login shell's environment, as the Sessions get it: the ssh agent and the keys a fetch needs; on GitHub under the Project's account. */
const shellGit: GitRun = async (cwd, args, limitMs, network) => gitRun((await agentEnv()).env, projectGitAccess)(cwd, args, limitMs, network)

let runs: ScheduledRuns | null = null

/** What persons wrote in the Sessions of runs before this start. */
const appRunQueues = (): RunQueues => runQueues({ live: sharedLiveSessions(), nodes: sharedNodeSessions(), now: appNow })

/** A Project of this Machine as a run needs it; null when it is not in worfy's list. */
function appProject(projectId: string): RunProject | null {
  const project = projectStore().find(projectId)
  return project === undefined ? null : { name: project.name, root: project.path }
}

/** git of the runs: a folder that is never made holds the hooks, so no hook of the repository runs from a git command of a run. */
const appWorktrees = (): ReturnType<typeof gitWorktrees> => gitWorktrees({ git: shellGit, noHooks: join(scheduleTempsDir(dataRoot()), 'no-hooks') })

/** The repositories the Profile of the Project at `root` names now, read at each start of a run and not from the cache of the layouts. */
const projectRepositories = (root: string): Promise<ListedRepositories> =>
  readProfileRepositories(root, claudeHome(), (fresh) => harnessScriptEnv(fresh ? { fresh: 'always' } : {}))

/** The branch the Profile of the Project at `root` names as `worktree.base`, read at each start of a run too. */
const projectBaseBranch = (root: string): Promise<string | null> => readBaseBranch(root, claudeHome(), (fresh) => harnessScriptEnv(fresh ? { fresh: 'always' } : {}))

/** The worktrees of a run over the repositories its Project's Profile names. */
const appSeveral = (): ReturnType<typeof severalWorktrees> => severalWorktrees({ git: appWorktrees(), listed: projectRepositories })

/** The private skills of the Project at `root` that a run gets, read at each start of one and each Accept. */
const appSkills = (root: string): Promise<ProjectSkills> => projectSkills(async () => readProfileFolder({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined }))

/** What the check of an Accept reads of the Project (src/shared/schedules/acceptance.ts); undefined: this Machine has none of this id. */
export async function acceptProject(projectId: string): Promise<(AcceptProject & { place: SchedulePlace }) | undefined> {
  const project = appProject(projectId)
  if (project === null) return undefined
  const [place, { names }] = await Promise.all([schedulePlace(appWorktrees(), appSeveral(), project.root), appSkills(project.root)])
  return { place: place.ok && names.length > 0 ? { ...place, skills: names } : place }
}

/** Where a run of the Project would work, or why none can; rejects for one this Machine does not list. */
export async function placeOfProject(projectId: string): Promise<SchedulePlace> {
  const project = await acceptProject(projectId)
  if (project === undefined) throw new Error('Project not found')
  return project.place
}

/** The scheduled runs of the app; made on first use. Run now (ticket 08) reaches them through the scheduler (runScheduleNow). */
export function appScheduledRuns(): ScheduledRuns {
  runs ??= new ScheduledRuns({
    store: scheduleStore(),
    project: appProject,
    // Codex's id against the models its live Session lists; Claude Code's as recorded (vendorModel).
    model: vendorModel((vendor) => sharedRegistry().modelsOf(vendor)),
    consentHolds: (schedule, model) => consentHolds(schedule, model),
    mayStart: (schedule) => mayStart(schedule),
    worktrees: appWorktrees(),
    baseBranch: projectBaseBranch,
    several: appSeveral(),
    worktreeInUse: appWorktreeInUse,
    sessionLiveIn,
    removeTemp: (run) => removeScheduleTemp(dataRoot(), run),
    approval: async ({ projectId, ...run }) =>
      openScheduleApproval({ ...run, dataDir: dataRoot(), harnessHome: harnessHome(), shellEnv: (await agentEnv()).env, sessions: sharedRegistry(), mode: () => autoApprovalMode(projectId) }),
    skills: appSkills,
    startSession: canvasRunSessions(sharedNodeSessions()),
    reviews: (run, known) => new RunReviews({ agent: sharedPrReviewAgent(), repos: projectRemotes, github: projectGithub }, run, known),
    attention: {
      raise: (item) => {
        const core = appAttentionCore()
        if (core !== null) scheduleAttention(core, item)
      },
      resolve: (scheduleId, projectId, run) => {
        const core = appAttentionCore()
        if (core !== null) scheduleAttentionResolved(core, scheduleId, projectId, run)
      },
    },
    notify: notifySchedule,
    queues: appRunQueues(),
    now: appNow,
    departing: () => sharedRegistry().isDeparting(),
  })
  return runs
}

/**
 * The continuation of a run's Session a restart cut off, when continuity.ts's checks let it go on (runRestartChecks):
 * on its Node, in its worktree, with the message of the restart; null when they do not, or the line cannot go on.
 * `schedule` has the Project and the Vendor of the run, not those its Schedule may have by now (scheduleOfRun).
 */
async function restartRun(schedule: Schedule, line: ScheduledRun, startedAt: number): Promise<RunResume | null> {
  const projects = projectStore()
  const project = projects.find(schedule.projectId)
  const record = runRecord(line, schedule.vendor)
  if (project === undefined || record === null || line.worktree === null || line.sessionId === null) return null
  const where = { id: project.id, root: project.path, dataDir: projects.dataDir(project.id) }
  // What a person wrote to it is not known: it would go on, and end, as if nobody had. Interrupted, its worktree stays too.
  // Another program may hold the file just as worfy starts, so it gets some seconds first.
  const read = await sharedLiveSessions().readSoon(project.id)
  // Nothing ends the line while worfy goes: it stays cut off for the next start.
  if (read === 'quit') return new Promise<never>(() => undefined)
  if (read === 'not read') {
    console.warn(`[schedules] ${schedule.id}: run ${line.id} is not continued after the restart: whether a message waits for its Session cannot be read`)
    return null
  }
  const verdict = await runRestartChecks(restartCheckParts(), where, record, startedAt, clockText(startedAt, startedAt))
  if (!verdict.go) {
    console.warn(`[schedules] ${schedule.id}: run ${line.id} is not continued after the restart: ${verdict.reason}`)
    return null
  }
  return canvasRunResume(sharedNodeSessions(), { projectId: project.id, nodeId: record.nodeId, sessionId: line.sessionId, cwd: line.worktree, vendor: schedule.vendor, text: verdict.text }, appRunQueues())
}

/** Whether a live Session of this worfy works in the folder `path`. */
function sessionLiveIn(path: string): boolean {
  const same = (each: string): string => (process.platform === 'win32' ? resolve(each).toLowerCase() : resolve(each))
  return sharedRegistry().list().some((session) => same(session.cwd) === same(path))
}

/** Why the worktree of a run that was over as worfy went stays (worktreeInUse), by the same look for its process as restartRun; `schedule` as there. */
async function appWorktreeInUse(schedule: Schedule, line: ScheduledRun): Promise<string | null> {
  const project = projectStore().find(schedule.projectId)
  if (project === undefined) return 'its Project is gone'
  const where = { id: project.id, root: project.path, dataDir: projectStore().dataDir(project.id) }
  return worktreeInUse({ previousGone: (record) => allPreviousGone(restartCheckParts(), record, where), sessionLiveIn }, schedule.vendor, line)
}

/** Whether the Project is paused; one this Machine does not list is not: its run says «Project not found». */
function projectPaused(projectId: string): boolean {
  const store = projectStore()
  return store.find(projectId) !== undefined && readPaused(store.dataDir(projectId))
}

/** The scheduler of the app while it runs: Run now goes through it, for its queue, keep-awake and 2 hours. */
let appScheduler: ScheduleScheduler | null = null

/**
 * Run now of the Schedule (worfy-schedules ticket 08; ScheduleScheduler.runNow): refused while the scheduler does not run —
 * it did not start, or worfy quits.
 */
export function runScheduleNow(scheduleId: string): Promise<void> {
  if (appScheduler === null) return Promise.reject(new Error('Schedules do not run in this worfy: its scheduler did not start'))
  return appScheduler.runNow(scheduleId)
}

/**
 * Whether a message a person wrote before a restart waits at the Node of a run: to the run, or to its Session once it was
 * theirs (worfy-polish ticket 480). One of a Node removed since goes with the next start, and holds nothing back.
 */
function messageWaits(projectId: string, nodeId: string): MessageWaits {
  const waits = sharedLiveSessions().messageWaits(projectId, nodeId)
  if (waits === false || !layoutStore().get(projectId).layout.nodes.some((node) => node.id === nodeId)) return false
  // Read late, but in time for this start: the Node has it.
  return waits === 'next start' && sharedNodeSessions().keepsRestart(nodeId) ? 'continue' : waits
}

/**
 * Remove worktree of a history line (worfy-polish 218), which the person confirmed in the window: refused while the run
 * goes on (removeKeptWorktree).
 */
export async function removeScheduleWorktree(scheduleId: string, runId: string): Promise<void> {
  await removeKeptWorktree({ store: scheduleStore(), project: appProject, worktrees: appWorktrees(), sessionLiveIn, messageWaits, waitsFile: (projectId) => join(projectStore().dataDir(projectId), LIVE_SESSIONS_FILE) }, scheduleId, runId)
}

/** The PRs of a Project's inbox by their branch: each change of the inbox puts the PR of a run's branch on its line. */
function followPullRequests(): () => void {
  const inbox = appPrInboxSource()
  return inbox.onChange((projectId) => {
    const note = async (): Promise<void> => {
      const { groups, viewer } = inbox.snapshot(projectId)
      const pulls = groups.flatMap((group) => group.rows)
      if (pulls.length === 0) return
      const root = appProject(projectId)?.root
      const github = root === undefined ? undefined : await githubOfRuns(scheduleStore(), { id: projectId, root }, remoteRepos)
      notePullRequests(scheduleStore(), projectId, pulls, github, viewer)
    }
    note().catch((error: unknown) => console.warn(`[schedules] the PRs of ${projectId} could not be put on the history`, error))
  })
}

/** What a person wrote to a run that no line will go on with waits at its Node again (holdOverRuns); a failure stops no start. */
function holdLeftQueues(store: ReturnType<typeof scheduleStore>): void {
  try {
    const live = sharedLiveSessions()
    // The message of a Project whose file cannot be read waits for the next start; the others get theirs.
    const left = projectStore().list().flatMap(({ id }) => (live.notRead(id) ? [] : live.runQueues(id).map(({ nodeId }) => ({ projectId: id, nodeId }))))
    holdOverRuns(appRunQueues(), left, store)
  } catch (error) {
    console.warn('[schedules] what was written to runs before the restart waits for the next start', error)
  }
}

/** Starts the scheduler of the app and follows `power`; answers the function that stops both. */
export function startSchedules(power: PowerEvents): () => void {
  const store = scheduleStore()
  const scheduler = new ScheduleScheduler({
    store,
    runs: appScheduledRuns(),
    projectPaused,
    keepAwake: () => new KeepAwake(electronPowerDeps(), 'prevent-app-suspension'),
    departing: () => sharedRegistry().isDeparting(),
    now: appNow,
    restart: restartRun,
    onChange: (listener) => {
      store.on('changed', listener)
      return () => store.off('changed', listener)
    },
  })
  const stopPower = followPower(scheduler, power)
  const stopPrs = followPullRequests()
  // Before a run of this start: what goes is settled here, by the histories as the last start left them.
  void sweepScheduleTemps(dataRoot(), store)
  holdLeftQueues(store)
  scheduler.start()
  appScheduler = scheduler
  return () => {
    scheduler.stop()
    appScheduledRuns().recordUnwritten()
    stopPower()
    stopPrs()
  }
}
