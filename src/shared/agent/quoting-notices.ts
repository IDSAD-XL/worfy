// The notices of worfy's own that quote a text of another side: the name of an MCP server, the command of a call
// (worfy-polish ticket 511). The event carries that text as it came: Masking reads it before a Linked machine does, and
// does not know a word of Own words beside a hidden character once that is spelled out as \uXXXX. Whoever shows such a
// notice spells the hidden characters out, after Masking (shownNotice); one that asks a permission: codex-request.ts.
// The event says with a field that it quotes: Masking changes any word of the text, those of worfy's own included.
//
// Also the time a notice of worfy's own names (worfy-polish ticket 603): its text is written on the Machine the Session runs
// on, and a window on a Linked machine may be in another time zone.
import { clockText } from '../clock-text'
import { visible } from '../visible'
import type { AgentEvent } from './events'

type Notice = Extract<AgentEvent, { type: 'notice' }>

/** A time a notice names: the moment (ms), and the words for it in the text. */
export type NoticeTime = NonNullable<Notice['time']>

/** The time `at` for a notice written at `now`: its text holds the `words`. */
export const noticeTime = (at: number, now: number): NoticeTime => ({ at, words: clockText(at, now) })

/** The event of a notice that quotes: `text` is one of those below. */
export const quotingNotice = (text: string): Notice => ({ type: 'notice', kind: 'notification', text, quotes: true })

/** An MCP server of a Codex Session asked the person for input. */
export const mcpInputNotice = (server: string): string => `The MCP server ${server} asked for input, which worfy does not show here: the request was declined.`

/** Codex could not take a setting of its own (`configWarning`): what it says, more of it, and the file, when it names them. */
export const codexConfigNotice = ({ summary, details, path }: { summary: string; details?: string | null; path?: string | null }): string =>
  `Codex, about its settings: ${[summary, details, path].filter((part) => typeof part === 'string' && part.trim() !== '').join(' · ')}`

/** Codex asked the person something with a form of its own (`item/tool/requestUserInput`), and goes on without the answer. */
export const codexQuestionNotice = (questions: readonly string[]): string =>
  `Codex asked a question worfy cannot show as a form, and goes on without the answer. Send it as a message if it matters${questions.length === 0 ? '.' : `: ${questions.join(' · ')}`}`

/** The call a person allowed was not started. */
export const notStartedNotice = (call: string): string =>
  `worfy did not start "${call}", though you allowed it: it could not save its record of this Session to the disk. Another program may hold the file, or the disk is full. Nothing was run, and the turn goes on: the agent can ask for it again.`

/**
 * The text of a notice as a window shows it: one that quotes on one line with nothing hidden, the time one names by the
 * clock of this window (its last words of it: the text ends with the time), any other as it is. Masking that could not read
 * its settings puts one line in place of the text and of the words: that line stays.
 */
export function shownNotice({ text, quotes, time, at }: Pick<Notice, 'text' | 'quotes' | 'time' | 'at'>): string {
  if (quotes === true) return visible(text)
  const from = time === undefined ? 0 : text.lastIndexOf(time.words)
  return time === undefined || from <= 0 ? text : text.slice(0, from) + clockText(time.at, at ?? time.at) + text.slice(from + time.words.length)
}
