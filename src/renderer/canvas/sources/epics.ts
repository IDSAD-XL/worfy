// The Epic frames and their Tickets on the Canvas, computed from the Project's workflow model
// (renderer/workflow/useWorkflow.ts): the places inside a frame by ELK in a Web Worker
// (elk/client.ts, ADR-0037), and by the synchronous epic-layout.ts until ELK's first answer for the
// Epic. None of them is a Layout Node: the Layout keeps, per Epic, one Node of kind `epic-frame`
// with what the user changed by hand —
//
//   id   `epic:<epic>`, locked, w = h = 1 (not drawn)
//   x, y           the frame's offset from its automatic place
//   data.collapsed the frame was collapsed or opened by the user (absent, or null after ⌘Z of the
//                  first collapse: the default, collapsed only when every Ticket is done)
//
// so a recomputed place keeps the user's shift, and nothing about the workflow is copied into the
// Layout. The Node is created the first time the user changes something about the Epic; each such
// change — a drag of the frame, its collapse button — is a step of the ⌘Z history. Tickets
// are not dragged (ADR-0037): the frame moves only as a whole, by its header. Older Layouts kept
// Tickets' offsets as `data["offset:<NN>"]`; main drops them when it reads the file
// (src/main/layout/upgrade.ts).
//
// The frames stand in a strip of K columns (ADR-0075, ../epic-arrangement.ts). Their order and K
// come from one more invisible Node, `epic-arrangement`, so every screen of the Project draws the
// same strip. A screen that may change the Layout writes it on its own, past the ⌘Z history
// (ADR-0016, ../arrangement-record.ts): on the first opening of the Project in a day (order "active first" and K afresh) and
// when the hysteresis lets K change. "Re-pack" writes it as the user's gesture, one step of ⌘Z. A
// read-only screen (ADR-0066) writes nothing and draws from the record as it is.
//
// An Epic whose every Ticket is done and whose frame is collapsed is not in the strip: it is a chip
// on the done shelf under it (ADR-0075, point 5), one more Node this source draws and the Layout
// does not keep (`done-shelf`, ../nodes/DoneShelfNode.tsx). A click on the chip opens the frame, as
// its collapse button does, and the frame goes to the end of the strip's order.
import { useEffect, useMemo, useRef } from 'react'
import { useReactFlow, useStore, useStoreApi } from '@xyflow/react'
import { create } from 'zustand'
import { DONE_SHELF_ID, DONE_SHELF_KIND, EPIC_ARRANGEMENT_ID, EPIC_ARRANGEMENT_KIND, EPIC_FRAME_KIND, TICKET_KIND, epicNodeId, onThePlane, ticketNodeId } from '../../../shared/layout/derived'
import { ZOOM_MAX, ZOOM_MIN, type Layout, type LayoutNode, type LayoutOpInput } from '../../../shared/layout/types'
import type { Epic, Ticket, WorkflowModel } from '../../../shared/workflow/types'
import { useSideEffectsMarks } from '../../autopilot/unknown-side-effects'
import { drawnUnderTagFilter, useCanvasRequests } from '../../find/canvas-requests'
import { useProjects } from '../../projects/useProjects'
import { usePipeline } from '../../pipeline/usePipeline'
import { useTicketReturns } from '../../pipeline/useTicketReturns'
import { usePrInbox } from '../../pr-inbox/usePrInbox'
import { isFieldTarget } from '../../shortcuts/match'
import { openLayers } from '../../theme/open-layers'
import { showToast } from '../../toast/toasts'
import { useWorkflow } from '../../workflow/useWorkflow'
import { limitsLinesOf, useLimitsLedger } from '../badges/limits-share'
import { reviewChipsOf } from '../badges/review-threads'
import { useProjectRepos } from '../badges/use-checks'
import { elkEngine, elkKey, requestEpicLayout, useElkAnswers, type ElkAnswer, type ElkRequest } from '../elk/client'
import { arrangementOf, setArrangement, useArrangementUpkeep } from '../arrangement-record'
import { canvasSize, centreOn } from '../centre-on'
import { followedOf, followRequest, sameRect } from '../follow-request'
import { arrange, orderFor, readArrangement, stripSize } from '../epic-arrangement'
import {
  defaultCollapsed,
  epicColumns,
  layoutEpic,
  layoutShelf,
  onDoneShelf,
  placeStrip,
  progressOf,
  SHELF_CHIP_HEIGHT,
  TICKET_WIDTH,
  cardHeights,
  type CardContext,
  type EpicLayout,
  type Offset,
  type PlacedChip,
  type PlacedTicket,
  type Point,
  type Progress,
  type Rect,
  type ShelfLayout,
} from '../epic-layout'
import type { NodeDrop, NodeSource, NodeSourceContext } from '../extensions'
import { grouped, type Group } from '../history'
import type { CanvasFlowNode } from '../nodes'
import { useTicketsWithAgentLine } from '../ticket-agent-line'
import { pad, waitingOnOf } from '../ticket-card'
import { applyLayoutOp, currentLayout, type LayoutOps } from '../useLayout'
import { agentNodes } from './workflow-bindings'

// The kinds and ids are shared with main: the canvas tools must not list or move these Nodes.
export { DONE_SHELF_ID, DONE_SHELF_KIND, EPIC_FRAME_KIND, TICKET_KIND, epicNodeId, ticketNodeId }

/** What an Epic frame Node carries in `data.node.data`. */
export interface EpicFrameData {
  [key: string]: unknown
  projectId: string
  root: string
  epic: Epic
  tickets: readonly Ticket[]
  layout: EpicLayout
  progress: Progress
  collapsed: boolean
  doneExpanded: boolean
  /** The frame's automatic place on the Canvas, without the manual offset. */
  auto: { x: number; y: number }
  /** The Layout already has the Epic's `epic-frame` Node. */
  saved: boolean
}

/** A chip of the done shelf: a done Epic, where the chip is on the shelf, and whether the Layout has its `epic-frame` Node. */
export interface ShelfChip extends PlacedChip {
  saved: boolean
}

