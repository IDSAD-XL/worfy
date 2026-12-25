// How a request from outside the Canvas — an Epic or a Session of the sidebar, "Go to" of the Command palette, a match of
// ⌘F — centers it. The size is read from the Canvas's element: React Flow measures no hidden Canvas, so its own size, which
// its setCenter() takes, is the one before a resize of the window made while the chat was on screen (worfy-polish tickets
// 451 and 461).
import type { ReactFlowInstance, ReactFlowState } from '@xyflow/react'

export interface CanvasSize {
  width: number
  height: number
}

/** The size the Canvas has now; null while it is hidden, or React Flow has not measured it once. */
export function canvasSize({ domNode, width, height }: Pick<ReactFlowState, 'domNode' | 'width' | 'height'>): CanvasSize | null {
  if (domNode === null || domNode.offsetWidth === 0 || domNode.offsetHeight === 0 || width === 0 || height === 0) return null
  return { width: domNode.offsetWidth, height: domNode.offsetHeight }
}

/** Moves the Canvas so the middle of `rect` is in the middle of `size`, at `zoom`. */
export function centreOn(flow: Pick<ReactFlowInstance, 'setViewport'>, size: CanvasSize, rect: { x: number; y: number; w: number; h: number }, zoom: number): void {
  void flow.setViewport({ x: size.width / 2 - (rect.x + rect.w / 2) * zoom, y: size.height / 2 - (rect.y + rect.h / 2) * zoom, zoom }, { duration: 250 })
}
