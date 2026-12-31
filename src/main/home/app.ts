// The parts of the app the facts of `home.watch` are read from (worfy-mobile ticket 17; sources.ts): each the app's one,
// which its windows read too. Nothing here follows or reads anything before a phone subscribes.
import { sharedNodeSessions, onSessionNodeView } from '../agent/app-node-sessions'
import { sharedOrchestrators } from '../agent/app-orchestrators'
import { sharedRegistry } from '../agent/app-registry'
import { appAskNodes, appAsksHub, pollHistoryOf } from '../asks/app'
import { onJournalLine, readRecentRuns } from '../autopilot/journal'
import { onAutopilotState } from '../autopilot/state-listeners'
import { workflowHub } from '../ipc/workflow'
import { projectStore } from '../projects/store'
import { scheduleStore } from '../schedules/store'
import type { HomeParts } from './sources'

export function appHomeParts(): HomeParts {
  const store = projectStore()
  return {
    projects: () => store.list(),
    onProjectsChange: (listener) => store.onChange(() => listener()),
    paused: (projectId) => store.paused(projectId),
    asks: appAsksHub,
    sessions: sharedRegistry,
    chats: (projectId) => sharedNodeSessions().list(projectId),
    onChat: onSessionNodeView,
    orchestrator: (projectId) => {
      const nodeId = sharedOrchestrators().nodeId(projectId)
      if (nodeId === null) return null
      const view = sharedOrchestrators().view(nodeId)
      return view === null ? null : { nodeId, sessionId: view.sessionId, state: view.state, backgroundTasks: view.backgroundTasks }
    },
    nodes: appAskNodes(),
    title: async (root, session) => (await import('../ipc/claude-home')).appSessionTitle(root, session),
    transcript: async (sessionId) => {
      const history = pollHistoryOf(sharedRegistry(), sessionId)
      // One read with a rest between its reads starts a process each time (Codex): such a chat is known by its events alone.
      if (history === null || history.restMs !== undefined) return null
      const path = await history.transcript()
      return typeof path === 'string' ? path : null
    },
    workflow: workflowHub,
    // The app's Autopilot is made at its first use; a phone makes none.
    autopilot: async (projectId) => (await import('../ipc/autopilot')).existingAutopilot()?.state(projectId) ?? null,
    onAutopilot: (listener) => onAutopilotState(({ projectId }) => listener(projectId)),
    journal: { onLine: onJournalLine, recent: (projectId) => readRecentRuns(projectId) },
    spec: async (root, epic) => (await import('../ipc/epic')).epicSpec(root, epic),
    schedules: scheduleStore,
    results: async (projectId) => (await import('../ipc/results')).appResultsNow(projectId),
    now: () => Date.now(),
  }
}
