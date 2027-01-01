// An agent's text as plain values to draw (markdown.tsx): the same markdown as in the chat of worfy, remark with the tables and
// task lists of GitHub, the same ends of bare addresses, and every line break of the author. A link leads to the web only: a file
// is on the computer. An image is its words, since it would be fetched from wherever the text points; HTML is shown as text. What
// lies too deep in other lists and quotes is not moved further to the side. Pure: no React.
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { remarkAutolinkEdges } from '../../../../src/shared/markdown/autolink-edges'

export interface Span {
  text: string
  bold?: true
  italic?: true
  strike?: true
  code?: true
  href?: string
}
export interface ListItem {
  /** What stands before it: a dot, its number, or how its task is. */
  mark: string
  blocks: Block[]
}
export type Block =
  | { kind: 'text' | 'heading'; spans: Span[] }
  | { kind: 'list'; items: ListItem[] }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; blocks: Block[] }
  /** Each row has as many cells as the head. `right`: a column whose words stand at its right edge. */
  | { kind: 'table'; head: Span[][]; right: boolean[]; rows: Span[][][] }
  | { kind: 'line' }

/** What is read of a node of the tree. */
interface Node {
  type: string
  value?: string
  children?: Node[]
  url?: string
  alt?: string | null
  ordered?: boolean | null
  start?: number | null
  checked?: boolean | null
  identifier?: string
  label?: string | null
  align?: (string | null)[]
  position?: { start: { offset?: number } }
}
type Look = Omit<Span, 'text'>
type Addresses = ReadonlyMap<string, string>

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkAutolinkEdges)

/** So many lists and quotes in each other are moved to the side: more, and a phone has no room left for the words. */
const MOVED = 6
/** Of so many, nothing is read: remark needs a second for two hundred lists, and Hermes has no stack for some thousand quotes. */
const NESTED = 40
const LIST_MARK = /[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$))/y
const A_LINE = /^[ \t]*(?:(?:-[ \t]*)+|(?:\*[ \t]*)+)$/

