/**
 * True when the user is in no field: the focus is on nothing, or on an element around `inside`, a part
 * of a Terminal Node. A click on what takes no focus itself, the title of the Node or a note in it,
 * puts the focus on the wrapper React Flow draws around the Node, in focus mode on its layer.
 */
export function focusIsNowhere(inside: Element | null): boolean {
  const active = document.activeElement
  return active === null || active === document.body || (inside !== null && active !== inside && active.contains(inside))
}
