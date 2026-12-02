// The Subagent tree of each Session on the Canvas (ticket 15): Nodes to the right of the
// Session's Node, one per Subagent, the Subagents a Subagent started to the right of it. A
// parent's done and interrupted Subagents fold into one "N done" row under its running ones; a
// click on the row opens them (not saved). Entries the user hid («Hide», ADR-0085) are left out.
// The tree comes from the Session's transcript and live events (claude-home/subagents.ts); none
// of these Nodes is a Layout Node, and nothing about them is
// saved. They are children of the Session's Node in React Flow, so they move with it. Their places
// are computed, never moved by hand (ADR-0037): a Subagent's Node can still be dragged onto a
// Ticket or an Epic frame to bind it (overlays/BindingDrop.tsx), and goes back to its place on the
// drop. Older Layouts kept offsets of these Nodes in a `subagent-tree` Node per Session; main
// removes those Nodes when it reads the file (src/main/layout/upgrade.ts). Each tree also has an
// invisible anchor Node at the Session Node's right edge: the Session's own Node has no handle,
// and the tree's edges (edges/subagents.ts) start there.
//
// The places keep clear of the Nodes of the Layout on the plane (worfy-daily ticket 28): the whole
// tree but its anchor shifts, right and down, to the nearest room where it covers none. It keeps
// clear, as one block, of the trees of the Sessions before its own in the Layout too (ADR-0038):
// each tree yields only to the trees before it, so they never push each other around. The Epic
// frames are not counted: their column keeps clear of the tree (ADR-0032), and if the tree kept
// clear of the frames too, each would push the other.
import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { onThePlane, SUBAGENT_KIND, SUBAGENT_TREE_KIND, subagentNodeId } from '../../../shared/layout/derived'
import type { Layout, LayoutNode } from '../../../shared/layout/types'
import type { SubagentInfo } from '../../../shared/transcript/subagents'
import { finishedIds, foldLabel, folds, useHiddenSubagents, useSubagentTrees, withoutHidden } from '../../claude-home/subagents'
import { useProjects } from '../../projects/useProjects'
import type { Rect } from '../epic-layout'
import type { NodeSource, NodeSourceContext } from '../extensions'
import type { CanvasFlowNode } from '../nodes'
import { publishPlaneRects } from './epics'

export { SUBAGENT_KIND, SUBAGENT_TREE_KIND }

export const SUBAGENT_WIDTH = 260
export const SUBAGENT_HEIGHT = 84
export const FOLD_HEIGHT = 28
/** Room between a parent and its Subagents, and between two Subagents of one parent. */
const GAP_X = 56
const GAP_Y = 12
/** Room the automatic places keep from a Node of the Layout. */
const CLEARANCE = 24
/** Where on the Session Node's right edge the tree's lines start (its header row). */
const ANCHOR_Y = 18

export interface Offset {
  dx: number
  dy: number
}

/** A Subagent as its Node shows it: the tree's facts without the children. */
export type SubagentSummary = Omit<SubagentInfo, 'children'> & { childCount: number }

/** What a Node of this source carries in `data.node.data`. */
export interface SubagentNodeData {
  [key: string]: unknown
  variant: 'agent' | 'fold' | 'anchor'
  projectId: string
  sessionId: string
  /** The Session's Node, which these Nodes hang from. */
  sessionNodeId: string
  /** The Node the tree's edge to this one starts from; null for the anchor. */
  parentNodeId: string | null
  /** The Subagent's stable id, `done:<parent>` for a fold row, `anchor` for the anchor. */
  key: string
  agent: SubagentSummary | null
  fold: Fold | null
}

/**
 * A row that folds a parent's finished Subagents (done and interrupted). `label`: `3 done`,
 * `3 done · 2 interrupted`. `finished`: every entry under the parent that has ended — done, error,
 * interrupted, nested ones too — which its «Hide finished» hides (ADR-0085).
 */
export interface Fold {
  parentKey: string
  count: number
  label: string
  expanded: boolean
  finished: string[]
}

// ── state of the view that is not saved ─────────────────────────────────────

interface SubagentsUi {
  /** `<projectId>|<sessionId>|<parentKey>` of the parents whose done Subagents are shown. */
  expanded: Readonly<Record<string, boolean>>
}

const useSubagentsUi = create<SubagentsUi>(() => ({ expanded: {} }))
const uiKey = (projectId: string, sessionId: string, parentKey: string): string => `${projectId}|${sessionId}|${parentKey}`

