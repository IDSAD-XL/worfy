// The Canvas of the active Project: an endless plane with a dot grid, drawn by React Flow.
//
// The Layout comes from main (useLayout.ts) and changes only through operations sent to it.
// Dragging and resizing are optimistic: React Flow moves the Node locally at once, and the result
// is sent when the mouse is released. A Layout that arrives from main replaces the local Nodes,
// except the position and size of a Node still being dragged or resized.
//
// Node sources (extensions.ts) add Nodes computed from elsewhere — the Epic frames and Tickets
// from the workflow model. They are drawn after the Layout's Nodes; dropping one after a drag goes
// to its source, which saves what it needs in the Layout, instead of a `move` operation — through
// the same LayoutOps, into the drop's one ⌘Z step (extensions.ts dropNodes()).
//
// Navigation: the wheel pans, ⌘ + wheel (and a pinch) zooms around the pointer, ⌘= / ⌘− zoom
// in and out, dragging with Space held or with the middle button pans, dragging on an empty spot
// selects. A double click on an empty spot creates a `note` Node.
//
// The camera is this screen's own, not part of the Layout (worfy-link ticket 06): the Canvas opens
// at the camera main saved for this machine (`viewport.get`), and the end of every pan or zoom
// saves it (`viewport.set`). No other window hears of it, and the Layout does not change.
//
// Every operation sent from here is recorded for ⌘Z / ⇧⌘Z (history.ts); the keys themselves, and
// Delete to the trash, are handled by overlays/SelectionToolbar.tsx.
//
// The arrow keys move the selected Nodes: a series of presses is saved as a drag is (arrow-nudge.ts).
//
// Snapping (snapping.ts, worfy-week ticket 06): while a Layout Node or an Epic frame is dragged, it
// is shown at its snapped place — grid, alignment guides, equal gaps; none with ⌘ held — and the
// overlay draws the guides and, when the rule "Nodes never overlap" moves it off that place, the
// outline of where it lands. The drop sends the landing place, which main answers with unchanged
// (ADR-0038). A resize stops each edge short of a neighbour while the mouse is still down.
//
// The active Node (worfy-week ticket 16): a plain click on a Node makes it active while it stays
// selected; a click on the empty plane, a press anywhere outside it and Esc (except in a Terminal,
// whose shell needs Esc) end that. Only the active Node's content takes the wheel — before, the
// wheel over any Node moves the Canvas (wheel-router.ts) — and only the active Card's page takes
// the mouse (canvas.css).
//
// On the read-only screen of a Linked machine (worfy-link tickets 25 and 26, ADR-0066) no Node
// drags: `nodesDraggable` follows the level, and a Node that asks to be dragged on its own (a
// Subagent's) is held too (read-only-nodes.ts). Panning and zooming stay; overlays/ReadOnlyCanvas.tsx
// draws the notice.
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  useStoreApi,
  type NodeChange,
  type NodeTypes,
  type OnMoveEnd,
  type OnNodeDrag,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './canvas.css'
import { EPIC_FRAME_KIND, SUBAGENT_KIND } from '../../shared/layout/derived'
import { isParticipant, obstaclesFor, type Rect } from '../../shared/layout/free-place'
import { ZOOM_MAX, ZOOM_MIN, type Layout, type LayoutOpInput, type LayoutState, type Viewport } from '../../shared/layout/types'
import { SHORTCUTS } from '../../shared/shortcuts'
import { dropBinds } from '../binding/drop-taker'
import { useCanvasRequests } from '../find/canvas-requests'
import { invoke } from '../ipc'
import { isMac } from '../platform'
import { useReadOnly } from '../projects/useProjects'
import { noteCanvasLaidOut } from '../session/navigation'
import { held, matches } from '../shortcuts/match'
import { insideNodePopup } from '../theme/kit/layer'
import { isShown } from '../theme/open-layers'
import { useArrowNudge } from './arrow-nudge'
import { dropNodes, edgeSources, edgesOf, edgeTypes, nodeSources, overlays, type NodeSource } from './extensions'
import { ownedKinds, toFlowNodes } from './flow-nodes'
import { takeCamera } from './follow-request'
import { nodeTypes as registeredNodeTypes, UNKNOWN_NODE_TYPE, type CanvasFlowNode } from './nodes'
import { UnknownNode } from './UnknownNode'
import { applyRecorded, type Group, type LayoutChannel } from './history'
import type { GestureOptions } from './layout-ops'
import { LoadingProgress } from './LoadingProgress'
import { keepCamera, onMachine, useOpeningCamera } from './opening-camera'
import { useResendUnsaved } from './nodes/note-unsaved'
import { lockedForReadOnly } from './read-only-nodes'
import { applySaid, sayRefused, settleRefused } from './said-refusal'
import { currentLayout, LayoutOpsContext, screenChannel, useLayout, type LayoutOps } from './useLayout'
// Every Node type is drawn inside the chrome (tags, the pinned frame); pinned Nodes are placed
// anew for every viewport (ticket 29).
import { withNodeChrome } from './withNodeChrome'
import { usePinnedPlacement } from './pinning'
import { clearSnapGuides, planDrag, resizeObstacles, showSnapGuides, stopEdges, type Dragged, type DragPlan } from './snapping'
import { routeWheels } from './wheel-router'

