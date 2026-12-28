// The manual Binding on the Canvas (ticket 16): drag a Session's (or the Orchestrator's) Node or a
// Subagent's Node and drop it on a Ticket or on an Epic's frame — the agent is bound there by hand
// (bindings.json in the Project's data folder, src/main/layout/bindings.ts), and its Node goes back
// to its place, so the gesture binds without moving anything. While the pointer is
// over a target, the target is outlined with "Bind to …". Right-clicking a Node bound by hand
// opens a menu with "Remove binding", after which its automatic Binding applies again. The menu is the
// kit's ContextMenu (theme/kit/ContextMenu.tsx, worfy-ui-kit ticket 12): named, it takes the focus and
// gives it back, and the wheel outside it closes it, as the Canvas moves under it. The Binding removed is that of
// the conversation the Node shows at the click: `/clear` may begin another one while the menu is open
// (worfy-polish ticket 423).
//
// The overlay draws only the outline and the menu. It learns of drags from React Flow's store and
// of the pointer from the window; at the drop the Canvas asks it first (binding/drop-taker.ts), and a
// drop it takes is saved as no move and is no step of ⌘Z: the Canvas puts the Node back
// (worfy-polish ticket 451).
//
// Nothing takes a drop while the Tickets on the Canvas are what an earlier visit of the Project left (projects/confirmed.ts).
//
// On a read-only screen (worfy-link ticket 25) no Node is dragged (overlays/ReadOnlyCanvas.tsx), so
// nothing is bound, and "Remove binding" is inactive, saying why.
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useReactFlow, useStoreApi, ViewportPortal, type InternalNode } from '@xyflow/react'
import { bindingTargetLabel } from '../../../shared/binding/resolve'
import type { BindingAgent } from '../../../shared/ipc/bindings'
import { EPIC_FRAME_KIND, TICKET_KIND } from '../../../shared/layout/derived'
import { agentOfNode, dropTargetAt, type DropCandidate } from '../../binding/drop'
import { takeBindingDrops } from '../../binding/drop-taker'
import { bindManually, manualOf, removeManualBinding, useManualBindings } from '../../binding/store'
import { drawnUnderTagFilter, useCanvasRequests } from '../../find/canvas-requests'
import { useTicketsWait } from '../../projects/confirmed'
import { writeItem } from '../../projects/read-only'
import { activeProject, useProjects, useReadOnly } from '../../projects/useProjects'
import { ContextMenu } from '../../theme/kit/ContextMenu'
import { MenuItem } from '../../theme/kit/Menu'
import type { CanvasFlowNode } from '../nodes'
import type { SubagentNodeData } from '../sources/subagents'
import { applyLayoutOp } from '../useLayout'

export const order = 60

function candidateOf(node: InternalNode<CanvasFlowNode>): DropCandidate | null {
  if (node.hidden) return null
  const { x, y } = node.internals.positionAbsolute
  const rect = { x, y, w: node.measured.width ?? node.width ?? 0, h: node.measured.height ?? node.height ?? 0 }
  const data = node.data.node.data as { ticket?: { epic: string; num: number }; epic?: { epic: string } }
  if (node.type === TICKET_KIND && data.ticket) return { kind: 'ticket', target: { kind: 'ticket', epic: data.ticket.epic, num: data.ticket.num }, rect }
  if (node.type === EPIC_FRAME_KIND && data.epic) return { kind: 'epic', target: { kind: 'epic', epic: data.epic.epic }, rect }
  return null
}

interface Drag {
  nodeId: string
  agent: BindingAgent
  subagent: SubagentNodeData | null
}

const styles = {
  outline: {
    position: 'absolute',
    boxSizing: 'border-box',
    border: '2px dashed var(--accent)',
    borderRadius: 'var(--radius-node)',
    pointerEvents: 'none',
    zIndex: 1000,
  },
  label: {
    position: 'absolute',
    top: -24,
    left: 0,
    padding: '2px 6px',
    borderRadius: 'var(--radius-chip)',
    background: 'var(--surface)',
    border: '1px solid var(--accent)',
    color: 'var(--text)',
    fontSize: 'var(--text-12)',
    whiteSpace: 'nowrap',
  },
  menu: { minWidth: 160, padding: 4 },
} satisfies Record<string, CSSProperties>

