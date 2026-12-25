// Who takes a dropped agent Node to bind it (canvas/overlays/BindingDrop.tsx), asked by the Canvas at the drop
// (canvas/Canvas.tsx, onNodeDragStop): a drop on a Ticket or an Epic frame binds, so it is no move — the Canvas saves
// no place, records no step of ⌘Z and puts the Node back (worfy-polish ticket 451). A module of its own: the Canvas
// finds its overlays by their files and imports none of them.

type DropTaker = (nodeId: string) => boolean

let taker: DropTaker | null = null

/** Names who takes the drops from now on; returns the function that ends that. */
export function takeBindingDrops(next: DropTaker): () => void {
  taker = next
  return () => {
    if (taker === next) taker = null
  }
}

/** Offers the drop of Node `nodeId`, dragged alone; true when it was taken to bind the Node's agent. */
export function dropBinds(nodeId: string): boolean {
  return taker?.(nodeId) ?? false
}