/** Whether the done Subagents of one parent are shown. */
export function doneExpanded(projectId: string, sessionId: string, parentKey: string): boolean {
  return useSubagentsUi.getState().expanded[uiKey(projectId, sessionId, parentKey)] === true
}

/** Opens or folds the done Subagents of one parent (a Session or a Subagent). */
export function toggleDoneSubagents(projectId: string, sessionId: string, parentKey: string): void {
  const key = uiKey(projectId, sessionId, parentKey)
  useSubagentsUi.setState(({ expanded }) => ({ expanded: { ...expanded, [key]: !expanded[key] } }))
}

// ── placement ───────────────────────────────────────────────────────────────

export interface PlacedSubagent {
  id: string
  key: string
  parentId: string | null
  /** Relative to the Session's Node. */
  x: number
  y: number
  w: number
  h: number
  agent: SubagentInfo | null
  fold: Fold | null
}

export interface PlaceInput {
  sessionId: string
  /** Width of the Session's Node. */
  sessionWidth: number
  tree: readonly SubagentInfo[]
  /** Whether the done Subagents of a parent (`session` or a Subagent's id) are shown. */
  expanded: (parentKey: string) => boolean
  /**
   * Nodes the automatic places keep clear of, relative to the Session's Node: the Layout's Nodes on
   * the plane (`clearOf`). None by default.
   */
  around?: readonly Rect[]
}

/** `session`: the key of the Session itself as a parent. */
export const SESSION_PARENT = 'session'
export const anchorNodeId = (sessionId: string): string => subagentNodeId(sessionId, 'anchor')

/**
 * Where each Subagent of a tree goes, relative to its Session's Node: a parent's running and
 * failed Subagents in a column to its right, in start order, each with its own Subagents to its
 * right, and under them one row for the done ones (all of them when the row is open). The whole
 * tree but the anchor then shifts off the Nodes `around` (`clearShift`). The first entry is the
 * anchor.
 */
export function placeSubagents({ around = [], ...input }: PlaceInput): PlacedSubagent[] {
  const placed = unshifted(input)
  return shifted(placed, shiftOf(placed, around))
}

/** The places of a tree as if no Node were around it. */
function unshifted({ sessionId, sessionWidth, tree, expanded }: Omit<PlaceInput, 'around'>): PlacedSubagent[] {
  const anchor = anchorNodeId(sessionId)
  const placed: PlacedSubagent[] = [{ id: anchor, key: 'anchor', parentId: null, x: sessionWidth, y: ANCHOR_Y, w: 1, h: 1, agent: null, fold: null }]
  /** Places `children` to the right of a parent whose right edge is at `right`; returns the lowest y used. */
  const column = (parentId: string, parentKey: string, right: number, top: number, children: readonly SubagentInfo[]): number => {
    const x = right + GAP_X
    let y = top
    const open = expanded(parentKey)
    const done = children.filter(folds)
    for (const child of open ? children : children.filter((each) => !folds(each))) {
      const id = subagentNodeId(sessionId, child.id)
      placed.push({ id, key: child.id, parentId, x, y, w: SUBAGENT_WIDTH, h: SUBAGENT_HEIGHT, agent: child, fold: null })
      const bottom = child.children.length > 0 ? column(id, child.id, x + SUBAGENT_WIDTH, y, child.children) : y
      // The next sibling goes under this one's subtree.
      y += Math.max(SUBAGENT_HEIGHT + GAP_Y, bottom - y)
    }
    if (done.length > 0) {
      const key = `done:${parentKey}`
      const fold = { parentKey, count: done.length, label: foldLabel(done), expanded: open, finished: finishedIds(children) }
      placed.push({ id: subagentNodeId(sessionId, key), key, parentId, x, y, w: SUBAGENT_WIDTH, h: FOLD_HEIGHT, agent: null, fold })
      y += FOLD_HEIGHT + GAP_Y
    }
    return y
  }
  column(anchor, SESSION_PARENT, sessionWidth, 0, tree)
  return placed
}

/** Whether a place moves with its tree: the anchor stays on the Session Node's edge, where the tree's lines start. */
const shifts = (place: PlacedSubagent): boolean => place.key !== 'anchor'

const shiftOf = (placed: readonly PlacedSubagent[], around: readonly Rect[]): Offset => clearShift(placed.filter(shifts), around)

