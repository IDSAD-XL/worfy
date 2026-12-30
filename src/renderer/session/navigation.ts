// Which view the window shows (Canvas or Session) and which Session the Session view is on. The
// toolbar's switch and a double click on a Session's Node (OrchestratorNode.tsx) both go through
// here; main.tsx hands the view to AppShell.
//
// The window starts on the view «Open worfy on» of Settings → General names (worfy-project-panel ticket 11): the
// Orchestrator's conversation — the Session view with nothing opened — by default, or the Canvas (startOn). The view
// belongs to the window, not to a Project: a change of Project keeps it.
//
// The Session view remembers the last Session opened in each Project, not one for the window
// (worfy-polish ticket 44): back in a Project, the Session tab shows that Project's last Session
// again. The memory lives as long as the window; what is saved is the row of tabs over the view
// (session-tabs.ts, worfy-polish ticket 552): every Session opened here gets a tab there. Once the Node
// of the Session shown is closed, archived or hidden, its tab leaves and the one next to it shows
// (SessionTabs.tsx, showInstead).
import { useEffect } from 'react'
import { create } from 'zustand'
import { isSourceNodeId, shownOnCanvas } from '../../shared/layout/derived'
import type { LayoutNode } from '../../shared/layout/types'
import { currentLayout, useLayout } from '../canvas/useLayout'
import { readSessionNodeData, readWorfySessionNodeData, SESSION_KIND } from '../claude-home/session-nodes'
import { OPEN_ON_DEFAULT, openOnOf, type OpenOn } from '../../shared/settings/app-settings'
import { hasPreloadBridge, invoke, subscribe } from '../ipc'
import { readOnlyNow } from '../projects/read-only-now'
import type { ShellView } from '../shell/Toolbar'
import { noteNodes, noteOpened } from './session-tabs'

/** The Node whose Session the Session view shows, and the Project it belongs to. */
export interface OpenedSession {
  nodeId: string
  projectId: string
  /**
   * A transcript shown read-only from its file (ExternalSessionPanel.tsx): a Session started outside
   * worfy, or with `agentId` one Subagent of any Session (ticket 15).
   */
  external?: { sessionId: string; agentId?: string | undefined } | undefined
  /** Open its Sequence view on a turn (worfy-agent-turn ticket 08): openSessionTurn. */
  turn?: OpenedTurn | undefined
}

/**
 * A moment of a Session's turn its Session view opens on, in the Sequence view (worfy-agent-turn ticket 08): Run
 * history's Links of an Orchestrator turn or an agent, the Span panel of Work track. The turn shown is the one whose
 * message of the person came last at or before `at`, brought into view at the section that holds `at`.
 */
export interface OpenedTurn {
  /** The moment, ms: the start of the turn or of the Subagent the person picked. */
  at: number
  /** Counts the asks: the same moment asked for again opens it again, after the person went elsewhere in the view. */
  seq: number
  /** Where «Back» of the Sequence view leads: the view it was opened from, by its name. Gone once used. */
  back?: { view: ShellView; name: string } | undefined
}

interface NavigationStore {
  view: ShellView
  /** The last Session opened in each Project, by Project id; none: the Session view shows the Project's Orchestrator. */
  opened: Readonly<Record<string, OpenedSession>>
  /**
   * Projects whose last Session was opened while its Node was not on the Canvas: no such Node in
   * the Layout (a transcript from the palette, a Node main had not sent yet), or one archived or
   * hidden (an old Session's Node the automatic archive took, opened from the palette or a
   * notification). The user asked for that Session, so it shows. Cleared once its Node is seen on
   * the Canvas, from when on its Node closed, archived or hidden means the Orchestrator.
   */
  offCanvas: Readonly<Record<string, true>>
}

export const useNavigation = create<NavigationStore>(() => ({ view: 'canvas', opened: {}, offCanvas: {} }))

/**
 * Whether the Canvas has been laid out once (worfy-project-panel ticket 11, the risks of the spec): shown, or laid out
 * unseen at the start of a window that opens on the conversation. Until then the shell keeps the Canvas view in the
 * layout, unseen and out of reach, instead of display:none — React Flow, a Terminal's xterm.js and a Browser's
 * <webview> measure a real box at their first layout, as in a window that starts on the Canvas (AppShell.tsx).
 */