/** What the done shelf Node carries in `data.node.data`. */
export interface DoneShelfData {
  [key: string]: unknown
  projectId: string
  /** In the order of ADR-0075, point 4: the record's order, then the Epics it does not have by name. */
  chips: readonly ShelfChip[]
}

/** What a Ticket Node carries in `data.node.data`. */
export interface TicketNodeData {
  [key: string]: unknown
  projectId: string
  root: string
  ticket: Ticket
  placed: PlacedTicket
  /** Blockers that are not done yet. */
  waitingOn: number[]
  saved: boolean
}

// ── state of the view that is not saved ─────────────────────────────────────

interface OpenStack {
  projectId: string
  epic: string
}

interface EpicsUiStore {
  /** The Epics whose done stack is open, in the order they were opened: Esc folds the last one of a Project. */
  openStacks: readonly OpenStack[]
  /** The last request to center the Canvas on a frame; `seq` makes a repeat a new request. */
  focus: { projectId: string; epic: string; seq: number } | null
  /** The last "Re-pack" asked for from outside the Canvas (the palette); `seq` makes a repeat a new request. */
  repack: { projectId: string; seq: number } | null
}

const NO_STACKS: readonly OpenStack[] = []
const useEpicsUi = create<EpicsUiStore>(() => ({ openStacks: NO_STACKS, focus: null, repack: null }))
const uiKey = (projectId: string, epic: string) => `${projectId}|${epic}`

/**
 * Opens or folds the done stack of an Epic frame. Opening puts the stack last in the order Esc
 * folds them, also when it was open already. Neither is a step of the ⌘Z history (worfy-week
 * ticket 08): the stack is a state of the view, like the viewport.
 */
export function setDoneStack(projectId: string, epic: string, open: boolean): void {
  useEpicsUi.setState((state) => {
    const others = state.openStacks.filter((stack) => stack.projectId !== projectId || stack.epic !== epic)
    const last = state.openStacks.at(-1)
    if (open && last?.projectId === projectId && last.epic === epic) return state
    if (!open && others.length === state.openStacks.length) return state
    return { openStacks: open ? [...others, { projectId, epic }] : others }
  })
}

/** Folds the done stack of the Project opened last; false when none of its stacks is open. */
export function foldLastDoneStack(projectId: string): boolean {
  const last = useEpicsUi.getState().openStacks.findLast((stack) => stack.projectId === projectId)
  if (last === undefined) return false
  setDoneStack(projectId, last.epic, false)
  return true
}

/** What the Esc check reads of a key press. */
export type EscapePress = Pick<KeyboardEvent, 'key' | 'defaultPrevented' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'target'>

/**
 * True when a press of Esc on the Canvas may fold the last open done stack: a bare Esc nobody
 * took, outside a field, with nothing selected on the Canvas — React Flow's Esc takes the
 * selection off first, and the active Node of worfy-week ticket 16 is always selected — and no
 * layer open — a dialog, a menu, a Select's list (theme/open-layers.ts) — as each of them closes on
 * the same press. The Canvas's key listener
 * (overlays/SelectionToolbar.tsx) adds that the Canvas is on screen and the press is on it.
 */
