// The row of tabs over the Session view (SessionTabs.tsx, worfy-polish ticket 552): which Sessions of each Project the
// person has open, in the order they were opened, as the open files of an IDE. The Orchestrator is not in it: its tab
// always stands first and cannot be closed.
//
// - Every Session shown in full gets a tab (openSession in navigation.ts calls noteOpened): one started by worfy, one
//   from a terminal, a transcript from the palette, a Subagent's window. Opened again, it keeps the tab it has.
// - One Session has one tab: a transcript opened by its id belongs to the Node that names the Session, once the Layout
//   has one (canonical).
// - A tab is closed by the person (closeTab), or leaves with its Node: a Node removed, archived or hidden takes its tab
//   along (withoutGone). A Session opened while its Node was not on the Canvas (from the palette, a notification) keeps
//   its tab until that Node was seen there (`placed`), as the Session view itself judges it (navigation.ts, offCanvas).
//   A Node that comes back brings no tab: the Session is in «All Sessions» again.
// - Kept like the other choices of the Session view (transcript-view.ts): in this window's localStorage, which lives in
//   userData, worfy's data folder (ADR-0005). So the row survives a restart, and a window on a Linked machine keeps its
//   row on this Machine, under that Machine's id, and writes nothing to the other one. A window has its own row while it
//   is open; the next one starts from the row changed last.
// - Until a Project has a saved row the window makes the first one: the Sessions that run now (startRow). Nothing is
//   saved before that. A saved row that does not read is no row; an entry that does not read is left out.
import { create } from 'zustand'
import { z } from 'zod'
import { shownOnCanvas } from '../../shared/layout/derived'
import type { LayoutNode } from '../../shared/layout/types'
import { windowMachine } from '../ipc'
import type { OpenedSession } from './navigation'

const PREFIX = 'worfy.session.tabs:'

const sessionTabSchema = z.object({
  /** The Node the Session was opened on: its own, or for a Subagent's window its Session's. */
  nodeId: z.string().min(1),
  /** The transcript it was opened on; none for a Session worfy ran then. */
  sessionId: z.string().min(1).optional(),
  /** The Subagent whose window it is. */
  agentId: z.string().min(1).optional(),
  /** Its Node was seen on the Canvas: from then on the tab goes when the Node does. */
  placed: z.literal(true).optional(),
  /** The Vendor of a transcript the Claude home does not record (a Codex thread). */
  vendor: z.string().min(1).optional(),
})
export type SessionTab = z.output<typeof sessionTabSchema>

interface Row {
  tabs: readonly SessionTab[]
  /** Whether the Project has a row of its own; until then `tabs` are the ones opened before the first row was made. */
  started: boolean
}

export const storageKey = (projectId: string): string => {
  const machine = windowMachine()
  return `${PREFIX}${machine === null ? '' : `${machine}/`}${projectId}`
}

/** A saved row; null when there is none to read. */
export function parseTabs(saved: string | null): SessionTab[] | null {
  if (saved === null) return null
  let value: unknown
  try {
    value = JSON.parse(saved)
  } catch {
    return null
  }
  if (!Array.isArray(value)) return null
  return value.flatMap((each) => {
    const tab = sessionTabSchema.safeParse(each)
    return tab.success ? [tab.data] : []
  })
}

function read(projectId: string): Row {
  let saved: string | null = null
  try {
    saved = globalThis.localStorage?.getItem(storageKey(projectId)) ?? null
  } catch {
    // A storage that cannot be read holds no row.
  }
  const tabs = parseTabs(saved)
  return { tabs: tabs ?? [], started: tabs !== null }
}

function write(projectId: string, tabs: readonly SessionTab[]): void {
  try {
    globalThis.localStorage?.setItem(storageKey(projectId), JSON.stringify(tabs))
  } catch (error) {
    // Full or refused: the row holds in this window while it is open.
    console.error('[session-tabs] the row of tabs could not be saved', error)
  }
}

/** The rows this window changed; a Project without one here has the saved row. */
const useRows = create<Readonly<Record<string, Row>>>(() => ({}))
/** The saved rows read so far: read once, so a render gets the same object each time. */
const saved = new Map<string, Row>()