const flowNodeTypes: NodeTypes = {
  ...Object.fromEntries([...registeredNodeTypes].map(([kind, type]) => [kind, withNodeChrome(type.Component)])),
  [UNKNOWN_NODE_TYPE]: withNodeChrome(UnknownNode),
}

/** The kind a double click creates. */
const NOTE_KIND = 'note'

/** The Nodes of every node source, and which source each Node came from. */
interface SourceNodes {
  nodes: readonly CanvasFlowNode[]
  sourceOf: ReadonlyMap<string, NodeSource>
}

const sameLists = (a: readonly (readonly CanvasFlowNode[])[], b: readonly (readonly CanvasFlowNode[])[]) =>
  a.length === b.length && a.every((list, index) => list === b[index])

function useSourceNodes(projectId: string, layout: Layout): SourceNodes {
  const context = { projectId, layout }
  // nodeSources is fixed when the module loads, so every render calls the same hooks in the same order.
  const lists = nodeSources.map(({ source }) => source.useNodes(context))
  // The same object while every source returns the same array, so the Canvas rebuilds its Nodes
  // only when a source has new ones.
  const [combined, setCombined] = useState<{ lists: readonly (readonly CanvasFlowNode[])[]; value: SourceNodes }>()
  if (combined !== undefined && sameLists(combined.lists, lists)) return combined.value
  const sourceOf = new Map<string, NodeSource>()
  lists.forEach((list, index) => {
    for (const node of list) sourceOf.set(node.id, nodeSources[index]!.source)
  })
  const value = { nodes: lists.length === 1 ? lists[0]! : lists.flat(), sourceOf }
  setCombined({ lists, value })
  return value
}

/** What a drag snaps against; found once when the drag starts, since nothing else moves meanwhile. */
interface DragScene {
  /** The Layout Nodes and Epic frames that are not dragged: what the lead snaps to when they are on screen. */
  neighbours: Rect[]
  /** Every other Layout Node on the plane, as main has them: what main keeps a moved Layout Node clear of. */
  layoutObstacles: Rect[]
  /** Everything else on the plane, Subagent Nodes too: what an Epic frame keeps clear of. */
  planeObstacles: Rect[]
}

/** A resize going on: where the Node was before it, where the mouse has put it, and what it stops at. */
interface ResizeSession {
  before: Rect
  raw: Rect
  obstacles: Rect[]
}

const intersects = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** The class of the active Node's element; canvas.css draws it and lets an active Card's page take the mouse. */
const ACTIVE_NODE_CLASS = 'w-node--active'

const withActiveClass = (node: CanvasFlowNode): CanvasFlowNode => ({
  ...node,
  className: node.className === undefined ? ACTIVE_NODE_CLASS : `${node.className} ${ACTIVE_NODE_CLASS}`,
})

interface FlowProps {
  projectId: string
  state: LayoutState
  /** The camera the Canvas opens at: this machine's saved one (`viewport.get`). */
  opening: Viewport
}

/**
 * Tells the shell the Canvas has been laid out once (worfy-project-panel ticket 11, session/navigation.ts): React Flow
 * has measured its pane — it does not while the view is display:none — and two frames later its Nodes, a Terminal's
 * xterm.js and a Browser's <webview> have taken their first measure too. A window that starts on the conversation lays
 * the Canvas out unseen until then (AppShell.tsx), and hides it as any other view after.
 */