export function escapeFoldsDoneStack(event: EscapePress, selected: number, doc: ParentNode): boolean {
  if (event.key !== 'Escape' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
  if (selected > 0) return false
  // A field, as the Canvas's other keys see it.
  if (isFieldTarget(event.target)) return false
  return openLayers(doc).length === 0
}

/** The Epics of the Project whose done stack is open, in the order they were opened. */
export function openDoneStacks(projectId: string): string[] {
  return useEpicsUi
    .getState()
    .openStacks.filter((stack) => stack.projectId === projectId)
    .map((stack) => stack.epic)
}

/**
 * Folds the open stacks nobody sees: their frame is collapsed (by its chevron, by ⌘Z, or by
 * default once every Ticket is done) or has no done Ticket left. Otherwise Esc would fold an
 * invisible stack and do nothing the user can see.
 */
export function foldHiddenDoneStacks(projectId: string, nodes: readonly CanvasFlowNode[]): void {
  const open = new Set(openDoneStacks(projectId))
  for (const node of nodes) {
    // An Epic on the done shelf has no frame at all.
    if (node.type === DONE_SHELF_KIND) for (const chip of (node.data.node.data as DoneShelfData).chips) if (open.has(chip.epic)) setDoneStack(projectId, chip.epic, false)
    if (node.type !== EPIC_FRAME_KIND) continue
    const frame = node.data.node.data as EpicFrameData
    if (frame.doneExpanded && (frame.collapsed || !frame.tickets.some((ticket) => ticket.state === 'done'))) setDoneStack(projectId, frame.epic.epic, false)
  }
}

/** Centers the Canvas of the Project on the Epic's frame (the sidebar's Epics section). */
export function focusEpic(projectId: string, epic: string): void {
  useEpicsUi.setState(({ focus }) => ({ focus: { projectId, epic, seq: (focus?.seq ?? 0) + 1 } }))
}

/**
 * Calls `listener` at every request of focusEpic from now on, a repeated one too. Returns the
 * function that unsubscribes. Focus mode leaves on such a request: the Canvas it covers is asked
 * to show something (overlays/FocusEntry.tsx).
 */
export function onEpicFocusRequest(listener: () => void): () => void {
  return useEpicsUi.subscribe((state, previous) => {
    if (state.focus !== previous.focus || state.repack !== previous.repack) listener()
  })
}

// ── Nodes of other sources on the plane ─────────────────────────────────────

/**
 * Per Project and node source, where that source's Nodes are on the plane, in absolute canvas
 * units. A source whose Nodes are not in the Layout (the Subagent tree, sources/subagents.ts)
 * publishes them here, so the frames' column keeps clear of them too (ADR-0032).
 */
const usePlaneRects = create<Readonly<Record<string, Readonly<Record<string, readonly Rect[]>>>>>(() => ({}))
const NO_RECTS: readonly Rect[] = []

const sameRects = (a: readonly Rect[], b: readonly Rect[]): boolean =>
  a.length === b.length && a.every((rect, index) => rect.x === b[index]!.x && rect.y === b[index]!.y && rect.w === b[index]!.w && rect.h === b[index]!.h)

/** Replaces what node source `sourceId` has on the plane of a Project; nothing changes when the rectangles are the same. */
export function publishPlaneRects(projectId: string, sourceId: string, rects: readonly Rect[]): void {
  const current = usePlaneRects.getState()[projectId]?.[sourceId] ?? NO_RECTS
  if (sameRects(current, rects)) return
  usePlaneRects.setState((state) => ({ ...state, [projectId]: { ...state[projectId], [sourceId]: rects } }))
}

/** Every rectangle the other node sources published for the Project; the same array while none changed. */
function useDerivedRects(projectId: string): readonly Rect[] {
  const bySource = usePlaneRects((state) => state[projectId])
  return useMemo(() => (bySource ? Object.values(bySource).flat() : NO_RECTS), [bySource])
}

// ── what the Layout keeps ───────────────────────────────────────────────────

interface Saved {
  exists: boolean
  offset: Offset
  collapsed: boolean | undefined
}

function readSaved(node: LayoutNode | undefined): Saved {
  if (!node) return { exists: false, offset: { dx: 0, dy: 0 }, collapsed: undefined }
  const collapsed = typeof node.data.collapsed === 'boolean' ? node.data.collapsed : undefined
  return { exists: true, offset: { dx: node.x, dy: node.y }, collapsed }
}

const savedKey = (saved: Saved): string => JSON.stringify([saved.exists, saved.offset, saved.collapsed])

export interface EpicChange {
  /** The frame's new offset from its automatic place. */
  offset?: Offset
  collapsed?: boolean
}

/**
 * Saves a change the user made to an Epic frame — a drop, the collapse button — into its
 * `epic-frame` Node. It is the user's gesture, so it goes through `ops` and is a step of the ⌘Z
 * history (history.ts), part of `group` when the frame was dropped with a selection (worfy-week
 * ticket 08). The change is a `move` or a `patchData` of the Node, which ⌘Z reverts: the offset it
 * had, the `collapsed` it had (null when it had none, which readSaved() takes as the default).
 *
 * The first change of an Epic creates the Node before that, at offset (0, 0) and without data: the
 * frame shows exactly as without the Node, so the create is no step of its own, and the Node stays
 * when the change is undone. A create that lost a race to another one leaves the change to the Node
 * already there.
 */
export async function saveEpicChange(projectId: string, epic: string, exists: boolean, change: EpicChange, ops: LayoutOps, group?: Group): Promise<void> {
  const id = epicNodeId(epic)
  if (!exists) {
    const create: LayoutOpInput = { op: 'create', node: { id, kind: EPIC_FRAME_KIND, x: 0, y: 0, w: 1, h: 1, locked: true, data: {} } }
    await applyLayoutOp(projectId, create)
  }
  if (change.offset) await ops.apply({ op: 'move', id, x: change.offset.dx, y: change.offset.dy }, group)
  if (change.collapsed !== undefined) await ops.apply({ op: 'patchData', id, data: { collapsed: change.collapsed } }, group, { data: true })
}

/**
 * A click on a chip of the done shelf (ADR-0075, point 5): opens the Epic's frame as its collapse
 * button does (`collapsed = false`) and, when the Layout has the `epic-arrangement` record, writes
 * the Epic at the end of its order. So the frame opened last is last in the strip, whatever its
 * name: two Epics opened one after another keep the order of the clicks (an Epic the record lacks
 * would otherwise go among the new ones by name, epic-arrangement.ts orderFor). Both are one step
 * of ⌘Z: undone, the frame is collapsed again and back on the shelf, and the order is as it was.
 * Without a record there is no order to keep: the Epics go by name until one is written.
 */
export async function expandFromShelf(projectId: string, epic: string, exists: boolean, ops: LayoutOps): Promise<void> {
  await grouped(async (group) => {
    await saveEpicChange(projectId, epic, exists, { collapsed: false }, ops, group)
    const record = readArrangement(currentLayout(projectId)?.nodes.find((node) => node.id === EPIC_ARRANGEMENT_ID))
    if (record === null || record.order.at(-1) === epic) return
    const order = [...record.order.filter((each) => each !== epic), epic]
    await ops.apply({ op: 'patchData', id: EPIC_ARRANGEMENT_ID, data: { order } }, group, { data: true })
  })
}

/**
 * The collapse button of an Epic frame. Collapsing a frame whose Tickets are all done puts the Epic
 * on the done shelf (ADR-0075, point 5), so it also leaves the record's order, in the same step of
 * ⌘Z: undone, the frame is open again at the place it had, with the order as it was. Collapsing
 * any other frame, or expanding one, changes the frame only.
 */
export async function toggleFrame(projectId: string, epic: string, exists: boolean, collapsed: boolean, toShelf: boolean, ops: LayoutOps): Promise<void> {
  await grouped(async (group) => {
    await saveEpicChange(projectId, epic, exists, { collapsed }, ops, group)
    if (!collapsed || !toShelf) return
    const record = readArrangement(currentLayout(projectId)?.nodes.find((node) => node.id === EPIC_ARRANGEMENT_ID))
    if (record === null || !record.order.includes(epic)) return
    const order = record.order.filter((each) => each !== epic)
    await ops.apply({ op: 'patchData', id: EPIC_ARRANGEMENT_ID, data: { order } }, group, { data: true })
  })
}

// ── the strip's arrangement (ADR-0075, ../arrangement-record.ts) ───────────

/** Asks the Canvas of the Project to run "Re-pack" (the palette's command, ../arrangement-record.ts useRepack); the Canvas menu runs it itself. */
export function requestRepack(projectId: string): void {
  useEpicsUi.setState(({ repack: last }) => ({ repack: { projectId, seq: (last?.seq ?? 0) + 1 } }))
}

/** Carries out the palette's "Re-pack" for the Project with `run`, once per request. */
export function useRepackRequests(projectId: string, run: () => Promise<void>): void {
  const request = useEpicsUi((state) => state.repack)
  const handled = useRef(useEpicsUi.getState().repack?.seq ?? 0)
  useEffect(() => {
    if (!request || request.projectId !== projectId || request.seq <= handled.current) return
    handled.current = request.seq
    void run()
  }, [request, projectId, run])
}

// ── Nodes ───────────────────────────────────────────────────────────────────

const syntheticNode = (id: string, kind: string, x: number, y: number, w: number, h: number, data: Record<string, unknown>): LayoutNode => ({
  id,
  kind,
  x,
  y,
  w,
  h,
  hidden: false,
  locked: true,
  pinned: false,
  tags: [],
  data,
})

interface EpicEntry {
  inputs: {
    root: string
    epic: Epic
    tickets: readonly Ticket[]
    saved: string
    collapsed: boolean
    doneExpanded: boolean
    answer: ElkAnswer | undefined
    /** What the cards' heights depend on beyond the Tickets (`cardsKey`). */
    cards: string
  }
  layout: EpicLayout
  /** The frame's height with the done stack open: what the frames' column keeps free for it (ADR-0032). */
  reserve: number
  progress: Progress
  tickets: CanvasFlowNode[]
  frame: CanvasFlowNode | undefined
  frameData: EpicFrameData | undefined
  /** What to ask ELK for this Epic; null for a collapsed frame or one without Tickets, which ELK does not lay out. */
  request: ElkRequest | null
}

/**
 * A layout ELK made for earlier inputs, shown until the answer for the current ones: the Tickets
 * keep its places (ADR-0037), the ready Wave and "Needs attention" are the current ones, and a
 * Ticket that is gone is dropped with its routes. A Ticket that is new has no place in it and
 * waits for the answer.
 */
function keepPlaces(stale: EpicLayout, tickets: readonly Ticket[], cards: CardContext | undefined): EpicLayout {
  const nums = new Set(tickets.map((t) => t.num))
  const columns = epicColumns(tickets)
  const { ready, attention } = columns
  // A card is as tall as what it shows now: a longer title is not cut while ELK works.
  const heights = cardHeights(tickets, columns, cards)
  const kept = stale.tickets
    .filter((t) => nums.has(t.num))
    .map((t) => ({ ...t, height: heights.get(t.num) ?? t.height, ready: ready.has(t.num), attention: attention.get(t.num) ?? null }))
  const shown = new Set(kept.map((t) => t.num))
  const routes: Record<string, readonly Point[]> = {}
  for (const [key, route] of Object.entries(stale.routes)) {
    const [blocker, blocked] = key.split('->').map(Number)
    if (shown.has(blocker!) && shown.has(blocked!)) routes[key] = route
  }
  return { ...stale, tickets: kept, readyCount: kept.filter((t) => t.ready).length, routes }
}

/** The layout a frame shows, and the height the frames' column keeps free for it (ADR-0032). */
function frameLayout(
  tickets: readonly Ticket[],
  name: string,
  collapsed: boolean,
  doneExpanded: boolean,
  answer: ElkAnswer | undefined,
  key: string | null,
  cards: CardContext | undefined,
): { layout: EpicLayout; reserve: number } {
  if (collapsed || answer === undefined || key === null) {
    const layout = layoutEpic({ tickets, collapsed, doneExpanded, name, cards })
    const reserve = collapsed || doneExpanded ? layout.height : layoutEpic({ tickets, collapsed: false, doneExpanded: true, name, cards }).height
    return { layout, reserve }
  }
  const chosen = doneExpanded ? answer.open : answer.folded
  return { layout: answer.key === key ? chosen : keepPlaces(chosen, tickets, cards), reserve: answer.open.height }
}

/** The entries of a record keyed by `<epic>/<num>` that are Tickets of `epic`, in key order; none without the record. */
function ofEpic<T>(record: Readonly<Record<string, T>> | undefined, epic: string): [string, T][] {
  return Object.entries(record ?? {})
    .filter(([key]) => key.slice(0, key.lastIndexOf('/')) === epic)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

/**
 * The card context as `epic`'s cards read it, as one string, to tell a new one from the same: what every card reads
 * (the Stage names, the repositories) and the Epic's own Tickets' part of the per-Ticket records. A Ticket's agent line
 * comes and goes with each turn of its Session (ticket-agent-line.ts): with every Ticket's part in every Epic's key, the
 * end of one turn laid out every Epic of the Project again (worfy-polish ticket 214).
 */
const cardsKey = (cards: CardContext | undefined, epic: string): string =>
  JSON.stringify([
    cards?.stages ?? null,
    cards?.severalRepos ?? null,
    cards?.repoNames ?? null,
    ofEpic(cards?.reviewChips, epic),
    ofEpic(cards?.sideEffects, epic),
    ofEpic(cards?.limits, epic),
    ofEpic(cards?.agentLines, epic),
    ofEpic(cards?.returns, epic),
  ])

/** Per Project and Epic, the last computed frame, so an Epic that did not change keeps its objects. */
const cache = new Map<string, EpicEntry>()
const lastNodes = new Map<string, readonly CanvasFlowNode[]>()
const EMPTY: readonly CanvasFlowNode[] = []

const sameArray = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, index) => item === b[index])