function shifted(placed: PlacedSubagent[], shift: Offset): PlacedSubagent[] {
  if (shift.dx === 0 && shift.dy === 0) return placed
  return placed.map((place) => (shifts(place) ? { ...place, x: place.x + shift.dx, y: place.y + shift.dy } : place))
}

/**
 * The smallest shift, right and down only, that keeps every rect of `moving` CLEARANCE away from
 * every rect of `around`; the nearest one by distance, then the one less to the right. Candidates
 * are no shift and the shifts that put the moving rects right of or under a rect of `around`; the
 * one right of all of them is always clear.
 */
export function clearShift(moving: readonly Rect[], around: readonly Rect[]): Offset {
  const none = { dx: 0, dy: 0 }
  if (moving.length === 0 || around.length === 0) return none
  const covers = ({ dx, dy }: Offset) =>
    moving.some((rect) =>
      around.some(
        (other) =>
          rect.x + dx < other.x + other.w + CLEARANCE &&
          other.x < rect.x + dx + rect.w + CLEARANCE &&
          rect.y + dy < other.y + other.h + CLEARANCE &&
          other.y < rect.y + dy + rect.h + CLEARANCE,
      ),
    )
  if (!covers(none)) return none
  const left = Math.min(...moving.map((rect) => rect.x))
  const top = Math.min(...moving.map((rect) => rect.y))
  const xs = [0, ...around.map((other) => other.x + other.w + CLEARANCE - left).filter((dx) => dx > 0)]
  const ys = [0, ...around.map((other) => other.y + other.h + CLEARANCE - top).filter((dy) => dy > 0)]
  const shifts = xs.flatMap((dx) => ys.map((dy) => ({ dx, dy }))).sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy) || a.dx - b.dx)
  return shifts.find((shift) => !covers(shift)) ?? { dx: Math.max(...xs), dy: 0 }
}

// ── Nodes ───────────────────────────────────────────────────────────────────

const summaryOf = ({ children, ...info }: SubagentInfo): SubagentSummary => ({ ...info, childCount: children.length })

function flowNode(projectId: string, session: LayoutNode, sessionId: string, place: PlacedSubagent): CanvasFlowNode {
  const data: SubagentNodeData = {
    variant: place.agent ? 'agent' : place.fold ? 'fold' : 'anchor',
    projectId,
    sessionId,
    sessionNodeId: session.id,
    parentNodeId: place.parentId,
    key: place.key,
    agent: place.agent ? summaryOf(place.agent) : null,
    fold: place.fold,
  }
  const anchor = data.variant === 'anchor'
  // Only a Subagent's own Node is dragged, and only to bind it (overlays/BindingDrop.tsx): it goes
  // back to its place on the drop (`moved`). A fold row and the anchor do not move at all.
  const draggable = data.variant === 'agent'
  return {
    id: place.id,
    type: SUBAGENT_KIND,
    parentId: session.id,
    position: { x: place.x, y: place.y },
    width: place.w,
    height: place.h,
    deletable: false,
    connectable: false,
    // Not selectable: the selection toolbar's Pin and tags are for Layout Nodes, and these are not.
    selectable: false,
    draggable,
    // React Flow lets the pointer through a Node that can be neither dragged nor selected; a fold
    // row is still clicked to open it.
    ...(anchor ? { focusable: false } : draggable ? {} : { style: { pointerEvents: 'all' as const } }),
    data: {
      node: { id: place.id, kind: SUBAGENT_KIND, x: place.x, y: place.y, w: place.w, h: place.h, hidden: false, locked: true, pinned: false, tags: [], data },
    },
  }
}

/** The rectangle around a tree's Nodes but its anchor, relative to the Session's Node; null for a tree with none. */
export function treeBlock(places: readonly PlacedSubagent[]): Rect | null {
  const nodes = places.filter((place) => place.key !== 'anchor')
  if (nodes.length === 0) return null
  const x = Math.min(...nodes.map((place) => place.x))
  const y = Math.min(...nodes.map((place) => place.y))
  return { x, y, w: Math.max(...nodes.map((place) => place.x + place.w)) - x, h: Math.max(...nodes.map((place) => place.y + place.h)) - y }
}

/** The Session Nodes a tree can hang from: shown on the plane (an archived Session takes its tree along), naming a Session; one per Session. */
export function sessionParents(layout: Layout): LayoutNode[] {
  const seen = new Set<string>()
  return layout.nodes.filter((node) => {
    const sessionId = node.data.sessionId
    if (typeof sessionId !== 'string' || sessionId === '' || !onThePlane(node) || seen.has(sessionId)) return false
    seen.add(sessionId)
    return true
  })
}

