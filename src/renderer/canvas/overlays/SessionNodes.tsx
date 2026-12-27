// Keeps a Session Node on the Canvas for every live Session of the Project, wherever it was
// started (ticket 14; the plan is src/renderer/claude-home/session-nodes.ts): a Node appears when a
// Session starts and stays, finished, after its process is gone. The overlay draws nothing; it
// sends Layout operations to main and centers the Canvas on a Session's Node when the sidebar
// asks for it (claude-home/focus.ts). A new Session whose Binding is known when its Node is made
// gets its Node next to its Ticket or Epic, right of the strip of Epic frames (worfy-canvas
// ticket 11, session-spot.ts); a Node already made is not moved when the Binding shows up later.
// A Codex thread started in a terminal that changed lately counts as live (activeCodexSessions,
// worfy-multi-vendor ticket 27) and gets its Node the same way.
import { useEffect, useRef } from 'react'
import { useReactFlow, useStoreApi } from '@xyflow/react'
import { ZOOM_MAX, ZOOM_MIN } from '../../../shared/layout/types'
import { useManualBindings } from '../../binding/store'
import { useSessionFocus } from '../../claude-home/focus'
import { activeCodexSessions, planSessionNodes, worfySessionIds } from '../../claude-home/session-nodes'
import { useClaudeHome } from '../../claude-home/useClaudeHome'
import { invoke } from '../../ipc'
import { activeProject, useProjects } from '../../projects/useProjects'
import { useWorkflow } from '../../workflow/useWorkflow'
import { canvasSize, centreOn } from '../centre-on'
import { endRequest, isOpen } from '../follow-request'
import type { CanvasFlowNode } from '../nodes'
import { applyLayoutOp, useLayout } from '../useLayout'
import { bindingSpots } from './session-spots'

export const order = 50

/** Frames a focus request waits for its Node to reach React Flow, shown: about a second. */
const FOCUS_TRIES = 60

/** Session ids that had a Node in this run of the app, by Project: a Node the user removed stays removed. */
const seenByProject = new Map<string, Set<string>>()

function seenOf(projectId: string): Set<string> {
  let seen = seenByProject.get(projectId)
  if (seen === undefined) {
    seen = new Set()
    seenByProject.set(projectId, seen)
  }
  return seen
}

/** Session ids that worfy's own Sessions have now (`agent.list`); empty when main does not answer. */
async function runningIds(): Promise<string[]> {
  const result = await invoke('agent.list')
  if (result.ok) return result.value.map((session) => session.sessionId)
  console.error('agent.list failed:', result.error)
  return []
}

function useFocusRequests(projectId: string): void {
  const flow = useReactFlow()
  const store = useStoreApi()
  const request = useSessionFocus((state) => state.request)
  useEffect(() => {
    if (!request || request.projectId !== projectId) return
    // The sidebar shows a hidden Node and switches to the Canvas just before it asks: the Node may
    // reach React Flow, and the Canvas get its size, a few frames later. Wait for both, up to a second.
    let frame = 0
    let tries = 0
    const attempt = (): void => {
      if (!isOpen(request)) return
      const node = flow.getNode(request.nodeId)
      const size = canvasSize(store.getState())
      if (!node || node.hidden === true || size === null) {
        tries += 1
        if (tries < FOCUS_TRIES) frame = requestAnimationFrame(attempt)
        else endRequest(request)
        return
      }
      endRequest(request)
      const w = node.width ?? node.measured?.width ?? 0
      const h = node.height ?? node.measured?.height ?? 0
      const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, flow.getZoom()))
      centreOn(flow, size, { x: node.position.x, y: node.position.y, w, h }, zoom)
      // Select only this Node, from the Nodes the Canvas holds. Not resetSelectedElements() and
      // addSelectedNodes(): the second compares with React Flow's own copy, which still says
      // "selected" for a Node that was selected before (e.g. by the click on its Hide button), so
      // the Node would be deselected and never selected again. A Node "Show only tag" hides is not
      // selectable (flow-nodes.ts): the selection then goes away, and nothing takes its place.
      const { nodes, edges, triggerNodeChanges, triggerEdgeChanges } = store.getState()
      const chosen = (each: { id: string }): boolean => each.id === node.id && node.selectable !== false
      triggerNodeChanges(nodes.filter((each) => (each.selected ?? false) !== chosen(each)).map((each) => ({ type: 'select' as const, id: each.id, selected: chosen(each) })))
      triggerEdgeChanges(edges.filter((edge) => edge.selected === true).map((edge) => ({ type: 'select' as const, id: edge.id, selected: false })))
    }
    attempt()
    return () => cancelAnimationFrame(frame)
    // Only a new request moves the Canvas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, projectId])
}

