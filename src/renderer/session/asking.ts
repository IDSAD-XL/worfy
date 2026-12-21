// Which message of the transcript ends its turn with a question the Session now waits on (worfy-habits ticket 07): the
// agent's last message, when its last paragraph ends with «?» and the turn ended after it — not interrupted, not with an
// error — with no message of the owner since. Its row carries «Don't ask this again» (DontAskAgain.tsx); no other
// message does. Pure functions over the folded transcript (fold.ts), so a test reads the rule without a render.
import type { TranscriptItem } from './fold'

/** Marks that may close a sentence after its «?»: emphasis, code, quotes, brackets. */
const CLOSERS = /[\s*_`'"’”»)\]]+$/

/** Paragraphs of a message: text between blank lines, trimmed, none empty. */
const paragraphs = (text: string): string[] =>
  text
    .split(/\n\s*\n/)
    .map((each) => each.trim())
    .filter((each) => each !== '')

/** The last paragraph of `text` when it ends with a question mark, else null. */
export function trailingQuestion(text: string): string | null {
  const last = paragraphs(text).at(-1)
  if (last === undefined) return null
  return /[?？]$/.test(last.replace(CLOSERS, '')) ? last : null
}

/** What a message ending with a question says before it: the paragraphs above its last one. */
export function beforeQuestion(text: string): string {
  return paragraphs(text).slice(0, -1).join('\n\n')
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