/** Per Node id, the last Node and the facts it was made from, so a Node that did not change keeps its object. */
const made = new Map<string, { signature: string; node: CanvasFlowNode }>()
const lastNodes = new Map<string, readonly CanvasFlowNode[]>()
const EMPTY: readonly CanvasFlowNode[] = []

/** One Session's part of buildSubagentNodes: what it was made from, and the Nodes. */
interface LaidOut {
  session: string
  width: number
  tree: readonly SubagentInfo[]
  expanded: Readonly<Record<string, boolean>>
  around: readonly Rect[]
  /** The places before the shift off `around`. */
  places: PlacedSubagent[]
  shift: Offset
  block: Rect | null
  nodes: readonly CanvasFlowNode[]
}

/** Per Project, the last part of each Session, by Session id: one whose inputs stayed gives its Nodes as they are (worfy-perf ticket 06). */
const laidOut = new Map<string, ReadonlyMap<string, LaidOut>>()

const sameRects = (a: readonly Rect[], b: readonly Rect[]): boolean =>
  a.length === b.length && a.every((rect, index) => rect.x === b[index]!.x && rect.y === b[index]!.y && rect.w === b[index]!.w && rect.h === b[index]!.h)

/** Every Subagent Node of a Project; the same array while nothing changed, and the same Nodes for a Session that did not change. */
export function buildSubagentNodes(
  projectId: string,
  layout: Layout,
  trees: ReadonlyMap<string, readonly SubagentInfo[]>,
  expanded: Readonly<Record<string, boolean>>,
): readonly CanvasFlowNode[] {
  const nodes: CanvasFlowNode[] = []
  // The Layout's Nodes on the plane; the frames and Tickets are not among them (ADR-0032). The
  // trees placed so far join them, each as one block (ADR-0038).
  const taken: Rect[] = layout.nodes.filter(onThePlane)
  const previous = laidOut.get(projectId)
  const parts = new Map<string, LaidOut>()
  laidOut.set(projectId, parts)
  for (const session of sessionParents(layout)) {
    const sessionId = session.data.sessionId as string
    const tree = trees.get(sessionId)
    if (!tree || tree.length === 0) continue
    const around = taken.map((node) => ({ x: node.x - session.x, y: node.y - session.y, w: node.w, h: node.h }))
    const last = previous?.get(sessionId)
    const known = last && last.session === session.id && last.width === session.w && last.tree === tree && last.expanded === expanded ? last : undefined
    const places = known?.places ?? unshifted({ sessionId, sessionWidth: session.w, tree, expanded: (parentKey) => expanded[uiKey(projectId, sessionId, parentKey)] === true })
    const shift = known && sameRects(known.around, around) ? known.shift : shiftOf(places, around)
    let part: LaidOut
    if (known && known.shift.dx === shift.dx && known.shift.dy === shift.dy) part = { ...known, around }
    else {
      const placed = shifted(places, shift)
      const built = placed.map((place) => {
        const node = flowNode(projectId, session, sessionId, place)
        const signature = JSON.stringify([node.parentId, node.position, node.width, node.height, node.data.node.data])
        const before = made.get(`${projectId}|${node.id}`)
        if (before && before.signature === signature) return before.node
        made.set(`${projectId}|${node.id}`, { signature, node })
        return node
      })
      part = { session: session.id, width: session.w, tree, expanded, around, places, shift, block: treeBlock(placed), nodes: built }
    }
    parts.set(sessionId, part)
    const { block } = part
    if (block) taken.push({ x: session.x + block.x, y: session.y + block.y, w: block.w, h: block.h })
    nodes.push(...part.nodes)
  }
  const before = lastNodes.get(projectId)
  if (before && before.length === nodes.length && before.every((node, index) => node === nodes[index])) return before
  if (nodes.length === 0) {
    lastNodes.delete(projectId)
    return EMPTY
  }
  lastNodes.set(projectId, nodes)
  return nodes
}

/** A Subagent Node as React Flow holds it: its kind, the Session Node it hangs from, its size and its own Node's data. */
interface SubagentFlowNode {
  type?: string | undefined
  parentId?: string | undefined
  width?: number | null | undefined
  height?: number | null | undefined
  data: { node?: { data?: Record<string, unknown> } }
}