function SessionNodesSync({ projectId, root }: { projectId: string; root: string }) {
  const { live: known, history, unconfirmed } = useClaudeHome(root)
  // What an earlier visit left makes and removes no Node: the live list counts once this visit has read it.
  const live = unconfirmed ? undefined : known
  const { state } = useLayout(projectId)
  const { model } = useWorkflow(root)
  // Asks main for the Project's manual Bindings; bindingSpots reads them from the store.
  useManualBindings(projectId)
  const store = useStoreApi<CanvasFlowNode>()
  const busy = useRef(false)
  const again = useRef(false)
  const latest = useRef({ live, history, state, projectId, root, model })
  useEffect(() => {
    latest.current = { live, history, state, projectId, root, model }
  })

  useFocusRequests(projectId)

  useEffect(() => {
    if (live === undefined || state === undefined) return
    const sync = async (): Promise<void> => {
      if (busy.current) {
        again.current = true
        return
      }
      busy.current = true
      try {
        do {
          again.current = false
          const { live: current, history: past, state: layout, projectId: project, root: projectRoot } = latest.current
          if (current === undefined || layout === undefined) return
          const codex = activeCodexSessions(past, Date.now())
          const seen = seenOf(project)
          const nodes = layout.layout.nodes
          for (const node of nodes) if (typeof node.data.sessionId === 'string') seen.add(node.data.sessionId)
          const first = planSessionNodes({ live: current, codex, nodes, worfyIds: worfySessionIds(nodes, []), seen })
          if (first.create.length === 0 && first.remove.length === 0) continue
          // Only now ask main which Sessions it runs: a Session of worfy's whose Node does not name it yet.
          const worfyIds = worfySessionIds(nodes, await runningIds())
          // And what the new Sessions are bound to, at the moment their Nodes are made.
          const spots = await bindingSpots({
            root: projectRoot,
            sessionIds: first.create.map((op) => String(op.node.data?.sessionId)).filter((id) => !worfyIds.has(id)),
            model: latest.current.model,
            nodes: () => store.getState().nodeLookup.values(),
            projectId: project,
          })
          // Spots read from another Project's Canvas place nothing: the Project changed during the reads.
          const { near, keepOut } = latest.current.projectId === project ? spots : { near: undefined, keepOut: undefined }
          const plan = planSessionNodes({ live: current, codex, nodes, worfyIds, seen, near, keepOut })
          // Not the user's gestures: sent without a step of the undo history (history.ts), as the other
          // automatic writers of the Layout do. The Canvas's LayoutOps would record them.
          const target = latest.current.projectId
          for (const id of plan.remove) await applyLayoutOp(target, { op: 'remove', id })
          for (const op of plan.create) {
            seen.add(String(op.node.data?.sessionId))
            await applyLayoutOp(target, op)
          }
        } while (again.current)
      } finally {
        busy.current = false
      }
    }
    void sync()
  }, [live, history, state, store])

  return null
}

export default function SessionNodes() {
  const project = activeProject(useProjects())
  return project ? <SessionNodesSync key={project.id} projectId={project.id} root={project.path} /> : null
}
