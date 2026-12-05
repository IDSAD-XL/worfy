// The app's hub of Asks (worfy-project-panel ticket 04): the hub (hub.ts) over its sources (sources.ts) made of the
// app's own parts — the Project list, the SessionRegistry, the workflow hub, the PR inbox reader, the Acceptance
// service, the Autopilot and its journal, the Schedule store, the Session Nodes and the layout. src/main/ipc/asks.ts
// serves it to the windows.
import { isArchived } from '../../shared/layout/types'
import { onSessionNodeView, sharedNodeSessions } from '../agent/app-node-sessions'
import { sharedRegistry } from '../agent/app-registry'
import { onJournalLine, readRecentRuns } from '../autopilot/journal'
import { onAutopilotState } from '../autopilot/state-listeners'
import { appPrInboxSource } from '../ipc/pr-inbox'
import { workflowHub } from '../ipc/workflow'
import { layoutStore } from '../layout/store'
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
    nodes: appAskNodes(),
    now: () => Date.now(),
  }
}

/** The app's Session Nodes (worfy-project-panel ticket 08): their views from NodeSessions, archives from the layout store. */
function appAskNodes(): NonNullable<AppAskParts['nodes']> {
  return {
    list: (projectId) => sharedNodeSessions().list(projectId),
    archived: (projectId, nodeId) => {
      const node = layoutStore().get(projectId).layout.nodes.find((each) => each.id === nodeId)
      return node !== undefined && isArchived(node)
    },
    onChange: (listener) => {
      const stops = [
        onSessionNodeView((view) => listener(view.projectId)),
        layoutStore().onChange((change) => {
          if (change.op.op === 'archive' || change.op.op === 'restore') listener(change.projectId)
        }),
      ]
      return () => {
        for (const stop of stops) stop()
      }
    },
  }
}

let shared: AsksHub | undefined

/** The app's one hub, made at the first call. */
export function appAsksHub(): AsksHub {
  shared ??= new AsksHub(askSources(appAskParts()))
  return shared
}