/** Whether an Epic's frame and Ticket Nodes show the same for `inputs` as for the entry's own, its layout aside. */
const sameFrame = (entry: EpicEntry, inputs: EpicEntry['inputs'], sameTickets: boolean): boolean =>
  sameTickets && entry.inputs.root === inputs.root && entry.inputs.saved === inputs.saved && entry.inputs.collapsed === inputs.collapsed && entry.inputs.doneExpanded === inputs.doneExpanded

/** Whether two layouts of a frame place and size everything alike: plain data, compared as such. */
const sameLayout = (a: EpicLayout, b: EpicLayout): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

function ticketNodes(projectId: string, root: string, epic: string, tickets: readonly Ticket[], layout: EpicLayout, saved: boolean): CanvasFlowNode[] {
  const byNum = new Map(tickets.map((t) => [t.num, t]))
  const parentId = epicNodeId(epic)
  return layout.tickets.flatMap((placed) => {
    const ticket = byNum.get(placed.num)
    if (ticket === undefined) return []
    const id = ticketNodeId(epic, placed.num)
    const data: TicketNodeData = {
      projectId,
      root,
      ticket,
      placed,
      waitingOn: waitingOnOf(ticket, byNum),
      saved,
    }
    return {
      id,
      type: TICKET_KIND,
      // With its Epic: two Epics on one Canvas both have a Ticket 01.
      ariaLabel: `Ticket ${epic}/${pad(placed.num)}`,
      parentId,
      position: { x: placed.x, y: placed.y },
      width: TICKET_WIDTH,
      // As tall as what the card shows (ticket-card.ts, worfy-canvas ticket 18).
      height: placed.height,
      deletable: false,
      connectable: false,
      // Its place is computed (ADR-0037); it can still be selected.
      draggable: false,
      data: { node: syntheticNode(id, TICKET_KIND, placed.x, placed.y, TICKET_WIDTH, placed.height, data) },
    }
  })
}