function useFirstLayoutNoted(): void {
  const sized = useStore((flowState) => flowState.width > 0 && flowState.height > 0)
  useEffect(() => {
    if (!sized) return
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(noteCanvasLaidOut)
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [sized])
}

function Flow({ projectId, state, opening }: FlowProps) {
  const flow = useReactFlow<CanvasFlowNode>()
  const store = useStoreApi<CanvasFlowNode>()
  useFirstLayoutNoted()
  const wrapper = useRef<HTMLDivElement>(null)
  const dragScene = useRef<DragScene | null>(null)
  const resizes = useRef(new Map<string, ResizeSession>())
  // The active Node (worfy-week ticket 16): the one a plain click chose, as long as it stays
  // selected — any way React Flow takes the selection away ends it too. The ref serves the
  // listeners, which outlive the render they were made in.
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null)
  const activeRef = useRef<string | null>(null)
  const activate = useCallback((id: string | null) => {
    activeRef.current = id
    setActiveNodeId(id)
  }, [])
  const derived = useSourceNodes(projectId, state.layout)
  // "Show only tag" of this Project: the Nodes it hides are not selectable (toFlowNodes).
  const filter = useCanvasRequests((requests) => (requests.tagFilter?.projectId === projectId ? requests.tagFilter : null))
  const [nodes, setNodes] = useState<CanvasFlowNode[]>(() => toFlowNodes(state.layout.nodes, derived.nodes, [], filter))
  const [shown, setShown] = useState({ layout: state.layout, derived: derived.nodes, filter })
  // The latest Layout, source Nodes and tag filter for callbacks, which outlive the render they were made in.
  const latest = useRef({ layout: state.layout, derived, filter })
  useEffect(() => {
    latest.current = { layout: state.layout, derived, filter }
  }, [state.layout, derived, filter])

  // A new Layout from main, new Nodes from a source or another tag filter: rebuild the Nodes during
  // render, not in an effect, so the screen never shows the old Layout for a frame.
  if (shown.layout !== state.layout || shown.derived !== derived.nodes || shown.filter !== filter) {
    setShown({ layout: state.layout, derived: derived.nodes, filter })
    setNodes((current) => toFlowNodes(state.layout.nodes, derived.nodes, current, filter))
  }

  const edges = useMemo(
    () => edgesOf(edgeSources, [...state.layout.nodes.filter((node) => !ownedKinds.has(node.kind)), ...derived.nodes.map((node) => node.data.node)]),
    [state.layout.nodes, derived.nodes],
  )

  const ops: LayoutOps = useMemo(() => {
    // Made at the first gesture, not during the render: its callbacks read `latest`.
    let channel: LayoutChannel | undefined
    const channelNow = () =>
      (channel ??= screenChannel(projectId, {
        // Refused: put the Nodes back where main has them.
        onRefused: () => {
          const { layout, derived, filter } = latest.current
          setNodes((current) => toFlowNodes(layout.nodes, derived.nodes, current.map((node) => ({ ...node, dragging: false, resizing: false })), filter))
        },
        fallback: () => latest.current.layout,
      }))
    return {
      projectId,
      // Every operation sent here is a user's gesture and is recorded for ⌘Z (history.ts, ticket 30).
      // The one place a refusal is said, but for a caller that says it itself (layout-ops.ts, worfy-polish ticket 542).
      async apply(op: LayoutOpInput, group?: Group, options?: GestureOptions) {
        const refusal = await applyRecorded(projectId, op, channelNow(), group, options)
        if (refusal === undefined) settleRefused(projectId, op)
        else if (options?.said !== true) sayRefused(projectId, op, refusal)
        return refusal
      },
    }
  }, [projectId])

  useResendUnsaved(projectId)

  /**
   * A resize step of a Layout Node, with each edge that ran into a neighbour stopped NODE_GAP short
   * of it (decision 23): React Flow's resizer reports where the mouse put the Node, a position
   * change for the left and top edges and a size change; both are replaced by the stopped
   * rectangle. The resizer's own end goes through NodeResizeClamp.tsx, which stops it the same way.
   */
  const stopResizes = useCallback(
    (changes: NodeChange<CanvasFlowNode>[]): NodeChange<CanvasFlowNode>[] => {
      const sizing = changes.filter((change) => change.type === 'dimensions' && change.resizing !== undefined && change.dimensions !== undefined)
      if (sizing.length === 0) return changes
      const stopped = new Map<string, Rect>()
      for (const change of sizing) {
        if (change.type !== 'dimensions' || change.dimensions === undefined) continue
        const node = flow.getNode(change.id)
        if (node === undefined || latest.current.derived.sourceOf.has(node.id) || !isParticipant(node.data.node)) continue
        let session = resizes.current.get(node.id)
        if (session === undefined) {
          const { x, y, w, h } = node.data.node
          const layout = currentLayout(projectId) ?? latest.current.layout
          session = { before: { x, y, w, h }, raw: { x: node.position.x, y: node.position.y, w, h }, obstacles: resizeObstacles(layout.nodes, node.id) }
          resizes.current.set(node.id, session)
        }
        const moved = changes.find((each) => each.type === 'position' && each.id === node.id && each.position !== undefined)
        if (moved?.type === 'position' && moved.position) session.raw = { ...session.raw, x: moved.position.x, y: moved.position.y }
        session.raw = { ...session.raw, w: change.dimensions.width, h: change.dimensions.height }
        stopped.set(node.id, stopEdges(session.before, session.raw, session.obstacles))
        if (change.resizing === false) resizes.current.delete(node.id)
      }
      if (stopped.size === 0) return changes
      const out: NodeChange<CanvasFlowNode>[] = []
      for (const change of changes) {
        const rect = change.type === 'add' ? undefined : stopped.get(change.id)
        if (rect === undefined) out.push(change)
        else if (change.type === 'dimensions' && change.resizing !== undefined) {
          out.push({ id: change.id, type: 'position', position: { x: rect.x, y: rect.y } })
          out.push({ ...change, dimensions: { width: rect.w, height: rect.h } })
        } else if (change.type !== 'position') out.push(change)
      }
      return out
    },
    [flow, projectId],
  )

  /**
   * Where the dragged Nodes are shown and where they land (snapping.ts). Undefined when the Node
   * under the mouse does not snap: only a Layout Node on the plane and an Epic frame do (decision 18).
   */
  const planFor = useCallback(
    (lead: CanvasFlowNode, dragged: readonly CanvasFlowNode[], free: boolean): DragPlan | undefined => {
      const { derived } = latest.current
      const snaps = (node: CanvasFlowNode): boolean => (derived.sourceOf.has(node.id) ? node.type === EPIC_FRAME_KIND : isParticipant(node.data.node))
      if (!snaps(lead)) return undefined
      const moving = dragged.filter(snaps)
      const ids = new Set(moving.map((node) => node.id))
      const layout = currentLayout(projectId) ?? latest.current.layout
      if (dragScene.current === null) {
        const all = flow.getNodes()
        const byId = new Map(all.map((node) => [node.id, node]))
        const neighbours: Rect[] = []
        const planeObstacles: Rect[] = []
        for (const node of all) {
          if (ids.has(node.id) || node.hidden === true) continue
          const fromSource = derived.sourceOf.has(node.id)
          if (fromSource && node.type === SUBAGENT_KIND) {
            // A Subagent Node sits inside its Session's tree: its place is relative to the Session.
            const parent = node.parentId === undefined ? undefined : byId.get(node.parentId)
            const w = node.width ?? 0
            const h = node.height ?? 0
            if (parent !== undefined && w > 1 && h > 1) planeObstacles.push({ x: parent.position.x + node.position.x, y: parent.position.y + node.position.y, w, h })
            continue
          }
          if (fromSource ? node.type !== EPIC_FRAME_KIND : !isParticipant(node.data.node)) continue
          const rect = { x: node.position.x, y: node.position.y, w: node.width ?? node.data.node.w, h: node.height ?? node.data.node.h }
          neighbours.push(rect)
          planeObstacles.push(rect)
        }
        dragScene.current = { neighbours, layoutObstacles: obstaclesFor(layout.nodes, ids), planeObstacles }
      }
      const scene = dragScene.current
      const { width, height, transform } = store.getState()
      const [tx, ty, zoom] = transform
      const screen = { x: -tx / zoom, y: -ty / zoom, w: width / zoom, h: height / zoom }
      const input: Dragged[] = moving.map((node) => {
        const own = !derived.sourceOf.has(node.id)
        const w = own ? node.data.node.w : (node.width ?? 0)
        const h = own ? node.data.node.h : (node.height ?? 0)
        return { id: node.id, rect: { x: node.position.x, y: node.position.y, w, h }, layout: own }
      })
      return planDrag({
        lead: lead.id,
        dragged: input,
        neighbours: scene.neighbours.filter((rect) => intersects(rect, screen)),
        layoutObstacles: scene.layoutObstacles,
        planeObstacles: scene.planeObstacles,
        zoom,
        free,
      })
    },
    [flow, projectId, store],
  )

  const onNodeDragStart: OnNodeDrag<CanvasFlowNode> = useCallback(() => {
    dragScene.current = null
  }, [])

  const onNodeDrag: OnNodeDrag<CanvasFlowNode> = useCallback(
    (event, node, dragged) => {
      const plan = planFor(node, dragged, held(event, SHORTCUTS.dragFree))
      if (plan === undefined) return
      showSnapGuides(plan)
      if (dragged.every((each) => !plan.snapped.has(each.id) || (plan.snapped.get(each.id)!.x === each.position.x && plan.snapped.get(each.id)!.y === each.position.y))) return
      setNodes((current) => current.map((each) => (plan.snapped.has(each.id) ? { ...each, position: plan.snapped.get(each.id)! } : each)))
    },
    [planFor],
  )

  /**
   * The end of a gesture that moved `released`: each Node goes to its landing place, the place the outline showed, and is
   * saved. After the arrow keys (`keys`) a Node that lands where the Layout has it is not: a step of ⌘Z would undo nothing.
   */
  const land = useCallback(
    (lead: CanvasFlowNode, released: readonly CanvasFlowNode[], free: boolean, keys = false) => {
      const plan = planFor(lead, released, free)
      dragScene.current = null
      clearSnapGuides()
      let dragged = released.map((node) => (plan?.landing.has(node.id) ? { ...node, position: plan.landing.get(node.id)! } : node))
      if (plan !== undefined) {
        setNodes((current) => current.map((each) => (plan.landing.has(each.id) ? { ...each, position: plan.landing.get(each.id)! } : each)))
      }
      const { layout, derived } = latest.current
      if (keys) dragged = dragged.filter((node) => node.position.x !== node.data.node.x || node.position.y !== node.data.node.y)
      if (dragged.length === 0) return
      // One ⌘Z step for the whole drop, the Epic frames in it too (worfy-week ticket 08).
      const { back } = dropNodes({ projectId, layout, ops, sourceOf: derived.sourceOf }, dragged)
      // A Node whose source keeps no place for it goes back to where the source has it (ADR-0037).
      if (back.size > 0) {
        const at = new Map(derived.nodes.filter((node) => back.has(node.id)).map((node) => [node.id, node.position]))
        setNodes((current) => current.map((node) => (at.has(node.id) ? { ...node, position: at.get(node.id)!, dragging: false } : node)))
      }
    },
    [ops, planFor, projectId],
  )

  const onNodeDragStop: OnNodeDrag<CanvasFlowNode> = useCallback(
    (event, lead, released) => {
      // Dropped on a Ticket or an Epic frame to bind it: no move, the Node goes back to its place.
      if (released.length === 1 && dropBinds(lead.id)) {
        dragScene.current = null
        clearSnapGuides()
        const { layout, derived, filter } = latest.current
        setNodes((current) => toFlowNodes(layout.nodes, derived.nodes, current, filter))
        return
      }
      land(lead, released, held(event, SHORTCUTS.dragFree))
    },
    [land],
  )

  const nudged = useArrowNudge({
    wrapper,
    flow,
    setNodes,
    mayMove: (node) => !latest.current.derived.sourceOf.has(node.id) && isParticipant(node.data.node) && !node.data.node.locked,
    // No snapping: a step of the keys is shorter than the grid's. The Nodes still land clear of the others.
    land: (moved) => {
      dragScene.current = null
      land(moved[0]!, moved, true, true)
    },
  })

  const onNodesChange = useCallback(
    (changes: NodeChange<CanvasFlowNode>[]) => {
      // Removing goes through main only: Delete sends the selection to the trash (overlays/SelectionToolbar.tsx).
      const kept = nudged(stopResizes(changes.filter((change) => change.type !== 'remove')))
      setNodes((current) => applyNodeChanges(kept, current))
      // The active Node unselected ends its activity for good: selected again some other way (a
      // rectangle, the keyboard), it is not active.
      const active = activeRef.current
      if (active !== null && changes.some((change) => change.type === 'select' && change.id === active && !change.selected)) activate(null)
    },
    [nudged, stopResizes, activate],
  )

  // The camera this screen last saved; a move that ends where it started (a click on the plane) saves nothing.
  const savedCamera = useRef(opening)
  const onMoveEnd: OnMoveEnd = useCallback(
    (_event, viewport) => {
      const saved = savedCamera.current
      if (saved.x === viewport.x && saved.y === viewport.y && saved.zoom === viewport.zoom) return
      savedCamera.current = { x: viewport.x, y: viewport.y, zoom: viewport.zoom }
      keepCamera(projectId, savedCamera.current)
      void invoke('viewport.set', { projectId, viewport: savedCamera.current, ...onMachine() }).then((result) => {
        if (!result.ok) console.error('viewport.set failed:', result.error)
      })
    },
    [projectId],
  )

  const onDoubleClick = useCallback(
    (event: ReactMouseEvent) => {
      // Only the empty plane: a double click inside a Node belongs to the Node.
      if (!(event.target instanceof Element) || !event.target.classList.contains('react-flow__pane')) return
      const type = registeredNodeTypes.get(NOTE_KIND)
      if (!type) return
      const { x, y } = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      void applySaid(ops, { op: 'create', node: { kind: NOTE_KIND, x, y, w: type.defaultWidth, h: type.defaultHeight, data: { text: '' } } }, 'create the Note')
    },
    [flow, ops],
  )

  // ⌘= / ⌘− zoom, while the Canvas view is the one on screen (the Session view hides it).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // On Windows Ctrl+_ in a Terminal Node is the shell's undo (readline), not a zoom (`shellKeeps`).
      const zoomIn = matches(event, SHORTCUTS.canvasZoomIn)
      if (!zoomIn && !matches(event, SHORTCUTS.canvasZoomOut)) return
      if (wrapper.current === null || wrapper.current.offsetParent === null) return
      event.preventDefault()
      takeCamera()
      void (zoomIn ? flow.zoomIn() : flow.zoomOut())
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [flow])

  // A press, a turn of the wheel and Tab, by which React Flow brings the Node that gets the focus on screen, take the
  // camera from a request that is still open (follow-request.ts), as the zoom keys do.
  useEffect(() => {
    const root = wrapper.current
    if (root === null) return
    const onTab = (event: KeyboardEvent): void => {
      if (event.key === 'Tab') takeCamera()
    }
    root.addEventListener('pointerdown', takeCamera, true)
    root.addEventListener('wheel', takeCamera, { capture: true, passive: true })
    root.addEventListener('keydown', onTab, true)
    return () => {
      root.removeEventListener('pointerdown', takeCamera, true)
      root.removeEventListener('wheel', takeCamera, true)
      root.removeEventListener('keydown', onTab, true)
    }
  }, [])

  // A plain click activates: a click with a modifier adds to the selection instead, and a drag or
  // a selection rectangle ends without a click.
  const onNodeClick = useCallback(
    (event: ReactMouseEvent, node: CanvasFlowNode) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      activate(node.id)
    },
    [activate],
  )
  const onPaneClick = useCallback(() => activate(null), [activate])

  // A press outside the active Node, or Esc nobody else took, ends the activity. Esc inside a
  // Terminal belongs to its shell. A press inside a Card's page never reaches this window, and it
  // is inside the active Node anyway. A popup of a Node is drawn in a portal, outside the Node's
  // element: a press inside it is not a press outside (theme/kit/layer.ts, worfy-ui-kit ticket 03).
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const active = activeRef.current
      if (active === null || insideNodePopup(event.target)) return
      const node = event.target instanceof Element ? event.target.closest('.react-flow__node') : null
      if (node?.getAttribute('data-id') === active) return
      activate(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || activeRef.current === null) return
      // An Esc of another view, over the Canvas kept hidden under it, is that view's.
      if (wrapper.current === null || !isShown(wrapper.current)) return
      if (event.target instanceof Element && event.target.closest('.w-terminal') !== null) return
      activate(null)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [activate])

  // An active Node a new tag filter hides has lost its selection, which ends its activity for good (onNodesChange).
  useEffect(() => {
    const active = activeRef.current
    if (filter !== null && active !== null && flow.getNode(active)?.selectable === false) activate(null)
  }, [filter, flow, activate])

  // The wheel over a Node goes to the Canvas unless the Node is active (wheel-router.ts).
  useEffect(() => {
    const root = wrapper.current
    if (root === null) return
    return routeWheels(root, (element) => {
      const id = element.getAttribute('data-id')
      return id !== null && id === activeRef.current && flow.getNode(id)?.selected === true
    })
  }, [flow])

  // Nodes pinned to the screen are placed anew for every viewport (pinning.ts).
  const pinnedNodes = usePinnedPlacement(nodes)
  const readOnly = useReadOnly()
  // Only the active Node's object is replaced, so a drag does not redraw every Node on each frame.
  const shownNodes = useMemo(
    () =>
      lockedForReadOnly(
        activeNodeId === null ? pinnedNodes : pinnedNodes.map((node) => (node.id === activeNodeId && node.selected === true ? withActiveClass(node) : node)),
        readOnly,
      ),
    [pinnedNodes, activeNodeId, readOnly],
  )

  return (
    <LayoutOpsContext.Provider value={ops}>
      <div ref={wrapper} className="w-canvas" data-testid="canvas" data-project-id={projectId} onDoubleClick={onDoubleClick}>
        <ReactFlow<CanvasFlowNode>
          nodes={shownNodes}
          edges={edges}
          nodeTypes={flowNodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          nodesDraggable={readOnly === null}
          onNodeClick={onNodeClick}
          onPaneClick={onPaneClick}
          onNodeDragStart={onNodeDragStart}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          onMoveEnd={onMoveEnd}
          defaultViewport={opening}
          minZoom={ZOOM_MIN}
          maxZoom={ZOOM_MAX}
          panOnScroll
          zoomOnScroll={false}
          zoomActivationKeyCode={isMac() ? 'Meta' : 'Control'}
          panOnDrag={[1]}
          panActivationKeyCode="Space"
          selectionOnDrag
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          onlyRenderVisibleElements
          colorMode="system"
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="var(--canvas-dot)" bgColor="var(--canvas)" />
          {overlays.map(({ id, Component }) => (
            <Component key={id} />
          ))}
        </ReactFlow>
      </div>
    </LayoutOpsContext.Provider>
  )
}