export const useCanvasLaidOut = create<{ laidOut: boolean }>(() => ({ laidOut: false }))

/** Whether the start view is decided: main answered with «Open worfy on», or the person opened a view first. */
let startDecided = false

/** The views this window does not have now (offerView). */
const absent = new Set<ShellView>()

/** Shows `view`; the Canvas in the place of one the window does not have any more, whoever remembered it: Esc, a «Back». */
export function setView(view: ShellView): void {
  startDecided = true
  useNavigation.setState({ view: absent.has(view) ? 'canvas' : view })
}

/** Says whether the window has a view that is not there for everybody: without it nothing leads there, and the Canvas shows if it was on screen. */
export function offerView(view: ShellView, there: boolean): void {
  if (there) absent.delete(view)
  else absent.add(view)
  if (!there && useNavigation.getState().view === view) setView('canvas')
}

/** Whether the window's start view is decided (startOn); tests read it. */
export function startViewDecided(): boolean {
  return startDecided
}

/**
 * Shows the view the window starts on, «Open worfy on» of Settings → General (worfy-project-panel ticket 11, Q49): the
 * Session view — with nothing opened it shows the active Project's Orchestrator with its panel — or the Canvas. Once
 * per window, and not after the person has opened a view: the view they chose stays. A change of Project later never
 * changes the view.
 */
export function startOn(openOn: OpenOn): void {
  if (startDecided) return
  startDecided = true
  useNavigation.setState({ view: openOn === 'canvas' ? 'canvas' : 'session' })
}

let askedStartView = false

/**
 * Asks main once for «Open worfy on» and starts the window on it (startOn). Without the preload bridge (a unit test of a
 * component) nothing is asked and the window stays on the Canvas. A refusal of main leaves the default, the
 * Orchestrator's conversation.
 */
export function followStartView(): void {
  if (askedStartView || !hasPreloadBridge()) return
  askedStartView = true
  void invoke('appSettings.get').then((result) => {
    if (!result.ok) console.error('appSettings.get failed, the window starts on the default view:', result.error)
    startOn(result.ok ? openOnOf(result.value) : OPEN_ON_DEFAULT)
  })
}

/** The Canvas has been laid out once: from now on the shell hides it as any other view (useCanvasLaidOut). */
export function noteCanvasLaidOut(): void {
  if (!useCanvasLaidOut.getState().laidOut) useCanvasLaidOut.setState({ laidOut: true })
}

/** The views over the whole main area that Esc leaves: a Code story, the Runs view (Run history, Work track) and the Epic overview. */
export type ReturnableView = 'story' | 'history' | 'epic-overview'

/**
 * Who opened such a view: a view of worfy — the conversation of a Session, the Project panel, the Canvas, Pull
 * requests… — or something outside the views: the Command palette, a toast.
 */
export type OpenedFrom = 'view' | 'outside'

/**
 * Where Esc leads from each returnable view: the view shown when it was opened (worfy-project-panel ticket 10). Kept
 * beside the store, not in it: nothing draws it. The Session view keeps its Session and its panel's tab while hidden,
 * so going back to it shows them again.
 */
const returnTo = new Map<ReturnableView, ShellView>()

/**
 * Shows `view` and remembers where its Esc leads: back to the view shown now when a view opened it, to the Canvas — as
 * before ticket 10 — when the palette or a toast did. Opened again from inside itself (Work track's "Open Run"), it
 * keeps the place it was first opened from.
 */
export function openReturnable(view: ReturnableView, from: OpenedFrom = 'view'): void {
  const shown = useNavigation.getState().view
  if (from === 'outside') returnTo.set(view, 'canvas')
  else if (shown !== view) returnTo.set(view, shown)
  setView(view)
}

/**
 * Esc out of `view`: back where it was opened from, the Canvas when nothing is remembered. The place is used up, so a
 * story and Run history opened from each other never send Esc back and forth.
 */
export function leaveReturnable(view: ReturnableView): void {
  const back = returnTo.get(view) ?? 'canvas'
  returnTo.delete(view)
  setView(back)
}

/** Forgets every place Esc would go back to; tests start from here. */
export function forgetReturnPlaces(): void {
  returnTo.clear()
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const rest = { ...record }
  delete rest[key]
  return rest
}

