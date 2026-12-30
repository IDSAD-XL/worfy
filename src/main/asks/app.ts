// The app's hub of Asks (worfy-project-panel ticket 04): the hub (hub.ts) over its sources (sources.ts) made of the
// app's own parts — the Project list, the SessionRegistry, the workflow hub, the PR inbox reader, the Acceptance
// service, the Autopilot and its journal, the Schedule store, the Session Nodes and the layout. src/main/ipc/asks.ts
// serves it to the windows.
import type { AgentEvent } from '../../shared/agent/events'
import { ORCHESTRATOR_TITLE } from '../../shared/asks/asks'
import { ORCHESTRATOR_KIND } from '../../shared/ipc/orchestrator'
import { SESSION_NODE_KIND, sessionNodeId } from '../../shared/ipc/sessions'
import { isArchived, type LayoutNode } from '../../shared/layout/types'
import { mainThreadEvents } from '../../shared/transcript/parse'
import { UNNAMED_VENDOR, type VendorId } from '../../shared/vendors/vendor'
import { onSessionNodeView, sharedNodeSessions } from '../agent/app-node-sessions'
import { sharedOrchestrators } from '../agent/app-orchestrators'
import { sharedRegistry } from '../agent/app-registry'
import type { SessionRegistry } from '../agent/session'
import { onJournalLine, readNewestRun } from '../autopilot/journal'
import { onAutopilotState } from '../autopilot/state-listeners'
import { appPrInboxSource } from '../ipc/pr-inbox'
import { workflowHub } from '../ipc/workflow'
import { layoutStore, type LayoutStore } from '../layout/store'
import { projectStore } from '../projects/store'
import { scheduleStore } from '../schedules/store'
import type { HistoryPart } from '../vendors/history'
import { HistoryReads } from './history-reads'
import { AsksHub } from './hub'
import type { PollHistory } from './session-polls'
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
    // The registry and the list of the Codex threads of the Canvas itself: what they have read is not read again.
    titles: { read: async (root, session) => (await import('../ipc/claude-home')).appSessionTitle(root, session) },
    now: () => Date.now(),
  }
}

/** The history part of the driver of `vendor`, loaded when its first history is read for a round of questions. */
const vendorHistory = async (vendor: VendorId): Promise<Pick<HistoryPart, 'read'>> => (await import('../vendors/registry')).vendorDriver(vendor).history

/** How long a history of Codex that could not be read is left alone: each read starts a process of its own, which may take 30 s to fail. */
export const CODEX_REST_MS = 60_000

/** The reads of the histories of Codex: two at a time, each a process of its own. */
const codexReads = new HistoryReads<AgentEvent[] | null>(2)

/** The history of a live Session of the app. */
const appPollHistory: NonNullable<AppAskParts['pollHistory']> = (sessionId) => pollHistoryOf(sharedRegistry(), sessionId)

/**
 * The history of a live Session of `sessions`, for a round of questions: the transcript of Claude Code, as Resume finds it
 * (the readers of the Claude home are loaded when the first one is read), or the events Codex gives of its thread.
 */
export function pollHistoryOf(sessions: Pick<SessionRegistry, 'find' | 'vendorOf'>, sessionId: string, historyOf = vendorHistory): PollHistory | null {
  const session = sessions.find(sessionId)
  const vendor = session && sessions.vendorOf(session)
  if (session === undefined || vendor === undefined) return null
  const info = session.info()
  if (vendor !== 'claude') {
    const { sdkSessionId: id, cwd } = info
    // The Session may have ended while its read waited.
    const read = async (thread: string): Promise<AgentEvent[] | null> => (session.state === 'closed' ? null : mainThreadEvents(await (await historyOf(vendor)).read(thread, cwd)))
    // Codex has no thread to read before the first turn, and says so with an error.
    return { restMs: CODEX_REST_MS, transcript: () => (id === null ? Promise.resolve(null) : codexReads.read(id, () => read(id))) }
  }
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
  /** The id of the live Session of the Project's Orchestrator; null without one. */
  orchestrator: (projectId: string) => string | null
}

const APP_NODE_SOURCES: AskNodeSources = {
  list: (projectId) => sharedNodeSessions().list(projectId),
  onView: onSessionNodeView,
  layout: layoutStore,
  orchestrator: (projectId) => sharedOrchestrators().liveSession(projectId)?.id ?? null,
}

/**
 * The app's Session Nodes (worfy-project-panel ticket 08): their views from NodeSessions, archives from the layout store.
 * A view is published at every event of its Session; only a change of what the hub reads of it tells (askNodeChanges),
 * so the text of a streaming Session builds nothing.
 */
export function appAskNodes(app: AskNodeSources = APP_NODE_SOURCES): NonNullable<AppAskParts['nodes']> {
  /** The Session's Node, found as the window finds it (sessionNodeOf, src/renderer/project-panel/in-work-sources.ts): the one that names the Session, the one its view is of, else the one a window made for it. */
  const nodeOf = (projectId: string, sessionId: string): LayoutNode | undefined => {
    const { nodes } = app.layout().get(projectId).layout
    const naming = nodes.find((node) => node.data.sessionId === sessionId)
    if (naming !== undefined) return naming
    const id = app.list(projectId).find((view) => view.sessionId === sessionId || view.sdkSessionId === sessionId)?.nodeId ?? sessionNodeId(sessionId)
    return nodes.find((node) => node.id === id)
  }
  return {
    list: app.list,
    archived: (projectId, nodeId) => {
      const node = app.layout().get(projectId).layout.nodes.find((each) => each.id === nodeId)
      return node !== undefined && isArchived(node)
    },
    name: (projectId, sessionId) => {
      if (app.orchestrator(projectId) === sessionId) return ORCHESTRATOR_TITLE
      const node = nodeOf(projectId, sessionId)
      if (node?.kind === ORCHESTRATOR_KIND) return ORCHESTRATOR_TITLE
      return typeof node?.data.name === 'string' && node.data.name !== '' ? node.data.name : null
    },
    saved: (projectId, sessionId) => {
      const { sessionId: id, vendor } = nodeOf(projectId, sessionId)?.data ?? {}
      return typeof id === 'string' && id !== '' ? { vendor: typeof vendor === 'string' ? vendor : UNNAMED_VENDOR, id } : null
    },
    onChange: (listener) => {
      const changes = askNodeChanges(listener)
      const stops = [
        app.onView(changes.view),
        app.layout().onChange(({ op, projectId }) => {
          if (op.op === 'remove') changes.forget(op.id)
          const named = (op.op === 'create' && op.node.kind === SESSION_NODE_KIND) || (op.op === 'patchData' && 'name' in op.data)
          if (named || op.op === 'archive' || op.op === 'restore') listener(projectId)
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
