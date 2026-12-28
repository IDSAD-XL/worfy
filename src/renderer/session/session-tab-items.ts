import { sessionStatus, worfySessionTitle, type HistoryTitle } from '../claude-home/session-nodes'
import type { Status } from '../theme/primitives'
import { STATE_CHIPS } from './format'
import type { OpenedSession } from './navigation'
import { isRunning } from './node-sessions'
import { pickerSession, UNREAD, type PickerInput } from './session-picker'
import { openedOf, tabKey, type SessionTab } from './session-tabs'

// What each tab over the Session view draws (SessionTabs.tsx, worfy-polish ticket 552): the name and the state of its
// Session as its Node shows them (session-picker.ts), and what a press on it opens. A transcript without a Node takes
// both from Claude Code's registry and history, as its read-only view does (ExternalSessionPanel.tsx). The name and the
// state of a Subagent are its Session's tree to tell, which only a component follows (SubagentTab).

/** The key of the Orchestrator's tab, which stands first and is no tab of the row (session-tabs.ts). */
export const ORCHESTRATOR_TAB = 'orchestrator'

export interface TabItem {
  key: string
  title: string
  chip: { status: Status; label: string }
  /** Its process runs: closing its tab stops nothing. */
  running: boolean
  /** What a press on it shows; null: the Project's Orchestrator, whose Node is not known yet. */
  opens: OpenedSession | null
  /** The Subagent whose window it is. */
  subagent?: { sessionId: string; agentId: string } | undefined
}

/** What the tabs are drawn from: the rows of «All Sessions», and the Vendor of a transcript the history gives one. */
export interface TabInput extends PickerInput {
  history: readonly (HistoryTitle & { vendor?: string | undefined })[]
}

/** The Orchestrator's tab. */
export function orchestratorItem(input: PickerInput): TabItem {
  const node = input.nodes.find((each) => each.kind === 'orchestrator')
  const entry = node === undefined ? null : pickerSession(node, input)
  if (entry === null) return { key: ORCHESTRATOR_TAB, title: 'Orchestrator', chip: UNREAD, running: true, opens: null }
  return { key: ORCHESTRATOR_TAB, title: entry.title, chip: entry.chip, running: true, opens: entry.opens }
}

export function tabItem(tab: SessionTab, input: TabInput): TabItem {
  const { projectId, nodes, sessionNodes, live, history } = input
  const key = tabKey(tab)
  const opens = openedOf(tab, projectId)
  const { sessionId, agentId } = tab
  if (agentId !== undefined && sessionId !== undefined) return { key, title: `Subagent ${agentId}`, chip: UNREAD, running: false, opens, subagent: { sessionId, agentId } }
  const node = nodes.find((each) => each.id === tab.nodeId)
  const entry = node === undefined ? null : pickerSession(node, input)
  if (entry !== null) return { key, title: entry.title, chip: entry.chip, running: entry.running, opens: entry.opens }
  // A Session of worfy with no transcript yet: just made, its Node still on the way from main, or closed before its first turn.
  if (sessionId === undefined) {
    const view = sessionNodes[tab.nodeId]
    return { key, title: worfySessionTitle(undefined, history), chip: view === undefined ? { status: 'ready', label: 'new' } : STATE_CHIPS[view.state], running: isRunning(view), opens }
  }
  const session = live?.find((each) => each.sessionId === sessionId)
  const recorded = history.find((each) => each.sessionId === sessionId)
  const vendor = recorded?.vendor ?? tab.vendor
  return {
    key,
    title: session?.name ?? recorded?.title ?? `Session ${sessionId.slice(0, 8)}`,
    // Codex does not say whether a thread still runs.
    chip: vendor !== undefined ? { status: 'done', label: 'unknown' } : live === undefined ? UNREAD : sessionStatus(session),
    running: session !== undefined,
    opens,
  }
}
