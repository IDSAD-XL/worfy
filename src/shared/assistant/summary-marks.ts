// The form of the text of Summary (worfy-polish ticket 516): the few marks the model is told to write
// (src/main/assistant/summary/instructions.ts), read into plain data the window draws. Not Markdown: a `### ` line, a line
// that begins with one of three labels, and `**bold**`. Everything else — a link, a picture, HTML, code, a label it does not
// know, a `**` without its pair — stays the words it is, marks and all, so nothing of an answer is lost or acts.

export type SummaryLabel = 'waits' | 'ready' | 'work'

/** A run of words, bold or not. */
export interface SummaryWords {
  text: string
  bold: boolean
}

export type SummaryBlock =
  | { kind: 'heading'; words: SummaryWords[] }
  | { kind: 'list'; lines: { label: SummaryLabel; words: SummaryWords[] }[] }
  | { kind: 'paragraph'; words: SummaryWords[] }

const HEADING = /^\s*###\s+(\S.*)$/u
const LINE = /^\s*-\s+\[(waits|ready|work)\]\s+(\S.*)$/u

function wordsOf(text: string): SummaryWords[] {
  // The odd parts are what stood between two `**`.
  return text
    .split(/\*\*(?=\S)(.+?)(?<=\S)\*\*/u)
    .map((part, index) => ({ text: part, bold: index % 2 === 1 }))
    .filter((part) => part.text !== '')
}

export function summaryBlocks(text: string): SummaryBlock[] {
  const blocks: SummaryBlock[] = []
  /** The lines of the paragraph that goes on. */
  let open: string[] = []
  const close = (): void => {
    if (open.length > 0) blocks.push({ kind: 'paragraph', words: wordsOf(open.join('\n')) })
    open = []
  }
  for (const line of text.split(/\r?\n/u)) {
    const heading = HEADING.exec(line)
    const labelled = LINE.exec(line)
    if (heading === null && labelled === null && line.trim() !== '') {
      open.push(line)
      continue
    }
    close()
    if (heading !== null) blocks.push({ kind: 'heading', words: wordsOf(heading[1]!) })
    if (labelled !== null) {
      const last = blocks.at(-1)
      const item = { label: labelled[1] as SummaryLabel, words: wordsOf(labelled[2]!) }
      if (last?.kind === 'list') last.lines.push(item)
      else blocks.push({ kind: 'list', lines: [item] })
    }
  }
  close()
  return blocks
}