function BindingDropFor({ projectId, root }: { projectId: string; root: string }) {
  const flow = useReactFlow<CanvasFlowNode>()
  const store = useStoreApi<CanvasFlowNode>()
  const manual = useManualBindings(projectId)
  const readOnly = useReadOnly()
  const [hover, setHover] = useState<DropCandidate | null>(null)
  /** `agent`: whom the Node showed as the menu opened. */
  const [menu, setMenu] = useState<{ x: number; y: number; nodeId: string; agent: BindingAgent } | null>(null)
  const waits = useTicketsWait(root)
  const latest = useRef({ manual, waits })
  useEffect(() => {
    latest.current = { manual, waits }
  })

  useEffect(() => {
    /** The Node the button of the mouse is down on; the arrow keys draw a Node they move as dragged too (../arrow-nudge.ts), with no button down. */
    let pressed: string | null = null
    let drag: Drag | null = null
    let pointer: { x: number; y: number } | null = null
    let shown = ''

    const show = (next: DropCandidate | null) => {
      const key = next === null ? '' : `${bindingTargetLabel(next.target)}|${next.rect.x}|${next.rect.y}|${next.rect.w}|${next.rect.h}`
      if (key === shown) return
      shown = key
      setHover(next)
    }
    const targetUnderPointer = (): DropCandidate | null => {
      if (pointer === null || drag === null || latest.current.waits !== null) return null
      const point = flow.screenToFlowPosition(pointer)
      const candidates: DropCandidate[] = []
      // A Ticket or a frame "Show only tag" hides takes no drop: nobody sees what it would bind to.
      const filter = useCanvasRequests.getState().tagFilter
      for (const node of store.getState().nodeLookup.values()) {
        if (node.id === drag.nodeId || !drawnUnderTagFilter(filter, projectId, node.data.node.tags)) continue
        const candidate = candidateOf(node)
        if (candidate) candidates.push(candidate)
      }
      return dropTargetAt(point, candidates)
    }

    const onDown = (event: MouseEvent) => {
      const element = event.target instanceof Element ? event.target.closest('.react-flow__node') : null
      const id = element?.getAttribute('data-id')
      pressed = (id ? flow.getNode(id)?.id : undefined) ?? null
    }
    // Not `mouseup`: d3-drag keeps it to itself. The drop that follows reads `drag`.
    const onUp = () => {
      pressed = null
    }
    const onMove = (event: MouseEvent) => {
      pointer = { x: event.clientX, y: event.clientY }
      if (drag) show(targetUnderPointer())
    }

    /** The Canvas's question at the drop of a Node dragged alone: over a target, its agent is bound there. */
    const stopTaking = takeBindingDrops((nodeId) => {
      if (drag?.nodeId !== nodeId) return false
      const done = drag
      const target = targetUnderPointer()
      drag = null
      pressed = null
      show(null)
      if (target === null) return false
      void bindManually(projectId, done.agent, target.target).then((error) => {
        if (error !== undefined) console.error('bindings.set failed:', error)
      })
      // The drop is the user's work with the Node (ADR-0076, point 2). A Subagent's Node is not in the Layout (ADR-0037).
      if (done.subagent === null) void applyLayoutOp(projectId, { op: 'touch', id: nodeId })
      return true
    })

    const unsubscribe = store.subscribe((state) => {
      const dragging = state.nodes.filter((node) => node.dragging === true)
      if (drag === null) {
        // One agent Node dragged alone; a selection dragged together does not bind.
        const [node] = dragging
        if (dragging.length !== 1 || !node || pressed !== node.id) return
        const found = agentOfNode(node)
        if (found) {
          drag = { nodeId: node.id, ...found }
          show(targetUnderPointer())
        }
        return
      }
      if (dragging.some((node) => node.id === drag!.nodeId)) return
      // Ended without a drop: the Node left the Canvas meanwhile.
      drag = null
      show(null)
    })

    const onContextMenu = (event: MouseEvent) => {
      const element = event.target instanceof Element ? event.target.closest('.react-flow__node') : null
      const id = element?.getAttribute('data-id')
      const node = id ? flow.getNode(id) : undefined
      const found = node ? agentOfNode(node) : null
      if (!node || !found || !manualOf(latest.current.manual, found.agent)) return
      event.preventDefault()
      setMenu({ x: event.clientX, y: event.clientY, nodeId: node.id, agent: found.agent })
    }

    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    window.addEventListener('mousemove', onMove, true)
    window.addEventListener('contextmenu', onContextMenu, true)
    return () => {
      stopTaking()
      unsubscribe()
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
      window.removeEventListener('mousemove', onMove, true)
      window.removeEventListener('contextmenu', onContextMenu, true)
    }
  }, [flow, store, projectId])

  return (
    <>
      {hover ? (
        <ViewportPortal>
          <div style={{ ...styles.outline, left: hover.rect.x, top: hover.rect.y, width: hover.rect.w, height: hover.rect.h }} data-testid="binding-drop-target" data-target={bindingTargetLabel(hover.target)}>
            <span style={styles.label}>Bind to {bindingTargetLabel(hover.target)}</span>
          </div>
        </ViewportPortal>
      ) : null}
      <ContextMenu at={menu} onClose={() => setMenu(null)} label="Binding" testId="binding-menu" style={styles.menu} inNode>
        {/* No look of its own: the kit's item (theme/kit/menu.css) draws it, as in every menu (worfy-polish 222). */}
        <MenuItem
          {...writeItem(readOnly ?? waits, () => {
            if (menu === null) return
            const node = flow.getNode(menu.nodeId)
            // A Node that has left the Canvas names no other conversation.
            const agent = node ? agentOfNode(node)?.agent : menu.agent
            setMenu(null)
            if (agent === undefined) return
            void removeManualBinding(projectId, agent).then((error) => {
              if (error !== undefined) console.error('bindings.remove failed:', error)
            })
          })}
        >
          Remove binding
        </MenuItem>
      </ContextMenu>
    </>
  )
}

export default function BindingDrop() {
  const project = activeProject(useProjects())
  return project ? <BindingDropFor key={project.id} projectId={project.id} root={project.path} /> : null
}