/**
 * The rectangles of the Subagent Nodes on the plane, in absolute canvas units, by their Session's
 * Node id, in the order the Nodes come. `corner` is a Node's top-left corner on the plane, or
 * undefined when there is nothing to measure it from. Any other kind of Node is left out, and so is
 * the anchor of a tree (1 × 1, not drawn): it takes no room. The Epic frames (subagentPlaneRects)
 * and "Arrange by Epic" (arrange-by-epic-command.ts) read the Subagent Nodes through it.
 */
export function subagentRectsBySession<N extends SubagentFlowNode>(nodes: Iterable<N>, corner: (node: N, sessionNodeId: string) => { x: number; y: number } | undefined): Map<string, Rect[]> {
  const trees = new Map<string, Rect[]>()
  for (const node of nodes) {
    if (node.type !== SUBAGENT_KIND || node.parentId === undefined || node.data.node?.data?.variant === 'anchor') continue
    const at = corner(node, node.parentId)
    if (at === undefined) continue
    trees.set(node.parentId, [...(trees.get(node.parentId) ?? []), { x: at.x, y: at.y, w: node.width ?? 0, h: node.height ?? 0 }])
  }
  return trees
}

/**
 * Where the Subagent Nodes are on the plane, in absolute canvas units: a Subagent Node's position is
 * relative to its Session's Node, so a Node whose Session Node is not in the Layout is left out.
 */
export function subagentPlaneRects(layout: Layout, nodes: readonly CanvasFlowNode[]): Rect[] {
  const sessions = new Map(layout.nodes.map((node) => [node.id, node]))
  const trees = subagentRectsBySession(nodes, (node, sessionNodeId) => {
    const session = sessions.get(sessionNodeId)
    return session === undefined ? undefined : { x: session.x + node.position.x, y: session.y + node.position.y }
  })
  return [...trees.values()].flat()
}

/** The last tree without the hidden entries, by the tree: the same object while the tree and the list of hidden entries stay. */
const visibleTrees = new WeakMap<readonly SubagentInfo[], { hidden: readonly string[]; visible: readonly SubagentInfo[] }>()

/** The tree without the entries the user hid (ADR-0085). */
export function visibleTree(tree: readonly SubagentInfo[], hidden: readonly string[] | undefined): readonly SubagentInfo[] {
  if (hidden === undefined || hidden.length === 0) return tree
  const last = visibleTrees.get(tree)
  if (last?.hidden === hidden) return last.visible
  const visible = withoutHidden(tree, new Set(hidden))
  visibleTrees.set(tree, { hidden, visible })
  return visible
}

function useSubagentNodes({ projectId, layout }: NodeSourceContext): readonly CanvasFlowNode[] {
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const sessionIds = useMemo(() => sessionParents(layout).map((node) => node.data.sessionId as string), [layout])
  const all = useSubagentTrees(root, sessionIds)
  const hidden = useHiddenSubagents(projectId)
  // The entries the user hid are left out, and so is a tree with nothing left (ADR-0085).
  const trees = useMemo(() => {
    const shown = new Map<string, readonly SubagentInfo[]>()
    for (const [sessionId, tree] of all) {
      const visible = visibleTree(tree, hidden[sessionId])
      if (visible.length > 0) shown.set(sessionId, visible)
    }
    return shown
  }, [all, hidden])
  const expanded = useSubagentsUi((state) => state.expanded)
  const nodes = useMemo(() => buildSubagentNodes(projectId, layout, trees, expanded), [projectId, layout, trees, expanded])
  // The Epic frames' column keeps clear of the Subagent Nodes too (ADR-0032).
  useEffect(() => { publishPlaneRects(projectId, 'subagents', subagentPlaneRects(layout, nodes)) }, [projectId, layout, nodes])
  return nodes
}

/** Nothing is saved for a dropped Subagent Node: the Canvas puts it back at its place (ADR-0037). */
const moved = (): boolean => false

// `subagent` is owned too though the Layout never holds one: a stray Layout Node of that kind is
// not drawn rather than drawn without a Subagent. So is `subagent-tree`, which older versions
// wrote and main removes when it reads the Layout (src/main/layout/upgrade.ts).
const source: NodeSource = { owns: [SUBAGENT_KIND, SUBAGENT_TREE_KIND], useNodes: useSubagentNodes, moved }
export default source