/** Per Project, the done shelf Node of the last build, kept while it shows the same: the Canvas does not rebuild it. */
const lastShelves = new Map<string, { key: string; node: CanvasFlowNode }>()

/** The done shelf Node, at `at`; undefined when no Epic is on the shelf: an empty shelf is not drawn. */
function doneShelfNode(projectId: string, shelf: ShelfLayout, at: { x: number; y: number }, saved: (epic: string) => boolean): CanvasFlowNode | undefined {
  if (shelf.chips.length === 0) {
    lastShelves.delete(projectId)
    return undefined
  }
  const data: DoneShelfData = { projectId, chips: shelf.chips.map((chip) => ({ ...chip, saved: saved(chip.epic) })) }
  const key = JSON.stringify([at, shelf.width, shelf.height, data.chips])
  const before = lastShelves.get(projectId)
  if (before?.key === key) return before.node
  const node: CanvasFlowNode = {
    id: DONE_SHELF_ID,
    type: DONE_SHELF_KIND,
    position: { x: at.x, y: at.y },
    width: shelf.width,
    height: shelf.height,
    deletable: false,
    connectable: false,
    selectable: false,
    // Its place is computed under the strip (ADR-0075, point 5): it moves only with the strip.
    draggable: false,
    data: { node: syntheticNode(DONE_SHELF_ID, DONE_SHELF_KIND, at.x, at.y, shelf.width, shelf.height, data) },
  }
  lastShelves.set(projectId, { key, node })
  return node
}

/** Per Project, what to ask ELK for after the last build. */
const wanted = new Map<string, readonly { epic: string; request: ElkRequest }[]>()

/** Asks ELK for every Epic of the Project whose layout inputs changed since the last request (elk/client.ts). */
export function requestEpicLayouts(projectId: string): void {
  for (const { epic, request } of wanted.get(projectId) ?? []) requestEpicLayout(projectId, epic, request)
}

