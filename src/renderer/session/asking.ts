// Which message of the transcript ends its turn with a question the Session now waits on (worfy-habits ticket 07): the
// agent's last message, when its last paragraph of prose ends with «?» and the turn ended after it — not interrupted, not
// with an error — with no message of the owner since. Its row carries «Don't ask this again» (DontAskAgain.tsx); no other
// message does. Pure functions over the folded transcript (fold.ts), so a test reads the rule without a render.
//
// The message is read in blocks of Markdown (worfy-polish 254): a fenced code block or a quote at its end is skipped, so a
// query ending in `WHERE id = ?` or a quoted `> Why does it crash?` is not taken for the agent's question, and code never
// becomes the draft of a Habit. A «?» inside the address of a link is no question mark either.
import type { TranscriptItem } from './fold'

/** Marks that may close a sentence after its «?»: emphasis, code, quotes, brackets. */
const CLOSERS = /[\s*_`'"’”»)\]]+$/

/** The opening line of a fenced code block, with its fence of three or more backticks or tildes. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/
/** A line of a quote. */
const QUOTE = /^ {0,3}>/
const BLANK = /^\s*$/

/** A block of a message: a paragraph of prose, a fenced code block or a quote. */
interface Block {
  kind: 'prose' | 'code' | 'quote'
  text: string
}

/** The line that closes a fenced block opened with `fence`: the same character, at least as many of it, nothing else. */
const closingFence = (fence: string): RegExp => new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`)

/**
 * The blocks of a message, trimmed, none empty. A fenced block runs to its closing fence or to the end of the text,
 * blank lines and all; a quote runs over its `>` lines and the lines that follow them up to a blank line (Markdown's
 * lazy continuation); prose is split at blank lines, at a fence and at a quote.
 */
function blocks(text: string): Block[] {
  const lines = text.split(/\r?\n/)
  const found: Block[] = []
  let kind: Block['kind'] | null = null
  let open: string[] = []
  const close = (): void => {
    const joined = open.join('\n').trim()
    if (kind !== null && joined !== '') found.push({ kind, text: joined })
    kind = null
    open = []
  }
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? ''
    const fence = FENCE.exec(line)?.[1]
    if (fence !== undefined) {
      close()
      const closing = closingFence(fence)
      kind = 'code'
      open = [line]
      while (at + 1 < lines.length) {
        at += 1
        const next = lines[at] ?? ''
        open.push(next)
        if (closing.test(next)) break
      }
      close()
      continue
    }
    if (BLANK.test(line)) {
      close()
      continue
    }
    const next: Block['kind'] = QUOTE.test(line) || kind === 'quote' ? 'quote' : 'prose'
    if (kind !== next) {
      close()
      kind = next
    }
    open.push(line)
  }
  close()
  return found
}

/** The blocks of `text` and the index of its last paragraph of prose, past the code blocks and quotes after it; -1 for none. */
function lastProse(text: string): { all: Block[]; at: number } {
  const all = blocks(text)
  return { all, at: all.findLastIndex((block) => block.kind === 'prose') }
}

/**
 * A paragraph without the addresses of its links: `[text](address)` keeps its text, `<scheme:address>` goes. A bare
 * address keeps a «?» at its end, which GitHub's Markdown does not take into the link either.
 */
const withoutAddresses = (paragraph: string): string => paragraph.replace(/\]\([^)\s]*(?:\s+"[^"]*")?\)/g, ']').replace(/<[a-z][a-z0-9+.-]*:[^<>\s]*>/gi, '')

/** The last paragraph of prose of `text` when it ends with a question mark, else null. */
export function trailingQuestion(text: string): string | null {
  const { all, at } = lastProse(text)
  const last = all[at]?.text
  if (last === undefined) return null
  return /[?？]$/.test(withoutAddresses(last).replace(CLOSERS, '')) ? last : null
}

/** What a message ending with a question says before it: the blocks above its question. */
export function beforeQuestion(text: string): string {
  const { all, at } = lastProse(text)
  return all
    .slice(0, Math.max(at, 0))
    .map((block) => block.text)
    .join('\n\n')
}

/**
 * The key of the agent's message that ended the last turn with a question the Session waits on, or null. Only rows of
 * hooks may stand between the message, the turn's end and the end of the transcript.
 */
export function askingKey(items: readonly TranscriptItem[]): string | null {
  let at = items.length - 1
  const skipHooks = (): void => {
    while (at >= 0 && items[at]?.kind === 'hook') at -= 1
  }
  skipHooks()
  const end = items[at]
  if (end?.kind !== 'result' || end.event.interrupted || end.event.isError) return null
  at -= 1
  skipHooks()
  const message = items[at]
  if (message?.kind !== 'text' || message.synthetic || message.streaming) return null
  return trailingQuestion(message.text) === null ? null : message.key
}