function rowOf(rows: Readonly<Record<string, Row>>, projectId: string): Row {
  const changed = rows[projectId]
  if (changed !== undefined) return changed
  let row = saved.get(projectId)
  if (row === undefined) {
    row = read(projectId)
    saved.set(projectId, row)
  }
  return row
}

export const useRow = (projectId: string): Row => useRows((rows) => rowOf(rows, projectId))

/** The tabs of a Project now, without the Orchestrator's. */
export const tabsNow = (projectId: string): readonly SessionTab[] => rowOf(useRows.getState(), projectId).tabs

function setRow(projectId: string, tabs: readonly SessionTab[], started: boolean): void {
  const before = rowOf(useRows.getState(), projectId)
  if (tabs === before.tabs && started === before.started) return
  useRows.setState({ [projectId]: { tabs, started } })
  if (started) write(projectId, tabs)
}

/** Changes the tabs of a Project; the same array back changes nothing. */
export function changeTabs(projectId: string, change: (tabs: readonly SessionTab[]) => readonly SessionTab[]): void {
  const row = rowOf(useRows.getState(), projectId)
  setRow(projectId, change(row.tabs), row.started)
}

/** What a tab opens. */
export function openedOf(tab: SessionTab, projectId: string): OpenedSession {
  const { nodeId, sessionId, agentId } = tab
  return { nodeId, projectId, ...(sessionId === undefined ? {} : { external: { sessionId, ...(agentId === undefined ? {} : { agentId }) } }) }
}

/** The key of a tab: its Node, or the Subagent whose window it is. */
export const tabKey = ({ nodeId, agentId }: Pick<SessionTab, 'nodeId' | 'agentId'>): string => (agentId === undefined ? nodeId : `agent:${nodeId}/${agentId}`)

/** The Node a Session belongs to: the one it was opened on, or, when the Layout has no such Node, the one that names its transcript. */
function nodeOf({ nodeId, sessionId }: SessionTab, nodes: readonly LayoutNode[] | undefined): string {
  if (nodes === undefined || sessionId === undefined || nodes.some((node) => node.id === nodeId)) return nodeId
  return nodes.find((node) => node.data.sessionId === sessionId)?.id ?? nodeId
}

/** The tab of what the Session view shows, on the Node its Session has in `nodes`. */
export function tabOf(opened: OpenedSession, nodes: readonly LayoutNode[] | undefined): SessionTab {
  const { sessionId, agentId } = opened.external ?? {}
  const tab: SessionTab = { nodeId: opened.nodeId, ...(sessionId === undefined ? {} : { sessionId }), ...(agentId === undefined ? {} : { agentId }) }
  const nodeId = nodeOf(tab, nodes)
  return nodeId === tab.nodeId ? tab : { ...tab, nodeId }
}

const onCanvas = (nodeId: string, nodes: readonly LayoutNode[] | undefined): boolean => nodes?.some((node) => node.id === nodeId && shownOnCanvas(node)) === true

/** The Session view shows `opened`: its Session gets a tab at the end of the row, or keeps the one it has. */
export function noteOpened(opened: OpenedSession, nodes: readonly LayoutNode[] | undefined): void {
  const found = tabOf(opened, nodes)
  const tab: SessionTab = onCanvas(found.nodeId, nodes) ? { ...found, placed: true } : found
  const key = tabKey(tab)
  changeTabs(opened.projectId, (tabs) => {
    const at = tabs.findIndex((each) => tabKey(each) === key)
    if (at === -1) return [...tabs, tab]
    const before = tabs[at]!
    return sameTab(before, tab) ? tabs : tabs.with(at, before.vendor === undefined ? tab : { ...tab, vendor: before.vendor })
  })
}

const sameTab = (a: SessionTab, b: SessionTab): boolean => a.nodeId === b.nodeId && a.sessionId === b.sessionId && a.agentId === b.agentId && a.placed === b.placed

/**
 * The tab of what the Session view shows. A transcript opened by its id is on the tab of the Node its Session has got since:
 * found by that id when the Layout has the Node no more.
 */
export function tabShowing(tabs: readonly SessionTab[], opened: OpenedSession, nodes: readonly LayoutNode[] | undefined): SessionTab | undefined {
  const { nodeId, sessionId, agentId } = tabOf(opened, nodes)
  const key = tabKey({ nodeId, agentId })
  return tabs.find((tab) => tabKey(tab) === key) ?? tabs.find((tab) => sessionId !== undefined && tab.sessionId === sessionId && tab.agentId === agentId)
}