/** Every Epic frame and its Tickets for one Project; the same array while nothing changed. */
export function buildEpicNodes(
  projectId: string,
  root: string | undefined,
  model: WorkflowModel | undefined,
  layout: Layout,
  doneExpanded: Readonly<Record<string, boolean>>,
  /** Nodes of other node sources on the plane, in absolute canvas units (`publishPlaneRects`). */
  derived: readonly Rect[] = [],
  /** ELK's last answer per Epic of this Project (elk/client.ts). */
  answers: Readonly<Record<string, ElkAnswer>> = {},
  /** The Project's Stage names and whether it has several repositories, which the cards' heights allow for. */
  cards?: CardContext,
  /** The model is what an earlier visit of the Project left (../../kept-copies.ts): it is drawn, and nothing is written by it. */
  unconfirmed = false,
): readonly CanvasFlowNode[] {
  if (root === undefined || model === undefined || model.error !== null) {
    lastNodes.delete(projectId)
    lastShelves.delete(projectId)
    wanted.delete(projectId)
    setArrangement(projectId, undefined)
    return EMPTY
  }

  const savedNodes = new Map(layout.nodes.filter((node) => node.kind === EPIC_FRAME_KIND).map((node) => [node.id, node]))
  const ticketsByEpic = new Map<string, Ticket[]>()
  for (const ticket of model.tickets) {
    const list = ticketsByEpic.get(ticket.epic)
    if (list) list.push(ticket)
    else ticketsByEpic.set(ticket.epic, [ticket])
  }
  // Epics in the order epic-status reports them; one that only has Tickets still gets a frame.
  const epics: Epic[] = [...model.epics]
  for (const name of ticketsByEpic.keys()) {
    if (!epics.some((epic) => epic.epic === name)) epics.push({ epic: name, hasSpec: false, hasMap: false, title: null })
  }

  const entries = epics.map((epic) => {
    const key = uiKey(projectId, epic.epic)
    const tickets = ticketsByEpic.get(epic.epic) ?? []
    const saved = readSaved(savedNodes.get(epicNodeId(epic.epic)))
    const inputs = {
      root,
      epic,
      tickets,
      saved: savedKey(saved),
      collapsed: saved.collapsed ?? defaultCollapsed(tickets),
      doneExpanded: doneExpanded[key] === true,
      answer: answers[epic.epic],
      cards: cardsKey(cards, epic.epic),
    }
    let entry = cache.get(key)
    const sameTickets = entry !== undefined && entry.inputs.epic === inputs.epic && sameArray(entry.inputs.tickets, inputs.tickets)
    const same =
      entry !== undefined &&
      sameTickets &&
      entry.inputs.root === inputs.root &&
      entry.inputs.saved === inputs.saved &&
      entry.inputs.collapsed === inputs.collapsed &&
      entry.inputs.doneExpanded === inputs.doneExpanded &&
      entry.inputs.answer === inputs.answer &&
      entry.inputs.cards === inputs.cards
    if (!same) {
      // ELK lays out an open frame with Tickets; the key is computed again only when they changed.
      const request =
        inputs.collapsed || tickets.length === 0
          ? null
          : sameTickets && entry!.request !== null && entry!.inputs.cards === inputs.cards
            ? entry!.request
            : { key: elkKey(tickets, epic.epic, cards), tickets, name: epic.epic, cards }
      const { layout: epicLayout, reserve } = frameLayout(tickets, epic.epic, inputs.collapsed, inputs.doneExpanded, inputs.answer, request?.key ?? null, cards)
      // New inputs that lay the frame out as before — the Pipeline's Stage names or the Project's repositories coming
      // after the first frame, an answer of ELK with the places already shown — keep the Epic's Node objects, so React
      // Flow draws none of its cards again (worfy-polish ticket 152: each such answer drew every card on screen anew).
      // A new ELK request is not such an input: requestEpicLayouts runs on new Nodes only, so the Nodes are new with it.
      const sameRequest = (entry?.request?.key ?? null) === (request?.key ?? null)
      if (entry !== undefined && sameRequest && sameFrame(entry, inputs, sameTickets) && entry.reserve === reserve && sameLayout(entry.layout, epicLayout)) {
        entry = { ...entry, inputs, request }
        cache.set(key, entry)
        return { epic, saved, entry }
      }
      entry = {
        inputs,
        layout: epicLayout,
        reserve,
        progress: progressOf(tickets),
        tickets: ticketNodes(projectId, root, epic.epic, tickets, epicLayout, saved.exists),
        frame: undefined,
        frameData: undefined,
        request,
      }
      cache.set(key, entry)
    }
    return { epic, saved, entry: entry! }
  })
  wanted.set(
    projectId,
    entries.flatMap(({ epic, entry }) => (entry.request ? [{ epic: epic.epic, request: entry.request }] : [])),
  )

  // The frames' strip keeps clear of the Nodes on the plane, the Layout's and other sources' (ADR-0032);
  // it is found again on every change of the Layout, the workflow model or those Nodes, so Tickets
  // that arrive after main placed a Node still keep off it.
  // A frame with an offset yields to the Nodes, the Subagent trees, the strip and the frames with an
  // offset before it, in the order of their `epic-frame` Nodes in the Layout (ADR-0038).
  // The order of the frames and K come from the Layout's `epic-arrangement` record (ADR-0075).
  // A done Epic with a collapsed frame is on the done shelf instead (point 5): neither in the order
  // nor in K, so a record written now leaves it out and its frame, opened again, comes last.
  const inStrip = entries.filter(({ entry }) => !onDoneShelf(entry.inputs.tickets, entry.inputs.collapsed))
  const onShelf = entries.filter(({ entry }) => onDoneShelf(entry.inputs.tickets, entry.inputs.collapsed))
  const frames = new Map(inStrip.map(({ epic, entry }) => [epic.epic, { width: entry.layout.width, height: entry.layout.height, reserve: entry.reserve }]))
  const record = readArrangement(layout.nodes.find((node) => node.id === EPIC_ARRANGEMENT_ID))
  const names = inStrip.map(({ epic }) => epic.epic)
  const arrangement = arrange(names, frames, record)
  const settled = !unconfirmed && (elkEngine() === null || entries.every(({ entry }) => entry.request === null || entry.inputs.answer?.key === entry.request.key))
  const shelved = onShelf.map(({ epic }) => epic.epic)
  const defaultShelf = shelved.filter((epic) => readSaved(savedNodes.get(epicNodeId(epic))).collapsed === undefined)
  const sessions = agentNodes(layout).map((node) => node.data.sessionId as string)
  setArrangement(projectId, { frames, epics: names, record, columns: arrangement.columns, settled, unconfirmed, shelf: shelved, defaultShelf, model, sessions })
  const byEpic = new Map(entries.map((item) => [item.epic.epic, item]))
  const shelfOrder = orderFor(
    onShelf.map(({ epic }) => epic.epic),
    new Set(),
    record?.order ?? null,
  )
  const shelf = layoutShelf(
    shelfOrder.map((name) => {
      const { progress } = byEpic.get(name)!.entry
      return { epic: name, done: progress.done, total: progress.total }
    }),
    stripSize(
      arrangement.order.map((name) => frames.get(name)!),
      arrangement.columns,
    ).width,
  )
  const plane = [...layout.nodes.filter(onThePlane), ...derived]
  const order = new Map(layout.nodes.map((node, index) => [node.id, index]))
  const strip = placeStrip(
    arrangement.order.map((name) => {
      const { epic, saved, entry } = byEpic.get(name)!
      return {
        epic: epic.epic,
        width: entry.layout.width,
        height: entry.layout.height,
        reserve: entry.reserve,
        offset: saved.offset,
        order: order.get(epicNodeId(epic.epic)),
      }
    }),
    plane,
    arrangement.columns,
    shelf.height,
    shelf.width,
  )
  const nodes: CanvasFlowNode[] = []
  for (const { epic, saved, entry } of inStrip) {
    const place = strip.frames.get(epic.epic)!
    const previous = entry.frame
    const reuse =
      previous !== undefined &&
      entry.frameData !== undefined &&
      previous.position.x === place.x &&
      previous.position.y === place.y &&
      entry.frameData.auto.x === place.auto.x &&
      entry.frameData.auto.y === place.auto.y
    if (!reuse) {
      const id = epicNodeId(epic.epic)
      const data: EpicFrameData = {
        projectId,
        root,
        epic,
        tickets: entry.inputs.tickets,
        layout: entry.layout,
        progress: entry.progress,
        collapsed: entry.inputs.collapsed,
        doneExpanded: entry.inputs.doneExpanded,
        auto: place.auto,
        saved: saved.exists,
      }
      entry.frameData = data
      entry.frame = {
        id,
        type: EPIC_FRAME_KIND,
        ariaLabel: `Epic ${epic.epic}`,
        position: { x: place.x, y: place.y },
        width: entry.layout.width,
        height: entry.layout.height,
        dragHandle: '.w-epic__drag',
        deletable: false,
        connectable: false,
        selectable: false,
        data: { node: syntheticNode(id, EPIC_FRAME_KIND, place.x, place.y, entry.layout.width, entry.layout.height, data) },
      }
    }
    nodes.push(entry.frame!, ...entry.tickets)
  }
  const shelfNode = doneShelfNode(projectId, shelf, strip.shelf, (name) => byEpic.get(name)!.saved.exists)
  if (shelfNode !== undefined) nodes.push(shelfNode)

  const before = lastNodes.get(projectId)
  if (before && sameArray(before, nodes)) return before
  lastNodes.set(projectId, nodes)
  return nodes
}

