// MODEL_LINE: the line Masking gives the model with the first masked message of a Session (advisor's decision 4,
// src/main/agent/session/masking.ts), and its cut on the way back (worfy-habits ticket 04). The agent's transcript or
// thread holds the text the model got, the line with it; every reader that makes a `notice` of kind `user` of it — a
// Claude Code transcript (src/shared/transcript/parse.ts), a Codex thread (src/main/vendors/codex/history.ts), the
// live echo in the chat's store (src/renderer/session/store.ts) — gives the person their own text. Here, in shared code,
// because main and the renderer both cut.
import { attachmentLines } from '../agent/attachments'

/** The line the model gets with the first masked message of a Session. */
export const MODEL_LINE = 'Values written as ‹TYPE_N› were hidden by the person on purpose: keep each one exactly as it is, never guess or fill in the real value.'

/** What Masking puts between the message and MODEL_LINE (SessionMasker.withModelLine). */
const BEFORE_LINE = '\n\n'

/**
 * `text` without the MODEL_LINE Masking added at its end: at the end of what the person typed, before the attachment
 * lines messageText writes after it, with the paragraph break before it; a message that was the line alone becomes
 * its attachment lines, or nothing. The same sentence anywhere else is the person's own and stays.
 */
export function withoutModelLine(text: string): string {
  const { typed } = attachmentLines(text)
  // attachmentLines takes whole paragraphs off the end, so `typed` is where `text` starts.
  const lines = text.slice(typed.length)
  if (typed === MODEL_LINE) return lines.slice(BEFORE_LINE.length)
  if (!typed.endsWith(`${BEFORE_LINE}${MODEL_LINE}`)) return text
  return `${typed.slice(0, -(BEFORE_LINE.length + MODEL_LINE.length))}${lines}`
}
