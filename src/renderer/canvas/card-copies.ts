// One Card open in several copies (worfy-polish ticket 393): on the Canvas, in a tile of focus mode over it, as the
// Pinned Card of the Project panel, in another window. Every copy is a page of its own that holds what it last read, and
// `data.set` replaces the whole value, so a page left old would undo what the person did in another copy. The bridge
// (card-bridge.ts) knows which copies are stale; this module loads a stale one again as the person comes to it:
// - it becomes visible: its view is shown, focus mode over it closes, its window is no longer hidden;
// - the pointer or the keyboard focus gets to it, or this window gets the focus while either is on it already.
// Nothing else reloads a copy. The one the person is in keeps its page whatever the others write, and two visible copies
// that save by a timer do not reload each other. A reload loses what the page keeps only in memory.
//
// The pointer comes to the holder of the frame (`data-card-id`) before it is on the page, so the reload is ahead of a click.
// No event of this document tells of the other ways a copy comes into sight, nor of a window that gets the focus back with
// the focus still inside a frame; so while some copy is stale, and only then, they are looked at every LOOK_MS.
import { underFocusCover } from '../focus/cover'
import type { CardFrame } from './card-bridge'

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
  isStale: (copy: CardCopy) => boolean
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
  /** The pointer is over the copy or the keyboard focus is in it. */
  at: boolean
  windowFocused: boolean
}

const cardOf = (target: EventTarget | null): Element | null => (target instanceof Element ? target.closest('[data-card-id]') : null)

export function watchCardCopies(options: CardCopiesOptions): CardCopies {
  let hovered: Element | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  /** The stale copies, by their holder. A copy that has just become stale is only noted: the person is there or is not. */
  const seen = new Map<Element, Seen>()

  const seenNow = ({ element, holder }: CardCopy): Seen => {
    const visible = document.visibilityState === 'visible' && !underFocusCover(element) && element.checkVisibility()
    return { visible, at: visible && (hovered === holder || document.activeElement === element), windowFocused: document.hasFocus() }
  }

  const look = (): void => {
    const stale = options.copies().filter(options.isStale)
    for (const holder of [...seen.keys()]) if (!stale.some((copy) => copy.holder === holder)) seen.delete(holder)
    for (const copy of stale) {
      const before = seen.get(copy.holder)
      const now = seenNow(copy)
      seen.set(copy.holder, now)
      if (before === undefined) continue
      const came = (now.visible && !before.visible) || (now.at && (!before.at || (now.windowFocused && !before.windowFocused)))
      if (!came) continue
      seen.delete(copy.holder)
      options.reload(copy)
    }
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