/** A Node's place as `shelfChipRect` reads it: absolute canvas units and the Node's data. */
export interface ShelfNodePlace {
  x: number
  y: number
  data: Partial<CanvasFlowNode['data']>
}

/**
 * Where an Epic is shown when its frame is not: for `epic:<epic>` whose Epic is on the done shelf,
 * its chip, in absolute canvas units (the shelf's place plus the chip's). Undefined for any other
 * id, or when the shelf has no such chip. Every way to go to an Epic falls back on it — the
 * sidebar (focusEpic), and the palette's "Go to" and ⌘F (find/CanvasFind.tsx) — so an Epic on the
 * shelf is found like one with a frame.
 */
export function shelfChipRect(id: string, shelf: ShelfNodePlace | undefined): Rect | undefined {
  if (shelf === undefined || !id.startsWith('epic:')) return undefined
  const epic = id.slice('epic:'.length)
  const chips = (shelf.data.node?.data as DoneShelfData | undefined)?.chips ?? []
  const chip = chips.find((each) => each.epic === epic)
  return chip === undefined ? undefined : { x: shelf.x + chip.x, y: shelf.y + chip.y, w: chip.w, h: SHELF_CHIP_HEIGHT }
}

/** Where the Canvas centers to show an Epic: its frame, or its chip when it is on the done shelf. */
export function epicPlace(nodes: readonly CanvasFlowNode[], epic: string): Rect | undefined {
  const frame = nodes.find((node) => node.id === epicNodeId(epic))
  if (frame !== undefined) return { x: frame.position.x, y: frame.position.y, w: frame.width ?? 0, h: frame.height ?? 0 }
  const shelf = nodes.find((node) => node.id === DONE_SHELF_ID)
  return shelf === undefined ? undefined : shelfChipRect(epicNodeId(epic), { x: shelf.position.x, y: shelf.position.y, data: shelf.data })
}

/** The requests of focusEpic already carried out: a Canvas drawn anew, back in its Project, does not repeat the last one. */
const carriedOut = new WeakSet<object>()

/** How many frames a request waits for the Canvas to come on screen: about a second. */
const FOCUS_TRIES = 60

/** Says why the Canvas centred on an Epic shows an empty place: "Show only tag" hides it, as a frame and a chip carry no tag. */
function tellHidden(projectId: string, epic: string): void {
  const filter = useCanvasRequests.getState().tagFilter
  if (filter === null || drawnUnderTagFilter(filter, projectId, [])) return
  showToast({
    kind: 'info',
    key: `epic-hidden:${projectId}`,
    projectId,
    text: `Epic ${epic} is hidden: the Canvas shows only the tag ${filter.tag}. “Show all” at the bottom of the Canvas brings it back.`,
    testId: 'epic-hidden',
  })
}

/**
 * Centers the Canvas on a frame, zoomed out far enough for the whole frame when it is bigger than the view. A request
 * waits until the Canvas has a size and the Epic a place: a Canvas shown with the request, or of a Project opened for
 * it, gets both a moment later (worfy-polish ticket 451). On the Epics an earlier visit left it goes on until the fresh
 * read has given the frame its place (../follow-request.ts).
 */
function useFocusRequests(projectId: string, nodes: readonly CanvasFlowNode[], unconfirmed: boolean): void {
  const flow = useReactFlow()
  const store = useStoreApi()
  const focus = useEpicsUi((state) => state.focus)
  const sized = useStore((state) => state.width > 0 && state.height > 0)
  // Of the build before this render: `nodes` are its frames.
  const settled = arrangementOf(projectId)?.settled !== false
  useEffect(() => {
    if (!focus || focus.projectId !== projectId || carriedOut.has(focus)) return
    if (unconfirmed || followedOf(focus) !== undefined) return followRequest(focus, store.getState().domNode)
  }, [focus, projectId, unconfirmed, store])
  useEffect(() => {
    if (!focus || focus.projectId !== projectId || !sized || carriedOut.has(focus)) return
    const follow = followedOf(focus)
    const place = epicPlace(nodes, focus.epic)
    // The person took the camera, or the fresh read has no such Epic, or failed.
    if (follow?.taken === true || (follow !== undefined && !unconfirmed && !place)) {
      carriedOut.add(focus)
      return
    }
    if (!place) return
    if (follow !== undefined && sameRect(follow.rect, place)) {
      if (!unconfirmed && settled) carriedOut.add(focus)
      return
    }
    let frame = 0
    let tries = 0
    const attempt = (): void => {
      const size = canvasSize(store.getState())
      if (size === null) {
        tries += 1
        if (tries < FOCUS_TRIES) frame = requestAnimationFrame(attempt)
        return
      }
      if (follow !== undefined) follow.rect = place
      if (follow === undefined || (!unconfirmed && settled)) carriedOut.add(focus)
      const fit = Math.min(size.width / (place.w + 64), size.height / (place.h + 64))
      const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.min(flow.getZoom(), fit)))
      centreOn(flow, size, place, zoom)
      tellHidden(projectId, focus.epic)
    }
    attempt()
    return () => cancelAnimationFrame(frame)
    // Only a new request moves the Canvas (carriedOut); Nodes that change later must not pull it back.
  }, [focus, projectId, sized, nodes, unconfirmed, settled, flow, store])
}

