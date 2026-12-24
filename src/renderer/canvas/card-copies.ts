// One Card open in several copies (worfy-polish ticket 393): on the Canvas, in a tile of focus mode over it, as the
// Pinned Card of the Project panel, in another window. Every copy is a page of its own that holds what it last read, and
// `data.set` replaces the whole value, so a page left old would undo what the person did in another copy. The bridge
// (card-bridge.ts) knows which copies are stale; this module loads a stale one again as the person comes to it:
// - it becomes visible: its view is shown, focus mode over it closes, its window is no longer hidden;
// - the pointer or the keyboard focus gets to it while the other one is not there yet;
// - the pointer gets to it with the focus still inside, when this window has not got the focus back yet or the newer data
//   comes from another window: the person may have been away, though the focus never left the frame;
// - this window gets the focus while either is on it already.
// Nothing else reloads a copy: not a pointer that stays on it, whatever the others write. Two visible copies that save by a
// timer do not reload each other. A reload loses what the page keeps only in memory.
//
// The pointer comes to the holder of the frame (`data-card-id`) before it is on the page, so the reload is ahead of a click.
// No event of this document tells of the other ways a copy comes into sight, nor of a window that gets the focus back with
// the focus still inside a frame; so while some copy is stale, and only then, they are looked at every LOOK_MS.
import { underFocusCover } from '../focus/cover'
import type { CardFrame, Staleness } from './card-bridge'

/** How often the stale copies are looked at. */
export const LOOK_MS = 200

/** A Card frame in this document. */
export interface CardCopy extends CardFrame {
  element: HTMLIFrameElement
  /** The element marked `data-card-id` the frame is in; it stays when the frame is replaced. */
  holder: Element
}

export interface CardCopiesOptions {
  copies: () => readonly CardCopy[]
  /** The bridge's answer for the copy; null when it is not stale. */
  staleness: (copy: CardCopy) => Staleness | null
  /** Replaces the copy's page with a new one. */
  reload: (copy: CardCopy) => void
}

export interface CardCopies {
  /** Looks at the copies now; called when a copy may have become stale. */
  look(): void
  stop(): void
}

/** Where the person was towards a stale copy at the last look. */
interface Seen {
  visible: boolean
  /** The pointer is over the copy. */
  pointer: boolean
  /** The keyboard focus is in it. */
  focus: boolean
  windowFocused: boolean
}

const cardOf = (target: EventTarget | null): Element | null => (target instanceof Element ? target.closest('[data-card-id]') : null)

/** Whether the person has come to the copy between two looks at it. */
function came(before: Seen, now: Seen, staleness: Staleness): boolean {
  if (now.visible && !before.visible) return true
  if (now.pointer && !before.pointer && (!before.focus || !before.windowFocused || staleness === 'elsewhere')) return true
  if (now.focus && !before.focus && !before.pointer) return true
  return (now.pointer || now.focus) && now.windowFocused && !before.windowFocused
}

export function watchCardCopies(options: CardCopiesOptions): CardCopies {
  let hovered: Element | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  /** The stale copies, by their holder. A copy that has just become stale is only noted: the person is there or is not. */
  const seen = new Map<Element, Seen>()

  const seenNow = ({ element, holder }: CardCopy): Seen => {
    const visible = document.visibilityState === 'visible' && !underFocusCover(element) && element.checkVisibility()
    return {
      visible,
      pointer: visible && hovered === holder,
      focus: visible && document.activeElement === element,
      windowFocused: document.hasFocus(),
    }
  }

  const look = (): void => {
    const holders = new Set<Element>()
    for (const copy of options.copies()) {
      const staleness = options.staleness(copy)
      if (staleness === null) continue
      holders.add(copy.holder)
      const before = seen.get(copy.holder)
      const now = seenNow(copy)
      seen.set(copy.holder, now)
      if (before === undefined || !came(before, now, staleness)) continue
      holders.delete(copy.holder)
      options.reload(copy)
    }
    for (const holder of [...seen.keys()]) if (!holders.has(holder)) seen.delete(holder)
    if (seen.size > 0) timer ??= setInterval(look, LOOK_MS)
    else {
      clearInterval(timer)
      timer = undefined
    }
  }

  const lookIfStale = (): void => {
    if (seen.size > 0) look()
  }
  const over = (event: Event): void => {
    hovered = cardOf(event.target)
    lookIfStale()
  }
  /** Only the pointer's way out of the window: any other move is told by the `pointerover` of where it goes. */
  const out = (event: PointerEvent): void => {
    if (event.relatedTarget !== null) return
    hovered = null
    lookIfStale()
  }
  document.addEventListener('pointerover', over, true)
  document.addEventListener('pointerout', out, true)
  document.addEventListener('focusin', lookIfStale, true)
  window.addEventListener('focus', lookIfStale)

  return {
    look,
    stop() {
      document.removeEventListener('pointerover', over, true)
      document.removeEventListener('pointerout', out, true)
      document.removeEventListener('focusin', lookIfStale, true)
      window.removeEventListener('focus', lookIfStale)
      clearInterval(timer)
    },
  }
}