const onCanvas = (opened: OpenedSession, nodes: readonly LayoutNode[] | undefined): boolean => {
  const node = nodes?.find((each) => each.id === opened.nodeId)
  return node !== undefined && shownOnCanvas(node)
}

/** Clears the Project's `offCanvas` once its last Session's Node is on the Canvas in `nodes`; its tabs note their Nodes. */
function noteLayout(projectId: string, nodes: readonly LayoutNode[] | undefined): void {
  noteNodes(projectId, nodes)
  const { opened, offCanvas } = useNavigation.getState()
  const last = opened[projectId]
  if (offCanvas[projectId] === true && last !== undefined && onCanvas(last, nodes)) useNavigation.setState((state) => ({ offCanvas: without(state.offCanvas, projectId) }))
}

let following = false

/**
 * Follows every Layout change, whichever Project and view the window shows: a Node that comes onto
 * the Canvas and goes again while the Session view of its Project is not drawn still counts.
 */
function followLayouts(): void {
  if (following) return
  following = true
  try {
    subscribe('layout.changed', (change) => noteLayout(change.projectId, change.layout.nodes))
  } catch (error) {
    following = false
    console.error('layout.changed: cannot subscribe', error)
  }
}

/** The store with `opened` as the last Session of the Project; null: none, its Orchestrator. */
function shows(state: NavigationStore, projectId: string, opened: OpenedSession | null): Pick<NavigationStore, 'opened' | 'offCanvas'> {
  if (opened === null) return { opened: without(state.opened, projectId), offCanvas: without(state.offCanvas, projectId) }
  const placed = onCanvas(opened, currentLayout(projectId)?.nodes)
  if (!placed) followLayouts()
  return {
    opened: { ...state.opened, [projectId]: opened },
    offCanvas: placed ? without(state.offCanvas, projectId) : { ...state.offCanvas, [projectId]: true },
  }
}

/**
 * Shows the Session view on the Session behind a Node, the last one of its Project from now on, on a
 * tab of its own (session-tabs.ts), and tells main the user opened it: a `touch` of the Node, so the automatic archive leaves it for
 * a while (ADR-0076, point 2). Not from a read-only screen, which writes nothing, and not for a
 * Subagent's Node, which the Layout does not keep. The touch is sent without a screen: it is no
 * step of the undo history.
 */
export function openSession(opened: OpenedSession): void {
  startDecided = true
  noteOpened(opened, currentLayout(opened.projectId)?.nodes)
  useNavigation.setState((state) => ({ view: 'session', ...shows(state, opened.projectId, opened) }))
  if (readOnlyNow() !== null || isSourceNodeId(opened.nodeId)) return
  void invoke('layout.apply', { projectId: opened.projectId, op: { op: 'touch', id: opened.nodeId } }).catch(() => undefined)
}

/**
 * What the Session view of a Project shows from now on, in the place of a Session whose tab went (SessionTabs.tsx):
 * another tab's Session, or null, its Orchestrator. The view on screen stays, and main hears nothing: the person did not
 * open it.
 */
export function showInstead(projectId: string, opened: OpenedSession | null): void {
  useNavigation.setState((state) => shows(state, projectId, opened))
}

let turnAsks = 0

/**
 * Shows the Session view on `opened` in its Sequence view at the moment `at` of a turn (OpenedTurn), with «Back» to
 * the view shown now, called `backName` — none when the Session view itself asks.
 */
export function openSessionTurn(opened: OpenedSession, at: number, backName: string): void {
  const from = useNavigation.getState().view
  turnAsks += 1
  openSession({ ...opened, turn: from === 'session' ? { at, seq: turnAsks } : { at, seq: turnAsks, back: { view: from, name: backName } } })
}

/** «Back» of the Sequence view opened on a turn: to the view it was opened from, once; the Session keeps its turn. */
export function backFromTurn(projectId: string): void {
  const opened = useNavigation.getState().opened[projectId]
  const back = opened?.turn?.back
  if (opened?.turn === undefined || back === undefined) return
  const turn = { at: opened.turn.at, seq: opened.turn.seq }
  useNavigation.setState((state) => ({ opened: { ...state.opened, [projectId]: { ...opened, turn } } }))
  setView(back.view)
}