function ProjectCanvas({ projectId }: { projectId: string }) {
  const { state, error } = useLayout(projectId)
  // React Flow takes the camera only when it mounts: the Canvas waits for both answers.
  const opening = useOpeningCamera(projectId, state?.layout)
  // The loading line counts from here: in place of the Canvas before the answers, over it after them (worfy-link ticket 33).
  const [startedAt] = useState(() => Date.now())
  if (error !== undefined) {
    return (
      <div className="w-canvas-message" role="alert">
        The canvas could not be loaded: {error}
      </div>
    )
  }
  const ready = state !== undefined && opening !== undefined
  return (
    <>
      {ready ? (
        <ReactFlowProvider>
          <Flow projectId={projectId} state={state} opening={opening} />
        </ReactFlowProvider>
      ) : (
        <div className="w-canvas" data-testid="canvas-loading-placeholder" style={{ background: 'var(--canvas)' }} />
      )}
      <LoadingProgress projectId={projectId} startedAt={startedAt} canvas={ready} />
    </>
  )
}

export interface CanvasProps {
  /** The active Project; none shows a hint instead of a Canvas. */
  projectId: string | undefined
}

export function Canvas({ projectId }: CanvasProps) {
  if (projectId === undefined) {
    return <div className="w-canvas-message">Add a project to see its canvas.</div>
  }
  // A fresh React Flow per Project: its viewport and selection belong to that Project.
  return <ProjectCanvas key={projectId} projectId={projectId} />
}
