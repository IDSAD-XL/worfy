// The form of the text of Summary (worfy-polish tickets 516 and 589): the few marks the model is told to write
// (src/main/assistant/summary/instructions.ts), read into plain data the window draws. Not Markdown: a `## ` line with the
// name of a Project, a `### ` line, a line that begins with one of three labels, and `**bold**`. Everything else — a link,
// a picture, HTML, code, a label it does not know, a `**` without its pair — stays the words it is, marks and all, so
// nothing of an answer is lost or acts.

export type SummaryLabel = 'waits' | 'ready' | 'work'

/** A run of words, bold or not. */
export interface SummaryWords {
  text: string
  bold: boolean
}

export type SummaryBlock =
  | { kind: 'heading'; words: SummaryWords[] }
  /** `label` null: a point under a feature the model gave none. */
  | { kind: 'list'; lines: { label: SummaryLabel | null; words: SummaryWords[] }[] }
  | { kind: 'paragraph'; words: SummaryWords[] }

const PROJECT = /^\s*##\s+(\S.*)$/u
const HEADING = /^\s*###\s+(\S.*)$/u
const LINE = /^\s*-\s+\[(waits|ready|work)\]\s+(\S.*)$/u
/** A point without a label; `[words]` before it that are no link are a label worfy does not know. */
const POINT = /^\s*-\s+(?!\[[^\]]*\](?!\())(\S.*)$/u

function wordsOf(text: string): SummaryWords[] {
  // The odd parts are what stood between two `**`.
  return text
    .split(/\*\*(?=\S)(.+?)(?<=\S)\*\*/u)
    .map((part, index) => ({ text: part, bold: index % 2 === 1 }))
    .filter((part) => part.text !== '')
}

/** `words` without the name of the Project before them, `Shop: faster search`: it stands above them already. */
function withoutName(words: SummaryWords[], name: string | null): SummaryWords[] {
  if (name === null) return words
  const before = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?:\\s*[:\u2013\u2014]|\\s-(?=\\s))\\s*(?=\\S)`, 'iu')
  let cut = before.exec(words.map((each) => each.text).join(''))?.[0].length ?? 0
  return words.flatMap((each) => {
    const gone = Math.min(cut, each.text.length)
    cut -= gone
    return gone === each.text.length ? [] : [{ ...each, text: each.text.slice(gone) }]
  })
}

/** What the text says of one Project, under its name; `name` null: what stands before the first name, or a text without one. */
export interface SummaryPart {
  name: string | null
  blocks: SummaryBlock[]
}

/** The text by its Projects, each of them once: what a second `## ` line of one name holds joins the first. */
export function summaryParts(text: string): SummaryPart[] {
  /** `above`: what stands over the first feature, so the lines that wait stay there when two parts are joined. */
  const parts: { name: string | null; above: SummaryBlock[]; features: SummaryBlock[] }[] = [{ name: null, above: [], features: [] }]
  let part = parts[0]!
  let into = part.above
  /** The lines of the paragraph that goes on. */
  let open: string[] = []
  const close = (): void => {
    if (open.length > 0) into.push({ kind: 'paragraph', words: wordsOf(open.join('\n')) })
    open = []
  }
  for (const line of text.split(/\r?\n/u)) {
    const project = PROJECT.exec(line)
    const heading = HEADING.exec(line)
    const labelled = LINE.exec(line)
    // Only under a feature: `into` holds at least its heading there.
    const point = labelled === null && into === part.features ? POINT.exec(line) : null
    if (project === null && heading === null && labelled === null && point === null && line.trim() !== '') {
      open.push(line)
      continue
    }
    close()
    if (project !== null) {
      const name = wordsOf(project[1]!)
        .map((each) => each.text)
        .join('')
        .trim()
      const known = parts.find((each) => each.name?.toLowerCase() === name.toLowerCase())
      part = known ?? { name, above: [], features: [] }
      if (known === undefined) parts.push(part)
      into = part.above
    }
    if (heading !== null) {
      into = part.features
      into.push({ kind: 'heading', words: withoutName(wordsOf(heading[1]!), part.name) })
    }
    if (labelled !== null || point !== null) {
      const last = into.at(-1)
      const item = { label: (labelled?.[1] ?? null) as SummaryLabel | null, words: withoutName(wordsOf(labelled?.[2] ?? point![1]!), part.name) }
      if (last?.kind === 'list') last.lines.push(item)
      else into.push({ kind: 'list', lines: [item] })
    }
  }
  close()
  const told = parts.map(({ name, above, features }) => ({ name, blocks: [...above, ...features] })).filter((each) => each.blocks.length > 0)
  // Names with nothing under them, and no more: the words they are.
  return told.length > 0 || text.trim() === '' ? told : [{ name: null, blocks: [{ kind: 'paragraph', words: wordsOf(text.trim()) }] }]
}
