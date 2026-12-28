// The arrow keys on the Canvas (worfy-polish ticket 536). React Flow moves the selected Nodes by 5, by 20 with Shift,
// and tells of it as a `position` change alone: no drag starts and none stops, so nothing used to save the new place.
// Here a series of presses is a gesture as a drag is. While it lasts the Nodes keep the place the keys gave them, as
// dragged ones do, also when a Layout arrives; at its end they land as dropped Nodes do, clear of the others, in one
// operation and one step of ⌘Z (`land` of Canvas.tsx).
//
// A series ends NUDGE_REST_MS after its last press, and at once with any other key — the ⌘ of ⌘Z, so the move is sent
// before the undo, which waits for main's answer to it (History.after) — a press of the mouse, the window losing the
// focus, or the Canvas going away with its Project. While a button of the mouse is down the arrows move nothing: a drag
// has the Node then, and a series beside it would later take the Node away from where it was dropped.
//
// Only an arrow pressed on the Node itself, or on the rectangle around a selection, moves Nodes: React Flow also hears
// the arrows of a menu or a button inside a Node, and those are the control's own. A locked Node, a pinned one and a
// Node of a source (a Subagent's, which keeps no place of its own, ADR-0037) stay where they are.
import { useCallback, useEffect, useLayoutEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { NodeChange, ReactFlowInstance, XYPosition } from '@xyflow/react'
import type { CanvasFlowNode } from './nodes'

/** How long after its last arrow a series ends. */
export const NUDGE_REST_MS = 700

const ARROWS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

/** The elements React Flow moves the selection from: a Node's own wrapper, and the rectangle around a selection. */
const MOVES = ['react-flow__node', 'react-flow__nodesselection-rect']

/** A series going on: where each Node was before it and where the keys have put it. */
type Series = Map<string, { from: XYPosition; at: XYPosition }>

interface ArrowNudge {
  wrapper: RefObject<HTMLElement | null>
  flow: ReactFlowInstance<CanvasFlowNode>
  setNodes: Dispatch<SetStateAction<CanvasFlowNode[]>>
  /** Whether the arrows move this Node. */
  mayMove: (node: CanvasFlowNode) => boolean
  /** Saves the Nodes of a series, each at the place the keys gave it. */
  land: (moved: CanvasFlowNode[]) => void
}

/** The changes of React Flow as the Canvas takes them: those the arrows made become steps of a series, or are left out. */
export function useArrowNudge({ wrapper, flow, setNodes, mayMove, land }: ArrowNudge): (changes: NodeChange<CanvasFlowNode>[]) => NodeChange<CanvasFlowNode>[] {
  /** The arrow press React Flow is handling now, and whether it was on a Node; null at any other moment. */
  const pressed = useRef<{ own: boolean } | null>(null)
  const series = useRef<Series>(new Map())
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** Whether a button of the mouse is down. */
  const held = useRef(false)
  // The listeners and the timer outlive the render they were made in.
  const latest = useRef({ mayMove, land })
  useLayoutEffect(() => {
    latest.current = { mayMove, land }
  })

  const end = useCallback(() => {
    clearTimeout(rest.current)
    const done = series.current
    if (done.size === 0) return
    series.current = new Map()
    const moved: CanvasFlowNode[] = []
    for (const [id, { from, at }] of done) {
      const node = flow.getNode(id)
      // Gone, pinned or locked meanwhile, or back where it was: nothing to save.
      if (node === undefined || !latest.current.mayMove(node) || (from.x === at.x && from.y === at.y)) continue
      moved.push({ ...node, position: at, dragging: false })
    }
    const kept = new Set(moved.map((node) => node.id))
    setNodes((current) =>
      current.map((node) => {
        if (!done.has(node.id)) return node
        // One that is not saved is drawn where main has it: another window may have moved it meanwhile.
        const { x, y } = node.data.node
        return { ...node, dragging: false, position: kept.has(node.id) ? done.get(node.id)!.at : { x, y } }
      }),
    )
    if (moved.length > 0) latest.current.land(moved)
  }, [flow, setNodes])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!ARROWS.has(event.key)) {
        // Shift only makes the steps longer.
        if (event.key !== 'Shift') end()
        return
      }
      const own = !held.current && event.target instanceof Element && MOVES.some((name) => (event.target as Element).classList.contains(name)) && wrapper.current?.contains(event.target) === true
      if (!own) end()
      const now = { own }
      pressed.current = now
      // React Flow handles the press in this same task; a change after it is not of the keys.
      setTimeout(() => {
        if (pressed.current === now) pressed.current = null
      }, 0)
    }
    const onDown = () => {
      held.current = true
      end()
    }
    const onUp = () => {
      held.current = false
    }
    // The release over the page of a Browser is that page's: the next move back here tells of it.
    const onMove = (event: PointerEvent) => {
      if (event.buttons === 0) held.current = false
    }
    const onBlur = () => {
      held.current = false
      end()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [end, wrapper])

  // The Canvas goes with its Project: the place is saved all the same. A layout effect, before React Flow empties its store.
  useLayoutEffect(() => end, [end])

  return useCallback(
    (changes) => {
      if (pressed.current === null) return changes
      const { own } = pressed.current
      const left = new Set<string>()
      const out: NodeChange<CanvasFlowNode>[] = []
      for (const change of changes) {
        if (change.type !== 'position' || change.position === undefined) {
          out.push(change)
          continue
        }
        const node = flow.getNode(change.id)
        if (!own || node === undefined || !latest.current.mayMove(node)) {
          left.add(change.id)
          continue
        }
        series.current.set(change.id, { from: series.current.get(change.id)?.from ?? node.position, at: change.position })
        out.push({ ...change, dragging: true })
      }
      // React Flow has moved its own copy already: a new object makes it read the Node's place again.
      if (left.size > 0) setNodes((current) => current.map((node) => (left.has(node.id) ? { ...node } : node)))
      if (series.current.size > 0) {
        clearTimeout(rest.current)
        rest.current = setTimeout(end, NUDGE_REST_MS)
      }
      return out
    },
    [flow, setNodes, end],
  )
}
