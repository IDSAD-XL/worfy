// A request to show an Epic or a Ticket on the Canvas (find/CanvasFind.tsx, sources/epics.ts) made while the window
// shows what an earlier visit of the Project left (../kept-copies.ts). The old copy says where the Epic was, so the
// Canvas goes there at once; the fresh read may move it, or bring a Ticket the copy does not have. So such a request
// stays open until that read is on the Canvas, and centres once more if the place changed — unless the person has
// taken hold of the Canvas in the meantime: from then on the camera is theirs.
import type { Rect } from '../find/node-rect'

export interface Followed {
  /** Where the request centred the Canvas last; null: nowhere yet. */
  rect: Rect | null
  /** The person has pressed or scrolled on the Canvas since the request was made. */
  taken: boolean
}

/** The requests that were made on an old copy, by the object of the request. */
const followed = new WeakMap<object, Followed>()

/** What is known of a request made on an old copy; undefined for any other. */
export const followedOf = (request: object): Followed | undefined => followed.get(request)

export const sameRect = (a: Rect | null, b: Rect): boolean => a !== null && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

/** Follows a request made on an old copy, on the Canvas `dom`; answers the function that stops listening. */
export function followRequest(request: object, dom: HTMLElement | null): () => void {
  const state = followed.get(request) ?? { rect: null, taken: false }
  followed.set(request, state)
  const take = (): void => {
    state.taken = true
  }
  dom?.addEventListener('pointerdown', take, true)
  dom?.addEventListener('wheel', take, { capture: true, passive: true })
  return () => {
    dom?.removeEventListener('pointerdown', take, true)
    dom?.removeEventListener('wheel', take, true)
  }
}
