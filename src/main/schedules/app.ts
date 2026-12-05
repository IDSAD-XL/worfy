// The Schedules in the running app (worfy-schedules ticket 05): the scheduled runs (run.ts, ticket 06) over the app's
// store, Projects, Limits, git, approval policy, Sessions on the Canvas, attention core and notifications, and the
// scheduler (scheduler.ts) over main's clock and the system's sleep. src/main/index.ts starts it after the attention
// core, whose items it raises, and stops it on will-quit. A run a restart cut off goes on after the checks of
// continuity.ts, over the same parts of the machine as a person's Session (restartCheckParts; ticket 16, ADR-0108), and
// a Session the quit closes leaves its run cut off (the registry's isDeparting).
import { join } from 'node:path'
import type { Schedule, ScheduledRun } from '../../shared/schedules/schedule'
import { restartCheckParts } from '../agent/app-orchestrators'
import { sharedRegistry } from '../agent/app-registry'
import { sharedNodeSessions } from '../agent/app-node-sessions'
import { runRestartChecks } from '../agent/continuity'
import { agentEnv } from '../agent/env'
import { clockText } from '../agent/orchestrator-continue'
import { appAttentionCore } from '../assistant/core/app'
import { scheduleAttention, scheduleAttentionResolved } from '../assistant/core/sources'
import { KeepAwake, electronPowerDeps } from '../autopilot/power'
import { appNow } from '../clock'
import { notifySchedule } from '../notify'
import { readPaused } from '../projects/pause'
import { projectStore } from '../projects/store'
import { autoApprovalMode } from '../settings/store'
import { dataRoot, harnessHome } from '../storage/paths'
import { openScheduleApproval, scheduleTempsDir } from './approval'
import { mayStart } from './limits'
import { canvasRunResume, canvasRunSessions, gitRun, gitWorktrees, runRecord, ScheduledRuns, type GitRun, type RunResume } from './run'
import { followPower, ScheduleScheduler, type PowerEvents } from './scheduler'
import { consentHolds, scheduleStore } from './store'

/** git in the login shell's environment, as the Sessions get it: the ssh agent and the keys a fetch needs. */
const shellGit: GitRun = async (cwd, args) => gitRun((await agentEnv()).env)(cwd, args)

let runs: ScheduledRuns | null = null

/** The scheduled runs of the app; made on first use. Run now (ticket 08) reaches them through the scheduler (runScheduleNow). */
export function appScheduledRuns(): ScheduledRuns {
  runs ??= new ScheduledRuns({
    store: scheduleStore(),
    project: (projectId) => {
      const project = projectStore().find(projectId)
      return project === undefined ? null : { name: project.name, root: project.path }
    },
    // The exact id the Schedule was accepted with: no Vendor lists its models before a Session of it starts.
    model: (schedule) => Promise.resolve(schedule.model),
    consentHolds: (schedule, model) => consentHolds(schedule, model),
    mayStart: (schedule) => mayStart(schedule),
    // A folder that is never made: no hook of the repository runs from a git command of a run.
    worktrees: gitWorktrees({ git: shellGit, noHooks: join(scheduleTempsDir(dataRoot()), 'no-hooks') }),
    approval: async ({ projectId, root, worktree, run }) =>
      openScheduleApproval({ root, worktree, run, dataDir: dataRoot(), harnessHome: harnessHome(), shellEnv: (await agentEnv()).env, sessions: sharedRegistry(), mode: () => autoApprovalMode(projectId) }),
    startSession: canvasRunSessions(sharedNodeSessions()),
    attention: {
      raise: (item) => {
        const core = appAttentionCore()
        if (core !== null) scheduleAttention(core, item)
      },
      resolve: (scheduleId, projectId) => {
        const core = appAttentionCore()
        if (core !== null) scheduleAttentionResolved(core, scheduleId, projectId)
      },
    },
    notify: notifySchedule,
    now: appNow,
    departing: () => sharedRegistry().isDeparting(),
  })
  return runs
}

/**
 * The continuation of a run's Session a restart cut off, when continuity.ts's checks let it go on (runRestartChecks):
 * on its Node, in its worktree, with the message of the restart; null when they do not, or the line cannot go on.
 */
async function restartRun(schedule: Schedule, line: ScheduledRun, startedAt: number): Promise<RunResume | null> {
  const projects = projectStore()
  const project = projects.find(schedule.projectId)
  const record = runRecord(line, schedule.vendor)
  if (project === undefined || record === null || line.worktree === null || line.sessionId === null) return null
  const where = { id: project.id, root: project.path, dataDir: projects.dataDir(project.id) }
  const verdict = await runRestartChecks(restartCheckParts(), where, record, startedAt, clockText(startedAt, startedAt))
  if (!verdict.go) {
    console.warn(`[schedules] ${schedule.id}: run ${line.id} is not continued after the restart: ${verdict.reason}`)
    return null
  }
  return canvasRunResume(sharedNodeSessions(), { projectId: project.id, nodeId: record.nodeId, sessionId: line.sessionId, cwd: line.worktree, vendor: schedule.vendor, text: verdict.text })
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

/** Starts the scheduler of the app and follows `power`; answers the function that stops both. */
export function startSchedules(power: PowerEvents): () => void {
  const store = scheduleStore()
  const scheduler = new ScheduleScheduler({
    store,
    runs: appScheduledRuns(),
    projectPaused,
    keepAwake: () => new KeepAwake(electronPowerDeps(), 'prevent-app-suspension'),
    now: appNow,
    restart: restartRun,
    onChange: (listener) => {
      store.on('changed', listener)
      return () => store.off('changed', listener)
    },
  })
  const stopPower = followPower(scheduler, power)
  scheduler.start()
  appScheduler = scheduler
  return () => {
    scheduler.stop()
    stopPower()
  }
}
