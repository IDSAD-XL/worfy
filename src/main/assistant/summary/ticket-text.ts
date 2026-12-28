// What a Ticket is for, in its own words, for the text of Summary (worfy-polish ticket 516): the first section of its file.
// The rule goes by the form of the file, never by a word of a language: a Project writes its Tickets in its own.
import { linesWithFences } from '../../../shared/workflow/epic-overview'
import { NOTE_TEXT_MAX } from './sessions'

const HEADING = /^#{1,6}[ \t]+\S/u
const SECTION = /^#{2,6}[ \t]+\S/u
/** The label of the Harness's Ticket template (harness/skills/to-tickets/SKILL.md), the same in every language. */
const WHAT_TO_BUILD = /^\*\*What to build:\*\*/iu
const TABLE_OR_RULE = /^\s*(?:\||[-*_=]{3,}\s*$)/u
/** What begins a line of a quote, a list or a list of checkboxes. */
const LINE_MARK = /^\s*(?:>\s?)*(?:(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?)?/u

/**
 * The paragraphs and list items of the first section, up to the next heading of any level, without tables and code blocks;
 * or, when it comes before every section, the paragraph `**What to build:**`. Null when there are no such words. The words
 * inside a line stay as they are written, for the mask to know a value by them; it is masked whole, and cut after that.
 */
export function ticketPurpose(markdown: string): string | null {
  const lines = linesWithFences(markdown)
  const start = lines.findIndex(({ text, code }) => !code && (SECTION.test(text) || WHAT_TO_BUILD.test(text)))
  if (start === -1) return null
  const label = WHAT_TO_BUILD.test(lines[start]!.text)
  const words: string[] = label ? [lines[start]!.text.replace(WHAT_TO_BUILD, '')] : []
  for (const { text, code } of lines.slice(start + 1)) {
    if (!code && HEADING.test(text)) break
    // An empty line ends the paragraph, not one between the label and its first words.
    if (label && (code || (text.trim() === '' && words.some((each) => each.trim() !== '')))) break
    if (!code && !TABLE_OR_RULE.test(text)) words.push(text.replace(LINE_MARK, ''))
  }
  const purpose = words.join('\n').trim()
  return purpose === '' ? null : purpose.slice(0, NOTE_TEXT_MAX)
}
