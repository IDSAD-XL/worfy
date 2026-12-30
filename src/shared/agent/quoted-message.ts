// Reads a message with comments on quotes back into its parts, and names the text block of the agent a comment is on
// (worfy-polish ticket 102). The renderer writes such a message (agentText, src/renderer/session/quote-comments.ts) and
// draws it from here; main reads the polls of a Session with the same functions (src/shared/polls/read-polls.ts).
import { typedText } from './attachments'

/** A short hash of a text block (FNV-1a, 32 bits, hex): which block of a message a quote is in. */
export function blockKey(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * The id of the agent's text block a row draws: its message id and the hash of its text. It does not
 * depend on the blocks before it, so a transcript loaded from a later event names it the same.
 */
export function quoteAnchor(messageId: string, text: string): string {
  return `${messageId}#${blockKey(text)}`
}

/** Lines of code longer than this are cut in the middle in the agent's text (worfy-changes-view spec). */
export const CODE_FOR_AGENT = 6

const HEADER = /^Comments on parts of your messages \((\d+)\):$/
const ITEM = /^(\d+)\. > «(.*)» \(your message(?: ([^()]+))?\)$/
const CODE_HEADER = /^Comments on lines of the diff \((\d+)\)(?:, worktree (.+?))?(?:, branch ([^,]+?))?:$/
const CODE_ITEM = /^(\d+)\. (.+):(\d+)(?:–(\d+))? \((old|new) side, (?:commit ([0-9a-f]+)|(uncommitted))\)$/
const CODE_LINE = /^>(?: (.*))?$/
const IMAGE_MARK = /^\[image (\d+)\]$/
/** What the lines of a comment stand behind, under its head. */
export const INDENT = '   '
/** The line before the field's own text. */
export const GENERAL = 'General:'

/** A quote block of a sent message, as parseQuoted reads it. */
export interface ParsedQuote {
  number: number
  /** The quote as the agent got it: cut in the middle when it was long. */
  quote: string
  time: string | null
  text: string
  /** The numbers of its images among the message's images, from 1. */
  images: number[]
}

/** A block of a sent message's comment on code, as parseQuoted reads it. */
export interface ParsedCode {
  /** Its number in its section, from 1. */
  number: number
  path: string
  side: 'old' | 'new'
  startLine: number
  endLine: number
  /** The commit as the agent's text names it, shortened; null for uncommitted lines. */
  commit: string | null
  worktree: string
  branch: string
  /** The lines as the agent got them: cut in the middle with «…» when there were more than CODE_FOR_AGENT. */
  code: string[]
  text: string
  /** The numbers of its images among the message's images, from 1. */
  images: number[]
}

/** A sent message with comments: its quote blocks, its blocks of comments on code, and the general text after them. */
export interface ParsedMessage {
  quotes: ParsedQuote[]
  code: ParsedCode[]
  general: string
}

/** The numbered items of one section from line `at`, each read by `item`; null when they do not read as `count` items. */
function readItems<T>(lines: readonly string[], at: number, count: number, item: (head: string, number: number, body: string[]) => T | null): { items: T[]; at: number } | null {
  const items: T[] = []
  let next = at
  while (next < lines.length && items.length < count) {
    const head = lines[next] ?? ''
    next += 1
    const body: string[] = []
    while (next < lines.length && (lines[next] ?? '').startsWith(INDENT)) {
      body.push((lines[next] ?? '').slice(INDENT.length))
      next += 1
    }
    const read = item(head, items.length + 1, body)
    if (read === null) return null
    items.push(read)
    if (next < lines.length && lines[next] !== '') return null
    next += 1
  }
  return items.length === count && count > 0 ? { items, at: next } : null
}

/** A comment's own lines under its head: its text, and the numbers of its `[image N]` marks. */
function commentOf(body: readonly string[]): { text: string; images: number[] } {
  const text: string[] = []
  const images: number[] = []
  for (const line of body) {
    const mark = IMAGE_MARK.exec(line)
    if (mark !== null) images.push(Number(mark[1]))
    else text.push(line)
  }
  return { text: text.join('\n').trim(), images }
}

/**
 * Reads a message agentText wrote back into its quote blocks, its blocks of comments on code and its
 * general text; null for any other text, which the bubble then shows as it is. The whole message has
 * to read: each header and as many numbered items as it names, in order.
 */
export function parseQuoted(message: string): ParsedMessage | null {
  // A Codex transcript keeps the attachment lines main adds at the end of the text (messageText).
  const lines = typedText(message).split('\n')
  const quotes: ParsedQuote[] = []
  const code: ParsedCode[] = []
  let at = 0
  const count = HEADER.exec(lines[0] ?? '')
  if (count !== null) {
    if (lines[1] !== '') return null
    const read = readItems(lines, 2, Number(count[1]), (line, number, body) => {
      const head = ITEM.exec(line)
      if (head === null || Number(head[1]) !== number) return null
      return { number, quote: head[2] ?? '', time: head[3] ?? null, ...commentOf(body) }
    })
    if (read === null) return null
    quotes.push(...read.items)
    at = read.at
  }
  for (let section = CODE_HEADER.exec(lines[at] ?? ''); section !== null; section = CODE_HEADER.exec(lines[at] ?? '')) {
    if (lines[at + 1] !== '') return null
    const worktree = section[2] ?? ''
    const branch = section[3] ?? ''
    const read = readItems(lines, at + 2, Number(section[1]), (line, number, body) => {
      const head = CODE_ITEM.exec(line)
      if (head === null || Number(head[1]) !== number) return null
      const startLine = Number(head[3])
      const endLine = head[4] === undefined ? startLine : Number(head[4])
      // As many `> ` lines as agentText wrote for these lines: all of them, or CODE_FOR_AGENT when cut.
      const shown: string[] = []
      while (shown.length < Math.min(endLine - startLine + 1, CODE_FOR_AGENT)) {
        const quoted = CODE_LINE.exec(body[shown.length] ?? '')
        if (quoted === null) break
        shown.push(quoted[1] ?? '')
      }
      if (shown.length === 0 || endLine < startLine) return null
      const side = head[5] === 'old' ? 'old' : 'new'
      return { number, path: head[2] ?? '', side, startLine, endLine, commit: head[6] ?? null, worktree, branch, code: shown, ...commentOf(body.slice(shown.length)) } satisfies ParsedCode
    })
    if (read === null) return null
    code.push(...read.items)
    at = read.at
  }
  if (quotes.length === 0 && code.length === 0) return null
  if (at >= lines.length) return { quotes, code, general: '' }
  if (lines[at] !== GENERAL) return null
  return { quotes, code, general: lines.slice(at + 1).join('\n') }
}
