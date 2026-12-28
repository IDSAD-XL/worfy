// The one Session whose input field takes the focus as it opens (worfy-polish ticket 553): a Session the person has just
// made (new-session.ts). Its field is not on screen yet, and is off until main names the Session, so the ask waits here
// for MessageInput, which takes it once. A dialog or the Command palette the person has opened since keeps the focus:
// what they type there is not for the Session.
import { layerOf } from '../theme/open-layers'

let wanted: { nodeId: string; from: Element | null } | null = null

/** The dialog, menu or palette the focus is in now, or null: where the person asks for the Session (`from` of askFieldFocus). */
export const focusedLayer = (): Element | null => layerOf(document.activeElement)

/** The field of Node `nodeId` takes the focus as soon as it can be written in; `from`: the layer it was asked from, which gives the focus up. */
export function askFieldFocus(nodeId: string, from: Element | null): void {
  wanted = { nodeId, from }
}

/** Whether the field of Node `nodeId` takes the focus now; the ask for it is used up either way. */
export function takeFieldFocus(nodeId: string): boolean {
  if (wanted === null || wanted.nodeId !== nodeId) return false
  const { from } = wanted
  wanted = null
  const layer = focusedLayer()
  return layer === null || layer === from
}
