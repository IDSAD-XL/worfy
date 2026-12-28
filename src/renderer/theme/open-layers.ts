/**
 * Which layers are open over the page (worfy-ui-kit ticket 02). A layer is a dialog, a menu or the
 * list of a Select: it opens over what lies under it and takes a key press first, so Esc, the arrow
 * keys and the toasts' placement ask this helper before they act. It is the one place that knows the
 * roles; focus mode, the Canvas's Esc, the work-track panel, Run history, the toasts and the PR inbox
 * used to look for them each on their own. A Base UI popup that is still in the DOM but closing is no
 * longer a layer (ticket 03).
 */

/** The ARIA roles of a layer. */
export const LAYER_ROLES = ['dialog', 'menu', 'listbox'] as const

/** A CSS selector of every layer, open or not. */
export const LAYER_SELECTOR = LAYER_ROLES.map((role) => `[role="${role}"]`).join(', ')

/**
 * The mark of a popup of the kit (theme/kit/layer.ts, ADR-0106): by it the kit's Dialog tells the popups
 * above it, which keep their keys, from the page behind (theme/kit/Dialog.tsx).
 */
export const KIT_POPUP_ATTRIBUTE = 'data-kit-popup'

/**
 * A Base UI popup that is closing: Base UI keeps it in the DOM while it animates out (`data-ending-style`)
 * and, kept mounted, after that (`data-closed`). It is no longer a layer.
 */
const CLOSING_SELECTOR = '[data-closed], [data-ending-style]'

/**
 * Whether `element` is not inside a hidden subtree: the views of the shell stay mounted and hidden, and the Canvas not
 * yet laid out is drawn unseen (`data-unshown`, shell/AppShell.tsx).
 */
export function isShown(element: Element): boolean {
  return element.closest('[hidden], [data-unshown]') === null
}

/** Whether `element` is shown and not a popup on its way out. */
function open(element: Element): boolean {
  return isShown(element) && !element.matches(CLOSING_SELECTOR)
}

/** Whether `element` is an open layer: a layer in the page, neither hidden, inside a hidden view nor closing. */
export function isOpenLayer(element: Element): boolean {
  return element.isConnected && element.matches(LAYER_SELECTOR) && open(element)
}

/** The open layers inside `root` — the whole page by default — in document order. */
export function openLayers(root: ParentNode = document): Element[] {
  return [...root.querySelectorAll(LAYER_SELECTOR)].filter(open)
}

/** The layer `target` (of a key press, say) lies in — itself or the nearest one around it — or null. */
export function layerOf(target: EventTarget | null): Element | null {
  return target instanceof Element ? target.closest(LAYER_SELECTOR) : null
}