const NO_TICKETS: readonly Ticket[] = []

function useEpicNodes({ projectId, layout }: NodeSourceContext): readonly CanvasFlowNode[] {
  const projects = useProjects()
  const root = projects?.projects.find((project) => project.id === projectId)?.path
  const { model, unconfirmed } = useWorkflow(root)
  const openStacks = useEpicsUi((state) => state.openStacks)
  const doneExpanded = useMemo(
    () => Object.fromEntries(openStacks.filter((stack) => stack.projectId === projectId).map((stack) => [uiKey(projectId, stack.epic), true])),
    [openStacks, projectId],
  )
  const derived = useDerivedRects(projectId)
  const answers = useElkAnswers((state) => state[projectId])
  // The Stage names the cards can show, for their heights: one string, so a new snapshot of the same Pipeline changes nothing.
  const { snapshot } = usePipeline(root)
  const titles = snapshot === undefined ? null : JSON.stringify(snapshot.pipeline.map((column) => column.title))
  // A Project of several repositories draws a repository chip on every card (TicketNode.tsx).
  const repos = useProjectRepos(root)
  const severalRepos = repos === undefined ? undefined : repos.repos.length >= 2
  // The names as one string: a new answer naming the same repositories changes nothing. A Ticket over several of them has a checks row for each.
  const names = repos === undefined ? null : JSON.stringify(repos.repos.map((repo) => repo.name))
  // The review threads badge's chips per card (badges/ReviewThreads.tsx), as one string: a new inbox snapshot that
  // changes no badge changes no height.
  const { snapshot: inbox } = usePrInbox(projectId)
  const reviews = useMemo(() => JSON.stringify(reviewChipsOf(inbox, model?.tickets ?? NO_TICKETS)), [inbox, model])
  // The Tickets marked for Unknown side effects (worfy-continuity ticket 07), as one string: their line on the card.
  const marks = useSideEffectsMarks(projectId)
  const sideEffects = useMemo(() => JSON.stringify(Object.fromEntries(marks.map((mark) => [`${mark.epic}/${mark.ticket}`, true]))), [marks])
  // The Tickets with the chip of their share of the week (badges/LimitsShare.tsx), as one string: a new snapshot of the
  // ledger that names the same Tickets changes no height.
  const ledger = useLimitsLedger(projectId)
  const limits = useMemo(() => JSON.stringify(limitsLinesOf(ledger, model?.tickets ?? NO_TICKETS)), [ledger, model])
  // The Tickets whose card shows the status line of an agent working on it (worfy-agent-activity ticket 06), as one
  // string: a new step of that agent changes no height; the line coming or going does.
  const agentLines = useTicketsWithAgentLine(projectId)
  // The returns of the paths main's reader has read (worfy-ticket-path ticket 04), as one string: `↺N` is wider than `↺`.
  // Only once the workflow model is here: the reader's first pass stays off the Project's start.
  const read = useTicketReturns(model ? projectId : undefined)
  const returns = useMemo(() => JSON.stringify(read), [read])
  const cards = useMemo<CardContext>(
    () => ({
      stages: titles === null ? undefined : (JSON.parse(titles) as string[]),
      severalRepos,
      repoNames: names === null ? undefined : (JSON.parse(names) as string[]),
      reviewChips: JSON.parse(reviews) as Record<string, number>,
      sideEffects: JSON.parse(sideEffects) as Record<string, true>,
      limits: JSON.parse(limits) as Record<string, true>,
      agentLines: JSON.parse(agentLines) as Record<string, true>,
      returns: JSON.parse(returns) as Record<string, number>,
    }),
    [titles, severalRepos, names, reviews, sideEffects, limits, agentLines, returns],
  )
  const nodes = useMemo(
    () => buildEpicNodes(projectId, root, model, layout, doneExpanded, derived, answers, cards, unconfirmed),
    [projectId, root, model, layout, doneExpanded, derived, answers, cards, unconfirmed],
  )
  // After the build, so a request goes out for the inputs the Canvas shows.
  useEffect(() => { requestEpicLayouts(projectId) }, [projectId, nodes])
  useEffect(() => { foldHiddenDoneStacks(projectId, nodes) }, [projectId, nodes])
  useFocusRequests(projectId, nodes, unconfirmed === true)
  useArrangementUpkeep(projectId, nodes)
  return nodes
}

/**
 * Only a frame is dragged (by its header); its offset from its automatic place is saved as part of
 * the drop's ⌘Z step. Tickets are not draggable. Without `drop` nothing records the gesture, so
 * nothing is saved and the frame goes back.
 */
function moved({ projectId, layout }: NodeSourceContext, node: CanvasFlowNode, drop?: NodeDrop): boolean | Promise<void> {
  if (node.type !== EPIC_FRAME_KIND || drop === undefined) return false
  const frame = node.data.node.data as EpicFrameData
  const offset = { dx: Math.round(node.position.x - frame.auto.x), dy: Math.round(node.position.y - frame.auto.y) }
  return saveEpicChange(projectId, frame.epic.epic, layout.nodes.some((n) => n.id === node.id), { offset }, drop.ops, drop.group)
}

// `ticket` is owned too though the Layout never holds one: a stray Layout Node of that kind (a
// hand edit, a future `create`) has no Ticket in its data, so it is not drawn rather than crash
// the Canvas in TicketNode. `epic-arrangement` is owned so the record is never drawn, and
// `done-shelf` for the same reason as `ticket`.
const source: NodeSource = { owns: [EPIC_FRAME_KIND, TICKET_KIND, EPIC_ARRANGEMENT_KIND, DONE_SHELF_KIND], useNodes: useEpicNodes, moved }
export default source
