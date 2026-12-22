// MODEL_LINE: the line Masking gives the model with the first masked message of a Session (advisor's decision 4,
// src/main/agent/session/masking.ts), and its cut on the way back (worfy-habits ticket 04). The agent's transcript or
// thread holds the text the model got, the line with it; every reader that makes a `notice` of kind `user` of it — a
// Claude Code transcript (src/shared/transcript/parse.ts), a Codex thread (src/main/vendors/codex/history.ts), the
// live echo in the chat's store (src/renderer/session/store.ts) — gives the person their own text. Here, in shared code,
// because main and the renderer both cut.
import { attachmentLines } from '../agent/attachments'
import { PLACEHOLDER } from './placeholders'

/** The line the model gets with the first masked message of a Session. */
export const MODEL_LINE = 'Values written as ‹TYPE_N› were hidden by the person on purpose: keep each one exactly as it is, never guess or fill in the real value.'

/** What Masking puts between the message and MODEL_LINE (SessionMasker.withModelLine). */
const BEFORE_LINE = '\n\n'

/**
 * `text` without the MODEL_LINE Masking added at its end: at the end of what the person typed, before the attachment
 * lines messageText writes after it, with the paragraph break before it; a message that was the line alone becomes
 * its attachment lines, or nothing. Masking adds the line only to a message that holds a placeholder or an attached
 * file masked into a copy (SessionMasker.modelLineFor), so only such a message loses it: the same sentence ending a
 * message with neither, or anywhere but at the end, is the person's own and stays.
 */
export function withoutModelLine(text: string): string {
  const { typed, files } = attachmentLines(text)
  // attachmentLines takes whole paragraphs off the end, so `typed` is where `text` starts.
  const lines = text.slice(typed.length)
  const own = typed === MODEL_LINE ? '' : typed.endsWith(`${BEFORE_LINE}${MODEL_LINE}`) ? typed.slice(0, -(BEFORE_LINE.length + MODEL_LINE.length)) : null
  if (own === null || (own.match(PLACEHOLDER) === null && files.length === 0)) return text
  return own === '' ? lines.slice(BEFORE_LINE.length) : `${own}${lines}`
}

/**
 * The arguments of slash command `name` as the transcript records them (`<command-args>`), without the line Masking
 * added to the message: the name is part of that message, so a placeholder in it (`/x:‹API_KEY_1›`) counts too.
 */
export function commandArgsWithoutModelLine(name: string, args: string): string {
  const head = `${name}${BEFORE_LINE}`
  const cut = withoutModelLine(`${head}${args}`)
  if (cut === name) return ''
  return cut.startsWith(head) ? cut.slice(head.length) : args
}
