// The app's hub of Asks (worfy-project-panel ticket 04): the hub (hub.ts) over its sources (sources.ts) made of the
// app's own parts — the Project list, the SessionRegistry, the workflow hub, the PR inbox reader, the Acceptance
// service, the Autopilot and its journal, the Schedule store, the Session Nodes and the layout. src/main/ipc/asks.ts
// serves it to the windows.
import { isArchived } from '../../shared/layout/types'
import { onSessionNodeView, sharedNodeSessions } from '../agent/app-node-sessions'
import { sharedRegistry } from '../agent/app-registry'
import { onJournalLine, readNewestRun } from '../autopilot/journal'
import { onAutopilotState } from '../autopilot/state-listeners'
import { appPrInboxSource } from '../ipc/pr-inbox'
import { workflowHub } from '../ipc/workflow'
import { layoutStore, type LayoutStore } from '../layout/store'
import { projectStore } from '../projects/store'
import { scheduleStore } from '../schedules/store'
import { AsksHub } from './hub'
import { askNodeChanges, askSources, type AppAskParts, type AskNodeView, type AskViewChange } from './sources'

/** The Autopilot's journals, as the hub reads and follows them. */
export const APP_JOURNAL: AppAskParts['journal'] = { onLine: onJournalLine, newest: (projectId, leftOut) => readNewestRun(projectId, leftOut) }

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
    journal: APP_JOURNAL,
    schedules: scheduleStore(),
    nodes: appAskNodes(),
    pollHistory: appPollHistory,
    now: () => Date.now(),
  }
}

/** The transcript of a live Claude Code Session, as Resume finds it; the readers of the Claude home are loaded when the first one is read for a round of questions. */
const appPollHistory: NonNullable<AppAskParts['pollHistory']> = (sessionId) => {
  const sessions = sharedRegistry()
  const session = sessions.find(sessionId)
  if (session === undefined || sessions.vendorOf(session) !== 'claude') return null
  const info = sessions.list().find((each) => each.sessionId === sessionId)
  if (info === undefined) return null
  return {
    transcript: async () => {
      const [{ ClaudeHomeRegistry }, { claudeHomes }] = await Promise.all([import('../claude-home/registry'), import('../storage/vendor-homes')])
      return new ClaudeHomeRegistry({ homes: claudeHomes }).transcriptPath({ path: info.cwd, local: true }, info.sdkSessionId ?? sessionId)
    },
  }
}

/** What the hub's Session Nodes are read from: the app's NodeSessions and layout store, or a test's stand-ins. */
export interface AskNodeSources {
  list: (projectId: string) => readonly AskNodeView[]
  onView: (listener: (view: AskViewChange) => void) => () => void
  layout: () => Pick<LayoutStore, 'get' | 'onChange'>
}

const APP_NODE_SOURCES: AskNodeSources = {
  list: (projectId) => sharedNodeSessions().list(projectId),
  onView: onSessionNodeView,
  layout: layoutStore,
}

/**
 * The app's Session Nodes (worfy-project-panel ticket 08): their views from NodeSessions, archives from the layout store.
 * A view is published at every event of its Session; only a change of what the hub reads of it tells (askNodeChanges),
 * so the text of a streaming Session builds nothing.
 */
export function appAskNodes(app: AskNodeSources = APP_NODE_SOURCES): NonNullable<AppAskParts['nodes']> {
  return {
    list: app.list,
    archived: (projectId, nodeId) => {
      const node = app.layout().get(projectId).layout.nodes.find((each) => each.id === nodeId)
      return node !== undefined && isArchived(node)
    },
    onChange: (listener) => {
      const changes = askNodeChanges(listener)
      const stops = [
        app.onView(changes.view),
        app.layout().onChange((change) => {
          if (change.op.op === 'remove') changes.forget(change.op.id)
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
