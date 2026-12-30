// The text a comment on a quote is kept in (QuoteComments.tsx, worfy-polish ticket 102): a message's text as the
// model got it. With Masking (worfy-prompt-privacy ticket 08) the chat shows a hidden value real, in a span that
// names its placeholder (transcript-view.ts, MASKED_PLACEHOLDER); here that span counts as its placeholder, so a
// quote, its offsets and the draft kept in the window's storage never hold a real value (the epic's spec: a draft
// keeps only placeholders), and the same offsets hold with «As the model saw it» on or off. A selection that starts
// or ends inside a hidden value takes the whole value. Without hidden values the text is the element's textContent.
//
// A table the person sorted (markdown/DataTable.tsx, worfy-live-blocks ticket 05) has its rows moved on the page; each
// says its place in the text in `data-row-at`. The quote's text has them as they are written, so a quote and its offsets
// are the same whatever the order on screen.
//
// A poll in a message (polls/Poll.tsx, `data-no-quote`; worfy-live-blocks ticket 04) is no part of the quote's text: it folds
// and opens as it is answered, and a quote before or after it keeps its place.
import { MASKED_PLACEHOLDER } from './transcript-view'

const NO_QUOTE = '[data-no-quote]'

interface Piece {
  node: Text
  /** What the node counts as in the quote's text: its own text, or the placeholder of the hidden value it shows. */
  quoted: string
  masked: boolean
  /** Where it starts in the quote's text. */
  at: number
}

/** The hidden value whose span holds `node` inside `element`; null for any other text. */
function maskedSpan(node: Node, element: HTMLElement): HTMLElement | null {
  const span = node.parentElement?.closest<HTMLElement>(`[${MASKED_PLACEHOLDER}]`) ?? null
  return span !== null && element.contains(span) ? span : null
}

const hasMovedRows = (element: HTMLElement): boolean => element.querySelector('tr[data-row-at]') !== null

/** The row of a sorted table `node` is in; null for any other text. */
const movedRow = (node: Node): HTMLElement | null => node.parentElement?.closest<HTMLElement>('tr[data-row-at]') ?? null

/** The pieces of `element` in the order of the text: the rows of each sorted table back in their places. */
function asWritten(element: HTMLElement, pieces: Piece[]): Piece[] {
  if (!hasMovedRows(element)) return pieces
  const out: Piece[] = []
  let rows: { piece: Piece; at: number }[] = []
  let body: Element | null = null
  const put = (): void => {
    out.push(...rows.sort((a, b) => a.at - b.at).map(({ piece }) => piece))
    rows = []
  }
  for (const piece of pieces) {
    const row = movedRow(piece.node)
    if (row === null || row.parentElement !== body) put()
    body = row?.parentElement ?? null
    if (row === null) out.push(piece)
    else rows.push({ piece, at: Number(row.dataset['rowAt']) })
  }
  put()
  return out
}

/**
 * The text nodes of `element` as they stand on the page, each with what it counts as and where; the text nodes of one
 * hidden value count once.
 */
function pieces(element: HTMLElement): Piece[] {
  const walker = element.ownerDocument.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */)
  const out: Piece[] = []
  let lastSpan: HTMLElement | null = null
  const hasPoll = element.querySelector(NO_QUOTE) !== null
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node as Text
    if (hasPoll && text.parentElement?.closest(NO_QUOTE) != null) continue
    const span = maskedSpan(text, element)
    if (span === null) out.push({ node: text, quoted: text.data, masked: false, at: 0 })
    else out.push({ node: text, quoted: span === lastSpan ? '' : (span.getAttribute(MASKED_PLACEHOLDER) ?? ''), masked: true, at: 0 })
    lastSpan = span
  }
  let at = 0
  for (const piece of asWritten(element, out)) {
    piece.at = at
    at += piece.quoted.length
  }
  return out
}

/** The text of `element` as the model got it: each hidden value as its placeholder, the rows of a sorted table as written. */
export function quoteText(element: HTMLElement): string {
  return asWritten(element, pieces(element))
    .map((piece) => piece.quoted)
    .join('')
}

/**
 * The offset of a point (node, offset) in quoteText(element): of the first character after it for the start of a
 * selection, of the last one before it for the end. A point inside a hidden value goes to its start or to its end.
 */
export function quoteOffset(element: HTMLElement, node: Node, offset: number, side: 'start' | 'end'): number {
  const point = element.ownerDocument.createRange()
  point.setStart(node, offset)
  const all = pieces(element)
  if (side === 'end') {
    const last = all.findLast((piece) => (piece.node === node ? offset > 0 : point.comparePoint(piece.node, 0) < 0))
    if (last === undefined) return 0
    return last.at + (last.node === node && !last.masked ? Math.min(offset, last.quoted.length) : last.quoted.length)
  }
  const first = all.find((piece) => (piece.node === node ? offset < piece.node.data.length : point.comparePoint(piece.node, 0) >= 0))
  if (first === undefined) return all.reduce((sum, piece) => sum + piece.quoted.length, 0)
  return first.at + (first.node === node && !first.masked ? offset : 0)
}

/** Whether `range` takes in some text of `node`. */
const covers = (range: Range, node: Text): boolean =>
  range.intersectsNode(node) && (range.endContainer === node ? range.endOffset : node.data.length) > (range.startContainer === node ? range.startOffset : 0)

/** Whether `range` has text of a poll in it: no quote can hold that. A press on a whole paragraph ends at the start of what stands after it, and takes none. */
export function touchesPoll(element: HTMLElement, range: Range): boolean {
  return [...element.querySelectorAll(NO_QUOTE)].some((poll) => {
    const walker = element.ownerDocument.createTreeWalker(poll, 4 /* NodeFilter.SHOW_TEXT */)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) if (covers(range, node as Text)) return true
    return false
  })
}

/** Whether `range` runs over rows of a sorted table that do not follow each other in the text: no quote says what it shows. */
export function crossesMovedRows(element: HTMLElement, range: Range): boolean {
  if (!hasMovedRows(element)) return false
  const covered = pieces(element).filter(({ node }) => covers(range, node))
  return covered.some((piece, index) => index > 0 && piece.at !== covered[index - 1]!.at + covered[index - 1]!.quoted.length)
}

/**
 * A range over the characters `start`...`end` of quoteText(element); a hidden value it touches is taken whole. Null when
 * the text is shorter, and when a sort has moved the rows between its ends.
 */
export function quoteRange(element: HTMLElement, start: number, end: number): Range | null {
  const all = asWritten(element, pieces(element))
  const first = all.findIndex(({ at, quoted }) => start < at + quoted.length)
  const last = all.findIndex(({ at, quoted }, index) => index >= first && end <= at + quoted.length)
  if (first === -1 || last === -1) return null
  const [from, to] = [all[first]!, all[last]!]
  const range = element.ownerDocument.createRange()
  range.setStart(from.node, from.masked ? 0 : start - from.at)
  range.setEnd(to.node, to.masked ? to.node.data.length : end - to.at)
  // An end that stands before the start on the page leaves the range empty.
  return range.collapsed || crossesMovedRows(element, range) ? null : range
}
