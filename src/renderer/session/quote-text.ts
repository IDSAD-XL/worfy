// The text a comment on a quote is kept in (QuoteComments.tsx, worfy-polish ticket 102): a message's text as the
// model got it. With Masking (worfy-prompt-privacy ticket 08) the chat shows a hidden value real, in a span that
// names its placeholder (transcript-view.ts, MASKED_PLACEHOLDER); here that span counts as its placeholder, so a
// quote, its offsets and the draft kept in the window's storage never hold a real value (the epic's spec: a draft
// keeps only placeholders), and the same offsets hold with «As the model saw it» on or off. A selection that starts
// or ends inside a hidden value takes the whole value. Without hidden values the text is the element's textContent.
import { MASKED_PLACEHOLDER } from './transcript-view'

interface Piece {
  node: Text
  /** What the node counts as in the quote's text: its own text, or the placeholder of the hidden value it shows. */
  quoted: string
  masked: boolean
}

/** The hidden value whose span holds `node` inside `element`; null for any other text. */
function maskedSpan(node: Node, element: HTMLElement): HTMLElement | null {
  const span = node.parentElement?.closest<HTMLElement>(`[${MASKED_PLACEHOLDER}]`) ?? null
  return span !== null && element.contains(span) ? span : null
}

/** The text nodes of `element` in order, each with what it counts as; the text nodes of one hidden value count once. */
function pieces(element: HTMLElement): Piece[] {
  const walker = element.ownerDocument.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */)
  const out: Piece[] = []
  let lastSpan: HTMLElement | null = null
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node as Text
    const span = maskedSpan(text, element)
    if (span === null) out.push({ node: text, quoted: text.data, masked: false })
    else out.push({ node: text, quoted: span === lastSpan ? '' : (span.getAttribute(MASKED_PLACEHOLDER) ?? ''), masked: true })
    lastSpan = span
  }
  return out
}

/** The text of `element` as the model got it: each hidden value as its placeholder. */
export function quoteText(element: HTMLElement): string {
  return pieces(element)
    .map((piece) => piece.quoted)
    .join('')
}

/**
 * The offset of a point (node, offset) in quoteText(element). A point inside a hidden value goes to its start for the
 * start of a selection, to its end for the end.
 */
export function quoteOffset(element: HTMLElement, node: Node, offset: number, side: 'start' | 'end'): number {
  const point = element.ownerDocument.createRange()
  point.setStart(node, offset)
  let at = 0
  for (const piece of pieces(element)) {
    if (piece.node === node) {
      if (!piece.masked) return at + Math.min(offset, piece.quoted.length)
      if (offset === 0) return at
      if (offset >= piece.node.data.length) return at + piece.quoted.length
      return side === 'start' ? at : at + piece.quoted.length
    }
    // A piece that starts at the point or after it: the point stands before it.
    if (point.comparePoint(piece.node, 0) >= 0) return at
    at += piece.quoted.length
  }
  return at
}

/**
 * A range over the characters `start`…`end` of quoteText(element); a hidden value it touches is taken whole. Null when
 * the text is shorter.
 */
export function quoteRange(element: HTMLElement, start: number, end: number): Range | null {
  const range = element.ownerDocument.createRange()
  let at = 0
  let started = false
  for (const piece of pieces(element)) {
    const length = piece.quoted.length
    if (!started && start < at + length) {
      range.setStart(piece.node, piece.masked ? 0 : start - at)
      started = true
    }
    if (started && end <= at + length) {
      range.setEnd(piece.node, piece.masked ? piece.node.data.length : end - at)
      return range
    }
    at += length
  }
  return null
}