function isTooDeep(markdown: string): boolean {
  /** How far each list is moved that the line may lie in. */
  const lists: number[] = []
  let code = false
  for (const line of markdown.split('\n')) {
    const quotes = /^(?:[ \t]*>)*/.exec(line)![0]
    const rest = line.slice(quotes.length)
    if (/^[ \t]*(?:```|~~~)/.test(rest)) code = !code
    let marks = quotes.split('>').length - 1
    if (!code && !A_LINE.test(rest)) {
      const place = rest.length - rest.trimStart().length
      while (lists.length > 0 && lists.at(-1)! >= place) lists.pop()
      LIST_MARK.lastIndex = 0
      for (let first = true; LIST_MARK.test(rest); first = false) {
        if (first) lists.push(place)
        else marks += 1
        if (marks + lists.length > NESTED) return true
      }
    }
    if (marks + lists.length > NESTED) return true
  }
  return false
}
/** The parts of a text, one after the other. */
const partsOf = (markdown: string): Node[] => (processor.runSync(processor.parse(markdown), markdown) as Node).children ?? []
const asWritten = (text: string): Block[] => [{ kind: 'text', spans: [{ text }] }]

const isSame = (a: Span, b: Span): boolean => a.bold === b.bold && a.italic === b.italic && a.strike === b.strike && a.code === b.code && a.href === b.href
function add(spans: Span[], text: string, look: Look): void {
  if (text === '') return
  const last = spans.at(-1)
  const next = { text, ...look }
  if (last !== undefined && isSame(last, next)) last.text += text
  else spans.push(next)
}

const LOOKS: Readonly<Record<string, Look>> = { strong: { bold: true }, emphasis: { italic: true }, delete: { strike: true } }
const webOf = (url = ''): Look => (/^(?:https?:\/\/|mailto:)/i.test(url) ? { href: url } : {})

function spansOf(nodes: readonly Node[], addresses: Addresses, look: Look = {}, spans: Span[] = []): Span[] {
  for (const node of nodes) {
    const { type, value = '', children = [], identifier = '' } = node
    if (type === 'inlineCode') add(spans, value, { ...look, code: true })
    else if (type === 'break') add(spans, '\n', look)
    else if (type === 'image' || type === 'imageReference') add(spans, node.alt || 'image', look)
    else if (type === 'footnoteReference') add(spans, `[${node.label ?? identifier}]`, look)
    else if (type === 'link' || type === 'linkReference') spansOf(children, addresses, { ...look, ...webOf(type === 'link' ? node.url : addresses.get(identifier)) }, spans)
    else if (children.length > 0) spansOf(children, addresses, { ...look, ...LOOKS[type] }, spans)
    else add(spans, value, look)
  }
  return spans
}

const markOf = ({ ordered, start }: Node, { checked }: Node, at: number): string => (checked === true ? '\u2713' : checked === false ? '\u25cb' : ordered === true ? `${(start ?? 1) + at}.` : '\u2022')

/** Blocks that begin with a mark which has no place of its own. */
function marked(text: string, [first, ...rest]: Block[]): Block[] {
  const mark: Span = { text }
  return first?.kind === 'text' ? [{ kind: 'text', spans: [mark, ...first.spans] }, ...rest] : [{ kind: 'text', spans: [mark] }, ...(first === undefined ? [] : [first]), ...rest]
}

/** `depth`: in how many lists and quotes they lie. */
function read(nodes: readonly Node[], addresses: Addresses, depth = 0): Block[] {
  return nodes.flatMap((node): Block[] => {
    const { type, value = '', children = [] } = node
    switch (type) {
      case 'definition':
        return []
      case 'heading':
        return [{ kind: 'heading', spans: spansOf(children, addresses) }]
      case 'code':
        return [{ kind: 'code', text: value }]
      case 'thematicBreak':
        return [{ kind: 'line' }]
      case 'blockquote':
        return depth < MOVED ? [{ kind: 'quote', blocks: read(children, addresses, depth + 1) }] : read(children, addresses, depth)
      case 'list': {
        const items = children.map((item, at) => ({ mark: markOf(node, item, at), blocks: read(item.children ?? [], addresses, depth + 1) }))
        return depth < MOVED ? [{ kind: 'list', items }] : items.flatMap(({ mark, blocks }) => marked(`${mark} `, blocks))
      }
      case 'table': {
        const [head = [], ...rows] = children.map((row) => (row.children ?? []).map((cell) => spansOf(cell.children ?? [], addresses)))
        return [{ kind: 'table', head, right: head.map((_, at) => node.align?.[at] === 'right'), rows: rows.map((row) => head.map((_, at) => row[at] ?? [])) }]
      }
      case 'footnoteDefinition':
        return marked(`[${node.label ?? node.identifier ?? ''}] `, read(children, addresses, depth))
      default: {
        // A paragraph, and HTML that stands alone.
        const spans = children.length > 0 ? spansOf(children, addresses) : value === '' ? [] : [{ text: value }]
        return spans.length === 0 ? [] : [{ kind: 'text', spans }]
      }
    }
  })
}

function addressesOf(nodes: readonly Node[], found = new Map<string, string>()): Map<string, string> {
  for (const { type, identifier = '', url = '', children = [] } of nodes) {
    // The first one counts, as in GitHub.
    if (type === 'definition' && !found.has(identifier)) found.set(identifier, url)
    addressesOf(children, found)
  }
  return found
}

/** Rows of a list come and go while a person scrolls: the last ones are not read again. */
const KEPT = 200
const kept = new Map<string, Block[]>()

/** The text that grows now, as far as nothing changes there any more, and its blocks. */
let settled: { text: string; blocks: readonly Block[] } = { text: '', blocks: [] }

/**
 * Of a text that still grows only its last part is read again, and the blocks before it stay the same objects. Whatever leads to an
 * address that comes later (`[1]: https://...`) is a link once the text is whole, and blocksOf reads it.
 */
export function growingBlocksOf(markdown: string): Block[] {
  if (!markdown.startsWith(settled.text)) settled = { text: '', blocks: [] }
  const rest = markdown.slice(settled.text.length)
  if (isTooDeep(rest)) return asWritten(markdown)
  const parts = partsOf(rest)
  const addresses = addressesOf(parts)
  // A part is there for good when its first two lines are whole: until then `#` may become a word of the part before it, and the
  // line under the names of a table a text.
  const beginOf = (at: number): number => rest.lastIndexOf('\n', (parts[at]!.position?.start.offset ?? 0) - 1) + 1
  let last = parts.length - 1
  while (last > 0 && rest.slice(beginOf(last)).split('\n', 3).length < 3) last -= 1
  if (last > 0) settled = { text: settled.text + rest.slice(0, beginOf(last)), blocks: [...settled.blocks, ...read(parts.slice(0, last), addresses)] }
  return [...settled.blocks, ...read(parts.slice(Math.max(0, last)), addresses)]
}

export function blocksOf(markdown: string): Block[] {
  const known = kept.get(markdown)
  if (known !== undefined) {
    kept.delete(markdown)
    kept.set(markdown, known)
    return known
  }
  const parts = isTooDeep(markdown) ? null : partsOf(markdown)
  const blocks = parts === null ? asWritten(markdown) : read(parts, addressesOf(parts))
  if (kept.size >= KEPT) kept.delete(kept.keys().next().value!)
  kept.set(markdown, blocks)
  return blocks
}

/** So long, one paragraph of many lines is drawn as several: iOS leaves a text of many thousand letters empty. */
const PARAGRAPH = 2_000
/** Where a line is cut that has no room: after a space near the end of it, else between two letters, never in the middle of one. */
function cutOf(line: string, room: number): number {
  const space = line.lastIndexOf(' ', room - 1) + 1
  if (space > room - 200 && space > 0) return space
  return /[\ud800-\udbff]/.test(line[room - 1] ?? '') ? room - 1 : room
}
/** A paragraph in pieces that are cut at the ends of its lines, and inside a line that is longer than a piece. */
export function piecesOf(spans: Span[]): Span[][] {
  if (spans.reduce((sum, { text }) => sum + text.length, 0) <= PARAGRAPH) return [spans]
  const all: Span[][] = [[]]
  let length = 0
  for (const { text, ...look } of spans)
    for (const [at, line] of text.split('\n').entries()) {
      if (at > 0 && length + line.length > PARAGRAPH) {
        all.push([])
        length = 0
      } else if (at > 0) add(all.at(-1)!, '\n', look)
      let left = line
      // A few letters over are better than a line cut where its look changes.
      while (length + left.length > PARAGRAPH + 200) {
        const at = cutOf(left, PARAGRAPH - length)
        add(all.at(-1)!, left.slice(0, at), look)
        left = left.slice(at)
        all.push([])
        length = 0
      }
      add(all.at(-1)!, left, look)
      length += left.length + 1
    }
  return all.filter((piece) => piece.length > 0)
}

export const plainOf = (spans: readonly Span[]): string => spans.map(({ text }) => text).join('')
