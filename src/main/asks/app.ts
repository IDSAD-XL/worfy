// The app's hub of Asks (worfy-project-panel ticket 04): the hub (hub.ts) over its sources (sources.ts) made of the
// app's own parts — the Project list, the SessionRegistry, the workflow hub, the PR inbox reader, the Acceptance
// service, the Autopilot and its journal, the Schedule store. src/main/ipc/asks.ts serves it to the windows.
import { sharedRegistry } from '../agent/app-registry'
import { onJournalLine, readRecentRuns } from '../autopilot/journal'
import { onAutopilotState } from '../autopilot/state-listeners'
import { appPrInboxSource } from '../ipc/pr-inbox'
import { workflowHub } from '../ipc/workflow'
import { projectStore } from '../projects/store'
import { scheduleStore } from '../schedules/store'
import { AsksHub } from './hub'
import { askSources, type AppAskParts } from './sources'

/** The parts of the app. */
export function appAskParts(): AppAskParts {
  const store = projectStore()
  return {
    projects: () => store.list(),
    dataDir: (projectId) => store.dataDir(projectId),
    onProjectsChange: (listener) => store.onChange(() => listener()),
    sessions: sharedRegistry(),
    workflow: workflowHub,
    prInbox: appPrInboxSource(),
    acceptance: async () => (await import('../ipc/acceptance')).appAcceptance(),
    // The app's Autopilot is made at its first use; the hub makes none.
    autopilot: async (projectId) => (await import('../ipc/autopilot')).existingAutopilot()?.state(projectId) ?? null,
    onAutopilotChange: (listener) => onAutopilotState((state) => listener(state.projectId)),
    journal: { onLine: onJournalLine, newest: async (projectId) => (await readRecentRuns(projectId, { limit: 1 }))[0] ?? null },
    schedules: scheduleStore(),
    now: () => Date.now(),
  }
}

let shared: AsksHub | undefined

/** The app's one hub, made at the first call. */
export function appAsksHub(): AsksHub {
  shared ??= new AsksHub(askSources(appAskParts()))
  return shared
}
