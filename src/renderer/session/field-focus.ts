// The one Session whose input field takes the focus as it opens (worfy-polish ticket 553): a Session the person has just
// made (new-session.ts). Its field is not on screen yet, and is off until main names the Session, so the ask waits here
// for MessageInput, which takes it once.
let wanted: string | null = null

/** The field of Node `nodeId` takes the focus as soon as it can be written in. */
export function askFieldFocus(nodeId: string): void {
  wanted = nodeId
}

/** Whether the focus was asked for the field of Node `nodeId`; the ask is used up. */
export function takeFieldFocus(nodeId: string): boolean {
  if (wanted !== nodeId) return false
  wanted = null
  return true
}