/**
 * The tabs on the Nodes the Layout has now: a transcript whose Session has a Node since takes that Node, a second tab of
 * one Session joins the first and leaves it its transcript, a Node seen on the Canvas is noted (`placed`), and the Orchestrator's own is left out.
 */
export function canonical(tabs: readonly SessionTab[], nodes: readonly LayoutNode[]): readonly SessionTab[] {
  const orchestrator = nodes.find((node) => node.kind === 'orchestrator')?.id
  const kept = new Map<string, SessionTab>()
  let changed = false
  for (const tab of tabs) {
    const nodeId = nodeOf(tab, nodes)
    const placed = tab.placed === true || onCanvas(nodeId, nodes)
    const next = nodeId === tab.nodeId && placed === (tab.placed === true) ? tab : { ...tab, nodeId, ...(placed ? { placed: true as const } : {}) }
    const key = tabKey(next)
    if (next !== tab || kept.has(key) || key === orchestrator) changed = true
    const first = kept.get(key)
    if (key !== orchestrator) kept.set(key, first === undefined ? next : { ...next, ...first })
  }
  return changed ? [...kept.values()] : tabs
}

/** Whether a tab's Node was on the Canvas and is not now: removed, archived or hidden. */
const isGone = (tab: SessionTab, nodes: readonly LayoutNode[]): boolean => tab.placed === true && !onCanvas(tab.nodeId, nodes)

/** The tabs without those whose Node left the Canvas. */
export function withoutGone(tabs: readonly SessionTab[], nodes: readonly LayoutNode[]): readonly SessionTab[] {
  return tabs.some((tab) => isGone(tab, nodes)) ? tabs.filter((tab) => !isGone(tab, nodes)) : tabs
}

/** Notes the Nodes of a Project's tabs that are on the Canvas in `nodes`: navigation.ts, for every Layout it follows. */
export function noteNodes(projectId: string, nodes: readonly LayoutNode[] | undefined): void {
  if (nodes !== undefined) changeTabs(projectId, (tabs) => canonical(tabs, nodes))
}

/** Notes the Vendor of the transcripts the history gives one: the Claude home cannot say whether such a transcript is there. */
export function noteVendors(projectId: string, history: readonly { sessionId: string; vendor?: string | undefined }[]): void {
  changeTabs(projectId, (tabs) => {
    const vendorOf = (tab: SessionTab) => (tab.sessionId === undefined ? undefined : history.find((each) => each.sessionId === tab.sessionId)?.vendor)
    const fresh = (tab: SessionTab) => { const vendor = vendorOf(tab); return vendor !== undefined && vendor !== tab.vendor }
    return tabs.some(fresh) ? tabs.map((tab) => (fresh(tab) ? { ...tab, vendor: vendorOf(tab) } : tab)) : tabs
  })
}

/**
 * The tab shown after `key` leaves the row for `rest`: the one right of it, else the one left of it; null — the
 * Orchestrator, which stands before them all.
 */
export function neighbour(tabs: readonly SessionTab[], key: string, rest: readonly SessionTab[]): SessionTab | null {
  const at = tabs.findIndex((tab) => tabKey(tab) === key)
  const stays = (tab: SessionTab): boolean => tabKey(tab) !== key && rest.some((each) => tabKey(each) === tabKey(tab))
  return tabs.slice(at + 1).find(stays) ?? tabs.slice(0, Math.max(at, 0)).findLast(stays) ?? null
}

export function closeTab(projectId: string, key: string): void {
  changeTabs(projectId, (tabs) => (tabs.some((tab) => tabKey(tab) === key) ? tabs.filter((tab) => tabKey(tab) !== key) : tabs))
}

/** The first row of a Project: the Sessions that run, then what was opened in this window before; saved from now on. */
export function startRow(projectId: string, running: readonly SessionTab[]): void {
  const row = rowOf(useRows.getState(), projectId)
  if (row.started) return
  const keys = new Set(running.map(tabKey))
  setRow(projectId, [...running, ...row.tabs.filter((tab) => !keys.has(tabKey(tab)))], true)
}
