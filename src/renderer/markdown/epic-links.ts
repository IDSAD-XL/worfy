// The names of a Project's Epics as links (worfy-epic-overview ticket 13), a remark plugin that Markdown.tsx runs only
// with its opt-in prop `epicLinks`: the Orchestrator's conversation turns it on (session/SessionView.tsx), so the text
// of any other Session and of a PR comment renders as before.
//
// - The name of an Epic of the Project, in prose or as the whole of an inline code span (`worfy-daily`), becomes a link
//   that opens that Epic's overview; `<epic>/<NN>` — a Ticket's branch — one that opens it with Ticket NN.
// - Only the names the caller passes: a word like an Epic's name that is none stays text, and so does a longer word
//   that holds one (`worfy-daily-v2`), a path (`.scratch/worfy-daily/spec.md`) and a file name (`worfy-daily.md`).
// - Text in a code block, in a link and in raw HTML is never touched, as in github.ts.
//
// The link carries the Epic and the Ticket in its `data-epic` and `data-epic-ticket` attributes, and Markdown.tsx opens
// the overview on its click; its address is an in-page `#` one, which links.ts opens nothing for.

interface MdNode {
  type: string
  value?: string
  url?: string
  children?: MdNode[]
  data?: { hProperties?: Record<string, unknown> }
}

export interface EpicLinkOptions {
  /** The names of the Epics of the Project; nothing else becomes a link. */
  epics: ReadonlySet<string>
}

/** Children of these are left as they are: code, links, and what is not prose. An inline code span is read whole. */
const UNTOUCHED = new Set(['link', 'linkReference', 'code', 'html', 'definition', 'image', 'imageReference'])

/**
 * A name at a word's start — not after a letter, a digit, `_`, `@`, `/`, `#`, `.` or `-` — with a Ticket's number after
 * `/`, and not followed by what would make it a longer word, a path or a file name. Groups: 1 the name, 2 the number.
 */
const NAME = /(?<![\w@/#.-])([A-Za-z0-9][\w.-]*?)(?:\/(\d{1,4}))?(?![\w/-]|\.\w)/g

/** The same, for the whole of an inline code span. */
const WHOLE = /^([A-Za-z0-9][\w.-]*?)(?:\/(\d{1,4}))?$/

function link(epic: string, ticket: string | undefined, children: MdNode[]): MdNode {
  const hProperties: Record<string, unknown> = { className: ['w-md__epic'], dataEpic: epic }
  if (ticket !== undefined) hProperties.dataEpicTicket = String(Number(ticket))
  return { type: 'link', url: `#${epic}`, children, data: { hProperties } }
}

/** The text split into its text and the names of Epics as links. */
function tokens(value: string, epics: ReadonlySet<string>): MdNode[] {
  const out: MdNode[] = []
  let at = 0
  for (const match of value.matchAll(NAME)) {
    const [whole, name, ticket] = match
    if (name === undefined || !epics.has(name)) continue
    if (match.index > at) out.push({ type: 'text', value: value.slice(at, match.index) })
    out.push(link(name, ticket, [{ type: 'text', value: whole }]))
    at = match.index + whole.length
  }
  if (at === 0) return [{ type: 'text', value }]
  if (at < value.length) out.push({ type: 'text', value: value.slice(at) })
  return out
}

function walk(node: MdNode, epics: ReadonlySet<string>): void {
  if (!node.children) return
  const children: MdNode[] = []
  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string') {
      children.push(...tokens(child.value, epics))
      continue
    }
    if (child.type === 'inlineCode' && typeof child.value === 'string') {
      const whole = WHOLE.exec(child.value.trim())
      children.push(whole !== null && whole[1] !== undefined && epics.has(whole[1]) ? link(whole[1], whole[2], [child]) : child)
      continue
    }
    if (!UNTOUCHED.has(child.type)) walk(child, epics)
    children.push(child)
  }
  node.children = children
}

/** remark plugin: the names of the Project's Epics, and `<epic>/<NN>`, as links to the Epic overview. */
export function remarkEpicLinks(options: EpicLinkOptions) {
  return (tree: MdNode): void => {
    if (options.epics.size > 0) walk(tree, options.epics)
  }
}

/** The Epic and the Ticket a link of this plugin opens, from the properties of its `a` element; null for any other link. */
export function epicLinkOf(properties: Record<string, unknown> | undefined): { epic: string; ticket: number | null } | null {
  const epic = properties?.dataEpic
  if (typeof epic !== 'string') return null
  const ticket = properties?.dataEpicTicket
  return { epic, ticket: typeof ticket === 'string' || typeof ticket === 'number' ? Number(ticket) : null }
}