/**
 * The Session the Session view shows in a Project: its last opened one while that Session's Node
 * is on the Canvas — for a Subagent's window and a transcript, the Node it was opened on — else
 * null, the Project's Orchestrator. A Session opened while its Node was off the Canvas
 * (`offCanvas`) shows until its Node is seen on the Canvas. Before the Layout has come (`nodes`
 * undefined) there is nothing to judge by, and the last Session shows.
 */
export function shownSession(opened: OpenedSession | undefined, nodes: readonly LayoutNode[] | undefined, offCanvas: boolean): OpenedSession | null {
  if (opened === undefined) return null
  if (nodes === undefined || offCanvas) return opened
  return onCanvas(opened, nodes) ? opened : null
}

/** shownSession() of a Project, kept up with its Layout; what a click on the Session tab shows. */
export function useOpenedSession(projectId: string): OpenedSession | null {
  const opened = useNavigation((store) => store.opened[projectId])
  const offCanvas = useNavigation((store) => store.offCanvas[projectId] === true)
  const nodes = useLayout(projectId).state?.layout.nodes
  // A Layout read with `layout.get` (no change event) may show the Node on the Canvas as well.
  useEffect(() => { noteLayout(projectId, nodes) }, [projectId, nodes, opened, offCanvas])
  return shownSession(opened, nodes, offCanvas)
}

/**
 * What a double click on a Layout Node opens (OrchestratorNode.tsx, SessionNode.tsx), for the
 * tabs of the Session view and the sidebar's rows in the Session view: the Orchestrator; a Session worfy runs
 * on its Node live while it runs (`running`), else read-only from the transcript it saved; a
 * Session started outside worfy read-only. null for any other Node, and for a Session Node that
 * never had a Session.
 */
export function nodeSession(node: LayoutNode, projectId: string, running: boolean): OpenedSession | null {
  if (node.kind === 'orchestrator') return { nodeId: node.id, projectId }
  if (node.kind !== SESSION_KIND) return null
  const own = readWorfySessionNodeData(node.data)
  if (own !== null) {
    if (running) return { nodeId: node.id, projectId }
    return own.sessionId === undefined ? null : { nodeId: node.id, projectId, external: { sessionId: own.sessionId } }
  }
  const external = readSessionNodeData(node.data)
  return external === null ? null : { nodeId: node.id, projectId, external: { sessionId: external.sessionId } }
}

/**
 * The palette's "Go to Orchestrator": shows the Session view with nothing opened in the Project —
 * the view shows its Orchestrator — and asks main to open it. The Session view asks only when it mounts
 * or the Project changes, so an Orchestrator that failed to start or closed since would stay down;
 * `orchestrator.open` starts it again, and changes nothing while its Session runs or starts
 * (src/main/agent/orchestrator.ts, open). Resolves to the reason when main refuses.
 */
export async function openOrchestrator(projectId: string): Promise<string | undefined> {
  startDecided = true
  useNavigation.setState((state) => ({ view: 'session', ...shows(state, projectId, null) }))
  // A read-only screen (worfy-link ticket 25) only shows the Orchestrator: starting it is a write.
  if (readOnlyNow() !== null) return undefined
  const result = await invoke('orchestrator.open', { projectId })
  return result.ok ? undefined : result.error
}

/** Where a Subagent's window is: the Node it was opened on, its Project and its Session. */
export interface SubagentPlace {
  nodeId: string
  projectId: string
  sessionId: string
}

/**
 * The Session a Subagent belongs to: live when worfy runs it on the Node (the Orchestrator, a
 * Session Node), else read-only from its transcript — a Session started outside worfy, or a worfy
 * one that no longer runs.
 */
export function subagentSession({ nodeId, projectId, sessionId }: SubagentPlace, live: boolean): OpenedSession {
  return live ? { nodeId, projectId } : { nodeId, projectId, external: { sessionId } }
}

/**
 * Where "Back" leads from a Subagent's window: its parent, not the place it was opened from. A
 * nested Subagent goes to the window of the Subagent that started it, any other to its Session.
 */
export function subagentParent(place: SubagentPlace, parentAgentId: string | null, live: boolean): OpenedSession {
  if (parentAgentId !== null) return { nodeId: place.nodeId, projectId: place.projectId, external: { sessionId: place.sessionId, agentId: parentAgentId } }
  return subagentSession(place, live)
}
