// The words found by the search of the Settings window, painted over its text (worfy-polish ticket 555) with the CSS
// Custom Highlight API, as find in a transcript does (session/transcript-find.ts). No section takes part: whatever it
// draws — a row, a check of Health, a shortcut — is painted, and painted again when its text changes.
import { useEffect } from 'react'

/** The name of the highlight in CSS (settings.css). */
export const FOUND_WORDS = 'worfy-settings-found'

/** The places of `words` in the text under `root`, whatever the case; a hidden row has none. */
export function foundRanges(root: Element, words: readonly string[]): Range[] {
  if (words.length === 0) return []
  // The longest first: "interfaces" is one place, not "interface" and a rest.
  const pattern = new RegExp([...words].sort((a, b) => b.length - a.length).map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|'), 'giu')
  const ranges: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) =>
    node instanceof Element ? (node.hasAttribute('hidden') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT,
  )
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    for (const match of (node as Text).data.matchAll(pattern)) {
      const range = document.createRange()
      range.setStart(node, match.index)
      range.setEnd(node, match.index + match[0].length)
      ranges.push(range)
    }
  }
  return ranges
}

interface Highlights {
  set: (name: string, highlight: unknown) => void
  delete: (name: string) => void
}

/** The registry of the page; undefined where the API is missing (jsdom). */
const registry = (): Highlights | undefined => (globalThis as { CSS?: { highlights?: Highlights } }).CSS?.highlights

/** Brings `range` into the middle of `body`, unless it is in sight. */
function show(range: Range, body: Element): void {
  const element = range.startContainer.parentElement
  if (element === null) return
  const [at, view] = [element.getBoundingClientRect(), body.getBoundingClientRect()]
  if (at.top < view.top || at.bottom > view.bottom) element.scrollIntoView?.({ block: 'center' })
}

/**
 * Paints `words` in the pane and in the names of the section list while there are any. The first one found in the body of
 * the pane comes into sight, once for each query and section: `key` changes with them.
 */
export function useFoundWords(elements: { pane: Element | null; list: Element | null; body: Element | null }, words: readonly string[], key: string): void {
  const { pane, list, body } = elements
  const joined = words.join(' ')
  useEffect(() => {
    const searched = joined === '' ? [] : joined.split(' ')
    const highlights = registry()
    if (searched.length === 0 || pane === null || highlights === undefined) return undefined
    let shown = false
    const paint = (): void => {
      const inPane = foundRanges(pane, searched)
      const inList = list === null ? [] : [...list.querySelectorAll('.w-row__label')].flatMap((label) => foundRanges(label, searched))
      highlights.set(FOUND_WORDS, new Highlight(...inPane, ...inList))
      const first = body === null ? undefined : inPane.find((range) => body.contains(range.startContainer))
      if (shown || first === undefined || body === null) return
      shown = true
      show(first, body)
    }
    paint()
    // Text that comes later (the checks of Health, the Vendors) and a row that takes another one.
    const changes = new MutationObserver(paint)
    for (const root of [pane, list]) if (root !== null) changes.observe(root, { subtree: true, childList: true, characterData: true, attributeFilter: ['hidden'] })
    return () => {
      changes.disconnect()
      highlights.delete(FOUND_WORDS)
    }
  }, [pane, list, body, joined, key])
}
