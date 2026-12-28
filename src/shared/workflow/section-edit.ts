// The edit of one section of a markdown file (worfy-epic-overview ticket 10; ADR-0123, points 3 and 7), as text: what
// the edit channel writes in Silent mode and keeps in Full mode (src/main/ipc/epic-edit.ts). Pure, so the window can
// cut the same section out to edit it.
//
// A section runs from its heading line to the next heading of the same or a higher level, or to the end of the file;
// a `#` line inside a fenced code block is no heading. Only the lines of the section change: every other line keeps
// its bytes, line ending included. The new lines take the file's line ending (CRLF when the file has one, as
// harness/bin/ticket decides; CR in a file of lone CRs), and a BOM at the start stays there. The header of a Ticket — the lines from the top to the first `## ` heading after its
// `Status:` line, the range bin/ticket reads — is bin/ticket's alone: an edit that changes it, or adds or removes a
// `Status:` line anywhere, is refused.

/** Why an edit was refused. */
export type SectionEditRefusal = 'no-section' | 'ambiguous' | 'header'

export type SectionEditResult = { ok: true; text: string } | { ok: false; reason: SectionEditRefusal }

/** One line of a file: its text without the ending, and the ending ('' on a last line without one). */
interface Line {
  text: string
  eol: string
}

function splitLines(file: string): Line[] {
  const lines: Line[] = []
  for (const match of file.matchAll(/([^\r\n]*)(\r\n|\n|\r(?!\n)|$)/gu)) {
    if (match[0] === '' && match.index === file.length) break
    lines.push({ text: match[1]!, eol: match[2]! })
  }
  return lines
}

const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/u
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]|$)/u
// Any spelling of the Status key: the test harness/bin/ticket and epic-status find the line with.
const STATUS_ANY = /^\*{0,2}status[ \t]*\*{0,2}[ \t]*:/iu

/** Whether each line lies in a fenced code block (its fence lines included). */
function codeLines(lines: readonly Line[]): boolean[] {
  let open: string | null = null
  return lines.map(({ text }) => {
    const fence = FENCE.exec(text)?.[1]
    if (open === null) {
      if (fence !== undefined) open = fence
      return fence !== undefined
    }
    if (fence !== undefined && fence[0] === open[0] && fence.length >= open.length && text.trim() === fence) open = null
    return true
  })
}

/** The level of a heading line, 0 for any other line. */
function levelOf(line: Line, code: boolean): number {
  if (code) return 0
  return HEADING.exec(line.text)?.[1]?.length ?? 0
}

/** The lines of a Ticket's header and the count of its Status lines: what bin/ticket alone may change. */
function headerOf(lines: readonly Line[]): { header: string[]; statuses: number } {
  const code = codeLines(lines)
  const statusAt = lines.findIndex((line, index) => !code[index] && STATUS_ANY.test(line.text))
  const from = statusAt === -1 ? 0 : statusAt + 1
  let end = lines.length
  for (let index = from; index < lines.length; index++) {
    if (!code[index] && lines[index]!.text.startsWith('## ')) {
      end = index
      break
    }
  }
  const statuses = lines.filter((line, index) => !code[index] && STATUS_ANY.test(line.text)).length
  return { header: lines.slice(0, end).map((line) => line.text), statuses }
}

/** The file's line ending: CRLF when it has one, CR in a file of lone CRs, else LF. */
export function lineEnding(file: string): '\r\n' | '\r' | '\n' {
  if (file.includes('\r\n')) return '\r\n'
  return file.includes('\r') && !file.includes('\n') ? '\r' : '\n'
}

/** The byte order mark as text, written by its code so no invisible character sits in the source. */
const BOM = String.fromCharCode(0xfeff)

/** A BOM at the start of the text (U+FEFF), kept apart so a heading on the first line is still a heading. */
function splitBom(file: string): { bom: string; rest: string } {
  return file.startsWith(BOM) ? { bom: BOM, rest: file.slice(1) } : { bom: '', rest: file }
}

/** Where the section of `heading` lies in `file`, by line index (end exclusive); a refusal when there is none or more than one. */
export function findSection(file: string, heading: string): { ok: true; from: number; to: number } | { ok: false; reason: 'no-section' | 'ambiguous' } {
  const lines = splitLines(splitBom(file).rest)
  const code = codeLines(lines)
  const wanted = heading.trimEnd()
  const at = lines.flatMap((line, index) => (levelOf(line, code[index]!) > 0 && line.text.trimEnd() === wanted ? [index] : []))
  if (at.length === 0) return { ok: false, reason: 'no-section' }
  if (at.length > 1) return { ok: false, reason: 'ambiguous' }
  const from = at[0]!
  const level = levelOf(lines[from]!, false)
  let to = lines.length
  for (let index = from + 1; index < lines.length; index++) {
    const other = levelOf(lines[index]!, code[index]!)
    if (other > 0 && other <= level) {
      to = index
      break
    }
  }
  return { ok: true, from, to }
}

/** The text of the section of `heading`, heading line included, with the file's own line endings; null when there is none or more than one. */
export function sectionText(file: string, heading: string): string | null {
  const found = findSection(file, heading)
  if (!found.ok) return null
  return splitLines(splitBom(file).rest)
    .slice(found.from, found.to)
    .map((line) => line.text + line.eol)
    .join('')
}

/**
 * `file` with the section of `heading` replaced by `text` (the new section, heading line included). `ticket`: the file
 * is a Ticket, and its header must come out unchanged.
 */
export function editSection(file: string, heading: string, text: string, options: { ticket: boolean }): SectionEditResult {
  const found = findSection(file, heading)
  if (!found.ok) return found
  const { bom, rest } = splitBom(file)
  const lines = splitLines(rest)
  const eol = lineEnding(rest)
  const last = found.to === lines.length
  const typed = text.replace(/\r\n?/gu, '\n')
  const body = typed.endsWith('\n') ? typed.slice(0, -1) : typed
  const fresh: Line[] = typed === '' ? [] : body.split('\n').map((each) => ({ text: each, eol }))
  // The last section of a file without a final line ending keeps it that way.
  if (last && fresh.length > 0 && lines.at(-1)!.eol === '' && !typed.endsWith('\n')) fresh.at(-1)!.eol = ''
  const next = [...lines.slice(0, found.from), ...fresh, ...lines.slice(found.to)]
  if (options.ticket) {
    const before = headerOf(lines)
    const after = headerOf(next)
    if (before.statuses !== after.statuses || before.header.length !== after.header.length || before.header.some((line, index) => line !== after.header[index])) {
      return { ok: false, reason: 'header' }
    }
  }
  return { ok: true, text: bom + next.map((line) => line.text + line.eol).join('') }
}
