// The one open request to move the camera of the Canvas: to an Epic (sources/epics.ts), to a Ticket or another Node
// (find/CanvasFind.tsx), to a Session's Node (overlays/SessionNodes.tsx). Each of them is carried out where it is drawn;
// which one has the camera is known here alone. A new request takes the place of the one before it, whoever made it, and
// once the person has moved or zoomed the Canvas (takeCamera) none is open: the camera is theirs.
//
// A request made while the window shows what an earlier visit of the Project left (../kept-copies.ts) stays open longer.
// The old copy says where the Epic was, so the Canvas goes there at once; the fresh read may move it, or bring a Ticket
// the copy does not have. So the request ends when that read is on the Canvas, and centres once more if the place changed.
import type { Rect } from '../find/node-rect'

let open: { request: object; follows: boolean; rect: Rect | null } | null = null

/** `request` is made now: it is the open one. */
export function openRequest<T extends object>(request: T): T {
  open = { request, follows: false, rect: null }
  return request
}

export const isOpen = (request: object): boolean => open?.request === request

/** The request is carried out, or given up. */
export function endRequest(request: object): void {
  if (isOpen(request)) open = null
}

/** The person has moved or zoomed the Canvas, or is about to: no request moves it any more. */
export function takeCamera(): void {
  open = null
}

/** Whether the open `request` waits for the fresh read of the Tickets: it does once it has been seen on an `old` copy. */
export function followsRead(request: object, old: boolean): boolean {
  if (open === null || !isOpen(request)) return false
  open.follows ||= old
  return open.follows
}

/** Whether the open `request` has centred the Canvas on this very place already. */
export function centredAt(request: object, { x, y, w, h }: Rect): boolean {
  const last = isOpen(request) ? open?.rect : null
  return last != null && last.x === x && last.y === y && last.w === w && last.h === h
}

/** The open `request` centres the Canvas on `rect` now. */
export function centresOn(request: object, rect: Rect): void {
  if (open !== null && isOpen(request)) open.rect = rect
}
