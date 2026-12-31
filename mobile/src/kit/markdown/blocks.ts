// An agent's text as plain values to draw (markdown.tsx): the same markdown as in the chat of worfy, remark with the tables and
// task lists of GitHub and every line break of the author. A link leads to the web only: a file is on the computer. An image
// is its words, since it would be fetched from wherever the text points; HTML is shown as text. Pure: no React.
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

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
}
type Look = Omit<Span, 'text'>
type Addresses = ReadonlyMap<string, string>

const processor = unified().use(remarkParse).use(remarkGfm)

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

function read(nodes: readonly Node[], addresses: Addresses): Block[] {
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
        return [{ kind: 'quote', blocks: read(children, addresses) }]
      case 'list':
        return [{ kind: 'list', items: children.map((item, at) => ({ mark: markOf(node, item, at), blocks: read(item.children ?? [], addresses) })) }]
      case 'table': {
        const [head = [], ...rows] = children.map((row) => (row.children ?? []).map((cell) => spansOf(cell.children ?? [], addresses)))
        return [{ kind: 'table', head, right: head.map((_, at) => node.align?.[at] === 'right'), rows: rows.map((row) => head.map((_, at) => row[at] ?? [])) }]
      }
      case 'footnoteDefinition': {
        const [first, ...rest] = read(children, addresses)
        const mark: Span = { text: `[${node.label ?? node.identifier ?? ''}] ` }
        return first?.kind === 'text' ? [{ kind: 'text', spans: [mark, ...first.spans] }, ...rest] : [{ kind: 'text', spans: [mark] }, ...(first === undefined ? [] : [first]), ...rest]
      }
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

/** `keep`: not for a text that still grows, which would push out the others with every word. */
export function blocksOf(markdown: string, keep = true): Block[] {
  const known = kept.get(markdown)
  if (known !== undefined) {
    kept.delete(markdown)
    kept.set(markdown, known)
    return known
  }
  const { children = [] } = processor.parse(markdown) as Node
  const blocks = read(children, addressesOf(children))
  if (!keep) return blocks
  if (kept.size >= KEPT) kept.delete(kept.keys().next().value!)
  kept.set(markdown, blocks)
  return blocks
}

export const plainOf = (spans: readonly Span[]): string => spans.map(({ text }) => text).join('')
